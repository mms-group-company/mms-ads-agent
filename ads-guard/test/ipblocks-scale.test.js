// Tài khoản lớn: 99 chiến dịch × 500 IP (~50.000 dòng loại trừ) — Script phải gửi lệnh theo LÔ, đọc danh sách 1 lần,
// không gửi lại cả danh sách khi không đổi, và tự dừng khi sắp hết 30 phút.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');

let server, base, db, settings, cookie = '', code, key;
const req = async (path, { method = 'GET', body } = {}) => {
  const r = await fetch(base + path, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { r, j: await r.json() };
};
const CAMPS = 99, PER = 500;
const ipOf = (i) => `100.${Math.floor(i / 250)}.${i % 250}.1`;

before(async () => {
  db = openDb(':memory:');
  server = createServer(db, { sync: async () => {} });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  settings = server.root.settings;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
  code = server.root.adsScript.code(base);
  key = /var KEY = '([^']+)'/.exec(code)[1];
  settings.set({ _scriptVersion: '11', _scriptLastAt: String(Date.now()) });
});
after(() => server.close());

// Chạy 1 hàm của Script trong worker (curl đồng bộ tới server thật); tài khoản giả lập: 99 chiến dịch, `fill` IP mỗi chiến dịch
function runScript(fn, { fill = PER, removed = [], late = false } = {}) {
  return new Promise((resolve, reject) => {
    const { Worker } = require_worker;
    const w = new Worker(`
      const { workerData, parentPort } = require('node:worker_threads');
      const vm = require('node:vm'); const { execFileSync } = require('node:child_process');
      const { CAMPS, fill, removed, late } = workerData;
      const ipOf = (i) => '100.' + Math.floor(i / 250) + '.' + (i % 250) + '.1';
      const gone = new Set(removed);
      const stats = { mutate: 0, mutateAll: 0, ops: 0, searches: 0, posts: [], bytes: 0 };
      const iter = (arr) => { let i = 0; return { hasNext: () => i < arr.length, next: () => arr[i++] }; };
      const rows = () => { const out = []; for (let c = 1; c <= CAMPS; c++) for (let i = 0; i < fill; i++) { const k = String(c * 1000 + i);
        if (!gone.has(c + '~' + k)) out.push({ campaign: { id: String(c), name: 'Search ' + c, advertisingChannelType: 'SEARCH', status: 'ENABLED' }, campaignCriterion: { criterionId: k, ipBlock: { ipAddress: ipOf(i) } } }); } return out; };
      const sandbox = { Logger: { log: (m) => stats.posts.push('LOG ' + m) }, Utilities: { formatDate: (d) => d.toISOString().slice(0, 10) },
        PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty: () => {} }) },
        UrlFetchApp: { fetch(url, opt) { const a = ['-s', '-w', '\\n%{http_code}', '-X', opt.method.toUpperCase(), url];
          if (opt.payload) { a.push('-H', 'content-type: application/json', '--data-binary', '@-'); stats.bytes += opt.payload.length; stats.posts.push(url.replace(/^.*\\/api\\/ads-script\\//, '')); }
          const o = execFileSync('curl', a, { encoding: 'utf8', input: opt.payload || '', maxBuffer: 1e8 }); const i = o.lastIndexOf('\\n'); return { getResponseCode: () => Number(o.slice(i + 1)), getContentText: () => o.slice(0, i) }; } },
        AdsApp: { currentAccount: () => ({ getTimeZone: () => 'Asia/Ho_Chi_Minh', getCustomerId: () => '123-456-7890', getName: () => 'Shop' }),
          search(q) { stats.searches++;
            if (q.includes("type = 'IP_BLOCK'")) return iter(rows());
            if (q.includes('FROM campaign ')) return iter(Array.from({ length: CAMPS }, (_, c) => ({ campaign: { id: String(c + 1), resourceName: 'customers/1234567890/campaigns/' + (c + 1), name: 'Search ' + (c + 1), advertisingChannelType: 'SEARCH' } })));
            return iter([]); },
          mutate() { stats.mutate++; return { isSuccessful: () => true, getErrorMessages: () => [] }; },
          mutateAll(ops) { stats.mutateAll++; stats.ops += ops.length; if (ops.length > 2000) throw new Error('lô quá lớn');
            return ops.map(() => ({ isSuccessful: () => true, getErrorMessages: () => [], getResourceName: () => '' })); } } };
      vm.createContext(sandbox);
      vm.runInContext(workerData.code + (late ? '\\nSTART = Date.now() - 25 * 60 * 1000;' : '\\nSTART = Date.now();') + '\\n' + workerData.fn + '();', sandbox);
      parentPort.postMessage(stats);`, { eval: true, workerData: { code, fn, CAMPS, fill, removed, late } });
    w.on('message', resolve); w.on('error', reject);
  });
}
const require_worker = await import('node:worker_threads');

test('99 chiến dịch × 500 IP: gửi danh sách 1 lần (gọn), lần sau không đổi thì chỉ báo "không đổi"', async () => {
  const s1 = await runScript('syncIpBlocks');
  assert.equal(s1.searches, 1, 'chỉ đọc danh sách IP 1 lần');
  const { j } = await req('/api/ip-blocks');
  assert.equal(j.total, CAMPS * PER);
  assert.equal(j.campaigns.length, CAMPS);
  assert.ok(s1.bytes < 2_500_000, `gửi gọn theo chiến dịch: ${s1.bytes} byte`);
  const at1 = j.at;
  await new Promise((r) => setTimeout(r, 5));
  const s2 = await runScript('syncIpBlocks');
  assert.ok(s2.bytes < 1000, `không đổi → chỉ gửi dấu vân tay (${s2.bytes} byte)`);
  const j2 = (await req('/api/ip-blocks')).j;
  assert.equal(j2.total, CAMPS * PER);
  assert.ok(j2.at > at1, 'vẫn cập nhật giờ');
});

test('bỏ chặn 300 IP trên 99 chiến dịch (29.700 lệnh) → gửi theo lô ≤ 2.000, không gọi từng lệnh', async () => {
  const ips = Array.from({ length: 300 }, (_, i) => ipOf(i));
  const u = await req('/api/ip-blocks/unblock', { method: 'POST', body: { ips } });
  assert.equal(u.j.queued, 300);
  const st = await runScript('syncIpBlocks');
  assert.equal(st.mutate, 0);
  assert.equal(st.ops, 300 * CAMPS);
  assert.ok(st.mutateAll <= 16, `${st.mutateAll} lần gọi`);
  const { j } = await req('/api/ip-blocks');
  assert.equal(j.total, CAMPS * (PER - 300), 'danh sách gửi về đã bỏ các IP vừa gỡ');
  assert.equal(j.queue.filter((q) => q.status === 'done').length, 30, 'bảng lệnh gần đây hiện 30 dòng');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM ip_unblock_queue WHERE status = 'done'").get().n, 300);
});

test('chặn 200 IP mới trên 99 chiến dịch còn chỗ → theo lô; chiến dịch đã đủ 500 thì báo rõ', async () => {
  const now = Date.now(), ins = db.prepare("INSERT INTO ip_flags (ip, score, reasons, ad_clicks, sessions, first_seen, last_seen, status, decided_at) VALUES (?,90,'[]',3,3,?,?,'approved',?)");
  for (let i = 0; i < 200; i++) ins.run(`55.0.${i}.9`, now, now, now + i);
  const st = await runScript('blockApprovedIps', { fill: 200 });
  assert.equal(st.mutate, 0);
  assert.equal(st.ops, 200 * CAMPS);
  assert.ok(st.mutateAll <= 10, `${st.mutateAll} lần gọi`);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM ip_flags WHERE ip LIKE '55.0.%' AND status = 'pushed'").get().n, 200);
  assert.match(db.prepare("SELECT push_result FROM ip_flags WHERE ip = '55.0.0.9'").get().push_result, /99\/99 chiến dịch/);
  // tài khoản đã đầy 500/chiến dịch → không gọi Google, báo cần dọn IP
  ins.run('66.6.6.6', now, now, now);
  const full = await runScript('blockApprovedIps', { fill: PER });
  assert.equal(full.ops, 0);
  const f = db.prepare("SELECT status, push_result FROM ip_flags WHERE ip = '66.6.6.6'").get();
  assert.equal(f.status, 'push_failed');
  assert.match(f.push_result, /99 chiến dịch đã đủ 500 IP/);
});

test('sắp hết giờ (Script đã chạy 25 phút) → không bắt đầu lệnh mới, để lần sau', async () => {
  await req('/api/ip-blocks/unblock', { method: 'POST', body: { ips: [ipOf(400)] } });
  const st = await runScript('syncIpBlocks', { late: true, removed: [] });
  assert.equal(st.ops, 0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM ip_unblock_queue WHERE status = 'queued'").get().n, 1, 'lệnh vẫn chờ');
});

test('Google Ads API: bỏ chặn nhiều IP gom vào ít lần gọi', async () => {
  const { makeIpBlocks } = await import('../src/ipblocks.js');
  assert.equal(typeof makeIpBlocks, 'function');
  const src = (await import('node:fs')).readFileSync(new URL('../src/ipblocks.js', import.meta.url), 'utf8');
  assert.match(src, /n \+ jobs\[i\]\.rows\.length <= 2000/);
});
