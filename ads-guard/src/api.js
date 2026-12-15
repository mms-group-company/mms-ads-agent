// Truy vấn tổng hợp cho dashboard.
import { CLICK_KEY, FLAG_JOIN } from './fraud.js';
import { clickMoney } from './wasted.js';
import { config, enabled } from './config.js';
import { wastedTerms } from './terms.js';
import { toRange, vnDate } from './range.js';

const VN = "'+7 hours'";
const dayExpr = (col) => `date(${col}/1000, 'unixepoch', ${VN})`;

export function summary(db, days = 30) {
  const R = toRange(days);
  const { since, until } = R, fromDate = R.from, toDate = R.to;

  // ---- Google Ads ----
  const adsDaily = db.prepare(`SELECT date, SUM(cost) cost, SUM(clicks) clicks, SUM(impressions) impressions,
      SUM(conversions) conversions, SUM(conv_value) conv_value, SUM(invalid_clicks) invalid_clicks
    FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY date ORDER BY date`).all(fromDate, toDate);
  // Mốc thay đổi Google Ads (ngân sách, bật/tắt, giá thầu…) theo ngày — vẽ lên biểu đồ chi phí để thấy "vì sao số đổi"
  const adsChanges = (() => { try {
    const rows = db.prepare(`SELECT c.date, c.kind, c.text, c.client, COALESCE((SELECT campaign_name FROM ads_daily d WHERE d.campaign_id = c.campaign_id LIMIT 1), '') camp
      FROM ads_changes c WHERE c.date BETWEEN ? AND ? AND c.kind IN ('budget','status','bidding','bid','create','negative','keyword') ORDER BY c.at`).all(fromDate, toDate);
    const by = {};
    for (const r of rows) (by[r.date] = by[r.date] || []).push(`${r.camp ? r.camp + ': ' : ''}${r.text}`);
    return Object.entries(by).map(([date, list]) => ({ date, n: list.length, items: list.slice(0, 5) }));
  } catch { return []; } })();
  // Xem 1–2 ngày: chi phí theo giờ do Google báo (ads_seg_daily, dim = hour) — trống nếu chưa đồng bộ phân khúc giờ
  const adsHourly = R.days <= 2 ? (() => { try {
    const rows = db.prepare(`SELECT CAST(key AS INTEGER) h, SUM(cost) cost, SUM(clicks) clicks FROM ads_seg_daily WHERE dim = 'hour' AND date BETWEEN ? AND ? GROUP BY 1`).all(fromDate, toDate);
    return rows.length ? Array.from({ length: 24 }, (_, h) => { const r = rows.find((x) => x.h === h); return { h, cost: r?.cost || 0, clicks: r?.clicks || 0 }; }) : [];
  } catch { return []; } })() : [];
  const campaigns = db.prepare(`SELECT campaign_id, campaign_name, channel, MAX(status) status, MAX(budget) budget,
      SUM(cost) cost, SUM(clicks) clicks, SUM(impressions) impressions, SUM(conversions) conversions,
      SUM(conv_value) conv_value, SUM(invalid_clicks) invalid_clicks
    FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY campaign_id ORDER BY cost DESC`).all(fromDate, toDate);

  // ---- GA4 ----
  const ga4Channels = db.prepare(`SELECT channel, SUM(sessions) sessions, SUM(users) users, SUM(engaged_sessions) engaged,
      SUM(conversions) conversions, SUM(revenue) revenue FROM ga4_daily WHERE date BETWEEN ? AND ? GROUP BY channel ORDER BY sessions DESC`).all(fromDate, toDate);
  const ga4Daily = db.prepare(`SELECT date, SUM(sessions) sessions, SUM(conversions) conversions FROM ga4_daily WHERE date BETWEEN ? AND ? GROUP BY date ORDER BY date`).all(fromDate, toDate);

  // ---- Search Console ----
  const gscDaily = db.prepare(`SELECT * FROM gsc_daily WHERE date BETWEEN ? AND ? ORDER BY date`).all(fromDate, toDate);
  const gscQueries = db.prepare(`SELECT * FROM gsc_queries ORDER BY clicks DESC LIMIT 25`).all();

  // ---- Website (tracker riêng) ----
  const siteDaily = db.prepare(`SELECT ${dayExpr('started_at')} date, COUNT(*) sessions,
      COUNT(DISTINCT ${CLICK_KEY()}) ad_sessions,
      COUNT(DISTINCT CASE WHEN s.fraud_score >= ? OR f.ip IS NOT NULL THEN ${CLICK_KEY()} END) suspicious_ad_sessions
    FROM sessions s ${FLAG_JOIN()}
    WHERE started_at BETWEEN ? AND ? GROUP BY 1 ORDER BY 1`).all(config.fraudThreshold, since, until);
  const convByName = db.prepare(`SELECT name, COUNT(*) n, SUM(value) value,
      SUM(CASE WHEN gclid IS NOT NULL AND gclid != '' THEN 1 ELSE 0 END) from_ads,
      SUM(suspicious) suspicious, SUM(CASE WHEN uploaded_to_ads = 1 THEN 1 ELSE 0 END) uploaded
    FROM conversions WHERE created_at BETWEEN ? AND ? GROUP BY name ORDER BY n DESC`).all(since, until);
  const convDaily = db.prepare(`SELECT ${dayExpr('created_at')} date, COUNT(*) n FROM conversions WHERE created_at BETWEEN ? AND ? AND suspicious = 0 GROUP BY 1 ORDER BY 1`).all(since, until);
  const recentConversions = db.prepare(`SELECT id, name, value, ip, gclid, utm_source, utm_campaign, page_url, created_at, suspicious, uploaded_to_ads, upload_error
    FROM conversions ORDER BY created_at DESC LIMIT 50`).all();

  // ---- Click ảo ----
  const flags = db.prepare(`SELECT * FROM ip_flags ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, score DESC, last_seen DESC LIMIT 300`).all()
    .map((f) => ({ ...f, reasons: JSON.parse(f.reasons || '[]') }));
  const totals = (arr, k) => arr.reduce((a, r) => a + (r[k] || 0), 0);
  const adCost = totals(adsDaily, 'cost'), adClicks = totals(adsDaily, 'clicks');
  const avgCpc = adClicks ? adCost / adClicks : 0;
  const suspiciousAd = totals(siteDaily, 'suspicious_ad_sessions');
  // Tiền mất: giá click theo chiến dịch-ngày, trừ phần Google đã tự loại (wasted.js)
  const badClicks = db.prepare(`SELECT MIN(s.gclid) gclid, MIN(s.started_at) t FROM sessions s ${FLAG_JOIN()}
    WHERE s.started_at BETWEEN ? AND ? AND (s.gclid IS NOT NULL OR s.gbraid IS NOT NULL OR s.wbraid IS NOT NULL)
      AND (s.fraud_score >= ? OR f.ip IS NOT NULL) GROUP BY ${CLICK_KEY()}`).all(since, until, config.fraudThreshold);
  const money = clickMoney(db, badClicks, { from: fromDate, to: toDate });
  const trackedAd = totals(siteDaily, 'ad_sessions');

  // Click quảng cáo theo giờ trong ngày & theo thiết bị (hợp lệ vs nghi ảo)
  const badExpr = `(s.fraud_score >= ${Number(config.fraudThreshold)} OR f.ip IS NOT NULL)`;
  const adWhere = `s.started_at BETWEEN ? AND ? AND (s.gclid IS NOT NULL OR s.gbraid IS NOT NULL OR s.wbraid IS NOT NULL)`;
  const join = `FROM sessions s ${FLAG_JOIN()}`;
  const byHourRows = db.prepare(`SELECT CAST(strftime('%H', s.started_at/1000, 'unixepoch', '+7 hours') AS INTEGER) h, COUNT(DISTINCT ${CLICK_KEY()}) n,
      COUNT(DISTINCT CASE WHEN ${badExpr} THEN ${CLICK_KEY()} END) bad ${join} WHERE ${adWhere} GROUP BY h`).all(since, until);
  const byHour = Array.from({ length: 24 }, (_, h) => { const r = byHourRows.find((x) => x.h === h); return { h, n: r?.n || 0, bad: r?.bad || 0 }; });
  const byDevice = db.prepare(`SELECT COALESCE(s.device, 'không rõ') device, COUNT(DISTINCT ${CLICK_KEY()}) n, COUNT(DISTINCT CASE WHEN ${badExpr} THEN ${CLICK_KEY()} END) bad,
      AVG(s.duration_ms) avg_ms ${join} WHERE ${adWhere} GROUP BY 1 ORDER BY n DESC`).all(since, until);
  // Thời gian ở lại: dùng TRUNG VỊ — vài tab để quên hàng giờ làm số trung bình vô nghĩa (ví dụ "28 phút")
  {
    const durs = new Map();
    for (const r of db.prepare(`SELECT COALESCE(s.device, 'không rõ') device, s.duration_ms d FROM sessions s WHERE ${adWhere} AND s.duration_ms IS NOT NULL LIMIT 50000`).all(since, until)) {
      if (!durs.has(r.device)) durs.set(r.device, []); durs.get(r.device).push(r.d);
    }
    for (const d of byDevice) { const a = (durs.get(d.device) || []).sort((x, y) => x - y); d.median_ms = a.length ? (a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2) : null; }
  }

  const sync = db.prepare(`SELECT source, ok, message, MAX(at) at FROM sync_log GROUP BY source`).all();

  return {
    days: R.days, range: { from: R.from, to: R.to, days: R.days }, threshold: config.fraudThreshold,
    enabled: { ads: enabled.ads, ga4: enabled.ga4, gsc: enabled.gsc, offlineConversions: enabled.offlineConversions, wonLeads: enabled.ads && !!config.ads.wonConversionAction,
      adsScript: !!db.prepare("SELECT 1 FROM sync_log WHERE source = 'google_ads_script' LIMIT 1").get() },
    kpi: {
      cost: adCost, clicks: adClicks, impressions: totals(adsDaily, 'impressions'),
      adsConversions: totals(adsDaily, 'conversions'), convValue: totals(adsDaily, 'conv_value'),
      invalidClicks: totals(adsDaily, 'invalid_clicks'), avgCpc,
      siteConversions: totals(convByName, 'n') - totals(convByName, 'suspicious'),
      trackedAdSessions: trackedAd, suspiciousAdSessions: suspiciousAd,
      suspiciousRate: trackedAd ? suspiciousAd / trackedAd : 0,
      estWasted: money.extra, estWastedRaw: money.raw, suspiciousExtra: money.extraClicks, invalidValue: money.googleInvalidValue,
      pendingFlags: flags.filter((f) => f.status === 'pending').length,
      blockedIps: flags.filter((f) => f.status === 'pushed').length,
      gscClicks: totals(gscDaily, 'clicks'), gscImpressions: totals(gscDaily, 'impressions'),
      ga4Sessions: totals(ga4Channels, 'sessions'),
    },
    byHour, byDevice, wasted: wastedTerms(db, R),
    adsDaily, adsHourly, adsChanges, campaigns, alerts: anomalies(db), ga4Channels, ga4Daily, gscDaily, gscQueries,
    siteDaily, convByName, convDaily, recentConversions, flags, sync,
  };
}

// So sánh hôm qua với trung bình 7 ngày trước đó, từng campaign (tinh thần google-ads-tracker:
// chỉ cảnh báo khi lệch thật, biến động nhỏ coi là bình thường).
// Chỉ xét ngày ĐÃ TRỌN (≤ hôm qua, giờ VN): hôm nay mới chạy được vài giờ — so với TB cả ngày sẽ báo nhầm
// "Chuyển đổi giảm 100%" / "Không tiêu tiền hôm qua".
export function anomalies(db, now = Date.now()) {
  const latest = db.prepare('SELECT MAX(date) d FROM ads_daily WHERE date <= ?').get(vnDate(now - 86400_000)).d;
  if (!latest) return [];
  const alerts = [];
  const camps = db.prepare('SELECT DISTINCT campaign_id, campaign_name FROM ads_daily WHERE date = ?').all(latest);
  for (const c of camps) {
    const y = db.prepare('SELECT * FROM ads_daily WHERE campaign_id = ? AND date = ?').get(c.campaign_id, latest);
    const base = db.prepare(`SELECT AVG(cost) cost, AVG(clicks) clicks, AVG(conversions) conv, SUM(cost) tc, SUM(clicks) tk, SUM(conversions) tv, COUNT(*) n
      FROM ads_daily WHERE campaign_id = ? AND date < ? AND date >= date(?, '-7 day')`).get(c.campaign_id, latest, latest);
    // loss: tiền chênh trong ngày (₫) so với mức thường — dùng để xếp "việc mất tiền nhiều nhất"
    const push = (level, msg, loss = 0) => alerts.push({ level, campaign: c.campaign_name, campaignId: c.campaign_id, date: latest, msg, loss: Math.max(0, Math.round(loss || 0)) });
    if (y.status === 'ENABLED' && y.cost === 0 && base.cost > 0) push('critical', 'Không tiêu tiền hôm qua (kiểm tra phê duyệt / ngân sách / thanh toán)');
    if (!base.n || base.n < 3) continue;
    const cpcY = y.clicks ? y.cost / y.clicks : 0, cpcB = base.tk ? base.tc / base.tk : 0;
    const cpaY = y.conversions ? y.cost / y.conversions : null, cpaB = base.tv ? base.tc / base.tv : null;
    if (cpaY && cpaB && cpaY > cpaB * 1.5) push('critical', `CPA tăng ${pct(cpaY / cpaB - 1)} so với TB 7 ngày`, y.cost - y.conversions * cpaB);
    if (base.conv >= 2 && y.conversions < base.conv * 0.6) push('critical', `Chuyển đổi giảm ${pct(1 - y.conversions / base.conv)} — kiểm tra tracking`, (base.conv - y.conversions) * (cpaB || 0));
    if (cpcB && cpcY > cpcB * 1.4 && y.clicks >= 10) push('warning', `CPC tăng ${pct(cpcY / cpcB - 1)}`);
    if (y.budget && y.cost > y.budget * 1.3) push('warning', `Tiêu vượt ngân sách ngày ${pct(y.cost / y.budget - 1)}`);
    if (y.clicks >= 20 && y.invalid_clicks / (y.clicks + y.invalid_clicks) > 0.15) push('warning', `Google báo ${y.invalid_clicks} click không hợp lệ (${pct(y.invalid_clicks / (y.clicks + y.invalid_clicks))})`);
  }
  return alerts;
}
const pct = (x) => `${Math.round(x * 100)}%`;
