// XEM TRƯỚC (chỉ đọc) những chuyển đổi có thể khôi phục từ conversions_twin_backup.
// Bối cảnh: purgeBadData() (PR #107) chuyển "bản sinh đôi" (cùng loại, cùng phiên / thiết bị, cách nhau ≤ 2 giây) sang bảng lưu rồi xoá.
// Quy tắc cũ không xét mã đơn hàng → 2 ĐƠN THẬT khác mã gửi gần nhau có thể đã bị coi là 1. Bản xem trước này chỉ đếm, KHÔNG ghi gì:
//   - restorable: dòng trong bảng lưu có mã đơn hàng ("o:<mã>") mà bảng conversions không còn dòng nào cùng mã → đơn thật bị xoá nhầm
//   - sameOrder:  dòng có mã đơn nhưng conversions đã có dòng cùng mã → đúng là gửi lặp, không khôi phục
//   - noOrder:    dòng không có mã đơn → không phân biệt được 2 đơn thật với 1 lần bấm gửi 2 lần, không khôi phục tự động
export const TWIN_RESTORE_SQL = {
  summary: `SELECT
      SUM(CASE WHEN b.event_id LIKE 'o:%' AND NOT EXISTS (SELECT 1 FROM conversions c WHERE c.event_id = b.event_id) THEN 1 ELSE 0 END) AS restorable,
      COALESCE(SUM(CASE WHEN b.event_id LIKE 'o:%' AND NOT EXISTS (SELECT 1 FROM conversions c WHERE c.event_id = b.event_id) THEN b.value ELSE 0 END), 0) AS restorable_value,
      SUM(CASE WHEN b.event_id LIKE 'o:%' AND EXISTS (SELECT 1 FROM conversions c WHERE c.event_id = b.event_id) THEN 1 ELSE 0 END) AS same_order,
      SUM(CASE WHEN COALESCE(b.event_id, '') NOT LIKE 'o:%' THEN 1 ELSE 0 END) AS no_order,
      COUNT(*) AS total
    FROM conversions_twin_backup b`,
  // Mã đơn trùng nhau NGAY TRONG bảng lưu (cùng 1 đơn bị lưu 2 lần) → chỉ tính 1 lần: lấy dòng sớm nhất mỗi mã
  rows: `SELECT b.id, b.event_id, b.name, b.value, b.currency, b.created_at, b.session_id, b.gclid IS NOT NULL AS has_gclid
    FROM conversions_twin_backup b
    WHERE b.event_id LIKE 'o:%' AND NOT EXISTS (SELECT 1 FROM conversions c WHERE c.event_id = b.event_id)
      AND b.id = (SELECT MIN(x.id) FROM conversions_twin_backup x WHERE x.event_id = b.event_id)
    ORDER BY b.created_at LIMIT ?`,
  byName: `SELECT b.name, COUNT(DISTINCT b.event_id) AS orders, COALESCE(SUM(b.value), 0) AS value
    FROM conversions_twin_backup b
    WHERE b.event_id LIKE 'o:%' AND NOT EXISTS (SELECT 1 FROM conversions c WHERE c.event_id = b.event_id)
      AND b.id = (SELECT MIN(x.id) FROM conversions_twin_backup x WHERE x.event_id = b.event_id)
    GROUP BY b.name ORDER BY orders DESC`,
};

export function twinRestorePreview(db, { limit = 200 } = {}) {
  const has = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'conversions_twin_backup'").get();
  if (!has) return { table: false, restorable: 0, restorableValue: 0, sameOrder: 0, noOrder: 0, total: 0, byName: [], rows: [] };
  const s = db.prepare(TWIN_RESTORE_SQL.summary).get();
  const rows = db.prepare(TWIN_RESTORE_SQL.rows).all(limit);
  // Giá trị theo đơn (mỗi mã 1 lần), không cộng lặp nếu bảng lưu có 2 dòng cùng mã
  const byName = db.prepare(TWIN_RESTORE_SQL.byName).all();
  const uniqValue = byName.reduce((a, r) => a + Number(r.value || 0), 0), uniqOrders = byName.reduce((a, r) => a + Number(r.orders || 0), 0);
  return { table: true, restorable: uniqOrders, restorableRows: Number(s.restorable || 0), restorableValue: uniqValue, sameOrder: Number(s.same_order || 0),
    noOrder: Number(s.no_order || 0), total: Number(s.total || 0), byName, rows };
}
