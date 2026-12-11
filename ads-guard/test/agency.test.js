// Chế độ nhiều khách hàng: tách dữ liệu, dùng chung Google/Telegram, báo cáo link + email.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { periodRange } = await import('../src/report.js');
const { slugify } = await import('../src/clients.js');
const { rootConfig } = await import('../src/config.js');

let server, base, db, cookie, slug, client;
const realFetch = globalThis.fetch;
const tgSent = [];
const H = () => ({ cookie, 'content-type': 'application/json' });
const post = (p, body) => realFetch(base + p, { method: 'POST', headers: H(), body: JSON.stringify(body || {}) }).then(async (r) => ({ status: r.status, ...(await r.json().catch(() => ({}))) }));
const get = (p) => realFetch(base + p, { headers: { cookie } });

before(async () => {
  // Telegram giả lập; request tới server test đi thẳng
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('api.telegram.org')) { tgSent.push({ method: String(url).split('/').pop(), body: JSON.parse(opts.body) }); return new Response('{"ok":true,"result":true}'); }
    return realFetch(url, opts);
  };
  db = openDb(':memory:');
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await realFetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => { globalThis.fetch = realFetch; server.close(); });

test('tạo tên đường dẫn từ tên tiếng Việt', () => {
  assert.equal(slugify('Nội thất Đức Anh & Co.'), 'noi-that-duc-anh-co');
});

test('thêm khách hàng: dữ liệu & cài đặt riêng, Google dùng chung', async () => {
  await post('/api/settings', { clientId: 'abc.apps.googleusercontent.com', clientSecret: 'GOCSPX-x' });
  const c = await post('/api/clients', { name: 'Nội thất An Phát', website: 'noithatanphat.vn' });
  assert.equal(c.ok, true);
  slug = 'noi-that-an-phat';
  assert.equal(c.dashboard, `/c/${slug}/`);
  assert.equal((await post('/api/clients', { name: '' })).error, 'Nhập tên khách hàng');

  const st = await (await get(`/c/${slug}/api/settings`)).json();
  assert.equal(st.tenant.name, 'Nội thất An Phát');
  assert.match(st.tracking.snippet, new RegExp(`/c/${slug}/t\\.js`));
  assert.match(st.tracking.allowedOrigins, /https:\/\/noithatanphat\.vn/);
  assert.match(st.adsScript.code, new RegExp(`var SERVER = '${base}/c/${slug}'`));
  assert.equal(st.google.clientId, 'abc.apps.googleusercontent.com', 'Google dùng chung');
  const rootSt = await (await get('/api/settings')).json();
  assert.notEqual(/var KEY = '([^']+)'/.exec(rootSt.adsScript.code)[1], /var KEY = '([^']+)'/.exec(st.adsScript.code)[1], 'khóa script riêng');

  // Cài đặt chống click ảo riêng từng khách
  await post(`/c/${slug}/api/settings`, { fraudThreshold: 80 });
  assert.equal((await (await get(`/c/${slug}/api/settings`)).json()).fraud.threshold, 80);
  assert.equal((await (await get('/api/settings')).json()).fraud.threshold, 60);
  // Đổi Google ở khách → lưu vào gốc
  await post(`/c/${slug}/api/settings`, { developerToken: 'DEV-SHARED' });
  assert.equal(rootConfig.ads.developerToken, 'DEV-SHARED');

  // Mã theo dõi của khách chỉ nhận từ website của khách, dữ liệu vào CSDL riêng
  const ev = { type: 'pv', sid: 's1', pid: 'p1', url: 'https://noithatanphat.vn/?gclid=G1', gclid: 'G1', timezone: 'Asia/Ho_Chi_Minh' };
  const ok = await realFetch(`${base}/c/${slug}/collect`, { method: 'POST', headers: { origin: 'https://noithatanphat.vn', 'content-type': 'text/plain' }, body: JSON.stringify(ev) });
  assert.equal(ok.status, 204);
  const bad = await realFetch(`${base}/c/${slug}/collect`, { method: 'POST', headers: { origin: 'https://doi-thu.vn', 'content-type': 'text/plain' }, body: JSON.stringify({ ...ev, sid: 's2' }) });
  assert.equal(bad.status, 403);
  client = server.clients.bySlug(slug);
  assert.equal(client.db.prepare('SELECT COUNT(*) n FROM sessions').get().n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sessions').get().n, 0, 'không lẫn sang website chính');

  // Trang của khách có thanh chọn khách + tự thêm tiền tố đường dẫn
  const html = await (await get(`/c/${slug}/leads`)).text();
  assert.match(html, /window\.BASE="\/c\/noi-that-an-phat"/);
  assert.match(html, /Khách hàng: <b>Nội thất An Phát<\/b>/);
  assert.equal((await get('/c/khong-ton-tai/')).status, 404);

  const list = await (await get('/api/clients')).json();
  assert.deepEqual(list.items.map((x) => x.name), ['Website chính', 'Nội thất An Phát']);
  assert.equal(list.items[1].stats.clicks, 0);
});

test('kỳ báo cáo: tuần trước (T2–CN), tháng trước', () => {
  const now = Date.parse('2026-12-03T10:00:00+07:00'); // thứ Năm
  const w = periodRange('week', now);
  assert.deepEqual([w.from, w.to, w.days], ['2026-11-23', '2026-11-29', 7]);
  assert.deepEqual([w.prev.from, w.prev.to], ['2026-11-16', '2026-11-22']);
  const m = periodRange('month', Date.parse('2026-01-15T10:00:00+07:00'));
  assert.deepEqual([m.from, m.to, m.label], ['2025-12-01', '2025-12-31', 'Tháng 12/2025']);
});

test('link báo cáo gắn thương hiệu, không cần đăng nhập', async () => {
  await post('/api/agency', { name: 'MMS Group', color: '#e4572e', phone: '0900 000 000', logo: 'data:image/png;base64,iVBORw0KGgo=' });
  const w = periodRange('week');
  client.db.prepare("INSERT INTO ads_daily VALUES (?, '1', 'Search - Sofa', 'SEARCH', 'ENABLED', 2000, 150, 3000000, 6, 0, 2, 500000)").run(w.from);
  client.db.prepare("INSERT INTO leads (phone, quality, status, value, created_at, won_at) VALUES ('0912345678','ok','won',20000000,?,?)").run(w.start + 3600_000, w.start + 7200_000);
  const list = (await (await get('/api/clients')).json()).items;
  const link = list.find((x) => x.slug === slug).reportLink;
  const r = await realFetch(link.replace(/^https?:\/\/[^/]+/, base) + '?p=week');
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /Báo cáo quảng cáo — Nội thất An Phát/);
  assert.match(html, /3\.000\.000 ₫/);
  assert.match(html, /MMS Group/);
  assert.match(html, /--brand: #e4572e/);
  assert.match(html, /\/brand\/logo\?v=/);
  assert.match(html, /Chốt 1 đơn, doanh thu 20\.000\.000 ₫/);
  assert.equal((await realFetch(base + '/brand/logo')).headers.get('content-type'), 'image/png');
  assert.equal((await realFetch(base + '/r/khongcomathatnaodauhet')).status, 404);
  // Tạo link mới → link cũ hết hạn
  await post(`/api/clients/${list.find((x) => x.slug === slug).id}`, { rotateToken: true });
  assert.equal((await realFetch(link.replace(/^https?:\/\/[^/]+/, base))).status, 404);
  // Trang quản trị agency cần đăng nhập
  assert.equal((await realFetch(base + '/api/clients')).status, 401);
});

test('gửi báo cáo qua email (SMTP) + lịch gửi sáng thứ Hai chỉ 1 lần', async () => {
  // Máy chủ SMTP giả lập
  const got = { rcpt: [], data: '', auth: [] };
  const smtp = net.createServer((s) => {
    s.setEncoding('utf8'); s.write('220 test ESMTP\r\n');
    let inData = false, buf = '', authStep = 0;
    s.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (inData) { if (line === '.') { inData = false; s.write('250 OK\r\n'); } else got.data += line + '\n'; continue; }
        if (/^EHLO/.test(line)) s.write('250-test\r\n250 AUTH LOGIN\r\n');
        else if (line === 'AUTH LOGIN') s.write('334 VXNlcm5hbWU6\r\n');
        else if (/^MAIL FROM/.test(line)) s.write('250 OK\r\n');
        else if (/^RCPT TO:<(.+)>/.test(line)) { got.rcpt.push(/<(.+)>/.exec(line)[1]); s.write('250 OK\r\n'); }
        else if (line === 'DATA') { inData = true; s.write('354 go\r\n'); }
        else if (line === 'QUIT') { s.write('221 bye\r\n'); s.end(); }
        else { authStep++; if (got.auth.length < 2) got.auth.push(Buffer.from(line, 'base64').toString()); s.write(authStep === 1 ? '334 UGFzc3dvcmQ6\r\n' : '235 OK\r\n'); }
      }
    });
  });
  await new Promise((ok) => smtp.listen(0, '127.0.0.1', ok));
  try {
    await post('/api/agency', { smtpHost: '127.0.0.1', smtpPort: 587, smtpUser: 'baocao@mms.vn', smtpPass: 'abcd efgh ijkl mnop' });
    // cổng giả lập khác 587 → ghi thẳng vào cài đặt
    server.clients.all()[0].ws.settings.set({ 'agency.smtpPort': String(smtp.address().port) });
    const id = (await (await get('/api/clients')).json()).items.find((x) => x.slug === slug).id;
    assert.equal((await post(`/api/clients/${id}/send-report`, { period: 'week' })).error, 'Chưa có email nhận báo cáo');
    assert.match((await post(`/api/clients/${id}`, { report_emails: 'sai-email' })).error, /Email không hợp lệ/);
    await post(`/api/clients/${id}`, { report_emails: 'giamdoc@anphat.vn, mkt@anphat.vn' });
    const r = await post(`/api/clients/${id}/send-report`, { period: 'week' });
    assert.equal(r.ok, true, r.error);
    assert.deepEqual(got.rcpt, ['giamdoc@anphat.vn', 'mkt@anphat.vn']);
    assert.deepEqual(got.auth, ['baocao@mms.vn', 'abcdefghijklmnop'], 'bỏ dấu cách trong mật khẩu ứng dụng');
    const html = Buffer.from(got.data.split('Content-Type: text/html; charset=UTF-8\nContent-Transfer-Encoding: base64\n\n')[1].split('--')[0].replace(/\n/g, ''), 'base64').toString();
    assert.match(html, /Báo cáo quảng cáo — Nội thất An Phát/);
    assert.match(html, /Xem báo cáo đầy đủ/);
    assert.match(got.data, /Subject: =\?UTF-8\?B\?/);

    // Lịch: sáng thứ Hai 9h gửi báo cáo tuần, lần 2 không gửi lại; 7h chưa gửi
    got.rcpt = [];
    const mon7 = Date.parse('2026-12-07T07:00:00+07:00'), mon9 = Date.parse('2026-12-07T09:00:00+07:00');
    assert.deepEqual(await server.agency.tick(mon7), []);
    const sent = await server.agency.tick(mon9);
    assert.deepEqual(sent, [[id, 'week']], 'website chính chưa có email nhận nên không gửi');
    assert.deepEqual(await server.agency.tick(mon9 + 600_000), []);
  } finally { smtp.close(); }
});

test('Telegram dùng chung: tin ghi tên khách, nút bấm về đúng khách hàng', async () => {
  const rs = server.clients.all()[0].ws.settings;
  rs.set({ 'telegram.botToken': '1:abc', 'telegram.chatId': '-100123', _tgAgencyChat: '-100123', _tgSecret: 's'.repeat(48), _tgWebhook: 'https://x', _publicUrl: 'https://ads.mms.vn' });
  const ws = client;
  const now = Date.now();
  ws.db.prepare("INSERT INTO ip_flags (ip, score, reasons, ad_clicks, sessions, first_seen, last_seen, status) VALUES ('5.6.7.8', 85, '[]', 5, 5, ?, ?, 'pending')").run(now, now);
  await ws.run(() => ws.telegram.tick());
  const m = tgSent.find((x) => x.method === 'sendMessage' && x.body.text.includes('5.6.7.8'));
  assert.match(m.body.text, /🏷 <b>Nội thất An Phát<\/b>/);
  assert.equal(m.body.chat_id, '-100123', 'chưa có nhóm riêng → gửi nhóm chung');
  assert.match(m.body.text, /https:\/\/ads\.mms\.vn\/c\/noi-that-an-phat/);
  const cb = m.body.reply_markup.inline_keyboard[0][0].callback_data;
  assert.equal(cb, `${ws.id}~ap|5.6.7.8`);
  const r = await realFetch(base + '/tg/webhook', { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 's'.repeat(48) },
    body: JSON.stringify({ callback_query: { id: 'q', data: cb, from: { first_name: 'Sếp' }, message: { message_id: 1, chat: { id: -100123 }, text: 'x' } } }) });
  assert.equal(r.status, 200);
  assert.equal(ws.db.prepare("SELECT status FROM ip_flags WHERE ip = '5.6.7.8'").get().status, 'approved');

  // Lưu trữ khách → dashboard ngừng hoạt động, khôi phục được
  await post(`/api/clients/${ws.id}`, { archived: true });
  assert.equal((await get(`/c/${slug}/api/summary`)).status, 404);
  await post(`/api/clients/${ws.id}`, { archived: false });
  assert.equal((await get(`/c/${slug}/api/summary`)).status, 200);
});

test('đổi tên + xóa dự án: vào thùng rác 7 ngày (khôi phục được), quá hạn tự xóa hẳn; xóa hẳn ngay chỉ khi đã trong thùng rác', async () => {
  const c = await post('/api/clients', { name: 'Dự án Thử Xóa' });
  assert.equal((await post(`/api/clients/${c.id}`, { name: 'Dự án Đổi Tên' })).ok, true);
  let list = (await (await get('/api/clients')).json()).items;
  const slug = list.find((x) => x.id === c.id && x.name === 'Dự án Đổi Tên').dashboard.split('/')[2];
  assert.equal((await get(`/c/${slug}/api/summary`)).status, 200);
  assert.match((await post(`/api/clients/${c.id}/delete`, { confirm: 'sai tên' })).error, /Gõ đúng tên/);
  assert.match((await post(`/api/clients/${c.id}/delete`, { confirm: 'Dự án Đổi Tên', now: true })).error, /thùng rác/, 'chưa vào thùng rác thì không xóa hẳn ngay được');
  // Xóa → thùng rác: ngừng ngay, không còn trong danh sách / lưu trữ, còn trong thùng rác 7 ngày
  const d1 = await post(`/api/clients/${c.id}/delete`, { confirm: 'dự án đổi tên' });
  assert.equal(d1.ok, true); assert.ok(d1.purgeAt - Date.now() > 6.9 * 86400_000);
  assert.equal((await get(`/c/${slug}/api/summary`)).status, 404);
  let j = await (await get('/api/clients')).json();
  assert.ok(!j.items.some((x) => x.id === c.id) && !j.archived.some((x) => x.id === c.id));
  assert.equal(j.trash.find((x) => x.id === c.id).daysLeft, 7);
  // Khôi phục → chạy lại, số liệu còn nguyên
  await post(`/api/clients/${c.id}`, { archived: false });
  assert.equal((await get(`/c/${slug}/api/summary`)).status, 200);
  j = await (await get('/api/clients')).json();
  assert.ok(j.items.some((x) => x.id === c.id) && !j.trash.some((x) => x.id === c.id));
  // Xóa lại; chưa hết 7 ngày thì lịch dọn không đụng tới, quá 7 ngày thì xóa hẳn
  await post(`/api/clients/${c.id}/delete`, { confirm: 'Dự án Đổi Tên' });
  assert.deepEqual(server.agency.purgeTrash(Date.now() + 6 * 86400_000), []);
  assert.deepEqual(server.agency.purgeTrash(Date.now() + 7 * 86400_000 + 1000), [c.id]);
  j = await (await get('/api/clients')).json();
  assert.ok(!j.items.some((x) => x.id === c.id) && !j.trash.some((x) => x.id === c.id), 'đã xóa hẳn');
  // Xóa hẳn ngay từ thùng rác
  const d = await post('/api/clients', { name: 'Dự án Xóa Ngay' });
  await post(`/api/clients/${d.id}/delete`, { confirm: 'Dự án Xóa Ngay' });
  assert.equal((await post(`/api/clients/${d.id}/delete`, { confirm: 'Dự án Xóa Ngay', now: true })).purged, true);
  assert.ok(!(await (await get('/api/clients')).json()).trash.some((x) => x.id === d.id));
  assert.match((await post('/api/clients/0/delete', { confirm: 'x' })).error, /Không tìm thấy|website chính/);
  // website chính cũng đổi tên được
  const rootId = (await (await get('/api/clients')).json()).items.find((x) => x.isRoot).id;
  assert.equal((await post(`/api/clients/${rootId}`, { name: 'MMS GROUP' })).ok, true);
  // Đổi website chính: lưu địa chỉ mới; danh sách tên miền đang trống (nhận mọi web) thì giữ nguyên
  assert.equal((await post(`/api/clients/${rootId}`, { website: 'mmsgroup.vn/gioi-thieu' })).ok, true);
  assert.equal((await (await get('/api/clients')).json()).items.find((x) => x.isRoot).website, 'https://mmsgroup.vn');
  assert.equal((await (await get('/api/settings')).json()).tracking.allowedOrigins, '');
  // Đã giới hạn tên miền → thêm tên miền mới, giữ tên miền cũ
  await post('/api/settings', { allowedOrigins: 'https://cu.vn' });
  await post(`/api/clients/${rootId}`, { website: 'https://www.moi.vn' });
  assert.equal((await (await get('/api/settings')).json()).tracking.allowedOrigins, 'https://cu.vn, https://www.cu.vn, https://www.moi.vn, https://moi.vn');
  assert.match((await post(`/api/clients/${rootId}`, { website: 'http://' })).error, /Website không hợp lệ/);
  await post('/api/settings', { allowedOrigins: '' });
});

test('chọn dự án làm website chính của agency: đứng đầu, mở mặc định, làm website công ty', async () => {
  const list = async () => (await (await get('/api/clients')).json()).items;
  const c = await post('/api/clients', { name: 'MMS Group Site', website: 'mmsgroup-site.vn' });
  let items = await list();
  assert.equal(items[0].isRoot && items[0].isMain, true, 'mặc định: dự án gốc là website chính');
  assert.equal(items.filter((x) => x.isMain).length, 1);

  assert.equal((await post('/api/agency/main', { id: c.id })).ok, true);
  items = await list();
  assert.equal(items[0].id, c.id, 'website chính đứng đầu');
  assert.equal(items[0].isMain, true);
  assert.equal(items.find((x) => x.isRoot).isMain, false);
  const me = await (await get('/api/me')).json();
  assert.equal(me.home, '/tasks', 'chủ agency có từ 2 khách: đăng nhập vào Việc cần làm của mọi khách (kế hoạch UX mục 7)');
  assert.equal(me.clients[0].slug, 'mms-group-site', 'thanh chọn khách: website chính đứng đầu');
  const ag = await (await get('/api/agency')).json();
  assert.equal(ag.brand.website, 'https://mmsgroup-site.vn', 'chưa nhập website công ty → dùng website chính');

  assert.match((await post('/api/agency/main', { id: 99999 })).error, /Không tìm thấy/);
  // Dự án chính bị xóa (thùng rác) → tự quay về dự án gốc
  await post(`/api/clients/${c.id}/delete`, { confirm: 'MMS Group Site' });
  items = await list();
  assert.equal(items[0].isRoot && items[0].isMain, true);
  assert.match((await post('/api/agency/main', { id: c.id })).error, /lưu trữ/);
  await post(`/api/clients/${c.id}`, { archived: false });
  assert.equal((await list())[0].id, c.id, 'khôi phục → lại là website chính');
  // Chọn lại dự án gốc
  const rootId = items.find((x) => x.isRoot).id;
  assert.equal((await post('/api/agency/main', { id: rootId })).ok, true);
  assert.equal((await list())[0].isRoot, true);
});
