// Lưu/đọc cài đặt trong SQLite và áp vào config đang chạy.
import crypto from 'node:crypto';
import { applySettings, SETTING_KEYS, SHARED_KEYS, rootConfig } from './config.js';
import { isSecretKey, secretsKey, oldSecretsKeys, seal, unseal, isSealed } from './secrets.js';

// Khóa nội bộ chỉ lưu ở hệ thống gốc (đăng nhập, bot Telegram, địa chỉ web)
const ROOT_ONLY = ['_adminUser', '_adminHash', '_sessionSecret', '_publicUrl', '_tgSecret', '_tgWebhook', '_tgBotUsername', '_tgLastChat', '_tgChats', '_tgInvites', '_tgDmId', '_tgDmTitle', '_tgDmCode', '_tgAgencyChat', '_tgAgencyTitle', '_tgAgencySplit', '_googleScopes', 'backup'];
const TG_VIEW = ['_tgChatTitle', '_tgChatInherited', '_tgChatDm']; // tính từ nhóm riêng / nhóm chung / chat riêng agency
// Dự án chưa có nhóm Telegram riêng: gửi vào chat riêng của Agency với bot, chưa có thì nhóm chung của Agency
// (cài ở 👔 Điều hành → Telegram Agency; p = cài đặt của hệ thống gốc)
function inheritChat(m, p) {
  if (m['telegram.chatId']) return;
  if (p._tgDmId) { m['telegram.chatId'] = p._tgDmId; m._tgChatTitle = p._tgDmTitle || 'Chat riêng của Agency'; m._tgChatDm = '1'; }
  else if (p._tgAgencyChat) { m['telegram.chatId'] = p._tgAgencyChat; m._tgChatTitle = p._tgAgencyTitle || 'Nhóm chung của Agency'; }
  else return;
  m._tgChatInherited = '1';
}
const isShared = (k) => SHARED_KEYS.includes(k) || ROOT_ONLY.includes(k) || k.startsWith('agency.');

// parent: cài đặt gốc — khi có, đây là cài đặt của 1 khách hàng: dùng chung Google/Telegram với gốc,
// còn GA4, Search Console, tài khoản Ads, chống click ảo… là riêng.
export function makeSettings(db, { parent = null, target = parent ? null : rootConfig } = {}) {
  // Mã bí mật được mã hoá trong CSDL (secrets.js); đọc ra là giá trị thật
  const dbFile = typeof db.location === 'function' ? (db.location() || ':memory:') : rootConfig.dbPath;
  const KEY = secretsKey(dbFile);
  const dec = (k, v) => (isSecretKey(k) ? unseal(v, KEY) : v);
  {
    // Mã hoá lại: mã bí mật còn lưu dạng chữ thường (bản cũ), hoặc mã hoá bằng khoá cũ (file khoá trước khi đặt SECRETS_KEY)
    const up = db.prepare('UPDATE settings SET value = ? WHERE key = ?'), olds = oldSecretsKeys(dbFile);
    for (const r of db.prepare('SELECT key, value FROM settings').all()) {
      if (!isSecretKey(r.key) || !r.value) continue;
      if (!isSealed(r.value)) { up.run(seal(r.value, KEY), r.key); continue; }
      if (olds.length && unseal(r.value, KEY, { quiet: true }) === null) {
        for (const k of olds) { const v = unseal(r.value, k, { quiet: true }); if (v !== null) { up.run(seal(v, KEY), r.key); break; } }
      }
    }
  }
  const own = () => Object.fromEntries(db.prepare('SELECT key, value FROM settings').all().map((r) => [r.key, dec(r.key, r.value)]));
  const listeners = [];
  function getAll() {
    const m = own();
    if (!parent) { inheritChat(m, m); return m; } // dự án gốc cũng là 1 dự án như mọi dự án khác
    const p = parent.getAll();
    for (const k of SHARED_KEYS) m[k] = p[k] ?? null;
    // Khách hàng mới: không lấy mã tài khoản từ biến môi trường của hệ thống gốc
    for (const k of ['ga4PropertyId', 'gscSiteUrl', 'ads.customerId', 'ads.loginCustomerId', 'ads.conversionAction', 'allowedOrigins', 'monitorUrls']) m[k] ??= '';
    inheritChat(m, p);
    return m;
  }
  const reload = () => { applySettings(getAll(), target); };

  function get(key) {
    if (TG_VIEW.includes(key)) return getAll()[key] ?? null;
    if (parent && isShared(key)) {
      return parent.get(key);
    }
    return dec(key, db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value ?? null);
  }

  function set(values) {
    const up = db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at');
    const del = db.prepare('DELETE FROM settings WHERE key = ?');
    const fwd = {};
    for (const [k, v] of Object.entries(values)) {
      if (parent && isShared(k)) { fwd[k] = v; continue; }
      if (v === null) del.run(k);
      else up.run(k, isSecretKey(k) ? seal(String(v), KEY) : String(v), Date.now());
    }
    if (Object.keys(fwd).length) parent.set(fwd); // gốc đổi → tự nạp lại cho mọi khách
    reload();
    for (const fn of listeners) fn();
  }
  const onChange = (fn) => listeners.push(fn);
  // Khách đã đóng (lưu trữ / thùng rác) thì bỏ qua — tránh lỗi "database is not open" khi gốc lưu cài đặt
  if (parent) parent.onChange(() => { if (db.isOpen !== false) reload(); });

  // Khóa ký cookie đăng nhập, tạo 1 lần và lưu lại
  function secret() {
    if (parent) return parent.secret();
    let s = get('_sessionSecret');
    if (!s) { s = crypto.randomBytes(32).toString('hex'); set({ _sessionSecret: s }); }
    return s;
  }

  if (!target) throw new Error('target');
  reload();
  return { get, set, getAll, reload, secret, onChange, target, keys: SETTING_KEYS, parent };
}

// ---------- Mật khẩu (scrypt) ----------
export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(pw, salt, 32);
  return `scrypt$${salt.toString('hex')}$${h.toString('hex')}`;
}
export function verifyPassword(pw, stored) {
  const [alg, salt, hash] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const h = crypto.scryptSync(pw, Buffer.from(salt, 'hex'), 32);
  const want = Buffer.from(hash, 'hex');
  return h.length === want.length && crypto.timingSafeEqual(h, want);
}
