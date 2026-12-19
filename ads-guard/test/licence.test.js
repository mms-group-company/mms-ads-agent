// G6.1 Gói Agency: phí theo số khách đang hoạt động (bậc luỹ tiến, mức tối thiểu); G6.2 tên ứng dụng white-label trên tiêu đề tab
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { quote, makeLicence, DEFAULT_LICENCE } = await import('../src/licence.js');

test('báo giá bậc luỹ tiến + mức tối thiểu', () => {
  assert.equal(quote(0).total, 0);
  assert.equal(quote(2).total, 1_000_000, '2 khách × 250k = 500k < tối thiểu 1 triệu');
  assert.equal(quote(10).total, 2_500_000);
  const q = quote(35);
  assert.deepEqual(q.lines.map((l) => [l.from, l.to, l.price]), [[1, 10, 250_000], [11, 30, 200_000], [31, 35, 150_000]]);
  assert.equal(q.total, 2_500_000 + 4_000_000 + 750_000);
  assert.equal(q.perClient, Math.round(q.total / 35));
  assert.equal(quote(5, { ...DEFAULT_LICENCE, minFee: 0 }).total, 1_250_000);
});

test('đếm khách đang hoạt động trong tháng; lưu bậc giá có kiểm tra', () => {
  const m = new Map(), rootSettings = { get: (k) => m.get(k) ?? null, set: (o) => { for (const [k, v] of Object.entries(o)) m.set(k, String(v)); } };
  const mk = (id, name, { cost = 0, sessions = 0, archived = 0 } = {}) => {
    const db = openDb(':memory:');
    if (cost) db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, impressions, clicks, cost) VALUES ('2026-11-10', '1', 'C', 100, 10, ?)").run(cost);
    const t0 = Date.parse('2026-11-15T03:00:00Z');
    for (let i = 0; i < sessions; i++) db.prepare('INSERT INTO sessions (id, started_at) VALUES (?, ?)').run('s' + i, t0 + i);
    return { row: { id, name, archived }, ws: { db } };
  };
  const list = [mk(1, 'A', { cost: 500_000 }), mk(2, 'B', { sessions: 80 }), mk(3, 'C', { sessions: 10 }), mk(4, 'D'), mk(5, 'E', { cost: 1, archived: 1 })];
  const L = makeLicence({ rootSettings, clients: { all: () => list } });
  const u = L.usage('2026-11');
  assert.equal(u.items.length, 4, 'dự án lưu trữ không tính');
  assert.deepEqual(u.items.filter((x) => x.active).map((x) => x.name), ['A', 'B']);
  assert.equal(u.clients, 2); assert.equal(u.total, 1_000_000);
  assert.equal(L.usage('2026-10').clients, 0);
  assert.throws(() => L.usage('2026-13'), /Tháng/);
  L.saveConfig({ tiers: [{ upTo: 5, price: 300_000 }, { upTo: 0, price: 180_000 }], minFee: 0, minSessions: 5 });
  assert.equal(L.usage('2026-11').clients, 3, 'hạ ngưỡng lượt → C cũng tính');
  assert.equal(L.quote(7).total, 5 * 300_000 + 2 * 180_000);
  assert.throws(() => L.saveConfig({ tiers: [{ upTo: 5, price: 1 }, { upTo: 3, price: 1 }, { upTo: 0, price: 1 }] }), /lớn hơn bậc trước/);
});

test('[route] /api/billing/licence chỉ chủ agency; tiêu đề tab theo tên ứng dụng white-label', async () => {
  const { createServer } = await import('../src/server.js');
  const db = openDb(':memory:');
  const server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await fetch(base + '/api/billing/licence')).status, 403);
    const lg = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: process.env.ADMIN_PASSWORD }) });
    const H = { cookie: lg.headers.get('set-cookie').split(';')[0], 'content-type': 'application/json', origin: base };
    const u = await (await fetch(base + '/api/billing/licence?month=2026-11', { headers: H })).json();
    assert.equal(u.month, '2026-11'); assert.ok(Array.isArray(u.items));
    const q = await (await fetch(base + '/api/billing/licence?quote=12', { headers: H })).json();
    assert.equal(q.total, 10 * 250_000 + 2 * 200_000);
    const s = await (await fetch(base + '/api/billing/licence', { method: 'POST', headers: H, body: JSON.stringify({ minFee: 500_000 }) })).json();
    assert.equal(s.config.minFee, 500_000);
    // G6.2: chưa đặt tên ứng dụng → "MMS Ads Guard"; đặt rồi → tên agency, không còn MMS
    let html = await (await fetch(base + '/billing', { headers: H })).text();
    assert.match(html, /<title>[^<]*MMS Ads Guard<\/title>/);
    server.root.settings.set({ 'agency.appName': 'Sao Việt Ads' });
    html = await (await fetch(base + '/billing', { headers: H })).text();
    assert.match(html, /<title>[^<]*— Sao Việt Ads<\/title>/); assert.doesNotMatch(html.match(/<title>[^<]*<\/title>/)[0], /MMS/);
  } finally { server.close(); }
});
