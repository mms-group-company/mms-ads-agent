// Danh sách TOÀN BỘ IP truy cập website (Chống click ảo → Danh sách IP):
// mỗi IP 1 dòng với số lượt vào, click quảng cáo, nghi ảo, điểm cao nhất, thiết bị, thời gian ở lại, chuyển đổi,
// tiền ước tính và trạng thái chặn (Ads Guard / trên Google Ads). Lọc, sắp xếp, tải CSV.
import { FLAG_JOIN, CLICK_KEY, ipToBig, makeCidrMatcher } from './fraud.js';
import { channelOf, CHANNEL } from './channels.js';
import { suspectGroups } from './groups.js';

const D = 86_400_000;
const vnDay = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const AD = '(s.gclid IS NOT NULL OR s.gbraid IS NOT NULL OR s.wbraid IS NOT NULL)';
// Sắp xếp: cột tính được bằng SQL (nhanh) và hướng mặc định khi chưa chọn tăng / giảm
const SQL_COLS = { last: 'last_at', visits: 'visits', ad: 'ad_clicks', suspect: 'suspect', score: 'max_score', conv: 'conv', dwell: 'avg_ms', ip: 'ip', first: 'first_at', pages: 'pageviews' };
const DEF_DIR = { dwell: 'asc', ip: 'asc', place: 'asc', device: 'asc', source: 'asc', camp: 'asc' };
const sqlOrder = (sort, dir) => { const c = SQL_COLS[sort] || 'last_at', d = (dir || DEF_DIR[sort] || 'desc') === 'asc' ? 'ASC' : 'DESC'; return `${c} ${d}${c !== 'ip' ? `, ip ${d}` : ''}`; };
const DEV = { mobile: 'Điện thoại', desktop: 'Máy tính', tablet: 'Máy tính bảng' };

export function ipList(db, { range = null, adv = null, geo = null, expiry = null, days = 7, q = '', filter = 'all', sort = 'last', dir = '', limit = 300, offset = 0, threshold = 60, now = Date.now() } = {}) {
  // Khoảng thời gian giống Google Ads: range = { since, until, from, to } (từ ngày – đến ngày, giờ VN); không có thì N ngày gần nhất
  const R = range && Number.isFinite(range.since) ? range : null;
  days = R ? R.days : Math.min(90, Math.max(1, Number(days) || 7));
  limit = Math.min(5000, Math.max(1, Number(limit) || 300));
  offset = Math.max(0, Number(offset) || 0);
  const since = R ? R.since : now - days * D, until = R ? Math.min(R.until, now + D) : now + D, th = Number(threshold) || 60;
  const dFrom = vnDay(since), dTo = vnDay(Math.min(until, now));
  const where = ['s.started_at BETWEEN ? AND ?', "s.ip IS NOT NULL AND s.ip != ''"], args = [since, until];
  if (q) { where.push('s.ip LIKE ?'); args.push(`%${String(q).trim()}%`); }
  const having = { ad: 'ad_clicks > 0', suspect: 'suspect > 0', clean: 'suspect = 0', conv: 'conv > 0' }[filter] || '';
  // Chuyển đổi theo IP trong kỳ (không tính chuyển đổi bị đánh dấu nghi ảo)
  const convSql = `(SELECT COUNT(*) FROM conversions c WHERE c.ip = s.ip AND c.created_at BETWEEN ${Number(since)} AND ${Number(until)} AND c.suspicious = 0)`;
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
  const A = cleanAdv(adv);
  dir = dir === 'asc' || dir === 'desc' ? dir : '';
  const jsSort = JS_SORTS.has(sort) && !SQL_COLS[sort];
  const inJs = filter === 'blocked' || GEO_FILTERS.has(filter) || !!A || jsSort; // lọc / sắp xếp theo dữ liệu ngoài SQL
  const sql = inJs ? `${full} ORDER BY ${sqlOrder(sort, dir)} LIMIT 20000` : `${full} ORDER BY ${sqlOrder(sort, dir)} LIMIT ? OFFSET ?`;
  let rows = inJs ? db.prepare(sql).all(...args) : db.prepare(sql).all(...args, limit, offset);
  const total = inJs ? null : db.prepare(`SELECT COUNT(*) n, SUM(visits) v, SUM(ad_clicks) a, SUM(suspect) s FROM (${full})`).get(...args);

  // Trạng thái: Ads Guard đã chặn / chờ duyệt / đã bỏ qua; đang chặn trên Google Ads (IP hoặc dải /24 chứa IP)
  const flags = new Map(); try { for (const f of db.prepare('SELECT * FROM ip_flags').all()) flags.set(f.ip, f); } catch { /* chưa có bảng */ }
  const gblocks = googleBlocks(db);
  const inGoogle = (ip) => { const o = gblocks.of(ip); return o.ids.length > 0 || o.account; };
  const cpc = (() => { try { const r = db.prepare('SELECT SUM(cost) c, SUM(clicks) k FROM ads_daily WHERE date BETWEEN ? AND ?').get(dFrom, dTo); return r?.k ? r.c / r.k : 0; } catch { return 0; } })();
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
  // Vị trí IP (đệm ipapi) + ngoài vùng quảng cáo: tính cho MỌI IP trong kỳ để lọc và đếm tổng
  const area = areaChecker(db, since);
  const geoAll = geo ? geoFacts(db, geo, since, area, cpc, until) : null;
  if (filter === 'blocked') rows = rows.filter((r) => r.status.key === 'blocked');
  if (GEO_FILTERS.has(filter)) rows = rows.filter((r) => { const f = geoAll?.byIp.get(r.ip); return f && f[filter]; });
  // Thông số thêm cho các dòng đang trả về (≤ vài trăm IP): lý do, chiến dịch/từ khóa, nguồn, tương tác, lead, dải /24, vị trí/nhà mạng
  let page;
  if (A || jsSort) {
    // Bộ lọc nâng cao / sắp xếp theo thông số mới: tính đủ thông số cho mọi IP (tối đa 20.000) rồi lọc, sắp xếp, cắt trang
    enrich(db, rows, since, geo, area, { flags, expiry, cpc, days, now, gblocks, until });
    if (A) rows = rows.filter((r) => advMatch(r, A));
    if (jsSort) {
      // Cột không có trong SQL: sắp theo giá trị đã tính; ô trống luôn xuống cuối dù tăng hay giảm
      const get = JS_SORTS.get(sort), asc = (dir || DEF_DIR[sort] || 'desc') === 'asc';
      rows.sort((a, b) => { const x = get(a), y = get(b); if (x == null || x === '') return y == null || y === '' ? 0 : 1; if (y == null || y === '') return -1;
        const c = typeof x === 'string' ? x.localeCompare(y, 'vi') : x - y; return (asc ? c : -c) || a.ip.localeCompare(b.ip); });
    }
    page = rows.slice(offset, offset + limit);
  } else {
    page = inJs ? rows.slice(offset, offset + limit) : rows;
    enrich(db, page, since, geo, area, { flags, expiry, cpc, days, now, gblocks, until });
  }
  const geoSum = geoAll ? geoAll.sum : null;
  // (8) Số chỗ chặn IP đã dùng trên Google Ads: mỗi chiến dịch và cấp tài khoản tối đa 500 IP
  const gcap = { synced: gblocks.synced, at: gblocks.at, limit: 500, account: gblocks.account.size,
    camps: [...gblocks.camps.values()].sort((a, b) => b.n - a.n).slice(0, 12).map((c) => ({ name: c.name, n: c.n, full: c.n >= 500, near: c.n >= 450 })) };
  // Gợi ý cho bộ lọc: chiến dịch có click trong kỳ, nguồn
  const options = { camps: (() => { try { return db.prepare('SELECT DISTINCT campaign_name n FROM gclid_map WHERE date BETWEEN ? AND ? AND campaign_name IS NOT NULL ORDER BY 1').all(dFrom, dTo).map((x) => x.n); } catch { return []; } })(),
    adGroups: (() => { try { return db.prepare('SELECT DISTINCT ad_group_name n FROM gclid_map WHERE date BETWEEN ? AND ? AND ad_group_name != \'\' ORDER BY 1 LIMIT 200').all(dFrom, dTo).map((x) => x.n); } catch { return []; } })(),
    sources: Object.values(CHANNEL) };
  if (inJs) {
    const t = { n: rows.length, v: rows.reduce((a, r) => a + r.visits, 0), a: rows.reduce((a, r) => a + r.adClicks, 0), s: rows.reduce((a, r) => a + r.suspect, 0) };
    return { days, from: dFrom, to: dTo, cpc: Math.round(cpc), threshold: th, total: { ips: t.n, visits: t.v, adClicks: t.a, suspect: t.s, cost: A ? rows.reduce((a, r) => a + (r.estCost || 0), 0) : null }, adv: A, options, geoSum, gcap, rows: page, geo: geo?.status() || null };
  }
  return { days, from: dFrom, to: dTo, cpc: Math.round(cpc), threshold: th, total: { ips: total.n || 0, visits: total.v || 0, adClicks: total.a || 0, suspect: total.s || 0 }, options, geoSum, gcap, rows, geo: geo?.status() || null };
}

// ---------- Vị trí IP: ngoài Việt Nam, VPN / proxy / máy chủ, ngoài vùng quảng cáo ----------
const GEO_FILTERS = new Set(['foreign', 'risky', 'outarea', 'mobile4g', 'abuser']);
const norm = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase()
  .replace(/\(.*?\)/g, ' ').replace(/\b(city|province|thanh pho|tinh|tp\.?|capital)\b/g, ' ').replace(/[^a-z0-9]+/g, '');
const MUNI = new Set(['hochiminh', 'hanoi', 'danang', 'haiphong', 'cantho']);
const isVN = (c) => /viet ?nam/i.test(String(c || ''));
// Vùng quảng cáo nhắm của từng chiến dịch: lấy từ "vị trí thật của người bấm" Google trả (trong vùng / ngoài vùng)
function areaChecker(db, since) {
  const by = new Map();
  try {
    const from = new Date(since - 30 * D + 7 * 3600_000).toISOString().slice(0, 10); // thêm 30 ngày để đủ vùng
    for (const r of db.prepare("SELECT campaign_id, dim, key FROM ads_seg_daily WHERE dim IN ('loc_in','loc_out') AND date >= ? AND clicks > 0 GROUP BY 1,2,3").all(from)) {
      let c = by.get(r.campaign_id); if (!c) by.set(r.campaign_id, (c = { inn: new Set(), out: new Set() }));
      (r.dim === 'loc_in' ? c.inn : c.out).add(norm(r.key));
    }
  } catch { /* chưa đồng bộ vị trí */ }
  const match = (set, reg) => [...set].some((k) => k && reg && (k === reg || k.includes(reg) || reg.includes(k)));
  // true = ngoài vùng; null = không đủ dữ liệu
  return (campaignIds, g) => {
    if (!g || !campaignIds.length) return null;
    const reg = norm(g.region || g.city);
    for (const cid of campaignIds) {
      const c = by.get(String(cid)); if (!c) continue;
      if (!isVN(g.country) && !match(c.inn, norm(g.country))) return true;    // chiến dịch nhắm Việt Nam mà click từ nước ngoài
      if (match(c.out, reg) && !match(c.inn, reg)) return true;            // Google cũng ghi click ngoài vùng từ tỉnh này
      // Chiến dịch chỉ nhắm vài tỉnh mà IP ở tỉnh khác. Bỏ qua 5 thành phố trực thuộc TW: Google KHÔNG trả "tỉnh" cho người ở đó
      // (HCM, Hà Nội… không có trong báo cáo theo tỉnh) nên không đối chiếu được — chỉ dựa vào báo cáo "ngoài vùng" của Google ở trên
      if (c.inn.size >= 1 && c.inn.size <= 8 && reg && !MUNI.has(reg) && !match(c.inn, reg)) return true;
    }
    return false;
  };
}
function geoFacts(db, geo, since, area, cpc, until = Date.now() + D) {
  const ads = db.prepare(`SELECT s.ip, COUNT(DISTINCT ${CLICK_KEY()}) ad, GROUP_CONCAT(DISTINCT g.campaign_id) camps FROM sessions s LEFT JOIN gclid_map g ON g.gclid = s.gclid
    WHERE s.started_at BETWEEN ? AND ? AND s.ip IS NOT NULL AND s.ip != '' GROUP BY s.ip`).all(since, until);
  const cache = geo.get(ads.map((r) => r.ip)), byIp = new Map();
  const sum = { checked: 0, foreign: { ips: 0, ad: 0 }, risky: { ips: 0, ad: 0 }, outarea: { ips: 0, ad: 0 }, mobile4g: { ips: 0, ad: 0 }, abuser: { ips: 0, ad: 0 } };
  for (const r of ads) {
    const x = cache.get(r.ip); if (!x) continue;
    sum.checked++;
    const f = { foreign: !!x.country && !isVN(x.country), risky: !!(x.is_vpn || x.is_proxy || x.is_tor || x.is_datacenter), mobile4g: !!x.is_mobile, abuser: !!x.is_abuser,
      outarea: r.ad > 0 && area(String(r.camps || '').split(',').filter(Boolean), x) === true };
    byIp.set(r.ip, f);
    for (const k of Object.keys(f)) if (f[k]) { sum[k].ips++; sum[k].ad += r.ad; }
  }
  for (const k of ['foreign', 'risky', 'outarea', 'mobile4g', 'abuser']) sum[k].cost = Math.round(sum[k].ad * cpc);
  sum.total = ads.length;
  return { byIp, sum };
}

const csvCell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s; return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const vnTime = (ms) => (ms ? new Date(ms + 7 * 3600_000).toISOString().slice(0, 16).replace('T', ' ') : '');
export function ipListCsv(d) {
  const head = ['IP', 'Lượt vào', 'Click quảng cáo', 'Click QC nghi ảo', 'Điểm cao nhất', 'Số thiết bị/trình duyệt', 'Thiết bị', 'Ở lại TB (giây)', 'Số trang xem', 'Chuyển đổi', 'Tiền click QC ước tính (đ)', 'Lần đầu', 'Lần cuối', 'Trạng thái', 'Trình duyệt tự động', 'Lý do nghi ảo', 'Nguồn', 'Chiến dịch', 'Từ khóa', 'Cuộn TB (%)', 'Thao tác TB', 'Lead (tên · SĐT)', 'Dải IP', 'Số IP cùng dải', 'Tỉnh/thành', 'Nhà mạng', 'VPN/Proxy/Máy chủ', 'Quốc gia', 'Ngoài vùng quảng cáo', 'Mạng di động 4G', 'IP có tiền sử lạm dụng', 'Khoảng cách ngắn nhất giữa 2 click QC (giây)', 'Số click QC nhiều nhất trong 10 phút', 'Tiền tính theo', 'Số IP khác cùng thiết bị', 'Nhóm nghi cùng người (điểm)', 'Ngày chặn', 'Người duyệt chặn', 'Tự gỡ chặn từ', 'Loại chuyển đổi', 'Lead: đã chốt / không mua / đã gọi / chưa gọi', 'Giá trị đơn chốt', 'Nhóm quảng cáo', 'Kiểu khớp', 'Mẫu quảng cáo', 'Từ khóa trên link (utm_term)', 'Form: bắt đầu / gửi / bỏ dở', 'Ô bỏ dở', 'Bấm nút liên hệ', 'Cuộc gọi (nghe / nhỡ)', 'Giây gọi', 'Chuyển đổi đã gửi Google', 'Chuyển đổi không gửi / giữ lại', 'Lý do không gửi', 'Đang chặn ở chiến dịch (Google)', 'Chặn cấp tài khoản', 'Ghi đã chặn nhưng Google chưa có'];
  const lines = d.rows.map((r) => [r.ip, r.visits, r.adClicks, r.suspect, r.maxScore, r.visitors, r.devices.join(' / '), r.avgSec, r.pageviews, r.conv, r.estCost, vnTime(r.firstAt), vnTime(r.lastAt), r.status.text, r.bot ? 'Có' : '',
    (r.reasons || []).map((x) => `${x.text} ×${x.n}`).join('; '), (r.sources || []).map((x) => x.name).join('; '), (r.camps || []).map((x) => x.name).join('; '),
    (r.keywords || []).map((x) => x.text).join('; '), r.scroll ?? '', r.acts ?? '', r.lead ? [r.lead.name, r.lead.phone].filter(Boolean).join(' · ') : '',
    r.range?.cidr || '', r.range?.ips || '', r.geo ? [r.geo.city, r.geo.region].filter(Boolean).join(', ') : '', r.geo?.isp || '',
    r.geo ? [r.geo.vpn && 'VPN', r.geo.proxy && 'Proxy', r.geo.tor && 'Tor', r.geo.hosting && 'Máy chủ'].filter(Boolean).join(', ') : '',
    r.geo?.country || '', r.geo?.outArea ? 'Có' : '', r.geo?.mobile ? 'Có' : '', r.geo?.abuser ? 'Có' : '', r.clickGapSec ?? '', r.burst10m || '',
    { all: 'giá click chiến dịch theo ngày', part: 'một phần theo chiến dịch', avg: 'giá click TB tài khoản' }[r.costExact] || '', r.sameDevice?.otherIps || '', r.sameDevice?.group ? r.sameDevice.group.score : '',
    r.block?.at ? vnTime(r.block.at) : '', r.block?.by || '', r.block?.expiry ? vnTime(r.block.expiry.at) : '', (r.convTypes || []).map((c) => `${c.name} ×${c.n}`).join('; '),
    r.leadOutcome ? `${r.leadOutcome.won}/${r.leadOutcome.lost}/${r.leadOutcome.contacted}/${r.leadOutcome.fresh}` : '', r.leadOutcome?.value || '',
    (r.adGroups || []).map((x) => x.name).join('; '), (r.matchTypes || []).map((x) => x.name).join('; '), (r.ads || []).map((x) => x.title || x.id).join('; '), (r.terms || []).map((x) => x.text).join('; '),
    r.form ? `${r.form.start}/${r.form.submit}/${r.form.abandon}` : '', (r.form?.fields || []).map((x) => x.name).join('; '), (r.form?.widgets || []).map((x) => `${x.name} ×${x.n}`).join('; '),
    r.calls ? `${r.calls.n} (${r.calls.answered}/${r.calls.missed})` : '', r.calls?.sec ?? '', r.convUpload?.sent ?? '', r.convUpload ? r.convUpload.skip + r.convUpload.held : '',
    (r.convUpload?.why || []).map((x) => x.text).join('; '), (r.gblock?.camps || []).map((x) => x.name).join('; '), r.gblock?.account ? 'Có' : '', r.gblock?.missing ? 'Có' : ''].map(csvCell).join(','));
  return '﻿' + [head.join(','), ...lines].join('\n');
}

// ---------- Thông số thêm cho từng IP ----------
const geoOut = (x) => ({ city: x.city, region: x.region, country: x.country, isp: x.isp, asn: x.asn, vpn: !!x.is_vpn, proxy: !!x.is_proxy, hosting: !!x.is_datacenter, tor: !!x.is_tor,
  mobile: !!x.is_mobile, abuser: !!x.is_abuser, foreign: !!x.country && !/viet ?nam/i.test(x.country) });
const top = (arr, n = 3) => { const m = new Map(); for (const x of arr) if (x) m.set(x, (m.get(x) || 0) + 1); return [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, c]) => ({ k, n: c })); };
const range24 = (ip) => (ip.includes(':') ? ip.split(':').slice(0, 4).join(':') + '::/64' : ip.split('.').slice(0, 3).join('.') + '.0/24');
const parseJ = (s) => { try { const v = JSON.parse(s || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
// Bỏ phần số cụ thể trong lý do để gộp ("Ở lại 2 giây" + "Ở lại 3 giây" → 1 loại)
const reasonKey = (r) => String(r).replace(/\(.*?\)/g, '').replace(/\d+([.,]\d+)?\s*(giây|lần|%|phút|IP|click|lượt)?/g, '#').replace(/\s+/g, ' ').trim();

// Bảng có thể chưa có ở dự án cũ / chưa bật tính năng
const hasT = (db, t) => { try { return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t); } catch { return false; } };
export const MATCH_VI = { EXACT: 'Chính xác', PHRASE: 'Cụm từ', BROAD: 'Rộng', NEAR_EXACT: 'Gần chính xác', NEAR_PHRASE: 'Gần cụm từ' };
// Giá trị utm_term chưa được Google thay (link quảng cáo để {keyword} nhưng tự gõ tay) → bỏ
const cleanTerm = (t) => { t = String(t || '').trim(); if (!t || /^\{.*\}$/.test(t)) return ''; try { t = decodeURIComponent(t.replace(/\+/g, ' ')); } catch { /* giữ nguyên */ } return t.slice(0, 120); };
// Kết quả gửi chuyển đổi lên Google Ads (cột uploaded_to_ads: 0 chờ, 1 đã gửi, 2 không gửi kèm lý do)
const SKIP_REASON = (e) => String(e || '').replace(/\s+/g, ' ').slice(0, 90) || 'không rõ lý do';
// Ô trạng thái chặn thật trên Google: chiến dịch nào đang loại trừ IP + số chỗ đã dùng / 500 của mỗi chiến dịch
// Google trả IP dạng "1.2.3.4/32", IPv6 "…/128" (viết gọn khác nhau) hoặc dải "/24" → đối chiếu theo giá trị số, dải thì khớp theo mạng
const ipKey = (ip) => { const a = ipToBig(String(ip || '').trim()); return a ? `${a.v}:${a.n}` : ''; };
export function googleBlocks(db) {
  const out = { at: null, camps: new Map(), exact: new Map(), ranges: [], account: new Set(), synced: false };
  const add = (m, k, v) => { if (!m.has(k)) m.set(k, new Set()); m.get(k).add(v); };
  try {
    for (const r of db.prepare('SELECT campaign_id, campaign_name, COUNT(*) n, MAX(seen_at) at FROM ads_ip_blocks GROUP BY 1').all()) { out.camps.set(r.campaign_id, { id: r.campaign_id, name: r.campaign_name, n: r.n }); out.at = Math.max(out.at || 0, r.at || 0); }
    const rng = new Map();
    for (const r of db.prepare('SELECT ip, campaign_id FROM ads_ip_blocks').all()) {
      const [addr, bits] = String(r.ip).split('/'), a = ipToBig(addr); if (!a) continue;
      if (bits === undefined || Number(bits) === (a.v === 4 ? 32 : 128)) add(out.exact, `${a.v}:${a.n}`, r.campaign_id); else add(rng, r.ip, r.campaign_id);
    }
    out.ranges = [...rng].map(([cidr, ids]) => ({ cidr, ids, m: makeCidrMatcher([cidr]) }));
    out.synced = out.camps.size > 0;
  } catch { /* chưa đồng bộ */ }
  try { for (const r of db.prepare('SELECT ip FROM acct_ip_ours').all()) { const k = ipKey(String(r.ip).split('/')[0]); if (k) out.account.add(k); } } catch { /* chưa bật chặn cấp tài khoản */ }
  // Chiến dịch đang chặn IP (đúng IP hoặc dải chứa IP) + có chặn cấp tài khoản không
  out.of = (ip) => {
    const k = ipKey(ip), ids = new Set(out.exact.get(k) || []), via = [];
    for (const r of out.ranges) if (r.m(ip)) { for (const id of r.ids) ids.add(id); via.push(r.cidr); }
    return { ids: [...ids], via, account: !!k && out.account.has(k) };
  };
  return out;
}

function enrich(db, rows, since, geo, area = () => null, ctx = {}) {
  const until = ctx.until || Date.now() + D;
  if (!rows.length) return;
  const ips = rows.map((r) => r.ip), ph = ips.map(() => '?').join(',');
  const sess = db.prepare(`SELECT s.ip, s.fraud_reasons, s.gclid, s.gbraid, s.wbraid, s.utm_source, s.utm_medium, s.referrer, s.landing_url,
      COALESCE(s.max_scroll, 0) scroll, COALESCE(s.mouse_moves, 0) + COALESCE(s.touches, 0) + COALESCE(s.key_presses, 0) + COALESCE(s.clicks, 0) acts,
      g.campaign_name camp, g.campaign_id cid, g.keyword kw, g.date gdate, s.utm_campaign, s.started_at, s.fingerprint, s.visitor_id, ${CLICK_KEY()} ck,
      g.ad_group_name agn, g.match_type mt, s.utm_term term, s.id sid, ${hasT(db, 'gclid_ad') ? 'ga.ad_id' : 'NULL'} adid
    FROM sessions s LEFT JOIN gclid_map g ON g.gclid = s.gclid ${hasT(db, 'gclid_ad') ? 'LEFT JOIN gclid_ad ga ON ga.gclid = s.gclid' : ''} WHERE s.started_at BETWEEN ? AND ? AND s.ip IN (${ph})`).all(since, until, ...ips);
  const by = new Map(); for (const x of sess) { if (!by.has(x.ip)) by.set(x.ip, []); by.get(x.ip).push(x); }
  // Lead đã để lại thông tin từ IP này (mọi thời gian) — tránh chặn nhầm khách
  const leads = new Map();
  try { for (const l of db.prepare(`SELECT ip, name, phone, status, quality, created_at FROM leads WHERE ip IN (${ph}) AND quality != 'spam' ORDER BY created_at DESC`).all(...ips)) if (!leads.has(l.ip)) leads.set(l.ip, l); } catch { /* chưa có bảng */ }
  // Dải /24: bao nhiêu IP khác cùng dải vào web trong kỳ
  const ranges = new Map();
  try {
    for (const r of db.prepare(`SELECT ip FROM sessions WHERE started_at BETWEEN ? AND ? AND ip LIKE '%.%.%.%' GROUP BY ip`).all(since, until)) { const k = range24(r.ip); ranges.set(k, (ranges.get(k) || 0) + 1); }
  } catch { /* bỏ qua */ }
  const g = geo ? geo.get(ips) : new Map();
  // (1) Giá click theo NGÀY + CHIẾN DỊCH (ads_daily) thay cho giá trung bình cả tài khoản
  const cpcDay = new Map(), cpcCamp = new Map();
  try {
    for (const r of db.prepare('SELECT date, campaign_id, SUM(cost) c, SUM(clicks) k FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY 1, 2').all(vnDay(since - 30 * D), vnDay(Math.min(until, Date.now())))) {
      if (r.k) cpcDay.set(`${r.date}|${r.campaign_id}`, r.c / r.k);
      const x = cpcCamp.get(r.campaign_id) || { c: 0, k: 0 }; x.c += r.c || 0; x.k += r.k || 0; cpcCamp.set(r.campaign_id, x);
    }
  } catch { /* chưa có số Google */ }
  const cpcOf = (cid, date) => cpcDay.get(`${date}|${cid}`) ?? (cpcCamp.get(cid)?.k ? cpcCamp.get(cid).c / cpcCamp.get(cid).k : null);
  // (2) Cùng thiết bị / trình duyệt ở IP khác: theo dấu vân tay thiết bị hoặc cookie
  const fps = [...new Set(sess.map((x) => x.fingerprint).filter(Boolean))], vids = [...new Set(sess.map((x) => x.visitor_id).filter(Boolean))];
  const others = new Map(); // khoá fp:/vid: → Set IP
  const addO = (k, ip) => { if (!ip) return; if (!others.has(k)) others.set(k, new Set()); others.get(k).add(ip); };
  try {
    // Dấu vân tay chỉ tính khi đủ "riêng": nhiều máy cùng đời (vd. iPhone cùng model) có thể trùng vân tay → bỏ vân tay có > 3 cookie khác nhau
    for (let i = 0; i < fps.length; i += 400) {
      const part = fps.slice(i, i + 400);
      const common = new Set(db.prepare(`SELECT fingerprint FROM sessions WHERE started_at BETWEEN ? AND ? AND fingerprint IN (${part.map(() => '?').join(',')}) GROUP BY fingerprint HAVING COUNT(DISTINCT visitor_id) > 3`).all(since, until, ...part).map((x) => x.fingerprint));
      for (const x of db.prepare(`SELECT DISTINCT fingerprint, ip FROM sessions WHERE started_at BETWEEN ? AND ? AND fingerprint IN (${part.map(() => '?').join(',')})`).all(since, until, ...part)) if (!common.has(x.fingerprint)) addO('fp:' + x.fingerprint, x.ip);
    }
    for (let i = 0; i < vids.length; i += 400) { const part = vids.slice(i, i + 400); for (const x of db.prepare(`SELECT DISTINCT visitor_id, ip FROM sessions WHERE started_at BETWEEN ? AND ? AND visitor_id IN (${part.map(() => '?').join(',')})`).all(since, until, ...part)) addO('vid:' + x.visitor_id, x.ip); }
  } catch { /* bỏ qua */ }
  let groupOf = new Map();
  try { for (const gr of suspectGroups(db, { days: Math.max(7, Math.min(90, ctx.days || 30)), now: ctx.now || Date.now() }).groups) for (const ip of gr.ips || []) if (!groupOf.has(ip)) groupOf.set(ip, { key: gr.key, score: gr.score, ips: (gr.ips || []).length, clicks: gr.clicks }); } catch { /* chưa đủ dữ liệu */ }
  // (4) Chuyển đổi theo loại + lead (trạng thái, giá trị đơn)
  const convBy = new Map();
  try { for (const c of db.prepare(`SELECT ip, name, COUNT(*) n FROM conversions WHERE ip IN (${ph}) AND created_at BETWEEN ? AND ? AND suspicious = 0 GROUP BY 1, 2`).all(...ips, since, until)) { if (!convBy.has(c.ip)) convBy.set(c.ip, []); convBy.get(c.ip).push({ name: c.name, n: c.n }); } } catch { /* bỏ qua */ }
  const leadsAll = new Map();
  try { for (const l of db.prepare(`SELECT ip, status, quality, value FROM leads WHERE ip IN (${ph}) AND quality != 'spam'`).all(...ips)) { if (!leadsAll.has(l.ip)) leadsAll.set(l.ip, []); leadsAll.get(l.ip).push(l); } } catch { /* bỏ qua */ }
  // (1) Tiêu đề mẫu quảng cáo theo mã mẫu (đồng bộ ở trang Thử nghiệm mẫu QC)
  const adTitle = new Map();
  const adIds = [...new Set(sess.map((x) => x.adid).filter(Boolean))];
  if (adIds.length && hasT(db, 'ad_perf')) { try { for (const a of db.prepare(`SELECT ad_id, headlines FROM ad_perf WHERE ad_id IN (${adIds.map(() => '?').join(',')})`).all(...adIds)) adTitle.set(String(a.ad_id), parseJ(a.headlines)[0] || ''); } catch { /* bỏ qua */ } }
  // (3) Hành vi form / nút liên hệ trong các phiên của IP
  const sidIp = new Map(sess.map((x) => [x.sid, x.ip])), sids = [...sidIp.keys()];
  const forms = new Map(), callsBy = new Map();
  const inSids = (sql, fn) => { for (let i = 0; i < sids.length; i += 500) { const part = sids.slice(i, i + 500); for (const x of db.prepare(sql(part.map(() => '?').join(','))).all(...part)) fn(x); } };
  if (sids.length && hasT(db, 'page_events')) {
    try {
      inSids((ph2) => `SELECT sid, name, form, field, filled FROM page_events WHERE sid IN (${ph2})`, (e) => {
        const ip = sidIp.get(e.sid); let f = forms.get(ip); if (!f) forms.set(ip, (f = { start: 0, submit: 0, abandon: 0, fields: [], widgets: [] }));
        if (e.name === 'form_start') f.start++; else if (e.name === 'form_submit') f.submit++;
        else if (e.name === 'form_abandon') { f.abandon++; if (e.field) f.fields.push(e.field); } else if (e.name === 'widget') f.widgets.push(e.form || 'nút liên hệ');
      });
    } catch { /* bỏ qua */ }
  }
  // (6) Cuộc gọi tổng đài khớp phiên của IP
  if (sids.length && hasT(db, 'calls')) {
    try {
      inSids((ph2) => `SELECT session_id sid, status, duration, started_at FROM calls WHERE session_id IN (${ph2})`, (c) => {
        const ip = sidIp.get(c.sid); let x = callsBy.get(ip); if (!x) callsBy.set(ip, (x = { n: 0, answered: 0, missed: 0, sec: 0, last: 0 }));
        x.n++; if (c.status === 'answered') x.answered++; else if (c.status === 'missed') x.missed++; x.sec += Number(c.duration) || 0; x.last = Math.max(x.last, c.started_at || 0);
      });
    } catch { /* bỏ qua */ }
  }
  // (7) Chuyển đổi của IP đã gửi lên Google Ads chưa
  const upBy = new Map();
  try {
    for (const c of db.prepare(`SELECT ip, gclid, gbraid, wbraid, suspicious, uploaded_to_ads up, upload_error err FROM conversions WHERE ip IN (${ph}) AND created_at BETWEEN ? AND ?`).all(...ips, since, until)) {
      let u = upBy.get(c.ip); if (!u) upBy.set(c.ip, (u = { sent: 0, wait: 0, skip: 0, held: 0, notAds: 0, why: [] }));
      if (c.suspicious) u.held++;
      else if (!(c.gclid || c.gbraid || c.wbraid)) u.notAds++;
      else if (c.up === 1) u.sent++;
      else if (c.up === 2) { u.skip++; u.why.push(SKIP_REASON(c.err)); }
      else { u.wait++; if (c.err) u.why.push(SKIP_REASON(c.err)); }
    }
  } catch { /* bỏ qua */ }
  // (8) Chặn thật trên Google Ads
  const gb = ctx.gblocks || googleBlocks(db);
  for (const r of rows) {
    const list = by.get(r.ip) || [];
    // Gộp lý do cùng loại (khác số), hiện câu gốc gần nhất cho dễ đọc
    const all = list.flatMap((x) => parseJ(x.fraud_reasons)).map((t) => String(t).replace(/^[+-]?\d+\s+/, '').trim()).filter(Boolean);
    const sample = new Map(); for (const t of all) sample.set(reasonKey(t), t);
    r.reasons = top(all.map(reasonKey), 3).map((x) => ({ text: sample.get(x.k) || x.k, n: x.n }));
    r.camps = top(list.map((x) => x.camp || (x.gclid ? x.utm_campaign : null)), 2).map((x) => ({ name: x.k, n: x.n }));
    r.keywords = top(list.map((x) => x.kw), 3).map((x) => ({ text: x.k, n: x.n }));
    r.adGroups = top(list.map((x) => x.agn), 2).map((x) => ({ name: x.k, n: x.n }));
    r.matchTypes = top(list.map((x) => (x.mt ? MATCH_VI[x.mt] || x.mt : null)), 3).map((x) => ({ name: x.k, n: x.n }));
    r.ads = top(list.map((x) => x.adid), 2).map((x) => ({ id: x.k, title: adTitle.get(String(x.k)) || '', n: x.n }));
    // Từ khóa trên link (utm_term) — chỉ hiện khi khác từ khóa Google trả
    const kws = new Set(r.keywords.map((k) => lc(k.text)));
    r.terms = top(list.map((x) => cleanTerm(x.term)).filter((t) => t && !kws.has(lc(t))), 3).map((x) => ({ text: x.k, n: x.n }));
    const fm = forms.get(r.ip);
    r.form = fm ? { start: fm.start, submit: fm.submit, abandon: fm.abandon, fields: top(fm.fields, 3).map((x) => ({ name: x.k, n: x.n })), widgets: top(fm.widgets, 3).map((x) => ({ name: x.k, n: x.n })) } : null;
    r.calls = callsBy.get(r.ip) || null;
    const up = upBy.get(r.ip);
    r.convUpload = up ? { sent: up.sent, wait: up.wait, skip: up.skip, held: up.held, notAds: up.notAds, why: top(up.why, 2).map((x) => ({ text: x.k, n: x.n })) } : null;
    const go = gb.of(r.ip), gc = go.ids;
    r.gblock = { synced: gb.synced, at: gb.at, account: go.account, via: go.via.slice(0, 3),
      camps: gc.map((id) => ({ id, name: gb.camps.get(id)?.name || id, used: gb.camps.get(id)?.n || 0 })).slice(0, 6), nCamps: gc.length,
      // Hệ thống ghi đã chặn nhưng danh sách lấy từ Google chưa có IP này
      missing: gb.synced && ['pushed'].includes(ctx.flags?.get(r.ip)?.status) && !gc.length && !go.account };
    r.sources = top(list.map((x) => CHANNEL[channelOf(x)] || 'Khác'), 3).map((x) => ({ name: x.k, n: x.n }));
    r.scroll = list.length ? Math.round(list.reduce((a, x) => a + Math.min(100, x.scroll), 0) / list.length) : 0;
    r.acts = list.length ? Math.round(list.reduce((a, x) => a + x.acts, 0) / list.length) : 0;
    const l = leads.get(r.ip); r.lead = l ? { name: l.name || '', phone: l.phone || '', status: l.status, at: l.created_at } : null;
    r.range = { cidr: range24(r.ip), ips: ranges.get(range24(r.ip)) || 1 };
    const x = g.get(r.ip);
    r.geo = x ? geoOut(x) : null;
    // Ngoài vùng quảng cáo: tỉnh/thành của IP không nằm trong vùng nhắm của chiến dịch đã bấm
    if (r.geo) r.geo.outArea = area([...new Set(list.map((y) => y.cid).filter(Boolean))], x) === true;
    // Click quảng cáo dồn dập: khoảng cách ngắn nhất giữa 2 click QC và số click nhiều nhất trong 10 phút
    const at = [...new Set(list.filter((y) => y.gclid || y.gbraid || y.wbraid).map((y) => y.started_at))].sort((a2, b2) => a2 - b2);
    let gap = null, burst = at.length ? 1 : 0;
    for (let i = 1; i < at.length; i++) { const d2 = at[i] - at[i - 1]; if (gap == null || d2 < gap) gap = d2; }
    for (let i = 0, j = 0; i < at.length; i++) { while (at[i] - at[j] > 600_000) j++; burst = Math.max(burst, i - j + 1); }
    r.clickGapSec = gap == null ? null : Math.round(gap / 1000); r.burst10m = burst;
    // (1) Tiền click theo giá click thật của chiến dịch trong ngày đó
    const clicks = new Map(); for (const y of list) if (y.ck && !clicks.has(y.ck)) clicks.set(y.ck, y);
    let cost = 0, exact = 0;
    for (const y of clicks.values()) { const v = y.cid ? cpcOf(String(y.cid), y.gdate || new Date(y.started_at + 7 * 3600_000).toISOString().slice(0, 10)) : null; if (v != null) { cost += v; exact++; } else cost += ctx.cpc || 0; }
    if (clicks.size) { r.estCost = Math.round(cost); r.costExact = exact === clicks.size ? 'all' : exact ? 'part' : 'avg'; }
    // (2) Cùng thiết bị ở IP khác
    const keys = new Set(list.flatMap((y) => [y.fingerprint && 'fp:' + y.fingerprint, y.visitor_id && 'vid:' + y.visitor_id].filter(Boolean)));
    // Chỉ tính IP CÙNG LOẠI (v4 với v4, v6 với v6 khác mạng /64): điện thoại thường có cả IPv4 lẫn IPv6 cùng lúc — không phải đổi IP
    const v6 = r.ip.includes(':'), net = (ip) => (ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip);
    const oth = new Set(); for (const k of keys) for (const ip of others.get(k) || []) if (ip !== r.ip && ip.includes(':') === v6 && net(ip) !== net(r.ip)) oth.add(ip);
    r.sameDevice = { otherIps: oth.size, sample: [...oth].slice(0, 5), group: groupOf.get(r.ip) || null };
    // (3) Lịch sử chặn
    const f = ctx.flags?.get(r.ip);
    if (f && f.status !== 'pending') {
      const ex = ctx.expiry, sharedIp = (f.shared || 0) > 0, d0 = f.decided_at || 0, exDays = sharedIp ? ex?.sharedDays : ex?.days;
      let why = []; try { why = JSON.parse(f.reasons || '[]'); } catch { why = f.reasons ? [String(f.reasons)] : []; }
      r.block = { status: f.status, at: d0 || null, by: f.decided_by || (f.auto ? 'Hệ thống tự chặn' : 'duyệt tay'), auto: !!f.auto, score: f.score || 0,
        reasons: why.slice(0, 3).map((x) => String(x).replace(/^[+-]?\d+\s+/, '')), note: f.status === 'push_failed' ? String(f.push_result || '').slice(0, 160) : '',
        expiry: ['pushed', 'approved'].includes(f.status) && exDays && d0 ? { at: d0 + exDays * D, days: exDays, shared: sharedIp } : null };
    }
    // (4) Chuyển đổi theo loại + kết quả lead
    r.convTypes = convBy.get(r.ip) || [];
    const ls = leadsAll.get(r.ip) || [];
    if (ls.length) r.leadOutcome = { n: ls.length, won: ls.filter((l) => l.status === 'won').length, lost: ls.filter((l) => l.status === 'lost').length,
      contacted: ls.filter((l) => l.status === 'contacted').length, fresh: ls.filter((l) => l.status === 'new').length, value: ls.reduce((a, l) => a + (Number(l.value) || 0), 0) };
  }
  // Tra vị trí: ưu tiên IP có click quảng cáo / nghi ảo / bot (IP vào tự nhiên chỉ tra khi bấm Chi tiết) — tiết kiệm lượt tra/ngày
  if (geo) geo.warm(rows.filter((r) => (r.adClicks > 0 || r.suspect > 0 || r.bot) && (!g.has(r.ip) || g.get(r.ip).is_mobile == null)).map((r) => r.ip));
}

// ---------- Chi tiết 1 IP (mở rộng dòng) ----------
const UA = (ua) => {
  ua = String(ua || '');
  const browser = /Edg\//.test(ua) ? 'Edge' : /CocCoc|coc_coc/i.test(ua) ? 'Cốc Cốc' : /Zalo/i.test(ua) ? 'Zalo (trình duyệt trong app)' : /FBAN|FBAV|FB_IAB/.test(ua) ? 'Facebook (trong app)' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /Firefox\//.test(ua) ? 'Firefox' : ua ? 'Khác' : 'không rõ';
  const os = /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : ua ? 'Khác' : 'không rõ';
  const bot = /bot|crawl|spider|headless|lighthouse|python|curl|wget|phantom/i.test(ua);
  return { browser, os, bot };
};
export async function ipDetail(db, ip, { range = null, days = 30, geo = null, threshold = 60, now = Date.now() } = {}) {
  // Bấm Chi tiết: IP chưa có vị trí thì tra ngay (1 lượt)
  if (geo && !geo.get([String(ip)]).get(String(ip))?.checked_at) { try { await geo.lookup([String(ip)]); } catch { /* bỏ qua */ } }
  const R = range && Number.isFinite(range.since) ? range : null;
  days = R ? R.days : Math.min(90, Math.max(1, Number(days) || 30));
  const since = R ? R.since : now - days * D, until = R ? Math.min(R.until, now + D) : now + D;
  const list = db.prepare(`SELECT s.*, g.campaign_name camp, g.keyword kw, g.ad_group_name agn, g.match_type mt FROM sessions s LEFT JOIN gclid_map g ON g.gclid = s.gclid
    WHERE s.ip = ? AND s.started_at BETWEEN ? AND ? ORDER BY s.started_at`).all(String(ip), since, until);
  const hours = Array(24).fill(0), vnH = (ms) => new Date(ms + 7 * 3600_000).getUTCHours();
  for (const x of list) hours[vnH(x.started_at)]++;
  const peak = hours.map((n, h) => ({ h, n })).filter((x) => x.n).sort((a, b) => b.n - a.n).slice(0, 3);
  const days2 = new Set(list.map((x) => new Date(x.started_at + 7 * 3600_000).toISOString().slice(0, 10)));
  const uas = list.map((x) => UA(x.user_agent));
  const path = (u) => { try { return new URL(u).pathname || '/'; } catch { return String(u || '').replace(/^https?:\/\/[^/]+/, '').split('?')[0] || '/'; } };
  const g = geo ? geo.get([String(ip)]).get(String(ip)) : null;
  // (5) Diễn biến theo ngày: lượt vào, click QC, click QC nghi ảo
  const th = Number(threshold) || 60, dayMap = new Map(), vnD = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
  for (const x of list) {
    const k = vnD(x.started_at); let o = dayMap.get(k); if (!o) dayMap.set(k, (o = { date: k, visits: 0, ad: new Set(), sus: new Set() }));
    o.visits++; const ck = x.gclid || x.gbraid || x.wbraid; if (ck) { o.ad.add(ck); if ((x.fraud_score || 0) >= th) o.sus.add(ck); }
  }
  const daily = [];
  if (list.length) for (let t = Date.parse(vnD(R ? since : list[0].started_at)), end = Date.parse(vnD(Math.min(until, now))); t <= end; t += D) { const k = new Date(t).toISOString().slice(0, 10), o = dayMap.get(k); daily.push({ date: k, visits: o?.visits || 0, ad: o?.ad.size || 0, suspect: o?.sus.size || 0 }); }
  // (4) Từng phiên gần nhất: trang đã xem + thời gian từng trang, form, chuyển đổi, cuộc gọi
  const recent = list.slice(-30).reverse(), ids = recent.map((x) => x.id), ph = ids.map(() => '?').join(',');
  const pagesBy = new Map(), evBy = new Map(), convS = new Map(), callS = new Map();
  const push = (m, k, v) => { if (!m.has(k)) m.set(k, []); m.get(k).push(v); };
  if (ids.length) {
    try { for (const r of db.prepare(`SELECT sid, url, duration_ms, max_scroll FROM pages WHERE sid IN (${ph}) ORDER BY rowid`).all(...ids)) push(pagesBy, r.sid, { path: path(r.url), sec: Math.round(Math.min(r.duration_ms || 0, 1800000) / 1000), scroll: r.max_scroll || 0 }); } catch { /* bỏ qua */ }
    if (hasT(db, 'page_events')) try { for (const r of db.prepare(`SELECT sid, name, form, field FROM page_events WHERE sid IN (${ph}) ORDER BY at`).all(...ids)) push(evBy, r.sid, { name: r.name, form: r.form || '', field: r.field || '' }); } catch { /* bỏ qua */ }
    try { for (const r of db.prepare(`SELECT session_id sid, name, suspicious, uploaded_to_ads up, upload_error err, gclid FROM conversions WHERE session_id IN (${ph})`).all(...ids)) push(convS, r.sid, { name: r.name, held: !!r.suspicious, up: r.up, err: r.err ? SKIP_REASON(r.err) : '', ads: !!r.gclid }); } catch { /* bỏ qua */ }
    if (hasT(db, 'calls')) try { for (const r of db.prepare(`SELECT session_id sid, status, duration FROM calls WHERE session_id IN (${ph})`).all(...ids)) push(callS, r.sid, { status: r.status, sec: r.duration || 0 }); } catch { /* bỏ qua */ }
  }
  const sessions = recent.map((x) => ({ at: x.started_at, ad: !!(x.gclid || x.gbraid || x.wbraid), camp: x.camp || '', kw: x.kw || '', adGroup: x.agn || '', match: x.mt ? MATCH_VI[x.mt] || x.mt : '',
    term: cleanTerm(x.utm_term), score: x.fraud_score || 0, sec: Math.round(Math.min(x.duration_ms || 0, 1800000) / 1000), scroll: x.max_scroll || 0, device: DEV[x.device] || x.device || '',
    landing: path(x.landing_url), pages: (pagesBy.get(x.id) || []).slice(0, 15), events: (evBy.get(x.id) || []).slice(0, 12), conv: convS.get(x.id) || [], calls: callS.get(x.id) || [] }));
  return {
    ip: String(ip), days, from: vnDay(since), to: vnDay(Math.min(until, now)), visits: list.length, activeDays: days2.size,
    firstPage: list[0] ? path(list[0].landing_url) : '', landings: top(list.map((x) => path(x.landing_url)), 5).map((x) => ({ path: x.k, n: x.n })),
    pageviews: list.reduce((a, x) => a + (x.pageviews || 0), 0),
    hours, peak, regular: peak.length && days2.size >= 3 && peak[0].n >= Math.max(3, list.length * 0.6),
    browsers: top(uas.map((u) => `${u.browser} · ${u.os}`), 4).map((x) => ({ name: x.k, n: x.n })), uaBot: uas.some((u) => u.bot),
    screens: top(list.map((x) => x.screen), 3).map((x) => ({ name: x.k, n: x.n })),
    timezones: top(list.map((x) => x.timezone), 3).map((x) => ({ name: x.k, n: x.n, foreign: x.k && !/Asia\/(Ho_Chi_Minh|Saigon|Bangkok|Jakarta)/.test(x.k) })),
    languages: top(list.map((x) => x.language), 3).map((x) => ({ name: x.k, n: x.n, foreign: x.k && !/^(vi|en)/i.test(x.k) })),
    keywords: top(list.map((x) => x.kw), 5).map((x) => ({ text: x.k, n: x.n })), camps: top(list.map((x) => x.camp), 3).map((x) => ({ name: x.k, n: x.n })),
    geo: g ? geoOut(g) : null, daily, sessions, more: Math.max(0, list.length - recent.length),
    geoStatus: geo?.status() || null,
  };
}

// ---------- Bộ lọc nâng cao: kết hợp nhiều điều kiện (VÀ) trên mọi thông số ----------
// Giá trị để sắp xếp các cột không tính được bằng SQL
const JS_SORTS = new Map([
  ['cost', (r) => r.estCost || 0], ['burst', (r) => (r.burst10m || 0) * 1e7 - Math.min(r.clickGapSec ?? 9e6, 9e6)],
  ['same', (r) => r.sameDevice?.otherIps || 0], ['range', (r) => r.range?.ips || 0],
  ['reason', (r) => (r.reasons || []).reduce((a, x) => a + x.n, 0)], ['source', (r) => r.sources?.[0]?.name || ''],
  ['camp', (r) => r.camps?.[0]?.name || ''], ['device', (r) => r.devices.join(', ')], ['interact', (r) => r.acts ?? 0], ['scroll', (r) => r.scroll ?? 0],
  ['place', (r) => (r.geo ? [r.geo.region || r.geo.city, r.geo.country].filter(Boolean).join(', ') : '')], ['gap', (r) => r.clickGapSec],
]);
const NUMS = ['minVisits', 'minAd', 'minSuspect', 'minScore', 'minAvgSec', 'maxAvgSec', 'maxScroll', 'maxActs', 'minCost', 'minBurst', 'maxGapSec', 'minSameIps', 'minRangeIps', 'minConv'];
const TEXTS = ['camp', 'kw', 'reason', 'place', 'isp', 'source', 'adgroup', 'match'];
const FLAGS = ['vpn', 'proxy', 'tor', 'hosting', 'mobile4g', 'abuser', 'outarea', 'foreign', 'vn', 'bot', 'shared', 'lead', 'nolead', 'group', 'noconv', 'nogeo', 'formstart', 'formabandon', 'formnosubmit', 'called', 'gblocked', 'gmissing', 'gaccount', 'convheld', 'convsent'];
const lc = (x) => String(x || '').normalize('NFC').toLowerCase();
function cleanAdv(a) {
  if (!a || typeof a !== 'object') return null;
  const o = {};
  for (const k of NUMS) if (a[k] !== undefined && a[k] !== '' && Number.isFinite(Number(a[k]))) o[k] = Number(a[k]);
  for (const k of TEXTS) if (a[k]) o[k] = lc(String(a[k]).slice(0, 100)).trim();
  if (['mobile', 'desktop', 'tablet'].includes(a.device)) o.device = a.device;
  if (['none', 'blocked', 'pending', 'allowed', 'error'].includes(a.status)) o.status = a.status;
  const fl = (Array.isArray(a.flags) ? a.flags : String(a.flags || '').split(',')).map((x) => x.trim()).filter((x) => FLAGS.includes(x));
  if (fl.length) o.flags = [...new Set(fl)];
  return Object.keys(o).length ? o : null;
}
const DEVK = { mobile: 'Điện thoại', desktop: 'Máy tính', tablet: 'Máy tính bảng' };
function advMatch(r, A) {
  const n = (k, v, cmp) => A[k] === undefined || cmp(v ?? 0, A[k]);
  const ge = (v, x) => v >= x, le = (v, x) => v <= x;
  if (!(n('minVisits', r.visits, ge) && n('minAd', r.adClicks, ge) && n('minSuspect', r.suspect, ge) && n('minScore', r.maxScore, ge)
    && n('minAvgSec', r.avgSec, ge) && n('maxAvgSec', r.avgSec, le) && n('maxScroll', r.scroll, le) && n('maxActs', r.acts, le)
    && n('minCost', r.estCost, ge) && n('minBurst', r.burst10m, ge) && n('minSameIps', r.sameDevice?.otherIps, ge)
    && n('minRangeIps', r.range?.ips, ge) && n('minConv', r.conv, ge))) return false;
  if (A.maxGapSec !== undefined && !(r.clickGapSec != null && r.clickGapSec <= A.maxGapSec)) return false;
  if (A.device && !r.devices.includes(DEVK[A.device])) return false;
  if (A.status && r.status.key !== A.status) return false;
  const has = (arr, q) => (arr || []).some((x) => lc(x).includes(q));
  if (A.camp && !has((r.camps || []).map((x) => x.name), A.camp)) return false;
  if (A.kw && !has((r.keywords || []).map((x) => x.text), A.kw)) return false;
  if (A.reason && !has((r.reasons || []).map((x) => x.text), A.reason)) return false;
  if (A.source && !has((r.sources || []).map((x) => x.name), A.source)) return false;
  if (A.place && !(r.geo && has([r.geo.city, r.geo.region, r.geo.country], A.place))) return false;
  if (A.isp && !(r.geo && has([r.geo.isp, r.geo.asn], A.isp))) return false;
  if (A.adgroup && !has((r.adGroups || []).map((x) => x.name), A.adgroup)) return false;
  if (A.match && !has((r.matchTypes || []).map((x) => x.name), A.match)) return false;
  for (const f of A.flags || []) {
    const g = r.geo || {};
    const ok = { vpn: g.vpn, proxy: g.proxy, tor: g.tor, hosting: g.hosting, mobile4g: g.mobile, abuser: g.abuser, outarea: g.outArea, foreign: g.foreign, vn: r.geo && !g.foreign,
      bot: r.bot, shared: r.shared > 0, lead: !!r.lead, nolead: !r.lead, group: !!r.sameDevice?.group, noconv: !r.conv, nogeo: !r.geo,
      formstart: (r.form?.start || 0) > 0, formabandon: (r.form?.abandon || 0) > 0, formnosubmit: (r.form?.start || 0) > 0 && !r.form?.submit, called: (r.calls?.n || 0) > 0,
      gblocked: (r.gblock?.nCamps || 0) > 0 || !!r.gblock?.account, gmissing: !!r.gblock?.missing, gaccount: !!r.gblock?.account,
      convheld: (r.convUpload?.held || 0) + (r.convUpload?.skip || 0) > 0, convsent: (r.convUpload?.sent || 0) > 0 }[f];
    if (!ok) return false;
  }
  return true;
}
