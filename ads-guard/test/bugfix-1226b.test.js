// Kiểm thử hồi quy (đợt 2, 12/2026): lệnh đã duyệt không chạy 2 lần (API + Script), không tự bật lại chiến dịch đã tắt tay,
// khoá đăng nhập không bị người lạ lợi dụng, sale chỉ thấy số tổng của lead mình, mô phỏng ngân sách, luật click ảo 'null'.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
process.env.TRUST_PROXY = 'true'; // để giả IP người đăng nhập bằng X-Forwarded-For
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { config, tenantStore, rootConfig } = await import('../src/config.js');
const { makeSettings } = await import('../src/settings.js');
const { makeRules } = await import('../src/rules.js');
const { makeAdsChangeLog } = await import('../src/adschange.js');
const { parseFraudRules } = await import('../src/fraudrules.js');
const g = await import('../src/google.js');

const MIN = 60_000, HOUR = 3600_000, DAY = 86400_000;
const realFetch = globalThis.fetch;

let server, base, db;
before(async () => {
  db = openDb(':memory:');
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const login = (user, password, ip) => realFetch(base + '/api/auth/login', { method: 'POST',
  headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify({ user, password }) });

test('Khoá đăng nhập: người lạ gõ sai 5 lần chỉ khoá IP của họ, chủ vẫn đăng nhập được', async () => {
  assert.equal((await login('admin', 'matkhau-test-1', '9.9.9.9')).status, 200, 'chủ đăng nhập đúng từ máy quen');
  for (let i = 0; i < 5; i++) assert.equal((await login('admin', 'sai-mat-khau', '1.1.1.1')).status, 401);
  assert.equal((await login('admin', 'matkhau-test-1', '1.1.1.1')).status, 429, 'IP dò mật khẩu bị khoá');
  assert.equal((await login('admin', 'matkhau-test-1', '9.9.9.9')).status, 200, 'máy quen của chủ không bị khoá');
  assert.equal((await login('admin', 'matkhau-test-1', '2.2.2.2')).status, 200, 'máy mới vẫn vào được khi chưa bị dò từ nhiều nơi');
});

test('Sale chỉ thấy số tổng / theo chiến dịch của lead giao cho mình', async () => {
  const owner = (await login('admin', 'matkhau-test-1', '9.9.9.9')).headers.get('set-cookie').split(';')[0];
  const r = await realFetch(base + '/api/users', { method: 'POST', headers: { cookie: owner, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Tú', username: 'saletu', role: 'sale', clients: 'all', saleName: 'Tú', password: 'matkhau-tu-12', mustChange: false }) });
  assert.equal(r.status, 200);
  const now = Date.now(), ins = db.prepare("INSERT INTO leads (name, phone, source, utm_campaign, quality, status, value, assigned_to, created_at) VALUES (?, ?, 'web', ?, 'ok', ?, ?, ?, ?)");
  ins.run('A', '0911000001', 'camp-tu', 'won', 5_000_000, 'Tú', now - HOUR);
  ins.run('B', '0911000002', 'camp-hoa', 'won', 90_000_000, 'Hoa', now - HOUR);
  ins.run('C', '0911000003', 'camp-hoa', 'won', 70_000_000, 'Hoa', now - HOUR);
  ins.run('D', '0911000004', 'camp-chung', 'new', 0, null, now - HOUR);
  const sale = (await login('saletu', 'matkhau-tu-12', '3.3.3.3')).headers.get('set-cookie').split(';')[0];
  const j = await (await realFetch(base + '/api/leads?days=7', { headers: { cookie: sale } })).json();
  assert.deepEqual(j.items.map((x) => x.name).sort(), ['A', 'D']);
  assert.equal(j.stats.total, 2); assert.equal(j.stats.won, 1); assert.equal(j.stats.revenue, 5_000_000);
  assert.ok(!j.byCampaign.some((c) => /camp-hoa/.test(c.campaign)), 'không thấy chiến dịch chỉ có lead của sale khác');
  const all = await (await realFetch(base + '/api/leads?days=7', { headers: { cookie: owner } })).json();
  assert.equal(all.stats.won, 3, 'chủ vẫn thấy đủ');
});

// Google Ads API giả: đọc trạng thái / ngân sách, ghi lại lệnh đổi
function mockAds() {
  const muts = [];
  globalThis.fetch = async (url, opts = {}) => {
    url = String(url);
    if (url.includes('oauth2')) return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }));
    if (url.includes('searchStream')) return new Response(JSON.stringify([{ results: [{ campaign: { name: 'Search A', status: 'ENABLED' }, campaignBudget: { resourceName: 'customers/1/campaignBudgets/9', amountMicros: String(500000e6), explicitlyShared: false } }] }]));
    muts.push(url);
    return new Response('{}');
  };
  return muts;
}

test('Lệnh Script đang giữ (2 giờ) không bị API lấy lại sau 10 phút → không chạy 2 lần', async () => {
  g._setRetryDelays([]); g.resetTokenCache();
  const rdb = openDb(':memory:'), settings = makeSettings(rdb);
  const store = { config: rootConfig, changeLog: makeAdsChangeLog(rdb) };
  const saved = { google: { ...config.google }, ads: { ...config.ads } };
  Object.assign(config.google, { clientId: 'c', clientSecret: 's', refreshToken: 'r' });
  Object.assign(config.ads, { customerId: '1', loginCustomerId: '', developerToken: 'd', apiVersion: 'v21', mode: '' });
  try {
    const rules = makeRules({ db: rdb, settings, adsScript: { status: () => ({ connected: true, version: 7 }) } });
    assert.equal(rules.viaApi(), true);
    const id = Number(rdb.prepare(`INSERT INTO rule_actions (rule, kind, campaign_id, campaign_name, params, reason, dedupe, status, auto, created_at, decided_at)
      VALUES ('budget', 'budget', '111', 'Search A', '{"amount":700000}', 'test', 'd1', 'approved', 0, ?, ?)`).run(Date.now(), Date.now()).lastInsertRowid);
    assert.deepEqual(rules.scriptQueue({ now: Date.now() - 15 * MIN }).map((a) => a.id), [id], 'Script nhận lệnh 15 phút trước');
    let muts = mockAds();
    await tenantStore.run(store, () => rules.runApproved());
    assert.equal(muts.length, 0, 'API không chạy lại lệnh Script còn đang giữ');
    assert.equal(rdb.prepare('SELECT status FROM rule_actions WHERE id = ?').get(id).status, 'approved');
    // Script giữ quá 2 giờ mà không báo kết quả → API được làm thay
    rdb.prepare('UPDATE rule_actions SET claimed_at = ? WHERE id = ?').run(Date.now() - 2 * HOUR - MIN, id);
    muts = mockAds();
    await tenantStore.run(store, () => rules.runApproved());
    assert.equal(muts.length, 1);
    assert.equal(rdb.prepare('SELECT status FROM rule_actions WHERE id = ?').get(id).status, 'done');
  } finally {
    globalThis.fetch = realFetch;
    Object.assign(config.google, saved.google); Object.assign(config.ads, saved.ads);
  }
});

test('Hết ngày: không tự bật lại chiến dịch đã có người đổi trạng thái bằng tay sau lần tự tạm dừng', async () => {
  const rdb = openDb(':memory:'), settings = makeSettings(rdb);
  const rules = makeRules({ db: rdb, settings, adsScript: { status: () => ({ connected: false, version: 0 }) } });
  const now = Date.now(), t0 = now - 10 * HOUR;
  const pause = (cid, dedupe) => Number(rdb.prepare(`INSERT INTO rule_actions (rule, kind, campaign_id, campaign_name, params, reason, dedupe, status, auto, created_at, decided_at, done_at, resume_at)
    VALUES ('overspend', 'pause', ?, ?, '{}', 'vượt ngân sách', ?, 'done', 1, ?, ?, ?, ?)`).run(cid, 'C' + cid, dedupe, t0, t0, t0, now - MIN).lastInsertRowid);
  const p1 = pause('111', 'o1'), p2 = pause('222', 'o2'), p3 = pause('333', 'o3');
  const log = makeAdsChangeLog(rdb);
  // 111: chủ tắt / bật tay qua app sau đó; 222: đổi trên giao diện Google Ads (lịch sử thay đổi); 333: không ai đụng
  log.end(log.begin({ kind: 'status', campaignId: '111', after: { status: 'PAUSED' }, by: 'Chị Lan' }, t0 + HOUR), { ok: true }, t0 + HOUR);
  rdb.exec(`CREATE TABLE IF NOT EXISTS ads_changes (id TEXT PRIMARY KEY, at INTEGER, date TEXT, campaign_id TEXT, ad_group_id TEXT, type TEXT, op TEXT, fields TEXT, old TEXT, new TEXT,
    user TEXT, client TEXT, kind TEXT, text TEXT, item TEXT, revert TEXT, source TEXT, seen_at INTEGER)`);
  rdb.prepare("INSERT INTO ads_changes (id, at, campaign_id, client, kind) VALUES ('x1', ?, '222', 'GOOGLE_ADS_WEB_CLIENT', 'status')").run(t0 + 2 * HOUR);
  // lệnh tạm dừng của chính quy tắc (ref rule:id) không tính là "đổi tay"
  log.end(log.begin({ kind: 'status', campaignId: '333', after: { status: 'PAUSED' }, ref: `rule:${p3}` }, t0), { ok: true }, t0);
  await rules.tick(now);
  const resumed = rdb.prepare("SELECT campaign_id FROM rule_actions WHERE rule = 'resume'").all().map((r) => r.campaign_id);
  assert.deepEqual(resumed, ['333']);
  assert.ok([p1, p2, p3].every((id) => rdb.prepare('SELECT resume_at FROM rule_actions WHERE id = ?').get(id).resume_at === null), 'không xét lại lần sau');
});

test('Luật click ảo lưu "null" / "[]" → dùng mặc định, không lỗi', () => {
  const d = parseFraudRules({});
  assert.deepEqual(parseFraudRules('null'), d);
  assert.deepEqual(parseFraudRules('[]'), d);
});
