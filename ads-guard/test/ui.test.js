// Khung app dùng chung: ui.css + nav.js gắn vào mọi trang làm việc, không gắn vào trang đăng nhập / cổng khách
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');

let server, base, owner, A;
const get = (p, cookie = owner) => fetch(base + p, { redirect: 'manual', headers: { cookie } });
before(async () => {
  server = createServer(openDb(':memory:'), { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  owner = r.headers.get('set-cookie').split(';')[0];
  A = server.clients.create({ name: 'Nội thất <An> Phát', website: 'a.vn' });
});
after(() => server.close());

test('nav.js hợp lệ, phục vụ đúng kiểu file, có số phiên bản để trình duyệt tải bản mới', async () => {
  execFileSync(process.execPath, ['--check', new URL('../public/nav.js', import.meta.url).pathname]);
  const css = await get('/ui.css', ''); assert.equal(css.status, 200); assert.match(css.headers.get('content-type'), /text\/css/);
  const js = await get('/nav.js?v=1', ''); assert.match(js.headers.get('content-type'), /javascript/); assert.match(js.headers.get('cache-control'), /immutable/);
});

test('trang khách hàng + trang agency có khung app; tên khách được thoát ký tự', async () => {
  for (const p of [`/c/${A.slug}/`, `/c/${A.slug}/leads`, `/c/${A.slug}/adsplus`, '/', '/tasks', '/clients', '/team', '/mcc']) {
    const html = await (await get(p)).text();
    assert.match(html, /<link rel="stylesheet" href="\/ui\.css\?v=[0-9a-f]{10}">/, p);
    assert.match(html, /<script src="\/nav\.js\?v=[0-9a-f]{10}"><\/script><\/body>/, p);
    assert.match(html, /id="agShell"/, p);
  }
  const html = await (await get(`/c/${A.slug}/leads`)).text();
  assert.match(html, /Khách hàng: <b>Nội thất &lt;An&gt; Phát<\/b>/);
  assert.match(html, /"wsName":"Nội thất \\u003cAn> Phát"/);
  assert.ok(!html.includes('<An>'));
});

test('trang đăng nhập không gắn khung app', async () => {
  const html = await (await get('/login', '')).text();
  assert.ok(!html.includes('nav.js'));
});

test('/api/me cho biết quyền vào từng trang của menu', async () => {
  const me = await (await get('/api/me')).json();
  for (const p of ['/', '/leads', '/optimize', '/adsplus', '/protect', '/connect', '/settings', '/clients', '/mcc', '/billing', '/saas', '/status', '/audits']) assert.equal(me.pages[p], true, p);
});
