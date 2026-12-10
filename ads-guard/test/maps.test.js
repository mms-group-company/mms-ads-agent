// 📍 Theo dõi chuyển đổi quảng cáo Google Maps: hành động tại địa phương, khách vào web từ Maps, bấm "Chỉ đường"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { makeMaps, localKind } = await import('../src/maps.js');
const { saveAdsConvDaily, saveConvActions, saveLocationLink } = await import('../src/sync.js');
const { makeCollector } = await import('../src/collector.js');
const { valueFor, DEFAULT_VALUES } = await import('../src/values.js');
const { channelOf } = await import('../src/leads.js');

const DAY = 86400_000;
const vn = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const mkSettings = (db) => ({ get: (k) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value });
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1';

test('Phân loại hành động tại địa phương (tiếng Anh / tiếng Việt / theo loại), bỏ qua chuyển đổi website', () => {
  assert.equal(localKind({ name: 'Local actions - Directions' }), 'directions');
  assert.equal(localKind({ name: 'Hành động tại địa phương - Chỉ đường' }), 'directions');
  assert.equal(localKind({ name: 'x', category: 'GET_DIRECTIONS' }), 'directions');
  assert.equal(localKind({ name: 'Store visits', type: 'STORE_VISITS' }), 'store');
  assert.equal(localKind({ name: 'Local actions - Website visits' }), 'website');
  assert.equal(localKind({ name: 'Local actions - Menu views' }), 'menu');
  assert.equal(localKind({ name: 'Local actions - Other engagements' }), 'other');
  assert.equal(localKind({ name: 'Smart campaign map clicks to call', type: 'SMART_CAMPAIGN_MAP_CLICKS_TO_CALL' }), 'call');
  assert.equal(localKind({ name: 'Ads Guard - Chuyển đổi website', type: 'UPLOAD_CLICKS', category: 'SUBMIT_LEAD_FORM' }), null);
  assert.equal(localKind({ name: 'Gửi form', type: 'WEBPAGE', category: 'SUBMIT_LEAD_FORM' }), null);
});

test('Báo cáo Maps: gom theo loại + chiến dịch, chi phí / hành động, khách vào web từ Maps, bấm chỉ đường, kiểm tra cài đặt', () => {
  const db = openDb(':memory:'), now = Date.now(), d = vn(now - 2 * DAY);
  saveConvActions(db, [
    { id: '1', name: 'Local actions - Directions', status: 'ENABLED', type: 'GOOGLE_HOSTED', category: 'GET_DIRECTIONS', primary: 0 },
    { id: '2', name: 'Local actions - Website visits', status: 'ENABLED', type: 'GOOGLE_HOSTED', category: 'PAGE_VIEW', primary: 0 },
    { id: '3', name: 'Ads Guard - Chuyển đổi website', status: 'ENABLED', type: 'UPLOAD_CLICKS', category: 'SUBMIT_LEAD_FORM', primary: 1 },
  ]);
  saveAdsConvDaily(db, [
    { date: d, campaign_id: '11', campaign_name: 'PMax Hà Nội', action_id: 'customers/1/conversionActions/1', action_name: 'Local actions - Directions', category: 'GET_DIRECTIONS', conversions: 0, all_conv: 12 },
    { date: d, campaign_id: '11', campaign_name: 'PMax Hà Nội', action_id: '2', action_name: 'Local actions - Website visits', category: 'PAGE_VIEW', conversions: 0, all_conv: 8 },
    { date: d, campaign_id: '11', campaign_name: 'PMax Hà Nội', action_id: '3', action_name: 'Ads Guard - Chuyển đổi website', category: 'SUBMIT_LEAD_FORM', conversions: 5, all_conv: 5 },
    { date: d, campaign_id: '22', campaign_name: 'Tìm kiếm', action_id: '1', action_name: 'Local actions - Directions', category: 'GET_DIRECTIONS', conversions: 0, all_conv: 3 },
  ]);
  db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, clicks, cost, conversions) VALUES (?, '11', 'PMax Hà Nội', 100, 2000000, 5)").run(d);
  saveLocationLink(db, { linked: false, sets: 0 });
  // website: 2 lượt từ Maps (app Maps + link GBP có utm), 1 lượt Google thường
  const c = makeCollector(db);
  c.handle({ v: 2, type: 'pv', sid: 'm1', vid: 'a', url: 'https://a.vn/', referrer: 'android-app://com.google.android.apps.maps' }, { ip: '1.1.1.1', userAgent: UA }, now - DAY);
  c.handle({ v: 2, type: 'pv', sid: 'm2', vid: 'b', url: 'https://a.vn/?utm_source=google&utm_medium=maps&utm_campaign=gbp', utm: { utm_source: 'google', utm_medium: 'maps', utm_campaign: 'gbp' } }, { ip: '1.1.1.2', userAgent: UA }, now - DAY);
  c.handle({ v: 2, type: 'pv', sid: 'g1', vid: 'c', url: 'https://a.vn/', referrer: 'https://www.google.com/' }, { ip: '1.1.1.3', userAgent: UA }, now - DAY);
  c.handle({ v: 2, type: 'conv', sid: 'g1', name: 'directions_click', eid: 'D1', meta: { map: 'maps.app.goo.gl' } }, { ip: '1.1.1.3', userAgent: UA }, now - DAY + 5000);
  const M = makeMaps(db, mkSettings(db)).report(30, now);
  assert.equal(M.total, 23); assert.equal(M.kinds.directions, 15); assert.equal(M.kinds.website, 8);
  const p = M.campaigns.find((x) => x.campaign_id === '11');
  assert.equal(p.total, 20); assert.equal(p.perAction, 100000, 'chi phí / hành động = 2.000.000 ÷ 20');
  assert.equal(M.campaigns[0].campaign_id, '11');
  assert.equal(M.actions.find((a) => a.id === '1').all_conv, 15); assert.equal(M.actions.find((a) => a.id === '1').primary, false);
  assert.ok(!M.actions.some((a) => a.id === '3'), 'chuyển đổi website không tính là hành động trên Maps');
  assert.equal(M.website.sessions, 2); assert.equal(M.website.directionsClicks, 1);
  const ck = (k) => M.checks.find((x) => x.key === k);
  assert.equal(ck('location').status, 'bad'); assert.match(ck('location').detail, /KHÔNG hiện trên Google Maps/);
  assert.equal(ck('local_actions').status, 'ok'); assert.equal(ck('directions_goal').status, 'info'); assert.equal(ck('website_dir').status, 'ok');
  assert.match(M.utm, /utm_medium=maps/);
  saveLocationLink(db, { linked: true, sets: 1 });
  assert.equal(makeMaps(db, mkSettings(db)).report(30, now).checks.find((x) => x.key === 'location').status, 'ok');
});

test('Bấm chỉ đường: mã theo dõi nhận link bản đồ, có giá trị riêng khi đẩy về Google Ads; khách từ app Maps hiện nguồn "Google Maps"', () => {
  const t = fs.readFileSync(new URL('../public/t.js', import.meta.url), 'utf8');
  const re = new RegExp(t.match(/var MAPS = \/(.+)\/i;/)[1], 'i');
  for (const h of ['https://maps.app.goo.gl/abc', 'https://www.google.com/maps/dir/?api=1&destination=1,2', 'https://maps.google.com/?q=a', 'https://goo.gl/maps/x', 'geo:21.0,105.8', 'https://maps.apple.com/?q=a', 'https://waze.com/ul?ll=1,2', 'https://g.page/nhakhoa'])
    assert.ok(re.test(h), h);
  for (const h of ['https://www.google.com/search?q=maps', 'tel:0901', 'https://zalo.me/0901', 'https://a.vn/maps-and-guides']) assert.ok(!re.test(h), h);
  const db = openDb(':memory:');
  assert.equal(valueFor(db, { id: 1, name: 'directions_click', value: 0 }, { ...DEFAULT_VALUES, mode: 'quality' }).value, DEFAULT_VALUES.directions);
  assert.equal(channelOf({ referrer: 'android-app://com.google.android.apps.maps' }), 'Google Maps');
  assert.equal(channelOf({ referrer: 'https://www.google.com/', gclid: 'G' }), 'Google Ads');
});
