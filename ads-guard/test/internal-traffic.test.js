// Loại trừ nhân viên nội bộ khỏi số liệu: IP văn phòng (máy chủ bỏ), thiết bị đánh dấu ?ag_internal=1 và trang quản trị
// WordPress (mã theo dõi không gửi). Phiên chạy thử đo lường (?ag_test=) vẫn được ghi.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { makeSettings } = await import('../src/settings.js');
const { createServer } = await import('../src/server.js');
const { makeInternal, parseIps } = await import('../src/internal.js');

let server, base, db, cookie;
const H = () => ({ cookie, 'content-type': 'application/json' });
const api = (p, body) => fetch(base + p, body === undefined ? { headers: H() } : { method: 'POST', headers: H(), body: JSON.stringify(body) });
const collect = (ev) => fetch(base + '/collect', { method: 'POST', headers: { 'content-type': 'text/plain', 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1' }, body: JSON.stringify(ev) });
const sessions = () => db.prepare('SELECT COUNT(*) n FROM sessions').get().n;

before(async () => {
  db = openDb(':memory:');
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => server.close());

test('parseIps / drop: IP đơn, dải /24, IPv6; dải quá rộng bị từ chối; phiên chạy thử vẫn ghi', () => {
  assert.deepEqual(parseIps('113.161.1.2, 14.160.10.0/24\n2001:db8::1 abc 14.0.0.0/16'), { ok: ['113.161.1.2', '14.160.10.0/24', '2001:db8::1'], bad: ['abc', '14.0.0.0/16'] });
  const s = makeSettings(openDb(':memory:')), I = makeInternal({ settings: s });
  assert.throws(() => I.save({ ips: '14.0.0.0/8' }), /quá rộng/);
  I.save({ ips: '113.161.1.2\n14.160.10.0/24' });
  assert.equal(I.drop({ url: 'https://a.vn/' }, '113.161.1.2'), true);
  assert.equal(I.drop({ url: 'https://a.vn/' }, '14.160.10.77'), true);
  assert.equal(I.drop({ url: 'https://a.vn/' }, '::ffff:14.160.10.77'), true);
  assert.equal(I.drop({ url: 'https://a.vn/' }, '14.160.11.1'), false, 'khách cùng nhà mạng khác dải vẫn tính');
  assert.equal(I.drop({ url: 'https://a.vn/?ag_test=AB12' }, '113.161.1.2'), false, 'chạy thử đo lường vẫn ghi');
  assert.equal(I.trackerConfig(), null, 'mặc định tự nhận trang quản trị');
  I.save({ wp: false });
  assert.deepEqual(I.trackerConfig(), { wp: 0 });
});

test('IP văn phòng: máy chủ bỏ sự kiện (không tạo phiên), đếm số lượt bị bỏ; xoá IP thì ghi lại bình thường', async () => {
  let r = await api('/api/setup/internal');
  assert.equal(r.status, 200);
  let j = await r.json();
  assert.equal(j.wp, true); assert.deepEqual(j.ips, []); assert.equal(j.myIp, '127.0.0.1'); assert.equal(j.myIpInternal, false);
  assert.equal((await api('/api/setup/internal', { ips: '127.0.0.1' })).status, 200);
  const n0 = sessions();
  assert.equal((await collect({ type: 'pv', sid: 'nv1', pid: 'nv1', vid: 'nv', url: 'https://example.vn/dich-vu', timezone: 'Asia/Ho_Chi_Minh' })).status, 204);
  await new Promise((r2) => setTimeout(r2, 200));
  assert.equal(sessions(), n0, 'không ghi phiên của nhân viên');
  j = await (await api('/api/setup/internal')).json();
  assert.equal(j.dropped7d, 1); assert.equal(j.myIpInternal, true);
  // Chạy thử đo lường từ văn phòng vẫn ghi
  await collect({ type: 'pv', sid: 'test1', pid: 'test1', vid: 'nv', url: 'https://example.vn/?ag_test=ZX9', timezone: 'Asia/Ho_Chi_Minh' });
  await new Promise((r2) => setTimeout(r2, 200));
  assert.equal(sessions(), n0 + 1);
  // Bỏ IP → ghi lại
  await api('/api/setup/internal', { ips: '' });
  await collect({ type: 'pv', sid: 'kh1', pid: 'kh1', vid: 'kh', url: 'https://example.vn/dich-vu', timezone: 'Asia/Ho_Chi_Minh' });
  await new Promise((r2) => setTimeout(r2, 200));
  assert.equal(sessions(), n0 + 2);
  // IP sai → 400 tại chỗ
  r = await api('/api/setup/internal', { ips: '1.2.3' });
  assert.equal(r.status, 400);
});

test('t.js: tắt tự nhận trang quản trị thì máy chủ chèn int.wp = 0; mặc định không chèn', async () => {
  assert.ok(!/"int"/.test(await (await fetch(base + '/t.js')).text()));
  await api('/api/setup/internal', { wp: false });
  assert.match(await (await fetch(base + '/t.js')).text(), /"int":\{"wp":0\}/);
  await api('/api/setup/internal', { wp: true });
});

test('[UI] t.js: trang có thanh quản trị WordPress / thiết bị ?ag_internal=1 không gửi gì; ?ag_internal=0 gửi lại; ?ag_test vẫn gửi', async (t) => {
  const { uiRun } = await import('./ui.js');
  await uiRun(t, async (newPage) => {
    const page = await newPage();
    const events = [];
    const site = (bar) => `<!doctype html><html><head><meta charset="utf-8"><script src="${base}/t.js" async></script></head><body><h1>Trang</h1>${bar ? '<div id="wpadminbar">Quản trị</div>' : ''}</body></html>`;
    await page.route(base + '/__site*', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: site(/admin=1/.test(r.request().url())) }));
    page.on('request', (r) => { if (r.url().endsWith('/collect') && r.method() === 'POST') { try { events.push(JSON.parse(r.postData())); } catch { /* bỏ */ } } });
    const visit = async (q) => { events.length = 0; await page.goto(base + '/__site' + q); await page.waitForFunction(() => typeof window.adsGuard === 'function'); await page.waitForTimeout(400); return events.filter((e) => e.type === 'pv').length; };

    assert.equal(await visit(''), 1, 'khách bình thường: có lượt xem');
    assert.equal(await visit('?admin=1'), 0, 'đang đăng nhập quản trị: không gửi');
    assert.equal(await visit(''), 0, 'thiết bị đã được đánh dấu nội bộ sau khi gặp thanh quản trị');
    assert.equal(await visit('?ag_internal=0'), 1, 'bỏ đánh dấu → gửi lại');
    assert.equal(await visit('?ag_internal=1'), 0, 'đánh dấu thiết bị nhân viên');
    assert.equal(await visit('?x=1'), 0);
    assert.equal(await visit('?ag_test=AB12'), 1, 'chạy thử đo lường vẫn ghi dù là thiết bị nội bộ');
  });
});
