// Kiểm tra hệ thống (50) + các bước nhận khách mới (51)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');

let server, base, db;
before(async () => {
  db = openDb(':memory:');
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
const post = (p, body, cookie) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body || {}) })
  .then(async (r) => ({ ...(await r.clone().json().catch(() => ({}))), code: r.status, cookie: r.headers.get('set-cookie')?.split(';')[0] }));
const getJ = (p, cookie) => fetch(base + p, { headers: { cookie }, redirect: 'manual' }).then(async (r) => ({ ...(await r.json().catch(() => ({}))), code: r.status }));

test('thêm khách → sang các bước nhận khách, kiểm tra từng mục, phân quyền', async () => {
  const owner = (await post('/api/auth/login', { user: 'admin', password: 'matkhau-test-1' })).cookie;
  const c = await post('/api/clients', { name: 'Spa Hoa Mai' }, owner);
  assert.ok(c.ok && c.id);
  assert.equal(c.onboard, `/status?c=${c.id}&new=1`);

  // Trang HTML
  const page = await fetch(base + '/status', { headers: { cookie: owner } });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Kiểm tra hệ thống/);

  let d = await getJ(`/api/status?c=${c.id}`, owner);
  assert.equal(d.code, 200);
  const cl = d.clients[0], by = Object.fromEntries(cl.items.map((x) => [x.key, x]));
  assert.equal(by.tracking.status, 'todo');
  assert.equal(by.ads.status, 'todo');
  assert.equal(by.telegram.status, 'todo');
  assert.equal(by.report.status, 'todo');
  assert.equal(by.industry.status, 'todo');
  assert.ok(by.tracking.fix.href.startsWith('/c/spa-hoa-mai/settings'));
  assert.equal(cl.progress.done, 0);
  assert.ok(d.industries['tham-my']);
  assert.ok(d.people.some((p) => p.id === 0));

  // Nhập thông tin + có lượt truy cập → các mục chuyển "ok"
  assert.equal((await post(`/api/clients/${c.id}`, { website: 'spahoamai.vn', report_emails: 'gd@spahoamai.vn', industry: 'tham-my' }, owner)).code, 200);
  const e = server.clients.all().find((x) => x.row.id === c.id);
  e.ws.db.prepare("INSERT INTO sessions (id, started_at, last_seen_at, ip) VALUES ('s1', ?, ?, '1.2.3.4')").run(Date.now() - 60_000, Date.now() - 60_000);
  // Người phụ trách (chỉ chủ)
  assert.equal((await post(`/api/status/${c.id}/owner`, { user: 0 }, owner)).code, 200);
  d = await getJ(`/api/status?c=${c.id}`, owner);
  const b2 = Object.fromEntries(d.clients[0].items.map((x) => [x.key, x]));
  assert.equal(b2.industry.status, 'ok');
  assert.equal(b2.report.status, 'ok');
  assert.equal(b2.tracking.status, 'ok');
  assert.equal(b2.owner.status, 'ok');
  assert.ok(d.clients[0].progress.done >= 3);

  // Lỗi gửi báo cáo gần đây → đỏ
  db.prepare("INSERT INTO sync_log (source, ok, message, at) VALUES (?, 0, 'SMTP từ chối', ?)").run(`report_${c.id}`, Date.now());
  d = await getJ('/api/status', owner);
  const mine = d.clients.find((x) => x.id === c.id);
  assert.equal(mine.items.find((x) => x.key === 'report').status, 'bad');
  assert.equal(mine.level, 'bad');
  assert.ok(d.summary.bad >= 1);
  assert.ok(d.agency.some((x) => x.key === 'smtp' && x.status === 'todo'));

  // Telegram thử khi chưa kết nối → báo lỗi rõ
  const tg = await post(`/api/status/${c.id}/tg-test`, {}, owner);
  assert.equal(tg.code, 400);
  assert.match(tg.error, /chưa kết nối Telegram/);

  // Nhân viên quảng cáo (không có quyền quản lý khách) bị chặn; quản lý thấy khách được giao, không thấy mục agency
  const e2 = (await post('/api/clients', { name: 'Nha khoa Khác' }, owner));
  await post('/api/users', { name: 'Lan', username: 'lan', role: 'ads', clients: [e.ws.id], password: 'matkhau-lan-1', mustChange: false }, owner);
  await post('/api/users', { name: 'Hùng', username: 'hung', role: 'manager', clients: [e.ws.id], password: 'matkhau-hung-1', mustChange: false }, owner);
  const lan = (await post('/api/auth/login', { user: 'lan', password: 'matkhau-lan-1' })).cookie;
  assert.equal((await getJ('/api/status', lan)).code, 403);
  const hung = (await post('/api/auth/login', { user: 'hung', password: 'matkhau-hung-1' })).cookie;
  d = await getJ('/api/status', hung);
  assert.equal(d.code, 200);
  assert.deepEqual(d.clients.map((x) => x.id), [c.id]);
  assert.equal(d.agency.length, 0);
  assert.equal((await getJ(`/api/status?c=${e2.id}`, hung)).code, 404);
  assert.equal((await post(`/api/status/${c.id}/owner`, { user: '' }, hung)).code, 400);
});
