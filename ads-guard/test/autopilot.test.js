// 58. Giới hạn an toàn cho chế độ tự động + quy tắc phủ định cụm từ lãng phí
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');

const vnDate = (ms = Date.now()) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
let server, base, db, cookie;
before(async () => {
  db = openDb(':memory:');
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => server.close());
const post = (p, body) => fetch(base + p, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body || {}) }).then(async (r) => ({ ...(await r.json().catch(() => ({}))), code: r.status }));
const ads = (date, id, name, cost, budget) => db.prepare('INSERT OR REPLACE INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(date, id, name, 'SEARCH', 'ENABLED', 2000, 100, cost, 0, 0, 0, budget);

test('giới hạn tự động: danh sách cấm, số thao tác/ngày, dừng khẩn cấp', async () => {
  let cfg = await post('/api/rules/config', { overspend: { mode: 'auto', pct: 150, accountCap: 0 }, guard: { stop: false, maxPerDay: 1, maxBudgetUp: 30, protect: 'Thương hiệu' } });
  assert.equal(cfg.config.guard.maxPerDay, 1);
  assert.equal((await post('/api/rules/config', { guard: { maxPerDay: 500 } })).code, 400);
  const today = vnDate();
  ads(today, '1', 'Thương hiệu MMS', 400_000, 100_000);   // vượt nhưng được bảo vệ
  ads(today, '2', 'Dịch vụ SEO', 400_000, 100_000);        // vượt → tự dừng (thao tác 1)
  ads(today, '3', 'Thiết kế web', 400_000, 100_000);       // vượt → hết lượt trong ngày
  await server.root.run(() => server.root.rules.tick());
  const rows = Object.fromEntries(db.prepare("SELECT campaign_id, status, auto, reason FROM rule_actions WHERE rule = 'overspend'").all().map((r) => [r.campaign_id, r]));
  assert.equal(rows['1'].status, 'pending'); assert.match(rows['1'].reason, /không cho tự động/);
  assert.equal(rows['2'].status, 'approved'); assert.equal(rows['2'].auto, 1);
  assert.equal(rows['3'].status, 'pending'); assert.match(rows['3'].reason, /đủ 1 thao tác/);
  const st = await (await fetch(base + '/api/rules', { headers: { cookie } })).json();
  assert.equal(st.autoToday, 1);
  // Dừng khẩn cấp
  cfg = await post('/api/rules/config', { guard: { stop: true, maxPerDay: 10, maxBudgetUp: 30, protect: '' } });
  assert.equal(cfg.config.guard.stop, true);
  ads(today, '4', 'Remarketing', 400_000, 100_000);
  await server.root.run(() => server.root.rules.tick());
  const r4 = db.prepare("SELECT * FROM rule_actions WHERE campaign_id = '4'").get();
  assert.equal(r4.status, 'pending'); assert.match(r4.reason, /Dừng mọi thao tác tự động/);
  await post('/api/rules/config', { overspend: { mode: 'suggest', pct: 150, accountCap: 0 }, guard: { stop: false, maxPerDay: 5, maxBudgetUp: 30, protect: '' } });
});

test('cụm từ lãng phí → đề xuất phủ định khớp chính xác, duyệt → vào hàng chờ phủ định', async () => {
  const ins = db.prepare('INSERT INTO search_terms_daily VALUES (?,?,?,?,?,?,?,?,?,?)');
  const d = vnDate(Date.now() - 2 * 86400_000);
  ins.run(d, 'seo là gì', '2', 'Dịch vụ SEO', '20', 'SEO', 100, 6, 40_000, 0);
  ins.run(d, 'dịch vụ seo giá rẻ hà nội', '2', 'Dịch vụ SEO', '20', 'SEO', 300, 25, 700_000, 0);
  ins.run(d, 'dịch vụ seo', '2', 'Dịch vụ SEO', '20', 'SEO', 900, 60, 1_500_000, 5);
  db.prepare('INSERT OR REPLACE INTO search_terms VALUES (?,?,?,?,?,?,?,?,?,?)').run('dịch vụ seo', '2', 'Dịch vụ SEO', '20', 'SEO', 900, 60, 1_500_000, 5, Date.now());
  await post('/api/rules/config', { waste: { mode: 'suggest', minCost: 200_000, maxItems: 10 } });
  await server.root.run(() => server.root.rules.tick());
  const a = db.prepare("SELECT * FROM rule_actions WHERE kind = 'negative'").get();
  assert.ok(a, 'có đề xuất phủ định');
  assert.equal(a.status, 'pending');
  const items = JSON.parse(a.params).items.map((x) => x.text).sort();
  assert.deepEqual(items, ['dịch vụ seo giá rẻ hà nội', 'seo là gì'], 'từ rác dù rẻ + từ tốn nhiều; không đụng từ ra đơn');
  // Chạy lại không tạo trùng
  await server.root.run(() => server.root.rules.tick());
  assert.equal(db.prepare("SELECT COUNT(*) n FROM rule_actions WHERE kind = 'negative'").get().n, 1);
  const r = await post(`/api/rules/${a.id}/approve`, {});
  assert.equal(r.status, 'done'); assert.match(r.message, /2 từ phủ định/);
  const q = db.prepare("SELECT text, match_type, status FROM neg_queue ORDER BY text").all();
  assert.deepEqual(q.map((x) => [x.text, x.match_type, x.status]), [['dịch vụ seo giá rẻ hà nội', 'EXACT', 'approved'], ['seo là gì', 'EXACT', 'approved']]);
  // Script không nhận việc "negative" trong hàng chờ quy tắc (đi đường phủ định riêng)
  assert.equal(server.root.rules.scriptQueue().some((x) => x.kind === 'negative'), false);
  await server.root.run(() => server.root.rules.tick());
  assert.equal(db.prepare("SELECT COUNT(*) n FROM rule_actions WHERE kind = 'negative'").get().n, 1, 'đã phủ định thì không đề xuất lại');
});

test('57. dự báo cuối tháng: lead, chi phí/lead, so tháng trước, kịch bản', async () => {
  const DAY = 86400_000, now = Date.now();
  for (let i = 1; i <= 10; i++) {
    ads(vnDate(now - i * DAY), '9', 'Dự báo', 1_000_000, 1_000_000);
    db.prepare("INSERT INTO leads (created_at, name, phone, quality, status) VALUES (?,?,?,'ok','new')").run(now - i * DAY + 3600_000, 'K' + i, '0911000' + String(i).padStart(3, '0'));
  }
  const f = server.root.run(() => server.root.budget.forecast(now));
  assert.equal(f.hasData, true);
  assert.ok(f.cur.leads >= f.cur.leadsMtd);
  assert.equal(f.cur.leadRate > 0, true);
  if (f.remaining >= 3) assert.equal(f.scenarios.length, 3);
  const r = await (await fetch(base + '/api/opt/budget', { headers: { cookie } })).json();
  assert.ok(r.forecast && r.forecast.cur);
});
