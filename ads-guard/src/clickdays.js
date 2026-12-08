// Tra lại từ khóa cho khách có mã click Google (gclid) mà chưa ghép được: Google chỉ cho hỏi click theo TỪNG NGÀY
// (tối đa 90 ngày trước) → tìm ngày click của các gclid còn thiếu (lượt vào web đầu tiên, nếu không có thì ngày gửi form)
// rồi hỏi ngày đó và ngày liền trước. Mỗi ngày chỉ hỏi 1 lần.
const DAY = 86400_000;
const vn = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);

function ensure(db) {
  db.exec('CREATE TABLE IF NOT EXISTS click_days_done (date TEXT PRIMARY KEY, at INTEGER)');
}

// gclid đã thấy trên web (lead / chuyển đổi / cuộc gọi) nhưng chưa có trong gclid_map, kèm ngày đoán là ngày click
export function missingGclids(db, now = Date.now()) {
  const since = now - 90 * DAY;
  return db.prepare(`SELECT g.gclid, MIN(g.t) AS t FROM (
      SELECT l.gclid, COALESCE((SELECT MIN(s.started_at) FROM sessions s WHERE s.gclid = l.gclid), l.created_at) AS t FROM leads l WHERE l.gclid IS NOT NULL AND l.gclid != '' AND l.created_at >= ?
      UNION ALL
      SELECT c.gclid, COALESCE((SELECT MIN(s.started_at) FROM sessions s WHERE s.gclid = c.gclid), c.created_at) FROM conversions c WHERE c.gclid IS NOT NULL AND c.gclid != '' AND c.created_at >= ?
    ) g LEFT JOIN gclid_map m ON m.gclid = g.gclid WHERE m.gclid IS NULL GROUP BY g.gclid`).all(since, since);
}

// Những ngày cần hỏi Google (bỏ hôm nay / hôm qua vì lượt đồng bộ thường đã lấy, bỏ ngày đã hỏi, bỏ ngày quá 89 ngày)
export function missingClickDays(db, now = Date.now(), max = 10) {
  ensure(db);
  const done = new Set(db.prepare('SELECT date FROM click_days_done').all().map((r) => r.date));
  const today = vn(now), yest = vn(now - DAY), oldest = vn(now - 88 * DAY); // chừa 1–2 ngày vì múi giờ tài khoản có thể khác
  const days = new Set();
  for (const g of missingGclids(db, now)) for (const d of [vn(g.t), vn(g.t - DAY)]) if (d < yest && d !== today && d >= oldest && !done.has(d)) days.add(d);
  return [...days].sort().reverse().slice(0, max);
}

export function markClickDays(db, days, now = Date.now()) {
  ensure(db);
  const st = db.prepare('INSERT OR REPLACE INTO click_days_done VALUES (?, ?)');
  for (const d of days) if (/^\d{4}-\d{2}-\d{2}$/.test(String(d))) st.run(String(d), now);
  db.prepare('DELETE FROM click_days_done WHERE date < ?').run(vn(now - 100 * DAY));
}

export function clickDaysStatus(db, now = Date.now()) {
  ensure(db);
  const since = now - 90 * DAY;
  const leads = db.prepare(`SELECT COUNT(*) n, SUM(CASE WHEN l.gclid IS NOT NULL AND l.gclid != '' THEN 1 ELSE 0 END) g,
      SUM(CASE WHEN m.gclid IS NOT NULL THEN 1 ELSE 0 END) mapped, SUM(CASE WHEN m.gclid IS NULL AND l.utm_term IS NOT NULL AND l.utm_term != '' THEN 1 ELSE 0 END) term
    FROM leads l LEFT JOIN gclid_map m ON m.gclid = l.gclid WHERE l.created_at >= ?`).get(since);
  return { leads: leads.n || 0, withGclid: leads.g || 0, mapped: leads.mapped || 0, fromLink: leads.term || 0, pendingDays: missingClickDays(db, now, 100).length,
    doneDays: db.prepare('SELECT COUNT(*) n FROM click_days_done').get().n };
}
