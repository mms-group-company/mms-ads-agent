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
    assert.deepEqual(side.map((s) => s.trim().replace(/\n\d+$/, '')), ['Tất cả khách hàng', 'Việc của nhóm', 'Điều hành', 'Tổng quan', 'Việc cần làm', 'Khách liên hệ', 'Quảng cáo', 'Audit Website', 'SEO', 'Chống click ảo', 'Lợi nhuận & mục tiêu', 'Thiết lập']);
    assert.equal((await page.locator('.ag-scroll [aria-current="page"]').innerText()).trim(), 'Quảng cáo');
    assert.deepEqual((await page.locator('.ag-sub a').allInnerTexts()).map((s) => s.trim()), ['Chỉ số chính', 'Số liệu chi tiết', 'Tối ưu tự động', 'Chiến dịch', 'Ads nâng cao', 'Dựng chiến dịch mới']);
    assert.equal(await page.locator('.ag-sub a[aria-current="page"]').innerText(), 'Tối ưu tự động');
    // Người mới: dòng "Trang này để…" dưới tiêu đề, ẩn được và nhớ lại; tab trùng chủ đề có liên kết sang trang kia
    assert.match(await page.locator('.ag-desc').innerText(), /Trang này để:/);
    await page.click('.ag-desc button');
    assert.equal(await page.locator('.ag-desc').count(), 0);
    await page.reload(); await page.waitForSelector('.ag-sub a');
    assert.equal(await page.locator('.ag-desc').count(), 0);
    await page.goto(base + pre + '/optimize#ngan-sach');
    await page.waitForSelector('#tab-ngan-sach .ag-rel a');
    assert.match(await page.locator('#tab-ngan-sach .ag-rel').innerText(), /Tính ngân sách cho chiến dịch mới/);
    await page.waitForSelector('#allocPart h2'); // Dồn tiền vào đâu (chuyển từ Lợi nhuận & mục tiêu) nằm cùng tab Ngân sách
    // Đo lường chuyển đổi gộp về 1 trang (Kết nối & cài đặt); đường dẫn cũ tự chuyển sang
    await page.goto(base + pre + '/measure');
    await page.waitForSelector('#trk .chk');
    assert.deepEqual((await page.locator('.ag-sub a').allInnerTexts()).map((s) => s.trim()), ['Kết nối', 'Đo lường chuyển đổi', 'Cài đặt', 'Tích hợp nâng cao']);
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

    // Tổng quan: tối đa 5 việc + liên kết sang trang Việc cần làm (danh sách đầy đủ)
    await req(owner, '/api/tasks', { ws_id: A.id, title: 'Gọi lại khách cũ' });
    await req(owner, '/api/tasks', { ws_id: A.id, title: 'Kiểm tra trang đích' });
    await page.goto(base + pre + '/');
    await page.waitForSelector('#today .todo li');
    assert.ok((await page.locator('#today .todo li').count()) <= 5);
    assert.match(await page.locator('#todayAll').getAttribute('href'), /\/coach$/);
    // Việc cần làm: 1 danh sách, lọc Gấp, việc được giao bấm Xong, hoãn 7 ngày rồi hiện lại
    await page.goto(base + pre + '/coach');
    await page.waitForSelector('#list .it');
    // Mặc định "Hôm nay": tối đa 5 việc/nhóm, đúng 1 nút chính
    assert.equal(await page.locator('#flt [data-f="today"]').getAttribute('aria-pressed'), 'true');
    assert.ok((await page.locator('#list > .it').count()) <= 5);
    assert.ok((await page.locator('#list .primary').count()) <= 1, 'chỉ 1 nút chính');
    await page.click('#flt [data-f="all"]');
    const tasksN = () => page.locator('#list .it:has-text("Việc được giao")').count();
    assert.equal(await tasksN(), 2);
    await page.click('#flt [data-f="critical"]');
    assert.ok((await page.locator('#list .it').allInnerTexts()).every((x) => /^Gấp/.test(x.trim())), 'lọc Gấp');
    await page.click('#flt [data-f="all"]');
    await page.locator('#list .it:has-text("Gọi lại khách cũ") [data-a="done"]').click();
    await page.waitForFunction(() => ![...document.querySelectorAll('#list .it')].some((x) => /Gọi lại khách cũ/.test(x.textContent)));
    // Việc Gấp: Hoãn → bắt ghi lý do, ẩn rồi vẫn được nhắc ở đầu danh sách
    const crit = page.locator('#list > .it.critical:not(:has-text("Việc được giao"))').first();
    if (await crit.count()) {
      const ct = (await crit.locator('.t').first().innerText()).trim();
      await crit.locator(':scope > .acts [data-a="snooze"]').click();
      await crit.locator('[data-a="hideGo"]').click();
      await page.waitForSelector('#toast:has-text("lý do")');
      await crit.locator('.asg textarea').fill('Đã kiểm tra với khách');
      await crit.locator('[data-a="hideGo"]').click();
      await page.waitForSelector('#hidCrit .hidcrit');
      assert.match(await page.locator('#hidCrit').innerText(), /Đã kiểm tra với khách/);
      assert.ok((await page.locator('#hidCrit').innerText()).includes(ct));
      await page.locator('#hidCrit [data-unhide]').first().click();
      await page.waitForFunction(() => !document.querySelector('#hidCrit .hidcrit'));
    }
    const plain = '#list .it:not(.critical):not(.grp-it):not(:has-text("Việc được giao"))';
    const first = (await page.locator(plain + ' .t').first().innerText()).trim();
    await page.locator(plain + ' [data-a="snooze"]').first().click();
    await page.waitForSelector('#unhide');
    assert.ok(!(await page.locator('#list .it .t').allInnerTexts()).some((t) => t.trim() === first), 'đã hoãn');
    await page.click('#unhide');
    await page.waitForFunction((t) => [...document.querySelectorAll('#list .it .t')].some((x) => x.textContent.trim() === t), first);

    // Tab dài có ô "Đi tới phần…"
    await page.goto(base + pre + '/kpi#cro'); // đường dẫn cũ → trang Website
    await page.waitForURL(/\/convert#phan-tich$/);
    await page.waitForSelector('#tab-phan-tich .ag-toc select', { timeout: 5000 });
    assert.ok(await page.locator('#tab-phan-tich .ag-toc option').count() >= 7);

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
    assert.deepEqual((await page.locator('.ag-bottom a span, .ag-bottom button span').allInnerTexts()).map((s) => s.trim()), ['Tổng quan', 'Việc cần làm', 'Liên hệ', 'Click ảo', 'Thêm']);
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

test('[UI] Kết nối từng bước: tài khoản mới đi tới số liệu đầu tiên không cần mở Cài đặt', async (t) => {
  const B2 = server.clients.create({ name: 'Shop Mới', website: 'moi.vn' }), p2 = `/c/${B2.slug}`;
  const st0 = await (await req(owner, p2 + '/api/start')).json();
  assert.deepEqual(st0.steps.map((x) => x.key), ['google', 'tracking', 'ads', 'analytics', 'telegram', 'test']);
  assert.equal(st0.steps.find((x) => x.key === 'analytics').optional, true);
  assert.equal(st0.left, st0.total); assert.equal(st0.total, 5);
  await uiRun(t, async (newPage) => {
    const page = await newPage({ viewport: { width: 1280, height: 860 } });
    const [name, value] = owner.split('=');
    await page.context().addCookies([{ name, value, url: base }]);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    // Mọi trang của khách: dải nhắc "Còn N bước" dẫn về Kết nối
    await page.goto(base + p2 + '/');
    await page.waitForSelector('.ag-start');
    assert.match(await page.locator('.ag-start').innerText(), /Còn 5 bước/);
    await page.locator('.ag-start a').click();
    await page.waitForURL(new RegExp(p2 + '/start$'));
    await page.waitForSelector('#progress .wz a');
    assert.equal(await page.locator('.ag-start').count(), 0, 'không nhắc trên chính trang Kết nối');
    assert.match(await page.locator('header h1').innerText(), /^Kết nối/);
    assert.equal((await page.locator('#progress .wz a').allInnerTexts()).length, 6);
    // Thẻ bước bên dưới xếp đúng thứ tự dải bước (trước đây theo thứ tự HTML: 1, 2, 4, 4, 3, 6, 5)
    assert.deepEqual(await page.$$eval('main > section:not([hidden]) h2 .num', (a) => a.map((n) => n.dataset.n)), ['1', '2', '3', '4', '4', '5', '6']);
    assert.notEqual(await page.locator('#sec-ga4 .wz-sum').innerText(), await page.locator('#sec-gsc .wz-sum').innerText(), 'GA4 và Search Console có mô tả riêng');
    // Bước Google không làm ở đây → mở sẵn bước 1, các bước khác thu gọn; phần không phải kết nối bị ẩn
    assert.equal(await page.locator('#sec-wz-google').evaluate((s) => s.classList.contains('wz-col')), false);
    assert.equal(await page.locator('#sec-tracking').evaluate((s) => s.classList.contains('wz-col')), true);
    assert.equal(await page.locator('#sec-fraud').count(), 0, 'chống click ảo đã gom về /protect');
    assert.equal(await page.locator('#sec-zalo-moved').isVisible(), false);
    // Bấm 1 bước để mở
    await page.locator('#sec-tracking .wz-sum [data-wz]').click();
    assert.equal(await page.locator('#sec-tracking').evaluate((s) => s.classList.contains('wz-col')), false);
    // Website gửi dữ liệu → bước 2 tự thành ✓ và "sang bước tiếp" mở Google Ads
    B2.db.prepare("INSERT INTO sessions (id, landing_url, started_at, last_seen_at) VALUES ('s1', 'https://moi.vn/', ?, ?)").run(Date.now(), Date.now());
    await page.locator('#sec-tracking [data-wznext]').click();
    await page.waitForSelector('#progress .wz a.done');
    assert.equal(await page.locator('#sec-ads').evaluate((s) => s.classList.contains('wz-col')), false);
    assert.match(await page.locator('#progTitle').innerText(), /Còn 4 bước/);
    // Đường dẫn cũ vào phần kết nối trong Cài đặt → sang Kết nối; Cài đặt chỉ còn tuỳ chỉnh
    await page.goto(base + p2 + '/settings#sec-ads');
    await page.waitForURL(new RegExp(p2 + '/start#sec-ads$'));
    await page.waitForSelector('#sec-ads:not(.wz-col)');
    await page.goto(base + p2 + '/settings');
    await page.waitForSelector('#toStart');
    assert.match(await page.locator('#toStart').innerText(), /Còn 4 bước/);
    assert.equal(await page.locator('#sec-ads').isVisible(), false);
    assert.equal(await page.locator('#sec-fraud').count(), 0);
    assert.ok(await page.locator('#progDesc a[href$="/protect#sScore"]').count(), 'Cài đặt chỉ đường sang trang Chống click ảo');
    // Đường dẫn cũ vào mục chống click ảo trong Cài đặt → sang /protect
    await page.goto(base + p2 + '/settings#sec-fraud');
    await page.waitForURL(new RegExp(p2 + '/protect#sScore$'));
    // Chế độ Cơ bản ẩn trang chuyên sâu khỏi menu
    await page.goto(base + p2 + '/kpi');
    await page.waitForSelector('.ag-sub a');
    assert.ok((await page.locator('.ag-sub a').allInnerTexts()).some((s) => s.includes('Ads nâng cao')));
    await page.locator('#agMode').click();
    await page.waitForLoadState('load'); await page.waitForSelector('.ag-sub a');
    assert.ok(!(await page.locator('.ag-sub a').allInnerTexts()).some((s) => s.includes('Ads nâng cao')));
    assert.match(await page.locator('#agMode').innerText(), /Cơ bản/);
    await page.locator('#agMode').click(); await page.waitForLoadState('load');
    // Ẩn dải nhắc trong phiên
    await page.waitForSelector('.ag-start button');
    await page.locator('.ag-start button').click();
    await page.reload(); await page.waitForSelector('.ag-sub a');
    await page.waitForTimeout(300);
    assert.equal(await page.locator('.ag-start').count(), 0);
    assert.deepEqual(errs, []);
  });
});

test('[UI] Giai đoạn 0: Zalo OA nằm ở Zalo sale, tiêu đề không emoji', async (t) => {
  await uiRun(t, async (newPage) => {
    const page = await newPage({ viewport: { width: 1280, height: 860 } });
    const [name, value] = owner.split('=');
    await page.context().addCookies([{ name, value, url: base }]);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(base + pre + '/settings#sec-zalo');
    await page.waitForURL(/\/zalo#oa$/);
    await page.waitForSelector('#zApp');
    assert.equal(await page.locator('[data-z]').count(), 2);
    assert.equal(await page.locator('#tabs button.active').innerText(), 'Zalo OA');
    await page.locator('#zApp').fill('1234567890');
    await page.locator('[data-z=lead] .zOn').check();
    await page.locator('#znsSave').click();
    await page.waitForSelector('#toast', { state: 'visible' });
    assert.match(await page.locator('#toast').innerText(), /mẫu|Template/i, 'bật mà chưa có mẫu → báo lỗi rõ');
    for (const p of ['/', '/settings', '/kpi', '/protect']) {
      await page.goto(base + pre + p);
      await page.waitForSelector('header h1');
      assert.doesNotMatch(await page.locator('header h1').innerText(), /\p{Extended_Pictographic}/u, p);
    }
    assert.deepEqual(errs, []);
  });
});

test('Việc cần làm (/api/actions): 1 danh sách mọi nguồn, lọc quyền, hoãn / bỏ qua, không trùng', async () => {
  const D = await (await req(owner, pre + '/api/actions')).json();
  assert.ok(D.health && 'score' in D.health, 'kèm điểm sức khỏe');
  assert.equal(D.wsId, A.id);
  assert.ok(D.items.length && D.items.every((x) => x.id && x.srcLabel && ['critical', 'warning', 'info'].includes(x.level)));
  assert.equal(new Set(D.items.map((x) => x.id)).size, D.items.length, 'không trùng khoá');
  assert.equal(new Set(D.items.map((x) => x.title.toLowerCase())).size, D.items.length, 'không trùng tiêu đề');
  const L = { critical: 0, warning: 1, info: 2 };
  assert.deepEqual(D.items.map((x) => L[x.level]), D.items.map((x) => L[x.level]).sort(), 'gấp lên trước');
  // Việc Gấp: phải ghi lý do, chỉ ẩn 7 ngày, vẫn được báo trong hiddenItems
  const c = D.items.find((i) => i.src !== 'task' && i.level === 'critical');
  if (c) {
    assert.equal((await req(owner, pre + '/api/actions/hide', { id: c.id, days: 30 })).status, 400, 'việc Gấp không ghi lý do → từ chối');
    const r = await (await req(owner, pre + '/api/actions/hide', { id: c.id, days: 30, reason: 'Khách bảo trì web' })).json();
    assert.equal(r.days, 7, 'việc Gấp ẩn tối đa 7 ngày');
    const DC = await (await req(owner, pre + '/api/actions')).json();
    assert.ok(!DC.items.some((i) => i.id === c.id));
    assert.deepEqual(DC.hiddenItems.map((h) => [h.id, h.reason]), [[c.id, 'Khách bảo trì web']]);
    assert.equal(DC.counts.hiddenCritical, 1);
    assert.equal((await req(owner, pre + '/api/actions/unhide-all', {})).status, 200);
  }
  const x = D.items.find((i) => i.src !== 'task' && i.level !== 'critical');
  assert.equal((await req(sale, pre + '/api/actions/hide', { id: x.id, days: 7 })).status, 403, 'sale không hoãn việc chung');
  assert.equal((await req(owner, pre + '/api/actions/hide', { id: x.id, days: 3 })).status, 400);
  assert.equal((await req(owner, pre + '/api/actions/hide', { id: x.id, days: 30 })).status, 200);
  const D2 = await (await req(owner, pre + '/api/actions')).json();
  assert.ok(!D2.items.some((i) => i.id === x.id)); assert.equal(D2.hidden, 1);
  assert.equal((await req(owner, pre + '/api/actions/unhide-all', {})).status, 200);
  assert.ok((await (await req(owner, pre + '/api/actions')).json()).items.some((i) => i.id === x.id));
  // Sale: chỉ việc thuộc quyền (khách liên hệ), không có việc tối ưu Ads
  const S = await (await req(sale, pre + '/api/actions')).json();
  assert.ok(S.items.every((i) => !['optimize.view', 'dashboard.view'].includes(i.perm)));
  // Bản nhanh cho Tổng quan giữ dạng cũ
  const T = await (await req(owner, pre + '/api/today')).json();
  assert.ok(T.items.every((i) => i.src !== 'opp' && i.src !== 'idea' && i.src !== 'cro'), 'Tổng quan không gọi nguồn chậm');
});

test('[UI] Tổng quan ≤ 6 khối; liên kết tới IP chờ duyệt / sức khỏe website mở đúng chỗ', async (t) => {
  await uiRun(t, async (newPage) => {
    const page = await newPage({ viewport: { width: 1280, height: 860 } });
    const [name, value] = owner.split('=');
    await page.context().addCookies([{ name, value, url: base }]);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(base + pre + '/');
    await page.waitForSelector('#statusBar .sdot');
    const blocks = await page.evaluate(() => [...document.querySelectorAll('main > *')].filter((x) => x.offsetHeight > 0 && !['cmpNote', 'moreKpis'].includes(x.id)).map((x) => x.id || x.className));
    assert.ok(blocks.length <= 6, JSON.stringify(blocks));
    assert.equal(await page.locator('#alertsCard').count(), 0, 'cảnh báo đã nằm trong Việc cần làm');
    assert.equal(await page.locator('#sMore').evaluate((d) => d.open), false, 'số liệu phụ thu gọn');
    await page.goto(base + pre + '/#flagsCard');
    await page.waitForSelector('#flagsCard', { state: 'visible' });
    assert.equal(await page.locator('#wasteCard').isVisible(), false);
    await page.goto(base + pre + '/#healthCard');
    await page.waitForSelector('#healthCard', { state: 'visible' });
    assert.deepEqual(errs, []);
  });
});

test('[UI] Giai đoạn 4: mỗi chủ đề một chỗ — Cơ hội tăng trưởng chia về đúng trang, Gọi khách & Chất lượng ở Khách liên hệ, ngân sách một chỗ', async (t) => {
  await uiRun(t, async (newPage) => {
    const page = await newPage({ viewport: { width: 1280, height: 860 } });
    const [name, value] = owner.split('=');
    await page.context().addCookies([{ name, value, url: base }]);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    // Khách liên hệ: 3 tab, Gọi khách (từ Chuyển đổi website) và Chất lượng (từ Cơ hội tăng trưởng)
    await page.goto(base + pre + '/leads#goi-khach');
    await page.waitForSelector('#salesPart h2');
    assert.deepEqual((await page.locator('#pageTabs button:visible').allInnerTexts()).map((s) => s.trim()), ['Danh sách', 'Gọi khách', 'Chất lượng']);
    assert.equal(await page.locator('#pg-ds').isVisible(), false, 'chỉ hiện tab đang chọn');
    assert.match(await page.locator('#salesPart').innerText(), /Lead đang chờ gọi/);
    await page.click('#pageTabs [data-p="chat-luong"]');
    await page.waitForSelector('#qualityPart [data-r=kpi] .p-kpi');
    assert.match(await page.locator('#qualityPart h2').innerText(), /Từ khóa nào ra khách thật/);
    await page.click('#pageTabs [data-p="ds"]');
    assert.equal(await page.locator('#pg-ds').isVisible(), true);
    // Đường dẫn cũ tự chuyển tới chỗ mới
    for (const [old, now, sel] of [['/convert#sale', /\/leads#goi-khach$/, '#salesPart h2'], ['/growth#chat-luong', /\/leads#chat-luong$/, '#qualityPart h2'],
      ['/growth#seo', /\/seo#quang-cao$/, '#part-quang-cao h2'], ['/analytics#seo200', /\/seo#200-yeu-to$/, '#part-200-yeu-to h2'], ['/growth#da-kenh', /\/analytics#da-kenh$/, '#partCh h2'], ['/growth#pheu', /\/kpi#pheu$/, '#funPart h2'],
      ['/growth#trang-dich', /\/convert#trang-dich$/, '#lpPart h2'], ['/growth', /\/coach$/, '#list'], ['/business#ngan-sach', /\/optimize#ngan-sach$/, '#allocPart h2'], ['/kpi#cro', /\/convert#phan-tich$/, '#croFunnel'],
      // Gộp chức năng trùng: mục tiêu từng chỉ số → Lợi nhuận & mục tiêu; bảng theo chiến dịch/thiết bị/kênh → Số liệu chi tiết
      ['/kpi#muc-tieu', /\/business#muc-tieu$/, '#kpiTgPart tr[data-id] .tsave'], ['/kpi#chia', /\/analytics#doanh-thu$/, '#partBd th']]) {
      await page.goto(base + pre + old);
      await page.waitForURL(now);
      await page.waitForSelector(sel, { state: 'visible' });
    }
    // Website: tab đầu là Trang đích (số liệu đọc trang + hành trình + AI chấm điểm), không còn tab Sale
    await page.goto(base + pre + '/convert');
    await page.waitForSelector('#jPart h2');
    assert.equal(await page.locator('#tabs [data-t="sale"]').count(), 0);
    assert.equal((await page.locator('#tabs button.active').innerText()).trim(), 'Trang đích');
    assert.equal((await page.locator('h1').first().innerText()).trim(), 'Website');
    // Chỉ số chính: không còn phần tối ưu website
    await page.goto(base + pre + '/kpi');
    await page.waitForSelector('#tabs button');
    assert.equal(await page.locator('#tabs [data-t="cro"]').count(), 0);
    // Ngân sách: Dựng chiến dịch → điền sẵn ngân sách tháng ở Tối ưu → Ngân sách
    await page.goto(base + pre + '/optimize?monthly=12000000#ngan-sach');
    await page.waitForSelector('#allocPart h2');
    await page.waitForFunction(() => document.querySelector('#pMonthly').value.replace(/\D/g, '') === '12000000');
    assert.equal(await page.locator('#tabs [data-t="ngan-sach"]').innerText().then((s) => s.trim().startsWith('Ngân sách')), true);
    // Tìm nhanh bằng tên cũ vẫn ra chỗ mới
    await page.keyboard.press('Control+k');
    await page.fill('.ag-pal input', 'gọi khách đúng hạn');
    await page.waitForSelector('.ag-pal li');
    assert.match(await page.locator('.ag-pal li').first().innerText(), /Gọi khách đúng hạn/);
    assert.deepEqual(errs, []);
  });
});

test('Giai đoạn 1: màu chỉ ở ui.css, không còn confirm() của trình duyệt, api/toast/busy chỉ 1 bản (core.js)', async () => {
  const fs = await import('node:fs'), path = await import('node:path');
  const dir = path.join(import.meta.dirname, '..', 'public');
  const files = [...fs.readdirSync(dir).filter((f) => f.endsWith('.html')),
    ...['parts', 'cro5'].flatMap((d) => fs.readdirSync(path.join(dir, d)).filter((f) => f.endsWith('.js')).map((f) => d + '/' + f))];
  for (const f of files) {
    const s = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.doesNotMatch(s, /:root\s*\{/, `${f}: màu khai báo riêng — chỉ để trong ui.css`);
    assert.doesNotMatch(s, /(?<![\w.])confirm\(/, `${f}: dùng UI.confirm thay cho confirm()`);
    assert.doesNotMatch(s, /function (api|toast|busy)\(|const (api|toast|busy) = /, `${f}: api/toast/busy đã có trong core.js`);
    // Thẻ số kiểu cũ (.kpi nền nhạt) có 1 bản trong ui.css; trang chỉ được viết đè khi cần kiểu khác
    assert.doesNotMatch(s, /\.kpi \{ background: var\(--soft\); border-radius: 8px; padding: 10px 12px; min-width: 0; \}/, `${f}: thẻ số .kpi đã có trong ui.css`);
  }
  // Trang có khung app nạp core.js trước mã của trang; trang đứng riêng (đăng nhập…) tự gắn
  const html = await (await req(owner, pre + '/leads')).text();
  assert.ok(html.indexOf('/core.js?v=') > 0 && html.indexOf('/core.js?v=') < html.indexOf('</head>'), 'core.js nằm trong <head>');
  for (const p of ['/login', '/signup']) assert.match(await (await fetch(base + p)).text(), /src="\/core\.js/, p);
  const js = await fetch(base + '/core.js');
  assert.equal(js.status, 200);
  assert.match(await js.text(), /window\.UI = /);
});

test('[UI] Giai đoạn 1: hộp xác nhận chung, thông báo lỗi có "Thử lại", trạng thái rỗng & thẻ số chung', async (t) => {
  await uiRun(t, async (newPage) => {
    const page = await newPage({ viewport: { width: 1280, height: 860 } });
    const [name, value] = owner.split('=');
    await page.context().addCookies([{ name, value, url: base }]);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    let native = 0; page.on('dialog', (d) => { native++; d.dismiss(); });
    await page.goto(base + pre + '/leads');
    await page.waitForSelector('#kpis .ui-kpi');
    assert.equal(await page.locator('#kpis .ui-kpi').count(), 6, 'thẻ số dùng mẫu chung');
    // Việc nguy hiểm, không hoàn tác: nút đỏ đúng động từ, con trỏ đứng ở Huỷ, Esc = huỷ
    let res = page.evaluate(() => UI.confirm('Xoá dòng này? Dữ liệu sẽ mất vĩnh viễn.'));
    await page.waitForSelector('.ui-dlg');
    assert.equal(await page.locator('.ui-dlg h3').innerText(), 'Xoá dòng này?');
    assert.match(await page.locator('.ui-dlg .ui-chips').innerText(), /Không hoàn tác được/);
    assert.equal(await page.locator('.ui-dlg button.danger').innerText(), 'Xoá');
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Huỷ', 'việc nguy hiểm: Enter không lỡ tay đồng ý');
    await page.keyboard.press('Escape');
    assert.equal(await res, false);
    assert.equal(await page.locator('.ui-dlg').count(), 0);
    // Thay đổi trên Google Ads: có nhãn, bấm nút chính = đồng ý
    res = page.evaluate(() => UI.confirm('Áp dụng "Tăng ngân sách" trên Google Ads?'));
    await page.waitForSelector('.ui-dlg');
    assert.match(await page.locator('.ui-dlg .ui-chips').innerText(), /Thay đổi trên Google Ads/);
    await page.click('.ui-dlg button.primary');
    assert.equal(await res, true);
    // Lỗi khi bấm nút → nút mở lại, thông báo đỏ có "Thử lại" và thử lại chạy lại đúng việc
    await page.evaluate(() => { const b = document.createElement('button'); b.id = 'tBusy'; document.body.appendChild(b); window.__n = 0;
      b.onclick = () => busy(b, async () => { window.__n++; throw new Error('Google Ads đang bận'); }); });
    await page.click('#tBusy');
    await page.waitForSelector('#toast.is-bad .ui-toast-act');
    assert.match(await page.locator('#toast').innerText(), /Google Ads đang bận/);
    assert.equal(await page.locator('#tBusy').isDisabled(), false);
    await page.click('#toast .ui-toast-act');
    await page.waitForFunction(() => window.__n === 2);
    // Trạng thái rỗng: nói vì sao + 1 nút làm tiếp (GA4 / Search Console đã chuyển từ Tổng quan sang Báo cáo)
    await page.goto(base + pre + '/analytics#web');
    await page.waitForSelector('#partWeb [data-r=ga4] .ui-empty');
    assert.equal(await page.locator('#partWeb [data-r=ga4] .ui-empty a').getAttribute('href'), pre + '/start#sec-gsc');
    assert.equal(await page.locator('#partWeb canvas[data-r=hour]').count(), 1, 'click theo giờ (thật / nghi ảo) ở Báo cáo');
    await page.goto(base + pre + '/');
    await page.waitForSelector('#sMore', { state: 'attached' });
    assert.equal(await page.locator('#ga4, #gscq, #cHour, #cGsc').count(), 0, 'Tổng quan không còn GA4 / Search Console / click theo giờ');
    assert.equal(await page.locator('#sMore a[href$="/analytics#web"]').count(), 1);
    assert.equal(native, 0, 'không còn hộp thoại của trình duyệt');
    assert.deepEqual(errs, []);
  });
});
