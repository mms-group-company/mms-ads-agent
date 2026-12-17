// Plugin tăng tốc website (WP Rocket, LiteSpeed…) sao chép t.js về website / trì hoãn chạy:
// t.js vẫn gửi số liệu về đúng máy chủ nhờ địa chỉ máy chủ ghi sẵn; bộ kiểm tra báo rõ thay vì "không thấy".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { makeChannels } = await import('../src/channels.js');
const { makeSettings } = await import('../src/settings.js');

const TRACKER = readFileSync(new URL('../public/t.js', import.meta.url), 'utf8');

// Chạy t.js trong trình duyệt giả, trả về các địa chỉ nó gửi dữ liệu tới
function runTracker(src, cfg) {
  const js = TRACKER.replace('/*__AG_CFG__*/null', () => JSON.stringify(cfg));
  const urls = [], store = {}, ls = {};
  const win = {
    dataLayer: [], location: { href: 'https://shop.vn/?gclid=G1', search: '?gclid=G1', pathname: '/', protocol: 'https:', host: 'shop.vn', origin: 'https://shop.vn' },
    sessionStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    localStorage: { getItem: (k) => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); }, removeItem: (k) => { delete ls[k]; } },
    navigator: { userAgent: 'x', language: 'vi', sendBeacon: (u) => { urls.push(String(u)); return true; } }, screen: { width: 1, height: 1 }, innerWidth: 1, innerHeight: 1, scrollY: 0,
    addEventListener() {}, setTimeout: () => 0, setInterval: () => 0, clearInterval() {}, Date, JSON, Math, Intl, URLSearchParams, Blob: class {}, PerformanceObserver: undefined, performance: { getEntriesByType: () => [] },
    fetch: (u) => { urls.push(String(u)); return Promise.resolve({ ok: true, json: () => Promise.resolve({ b: 0 }) }); },
  };
  win.document = { currentScript: { src, getAttribute: () => null }, cookie: '', readyState: 'complete', referrer: '', documentElement: { scrollHeight: 1 }, body: {}, title: 'x',
    createElement: () => ({ getContext: () => null, setAttribute() {}, style: {} }), addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], head: { appendChild() {} }, visibilityState: 'visible' };
  win.window = win; win.self = win;
  vm.createContext(win);
  vm.runInContext(js, win);
  return urls;
}

test('máy chủ ghi sẵn địa chỉ của mình vào t.js (CFG.b)', async () => {
  const srv = createServer(openDb(':memory:'), { background: false });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const port = srv.address().port;
    const js = await (await fetch(`http://127.0.0.1:${port}/t.js`)).text();
    const cfg = JSON.parse(/var CFG = (\{.*?\}) \|\| \{\}/.exec(js)[1]);
    assert.equal(cfg.b, `http://127.0.0.1:${port}`);
  } finally { srv.close(); }
});

test('t.js bị WP Rocket sao chép về website → vẫn gửi về máy chủ Ads Guard, không gửi vào 404 trên website', async () => {
  const urls = runTracker('https://shop.vn/wp-content/cache/min/1/c/shop/t.js?ver=1796445177', { b: 'https://ads.example.vn/c/shop', k: 'K' });
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(urls.length, 'có gửi dữ liệu');
  assert.ok(urls.every((u) => u.startsWith('https://ads.example.vn/c/shop/')), urls.join('\n'));
  // LiteSpeed gộp file: tên file không còn là t.js
  const ls = runTracker('https://shop.vn/wp-content/litespeed/js/3f2a1b.js?ver=1', { b: 'https://ads.example.vn', k: 'K' });
  assert.ok(ls.length && ls.every((u) => u.startsWith('https://ads.example.vn/')), ls.join('\n'));
});

test('t.js gắn bình thường (kể cả tên miền riêng) → vẫn dùng địa chỉ của thẻ <script>', async () => {
  const urls = runTracker('https://track.shop.vn/t.js', { b: 'https://ads.example.vn', k: 'K' });
  assert.ok(urls.length && urls.every((u) => u.startsWith('https://track.shop.vn/')), urls.join('\n'));
  const old = runTracker('https://ads.example.vn/c/shop/t.js', { k: 'K' }); // bản cũ chưa có CFG.b
  assert.ok(old.length && old.every((u) => u.startsWith('https://ads.example.vn/c/shop/')), old.join('\n'));
});

function channelsWith(html, status = 200) {
  const db = openDb(':memory:'), settings = makeSettings(db);
  db.prepare("INSERT INTO sessions (id, landing_url, started_at) VALUES ('s1', 'https://shop.vn/sp', ?)").run(Date.now());
  return makeChannels({ db, settings, webFetch: async () => new Response(html, { status }) });
}
const oursOf = async (ch) => (await ch.trackingAudit()).items.find((i) => i.key === 'ours');

test('kiểm tra đo lường: mã bị WP Rocket sao chép + trì hoãn → báo lỗi đỏ kèm cách loại trừ', async () => {
  const html = '<script type="text/rocketlazyloadscript" data-minify="1" data-rocket-src="https://shop.vn/wp-content/cache/min/1/c/shop/t.js?ver=1796445177" async></script>';
  const it = await oursOf(channelsWith(html));
  assert.equal(it.status, 'bad');
  assert.match(it.detail, /sao chép về website/);
  assert.match(it.detail, /trì hoãn/);
  assert.ok(it.fix.some((f) => /WP Rocket/.test(f) && /Excluded JavaScript Files/.test(f)));
});

test('kiểm tra đo lường: chỉ trì hoãn (LiteSpeed) → đỏ; gắn đúng → ok; trang trả 403 → chưa rõ, không kết luận thiếu mã', async () => {
  const delayed = await oursOf(channelsWith('<script type="litespeed/javascript" data-src="https://ads.example.vn/c/shop/t.js" async></script>'));
  assert.equal(delayed.status, 'bad'); assert.doesNotMatch(delayed.detail, /sao chép/); assert.match(delayed.detail, /trì hoãn/);
  const good = await oursOf(channelsWith('<script src="https://ads.example.vn/c/shop/t.js" async></script>'));
  assert.equal(good.status, 'ok');
  const blocked = await oursOf(channelsWith('<html>Just a moment...</html>', 403));
  assert.equal(blocked.status, 'unknown'); assert.match(blocked.detail, /HTTP 403/);
  const none = await oursOf(channelsWith('<html>trang</html>'));
  assert.equal(none.status, 'warn'); assert.match(none.detail, /https:\/\/shop\.vn/, 'nói rõ đã quét trang nào');
});
