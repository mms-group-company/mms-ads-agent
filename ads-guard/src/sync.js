// Đồng bộ dữ liệu từ Google Ads / GA4 / Search Console + đẩy chuyển đổi offline.
import { pathToFileURL } from 'node:url';
import { config, enabled } from './config.js';
import { openDb } from './db.js';
import * as g from './google.js';

const ymd = (d) => d.toISOString().slice(0, 10);
const daysAgo = (n) => ymd(new Date(Date.now() + 7 * 3600_000 - n * 86400_000));

function log(db, source, ok, message) {
  db.prepare('INSERT INTO sync_log (source, ok, message, at) VALUES (?,?,?,?)').run(source, ok ? 1 : 0, String(message).slice(0, 1000), Date.now());
  console.log(`[sync] ${source}: ${ok ? 'OK' : 'LỖI'} — ${message}`);
}

async function step(db, source, isOn, fn) {
  if (!isOn) return;
  try { log(db, source, true, await fn()); } catch (e) { log(db, source, false, e.message); }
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

let running = null;
// Không chạy chồng 2 lượt đồng bộ cùng lúc
export function runSync(db) {
  if (!running) running = doSync(db).finally(() => { running = null; });
  return running;
}

async function doSync(db) {
  const from = daysAgo(30), to = daysAgo(0);

  await step(db, 'google_ads', enabled.ads, async () => {
    const rows = await g.fetchAdsDaily(from, to);
    const st = db.prepare(`INSERT OR REPLACE INTO ads_daily VALUES (:date,:campaign_id,:campaign_name,:channel,:status,:impressions,:clicks,:cost,:conversions,:conv_value,:invalid_clicks,:budget)`);
    for (const r of rows) st.run(r);
    return `${rows.length} dòng campaign/ngày`;
  });

  await step(db, 'search_terms', enabled.ads, async () => {
    const rows = await g.fetchSearchTerms();
    saveSearchTerms(db, rows);
    return `${rows.length} cụm từ tìm kiếm`;
  });

  await step(db, 'ga4', enabled.ga4, async () => {
    const rows = await g.fetchGa4Daily(from, to);
    const st = db.prepare(`INSERT OR REPLACE INTO ga4_daily VALUES (:date,:channel,:sessions,:users,:engaged_sessions,:conversions,:revenue)`);
    for (const r of rows) st.run(r);
    return `${rows.length} dòng`;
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
    return `${days.length} ngày, ${qs.length} từ khóa`;
  });

  await step(db, 'offline_conversions', enabled.offlineConversions, async () => {
    const pending = db.prepare(`SELECT * FROM conversions WHERE gclid IS NOT NULL AND gclid != '' AND uploaded_to_ads = 0 AND suspicious = 0 AND created_at < ? LIMIT 200`)
      .all(Date.now() - 10 * 60_000); // chờ 10 phút để chắc gclid đã ghi nhận
    if (!pending.length) return 'Không có chuyển đổi mới';
    const res = await g.uploadClickConversions(pending);
    const failedIdx = new Map();
    for (const d of res.partialFailureError?.details || []) {
      for (const e of d.errors || []) {
        const idx = e.location?.fieldPathElements?.find((f) => f.fieldName === 'conversions')?.index;
        if (idx !== undefined) failedIdx.set(idx, e.message);
      }
    }
    const up = db.prepare('UPDATE conversions SET uploaded_to_ads = ?, upload_error = ? WHERE id = ?');
    pending.forEach((c, i) => up.run(failedIdx.has(i) ? -1 : 1, failedIdx.get(i) || null, c.id));
    return `Đẩy ${pending.length - failedIdx.size}/${pending.length} chuyển đổi`;
  });
}

// Luôn chạy vòng lặp; mỗi lượt tự kiểm tra đã kết nối chưa (cài đặt có thể đổi trên trang quản trị)
export function startSyncLoop(db) {
  const tick = () => { if (enabled.oauth) runSync(db).catch((e) => console.error('[sync]', e)); };
  setTimeout(tick, 5000).unref();
  setInterval(tick, config.syncIntervalMinutes * 60_000).unref();
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const db = openDb();
  (await import('./settings.js')).makeSettings(db);
  if (!enabled.oauth) console.log('Chưa cấu hình GOOGLE_CLIENT_ID / SECRET / REFRESH_TOKEN trong .env');
  await runSync(db);
}
