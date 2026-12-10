// 🧩 Hướng dẫn & kiểm tra theo dạng chiến dịch (Search, PMax, Display, Video, Demand Gen, Shopping, Smart)
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { makeCampaignTypes, GUIDES, TYPES, typeOf } = await import('../src/campaigntypes.js');
const { saveAdsConvDaily, saveConvActions } = await import('../src/sync.js');

const DAY = 86400_000;
const vn = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const mkSettings = (db) => ({ get: (k) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value });

test('Đủ hướng dẫn cho mọi dạng; mã kênh cũ được quy về dạng mới', () => {
  for (const t of TYPES) {
    const g = GUIDES[t];
    assert.ok(g.name && g.when && g.not && g.budget && g.steps.length >= 3 && g.conv.primary.length && g.traps.length, t);
  }
  assert.equal(typeOf('DISCOVERY'), 'DEMAND_GEN');
  assert.equal(typeOf('LOCAL'), 'SMART');
  assert.equal(typeOf('performance_max'), 'PERFORMANCE_MAX');
  assert.equal(typeOf('UNKNOWN'), null);
  assert.ok(GUIDES.SHOPPING.steps.some((s) => /Merchant Center/.test(s)));
});

test('Báo cáo: gom số liệu theo dạng, khách thật qua gclid, phát hiện chuyển đổi "nhẹ", ứng dụng, Shopping thiếu giá trị, Smart chưa liên kết Maps', () => {
  const db = openDb(':memory:'), now = Date.now(), d = vn(now - 2 * DAY);
  const ins = db.prepare('INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, impressions, clicks, cost, conversions, conv_value, invalid_clicks) VALUES (?,?,?,?,?,?,?,?,?,?)');
  ins.run(d, '1', 'Search Niềng răng', 'SEARCH', 1000, 100, 3_000_000, 10, 0, 2);
  ins.run(d, '2', 'PMax Hà Nội', 'PERFORMANCE_MAX', 5000, 200, 4_000_000, 40, 0, 0);
  ins.run(d, '3', 'Hiển thị TTL', 'DISPLAY', 9000, 300, 1_000_000, 0, 0, 0);
  ins.run(d, '4', 'Shop giày', 'SHOPPING', 2000, 80, 2_000_000, 6, 0, 0);
  ins.run(d, '5', 'Smart cửa hàng', 'SMART', 800, 30, 500_000, 3, 0, 0);
  // Khách thật: 8 từ Search, 1 từ PMax
  const g = db.prepare('INSERT INTO gclid_map (gclid, date, campaign_id, campaign_name) VALUES (?,?,?,?)');
  const l = db.prepare("INSERT INTO leads (name, phone, gclid, created_at, quality) VALUES (?,?,?,?, 'ok')");
  for (let i = 0; i < 9; i++) { const cid = i < 8 ? '1' : '2'; g.run('G' + i, d, cid, 'x'); l.run('Khách ' + i, '09000000' + i, 'G' + i, now - DAY); }
  // PMax: 30/40 chuyển đổi là xem trang
  saveConvActions(db, [
    { id: '7', name: 'Page view', status: 'ENABLED', type: 'WEBPAGE', category: 'PAGE_VIEW', primary: 1 },
    { id: '8', name: 'Ads Guard - Chuyển đổi website', status: 'ENABLED', type: 'UPLOAD_CLICKS', category: 'SUBMIT_LEAD_FORM', primary: 1 },
  ]);
  saveAdsConvDaily(db, [
    { date: d, campaign_id: '2', campaign_name: 'PMax Hà Nội', action_id: '7', action_name: 'Page view', category: 'PAGE_VIEW', conversions: 30, all_conv: 30 },
    { date: d, campaign_id: '2', campaign_name: 'PMax Hà Nội', action_id: '8', action_name: 'Ads Guard - Chuyển đổi website', category: 'SUBMIT_LEAD_FORM', conversions: 10, all_conv: 10 },
  ]);
  // Display: 60% chi phí vị trí đặt vào ứng dụng
  const p = db.prepare('INSERT INTO ads_placements (placement, type, campaign_id, channel, cost) VALUES (?,?,?,?,?)');
  p.run('mobileapp::2-com.game.x', 'MOBILE_APPLICATION', '3', 'DISPLAY', 600_000);
  p.run('vnexpress.net', 'WEBSITE', '3', 'DISPLAY', 400_000);

  const R = makeCampaignTypes(db, mkSettings(db)).report(30, now);
  const T = Object.fromEntries(R.types.map((x) => [x.type, x]));
  assert.equal(R.used, 5);
  assert.equal(R.types[0].type, 'PERFORMANCE_MAX', 'dạng chi nhiều nhất lên đầu');
  assert.ok(!R.types.find((x) => x.type === 'VIDEO').used);
  assert.equal(T.SEARCH.stats.leads, 8);
  assert.equal(T.SEARCH.stats.cpl, 3_000_000 / 8);
  assert.equal(T.PERFORMANCE_MAX.stats.leads, 1);

  const has = (t, re, level) => T[t].checks.some((c) => re.test(c.title) && (!level || c.level === level));
  assert.ok(has('PERFORMANCE_MAX', /75% chuyển đổi là hành động "nhẹ"/, 'bad'));
  assert.ok(has('PERFORMANCE_MAX', /gấp 40 lần/), 'Google 40 chuyển đổi vs 1 khách thật');
  assert.ok(has('PERFORMANCE_MAX', /Business Profile/, 'info'));
  assert.ok(has('DISPLAY', /chưa có chuyển đổi/i));
  assert.ok(has('DISPLAY', /60% chi phí vị trí đặt vào ứng dụng/, 'bad'));
  assert.ok(has('SHOPPING', /chưa có giá trị đơn hàng/, 'bad'));
  assert.ok(has('SHOPPING', /Mua hàng/, 'bad'));
  assert.ok(has('SMART', /Chưa thấy liên kết Google Business Profile/, 'bad'));
  assert.ok(has('SEARCH', /"nhẹ" đang đặt làm CHÍNH/), 'Page view đang là chuyển đổi chính');
  assert.equal(T.HOTEL.checks.length, 0);
  assert.equal(T.HOTEL.track, false);

  // Liên kết Maps → Smart hết lỗi Business Profile
  db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?,?,?)').run('_adsLocation', JSON.stringify({ linked: true, sets: 1 }), now);
  const R2 = makeCampaignTypes(db, mkSettings(db)).report(30, now);
  assert.ok(R2.types.find((x) => x.type === 'SMART').checks.some((c) => c.level === 'ok' && /Đã liên kết/.test(c.title)));
});

test('Tài khoản chưa có số liệu: vẫn trả hướng dẫn đủ 9 dạng, không có kiểm tra', () => {
  const db = openDb(':memory:');
  const R = makeCampaignTypes(db, mkSettings(db)).report(30);
  assert.equal(R.types.length, 9); assert.equal(R.used, 0); assert.equal(R.totalCost, 0);
  assert.ok(R.types.every((x) => !x.checks.length));
  assert.equal(R.types[0].type, 'SEARCH');
});
