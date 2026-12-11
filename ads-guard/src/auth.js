// Đăng nhập bằng cookie ký HMAC. 1 tài khoản Chủ agency (đặt lúc cài đặt) + tài khoản nhân viên do chủ tạo.
import crypto from 'node:crypto';
import { safeEqual } from './safeeq.js';
import { config } from './config.js';
import { hashPassword, verifyPassword } from './settings.js';
import { ROLES } from './roles.js';
import { newSecret, verifyTotp, otpauthUri, recoveryCodes, hashCode, seal, unseal } from './totp.js';
import { qrSvg } from './qr.js';

const COOKIE = 'ag_session';
const TTL = 30 * 86400_000;

// Cookie mã hoá hỏng (vd cookie của app khác cùng tên miền "%E0%A4%A") không được làm hỏng đăng nhập → giữ nguyên chuỗi
const decodeCookie = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
export function parseCookies(req) {
  return Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0])
    .map(([k, ...v]) => [k, decodeCookie(v.join('='))]));
}

const cleanUser = (s) => String(s || '').trim().toLowerCase();

export function makeAuth(settings, db = null) {
  const sign = (data) => crypto.createHmac('sha256', settings.secret()).update(data).digest('base64url');
  db?.exec(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE, name TEXT, role TEXT, clients TEXT DEFAULT 'all', sale_name TEXT,
    pass_hash TEXT, ver INTEGER DEFAULT 1, active INTEGER DEFAULT 1, must_change INTEGER DEFAULT 1,
    created_at INTEGER, last_login INTEGER, note TEXT
  )`);

  if (db && !db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name = 'totp'").get()) db.exec('ALTER TABLE users ADD COLUMN totp TEXT');
  if (db && !db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name = 'tg'").get()) db.exec('ALTER TABLE users ADD COLUMN tg TEXT');
  // Mất điện thoại của tài khoản chủ: đặt biến ADMIN_2FA_RESET=1 trên Railway, khởi động lại → tắt đăng nhập 2 lớp của chủ (rồi xoá biến)
  if (process.env.ADMIN_2FA_RESET === '1' && settings.get('_totp')) { settings.set({ _totp: null }); console.log('[auth] Đã tắt đăng nhập 2 lớp của tài khoản chủ (ADMIN_2FA_RESET=1)'); }

  // Tài khoản chủ: ưu tiên mật khẩu đã đặt trong trang quản trị, nếu chưa có thì dùng ADMIN_PASSWORD
  const adminUser = () => settings.get('_adminUser') || config.adminUser || 'admin';
  const hasAccount = () => !!(settings.get('_adminHash') || config.adminPassword);
  // ----- Đăng nhập 2 lớp -----
  const tfRoles = () => { try { return JSON.parse(settings.get('_twofaRoles') || '[]'); } catch { return []; } };
  const tfRead = (id) => unseal(id ? db?.prepare('SELECT totp FROM users WHERE id = ?').get(id)?.totp : settings.get('_totp'), settings.secret()) || {};
  const tfWrite = (id, st) => {
    const v = st ? seal(st, settings.secret()) : null;
    if (id) db.prepare('UPDATE users SET totp = ? WHERE id = ?').run(v, id); else settings.set({ _totp: v });
  };
  const tfOn = (id) => !!tfRead(id).on;
  const withTf = (u) => u && ({ ...u, twofaOn: tfOn(u.id), twofaRequired: tfRoles().includes(u.role), needs2fa: tfRoles().includes(u.role) && !tfOn(u.id) });
  const owner = () => withTf({ id: 0, username: adminUser(), name: adminUser(), role: 'owner', clients: 'all', saleName: '', tg: settings.get('_ownerTg') || '', mustChange: false });

  function checkPassword(user, pw) {
    if (!user || !pw || user !== adminUser()) return false;
    const h = settings.get('_adminHash');
    if (h) return verifyPassword(pw, h);
    if (!config.adminPassword) return false;
    const a = Buffer.from(pw), b = Buffer.from(config.adminPassword);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  // Đổi mật khẩu chủ → đăng xuất mọi thiết bị đang đăng nhập bằng tài khoản chủ
  const ownerVer = () => Number(settings.get('_ownerVer') || 1);
  function setAccount(user, pw) { settings.set({ _adminUser: user, _adminHash: hashPassword(pw), _ownerVer: String(ownerVer() + 1) }); }

  // ----- Nhân viên -----
  const shape = (r) => r && withTf({ id: r.id, username: r.username, name: r.name || r.username, role: ROLES[r.role] ? r.role : 'viewer',
    clients: r.clients === 'all' || ROLES[r.role]?.allClients ? 'all' : JSON.parse(r.clients || '[]'), saleName: r.sale_name || '', active: !!r.active,
    mustChange: !!r.must_change, createdAt: r.created_at, lastLogin: r.last_login, note: r.note || '', ver: r.ver, tg: r.tg || '' });
  const row = (id) => db?.prepare('SELECT * FROM users WHERE id = ?').get(id);
  const listUsers = () => (db ? db.prepare('SELECT * FROM users ORDER BY active DESC, name COLLATE NOCASE').all().map(shape) : []);

  function validate(b, { isNew, id } = {}) {
    const v = {};
    if (isNew || b.username !== undefined) {
      const u = cleanUser(b.username);
      if (!/^[a-z0-9._-]{3,40}$/.test(u)) throw new Error('Tên đăng nhập 3–40 ký tự: chữ không dấu, số, dấu . _ -');
      if (u === cleanUser(adminUser())) throw new Error('Tên đăng nhập trùng tài khoản chủ');
      if (db.prepare('SELECT 1 FROM users WHERE username = ? AND id != ?').get(u, id || 0)) throw new Error('Tên đăng nhập đã có người dùng');
      v.username = u;
    }
    if (b.name !== undefined || isNew) { v.name = String(b.name || '').trim().slice(0, 80); if (!v.name) throw new Error('Nhập tên nhân viên'); }
    if (b.role !== undefined || isNew) { if (!ROLES[b.role] || b.role === 'owner') throw new Error('Chọn vai trò'); v.role = b.role; }
    if (b.clients !== undefined || isNew) {
      if (b.clients === 'all' || ROLES[b.role]?.allClients) v.clients = 'all';
      else {
        const ids = [...new Set((Array.isArray(b.clients) ? b.clients : []).map(Number).filter((n) => Number.isInteger(n) && n >= 0))];
        if (!ids.length) throw new Error('Chọn ít nhất 1 khách hàng (hoặc "Tất cả")');
        v.clients = JSON.stringify(ids);
      }
    }
    if (b.saleName !== undefined) v.sale_name = String(b.saleName || '').trim().slice(0, 60) || null;
    if (b.tg !== undefined) {
      const t = String(b.tg || '').trim().replace(/^@?/, '@');
      if (t !== '@' && !/^@[A-Za-z0-9_]{4,32}$/.test(t)) throw new Error('Telegram: nhập tên dạng @ten_telegram');
      v.tg = t === '@' ? null : t;
    }
    if (b.note !== undefined) v.note = String(b.note || '').trim().slice(0, 200) || null;
    if (b.active !== undefined) v.active = b.active ? 1 : 0;
    if (b.mustChange !== undefined) v.must_change = b.mustChange ? 1 : 0;
    return v;
  }
  const checkPw = (pw) => { if (String(pw || '').length < 8) throw new Error('Mật khẩu tối thiểu 8 ký tự'); return String(pw); };

  function createUser(b) {
    const v = validate(b, { isNew: true });
    const pw = checkPw(b.password);
    const r = db.prepare(`INSERT INTO users (username, name, role, clients, sale_name, pass_hash, active, must_change, created_at, note, tg) VALUES (?,?,?,?,?,?,1,?,?,?,?)`)
      .run(v.username, v.name, v.role, v.clients, v.sale_name ?? null, hashPassword(pw), b.mustChange === false ? 0 : 1, Date.now(), v.note ?? null, v.tg ?? null);
    return shape(row(Number(r.lastInsertRowid)));
  }
  function updateUser(id, b) {
    const cur = row(id);
    if (!cur) throw new Error('Không tìm thấy nhân viên');
    const v = validate(b, { id });
    if (b.password) { v.pass_hash = hashPassword(checkPw(b.password)); v.must_change = b.mustChange === false ? 0 : 1; }
    if (b.reset2fa) v.totp = null; // nhân viên mất điện thoại → chủ tắt đăng nhập 2 lớp, nhân viên cài lại
    // Đổi mật khẩu / khoá tài khoản / tắt 2 lớp → đăng xuất mọi thiết bị đang đăng nhập
    if (b.password || b.reset2fa || (v.active === 0 && cur.active)) v.ver = (cur.ver || 1) + 1;
    const cols = Object.keys(v);
    if (cols.length) db.prepare(`UPDATE users SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...cols.map((c) => v[c]), id);
    return shape(row(id));
  }
  function deleteUser(id) { db.prepare('DELETE FROM users WHERE id = ?').run(id); }
  function grant(id, wsId) {
    const r = row(id);
    if (!r || r.clients === 'all') return;
    const ids = JSON.parse(r.clients || '[]');
    if (!ids.includes(wsId)) db.prepare('UPDATE users SET clients = ? WHERE id = ?').run(JSON.stringify([...ids, wsId]), id);
  }
  // Nhân viên tự đổi mật khẩu
  function changeOwnPassword(u, current, next) {
    if (u.id === 0) {
      if (!checkPassword(adminUser(), String(current || ''))) throw new Error('Mật khẩu hiện tại không đúng');
      setAccount(adminUser(), checkPw(next));
      return owner();
    }
    const r = row(u.id);
    if (!r || !verifyPassword(String(current || ''), r.pass_hash)) throw new Error('Mật khẩu hiện tại không đúng');
    if (String(next) === String(current)) throw new Error('Mật khẩu mới phải khác mật khẩu cũ');
    db.prepare('UPDATE users SET pass_hash = ?, must_change = 0, ver = ver + 1 WHERE id = ?').run(hashPassword(checkPw(next)), u.id);
    return shape(row(u.id));
  }

  // Đăng nhập: tài khoản chủ trước, rồi tài khoản nhân viên (đang hoạt động)
  function login(user, pw) {
    user = String(user || '').trim();
    if (checkPassword(user, pw)) return owner();
    if (!db || !user || !pw) return null;
    const r = db.prepare('SELECT * FROM users WHERE username = ?').get(cleanUser(user));
    if (!r || !r.active || !verifyPassword(String(pw), r.pass_hash)) return null;
    db.prepare('UPDATE users SET last_login = ? WHERE id = ?').run(Date.now(), r.id);
    return shape(r);
  }

  // Bắt đầu cài: tạo khóa mới (chưa bật), trả mã QR để quét
  function twofaStart(u) {
    const st = tfRead(u.id);
    if (st.on) throw new Error('Đăng nhập 2 lớp đang bật. Tắt đi rồi mới cài lại được');
    const secret = newSecret();
    tfWrite(u.id, { ...st, on: false, pending: secret });
    const uri = otpauthUri(secret, u.username, settings.get('agency.name') ? `Ads Guard (${settings.get('agency.name')})` : 'Ads Guard');
    return { secret: secret.replace(/(.{4})/g, '$1 ').trim(), uri, qr: qrSvg(uri, { size: 200 }) };
  }
  // Nhập mã đầu tiên để xác nhận → bật + 10 mã dự phòng (chỉ hiện 1 lần)
  function twofaEnable(u, code, now = Date.now()) {
    const st = tfRead(u.id);
    if (!st.pending) throw new Error('Bấm "Bật đăng nhập 2 lớp" để lấy mã QR trước');
    const k = verifyTotp(st.pending, code, { now });
    if (k == null) throw new Error('Mã 6 số chưa đúng. Kiểm tra giờ trên điện thoại đã tự động chưa, rồi nhập mã mới nhất');
    const codes = recoveryCodes();
    tfWrite(u.id, { on: true, secret: st.pending, last: k, codes: codes.map(hashCode), at: now });
    return codes;
  }
  function twofaDisable(u, password, code) {
    if (tfRoles().includes(u.role)) throw new Error('Vai trò của bạn bắt buộc đăng nhập 2 lớp, không tắt được. Muốn đổi điện thoại thì nhờ chủ agency đặt lại');
    const okPw = u.id === 0 ? checkPassword(adminUser(), String(password || '')) : verifyPassword(String(password || ''), row(u.id)?.pass_hash || '');
    if (!okPw) throw new Error('Mật khẩu không đúng');
    if (!twofaCheck(u.id, code)) throw new Error('Mã 6 số không đúng');
    tfWrite(u.id, null);
    if (u.id) db.prepare('UPDATE users SET ver = ver + 1 WHERE id = ?').run(u.id);
  }
  // Kiểm tra mã lúc đăng nhập: mã 6 số hoặc 1 mã dự phòng (dùng xong là hết)
  function twofaCheck(id, code, now = Date.now()) {
    const st = tfRead(id);
    if (!st.on) return false;
    const k = verifyTotp(st.secret, code, { last: st.last ?? -1, now });
    if (k != null) { tfWrite(id, { ...st, last: k }); return true; }
    const h = hashCode(code), i = String(code || '').replace(/[^a-z0-9]/gi, '').length === 10 ? (st.codes || []).indexOf(h) : -1;
    if (i >= 0) { tfWrite(id, { ...st, codes: st.codes.filter((_, j) => j !== i) }); return 'recovery'; }
    return false;
  }
  const twofaState = (u) => { const st = tfRead(u.id); return { on: !!st.on, required: tfRoles().includes(u.role), recoveryLeft: st.on ? (st.codes || []).length : 0, since: st.at || null }; };
  function setTwofaRoles(roles) {
    const ok = (Array.isArray(roles) ? roles : []).filter((r) => ROLES[r]);
    settings.set({ _twofaRoles: JSON.stringify([...new Set(ok)]) });
    return tfRoles();
  }
  // Vé tạm (5 phút) giữa bước mật khẩu và bước nhập mã
  function ticket(u) {
    const data = `t|${u.id}|${Date.now() + 5 * 60_000}|${u.id ? row(u.id)?.ver || 1 : 0}`;
    return Buffer.from(`${data}|${sign(data)}`).toString('base64url');
  }
  function fromTicket(t) {
    let s = ''; try { s = Buffer.from(String(t || ''), 'base64url').toString(); } catch { return null; }
    const parts = s.split('|'); const sig = parts.pop(), data = parts.join('|'), want = sign(data);
    if (parts.length !== 4 || parts[0] !== 't' || !sig || !safeEqual(sig, want)) return null;
    if (Number(parts[2]) < Date.now()) return null;
    const id = Number(parts[1]);
    if (!id) return owner();
    const r = row(id);
    return r && r.active && String(r.ver || 1) === parts[3] ? shape(r) : null;
  }
  function setOwnerTg(tg) {
    const t = String(tg || '').trim().replace(/^@?/, '@');
    if (t !== '@' && !/^@[A-Za-z0-9_]{4,32}$/.test(t)) throw new Error('Telegram: nhập tên dạng @ten_telegram');
    settings.set({ _ownerTg: t === '@' ? null : t });
  }

  function issue(res, req, u = owner()) {
    const exp = Date.now() + TTL;
    const data = u.id ? `u${u.id}|${exp}|${u.ver || row(u.id)?.ver || 1}` : `${adminUser()}|${exp}|o${ownerVer()}`;
    const secure = isHttps(req) ? '; Secure' : '';
    res.setHeader('set-cookie', `${COOKIE}=${encodeURIComponent(`${data}|${sign(data)}`)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${TTL / 1000}${secure}`);
  }
  function clear(res) { res.setHeader('set-cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`); }

  const memo = new WeakMap();
  function user(req) {
    if (memo.has(req)) return memo.get(req);
    let out = null;
    const v = parseCookies(req)[COOKIE];
    if (v) {
      const parts = v.split('|');
      const sig = parts.pop(), data = parts.join('|');
      const want = sign(data);
      if (sig && safeEqual(sig, want)) {
        // Chủ: cookie mới mang số phiên bản (o2, o3…); cookie cũ (không có) chỉ còn hợp lệ khi chưa từng đăng xuất mọi nơi
        if (parts.length === 2 && Number(parts[1]) > Date.now() && parts[0] === adminUser() && ownerVer() === 1) out = owner();
        else if (parts.length === 3 && parts[0] === adminUser() && Number(parts[1]) > Date.now() && parts[2] === `o${ownerVer()}`) out = owner();
        else if (parts.length === 3 && /^u\d+$/.test(parts[0]) && Number(parts[1]) > Date.now()) {
          const r = row(Number(parts[0].slice(1)));
          if (r && r.active && String(r.ver || 1) === parts[2]) out = shape(r);
        }
      }
    }
    memo.set(req, out);
    return out;
  }
  // Đăng xuất 1 tài khoản ở mọi thiết bị (id 0 = chủ)
  function revokeUser(id) {
    if (!id) settings.set({ _ownerVer: String(ownerVer() + 1) });
    else db.prepare('UPDATE users SET ver = ver + 1 WHERE id = ?').run(id);
  }
  // Đăng xuất TẤT CẢ mọi người + đổi khoá ký cookie (nghi lộ khoá / máy tính bị mất). Mã đăng nhập 2 lớp được mã hoá lại bằng khoá mới.
  function revokeAll() {
    const old = settings.secret();
    const own = settings.get('_totp');
    const users = db ? db.prepare('SELECT id, totp FROM users WHERE totp IS NOT NULL').all() : [];
    const plain = { own: own ? unseal(own, old) : null, users: users.map((u) => [u.id, unseal(u.totp, old)]) };
    settings.set({ _sessionSecret: crypto.randomBytes(32).toString('hex'), _ownerVer: String(ownerVer() + 1), _sessionsRevokedAt: String(Date.now()) });
    const neu = settings.secret();
    if (plain.own) settings.set({ _totp: seal(plain.own, neu) });
    for (const [id, st] of plain.users) if (st) db.prepare('UPDATE users SET totp = ?, ver = ver + 1 WHERE id = ?').run(seal(st, neu), id);
    if (db) db.prepare('UPDATE users SET ver = ver + 1 WHERE totp IS NULL').run();
  }
  const isAuthed = (req) => !!user(req);
  const isOwner = (req) => user(req)?.role === 'owner';

  return { hasAccount, checkPassword, setAccount, issue, clear, isAuthed, isOwner, user, adminUser, login,
    listUsers, createUser, updateUser, deleteUser, grant, changeOwnPassword, getUser: (id) => (id ? shape(row(id)) : owner()),
    twofaStart, twofaEnable, twofaDisable, twofaCheck, twofaState, twofaOn: (u) => tfOn(u.id), twofaRoles: tfRoles, setTwofaRoles, ticket, fromTicket, setOwnerTg,
    revokeUser, revokeAll, revokedAt: () => Number(settings.get('_sessionsRevokedAt') || 0) || null };
}

export function isHttps(req) {
  return (config.trustProxy && String(req.headers['x-forwarded-proto'] || '').startsWith('https')) || !!req.socket.encrypted;
}

export function publicBaseUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
  const host = (config.trustProxy && req.headers['x-forwarded-host']) || req.headers.host;
  return `${isHttps(req) ? 'https' : 'http'}://${host}`;
}
