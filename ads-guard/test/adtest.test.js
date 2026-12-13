// F3.3 Thử nghiệm mẫu quảng cáo: mẫu thắng theo khách thật / chuyển đổi / CTR, ⚡ tạm dừng mẫu thua, AI viết mẫu thách đấu
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { makeAdTest } = await import('../src/adtest.js');
const { makeFixes } = await import('../src/fixes.js');
const { saveGclidMap } = await import('../src/sync.js');
const { createServer } = await import('../src/server.js');
const { uiRun } = await import('./ui.js');

const vn = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const AD = (o) => ({ campaign_id: '1', campaign_name: 'Niềng răng', type: 'RESPONSIVE_SEARCH_AD', status: 'ENABLED', strength: 'GOOD', final_url: 'https://nhakhoa.vn',
  descriptions: ['Mô tả'], clicks: 0, cost: 0, conversions: 0, ...o });
const fakeApi = {
  fetchAdTests: async () => [
    // Nhóm A: đủ khách thật → so theo khách thật, mẫu 11 thắng rõ
    AD({ ad_group_id: '100', ad_group_name: 'Niềng răng giá', ad_id: '11', headlines: ['Niềng Răng Trả Góp 0%', 'Bác Sĩ 15 Năm'], impressions: 5000, clicks: 200, cost: 2_000_000, conversions: 6 }),
    AD({ ad_group_id: '100', ad_group_name: 'Niềng răng giá', ad_id: '12', headlines: ['Niềng Răng Giá Rẻ', 'Uy Tín'], impressions: 5000, clicks: 260, cost: 2_600_000, conversions: 7 }),
    AD({ ad_group_id: '100', ad_group_name: 'Niềng răng giá', ad_id: '13', headlines: ['Mẫu cũ'], status: 'PAUSED', impressions: 0 }),
    // Nhóm B: chưa có chuyển đổi, CTR gần nhau → đang thử
    AD({ ad_group_id: '200', ad_group_name: 'Invisalign', ad_id: '21', headlines: ['Invisalign Chính Hãng'], impressions: 2000, clicks: 100, cost: 900_000 }),
    AD({ ad_group_id: '200', ad_group_name: 'Invisalign', ad_id: '22', headlines: ['Niềng Trong Suốt'], impressions: 2000, clicks: 90, cost: 800_000 }),
    // Nhóm C: chỉ 1 mẫu, tốn tiền → gợi ý viết mẫu thách đấu
    AD({ campaign_id: '2', campaign_name: 'Implant', ad_group_id: '300', ad_group_name: 'Implant', ad_id: '31', headlines: ['Cấy Implant'], impressions: 3000, clicks: 150, cost: 1_500_000, conversions: 3 }),
  ],
};
const memSettings = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (o) => { for (const [k, v] of Object.entries(o)) m.set(k, String(v)); } }; };
function seedLeads(db) {
  const d = vn(Date.now() - 5 * 86_400_000);
  const ins = db.prepare("INSERT INTO leads (phone, gclid, status, quality, created_at) VALUES (?, ?, 'new', 'ok', ?)");
  const ga = db.prepare('INSERT INTO gclid_ad (gclid, date, ad_group_id, ad_id) VALUES (?,?,?,?)');
  for (let i = 0; i < 25; i++) { const g = 'G' + i; ins.run('09' + String(10000000 + i), g, Date.now()); ga.run(g, d, '100', i < 20 ? '11' : '12'); }
  // lead rác không tính
  ins.run('0900000000', 'GX', Date.now()); db.prepare("UPDATE leads SET quality = 'spam' WHERE gclid = 'GX'").run(); ga.run('GX', d, '100', '12');
}

test('thử nghiệm: mẫu thắng theo khách thật, đang thử theo CTR, nhóm 1 mẫu → việc cần làm', async () => {
  const db = openDb(':memory:'); seedLeads(db);
  const t = makeAdTest({ db, settings: memSettings(), api: fakeApi, isApi: () => true });
  assert.match(await t.sync(), /6 mẫu, 3 nhóm/);
  assert.equal(await t.sync(), null, 'chưa đủ 6 giờ thì không lấy lại');
  const R = t.report();
  const A = R.groups.find((g) => g.id === '100'), B = R.groups.find((g) => g.id === '200'), C = R.groups.find((g) => g.id === '300');
  assert.equal(A.status, 'winner'); assert.equal(A.metric, 'leads'); assert.equal(A.best, '11'); assert.deepEqual(A.losers, ['12']);
  assert.equal(A.ads.find((a) => a.ad_id === '11').leads, 20); assert.equal(A.ads.find((a) => a.ad_id === '12').leads, 5);
  assert.ok(A.ads.find((a) => a.ad_id === '12').sure > 0.99); assert.ok(A.ads.find((a) => a.ad_id === '13').off);
  assert.match(A.text, /Niềng Răng Trả Góp 0% \| Bác Sĩ 15 Năm" thắng/); assert.match(A.text, /hơn 300%/);
  // theo CTR thì mẫu 12 hơn — nhưng ra ít khách thật hơn: so theo khách thật là đúng
  assert.ok(A.ads.find((a) => a.ad_id === '12').ctr > A.ads.find((a) => a.ad_id === '11').ctr);
  assert.equal(B.status, 'running'); assert.equal(B.metric, 'ctr'); assert.equal(B.eta, null); assert.match(B.text, /gần như ngang nhau/); assert.match(B.text, /tỉ lệ click/);
  assert.equal(C.status, 'single');
  assert.deepEqual(R.counts, { winner: 1, running: 1, single: 1 });
  assert.deepEqual(t.todo().map((x) => x.key), ['ad_test', 'ad_test_single']);
  assert.match(t.todo()[0].title, /1 nhóm quảng cáo đã có mẫu quảng cáo thắng — tạm dừng 1 mẫu thua/);
});

test('ít khách thật → so chuyển đổi; còn thiếu lượt hiển thị → ước tính số ngày', async () => {
  const db = openDb(':memory:');
  const api = { fetchAdTests: async () => [
    AD({ ad_group_id: '1', ad_group_name: 'N', ad_id: '1', headlines: ['A'], impressions: 400, clicks: 40, conversions: 12 }),
    AD({ ad_group_id: '1', ad_group_name: 'N', ad_id: '2', headlines: ['B'], impressions: 400, clicks: 30, conversions: 4 }),
    AD({ ad_group_id: '2', ad_group_name: 'M', ad_id: '3', headlines: ['C'], impressions: 600, clicks: 60 }),
    AD({ ad_group_id: '2', ad_group_name: 'M', ad_id: '4', headlines: ['D'], impressions: 600, clicks: 30 }),
  ] };
  const t = makeAdTest({ db, settings: memSettings(), api });
  await t.sync();
  const [g1, g2] = ['1', '2'].map((id) => t.report().groups.find((g) => g.id === id));
  assert.equal(g1.metric, 'conv'); assert.equal(g1.status, 'winner'); assert.deepEqual(g1.losers, ['2']);
  // CTR 10% vs 5%, chắc chắn rồi nhưng mới 600 lượt hiển thị (cần 1.000) → còn ~ (400 / 10 mỗi ngày) = 40 ngày
  assert.equal(g2.metric, 'ctr'); assert.equal(g2.status, 'running'); assert.equal(g2.eta, 40); assert.match(g2.text, /khoảng 40 ngày/);
});

test('⚡ tạm dừng mẫu thua: xem trước → áp dụng → hết việc → hoàn tác bật lại', async () => {
  const db = openDb(':memory:'); seedLeads(db);
  const t = makeAdTest({ db, settings: memSettings(), api: fakeApi, isApi: () => true });
  await t.sync();
  const log = [];
  const api = { setAdsStatus: async (items, st) => { log.push([st, items.map((a) => `${a.ad_group_id}~${a.ad_id}`)]); return { ok: true, done: items.length, message: `${st} ${items.length} quảng cáo` }; } };
  const fixes = makeFixes({ db, settings: memSettings(), adtest: t, api, isApi: () => true });
  const P = fixes.preview('ad_test');
  assert.equal(P.items.length, 1); assert.equal(P.items[0].id, '12'); assert.match(P.items[0].sub, /thua mẫu "Niềng Răng Trả Góp 0%/); assert.match(P.items[0].sub, /5 khách thật/);
  const r = await fixes.apply('ad_test', ['12'], 'An');
  assert.equal(r.ok, true); assert.deepEqual(log[0], ['PAUSED', ['100~12']]);
  assert.equal(t.report().groups.find((g) => g.id === '100').status, 'single', 'mẫu thua đã tạm dừng → nhóm còn 1 mẫu');
  assert.ok(!t.todo().some((x) => x.key === 'ad_test'));
  const u = await fixes.undo(r.id, 'An');
  assert.equal(u.ok, true); assert.deepEqual(log[1], ['ENABLED', ['100~12']]);
  assert.equal(t.report().groups.find((g) => g.id === '100').status, 'winner');
  // chưa nối Google Ads API → không áp dụng được
  const f2 = makeFixes({ db, settings: memSettings(), adtest: t, api, isApi: () => false });
  assert.match(f2.preview('ad_test').blocked, /Google Ads API/);
});

test('Google Ads: số liệu từng mẫu + mã click → mẫu quảng cáo', async () => {
  const g = await import('../src/google.js');
  const { config } = await import('../src/config.js');
  const real = globalThis.fetch, qs = [], saved = [{ ...config.google }, { ...config.ads }];
  g._setRetryDelays([0, 0]); g.resetTokenCache();
  Object.assign(config.google, { clientId: 'c', clientSecret: 's', refreshToken: 'r' });
  Object.assign(config.ads, { customerId: '1234567890', loginCustomerId: '', developerToken: 'd', apiVersion: 'v21' });
  globalThis.fetch = async (url, opts = {}) => {
    if (String(url).includes('oauth2.googleapis.com/token')) return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }));
    const q = JSON.parse(opts.body || '{}').query || ''; qs.push(q);
    const R = (results) => new Response(JSON.stringify([{ results }]));
    if (/FROM click_view/.test(q)) return R([{ clickView: { gclid: 'Cj0', adGroupAd: 'customers/1234567890/adGroupAds/100~11', keywordInfo: { text: 'niềng răng', matchType: 'PHRASE' } }, campaign: { id: '1', name: 'A' }, adGroup: { name: 'N' }, segments: { date: '2026-12-01' } },
      { clickView: { gclid: 'Cj1' }, campaign: { id: '1', name: 'A' }, adGroup: { name: 'N' }, segments: { date: '2026-12-01' } }]);
    if (/FROM ad_group_ad/.test(q)) return R([{ campaign: { id: '1', name: 'A' }, adGroup: { id: '100', name: 'N' },
      adGroupAd: { status: 'ENABLED', adStrength: 'GOOD', ad: { id: '11', type: 'RESPONSIVE_SEARCH_AD', finalUrls: ['https://x.vn'], responsiveSearchAd: { headlines: [{ text: 'H1', pinnedField: 'HEADLINE_1' }, { text: 'H2' }], descriptions: [{ text: 'D1' }] } } },
      metrics: { impressions: '1000', clicks: '50', costMicros: '500000000', conversions: 2 } }]);
    return R([]);
  };
  try {
    const ads = await g.fetchAdTests('2026-10-01', '2026-11-30');
    assert.deepEqual(ads[0], { campaign_id: '1', campaign_name: 'A', ad_group_id: '100', ad_group_name: 'N', ad_id: '11', type: 'RESPONSIVE_SEARCH_AD', status: 'ENABLED', strength: 'GOOD',
      final_url: 'https://x.vn', headlines: ['H1', 'H2'], descriptions: ['D1'], impressions: 1000, clicks: 50, cost: 500, conversions: 2 });
    assert.match(qs[0], /advertising_channel_type = 'SEARCH'/); assert.match(qs[0], /BETWEEN '2026-10-01' AND '2026-11-30'/);
    const cv = await g.fetchClickView('2026-12-01');
    assert.equal(cv[0].ad_id, '11'); assert.equal(cv[0].ad_group_id, '100'); assert.equal(cv[1].ad_id, '');
    const db = openDb(':memory:');
    saveGclidMap(db, cv);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM gclid_map').get().n, 2);
    assert.deepEqual({ ...db.prepare('SELECT * FROM gclid_ad').get() }, { gclid: 'Cj0', date: '2026-12-01', ad_group_id: '100', ad_id: '11' });
  } finally { globalThis.fetch = real; Object.assign(config.google, saved[0]); Object.assign(config.ads, saved[1]); g.resetTokenCache(); }
});

let server, base, cookie;
before(async () => {
  const db = openDb(':memory:'); seedLeads(db);
  const settings = { get: (k) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value ?? null,
    set: (o) => { for (const [k, v] of Object.entries(o)) db.prepare('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?,?,0)').run(k, String(v)); } };
  await makeAdTest({ db, settings, api: fakeApi }).sync();
  // nhóm quảng cáo cho phần AI viết quảng cáo (chọn sẵn nhóm khi bấm "AI viết mẫu thách đấu")
  db.prepare("INSERT INTO inventory_meta (kind, at, source) VALUES ('ad_groups', ?, 'api')").run(Date.now());
  db.prepare("INSERT INTO ads_ad_groups (ad_group_id, ad_group_name, campaign_id, campaign_name, final_url, rsa) VALUES ('300', 'Implant', '2', 'Implant', 'https://nhakhoa.vn/implant', 1)").run();
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => server?.close());

test('[route] /api/opt/adtest + việc cần làm có nút ⚡; lấy số liệu cần Google Ads API', async () => {
  const H = { cookie, 'content-type': 'application/json' };
  const R = await (await fetch(base + '/api/opt/adtest', { headers: H })).json();
  assert.equal(R.hasData, true); assert.equal(R.counts.winner, 1);
  assert.equal(R.todo.find((x) => x.key === 'ad_test').fix.label, 'Tạm dừng mẫu thua');
  const A = await (await fetch(base + '/api/actions', { headers: H })).json();
  assert.ok(A.items.some((x) => x.key === 'ad_test_single' && /optimize#mau-qc/.test(x.href)));
  const x = await fetch(base + '/api/opt/adtest/refresh', { method: 'POST', headers: H, body: '{}' });
  assert.equal(x.status, 400); assert.match((await x.json()).error, /Google Ads API/);
});

test('[UI] Tối ưu → Mẫu quảng cáo: thử nghiệm theo nhóm, lọc, nút tạm dừng mẫu thua, AI viết mẫu thách đấu', async (t) => {
  await uiRun(t, async (newPage) => {
    const page = await newPage({ viewport: { width: 1280, height: 900 } });
    const [name, value] = cookie.split('=');
    await page.context().addCookies([{ name, value, url: base }]);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(base + '/optimize#mau-qc', { waitUntil: 'networkidle' });
    await page.waitForSelector('#adtBody .adt-g');
    const txt = await page.locator('#adtCard').innerText();
    assert.match(txt, /Có mẫu thắng/); assert.match(txt, /Niềng Răng Trả Góp 0%/); assert.match(txt, /Chỉ 1 mẫu/);
    await page.locator('[data-adt-f="single"]').click();
    assert.equal(await page.locator('#adtBody .adt-g').count(), 1);
    await page.locator('[data-adt-f="all"]').click();
    // ⚡ mở hộp xem trước đúng mẫu thua của nhóm (chưa nối API → báo cần Google Ads API)
    await page.locator('[data-adt-fix="100"]').click();
    await page.waitForSelector('.ui-dlg');
    assert.match(await page.locator('.ui-dlg').innerText(), /Google Ads API/);
    await page.locator('.ui-dlg button[data-v="0"]').click();
    // AI viết mẫu thách đấu: chọn sẵn nhóm + ghi chú có mẫu đang chạy
    await page.waitForFunction(() => document.querySelectorAll('#rsaGroup option').length > 0);
    await page.locator('[data-adt-ai="300"]').click();
    assert.equal(await page.locator('#rsaGroup').inputValue(), '300');
    assert.match(await page.locator('#rsaNote').inputValue(), /KHÁC HẲN.*Cấy Implant/);
    assert.equal(await page.locator('#rsaUrl').inputValue(), 'https://nhakhoa.vn/implant');
    assert.deepEqual(errs, []);
  });
});
