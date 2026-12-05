// Cảnh báo bất thường (45) + nhật ký thay đổi Google Ads kèm tác động (43).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { makeSettings } = await import('../src/settings.js');
const { createServer } = await import('../src/server.js');
const { describe, verdictOf, makeChanges } = await import('../src/changes.js');
const { judge, poissonCdf, makeAnomaly } = await import('../src/anomaly.js');

const DAY = 86400_000;
const vnDate = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
// "Bây giờ" = 10h sáng (giờ VN) một ngày cố định, để kết quả không phụ thuộc giờ chạy test
const NOW = Date.parse('2026-12-05T03:00:00Z');
const day = (n) => vnDate(NOW - n * DAY);
const ads = (db, date, id, name, { status = 'ENABLED', cost = 0, clicks = 0, conv = 0, imp } = {}) =>
  db.prepare('INSERT OR REPLACE INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(date, id, name, 'SEARCH', status, imp ?? clicks * 20, clicks, cost, conv, 0, 0, 1_000_000);

test('dịch thay đổi Google Ads sang tiếng Việt + cách hoàn tác', () => {
  const b = describe({ type: 'CAMPAIGN_BUDGET', op: 'UPDATE', fields: 'amount_micros', campaign_id: '1',
    old: { campaignBudget: { amountMicros: '500000000000' } }, new: { campaignBudget: { amountMicros: '800000000000' } } });
  assert.equal(b.kind, 'budget');
  assert.match(b.text, /500\.000 ₫ → 800\.000 ₫\/ngày \(\+60%\)/);
  assert.deepEqual(b.revert, { kind: 'budget', amount: 500000, label: 'Đưa ngân sách về 500.000 ₫/ngày' });

  const p = describe({ type: 'CAMPAIGN', op: 'UPDATE', fields: 'status', campaign_id: '1', old: { campaign: { status: 'ENABLED' } }, new: { campaign: { status: 'PAUSED' } } });
  assert.equal(p.text, 'Tạm dừng chiến dịch');
  assert.equal(p.revert.kind, 'enable');

  const bid = describe({ type: 'CAMPAIGN', op: 'UPDATE', fields: { paths: ['bidding_strategy_type', 'target_cpa.target_cpa_micros'] },
    old: { campaign: { biddingStrategyType: 'TARGET_SPEND' } }, new: { campaign: { biddingStrategyType: 'TARGET_CPA', targetCpa: { targetCpaMicros: '150000000000' } } } });
  assert.equal(bid.kind, 'bidding');
  assert.match(bid.text, /Tối đa hóa lượt nhấp → CPA mục tiêu; Đặt CPA mục tiêu 150\.000 ₫/);

  const kw = describe({ type: 'AD_GROUP_CRITERION', op: 'CREATE', new: { adGroupCriterion: { keyword: { text: 'thiết kế web', matchType: 'PHRASE' } } } });
  assert.equal(kw.text, 'Thêm từ khóa "thiết kế web" [cụm từ]');
  const neg = describe({ type: 'CAMPAIGN_CRITERION', op: 'CREATE', new: { campaignCriterion: { negative: true, keyword: { text: 'miễn phí', matchType: 'PHRASE' } } } });
  assert.equal(neg.kind, 'negative');
  const ip = describe({ type: 'CAMPAIGN_CRITERION', op: 'CREATE', new: { campaignCriterion: { negative: true, ipBlock: { ipAddress: '1.2.3.4' } } } });
  assert.deepEqual([ip.kind, ip.text], ['ip_block', 'Chặn IP 1.2.3.4']);
  const dev = describe({ type: 'CAMPAIGN_CRITERION', op: 'UPDATE', fields: 'bid_modifier', old: { campaignCriterion: { device: { type: 'MOBILE' }, bidModifier: 1 } }, new: { campaignCriterion: { device: { type: 'MOBILE' }, bidModifier: 0.7 } } });
  assert.equal(dev.text, 'Điều chỉnh giá thầu trên điện thoại: 0% → -30%');
  assert.equal(describe({ type: 'AD_GROUP_AD', op: 'CREATE', new: { adGroupAd: { ad: { type: 'RESPONSIVE_SEARCH_AD' } } } }).text, 'Thêm quảng cáo mới (quảng cáo tìm kiếm thích ứng)');
});

test('đánh giá tác động: xấu đi / tốt lên / chưa đủ dữ liệu', () => {
  const w = (cost, clicks, conv, days = 7) => ({ cost: cost * days, clicks: clicks * days, conv: conv * days, days });
  assert.equal(verdictOf(w(1e6, 100, 5), w(1e6, 100, 5, 2), 2).verdict, 'pending');
  const worse = verdictOf(w(1e6, 100, 5), w(1e6, 100, 3.5, 5), 5);
  assert.equal(worse.verdict, 'worse');
  assert.match(worse.reason, /CPA 200\.000 ₫ → 285\.714 ₫ \(\+43%\)/);
  assert.equal(verdictOf(w(1e6, 100, 5), w(1e6, 100, 7, 5), 5).verdict, 'better');
  assert.equal(verdictOf(w(1e6, 100, 5), w(1e6, 100, 0, 4), 4).verdict, 'worse', '0 chuyển đổi suốt 4 ngày');
  assert.equal(verdictOf(w(1e6, 100, 5), w(50_000, 5, 0, 4), 4).verdict, 'stopped');
  assert.equal(verdictOf(w(100_000, 3, 0), w(100_000, 3, 0, 5), 5).verdict, 'nodata');
  assert.equal(verdictOf(w(1e6, 100, 0), w(1e6, 70, 0, 5), 5).verdict, 'worse', 'CPC +43%, click giảm');
});

test('phép thống kê: trung vị + độ lệch, Poisson', () => {
  const hist = [100, 104, 98, 101, 97, 103, 99, 100, 102, 96, 101, 100, 99, 98];
  assert.equal(judge(102, hist, [100, 101, 99], { z: 3, rel: 0.4 }).flagged, false);
  assert.equal(judge(190, hist, [100, 101, 99], { z: 3, rel: 0.4 }).flagged, true);
  assert.equal(judge(130, hist, [100, 101, 99], { z: 3, rel: 0.4 }).flagged, false, 'lệch 30% < ngưỡng 40%');
  assert.ok(Math.abs(poissonCdf(0, 3) - Math.exp(-3)) < 1e-9);
  assert.ok(poissonCdf(2, 5) > 0.1 && poissonCdf(0, 5) < 0.01);
});

test('phát hiện bất thường hôm qua + đính kèm thay đổi nghi ngờ + báo Telegram 1 lần', async () => {
  const db = openDb(':memory:'); const settings = makeSettings(db);
  const sent = [];
  const changes = makeChanges({ db, settings, send: (t) => sent.push(t), config: () => anomaly.config() });
  const anomaly = makeAnomaly({ db, settings, changes, send: (t) => sent.push(t), dashUrl: () => 'https://x.vn' });
  for (let d = 2; d <= 30; d++) {
    const wob = (d % 3) * 10_000;
    ads(db, day(d), '1', 'Thiết kế web', { cost: 1_000_000 + wob, clicks: 100 + (d % 4), conv: 5 });
    ads(db, day(d), '2', 'SEO', { cost: 600_000, clicks: 60, conv: 3 });
    ads(db, day(d), '3', 'Đã dừng', { status: 'PAUSED', cost: 500_000, clicks: 50, conv: 2 });
    ads(db, day(d), '4', 'Nhỏ', { cost: 50_000, clicks: 4, conv: 0 });
  }
  // Hôm qua: chiến dịch 1 CPC gấp đôi, chiến dịch 2 không hiển thị gì, chiến dịch 4 nhỏ (bỏ qua)
  ads(db, day(1), '1', 'Thiết kế web', { cost: 1_950_000, clicks: 98, conv: 2 });
  ads(db, day(1), '4', 'Nhỏ', { cost: 0, clicks: 0, conv: 0 });
  // 2 ngày trước có người tăng ngân sách chiến dịch 1
  changes.save([{ at: `${day(2)} 15:20:00.000000`, type: 'CAMPAIGN_BUDGET', resource: 'customers/1/campaignBudgets/9', fields: 'amount_micros', op: 'UPDATE',
    old: { campaignBudget: { amountMicros: '1000000000000' } }, new: { campaignBudget: { amountMicros: '2000000000000' } }, user: 'nv@agency.vn', client: 'GOOGLE_ADS_WEB_CLIENT', campaign_id: '1' }]);

  // Chưa có số liệu mới sau nửa đêm → chưa kiểm tra
  assert.deepEqual(await anomaly.tick(NOW), {});
  db.prepare("INSERT INTO sync_log (source, ok, message, at) VALUES ('google_ads_script', 1, 'ok', ?)").run(NOW - 600_000);
  const r = await anomaly.tick(NOW);
  assert.ok(r.daily >= 3, JSON.stringify(r));
  const list = anomaly.list(30, NOW);
  const m = (cid, metric) => list.find((a) => a.campaign_id === cid && a.metric === metric);
  assert.ok(m('1', 'cpc'), 'CPC tăng gấp đôi');
  assert.equal(m('1', 'cpc').severity, 'medium');
  assert.ok(m('1', 'cost'));
  assert.equal(m('1', 'cpc').suspects[0].who, 'nv@agency.vn');
  assert.match(m('1', 'cpc').suspects[0].text, /Ngân sách 1\.000\.000 ₫ → 2\.000\.000 ₫/);
  assert.equal(m('2', 'stopped').severity, 'high');
  assert.ok(!list.some((a) => a.campaign_id === '3' || a.campaign_id === '4'), 'bỏ qua chiến dịch đang dừng / quá nhỏ');
  assert.equal(sent.length, 1);
  assert.match(sent[0], /Bất thường ngày/);
  assert.match(sent[0], /Có thể do: .*Ngân sách/);
  assert.match(sent[0], /optimize#bien-dong/);
  await anomaly.tick(NOW + 3600_000);
  assert.equal(sent.length, 1, 'mỗi ngày báo 1 lần');

  // Tắt cảnh báo → không chạy
  anomaly.saveConfig({ anomaly: false });
  assert.equal(await anomaly.tick(NOW + DAY), null);
});

test('chiến dịch ngừng hiển thị trong ngày → báo ngay (sau 14h)', async () => {
  const db = openDb(':memory:'); const settings = makeSettings(db);
  const sent = [];
  const anomaly = makeAnomaly({ db, settings, send: (t) => sent.push(t) });
  const now = Date.parse('2026-12-05T08:00:00Z'); // 15h VN
  for (let d = 1; d <= 8; d++) { ads(db, vnDate(now - d * DAY), '1', 'Chính', { cost: 900_000, clicks: 90, imp: 2000 }); ads(db, vnDate(now - d * DAY), '2', 'Phụ', { cost: 300_000, clicks: 30, imp: 900 }); }
  ads(db, vnDate(now), '2', 'Phụ', { cost: 150_000, clicks: 15, imp: 400 });
  db.prepare("INSERT INTO sync_log (source, ok, message, at) VALUES ('google_ads_script', 1, 'ok', ?)").run(now - 1800_000);
  db.prepare("INSERT INTO alerts_sent (key, at) VALUES (?, ?)").run(`anom|${vnDate(now - DAY)}`, now); // bỏ qua kiểm tra buổi sáng
  const r = await anomaly.tick(now);
  assert.equal(r.intraday, 1);
  assert.match(sent[0], /ngừng hiển thị hôm nay/);
  assert.match(sent[0], /Chính/);
  await anomaly.tick(now + 600_000);
  assert.equal(sent.length, 1);
});

test('tác động thay đổi: xấu đi → báo Telegram 1 lần, gợi ý hoàn tác', async () => {
  const db = openDb(':memory:'); const settings = makeSettings(db);
  const sent = [];
  const changes = makeChanges({ db, settings, send: (t) => sent.push(t), dashUrl: () => 'https://x.vn' });
  // 7 ngày trước thay đổi: CPA 200k; sau thay đổi (6 ngày): CPA ~333k, ít chuyển đổi hơn
  for (let d = 7; d <= 14; d++) ads(db, day(d), '1', 'Thiết kế web', { cost: 1_000_000, clicks: 100, conv: 5 });
  for (let d = 1; d <= 6; d++) ads(db, day(d), '1', 'Thiết kế web', { cost: 1_000_000, clicks: 90, conv: 3 });
  const n = changes.save([
    { at: `${day(7)} 09:00:00`, type: 'CAMPAIGN', resource: 'customers/1/campaigns/1', fields: 'target_cpa.target_cpa_micros', op: 'UPDATE', campaign: 'customers/1/campaigns/1',
      old: { campaign: { targetCpa: { targetCpaMicros: '200000000000' } } }, new: { campaign: { targetCpa: { targetCpaMicros: '120000000000' } } }, user: 'a@b.vn', client: 'GOOGLE_ADS_WEB_CLIENT' },
    ...[1, 2, 3].map((i) => ({ at: `${day(7)} 10:0${i}:00`, type: 'CAMPAIGN_CRITERION', resource: `customers/1/campaignCriteria/1~${i}`, op: 'CREATE', campaign: 'customers/1/campaigns/1',
      new: { campaignCriterion: { negative: true, ipBlock: { ipAddress: `9.9.9.${i}` } } }, client: 'GOOGLE_ADS_SCRIPTS', user: 'a@b.vn' })),
    { at: `${day(3)} 11:00:00`, type: 'AD_GROUP_AD', resource: 'customers/1/adGroupAds/5~6', op: 'CREATE', campaign: 'customers/1/campaigns/1', ad_group: 'customers/1/adGroups/5',
      new: { adGroupAd: { ad: { type: 'RESPONSIVE_SEARCH_AD' } } }, client: 'GOOGLE_ADS_RECOMMENDATIONS' },
  ], { now: NOW });
  assert.equal(n, 5);
  assert.equal(changes.save([{ at: `${day(7)} 09:00:00`, type: 'CAMPAIGN', resource: 'customers/1/campaigns/1', fields: 'target_cpa.target_cpa_micros', op: 'UPDATE' }], { now: NOW }), 0, 'trùng thì bỏ qua');
  await changes.tick(NOW);
  const st = changes.status({ now: NOW });
  const tcpa = st.items.find((g) => g.kind === 'bidding');
  assert.equal(tcpa.impact.verdict, 'worse');
  assert.equal(tcpa.impact.daysAfter, 6);
  assert.deepEqual(tcpa.impact.overlap, [day(3)]);
  const ipg = st.items.find((g) => g.kind === 'ip_block');
  assert.equal(ipg.text, 'Chặn 3 IP');
  assert.equal(ipg.impact, null, 'chặn IP không tính tác động');
  const ad = st.items.find((g) => g.kind === 'ad');
  assert.equal(ad.google, true);
  assert.equal(ad.who, 'Google tự áp dụng đề xuất');
  assert.equal(st.notable[0].id, tcpa.id);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /làm kết quả xấu đi/);
  assert.match(sent[0], /CPA mục tiêu 200\.000 ₫ → 120\.000 ₫/);
  assert.match(sent[0], /Sau 6 ngày: CPA/);
  await changes.tick(NOW + 3600_000);
  assert.equal(sent.length, 1, 'mỗi thay đổi báo 1 lần');
  // Ẩn email với người chỉ được xem
  const masked = changes.status({ now: NOW, maskUser: (e) => e.slice(0, 1) + '•••' });
  assert.ok(!JSON.stringify(masked.items).includes('a@b.vn'));
  // lọc theo nguồn
  assert.deepEqual(changes.list({ now: NOW, who: 'google' }).map((g) => g.kind), ['ad']);
});

// ----- Qua máy chủ: Script gửi thay đổi, giao diện đọc, hoàn tác -----
let server, base, db, cookie, key;
before(async () => {
  db = openDb(':memory:');
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
  key = /var KEY = '([^']+)'/.exec((await (await fetch(base + '/api/settings', { headers: { cookie } })).json()).adsScript.code)[1];
});
after(() => server.close());

test('API: Script gửi lịch sử thay đổi → nhật ký → hoàn tác ngân sách', async () => {
  const now = Date.now(), t = (n) => vnDate(now - n * DAY);
  for (let d = 1; d <= 10; d++) ads(db, t(d), '77', 'Chiến dịch A', { cost: 800_000, clicks: 80, conv: 4 });
  const r = await fetch(base + '/api/ads-script/changes', { method: 'POST', body: JSON.stringify({ key, version: 8, tz_offset: 420, changes: [
    { at: `${t(4)} 08:30:00.123456`, type: 'CAMPAIGN_BUDGET', resource: 'customers/1/campaignBudgets/5', fields: 'amountMicros', op: 'UPDATE', campaign_id: '77',
      old: { campaignBudget: { amountMicros: '800000000000' } }, new: { campaignBudget: { amountMicros: '400000000000' } }, user: 'nv@x.vn', client: 'GOOGLE_ADS_WEB_CLIENT' },
    { at: 'không hợp lệ', type: 'CAMPAIGN' },
  ] }) }).then((x) => x.json());
  assert.deepEqual(r, { ok: true, saved: 1 });
  const w = await (await fetch(base + '/api/opt/watch', { headers: { cookie } })).json();
  assert.equal(w.config.sensitivity, 'vua');
  assert.equal(w.canEdit, true);
  const g = w.changes.items[0];
  assert.equal(g.campaign, 'Chiến dịch A');
  assert.match(g.text, /Ngân sách 800\.000 ₫ → 400\.000 ₫\/ngày \(-50%\)/);
  assert.equal(g.who, 'nv@x.vn');
  assert.equal(new Date(g.at + 7 * 3600_000).toISOString().slice(11, 16), '08:30', 'giờ theo múi giờ tài khoản');
  const rv = await fetch(base + `/api/opt/changes/${g.id}/revert`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: '{}' }).then((x) => x.json());
  assert.equal(rv.status, 'approved');
  const a = db.prepare("SELECT * FROM rule_actions WHERE rule = 'revert'").get();
  assert.equal(a.kind, 'budget');
  assert.equal(JSON.parse(a.params).amount, 800000);
  assert.match(a.reason, /Hoàn tác thay đổi ngày/);
  // Lưu cài đặt + kiểm tra ngay
  const s = await fetch(base + '/api/opt/watch', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ anomaly: true, sensitivity: 'cao', changeAlert: false }) }).then((x) => x.json());
  assert.deepEqual([s.config.sensitivity, s.config.changeAlert], ['cao', false]);
  const c = await fetch(base + '/api/opt/watch/check', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: '{}' }).then((x) => x.json());
  assert.equal(typeof c.found, 'number');
  // Khóa sai bị từ chối
  assert.equal((await fetch(base + '/api/ads-script/changes', { method: 'POST', body: JSON.stringify({ key: 'sai', changes: [] }) })).status, 403);
  // Trang Tối ưu có tab mới
  const html = await (await fetch(base + '/optimize', { headers: { cookie } })).text();
  assert.match(html, /tab-bien-dong/);
});
