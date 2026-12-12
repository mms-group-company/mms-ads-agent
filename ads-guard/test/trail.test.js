// F1.3 Xem lại phiên đáng ngờ: ghi dòng thời gian lượt click quảng cáo, dựng lại, xuất bản chữ cho hồ sơ hoàn tiền
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { makeCollector } = await import('../src/collector.js');
const { makeTrail, cleanUrl } = await import('../src/trail.js');
const { createServer } = await import('../src/server.js');
const { uiRun } = await import('./ui.js');

const T0 = Date.parse('2026-12-10T09:00:00+07:00');
const NET = { ip: '113.161.10.20', userAgent: 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36' };
const URL0 = 'https://nhakhoa.example/nieng-rang?gclid=G-ABC&utm_source=google&gad_campaignid=111&khu=hcm';

// Kịch bản: bot bấm quảng cáo, đứng yên, chạm 1 lần, bấm vào chỗ trống liên tục, rời đi sau 9 giây
function botVisit(c, sid = 'sBot', t = T0, net = NET) {
  const base = { sid, pid: 'p1', vid: 'v1', url: URL0, gclid: 'G-ABC', utm: { utm_source: 'google', utm_medium: 'cpc', utm_term: 'niềng răng giá rẻ' } };
  c.handle({ ...base, type: 'pv', duration_ms: 0, load_ms: 2300, screen: '800x600', timezone: 'America/New_York' }, net, t);
  c.handle({ ...base, type: 'hb', duration_ms: 3000 }, net, t + 3000); // không có gì thay đổi → không ghi
  c.handle({ ...base, type: 'hb', duration_ms: 6000, touches: 1, max_scroll: 10, clk: [{ x: 1, y: 1, l: '', i: 0, r: 1 }] }, net, t + 6000);
  c.handle({ ...base, type: 'end', duration_ms: 9000, touches: 1, max_scroll: 10 }, net, t + 9000);
}

test('ghi dòng thời gian cho lượt click quảng cáo, bỏ nhịp không đổi, dựng lại đúng thứ tự', () => {
  const db = openDb(':memory:'), c = makeCollector(db), tr = makeTrail(db);
  botVisit(c);
  const rows = db.prepare('SELECT kind FROM session_trail WHERE sid = ? ORDER BY rowid').all('sBot').map((r) => r.kind);
  assert.deepEqual(rows, ['page', 'tap', 'act', 'end']);
  const t = tr.timeline('sBot');
  assert.equal(t.ip, NET.ip); assert.equal(t.device, 'mobile'); assert.equal(t.browser, 'Chrome'); assert.equal(t.detailed, true);
  assert.equal(t.keyword, 'niềng răng giá rẻ');
  const txt = t.steps.map((x) => `${x.t}|${x.text}`);
  assert.deepEqual(txt, [
    '0|Bấm quảng cáo (từ khóa "niềng răng giá rẻ") → vào /nieng-rang?khu=hcm',
    '0|Trang tải xong sau 2.3 giây',
    '6|Bấm liên tục (bực bội) vào vùng trống (không phải nút)',
    '6|Cuộn tới 10% trang, chạm 1 lần',
    '9|Rời trang sau 9 giây',
  ]);
  assert.ok(Array.isArray(t.reasons));
});

test('khoảng đứng yên dài, chuyển trang, form, chuyển đổi', () => {
  const db = openDb(':memory:'), c = makeCollector(db), tr = makeTrail(db);
  const base = { sid: 's2', vid: 'v2', gclid: 'G-2', url: 'https://x.vn/?gclid=G-2' };
  c.handle({ ...base, pid: 'a', type: 'pv', duration_ms: 0 }, NET, T0);
  c.handle({ ...base, pid: 'a', type: 'hb', duration_ms: 60_000, mouse_moves: 30, max_scroll: 80 }, NET, T0 + 60_000);
  c.handle({ ...base, pid: 'b', url: 'https://x.vn/lien-he', type: 'pv', duration_ms: 0 }, NET, T0 + 61_000);
  c.handle({ ...base, pid: 'b', url: 'https://x.vn/lien-he', type: 'hb', duration_ms: 20_000, key_presses: 25, fev: [{ n: 'form_start', f: 'Đặt lịch' }, { n: 'form_submit', f: 'Đặt lịch' }] }, NET, T0 + 81_000);
  c.handle({ ...base, pid: 'b', url: 'https://x.vn/lien-he', type: 'conv', name: 'form', value: 0 }, NET, T0 + 82_000);
  const s = tr.timeline('s2').steps.map((x) => x.text);
  assert.ok(s.includes('Không có thao tác nào trong 1 phút'), s.join('\n'));
  assert.ok(s.includes('Cuộn tới 80% trang, di chuột 30 lần'));
  assert.ok(s.includes('Sang trang /lien-he'));
  assert.ok(s.includes('Gõ 25 phím'));
  assert.ok(s.includes('Bắt đầu điền form "Đặt lịch"') && s.includes('Gửi form "Đặt lịch"'));
  assert.ok(s.includes('Ghi nhận chuyển đổi "form"'));
  assert.equal(db.prepare("SELECT COUNT(*) n FROM session_trail WHERE data LIKE '%Đặt lịch%' AND data LIKE '%form_submit%'").get().n, 1);
});

test('không ghi lượt vào tự nhiên (không phải quảng cáo); giới hạn số dòng mỗi phiên; phiên cũ ghép từ số liệu tổng', () => {
  const db = openDb(':memory:'), c = makeCollector(db), tr = makeTrail(db);
  c.handle({ sid: 'org', pid: 'p', type: 'pv', url: 'https://x.vn/' }, NET, T0);
  c.handle({ sid: 'org', pid: 'p', type: 'hb', mouse_moves: 5 }, NET, T0 + 1000);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM session_trail WHERE sid = 'org'").get().n, 0);

  const base = { sid: 'spam', pid: 'p', gclid: 'G-S', url: 'https://x.vn/?gclid=G-S' };
  c.handle({ ...base, type: 'pv' }, NET, T0);
  for (let i = 1; i <= 200; i++) c.handle({ ...base, type: 'hb', mouse_moves: i, clk: [{ l: 'x' }, { l: 'y' }] }, NET, T0 + i * 1000);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM session_trail WHERE sid = 'spam'").get().n, 150);

  // Phiên trước khi có nhật ký: chỉ có bảng pages
  db.prepare(`INSERT INTO sessions (id, ip, gclid, landing_url, started_at, last_seen_at, duration_ms, fraud_score, fraud_reasons, finalized)
    VALUES ('old', '1.2.3.4', 'G-OLD', 'https://x.vn/?gclid=G-OLD', ?, ?, 2000, 85, '["+40 Thoát ngay dưới 3 giây"]', 1)`).run(T0, T0 + 2000);
  db.prepare("INSERT INTO pages VALUES ('old', 'p', 'https://x.vn/?gclid=G-OLD', 2000, 0, 0, 0, 0, 0)").run();
  const t = tr.timeline('old');
  assert.equal(t.detailed, false); assert.equal(t.fraud, true); assert.deepEqual(t.reasons, ['+40 Thoát ngay dưới 3 giây']);
  assert.ok(t.steps.some((x) => x.text === '/: ở lại 2 giây, không cuộn'));
  assert.equal(tr.timeline('khong-co'), null);
});

test('bản chữ cho hồ sơ hoàn tiền; bỏ tham số theo dõi khỏi link', () => {
  const db = openDb(':memory:'), c = makeCollector(db), tr = makeTrail(db);
  botVisit(c);
  const txt = tr.text('sBot');
  assert.match(txt, /^Lượt click lúc 2026-12-10 09:00:00 \(giờ VN\) — IP 113\.161\.10\.20/);
  assert.match(txt, /GCLID: G-ABC/);
  assert.match(txt, /Thiết bị: Điện thoại · Chrome · màn hình 800x600 · múi giờ America\/New_York/);
  assert.match(txt, /\+   9s  Rời trang sau 9 giây/);
  assert.equal(cleanUrl('https://a.vn/x?gclid=1&utm_source=g&gad_source=1&fbclid=2&id=5'), '/x?id=5');
  assert.equal(cleanUrl('khong-phai-link'), 'khong-phai-link');
  assert.equal(tr.ofIp(NET.ip).length, 1);
  assert.equal(tr.ofIp(NET.ip)[0].page, '/nieng-rang?khu=hcm');
});

let server, base, cookie;
before(async () => {
  const db = openDb(':memory:');
  const c = makeCollector(db);
  botVisit(c, 'sBot', Date.now() - 3600_000);
  botVisit(c, 'sBot2', Date.now() - 1800_000);
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => server?.close());

test('API: các lượt click của 1 IP, dòng thời gian, bản chữ; cần đăng nhập', async () => {
  const get = (p, h = { cookie }) => fetch(base + p, { headers: h });
  const l = await (await get('/api/protect/ip-sessions?ip=' + NET.ip)).json();
  assert.deepEqual(l.sessions.map((x) => x.id), ['sBot2', 'sBot']);
  const t = await (await get('/api/protect/session?id=sBot')).json();
  assert.equal(t.steps.at(-1).text, 'Rời trang sau 9 giây');
  const txt = await get('/api/protect/session.txt?id=sBot');
  assert.match(txt.headers.get('content-type'), /text\/plain/);
  assert.match(await txt.text(), /IP 113\.161\.10\.20/);
  assert.equal((await get('/api/protect/session?id=nope')).status, 404);
  assert.equal((await get('/api/protect/session?id=sBot', {})).status, 401);
});

test('[UI] Xem lại phiên đáng ngờ: mở từ link ?ip=, thấy dòng thời gian', async (t) => {
  await uiRun(t, async (newPage) => {
    const page = await newPage({ viewport: { width: 1280, height: 900 } });
    const [name, value] = cookie.split('=');
    await page.context().addCookies([{ name, value, url: base }]);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(base + '/protect?ip=' + NET.ip + '#sReplay', { waitUntil: 'networkidle' });
    await page.waitForSelector('.rp-steps li');
    assert.equal(await page.locator('#rpList tbody tr').count(), 2);
    const steps = await page.locator('.rp-steps li').allInnerTexts();
    assert.ok(steps.some((s) => s.includes('Bấm liên tục (bực bội) vào vùng trống')), steps.join('\n'));
    await page.locator('#rpList [data-sid="sBot"]').click();
    await page.waitForFunction(() => document.querySelector('#rpList tr.sel [data-sid="sBot"]'));
    assert.deepEqual(errs, []);
  });
});
