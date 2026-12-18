// Nâng cấp chống click ảo: chấm lại IP chờ duyệt, tự gỡ IP dùng chung, tiền mất theo giá click chiến dịch (trừ phần Google đã loại),
// tỉ lệ chặn nhầm, ghi click trên máy chủ qua mẫu theo dõi (click không tới trang).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.EXPECTED_TIMEZONES = 'Asia/Ho_Chi_Minh';
process.env.FRAUD_THRESHOLD = '60';
const { openDb } = await import('../src/db.js');
const { makeCollector } = await import('../src/collector.js');
const { config } = await import('../src/config.js');
const { evaluateIp, rescorePending } = await import('../src/fraud.js');
const { clickMoney } = await import('../src/wasted.js');
const { makeSettings } = await import('../src/settings.js');
const { makeProtect } = await import('../src/protect.js');
const { redirectTarget, recordClick, allowedHosts, landingStats, _resetHostCache } = await import('../src/clicklog.js');
const { createServer } = await import('../src/server.js');

const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36';
const D = 86400_000;
const vnDate = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
function bounces(c, ip, n, t0) {
  for (let i = 0; i < n; i++) {
    const sid = `${ip}-${i}`;
    c.handle({ type: 'pv', sid, pid: sid, vid: 'V' + sid, url: 'https://x.vn/?gclid=G' + sid, gclid: 'G' + sid, timezone: 'Asia/Ho_Chi_Minh', language: 'vi', screen: '412x915', fingerprint: 'fp' + ip }, { ip, userAgent: UA }, t0 + i * 60_000);
    c.handle({ type: 'end', sid, pid: sid, duration_ms: 1200 }, { ip, userAgent: UA }, t0 + i * 60_000 + 1500);
  }
}
const protectOf = (db, notify) => makeProtect({ db, settings: makeSettings(db), ipBlocks: null, adsScript: null, notify });

test('2. IP chờ duyệt được chấm lại theo bộ điểm hiện tại; click cũ trôi khỏi 24 giờ KHÔNG làm IP tự hết nghi', () => {
  const db = openDb(':memory:'), c = makeCollector(db), t0 = Date.now() - 3 * 3600_000;
  bounces(c, '1.1.1.1', 5, t0); bounces(c, '2.2.2.2', 5, t0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM ip_flags WHERE status = 'pending'").get().n, 2);
  // 3 ngày sau, bộ điểm không đổi → vẫn chờ duyệt (chấm lại đúng khung đã làm IP bị nghi)
  assert.deepEqual(rescorePending(db, Date.now() + 3 * D).dropped, []);
  // Thêm 1 IP vào danh sách không chặn + nâng ngưỡng → IP kia không còn đủ điểm
  const thr = config.fraudThreshold, wl = config.whitelistIps;
  config.whitelistIps = new Set(['1.1.1.1']);
  try {
    const r = rescorePending(db);
    assert.deepEqual(r.dropped, ['1.1.1.1']);
    config.fraudThreshold = 101; // trên mức tối đa → không IP nào còn đủ điểm
    assert.deepEqual(rescorePending(db).dropped, ['2.2.2.2']);
  } finally { config.fraudThreshold = thr; config.whitelistIps = wl; }
  // IP đã có quyết định (đã duyệt / đã chặn) không bị đụng tới
  bounces(c, '3.3.3.3', 5, t0);
  db.prepare("UPDATE ip_flags SET status = 'pushed' WHERE ip = '3.3.3.3'").run();
  config.fraudThreshold = 101; // trên mức tối đa → không IP nào còn đủ điểm
  try { rescorePending(db); } finally { config.fraudThreshold = thr; }
  assert.equal(db.prepare("SELECT status FROM ip_flags WHERE ip = '3.3.3.3'").get().status, 'pushed');
});

test('3. IP dùng chung tự gỡ chặn sau 3 ngày kể từ lần cuối bị nghi (kể cả khi tắt tự gỡ IP thường)', () => {
  const db = openDb(':memory:'), p = protectOf(db), now = Date.now();
  const flag = db.prepare("INSERT INTO ip_flags (ip, score, reasons, status, kind, shared, decided_at, last_seen) VALUES (?, 80, '[]', 'pushed', 'ip', ?, ?, ?)");
  const block = db.prepare("INSERT INTO ads_ip_blocks (campaign_id, campaign_name, channel, status, ip, criterion_id, seen_at) VALUES ('1','C','SEARCH','ENABLED',?, '9', ?)");
  flag.run('27.64.0.1', 6, now - 5 * D, now - 4 * D); block.run('27.64.0.1', now);   // dùng chung, hết nghi 4 ngày → gỡ
  flag.run('27.64.0.2', 6, now - 5 * D, now - 1 * D); block.run('27.64.0.2', now);   // dùng chung, vừa bị nghi hôm qua → giữ
  flag.run('9.9.9.9', 0, now - 50 * D, now - 50 * D); block.run('9.9.9.9', now);     // IP thường, tự gỡ IP thường đang tắt → giữ
  assert.deepEqual(p.expireCandidates(now), ['27.64.0.1']);
  p.save({ sharedExpiryDays: 0 });
  assert.deepEqual(p.expireCandidates(now), []);
  assert.throws(() => p.save({ sharedExpiryDays: 200 }), /0 .* 90/);
});

test('4+5. Tiền mất: giá click theo chiến dịch-ngày, trừ phần Google đã tự loại', () => {
  const db = openDb(':memory:'), d = vnDate(Date.now() - D), t = Date.parse(d + 'T10:00:00+07:00');
  const ads = db.prepare('INSERT INTO ads_daily (date, campaign_id, campaign_name, clicks, cost, invalid_clicks) VALUES (?,?,?,?,?,?)');
  ads.run(d, 'A', 'Niềng răng', 10, 500_000, 1);   // CPC 50k, Google đã loại 1
  ads.run(d, 'B', 'Thương hiệu', 10, 100_000, 0);  // CPC 10k
  const map = db.prepare('INSERT INTO gclid_map (gclid, date, campaign_id) VALUES (?,?,?)');
  for (const g of ['a1', 'a2', 'a3']) map.run(g, d, 'A');
  map.run('b1', d, 'B');
  const m = clickMoney(db, [...['a1', 'a2', 'a3', 'b1'].map((g) => ({ gclid: g, t })), { gclid: null, t }], { from: d, to: d });
  assert.equal(m.raw, 3 * 50_000 + 10_000 + 30_000, 'click không rõ chiến dịch: giá TB ngày = 600k / 20');
  assert.equal(m.extraClicks, 4);
  assert.equal(m.extra, 2 * 50_000 + 10_000 + 30_000);
  assert.equal(m.googleInvalid, 1); assert.equal(m.googleInvalidValue, 50_000);
});

test('6. Tỉ lệ chặn nhầm: IP / thiết bị bị đánh dấu mà sau đó ra khách tốt; báo Telegram khi vượt mức', async () => {
  const db = openDb(':memory:'), now = Date.now(), sent = [];
  const p = protectOf(db, async (t) => { sent.push(t); });
  const flag = db.prepare("INSERT INTO ip_flags (ip, score, reasons, status, kind, first_seen, decided_at) VALUES (?, 80, '[]', 'pushed', 'ip', ?, ?)");
  for (let i = 0; i < 10; i++) flag.run(`8.8.8.${i}`, now - 5 * D, now - 5 * D);
  const lead = db.prepare("INSERT INTO leads (ip, visitor_id, name, created_at, quality, status) VALUES (?,?,?,?,?,?)");
  lead.run('8.8.8.1', null, 'A', now - 2 * D, 'ok', 'won');
  lead.run('8.8.8.2', null, 'B', now - 2 * D, 'ok', 'new');
  lead.run('8.8.8.3', null, 'C', now - 2 * D, 'spam', 'new');      // rác → không tính
  lead.run('8.8.8.4', null, 'D', now - 9 * D, 'ok', 'new');        // trước khi bị gắn cờ → không tính
  db.prepare('INSERT INTO fraud_marks (vid, at, reason) VALUES (?,?,?)').run('VX', now - 3 * D, 'x');
  lead.run(null, 'VX', 'E', now - 1 * D, 'ok', 'new');
  const a = p.accuracy(30, now);
  assert.equal(a.ips.flagged, 10); assert.equal(a.ips.wrong, 2);
  assert.equal(a.devices.marked, 1); assert.equal(a.devices.wrong, 1);
  assert.equal(Math.round(a.rate * 100), 27);
  assert.equal(a.ips.list[0].ip, '8.8.8.1', 'IP có đơn chốt lên đầu');
  assert.ok(await p.accuracyAlert(now)); assert.equal(sent.length, 1); assert.match(sent[0], /chặn nhầm 27,?\.?3?%|chặn nhầm 27/);
  assert.equal(await p.accuracyAlert(now + D), null, 'tối đa 1 lần / 7 ngày');
});

test('1. Mẫu theo dõi: chỉ chuyển tới tên miền đã biết, chuyển tiếp gclid, ghi click; click không tới trang bị chấm điểm', () => {
  const db = openDb(':memory:'), settings = makeSettings(db), c = makeCollector(db), now = Date.now();
  assert.equal(allowedHosts(db, settings).size, 0);
  assert.match(redirectTarget(new URLSearchParams('u=https://evil.com/&gclid=X'), allowedHosts(db, settings)).error, /chưa được phép/);
  settings.set({ clickHosts: 'nhakhoa.vn' }); _resetHostCache(db);
  assert.match(redirectTarget(new URLSearchParams('u=javascript:alert(1)'), allowedHosts(db, settings)).error, /http/);
  const t = redirectTarget(new URLSearchParams('u=' + encodeURIComponent('https://www.nhakhoa.vn/nieng-rang?utm_source=google') + '&gclid=GX1'), allowedHosts(db, settings));
  assert.equal(t.dest, 'https://www.nhakhoa.vn/nieng-rang?utm_source=google&gclid=GX1');
  assert.equal(t.ids.gclid, 'GX1');

  // 1 click tới trang (có phiên t.js), 5 click từ 1 IP không bao giờ tới trang
  recordClick(db, { ids: { gclid: 'OK1', gbraid: null, wbraid: null }, host: 'nhakhoa.vn', url: 'u', ip: '4.4.4.4', userAgent: UA }, now - 3600_000);
  c.handle({ type: 'pv', sid: 'ok', pid: 'ok', vid: 'V', url: 'https://nhakhoa.vn/?gclid=OK1', gclid: 'OK1', language: 'vi', screen: '1x1' }, { ip: '4.4.4.4', userAgent: UA }, now - 3600_000 + 2000);
  for (let i = 0; i < 5; i++) recordClick(db, { ids: { gclid: 'BOT' + i, gbraid: null, wbraid: null }, host: 'nhakhoa.vn', url: 'u', ip: '6.6.6.6', userAgent: 'curl/8' }, now - 3600_000 + i * 600_000);
  assert.equal(recordClick(db, { ids: { gclid: 'BOT0', gbraid: null, wbraid: null }, host: 'nhakhoa.vn', url: 'u', ip: '6.6.6.6' }, now), false, 'cùng click gọi 2 lần → ghi 1');
  const s = landingStats(db, 7, now);
  assert.equal(s.clicks, 6); assert.equal(s.landed, 1); assert.equal(s.ghost, 5);
  assert.deepEqual(s.topIps.map((x) => ({ ...x })), [{ ip: '6.6.6.6', n: 5 }]);

  const e = evaluateIp(db, '6.6.6.6', now);
  assert.ok(e.hits.includes('no_land')); assert.ok(e.hits.includes('clicks_mid'));
  assert.ok(e.score >= 60);
  // IP chỉ có click không tới trang (không có phiên t.js) → quét định kỳ đề xuất chặn
  c.sweep(now);
  assert.equal(db.prepare("SELECT status FROM ip_flags WHERE ip = '6.6.6.6'").get()?.status, 'pending');
  assert.ok(!db.prepare("SELECT 1 FROM ip_flags WHERE ip = '4.4.4.4'").get());
});

let server;
after(() => server?.close());
test('1. /r: chuyển hướng 302 tới trang thật và ghi click; tên miền lạ → 400, không ghi', async () => {
  const db = openDb(':memory:');
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  // Phiên t.js tự gửi (không có click Google xác nhận) KHÔNG mở được /r — chống chuyển hướng mở
  db.prepare("INSERT INTO sessions (id, ip, landing_url, started_at, last_seen_at, gclid) VALUES ('x', '9.9.9.9', 'https://lua-dao.vn/', ?, ?, 'FAKE')").run(Date.now(), Date.now());
  db.prepare("INSERT INTO sessions (id, ip, landing_url, started_at, last_seen_at, gclid) VALUES ('s', '1.1.1.1', 'https://shop.vn/', ?, ?, 'GOK')").run(Date.now(), Date.now());
  db.prepare("INSERT INTO gclid_map VALUES ('GOK', '2026-12-16', '11', 'CD', 'Nhóm', 'kw', 'BROAD')").run();
  const r = await fetch(`${base}/r?u=${encodeURIComponent('https://shop.vn/sp?a=1')}&gclid=GG9`, { redirect: 'manual' });
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), 'https://shop.vn/sp?a=1&gclid=GG9');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM ad_clicks WHERE gclid = 'GG9'").get().n, 1);
  const bad = await fetch(`${base}/r?u=${encodeURIComponent('https://lua-dao.vn/')}&gclid=GG8`, { redirect: 'manual' });
  assert.equal(bad.status, 400);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM ad_clicks WHERE gclid = 'GG8'").get().n, 0);
});

test('1b. Tự gán mẫu theo dõi: chặn khi máy chủ không phải https công khai, thiếu tên miền trang đích, hoặc đang có mẫu khác', async () => {
  const { templatePlan, finalUrlHosts, isOurTemplate } = await import('../src/clicklog.js');
  const ours = 'https://t.nhakhoa.vn/c/nhakhoa/r?u={lpurl}', hosts = new Set(['nhakhoa.vn']);
  assert.match(templatePlan({ ours: 'http://localhost:8080/r?u={lpurl}', hosts }).error, /https công khai/);
  assert.match(templatePlan({ ours: 'https://192.168.1.5/r?u={lpurl}', hosts }).error, /https công khai/);
  const miss = templatePlan({ ours, hosts, finalHosts: ['www.nhakhoa.vn', 'landing.khac.vn'] });
  assert.deepEqual(miss.missing, ['landing.khac.vn']);
  assert.deepEqual(templatePlan({ ours, hosts, finalHosts: ['www.nhakhoa.vn'] }), { ok: true, set: ours, previous: '' });
  assert.deepEqual(templatePlan({ ours, hosts, current: ours }), { ok: true, unchanged: true });
  const other = templatePlan({ ours, hosts, current: 'https://tracker.khac.com/?url={lpurl}' });
  assert.equal(other.conflict, true); assert.equal(other.ok, false);
  assert.deepEqual(templatePlan({ ours, hosts, current: 'https://tracker.khac.com/?url={lpurl}', force: true }), { ok: true, set: ours, previous: 'https://tracker.khac.com/?url={lpurl}' });
  assert.equal(templatePlan({ ours, hosts, current: 'https://cu.mms.vn/r?u={lpurl}' }).ok, true, 'mẫu Ads Guard cũ (đổi tên miền máy chủ) → cập nhật, không hỏi');
  assert.ok(isOurTemplate(ours)); assert.ok(!isOurTemplate('https://x/?u={lpurl}'));
  // Chính sách Google: mẫu theo dõi trên tên miền khác trang đích = trình theo dõi chưa chứng nhận → quảng cáo bị chặn
  const { siteOf, trackingTemplate } = await import('../src/clicklog.js');
  assert.equal(siteOf('www.sanwu.vn'), 'sanwu.vn'); assert.equal(siteOf('t.shop.com.vn'), 'shop.com.vn'); assert.equal(siteOf('a.b.example.co.uk'), 'example.co.uk');
  const shared = 'https://ads.mmsgroup.vn/r?u={lpurl}';
  const bad = templatePlan({ ours: shared, hosts: new Set(['sanwu.vn']), finalHosts: ['sanwu.vn'] });
  assert.equal(bad.ok, false); assert.equal(bad.policy, true); assert.deepEqual(bad.foreign, ['sanwu.vn']);
  assert.match(bad.error, /Chưa được chứng nhận/); assert.match(bad.error, /t\.sanwu\.vn/);
  const own = trackingTemplate('https://ads.mmsgroup.vn', '/c/sanwu', 't.sanwu.vn');
  assert.equal(own, 'https://t.sanwu.vn/c/sanwu/r?u={lpurl}');
  assert.equal(templatePlan({ ours: own, hosts: new Set(['sanwu.vn', 'landing.sanwu.vn']), finalHosts: ['www.sanwu.vn', 'landing.sanwu.vn'] }).ok, true);
  assert.match(templatePlan({ ours: own, hosts: new Set(['sanwu.vn', 'khac.vn']), finalHosts: ['sanwu.vn', 'khac.vn'] }).error, /nhiều website/);
  const db = openDb(':memory:');
  db.prepare("INSERT INTO ads_ad_groups (ad_group_id, ad_group_name, campaign_id, campaign_name, final_url) VALUES ('1','A','1','C','https://www.nhakhoa.vn/a'), ('2','B','1','C','https://nhakhoa.vn/b')").run();
  assert.deepEqual(finalUrlHosts(db), ['nhakhoa.vn']);
});
