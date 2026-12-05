// Đăng nhập 2 lớp (49): mã 6 số TOTP, mã dự phòng, bắt buộc theo vai trò, mã QR.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { hotp, base32Encode, totp, verifyTotp, counterAt } = await import('../src/totp.js');
const { qrMatrix } = await import('../src/qr.js');
const { vietqrPayload, crc16 } = await import('../src/vietqr.js');

let server, base, db;
before(async () => {
  db = openDb(':memory:');
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
const post = (p, body, cookie) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body || {}) })
  .then(async (r) => ({ ...(await r.clone().json().catch(() => ({}))), code: r.status, cookie: r.headers.get('set-cookie')?.split(';')[0] }));
const get = (p, cookie) => fetch(base + p, { headers: { cookie }, redirect: 'manual' });
const secretOf = (r) => r.secret.replace(/\s/g, '');

test('TOTP đúng chuẩn RFC 4226/6238, chống dùng lại mã', () => {
  const s = base32Encode(Buffer.from('12345678901234567890'));
  assert.deepEqual([0, 1, 2, 3, 9].map((c) => hotp(s, c)), ['755224', '287082', '359152', '969429', '520489']);
  assert.equal(totp(s, 59_000), '287082');
  const now = Date.now(), k = verifyTotp(s, totp(s, now), { now });
  assert.equal(k, counterAt(now));
  assert.equal(verifyTotp(s, totp(s, now), { now, last: k }), null, 'mã vừa dùng không dùng lại được');
  assert.ok(verifyTotp(s, totp(s, now - 30_000), { now }) != null, 'cho lệch 30 giây');
  assert.equal(verifyTotp(s, totp(s, now - 120_000), { now }), null);
});

test('mã QR + VietQR', () => {
  const m = qrMatrix('hello');
  assert.equal(m.length, 21);
  assert.equal(m[0].slice(0, 7).every(Boolean), true, 'ô định vị góc');
  assert.equal(qrMatrix('x'.repeat(200)).length >= 45, true);
  assert.equal(crc16('123456789'), '29B1');
  const p = vietqrPayload({ bin: '970436', account: '0123456789', amount: 1500000, info: 'Phí quảng cáo T11/2026' });
  assert.match(p, /^000201010212385[0-9]0010A000000727/);
  assert.match(p, /5407150000058/);
  assert.match(p, /Phi quang cao T11 2026/);
  assert.equal(p.slice(-4), crc16(p.slice(0, -4)));
});

test('bật 2 lớp → đăng nhập cần mã → mã dự phòng dùng 1 lần → bắt buộc theo vai trò', async () => {
  let r = await post('/api/auth/login', { user: 'admin', password: 'matkhau-test-1' });
  const owner = r.cookie;
  // Tạo nhân viên quản lý
  r = await post('/api/users', { name: 'Minh', username: 'minh', role: 'manager', clients: 'all', password: 'matkhau-minh-1', mustChange: false }, owner);
  const minhId = r.user.id;
  // Chủ chưa bật mà bắt buộc cho chủ → bị chặn
  r = await post('/api/users/2fa-policy', { roles: ['owner', 'manager'] }, owner);
  assert.equal(r.code, 400);
  // Chủ bật 2 lớp
  r = await post('/api/me/2fa/start', {}, owner);
  assert.match(r.uri, /^otpauth:\/\/totp\//);
  assert.match(r.qr, /^<svg/);
  const sec = secretOf(r);
  assert.equal((await post('/api/me/2fa/enable', { code: '000000' }, owner)).code, 400);
  r = await post('/api/me/2fa/enable', { code: totp(sec) }, owner);
  assert.equal(r.codes.length, 10);
  const codes = r.codes;
  assert.ok(!JSON.stringify(db.prepare("SELECT value FROM settings WHERE key = '_totp'").get()).includes(sec), 'khóa được mã hóa khi lưu');
  // Đăng nhập lại: mật khẩu đúng chưa cấp phiên
  r = await post('/api/auth/login', { user: 'admin', password: 'matkhau-test-1' });
  assert.equal(r.need2fa, true); assert.equal(r.cookie, undefined);
  const t = r.ticket;
  assert.equal((await post('/api/auth/login2', { ticket: t, code: '123456' })).code, 401);
  assert.equal((await post('/api/auth/login2', { ticket: 'giả', code: totp(sec) })).code, 401);
  // mã vừa dùng lúc bật không dùng lại được → dùng mã dự phòng
  r = await post('/api/auth/login2', { ticket: t, code: codes[0].toUpperCase() });
  assert.equal(r.ok, true); assert.equal(r.usedRecovery, true); assert.equal(r.recoveryLeft, 9);
  assert.ok(r.cookie);
  assert.equal((await post('/api/auth/login2', { ticket: t, code: codes[0] })).code, 401, 'mã dự phòng chỉ dùng 1 lần');
  const owner2 = r.cookie;
  // Bắt buộc cho Quản lý
  r = await post('/api/users/2fa-policy', { roles: ['owner', 'manager'] }, owner2);
  assert.deepEqual(r.twofaRoles, ['owner', 'manager']);
  // Quản lý đăng nhập: được cấp phiên nhưng chỉ vào được trang cài đặt
  r = await post('/api/auth/login', { user: 'minh', password: 'matkhau-minh-1' });
  assert.equal(r.needs2fa, true);
  const minh = r.cookie;
  assert.equal((await get('/api/summary', minh)).status, 403);
  assert.match((await get('/', minh)).headers.get('location'), /\/team/);
  const me = await (await get('/api/me', minh)).json();
  assert.deepEqual([me.twofa.required, me.twofa.on], [true, false]);
  r = await post('/api/me/2fa/start', {}, minh);
  r = await post('/api/me/2fa/enable', { code: totp(secretOf(r)) }, minh);
  assert.equal(r.codes.length, 10);
  assert.equal((await get('/api/summary', minh)).status, 200, 'cài xong là làm việc được');
  // Quản lý không tự tắt được (bắt buộc); chủ đặt lại → bị đăng xuất
  assert.equal((await post('/api/me/2fa/disable', { password: 'matkhau-minh-1', code: '000000' }, minh)).code, 400);
  r = await post(`/api/users/${minhId}`, { reset2fa: true }, owner2);
  assert.equal(r.users.find((u) => u.id === minhId).twofaOn, false);
  assert.equal((await get('/api/summary', minh)).status, 401);
  // Telegram của nhân viên
  assert.equal((await post(`/api/users/${minhId}`, { tg: 'minh_ads' }, owner2)).users.find((u) => u.id === minhId).tg, '@minh_ads');
  assert.equal((await post(`/api/users/${minhId}`, { tg: '@a b' }, owner2)).code, 400);
});
