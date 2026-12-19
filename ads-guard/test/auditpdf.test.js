// Báo cáo audit tổng thể in / lưu PDF (thương hiệu agency): website 5 trụ, việc nên sửa, Google Ads 30 ngày + nhận xét, SEO theo tuần
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { collectAudit, renderAuditReport } = await import('../src/auditpdf.js');
const { saveGoals } = await import('../src/deepads.js');

const DAY = 86400_000, NOW = Date.parse('2026-12-14T03:00:00Z');
const vn = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);

function seed(db) {
  const ad = db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, status, impressions, clicks, cost, conversions, conv_value, invalid_clicks, budget) VALUES (?,?,?,?,'ENABLED',?,?,?,?,0,?,?)");
  for (let i = 1; i <= 60; i++) {
    const d = vn(NOW - i * DAY), recent = i <= 30;
    ad.run(d, '1', 'Curoa <VN>', 'SEARCH', 1000, 100, recent ? 1_000_000 : 800_000, recent ? 10 : 10, 5, 1_000_000);
    ad.run(d, '2', 'Bangtai', 'SEARCH', 500, 30, 300_000, 1, 1, 300_000);
  }
  const g = db.prepare('INSERT INTO gsc_query_daily VALUES (?,?,?,?,?)');
  for (let i = 1; i <= 60; i++) { const d = vn(NOW - i * DAY); g.run(d, 'dây curoa', 1, 40, i <= 30 ? 6 : 12); }
  saveGoals(db, { account: [{ category: 'PAGE_VIEW', origin: 'WEBSITE', biddable: true }], campaigns: [] });
}

test('collectAudit + renderAuditReport: đủ phần, thoát HTML, so 30 ngày trước, thương hiệu', () => {
  const db = openDb(':memory:'); seed(db);
  const site = { read: () => ({ url: 'https://tkc.vn', score: 62, checked: 2, total: 5,
    pillars: [{ key: 'measure', label: 'Đo lường', score: 85, facts: ['Có thẻ Google'], issues: [] }, { key: 'speed', label: 'Tốc độ điện thoại', score: 40, facts: [], issues: [] },
      { key: 'landing', label: 'Trang đích', score: null, facts: [], issues: [] }],
    todo: [{ level: 'critical', pillar: 'Tốc độ điện thoại', title: 'Trang tải chậm <3s>', detail: 'LCP 6s', fix: 'Nén ảnh' }] }) };
  const A = collectAudit({ db, siteAudit: site, now: NOW });
  assert.equal(A.ads.cur.cost, 30 * 1_300_000); assert.equal(A.ads.prev.cost, 30 * 1_100_000);
  assert.equal(A.ads.camps[0].name, 'Curoa <VN>');
  assert.ok(A.ads.notes.some((n) => n.area === 'Mục tiêu đặt giá thầu' && /Xem trang/.test(n.text)));
  assert.equal(A.seo.totals.top10, 1); assert.equal(A.seo.prev.top10, 0);
  const html = renderAuditReport(A, { name: 'TKC & Co', brand: { name: 'MMS GROUP', color: '#c8102e', phone: '0909' }, autoPrint: true });
  for (const re of [/BÁO CÁO AUDIT MARKETING SỐ/, /TKC &amp; Co/, /MMS GROUP/, /#c8102e/, /1\. Sức khỏe website/, /62<\/span>\/100/, /chưa kiểm tra/, /2\. Nên sửa trước \(1\)/,
    /Trang tải chậm &lt;3s&gt;/, /3\. Google Ads 30 ngày/, /Curoa &lt;VN&gt;/, /39\.000\.000 ₫/, /▲ 18%/, /4\. SEO &amp; Search Console|4\. SEO & Search Console/, /Sắp lên top/, /dây curoa/, /@page\{size:A4/, /print\(\)/])
    assert.match(html, re);
  assert.doesNotMatch(html, /<VN>|<3s>/);
});

test('chưa có số liệu → báo cáo vẫn mở, ghi chú từng phần', () => {
  const db = openDb(':memory:');
  const html = renderAuditReport(collectAudit({ db, now: NOW }), { name: 'Mới', brand: {} });
  assert.match(html, /Chưa chấm/); assert.match(html, /Chưa có số liệu Google Ads/); assert.match(html, /Chưa kết nối Search Console/);
  assert.match(html, /class="org">Ads Guard</, "G6.2: chưa đặt tên agency → tên sản phẩm trung tính, không hiện MMS");
  assert.doesNotMatch(html, /setTimeout\(\(\)=>print/);
});

test('route /web-audit/report: cần đăng nhập, trả HTML báo cáo', async () => {
  const { createServer } = await import('../src/server.js');
  const server = createServer(openDb(':memory:'), { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const anon = await fetch(base + '/web-audit/report', { redirect: 'manual' });
    assert.equal(anon.status, 302, 'chưa đăng nhập → chuyển tới trang đăng nhập'); assert.match(anon.headers.get('location'), /^\/login\?next=/);
    const cookie = (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) })).headers.get('set-cookie').split(';')[0];
    const r = await fetch(base + '/web-audit/report?print=1', { headers: { cookie } });
    assert.equal(r.status, 200); const t = await r.text();
    assert.match(t, /BÁO CÁO AUDIT MARKETING SỐ/); assert.match(t, /setTimeout\(\(\)=>print/);
    assert.match(await (await fetch(base + '/web-audit', { headers: { cookie } })).text(), /web-audit\/report\?print=1/);
  } finally { server.close(); }
});
