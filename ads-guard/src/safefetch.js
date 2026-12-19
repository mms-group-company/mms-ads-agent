// Tải trang theo địa chỉ do người dùng / khách truy cập đưa vào mà KHÔNG để máy chủ bị lợi dụng gọi vào mạng nội bộ (SSRF):
// - chỉ http(s) công khai (publicUrl: chặn localhost, IP nội bộ viết thẳng, *.local…)
// - phân giải DNS: tên miền trỏ về IP nội bộ / loopback / link-local (vd 127.0.0.1.nip.io, 169.254.169.254) → chặn
// - tự theo chuyển hướng từng bước, kiểm tra lại MỖI bước (redirect: 'follow' của fetch không kiểm tra gì)
import dns from 'node:dns/promises';
import net from 'node:net';
import { publicUrl } from './adHealth.js';
import { makeCidrMatcher } from './fraud.js';

const PRIVATE = makeCidrMatcher(['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24',
  '192.168.0.0/16', '198.18.0.0/15', '224.0.0.0/4', '240.0.0.0/4', '::/128', '::1/128', 'fc00::/7', 'fe80::/10', 'ff00::/8']);
const isPrivateIp = (ip) => { const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip); return PRIVATE(v4 ? v4[1] : ip); };

// Phân giải DNS mặc định. Khi chạy `node --test` (NODE_TEST_CONTEXT): mọi tên miền → 1 IP công khai dành cho thử nghiệm
// (198.51.100.0/24, RFC 5737) để test không phụ thuộc DNS thật của máy chạy (CI có thể trỏ tên miền giả về IP nội bộ).
// Test cần thử DNS khác thì truyền lookup riêng hoặc gọi _setLookup.
const realLookup = (h) => dns.lookup(h, { all: true, verbatim: true });
const testLookup = async () => [{ address: '198.51.100.10', family: 4 }];
let defaultLookup = process.env.NODE_TEST_CONTEXT ? testLookup : realLookup;
export const _setLookup = (fn) => { defaultLookup = fn || realLookup; };

// Tên miền có trỏ về IP nội bộ không. Không phân giải được / quá 5 giây → coi là KHÔNG an toàn (không cho qua:
// máy chủ DNS cố tình treo lần tra đầu rồi trả IP nội bộ cho lần fetch tự tra lại).
export async function resolvesPublic(u, lookup = (h) => defaultLookup(h)) {
  let host; try { host = new URL(u).hostname.replace(/^\[|\]$/g, ''); } catch { return false; }
  if (net.isIP(host)) return !isPrivateIp(host);
  let addrs;
  try { addrs = await Promise.race([lookup(host), new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 5000).unref())]); } catch { return false; }
  return !(Array.isArray(addrs) ? addrs : [addrs]).some((a) => isPrivateIp(String(a?.address ?? a)));
}
export const safeUrl = async (u) => publicUrl(u) && await resolvesPublic(u);

// fetch an toàn: follow = true thì tự theo tối đa 6 lần chuyển hướng, kiểm tra từng bước. Trả Response cuối (có .finalUrl).
export async function safeFetch(url, opts = {}, fetchImpl = (...a) => fetch(...a), { follow = true, max = 6 } = {}) {
  let cur = String(url);
  for (let hop = 0; hop <= max; hop++) {
    if (!(await safeUrl(cur))) throw new Error(hop ? 'Chuyển hướng tới địa chỉ không công khai' : 'Địa chỉ không hợp lệ (không phải trang công khai)');
    const r = await fetchImpl(cur, { ...opts, redirect: 'manual' });
    const loc = r?.headers?.get?.('location');
    if (follow && r && r.status >= 300 && r.status < 400 && loc) {
      try { await r.body?.cancel(); } catch { /* bỏ qua */ }
      cur = new URL(loc, cur).href; continue;
    }
    try { r.finalUrl = cur; } catch { /* Response chỉ đọc */ }
    return r;
  }
  throw new Error('Chuyển hướng quá nhiều lần');
}
