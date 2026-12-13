// 📈 SEO nâng cao: thứ hạng từ khóa & cơ hội (Search Console), từ khóa theo dõi, so với lần chấm trước,
// so sánh đối thủ, trang theo dõi + báo cáo Telegram hằng tuần, góp vào Việc cần làm, API, giao diện
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { uiRun } from './ui.js';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
delete process.env.ANTHROPIC_API_KEY;
const { openDb } = await import('../src/db.js');
const { makeSeo200 } = await import('../src/seo200.js');
const { makeSeoKw, expectedCtr } = await import('../src/seokw.js');
const { makeSettings } = await import('../src/settings.js');
const { createServer } = await import('../src/server.js');

const DAY = 86400_000;
const vnDate = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const words = (n) => Array.from({ length: Math.ceil(n / 8) }, () => 'nội dung hữu ích về dịch vụ cho khách hàng.').join(' ');

// Trang của mình: lần 1 thiếu mô tả + thiếu canonical; lần 2 đã thêm mô tả nhưng lỡ gắn noindex
let version = 1;
const mine = () => `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Thiết kế website chuyên nghiệp | Webviet</title>
${version >= 2 ? '<meta name="description" content="Thiết kế website chuyên nghiệp chuẩn SEO, giao diện đẹp trên điện thoại, bàn giao nhanh. Nhận báo giá miễn phí."><meta name="robots" content="noindex">' : ''}
</head><body><h1>Thiết kế website chuyên nghiệp</h1><p>Thiết kế website ${words(400)}</p></body></html>`;
const rival = `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Thiết kế website trọn gói – Doithu</title>
<meta name="description" content="Thiết kế website trọn gói chuẩn SEO, bảo hành trọn đời, hỗ trợ 24/7, hơn 500 khách hàng. Gọi ngay để nhận tư vấn miễn phí."><link rel="canonical" href="https://doithu.vn/thiet-ke-website">
<script type="application/ld+json">{"@type":"LocalBusiness","name":"Doithu"}</script></head><body><h1>Thiết kế website trọn gói</h1><h2>Thiết kế website giá bao nhiêu?</h2><h2>Quy trình</h2><p>Thiết kế website ${words(1500)}</p></body></html>`;
async function site(url) {
  const u = new URL(String(url));
  if (u.hostname === 'www.googleapis.com') return Response.json({});
  if (u.pathname === '/robots.txt') return new Response('User-agent: *\nAllow: /\n', { headers: { 'content-type': 'text/plain' } });
  if (u.hostname === 'webviet.vn' && u.pathname === '/thiet-ke-website') return new Response(mine(), { headers: { 'content-type': 'text/html' } });
  if (u.hostname === 'doithu.vn' && u.pathname === '/thiet-ke-website') return new Response(rival, { headers: { 'content-type': 'text/html' } });
  return new Response('không có', { status: 404 });
}

// Search Console: 2 kỳ 28 ngày, số liệu tới hôm qua
function seedGsc(db, now) {
  const ins = db.prepare('INSERT OR REPLACE INTO gsc_query_daily VALUES (?,?,?,?,?)'), gd = db.prepare('INSERT OR REPLACE INTO gsc_daily VALUES (?,?,?,?,?)');
  for (let i = 1; i <= 56; i++) {
    const d = vnDate(now - i * DAY), cur = i <= 28;
    ins.run(d, 'thiết kế website', cur ? 1 : 2, 60, cur ? 12 : 13);          // vị trí 12: sắp lên trang 1
    ins.run(d, 'thiết kế web giá rẻ', cur ? 0 : 1, 40, cur ? 4 : 4);        // vị trí 4, CTR 0% → CTR thấp
    ins.run(d, 'web bán hàng', cur ? 0 : 3, 20, cur ? 9 : 3);               // tụt từ 3 xuống 9
    if (cur) ins.run(d, 'web nha khoa', 0, 3, 7);                           // từ khóa mới
    ins.run(d, 'webviet', 5, 10, 1);                                        // thương hiệu, top 1
    gd.run(d, 9, 133, 0.07, 6);
  }
}
const R28 = (now) => ({ from: vnDate(now - 28 * DAY), to: vnDate(now - DAY), days: 28 });

test('CTR theo vị trí giảm dần', () => {
  assert.ok(expectedCtr(1) > expectedCtr(3) && expectedCtr(3) > expectedCtr(10) && expectedCtr(10) > expectedCtr(15) && expectedCtr(15) > expectedCtr(40));
  assert.ok(Math.abs(expectedCtr(2.5) - (0.15 + 0.1) / 2) < 1e-9);
});

test('Từ khóa: so kỳ trước, cơ hội sắp lên top / CTR thấp / tụt hạng / mới, theo dõi 90 ngày', () => {
  const db = openDb(':memory:'), now = Date.now(); seedGsc(db, now);
  const K = makeSeoKw({ db, settings: makeSettings(db) });
  const R = R28(now), k = K.keywords(R), by = Object.fromEntries(k.items.map((x) => [x.query, x]));
  assert.equal(by['web bán hàng'].pos, 9); assert.equal(by['web bán hàng'].prevPos, 3); assert.equal(by['web bán hàng'].change, -6);
  assert.equal(by['web nha khoa'].prevPos, null);
  assert.equal(k.totals.top3, 1); assert.equal(k.prev.top3, 2);
  const o = K.opportunities(R);
  assert.ok(o.near.some((x) => x.query === 'thiết kế website' && x.target === 8 && x.gain > 0));
  assert.ok(o.lowCtr.some((x) => x.query === 'thiết kế web giá rẻ' && x.gain > 0));
  assert.deepEqual(o.drop.map((x) => x.query), ['web bán hàng']);
  assert.deepEqual(o.fresh.map((x) => x.query), ['web nha khoa']);
  assert.ok(!o.near.some((x) => x.query === 'webviet'), 'đã top 1 thì không phải cơ hội');

  K.track('  Thiết Kế   Website ', 'Lan');
  assert.throws(() => K.track('  '), /Nhập/);
  const t = K.trackList(now);
  assert.equal(t.length, 1); assert.equal(t[0].query, 'thiết kế website'); assert.equal(t[0].pos, 12); assert.equal(t[0].best, 12); assert.ok(t[0].series.length >= 50);
  assert.ok(K.keywords(R).items.find((x) => x.query === 'thiết kế website').tracked);
  // Việc cần làm
  const items = K.insightItems(R);
  assert.ok(items.some((x) => x.key === 'seokw|near|thiết kế website' && x.tab === 'seokw'));
  assert.ok(items.some((x) => x.key === 'seokw|drop|web bán hàng'));
  assert.equal(K.untrack('thiết kế website').length, 0);
});

test('So với lần chấm trước, biểu đồ điểm, so sánh đối thủ, trang theo dõi, báo cáo hằng tuần', async () => {
  const db = openDb(':memory:'), settings = makeSettings(db), now = Date.now(); seedGsc(db, now); version = 1;
  const S = makeSeo200({ db, settings, fetchImpl: site });
  const a1 = await S.run({ url: 'https://webviet.vn/thiet-ke-website', keyword: 'thiết kế website', now });
  assert.equal(a1.prev, null); assert.equal(a1.trend.length, 1);
  version = 2;
  const a2 = await S.run({ url: 'https://webviet.vn/thiet-ke-website', keyword: 'thiết kế website', now: now + 1000 });
  assert.equal(a2.prev.id, a1.id);
  assert.ok(a2.prev.fixed.some((x) => x.id === 'p4'), 'đã thêm meta description');
  assert.equal(a2.prev.worse[0].id, 'p48', 'mới bị noindex — trọng số cao lên đầu');
  assert.equal(a2.prev.delta, a2.savedScore - a1.savedScore);
  assert.equal(a2.trend.length, 2);

  // So sánh đối thủ: dùng lại lần chấm của mình trong 24 giờ, đối thủ không vào lịch sử
  const n0 = db.prepare('SELECT COUNT(*) n FROM seo_audits').get().n;
  const c = await S.compare({ url: 'https://webviet.vn/thiet-ke-website', competitor: 'https://doithu.vn/thiet-ke-website', keyword: 'thiết kế website', now: now + 2000 });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM seo_audits').get().n, n0 + 1, 'chỉ chấm thêm trang đối thủ');
  assert.equal(c.mine.id, a2.id);
  for (const id of ['p48', 'p18', 'p44']) assert.ok(c.theyBetter.some((x) => x.id === id), 'đối thủ hơn ở ' + id);
  assert.ok(c.theirs.words > c.mine.words);
  assert.ok(S.status().history.every((h) => !/doithu/.test(h.url)));
  assert.equal(S.status().latest.id, a2.id);
  assert.equal(S.status().compare.theirs.url, 'https://doithu.vn/thiet-ke-website');
  assert.throws(() => S.compare({ url: 'https://webviet.vn/a', competitor: 'https://www.webviet.vn/b' }), /tên miền khác/);

  // Trang theo dõi (tối đa 5) + báo cáo tuần
  S.setMonitor('https://webviet.vn/thiet-ke-website', 'thiết kế website', true, 'Lan');
  assert.equal(S.get(a2.id).monitored, true);
  for (let i = 0; i < 4; i++) S.setMonitor(`https://webviet.vn/p${i}`, '', true);
  assert.throws(() => S.setMonitor('https://webviet.vn/p9', '', true), /tối đa 5/);
  for (let i = 0; i < 4; i++) S.setMonitor(`https://webviet.vn/p${i}`, '', false);

  const sent = [];
  const K = makeSeoKw({ db, settings, seo200: S, send: async (t) => sent.push(t), dashUrl: () => 'https://ag.vn' });
  K.track('web bán hàng');
  // Không phải thứ Năm → không gửi; thứ Năm 9h → gửi đúng 1 lần
  let thu = now; while (new Date(thu + 7 * 3600_000).getUTCDay() !== 4) thu += DAY;
  thu = thu - ((thu + 7 * 3600_000) % DAY) + 10 * 3600_000; // 10h sáng giờ VN
  assert.equal(await K.tick(thu - DAY), null);
  const r = await K.tick(thu);
  assert.equal(r.audits.length, 1); assert.equal(r.audits[0].trigger, 'weekly');
  assert.equal(sent.length, 1);
  assert.match(sent[0], /Báo cáo SEO tuần này/); assert.match(sent[0], /webviet\.vn\/thiet-ke-website/); assert.match(sent[0], /https:\/\/ag\.vn\/seo/);
  assert.equal(await K.tick(thu + 3600_000), null, 'mỗi tuần 1 lần');
  settings.set({ seoWeekly: '0' });
  assert.equal(await K.tick(thu + 7 * DAY), null, 'đã tắt');
  assert.ok(S.status().history.some((h) => h.trigger === 'weekly'));
  // Lỗi nghiêm trọng → Việc cần làm
  assert.ok(S.insightItems().some((x) => x.key === 'seo200|https://webviet.vn/thiet-ke-website|p48'));
  // Tin Telegram: tên trang / từ khóa được thoát HTML
  assert.doesNotMatch(K.telegramText({ moves: [{ query: '<b>x', pos: 4, change: 5 }] }), /<b>x/);
});

let server, base, cookie;
before(async () => {
  const db = openDb(':memory:'); seedGsc(db, Date.now());
  server = createServer(db, { sync: async () => {}, background: false, webFetch: site });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => server?.close());
const post = (p, b) => fetch(base + p, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(async (r) => ({ code: r.status, ...(await r.json()) }));
const get = (p) => fetch(base + p, { headers: { cookie } }).then((r) => r.json());

test('API: từ khóa, theo dõi, so sánh đối thủ, theo dõi trang, cài đặt báo cáo, giao việc, Việc cần làm', async () => {
  const now = Date.now(), qs = `from=${vnDate(now - 28 * DAY)}&to=${vnDate(now - DAY)}`;
  let d = await get('/api/growth/seokw?' + qs);
  assert.equal(d.ready.gsc, true); assert.ok(d.keywords.length >= 4); assert.ok(d.opportunities.drop.length === 1); assert.equal(d.weekly, true);
  assert.equal((await post('/api/growth/seokw/track', { query: 'thiết kế website' })).tracked.length, 1);
  assert.equal((await post('/api/growth/seokw/untrack', { query: 'thiết kế website' })).tracked.length, 0);
  assert.equal((await post('/api/growth/seo/settings', { weekly: false })).weekly, false);
  assert.equal((await get('/api/growth/seokw?' + qs)).weekly, false);
  version = 1;
  const a = (await post('/api/growth/seo200/run', { url: 'https://webviet.vn/thiet-ke-website', keyword: 'thiết kế website' })).latest;
  assert.equal((await post('/api/growth/seo200/compare', { url: a.url, competitor: 'http://192.168.1.2/' })).code, 400);
  const c = await post('/api/growth/seo200/compare', { url: a.url, competitor: 'https://doithu.vn/thiet-ke-website', keyword: 'thiết kế website' });
  assert.equal(c.code, 200); assert.ok(c.compare.theyBetter.length > 0);
  const m = await post('/api/growth/seo200/monitor', { url: a.url, keyword: a.keyword, on: true, audit: a.id });
  assert.equal(m.latest.monitored, true); assert.equal(m.monitored.length, 1);
  assert.ok((await get('/api/growth/seo200')).compare);
  const t = await post('/api/growth/task', { title: 'SEO: thêm meta description', detail: 'x', tab: 'seokw' });
  assert.equal(t.task.link, '/seo#tu-khoa');
  const opp = await get('/api/growth/opportunities?' + qs);
  assert.ok(opp.items.some((x) => x.kind === 'seokw'), 'cơ hội từ khóa vào trang Cơ hội / Việc cần làm');
  const rep = await post('/api/growth/seo/report', {});
  assert.equal(rep.report.audits.length, 1);
});

test('[UI] Trang SEO: tab Từ khóa (cơ hội, theo dõi), tab 200 yếu tố (so lần trước, so đối thủ, giao việc)', async (t) => {
  await uiRun(t, async (newPage) => {
    // Job giao diện chỉ chạy test [UI] → tự tạo 2 lần chấm (để có "so với lần trước")
    for (const v of [1, 2]) { version = v; await post('/api/growth/seo200/run', { url: 'https://webviet.vn/thiet-ke-website', keyword: 'thiết kế website' }); }
    const p = await newPage({ viewport: { width: 1280, height: 900 } });
    await p.context().addCookies([{ name: cookie.split('=')[0], value: cookie.split('=').slice(1).join('='), url: base }]);
    const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(base + '/seo#tu-khoa');
    await p.waitForSelector('#part-tu-khoa .kw-opp h3');
    assert.match(await p.textContent('#part-tu-khoa'), /Đang tụt hạng/);
    // Thứ hạng theo tuần: bảng tuần (mới nhất trước) + 4 khung lên / xuống / vào / rời top 10
    assert.ok(await p.locator('#part-tu-khoa [data-r=rkWeeks] tbody tr').count() >= 2);
    assert.match(await p.textContent('#part-tu-khoa [data-r=rkMoves]'), /Lên hạng.*Xuống hạng.*Vào top 10.*Rơi khỏi top 10|không có từ khóa nào lên/s);
    await p.fill('#part-tu-khoa [data-r=kw]', 'web nha khoa');
    await p.click('#part-tu-khoa [data-r=add]');
    await p.waitForSelector('#part-tu-khoa [data-untrack="web nha khoa"]');
    await p.click('#tabs [data-t="200-yeu-to"]');
    await p.waitForSelector('#part-200-yeu-to .s2-ring');
    await p.click('#part-200-yeu-to [data-task="0"]');
    await p.waitForSelector('#part-200-yeu-to [data-task="0"]:disabled');
    await p.fill('#part-200-yeu-to [data-r=cmpUrl]', 'https://doithu.vn/thiet-ke-website');
    await p.click('#part-200-yeu-to [data-r=cmpRun]');
    await p.waitForFunction(() => /Đối thủ hơn bạn ở/.test(document.querySelector('#part-200-yeu-to').textContent));
    assert.deepEqual(errs, []);
  });
});
