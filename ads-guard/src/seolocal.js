// 📍 SEO › Địa phương: Google Business Profile (hồ sơ doanh nghiệp trên Google Maps / Tìm kiếm).
// Lượt hiển thị trên Tìm kiếm / Maps, lượt gọi, vào web, chỉ đường, nhắn tin; từ khóa khách gõ rồi thấy doanh nghiệp;
// đánh giá mới (báo Telegram khi có đánh giá ≤ 3 sao), đánh giá chưa trả lời, trả lời ngay trong Ads Guard.
// Cần quyền business.manage — chỉ xin khi Sếp bấm "Cấp quyền Google Business Profile" (không bắt mọi người cấp).
const DAY = 86400_000;
const vnDate = (ms = Date.now()) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const addDays = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
const safe = (fn, d) => { try { return fn(); } catch { return d; } };
const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const sget = (db, k) => safe(() => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value, null);
const sset = (db, k, v) => db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').run(k, String(v), Date.now());

export const GBP_LABEL = {
  BUSINESS_IMPRESSIONS_MOBILE_SEARCH: 'Hiển thị: Tìm kiếm trên điện thoại', BUSINESS_IMPRESSIONS_DESKTOP_SEARCH: 'Hiển thị: Tìm kiếm trên máy tính',
  BUSINESS_IMPRESSIONS_MOBILE_MAPS: 'Hiển thị: Maps trên điện thoại', BUSINESS_IMPRESSIONS_DESKTOP_MAPS: 'Hiển thị: Maps trên máy tính',
  CALL_CLICKS: 'Bấm gọi', WEBSITE_CLICKS: 'Bấm vào website', BUSINESS_DIRECTION_REQUESTS: 'Hỏi đường đi', BUSINESS_CONVERSATIONS: 'Nhắn tin',
};
const ACTIONS = ['CALL_CLICKS', 'WEBSITE_CLICKS', 'BUSINESS_DIRECTION_REQUESTS', 'BUSINESS_CONVERSATIONS'];

// Đồng bộ (chạy trong lượt đồng bộ, tối đa 1 lần / 12 giờ): số liệu 60 ngày, từ khóa 3 tháng, đánh giá
export function gbpDue(db, now = Date.now()) { return !!sget(db, 'gbp.location') && now - (Number(sget(db, '_gbpAt')) || 0) >= 12 * 3600_000; }
export async function syncGbp(db, g, now = Date.now()) {
  const loc = sget(db, 'gbp.location'), acc = sget(db, 'gbp.account');
  if (!loc) return 'chưa chọn địa điểm';
  const out = [], err = [];
  const to = addDays(vnDate(now), -2), from = addDays(to, -59);
  try {
    const rows = await g.fetchGbpDaily(loc, from, to);
    const st = db.prepare('INSERT OR REPLACE INTO gbp_daily (date, location, metric, value) VALUES (?,?,?,?)');
    for (const r of rows) st.run(r.date, loc, r.metric, r.value);
    out.push(`${rows.length} số liệu ngày`);
  } catch (e) { err.push(`số liệu: ${e.message}`); if (e.code === 'NO_GBP_SCOPE') throw e; }
  try {
    const m2 = addDays(vnDate(now), -35).slice(0, 7), m1d = new Date(Date.parse(m2 + '-01T00:00:00Z')); m1d.setUTCMonth(m1d.getUTCMonth() - 2);
    const m1 = m1d.toISOString().slice(0, 7);
    const kw = await g.fetchGbpKeywords(loc, m1, m2);
    db.prepare('DELETE FROM gbp_keywords WHERE location = ? AND month = ?').run(loc, `${m1}..${m2}`);
    const st = db.prepare('INSERT OR REPLACE INTO gbp_keywords (month, location, keyword, value, threshold) VALUES (?,?,?,?,?)');
    for (const k of kw) st.run(`${m1}..${m2}`, loc, k.keyword, k.value, k.threshold);
    out.push(`${kw.length} từ khóa`);
  } catch (e) { err.push(`từ khóa: ${e.message}`); }
  if (acc) {
    try {
      const first = !safe(() => db.prepare('SELECT 1 FROM gbp_reviews WHERE location = ? LIMIT 1').get(loc), null);
      const R = await g.fetchGbpReviews(acc, loc);
      const st = db.prepare(`INSERT INTO gbp_reviews (id, location, rating, comment, created, replied, reply, author, seen_at, notified) VALUES (?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET rating = excluded.rating, comment = excluded.comment, replied = excluded.replied, reply = excluded.reply`);
      for (const r of R.reviews) st.run(r.id, loc, r.rating, r.comment.slice(0, 4000), r.created, r.replied ? 1 : 0, r.reply.slice(0, 4000), r.author.slice(0, 80), now, first ? 1 : 0);
      sset(db, '_gbpRating', JSON.stringify({ average: R.average, total: R.total, at: now }));
      out.push(`${R.reviews.length} đánh giá`);
    } catch (e) { err.push(`đánh giá: ${e.message}`); }
  }
  sset(db, '_gbpAt', now);
  if (err.length && !out.length) throw new Error(err.join(' · '));
  return out.join(' · ') + (err.length ? ' · LỖI ' + err.join(' · ') : '');
}

export function makeSeoLocal({ db, settings, google = null, send = null, dashUrl = () => '', now: nowFn = () => Date.now() }) {
  const scopes = () => String((settings.parent ? settings.parent.get('_googleScopes') : settings.get('_googleScopes')) || '');
  const cfg = () => ({ location: settings.get('gbp.location') || '', account: settings.get('gbp.account') || '', title: settings.get('gbp.title') || '',
    scope: scopes() ? scopes().includes('business.manage') : null, at: Number(settings.get('_gbpAt') || 0) || null, connected: !!settings.get('google.refreshToken') });
  async function locations() { if (!google?.listGbpLocations) throw new Error('Chưa sẵn sàng'); return google.listGbpLocations(); }
  function setLocation({ account = '', location = '', title = '' } = {}) {
    if (location && !/^locations\/\d+$/.test(location)) throw new Error('Địa điểm không hợp lệ');
    if (account && !/^accounts\/\d+$/.test(account)) throw new Error('Tài khoản không hợp lệ');
    settings.set({ 'gbp.location': location || null, 'gbp.account': account || null, 'gbp.title': String(title || '').slice(0, 200) || null, _gbpAt: '0' });
    return cfg();
  }
  async function syncNow() { if (!google) throw new Error('Chưa sẵn sàng'); const r = await syncGbp(db, google, nowFn()); return { result: r, report: report(null) }; }

  function report(R) {
    const C = cfg(); if (!C.location) return { cfg: C, ready: false };
    const last = safe(() => db.prepare('SELECT MAX(date) d FROM gbp_daily WHERE location = ?').get(C.location)?.d, null);
    const to = R?.to && last && R.to < last ? R.to : last, days = R?.days || 28;
    const out = { cfg: C, ready: !!last, labels: GBP_LABEL };
    if (last) {
      const from = addDays(to, -(days - 1)), pf = addDays(from, -days), pt = addDays(from, -1);
      const tot = (a, b) => Object.fromEntries(safe(() => db.prepare('SELECT metric, SUM(value) v FROM gbp_daily WHERE location = ? AND date BETWEEN ? AND ? GROUP BY metric').all(C.location, a, b), []).map((r) => [r.metric, r.v]));
      const cur = tot(from, to), prev = tot(pf, pt);
      const sum = (o, ks) => ks.reduce((s, k) => s + (o[k] || 0), 0), IMP = Object.keys(GBP_LABEL).filter((k) => k.startsWith('BUSINESS_IMPRESSIONS'));
      out.range = { from, to, days }; out.metrics = cur; out.prev = prev;
      out.totals = { impressions: sum(cur, IMP), actions: sum(cur, ACTIONS), prevImpressions: sum(prev, IMP), prevActions: sum(prev, ACTIONS), maps: sum(cur, IMP.filter((k) => k.includes('MAPS'))), search: sum(cur, IMP.filter((k) => k.includes('SEARCH'))) };
      out.daily = safe(() => db.prepare(`SELECT date, SUM(CASE WHEN metric LIKE 'BUSINESS_IMPRESSIONS%' THEN value ELSE 0 END) impressions, SUM(CASE WHEN metric IN ('CALL_CLICKS','WEBSITE_CLICKS','BUSINESS_DIRECTION_REQUESTS','BUSINESS_CONVERSATIONS') THEN value ELSE 0 END) actions
        FROM gbp_daily WHERE location = ? AND date BETWEEN ? AND ? GROUP BY date ORDER BY date`).all(C.location, from, to), []);
    }
    out.keywords = safe(() => db.prepare('SELECT keyword, value, threshold, month FROM gbp_keywords WHERE location = ? AND month = (SELECT MAX(month) FROM gbp_keywords WHERE location = ?) ORDER BY COALESCE(value, threshold) DESC LIMIT 50').all(C.location, C.location), []);
    const rev = safe(() => db.prepare('SELECT id, rating, comment, created, replied, reply, author FROM gbp_reviews WHERE location = ? ORDER BY created DESC').all(C.location), []);
    const rating = safe(() => JSON.parse(settings.get('_gbpRating') || 'null'), null);
    const since30 = new Date(nowFn() - 30 * DAY).toISOString();
    out.reviews = { average: rating?.average ?? (rev.length ? rev.reduce((s, r) => s + (r.rating || 0), 0) / rev.length : null), total: rating?.total ?? rev.length,
      unreplied: rev.filter((r) => !r.replied).length, last30: rev.filter((r) => r.created >= since30).length, dist: [5, 4, 3, 2, 1].map((s) => ({ stars: s, n: rev.filter((r) => r.rating === s).length })),
      items: rev.slice(0, 40) };
    const notes = [];
    if (out.reviews.unreplied) notes.push({ level: 'warn', text: `${out.reviews.unreplied} đánh giá chưa trả lời — trả lời đủ (nhất là đánh giá thấp) giúp tăng niềm tin và thứ hạng trên Maps.` });
    if (out.totals && out.totals.prevActions >= 20 && out.totals.actions < out.totals.prevActions * 0.7) notes.push({ level: 'warn', text: `Lượt gọi / chỉ đường / vào web giảm ${Math.round((1 - out.totals.actions / out.totals.prevActions) * 100)}% so với kỳ trước.` });
    if (out.reviews.total != null && out.reviews.last30 === 0) notes.push({ level: 'info', text: '30 ngày qua chưa có đánh giá mới — gửi link xin đánh giá cho khách vừa chốt (Zalo / tin nhắn) để giữ hồ sơ "tươi".' });
    out.notes = notes;
    return out;
  }
  async function reply(id, comment) {
    const C = cfg(), text = String(comment || '').trim().slice(0, 4000);
    if (!text) throw new Error('Nhập nội dung trả lời');
    if (!C.account || !C.location) throw new Error('Chưa chọn địa điểm');
    const r = db.prepare('SELECT id FROM gbp_reviews WHERE id = ? AND location = ?').get(String(id), C.location); if (!r) throw new Error('Không tìm thấy đánh giá');
    await google.replyGbpReview(C.account, C.location, r.id, text);
    db.prepare('UPDATE gbp_reviews SET replied = 1, reply = ? WHERE id = ?').run(text, r.id);
    return report(null);
  }
  // Báo Telegram đánh giá mới ≤ 3 sao (1 lần / đánh giá)
  async function tick() {
    const C = cfg(); if (!C.location) return 0;
    const rows = safe(() => db.prepare('SELECT * FROM gbp_reviews WHERE location = ? AND notified = 0').all(C.location), []);
    if (!rows.length) return 0;
    db.prepare('UPDATE gbp_reviews SET notified = 1 WHERE location = ? AND notified = 0').run(C.location);
    const bad = rows.filter((r) => r.rating && r.rating <= 3);
    const L = [`⭐ <b>${rows.length} đánh giá Google mới</b>${C.title ? ` — ${esc(C.title)}` : ''}`];
    for (const r of bad.slice(0, 5)) L.push('', `${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)} ${esc(String(r.comment || '(không có nội dung)').slice(0, 300))}`);
    if (bad.length) L.push('', 'Nên trả lời trong 24 giờ, xin lỗi và mời liên hệ trực tiếp để giải quyết.');
    if (dashUrl()) L.push('', `${dashUrl()}/seo#dia-phuong`);
    if (send && bad.length) await Promise.resolve().then(() => send(L.join('\n'))).catch(() => {});
    return rows.length;
  }
  return { cfg, locations, setLocation, syncNow, report, reply, tick };
}
