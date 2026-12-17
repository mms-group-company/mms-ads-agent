// 🛡 Bảo vệ nâng cao: chặn theo đối tượng, IP cấp tài khoản (PMax), chặn mã chuyển đổi, rút chuyển đổi, hồ sơ hoàn tiền, IP hết hạn, mẫu theo ngành
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { tenantStore } = await import('../src/config.js');

// ---- Giả lập Google Ads API ----
const realFetch = globalThis.fetch;
const reply = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
let calls = [], acct = [], nextId = 900, rejectIps = new Set();
globalThis.fetch = async (url, opts = {}) => {
  url = String(url);
  if (url.startsWith('http://127.0.0.1')) return realFetch(url, opts);
  if (url === 'https://oauth2.googleapis.com/token') return reply(200, { access_token: 'AT', expires_in: 3600 });
  const body = opts.body ? JSON.parse(opts.body) : {};
  calls.push({ url, body });
  if (url.includes('googleAds:searchStream')) {
    if (body.query.includes('customer_negative_criterion')) return reply(200, [{ results: acct.map((a) => ({ customerNegativeCriterion: { id: a.id, ipBlock: { ipAddress: a.ip } } })) }]);
    if (body.query.includes('FROM user_list')) return reply(200, [{ results: [{ userList: { resourceName: 'customers/1111111111/userLists/77', id: '77', sizeForSearch: '1200', sizeForDisplay: '900' } }] }]);
    return reply(200, [{ results: [] }]);
  }
  if (url.endsWith('/customerNegativeCriteria:mutate')) {
    for (const o of body.operations) {
      // Google: IP bị từ chối thì không thêm (partialFailure); IPv6 trả về dạng viết gọn, chữ thường
      if (o.create) { if (!rejectIps.has(o.create.ipBlock.ipAddress)) acct.push({ id: String(nextId++), ip: o.create.ipBlock.ipAddress.toLowerCase().replace('0:0:0:0:0:0:', ':') }); }
      else acct = acct.filter((a) => !o.remove.endsWith('/' + a.id));
    }
    return reply(200, { results: [] });
  }
  if (url.endsWith(':uploadConversionAdjustments')) return reply(200, { results: body.conversionAdjustments.map(() => ({})) });
  throw new Error('fetch không mong đợi: ' + url);
};

let server, base, db, settings, cookie = '', root;
const req = async (path, { method = 'GET', body } = {}) => {
  const r = await realFetch(base + path, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch { j = null; }
  return { r, j, t };
};
const D = 86400_000;
const flag = (ip, status, at = Date.now()) => db.prepare("INSERT OR REPLACE INTO ip_flags (ip, score, reasons, ad_clicks, sessions, first_seen, last_seen, status, decided_at, kind) VALUES (?,85,'[]',3,3,?,?,?,?,'ip')").run(ip, at, at, status, at);
const sess = (id, o) => db.prepare(`INSERT INTO sessions (id, visitor_id, ip, fingerprint, gclid, started_at, last_seen_at, fraud_score, fraud_reasons, duration_ms, device)
  VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(id, o.vid || null, o.ip || '1.1.1.1', o.fp || null, o.gclid || null, o.at || Date.now(), o.at || Date.now(), o.score || 0, JSON.stringify(o.reasons || []), o.dur || 2000, 'mobile');

before(async () => {
  db = openDb(':memory:');
  server = createServer(db, { sync: async () => {} });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  root = server.root; settings = root.settings;
  const r = await realFetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => server.close());

test('phán quyết cho t.js: IP bị chặn / thiết bị click ảo → có; khách thật & IP không chặn → không; chỉ trả có/không', async () => {
  flag('9.9.9.9', 'pushed');
  sess('a1', { vid: 'V-BAD', ip: '8.8.4.4', gclid: 'G1', score: 90 });
  sess('a2', { vid: 'V-FP', ip: '9.9.9.9', fp: 'FP1', gclid: 'G2', score: 10 });
  const pr = root.protect;
  assert.deepEqual(pr.verdict({ vid: 'x', ip: '9.9.9.9' }), { b: 1 });
  assert.deepEqual(pr.verdict({ vid: 'V-BAD', ip: '5.5.5.5' }), { b: 1 });
  assert.deepEqual(pr.verdict({ vid: 'new', fp: 'FP1', ip: '5.5.5.6' }), { b: 1 }, 'cùng thiết bị từng dùng IP bị chặn');
  assert.deepEqual(pr.verdict({ vid: 'clean', fp: 'FPX', ip: '5.5.5.7' }), { b: 0 });
  // khách thật đã để lại lead tốt → không bao giờ bị đánh dấu, kể cả IP 4G bị chặn
  db.prepare("INSERT INTO leads (visitor_id, name, phone, quality, status, created_at) VALUES ('V-REAL','A','0912345678','ok','new',?)").run(Date.now());
  assert.deepEqual(pr.verdict({ vid: 'V-REAL', ip: '9.9.9.9' }), { b: 0 });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM fraud_marks').get().n, 3);
  // qua máy chủ (công khai, cho mọi website gọi)
  const v = await realFetch(base + '/v?vid=V-BAD&fp=zz');
  assert.equal(v.headers.get('access-control-allow-origin'), '*');
  assert.deepEqual(await v.json(), { b: 1 });
});

test('t.js: có cấu hình bảo vệ (mã thẻ, Meta, chặn mã chuyển đổi); tắt hết → không chèn', async () => {
  await req('/api/protect/settings', { method: 'POST', body: { aw: 'AW-123456789', meta: true } });
  let js = (await req('/t.js')).t;
  assert.match(js, /"pg":\{"a":"AW-123456789","l":0,"m":1,"t":0,"g":1\}/);
  assert.match(js, /\/ag-fraud/); assert.match(js, /trackCustom', 'AgFraud'/);
  const bad = await req('/api/protect/settings', { method: 'POST', body: { aw: 'GTM-123' } });
  assert.equal(bad.r.status, 400); assert.match(bad.j.error, /AW-/);
  await req('/api/protect/settings', { method: 'POST', body: { audience: false, meta: false, tiktok: false, guard: false } });
  js = (await req('/t.js')).t;
  assert.ok(!js.includes('"pg"'));
  await req('/api/protect/settings', { method: 'POST', body: { audience: true, guard: true, meta: true } });
});

test('t.js chạy trong trình duyệt giả: thiết bị bị nghi → đánh dấu đối tượng Google + Meta, chặn sự kiện chuyển đổi gtag', async () => {
  const js = (await req('/t.js')).t;
  const vm = await import('node:vm');
  const sent = [], dl = [], fbq = [];
  const store = {}, ls = {};
  const win = {
    dataLayer: dl, fbq: (...a) => fbq.push(a), gtag: (...a) => sent.push(a),
    location: { href: 'https://shop.vn/?gclid=X1', search: '?gclid=X1', pathname: '/', protocol: 'https:', host: 'shop.vn' },
    sessionStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } },
    localStorage: { getItem: (k) => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); } },
    navigator: { userAgent: 'x', language: 'vi', sendBeacon: () => true }, screen: { width: 1, height: 1 }, innerWidth: 1, innerHeight: 1, scrollY: 0,
    addEventListener() {}, setTimeout: (f) => 0, setInterval: () => 0, clearInterval() {}, Date, JSON, Math, Intl, URLSearchParams, Blob: class {}, PerformanceObserver: undefined, performance: { getEntriesByType: () => [] },
    fetch: (u) => Promise.resolve({ ok: true, json: () => Promise.resolve(/\/v\?/.test(u) ? { b: 1 } : {}) }),
  };
  win.document = { currentScript: { src: 'https://ag.vn/t.js', getAttribute: () => null }, cookie: '', readyState: 'complete', referrer: '', documentElement: { scrollHeight: 1 }, body: {},
    createElement: () => ({ getContext: () => null, setAttribute() {}, style: {} }), addEventListener() {}, querySelector: () => null, head: { appendChild() {} }, visibilityState: 'visible' };
  win.window = win; win.self = win;
  vm.createContext(win);
  vm.runInContext(js, win);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(win.adsGuardBad, true);
  assert.ok(dl.some((x) => x && x.event === 'ag_fraud' && x.ag_bad === true), 'biến cho Google Tag Manager');
  assert.ok(sent.some((a) => a[0] === 'event' && a[1] === 'page_view' && /\/ag-fraud$/.test(a[2].page_location) && a[2].send_to === 'AW-123456789'), 'đánh dấu đối tượng Google');
  assert.ok(fbq.some((a) => a[0] === 'trackCustom' && a[1] === 'AgFraud'), 'sự kiện Meta');
  const before = sent.length;
  win.gtag('event', 'conversion', { send_to: 'AW-123456789/abc' });
  win.gtag('event', 'generate_lead', {});
  assert.equal(sent.length, before, 'sự kiện chuyển đổi bị chặn');
  win.gtag('event', 'scroll', {});
  assert.equal(sent.length, before + 1, 'sự kiện thường vẫn đi');
  assert.ok(Number(ls._ag_bad) > 0, 'nhớ 7 ngày, trang sau không phải hỏi lại');
});

test('IP cấp tài khoản (PMax): giữ 500 IP mới nhất, không đụng IP Sếp thêm tay — Google Ads API', async () => {
  settings.set({ 'google.clientId': 'cid', 'google.clientSecret': 'sec', 'google.refreshToken': 'RT', 'ads.developerToken': 'dev', 'ads.customerId': '1111111111' });
  db.exec('DELETE FROM ip_flags');
  const now = Date.now();
  for (let i = 0; i < 520; i++) flag(`20.0.${Math.floor(i / 250)}.${i % 250}`, 'pushed', now - i * 60_000);
  acct = [{ id: '1', ip: '7.7.7.7' }, { id: '2', ip: '7.7.7.8' }]; // Sếp thêm tay
  const pr = root.protect;
  let r = await tenantStore.run({ config: settings.target }, () => pr.syncAccountApi());
  assert.equal(r.added, 498, 'đủ 500, chừa 2 IP thêm tay');
  assert.equal(acct.length, 500);
  assert.ok(acct.some((a) => a.ip === '7.7.7.7'));
  assert.ok(acct.some((a) => a.ip === '20.0.0.0'), 'IP mới nhất');
  assert.ok(!acct.some((a) => a.ip === '20.0.2.19'), 'IP cũ nhất không vào');
  // IP mới bị chặn → đẩy IP cũ nhất do Ads Guard thêm ra, IP thêm tay vẫn giữ
  flag('30.3.3.3', 'pushed', now + 1000);
  r = await tenantStore.run({ config: settings.target }, () => pr.syncAccountApi());
  assert.equal(r.added, 1); assert.equal(r.removed, 1);
  assert.ok(acct.some((a) => a.ip === '30.3.3.3') && acct.some((a) => a.ip === '7.7.7.8'));
  const st = (await req('/api/protect')).j.account;
  assert.equal(st.total, 500); assert.equal(st.other, 2); assert.equal(st.ours, 498);
});

test('IP cấp tài khoản: không có việc thì không gọi Google (6 giờ đối chiếu 1 lần); IP bị từ chối không gửi lại mỗi 10 phút; IPv6 khớp dạng Google trả về', async () => {
  const pr = root.protect, run = (o) => tenantStore.run({ config: settings.target }, () => pr.syncAccountApi(o));
  const T = Date.now();
  // vừa đồng bộ ở test trước, không có IP mới → không gọi Google
  calls = [];
  let r = await run({ now: T });
  assert.equal(r.skipped, true); assert.equal(calls.length, 0);
  // có IP mới bị chặn → đọc 1 lần, thêm, đọc lại 1 lần
  flag('31.3.3.3', 'pushed', T + 2000);
  r = await run({ now: T });
  assert.equal(r.added, 1); assert.equal(calls.length, 3);
  // lượt sau: đã khớp → lại không gọi
  calls = [];
  assert.equal((await run({ now: T + 60_000 })).skipped, true); assert.equal(calls.length, 0);
  // quá 6 giờ → đối chiếu lại (1 lần đọc, không thêm gì)
  r = await run({ now: T + 6 * 3600_000 + 1 });
  assert.ok(!r.skipped); assert.equal(calls.length, 1);

  // Google từ chối 1 IP; IPv6 Google trả về dạng viết gọn
  db.exec('DELETE FROM ip_flags; DELETE FROM acct_ip_ours; DELETE FROM acct_ip_rejected');
  acct = []; rejectIps = new Set(['40.0.0.2']);
  flag('40.0.0.1', 'pushed', T); flag('40.0.0.2', 'pushed', T - 1000); flag('2001:DB8:0:0:0:0:0:1', 'pushed', T - 2000);
  calls = [];
  r = await run({ force: true, now: T });
  assert.equal(r.added, 2); assert.equal(r.rejected, 1); assert.equal(calls.length, 3);
  assert.match((await req('/api/protect')).j.account.error, /không nhận 1 IP/);
  // lượt sau (10 phút): IP bị từ chối không gửi lại, IPv6 được coi là đã có → không gọi Google
  calls = [];
  r = await run({ now: T + 600_000 });
  assert.equal(r.skipped, true); assert.equal(calls.length, 0);
  // đối chiếu 6 giờ: vẫn không gửi lại IP bị từ chối (chưa đủ 24 giờ), IPv6 không bị thêm trùng
  r = await run({ now: T + 7 * 3600_000 });
  assert.equal(calls.length, 1, 'chỉ 1 lần đọc, không gửi lệnh thêm');
  assert.equal(acct.length, 2);
  // sau 24 giờ: thử lại IP bị từ chối 1 lần
  rejectIps = new Set(); calls = [];
  r = await run({ now: T + 25 * 3600_000 });
  assert.equal(r.added, 1); assert.ok(calls.some((c) => c.url.endsWith('/customerNegativeCriteria:mutate')));
  assert.equal(acct.length, 3);
  assert.equal(pr.accountPlan(acct).add.length, 0);
});

test('danh sách đối tượng "click ảo": đối chiếu chiến dịch 6 giờ / lần, không phải mỗi 10 phút; đổi cài đặt → chạy ngay', async () => {
  const pr = root.protect, run = (o) => tenantStore.run({ config: settings.target }, () => pr.syncAudienceApi(o));
  const T = Date.now();
  settings.set({ _fraudListCheckAt: '0', _fraudListErr: '' });
  calls = [];
  let r = await run({ now: T });
  assert.ok(!r.skipped); assert.ok(calls.length >= 2);
  calls = [];
  r = await run({ now: T + 10 * 60_000 });
  assert.equal(r.skipped, true); assert.equal(calls.length, 0);
  r = await run({ now: T + 6 * 3600_000 + 1 });
  assert.ok(!r.skipped); assert.ok(calls.length >= 2);
  // lưu cài đặt bảo vệ → vòng sau chạy ngay
  await req('/api/protect/settings', { method: 'POST', body: { audience: true } });
  calls = [];
  r = await run({ now: T + 6 * 3600_000 + 2 });
  assert.ok(!r.skipped); assert.ok(calls.length >= 2);
});

test('rút lại chuyển đổi: lead hoá ra rác sau khi đã gửi Google → tự rút (API); Script → file theo mẫu Google', async () => {
  settings.set({ 'ads.conversionAction': 'customers/1111111111/conversionActions/55' });
  const now = Date.now();
  const ins = db.prepare("INSERT INTO conversions (session_id, ip, name, gclid, created_at, uploaded_to_ads, suspicious) VALUES (?,?,?,?,?,1,0)");
  const c1 = Number(ins.run('s-r1', '1.2.3.4', 'form_submit', 'GCL-1', now - 2 * D).lastInsertRowid);
  ins.run('s-r2', '1.2.3.5', 'form_submit', 'GCL-2', now - 2 * D);
  db.prepare("INSERT INTO leads (conv_id, name, phone, quality, status, created_at) VALUES (?, 'x', '0900000000', 'ok', 'junk', ?)").run(c1, now);
  const pr = root.protect;
  assert.equal(pr.markRetractions(), 1);
  calls = [];
  const r = await tenantStore.run({ config: settings.target }, () => pr.retractApi());
  assert.equal(r.done, 1);
  const up = calls.find((c) => c.url.endsWith(':uploadConversionAdjustments'));
  assert.equal(up.body.conversionAdjustments[0].adjustmentType, 'RETRACTION');
  assert.equal(up.body.conversionAdjustments[0].gclidDateTimePair.gclid, 'GCL-1');
  assert.equal(db.prepare('SELECT retract FROM conversions WHERE id = ?').get(c1).retract, 2);
  // chế độ Script: file tải lên tay
  db.prepare("UPDATE conversions SET retract = 1 WHERE gclid = 'GCL-2'").run();
  const csv = (await req('/api/protect/retract.csv')).t;
  assert.match(csv, /^Parameters:TimeZone=Asia\/Ho_Chi_Minh\nGoogle Click ID,Conversion Name,Conversion Time,Adjustment Time,Adjustment Type/);
  assert.match(csv, /GCL-2,.*,RETRACT,,/);
  const d = await req('/api/protect/retract-done', { method: 'POST', body: {} });
  assert.equal(d.j.n, 1);
});

test('hồ sơ đòi hoàn tiền: tổng hợp click ảo, so với Google đã tự loại, CSV chi tiết, nội dung gửi Google', async () => {
  const now = Date.now(), day = new Date(now + 7 * 3600_000).toISOString().slice(0, 10);
  db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, clicks, cost, invalid_clicks) VALUES (?, '1', 'Search A', 100, 500000, 1)").run(day);
  db.prepare("INSERT INTO gclid_map (gclid, date, campaign_id, campaign_name, keyword) VALUES ('GR1', ?, '1', 'Search A', 'nha khoa')").run(day);
  sess('r1', { ip: '6.6.6.6', gclid: 'GR1', score: 90, reasons: ['Click quảng cáo rồi thoát < 3 giây'] });
  sess('r2', { ip: '6.6.6.6', gclid: 'GR2', score: 80 });
  sess('r3', { ip: '6.6.6.7', gclid: 'GR3', score: 20 });
  const { j } = await req('/api/protect/refund?days=7');
  assert.ok(j.clicks >= 2); assert.equal(j.googleInvalid, 1); assert.equal(j.cpc, 5000);
  assert.match(j.text, /điều tra và hoàn tiền/);
  const csv = (await req('/api/protect/refund.csv?days=7')).t;
  assert.match(csv, /"6\.6\.6\.6","GR1","Search A","nha khoa"/);
  assert.ok(!csv.includes('GR3'), 'click bình thường không vào hồ sơ');
});

test('IP tự hết hạn (Script): IP chặn quá N ngày, không còn click → xếp lệnh gỡ; gỡ xong thì xoá đề xuất cũ để phát hiện lại', async () => {
  settings.set({ 'ads.developerToken': '', _scriptVersion: '14', _scriptLastAt: String(Date.now()) });
  const now = Date.now();
  db.exec("DELETE FROM ip_flags; DELETE FROM ip_unblock_queue; DELETE FROM ads_ip_blocks");
  flag('40.0.0.1', 'pushed', now - 40 * D); flag('40.0.0.2', 'pushed', now - 5 * D); flag('40.0.0.3', 'pushed', now - 40 * D);
  sess('e3', { ip: '40.0.0.3', gclid: 'GE3', at: now - 3 * D }); // còn click → giữ
  for (const ip of ['40.0.0.1', '40.0.0.2', '40.0.0.3']) db.prepare("INSERT INTO ads_ip_blocks (campaign_id, campaign_name, channel, status, ip, criterion_id, seen_at) VALUES ('1','S','SEARCH','ENABLED',?,?,?)").run(ip, ip.split('.').pop(), now);
  await req('/api/protect/settings', { method: 'POST', body: { expiryDays: 30 } });
  const r = await tenantStore.run({ config: settings.target }, () => root.protect.expireTick());
  assert.equal(r.queued, 1);
  const q = db.prepare("SELECT id, ip, by FROM ip_unblock_queue WHERE status = 'queued'").all();
  assert.deepEqual(q.map((x) => x.ip), ['40.0.0.1']); assert.equal(q[0].by, 'Hết hạn tự gỡ');
  const { applyUnblockResults } = await import('../src/ipblocks.js');
  applyUnblockResults(db, [{ id: q[0].id, ok: true, removed: ['1'] }]);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM ip_flags WHERE ip = '40.0.0.1'").get().n, 0);
});

test('mẫu theo ngành: đổi ngưỡng nghi ngờ / tự chặn / chặn dải / IP hết hạn', async () => {
  const r = await req('/api/protect/preset', { method: 'POST', body: { key: 'shop' } });
  assert.match(r.j.message, /Bán hàng online/);
  assert.equal(settings.get('fraudThreshold'), '65'); assert.equal(settings.get('autoApproveScore'), '95'); assert.equal(settings.get('blockRanges'), '0');
  assert.equal(r.j.status.current.threshold, 65); assert.equal(r.j.status.current.ranges, false);
  assert.equal(r.j.status.cfg.expiryDays, 30); assert.equal(r.j.status.cfg.preset, 'shop');
  assert.equal((await req('/api/protect/preset', { method: 'POST', body: { key: 'nope' } })).r.status, 400);
});

test('Google Ads Script bản 14 (giả lập): IP cấp tài khoản + tạo & loại trừ đối tượng click ảo', async () => {
  settings.set({ 'ads.developerToken': '' });
  const code = root.adsScript.code(base);
  db.exec("DELETE FROM ip_flags; DELETE FROM acct_ip_ours");
  for (let i = 0; i < 3; i++) flag(`50.0.0.${i}`, 'pushed', Date.now() - i * 1000);
  db.prepare("INSERT INTO acct_ip_ours (ip, id, added_at) VALUES ('60.0.0.1', '77', 1)").run(); // Ads Guard thêm trước đây, nay không còn chặn → gỡ
  const out = await new Promise((resolve, reject) => {
    const w = new Worker(`
      const { workerData, parentPort } = require('node:worker_threads');
      const vm = require('node:vm'); const { execFileSync } = require('node:child_process');
      let acct = [['60.0.0.1', '77'], ['7.7.7.7', '78']], lists = [], crit = [], ops = [];
      const iter = (arr) => { let i = 0; return { hasNext: () => i < arr.length, next: () => arr[i++] }; };
      const ok = (rn) => ({ isSuccessful: () => true, getErrorMessages: () => [], getResourceName: () => rn || '' });
      const sandbox = { Logger: { log() {} }, Utilities: { formatDate: (d) => d.toISOString().slice(0, 10) },
        PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty: () => {} }) },
        UrlFetchApp: { fetch(url, opt) { const a = ['-s', '-w', '\\n%{http_code}', '-X', opt.method.toUpperCase(), url];
          if (opt.payload) a.push('-H', 'content-type: application/json', '--data-binary', '@-');
          const o = execFileSync('curl', a, { encoding: 'utf8', input: opt.payload || '' }); const i = o.lastIndexOf('\\n'); return { getResponseCode: () => Number(o.slice(i + 1)), getContentText: () => o.slice(0, i) }; } },
        AdsApp: { currentAccount: () => ({ getTimeZone: () => 'Asia/Ho_Chi_Minh', getCustomerId: () => '123-456-7890', getName: () => 'Shop' }),
          search(q) {
            if (q.includes('customer_negative_criterion')) return iter(acct.map(([ip, id]) => ({ customerNegativeCriterion: { id, ipBlock: { ipAddress: ip } } })));
            if (q.includes('FROM user_list')) return iter(lists.map((l) => ({ userList: l })));
            if (q.includes("campaign_criterion.type = 'USER_LIST'")) return iter(crit);
            if (q.includes('FROM campaign ')) return iter([{ campaign: { resourceName: 'customers/1234567890/campaigns/1', advertisingChannelType: 'SEARCH' } }, { campaign: { resourceName: 'customers/1234567890/campaigns/2', advertisingChannelType: 'PERFORMANCE_MAX' } }]);
            return iter([]); },
          mutate(op) { ops.push(op); if (op.userListOperation) lists.push({ resourceName: 'customers/1234567890/userLists/5', sizeForSearch: 0, sizeForDisplay: 120 }); return ok(); },
          mutateAll(list) { return list.map((op) => { ops.push(op); const o = op.customerNegativeCriterionOperation;
            if (o && o.create) acct.push([o.create.ipBlock.ipAddress, String(100 + acct.length)]);
            if (o && o.remove) acct = acct.filter((a) => !o.remove.endsWith('/' + a[1]));
            if (op.campaignCriterionOperation) crit.push({ campaign: { resourceName: op.campaignCriterionOperation.create.campaign }, campaignCriterion: { userList: op.campaignCriterionOperation.create.userList } });
            return ok(); }); } } };
      vm.createContext(sandbox);
      vm.runInContext(workerData.code + '\\nsyncAccountIps(); syncAudience(); syncAudience();', sandbox);
      parentPort.postMessage(JSON.parse(JSON.stringify({ acct, ops })));`, { eval: true, workerData: { code } });
    w.on('message', resolve); w.on('error', reject);
  });
  assert.deepEqual(out.acct.map((a) => a[0]).sort(), ['50.0.0.0', '50.0.0.1', '50.0.0.2', '7.7.7.7']);
  const ul = out.ops.find((o) => o.userListOperation).userListOperation.create;
  assert.equal(ul.name, 'Ads Guard - Click ảo');
  assert.equal(ul.ruleBasedUserList.flexibleRuleUserList.inclusiveOperands[0].rule.ruleItemGroups[0].ruleItems[0].stringRuleItem.value, 'ag-fraud');
  const ex = out.ops.filter((o) => o.campaignCriterionOperation);
  assert.equal(ex.length, 1, 'chỉ loại trừ ở chiến dịch Search (PMax không hỗ trợ), lần chạy sau không thêm trùng');
  assert.equal(ex[0].campaignCriterionOperation.create.negative, true);
  const st = (await req('/api/protect')).j;
  assert.equal(st.account.total, 4); assert.equal(st.account.ours, 3); assert.equal(st.account.other, 1);
  assert.equal(st.audience.size, 120); assert.equal(st.audience.camps, 1);
});

test('trang 🛡 Bảo vệ + quyền: chỉ người sửa Ads được đổi cài đặt / tải hồ sơ', async () => {
  const p = await req('/protect');
  assert.equal(p.r.status, 200); for (const id of ['sAudience', 'sAccount', 'sClean', 'sExpiry', 'sRefund', 'preset']) assert.ok(p.t.includes(`id="${id}"`), id);
  const { permFor } = await import('../src/roles.js');
  assert.equal(permFor('GET', '/api/protect'), 'dashboard.view');
  assert.equal(permFor('POST', '/api/protect/settings'), 'ads.edit');
  assert.equal(permFor('GET', '/api/protect/refund.csv'), 'ads.edit');
  const { LISTS } = await import('../src/audience.js');
  assert.ok(LISTS.spam, 'danh sách Customer Match người gửi lead rác');
});
