// 🚫 IP đang chặn trên Google Ads: xem danh sách + bỏ chặn (Google Ads API và Google Ads Script)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { SCRIPT_VERSION } = await import('../src/adsScript.js');

// ---- Giả lập Google Ads API ----
const realFetch = globalThis.fetch;
const reply = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
let blocks = [], mutations = [], failIp = null;
const row = (b) => ({ campaign: { id: b.c, name: b.cn, advertisingChannelType: 'SEARCH', status: 'ENABLED' }, campaignCriterion: { criterionId: b.k, ipBlock: { ipAddress: b.ip } } });
globalThis.fetch = async (url, opts = {}) => {
  url = String(url);
  if (url.startsWith('http://127.0.0.1')) return realFetch(url, opts);
  if (url === 'https://oauth2.googleapis.com/token') return reply(200, { access_token: 'AT', expires_in: 3600 });
  if (url.includes('googleAds:searchStream')) {
    const q = JSON.parse(opts.body).query;
    if (q.includes("campaign_criterion.type = 'IP_BLOCK'")) return reply(200, [{ results: blocks.map(row) }]);
    return reply(200, [{ results: [] }]);
  }
  if (url.endsWith('/campaignCriteria:mutate')) {
    const ops = JSON.parse(opts.body).operations;
    const names = ops.map((o) => o.remove);
    if (failIp && names.some((n) => blocks.find((b) => n.endsWith(`/${b.c}~${b.k}`))?.ip === failIp)) return reply(400, { error: { code: 400, message: 'RESOURCE_NOT_FOUND', status: 'INVALID_ARGUMENT' } });
    mutations.push(names);
    blocks = blocks.filter((b) => !names.includes(`customers/1111111111/campaignCriteria/${b.c}~${b.k}`));
    return reply(200, { results: names.map((n) => ({ resourceName: n })) });
  }
  throw new Error('fetch không mong đợi: ' + url);
};

let server, base, db, settings, cookie = '';
const req = async (path, { method = 'GET', body } = {}) => {
  const r = await realFetch(base + path, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { r, j: await r.json() };
};
const flag = (ip, status) => db.prepare("INSERT OR REPLACE INTO ip_flags (ip, score, reasons, ad_clicks, sessions, first_seen, last_seen, status, decided_at) VALUES (?,85,'[]',3,3,?,?,?,?)").run(ip, Date.now(), Date.now(), status, Date.now());
const adClick = (ip, daysAgo) => db.prepare("INSERT INTO sessions (id, ip, gclid, started_at, webdriver, fraud_score) VALUES (?,?,?,?,0,0)").run('s' + Math.random(), ip, 'g', Date.now() - daysAgo * 86400_000);

before(async () => {
  db = openDb(':memory:');
  server = createServer(db, { sync: async () => {} });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  settings = server.root.settings;
  const r = await realFetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => { server.close(); globalThis.fetch = realFetch; });

test('chưa kết nối Google Ads → báo cần kết nối, không cho bỏ chặn', async () => {
  const { j } = await req('/api/ip-blocks');
  assert.equal(j.mode, 'none');
  const u = await req('/api/ip-blocks/unblock', { method: 'POST', body: { ips: ['1.2.3.4'] } });
  assert.equal(u.r.status, 400);
  assert.match(u.j.message, /Chưa kết nối Google Ads/);
});

test('Google Ads Script bản cũ → nhắc dán bản mới; bản mới: nhận danh sách, xếp lệnh, Script gỡ, kết quả về', async () => {
  settings.set({ _scriptKey: 'k'.repeat(32), _scriptLastAt: String(Date.now()), _scriptVersion: '10' });
  let { j } = await req('/api/ip-blocks');
  assert.equal(j.mode, 'script_old');
  assert.ok(SCRIPT_VERSION >= 11 && j.need === 11);
  const old = await req('/api/ip-blocks/unblock', { method: 'POST', body: { ips: ['5.5.5.5'] } });
  assert.match(old.j.message, /dán lại Google Ads Script bản mới/);

  settings.set({ _scriptVersion: '11' });
  const key = 'k'.repeat(32);
  // Script gửi danh sách: 5.5.5.5 ở 2 chiến dịch (Ads Guard chặn), 6.6.6.6 thêm tay, dải 7.7.7.0/24
  const snap = [
    { campaign_id: '11', campaign_name: 'Search A', channel: 'SEARCH', status: 'ENABLED', ip: '5.5.5.5', criterion_id: '901' },
    { campaign_id: '12', campaign_name: 'Search B', channel: 'SEARCH', status: 'ENABLED', ip: '5.5.5.5', criterion_id: '902' },
    { campaign_id: '11', campaign_name: 'Search A', channel: 'SEARCH', status: 'ENABLED', ip: '6.6.6.6', criterion_id: '903' },
    { campaign_id: '11', campaign_name: 'Search A', channel: 'SEARCH', status: 'ENABLED', ip: '7.7.7.0/24', criterion_id: '904' },
  ];
  assert.equal((await req('/api/ads-script/ip-blocks', { method: 'POST', body: { key, blocks: snap } })).j.n, 4);
  flag('5.5.5.5', 'pushed');
  adClick('7.7.7.9', 3); adClick('7.7.7.10', 40); adClick('6.6.6.6', 2);
  ({ j } = await req('/api/ip-blocks'));
  assert.equal(j.mode, 'script');
  assert.equal(j.total, 4);
  assert.deepEqual(j.campaigns.map((c) => [c.name, c.n]), [['Search A', 3], ['Search B', 1]]);
  const by = Object.fromEntries(j.ips.map((x) => [x.ip, x]));
  assert.equal(by['5.5.5.5'].by, 'adsguard'); assert.equal(by['5.5.5.5'].campaigns.length, 2);
  assert.equal(by['6.6.6.6'].by, 'other'); assert.equal(by['6.6.6.6'].adClicks30, 1);
  assert.equal(by['7.7.7.0/24'].kind, 'range'); assert.equal(by['7.7.7.0/24'].adClicks30, 1, 'click trong dải, chỉ tính 30 ngày');

  // Bỏ chặn 5.5.5.5 mọi chiến dịch + 6.6.6.6 chỉ ở Search A; IP không có trong danh sách bị bỏ qua
  let u = await req('/api/ip-blocks/unblock', { method: 'POST', body: { ips: ['5.5.5.5', '9.9.9.9'] } });
  assert.equal(u.j.queued, 1);
  assert.match(u.j.message, /tối đa 1 giờ/);
  assert.equal(db.prepare('SELECT status FROM ip_flags WHERE ip = ?').get('5.5.5.5').status, 'rejected', 'chuyển Bỏ qua ngay để Script không chặn lại');
  u = await req('/api/ip-blocks/unblock', { method: 'POST', body: { ips: ['6.6.6.6'], campaign_id: '11' } });
  assert.equal(u.j.queued, 1);
  const dup = await req('/api/ip-blocks/unblock', { method: 'POST', body: { ips: ['5.5.5.5'] } });
  assert.equal(dup.r.status, 400, 'không xếp trùng lệnh');
  ({ j } = await req('/api/ip-blocks'));
  assert.equal(j.ips.find((x) => x.ip === '5.5.5.5').pending, 'all');
  assert.equal(j.ips.find((x) => x.ip === '6.6.6.6').pending, '11');

  // Script lấy lệnh rồi báo kết quả
  const q = await req(`/api/ads-script/ip-unblocks?key=${key}`);
  assert.deepEqual(q.j.items.map((x) => [x.ip, x.campaign_id]), [['5.5.5.5', null], ['6.6.6.6', '11']]);
  await req('/api/ads-script/ip-unblock-result', { method: 'POST', body: { key, results: [
    { id: q.j.items[0].id, ok: true, removed: ['11', '12'], message: 'Đã bỏ chặn trên 2/2 chiến dịch (Google Ads Script)' },
    { id: q.j.items[1].id, ok: false, removed: [], message: 'Search A: lỗi' },
  ] } });
  ({ j } = await req('/api/ip-blocks'));
  assert.ok(!j.ips.some((x) => x.ip === '5.5.5.5'));
  assert.equal(db.prepare('SELECT push_result FROM ip_flags WHERE ip = ?').get('5.5.5.5').push_result, 'Đã bỏ chặn trên Google Ads (admin)');
  // Lỗi lần đầu → giữ lệnh, chờ thử lại (không mất việc); chưa tới giờ thử lại thì Script không nhận lại ngay
  assert.deepEqual(j.queue.slice(0, 2).map((x) => x.status), ['queued', 'done']);
  assert.match(j.queue[0].result, /Lỗi lần 1, sẽ thử lại/);
  assert.equal(j.ips.find((x) => x.ip === '6.6.6.6').pending, '11');
  assert.equal((await req(`/api/ads-script/ip-unblocks?key=${key}`)).j.items.length, 0);
  // Khóa sai → bị chặn
  assert.equal((await req('/api/ads-script/ip-unblocks?key=sai')).r.status, 403);
});

test('huỷ lệnh đang chờ Script → IP trở lại trạng thái cũ', async () => {
  const key = 'k'.repeat(32);
  await req('/api/ads-script/ip-blocks', { method: 'POST', body: { key, blocks: [{ campaign_id: '11', campaign_name: 'Search A', ip: '8.8.4.4', criterion_id: '905' }] } });
  flag('8.8.4.4', 'pushed');
  await req('/api/ip-blocks/unblock', { method: 'POST', body: { ips: ['8.8.4.4'] } });
  const id = (await req('/api/ip-blocks')).j.queue.find((x) => x.ip === '8.8.4.4' && x.status === 'queued').id;
  const c = await req(`/api/ip-blocks/queue/${id}/cancel`, { method: 'POST' });
  assert.equal(c.r.status, 200);
  assert.equal(db.prepare('SELECT status FROM ip_flags WHERE ip = ?').get('8.8.4.4').status, 'pushed');
  assert.equal((await req(`/api/ads-script/ip-unblocks?key=${key}`)).j.items.length, 0);
});

test('Google Ads API: đọc danh sách trực tiếp, bỏ chặn mọi chiến dịch hoặc 1 chiến dịch, lỗi 1 IP không chặn IP khác', async () => {
  settings.set({ 'google.clientId': 'cid', 'google.clientSecret': 'sec', 'google.refreshToken': 'RT', 'ads.developerToken': 'dev', 'ads.customerId': '1111111111' });
  blocks = [
    { c: '21', cn: 'Search X', k: '1', ip: '1.1.1.1' }, { c: '22', cn: 'Search Y', k: '2', ip: '1.1.1.1' },
    { c: '21', cn: 'Search X', k: '3', ip: '2.2.2.2' }, { c: '22', cn: 'Search Y', k: '4', ip: '2.2.2.2' },
    { c: '21', cn: 'Search X', k: '5', ip: '3.3.3.3' },
  ];
  flag('1.1.1.1', 'pushed');
  let { j } = await req('/api/ip-blocks?refresh=1');
  assert.equal(j.mode, 'api');
  assert.equal(j.source, 'api');
  assert.equal(j.total, 5);
  // 1.1.1.1 mọi chiến dịch + 3.3.3.3 (lỗi từ Google) → 1.1.1.1 vẫn gỡ được
  failIp = '3.3.3.3';
  let u = await req('/api/ip-blocks/unblock', { method: 'POST', body: { ips: ['1.1.1.1', '3.3.3.3'] } });
  assert.equal(u.r.status, 200);
  assert.equal(u.j.done, 1);
  assert.match(u.j.message, /Đã bỏ chặn 1 IP \(2 lượt chiến dịch\).*3\.3\.3\.3/);
  assert.deepEqual(mutations[0], ['customers/1111111111/campaignCriteria/21~1', 'customers/1111111111/campaignCriteria/22~2']);
  assert.equal(db.prepare('SELECT status FROM ip_flags WHERE ip = ?').get('1.1.1.1').status, 'rejected');
  failIp = null;
  // 2.2.2.2 chỉ ở Search Y
  u = await req('/api/ip-blocks/unblock', { method: 'POST', body: { ips: ['2.2.2.2'], campaign_id: '22' } });
  assert.equal(u.j.done, 1);
  assert.deepEqual(mutations[1], ['customers/1111111111/campaignCriteria/22~4']);
  ({ j } = await req('/api/ip-blocks'));
  assert.deepEqual(j.ips.map((x) => [x.ip, x.campaigns.map((c) => c.id)]).sort(), [['2.2.2.2', ['21']], ['3.3.3.3', ['21']]]);
  // gỡ lại IP đã không còn → báo rõ, không gọi Google
  const n0 = mutations.length;
  u = await req('/api/ip-blocks/unblock', { method: 'POST', body: { ips: ['1.1.1.1'] } });
  assert.equal(u.r.status, 400); assert.match(u.j.message, /không còn bị chặn/);
  assert.equal(mutations.length, n0);
  // 🗑 bỏ chặn TẤT CẢ (API): gỡ hết trong 1 lần gọi, lỗi 1 IP thì thử lại từng IP
  blocks.push({ c: '22', cn: 'Search Y', k: '6', ip: '5.5.5.5' }, { c: '23', cn: 'Search Z', k: '7', ip: '10.1.1.0/24' });
  failIp = '3.3.3.3';
  u = await req('/api/ip-blocks/unblock-all', { method: 'POST', body: {} });
  assert.equal(u.r.status, 200);
  assert.match(u.j.message, /Đã bỏ chặn 3 IP \(3 lượt chiến dịch\).*3\.3\.3\.3/);
  failIp = null;
  u = await req('/api/ip-blocks/unblock-all', { method: 'POST', body: {} });
  assert.equal(u.j.done, 1);
  assert.equal(blocks.length, 0);
  assert.equal((await req('/api/ip-blocks')).j.total, 0);
  u = await req('/api/ip-blocks/unblock-all', { method: 'POST', body: {} });
  assert.equal(u.r.status, 400); assert.match(u.j.message, /Không còn IP/);
});

test('Script bản mới có bước đồng bộ IP và gỡ đúng tên tài nguyên', async () => {
  const s = server.root.adsScript.code('https://x.vn');
  // bỏ chặn (kể cả IP do tự xoay vòng chọn) TRƯỚC khi chặn IP mới, rồi mới gửi danh sách
  assert.match(s, /unblockIps, blockApprovedIps, sendIpBlocks, syncAccountIps, syncAudience, addNegatives/);
  assert.match(s, /campaignCriterionOperation: \{ remove: 'customers\/' \+ cid \+ '\/campaignCriteria\/' \+ pend\[a\]\.list\[b\]\.campaign_id \+ '~' \+ pend\[a\]\.list\[b\]\.criterion_id/);
  // cú pháp ES5 chạy được (không lỗi parse)
  assert.doesNotThrow(() => new Function(s.replace(/^\/\*\*[\s\S]*?\*\//, '')));
});

test('giao diện Dashboard có thẻ IP đang chặn + quyền: chỉ người sửa Ads được bỏ chặn', async () => {
  const { readFileSync } = await import('node:fs');
  const html = readFileSync(new URL('../public/dashboard.html', import.meta.url), 'utf8');
  for (const id of ['ipbCard', 'ipbBody', 'ipbGo', 'ipbOld', 'ipbCamp']) assert.ok(html.includes(`id="${id}"`), id);
  const { permFor } = await import('../src/roles.js');
  assert.equal(permFor('GET', '/api/ip-blocks'), 'dashboard.view');
  assert.equal(permFor('POST', '/api/ip-blocks/unblock'), 'ads.edit');
  assert.equal(permFor('POST', '/api/ip-blocks/queue/3/cancel'), 'ads.edit');
});

test('chạy thật Google Ads Script bản 11 (giả lập): gỡ IP theo lệnh, gửi danh sách còn lại về', async () => {
  // quay về chế độ Script (bỏ Google Ads API)
  settings.set({ 'ads.developerToken': '' });
  const code = server.root.adsScript.code(base);
  const key = /var KEY = '([^']+)'/.exec(code)[1];
  settings.set({ _scriptVersion: '11', _scriptLastAt: String(Date.now()) });
  await req('/api/ads-script/ip-blocks', { method: 'POST', body: { key, blocks: [
    { campaign_id: '31', campaign_name: 'Search Z', ip: '4.4.4.4', criterion_id: '71' }, { campaign_id: '32', campaign_name: 'Display Z', ip: '4.4.4.4', criterion_id: '72' }] } });
  const u = await req('/api/ip-blocks/unblock', { method: 'POST', body: { ips: ['4.4.4.4'], campaign_id: '32' } });
  assert.equal(u.j.queued, 1);
  const { Worker } = await import('node:worker_threads');
  const out = await new Promise((resolve, reject) => {
    const w = new Worker(`
      const { workerData, parentPort } = require('node:worker_threads');
      const vm = require('node:vm'); const { execFileSync } = require('node:child_process');
      const mutations = [], logs = [];
      const iter = (arr) => { let i = 0; return { hasNext: () => i < arr.length, next: () => arr[i++] }; };
      const rows = [['31', 'Search Z', '71', '4.4.4.4'], ['32', 'Display Z', '72', '4.4.4.4'], ['31', 'Search Z', '73', '10.0.0.0/24']]
        .map(([id, name, k, ip]) => ({ campaign: { id, name, advertisingChannelType: 'SEARCH', status: 'ENABLED', resourceName: 'customers/1234567890/campaigns/' + id }, campaignCriterion: { criterionId: k, ipBlock: { ipAddress: ip } } }));
      const sandbox = { Logger: { log: (m) => logs.push(String(m)) }, Utilities: { formatDate: (d) => d.toISOString().slice(0, 10) },
        PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty: () => {} }) },
        UrlFetchApp: { fetch(url, opt) { const a = ['-s', '-w', '\\n%{http_code}', '-X', opt.method.toUpperCase(), url]; if (opt.payload) a.push('-H', 'content-type: application/json', '--data-binary', opt.payload);
          const o = execFileSync('curl', a, { encoding: 'utf8' }); const i = o.lastIndexOf('\\n'); return { getResponseCode: () => Number(o.slice(i + 1)), getContentText: () => o.slice(0, i) }; } },
        AdsApp: { currentAccount: () => ({ getTimeZone: () => 'Asia/Ho_Chi_Minh', getCustomerId: () => '123-456-7890', getName: () => 'Shop' }),
          search: (q) => iter(q.includes("type = 'IP_BLOCK'") && q.includes('criterion_id') ? rows : []),
          mutate(op) { mutations.push(op); return { isSuccessful: () => true, getErrorMessages: () => [] }; } } };
      vm.createContext(sandbox); vm.runInContext(workerData.code + '\\nsyncIpBlocks();', sandbox);
      parentPort.postMessage(JSON.parse(JSON.stringify({ mutations, logs })));`, { eval: true, workerData: { code } });
    w.on('message', resolve); w.on('error', reject);
  });
  assert.deepEqual(out.mutations, [{ campaignCriterionOperation: { remove: 'customers/1234567890/campaignCriteria/32~72' } }]);
  const { j } = await req('/api/ip-blocks');
  assert.equal(j.source, 'script');
  assert.deepEqual(j.ips.map((x) => [x.ip, x.campaigns.map((c) => c.id)]).sort(), [['10.0.0.0/24', ['31']], ['4.4.4.4', ['31']]]);
  assert.equal(j.queue[0].status, 'done');
  assert.match(j.queue[0].result, /1\/1 chiến dịch/);
});
