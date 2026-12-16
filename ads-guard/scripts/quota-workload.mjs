// Đo số lệnh Google Ads của 1 ngày giả lập (không gọi mạng, đồng hồ giả, dữ liệu giả cố định) — để so trước / sau khi đổi mã.
// Cách chạy: node --no-warnings scripts/quota-workload.mjs <thư mục ads-guard cần đo> [normal|incident]
//  - normal: 10 tài khoản (CID) khác nhau + 1 tài khoản dùng chung 2 dự án, đồng bộ mỗi giờ trong 24 giờ.
//  - incident: như normal, nhưng từ giờ thứ 5 Google trả 429 "Retry in 2703 seconds" trong 45 phút, và tiến trình khởi động lại lúc 5h10.
// In JSON: số lệnh HTTP tới Google Ads (gồm thử lại, dò phiên bản) theo loại.
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
const root = path.resolve(process.argv[2] || '.');
const scenario = process.argv[3] || 'normal';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qwl-'));
Object.assign(process.env, { ENV_FILE: '/nonexistent', ADS_QUOTA_DB_PATH: path.join(tmp, 'ads-quota.db'), GOOGLE_ADS_DAILY_LIMIT: '1000000',
  ADS_QUOTA_SPACING_TOKEN_MS: '0', ADS_QUOTA_SPACING_CID_MS: '0', ADS_QUOTA_KP_SPACING_MS: '0', ADS_QUOTA_MAX_INFLIGHT_TOKEN: '100', ADS_QUOTA_MAX_INFLIGHT_CID: '100', SYNC_STAGGER_MS: '0' });
delete process.env.NODE_TEST_CONTEXT;
const imp = (f) => import(pathToFileURL(path.join(root, 'src', f)).href);
const T0 = Date.parse('2026-12-16T09:00:00Z'); // 16:00 giờ VN, đầu ngày PT 16/12
let clock = T0;
const realNow = Date.now;
Date.now = () => clock;
const { config } = await imp('config.js');
const g = await imp('google.js');
const { openDb } = await imp('db.js');
const { runSync } = await imp('sync.js');
let Q = null;
try { Q = await imp('adsquota.js'); } catch { /* mã cũ chưa có bộ điều phối */ }
function newGov() {
  if (!Q) return;
  const gov = Q.openGovernor({ rootDbPath: path.join(tmp, 'root.db') });
  g.setAdsGovernor(gov);
  try { gov.seedBaseline({ tokenKey: Q.tokenKeyOf('DEV'), usedOps: 0, actor: 'đo thử' }); } catch { /* đã có */ }
  return gov;
}
let gov = newGov();
g._setRetryDelays?.([0, 0]);
Object.assign(config.google, { clientId: 'c', clientSecret: 's', refreshToken: 'r' });
Object.assign(config.ads, { developerToken: 'DEV', loginCustomerId: '', apiVersion: 'v21', conversionAction: '', mode: '' });
const counts = {};
let total = 0;
const incident = (t) => scenario === 'incident' && t >= T0 + 5 * 3600_000 && t < T0 + 5.75 * 3600_000;
globalThis.fetch = async (url, opts = {}) => {
  url = String(url);
  if (url.includes('oauth2')) return new Response(JSON.stringify({ access_token: 't', expires_in: 360000 }));
  if (!url.includes('googleads.googleapis.com')) return new Response(JSON.stringify({ rows: [] }));
  total++;
  let kind = /\bFROM\s+([a-z_]+)/i.exec(opts.body ? JSON.parse(opts.body).query || '' : '')?.[1] || (/\/([A-Za-z]+:[A-Za-z]+)/.exec(url)?.[1]) || 'other';
  counts[kind] = (counts[kind] || 0) + 1;
  if (incident(clock)) return new Response(JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Too many requests. Retry in 2703 seconds.' } }), { status: 429 });
  return new Response(JSON.stringify(url.includes(':searchStream') ? [{ results: [] }] : { results: [] }), { status: 200 });
};
// 11 dự án: 10 CID khác nhau + 1 dự án dùng chung CID của dự án đầu
const cids = ['1000000001', '1000000002', '1000000003', '1000000004', '1000000005', '1000000006', '1000000007', '1000000008', '1000000009', '1000000010', '1000000001'];
const dbs = cids.map(() => openDb(':memory:'));
const log = console.log, err = console.error; console.log = () => {}; console.error = () => {};
let restarted = false;
try {
  for (let h = 0; h < 24; h++) {
    for (let i = 0; i < cids.length; i++) {
      clock = T0 + h * 3600_000 + i * 60_000;
      if (scenario === 'incident' && !restarted && clock >= T0 + 5 * 3600_000 + 10 * 60_000) {
        restarted = true; // khởi động lại: mã cũ mất trạng thái ngắt trong RAM; mã mới mở lại cùng sổ cái
        g._resetAdsQuota?.(); gov?.close(); gov = newGov();
      }
      config.ads.customerId = cids[i];
      await runSync(dbs[i]).catch(() => {});
    }
  }
} finally { console.log = log; console.error = err; Date.now = realNow; }
const top = Object.entries(counts).sort((a, b) => b[1] - a[1]);
console.log(JSON.stringify({ root: path.basename(path.dirname(root)), scenario, adsHttpRequests: total, byKind: Object.fromEntries(top) }));
gov?.close();
