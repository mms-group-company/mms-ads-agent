// 🎯 Điểm click ảo chỉnh được: bật/tắt từng loại điểm, đổi số điểm / tham số, ngưỡng nghi ngờ & tự chặn, xem trước 7 ngày
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
process.env.EXPECTED_TIMEZONES = 'Asia/Ho_Chi_Minh';
const { openDb } = await import('../src/db.js');
const { makeCollector } = await import('../src/collector.js');
const { scoreSession, evaluateIp, parseFraudRules, validateFraudRules, FRAUD_SIGNALS } = await import('../src/fraud.js');
const { createServer } = await import('../src/server.js');

const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1';
const pv = (sid, extra = {}) => ({ type: 'pv', sid, pid: sid + 'p', vid: 'v' + sid, url: 'https://x.vn/', timezone: 'Asia/Ho_Chi_Minh', language: 'vi', screen: '390x844', fingerprint: 'fp-' + sid, ...extra });
function clicks(c, ip, n, t0, dur = 1500) {
  for (let i = 0; i < n; i++) {
    const sid = ip.replace(/\W/g, '') + 's' + i;
    c.handle(pv(sid, { gclid: 'G' + sid, fingerprint: 'fp' + ip }), { ip, userAgent: UA }, t0 + i * 60_000);
    c.handle({ type: 'end', sid, pid: sid + 'p', duration_ms: dur }, { ip, userAgent: UA }, t0 + i * 60_000 + dur);
  }
}

test('Bộ điểm mặc định giữ nguyên điểm cũ; bật/tắt và đổi điểm, tham số có tác dụng', () => {
  const D = parseFraudRules('');
  assert.deepEqual(Object.keys(D), FRAUD_SIGNALS.map((s) => s.k));
  assert.equal(D.webdriver.pts, 60); assert.equal(D.clicks_mid.n, 5); assert.equal(D.night.on, false);
  const bot = { user_agent: 'Mozilla/5.0 HeadlessChrome/120', webdriver: 1, gclid: 'g', language: 'vi', timezone: 'Asia/Ho_Chi_Minh', ended: 1, duration_ms: 20000, touches: 3 };
  assert.equal(scoreSession(bot, Date.now(), D).score, 100);
  const R = parseFraudRules({ webdriver: { on: false, pts: 60 }, bot_ua: { on: true, pts: 25 } });
  const r = scoreSession(bot, Date.now(), R);
  assert.equal(r.score, 25); assert.deepEqual(r.hits, ['bot_ua']); assert.match(r.reasons[0], /^\+25 /);
  // Thoát nhanh: đổi số giây
  const quick = { user_agent: UA, gclid: 'g', language: 'vi', timezone: 'Asia/Ho_Chi_Minh', ended: 1, duration_ms: 5000 };
  assert.deepEqual(scoreSession(quick, Date.now(), D).hits, ['bounce_slow']);
  assert.deepEqual(scoreSession(quick, Date.now(), parseFraudRules({ bounce_fast: { on: true, pts: 30, sec: 6 } })).hits, ['bounce_fast']);
  // Click nửa đêm (mặc định tắt)
  const night = { ...quick, duration_ms: 60000, touches: 5, started_at: Date.parse('2026-12-10T02:30:00+07:00') };
  assert.equal(scoreSession(night, Date.now(), D).score, 0);
  assert.equal(scoreSession(night, Date.now(), parseFraudRules({ night: { on: true, pts: 20, from: 0, to: 5 } })).score, 20);
  // Giá trị sai bị từ chối khi lưu
  assert.throws(() => validateFraudRules({ webdriver: { on: true, pts: 150 } }), /0 đến 100/);
  assert.throws(() => validateFraudRules({ clicks_low: { on: true, pts: 25, n: 6 } }), /tăng dần/);
  assert.throws(() => validateFraudRules({ night: { on: true, pts: 10, from: 6, to: 5 } }), /giờ bắt đầu/);
});

test('Điểm theo IP dùng mức click và điểm đã chỉnh', () => {
  const db = openDb(':memory:'), c = makeCollector(db), t0 = Date.now() - 3600_000;
  clicks(c, '1.2.3.4', 4, t0, 20000);
  const D = parseFraudRules('');
  const a = evaluateIp(db, '1.2.3.4', Date.now(), D);
  assert.ok(a.hits.includes('clicks_low')); assert.ok(!a.hits.includes('clicks_mid'));
  const b = evaluateIp(db, '1.2.3.4', Date.now(), parseFraudRules({ clicks_low: { on: true, pts: 25, n: 2 }, clicks_mid: { on: true, pts: 50, n: 4 } }));
  assert.ok(b.hits.includes('clicks_mid')); assert.ok(b.score >= 50);
  const off = evaluateIp(db, '1.2.3.4', Date.now(), parseFraudRules({ clicks_low: { on: false, pts: 25 }, rapid: { on: false, pts: 15 } }));
  assert.ok(!off.hits.includes('clicks_low')); assert.ok(off.score < a.score);
});

test('API: xem trước, lưu ngưỡng + bộ điểm, IP mới chấm theo điểm đã lưu', async () => {
  const db = openDb(':memory:');
  const server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const cookie = (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) })).headers.get('set-cookie').split(';')[0];
    const post = (p, b) => fetch(base + p, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(async (r) => ({ status: r.status, j: await r.json() }));
    const S = await (await fetch(base + '/api/protect/scoring', { headers: { cookie } })).json();
    assert.equal(S.threshold, 60); assert.equal(S.rules.clicks_high.pts, 70); assert.ok(S.signals.find((x) => x.k === 'night').params.includes('from'));
    // 2 IP: 4 click thoát ngay (nghi), 2 click ở lâu (sạch)
    const c = makeCollector(db), t0 = Date.now() - 2 * 3600_000;
    clicks(c, '5.5.5.5', 4, t0); clicks(c, '6.6.6.6', 2, t0, 30000);
    const p1 = (await post('/api/protect/scoring/preview', { threshold: 60, auto: 0 })).j;
    assert.equal(p1.ips, 2); assert.equal(p1.cur.flag, p1.next.flag);
    // Hạ ngưỡng + tăng điểm "click lặp lại" → chặn thêm
    const strict = { ...S.rules, clicks_low: { ...S.rules.clicks_low, n: 2, pts: 40 } };
    const p2 = (await post('/api/protect/scoring/preview', { threshold: 30, auto: 0, rules: strict })).j;
    assert.ok(p2.next.flag > p1.next.flag); assert.equal(p2.added, p2.next.flag - p2.cur.flag); assert.ok(p2.signals.clicks_low >= 1);
    assert.equal((await post('/api/protect/scoring', { threshold: 60, auto: 55 })).status, 400); // tự chặn < ngưỡng
    assert.equal((await post('/api/protect/scoring', { threshold: 60, auto: 40 })).status, 400); // tự chặn < 50
    const sv = await post('/api/protect/scoring', { threshold: 45, auto: 85, ranges: false, rangeMin: 4, rules: strict });
    assert.equal(sv.status, 200);
    assert.equal(sv.j.scoring.threshold, 45); assert.equal(sv.j.scoring.auto, 85); assert.equal(sv.j.scoring.rangeMin, 4); assert.equal(sv.j.scoring.ranges, false);
    assert.equal(sv.j.scoring.rules.clicks_low.n, 2); assert.equal(sv.j.status.current.threshold, 45);
    const S2 = await (await fetch(base + '/api/protect/scoring', { headers: { cookie } })).json();
    assert.equal(S2.rules.clicks_low.pts, 40);
    assert.ok(S2.myIp, 'trả IP hiện tại để nút "Thêm IP của tôi"');
    // IP không bao giờ chặn + múi giờ: chỉnh ở trang Chống click ảo (trước ở Cài đặt)
    const strictLow = { threshold: 30, auto: 0, rules: strict };
    const pw = (await post('/api/protect/scoring/preview', { ...strictLow, whitelist: '5.5.5.5' })).j;
    assert.equal(pw.ips, 2); assert.ok(!pw.top.some((x) => x.ip === '5.5.5.5'), 'xem trước bỏ qua IP trong danh sách không chặn');
    assert.equal((await post('/api/protect/scoring', { whitelist: '1.2.3.4; drop table' })).status, 400);
    const sw = await post('/api/protect/scoring', { whitelist: '1.2.3.4, 2001:db8::1', timezones: 'Asia/Ho_Chi_Minh, Asia/Bangkok' });
    assert.equal(sw.status, 200);
    assert.equal(sw.j.scoring.whitelist, '1.2.3.4, 2001:db8::1'); assert.equal(sw.j.scoring.timezones, 'Asia/Ho_Chi_Minh, Asia/Bangkok');
    assert.equal(sw.j.scoring.threshold, 45, 'không gửi ngưỡng thì giữ nguyên');
    assert.equal(db.prepare("SELECT value FROM settings WHERE key = 'whitelistIps'").get()?.value, '1.2.3.4,2001:db8::1');
  } finally { server.close(); }
});
