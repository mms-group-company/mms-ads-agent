// S5: chụp màn hình từng chức năng RMF cho đơn Google Ads API Standard.
// Chạy trên DB demo + Google Ads GIẢ LẬP (không gọi Google thật, không cần tài khoản thật):
//   node scripts/rmf-screens.mjs [thư-mục-ra]   (mặc định docs/s5)
// Cần Playwright + Chromium. Ảnh chụp ở 1280 px, deviceScaleFactor 1.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'docs/s5'));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'rmf-demo-'));
const DB = path.join(TMP, 'demo.db');

// 1) Dữ liệu demo (chiến dịch 111 / 222 / 333, 30 ngày số liệu, lead, …)
const seed = spawnSync(process.execPath, ['--no-warnings', 'scripts/seed-demo.js'], { cwd: ROOT, env: { ...process.env, DB_PATH: DB, ENV_FILE: '/nonexistent' }, encoding: 'utf8' });
if (seed.status !== 0) { console.error(seed.stderr || seed.stdout); process.exit(1); }

process.env.ENV_FILE = '/nonexistent';
process.env.DB_PATH = DB;
process.env.ADMIN_PASSWORD = 'demo-rmf-2026';
Object.assign(process.env, { GOOGLE_CLIENT_ID: 'demo.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'demo', GOOGLE_REFRESH_TOKEN: 'demo',
  GOOGLE_ADS_DEVELOPER_TOKEN: 'demo-token', GOOGLE_ADS_CUSTOMER_ID: '123-456-7890', ADS_QUOTA_ALLOW_MEMORY: '1' }); // tài khoản giả, chỉ để app coi như đã kết nối

// 2) Google Ads giả lập: trả lời theo câu truy vấn GAQL; lệnh ghi chỉ ghi lại, không đi đâu
const M = (vnd) => String(Math.round(vnd * 1e6));
const met = (imp, clk, cost, conv, value = 0) => ({ impressions: String(imp), clicks: String(clk), costMicros: M(cost), conversions: String(conv), conversionsValue: String(value) });
const CAMPS = [
  { id: '111', name: 'Search - Dịch vụ chính', status: 'ENABLED', advertisingChannelType: 'SEARCH', biddingStrategyType: 'MAXIMIZE_CONVERSIONS', biddingStrategySystemStatus: 'ENABLED', maximizeConversions: { targetCpaMicros: M(450000) }, startDateTime: '2026-10-01 00:00:00', endDateTime: '2037-12-30 23:59:59', m: met(42000, 2100, 21_000_000, 52) },
  { id: '222', name: 'Search - Thương hiệu', status: 'ENABLED', advertisingChannelType: 'SEARCH', biddingStrategyType: 'TARGET_SPEND', biddingStrategySystemStatus: 'ENABLED', targetSpend: { cpcBidCeilingMicros: M(8000) }, startDateTime: '2026-09-15 00:00:00', endDateTime: '2037-12-30 23:59:59', m: met(9000, 1500, 4_500_000, 30) },
  { id: '333', name: 'PMax - Toàn bộ', status: 'ENABLED', advertisingChannelType: 'PERFORMANCE_MAX', biddingStrategyType: 'MAXIMIZE_CONVERSION_VALUE', biddingStrategySystemStatus: 'LEARNING_SETTING_CHANGE', maximizeConversionValue: { targetRoas: 3.5 }, startDateTime: '2026-11-20 00:00:00', endDateTime: '2037-12-30 23:59:59', m: met(80000, 1800, 15_000_000, 25, 60_000_000) },
];
const KWS = [['21', 'Nhóm - SEO tổng thể', '301', 'dịch vụ seo', 'PHRASE', 7, 6000, met(9000, 520, 5_200_000, 14)], ['21', 'Nhóm - SEO tổng thể', '302', 'công ty seo uy tín', 'EXACT', 8, 0, met(3000, 210, 2_400_000, 8)],
  ['22', 'Nhóm - Quảng cáo Google', '303', 'chạy quảng cáo google', 'PHRASE', 6, 0, met(12000, 640, 7_100_000, 16)], ['22', 'Nhóm - Quảng cáo Google', '304', 'dịch vụ google ads', 'BROAD', 5, 0, met(15000, 520, 5_300_000, 9)],
  ['22', 'Nhóm - Quảng cáo Google', '305', 'thuê chạy ads', 'PHRASE', 4, 0, met(3000, 210, 1_000_000, 0)]];
const ADS = [['21', 'Nhóm - SEO tổng thể', '401', ['Dịch Vụ SEO Tổng Thể', 'Lên Top Google Bền Vững', 'Báo Cáo Minh Bạch Hằng Tuần'], ['Đội ngũ 10 năm kinh nghiệm. Cam kết từ khoá theo hợp đồng.', 'Tư vấn miễn phí, báo giá trong 24 giờ.'], 'https://example.vn/dich-vu-seo', 'GOOD', 'APPROVED', met(12000, 730, 7_600_000, 22)],
  ['22', 'Nhóm - Quảng cáo Google', '402', ['Chạy Google Ads Hiệu Quả', 'Chặn Click Ảo Tự Động', 'Tối Ưu Chi Phí Mỗi Khách'], ['Quản lý quảng cáo trọn gói, báo cáo theo lead thật.', 'Không phí cài đặt, hủy bất kỳ lúc nào.'], 'https://example.vn/google-ads', 'EXCELLENT', 'APPROVED', met(20000, 950, 9_800_000, 21)],
  ['22', 'Nhóm - Quảng cáo Google', '403', ['Thuê Chạy Quảng Cáo Google', 'Giá Từ 3 Triệu / Tháng', 'Hỗ Trợ 24/7'], ['Setup chiến dịch trong 48 giờ.', 'Tối ưu từ khoá và trang đích liên tục.'], 'https://example.vn/google-ads', 'AVERAGE', 'APPROVED_LIMITED', met(10000, 420, 3_600_000, 4)]];
function answer(q) {
  const camp = /campaign\.id = (\d+)/.exec(q)?.[1];
  if (/FROM customer LIMIT/.test(q)) return [{ customer: { id: '1234567890', descriptiveName: 'MMS Demo (tài khoản test)', manager: false, testAccount: true, currencyCode: 'VND' } }];
  if (/FROM bidding_strategy/.test(q)) return [{ biddingStrategy: { id: '9001', name: 'Danh mục - CPA chung', type: 'TARGET_CPA', status: 'ENABLED', campaignCount: '0' } }];
  if (/FROM customer_asset/.test(q) && /CALLOUT/.test(q)) return ['Tư vấn miễn phí', 'Báo cáo hằng tuần', 'Không phí cài đặt'].map((t, i) => ({ asset: { id: String(9100 + i), calloutAsset: { calloutText: t } }, customerAsset: { status: 'ENABLED', resourceName: `customers/1234567890/customerAssets/${9100 + i}~CALLOUT` } }));
  if (/FROM conversion_action/.test(q)) return [{ conversionAction: { id: '7001', name: 'Gửi form liên hệ', status: 'ENABLED', category: 'SUBMIT_LEAD_FORM', tagSnippets: [{ type: 'WEBPAGE', pageFormat: 'HTML',
    globalSiteTag: "<!-- Google tag (gtag.js) -->\n<script async src=\"https://www.googletagmanager.com/gtag/js?id=AW-123456789\"></script>\n<script>\n  window.dataLayer = window.dataLayer || [];\n  function gtag(){dataLayer.push(arguments);}\n  gtag('js', new Date());\n  gtag('config', 'AW-123456789');\n</script>",
    eventSnippet: "<!-- Event snippet for Gửi form liên hệ -->\n<script>\n  gtag('event', 'conversion', {'send_to': 'AW-123456789/AbCdEfGhIjK'});\n</script>" }] } }];
  if (/FROM keyword_view/.test(q)) return KWS.map((k) => ({ adGroup: { id: k[0] }, adGroupCriterion: { criterionId: k[2] }, metrics: k[7] }));
  if (/FROM ad_group_criterion/.test(q)) return KWS.map((k) => ({ campaign: { id: '111', name: CAMPS[0].name }, adGroup: { id: k[0], name: k[1] }, adGroupCriterion: { criterionId: k[2], status: 'ENABLED', keyword: { text: k[3], matchType: k[4] }, qualityInfo: { qualityScore: k[5] },
    cpcBidMicros: k[6] ? M(k[6]) : undefined, effectiveCpcBidMicros: M(5000) } }));
  if (/FROM ad_group_ad/.test(q) && /policy_summary|responsive_search_ad/.test(q)) return ADS.map((a) => ({ campaign: { id: '111', name: CAMPS[0].name }, adGroup: { id: a[0], name: a[1] }, adGroupAd: { status: 'ENABLED', adStrength: a[6], policySummary: { approvalStatus: a[7] },
    ad: { id: a[2], type: 'RESPONSIVE_SEARCH_AD', finalUrls: [a[5]], responsiveSearchAd: { headlines: a[3].map((text) => ({ text })), descriptions: a[4].map((text) => ({ text })) } } } }));
  if (/FROM ad_group_ad/.test(q)) return ADS.map((a) => ({ adGroup: { id: a[0] }, adGroupAd: { ad: { id: a[2] } }, metrics: a[8] }));
  if (/FROM ad_group WHERE/.test(q)) return [{ adGroup: { id: '21', name: 'Nhóm - SEO tổng thể', status: 'ENABLED', cpcBidMicros: M(5000) } }, { adGroup: { id: '22', name: 'Nhóm - Quảng cáo Google', status: 'ENABLED', cpcBidMicros: M(5000) } }];
  if (/FROM campaign\b/.test(q)) return CAMPS.filter((c) => !camp || c.id === camp).map(({ m, ...c }) => ({ campaign: c, metrics: m, campaignBudget: { amountMicros: M(500000) } }));
  return [];
}
const sent = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, o = {}) => {
  const u = String(url);
  if (u.startsWith('http://127.0.0.1')) return realFetch(url, o);
  if (u.includes('oauth2.googleapis.com')) return new Response(JSON.stringify({ access_token: 'demo', expires_in: 3600 }), { headers: { 'content-type': 'application/json' } });
  if (new URL(u).hostname.startsWith('googleads.')) { // Google Ads API (giả lập, không gửi ra mạng)
    const body = o.body ? JSON.parse(o.body) : {};
    if (u.endsWith('customers:listAccessibleCustomers')) return new Response(JSON.stringify({ resourceNames: ['customers/1234567890'] }), { headers: { 'content-type': 'application/json' } });
    if (/:search(Stream)?$/.test(u)) return new Response(JSON.stringify([{ results: answer(body.query || '') }]), { headers: { 'content-type': 'application/json' } });
    sent.push({ url: u.split('/').pop(), body });
    return new Response(JSON.stringify({ results: [{ resourceName: 'customers/1234567890/conversionActions/7001' }], mutateOperationResponses: [] }), { headers: { 'content-type': 'application/json' } });
  }
  if (/analyticsadmin|searchconsole|googleapis\.com/.test(u)) return new Response('{}', { headers: { 'content-type': 'application/json' } }); // GA4 / Search Console: chưa kết nối
  return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
};

const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const db = openDb(DB);
const server = createServer(db, { sync: async () => {}, background: false });
// Dữ liệu cho màn hình R.50 (điểm chất lượng + giá ước tính) và yêu cầu chờ duyệt của trợ lý AI (MCP)
{
  const day = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  const qs = db.prepare('INSERT OR REPLACE INTO qs_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)'), be = db.prepare('INSERT OR REPLACE INTO kw_bid_estimates (ad_group_id, criterion_id, first_page, top_page, first_pos, at) VALUES (?,?,?,?,?,?)');
  const QS = [['21', 'Nhóm - SEO tổng thể', '301', 'dịch vụ seo', 'PHRASE', 7, 3, 3, 2, 9000, 520, 5_200_000, 14, 4200, 9800, 21000], ['21', 'Nhóm - SEO tổng thể', '302', 'công ty seo uy tín', 'EXACT', 8, 3, 3, 3, 3000, 210, 2_400_000, 8, 3500, 8200, 17000],
    ['22', 'Nhóm - Quảng cáo Google', '303', 'chạy quảng cáo google', 'PHRASE', 6, 2, 3, 2, 12000, 640, 7_100_000, 16, 5100, 11500, 26000], ['22', 'Nhóm - Quảng cáo Google', '305', 'thuê chạy ads', 'PHRASE', 4, 1, 2, 2, 3000, 210, 1_000_000, 0, 6200, 13800, 30500]];
  for (const k of QS) { qs.run(day, '111', 'Search - Dịch vụ chính', k[0], k[1], k[2], k[3], k[4], k[5], k[6], k[7], k[8], k[9], k[10], k[11], k[12]); be.run(k[0], k[2], k[13], k[14], k[15], day); }
  db.prepare('INSERT INTO mcp_requests (kind, key, ids, params, fix_id, summary, created_at) VALUES (?,?,?,?,?,?,?)')
    .run('apply', 'waste_terms', '[]', '{}', null, 'Trợ lý AI đề nghị: chặn 3 cụm từ tốn tiền, 0 chuyển đổi trên "Search - Dịch vụ chính" (thêm từ khoá phủ định khớp chính xác). Chưa đổi gì trên Google Ads.', Date.now() - 600_000);
}
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const BASE = `http://127.0.0.1:${server.address().port}`;

// 3) Chụp
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, locale: 'vi-VN' });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`));
page.on('response', async (r) => { if (r.url().includes('/api/') && r.status() >= 400) errors.push(`${r.status()} ${r.url()}: ${(await r.text().catch(() => '')).slice(0, 200)}`); });
fs.mkdirSync(OUT, { recursive: true });
const shots = [];
const shot = async (file, what, el) => {
  await page.waitForTimeout(400);
  const target = el ? page.locator(el).first() : page;
  await target.screenshot({ path: path.join(OUT, file), ...(el ? {} : { fullPage: false }) });
  shots.push([file, what]); console.log('✓', file);
};
const go = async (p) => { await page.goto(BASE + p, { waitUntil: 'networkidle' }); };

await go('/login');
await shot('01-dang-nhap.png', 'Login (owner account; client staff accounts with roles)');
await page.fill('#u', 'admin');
await page.fill('#p', 'demo-rmf-2026');
await Promise.all([page.waitForURL((u) => !u.pathname.startsWith('/login')), page.click('#btn')]);
await page.waitForLoadState('networkidle');

await go('/start#sec-ads');
await shot('02-ket-noi-google-ads.png', 'OAuth connection to Google Ads (Start page)');

await go('/campaigns');
await shot('03-r10-tong-tai-khoan.png', 'R.10 account totals + R.20 campaign table', 'main');
await page.click('#rows tr[data-id="111"]');
await page.waitForSelector('#mgOpen');
await page.click('#mgOpen');
await page.waitForSelector('#mgName');
await page.click('#mg details summary');
{ const b = await page.locator('#mg').boundingBox(); const k = await page.locator('#mg h3').nth(1).boundingBox();
  await page.screenshot({ path: path.join(OUT, '04-m10-m110-cai-dat-chien-dich.png'), clip: { x: b.x, y: b.y, width: b.width, height: k.y - b.y - 4 } });
  shots.push(['04-m10-m110-cai-dat-chien-dich.png', 'M.10 edit name / dates · M.110 remove (typed confirmation)']); console.log('✓ 04'); }
await shot('05-m140-r40-tu-khoa-mau-quang-cao.png', 'M.140 keyword bids / remove · R.40 ad table', '#mg');
await page.click('[data-adedit="0"]');
await page.waitForSelector('#aeH');
await shot('06-m130-sua-mau-quang-cao.png', 'M.130 edit responsive search ad', '#adEdit');
await page.evaluate(() => { const d = [...document.querySelectorAll('#mg details')].pop(); if (d) d.open = true; });
await page.fill('#agName', 'Nhóm - Thiết kế website');
await page.fill('#agKw', '[thiết kế website]\n"thiết kế web trọn gói"\nlàm website bán hàng');
await shot('07-c190-them-nhom-quang-cao.png', 'C.190 add ad group to an existing campaign', '#mg details:last-of-type');

await page.waitForSelector('#bidBody table');
await shot('08-r130-chien-luoc-gia-thau.png', 'R.130 bidding strategy report', '#bidRep');
await page.click('[data-bidedit="0"]');
await shot('09-m96-98-sua-gia-thau.png', 'M.96/97/98 change bidding strategy / target CPA / target ROAS', '#bidRep');

await page.waitForSelector('#acBody h3');
await page.click('[data-cvsnip="0"]');
await shot('10-c75-c65-tai-khoan.png', 'C.75 account-level callouts · C.65 webpage conversion + tag snippet', '#acct');

await go('/setup');
await page.click('#newCamp');
await page.click('#tmtcBtn');
await page.waitForSelector('#bBid');
await page.selectOption('#bBid', 'tcpa');
await page.fill('#bTgt', '350000').catch(() => {});
await page.selectOption('#bLang', 'vi+en');
await page.evaluate(() => { document.querySelectorAll('#toast, .toast').forEach((t) => { t.style.display = 'none'; }); document.querySelector('#build').scrollIntoView(); window.scrollBy(0, -16); });
await page.waitForTimeout(300);
{ const b = await page.locator('#build').boundingBox();
  await page.screenshot({ path: path.join(OUT, '11-c10-dung-chien-dich.png'), clip: { x: b.x - 8, y: Math.max(0, b.y - 8), width: b.width + 16, height: Math.min(b.height + 16, 900 - Math.max(0, b.y - 8)) } });
  shots.push(['11-c10-dung-chien-dich.png', 'C.10 / C.30 / C.96-98 create Search campaign: bidding strategy + target and language chosen at creation (always created PAUSED)']); console.log('✓ 11'); }

await go('/adsplus');
await page.waitForSelector('text=thuê chạy ads');
await shot('12-r50-goi-y-google.png', 'R.50 keyword quality + first-page / top-of-page / first-position bids · Google Ads Recommendations label', 'main');

await go('/optimize#quy-tac');
await page.waitForSelector('#ai-requests:not([hidden])');
await shot('13-duyet-yeu-cau-tro-ly-ai.png', 'AI-assistant (MCP) requests wait for human approval before any Google Ads change', '#ai-requests');

await go('/connect');
await page.click('#kOn');
await page.locator('.ui-dlg button[data-v="1"]').click({ timeout: 2000 }).catch(() => {});
await page.waitForSelector('#mcpOn:not([hidden])');
await shot('14-mcp-che-do-tuan-thu.png', 'MCP compliance mode: AI assistant can only request, humans approve (direct write off by default)', '.card:has(#wDirect)');

await browser.close();
server.close();
fs.writeFileSync(path.join(OUT, 'README.md'), `# Ảnh chụp màn hình RMF (S5)\n\nTạo bằng \`node scripts/rmf-screens.mjs\` trên dữ liệu demo, Google Ads giả lập (không có dữ liệu khách thật).\n\n| Ảnh | Chức năng |\n|---|---|\n${shots.map(([f, w]) => `| [${f}](${f}) | ${w} |`).join('\n')}\n`);
if (errors.length) { console.error('Lỗi JavaScript trên trang:\n' + errors.join('\n')); process.exitCode = 1; }
console.log(`${shots.length} ảnh → ${OUT}; lệnh ghi giả lập: ${sent.map((x) => x.url).join(', ') || 0}`);
fs.rmSync(TMP, { recursive: true, force: true });
