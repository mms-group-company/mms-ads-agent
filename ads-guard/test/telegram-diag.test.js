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
    case 'setWebhook': S.webhook = { url: b.url, pending_update_count: 0 }; return reply(200, { ok: true, result: true });
    default: return reply(404, { ok: false, description: 'Not Found' });
  }
};

function setup() {
  const rootDb = openDb(':memory:'), childDb = openDb(':memory:');
  const root = makeSettings(rootDb);
  const child = makeSettings(childDb, { parent: root, target: baseConfig() });
  const tg = makeTelegram({ db: rootDb, settings: root, actions: {}, leads: {} });
  return { root, child, tg };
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
  root.set({ 'telegram.botToken': '1:AAA', 'telegram.chatId': '-777', _publicUrl: 'https://ads.vn' });
  const r = await tg.diagnose();
  assert.equal(r.ok, true);
  assert.ok(lv(r).includes('warn:Nhóm đã được Telegram nâng cấp thành siêu nhóm — đã tự chuyển sang mã nhóm mới'));
  assert.equal(root.get('telegram.chatId'), '-100777');
  assert.equal(child.getAll()['telegram.chatId'], '-100777'); // dự án dùng nhóm chung đổi theo
  // Gửi tin khi mã cũ: tự đổi rồi gửi lại, không mất tin
  root.set({ 'telegram.chatId': '-777' });
  await tg.send('xin chào');
  assert.equal(String(sent.at(-1).chat_id), '-100777'); assert.equal(root.get('telegram.chatId'), '-100777');
  // Dự án con dùng nhóm chung: đổi ở nhóm chung
  root.set({ 'telegram.chatId': '-777' });
  const ctg = makeTelegram({ db: openDb(':memory:'), settings: child, actions: {}, leads: {} });
  assert.equal(child.get('_tgChatInherited'), '1');
  // (config toàn cục đang là của gốc → chat_id gửi đi là mã cũ của nhóm chung)
  await ctg.send('tin của dự án con');
  assert.equal(root.get('telegram.chatId'), '-100777');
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
