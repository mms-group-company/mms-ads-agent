// 1 tài khoản Google Ads chạy nhiều website → mỗi dự án chỉ giữ chiến dịch của mình
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');

let server, base, cookie, A, B;
const H = () => ({ cookie, 'content-type': 'application/json' });
const get = (p) => fetch(base + p, { headers: { cookie } }).then((r) => r.json());
const post = (p, body) => fetch(base + p, { method: 'POST', headers: H(), body: JSON.stringify(body) }).then((r) => r.json());
const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const ROWS = [['1', 'Curoa - VN', 100000], ['2', 'Leads Mitsuboshi', 50000], ['3', 'Curoa HCM', 30000]]
  .map(([id, name, cost]) => ({ date: today, campaign_id: id, campaign_name: name, channel: 'SEARCH', status: 'ENABLED', impressions: 100, clicks: 10, cost, conversions: 1, conv_value: 0, invalid_clicks: 0, budget: 0 }));
const GROUPS = [{ ad_group_id: '11', ad_group_name: 'g1', campaign_id: '1', campaign_name: 'Curoa - VN', final_url: 'https://www.curoa.vn/a' },
  { ad_group_id: '22', ad_group_name: 'g2', campaign_id: '2', campaign_name: 'Leads Mitsuboshi', final_url: 'https://mitsuboshi.vn/' },
  { ad_group_id: '33', ad_group_name: 'g3', campaign_id: '3', campaign_name: 'Curoa HCM', final_url: 'https://curoa.vn/hcm' }];
const keyOf = async (slug) => /var KEY = '([^']+)'/.exec((await get(`/c/${slug}/api/settings`)).adsScript.code)[1];
const push = async (slug) => {
  const key = await keyOf(slug);
  await fetch(`${base}/c/${slug}/api/ads-script/inventory`, { method: 'POST', body: JSON.stringify({ key, ad_groups: GROUPS }) });
  return fetch(`${base}/c/${slug}/api/ads-script/report`, { method: 'POST', body: JSON.stringify({ key, version: 16, rows: ROWS }) }).then((r) => r.json());
};

before(async () => {
  server = createServer(openDb(':memory:'), { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
  for (const [n, w] of [['Curoa', 'curoa.vn'], ['Mitsuboshi', 'mitsuboshi.vn']]) await post('/api/clients', { name: n, website: w });
  A = server.clients.bySlug('curoa'); B = server.clients.bySlug('mitsuboshi');
  for (const ws of [A, B]) ws.settings.set({ 'ads.customerId': '1234567890' });
});
after(() => server.close());

test('danh mục chiến dịch + gợi ý theo tên miền; chọn chiến dịch → chỉ giữ số liệu chiến dịch đó', async () => {
  assert.equal((await push('curoa')).ok, true);
  let v = await get('/c/curoa/api/settings/campaigns');
  assert.equal(v.items.length, 3); assert.deepEqual(v.selected, []);
  assert.deepEqual(v.items.filter((x) => x.suggested).map((x) => x.id).sort(), ['1', '3'], 'gợi ý theo curoa.vn (bỏ www)');
  assert.deepEqual(v.sharedWith, ['Mitsuboshi'], 'biết tài khoản Ads dùng chung với dự án khác');
  v = await post('/c/curoa/api/settings/campaigns', { ids: ['1', '3', 'x;drop'], ipScope: 'own' });
  assert.deepEqual(v.selected.sort(), ['1', '3']); assert.ok(v.removed >= 2);
  const ids = () => A.db.prepare('SELECT DISTINCT campaign_id id FROM ads_daily ORDER BY id').all().map((r) => r.id);
  assert.deepEqual(ids(), ['1', '3']);
  assert.deepEqual(A.db.prepare('SELECT campaign_id FROM ads_ad_groups ORDER BY 1').all().map((r) => r.campaign_id), ['1', '3']);
  await push('curoa'); // Script gửi lại cả tài khoản → vẫn lọc
  assert.deepEqual(ids(), ['1', '3']);
  assert.equal((await get('/c/curoa/api/settings/campaigns')).items.length, 3, 'danh mục vẫn đủ 3 để chọn lại');
});

test('dự án thứ 2 cùng tài khoản: không đếm trùng, báo chiến dịch đang ở dự án khác; script nhận phạm vi chặn IP', async () => {
  await push('mitsuboshi');
  await post('/c/mitsuboshi/api/settings/campaigns', { ids: ['2'] });
  const cost = (ws) => ws.db.prepare('SELECT SUM(cost) c FROM ads_daily').get().c;
  assert.equal(cost(A) + cost(B), 180000, 'tổng 2 dự án = tổng tài khoản');
  const v = await get('/c/mitsuboshi/api/settings/campaigns');
  assert.equal(v.items.find((x) => x.id === '1').otherProject, 'Curoa');
  const key = await keyOf('curoa');
  let sc = await (await fetch(`${base}/c/curoa/api/ads-script/scope?key=${encodeURIComponent(key)}`)).json();
  assert.deepEqual(sc, { campaigns: ['1', '3'], ip: ['1', '3'], clickDays: [] });
  const acct = await (await fetch(`${base}/c/curoa/api/ads-script/account-ips?key=${encodeURIComponent(key)}`)).json();
  assert.equal(acct.on, false, 'IP cấp tài khoản tắt khi dự án chỉ giữ vài chiến dịch');
  await post('/c/curoa/api/settings/campaigns', { ids: ['1', '3'], ipScope: 'account' });
  sc = await (await fetch(`${base}/c/curoa/api/ads-script/scope?key=${encodeURIComponent(key)}`)).json();
  assert.deepEqual(sc.ip, [], 'chọn chặn toàn tài khoản');
  const code = (await get('/c/curoa/api/settings')).adsScript.code;
  assert.match(code, /inS\(SCOPE\.ip/); assert.match(code, /inS\(SCOPE\.campaigns/);
  // bỏ chọn hết → lấy lại cả tài khoản ở lần gửi sau
  await post('/c/curoa/api/settings/campaigns', { ids: [] });
  await push('curoa');
  assert.equal(cost(A), 180000);
});
