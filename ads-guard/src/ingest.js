// Khóa nhận sự kiện (ingestion token) riêng cho từng khách hàng.
// t.js của khách nào thì được máy chủ chèn sẵn khóa của khách đó và gửi kèm mọi sự kiện (trường "k").
// /collect của khách A từ chối sự kiện mang khóa khác (gắn nhầm mã của khách B, script gửi bừa) và — sau thời gian chuyển đổi —
// từ chối sự kiện không có khóa (công cụ gửi thẳng vào /collect mà không tải t.js).
// Lưu ý: khóa nằm công khai trong t.js nên KHÔNG thay được danh sách tên miền cho phép (allowedOrigins); đây là lớp chặn thêm,
// đổi được bất cứ lúc nào (khóa cũ còn dùng được 1 giờ vì trình duyệt giữ t.js 5 phút).
import crypto from 'node:crypto';

export const GRACE_MS = 24 * 3600_000;  // sau khi có khóa: còn nhận sự kiện không khóa trong 24 giờ (t.js cũ trong bộ nhớ đệm, trang đã mở sẵn)
export const ROTATE_GRACE_MS = 3600_000; // khóa cũ sau khi đổi còn dùng được 1 giờ
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

export function makeIngestKey(settings) {
  const n = (k) => Number(settings.get(k) || 0);
  function current(now = Date.now()) {
    let k = settings.get('_ingestKey');
    if (!k) { k = crypto.randomBytes(12).toString('hex'); settings.set({ _ingestKey: k, _ingestKeyAt: String(now) }); }
    return k;
  }
  function rotate(now = Date.now()) {
    const prev = settings.get('_ingestKey');
    const k = crypto.randomBytes(12).toString('hex');
    settings.set({ _ingestKey: k, _ingestKeyPrev: prev || null, _ingestKeyRotAt: String(now), ...(prev ? {} : { _ingestKeyAt: String(now) }) });
    return k;
  }
  // 'ok' | 'legacy' (chưa có khóa / còn trong thời gian chuyển đổi) | false (từ chối)
  function check(k, now = Date.now()) {
    const key = settings.get('_ingestKey');
    if (!key) return 'legacy';
    if (typeof k === 'string' && k) {
      if (safeEq(k, key)) return 'ok';
      const prev = settings.get('_ingestKeyPrev');
      if (prev && safeEq(k, prev) && now - n('_ingestKeyRotAt') < ROTATE_GRACE_MS) return 'ok';
      return false;
    }
    return now - n('_ingestKeyAt') < GRACE_MS ? 'legacy' : false;
  }
  function status(now = Date.now()) {
    const at = n('_ingestKeyAt');
    return { on: !!settings.get('_ingestKey'), enforced: !!at && now - at >= GRACE_MS, since: at || null, rotatedAt: n('_ingestKeyRotAt') || null };
  }
  return { current, rotate, check, status };
}
