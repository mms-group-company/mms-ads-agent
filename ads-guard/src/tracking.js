// Ngày hệ thống bắt đầu ghi nhận khách (lượt vào trang / chuyển đổi đầu tiên của mã theo dõi).
// Số liệu Google Ads kéo về được cả những ngày TRƯỚC khi gắn mã, nhưng khi đó chưa có khách liên hệ nào được ghi nhận →
// chi phí / khách, chi phí / liên hệ, ROAS chỉ được tính phần chi phí TỪ ngày bắt đầu ghi nhận; kỳ so sánh rơi vào trước ngày đó
// thì không so số khách (chỉ so số Google Ads).
const VN = 7 * 3600_000;
const vnDate = (ms) => new Date(ms + VN).toISOString().slice(0, 10);

// Thời điểm (ms) có dữ liệu khách đầu tiên, hoặc null khi chưa có gì. Tính cả lead: có nơi không gắn t.js mà nhận khách
// qua tổng đài / Zalo OA / nhập từ CRM — khi đó lead đầu tiên là lúc bắt đầu đo được khách.
export function trackingStart(db) {
  const ts = [['sessions', 'started_at'], ['conversions', 'created_at'], ['leads', 'created_at']]
    .map(([t, c]) => db.prepare(`SELECT MIN(${c}) t FROM ${t}`).get()?.t ?? null)
    .filter((x) => Number.isFinite(x) && x > 0);
  return ts.length ? Math.min(...ts) : null;
}

// Ngày (giờ VN) bắt đầu ghi nhận, 'YYYY-MM-DD' hoặc null
export const trackingSince = (db) => { const t = trackingStart(db); return t ? vnDate(t) : null; };

// Chi phí Google Ads dùng để chia cho số khách trong khoảng [from, to] (YYYY-MM-DD, giờ VN).
// campaign: lọc theo campaign_id (tuỳ chọn). Trả:
//   cost      — chi phí từ ngày bắt đầu ghi nhận (0 khi chưa ghi nhận ngày nào trong khoảng)
//   costAll   — chi phí cả khoảng
//   since     — ngày bắt đầu ghi nhận (null: chưa gắn mã)
//   partial   — khoảng có những ngày trước khi ghi nhận (đã bỏ phần chi phí đó)
//   from      — ngày đầu thực sự dùng để tính (null khi không có ngày nào)
export function trackedCost(db, from, to, since = trackingSince(db)) {
  const sum = (a, b) => (a > b ? 0 : db.prepare('SELECT COALESCE(SUM(cost), 0) c FROM ads_daily WHERE date BETWEEN ? AND ?').get(a, b).c);
  const costAll = sum(from, to);
  if (!since) return { cost: 0, costAll, since: null, partial: costAll > 0, from: null, costBefore: costAll };
  const eff = since > from ? since : from;
  const cost = eff > to ? 0 : sum(eff, to);
  return { cost, costAll, since, partial: since > from, from: eff > to ? null : eff, costBefore: costAll - cost };
}

// Chi phí theo chiến dịch (khoá = tên hoặc mã) từ ngày bắt đầu ghi nhận
export function trackedCostBy(db, from, to, key = 'campaign_name', since = trackingSince(db)) {
  const col = key === 'campaign_id' ? 'campaign_id' : 'campaign_name';
  if (!since) return new Map();
  const eff = since > from ? since : from;
  if (eff > to) return new Map();
  return new Map(db.prepare(`SELECT ${col} k, COALESCE(SUM(cost), 0) c FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY ${col}`).all(eff, to).map((x) => [x.k, x.c]));
}

// Thông tin để giao diện ghi chú; null khi khoảng không có ngày nào trước khi ghi nhận
export function trackingNote(t) {
  if (!t || !t.partial) return null;
  return { since: t.since, costBefore: Math.round(t.costBefore || 0), from: t.from };
}

// Kỳ (YYYY-MM-DD) có nằm trọn sau ngày bắt đầu ghi nhận không — dùng để quyết định có so số khách với kỳ trước
export const fullyTracked = (from, since) => !!since && from >= since;
