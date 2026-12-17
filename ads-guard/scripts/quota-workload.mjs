// Đo tải Google Ads giả lập (không gọi mạng, đồng hồ giả, dữ liệu giả cố định) — để so trước / sau khi đổi mã, VỚI HẠN MỨC THẬT.
// Cách chạy: node --no-warnings scripts/quota-workload.mjs <thư mục ads-guard cần đo> [normal|incident] [hạn mức] [số giờ]
//  - hạn mức: 2880 (Explorer, tài khoản thật) | 15000 (Basic) | none (không giới hạn — cách đo của PR #121). Mặc định 2880.
//    Ngân sách nội bộ = hạn mức × GOOGLE_ADS_QUOTA_UTILIZATION (mặc định 0,8).
//  - normal: 10 tài khoản (CID) khác nhau + 1 tài khoản dùng chung 2 dự án, đồng bộ mỗi giờ; mỗi dự án có 2 chuyển đổi mới / giờ (có gclid).
//  - incident: như normal, nhưng từ giờ thứ 5 Google trả 429 "Retry in 2703 seconds" trong 45 phút, và tiến trình khởi động lại lúc 5h10.
//  - số giờ: mặc định 48 (24 giờ đầu lấp cửa sổ trượt, 24 giờ sau là trạng thái ổn định).
// Mỗi lệnh tới Google Ads làm đồng hồ giả chạy thêm 1 giây. Cùng 1 OAuth client (= 1 dự án Google Cloud) cho cả 11 dự án.
// In JSON: số lệnh HTTP tới Google Ads (gồm thử lại, dò phiên bản), đỉnh operation trong 24 giờ trượt bất kỳ, số bước bị hoãn,
// độ mới số liệu chiến dịch, độ trễ đẩy chuyển đổi (P0).
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
const root = path.resolve(process.argv[2] || '.');
const scenario = process.argv[3] || 'normal';
const limitArg = process.argv[4] || '2880';
const HOURS = Number(process.argv[5] || 48);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qwl-'));
Object.assign(process.env, { ENV_FILE: '/nonexistent', ADS_QUOTA_DB_PATH: path.join(tmp, 'ads-quota.db'), GOOGLE_ADS_DAILY_LIMIT: limitArg === 'none' ? '1000000' : limitArg,
  ADS_QUOTA_MODE: process.env.ADS_QUOTA_MODE || 'strict', // bảng đo trong docs là chế độ chia cứng; ADS_QUOTA_MODE=google để đo chế độ mới
  ADS_QUOTA_SPACING_TOKEN_MS: '0', ADS_QUOTA_SPACING_CID_MS: '0', ADS_QUOTA_KP_SPACING_MS: '0', ADS_QUOTA_MAX_INFLIGHT_TOKEN: '100', ADS_QUOTA_MAX_INFLIGHT_CID: '100', SYNC_STAGGER_MS: '0' });
delete process.env.NODE_TEST_CONTEXT;
const imp = (f) => import(pathToFileURL(path.join(root, 'src', f)).href);
const T0 = Date.parse('2026-12-16T09:00:00Z'); // 16:00 giờ VN, ngay sau 0h PT 16/12
let clock = T0;
const realNow = Date.now;
Date.now = () => clock;
const { config } = await imp('config.js');
const g = await imp('google.js');
const { openDb } = await imp('db.js');
const S = await imp('sync.js');
let Q = null;
try { Q = await imp('adsquota.js'); } catch { /* mã cũ chưa có bộ điều phối */ }
const quotaKey = () => (Q?.quotaKeyOf ? Q.quotaKeyOf({ clientId: config.google.clientId, devToken: 'DEV' }) : Q?.tokenKeyOf('DEV'));
function newGov() {
  if (!Q) return;
  const gov = Q.openGovernor({ rootDbPath: path.join(tmp, 'root.db') });
  g.setAdsGovernor(gov);
  try { if (!gov.status(quotaKey()).usedOps) gov.seedBaseline({ tokenKey: quotaKey(), usedOps: 0, actor: 'đo thử' }); } catch { /* đã có */ }
  return gov;
}
g._setRetryDelays?.([0, 0]);
Object.assign(config.google, { clientId: '123456789012-benchmark.apps.googleusercontent.com', clientSecret: 's', refreshToken: 'r' });
Object.assign(config.ads, { developerToken: 'DEV', loginCustomerId: '', apiVersion: 'v21', conversionAction: 'customers/1/conversionActions/5', mode: '' });
let gov = newGov();
const counts = {};
const perMinute = new Map(); // phút → số lệnh (≈ operation: đo này chỉ có đọc + đẩy chuyển đổi = 1 op / lệnh)
let total = 0, first24 = 0;
const created = new Map(); // gclid → lúc tạo
const delivered = new Map(); // gclid → lúc Google nhận lần đầu
const incident = (t) => scenario === 'incident' && t >= T0 + 5 * 3600_000 && t < T0 + 5.75 * 3600_000;
globalThis.fetch = async (url, opts = {}) => {
  url = String(url);
  if (url.includes('oauth2')) return new Response(JSON.stringify({ access_token: 't', expires_in: 360000 }));
  if (!url.includes('googleads.googleapis.com')) return new Response(JSON.stringify({ rows: [] }));
  total++; if (clock < T0 + 24 * 3600_000) first24++;
  const m = Math.floor(clock / 60_000); perMinute.set(m, (perMinute.get(m) || 0) + 1);
  const body = opts.body ? JSON.parse(opts.body) : {};
  const kind = /\bFROM\s+([a-z_]+)/i.exec(body.query || '')?.[1] || (/\/([A-Za-z]+:[A-Za-z]+)/.exec(url)?.[1]) || 'other';
  counts[kind] = (counts[kind] || 0) + 1;
  const at = clock; clock += 1000;
  if (incident(at)) return new Response(JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Too many requests. Retry in 2703 seconds.' } }), { status: 429 });
  if (url.includes(':uploadClickConversions')) for (const c of body.conversions || []) if (c.gclid && !delivered.has(c.gclid)) delivered.set(c.gclid, at);
  return new Response(JSON.stringify(url.includes(':searchStream') ? [{ results: [] }] : { results: [] }), { status: 200 });
};
// 11 dự án: 10 CID khác nhau + 1 dự án dùng chung CID của dự án đầu
const cids = ['1000000001', '1000000002', '1000000003', '1000000004', '1000000005', '1000000006', '1000000007', '1000000008', '1000000009', '1000000010', '1000000001'];
const dbs = cids.map(() => openDb(':memory:'));
const adsOk = cids.map(() => []); // lúc đồng bộ chiến dịch thành công
const log = console.log, err = console.error; console.log = () => {}; console.error = () => {};
let restarted = false, seq = 0;
const push = S.runConversionPush; // chỉ có ở bản có hàng chờ chuyển đổi P0 riêng
try {
  for (let tick = 0; tick < HOURS * 4; tick++) { // mỗi 15 phút
    for (let i = 0; i < cids.length; i++) {
      clock = Math.max(clock, T0 + tick * 15 * 60_000 + i * 60_000);
      if (scenario === 'incident' && !restarted && clock >= T0 + 5 * 3600_000 + 10 * 60_000) {
        restarted = true; // khởi động lại: mã cũ mất trạng thái ngắt trong RAM; mã mới mở lại cùng sổ cái
        g._resetAdsQuota?.(); gov?.close(); gov = newGov();
      }
      config.ads.customerId = cids[i];
      const db = dbs[i];
      // 2 chuyển đổi mới / giờ / dự án (phút 7 và 37 của giờ)
      if (tick % 2 === 0) {
        const gclid = `G${++seq}`, at = T0 + tick * 15 * 60_000 + 7 * 60_000 - 15 * 60_000;
        if (at >= T0) { created.set(gclid, at); db.prepare("INSERT INTO conversions (session_id, name, gclid, created_at, uploaded_to_ads, suspicious) VALUES ('s', 'form', ?, ?, 0, 0)").run(gclid, at); }
      }
      if (tick % 4 === 0) {
        const before = db.prepare("SELECT COUNT(*) n FROM sync_log WHERE source = 'google_ads' AND ok = 1").get().n;
        await S.runSync(db).catch(() => {});
        if (db.prepare("SELECT COUNT(*) n FROM sync_log WHERE source = 'google_ads' AND ok = 1").get().n > before) adsOk[i].push(clock);
      } else if (push) await push(db).catch(() => {});
    }
  }
} finally { console.log = log; console.error = err; Date.now = realNow; }
// Đỉnh operation trong 24 giờ trượt bất kỳ
const mins = [...perMinute.keys()].sort((a, b) => a - b);
let peak = 0, sum = 0, j = 0;
for (let k = 0; k < mins.length; k++) { sum += perMinute.get(mins[k]); while (mins[k] - mins[j] >= 1440) sum -= perMinute.get(mins[j++]); peak = Math.max(peak, sum); }
const lat = [...created].filter(([gc]) => delivered.has(gc)).map(([gc, at]) => (delivered.get(gc) - at) / 60_000).sort((a, b) => a - b);
const q = (p) => (lat.length ? Math.round(lat[Math.min(lat.length - 1, Math.floor(p * lat.length))]) : null);
const deferred = dbs.reduce((a, db) => a + db.prepare("SELECT COUNT(*) n FROM sync_log WHERE (ok = 2 OR (ok = 0 AND message LIKE 'Tạm hoãn%'))").get().n, 0);
const deferredWhy = {};
for (const db of dbs) for (const r of db.prepare("SELECT source, message FROM sync_log WHERE (ok = 2 OR (ok = 0 AND message LIKE 'Tạm hoãn%'))").all()) {
  const k = `${r.source}: ${/ngân sách gọi Google Ads nội bộ của MMS (trong|của nhóm)/.test(r.message) ? (r.message.includes('của nhóm') ? 'hết phần nhóm/tài khoản' : 'hết tổng') : r.message.slice(10, 60)}`;
  deferredWhy[k] = (deferredWhy[k] || 0) + 1;
}
const errors = dbs.reduce((a, db) => a + db.prepare("SELECT COUNT(*) n FROM sync_log WHERE ok = 0 AND message NOT LIKE 'Tạm hoãn%'").get().n, 0);
const gaps = adsOk.map((xs) => { let mx = 0, prev = T0; for (const x of [...xs, T0 + HOURS * 3600_000]) { mx = Math.max(mx, x - prev); prev = x; } return mx / 3600_000; });
const top = Object.entries(counts).sort((a, b) => b[1] - a[1]);
const st = gov && Q ? gov.status(quotaKey()) : null;
console.log(JSON.stringify({
  root: path.basename(path.dirname(root)), scenario, limit: limitArg, budget: st?.cap ?? null, hours: HOURS,
  adsHttpRequests: total, adsHttpRequestsFirst24h: first24, peakOps24hRolling: peak,
  deferredSteps: deferred, errorSteps: errors, deferredWhy: Object.fromEntries(Object.entries(deferredWhy).sort((a, b) => b[1] - a[1]).slice(0, 8)),
  campaignDataMaxGapHours: Math.round(Math.max(...gaps) * 10) / 10, campaignSyncsOk: adsOk.reduce((a, x) => a + x.length, 0), campaignSyncsPlanned: cids.length * HOURS,
  conversions: { created: created.size, delivered: lat.length, pending: created.size - lat.length, latencyMin: { p50: q(0.5), p95: q(0.95), max: lat.length ? Math.round(lat[lat.length - 1]) : null } },
  byKind: Object.fromEntries(top),
}));
gov?.close();
