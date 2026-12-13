// F3.4 Audit chuyên sâu: checklist chuyên gia (tự chấm + chuyên viên), điểm từng nhóm, kế hoạch việc cần làm,
// audit từ khách hàng đã kết nối, trang báo cáo A4 có logo / chân trang agency
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { analyze } = await import('../src/audit.js');
const { scoreChecks, actionPlan, CHECKS, AREAS, cleanAnswers } = await import('../src/auditcheck.js');
const { makePmax } = await import('../src/pmax.js');
const { createServer } = await import('../src/server.js');
const { uiRun } = await import('./ui.js');

const vn = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const DATA = {
  campaigns: [{ campaign: 'Niềng răng', cost: 20_000_000, clicks: 4000, impr: 80_000, conv: 40, lost_budget: 0.05, lost_rank: 0.2 },
    { campaign: 'Implant', cost: 10_000_000, clicks: 1000, impr: 30_000, conv: 2, lost_budget: 0.1, lost_rank: 0.6 }],
  keywords: [{ keyword: 'niềng răng', match: 'broad', qs: 3, cost: 8_000_000, clicks: 900, conv: 0 }, { keyword: 'niềng răng giá', match: 'exact', qs: 7, cost: 6_000_000, clicks: 800, conv: 20 },
    { keyword: 'implant', match: 'phrase', qs: 6, cost: 2_000_000, clicks: 200, conv: 2 }],
  terms: [{ term: 'niềng răng miễn phí', cost: 3_000_000, clicks: 300, conv: 0 }, { term: 'niềng răng giá', cost: 5_000_000, clicks: 600, conv: 20 }],
};

test('checklist: số liệu tự chấm ghi đè câu trả lời, điểm nhóm, điểm tổng = trung bình số liệu & checklist, kế hoạch theo tuần', () => {
  assert.equal(CHECKS.length, 26); assert.equal(AREAS.length, 7);
  assert.deepEqual(cleanAnswers({ location: 'fail', x: 'pass', ctr: 'bad' }), { location: 'fail' });
  // chưa trả lời gì: chỉ có điểm tự kiểm (< 6 điểm số liệu thì chưa tính checklist? ở đây số liệu đủ nhiều)
  const R0 = analyze(DATA, { days: 30 });
  const st = (R, k) => R.checks.items.find((i) => i.key === k);
  assert.equal(st(R0, 'conv_tracking').status, 'pass'); assert.equal(st(R0, 'neg_terms').status, 'fail'); assert.equal(st(R0, 'qs').status, 'fail');
  assert.equal(st(R0, 'rank_lost').status, 'fail'); assert.equal(st(R0, 'location').status, 'unknown');
  // chuyên viên nói "Đạt" cho cụm từ lãng phí nhưng số liệu cho thấy chưa đạt → số liệu thắng
  const R = analyze(DATA, { days: 30, answers: { neg_terms: 'pass', location: 'fail', networks: 'fail', auto_tagging: 'pass', conv_primary: 'pass', ip_block: 'fail', pmax_brand: 'na', pmax_assets: 'na', pmax_terms: 'na' } });
  assert.equal(st(R, 'neg_terms').status, 'fail'); assert.equal(st(R, 'neg_terms').auto, true);
  assert.equal(st(R, 'location').status, 'fail'); assert.equal(st(R, 'location').auto, false);
  assert.equal(st(R, 'pmax_brand').status, 'na');
  assert.ok(R.checks.score != null); assert.equal(R.score, Math.max(10, Math.round((R.dataScore + R.checks.score) / 2)));
  const t = R.checks.areas.find((a) => a.key === 'targeting'); assert.equal(t.score, 0); assert.equal(t.answered, 2);
  assert.equal(R.checks.areas.find((a) => a.key === 'pmax').total, 0, 'không chạy PMax → không tính nhóm PMax');
  // kế hoạch: mức 3 (vị trí, mạng, cụm từ) lên tuần 1; có tiền ảnh hưởng cho cụm từ lãng phí
  assert.equal(R.plan[0].when, 'Tuần 1'); assert.ok(R.plan.slice(0, 3).every((x) => x.weight === 3));
  assert.ok(R.plan.find((x) => x.key === 'neg_terms').monthly > 0);
  assert.ok(R.plan.some((x) => x.when === 'Tuần 2'));
});

test('ít câu trả lời (< 6 điểm) → điểm checklist chưa tính vào điểm tổng', () => {
  const C = scoreChecks({ answers: { location: 'pass' }, auto: { ctr: { status: 'pass', auto: true } } });
  assert.equal(C.answered, 2); assert.equal(C.score, null);
  assert.deepEqual(actionPlan(C, []), []);
});

let server, base, cookie, sdb;
before(async () => {
  const db = sdb = openDb(':memory:');
  const now = Date.now();
  for (let i = 1; i <= 10; i++) {
    const d = vn(now - i * 86_400_000);
    db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, status, impressions, clicks, cost, conversions, conv_value, invalid_clicks, budget) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)").run(d, '1', 'Niềng răng', 'SEARCH', 'ENABLED', 5000, 250, 2_000_000, 4, 0, 0, 2_000_000);
    db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, status, impressions, clicks, cost, conversions, conv_value, invalid_clicks, budget) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)").run(d, '10', 'PMax Niềng răng', 'PERFORMANCE_MAX', 'ENABLED', 8000, 100, 1_000_000, 0.2, 0, 0, 1_000_000);
    db.prepare('INSERT INTO ads_is_daily (date, campaign_id, impressions, search_is, rank_lost, budget_lost) VALUES (?,?,?,?,?,?)').run(d, '1', 5000, 0.4, 0.55, 0.05);
    db.prepare('INSERT INTO search_terms_daily (date, term, campaign_id, campaign_name, ad_group_id, ad_group_name, impressions, clicks, cost, conversions) VALUES (?,?,?,?,?,?,?,?,?,?)').run(d, 'niềng răng miễn phí', '1', 'Niềng răng', '11', 'N', 300, 30, 400_000, 0);
  }
  // PMax: ăn thương hiệu
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('kpi', ?, 0)").run(JSON.stringify({ brand: ['binh minh'] }));
  const settings = { get: (k) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value ?? null,
    set: (o) => { for (const [k, v] of Object.entries(o)) db.prepare('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?,?,0)').run(k, String(v)); } };
  const M = (o) => ({ impressions: 100, clicks: 0, cost: 0, conversions: 0, value: 0, ...o });
  await makePmax({ db, settings, api: {
    fetchPmaxChannels: async () => [{ campaign_id: '10', campaign_name: 'PMax Niềng răng', network: 'SEARCH', ...M({ clicks: 100, cost: 10_000_000, conversions: 2 }) }],
    fetchPmaxSearchTerms: async () => [{ campaign_id: '10', campaign_name: 'PMax Niềng răng', term: 'nha khoa binh minh', ...M({ clicks: 40, conversions: 2 }), hasCost: false }],
    fetchPmaxAssetGroups: async () => [], fetchAiMax: async () => ({ campaigns: [], terms: [] }) } }).sync();
  db.prepare("INSERT INTO ads_ip_blocks (campaign_id, ip) VALUES ('1', '1.2.3.4')").run();
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => server?.close());

test('[route] audit từ khách đã kết nối: lấy số liệu + tự kiểm PMax / chặn IP; trang báo cáo có checklist, kế hoạch, chân trang A4', async () => {
  const H = { cookie, 'content-type': 'application/json' };
  const L = await (await fetch(base + '/api/audits', { headers: H })).json();
  assert.ok(L.clients.length >= 1); assert.equal(L.checks.length, 26); assert.equal(L.areas.length, 7);
  const r = await fetch(base + '/api/audits', { method: 'POST', headers: H, body: JSON.stringify({ source: 'client', clientId: L.clients[0].id, name: 'Nha khoa Bình Minh', days: 30, answers: { location: 'fail', networks: 'pass' } }) });
  const { audit: a } = await r.json();
  assert.equal(r.status, 200, JSON.stringify(a));
  assert.equal(a.result.source, 'client'); assert.equal(a.result.totals.campaigns, 2);
  const st = (k) => a.result.checks.items.find((i) => i.key === k);
  assert.equal(st('pmax_brand').status, 'fail'); assert.equal(st('pmax_brand').src, 'client');
  assert.equal(st('ip_block').status, 'pass'); assert.equal(st('rank_lost').status, 'fail'); assert.equal(st('neg_terms').status, 'fail');
  assert.equal(st('location').status, 'fail');
  const html = await (await fetch(base + a.link)).text();
  assert.match(html, /Checklist chuyên gia/); assert.match(html, /Kế hoạch việc cần làm/); assert.match(html, /Điểm theo từng nhóm/);
  assert.match(html, /@page\{size:A4/); assert.match(html, /class="pfoot"/); assert.match(html, /dữ liệu tài khoản Google Ads đã kết nối/);
  // khách chưa có số liệu → báo rõ
  const bad = await fetch(base + '/api/audits', { method: 'POST', headers: H, body: JSON.stringify({ source: 'client', clientId: 'khong-co', name: 'X' }) });
  assert.equal(bad.status, 400); assert.match((await bad.json()).error, /khách hàng đã kết nối/);
});

test('[UI] Audit: chọn khách đã kết nối, trả lời checklist, tạo báo cáo → trang báo cáo in A4', async (t) => {
  await uiRun(t, async (newPage) => {
    const page = await newPage({ viewport: { width: 1280, height: 900 } });
    const [name, value] = cookie.split('=');
    await page.context().addCookies([{ name, value, url: base }]);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(base + '/audits', { waitUntil: 'networkidle' });
    await page.locator('input[name="aSrc"][value="client"]').check();
    assert.equal(await page.locator('#filesBox').isHidden(), true);
    await page.locator('#ckl summary').click();
    await page.locator('[data-ck="location"]').selectOption('fail');
    await page.locator('[data-ck="schedule"]').selectOption('pass');
    assert.match(await page.locator('#cklN').innerText(), /2\/26/);
    await page.fill('#aName', 'Nha khoa UI');
    const [popup] = await Promise.all([page.waitForEvent('popup'), page.locator('#aGo').click()]);
    await popup.waitForLoadState();
    const txt = await popup.locator('body').innerText();
    assert.match(txt, /Nha khoa UI/); assert.match(txt, /Checklist chuyên gia/); assert.match(txt, /Lịch chạy theo giờ/);
    await popup.emulateMedia({ media: 'print' });
    assert.equal(await popup.locator('.noprint').first().isHidden(), true);
    assert.equal(await popup.locator('.pfoot').isVisible(), true);
    assert.deepEqual(errs, []);
  });
});
