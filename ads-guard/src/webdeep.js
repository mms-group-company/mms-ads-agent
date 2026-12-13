// Search Console & GA4 chi tiết: từ khóa theo từng trang, theo thiết bị / quốc gia / kiểu hiển thị,
// kiểm tra lập chỉ mục từng URL (URL Inspection API); GA4 nguồn / phương tiện, sự kiện, trang đích mọi kênh,
// tỉnh thành, khách mới / quay lại. Lưu ảnh chụp 28 ngày trong settings (_webDeep) + bảng gsc_index.

const safe = (fn, d) => { try { return fn(); } catch { return d; } };
const setJ = (db, k, v) => db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').run(k, JSON.stringify(v), Date.now());
const getJ = (db, k) => safe(() => JSON.parse(db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value || 'null'), null);
const DAY = 86400_000;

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

export async function syncWebDeep(db, g, { gsc = false, ga4 = false, inspect = gsc } = {}, from, to, now = Date.now()) {
  const snap = getJ(db, '_webDeep') || {}, out = [], err = [];
  const run = async (label, fn) => { try { out.push(`${label}: ${await fn()}`); } catch (e) { err.push(`${label}: ${e.message}`); } };
  if (gsc) {
    snap.gsc = snap.gsc || {};
    await run('trang × từ khóa', async () => { const p = pagesFromRows(await g.fetchGscPageQueries(from, to)); snap.gsc.pages = p; return p.length; });
    await run('thiết bị', async () => (snap.gsc.device = await g.fetchGscBy('device', from, to)).length);
    await run('quốc gia', async () => (snap.gsc.country = (await g.fetchGscBy('country', from, to, 30))).length);
    await run('kiểu hiển thị', async () => (snap.gsc.appearance = await g.fetchGscBy('searchAppearance', from, to)).length);
  }
  if (ga4) {
    snap.ga4 = snap.ga4 || {};
    const M = ['sessions', 'totalUsers', 'newUsers', 'engagedSessions', 'keyEvents', 'totalRevenue'];
    await run('nguồn / phương tiện', async () => (snap.ga4.sources = await g.fetchGa4By(['sessionSource', 'sessionMedium'], M, from, to, 100)).length);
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
  const all = [...new Set([...fromAds.slice(0, 20), ...fromGsc, ...fromAds.slice(20)])];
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
    return { from: S?.from, to: S?.to, at: S?.at, gsc, ga4, index: I, notes };
  }
  return { report, index };
}
