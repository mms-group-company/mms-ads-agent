// Giai đoạn 6a (kế hoạch UX mục 7): màn hình đầu tiên theo vai trò, sale không thấy chi phí quảng cáo,
// tài khoản Chỉ xem không thấy nút thay đổi.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { uiRun } = await import('./ui.js');

let server, base, owner, A, homeSingle;
const cookies = {};
const call = (cookie, p, body) => fetch(base + p, { method: body === undefined ? 'GET' : 'POST', redirect: 'manual', headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const login = async (user, password) => (await call('', '/api/auth/login', { user, password })).headers.get('set-cookie')?.split(';')[0];
// Tạo nhân viên rồi đổi mật khẩu lần đầu (không thì mọi trang dẫn về /team)
async function staff(username, role, clients) {
  const r = await call(owner, '/api/users', { name: username, username, role, clients, password: 'tam-thoi-123' });
  assert.equal(r.status, 200, await r.text());
  const c = await login(username, 'tam-thoi-123');
  assert.equal((await call(c, '/api/me/password', { current: 'tam-thoi-123', password: 'mat-khau-moi-1' })).status, 200);
  return login(username, 'mat-khau-moi-1');
}
const home = async (c) => (await (await call(c, '/api/me')).json()).home;

before(async () => {
  server = createServer(openDb(':memory:'), { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  owner = await login('admin', 'matkhau-test-1');
  // Chuẩn bị đủ trong before(): CI chạy riêng các test [UI] nên không dựa vào test khác đã tạo dữ liệu
  homeSingle = await home(owner);
  A = server.clients.create({ name: 'Khách A', website: 'a.vn' });
  for (const [u, role] of [['nv.ads', 'ads'], ['nv.sale', 'sale'], ['nv.xem', 'viewer'], ['nv.ql1', 'manager']]) cookies[u] = await staff(u, role, [A.id]);
});
after(() => server?.close());

test('màn hình đầu tiên theo vai trò', async () => {
  assert.equal(homeSingle, '/', 'chủ agency 1 website → Tổng quan');
  assert.equal(await home(owner), '/tasks', 'chủ agency từ 2 khách → Việc cần làm của mọi khách');
  assert.equal(await home(cookies['nv.ads']), `${A.prefix}/coach`, 'nhân viên quảng cáo → Việc cần làm');
  assert.equal(await home(cookies['nv.sale']), `${A.prefix}/leads`, 'sale → Khách liên hệ');
  assert.equal(await home(cookies['nv.xem']), `${A.prefix}/`, 'chỉ xem → Tổng quan');
  assert.equal(await home(cookies['nv.ql1']), `${A.prefix}/`, 'quản lý 1 khách → Tổng quan của khách đó');
});

test('khách tự đăng ký: vào Kết nối tới khi xong', async () => {
  assert.equal((await call(owner, '/api/saas/config', { on: true, trialDays: 14, defaultPlan: 'basic', plans: [{ key: 'basic', name: 'Cơ bản', price: 490000, desc: '' }] })).status, 200);
  const r = await call('', '/api/signup', { company: 'Nha khoa B', name: 'Trần B', phone: '0987 000 111', email: 'b@b.vn', website: 'b.vn', password: 'matkhau-khach-1', agree: true, plan: 'basic' });
  assert.equal(r.status, 200, await r.text());
  const sub = r.headers.get('set-cookie').split(';')[0];
  const me = await (await call(sub, '/api/me')).json();
  assert.equal(me.role, 'subscriber');
  assert.match(me.home, /\/start$/, 'chưa kết nối xong → trang Kết nối');
});

test('sale không nhận số chi phí quảng cáo; người có quyền dashboard vẫn nhận', async () => {
  const sale = cookies['nv.sale'];
  const s = (await (await call(sale, `${A.prefix}/api/leads`)).json()).stats;
  for (const k of ['adsCost', 'costPerLead', 'costPerWon', 'roas']) assert.ok(!(k in s), 'sale không có ' + k);
  assert.ok('total' in s && 'revenue' in s, 'vẫn có số lead và doanh thu');
  const o = (await (await call(owner, `${A.prefix}/api/leads`)).json()).stats;
  assert.ok('adsCost' in o && 'costPerLead' in o);
});

test('[UI] tài khoản Chỉ xem: ẩn nút thay đổi, khoá ô nhập; chủ vẫn thấy đủ', async (t) => {
  await uiRun(t, async (newPage) => {
    const view = cookies['nv.xem'];
    const look = async (cookie, path) => {
      const page = await newPage({ viewport: { width: 1280, height: 900 } });
      const [name, value] = cookie.split('=');
      await page.context().addCookies([{ name, value, url: base }]);
      await page.goto(base + A.prefix + path, { waitUntil: 'networkidle' });
      await page.waitForTimeout(300);
      return page.evaluate(() => ({ ro: document.documentElement.classList.contains('ag-ro'),
        edit: [...document.querySelectorAll('button')].filter((b) => b.offsetParent && !b.closest('a, .tabs, [role=tablist], .ag-side, .ag-sub, .ag-top, .ag-mtop, .ag-bottom, .ag-desc') && /^(lưu|áp dụng|bỏ qua|soạn|kiểm tra ngay|mô phỏng)/i.test(b.textContent.replace(/^[^\p{L}]+/u, '').trim())).map((b) => b.textContent.trim()),
        tabs: document.querySelectorAll('.tabs button, [role=tab]').length,
        locked: [...document.querySelectorAll('input:not([type=search]), select')].filter((i) => i.offsetParent && i.disabled).length }));
    };
    const v = await look(view, '/optimize');
    assert.equal(v.ro, true);
    assert.deepEqual(v.edit, [], 'không còn nút thay đổi');
    assert.ok(v.tabs > 0, 'tab vẫn bấm được để xem');
    assert.ok(v.locked > 0, 'ô cài đặt bị khoá');
    const o = await look(owner, '/optimize');
    assert.equal(o.ro, false);
    assert.ok(o.edit.length > 0, 'chủ vẫn thấy nút Lưu / Kiểm tra ngay');
  });
});

test('[UI] dải nhắc "Còn N bước" có sẵn khi menu hiện — thanh tab không bị đẩy xuống lúc đang bấm', async (t) => {
  await uiRun(t, async (newPage) => {
    const page = await newPage({ viewport: { width: 1280, height: 900 } });
    const [name, value] = owner.split('=');
    await page.context().addCookies([{ name, value, url: base }]);
    // /api/start trả chậm (máy bận): trước đây dải nhắc chèn sau, đẩy thanh tab xuống ~50px → bấm trượt
    await page.route('**/api/start', async (r) => { await new Promise((ok) => setTimeout(ok, 800)); await r.continue(); });
    await page.goto(base + A.prefix + '/optimize');
    await page.waitForSelector('.ag-sub a');
    const link = page.locator('.ag-sub a:has-text("Ads nâng cao")');
    const y0 = (await link.boundingBox()).y;
    assert.equal(await page.locator('.ag-start').count(), 1, 'dải nhắc vẽ cùng lúc với menu');
    await page.waitForTimeout(1200);
    assert.equal((await link.boundingBox()).y, y0, 'thanh tab không nhảy');
  });
});
