// Ngày bắt đầu ghi nhận khách: chi phí Google Ads trước ngày gắn mã không bị chia cho số khách (chi phí / khách, ROAS),
// kỳ so sánh rơi vào trước ngày đó thì không so số khách. Tình huống thật: Google Ads có 30 ngày, mã theo dõi mới chạy 7 ngày.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { trackingSince, trackedCost } = await import('../src/tracking.js');
const { vnDate } = await import('../src/range.js');
const { totals } = await import('../src/report.js');

const DAY = 86400_000, NOW = Date.now();
const day = (n) => vnDate(NOW - n * DAY);
const startOf = (d) => Date.parse(d + 'T00:00:00+07:00');

test('Chưa có dữ liệu khách → không có ngày bắt đầu, không tính chi phí / khách', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, cost, clicks) VALUES (?, '1', 'A', 1000000, 50)").run(day(3));
  assert.equal(trackingSince(db), null);
  const t = trackedCost(db, day(10), day(0));
  assert.equal(t.cost, 0); assert.equal(t.costAll, 1_000_000); assert.equal(t.partial, true);
});

test('Lead nhập từ tổng đài / CRM (không có t.js) cũng tính là đã bắt đầu ghi nhận', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO leads (phone, source, quality, status, created_at) VALUES ('0911000001', 'call', 'ok', 'new', ?)").run(NOW - 20 * DAY);
  assert.equal(trackingSince(db), day(20));
});

let server, base, cookie, db;
before(async () => {
  db = openDb(':memory:');
  // Google Ads 30 ngày, 1 triệu/ngày; mã theo dõi gắn 6 ngày trước (hôm nay + 6 ngày = 7 ngày có khách)
  const ins = db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, status, impressions, clicks, cost, conversions) VALUES (?, '1', 'Search A', 'SEARCH', 'ENABLED', 1000, 100, 1000000, 10)");
  for (let i = 0; i < 30; i++) ins.run(day(i));
  db.prepare("INSERT INTO sessions (id, ip, started_at) VALUES ('first', '1.1.1.1', ?)").run(startOf(day(6)) + 3600_000);
  const lead = db.prepare("INSERT INTO leads (phone, source, gclid, quality, status, value, created_at, won_at) VALUES (?, 'web', ?, 'ok', ?, ?, ?, ?)");
  for (let i = 0; i < 7; i++) lead.run('091100000' + i, 'g' + i, i === 0 ? 'won' : 'new', i === 0 ? 14_000_000 : 0, NOW - i * 3600_000, i === 0 ? NOW : null);
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  cookie = (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) })).headers.get('set-cookie').split(';')[0];
});
after(() => server.close());

test('30 ngày: chi phí / khách và ROAS chỉ tính 7 ngày từ khi ghi nhận; chi phí quảng cáo vẫn đủ 30 ngày', async () => {
  const t = trackedCost(db, day(29), day(0));
  assert.equal(t.since, day(6)); assert.equal(t.cost, 7_000_000); assert.equal(t.costAll, 30_000_000); assert.equal(t.costBefore, 23_000_000);
  const r = totals(db, { from: day(29), to: day(0), start: startOf(day(29)), end: NOW + 1 });
  assert.equal(r.cost, 30_000_000); assert.equal(r.cpl, 1_000_000); assert.equal(r.roas, 2);
  assert.deepEqual(r.tracking, { since: day(6), costBefore: 23_000_000, from: day(6) });

  const j = await (await fetch(base + '/api/summary?days=30&cmp=prev', { headers: { cookie } })).json();
  assert.equal(j.leadStats.adsCost, 30_000_000, 'chi phí quảng cáo vẫn hiện đủ');
  assert.equal(j.leadStats.costPerLead, 1_000_000, 'không phải 30 triệu / 7 = 4,3 triệu');
  assert.equal(j.tracking.since, day(6));
  assert.equal(j.compare.leadStats, null, 'kỳ trước (trước khi gắn mã) không so số khách');
  assert.match(j.compare.leadsSkipped.reason, /chưa ghi nhận khách/);
  assert.ok(j.compare.kpi, 'vẫn so số Google Ads');
});

test('Kỳ nằm trọn sau ngày ghi nhận → tính như cũ, có so với kỳ trước khi kỳ trước cũng đã ghi nhận', async () => {
  const j = await (await fetch(base + '/api/summary?days=3&cmp=prev', { headers: { cookie } })).json();
  assert.equal(j.leadStats.tracking, null);
  assert.equal(j.leadStats.adsCost, 3_000_000);
  assert.ok(j.compare.leadStats, 'kỳ trước 3 ngày vẫn sau ngày gắn mã → có so');
  assert.equal(j.compare.leadsSkipped, null);
});

test('Trang Khách liên hệ và MCP overview: chi phí / lead không tính phần trước khi gắn mã, có ngày bắt đầu', async () => {
  const st = (await (await fetch(base + '/api/leads?days=30', { headers: { cookie } })).json()).stats;
  assert.equal(st.costPerLead, 1_000_000); assert.equal(st.tracking.since, day(6));
  const key = (await (await fetch(base + '/api/open/enable', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: '{}' })).json()).mcpUrl.split('/').pop();
  const call = await (await fetch(base + '/mcp/' + key, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'overview', arguments: { days: 30 } } }) })).json();
  const o = call.result.structuredContent;
  assert.equal(o.cost, 30_000_000); assert.equal(o.tracking_since, day(6)); assert.equal(o.cost_before_tracking, 23_000_000);
  assert.equal(o.cost_per_lead, 1_000_000);
});
