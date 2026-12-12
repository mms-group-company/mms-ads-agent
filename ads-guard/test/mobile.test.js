// Giai đoạn 6b (kế hoạch UX mục 7): dùng trên điện thoại — không tràn ngang, nút đủ to để chạm (≥44px),
// thanh tab dài thành ô chọn, biểu đồ nhiều chỉ số chỉ hiện 1 chỉ số kèm nút chuyển,
// mỗi khung chỉ 1 nút chính (nút tô màu nhấn).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { uiRun } = await import('./ui.js');

let server, base, cookie;
before(async () => {
  const db = openDb(':memory:');
  // Có số liệu 14 ngày để Tổng quan vẽ biểu đồ (CI chạy riêng test [UI] nên tự chuẩn bị ở đây)
  const ins = db.prepare('INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, status, impressions, clicks, cost, conversions, conv_value, invalid_clicks, budget) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  for (let i = 1; i <= 14; i++) ins.run(new Date(Date.now() - i * 864e5).toISOString().slice(0, 10), 'c1', 'Chiến dịch 1', 'SEARCH', 'ENABLED', 1000, 50 + i, 300000 + i * 1000, 2, 0, 1, 500000);
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
  // Danh sách nhiều dòng (khách liên hệ, việc) để bắt lỗi "mỗi dòng 1 nút chính"
  const post = (path, body) => fetch(base + path, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const A = server.clients.create({ name: 'Khách A', website: 'a.vn' });
  for (let i = 0; i < 4; i++) {
    { const r = await post('/api/leads', { name: 'Khách ' + i, phone: '091234567' + i, source: 'call' }); assert.equal(r.status, 200, await r.text()); }
    { const r = await post('/api/tasks', { ws_id: A.id, title: 'Việc thử ' + i }); assert.equal(r.status, 200, await r.text()); }
  }
});
after(() => server?.close());

const PAGES = ['/', '/leads', '/coach', '/kpi', '/optimize', '/start', '/analytics'];

test('[UI] Giai đoạn 6b: các trang chính dùng được trên điện thoại', async (t) => {
  await uiRun(t, async (newPage) => {
    const { devices } = (await import('node:module')).createRequire(import.meta.url)('playwright');
    const page = await newPage({ ...devices['iPhone 13'] });
    const [name, value] = cookie.split('=');
    await page.context().addCookies([{ name, value, url: base }]);
    const errs = [];
    page.on('pageerror', (e) => errs.push(page.url() + ': ' + e.message));
    const seen = {};
    for (const p of PAGES) {
      await page.goto(base + p, { waitUntil: 'networkidle' });
      await page.waitForTimeout(400);
      const r = await page.evaluate(() => {
        const vis = (el) => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0 && b.right > 0 && b.left < innerWidth && getComputedStyle(el).visibility !== 'hidden'; };
        return {
          overflow: document.documentElement.scrollWidth - innerWidth,
          small: [...document.querySelectorAll('button, a.btn, select, input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color])')]
            .filter(vis).filter((el) => el.getBoundingClientRect().height < 44)
            .map((el) => `${el.tagName} "${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 20)}" ${Math.round(el.getBoundingClientRect().height)}px`),
          tabsel: [...document.querySelectorAll('.ui-tabsel')].filter(vis).length,
          bigTabs: [...document.querySelectorAll('.tabs.has-sel')].filter(vis).length,
          chartsw: document.querySelectorAll('.ui-chartsw').length,
        };
      });
      seen[p] = r;
      assert.ok(r.overflow <= 1, `${p}: tràn ngang ${r.overflow}px`);
      assert.deepEqual(r.small, [], `${p}: nút/ô nhập thấp hơn 44px`);
      assert.equal(r.bigTabs, 0, `${p}: thanh tab dài vẫn hiện trên điện thoại`);
    }
    assert.ok(seen['/analytics'].tabsel >= 1 && seen['/leads'].tabsel >= 1, 'thanh tab dài thành ô chọn');
    assert.ok(seen['/'].chartsw >= 1, 'biểu đồ Tổng quan có nút chuyển chỉ số');

    // Ô chọn thay tab: đổi lựa chọn → đúng tab được bật; mỗi biểu đồ chỉ hiện 1 chỉ số
    await page.goto(base + '/analytics', { waitUntil: 'networkidle' });
    await page.waitForTimeout(400);
    const sel = page.locator('.ui-tabsel').first();
    const opts = await sel.locator('option').allTextContents();
    assert.ok(opts.length >= 4);
    await sel.selectOption({ index: 2 });
    await page.waitForTimeout(200);
    const active = await page.evaluate(() => { const b = document.querySelector('.tabs.has-sel button.active, .tabs.has-sel [aria-selected=true]'); return b && b.textContent.trim(); });
    assert.equal(active, opts[2].trim());

    await page.goto(base + '/', { waitUntil: 'networkidle' });
    await page.waitForTimeout(400);
    // Biểu đồ nằm trong mục thu gọn → mở mục đó như người dùng bấm vào
    await page.evaluate(() => { const d = document.querySelector('.ui-chartsw')?.closest('details'); if (d) d.open = true; });
    await page.waitForTimeout(150);
    const sw = page.locator('.ui-chartsw:visible').first();
    // Biểu đồ đi kèm: nút chuyển nằm ngay trước khung chứa canvas
    const shown = () => sw.evaluate((el) => { let n = el.nextElementSibling; const cv = n.tagName === 'CANVAS' ? n : n.querySelector('canvas'); const c = Chart.getChart(cv); return c.data.datasets.map((_, i) => c.isDatasetVisible(i)); });
    assert.deepEqual(await shown(), [true, false], 'chỉ hiện chỉ số đầu');
    await sw.locator('button').nth(1).click();
    await page.waitForTimeout(150);
    assert.deepEqual(await shown(), [false, true], 'bấm nút → chuyển sang chỉ số thứ hai');
    assert.equal(await sw.locator('button').nth(1).getAttribute('aria-pressed'), 'true');
    assert.deepEqual(errs, []);
  });
});

// Nút chính = nút tô nền màu nhấn (đo bằng màu thật, không theo tên class). Mỗi khung (thẻ, mục, hộp thoại) tối đa 1 nút.
// Không tính tab, menu, nút bật/tắt (aria-pressed / aria-selected).
function primaries() {
  const probe = document.createElement('i'); probe.style.background = 'var(--accent)'; document.body.append(probe);
  const acc = getComputedStyle(probe).backgroundColor; probe.remove();
  const skip = '.tabs, [role=tablist], .ag-side, .ag-sub, .ag-top, .ag-mtop, .ag-bottom, .ui-chartsw, .seg, .steps-bar, #toast';
  const g = new Map();
  for (const e of document.querySelectorAll('button, a.btn, a.go, a[role=button]')) {
    const b = e.getBoundingClientRect(), cs = getComputedStyle(e);
    if (!b.width || !b.height || cs.visibility === 'hidden' || e.closest(skip) || e.matches('[aria-pressed], [aria-selected]')) continue;
    if (cs.backgroundColor !== acc) continue;
    const c = e.closest('dialog, .ui-dlg, details, .card, section, header') || document.body;
    if (!g.has(c)) g.set(c, []);
    g.get(c).push(e.textContent.trim().slice(0, 30));
  }
  return [...g].filter(([, v]) => v.length > 1).map(([c, v]) => `${c.id || c.className || c.tagName}: ${v.join(' · ')}`);
}

const ALL = ['/', '/leads', '/coach', '/kpi', '/analytics', '/convert', '/optimize', '/seo', '/protect', '/settings', '/start', '/setup', '/measure',
  '/business', '/zalo', '/conversions', '/campaigns', '/adsplus', '/connect', '/clients', '/team', '/tasks', '/exec', '/status', '/billing', '/audits', '/mcc', '/saas'];

test('[UI] Giai đoạn 6b: mỗi khung chỉ 1 nút chính, trên mọi trang và mọi tab', async (t) => {
  await uiRun(t, async (newPage) => {
    const page = await newPage({ viewport: { width: 1280, height: 900 } });
    const [name, value] = cookie.split('=');
    await page.context().addCookies([{ name, value, url: base }]);
    const bad = [];
    for (const p of ALL) {
      await page.goto(base + p, { waitUntil: 'networkidle' });
      await page.waitForTimeout(300);
      const n = await page.locator('.tabs button, [role=tablist] [role=tab]').count();
      for (let i = -1; i < n; i++) {
        if (i >= 0) {
          await page.evaluate((k) => document.querySelectorAll('.tabs button, [role=tablist] [role=tab]')[k].click(), i);
          await page.waitForTimeout(150);
        }
        for (const x of await page.evaluate(primaries)) bad.push(`${p}${i < 0 ? '' : ' (tab ' + (i + 1) + ')'} — ${x}`);
      }
    }
    assert.deepEqual([...new Set(bad)], [], 'khung có hơn 1 nút chính');
    // Có danh sách nhiều dòng thật để test không qua "nhờ trống"
    await page.goto(base + '/tasks', { waitUntil: 'networkidle' });
    assert.ok(await page.locator('[data-a="done"]').count() >= 4, 'có đủ dòng việc để kiểm tra');
  });
});
