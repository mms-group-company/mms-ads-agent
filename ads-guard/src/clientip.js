// Lấy IP thật của khách khi chạy sau proxy (Railway, Nginx, Cloudflare…).
// Header X-Forwarded-For do TRÌNH DUYỆT gửi lên có thể bị làm giả: phần bên TRÁI là do khách tự ghi, chỉ phần bên PHẢI
// là do proxy của mình thêm vào. Trước đây lấy phần tử đầu tiên (bên trái) + tin luôn CF-Connecting-IP / X-Real-IP
// → kẻ xấu đổi IP tùy ý: né giới hạn 120 sự kiện/phút, và "đổ tội" click ảo cho IP của khách thật (bị chặn trong Google Ads).
import net from 'node:net';
import { normalizeIp, makeCidrMatcher } from './fraud.js';
import { RAILWAY_EDGE } from './edgecidrs.js';

// Dải IP Cloudflare (https://www.cloudflare.com/ips/) — chỉ tin CF-Connecting-IP khi yêu cầu thật sự đi qua Cloudflare
const CLOUDFLARE = [
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18',
  '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13',
  '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
  '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32',
];
const PRIVATE = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.0/8', '100.64.0.0/10', '169.254.0.0/16', 'fc00::/7', 'fe80::/10', '::1/128'];
const isCloudflare = makeCidrMatcher(CLOUDFLARE);
const isPrivate = makeCidrMatcher(PRIVATE);
// Máy chủ biên của nhà cung cấp hosting (Railway edge trên DataPacket…) + dải thêm bằng biến TRUSTED_PROXIES.
// Các IP này là "proxy của mình", không bao giờ là khách.
const EXTRA = String(process.env.TRUSTED_PROXIES || '').split(/[\s,]+/).filter(Boolean);
let isEdge = makeCidrMatcher([...RAILWAY_EDGE, ...EXTRA]);
export const isProxyIp = (ip) => { const x = clean(ip) || normalizeIp(ip); return !!x && (isEdge(x) || isCloudflare(x)); };
export function _setTrustedProxies(cidrs) { isEdge = makeCidrMatcher([...RAILWAY_EDGE, ...cidrs]); }

const clean = (v) => {
  let ip = normalizeIp(String(v || '').trim().replace(/^"|"$/g, ''));
  // "1.2.3.4:5678" hoặc "[2001:db8::1]:443"
  const m = /^\[([^\]]+)\](?::\d+)?$/.exec(ip) || /^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/.exec(ip);
  if (m) ip = normalizeIp(m[1]);
  return net.isIP(ip) ? ip : '';
};

// hops = số proxy của mình đứng trước ứng dụng (Railway / Nginx = 1). Mỗi proxy thêm 1 IP vào cuối X-Forwarded-For.
export function pickClientIp(headers, remoteAddress, { trustProxy = false, hops = 1 } = {}) {
  const remote = clean(remoteAddress) || normalizeIp(remoteAddress);
  if (!trustProxy) return remote;
  const xff = String(headers['x-forwarded-for'] || '').split(',').map(clean);
  let ip = '';
  if (xff.length && xff.some(Boolean)) {
    // Lấy từ PHẢI sang: bỏ qua (hops - 1) proxy của mình, rồi bỏ qua các IP nội bộ (proxy nội bộ của nhà cung cấp)
    // Bỏ qua cả máy chủ biên của nhà cung cấp hosting: từ ~11/12/2026 edge Railway ghi IP CỦA NÓ (DataPacket) vào đây
    let i = xff.length - Math.max(1, hops);
    while (i > 0 && (!xff[i] || isPrivate(xff[i]) || isEdge(xff[i]))) i--;
    ip = xff[Math.max(0, i)] || '';
  } else {
    ip = clean(headers['x-real-ip']);
  }
  ip = ip || remote;
  // Đi qua Cloudflare: IP mình thấy là máy chủ Cloudflare → IP khách thật nằm trong CF-Connecting-IP.
  // IP mình thấy là máy chủ biên của hosting (Railway edge ghi đè X-Forwarded-For bằng IP của nó, che mất IP Cloudflare)
  // → cũng tin CF-Connecting-IP: Cloudflare luôn ghi đè header này, khách gửi kèm qua Cloudflare không giả được.
  const cf = clean(headers['cf-connecting-ip']);
  // Riêng trường hợp chỉ thấy máy chủ biên Railway: nếu X-Real-IP (Railway ghi đè) là IP thường, KHÔNG phải Cloudflare
  // → yêu cầu gọi thẳng tên miền Railway, bỏ qua Cloudflare, CF-Connecting-IP là do khách tự ghi (giả IP người khác) → bỏ.
  const real = clean(headers['x-real-ip']);
  const direct = !!real && !isCloudflare(real) && !isEdge(real) && !isPrivate(real);
  if (cf && !isEdge(cf) && (isCloudflare(ip) || isCloudflare(remote) || (isEdge(ip) && !direct))) return cf;
  // Không có CF-Connecting-IP mà X-Real-IP (Railway ghi đè, khách không giả được) là IP khác máy chủ biên → dùng nó
  if (isEdge(ip) && real && !isEdge(real) && !isPrivate(real)) return isCloudflare(real) && cf ? cf : real;
  return ip;
}
