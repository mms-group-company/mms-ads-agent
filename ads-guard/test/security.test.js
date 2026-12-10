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

// ======================= P0: thứ tự chấm điểm, paid click đa kênh, IP/CIDR, khóa nhận sự kiện, giới hạn theo khách =======================
const { paidClick, validIp, validCidr, makeCidrMatcher, upsertIpFlag } = await import('../src/fraud.js');
const { makeIngestKey, GRACE_MS, ROTATE_GRACE_MS } = await import('../src/ingest.js');

test('Chấm điểm TRƯỚC khi ghi chuyển đổi: bot gửi chuyển đổi ngay sự kiện đầu tiên bị đánh dấu nghi ngờ', () => {
  const db = openDb(':memory:');
  const c = makeCollector(db);
  const t0 = Date.now() - 3600_000;
  // Sự kiện đầu tiên của phiên là "conv", trình duyệt tự động → trước đây điểm phiên còn 0 lúc ghi nên được coi là hợp lệ
  c.handle({ ...pv('bot1', { gclid: 'GB1', webdriver: true }), type: 'conv', name: 'form_submit' }, { ip: '203.0.113.60', userAgent: 'Mozilla/5.0 HeadlessChrome/120' }, t0);
  assert.equal(db.prepare("SELECT suspicious FROM conversions WHERE session_id = 'bot1'").get().suspicious, 1);
  // Khách thật vẫn hợp lệ
  c.handle(pv('ok1'), { ip: '203.0.113.61', userAgent: UA }, t0);
  c.handle({ type: 'hb', sid: 'ok1', pid: 'ok1p', duration_ms: 40_000, touches: 8, max_scroll: 60 }, { ip: '203.0.113.61', userAgent: UA }, t0 + 40_000);
  c.handle({ type: 'conv', sid: 'ok1', name: 'form_submit' }, { ip: '203.0.113.61', userAgent: UA }, t0 + 41_000);
  assert.equal(db.prepare("SELECT suspicious FROM conversions WHERE session_id = 'ok1'").get().suspicious, 0);
});

test('Nhận diện click quảng cáo mọi kênh (một hàm dùng chung)', () => {
  assert.deepEqual(paidClick({ gclid: 'G' }), { network: 'google', id: 'G' });
  assert.equal(paidClick({ wbraid: 'W' }).network, 'google');
  assert.deepEqual(paidClick({ landing_url: 'https://x.vn/?a=1&fbclid=IwAR1' }), { network: 'facebook', id: 'fbclid:IwAR1' });
  assert.equal(paidClick({ landing_url: 'https://x.vn/?ttclid=T1' }).network, 'tiktok');
  assert.equal(paidClick({ landing_url: 'https://x.vn/?msclkid=M1' }).network, 'microsoft');
  assert.deepEqual(paidClick({ id: 's9', utm_source: 'Zalo', utm_medium: 'CPC' }), { network: 'zalo', id: 'sid:s9' });
  assert.equal(paidClick({ landing_url: 'https://x.vn/?utm_source=newsletter', utm_medium: 'email' }), null);
  assert.equal(paidClick({ referrer: 'https://google.com' }), null);
});

test('Click ảo từ Facebook / TikTok cũng bị gom theo IP và đề xuất chặn', () => {
  const db = openDb(':memory:');
  const c = makeCollector(db);
  const t0 = Date.now() - 3600_000;
  for (let i = 0; i < 5; i++) {
    const sid = 'fb' + i;
    c.handle(pv(sid, { url: `https://x.vn/?fbclid=F${i}`, fingerprint: 'same' }), { ip: '203.0.113.70', userAgent: UA }, t0 + i * 60_000);
    c.handle({ type: 'end', sid, pid: sid + 'p', duration_ms: 1500 }, { ip: '203.0.113.70', userAgent: UA }, t0 + i * 60_000 + 1500);
  }
  const f = db.prepare('SELECT * FROM ip_flags WHERE ip = ?').get('203.0.113.70');
  assert.ok(f, 'phải có đề xuất chặn IP click ảo Facebook');
  assert.equal(f.ad_clicks, 5);
  assert.match(f.reasons, /5 click quảng cáo/);
  // TikTok: 2 click khác nhau trong 2 phút
  c.handle(pv('tt1', { url: 'https://x.vn/?ttclid=A' }), { ip: '203.0.113.71', userAgent: UA }, t0);
  c.handle(pv('tt2', { url: 'https://x.vn/?ttclid=B' }), { ip: '203.0.113.71', userAgent: UA }, t0 + 20_000);
  assert.ok(evaluateIp(db, '203.0.113.71', t0 + 60_000).reasons.some((r) => /liên tiếp/.test(r)));
  // Truy cập tự nhiên không bị xét
  c.handle(pv('org1', { url: 'https://x.vn/' }), { ip: '203.0.113.72', userAgent: UA }, t0);
  assert.equal(evaluateIp(db, '203.0.113.72', t0 + 60_000), null);
});

test('Kiểm tra IP / CIDR trước khi lưu và chặn', async () => {
  for (const ok of ['1.2.3.4', '2001:db8::1', '::ffff:1.2.3.4']) assert.ok(validIp(ok), ok);
  for (const bad of ['1.2.3.256', '1.2.3', 'abc', '', null, '1.2.3.4/24', '1.2.3.4; DROP']) assert.ok(!validIp(bad), String(bad));
  for (const ok of ['1.2.3.0/24', '10.0.0.0/16', '2001:db8::/64']) assert.ok(validCidr(ok), ok);
  for (const bad of ['1.2.3.0/33', '1.0.0.0/8', '0.0.0.0/0', '2001:db8::/16', '1.2.3.0/', 'x/24', '1.2.3.0/24/1']) assert.ok(!validCidr(bad), bad);
  // Dải sai không được khớp nhầm mọi IP
  const m = makeCidrMatcher(['1.2.3.0/99', 'abc/24']);
  assert.equal(m('1.2.3.4'), false);
  // Đề xuất chặn với IP rác bị bỏ
  const db = openDb(':memory:');
  assert.equal(upsertIpFlag(db, { ip: '999.1.1.1', score: 99, reasons: [], adClicks: 9, sessions: 9, firstSeen: 1, lastSeen: 2 }), false);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ip_flags').get().n, 0);
  // Lớp cuối trước khi gửi Google Ads
  const g = await import('../src/google.js');
  await assert.rejects(g.excludeIpInAds('1.2.3.4 OR 1=1'), /không hợp lệ/);
});

test('Khóa nhận sự kiện: đúng khóa nhận, sai khóa từ chối, không khóa chỉ nhận trong 24 giờ đầu, đổi khóa còn 1 giờ', () => {
  const m = new Map();
  const settings = { get: (k) => m.get(k) ?? null, set: (o) => { for (const [k, v] of Object.entries(o)) v === null ? m.delete(k) : m.set(k, String(v)); } };
  const ik = makeIngestKey(settings), t0 = 1_800_000_000_000;
  assert.equal(ik.check(undefined, t0), 'legacy', 'chưa phát khóa → nhận như cũ');
  const k1 = ik.current(t0);
  assert.match(k1, /^[0-9a-f]{24}$/);
  assert.equal(ik.current(t0 + 5), k1, 'giữ nguyên khóa');
  assert.equal(ik.check(k1, t0), 'ok');
  assert.equal(ik.check('sai', t0), false);
  assert.equal(ik.check(undefined, t0 + GRACE_MS - 1), 'legacy');
  assert.equal(ik.check(undefined, t0 + GRACE_MS), false);
  assert.equal(ik.status(t0 + GRACE_MS).enforced, true);
  const k2 = ik.rotate(t0 + GRACE_MS);
  assert.notEqual(k2, k1);
  assert.equal(ik.check(k1, t0 + GRACE_MS + ROTATE_GRACE_MS - 1), 'ok', 'khóa cũ còn dùng 1 giờ');
  assert.equal(ik.check(k1, t0 + GRACE_MS + ROTATE_GRACE_MS), false);
  assert.equal(ik.check(k2, t0 + GRACE_MS + ROTATE_GRACE_MS), 'ok');
});

test('/collect: t.js chèn khóa của đúng khách; khóa khác bị từ chối; giới hạn theo khách hàng + IP', async () => {
  const post = (p, ev, ip) => fetch(base + p + '/collect', { method: 'POST', headers: { 'content-type': 'text/plain', 'x-forwarded-for': ip }, body: JSON.stringify(ev) });
  const A = server.clients.create({ name: 'Khách Bảo Mật', website: 'bm.vn' });
  const pA = `/c/${A.slug}`;
  const kRoot = /"k":"([0-9a-f]{24})"/.exec(await (await fetch(base + '/t.js')).text())?.[1];
  const kA = /"k":"([0-9a-f]{24})"/.exec(await (await fetch(base + pA + '/t.js')).text())?.[1];
  assert.ok(kRoot && kA && kRoot !== kA, 'mỗi khách một khóa');
  assert.equal((await post(pA, { ...pv('kA1'), k: kA }, '203.0.113.90')).status, 204);
  assert.equal((await post(pA, { ...pv('kA2'), k: kRoot }, '203.0.113.90')).status, 403, 'khóa của khách khác');
  assert.equal((await post(pA, pv('kA3'), '203.0.113.90')).status, 204, 'chưa có khóa: còn trong 24 giờ đầu');
  db.prepare("UPDATE settings SET value = '1' WHERE key = '_ingestKeyAt'").run(); // hết thời gian chuyển đổi (khách gốc)
  assert.equal((await post('', pv('kR1'), '203.0.113.91')).status, 403, 'hết 24 giờ → bắt buộc có khóa');
  assert.equal((await post('', { ...pv('kR2'), k: kRoot }, '203.0.113.91')).status, 204);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM sessions WHERE id = 'kR2'").get().n, 1);

  // 1 IP spam khách gốc tới giới hạn → bị chặn ở khách gốc nhưng khách A vẫn nhận bình thường
  let last;
  for (let i = 0; i < 121; i++) last = await post('', { type: 'hb', sid: 'kR2', k: kRoot }, '203.0.113.99');
  assert.equal(last.status, 429);
  assert.equal((await post(pA, { ...pv('kA4'), k: kA }, '203.0.113.99')).status, 204);
});

test('/api/flags: IP sai định dạng → 400, không chạm Google Ads', async () => {
  const cookie = (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: process.env.ADMIN_PASSWORD }) })).headers.get('set-cookie')?.split(';')[0];
  const r = await fetch(base + '/api/flags/' + encodeURIComponent('1.2.3.4 x') + '/approve', { method: 'POST', headers: { cookie } });
  assert.equal(r.status, 400);
});
