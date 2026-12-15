// Danh sách TOÀN BỘ IP truy cập website (Chống click ảo → Danh sách IP):
// mỗi IP 1 dòng với số lượt vào, click quảng cáo, nghi ảo, điểm cao nhất, thiết bị, thời gian ở lại, chuyển đổi,
// tiền ước tính và trạng thái chặn (Ads Guard / trên Google Ads). Lọc, sắp xếp, tải CSV.
import { FLAG_JOIN, CLICK_KEY } from './fraud.js';

const D = 86_400_000;
const AD = '(s.gclid IS NOT NULL OR s.gbraid IS NOT NULL OR s.wbraid IS NOT NULL)';
const SORTS = {
  last: 'last_at DESC', visits: 'visits DESC', ad: 'ad_clicks DESC', suspect: 'suspect DESC, max_score DESC',
  score: 'max_score DESC', conv: 'conv DESC', cost: 'ad_clicks DESC',
};
const DEV = { mobile: 'Điện thoại', desktop: 'Máy tính', tablet: 'Máy tính bảng' };

export function ipList(db, { days = 7, q = '', filter = 'all', sort = 'last', limit = 300, offset = 0, threshold = 60, now = Date.now() } = {}) {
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
  if (filter === 'blocked') {
    rows = rows.filter((r) => r.status.key === 'blocked');
    const t = { n: rows.length, v: rows.reduce((a, r) => a + r.visits, 0), a: rows.reduce((a, r) => a + r.adClicks, 0), s: rows.reduce((a, r) => a + r.suspect, 0) };
    rows.sort((a, b) => b.lastAt - a.lastAt);
    return { days, cpc: Math.round(cpc), threshold: th, total: { ips: t.n, visits: t.v, adClicks: t.a, suspect: t.s }, rows: rows.slice(offset, offset + limit) };
  }
  return { days, cpc: Math.round(cpc), threshold: th, total: { ips: total.n || 0, visits: total.v || 0, adClicks: total.a || 0, suspect: total.s || 0 }, rows };
}

const csvCell = (v) => { const s = String(v ?? ''); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const vnTime = (ms) => (ms ? new Date(ms + 7 * 3600_000).toISOString().slice(0, 16).replace('T', ' ') : '');
export function ipListCsv(d) {
  const head = ['IP', 'Lượt vào', 'Click quảng cáo', 'Click QC nghi ảo', 'Điểm cao nhất', 'Số thiết bị/trình duyệt', 'Thiết bị', 'Ở lại TB (giây)', 'Số trang xem', 'Chuyển đổi', 'Tiền click QC ước tính (đ)', 'Lần đầu', 'Lần cuối', 'Trạng thái', 'Trình duyệt tự động'];
  const lines = d.rows.map((r) => [r.ip, r.visits, r.adClicks, r.suspect, r.maxScore, r.visitors, r.devices.join(' / '), r.avgSec, r.pageviews, r.conv, r.estCost, vnTime(r.firstAt), vnTime(r.lastAt), r.status.text, r.bot ? 'Có' : ''].map(csvCell).join(','));
  return '﻿' + [head.join(','), ...lines].join('\n');
}
