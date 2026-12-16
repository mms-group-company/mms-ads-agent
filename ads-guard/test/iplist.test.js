// Danh sách toàn bộ IP truy cập (Chống click ảo → Danh sách IP)
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { ipList, ipListCsv, ipDetail } = await import('../src/iplist.js');

test('Gộp theo IP: lượt vào, click QC, nghi ảo, chuyển đổi, trạng thái chặn; lọc & CSV', () => {
  const db = openDb(':memory:'), now = Date.now();
  const ins = db.prepare('INSERT INTO sessions (id, visitor_id, ip, gclid, started_at, last_seen_at, duration_ms, fraud_score, device) VALUES (?,?,?,?,?,?,?,?,?)');
  ins.run('a1', 'v1', '1.2.3.4', 'g1', now - 3600e3, now - 3500e3, 20000, 80, 'mobile');
  ins.run('a2', 'v2', '1.2.3.4', 'g2', now - 1800e3, now - 1700e3, 5000, 10, 'desktop');
  ins.run('b1', 'v3', '5.6.7.8', null, now - 600e3, now - 500e3, 90000, 0, 'desktop');
  ins.run('old', 'v9', '9.9.9.9', 'g9', now - 40 * 86400e3, now - 40 * 86400e3, 1000, 0, 'mobile');
  db.prepare("INSERT INTO conversions (ip, name, created_at, suspicious) VALUES ('5.6.7.8', 'call_click', ?, 0)").run(now - 500e3);
  db.prepare("INSERT INTO ip_flags (ip, score, status) VALUES ('1.2.3.4', 80, 'pushed')").run();
  db.prepare("INSERT INTO ads_daily (date, campaign_id, cost, clicks) VALUES (?, 'c', 100000, 10)").run(new Date(now + 7 * 3600e3).toISOString().slice(0, 10));

  const d = ipList(db, { days: 7, threshold: 60, now });
  assert.equal(d.total.ips, 2);
  const a = d.rows.find((r) => r.ip === '1.2.3.4');
  assert.equal(a.visits, 2); assert.equal(a.adClicks, 2); assert.equal(a.suspect, 2); // IP đã bị chặn → mọi click QC của IP tính nghi ảo (như thẻ Click quảng cáo nghi ảo) assert.equal(a.maxScore, 80);
  assert.equal(a.visitors, 2); assert.equal(a.estCost, 20000); assert.equal(a.status.key, 'blocked');
  assert.equal(d.rows.find((r) => r.ip === '5.6.7.8').conv, 1);
  assert.deepEqual(ipList(db, { days: 7, filter: 'suspect', now }).rows.map((r) => r.ip), ['1.2.3.4']);
  assert.deepEqual(ipList(db, { days: 7, filter: 'conv', now }).rows.map((r) => r.ip), ['5.6.7.8']);
  assert.deepEqual(ipList(db, { days: 7, filter: 'blocked', now }).rows.map((r) => r.ip), ['1.2.3.4']);
  assert.deepEqual(ipList(db, { days: 7, q: '5.6', now }).rows.map((r) => r.ip), ['5.6.7.8']);
  assert.equal(ipList(db, { days: 90, now }).total.ips, 3);
  assert.match(ipListCsv(d), /^﻿IP,Lượt vào,Click quảng cáo/);
});

test('Thông số thêm: lý do, chiến dịch/từ khóa, nguồn, tương tác, lead, dải IP, vị trí (đệm); chi tiết 1 IP', async () => {
  const { makeSettings } = await import('../src/settings.js');
  const { makeIpGeo } = await import('../src/ipgeo.js');
  const { ipDetail } = await import('../src/iplist.js');
  const today = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
  const db = openDb(':memory:'), now = Date.now(), settings = makeSettings(db);
  const ins = db.prepare(`INSERT INTO sessions (id, visitor_id, ip, gclid, started_at, last_seen_at, duration_ms, fraud_score, fraud_reasons, device, max_scroll, mouse_moves, touches, landing_url, user_agent, timezone, language, screen)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  ins.run('a1', 'v1', '113.161.10.5', 'G1', now - 3600e3, now - 3500e3, 2000, 80, JSON.stringify(['Ở lại 2 giây rồi thoát', 'Không cuộn trang']), 'mobile', 0, 0, 0, 'https://x.vn/day-curoa?gclid=G1', 'Mozilla/5.0 (Linux; Android 13) Chrome/120', 'America/New_York', 'en-US', '412x915');
  ins.run('a2', 'v1', '113.161.10.5', 'G2', now - 1800e3, now - 1700e3, 3000, 70, JSON.stringify(['Ở lại 3 giây rồi thoát']), 'mobile', 10, 2, 1, 'https://x.vn/', 'Mozilla/5.0 (Linux; Android 13) Chrome/120', 'America/New_York', 'en-US', '412x915');
  ins.run('b1', 'v2', '113.161.10.9', null, now - 600e3, now - 500e3, 90000, 0, '[]', 'desktop', 80, 50, 0, 'https://x.vn/', '', 'Asia/Ho_Chi_Minh', 'vi', '1920x1080');
  db.prepare("INSERT INTO gclid_map VALUES ('G1', '2026-12-15', 'c1', 'Curoa - VN', 'NQC', 'dây curoa', 'PHRASE')").run();
  // Chiến dịch c1 chỉ nhắm TP.HCM (Google trả click "trong vùng" từ Hồ Chí Minh)
  db.prepare("INSERT INTO ads_seg_daily (date, campaign_id, campaign_name, dim, key, impressions, clicks, cost, conversions, conv_value) VALUES (?, 'c1', 'Curoa - VN', 'loc_in', 'Ho Chi Minh City', 100, 10, 1, 0, 0)").run(today);
  db.prepare("INSERT INTO leads (ip, name, phone, created_at, quality, status) VALUES ('113.161.10.9', 'Lan', '0911000001', ?, 'ok', 'new')").run(now - 400e3);
  let calls = 0;
  const geo = makeIpGeo({ db, settings, fetchImpl: async (url, o) => { calls++; const ips = JSON.parse(o.body).ips;
    return { ok: true, json: async () => Object.fromEntries(ips.map((ip) => [ip, { location: { city: 'Hà Nội', state: ip.endsWith('.5') ? 'Dong Nai' : 'Hanoi', country: 'Vietnam' }, company: { name: 'VNPT' }, asn: { asn: 45899, org: 'VNPT' }, is_vpn: ip.endsWith('.5'), is_mobile: ip.endsWith('.9'), is_abuser: false, is_datacenter: false }])) }; } });
  // Chưa có key → không gọi ra ngoài
  ipList(db, { days: 7, geo, now }); assert.equal(calls, 0);
  geo.saveKey('k'); await geo.lookup(['113.161.10.5', '113.161.10.9']); assert.equal(calls, 1);
  const d = ipList(db, { days: 7, geo, now });
  const a = d.rows.find((r) => r.ip === '113.161.10.5'), b = d.rows.find((r) => r.ip === '113.161.10.9');
  assert.match(a.reasons[0].text, /^Ở lại \d giây rồi thoát$/); assert.equal(a.reasons[0].n, 2);
  assert.deepEqual(a.camps.map((x) => x.name), ['Curoa - VN']); assert.deepEqual(a.keywords.map((x) => x.text), ['dây curoa']);
  assert.equal(a.sources[0].name, 'Google Ads'); assert.equal(a.scroll, 5); assert.equal(a.acts, 2);
  assert.equal(a.range.cidr, '113.161.10.0/24'); assert.equal(a.range.ips, 2);
  assert.equal(b.lead.phone, '0911000001'); assert.equal(a.lead, null);
  assert.equal(a.geo.city, 'Hà Nội'); assert.equal(a.geo.isp, 'VNPT'); assert.equal(a.geo.vpn, true); assert.equal(b.geo.vpn, false);
  assert.equal(a.geo.outArea, true, 'click từ Đồng Nai vào chiến dịch chỉ nhắm TP.HCM'); assert.equal(b.geo.mobile, true); assert.equal(a.geo.foreign, false);
  assert.equal(a.burst10m, 1); assert.equal(a.clickGapSec, 1800);
  assert.equal(d.geoSum.outarea.ips, 1); assert.equal(d.geoSum.risky.ips, 1); assert.equal(d.geoSum.checked, 2);
  assert.deepEqual(ipList(db, { days: 7, geo, now, filter: 'outarea' }).rows.map((r) => r.ip), ['113.161.10.5']);
  assert.deepEqual(ipList(db, { days: 7, geo, now, filter: 'mobile4g' }).rows.map((r) => r.ip), ['113.161.10.9']);
  const x = await ipDetail(db, '113.161.10.5', { days: 30, geo, now });
  assert.equal(x.visits, 2); assert.equal(x.firstPage, '/day-curoa'); assert.equal(x.browsers[0].name, 'Chrome · Android');
  assert.equal(x.timezones[0].foreign, true); assert.equal(x.languages[0].name, 'en-US'); assert.equal(x.hours.reduce((s, n) => s + n, 0), 2);
  assert.match(ipListCsv(d), /Hà Nội/);
});

test('Ngoài vùng: không đánh dấu người ở TP trực thuộc TW (Google không trả tỉnh cho HCM / Hà Nội)', async () => {
  const { makeSettings } = await import('../src/settings.js');
  const { makeIpGeo } = await import('../src/ipgeo.js');
  const db = openDb(':memory:'), now = Date.now(), settings = makeSettings(db), today = new Date(now + 7 * 3600e3).toISOString().slice(0, 10);
  db.prepare("INSERT INTO sessions (id, visitor_id, ip, gclid, started_at, last_seen_at) VALUES ('s1','v','14.1.1.1','G1',?,?)").run(now - 1e5, now - 9e4);
  db.prepare("INSERT INTO gclid_map VALUES ('G1', ?, 'c9', 'TKC-HCM', 'N', 'k', 'PHRASE')").run(today);
  db.prepare("INSERT INTO ads_seg_daily VALUES (?, 'c9', 'TKC-HCM', 'loc_in', 'Binh Duong', 10, 5, 1, 0, 0)").run(today);
  const geo = makeIpGeo({ db, settings });
  db.prepare("INSERT INTO ip_geo (ip, country, region, city, checked_at, is_mobile) VALUES ('14.1.1.1', 'Vietnam', 'Ho Chi Minh City (HCMC)', 'Ho Chi Minh City', ?, 0)").run(now);
  assert.equal(ipList(db, { days: 7, geo, now }).rows[0].geo.outArea, false);
});

test('Tiền theo giá click chiến dịch, cùng thiết bị ở IP khác, lịch sử chặn, loại chuyển đổi & kết quả lead', () => {
  const db = openDb(':memory:'), now = Date.now(), day = new Date(now + 7 * 3600e3).toISOString().slice(0, 10);
  const ins = db.prepare('INSERT INTO sessions (id, visitor_id, ip, fingerprint, gclid, started_at, last_seen_at) VALUES (?,?,?,?,?,?,?)');
  ins.run('a', 'V1', '1.1.1.1', 'FP1', 'G1', now - 5e5, now - 4e5);
  ins.run('b', 'V1', '2.2.2.2', 'FP1', null, now - 3e5, now - 2e5); // cùng thiết bị, IP khác
  db.prepare("INSERT INTO gclid_map VALUES ('G1', ?, 'c1', 'Đắt', 'N', 'k', 'EXACT')").run(day);
  db.prepare("INSERT INTO ads_daily (date, campaign_id, cost, clicks) VALUES (?, 'c1', 300000, 10), (?, 'c2', 10000, 10)").run(day, day);
  db.prepare("INSERT INTO ip_flags (ip, score, reasons, status, decided_at, decided_by, auto) VALUES ('1.1.1.1', 80, '[\"+30 Click quảng cáo rồi thoát\"]', 'pushed', ?, 'Nguyễn Hoàng', 0)").run(now - 86400e3);
  db.prepare("INSERT INTO conversions (ip, name, created_at, suspicious) VALUES ('1.1.1.1', 'zalo_click', ?, 0), ('1.1.1.1', 'zalo_click', ?, 0), ('1.1.1.1', 'call_click', ?, 0)").run(now - 4e5, now - 3e5, now - 2e5);
  db.prepare("INSERT INTO leads (ip, name, created_at, quality, status, value) VALUES ('1.1.1.1', 'A', ?, 'ok', 'won', 2500000)").run(now - 2e5);
  const d = ipList(db, { days: 7, now, expiry: { days: 30, sharedDays: 3 } });
  const a = d.rows.find((r) => r.ip === '1.1.1.1');
  assert.equal(a.estCost, 30000); assert.equal(a.costExact, 'all');   // giá click chiến dịch 30.000 (TB tài khoản chỉ ~15.500)
  assert.equal(a.sameDevice.otherIps, 1); assert.deepEqual(a.sameDevice.sample, ['2.2.2.2']);
  assert.equal(a.block.by, 'Nguyễn Hoàng'); assert.equal(a.block.reasons[0], 'Click quảng cáo rồi thoát'); assert.ok(a.block.expiry.at > now);
  assert.deepEqual(a.convTypes.map((c) => [c.name, c.n]).sort(), [['call_click', 1], ['zalo_click', 2]]);
  assert.equal(a.leadOutcome.won, 1); assert.equal(a.leadOutcome.value, 2500000);
});

test('Bộ lọc nâng cao: kết hợp số, chữ, dấu hiệu; sắp xếp theo tiền', () => {
  const db = openDb(':memory:'), now = Date.now();
  const ins = db.prepare('INSERT INTO sessions (id, visitor_id, ip, gclid, started_at, last_seen_at, duration_ms, fraud_score, device, fraud_reasons) VALUES (?,?,?,?,?,?,?,?,?,?)');
  ins.run('a1', 'v1', '1.1.1.1', 'G1', now - 9e5, now - 9e5, 2000, 80, 'mobile', '["+30 Click quảng cáo rồi thoát < 3 giây"]');
  ins.run('a2', 'v1', '1.1.1.1', 'G2', now - 8e5, now - 8e5, 1000, 80, 'mobile', '[]');
  ins.run('a3', 'v1', '1.1.1.1', 'G3', now - 7e5, now - 7e5, 1000, 80, 'mobile', '[]');
  ins.run('b1', 'v2', '2.2.2.2', 'G4', now - 6e5, now - 5e5, 90000, 0, 'desktop', '[]');
  ins.run('c1', 'v3', '3.3.3.3', null, now - 6e5, now - 5e5, 30000, 0, 'desktop', '[]');
  db.prepare("INSERT INTO conversions (ip, name, created_at, suspicious) VALUES ('2.2.2.2', 'call_click', ?, 0)").run(now - 5e5);
  const ips = (adv, extra = {}) => ipList(db, { days: 7, now, adv, ...extra }).rows.map((r) => r.ip);
  assert.deepEqual(ips({ minAd: 2 }), ['1.1.1.1']);
  assert.deepEqual(ips({ minBurst: 3, maxGapSec: 120 }), ['1.1.1.1']);
  assert.deepEqual(ips({ reason: 'thoát' }), ['1.1.1.1']);
  assert.deepEqual(ips({ device: 'desktop', flags: ['noconv'] }), ['3.3.3.3']);
  assert.deepEqual(ips({ minAd: 1, maxAvgSec: 10, flags: ['noconv'] }), ['1.1.1.1']);
  assert.deepEqual(ips({ source: 'google ads', minConv: 1 }), ['2.2.2.2']);
  assert.equal(ips(null, { sort: 'cost' })[0], '1.1.1.1');
  const d = ipList(db, { days: 7, now, adv: { minAd: 1 } });
  assert.equal(d.total.ips, 2); assert.ok(d.total.cost >= 0); assert.deepEqual(Object.keys(d.adv), ['minAd']);
  assert.equal(ipList(db, { days: 7, now, adv: { bogus: 1, flags: ['xx'] } }).adv ?? null, null); // điều kiện lạ bị bỏ qua
});

test('Sắp xếp tăng / giảm theo cột (SQL và cột tính thêm)', () => {
  const db = openDb(':memory:'), now = Date.now();
  const ins = db.prepare('INSERT INTO sessions (id, visitor_id, ip, gclid, started_at, last_seen_at, duration_ms, device) VALUES (?,?,?,?,?,?,?,?)');
  ins.run('a', 'v', '1.1.1.1', 'G1', now - 5e5, now - 5e5, 5000, 'mobile'); ins.run('b', 'v', '1.1.1.1', 'G2', now - 4e5, now - 4e5, 5000, 'mobile');
  ins.run('c', 'w', '2.2.2.2', 'G3', now - 3e5, now - 3e5, 60000, 'desktop'); ins.run('d', 'x', '3.3.3.3', null, now - 2e5, now - 2e5, 1000, 'tablet');
  db.prepare("INSERT INTO ads_daily (date, campaign_id, cost, clicks) VALUES (?, 'c', 100000, 10)").run(new Date(now + 7 * 3600e3).toISOString().slice(0, 10));
  const o = (sort, dir) => ipList(db, { days: 7, now, sort, dir }).rows.map((r) => r.ip);
  assert.deepEqual(o('visits', 'desc')[0], '1.1.1.1'); assert.deepEqual(o('visits', 'asc').at(-1), '1.1.1.1');
  assert.deepEqual(o('dwell', 'asc'), ['3.3.3.3', '1.1.1.1', '2.2.2.2']); assert.deepEqual(o('dwell', 'desc'), ['2.2.2.2', '1.1.1.1', '3.3.3.3']);
  assert.deepEqual(o('ip', 'asc'), ['1.1.1.1', '2.2.2.2', '3.3.3.3']);
  assert.deepEqual(o('device', 'asc'), ['1.1.1.1', '2.2.2.2', '3.3.3.3']);             // Điện thoại < Máy tính < Máy tính bảng (theo tiếng Việt)
  assert.equal(o('cost', 'desc')[0], '1.1.1.1'); assert.equal(o('cost', 'asc')[0], '3.3.3.3');
});

test('Nhóm QC, kiểu khớp, mẫu QC, utm_term, form, cuộc gọi, gửi chuyển đổi, chặn thật trên Google; chi tiết theo ngày + từng phiên', async () => {
  // Phiên mẫu cách now 2 giờ: chạy lúc 0h–3h giờ VN thì phiên rơi sang hôm qua → lùi now về 23h hôm trước để cùng 1 ngày VN
  const t0 = Date.now(), vnH = new Date(t0 + 7 * 3600e3).getUTCHours();
  const db = openDb(':memory:'), now = vnH < 3 ? t0 - (vnH + 1) * 3600e3 : t0, today = new Date(now + 7 * 3600e3).toISOString().slice(0, 10);
  const ins = db.prepare('INSERT INTO sessions (id, visitor_id, ip, gclid, utm_term, started_at, last_seen_at, duration_ms, fraud_score, device, landing_url) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
  ins.run('s1', 'v1', '1.1.1.1', 'G1', 'giá rẻ', now - 7200e3, now - 7100e3, 40000, 10, 'mobile', 'https://x.vn/a?gclid=G1');
  ins.run('s2', 'v1', '1.1.1.1', 'G2', '{keyword}', now - 3600e3, now - 3500e3, 3000, 90, 'mobile', 'https://x.vn/b');
  ins.run('s3', 'v2', '2.2.2.2', null, null, now - 600e3, now - 500e3, 1000, 0, 'desktop', 'https://x.vn/');
  db.prepare("INSERT INTO gclid_map VALUES ('G1', ?, '11', 'CD Search', 'Nhóm Giá', 'máy lọc', 'BROAD')").run(today);
  db.prepare("INSERT INTO gclid_map VALUES ('G2', ?, '11', 'CD Search', 'Nhóm Giá', 'máy lọc', 'EXACT')").run(today);
  db.prepare("INSERT INTO gclid_ad VALUES ('G1', ?, 'ag1', '777')").run(today);
  db.exec("CREATE TABLE ad_perf (ad_id TEXT PRIMARY KEY, headlines TEXT)"); db.prepare("INSERT INTO ad_perf VALUES ('777', ?)").run(JSON.stringify(['Máy lọc giá tốt', 'Khác']));
  const ev = db.prepare('INSERT INTO page_events (sid, page, name, form, field, filled, at) VALUES (?,?,?,?,?,?,?)');
  ev.run('s1', '/a', 'form_start', 'f', '', 0, now - 7150e3); ev.run('s1', '/a', 'form_abandon', 'f', 'phone', 50, now - 7140e3); ev.run('s1', '/a', 'widget', 'zalo_click', '', 0, now - 7130e3);
  db.prepare("INSERT INTO pages (sid, pid, url, duration_ms, max_scroll) VALUES ('s1', 'p1', 'https://x.vn/a', 20000, 60), ('s1', 'p2', 'https://x.vn/c', 15000, 90)").run();
  db.prepare("INSERT INTO calls (session_id, status, duration, started_at) VALUES ('s1', 'answered', 95, ?), ('s1', 'missed', 0, ?)").run(now - 7000e3, now - 6900e3);
  const cv = db.prepare('INSERT INTO conversions (session_id, ip, name, gclid, created_at, suspicious, uploaded_to_ads, upload_error) VALUES (?,?,?,?,?,?,?,?)');
  cv.run('s1', '1.1.1.1', 'zalo_click', 'G1', now - 7100e3, 0, 1, null); cv.run('s2', '1.1.1.1', 'call_click', 'G2', now - 3500e3, 0, 2, 'Bấm gọi dưới 5 giây');
  cv.run('s2', '1.1.1.1', 'form_submit', 'G2', now - 3500e3, 1, 0, null); cv.run('s3', '2.2.2.2', 'form_submit', null, now - 500e3, 0, 0, null);
  db.prepare("INSERT INTO ads_ip_blocks (campaign_id, campaign_name, channel, status, ip, criterion_id, seen_at) VALUES ('11', 'CD Search', 'SEARCH', 'ENABLED', '1.1.1.1/32', '5', ?), ('12', 'CD 2', 'SEARCH', 'ENABLED', '1.1.1.0/24', '6', ?)").run(now, now);
  db.prepare("INSERT INTO ip_flags (ip, status, decided_at) VALUES ('2.2.2.2', 'pushed', ?)").run(now);
  db.exec('CREATE TABLE IF NOT EXISTS acct_ip_ours (ip TEXT PRIMARY KEY, id TEXT, added_at INTEGER)');
  const d = ipList(db, { days: 7, now });
  const a = d.rows.find((r) => r.ip === '1.1.1.1'), b = d.rows.find((r) => r.ip === '2.2.2.2');
  assert.deepEqual(a.adGroups.map((x) => x.name), ['Nhóm Giá']);
  assert.deepEqual(a.matchTypes.map((x) => x.name).sort(), ['Chính xác', 'Rộng']);
  assert.equal(a.ads[0].title, 'Máy lọc giá tốt');
  assert.deepEqual(a.terms.map((x) => x.text), ['giá rẻ']);                       // {keyword} chưa thay → bỏ
  assert.deepEqual([a.form.start, a.form.abandon, a.form.fields[0].name, a.form.widgets[0].name], [1, 1, 'phone', 'zalo_click']);
  assert.deepEqual([a.calls.n, a.calls.answered, a.calls.missed, a.calls.sec], [2, 1, 1, 95]);
  assert.deepEqual([a.convUpload.sent, a.convUpload.skip, a.convUpload.held], [1, 1, 1]);
  assert.equal(a.convUpload.why[0].text, 'Bấm gọi dưới 5 giây');
  assert.equal(b.convUpload.notAds, 1);
  assert.deepEqual([a.gblock.nCamps, a.gblock.camps[0].used, a.gblock.missing, a.gblock.via], [2, 1, false, ['1.1.1.0/24']]);   // Google ghi /32 và dải /24
  assert.equal(a.status.key, 'blocked');
  assert.equal(b.gblock.missing, true);                                         // ghi đã chặn nhưng Google chưa có
  assert.equal(d.gcap.camps.length, 2);
  // Bộ lọc nâng cao theo thông số mới
  const f = (adv) => ipList(db, { days: 7, now, adv }).rows.map((r) => r.ip);
  assert.deepEqual(f({ flags: ['formabandon', 'called'] }), ['1.1.1.1']);
  assert.deepEqual(f({ flags: ['gmissing'] }), ['2.2.2.2']);
  assert.deepEqual(f({ adgroup: 'giá', match: 'rộng' }), ['1.1.1.1']);
  assert.match(ipListCsv(d), /Nhóm Giá/);
  // Chi tiết: theo ngày + từng phiên
  const x = await ipDetail(db, '1.1.1.1', { days: 7, now, threshold: 60 });
  assert.equal(x.daily.at(-1).ad, 2); assert.equal(x.daily.at(-1).suspect, 1);
  const s1 = x.sessions.find((s) => s.adGroup && s.term === 'giá rẻ');
  assert.deepEqual(s1.pages.map((p) => [p.path, p.sec]), [['/a', 20], ['/c', 15]]);
  assert.equal(s1.events.length, 3); assert.equal(s1.calls.length, 2); assert.equal(s1.conv[0].up, 1); assert.equal(s1.match, 'Rộng');
});

test('Lọc theo khoảng ngày tùy ý (từ ngày – đến ngày, giờ VN) cho danh sách, CSV và chi tiết', async () => {
  const { makeRange } = await import('../src/range.js');
  const db = openDb(':memory:'), now = Date.parse('2026-12-16T03:00:00Z');                   // 10:00 16/12 giờ VN
  const at = (d, h = 9) => Date.parse(`${d}T${String(h).padStart(2, '0')}:00:00+07:00`);
  const ins = db.prepare('INSERT INTO sessions (id, visitor_id, ip, gclid, started_at, last_seen_at) VALUES (?,?,?,?,?,?)');
  ins.run('a', 'v1', '1.1.1.1', 'G1', at('2026-12-01'), at('2026-12-01'));
  ins.run('b', 'v1', '1.1.1.1', 'G2', at('2026-12-10'), at('2026-12-10'));
  ins.run('c', 'v2', '2.2.2.2', null, at('2026-12-02', 23), at('2026-12-02', 23));            // 23h ngày 2 (giờ VN) vẫn thuộc ngày 2
  ins.run('d', 'v3', '3.3.3.3', null, at('2026-12-03', 0), at('2026-12-03', 0));
  db.prepare("INSERT INTO conversions (session_id, ip, name, created_at, suspicious) VALUES ('b', '1.1.1.1', 'form_submit', ?, 0)").run(at('2026-12-10'));
  const d = ipList(db, { range: makeRange('2026-12-01', '2026-12-02'), now });
  assert.deepEqual(d.rows.map((r) => r.ip).sort(), ['1.1.1.1', '2.2.2.2']);
  const a = d.rows.find((r) => r.ip === '1.1.1.1');
  assert.deepEqual([a.visits, a.adClicks, a.conv], [1, 1, 0]);                               // lượt ngày 10 và chuyển đổi ngày 10 nằm ngoài khoảng
  assert.deepEqual([d.from, d.to, d.days], ['2026-12-01', '2026-12-02', 2]);
  assert.equal(ipList(db, { range: makeRange('2026-12-03', '2026-12-10'), now }).rows.length, 2);
  const x = await ipDetail(db, '1.1.1.1', { range: makeRange('2026-12-01', '2026-12-05'), now });
  assert.equal(x.visits, 1); assert.equal(x.daily.length, 5); assert.equal(x.daily[0].date, '2026-12-01');
  assert.equal(ipList(db, { days: 30, now }).rows.length, 3);                                  // kiểu cũ ?days= vẫn chạy
});
