// Hết hạn mức Google Ads API (429 RESOURCE_EXHAUSTED "Retry in N seconds"): ngắt mọi lệnh tới giờ Google cho phép,
// không thử lại vô ích, báo rõ giờ mở lại; GA4 / Search Console không bị ảnh hưởng; đếm số lệnh mỗi ngày.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { config } = await import('../src/config.js');
const g = await import('../src/google.js');

const calls = [];
function mock(fn) {
  globalThis.fetch = async (url, opts = {}) => {
    if (String(url).includes('oauth2.googleapis.com/token')) return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }));
    calls.push({ url: String(url), body: opts.body });
    const [status, j] = fn(String(url));
    return new Response(JSON.stringify(j), { status, headers: { 'content-type': 'application/json' } });
  };
}
beforeEach(() => {
  calls.length = 0; g._setRetryDelays([0, 0]); g.resetTokenCache(); g._resetAdsQuota();
  Object.assign(config.google, { clientId: 'c', clientSecret: 's', refreshToken: 'r' });
  Object.assign(config.ads, { customerId: '1234567890', loginCustomerId: '9999999999', developerToken: 'd', apiVersion: 'v21' });
});
// Đúng dạng Google trả (lỗi anh Thịnh gặp 14/12): message + GoogleAdsFailure quotaError + retryDelay
const QUOTA = { error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Too many requests. Retry in 2703 seconds.',
  details: [{ '@type': 'type.googleapis.com/google.ads.googleads.v21.errors.GoogleAdsFailure',
    errors: [{ errorCode: { quotaError: 'RESOURCE_EXHAUSTED' }, message: 'Too many requests. Retry in 2703 seconds.', details: { quotaErrorDetails: { rateScope: 'DEVELOPER', rateName: 'Number of operations for basic access', retryDelay: '2703s' } } }] }] } };

test('quotaRetrySeconds đọc được số giây chờ từ lời báo / retryDelay', () => {
  assert.equal(g.quotaRetrySeconds('Too many requests. Retry in 2703 seconds.'), 2703);
  assert.equal(g.quotaRetrySeconds('{"retryDelay":"120s"}'), 120);
  assert.equal(g.quotaRetrySeconds('nothing'), null);
});

test('429 chờ 2703 giây → không thử lại, ngắt mọi lệnh Google Ads tới giờ mở lại, báo giờ VN', async () => {
  mock(() => [429, QUOTA]);
  const t0 = Date.now();
  await assert.rejects(g.adsQuery('SELECT campaign.id FROM campaign'), (e) => e.code === 'ADS_QUOTA' && /hết hạn mức/.test(e.message) && /giờ VN/.test(e.message));
  assert.equal(calls.length, 1, 'không thử lại khi Google bảo chờ 45 phút');
  const st = g.adsQuotaStatus();
  assert.equal(st.blocked, true);
  assert.ok(st.until >= t0 + 2703_000 - 1000 && st.until <= Date.now() + 2703_000 + 1000);
  assert.match(st.untilVn, /^\d\d:\d\d$/);
  // các lệnh sau (đọc và ghi) không gọi Google nữa
  await assert.rejects(g.adsQuery('SELECT ad_group.id FROM ad_group'), (e) => e.code === 'ADS_QUOTA');
  config.ads.conversionAction = 'customers/1234567890/conversionActions/555';
  await assert.rejects(g.uploadClickConversions([{ id: 1, gclid: 'G', created_at: Date.now(), value: 0 }]), (e) => e.code === 'ADS_QUOTA');
  assert.equal(calls.length, 1, 'không lệnh nào tới Google trong lúc bị ngắt');
  assert.equal(g.adsQuotaStatus().blockedCalls, 2);
});

test('Hết giờ chờ → tự gọi lại bình thường', async () => {
  mock(() => [429, { error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Too many requests. Retry in 31 seconds.' } }]);
  await assert.rejects(g.adsQuery('SELECT campaign.id FROM campaign'), (e) => e.code === 'ADS_QUOTA');
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + 32_000;
    mock(() => [200, [{ results: [{ x: 1 }] }]]);
    assert.deepEqual(await g.adsQuery('SELECT campaign.id FROM campaign'), [{ x: 1 }]);
    assert.equal(g.adsQuotaStatus().blocked, false);
  } finally { Date.now = realNow; }
});

test('429 chờ ngắn (vài giây) vẫn thử lại như cũ, không ngắt', async () => {
  let n = 0;
  mock(() => (n++ === 0 ? [429, { error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Too many requests. Retry in 5 seconds.' } }] : [200, [{ results: [] }]]));
  assert.deepEqual(await g.adsQuery('SELECT campaign.id FROM campaign'), []);
  assert.equal(calls.length, 2);
  assert.equal(g.adsQuotaStatus().blocked, false);
});

test('Hết hạn mức theo ngày không kèm số giây → ngắt 60 phút rồi thăm dò (hạn mức Google là cửa sổ trượt 24 giờ, KHÔNG reset 0h PT)', async () => {
  mock(() => [400, { error: { code: 400, status: 'RESOURCE_EXHAUSTED', message: 'Daily quota exhausted' } }]);
  await assert.rejects(g.adsQuery('SELECT campaign.id FROM campaign'), (e) => e.code === 'ADS_QUOTA');
  const st = g.adsQuotaStatus();
  assert.equal(st.kind, 'daily_quota');
  assert.equal(st.until - st.since, 60 * 60_000, 'ADS_QUOTA_DAILY_NO_HINT_MIN = 60');
  // Hàm 0h PT vẫn giữ cho thống kê theo ngày
  // 14/12 (giờ mùa đông PST) → 08:00 UTC = 15:00 VN; tháng 7 (PDT) → 07:00 UTC = 14:00 VN
  assert.equal(new Date(g.nextPtMidnight(Date.parse('2026-12-14T07:15:24Z'))).toISOString(), '2026-12-14T08:00:00.000Z');
  assert.equal(new Date(g.nextPtMidnight(Date.parse('2026-07-14T10:00:00Z'))).toISOString(), '2026-07-15T07:00:00.000Z');
});

test('Ngắt Google Ads không chặn GA4 / Search Console', async () => {
  mock((u) => (u.includes('googleads') ? [429, QUOTA] : [200, { rows: [] }]));
  await assert.rejects(g.adsQuery('SELECT campaign.id FROM campaign'));
  calls.length = 0;
  config.ga4 = { ...(config.ga4 || {}), propertyId: '123' };
  await g.fetchGa4Daily('2026-12-01', '2026-12-02').catch(() => {});
  assert.ok(calls.some((c) => !c.url.includes('googleads')), 'GA4 vẫn được gọi');
});

test('Đếm số lệnh Google Ads mỗi ngày theo loại dữ liệu', async () => {
  mock(() => [200, [{ results: [] }]]);
  await g.adsQuery('SELECT campaign.id FROM campaign');
  await g.adsQuery('SELECT campaign.id FROM campaign');
  await g.adsQuery('SELECT click_view.gclid FROM click_view');
  const st = g.adsQuotaStatus();
  assert.equal(st.calls, 3);
  assert.deepEqual(st.top, [{ kind: 'campaign', n: 2 }, { kind: 'click_view', n: 1 }]);
});
