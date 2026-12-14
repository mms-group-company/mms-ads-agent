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

test('từ khóa lãng phí theo khoảng ngày (Script bản 6 gửi cụm từ theo ngày)', async () => {
  const st = await get('/api/settings');
  const code = st.adsScript.code;
  assert.match(code, /VERSION = 18/);
  assert.doesNotThrow(() => new Function(code), 'mã Script hợp lệ');
  const key = /var KEY = '([^']+)'/.exec(code)[1];
  const row = (date, term, clicks, cost, conv = 0) => ({ date, term, campaign_id: '1', campaign_name: 'C1', ad_group_id: '9', ad_group_name: 'G', impressions: clicks * 10, clicks, cost, conversions: conv });
  const terms_daily = [row(ago(2), 'học seo miễn phí', 5, 50_000), row(ago(20), 'tuyển dụng nhân viên seo', 6, 60_000), row(ago(20), 'dịch vụ seo', 50, 2_000_000, 8)];
  const r = await fetch(`${base}/api/ads-script/report`, { method: 'POST', body: JSON.stringify({ key, version: 6, rows: [], terms_daily }) }).then((x) => x.json());
  assert.equal(r.ok, true);
  const near = await get(`/api/summary?from=${ago(6)}&to=${ago(0)}`);
  assert.deepEqual(near.wasted.terms.map((t) => t.term), ['học seo miễn phí']);
  assert.equal(near.wasted.period.daily, true);
  const far = await get(`/api/summary?from=${ago(29)}&to=${ago(0)}`);
  assert.deepEqual(far.wasted.terms.map((t) => t.term).sort(), ['học seo miễn phí', 'tuyển dụng nhân viên seo']);
  // bảng tổng 30 ngày được tính lại cho các phần khác
  assert.equal(db.prepare('SELECT COUNT(*) n FROM search_terms').get().n, 3);
  // lần sau chỉ gửi 3 ngày gần nhất → giữ lịch sử ngày cũ
  await fetch(`${base}/api/ads-script/report`, { method: 'POST', body: JSON.stringify({ key, version: 6, rows: [], terms_daily: [row(ago(1), 'seo là gì', 4, 40_000)] }) });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM search_terms_daily').get().n, 4);
});

test('bảng xếp hạng sale & danh sách cuộc gọi theo khoảng ngày', async () => {
  db.prepare("UPDATE leads SET assigned_to = 'Lan'").run();
  const s1 = await get(`/api/cv/sales?from=${ago(1)}&to=${ago(1)}`);
  assert.equal(s1.board.reps.find((r) => r.name === 'Lan').leads, 3);
  const s2 = await get(`/api/cv/sales?from=${ago(25)}&to=${ago(0)}`);
  assert.equal(s2.board.reps.find((r) => r.name === 'Lan').leads, 4);
  const ins = db.prepare("INSERT INTO calls (ext_id, caller, called, started_at, duration, status, source, created_at) VALUES (?, '0912', '028', ?, 30, 'answered', 'ads', ?)");
  ins.run('k1', Date.parse(ago(1) + 'T09:00:00+07:00'), Date.now()); ins.run('k2', Date.parse(ago(10) + 'T09:00:00+07:00'), Date.now());
  const c = await get(`/api/cv/calls?from=${ago(3)}&to=${ago(0)}`);
  assert.equal(c.recent.length, 1);
  assert.equal(c.bySource[0].n, 1);
});
