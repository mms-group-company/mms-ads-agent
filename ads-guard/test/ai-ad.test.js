// AI viết mẫu quảng cáo RSA cho nhóm mới trong luồng Dựng chiến dịch: chỉ trả về để điền ô soạn (không lưu, không gửi Google),
// đúng giới hạn ký tự của Google, chỉ dùng thương hiệu chủ doanh nghiệp khai báo, không đọc được trang đích thì vẫn viết nhưng báo rõ.
// Claude API và trang đích đều giả lập.
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { config } = await import('../src/config.js');
const { writeNewAd } = await import('../src/rsa.js');
const { openDb } = await import('../src/db.js');
const { makeSettings } = await import('../src/settings.js');
const { makeSetup } = await import('../src/setup.js');
const { tmtcTemplate } = await import('../src/searchdrafts.js');
const { createServer } = await import('../src/server.js');

const OUT = {
  headlines: ['Cầu nâng 1 trụ rửa xe', 'Báo giá cầu nâng 1 trụ', 'Cầu nâng Heshbon chính hãng', 'Có cầu nâng cũ, thanh lý', 'Giao lắp tận xưởng',
    'Tiêu đề này dài quá ba mươi ký tự sẽ bị loại', 'Bảo hành tận nơi', 'Tư vấn chọn tải trọng', 'Nhận báo giá trong ngày', 'Gọi ngay để được tư vấn',
    'Cầu nâng cho gara', 'Xem máy tại kho', 'Có hóa đơn VAT', 'Hướng dẫn vận hành', 'Cầu nâng Peak', 'Báo giá cầu nâng 1 trụ'],
  descriptions: ['Cầu nâng 1 trụ cho tiệm rửa xe, gara. Hàng mới và hàng cũ thanh lý.', 'Thương hiệu Heshbon, Peak. Tư vấn chọn tải trọng, giao lắp tận xưởng.',
    'Nhận báo giá trong ngày. Gọi hoặc nhắn Zalo để được tư vấn.'],
  path1: 'cau nang', path2: '', note: 'Bộ mẫu nhấn hàng cũ / thanh lý và lắp tận xưởng. Nên bổ sung thời gian bảo hành.',
};
function claude(out, seen) {
  return async (url, opts) => {
    seen.push(JSON.parse(opts.body));
    return new Response(JSON.stringify({ model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(out) }], usage: { input_tokens: 1200, output_tokens: 600 } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
}
const PAGE = '<html><head><title>Cầu nâng 1 trụ TMTC</title><meta name="description" content="Cầu nâng 1 trụ Heshbon, Peak"></head><body><h1>Cầu nâng 1 trụ</h1><p>Hàng mới và hàng cũ thanh lý.</p><a href="tel:0900000000">Gọi ngay</a></body></html>';
const pageFetch = (html = PAGE, status = 200) => async () => new Response(html, { status, headers: { 'content-type': 'text/html' } });
const GROUP = { name: 'Cầu nâng 1 trụ', final_url: 'https://tmtc.example/cau-nang-1-tru', keywords: ['cầu nâng 1 trụ', 'cầu nâng 1 trụ cũ', 'thanh lý cầu nâng 1 trụ', 'cầu nâng heshbon'] };

test('AI viết mẫu cho nhóm mới: gửi từ khóa + trang đích + thương hiệu được phép, kết quả đúng giới hạn Google', async () => {
  const seen = [];
  const r = await writeNewAd({ group: GROUP, profile: { industry: 'b2b', services: ['Thiết bị garage'], area: 'Hà Nội' }, brands: 'Ritian, Peak, Guangli, Heshbon', note: 'Bảo hành 12 tháng' },
    { key: 'k', fetchImpl: pageFetch(), aiFetch: claude(OUT, seen) });
  assert.equal(seen.length, 1);
  const input = JSON.parse(seen[0].messages[0].content.split('\n').slice(1).join('\n'));
  assert.deepEqual(input.keywords, GROUP.keywords);
  assert.deepEqual(input.own_brands, ['Ritian', 'Peak', 'Guangli', 'Heshbon']);
  assert.equal(input.landing_page.title, 'Cầu nâng 1 trụ TMTC');
  assert.equal(input.owner_note, 'Bảo hành 12 tháng');
  assert.match(seen[0].system, /nhóm quảng cáo MỚI/);
  assert.match(seen[0].system, /own_brands/);
  // Tiêu đề > 30 ký tự và tiêu đề trùng bị loại, tối đa 15
  assert.ok(r.ad.headlines.every((h) => [...h].length <= 30));
  assert.ok(!r.ad.headlines.includes('Tiêu đề này dài quá ba mươi ký tự sẽ bị loại'));
  assert.equal(new Set(r.ad.headlines.map((h) => h.toLowerCase())).size, r.ad.headlines.length);
  assert.ok(r.ad.descriptions.every((d) => [...d].length <= 90));
  assert.equal(r.ad.path1, 'cau-nang');
  assert.equal(r.page, 'ok');
  assert.match(r.note, /bảo hành/);
  assert.ok(r.costUsd > 0);
});

test('Không khai báo thương hiệu → không gửi tên hãng nào là "được phép"', async () => {
  const seen = [];
  await writeNewAd({ group: GROUP }, { key: 'k', fetchImpl: pageFetch(), aiFetch: claude(OUT, seen) });
  const input = JSON.parse(seen[0].messages[0].content.split('\n').slice(1).join('\n'));
  assert.deepEqual(input.own_brands, []);
});

test('Không đọc được trang đích → vẫn viết nhưng landing_page = null và báo rõ; thiếu API key / thiếu dữ liệu → lỗi rõ', async () => {
  const seen = [];
  const r = await writeNewAd({ group: GROUP }, { key: 'k', fetchImpl: pageFetch('', 404), aiFetch: claude(OUT, seen) });
  const input = JSON.parse(seen[0].messages[0].content.split('\n').slice(1).join('\n'));
  assert.equal(input.landing_page, null);
  assert.equal(r.page, 'error');
  assert.match(r.pageError, /404/);
  await assert.rejects(writeNewAd({ group: GROUP }, { key: '', aiFetch: claude(OUT, []) }), /API key/);
  await assert.rejects(writeNewAd({ group: { name: '', keywords: [] } }, { key: 'k', aiFetch: claude(OUT, []) }), /chưa có tên và từ khóa/);
  await assert.rejects(writeNewAd({ group: { ...GROUP, final_url: 'ftp://x' } }, { key: 'k', aiFetch: claude(OUT, []) }), /không hợp lệ/);
  // AI trả quá ít tiêu đề hợp lệ → báo viết lại
  await assert.rejects(writeNewAd({ group: GROUP }, { key: 'k', fetchImpl: pageFetch(), aiFetch: claude({ ...OUT, headlines: ['a'] }, []) }), /viết lại/);
});

test('setup.aiAd: chỉ dùng từ khóa đang tích, kèm soát chính sách + sức mạnh; không lưu gì', async () => {
  const db = openDb(':memory:'), settings = makeSettings(db), seen = [];
  config.ai = { ...(config.ai || {}), apiKey: 'k' };
  const setup = makeSetup({ db, settings, fetchImpl: pageFetch(), aiFetch: claude(OUT, seen), isApi: () => true });
  const r = await setup.aiAd({ group: { ...GROUP, keywords: [{ text: 'cầu nâng 1 trụ', on: true }, { text: 'cầu nâng 1 trụ giá rẻ nhất', on: false }] }, brands: ['Heshbon'] });
  const input = JSON.parse(seen[0].messages[0].content.split('\n').slice(1).join('\n'));
  assert.deepEqual(input.keywords, ['cầu nâng 1 trụ']);
  assert.ok(Array.isArray(r.issues));
  assert.ok(r.strength && typeof r.strength.score === 'number');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name = 'campaign_drafts'").get().n ? db.prepare('SELECT COUNT(*) n FROM campaign_drafts').get().n : 0, 0);
});

test('Mẫu TMTC mang sẵn 4 thương hiệu được phép; API /api/setup/ai-ad cần quyền sửa quảng cáo', async () => {
  assert.deepEqual(tmtcTemplate().brands, ['Ritian', 'Peak', 'Guangli', 'Heshbon']);
  config.ai = { ...(config.ai || {}), apiKey: 'k' };
  const seen = [];
  const sdb = openDb(':memory:'); makeSettings(sdb).set({ 'ai.apiKey': 'k' });
  const server = createServer(sdb, { sync: async () => {}, background: false, aiFetch: claude(OUT, seen) });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const login = async (user, password) => (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user, password }) })).headers.get('set-cookie').split(';')[0];
    const owner = await login('admin', 'matkhau-test-1');
    const post = (path, cookie, b) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(b) });
    const r = await post('/api/setup/ai-ad', owner, { group: { name: 'Cầu nâng 1 trụ', keywords: ['cầu nâng 1 trụ', 'cầu nâng peak'] }, brands: ['Peak'] });
    assert.equal(r.status, 200, await r.clone().text());
    const j = await r.json();
    assert.ok(j.ad.headlines.length >= 3);
    assert.equal(j.page, 'none');
    await post('/api/users', owner, { name: 'Xem', username: 'xem', role: 'viewer', clients: 'all', password: 'matkhau-xem-1', mustChange: false });
    const viewer = await login('xem', 'matkhau-xem-1');
    assert.equal((await post('/api/setup/ai-ad', viewer, { group: { name: 'x', keywords: ['y'] } })).status, 403);
    assert.equal(seen.length, 1, 'người chỉ xem không gọi được AI');
  } finally { server.close(); }
});

test('[UI] Dựng chiến dịch: mẫu TMTC → AI viết quảng cáo cho 1 nhóm → điền ô soạn, báo chưa lưu', async (t) => {
  const { uiRun } = await import('./ui.js');
  const sdb = openDb(':memory:'); makeSettings(sdb).set({ 'ai.apiKey': 'k', 'ads.customerId': '1234567890' });
  const seen = [];
  const server = createServer(sdb, { sync: async () => {}, background: false, aiFetch: claude(OUT, seen) });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const cookie = (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) })).headers.get('set-cookie').split(';')[0];
    await uiRun(t, async (newPage) => {
      const page = await newPage({ viewport: { width: 1280, height: 900 } });
      const [name, value] = cookie.split('=');
      await page.context().addCookies([{ name, value, url: base }]);
      const errs = []; page.on('pageerror', (e) => errs.push(e.message));
      await page.goto(base + '/setup#build', { waitUntil: 'networkidle' });
      await page.click('#tmtcBtn');
      await page.waitForSelector('#build .grp[data-g="0"] [data-ai]');
      assert.equal(await page.inputValue('#bBrands'), 'Ritian, Peak, Guangli, Heshbon');
      await page.fill('#build .grp[data-g="0"] [data-f=url]', ''); // không mở trang thật trong test
      await page.click('#build .grp[data-g="0"] [data-ai]');
      await page.waitForFunction(() => /AI đã điền/.test(document.querySelector('#build .grp[data-g="0"] [data-ainote]')?.textContent || ''));
      assert.equal(await page.inputValue('#build .grp[data-g="0"] [data-h] >> nth=0'), 'Cầu nâng 1 trụ rửa xe');
      assert.match(await page.textContent('#build .grp[data-g="0"] [data-ainote]'), /chưa lưu/);
      const input = JSON.parse(seen[0].messages[0].content.split('\n').slice(1).join('\n'));
      assert.deepEqual(input.own_brands, ['Ritian', 'Peak', 'Guangli', 'Heshbon']);
      assert.deepEqual(errs, []);
      if (process.env.SHOT) await page.locator('#build .grp[data-g="0"]').screenshot({ path: process.env.SHOT, type: 'jpeg', quality: 75 });
    });
  } finally { server.close(); }
});
