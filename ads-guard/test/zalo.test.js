// 56. Zalo ZNS: xác nhận cho khách + báo sale, tự gia hạn token, không gửi cho lead rác
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { parseParams, toZaloPhone } = await import('../src/zalo.js');
const { SECRET_KEYS } = await import('../src/backup.js');

let server, base, db, cookie;
const realFetch = globalThis.fetch;
const calls = [];
let rt = 1;
before(async () => {
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.startsWith('https://oauth.zaloapp.com/')) {
      const b = new URLSearchParams(opts.body);
      calls.push({ kind: 'oauth', rt: b.get('refresh_token'), secret: opts.headers.secret_key });
      if (b.get('refresh_token') !== `RT${rt}`) return new Response(JSON.stringify({ error: -14014, error_name: 'Invalid refresh token' }));
      rt++;
      return new Response(JSON.stringify({ access_token: `AT${rt}`, refresh_token: `RT${rt}`, expires_in: '90000' }));
    }
    if (u.startsWith('https://business.openapi.zalo.me/')) { calls.push({ kind: 'zns', token: opts.headers.access_token, body: JSON.parse(opts.body) }); return new Response(JSON.stringify({ error: 0, message: 'Success', data: { msg_id: 'm1' } })); }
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
const post = (p, body) => realFetch(base + p, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body || {}) }).then(async (r) => ({ ...(await r.json().catch(() => ({}))), code: r.status }));
const tick = () => new Promise((ok) => setTimeout(ok, 50));

test('tham số, số điện thoại, khóa bí mật không sao lưu', () => {
  assert.deepEqual(parseParams('customer_name = {ten}\nphone: {sdt}\n'), { customer_name: '{ten}', phone: '{sdt}' });
  assert.throws(() => parseParams('sai dong'), /sai dạng/);
  assert.equal(toZaloPhone('0912 345 678'), '84912345678');
  assert.equal(toZaloPhone('+84912345678'), '84912345678');
  assert.equal(toZaloPhone('12345'), null);
  for (const k of ['zalo.secretKey', 'zalo.refreshToken', '_zaloAccess']) assert.ok(SECRET_KEYS.includes(k));
});

test('lead mới → nhắn khách + báo sale qua Zalo; lead rác không gửi; token tự gia hạn', async () => {
  assert.equal((await post('/api/zalo', { lead: { on: true, template: '', params: '' } })).code, 400, 'bật mà chưa có mẫu');
  assert.equal((await post('/api/zalo', { appId: 'abc' })).code, 400);
  let z = await post('/api/zalo', { appId: '1234567890', secretKey: 'SK', refreshToken: 'RT1',
    lead: { on: true, template: '245001', params: 'customer_name = {ten}\ncompany = {cong_ty}' },
    sale: { on: true, template: '245002', params: 'customer_name = {ten}\nphone = {sdt}\nsale = {sale}' } });
  assert.equal(z.connected, true); assert.equal(z.hasToken, true);
  assert.equal(JSON.stringify(z).includes('SK'), false, 'không trả khóa bí mật ra giao diện');
  await post('/api/cv/sales', { reps: [{ name: 'Lan', tg: '@lan_sale', phone: '0987 654 321' }] });
  const leads = server.root.leads;
  const id = server.root.run(() => leads.addManual({ name: 'Chị Hoa', phone: '0912345678', message: 'Niềng răng' })).id;
  await tick();
  const zns = calls.filter((c) => c.kind === 'zns');
  assert.equal(zns.length, 2);
  const toCus = zns.find((c) => c.body.template_id === '245001'), toSale = zns.find((c) => c.body.template_id === '245002');
  assert.equal(toCus.body.phone, '84912345678'); assert.equal(toCus.body.template_data.customer_name, 'Chị Hoa');
  assert.equal(toSale.body.phone, '84987654321'); assert.equal(toSale.body.template_data.phone, '0912345678'); assert.equal(toSale.body.template_data.sale, 'Lan');
  assert.equal(calls.filter((c) => c.kind === 'oauth').length, 1, 'token dùng lại khi còn hạn');
  assert.equal(server.root.settings.get('zalo.refreshToken'), 'RT2', 'lưu refresh token mới');
  // Không gửi lại cho cùng lead
  await server.root.zalo.onLead(id);
  assert.equal(calls.filter((c) => c.kind === 'zns').length, 2);
  // Lead rác / trùng không gửi
  const spam = Number(db.prepare("INSERT INTO leads (created_at, name, phone, quality, status) VALUES (?, 'x', '0900000000', 'spam', 'new')").run(Date.now()).lastInsertRowid);
  assert.equal(await server.root.zalo.onLead(spam), null);
  assert.equal(calls.some((c) => c.kind === 'zns' && c.body.phone === '84900000000'), false);
  // Gửi thử
  const t = await post('/api/zalo/test', { kind: 'lead', phone: '0911111111' });
  assert.equal(t.ok, true);
  const st = await (await realFetch(base + '/api/zalo', { headers: { cookie } })).json();
  assert.equal(st.stats.lead.sent >= 1, true);
  assert.equal(st.recent[0].phone.includes('•••'), true, 'nhật ký che số điện thoại');
});
