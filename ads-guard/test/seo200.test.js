// 🏆 Chấm SEO theo 200 yếu tố: danh mục, đo tự động trên website giả, tự đánh giá, API, giao diện
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { uiRun } from './ui.js';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
delete process.env.ANTHROPIC_API_KEY;
const { openDb } = await import('../src/db.js');
const { FACTORS, GROUPS, score, seoFacts, robotsBlocked, nz, makeSeo200 } = await import('../src/seo200.js');
const { createServer } = await import('../src/server.js');

const DAY = 86400_000;
const vnDate = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const words = (n, w = 'nội dung hữu ích về dịch vụ cho khách hàng.') => Array.from({ length: Math.ceil(n / 8) }, () => w).join(' ');

const GOOD = `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Thiết kế website chuyên nghiệp – Giá tốt | Webviet</title>
<meta name="description" content="Thiết kế website chuyên nghiệp chuẩn SEO, giao diện đẹp trên điện thoại, bàn giao nhanh 7 ngày. Nhận báo giá miễn phí hôm nay.">
<link rel="canonical" href="https://webviet.vn/thiet-ke-website"><link rel="icon" href="/favicon.ico">
<meta property="og:title" content="Thiết kế website"><meta property="og:image" content="https://webviet.vn/og.jpg"><meta name="twitter:card" content="summary">
<meta property="article:modified_time" content="${new Date(Date.now() - 20 * DAY).toISOString()}">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"LocalBusiness","name":"Webviet","logo":"https://webviet.vn/logo.png","sameAs":["https://facebook.com/webviet"],"aggregateRating":{"@type":"AggregateRating","ratingValue":"4.9","reviewCount":"120"}},{"@type":"BreadcrumbList"},{"@type":"FAQPage"}]}</script>
<script src="https://www.googletagmanager.com/gtag/js?id=G-1"></script></head><body>
<nav><a href="/">Trang chủ</a><a href="/gioi-thieu">Giới thiệu</a><a href="/lien-he">Liên hệ</a><a href="/chinh-sach-bao-mat">Chính sách bảo mật</a><a href="/dieu-khoan">Điều khoản</a></nav>
<h1>Thiết kế website chuyên nghiệp chuẩn SEO</h1>
<p>Thiết kế website là dịch vụ chúng tôi làm hơn 10 năm. ${words(200)}</p>
<h2>Thiết kế website giá bao nhiêu?</h2><ul><li>Gói cơ bản</li><li>Gói nâng cao</li></ul><table><tr><td>Gói</td></tr></table>
<h2>Quy trình làm việc như thế nào?</h2><p>${words(300)}</p><h3>Tại sao chọn chúng tôi?</h3><p>${words(300)}</p>
<img src="/anh/thiet-ke-website-ban-hang.webp" alt="thiết kế website bán hàng" width="800" height="400" loading="lazy">
<img src="/anh/du-an-nha-khoa.webp" alt="dự án nha khoa" width="800" height="400" loading="lazy">
<img src="/anh/doi-ngu.webp" alt="đội ngũ" width="800" height="400" loading="lazy">
<a href="/dich-vu/seo">dịch vụ SEO tổng thể</a><a href="/bang-gia">bảng giá thiết kế web</a><a href="/du-an">dự án đã làm</a><a href="/blog/chuan-seo">website chuẩn SEO là gì</a>
<a href="/khong-ton-tai">trang bị lỗi</a>
<a href="https://www.moit.gov.vn/">Bộ Công Thương</a><a href="https://facebook.com/webviet">Fanpage</a><a href="https://zalo.me/0900000000">Zalo</a>
<a href="http://online.gov.vn/Home/WebDetails/1"><img src="/bct.png" alt="Đã thông báo Bộ Công Thương"></a>
<footer>Công ty TNHH Webviet · Mã số thuế: 0101234567 · Địa chỉ: 12 Láng Hạ, quận Đống Đa, Hà Nội · <a href="tel:0900000000">0900 000 000</a></footer>
</body></html>`;
const BAD = `<html><head><title>Home</title><meta name="robots" content="noindex"><meta name="keywords" content="a,b,c,d,e,f,g,h,i,j,k,l"></head><body>
<p>Chào mừng. nhà cái uy tín casino.</p><div style="display:none">${'thiết kế website giá rẻ '.repeat(30)}</div><img src="/IMG_1234.jpg"></body></html>`;
const page = (title, n = 500) => `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><meta name="description" content="Mô tả ${title}"></head><body><h1>${title}</h1><p>${words(n)}</p></body></html>`;

// Website giả: https://webviet.vn (tốt), https://xau.vn (xấu)
const hits = [];
async function site(url, opts = {}) {
  const u = new URL(String(url)), method = opts.method || 'GET', ua = opts.headers?.['user-agent'] || '';
  hits.push({ url: u.href, method, ua });
  const H = (o = {}) => ({ 'content-type': 'text/html; charset=utf-8', ...o });
  if (u.hostname === 'www.googleapis.com') {
    return Response.json({ lighthouseResult: { categories: { performance: { score: 0.93 }, seo: { score: 1 }, accessibility: { score: 0.95 }, 'best-practices': { score: 0.96 } },
      audits: { 'largest-contentful-paint': { numericValue: 1900 }, 'cumulative-layout-shift': { numericValue: 0.02 }, 'total-blocking-time': { numericValue: 120 }, 'first-contentful-paint': { numericValue: 1100 } } } });
  }
  if (u.hostname === 'webviet.vn') {
    if (u.protocol === 'http:') return new Response('', { status: 301, headers: { location: 'https://webviet.vn' + u.pathname } });
    const sec = H({ 'strict-transport-security': 'max-age=31536000', 'content-encoding': 'br', 'cache-control': 'public, max-age=600', 'cf-ray': 'x' });
    if (u.pathname === '/robots.txt') return new Response('User-agent: *\nDisallow: /wp-admin/\nSitemap: https://webviet.vn/sitemap.xml\n', { headers: { 'content-type': 'text/plain' } });
    if (u.pathname === '/sitemap.xml') return new Response(`<?xml version="1.0"?><urlset>${['/', '/thiet-ke-website', '/gioi-thieu', '/lien-he', '/dich-vu/seo', '/bang-gia', '/du-an', '/blog/chuan-seo', '/chinh-sach-bao-mat', '/dieu-khoan', '/blog/a', '/blog/b']
      .map((p) => `<url><loc>https://webviet.vn${p}</loc><lastmod>${vnDate(Date.now() - 5 * DAY)}</lastmod></url>`).join('')}</urlset>`, { headers: { 'content-type': 'application/xml' } });
    if (u.pathname === '/thiet-ke-website') return new Response(method === 'HEAD' ? null : GOOD, { headers: sec });
    if (u.pathname === '/khong-ton-tai' || u.pathname.startsWith('/ag-seo-kiem-tra-404')) return new Response('Không có', { status: 404, headers: sec });
    return new Response(method === 'HEAD' ? null : page('Trang ' + u.pathname), { headers: sec });
  }
  if (u.hostname === 'www.webviet.vn') return new Response('', { status: 301, headers: { location: 'https://webviet.vn' + u.pathname } });
  if (u.hostname === 'xau.vn' || u.hostname === 'www.xau.vn') {
    if (u.pathname === '/robots.txt') return new Response('User-agent: *\nDisallow: /\n', { headers: { 'content-type': 'text/plain' } });
    if (u.pathname === '/') {
      // Che giấu: Googlebot nhận trang khác
      if (/Googlebot/.test(ua)) return new Response(page('Trang cho bot', 2000), { headers: H() });
      return new Response(BAD, { headers: H() });
    }
    return new Response(BAD, { headers: H() }); // không trả 404 → soft 404
  }
  if (u.hostname === 'chet.vn') throw new Error('getaddrinfo ENOTFOUND chet.vn');
  return new Response('not found', { status: 404 });
}

test('Danh mục đủ 200 yếu tố, mã không trùng, mỗi yếu tố có nhóm / trọng số / cách sửa', () => {
  assert.equal(FACTORS.length, 200);
  assert.equal(new Set(FACTORS.map((x) => x.id)).size, 200);
  for (const x of FACTORS) {
    assert.ok(GROUPS[x.g], x.id + ' nhóm');
    assert.ok([1, 2, 3].includes(x.w), x.id + ' trọng số');
    assert.ok(x.name && x.fix, x.id + ' tên / cách sửa');
  }
  assert.ok(FACTORS.filter((x) => x.check).length >= 120, 'phần lớn yếu tố được đo tự động');
  assert.ok(FACTORS.filter((x) => x.g === 'links').every((x) => !x.check), 'backlink: tự đánh giá');
});

test('Tiện ích: bỏ dấu, robots.txt, trích dữ kiện trang', () => {
  assert.equal(nz('Thiết Kế  Website — Đà Nẵng!'), 'thiet ke website da nang');
  const R = 'User-agent: *\nDisallow: /private/\nAllow: /private/ok\n\nUser-agent: Googlebot\nDisallow: /chi-google/\n';
  assert.equal(robotsBlocked(R, '/chi-google/x'), '/chi-google/');
  assert.equal(robotsBlocked(R, '/private/x'), null, 'Googlebot dùng nhóm riêng, không theo *');
  assert.equal(robotsBlocked('User-agent: *\nDisallow: /private/\nAllow: /private/ok', '/private/ok'), null);
  assert.equal(robotsBlocked('User-agent: *\nDisallow: /private/\nAllow: /private/ok', '/private/x'), '/private/');
  assert.equal(robotsBlocked('User-agent: *\nDisallow: /*.pdf$', '/a.pdf'), '/*.pdf$');
  assert.equal(robotsBlocked('User-agent: *\nDisallow:', '/'), null);
  const f = seoFacts(GOOD, 'https://webviet.vn/thiet-ke-website');
  assert.equal(f.h1.length, 1); assert.equal(f.lang, 'vi'); assert.ok(f.viewport && f.ogTitle && f.ogImage && f.twitter && f.favicon);
  assert.ok(f.ld.types.includes('LocalBusiness') && f.ld.types.includes('FAQPage') && f.ld.rating && f.ld.sameAs.length === 1);
  assert.ok(f.words > 600); assert.equal(f.imagesNoAlt, 0); assert.ok(f.social.facebook && f.social.zalo && f.bct && f.license && f.tel && f.address);
  assert.ok(f.internal.length >= 9 && f.external.length >= 3);
  const b = seoFacts(BAD, 'https://xau.vn/');
  assert.deepEqual(b.spamWords.sort(), ['casino', 'nhà cái']); assert.ok(b.hiddenText > 300); assert.ok(/noindex/.test(b.robotsMeta));
});

test('Điểm: chỉ tính yếu tố đã có kết quả, độ phủ, tự đánh giá, việc nên làm', () => {
  const r = score({ p1: { s: 'pass', v: '' }, p48: { s: 'fail', v: 'noindex' }, p3: { s: 'warn', v: '' } }, { b1: { status: 'pass' }, b2: { status: 'na' } });
  // p1 (3) đạt + p48 (3) trượt + p3 (2) nửa + b1 (3) đạt → (3 + 0 + 1 + 3) / 11
  assert.equal(r.score, Math.round(7 / 11 * 100));
  assert.equal(r.total, 200); assert.equal(r.counts.na, 1); assert.equal(r.counts.todo, 195);
  assert.equal(r.fixes[0].id, 'p48', 'lỗi chặn lập chỉ mục lên đầu');
  assert.ok(r.coverage > 0 && r.coverage < 10);
  assert.equal(r.groups.length, Object.keys(GROUPS).length);
  assert.equal(score({}, {}).score, null);
});

test('Chấm trang tốt: đa số đạt, đo được http→https, www, 404, sitemap, link hỏng, PageSpeed, Search Console', async () => {
  const db = openDb(':memory:'), now = Date.now();
  for (let i = 1; i <= 56; i++) db.prepare('INSERT INTO gsc_daily VALUES (?,?,?,?,?)').run(vnDate(now - i * DAY), i <= 28 ? 20 : 15, 500, 0.04, 6);
  db.prepare('INSERT INTO gsc_queries VALUES (?,?,?,?,?,?)').run('webviet', 40, 100, 0.4, 1, now);
  for (let i = 0; i < 12; i++) db.prepare('INSERT INTO gsc_queries VALUES (?,?,?,?,?,?)').run('thiết kế web ' + i, 3, 100, 0.03, 5, now);
  const S = makeSeo200({ db, settings: null, fetchImpl: site });
  const a = await S.run({ url: 'http://webviet.vn/thiet-ke-website', keyword: 'thiết kế website', now });
  assert.equal(a.error, null);
  assert.equal(a.url, 'https://webviet.vn/thiet-ke-website', 'lưu địa chỉ cuối sau chuyển hướng');
  const R = Object.fromEntries(a.items.map((i) => [i.id, i]));
  for (const id of ['p1', 'p2', 'p3', 'p4', 'p7', 'p8', 'p11', 'p18', 'p19', 'p20', 'p39', 'p43', 'p44', 'p48', 'p49', 't1', 't2', 't3', 't4', 't5', 't6', 't7', 't14', 't18', 's1', 's2', 's3', 's5', 's6', 's7', 's9', 's10', 's13', 's16', 'u1', 'u2', 'u4', 'u5', 'a4', 'br1', 'br3', 'br8', 'br12', 'sp11', 'sp13'])
    assert.equal(R[id].s, 'pass', `${id} ${R[id].name}: ${R[id].v}`);
  assert.equal(R.p33.s, 'fail', 'link /khong-ton-tai trả 404'); assert.match(R.p33.v, /khong-ton-tai/);
  assert.equal(R.t16.s, 'pass'); assert.match(R.t16.v, /1 lần/);
  assert.equal(R.b1.s, 'todo'); assert.equal(R.b1.auto, false);
  assert.ok(a.score >= 80, 'điểm cao: ' + a.score);
  assert.ok(a.coverage > 50 && a.coverage < 100);
  assert.equal(a.ai, null, 'không có API key → không gọi AI');
  // Không gửi request ra ngoài website + PageSpeed
  assert.ok(hits.every((h) => /(^|\.)webviet\.vn$|googleapis\.com$/.test(new URL(h.url).hostname)));

  // Tự đánh giá → điểm & độ phủ thay đổi khi xem lại, không cần chấm lại
  S.setManual('b1', 'fail', 'Mới có 3 tên miền trỏ về', 'Lan');
  const b = S.get(a.id);
  assert.equal(b.items.find((i) => i.id === 'b1').s, 'fail'); assert.equal(b.items.find((i) => i.id === 'b1').v, 'Mới có 3 tên miền trỏ về');
  assert.ok(b.coverage > a.coverage); assert.ok(b.score < a.score);
  assert.throws(() => S.setManual('p1', 'pass'), /tự động/);
  assert.throws(() => S.setManual('zz', 'pass'), /Không có/);
  assert.throws(() => S.setManual('b2', 'tốt'), /không hợp lệ/);
  S.setManual('b1', 'todo');
  assert.equal(S.get(a.id).items.find((i) => i.id === 'b1').s, 'todo');
});

test('Chấm trang xấu: noindex, robots chặn, hack, chữ ẩn, che giấu với Googlebot, soft 404; trang không mở được', async () => {
  const db = openDb(':memory:');
  const S = makeSeo200({ db, settings: null, fetchImpl: site });
  const a = await S.run({ url: 'https://xau.vn/', keyword: 'thiết kế website' });
  const R = Object.fromEntries(a.items.map((i) => [i.id, i]));
  for (const id of ['p4', 'p7', 'p48', 'p49', 'p44', 's2', 'sp13']) assert.equal(R[id].s, 'fail', `${id}: ${R[id].v}`);
  for (const id of ['sp2', 'sp8', 'sp11', 't18', 'p46']) assert.equal(R[id].s, 'warn', `${id}: ${R[id].v}`);
  assert.equal(R.p39.s, 'na', 'trang chủ: bỏ qua từ khóa trong URL');
  assert.equal(R.u1.s, 'na', 'chưa có Search Console');
  assert.ok(a.score < 50, 'điểm thấp: ' + a.score);
  assert.ok(['p48', 'p49', 'sp13'].includes(a.fixes[0].id), 'lỗi nghiêm trọng lên đầu: ' + a.fixes[0].id);

  const e = await S.run({ url: 'https://chet.vn/' });
  assert.equal(e.score, undefined); assert.match(e.error, /Không mở được trang/);
  assert.equal(S.status().history.length, 2);
});

test('Gợi ý AI viết lại title / mô tả / H1 khi có API key', async () => {
  const { config } = await import('../src/config.js'); const old = config.ai.apiKey; config.ai.apiKey = 'sk-test';
  try {
    const db = openDb(':memory:'); let sent = null;
    const out = { summary: 'Trang tốt', title: 'Thiết kế website chuẩn SEO | Webviet', description: 'Mô tả', h1: 'Thiết kế website', outline: ['A'], content_gaps: ['B'], faq: ['C?'] };
    const S = makeSeo200({ db, settings: null, fetchImpl: site, aiFetch: async (u, o) => { sent = JSON.parse(o.body); return Response.json({ content: [{ type: 'text', text: JSON.stringify(out) }], usage: { input_tokens: 100, output_tokens: 50 }, stop_reason: 'end_turn' }); } });
    const a = await S.run({ url: 'https://webviet.vn/thiet-ke-website', keyword: 'thiết kế website' });
    assert.deepEqual(a.ai, out);
    assert.match(sent.messages[0].content, /thiết kế website/);
  } finally { config.ai.apiKey = old; }
});

let server, base, cookie;
before(async () => {
  const db = openDb(':memory:');
  server = createServer(db, { sync: async () => {}, background: false, webFetch: site });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => server?.close());
const post = (p, b) => fetch(base + p, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(async (r) => ({ code: r.status, ...(await r.json()) }));

test('API: chấm, chặn địa chỉ nội bộ, tự đánh giá, xem lại lần chấm', async () => {
  const g0 = await fetch(base + '/api/growth/seo200', { headers: { cookie } }).then((r) => r.json());
  assert.equal(g0.total, 200); assert.equal(g0.latest, null); assert.equal(g0.manual.items.length, 200);
  for (const url of ['http://127.0.0.1/', 'http://192.168.1.5/', 'http://localhost/', 'ftp://x.vn/', 'khong-phai-url']) assert.equal((await post('/api/growth/seo200/run', { url })).code, 400, url);
  const r = await post('/api/growth/seo200/run', { url: 'https://webviet.vn/thiet-ke-website', keyword: 'thiết kế website' });
  assert.equal(r.code, 200); assert.ok(r.latest.score >= 80); assert.equal(r.latest.items.length, 200); assert.equal(r.history.length, 1);
  const m = await post('/api/growth/seo200/manual', { id: 'os1', status: 'pass', audit: r.latest.id });
  assert.equal(m.latest.items.find((i) => i.id === 'os1').s, 'pass');
  assert.equal((await post('/api/growth/seo200/manual', { id: 't1', status: 'pass' })).code, 400);
  const g = await fetch(base + '/api/growth/seo200?id=' + r.latest.id, { headers: { cookie } }).then((x) => x.json());
  assert.equal(g.latest.id, r.latest.id); assert.ok(g.candidates.includes('https://webviet.vn/thiet-ke-website'));
  // Chưa đăng nhập → không được chấm
  assert.equal((await fetch(base + '/api/growth/seo200/run', { method: 'POST', body: '{}' })).status, 401);
});

test('[UI] Tab SEO 200 yếu tố: chấm, xem việc nên làm, tự đánh giá', async (t) => {
  await uiRun(t, async (newPage) => {
    const p = await newPage();
    await p.context().addCookies([{ name: cookie.split('=')[0], value: cookie.split('=').slice(1).join('='), url: base }]);
    const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(base + '/seo#200-yeu-to'); // tab mặc định của trang SEO giờ là Tổng quan
    await p.waitForSelector('#part-200-yeu-to [data-r=run]');
    await p.fill('#part-200-yeu-to [data-r=url]', 'https://webviet.vn/thiet-ke-website');
    await p.fill('#part-200-yeu-to [data-r=kw]', 'thiết kế website');
    await p.click('#part-200-yeu-to [data-r=run]');
    await p.waitForSelector('#part-200-yeu-to .s2-ring');
    assert.match(await p.textContent('#part-200-yeu-to'), /việc tác động lớn nhất/);
    assert.match(await p.textContent('#part-200-yeu-to .s2-fix'), /điểm · (Dễ|Vừa|Khó)/);
    await p.click('#part-200-yeu-to [data-f=manual]');
    await p.selectOption('#part-200-yeu-to select[data-m=b1]', 'fail');
    await p.waitForFunction(() => document.querySelector('#part-200-yeu-to select[data-m=b1]')?.value === 'fail' && !document.querySelector('#part-200-yeu-to select[data-m=b1]').disabled);
    assert.deepEqual(errs, []);
  });
});
