// Đăng nhập 2 lớp: mã 6 số đổi mỗi 30 giây (chuẩn TOTP RFC 6238, dùng được với Google Authenticator, Microsoft Authenticator, Authy…)
// + mã dự phòng dùng 1 lần. Khóa bí mật được mã hóa (AES-256-GCM) trước khi lưu.
import crypto from 'node:crypto';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32Encode(buf) {
  let bits = 0, v = 0, out = '';
  for (const b of buf) { v = (v << 8) | b; bits += 8; while (bits >= 5) { out += B32[(v >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(v << (5 - bits)) & 31];
  return out;
}
export function base32Decode(s) {
  const clean = String(s).toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0, v = 0; const out = [];
  for (const c of clean) {
    const i = B32.indexOf(c); if (i < 0) throw new Error('Khóa không hợp lệ');
    v = (v << 5) | i; bits += 5;
    if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

export const newSecret = () => base32Encode(crypto.randomBytes(20));

export function hotp(secret, counter) {
  const buf = Buffer.alloc(8); buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', base32Decode(secret)).update(buf).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1_000_000).padStart(6, '0');
}
export const counterAt = (ms = Date.now()) => Math.floor(ms / 30_000);
export const totp = (secret, ms = Date.now()) => hotp(secret, counterAt(ms));

// Mã đúng (cho lệch ±1 bước = ±30 giây do đồng hồ điện thoại) và chưa dùng → trả bước thời gian; sai → null
export function verifyTotp(secret, code, { last = -1, now = Date.now() } = {}) {
  const c = String(code || '').replace(/\D/g, '');
  if (c.length !== 6) return null;
  const t = counterAt(now);
  for (const k of [t, t - 1, t + 1]) {
    if (k <= last) continue; // chống dùng lại mã vừa dùng
    const want = hotp(secret, k);
    if (crypto.timingSafeEqual(Buffer.from(want), Buffer.from(c))) return k;
  }
  return null;
}

export function otpauthUri(secret, account, issuer = 'Ads Guard') {
  const e = encodeURIComponent;
  return `otpauth://totp/${e(issuer)}:${e(account)}?secret=${secret}&issuer=${e(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

// Mã dự phòng: 10 mã dạng xxxx-xxxx, chỉ lưu bản băm
export function recoveryCodes(n = 10) {
  return Array.from({ length: n }, () => { const h = crypto.randomBytes(5).toString('hex'); return `${h.slice(0, 5)}-${h.slice(5)}`; });
}
export const hashCode = (c) => crypto.createHash('sha256').update(String(c).toLowerCase().replace(/[^a-z0-9]/g, '')).digest('hex');

// Mã hóa trạng thái 2 lớp bằng khóa của hệ thống
const keyOf = (secret) => crypto.createHash('sha256').update('ads-guard-2fa|' + secret).digest();
export function seal(obj, secret) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', keyOf(secret), iv);
  const enc = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return `v1.${iv.toString('base64url')}.${c.getAuthTag().toString('base64url')}.${enc.toString('base64url')}`;
}
export function unseal(s, secret) {
  if (!s || !String(s).startsWith('v1.')) return null;
  try {
    const [, iv, tag, enc] = String(s).split('.');
    const d = crypto.createDecipheriv('aes-256-gcm', keyOf(secret), Buffer.from(iv, 'base64url'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return JSON.parse(Buffer.concat([d.update(Buffer.from(enc, 'base64url')), d.final()]).toString('utf8'));
  } catch { return null; }
}
