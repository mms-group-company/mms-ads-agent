// Search Console & GA4 chi tiết: từ khóa theo từng trang, theo thiết bị / quốc gia / kiểu hiển thị,
// kiểm tra lập chỉ mục từng URL (URL Inspection API); GA4 nguồn / phương tiện, sự kiện, trang đích mọi kênh,
// tỉnh thành, khách mới / quay lại. Lưu ảnh chụp 28 ngày trong settings (_webDeep) + bảng gsc_index.

const safe = (fn, d) => { try { return fn(); } catch { return d; } };
const setJ = (db, k, v) => db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').run(k, JSON.stringify(v), Date.now());
const getJ = (db, k) => safe(() => JSON.parse(db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value || 'null'), null);
const DAY = 86400_000;
const addD = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);

export function webDeepDue(db, now = Date.now(), every = 6 * 3600_000) {
  const last = Number(safe(() => db.prepare("SELECT value FROM settings WHERE key = '_webDeepAt'").get()?.value, 0)) || 0;
  return now - last >= every;
}
const mark = (db, now = Date.now()) => db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('_webDeepAt', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(String(now), now);

// Gom trang × từ khóa → mỗi trang: tổng + 10 từ khóa nhiều hiển thị nhất (giữ 300 trang)
export function pagesFromRows(rows) {
  const m = new Map();
  for (const r of rows) {
    const p = m.get(r.page) || { page: r.page, clicks: 0, impressions: 0, posW: 0, queries: [] };
    p.clicks += r.clicks || 0; p.impressions += r.impressions || 0; p.posW += (r.position || 0) * (r.impressions || 0);
    p.queries.push({ query: r.query, clicks: r.clicks || 0, impressions: r.impressions || 0, position: r.position || 0 });
    m.set(r.page, p);
  }
  return [...m.values()].map((p) => ({ page: p.page, clicks: p.clicks, impressions: p.impressions, ctr: p.impressions ? p.clicks / p.impressions : null,
    position: p.impressions ? p.posW / p.impressions : null, queries: p.queries.sort((a, b) => b.impressions - a.impressions).slice(0, 10), nQueries: p.queries.length }))
    .sort((a, b) => b.impressions - a.impressions).slice(0, 300);
}

// Nhiều trang cùng tranh 1 từ khóa ("ăn thịt từ khóa"): từ khóa có ≥ 2 trang, mỗi trang ≥ 10% lượt hiển thị (và ≥ 10 lượt)
export function cannibalFromRows(rows, { minImpr = 30, max = 150 } = {}) {
  const m = new Map();
  for (const r of rows || []) {
    const q = String(r.query || '').toLowerCase().trim(); if (!q) continue;
    const x = m.get(q) || { query: q, impressions: 0, clicks: 0, pages: [] };
    x.impressions += r.impressions || 0; x.clicks += r.clicks || 0;
    x.pages.push({ page: r.page, clicks: r.clicks || 0, impressions: r.impressions || 0, position: r.position || null });
    m.set(q, x);
  }
  const out = [];
  for (const x of m.values()) {
    if (x.impressions < minImpr) continue;
    const big = x.pages.filter((p) => p.impressions >= Math.max(10, x.impressions * 0.1)).sort((a, b) => b.impressions - a.impressions);
    if (big.length < 2) continue;
    out.push({ query: x.query, impressions: x.impressions, clicks: x.clicks, pages: big.slice(0, 5).map((p) => ({ ...p, share: p.impressions / x.impressions, clickShare: x.clicks ? p.clicks / x.clicks : null })) });
  }
  return out.sort((a, b) => b.impressions - a.impressions).slice(0, max);
}

// Đọc sitemap (cả sitemap index): danh sách [url, lastmod]. siteFetch(url) → { status, text }
export async function sitemapUrls(paths, siteFetch, { max = 3000, maxFiles = 15 } = {}) {
  const urls = new Map(), queue = [...new Set((paths || []).filter((x) => /^https?:\/\//i.test(x)))];
  let files = 0;
  const dec = (t) => t.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
  while (queue.length && files < maxFiles && urls.size < max) {
    const u = queue.shift(); files++;
    let r; try { r = await siteFetch(u); } catch { continue; }
    if (!r || r.status !== 200 || !r.text) continue;
    const body = String(r.text);
    if (/<sitemapindex\b/i.test(body)) { for (const m of body.matchAll(/<loc>\s*([\s\S]*?)\s*<\/loc>/gi)) queue.push(dec(m[1])); continue; }
    for (const m of body.matchAll(/<url>([\s\S]*?)<\/url>/gi)) {
      const loc = /<loc>\s*([\s\S]*?)\s*<\/loc>/i.exec(m[1]), lm = /<lastmod>\s*([^<]+?)\s*<\/lastmod>/i.exec(m[1]);
      if (loc) urls.set(dec(loc[1]), lm ? lm[1] : '');
      if (urls.size >= max) break;
    }
  }
  return [...urls.entries()];
}

// Kỳ trước cùng độ dài, liền trước
export function prevRange(from, to) {
  const f = Date.parse(from + 'T00:00:00Z'), t = Date.parse(to + 'T00:00:00Z');
  if (!f || !t || t < f) return null;
  const n = (t - f) / DAY + 1, d = (ms) => new Date(ms).toISOString().slice(0, 10);
  return { from: d(f - n * DAY), to: d(f - DAY) };
}
// Phễu theo số người dùng có từng sự kiện (không bắt buộc đúng thứ tự — GA4 đếm người dùng có sự kiện trong kỳ)
const FUNNEL = [['session_start', 'Vào web'], ['page_view', 'Xem trang'], ['scroll', 'Cuộn trang (90%)'], ['view_item', 'Xem sản phẩm / dịch vụ'], ['form_start', 'Bắt đầu điền form'],
  ['form_submit', 'Gửi form'], ['generate_lead', 'Thành khách tiềm năng'], ['begin_checkout', 'Bắt đầu thanh toán'], ['purchase', 'Mua hàng']];
export function funnelFrom(events) {
  const by = new Map((events || []).map((e) => [e.eventName, e]));
  const steps = FUNNEL.filter(([k]) => by.get(k)?.totalUsers).map(([k, label]) => ({ event: k, label, users: by.get(k).totalUsers, count: by.get(k).eventCount }));
  if (steps.length < 2) return null;
  return steps.map((s, i) => ({ ...s, ofFirst: s.users / steps[0].users, ofPrev: i ? s.users / steps[i - 1].users : 1 }));
}

// siteFetch: tải file của chính website (sitemap) — truyền vào từ sync.js; không có thì bỏ qua bước đọc sitemap
export async function syncWebDeep(db, g, { gsc = false, ga4 = false, inspect = gsc, siteFetch = null } = {}, from, to, now = Date.now()) {
  const snap = getJ(db, '_webDeep') || {}, out = [], err = [], prev = prevRange(from, to);
  const run = async (label, fn) => { try { out.push(`${label}: ${await fn()}`); } catch (e) { err.push(`${label}: ${e.message}`); } };
  if (gsc) {
    snap.gsc = snap.gsc || {};
    await run('trang × từ khóa', async () => { const rows = await g.fetchGscPageQueries(from, to); snap.gsc.pages = pagesFromRows(rows); snap.gsc.cannibal = cannibalFromRows(rows); return snap.gsc.pages.length; });
    await run('thiết bị', async () => (snap.gsc.device = await g.fetchGscBy('device', from, to)).length);
    await run('quốc gia', async () => (snap.gsc.country = (await g.fetchGscBy('country', from, to, 30))).length);
    await run('kiểu hiển thị', async () => (snap.gsc.appearance = await g.fetchGscBy('searchAppearance', from, to)).length);
    if (prev) await run('trang kỳ trước', async () => (snap.gsc.pagesPrev = (await g.fetchGscBy('page', prev.from, prev.to, 1000)).map((x) => ({ page: x.key, clicks: x.clicks, impressions: x.impressions, position: x.position }))).length);
    // Cùng 28 ngày nhưng lùi 12 tuần (≈ 3 tháng trước, cùng thứ trong tuần) → phát hiện trang mất dần lượt truy cập
    if (prev) {
      const old = { from: addD(from, -84), to: addD(to, -84) };
      await run('trang 3 tháng trước', async () => (snap.gsc.pagesOld = (await g.fetchGscBy('page', old.from, old.to, 1000)).map((x) => ({ page: x.key, clicks: x.clicks, impressions: x.impressions, position: x.position }))).length);
      snap.gsc.oldRange = old;
    }
    if (g.fetchSitemaps) await run('sitemap', async () => (snap.gsc.sitemaps = await g.fetchSitemaps()).length);
    if (siteFetch && snap.gsc.sitemaps?.length) await run('URL trong sitemap', async () => (snap.gsc.sitemapUrls = await sitemapUrls(snap.gsc.sitemaps.map((x) => x.path), siteFetch)).length);
  }
  if (ga4) {
    snap.ga4 = snap.ga4 || {};
    const M = ['sessions', 'totalUsers', 'newUsers', 'engagedSessions', 'keyEvents', 'totalRevenue'];
    await run('nguồn / phương tiện', async () => (snap.ga4.sources = await g.fetchGa4By(['sessionSource', 'sessionMedium'], M, from, to, 100)).length);
    if (prev) await run('nguồn kỳ trước', async () => (snap.ga4.sourcesPrev = await g.fetchGa4By(['sessionSource', 'sessionMedium'], M, prev.from, prev.to, 100)).length);
    await run('sự kiện', async () => (snap.ga4.events = await g.fetchGa4By(['eventName'], ['eventCount', 'keyEvents', 'totalUsers'], from, to, 100)).length);
    await run('trang đích', async () => (snap.ga4.landing = await g.fetchGa4By(['landingPage', 'sessionDefaultChannelGroup'], ['sessions', 'engagedSessions', 'keyEvents', 'averageSessionDuration'], from, to, 500)).length);
    await run('tỉnh thành', async () => (snap.ga4.geo = await g.fetchGa4By(['region'], ['sessions', 'totalUsers', 'keyEvents'], from, to, 100)).length);
    await run('khách mới / quay lại', async () => (snap.ga4.nvr = await g.fetchGa4By(['newVsReturning'], ['sessions', 'totalUsers', 'engagedSessions', 'keyEvents'], from, to, 10)).length);
  }
  snap.from = from; snap.to = to; snap.at = now;
  setJ(db, '_webDeep', snap);
  if (inspect) await run('kiểm tra index', async () => inspectBatch(db, g, { now }));
  mark(db, now);
  if (err.length && !out.length) throw new Error(err.join(' · '));
  return out.join(' · ') + (err.length ? ' · LỖI ' + err.join(' · ') : '');
}

// URL nên kiểm tra: trang có hiển thị trên Google + trang đích quảng cáo. Mỗi URL kiểm lại sau 7 ngày, tối đa `max` URL / lần.
export function urlsToInspect(db, { now = Date.now(), max = 40 } = {}) {
  const snap = getJ(db, '_webDeep'), seen = new Map(safe(() => db.prepare('SELECT url, at FROM gsc_index').all(), []).map((x) => [x.url, x.at]));
  const fromGsc = (snap?.gsc?.pages || []).slice(0, 60).map((p) => p.page);
  const fromAds = safe(() => db.prepare(`SELECT landing_url u, COUNT(*) n FROM sessions WHERE started_at > ? AND gclid IS NOT NULL AND landing_url LIKE 'http%' GROUP BY landing_url ORDER BY n DESC LIMIT 60`).all(now - 30 * DAY), [])
    .map((x) => String(x.u).split('#')[0].split('?')[0]);
  // Trang có trong sitemap nhưng chưa từng hiện trên Google (không có trong Search Console) → nhiều khả năng chưa được index
  const shown = new Set((snap?.gsc?.pages || []).map((p) => p.page));
  const fromSitemap = (snap?.gsc?.sitemapUrls || []).map((x) => x[0]).filter((u) => !shown.has(u)).slice(0, 200);
  const all = [...new Set([...fromAds.slice(0, 20), ...fromGsc, ...fromSitemap.slice(0, 20), ...fromAds.slice(20), ...fromSitemap.slice(20)])];
  return all.filter((u) => !seen.has(u) || now - seen.get(u) > 7 * DAY).slice(0, max);
}
export async function inspectBatch(db, g, { now = Date.now(), urls = null, max = 40 } = {}) {
  const list = urls || urlsToInspect(db, { now, max });
  const st = db.prepare('INSERT OR REPLACE INTO gsc_index (url, at, verdict, coverage, indexing, robots, fetch, last_crawl, google_canonical, user_canonical, mobile, link, error) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');
  let n = 0;
  for (const u of list) {
    try {
      const r = await g.inspectUrl(u);
      st.run(u, now, r.verdict, r.coverage, r.indexing, r.robots, r.fetch, r.lastCrawl, r.googleCanonical, r.userCanonical, r.mobile, r.link, null); n++;
    } catch (e) {
      // URL không thuộc trang web đã xác minh → ghi lỗi; lỗi quyền / hạn mức → dừng lượt này
      if (/thuộc|not part of|does not belong/i.test(e.message)) { st.run(u, now, '', '', '', '', '', '', '', '', '', '', e.message.slice(0, 300)); continue; }
      if (n === 0) throw e; break;
    }
  }
  return n;
}

const VERDICT = { PASS: 'Đã index', NEUTRAL: 'Chưa index', FAIL: 'Lỗi', PARTIAL: 'Một phần' };
export function makeWebDeep(db) {
  function index() {
    const rows = safe(() => db.prepare('SELECT * FROM gsc_index ORDER BY at DESC').all(), []);
    if (!rows.length) return null;
    const ads = new Set(safe(() => db.prepare(`SELECT DISTINCT landing_url u FROM sessions WHERE started_at > ? AND gclid IS NOT NULL`).all(Date.now() - 30 * DAY), []).map((x) => String(x.u).split('#')[0].split('?')[0]));
    const items = rows.map((r) => ({ url: r.url, at: r.at, verdict: r.verdict, label: r.error ? 'Không kiểm được' : VERDICT[r.verdict] || r.verdict || '–', coverage: r.coverage, robots: r.robots, fetch: r.fetch,
      lastCrawl: r.last_crawl, canonicalDiff: !!(r.google_canonical && r.user_canonical && r.google_canonical !== r.user_canonical), googleCanonical: r.google_canonical, mobile: r.mobile, link: r.link, error: r.error, ads: ads.has(r.url) }));
    const bad = items.filter((x) => !x.error && x.verdict && x.verdict !== 'PASS');
    const notes = [];
    if (bad.length) notes.push({ level: 'warn', text: `${bad.length}/${items.length} trang chưa được Google index (${[...new Set(bad.map((x) => x.coverage).filter(Boolean))].slice(0, 3).join('; ')}). Mở từng trang → "Yêu cầu lập chỉ mục" trong Search Console sau khi sửa.` });
    const adsBad = bad.filter((x) => x.ads);
    if (adsBad.length) notes.push({ level: 'bad', text: `${adsBad.length} trang đích quảng cáo chưa được index — điểm chất lượng "trải nghiệm trang đích" có thể bị ảnh hưởng: ${adsBad.slice(0, 3).map((x) => x.url.replace(/^https?:\/\/[^/]+/, '') || '/').join(', ')}.` });
    const canon = items.filter((x) => x.canonicalDiff);
    if (canon.length) notes.push({ level: 'warn', text: `${canon.length} trang: Google chọn URL chuẩn (canonical) KHÁC với URL website khai báo — dễ bị tính là trang trùng.` });
    return { items, total: items.length, indexed: items.filter((x) => x.verdict === 'PASS').length, notes };
  }
  function report() {
    const S = getJ(db, '_webDeep');
    const I = index();
    if (!S && !I) return null;
    const gsc = S?.gsc || null, ga4 = S?.ga4 || null, notes = [];
    if (gsc?.pages?.length) {
      // Trang gần top: vị trí 4–15, nhiều hiển thị → tối ưu nội dung là lên trang 1 / top 3
      const near = gsc.pages.filter((p) => p.position >= 4 && p.position <= 15 && p.impressions >= 100).sort((a, b) => b.impressions - a.impressions).slice(0, 5);
      if (near.length) notes.push({ level: 'info', text: `${near.length} trang đang ở vị trí 4–15 với nhiều lượt hiển thị — tối ưu thêm nội dung / tiêu đề để vào top 3: ${near.map((p) => p.page.replace(/^https?:\/\/[^/]+/, '') || '/').join(', ')}.` });
      const lowCtr = gsc.pages.filter((p) => p.position && p.position <= 5 && p.impressions >= 200 && p.ctr != null && p.ctr < 0.02);
      if (lowCtr.length) notes.push({ level: 'warn', text: `${lowCtr.length} trang ở top 5 nhưng tỉ lệ click < 2% — viết lại tiêu đề (title) và mô tả (meta description) hấp dẫn hơn.` });
    }
    if (ga4?.nvr?.length) {
      const nw = ga4.nvr.find((x) => x.newVsReturning === 'new'), rt = ga4.nvr.find((x) => x.newVsReturning === 'returning');
      if (nw && rt && nw.sessions && rt.sessions) {
        const cn = nw.keyEvents / nw.sessions, cr = rt.keyEvents / rt.sessions;
        if (cr > cn * 1.5 && rt.keyEvents >= 5) notes.push({ level: 'info', text: `Khách quay lại chuyển đổi gấp ${(cr / (cn || 1e-9)).toFixed(1).replace('.', ',')} lần khách mới — nên chạy remarketing (bám đuổi) cho người đã vào web.` });
      }
    }
    // So với kỳ trước
    if (gsc?.pages?.length && gsc.pagesPrev?.length) {
      const pm = new Map(gsc.pagesPrev.map((x) => [x.page, x]));
      for (const p of gsc.pages) { const q = pm.get(p.page); p.prevClicks = q ? q.clicks : 0; p.prevPosition = q ? q.position : null; }
      const drop = gsc.pages.filter((p) => p.prevClicks >= 20 && p.clicks < p.prevClicks * 0.6).sort((a, b) => (b.prevClicks - b.clicks) - (a.prevClicks - a.clicks)).slice(0, 5);
      if (drop.length) notes.push({ level: 'warn', text: `${drop.length} trang giảm ≥ 40% click tự nhiên so với 28 ngày trước: ${drop.map((p) => `${p.page.replace(/^https?:\/\/[^/]+/, '') || '/'} (${p.prevClicks} → ${p.clicks})`).join(', ')} — kiểm tra thứ hạng, nội dung, index.` });
    }
    if (ga4?.sources?.length && ga4.sourcesPrev?.length) {
      const k = (x) => `${x.sessionSource} / ${x.sessionMedium}`, pm = new Map(ga4.sourcesPrev.map((x) => [k(x), x]));
      for (const x of ga4.sources) { const q = pm.get(k(x)); x.prevSessions = q ? q.sessions : 0; x.prevKeyEvents = q ? q.keyEvents : 0; }
    }
    const funnel = funnelFrom(ga4?.events);
    if (funnel) {
      const worst = funnel.slice(1).filter((s) => s.ofPrev < 0.3).sort((a, b) => a.ofPrev - b.ofPrev)[0];
      if (worst) notes.push({ level: 'info', text: `Phễu GA4: chỉ ${Math.round(worst.ofPrev * 100)}% người ở bước trước tới bước "${worst.label}" — điểm rơi khách lớn nhất.` });
    }
    const sm = gsc?.sitemaps || [];
    if (gsc && !sm.length && Array.isArray(gsc.sitemaps)) notes.push({ level: 'warn', text: 'Chưa gửi sitemap nào lên Search Console — gửi /sitemap.xml để Google tìm trang mới nhanh hơn.' });
    const smErr = sm.filter((x) => x.errors);
    if (smErr.length) notes.push({ level: 'bad', text: `Sitemap có lỗi: ${smErr.map((x) => `${x.path} (${x.errors} lỗi)`).join(', ')} — mở Search Console › Sơ đồ trang web để xem chi tiết.` });
    const stale = sm.filter((x) => x.lastDownloaded && Date.now() - Date.parse(x.lastDownloaded) > 30 * DAY);
    if (stale.length) notes.push({ level: 'warn', text: `Google chưa tải lại ${stale.length} sitemap hơn 30 ngày: ${stale.map((x) => x.path).join(', ')}.` });
    return { from: S?.from, to: S?.to, at: S?.at, gsc, ga4, funnel, index: I, notes };
  }
  return { report, index };
}
