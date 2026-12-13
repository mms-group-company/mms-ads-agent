// Giai đoạn 3: ma trận duyệt ngân sách theo cấp (nhân viên ≤10% · Trưởng nhóm ≤30% · Chủ tịch >30%)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { makeRules } = await import('../src/rules.js');
const { levelFor, canApprove, saveMatrix, readMatrix, MATRIX_DEFAULT } = await import('../src/approvals.js');
const { createServer } = await import('../src/server.js');

const DAY = 86400_000;
const vnDate = (ms = Date.now()) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const mapSettings = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (o) => { for (const [k, v] of Object.entries(o)) v === null ? m.delete(k) : m.set(k, String(v)); } }; };
const ads = (db, date, id, cost, budget) => db.prepare('INSERT OR REPLACE INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(date, id, `Chiến dịch ${id}`, 'SEARCH', 'ENABLED', 2000, 100, cost, 10, 0, 0, budget);
const budget = (amount, from = 1_000_000) => ({ kind: 'budget', params: { amount, from } });

test('levelFor: ngưỡng mặc định 10% / 30%', () => {
  assert.equal(levelFor(budget(1_100_000)), null, 'tăng đúng 10%: nhân viên tự làm');
  assert.equal(levelFor(budget(1_200_000)), 'lead');
  assert.equal(levelFor(budget(1_300_000)), 'lead');
  assert.equal(levelFor(budget(1_310_000)), 'exec');
  assert.equal(levelFor(budget(500_000)), null, 'giảm ngân sách không cần duyệt thêm');
  assert.equal(levelFor(budget(500_000, 0)), 'exec', 'chưa biết ngân sách cũ: coi là tăng lớn');
  assert.equal(levelFor({ kind: 'pause' }), null);
  assert.equal(levelFor(budget(5_000_000), { ...MATRIX_DEFAULT, on: false }), null, 'tắt ma trận');
  assert.ok(canApprove('lead', 'manager') && !canApprove('lead', 'ads'));
  assert.ok(canApprove('exec', 'chairman') && !canApprove('exec', 'manager'));
  assert.ok(canApprove('exec', 'client'), 'chủ doanh nghiệp duyệt tiền của mình trên cổng khách');
  assert.ok(canApprove(null, undefined));
  const s = mapSettings();
  assert.deepEqual(saveMatrix(s, { staffPct: 15, leadPct: 50 }), { on: true, staffPct: 15, leadPct: 50 });
  assert.equal(readMatrix(s).leadPct, 50);
  assert.throws(() => saveMatrix(s, { staffPct: 60, leadPct: 20 }), /lớn hơn/);
});

test('rules: tăng vượt mức → chờ đúng cấp, nhân viên không duyệt được', async () => {
  const db = openDb(':memory:'), settings = mapSettings(), now = Date.now();
  for (let d = 1; d <= 10; d++) ads(db, vnDate(now - d * DAY), 'C1', 1_000_000, 1_000_000);
  const rules = makeRules({ db, settings, adsScript: { status: () => ({ connected: true, version: 7 }) } });
  const id = rules.suggest({ rule: 'scale', kind: 'budget', campaign_id: 'C1', campaign_name: 'Chiến dịch C1', params: { amount: 1_500_000, from: 1_000_000 }, reason: 'Lãi tốt', dedupe: 'x1' }, now);
  const a = db.prepare('SELECT * FROM rule_actions WHERE id = ?').get(id);
  assert.equal(a.level, 'exec');
  assert.match(a.reason, /Cần chủ tịch duyệt/);
  let r = await rules.decide(id, 'approve', now, 'An', { role: 'ads' });
  assert.equal(r.ok, false); assert.equal(r.status, 'pending');
  r = await rules.decide(id, 'approve', now, 'Bình', { role: 'manager' });
  assert.equal(r.ok, false, 'Trưởng nhóm không đủ cấp cho tăng 50%');
  r = await rules.decide(id, 'approve', now, 'Telegram', null);
  assert.match(r.message, /gắn tài khoản Telegram/);
  r = await rules.decide(id, 'approve', now, 'Chủ tịch', { role: 'chairman' });
  assert.equal(r.status, 'approved');
  // whatIf báo cấp duyệt; levelOf cho sửa nhanh
  const w = rules.whatIf({ kind: 'budget', campaign_id: 'C1', amount: 1_200_000 }, now);
  assert.equal(w.level, 'lead');
  assert.equal(rules.levelOf(budget(1_050_000)), null);
  // Từ chối thì ai cũng làm được
  const id2 = rules.suggest({ rule: 'scale', kind: 'budget', campaign_id: 'C1', campaign_name: 'Chiến dịch C1', params: { amount: 1_250_000, from: 1_000_000 }, reason: 'x', dedupe: 'x2' }, now);
  assert.equal((await rules.decide(id2, 'reject', now, 'An', { role: 'ads' })).status, 'rejected');
});

let server, base, owner, boss, A;
const call = (cookie, p, body) => fetch(base + p, { method: body === undefined ? 'GET' : 'POST', headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (cookie, p, body) => { const r = await call(cookie, p, body); return { ...(await r.json().catch(() => ({}))), code: r.status }; };
const login = async (user, password) => (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user, password }) })).headers.get('set-cookie')?.split(';')[0];

before(async () => {
  server = createServer(openDb(':memory:'), { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  owner = await login('admin', 'matkhau-test-1');
  const c = await json(owner, '/api/clients', { name: 'MMS Land', website: 'mmsland.vn' });
  A = server.clients.all().find((x) => x.row.id === c.id);
  await json(owner, '/api/users', { name: 'Chủ tịch', username: 'chutich', role: 'chairman', password: 'matkhau-ct-123', mustChange: false });
  boss = await login('chutich', 'matkhau-ct-123');
});
after(() => server.close());

test('Phòng điều hành: hàng chờ duyệt + đổi ngưỡng (chỉ chủ tài khoản)', async () => {
  const now = Date.now();
  for (let d = 1; d <= 5; d++) ads(A.ws.db, vnDate(now - d * DAY), 'C9', 2_000_000, 2_000_000);
  const id = A.ws.run(() => A.ws.rules.suggest({ rule: 'scale', kind: 'budget', campaign_id: 'C9', campaign_name: 'Chiến dịch C9', params: { amount: 3_000_000, from: 2_000_000 }, reason: 'Lãi tốt', dedupe: 'q1' }, now));
  const q = await json(boss, '/api/chairman/approvals');
  assert.equal(q.code, 200);
  const it = q.items.find((x) => x.id === id);
  assert.ok(it, 'thấy đề xuất trong hàng chờ');
  assert.equal(it.level, 'exec'); assert.equal(it.upPct, 50); assert.equal(it.mine, true); assert.equal(it.unit, 'MMS Land');
  assert.deepEqual(q.matrix, { on: true, staffPct: 10, leadPct: 30 });
  assert.equal((await json(boss, '/api/chairman/matrix', { staffPct: 20 })).code, 403);
  const r = await json(boss, `/api/chairman/approvals/${A.row.id}/${id}/approve`, {});
  assert.equal(r.code, 200); assert.notEqual(r.status, 'pending');
  assert.ok(!r.items.some((x) => x.id === id));
  const m = await json(owner, '/api/chairman/matrix', { staffPct: 20, leadPct: 60 });
  assert.equal(m.staffPct, 20);
  // Ngưỡng dùng chung: dự án con đọc được ngay
  assert.equal(A.ws.run(() => A.ws.rules.levelOf(budget(1_150_000))), null, 'tăng 15% giờ nhân viên tự làm');
});
