// Kiểm thử hồi quy cho các lỗi sửa đợt 12/2026: sập máy chủ vì đường dẫn lạ, cookie hỏng, so chữ ký ngoài ASCII,
// quyền xem / API không đăng nhập, khoảng "N ngày", đọc tiền / ngày / số điện thoại, gắn t.js 2 lần.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { parseMoney, parseDate } = await import('../src/revenue.js');
const { toRange } = await import('../src/range.js');
const { normalizePhone } = await import('../src/leads.js');
const { normPhone } = await import('../src/hashid.js');
const { safeEqual } = await import('../src/safeeq.js');
const { parseCookies } = await import('../src/auth.js');
const { permFor } = await import('../src/roles.js');
const { uiRun } = await import('./ui.js');

let server, base, owner, A;
before(async () => {
  server = createServer(openDb(':memory:'), { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  owner = (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) })).headers.get('set-cookie').split(';')[0];
  A = server.clients.create({ name: 'Khách hồi quy', website: 'hoiquy.vn' });
});
after(() => server.close());

const rawGet = (target) => new Promise((ok, fail) => {
  const s = net.connect(server.address().port, '127.0.0.1', () => s.write(`GET ${target} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`));
  let out = ''; s.on('data', (d) => { out += d; }); s.on('end', () => ok(out)); s.on('error', fail);
});

test('Đường dẫn new URL không đọc được → 400, máy chủ vẫn chạy', async () => {
  for (const t of ['//[::', '//a:99999/', '//%zz']) assert.match(await rawGet(t), /^HTTP\/1\.1 400/, t);
  assert.equal((await fetch(base + '/login')).status, 200);
});

test('Cookie mã hoá hỏng / chữ ký ngoài ASCII không làm hỏng đăng nhập', async () => {
  assert.deepEqual(parseCookies({ headers: { cookie: 'a=%zz; b=%41' } }), { a: '%zz', b: 'A' });
  assert.equal((await fetch(base + '/api/me', { headers: { cookie: `${owner}; other=%E0%A4%A` } })).status, 200, 'cookie lạ cùng tên miền không làm mất đăng nhập');
  const sig = '%C3%A9'.repeat(43); // 43 ký tự = độ dài chữ ký base64url, nhưng 86 byte
  assert.equal((await fetch(base + '/api/start', { headers: { cookie: `ag_session=admin|9999999999999|o1|${sig}` } })).status, 401);
  assert.equal(safeEqual('é'.repeat(4), 'abcd'), false);
  assert.equal(safeEqual('abc', 'abc'), true);
});

test('API thuê gói và so sánh ngành cần đăng nhập', async () => {
  assert.equal((await fetch(`${base}/c/${A.slug}/api/subscribe`)).status, 401);
  assert.equal((await fetch(`${base}/c/${A.slug}/api/subscribe/order`, { method: 'POST', body: '{"plan":"pro","months":12,"method":"bank"}' })).status, 401);
  assert.equal((await fetch(base + '/api/clients/benchmark')).status, 401);
  assert.equal((await fetch(base + '/api/clients/benchmark', { headers: { cookie: owner } })).status, 200);
});

test('Chỉ xem không đánh dấu việc tuần trong Việc cần làm', () => {
  assert.equal(permFor('GET', '/api/coach'), 'optimize.view');
  assert.equal(permFor('POST', '/api/coach/done'), 'ads.edit');
  assert.equal(permFor('POST', '/api/coach/remind'), 'settings');
});

test('"N ngày gần nhất" = đúng N ngày lịch giờ VN (tính cả hôm nay)', () => {
  const now = Date.parse('2026-12-11T10:00:00+07:00');
  const r = toRange(30, now);
  assert.equal(r.from, '2026-11-12'); assert.equal(r.to, '2026-12-11');
  assert.equal(r.since, Date.parse('2026-11-12T00:00:00+07:00'));
  assert.equal(toRange(1, now).from, '2026-12-11');
});

test('Đọc tiền có phân cách hàng nghìn + phần lẻ; ngày giờ không ghi múi giờ = giờ VN', () => {
  assert.equal(parseMoney('1,500,000.00'), 1_500_000);
  assert.equal(parseMoney('1.500.000,00'), 1_500_000);
  assert.equal(parseMoney('1.500.000'), 1_500_000);
  assert.equal(parseMoney('15,000,000'), 15_000_000);
  assert.equal(parseMoney('1500000.50'), 1_500_001);
  assert.equal(parseMoney('1,5 triệu'), 1_500_000);
  const vn = Date.parse('2026-12-05T23:30:00+07:00');
  assert.equal(parseDate('2026-12-05 23:30'), vn);
  assert.equal(parseDate('2026-12-05T23:30:00'), vn);
  assert.equal(parseDate('05/12/2026 23:30'), vn);
});

test('Số điện thoại "+84 0…" và thiếu số 0 đầu', () => {
  for (const v of ['+84 0912 345 678', '840912345678', '+84912345678', '0912345678', '912345678']) assert.equal(normalizePhone(v), '0912345678', v);
  assert.equal(normalizePhone('+1 415 555 0100'), '+14155550100');
  for (const v of ['+84 0912 345 678', '840912345678', '0912345678', '84912345678']) assert.equal(normPhone(v), '+84912345678', v);
  assert.equal(normPhone('849123456'), '+84849123456');
});

test('Phiên mở bằng chuyển đổi không nhận gbraid / wbraid bịa', async () => {
  const ev = { type: 'conv', sid: 'sbraid1', vid: 'v1', name: 'call_click', gbraid: 'FAKEB', wbraid: 'FAKEW', url: 'https://hoiquy.vn/' };
  const r = await fetch(`${base}/c/${A.slug}/collect`, { method: 'POST', headers: { origin: 'https://hoiquy.vn', 'content-type': 'text/plain' }, body: JSON.stringify(ev) });
  assert.equal(r.status, 204);
  const db = server.clients.bySlug(A.slug).db;
  assert.deepEqual({ ...db.prepare('SELECT gbraid, wbraid FROM sessions WHERE id = ?').get('sbraid1') }, { gbraid: null, wbraid: null });
  const c = db.prepare('SELECT gbraid, wbraid FROM conversions WHERE session_id = ?').get('sbraid1');
  if (c) assert.deepEqual({ ...c }, { gbraid: null, wbraid: null });
});

test('[UI] t.js gắn 2 lần → 1 lần bấm vẫn chỉ 1 chuyển đổi', async (t) => {
  await uiRun(t, async (newPage) => {
    const page = await newPage({ viewport: { width: 1280, height: 800 } });
    const sent = [];
    await page.route('**/collect', (r) => { try { const b = JSON.parse(r.request().postData() || '{}'); for (const e of [].concat(b.events || b)) if (e?.type === 'conv') sent.push(e.name); } catch {} r.fulfill({ status: 204, body: '' }); });
    await page.route('**/hoiquy-test/', (r) => r.fulfill({ status: 200, contentType: 'text/html', body:
      `<!doctype html><html><body><a id="tel" href="tel:0912345678">Gọi</a>
       <script src="${base}/t.js"></script><script src="${base}/t.js"></script></body></html>` }));
    await page.goto(`${base}/hoiquy-test/`); // cùng địa chỉ: Chromium chặn trang khác địa chỉ tải script từ 127.0.0.1
    await page.waitForFunction(() => window.__agLoaded);
    await page.click('#tel');
    await page.waitForTimeout(800);
    assert.equal(sent.filter((n) => /call/.test(n)).length, 1, `chuyển đổi gửi: ${JSON.stringify(sent)}`);
  });
});
