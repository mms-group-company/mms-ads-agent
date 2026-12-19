// 79. Gộp nhiều kênh quảng cáo (Google + Facebook + TikTok + Zalo/khác qua file CSV): chi phí, khách, chốt, chi phí mỗi khách chung.
// 80. Ghi nhận nhiều điểm chạm: kênh giới thiệu lần đầu / kênh chốt / kênh hỗ trợ, số ngày cân nhắc.
// 81. Chất lượng lead theo từ khóa → đề xuất tăng / giảm giá thầu.
// 86. Kiểm tra kỹ thuật đo lường nâng cao: tự gắn thẻ, Enhanced Conversions for Leads, Consent Mode v2, thẻ Google, nhập chuyển đổi.
import { config, enabled } from './config.js';
import { parseNum, splitLine } from './audit.js';
import { vnDate } from './range.js';
import { gtmTrackers } from './measurecheck.js';
import { safeFetch } from './safefetch.js';

const DAY = 86400_000, VN = 7 * 3600_000;
const LEAD_OK = "quality IN ('ok','suspect') AND status != 'junk'";
const money = (v) => `${new Intl.NumberFormat('vi-VN').format(Math.round(v || 0))} ₫`;
const pct = (v) => (v == null ? '–' : `${Math.round(v * 100)}%`);
const div = (a, b) => (b ? a / b : null);

export const CHANNEL = {
  google_ads: 'Google Ads', facebook_ads: 'Facebook / Instagram Ads', tiktok_ads: 'TikTok Ads', zalo_ads: 'Zalo Ads', coccoc_ads: 'Cốc Cốc Ads', other_ads: 'Quảng cáo khác',
  google_org: 'Google tự nhiên (SEO)', social: 'Mạng xã hội (không trả tiền)', zalo: 'Zalo', referral: 'Website khác', direct: 'Gõ trực tiếp / không rõ',
};
const PAID = new Set(['google_ads', 'facebook_ads', 'tiktok_ads', 'zalo_ads', 'coccoc_ads', 'other_ads']);
const PAID_MED = /^(cpc|ppc|paid|ads?|paidsocial|paid_social|cpm|display)$/i;

// Phân loại 1 lượt truy cập / 1 lead vào kênh
export function channelOf({ gclid, gbraid, wbraid, utm_source: src, utm_medium: med, referrer, landing_url: url } = {}) {
  if (gclid || gbraid || wbraid) return 'google_ads';
  const s = String(src || '').toLowerCase(), m = String(med || '').toLowerCase(), u = String(url || ''), r = String(referrer || '').toLowerCase();
  const paid = PAID_MED.test(m);
  if (/fbclid=/.test(u) || /^(facebook|fb|ig|instagram|meta)/.test(s)) return paid || /fbclid=/.test(u) ? 'facebook_ads' : 'social';
  if (/ttclid=/.test(u) || /^tiktok/.test(s)) return paid || /ttclid=/.test(u) ? 'tiktok_ads' : 'social';
  if (/^zalo/.test(s)) return paid ? 'zalo_ads' : 'zalo';
  if (/^(coccoc|cốc ?cốc|cococ)/.test(s)) return paid ? 'coccoc_ads' : 'google_org';
  if (/^google/.test(s) && paid) return 'google_ads';
  if (s && paid) return 'other_ads';
  if (/(^|\.)(google|bing|coccoc|yahoo|duckduckgo)\./.test(r.replace(/^https?:\/\//, ''))) return 'google_org';
  if (/facebook\.com|instagram\.com|tiktok\.com|youtube\.com|linkedin\.com|threads\.net/.test(r)) return 'social';
  if (/zalo\.me|zaloapp|zalo\.vn/.test(r)) return 'zalo';
  if (r && !/^https?:\/\/(localhost|127\.)/.test(r)) return 'referral';
  return s ? 'referral' : 'direct';
}

// Cột file CSV từ Facebook / TikTok / Zalo Ads Manager (tiếng Việt hoặc tiếng Anh)
const CSV_COLS = [
  ['date', /^(day|date|ngày|reporting starts|ngày bắt đầu báo cáo|bắt đầu báo cáo|stat time day|thời gian)$/i],
  ['campaign', /^(campaign( name)?|tên chiến dịch|chiến dịch)$/i],
  ['spend', /^(amount spent.*|cost|spend|chi phí|số tiền đã chi tiêu.*|tổng chi phí|chi tiêu)$/i],
  ['impressions', /^(impressions|lượt hiển thị|số lần hiển thị|hiển thị)$/i],
  ['clicks', /^(link clicks|clicks( \(all\))?|lượt click vào liên kết|lượt click( \(tất cả\))?|lượt nhấp|nhấp chuột|clicks \(destination\))$/i],
  ['leads', /^(leads|results|kết quả|khách hàng tiềm năng|conversions|chuyển đổi|lượt chuyển đổi|số khách hàng tiềm năng)$/i],
];
export function parseChannelCsv(text) {
  const lines = String(text).replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  const sepOf = (l) => (l.includes('\t') ? '\t' : l.split(';').length > l.split(',').length ? ';' : ',');
  const hi = lines.slice(0, 15).findIndex((l) => { const h = splitLine(l, sepOf(l)); return h.some((x) => CSV_COLS[2][1].test(x)) && h.some((x) => CSV_COLS[0][1].test(x)); });
  if (hi < 0) throw new Error('Không nhận ra file: cần có cột Ngày và Chi phí (Số tiền đã chi tiêu). Khi xuất từ Trình quản lý quảng cáo, chia nhỏ theo Ngày.');
  const sep = sepOf(lines[hi]), head = splitLine(lines[hi], sep), idx = {};
  head.forEach((h, i) => { const c = CSV_COLS.find(([k, re]) => idx[k] === undefined && re.test(h)); if (c) idx[c[0]] = i; });
  const rows = [];
  for (const l of lines.slice(hi + 1)) {
    const c = splitLine(l, sep), d = normDate(c[idx.date]);
    if (!d) continue;
    rows.push({ date: d, campaign: String(c[idx.campaign] ?? '(tất cả)').slice(0, 300) || '(tất cả)', spend: parseNum(c[idx.spend]) || 0,
      impressions: parseNum(c[idx.impressions]) || 0, clicks: parseNum(c[idx.clicks]) || 0, leads: parseNum(c[idx.leads]) || 0 });
  }
  if (!rows.length) throw new Error('File không có dòng dữ liệu theo ngày.');
  return rows;
}
function normDate(v) {
  const s = String(v || '').trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/.exec(s); if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

export function makeChannels({ db, settings, fetchImpl = (...a) => fetch(...a), webFetch = null, dashUrl = () => '' }) {
  db.exec(`CREATE TABLE IF NOT EXISTS channel_daily (date TEXT, channel TEXT, campaign TEXT, spend REAL, impressions INTEGER, clicks INTEGER, leads REAL, source TEXT, PRIMARY KEY (date, channel, campaign));
    CREATE INDEX IF NOT EXISTS idx_channel_daily ON channel_daily(date);`);

  // ---------- Kết nối & nhập số liệu ----------
  const conn = () => ({ fb: { account: settings.get('fb.adAccount') || '', hasToken: !!settings.get('fb.token') }, tiktok: { advertiser: settings.get('tiktok.advertiser') || '', hasToken: !!settings.get('tiktok.token') },
    last: Object.fromEntries(db.prepare("SELECT source, MAX(at) at, message, ok FROM sync_log WHERE source IN ('facebook','tiktok') GROUP BY source").all().map((r) => [r.source, r])) });
  function saveConn(b) {
    const v = {};
    if (b.fbAccount !== undefined) { const a = String(b.fbAccount).trim().replace(/^act_/, ''); if (a && !/^\d{5,20}$/.test(a)) throw new Error('ID tài khoản quảng cáo Facebook là dãy số (vd 1234567890)'); v['fb.adAccount'] = a || null; }
    if (b.fbToken) v['fb.token'] = String(b.fbToken).trim().slice(0, 600);
    if (b.tiktokAdvertiser !== undefined) { const a = String(b.tiktokAdvertiser).trim(); if (a && !/^\d{5,25}$/.test(a)) throw new Error('Advertiser ID của TikTok là dãy số'); v['tiktok.advertiser'] = a || null; }
    if (b.tiktokToken) v['tiktok.token'] = String(b.tiktokToken).trim().slice(0, 600);
    if (b.disconnect === 'fb') { v['fb.token'] = null; v['fb.adAccount'] = null; }
    if (b.disconnect === 'tiktok') { v['tiktok.token'] = null; v['tiktok.advertiser'] = null; }
    settings.set(v);
    return conn();
  }
  function save(channel, rows, source) {
    const st = db.prepare('INSERT OR REPLACE INTO channel_daily VALUES (?,?,?,?,?,?,?,?)');
    const dates = new Set(rows.map((r) => r.date));
    db.exec('BEGIN');
    try {
      // thay toàn bộ số liệu của kênh trong những ngày có trong file / lần đồng bộ (để không cộng trùng)
      for (const d of dates) db.prepare('DELETE FROM channel_daily WHERE channel = ? AND date = ?').run(channel, d);
      const agg = new Map();
      for (const r of rows) { const k = `${r.date}|${r.campaign}`, x = agg.get(k) || { ...r, spend: 0, impressions: 0, clicks: 0, leads: 0 }; x.spend += r.spend; x.impressions += r.impressions; x.clicks += r.clicks; x.leads += r.leads; agg.set(k, x); }
      for (const r of agg.values()) st.run(r.date, channel, r.campaign, r.spend, r.impressions, r.clicks, r.leads, source);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return { rows: rows.length, days: dates.size, from: [...dates].sort()[0], to: [...dates].sort().pop(), spend: rows.reduce((s, r) => s + r.spend, 0) };
  }
  function importCsv(channel, text) {
    if (!['facebook_ads', 'tiktok_ads', 'zalo_ads', 'coccoc_ads', 'other_ads'].includes(channel)) throw new Error('Chọn kênh');
    return save(channel, parseChannelCsv(text), 'csv');
  }
  const log = (source, ok, message) => db.prepare('INSERT INTO sync_log (source, ok, message, at) VALUES (?,?,?,?)').run(source, ok ? 1 : 0, String(message).slice(0, 300), Date.now());
  const FB_LEAD = new Set(['lead', 'onsite_conversion.lead_grouped', 'offsite_conversion.fb_pixel_lead', 'onsite_conversion.messaging_conversation_started_7d', 'leadgen_grouped']);
  async function syncFacebook(from, to) {
    const acc = settings.get('fb.adAccount'), token = settings.get('fb.token');
    if (!acc || !token) return null;
    const rows = [];
    let next = `https://graph.facebook.com/v21.0/act_${acc}/insights?level=campaign&time_increment=1&limit=500&fields=campaign_name,spend,impressions,inline_link_clicks,actions`
      + `&time_range=${encodeURIComponent(JSON.stringify({ since: from, until: to }))}`;
    for (let i = 0; next && i < 40; i++) {
      const r = await fetchImpl(next, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(60_000) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { const msg = j.error?.code === 190 ? 'Mã truy cập Facebook hết hạn hoặc bị thu hồi — tạo mã mới (System User) và dán lại' : `Facebook lỗi ${r.status}: ${j.error?.message || ''}`; log('facebook', false, msg); throw new Error(msg); }
      for (const x of j.data || []) rows.push({ date: x.date_start, campaign: x.campaign_name || '(không tên)', spend: Number(x.spend) || 0, impressions: Number(x.impressions) || 0, clicks: Number(x.inline_link_clicks) || 0,
        leads: (x.actions || []).filter((a) => FB_LEAD.has(a.action_type)).reduce((s, a) => s + Number(a.value || 0), 0) });
      next = j.paging?.next || null;
    }
    const out = save('facebook_ads', rows, 'api'); log('facebook', true, `${out.rows} dòng`); return out;
  }
  async function syncTiktok(from, to) {
    const adv = settings.get('tiktok.advertiser'), token = settings.get('tiktok.token');
    if (!adv || !token) return null;
    const rows = [];
    for (let page = 1; page <= 20; page++) {
      const q = new URLSearchParams({ advertiser_id: adv, report_type: 'BASIC', data_level: 'AUCTION_CAMPAIGN', dimensions: JSON.stringify(['campaign_id', 'stat_time_day']),
        metrics: JSON.stringify(['campaign_name', 'spend', 'impressions', 'clicks', 'conversion']), start_date: from, end_date: to, page: String(page), page_size: '1000' });
      const r = await fetchImpl(`https://business-api.tiktok.com/open_api/v1.3/report/integrated/get/?${q}`, { headers: { 'Access-Token': token }, signal: AbortSignal.timeout(60_000) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.code !== 0) { const msg = `TikTok lỗi: ${j.message || r.status}`; log('tiktok', false, msg); throw new Error(msg); }
      for (const x of j.data?.list || []) rows.push({ date: String(x.dimensions?.stat_time_day || '').slice(0, 10), campaign: x.metrics?.campaign_name || '(không tên)', spend: Number(x.metrics?.spend) || 0,
        impressions: Number(x.metrics?.impressions) || 0, clicks: Number(x.metrics?.clicks) || 0, leads: Number(x.metrics?.conversion) || 0 });
      if (page >= (j.data?.page_info?.total_page || 1)) break;
    }
    const out = save('tiktok_ads', rows.filter((r) => r.date), 'api'); log('tiktok', true, `${out.rows} dòng`); return out;
  }
  async function sync(days = 35, now = Date.now()) {
    const from = vnDate(now - days * DAY), to = vnDate(now);
    const out = {};
    for (const [k, f] of [['facebook', syncFacebook], ['tiktok', syncTiktok]]) { try { out[k] = await f(from, to); } catch (e) { out[k] = { error: e.message }; } }
    return out;
  }

  // ---------- 79. Tổng quan đa kênh ----------
  function leadRows(R) {
    return db.prepare(`SELECT l.id, l.created_at, l.status, l.quality, l.value, l.won_at, l.gclid, COALESCE(l.utm_source, s.utm_source) utm_source, s.utm_medium, COALESCE(s.referrer, l.referrer) referrer,
        s.landing_url, s.gbraid, s.wbraid, l.visitor_id, l.session_id
      FROM leads l LEFT JOIN sessions s ON s.id = l.session_id WHERE l.created_at BETWEEN ? AND ? AND l.${LEAD_OK}`).all(R.since, R.until);
  }
  function overview(R) {
    const m = new Map(), row = (k) => { if (!m.has(k)) m.set(k, { key: k, label: CHANNEL[k] || k, paid: PAID.has(k), spend: 0, impressions: 0, clicks: 0, platformLeads: 0, leads: 0, won: 0, revenue: 0 }); return m.get(k); };
    const g = db.prepare('SELECT COALESCE(SUM(cost),0) c, COALESCE(SUM(impressions),0) i, COALESCE(SUM(clicks),0) k, COALESCE(SUM(conversions),0) v FROM ads_daily WHERE date BETWEEN ? AND ?').get(R.from, R.to);
    if (g.c) Object.assign(row('google_ads'), { spend: g.c, impressions: g.i, clicks: g.k, platformLeads: g.v });
    for (const r of db.prepare('SELECT channel, SUM(spend) s, SUM(impressions) i, SUM(clicks) k, SUM(leads) v FROM channel_daily WHERE date BETWEEN ? AND ? GROUP BY channel').all(R.from, R.to))
      Object.assign(row(r.channel), { spend: r.s, impressions: r.i, clicks: r.k, platformLeads: r.v });
    for (const l of leadRows(R)) { const x = row(channelOf(l)); x.leads++; if (l.status === 'won') { x.won++; x.revenue += l.value || 0; } }
    const items = [...m.values()].map((x) => ({ ...x, cpl: x.leads ? x.spend / x.leads : null, cpc: div(x.spend, x.clicks), close: div(x.won, x.leads), costPerWon: x.won ? x.spend / x.won : null,
      roas: x.spend && x.revenue ? x.revenue / x.spend : null, gap: x.paid && x.key !== 'google_ads' && x.platformLeads >= 5 ? div(x.leads, x.platformLeads) : null }))
      .sort((a, b) => b.spend - a.spend || b.leads - a.leads);
    const paid = items.filter((x) => x.paid), tot = (a, k) => a.reduce((s, x) => s + x[k], 0);
    const blended = { spend: tot(paid, 'spend'), leads: tot(items, 'leads'), paidLeads: tot(paid, 'leads'), won: tot(items, 'won'), revenue: tot(items, 'revenue') };
    blended.cpl = div(blended.spend, blended.leads); blended.paidCpl = div(blended.spend, blended.paidLeads); blended.roas = div(blended.revenue, blended.spend);
    const notes = [];
    for (const x of paid) {
      if (x.gap != null && x.gap < 0.5) notes.push({ level: 'warn', text: `${x.label} báo ${Math.round(x.platformLeads)} kết quả nhưng website chỉ ghi nhận ${x.leads} khách — kiểm tra link quảng cáo có gắn utm_source=${x.key.split('_')[0]} không, hoặc nhiều "kết quả" là tin nhắn chưa thành khách.` });
      if (x.leads >= 10 && x.close != null && blended.won >= 5) { const avg = div(blended.won, blended.leads); if (avg && x.close < avg * 0.5) notes.push({ level: 'bad', text: `Khách từ ${x.label} chốt được ${pct(x.close)}, chưa bằng nửa trung bình (${pct(avg)}) → chi phí mỗi khách rẻ nhưng chất lượng thấp.` }); }
    }
    const best = paid.filter((x) => x.won >= 3 && x.costPerWon).sort((a, b) => a.costPerWon - b.costPerWon);
    if (best.length >= 2) notes.push({ level: 'ok', text: `Tính đến đơn chốt: ${best[0].label} rẻ nhất (${money(best[0].costPerWon)}/đơn), ${best[best.length - 1].label} đắt nhất (${money(best[best.length - 1].costPerWon)}/đơn).` });
    if (!db.prepare('SELECT 1 FROM channel_daily LIMIT 1').get()) notes.push({ level: 'info', text: 'Chưa có chi phí Facebook / TikTok / Zalo: kết nối API hoặc tải file CSV xuất từ Trình quản lý quảng cáo (chia theo Ngày) ở bên dưới.' });
    const daily = db.prepare(`SELECT date, SUM(c) cost FROM (SELECT date, cost c FROM ads_daily WHERE date BETWEEN ? AND ? UNION ALL SELECT date, spend c FROM channel_daily WHERE date BETWEEN ? AND ?) GROUP BY date ORDER BY date`).all(R.from, R.to, R.from, R.to);
    return { items, blended, notes, daily, connections: conn() };
  }

  // ---------- 80. Ghi nhận nhiều điểm chạm ----------
  function attribution(R) {
    const leads = leadRows(R).filter((l) => l.visitor_id);
    const sessQ = db.prepare('SELECT gclid, gbraid, wbraid, utm_source, utm_medium, referrer, landing_url, started_at FROM sessions WHERE visitor_id = ? AND started_at BETWEEN ? AND ? ORDER BY started_at');
    const by = new Map(), row = (k) => { if (!by.has(k)) by.set(k, { key: k, label: CHANNEL[k] || k, first: 0, last: 0, assist: 0, linear: 0, wonFirst: 0, wonLast: 0 }); return by.get(k); };
    const lag = { '0': 0, '1-3': 0, '4-7': 0, '8-30': 0, '>30': 0 }, touchesHist = { 1: 0, 2: 0, 3: 0, '4+': 0 };
    const paths = new Map();
    let n = 0, multi = 0, touchSum = 0;
    for (const l of leads) {
      const ss = sessQ.all(l.visitor_id, l.created_at - 90 * DAY, l.created_at + 60_000);
      if (!ss.length) continue;
      const seq = ss.map(channelOf).filter((c, i, a) => c !== a[i - 1] || i === 0);
      n++; touchSum += ss.length; if (new Set(seq).size > 1) multi++;
      const first = seq[0], last = seq[seq.length - 1];
      row(first).first++; row(last).last++; if (l.status === 'won') { row(first).wonFirst++; row(last).wonLast++; }
      for (const c of new Set(seq)) { if (c !== last) row(c).assist++; row(c).linear += 1 / new Set(seq).size; }
      const days = (l.created_at - ss[0].started_at) / DAY;
      lag[days < 1 ? '0' : days <= 3 ? '1-3' : days <= 7 ? '4-7' : days <= 30 ? '8-30' : '>30']++;
      touchesHist[ss.length >= 4 ? '4+' : ss.length]++;
      if (seq.length > 1) { const k = seq.slice(0, 4).map((c) => CHANNEL[c] || c).join(' → '); paths.set(k, (paths.get(k) || 0) + 1); }
    }
    const items = [...by.values()].map((x) => ({ ...x, linear: Math.round(x.linear * 10) / 10, role: x.first > x.last * 1.3 ? 'Giới thiệu (khách biết đến lần đầu)' : x.last > x.first * 1.3 ? 'Chốt (khách quay lại để liên hệ)' : 'Cả hai' }))
      .sort((a, b) => b.first + b.last - a.first - a.last);
    const notes = [];
    for (const x of items) if (x.first >= 5 && x.last <= x.first * 0.5) notes.push({ level: 'info', text: `${x.label} giới thiệu ${x.first} khách lần đầu nhưng chỉ ${x.last} khách liên hệ ngay từ kênh này — nếu chỉ nhìn "click cuối" sẽ đánh giá thấp kênh này và dễ cắt nhầm.` });
    if (n && lag['8-30'] + lag['>30'] >= n * 0.3) notes.push({ level: 'info', text: `${pct((lag['8-30'] + lag['>30']) / n)} khách cân nhắc trên 1 tuần → nên đặt thời gian tính chuyển đổi 30–90 ngày và chạy remarketing.` });
    return { leads: n, tracked: leads.length, multi, multiRate: div(multi, n), avgTouches: div(touchSum, n), lag, touches: touchesHist, items, paths: [...paths.entries()].map(([path, c]) => ({ path, n: c })).sort((a, b) => b.n - a.n).slice(0, 10), notes };
  }

  // ---------- 81. Chất lượng lead theo từ khóa → giá thầu ----------
  function leadQuality(R, { margin = 40 } = {}) {
    const all = db.prepare(`SELECT l.status, l.quality, l.value, COALESCE(m.keyword, l.utm_term, '') kw, COALESCE(m.campaign_name, l.utm_campaign, '') camp
      FROM leads l LEFT JOIN gclid_map m ON m.gclid = l.gclid WHERE l.created_at BETWEEN ? AND ? AND ((l.gclid IS NOT NULL AND l.gclid != '') OR l.utm_term IS NOT NULL)`).all(R.since, R.until);
    // Chi phí ước tính của từ khóa = chi phí chiến dịch × phần click (GCLID) của từ khóa trong chiến dịch
    const campCost = new Map(db.prepare('SELECT campaign_name n, SUM(cost) c FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY 1').all(R.from, R.to).map((r) => [r.n, r.c]));
    const clicks = db.prepare('SELECT campaign_name c, keyword k, COUNT(*) n FROM gclid_map WHERE date BETWEEN ? AND ? GROUP BY 1, 2').all(R.from, R.to);
    const campClicks = new Map(); for (const r of clicks) campClicks.set(r.c, (campClicks.get(r.c) || 0) + r.n);
    const kwCost = new Map(); for (const r of clicks) if (r.k) kwCost.set(`${r.c}|${r.k}`, (kwCost.get(`${r.c}|${r.k}`) || 0) + (campCost.get(r.c) || 0) * r.n / (campClicks.get(r.c) || 1));
    const kwClicks = new Map(clicks.map((r) => [`${r.c}|${r.k}`, r.n]));
    const by = new Map();
    for (const l of all) {
      if (!l.kw) continue;
      const k = `${l.camp}|${l.kw}`, x = by.get(k) || { keyword: l.kw, campaign: l.camp, leads: 0, junk: 0, won: 0, revenue: 0 };
      const ok = ['ok', 'suspect'].includes(l.quality) && l.status !== 'junk';
      if (ok) x.leads++; else x.junk++;
      if (l.status === 'won') { x.won++; x.revenue += l.value || 0; }
      by.set(k, x);
    }
    const tot = [...by.values()].reduce((a, x) => ({ leads: a.leads + x.leads, won: a.won + x.won, revenue: a.revenue + x.revenue, junk: a.junk + x.junk }), { leads: 0, won: 0, revenue: 0, junk: 0 });
    const avgClose = div(tot.won, tot.leads), avgVpl = div(tot.revenue, tot.leads), m = margin / 100;
    const items = [...by.values()].map((x) => {
      const cost = kwCost.get(`${x.campaign}|${x.keyword}`) ?? null, cpl = cost != null && x.leads ? cost / x.leads : null;
      const close = div(x.won, x.leads), vpl = x.leads ? x.revenue / x.leads : null, junkRate = div(x.junk, x.leads + x.junk);
      const maxCpl = (vpl ?? avgVpl) != null ? (vpl ?? avgVpl) * m : null;
      let action = 'keep', advice = 'Giữ nguyên';
      if (x.leads + x.junk >= 4 && junkRate >= 0.5) { action = 'fix'; advice = `${pct(junkRate)} lead rác/không hợp lệ → đổi sang đối sánh cụm từ/chính xác, thêm phủ định cho cụm từ tìm kiếm rác`; }
      else if (x.leads >= 5 && avgClose && close != null && close < avgClose * 0.4 && x.won <= 1) { action = 'down'; advice = `Nhiều khách nhưng chốt rất ít (${pct(close)} so với trung bình ${pct(avgClose)}) → giảm giá thầu 20–30%`; }
      else if (x.leads >= 5 && cpl && maxCpl && cpl > maxCpl * 1.2) { action = 'down'; advice = `Chi phí mỗi khách ${money(cpl)} vượt mức có lãi ${money(maxCpl)} → giảm giá thầu 15–25%`; }
      else if (x.won >= 2 && avgClose && close >= avgClose * 1.5 && (!cpl || !maxCpl || cpl < maxCpl)) { action = 'up'; advice = `Chốt tốt (${pct(close)}, gấp ${(close / avgClose).toFixed(1)} lần trung bình) → tăng giá thầu 15–20% để có thêm khách`; }
      return { ...x, clicks: kwClicks.get(`${x.campaign}|${x.keyword}`) || null, cost: cost != null ? Math.round(cost) : null, cpl: cpl && Math.round(cpl), close, vpl: vpl && Math.round(vpl), junkRate, maxCpl: maxCpl && Math.round(maxCpl), action, advice };
    }).sort((a, b) => (a.action === 'keep') - (b.action === 'keep') || (b.leads + b.junk) - (a.leads + a.junk));
    return { items: items.slice(0, 100), avg: { close: avgClose, vpl: avgVpl && Math.round(avgVpl), leads: tot.leads, won: tot.won }, hasSales: tot.won > 0,
      notes: tot.won ? [] : [{ level: 'info', text: 'Chưa có đơn chốt trong kỳ: cập nhật trạng thái "Đã chốt" + giá trị ở trang Lead để biết từ khóa nào ra khách thật.' }] };
  }

  // ---------- 86. Kiểm tra kỹ thuật đo lường nâng cao ----------
  async function scanSite(now = Date.now(), force = false) {
    try { const c = JSON.parse(settings.get('_siteTagScan') || 'null'); if (c && !force && now - c.at < DAY) return c; } catch { /* quét lại */ }
    const url = (config.monitorUrls?.[0]) || db.prepare('SELECT landing_url u FROM sessions WHERE landing_url LIKE \'http%\' ORDER BY started_at DESC LIMIT 1').get()?.u;
    if (!url || !webFetch) return null;
    let html = '', error = null;
    try {
      // landing_url do khách truy cập gửi qua /collect (không cần đăng nhập) → tải qua safeFetch, không để gọi vào mạng nội bộ
      const home = new URL(url).origin + '/'; const r = await safeFetch(home, { signal: AbortSignal.timeout(20_000), headers: { 'user-agent': 'Mozilla/5.0 AdsGuard-check' } }, webFetch);
      html = await r.text();
      if (r.status >= 400) { error = `HTTP ${r.status}`; html = ''; } // trang chặn bot / lỗi máy chủ: không kết luận "thiếu mã"
    } catch (e) { error = e.message; }
    const h = html.slice(0, 2_000_000);
    const consentDefault = /gtag\(\s*['"]consent['"]\s*,\s*['"]default['"]/i.test(h) || /"consent"\s*,\s*"default"/.test(h);
    const out = { at: now, url, error, gtag: /googletagmanager\.com\/gtag\/js|gtag\(\s*['"]config['"]\s*,\s*['"]AW-/i.test(h), aw: (h.match(/AW-\d{6,12}/) || [null])[0], gtm: (h.match(/GTM-[A-Z0-9]{4,10}/) || [null])[0],
      ga4: (h.match(/G-[A-Z0-9]{6,12}/) || [null])[0], consentDefault, consentV2: consentDefault && /ad_user_data/.test(h) && /ad_personalization/.test(h), cmp: /cookiebot|onetrust|cookieyes|consentmanager|iubenda|termly|complianz/i.test(h),
      ...tagOf(h) };
    // Gắn qua Google Tag Manager: mã không có trong HTML → đọc container GTM
    if (!error && !out.ours && out.gtm) {
      const g = await gtmTrackers([out.gtm], webFetch);
      if (g.length) Object.assign(out, { ours: true, tagViaGtm: true, tagSrc: g[0].href });
    }
    settings.set({ _siteTagScan: JSON.stringify(out) });
    return out;
  }
  // Thẻ <script> của Ads Guard trên trang: có không, có bị plugin tăng tốc sao chép về website / trì hoãn tới khi khách chạm không
  function tagOf(h) {
    const tags = (h.match(/<script\b[^>]*>/gi) || []).filter((t) => /\/t\.js\b/i.test(t) && /\bsrc\s*=|data-[\w-]*src\s*=/i.test(t));
    if (!tags.length) return { ours: /\/t\.js/.test(h), tagCopied: false, tagDelayed: false, tagSrc: null };
    const attr = (t, re) => (re.exec(t) || [])[1] || '';
    const t = tags[0];
    const src = attr(t, /\b(?:data-rocket-src|data-litespeed-src|data-lazy-src|data-src|src)\s*=\s*["']([^"']+)/i);
    const type = attr(t, /\btype\s*=\s*["']([^"']+)/i).toLowerCase();
    const path = src.replace(/^(?:[a-z]+:)?\/\/[^/]+/i, '');
    return { ours: true, tagSrc: src.slice(0, 300),
      tagCopied: /\/(wp-content|cache|litespeed|autoptimize)\//i.test(path) || /\bdata-minify\s*=/i.test(t),
      tagDelayed: /rocketlazyload|litespeed\/javascript|pmdelayed|flying-script|wpmeteor/i.test(type) || /\bdata-(rocket-src|litespeed-src|wpmeteor)/i.test(t) };
  }
  async function trackingAudit(now = Date.now(), { force = false } = {}) {
    let ads = null; try { ads = JSON.parse(settings.get('_adsTracking') || 'null'); } catch { /* chưa có */ }
    const site = await scanSite(now, force).catch(() => null);
    const clicks = db.prepare('SELECT COALESCE(SUM(clicks),0) c FROM ads_daily WHERE date >= ?').get(vnDate(now - 7 * DAY)).c;
    const gsess = db.prepare('SELECT COUNT(*) n FROM sessions WHERE started_at >= ? AND gclid IS NOT NULL').get(now - 7 * DAY).n;
    const up = db.prepare("SELECT SUM(uploaded_to_ads = 1) ok, SUM(upload_error IS NOT NULL AND upload_error != '' AND uploaded_to_ads != 1) err FROM conversions WHERE created_at >= ?").get(now - 30 * DAY);
    const items = [];
    const P = 'Google Ads → Công cụ → Thiết lập → ';
    // 1. Tự động gắn thẻ
    if (ads && ads.autoTagging != null) items.push({ key: 'autotag', label: 'Tự động gắn thẻ (GCLID)', status: ads.autoTagging ? 'ok' : 'bad', detail: ads.autoTagging ? 'Đang bật' : 'Đang TẮT → không biết click nào ra khách, không tải được chuyển đổi về Google Ads',
      fix: ads.autoTagging ? [] : [`${P}Cài đặt tài khoản → Tự động gắn thẻ → tích "Gắn thẻ URL…" → Lưu.`] });
    else items.push({ key: 'autotag', label: 'Tự động gắn thẻ (GCLID)', status: clicks >= 50 && gsess === 0 ? 'bad' : clicks >= 50 && gsess < clicks * 0.3 ? 'warn' : gsess ? 'ok' : 'unknown',
      detail: clicks ? `${gsess} lượt có GCLID / ${clicks} click quảng cáo trong 7 ngày` : 'Chưa có số liệu click', fix: gsess < clicks * 0.3 ? [`${P}Cài đặt tài khoản → bật Tự động gắn thẻ.`, 'Kiểm tra website có chuyển hướng (redirect) làm mất ?gclid= không.'] : [] });
    // 2. Enhanced conversions for leads
    items.push({ key: 'ecl', label: 'Chuyển đổi nâng cao cho khách tiềm năng (Enhanced Conversions for Leads)', status: ads?.ecl == null ? 'unknown' : ads.ecl ? 'ok' : 'warn',
      detail: ads?.ecl == null ? (ads?.at ? 'Google không cho đọc mục này qua API — kiểm tra tay trong Google Ads (đường dẫn bên dưới)' : 'Chưa đọc được — cần Google Ads API hoặc dán lại Google Ads Script bản mới nhất') : ads.ecl ? 'Đang bật' : 'Chưa bật → Google không ghép được lead khi khách đổi thiết bị / chặn cookie (mất 5–15% chuyển đổi)',
      fix: ads?.ecl ? [] : ['Google Ads → Mục tiêu → Chuyển đổi → Cài đặt → Chuyển đổi nâng cao cho khách hàng tiềm năng → Bật → chọn "Google tag".', 'Chấp nhận Điều khoản dữ liệu khách hàng ở cùng trang.'] });
    if (ads && ads.terms === false) items.push({ key: 'terms', label: 'Điều khoản dữ liệu khách hàng', status: 'bad', detail: 'Chưa chấp nhận → không tải được chuyển đổi nâng cao / ngoại tuyến', fix: ['Google Ads → Mục tiêu → Chuyển đổi → Cài đặt → Điều khoản dữ liệu khách hàng → Chấp nhận.'] });
    // 3. Thẻ trên website
    if (site) {
      items.push({ key: 'gtag', label: 'Thẻ Google (gtag / Tag Manager) trên website', status: site.error ? 'unknown' : site.gtag || site.gtm ? 'ok' : 'bad',
        detail: site.error ? `Không mở được trang chủ: ${site.error}` : [site.aw && `Google Ads ${site.aw}`, site.gtm && `Tag Manager ${site.gtm}`, site.ga4 && `GA4 ${site.ga4}`].filter(Boolean).join(' · ') || 'Không thấy thẻ Google nào trên trang chủ',
        fix: site.gtag || site.gtm || site.error ? [] : ['Gắn Google tag (AW-…) hoặc Google Tag Manager vào mọi trang (thường qua plugin của website).'] });
      items.push({ key: 'consent', label: 'Consent Mode v2 (đồng ý cookie)', status: site.error ? 'unknown' : site.consentV2 ? 'ok' : site.gtm && !site.consentDefault ? 'unknown' : 'warn',
        detail: site.consentV2 ? 'Có khai báo mặc định đủ 4 loại (gồm ad_user_data, ad_personalization)' : site.consentDefault ? 'Có Consent Mode nhưng thiếu ad_user_data / ad_personalization (bản 2)' : site.gtm ? 'Dùng Tag Manager — cần kiểm tra bên trong GTM (không đọc được từ ngoài)' : 'Chưa thấy Consent Mode',
        fix: site.consentV2 ? [] : ['Bắt buộc nếu có khách châu Âu; ở Việt Nam nên có để Google lập mô hình chuyển đổi bị mất.', 'Dùng công cụ đồng ý cookie có hỗ trợ Consent Mode v2 (CookieYes, Cookiebot…) hoặc thêm gtag("consent","default",{…}) trước thẻ Google.'] });
      const broken = site.ours && (site.tagCopied || site.tagDelayed);
      const plugin = /litespeed/i.test(site.tagSrc || '') ? 'LiteSpeed Cache' : 'plugin tăng tốc (WP Rocket, LiteSpeed Cache, Perfmatters…)';
      items.push({ key: 'ours', label: 'Mã theo dõi Ads Guard trên trang chủ', status: site.error ? 'unknown' : broken ? 'bad' : site.ours ? 'ok' : 'warn',
        detail: site.error ? `Không mở được trang chủ: ${site.error}`
          : broken ? [site.tagCopied && `Mã bị ${plugin} sao chép về website (${site.tagSrc}) → bản cũ, có thể gửi số liệu sai chỗ`, site.tagDelayed && 'Mã bị trì hoãn tới khi khách chạm/cuộn → khách và bot vào rồi thoát ngay không được ghi nhận'].filter(Boolean).join(' · ')
          : site.ours ? (site.tagViaGtm ? `Có (gắn qua Google Tag Manager ${site.gtm})` : 'Có') : `Không thấy /t.js ở trang chủ ${(() => { try { return new URL(site.url).origin; } catch { return ''; } })()} (có thể chỉ gắn ở trang đích)`,
        fix: broken ? ['WP Rocket → File Optimization → Excluded JavaScript Files: thêm dòng có tên máy chủ Ads Guard (vd. ads.mmsgroup.vn).',
          'WP Rocket → Delay JavaScript execution → Excluded JavaScript Files: thêm tên máy chủ Ads Guard và adsGuard.',
          'LiteSpeed Cache → Page Optimization → JS Excludes và JS Delayed Includes/Excludes: loại trừ tên máy chủ Ads Guard. Perfmatters / Autoptimize: thêm vào danh sách loại trừ tương tự.',
          'Xoá cache plugin (và Cloudflare nếu có), rồi bấm Kiểm tra lại.']
          : site.ours || site.error ? [] : ['Kết nối → Mã theo dõi → dán vào mọi trang.'] });
    }
    // 4. Nhập chuyển đổi ngoại tuyến
    items.push({ key: 'offline', label: 'Gửi lead đã lọc / đơn chốt về Google Ads', status: !enabled.offlineConversions ? 'warn' : (up.err || 0) > (up.ok || 0) ? 'bad' : 'ok',
      detail: !enabled.offlineConversions ? 'Chưa bật — Google đang tối ưu theo cả lead rác' : `${up.ok || 0} đã gửi, ${up.err || 0} lỗi (30 ngày)`,
      fix: enabled.offlineConversions ? ((up.err || 0) ? ['Kết nối → Google Ads → xem lỗi gửi chuyển đổi.'] : []) : ['Kết nối → Google Ads → bật "Đẩy chuyển đổi website về Google Ads" (và đơn chốt kèm doanh thu).'] });
    const score = Math.round(100 * items.filter((i) => i.status === 'ok').length / Math.max(1, items.filter((i) => i.status !== 'unknown').length));
    return { items, score, scannedAt: site?.at || null, adsAt: ads?.at || null };
  }
  function saveAdsTracking(t) {
    if (!t || typeof t !== 'object') return;
    settings.set({ _adsTracking: JSON.stringify({ autoTagging: t.autoTagging == null ? null : !!t.autoTagging, ecl: t.ecl == null ? null : !!t.ecl, terms: t.terms == null ? null : !!t.terms, at: Date.now() }) });
  }

  return { conn, saveConn, importCsv, sync, syncFacebook, syncTiktok, overview, attribution, leadQuality, trackingAudit, saveAdsTracking, scanSite };
}
