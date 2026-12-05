// 53. Nhắc công nợ quá hạn + 54. Cổng khách hàng
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');

let server, base, db, owner;
before(async () => {
  db = openDb(':memory:');
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  owner = (await post('/api/auth/login', { user: 'admin', password: 'matkhau-test-1' })).cookie;
});
after(() => server.close());
const post = (p, body, cookie) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body || {}), redirect: 'manual' })
  .then(async (r) => ({ ...(await r.clone().json().catch(() => ({}))), code: r.status, cookie: r.headers.get('set-cookie')?.split(';')[0] }));
const getJ = (p, cookie) => fetch(base + p, { headers: { cookie }, redirect: 'manual' }).then(async (r) => ({ ...(await r.json().catch(() => ({}))), code: r.status, location: r.headers.get('location') }));
const D = 86400_000;

test('53: nhắc công nợ quá hạn theo mốc 1/7/14 ngày, không gửi trùng, Telegram tóm tắt 1 lần/ngày', async () => {
  const c = await post('/api/clients', { name: 'Nha khoa Minh Châu', report_emails: 'ketoan@minhchau.vn' }, owner);
  await post(`/api/clients/${c.id}`, { report_emails: 'ketoan@minhchau.vn' }, owner);
  const B = server.billing;
  B.saveConfig({ dueDays: 5, bin: '970436', account: '0123456789', holder: 'Cong ty ABC' });
  db.prepare(`INSERT INTO invoices (client_id, month, number, spend, fee, total, plan, status, created_at, sent_at) VALUES (?, '2026-10', 'DNTT-2610-01', 1e7, 3e6, 3240000, '{}', 'sent', ?, ?)`)
    .run(c.id, Date.parse('2026-11-01'), Date.parse('2026-11-01'));
  // Hạn = 31/10 + 1 + 5 ngày = 06/11. Ngày 06/11 chưa trễ.
  const at = (d) => Date.parse(d + 'T03:00:00Z'); // 10h sáng giờ VN
  const mails = [], tg = [];
  const keys = new Set(), once = (k) => (keys.has(k) ? false : (keys.add(k), true));
  const run = (d) => B.remindDebts({ now: at(d), base: 'https://ag.example', once, send: async (to, m) => mails.push({ to, ...m }), notify: async (t) => tg.push(t) });
  let r = await run('2026-11-06');
  assert.equal(r.overdue, 0); assert.equal(mails.length, 0);
  r = await run('2026-11-07'); // trễ 1 ngày → email lần 1 + Telegram
  assert.equal(mails.length, 1);
  assert.equal(mails[0].to, 'ketoan@minhchau.vn');
  assert.match(mails[0].subject, /Nhắc thanh toán.*10\/2026/);
  assert.match(mails[0].html, /\/r\/[\w-]+\/invoice\/2026-10/);
  assert.match(mails[0].text, /0123456789/);
  assert.equal(tg.length, 1);
  assert.match(tg[0], /Công nợ quá hạn: 1 phiếu/);
  assert.match(tg[0], /đã nhắc khách 1 lần/);
  await run('2026-11-07'); // cùng ngày: không gửi lại
  await run('2026-11-10');
  assert.equal(mails.length, 1); assert.equal(tg.length, 2);
  await run('2026-11-13'); // trễ 7 ngày → lần 2
  assert.equal(mails.length, 2);
  await run('2026-11-25'); // trễ 19 ngày → lần 3 (giọng nhắc mạnh hơn), sau đó thôi
  assert.equal(mails.length, 3);
  assert.match(mails[2].html, /quá hạn <b>19 ngày/);
  await run('2026-12-20');
  assert.equal(mails.length, 3);
  assert.equal(db.prepare('SELECT reminders FROM invoices WHERE client_id = ?').get(c.id).reminders, 3);
  // Danh sách chưa thu trên trang phí: có số ngày trễ + số lần nhắc
  const L = B.list('2026-10');
  const u = L.unpaid.find((i) => i.client_id === c.id);
  assert.ok(u.late > 0); assert.equal(u.reminders, 3);
  // Tắt tự nhắc → không gửi email nữa (vẫn tóm tắt cho chủ)
  db.prepare('UPDATE invoices SET reminders = 0 WHERE client_id = ?').run(c.id);
  B.saveConfig({ remind: false });
  await run('2026-12-21');
  assert.equal(mails.length, 3);
  B.saveConfig({ remind: true });
  // Đã thanh toán → hết nhắc
  db.prepare("UPDATE invoices SET status = 'paid' WHERE client_id = ?").run(c.id);
  r = await run('2026-12-22');
  assert.equal(r.overdue, 0); assert.equal(mails.length, 3);
});

test('54: cổng khách hàng — chỉ thấy doanh nghiệp của mình, duyệt đề xuất lớn, gửi yêu cầu thành việc', async () => {
  const c = await post('/api/clients', { name: 'Spa Lá Xanh' }, owner);
  const c2 = await post('/api/clients', { name: 'Gara Tiến Phát' }, owner);
  const e = server.clients.all().find((x) => x.row.id === c.id);
  const now = Date.now(), day = new Date(now + 7 * 3600e3 - D).toISOString().slice(0, 10);
  e.ws.db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, clicks, impressions, cost, conversions, conv_value) VALUES (?, '1', 'Spa', 100, 2000, 2000000, 5, 0)").run(day);
  e.ws.db.prepare("INSERT INTO leads (created_at, name, phone, quality, status) VALUES (?, 'Chị Hoa', '0912345678', 'ok', 'new')").run(now - D);
  // Đề xuất tăng ngân sách (chờ duyệt) + một đề xuất loại khác (không hiện cho khách)
  const ins = e.ws.db.prepare("INSERT INTO rule_actions (rule, kind, campaign_id, campaign_name, params, reason, dedupe, status, auto, created_at) VALUES (?,?,?,?,?,?,?, 'pending', 0, ?)");
  const big = Number(ins.run('scale', 'budget', '1', 'Spa', JSON.stringify({ amount: 600000, from: 400000 }), 'CPL tốt, đang hết ngân sách sớm', 'x1', now).lastInsertRowid);
  const small = Number(ins.run('device', 'device_bid', '1', 'Spa', '{}', 'Mobile kém', 'x2', now).lastInsertRowid);
  // Người phụ trách mặc định = chủ
  await post('/api/tasks/config', { assign: { [e.ws.id]: 0 } }, owner);

  const cu = (await post('/api/users', { name: 'Chị Lan (Spa Lá Xanh)', username: 'spalaxanh', role: 'client', clients: [e.ws.id], password: 'matkhau-spa-1', mustChange: false }, owner));
  assert.equal(cu.code, 200);
  const cl = (await post('/api/auth/login', { user: 'spalaxanh', password: 'matkhau-spa-1' })).cookie;
  // Vào trang làm việc / lead / việc cần làm → chặn, tự chuyển về cổng
  const dash = await fetch(base + `/c/spa-la-xanh/`, { headers: { cookie: cl }, redirect: 'manual' });
  assert.equal(dash.status, 302); assert.equal(dash.headers.get('location'), '/portal');
  assert.equal((await getJ('/c/spa-la-xanh/api/leads', cl)).code, 403);
  assert.equal((await getJ('/api/tasks', cl)).code, 403);
  assert.equal((await getJ('/api/clients', cl)).code, 403);
  assert.equal((await fetch(base + '/portal', { headers: { cookie: cl } })).status, 200);
  // Nhân viên thường không vào cổng
  assert.equal((await getJ('/api/portal', owner)).code, 403);

  let d = await getJ('/api/portal', cl);
  assert.equal(d.code, 200);
  assert.deepEqual(d.clients.map((x) => x.id), [c.id]);
  assert.equal(d.current.k30.cur.cost, 2000000);
  assert.equal(d.current.k30.cur.leads, 1);
  assert.ok(!JSON.stringify(d).includes('0912345678'), 'không lộ số điện thoại người mua');
  assert.deepEqual(d.current.proposals.map((a) => a.id), [big]);
  assert.match(d.current.reports.month, /^\/r\/[\w-]+\?p=month$/);
  // Không xem được doanh nghiệp khác
  assert.equal((await getJ(`/api/portal?c=${c2.id}`, cl)).current.id, c.id);
  assert.equal((await post(`/api/portal/${c2.id}/request`, { title: 'x' }, cl)).code, 400);
  // Không duyệt được đề xuất nhỏ
  assert.equal((await post(`/api/portal/${c.id}/approve/${small}`, {}, cl)).code, 400);
  // Duyệt đề xuất lớn
  const ok = await post(`/api/portal/${c.id}/approve/${big}`, {}, cl);
  assert.equal(ok.code, 200);
  assert.equal(e.ws.db.prepare('SELECT status FROM rule_actions WHERE id = ?').get(big).status, 'approved');
  assert.match(e.ws.db.prepare('SELECT result FROM rule_actions WHERE id = ?').get(big).result, /Khách duyệt/);
  // Nhật ký thao tác ghi tên khách
  assert.ok(db.prepare("SELECT 1 FROM audit_log WHERE user_name LIKE 'Chị Lan%' AND path LIKE '/api/portal/%/approve/%'").get());

  // Gửi yêu cầu → thành việc giao người phụ trách
  assert.equal((await post(`/api/portal/${c.id}/request`, { title: '' }, cl)).code, 400);
  const rq = await post(`/api/portal/${c.id}/request`, { title: 'Chạy thêm khuyến mãi 20/11', detail: 'Giảm 30% gói chăm sóc da', urgent: true }, cl);
  assert.equal(rq.code, 200);
  const t = db.prepare("SELECT * FROM tasks WHERE source = 'client'").get();
  assert.equal(t.ws_id, e.ws.id); assert.equal(t.assignee, 0); assert.equal(t.priority, 'cao');
  assert.match(t.title, /^\[Khách\] Chạy thêm/);
  d = await getJ('/api/portal', cl);
  assert.equal(d.current.requests[0].title, 'Chạy thêm khuyến mãi 20/11');
  assert.equal(d.current.requests[0].statusLabel, 'Cần làm');
  // Chủ thấy việc trong danh sách
  const all = await getJ('/api/tasks?scope=all', owner);
  assert.ok(all.items.some((x) => x.source === 'client'));
});
