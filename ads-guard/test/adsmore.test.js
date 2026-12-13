// Google Ads bổ sung: tệp đối tượng, trang đích theo Google, quảng cáo × tự nhiên, Display / YouTube, Lead Form → Khách hàng.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { syncMore, moreDue, importLeadForms, makeAdsMore } = await import('../src/adsmore.js');
const { makeLeads } = await import('../src/leads.js');
const { createServer } = await import('../src/server.js');
const { uiRun } = await import('./ui.js');

const m = (cost, conv, imp = 1000, clicks = 50) => ({ impressions: imp, clicks, cost, conversions: conv, conv_value: 0 });
function fakeG({ poFail = false } = {}) {
  return {
    fetchAudiencePerf: async () => [
      { level: 'campaign', campaign_id: '1', campaign: 'Search A', ad_group: '', id: '11', name: 'Khách đã vào web', type: 'USER_LIST', bid_modifier: 1.2, ...m(2_000_000, 20) },
      { level: 'ad_group', campaign_id: '1', campaign: 'Search A', ad_group: 'Nhóm 1', id: '12', name: 'Đang tìm mua: Nội thất', type: 'USER_INTEREST', bid_modifier: null, ...m(3_000_000, 0) },
      { level: 'ad_group', campaign_id: '1', campaign: 'Search A', ad_group: 'Nhóm 1', id: '13', name: 'Tệp nhỏ', type: 'USER_LIST', bid_modifier: null, ...m(100_000, 0) },
      { level: 'campaign', campaign_id: '1', campaign: 'Search A', ad_group: '', id: '14', name: 'Tệp vừa', type: 'CUSTOM_AUDIENCE', bid_modifier: null, ...m(5_000_000, 20) },
    ],
    fetchAdsLandingPages: async () => [
      { url: 'https://mms.vn/dich-vu', ...m(6_000_000, 30, 5000, 400), speed: 2, mobile_friendly: 0.8 },
      { url: 'https://mms.vn/bang-gia', ...m(2_000_000, 0, 2000, 100), speed: 8, mobile_friendly: 1 },
    ],
    fetchPaidOrganic: async () => { if (poFail) throw new Error('Chưa liên kết Search Console'); return [
      { term: 'mms digital', ad_impressions: 500, ad_clicks: 40, organic_impressions: 900, organic_clicks: 120, queries: 1000, combined_clicks: 160 },
      { term: 'dịch vụ seo', ad_impressions: 800, ad_clicks: 60, organic_impressions: 0, organic_clicks: 0, queries: 800, combined_clicks: 60 }]; },
    fetchDisplayTargets: async () => ({ keywords: [{ campaign: 'Display', name: 'nội thất', ...m(500_000, 0) }], topics: [{ campaign: 'Display', name: 'Nhà & Vườn › Nội thất', ...m(300_000, 2) }],
      videos: [{ campaign: 'Video', id: 'abc', name: 'Giới thiệu MMS', duration_s: 30, ...m(400_000, 1, 5000, 20), views: 2000, view_rate: 0.4, p25: 0.5, p50: 0.2, p75: 0.1, p100: 0.05 }], errors: [] }),
    fetchLeadForms: async () => [{ id: 'lf1', campaign_id: '1', gclid: 'G-1', submitted: '2026-12-12 10:15:00+07:00',
      fields: [{ type: 'FULL_NAME', value: 'Nguyễn Văn A' }, { type: 'PHONE_NUMBER', value: '+84 912 345 678' }, { type: 'EMAIL', value: 'a@example.com' }, { type: 'CITY', value: 'HCM' }],
      custom: [{ question: 'Ngân sách?', value: '50 triệu' }] }],
  };
}

test('syncMore lưu ảnh chụp + Lead Form; 1 phần lỗi không chặn phần khác; 6 giờ / lần; Lead Form vào Khách hàng 1 lần và xoá dữ liệu tạm', async () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, status, impressions, clicks, cost, conversions, conv_value, invalid_clicks, budget) VALUES ('2026-12-12', '1', 'Search A', 'SEARCH', 'ENABLED', 1, 1, 1, 0, 0, 0, 0)").run();
  assert.equal(moreDue(db), true);
  const msg = await syncMore(db, fakeG({ poFail: true }), '2026-11-13', '2026-12-12');
  assert.match(msg, /tệp đối tượng: 4/); assert.match(msg, /Lead Form: 1/); assert.match(msg, /LỖI quảng cáo × tự nhiên: Chưa liên kết/);
  assert.equal(moreDue(db), false); assert.equal(moreDue(db, Date.now() + 6 * 3600_000 + 1), true);
  await syncMore(db, fakeG({ poFail: true }), '2026-11-13', '2026-12-12');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ads_leadforms').get().n, 1, 'không nhân đôi bài gửi');
  const leads = makeLeads(db);
  assert.equal(importLeadForms(db, leads), 1);
  assert.equal(importLeadForms(db, leads), 0, 'đã chuyển rồi thì thôi');
  const L = db.prepare('SELECT * FROM leads').get();
  assert.equal(L.name, 'Nguyễn Văn A'); assert.equal(L.phone, '0912345678'); assert.equal(L.email, 'a@example.com'); assert.equal(L.gclid, 'G-1');
  assert.equal(L.utm_campaign, 'Search A'); assert.match(L.form, /Google Ads/); assert.match(L.message, /CITY: HCM/); assert.match(L.message, /Ngân sách\?: 50 triệu/);
  assert.equal(new Date(L.created_at).toISOString(), '2026-12-12T03:15:00.000Z');
  assert.equal(db.prepare('SELECT data FROM ads_leadforms').get().data, '', 'xoá tên / SĐT khỏi bảng tạm');
  assert.deepEqual(makeAdsMore(db).leadForms().imported, 1);
  // Chưa liên kết Search Console → hướng dẫn liên kết
  assert.match(makeAdsMore(db).paidOrganic().notes[0].text, /liên kết Search Console/);
  await assert.rejects(syncMore(openDb(':memory:'), { fetchAudiencePerf: async () => { throw new Error('x'); } }, 'a', 'b'));
});

test('báo cáo: tệp kém / tốt, trang chậm / không ra chuyển đổi, từ khóa trả tiền dù đã lên top tự nhiên, video ít người xem hết', async () => {
  const db = openDb(':memory:');
  await syncMore(db, fakeG(), '2026-11-13', '2026-12-12');
  const M = makeAdsMore(db);
  const A = M.audiences();
  assert.equal(A.rows.find((x) => x.name === 'Đang tìm mua: Nội thất').flag, 'bad');
  assert.equal(A.rows.find((x) => x.name === 'Khách đã vào web').flag, 'good');
  assert.equal(A.rows.find((x) => x.name === 'Tệp nhỏ').flag, undefined, 'tệp tiêu < 5% không chấm');
  assert.ok(A.notes.some((n) => n.level === 'warn' && /Đang tìm mua/.test(n.text))); assert.ok(A.notes.some((n) => n.level === 'ok'));
  const L = M.landing();
  assert.ok(L.notes.some((n) => /tốc độ di động ≤ 3\/10/.test(n.text) && /\/dich-vu/.test(n.text)));
  assert.ok(L.notes.some((n) => /thân thiện di động/.test(n.text)));
  assert.ok(L.notes.some((n) => n.level === 'bad' && /\/bang-gia/.test(n.text)));
  const P = M.paidOrganic();
  assert.ok(P.notes.some((n) => /vẫn trả tiền quảng cáo: mms digital/.test(n.text)));
  assert.ok(P.notes.some((n) => /không xuất hiện tự nhiên: dịch vụ seo/.test(n.text)));
  const D = M.display();
  assert.equal(D.videos[0].cpv, 200);
  assert.ok(D.notes.some((n) => /Từ khóa hiển thị: nội thất/.test(n.text))); assert.ok(D.notes.some((n) => /xem đến hết/.test(n.text)));
  const E = makeAdsMore(openDb(':memory:'));
  assert.equal(E.audiences(), null); assert.equal(E.landing(), null); assert.equal(E.paidOrganic(), null); assert.equal(E.display(), null); assert.equal(E.leadForms(), null);
});

let server, base, cookie, db;
before(async () => {
  db = openDb(':memory:');
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => server.close());

test('[route + UI] Số liệu chi tiết: Đối tượng (tệp), Trang đích (Google), Từ khóa (QC × tự nhiên), Hiển thị & Video', async (t) => {
  await syncMore(db, fakeG(), '2026-11-13', '2026-12-12');
  const j = await (await fetch(base + '/api/ads/more', { headers: { cookie } })).json();
  assert.equal(j.audiences.rows.length, 4); assert.equal(j.display.videos.length, 1); assert.equal(j.leadForms.total, 1);
  await uiRun(t, async (newPage) => {
    const p = await newPage({ viewport: { width: 1280, height: 900 } });
    await p.context().addCookies([{ name: cookie.split('=')[0], value: cookie.split('=').slice(1).join('='), url: base }]);
    const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(base + '/analytics#doi-tuong'); await p.waitForSelector('#body h3');
    assert.match(await p.textContent('#body'), /Tệp đối tượng/); assert.match(await p.textContent('#body'), /Đang tìm mua: Nội thất/);
    await p.click('#tabs [data-t="trang-dich"]'); await p.waitForSelector('#body h3');
    assert.match(await p.textContent('#body'), /Tốc độ di động/); assert.match(await p.textContent('#body'), /2\/10/);
    await p.click('#tabs [data-t="tu-khoa"]'); await p.waitForSelector('#body h3');
    assert.match(await p.textContent('#body'), /Quảng cáo × tìm kiếm tự nhiên/); assert.match(await p.textContent('#body'), /mms digital/);
    await p.click('#tabs [data-t="hien-thi"]'); await p.waitForSelector('#body h3');
    assert.match(await p.textContent('#body'), /Giới thiệu MMS/); assert.match(await p.textContent('#body'), /Nhà & Vườn › Nội thất/);
    assert.deepEqual(errs, []);
  });
});
