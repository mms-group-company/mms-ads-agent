// Đơn mua hàng có mã đơn (t.js gửi event_id "o:<mã>"): quy tắc trùng DÙNG CHUNG ở tiếp nhận, đánh dấu trùng, báo cáo, dọn dữ liệu
// và cảnh báo — 2 đơn khác mã cùng phiên cách nhau 500 ms đều được giữ; gửi lặp cùng mã chỉ tính 1 lần.
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.EXPECTED_TIMEZONES = 'Asia/Ho_Chi_Minh';
const { openDb } = await import('../src/db.js');
const { makeCollector } = await import('../src/collector.js');
const { makeConvList } = await import('../src/convlist.js');
const { purgeBadData } = await import('../src/edgerepair.js');
const { integrityIssues } = await import('../src/integrity.js');
const { twinRestorePreview, TWIN_RESTORE_SQL } = await import('../src/twinrestore.js');

const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1';
const V = { ip: '113.161.1.2', userAgent: UA };
const URL0 = 'https://shop.vn/gio-hang/?gclid=G1';
const count = (db) => db.prepare('SELECT COUNT(*) n FROM conversions').get().n;

function twoOrders() {
  const db = openDb(':memory:'), c = makeCollector(db), t0 = Date.now() - 3600_000;
  c.handle({ type: 'pv', sid: 's1', pid: 'p1', vid: 'v1', url: URL0, gclid: 'G1' }, V, t0);
  const a = c.handle({ type: 'conv', sid: 's1', vid: 'v1', name: 'purchase', value: 500000, eid: 'o:DH1001' }, V, t0 + 60_000);
  const b = c.handle({ type: 'conv', sid: 's1', vid: 'v1', name: 'purchase', value: 300000, eid: 'o:DH1002' }, V, t0 + 60_500);
  return { db, c, t0, a, b };
}

test('Tiếp nhận: 2 đơn khác mã cùng phiên cách 500 ms → giữ cả 2; gửi lặp cùng mã → chỉ 1', () => {
  const { db, c, t0, a, b } = twoOrders();
  assert.ok(!a.duplicate && !b.duplicate);
  assert.equal(count(db), 2);
  const r = c.handle({ type: 'conv', sid: 's1', vid: 'v1', name: 'purchase', value: 500000, eid: 'o:DH1001' }, V, t0 + 60_700);
  assert.equal(r.duplicate, true);
  assert.equal(count(db), 2);
  // Không có mã đơn, ngay sau 1 đơn có mã → không bị coi là bản lặp của đơn có mã
  c.handle({ type: 'conv', sid: 's1', vid: 'v1', name: 'purchase', value: 1, eid: 'x1' }, V, t0 + 60_800);
  assert.equal(count(db), 3);
});

test('Đánh dấu trùng + báo cáo: 2 đơn khác mã đều hợp lệ, giá trị cộng đủ, chi tiết không gọi là bản trùng', () => {
  const { db, t0 } = twoOrders();
  const cl = makeConvList({ db });
  assert.equal(cl.markDups(), 0, 'không đánh dấu đơn khác mã là trùng');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM conversions WHERE uploaded_to_ads = 2').get().n, 0);
  const R = { since: t0 - 1000, until: Date.now(), from: '2000-01-01', to: '2100-01-01' };
  const S = cl.list(R).summary;
  assert.equal(S.total, 2); assert.equal(S.dup, 0); assert.equal(S.valid, 2); assert.equal(S.value, 800000);
  assert.equal(cl.detail(2).dup, null, 'chi tiết đơn thứ 2 không bị coi là bản trùng của đơn 1');
  // Không có mã đơn: bấm gửi 2 lần trong cùng phiên vẫn bị đánh dấu như trước
  db.prepare("INSERT INTO conversions (session_id, visitor_id, ip, name, created_at) VALUES ('s1','v1',?, 'call_click', ?)").run(V.ip, t0 + 90_000);
  db.prepare("INSERT INTO conversions (session_id, visitor_id, ip, name, created_at) VALUES ('s1','v1',?, 'call_click', ?)").run(V.ip, t0 + 95_000);
  assert.equal(cl.markDups(), 1);
  assert.equal(cl.list(R).summary.dup, 1);
});

test('Dọn dữ liệu: purgeBadData không xoá đơn khác mã gần nhau; vẫn xoá bản sinh đôi không có mã', () => {
  const { db, t0 } = twoOrders();
  // bản sinh đôi thật (không có mã đơn) của 1 lần bấm gọi
  db.prepare("INSERT INTO conversions (session_id, visitor_id, ip, name, created_at) VALUES ('s1','v1',?, 'call_click', ?)").run(V.ip, t0 + 90_000);
  db.prepare("INSERT INTO conversions (session_id, visitor_id, ip, name, created_at) VALUES ('s1','v1',?, 'call_click', ?)").run(V.ip, t0 + 90_040);
  const r = purgeBadData(db);
  assert.equal(r.twinsRemoved, 1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM conversions WHERE name = 'purchase'").get().n, 2, 'cả 2 đơn được giữ');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM conversions WHERE name = 'call_click'").get().n, 1);
});

test('Cảnh báo "mã theo dõi chạy 2 lần" không đếm 2 đơn khác mã là 1 cặp trùng', () => {
  const { db } = twoOrders();
  const iss = integrityIssues(db, Date.now());
  assert.ok(!iss.some((x) => x.key === 'double_tag'));
});

test('Xem trước khôi phục (chỉ đọc) từ conversions_twin_backup: số đơn + giá trị đơn khác mã bị xoá nhầm', () => {
  const db = openDb(':memory:');
  db.exec('CREATE TABLE conversions_twin_backup AS SELECT * FROM conversions WHERE 0');
  const ins = (t, id, eid, value, name = 'purchase') => db.prepare(`INSERT INTO ${t} (id, session_id, visitor_id, name, value, created_at, event_id, gclid) VALUES (?,?,?,?,?,?,?,?)`)
    .run(id, 's1', 'v1', name, value, 1_700_000_000_000 + id, eid, 'G1');
  ins('conversions', 1, 'o:DH1', 500000);          // đơn giữ lại
  ins('conversions_twin_backup', 2, 'o:DH2', 300000); // đơn khác mã bị xoá nhầm → khôi phục được
  ins('conversions_twin_backup', 3, 'o:DH1', 500000); // cùng mã với đơn còn → đúng là trùng
  ins('conversions_twin_backup', 4, null, 0, 'call_click'); // không có mã → không tự khôi phục
  ins('conversions_twin_backup', 5, 'o:DH3', 200000); ins('conversions_twin_backup', 6, 'o:DH3', 200000); // 1 đơn lưu 2 lần → tính 1
  const before = db.prepare('SELECT COUNT(*) n FROM conversions').get().n;
  const p = twinRestorePreview(db);
  assert.equal(p.restorable, 2); assert.equal(p.restorableValue, 500000);
  assert.equal(p.sameOrder, 1); assert.equal(p.noOrder, 1); assert.equal(p.total, 5);
  assert.deepEqual(p.rows.map((r) => r.id), [2, 5]);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM conversions').get().n, before, 'không ghi gì');
  for (const q of Object.values(TWIN_RESTORE_SQL)) assert.match(q.trim(), /^SELECT/i, 'chỉ câu lệnh đọc');
  assert.equal(twinRestorePreview(openDb(':memory:')).table, false);
});
