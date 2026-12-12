// F1.5 Theo dõi tiền Google hoàn lại vì click không hợp lệ: đọc hoá đơn hoặc nhập tay, so với click ảo Ads Guard phát hiện
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { config } = await import('../src/config.js');
const g = await import('../src/google.js');
const { openDb } = await import('../src/db.js');
const { makeRefunds } = await import('../src/refunds.js');
const { savedMoney } = await import('../src/saved.js');
const { createServer } = await import('../src/server.js');
const { uiRun } = await import('./ui.js');

const NOW = Date.parse('2026-12-12T10:00:00+07:00');
function seed(db, now = NOW) {
  const ym = (k) => { const d = new Date(now + 7 * 3600_000); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - k); return d.toISOString().slice(0, 7); };
  const ads = db.prepare('INSERT OR REPLACE INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  // Tháng trước: 1.000 click, 10 triệu → CPC 10k; Google tự lọc 30 click
  for (let d = 1; d <= 10; d++) ads.run(`${ym(1)}-${String(d).padStart(2, '0')}`, '111', 'Niềng răng', 'SEARCH', 'ENABLED', 5000, 100, 1_000_000, 2, 0, 3, 2_000_000);
  const st = db.prepare(`INSERT INTO sessions (id, ip, gclid, started_at, last_seen_at, fraud_score, finalized) VALUES (?,?,?,?,?,?,1)`);
  const t = Date.parse(`${ym(1)}-05T10:00:00+07:00`);
  for (let i = 0; i < 40; i++) st.run(`f${i}`, `10.0.0.${i}`, `G${i}`, t + i * 1000, t + i * 1000, 90); // 40 click ảo
  for (let i = 0; i < 5; i++) st.run(`k${i}`, `20.0.0.${i}`, `K${i}`, t, t, 10); // khách thật
  st.run('o1', '30.0.0.1', null, t, t, 95); // không phải click quảng cáo
  return { last: ym(1), cur: ym(0) };
}

test('nhập tay, kiểm tra dữ liệu, xoá; hoá đơn không ghi trùng; so với tiền click ảo phát hiện', () => {
  const db = openDb(':memory:'); const { last, cur } = seed(db);
  const R = makeRefunds(db);
  assert.throws(() => R.add({ month: '2026-13', amount: 1000 }, '', NOW), /Chọn tháng/);
  assert.throws(() => R.add({ month: '2027-01', amount: 1000 }, '', NOW), /tương lai/);
  assert.throws(() => R.add({ month: last, amount: '0' }, '', NOW), /số tiền/);
  const id = R.add({ month: last, amount: '150.000', note: 'Điều chỉnh' }, 'Thịnh', NOW);
  assert.equal(R.saveApi([{ invoiceId: 'INV1', issued: cur, month: last, amount: 50_000 }], NOW), 1);
  R.saveApi([{ invoiceId: 'INV1', issued: cur, month: last, amount: 50_000 }], NOW); // đọc lại hoá đơn
  const s = R.summary({ now: NOW, threshold: 60 });
  assert.equal(s.months.length, 12);
  const m = s.months.find((x) => x.month === last);
  assert.deepEqual(m, { month: last, refunded: 200_000, fraudClicks: 40, fraudCost: 400_000, googleInvalid: 30, cost: 10_000_000 });
  assert.equal(s.refunded, 200_000); assert.equal(s.rate, 50);
  assert.equal(s.entries.length, 2);
  assert.equal(s.entries.find((x) => x.source === 'manual').by, 'Thịnh');
  const apiRow = s.entries.find((x) => x.source === 'api');
  assert.throws(() => R.remove(apiRow.id), /nhập tay/);
  R.remove(id);
  assert.equal(R.summary({ now: NOW }).refunded, 50_000);
  assert.equal(R.between(`${last}-01`, `${last}-28`), 50_000);
  // Thẻ "Tiền đã giữ lại" hiện thêm số Google đã hoàn
  assert.equal(savedMoney(db, { from: `${last}-01`, to: `${last}-28` }, NOW).info.refunded, 50_000);
  // Đồng bộ hoá đơn tối đa 1 lần/ngày
  assert.equal(R.due(NOW), true); R.markSynced(NOW);
  assert.equal(R.due(NOW + 3600_000), false); assert.equal(R.due(NOW + 86400_000), true);
  assert.ok(R.summary({ now: NOW }).apiAt);
});

test('đọc hoá đơn Google Ads: lấy khoản hoàn theo tháng phát sinh; tài khoản trả bằng thẻ → null', async () => {
  const real = globalThis.fetch, calls = [];
  g._setRetryDelays([0, 0]); g.resetTokenCache();
  Object.assign(config.google, { clientId: 'c', clientSecret: 's', refreshToken: 'r' });
  Object.assign(config.ads, { customerId: '1234567890', loginCustomerId: '', developerToken: 'd', apiVersion: 'v21' });
  const mock = (fn) => { globalThis.fetch = async (url) => {
    url = String(url);
    if (url.includes('oauth2.googleapis.com/token')) return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }));
    calls.push(url); const [st, j] = fn(url);
    return new Response(JSON.stringify(j), { status: st, headers: { 'content-type': 'application/json' } });
  }; };
  try {
    mock((url) => url.includes('searchStream') ? [200, [{ results: [{ billingSetup: { id: '77' } }] }]]
      : url.includes('issueMonth=DECEMBER') ? [200, { invoices: [{ id: 'INV-12', invalidActivitySummaries: [{ originalYear: 2026, originalMonthOfYear: 'NOVEMBER', amountMicros: '-125000000000' }] }] }]
      : url.includes('issueMonth=NOVEMBER') ? [200, { invoices: [{ id: 'INV-11', accountBudgetSummaries: [{ invalidActivityAmountMicros: '-30000000000' }] }] }]
      : [200, { invoices: [] }]);
    const x = await g.fetchInvoiceCredits(3, NOW);
    assert.deepEqual(x, [
      { invoiceId: 'INV-12', issued: '2026-12', month: '2026-11', amount: 125_000 },
      { invoiceId: 'INV-11', issued: '2026-11', month: '2026-11', amount: 30_000 },
    ]);
    assert.ok(calls.some((u) => u.includes('billingSetup=customers%2F1234567890%2FbillingSetups%2F77') && u.includes('issueYear=2026')));
    // Trả bằng thẻ: Google từ chối đọc hoá đơn
    mock((url) => url.includes('searchStream') ? [200, [{ results: [{ billingSetup: { id: '77' } }] }]] : [400, { error: { code: 400, message: 'NOT_INVOICED' } }]);
    assert.equal(await g.fetchInvoiceCredits(3, NOW), null);
    mock(() => [200, [{ results: [] }]]);
    assert.equal(await g.fetchInvoiceCredits(3, NOW), null);
  } finally { globalThis.fetch = real; }
});

let server, base, cookie, M;
before(async () => {
  const db = openDb(':memory:'); M = seed(db, Date.now());
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => server?.close());

test('API: xem, thêm, xoá khoản Google hoàn lại', async () => {
  const H = { cookie, 'content-type': 'application/json' };
  const bad = await fetch(base + '/api/protect/refunds', { method: 'POST', headers: H, body: JSON.stringify({ month: M.last, amount: '' }) });
  assert.equal(bad.status, 400);
  const add = await (await fetch(base + '/api/protect/refunds', { method: 'POST', headers: H, body: JSON.stringify({ month: M.last, amount: '80.000' }) })).json();
  assert.ok(add.id);
  let s = await (await fetch(base + '/api/protect/refunds', { headers: H })).json();
  assert.equal(s.refunded, 80_000); assert.equal(s.rate, 20);
  assert.equal(s.entries[0].by, 'admin');
  await fetch(base + '/api/protect/refunds/delete', { method: 'POST', headers: H, body: JSON.stringify({ id: add.id }) });
  s = await (await fetch(base + '/api/protect/refunds', { headers: H })).json();
  assert.equal(s.refunded, 0);
});

test('[UI] Google đã hoàn lại: bảng theo tháng, nhập tay, xoá', async (t) => {
  await uiRun(t, async (newPage) => {
    const page = await newPage({ viewport: { width: 1280, height: 900 } });
    const [name, value] = cookie.split('=');
    await page.context().addCookies([{ name, value, url: base }]);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(base + '/protect#sBack', { waitUntil: 'networkidle' });
    await page.waitForSelector('#bOut .kpis');
    assert.match(await page.locator('#bOut').innerText(), /400\.000/);
    await page.fill('#bMonth', M.last);
    await page.fill('#bAmount', '120000');
    assert.equal(await page.inputValue('#bAmount'), '120.000');
    await page.click('#bForm button[type=submit]');
    await page.waitForSelector('#bList summary');
    assert.match(await page.locator('#bOut .kpis').innerText(), /120\.000[\s\S]*30%/);
    await page.locator('#bList summary').click();
    await page.locator('#bList [data-del]').first().click();
    await page.locator('.ui-dlg button[data-v="1"]').click();
    await page.waitForFunction(() => !document.querySelector('#bList [data-del]'));
    assert.deepEqual(errs, []);
  });
});
