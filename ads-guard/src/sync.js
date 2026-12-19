// Đồng bộ dữ liệu từ Google Ads / GA4 / Search Console + đẩy chuyển đổi offline.
import { applyScope } from './scope.js';
import { pathToFileURL } from 'node:url';
import { config, enabled } from './config.js';
import { saveInventory, inventoryAt } from './inventory.js';
import { openDb } from './db.js';
import * as g from './google.js';
import { withAdsPurpose } from './adsquota.js';
import { createHash } from 'node:crypto';
import { makeRefunds } from './refunds.js';
import { readValues, valueFor, wantValue, wonValue, marginOf } from './values.js';
import { userIdentifiers } from './hashid.js';
import { readCheck, decide } from './convcheck.js';
import { missingClickDays, markClickDays } from './clickdays.js';
import { syncWebDeep, webDeepDue } from './webdeep.js';
import { measureRewrites } from './seoplus.js';
import { syncGbp, gbpDue } from './seolocal.js';
import { safeFetch } from './safefetch.js';
import { syncDeep, deepDue } from './deepads.js';
import { syncMore, moreDue } from './adsmore.js';

const ymd = (d) => d.toISOString().slice(0, 10);
const daysAgo = (n) => ymd(new Date(Date.now() + 7 * 3600_000 - n * 86400_000));

// sync_log.ok: 1 = thành công, 0 = lỗi, 2 = TẠM HOÃN vì cổng hạn mức (không gọi Google, dữ liệu cũ giữ nguyên, tự chạy lại) — không phải lỗi.
// Mọi chỗ đọc "lỗi" dùng ok = 0, "thành công gần nhất" dùng ok = 1 → bước bị hoãn không còn hiện là lỗi đồng bộ.
export const SYNC_DEFERRED = 2;
function log(db, source, ok, message, { quiet = false } = {}) {
  const v = ok === SYNC_DEFERRED ? SYNC_DEFERRED : ok ? 1 : 0;
  db.prepare('INSERT INTO sync_log (source, ok, message, at) VALUES (?,?,?,?)').run(source, v, String(message).slice(0, 1000), Date.now());
  if (!quiet) console.log(`[sync] ${source}: ${v === 1 ? 'OK' : v === SYNC_DEFERRED ? 'TẠM HOÃN' : 'LỖI'} — ${message}`);
}

// Nhóm ưu tiên hạn mức Google Ads của từng bước (do máy chủ quyết, xem adsquota.js):
// P0 đẩy chuyển đổi / điều chỉnh giá trị / đơn chốt (kể cả lệnh đọc phụ thuộc); P2 báo cáo cốt lõi; P3 báo cáo nặng / tra lại / hoá đơn.
export const STEP_BUCKET = {
  google_ads: 'P2', search_terms: 'P2', impression_share: 'P2', inventory: 'P2', changes: 'P2', ads_device: 'P2', conversion_actions: 'P2',
  ads_conv_daily: 'P2', location_link: 'P2', tracking_settings: 'P2', click_view: 'P2',
  ads_deep: 'P3', ads_more: 'P3', click_view_backfill: 'P3', google_refunds: 'P3',
  offline_conversions: 'P0', value_restate: 'P0', won_leads: 'P0',
};
// Nhịp đồng bộ từng phần (đề xuất pilot): số liệu chiến dịch, click → từ khóa (hôm nay), lịch sử thay đổi, đẩy chuyển đổi: MỖI lượt (60 phút);
// phần ít thay đổi giãn ra. Mốc "lần thành công gần nhất" lưu trong DB (bền qua khởi động lại); bị hoãn / lỗi thì KHÔNG dời mốc → lượt sau làm lại.
// Làm mới tay (/api/sync) bỏ qua nhịp này nhưng vẫn qua cổng hạn mức. SYNC_CADENCE=off → tắt (mọi phần chạy mỗi lượt như cũ).
const HOUR = 3600_000;
export const STEP_EVERY = {
  search_terms: 4 * HOUR, impression_share: 4 * HOUR, ads_device: 4 * HOUR, ads_conv_daily: 4 * HOUR, inventory: 2 * HOUR,
  conversion_actions: 12 * HOUR, tracking_settings: 12 * HOUR, location_link: 24 * HOUR, click_view_yday: 6 * HOUR,
};
// Bước LÕI: được dùng hết phần hạn mức của tài khoản. Các bước báo cáo P2/P3 khác là "phụ" (soft): chỉ dùng tới ADS_QUOTA_SOFT_PCT
// (mặc định 60%) → khi hạn mức chật (Explorer 2.880), số liệu chiến dịch / click / thay đổi vẫn cập nhật mỗi giờ, phần phụ giãn ra.
export const CORE_STEPS = new Set(['google_ads', 'click_view', 'changes']);
const cadenceOn = () => process.env.SYNC_CADENCE !== 'off';
const lastOkAt = (db, k) => Number(db.prepare('SELECT value FROM settings WHERE key = ?').get(`_syncAt:${k}`)?.value || 0);
const markOk = (db, k, t = Date.now()) => db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(`_syncAt:${k}`, String(t), t);
export function stepDue(db, k, now = Date.now(), force = false) {
  if (force || !cadenceOn() || !STEP_EVERY[k]) return true;
  try { return now - lastOkAt(db, k) >= STEP_EVERY[k]; } catch { return true; }
}
const runState = new WeakMap();
// Cổng Google Ads đóng cho CẢ token (Google ngắt, hết ngân sách tổng, chưa có số liệu nền, sổ cái lỗi) → các bước Google Ads sau
// trong lượt này được hoãn luôn (không gọi Google, không ghi "thành công", hàng chờ chuyển đổi giữ nguyên); GA4 / Search Console vẫn chạy.
// AWAIT_PROBE (lệnh ghi chờ 1 lệnh đọc thăm dò) KHÔNG dừng lượt: chính các bước đọc phía sau làm thăm dò để mở lại (nếu dừng → kẹt mãi).
const tokenWide = (e) => g.isAdsGateError(e) && e.reasonCode !== 'AWAIT_PROBE' && (['token', 'global', 'store'].includes(e.scope) || e.code === 'ADS_QUOTA_DEFERRED');
// Chặn THẬT cho mọi nhóm (Google đang ngắt cả dự án, sổ cái lỗi, chờ số liệu nền, chưa xác minh mức truy cập). Hết ngân sách nhóm P2/P3
// hay tổng do việc nền ăn KHÔNG được làm hoãn nhóm P0 (đẩy chuyển đổi có phần hạn mức riêng — cổng tự quyết từng lệnh).
const hardStop = (e) => g.isAdsGateError(e) && (e.code === 'ADS_QUOTA_STORE_UNAVAILABLE' || e.code === 'ADS_QUOTA_DEFERRED' || e.reasonCode === 'TIER_UNVERIFIED'
  || (e.code === 'ADS_QUOTA' && e.scope === 'token'));
async function step(db, source, isOn, fn) {
  if (!isOn) return;
  const bucket = STEP_BUCKET[source], rs = runState.get(db);
  if (!stepDue(db, source, Date.now(), rs?.force)) return; // chưa tới nhịp: giữ số liệu cũ, không ghi nhật ký
  if (bucket && rs?.adsStop && (bucket !== 'P0' || hardStop(rs.adsStop))) { rs.skipped++; log(db, source, SYNC_DEFERRED, `Tạm hoãn: ${rs.adsStop.message}`, { quiet: true }); return; }
  try {
    log(db, source, true, await (bucket ? withAdsPurpose({ bucket, job: source, soft: bucket !== 'P0' && !CORE_STEPS.has(source) }, fn) : fn()));
    if (STEP_EVERY[source]) markOk(db, source);
  } catch (e) {
    if (bucket && rs && tokenWide(e)) rs.adsStop = e;
    if (bucket === 'P0' && rs && g.isAdsGateError(e) && !hardStop(e)) rs.p0Retry = true;
    log(db, source, g.isAdsGateError(e) ? SYNC_DEFERRED : false, g.isAdsGateError(e) ? `Tạm hoãn: ${e.message}` : e.message);
  }
}

// Chuyển đổi / đơn chốt đẩy lỗi vì CẤU HÌNH (đăng nhập Google hết hạn, chưa bật API, thiếu quyền, Google bắt buộc Data Manager)
// → đưa lại vào hàng chờ để tự gửi khi đã sửa. Trước đây chỉ lỗi "limited to existing users" được gửi lại, nên chuyển đổi lỗi vì
// đăng nhập hết hạn nằm lỗi mãi dù đã đăng nhập lại. Thử lại tối đa 1 lần / giờ để không gọi Google liên tục khi chưa sửa.
// Lỗi do chính dòng dữ liệu (Google từ chối dòng này, sai gclid…) không gửi lại. Google chỉ nhận click trong 90 ngày → giữ 85 ngày.
const FIXABLE = ['%limited to existing users%', '%hết hạn hoặc bị thu hồi%', '%chưa được bật trong Google Cloud%', '%vào Kết nối → bấm "Đăng nhập Google lại"%', '%không có quyền truy cập%', '%Chưa đăng nhập Google%'];
export function requeueFixableUploads(db, now = Date.now(), { every = 3600_000 } = {}) {
  const last = db.prepare("SELECT at FROM alerts_sent WHERE key = 'conv-upload-retry'").get()?.at || 0;
  // "limited to existing users" giữ như cũ: gửi lại ngay (đã tự chuyển sang Data Manager)
  const pats = now - last >= every ? FIXABLE : FIXABLE.slice(0, 1);
  const where = (col) => `(${pats.map(() => `${col} LIKE ?`).join(' OR ')})`;
  const conv = db.prepare(`UPDATE conversions SET uploaded_to_ads = 0, upload_error = NULL WHERE uploaded_to_ads = -1 AND created_at > ? AND ${where('upload_error')}`).run(now - 85 * 86400_000, ...pats).changes;
  const won = db.prepare(`UPDATE leads SET won_uploaded = 0, won_upload_error = NULL WHERE won_uploaded = -1 AND created_at > ? AND ${where('won_upload_error')}`).run(now - 85 * 86400_000, ...pats).changes;
  if (pats.length > 1) db.prepare("INSERT OR REPLACE INTO alerts_sent (key, at) VALUES ('conv-upload-retry', ?)").run(now);
  return { conversions: conv, won };
}

// Ghi đè bảng cụm từ tìm kiếm (dữ liệu tổng 30 ngày)
export function saveSearchTerms(db, rows) {
  const st = db.prepare(`INSERT OR REPLACE INTO search_terms VALUES (?,?,?,?,?,?,?,?,?,?)`);
  const now = Date.now();
  db.exec('BEGIN');
  try {
    db.exec('DELETE FROM search_terms');
    for (const r of rows) {
      if (!r.term || !r.campaign_id) continue;
      st.run(String(r.term).slice(0, 300), String(r.campaign_id), String(r.campaign_name || '').slice(0, 300), String(r.ad_group_id || ''),
        String(r.ad_group_name || '').slice(0, 300), Number(r.impressions) || 0, Number(r.clicks) || 0, Number(r.cost) || 0, Number(r.conversions) || 0, now);
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// Cụm từ tìm kiếm theo ngày: thay dữ liệu của những ngày vừa nhận, giữ lịch sử ~2 năm,
// rồi tính lại bảng tổng 30 ngày (dùng cho trợ lý AI & các phần cũ)
export function saveSearchTermsDaily(db, rows) {
  const ok = rows.filter((r) => r && r.term && r.campaign_id && /^\d{4}-\d{2}-\d{2}$/.test(r.date));
  if (!ok.length) return 0;
  const dates = [...new Set(ok.map((r) => r.date))];
  const st = db.prepare('INSERT OR REPLACE INTO search_terms_daily VALUES (?,?,?,?,?,?,?,?,?,?)');
  const del = db.prepare('DELETE FROM search_terms_daily WHERE date = ?');
  const vn = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
  db.exec('BEGIN');
  try {
    for (const d of dates) del.run(d);
    for (const r of ok) {
      st.run(r.date, String(r.term).slice(0, 300), String(r.campaign_id), String(r.campaign_name || '').slice(0, 300), String(r.ad_group_id || ''),
        String(r.ad_group_name || '').slice(0, 300), Number(r.impressions) || 0, Number(r.clicks) || 0, Number(r.cost) || 0, Number(r.conversions) || 0);
    }
    db.prepare('DELETE FROM search_terms_daily WHERE date < ?').run(vn(Date.now() - 800 * 86400_000));
    db.exec('DELETE FROM search_terms');
    db.prepare(`INSERT INTO search_terms SELECT term, campaign_id, MAX(campaign_name), ad_group_id, MAX(ad_group_name), SUM(impressions), SUM(clicks), SUM(cost), SUM(conversions), ?
      FROM search_terms_daily WHERE date >= ? GROUP BY term, campaign_id, ad_group_id`).run(Date.now(), vn(Date.now() - 30 * 86400_000));
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return ok.length;
}

// 59–68: lưu dữ liệu Search Console theo ngày, Google Ads theo thiết bị, hành động chuyển đổi, GA4 trang đích
const VN_DAY = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
export function saveGscQueryDaily(db, rows) {
  const ok = rows.filter((r) => r && r.query && /^\d{4}-\d{2}-\d{2}$/.test(r.date));
  const dates = [...new Set(ok.map((r) => r.date))];
  const st = db.prepare('INSERT OR REPLACE INTO gsc_query_daily VALUES (?,?,?,?,?)'), del = db.prepare('DELETE FROM gsc_query_daily WHERE date = ?');
  db.exec('BEGIN');
  try {
    for (const d of dates) del.run(d);
    for (const r of ok) st.run(r.date, String(r.query).toLowerCase().slice(0, 300), Number(r.clicks) || 0, Number(r.impressions) || 0, Number(r.position) || 0);
    db.prepare('DELETE FROM gsc_query_daily WHERE date < ?').run(VN_DAY(Date.now() - 430 * 86400_000));
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return ok.length;
}
export function saveAdsDevice(db, rows) {
  const dev = (d) => { const s = String(d || '').toUpperCase(); return s === 'MOBILE' ? 'mobile' : s === 'DESKTOP' ? 'desktop' : s === 'TABLET' ? 'tablet' : 'other'; };
  const st = db.prepare(`INSERT INTO ads_device_daily VALUES (?,?,?,?,?,?,?,?) ON CONFLICT (date, campaign_id, device) DO UPDATE SET
    impressions = impressions + excluded.impressions, clicks = clicks + excluded.clicks, cost = cost + excluded.cost, conversions = conversions + excluded.conversions`);
  const ok = rows.filter((r) => r && r.campaign_id && /^\d{4}-\d{2}-\d{2}$/.test(r.date));
  db.exec('BEGIN');
  try {
    for (const d of new Set(ok.map((r) => r.date))) db.prepare('DELETE FROM ads_device_daily WHERE date = ?').run(d);
    for (const r of ok) st.run(r.date, String(r.campaign_id), String(r.campaign_name || '').slice(0, 300), dev(r.device), Number(r.impressions) || 0, Number(r.clicks) || 0, Number(r.cost) || 0, Number(r.conversions) || 0);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return ok.length;
}
// 86. Cài đặt đo lường của tài khoản Google Ads (API hoặc Script)
export function saveAdsTracking(db, t) {
  if (!t || typeof t !== 'object') return;
  const v = JSON.stringify({ autoTagging: t.autoTagging == null ? null : !!t.autoTagging, ecl: t.ecl == null ? null : !!t.ecl, terms: t.terms == null ? null : !!t.terms, at: Date.now() });
  db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').run('_adsTracking', v, Date.now());
}
export function saveAdsConvDaily(db, rows) {
  const st = db.prepare(`INSERT INTO ads_conv_daily VALUES (?,?,?,?,?,?,?,?) ON CONFLICT (date, campaign_id, action_id) DO UPDATE SET
    conversions = conversions + excluded.conversions, all_conv = all_conv + excluded.all_conv`);
  const ok = rows.filter((r) => r && r.campaign_id && r.action_id && /^\d{4}-\d{2}-\d{2}$/.test(r.date));
  db.exec('BEGIN');
  try {
    for (const d of new Set(ok.map((r) => r.date))) db.prepare('DELETE FROM ads_conv_daily WHERE date = ?').run(d);
    for (const r of ok) st.run(r.date, String(r.campaign_id), String(r.campaign_name || '').slice(0, 300), String(r.action_id).split('/').pop(), String(r.action_name || '').slice(0, 300),
      String(r.category || ''), Number(r.conversions) || 0, Number(r.all_conv) || 0);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return ok.length;
}
export function saveLocationLink(db, x) {
  if (!x || typeof x !== 'object' || x.linked == null) return;
  db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .run('_adsLocation', JSON.stringify({ linked: !!x.linked, sets: Number(x.sets) || 0, at: Date.now() }), Date.now());
}
export function saveConvActions(db, rows) {
  const st = db.prepare('INSERT INTO ads_conv_actions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');
  db.exec('BEGIN');
  try {
    db.exec('DELETE FROM ads_conv_actions');
    for (const r of rows) if (r && r.id) st.run(String(r.id), String(r.name || '').slice(0, 300), String(r.status || ''), String(r.type || ''), String(r.category || ''), r.primary ? 1 : 0,
      String(r.counting || ''), Number(r.lookback) || 0, r.in_conv ? 1 : 0, String(r.origin || ''), Number(r.all_conv) || 0, Number(r.conv) || 0, Date.now());
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return rows.length;
}
export function saveGa4Landing(db, rows, from, to) {
  const st = db.prepare('INSERT OR REPLACE INTO ga4_landing VALUES (?,?,?,?,?,?,?,?,?,?)');
  db.exec('BEGIN');
  try {
    db.exec('DELETE FROM ga4_landing');
    for (const r of rows) st.run(String(r.campaign || '(không rõ)').slice(0, 300), String(r.page || '').slice(0, 500), String(r.device || ''), Number(r.sessions) || 0, Number(r.engaged) || 0,
      Number(r.avg_duration) || 0, Number(r.key_events) || 0, Number(r.pages_per) || 0, from, to);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return rows.length;
}

// GCLID → chiến dịch / nhóm QC / từ khóa (để biết lead đến từ từ khóa nào)
export function saveGclidMap(db, rows) {
  const st = db.prepare('INSERT OR REPLACE INTO gclid_map VALUES (?,?,?,?,?,?,?)');
  const ad = db.prepare('INSERT OR REPLACE INTO gclid_ad (gclid, date, ad_group_id, ad_id) VALUES (?,?,?,?)');
  db.exec('BEGIN');
  try {
    for (const r of rows) {
      if (!r.gclid) continue;
      st.run(String(r.gclid).slice(0, 200), String(r.date || '').slice(0, 10), String(r.campaign_id || ''), String(r.campaign_name || '').slice(0, 300),
        String(r.ad_group_name || '').slice(0, 300), String(r.keyword || '').slice(0, 300), String(r.match_type || '').slice(0, 20));
      if (r.ad_id) ad.run(String(r.gclid).slice(0, 200), String(r.date || '').slice(0, 10), String(r.ad_group_id || ''), String(r.ad_id));
    }
    db.prepare('DELETE FROM gclid_ad WHERE date < ?').run(new Date(Date.now() - 100 * 86400_000).toISOString().slice(0, 10));
    db.prepare('DELETE FROM gclid_map WHERE date < ?').run(new Date(Date.now() - 100 * 86400_000).toISOString().slice(0, 10));
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// Tỷ lệ hiển thị chiến dịch Search (0–1) theo ngày
export function saveImpressionShare(db, rows) {
  const st = db.prepare('INSERT OR REPLACE INTO ads_is_daily VALUES (?,?,?,?,?,?,?,?)');
  const f = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  db.exec('BEGIN');
  try {
    for (const r of rows) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date) || !r.campaign_id) continue;
      st.run(r.date, String(r.campaign_id), Number(r.impressions) || 0, f(r.search_is), f(r.rank_lost), f(r.budget_lost), f(r.top_is), f(r.abs_top_is));
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

const running = new Map(); // mỗi khách hàng (DB) 1 khóa
// Việc thêm của từng khách hàng sau khi lấy dữ liệu (ví dụ lưu nhật ký thay đổi) — workspace gắn vào
export const syncHooks = new WeakMap();
// Không chạy chồng 2 lượt đồng bộ cùng lúc
export function runSync(db, { force = false } = {}) {
  if (!running.has(db)) running.set(db, guarded(db, force).finally(() => running.delete(db)));
  return running.get(db);
}
// Không chạy chồng cùng 1 dự án giữa các tiến trình (máy chủ + `npm run sync -- --once`): giữ khoá việc trong sổ cái hạn mức
async function guarded(db, force = false) {
  const file = db.path && db.path !== ':memory:' ? db.path : null;
  const gov = file ? g.adsGovernor() : null;
  const key = file ? `sync:${createHash('sha256').update(String(file)).digest('hex').slice(0, 16)}` : null;
  if (gov?.available && !gov.tryJob(key, { leaseMs: 30 * 60_000 })) { console.log('[sync] Bỏ qua: lượt đồng bộ của dự án này đang chạy ở tiến trình khác'); return; }
  const rs = { adsStop: null, skipped: 0, force };
  runState.set(db, rs);
  let ok = false;
  try { await doSync(db); ok = !rs.adsStop; } finally {
    runState.delete(db);
    if (rs.skipped) console.log(`[sync] Tạm hoãn ${rs.skipped} bước Google Ads: ${rs.adsStop?.code}${rs.adsStop?.retryAtVn ? ` tới ${rs.adsStop.retryAtVn}` : ''}`);
    if (gov?.available) { try { gov.finishJob(key, { ok }); } catch { /* */ } }
  }
}

async function doSync(db) {
  const from = daysAgo(30), to = daysAgo(0);
  const hooks = syncHooks.get(db) || {}, onChanges = hooks.onChanges;

  // Nhóm P0 trước: chuyển đổi / điều chỉnh giá trị / đơn chốt không phải chờ báo cáo nặng của lượt này
  await runConversionPush(db);

  await step(db, 'google_ads', enabled.ads, async () => {
    const rows = await g.fetchAdsDaily(from, to);
    const st = db.prepare(`INSERT OR REPLACE INTO ads_daily VALUES (:date,:campaign_id,:campaign_name,:channel,:status,:impressions,:clicks,:cost,:conversions,:conv_value,:invalid_clicks,:budget)`);
    for (const r of rows) st.run(r);
    return `${rows.length} dòng campaign/ngày`;
  });

  await step(db, 'search_terms', enabled.ads, async () => {
    const rows = await g.fetchSearchTerms(from, to);
    saveSearchTermsDaily(db, rows);
    return `${rows.length} dòng cụm từ tìm kiếm/ngày`;
  });

  await step(db, 'impression_share', enabled.ads, async () => {
    const rows = await g.fetchImpressionShare(from, to);
    saveImpressionShare(db, rows);
    return `${rows.length} dòng tỷ lệ hiển thị`;
  });

  // Danh mục tài khoản: quảng cáo bị từ chối + link đích mỗi lần; từ khóa / vị trí / vùng 1 lần mỗi ngày
  await step(db, 'inventory', enabled.ads, async () => {
    const last = inventoryAt(db, 'keywords');
    const daily = !last || daysAgo(0) !== new Date(last + 7 * 3600_000).toISOString().slice(0, 10);
    const r = saveInventory(db, await g.fetchInventory({ daily }), { source: 'api' });
    return Object.entries(r).map(([k, v]) => `${v} ${k}`).join(', ');
  });

  // Lịch sử thay đổi: lần đầu mỗi ngày lấy 28 ngày, các lần sau 2 ngày
  await step(db, 'changes', enabled.ads && !!onChanges, async () => {
    const day = daysAgo(0), full = hooks.changesDay !== day;
    const n = onChanges(await g.fetchChanges(full ? 28 : 2), { source: 'api' });
    hooks.changesDay = day;
    return `${n} thay đổi mới trong tài khoản`;
  });

  await step(db, 'ads_device', enabled.ads, async () => `${saveAdsDevice(db, await g.fetchAdsDevice(from, to))} dòng theo thiết bị`);
  // Dữ liệu sâu (giờ, tuổi, giới tính, vị trí thật, cuộc gọi, mục tiêu, giả lập) — tối đa 1 lần / 6 giờ
  await step(db, 'ads_deep', enabled.ads && deepDue(db), () => syncDeep(db, g, from, to));
  await step(db, 'ads_more', enabled.ads && moreDue(db), () => syncMore(db, g, daysAgo(30), daysAgo(1)));
  await step(db, 'conversion_actions', enabled.ads, async () => `${saveConvActions(db, await g.fetchConversionActions())} hành động chuyển đổi`);
  await step(db, 'ads_conv_daily', enabled.ads, async () => `${saveAdsConvDaily(db, await g.fetchAdsConvDaily(from, to))} dòng chuyển đổi theo hành động`);
  await step(db, 'location_link', enabled.ads, async () => { const x = await g.fetchLocationLink(); saveLocationLink(db, x); return x ? (x.linked ? 'Đã liên kết Google Business Profile' : 'Chưa liên kết Google Business Profile') : 'Không đọc được tiện ích vị trí'; });
  await step(db, 'tracking_settings', enabled.ads, async () => { saveAdsTracking(db, await g.fetchTrackingSettings()); return 'Cài đặt đo lường'; });

  // Click → từ khóa: hôm nay mỗi lượt; hôm qua 6 giờ / lần (đối soát click về muộn)
  await step(db, 'click_view', enabled.ads, async () => {
    const yday = stepDue(db, 'click_view_yday', Date.now(), runState.get(db)?.force);
    const rows = [...await g.fetchClickView(daysAgo(0)), ...(yday ? await g.fetchClickView(daysAgo(1)) : [])];
    saveGclidMap(db, rows);
    if (yday) markOk(db, 'click_view_yday');
    return `${rows.length} click (GCLID → từ khóa)${yday ? '' : ' — hôm nay'}`;
  });
  // Tra lại từ khóa cho khách gửi form vài ngày sau khi bấm quảng cáo (tối đa 90 ngày, mỗi lượt 10 ngày)
  await step(db, 'click_view_backfill', enabled.ads && missingClickDays(db).length > 0, async () => {
    const days = missingClickDays(db);
    let n = 0;
    let skipped = 0;
    for (const d of days) {
      try { const rows = await g.fetchClickView(d); saveGclidMap(db, rows); n += rows.length; }
      catch (e) { if (!/lỗi 400/.test(e.message)) throw e; skipped++; } // Google từ chối ngày này (vd. quá cũ) → bỏ qua, không hỏi lại mãi
      markClickDays(db, [d]);
    }
    return `Tra lại ${days.length} ngày (${n} click)${skipped ? ` · ${skipped} ngày Google không cho tra` : ''}`;
  });

  // F1.5 Tiền Google hoàn lại vì click không hợp lệ: đọc hoá đơn 3 tháng gần nhất, tối đa 1 lần/ngày
  const refunds = makeRefunds(db);
  await step(db, 'google_refunds', enabled.ads && refunds.due(), async () => {
    const x = await g.fetchInvoiceCredits(3);
    refunds.markSynced();
    if (!x) return 'Tài khoản không trả bằng hoá đơn hàng tháng — nhập tay ở trang Chống click ảo';
    return `${refunds.saveApi(x)} khoản hoàn tiền từ hoá đơn`;
  });

  // Dự án chỉ giữ chiến dịch của mình (1 tài khoản Ads chạy cho nhiều website)
  if (enabled.ads) applyScope(db);

  await step(db, 'ga4', enabled.ga4, async () => {
    const rows = await g.fetchGa4Daily(from, to);
    const st = db.prepare(`INSERT OR REPLACE INTO ga4_daily VALUES (:date,:channel,:sessions,:users,:engaged_sessions,:conversions,:revenue)`);
    for (const r of rows) st.run(r);
    const land = await g.fetchGa4Landing(daysAgo(30), daysAgo(1)).catch(() => null);
    if (land) saveGa4Landing(db, land, daysAgo(30), daysAgo(1));
    return `${rows.length} dòng${land ? `, ${land.length} dòng trang đích từ quảng cáo` : ''}`;
  });

  // Search Console trễ ~2-3 ngày
  await step(db, 'search_console', enabled.gsc, async () => {
    const days = await g.fetchGscDaily(daysAgo(33), daysAgo(1));
    const st = db.prepare(`INSERT OR REPLACE INTO gsc_daily VALUES (:date,:clicks,:impressions,:ctr,:position)`);
    for (const r of days) st.run(r);
    const qs = await g.fetchGscQueries(daysAgo(29), daysAgo(1));
    db.exec('DELETE FROM gsc_queries');
    const sq = db.prepare(`INSERT INTO gsc_queries VALUES (:query,:clicks,:impressions,:ctr,:position,:updated_at)`);
    for (const q of qs) sq.run({ ...q, updated_at: Date.now() });
    const qd = saveGscQueryDaily(db, await g.fetchGscQueryDaily(daysAgo(33), daysAgo(1)));
    return `${days.length} ngày, ${qs.length} từ khóa, ${qd} dòng từ khóa/ngày`;
  });

  // P0 bị hoãn ở đầu lượt (vd. chờ lệnh đọc thăm dò sau khi Google ngắt) → thử lại sau khi các bước đọc đã chạy
  const rs0 = runState.get(db);
  if (rs0?.p0Retry && !rs0.adsStop) { rs0.p0Retry = false; await runConversionPush(db); }
  // Search Console & GA4 chi tiết + kiểm tra index — tối đa 1 lần / 6 giờ
  await step(db, 'web_deep', (enabled.gsc || enabled.ga4) && webDeepDue(db), () => syncWebDeep(db, g, { gsc: enabled.gsc, ga4: enabled.ga4, siteFetch }, daysAgo(28), daysAgo(1)));
  // SEO: đo CTR sau khi đổi title / mô tả; Google Business Profile (khi đã chọn địa điểm)
  await step(db, 'seo_measure', enabled.gsc && hasRewrites(db), () => measureRewrites(db, g).then((n) => `${n} trang`));
  await step(db, 'google_business', !!config.google.refreshToken && gbpDue(db), () => syncGbp(db, g));
}

// Tải file của chính website (sitemap.xml) — chặn địa chỉ nội bộ
const siteFetch = async (u) => {
  const r = await safeFetch(u, { signal: AbortSignal.timeout(20_000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; AdsGuardSEO/1.0)', accept: 'application/xml,text/xml,*/*' } });
  return { status: r.status, text: r.status === 200 ? (await r.text()).slice(0, 20_000_000) : '' };
};
const hasRewrites = (db) => { try { return !!db.prepare("SELECT 1 FROM seo_rewrites WHERE status IN ('applied','measuring') LIMIT 1").get(); } catch { return false; } };

// ---- Hàng chờ chuyển đổi (nhóm P0): đẩy chuyển đổi, điều chỉnh giá trị, đơn chốt ----
// Chạy ĐẦU MỖI lượt đồng bộ (trước báo cáo nặng) và có vòng riêng mỗi CONV_PUSH_MINUTES phút (mặc định 15) — không phải chờ lượt giờ,
// không bị việc nền P2/P3 hết ngân sách làm hoãn. Mỗi dự án 1 khoá trong tiến trình + khoá việc dùng chung giữa tiến trình (sổ cái).
// Bị cổng hạn mức chặn → dòng giữ nguyên trạng thái "chưa gửi" (không đánh dấu lỗi), lượt sau gửi lại.
const pushing = new Map();
export function runConversionPush(db) {
  if (!pushing.has(db)) pushing.set(db, pushGuarded(db).finally(() => pushing.delete(db)));
  return pushing.get(db);
}
async function pushGuarded(db) {
  if (!(enabled.offlineConversions || (enabled.ads && !!config.ads.wonConversionAction))) return;
  const file = db.path && db.path !== ':memory:' ? db.path : null;
  const gov = file ? g.adsGovernor() : null;
  const key = file ? `conv:${createHash('sha256').update(String(file)).digest('hex').slice(0, 16)}` : null;
  if (gov?.available && !gov.tryJob(key, { leaseMs: 10 * 60_000 })) return;
  try { await pushConversions(db); } finally { if (gov?.available) { try { gov.finishJob(key, { ok: true }); } catch { /* */ } } }
}
async function pushConversions(db) {
  // Lần trước lỗi vì cấu hình (đăng nhập hết hạn, chưa bật API, phải dùng Data Manager…) → đưa lại vào hàng chờ, tự gửi khi đã sửa
  if (enabled.offlineConversions || (enabled.ads && !!config.ads.wonConversionAction)) {
    try { requeueFixableUploads(db); } catch (e) { console.error('[sync] requeue', e.message); }
  }
  await step(db, 'offline_conversions', enabled.offlineConversions, async () => {
    const vc = readValues({ get: (k) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value ?? null });
    // Bật Enhanced Conversions for Leads → gửi cả chuyển đổi KHÔNG có gclid nếu lead có email / SĐT (Google khớp bằng chuỗi đã băm)
    const ecl = !!config.ads.ecl;
    const chk = readCheck({ get: (k) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value ?? null });
    const all = db.prepare(`SELECT c.*, l.email AS l_email, l.phone AS l_phone, s.device AS s_device FROM conversions c LEFT JOIN leads l ON l.id = (SELECT id FROM leads WHERE conv_id = c.id ORDER BY id LIMIT 1)
      LEFT JOIN sessions s ON s.id = c.session_id
      WHERE c.uploaded_to_ads = 0 AND c.suspicious = 0 AND c.created_at < ? AND ((c.gclid IS NOT NULL AND c.gclid != '') OR (c.gbraid IS NOT NULL AND c.gbraid != '') OR (c.wbraid IS NOT NULL AND c.wbraid != '')
        ${ecl ? "OR (c.created_at > " + (Date.now() - 60 * 86400_000) + " AND ((l.email IS NOT NULL AND l.email != '') OR (l.phone IS NOT NULL AND l.phone != '')))" : ''}) LIMIT 200`)
      .all(Date.now() - (vc.mode === 'quality' ? vc.holdHours * 3600_000 : 10 * 60_000)); // chờ để chắc gclid đã ghi nhận / sale kịp phân loại lead
    for (const c of all) { if (ecl) c.ids = userIdentifiers({ email: c.l_email, phone: c.l_phone }); delete c.l_email; delete c.l_phone; }
    const pending = [];
    const skip = db.prepare('UPDATE conversions SET uploaded_to_ads = 2, upload_error = ? WHERE id = ?');
    for (const c of all) {
      if (!c.gclid && !c.gbraid && !c.wbraid && !c.ids?.length) { skip.run('Không có gclid, email / SĐT không hợp lệ', c.id); continue; }
      // Chỉ đẩy liên hệ thật: bấm gọi trên máy tính / không mở trình gọi / Zalo không nhắn tin… (convcheck.js)
      const d = decide(db, c, chk, Date.now(), c.s_device ?? null);
      delete c.s_device;
      if (d.wait) continue;
      if (d.skip) { skip.run(d.reason, c.id); continue; }
      const v = valueFor(db, c, vc);
      if (v.value === null) skip.run(v.reason, c.id);
      else pending.push({ ...c, value: v.value });
    }
    if (!pending.length) return 'Không có chuyển đổi mới';
    const res = await g.uploadClickConversions(pending);
    const failedIdx = failures(res);
    const up = db.prepare('UPDATE conversions SET uploaded_to_ads = ?, upload_error = ?, sent_value = ? WHERE id = ?');
    pending.forEach((c, i) => up.run(failedIdx.has(i) ? -1 : 1, failedIdx.get(i) || null, failedIdx.has(i) ? null : c.value, c.id));
    return `Đẩy ${pending.length - failedIdx.size}/${pending.length} chuyển đổi`;
  });

  // F2.2 Lead đổi trạng thái sau khi đã gửi (tốt hơn, chốt đơn, không mua) → điều chỉnh giá trị trên Google Ads
  await step(db, 'value_restate', enabled.offlineConversions && enabled.ads, async () => {
    const st = { get: (k) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value ?? null };
    const items = restateQueue(db, readValues(st), { wonAction: !!config.ads.wonConversionAction, margin: marginOf(st) });
    if (!items.length) return 'Không có giá trị cần điều chỉnh';
    const res = await g.restateConversions(items);
    const failedIdx = failures(res, 'conversionAdjustments');
    const up = db.prepare('UPDATE conversions SET adj_value = CASE WHEN ? IS NULL THEN ? ELSE adj_value END, adj_at = ?, adj_error = ? WHERE id = ?');
    items.forEach((c, i) => { const err = failedIdx.get(i) || null; up.run(err, c.value, Date.now(), err, c.id); });
    return `Điều chỉnh giá trị ${items.length - failedIdx.size}/${items.length} chuyển đổi`;
  });

  // Đơn chốt (lead Chốt đơn) kèm doanh thu thật
  await step(db, 'won_leads', enabled.ads && !!config.ads.wonConversionAction, async () => {
    const ecl = !!config.ads.ecl;
    const pending = db.prepare(`SELECT id, gclid, value, email, phone, won_at AS created_at, created_at AS lead_at FROM leads WHERE status = 'won' AND won_uploaded = 0
      AND ((gclid IS NOT NULL AND gclid != '') ${ecl ? "OR (created_at > " + (Date.now() - 60 * 86400_000) + " AND ((email IS NOT NULL AND email != '') OR (phone IS NOT NULL AND phone != '')))" : ''})
      AND won_at < ? AND created_at > ? LIMIT 200`).all(Date.now() - 10 * 60_000, Date.now() - 85 * 86400_000);
    if (!pending.length) return 'Không có đơn chốt mới';
    const vst = { get: (k) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value ?? null };
    const vcfg = readValues(vst), mg = marginOf(vst);
    for (const p of pending) p.value = wonValue(p.value, vcfg, mg); // F2.2 doanh thu hoặc lãi gộp
    const res = await g.uploadClickConversions(pending.map(({ email, phone, ...p }) => ({ ...p, ids: ecl ? userIdentifiers({ email, phone }) : [],
      created_at: Math.max(p.created_at, p.lead_at + 60_000), currency: 'VND' })), config.ads.wonConversionAction, { kind: 'won' });
    const failedIdx = failures(res);
    const up = db.prepare('UPDATE leads SET won_uploaded = ?, won_upload_error = ? WHERE id = ?');
    pending.forEach((c, i) => up.run(failedIdx.has(i) ? -1 : 1, failedIdx.get(i) || null, c.id));
    return `Đẩy ${pending.length - failedIdx.size}/${pending.length} đơn chốt`;
  });
}

// Chuyển đổi đã gửi cần điều chỉnh giá trị: còn trong 55 ngày (Google nhận điều chỉnh tới 90 ngày), có gclid, chưa rút lại,
// giá trị nên có khác giá trị Google đang giữ. Lỗi lần trước thì thử lại sau 1 ngày.
export function restateQueue(db, cfg, { wonAction = false, margin = 40, now = Date.now(), limit = 200 } = {}) {
  if (cfg.mode !== 'quality' || !cfg.restate) return [];
  const rows = db.prepare(`SELECT id, name, value, gclid, created_at, sent_value, adj_value, handled FROM conversions
    WHERE uploaded_to_ads = 1 AND sent_value > 0 AND gclid IS NOT NULL AND gclid != '' AND COALESCE(retract, 0) = 0 AND created_at > ?
      AND (adj_error IS NULL OR adj_at < ?) ORDER BY created_at LIMIT 2000`).all(now - 55 * 86400_000, now - 86400_000);
  const out = [];
  for (const c of rows) {
    const want = wantValue(db, c, cfg, { wonAction, margin });
    if (want == null || !(want > 0)) continue;
    if (Math.round(want) === Math.round(c.adj_value ?? c.sent_value)) continue;
    out.push({ id: c.id, gclid: c.gclid, created_at: c.created_at, value: Math.round(want) });
    if (out.length >= limit) break;
  }
  return out;
}

// Lỗi từng dòng (partial failure). Google trả tên trường theo proto (snake_case: conversion_adjustments), nơi gọi có thể viết
// camelCase (conversionAdjustments) → so sau khi đưa cả 2 về snake_case, không thì lỗi bị bỏ sót và dòng lỗi bị ghi là thành công.
const snake = (s) => String(s || '').replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
export function failures(res, field = 'conversions') {
  const failedIdx = new Map(), want = snake(field);
  for (const d of res.partialFailureError?.details || []) {
    for (const e of d.errors || []) {
      const idx = e.location?.fieldPathElements?.find((f) => snake(f.fieldName) === want)?.index;
      if (idx !== undefined) failedIdx.set(idx, e.message);
    }
  }
  return failedIdx;
}

// Luôn chạy vòng lặp; mỗi lượt tự kiểm tra đã kết nối chưa (cài đặt có thể đổi trên trang quản trị)
// Lệch giờ cố định theo dự án / tài khoản (0–10 phút, SYNC_STAGGER_MS) để 10+ dự án không cùng gọi Google một lúc khi khởi động / mỗi giờ
export function syncStagger(key, max = Number(process.env.SYNC_STAGGER_MS ?? 600_000)) {
  if (!(max > 0)) return 0;
  return parseInt(createHash('sha256').update(String(key || '')).digest('hex').slice(0, 8), 16) % max;
}
export function startSyncLoop(db) {
  const tick = () => { if (enabled.oauth) runSync(db).catch((e) => console.error('[sync]', e)); };
  const off = syncStagger(`${config.ads.customerId || ''}|${db.path || ''}`);
  let b = null;
  const a = setTimeout(() => { tick(); b = setInterval(tick, config.syncIntervalMinutes * 60_000); b.unref(); }, 5000 + off);
  a.unref();
  // Hàng chờ chuyển đổi P0: vòng riêng (mặc định 15 phút, CONV_PUSH_MINUTES=0 để tắt) — chuyển đổi mới không phải chờ lượt đồng bộ giờ
  const every = Number(process.env.CONV_PUSH_MINUTES ?? 15);
  const c = every > 0 ? setInterval(() => { if (enabled.oauth) runConversionPush(db).catch((e) => console.error('[sync] conv', e)); }, every * 60_000) : null;
  c?.unref();
  return [{ stop() { clearTimeout(a); if (b) clearInterval(b); if (c) clearInterval(c); } }];
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const db = openDb();
  // Dùng CHUNG sổ cái hạn mức với máy chủ (cùng file ads-quota.db) — không có sổ cái thì không gọi Google Ads
  const gov = (await import('./adsquota.js')).openGovernor({ rootDbPath: db.path });
  g.setAdsGovernor(gov);
  (await import('./settings.js')).makeSettings(db);
  if (!enabled.oauth) console.log('Chưa cấu hình GOOGLE_CLIENT_ID / SECRET / REFRESH_TOKEN trong .env');
  try { await runSync(db); } finally { gov.close(); db.close(); }
}
