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
        if (q.includes('FROM change_event')) return iter([{ changeEvent: { changeDateTime: '2026-12-02 09:15:00.000000', changeResourceType: 'CAMPAIGN_BUDGET',
          changeResourceName: 'customers/1/campaignBudgets/77', changedFields: 'amount_micros', oldResource: { campaignBudget: { amountMicros: '300000000000' } },
          newResource: { campaignBudget: { amountMicros: '500000000000' } }, userEmail: 'nv@shop.vn', clientType: 'GOOGLE_ADS_WEB_CLIENT', resourceChangeOperation: 'UPDATE' } }]);
        if (q.includes('campaign.campaign_budget')) return iter([{ campaign: { id: '11', campaignBudget: 'customers/1/campaignBudgets/77' } }]);
        if (q.includes('search_term_view')) return iter([
          { segments: { date: '2026-12-03' }, searchTermView: { searchTerm: 'dịch vụ seo miễn phí' }, campaign: { id: '11', name: 'Search chính' }, adGroup: { id: '5', name: 'SEO' }, metrics: { impressions: '50', clicks: '6', costMicros: '90000000000', conversions: 0 } },
          { segments: { date: '2026-12-03' }, searchTermView: { searchTerm: 'dịch vụ seo' }, campaign: { id: '11', name: 'Search chính' }, adGroup: { id: '5', name: 'SEO' }, metrics: { impressions: '400', clicks: '40', costMicros: '300000000000', conversions: 4 } },
        ]);
        if (q.includes('click_view')) return iter([{ clickView: { gclid: 'GCLID-WON', keywordInfo: { text: 'dịch vụ seo', matchType: 'PHRASE' } }, segments: { date: '2026-12-03' }, campaign: { id: '11', name: 'Search chính' }, adGroup: { name: 'SEO' } }]);
        if (q.includes('metrics.')) return iter(metrics);
        if (q.includes('IP_BLOCK')) return iter([{ campaign: { resourceName: 'customers/1/campaigns/11' }, campaignCriterion: { ipBlock: { ipAddress: '9.9.9.9' } } }]);
        return iter(campaigns);
      },
      mutate(op) { mutations.push(op); return { isSuccessful: () => true, getErrorMessages: () => [] }; },
      bulkUploads: () => ({ newCsvUpload: (cols) => { const up = { cols, rows: [], forOfflineConversions() { up.offline = true; }, append(r) { up.rows.push(r); }, apply() { mutations.push({ upload: up }); } }; return up; } }),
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

  // 1 từ khóa phủ định đã duyệt + bật đẩy chuyển đổi, có 1 chuyển đổi cũ hơn 3 giờ
  db.prepare("INSERT INTO neg_queue (campaign_id, campaign_name, text, match_type, status, created_at) VALUES ('11','Search chính','miễn phí','PHRASE','approved',?)").run(now);
  await fetch(base + '/api/settings', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ offlineViaScript: true, wonViaScript: true }) });
  // 1 lead đã chốt đơn 5 triệu, đến từ quảng cáo
  db.prepare("INSERT INTO leads (phone, gclid, status, value, won_at, created_at, quality) VALUES ('0912345678','GCLID-WON','won',5000000,?,?,'ok')").run(now - 4 * 3600_000, now - 30 * 3600_000);
  db.prepare("INSERT INTO conversions (session_id, ip, name, value, gclid, created_at, suspicious) VALUES ('s','5.5.5.5','form_submit',0,'GCLID-OK',?,0)").run(now - 4 * 3600_000);
  db.prepare("INSERT INTO conversions (session_id, ip, name, value, gclid, created_at, suspicious) VALUES ('s2','6.6.6.6','form_submit',0,'GCLID-BAD',?,1)").run(now - 4 * 3600_000);

  const mutations = [];
  // curl đồng bộ sẽ chặn event loop → chạy script trong worker thread riêng
  const { Worker } = await import('node:worker_threads');
  await new Promise((resolve, reject) => {
    const w = new Worker(`
      const { workerData, parentPort } = require('node:worker_threads');
      const vm = require('node:vm'); const { execFileSync } = require('node:child_process');
      const mutations = [];
      const sandbox = (${makeSandbox.toString()})(mutations);
      vm.createContext(sandbox); vm.runInContext(workerData.code + '\\nmain();', sandbox);
      parentPort.postMessage(JSON.parse(JSON.stringify(mutations)));`, { eval: true, workerData: { code } });
    w.on('message', (m) => { mutations.push(...m); resolve(); });
    w.on('error', reject);
  });

  const ipOps = mutations.filter((m) => m.campaignCriterionOperation?.create.ipBlock);
  assert.equal(ipOps.length, 1, 'chỉ chặn trên chiến dịch Search, bỏ qua PMax');
  assert.deepEqual(ipOps[0].campaignCriterionOperation.create, { campaign: 'customers/1/campaigns/11', negative: true, ipBlock: { ipAddress: '1.2.3.4' } });
  const negOps = mutations.filter((m) => m.campaignCriterionOperation?.create.keyword);
  assert.deepEqual(negOps[0].campaignCriterionOperation.create, { campaign: 'customers/1234567890/campaigns/11', negative: true, keyword: { text: 'miễn phí', matchType: 'PHRASE' } });
  assert.equal(db.prepare("SELECT status FROM neg_queue").get().status, 'pushed');
  const up = mutations.find((m) => m.upload).upload;
  assert.equal(up.offline, true);
  assert.deepEqual(up.rows.map((r) => r['Google Click ID']), ['GCLID-OK', 'GCLID-WON'], 'không đẩy chuyển đổi nghi ảo');
  assert.equal(up.rows[1]['Conversion Name'], 'Ads Guard - Chốt đơn');
  assert.equal(up.rows[1]['Conversion Value'], 5000000);
  assert.equal(db.prepare("SELECT won_uploaded FROM leads WHERE gclid = 'GCLID-WON'").get().won_uploaded, 1);
  assert.equal(db.prepare("SELECT keyword FROM gclid_map WHERE gclid = 'GCLID-WON'").get().keyword, 'dịch vụ seo');
  assert.match(up.rows[0]['Conversion Time'], /^\d{8} \d{6} Asia\/Ho_Chi_Minh$/);
  assert.equal(up.rows[0]['Conversion Name'], 'Ads Guard - Chuyển đổi website');
  assert.equal(db.prepare("SELECT uploaded_to_ads FROM conversions WHERE gclid = 'GCLID-OK'").get().uploaded_to_ads, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM search_terms').get().n, 2);
  const sum = await (await fetch(base + '/api/summary', { headers: { cookie } })).json();
  assert.ok(!sum.wasted.terms.some((t) => t.term === 'dịch vụ seo miễn phí'), 'đã phủ định "miễn phí" thì không gợi ý lại');
  assert.equal(db.prepare("SELECT status FROM ip_flags WHERE ip = '1.2.3.4'").get().status, 'pushed');
  const rows = db.prepare('SELECT * FROM ads_daily ORDER BY campaign_id').all();
  assert.equal(rows.length, 2);
  assert.equal(rows[0].cost, 480000);
  assert.equal(rows[0].budget, 500000);

  const chg = db.prepare('SELECT * FROM ads_changes').get();
  assert.equal(chg.campaign_id, '11', 'thay đổi ngân sách gắn đúng chiến dịch');
  assert.match(chg.text, /Ngân sách 300\.000 ₫ → 500\.000 ₫/);
  const st2 = await (await fetch(base + '/api/settings', { headers: { cookie } })).json();
  assert.equal(st2.adsScript.connected, true);
  assert.equal(st2.adsScript.outdated, false);
  assert.match(st2.adsScript.account, /Shop A/);
  assert.equal(st2.checklist.find((c) => c.key === 'ads').done, true);

  // khóa sai bị từ chối
  const bad = await fetch(base + '/api/ads-script/ips?key=sai');
  assert.equal(bad.status, 403);
});
