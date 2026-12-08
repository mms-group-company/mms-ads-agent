// Trang công khai cho Google xác minh thương hiệu: /home, /privacy, /terms
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { LIMITED_USE } = await import('../src/legal.js');

let server, base, owner = '';
const get = async (path, headers = {}) => { const r = await fetch(base + path, { redirect: 'manual', headers }); return { r, t: await r.text() }; };
before(async () => {
  server = createServer(openDb(':memory:'), { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  owner = r.headers.get('set-cookie').split(';')[0];
});
after(() => server.close());

test('3 trang công khai, không cần đăng nhập; luôn tiếng Anh, tiếng Việt khi ?lang=vi', async () => {
  for (const p of ['/home', '/privacy', '/terms']) {
    const { r, t } = await get(p);
    assert.equal(r.status, 200, p); assert.match(r.headers.get('content-type'), /text\/html/);
    assert.match(t, /<html lang="en">/); assert.match(t, /href="\/privacy\?lang=en"/); assert.match(t, /href="\/terms\?lang=en"/);
    assert.match((await get(p, { 'accept-language': 'vi-VN,vi;q=0.9' })).t, /<html lang="en">/, 'luôn tiếng Anh cho Google');
    assert.match((await get(p + '?lang=vi')).t, /<html lang="vi">/);
  }
  const priv = (await get('/privacy')).t;
  assert.ok(priv.includes(LIMITED_USE), 'có câu Limited Use');
  for (const s of ['adwords', 'analytics.readonly', 'webmasters.readonly', 'drive.file', 'myaccount.google.com/permissions', 'generalized artificial-intelligence', 'Settings → Google → Disconnect']) assert.ok(priv.includes(s), s);
  assert.ok((await get('/privacy?lang=vi')).t.includes(LIMITED_USE), 'bản tiếng Việt vẫn có câu tiếng Anh gốc');
  const home = (await get('/home')).t;
  assert.match(home, /MMS ADS GUARD/);
  const root = await get('/');
  assert.equal(root.r.status, 200, 'trang chủ / không bắt đăng nhập');
  for (const p of ['/', '/home', '/privacy', '/terms']) assert.equal((await fetch(base + p, { method: 'HEAD', redirect: 'manual' })).status, 200, 'HEAD ' + p);
  const img = await fetch(base + '/home-shot.jpg'); assert.equal(img.status, 200); assert.equal(img.headers.get('content-type'), 'image/jpeg');
  assert.match(root.t, /Use of AI/);
  assert.match(root.t, /never uses Google APIs or Google user data for AI-generated non-consensual intimate imagery/); assert.match(root.t, /Purpose of the application/); assert.match(home, /Purpose of the application/); assert.match(home, /AI NCII/);
  assert.ok(priv.length > 10000, 'chính sách đủ chi tiết');
});

test('Thông tin công ty lấy từ cài đặt thương hiệu, được escape; trang đăng nhập/đăng ký có link', async () => {
  const r = await fetch(base + '/api/agency', { method: 'POST', headers: { cookie: owner, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'MMS <Group>', email: 'hotro@mmsgroup.vn', address: '1 Lê Lợi, Q1', appName: 'MMS Ads Guard' }) });
  assert.equal(r.status, 200);
  const bad = await fetch(base + '/api/agency', { method: 'POST', headers: { cookie: owner, 'content-type': 'application/json' }, body: JSON.stringify({ email: 'khong-phai-email' }) });
  assert.notEqual(bad.status, 200);
  const t = (await get('/privacy')).t;
  assert.ok(t.includes('MMS &lt;Group&gt;') && !t.includes('MMS <Group>'));
  assert.ok(t.includes('<!--email_off-->') && t.includes('<!--/email_off-->'), 'tắt che email của Cloudflare');
  assert.ok(t.includes('mailto:hotro@mmsgroup.vn') && t.includes('1 Lê Lợi, Q1'));
  const login = (await get('/login')).t, signup = (await get('/signup')).t;
  for (const h of [login, signup]) { assert.ok(h.includes('href="/privacy"')); assert.ok(h.includes('href="/terms"')); }
  assert.equal((await get('/home', { cookie: owner })).r.status, 200, 'đã đăng nhập vẫn xem được');
  assert.doesNotMatch((await get('/', { cookie: owner })).t, /Purpose of the application/, 'đã đăng nhập thì / vẫn là bảng điều khiển');
});
