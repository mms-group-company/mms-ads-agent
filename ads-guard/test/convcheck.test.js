// Xác nhận liên hệ thật trước khi đẩy về Google Ads (A1 Zalo OA, A2 lọc bấm gọi, A4 gbraid/wbraid),
// hộp liên hệ chờ xử lý (C1), CPA theo khách thật (C2), cảnh báo mất đo lường (C3).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { makeLeads } = await import('../src/leads.js');
const { makeCollector } = await import('../src/collector.js');
const { makeConvCheck, decide, validateCheck, DEFAULT_CHECK, isCall } = await import('../src/convcheck.js');
const { makeProtect } = await import('../src/protect.js');
const { toRange } = await import('../src/range.js');
const { createServer } = await import('../src/server.js');

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const IPH = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148';
const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120';

function setup() {
  const db = openDb(':memory:');
  const m = new Map(), settings = { get: (k) => m.get(k) ?? null, set: (o) => { for (const [k, v] of Object.entries(o)) v === null ? m.delete(k) : m.set(k, String(v)); } };
  const leads = makeLeads(db);
  const sent = [];
  const telegram = { enabled: () => true, send: async (t) => { sent.push(t); } };
  const cc = makeConvCheck({ db, settings, leads, telegram, dashUrl: () => 'https://x.vn' });
  return { db, settings, leads, cc, sent };
}
const conv = (db, o) => Number(db.prepare(`INSERT INTO conversions (session_id, visitor_id, ip, name, gclid, gbraid, wbraid, meta, created_at, suspicious, uploaded_to_ads, upload_error, chk_left, chk_away)
  VALUES (:sid, :vid, :ip, :name, :gclid, :gbraid, :wbraid, :meta, :at, :sus, :up, :err, :left, :away)`).run({
  sid: null, vid: null, ip: '1.1.1.1', gclid: null, gbraid: null, wbraid: null, meta: null, sus: 0, up: 0, err: null, left: null, away: null, ...o }).lastInsertRowid);
const row = (db, id) => db.prepare('SELECT * FROM conversions WHERE id = ?').get(id);

test('isCall: call/phone/tel nhưng không phải callback', () => {
  assert.ok(isCall('call_click')); assert.ok(isCall('tel')); assert.ok(isCall('phone_click'));
  assert.ok(!isCall('callback_form')); assert.ok(!isCall('zalo_click')); assert.ok(!isCall('form_submit'));
});

test('A2 decide: lọc bấm gọi trên máy tính / không mở trình gọi / quay lại ngay; lượt cũ không có tín hiệu giữ cách cũ', () => {
  const now = Date.now(), ck = JSON.stringify({ tel: '0900', ck: 1 });
  const C = (o) => ({ name: 'call_click', meta: ck, created_at: now - HOUR, chk_left: null, chk_away: null, ...o });
  assert.deepEqual(decide(null, C({ meta: null }), DEFAULT_CHECK, now, 'desktop'), { push: true }, 'trước khi có t.js mới');
  assert.match(decide(null, C({}), DEFAULT_CHECK, now, 'desktop').reason, /máy tính/);
  assert.match(decide(null, C({ chk_left: 0 }), DEFAULT_CHECK, now, 'mobile').reason, /không mở trình gọi/);
  assert.match(decide(null, C({ chk_left: 1, chk_away: 3000 }), DEFAULT_CHECK, now, 'mobile').reason, /Quay lại trang sau 3 giây/);
  assert.deepEqual(decide(null, C({ chk_left: 1, chk_away: 25000 }), DEFAULT_CHECK, now, 'mobile'), { push: true });
  assert.deepEqual(decide(null, C({ chk_left: 1 }), DEFAULT_CHECK, now, 'mobile'), { push: true }, 'rời trang, chưa quay lại');
  assert.deepEqual(decide(null, C({ created_at: now - 5 * MIN }), DEFAULT_CHECK, now, 'mobile'), { wait: true }, 'chờ tín hiệu');
  assert.deepEqual(decide(null, C({}), DEFAULT_CHECK, now, 'mobile'), { push: true }, 'mất tín hiệu sau 20 phút → không phạt');
  assert.deepEqual(decide(null, C({ chk_left: 0, confirmed_at: now }), DEFAULT_CHECK, now, 'desktop'), { push: true }, 'sale đã xác nhận');
  assert.deepEqual(decide(null, C({ chk_left: 0 }), { ...DEFAULT_CHECK, call: 'all' }, now, 'mobile'), { push: true }, 'tắt lọc');
  assert.deepEqual(decide(null, C({ name: 'callback_form', chk_left: 0 }), DEFAULT_CHECK, now, 'desktop'), { push: true });
});

test('A1 decide: chế độ "chỉ Zalo đã nhắn" chờ rồi bỏ qua; mặc định đẩy mọi lượt', () => {
  const now = Date.now(), z = { name: 'zalo_click', created_at: now - 30 * MIN };
  const cfg = { ...DEFAULT_CHECK, zalo: 'confirmed' };
  assert.deepEqual(decide(null, z, DEFAULT_CHECK, now), { push: true });
  assert.deepEqual(decide(null, z, cfg, now), { wait: true });
  assert.match(decide(null, { ...z, created_at: now - 2 * HOUR }, cfg, now).reason, /Không thấy khách nhắn Zalo OA/);
  assert.deepEqual(decide(null, { ...z, created_at: now - 2 * HOUR, confirmed_at: now }, cfg, now), { push: true });
});

test('validateCheck: giới hạn số, không cho bật "chỉ Zalo đã nhắn" khi chưa nối OA', () => {
  assert.throws(() => validateCheck({ zalo: 'confirmed' }), /Nối Zalo OA/);
  assert.equal(validateCheck({ zalo: 'confirmed' }, DEFAULT_CHECK, { zaloReady: true }).zalo, 'confirmed');
  assert.throws(() => validateCheck({ minAwaySec: 1 }), /từ 3 đến 60/);
  assert.equal(validateCheck({ call: 'xx' }).call, 'smart');
  assert.equal(validateCheck({ call: 'all', health: 0 }).health, false);
});

test('A2 collector: sự kiện cchk gắn vào lượt bấm gọi gần nhất; đã rời trang thì không hạ xuống; A4 gbraid lấy theo phiên', () => {
  const { db, cc } = setup();
  const col = makeCollector(db, { convCheck: cc });
  const now = Date.now();
  col.handle({ sid: 'S1', type: 'pv', pid: 'p1', url: 'https://a.vn/?gbraid=GB1', gbraid: 'GB1' }, { ip: '1.1.1.1', userAgent: IPH }, now - 2 * MIN);
  col.handle({ sid: 'S1', type: 'conv', name: 'call_click', url: 'https://a.vn/', meta: { tel: '0900', ck: 1 } }, { ip: '1.1.1.1', userAgent: IPH }, now - MIN);
  const id = db.prepare('SELECT id FROM conversions').get().id;
  assert.equal(row(db, id).gbraid, 'GB1', 'không có mã trong sự kiện → lấy gbraid của phiên');
  col.handle({ sid: 'S1', type: 'cchk', left: 1 }, { ip: '1.1.1.1', userAgent: IPH }, now - 50_000);
  col.handle({ sid: 'S1', type: 'cchk', left: 1, away_ms: 42000 }, { ip: '1.1.1.1', userAgent: IPH }, now);
  col.handle({ sid: 'S1', type: 'cchk', left: 0 }, { ip: '1.1.1.1', userAgent: IPH }, now);
  assert.equal(row(db, id).chk_left, 1); assert.equal(row(db, id).chk_away, 42000);
  assert.equal(cc.callSignal('S1', { left: 1 }, now + HOUR), null, 'quá 30 phút sau lượt bấm');
  assert.equal(cc.callSignal(null, { left: 1 }), null);
});

test('A1 Zalo OA webhook: kiểm chữ ký, ghép lượt bấm trong khoảng, khách cũ nhắn tiếp không tính, đưa lại hàng chờ', () => {
  const { db, settings, cc } = setup();
  const now = Date.now();
  const z1 = conv(db, { name: 'zalo_click', gclid: 'G1', at: now - 5 * MIN, up: 2, err: 'Không thấy khách nhắn Zalo OA trong 60 phút sau khi bấm — không đẩy' });
  const zOld = conv(db, { name: 'zalo_click', gclid: 'G2', at: now - 40 * MIN });
  const zSus = conv(db, { name: 'zalo_click', at: now - 2 * MIN, sus: 1 });
  assert.equal(cc.state().zalo.ready, false);
  assert.equal(cc.zaloKey(), ''); const key = cc.zaloKey({ create: true }); assert.ok(key.length >= 20); assert.equal(cc.zaloKey({ create: true }), key);

  assert.deepEqual(cc.zaloWebhook({ event_name: 'follow', sender: { id: 'u1' } }, {}, now).ignored, 'follow');
  assert.equal(cc.state().zalo.ready, true, 'nhận được sự kiện đầu tiên');
  const r = cc.zaloWebhook({ event_name: 'user_send_text', sender: { id: 'u1' }, timestamp: String(now) }, {}, now);
  assert.deepEqual(r, { ok: true, matched: z1, returning: false });
  assert.equal(row(db, z1).confirm_src, 'zalo_oa');
  assert.equal(row(db, z1).uploaded_to_ads, 0, 'bị bỏ qua vì chưa nhắn → đưa lại hàng chờ đẩy');
  assert.equal(row(db, zSus).confirmed_at, null, 'đáng ngờ không ghép');
  assert.equal(row(db, zOld).confirmed_at, null, 'ngoài 15 phút');
  assert.equal(db.prepare('SELECT sender FROM zalo_msgs LIMIT 1').get().sender.includes('u1'), false, 'chỉ lưu dạng băm');

  // Cùng người nhắn tiếp sau 10 phút → khách cũ, không ghép lượt bấm mới
  const z3 = conv(db, { name: 'zalo_click', at: now + 9 * MIN });
  assert.equal(cc.zaloWebhook({ event_name: 'user_send_text', sender: { id: 'u1' } }, {}, now + 10 * MIN).returning, true);
  assert.equal(row(db, z3).confirmed_at, null);

  // Có OA secret → sai chữ ký bị từ chối, đúng chữ ký thì nhận
  settings.set({ 'zaloHook.oaSecret': 'bimat' });
  const body = { app_id: 'A1', event_name: 'user_send_text', sender: { id: 'u2' }, timestamp: String(now + 10 * MIN) }, raw = JSON.stringify(body);
  assert.throws(() => cc.zaloWebhook(body, { raw, signature: 'mac=abc' }, now + 10 * MIN), /Sai chữ ký/);
  const mac = crypto.createHash('sha256').update('A1' + raw + body.timestamp + 'bimat').digest('hex');
  assert.equal(cc.zaloWebhook(body, { raw, signature: 'mac=' + mac }, now + 10 * MIN).matched, z3);
});

test('C1 hộp liên hệ: chỉ gọi / Zalo chưa xử lý; thành khách → tạo lead + đưa lại hàng chờ; rác → không đẩy / rút lại', () => {
  const { db, cc } = setup();
  const now = Date.now();
  const call = conv(db, { name: 'call_click', gclid: 'G1', at: now - 2 * DAY, up: 2, err: 'Bấm gọi trên máy tính — máy tính không gọi được, không đẩy' });
  const zalo = conv(db, { name: 'zalo_click', gclid: 'G2', at: now - HOUR });
  const zalo2 = conv(db, { name: 'zalo_click', gclid: 'G3', at: now - HOUR, up: 1 });
  const zalo3 = conv(db, { name: 'zalo_click', at: now - HOUR });
  conv(db, { name: 'form_submit', at: now - HOUR });
  conv(db, { name: 'zalo_click', at: now - HOUR, sus: 1 });
  conv(db, { name: 'zalo_click', at: now - HOUR, up: 2, err: 'Trùng lượt bấm trước' });
  let I = cc.inbox({ at: now });
  assert.deepEqual(I.items.map((x) => x.id).sort(), [zalo, zalo2, zalo3].sort(), 'bấm gọi bị lọc không vào hộp; form / đáng ngờ / trùng không vào');
  assert.equal(I.old, 0);
  assert.equal(I.items.find((x) => x.id === zalo).kind, 'zalo'); assert.equal(I.items.find((x) => x.id === zalo).ads, true);

  // Sale vẫn xử lý được lượt bị lọc nếu biết là khách thật (mở từ danh sách chuyển đổi)
  const r = cc.resolve(call, { action: 'lead', name: 'Anh Nam', phone: '0912 345 678', note: 'hỏi giá' }, 'Sale A', now);
  assert.equal(r.handled, 'lead');
  const l = db.prepare('SELECT * FROM leads WHERE id = ?').get(r.lead_id);
  assert.equal(l.conv_id, call); assert.equal(l.status, 'contacted'); assert.equal(l.source, 'call'); assert.equal(l.phone, '0912345678');
  assert.equal(row(db, call).uploaded_to_ads, 0, 'sale xác nhận → đẩy lại'); assert.equal(row(db, call).confirm_src, 'sale');
  assert.throws(() => cc.resolve(call, { action: 'none' }), /đã được xử lý/);
  assert.throws(() => cc.resolve(zalo, { action: 'lead', phone: 'abc' }), /Số điện thoại/);
  assert.throws(() => cc.resolve(zalo, { action: 'x' }), /không hợp lệ/);

  const w = cc.resolve(zalo, { action: 'won', value: '2500000' }, 'Sale A', now);
  const wl = db.prepare('SELECT * FROM leads WHERE id = ?').get(w.lead_id);
  assert.equal(wl.status, 'won'); assert.equal(wl.value, 2500000); assert.equal(wl.name, 'Khách Zalo');

  cc.resolve(zalo2, { action: 'junk' }, 'Sale A', now);
  cc.resolve(zalo3, { action: 'none' }, 'Sale A', now);
  assert.equal(row(db, zalo2).handled, 'junk'); assert.equal(row(db, zalo3).handled_by, 'Sale A');
  assert.equal(cc.inbox({ at: now }).total, 0);
  // Đã đẩy rồi mà sale đánh rác → protect.js rút lại khỏi Google Ads
  const settings = { get: () => null, set: () => {} };
  assert.equal(makeProtect({ db, settings, ipBlocks: null, adsScript: null }).markRetractions(now), 1);
  assert.equal(row(db, zalo2).retract, 1, 'được đánh dấu rút lại');
});

test('C1 hộp liên hệ tạm tắt (phòng sales chưa dùng): không đếm, không nhắc; bật lại chỉ tính từ lúc bật', async () => {
  const { db, cc, sent } = setup();
  const at = Date.parse('2026-12-09T10:00:00+07:00');
  conv(db, { name: 'zalo_click', at: at - 2 * DAY });
  conv(db, { name: 'call_click', at: at - 3 * HOUR });
  assert.equal(cc.inbox({ at }).total, 2, 'mặc định bật: đếm như cũ');
  assert.deepEqual(cc.setInbox(false, at), { on: false, since: null });
  const I = cc.inbox({ at });
  assert.equal(I.on, false); assert.equal(I.total, 0); assert.equal(I.old, 0);
  cc.save({ health: false });
  await cc.tick(at);
  assert.ok(!sent.some((t) => /chưa xử lý quá 24 giờ/.test(t)), 'tắt thì không nhắc liên hệ quá 24 giờ');
  // Bật lúc 10:00 → liên hệ trước đó không tính, liên hệ mới tính
  cc.setInbox(true, at);
  assert.equal(cc.inbox({ at }).total, 0, 'liên hệ trước lúc bật không tính');
  const n = conv(db, { name: 'zalo_click', at: at + 5 * MIN });
  const J = cc.inbox({ at: at + 10 * MIN });
  assert.deepEqual(J.items.map((x) => x.id), [n]); assert.equal(J.on, true); assert.equal(J.since, at);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM conversions').get().n, 3, 'không xoá dữ liệu cũ');
});

test('C1 nhắc Telegram 1 lần / ngày khi có liên hệ quá 24 giờ; C3 cảnh báo mất đo lường', async () => {
  const { db, cc, sent } = setup();
  // 10 giờ sáng giờ Việt Nam
  const at = Date.parse('2026-12-09T10:00:00+07:00');
  conv(db, { name: 'call_click', at: at - 2 * DAY });
  // Bình thường: 14 ngày có 100 lượt quảng cáo, 20 chuyển đổi; 3 giờ qua 20 lượt quảng cáo, 0 chuyển đổi
  const ses = db.prepare('INSERT INTO sessions (id, ip, gclid, started_at) VALUES (?, ?, ?, ?)');
  for (let i = 0; i < 100; i++) ses.run('old' + i, '2.2.2.2', 'g' + i, at - 2 * DAY - i * HOUR);
  for (let i = 0; i < 20; i++) conv(db, { name: 'form_submit', gclid: 'g' + i, at: at - 2 * DAY - i * HOUR, sus: 0, up: 1 });
  for (let i = 0; i < 20; i++) ses.run('new' + i, '2.2.2.2', 'n' + i, at - i * 5 * MIN);
  db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, clicks, cost) VALUES ('2026-12-09', '1', 'C', 300, 1000000)").run();
  const H = cc.health(at);
  assert.deepEqual(H.issues.map((x) => x.key).sort(), ['noclick', 'noconv']);
  const r = await cc.tick(at);
  assert.equal(r.sent, 3);
  assert.ok(sent.some((t) => /liên hệ gọi \/ Zalo chưa xử lý/.test(t) && t.includes('https://x.vn/leads#inbox')));
  assert.equal((await cc.tick(at + 10 * MIN)).sent, 0, 'không gửi lại trong ngày');
  // Ngoài giờ (23 giờ) không gửi
  assert.equal((await cc.tick(Date.parse('2026-12-10T23:00:00+07:00'))).sent, 0);
  // Tắt trong cài đặt
  cc.save({ inboxRemind: false, health: false });
  assert.equal((await cc.tick(Date.parse('2026-12-10T10:00:00+07:00'))).sent, 0);
});

test('C3: website không gửi lượt nào 3 giờ dù cùng khung giờ 7 ngày qua có nhiều', () => {
  const { db, cc } = setup();
  const at = Date.parse('2026-12-09T15:00:00+07:00');
  const ses = db.prepare('INSERT INTO sessions (id, ip, started_at) VALUES (?, ?, ?)');
  for (let d = 1; d <= 7; d++) for (let i = 0; i < 12; i++) ses.run(`d${d}-${i}`, '3.3.3.3', at - d * DAY - i * 10 * MIN);
  assert.deepEqual(cc.health(at).issues.map((x) => x.key), ['notag']);
  ses.run('now', '3.3.3.3', at - MIN);
  assert.deepEqual(cc.health(at).issues, []);
});

test('C2 CPA theo khách thật: gộp cùng SĐT / thiết bị, bỏ lượt bị lọc và rác', () => {
  const { db, cc } = setup();
  const now = Date.now();
  db.prepare("INSERT INTO gclid_map (gclid, date, campaign_id, campaign_name) VALUES ('G1', '2026-12-09', '1', 'Search A'), ('G2', '2026-12-09', '1', 'Search A'), ('G3', '2026-12-09', '2', 'PMax B')").run();
  const day = new Date(now + 7 * HOUR).toISOString().slice(0, 10);
  db.prepare('INSERT INTO ads_daily (date, campaign_id, campaign_name, clicks, cost) VALUES (?, ?, ?, ?, ?)').run(day, '1', 'Search A', 50, 600000);
  db.prepare('INSERT INTO ads_daily (date, campaign_id, campaign_name, clicks, cost) VALUES (?, ?, ?, ?, ?)').run(day, '2', 'PMax B', 50, 400000);
  // Cùng 1 người (thiết bị V1): bấm gọi 2 lần + Zalo 1 lần → 1 khách
  conv(db, { name: 'call_click', vid: 'V1', gclid: 'G1', at: now - 3 * HOUR });
  conv(db, { name: 'call_click', vid: 'V1', gclid: 'G1', at: now - 2 * HOUR });
  const f = conv(db, { name: 'form_submit', vid: 'V1', gclid: 'G2', at: now - HOUR });
  db.prepare("INSERT INTO leads (conv_id, name, phone, created_at, status, quality) VALUES (?, 'A', '0912345678', ?, 'new', 'ok')").run(f, now - HOUR);
  // Người khác, máy khác nhưng cùng SĐT → vẫn là 1 khách
  const g = conv(db, { name: 'form_submit', vid: 'V9', gclid: 'G2', at: now - HOUR });
  db.prepare("INSERT INTO leads (conv_id, name, phone, created_at, status, quality) VALUES (?, 'A', '+84912345678', ?, 'new', 'ok')").run(g, now - HOUR);
  conv(db, { name: 'zalo_click', vid: 'V2', gclid: 'G3', at: now - HOUR });
  conv(db, { name: 'call_click', vid: 'V3', gclid: 'G3', at: now - HOUR, up: 2, err: 'Bấm gọi trên máy tính — máy tính không gọi được, không đẩy' });
  conv(db, { name: 'zalo_click', vid: 'V4', gclid: 'G3', at: now - HOUR, sus: 1 });
  conv(db, { name: 'zalo_click', vid: 'V5', at: now - HOUR }); // không từ quảng cáo
  const U = cc.unique(toRange(7));
  assert.equal(U.contacts, 6); assert.equal(U.unique, 3);
  assert.deepEqual(U.ads, { contacts: 5, unique: 2, cost: 1000000, cpa_contact: 200000, cpa_unique: 500000 });
  const A = U.byCampaign.find((x) => x.campaign === 'Search A');
  assert.deepEqual(A, { campaign: 'Search A', contacts: 4, unique: 1, cost: 600000, cpa_contact: 150000, cpa_unique: 600000 });
  assert.equal(U.byCampaign.find((x) => x.campaign === 'PMax B').unique, 1);
});

test('save: OA secret + cấu hình; stats đếm lượt gọi bị lọc', () => {
  const { db, settings, cc } = setup();
  const now = Date.now();
  conv(db, { name: 'call_click', at: now - HOUR, meta: '{"ck":1}', left: 1, away: 30000 });
  conv(db, { name: 'call_click', at: now - HOUR, meta: '{"ck":1}', up: 2, err: 'Bấm gọi trên máy tính — máy tính không gọi được, không đẩy' });
  conv(db, { name: 'zalo_click', at: now - HOUR, gbraid: 'B' });
  const S = cc.stats(now);
  assert.equal(S.call.total, 2); assert.equal(S.call.checked, 2); assert.equal(S.call.real, 1); assert.equal(S.call.desktop, 1);
  assert.equal(S.zalo.total, 1); assert.equal(S.braid, 1);
  assert.throws(() => cc.save({ zalo: 'confirmed' }), /Nối Zalo OA/);
  cc.save({ oaSecret: ' s3 ', minAwaySec: 10 });
  assert.equal(settings.get('zaloHook.oaSecret'), 's3'); assert.equal(cc.cfg().minAwaySec, 10);
  assert.equal(cc.state('https://x.vn').zalo.signed, true);
});

// ---------- Qua máy chủ: đường dẫn, quyền ----------
let server, base, owner, sale, A, pre;
const login = async (user, password) => (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user, password }) })).headers.get('set-cookie').split(';')[0];
const req = (cookie, p, body) => fetch(base + p, body === undefined ? { headers: { cookie } } : { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) });

before(async () => {
  server = createServer(openDb(':memory:'), { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  owner = await login('admin', 'matkhau-test-1');
  await fetch(base + '/api/users', { method: 'POST', headers: { cookie: owner, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Sale B', username: 'saleb', role: 'sale', clients: 'all', password: 'matkhau-sale-1', mustChange: false }) });
  sale = await login('saleb', 'matkhau-sale-1');
  A = server.clients.create({ name: 'Khách Z', website: 'z.vn' });
  pre = (await (await req(owner, '/api/clients')).json()).clients?.find?.((c) => c.id === A.id)?.prefix || `/c/${A.slug || A.id}`;
});
after(() => server.close());

test('[route] hộp liên hệ: sale xem và xử lý được; cài đặt xác nhận chỉ chủ; webhook Zalo theo khóa; file xác minh tên miền', async () => {
  const now = Date.now();
  const id = conv(A.db, { name: 'zalo_click', gclid: 'GZ', at: now - 5 * MIN });
  const ib = await (await req(sale, pre + '/api/inbox')).json();
  assert.deepEqual(ib.items.map((x) => x.id), [id]);
  const r = await (await req(sale, pre + `/api/inbox/${id}`, { action: 'lead', phone: '0987654321' })).json();
  assert.equal(r.handled, 'lead');
  assert.equal(row(A.db, id).handled_by, 'Sale B');
  assert.equal((await req(sale, pre + `/api/inbox/${id}`, { action: 'none' })).status, 400);
  assert.equal((await req(sale, pre + '/api/inbox/mode', { on: false })).status, 403, 'sale không tắt được hộp liên hệ');
  assert.equal((await (await req(owner, pre + '/api/inbox/mode', { on: false })).json()).on, false);
  assert.equal((await (await req(sale, pre + '/api/inbox')).json()).on, false);
  assert.equal((await (await req(owner, pre + '/api/inbox/mode', { on: true })).json()).on, true);

  assert.equal((await req(sale, pre + '/api/convcheck', { call: 'all' })).status, 403, 'sale không đổi cài đặt');
  assert.equal((await req(owner, pre + '/api/convcheck', { verifier: 'bad code!' })).status, 400);
  const st = await (await req(owner, pre + '/api/convcheck', { call: 'all', verifier: 'zalo_verifierABC123xyz.html' })).json();
  assert.equal(st.config.call, 'all'); assert.deepEqual(st.verifier, ['ABC123xyz']);
  const v = await fetch(base + '/zalo_verifierABC123xyz.html');
  assert.equal(v.status, 200); assert.match(await v.text(), /zalo-platform-site-verification" content="ABC123xyz"/);
  assert.equal((await fetch(base + '/zalo_verifierKHONGCO99.html')).status, 404);

  assert.equal((await fetch(base + pre + '/hook/zalo/khongphaikhoa123')).status, 403);
  const k = await (await req(owner, pre + '/api/convcheck/zalo-key', {})).json();
  assert.match(k.zalo.url, /\/hook\/zalo\/[\w-]{20,}$/);
  const hook = pre + k.zalo.url.slice(k.zalo.url.indexOf('/hook/'));
  assert.equal((await fetch(base + hook)).status, 200);
  const z2 = conv(A.db, { name: 'zalo_click', at: Date.now() - MIN });
  const hr = await (await fetch(base + hook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ event_name: 'user_send_text', sender: { id: 'kh1' } }) })).json();
  assert.equal(hr.matched, z2);

  const u = await req(owner, pre + '/api/convcheck/unique?days=7');
  assert.equal(u.status, 200); assert.ok('cpa_unique' in (await u.json()).ads);
  assert.equal((await req(owner, pre + '/api/convcheck/health')).status, 200);
});

test('[route] Thiết lập → Đo lường: bật nhanh giá trị theo chất lượng / lọc liên hệ; ECL & Chốt đơn cần API', async () => {
  const T = await (await req(owner, pre + '/api/setup/enable', { what: 'values' })).json();
  assert.ok(Array.isArray(T.items));
  assert.equal(JSON.parse(A.settings.get('convValues')).mode, 'quality');
  A.convCheck.save({ call: 'all' });
  assert.equal((await req(owner, pre + '/api/setup/enable', { what: 'verify' })).status, 200);
  assert.equal(A.convCheck.cfg().call, 'smart');
  const e = await req(owner, pre + '/api/setup/enable', { what: 'ecl' });
  assert.equal(e.status, 400); assert.match((await e.json()).error, /Google Ads API/);
  assert.equal((await req(owner, pre + '/api/setup/enable', { what: 'xx' })).status, 400);
  assert.equal((await req(sale, pre + '/api/setup/enable', { what: 'values' })).status, 403);
});

test('Danh sách chuyển đổi không có ô mật khẩu (trình duyệt tự điền "admin" vào ô tìm kiếm)', async () => {
  const fs = await import('node:fs');
  const html = fs.readFileSync(new URL('../public/conversions.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /type="password"/);
});
