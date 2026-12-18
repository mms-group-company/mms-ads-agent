// Mã hoá mã bí mật (token Google, Telegram, SMTP, khoá thanh toán…) trước khi ghi vào CSDL (AES-256-GCM).
// Lộ file .db (sao chép nhầm, ổ đĩa, bản chụp) không lộ token. Khoá giải mã KHÔNG nằm trong CSDL:
//  - biến môi trường SECRETS_KEY (khuyên dùng: đặt trên Railway, chuỗi bất kỳ ≥ 32 ký tự), hoặc
//  - file .secrets.key cạnh file CSDL (tự tạo lần đầu, quyền 600). Mất file / đổi SECRETS_KEY → phải kết nối lại các dịch vụ.
// Giá trị cũ chưa mã hoá vẫn đọc được và được mã hoá lại ngay khi mở CSDL.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const SECRET_KEYS = ['ipapi.key', 'google.clientSecret', 'google.refreshToken', 'ads.developerToken', 'telegram.botToken', 'ai.apiKey',
  '_sessionSecret', '_tgSecret', '_scriptKey', 'agency.smtpPass', 'saas.vnpaySecret', 'saas.momoSecret',
  'zalo.secretKey', 'zalo.refreshToken', '_zaloAccess', 'fb.token', 'tiktok.token', 'zaloHook.oaSecret', 'zaloHook.key', 'seo.serpPassword'];
const SET = new Set(SECRET_KEYS);
export const isSecretKey = (k) => SET.has(k) || String(k).startsWith('hookSig.');

const PREFIX = 'enc:v1:';
const keys = new Map(); // nơi lấy khoá → khoá 32 byte
const derive = (s) => crypto.createHash('sha256').update('ads-guard-secrets|' + s).digest();

// dbFile: đường dẫn file CSDL (để đặt file khoá cạnh nó); ':memory:' / rỗng → khoá tạm trong bộ nhớ
export function secretsKey(dbFile = '') {
  const env = process.env.SECRETS_KEY;
  if (env) { if (!keys.has('env')) keys.set('env', derive(env)); return keys.get('env'); }
  if (!dbFile || dbFile === ':memory:') { if (!keys.has('mem')) keys.set('mem', crypto.randomBytes(32)); return keys.get('mem'); }
  return fileKey(dbFile, true);
}
// Khoá cũ còn đọc được (vd. trước đây dùng file khoá, nay đặt SECRETS_KEY) → giải mã rồi mã hoá lại bằng khoá mới
export function oldSecretsKeys(dbFile = '') {
  if (!process.env.SECRETS_KEY || !dbFile || dbFile === ':memory:') return [];
  const k = fileKey(dbFile, false);
  return k ? [k] : [];
}
function fileKey(dbFile, create) {
  const f = path.join(path.dirname(path.resolve(dbFile)), '.secrets.key');
  if (keys.has(f)) return keys.get(f);
  let raw;
  try { raw = fs.readFileSync(f, 'utf8').trim(); } catch {
    if (!create) return null;
    raw = crypto.randomBytes(32).toString('hex');
    try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, raw + '\n', { mode: 0o600, flag: 'wx' }); }
    catch (e) { if (e.code === 'EEXIST') raw = fs.readFileSync(f, 'utf8').trim(); else throw e; }
  }
  const k = derive(raw);
  keys.set(f, k);
  return k;
}

export const isSealed = (v) => typeof v === 'string' && v.startsWith(PREFIX);

export function seal(value, key) {
  if (value === null || value === undefined || value === '' || isSealed(value)) return value;
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(String(value), 'utf8'), c.final()]);
  return PREFIX + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}

// Giải mã; sai khoá / hỏng → null (coi như chưa kết nối) và báo 1 lần trong log
let warned = false;
export function unseal(value, key, { quiet = false } = {}) {
  if (!isSealed(value)) return value;
  try {
    const b = Buffer.from(value.slice(PREFIX.length), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
  } catch {
    if (quiet) return null;
    if (!warned) { warned = true; console.error('[secrets] Không giải mã được mã bí mật — SECRETS_KEY / file .secrets.key đã đổi? Cần kết nối lại Google / Telegram…'); }
    return null;
  }
}

export function _resetSecretsKeys() { keys.clear(); warned = false; }
