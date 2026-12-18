// 🔎 SEO mở rộng: giá trị tiền của SEO, nhiều trang tranh từ khóa, trang mất lượt truy cập, viết lại title + đo trước / sau,
// liên kết nội bộ, kế hoạch nội dung, kỹ thuật & index, cảnh báo tức thì; đối thủ & AI Overview & backlink (DataForSEO);
// Google Business Profile; API + giao diện trang SEO.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { uiRun } from './ui.js';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
delete process.env.ANTHROPIC_API_KEY;
const { openDb } = await import('../src/db.js');
const { makeSettings } = await import('../src/settings.js');
const { makeSeoKw } = await import('../src/seokw.js');
const { makeSeoPlus, measureRewrites, aiSource, normUrl } = await import('../src/seoplus.js');
const { makeSeoSerp, parseSerp } = await import('../src/seoserp.js');
const { makeSeoLocal, syncGbp } = await import('../src/seolocal.js');
const { cannibalFromRows, sitemapUrls, syncWebDeep } = await import('../src/webdeep.js');
const { createServer } = await import('../src/server.js');

const DAY = 86400_000;
const vnDate = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const S = 'https://webviet.vn';
const html = ({ title = 'Thiết kế website | Webviet', desc = 'Mô tả', noindex = false, links = [] } = {}) => `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><title>${title}</title>
<meta name="description" content="${desc}">${noindex ? '<meta name="robots" content="noindex">' : ''}</head><body><h1>Thiết kế website</h1><p>Nội dung về thiết kế website chuyên nghiệp cho doanh nghiệp.</p>
${links.map((l) => `<a href="${l}">link</a>`).join('')}</body></html>`;
let blogNoindex = false;
async function site(url) {
  const u = new URL(String(url));
  if (u.hostname === 'www.googleapis.com') return Response.json({});
  if (u.hostname !== 'webviet.vn') return new Response('không có', { status: 404 });
  if (u.pathname === '/thiet-ke-website') return new Response(html({ links: [S + '/bang-gia'] }), { headers: { 'content-type': 'text/html' } });
  if (u.pathname === '/blog/kinh-nghiem') return new Response(html({ title: 'Kinh nghiệm', noindex: blogNoindex }), { headers: { 'content-type': 'text/html' } });
  if (u.pathname === '/' || u.pathname === '/bang-gia' || u.pathname === '/web-ban-hang') return new Response(html({ title: 'Trang ' + u.pathname }), { headers: { 'content-type': 'text/html' } });
  return new Response('không có', { status: 404 });
}

// Ảnh chụp Search Console 28 ngày (như webdeep.js lưu)
function seedSnap(db, now) {
  const to = vnDate(now - 2 * DAY), from = vnDate(now - 29 * DAY);
  const q = (query, impressions, clicks, position) => ({ query, impressions, clicks, position });
  const snap = {
    at: now, from, to,
    gsc: {
      pages: [
        { page: S + '/thiet-ke-website', clicks: 20, impressions: 2000, ctr: 0.01, position: 3, queries: [q('thiết kế website', 1500, 15, 3), q('thiết kế web', 300, 4, 4)] },
        { page: S + '/bang-gia', clicks: 30, impressions: 900, ctr: 0.033, position: 7, queries: [q('giá thiết kế website', 600, 20, 7), q('thiết kế website', 300, 5, 9)] },
        { page: S + '/blog/kinh-nghiem', clicks: 60, impressions: 1200, ctr: 0.05, position: 5, queries: [q('kinh nghiệm thiết kế website', 800, 40, 4)] },
        { page: S + '/web-ban-hang', clicks: 10, impressions: 500, ctr: 0.02, position: 9, queries: [q('web bán hàng', 500, 10, 9)] },
      ],
      pagesPrev: [{ page: S + '/web-ban-hang', clicks: 80, impressions: 600, position: 4 }, { page: S + '/thiet-ke-website', clicks: 22, impressions: 2000, position: 3 }],
      pagesOld: [{ page: S + '/da-xoa', clicks: 40, impressions: 400, position: 5 }],
      cannibal: cannibalFromRows([
        { page: S + '/thiet-ke-website', query: 'thiết kế website', clicks: 15, impressions: 1500, position: 3 },
        { page: S + '/bang-gia', query: 'thiết kế website', clicks: 5, impressions: 300, position: 9 },
        { page: S + '/tag/web', query: 'web bán hàng', clicks: 1, impressions: 100, position: 12 },
        { page: S + '/web-ban-hang', query: 'web bán hàng', clicks: 10, impressions: 500, position: 9 },
      ]),
      sitemapUrls: [[S + '/thiet-ke-website', '2024-01-01'], [S + '/blog/kinh-nghiem', '2023-01-05'], [S + '/trang-moi', '2026-11-01']],
      sitemaps: [{ path: S + '/sitemap.xml', errors: 0, warnings: 0, submitted: 3, lastDownloaded: new Date(now).toISOString() }],
      oldRange: { from: vnDate(now - 113 * DAY), to: vnDate(now - 86 * DAY) },
    },
  };
  db.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('_webDeep', ?, ?)").run(JSON.stringify(snap), now);
  return snap;
}
function seedData(db, now) {
  const ins = db.prepare('INSERT OR REPLACE INTO gsc_query_daily VALUES (?,?,?,?,?)'), gd = db.prepare('INSERT OR REPLACE INTO gsc_daily VALUES (?,?,?,?,?)');
  for (let i = 2; i <= 60; i++) {
    const d = vnDate(now - i * DAY), cur = i <= 29;
    ins.run(d, 'thiết kế website', cur ? 2 : 1, 50, 3);
    ins.run(d, 'webviet', 3, 5, 1);                         // thương hiệu
    ins.run(d, 'web bán hàng', 1, 20, i <= 4 ? 14 : 6);     // 3 ngày gần nhất rơi khỏi top 10
    gd.run(d, i <= 4 ? 2 : 20, 100, 0.1, 5);                // click 3 ngày gần nhất tụt mạnh
  }
  // Giá click thật của đúng cụm từ trong quảng cáo
  db.prepare('INSERT INTO search_terms_daily (date, term, campaign_id, ad_group_id, impressions, clicks, cost, conversions) VALUES (?,?,?,?,?,?,?,?)').run(vnDate(now - 5 * DAY), 'thiết kế website', '1', '1', 100, 10, 50000, 3);
  db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, impressions, clicks, cost, conversions) VALUES (?,?,?,?,?,?,?,?)").run(vnDate(now - 5 * DAY), '1', 'Search', 'SEARCH', 1000, 100, 300000, 5);
  // Khách từ Google tự nhiên + từ ChatGPT
  const sess = db.prepare('INSERT INTO sessions (id, visitor_id, referrer, utm_source, landing_url, started_at) VALUES (?,?,?,?,?,?)');
  const lead = db.prepare("INSERT INTO leads (session_id, name, phone, quality, status, value, created_at, source) VALUES (?,?,?,?,?,?,?,'web')");
  sess.run('s1', 'v1', 'https://www.google.com/', null, S + '/thiet-ke-website', now - 3 * DAY); lead.run('s1', 'A', '0900000001', 'ok', 'won', 5_000_000, now - 3 * DAY);
  sess.run('s2', 'v2', 'https://chatgpt.com/', 'chatgpt.com', S + '/blog/kinh-nghiem', now - 4 * DAY); lead.run('s2', 'B', '0900000002', 'ok', 'new', 0, now - 4 * DAY);
}
const R28 = (now) => { const from = vnDate(now - 29 * DAY), to = vnDate(now - 2 * DAY); return { from, to, days: 28, since: Date.parse(from + 'T00:00:00Z') - 7 * 3600_000, until: Date.parse(to + 'T00:00:00Z') - 7 * 3600_000 + DAY - 1 }; };
const mk = (db, extra = {}) => {
  const settings = makeSettings(db); settings.set({ gscSiteUrl: 'sc-domain:webviet.vn' });
  const seokw = makeSeoKw({ db, settings });
  return { settings, P: makeSeoPlus({ db, settings, seokw, insights: { seoIdeas: () => ({ items: [{ query: 'thiết kế website bán hàng', conv: 4, cost: 800000, costMonthly: 850000, pos: null }] }) }, fetchImpl: site, ...extra }) };
};

test('Giá trị SEO: click × giá click quảng cáo, bỏ từ khóa thương hiệu, khách từ Google tự nhiên & ChatGPT', () => {
  const db = openDb(':memory:'), now = Date.now(); seedSnap(db, now); seedData(db, now);
  const { P, settings } = mk(db), R = R28(now);
  assert.deepEqual(P.brandTokens(), ['webviet']);
  assert.ok(P.isBrand('Web Viet'.replace(' ', '')) && !P.isBrand('thiết kế website'));
  const v = P.valueOf(R);
  // "thiết kế website": 2 click/ngày × 28 × 5.000 ₫ (giá thật); "web bán hàng": 28 click × 3.000 ₫ (trung bình); thương hiệu không tính
  assert.equal(v.brandClicks, 84);
  const tk = v.top.find((x) => x.query === 'thiết kế website');
  assert.equal(tk.cpc, 5000); assert.ok(tk.exact);
  assert.equal(v.top.find((x) => x.query === 'web bán hàng').cpc, 3000);
  assert.ok(!v.top.some((x) => x.brand));
  const o = P.overview(R);
  assert.equal(o.value.cpcSource, 'ads'); assert.ok(o.value.value > 0); assert.ok(o.value.monthly > 0);
  assert.equal(o.leads.leads, 1); assert.equal(o.leads.won, 1); assert.equal(o.leads.revenue, 5_000_000);
  assert.equal(o.ai.items[0].source, 'ChatGPT'); assert.equal(o.ai.leads, 1);
  assert.ok(o.todo.cannibal >= 1 && o.todo.decay >= 1);
  // Tự nhập giá click
  settings.set({ 'seo.cpc': '10000' });
  assert.equal(P.cpcInfo().avg, 10000); assert.equal(P.cpcInfo().source, 'manual');
  assert.equal(aiSource({ referrer: 'https://www.perplexity.ai/search' }), 'Perplexity'); assert.equal(aiSource({ referrer: 'https://google.com' }), null);
});

test('Nhiều trang tranh từ khóa: gộp trang / trang thẻ → noindex; đánh dấu đã xử lý thì ẩn', () => {
  const db = openDb(':memory:'), now = Date.now(); seedSnap(db, now);
  const { P } = mk(db), c = P.cannibal();
  const a = c.items.find((x) => x.query === 'thiết kế website'), b = c.items.find((x) => x.query === 'web bán hàng');
  assert.equal(a.pages.length, 2); assert.equal(a.main, S + '/thiet-ke-website'); assert.equal(a.fix, 'focus');
  assert.equal(b.fix, 'noindex');
  db.prepare("INSERT INTO insight_state VALUES ('cannibal|web bán hàng', 'done', '', ?)").run(now);
  assert.ok(!P.cannibal().items.some((x) => x.query === 'web bán hàng'));
  // Ít hiển thị hoặc chỉ 1 trang → không tính
  assert.equal(cannibalFromRows([{ page: 'a', query: 'x', impressions: 10 }, { page: 'b', query: 'x', impressions: 10 }]).length, 0);
});

test('Trang mất lượt truy cập: tụt hạng, biến mất, bài lâu chưa cập nhật', () => {
  const db = openDb(':memory:'), now = Date.now(); seedSnap(db, now);
  const { P } = mk(db), d = P.decay();
  const ban = d.items.find((x) => x.page === S + '/web-ban-hang'), gone = d.items.find((x) => x.page === S + '/da-xoa');
  assert.equal(ban.reason, 'rank'); assert.equal(ban.lost, 70); assert.equal(ban.base.when, 'prev');
  assert.equal(gone.reason, 'gone'); assert.equal(gone.base.when, 'old');
  assert.ok(!d.items.some((x) => x.page === S + '/thiet-ke-website'), 'giảm ít → không tính');
  assert.ok(d.refresh.some((x) => x.page === S + '/blog/kinh-nghiem' && x.days > 365));
  // Trang chưa index → lý do "index"
  db.prepare("INSERT INTO gsc_index (url, at, verdict, coverage) VALUES (?,?,?,?)").run(S + '/web-ban-hang', now, 'NEUTRAL', 'Đã thu thập dữ liệu - hiện chưa được lập chỉ mục');
  assert.equal(P.decay().items.find((x) => x.page === S + '/web-ban-hang').reason, 'index');
});

test('Viết lại title / mô tả: ứng viên CTR thấp, gợi ý (mẫu khi chưa có AI), đã sửa → đo CTR sau 14–28 ngày', async () => {
  const db = openDb(':memory:'), now = Date.now(); seedSnap(db, now);
  const { P } = mk(db);
  const c = P.rewriteCandidates();
  assert.equal(c[0].page, S + '/thiet-ke-website'); assert.ok(c[0].gain > 0);
  const r = await P.suggestRewrite(S + '/thiet-ke-website', 'Sếp');
  assert.equal(r.ai, 0); assert.equal(r.cur_title, 'Thiết kế website | Webviet');
  assert.equal(r.suggestions.titles.length, 3); assert.ok(r.suggestions.titles.every((t) => t.text.length <= 60));
  assert.ok(r.suggestions.descriptions.every((t) => t.text.length <= 155));
  assert.ok(!P.rewriteCandidates().some((x) => x.page === S + '/thiet-ke-website'), 'đã có gợi ý → bỏ khỏi danh sách ứng viên');
  await assert.rejects(P.suggestRewrite('http://192.168.1.1/'), /không công khai|không hợp lệ/i);
  const a = P.applyRewrite(r.id, { title: 'Title mới', desc: 'Mô tả mới' }, 'Sếp');
  assert.equal(a.status, 'applied'); assert.ok(Math.abs(a.base_ctr - 0.01) < 1e-9);
  // Chưa đủ 17 ngày → chưa đo
  const g = { fetchGscPageTotals: async (page, from, to) => ({ clicks: 60, impressions: 1500, position: 2.8 }) };
  assert.equal(await measureRewrites(db, g, now), 0);
  db.prepare('UPDATE seo_rewrites SET applied_at = ? WHERE id = ?').run(now - 40 * DAY, r.id);
  assert.equal(await measureRewrites(db, g, now), 1);
  const m = P.rewriteList()[0];
  assert.equal(m.status, 'measured'); assert.ok(m.result.ctr > 0.02); assert.ok(m.result.pos > 0);
  assert.equal(await measureRewrites(db, g, now), 0, 'cửa sổ không đổi → không gọi lại Google');
});

test('Liên kết nội bộ: trang vị trí 4–15 + trang nguồn cùng chủ đề; kiểm tra đã có link chưa', async () => {
  const db = openDb(':memory:'), now = Date.now(); seedSnap(db, now);
  const { P } = mk(db);
  const L = P.linkSuggestions().items.find((x) => x.target === S + '/bang-gia');
  assert.ok(L, 'trang ở vị trí 7 cần thêm link'); assert.equal(L.anchor, 'giá thiết kế website');
  assert.ok(L.sources.some((s) => s.page === S + '/thiet-ke-website'));
  const after = await P.checkLinks(S + '/bang-gia');
  assert.equal(after.sources.find((s) => s.page === S + '/thiet-ke-website').has, true);
  assert.equal(after.sources.find((s) => s.page === S + '/blog/kinh-nghiem').has, false);
  assert.equal(normUrl('https://www.WebViet.vn/bang-gia/?x=1#a'), 'webviet.vn/bang-gia');
});

test('Kế hoạch nội dung: ý tưởng từ quảng cáo / từ khóa mới, xếp lịch theo tuần, dàn ý (mẫu), cập nhật trạng thái', async () => {
  const db = openDb(':memory:'), now = Date.now(); seedSnap(db, now); seedData(db, now);
  const { P } = mk(db), R = R28(now);
  const ideas = P.contentIdeas(R);
  assert.equal(ideas[0].source, 'ads'); assert.equal(ideas[0].query, 'thiết kế website bán hàng');
  P.addIdea({ query: ideas[0].query, source: 'ads', reason: ideas[0].reason }, 'Sếp');
  P.addIdea({ query: 'Web nha khoa' }); P.addIdea({ query: 'web spa' });
  assert.ok(!P.contentIdeas(R).some((x) => x.query === 'thiết kế website bán hàng'), 'đã vào kế hoạch → không gợi ý lại');
  await assert.rejects(async () => P.addIdea({ query: '  ' }), /Nhập/);
  const list = P.schedule(2);
  const weeks = [...new Set(list.map((b) => b.week))];
  assert.equal(weeks.length, 2); assert.ok(list.every((b) => b.status === 'planned'));
  assert.equal(new Date(weeks[0] + 'T00:00:00Z').getUTCDay(), 1, 'tuần bắt đầu thứ Hai');
  const b = await P.makeBrief(list[0].id);
  assert.equal(b.ai, 0); assert.ok(b.brief.outline.length >= 5); assert.ok(b.brief.meta_title.length <= 60);
  assert.ok(b.brief.internal_links.length > 0, 'gợi ý link nội bộ tới trang có sẵn');
  const up = P.updateBrief(list[0].id, { status: 'published', url: S + '/thiet-ke-website' });
  assert.equal(up.find((x) => x.id === list[0].id).perf.clicks, 20);
  assert.throws(() => P.updateBrief(list[0].id, { url: 'javascript:alert(1)' }), /https/);
});

test('Cảnh báo tức thì: trang gắn noindex, mất index, rơi khỏi top 10, click tụt — gửi 1 tin, không lặp', async () => {
  const db = openDb(':memory:'), now = Date.now(); seedSnap(db, now); seedData(db, now);
  const sent = [];
  const { P, settings } = mk(db, { send: (t) => sent.push(t), dashUrl: () => 'https://ag.vn' });
  // Lần kiểm trước: trang đã được index
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('_seoIdxSeen', ?, ?)").run(JSON.stringify({ [S + '/bang-gia']: { v: 'PASS', at: now - DAY } }), now);
  blogNoindex = true;
  db.prepare("INSERT INTO gsc_index (url, at, verdict, coverage) VALUES (?,?,?,?)").run(S + '/bang-gia', now, 'NEUTRAL', 'Bị loại trừ bởi thẻ noindex');
  const f = await P.tick(now, { force: true });
  blogNoindex = false;
  assert.ok(f.some((x) => /kinh-nghiem.*noindex/.test(x)), 'trang gắn noindex');
  assert.ok(f.some((x) => /Mất index.*bang-gia/.test(x)));
  assert.ok(f.some((x) => /web bán hàng.*rơi khỏi top 10/.test(x)));
  assert.ok(f.some((x) => /Click tự nhiên.*giảm/.test(x)));
  assert.equal(sent.length, 1); assert.match(sent[0], /Cảnh báo SEO/); assert.match(sent[0], /ag\.vn\/seo#ky-thuat/);
  assert.equal((await P.tick(now + 60_000)).length, 0, 'không báo lặp');
  assert.ok(P.alertsList().length >= 4);
  settings.set({ seoAlerts: '0' });
  assert.deepEqual(await P.tick(now + 120_000), []);
  // Kỹ thuật: trang trong sitemap chưa xuất hiện trên Google
  const T = P.tech();
  assert.equal(T.sitemapCount, 3); assert.equal(T.notShown[0].url, S + '/trang-moi');
});

test('Sitemap: đọc sitemap index → URL + ngày cập nhật; đồng bộ webdeep lưu trang tranh từ khóa + trang 3 tháng trước', async () => {
  const files = {
    [S + '/sitemap.xml']: '<sitemapindex><sitemap><loc>https://webviet.vn/post-sitemap.xml</loc></sitemap></sitemapindex>',
    [S + '/post-sitemap.xml']: '<urlset><url><loc>https://webviet.vn/a?x=1&amp;y=2</loc><lastmod>2025-01-01</lastmod></url><url><loc>https://webviet.vn/b</loc></url></urlset>',
  };
  const sf = async (u) => (files[u] ? { status: 200, text: files[u] } : { status: 404, text: '' });
  assert.deepEqual(await sitemapUrls([S + '/sitemap.xml'], sf), [['https://webviet.vn/a?x=1&y=2', '2025-01-01'], ['https://webviet.vn/b', '']]);
  const db = openDb(':memory:'), calls = [];
  const g = {
    fetchGscPageQueries: async () => [{ page: S + '/a', query: 'x y', clicks: 1, impressions: 40, position: 3 }, { page: S + '/b', query: 'x y', clicks: 0, impressions: 30, position: 8 }],
    fetchGscBy: async (dim, from, to) => { calls.push([dim, from, to]); return []; }, fetchSitemaps: async () => [{ path: S + '/sitemap.xml' }],
  };
  await syncWebDeep(db, g, { gsc: true, inspect: false, siteFetch: sf }, '2026-11-01', '2026-11-28');
  const snap = JSON.parse(db.prepare("SELECT value FROM settings WHERE key = '_webDeep'").get().value);
  assert.equal(snap.gsc.cannibal[0].query, 'x y'); assert.equal(snap.gsc.sitemapUrls.length, 2);
  assert.ok(calls.some(([d, f, t]) => d === 'page' && f === '2026-08-09' && t === '2026-09-05'), 'cùng 28 ngày lùi 12 tuần');
});

test('Đối thủ & AI (DataForSEO): vị trí mình / đối thủ, AI Overview có trích dẫn mình không, đối thủ vừa vượt, backlink', async () => {
  const serp = (mePos, rivalPos, cited) => ({ items: [
    ...(cited !== null ? [{ type: 'ai_overview', items: [{ type: 'ai_overview_element', references: [{ type: 'ai_overview_reference', domain: cited ? 'webviet.vn' : 'doithu.vn', url: 'https://x' }] }] }] : []),
    { type: 'organic', rank_group: rivalPos, domain: 'www.doithu.vn', url: 'https://www.doithu.vn/a' }, { type: 'organic', rank_group: mePos, domain: 'webviet.vn', url: S + '/thiet-ke-website' },
    { type: 'people_also_ask' }] });
  const p = parseSerp(serp(5, 2, false), { me: 'webviet.vn', rivals: ['doithu.vn'] });
  assert.equal(p.our_pos, 5); assert.equal(p.rivals['doithu.vn'], 2); assert.equal(p.ai_overview, 1); assert.equal(p.ai_cited, 0); assert.ok(p.features.includes('people_also_ask'));
  const db = openDb(':memory:'), settings = makeSettings(db); settings.set({ gscSiteUrl: 'sc-domain:webviet.vn' });
  db.prepare('INSERT INTO seo_track VALUES (?,?,?)').run('thiết kế website', Date.now(), '');
  let day = 0, round = 0; const bodies = [];
  const fetchImpl = async (url, o) => {
    bodies.push([url, JSON.parse(o.body)[0], o.headers.authorization]);
    if (url.includes('/serp/')) return Response.json({ status_code: 20000, tasks: [{ status_code: 20000, cost: 0.002, result: [round ? serp(6, 3, true) : serp(2, 4, null)] }] });
    if (url.includes('/summary/')) return Response.json({ status_code: 20000, tasks: [{ status_code: 20000, cost: 0.02, result: [{ backlinks: 100, referring_domains: JSON.parse(o.body)[0].target === 'doithu.vn' ? 90 : 20 }] }] });
    return Response.json({ status_code: 20000, tasks: [{ status_code: 20000, cost: 0.02, result: [{ items: [{ url_from: 'https://blog.vn/x', domain_from: 'blog.vn', anchor: 'thiết kế web', dofollow: true }] }] }] });
  };
  const X = makeSeoSerp({ db, settings, fetchImpl, now: () => Date.now() + day });
  await assert.rejects(X.checkRanks(), /Chưa nhập/);
  X.setCfg({ login: 'a@b.vn', password: 'pw', rivals: 'https://www.doithu.vn/, xx', max: 10 });
  assert.deepEqual(X.cfg().rivals, ['doithu.vn']); assert.equal(X.cfg().hasPassword, true);
  assert.notEqual(db.prepare("SELECT value FROM settings WHERE key = 'seo.serpPassword'").get().value, 'pw', 'mật khẩu API được mã hoá');
  await X.checkRanks();
  assert.equal(bodies[0][1].keyword, 'thiết kế website'); assert.equal(bodies[0][1].language_code, 'vi'); assert.equal(bodies[0][2], 'Basic ' + Buffer.from('a@b.vn:pw').toString('base64'));
  day = 7 * DAY; round = 1;
  const r = (await X.checkRanks()).ranks;
  const it = r.items[0];
  assert.equal(it.our_pos, 6); assert.equal(it.prevPos, 2); assert.equal(it.change, -4);
  assert.deepEqual(it.overtook, ['doithu.vn'], 'trước: mình 2, đối thủ 4 → nay đối thủ 3, mình 6');
  assert.equal(r.ai.withOverview, 1); assert.equal(r.ai.cited, 1);
  const B = await X.refreshBacklinks();
  assert.equal(B.me.summary.domains, 20); assert.equal(B.rivals[0].summary.domains, 90); assert.equal(B.me.lost.length, 1);
  assert.ok(B.notes.some((n) => /gấp 5 lần/.test(n.text))); assert.ok(B.notes.some((n) => /Mất 1 backlink dofollow/.test(n.text)));
  assert.ok(X.cfg().cost[vnDate(Date.now() + day).slice(0, 7)] > 0, 'cộng chi phí theo tháng');
  // Sai tài khoản → báo rõ
  const bad = makeSeoSerp({ db, settings, fetchImpl: async () => new Response(JSON.stringify({ status_code: 40100 }), { status: 401 }) });
  await assert.rejects(bad.checkRanks(), /không đúng/);
});

test('Google Business Profile: đồng bộ số liệu / từ khóa / đánh giá, báo đánh giá thấp mới, trả lời', async () => {
  const db = openDb(':memory:'), settings = makeSettings(db), sent = [], now = Date.now();
  const reviews = [{ id: 'r1', author: 'An', rating: 5, comment: 'Tốt', created: new Date(now - 40 * DAY).toISOString(), replied: true, reply: 'Cảm ơn' }];
  const replies = [];
  const g = {
    fetchGbpDaily: async (loc, from, to) => [{ date: to, metric: 'CALL_CLICKS', value: 5 }, { date: to, metric: 'BUSINESS_IMPRESSIONS_MOBILE_MAPS', value: 200 }, { date: from, metric: 'CALL_CLICKS', value: 1 }],
    fetchGbpKeywords: async () => [{ keyword: 'thiết kế web gần đây', value: 120, threshold: null }, { keyword: 'web giá rẻ', value: null, threshold: 15 }],
    fetchGbpReviews: async () => ({ reviews, average: 4.5, total: reviews.length }),
    replyGbpReview: async (a, l, id, c) => replies.push([a, l, id, c]),
  };
  const L = makeSeoLocal({ db, settings, google: g, send: (t) => sent.push(t) });
  assert.throws(() => L.setLocation({ location: 'xx' }), /không hợp lệ/);
  L.setLocation({ account: 'accounts/1', location: 'locations/2', title: 'Webviet HN' });
  await L.syncNow();
  assert.equal(await L.tick(), 0, 'lần đồng bộ đầu: không báo đánh giá cũ');
  reviews.push({ id: 'r2', author: 'Bình', rating: 2, comment: 'Giao <chậm>', created: new Date(now - DAY).toISOString(), replied: false, reply: '' });
  await syncGbp(db, g, now);
  assert.equal(await L.tick(), 1);
  assert.match(sent[0], /★★☆☆☆/); assert.match(sent[0], /&lt;chậm&gt;/);
  const rep = L.report(null);
  assert.equal(rep.metrics.CALL_CLICKS, 5, 'chỉ tính 28 ngày gần nhất'); assert.equal(rep.totals.maps, 200);
  assert.equal(rep.keywords[0].keyword, 'thiết kế web gần đây'); assert.equal(rep.reviews.unreplied, 1); assert.equal(rep.reviews.average, 4.5);
  assert.ok(rep.notes.some((n) => /chưa trả lời/.test(n.text)));
  await L.reply('r2', 'Xin lỗi anh/chị');
  assert.deepEqual(replies[0], ['accounts/1', 'locations/2', 'r2', 'Xin lỗi anh/chị']);
  assert.equal(L.report(null).reviews.unreplied, 0);
});

// ---------------- API + giao diện ----------------
let server, base, cookie, sdb;
before(async () => {
  sdb = openDb(':memory:'); const now = Date.now(); seedSnap(sdb, now); seedData(sdb, now);
  server = createServer(sdb, { sync: async () => {}, background: false, webFetch: site });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => server?.close());
const post = (p, b) => fetch(base + p, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(async (r) => ({ code: r.status, ...(await r.json()) }));
const get = (p) => fetch(base + p, { headers: { cookie } }).then(async (r) => ({ code: r.status, ...(await r.json()) }));

test('API SEO mở rộng: mọi tab trả số liệu, cài đặt cách tính, viết lại title, kế hoạch, cảnh báo, đối thủ, địa phương', async () => {
  const now = Date.now(), qs = `from=${vnDate(now - 29 * DAY)}&to=${vnDate(now - 2 * DAY)}`;
  for (const p of ['overview', 'cannibal', 'pages', 'content', 'tech', 'rivals', 'local']) assert.equal((await get(`/api/growth/seo/${p}?${qs}`)).code, 200, p);
  const o = await post('/api/growth/seo/value-settings?' + qs, { cpc: '8.000', brand: 'webviet, web viet', brandName: 'Webviet' });
  assert.equal(o.value.avgCpc, 8000); assert.equal(o.value.brandName, 'Webviet');
  const s = await post('/api/growth/seo/rewrite/suggest', { url: S + '/thiet-ke-website' });
  assert.equal(s.code, 200); assert.equal(s.rewrite.suggestions.titles.length, 3);
  assert.equal((await post('/api/growth/seo/rewrite/apply', { id: s.rewrite.id, title: 'x', desc: 'y' })).rewrite.status, 'applied');
  const b = await post('/api/growth/seo/idea', { query: 'web nha khoa' });
  assert.equal(b.briefs.length, 1);
  assert.ok((await post('/api/growth/seo/brief', { id: b.briefs[0].id })).brief.brief.outline.length);
  assert.equal((await post('/api/growth/seo/schedule', { perWeek: 3 })).briefs[0].status, 'planned');
  assert.equal((await post('/api/growth/seo/alerts/settings', { on: false })).on, false);
  assert.equal((await post('/api/growth/seo/serp/run', {})).code, 400);
  assert.equal((await post('/api/growth/seo/local/set', { location: 'bad' })).code, 400);
  assert.equal((await post('/api/growth/seo/inspect', { url: 'x' })).code, 400);
  const t = await post('/api/growth/task', { title: 'SEO: viết bài', detail: 'x', tab: 'seo-noidung' });
  assert.equal(t.task.link, '/seo#noi-dung');
});

test('[UI] Trang SEO: Tổng quan → bấm việc sang tab; Trang & nội dung: gợi ý title; Kế hoạch: thêm + lập dàn ý; các tab không lỗi', async (t) => {
  await uiRun(t, async (newPage) => {
    const p = await newPage({ viewport: { width: 1280, height: 900 } });
    await p.context().addCookies([{ name: cookie.split('=')[0], value: cookie.split('=').slice(1).join('='), url: base }]);
    const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    sdb.prepare('DELETE FROM seo_rewrites').run(); // test API đã tạo gợi ý cho trang này
    await p.goto(base + '/seo');
    await p.waitForSelector('#part-tong-quan [data-r=kpi] .p-kpi');
    assert.match(await p.textContent('#part-tong-quan'), /Giá trị SEO trong kỳ/);
    assert.match(await p.textContent('#part-tong-quan [data-r=ai]'), /ChatGPT/);
    await p.click('#part-tong-quan [data-go="trang"]');
    await p.waitForSelector('#part-trang [data-r=decay] table');
    assert.match(await p.textContent('#part-trang [data-r=decay]'), /Tụt hạng/);
    await p.click('#part-trang [data-suggest]');
    await p.waitForSelector('#part-trang [data-rw] input[type=radio]');
    await p.click('#part-trang [data-rw] input[name^=t]');
    assert.ok((await p.inputValue('#part-trang [data-rw] [data-r=nt]')).length > 10, 'chọn gợi ý → điền ô title');
    await p.click('#tabs [data-t="noi-dung"]');
    await p.waitForSelector('#part-noi-dung [data-r=plan] :is(.sp-week, .empty)');
    await p.fill('#part-noi-dung [data-r=newq]', 'web spa');
    await p.click('#part-noi-dung [data-r=add]');
    await p.waitForFunction(() => /web spa/.test(document.querySelector('#part-noi-dung [data-r=plan]').textContent));
    const card = p.locator('#part-noi-dung details.sp-card', { hasText: 'web spa' });
    await card.locator('summary').click();
    await card.locator('[data-brief]').click();
    await card.locator('.sp-outline li').first().waitFor();
    for (const tab of ['tu-khoa', 'ky-thuat', 'doi-thu', 'dia-phuong']) { await p.click(`#tabs [data-t="${tab}"]`); await p.waitForSelector(`#part-${tab} .p-part`); await p.waitForTimeout(150); }
    assert.match(await p.textContent('#part-tu-khoa'), /Nhiều trang tranh cùng từ khóa/);
    assert.match(await p.textContent('#part-ky-thuat'), /trang-moi/);
    assert.match(await p.textContent('#part-dia-phuong'), /Cấp quyền Google Business Profile/);
    assert.deepEqual(errs, []);
  });
});
