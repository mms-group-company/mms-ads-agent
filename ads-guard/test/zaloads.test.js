// F2.1 Đo chat Zalo từ quảng cáo nhắn tin của Google (Message Ads x Zalo)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { makeLeads } = await import('../src/leads.js');
const { makeConvCheck, decide, readCheck } = await import('../src/convcheck.js');
const { makeZaloAds, findClickIds, codeOf } = await import('../src/zaloads.js');
const { createServer } = await import('../src/server.js');
const { uiRun } = await import('./ui.js');

const MIN = 60_000, DAY = 86400_000;
const GCLID = 'Cj0KCQiA_test_gclid_1234567890abcdef';
const vnDate = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);

function seedAds(db, now = Date.now()) {
  const ads = db.prepare('INSERT OR REPLACE INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  ads.run(vnDate(now - DAY), '111', 'Niềng răng', 'SEARCH', 'ENABLED', 1000, 50, 500_000, 2, 0, 0, 1e6);
  ads.run(vnDate(now - DAY), '222', 'Thương hiệu', 'PERFORMANCE_MAX', 'ENABLED', 1000, 80, 300_000, 5, 0, 0, 1e6);
  db.prepare('INSERT INTO gclid_map VALUES (?,?,?,?,?,?,?)').run(GCLID, vnDate(now), '111', 'Niềng răng', 'NQC', 'niềng răng trả góp', 'PHRASE');
}
function setup({ zalo = null, fetchImpl } = {}) {
  const db = openDb(':memory:'); seedAds(db);
  const m = new Map(), settings = { get: (k) => m.get(k) ?? null, set: (o) => { for (const [k, v] of Object.entries(o)) v === null ? m.delete(k) : m.set(k, String(v)); } };
  const zaloAds = makeZaloAds({ db, settings, zalo, ...(fetchImpl ? { fetchImpl } : {}) });
  const cc = makeConvCheck({ db, settings, leads: makeLeads(db), zaloAds });
  return { db, settings, cc, zaloAds };
}
const row = (db, id) => db.prepare('SELECT * FROM conversions WHERE id = ?').get(id);

test('tìm mã click trong dữ liệu Zalo; mã chiến dịch ổn định', () => {
  assert.deepEqual(findClickIds({ data: { dynamic_param: `gclid=${GCLID}&utm_source=google` } }), { gclid: GCLID });
  assert.deepEqual(findClickIds({ data: { dynamic_param: encodeURIComponent(`gbraid:0AAAAAxyz_abcdefghijk`) } }), { gbraid: '0AAAAAxyz_abcdefghijk' });
  assert.deepEqual(findClickIds({ data: { dynamic_param: GCLID } }), { gclid: GCLID }, 'dynamic_param chỉ có mã click');
  assert.deepEqual(findClickIds({ data: { dynamic_param: 'khuyen-mai-thang-12' } }), {}, 'tham số thường không phải mã click');
  assert.deepEqual(findClickIds({ ads: { gclid: GCLID } }), { gclid: GCLID });
  assert.deepEqual(findClickIds({ message: { text: 'gclid=ngan' } }), {}, 'quá ngắn');
  assert.equal(codeOf('111'), codeOf('111'));
  assert.notEqual(codeOf('111'), codeOf('222'));
  assert.match(codeOf('111'), /^QC[A-HJ-NP-Z2-9]{4}$/);
});

test('tin đầu tiên có mã chiến dịch → liên hệ Zalo từ quảng cáo, không ghép nhầm lượt bấm trên website', () => {
  const { db, cc, zaloAds } = setup();
  const now = Date.now();
  // Lượt bấm Zalo trên website của người khác ngay trước đó
  const web = Number(db.prepare("INSERT INTO conversions (session_id, name, created_at) VALUES ('s1', 'zalo_click', ?)").run(now - MIN).lastInsertRowid);
  const code = codeOf('111');
  const r = cc.zaloWebhook({ event_name: 'user_send_text', sender: { id: 'u1' }, message: { text: `Chào shop, mình cần tư vấn (mã ${code.toLowerCase()})`, msg_id: 'm1' } }, {}, now);
  assert.ok(r.messageAds); assert.equal(r.matched, r.messageAds);
  assert.equal(r._lookup, undefined, 'chưa nối Zalo OA API thì không tra hồ sơ');
  const c = row(db, r.messageAds);
  assert.equal(c.name, 'zalo_ads'); assert.equal(c.utm_campaign, 'Niềng răng'); assert.equal(c.confirm_src, 'zalo_oa');
  assert.equal(row(db, web).confirmed_at, null, 'lượt bấm website không bị xác nhận nhầm');
  // Khách nhắn tiếp → không tạo thêm
  assert.equal(cc.zaloWebhook({ event_name: 'user_send_text', sender: { id: 'u1' }, message: { text: `mã ${code}` } }, {}, now + 5 * MIN).returning, true);
  // Không mã, không mã click → vẫn ghép lượt bấm website như cũ
  assert.equal(cc.zaloWebhook({ event_name: 'user_send_text', sender: { id: 'u2' }, message: { text: 'Báo giá?' } }, {}, now).matched, web);
  // Hộp liên hệ chờ xử lý có liên hệ với chiến dịch đúng
  const ib = cc.inbox({ at: now + MIN }).items.find((x) => x.id === r.messageAds);
  assert.equal(ib.kind, 'zalo'); assert.equal(ib.campaign, 'Niềng răng'); assert.match(ib.confirmed, /quảng cáo nhắn tin/);
  // Không có mã click → không đẩy (Google tự đếm), có mã chiến dịch vẫn báo cáo được
  const rep = zaloAds.report({ since: now - DAY, until: now + DAY });
  assert.equal(rep.total, 1); assert.equal(rep.code, 1); assert.equal(rep.click, 0);
  assert.deepEqual(rep.campaigns.map((x) => [x.name, x.chats]), [['Niềng răng', 1]]);
  assert.equal(rep.codes.length, 2); assert.equal(rep.codes.find((x) => x.id === '111').code, code);
});

test('mã click trong webhook → có từ khoá, được đẩy về Google Ads', () => {
  const { db, cc, settings } = setup();
  const now = Date.now();
  const r = cc.zaloWebhook({ event_name: 'user_send_text', sender: { id: 'u9' }, gclid: GCLID, message: { text: 'Tư vấn giúp' } }, {}, now);
  const c = row(db, r.messageAds);
  assert.equal(c.gclid, GCLID); assert.equal(c.utm_campaign, 'Niềng răng');
  assert.equal(JSON.parse(c.meta).keyword, 'niềng răng trả góp');
  assert.deepEqual(decide(db, c, readCheck(settings), now + 20 * MIN, null), { push: true });
});

test('tra hồ sơ Zalo OA (dynamic_param) để lấy mã click; Zalo lỗi thì ghi lại, không hỏng', async () => {
  const calls = [];
  let reply = { error: 0, data: { user_id: 'u5', display_name: 'A', dynamic_param: `gclid=${GCLID}` } };
  const zalo = { connected: () => true, token: async () => 'tok' };
  const { db, cc, zaloAds, settings } = setup({ zalo, fetchImpl: async (url, opts) => { calls.push({ url, opts }); return new Response(JSON.stringify(reply)); } });
  const now = Date.now();
  const r = cc.zaloWebhook({ event_name: 'user_send_text', sender: { id: 'u5' }, message: { text: 'Xin chào' } }, {}, now);
  assert.equal(r.matched, null); assert.equal(r._lookup.userId, 'u5');
  const lk = await zaloAds.lookup(r._lookup.userId, r._lookup);
  assert.equal(lk.found, true);
  assert.match(decodeURIComponent(calls[0].url), /oa\/user\/detail\?data=\{"user_id":"u5"\}/);
  assert.equal(calls[0].opts.headers.access_token, 'tok');
  const c = row(db, lk.conv);
  assert.equal(c.name, 'zalo_ads'); assert.equal(c.gclid, GCLID); assert.equal(c.utm_campaign, 'Niềng răng');
  assert.equal(db.prepare('SELECT conv_id FROM zalo_msgs WHERE msg_id IS NULL').get().conv_id, lk.conv, 'tin nhắn gắn với liên hệ');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM zalo_msgs WHERE sender = 'u5'").get().n, 0, 'không lưu ID Zalo trơn');
  // Có mã chiến dịch trước, tra hồ sơ sau → bổ sung mã click vào cùng liên hệ
  const r2 = cc.zaloWebhook({ event_name: 'user_send_text', sender: { id: 'u6' }, message: { text: `mã ${codeOf('222')}` } }, {}, now);
  assert.ok(r2._lookup.conv);
  reply = { error: 0, data: { dynamic_param: `gclid=${GCLID}x` } };
  const lk2 = await zaloAds.lookup(r2._lookup.userId, r2._lookup);
  assert.equal(lk2.conv, r2.messageAds);
  assert.equal(row(db, r2.messageAds).gclid, GCLID + 'x');
  assert.match(JSON.parse(row(db, r2.messageAds).meta).how, /code\+profile/);
  // Không có mã click / Zalo báo lỗi
  reply = { error: 0, data: { dynamic_param: '' } };
  assert.equal((await zaloAds.lookup('u7', {})).found, false);
  reply = { error: -216, message: 'Access token is invalid' };
  assert.equal((await zaloAds.lookup('u8', {})).ok, false);
  assert.match(zaloAds.report({}).api.lastErr, /Access token is invalid/);
  assert.ok(settings.get('_zaloAdsLookup'));
});

let server, base, cookie, realFetch;
before(async () => {
  const db = openDb(':memory:'); seedAds(db);
  realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.startsWith('https://oauth.zaloapp.com')) return new Response(JSON.stringify({ access_token: 'tk', refresh_token: 'rt2', expires_in: 3600 }));
    if (u.startsWith('https://openapi.zalo.me/v3.0/oa/user/detail')) return new Response(JSON.stringify({ error: 0, data: { dynamic_param: `gclid=${GCLID}` } }));
    return realFetch(url, opts);
  };
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
  server._db = db;
});
after(() => { server?.close(); globalThis.fetch = realFetch; });

test('[route] webhook Zalo → tra hồ sơ sau khi trả lời → báo cáo Quảng cáo nhắn tin', async () => {
  const H = { cookie, 'content-type': 'application/json' };
  await fetch(base + '/api/zalo', { method: 'POST', headers: H, body: JSON.stringify({ appId: '123456', secretKey: 's', refreshToken: 'r' }) });
  const k = await (await fetch(base + '/api/convcheck/zalo-key', { method: 'POST', headers: H, body: '{}' })).json();
  const hook = k.zalo.url.slice(k.zalo.url.indexOf('/hook/'));
  const hr = await (await fetch(base + hook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ event_name: 'user_send_text', sender: { id: 'kh77' }, message: { text: 'Chào shop' } }) })).json();
  assert.equal(hr._lookup, undefined, 'không trả ID cho Zalo');
  let rep;
  for (let i = 0; i < 40; i++) { rep = await (await fetch(base + '/api/zrot/ads?days=7', { headers: H })).json(); if (rep.total) break; await new Promise((ok) => setTimeout(ok, 25)); }
  assert.equal(rep.total, 1); assert.equal(rep.click, 1);
  assert.equal(rep.items[0].campaign, 'Niềng răng'); assert.equal(rep.items[0].keyword, 'niềng răng trả góp');
  assert.equal(rep.hook.ready, true); assert.equal(rep.api.connected, true);
  const ib = await (await fetch(base + '/api/inbox', { headers: H })).json();
  assert.ok(ib.items.some((x) => x.campaign === 'Niềng răng' && /quảng cáo nhắn tin/.test(x.confirmed)));
});

test('[UI] Zalo sale → Quảng cáo nhắn tin: số liệu, tin nhắn mở đầu theo chiến dịch', async (t) => {
  // Tự tạo dữ liệu (CI chỉ chạy các test [UI])
  if (!server._db.prepare("SELECT 1 FROM conversions WHERE name = 'zalo_ads'").get()) {
    server._db.prepare("INSERT INTO conversions (name, gclid, utm_source, utm_campaign, meta, created_at, confirmed_at, confirm_src) VALUES ('zalo_ads', ?, 'google', 'Niềng răng', '{\"via\":\"message_ads\",\"how\":\"profile\"}', ?, ?, 'zalo_oa')").run(GCLID, Date.now(), Date.now());
  }
  await uiRun(t, async (newPage) => {
    const page = await newPage({ viewport: { width: 1280, height: 900 } });
    const [name, value] = cookie.split('=');
    await page.context().addCookies([{ name, value, url: base }]);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(base + '/zalo#qc', { waitUntil: 'networkidle' });
    await page.waitForSelector('#body .kpis');
    const txt = await page.locator('#body').innerText();
    assert.match(txt, /Chat từ quảng cáo/);
    assert.match(txt, /Niềng răng/);
    assert.match(txt, new RegExp(codeOf('111')));
    assert.equal(await page.locator('#body [data-copy*="mã QC"]').count(), 2);
    assert.deepEqual(errs, []);
  });
});
