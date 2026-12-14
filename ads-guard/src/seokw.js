// 📈 SEO theo từ khóa (Search Console): thứ hạng từng từ khóa so với kỳ trước, từ khóa đang theo dõi (biểu đồ vị trí 90 ngày),
// cơ hội nhanh (sắp lên top / CTR thấp so với vị trí / đang tụt hạng / từ khóa mới), và báo cáo SEO hằng tuần qua Telegram
// (chấm lại các trang đang theo dõi bằng seo200 + biến động thứ hạng).
const DAY = 86400_000;
const vnDate = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const addDays = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
export const nq = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();

// Tỷ lệ click tự nhiên trung bình theo vị trí (ước lượng ngành, dùng để tính số click có thể thêm)
export function expectedCtr(pos) {
  if (pos == null) return 0;
  const T = [0.28, 0.15, 0.1, 0.07, 0.05, 0.04, 0.03, 0.025, 0.02, 0.018];
  if (pos <= 1) return T[0];
  if (pos <= 10) { const i = Math.floor(pos) - 1, f = pos - Math.floor(pos); return T[i] + (T[Math.min(9, i + 1)] - T[i]) * f; }
  if (pos <= 20) return 0.012 - (pos - 10) * 0.0008;
  return 0.003;
}

// Thứ hạng theo TUẦN (toàn bộ từ khóa Search Console): mỗi tuần = 7 ngày kết thúc ở ngày có số liệu mới nhất,
// đếm từ khóa ở top 3 / top 10 / top 20, click, hiển thị, vị trí TB; so tuần gần nhất với tuần trước: lên / xuống hạng, vào / rời top 10.
export function rankWeekly(db, { weeks = 12, minImpr = 5 } = {}) {
  const last = db.prepare('SELECT MAX(date) d FROM gsc_query_daily').get()?.d;
  if (!last) return null;
  const n = Math.min(52, Math.max(2, Number(weeks) || 12));
  const q = db.prepare(`SELECT lower(query) q, SUM(clicks) clicks, SUM(impressions) impr, SUM(position * impressions) / MAX(1, SUM(impressions)) pos
    FROM gsc_query_daily WHERE date BETWEEN ? AND ? GROUP BY lower(query)`);
  const maps = [];
  const list = [];
  for (let w = 0; w < n; w++) {
    const to = addDays(last, -7 * w), from = addDays(to, -6);
    const rows = q.all(from, to).filter((r) => r.impr > 0);
    maps.push(new Map(rows.map((r) => [r.q, r])));
    if (!rows.length && w > 0) { list.push({ from, to, empty: true }); continue; }
    let c = 0, i = 0, pw = 0; const b = { top3: 0, top10: 0, top20: 0 };
    for (const r of rows) { c += r.clicks; i += r.impr; pw += r.pos * r.impr; if (r.pos <= 3) b.top3++; if (r.pos <= 10) b.top10++; if (r.pos <= 20) b.top20++; }
    list.push({ from, to, count: rows.length, ...b, clicks: c, impr: i, ctr: i ? c / i : null, pos: i ? r1(pw / i) : null });
  }
  const weeksOut = list.filter((x) => !x.empty).reverse();
  const [cur, prev] = maps;
  const winners = [], losers = [], enteredTop10 = [], leftTop10 = [];
  for (const [k, c] of cur) {
    const p = prev.get(k);
    if (!p) continue;
    const x = { query: k, pos: r1(c.pos), prevPos: r1(p.pos), change: r1(p.pos - c.pos), clicks: c.clicks, prevClicks: p.clicks, impr: c.impr };
    if (c.pos <= 10 && p.pos > 10) enteredTop10.push(x);
    if (c.pos > 10 && p.pos <= 10) leftTop10.push(x);
    if (c.impr < minImpr || p.impr < minImpr) continue;
    if (x.change >= 2) winners.push(x); else if (x.change <= -2) losers.push(x);
  }
  const by = (a) => a.sort((x, y) => Math.abs(y.change) * Math.sqrt(y.impr) - Math.abs(x.change) * Math.sqrt(x.impr)).slice(0, 30);
  const W = weeksOut[weeksOut.length - 1], P = weeksOut[weeksOut.length - 2];
  const notes = [];
  if (W && P) {
    const d10 = W.top10 - P.top10;
    if (Math.abs(d10) >= Math.max(3, P.top10 * 0.1)) notes.push({ level: d10 > 0 ? 'ok' : 'warn', text: `Số từ khóa ở top 10 ${d10 > 0 ? 'tăng' : 'giảm'} ${Math.abs(d10)} (${P.top10} → ${W.top10}) so với tuần trước.` });
    if (P.clicks >= 20 && W.clicks < P.clicks * 0.7) notes.push({ level: 'warn', text: `Click tự nhiên tuần này giảm ${Math.round((1 - W.clicks / P.clicks) * 100)}% (${P.clicks} → ${W.clicks}). Xem danh sách từ khóa tụt hạng bên dưới.` });
  }
  if (leftTop10.length >= 3) notes.push({ level: 'warn', text: `${leftTop10.length} từ khóa rơi khỏi top 10 tuần này: ${leftTop10.slice(0, 5).map((x) => `"${x.query}"`).join(', ')}.` });
  return { last, weeks: weeksOut, winners: by(winners), losers: by(losers), enteredTop10: by(enteredTop10), leftTop10: by(leftTop10), notes };
}

export function makeSeoKw({ db, settings, seo200 = null, send = null, dashUrl = () => '' }) {
  const hasGsc = () => !!db.prepare('SELECT 1 FROM gsc_query_daily LIMIT 1').get();
  const agg = (from, to) => new Map(db.prepare(`SELECT query q, SUM(clicks) clicks, SUM(impressions) impr, SUM(position * impressions) / MAX(1, SUM(impressions)) pos
      FROM gsc_query_daily WHERE date BETWEEN ? AND ? GROUP BY query`).all(from, to).map((r) => [nq(r.q), r]));
  const prevRange = (R) => ({ from: addDays(R.from, -R.days), to: addDays(R.from, -1) });
  const trackedSet = () => new Set(db.prepare('SELECT query FROM seo_track').all().map((r) => r.query));

  // Mọi từ khóa trong kỳ + so với kỳ trước liền kề
  function keywords(R) {
    const P = prevRange(R), cur = agg(R.from, R.to), prev = agg(P.from, P.to), tr = trackedSet();
    const items = [...cur.entries()].map(([q, c]) => {
      const p = prev.get(q);
      return { query: q, clicks: c.clicks, impr: c.impr, ctr: c.impr ? c.clicks / c.impr : 0, pos: r1(c.pos),
        prevClicks: p?.clicks ?? null, prevImpr: p?.impr ?? null, prevPos: p ? r1(p.pos) : null, change: p ? r1(p.pos - c.pos) : null, tracked: tr.has(q) };
    }).sort((a, b) => b.clicks - a.clicks || b.impr - a.impr);
    const sum = (M) => { let c = 0, i = 0, pw = 0; for (const r of M.values()) { c += r.clicks; i += r.impr; pw += r.pos * r.impr; } return { clicks: c, impr: i, ctr: i ? c / i : null, pos: i ? r1(pw / i) : null }; };
    const top = (M, n) => [...M.values()].filter((r) => r.pos <= n && r.impr > 0).length;
    return { items, totals: { ...sum(cur), top3: top(cur, 3), top10: top(cur, 10), count: cur.size }, prev: { ...sum(prev), top3: top(prev, 3), top10: top(prev, 10), count: prev.size, ...P } };
  }

  // Cơ hội nhanh: số click/tháng có thể thêm (hoặc đang mất), xếp theo lợi ích
  function opportunities(R, K = keywords(R)) {
    const month = 30 / R.days, minImpr = Math.max(15, Math.round(20 * R.days / 28));
    const near = [], lowCtr = [], drop = [], fresh = [];
    for (const k of K.items) {
      if (k.impr >= minImpr && k.pos > 3 && k.pos <= 20) {
        const target = k.pos <= 10 ? 3 : 8, gain = Math.round(k.impr * Math.max(0, expectedCtr(target) - k.ctr) * month);
        if (gain >= 1) near.push({ ...k, gain, target, advice: k.pos <= 10 ? 'Đang ở trang 1 — bổ sung nội dung, thêm link nội bộ trỏ về trang này để lên top 3' : 'Đang ở trang 2 — cập nhật & mở rộng nội dung, tối ưu title/H1 theo từ khóa, thêm link nội bộ và backlink' });
      }
      if (k.impr >= Math.max(30, minImpr) && k.pos <= 10) {
        const exp = expectedCtr(k.pos);
        if (k.ctr < exp * 0.5) lowCtr.push({ ...k, expected: exp, gain: Math.round(k.impr * (exp * 0.8 - k.ctr) * month), advice: 'Viết lại title & mô tả hấp dẫn hơn (lợi ích, con số, năm, giá), thêm dữ liệu có cấu trúc để có kết quả nổi bật' });
      }
      if (k.prevPos != null && k.pos - k.prevPos >= 3 && (k.prevClicks || 0) >= 3) drop.push({ ...k, gain: Math.round(Math.max(0, k.prevClicks - k.clicks) * month), advice: 'Kiểm tra trang có bị sửa / lỗi / chậm không, đối thủ mới; cập nhật nội dung và chấm lại 200 yếu tố' });
      if (k.prevImpr == null && k.impr >= minImpr) fresh.push({ ...k, gain: Math.round(k.impr * Math.max(0, expectedCtr(Math.min(k.pos, 5)) - k.ctr) * month), advice: 'Từ khóa mới có người tìm — viết thêm 1 mục / bài riêng cho từ khóa này' });
    }
    const by = (a) => a.sort((x, y) => y.gain - x.gain).slice(0, 30);
    return { near: by(near), lowCtr: by(lowCtr), drop: by(drop), fresh: by(fresh), total: [...near, ...lowCtr].reduce((s, x) => s + x.gain, 0) };
  }

  // ---------- Từ khóa đang theo dõi ----------
  function track(query, by = '') {
    const q = nq(query).slice(0, 120);
    if (!q) throw new Error('Nhập từ khóa');
    if (db.prepare('SELECT COUNT(*) n FROM seo_track').get().n >= 100) throw new Error('Theo dõi tối đa 100 từ khóa');
    db.prepare('INSERT OR IGNORE INTO seo_track (query, added_at, by_name) VALUES (?,?,?)').run(q, Date.now(), String(by || '').slice(0, 60));
    return trackList();
  }
  function untrack(query) { db.prepare('DELETE FROM seo_track WHERE query = ?').run(nq(query)); return trackList(); }
  function trackList(now = Date.now()) {
    const today = vnDate(now), from = addDays(today, -90);
    const avgPos = (q, a, b) => { const r = db.prepare('SELECT SUM(position * impressions) pw, SUM(impressions) i, SUM(clicks) c FROM gsc_query_daily WHERE lower(query) = ? AND date BETWEEN ? AND ?').get(q, a, b); return { pos: r?.i ? r1(r.pw / r.i) : null, clicks: r?.c || 0, impr: r?.i || 0 }; };
    // Số liệu Search Console chậm 2–3 ngày → tuần gần nhất = 7 ngày kết thúc ở ngày có số liệu mới nhất
    const last = db.prepare('SELECT MAX(date) d FROM gsc_query_daily').get()?.d || today;
    return db.prepare('SELECT * FROM seo_track ORDER BY added_at DESC').all().map((t) => {
      const series = db.prepare('SELECT date, position, clicks, impressions FROM gsc_query_daily WHERE lower(query) = ? AND date >= ? ORDER BY date').all(t.query, from);
      const w = avgPos(t.query, addDays(last, -6), last), pw = avgPos(t.query, addDays(last, -13), addDays(last, -7)), m = avgPos(t.query, addDays(last, -27), last);
      return { query: t.query, added_at: t.added_at, by: t.by_name, pos: w.pos, prevPos: pw.pos, change: w.pos != null && pw.pos != null ? r1(pw.pos - w.pos) : null,
        best: series.length ? Math.min(...series.map((s) => s.position)) : null, clicks28: m.clicks, impr28: m.impr, series: series.map((s) => [s.date, r1(s.position)]) };
    });
  }

  // ---------- Báo cáo SEO hằng tuần: thứ Năm 9h giờ VN ----------
  function telegramText({ audits = [], moves = [], opp = null, rank = null }) {
    const icon = (s) => (s >= 80 ? '🟢' : s >= 50 ? '🟡' : '🔴');
    const L = ['📈 <b>Báo cáo SEO tuần này</b>'];
    const W = rank?.weeks?.at(-1), Pw = rank?.weeks?.at(-2);
    if (W && Pw) {
      const d = (a, b) => (a - b > 0 ? `+${a - b}` : `${a - b}`);
      L.push('', `<b>Thứ hạng cả website</b> (${W.from.slice(5)} → ${W.to.slice(5)}): top 3: ${W.top3} (${d(W.top3, Pw.top3)}), top 10: ${W.top10} (${d(W.top10, Pw.top10)}), click: ${W.clicks} (${d(W.clicks, Pw.clicks)})`);
      for (const x of rank.enteredTop10.slice(0, 3)) L.push(`   🆕 Vào top 10: "${esc(x.query)}" vị trí ${x.pos}`);
      for (const x of rank.leftTop10.slice(0, 3)) L.push(`   ⚠️ Rơi khỏi top 10: "${esc(x.query)}" vị trí ${x.pos}`);
    }
    if (audits.length) {
      L.push('', '<b>Điểm 200 yếu tố</b>');
      for (const a of audits) {
        if (a.score == null) { L.push(`⚠️ ${esc(a.url.replace(/^https?:\/\//, ''))}: ${esc(a.error || 'lỗi')}`); continue; }
        const d = a.prev ? a.score - a.prev.score : null;
        L.push(`${icon(a.score)} ${esc(a.url.replace(/^https?:\/\//, ''))}: <b>${a.score}</b>/100${d ? ` (${d > 0 ? '+' : ''}${d})` : ''}`);
        for (const w of (a.prev?.worse || []).slice(0, 3)) L.push(`   ❌ Mới lỗi: ${esc(w.name)}`);
        if (a.prev?.fixed?.length) L.push(`   ✅ Đã sửa ${a.prev.fixed.length} yếu tố`);
      }
    }
    if (moves.length) {
      L.push('', '<b>Từ khóa đang theo dõi</b> (7 ngày gần nhất)');
      for (const m of moves.slice(0, 10)) L.push(`${m.change > 0 ? '⬆️' : '⬇️'} ${esc(m.query)}: vị trí ${m.pos} (${m.change > 0 ? '+' : ''}${m.change})`);
    }
    if (opp && (opp.near.length || opp.lowCtr.length)) {
      L.push('', `<b>Cơ hội</b>: ≈ ${opp.total} click/tháng có thể thêm`);
      for (const x of [...opp.near.slice(0, 2), ...opp.lowCtr.slice(0, 1)]) L.push(`• "${esc(x.query)}" vị trí ${x.pos} → +${x.gain} click/tháng`);
    }
    if (dashUrl()) L.push('', `${dashUrl()}/seo`);
    return L.join('\n');
  }

  async function tick(now = Date.now(), { force = false } = {}) {
    if (!force) {
      if (settings.get('seoWeekly') === '0') return null;
      const d = new Date(now + 7 * 3600_000);
      if (d.getUTCDay() !== 4 || d.getUTCHours() < 9) return null;
    }
    const key = `seo|${vnDate(now)}`;
    if (!force && db.prepare('SELECT 1 FROM alerts_sent WHERE key = ?').get(key)) return null;
    const pages = db.prepare('SELECT * FROM seo_monitor ORDER BY added_at LIMIT 5').all();
    const tracked = trackList(now), moves = tracked.filter((t) => t.change != null && Math.abs(t.change) >= 3).sort((a, b) => Math.abs(b.change) - Math.abs(a.change));
    if (!pages.length && !tracked.length) return null;
    if (!force) db.prepare('INSERT INTO alerts_sent (key, at) VALUES (?,?)').run(key, now);
    const audits = [];
    for (const p of pages) {
      try { audits.push(await seo200.run({ url: p.url, keyword: p.keyword || '', now, trigger: 'weekly' })); } catch (e) { audits.push({ url: p.url, score: null, error: e.message }); }
    }
    let opp = null;
    if (hasGsc()) { const last = db.prepare('SELECT MAX(date) d FROM gsc_query_daily').get().d; opp = opportunities({ from: addDays(last, -27), to: last, days: 28 }); }
    const rank = rankWeekly(db);
    const text = telegramText({ audits, moves, opp, rank });
    if (send) await Promise.resolve().then(() => send(text)).catch(() => {});
    return { audits, moves, opp, rank, text };
  }

  function status(R) {
    const K = keywords(R);
    return { ready: { gsc: hasGsc() }, totals: K.totals, prev: K.prev, keywords: K.items.slice(0, 500), opportunities: opportunities(R, K), tracked: trackList(), rankWeekly: rankWeekly(db),
      weekly: settings.get('seoWeekly') !== '0', monitored: db.prepare('SELECT url, keyword, added_at FROM seo_monitor ORDER BY added_at').all() };
  }

  // Góp vào Việc cần làm / Cơ hội: từ khóa sắp lên top nhiều click nhất, CTR thấp, tụt hạng mạnh
  function insightItems(R) {
    if (!hasGsc()) return [];
    const o = opportunities(R), out = [];
    for (const x of o.near.slice(0, 3)) out.push({ key: `seokw|near|${x.query}`, kind: 'seokw', tab: 'seokw', priority: x.gain * 2000, title: `Đẩy "${x.query}" từ vị trí ${x.pos} lên top ${x.target}`, detail: `${x.impr} lượt hiển thị, ${x.clicks} click trong kỳ. ${x.advice}.`, impact: `+≈ ${x.gain} click tự nhiên/tháng`, actions: ['task', 'dismiss'], query: x.query });
    for (const x of o.lowCtr.slice(0, 2)) out.push({ key: `seokw|ctr|${x.query}`, kind: 'seokw', tab: 'seokw', priority: x.gain * 2000, title: `Viết lại title/mô tả cho "${x.query}" (CTR ${Math.round(x.ctr * 1000) / 10}% ở vị trí ${x.pos})`, detail: `Trung bình vị trí này ≈ ${Math.round(x.expected * 1000) / 10}%. ${x.advice}.`, impact: `+≈ ${x.gain} click tự nhiên/tháng`, actions: ['task', 'dismiss'], query: x.query });
    for (const x of o.drop.slice(0, 2)) out.push({ key: `seokw|drop|${x.query}`, kind: 'seokw', tab: 'seokw', priority: x.gain * 2500 + 1, title: `"${x.query}" tụt từ vị trí ${x.prevPos} xuống ${x.pos}`, detail: `Click ${x.prevClicks} → ${x.clicks}. ${x.advice}.`, impact: `Đang mất ≈ ${x.gain} click/tháng`, actions: ['task', 'dismiss'], query: x.query });
    return out;
  }

  return { keywords, opportunities, track, untrack, trackList, tick, status, insightItems, telegramText };
}
