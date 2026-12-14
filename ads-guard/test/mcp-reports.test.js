// MCP báo cáo sâu: hiệu quả từng từ khóa (điểm chất lượng + khách từ website), chất lượng click theo giờ / thiết bị.
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { makeOpen } = await import('../src/open.js');
const { makeAdsPlus } = await import('../src/adsplus.js');

const DAY = 86400_000;
const vnDate = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const settings = { get: () => '', set: () => {} };
function setup() {
  const db = openDb(':memory:');
  makeAdsPlus({ db, settings }); // tạo bảng qs_daily
  const open = makeOpen({ db, settings, whyCpa: {}, convList: {}, setup: {} });
  const call = async (name, args = {}) => (await open.mcp(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }))).body.result;
  return { db, call };
}

test('keyword_performance: chưa có số liệu → hướng dẫn bật; có → CPA, điểm chất lượng, khách & click ảo theo từ khóa, các kiểu sắp xếp', async () => {
  const { db, call } = setup();
  let r = (await call('keyword_performance')).structuredContent;
  assert.equal(r.snapshot, null); assert.match(r.note, /Ads nâng cao/);
  const today = vnDate(Date.now()), old = vnDate(Date.now() - 3 * DAY);
  const qs = db.prepare('INSERT INTO qs_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
  qs.run(old, '1', 'Search A', 'g1', 'Nhóm 1', 'k0', 'cũ', 'EXACT', 9, 3, 3, 3, 10, 1, 999, 0);
  qs.run(today, '1', 'Search A', 'g1', 'Nhóm 1', 'k1', 'dịch vụ seo', 'PHRASE', 7, 3, 2, 2, 1000, 100, 2_000_000, 10);
  qs.run(today, '1', 'Search A', 'g1', 'Nhóm 1', 'k2', 'seo giá rẻ', 'BROAD', 3, 1, 2, 1, 500, 40, 800_000, 0);
  qs.run(today, '2', 'Search B', 'g2', 'Nhóm 2', 'k3', 'thiết kế web', 'EXACT', null, 0, 0, 0, 100, 10, 300_000, 3);
  db.prepare("INSERT INTO gclid_map (gclid, date, campaign_id, campaign_name, ad_group_name, keyword, match_type) VALUES ('a', ?, '1', 'Search A', 'Nhóm 1', 'dịch vụ seo', 'PHRASE'), ('b', ?, '1', 'Search A', 'Nhóm 1', 'Seo giá rẻ', 'broad')").run(today, today);
  const now = Date.now();
  db.prepare("INSERT INTO leads (gclid, created_at, quality, status) VALUES ('a', ?, 'ok', 'new'), ('a', ?, 'spam', 'new')").run(now, now);
  db.prepare("INSERT INTO sessions (id, gclid, started_at, fraud_score) VALUES ('s1', 'b', ?, 90), ('s2', 'b', ?, 10), ('s3', 'a', ?, 0)").run(now, now, now);
  r = (await call('keyword_performance')).structuredContent;
  assert.equal(r.snapshot, today); assert.equal(r.keywords, 3, 'chỉ lấy ảnh chụp mới nhất');
  assert.equal(r.cost, 3_100_000); assert.equal(r.cost_no_conversion, 800_000); assert.equal(r.low_qs_keywords, 1);
  assert.equal(r.avg_quality_score, 5.7, 'điểm TB theo lượt hiển thị: (7×1000 + 3×500) / 1500');
  const top = r.rows[0];
  assert.equal(top.keyword, 'dịch vụ seo'); assert.equal(top.cpa, 200_000); assert.equal(top.ctr_pct, 10);
  assert.equal(top.expected_ctr, 'Trên trung bình'); assert.equal(top.landing_page, 'Trung bình');
  assert.equal(top.site_leads, 1, 'lead rác không tính'); assert.equal(top.site_ad_clicks, 1);
  const cheap = r.rows.find((x) => x.keyword === 'seo giá rẻ');
  assert.equal(cheap.site_fraud_clicks, 1, 'khớp từ khóa không phân biệt hoa thường'); assert.equal(cheap.site_ad_clicks, 2);
  assert.deepEqual((await call('keyword_performance', { sort: 'waste' })).structuredContent.rows.map((x) => x.keyword), ['seo giá rẻ']);
  assert.deepEqual((await call('keyword_performance', { sort: 'low_qs' })).structuredContent.rows.map((x) => x.keyword), ['seo giá rẻ']);
  assert.deepEqual((await call('keyword_performance', { sort: 'best' })).structuredContent.rows.map((x) => x.keyword), ['thiết kế web', 'dịch vụ seo']);
  assert.deepEqual((await call('keyword_performance', { campaign: 'search b' })).structuredContent.rows.map((x) => x.keyword), ['thiết kế web']);
  assert.equal((await call('keyword_performance', { limit: 1 })).structuredContent.rows.length, 1);
});

test('click_quality: 24 giờ (giờ VN) + thiết bị, % nghi ảo, tương tác, khách, số Google Ads theo thiết bị, giờ đáng ngờ', async () => {
  const { db, call } = setup();
  // Mốc 02:00 giờ VN hôm qua
  const y = vnDate(Date.now() - DAY), at2 = Date.parse(y + 'T02:00:00+07:00'), at10 = Date.parse(y + 'T10:00:00+07:00');
  const s = db.prepare('INSERT INTO sessions (id, gclid, started_at, fraud_score, device, duration_ms, pageviews, clicks) VALUES (?,?,?,?,?,?,?,?)');
  for (let i = 0; i < 12; i++) s.run('n' + i, 'g' + i, at2 + i * 1000, i < 8 ? 90 : 0, 'mobile', 2000, 1, 0);
  for (let i = 0; i < 20; i++) s.run('d' + i, 'h' + i, at10 + i * 1000, i < 2 ? 80 : 5, 'desktop', 60000, 3, 1);
  s.run('x', null, at10, 99, 'desktop', 0, 1, 0); // không phải click quảng cáo
  db.prepare("INSERT INTO leads (gclid, created_at) VALUES ('h1', ?), ('h2', ?), ('g9', ?)").run(at10 + 5000, at10 + 6000, at2 + 60_000);
  db.prepare("INSERT INTO ads_device_daily (date, campaign_id, campaign_name, device, impressions, clicks, cost, conversions) VALUES (?, '1', 'A', 'MOBILE', 100, 12, 600000, 0), (?, '1', 'A', 'DESKTOP', 100, 20, 1000000, 4)").run(y, y);
  db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, status, impressions, clicks, cost, conversions, conv_value, invalid_clicks, budget) VALUES (?, '1', 'A', 'SEARCH', 'ENABLED', 200, 32, 1600000, 4, 0, 3, 0)").run(y);
  const r = (await call('click_quality', { days: 7 })).structuredContent;
  assert.equal(r.ad_clicks, 32); assert.equal(r.fraud_clicks, 10); assert.equal(r.fraud_pct, 31.3);
  assert.equal(r.hours.length, 24);
  assert.equal(r.hours[2].ad_clicks, 12); assert.equal(r.hours[2].fraud_pct, 66.7); assert.equal(r.hours[2].engaged_pct, 0); assert.equal(r.hours[2].leads, 1);
  assert.equal(r.hours[10].leads, 2); assert.equal(r.hours[10].avg_time_s, 60); assert.equal(r.hours[10].engaged_pct, 100);
  assert.deepEqual(r.suspicious_hours, [2]);
  const mob = r.devices.find((x) => x.device === 'mobile'), desk = r.devices.find((x) => x.device === 'desktop');
  assert.equal(desk.ad_clicks, 20); assert.equal(desk.leads, 2); assert.equal(desk.google_cpa, 250000);
  assert.equal(mob.google_cost, 600000); assert.equal(mob.google_cpa, null); assert.equal(mob.leads, 1);
  assert.equal(r.google_invalid_clicks, 3);
});

test('ads_hours / ads_audience / ads_calls / conversion_goals / budget_simulations: chưa có → ghi chú; có → số Google báo, làm tròn, có nhận xét', async () => {
  const { db, call } = setup();
  const { saveSegments, saveCalls, saveGoals, saveSims } = await import('../src/deepads.js');
  assert.match((await call('ads_hours', { days: 7 })).structuredContent.note, /Chưa có số liệu/);
  assert.match((await call('conversion_goals')).structuredContent.note, /Chưa có dữ liệu/);
  assert.deepEqual((await call('budget_simulations')).structuredContent.list, []);
  const y = vnDate(Date.now() - DAY);
  const row = (dim, key, cost, conv) => ({ date: y, campaign_id: '1', campaign_name: 'Search A', dim, key, impressions: 100, clicks: 10, cost, conversions: conv, conv_value: 0 });
  saveSegments(db, [row('hour', '9', 300000.4, 3), row('hour', '23', 200000, 0), row('age', '25–34', 400000, 3), row('age', '65+', 100000, 0),
    row('gender', 'Nam', 500000, 3), row('loc_in', 'Hồ Chí Minh', 400000, 3), row('loc_out', 'Hà Nội', 100000, 0)], [['hour', y, y], ['age', y, y], ['gender', y, y], ['loc_in', y, y], ['loc_out', y, y]]);
  saveCalls(db, [{ id: 'c1', started: y + ' 09:00:00', duration: 90, status: 'RECEIVED', campaign_id: '1', campaign_name: 'Search A' }, { id: 'c2', started: y + ' 12:00:00', duration: 0, status: 'MISSED', campaign_id: '1', campaign_name: 'Search A' }]);
  saveGoals(db, { account: [{ category: 'GET_DIRECTIONS', origin: 'GOOGLE_HOSTED', biddable: true, weak: true }], campaigns: [] });
  db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, status, impressions, clicks, cost, conversions, conv_value, invalid_clicks, budget) VALUES (?, '1', 'Search A', 'SEARCH', 'ENABLED', 100, 10, 500000, 3, 0, 0, 500000)").run(y);
  saveSims(db, [{ campaign_id: '1', type: 'BUDGET', start: y, end: y, points: [{ budget: 500000, cost: 3000000, clicks: 300, impressions: 3000, conversions: 30, conv_value: 0 }, { budget: 1000000, cost: 5000000, clicks: 450, impressions: 4500, conversions: 40, conv_value: 0 }] }]);
  const H = (await call('ads_hours', { days: 7 })).structuredContent;
  assert.equal(H.hours.length, 24); assert.equal(H.hours[9].cost, 300000, 'tiền làm tròn đồng'); assert.equal(H.weekdays.length, 7);
  assert.ok(H.notes.some((n) => /23h/.test(n.text)));
  const A = (await call('ads_audience', { days: 7 })).structuredContent;
  assert.equal(A.age.find((x) => x.key === '65+').flag, 'bad'); assert.equal(A.outside_area[0].key, 'Hà Nội'); assert.equal(A.outside_share_pct, 20);
  const C = (await call('ads_calls', { days: 7 })).structuredContent;
  assert.equal(C.total, 2); assert.equal(C.missed, 1); assert.equal(C.rows.length, 2);
  const Gc = (await call('conversion_goals')).structuredContent;
  assert.match(Gc.notes[0].text, /Chỉ đường/);
  assert.ok(Array.isArray(Gc.campaignsFollowAccount) && Array.isArray(Gc.campaignsCustom), 'gọn: tách chiến dịch theo tài khoản / tự đặt');
  const S = (await call('budget_simulations', { campaign: 'search a' })).structuredContent.list[0];
  assert.equal(S.current_budget, 500000); assert.equal(S.points[1].marginal_cpa, 200000);
  assert.equal((await call('budget_simulations', { campaign: 'khác' })).structuredContent.list.length, 0);
});

test('search_console_pages / index_status / ga4_breakdown: chưa có → ghi chú; có → trang × từ khóa, index, GA4 theo phần', async () => {
  const { db, call } = setup();
  const { syncWebDeep } = await import('../src/webdeep.js');
  assert.match((await call('search_console_pages')).structuredContent.note, /Search Console/);
  assert.match((await call('index_status')).structuredContent.note, /Chưa kiểm tra/);
  assert.match((await call('ga4_breakdown')).structuredContent.note, /GA4/);
  const S = 'https://mms.vn';
  const g = {
    fetchGscPageQueries: async () => [{ page: S + '/dich-vu', query: 'dịch vụ seo', clicks: 5, impressions: 400, position: 6.234 }, { page: S + '/', query: 'mms', clicks: 3, impressions: 300, position: 2 }],
    fetchGscBy: async (dim) => (dim === 'device' ? [{ key: 'MOBILE', clicks: 7, impressions: 700, ctr: 0.01, position: 5 }] : []),
    fetchGa4By: async (dims) => (dims[0] === 'sessionSource' ? [{ sessionSource: 'google', sessionMedium: 'cpc', sessions: 100, totalUsers: 80, newUsers: 70, engagedSessions: 60, keyEvents: 8, totalRevenue: 0 }]
      : dims[0] === 'newVsReturning' ? [{ newVsReturning: 'new', sessions: 100, totalUsers: 90, engagedSessions: 50, keyEvents: 2 }, { newVsReturning: 'returning', sessions: 50, totalUsers: 20, engagedSessions: 40, keyEvents: 6 }] : []),
    inspectUrl: async (u) => ({ url: u, verdict: u.endsWith('/dich-vu') ? 'NEUTRAL' : 'PASS', coverage: 'x', indexing: '', robots: '', fetch: '', lastCrawl: '2026-12-10T03:00:00Z', googleCanonical: u, userCanonical: u, mobile: '', link: '' }),
  };
  await syncWebDeep(db, g, { gsc: true, ga4: true }, '2026-11-15', '2026-12-12');
  const P = (await call('search_console_pages', { page: 'dich' })).structuredContent;
  assert.equal(P.pages.length, 1); assert.equal(P.pages[0].position, 6.2); assert.equal(P.pages[0].queries[0].query, 'dịch vụ seo'); assert.equal(P.device[0].key, 'MOBILE');
  assert.ok(P.notes.some((n) => /vị trí 4–15/.test(n.text)));
  const I = (await call('index_status', { only_problems: true })).structuredContent;
  assert.equal(I.total, 2); assert.equal(I.indexed, 1); assert.deepEqual(I.items.map((x) => x.url), [S + '/dich-vu']); assert.equal(I.items[0].status, 'Chưa index');
  const G = (await call('ga4_breakdown', { part: 'sources' })).structuredContent;
  assert.equal(G.sources[0].sessionMedium, 'cpc'); assert.equal(G.events, undefined);
  assert.ok((await call('ga4_breakdown')).structuredContent.notes.some((n) => /remarketing/.test(n.text)));
});

test('audience_performance / landing_pages_google / paid_vs_organic / display_video / lead_forms', async () => {
  const { db, call } = setup();
  const { syncMore } = await import('../src/adsmore.js');
  assert.match((await call('audience_performance')).structuredContent.note, /Chưa có số liệu/);
  assert.equal((await call('lead_forms')).structuredContent.total, 0);
  const m = (cost, conv) => ({ impressions: 1000, clicks: 50, cost, conversions: conv, conv_value: 0 });
  await syncMore(db, {
    fetchAudiencePerf: async () => [{ level: 'campaign', campaign_id: '1', campaign: 'A', ad_group: '', id: '1', name: 'Khách cũ', type: 'USER_LIST', bid_modifier: 1, ...m(1_000_000.4, 10) },
      { level: 'campaign', campaign_id: '1', campaign: 'A', ad_group: '', id: '2', name: 'Đang tìm mua', type: 'USER_INTEREST', bid_modifier: null, ...m(2_000_000, 0) }],
    fetchAdsLandingPages: async () => [{ url: 'https://x.vn/a', ...m(500_000, 5), speed: 3, mobile_friendly: 1 }],
    fetchPaidOrganic: async () => [{ term: 'mms', ad_impressions: 10, ad_clicks: 12, organic_impressions: 50, organic_clicks: 30, queries: 60, combined_clicks: 42 }],
    fetchDisplayTargets: async () => ({ keywords: [], topics: [], videos: [{ campaign: 'V', id: 'v1', name: 'Clip', duration_s: 15, ...m(100_000, 0), views: 500, view_rate: 0.3, p25: 0.5, p50: 0.3, p75: 0.2, p100: 0.1 }], errors: [] }),
    fetchLeadForms: async () => [{ id: 'x1', campaign_id: '1', gclid: '', submitted: '2026-12-12 10:00:00+07:00', fields: [{ type: 'FULL_NAME', value: 'B' }], custom: [] }],
  }, '2026-11-13', '2026-12-12');
  const A = (await call('audience_performance', { limit: 1 })).structuredContent;
  assert.equal(A.rows.length, 1); assert.equal(A.rows[0].name, 'Đang tìm mua'); assert.equal(A.rows[0].flag, 'bad'); assert.equal(A.avg_cpa, 300000);
  assert.equal((await call('audience_performance')).structuredContent.rows[1].cost, 1000000, 'làm tròn đồng');
  assert.equal((await call('landing_pages_google')).structuredContent.rows[0].speed, 3);
  assert.equal((await call('paid_vs_organic')).structuredContent.rows[0].organic_clicks, 30);
  assert.equal((await call('display_video')).structuredContent.videos[0].cpv, 200);
  const LF = (await call('lead_forms')).structuredContent;
  assert.equal(LF.total, 1); assert.equal(LF.imported, 0); assert.equal(JSON.stringify(LF).includes('"B"'), false, 'không lộ tên khách');
});

test('sitemaps / ga4_funnel / ga4_realtime', async () => {
  const { db, call } = setup();
  const { syncWebDeep } = await import('../src/webdeep.js');
  assert.match((await call('sitemaps')).structuredContent.note, /Search Console/);
  assert.match((await call('ga4_funnel')).structuredContent.note, /phễu/);
  assert.match((await call('ga4_realtime')).structuredContent.note, /Chưa kết nối/, 'chưa kết nối GA4 → không gọi Google');
  await syncWebDeep(db, {
    fetchGscPageQueries: async () => [], fetchGscBy: async () => [],
    fetchSitemaps: async () => [{ path: 'https://x.vn/sitemap.xml', type: 'SITEMAP', isIndex: false, pending: false, lastSubmitted: '', lastDownloaded: '2026-12-01T00:00:00Z', errors: 3, warnings: 0, submitted: 50 }],
    fetchGa4By: async (dims) => (dims[0] === 'eventName' ? [{ eventName: 'session_start', eventCount: 100, keyEvents: 0, totalUsers: 100 }, { eventName: 'generate_lead', eventCount: 5, keyEvents: 5, totalUsers: 5 }] : []),
  }, { gsc: true, ga4: true, inspect: false }, '2026-11-15', '2026-12-12');
  const S = (await call('sitemaps')).structuredContent;
  assert.equal(S.sitemaps[0].errors, 3); assert.ok(S.notes.some((n) => /Sitemap có lỗi/.test(n.text)));
  const F = (await call('ga4_funnel')).structuredContent;
  assert.deepEqual(F.steps.map((x) => x.event), ['session_start', 'generate_lead']); assert.equal(F.steps[1].ofPrev, 0.05);
  assert.ok(F.notes.some((n) => /Phễu GA4/.test(n.text)));
});

test('seo_rank_weekly: chưa có → ghi chú; có → tuần, lên / xuống hạng, từ khóa theo dõi (không kèm chuỗi 90 ngày)', async () => {
  const { db, call } = setup();
  assert.match((await call('seo_rank_weekly')).structuredContent.note, /Search Console/);
  const ins = db.prepare('INSERT INTO gsc_query_daily VALUES (?,?,?,?,?)');
  for (let i = 1; i <= 28; i++) { const d = vnDate(Date.now() - i * DAY); ins.run(d, 'dây curoa', 2, 30, i <= 7 ? 3 : 8); }
  db.prepare("INSERT INTO seo_track (query, added_at, by_name) VALUES ('dây curoa', 1, 'Lan')").run();
  const R = (await call('seo_rank_weekly', { weeks: 4 })).structuredContent;
  assert.equal(R.weeks.length, 4); assert.equal(R.weeks.at(-1).top3, 1);
  assert.equal(R.winners[0].query, 'dây curoa'); assert.equal(R.enteredTop10.length, 0);
  assert.equal(R.tracked[0].pos, 3); assert.equal(R.tracked[0].series, undefined);
});
