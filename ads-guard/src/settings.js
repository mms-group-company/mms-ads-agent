// Lưu/đọc cài đặt trong SQLite và áp vào config đang chạy.
import crypto from 'node:crypto';
import { applySettings, SETTING_KEYS } from './config.js';

export function makeSettings(db) {
  const getAll = () => Object.fromEntries(db.prepare('SELECT key, value FROM settings').all().map((r) => [r.key, r.value]));
  const reload = () => applySettings(getAll());

  function get(key) { return db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value ?? null; }

  function set(values) {
    const up = db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at');
    const del = db.prepare('DELETE FROM settings WHERE key = ?');
    for (const [k, v] of Object.entries(values)) {
      if (v === null) del.run(k);
      else up.run(k, String(v), Date.now());
    }
    reload();
  }

  // Khóa ký cookie đăng nhập, tạo 1 lần và lưu lại
  function secret() {
    let s = get('_sessionSecret');
    if (!s) { s = crypto.randomBytes(32).toString('hex'); set({ _sessionSecret: s }); }
    return s;
  }

  reload();
  return { get, set, getAll, reload, secret, keys: SETTING_KEYS };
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
