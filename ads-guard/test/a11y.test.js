// Giai đoạn 5: khả năng tiếp cận — quét mọi trang bằng axe-core (WCAG 2.1 A + AA), cả nền sáng và nền tối,
// trên dữ liệu mẫu (scripts/seed-demo.js) để có đủ bảng, nhãn, nút như khi dùng thật.
// Cần gói axe-core (CI cài cùng Playwright). REQUIRE_UI=1 mà thiếu → lỗi; không thì bỏ qua kèm lý do.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { uiRun } = await import('./ui.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-a11y-'));
const dbPath = path.join(dir, 'demo.db');
let server, base, cookie;

before(async () => {
  execFileSync(process.execPath, ['--no-warnings', path.join(import.meta.dirname, '..', 'scripts', 'seed-demo.js')],
    { env: { ...process.env, DB_PATH: dbPath, ENV_FILE: '/nonexistent' }, stdio: 'ignore' });
  server = createServer(openDb(dbPath), { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  cookie = (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) })).headers.get('set-cookie').split(';')[0];
});
after(() => { server?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

function loadAxe(t) {
  try { return createRequire(import.meta.url)('axe-core'); } catch (e) {
    if (process.env.REQUIRE_UI === '1') throw new Error(`REQUIRE_UI=1 nhưng không tải được axe-core: ${e.message}`);
    t.skip('Máy này chưa cài axe-core (npm install --no-save axe-core) — bỏ qua quét khả năng tiếp cận');
    return null;
  }
}

const PAGES = ['/', '/leads', '/coach', '/kpi', '/analytics', '/convert', '/optimize', '/seo', '/protect', '/settings', '/start', '/setup', '/measure',
  '/business', '/zalo', '/conversions', '/campaigns', '/adsplus', '/connect', '/clients', '/team', '/tasks', '/exec', '/status', '/billing', '/audits', '/mcc', '/saas'];

for (const scheme of ['light', 'dark']) {
  // Tên bắt đầu bằng test('[UI] để job "Giao diện" của CI tìm thấy file này
  test('[UI] Giai đoạn 5: không lỗi WCAG 2.1 AA trên mọi trang (nền ' + (scheme === 'light' ? 'sáng' : 'tối') + ')', async (t) => {
    const axe = loadAxe(t); if (!axe) return;
    await uiRun(t, async (newPage) => {
      const page = await newPage({ viewport: { width: 1280, height: 900 }, colorScheme: scheme });
      const [name, value] = cookie.split('=');
      await page.context().addCookies([{ name, value, url: base }]);
      const bad = [];
      for (const u of [...PAGES, '/login']) {
        await page.goto(base + u, { waitUntil: 'networkidle' });
        // Mở trang không được hiện thông báo lỗi JS (lỗi bắt trong try/catch rồi toast(e.message) không hiện ở pageerror)
        const toast = await page.evaluate(() => { const t = document.getElementById('toast'); return t && t.style.display !== 'none' ? t.textContent.trim() : ''; });
        if (/Cannot read|is not a function|is not defined|undefined|null|NaN|TypeError|ReferenceError/.test(toast)) bad.push(`${u} thông báo lỗi khi mở trang: ${toast}`);
        await page.addScriptTag({ content: axe.source });
        const r = await page.evaluate(() => window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] }));
        for (const v of r.violations) for (const n of v.nodes.slice(0, 3)) bad.push(`${u} ${v.id}: ${n.target.join(' ')} — ${(n.failureSummary || '').split('\n').slice(1, 2).join('').trim()}`);
      }
      assert.deepEqual(bad, [], 'lỗi khả năng tiếp cận:\n' + bad.join('\n'));
    });
  });
}

// Giai đoạn 6b: mọi ô nhập có nhãn viết trong mã nguồn (không còn đoán nhãn lúc chạy). Bấm qua từng tab vì tab ẩn không được axe quét.
test('[UI] Giai đoạn 6b: mọi ô nhập trên mọi trang, mọi tab đều có nhãn', async (t) => {
  await uiRun(t, async (newPage) => {
    const page = await newPage({ viewport: { width: 1280, height: 900 } });
    const [name, value] = cookie.split('=');
    await page.context().addCookies([{ name, value, url: base }]);
    const bad = new Set();
    const scan = (where) => page.evaluate((where) => [...document.querySelectorAll('input:not([type=hidden]), select, textarea')]
      .filter((f) => !(f.labels && f.labels.length) && !f.getAttribute('aria-label') && !f.getAttribute('aria-labelledby') && !f.title)
      .map((f) => `${where} ${f.tagName.toLowerCase()}${f.id ? '#' + f.id : ''}${f.className ? '.' + String(f.className).split(' ')[0] : ''} "${f.placeholder || ''}"`), where);
    for (const u of PAGES) {
      await page.goto(base + u, { waitUntil: 'networkidle' });
      (await scan(u)).forEach((x) => bad.add(x));
      const tabs = page.locator('.tabs button, [role=tablist] [role=tab]');
      const n = await tabs.count();
      for (let i = 0; i < n; i++) {
        try { await tabs.nth(i).click({ timeout: 2000 }); } catch { continue; }
        await page.waitForTimeout(150);
        (await scan(u + ' tab ' + (i + 1))).forEach((x) => bad.add(x));
      }
    }
    assert.deepEqual([...bad], [], 'ô nhập chưa có nhãn:\n' + [...bad].join('\n'));
  });
});
