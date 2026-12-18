// Tự gán mẫu theo dõi /r?u={lpurl} qua Google Ads API: chặn khi chưa an toàn, hỏi trước khi ghi đè mẫu khác, gỡ lại được
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
process.env.PUBLIC_URL = 'https://guard.example.vn';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');

const realFetch = globalThis.fetch;
const reply = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
let account = '', groupTpl = '', mutates = [], probeOk = false;
globalThis.fetch = async (url, opts = {}) => {
  url = String(url);
  if (url.startsWith('http://127.0.0.1')) return realFetch(url, opts);
  if (url === 'https://oauth2.googleapis.com/token') return reply(200, { access_token: 'AT', expires_in: 3600 });
  const body = opts.body ? JSON.parse(opts.body) : {};
  if (url.includes('googleAds:searchStream')) {
    if (body.query.includes('FROM customer')) return reply(200, [{ results: [{ customer: { trackingUrlTemplate: account || undefined } }] }]);
    if (body.query.includes('FROM ad_group')) return reply(200, [{ results: groupTpl ? [{ adGroup: { id: 5, name: 'Nhóm A', trackingUrlTemplate: groupTpl }, campaign: { name: 'CD 1' } }] : [] }]);
    return reply(200, [{ results: [] }]);
  }
  if (url.startsWith('https://t.shop.vn/')) return probeOk ? new Response('Thiếu hoặc sai địa chỉ trang đích (u={lpurl})', { status: 400 }) : new Response('nginx', { status: 404 });
  if (url.endsWith('/customers/1111111111:mutate')) {
    mutates.push(body.operation);
    account = body.operation.update.trackingUrlTemplate;
    return reply(200, { result: {} });
  }
  throw new Error('fetch không mong đợi: ' + url);
};

let server, base, db, cookie = '';
const req = async (path, body) => {
  const r = await realFetch(base + path, { method: body ? 'POST' : 'GET', headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, j: await r.json() };
};

before(async () => {
  db = openDb(':memory:');
  server = createServer(db, { sync: async () => {} });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await realFetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => { server.close(); globalThis.fetch = realFetch; });

test('chế độ Script (chưa nối API) → báo dán tay, không gọi Google', async () => {
  const { status, j } = await req('/api/protect/landing/ads');
  assert.equal(status, 400);
  assert.match(j.error, /dán tay/);
  assert.equal(mutates.length, 0);
});

test('gán mẫu: chặn khi trang đích chưa được phép, hỏi trước khi ghi đè mẫu khác, gỡ lại về mẫu cũ', async () => {
  server.root.settings.set({ 'google.clientId': 'cid', 'google.clientSecret': 'sec', 'google.refreshToken': 'RT', 'ads.developerToken': 'dev', 'ads.customerId': '1111111111' });
  const ours = 'https://t.shop.vn/r?u={lpurl}';
  db.prepare("INSERT INTO ads_ad_groups (ad_group_id, ad_group_name, campaign_id, campaign_name, final_url) VALUES ('5','Nhóm A','1','CD 1','https://www.shop.vn/sp')").run();
  account = 'https://track.other.com/?u={lpurl}';
  groupTpl = 'https://agency.io/t?u={lpurl}';

  // mẫu trên tên miền máy chủ (guard.example.vn) ≠ trang đích shop.vn → Google từ chối "trình theo dõi chưa chứng nhận" → không gán
  assert.equal((await req('/api/protect/landing', { clickHosts: 'shop.vn' })).status, 200);
  let { status, j } = await req('/api/protect/landing/ads', { force: true });
  assert.equal(status, 400);
  assert.match(j.error, /Chưa được chứng nhận/);
  assert.equal(mutates.length, 0);
  assert.match((await req('/api/protect/landing')).j.policyWarning, /t\.shop\.vn/);
  assert.equal((await req('/api/protect/landing', { clickHosts: '', trackHost: 'bad host' })).status, 400);
  assert.equal((await req('/api/protect/landing', { clickHosts: '', trackHost: 'https://t.shop.vn/' })).status, 200);
  assert.equal((await req('/api/protect/landing')).j.policyWarning, '');

  ({ status, j } = await req('/api/protect/landing/ads'));
  assert.equal(status, 200);
  assert.equal(j.ours, ours);
  assert.equal(j.active, false);
  assert.equal(j.current, account);
  assert.equal(j.overrides.length, 1, 'mẫu cấp nhóm quảng cáo đè lên mẫu tài khoản → cảnh báo');

  // trang đích shop.vn chưa có trong danh sách được phép chuyển hướng → không gán (click sẽ bị 400)
  ({ status, j } = await req('/api/protect/landing/ads', {}));
  assert.equal(status, 400);
  assert.match(j.error, /shop\.vn/);
  assert.equal(mutates.length, 0);

  assert.equal((await req('/api/protect/landing', { clickHosts: 'shop.vn' })).status, 200);
  // tên miền theo dõi chưa trỏ về máy chủ → không gán (mọi click sẽ lỗi)
  ({ status, j } = await req('/api/protect/landing/ads', { force: true }));
  assert.equal(status, 400);
  assert.match(j.error, /CNAME t\.shop\.vn/);
  assert.equal(mutates.length, 0);
  probeOk = true;
  // đang có mẫu của bên khác → hỏi trước
  ({ status, j } = await req('/api/protect/landing/ads', {}));
  assert.equal(status, 409, JSON.stringify(j));
  assert.equal(j.conflict, true);
  assert.equal(mutates.length, 0);

  ({ status, j } = await req('/api/protect/landing/ads', { force: true }));
  assert.equal(status, 200, JSON.stringify(j));
  assert.equal(j.active, true);
  assert.equal(account, ours);
  assert.deepEqual(mutates[0], { update: { resourceName: 'customers/1111111111', trackingUrlTemplate: ours }, updateMask: 'tracking_url_template' });

  // bấm lại → không gọi Google lần nữa
  ({ status, j } = await req('/api/protect/landing/ads', {}));
  assert.equal(status, 200);
  assert.equal(mutates.length, 1);

  ({ status, j } = await req('/api/protect/landing/ads', { action: 'undo' }));
  assert.equal(status, 200);
  assert.equal(account, 'https://track.other.com/?u={lpurl}', 'trả lại mẫu cũ của bên khác');
  assert.equal(j.active, false);

  // mẫu hiện tại không phải của mình → không gỡ
  ({ status, j } = await req('/api/protect/landing/ads', { action: 'undo' }));
  assert.equal(status, 400);
  assert.equal(mutates.length, 2);
  assert.ok(db.prepare("SELECT COUNT(*) n FROM ads_change_log WHERE kind='tracking_template'").get().n >= 2, 'ghi nhật ký thay đổi');
});
