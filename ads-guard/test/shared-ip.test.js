// IP dùng chung (4G nhà mạng CGNAT, wifi công ty): không chặn nhầm khách thật vì cộng dồn click của nhiều người trên 1 IP
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.EXPECTED_TIMEZONES = 'Asia/Ho_Chi_Minh';
process.env.FRAUD_THRESHOLD = '60';
const { openDb } = await import('../src/db.js');
const { makeCollector } = await import('../src/collector.js');
const { config } = await import('../src/config.js');
const { evaluateIp, evaluateRanges } = await import('../src/fraud.js');

// Mỗi khách một đời máy khác nhau (trình duyệt / màn hình khác)
const ua = (i) => `Mozilla/5.0 (Linux; Android ${10 + (i % 5)}; SM-A${100 + i}) AppleWebKit/537.36 Chrome/${120 + i} Mobile Safari/537.36`;
const scr = (i) => `${360 + i}x${780 + i}`;

function visit(c, { sid, i, ip, at, dur = 60_000, engaged = true, vid = 'V' + sid }) {
  c.handle({ type: 'pv', sid, pid: sid, vid, url: 'https://x.vn/?gclid=G' + sid, gclid: 'G' + sid, timezone: 'Asia/Ho_Chi_Minh', language: 'vi', screen: scr(i), fingerprint: 'fp' + i }, { ip, userAgent: ua(i) }, at);
  c.handle({ type: 'end', sid, pid: sid, duration_ms: dur, ...(engaged ? { touches: 8, max_scroll: 60 } : {}) }, { ip, userAgent: ua(i) }, at + dur);
}

test('10 khách thật cùng IP 4G, mỗi người 1 click (có người bấm cách nhau < 2 phút) → không bị đề xuất chặn', () => {
  const db = openDb(':memory:'), c = makeCollector(db), t0 = Date.now() - 5 * 3600_000;
  for (let i = 0; i < 10; i++) visit(c, { sid: 'k' + i, i, ip: '27.64.1.1', at: t0 + i * 90_000 });
  const e = evaluateIp(db, '27.64.1.1', Date.now());
  assert.ok(e.shared >= 10);
  assert.ok(!e.hits.some((k) => /^clicks_|rapid/.test(k)), e.reasons.join(' | '));
  assert.ok(e.score < config.fraudThreshold);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM ip_flags WHERE ip = '27.64.1.1'").get().n, 0);
});

test('IP dùng chung nhưng 1 máy click liên tục, thoát ngay → vẫn bị đề xuất, nhưng KHÔNG tự chặn', () => {
  const db = openDb(':memory:'), c = makeCollector(db), t0 = Date.now() - 5 * 3600_000;
  config.autoApproveScore = 60;
  try {
    for (let i = 0; i < 5; i++) visit(c, { sid: 'k' + i, i, ip: '27.64.2.2', at: t0 + i * 600_000 });
    for (let j = 0; j < 10; j++) visit(c, { sid: 'x' + j, i: 99, ip: '27.64.2.2', at: t0 + 3600_000 + j * 60_000, dur: 1500, engaged: false, vid: 'X' + j });
    const f = db.prepare("SELECT * FROM ip_flags WHERE ip = '27.64.2.2'").get();
    assert.ok(f, 'phải có đề xuất');
    assert.equal(f.status, 'pending', 'IP dùng chung: Sếp duyệt, không tự chặn');
    assert.ok(f.shared >= 6);
    assert.match(f.reasons, /10 click quảng cáo trong 24h từ cùng một thiết bị trên IP dùng chung/);
    assert.match(f.reasons, /IP dùng chung/);
    // Khách thật trên IP đó gửi form: chuyển đổi KHÔNG bị coi là đáng ngờ vì cờ của IP
    c.handle({ type: 'pv', sid: 'kh', pid: 'kh', vid: 'KH', url: 'https://x.vn/?gclid=GKH', gclid: 'GKH', timezone: 'Asia/Ho_Chi_Minh', language: 'vi', screen: scr(3), fingerprint: 'fp3' }, { ip: '27.64.2.2', userAgent: ua(3) }, Date.now() - 60_000);
    c.handle({ type: 'conv', sid: 'kh', pid: 'kh', name: 'form', duration_ms: 40_000, touches: 5, eid: 'e1' }, { ip: '27.64.2.2', userAgent: ua(3) }, Date.now() - 20_000);
    assert.equal(db.prepare("SELECT suspicious FROM conversions WHERE session_id = 'kh'").get().suspicious, 0);
  } finally { config.autoApproveScore = 0; }
});

test('1 máy mở ẩn danh (cookie mới mỗi lần) click 10 lần từ 1 IP → không bị coi là IP dùng chung', () => {
  const db = openDb(':memory:'), c = makeCollector(db), t0 = Date.now() - 5 * 3600_000;
  for (let j = 0; j < 10; j++) visit(c, { sid: 'x' + j, i: 7, ip: '1.2.3.4', at: t0 + j * 60_000, dur: 1500, engaged: false, vid: 'X' + j });
  const e = evaluateIp(db, '1.2.3.4', Date.now());
  assert.equal(e.shared, 0);
  assert.ok(e.hits.includes('clicks_high'));
  assert.equal(e.score, 100);
});

test('dải IP nhà mạng có nhiều thiết bị khác nhau → không đề xuất chặn cả dải; 1 máy đổi IP trong dải → có', () => {
  const db = openDb(':memory:'), c = makeCollector(db), t0 = Date.now() - 5 * 3600_000;
  // Kẻ click: 1 máy, 3 IP trong 113.161.5.0/24
  for (const ip of ['113.161.5.1', '113.161.5.2', '113.161.5.3']) for (let j = 0; j < 5; j++) visit(c, { sid: ip + j, i: 50, ip, at: t0 + j * 60_000, dur: 1200, engaged: false });
  // Cùng kiểu nhưng trong dải 4G có thêm nhiều khách thật khác máy
  for (const ip of ['27.72.104.1', '27.72.104.2', '27.72.104.3']) for (let j = 0; j < 5; j++) visit(c, { sid: ip + j, i: 51, ip, at: t0 + j * 60_000, dur: 1200, engaged: false });
  for (let i = 0; i < 6; i++) visit(c, { sid: 'kh' + i, i, ip: `27.72.104.${100 + i}`, at: t0 + i * 60_000 });
  assert.deepEqual(evaluateRanges(db), ['113.161.5.0/24']);
});
