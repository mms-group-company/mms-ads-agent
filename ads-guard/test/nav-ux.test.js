// Giao diện gọn cho agency: menu theo nhóm (trang cùng nhóm thành tab), 1 hộp "Việc cần làm" cho mỗi khách,
// trang Việc cần làm của agency gom việc gấp của mọi khách, tab dài có ô "Đi tới phần…".
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { uiRun } = await import('./ui.js');

const H = 3600_000;
let server, base, owner, sale, A, pre;
const login = async (user, password) => (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user, password }) })).headers.get('set-cookie').split(';')[0];
const req = (cookie, p, body) => fetch(base + p, body === undefined ? { headers: { cookie } } : { method: 'POST', headers: { cookie, 'content-type': 'application/json', origin: base }, body: JSON.stringify(body) });

before(async () => {
  server = createServer(openDb(':memory:'), { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  owner = await login('admin', 'matkhau-test-1');
  await fetch(base + '/api/users', { method: 'POST', headers: { cookie: owner, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Sale C', username: 'salec2', role: 'sale', clients: 'all', password: 'matkhau-sale-1', mustChange: false }) });
  sale = await login('salec2', 'matkhau-sale-1');
  A = server.clients.create({ name: 'Nha khoa UX', website: 'ux.vn' });
  server.clients.create({ name: 'Spa Ổn', website: 'on.vn' });
  pre = `/c/${A.slug}`;
  const now = Date.now();
  A.db.prepare("INSERT INTO leads (name, phone, created_at, status, quality) VALUES ('Lan', '0911000001', ?, 'new', 'ok')").run(now - 5 * H);
  A.db.prepare("INSERT INTO conversions (name, gclid, created_at, suspicious, uploaded_to_ads) VALUES ('zalo_click', 'G1', ?, 0, 0)").run(now - 30 * H);
});
after(() => server.close());

test('Tổng quan: 1 hộp việc gộp việc hệ thống + liên hệ chờ xử lý + việc được giao (đánh dấu xong được)', async () => {
  const add = await (await req(owner, '/api/tasks', { ws_id: A.id, title: 'Viết 3 mẫu quảng cáo mới', link: '/adsplus#assets' })).json();
  assert.ok(add.task?.id, JSON.stringify(add));
  const T = (await (await req(owner, pre + '/api/today')).json()).items;
  assert.ok(T.find((x) => x.key === 'fresh_leads'), 'khách chưa gọi');
  const ib = T.find((x) => x.key === 'inbox');
  assert.match(ib.title, /1 lượt gọi \/ Zalo chưa xử lý \(1 quá 24 giờ\)/); assert.equal(ib.href, '/leads#inbox');
  const tk = T.find((x) => x.src === 'task');
  assert.equal(tk.title, 'Viết 3 mẫu quảng cáo mới'); assert.equal(tk.href, '/adsplus#assets'); assert.equal(tk.canDone, true);
  assert.deepEqual(T.map((x) => x.level), [...T.map((x) => x.level)].sort((a, b) => ['critical', 'warning', 'info'].indexOf(a) - ['critical', 'warning', 'info'].indexOf(b)), 'gấp lên trước');
  assert.equal((await req(owner, `/api/tasks/${tk.id}`, { status: 'done' })).status, 200);
  assert.ok(!(await (await req(owner, pre + '/api/today')).json()).items.some((x) => x.src === 'task'), 'xong thì biến mất');
  // Sale chỉ thấy việc thuộc quyền mình (không thấy việc tối ưu Ads)
  const S = (await (await req(sale, pre + '/api/today')).json()).items;
  assert.ok(S.find((x) => x.key === 'inbox')); assert.ok(!S.some((x) => x.src === 'week'));
});

test('Việc cần làm (agency): gom việc gấp / nên làm của mọi khách, link đúng khách', async () => {
  const D = await (await req(owner, '/api/tasks/today')).json();
  const c = D.clients.find((x) => x.name === 'Nha khoa UX');
  assert.ok(c, JSON.stringify(D).slice(0, 300));
  assert.ok(c.items.every((x) => x.href.startsWith(pre + '/')), 'link về đúng trang của khách');
  assert.ok(c.items.some((x) => x.key === 'fresh_leads'));
  assert.ok(!c.items.some((x) => x.level === 'info'), 'chỉ gấp / nên làm');
  assert.equal(D.clients[0].critical >= D.clients.at(-1).critical, true, 'khách nhiều việc gấp lên đầu');
  assert.equal((await fetch(base + '/api/tasks/today')).status, 401);
});

test('[UI] menu gọn: 8 nhóm cho khách + 3 mục agency; trang cùng nhóm thành tab; Việc cần làm có lọc', async (t) => {
  await uiRun(t, async (newPage) => {
    const page = await newPage({ viewport: { width: 1280, height: 860 } });
    const [name, value] = owner.split('=');
    await page.context().addCookies([{ name, value, url: base }]);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(base + pre + '/optimize');
    await page.waitForSelector('.ag-side .ag-link');
    const side = await page.locator('.ag-scroll .ag-link').allInnerTexts();
    assert.deepEqual(side.map((s) => s.trim()), ['Tất cả khách hàng', 'Việc cần làm', 'Điều hành', 'Tổng quan', 'Khách liên hệ', 'Báo cáo', 'Tối ưu', 'Chuyển đổi website', 'Chiến dịch', 'Chống click ảo', 'Kết nối & cài đặt']);
    assert.equal((await page.locator('.ag-scroll [aria-current="page"]').innerText()).trim(), 'Tối ưu');
    assert.deepEqual((await page.locator('.ag-sub a').allInnerTexts()).map((s) => s.trim()), ['Việc tuần này', 'Cơ hội tăng trưởng', 'Tối ưu tự động', 'Ads nâng cao']);
    assert.equal(await page.locator('.ag-sub a[aria-current="page"]').innerText(), 'Tối ưu tự động');
    // Người mới: dòng "Trang này để…" dưới tiêu đề, ẩn được và nhớ lại; tab trùng chủ đề có liên kết sang trang kia
    assert.match(await page.locator('.ag-desc').innerText(), /Trang này để:/);
    await page.click('.ag-desc button');
    assert.equal(await page.locator('.ag-desc').count(), 0);
    await page.reload(); await page.waitForSelector('.ag-sub a');
    assert.equal(await page.locator('.ag-desc').count(), 0);
    await page.goto(base + pre + '/optimize#ngan-sach');
    await page.waitForSelector('#tab-ngan-sach .ag-rel a');
    assert.match(await page.locator('#tab-ngan-sach .ag-rel').innerText(), /Nên dồn tiền vào chiến dịch nào/);
    // Đo lường chuyển đổi gộp về 1 trang (Kết nối & cài đặt); đường dẫn cũ tự chuyển sang
    await page.goto(base + pre + '/measure');
    await page.waitForSelector('#trk .chk');
    assert.deepEqual((await page.locator('.ag-sub a').allInnerTexts()).map((s) => s.trim()), ['Kết nối', 'Đo lường chuyển đổi', 'Cài đặt']);
    assert.deepEqual((await page.locator('#tabs button').allInnerTexts()).map((s) => s.split('\n')[0].trim()), ['① Cài đặt & chạy thử', '② Số có khớp không', '③ Chất lượng dữ liệu']);
    for (const old of ['/adsplus#diag', '/growth#do-luong']) {
      await page.goto(base + pre + old);
      await page.waitForURL(/\/measure#doi-chieu$/);
      await page.waitForSelector('#tab-doi-chieu:not([hidden]) #srcBox .kpi');
    }
    await page.goto(base + pre + '/setup#tracking');
    await page.waitForSelector('#trk .lvl');
    assert.match(await page.locator('#trkGo').getAttribute('href'), /\/measure#cai-dat$/);
    await page.goto(base + pre + '/optimize');
    await page.waitForSelector('.ag-sub a');
    await page.click('.ag-sub a:has-text("Ads nâng cao")');
    await page.waitForURL(/\/adsplus$/);

    // Tổng quan: hộp việc có bộ lọc, bấm "Được giao" chỉ còn việc được giao
    await req(owner, '/api/tasks', { ws_id: A.id, title: 'Gọi lại khách cũ' });
    await req(owner, '/api/tasks', { ws_id: A.id, title: 'Kiểm tra trang đích' });
    await page.goto(base + pre + '/');
    await page.waitForSelector('#today .todo li');
    await page.click('#todayF [data-f="task"]');
    const li = await page.locator('#today .todo li').allInnerTexts();
    assert.equal(li.length, 2); assert.ok(li.every((x) => /Được giao/.test(x)));
    await page.locator('#today [data-task]').first().click();
    await page.waitForFunction(() => document.querySelectorAll('#today .todo li').length === 1);

    // Tab dài có ô "Đi tới phần…"
    await page.goto(base + pre + '/kpi#cro');
    await page.waitForSelector('#tab-cro .ag-toc select', { timeout: 5000 });
    assert.ok(await page.locator('#tab-cro .ag-toc option').count() >= 7);

    // Agency: Việc cần làm gom việc gấp mọi khách, có nút Giao việc
    await page.goto(base + '/tasks');
    await page.waitForSelector('#hot .hot');
    assert.match(await page.locator('#hot').innerText(), /Nha khoa UX/);
    await page.locator('#hot [data-hot]').first().click();
    assert.equal(await page.locator('#newBox').isVisible(), true);

    // Điện thoại: thanh dưới 5 nút
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto(base + pre + '/');
    await page.waitForSelector('.ag-bottom a span');
    assert.deepEqual((await page.locator('.ag-bottom a span, .ag-bottom button span').allInnerTexts()).map((s) => s.trim()), ['Tổng quan', 'Khách liên hệ', 'Báo cáo', 'Tối ưu', 'Thêm']);
    assert.deepEqual(errs, []);
  });
});

test('[UI] Khách liên hệ: mặc định "30 ngày qua" tính cả hôm nay — khách vừa để lại thông tin hiện ngay', async (t) => {
  A.db.prepare("INSERT INTO leads (name, phone, created_at, status, quality) VALUES ('Khách Hôm Nay', '0911000777', ?, 'new', 'ok')").run(Date.now() - 60_000);
  await uiRun(t, async (newPage) => {
    const page = await newPage({ viewport: { width: 1280, height: 860 } });
    const [name, value] = owner.split('=');
    await page.context().addCookies([{ name, value, url: base }]);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(base + pre + '/leads');
    await page.waitForSelector('text=Khách Hôm Nay');
    const today = new Date(Date.now() + 7 * H).toISOString().slice(0, 10).split('-').reverse().join('/');
    assert.match(await page.locator('#range .agr-btn').innerText(), new RegExp(`30 ngày qua \\(gồm hôm nay\\)[\\s\\S]*– ${today}`));
    assert.deepEqual(errs, []);
  });
});
