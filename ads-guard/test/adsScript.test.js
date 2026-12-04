// Chạy thử mã Google Ads Script trong môi trường giả lập AdsApp, gọi tới server thật.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');

let server, base, db, cookie;
before(async () => {
  db = openDb(':memory:');
  server = createServer(db, { sync: async () => {} });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => server.close());

// Môi trường giả lập Google Ads Script (UrlFetchApp đồng bộ → dùng curl, chạy trong worker thread)
function makeSandbox(mutations) {
  const campaigns = [
    { campaign: { resourceName: 'customers/1/campaigns/11', name: 'Search chính', advertisingChannelType: 'SEARCH' } },
    { campaign: { resourceName: 'customers/1/campaigns/22', name: 'PMax', advertisingChannelType: 'PERFORMANCE_MAX' } },
  ];
  const metrics = [
    { segments: { date: '2026-12-03' }, campaign: { id: '11', name: 'Search chính', status: 'ENABLED', advertisingChannelType: 'SEARCH' }, campaignBudget: { amountMicros: '500000000000' }, metrics: { impressions: '1000', clicks: '80', costMicros: '480000000000', conversions: 4, conversionsValue: 0, invalidClicks: '3' } },
    { segments: { date: '2026-12-03' }, campaign: { id: '22', name: 'PMax', status: 'ENABLED', advertisingChannelType: 'PERFORMANCE_MAX' }, metrics: { impressions: '500', clicks: '20', costMicros: '100000000000', conversions: 1, conversionsValue: 0 } },
  ];
  const iter = (arr) => { let i = 0; return { hasNext: () => i < arr.length, next: () => arr[i++] }; };
  return {
    Logger: { log: () => {} },
    Utilities: { formatDate: (d) => d.toISOString().slice(0, 10) },
    UrlFetchApp: {
      fetch(url, opt) {
        const args = ['-s', '-w', '\n%{http_code}', '-X', opt.method.toUpperCase(), url];
        if (opt.payload) args.push('-H', 'content-type: application/json', '--data-binary', opt.payload);
        const out = execFileSync('curl', args, { encoding: 'utf8' });
        const i = out.lastIndexOf('\n');
        return { getResponseCode: () => Number(out.slice(i + 1)), getContentText: () => out.slice(0, i) };
      },
    },
    AdsApp: {
      currentAccount: () => ({ getTimeZone: () => 'Asia/Ho_Chi_Minh', getCustomerId: () => '123-456-7890', getName: () => 'Shop A' }),
      search(q) {
        if (q.includes('metrics.')) return iter(metrics);
        if (q.includes('IP_BLOCK')) return iter([{ campaign: { resourceName: 'customers/1/campaigns/11' }, campaignCriterion: { ipBlock: { ipAddress: '9.9.9.9' } } }]);
        return iter(campaigns);
      },
      mutate(op) { mutations.push(op); return { isSuccessful: () => true, getErrorMessages: () => [] }; },
    },
  };
}

test('Google Ads Script: gửi số liệu + chặn IP đã duyệt', async () => {
  const st = await (await fetch(base + '/api/settings', { headers: { cookie } })).json();
  assert.equal(st.adsScript.connected, false);
  const code = st.adsScript.code;
  assert.ok(code.includes(base) && !code.includes('__KEY__'));

  const now = Date.now();
  db.prepare("INSERT INTO ip_flags (ip, score, reasons, ad_clicks, sessions, first_seen, last_seen, status) VALUES ('1.2.3.4', 90, '[]', 5, 5, ?, ?, 'pending')").run(now, now);
  const ap = await (await fetch(base + '/api/flags/1.2.3.4/approve', { method: 'POST', headers: { cookie } })).json();
  assert.equal(ap.status, 'approved');

  const mutations = [];
  const sandbox = makeSandbox(mutations);
  // curl đồng bộ sẽ chặn event loop → chạy script trong worker thread riêng
  const { Worker } = await import('node:worker_threads');
  await new Promise((resolve, reject) => {
    const w = new Worker(`
      const { workerData, parentPort } = require('node:worker_threads');
      const vm = require('node:vm'); const { execFileSync } = require('node:child_process');
      const mutations = [];
      const sandbox = (${makeSandbox.toString()})(mutations);
      vm.createContext(sandbox); vm.runInContext(workerData.code + '\\nmain();', sandbox);
      parentPort.postMessage(mutations);`, { eval: true, workerData: { code } });
    w.on('message', (m) => { mutations.push(...m); resolve(); });
    w.on('error', reject);
  });

  assert.equal(mutations.length, 1, 'chỉ chặn trên chiến dịch Search, bỏ qua PMax');
  assert.deepEqual(mutations[0].campaignCriterionOperation.create, { campaign: 'customers/1/campaigns/11', negative: true, ipBlock: { ipAddress: '1.2.3.4' } });
  assert.equal(db.prepare("SELECT status FROM ip_flags WHERE ip = '1.2.3.4'").get().status, 'pushed');
  const rows = db.prepare('SELECT * FROM ads_daily ORDER BY campaign_id').all();
  assert.equal(rows.length, 2);
  assert.equal(rows[0].cost, 480000);
  assert.equal(rows[0].budget, 500000);

  const st2 = await (await fetch(base + '/api/settings', { headers: { cookie } })).json();
  assert.equal(st2.adsScript.connected, true);
  assert.match(st2.adsScript.account, /Shop A/);
  assert.equal(st2.checklist.find((c) => c.key === 'ads').done, true);

  // khóa sai bị từ chối
  const bad = await fetch(base + '/api/ads-script/ips?key=sai');
  assert.equal(bad.status, 403);
});
