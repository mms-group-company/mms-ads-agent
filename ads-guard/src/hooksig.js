// Chữ ký + chống phát lại cho webhook doanh thu / tổng đài (tuỳ chọn, bật ở Cài đặt).
// Bật rồi thì bên gửi phải kèm:
//   X-AG-Timestamp: <giây Unix>                      (lệch quá 5 phút → từ chối)
//   X-AG-Signature: sha256=<hex HMAC-SHA256(khoá, "<timestamp>.<nội dung>")>
// Nội dung = thân yêu cầu (POST) hoặc phần sau dấu ? (GET). Cùng 1 chữ ký gửi lại lần 2 → từ chối (chống phát lại).
// Khoá trong đường dẫn webhook vẫn bắt buộc như cũ; chữ ký là lớp thêm cho hệ thống gửi được HMAC (Apps Script, CRM, Zapier…).
import crypto from 'node:crypto';

export const HOOKS = ['calls', 'revenue'];
const SKEW = 300; // giây
const seen = new Map(); // chữ ký đã dùng → hết hạn lúc

export const hookSign = (secret, ts, body) => crypto.createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex');

// Trả null nếu hợp lệ (hoặc chưa bật), ngược lại là lý do từ chối
export function verifyHook(settings, name, headers, body, now = Date.now()) {
  const secret = settings.get(`hookSig.${name}`);
  if (!secret) return null;
  const ts = Number(headers['x-ag-timestamp']);
  if (!Number.isFinite(ts) || Math.abs(now / 1000 - ts) > SKEW) return 'Thiếu hoặc sai X-AG-Timestamp (lệch quá 5 phút)';
  const got = String(headers['x-ag-signature'] || '').replace(/^sha256=/, '').toLowerCase();
  const want = hookSign(secret, ts, body);
  if (got.length !== want.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want))) return 'Sai chữ ký X-AG-Signature';
  for (const [k, exp] of seen) if (exp < now) seen.delete(k);
  const key = `${name}|${got}`;
  if (seen.has(key)) return 'Yêu cầu đã được gửi trước đó (phát lại)';
  seen.set(key, now + 2 * SKEW * 1000);
  return null;
}

export function hookSigStatus(settings) { return Object.fromEntries(HOOKS.map((h) => [h, { on: !!settings.get(`hookSig.${h}`) }])); }
// Bật (tạo khoá mới — chỉ hiện 1 lần) / tắt
export function setHookSig(settings, name, on) {
  if (!HOOKS.includes(name)) throw new Error('Webhook không hợp lệ');
  if (!on) { settings.set({ [`hookSig.${name}`]: null }); return { on: false }; }
  const secret = crypto.randomBytes(24).toString('base64url');
  settings.set({ [`hookSig.${name}`]: secret });
  return { on: true, secret };
}
