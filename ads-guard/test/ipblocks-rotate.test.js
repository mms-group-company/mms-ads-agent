// 🔄 Tự xoay vòng: chiến dịch đã đủ 500 IP → gỡ IP cũ nhất không còn click để chặn được IP click ảo mới
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { planRotation, ROTATE_BY } = await import('../src/ipblocks.js');

const D = 86400_000, CAMPS = 3, PER = 500;
const ipOf = (i) => (i === 11 ? '10.9.9.0/24' : `100.${Math.floor(i / 250)}.${i % 250}.1`); // vị trí 11 là dải IP
let server, base, db, settings, cookie = '', code, store;
const req = async (path, { method = 'GET', body } = {}) => {
  const r = await fetch(base + path, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { r, j: await r.json() };
};
const approve = (ip, at = Date.now()) => db.prepare("INSERT OR REPLACE INTO ip_flags (ip, score, reasons, ad_clicks, sessions, first_seen, last_seen, status, decided_at) VALUES (?,90,'[]',3,3,?,?,'approved',?)").run(ip, at, at, at);

// Tài khoản giả lập CÓ TRẠNG THÁI: lệnh thêm / gỡ của Script thay đổi danh sách thật
function freshStore() {
  const rows = [];
  for (let c = 1; c <= CAMPS; c++) for (let i = 0; i < PER; i++) rows.push([String(c), String(c * 1000 + i), ipOf(i)]);
  return { rows, next: 90000 };
}
function runScript(body) {
  return new Promise((resolve, reject) => {
    const w = new Worker(`
      const { workerData, parentPort } = require('node:worker_threads');
      const vm = require('node:vm'); const { execFileSync } = require('node:child_process');
      const store = workerData.store, stats = { creates: 0, removes: 0, mutateAll: 0, logs: [] };
      const iter = (arr) => { let i = 0; return { hasNext: () => i < arr.length, next: () => arr[i++] }; };
      const camp = (id) => ({ id, name: 'Search ' + id, advertisingChannelType: 'SEARCH', status: 'ENABLED', resourceName: 'customers/1234567890/campaigns/' + id });
      const sandbox = { Logger: { log: (m) => stats.logs.push(String(m)) }, Utilities: { formatDate: (d) => d.toISOString().slice(0, 10) },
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
          mutateAll(ops) { stats.mutateAll++;
            return ops.map((op) => { const o = op.campaignCriterionOperation;
              if (o.remove) { const [c, k] = o.remove.split('/').pop().split('~'); const i = store.rows.findIndex((r) => r[0] === c && r[1] === k); if (i < 0) return { isSuccessful: () => false, getErrorMessages: () => ['không tìm thấy'] }; store.rows.splice(i, 1); stats.removes++; }
              else { const c = o.create.campaign.split('/').pop(); if (store.rows.filter((r) => r[0] === c).length >= 500) return { isSuccessful: () => false, getErrorMessages: () => ['RESOURCE_LIMIT'] };
                store.rows.push([c, String(store.next++), o.create.ipBlock.ipAddress]); stats.creates++; }
              return { isSuccessful: () => true, getErrorMessages: () => [], getResourceName: () => '' }; }); } } };
      vm.createContext(sandbox);
      vm.runInContext(workerData.code + '\\nSTART = Date.now();\\n' + workerData.body, sandbox);
      parentPort.postMessage({ stats, store });`, { eval: true, workerData: { code, body, store } });
    w.on('message', (m) => { store = m.store; resolve(m.stats); }); w.on('error', reject);
  });
}
const RUN = 'unblockIps(); blockApprovedIps(); sendIpBlocks();'; // đúng thứ tự các bước trong main()
const inAds = (ip) => store.rows.filter((r) => r[2] === ip).length;
const perCamp = () => [1, 2, 3].map((c) => store.rows.filter((r) => r[0] === String(c)).length);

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
  await runScript('sendIpBlocks();'); // lần đồng bộ đầu: mọi IP coi như có từ trước (cũ)
  const now = Date.now();
  // IP 0–9: mới chặn hôm nay → không gỡ; IP 10: vừa có click quảng cáo → không gỡ
  db.prepare("UPDATE ads_ip_blocks SET first_seen = ? WHERE ip IN (" + Array.from({ length: 10 }, (_, i) => `'${ipOf(i)}'`).join(',') + ')').run(now);
  db.prepare("INSERT INTO sessions (id, ip, gclid, started_at) VALUES ('s1', ?, 'G1', ?)").run(ipOf(10), now - 2 * D);
  // IP 12: Ads Guard chặn 3 ngày trước → còn quá mới
  db.prepare("INSERT INTO ip_flags (ip, score, reasons, ad_clicks, sessions, first_seen, last_seen, status, decided_at, push_result) VALUES (?,90,'[]',3,3,?,?,'pushed',?,'ok')").run(ipOf(12), now, now, now - 3 * D);
});
after(() => server.close());

test('mặc định BẬT; chọn IP cũ nhất, bỏ qua IP mới chặn / vừa có click / dải IP', () => {
  assert.equal(settings.get('ipRotate') ?? null, null);
  const p = planRotation(db, ['77.0.0.1', '77.0.0.2', '77.0.0.3']);
  assert.equal(p.ok, true);
  assert.equal(p.remove.length, 3, 'mỗi chiến dịch thiếu 3 chỗ → gỡ 3 IP (khỏi mọi chiến dịch)');
  for (let i = 0; i <= 12; i++) assert.ok(!p.remove.includes(ipOf(i)), `không gỡ ${ipOf(i)}`);
  // còn chỗ → không gỡ gì
  assert.deepEqual(planRotation(db, []).remove, []);
});

test('Script 1 lần chạy: gỡ 3 IP cũ rồi chặn ngay 3 IP mới trên cả 3 chiến dịch (đầy 500)', async () => {
  for (const ip of ['77.0.0.1', '77.0.0.2', '77.0.0.3']) approve(ip);
  const st = await runScript(RUN);
  assert.equal(st.removes, 9);
  assert.equal(st.creates, 9);
  assert.deepEqual(perCamp(), [500, 500, 500]);
  for (const ip of ['77.0.0.1', '77.0.0.2', '77.0.0.3']) {
    assert.equal(inAds(ip), 3);
    const f = db.prepare('SELECT status, push_result FROM ip_flags WHERE ip = ?').get(ip);
    assert.equal(f.status, 'pushed'); assert.match(f.push_result, /3\/3 chiến dịch/);
  }
  const done = db.prepare("SELECT ip, status FROM ip_unblock_queue WHERE by = ?").all(ROTATE_BY);
  assert.equal(done.length, 3); assert.ok(done.every((q) => q.status === 'done'));
  for (const q of done) assert.equal(inAds(q.ip), 0);
  assert.equal(inAds(ipOf(11)), 3, 'dải IP giữ nguyên');
  // danh sách gửi về đã cập nhật trong cùng lần chạy
  const { j } = await req('/api/ip-blocks');
  assert.equal(j.total, CAMPS * PER);
  assert.ok(j.ips.some((x) => x.ip === '77.0.0.1'));
  assert.equal(j.rotate.on, true); assert.equal(j.rotate.done30, 3);
  assert.match(j.queue[0].by, /Tự xoay vòng/);
});

test('TẮT → không gỡ, IP mới báo "đủ 500"; BẬT lại → tự gỡ và chặn lại IP đó', async () => {
  const off = await req('/api/ip-blocks/rotate', { method: 'POST', body: { on: false } });
  assert.equal(off.j.on, false);
  approve('88.0.0.1');
  let st = await runScript(RUN);
  assert.equal(st.removes, 0);
  let f = db.prepare("SELECT status, push_result FROM ip_flags WHERE ip = '88.0.0.1'").get();
  assert.equal(f.status, 'push_failed'); assert.match(f.push_result, /đủ 500 IP/);

  await req('/api/ip-blocks/rotate', { method: 'POST', body: { on: true } });
  st = await runScript(RUN);
  assert.equal(st.removes, 3); assert.equal(st.creates, 3);
  f = db.prepare("SELECT status, push_result FROM ip_flags WHERE ip = '88.0.0.1'").get();
  assert.equal(f.status, 'pushed'); assert.match(f.push_result, /3\/3 chiến dịch/);
  assert.deepEqual(perCamp(), [500, 500, 500]);
});

test('IP bị xoay vòng ra: xoá đề xuất cũ để nếu quay lại click ảo thì bị phát hiện lại; huỷ lệnh xoay vòng → không chọn lại IP đó', async () => {
  const gone = db.prepare("SELECT ip FROM ip_unblock_queue WHERE by = ? AND status = 'done'").all(ROTATE_BY).map((r) => r.ip);
  const { upsertIpFlag } = await import('../src/fraud.js');
  const { config } = await import('../src/config.js');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ip_flags WHERE ip IN (' + gone.map(() => '?').join(',') + ')').get(...gone).n, 0);
  assert.ok(upsertIpFlag(db, { ip: gone[0], score: config.fraudThreshold + 5, reasons: [], adClicks: 2, sessions: 2, firstSeen: 1, lastSeen: 2 }), 'phát hiện lại');

  // huỷ lệnh xoay vòng đang chờ → lần sau không chọn lại IP đó
  approve('99.0.0.1');
  await req('/api/ads-script/ip-unblocks?key=' + encodeURIComponent(/var KEY = '([^']+)'/.exec(code)[1]));
  const q = db.prepare("SELECT id, ip FROM ip_unblock_queue WHERE by = ? AND status = 'queued'").get(ROTATE_BY);
  assert.ok(q);
  assert.equal((await req(`/api/ip-blocks/queue/${q.id}/cancel`, { method: 'POST' })).j.ok, true);
  assert.ok(!planRotation(db, ['99.0.0.1']).remove.includes(q.ip));
});

test('giao diện có công tắc tự xoay vòng; chỉ người sửa Ads được bật/tắt; API cũng xoay vòng trước khi chặn', async () => {
  const { readFileSync } = await import('node:fs');
  const html = readFileSync(new URL('../public/dashboard.html', import.meta.url), 'utf8');
  assert.ok(html.includes('id="ipbRot"'));
  const { permFor } = await import('../src/roles.js');
  assert.equal(permFor('POST', '/api/ip-blocks/rotate'), 'ads.edit');
  const src = readFileSync(new URL('../src/actions.js', import.meta.url), 'utf8');
  assert.match(src, /rotateFor\(\[ip\]\)[\s\S]*excludeIpInAds\(ip\)/);
});

test('Phạm vi own (Script chạy thật): lệnh gỡ "mọi chiến dịch" còn trong hàng chờ chỉ gỡ ở chiến dịch của dự án', async () => {
  db.prepare("UPDATE ip_unblock_queue SET status = 'cancelled' WHERE status = 'queued'").run();
  db.prepare("UPDATE ip_flags SET status = 'rejected' WHERE status = 'approved'").run();
  settings.set({ 'ads.campaigns': '1', 'ads.ipScope': 'own' });
  try {
    const ip = ipOf(20);
    assert.equal(inAds(ip), 3);
    db.prepare("INSERT INTO ip_unblock_queue (ip, campaign_id, status, by, created_at) VALUES (?, NULL, 'queued', 'admin', ?)").run(ip, Date.now());
    const st = await runScript(RUN);
    assert.equal(st.removes, 1, 'chỉ gỡ ở chiến dịch 1');
    assert.deepEqual(store.rows.filter((r) => r[2] === ip).map((r) => r[0]).sort(), ['2', '3']);
    const key = encodeURIComponent(/var KEY = '([^']+)'/.exec(code)[1]);
    assert.deepEqual((await req('/api/ads-script/ip-unblocks?key=' + key)).j.scope, ['1'], 'Script nhận phạm vi để tự lọc');
  } finally { settings.set({ 'ads.campaigns': '', 'ads.ipScope': 'own' }); }
});
