// F2.2 Giá trị chuyển đổi theo chất lượng khách: điều chỉnh giá trị đã gửi khi lead đổi trạng thái, đơn chốt theo doanh thu / lãi gộp,
// báo cáo giá trị đã gửi → hiện tại
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { config } = await import('../src/config.js');
const g = await import('../src/google.js');
const { openDb } = await import('../src/db.js');
const { readValues, validateValues, wantValue, wonValue, marginOf, valueReport } = await import('../src/values.js');
const { restateQueue } = await import('../src/sync.js');
const { createServer } = await import('../src/server.js');
const { uiRun } = await import('./ui.js');

const DAY = 86400_000;
const vnDate = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const CFG = { ...readValues({ get: () => null }), mode: 'quality' }; // lead tốt 500k, nghi ngờ 100k, gọi 300k

function seed(db, now = Date.now()) {
  const ads = db.prepare('INSERT OR REPLACE INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  ads.run(vnDate(now - DAY), '111', 'Niềng răng', 'SEARCH', 'ENABLED', 1000, 100, 1_000_000, 4, 0, 0, 1e6);
  const conv = (o) => {
    const gc = o.gclid === undefined ? `G${Math.random().toString(36).slice(2)}abcdefghijklmnop` : o.gclid;
    if (gc) db.prepare('INSERT OR REPLACE INTO gclid_map VALUES (?,?,?,?,?,?,?)').run(gc, vnDate(now), '111', 'Niềng răng', 'NQC', 'niềng răng', 'PHRASE');
    const id = Number(db.prepare(`INSERT INTO conversions (name, gclid, created_at, uploaded_to_ads, sent_value, adj_value, retract, handled) VALUES (?,?,?,?,?,?,?,?)`)
      .run(o.name || 'form_submit', gc, o.at ?? now - 2 * DAY, o.up ?? 1, o.sent ?? null, o.adj ?? null, o.retract ?? 0, o.handled ?? null).lastInsertRowid);
    if (o.lead) db.prepare(`INSERT INTO leads (conv_id, name, phone, quality, status, value, created_at) VALUES (?,?,?,?,?,?,?)`).run(id, 'Khách', '', o.lead.q, o.lead.st, o.lead.v ?? 0, now - 2 * DAY);
    return id;
  };
  return {
    upgraded: conv({ sent: 100_000, lead: { q: 'ok', st: 'contacted' } }),      // gửi lúc nghi ngờ, nay sale xác nhận tốt → 500k
    won: conv({ sent: 500_000, lead: { q: 'ok', st: 'won', v: 12_000_000 } }),   // chốt đơn 12tr
    lost: conv({ sent: 500_000, lead: { q: 'ok', st: 'lost' } }),                // không mua → 100k
    same: conv({ sent: 500_000, lead: { q: 'ok', st: 'contacted' } }),           // không đổi
    junk: conv({ sent: 500_000, lead: { q: 'spam', st: 'junk' } }),              // để phần rút lại lo
    callNone: conv({ name: 'click_call', sent: 300_000, handled: 'none' }),      // sale báo không phải khách → 100k
    noGclid: conv({ sent: 100_000, gclid: null, lead: { q: 'ok', st: 'contacted' } }),
    old: conv({ sent: 100_000, at: now - 70 * DAY, lead: { q: 'ok', st: 'contacted' } }),
    legacy: conv({ sent: null, lead: { q: 'ok', st: 'contacted' } }),            // gửi trước khi có cột sent_value
    retracted: conv({ sent: 500_000, retract: 2, lead: { q: 'ok', st: 'contacted' } }),
    done: conv({ sent: 100_000, adj: 500_000, lead: { q: 'ok', st: 'contacted' } }), // đã điều chỉnh rồi
  };
}

test('cài đặt: tự điều chỉnh bật mặc định, giá trị đơn chốt theo doanh thu / lãi gộp', () => {
  assert.equal(CFG.restate, true); assert.equal(CFG.wonBasis, 'revenue');
  const c = validateValues({ wonBasis: 'profit', restate: false }, CFG);
  assert.equal(c.wonBasis, 'profit'); assert.equal(c.restate, false);
  assert.equal(validateValues({ wonBasis: 'xyz' }, CFG).wonBasis, 'revenue');
  assert.equal(wonValue(10_000_000, CFG, 30), 10_000_000);
  assert.equal(wonValue(10_000_000, { wonBasis: 'profit' }, 30), 3_000_000);
  assert.equal(marginOf({ get: () => JSON.stringify({ margin: 25 }) }), 25);
  assert.equal(marginOf({ get: () => null }), 40);
});

test('giá trị nên có theo trạng thái lead; hàng chờ điều chỉnh chỉ lấy dòng đổi giá trị, có gclid, trong 55 ngày', () => {
  const db = openDb(':memory:'); const id = seed(db);
  const row = (x) => db.prepare('SELECT * FROM conversions WHERE id = ?').get(x);
  assert.equal(wantValue(db, row(id.upgraded), CFG), 500_000);
  assert.equal(wantValue(db, row(id.won), CFG), 12_000_000, 'chưa có hành động Chốt đơn riêng → nâng lên doanh thu');
  assert.equal(wantValue(db, row(id.won), CFG, { wonAction: true }), 500_000, 'có hành động Chốt đơn riêng → giữ giá trị lead');
  assert.equal(wantValue(db, row(id.won), { ...CFG, wonBasis: 'profit' }, { margin: 30 }), 3_600_000);
  assert.equal(wantValue(db, row(id.lost), CFG), 100_000);
  assert.equal(wantValue(db, row(id.junk), CFG), null);
  assert.equal(wantValue(db, row(id.callNone), CFG), 100_000);
  assert.equal(wantValue(db, row(id.legacy), CFG), null);
  assert.equal(wantValue(db, row(id.upgraded), { ...CFG, mode: 'off' }), null);

  const q = restateQueue(db, CFG);
  assert.deepEqual(q.map((x) => [x.id, x.value]).sort((a, b) => a[0] - b[0]), [[id.upgraded, 500_000], [id.won, 12_000_000], [id.lost, 100_000], [id.callNone, 100_000]]);
  assert.deepEqual(restateQueue(db, { ...CFG, restate: false }), []);
  // Lỗi lần trước → chờ 1 ngày mới thử lại
  db.prepare("UPDATE conversions SET adj_error = 'x', adj_at = ? WHERE id = ?").run(Date.now(), id.lost);
  assert.ok(!restateQueue(db, CFG).some((x) => x.id === id.lost));
  db.prepare('UPDATE conversions SET adj_at = ? WHERE id = ?').run(Date.now() - 2 * DAY, id.lost);
  assert.ok(restateQueue(db, CFG).some((x) => x.id === id.lost));
});

test('báo cáo giá trị đã gửi → hiện tại theo chiến dịch', () => {
  const db = openDb(':memory:'); const id = seed(db);
  db.prepare('UPDATE conversions SET adj_value = 500000 WHERE id = ?').run(id.upgraded);
  db.prepare('UPDATE conversions SET adj_value = 100000 WHERE id = ?').run(id.lost);
  const r = valueReport(db, { since: Date.now() - 30 * DAY, until: Date.now() + 1 });
  // Trong 30 ngày, có sent_value: upgraded, won, lost, same, junk, callNone, noGclid, retracted, done = 9
  assert.equal(r.conv, 9);
  assert.equal(r.up, 2); assert.equal(r.down, 1); assert.equal(r.retracted, 1);
  assert.equal(r.sent, 100_000 + 500_000 * 5 + 300_000 + 100_000 * 2);
  assert.equal(r.now, r.sent + 400_000 - 400_000 - 500_000 + 400_000);
  const c = r.campaigns.find((x) => x.id === '111');
  assert.equal(c.cost, 1_000_000); assert.ok(c.roasNow > 0);
  assert.ok(r.campaigns.some((x) => x.name === '(chưa rõ chiến dịch)'), 'chuyển đổi không gclid');
});

test('gửi điều chỉnh lên Google Ads: RESTATEMENT kèm giá trị mới', async () => {
  const real = globalThis.fetch; const calls = [];
  g._setRetryDelays([0, 0]); g.resetTokenCache();
  Object.assign(config.google, { clientId: 'c', clientSecret: 's', refreshToken: 'r' });
  Object.assign(config.ads, { customerId: '1234567890', loginCustomerId: '', developerToken: 'd', apiVersion: 'v21', conversionAction: 'customers/1234567890/conversionActions/9' });
  globalThis.fetch = async (url, opts = {}) => {
    if (String(url).includes('oauth2.googleapis.com/token')) return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }));
    calls.push({ url: String(url), body: JSON.parse(opts.body) });
    return new Response(JSON.stringify({ results: [{}] }), { headers: { 'content-type': 'application/json' } });
  };
  try {
    const at = Date.parse('2026-12-01T10:00:00+07:00');
    await g.restateConversions([{ gclid: 'GCLIDabcdefghijklmnop', created_at: at, value: 750000 }]);
    assert.match(calls[0].url, /customers\/1234567890:uploadConversionAdjustments$/);
    const a = calls[0].body.conversionAdjustments[0];
    assert.equal(a.adjustmentType, 'RESTATEMENT');
    assert.deepEqual(a.restatementValue, { adjustedValue: 750000, currencyCode: 'VND' });
    assert.deepEqual(a.gclidDateTimePair, { gclid: 'GCLIDabcdefghijklmnop', conversionDateTime: '2026-12-01 10:00:00+07:00' });
    assert.equal(a.conversionAction, 'customers/1234567890/conversionActions/9');
  } finally { globalThis.fetch = real; }
});

let server, base, cookie;
before(async () => {
  const db = openDb(':memory:'); const id = seed(db);
  db.prepare('UPDATE conversions SET adj_value = 500000 WHERE id = ?').run(id.upgraded);
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => server?.close());

test('[route] API giá trị chuyển đổi: lưu cách tính đơn chốt, trả báo cáo', async () => {
  const H = { cookie, 'content-type': 'application/json' };
  const s = await (await fetch(base + '/api/cv/values', { method: 'POST', headers: H, body: JSON.stringify({ mode: 'quality', wonBasis: 'profit', restate: true }) })).json();
  assert.equal(s.config.wonBasis, 'profit');
  const d = await (await fetch(base + '/api/cv/values', { headers: H })).json();
  assert.equal(d.config.wonBasis, 'profit'); assert.equal(d.margin, 40);
  assert.equal(d.report.conv, 9); assert.equal(d.report.up, 2);
});

test('[UI] Giá trị chuyển đổi: lựa chọn điều chỉnh, báo cáo trước / sau', async (t) => {
  await uiRun(t, async (newPage) => {
    const page = await newPage({ viewport: { width: 1280, height: 900 } });
    const [name, value] = cookie.split('=');
    await page.context().addCookies([{ name, value, url: base }]);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(base + '/convert#gia-tri', { waitUntil: 'networkidle' });
    await page.waitForSelector('#vReport .kpis');
    assert.equal(await page.isChecked('#vRestate'), true);
    const txt = await page.locator('#vReport').innerText();
    assert.match(txt, /Giá trị đã gửi/); assert.match(txt, /Niềng răng/);
    assert.match(await page.locator('#vWonNote').innerText(), /Chốt đơn/);
    await page.selectOption('#vWonBasis', 'profit');
    await page.click('#saveValues');
    await page.waitForFunction(() => document.querySelector('#toast')?.textContent.includes('Đã lưu'));
    assert.deepEqual(errs, []);
  });
});
