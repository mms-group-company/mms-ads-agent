// Header bảo mật: CSP / chống nhúng trang / HSTS — và không trang nào bị CSP chặn mã của chính nó
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { uiRun } = await import('./ui.js');
let server, base, owner, A;
before(async () => {
  server = createServer(openDb(':memory:'), { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  owner = (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) })).headers.get('set-cookie').split(';')[0];
  A = server.clients.create({ name: 'Khách CSP', website: 'csp.vn' });
});
after(() => server.close());

test('Mọi trả lời có header bảo mật; HSTS chỉ khi chạy https', async () => {
  const r = await fetch(base + '/login');
  assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'self'/);
  assert.match(r.headers.get('content-security-policy'), /object-src 'none'/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.equal(r.headers.get('strict-transport-security'), null, 'http thường → không gửi HSTS');
  const c = (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) })).headers.get('set-cookie');
  assert.match(c, /HttpOnly/); assert.match(c, /SameSite=Lax/);
});

test('[UI] CSP không chặn mã / kiểu / ảnh của chính các trang quản trị', async (t) => {
  await uiRun(t, async (newPage) => {
    const page = await newPage({ viewport: { width: 1280, height: 860 } });
    const [name, value] = owner.split('=');
    await page.context().addCookies([{ name, value, url: base }]);
    const bad = [];
    page.on('console', (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) bad.push(`${page.url()}: ${m.text()}`); });
    page.on('pageerror', (e) => bad.push(`${page.url()}: ${e.message}`));
    const pre = `/c/${A.slug}`;
    for (const p of ['/login', '/clients', '/tasks', '/team', `${pre}/`, `${pre}/leads`, `${pre}/conversions`, `${pre}/optimize`, `${pre}/campaigns`, `${pre}/kpi`, `${pre}/protect`,
      `${pre}/adsplus`, `${pre}/setup`, `${pre}/connect`, `${pre}/settings`, `${pre}/convert`, `${pre}/growth`, `${pre}/coach`]) {
      await page.goto(base + p, { waitUntil: 'networkidle' });
    }
    assert.deepEqual(bad, []);
  });
});
