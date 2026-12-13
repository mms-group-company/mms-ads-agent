// F3.2 Soi Performance Max & AI Max: kênh, cụm từ, thương hiệu, nhóm tài sản, AI Max → việc cần làm + ⚡ phủ định
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { makePmax } = await import('../src/pmax.js');
const { makeFixes } = await import('../src/fixes.js');
const { createServer } = await import('../src/server.js');
const { uiRun } = await import('./ui.js');

const M = (o) => ({ impressions: 1000, clicks: 0, cost: 0, conversions: 0, value: 0, ...o });
// Số liệu Google giả (đúng dạng các hàm fetchPmax*/fetchAiMax trả về)
const fakeApi = {
  fetchPmaxChannels: async () => [
    { campaign_id: '10', campaign_name: 'PMax Niềng răng', network: 'SEARCH', ...M({ clicks: 300, cost: 3_000_000, conversions: 18 }) },
    { campaign_id: '10', campaign_name: 'PMax Niềng răng', network: 'CONTENT', ...M({ clicks: 900, cost: 4_500_000, conversions: 1 }) },
    { campaign_id: '10', campaign_name: 'PMax Niềng răng', network: 'YOUTUBE', ...M({ clicks: 200, cost: 2_500_000, conversions: 1 }) },
  ],
  fetchPmaxSearchTerms: async () => [
    { campaign_id: '10', campaign_name: 'PMax Niềng răng', term: 'Nha Khoa Bình Minh', ...M({ clicks: 60, conversions: 8 }), hasCost: false },
    { campaign_id: '10', campaign_name: 'PMax Niềng răng', term: 'nha khoa bình  minh', ...M({ clicks: 20, conversions: 2 }), hasCost: false }, // nhóm khác, cùng cụm → gộp
    { campaign_id: '10', campaign_name: 'PMax Niềng răng', term: 'niềng răng giá', ...M({ clicks: 50, conversions: 6 }), hasCost: false },
    { campaign_id: '10', campaign_name: 'PMax Niềng răng', term: 'niềng răng là gì', ...M({ clicks: 22, conversions: 0 }), hasCost: false },
    { campaign_id: '10', campaign_name: 'PMax Niềng răng', term: 'tuyển dụng nha khoa', ...M({ clicks: 3, conversions: 0 }), hasCost: false },
    { campaign_id: '10', campaign_name: 'PMax Niềng răng', term: 'niềng răng trẻ em', ...M({ clicks: 5, conversions: 0 }), hasCost: false },
  ],
  fetchPmaxAssetGroups: async () => [
    { id: '501', campaign_id: '10', campaign_name: 'PMax Niềng răng', name: 'Nhóm chính', strength: 'POOR', status: 'ELIGIBLE', ...M({ clicks: 800, cost: 6_000_000, conversions: 20 }),
      assets: [...['a', 'b', 'c'].map((t) => ({ field: 'HEADLINE', status: 'ELIGIBLE', approval: 'APPROVED', text: t })), { field: 'DESCRIPTION', status: 'ELIGIBLE', approval: 'DISAPPROVED', text: 'Rẻ nhất' }] },
    { id: '502', campaign_id: '10', campaign_name: 'PMax Niềng răng', name: 'Nhóm đủ', strength: 'EXCELLENT', status: 'ELIGIBLE', ...M({ clicks: 100, cost: 1_000_000, conversions: 0 }),
      assets: [['HEADLINE', 5], ['LONG_HEADLINE', 1], ['DESCRIPTION', 3], ['MARKETING_IMAGE', 3], ['SQUARE_MARKETING_IMAGE', 3], ['LOGO', 1], ['YOUTUBE_VIDEO', 1]]
        .flatMap(([f, n]) => Array.from({ length: n }, (_, i) => ({ field: f, status: 'ELIGIBLE', approval: 'APPROVED', text: f + i }))) },
  ],
  fetchAiMax: async () => ({ campaigns: [{ campaign_id: '20', campaign_name: 'Tìm kiếm Implant' }], terms: [
    { campaign_id: '20', campaign_name: 'Tìm kiếm Implant', term: 'cấy implant', source: 'ADVERTISER_PROVIDED_KEYWORD', ...M({ clicks: 100, cost: 2_000_000, conversions: 10 }) },
    { campaign_id: '20', campaign_name: 'Tìm kiếm Implant', term: 'răng giả tháo lắp', source: 'AI_MAX_BROAD_MATCH', ...M({ clicks: 40, cost: 900_000, conversions: 0 }) },
    { campaign_id: '20', campaign_name: 'Tìm kiếm Implant', term: 'implant là gì', source: 'AI_MAX_KEYWORDLESS', ...M({ clicks: 30, cost: 500_000, conversions: 1 }) },
  ] }),
};
const memSettings = (init = {}) => { const m = new Map(Object.entries(init)); return { get: (k) => m.get(k) ?? null, set: (o) => { for (const [k, v] of Object.entries(o)) m.set(k, String(v)); } }; };

test('PMax: lấy số liệu, phân tích kênh / cụm từ / thương hiệu / nhóm tài sản / AI Max → việc cần làm', async () => {
  const db = openDb(':memory:');
  const settings = memSettings({ kpi: JSON.stringify({ brand: ['binh minh'] }) });
  const pm = makePmax({ db, settings, api: fakeApi });
  const msg = await pm.sync();
  assert.match(msg, /PMax: 1 chiến dịch, 5 cụm từ, 2 nhóm tài sản; AI Max: 1 chiến dịch/);
  assert.equal(await pm.sync(), null, 'chưa đủ 6 giờ thì không lấy lại');
  const R = pm.report();
  const c = R.campaigns[0];
  assert.equal(c.cost, 10_000_000); assert.equal(c.channels[0].network, 'CONTENT');
  assert.ok(Math.abs(c.viewCostShare - 0.7) < 1e-9); assert.ok(Math.abs(c.viewConvShare - 0.1) < 1e-9);
  // thương hiệu: 2 dòng cùng cụm từ được gộp, 10/16 chuyển đổi
  assert.equal(R.brandInfo.terms, 1); assert.equal(R.brandInfo.clicks, 80); assert.ok(R.brandInfo.convShare > 0.6);
  // lãng phí: "là gì" ≥ 15 click 0 chuyển đổi; "tuyển dụng" chứa từ rác; "trẻ em" chỉ 5 click → không
  assert.deepEqual(R.terms.waste.map((t) => t.term).sort(), ['niềng răng là gì', 'tuyển dụng nha khoa']);
  const g1 = R.groups.find((x) => x.id === '501'), g2 = R.groups.find((x) => x.id === '502');
  assert.match(g1.issues.join(' | '), /Kém/); assert.match(g1.issues.join(' | '), /tiêu đề ngắn 3\/5/); assert.match(g1.issues.join(' | '), /video 0\/1/); assert.deepEqual(g1.bad, ['Rẻ nhất']);
  assert.deepEqual(g2.missing, []);
  const a = R.aimax[0];
  assert.equal(a.keyword.cpa, 200_000); assert.equal(a.ai.cost, 1_400_000); assert.equal(a.ai.cpa, 1_400_000);
  assert.deepEqual(R.aiWaste.map((t) => t.term), ['răng giả tháo lắp']);
  const keys = pm.todo().map((x) => x.key).sort();
  assert.deepEqual(keys, ['aimax_cpa', 'aimax_terms', 'pmax_assets', 'pmax_brand', 'pmax_channel', 'pmax_terms']);
  // không có thương hiệu → không báo thương hiệu
  settings.set({ kpi: '{}' });
  assert.ok(!pm.todo().some((x) => x.key === 'pmax_brand'));
  // Google lỗi 1 phần → phần đó giữ số liệu cũ, phần khác vẫn cập nhật
  await pm.sync(Date.now(), { force: true });
  const pm2 = makePmax({ db, settings, api: { ...fakeApi, fetchPmaxChannels: async () => null, fetchAiMax: async () => ({ campaigns: [], terms: [] }) } });
  await pm2.sync(Date.now(), { force: true });
  assert.equal(pm2.report().campaigns.length, 1); assert.equal(pm2.report().aimax.length, 0);
});

test('⚡ phủ định cụm từ PMax / AI Max: xem trước → áp dụng → không đề xuất lại → hoàn tác', async () => {
  const db = openDb(':memory:');
  const settings = memSettings();
  const pm = makePmax({ db, settings, api: fakeApi });
  await pm.sync();
  const log = [];
  const actions = { addNegatives: async (items) => { log.push(['neg', items]); for (const it of items) db.prepare("INSERT OR IGNORE INTO neg_queue (campaign_id, campaign_name, text, match_type, status, created_at) VALUES (?,?,?,?, 'pushed', ?)").run(it.campaign_id, it.campaign_name, it.text, it.match_type, Date.now()); return { failed: 0, message: `Đã thêm ${items.length} từ khóa phủ định` }; } };
  const api = { removeCampaignNegatives: async (items) => { log.push(['unneg', items]); return { ok: true, message: `Đã gỡ ${items.length}` }; } };
  const fixes = makeFixes({ db, settings, actions, pmax: pm, api, isApi: () => true });
  const P = fixes.preview('pmax_terms');
  assert.equal(P.items.length, 2); assert.match(P.items[0].sub, /PMax/); assert.equal(P.undo, 'yes');
  assert.deepEqual(fixes.decorate({ key: 'aimax_terms' }).fix.label, 'Thêm phủ định');
  const r = await fixes.apply('pmax_terms', ['10|niềng răng là gì'], 'An');
  assert.equal(r.ok, true); assert.equal(log[0][1][0].campaign_id, '10'); assert.equal(log[0][1][0].match_type, 'EXACT');
  assert.deepEqual(pm.report().terms.waste.map((t) => t.term), ['tuyển dụng nha khoa'], 'đã phủ định thì không đề xuất lại');
  const u = await fixes.undo(r.id, 'An');
  assert.equal(u.ok, true); assert.equal(log.at(-1)[0], 'unneg');
  assert.equal(pm.report().terms.waste.length, 2, 'hoàn tác xong thì hiện lại');
  const a = await fixes.apply('aimax_terms', null, 'An');
  assert.equal(a.ok, true); assert.equal(log.at(-1)[1][0].text, 'răng giả tháo lắp');
});

test('Google Ads: câu hỏi PMax / AI Max và đọc kết quả', async () => {
  const g = await import('../src/google.js');
  const { config } = await import('../src/config.js');
  const real = globalThis.fetch, qs = [], saved = [{ ...config.google }, { ...config.ads }];
  g._setRetryDelays([0, 0]); g.resetTokenCache();
  Object.assign(config.google, { clientId: 'c', clientSecret: 's', refreshToken: 'r' });
  Object.assign(config.ads, { customerId: '1234567890', loginCustomerId: '', developerToken: 'd', apiVersion: 'v21' });
  const C = { id: '10', name: 'PMax A' };
  globalThis.fetch = async (url, opts = {}) => {
    if (String(url).includes('oauth2.googleapis.com/token')) return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }));
    const q = JSON.parse(opts.body || '{}').query || ''; qs.push(q);
    const R = (results) => new Response(JSON.stringify([{ results }]));
    if (/segments\.ad_network_type/.test(q)) return R([{ campaign: C, segments: { adNetworkType: 'YOUTUBE' }, metrics: { clicks: '5', costMicros: '2000000000', conversions: 1 } }]);
    // bản API chưa có chi phí theo cụm từ PMax → lỗi, hỏi lại không có chi phí
    if (/campaign_search_term_view/.test(q)) return /cost_micros/.test(q) ? new Response(JSON.stringify({ error: { code: 400, message: 'bad field', status: 'INVALID_ARGUMENT' } }), { status: 400 })
      : R([{ campaign: C, campaignSearchTermView: { searchTerm: 'niềng răng' }, metrics: { clicks: '7', conversions: 0 } }]);
    if (/FROM asset_group_asset/.test(q)) return R([{ campaign: C, assetGroup: { id: '501' }, assetGroupAsset: { fieldType: 'HEADLINE', primaryStatus: 'ELIGIBLE', policySummary: { approvalStatus: 'APPROVED' } }, asset: { textAsset: { text: 'Niềng răng' } } }]);
    if (/FROM asset_group /.test(q)) return R([{ campaign: C, assetGroup: { id: '501', name: 'Nhóm', adStrength: 'POOR', primaryStatus: 'ELIGIBLE' }, metrics: { clicks: '3', costMicros: '1000000', conversions: 0 } }]);
    if (/ai_max_setting/.test(q)) return R([{ campaign: { id: '20', name: 'S', aiMaxSetting: { enableAiMax: true } } }, { campaign: { id: '21', name: 'T', aiMaxSetting: {} } }]);
    if (/search_term_view/.test(q)) return R([{ campaign: { id: '20', name: 'S' }, searchTermView: { searchTerm: 'implant' }, segments: { searchTermMatchSource: 'AI_MAX_BROAD_MATCH' }, metrics: { clicks: '2', costMicros: '500000', conversions: 0 } }]);
    return R([]);
  };
  try {
    const ch = await g.fetchPmaxChannels('2026-11-01', '2026-11-30');
    assert.deepEqual(ch[0], { campaign_id: '10', campaign_name: 'PMax A', network: 'YOUTUBE', impressions: 0, clicks: 5, cost: 2000, conversions: 1, value: 0 });
    assert.match(qs[0], /advertising_channel_type = 'PERFORMANCE_MAX'/); assert.match(qs[0], /BETWEEN '2026-11-01' AND '2026-11-30'/);
    const t = await g.fetchPmaxSearchTerms('2026-11-01', '2026-11-30');
    assert.equal(t[0].term, 'niềng răng'); assert.equal(t[0].hasCost, false);
    const gr = await g.fetchPmaxAssetGroups('2026-11-01', '2026-11-30');
    assert.equal(gr[0].strength, 'POOR'); assert.deepEqual(gr[0].assets, [{ field: 'HEADLINE', status: 'ELIGIBLE', approval: 'APPROVED', text: 'Niềng răng' }]);
    const ai = await g.fetchAiMax('2026-11-01', '2026-11-30');
    assert.deepEqual(ai.campaigns, [{ campaign_id: '20', campaign_name: 'S' }]);
    assert.equal(ai.terms[0].source, 'AI_MAX_BROAD_MATCH'); assert.match(qs.at(-1), /campaign\.id IN \(20\)/);
  } finally { globalThis.fetch = real; Object.assign(config.google, saved[0]); Object.assign(config.ads, saved[1]); g.resetTokenCache(); }
});

let server, base, cookie, sdb;
before(async () => {
  const db = sdb = openDb(':memory:');
  // gieo số liệu trước khi mở server (CI chạy riêng test [UI])
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('kpi', ?, 0)").run(JSON.stringify({ brand: ['binh minh'] }));
  const settings = { get: (k) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value ?? null,
    set: (o) => { for (const [k, v] of Object.entries(o)) db.prepare('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?,?,0)').run(k, String(v)); } };
  await makePmax({ db, settings, api: fakeApi }).sync();
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => server?.close());

test('[route] /api/campaigns/pmax trả số liệu + việc cần làm có nút ⚡; Việc cần làm có việc PMax', async () => {
  const H = { cookie, 'content-type': 'application/json' };
  const R = await (await fetch(base + '/api/campaigns/pmax', { headers: H })).json();
  assert.equal(R.hasData, true); assert.equal(R.on, false); assert.equal(R.campaigns[0].name, 'PMax Niềng răng');
  assert.equal(R.todo.find((x) => x.key === 'pmax_terms').fix.label, 'Thêm phủ định');
  const A = await (await fetch(base + '/api/actions', { headers: H })).json();
  assert.ok(A.items.some((x) => x.key === 'pmax_brand' && /campaigns#pmax/.test(x.href)));
  const x = await fetch(base + '/api/campaigns/pmax/refresh', { method: 'POST', headers: H, body: '{}' });
  assert.equal(x.status, 400); assert.match((await x.json()).error, /Google Ads API/);
});

test('[UI] Quản lý chiến dịch → PMax & AI Max: việc cần làm, các tab, ⚡ xem trước phủ định', async (t) => {
  await uiRun(t, async (newPage) => {
    const page = await newPage({ viewport: { width: 1280, height: 900 } });
    const [name, value] = cookie.split('=');
    await page.context().addCookies([{ name, value, url: base }]);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(base + '/campaigns#pmax', { waitUntil: 'networkidle' });
    await page.waitForSelector('#pmax .pm-it');
    const body = await page.locator('#pmax').innerText();
    assert.match(body, /ăn" từ khóa thương hiệu/); assert.match(body, /Hiển thị \(web, ứng dụng\)/);
    await page.locator('[data-pmtab="tai-san"]').click();
    assert.match(await page.locator('#pmPane').innerText(), /tiêu đề ngắn 3\/5/);
    await page.locator('[data-pmtab="ai-max"]').click();
    assert.match(await page.locator('#pmPane').innerText(), /răng giả tháo lắp/);
    await page.locator('[data-pmtab="cum-tu"]').click();
    await page.locator('#pmPane [data-pmfix="pmax_terms"]').click();
    await page.waitForSelector('.ui-dlg .fx-row');
    assert.match(await page.locator('.ui-dlg').innerText(), /niềng răng là gì/);
    await page.locator('.ui-dlg button[data-v="0"]').click();
    assert.deepEqual(errs, []);
  });
});
