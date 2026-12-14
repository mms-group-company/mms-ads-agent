// Quy tắc nhận diện chuyển đổi trùng — DÙNG CHUNG cho tiếp nhận (collector.js), đánh dấu trùng (convlist.markDups),
// báo cáo (convlist.rows / detail), dọn dữ liệu (edgerepair.js) và cảnh báo (integrity.js).
//   - Có mã đơn hàng (event_id "o:<mã>", t.js gửi khi web truyền eventId): trùng KHI VÀ CHỈ KHI cùng mã đơn.
//     2 đơn thật cùng phiên cách nhau 500 ms nhưng khác mã → cả 2 được giữ; gửi lặp cùng mã → chỉ tính 1 lần.
//   - Không có mã đơn: cùng loại + cùng phiên / thiết bị cách nhau ≤ DUP_MS = 1 lần bấm bị gửi 2 lần (mã theo dõi chạy 2 bản).
export const DUP_MS = 2000;
export const orderKey = (eid) => (typeof eid === 'string' && eid.startsWith('o:') && eid.length > 2 ? eid : null);
// 'same' (cùng đơn → trùng), 'different' (đơn khác nhau / 1 bên có mã đơn → không trùng), null (không bên nào có mã → xét thời gian)
export function orderVerdict(a, b) {
  const ka = orderKey(a), kb = orderKey(b);
  if (!ka && !kb) return null;
  return ka === kb ? 'same' : 'different';
}
// Điều kiện SQL: dòng KHÔNG có mã đơn hàng (chỉ những dòng này được xét trùng theo thời gian)
export const NO_ORDER = (t = '') => `COALESCE(${t ? t + '.' : ''}event_id, '') NOT LIKE 'o:%'`;
// 2 dòng a, b (bí danh bảng) có thể là bản trùng của nhau theo mã đơn: cùng không có mã, hoặc cùng mã
export const ORDER_MATCH = (a, b) => `(${NO_ORDER(a)} AND ${NO_ORDER(b)} OR COALESCE(${a}.event_id, '') = COALESCE(${b}.event_id, '') AND ${a}.event_id LIKE 'o:%')`;
