// Ngân sách tháng, mô phỏng ngân sách, thêm từ khóa ra đơn, AI viết mẫu quảng cáo, loại trừ vị trí rác / vùng ngoài khu vực,
// cảnh báo quảng cáo bị từ chối / link hỏng — và Google Ads Script bản 7 thực hiện các việc đó.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { makeBudget } = await import('../src/budget.js');
const { makeAdHealth, publicUrl } = await import('../src/adHealth.js');
const { placementCriterion, saveInventory } = await import('../src/inventory.js');
const { inArea, areaTerms } = await import('../src/rules.js');
const { sanitize, validateAd } = await import('../src/rsa.js');

const DAY = 86400_000;
const vnDate = (ms = Date.now()) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
let server, base, db, cookie, scriptKey;
const aiCalls = [], webCalls = [];
let aiReply = null;
const get = (p) => fetch(base + p, { headers: { cookie } }).then((r) => r.json());
const post = (p, b = {}) => fetch(base + p, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(async (r) => ({ ...(await r.json()), status: r.status }));
const ads = (date, id, name, o) => db.prepare('INSERT OR REPLACE INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
  .run(date, id, name, o.channel || 'SEARCH', o.status || 'ENABLED', o.imp || 1000, o.clicks || 10, o.cost, o.conv || 0, 0, 0, o.budget || 1_000_000);

const PAGE = `<html><head><title>Dịch vụ SEO trọn gói - MMS</title><meta name="description" content="SEO lên top Google, cam kết bằng hợp đồng"></head>
  <body><h1>Dịch vụ SEO trọn gói</h1><h2>10 năm kinh nghiệm</h2><p>Báo giá trong 24h. Hotline 0901234567</p><button>Nhận báo giá</button></body></html>`;

before(async () => {
  db = openDb(':memory:');
  server = createServer(db, {
    sync: async () => {}, background: false,
    aiFetch: async (url, opts) => { aiCalls.push(JSON.parse(opts.body)); return new Response(JSON.stringify(aiReply)); },
    webFetch: async (url) => {
      webCalls.push(url);
      if (url.includes('hong.example.vn')) return new Response('not found', { status: 404 });
      if (url.includes('chuyen.example.vn')) return new Response('', { status: 302, headers: { location: 'http://127.0.0.1/admin' } });
      return new Response(PAGE, { status: 200, headers: { 'content-type': 'text/html' } });
    },
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
  scriptKey = /var KEY = '([^']+)'/.exec((await get('/api/settings')).adsScript.code)[1];

  // 30 ngày: C1 Search 300k/ngày, 2 chuyển đổi/ngày, mất 30% hiển thị do ngân sách; C2 Display 100k/ngày, 0,2 chuyển đổi
  for (let d = 0; d <= 30; d++) {
    const date = vnDate(Date.now() - d * DAY);
    ads(date, '1', 'C1 Search SEO', { cost: 300_000, conv: d ? 2 : 0, clicks: 30, budget: 300_000 });
    ads(date, '2', 'C2 Display', { channel: 'DISPLAY', cost: 100_000, conv: d % 5 === 0 ? 1 : 0, clicks: 50, budget: 150_000 });
    db.prepare('INSERT OR REPLACE INTO ads_is_daily VALUES (?,?,?,?,?,?,?,?)').run(date, '1', 1000, 0.6, 0.1, 0.3, 0.4, 0.2);
  }
});
after(() => server.close());

test('ngân sách tháng: dự báo cuối tháng, cảnh báo tiêu nhanh / chậm', async () => {
  const now = Date.parse('2026-12-10T15:00:00+07:00');
  const d2 = openDb(':memory:');
  const sent = [];
  const st = new Map();
  const settings = { get: (k) => st.get(k) ?? null, set: (o) => { for (const [k, v] of Object.entries(o)) st.set(k, v); } };
  const b = makeBudget({ db: d2, settings, send: async (t) => { sent.push(t); } });
  // 1–9/12: 1 triệu/ngày; hôm nay 400k; 1 chiến dịch ngân sách 1 triệu/ngày
  for (let i = 1; i <= 10; i++) d2.prepare('INSERT INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(`2026-12-${String(i).padStart(2, '0')}`, '1', 'C1', 'SEARCH', 'ENABLED', 1, 1, i === 10 ? 400_000 : 1_000_000, 0, 0, 0, 1_000_000);
  for (let i = 3; i <= 30; i++) d2.prepare('INSERT INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(`2026-11-${String(i).padStart(2, '0')}`, '1', 'C1', 'SEARCH', 'ENABLED', 1, 1, 1_000_000, 0, 0, 0, 1_000_000);
  let p = b.pacing(now);
  assert.equal(p.status, 'unset');
  assert.equal(p.spent, 9_400_000);
  assert.equal(p.forecast, 9_000_000 + 1_000_000 * 22, 'đã tiêu đến hôm qua + 1 triệu × 22 ngày còn lại');
  assert.equal(p.series.length, 31);

  // Kế hoạch 20 triệu → tiêu nhanh hơn kế hoạch
  assert.throws(() => b.saveConfig({ monthly: 20_000_000, tolerance: 1 }), /3 đến 50/);
  b.saveConfig({ monthly: '20.000.000', tolerance: 10, alert: true });
  p = b.pacing(now);
  assert.equal(p.status, 'over');
  assert.equal(p.diff, 11_000_000);
  assert.equal(p.needDaily, Math.round(11_000_000 / 22));
  assert.match(p.advice, /không vượt 20\.000\.000/);
  const t = await b.tick(now);
  assert.match(t, /tiêu NHANH hơn kế hoạch/);
  assert.equal(await b.tick(now + 3600_000), null, 'mỗi ngày báo 1 lần');
  assert.equal(sent.length, 1);
  // Kế hoạch 60 triệu → tiêu chậm; trước 10h sáng không báo
  b.saveConfig({ monthly: 60_000_000, tolerance: 10 });
  assert.equal(b.pacing(now).status, 'under');
  assert.equal(await b.tick(Date.parse('2026-12-11T08:00:00+07:00')), null);
  assert.match(await b.tick(Date.parse('2026-12-11T10:30:00+07:00')), /CHẬM/);
  b.saveConfig({ monthly: 31_000_000, tolerance: 10 });
  assert.equal(b.pacing(now).status, 'ok');
  d2.close();
});

test('mô phỏng ngân sách: thêm 5 triệu/tháng → thêm bao nhiêu chuyển đổi', async () => {
  const r = await get('/api/opt/simulate?extra=5000000');
  assert.equal(r.ok, true);
  assert.equal(r.basis, 'conv', 'chưa đủ lead thật → tính theo chuyển đổi Google Ads');
  // C1: 9 triệu/30 ngày, 60 chuyển đổi → CPA 150k; mất 30% do ngân sách → còn ~4,5 triệu ở CPA ×1,15
  assert.equal(r.current.cost, 12_000_000);
  const c1 = r.allocation.find((a) => a.name === 'C1 Search SEO');
  assert.ok(c1 && c1.add >= 4_000_000, 'tiền thêm ưu tiên rót vào chiến dịch đang hết ngân sách');
  assert.ok(r.gain > 25 && r.gain < 40, `khoảng 30 chuyển đổi, được ${r.gain}`);
  assert.ok(r.low < r.gain && r.high > r.gain);
  assert.ok(r.marginalCpa > 150_000);
  const cut = await get('/api/opt/simulate?extra=-3000000');
  assert.ok(cut.gain < 0);
  assert.equal(cut.allocation[0].name, 'C2 Display', 'cắt chiến dịch CPA cao trước');
  const full = await get('/api/opt/budget');
  assert.ok(full.curve.length >= 5);
  assert.ok(full.curve.at(-1).marginalCpa > full.curve[2].marginalCpa, 'càng thêm tiền, mỗi kết quả thêm càng đắt');
  const saved = await post('/api/opt/budget', { monthly: 12_000_000, tolerance: 10, alert: false });
  assert.equal(saved.pacing.plan.monthly, 12_000_000);
});

test('loại trừ vị trí & vùng: nhận diện đúng, không đụng cả nước', () => {
  assert.deepEqual(placementCriterion('mobileapp::2-com.game.puzzle', 'MOBILE_APPLICATION'), { mobileApplication: { appId: '2-com.game.puzzle' } });
  assert.deepEqual(placementCriterion('youtube.com/channel/UCabcdefghijklmnopqrstuv', 'YOUTUBE_CHANNEL'), { youtubeChannel: { channelId: 'UCabcdefghijklmnopqrstuv' } });
  assert.deepEqual(placementCriterion('baomoi-fake.xyz', 'WEBSITE'), { placement: { url: 'baomoi-fake.xyz' } });
  assert.equal(placementCriterion('', 'WEBSITE'), null);
  const t = areaTerms('Hồ Chí Minh, Hà Nội; Bà Rịa - Vũng Tàu');
  assert.ok(inArea('Ho Chi Minh City,Vietnam', t));
  assert.ok(inArea('Hanoi,Vietnam', t));
  assert.ok(inArea('Ba Ria - Vung Tau Province,Vietnam', t));
  assert.ok(!inArea('Da Nang,Vietnam', t));
  assert.ok(!inArea('Singapore', t));
});

test('quy tắc 6–8: thêm từ khóa ra đơn, loại trừ vị trí rác, vùng ngoài khu vực', async () => {
  const from = (n) => vnDate(Date.now() - n * DAY);
  const term = (d, t, ag, conv, cost) => db.prepare('INSERT INTO search_terms_daily VALUES (?,?,?,?,?,?,?,?,?,?)').run(from(d), t, '1', 'C1 Search SEO', ag, ag === '50' ? 'SEO tổng' : 'SEO local', 100, 10, cost, conv);
  term(3, 'dịch vụ seo trọn gói', '50', 2, 200_000);
  term(4, 'dịch vụ seo trọn gói', '51', 1, 100_000);
  term(5, 'dịch vụ seo', '50', 5, 500_000);           // đã là từ khóa
  term(6, 'seo 0912 345 678', '50', 3, 100_000);       // có số điện thoại → bỏ
  term(7, 'seo giá rẻ', '50', 1, 400_000);             // chỉ 1 chuyển đổi
  term(8, 'thuê seo', '50', 2, 2_000_000);             // CPA quá cao

  // Chưa có danh sách từ khóa (Script cũ) → chưa đề xuất thêm từ khóa
  let r = await post('/api/rules/check');
  assert.ok(!r.pending.some((a) => a.kind === 'add_keyword'));

  saveInventory(db, {
    keywords: [{ ad_group_id: '50', campaign_id: '1', text: '[Dịch vụ SEO]', match_type: 'EXACT' }],
    ad_groups: [{ ad_group_id: '50', ad_group_name: 'SEO tổng', campaign_id: '1', campaign_name: 'C1 Search SEO', final_url: 'https://web.example.vn/seo', rsa: 1 },
      { ad_group_id: '51', ad_group_name: 'SEO local', campaign_id: '1', campaign_name: 'C1 Search SEO', final_url: 'https://web.example.vn/seo', rsa: 0 }],
    placements: [
      { placement: 'mobileapp::2-com.fun.puzzle.game', type: 'MOBILE_APPLICATION', name: 'Puzzle Fun', campaign_id: '2', channel: 'DISPLAY', impressions: 2000, clicks: 300, cost: 60_000, conversions: 0 },
      { placement: 'tin-la.xyz', type: 'WEBSITE', name: 'tin-la.xyz', campaign_id: '2', channel: 'DISPLAY', impressions: 5000, clicks: 40, cost: 150_000, conversions: 0 },
      { placement: 'vnexpress.net', type: 'WEBSITE', name: 'vnexpress.net', campaign_id: '2', channel: 'DISPLAY', impressions: 9000, clicks: 50, cost: 400_000, conversions: 2 },
      { placement: 'mobileapp::1-123456', type: 'MOBILE_APPLICATION', name: 'Flashlight Pro', campaign_id: '3', channel: 'PERFORMANCE_MAX', impressions: 4000, clicks: 0, cost: 0, conversions: 0 },
      { placement: 'mobileapp::2-com.bank.app', type: 'MOBILE_APPLICATION', name: 'Ngân hàng', campaign_id: '2', channel: 'DISPLAY', impressions: 3000, clicks: 10, cost: 20_000, conversions: 0 },
    ],
    geo: [
      { campaign_id: '1', campaign_name: 'C1 Search SEO', geo_id: 'geoTargetConstants/1028581', geo_name: 'Ho Chi Minh City,Vietnam', geo_type: 'City', country_id: '2704', clicks: 600, cost: 7_000_000, conversions: 50 },
      { campaign_id: '1', campaign_name: 'C1 Search SEO', geo_id: 'geoTargetConstants/1028580', geo_name: 'Hanoi,Vietnam', geo_type: 'City', country_id: '2704', clicks: 60, cost: 900_000, conversions: 1 },
      { campaign_id: '1', campaign_name: 'C1 Search SEO', geo_id: 'geoTargetConstants/2702', geo_name: 'Singapore', geo_type: 'Country', country_id: '2702', clicks: 20, cost: 300_000, conversions: 0 },
      { campaign_id: '1', campaign_name: 'C1 Search SEO', geo_id: 'geoTargetConstants/9999', geo_name: 'Da Nang,Vietnam', geo_type: 'City', country_id: '2704', clicks: 2, cost: 20_000, conversions: 0 },
      // C2: dữ liệu chỉ cấp quốc gia → không bao giờ loại trừ cả Việt Nam
      { campaign_id: '2', campaign_name: 'C2 Display', geo_id: 'geoTargetConstants/2704', geo_name: 'Vietnam', geo_type: 'Country', country_id: '2704', clicks: 900, cost: 3_000_000, conversions: 5 },
    ],
  });
  r = await post('/api/rules/config', { harvest: { mode: 'suggest', days: 30, minConv: 2, match: 'PHRASE' }, placement: { mode: 'suggest', minCost: 100_000, minClicks: 30, ctr: 8 },
    geo: { mode: 'suggest', area: 'Hồ Chí Minh\nBình Dương', minCost: 100_000 } });
  assert.equal(r.status, 200);
  assert.equal(r.config.geo.area, 'Hồ Chí Minh, Bình Dương');
  assert.equal((await post('/api/rules/config', { harvest: { mode: 'suggest', days: 30, minConv: 2, match: 'BROAD' } })).status, 400);
  r = await post('/api/rules/check');

  const kw = r.pending.filter((a) => a.kind === 'add_keyword');
  assert.deepEqual(kw.map((a) => a.params.text), ['dịch vụ seo trọn gói']);
  assert.equal(kw[0].params.ad_group_id, '50', 'thêm vào nhóm ra nhiều đơn nhất');
  assert.equal(kw[0].params.match_type, 'PHRASE');
  assert.match(kw[0].reason, /3 chuyển đổi/);

  const pl = r.pending.find((a) => a.kind === 'exclude_placement');
  assert.deepEqual(pl.params.items.map((x) => x.name).sort(), ['Flashlight Pro', 'Puzzle Fun', 'tin-la.xyz']);
  assert.deepEqual(pl.params.items.find((x) => x.name === 'Puzzle Fun').crit, { mobileApplication: { appId: '2-com.fun.puzzle.game' } });

  const geo = r.pending.filter((a) => a.kind === 'exclude_location');
  assert.equal(geo.length, 1, 'chỉ C1 — C2 chỉ có dữ liệu cấp quốc gia');
  assert.deepEqual(geo[0].params.items.map((x) => x.name), ['Hanoi', 'Singapore'], 'không đụng HCM (trong vùng) và Đà Nẵng (tốn quá ít)');

  // Kiểm tra lại không tạo trùng; bỏ qua thì cũng không đề xuất lại
  await post(`/api/rules/${pl.id}/reject`);
  r = await post('/api/rules/check');
  assert.equal(r.created, 0);
  const prev = await get('/api/opt/exclusions');
  assert.equal(prev.placements.length, 3);
  assert.equal(prev.geo[0].campaign_name, 'C1 Search SEO');
});

test('Google Ads Script bản 7: gửi danh mục + thêm từ khóa, tạo mẫu QC tạm dừng, loại trừ vị trí / vùng', async () => {
  const code = (await get('/api/settings')).adsScript.code;
  assert.match(code, /VERSION = 11/);
  // Script cũ (bản 6) không nhận các việc mới
  const ids = db.prepare("SELECT id FROM rule_actions WHERE kind IN ('add_keyword','exclude_location') AND status = 'pending'").all().map((x) => x.id);
  for (const id of ids) await post(`/api/rules/${id}/approve`);
  const pl = db.prepare("SELECT id FROM rule_actions WHERE kind = 'exclude_placement'").get().id;
  db.prepare("UPDATE rule_actions SET status = 'approved' WHERE id = ?").run(pl);
  server.root.settings.set({ _scriptVersion: '6' });
  const old = await (await fetch(`${base}/api/ads-script/actions?key=${encodeURIComponent(scriptKey)}`)).json();
  assert.equal(old.items.filter((a) => ['add_keyword', 'exclude_location', 'exclude_placement'].includes(a.kind)).length, 0);

  const mutations = [], logs = [];
  const { Worker } = await import('node:worker_threads');
  await new Promise((resolve, reject) => {
    const w = new Worker(`
      const { workerData, parentPort } = require('node:worker_threads');
      const vm = require('node:vm'); const { execFileSync } = require('node:child_process');
      const mutations = [], logs = [];
      const sandbox = (${makeSandbox.toString()})(mutations, logs);
      vm.createContext(sandbox); vm.runInContext(workerData.code + '\\nmain();', sandbox);
      parentPort.postMessage(JSON.parse(JSON.stringify({ mutations, logs })));`, { eval: true, workerData: { code } });
    w.on('message', (m) => { mutations.push(...m.mutations); logs.push(...m.logs); resolve(); });
    w.on('error', reject);
  });
  assert.ok(!logs.some((l) => /LỖI/.test(l)), logs.join('\n'));
  // Danh mục đã lưu
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ads_keywords').get().n, 3, '2 từ khóa có sẵn + 1 từ khóa vừa thêm');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM ads_placements WHERE channel = 'PERFORMANCE_MAX'").get().n, 1);
  assert.equal(db.prepare("SELECT geo_name FROM ads_geo WHERE geo_id = 'geoTargetConstants/20352'").get().geo_name, 'Binh Duong Province,Vietnam');
  assert.equal(db.prepare("SELECT approval FROM ads_ad_issues").get().approval, 'DISAPPROVED');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ads_urls').get().n, 2);
  assert.equal(db.prepare('SELECT rsa FROM ads_ad_groups WHERE ad_group_id = ?').get('50').rsa, 1);

  const kw = mutations.find((m) => m.adGroupCriterionOperation);
  assert.deepEqual(kw.adGroupCriterionOperation.create, { adGroup: 'customers/1234567890/adGroups/50', status: 'ENABLED', keyword: { text: 'dịch vụ seo trọn gói', matchType: 'PHRASE' } });
  const pls = mutations.filter((m) => m.customerNegativeCriterionOperation);
  assert.equal(pls.length, 3);
  const loc = mutations.filter((m) => m.campaignCriterionOperation?.create.location);
  assert.deepEqual(loc.map((m) => m.campaignCriterionOperation.create), [
    { campaign: 'customers/1234567890/campaigns/1', negative: true, location: { geoTargetConstant: 'geoTargetConstants/1028580' } },
    { campaign: 'customers/1234567890/campaigns/1', negative: true, location: { geoTargetConstant: 'geoTargetConstants/2702' } }]);
  const st = db.prepare("SELECT kind, status, result FROM rule_actions WHERE kind IN ('add_keyword','exclude_placement','exclude_location')").all();
  assert.ok(st.every((a) => a.status === 'done'), JSON.stringify(st));
  assert.match(st.find((a) => a.kind === 'exclude_placement').result, /3\/3 vị trí/);

  // Nhận danh mục → tự kiểm tra link & ghi nhận link hỏng
  await new Promise((ok) => setTimeout(ok, 300));
  assert.ok(webCalls.some((u) => u.includes('hong.example.vn')));
  assert.equal(db.prepare("SELECT fails FROM ads_urls WHERE url LIKE '%hong%'").get().fails, 1);
});

test('quảng cáo bị từ chối / link hỏng: báo Telegram sau 2 lần lỗi, không gọi vào mạng nội bộ', async () => {
  assert.equal(publicUrl('http://localhost/x'), false);
  assert.equal(publicUrl('http://10.0.0.5/'), false);
  assert.equal(publicUrl('ftp://a.vn'), false);
  assert.equal(publicUrl('https://shop.vn/a?b=1'), true);
  const sent = [];
  const h = makeAdHealth({ db, send: async (t) => sent.push(t), fetchImpl: async (u) => {
    if (u.includes('chuyen.example.vn')) return new Response('', { status: 302, headers: { location: 'http://127.0.0.1/admin' } });
    return u.includes('hong') ? new Response('', { status: 404 }) : new Response('ok');
  } });
  db.prepare("INSERT INTO ads_urls (url, ads, campaigns) VALUES ('https://chuyen.example.vn/', 1, '[\"C1\"]')").run();
  assert.equal((await h.checkOne('https://chuyen.example.vn/')).error, 'Chuyển hướng tới địa chỉ không hợp lệ');
  db.prepare('UPDATE ads_ad_issues SET notified = 0').run(); // Telegram chưa bật nên lần trước đã bỏ qua
  await h.checkUrls(Date.now(), { force: true, limit: 50 });
  await h.checkUrls(Date.now(), { force: true, limit: 50 });
  const out = await h.notify();
  assert.equal(out.length, 2);
  assert.match(out[0], /1 quảng cáo bị Google TỪ CHỐI/);
  assert.match(out[0], /Trang đích không hoạt động/);
  assert.match(out[1], /2 link quảng cáo đang HỎNG/);
  assert.match(out[1], /Không tìm thấy trang \(404\)/);
  assert.equal((await h.notify()).length, 0, 'không báo lặp');
  const s = await get('/api/opt/health');
  assert.equal(s.counts.disapproved, 1);
  assert.equal(s.counts.broken, 2);
  assert.equal(s.urls[0].ok, 0);
  // Link sửa xong → hết lỗi
  db.prepare("UPDATE ads_urls SET url = 'https://web.example.vn/ok' WHERE url LIKE '%hong%'").run();
  await h.checkUrls(Date.now(), { force: true, limit: 50 });
  assert.equal(db.prepare("SELECT ok FROM ads_urls WHERE url = 'https://web.example.vn/ok'").get().ok, 1);
});

test('AI viết mẫu quảng cáo: không gửi SĐT cho AI, kiểm độ dài, đẩy lên ở trạng thái tạm dừng', async () => {
  assert.equal((await post('/api/opt/rsa/generate', { ad_group_id: '50' })).status, 400, 'chưa có API key');
  await post('/api/ai/settings', { apiKey: 'sk-ant-' + 'x'.repeat(40) });
  db.prepare('INSERT INTO search_terms_daily VALUES (?,?,?,?,?,?,?,?,?,?)').run(vnDate(Date.now() - 2 * DAY), 'seo cho tôi số 0987 654 321', '1', 'C1 Search SEO', '50', 'SEO tổng', 10, 2, 10_000, 1);
  const st = await get('/api/opt/rsa');
  assert.equal(st.groups[0].ad_group_id, '50', 'nhóm ra nhiều đơn nhất lên đầu');
  aiReply = { content: [{ type: 'text', text: JSON.stringify({
    headlines: ['Dịch Vụ SEO Trọn Gói', 'Lên Top Google Bền Vững!!', 'Tiêu đề này chắc chắn dài hơn ba mươi ký tự', 'Dịch Vụ SEO Trọn Gói', '10 Năm Kinh Nghiệm', 'Báo Giá Trong 24h'],
    descriptions: ['SEO lên top Google, cam kết bằng hợp đồng. Nhận báo giá trong 24h.', 'Đội ngũ 10 năm kinh nghiệm, báo cáo minh bạch hằng tháng.'],
    path1: 'dich vu', path2: 'seo', note: 'Nhấn mạnh trọn gói và cam kết.' }) }], stop_reason: 'end_turn', usage: { input_tokens: 2000, output_tokens: 500 } };
  const g = await post('/api/opt/rsa/generate', { ad_group_id: '50', note: 'Đang giảm 10%' });
  assert.equal(g.status, 200, g.error);
  const sentToAi = aiCalls.at(-1).messages[0].content;
  assert.ok(!/0987|654 321/.test(sentToAi), 'không gửi số điện thoại khách gõ tìm cho AI');
  assert.match(sentToAi, /dịch vụ seo trọn gói/);
  assert.match(sentToAi, /Dịch vụ SEO trọn gói - MMS/, 'có nội dung trang đích');
  assert.match(sentToAi, /Đang giảm 10%/);
  const d = g.draft;
  assert.deepEqual(d.headlines, ['Dịch Vụ SEO Trọn Gói', 'Lên Top Google Bền Vững!', '10 Năm Kinh Nghiệm', 'Báo Giá Trong 24h'], 'bỏ tiêu đề quá dài, trùng; bớt dấu chấm than');
  assert.equal(d.path1, 'dich-vu');
  assert.equal(d.final_url, 'https://web.example.vn/seo');

  const tooLong = await post(`/api/opt/rsa/${d.id}/push`, { headlines: [...d.headlines, 'x'.repeat(31)] });
  assert.equal(tooLong.status, 400);
  assert.match(tooLong.error, /quá 30 ký tự/);
  const pushed = await post(`/api/opt/rsa/${d.id}/push`, { headlines: [...d.headlines, 'Gọi Ngay Nhận Ưu Đãi'] });
  assert.equal(pushed.status, 200, pushed.error);
  assert.equal(pushed.draft.status, 'queued');
  const a = db.prepare("SELECT * FROM rule_actions WHERE kind = 'add_rsa'").get();
  assert.equal(a.status, 'approved');
  const items = (await (await fetch(`${base}/api/ads-script/actions?key=${encodeURIComponent(scriptKey)}`)).json()).items;
  const rsa = items.find((x) => x.kind === 'add_rsa');
  assert.equal(rsa.params.headlines.length, 5);
  assert.equal(rsa.params.ad_group_id, '50');
  await fetch(`${base}/api/ads-script/action-result`, { method: 'POST', body: JSON.stringify({ key: scriptKey, results: [{ id: rsa.id, ok: true, message: 'Đã tạo mẫu quảng cáo ở trạng thái TẠM DỪNG' }] }) });
  const after = await get('/api/opt/rsa');
  assert.equal(after.drafts[0].status, 'done');
  assert.equal((await post(`/api/opt/rsa/${d.id}/push`, {})).status, 400, 'không đẩy lại lần 2');

  assert.deepEqual(sanitize({ headlines: ['a', 'A', ' b '], descriptions: [], path1: '/x y/' }).headlines, ['a', 'b']);
  assert.throws(() => validateAd({ headlines: ['a', 'b', 'c'], descriptions: ['d', 'e'], final_url: 'http://localhost/' }), /Link trang đích/);
});

// Môi trường giả lập Google Ads Script bản 7
function makeSandbox(mutations, logs) {
  const iter = (arr) => { let i = 0; return { hasNext: () => i < arr.length, next: () => arr[i++] }; };
  return {
    Logger: { log: (m) => logs.push(String(m)) },
    Utilities: { formatDate: (d) => d.toISOString().slice(0, 10) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty: () => {} }) },
    UrlFetchApp: {
      fetch(url, opt) {
        const args = ['-s', '-w', '\n%{http_code}', '-X', opt.method.toUpperCase(), url];
        if (opt.payload) args.push('-H', 'content-type: application/json', '--data-binary', opt.payload);
        const out = execFileSync('curl', args, { encoding: 'utf8' });
        const i = out.lastIndexOf('\n');
        return { getResponseCode: () => Number(out.slice(i + 1)), getContentText: () => out.slice(0, i) };
      },
    },
    AdsApp: {
      currentAccount: () => ({ getTimeZone: () => 'Asia/Ho_Chi_Minh', getCustomerId: () => '123-456-7890', getName: () => 'Shop A' }),
      search(q) {
        if (q.includes('FROM ad_group_ad')) return iter([
          { adGroupAd: { ad: { id: '900', type: 'RESPONSIVE_SEARCH_AD', finalUrls: ['https://web.example.vn/seo'] }, policySummary: { approvalStatus: 'APPROVED' } }, adGroup: { id: '50', name: 'SEO tổng' }, campaign: { id: '1', name: 'C1 Search SEO' } },
          { adGroupAd: { ad: { id: '901', type: 'RESPONSIVE_SEARCH_AD', finalUrls: ['https://hong.example.vn/khuyen-mai'] }, policySummary: { approvalStatus: 'DISAPPROVED', reviewStatus: 'REVIEWED', policyTopicEntries: [{ topic: 'DESTINATION_NOT_WORKING', type: 'PROHIBITED' }] } }, adGroup: { id: '51', name: 'SEO local' }, campaign: { id: '1', name: 'C1 Search SEO' } },
        ]);
        if (q.includes('FROM ad_group_criterion')) return iter([
          { adGroup: { id: '50' }, campaign: { id: '1' }, adGroupCriterion: { keyword: { text: 'dịch vụ seo', matchType: 'EXACT' } } },
          { adGroup: { id: '51' }, campaign: { id: '1' }, adGroupCriterion: { keyword: { text: 'seo local', matchType: 'PHRASE' } } },
        ]);
        if (q.includes('FROM group_placement_view')) return iter([
          { groupPlacementView: { placement: 'mobileapp::2-com.fun.puzzle.game', placementType: 'MOBILE_APPLICATION', displayName: 'Puzzle Fun' }, campaign: { id: '2', name: 'C2 Display', advertisingChannelType: 'DISPLAY' }, metrics: { impressions: '2000', clicks: '300', costMicros: '60000000000', conversions: 0 } },
        ]);
        if (q.includes('FROM performance_max_placement_view')) return iter([
          { performanceMaxPlacementView: { placement: 'mobileapp::1-123456', placementType: 'MOBILE_APPLICATION', displayName: 'Flashlight Pro' }, campaign: { id: '3', name: 'PMax' }, metrics: { impressions: '4000' } },
        ]);
        if (q.includes('FROM geographic_view')) return iter([
          { campaign: { id: '1', name: 'C1 Search SEO' }, geographicView: { countryCriterionId: '2704' }, segments: { geoTargetProvince: 'geoTargetConstants/20352' }, metrics: { impressions: '100', clicks: '10', costMicros: '200000000000', conversions: 1 } },
        ]);
        if (q.includes('FROM geo_target_constant')) return iter([{ geoTargetConstant: { resourceName: 'geoTargetConstants/20352', canonicalName: 'Binh Duong Province,Vietnam', targetType: 'Province' } }]);
        return iter([]);
      },
      mutate(op) { mutations.push(op); return { isSuccessful: () => true, getErrorMessages: () => [] }; },
      bulkUploads: () => ({ newCsvUpload: () => ({ forOfflineConversions() {}, append() {}, apply() {} }) }),
    },
  };
}
