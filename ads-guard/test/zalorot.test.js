// 💬 Chia khách Zalo cho nhiều sale: cách chia, ca làm, khách cũ, quy tắc, link /z, ghép lượt bấm, báo cáo, giao lead đúng sale, Zalo OA.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { makeLeads } = await import('../src/leads.js');
const { makeConvCheck } = await import('../src/convcheck.js');
const { makeZaloRot, validateZr, zaloUrl, inShift, zrHit, DEFAULT_ZR } = await import('../src/zalorot.js');
const { toRange } = await import('../src/range.js');
const { createServer } = await import('../src/server.js');

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
// Thứ Hai 7/12/2026 lúc h giờ Việt Nam
const MON = (h, m = 0) => Date.UTC(2026, 11, 7, h - 7, m);

function setup(cfg = {}, o = {}) {
  const db = openDb(':memory:');
  const m = new Map(), settings = { get: (k) => m.get(k) ?? null, set: (x) => { for (const [k, v] of Object.entries(x)) v === null ? m.delete(k) : m.set(k, String(v)); } };
  const zr = makeZaloRot({ db, settings, ...o });
  const leads = makeLeads(db);
  const cc = makeConvCheck({ db, settings, leads, zaloRot: zr });
  if (Object.keys(cfg).length) settings.set({ zaloRot: JSON.stringify(validateZr({ on: true, ...cfg }, DEFAULT_ZR)) });
  return { db, settings, zr, leads, cc };
}
const L = (name, zalo, x = {}) => ({ name, zalo, active: true, weight: 1, ...x });
const THREE = [L('An', '0901000001'), L('Bình', '0901000002'), L('Chi', '0901000003')];
const session = (db, id, x = {}) => db.prepare(`INSERT INTO sessions (id, visitor_id, ip, gclid, utm_campaign, utm_term, landing_url, started_at, fraud_score) VALUES (?,?,?,?,?,?,?,?,?)`)
  .run(id, x.vid || 'v-' + id, '1.1.1.1', x.gclid || null, x.utm_campaign || null, x.utm_term || null, x.landing || 'https://shop.vn/sp', x.at || Date.now(), x.score || 0);

test('zaloUrl + validateZr: số / link hợp lệ, lỗi tiếng Việt', () => {
  assert.equal(zaloUrl('0901 234 567'), 'https://zalo.me/0901234567');
  assert.equal(zaloUrl('+84901234567'), 'https://zalo.me/0901234567');
  assert.equal(zaloUrl('https://zalo.me/g/abcdef'), 'https://zalo.me/g/abcdef');
  assert.equal(zaloUrl('javascript:alert(1)'), '');
  assert.equal(zaloUrl('https://evil.com/zalo.me'), '');
  assert.throws(() => validateZr({ lines: [L('An', '123')] }), /Số Zalo của "An" không hợp lệ/);
  assert.throws(() => validateZr({ lines: [L('An', '0901000001'), L('an', '0901000002')] }), /Trùng tên/);
  assert.throws(() => validateZr({ on: true, lines: [L('An', '0901000001', { active: false })] }), /ít nhất 1 số Zalo đang bật/);
  assert.throws(() => validateZr({ lines: THREE, offLine: 'Dũng' }), /không có trong danh sách/);
  assert.throws(() => validateZr({ lines: THREE, routes: [{ field: 'campaign', contains: 'sỉ', line: 'Dũng' }] }), /không có số Zalo tên "Dũng"/);
  assert.throws(() => validateZr({ lines: [L('An', '0901000001', { shift: { start: 18, end: 8 } })] }), /giờ hết ca phải sau giờ vào ca/);
  assert.throws(() => validateZr({ mode: 'xxx' }), /Cách chia không hợp lệ/);
  const v = validateZr({ lines: [L('An', '0901000001', { weight: 3, shift: { start: 8, end: 17, days: [1, 2] } })] });
  assert.deepEqual(v.lines[0], { name: 'An', zalo: '0901000001', active: true, weight: 3, shift: { start: 8, end: 17, days: [1, 2] } });
  assert.ok(inShift(v.lines[0], MON(9)) && !inShift(v.lines[0], MON(18)) && !inShift(v.lines[0], MON(9) + 6 * DAY));
});

test('cách chia: lần lượt / theo tỉ lệ / ít khách nhất hôm nay / ngẫu nhiên / ưu tiên sale chốt tốt', () => {
  let { zr } = setup({ lines: THREE, mode: 'round', sticky: false });
  const seq = (n, t0 = MON(10)) => Array.from({ length: n }, (_, i) => zr.route({ vid: 'k' + i }, {}, t0 + i * MIN).line);
  assert.deepEqual(seq(6), ['An', 'Bình', 'Chi', 'An', 'Bình', 'Chi']);

  ({ zr } = setup({ lines: [L('An', '0901000001', { weight: 3 }), L('Bình', '0901000002')], mode: 'weight', sticky: false }));
  const w = seq(8);
  assert.equal(w.filter((x) => x === 'An').length, 6);
  assert.equal(w.filter((x) => x === 'Bình').length, 2);

  // load: An đã nhận 3 khách hôm nay (hôm qua không tính) → 2 khách tiếp theo cho Bình, Chi
  let s = setup({ lines: THREE, mode: 'load', sticky: false });
  for (let i = 0; i < 3; i++) s.db.prepare("INSERT INTO zalo_rot (at, line, why) VALUES (?, 'An', 'x')").run(MON(9) + i);
  for (let i = 0; i < 5; i++) s.db.prepare("INSERT INTO zalo_rot (at, line, why) VALUES (?, 'Bình', 'x')").run(MON(9) - DAY);
  zr = s.zr;
  assert.deepEqual(seq(2), ['Bình', 'Chi']);

  let r = 0.9;
  ({ zr } = setup({ lines: THREE, mode: 'random', sticky: false }, { rand: () => r }));
  assert.equal(zr.route({}, {}, MON(10)).line, 'Chi');
  r = 0.1; assert.equal(zr.route({}, {}, MON(10)).line, 'An');

  // best: Chi chốt 8/10, An 0/10 → Chi nhận nhiều nhất, An vẫn có khách
  s = setup({ lines: THREE, mode: 'best', sticky: false });
  for (const [who, won, tot] of [['An', 0, 10], ['Chi', 8, 10]]) for (let i = 0; i < tot; i++)
    s.db.prepare("INSERT INTO leads (name, assigned_to, status, created_at) VALUES ('k', ?, ?, ?)").run(who, i < won ? 'won' : 'lost', MON(9) - DAY);
  zr = s.zr;
  const b = seq(30);
  const cnt = (n) => b.filter((x) => x === n).length;
  assert.ok(cnt('Chi') > cnt('Bình') && cnt('Bình') > cnt('An') && cnt('An') >= 1, JSON.stringify([cnt('An'), cnt('Bình'), cnt('Chi')]));
});

test('khách cũ → sale cũ, ca làm, số trực ngoài giờ, quy tắc theo chiến dịch, số đang tắt', () => {
  const lines = [L('An', '0901000001', { shift: { start: 8, end: 17, days: [1, 2, 3, 4, 5] } }), L('Bình', '0901000002', { shift: { start: 13, end: 22, days: [1, 2, 3, 4, 5, 6, 0] } }), L('Chi', '0901000003', { active: false })];
  const { zr, db } = setup({ lines, mode: 'round', offLine: 'Bình', routes: [{ field: 'campaign', contains: 'sỉ', line: 'Bình' }] });
  assert.equal(zr.route({ vid: 'k1' }, {}, MON(9)).line, 'An');                     // 9h: chỉ An trong ca
  assert.equal(zr.route({ vid: 'k1' }, {}, MON(15)).line, 'An');                    // khách cũ quay lại → An
  const nx = zr.route({ vid: 'k2' }, {}, MON(15));                                   // 15h: cả 2 trong ca, lần lượt → Bình
  assert.equal(nx.line, 'Bình'); assert.equal(nx.url, 'https://zalo.me/0901000002');
  assert.equal(zr.route({ vid: 'k3' }, {}, MON(23)).why, 'ngoài giờ → số trực');     // 23h: không ai trong ca
  assert.equal(zr.route({ vid: 'k4' }, {}, MON(19)).line, 'Bình');                  // 19h: chỉ Bình
  // Quy tắc: chiến dịch có chữ "sỉ" → Bình (dù lần lượt tới An)
  session(db, 'S1', { utm_campaign: 'Giày sỉ HN' });
  const r = zr.route({ sid: 'S1' }, {}, MON(14));
  assert.equal(r.line, 'Bình'); assert.match(r.why, /quy tắc chiến dịch chứa "sỉ"/);
  // Chi đang tắt: không bao giờ nhận
  assert.ok(!db.prepare("SELECT 1 FROM zalo_rot WHERE line = 'Chi'").get());
});

test('link dán tay tạo liên hệ Zalo; lượt bấm trên website ghép với chuyển đổi t.js; hộp liên hệ + giao lead đúng sale', () => {
  const { zr, db, cc } = setup({ lines: THREE, mode: 'round', sticky: false });
  const now = Date.now();
  // Link tay (QR): không có sid → tạo conversion zalo_link, chờ xử lý
  const q = zr.route({ s: 'qr', vid: 'qrv' }, { ip: '2.2.2.2', userAgent: 'iPhone Mobile' }, now - 10 * MIN);
  const qc = db.prepare('SELECT * FROM conversions WHERE id = (SELECT conv_id FROM zalo_rot WHERE id = ?)').get(q.id);
  assert.equal(qc.name, 'zalo_link'); assert.equal(qc.uploaded_to_ads, 2); assert.equal(qc.utm_source, 'qr');
  // Cùng IP mở lại trong 10 phút: vẫn chia + ghi lượt, không tạo thêm liên hệ
  const q2 = zr.route({ s: 'qr' }, { ip: '2.2.2.2' }, now - 9 * MIN);
  assert.equal(db.prepare('SELECT conv_id FROM zalo_rot WHERE id = ?').get(q2.id).conv_id, null);
  db.prepare('DELETE FROM zalo_rot WHERE id = ?').run(q2.id);
  // Website: t.js báo zalo_click cùng phiên → ghép lại, không tạo thêm
  session(db, 'S9', { gclid: 'G9' });
  const w = zr.route({ sid: 'S9', vid: 'v-S9', s: 'web' }, {}, now - 5 * MIN);
  const cid = Number(db.prepare("INSERT INTO conversions (session_id, name, gclid, created_at, suspicious, uploaded_to_ads) VALUES ('S9', 'zalo_click', 'G9', ?, 0, 0)").run(now - 5 * MIN + 2000).lastInsertRowid);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM conversions').get().n, 2);
  assert.equal(zr.lineOf(cid), w.line);
  const ib = cc.inbox({ at: now });
  assert.deepEqual(ib.items.map((x) => [x.id, x.sale]).sort(), [[qc.id, q.line], [cid, w.line]].sort());
  // Sale khác bấm "Thành khách" → lead vẫn giao cho sale có số Zalo khách đã nhắn
  const r = cc.resolve(cid, { action: 'won', value: 5e6 }, 'Quản lý', now);
  assert.equal(db.prepare('SELECT assigned_to FROM leads WHERE id = ?').get(r.lead_id).assigned_to, w.line);
  cc.resolve(qc.id, { action: 'junk' }, 'Quản lý', now);
  // Báo cáo
  const rep = zr.report(toRange(7, now));
  assert.equal(rep.total, 2); assert.equal(rep.leads, 1); assert.equal(rep.won, 1); assert.equal(rep.value, 5e6); assert.equal(rep.sus, 1);
  const lw = rep.lines.find((x) => x.line === w.line);
  assert.equal(lw.leads, 1); assert.equal(lw.respMin, 5); assert.equal(lw.winRate, 1);
  assert.equal(rep.heat.flat().reduce((a, b) => a + b, 0), 1); // lượt rác không vào bản đồ giờ
  assert.equal(rep.campaigns[0].name, '(Google Ads)');
  assert.equal(rep.lines.length, 3);
});

test('thử chia không ghi gì; tắt chia: link /z vẫn mở số đầu tiên; t.js chỉ nhận cấu hình khi bật', () => {
  const { zr, db, settings } = setup({ lines: THREE, mode: 'round' });
  const sim = zr.simulate({ lines: THREE, mode: 'weight', on: true }, 6, MON(10));
  assert.deepEqual(sim.count, { An: 2, Bình: 2, Chi: 2 });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM zalo_rot').get().n, 0);
  assert.deepEqual(zr.trackerConfig(), { m: '' });
  settings.set({ zaloRot: JSON.stringify({ ...JSON.parse(settings.get('zaloRot')), on: false }) });
  assert.equal(zr.trackerConfig(), null);
  assert.equal(zr.route({ s: 'fb' }, {}, MON(10)).line, 'An');
  assert.equal(zr.route({ s: 'fb' }, {}, MON(11)).line, 'An');
});

test('Zalo OA: ghi tin OA trả lời → thời gian phản hồi, giờ khách nhắn; tin OA không làm khách mới thành "khách cũ"', () => {
  const { zr, cc } = setup({ lines: THREE });
  const now = Date.now();
  const r1 = cc.zaloWebhook({ event_name: 'oa_send_text', recipient: { id: 'U1' }, timestamp: now - 20 * MIN, message: { msg_id: 'o0' } }, {}, now);
  assert.equal(r1.reply, true);
  const u = cc.zaloWebhook({ event_name: 'user_send_text', sender: { id: 'U1' }, timestamp: now - 10 * MIN, message: { msg_id: 'm1' } }, {}, now);
  assert.equal(u.returning, false);
  cc.zaloWebhook({ event_name: 'oa_send_text', recipient: { id: 'U1' }, timestamp: now - 7 * MIN, message: { msg_id: 'o1' } }, {}, now);
  cc.zaloWebhook({ event_name: 'user_send_text', sender: { id: 'U2' }, timestamp: now - 2 * MIN, message: { msg_id: 'm2' } }, {}, now);
  assert.equal(cc.zaloWebhook({ event_name: 'oa_send_text', recipient: { id: 'U1' }, message: { msg_id: 'o1' } }, {}, now).duplicate, true);
  const oa = zr.report(toRange(7, now)).oa;
  assert.equal(oa.connected, true);
  assert.equal(oa.messages, 2); assert.equal(oa.chats, 2); assert.equal(oa.answered, 1); assert.equal(oa.unanswered, 1); assert.equal(oa.respMin, 3);
  assert.equal(oa.hours.reduce((a, b) => a + b, 0), 2);
});

test('chế độ thử: bấm thử không vào báo cáo, không tạo liên hệ, bỏ qua khách cũ và không làm khách thành "khách cũ"', () => {
  const { zr, db } = setup({ lines: THREE, mode: 'round' });
  const now = Date.now();
  assert.equal(zr.route({ vid: 'k1', s: 'web' }, {}, now - 5 * MIN).line, 'An');
  const t1 = zr.route({ vid: 'k1', t: '1' }, {}, now - 4 * MIN), t2 = zr.route({ vid: 'k1', t: '1' }, {}, now - 3 * MIN);
  assert.deepEqual([t1.line, t2.line, t1.test], ['Bình', 'Chi', true]); // không dính "khách cũ → An"
  assert.equal(zr.route({ vid: 'k1', s: 'web' }, {}, now - 2 * MIN).line, 'An');  // khách thật vẫn về An (lượt thử không tính là khách cũ)
  assert.equal(zr.route({ t: '1', s: 'qr' }, {}, now - MIN).test, true);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM conversions').get().n, 0);
  const rep = zr.report(toRange(7, now));
  assert.equal(rep.total, 2); assert.equal(zr.recent().length, 2);
  assert.equal(zr.config().tests, 3);
});

test('kiểm tra website: mã theo dõi, từng link Zalo sẽ chia hay không và vì sao, chặn địa chỉ nội bộ', async () => {
  assert.ok(zrHit('https://zalo.me/0901234567') && zrHit('zalo://conversation?phone=1') && !zrHit('https://zalo.me/g/abc') && !zrHit('https://zalo.me/1234567890123456789'));
  assert.ok(zrHit('https://zalo.me/g/abc', 'g/abc') && !zrHit('https://zalo.me/0901234567', 'g/abc'));
  const pages = {
    'https://shop.vn/': { status: 301, location: 'https://www.shop.vn/sp' },
    'https://www.shop.vn/sp': { status: 200, body: `<html><head><script async src="https://ag.vn/c/abc/t.js"></script></head><body>
      <a class="btn" href="https://zalo.me/0901234567"><img src="z.png"> Chat Zalo</a>
      <a href='https://zalo.me/g/nhomkhach'>Nhóm khách hàng</a>
      <a href="https://zalo.me/1234567890123456789">Zalo OA</a>
      <a data-ag-nozr href="https://zalo.me/0909999999">Zalo kế toán</a>
      <button onclick="location.href='https://zalo.me/0901'">Zalo</button>
      <a href="tel:0901234567">Gọi</a></body></html>` },
    'https://other.vn/': { status: 200, body: '<script src="https://ag.vn/c/khac/t.js"></script><a href="https://zalo.me/0901234567">Z</a>' },
    'https://bad.vn/': { status: 302, location: 'http://127.0.0.1/admin' },
    'https://nolink.vn/': { status: 200, body: '<script src="https://sp.zalo.me/plugins/sdk.js"></script><div class="zalo-chat-widget"></div>' },
  };
  const fetchImpl = async (u) => { const p = pages[u]; if (!p) throw Object.assign(new Error('x'), { cause: { code: 'ENOTFOUND' } });
    return { status: p.status, headers: { get: (k) => (k === 'location' ? p.location : null) }, body: null, text: async () => p.body || '' }; };
  const { zr } = setup({ lines: THREE }, { fetchImpl });
  const r = await zr.checkSite('shop.vn/', { tjsPath: '/c/abc/t.js', widgetZalo: 'https://zalo.me/0902000000' });
  assert.equal(r.url, 'https://www.shop.vn/sp'); assert.equal(r.tjs.ok, true);
  assert.deepEqual(r.links.map((l) => [l.text, l.split, l.reason]), [
    ['Chat Zalo', true, ''], ['Nhóm khách hàng', false, 'link nhóm Zalo'], ['Zalo OA', false, 'link Zalo OA (không phải số điện thoại)'], ['Zalo kế toán', false, 'có data-ag-nozr (cố ý giữ nguyên)']]);
  assert.equal(r.widget.split, true); assert.equal(r.jsZalo, true);
  assert.equal(r.issues[0].level, 'ok'); assert.match(r.issues[0].text, /^2 nút/);
  assert.ok(r.issues.some((x) => /2 link Zalo sẽ KHÔNG được chia/.test(x.text)) && r.issues.some((x) => /onclick/.test(x.text)));
  const o = await zr.checkSite('https://other.vn/', { tjsPath: '/c/abc/t.js' });
  assert.equal(o.tjs.ok, false); assert.equal(o.links[0].split, false); assert.match(o.issues.find((x) => x.level === 'bad').text, /dự án KHÁC/);
  const n = await zr.checkSite('https://nolink.vn/', {});
  assert.match(n.issues.map((x) => x.text).join(' '), /plugin chat Zalo/);
  await assert.rejects(zr.checkSite('https://bad.vn/'), /không hợp lệ/);
  await assert.rejects(zr.checkSite('http://127.0.0.1:8080/'), /công khai/);
  await assert.rejects(zr.checkSite('https://khongco.vn/'), /Không tìm thấy tên miền/);
});

// ---------- Qua máy chủ ----------
let server, base, owner, sale, A, pre;
const login = async (user, password) => (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user, password }) })).headers.get('set-cookie').split(';')[0];
const req = (cookie, p, body) => fetch(base + p, body === undefined ? { headers: { cookie }, redirect: 'manual' } : { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) });
before(async () => {
  server = createServer(openDb(':memory:'), { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  owner = await login('admin', 'matkhau-test-1');
  await fetch(base + '/api/users', { method: 'POST', headers: { cookie: owner, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Sale B', username: 'saleb', role: 'sale', clients: 'all', password: 'matkhau-sale-1', mustChange: false }) });
  sale = await login('saleb', 'matkhau-sale-1');
  A = server.clients.create({ name: 'Khách Z', website: 'z.vn' });
  pre = `/c/${A.slug || A.id}`;
});
after(() => server.close());

test('[route] trang /zalo, lưu cài đặt, /z chuyển sang zalo.me, t.js có cấu hình chia, quyền', async () => {
  assert.equal((await req(owner, pre + '/zalo')).status, 200);
  assert.equal((await req(sale, pre + '/api/zrot')).status, 403);
  assert.equal((await req(sale, pre + '/api/zrot/config', { on: true })).status, 403);
  const bad = await req(owner, pre + '/api/zrot/config', { on: true, lines: [L('An', 'abc')] });
  assert.equal(bad.status, 400); assert.match((await bad.json()).error, /không hợp lệ/);
  assert.equal((await req(owner, pre + '/z')).status, 404); // chưa có số
  const ok = await (await req(owner, pre + '/api/zrot/config', { on: true, mode: 'round', sticky: false, lines: THREE.slice(0, 2) })).json();
  assert.equal(ok.cfg.lines.length, 2);
  const tjs = await (await fetch(base + pre + '/t.js')).text();
  assert.match(tjs, /"zr":\{"m":""\}/);
  const z1 = await fetch(base + pre + '/z?s=qr', { redirect: 'manual' }), z2 = await fetch(base + pre + '/z?s=qr', { redirect: 'manual' });
  assert.equal(z1.status, 302);
  assert.deepEqual([z1.headers.get('location'), z2.headers.get('location')], ['https://zalo.me/0901000001', 'https://zalo.me/0901000002']);
  const d = await (await req(owner, pre + '/api/zrot')).json();
  assert.equal(d.report.total, 2); assert.equal(d.report.waiting, 1); assert.match(d.link, /\/z$/); // cùng IP trong 10 phút → 1 liên hệ
  const sim = await (await req(owner, pre + '/api/zrot/simulate', { n: 4 })).json();
  assert.deepEqual(sim.count, { An: 2, 'Bình': 2 });
  // Sale thấy hộp liên hệ kèm tên sale được chia
  const ib = await (await req(sale, pre + '/api/inbox')).json();
  assert.deepEqual(ib.items.map((x) => x.sale), ['An']);
  // Chế độ thử: JSON + CORS, không chuyển hướng, không vào hộp liên hệ
  const t = await fetch(base + pre + '/z?t=1&j=1&vid=x', { redirect: 'manual' });
  assert.equal(t.status, 200); assert.equal(t.headers.get('access-control-allow-origin'), '*');
  const tj = await t.json(); assert.ok(['An', 'Bình'].includes(tj.line)); assert.match(tj.url, /^https:\/\/zalo\.me\//); assert.equal(tj.on, true);
  assert.equal((await (await req(sale, pre + '/api/inbox')).json()).items.length, 1);
  // Kiểm tra website: sale không có quyền; địa chỉ nội bộ bị chặn
  assert.equal((await req(sale, pre + '/api/zrot/check', { url: 'https://x.vn' })).status, 403);
  const ck = await req(owner, pre + '/api/zrot/check', { url: 'http://localhost/' });
  assert.equal(ck.status, 400); assert.match((await ck.json()).error, /công khai/);
});
