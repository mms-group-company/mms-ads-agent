// Loại trừ nhân viên nội bộ (marketing, sale, quản trị web) khỏi số liệu: lượt xem, phiên, click, khách, chuyển đổi, cờ click ảo.
// 3 lớp, lớp nào khớp cũng bỏ:
//  1) Trang quản trị: mã theo dõi tự không gửi gì ở /wp-admin, /wp-login.php, trang xem trước / trình dựng trang, và khi có thanh
//     quản trị WordPress (#wpadminbar — chỉ hiện với người đăng nhập quản trị). Thấy thanh quản trị 1 lần → đánh dấu luôn thiết bị.
//  2) Thiết bị nhân viên: mở link website có ?ag_internal=1 một lần trên mỗi trình duyệt / điện thoại → không ghi nữa (?ag_internal=0 để bỏ).
//  3) IP văn phòng (IP / dải CIDR): máy chủ bỏ mọi sự kiện từ các IP này.
// Ngoại lệ: phiên chạy thử đo lường (?ag_test=…) vẫn ghi để kiểm tra luồng.
import { makeCidrMatcher, normalizeIp, validIpOrCidr } from './fraud.js';

const KEY_IPS = 'internal.ips', KEY_WP = 'internal.wp';

export function parseIps(text) {
  const items = String(text || '').split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
  const ok = [], bad = [];
  for (const x of items) { const v = x.includes('/') ? x : normalizeIp(x) || x; (validIpOrCidr(v, { minV4: 24, minV6: 48 }) ? ok : bad).push(v); }
  return { ok: [...new Set(ok)].slice(0, 100), bad };
}

export function makeInternal({ settings }) {
  let cache = { raw: null, match: () => false };
  const raw = () => String(settings.get(KEY_IPS) || '');
  function matcher() {
    const r = raw();
    if (cache.raw !== r) cache = { raw: r, match: r ? makeCidrMatcher(parseIps(r).ok) : () => false };
    return cache.match;
  }
  const isInternalIp = (ip) => !!ip && matcher()(normalizeIp(ip) || ip);
  const wpOn = () => settings.get(KEY_WP) !== '0';
  // Sự kiện từ IP văn phòng: bỏ, trừ phiên chạy thử đo lường
  function drop(ev, ip) {
    if (!isInternalIp(ip)) return false;
    const u = String(ev?.url || '') + ' ' + String(ev?.landing_url || '') + ' ' + String(ev?.referrer || '');
    return !/[?&#]ag_test=/.test(u);
  }
  function get() { return { ips: parseIps(raw()).ok, wp: wpOn() }; }
  function save(b = {}) {
    const set = {};
    if (b.ips !== undefined) {
      const p = parseIps(Array.isArray(b.ips) ? b.ips.join('\n') : b.ips);
      if (p.bad.length) throw Object.assign(new Error(`IP / dải không hợp lệ hoặc quá rộng (dải IPv4 tối thiểu /24 để không loại nhầm khách cùng nhà mạng): ${p.bad.slice(0, 5).join(', ')}`), { status: 400 });
      set[KEY_IPS] = p.ok.join(',');
    }
    if (b.wp !== undefined) set[KEY_WP] = b.wp ? '1' : '0';
    if (Object.keys(set).length) settings.set(set);
    return get();
  }
  // Cấu hình chèn vào mã theo dõi: chỉ khi TẮT tự nhận trang quản trị (mặc định bật)
  const trackerConfig = () => (wpOn() ? null : { wp: 0 });
  return { get, save, drop, isInternalIp, trackerConfig };
}
