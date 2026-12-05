// Nhập doanh thu từ Google Sheet / phần mềm bán hàng (36) và sao lưu Google Drive + khôi phục 1 nút (37).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { parseMoney, parseDate, phoneOf, detect, parseCsv, isCancelled } = await import('../src/revenue.js');
const { snapshot, unpack } = await import('../src/backup.js');

const DAY = 86400_000;
let server, base, db, cookie;
let sheetCsv = '';
const files = new Map(); let seq = 0;
// Google Drive giả trong bộ nhớ
const drive = {
  folder: async () => 'folder1',
  list: async () => [...files.values()].map((f) => ({ id: f.id, name: f.name, size: f.buf.length, createdTime: new Date(Number(f.props.at)).toISOString(), props: f.props })),
  upload: async (name, folderId, buf, props) => { const id = 'f' + (++seq); files.set(id, { id, name, buf, props }); return id; },
  download: async (id) => files.get(id).buf,
  remove: async (id) => { files.delete(id); },
};
const get = (p) => fetch(base + p, { headers: { cookie } }).then((r) => r.json());
const post = (p, b = {}) => fetch(base + p, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(async (r) => ({ ...(await r.json()), http: r.status }));
const lead = (phone, ago, extra = {}) => {
  const r = db.prepare('INSERT INTO leads (name, phone, email, source, created_at, gclid) VALUES (?,?,?,?,?,?)')
    .run('Khách ' + phone.slice(-3), phone, extra.email || null, 'web', Date.now() - ago * DAY, extra.gclid || null);
  return Number(r.lastInsertRowid);
};
const L = (id) => db.prepare('SELECT * FROM leads WHERE id = ?').get(id);

before(async () => {
  db = openDb(':memory:');
  server = createServer(db, {
    sync: async () => {}, background: false, drive,
    webFetch: async (url) => {
      if (url.includes('private-sheet')) return new Response('', { status: 302, headers: { location: 'https://accounts.google.com/ServiceLogin?x=1' } });
      return new Response(sheetCsv, { status: 200, headers: { 'content-type': 'text/csv' } });
    },
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => server.close());

test('đọc tiền, ngày, số điện thoại, tên cột kiểu Việt Nam', () => {
  assert.deepEqual(['15.000.000 ₫', '1,5 triệu', '2tr', '500k', '15,000,000', '-3', ''].map(parseMoney), [15_000_000, 1_500_000, 2_000_000, 500_000, 15_000_000, 0, 0]);
  assert.equal(new Date(parseDate('05/12/2026')).toISOString().slice(0, 10), '2026-12-05');
  assert.equal(new Date(parseDate('2026-12-05')).toISOString().slice(0, 10), '2026-12-05');
  assert.deepEqual(['912345678', '+84912345678', '0912 345 678', 'abc'].map(phoneOf), ['0912345678', '0912345678', '0912345678', null]);
  assert.equal(isCancelled('Hoàn thành'), false);
  assert.equal(isCancelled('Đã huỷ'), true);
  assert.equal(isCancelled('Hoàn tiền'), true);
  const d = detect(parseCsv('Ghi chú\nMã đơn,Ngày hóa đơn,SĐT khách,Tổng tiền,Trạng thái\nD1,05/12/2026,0912345678,1.000.000,OK'));
  assert.deepEqual(d.cols, { order: 0, date: 1, phone: 2, value: 3, status: 4 });
  assert.throws(() => detect([['Tên', 'Ghi chú'], ['A', 'B']]), /Số điện thoại/);
});

test('Google Sheet: khớp lead theo SĐT, chốt đơn + doanh thu, bỏ đơn huỷ & đơn trước ngày có lead', async () => {
  const a = lead('0912000001', 10, { gclid: 'G-A' });
  const b = lead('0912000002', 5);
  const c = lead('0912000003', 2); // khách cũ: đơn từ 30 ngày trước
  const day = (ago) => new Date(Date.now() - ago * DAY + 7 * 3600_000).toISOString().slice(0, 10).split('-').reverse().join('/');
  sheetCsv = `Mã đơn,Ngày,Số điện thoại,Doanh thu,Trạng thái
D1,${day(3)},912000001,"12.000.000",Hoàn thành
D2,${day(2)},0912000001,3tr,Hoàn thành
D3,${day(1)},0912000002,5.000.000,Đã huỷ
D4,${day(30)},0912000003,9.000.000,Hoàn thành
D5,${day(1)},0988888888,7.000.000,Hoàn thành
`;
  const p = await post('/api/cv/revenue/preview', { url: 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit#gid=0' });
  assert.equal(p.total, 5); assert.equal(p.cancelled, 1);
  assert.match(p.sample[0].phone, /^091••••001$/); // không lộ số điện thoại đầy đủ
  await post('/api/cv/revenue', { sheetUrl: 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit#gid=0', auto: true });
  const s = await post('/api/cv/revenue/sync');
  assert.equal(s.result.rows, 5);
  assert.equal(L(a).status, 'won'); assert.equal(L(a).value, 15_000_000); assert.equal(L(a).won_uploaded, 0);
  assert.equal(L(b).status, 'new'); // đơn huỷ
  assert.equal(L(c).status, 'new'); // đơn trước khi có lead
  assert.equal(s.totals.adsRevenue, 15_000_000);
  assert.equal(s.unmatched.length, 2);
  assert.ok(s.unmatched.some((u) => /trước ngày/.test(u.reason)));
  assert.ok(s.unmatched.every((u) => !/0988888888/.test(u.phone)));
  assert.ok(db.prepare("SELECT 1 FROM lead_log WHERE lead_id = ? AND kind = 'revenue'").get(a));

  // Sheet sửa: D2 bị huỷ, D1 bị xóa khỏi Sheet → lead A còn 0 đơn hợp lệ → "Không mua"
  sheetCsv = `Mã đơn,Ngày,Số điện thoại,Doanh thu,Trạng thái\nD2,${day(2)},0912000001,3tr,Hủy\n`;
  await post('/api/cv/revenue/sync');
  assert.equal(L(a).status, 'lost'); assert.equal(L(a).value, 0);

  // Lead mới đến sau đơn → tự ghép lại
  const e = lead('0988888888', 3);
  sheetCsv = `Mã đơn,Ngày,Số điện thoại,Doanh thu,Trạng thái\nD5,${day(1)},0988888888,7.000.000,Hoàn thành\n`;
  await post('/api/cv/revenue/sync');
  assert.equal(L(e).status, 'won'); assert.equal(L(e).value, 7_000_000);

  const bad = await post('/api/cv/revenue/preview', { url: 'https://docs.google.com/spreadsheets/d/private-sheet-0123456789abcdef/edit' });
  assert.equal(bad.http, 400); assert.match(bad.error, /chia sẻ/i);
  const ssrf = await post('/api/cv/revenue/preview', { url: 'http://127.0.0.1/x.csv' });
  assert.equal(ssrf.http, 400);
});

test('webhook phần mềm bán hàng + Apps Script: khóa bí mật, cập nhật theo mã đơn', async () => {
  const st = await post('/api/cv/revenue', { enableHook: true });
  assert.ok(st.hook && st.appsScript.includes(st.hook));
  const path = new URL(st.hook).pathname;
  const deny = await fetch(base + '/hook/revenue/sai-khoa-0123456789', { method: 'POST', body: '{}' });
  assert.equal(deny.status, 403);
  const f = lead('0977000111', 4, { email: 'khach@vidu.vn' });
  const send = (b) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
  let r = await send({ order_id: 'CRM-1', email: 'Khach@vidu.vn', amount: 4_500_000, status: 'paid', created_at: new Date().toISOString() });
  assert.equal(r.matched, 1);
  assert.equal(L(f).status, 'won'); assert.equal(L(f).value, 4_500_000);
  r = await send({ orders: [{ order_id: 'CRM-1', phone: '0977000111', amount: 4_500_000, status: 'cancelled' }, { order_id: 'CRM-2', phone: '0977000111', amount: 2_000_000, status: 'paid' }] });
  assert.equal(r.rows, 2);
  assert.equal(L(f).value, 2_000_000);
  // Apps Script gửi cả bảng
  r = await send({ rows: [['SĐT', 'Thành tiền'], ['0977000111', '2.000.000']] });
  assert.equal(r.rows, 1);
  const old = path;
  await post('/api/cv/revenue/rotate');
  assert.equal((await fetch(base + old, { method: 'POST', body: '{}' })).status, 403);
});

test('sao lưu Google Drive: không chứa mã bí mật, giữ bản theo số ngày, khôi phục 1 nút', async () => {
  const root = server.root;
  root.settings.set({ 'google.refreshToken': 'rt-that-test', 'telegram.botToken': '123:secret-bot', 'agency.smtpPass': 'mat-khau-smtp', leadAlerts: 'all', _googleScopes: 'openid email https://www.googleapis.com/auth/drive.file' });
  const cl = server.clients.create({ name: 'Nội thất An Phát', website: 'anphat.vn' });
  cl.db.prepare("INSERT INTO leads (name, phone, created_at) VALUES ('Lan', '0911111111', ?)").run(Date.now());

  let st = await get('/api/backup');
  assert.equal(st.driveScope, true); assert.equal(st.on, false);
  st = await post('/api/backup', { on: true, keep: 30 });
  assert.equal(st.on, true);
  const r = await post('/api/backup/run');
  assert.equal(r.ok, true); assert.equal(r.files, 2);
  const mainFile = [...files.values()].find((f) => f.props.db === 'main');
  const raw = zlib.gunzipSync(mainFile.buf).toString('latin1');
  for (const s of ['rt-that-test', 'secret-bot', 'mat-khau-smtp']) assert.ok(!raw.includes(s), 'bản sao lưu lộ ' + s);
  assert.ok(raw.includes('0912000001'));

  // Mất dữ liệu: xóa lead + đổi cài đặt → khôi phục toàn bộ
  const before = db.prepare('SELECT COUNT(*) n FROM leads').get().n;
  db.exec('DELETE FROM leads'); cl.db.exec('DELETE FROM leads');
  root.settings.set({ leadAlerts: 'off', 'telegram.botToken': '456:bot-moi-sau-sao-luu' });
  const list = await get('/api/backup/list');
  assert.equal(list.sets.length, 1); assert.equal(list.sets[0].files.length, 2);
  const noConfirm = await post('/api/backup/restore', { at: list.sets[0].at });
  assert.equal(noConfirm.http, 400);
  const rs = await post('/api/backup/restore', { at: list.sets[0].at, db: 'all', confirm: true });
  assert.equal(rs.done.length, 2);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM leads').get().n, before);
  assert.equal(cl.db.prepare('SELECT COUNT(*) n FROM leads').get().n, 1);
  assert.equal(root.settings.get('leadAlerts'), 'all');                  // cài đặt quay về bản sao lưu
  assert.equal(root.settings.get('telegram.botToken'), '456:bot-moi-sau-sao-luu'); // mã bí mật đang dùng giữ nguyên
  assert.equal(root.settings.get('google.refreshToken'), 'rt-that-test');
  assert.equal((await get('/api/backup')).on, true);                     // trạng thái sao lưu không bị lùi

  // Tự chạy mỗi đêm sau 2h (giờ VN), 1 lần/ngày; xóa bản quá hạn nhưng luôn giữ ≥ 3 bản
  const bk = server.backup;
  const t1 = Date.parse('2030-01-10T03:00:00+07:00');
  assert.equal(await bk.tick(Date.parse('2030-01-10T01:00:00+07:00')), null);
  const old = [...files.values()][0]; old.props.at = String(Date.now() - 400 * DAY);
  files.set('x1', { id: 'x1', name: 'cu', buf: old.buf, props: { ...old.props, at: String(Date.now() - 300 * DAY) } });
  files.set('x2', { id: 'x2', name: 'cu2', buf: old.buf, props: { ...old.props, at: String(Date.now() - 200 * DAY) } });
  const n0 = files.size;
  const out = await bk.run({ trigger: 'test' });
  assert.equal(out.files.length, 2);
  assert.ok(out.removed >= 1 && files.size < n0 + 2);
  const left = [...files.values()].filter((f) => f.props.db === old.props.db);
  assert.ok(left.length >= 3);

  // Bản sao lưu hỏng / không phải dữ liệu Ads Guard → từ chối
  assert.throws(() => unpack(zlib.gzipSync(Buffer.from('hello'))), /không phải/);
  assert.throws(() => unpack(Buffer.from('rác')), /hỏng/);
  const tiny = openDb(':memory:');
  assert.ok(unpack(snapshot(tiny)));
});

test('chưa đăng nhập không dùng được sao lưu', async () => {
  const r = await fetch(base + '/api/backup');
  assert.equal(r.status, 401);
});
