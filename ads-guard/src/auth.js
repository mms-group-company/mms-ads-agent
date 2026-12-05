// Đăng nhập bằng cookie ký HMAC. 1 tài khoản Chủ agency (đặt lúc cài đặt) + tài khoản nhân viên do chủ tạo.
import crypto from 'node:crypto';
import { config } from './config.js';
import { hashPassword, verifyPassword } from './settings.js';
import { ROLES } from './roles.js';

const COOKIE = 'ag_session';
const TTL = 30 * 86400_000;

export function parseCookies(req) {
  return Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0])
    .map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
}

const cleanUser = (s) => String(s || '').trim().toLowerCase();

export function makeAuth(settings, db = null) {
  const sign = (data) => crypto.createHmac('sha256', settings.secret()).update(data).digest('base64url');
  db?.exec(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE, name TEXT, role TEXT, clients TEXT DEFAULT 'all', sale_name TEXT,
    pass_hash TEXT, ver INTEGER DEFAULT 1, active INTEGER DEFAULT 1, must_change INTEGER DEFAULT 1,
    created_at INTEGER, last_login INTEGER, note TEXT
  )`);

  // Tài khoản chủ: ưu tiên mật khẩu đã đặt trong trang quản trị, nếu chưa có thì dùng ADMIN_PASSWORD
  const adminUser = () => settings.get('_adminUser') || config.adminUser || 'admin';
  const hasAccount = () => !!(settings.get('_adminHash') || config.adminPassword);
  const owner = () => ({ id: 0, username: adminUser(), name: adminUser(), role: 'owner', clients: 'all', saleName: '', mustChange: false });

  function checkPassword(user, pw) {
    if (!user || !pw || user !== adminUser()) return false;
    const h = settings.get('_adminHash');
    if (h) return verifyPassword(pw, h);
    if (!config.adminPassword) return false;
    const a = Buffer.from(pw), b = Buffer.from(config.adminPassword);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  function setAccount(user, pw) { settings.set({ _adminUser: user, _adminHash: hashPassword(pw) }); }

  // ----- Nhân viên -----
  const shape = (r) => r && ({ id: r.id, username: r.username, name: r.name || r.username, role: ROLES[r.role] ? r.role : 'viewer',
    clients: r.clients === 'all' ? 'all' : JSON.parse(r.clients || '[]'), saleName: r.sale_name || '', active: !!r.active,
    mustChange: !!r.must_change, createdAt: r.created_at, lastLogin: r.last_login, note: r.note || '', ver: r.ver });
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
      if (b.clients === 'all') v.clients = 'all';
      else {
        const ids = [...new Set((Array.isArray(b.clients) ? b.clients : []).map(Number).filter((n) => Number.isInteger(n) && n >= 0))];
        if (!ids.length) throw new Error('Chọn ít nhất 1 khách hàng (hoặc "Tất cả")');
        v.clients = JSON.stringify(ids);
      }
    }
    if (b.saleName !== undefined) v.sale_name = String(b.saleName || '').trim().slice(0, 60) || null;
    if (b.note !== undefined) v.note = String(b.note || '').trim().slice(0, 200) || null;
    if (b.active !== undefined) v.active = b.active ? 1 : 0;
    if (b.mustChange !== undefined) v.must_change = b.mustChange ? 1 : 0;
    return v;
  }
  const checkPw = (pw) => { if (String(pw || '').length < 8) throw new Error('Mật khẩu tối thiểu 8 ký tự'); return String(pw); };

  function createUser(b) {
    const v = validate(b, { isNew: true });
    const pw = checkPw(b.password);
    const r = db.prepare(`INSERT INTO users (username, name, role, clients, sale_name, pass_hash, active, must_change, created_at, note) VALUES (?,?,?,?,?,?,1,?,?,?)`)
      .run(v.username, v.name, v.role, v.clients, v.sale_name ?? null, hashPassword(pw), b.mustChange === false ? 0 : 1, Date.now(), v.note ?? null);
    return shape(row(Number(r.lastInsertRowid)));
  }
  function updateUser(id, b) {
    const cur = row(id);
    if (!cur) throw new Error('Không tìm thấy nhân viên');
    const v = validate(b, { id });
    if (b.password) { v.pass_hash = hashPassword(checkPw(b.password)); v.must_change = b.mustChange === false ? 0 : 1; }
    // Đổi mật khẩu / khoá tài khoản → đăng xuất mọi thiết bị đang đăng nhập
    if (b.password || (v.active === 0 && cur.active)) v.ver = (cur.ver || 1) + 1;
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

  function issue(res, req, u = owner()) {
    const exp = Date.now() + TTL;
    const data = u.id ? `u${u.id}|${exp}|${u.ver || row(u.id)?.ver || 1}` : `${adminUser()}|${exp}`;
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
      if (sig && sig.length === want.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) {
        if (parts.length === 2 && Number(parts[1]) > Date.now() && parts[0] === adminUser()) out = owner();
        else if (parts.length === 3 && /^u\d+$/.test(parts[0]) && Number(parts[1]) > Date.now()) {
          const r = row(Number(parts[0].slice(1)));
          if (r && r.active && String(r.ver || 1) === parts[2]) out = shape(r);
        }
      }
    }
    memo.set(req, out);
    return out;
  }
  const isAuthed = (req) => !!user(req);
  const isOwner = (req) => user(req)?.role === 'owner';

  return { hasAccount, checkPassword, setAccount, issue, clear, isAuthed, isOwner, user, adminUser, login,
    listUsers, createUser, updateUser, deleteUser, grant, changeOwnPassword, getUser: (id) => shape(row(id)) };
}

export function isHttps(req) {
  return (config.trustProxy && String(req.headers['x-forwarded-proto'] || '').startsWith('https')) || !!req.socket.encrypted;
}

export function publicBaseUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
  const host = (config.trustProxy && req.headers['x-forwarded-host']) || req.headers.host;
  return `${isHttps(req) ? 'https' : 'http'}://${host}`;
}
