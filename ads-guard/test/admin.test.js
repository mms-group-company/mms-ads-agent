import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
delete process.env.ADMIN_PASSWORD;
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { config, enabled } = await import('../src/config.js');

// ---- Giả lập Google ----
const realFetch = globalThis.fetch;
const calls = [];
const idToken = 'x.' + Buffer.from(JSON.stringify({ email: 'sep@mmsgroup.vn' })).toString('base64url') + '.y';
const reply = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url, opts = {}) => {
  url = String(url);
  if (url.startsWith('http://127.0.0.1')) return realFetch(url, opts);
  calls.push({ url, opts });
  if (url === 'https://oauth2.googleapis.com/token') {
    const b = new URLSearchParams(opts.body);
    if (b.get('grant_type') === 'authorization_code') return reply(200, { access_token: 'AT', refresh_token: 'RT-1', expires_in: 3600, id_token: idToken, scope: 'openid email https://www.googleapis.com/auth/adwords https://www.googleapis.com/auth/analytics.readonly https://www.googleapis.com/auth/webmasters.readonly' });
    return reply(200, { access_token: 'AT', expires_in: 3600 });
  }
  if (url.startsWith('https://oauth2.googleapis.com/revoke')) return reply(200, {});
  if (url.includes('analyticsadmin.googleapis.com')) return reply(200, { accountSummaries: [{ displayName: 'MMS', propertySummaries: [{ property: 'properties/123', displayName: 'mmsgroup.vn' }] }] });
  if (url.includes('webmasters/v3/sites')) return reply(200, { siteEntry: [{ siteUrl: 'sc-domain:mmsgroup.vn', permissionLevel: 'siteOwner' }, { siteUrl: 'https://x.vn/', permissionLevel: 'siteUnverifiedUser' }] });
  // Giả lập: v22 đã bị Google ngừng, chỉ v23–v26 còn chạy
  const ver = /googleads\.googleapis\.com\/v(\d+)\//.exec(url)?.[1];
  if (ver && (Number(ver) < 23 || Number(ver) > 26)) return new Response('<html>404 Not Found</html>', { status: 404 });
  if (url.endsWith('customers:listAccessibleCustomers')) return reply(200, { resourceNames: ['customers/1111111111', 'customers/9999999999'] });
  if (url.includes('googleAds:searchStream')) {
    const q = JSON.parse(opts.body).query;
    const cid = url.match(/customers\/(\d+)/)[1];
    if (q.includes('FROM customer LIMIT 1')) {
      return reply(200, [{ results: [{ customer: cid === '9999999999' ? { id: cid, descriptiveName: 'MCC MMS', manager: true } : { id: cid, descriptiveName: 'Shop A', manager: false } }] }]);
    }
    if (q.includes('FROM customer_client')) {
      assert.equal(opts.headers['login-customer-id'], '9999999999');
      return reply(200, [{ results: [{ customerClient: { id: '2222222222', descriptiveName: 'Khách B', manager: false } }] }]);
    }
    if (q.includes('FROM conversion_action')) {
      return reply(403, [{ error: { code: 403, message: 'Google Ads API has not been used in project 1 before or it is disabled.', status: 'PERMISSION_DENIED',
        details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'SERVICE_DISABLED', metadata: { activationUrl: 'https://console.developers.google.com/apis/api/googleads.googleapis.com/overview?project=1' } }] } }]);
    }
  }
  throw new Error('fetch không mong đợi: ' + url);
};

let server, base, cookie = '';
const req = async (path, { method = 'GET', body, headers = {}, withCookie = true } = {}) => {
  const r = await realFetch(base + path, { method, redirect: 'manual', headers: { ...(withCookie && cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie');
  return { r, j: r.headers.get('content-type')?.includes('json') ? await r.json() : null, sc };
};

before(async () => {
  server = createServer(openDb(':memory:'), { sync: async () => {} });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); globalThis.fetch = realFetch; });

test('lần đầu: tạo tài khoản quản trị rồi đăng nhập', async () => {
  assert.equal((await req('/api/auth/status')).j.needsSetup, true);
  const noAuth = await req('/settings', { withCookie: false });
  assert.equal(noAuth.r.status, 302);
  assert.match(noAuth.r.headers.get('location'), /^\/login/);
  assert.equal((await req('/api/auth/login', { method: 'POST', body: { user: 'admin', password: 'ngan' } })).r.status, 400);
  const ok = await req('/api/auth/login', { method: 'POST', body: { user: 'admin', password: 'matkhau-manh-123' } });
  assert.equal(ok.r.status, 200);
  cookie = ok.sc.split(';')[0];
  assert.equal((await req('/api/auth/status')).j.needsSetup, false);
  // sai mật khẩu
  assert.equal((await req('/api/auth/login', { method: 'POST', body: { user: 'admin', password: 'sai-mat-khau' }, withCookie: false })).r.status, 401);
});

test('lưu Client ID, kiểm tra định dạng, chặn CSRF', async () => {
  assert.equal((await req('/api/settings', { method: 'POST', body: { clientId: 'abc' } })).r.status, 400);
  assert.equal((await req('/api/settings', { method: 'POST', body: { clientId: 'x' }, headers: { origin: 'https://evil.com' } })).r.status, 403);
  const { j } = await req('/api/settings', { method: 'POST', body: { clientId: '123-abc.apps.googleusercontent.com', clientSecret: 'GOCSPX-secret1234' } });
  assert.equal(j.google.clientId, '123-abc.apps.googleusercontent.com');
  assert.equal(j.google.secretMasked, '••••1234');
  assert.ok(!JSON.stringify(j).includes('GOCSPX-secret1234'), 'không được lộ secret');
  assert.equal(j.redirectUri, `${base}/oauth/callback`);
});

test('đăng nhập Google: chuyển hướng, callback, lưu refresh token', async () => {
  const s = await req('/oauth/start');
  assert.equal(s.r.status, 302);
  const loc = new URL(s.r.headers.get('location'));
  assert.equal(loc.host, 'accounts.google.com');
  assert.equal(loc.searchParams.get('redirect_uri'), `${base}/oauth/callback`);
  assert.equal(loc.searchParams.get('access_type'), 'offline');
  const state = loc.searchParams.get('state');
  // sai state → bị từ chối
  const bad = await req('/oauth/callback?code=c&state=wrong', { headers: { cookie: `${cookie}; ag_oauth=${state}` }, withCookie: false });
  assert.match(decodeURIComponent(bad.r.headers.get('location')), /hết hạn/);
  const cb = await req(`/oauth/callback?code=c&state=${state}`, { headers: { cookie: `${cookie}; ag_oauth=${state}` }, withCookie: false });
  assert.equal(cb.r.headers.get('location'), '/settings?agency=1&connected=1'); // về trang Kết nối chung của Agency
  const { j } = await req('/api/settings');
  assert.equal(j.google.connected, true);
  assert.equal(j.google.email, 'sep@mmsgroup.vn');
  assert.ok(!JSON.stringify(j).includes('RT-1'));
  assert.equal(j.checklist.find((c) => c.key === 'google').done, true);
});

test('tự dò GA4 và Search Console', async () => {
  const ga = await req('/api/discover/ga4');
  assert.deepEqual(ga.j.items, [{ id: '123', name: 'mmsgroup.vn', account: 'MMS' }]);
  const gs = await req('/api/discover/gsc');
  assert.deepEqual(gs.j.items.map((x) => x.url), ['sc-domain:mmsgroup.vn']);
  await req('/api/settings', { method: 'POST', body: { ga4: { id: '123', name: 'mmsgroup.vn' }, gscSiteUrl: 'sc-domain:mmsgroup.vn' } });
  assert.equal(enabled.ga4, true);
  assert.equal(enabled.gsc, true);
});

test('Google Ads: cần developer token, dò cả tài khoản dưới MCC', async () => {
  assert.equal((await req('/api/discover/ads')).j.code, 'NO_DEV_TOKEN');
  await req('/api/settings', { method: 'POST', body: { developerToken: 'DEVTOKEN-abcd' } });
  config.ads.apiVersion = 'v22'; // bản đã bị Google ngừng
  const { j } = await req('/api/discover/ads');
  assert.equal(config.ads.apiVersion, 'v26', 'phải tự chuyển sang bản mới nhất còn chạy');
  assert.deepEqual(j.items.map((a) => [a.id, a.loginCustomerId]), [['2222222222', '9999999999'], ['1111111111', '1111111111']]);
  const bad = await req('/api/settings', { method: 'POST', body: { adsAccount: { id: '12' } } });
  assert.equal(bad.r.status, 400);
  await req('/api/settings', { method: 'POST', body: { adsAccount: { id: '2222222222', name: 'Khách B', loginCustomerId: '9999999999' } } });
  assert.equal(enabled.ads, true);
  assert.equal(config.ads.loginCustomerId, '9999999999');
});

test('lỗi API chưa bật → thông báo tiếng Việt + link bật', async () => {
  const { r, j } = await req('/api/discover/conversions');
  assert.equal(r.status, 400);
  assert.equal(j.code, 'API_DISABLED');
  assert.match(j.error, /chưa được bật/);
  assert.match(j.fixUrl, /googleads\.googleapis\.com/);
});

test('cài đặt website & chống click ảo', async () => {
  const { j } = await req('/api/settings', { method: 'POST', body: { allowedOrigins: 'mmsgroup.vn', fraudThreshold: 70, whitelistIps: '1.2.3.4, 2001:db8::1' } });
  assert.deepEqual(j.tracking.allowedOrigins.split(', ').sort(), ['https://mmsgroup.vn', 'https://www.mmsgroup.vn']);
  assert.equal(config.fraudThreshold, 70);
  assert.ok(config.whitelistIps.has('2001:db8::1'));
  assert.equal((await req('/api/settings', { method: 'POST', body: { whitelistIps: '1.2.3.4; drop table' } })).r.status, 400);
  assert.equal((await req('/api/settings', { method: 'POST', body: { fraudThreshold: 5 } })).r.status, 400);
});

test('ngắt kết nối thu hồi token; đổi mật khẩu', async () => {
  const { j } = await req('/api/google/disconnect', { method: 'POST', body: {} });
  assert.equal(j.google.connected, false);
  assert.ok(calls.some((c) => c.url.includes('/revoke?token=RT-1')));
  assert.equal((await req('/api/account', { method: 'POST', body: { current: 'sai', password: 'moi-12345678' } })).r.status, 400);
  assert.equal((await req('/api/account', { method: 'POST', body: { current: 'matkhau-manh-123', password: 'moi-12345678' } })).r.status, 200);
  assert.equal((await req('/api/auth/login', { method: 'POST', body: { user: 'admin', password: 'moi-12345678' }, withCookie: false })).r.status, 200);
});
