// Danh sách TOÀN BỘ IP truy cập website (Chống click ảo → Danh sách IP):
// mỗi IP 1 dòng với số lượt vào, click quảng cáo, nghi ảo, điểm cao nhất, thiết bị, thời gian ở lại, chuyển đổi,
// tiền ước tính và trạng thái chặn (Ads Guard / trên Google Ads). Lọc, sắp xếp, tải CSV.
import { FLAG_JOIN, CLICK_KEY } from './fraud.js';
import { channelOf, CHANNEL } from './channels.js';

const D = 86_400_000;
const AD = '(s.gclid IS NOT NULL OR s.gbraid IS NOT NULL OR s.wbraid IS NOT NULL)';
const SORTS = {
  last: 'last_at DESC', visits: 'visits DESC', ad: 'ad_clicks DESC', suspect: 'suspect DESC, max_score DESC',
  score: 'max_score DESC', conv: 'conv DESC', cost: 'ad_clicks DESC',
};
const DEV = { mobile: 'Điện thoại', desktop: 'Máy tính', tablet: 'Máy tính bảng' };

export function ipList(db, { geo = null, days = 7, q = '', filter = 'all', sort = 'last', limit = 300, offset = 0, threshold = 60, now = Date.now() } = {}) {
  days = Math.min(90, Math.max(1, Number(days) || 7));
  limit = Math.min(5000, Math.max(1, Number(limit) || 300));
  offset = Math.max(0, Number(offset) || 0);
  const since = now - days * D, th = Number(threshold) || 60;
  const where = ['s.started_at >= ?', "s.ip IS NOT NULL AND s.ip != ''"], args = [since];
  if (q) { where.push('s.ip LIKE ?'); args.push(`%${String(q).trim()}%`); }
  const having = { ad: 'ad_clicks > 0', suspect: 'suspect > 0', clean: 'suspect = 0', conv: 'conv > 0' }[filter] || '';
  // Chuyển đổi theo IP trong kỳ (không tính chuyển đổi bị đánh dấu nghi ảo)
  const convSql = `(SELECT COUNT(*) FROM conversions c WHERE c.ip = s.ip AND c.created_at >= ${Number(since)} AND c.suspicious = 0)`;
  const base = `SELECT s.ip,
      COUNT(*) visits, COUNT(DISTINCT ${CLICK_KEY()}) ad_clicks, -- 1 click QC = 1 mã gclid (tải lại trang không tính thêm)
      COUNT(DISTINCT CASE WHEN s.fraud_score >= ${th} OR f.ip IS NOT NULL THEN ${CLICK_KEY()} END) suspect, -- click QUẢNG CÁO nghi ảo: điểm ≥ ngưỡng HOẶC IP bị gắn cờ (cùng cách đếm với thẻ "Click quảng cáo nghi ảo")
      MAX(s.fraud_score) max_score, COUNT(DISTINCT s.visitor_id) visitors,
      GROUP_CONCAT(DISTINCT COALESCE(s.device, '')) devices,
      MIN(s.started_at) first_at, MAX(COALESCE(s.last_seen_at, s.started_at)) last_at,
      AVG(MIN(COALESCE(s.duration_ms, 0), 1800000)) avg_ms, SUM(COALESCE(s.pageviews, 0)) pageviews,
      MAX(s.webdriver) bot, ${convSql} conv
    FROM sessions s ${FLAG_JOIN()} WHERE ${where.join(' AND ')} GROUP BY s.ip`;
  const full = `SELECT * FROM (${base}) t ${having ? `WHERE ${having}` : ''}`;
  const sql = filter === 'blocked' ? full : `${full} ORDER BY ${SORTS[sort] || SORTS.last} LIMIT ? OFFSET ?`;
  let rows = filter === 'blocked' ? db.prepare(full).all(...args) : db.prepare(sql).all(...args, limit, offset);
  const total = filter === 'blocked' ? null : db.prepare(`SELECT COUNT(*) n, SUM(visits) v, SUM(ad_clicks) a, SUM(suspect) s FROM (${full})`).get(...args);

  // Trạng thái: Ads Guard đã chặn / chờ duyệt / đã bỏ qua; đang chặn trên Google Ads (IP hoặc dải /24 chứa IP)
  const flags = new Map(); try { for (const f of db.prepare('SELECT ip, status, score, shared, auto FROM ip_flags').all()) flags.set(f.ip, f); } catch { /* chưa có bảng */ }
  const google = new Set(); try { for (const r of db.prepare('SELECT DISTINCT ip FROM ads_ip_blocks').all()) google.add(r.ip); } catch { /* chưa đồng bộ */ }
  const inGoogle = (ip) => google.has(ip) || [...google].some((g) => g.endsWith('/24') && ip.startsWith(g.slice(0, g.lastIndexOf('.') + 1)));
  const cpc = (() => { try { const r = db.prepare('SELECT SUM(cost) c, SUM(clicks) k FROM ads_daily WHERE date >= ?').get(new Date(since + 7 * 3600_000).toISOString().slice(0, 10)); return r?.k ? r.c / r.k : 0; } catch { return 0; } })();
  const statusOf = (ip) => {
    const f = flags.get(ip), g = inGoogle(ip);
    if (f && ['approved', 'pushed'].includes(f.status)) return { key: 'blocked', text: g ? 'Đang chặn' : 'Đã duyệt chặn', auto: !!f.auto };
    if (g) return { key: 'blocked', text: 'Đang chặn (Google Ads)' };
    if (f?.status === 'pending') return { key: 'pending', text: 'Chờ duyệt' };
    if (f?.status === 'rejected') return { key: 'allowed', text: 'Đã bỏ qua' };
    if (f?.status === 'push_failed') return { key: 'error', text: 'Chặn lỗi' };
    return { key: 'none', text: '' };
  };
  rows = rows.map((r) => ({
    ip: r.ip, visits: r.visits, adClicks: r.ad_clicks, suspect: r.suspect, maxScore: r.max_score || 0, visitors: r.visitors,
    devices: String(r.devices || '').split(',').filter(Boolean).map((d) => DEV[d] || d),
    firstAt: r.first_at, lastAt: r.last_at, avgSec: Math.round((r.avg_ms || 0) / 1000), pageviews: r.pageviews, bot: !!r.bot,
    conv: r.conv, estCost: Math.round(r.ad_clicks * cpc), shared: flags.get(r.ip)?.shared || 0, status: statusOf(r.ip),
  }));
  if (filter === 'blocked') rows = rows.filter((r) => r.status.key === 'blocked');
  // Thông số thêm cho các dòng đang trả về (≤ vài trăm IP): lý do, chiến dịch/từ khóa, nguồn, tương tác, lead, dải /24, vị trí/nhà mạng
  const page = filter === 'blocked' ? [...rows].sort((a, b) => b.lastAt - a.lastAt).slice(offset, offset + limit) : rows;
  enrich(db, page, since, geo);
  if (filter === 'blocked') {
    const t = { n: rows.length, v: rows.reduce((a, r) => a + r.visits, 0), a: rows.reduce((a, r) => a + r.adClicks, 0), s: rows.reduce((a, r) => a + r.suspect, 0) };
    return { days, cpc: Math.round(cpc), threshold: th, total: { ips: t.n, visits: t.v, adClicks: t.a, suspect: t.s }, rows: page, geo: geo?.status() || null };
  }
  return { days, cpc: Math.round(cpc), threshold: th, total: { ips: total.n || 0, visits: total.v || 0, adClicks: total.a || 0, suspect: total.s || 0 }, rows, geo: geo?.status() || null };
}

const csvCell = (v) => { const s = String(v ?? ''); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const vnTime = (ms) => (ms ? new Date(ms + 7 * 3600_000).toISOString().slice(0, 16).replace('T', ' ') : '');
export function ipListCsv(d) {
  const head = ['IP', 'Lượt vào', 'Click quảng cáo', 'Click QC nghi ảo', 'Điểm cao nhất', 'Số thiết bị/trình duyệt', 'Thiết bị', 'Ở lại TB (giây)', 'Số trang xem', 'Chuyển đổi', 'Tiền click QC ước tính (đ)', 'Lần đầu', 'Lần cuối', 'Trạng thái', 'Trình duyệt tự động', 'Lý do nghi ảo', 'Nguồn', 'Chiến dịch', 'Từ khóa', 'Cuộn TB (%)', 'Thao tác TB', 'Lead (tên · SĐT)', 'Dải IP', 'Số IP cùng dải', 'Tỉnh/thành', 'Nhà mạng', 'VPN/Proxy/Máy chủ'];
  const lines = d.rows.map((r) => [r.ip, r.visits, r.adClicks, r.suspect, r.maxScore, r.visitors, r.devices.join(' / '), r.avgSec, r.pageviews, r.conv, r.estCost, vnTime(r.firstAt), vnTime(r.lastAt), r.status.text, r.bot ? 'Có' : '',
    (r.reasons || []).map((x) => `${x.text} ×${x.n}`).join('; '), (r.sources || []).map((x) => x.name).join('; '), (r.camps || []).map((x) => x.name).join('; '),
    (r.keywords || []).map((x) => x.text).join('; '), r.scroll ?? '', r.acts ?? '', r.lead ? [r.lead.name, r.lead.phone].filter(Boolean).join(' · ') : '',
    r.range?.cidr || '', r.range?.ips || '', r.geo ? [r.geo.city, r.geo.region].filter(Boolean).join(', ') : '', r.geo?.isp || '',
    r.geo ? [r.geo.vpn && 'VPN', r.geo.proxy && 'Proxy', r.geo.tor && 'Tor', r.geo.hosting && 'Máy chủ'].filter(Boolean).join(', ') : ''].map(csvCell).join(','));
  return '﻿' + [head.join(','), ...lines].join('\n');
}

// ---------- Thông số thêm cho từng IP ----------
const top = (arr, n = 3) => { const m = new Map(); for (const x of arr) if (x) m.set(x, (m.get(x) || 0) + 1); return [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, c]) => ({ k, n: c })); };
const range24 = (ip) => (ip.includes(':') ? ip.split(':').slice(0, 4).join(':') + '::/64' : ip.split('.').slice(0, 3).join('.') + '.0/24');
const parseJ = (s) => { try { const v = JSON.parse(s || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
// Bỏ phần số cụ thể trong lý do để gộp ("Ở lại 2 giây" + "Ở lại 3 giây" → 1 loại)
const reasonKey = (r) => String(r).replace(/\(.*?\)/g, '').replace(/\d+([.,]\d+)?\s*(giây|lần|%|phút|IP|click|lượt)?/g, '#').replace(/\s+/g, ' ').trim();

function enrich(db, rows, since, geo) {
  if (!rows.length) return;
  const ips = rows.map((r) => r.ip), ph = ips.map(() => '?').join(',');
  const sess = db.prepare(`SELECT s.ip, s.fraud_reasons, s.gclid, s.gbraid, s.wbraid, s.utm_source, s.utm_medium, s.referrer, s.landing_url,
      COALESCE(s.max_scroll, 0) scroll, COALESCE(s.mouse_moves, 0) + COALESCE(s.touches, 0) + COALESCE(s.key_presses, 0) + COALESCE(s.clicks, 0) acts,
      g.campaign_name camp, g.keyword kw, s.utm_campaign
    FROM sessions s LEFT JOIN gclid_map g ON g.gclid = s.gclid WHERE s.started_at >= ? AND s.ip IN (${ph})`).all(since, ...ips);
  const by = new Map(); for (const x of sess) { if (!by.has(x.ip)) by.set(x.ip, []); by.get(x.ip).push(x); }
  // Lead đã để lại thông tin từ IP này (mọi thời gian) — tránh chặn nhầm khách
  const leads = new Map();
  try { for (const l of db.prepare(`SELECT ip, name, phone, status, quality, created_at FROM leads WHERE ip IN (${ph}) AND quality != 'spam' ORDER BY created_at DESC`).all(...ips)) if (!leads.has(l.ip)) leads.set(l.ip, l); } catch { /* chưa có bảng */ }
  // Dải /24: bao nhiêu IP khác cùng dải vào web trong kỳ
  const ranges = new Map();
  try {
    for (const r of db.prepare(`SELECT ip FROM sessions WHERE started_at >= ? AND ip LIKE '%.%.%.%' GROUP BY ip`).all(since)) { const k = range24(r.ip); ranges.set(k, (ranges.get(k) || 0) + 1); }
  } catch { /* bỏ qua */ }
  const g = geo ? geo.get(ips) : new Map();
  for (const r of rows) {
    const list = by.get(r.ip) || [];
    // Gộp lý do cùng loại (khác số), hiện câu gốc gần nhất cho dễ đọc
    const all = list.flatMap((x) => parseJ(x.fraud_reasons)).map((t) => String(t).replace(/^[+-]?\d+\s+/, '').trim()).filter(Boolean);
    const sample = new Map(); for (const t of all) sample.set(reasonKey(t), t);
    r.reasons = top(all.map(reasonKey), 3).map((x) => ({ text: sample.get(x.k) || x.k, n: x.n }));
    r.camps = top(list.map((x) => x.camp || (x.gclid ? x.utm_campaign : null)), 2).map((x) => ({ name: x.k, n: x.n }));
    r.keywords = top(list.map((x) => x.kw), 3).map((x) => ({ text: x.k, n: x.n }));
    r.sources = top(list.map((x) => CHANNEL[channelOf(x)] || 'Khác'), 3).map((x) => ({ name: x.k, n: x.n }));
    r.scroll = list.length ? Math.round(list.reduce((a, x) => a + Math.min(100, x.scroll), 0) / list.length) : 0;
    r.acts = list.length ? Math.round(list.reduce((a, x) => a + x.acts, 0) / list.length) : 0;
    const l = leads.get(r.ip); r.lead = l ? { name: l.name || '', phone: l.phone || '', status: l.status, at: l.created_at } : null;
    r.range = { cidr: range24(r.ip), ips: ranges.get(range24(r.ip)) || 1 };
    const x = g.get(r.ip);
    r.geo = x ? { city: x.city, region: x.region, country: x.country, isp: x.isp, asn: x.asn, vpn: !!x.is_vpn, proxy: !!x.is_proxy, hosting: !!x.is_datacenter, tor: !!x.is_tor } : null;
  }
  if (geo) geo.warm(ips.filter((ip) => !g.has(ip)));
}

// ---------- Chi tiết 1 IP (mở rộng dòng) ----------
const UA = (ua) => {
  ua = String(ua || '');
  const browser = /Edg\//.test(ua) ? 'Edge' : /CocCoc|coc_coc/i.test(ua) ? 'Cốc Cốc' : /Zalo/i.test(ua) ? 'Zalo (trình duyệt trong app)' : /FBAN|FBAV|FB_IAB/.test(ua) ? 'Facebook (trong app)' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /Firefox\//.test(ua) ? 'Firefox' : ua ? 'Khác' : 'không rõ';
  const os = /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : ua ? 'Khác' : 'không rõ';
  const bot = /bot|crawl|spider|headless|lighthouse|python|curl|wget|phantom/i.test(ua);
  return { browser, os, bot };
};
export function ipDetail(db, ip, { days = 30, geo = null, now = Date.now() } = {}) {
  days = Math.min(90, Math.max(1, Number(days) || 30));
  const since = now - days * D;
  const list = db.prepare(`SELECT s.*, g.campaign_name camp, g.keyword kw FROM sessions s LEFT JOIN gclid_map g ON g.gclid = s.gclid
    WHERE s.ip = ? AND s.started_at >= ? ORDER BY s.started_at`).all(String(ip), since);
  const hours = Array(24).fill(0), vnH = (ms) => new Date(ms + 7 * 3600_000).getUTCHours();
  for (const x of list) hours[vnH(x.started_at)]++;
  const peak = hours.map((n, h) => ({ h, n })).filter((x) => x.n).sort((a, b) => b.n - a.n).slice(0, 3);
  const days2 = new Set(list.map((x) => new Date(x.started_at + 7 * 3600_000).toISOString().slice(0, 10)));
  const uas = list.map((x) => UA(x.user_agent));
  const path = (u) => { try { return new URL(u).pathname || '/'; } catch { return String(u || '').replace(/^https?:\/\/[^/]+/, '').split('?')[0] || '/'; } };
  const g = geo ? geo.get([String(ip)]).get(String(ip)) : null;
  return {
    ip: String(ip), days, visits: list.length, activeDays: days2.size,
    firstPage: list[0] ? path(list[0].landing_url) : '', landings: top(list.map((x) => path(x.landing_url)), 5).map((x) => ({ path: x.k, n: x.n })),
    pageviews: list.reduce((a, x) => a + (x.pageviews || 0), 0),
    hours, peak, regular: peak.length && days2.size >= 3 && peak[0].n >= Math.max(3, list.length * 0.6),
    browsers: top(uas.map((u) => `${u.browser} · ${u.os}`), 4).map((x) => ({ name: x.k, n: x.n })), uaBot: uas.some((u) => u.bot),
    screens: top(list.map((x) => x.screen), 3).map((x) => ({ name: x.k, n: x.n })),
    timezones: top(list.map((x) => x.timezone), 3).map((x) => ({ name: x.k, n: x.n, foreign: x.k && !/Asia\/(Ho_Chi_Minh|Saigon|Bangkok|Jakarta)/.test(x.k) })),
    languages: top(list.map((x) => x.language), 3).map((x) => ({ name: x.k, n: x.n, foreign: x.k && !/^(vi|en)/i.test(x.k) })),
    keywords: top(list.map((x) => x.kw), 5).map((x) => ({ text: x.k, n: x.n })), camps: top(list.map((x) => x.camp), 3).map((x) => ({ name: x.k, n: x.n })),
    geo: g ? { city: g.city, region: g.region, country: g.country, isp: g.isp, asn: g.asn, vpn: !!g.is_vpn, proxy: !!g.is_proxy, hosting: !!g.is_datacenter, tor: !!g.is_tor } : null,
    geoStatus: geo?.status() || null,
  };
}
