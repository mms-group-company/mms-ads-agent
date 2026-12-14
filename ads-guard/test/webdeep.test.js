// Search Console & GA4 chi tiết: từ khóa theo trang, thiết bị / quốc gia, kiểm tra index từng URL; GA4 nguồn, sự kiện, trang đích, tỉnh thành, khách mới / quay lại.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { syncWebDeep, webDeepDue, pagesFromRows, urlsToInspect, inspectBatch, makeWebDeep } = await import('../src/webdeep.js');
const { createServer } = await import('../src/server.js');
const { uiRun } = await import('./ui.js');

const S = 'https://mms.vn';
function fakeG({ inspectFail = null } = {}) {
  const calls = [];
  return {
    calls,
    fetchGscPageQueries: async () => [
      { page: S + '/dich-vu', query: 'dịch vụ seo', clicks: 5, impressions: 400, position: 6 },
      { page: S + '/dich-vu', query: 'seo hcm', clicks: 1, impressions: 200, position: 9 },
      { page: S + '/', query: 'mms', clicks: 3, impressions: 300, position: 2 },
      { page: S + '/blog', query: 'cách chạy ads', clicks: 0, impressions: 10, position: 30 },
    ],
    fetchGscBy: async (dim) => ({ device: [{ key: 'MOBILE', clicks: 7, impressions: 700, ctr: 0.01, position: 5 }, { key: 'DESKTOP', clicks: 2, impressions: 210, ctr: 0.0095, position: 7 }],
      country: [{ key: 'vnm', clicks: 9, impressions: 880, ctr: 0.01, position: 5 }], searchAppearance: [] }[dim]),
    fetchGa4By: async (dims) => {
      const k = dims.join(',');
      if (k === 'sessionSource,sessionMedium') return [{ sessionSource: 'google', sessionMedium: 'cpc', sessions: 100, totalUsers: 80, newUsers: 70, engagedSessions: 60, keyEvents: 8, totalRevenue: 0 }];
      if (k === 'eventName') return [{ eventName: 'generate_lead', eventCount: 12, keyEvents: 12, totalUsers: 10 }, { eventName: 'page_view', eventCount: 500, keyEvents: 0, totalUsers: 90 }];
      if (k === 'landingPage,sessionDefaultChannelGroup') return [{ landingPage: '/dich-vu', sessionDefaultChannelGroup: 'Paid Search', sessions: 50, engagedSessions: 30, keyEvents: 5, averageSessionDuration: 42 }];
      if (k === 'region') return [{ region: 'Ho Chi Minh City', sessions: 70, totalUsers: 60, keyEvents: 6 }];
      if (k === 'newVsReturning') return [{ newVsReturning: 'new', sessions: 100, totalUsers: 90, engagedSessions: 50, keyEvents: 2 }, { newVsReturning: 'returning', sessions: 50, totalUsers: 20, engagedSessions: 40, keyEvents: 6 }];
      return [];
    },
    inspectUrl: async (u) => {
      calls.push(u);
      if (inspectFail && inspectFail(u)) throw new Error(inspectFail(u));
      const ok = !u.endsWith('/dich-vu');
      return { url: u, verdict: ok ? 'PASS' : 'NEUTRAL', coverage: ok ? 'Đã gửi và được lập chỉ mục' : 'Đã thu thập dữ liệu – hiện chưa được lập chỉ mục', indexing: 'INDEXING_ALLOWED', robots: 'ALLOWED', fetch: 'SUCCESSFUL',
        lastCrawl: '2026-12-10T03:00:00Z', googleCanonical: u, userCanonical: u.endsWith('/blog') ? S + '/blog/' : u, mobile: 'PASS', link: 'https://search.google.com/search-console/inspect?x=1' };
    },
  };
}
const addAdsSession = (db, url, at = Date.now()) => db.prepare("INSERT INTO sessions (id, landing_url, gclid, started_at) VALUES (?, ?, 'g1', ?)").run('s' + Math.random(), url, at);

test('pagesFromRows: gom từ khóa theo trang, vị trí TB theo hiển thị, xếp theo hiển thị', () => {
  const p = pagesFromRows([{ page: 'a', query: 'x', clicks: 1, impressions: 100, position: 2 }, { page: 'a', query: 'y', clicks: 1, impressions: 300, position: 6 }, { page: 'b', query: 'z', clicks: 0, impressions: 50, position: 1 }]);
  assert.equal(p[0].page, 'a'); assert.equal(p[0].impressions, 400); assert.equal(p[0].position, 5); assert.equal(p[0].ctr, 0.005);
  assert.deepEqual(p[0].queries.map((q) => q.query), ['y', 'x']); assert.equal(p[1].nQueries, 1);
});

test('syncWebDeep lưu GSC + GA4, kiểm tra index; 1 phần lỗi không chặn phần khác; 6 giờ / lần', async () => {
  const db = openDb(':memory:');
  assert.equal(webDeepDue(db), true);
  const g = { ...fakeG(), fetchGscBy: async () => { throw new Error('quota'); } };
  const msg = await syncWebDeep(db, g, { gsc: true, ga4: true }, '2026-11-15', '2026-12-12');
  assert.match(msg, /trang × từ khóa: 3/); assert.match(msg, /LỖI thiết bị: quota/); assert.match(msg, /kiểm tra index: 3/);
  assert.equal(webDeepDue(db), false); assert.equal(webDeepDue(db, Date.now() + 6 * 3600_000 + 1), true);
  // Chỉ GA4 → không kiểm index
  const g2 = fakeG(); await syncWebDeep(makeDbWithout(), g2, { ga4: true }, 'a', 'b'); assert.equal(g2.calls.length, 0);
  // Tất cả lỗi → ném lỗi để nhật ký đồng bộ báo đỏ
  const bad = { fetchGa4By: async () => { throw new Error('Chưa bật GA4'); } };
  await assert.rejects(syncWebDeep(openDb(':memory:'), bad, { ga4: true }, 'a', 'b'), /Chưa bật GA4/);
});
const makeDbWithout = () => openDb(':memory:');

test('urlsToInspect: trang đích quảng cáo + trang có hiển thị, bỏ query/hash, kiểm lại sau 7 ngày; inspectBatch ghi lỗi URL ngoài trang web, dừng khi lỗi quyền', async () => {
  const db = openDb(':memory:');
  await syncWebDeep(db, fakeG(), { gsc: true, inspect: false }, 'a', 'b');
  addAdsSession(db, S + '/khuyen-mai?gclid=1#form');
  let list = urlsToInspect(db);
  assert.equal(list[0], S + '/khuyen-mai'); assert.ok(list.includes(S + '/dich-vu'));
  assert.equal(list.length, 4);
  await inspectBatch(db, fakeG(), {});
  assert.deepEqual(urlsToInspect(db), [], 'mới kiểm → chưa kiểm lại');
  assert.equal(urlsToInspect(db, { now: Date.now() + 8 * 86400_000 }).length, 4);
  // URL không thuộc trang web → ghi lỗi, tiếp tục; lỗi khác ở URL đầu → ném
  const db2 = openDb(':memory:');
  const n = await inspectBatch(db2, fakeG({ inspectFail: (u) => (u.includes('khac') ? 'URL không thuộc trang web đã xác minh' : '') }), { urls: ['https://khac.vn/', S + '/'] });
  assert.equal(n, 1); assert.match(db2.prepare("SELECT error FROM gsc_index WHERE url = 'https://khac.vn/'").get().error, /không thuộc/);
  await assert.rejects(inspectBatch(openDb(':memory:'), fakeG({ inspectFail: () => 'Thiếu quyền' }), { urls: [S + '/'] }), /Thiếu quyền/);
});

test('báo cáo: trang chưa index (trang đích QC = đỏ), canonical khác, trang gần top, khách quay lại chuyển đổi tốt → remarketing', async () => {
  const db = openDb(':memory:');
  addAdsSession(db, S + '/dich-vu?gclid=x');
  await syncWebDeep(db, fakeG(), { gsc: true, ga4: true }, '2026-11-15', '2026-12-12');
  const R = makeWebDeep(db).report();
  assert.equal(R.gsc.pages.length, 3); assert.equal(R.ga4.events.length, 2);
  const I = R.index;
  assert.equal(I.total, 3); assert.equal(I.indexed, 2);
  assert.ok(I.notes.some((n) => n.level === 'bad' && /trang đích quảng cáo/.test(n.text) && /\/dich-vu/.test(n.text)));
  assert.ok(I.notes.some((n) => /canonical/.test(n.text)));
  assert.equal(I.items.find((x) => x.url === S + '/dich-vu').ads, true);
  assert.ok(R.notes.some((n) => /vị trí 4–15/.test(n.text) && /\/dich-vu/.test(n.text)));
  assert.ok(R.notes.some((n) => /quay lại chuyển đổi gấp 6,0 lần/.test(n.text)));
  assert.equal(makeWebDeep(openDb(':memory:')).report(), null);
});

let server, base, cookie, db;
before(async () => {
  db = openDb(':memory:');
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => server.close());

test('[UI] [route] Số liệu chi tiết › GA4 & Search Console: bảng chi tiết, form kiểm tra index', async (t) => {
  const H = { cookie, 'content-type': 'application/json' };
  assert.equal((await (await fetch(base + '/api/web/deep', { headers: H })).json()).deep, null);
  const bad = await fetch(base + '/api/web/inspect', { method: 'POST', headers: H, body: JSON.stringify({ url: 'dich-vu' }) });
  assert.equal(bad.status, 400); assert.match((await bad.json()).error, /https:\/\//);
  await syncWebDeep(db, { ...fakeG(), fetchSitemaps: async () => [{ path: S + '/sitemap.xml', type: 'SITEMAP', isIndex: false, pending: false, lastSubmitted: '', lastDownloaded: '2026-12-10T00:00:00Z', errors: 0, warnings: 1, submitted: 120 }],
    fetchGa4By: async (dims, m, f, t) => (dims[0] === 'eventName' ? [{ eventName: 'session_start', eventCount: 10, keyEvents: 0, totalUsers: 10 }, { eventName: 'generate_lead', eventCount: 2, keyEvents: 2, totalUsers: 2 }] : fakeG().fetchGa4By(dims, m, f, t)) },
  { gsc: true, ga4: true }, '2026-11-15', '2026-12-12');
  const D = (await (await fetch(base + '/api/web/deep', { headers: H })).json()).deep;
  assert.deepEqual(await (await fetch(base + '/api/web/realtime', { headers: H })).json(), { realtime: null }, 'chưa kết nối GA4 → không gọi Google');
  assert.equal(D.index.total, 3); assert.equal(D.ga4.sources[0].sessionMedium, 'cpc');
  await uiRun(t, async (newPage) => {
    const p = await newPage({ viewport: { width: 1280, height: 900 } });
    await p.context().addCookies([{ name: cookie.split('=')[0], value: cookie.split('=').slice(1).join('='), url: base }]);
    const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(base + '/analytics#web'); await p.waitForSelector('[data-r=deep] h2');
    const txt = await p.textContent('[data-r=deep]');
    for (const s of ['Từ khóa tự nhiên theo từng trang', '/dich-vu', 'Điện thoại', 'Việt Nam', 'Google đã index trang nào?', 'Chưa index', 'GA4 — nguồn / phương tiện', 'google / cpc', 'Khách quay lại', 'generate_lead', 'Ho Chi Minh City', 'Sitemap đã gửi', '/sitemap.xml', 'Phễu chuyển đổi GA4', 'Thành khách tiềm năng']) assert.ok(txt.includes(s), s);
    // Form kiểm tra: route gọi Google thật → ở môi trường test báo lỗi rõ ràng, giao diện hiện thông báo, không vỡ trang
    await p.fill('[data-r=insp] input', S + '/moi');
    await p.click('[data-r=insp] button');
    await p.waitForFunction(() => document.getElementById('toast')?.style.display === 'block');
    assert.deepEqual(errs, []);
  });
});

test('nhóm B: sitemap, so với 28 ngày trước, phễu GA4 theo sự kiện', async () => {
  const { prevRange, funnelFrom } = await import('../src/webdeep.js');
  assert.deepEqual(prevRange('2026-11-15', '2026-12-12'), { from: '2026-10-18', to: '2026-11-14' });
  assert.equal(funnelFrom([{ eventName: 'page_view', totalUsers: 100, eventCount: 400 }]), null, 'cần ≥ 2 bước');
  const db = openDb(':memory:');
  const base = fakeG(), seen = [];
  const g = { ...base,
    fetchGscBy: async (dim, from, to) => { seen.push([dim, from, to]); return dim === 'page' ? [{ key: S + '/dich-vu', clicks: 40, impressions: 900, position: 4 }, { key: S + '/', clicks: 3, impressions: 300, position: 2 }] : base.fetchGscBy(dim); },
    fetchSitemaps: async () => [{ path: S + '/sitemap.xml', type: 'SITEMAP', isIndex: false, pending: false, lastSubmitted: '2026-12-01T00:00:00Z', lastDownloaded: '2026-10-01T00:00:00Z', errors: 2, warnings: 0, submitted: 120 }],
    fetchGa4By: async (dims, mets, from, to) => {
      if (dims[0] === 'eventName') return [{ eventName: 'session_start', eventCount: 1000, keyEvents: 0, totalUsers: 800 }, { eventName: 'page_view', eventCount: 3000, keyEvents: 0, totalUsers: 800 },
        { eventName: 'form_start', eventCount: 100, keyEvents: 0, totalUsers: 80 }, { eventName: 'generate_lead', eventCount: 40, keyEvents: 40, totalUsers: 36 }];
      if (dims[0] === 'sessionSource' && from === '2026-10-18') return [{ sessionSource: 'google', sessionMedium: 'cpc', sessions: 50, totalUsers: 40, newUsers: 30, engagedSessions: 20, keyEvents: 4, totalRevenue: 0 }];
      return base.fetchGa4By(dims, mets, from, to);
    } };
  const msg = await syncWebDeep(db, g, { gsc: true, ga4: true, inspect: false }, '2026-11-15', '2026-12-12');
  assert.match(msg, /trang kỳ trước: 2/); assert.match(msg, /sitemap: 1/); assert.match(msg, /nguồn kỳ trước: 1/);
  assert.ok(seen.some(([d, f, t]) => d === 'page' && f === '2026-10-18' && t === '2026-11-14'));
  const R = makeWebDeep(db).report();
  const dv = R.gsc.pages.find((p) => p.page === S + '/dich-vu');
  assert.equal(dv.prevClicks, 40); assert.equal(dv.clicks, 6);
  assert.ok(R.notes.some((n) => /giảm ≥ 40% click tự nhiên/.test(n.text) && /\/dich-vu \(40 → 6\)/.test(n.text)));
  assert.ok(R.notes.some((n) => n.level === 'bad' && /Sitemap có lỗi/.test(n.text)));
  assert.ok(R.notes.some((n) => /chưa tải lại 1 sitemap/.test(n.text)));
  assert.equal(R.ga4.sources[0].prevSessions, 50);
  assert.deepEqual(R.funnel.map((x) => x.event), ['session_start', 'page_view', 'form_start', 'generate_lead']);
  assert.equal(R.funnel[2].ofPrev, 0.1);
  assert.ok(R.notes.some((n) => /Phễu GA4: chỉ 10% .* "Bắt đầu điền form"/.test(n.text)));
});
