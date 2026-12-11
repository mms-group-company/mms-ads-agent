// Khoảng thời gian báo cáo (giống Google Ads): từ ngày – đến ngày theo giờ Việt Nam, cả 2 ngày đều tính.
// Chấp nhận ?from=YYYY-MM-DD&to=YYYY-MM-DD hoặc kiểu cũ ?days=N (N ngày gần nhất tính đến bây giờ).
const DAY = 86400_000, VN = 7 * 3600_000;
export const vnDate = (ms) => new Date(ms + VN).toISOString().slice(0, 10);
const startOf = (ymd) => Date.parse(ymd + 'T00:00:00+07:00');
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const valid = (s) => ISO.test(s || '') && vnDate(startOf(s)) === s;

export function makeRange(from, to) {
  if (from > to) [from, to] = [to, from];
  const since = startOf(from), until = startOf(to) + DAY - 1;
  return { from, to, since, until, days: Math.round((until + 1 - since) / DAY) };
}

// Số ngày (kiểu cũ) hoặc khoảng đã có → khoảng
export function toRange(x, now = Date.now()) {
  if (x && typeof x === 'object' && Number.isFinite(x.since)) return x;
  // N ngày gần nhất = N ngày lịch theo giờ VN, tính cả hôm nay (không phải N+1 ngày)
  const days = Math.max(1, Math.floor(Number(x)) || 30);
  const from = vnDate(now - (days - 1) * DAY);
  return { from, to: vnDate(now), since: startOf(from), until: now + DAY, days };
}

export function rangeFromQuery(q, { def = 30, maxDays = 1100, now = Date.now() } = {}) {
  const f = q.get('from'), t = q.get('to');
  if (valid(f) && valid(t)) {
    const r = makeRange(f, t);
    return r.days > maxDays ? makeRange(vnDate(r.until - (maxDays - 1) * DAY), r.to) : r;
  }
  return toRange(Math.min(maxDays, Math.max(1, Number(q.get('days')) || def)), now);
}

// Kỳ so sánh: 'prev' = kỳ liền trước cùng số ngày, 'year' = cùng kỳ năm trước
export function compareRange(r, mode) {
  if (mode === 'prev') return makeRange(vnDate(r.since - r.days * DAY), vnDate(r.since - DAY));
  if (mode === 'year') {
    const back = (d) => { const [y, m, dd] = d.split('-').map(Number); const t = new Date(Date.UTC(y - 1, m - 1, dd)); if (t.getUTCMonth() !== m - 1) t.setUTCDate(0); return t.toISOString().slice(0, 10); };
    return makeRange(back(r.from), back(r.to));
  }
  return null;
}
