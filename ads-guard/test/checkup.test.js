// Kiểm tra hệ thống (50) + các bước nhận khách mới (51)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');

let server, base, db;
before(async () => {
  db = openDb(':memory:');
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
const post = (p, body, cookie) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body || {}) })
  .then(async (r) => ({ ...(await r.clone().json().catch(() => ({}))), code: r.status, cookie: r.headers.get('set-cookie')?.split(';')[0] }));
const getJ = (p, cookie) => fetch(base + p, { headers: { cookie }, redirect: 'manual' }).then(async (r) => ({ ...(await r.json().catch(() => ({}))), code: r.status }));

test('thêm khách → sang các bước nhận khách, kiểm tra từng mục, phân quyền', async () => {
  const owner = (await post('/api/auth/login', { user: 'admin', password: 'matkhau-test-1' })).cookie;
  const c = await post('/api/clients', { name: 'Spa Hoa Mai' }, owner);
  assert.ok(c.ok && c.id);
  assert.equal(c.onboard, `/status?c=${c.id}&new=1`);

  // Trang HTML
  const page = await fetch(base + '/status', { headers: { cookie: owner } });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Kiểm tra hệ thống/);

  let d = await getJ(`/api/status?c=${c.id}`, owner);
  assert.equal(d.code, 200);
  const cl = d.clients[0], by = Object.fromEntries(cl.items.map((x) => [x.key, x]));
  assert.equal(by.tracking.status, 'todo');
  assert.equal(by.ads.status, 'todo');
  assert.equal(by.telegram.status, 'todo');
  assert.equal(by.report.status, 'todo');
  assert.equal(by.industry.status, 'todo');
  assert.ok(by.tracking.fix.href.startsWith('/c/spa-hoa-mai/settings'));
  assert.equal(cl.progress.done, 0);
  assert.ok(d.industries['tham-my']);
  assert.ok(d.people.some((p) => p.id === 0));

  // Nhập thông tin + có lượt truy cập → các mục chuyển "ok"
  assert.equal((await post(`/api/clients/${c.id}`, { website: 'spahoamai.vn', report_emails: 'gd@spahoamai.vn', industry: 'tham-my' }, owner)).code, 200);
  const e = server.clients.all().find((x) => x.row.id === c.id);
  e.ws.db.prepare("INSERT INTO sessions (id, started_at, last_seen_at, ip) VALUES ('s1', ?, ?, '1.2.3.4')").run(Date.now() - 60_000, Date.now() - 60_000);
  // Người phụ trách (chỉ chủ)
  assert.equal((await post(`/api/status/${c.id}/owner`, { user: 0 }, owner)).code, 200);
  d = await getJ(`/api/status?c=${c.id}`, owner);
  const b2 = Object.fromEntries(d.clients[0].items.map((x) => [x.key, x]));
  assert.equal(b2.industry.status, 'ok');
  assert.equal(b2.report.status, 'ok');
  assert.equal(b2.tracking.status, 'ok');
  assert.equal(b2.owner.status, 'ok');
  assert.ok(d.clients[0].progress.done >= 3);

  // Lỗi gửi báo cáo gần đây → đỏ
  db.prepare("INSERT INTO sync_log (source, ok, message, at) VALUES (?, 0, 'SMTP từ chối', ?)").run(`report_${c.id}`, Date.now());
  d = await getJ('/api/status', owner);
  const mine = d.clients.find((x) => x.id === c.id);
  assert.equal(mine.items.find((x) => x.key === 'report').status, 'bad');
  assert.equal(mine.level, 'bad');
  assert.ok(d.summary.bad >= 1);
  assert.ok(d.agency.some((x) => x.key === 'smtp' && x.status === 'todo'));

  // Telegram thử khi chưa kết nối → báo lỗi rõ
  const tg = await post(`/api/status/${c.id}/tg-test`, {}, owner);
  assert.equal(tg.code, 400);
  assert.match(tg.error, /chưa kết nối Telegram/);

  // Nhân viên quảng cáo (không có quyền quản lý khách) bị chặn; quản lý thấy khách được giao, không thấy mục agency
  const e2 = (await post('/api/clients', { name: 'Nha khoa Khác' }, owner));
  await post('/api/users', { name: 'Lan', username: 'lan', role: 'ads', clients: [e.ws.id], password: 'matkhau-lan-1', mustChange: false }, owner);
  await post('/api/users', { name: 'Hùng', username: 'hung', role: 'manager', clients: [e.ws.id], password: 'matkhau-hung-1', mustChange: false }, owner);
  const lan = (await post('/api/auth/login', { user: 'lan', password: 'matkhau-lan-1' })).cookie;
  assert.equal((await getJ('/api/status', lan)).code, 403);
  const hung = (await post('/api/auth/login', { user: 'hung', password: 'matkhau-hung-1' })).cookie;
  d = await getJ('/api/status', hung);
  assert.equal(d.code, 200);
  assert.deepEqual(d.clients.map((x) => x.id), [c.id]);
  assert.equal(d.agency.length, 0);
  assert.equal((await getJ(`/api/status?c=${e2.id}`, hung)).code, 404);
  assert.equal((await post(`/api/status/${c.id}/owner`, { user: '' }, hung)).code, 400);
});

test('📨 Nhóm Telegram theo dự án: thấy dự án gửi chung, chọn nhóm riêng (có tin xác nhận), gửi lỗi thì giữ nguyên, quay lại nhóm chung', async () => {
  const owner = (await post('/api/auth/login', { user: 'admin', password: 'matkhau-test-1' })).cookie;
  const c = await post('/api/clients', { name: 'Nha khoa Sao Mai' }, owner);
  const all = server.clients.all(), root = all.find((x) => !x.row.slug), e = all.find((x) => x.row.id === c.id);
  const real = globalThis.fetch, sent = [];
  globalThis.fetch = async (url, o) => {
    if (!String(url).includes('api.telegram.org')) return real(url, o);
    const b = JSON.parse(o.body || '{}');
    if (/sendMessage$/.test(url) && String(b.chat_id) === '-300') return new Response(JSON.stringify({ ok: false, description: 'Forbidden: bot was kicked from the group chat' }), { status: 403 });
    if (/sendMessage$/.test(url)) sent.push(b);
    return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
  };
  try {
    root.ws.settings.set({ 'telegram.botToken': '1:AAA', _tgAgencyChat: '-100', _tgAgencyTitle: 'Nhóm Agency', _tgBotUsername: 'mms_bot' });
    root.ws.telegram.rememberChats([{ id: -200, title: 'Nha khoa Sao Mai - Ads' }, { id: -300, title: 'Nhóm cũ' }]);
    let t = await getJ('/api/status/tg', owner);
    assert.equal(t.code, 200); assert.equal(t.bot, 'mms_bot');
    let p = t.projects.find((x) => x.id === c.id);
    assert.equal(p.inherited, true);
    assert.deepEqual(t.chats.map((x) => x.id).sort(), ['-100', '-200', '-300']);

    const r = await post(`/api/status/${c.id}/tg-chat`, { chatId: '-200' }, owner);
    assert.equal(r.code, 200); assert.match(r.message, /Nha khoa Sao Mai → "Nha khoa Sao Mai - Ads"/);
    assert.equal(String(sent.at(-1).chat_id), '-200'); assert.match(sent.at(-1).text, /Nhóm này sẽ nhận thông báo của <b>Nha khoa Sao Mai<\/b>/);
    p = r.projects.find((x) => x.id === c.id);
    assert.equal(p.inherited, false); assert.equal(p.chatId, '-200');
    assert.equal(e.ws.run(() => e.ws.telegram.status().chatId), '-200');

    const bad = await post(`/api/status/${c.id}/tg-chat`, { chatId: '-300' }, owner);
    assert.equal(bad.code, 400); assert.match(bad.error, /Không gửi được vào "Nhóm cũ"/);
    assert.equal(e.ws.run(() => e.ws.telegram.status().chatId), '-200', 'gửi lỗi → giữ nhóm cũ');
    assert.equal((await post(`/api/status/${c.id}/tg-chat`, { chatId: '-999' }, owner)).code, 400);
    // Dự án gốc cũng như mọi dự án: bỏ nhóm riêng → dùng nhóm chung của Agency
    const rb = await post(`/api/status/${root.row.id}/tg-chat`, { chatId: '' }, owner);
    assert.equal(rb.code, 200); assert.match(rb.message, /dùng nhóm chung của Agency/);
    assert.equal(rb.projects.find((x) => x.id === root.row.id).inherited, true);

    const back = await post(`/api/status/${c.id}/tg-chat`, { chatId: '' }, owner);
    assert.equal(back.code, 200);
    assert.equal(back.projects.find((x) => x.id === c.id).inherited, true);
    assert.equal(e.ws.run(() => e.ws.telegram.status().chatId), '-100');
  } finally { globalThis.fetch = real; }
});

test('👤 Khách không có nhóm: link t.me/<bot>?start=<mã> → khách bấm Start là nhận tin dự án (chỉ xem), /stop để ngừng, đổi link thì link cũ hết hạn', async () => {
  const owner = (await post('/api/auth/login', { user: 'admin', password: 'matkhau-test-1' })).cookie;
  const c = await post('/api/clients', { name: 'Thẩm mỹ Ngọc Lan' }, owner);
  const all = server.clients.all(), root = all.find((x) => !x.row.slug), e = all.find((x) => x.row.id === c.id);
  const real = globalThis.fetch, sent = [], answers = [];
  globalThis.fetch = async (url, o) => {
    if (!String(url).includes('api.telegram.org')) return real(url, o);
    const b = JSON.parse(o.body || '{}');
    if (/sendMessage$/.test(url)) sent.push(b);
    if (/answerCallbackQuery$/.test(url)) answers.push(b.text);
    return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
  };
  const hook = (u) => real(base + '/tg/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': root.ws.settings.get('_tgSecret') }, body: JSON.stringify(u) });
  try {
    root.ws.settings.set({ 'telegram.botToken': '1:AAA', _tgAgencyChat: '-100', _tgBotUsername: 'mms_bot', _tgSecret: 'b'.repeat(48) });
    const slug = e.row.slug;
    const inv = await post(`/c/${slug}/api/telegram/invite`, { kinds: ['leads', 'reports'] }, owner);
    assert.equal(inv.code, 200);
    const link = inv.telegram.invite, code = link.split('start=')[1];
    assert.match(link, /^https:\/\/t\.me\/mms_bot\?start=[A-Za-z0-9_-]{16}$/);
    assert.equal((await post(`/c/${slug}/api/telegram/invite`, { kinds: [] }, owner)).code, 400);

    // Khách bấm Start
    assert.equal((await hook({ update_id: 1, message: { chat: { id: 555, type: 'private', first_name: 'Chị', last_name: 'Lan' }, text: `/start ${code}` } })).status, 200);
    assert.deepEqual(e.ws.run(() => e.ws.telegram.status().routes), [{ id: '555', title: 'Chị Lan', kinds: ['leads', 'reports'], viewer: true }]);
    assert.match(sent.at(-1).text, /Bạn sẽ nhận thông báo của <b>Thẩm mỹ Ngọc Lan<\/b>.*lead, báo cáo/);
    await hook({ update_id: 2, message: { chat: { id: 555, type: 'private', first_name: 'Chị' }, text: `/start ${code}` } }); // bấm lại không thêm trùng
    assert.equal(e.ws.run(() => e.ws.telegram.status().routes.length), 1);

    // Tin lead đến cả nhóm chung (có nút) và khách (không nút); khách không bấm nút được
    sent.length = 0;
    await e.ws.run(() => e.ws.telegram.sendAs('leads')('🆕 Lead mới', { reply_markup: { inline_keyboard: [[{ text: 'x', callback_data: 'y' }]] } }));
    assert.deepEqual(sent.map((b) => [String(b.chat_id), !!b.reply_markup]), [['-100', true], ['555', false]]);
    await e.ws.run(() => e.ws.telegram.sendAs('fraud')('click ảo'));
    assert.equal(sent.filter((b) => String(b.chat_id) === '555').length, 1, 'khách không nhận loại không chọn');
    await e.ws.run(() => e.ws.telegram.handleCallback({ id: 'q', message: { chat: { id: 555 } } }, 'ap|1.1.1.1'));
    assert.equal(answers.at(-1), 'Không có quyền');

    // /stop → ngừng
    await hook({ update_id: 3, message: { chat: { id: 555, type: 'private' }, text: '/stop' } });
    assert.equal(e.ws.run(() => e.ws.telegram.status().routes.length), 0);
    assert.match(sent.at(-1).text, /Đã ngừng gửi/);

    // Đổi link → mã cũ hết hạn
    const inv2 = await post(`/c/${slug}/api/telegram/invite`, { renew: true }, owner);
    assert.notEqual(inv2.telegram.invite, link);
    await hook({ update_id: 4, message: { chat: { id: 777, type: 'private', first_name: 'B' }, text: `/start ${code}` } });
    assert.match(sent.at(-1).text, /không còn hiệu lực/);
    assert.equal(e.ws.run(() => e.ws.telegram.status().routes.length), 0);
    // Khách chặn bot → bỏ khỏi danh sách
    await hook({ update_id: 5, message: { chat: { id: 888, type: 'private', first_name: 'C' }, text: `/start ${inv2.telegram.invite.split('start=')[1]}` } });
    assert.equal(e.ws.run(() => e.ws.telegram.status().routes.length), 1);
    await hook({ update_id: 6, my_chat_member: { chat: { id: 888, type: 'private' }, new_chat_member: { status: 'kicked' } } });
    assert.equal(e.ws.run(() => e.ws.telegram.status().routes.length), 0);
  } finally { globalThis.fetch = real; }
});

test('📨 Telegram Agency (Điều hành): nhóm chung chỉ nhận tin Agency; chat riêng nhận tin dự án chưa có nhóm; dự án gốc như mọi dự án', async () => {
  const owner = (await post('/api/auth/login', { user: 'admin', password: 'matkhau-test-1' })).cookie;
  const c1 = await post('/api/clients', { name: 'Spa Hoa Mai' }, owner), c2 = await post('/api/clients', { name: 'Gara Minh Phát' }, owner);
  const all = server.clients.all(), root = all.find((x) => !x.row.slug), e1 = all.find((x) => x.row.id === c1.id), e2 = all.find((x) => x.row.id === c2.id);
  const real = globalThis.fetch, sent = [];
  globalThis.fetch = async (url, o) => {
    if (!String(url).includes('api.telegram.org')) return real(url, o);
    const b = JSON.parse(o.body || '{}');
    if (/sendMessage$/.test(url)) sent.push(b);
    return new Response(JSON.stringify({ ok: true, result: /getMe$/.test(url) ? { id: 1, username: 'mms_bot' } : true }), { status: 200 });
  };
  const hook = (u) => real(base + '/tg/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': root.ws.settings.get('_tgSecret') }, body: JSON.stringify(u) });
  const st = (w) => w.ws.run(() => w.ws.telegram.status());
  try {
    root.ws.settings.set({ 'telegram.botToken': '', 'telegram.chatId': '', _tgAgencyChat: null, _tgDmId: null, _tgSecret: 'c'.repeat(48) });
    assert.equal((await post(`/api/clients/${root.row.id}`, { name: 'Thiên Kim Corp' }, owner)).ok, true);
    // Bước 1: token (chỉ chủ agency, ở trang Điều hành)
    assert.match((await post('/api/status/tg/token', { token: 'sai' }, owner)).error, /không đúng dạng/);
    let r = await post('/api/status/tg/token', { token: '1:' + 'A'.repeat(35) }, owner);
    assert.equal(r.code, 200); assert.equal(r.bot, 'mms_bot'); assert.equal(r.agency, null);
    // Nhóm chung của Agency
    root.ws.telegram.rememberChats([{ id: -100, title: 'Nhóm Agency' }, { id: -400, title: 'Gara - Ads' }]);
    r = await post('/api/status/tg/group', { chatId: '-100' }, owner);
    assert.equal(r.code, 200); assert.deepEqual(r.agency, { id: '-100', title: 'Nhóm Agency' });
    assert.equal(String(sent.at(-1).chat_id), '-100'); assert.match(sent.at(-1).text, /nhóm chung của Agency/);
    assert.equal((await post(`/api/status/${c2.id}/tg-chat`, { chatId: '-400' }, owner)).code, 200);
    // Tin cấp agency: không ghi tên dự án; dự án gốc ghi tên như mọi dự án
    sent.length = 0;
    await root.ws.run(() => root.ws.telegram.sendAgency('👔 Bản tin'));
    await root.ws.run(() => root.ws.telegram.send('lead gốc'));
    assert.deepEqual(sent.map((b) => [String(b.chat_id), b.text.split('\n')[0]]), [['-100', '👔 Bản tin'], ['-100', '🏷 <b>Thiên Kim Corp</b>']]);
    assert.equal(st(root).chatInherited, true);

    // Chat riêng
    r = await post('/api/status/tg/dm', {}, owner);
    const code = r.dmLink.split('start=')[1];
    assert.match(r.dmLink, /^https:\/\/t\.me\/mms_bot\?start=dm[A-Za-z0-9_-]{16}$/);
    await hook({ update_id: 1, message: { chat: { id: -500, type: 'group', title: 'Nhóm lạ' }, text: `/start@mms_bot ${code}` } });
    assert.equal((await getJ('/api/status/tg', owner)).dm, ''); assert.match(sent.at(-1).text, /chat riêng với bot/);
    await hook({ update_id: 2, message: { chat: { id: 999, type: 'private', first_name: 'Anh', last_name: 'Minh' }, text: `/start ${code}` } });
    assert.equal(String(sent.at(-1).chat_id), '999'); assert.match(sent.at(-1).text, /chưa có nhóm Telegram riêng/);
    // Chưa có nhóm → chat riêng (kể cả dự án gốc); có nhóm → nhóm riêng; tin Agency → nhóm chung
    assert.deepEqual([st(e1).chatId, st(e1).chatDm], ['999', true]);
    assert.deepEqual([st(root).chatId, st(root).chatDm], ['999', true]);
    assert.deepEqual([st(e2).chatId, st(e2).chatDm], ['-400', false]);
    sent.length = 0;
    await e1.ws.run(() => e1.ws.telegram.sendAs('leads')('🆕 Lead mới'));
    await root.ws.run(() => root.ws.telegram.sendAgency('👔 Bản tin'));
    assert.deepEqual(sent.map((b) => String(b.chat_id)), ['999', '-100']);
    assert.match(sent[0].text, /^🏷 <b>Spa Hoa Mai<\/b>/);
    const t = await getJ('/api/status/tg', owner);
    assert.equal(t.dm, 'Anh Minh'); assert.equal(t.projects.find((x) => x.id === c1.id).dm, true);
    assert.ok(!t.chats.some((x) => x.id === '999'), 'chat riêng không nằm trong danh sách nhóm');
    // Không có nhóm chung → tin Agency vào chat riêng
    assert.equal((await post('/api/status/tg/group', { chatId: '' }, owner)).agency, null);
    sent.length = 0; await root.ws.run(() => root.ws.telegram.sendAgency('x'));
    assert.equal(String(sent[0].chat_id), '999');
    await post('/api/status/tg/group', { chatId: '-100' }, owner);

    assert.equal((await post('/api/status/tg/dm-test', {}, owner)).code, 200);
    // /stop → quay về nhóm chung
    await hook({ update_id: 3, message: { chat: { id: 999, type: 'private' }, text: '/stop' } });
    assert.deepEqual([st(e1).chatId, st(e1).chatDm], ['-100', false]);
    assert.match(sent.at(-1).text, /Đã ngừng gửi/);
    await hook({ update_id: 4, message: { chat: { id: 999, type: 'private', first_name: 'Minh' }, text: `/start ${code}` } });
    assert.equal(st(e1).chatId, '999');
    assert.equal((await post('/api/status/tg/dm-remove', {}, owner)).code, 200);
    assert.equal(st(e1).chatId, '-100');
    // Kiểm tra hệ thống có mục Telegram Agency
    const s = await getJ('/api/status', owner);
    assert.equal(s.agency.find((x) => x.key === 'tg').status, 'ok');
  } finally { globalThis.fetch = real; }
});

test('nâng cấp: nhóm dự án gốc đang dùng → thành nhóm chung của Agency (1 lần), dự án gốc vẫn gửi vào nhóm đó', () => {
  const d = openDb(':memory:');
  d.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('telegram.chatId','-321',0),('_tgChatTitle','Nhóm cũ',0)").run();
  const s = createServer(d, { sync: async () => {}, background: false });
  const r = s.clients.all().find((x) => !x.row.slug).ws;
  assert.equal(r.settings.get('_tgAgencyChat'), '-321'); assert.equal(r.settings.get('_tgAgencyTitle'), 'Nhóm cũ');
  assert.equal(r.settings.get('telegram.chatId'), '-321');
  r.settings.set({ 'telegram.chatId': '-654' }); // đổi nhóm dự án gốc không ảnh hưởng nhóm chung
  assert.equal(createServer(d, { sync: async () => {}, background: false }).clients.all().find((x) => !x.row.slug).ws.settings.get('_tgAgencyChat'), '-321');
});
