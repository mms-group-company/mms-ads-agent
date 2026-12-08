// Kiểm tra kiểu chuyên gia trong "Việc cần làm hôm nay" + tạo khách từ lượt bấm gọi / Zalo
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { makeToday } = await import('../src/today.js');
const { makeLeads } = await import('../src/leads.js');

const NOW = Date.parse('2026-12-08T05:00:00Z'), DAY = 86400_000;
const vn = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
function seed() {
  const db = openDb(':memory:');
  const ins = db.prepare(`INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, status, impressions, clicks, cost, conversions, conv_value, invalid_clicks, budget) VALUES (?, '1', 'Curoa', 'SEARCH', 'ENABLED', 1600, 125, 1500000, 14, 0, 0, 2000000)`);
  for (let i = 1; i <= 30; i++) ins.run(vn(NOW - i * DAY)); // 45 triệu, 420 chuyển đổi Google
  const c = db.prepare("INSERT INTO conversions (session_id, ip, name, gclid, created_at, suspicious, uploaded_to_ads, upload_error) VALUES (?, '1.2.3.4', ?, ?, ?, 0, ?, ?)");
  for (let i = 0; i < 50; i++) c.run('s' + i, i % 4 ? 'zalo_click' : 'call_click', 'G' + i, NOW - (i % 6 + 1) * DAY, -1, 'error: New integrations for uploading click conversions should use the Data Manager API. Usage of ConversionUploadService.UploadClickConversions is limited to existing users.');
  db.prepare("INSERT INTO sessions (id, ip, gclid, started_at) VALUES ('s1', '1.2.3.4', 'G1', ?)").run(NOW - 2 * DAY);
  db.prepare("INSERT INTO rule_actions (rule, kind, campaign_id, campaign_name, params, reason, status, created_at) VALUES ('harvest', 'add_keyword', '1', 'Curoa', '{}', 'x', 'pending', ?)").run(NOW - 4 * DAY);
  return db;
}
const setup = { calc: () => ({ profit: 100000, close: 0.15, maxCpa: 15000 }), learning: () => ({ items: [{ name: 'Curoa', status: 'LIMITED_BY_CPC_BID_CEILING' }] }),
  lastLanding: () => ({ pages: [{ url: 'https://a.vn', issues: ['Máy chủ phản hồi chậm (4.1 giây)'] }] }) };

test('Bắt đúng các lỗi chuyên gia trên tài khoản kiểu thật', () => {
  const T = makeToday({ db: seed(), setup });
  const L = T.list(NOW), k = (key) => L.find((x) => x.key === key);
  assert.equal(k('conv_upload').level, 'critical'); assert.match(k('conv_upload').detail, /Data Manager/); assert.equal(k('conv_upload').href, '/connect');
  const inf = k('conv_inflated'); assert.equal(inf.level, 'critical'); assert.match(inf.title, /420 chuyển đổi.*50 liên hệ/); assert.match(inf.detail, /900\.000 ₫/); assert.match(inf.detail, /"Phụ"/);
  assert.match(k('profit_check').title, /15\.000 ₫.*60 lần/);
  assert.match(k('bid_ceiling').detail, /Curoa/);
  assert.match(k('lead_link').title, /50 liên hệ.*0 khách/);
  assert.match(k('lp_slow').detail, /4\.1 giây/);
  assert.match(k('rules').title, /lâu nhất 4 ngày/);
  assert.equal(L[0].level, 'critical');
});

test('Tài khoản đo lường khớp → không báo bừa', () => {
  const db = seed(); db.prepare('UPDATE ads_daily SET conversions = 2').run(); db.prepare("UPDATE conversions SET uploaded_to_ads = 1, upload_error = NULL").run();
  const L = makeToday({ db, setup: { calc: () => ({ profit: 3000000, close: 0.3, maxCpa: 900000 }), learning: () => ({ items: [] }), lastLanding: () => null } }).list(NOW);
  for (const key of ['conv_inflated', 'profit_check', 'bid_ceiling', 'lp_slow', 'conv_upload']) assert.ok(!L.some((x) => x.key === key), key);
});

test('Tạo khách từ lượt bấm gọi / Zalo: gắn mã click, chiến dịch; không tạo trùng', () => {
  const db = seed(); const L = makeLeads(db);
  const r = L.addManual({ conv_id: 2, name: 'Anh A', phone: '0901234567' }, NOW);
  const l = db.prepare('SELECT * FROM leads WHERE id = ?').get(r.id);
  assert.equal(l.gclid, 'G1'); assert.equal(l.conv_id, 2); assert.equal(l.source, 'zalo'); assert.equal(l.session_id, 's1');
  assert.throws(() => L.addManual({ conv_id: 2, name: 'B' }, NOW), /đã có khách/);
  assert.throws(() => L.addManual({ conv_id: 999, name: 'B' }, NOW), /Không tìm thấy/);
  assert.equal(db.prepare('SELECT * FROM leads WHERE id = ?').get(L.addManual({ conv_id: 5, phone: '0912345678' }, NOW).id).source, 'call');
});
