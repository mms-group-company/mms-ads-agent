// Khoảng thời gian báo cáo kiểu Google Ads: từ ngày – đến ngày, so sánh kỳ trước / cùng kỳ năm trước.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { makeRange, rangeFromQuery, compareRange, vnDate } = await import('../src/range.js');

const DAY = 86400_000;
let server, base, db, cookie;
const get = (p) => fetch(base + p, { headers: { cookie } }).then((r) => r.json());
const ago = (n) => vnDate(Date.now() - n * DAY);

before(async () => {
  db = openDb(':memory:');
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
  // mỗi ngày 100.000 ₫, 1 chuyển đổi; 40 ngày gần nhất
  for (let d = 0; d < 40; d++) db.prepare('INSERT OR REPLACE INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(ago(d), '1', 'C1', 'SEARCH', 'ENABLED', 1000, 10, 100_000 * (d < 7 ? 2 : 1), 1, 0, 0, 500_000);
  // lead: 3 hôm qua, 1 cách đây 20 ngày
  const ins = db.prepare("INSERT INTO leads (name, phone, source, quality, status, created_at) VALUES ('A', ?, 'web', 'ok', 'new', ?)");
  for (let i = 0; i < 3; i++) ins.run('091000000' + i, Date.parse(ago(1) + 'T10:00:00+07:00'));
  ins.run('0919999999', Date.parse(ago(20) + 'T10:00:00+07:00'));
});
after(() => server.close());

test('khoảng ngày theo giờ Việt Nam, so sánh kỳ trước & năm trước', () => {
  const r = makeRange('2026-11-01', '2026-11-30');
  assert.equal(r.days, 30);
  assert.equal(r.since, Date.parse('2026-10-31T17:00:00Z'));
  assert.equal(r.until, Date.parse('2026-11-30T17:00:00Z') - 1);
  assert.deepEqual(makeRange('2026-11-30', '2026-11-01').from, '2026-11-01', 'đảo ngược tự sửa');
  const p = compareRange(r, 'prev');
  assert.equal(p.from, '2026-10-02'); assert.equal(p.to, '2026-10-31'); assert.equal(p.days, 30);
  const y = compareRange(makeRange('2028-02-29', '2028-02-29'), 'year');
  assert.equal(y.from, '2027-02-28');
  assert.equal(compareRange(r, ''), null);
  // ngày sai → dùng kiểu cũ ?days=
  const bad = rangeFromQuery(new URLSearchParams('from=2026-02-30&to=2026-03-01&days=7'));
  assert.equal(bad.days, 7);
  // tối đa ~3 năm
  assert.equal(rangeFromQuery(new URLSearchParams('from=2010-01-01&to=2026-01-01')).days, 1100);
});

test('dashboard: lọc theo từ ngày – đến ngày, kèm số liệu kỳ so sánh', async () => {
  const y = await get(`/api/summary?from=${ago(1)}&to=${ago(1)}`);
  assert.equal(y.kpi.cost, 200_000);
  assert.equal(y.leadStats.total, 3);
  assert.deepEqual(y.range, { from: ago(1), to: ago(1), days: 1 });
  const w = await get(`/api/summary?from=${ago(14)}&to=${ago(8)}&cmp=prev`);
  assert.equal(w.kpi.cost, 700_000);
  assert.equal(w.adsDaily.length, 7);
  assert.equal(w.compare.range.to, ago(15));
  assert.equal(w.compare.kpi.cost, 700_000);
  const m = await get(`/api/summary?from=${ago(29)}&to=${ago(0)}&cmp=prev`);
  assert.equal(m.leadStats.total, 4);
  assert.equal(m.compare.range.days, 30);
  assert.equal(m.compare.kpi.cost, 1_000_000, 'chỉ có 10 ngày dữ liệu ở kỳ trước');
  // kiểu cũ vẫn chạy
  assert.equal((await get('/api/summary?days=7')).range.days, 7);
});

test('lead & chuyển đổi: lọc đúng khoảng ngày', async () => {
  const l = await get(`/api/leads?from=${ago(25)}&to=${ago(15)}`);
  assert.equal(l.items.length, 1);
  assert.equal(l.stats.total, 1);
  const csv = await fetch(`${base}/api/leads.csv?from=${ago(2)}&to=${ago(0)}`, { headers: { cookie } }).then((r) => r.text());
  assert.equal(csv.trim().split('\n').length, 4, 'tiêu đề + 3 lead');
  const f = await get(`/api/cv/funnel?from=${ago(3)}&to=${ago(0)}`);
  assert.equal(f.funnel.days, 4);
  assert.equal((await fetch(base + '/range.js')).status, 200);
});
