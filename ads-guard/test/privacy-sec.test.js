// Bảo mật & quyền riêng tư: mã hoá mã bí mật trong CSDL, đăng xuất mọi thiết bị / đổi khoá phiên,
// consent mode + danh sách ô form trong t.js, chữ ký + chống phát lại webhook
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { makeSettings } = await import('../src/settings.js');
const { makeAuth } = await import('../src/auth.js');
const { seal, unseal, secretsKey, isSealed, _resetSecretsKeys } = await import('../src/secrets.js');
const { totp } = await import('../src/totp.js');
const { hookSign } = await import('../src/hooksig.js');
const { createServer } = await import('../src/server.js');
const { uiRun } = await import('./ui.js');

test('Mã bí mật được mã hoá trong CSDL, đọc ra đúng; bản cũ chưa mã hoá tự được mã hoá; sai khoá → coi như chưa kết nối', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-sec-'));
  const file = path.join(dir, 'x.db');
  try {
    let db = openDb(file);
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('telegram.botToken', '123:CU-TOKEN', 0)").run(); // bản cũ, chữ thường
    let s = makeSettings(db);
    const raw = (k) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value;
    assert.ok(isSealed(raw('telegram.botToken')), 'bản cũ được mã hoá lại khi mở');
    assert.equal(s.get('telegram.botToken'), '123:CU-TOKEN');
    s.set({ 'google.refreshToken': '1//refresh-abc', 'ads.customerId': '1234567890' });
    assert.ok(isSealed(raw('google.refreshToken')));
    assert.ok(!raw('google.refreshToken').includes('refresh-abc'));
    assert.equal(raw('ads.customerId'), '1234567890', 'cài đặt thường không mã hoá');
    assert.equal(s.getAll()['google.refreshToken'], '1//refresh-abc');
    assert.ok(fs.existsSync(path.join(dir, '.secrets.key')), 'khoá nằm ngoài CSDL');
    assert.equal(fs.statSync(path.join(dir, '.secrets.key')).mode & 0o777, 0o600);
    // Đổi khoá (mất file khoá) → không giải mã được, trả null thay vì lỗi
    db.close();
    fs.writeFileSync(path.join(dir, '.secrets.key'), 'khoa-khac\n');
    _resetSecretsKeys();
    db = openDb(file); s = makeSettings(db);
    assert.equal(s.get('google.refreshToken'), null);
    db.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); _resetSecretsKeys(); }
  // Đặt SECRETS_KEY sau khi đã dùng file khoá → mã cũ vẫn đọc được và được mã hoá lại bằng khoá mới
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-sec2-')), f2 = path.join(dir2, 'y.db');
  try {
    let db = openDb(f2); makeSettings(db).set({ 'ai.apiKey': 'sk-cu' }); db.close();
    process.env.SECRETS_KEY = 'mot-chuoi-bi-mat-du-dai-cho-test-1234567890'; _resetSecretsKeys();
    db = openDb(f2); assert.equal(makeSettings(db).get('ai.apiKey'), 'sk-cu'); db.close();
    fs.rmSync(path.join(dir2, '.secrets.key')); _resetSecretsKeys(); // bỏ file khoá: chỉ còn SECRETS_KEY
    db = openDb(f2); assert.equal(makeSettings(db).get('ai.apiKey'), 'sk-cu', 'đã chuyển sang SECRETS_KEY'); db.close();
    const k = secretsKey('/khong/ton/tai/a.db'); assert.equal(unseal(seal('abc', k), k), 'abc');
  } finally { delete process.env.SECRETS_KEY; _resetSecretsKeys(); fs.rmSync(dir2, { recursive: true, force: true }); }
});

test('Đăng xuất mọi thiết bị: đổi khoá ký phiên, mọi cookie cũ hết hiệu lực, đăng nhập 2 lớp vẫn dùng được', () => {
  const db = openDb(':memory:'), settings = makeSettings(db);
  const auth = makeAuth(settings, db);
  const fakeRes = () => { const h = {}; return { setHeader: (k, v) => { h[k] = v; }, h }; };
  const cookieOf = (u) => { const r = fakeRes(); auth.issue(r, { headers: {}, socket: {} }, u); return r.h['set-cookie'].split(';')[0]; };
  const reqWith = (c) => ({ headers: { cookie: c }, socket: {} });
  // Chủ bật đăng nhập 2 lớp
  const owner = auth.getUser(0);
  const st = auth.twofaStart(owner);
  auth.twofaEnable(owner, totp(st.secret.replace(/\s/g, '')));
  const staff = auth.createUser({ name: 'Sale D', username: 'saled', role: 'sale', clients: 'all', password: 'matkhau-sale-9', mustChange: false });
  const cOwner = cookieOf(owner), cStaff = cookieOf(staff);
  assert.equal(auth.user(reqWith(cOwner))?.role, 'owner');
  assert.equal(auth.user(reqWith(cStaff))?.username, 'saled');
  const oldSecret = settings.secret();
  auth.revokeAll();
  assert.notEqual(settings.secret(), oldSecret);
  assert.equal(auth.user(reqWith(cOwner)), null, 'cookie chủ cũ hết hiệu lực');
  assert.equal(auth.user(reqWith(cStaff)), null, 'cookie nhân viên cũ hết hiệu lực');
  assert.equal(auth.twofaOn({ id: 0 }), true, 'mã 2 lớp được mã hoá lại bằng khoá mới');
  assert.ok(auth.revokedAt());
  // Đăng xuất 1 người
  const c2 = cookieOf(auth.getUser(staff.id));
  assert.ok(auth.user(reqWith(c2)));
  auth.revokeUser(staff.id);
  assert.equal(auth.user(reqWith(c2)), null);
  // Chủ đổi mật khẩu → phiên chủ cũ hết hiệu lực
  const c3 = cookieOf(auth.getUser(0));
  auth.changeOwnPassword(auth.getUser(0), 'matkhau-test-1', 'matkhau-moi-12345').valueOf;
  const ok = auth.checkPassword(auth.adminUser(), 'matkhau-moi-12345');
  assert.ok(ok);
  assert.equal(auth.user(reqWith(c3)), null);
});

let server, base, owner, A, rootDb;
before(async () => {
  rootDb = openDb(':memory:');
  server = createServer(rootDb, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  owner = (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) })).headers.get('set-cookie').split(';')[0];
  A = server.clients.create({ name: 'Khách Riêng Tư', website: 'rt.vn' });
});
after(() => server.close());
const api = (p, body) => fetch(base + p, body === undefined ? { headers: { cookie: owner } } : { method: 'POST', headers: { cookie: owner, 'content-type': 'application/json', origin: base }, body: JSON.stringify(body) });

test('Đăng xuất mọi người qua API: người bấm được cấp phiên mới, cookie cũ bị từ chối', async () => {
  const r = await api('/api/users/revoke-all', {});
  assert.equal(r.status, 200);
  const fresh = r.headers.get('set-cookie').split(';')[0];
  assert.equal((await fetch(base + '/api/users', { headers: { cookie: owner } })).status, 401);
  assert.equal((await fetch(base + '/api/users', { headers: { cookie: fresh } })).status, 200);
  owner = fresh;
});

test('Cài đặt quyền riêng tư: chế độ đồng ý + danh sách ô form → chèn vào t.js', async () => {
  const pre = `/c/${A.slug}`;
  assert.equal((await api(pre + '/api/privacy/config', { consent: 'sai' })).status, 400);
  assert.equal((await api(pre + '/api/privacy/config', { formFields: 'a b <script>' })).status, 400);
  const r = await (await api(pre + '/api/privacy/config', { consent: 'required', formFields: 'dich_vu, chi_nhanh' })).json();
  assert.equal(r.config.consent, 'required');
  const js = await (await fetch(base + pre + '/t.js')).text();
  const cfg = JSON.parse(/var CFG = (.*?) \|\| \{\};/.exec(js)[1]);
  assert.deepEqual(cfg.priv, { c: 'required', ff: ['dich_vu', 'chi_nhanh'] });
  // Trang gốc vẫn mặc định (không gửi priv)
  assert.ok(!/"priv"/.test(await (await fetch(base + '/t.js')).text()));
});

test('Webhook doanh thu / tổng đài: bật chữ ký → thiếu / sai / cũ / gửi lại bị từ chối', async () => {
  const pre = `/c/${A.slug}`;
  const on = await (await api(pre + '/api/hook-signing', { hook: 'revenue', on: true })).json();
  assert.ok(on.secret && on.status.revenue.on);
  assert.equal((await (await api(pre + '/api/hook-signing')).json()).calls.on, false);
  const key = A.settings.get('revenueKey') || (A.settings.set({ revenueKey: 'khoa-doanh-thu-12345' }), 'khoa-doanh-thu-12345');
  const body = JSON.stringify({ orders: [{ order_id: 'DH1', phone: '0911222333', value: 500000, status: 'done' }] });
  const send = (ts, sig) => fetch(base + pre + '/hook/revenue/' + key, { method: 'POST', headers: { 'content-type': 'application/json', ...(ts ? { 'x-ag-timestamp': String(ts) } : {}), ...(sig ? { 'x-ag-signature': 'sha256=' + sig } : {}) }, body });
  const now = Math.floor(Date.now() / 1000);
  assert.equal((await send()).status, 401, 'thiếu chữ ký');
  assert.equal((await send(now, 'ab'.repeat(32))).status, 401, 'sai chữ ký');
  assert.equal((await send(now - 3600, hookSign(on.secret, now - 3600, body))).status, 401, 'quá cũ');
  const sig = hookSign(on.secret, now, body);
  assert.equal((await send(now, sig)).status, 200);
  assert.equal((await send(now, sig)).status, 401, 'gửi lại');
  // Tắt → như cũ
  await api(pre + '/api/hook-signing', { hook: 'revenue', on: false });
  assert.equal((await send()).status, 200);
  // Tắt → xoá khoá ký
  assert.equal(A.db.prepare("SELECT COUNT(*) n FROM settings WHERE key LIKE 'hookSig.%'").get().n, 0);
});

test('[UI] t.js chế độ "Bắt buộc đồng ý": chưa đồng ý không có dấu vân tay / nội dung form; đồng ý xong mới gửi', async (t) => {
  await uiRun(t, async (newPage) => {
    const pre = `/c/${A.slug}`;
    await api(pre + '/api/privacy/config', { consent: 'required', formFields: 'dich_vu' });
    const page = await newPage();
    const events = [];
    await page.route(base + '/__site',  (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><html><head><meta charset="utf-8"></head><body>
      <form id="f" onsubmit="return false"><input name="ho_ten" value="Lan"><input name="sdt" type="tel" value="0911222333">
      <input name="dich_vu" value="Niềng răng"><input name="ghi_chu_noi_bo" value="bí mật"><button>Gửi</button></form>
      <script src="${base}${pre}/t.js"></script></body></html>` }));
    const errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => errs.push(m.text()));
    page.on('request', (r) => { if (r.url().endsWith('/collect') && r.method() === 'POST') { try { events.push(JSON.parse(r.postData())); } catch { /* bỏ */ } } });
    await page.goto(base + '/__site'); // trang giả của website khách (cùng máy để trình duyệt không chặn gọi tới 127.0.0.1)
    await page.waitForFunction(() => typeof window.adsGuard === 'function', null, { timeout: 5000 }).catch((e) => { throw new Error(e.message + ' | ' + errs.join(' | ')); });
    await page.click('#f button');
    await page.waitForTimeout(500);
    const pv = events.find((e) => e.type === 'pv'), conv1 = events.find((e) => e.type === 'conv');
    assert.equal(pv.fingerprint, '', 'chưa đồng ý → không dấu vân tay');
    assert.ok(conv1, 'vẫn đếm chuyển đổi');
    assert.equal(conv1.lead, null, 'chưa đồng ý → không lấy nội dung form');
    await page.evaluate(() => window.adsGuard('consent', true));
    await page.waitForTimeout(300);
    assert.ok(events.some((e) => e.type === 'hb' && e.fingerprint), 'đồng ý → gửi bổ sung dấu vân tay');
    await page.waitForTimeout(5100); // t.js chống bắn trùng 5 giây
    await page.click('#f button');
    await page.waitForTimeout(500);
    const conv2 = events.filter((e) => e.type === 'conv').pop();
    assert.equal(conv2.lead.phone, '0911222333');
    assert.deepEqual(conv2.lead.extra, { dich_vu: 'Niềng răng' }, 'chỉ lấy ô trong danh sách cho phép');
  });
});
