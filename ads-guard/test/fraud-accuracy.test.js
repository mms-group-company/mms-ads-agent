// Độ chính xác chống click ảo: dấu vân tay trùng giữa nhiều người, đếm theo click (không theo phiên),
// chỉ tính phiên trong giai đoạn IP bị gắn cờ, hồ sơ hoàn tiền / thống kê theo kênh khớp bảng điều khiển.
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.EXPECTED_TIMEZONES = 'Asia/Ho_Chi_Minh';
process.env.FRAUD_THRESHOLD = '60';
const { openDb } = await import('../src/db.js');
const { makeCollector } = await import('../src/collector.js');
const { evaluateIp, FP_COMMON } = await import('../src/fraud.js');
const { summary } = await import('../src/api.js');
const { makeSettings } = await import('../src/settings.js');
const { makeProtect } = await import('../src/protect.js');
const { makeRange, vnDate } = await import('../src/range.js');

const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1';
const AND = 'Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36';
const D = 86400_000;

// 1 khách: bấm quảng cáo, ở lại 60 giây, có chạm / cuộn
function realVisit(c, { sid, vid, ip, fp, ua, gclid = 'G' + sid, at }) {
  c.handle({ type: 'pv', sid, pid: sid, vid, url: 'https://x.vn/?gclid=' + gclid, gclid, timezone: 'Asia/Ho_Chi_Minh', language: 'vi', screen: '390x844', fingerprint: fp }, { ip, userAgent: ua }, at);
  c.handle({ type: 'end', sid, pid: sid, duration_ms: 60_000, touches: 10, max_scroll: 70 }, { ip, userAgent: ua }, at + 60_000);
}

test('3 khách thật khác nhau cùng đời iPhone (trùng dấu vân tay), 3 IP → KHÔNG bị cộng "1 thiết bị đổi IP"', () => {
  const db = openDb(':memory:'), c = makeCollector(db), t0 = Date.now() - 3 * 3600_000;
  ['113.1.1.1', '113.2.2.2', '113.3.3.3'].forEach((ip, i) => realVisit(c, { sid: 'r' + i, vid: 'V' + i, ip, fp: 'iphone15', ua: IOS, at: t0 + i * 600_000 }));
  const e = evaluateIp(db, '113.3.3.3', Date.now());
  assert.ok(!e.hits.includes('ip_hop'), e.reasons.join(' | '));
  assert.equal(e.score, 0);
});

test('dấu vân tay Android phổ biến (nhiều cookie khác nhau) → không dùng để nhận diện thiết bị', () => {
  const db = openDb(':memory:'), c = makeCollector(db), t0 = Date.now() - 20 * 3600_000;
  for (let i = 0; i < FP_COMMON; i++) realVisit(c, { sid: 'a' + i, vid: 'A' + i, ip: `14.0.${i}.9`, fp: 'samsung-a54', ua: AND, at: t0 + i * 600_000 });
  const e = evaluateIp(db, '14.0.0.9', Date.now());
  assert.ok(!e.hits.includes('ip_hop'), e.reasons.join(' | '));
});

test('đổi IP vẫn bị bắt: cùng cookie qua 3 IP (kể cả iPhone), hoặc dấu vân tay riêng qua 3 IP dù xoá cookie', () => {
  const db = openDb(':memory:'), c = makeCollector(db), t0 = Date.now() - 3 * 3600_000;
  ['27.1.1.1', '27.2.2.2', '27.3.3.3'].forEach((ip, i) => realVisit(c, { sid: 'i' + i, vid: 'SAME', ip, fp: 'iphone15', ua: IOS, at: t0 + i * 600_000 }));
  assert.ok(evaluateIp(db, '27.3.3.3', Date.now()).hits.includes('ip_hop'), 'cùng cookie → cùng thiết bị');
  ['42.1.1.1', '42.2.2.2', '42.3.3.3'].forEach((ip, i) => realVisit(c, { sid: 'k' + i, vid: 'X' + i, ip, fp: 'pc-hiem', ua: AND, at: t0 + i * 600_000 }));
  assert.ok(evaluateIp(db, '42.3.3.3', Date.now()).hits.includes('ip_hop'), 'dấu vân tay riêng → cùng thiết bị dù đổi cookie');
});

test('"thiết bị bị chặn quay lại": người khác cùng đời iPhone không bị dính; đúng cookie đó thì có', () => {
  const db = openDb(':memory:'), c = makeCollector(db), t0 = Date.now() - 5 * 3600_000;
  realVisit(c, { sid: 'bad', vid: 'DOI-THU', ip: '9.9.9.9', fp: 'iphone15', ua: IOS, at: t0 });
  db.prepare("INSERT INTO ip_flags (ip, score, reasons, status, kind, first_seen, last_seen) VALUES ('9.9.9.9', 90, '[]', 'pushed', 'ip', ?, ?)").run(t0, t0);
  realVisit(c, { sid: 'kh', vid: 'KHACH', ip: '5.5.5.5', fp: 'iphone15', ua: IOS, at: t0 + 3600_000 });
  assert.ok(!evaluateIp(db, '5.5.5.5', Date.now()).hits.includes('returning'));
  realVisit(c, { sid: 'back', vid: 'DOI-THU', ip: '6.6.6.6', fp: 'iphone15', ua: IOS, at: t0 + 7200_000 });
  assert.ok(evaluateIp(db, '6.6.6.6', Date.now()).hits.includes('returning'));

  // Phán quyết cho t.js: dấu vân tay iPhone trùng IP bị chặn không làm khách khác bị đánh dấu click ảo
  const p = makeProtect({ db, settings: makeSettings(db), ipBlocks: null, adsScript: null });
  assert.equal(p.verdict({ vid: 'KHACH', fp: 'iphone15', ip: '5.5.5.5', ua: IOS }).b, 0);
  db.prepare("INSERT INTO sessions (id, visitor_id, ip, fingerprint, user_agent, gclid, started_at, last_seen_at) VALUES ('pc', 'PC', '9.9.9.9', 'pc-rieng', ?, 'GPC', ?, ?)").run(AND, t0, t0);
  assert.equal(p.verdict({ vid: 'PC2', fp: 'pc-rieng', ip: '7.7.7.7', ua: AND }).b, 1, 'dấu vân tay riêng vẫn dùng được');
});

// Phiên thô: không qua collector để kiểm soát chính xác dữ liệu cũ (t.js cũ mở phiên mới mỗi lần tải lại trang)
const raw = (db, id, { ip, gclid, at, score = 0, reasons = [] }) => db.prepare(`INSERT INTO sessions (id, visitor_id, ip, gclid, landing_url, started_at, last_seen_at, fraud_score, fraud_reasons, duration_ms, device, user_agent)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, 'v' + id, ip, gclid, 'https://x.vn/?gclid=' + gclid, at, at + 2000, score, JSON.stringify(reasons), 2000, 'mobile', AND);

test('bảng điều khiển: đếm theo click (tải lại trang không nhân đôi), chỉ tính phiên trong giai đoạn IP bị gắn cờ', () => {
  const db = openDb(':memory:'), now = Date.now();
  // Click điểm cao, trang bị tải lại 2 lần → 3 phiên cùng 1 gclid = 1 click
  raw(db, 'a1', { ip: '1.1.1.1', gclid: 'GA', at: now - 3 * 3600_000, score: 90 });
  raw(db, 'a2', { ip: '1.1.1.1', gclid: 'GA', at: now - 3 * 3600_000 + 5000, score: 90 });
  raw(db, 'a3', { ip: '1.1.1.1', gclid: 'GA', at: now - 3 * 3600_000 + 9000, score: 90 });
  // IP 2.2.2.2: khách thật 10 ngày trước (trước khi IP bị nghi), rồi 2 click ảo 2 giờ trước
  raw(db, 'b0', { ip: '2.2.2.2', gclid: 'GB0', at: now - 10 * D });
  raw(db, 'b1', { ip: '2.2.2.2', gclid: 'GB1', at: now - 2 * 3600_000 });
  raw(db, 'b2', { ip: '2.2.2.2', gclid: 'GB2', at: now - 2 * 3600_000 + 60_000 });
  db.prepare("INSERT INTO ip_flags (ip, score, reasons, status, kind, first_seen, last_seen) VALUES ('2.2.2.2', 70, '[\"+70 Rất nhiều click\"]', 'pending', 'ip', ?, ?)").run(now - 2 * 3600_000, now - 2 * 3600_000 + 62_000);
  raw(db, 'c1', { ip: '3.3.3.3', gclid: 'GC', at: now - 3600_000 });
  db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, clicks, cost, invalid_clicks) VALUES (?, '1', 'C', 10, 1000000, 0)").run(vnDate(now));
  const k = summary(db, 30).kpi;
  assert.equal(k.trackedAdSessions, 5, 'GA, GB0, GB1, GB2, GC');
  assert.equal(k.suspiciousAdSessions, 3, 'GA (điểm cao) + GB1, GB2 (trong giai đoạn IP bị gắn cờ); GB0 là khách thật trước đó');
  assert.equal(k.estWasted, 3 * 100_000);

  // Hồ sơ hoàn tiền & thống kê theo kênh: cùng cách tính
  const p = makeProtect({ db, settings: makeSettings(db), ipBlocks: null, adsScript: null });
  const R = makeRange(vnDate(now - 30 * D), vnDate(now));
  const rf = p.refund(R);
  assert.equal(rf.clicks, 3);
  assert.deepEqual(rf.top, [{ ip: '2.2.2.2', n: 2 }, { ip: '1.1.1.1', n: 1 }]);
  assert.match(p.refundCsv(R), /IP: \+70 Rất nhiều click/, 'click thuộc IP bị gắn cờ có lý do từ IP');
  const g = p.channels(R).items.find((x) => x.channel === 'google_ads');
  assert.equal(g.visits, 5); assert.equal(g.fraud, 3);
});

test('thống kê theo kênh không đếm lố sang ngày sau khoảng chọn', () => {
  const db = openDb(':memory:'), now = Date.now();
  const yest = vnDate(now - D);
  raw(db, 'x1', { ip: '4.4.4.4', gclid: 'GX1', at: Date.parse(yest + 'T10:00:00+07:00'), score: 90 });
  raw(db, 'x2', { ip: '4.4.4.4', gclid: 'GX2', at: Date.parse(vnDate(now) + 'T00:30:00+07:00'), score: 90 });
  const p = makeProtect({ db, settings: makeSettings(db), ipBlocks: null, adsScript: null });
  const g = p.channels(makeRange(yest, yest)).items.find((x) => x.channel === 'google_ads');
  assert.equal(g.visits, 1);
});

test('[UI] t.js: tải lại trang có gclid giữ nguyên phiên; click quảng cáo mới (gclid khác) mới mở phiên mới', async (t) => {
  const { uiRun } = await import('./ui.js');
  const fs = await import('node:fs');
  const TJS = fs.readFileSync(new URL('../public/t.js', import.meta.url), 'utf8');
  await uiRun(t, async (newPage) => {
    const page = await newPage(), pvs = [];
    await page.route('http://site.test/**', (r) => {
      const u = new URL(r.request().url());
      if (u.pathname === '/t.js') return r.fulfill({ contentType: 'application/javascript', body: TJS });
      if (u.pathname === '/collect') { try { const e = JSON.parse(r.request().postData()); if (e.type === 'pv') pvs.push(e); } catch { /* bỏ */ } return r.fulfill({ status: 204 }); }
      return r.fulfill({ contentType: 'text/html', body: '<!doctype html><body>Trang<script src="/t.js"></script></body>' });
    });
    await page.goto('http://site.test/?gclid=AAA'); await page.waitForTimeout(200);
    await page.reload(); await page.waitForTimeout(200);
    await page.goto('http://site.test/gia'); await page.waitForTimeout(200);
    await page.goto('http://site.test/?gclid=BBB'); await page.waitForTimeout(200);
    assert.equal(pvs.length, 4);
    assert.equal(pvs[1].sid, pvs[0].sid, 'tải lại = cùng click → cùng phiên');
    assert.equal(pvs[2].sid, pvs[0].sid, 'xem trang khác → cùng phiên');
    assert.notEqual(pvs[3].sid, pvs[0].sid, 'click quảng cáo mới → phiên mới');
  });
});

test('CSV hồ sơ hoàn tiền: ô bắt đầu bằng + / = không bị Excel hiểu là công thức (lý do "+30 …", gclid do khách đặt)', () => {
  const db = openDb(':memory:'), now = Date.now();
  raw(db, 'x1', { ip: '8.8.8.8', gclid: '=HYPERLINK("https://evil","x")', at: now - 3600_000, score: 90, reasons: ['+30 Click quảng cáo rời trang ngay'] });
  db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, clicks, cost, invalid_clicks) VALUES (?, '1', 'C', 10, 1000000, 0)").run(vnDate(now));
  const p = makeProtect({ db, settings: makeSettings(db), ipBlocks: null, adsScript: null });
  const csv = p.refundCsv(makeRange(vnDate(now - 30 * D), vnDate(now)));
  assert.doesNotMatch(csv, /(^|,)"[=+@]/m, csv);
  assert.match(csv, /"'\+30 Click quảng cáo/);
});
