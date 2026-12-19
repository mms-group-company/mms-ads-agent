// F2.3 Kiểm tra đo lường hằng ngày: trang đích (mã theo dõi, thẻ Google, đồng ý cookie), Google nhận chuyển đổi, chất lượng dữ liệu
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { makeMeasureCheck, scanHtml } = await import('../src/measurecheck.js');
const { createServer } = await import('../src/server.js');
const { uiRun } = await import('./ui.js');

const DAY = 86400_000;
const PAGE_OK = `<html><head><script async src="https://www.googletagmanager.com/gtag/js?id=AW-123456789"></script>
  <script>gtag('consent','default',{ad_storage:'denied'});gtag('config','AW-123456789');</script>
  <script src="https://guard.example/t.js" defer></script></head><body>Niềng răng</body></html>`;
const PAGE_BAD = '<html><head><script src="https://other.example/c/khac/t.js"></script></head><body></body></html>';

function setup({ html = PAGE_OK, status = 200, diag = null, consent = 'off', uploadOn = true } = {}) {
  const db = openDb(':memory:');
  const now = Date.now();
  const st = db.prepare('INSERT INTO sessions (id, gclid, landing_url, started_at, last_seen_at, finalized) VALUES (?,?,?,?,?,1)');
  for (let i = 0; i < 5; i++) st.run(`s${i}`, `G${i}`, 'https://nhakhoa.vn/nieng-rang?gclid=G' + i, now - i * 3600_000, now);
  const m = new Map(), settings = { get: (k) => m.get(k) ?? null, set: (o) => { for (const [k, v] of Object.entries(o)) v === null ? m.delete(k) : m.set(k, String(v)); } };
  const calls = [];
  const fetchImpl = async (url) => { calls.push(url); return new Response(html, { status, headers: { 'content-type': 'text/html' } }); };
  const mc = makeMeasureCheck({ db, settings, fetchImpl, adsDiag: diag ? async () => diag : null, uploadOn: () => uploadOn, consentMode: () => consent });
  return { db, mc, calls, settings };
}

test('đọc trang: mã theo dõi của dự án, thẻ Google, Consent Mode', () => {
  const a = scanHtml(PAGE_OK, { base: 'https://nhakhoa.vn/' });
  assert.deepEqual(a, { tjs: 'ok', delayed: false, aw: ['AW-123456789'], ga: false, gtm: false, gtmIds: [], gcm: true, cmp: false, agConsent: false, tagGateway: false, googleCdn: true });
  assert.equal(scanHtml(PAGE_BAD, { base: 'https://nhakhoa.vn/' }).tjs, 'other');
  assert.equal(scanHtml('<script src="/c/abc/t.js"></script>', { tjsPath: '/c/abc/t.js', base: 'https://x.vn/' }).tjs, 'ok');
  assert.equal(scanHtml('<p>trống</p>').tjs, 'missing');
  assert.equal(scanHtml('<script src="https://cdn.cookiebot.com/uc.js"></script>').cmp, true);
  assert.equal(scanHtml("<script>adsGuard('consent', true)</script>").agConsent, true);
});

test('trang tốt + Google nhận đủ → không có việc; chạy tối đa 1 lần / ngày', async () => {
  const { mc, calls } = setup({ diag: { clients: [{ total: 100, ok: 97, alerts: [] }] } });
  const r = await mc.run();
  assert.equal(r.site.url, 'https://nhakhoa.vn/nieng-rang');
  assert.equal(r.site.tjs, 'ok');
  assert.equal(r.google.rate, 0.97);
  assert.deepEqual(r.issues.filter((x) => !x.key.startsWith('mc_dq_') && x.level !== 'info'), []);
  assert.deepEqual(r.issues.filter((x) => x.level === 'info').map((x) => x.key), ['mc_gateway'], 'chỉ còn gợi ý bật Tag Gateway');
  await mc.run();
  assert.equal(calls.length, 1, 'trong ngày không mở lại trang');
  await mc.run({ force: true });
  assert.equal(calls.length, 2);
});

test('mất mã theo dõi, không có thẻ Google, Google nhận ít → mỗi lỗi 1 việc kèm cách sửa', async () => {
  const { mc } = setup({ html: '<html><body>Trang mới</body></html>', consent: 'required',
    diag: { clients: [{ total: 50, ok: 20, alerts: [{ error: 'CLICK_NOT_FOUND', pct: 0.55 }] }] } });
  const r = await mc.run();
  const by = Object.fromEntries(r.issues.map((x) => [x.key, x]));
  assert.equal(by.mc_tjs.level, 'critical'); assert.match(by.mc_tjs.fix, /Gắn lại mã theo dõi/); assert.equal(by.mc_tjs.href, '/connect');
  assert.ok(by.mc_gtag);
  assert.match(by.mc_consent.title, /adsGuard\('consent', true\)/);
  assert.equal(by.mc_upload.level, 'critical'); assert.match(by.mc_upload.title, /40%/); assert.match(by.mc_upload.fix, /tài khoản Ads/);
  const todo = mc.todo();
  assert.equal(todo.length, r.issues.length);
  assert.ok(todo.every((t) => t.href && t.cta && /Cách sửa:/.test(t.detail)));
});

test('trang lỗi / mã của dự án khác / chất lượng dữ liệu xấu', async () => {
  let { mc } = setup({ status: 500 });
  assert.match((await mc.run()).issues.find((x) => x.key === 'mc_site').detail, /lỗi 500/);
  ({ mc } = setup({ html: PAGE_BAD }));
  assert.match((await mc.run()).issues.find((x) => x.key === 'mc_tjs').title, /dự án khác/);
  // Google Ads báo 200 click mà website chỉ có 5 lượt có mã click → mất mã click
  const s = setup();
  s.db.prepare('INSERT OR REPLACE INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(new Date(Date.now() + 7 * 3600_000 - DAY).toISOString().slice(0, 10), '1', 'A', 'SEARCH', 'ENABLED', 1000, 200, 1e6, 0, 0, 0, 1e6);
  const q = (await s.mc.run()).issues.find((x) => x.key === 'mc_dq_gclid_land');
  assert.equal(q.level, 'critical'); assert.match(q.fix, /tự gắn thẻ/);
});

let server, base, cookie;
before(async () => {
  const db = openDb(':memory:');
  // Kết quả kiểm tra đã lưu (không mở mạng trong test)
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('_measureCheck', ?, 0)").run(JSON.stringify({ at: Date.now(), ok: false,
    site: { url: 'https://nhakhoa.vn/nieng-rang', tjs: 'missing', aw: [], ga: false, gtm: false, gcm: false, cmp: false, agConsent: false },
    google: { total: 50, ok: 20, rate: 0.4, alerts: [{ error: 'CLICK_NOT_FOUND', pct: 0.55 }] },
    issues: [{ key: 'mc_tjs', level: 'critical', title: 'Trang đích quảng cáo không còn mã theo dõi Ads Guard', detail: 'https://nhakhoa.vn/nieng-rang — không thấy t.js.', fix: 'Gắn lại mã theo dõi.', href: '/connect', cta: 'Gắn lại mã' }] }));
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => server?.close());

test('[route] kết quả kiểm tra + Việc cần làm có lỗi đo lường', async () => {
  const H = { cookie };
  const c = await (await fetch(base + '/api/setup/check', { headers: H })).json();
  assert.equal(c.issues[0].key, 'mc_tjs');
  const t = await (await fetch(base + '/api/today', { headers: H })).json();
  const items = t.items || t.todo || t;
  assert.ok(JSON.stringify(items).includes('không còn mã theo dõi'), 'Việc cần làm có lỗi mất mã theo dõi');
});

test('[UI] Đo lường → Chất lượng dữ liệu: kết quả kiểm tra hằng ngày, việc cần sửa có nút', async (t) => {
  await uiRun(t, async (newPage) => {
    const page = await newPage({ viewport: { width: 1280, height: 900 } });
    const [name, value] = cookie.split('=');
    await page.context().addCookies([{ name, value, url: base }]);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(base + '/measure#chat-luong', { waitUntil: 'networkidle' });
    await page.waitForSelector('#mc .chk');
    const txt = await page.locator('#mc').innerText();
    assert.match(txt, /Không có mã theo dõi/); assert.match(txt, /20\/50/); assert.match(txt, /1 việc cần sửa/);
    assert.equal(await page.locator('#mc a.btn[href$="/connect"]').count(), 1);
    assert.deepEqual(errs, []);
  });
});

test('G4.1 Google Tag Gateway: thẻ Google tải từ tên miền website → đã bật; từ googletagmanager.com → gợi ý bật (không tính là lỗi)', async () => {
  const gw = scanHtml('<script async src="https://nhakhoa.vn/metrics/?id=G-ABC12345"></script><script>gtag("config","AW-123456789")</script>', { base: 'https://www.nhakhoa.vn/' });
  assert.equal(gw.tagGateway, true); assert.equal(gw.googleCdn, false);
  assert.equal(scanHtml('<script src="https://evil.vn/x/?id=G-ABC12345"></script>', { base: 'https://nhakhoa.vn/' }).tagGateway, false, 'tên miền khác không tính');
  assert.equal(scanHtml('<script src="https://nhakhoa.vn/app.js?id=G-ABC12345"></script>', { base: 'https://nhakhoa.vn/' }).tagGateway, false, 'file js thường của website không tính');
  const { mc } = setup({ html: PAGE_OK.replace('https://guard.example/t.js', '/t.js') });
  const r = await mc.run({ force: true });
  const g = r.issues.find((i) => i.key === 'mc_gateway');
  assert.ok(g, 'gợi ý bật Tag Gateway'); assert.equal(g.level, 'info'); assert.match(g.detail, /14%/);
  assert.equal(r.ok, !r.issues.some((i) => i.level !== 'info'), 'gợi ý (info) không tính là lỗi');
  const { mc: mc2 } = setup({ html: PAGE_OK.replace('https://www.googletagmanager.com/gtag/js?id=AW-123456789', 'https://nhakhoa.vn/gt/?id=AW-123456789').replace('https://guard.example/t.js', '/t.js') });
  assert.ok(!(await mc2.run({ force: true })).issues.some((i) => i.key === 'mc_gateway'));
});
