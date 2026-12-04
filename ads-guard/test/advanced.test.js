import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.EXPECTED_TIMEZONES = 'Asia/Ho_Chi_Minh';
const { openDb } = await import('../src/db.js');
const { makeCollector } = await import('../src/collector.js');
const { config } = await import('../src/config.js');
const { evaluateRanges, rangeOf, deviceOf } = await import('../src/fraud.js');
const { wastedTerms, queueNegatives } = await import('../src/terms.js');
const { makeSettings } = await import('../src/settings.js');
const { makeTelegram } = await import('../src/telegram.js');

const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36';
function badClicks(c, ip, fp, n, t0) {
  for (let i = 0; i < n; i++) {
    const sid = `${ip}-${fp}-${i}`;
    c.handle({ type: 'pv', sid, pid: sid, url: 'https://x.vn/', gclid: 'G' + sid, timezone: 'Asia/Ho_Chi_Minh', language: 'vi', screen: '412x915', fingerprint: fp }, { ip, userAgent: UA }, t0 + i * 60_000);
    c.handle({ type: 'end', sid, pid: sid, duration_ms: 1200 }, { ip, userAgent: UA }, t0 + i * 60_000 + 1500);
  }
}

test('nhận diện thiết bị & dải IP', () => {
  assert.equal(deviceOf(UA), 'mobile');
  assert.equal(deviceOf('Mozilla/5.0 (iPad; CPU OS 17_0)'), 'tablet');
  assert.equal(deviceOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), 'desktop');
  assert.equal(rangeOf('27.72.104.33'), '27.72.104.0/24');
  assert.equal(rangeOf('2402:800:6314:1a2b:aaaa::1'), '2402:800:6314:1a2b::/64');
});

test('3 IP nghi ảo cùng dải → đề xuất chặn cả dải; có khách thật thì không', () => {
  const db = openDb(':memory:');
  const c = makeCollector(db);
  const t0 = Date.now() - 3600_000;
  badClicks(c, '27.72.104.10', 'a', 5, t0);
  badClicks(c, '27.72.104.55', 'b', 5, t0);
  badClicks(c, '27.72.104.90', 'c', 5, t0);
  badClicks(c, '113.161.5.1', 'd', 5, t0);
  badClicks(c, '113.161.5.2', 'e', 5, t0);
  badClicks(c, '113.161.5.3', 'f', 5, t0);
  db.prepare("INSERT INTO conversions (ip, name, created_at, suspicious) VALUES ('113.161.5.200','form_submit',?,0)").run(Date.now());
  const created = evaluateRanges(db);
  assert.deepEqual(created, ['27.72.104.0/24']);
  const r = db.prepare("SELECT * FROM ip_flags WHERE ip = '27.72.104.0/24'").get();
  assert.equal(r.kind, 'range');
  assert.equal(r.status, 'pending');
});

test('tự duyệt khi điểm rất cao + thiết bị bị chặn quay lại bằng IP mới', () => {
  const db = openDb(':memory:');
  const flags = [];
  const c = makeCollector(db, { onFlag: (ip, kind) => flags.push([ip, kind]) });
  config.autoApproveScore = 90;
  try {
    const t0 = Date.now() - 3600_000;
    badClicks(c, '1.1.1.1', 'doi-thu', 10, t0); // 10 click → điểm 100
    assert.ok(flags.some((f) => f[0] === '1.1.1.1' && f[1] === 'auto'), 'điểm vượt mức tự chặn → tự duyệt');
    const f = db.prepare("SELECT status, auto FROM ip_flags WHERE ip = '1.1.1.1'").get();
    assert.equal(f.status, 'approved'); assert.equal(f.auto, 1);
    // cùng thiết bị, IP mới, chỉ 1 click có tương tác
    const sid = 'quay-lai';
    c.handle({ type: 'pv', sid, pid: sid, url: 'https://x.vn/', gclid: 'Gx', timezone: 'Asia/Ho_Chi_Minh', language: 'vi', screen: '412x915', fingerprint: 'doi-thu' }, { ip: '2.2.2.2', userAgent: UA }, Date.now() - 60_000);
    c.handle({ type: 'end', sid, pid: sid, duration_ms: 1000 }, { ip: '2.2.2.2', userAgent: UA }, Date.now() - 59_000);
    const g = db.prepare("SELECT reasons FROM ip_flags WHERE ip = '2.2.2.2'").get();
    assert.ok(g, 'IP mới của thiết bị đã bị chặn phải bị đánh dấu');
    assert.match(g.reasons, /Thiết bị từng bị chặn/);
  } finally { config.autoApproveScore = 0; }
});

test('từ khóa lãng phí: cụm từ đắt không ra đơn, từ rác, từ chung lặp lại', () => {
  const db = openDb(':memory:');
  const ins = db.prepare('INSERT INTO search_terms VALUES (?,?,?,?,?,?,?,?,?,?)');
  const T = (term, clicks, cost, conv) => ins.run(term, '11', 'Search', '1', 'AG', clicks * 10, clicks, cost, conv, Date.now());
  T('dịch vụ seo', 100, 1_000_000, 10);         // CPA 100k
  T('dịch vụ seo tổng thể', 40, 400_000, 4);
  T('seo website giá rẻ hà nội', 20, 300_000, 0); // đắt, 0 đơn
  T('học seo miễn phí', 2, 10_000, 0);           // từ rác
  T('khóa học seo online', 5, 60_000, 0);
  T('khóa học seo cơ bản', 5, 60_000, 0);
  T('khóa học seo cho người mới', 5, 60_000, 0);
  const w = wastedTerms(db);
  assert.equal(Math.round(w.cpa), 135000); // 1.890.000 ₫ / 14 chuyển đổi
  const names = w.terms.map((t) => t.term);
  assert.ok(names.includes('seo website giá rẻ hà nội'));
  assert.ok(names.includes('học seo miễn phí'));
  assert.ok(!names.includes('dịch vụ seo'));
  assert.ok(w.ngrams.some((g) => g.text === 'khóa học'), 'phải gợi ý cụm "khóa học"');
  queueNegatives(db, [{ campaign_id: '11', text: 'Miễn Phí', match_type: 'PHRASE' }]);
  assert.ok(!wastedTerms(db).terms.some((t) => t.term === 'học seo miễn phí'), 'đã phủ định thì không gợi ý lại');
});

test('Telegram: kết nối, tự lấy chat, cảnh báo IP có nút, bấm nút để chặn', async () => {
  const db = openDb(':memory:');
  const settings = makeSettings(db);
  settings.set({ _publicUrl: 'https://ads.example.vn' });
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const m = String(url).match(/bot([^/]+)\/(\w+)$/);
    const body = JSON.parse(opts.body || '{}');
    sent.push({ method: m[2], body });
    const ok = (result) => new Response(JSON.stringify({ ok: true, result }), { status: 200 });
    if (m[1] === 'bad') return new Response(JSON.stringify({ ok: false, description: 'Unauthorized' }), { status: 401 });
    if (m[2] === 'getMe') return ok({ username: 'mms_guard_bot' });
    if (m[2] === 'getUpdates') return ok([{ message: { chat: { id: -100123, title: 'MMS Ads' } } }]);
    return ok(true);
  };
  try {
    const decided = [];
    const tg = makeTelegram({ db, settings, actions: { decideFlag: async (ip, a) => { decided.push([ip, a]); return { ok: true, status: 'pushed', message: `Đã chặn ${ip}` }; } } });
    await assert.rejects(tg.connectBot('bad'), /token không đúng/);
    assert.equal(await tg.connectBot('123:abc'), 'mms_guard_bot');
    assert.equal(await tg.detectChat(), 'MMS Ads');
    assert.equal(config.telegram.chatId, '-100123');
    const wh = sent.find((s) => s.method === 'setWebhook');
    assert.equal(wh.body.url, 'https://ads.example.vn/tg/webhook');

    db.prepare("INSERT INTO ip_flags (ip, score, reasons, ad_clicks, sessions, first_seen, last_seen, status) VALUES ('9.9.9.9', 85, '[\"+45 5 click\"]', 5, 5, ?, ?, 'pending')").run(Date.now(), Date.now());
    await tg.tick();
    const alert = sent.find((s) => s.method === 'sendMessage' && s.body.text.includes('9.9.9.9'));
    assert.equal(alert.body.reply_markup.inline_keyboard[0][0].callback_data, 'ap|9.9.9.9');
    await tg.tick();
    assert.equal(sent.filter((s) => s.method === 'sendMessage' && s.body.text.includes('9.9.9.9')).length, 1, 'không gửi trùng');

    // Bấm nút trong Telegram
    const secret = settings.get('_tgSecret');
    const fakeReq = (hdr, obj) => Object.assign((async function* () { yield Buffer.from(JSON.stringify(obj)); })(), { headers: hdr });
    const res = { code: 0, writeHead(c) { this.code = c; }, end() {} };
    await tg.handleWebhook(fakeReq({ 'x-telegram-bot-api-secret-token': 'sai' }, {}), res);
    assert.equal(res.code, 403);
    await tg.handleWebhook(fakeReq({ 'x-telegram-bot-api-secret-token': secret }, { callback_query: { id: 'q1', data: 'ap|9.9.9.9', from: { first_name: 'Thịnh' }, message: { message_id: 7, chat: { id: -100999 }, text: 'x' } } }), res);
    assert.deepEqual(decided, [], 'chat lạ không được bấm');
    await tg.handleWebhook(fakeReq({ 'x-telegram-bot-api-secret-token': secret }, { callback_query: { id: 'q2', data: 'ap|9.9.9.9', from: { first_name: 'Thịnh' }, message: { message_id: 7, chat: { id: -100123 }, text: 'x' } } }), res);
    assert.deepEqual(decided, [['9.9.9.9', 'approve']]);
    assert.ok(sent.some((s) => s.method === 'editMessageText' && s.body.text.includes('Đã chặn 9.9.9.9')));

    // Báo cáo ngày
    db.prepare("INSERT INTO ads_daily VALUES (?, '1', 'Search', 'SEARCH', 'ENABLED', 1000, 100, 500000, 5, 0, 2, 600000)").run(new Date(Date.now() + 7 * 3600_000 - 86400_000).toISOString().slice(0, 10));
    const txt = tg.dailyText();
    assert.match(txt, /Chi phí: <b>500\.000 ₫/);
    assert.match(txt, /CPA 100\.000 ₫/);
  } finally { globalThis.fetch = realFetch; }
});
