// 1 lần bấm bị ghi 2 chuyển đổi cách nhau 20–60 ms (có khi khác IP, khác phiên): trang chạy 2 bản mã theo dõi
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.EXPECTED_TIMEZONES = 'Asia/Ho_Chi_Minh';
const { openDb } = await import('../src/db.js');
const { makeCollector } = await import('../src/collector.js');
const { makeConvList } = await import('../src/convlist.js');
const { evaluateIp } = await import('../src/fraud.js');

const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1';
const A = { ip: '152.233.15.10', userAgent: UA }, B = { ip: '152.233.68.20', userAgent: UA };
const URL0 = 'https://shop.vn/day-curoa/?gclid=G1';
const count = (db, t = 'conversions') => db.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n;

test('Cùng phiên, 2 mã sự kiện khác nhau, cách 47 ms, khác IP → chỉ ghi 1 chuyển đổi', () => {
  const db = openDb(':memory:'), c = makeCollector(db), t0 = Date.now() - 3600_000;
  c.handle({ type: 'pv', sid: 's1', pid: 'p1', vid: 'v1', url: URL0, gclid: 'G1' }, A, t0);
  c.handle({ type: 'conv', sid: 's1', vid: 'v1', name: 'call_click', eid: 'e1' }, A, t0 + 60_000);
  const r = c.handle({ type: 'conv', sid: 's1', vid: 'v1', name: 'call_click', eid: 'e2' }, B, t0 + 60_047);
  assert.equal(r.duplicate, true);
  assert.equal(count(db), 1);
  assert.equal(db.prepare("SELECT n FROM ingest_stats WHERE kind = 'reject' AND key = 'dup_click'").get().n, 1);
  // Bấm thật lần 2 sau 10 giây vẫn được ghi
  c.handle({ type: 'conv', sid: 's1', vid: 'v1', name: 'call_click', eid: 'e3' }, A, t0 + 70_000);
  assert.equal(count(db), 2);
  // Loại khác (Zalo) ngay sau bấm gọi: không phải trùng
  c.handle({ type: 'conv', sid: 's1', vid: 'v1', name: 'zalo_click', eid: 'e4' }, A, t0 + 70_100);
  assert.equal(count(db), 3);
});

test('2 bản mã theo dõi, 2 mã phiên (trình duyệt chặn sessionStorage), khác IP → gộp phiên, 1 chuyển đổi, không thành click ảo', () => {
  const db = openDb(':memory:'), c = makeCollector(db), t0 = Date.now() - 3600_000;
  c.handle({ type: 'pv', sid: 'sA', pid: 'pA', vid: 'v9', url: URL0, gclid: 'G1' }, A, t0);
  c.handle({ type: 'pv', sid: 'sB', pid: 'pB', vid: 'v9', url: URL0, gclid: 'G1' }, B, t0 + 30);
  assert.equal(count(db, 'sessions'), 1, 'phiên thứ 2 gộp vào phiên đầu');
  assert.equal(db.prepare("SELECT pageviews FROM sessions WHERE id = 'sA'").get().pageviews, 1, 'không đếm gấp đôi lượt xem trang');
  c.handle({ type: 'hb', sid: 'sB', pid: 'pB', vid: 'v9', url: URL0, duration_ms: 15000 }, B, t0 + 15_030);
  c.handle({ type: 'conv', sid: 'sA', vid: 'v9', name: 'zalo_click', eid: 'x1' }, A, t0 + 20_000);
  assert.equal(c.handle({ type: 'conv', sid: 'sB', vid: 'v9', name: 'zalo_click', eid: 'x2' }, B, t0 + 20_028).duplicate, true);
  assert.equal(count(db), 1);
  // IP thứ 2 không có phiên nào → không bị tính "cùng thiết bị nhiều IP"
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sessions WHERE ip = ?').get(B.ip).n, 0);
  // (A, B là IP edge Railway thật → nay không bao giờ bị chấm theo IP; IP khách thật đi qua CF-Connecting-IP)
  assert.equal(evaluateIp(db, A.ip, t0 + 60_000)?.hits.includes('ip_hop') ?? false, false);
});

test('Mã đơn hàng khác nhau trong 2 giây vẫn là 2 đơn; 2 tab cách xa nhau không bị gộp', () => {
  const db = openDb(':memory:'), c = makeCollector(db), t0 = Date.now() - 3600_000;
  c.handle({ type: 'pv', sid: 's1', pid: 'p1', vid: 'v1', url: 'https://shop.vn/cam-on' }, A, t0);
  c.handle({ type: 'conv', sid: 's1', vid: 'v1', name: 'purchase', eid: 'o:DH1' }, A, t0 + 1000);
  c.handle({ type: 'conv', sid: 's1', vid: 'v1', name: 'purchase', eid: 'o:DH2' }, A, t0 + 1500);
  assert.equal(count(db), 2);
  c.handle({ type: 'pv', sid: 's2', pid: 'p2', vid: 'v1', url: 'https://shop.vn/cam-on' }, A, t0 + 60_000);
  assert.equal(count(db, 'sessions'), 2);
});

test('Danh sách chuyển đổi: cặp cũ cùng thiết bị, khác phiên, cách 28 ms được đánh dấu trùng và không đẩy', () => {
  const db = openDb(':memory:'), t0 = Date.now() - 3600_000;
  const ins = db.prepare("INSERT INTO conversions (session_id, visitor_id, ip, name, gclid, created_at, suspicious, uploaded_to_ads) VALUES (?, 'v1', ?, 'zalo_click', 'G1', ?, 0, 0)");
  const a = Number(ins.run('sA', A.ip, t0).lastInsertRowid), b = Number(ins.run('sB', B.ip, t0 + 28).lastInsertRowid);
  const cl = makeConvList({ db });
  const items = cl.list({ since: t0 - 1000, until: t0 + 1000, from: '', to: '' }).items;
  assert.equal(items.find((r) => r.id === b).dup?.of, a);
  assert.equal(items.find((r) => r.id === a).dup, null);
  assert.equal(cl.detail(b).dup.of, a);
  assert.equal(cl.markDups({ at: t0 + 1000 }), 1);
  assert.equal(db.prepare('SELECT uploaded_to_ads u FROM conversions WHERE id = ?').get(b).u, 2);
});
