// Phân quyền agency & nhân viên: vai trò, khách hàng được giao, sale chỉ thấy lead của mình, khoá tài khoản, nhật ký.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { permFor } = await import('../src/roles.js');

let server, base, db, owner, A, B;
const login = async (user, password) => {
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user, password }) });
  const j = await r.json();
  return { status: r.status, cookie: r.headers.get('set-cookie')?.split(';')[0], ...j };
};
const call = (cookie, p, body, method) => fetch(base + p, { method: method || (body === undefined ? 'GET' : 'POST'), redirect: 'manual', headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const code = async (cookie, p, body) => (await call(cookie, p, body)).status;
const json = async (cookie, p, body) => (await call(cookie, p, body)).json();
const mk = (b) => json(owner, '/api/users', { password: 'tam-thoi-123', mustChange: false, ...b });

before(async () => {
  db = openDb(':memory:');
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  owner = (await login('admin', 'matkhau-test-1')).cookie;
  A = server.clients.create({ name: 'Khách A', website: 'a.vn' });
  B = server.clients.create({ name: 'Khách B', website: 'b.vn' });
  const ins = (ws, name, phone, who) => ws.db.prepare('INSERT INTO leads (name, phone, created_at, assigned_to) VALUES (?,?,?,?)').run(name, phone, Date.now(), who);
  ins(A, 'Lan', '0911000001', 'Hoa'); ins(A, 'Minh', '0911000002', 'Tuấn'); ins(A, 'Chưa giao', '0911000003', null);
  ins(B, 'Bảo', '0922000001', 'Hoa');
});
after(() => server.close());

test('mọi đường dẫn /api đều được gán quyền (đường dẫn lạ mặc định chỉ chủ dùng)', () => {
  assert.equal(permFor('GET', '/api/summary'), 'dashboard.view');
  assert.equal(permFor('POST', '/api/rules/3/approve'), 'ads.edit');
  assert.equal(permFor('GET', '/api/leads.csv'), 'leads.export');
  assert.equal(permFor('POST', '/api/telegram/token', 5), 'system');
  assert.equal(permFor('POST', '/api/telegram/test', 5), 'settings');
  assert.equal(permFor('GET', '/api/khong-co'), 'system');
  assert.equal(permFor('POST', '/collect'), 'public');
});

test('chủ tạo nhân viên; kiểm tra dữ liệu nhập', async () => {
  let r = await json(owner, '/api/users', { name: 'X', username: 'Có Dấu', role: 'ads', clients: 'all', password: '12345678' });
  assert.match(r.error, /Tên đăng nhập/);
  r = await json(owner, '/api/users', { name: 'X', username: 'admin', role: 'ads', clients: 'all', password: '12345678' });
  assert.match(r.error, /trùng/);
  r = await json(owner, '/api/users', { name: 'X', username: 'xx1', role: 'owner', clients: 'all', password: '12345678' });
  assert.match(r.error, /vai trò/);
  r = await json(owner, '/api/users', { name: 'X', username: 'xx1', role: 'ads', clients: 'all', password: '123' });
  assert.match(r.error, /8 ký tự/);
  r = await mk({ name: 'Quản lý A', username: 'qly.a', role: 'manager', clients: [A.id] });
  assert.equal(r.user.role, 'manager'); assert.deepEqual(r.user.clients, [A.id]);
  const list = await json(owner, '/api/users');
  assert.ok(list.roles.sale && list.perms['leads.export']);
  assert.ok(!JSON.stringify(list).includes('pass_hash'));
});

test('quản lý: chỉ khách được giao, không đụng phần hệ thống', async () => {
  const c = (await login('qly.a', 'tam-thoi-123')).cookie;
  assert.equal(await code(c, `/c/${A.slug}/api/summary`), 200);
  assert.equal(await code(c, `/c/${B.slug}/api/summary`), 403);
  assert.equal(await code(c, '/api/summary'), 403); // website chính không được giao
  assert.equal(await code(c, `/c/${A.slug}/api/settings`), 200);
  const s = await json(c, `/c/${A.slug}/api/settings`, { clientSecret: 'GOCSPX-doi-ma' });
  assert.match(s.error, /chủ agency/);
  assert.equal(await code(c, `/c/${A.slug}/api/ai/settings`, { apiKey: '' }), 403);
  assert.equal(await code(c, '/api/backup'), 403);
  assert.equal(await code(c, '/api/users'), 403);
  assert.equal(await code(c, '/api/agency'), 403);
  const cl = await json(c, '/api/clients');
  assert.deepEqual(cl.items.map((x) => x.name), ['Khách A']);
  assert.equal(await code(c, `/api/clients/${B.id}`, { report_emails: 'x@y.vn' }), 400);
  // tạo khách mới → tự được giao
  const nw = await json(c, '/api/clients', { name: 'Khách C' });
  assert.equal(await code(c, nw.dashboard + 'api/summary'), 200);
  // trang không được phép → chuyển về trang được phép
  const r = await call(c, '/settings');
  assert.equal(r.status, 302); assert.equal(r.headers.get('location'), '/tasks', 'quản lý có 2 khách → trang đầu là Việc cần làm của mọi khách');
});

test('nhân viên quảng cáo: duyệt / chặn được, không vào Cài đặt, không tải danh sách khách', async () => {
  await mk({ name: 'Ads', username: 'ads1', role: 'ads', clients: 'all' });
  const c = (await login('ads1', 'tam-thoi-123')).cookie;
  assert.equal(await code(c, '/api/rules'), 200);
  assert.equal(await code(c, '/api/rules/check', {}), 200);
  assert.equal(await code(c, `/c/${B.slug}/api/leads`), 200);
  assert.equal(await code(c, '/api/settings'), 403);
  assert.equal(await code(c, '/api/leads.csv'), 403);
  assert.equal(await code(c, '/api/cv/audience.csv?list=won'), 403);
  assert.equal(await code(c, '/clients'), 302); // trang không có quyền → về trang được phép
  assert.equal(await code(c, '/api/clients'), 403);
  const me = await json(c, '/api/me');
  assert.equal(me.pages['/settings'], false); assert.equal(me.pages['/optimize'], true);
  assert.equal(me.clients.length, 4);
});

test('sale: chỉ trang Lead, chỉ lead giao cho mình + lead chưa giao', async () => {
  await mk({ name: 'Hoa', username: 'hoa', role: 'sale', saleName: 'Hoa', clients: [A.id, B.id] });
  const c = (await login('hoa', 'tam-thoi-123')).cookie;
  const l = await json(c, `/c/${A.slug}/api/leads`);
  assert.deepEqual(l.items.map((x) => x.name).sort(), ['Chưa giao', 'Lan']);
  const minh = A.db.prepare("SELECT id FROM leads WHERE name = 'Minh'").get().id;
  const lan = A.db.prepare("SELECT id FROM leads WHERE name = 'Lan'").get().id;
  assert.equal(await code(c, `/c/${A.slug}/api/leads/${minh}`, { status: 'won' }), 403);
  const up = await json(c, `/c/${A.slug}/api/leads/${lan}`, { status: 'won', value: '5.000.000', assigned_to: 'Tuấn' });
  assert.equal(up.status, 'won'); assert.equal(up.assigned_to, 'Hoa', 'sale không tự chia lại lead');
  const added = await json(c, `/c/${A.slug}/api/leads`, { name: 'Khách gọi', phone: '0933000000', source: 'call' });
  assert.equal(added.assigned_to, 'Hoa');
  assert.equal(await code(c, `/c/${A.slug}/api/summary`), 403);
  assert.equal(await code(c, `/c/${A.slug}/api/rules`), 403);
  assert.equal(await code(c, `/c/${A.slug}/api/cv/sales`), 403);
  const r = await call(c, `/c/${A.slug}/`);
  assert.equal(r.status, 302); assert.equal(r.headers.get('location'), `/c/${A.slug}/leads`);
  // vào trang lead: thanh trên cùng có tên + vai trò
  const html = await (await call(c, `/c/${A.slug}/leads`)).text();
  assert.match(html, /id="agMe"/);
});

test('chỉ xem: xem được số liệu, không sửa được gì, không thấy lead', async () => {
  await mk({ name: 'Chủ shop A', username: 'chushop', role: 'viewer', clients: [A.id] });
  const c = (await login('chushop', 'tam-thoi-123')).cookie;
  assert.equal(await code(c, `/c/${A.slug}/api/summary`), 200);
  assert.equal(await code(c, `/c/${A.slug}/api/opt/budget`), 200);
  assert.equal(await code(c, `/c/${A.slug}/api/rules/check`, {}), 403);
  assert.equal(await code(c, `/c/${A.slug}/api/flags/1.2.3.4/approve`, {}), 403);
  assert.equal(await code(c, `/c/${A.slug}/api/leads`), 403);
});

test('bắt đổi mật khẩu lần đầu; khoá tài khoản → đăng xuất ngay; sai 5 lần bị khoá 15 phút', async () => {
  const u = (await json(owner, '/api/users', { name: 'Mới', username: 'moi', role: 'ads', clients: 'all', password: 'tam-thoi-123' })).user;
  let s = await login('moi', 'tam-thoi-123');
  assert.equal(s.mustChange, true);
  assert.equal(await code(s.cookie, '/api/summary'), 403);
  assert.equal((await call(s.cookie, '/')).headers.get('location'), '/team');
  let r = await call(s.cookie, '/api/me/password', { current: 'tam-thoi-123', password: 'tam-thoi-123' });
  assert.equal(r.status, 400);
  r = await call(s.cookie, '/api/me/password', { current: 'tam-thoi-123', password: 'mat-khau-rieng-1' });
  assert.equal(r.status, 200);
  assert.equal(await code(s.cookie, '/api/summary'), 401, 'phiên cũ hết hạn sau khi đổi mật khẩu');
  const fresh = r.headers.get('set-cookie').split(';')[0];
  assert.equal(await code(fresh, '/api/summary'), 200);
  // chủ khoá → đăng xuất
  await json(owner, `/api/users/${u.id}`, { active: false });
  assert.equal(await code(fresh, '/api/summary'), 401);
  assert.equal((await login('moi', 'mat-khau-rieng-1')).status, 401);
  // chủ đặt lại mật khẩu + mở khoá
  await json(owner, `/api/users/${u.id}`, { active: true, password: 'dat-lai-12345', mustChange: false });
  assert.equal((await login('moi', 'dat-lai-12345')).status, 200);
  // đoán mật khẩu
  for (let i = 0; i < 5; i++) await login('hoa', 'sai-mat-khau-' + i);
  s = await login('hoa', 'tam-thoi-123');
  assert.equal(s.status, 429);
});

test('nhật ký thao tác + chỉ chủ xem được', async () => {
  const a = await json(owner, '/api/audit');
  const acts = a.items.map((x) => `${x.user}|${x.action}|${x.client}`);
  assert.ok(acts.some((x) => x.startsWith('Hoa|Cập nhật lead|Khách A')), acts.join('\n'));
  assert.ok(acts.some((x) => x.startsWith('Quản lý A|Thêm khách hàng')));
  assert.ok(acts.some((x) => x.startsWith('Ads|Kiểm tra quy tắc')));
  const c = (await login('ads1', 'tam-thoi-123')).cookie;
  assert.equal(await code(c, '/api/audit'), 403);
  assert.equal(await code(c, '/team'), 200); // trang tài khoản của tôi
  // chưa đăng nhập
  assert.equal(await code('', '/api/me'), 401);
  assert.equal((await call('', '/team')).status, 302);
});

test('chỉ xem: số người gọi / tên khách ở trang Chuyển đổi bị che', async () => {
  A.db.prepare("INSERT INTO calls (ext_id, caller, called, started_at, duration, status, source, created_at) VALUES ('x1','0987654321','0281111111',?,60,'answered','ads',?)").run(Date.now(), Date.now());
  const c = (await login('chushop', 'tam-thoi-123')).cookie;
  const v = await json(c, `/c/${A.slug}/api/cv/calls`);
  assert.ok(!JSON.stringify(v).includes('0987654321'));
  assert.ok(JSON.stringify(await json(owner, `/c/${A.slug}/api/cv/calls`)).includes('0987654321'));
});

test('giao "Website chính" (mã 0) hoạt động đúng', async () => {
  await mk({ name: 'Sale chính', username: 'sale.chinh', role: 'sale', clients: [0] });
  const c = (await login('sale.chinh', 'tam-thoi-123')).cookie;
  assert.equal(await code(c, '/api/leads'), 200);
  assert.equal(await code(c, `/c/${A.slug}/api/leads`), 403);
  const me = await json(c, '/api/me');
  assert.deepEqual(me.clients.map((x) => x.prefix), ['']);
  assert.equal(me.home, '/leads');
  await mk({ name: 'QL chính', username: 'ql.chinh', role: 'manager', clients: [0] });
  const q = (await login('ql.chinh', 'tam-thoi-123')).cookie;
  const cl = await json(q, '/api/clients');
  assert.equal(cl.items.length, 1); assert.equal(cl.items[0].isRoot, true);
  const users = await json(owner, '/api/users');
  assert.equal(users.clients[0].id, 0);
});
