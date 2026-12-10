// Bảo mật tracking: IP thật sau proxy, mã click giả trong chuyển đổi, click dồn dập gbraid, /collect nhận JSON hỏng
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.EXPECTED_TIMEZONES = 'Asia/Ho_Chi_Minh';
process.env.FRAUD_THRESHOLD = '60';
process.env.TRUST_PROXY = 'true';
process.env.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { makeCollector } = await import('../src/collector.js');
const { evaluateIp } = await import('../src/fraud.js');
const { pickClientIp } = await import('../src/clientip.js');
const { createServer } = await import('../src/server.js');

const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1';
const pv = (sid, extra = {}) => ({ type: 'pv', sid, pid: sid + 'p', vid: 'v' + sid, url: 'https://x.vn/', timezone: 'Asia/Ho_Chi_Minh', language: 'vi', screen: '390x844', fingerprint: 'fp-' + sid, ...extra });

test('IP khách: không tin phần X-Forwarded-For do trình duyệt tự ghi', () => {
  const on = { trustProxy: true };
  // Proxy (Railway / Nginx) thêm IP thật vào CUỐI; phần đầu là khách tự ghi
  assert.equal(pickClientIp({ 'x-forwarded-for': '1.1.1.1, 203.0.113.9' }, '10.0.0.2', on), '203.0.113.9');
  assert.equal(pickClientIp({ 'x-forwarded-for': '203.0.113.9' }, '10.0.0.2', on), '203.0.113.9');
  // Proxy nội bộ của nhà cung cấp phía sau → bỏ qua IP nội bộ
  assert.equal(pickClientIp({ 'x-forwarded-for': '1.1.1.1, 203.0.113.9, 10.1.2.3' }, '10.0.0.2', on), '203.0.113.9');
  // 2 proxy của mình
  assert.equal(pickClientIp({ 'x-forwarded-for': '1.1.1.1, 203.0.113.9, 198.51.100.7' }, '10.0.0.2', { trustProxy: true, hops: 2 }), '203.0.113.9');
  // CF-Connecting-IP / X-Real-IP giả không còn được tin khi không đi qua Cloudflare
  assert.equal(pickClientIp({ 'cf-connecting-ip': '8.8.8.8', 'x-real-ip': '8.8.4.4', 'x-forwarded-for': '203.0.113.9' }, '10.0.0.2', on), '203.0.113.9');
  // Đi qua Cloudflare thật → dùng CF-Connecting-IP
  assert.equal(pickClientIp({ 'cf-connecting-ip': '203.0.113.50', 'x-forwarded-for': '1.1.1.1, 162.158.1.2' }, '10.0.0.2', on), '203.0.113.50');
  // Nginx chỉ đặt X-Real-IP
  assert.equal(pickClientIp({ 'x-real-ip': '203.0.113.9' }, '127.0.0.1', on), '203.0.113.9');
  // Có cổng / IPv6 trong ngoặc / rác
  assert.equal(pickClientIp({ 'x-forwarded-for': '203.0.113.9:5555' }, '10.0.0.2', on), '203.0.113.9');
  assert.equal(pickClientIp({ 'x-forwarded-for': '[2001:db8::1]:443' }, '10.0.0.2', on), '2001:db8::1');
  assert.equal(pickClientIp({ 'x-forwarded-for': 'abc, <script>' }, '::ffff:198.51.100.1', on), '198.51.100.1');
  // Không bật TRUST_PROXY → bỏ qua mọi header
  assert.equal(pickClientIp({ 'x-forwarded-for': '1.1.1.1', 'cf-connecting-ip': '2.2.2.2' }, '::ffff:198.51.100.1', { trustProxy: false }), '198.51.100.1');
});

test('Chuyển đổi: gclid bịa (chưa từng thấy ở lượt click nào) bị bỏ, không đẩy về Google Ads', () => {
  const db = openDb(':memory:');
  const c = makeCollector(db);
  const t0 = Date.now() - 3600_000;
  // Phiên không từ quảng cáo gửi chuyển đổi kèm gclid bịa / gbraid bịa
  c.handle(pv('a'), { ip: '203.0.113.1', userAgent: UA }, t0);
  c.handle({ type: 'conv', sid: 'a', name: 'form_submit', gclid: 'FAKE-GCLID', gbraid: 'FAKE-BRAID' }, { ip: '203.0.113.1', userAgent: UA }, t0 + 30_000);
  const r = db.prepare('SELECT gclid, gbraid, wbraid FROM conversions').get();
  assert.deepEqual({ ...r }, { gclid: null, gbraid: null, wbraid: null });

  // gclid có thật (khách click quảng cáo hôm trước, hôm nay quay lại trực tiếp) → giữ
  c.handle(pv('b', { gclid: 'REAL-1' }), { ip: '203.0.113.2', userAgent: UA }, t0 - 86400_000);
  c.handle(pv('b2'), { ip: '203.0.113.2', userAgent: UA }, t0);
  c.handle({ type: 'conv', sid: 'b2', name: 'form_submit', gclid: 'REAL-1' }, { ip: '203.0.113.2', userAgent: UA }, t0 + 30_000);
  assert.equal(db.prepare("SELECT gclid FROM conversions WHERE session_id = 'b2'").get().gclid, 'REAL-1');

  // gbraid của chính phiên (iPhone) → giữ; gclid lạ kèm theo bị bỏ, dùng mã của phiên
  c.handle(pv('c', { gbraid: 'BRAID-1' }), { ip: '203.0.113.3', userAgent: UA }, t0);
  c.handle({ type: 'conv', sid: 'c', name: 'form_submit', gclid: 'OTHER', gbraid: 'BRAID-1' }, { ip: '203.0.113.3', userAgent: UA }, t0 + 30_000);
  const rc = db.prepare("SELECT gclid, gbraid FROM conversions WHERE session_id = 'c'").get();
  assert.equal(rc.gclid, null); assert.equal(rc.gbraid, 'BRAID-1');

  // Mã lạ trên phiên quảng cáo → dùng mã của phiên
  c.handle(pv('d', { gclid: 'REAL-D' }), { ip: '203.0.113.4', userAgent: UA }, t0);
  c.handle({ type: 'conv', sid: 'd', name: 'form_submit', gclid: 'SOMEONE-ELSE' }, { ip: '203.0.113.4', userAgent: UA }, t0 + 30_000);
  assert.equal(db.prepare("SELECT gclid FROM conversions WHERE session_id = 'd'").get().gclid, 'REAL-D');

  // Lead tạo từ chuyển đổi cũng không mang gclid bịa
  const leads = [];
  const c2 = makeCollector(db, { leads: { fromConversion: (id, ev) => leads.push(ev.gclid) } });
  c2.handle(pv('e'), { ip: '203.0.113.5', userAgent: UA }, t0);
  c2.handle({ type: 'conv', sid: 'e', name: 'form_submit', gclid: 'FAKE-2', lead: { phone: '0900000000' } }, { ip: '203.0.113.5', userAgent: UA }, t0 + 30_000);
  assert.deepEqual(leads, [null]);
});

test('Click dồn dập tính cả click iPhone / ứng dụng (chỉ có gbraid / wbraid)', () => {
  const db = openDb(':memory:');
  const c = makeCollector(db);
  const t0 = Date.now() - 3600_000;
  c.handle(pv('i1', { gbraid: 'B1' }), { ip: '203.0.113.20', userAgent: UA }, t0);
  c.handle(pv('i2', { wbraid: 'W2' }), { ip: '203.0.113.20', userAgent: UA }, t0 + 30_000);
  const ev = evaluateIp(db, '203.0.113.20', t0 + 60_000);
  assert.ok(ev.reasons.some((r) => /liên tiếp trong vòng 2 phút/.test(r)), ev.reasons.join(' | '));
});

test('Chuyển đổi gửi ngay sau click (không ở lại) không được trừ điểm click ảo', () => {
  const t0 = Date.now() - 3600_000;
  const run = (stayMs) => {
    const db = openDb(':memory:');
    const c = makeCollector(db);
    for (let i = 0; i < 5; i++) {
      c.handle(pv('s' + i, { gclid: 'G' + i, fingerprint: 'same' }), { ip: '203.0.113.30', userAgent: UA }, t0 + i * 60_000);
      c.handle({ type: 'end', sid: 's' + i, pid: 's' + i + 'p', duration_ms: i === 4 ? stayMs : 1500 }, { ip: '203.0.113.30', userAgent: UA }, t0 + i * 60_000 + 1500);
    }
    // Chuyển đổi chưa bị đánh dấu nghi ngờ (gửi trước khi IP bị đề xuất chặn)
    db.prepare("INSERT INTO conversions (session_id, ip, name, created_at, suspicious) VALUES ('s4', '203.0.113.30', 'form_submit', ?, 0)").run(t0 + 4 * 60_000 + 2000);
    return evaluateIp(db, '203.0.113.30', t0 + 10 * 60_000);
  };
  const bot = run(1500), human = run(90_000);
  assert.ok(!bot.reasons.some((r) => /chuyển đổi hợp lệ/.test(r)), 'bot gửi conv ngay → không giảm điểm');
  assert.ok(human.reasons.some((r) => /chuyển đổi hợp lệ/.test(r)), 'khách ở lại → vẫn được giảm điểm');
});

let server, base, db;
before(async () => {
  db = openDb(':memory:');
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('/collect: JSON hỏng / quá lớn / không phải object → 400; IP lấy từ proxy, không phải phần khách tự ghi', async () => {
  const post = (body, headers = {}) => fetch(base + '/collect', { method: 'POST', headers: { 'content-type': 'text/plain', ...headers }, body });
  assert.equal((await post('{không phải json')).status, 400);
  assert.equal((await post('[1,2]')).status, 400);
  assert.equal((await post('null')).status, 400);
  assert.equal((await post('{"sid":"x","type":"pv","pad":"' + 'a'.repeat(20_000) + '"}')).status, 400);
  const r = await post(JSON.stringify(pv('srv1', { gclid: 'GS' })), { 'x-forwarded-for': '6.6.6.6, 203.0.113.77', 'cf-connecting-ip': '7.7.7.7' });
  assert.equal(r.status, 204);
  assert.equal(db.prepare("SELECT ip FROM sessions WHERE id = 'srv1'").get().ip, '203.0.113.77');
});
