// Đăng nhập quản trị bằng cookie ký HMAC (thay Basic Auth).
import crypto from 'node:crypto';
import { config } from './config.js';
import { hashPassword, verifyPassword } from './settings.js';

const COOKIE = 'ag_session';
const TTL = 30 * 86400_000;

export function parseCookies(req) {
  return Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0])
    .map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
}

export function makeAuth(settings) {
  const sign = (data) => crypto.createHmac('sha256', settings.secret()).update(data).digest('base64url');

  // Tài khoản quản trị: ưu tiên mật khẩu đã đặt trong trang quản trị, nếu chưa có thì dùng ADMIN_PASSWORD
  const adminUser = () => settings.get('_adminUser') || config.adminUser || 'admin';
  const hasAccount = () => !!(settings.get('_adminHash') || config.adminPassword);

  function checkPassword(user, pw) {
    if (!user || !pw || user !== adminUser()) return false;
    const h = settings.get('_adminHash');
    if (h) return verifyPassword(pw, h);
    if (!config.adminPassword) return false;
    const a = Buffer.from(pw), b = Buffer.from(config.adminPassword);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  function setAccount(user, pw) { settings.set({ _adminUser: user, _adminHash: hashPassword(pw) }); }

  function issue(res, req) {
    const exp = Date.now() + TTL;
    const data = `${adminUser()}|${exp}`;
    const secure = isHttps(req) ? '; Secure' : '';
    res.setHeader('set-cookie', `${COOKIE}=${encodeURIComponent(`${data}|${sign(data)}`)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${TTL / 1000}${secure}`);
  }
  function clear(res) { res.setHeader('set-cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`); }

  function isAuthed(req) {
    const v = parseCookies(req)[COOKIE];
    if (!v) return false;
    const [user, exp, sig] = v.split('|');
    if (!sig || Number(exp) < Date.now() || user !== adminUser()) return false;
    const want = sign(`${user}|${exp}`);
    return sig.length === want.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want));
  }

  return { hasAccount, checkPassword, setAccount, issue, clear, isAuthed, adminUser };
}

export function isHttps(req) {
  return (config.trustProxy && String(req.headers['x-forwarded-proto'] || '').startsWith('https')) || !!req.socket.encrypted;
}

export function publicBaseUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
  const host = (config.trustProxy && req.headers['x-forwarded-host']) || req.headers.host;
  return `${isHttps(req) ? 'https' : 'http'}://${host}`;
}
