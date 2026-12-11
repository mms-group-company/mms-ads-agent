// 🛰️ Superadmin + Tổng quan hệ thống: mọi dự án của mọi khách thuê phần mềm / khách agency, chi phí, chỉ số, tín hiệu cần tối ưu
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { ROLES, canWs, rootPermFor, can } = await import('../src/roles.js');

const DAY = 86400_000;
const vn = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
let server, base, db, owner, A, B;
const login = async (user, password) => (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user, password }) })).headers.get('set-cookie')?.split(';')[0];
const call = (cookie, p, body) => fetch(base + p, { method: body === undefined ? 'GET' : 'POST', redirect: 'manual', headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (cookie, p, body) => (await call(cookie, p, body)).json();

before(async () => {
  db = openDb(':memory:');
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  owner = await login('admin', 'matkhau-test-1');
  A = server.clients.create({ name: 'Nha khoa A', website: 'a.vn' });
  B = server.clients.create({ name: 'Spa B', website: 'b.vn' });
  const now = Date.now();
  // A (khách agency): chi 7 ngày nhưng không có khách, website không ghi nhận click quảng cáo
  for (let i = 0; i < 7; i++) A.db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, status, impressions, clicks, cost, conversions, budget) VALUES (?, '1', 'Search', 'SEARCH', 'ENABLED', 500, 20, 400000, 0, 400000)").run(vn(now - i * DAY));
  // B (khách thuê phần mềm, dùng thử còn 2 ngày): có khách đều
  for (let i = 0; i < 14; i++) B.db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, status, impressions, clicks, cost, conversions) VALUES (?, '9', 'PMax', 'PERFORMANCE_MAX', 'ENABLED', 300, 10, 100000, 1)").run(vn(now - i * DAY));
  for (let i = 0; i < 6; i++) B.db.prepare("INSERT INTO leads (name, phone, created_at, quality, status) VALUES (?,?,?, 'ok', 'contacted')").run('K' + i, '090000000' + i, now - i * DAY - 3600_000);
  for (let i = 0; i < 40; i++) B.db.prepare('INSERT INTO sessions (id, gclid, started_at, fraud_score) VALUES (?,?,?,0)').run('s' + i, 'g' + i, now - (i % 7) * DAY - 3600_000);
  db.prepare('INSERT INTO saas_subs (client_id, user_id, company, contact, plan, trial_until, paid_until, created_at) VALUES (?,?,?,?,?,?,?,?)').run(B.id, 0, 'Công ty Spa B', 'Chị Lan', 'pro', now + 2 * DAY - 60_000, 0, now - 10 * DAY);
});
after(() => server.close());

test('Vai trò superadmin: thấy mọi dự án, có quyền Tổng quan hệ thống, không có quyền hệ thống; người khác không có', () => {
  const su = { role: 'superadmin', clients: [] };
  assert.ok(canWs(su, 12345));
  assert.ok(can(su, 'platform.view') && can({ role: 'owner' }, 'platform.view'));
  assert.ok(!can(su, 'system'));
  for (const r of ['manager', 'ads', 'sale', 'viewer', 'subscriber', 'client']) assert.ok(!ROLES[r].perms.includes('platform.view'), r);
  assert.equal(rootPermFor('GET', '/platform'), 'platform.view');
  assert.equal(rootPermFor('GET', '/api/platform.csv'), 'platform.view');
});

test('Chủ cấp superadmin → luôn "tất cả dự án"; superadmin xem tổng quan, vào mọi dự án, không quản lý nhân viên', async () => {
  const r = await json(owner, '/api/users', { name: 'Quản trị', username: 'super1', role: 'superadmin', clients: [A.id], password: 'tam-thoi-123', mustChange: false });
  assert.equal(r.user.clients, 'all');
  await json(owner, '/api/users', { name: 'Ads', username: 'ads1', role: 'ads', clients: 'all', password: 'tam-thoi-123', mustChange: false });
  const su = await login('super1', 'tam-thoi-123'), ads = await login('ads1', 'tam-thoi-123');
  assert.equal((await call(ads, '/api/platform')).status, 403);
  assert.equal((await call(su, '/api/users')).status, 403);
  assert.equal((await call(su, '/api/users', { name: 'x', username: 'x2', role: 'superadmin', password: 'tam-thoi-123' })).status, 403, 'superadmin không tự cấp thêm superadmin');
  assert.equal((await call(su, B.prefix + '/api/summary')).status, 200);
  const me = await json(su, '/api/me'); assert.equal(me.pages['/platform'], true);
  const page = await call(su, '/platform'); assert.equal(page.status, 200); assert.match(await page.text(), /Mọi dự án \(toàn hệ thống\)/);

  const P = await json(su, '/api/platform');
  const pa = P.projects.find((x) => x.id === A.id), pb = P.projects.find((x) => x.id === B.id);
  assert.equal(P.totals.projects, 3, 'website chính + 2 dự án');
  assert.equal(P.totals.members, 1); assert.equal(P.totals.trial, 1);
  assert.equal(pa.d7.cost, 2_800_000); assert.equal(pa.budget, 400000);
  assert.ok(pa.signals.some((s) => s.code === 'no_result' && s.level === 'bad'));
  assert.ok(pa.signals.some((s) => s.code === 'no_tracking'));
  assert.equal(P.projects[0].id, A.id, 'dự án lỗi nặng lên đầu');
  assert.equal(pb.owner.kind, 'saas'); assert.equal(pb.owner.name, 'Công ty Spa B'); assert.equal(pb.owner.state, 'trial');
  assert.equal(pb.d30.leads, 6); assert.equal(pb.d30.cost, 1_400_000);
  assert.ok(pb.signals.some((s) => s.code === 'expiring'));
  assert.ok(!pb.signals.some((s) => s.level === 'bad'));
  const m = P.members.find((x) => x.kind === 'saas'); assert.equal(m.projects, 1); assert.equal(m.contact, 'Chị Lan');
  // Lọc
  assert.deepEqual((await json(su, '/api/platform?kind=saas')).projects.map((x) => x.id), [B.id]);
  assert.ok((await json(su, '/api/platform?only=issues')).projects.every((x) => x.score > 0));
  assert.deepEqual((await json(su, '/api/platform?q=spa')).projects.map((x) => x.id), [B.id]);
  const csv = await call(su, '/api/platform.csv'); assert.equal(csv.status, 200); assert.match(csv.headers.get('content-disposition'), /tong-quan-he-thong/);
  const t = await csv.text(); assert.match(t, /Nha khoa A/); assert.match(t, /Công ty Spa B/);
  assert.equal((await call(su, '/api/platform', {})).status, 405);
});
