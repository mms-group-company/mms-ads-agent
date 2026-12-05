// Giao việc (46): tự tạo việc từ AI / bất thường / lỗi quảng cáo, giao người, phân quyền, năng suất, nhắc Telegram.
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
const getJ = (p, cookie) => fetch(base + p, { headers: { cookie } }).then(async (r) => ({ ...(await r.json().catch(() => ({}))), code: r.status }));

test('tự tạo việc, giao người, nhân viên chỉ thấy việc của mình, năng suất', async () => {
  const owner = (await post('/api/auth/login', { user: 'admin', password: 'matkhau-test-1' })).cookie;
  const c1 = await post('/api/clients', { name: 'Nha khoa Sao Mai' }, owner);
  await post('/api/clients', { name: 'Nội thất Hòa Bình' }, owner);
  const e1 = server.clients.bySlug('nha-khoa-sao-mai'), e2 = server.clients.bySlug('noi-that-hoa-binh');
  assert.ok(c1.ok && e1 && e2);
  const ads = (await post('/api/users', { name: 'Lan', username: 'lan', role: 'ads', clients: [e1.id], password: 'matkhau-lan-1', mustChange: false, tg: '@lan_ads' }, owner)).user;
  const mgr = (await post('/api/users', { name: 'Hùng', username: 'hung', role: 'manager', clients: 'all', password: 'matkhau-hung-1', mustChange: false }, owner)).user;

  // Dữ liệu của khách 1: đề xuất AI, bất thường cao, quảng cáo bị từ chối
  const now = Date.now();
  e1.db.prepare("INSERT INTO ai_reports (created_at, period, actions) VALUES (?, '7d', ?)").run(now, JSON.stringify([
    { title: 'Tắt từ khóa "nha khoa giá rẻ"', priority: 'cao', why: 'Tốn 2 triệu không ra lead', how: 'Tạm dừng từ khóa', campaign: 'Niềng răng' },
    { title: 'Tăng ngân sách Implant', priority: 'thấp', why: 'CPL thấp' }]));
  e1.db.prepare("INSERT INTO anomalies (date, campaign_id, metric, campaign_name, severity, text, created_at) VALUES (?, '1', 'cost', 'Niềng răng', 'high', 'Chi phí tăng 180%', ?)")
    .run(new Date(now + 7 * 3600e3).toISOString().slice(0, 10), now);
  e1.db.prepare("INSERT INTO ads_ad_issues (ad_id, ad_group_id, ad_group_name, campaign_id, campaign_name, type, approval, topics, first_seen) VALUES ('99','5','Implant','1','Niềng răng','RSA','DISAPPROVED','[\"Thuốc\"]',?)").run(now);

  // Chủ đặt người phụ trách mặc định của khách 1 = Lan
  let r = await post('/api/tasks/config', { assign: { [e1.id]: ads.id } }, owner);
  assert.equal(r.code, 200);
  assert.equal(r.config.assign[e1.id], ads.id);
  // Không giao được Lan cho khách 2 (Lan không làm khách 2)
  r = await post('/api/tasks/config', { assign: { [e2.id]: ads.id } }, owner);
  assert.equal(r.code, 400);
  // Quản lý không sửa được cài đặt
  const mc = (await post('/api/auth/login', { user: 'hung', password: 'matkhau-hung-1' })).cookie;
  assert.equal((await post('/api/tasks/config', { auto: { ai: false } }, mc)).code, 400);

  const T = server.tasks;
  assert.equal(T.collect(), 0, 'đã tự tạo lúc lưu cài đặt — chạy lại không tạo trùng');
  let all = await getJ('/api/tasks?scope=all', owner);
  assert.equal(all.items.length, 4); // 2 AI + 1 bất thường + 1 quảng cáo bị từ chối
  assert.ok(all.items.every((t) => t.assignee === ads.id && t.assigneeName === 'Lan'));
  assert.ok(all.items.find((t) => t.source === 'anomaly').title.includes('Niềng răng'));

  // Nhắc Telegram: chưa kết nối Telegram → không gửi nhưng không lỗi
  await T.notify(now);

  // Lan đăng nhập: chỉ thấy việc của mình, không có năng suất / cài đặt
  const lc = (await post('/api/auth/login', { user: 'lan', password: 'matkhau-lan-1' })).cookie;
  let mine = await getJ('/api/tasks?scope=all', lc);
  assert.equal(mine.canManage, false);
  assert.equal(mine.stats, null); assert.equal(mine.config, null);
  assert.equal(mine.items.length, 4);
  const me = await getJ('/api/me', lc);
  assert.equal(me.tasksOpen, 4);
  // Lan tạo việc cho người khác → vẫn thành việc của chính Lan; khách 2 không được
  r = await post('/api/tasks', { ws_id: e1.id, title: 'Gọi lại khách hỏi giá', assignee: mgr.id }, lc);
  assert.equal(r.task.assignee, ads.id);
  assert.equal((await post('/api/tasks', { ws_id: e2.id, title: 'x' }, lc)).code, 400);
  // Lan xong 1 việc, không huỷ / xoá được
  const ai1 = mine.items.find((t) => t.source === 'ai' && t.priority === 'cao');
  assert.match(ai1.detail, /Cách làm: Tạm dừng/);
  r = await post(`/api/tasks/${ai1.id}`, { status: 'doing' }, lc); assert.equal(r.task.status, 'doing');
  r = await post(`/api/tasks/${ai1.id}`, { status: 'done', note: 'Đã tạm dừng' }, lc);
  assert.equal(r.task.status, 'done'); assert.equal(r.task.done_by, 'Lan');
  assert.equal((await post(`/api/tasks/${ai1.id}`, { status: 'cancelled' }, lc)).code, 400);
  assert.equal((await post(`/api/tasks/${ai1.id}/delete`, {}, lc)).code, 400);
  // Lan không đổi người nhận (bị bỏ qua)
  const other = mine.items.find((t) => t.source === 'anomaly');
  r = await post(`/api/tasks/${other.id}`, { assignee: mgr.id }, lc);
  assert.equal(r.task.assignee, ads.id);

  // Quản lý giao lại việc bất thường cho mình, dời hạn; xoá việc tự tạo = huỷ (không tạo lại)
  r = await post(`/api/tasks/${other.id}`, { assignee: mgr.id, due: '2030-01-02' }, mc);
  assert.equal(r.task.assignee, mgr.id); assert.equal(r.task.notified, 1, 'tự giao cho mình không cần nhắc');
  const low = mine.items.find((t) => t.priority === 'thấp');
  assert.equal((await post(`/api/tasks/${low.id}/delete`, {}, mc)).code, 200);
  assert.equal(T.collect(), 0);
  assert.equal(db.prepare('SELECT status FROM tasks WHERE id = ?').get(low.id).status, 'cancelled');

  // Quảng cáo được duyệt lại → việc tự đóng
  e1.db.prepare("UPDATE ads_ad_issues SET approval = 'APPROVED' WHERE ad_id = '99'").run();
  T.collect();
  const ad = db.prepare("SELECT * FROM tasks WHERE ref = 'ad|99'").get();
  assert.equal(ad.status, 'done'); assert.equal(ad.done_by, 'Tự đóng');

  // Năng suất: Lan xong 1 việc đúng hạn (việc tự đóng không tính)
  all = await getJ('/api/tasks?scope=all&status=all', owner);
  const lan = all.stats.find((s) => s.id === ads.id);
  assert.equal(lan.done, 1); assert.equal(lan.onTimeRate, 1);
  assert.equal(all.config.due.cao, 1);
  // Trang /tasks mở được cho mọi người đã đăng nhập; chưa đăng nhập → về /login
  assert.equal((await fetch(base + '/tasks', { headers: { cookie: lc } })).status, 200);
  assert.equal((await fetch(base + '/tasks', { redirect: 'manual' })).status, 302);
});

test('việc quá hạn: nhắc 1 lần mỗi sáng', async () => {
  const T = server.tasks, e = server.clients.bySlug('nha-khoa-sao-mai');
  const sent = [];
  e.telegram.enabled = () => true; e.telegram.send = async (t) => { sent.push(t); };
  db.prepare("UPDATE tasks SET due_at = ?, notified = 1 WHERE status IN ('todo','doing')").run(Date.now() - 3 * 86400e3);
  const at9 = Date.parse(new Date(Date.now() + 7 * 3600e3 + 86400e3).toISOString().slice(0, 10) + 'T02:00:00Z'); // 9h sáng VN ngày mai
  await T.notify(at9);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /quá hạn/);
  assert.match(sent[0], /@lan_ads|Hùng/);
  await T.notify(at9 + 3600e3);
  assert.equal(sent.length, 1, 'không nhắc lại trong ngày');
});
