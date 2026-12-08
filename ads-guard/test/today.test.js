// Việc cần làm hôm nay: gom việc từ dữ liệu sẵn có, việc gấp lên đầu, ai chỉ thấy việc mình có quyền làm
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { makeToday } = await import('../src/today.js');

const HOUR = 3_600_000;
let server, base, owner, A;
const login = async (user, password) => (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user, password }) })).headers.get('set-cookie').split(';')[0];
const get = async (cookie, p) => (await fetch(base + p, { headers: { cookie } })).json();

before(async () => {
  server = createServer(openDb(':memory:'), { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  owner = await login('admin', 'matkhau-test-1');
  A = server.clients.create({ name: 'Khách A', website: 'a.vn' });
  const now = Date.now(), db = A.db;
  db.prepare("INSERT INTO leads (name, phone, created_at, status, quality) VALUES ('Lan', '0911000001', ?, 'new', 'ok')").run(now - 3 * HOUR);
  db.prepare("INSERT INTO leads (name, phone, created_at, status, quality) VALUES ('Rác', '0900000000', ?, 'new', 'spam')").run(now - HOUR);
  db.prepare("INSERT INTO rule_actions (rule, kind, campaign_name, reason, dedupe, status, created_at) VALUES ('x', 'pause', 'C1', 'r', 'd1', 'pending', ?)").run(now);
  db.prepare("INSERT INTO ip_flags (ip, score, status) VALUES ('1.2.3.4', 90, 'pending')").run();
  db.prepare("INSERT INTO sync_log (source, ok, message, at) VALUES ('ga4', 1, 'ok', ?), ('ga4', 0, 'Hết hạn đăng nhập', ?)").run(now - 2 * HOUR, now - HOUR);
  db.prepare("INSERT INTO sync_log (source, ok, message, at) VALUES ('search_console', 0, 'lỗi cũ', ?), ('search_console', 1, 'ok', ?)").run(now - 2 * HOUR, now - HOUR);
});
after(() => server.close());

test('gom việc: khách chưa gọi (bỏ lead rác), đề xuất chờ duyệt, IP chờ duyệt, đồng bộ lỗi; việc gấp lên đầu', () => {
  const items = makeToday({ db: A.db }).list();
  const by = Object.fromEntries(items.map((x) => [x.key, x]));
  assert.equal(by.fresh_leads.n, 1);
  assert.equal(by.fresh_leads.level, 'critical', 'khách chờ hơn 2 giờ là gấp');
  assert.equal(by.rules.n, 1);
  assert.equal(by.ip_flags.n, 1);
  assert.match(by.sync.title, /Google Analytics 4/);
  assert.doesNotMatch(by.sync.title, /Search Console/, 'lỗi cũ đã được lần chạy sau sửa → không báo');
  assert.equal(items[0].level, 'critical');
  const order = { critical: 0, warning: 1, info: 2 };
  for (let i = 1; i < items.length; i++) assert.ok(order[items[i - 1].level] <= order[items[i].level]);
  for (const x of items) { assert.ok(x.href.startsWith('/')); assert.ok(x.cta && x.title && x.perm); }
});

test('không có dữ liệu → danh sách trống, không lỗi', () => {
  assert.deepEqual(makeToday({ db: openDb(':memory:') }).list(), []);
});

test('/api/today lọc theo quyền: sale chỉ thấy khách chưa gọi', async () => {
  const all = await get(owner, `/c/${A.slug}/api/today`);
  assert.ok(all.items.some((x) => x.key === 'rules'));
  await fetch(base + '/api/users', { method: 'POST', headers: { cookie: owner, 'content-type': 'application/json' }, body: JSON.stringify({ username: 'hoa', name: 'Hoa', role: 'sale', clients: [A.id], password: 'tam-thoi-123', mustChange: false }) });
  const sale = await login('hoa', 'tam-thoi-123');
  const mine = await get(sale, `/c/${A.slug}/api/today`);
  assert.deepEqual(mine.items.map((x) => x.key), ['fresh_leads']);
});

test('/api/summary có số liệu theo ngày cho đường xu hướng', async () => {
  const s = await get(owner, `/c/${A.slug}/api/summary?days=7`);
  assert.ok(Array.isArray(s.trend) && s.trend.length >= 7);
  assert.equal(s.trend.reduce((a, d) => a + d.leads, 0), 1, 'chỉ đếm lead hợp lệ');
});
