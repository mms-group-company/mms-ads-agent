// 📊 Phân tích chỉ số chuyển đổi theo từng chiều: tổng quan, ngày, chiến dịch, từ khóa, cụm từ tìm kiếm, thiết bị,
// trình duyệt / hệ điều hành (user agent), giờ trong ngày, thứ trong tuần, trang đích, khu vực — kèm ý tưởng tối ưu tự động.
// Hai nguồn số liệu, luôn ghi rõ nguồn:
//   • Google Ads: hiển thị, click, chi phí, chuyển đổi (ads_daily, ads_device_daily, search_terms_daily, qs_daily, ads_geo)
//   • Website (Ads Guard): lượt vào từ quảng cáo (có gclid), chuyển đổi sạch, khách tiềm năng — chia được theo giờ,
//     trình duyệt, từ khóa đã click (gclid_map), trang đích. Chi phí theo giờ là ƯỚC TÍNH (chia chi phí ngày theo lượt vào).
import { compareRange, vnDate } from './range.js';
import { norm } from './terms.js';
import { config } from './config.js';

const H = 3600_000, VN = 7 * H;
const WD = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
const DEV = { MOBILE: 'mobile', DESKTOP: 'desktop', TABLET: 'tablet', CONNECTED_TV: 'tv', OTHER: 'other', mobile: 'mobile', desktop: 'desktop', tablet: 'tablet' };
import { makeDeepAds } from './deepads.js';

export const DEVICE_LABEL = { mobile: 'Di động', desktop: 'Máy tính', tablet: 'Máy tính bảng', tv: 'TV', other: 'Khác' };
const MATCH = { EXACT: 'Chính xác', PHRASE: 'Cụm từ', BROAD: 'Rộng', e: 'Chính xác', p: 'Cụm từ', b: 'Rộng' };

export function parseAgent(ua = '') {
  const u = String(ua || '');
  const browser = /Zalo/i.test(u) ? 'Zalo (trong app)' : /FBAN|FBAV|FB_IAB|Instagram/i.test(u) ? 'Facebook / Instagram (trong app)' : /TikTok|musical_ly|BytedanceWebview/i.test(u) ? 'TikTok (trong app)'
    : /coc_coc|CocCoc/i.test(u) ? 'Cốc Cốc' : /Edg\//.test(u) ? 'Edge' : /SamsungBrowser/i.test(u) ? 'Samsung Internet' : /OPR\/|Opera/i.test(u) ? 'Opera'
    : /Firefox|FxiOS/i.test(u) ? 'Firefox' : /CriOS|Chrome\//.test(u) ? 'Chrome' : /Safari\//.test(u) && /Version\//.test(u) ? 'Safari' : u ? 'Khác' : 'Không rõ';
  const os = /iPhone|iPad|iPod/i.test(u) ? 'iOS' : /Android/i.test(u) ? 'Android' : /Windows/i.test(u) ? 'Windows' : /Mac OS X|Macintosh/i.test(u) ? 'macOS'
    : /CrOS/.test(u) ? 'ChromeOS' : /Linux/i.test(u) ? 'Linux' : u ? 'Khác' : 'Không rõ';
  return { browser, os };
}

// Bộ chỉ số chuẩn từ số gốc
export function derive(x) {
  const i = x.impressions || 0, c = x.clicks || 0, cost = x.cost || 0, conv = x.conv || 0;
  return { ...x, ctr: i ? c / i : null, cpc: c ? cost / c : null, cpm: i ? cost / i * 1000 : null, cvr: c ? conv / c : null, cpa: conv ? cost / conv : null,
    roas: cost && x.value ? x.value / cost : null, cpl: x.leads ? cost / x.leads : null, webCvr: x.sessions ? (x.webConv || 0) / x.sessions : null };
}
const hourOf = (ms) => new Date(ms + VN).getUTCHours();
const wdOf = (ymd) => new Date(ymd + 'T00:00:00Z').getUTCDay();
const pathOf = (u) => { try { const x = new URL(u); return (x.hostname.replace(/^www\./, '') + x.pathname).replace(/\/$/, '') || x.hostname; } catch { return String(u || '').split('?')[0].slice(0, 120) || '(không rõ)'; } };
// Phủ định đã có (neg_queue) → cụm từ đã bị chặn chưa, chặn bằng dạng khớp nào.
// EXACT: đúng nguyên cụm; PHRASE: chứa cụm (đúng thứ tự); BROAD: chứa đủ các từ (bất kỳ thứ tự).
const RANK = { pushed: 3, approved: 2, push_failed: 1 };
export function negMatcher(db) {
  const negs = safe(() => db.prepare("SELECT campaign_id, text, match_type, status, result FROM neg_queue WHERE status != 'rejected'").all(), []);
  const by = new Map();
  for (const n of negs) { const k = String(n.campaign_id); if (!by.has(k)) by.set(k, []); by.get(k).push({ ...n, t: norm(n.text), w: norm(n.text).split(' ') }); }
  return (campaignId, term) => {
    const list = by.get(String(campaignId)); if (!list) return null;
    const t = norm(term), words = new Set(t.split(' '));
    let best = null;
    for (const n of list) {
      const hit = n.match_type === 'EXACT' ? n.t === t : n.match_type === 'PHRASE' ? ` ${t} `.includes(` ${n.t} `) : n.w.every((w) => words.has(w));
      if (hit && (!best || RANK[n.status] > RANK[best.status])) best = n;
    }
    return best && { status: best.status, match_type: best.match_type, text: best.text, ...(best.status === 'push_failed' ? { error: best.result } : {}) };
  };
}

// Cụm từ đã là từ khóa chưa (danh mục tài khoản ads_keywords) hoặc đang trong hàng chờ thêm (rule_actions add_keyword)
const KW_RANK = { exists: 5, done: 4, approved: 3, pending: 2, failed: 1 };
export function kwMatcher(db) {
  const camp = new Map(safe(() => db.prepare('SELECT ad_group_id, campaign_id, ad_group_name FROM ads_ad_groups').all(), []).map((g) => [String(g.ad_group_id), g]));
  const by = new Map(), put = (cid, t, x) => { const k = `${cid}|${norm(t)}`, o = by.get(k); if (!o || KW_RANK[x.status] > KW_RANK[o.status]) by.set(k, x); };
  for (const k of safe(() => db.prepare('SELECT ad_group_id, campaign_id, text, match_type FROM ads_keywords').all(), [])) {
    const g = camp.get(String(k.ad_group_id)); put(String(k.campaign_id || g?.campaign_id || ''), String(k.text).replace(/[[\]"+]/g, ' '), { status: 'exists', match_type: k.match_type, ad_group: g?.ad_group_name || '' });
  }
  for (const a of safe(() => db.prepare("SELECT status, params, result FROM rule_actions WHERE kind = 'add_keyword' AND status IN ('pending','approved','done','failed')").all(), [])) {
    let p = {}; try { p = JSON.parse(a.params || '{}'); } catch { /* bỏ qua */ }
    const g = camp.get(String(p.ad_group_id)); if (!p.text) continue;
    put(String(g?.campaign_id || ''), p.text, { status: a.status, match_type: p.match_type, ad_group: g?.ad_group_name || p.ad_group_name || '', ...(a.status === 'failed' ? { error: a.result } : {}) });
  }
  return (campaignId, term) => by.get(`${campaignId}|${norm(term)}`) || null;
}

const safe = (fn, d) => { try { return fn(); } catch { return d; } };

export function makeAnalytics(db) {
  function google(R) {
    const t = safe(() => db.prepare(`SELECT COALESCE(SUM(impressions),0) impressions, COALESCE(SUM(clicks),0) clicks, COALESCE(SUM(cost),0) cost, COALESCE(SUM(conversions),0) conv,
      COALESCE(SUM(conv_value),0) value, COALESCE(SUM(invalid_clicks),0) invalid FROM ads_daily WHERE date BETWEEN ? AND ?`).get(R.from, R.to), {});
    return t;
  }
  // Lượt vào từ quảng cáo + chuyển đổi sạch + khách tiềm năng trên website
  function web(R) {
    const sessions = safe(() => db.prepare(`SELECT id, gclid, started_at, device, user_agent, landing_url, fraud_score, duration_ms FROM sessions
      WHERE started_at BETWEEN ? AND ? AND (gclid IS NOT NULL OR gbraid IS NOT NULL OR wbraid IS NOT NULL)`).all(R.since, R.until), []);
    const sid = new Map(sessions.map((s) => [s.id, s]));
    const convs = safe(() => db.prepare(`SELECT id, session_id, gclid, name, created_at FROM conversions WHERE created_at BETWEEN ? AND ? AND suspicious = 0`).all(R.since, R.until), [])
      .filter((c) => sid.has(c.session_id) || c.gclid);
    const leads = safe(() => db.prepare(`SELECT id, session_id, gclid, created_at FROM leads WHERE created_at BETWEEN ? AND ? AND quality IN ('ok','suspect') AND status != 'junk'
      AND ((gclid IS NOT NULL AND gclid != '') OR session_id IN (SELECT id FROM sessions WHERE gclid IS NOT NULL OR gbraid IS NOT NULL OR wbraid IS NOT NULL))`).all(R.since, R.until), []);
    return { sessions, convs, leads, sid };
  }

  function report(R, { cmp = 'prev' } = {}) {
    const g = google(R), W = web(R);
    const totals = derive({ ...g, sessions: W.sessions.length, webConv: W.convs.length, leads: W.leads.length,
      fraud: W.sessions.filter((s) => s.fraud_score >= config.fraudThreshold).length });
    totals.invalidRate = g.clicks + g.invalid > 0 ? g.invalid / (g.clicks + g.invalid) : null;
    let prev = null;
    const PR = cmp ? compareRange(R, cmp) : null;
    if (PR) { const pg = google(PR), pw = web(PR); prev = derive({ ...pg, sessions: pw.sessions.length, webConv: pw.convs.length, leads: pw.leads.length }); prev.range = { from: PR.from, to: PR.to }; }

    // Theo ngày
    const dmap = new Map();
    for (let t = Date.parse(R.from + 'T00:00:00Z'); t <= Date.parse(R.to + 'T00:00:00Z'); t += 24 * H) dmap.set(new Date(t).toISOString().slice(0, 10), { date: new Date(t).toISOString().slice(0, 10), impressions: 0, clicks: 0, cost: 0, conv: 0, value: 0, sessions: 0, webConv: 0, leads: 0 });
    for (const r of safe(() => db.prepare('SELECT date, SUM(impressions) impressions, SUM(clicks) clicks, SUM(cost) cost, SUM(conversions) conv, SUM(conv_value) value FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY date').all(R.from, R.to), []))
      if (dmap.has(r.date)) Object.assign(dmap.get(r.date), { impressions: r.impressions || 0, clicks: r.clicks || 0, cost: r.cost || 0, conv: r.conv || 0, value: r.value || 0 });
    const bump = (ms, k) => { const d = dmap.get(vnDate(ms)); if (d) d[k]++; };
    W.sessions.forEach((s) => bump(s.started_at, 'sessions')); W.convs.forEach((c) => bump(c.created_at, 'webConv')); W.leads.forEach((l) => bump(l.created_at, 'leads'));
    const daily = [...dmap.values()].map(derive);

    // Theo chiến dịch (Google) + chuyển đổi web qua gclid → chiến dịch
    const gmap = new Map(); const gclidRows = (list) => list.map((x) => x.gclid || W.sid.get(x.session_id)?.gclid).filter(Boolean);
    const allG = [...new Set([...W.sessions.map((s) => s.gclid).filter(Boolean), ...gclidRows(W.convs), ...gclidRows(W.leads)])];
    for (let i = 0; i < allG.length; i += 500) {
      const part = allG.slice(i, i + 500);
      for (const r of safe(() => db.prepare(`SELECT gclid, campaign_id, campaign_name, ad_group_name, keyword, match_type FROM gclid_map WHERE gclid IN (${part.map(() => '?').join(',')})`).all(...part), [])) gmap.set(r.gclid, r);
    }
    const camps = new Map();
    for (const r of safe(() => db.prepare(`SELECT campaign_id, MAX(campaign_name) name, MAX(channel) channel, SUM(impressions) impressions, SUM(clicks) clicks, SUM(cost) cost, SUM(conversions) conv, SUM(conv_value) value
      FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY campaign_id`).all(R.from, R.to), [])) camps.set(String(r.campaign_id), { ...r, sessions: 0, webConv: 0, leads: 0 });
    const attr = (gclid, k) => { const m = gmap.get(gclid); if (!m) return; const c = camps.get(String(m.campaign_id)); if (c) c[k]++; };
    W.sessions.forEach((s) => s.gclid && attr(s.gclid, 'sessions'));
    W.convs.forEach((c) => { const gc = c.gclid || W.sid.get(c.session_id)?.gclid; if (gc) attr(gc, 'webConv'); });
    W.leads.forEach((l) => { const gc = l.gclid || W.sid.get(l.session_id)?.gclid; if (gc) attr(gc, 'leads'); });
    const campaigns = [...camps.values()].filter((c) => c.cost > 0 || c.clicks > 0 || c.sessions > 0).map(derive).sort((a, b) => b.cost - a.cost);

    // Từ khóa: Google (ảnh chụp 30 ngày gần nhất từ Điểm chất lượng) + website (click đã ghi nhận qua gclid, chuyển đổi, khách) trong khoảng đã chọn
    const kw = new Map(), key = (t, m) => `${String(t || '').toLowerCase()}|${m || ''}`;
    const qsDate = safe(() => db.prepare('SELECT MAX(date) d FROM qs_daily').get().d, null);
    if (qsDate) for (const r of safe(() => db.prepare('SELECT keyword, match_type, MAX(campaign_name) campaign, MAX(qs) qs, SUM(impressions) impressions, SUM(clicks) clicks, SUM(cost) cost, SUM(conversions) conv FROM qs_daily WHERE date = ? GROUP BY keyword, match_type').all(qsDate), []))
      kw.set(key(r.keyword, r.match_type), { keyword: r.keyword, match: MATCH[r.match_type] || r.match_type || '', campaign: r.campaign, qs: r.qs, impressions: r.impressions, clicks: r.clicks, cost: r.cost, conv: r.conv, sessions: 0, webConv: 0, leads: 0 });
    const kwBump = (gclid, k) => { const m = gmap.get(gclid); if (!m?.keyword) return; const id = key(m.keyword, String(m.match_type || '').toUpperCase());
      let row = kw.get(id) || [...kw.values()].find((x) => x.keyword.toLowerCase() === m.keyword.toLowerCase());
      if (!row) { row = { keyword: m.keyword, match: MATCH[String(m.match_type || '').toUpperCase()] || MATCH[m.match_type] || m.match_type || '', campaign: m.campaign_name, qs: null, impressions: null, clicks: null, cost: null, conv: null, sessions: 0, webConv: 0, leads: 0 }; kw.set(id, row); }
      row[k]++; };
    W.sessions.forEach((s) => s.gclid && kwBump(s.gclid, 'sessions'));
    W.convs.forEach((c) => { const gc = c.gclid || W.sid.get(c.session_id)?.gclid; if (gc) kwBump(gc, 'webConv'); });
    W.leads.forEach((l) => { const gc = l.gclid || W.sid.get(l.session_id)?.gclid; if (gc) kwBump(gc, 'leads'); });
    const keywords = [...kw.values()].map(derive).sort((a, b) => (b.cost || 0) - (a.cost || 0) || b.sessions - a.sessions).slice(0, 300);

    // Cụm từ tìm kiếm (Google, theo ngày)
    // Mỗi dòng = cụm từ × chiến dịch (phủ định gắn vào chiến dịch nên cần campaign_id), kèm trạng thái đã chặn
    const negOf = negMatcher(db);
    const kwOf = kwMatcher(db);
    const terms = safe(() => db.prepare(`SELECT term, campaign_id, MAX(campaign_name) campaign, MAX(ad_group_id) ad_group_id, MAX(ad_group_name) ad_group, SUM(impressions) impressions, SUM(clicks) clicks, SUM(cost) cost, SUM(conversions) conv
      FROM search_terms_daily WHERE date BETWEEN ? AND ? GROUP BY term, campaign_id ORDER BY cost DESC LIMIT 300`).all(R.from, R.to), [])
      .map((r) => derive({ ...r, campaign_id: r.campaign_id == null ? null : String(r.campaign_id), neg: negOf(r.campaign_id, r.term), kw: kwOf(r.campaign_id, r.term), ad_group_id: r.ad_group_id == null ? null : String(r.ad_group_id) }));
    // Chiến dịch Search có thể thêm phủ định (để chặn một cụm ở tất cả chiến dịch cùng lúc)
    const negCamps = new Map();
    for (const c of campaigns) if ((c.channel || 'SEARCH') === 'SEARCH' && /^\d+$/.test(String(c.campaign_id))) negCamps.set(String(c.campaign_id), c.name);
    for (const t of terms) if (t.campaign_id && /^\d+$/.test(t.campaign_id) && !negCamps.has(t.campaign_id)) negCamps.set(t.campaign_id, t.campaign);
    const searchCampaigns = [...negCamps].map(([id, name]) => ({ id, name: name || id }));
    // Nhóm quảng cáo (để thêm cụm từ thành từ khóa)
    const adGroups = safe(() => db.prepare('SELECT ad_group_id id, ad_group_name name, campaign_id, campaign_name FROM ads_ad_groups ORDER BY campaign_name, ad_group_name LIMIT 1000').all(), [])
      .map((g) => ({ ...g, id: String(g.id), campaign_id: String(g.campaign_id) }));

    // Thiết bị: Google + website
    const dev = new Map(), devRow = (k) => { if (!dev.has(k)) dev.set(k, { device: k, label: DEVICE_LABEL[k] || k, impressions: 0, clicks: 0, cost: 0, conv: 0, sessions: 0, webConv: 0, leads: 0 }); return dev.get(k); };
    for (const r of safe(() => db.prepare('SELECT device, SUM(impressions) impressions, SUM(clicks) clicks, SUM(cost) cost, SUM(conversions) conv FROM ads_device_daily WHERE date BETWEEN ? AND ? GROUP BY device').all(R.from, R.to), []))
      Object.assign(devRow(DEV[r.device] || 'other'), { impressions: r.impressions, clicks: r.clicks, cost: r.cost, conv: r.conv });
    const sDev = (s) => DEV[s?.device] || (s?.user_agent ? (/iPad|Tablet/i.test(s.user_agent) ? 'tablet' : /Mobi|Android|iPhone/i.test(s.user_agent) ? 'mobile' : 'desktop') : 'other');
    W.sessions.forEach((s) => devRow(sDev(s)).sessions++);
    W.convs.forEach((c) => { const s = W.sid.get(c.session_id); if (s) devRow(sDev(s)).webConv++; });
    W.leads.forEach((l) => { const s = W.sid.get(l.session_id); if (s) devRow(sDev(s)).leads++; });
    const devices = [...dev.values()].map(derive).sort((a, b) => b.cost - a.cost || b.sessions - a.sessions);

    // Trình duyệt / hệ điều hành (user agent) — chỉ có ở website
    const agentOf = new Map(W.sessions.map((s) => [s.id, parseAgent(s.user_agent)]));
    const group = (field) => {
      const m = new Map(), row = (k) => { if (!m.has(k)) m.set(k, { name: k, sessions: 0, webConv: 0, leads: 0, fraud: 0, dur: 0 }); return m.get(k); };
      for (const s of W.sessions) { const r = row(agentOf.get(s.id)[field]); r.sessions++; r.dur += s.duration_ms || 0; if (s.fraud_score >= config.fraudThreshold) r.fraud++; }
      W.convs.forEach((c) => { const a = agentOf.get(c.session_id); if (a) row(a[field]).webConv++; });
      W.leads.forEach((l) => { const a = agentOf.get(l.session_id); if (a) row(a[field]).leads++; });
      return [...m.values()].map((r) => ({ ...r, webCvr: r.sessions ? r.webConv / r.sessions : null, fraudRate: r.sessions ? r.fraud / r.sessions : null, avgSec: r.sessions ? Math.round(r.dur / r.sessions / 1000) : null, share: W.sessions.length ? r.sessions / W.sessions.length : 0 }))
        .sort((a, b) => b.sessions - a.sessions);
    };
    const agents = { browsers: group('browser'), os: group('os') };

    // Giờ trong ngày (website + chi phí ước tính) & thứ trong tuần (Google chính xác theo ngày + website)
    const hours = Array.from({ length: 24 }, (_, h) => ({ hour: h, sessions: 0, webConv: 0, leads: 0, estCost: 0 }));
    const perDayHour = new Map();
    for (const s of W.sessions) { const d = vnDate(s.started_at), h = hourOf(s.started_at); hours[h].sessions++; const a = perDayHour.get(d) || new Array(24).fill(0); a[h]++; perDayHour.set(d, a); }
    W.convs.forEach((c) => hours[hourOf(c.created_at)].webConv++); W.leads.forEach((l) => hours[hourOf(l.created_at)].leads++);
    let allocated = 0;
    for (const d of daily) { const a = perDayHour.get(d.date), n = a ? a.reduce((x, y) => x + y, 0) : 0; if (!n || !d.cost) continue; a.forEach((v, h) => { hours[h].estCost += d.cost * v / n; }); allocated += d.cost; }
    const hoursOut = hours.map((h) => ({ ...h, webCvr: h.sessions ? h.webConv / h.sessions : null, estCpa: h.webConv ? h.estCost / h.webConv : null }));
    const wd = Array.from({ length: 7 }, (_, i) => ({ day: i, label: WD[i], impressions: 0, clicks: 0, cost: 0, conv: 0, value: 0, sessions: 0, webConv: 0, leads: 0, days: 0 }));
    for (const d of daily) { const w = wd[wdOf(d.date)]; w.days++; for (const k of ['impressions', 'clicks', 'cost', 'conv', 'value', 'sessions', 'webConv', 'leads']) w[k] += d[k] || 0; }
    const weekdays = [...wd.slice(1), wd[0]].map(derive);
    // Lưới thứ × giờ (chuyển đổi web)
    const grid = Array.from({ length: 7 }, () => new Array(24).fill(0)), gridS = Array.from({ length: 7 }, () => new Array(24).fill(0));
    W.convs.forEach((c) => { const t = new Date(c.created_at + VN); grid[t.getUTCDay()][t.getUTCHours()]++; });
    W.sessions.forEach((s) => { const t = new Date(s.started_at + VN); gridS[t.getUTCDay()][t.getUTCHours()]++; });

    // Trang đích
    const lp = new Map();
    for (const s of W.sessions) { const k = pathOf(s.landing_url); const r = lp.get(k) || { page: k, sessions: 0, webConv: 0, leads: 0, dur: 0, fraud: 0 }; r.sessions++; r.dur += s.duration_ms || 0; if (s.fraud_score >= config.fraudThreshold) r.fraud++; lp.set(k, r); }
    W.convs.forEach((c) => { const s = W.sid.get(c.session_id); if (s) { const r = lp.get(pathOf(s.landing_url)); if (r) r.webConv++; } });
    W.leads.forEach((l) => { const s = W.sid.get(l.session_id); if (s) { const r = lp.get(pathOf(s.landing_url)); if (r) r.leads++; } });
    const landing = [...lp.values()].map((r) => ({ ...r, webCvr: r.sessions ? r.webConv / r.sessions : null, avgSec: r.sessions ? Math.round(r.dur / r.sessions / 1000) : null, fraudRate: r.sessions ? r.fraud / r.sessions : null }))
      .sort((a, b) => b.sessions - a.sessions).slice(0, 100);

    // Khu vực (Google, ảnh chụp gần nhất)
    const geo = safe(() => db.prepare(`SELECT geo_name name, MAX(geo_type) type, SUM(impressions) impressions, SUM(clicks) clicks, SUM(cost) cost, SUM(conversions) conv FROM ads_geo GROUP BY geo_id ORDER BY cost DESC LIMIT 100`).all(), []).map(derive);

    const out = { range: { from: R.from, to: R.to, days: R.days }, totals, prev, daily, campaigns, keywords, keywordsAsOf: qsDate, terms, devices, agents,
      hours: hoursOut, costAllocated: allocated, weekdays, grid: { conv: grid, sessions: gridS }, landing, geo, searchCampaigns, adGroups };
    // Dữ liệu sâu Google Ads (deepads.js): giờ & thứ do Google báo, tuổi & giới tính, vị trí thật, cuộc gọi
    const DA = makeDeepAds(db);
    out.ads = { hours: DA.hours(R), demo: DA.demographics(R), loc: DA.locations(R), calls: DA.calls(R) };
    out.ideas = ideas(out);
    return out;
  }

  // Ý tưởng tối ưu từ số liệu
  function ideas(D) {
    const out = [], T = D.totals, P = D.prev, add = (level, area, title, detail) => out.push({ level, area, title, detail });
    const vnd = (v) => `${Math.round(v || 0).toLocaleString('vi-VN')} ₫`, pc = (v) => `${Math.round(v * 100)}%`;
    if (P) {
      if (T.cpc && P.cpc && T.cpc > P.cpc * 1.25) add('warn', 'CPC', `Giá mỗi click (CPC) tăng ${pc(T.cpc / P.cpc - 1)} lên ${vnd(T.cpc)}`, 'Xem Phiên đấu giá / Điểm chất lượng: đối thủ tăng giá hay từ khóa rộng hơn? Thêm phủ định, tách từ khóa đắt sang nhóm riêng.');
      if (T.cpa && P.cpa && T.cpa > P.cpa * 1.3) add('bad', 'CPA', `CPA tăng ${pc(T.cpa / P.cpa - 1)} lên ${vnd(T.cpa)}`, 'Kiểm tra theo thiết bị, giờ và cụm từ tìm kiếm bên dưới để tìm phần làm tăng CPA.');
      if (T.ctr != null && P.ctr && T.ctr < P.ctr * 0.75) add('warn', 'CTR', `Tỷ lệ click (CTR) giảm còn ${(T.ctr * 100).toFixed(2)}%`, 'Quảng cáo kém hấp dẫn hơn hoặc hiển thị ở vị trí thấp: viết lại tiêu đề, thêm tiện ích.');
      if (T.cpm && P.cpm && T.cpm > P.cpm * 1.4) add('info', 'CPM', `Chi phí / 1.000 lượt hiển thị (CPM) tăng ${pc(T.cpm / P.cpm - 1)}`, 'Thường do cạnh tranh tăng hoặc thu hẹp đối tượng / khu vực.');
    }
    if (T.cost > 0 && T.conv > 0 && T.webConv === 0 && T.sessions > 0) add('bad', 'Đo lường', 'Google có chuyển đổi nhưng website không ghi chuyển đổi nào từ quảng cáo', 'Kiểm tra mã theo dõi trên trang cảm ơn / nút gọi.');
    if (T.clicks >= 50 && T.sessions < T.clicks * 0.5) add('warn', 'Đo lường', `Chỉ ${pc(T.sessions / T.clicks)} lượt click ghi nhận được trên website`, 'Có thể mất gclid khi chuyển trang, trang tải chậm, hoặc nhiều click ảo. Xem Kiểm tra hệ thống.');
    if (T.invalidRate > 0.1) add('warn', 'Click', `Click không hợp lệ ${pc(T.invalidRate)}`, 'Bật chặn IP / loại trừ vị trí đặt ở trang Chống click ảo.');
    // Thiết bị
    const devs = D.devices.filter((d) => d.cost > 0 && d.clicks >= 20);
    const best = devs.filter((d) => d.cpa).sort((a, b) => a.cpa - b.cpa)[0];
    for (const d of devs) {
      if (!d.conv && d.cost > Math.max(T.cpa || 0, 300_000)) add('bad', 'Thiết bị', `${d.label}: chi ${vnd(d.cost)} chưa có chuyển đổi`, `Giảm giá thầu ${d.label.toLowerCase()} -30% đến -50% hoặc kiểm tra trang trên ${d.label.toLowerCase()}.`);
      else if (best && d.cpa && d !== best && d.cpa > best.cpa * 1.8) add('warn', 'Thiết bị', `${d.label}: CPA ${vnd(d.cpa)} — gấp ${(d.cpa / best.cpa).toFixed(1)} lần ${best.label.toLowerCase()}`, `Điều chỉnh giá thầu thiết bị: giảm ${d.label.toLowerCase()} khoảng ${Math.min(60, Math.round((1 - best.cpa / d.cpa) * 100))}%.`);
    }
    // Giờ
    const totalEst = D.hours.reduce((a, h) => a + h.estCost, 0);
    if (totalEst > 0) {
      const dead = []; let deadCost = 0;
      for (const h of D.hours) if (h.estCost > totalEst * 0.03 && h.webConv === 0 && h.leads === 0) { dead.push(h.hour); deadCost += h.estCost; }
      if (dead.length && deadCost > totalEst * 0.12) add('warn', 'Thời gian', `Khung giờ ${dead.map((h) => `${h}h`).join(', ')} tốn ≈ ${pc(deadCost / totalEst)} chi phí nhưng không ra chuyển đổi`, 'Giảm giá thầu hoặc tắt quảng cáo các giờ này trong Lịch quảng cáo (ước tính theo lượt vào website).');
      const peak = [...D.hours].sort((a, b) => b.webConv - a.webConv)[0];
      if (peak?.webConv >= 3) add('info', 'Thời gian', `Giờ ra nhiều chuyển đổi nhất: ${peak.hour}h–${peak.hour + 1}h (${peak.webConv})`, 'Tăng giá thầu +10–20% khung giờ này; xếp sale trực đủ người.');
    }
    const wds = D.weekdays.filter((w) => w.cost > 0);
    const wBest = wds.filter((w) => w.cpa).sort((a, b) => a.cpa - b.cpa)[0];
    for (const w of wds) if (wBest && w.cpa && w !== wBest && w.cpa > wBest.cpa * 2 && w.conv >= 2) add('info', 'Thời gian', `${w.label}: CPA ${vnd(w.cpa)}, gấp ${(w.cpa / wBest.cpa).toFixed(1)} lần ${wBest.label}`, 'Cân nhắc giảm giá thầu ngày này.');
    // Cụm từ tìm kiếm
    const cpaRef = T.cpa || 300_000;
    const waste = D.terms.filter((t) => !t.conv && t.cost >= Math.max(cpaRef * 0.6, 100_000));
    if (waste.length) add('bad', 'Cụm từ tìm kiếm', `${waste.length} cụm từ tốn ${vnd(waste.reduce((a, t) => a + t.cost, 0))} không ra chuyển đổi`, `Thêm phủ định: ${waste.slice(0, 5).map((t) => `"${t.term}"`).join(', ')}${waste.length > 5 ? '…' : ''}`);
    const gold = D.terms.filter((t) => t.conv >= 2 && t.cpa && t.cpa < cpaRef * 0.7).slice(0, 5);
    if (gold.length) add('ok', 'Cụm từ tìm kiếm', `${gold.length} cụm từ có CPA rẻ — nên thêm thành từ khóa chính xác`, gold.map((t) => `"${t.term}" (CPA ${vnd(t.cpa)})`).join(', '));
    // Từ khóa
    const kwBad = D.keywords.filter((k) => k.cost != null && k.cost >= cpaRef && !k.conv && !k.webConv);
    if (kwBad.length) add('warn', 'Từ khóa', `${kwBad.length} từ khóa tốn ≥ 1 CPA mà chưa có chuyển đổi`, kwBad.slice(0, 5).map((k) => `"${k.keyword}"`).join(', ') + ' — hạ giá thầu / tạm dừng / đổi đối sánh.');
    const kwLowQs = D.keywords.filter((k) => k.qs != null && k.qs <= 4 && (k.cost || 0) > 0);
    if (kwLowQs.length) add('info', 'Từ khóa', `${kwLowQs.length} từ khóa có Điểm chất lượng ≤ 4`, 'Điểm thấp làm CPC đắt hơn: viết quảng cáo sát từ khóa và trang đích liên quan.');
    // Trình duyệt / app
    for (const b of D.agents.browsers) if (b.sessions >= 30 && b.fraudRate > 0.3) add('warn', 'Trình duyệt', `${b.name}: ${pc(b.fraudRate)} lượt vào nghi click ảo`, 'Theo dõi IP ở trang Chống click ảo; nếu là app (Zalo / Facebook) thường do quảng cáo hiển thị trong ứng dụng.');
    const inApp = D.agents.browsers.filter((b) => /trong app/.test(b.name)).reduce((a, b) => a + b.sessions, 0);
    if (T.sessions >= 30 && inApp / T.sessions > 0.25) add('info', 'Trình duyệt', `${pc(inApp / T.sessions)} lượt vào mở bằng trình duyệt trong app (Zalo / Facebook / TikTok)`, 'Kiểm tra form & nút gọi trong trình duyệt app; cân nhắc loại trừ ứng dụng nếu tỷ lệ chuyển đổi thấp.');
    // Trang đích
    const lpAvg = T.sessions ? T.webConv / T.sessions : 0;
    for (const p of D.landing.slice(0, 20)) if (p.sessions >= 40 && lpAvg > 0 && (p.webCvr || 0) < lpAvg * 0.4) add('warn', 'Trang đích', `${p.page}: tỷ lệ chuyển đổi ${((p.webCvr || 0) * 100).toFixed(1)}% (trung bình ${(lpAvg * 100).toFixed(1)}%)`, 'Đổi trang đích cho quảng cáo, hoặc sửa nút liên hệ / tốc độ trang.');
    const LV = { bad: 0, warn: 1, info: 2, ok: 3 };
    return out.sort((a, b) => LV[a.level] - LV[b.level]);
  }

  function csv(R, dim = 'campaigns') {
    const D = report(R, { cmp: null }), q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`, n = (v) => (v == null ? '' : Math.round(v * 100) / 100);
    const M = [['impressions', 'Hiển thị'], ['clicks', 'Click'], ['ctr', 'CTR'], ['cpc', 'CPC'], ['cpm', 'CPM'], ['cost', 'Chi phí'], ['conv', 'Chuyển đổi Google'], ['cpa', 'CPA'], ['sessions', 'Lượt vào web'], ['webConv', 'Chuyển đổi web'], ['leads', 'Khách tiềm năng']];
    const S = { campaigns: ['name', 'Chiến dịch', D.campaigns], keywords: ['keyword', 'Từ khóa', D.keywords], terms: ['term', 'Cụm từ tìm kiếm', D.terms], devices: ['label', 'Thiết bị', D.devices], daily: ['date', 'Ngày', D.daily], weekdays: ['label', 'Thứ', D.weekdays], geo: ['name', 'Khu vực', D.geo] }[dim] || ['name', 'Chiến dịch', D.campaigns];
    return '﻿' + [[S[1], ...M.map((m) => m[1])].map(q).join(','), ...S[2].map((r) => [q(r[S[0]]), ...M.map((m) => n(r[m[0]]))].join(','))].join('\n');
  }

  return { report, csv, ideas };
}
