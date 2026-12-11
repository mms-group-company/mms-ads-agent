// Báo Telegram ngay khi khách bấm gọi / bấm Zalo, kèm nút Thành khách / Không phải khách / Rác.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { makeSettings } = await import('../src/settings.js');
const { makeTelegram } = await import('../src/telegram.js');
const { makeLeads } = await import('../src/leads.js');
const { makeConvCheck } = await import('../src/convcheck.js');

const realFetch = globalThis.fetch;
after(() => { globalThis.fetch = realFetch; });
const sent = [], answers = [], edits = [];
const reply = (o) => new Response(JSON.stringify({ ok: true, result: o }), { status: 200, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url, opts = {}) => {
  const m = /\/(\w+)$/.exec(String(url)), b = JSON.parse(opts.body || '{}');
  if (m[1] === 'sendMessage') sent.push(b);
  if (m[1] === 'answerCallbackQuery') answers.push(b.text);
  if (m[1] === 'editMessageText') edits.push(b.text);
  return reply(true);
};

const conv = (db, o) => Number(db.prepare(`INSERT INTO conversions (ip, name, gclid, utm_campaign, page_url, meta, created_at, suspicious, chk_left)
  VALUES (:ip, :name, :gclid, :camp, :url, :meta, :at, :sus, :left)`).run({ ip: '1.1.1.1', gclid: null, camp: null, url: 'https://shop.vn/lien-he?a=1', meta: null, sus: 0, left: null, ...o }).lastInsertRowid);

function setup() {
  const db = openDb(':memory:');
  const settings = makeSettings(db);
  settings.set({ 'telegram.botToken': '1:AAA', 'telegram.chatId': '-1001', _tgWebhook: 'https://ads.vn', _publicUrl: 'https://ads.vn' });
  const leads = makeLeads(db);
  const cc = makeConvCheck({ db, settings, leads, telegram: { enabled: () => true, send: async () => {} }, dashUrl: () => '' });
  const tg = makeTelegram({ db, settings, actions: {}, leads });
  tg.setContacts(cc);
  return { db, settings, cc, tg, leads };
}

test('bấm gọi / Zalo: báo ngay (sau 30 giây), bỏ click ảo + bấm gọi bị lọc, không báo lại, có nút xử lý', async () => {
  const { db, settings, tg, leads } = setup();
  const now = Date.now();
  conv(db, { name: 'call_click', at: now - 10 * 60_000 }); // có từ trước khi bật → không báo dồn
  tg.start().forEach(clearInterval);
  sent.length = 0;
  const call = conv(db, { name: 'call_click', gclid: 'G1', camp: 'Tìm kiếm - Sofa', at: now - 60_000, meta: JSON.stringify({ ck: 1 }), left: 1 });
  conv(db, { name: 'zalo_click', at: now - 50_000 });
  conv(db, { name: 'call_click', at: now - 45_000, sus: 1 });                                  // click ảo
  conv(db, { name: 'call_click', at: now - 40_000, meta: JSON.stringify({ ck: 1 }), left: 0 });  // không mở trình gọi
  conv(db, { name: 'form_submit', at: now - 40_000 });                                          // form → đã có báo lead riêng
  conv(db, { name: 'zalo_click', at: now - 5_000 });                                            // chưa đủ 30 giây
  await tg.flushContacts(now);
  assert.equal(sent.length, 2);
  assert.match(sent[0].text, /☎️ <b>Khách vừa bấm gọi<\/b>[\s\S]*Google Ads · Tìm kiếm - Sofa[\s\S]*\/lien-he[\s\S]*Đã mở trình gọi/);
  assert.deepEqual(sent[0].reply_markup.inline_keyboard[0].map((b) => b.callback_data), [`ct|${call}|lead`, `ct|${call}|none`, `ct|${call}|junk`]);
  assert.match(sent[1].text, /💬 <b>Khách vừa bấm Zalo<\/b>[\s\S]*Không qua quảng cáo/);
  await tg.flushContacts(now);
  assert.equal(sent.length, 2, 'không báo lại');
  await tg.flushContacts(now + 60_000);
  assert.equal(sent.length, 3, 'lượt Zalo mới đủ 30 giây thì báo');

  // Bấm "Thành khách" trong Telegram → tạo lead, gắn đúng liên hệ
  await tg.handleCallback({ id: 'q', from: { first_name: 'An' }, message: { chat: { id: -1001 }, message_id: 5, text: 'x' } }, `ct|${call}|lead`);
  assert.match(answers.at(-1), /Đã chuyển thành khách — lead #\d+/);
  assert.equal(db.prepare('SELECT handled FROM conversions WHERE id = ?').get(call).handled, 'lead');
  assert.equal(db.prepare('SELECT source, assigned_to FROM leads WHERE conv_id = ?').get(call).source, 'call');
  await tg.handleCallback({ id: 'q2', from: {}, message: { chat: { id: -1001 }, message_id: 5, text: 'x' } }, `ct|${call}|junk`);
  assert.match(answers.at(-1), /đã được xử lý/);

  // Chế độ "chỉ Google Ads" / "tắt" / "tất cả"
  sent.length = 0;
  settings.set({ contactAlerts: 'ads' });
  conv(db, { name: 'zalo_click', at: now + 60_000 });
  conv(db, { name: 'call_click', gclid: 'G2', at: now + 61_000 });
  await tg.flushContacts(now + 120_000);
  assert.equal(sent.length, 1); assert.match(sent[0].text, /Google Ads/);
  settings.set({ contactAlerts: 'off' });
  conv(db, { name: 'call_click', at: now + 130_000 });
  await tg.flushContacts(now + 200_000);
  assert.equal(sent.length, 1);
  settings.set({ contactAlerts: 'all' });
  conv(db, { name: 'call_click', at: now + 210_000, sus: 1 });
  await tg.flushContacts(now + 300_000);
  assert.equal(sent.length, 2, 'bật lại không báo dồn lượt lúc tắt; chế độ tất cả báo cả click ảo');
  assert.match(sent[1].text, /Nghi click ảo/);

  // Tắt loại "lead" ở nhóm chính → không gửi
  settings.set({ 'telegram.mute': 'leads' });
  conv(db, { name: 'call_click', at: now + 310_000 });
  await tg.flushContacts(now + 400_000);
  assert.equal(sent.length, 2);
});
