// Danh sách chuyển đổi: lọc theo loại / nguồn / trạng thái đẩy về Ads / đáng ngờ / lead, tổng hợp, chi tiết, Excel, phân quyền
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { makeConvList, deviceOf } = await import('../src/convlist.js');
const { makeToday } = await import('../src/today.js');
const { toRange } = await import('../src/range.js');

const HOUR = 3_600_000;
let server, base, owner, sale, A;
const login = async (user, password) => (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user, password }) })).headers.get('set-cookie').split(';')[0];
const get = (cookie, p) => fetch(base + p, { headers: { cookie } });
const IPH = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148';

before(async () => {
  server = createServer(openDb(':memory:'), { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  owner = await login('admin', 'matkhau-test-1');
  await fetch(base + '/api/users', { method: 'POST', headers: { cookie: owner, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Sale', username: 'salec', role: 'sale', clients: 'all', password: 'matkhau-sale-1', mustChange: false }) });
  sale = await login('salec', 'matkhau-sale-1');
  A = server.clients.create({ name: 'Khách A', website: 'a.vn' });
  const db = A.db, now = Date.now();
  db.prepare("INSERT INTO sessions (id, ip, user_agent, gclid, landing_url, referrer, started_at, fraud_score, fraud_reasons) VALUES ('s1', '1.1.1.1', ?, 'G1', 'https://a.vn/niêng-rang?gclid=G1', 'https://www.google.com/', ?, 10, '[]')").run(IPH, now - 5 * HOUR);
  db.prepare("INSERT INTO sessions (id, ip, user_agent, referrer, started_at, fraud_score, fraud_reasons) VALUES ('s2', '2.2.2.2', 'Mozilla/5.0 (Windows NT 10.0)', 'https://www.google.com/', ?, 85, ?)").run(now - 4 * HOUR, JSON.stringify(['Không cuộn trang', 'IP trung tâm dữ liệu']));
  db.prepare("INSERT INTO pages (sid, pid, url, duration_ms, max_scroll, clicks) VALUES ('s1', 'p1', 'https://a.vn/', 20000, 60, 2), ('s1', 'p2', 'https://a.vn/bang-gia', 45000, 90, 1)").run();
  db.prepare("INSERT INTO gclid_map VALUES ('G1', '2026-12-07', '11', 'Search - Niềng răng', 'Niềng', 'niềng răng giá', 'PHRASE')").run();
  const ins = db.prepare('INSERT INTO conversions (session_id, ip, name, value, gclid, page_url, created_at, suspicious, uploaded_to_ads, upload_error, meta) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
  ins.run('s1', '1.1.1.1', 'form', 500000, 'G1', 'https://a.vn/bang-gia', now - 4 * HOUR, 0, 1, null, JSON.stringify({ form: 'Báo giá', phone: '0911' }));
  ins.run('s1', '1.1.1.1', 'call', 0, 'G1', 'https://a.vn/bang-gia', now - 3 * HOUR, 0, -1, 'The click is too old', null);
  ins.run('s2', '2.2.2.2', 'zalo', 0, null, 'https://a.vn/', now - 2 * HOUR, 1, 0, null, null);
  ins.run('s2', '2.2.2.2', 'form_submit', 0, 'G9', 'https://a.vn/', now - 90 * 86400_000, 1, 0, null, null); // quá cũ
  ins.run(null, '3.3.3.3', 'form', 0, null, 'https://a.vn/lien-he', now - 40 * 86400_000, 0, 0, null, null); // ngoài 30 ngày
  db.prepare("INSERT INTO leads (conv_id, name, phone, created_at, status, quality) VALUES (1, 'Lan', '0911000001', ?, 'won', 'ok')").run(now - 4 * HOUR);
});
after(() => server.close());

test('tổng hợp + từng dòng: nguồn, chiến dịch, từ khóa, thiết bị, trạng thái đẩy, lead, IP lặp', () => {
  const L = makeConvList({ db: A.db }).list(toRange(30));
  assert.equal(L.total, 3, 'chuyển đổi 40 ngày trước nằm ngoài khoảng');
  const S = L.summary;
  assert.equal(S.suspicious, 1); assert.equal(S.ads, 2); assert.equal(S.repeat, 2); assert.equal(S.withLead, 1);
  assert.equal(S.upload.sent, 1); assert.equal(S.upload.error, 1); assert.equal(S.upload.none, 1);
  assert.equal(S.value, 500000);
  const form = L.items.find((r) => r.name === 'form');
  assert.equal(form.channel, 'Google Ads'); assert.equal(form.campaign, 'Search - Niềng răng'); assert.equal(form.keyword, 'niềng răng giá');
  assert.equal(form.device, 'Điện thoại'); assert.equal(form.lead.status, 'won');
  assert.equal(L.items.find((r) => r.name === 'zalo').channel, 'Google tự nhiên');
  assert.equal(L.items[0].name, 'zalo', 'mới nhất lên đầu');
  for (const r of L.items) { assert.equal(r.phone, undefined); assert.equal(r.lead?.name, undefined, 'không trả tên / SĐT khách'); }
});

test('lọc: loại, nguồn, đẩy lỗi, đáng ngờ, IP lặp, lead, tìm kiếm không dấu; sắp xếp theo giá trị; chia trang', () => {
  const C = makeConvList({ db: A.db }), r = toRange(30), ids = (f, o) => C.list(r, f, o).items.map((x) => x.name);
  assert.deepEqual(ids({ upload: 'error' }), ['call']);
  assert.deepEqual(ids({ quality: 'suspicious' }), ['zalo']);
  assert.deepEqual(ids({ quality: 'repeat' }).sort(), ['call', 'form']);
  assert.deepEqual(ids({ group: 'organic' }), ['zalo']);
  assert.deepEqual(ids({ lead: 'won' }), ['form']);
  assert.deepEqual(ids({ lead: 'no' }).sort(), ['call', 'zalo']);
  assert.deepEqual(ids({ q: 'nieng rang' }).sort(), ['call', 'form'], 'gõ không dấu vẫn tìm ra');
  assert.deepEqual(ids({ q: 'bang-gia', name: 'form' }), ['form']);
  assert.deepEqual(ids({}, { sort: 'value' })[0], 'form');
  const p = C.list(r, {}, { limit: 2, offset: 2 });
  assert.equal(p.items.length, 1); assert.equal(p.total, 3);
  const f = C.list(r, { upload: 'error' });
  assert.equal(f.summary.total, 3, 'ô tổng hợp giữ nguyên khi lọc'); assert.equal(f.filtered.total, 1);
});

test('chi tiết: hành trình trang, chiến dịch / từ khóa, lý do đáng ngờ, lead; bỏ thông tin cá nhân trong meta', () => {
  const C = makeConvList({ db: A.db });
  const d = C.detail(1);
  assert.equal(d.pages.length, 2); assert.equal(d.pages[1].sec, 45);
  assert.equal(d.ads.keyword, 'niềng răng giá'); assert.equal(d.upload, 'sent');
  assert.equal(d.sameIp30d, 1); assert.equal(d.lead.status, 'won');
  assert.deepEqual(d.meta, { form: 'Báo giá' }, 'bỏ số điện thoại trong meta');
  assert.deepEqual(C.detail(3).session.reasons, ['Không cuộn trang', 'IP trung tâm dữ liệu']);
  assert.equal(C.detail(999), null);
  assert.equal(deviceOf('Mozilla/5.0 (iPad; CPU OS 17_0)'), 'Máy tính bảng');
  const sus = C.detail(4); // đáng ngờ + có mã click Google → không đẩy, ghi rõ lý do
  assert.equal(sus.upload, 'skipped'); assert.match(sus.upload_error, /Đáng ngờ/); assert.equal(sus.label, 'Gửi form');
});

test('Excel: có tiêu đề tiếng Việt, theo bộ lọc, chặn công thức độc hại', () => {
  A.db.prepare("INSERT INTO conversions (ip, name, page_url, created_at) VALUES ('4.4.4.4', '=HYPERLINK(1)', 'x', ?)").run(Date.now() - HOUR);
  const C = makeConvList({ db: A.db });
  const all = C.csv(toRange(30));
  assert.match(all.text, /^﻿"Thời gian","Loại"/);
  assert.match(all.text, /"'=HYPERLINK\(1\)"/);
  assert.equal(C.csv(toRange(30), { upload: 'error' }).n, 1);
  A.db.prepare("DELETE FROM conversions WHERE ip = '4.4.4.4'").run();
});

test('API + quyền: chủ xem / tải được, sale (không có quyền tổng quan) bị chặn; việc hôm nay báo chuyển đổi lỗi đẩy', async () => {
  const P = `/c/${A.slug || A.id}`;
  const pre = (await (await get(owner, '/api/clients')).json()).clients?.find?.((c) => c.id === A.id)?.prefix || P;
  const r = await get(owner, pre + '/api/conversions?upload=error');
  assert.equal(r.status, 200);
  const j = await r.json(); assert.equal(j.total, 1); assert.equal(j.items[0].upload_error, 'The click is too old');
  assert.equal((await get(owner, pre + '/api/conversions/1')).status, 200);
  const csv = await get(owner, pre + '/api/conversions.csv');
  assert.equal(csv.status, 200); assert.match(csv.headers.get('content-disposition'), /chuyen-doi-/);
  assert.equal((await get(owner, pre + '/conversions')).status, 200);
  assert.equal((await get(sale, pre + '/api/conversions')).status, 403);
  const t = makeToday({ db: A.db }).list().find((x) => x.key === 'conv_upload');
  assert.equal(t.n, 1); assert.equal(t.href, '/conversions?upload=error'); assert.match(t.detail, /too old/);
});
