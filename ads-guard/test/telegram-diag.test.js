// 🔍 Kiểm tra kết nối Telegram: token, nhóm (tự chuyển mã khi nhóm thành siêu nhóm), bot bị xoá, nút bấm trỏ sai địa chỉ / tắt / lỗi.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { makeSettings } = await import('../src/settings.js');
const { makeTelegram } = await import('../src/telegram.js');
const { config, baseConfig } = await import('../src/config.js');

const realFetch = globalThis.fetch;
after(() => { globalThis.fetch = realFetch; });
// Telegram giả: S = trạng thái thật bên Telegram
let S;
const sent = [];
const reply = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url, opts = {}) => {
  const m = /api\.telegram\.org\/bot([^/]+)\/(\w+)$/.exec(String(url));
  if (!m) throw new Error('unexpected ' + url);
  const [, token, method] = m, b = JSON.parse(opts.body || '{}');
  if (token !== S.token) return reply(401, { ok: false, error_code: 401, description: 'Unauthorized' });
  const chatErr = () => (String(b.chat_id) === S.oldChat ? reply(400, { ok: false, description: 'Bad Request: group chat was upgraded to a supergroup chat', parameters: { migrate_to_chat_id: Number(S.chat) } })
    : String(b.chat_id) !== S.chat ? reply(400, { ok: false, description: 'Bad Request: chat not found' }) : null);
  switch (method) {
    case 'getMe': return reply(200, { ok: true, result: { id: 42, is_bot: true, username: 'mms_ads_bot' } });
    case 'getChat': return chatErr() || reply(200, { ok: true, result: { id: Number(S.chat), type: 'supergroup', title: 'Nhóm Ads' } });
    case 'getChatMember': return chatErr() || reply(200, { ok: true, result: { status: S.member } });
    case 'sendMessage': { const e = chatErr(); if (e) return e; sent.push(b); return reply(200, { ok: true, result: { message_id: 1 } }); }
    case 'getWebhookInfo': return reply(200, { ok: true, result: S.webhook });
    case 'setWebhook': S.webhook = { url: b.url, pending_update_count: 0, allowed_updates: b.allowed_updates }; if (b.allowed_updates) S.filter = b.allowed_updates; return reply(200, { ok: true, result: true });
    case 'deleteWebhook': S.webhook = { ...S.webhook, url: '' }; return reply(200, { ok: true, result: true });
    case 'getUpdates': // như Telegram thật: không ghi allowed_updates → dùng lại bộ lọc cũ
      if (b.allowed_updates) S.filter = b.allowed_updates;
      return reply(200, { ok: true, result: (S.updates || []).filter((u) => !S.filter || S.filter.some((k) => k in u)) });
    default: return reply(404, { ok: false, description: 'Not Found' });
  }
};

function setup() {
  const rootDb = openDb(':memory:'), childDb = openDb(':memory:');
  const root = makeSettings(rootDb);
  const child = makeSettings(childDb, { parent: root, target: baseConfig() });
  const tg = makeTelegram({ db: rootDb, settings: root, actions: {}, leads: {} });
  return { root, child, tg, db: rootDb };
}
const lv = (r) => r.checks.map((c) => c.level + ':' + c.title);

test('mọi thứ ổn → toàn ✅; token sai → dừng ngay với hướng dẫn', async () => {
  S = { token: '1:AAA', chat: '-1001', oldChat: '-5', member: 'member', webhook: { url: 'https://ads.vn/tg/webhook', pending_update_count: 0 } };
  const { root, tg } = setup();
  root.set({ 'telegram.botToken': '1:AAA', 'telegram.chatId': '-1001', _publicUrl: 'https://ads.vn' });
  const r = await tg.diagnose();
  assert.equal(r.ok, true);
  assert.deepEqual(lv(r), ['ok:Bot @mms_ads_bot đang hoạt động', 'ok:Gửi tin vào nhóm "Nhóm Ads"', 'ok:Nút bấm trong Telegram hoạt động']);
  assert.equal(root.get('_tgChatTitle'), 'Nhóm Ads');
  S.token = '1:NEW';
  const bad = await tg.diagnose();
  assert.equal(bad.ok, false); assert.equal(bad.checks.length, 1); assert.match(bad.checks[0].detail, /Bot token không đúng.*\/revoke/);
});

test('nhóm thành siêu nhóm: kiểm tra + gửi tin tự chuyển sang mã mới (cả khi dự án dùng nhóm chung)', async () => {
  S = { token: '1:AAA', chat: '-100777', oldChat: '-777', member: 'member', webhook: { url: 'https://ads.vn/tg/webhook' } };
  const { root, child, tg } = setup();
  root.set({ 'telegram.botToken': '1:AAA', 'telegram.chatId': '-777', _tgAgencyChat: '-777', _publicUrl: 'https://ads.vn' });
  const r = await tg.diagnose();
  assert.equal(r.ok, true);
  assert.ok(lv(r).includes('warn:Nhóm đã được Telegram nâng cấp thành siêu nhóm — đã tự chuyển sang mã nhóm mới'));
  assert.equal(root.get('telegram.chatId'), '-100777');
  assert.equal(root.get('_tgAgencyChat'), '-100777'); // nhóm chung của Agency cũng đổi
  assert.equal(child.getAll()['telegram.chatId'], '-100777'); // dự án dùng nhóm chung đổi theo
  // Gửi tin khi mã cũ: tự đổi rồi gửi lại, không mất tin
  root.set({ 'telegram.chatId': '-777' });
  await tg.send('xin chào');
  assert.equal(String(sent.at(-1).chat_id), '-100777'); assert.equal(root.get('telegram.chatId'), '-100777');
  // Dự án con dùng nhóm chung: đổi ở nhóm chung
  root.set({ 'telegram.chatId': '-777', _tgAgencyChat: '-777' });
  const ctg = makeTelegram({ db: openDb(':memory:'), settings: child, actions: {}, leads: {} });
  assert.equal(child.get('_tgChatInherited'), '1');
  // (config toàn cục đang là của gốc → chat_id gửi đi là mã cũ của nhóm chung)
  await ctg.send('tin của dự án con');
  assert.equal(root.get('_tgAgencyChat'), '-100777');
});

test('bot bị xoá khỏi nhóm / nhóm không còn → ⛔ kèm cách sửa', async () => {
  S = { token: '1:AAA', chat: '-1001', oldChat: '-5', member: 'kicked', webhook: { url: 'https://ads.vn/tg/webhook' } };
  const { root, tg } = setup();
  root.set({ 'telegram.botToken': '1:AAA', 'telegram.chatId': '-1001', _publicUrl: 'https://ads.vn' });
  let r = await tg.diagnose();
  assert.ok(lv(r).includes('bad:Bot đã bị xoá khỏi nhóm "Nhóm Ads"'));
  root.set({ 'telegram.chatId': '-999' });
  r = await tg.diagnose();
  const c = r.checks.find((x) => x.title === 'Bot không vào được nhóm nhận tin');
  assert.equal(c.level, 'bad'); assert.match(c.detail, /bot đã bị xoá khỏi nhóm/);
  await assert.rejects(tg.send('x'), /Không tìm thấy nhóm/);
});

test('nút bấm: trỏ về địa chỉ khác / đang tắt / lỗi gần đây → nút "Nối lại" sửa được', async () => {
  const now = Date.now();
  S = { token: '1:AAA', chat: '-1001', oldChat: '-5', member: 'member', webhook: { url: 'https://cu.up.railway.app/tg/webhook', pending_update_count: 3 } };
  const { root, tg } = setup();
  root.set({ 'telegram.botToken': '1:AAA', 'telegram.chatId': '-1001', _publicUrl: 'https://ads.vn' });
  let r = await tg.diagnose(now);
  let w = r.checks.at(-1);
  assert.equal(w.level, 'bad'); assert.equal(w.fix, 'webhook'); assert.match(w.detail, /cu\.up\.railway\.app.*https:\/\/ads\.vn\/tg\/webhook/);
  r = await tg.fixWebhook();
  assert.equal(S.webhook.url, 'https://ads.vn/tg/webhook'); assert.equal(r.checks.at(-1).level, 'ok');
  assert.ok(root.get('_tgSecret'));
  S.webhook = { url: '' };
  assert.equal((await tg.diagnose(now)).checks.at(-1).title, 'Nút bấm (Chặn / Duyệt) trong Telegram đang tắt');
  S.webhook = { url: 'https://ads.vn/tg/webhook', last_error_date: Math.floor(now / 1000) - 600, last_error_message: 'Wrong response from the webhook: 502 Bad Gateway', pending_update_count: 2 };
  w = (await tg.diagnose(now)).checks.at(-1);
  assert.equal(w.level, 'warn'); assert.match(w.detail, /502 Bad Gateway.*2 lượt bấm đang chờ/);
  root.set({ _publicUrl: 'http://localhost:3000' });
  assert.match((await tg.diagnose(now)).checks.at(-1).title, /chưa dùng được/);
  await assert.rejects(tg.fixWebhook(), /Cần địa chỉ https/);
  assert.equal(config.telegram.chatId, '-1001');
});

test('Lấy Chat tự động: không bị bộ lọc cũ của nút bấm che tin nhắn; nhận tin qua webhook; lưu lại token cùng bot giữ nhóm', async () => {
  S = { token: '1:AAA', chat: '-1009', member: 'member', webhook: { url: '' }, filter: ['callback_query'], updates: [{ update_id: 1, message: { chat: { id: -1009, type: 'supergroup', title: 'Nhóm Sale' }, text: '/start@mms_ads_bot' } }] };
  const { root, tg } = setup();
  root.set({ _publicUrl: 'https://ads.vn' });
  assert.equal(await tg.connectBot('1:AAA'), 'mms_ads_bot');
  assert.equal(await tg.detectChat(), 'Nhóm Sale');
  assert.equal(root.get('telegram.chatId'), '-1009');
  assert.deepEqual(S.webhook.allowed_updates, ['callback_query', 'message', 'my_chat_member', 'channel_post']);

  // Lưu lại đúng token cũ → không mất nhóm
  await tg.connectBot('1:AAA');
  assert.equal(root.get('telegram.chatId'), '-1009');

  // Webhook đang bật: tin nhắn đi vào webhook (getUpdates trống) → vẫn lấy được nhóm
  S.updates = []; root.set({ 'telegram.chatId': '' });
  const hook = (u) => {
    const req = { headers: { 'x-telegram-bot-api-secret-token': root.get('_tgSecret') }, async *[Symbol.asyncIterator]() { yield JSON.stringify(u); } };
    const res = { code: 0, writeHead(c) { this.code = c; }, end() {} };
    return tg.handleWebhook(req, res).then(() => res.code);
  };
  assert.equal(await hook({ update_id: 2, my_chat_member: { chat: { id: -1010, type: 'group', title: 'Nhóm Mới' }, new_chat_member: { status: 'member' } } }), 200);
  assert.equal(await hook({ update_id: 3, my_chat_member: { chat: { id: -1011, type: 'group', title: 'Nhóm Bỏ' }, new_chat_member: { status: 'left' } } }), 200);
  assert.equal(await tg.detectChat(), 'Nhóm Mới');
  assert.equal(root.get('telegram.chatId'), '-1010');
  assert.ok(S.webhook.url, 'nút bấm được bật lại');

  // Không có tin nào → hướng dẫn gõ /start@bot trong nhóm, nút bấm vẫn bật lại
  root.set({ _tgLastChat: null });
  await assert.rejects(tg.detectChat(), /\/start@mms_ads_bot/);
  assert.equal(S.webhook.url, 'https://ads.vn/tg/webhook');

  // Kiểm tra kết nối nhắc cập nhật webhook cũ (chỉ nhận lượt bấm)
  root.set({ 'telegram.chatId': '-1009' });
  S.webhook = { url: 'https://ads.vn/tg/webhook', allowed_updates: ['callback_query'] };
  const r = await tg.diagnose();
  assert.ok(r.checks.some((c) => c.level === 'warn' && c.fix === 'webhook' && /đã cũ/.test(c.title)));
  // Bot khác → xoá nhóm cũ
  S.token = '2:BBB';
  const realGetMe = globalThis.fetch;
  globalThis.fetch = async (url, o) => (/getMe$/.test(url) ? reply(200, { ok: true, result: { id: 7, username: 'bot_khac' } }) : realGetMe(url, o));
  await tg.connectBot('2:BBB');
  globalThis.fetch = realGetMe;
  assert.ok(!root.get('telegram.chatId'));
});

test('chọn loại thông báo theo dự án: loại tắt thì bỏ qua (không dồn lại), loại bật vẫn gửi', async () => {
  S = { token: '1:AAA', chat: '-1001', member: 'member', webhook: { url: '' } };
  sent.length = 0;
  const { root, child, tg, db } = setup();
  root.set({ 'telegram.botToken': '1:AAA', 'telegram.chatId': '-1001', 'telegram.mute': 'fraud,reports,lạ' });
  assert.deepEqual(tg.status().mute.sort(), ['fraud', 'reports']);
  assert.equal(tg.muted('fraud'), true); assert.equal(tg.muted('leads'), false);
  // IP click ảo khi đang tắt: không gửi, đánh dấu đã báo để bật lại không bị dồn tin cũ
  db.prepare("INSERT INTO ip_flags (ip, score, reasons, ad_clicks, sessions, first_seen, last_seen, status) VALUES ('9.9.9.9', 85, '[]', 5, 5, ?, ?, 'pending')").run(Date.now(), Date.now());
  await tg.flushFlags();
  assert.equal(db.prepare("SELECT notified FROM ip_flags WHERE ip = '9.9.9.9'").get().notified, 1);
  await tg.sendAs('fraud')('tin click ảo');
  await tg.sendAs('leads')('tin lead');
  await tg.send('tin hệ thống');
  assert.deepEqual(sent.map((b) => b.text), ['tin lead', 'tin hệ thống']);
  // dự án con có cài đặt riêng, không lấy theo gốc
  assert.equal(child.get('telegram.mute'), null);
  root.set({ 'telegram.mute': '' });
  assert.equal(tg.muted('fraud'), false);
});

test('nhiều nhóm cho 1 dự án: thêm nhóm vừa nhắn, mỗi nhóm nhận đúng loại, nút bấm dùng được, tự đổi mã khi thành siêu nhóm', async () => {
  S = { token: '1:AAA', chat: '-1001', member: 'member', webhook: { url: '' }, updates: [] };
  sent.length = 0;
  const { root, tg } = setup();
  root.set({ 'telegram.botToken': '1:AAA', 'telegram.chatId': '-1001', _tgBotUsername: 'mms_ads_bot', 'telegram.mute': 'leads' });
  // chưa nhắn trong nhóm mới → chỉ thấy nhóm chính → báo hướng dẫn
  S.updates = [{ update_id: 1, message: { chat: { id: -1001, type: 'supergroup', title: 'Nhóm Chính' }, text: 'x' } }];
  await assert.rejects(tg.addRoute(), /nhóm chính.*\/start@mms_ads_bot/);
  // nhóm sale gõ /start → thêm được, mặc định nhận lead
  S.updates.push({ update_id: 2, message: { chat: { id: -1002, type: 'supergroup', title: 'Nhóm Sale' }, text: '/start@mms_ads_bot' } });
  const okChat = new Set(['-1001', '-1002']);
  const prev = globalThis.fetch;
  globalThis.fetch = async (url, o) => {
    const b = JSON.parse(o.body || '{}');
    if (/sendMessage$/.test(url) && okChat.has(String(b.chat_id))) { sent.push(b); return reply(200, { ok: true, result: {} }); }
    if (/sendMessage$/.test(url) && String(b.chat_id) === '-5') return reply(400, { ok: false, description: 'Bad Request: group chat was upgraded to a supergroup chat', parameters: { migrate_to_chat_id: -1005 } });
    if (/sendMessage$/.test(url) && String(b.chat_id) === '-1005') { sent.push(b); return reply(200, { ok: true, result: {} }); }
    return prev(url, o);
  };
  try {
    assert.equal(await tg.addRoute(), 'Nhóm Sale');
    await assert.rejects(tg.addRoute(), /đã có trong danh sách/);
    assert.deepEqual(tg.status().routes, [{ id: '-1002', title: 'Nhóm Sale', kinds: ['leads'] }]);
    sent.length = 0;
    await tg.sendAs('leads')('lead mới');   // nhóm chính tắt lead → chỉ nhóm sale
    await tg.sendAs('fraud')('click ảo');   // chỉ nhóm chính
    assert.deepEqual(sent.map((b) => `${b.chat_id}:${b.text}`), ['-1002:lead mới', '-1001:click ảo']);
    assert.throws(() => tg.setRoute('-1002', ['lạ']), /không hợp lệ/);
    tg.setRoute('-1002', ['leads', 'fraud']);
    sent.length = 0;
    await tg.sendAs('fraud')('ip ảo');
    assert.deepEqual(sent.map((b) => b.chat_id), ['-1001', '-1002']);
    // nút bấm trong nhóm phụ được chấp nhận, nhóm lạ thì không
    const answers = [];
    globalThis.fetch = ((f) => async (url, o) => { if (/answerCallbackQuery$/.test(url)) { answers.push(JSON.parse(o.body).text); return reply(200, { ok: true, result: true }); } return f(url, o); })(globalThis.fetch);
    await tg.handleCallback({ id: 'q1', message: { chat: { id: -9999 } } }, 'ap|1.1.1.1');
    assert.deepEqual(answers, ['Không có quyền']);
    // nhóm phụ được nâng thành siêu nhóm → tự đổi mã
    const rs = JSON.parse(root.get('_tgRoutes')); rs[0].id = '-5'; root.set({ _tgRoutes: JSON.stringify(rs) });
    sent.length = 0;
    await tg.sendAs('fraud')('ip 2');
    assert.equal(tg.status().routes[0].id, '-1005');
    assert.deepEqual(sent.map((b) => String(b.chat_id)), ['-1001', '-1005']);
    // chọn nhóm phụ làm nhóm chính → bỏ khỏi danh sách để không gửi trùng
    S.updates.push({ update_id: 3, message: { chat: { id: -1005, type: 'supergroup', title: 'Nhóm Sale' }, text: '/start' } });
    await tg.detectChat();
    assert.deepEqual(tg.status().routes, []);
    tg.removeRoute('-1005');
  } finally { globalThis.fetch = prev; }
});
