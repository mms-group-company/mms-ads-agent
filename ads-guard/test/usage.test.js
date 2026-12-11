// Giai đoạn 5: sự kiện dùng app ẩn danh (kế hoạch UX mục 9) + báo cáo 30 ngày cho chủ agency
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { makeUsage, usageReport } = await import('../src/usage.js');
const { permFor } = await import('../src/roles.js');

const DAY = 86_400_000;

test('ghi sự kiện: ẩn danh, bỏ dữ liệu cá nhân, chặn loại lạ, tự xoá sau 90 ngày', () => {
  const db = openDb(':memory:');
  let t = Date.now();
  const u = makeUsage(db, { salt: 'muoi', now: () => t });
  u.record({ id: 7, role: 'ads' }, { k: 'view', p: '/c/khach-a/coach', t: 'part', s: 'abc' });
  u.record({ id: 7, role: 'ads' }, { k: 'act', p: '/leads', a: 'Gọi 0912 345 678 cho lan@vidu.vn' });
  u.record(null, { k: 'list', p: '/coach', n: 12.6 });
  assert.throws(() => u.record(null, { k: 'hack', p: '/' }), /không hợp lệ/);
  assert.throws(() => u.record(null, { k: 'view', p: 'javascript:alert(1)' }), /không hợp lệ/);
  const rows = u.rows(30);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].page, '/coach', 'bỏ tiền tố /c/<khách>');
  assert.equal(rows[0].tab, 'part');
  assert.equal(rows[0].u, rows[1].u, 'cùng người → cùng mã');
  assert.notEqual(rows[0].u, rows[2].u);
  assert.ok(!/7|ads/.test(rows[0].u) && rows[0].u.length === 12, 'mã băm, không lộ id');
  assert.ok(!/0912|lan@/.test(rows[1].action), 'không giữ số điện thoại / email: ' + rows[1].action);
  assert.equal(rows[2].n, 13);
  // 91 ngày sau: lần ghi kế tiếp dọn hết bản ghi cũ
  t += 91 * DAY;
  u.record(null, { k: 'view', p: '/' });
  assert.equal(db.prepare('SELECT COUNT(*) c FROM ui_events').get().c, 1);
});

test('báo cáo: 6 chỉ số mục 9, trang ít người mở, nút bấm nhiều, lỗi', () => {
  const now = Date.now(), ev = (u, kind, page, o = {}) => ({ at: now - 1000, u, s: 's' + u, kind, page, tab: null, action: o.a || null, n: o.n ?? null });
  const rows = [
    ev('a', 'view', '/'), ev('a', 'view', '/coach'), ev('a', 'list', '/coach', { n: 4 }), ev('a', 'act', '/coach', { a: 'Làm ngay' }), ev('a', 'act', '/coach', { a: 'Hoãn 7 ngày' }),
    ev('b', 'view', '/'), ev('b', 'view', '/leads'), ev('b', 'act', '/leads', { a: 'Đánh dấu rác' }), ev('b', 'err', '/leads', { a: 'x is undefined' }),
  ];
  const r = usageReport([
    { name: 'A', rows, created: now - 10 * DAY, firstData: now - 10 * DAY + 12 * 60_000, start: { done: 4, total: 5 } },
    { name: 'B', rows: [], created: now - 8 * DAY, firstData: null, start: { done: 1, total: 5 } },
  ], { days: 30, pages: ['/', '/coach', '/leads', '/zalo'] });
  const m = Object.fromEntries(r.metrics.map((x) => [x.key, x]));
  assert.deepEqual(r.metrics.map((x) => x.key), ['ttf', 'start', 'handled', 'steps', 'unused', 'err']);
  assert.equal(r.users, 2);
  assert.equal(m.ttf.value, 12); assert.equal(m.ttf.ok, true);
  assert.equal(m.start.value, 0.5); assert.equal(m.start.ok, false);
  assert.equal(m.handled.value, 0.5, '2 việc xử lý / 4 việc hiện');
  assert.equal(m.steps.value, 2, 'Tổng quan → trang → bấm = 2 lần');
  assert.deepEqual(r.unused, ['/zalo']);
  assert.equal(m.err.value, 1); assert.equal(m.err.ok, false);
  assert.equal(r.errors[0].error, '/leads · x is undefined');
  assert.ok(r.topActions.some((x) => x.action === '/coach · Làm ngay'));
});

test('quyền: ai đăng nhập cũng ghi được, báo cáo chỉ chủ xem', () => {
  assert.equal(permFor('POST', '/api/ui/ev'), 'login');
  assert.equal(permFor('GET', '/api/status/usage'), 'system', 'chỉ chủ');
});

let server, base;
const login = async (user, password) => (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user, password }) })).headers.get('set-cookie')?.split(';')[0];
const post = (cookie, p, body) => fetch(base + p, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) });
before(async () => {
  server = createServer(openDb(':memory:'), { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server?.close());

test('API: core.js gửi gói sự kiện, chủ agency xem báo cáo, người khác không xem được', async () => {
  const owner = await login('admin', 'matkhau-test-1');
  const A = server.clients.create({ name: 'Khách A', website: 'a.vn' });
  assert.equal((await fetch(base + `/c/${A.slug}/api/ui/ev`, { method: 'POST', body: '{"k":"view","p":"/"}' })).status, 401, 'chưa đăng nhập không ghi được');
  let r = await post(owner, `/c/${A.slug}/api/ui/ev`, { e: [{ k: 'view', p: `/c/${A.slug}/coach`, s: 'x1' }, { k: 'list', p: `/c/${A.slug}/coach`, n: 3, s: 'x1' }, { k: 'act', p: `/c/${A.slug}/coach`, a: 'Làm ngay', s: 'x1' }] });
  assert.equal(r.status, 204);
  assert.equal((await post(owner, `/c/${A.slug}/api/ui/ev`, { k: 'nope', p: '/' })).status, 400);
  r = await (await fetch(base + '/api/status/usage?days=30', { headers: { cookie: owner } })).json();
  assert.equal(r.days, 30);
  assert.equal(r.events, 3);
  assert.equal(r.metrics.find((x) => x.key === 'handled').value, 1 / 3);
  assert.ok(r.unused.includes('/zalo') && !r.unused.includes('/coach'));
  // Nhân viên quản lý (có quyền quản lý khách) vẫn không xem được báo cáo cách dùng
  r = await post(owner, '/api/users', { name: 'QL', username: 'ql.usage', role: 'manager', clients: 'all', password: '12345678' });
  assert.equal(r.status, 200, await r.text());
  const mgr = await login('ql.usage', '12345678');
  assert.ok([403].includes((await fetch(base + '/api/status/usage', { headers: { cookie: mgr } })).status));
  assert.equal((await post(mgr, `/c/${A.slug}/api/ui/ev`, { k: 'view', p: '/leads' })).status, 204, 'nhân viên vẫn ghi được');
});
