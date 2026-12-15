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
  const inf = k('conv_inflated'); assert.equal(inf.level, 'critical'); assert.match(inf.title, /420 chuyển đổi.*50 liên hệ/); assert.match(inf.detail, /900\.000 ₫/); assert.match(inf.detail, /Hành động phụ/); assert.equal(inf.href, "/measure?range=last30#doi-chieu", "link giữ đúng kỳ 30 ngày của số liệu");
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

test('Đề xuất thêm từ khóa: cần ≥ 5 click, CPA ≤ trung bình, không phải tên công ty', async () => {
  const { harvestOk } = await import('../src/rules.js');
  assert.equal(harvestOk({ term: 'ziehl abegg vietnam company limited', clicks: 9, conv: 3, cost: 100 }, 1000).ok, false);
  assert.equal(harvestOk({ term: 'cong ty tnhh thien kim', clicks: 9, conv: 3, cost: 100 }, 1000).ok, false);
  assert.match(harvestOk({ term: 'dây curoa b60', clicks: 3, conv: 2, cost: 30289 }, 116678).why, /3 click/);
  assert.match(harvestOk({ term: 'dây curoa xe xpander 2019', clicks: 6, conv: 2, cost: 293452 }, 114750).why, /CPA cao/);
  assert.equal(harvestOk({ term: 'dây curoa máy sấy electrolux', clicks: 6, conv: 2, cost: 19200 }, 114750).ok, true);
});

test('Trợ lý tuần: điểm sức khỏe trừ đúng theo lỗi, lưu theo tuần; việc tuần tự sinh, đánh dấu xong', async () => {
  const { makeCoach, weekOf } = await import('../src/coach.js');
  const db = seed(); const m = new Map(); const settings = { get: (k) => m.get(k), set: (o) => { for (const [k, v] of Object.entries(o)) m.set(k, String(v)); } };
  const sent = [];
  const today = makeToday({ db, setup });
  let t = NOW;
  const C = makeCoach({ db, settings, today, telegram: { enabled: () => true, send: async (x) => sent.push(x) }, dashUrl: () => 'https://x', now: () => t });
  const H = C.health();
  const P = Object.fromEntries(H.parts.map((p) => [p.key, p]));
  assert.ok(H.score < 60, 'tài khoản nhiều lỗi → Yếu'); assert.equal(H.grade, 'Yếu');
  assert.equal(P.measure.score, 20, 'đẩy lỗi + đếm phồng = 2 lỗi gấp'); assert.ok(P.measure.minus.some((x) => /420 chuyển đổi/.test(x.title)));
  assert.deepEqual(H.parts.map((p) => p.key), ["measure", "ads", "landing"], "4 phần (Chăm sóc khách chỉ khi bật lead)");
  assert.deepEqual(P.ads.areas, { waste: 80, bidding: 60, ads: 100 }); assert.equal(P.ads.score, 80, "Quảng cáo = trung bình có trọng số 3 mảng → tổng điểm giữ như cũ"); assert.match(H.text, /lỗi gấp.*59/); assert.equal(H.score, 59); assert.equal(H.capped, 61);
  assert.ok(!P.sales, 'chưa bật dùng số liệu lead → không chấm phần Chăm sóc khách');
  assert.ok(!C.routine().items.some((x) => x.key === 'leads'), 'không nhắc cập nhật khách khi tắt lead');
  assert.equal(C.setUseLeads(true).useLeads, true); assert.ok(C.health().parts.some((p) => p.key === 'sales')); assert.ok(C.routine().items.some((x) => x.key === 'leads'));
  C.setUseLeads(false); C.health();
  assert.equal(weekOf(Date.parse('2026-12-08T05:00:00Z')), '2026-12-07'); assert.equal(weekOf(Date.parse('2026-12-06T18:00:00Z')), '2026-12-07', 'CN 18h UTC = thứ Hai 1h VN');
  // tuần sau sửa xong upload → điểm tăng, có so sánh
  db.prepare('UPDATE conversions SET uploaded_to_ads = 1, upload_error = NULL').run(); db.prepare('UPDATE ads_daily SET conversions = 2').run();
  t = NOW + 7 * DAY; const H2 = C.health();
  assert.ok(H2.score > H.score); assert.equal(H2.delta, H2.score - H.score); assert.equal(H2.history.length, 2);
  t = NOW;
  const R = C.routine();
  const k = (key) => R.items.find((x) => x.key === key);
  assert.ok(k('critical').auto, 'đã sửa hết lỗi gấp → tự xong'); assert.ok(k('rules').n >= 1); assert.ok(k('fraud').auto, 'không IP chờ → tự xong');
  const R2 = C.setDone('rules', true); assert.equal(R2.items.find((x) => x.key === 'rules').done, true); assert.equal(R2.doneCount, 1);
  // thứ Hai 9h VN → nhắc 1 lần
  t = Date.parse('2026-12-07T02:30:00Z');
  assert.equal((await C.remind()).ok, true); assert.match(sent[0], /Điểm sức khỏe/); assert.match(sent[0], /https:\/\/x\/coach/);
  assert.equal((await C.remind()).ok, false, 'không gửi lại trong tuần');
  t = Date.parse('2026-12-08T02:30:00Z'); settings.set({ 'coach.remind': '1' }); assert.equal((await C.remind()).ok, false, 'không phải thứ Hai');
});
