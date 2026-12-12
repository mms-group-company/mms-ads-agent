import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.EXPECTED_TIMEZONES = 'Asia/Ho_Chi_Minh';
const { openDb } = await import('../src/db.js');
const { makeCollector } = await import('../src/collector.js');
const { makeLeads, normalizePhone } = await import('../src/leads.js');
const { makeMonitor, trackingIssues, reconcile } = await import('../src/monitor.js');
const { makeSettings } = await import('../src/settings.js');
const { makeTelegram } = await import('../src/telegram.js');
const { config } = await import('../src/config.js');

const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36';
let n = 0;
// Khách vào từ quảng cáo, đọc trang rồi gửi form
function visitAndSubmit(c, { ip = `14.1.1.${++n}`, lead, human = true, fp = 'fp' + n, gclid = 'G' + n, t0 = Date.now() - 600_000 }) {
  const sid = 's' + n + Math.random();
  const beh = human ? { mouse_moves: 0, touches: 25, key_presses: 30, clicks: 3, max_scroll: 80 } : {};
  c.handle({ type: 'pv', sid, pid: sid, vid: 'v' + sid, url: 'https://shop.vn/dich-vu?gclid=' + gclid, gclid, timezone: 'Asia/Ho_Chi_Minh', language: 'vi', screen: '412x915', fingerprint: fp }, { ip, userAgent: UA }, t0);
  c.handle({ type: 'conv', sid, pid: sid, vid: 'v' + sid, url: 'https://shop.vn/dich-vu', name: 'form_submit', gclid, duration_ms: 90_000, ...beh, lead }, { ip, userAgent: UA }, t0 + 90_000);
  return sid;
}

test('chuẩn hóa số điện thoại', () => {
  assert.equal(normalizePhone('+84 912.345.678'), '0912345678');
  assert.equal(normalizePhone('84912345678'), '0912345678');
  assert.equal(normalizePhone('0912-345-678'), '0912345678');
  assert.equal(normalizePhone('+1 415 555 0100'), '+14155550100');
});

test('form website → lead; chấm lead ảo; lead rác/trùng không đẩy về Google Ads', () => {
  const db = openDb(':memory:');
  const leads = makeLeads(db);
  const c = makeCollector(db, { leads });

  visitAndSubmit(c, { lead: { name: 'Nguyễn Văn An', phone: '0912 345 678', message: 'Tư vấn gói SEO', fill_ms: 40_000, extra: { 'dich-vu': 'SEO' } } });
  const good = db.prepare('SELECT * FROM leads ORDER BY id DESC').get();
  assert.equal(good.phone, '0912345678');
  assert.equal(good.quality, 'ok', good.quality_reasons);
  assert.ok(good.gclid);
  assert.equal(JSON.parse(good.extra)['dich-vu'], 'SEO');

  // Số giả
  visitAndSubmit(c, { lead: { name: 'test', phone: '0000000000', fill_ms: 30_000 } });
  const fake = db.prepare('SELECT * FROM leads ORDER BY id DESC').get();
  assert.equal(fake.quality, 'spam');
  assert.match(fake.quality_reasons, /Số điện thoại giả/);
  assert.equal(db.prepare('SELECT suspicious FROM conversions WHERE id = ?').get(fake.conv_id).suspicious, 1, 'lead ảo → không đẩy về Ads');

  // Bot điền form trong 0.8 giây, không thao tác
  visitAndSubmit(c, { human: false, lead: { name: 'Lan', phone: '0987123456', message: 'buy now http://a.ru http://b.ru', fill_ms: 800 } });
  const bot = db.prepare('SELECT * FROM leads ORDER BY id DESC').get();
  assert.equal(bot.quality, 'spam');
  assert.match(bot.quality_reasons, /quá nhanh/);
  assert.match(bot.quality_reasons, /nhiều đường link/);

  // Khách cũ gửi lại cùng SĐT → trùng, không đếm thêm chuyển đổi
  visitAndSubmit(c, { lead: { name: 'An', phone: '+84912345678', fill_ms: 20_000 } });
  const dup = db.prepare('SELECT * FROM leads ORDER BY id DESC').get();
  assert.equal(dup.quality, 'dup');
  assert.equal(db.prepare('SELECT uploaded_to_ads FROM conversions WHERE id = ?').get(dup.conv_id).uploaded_to_ads, 2);

  // Cùng thiết bị gửi liên tục nhiều số khác nhau
  const ip = '27.3.3.3';
  visitAndSubmit(c, { ip, fp: 'same', lead: { name: 'A', phone: '0901111222', fill_ms: 20_000 } });
  visitAndSubmit(c, { ip, fp: 'same', lead: { name: 'B', phone: '0901111333', fill_ms: 20_000 } });
  visitAndSubmit(c, { ip, fp: 'same', lead: { name: 'C', phone: '0901111444', fill_ms: 20_000 } });
  const burst = db.prepare('SELECT * FROM leads ORDER BY id DESC').get();
  assert.match(burst.quality_reasons, /đã gửi 2 form trong 1 giờ/);
  assert.notEqual(burst.quality, 'ok');

  // Form không có thông tin liên hệ (VD form tìm kiếm có email field rỗng) → không tạo lead
  const before = db.prepare('SELECT COUNT(*) n FROM leads').get().n;
  visitAndSubmit(c, { lead: null });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM leads').get().n, before);
});

test('sale cập nhật trạng thái, giá trị đơn; thống kê theo chiến dịch/từ khóa; CSV', () => {
  const db = openDb(':memory:');
  const leads = makeLeads(db);
  const c = makeCollector(db, { leads });
  visitAndSubmit(c, { gclid: 'GX1', lead: { name: 'Minh', phone: '0933000111', fill_ms: 30_000 } });
  visitAndSubmit(c, { gclid: 'GX2', lead: { name: 'Hoa', phone: '0933000222', fill_ms: 30_000 } });
  db.prepare("INSERT INTO gclid_map VALUES ('GX1', '2026-12-03', '11', 'Search SEO', 'SEO', 'dịch vụ seo', 'PHRASE')").run();
  db.prepare("INSERT INTO ads_daily VALUES (?, '11', 'Search SEO', 'SEARCH', 'ENABLED', 1000, 100, 1000000, 2, 0, 0, 0)").run(new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10));
  const [l2, l1] = leads.list().items;

  assert.equal(l1.keyword, 'dịch vụ seo');
  assert.equal(l1.campaign, 'Search SEO');
  assert.equal(l1.channel, 'Google Ads');

  const won = leads.update(l1.id, { status: 'won', value: '15.000.000' });
  assert.equal(won.value, 15_000_000);
  assert.ok(won.won_at);
  assert.equal(won.won_uploaded, 0);
  leads.update(l2.id, { status: 'junk', note: 'Gọi không nghe, số đối thủ' });
  assert.equal(db.prepare('SELECT suspicious FROM conversions WHERE id = ?').get(l2.conv_id).suspicious, 1, 'Rác → không đẩy chuyển đổi');
  assert.throws(() => leads.update(l1.id, { status: 'abc' }), /không hợp lệ/);

  const m = leads.addManual({ name: 'Khách gọi hotline', phone: '0281234567x', source: 'call' });
  assert.ok(m.id);
  assert.throws(() => leads.addManual({}), /Nhập ít nhất/);

  const { stats, byCampaign } = leads.list();
  assert.equal(stats.won, 1);
  assert.equal(stats.revenue, 15_000_000);
  assert.equal(stats.ads_won, 1);
  assert.equal(stats.roas, 15);
  assert.equal(stats.costPerWon, 1_000_000);
  const row = byCampaign.find((r) => r.keyword === 'dịch vụ seo');
  assert.deepEqual([row.campaign, row.total, row.won, row.revenue], ['Search SEO', 1, 1, 15_000_000]);
  assert.ok(byCampaign.some((r) => r.campaign === '(Gọi điện)'));

  const csv = leads.csv();
  assert.ok(csv.startsWith('﻿"Thời gian"'));
  assert.match(csv, /"Chốt đơn"/);
  assert.match(csv, /"Gọi không nghe, số đối thủ"/);
});

test('Telegram: báo lead mới kèm SĐT, nút Đã liên hệ / Rác', async () => {
  const db = openDb(':memory:');
  const settings = makeSettings(db);
  settings.set({ _publicUrl: 'https://ads.example.vn', _tgWebhook: 'https://ads.example.vn', _tgSecret: 'x'.repeat(48), 'telegram.botToken': '1:abc', 'telegram.chatId': '-100123', 'telegram.dailyHour': '-1' });
  const leads = makeLeads(db);
  const c = makeCollector(db, { leads });
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => { sent.push({ method: String(url).split('/').pop(), body: JSON.parse(opts.body) }); return new Response('{"ok":true,"result":true}'); };
  try {
    const tg = makeTelegram({ db, settings, actions: {}, leads });
    visitAndSubmit(c, { gclid: 'GT1', lead: { name: 'Trang', phone: '0977111222', message: 'Báo giá giúp em', fill_ms: 30_000 } });
    visitAndSubmit(c, { lead: { name: 'asdf', phone: '1111111111', fill_ms: 30_000 } }); // rác → mặc định không báo
    db.prepare("INSERT INTO gclid_map VALUES ('GT1', '2026-12-03', '11', 'Search SEO', 'SEO', 'báo giá seo', 'PHRASE')").run();
    await tg.tick();
    const msgs = sent.filter((s) => s.method === 'sendMessage');
    assert.equal(msgs.length, 1);
    assert.match(msgs[0].body.text, /0977111222/);
    assert.match(msgs[0].body.text, /từ khóa "báo giá seo"/);
    const id = db.prepare("SELECT id FROM leads WHERE phone = '0977111222'").get().id;
    assert.equal(msgs[0].body.reply_markup.inline_keyboard[0][1].callback_data, `ld|${id}|junk`);

    const fakeReq = (obj) => Object.assign((async function* () { yield Buffer.from(JSON.stringify(obj)); })(), { headers: { 'x-telegram-bot-api-secret-token': 'x'.repeat(48) } });
    const res = { writeHead() {}, end() {} };
    await tg.handleWebhook(fakeReq({ callback_query: { id: 'q', data: `ld|${id}|contacted`, from: { first_name: 'Sale' }, message: { message_id: 1, chat: { id: -100123 }, text: 'x' } } }), res);
    assert.equal(db.prepare('SELECT status FROM leads WHERE id = ?').get(id).status, 'contacted');

    // Báo cáo ngày có dòng lead
    // Đặt lead vào trưa hôm qua (giờ VN) — không lùi đúng 24 giờ, vì chạy lúc 0h–0h10 giờ VN thì lead lùi sang hôm kia
    const now = Date.now(), yNoon = Date.parse(new Date(now + 7 * 3600_000 - 86400_000).toISOString().slice(0, 10) + 'T12:00:00+07:00');
    db.prepare('UPDATE leads SET created_at = ?').run(yNoon);
    assert.match(tg.dailyText(now), /Lead form: <b>1<\/b> hợp lệ, 1 rác\/ảo/);
  } finally { globalThis.fetch = realFetch; }
});

test('giám sát website: sập 2 lần liên tiếp mới báo, báo khi hoạt động lại', async () => {
  const db = openDb(':memory:');
  const c = makeCollector(db);
  visitAndSubmit(c, { lead: null });
  config.monitorUrls = ['https://shop.vn/'];
  const texts = [];
  let status = 500;
  const mon = makeMonitor({ db, send: async (t) => texts.push(t), fetchImpl: async () => new Response('x', { status }) });
  const t = Date.now();
  await mon.checkSites(t);
  assert.equal(texts.length, 0, '1 lần lỗi chưa báo (tránh báo nhầm)');
  const res = await mon.checkSites(t + 300_000);
  assert.deepEqual(res.map((r) => r.url).sort(), ['https://shop.vn/', 'https://shop.vn/dich-vu']);
  assert.equal(texts.filter((x) => /Website lỗi: Máy chủ lỗi 500/.test(x)).length, 2);
  await mon.checkSites(t + 600_000);
  assert.equal(texts.length, 2, 'không báo lặp');
  status = 200;
  await mon.checkSites(t + 900_000);
  assert.equal(texts.filter((x) => /hoạt động lại/.test(x)).length, 2);
  // 403 (tường lửa chặn bot) không tính là sập
  status = 403;
  assert.equal((await mon.checkOne('https://shop.vn/')).ok, true);
  const down = await makeMonitor({ db, fetchImpl: async () => { throw Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } }); } }).checkOne('https://x.vn');
  assert.equal(down.error, 'Không tìm thấy tên miền (DNS)');
  config.monitorUrls = [];
});

test('phát hiện tracking hỏng + đối chiếu chuyển đổi Ads / web', () => {
  const db = openDb(':memory:');
  const now = Date.parse('2026-06-10T05:00:00Z'); // giờ cố định: tránh lỗi khi chạy lúc 0–1h sáng giờ VN
  const ins = db.prepare('INSERT INTO sessions (id, ip, gclid, started_at, last_seen_at) VALUES (?,?,?,?,?)');
  // 7 ngày trước: mỗi ngày 10 lượt trong cùng khung 3 giờ; 3 giờ qua: 0 lượt
  for (let d = 1; d <= 7; d++) for (let i = 0; i < 10; i++) ins.run(`s${d}-${i}`, '1.1.1.1', i < 5 ? `g${d}${i}` : null, now - d * 86400_000 - 3600_000, now);
  let issues = trackingIssues(db, now);
  assert.ok(issues.some((i) => i.key === 'silent'), 'mã theo dõi im lặng');

  // Hôm qua Ads tính 100 click nhưng web chỉ có 5 lượt có gclid
  const y = new Date(now + 7 * 3600_000 - 86400_000).toISOString().slice(0, 10);
  db.prepare("INSERT INTO ads_daily VALUES (?, '1', 'S', 'SEARCH', 'ENABLED', 1000, 100, 100000, 20, 0, 0, 0)").run(y);
  issues = trackingIssues(db, now);
  assert.ok(issues.some((i) => i.key === 'gclid'));

  // Ads đếm 20 chuyển đổi, web chỉ 4 → nghi đếm trùng
  for (let i = 0; i < 4; i++) db.prepare("INSERT INTO conversions (ip, name, gclid, created_at, suspicious) VALUES ('1.1.1.1','form_submit','g',?,0)").run(Date.parse(y + 'T10:00:00+07:00'));
  const r = reconcile(db, 14, now);
  assert.equal(r.rows.length, 14);
  assert.equal(r.rows.find((x) => x.date === y).ads_conv, 20);
  assert.ok(r.verdicts.some((v) => /ĐẾM TRÙNG/.test(v.msg)));
});
