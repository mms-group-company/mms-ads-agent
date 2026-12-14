// Gỡ chặn IP: (1) chỉ trong phạm vi chiến dịch của dự án khi ads.ipScope = own (API + Script, gỡ từng IP / gỡ tất cả / tự động);
// (2) lệnh gỡ tự động lỗi tạm thời / gỡ được 1 phần → thử lại, không báo "đã gỡ" trước khi Google Ads xác nhận, khởi động lại không mất.
// Tài khoản Google Ads giả lập có trạng thái: 2 chiến dịch A (11, thuộc dự án) và B (22, dự án khác) trong cùng 1 tài khoản.
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { makeSettings } = await import('../src/settings.js');
const { makeIpBlocks, planRotation, queuedUnblocks, applyUnblockResults, UNBLOCK_MAX_TRIES } = await import('../src/ipblocks.js');
const { repairEdgeData } = await import('../src/edgerepair.js');

const realFetch = globalThis.fetch;
const reply = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
let account = [], failCalls = 0, failCamp = null, mutateCalls = 0;
const CID = '1111111111';
globalThis.fetch = async (url, opts = {}) => {
  url = String(url);
  if (url === 'https://oauth2.googleapis.com/token') return reply(200, { access_token: 'AT', expires_in: 3600 });
  if (url.includes('googleAds:searchStream')) {
    const q = JSON.parse(opts.body).query;
    if (q.includes("campaign_criterion.type = 'IP_BLOCK'")) return reply(200, [{ results: account.map((b) => ({ campaign: { id: b.c, name: 'Search ' + b.c, advertisingChannelType: 'SEARCH', status: 'ENABLED' }, campaignCriterion: { criterionId: b.k, ipBlock: { ipAddress: b.ip } } })) }]);
    return reply(200, [{ results: [] }]);
  }
  if (url.endsWith('/campaignCriteria:mutate')) {
    mutateCalls++;
    const names = JSON.parse(opts.body).operations.map((o) => o.remove);
    if (failCalls > 0) { failCalls--; return reply(503, { error: { code: 503, message: 'UNAVAILABLE: thử lại sau', status: 'UNAVAILABLE' } }); }
    if (failCamp && names.some((n) => n.includes(`/campaignCriteria/${failCamp}~`))) return reply(400, { error: { code: 400, message: 'INTERNAL_ERROR', status: 'INVALID_ARGUMENT' } });
    account = account.filter((b) => !names.includes(`customers/${CID}/campaignCriteria/${b.c}~${b.k}`));
    return reply(200, { results: names.map((n) => ({ resourceName: n })) });
  }
  throw new Error('fetch không mong đợi: ' + url);
};
after(() => { globalThis.fetch = realFetch; });

let db, settings, scriptOn = false;
const adsScript = { status: () => ({ connected: scriptOn }) };
const flag = (ip, status = 'pushed') => db.prepare("INSERT OR REPLACE INTO ip_flags (ip, score, reasons, ad_clicks, sessions, first_seen, last_seen, status, decided_at) VALUES (?,85,'[]',1,1,?,?,?,?)").run(ip, Date.now(), Date.now(), status, Date.now());
const st = (ip) => db.prepare('SELECT status, push_result FROM ip_flags WHERE ip = ?').get(ip);
const inAcc = (c) => account.filter((b) => b.c === c).map((b) => b.ip).sort();
const API = { 'google.clientId': 'cid', 'google.clientSecret': 'sec', 'google.refreshToken': 'RT', 'ads.developerToken': 'dev', 'ads.customerId': CID, 'ads.mode': '' };
const NOAPI = { 'google.clientId': '', 'google.clientSecret': '', 'google.refreshToken': '', 'ads.developerToken': '', 'ads.customerId': '' };

beforeEach(() => {
  db = openDb(':memory:'); settings = makeSettings(db);
  settings.set({ ...API, 'ads.campaigns': '11', 'ads.ipScope': 'own' });
  scriptOn = false; failCalls = 0; failCamp = null; mutateCalls = 0;
  let k = 100;
  account = [];
  for (const ip of ['1.1.1.1', '2.2.2.2', '3.3.3.3']) for (const c of ['11', '22']) account.push({ c, k: String(k++), ip });
});

// ---------- (1) Phạm vi ----------
test('Phạm vi own (API): gỡ từng IP, gỡ tất cả, gỡ tự động chỉ ở chiến dịch A; chiến dịch B giữ nguyên', async () => {
  const ib = makeIpBlocks({ db, settings, adsScript });
  assert.equal(ib.mode(), 'api');
  await ib.refresh();
  flag('1.1.1.1'); flag('2.2.2.2');
  let r = await ib.unblock({ ips: ['1.1.1.1'], by: 'admin' });
  assert.equal(r.done, 1);
  assert.deepEqual(inAcc('11'), ['2.2.2.2', '3.3.3.3']);
  assert.deepEqual(inAcc('22'), ['1.1.1.1', '2.2.2.2', '3.3.3.3'], 'B giữ nguyên');
  assert.equal(st('1.1.1.1').status, 'rejected', 'hết chặn trong phạm vi dự án → Bỏ qua');
  // Gỡ ở chiến dịch ngoài phạm vi → từ chối
  r = await ib.unblock({ ips: ['2.2.2.2'], campaignId: '22' });
  assert.equal(r.ok, false); assert.deepEqual(inAcc('22'), ['1.1.1.1', '2.2.2.2', '3.3.3.3']);
  // Gỡ tự động (lệnh bền: hết hạn / chấm lại / IP trung gian)
  r = await ib.unblock({ ips: ['2.2.2.2'], by: 'Hết hạn tự gỡ', durable: true });
  assert.equal(r.done, 1); assert.deepEqual(inAcc('11'), ['3.3.3.3']); assert.equal(inAcc('22').length, 3);
  // Gỡ tất cả
  r = await ib.unblockAll({ by: 'admin' });
  assert.equal(r.ok, true);
  assert.deepEqual(inAcc('11'), []);
  assert.deepEqual(inAcc('22'), ['1.1.1.1', '2.2.2.2', '3.3.3.3'], 'gỡ tất cả không đụng B');
  r = await ib.unblockAll({ campaignId: '22' });
  assert.equal(r.ok, false); assert.equal(inAcc('22').length, 3);
});

test('Phạm vi account (API): gỡ ở mọi chiến dịch như trước', async () => {
  settings.set({ 'ads.ipScope': 'account' });
  const ib = makeIpBlocks({ db, settings, adsScript });
  await ib.refresh();
  await ib.unblock({ ips: ['1.1.1.1'] });
  assert.deepEqual(inAcc('11'), ['2.2.2.2', '3.3.3.3']); assert.deepEqual(inAcc('22'), ['2.2.2.2', '3.3.3.3']);
  await ib.unblockAll({});
  assert.equal(account.length, 0);
});

test('Phạm vi own: tự xoay vòng chỉ xét và gỡ ở chiến dịch của dự án', () => {
  const old = Date.now() - 60 * 86400_000, ins = db.prepare("INSERT INTO ads_ip_blocks (campaign_id, campaign_name, channel, status, ip, criterion_id, seen_at, first_seen) VALUES (?,?,'SEARCH','ENABLED',?,?,?,?)");
  for (let i = 0; i < 500; i++) ins.run('22', 'B', `9.0.${Math.floor(i / 250)}.${i % 250}`, String(5000 + i), Date.now(), old); // B đầy 500 IP cũ
  for (let i = 0; i < 3; i++) ins.run('11', 'A', `9.0.${Math.floor(i / 250)}.${i % 250}`, String(9000 + i), Date.now(), old); // A có 3 IP (cũng ở B)
  const p = planRotation(db, ['7.7.7.7']);
  assert.deepEqual(p.remove, [], 'B đầy nhưng không thuộc dự án → không gỡ IP nào');
  assert.equal(p.ok, true);
  settings.set({ 'ads.ipScope': 'account' });
  assert.ok(planRotation(db, ['7.7.7.7']).remove.length >= 1, 'chế độ toàn tài khoản vẫn xoay vòng ở B');
});

test('Phạm vi own (Script): lệnh "mọi chiến dịch", "gỡ tất cả" và lệnh cũ trong hàng chờ → chỉ chiến dịch A; Script nhận phạm vi', async () => {
  settings.set({ ...NOAPI, _scriptKey: 'k'.repeat(32), _scriptLastAt: String(Date.now()), _scriptVersion: '18' });
  scriptOn = true;
  const ib = makeIpBlocks({ db, settings, adsScript });
  assert.equal(ib.mode(), 'script');
  const { saveIpBlocks } = await import('../src/ipblocks.js');
  saveIpBlocks(db, settings, account.map((b) => ({ campaign_id: b.c, campaign_name: 'S' + b.c, channel: 'SEARCH', status: 'ENABLED', ip: b.ip, criterion_id: b.k })), 'script');
  flag('1.1.1.1');
  await ib.unblock({ ips: ['1.1.1.1'], by: 'admin' });
  let items = queuedUnblocks(db, 18);
  assert.deepEqual(items.map((x) => [x.ip, x.campaign_id]), [['1.1.1.1', '11']]);
  // Lệnh cũ (trước bản sửa) "mọi chiến dịch" còn trong hàng chờ → tách theo chiến dịch của dự án khi Script lấy lệnh
  db.prepare("INSERT INTO ip_unblock_queue (ip, campaign_id, status, by, created_at) VALUES ('2.2.2.2', NULL, 'queued', 'cũ', ?)").run(Date.now());
  items = queuedUnblocks(db, 18);
  assert.deepEqual(items.filter((x) => x.ip === '2.2.2.2').map((x) => x.campaign_id), ['11']);
  // Gỡ tất cả → lệnh "*" cho từng chiến dịch của dự án
  await ib.unblockAll({ by: 'admin' });
  items = queuedUnblocks(db, 18);
  assert.deepEqual(items.filter((x) => x.ip === '*').map((x) => x.campaign_id), ['11']);
});

// ---------- (2) Thử lại ----------
test('Lệnh tự động (API): lỗi lần đầu → giữ "đã chặn" + chờ thử lại; lần sau thành công; chạy lặp không trùng; khởi động lại không mất', async () => {
  settings.set({ 'ads.ipScope': 'account' });
  let ib = makeIpBlocks({ db, settings, adsScript });
  await ib.refresh();
  flag('1.1.1.1');
  failCalls = 3; // lô + từng chiến dịch đều lỗi tạm thời
  const r = await ib.unblock({ ips: ['1.1.1.1'], by: 'Chấm lại sau lỗi IP trung gian', durable: true });
  assert.equal(r.queued, 1); assert.equal(r.done, 0); assert.equal(r.retry, 1);
  assert.equal(st('1.1.1.1').status, 'pushed', 'chưa xác nhận → không báo đã gỡ');
  let q = db.prepare("SELECT * FROM ip_unblock_queue WHERE ip = '1.1.1.1'").all();
  assert.equal(q.length, 1); assert.equal(q[0].status, 'queued'); assert.equal(q[0].attempts, 1); assert.ok(q[0].next_at > Date.now());
  // Chạy lặp trước giờ thử lại: không gọi Google, không tạo lệnh trùng
  const calls = mutateCalls;
  await ib.drain(); await ib.unblock({ ips: ['1.1.1.1'], by: 'x', durable: true });
  assert.equal(mutateCalls, calls); assert.equal(db.prepare("SELECT COUNT(*) n FROM ip_unblock_queue WHERE ip = '1.1.1.1'").get().n, 1);
  // Khởi động lại (đối tượng mới, cùng CSDL) → lệnh vẫn còn, tới giờ thì gỡ được
  ib = makeIpBlocks({ db, settings, adsScript });
  const d = await ib.drain(Date.now() + 2 * 60_000);
  assert.equal(d.done, 1);
  assert.equal(account.filter((b) => b.ip === '1.1.1.1').length, 0);
  assert.equal(st('1.1.1.1').status, 'rejected'); assert.match(st('1.1.1.1').push_result, /Đã bỏ chặn trên Google Ads/);
  q = db.prepare("SELECT status FROM ip_unblock_queue WHERE ip = '1.1.1.1'").get(); assert.equal(q.status, 'done');
});

test('Gỡ được 1 phần chiến dịch (API): phần đã gỡ ghi nhận, phần lỗi thử lại; quá số lần → dừng, cờ IP báo vẫn đang chặn', async () => {
  settings.set({ 'ads.ipScope': 'account' });
  const ib = makeIpBlocks({ db, settings, adsScript });
  await ib.refresh();
  flag('2.2.2.2');
  failCamp = '22';
  await ib.unblock({ ips: ['2.2.2.2'], by: 'Hết hạn tự gỡ', durable: true });
  assert.deepEqual(account.filter((b) => b.ip === '2.2.2.2').map((b) => b.c), ['22'], 'A đã gỡ, B lỗi');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM ads_ip_blocks WHERE ip = '2.2.2.2'").get().n, 1);
  assert.equal(st('2.2.2.2').status, 'pushed');
  let t = Date.now();
  for (let i = 2; i <= UNBLOCK_MAX_TRIES; i++) { t += 7 * 3600_000; await ib.drain(t); }
  const q = db.prepare("SELECT status, attempts, result FROM ip_unblock_queue WHERE ip = '2.2.2.2'").get();
  assert.equal(q.status, 'failed'); assert.equal(q.attempts, UNBLOCK_MAX_TRIES);
  assert.equal(st('2.2.2.2').status, 'pushed'); assert.match(st('2.2.2.2').push_result, /Bỏ chặn lỗi, IP vẫn đang bị chặn/);
});

test('Script báo lỗi / gỡ 1 phần → lệnh giữ để thử lại, phần đã gỡ ghi nhận; thành công mới đổi cờ', () => {
  const now = Date.now();
  for (const c of ['11', '12']) db.prepare("INSERT INTO ads_ip_blocks (campaign_id, campaign_name, channel, status, ip, criterion_id, seen_at) VALUES (?,'S','SEARCH','ENABLED','4.4.4.4',?,?)").run(c, '7' + c, now);
  settings.set({ 'ads.ipScope': 'account' });
  flag('4.4.4.4');
  const id = db.prepare("INSERT INTO ip_unblock_queue (ip, campaign_id, status, by, prev, created_at, durable) VALUES ('4.4.4.4', NULL, 'queued', 'Chấm lại sau lỗi IP trung gian', 'pushed', ?, 1)").run(now).lastInsertRowid;
  applyUnblockResults(db, [{ id, ok: false, removed: ['11'], message: 'Đã bỏ chặn trên 1/2 chiến dịch. Lỗi: S: tạm thời' }]);
  let q = db.prepare('SELECT status, attempts FROM ip_unblock_queue WHERE id = ?').get(id);
  assert.equal(q.status, 'queued'); assert.equal(q.attempts, 1);
  assert.deepEqual(db.prepare("SELECT campaign_id FROM ads_ip_blocks WHERE ip = '4.4.4.4'").all().map((r) => r.campaign_id), ['12']);
  assert.equal(st('4.4.4.4').status, 'pushed');
  assert.equal(queuedUnblocks(db, 18, now).length, 0, 'chưa tới giờ thử lại');
  assert.equal(queuedUnblocks(db, 18, now + 2 * 60_000).length, 1);
  applyUnblockResults(db, [{ id, ok: true, removed: ['12'], message: 'Đã bỏ chặn trên 1/1 chiến dịch' }]);
  q = db.prepare('SELECT status FROM ip_unblock_queue WHERE id = ?').get(id);
  assert.equal(q.status, 'done'); assert.equal(st('4.4.4.4').status, 'rejected');
});

test('Chấm lại dây chuyền: kết quả chấm lưu riêng, cờ giữ "đã chặn" tới khi gỡ xong; lỗi rồi thành công; chạy lặp không xếp trùng', async () => {
  settings.set({ 'ads.ipScope': 'account' });
  const ib = makeIpBlocks({ db, settings, adsScript });
  await ib.refresh();
  const now = Date.now(), VN = '3.3.3.3';
  db.prepare(`INSERT INTO sessions (id, visitor_id, ip, user_agent, language, screen, timezone, gclid, started_at, last_seen_at, duration_ms, fraud_score, mouse_moves)
    VALUES ('k1','vk',?, 'UA','vi','390x844','Asia/Ho_Chi_Minh','G1',?,?,90000,0,10)`).run(VN, now - 7200_000, now - 7100_000);
  db.prepare("INSERT INTO ip_flags (ip, score, reasons, status, first_seen, last_seen, decided_at) VALUES (?,70,?,'pushed',?,?,?)")
    .run(VN, JSON.stringify(['+30 Cùng một thiết bị click quảng cáo từ 3 IP khác nhau (đổi IP)', '+40 Thiết bị từng bị chặn quay lại bằng IP mới']), now - 7200_000, now - 7100_000, now - 7000_000);
  failCalls = 3;
  await repairEdgeData(db, { now, threshold: 60, ipBlocks: ib });
  let f = db.prepare('SELECT status, score, reasons, rescore_score, rescore_at, push_result FROM ip_flags WHERE ip = ?').get(VN);
  assert.equal(f.status, 'pushed', 'Google Ads chưa xác nhận gỡ');
  assert.equal(f.score, 70, 'điểm gốc giữ nguyên'); assert.match(f.reasons, /đổi IP/);
  assert.ok(f.rescore_score < 60 && f.rescore_at);
  await repairEdgeData(db, { now, threshold: 60, ipBlocks: ib });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ip_unblock_queue WHERE ip = ?').get(VN).n, 1, 'chạy lặp không xếp trùng');
  await ib.drain(now + 2 * 60_000);
  f = db.prepare('SELECT status FROM ip_flags WHERE ip = ?').get(VN);
  assert.equal(f.status, 'rejected');
  assert.equal(account.filter((b) => b.ip === VN).length, 0);
});
