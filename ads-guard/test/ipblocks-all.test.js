// 🗑 Bỏ chặn TẤT CẢ IP: tài khoản lớn 99 chiến dịch × 500 IP KHÁC NHAU (49.500 IP) — không cần chọn từng IP, không giới hạn số lượng
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { queuedUnblocks } = await import('../src/ipblocks.js');

const CAMPS = 99, PER = 500;
const ipOf = (c, i) => `10.${c}.${Math.floor(i / 250)}.${i % 250}`; // mỗi chiến dịch 500 IP riêng
let server, base, db, settings, cookie = '', code, store;
const req = async (path, { method = 'GET', body } = {}) => {
  const r = await fetch(base + path, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { r, j: await r.json() };
};
const flag = (ip, at = Date.now()) => db.prepare("INSERT OR REPLACE INTO ip_flags (ip, score, reasons, ad_clicks, sessions, first_seen, last_seen, status, decided_at) VALUES (?,90,'[]',3,3,?,?,'pushed',?)").run(ip, at, at, at);

// Tài khoản giả lập CÓ TRẠNG THÁI: lệnh thêm / gỡ của Script thay đổi danh sách thật
function freshStore() {
  const rows = [];
  for (let c = 1; c <= CAMPS; c++) for (let i = 0; i < PER; i++) rows.push([String(c), String(c * 1000 + i), ipOf(c, i)]);
  return { rows, next: 90000 };
}
function runScript(body, stopAfter = 0) {
  return new Promise((resolve, reject) => {
    const w = new Worker(`
      const { workerData, parentPort } = require('node:worker_threads');
      const vm = require('node:vm'); const { execFileSync } = require('node:child_process');
      const store = workerData.store, stats = { creates: 0, removes: 0, mutateAll: 0, logs: [] };
      const iter = (arr) => { let i = 0; return { hasNext: () => i < arr.length, next: () => arr[i++] }; };
      const camp = (id) => ({ id, name: 'Search ' + id, advertisingChannelType: 'SEARCH', status: 'ENABLED', resourceName: 'customers/1234567890/campaigns/' + id });
      var sandbox = { Logger: { log: (m) => stats.logs.push(String(m)) }, Utilities: { formatDate: (d) => d.toISOString().slice(0, 10) },
        PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty: () => {} }) },
        UrlFetchApp: { fetch(url, opt) { const a = ['-s', '-w', '\\n%{http_code}', '-X', opt.method.toUpperCase(), url];
          if (opt.payload) a.push('-H', 'content-type: application/json', '--data-binary', '@-');
          const o = execFileSync('curl', a, { encoding: 'utf8', input: opt.payload || '', maxBuffer: 1e8 }); const i = o.lastIndexOf('\\n'); return { getResponseCode: () => Number(o.slice(i + 1)), getContentText: () => o.slice(0, i) }; } },
        AdsApp: { currentAccount: () => ({ getTimeZone: () => 'Asia/Ho_Chi_Minh', getCustomerId: () => '123-456-7890', getName: () => 'Shop' }),
          search(q) {
            if (q.includes("type = 'IP_BLOCK'")) return iter(store.rows.map(([c, k, ip]) => ({ campaign: camp(c), campaignCriterion: { criterionId: k, ipBlock: { ipAddress: ip } } })));
            if (q.includes('FROM campaign ')) return iter(Array.from({ length: ${CAMPS} }, (_, i) => ({ campaign: camp(String(i + 1)) })));
            return iter([]); },
          mutate() { throw new Error('không được gọi từng lệnh'); },
          mutateAll(ops) { stats.mutateAll++; if (workerData.stopAfter && stats.mutateAll >= workerData.stopAfter) sandbox.START = 0;
            return ops.map((op) => { const o = op.campaignCriterionOperation;
              if (o.remove) { const [c, k] = o.remove.split('/').pop().split('~'); const i = store.rows.findIndex((r) => r[0] === c && r[1] === k); if (i < 0) return { isSuccessful: () => false, getErrorMessages: () => ['không tìm thấy'] }; store.rows.splice(i, 1); stats.removes++; }
              else { const c = o.create.campaign.split('/').pop(); if (store.rows.filter((r) => r[0] === c).length >= 500) return { isSuccessful: () => false, getErrorMessages: () => ['RESOURCE_LIMIT'] };
                store.rows.push([c, String(store.next++), o.create.ipBlock.ipAddress]); stats.creates++; }
              return { isSuccessful: () => true, getErrorMessages: () => [], getResourceName: () => '' }; }); } } };
      vm.createContext(sandbox);
      vm.runInContext(workerData.code + '\\nSTART = Date.now();\\n' + workerData.body, sandbox);
      parentPort.postMessage({ stats, store });`, { eval: true, workerData: { code, body, store, stopAfter } });
    w.on('message', (m) => { store = m.store; resolve(m.stats); }); w.on('error', reject);
  });
}
const RUN = 'unblockIps(); blockApprovedIps(); sendIpBlocks();';
const KEY = () => /var KEY = '([^']+)'/.exec(code)[1];

before(async () => {
  db = openDb(':memory:');
  server = createServer(db, { sync: async () => {} });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  settings = server.root.settings;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
  code = server.root.adsScript.code(base);
  settings.set({ _scriptVersion: '12', _scriptLastAt: String(Date.now()) });
  store = freshStore();
  await runScript('sendIpBlocks();');
  for (let i = 0; i < 20; i++) flag(ipOf(1, i));
});
after(() => server.close());

test('Script bản cũ (12) → nhắc dán bản 13; không gửi lệnh "tất cả" cho Script cũ', async () => {
  const u = await req('/api/ip-blocks/unblock-all', { method: 'POST', body: {} });
  assert.equal(u.r.status, 400); assert.match(u.j.message, /bản 13/);
  db.prepare("INSERT INTO ip_unblock_queue (ip, status, created_at) VALUES ('*', 'queued', 1)").run();
  assert.equal(queuedUnblocks(db, 12).length, 0);
  assert.equal(queuedUnblocks(db, 13).length, 1);
  db.exec("DELETE FROM ip_unblock_queue");
});

test('49.500 IP trên 99 chiến dịch: 1 nút → Script gỡ hết trong 1 lần chạy, theo lô 2.000', async () => {
  settings.set({ _scriptVersion: '13' });
  let { j } = await req('/api/ip-blocks');
  assert.equal(j.ips.length, CAMPS * PER);
  // lệnh lẻ đang chờ được gộp vào lệnh tất cả
  await req('/api/ip-blocks/unblock', { method: 'POST', body: { ips: [ipOf(5, 5)] } });
  const u = await req('/api/ip-blocks/unblock-all', { method: 'POST', body: {} });
  assert.equal(u.r.status, 200); assert.match(u.j.message, /49\.500 IP trên mọi chiến dịch \(49\.500 lượt/);
  assert.equal((await req('/api/ip-blocks/unblock-all', { method: 'POST', body: {} })).r.status, 400, 'không ra lệnh trùng');
  ({ j } = await req('/api/ip-blocks'));
  assert.equal(j.allQueued, 'all');
  assert.ok(j.ips.every((x) => x.pending), 'mọi IP hiện "chờ Script bỏ chặn"');
  assert.equal(db.prepare("SELECT status FROM ip_unblock_queue WHERE ip = ?").get(ipOf(5, 5)).status, 'cancelled');
  const st = await runScript(RUN);
  assert.equal(store.rows.length, 0, 'đã gỡ hết trên Google Ads');
  assert.equal(st.removes, CAMPS * PER);
  assert.ok(st.mutateAll <= 25, `${st.mutateAll} lần gọi`);
  ({ j } = await req('/api/ip-blocks'));
  assert.equal(j.total, 0);
  assert.equal(j.allQueued, null);
  assert.equal(j.queue[0].ip, '*'); assert.equal(j.queue[0].status, 'done');
  assert.match(j.queue[0].result, /49500\/49500/);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM ip_flags WHERE status = 'rejected'").get().n, 20, 'IP do Ads Guard chặn chuyển sang "Bỏ qua"');
});

test('hết giờ giữa chừng → gỡ được phần nào báo phần đó, lần chạy sau làm tiếp', async () => {
  store = freshStore();
  await runScript('sendIpBlocks();');
  await req('/api/ip-blocks/unblock-all', { method: 'POST', body: {} });
  let st = await runScript(RUN, 1); // sau lô đầu tiên coi như hết giờ
  assert.equal(st.removes, 2000);
  let q = db.prepare("SELECT status, result FROM ip_unblock_queue WHERE ip = '*' ORDER BY id DESC").get();
  assert.equal(q.status, 'queued'); assert.match(q.result, /còn 47500 lượt/);
  assert.equal((await req('/api/ip-blocks')).j.total, CAMPS * PER - 2000);
  st = await runScript(RUN);
  assert.equal(store.rows.length, 0);
  q = db.prepare("SELECT status FROM ip_unblock_queue WHERE ip = '*' ORDER BY id DESC").get();
  assert.equal(q.status, 'done');
});

test('bỏ chặn tất cả ở 1 chiến dịch: chỉ gỡ chiến dịch đó', async () => {
  store = freshStore();
  await runScript('sendIpBlocks();');
  const u = await req('/api/ip-blocks/unblock-all', { method: 'POST', body: { campaign_id: '7' } });
  assert.match(u.j.message, /500 IP ở chiến dịch này/);
  const { j } = await req('/api/ip-blocks');
  assert.deepEqual(j.allQueued, ['7']);
  assert.equal(j.ips.filter((x) => x.pending).length, PER);
  await runScript(RUN);
  assert.equal(store.rows.length, (CAMPS - 1) * PER);
  assert.ok(!store.rows.some((r) => r[0] === '7'));
});

test('giao diện có nút "Bỏ chặn tất cả"; chỉ người sửa Ads được bấm', async () => {
  const { readFileSync } = await import('node:fs');
  const html = readFileSync(new URL('../public/dashboard.html', import.meta.url), 'utf8');
  assert.ok(html.includes('id="ipbAllGo"'));
  assert.match(html, /\/api\/ip-blocks\/unblock-all/);
  const { permFor } = await import('../src/roles.js');
  assert.equal(permFor('POST', '/api/ip-blocks/unblock-all'), 'ads.edit');
});
