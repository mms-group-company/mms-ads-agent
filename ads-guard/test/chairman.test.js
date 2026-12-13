// Phòng điều hành tập đoàn (Chủ tịch): gộp dự án theo đơn vị, kế hoạch tháng, đèn rủi ro, quyền xem, bản tin sáng
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { vnDate } = await import('../src/range.js');
const { rootPermFor, homePage, can } = await import('../src/roles.js');

const D = 86400_000, NOW = Date.now();
const day = (n) => vnDate(NOW - n * D);
let server, base, owner, boss, sale, A, B, C;
const call = (cookie, p, body) => fetch(base + p, { method: body === undefined ? 'GET' : 'POST', redirect: 'manual', headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (cookie, p, body) => { const r = await call(cookie, p, body); return { ...(await r.json().catch(() => ({}))), code: r.status }; };
const login = async (user, password) => (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user, password }) })).headers.get('set-cookie')?.split(';')[0];

// cost/ngày; leads: số khách mỗi ngày ở 30 ngày gần (cur) và 30 ngày trước (prev); revenue mỗi đơn
function seed(ws, { cost, cur, prev, won = 0 }) {
  const ad = ws.db.prepare('INSERT INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  const ld = ws.db.prepare("INSERT INTO leads (created_at, quality, status, value, won_at) VALUES (?, 'ok', ?, ?, ?)");
  for (let i = 0; i <= 60; i++) {
    ad.run(day(i), '1', 'Search', 'SEARCH', 'ENABLED', 1000, 40, cost, 1, 0, 0, 0);
    const n = i <= 30 ? cur : prev;
    for (let k = 0; k < n; k++) { const t = NOW - i * D - 3600_000 - k * 1000; const w = won && i <= 30 && k === 0; ld.run(t, w ? 'won' : 'contacted', w ? won : 0, w ? t + 1000 : null); }
  }
}

before(async () => {
  const db = openDb(':memory:');
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  owner = await login('admin', 'matkhau-test-1');
  const mk = async (name) => { const c = await json(owner, '/api/clients', { name, website: name.toLowerCase().replace(/\W+/g, '') + '.vn' }); return server.clients.all().find((x) => x.row.id === c.id); };
  A = await mk('MMS Land HN'); B = await mk('MMS Land HCM'); C = await mk('MMS Edu');
  seed(A.ws, { cost: 1_000_000, cur: 2, prev: 2, won: 10_000_000 });
  seed(B.ws, { cost: 500_000, cur: 1, prev: 1, won: 5_000_000 });
  seed(C.ws, { cost: 1_000_000, cur: 1, prev: 4 }); // chi phí / khách tăng 300% → đỏ
  await json(owner, '/api/users', { name: 'Chủ tịch', username: 'chutich', role: 'chairman', password: 'matkhau-ct-123', mustChange: false });
  await json(owner, '/api/users', { name: 'Sale Lan', username: 'lan', role: 'sale', clients: [A.ws.id], password: 'matkhau-lan-123', mustChange: false });
  boss = await login('chutich', 'matkhau-ct-123'); sale = await login('lan', 'matkhau-lan-123');
});
after(() => server.close());

test('quyền: Chủ tịch vào Phòng điều hành (trang đầu), sale thì không', async () => {
  assert.equal(rootPermFor('GET', '/chairman'), 'group.view');
  assert.equal(homePage({ role: 'chairman' }), '/chairman');
  assert.ok(can({ role: 'owner' }, 'group.view'));
  assert.ok(!can({ role: 'subscriber' }, 'group.view'), 'khách thuê phần mềm không thấy tập đoàn');
  assert.ok(!can({ role: 'chairman' }, 'settings'));
  assert.equal((await call(boss, '/chairman')).status, 200);
  assert.equal((await json(sale, '/api/chairman')).code, 403);
  assert.equal((await json(boss, '/api/chairman/config', { group: 'X' })).code, 403, 'Chủ tịch xem, chủ tài khoản mới sửa cấu hình');
});

test('gộp theo đơn vị + kế hoạch tháng + đèn rủi ro', async () => {
  const cf = await json(owner, '/api/chairman/config', {
    group: 'MMS GROUP', units: { [A.row.id]: 'MMS Land', [B.row.id]: 'MMS Land', [C.row.id]: 'MMS Edu' },
    plans: { 'MMS Land': { spend: 10_000_000, revenue: 500_000_000 } }, brief: { on: true, hour: 7 } });
  assert.equal(cf.units[A.row.id], 'MMS Land');
  const o = await json(boss, '/api/chairman');
  assert.equal(o.code, 200);
  const land = o.units.find((u) => u.name === 'MMS Land'), edu = o.units.find((u) => u.name === 'MMS Edu');
  assert.ok(land && edu, 'có 2 đơn vị đã gán');
  assert.equal(land.projects.length, 2, 'Land gộp 2 website');
  const days = o.day;
  assert.equal(land.kpi.spend, days * 1_500_000, 'chi tháng của Land = HN + HCM');
  assert.equal(o.total.kpi.spend >= land.kpi.spend + edu.kpi.spend, true);
  // Edu: 30 ngày gần 1 khách/ngày, 30 ngày trước 4 khách/ngày → chi phí / khách tăng mạnh → đỏ, lên đầu bảng
  assert.equal(edu.light, 'red');
  assert.ok(edu.risks.some((r) => r.code === 'cpl'));
  assert.ok(o.decisions.some((d) => d.unit === 'MMS Edu'));
  assert.equal(o.units[0].light, 'red', 'đơn vị đỏ xếp trước');
  // Land: dự báo chi ≈ 1,5 tr × số ngày trong tháng > 10 tr kế hoạch → vượt kế hoạch
  assert.equal(land.plan.spend, 10_000_000);
  if (land.kpi.fcSpend > 11_000_000) assert.ok(land.risks.some((r) => r.code === 'pace'));
  assert.ok(land.kpi.roas > 0);
});

test('bản tin sáng: 5 dòng, có việc cần quyết', async () => {
  const b = await json(boss, '/api/chairman/brief');
  assert.equal(b.code, 200);
  assert.match(b.text, /MMS GROUP/);
  assert.match(b.text, /Cần quyết: .*MMS Edu/);
  assert.ok(b.text.split('\n').length <= 5);
});

test('chi mọi kênh: Facebook / TikTok cộng vào chi tháng, có ROAS toàn kênh và chi theo kênh', async () => {
  const before = (await json(boss, '/api/chairman')).units.find((u) => u.name === 'MMS Land').kpi;
  assert.equal(before.spendOther, 0); assert.equal(before.roasMix, null);
  const ins = A.ws.db.prepare('INSERT OR REPLACE INTO channel_daily VALUES (?,?,?,?,?,?,?,?)');
  ins.run(day(0), 'facebook_ads', 'FB 1', 2_000_000, 1000, 50, 2, 'api');
  ins.run(day(0), 'tiktok_ads', 'TT 1', 500_000, 1000, 50, 0, 'api');
  const o = await json(boss, '/api/chairman');
  const land = o.units.find((u) => u.name === 'MMS Land').kpi;
  assert.equal(land.spendOther, 2_500_000);
  assert.equal(land.spend, before.spend + 2_500_000);
  assert.equal(land.channels.facebook_ads, 2_000_000);
  assert.equal(land.channels.google_ads, before.spendGoogle);
  assert.ok(Math.abs(land.roasMix - land.revenue / land.spend) < 1e-9);
  assert.equal(o.total.kpi.channels.tiktok_ads, 500_000);
  assert.match((await json(boss, '/api/chairman/brief')).text, /Facebook 2,0 tr/);
});
