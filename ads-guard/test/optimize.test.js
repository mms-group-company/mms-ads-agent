import fs from 'node:fs';
// Quy tắc tự động, phân tích đối thủ, trợ lý AI.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
delete process.env.ANTHROPIC_API_KEY;
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { hourRanges } = await import('../src/rules.js');
const { scheduleSegments } = await import('../src/google.js');
const { parseAuctionCsv, parsePct, parseRange } = await import('../src/competitors.js');

const DAY = 86400_000;
const vnDate = (ms = Date.now()) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
let server, base, db, cookie, scriptKey;
const realFetch = globalThis.fetch;
const tgSent = [];
let aiHandler = null;
const aiCalls = [];
const H = () => ({ cookie, 'content-type': 'application/json' });
const post = (p, body) => realFetch(base + p, { method: 'POST', headers: H(), body: JSON.stringify(body || {}) }).then(async (r) => ({ ...(await r.json().catch(() => ({}))), code: r.status }));
const get = (p) => realFetch(base + p, { headers: { cookie } }).then((r) => r.json());
const ads = (date, id, name, { status = 'ENABLED', cost = 0, clicks = 0, conv = 0, budget = 0, imp = 0 } = {}) =>
  db.prepare('INSERT OR REPLACE INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(date, id, name, 'SEARCH', status, imp || clicks * 20, clicks, cost, conv, 0, 0, budget);

before(async () => {
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('api.telegram.org')) { tgSent.push({ method: String(url).split('/').pop(), body: JSON.parse(opts.body) }); return new Response('{"ok":true,"result":{"message_id":1}}'); }
    return realFetch(url, opts);
  };
  db = openDb(':memory:');
  server = createServer(db, { sync: async () => {}, background: false, aiFetch: async (url, opts) => { aiCalls.push({ url, opts }); return aiHandler(url, opts); } });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await realFetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
  scriptKey = /var KEY = '([^']+)'/.exec((await get('/api/settings')).adsScript.code)[1];

  // 7 ngày: C1 CPA 100k, C2 CPA 500k, C3 tiêu 2,1 triệu 0 chuyển đổi nhưng có lead thật trên web
  for (let d = 1; d <= 7; d++) {
    const date = vnDate(Date.now() - d * DAY);
    ads(date, '101', 'C1 Thiết kế web', { cost: 1_000_000, clicks: 100, conv: 10, budget: 2_000_000 });
    ads(date, '102', 'C2 Dịch vụ SEO', { cost: 500_000, clicks: 50, conv: 1, budget: 600_000 });
    ads(date, '103', 'C3 Quảng cáo Google', { cost: 300_000, clicks: 30, conv: 0, budget: 400_000 });
  }
  for (const [id, n] of [['101', 'C1 Thiết kế web'], ['102', 'C2 Dịch vụ SEO'], ['103', 'C3 Quảng cáo Google']]) ads(vnDate(), id, n, { cost: 10_000, clicks: 1, budget: 2_000_000 });
  db.prepare('INSERT INTO gclid_map VALUES (?,?,?,?,?,?,?)').run('g3', vnDate(), '103', 'C3 Quảng cáo Google', 'NQC', 'chạy quảng cáo google', 'PHRASE');
  db.prepare("INSERT INTO leads (gclid, name, phone, email, source, quality, status, created_at) VALUES ('g3', 'Nguyễn Văn Bí Mật', '0912345678', 'kh@example.com', 'web', 'ok', 'new', ?)").run(Date.now() - DAY);
});
after(() => { globalThis.fetch = realFetch; server.close(); });

test('gộp giờ thành khoảng & chia lịch đủ 24 giờ', () => {
  const score = { 1: 5, 2: 5, 3: 5, 7: 1, 8: 1, 22: 9 };
  assert.deepEqual(hourRanges([1, 2, 3, 7, 8, 22], (h) => score[h]), [[1, 4], [22, 23]]);
  assert.deepEqual(scheduleSegments([[1, 4], [22, 23]], 0.7), [
    { start: 0, end: 1, mod: null }, { start: 1, end: 4, mod: 0.7 }, { start: 4, end: 22, mod: null }, { start: 22, end: 23, mod: 0.7 }, { start: 23, end: 24, mod: null }]);
});

test('CPA cao → đề xuất tạm dừng, duyệt, Google Ads Script thực hiện', async () => {
  const r = await post('/api/rules/check');
  assert.equal(r.created, 1, 'chỉ C2 (C3 có lead thật nên không dừng)');
  const p = r.pending[0];
  assert.equal(p.kind, 'pause'); assert.equal(p.campaign_id, '102'); assert.equal(p.status, 'pending');
  assert.match(p.reason, /CPA 7 ngày 500\.000 ₫/);
  assert.equal((await post('/api/rules/check')).created, 0, 'không đề xuất trùng');

  const a = await post(`/api/rules/${p.id}/approve`);
  assert.equal(a.status, 'approved');
  assert.match(a.message, /Chưa kết nối Google Ads/);
  // Script bản cũ không lấy được; bản 4 lấy và báo kết quả
  const q = await realFetch(`${base}/api/ads-script/actions?key=${scriptKey}`).then((x) => x.json());
  assert.deepEqual(q.items.map((x) => [x.id, x.kind, x.campaign_id]), [[p.id, 'pause', '102']]);
  await realFetch(`${base}/api/ads-script/action-result`, { method: 'POST', body: JSON.stringify({ key: scriptKey, results: [{ id: p.id, ok: true, message: 'Đã tạm dừng chiến dịch "C2" (Google Ads Script)' }] }) });
  const st = await get('/api/rules');
  assert.equal(st.pending.length, 0);
  assert.equal(st.history[0].status, 'done');
  assert.match(st.history[0].result, /Đã tạm dừng/);
  assert.equal((await realFetch(`${base}/api/ads-script/actions?key=sai`)).status, 403);
});

test('vượt ngân sách ngày ở chế độ tự động: dừng đến hết ngày rồi tự bật lại', async () => {
  const cfg = await post('/api/rules/config', { overspend: { mode: 'auto', pct: 150, accountCap: 0 } });
  assert.equal(cfg.config.overspend.mode, 'auto');
  assert.equal((await post('/api/rules/config', { overspend: { mode: 'auto', pct: 90 } })).error, '% ngân sách phải từ 105 đến 300');
  ads(vnDate(), '101', 'C1 Thiết kế web', { cost: 3_500_000, clicks: 300, budget: 2_000_000 });
  const rules = server.root.rules;
  const now = Date.now();
  await server.root.run(() => rules.tick(now));
  const a = db.prepare("SELECT * FROM rule_actions WHERE rule = 'overspend'").get();
  assert.equal(a.status, 'approved'); assert.equal(a.auto, 1);
  assert.match(a.reason, /175% ngân sách ngày/);
  assert.ok(a.resume_at > now && a.resume_at - now <= DAY + 600_000);
  rules.markResult(a.id, true, 'Đã tạm dừng');
  await server.root.run(() => rules.tick(a.resume_at + 1000));
  const resume = db.prepare("SELECT * FROM rule_actions WHERE rule = 'resume'").get();
  assert.equal(resume.kind, 'enable'); assert.equal(resume.campaign_id, '101'); assert.equal(resume.status, 'approved');
  assert.equal(db.prepare('SELECT resume_at FROM rule_actions WHERE id = ?').get(a.id).resume_at, null, 'chỉ bật lại 1 lần');
  db.prepare("UPDATE rule_actions SET status = 'done' WHERE id = ?").run(resume.id);
  ads(vnDate(), '101', 'C1 Thiết kế web', { cost: 10_000, clicks: 1, budget: 2_000_000 });
  await post('/api/rules/config', { overspend: { mode: 'suggest', pct: 150, accountCap: 0 } });
});

test('khung giờ / thiết bị nhiều click ảo → đề xuất giảm giá thầu; duyệt/bỏ qua qua Telegram', async () => {
  const ins = db.prepare('INSERT INTO sessions (id, gclid, started_at, fraud_score, device) VALUES (?,?,?,?,?)');
  const at = (h, i) => Date.parse(vnDate(Date.now() - (1 + (i % 5)) * DAY) + `T${String(h).padStart(2, '0')}:10:00+07:00`);
  for (let i = 0; i < 25; i++) ins.run('bad' + i, 'gb' + i, at(2, i), 90, 'mobile');
  for (let i = 0; i < 100; i++) ins.run('ok' + i, 'go' + i, at(10, i), 5, 'desktop');
  const r = await post('/api/rules/check');
  assert.equal(r.created, 2);
  const sched = r.pending.find((x) => x.kind === 'schedule_bid'), dev = r.pending.find((x) => x.kind === 'device_bid');
  // "Giờ vàng" bật (mặc định) → lịch giảm giá thầu giờ click ảo được gộp chung 1 lịch, cho phép thay lịch Ads Guard đặt trước
  assert.deepEqual(sched.params, { ranges: [[2, 3, 0.7]], modifier: null, replaceOwned: true });
  assert.match(sched.reason, /giờ 2h–3h nhiều click ảo \(100%\) → giảm giá thầu 30%/);
  assert.deepEqual(dev.params, { device: 'MOBILE', modifier: 0.7 });

  // Telegram: tin đề xuất có nút, bấm "Bỏ qua"
  server.root.settings.set({ 'telegram.botToken': '1:abc', 'telegram.chatId': '-100123', _tgWebhook: 'https://x', _publicUrl: 'https://ads.mms.vn' });
  await server.root.run(() => server.root.telegram.flushRules());
  const msg = tgSent.find((m) => m.method === 'sendMessage' && m.body.text.includes('Giảm giá thầu theo thiết bị'));
  assert.ok(msg, 'đã gửi đề xuất');
  const btn = msg.body.reply_markup.inline_keyboard[0][1];
  assert.equal(btn.callback_data, `ra|${dev.id}|rj`);
  await server.root.run(() => server.root.telegram.handleCallback({ id: 'q1', from: { first_name: 'Sếp' }, message: { chat: { id: -100123 }, message_id: 5, text: 'x' } }, btn.callback_data));
  assert.equal(db.prepare('SELECT status FROM rule_actions WHERE id = ?').get(dev.id).status, 'rejected');
  assert.ok(tgSent.some((m) => m.method === 'editMessageText' && m.body.text.includes('Đã bỏ qua')));
});

const EN = `Auction insights report
"October 1, 2026 - October 31, 2026"
Display URL domain,Impression share,Overlap rate,Position above rate,Top of page rate,Abs. Top of page rate,Outranking share
You,45.20%,--,--,80.10%,30.00%,--
doithu-a.vn,38.50%,60.00%,40.00%,85.00%,35.00%,30.00%
doithu-b.vn,< 10%,12.00%,20.00%,50.00%,10.00%,40.00%
`;
const VI = ['Báo cáo Thông tin chi tiết về phiên đấu giá', '1 thg 11, 2026 - 30 thg 11, 2026',
  ['Tên miền URL hiển thị', 'Tỷ lệ hiển thị', 'Tỷ lệ trùng lặp', 'Tỷ lệ vị trí cao hơn', 'Tỷ lệ hiển thị ở đầu trang', 'Tỷ lệ hiển thị ở vị trí đầu tiên trên đầu trang', 'Tỷ lệ xếp hạng cao hơn'].join('\t'),
  ['Bạn', '33,00%', '--', '--', '75,00%', '25,00%', '--'].join('\t'),
  ['doithu-a.vn', '52,00%', '70,00%', '55,00%', '88,00%', '40,00%', '25,00%'].join('\t'),
  ['doithu-c.vn', '25,00%', '30,00%', '35,00%', '60,00%', '15,00%', '45,00%'].join('\t')].join('\r\n');
const utf16 = (s) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(s, 'utf16le')]);

test('đọc file phiên đấu giá: tiếng Anh/Việt, UTF-16, phân đoạn theo tuần', () => {
  assert.equal(parsePct('45,67%'), 0.4567); assert.equal(parsePct('--'), null); assert.equal(parsePct('< 10%'), 0.05);
  assert.deepEqual(parseRange('1 thg 11, 2026 - 30 thg 11, 2026'), { from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual(parseRange('Nov 1, 2026 – Nov 30, 2026'), { from: '2026-11-01', to: '2026-11-30' });
  const en = parseAuctionCsv(EN);
  assert.deepEqual(en.range, { from: '2026-10-01', to: '2026-10-31' });
  assert.equal(en.rows[0].domain, '__me__');
  assert.deepEqual(en.rows[1], { domain: 'doithu-a.vn', scope: '', impression_share: 0.385, overlap_rate: 0.6, position_above: 0.4, top_of_page: 0.85, abs_top: 0.35, outranking: 0.3 });
  const wk = parseAuctionCsv('Week,Display URL domain,Impression share\n2026-11-02,You,40%\n2026-11-02,x.vn,20%\n2026-11-09,x.vn,30%');
  assert.deepEqual(wk.rows.map((r) => [r.from, r.to, r.domain]), [['2026-11-02', '2026-11-08', '__me__'], ['2026-11-02', '2026-11-08', 'x.vn'], ['2026-11-09', '2026-11-15', 'x.vn']]);
  assert.throws(() => parseAuctionCsv('a,b\n1,2'), /Không nhận ra file/);
});

test('tải báo cáo đối thủ lên: so sánh kỳ, đối thủ mới / tăng mạnh, báo Telegram', async () => {
  const up = (buf, extra = {}) => post('/api/competitors/upload', { file: Buffer.from(buf).toString('base64'), ...extra });
  const noDate = await up(EN.split('\n').filter((l) => !l.includes('October')).join('\n'));
  assert.match(noDate.error, /chọn "Từ ngày"/);
  assert.equal((await up(EN)).rows, 3);
  tgSent.length = 0;
  const r = await up(utf16(VI));
  assert.equal(r.rows, 3);
  const msgs = r.alerts.map((a) => a.msg);
  assert.ok(msgs.some((m) => /Đối thủ mới vào đấu giá: doithu-c\.vn — tỷ lệ hiển thị 25%/.test(m)), msgs.join('|'));
  assert.ok(msgs.some((m) => /doithu-a\.vn tăng mạnh: tỷ lệ hiển thị 39% → 52%/.test(m)));
  assert.ok(msgs.some((m) => /Tỷ lệ hiển thị của Sếp giảm 45% → 33%/.test(m)));
  const a = r.analysis;
  assert.equal(a.latest.period_start, '2026-11-01'); assert.equal(a.prev.period_start, '2026-10-01');
  assert.equal(a.competitors[0].domain, '__me__');
  assert.equal(a.trend.length, 2);
  await new Promise((ok) => setTimeout(ok, 50));
  assert.ok(tgSent.some((m) => m.body.text?.includes('🥊') && m.body.text.includes('doithu-c.vn')));
  // Xóa 1 kỳ
  const d = await post('/api/competitors/delete', { period_start: '2026-11-01', period_end: '2026-11-30', scope: '' });
  assert.equal(d.latest.period_start, '2026-10-01');
  await up(utf16(VI));
});

test('mức cạnh tranh tự động từ tỷ lệ hiển thị (Script gửi về)', async () => {
  const is_rows = [];
  for (let d = 1; d <= 14; d++) is_rows.push({ date: vnDate(Date.now() - d * DAY), campaign_id: '101', impressions: 2000, search_is: d <= 7 ? 0.4 : 0.6, rank_lost: d <= 7 ? 0.45 : 0.2, budget_lost: 0.15, top_is: 0.5, abs_top_is: 0.2 });
  const r = await realFetch(`${base}/api/ads-script/report`, { method: 'POST', body: JSON.stringify({ key: scriptKey, version: 4, rows: [], is_rows }) });
  assert.equal(r.status, 200);
  const c = await get('/api/competitors');
  const p = c.pressure.find((x) => x.campaign_id === '101');
  assert.equal(Math.round(p.is * 100), 40); assert.equal(Math.round(p.prevRank * 100), 20);
  assert.ok(p.signals.some((s) => /Mất hiển thị do xếp hạng tăng 20% → 45%/.test(s)), p.signals.join('|'));
});

const AI_OUT = { headline: 'C2 đốt tiền, cần dừng', summary: 'Tuần qua chi 12 triệu.', actions: [{ priority: 'cao', title: 'Tạm dừng C2', why: 'CPA 500.000 ₫', how: 'Duyệt đề xuất', campaign: 'C2 Dịch vụ SEO', impact: 'Tiết kiệm ~3,5 triệu/tuần' }], watch: ['CPC C1'] };
const okAi = async () => new Response(JSON.stringify({ model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(AI_OUT) }], usage: { input_tokens: 12000, output_tokens: 3000 } }), { status: 200, headers: { 'content-type': 'application/json' } });

test('trợ lý AI: cần API key, gửi đúng yêu cầu, không lộ thông tin khách', async () => {
  aiHandler = okAi;
  const none = await post('/api/ai/run', {});
  assert.equal(none.code, 400); assert.match(none.error, /Chưa nhập API key/);
  assert.equal(aiCalls.length, 0);
  assert.match((await post('/api/ai/settings', { apiKey: 'abc' })).error, /không đúng dạng/);
  const key = 'sk-ant-api03-' + 'x'.repeat(40);
  const st = await post('/api/ai/settings', { apiKey: key });
  assert.equal(st.configured, true); assert.equal(st.keyMasked, '••••xxxx');
  assert.ok(!JSON.stringify(await get('/api/ai')).includes(key), 'không trả key về trình duyệt');

  const r = await post('/api/ai/run', { telegram: false });
  assert.equal(r.code, 200);
  assert.equal(r.report.headline, AI_OUT.headline);
  assert.equal(r.report.actions[0].title, 'Tạm dừng C2');
  assert.ok(r.report.costUsd > 0.1 && r.report.costUsd < 0.2);
  const call = aiCalls.at(-1);
  assert.equal(call.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(call.opts.headers['x-api-key'], key);
  assert.equal(call.opts.headers['anthropic-version'], '2026-10-21');
  const body = JSON.parse(call.opts.body);
  assert.equal(body.model, 'claude-opus-5-5');
  assert.equal(body.output_config.format.type, 'json_schema');
  assert.equal(body.fallbacks, 'default');
  assert.equal(body.temperature, undefined);
  const content = body.messages[0].content;
  assert.match(content, /C2 Dịch vụ SEO/);
  for (const pii of ['0912345678', 'kh@example.com', 'Bí Mật']) assert.ok(!call.opts.body.includes(pii), `không gửi ${pii}`);
  const ctx = JSON.parse(content.slice(content.indexOf('{')));
  assert.equal(ctx.campaigns.find((c) => c.name === 'C2 Dịch vụ SEO').this_week.cpa, 500000);
  assert.equal(ctx.leads.this_week.valid, 1);
  assert.ok(ctx.competitors.alerts.length > 0);
  assert.ok(ctx.rule_proposals.length > 0);
});

test('trợ lý AI: báo lỗi dễ hiểu, sáng thứ Hai tự gửi Telegram 1 lần', async () => {
  aiHandler = async () => new Response(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }), { status: 401 });
  const bad = await post('/api/ai/run', {});
  assert.equal(bad.code, 400); assert.match(bad.error, /API key của Claude không đúng/);
  aiHandler = async () => new Response(JSON.stringify({ stop_reason: 'refusal', content: [], usage: {} }), { status: 200 });
  assert.match((await post('/api/ai/run', {})).error, /từ chối/);

  aiHandler = okAi;
  tgSent.length = 0;
  const monday = Date.parse(vnDate(Date.now() + ((8 - new Date(Date.now() + 7 * 3600_000).getUTCDay()) % 7 || 7) * DAY) + 'T10:00:00+07:00');
  assert.equal(new Date(monday + 7 * 3600_000).getUTCDay(), 1);
  const ai = server.root.ai;
  assert.equal(await server.root.run(() => ai.tick(monday - 2 * 3600_000)), null, 'trước 9h chưa gửi');
  const r = await server.root.run(() => ai.tick(monday));
  assert.equal(r.trigger, 'weekly');
  const m = tgSent.find((x) => x.method === 'sendMessage' && x.body.text.includes('🤖 <b>Trợ lý AI'));
  assert.ok(m); assert.match(m.body.text, /1\. 🔴 <b>Tạm dừng C2<\/b>/); assert.match(m.body.text, /optimize#ai/);
  assert.equal(await server.root.run(() => ai.tick(monday + 3600_000)), null, 'mỗi tuần 1 lần');
  await post('/api/ai/settings', { weekly: false });
  assert.equal((await get('/api/ai')).weekly, false);
  const hist = await get('/api/ai');
  assert.ok(hist.reports.length >= 4);
  assert.equal(hist.month.runs, 2);
});

test('trang Tối ưu có trong dashboard và cần đăng nhập', async () => {
  const html = await realFetch(base + '/optimize', { headers: { cookie } }).then((r) => r.text());
  assert.match(html, /Tối ưu tự động/);
  const anon = await realFetch(base + '/optimize', { redirect: 'manual' });
  assert.equal(anon.status, 302);
  assert.equal((await realFetch(base + '/api/rules')).status, 401);
  const dash = await realFetch(base + '/', { headers: { cookie } }).then((r) => r.text());
  assert.match(dash, /src="\/nav\.js/); // menu trái (nav.js) có Tối ưu tự động
  assert.match(fs.readFileSync(new URL('../public/nav.js', import.meta.url), 'utf8'), /\['\/optimize', 'Tối ưu tự động'/);
});
