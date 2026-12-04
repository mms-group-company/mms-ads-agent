// Phân tích đối thủ.
// - Google CHƯA cho lấy "Thông tin chi tiết về phiên đấu giá" (Auction insights) qua API/Script → Sếp tải báo cáo CSV
//   từ Google Ads rồi tải lên đây; hệ thống lưu theo kỳ, so sánh, phát hiện đối thủ mới / tăng mạnh.
// - Tự động (qua Script/API): tỷ lệ hiển thị của mình, phần mất do xếp hạng (đối thủ trả giá cao hơn) / do ngân sách.
const DAY = 86400_000;
const vnDate = (ms = Date.now()) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const pp = (x) => (x === null || x === undefined ? '–' : `${Math.round(x * 100)}%`);
export const ME = '__me__';

// ---------- Đọc file CSV tải từ Google Ads ----------
export function decodeFile(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString('utf16le');
  if (buf[0] === 0xfe && buf[1] === 0xff) { const b = Buffer.from(buf.subarray(2)); b.swap16(); return b.toString('utf16le'); }
  const s = buf.toString('utf8');
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

function splitLine(line, sep) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true;
    else if (c === sep) { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out.map((x) => x.trim());
}

// "45,67%", "45.67 %", "< 10%", "--" → 0–1 hoặc null
export function parsePct(v) {
  const s = String(v ?? '').trim();
  if (!s || /^[-–—]+$/.test(s) || /^n\/?a$/i.test(s)) return null;
  if (/^<\s*10/.test(s)) return 0.05;
  const n = Number(s.replace('%', '').replace(/\s/g, '').replace(',', '.'));
  if (!Number.isFinite(n)) return null;
  return s.includes('%') || n > 1 ? n / 100 : n;
}

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const two = (n) => String(n).padStart(2, '0');
// Một ngày theo nhiều kiểu Google Ads xuất: 2026-11-01, 01/11/2026, Nov 1, 2026, 1 thg 11, 2026, 1 tháng 11, 2026
export function parseDate(s) {
  const t = String(s || '').trim().toLowerCase();
  let m;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t))) return `${m[1]}-${two(m[2])}-${two(m[3])}`;
  if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(t))) return `${m[3]}-${two(m[2])}-${two(m[1])}`;
  if ((m = /^(\d{1,2})\s*(?:thg|tháng|th)\.?\s*(\d{1,2}),?\s*(\d{4})/.exec(t))) return `${m[3]}-${two(m[2])}-${two(m[1])}`;
  if ((m = /^([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})/.exec(t)) && MONTHS[m[1]]) return `${m[3]}-${two(MONTHS[m[1]])}-${two(m[2])}`;
  if ((m = /^(\d{1,2})\s+([a-z]{3})[a-z]*\.?,?\s+(\d{4})/.exec(t)) && MONTHS[m[2]]) return `${m[3]}-${two(MONTHS[m[2]])}-${two(m[1])}`;
  return null;
}
export function parseRange(line) {
  const parts = String(line || '').split(/\s+[-–—]\s+|\s+đến\s+|\s+to\s+/i);
  if (parts.length !== 2) return null;
  const a = parseDate(parts[0]), b = parseDate(parts[1]);
  return a && b && a <= b ? { from: a, to: b } : null;
}

const COLS = [
  ['domain', /domain|tên miền|hiển thị url|display url/i],
  ['abs_top', /abs\.?\s*top|absolute top|tuyệt đối|đầu tiên/i],
  ['top_of_page', /top of page|đầu trang/i],
  ['overlap_rate', /overlap|trùng lặp|chồng chéo/i],
  ['position_above', /position above|vị trí cao hơn|vị trí trên/i],
  ['outranking', /outranking|xếp hạng cao hơn|thứ hạng cao hơn/i],
  ['impression_share', /impr|hiển thị/i],
];
const TIME_COL = /^(day|week|month|quarter|year|ngày|tuần|tháng|quý|năm)$/i;
const SCOPE_COL = /^(campaign|ad group|chiến dịch|nhóm quảng cáo)$/i;

export function parseAuctionCsv(text) {
  const lines = String(text).split(/\r?\n/).filter((l) => l.trim());
  const hi = lines.findIndex((l) => /domain|tên miền/i.test(l) && /(impr|hiển thị)/i.test(l));
  if (hi < 0) throw new Error('Không nhận ra file. Hãy tải đúng báo cáo "Thông tin chi tiết về phiên đấu giá" (Auction insights) dạng CSV từ Google Ads.');
  const sep = lines[hi].includes('\t') ? '\t' : lines[hi].split(';').length > lines[hi].split(',').length ? ';' : ',';
  const head = splitLine(lines[hi], sep);
  const idx = {};
  head.forEach((h, i) => {
    if (TIME_COL.test(h)) { idx.time = i; idx.timeKind = h.toLowerCase(); return; }
    if (SCOPE_COL.test(h)) { idx.scope = i; return; }
    const c = COLS.find(([k, re]) => idx[k] === undefined && re.test(h));
    if (c) idx[c[0]] = i;
  });
  if (idx.domain === undefined || idx.impression_share === undefined) throw new Error('File thiếu cột "Tên miền URL hiển thị" hoặc "Tỷ lệ hiển thị".');
  let range = null;
  for (const l of lines.slice(0, hi)) { const t = l.replace(/^"|"$/g, ''); range = parseRange(t.split(sep)[0]) || parseRange(t.replace(/"/g, '')) || range; }
  const rows = [];
  for (const l of lines.slice(hi + 1)) {
    const c = splitLine(l, sep);
    const dom = c[idx.domain];
    if (!dom || /^(total|tổng)/i.test(dom)) continue;
    const row = { domain: /^(you|bạn)$/i.test(dom) ? ME : dom.toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, ''), scope: idx.scope !== undefined ? c[idx.scope] || '' : '' };
    for (const k of ['impression_share', 'overlap_rate', 'position_above', 'top_of_page', 'abs_top', 'outranking']) row[k] = idx[k] !== undefined ? parsePct(c[idx[k]]) : null;
    if (idx.time !== undefined) {
      const d = parseDate(c[idx.time]);
      if (!d) throw new Error(`Không đọc được ngày "${c[idx.time]}". Hãy tải báo cáo không chia theo thời gian, hoặc chia theo ngày/tuần/tháng dạng ngày.`);
      row.from = d; row.to = endOf(d, idx.timeKind);
    }
    rows.push(row);
  }
  if (!rows.length) throw new Error('File không có dòng dữ liệu nào.');
  return { rows, range, segmented: idx.time !== undefined };
}
function endOf(d, kind) {
  const t = Date.parse(d + 'T00:00:00Z');
  if (/week|tuần/.test(kind)) return new Date(t + 6 * DAY).toISOString().slice(0, 10);
  if (/month|tháng/.test(kind)) { const x = new Date(t); return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).toISOString().slice(0, 10); }
  if (/quarter|quý/.test(kind)) { const x = new Date(t); return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 3, 0)).toISOString().slice(0, 10); }
  if (/year|năm/.test(kind)) return `${d.slice(0, 4)}-12-31`;
  return d;
}

export function makeCompetitors({ db, send = null, dashUrl = () => '' }) {
  function importCsv(buf, { from, to } = {}, now = Date.now()) {
    const { rows, range, segmented } = parseAuctionCsv(decodeFile(buf));
    const f = from || range?.from, t = to || range?.to;
    if (!segmented && (!f || !t)) throw new Error('Không đọc được khoảng thời gian trong file — hãy chọn "Từ ngày" và "Đến ngày" của báo cáo.');
    if (!segmented && !(/^\d{4}-\d{2}-\d{2}$/.test(f) && /^\d{4}-\d{2}-\d{2}$/.test(t) && f <= t)) throw new Error('Khoảng thời gian không hợp lệ');
    const st = db.prepare('INSERT OR REPLACE INTO auction_insights VALUES (?,?,?,?,?,?,?,?,?,?,?)');
    const periods = new Set();
    db.exec('BEGIN');
    try {
      for (const r of rows) {
        const ps = r.from || f, pe = r.to || t;
        if (!periods.has(`${ps}|${pe}|${r.scope}`)) { db.prepare('DELETE FROM auction_insights WHERE period_start = ? AND period_end = ? AND scope = ?').run(ps, pe, r.scope); periods.add(`${ps}|${pe}|${r.scope}`); }
        st.run(ps, pe, r.scope, r.domain.slice(0, 200), r.impression_share, r.overlap_rate, r.position_above, r.top_of_page, r.abs_top, r.outranking, now);
      }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    const a = analysis('');
    return { rows: rows.length, periods: periods.size, alerts: a.alerts };
  }

  function scopes() { return db.prepare('SELECT DISTINCT scope FROM auction_insights ORDER BY scope').all().map((r) => r.scope); }

  function analysis(scope = null) {
    const all = scopes();
    if (scope === null || !all.includes(scope)) scope = all.includes('') ? '' : (all[0] ?? '');
    const periods = db.prepare('SELECT period_start, period_end, MAX(uploaded_at) at FROM auction_insights WHERE scope = ? GROUP BY 1, 2 ORDER BY period_end, period_start').all(scope);
    const latest = periods[periods.length - 1];
    // Kỳ trước: kỳ gần nhất kết thúc trước khi kỳ mới nhất bắt đầu
    const prev = latest ? [...periods].reverse().find((p) => p.period_end < latest.period_start) : null;
    const rowsOf = (p) => (p ? db.prepare('SELECT * FROM auction_insights WHERE scope = ? AND period_start = ? AND period_end = ?').all(scope, p.period_start, p.period_end) : []);
    const cur = rowsOf(latest), old = new Map(rowsOf(prev).map((r) => [r.domain, r]));
    const competitors = cur.map((r) => {
      const o = old.get(r.domain);
      return { ...r, prevIs: o?.impression_share ?? null, delta: o && r.impression_share !== null && o.impression_share !== null ? r.impression_share - o.impression_share : null, isNew: !!prev && !o && r.domain !== ME };
    }).sort((a, b) => (a.domain === ME ? -1 : b.domain === ME ? 1 : (b.impression_share ?? 0) - (a.impression_share ?? 0)));

    const alerts = [];
    const me = competitors.find((c) => c.domain === ME);
    for (const c of competitors) {
      if (c.domain === ME) continue;
      if (c.isNew && (c.impression_share ?? 0) >= 0.1) alerts.push({ level: 'critical', domain: c.domain, msg: `Đối thủ mới vào đấu giá: ${c.domain} — tỷ lệ hiển thị ${pp(c.impression_share)}` });
      else if (c.delta !== null && c.delta >= 0.1) alerts.push({ level: 'critical', domain: c.domain, msg: `${c.domain} tăng mạnh: tỷ lệ hiển thị ${pp(c.prevIs)} → ${pp(c.impression_share)}` });
      if ((c.position_above ?? 0) >= 0.5 && (c.overlap_rate ?? 0) >= 0.2) alerts.push({ level: 'warning', domain: c.domain, msg: `${c.domain} hiển thị phía trên Sếp ${pp(c.position_above)} số lần cùng xuất hiện` });
    }
    if (me && me.delta !== null && me.delta <= -0.1) alerts.push({ level: 'critical', domain: ME, msg: `Tỷ lệ hiển thị của Sếp giảm ${pp(me.prevIs)} → ${pp(me.impression_share)}` });

    // Xu hướng: tỷ lệ hiển thị theo kỳ của 6 đối thủ lớn nhất + của mình
    const top = [ME, ...competitors.filter((c) => c.domain !== ME).slice(0, 6).map((c) => c.domain)];
    const trend = periods.slice(-12).map((p) => {
      const m = new Map(rowsOf(p).map((r) => [r.domain, r.impression_share]));
      return { label: `${p.period_start.slice(5).split('-').reverse().join('/')}–${p.period_end.slice(5).split('-').reverse().join('/')}`, values: Object.fromEntries(top.map((d) => [d, m.get(d) ?? null])) };
    });
    return { scope, scopes: all, latest, prev, periods: periods.map((p) => ({ ...p })), competitors, alerts, trend, domains: top, pressure: pressure() };
  }

  // Mức cạnh tranh của chính mình (tự động): 7 ngày gần nhất so với 7 ngày trước, chiến dịch Search
  function pressure(now = Date.now()) {
    const ranges = [[vnDate(now - 7 * DAY), vnDate(now - DAY)], [vnDate(now - 14 * DAY), vnDate(now - 8 * DAY)]];
    const agg = ([a, b]) => db.prepare(`SELECT i.campaign_id, MAX(d.campaign_name) name, SUM(i.impressions) imp,
        SUM(i.search_is * i.impressions) / NULLIF(SUM(CASE WHEN i.search_is IS NOT NULL THEN i.impressions END), 0) is_,
        SUM(i.rank_lost * i.impressions) / NULLIF(SUM(CASE WHEN i.rank_lost IS NOT NULL THEN i.impressions END), 0) rank,
        SUM(i.budget_lost * i.impressions) / NULLIF(SUM(CASE WHEN i.budget_lost IS NOT NULL THEN i.impressions END), 0) budget,
        SUM(i.top_is * i.impressions) / NULLIF(SUM(CASE WHEN i.top_is IS NOT NULL THEN i.impressions END), 0) top,
        SUM(d.cost) cost, SUM(d.clicks) clicks
      FROM ads_is_daily i LEFT JOIN ads_daily d ON d.date = i.date AND d.campaign_id = i.campaign_id
      WHERE i.date BETWEEN ? AND ? GROUP BY i.campaign_id`).all(a, b);
    const cur = agg(ranges[0]), old = new Map(agg(ranges[1]).map((r) => [r.campaign_id, r]));
    return cur.map((r) => {
      const o = old.get(r.campaign_id) || {};
      const cpc = r.clicks ? r.cost / r.clicks : null, cpcOld = o.clicks ? o.cost / o.clicks : null;
      const signals = [];
      if (r.rank !== null && o.rank !== null && o.rank !== undefined && r.rank - o.rank >= 0.1) signals.push(`Mất hiển thị do xếp hạng tăng ${pp(o.rank)} → ${pp(r.rank)}: đối thủ đang trả giá cao hơn hoặc quảng cáo tốt hơn`);
      if (cpc && cpcOld && cpc / cpcOld >= 1.25 && r.clicks >= 20) signals.push(`CPC tăng ${Math.round((cpc / cpcOld - 1) * 100)}%: cạnh tranh giá thầu tăng`);
      if (r.budget !== null && r.budget >= 0.2) signals.push(`Mất ${pp(r.budget)} hiển thị do hết ngân sách`);
      return { campaign_id: r.campaign_id, name: r.name || r.campaign_id, impressions: r.imp, is: r.is_, rank: r.rank, budget: r.budget, top: r.top,
        prevIs: o.is_ ?? null, prevRank: o.rank ?? null, cpc, cpcOld, signals };
    }).sort((a, b) => (b.impressions || 0) - (a.impressions || 0));
  }

  function remove(period_start, period_end, scope = '') {
    return db.prepare('DELETE FROM auction_insights WHERE period_start = ? AND period_end = ? AND scope = ?').run(period_start, period_end, scope).changes;
  }

  const once = (key) => {
    if (db.prepare('SELECT 1 FROM alerts_sent WHERE key = ?').get(key)) return false;
    db.prepare('INSERT INTO alerts_sent (key, at) VALUES (?,?)').run(key, Date.now());
    return true;
  };
  const link = () => (dashUrl() ? `\n<a href="${esc(dashUrl())}/optimize#doi-thu">Xem phân tích đối thủ</a>` : '');

  async function notifyImport(alerts) {
    if (!send || !alerts.length) return;
    await send(`🥊 <b>Đối thủ trên Google Ads</b>\n${alerts.slice(0, 8).map((a) => `${a.level === 'critical' ? '🔴' : '🟡'} ${esc(a.msg)}`).join('\n')}${link()}`);
  }

  // Thứ Hai: cảnh báo áp lực cạnh tranh tăng; mùng 2 hằng tháng: nhắc tải báo cáo phiên đấu giá tháng trước
  async function tick(now = Date.now()) {
    if (!send) return;
    const d = new Date(now + 7 * 3600_000), hour = d.getUTCHours();
    if (hour < 9) return;
    if (d.getUTCDay() === 1 && once(`compete|${vnDate(now)}`)) {
      const hot = pressure(now).filter((p) => p.signals.length);
      if (hot.length) await send(`🥊 <b>Cạnh tranh tuần qua</b>\n${hot.slice(0, 5).map((p) => `• <b>${esc(p.name)}</b>: ${esc(p.signals.join('; '))}`).join('\n')}\n\nNên tải báo cáo "Thông tin chi tiết về phiên đấu giá" để biết đối thủ nào.${link()}`);
    }
    const hasAds = db.prepare('SELECT 1 FROM ads_is_daily WHERE date >= ? LIMIT 1').get(vnDate(now - 35 * DAY));
    if (d.getUTCDate() === 2 && hasAds && once(`auction-remind|${vnDate(now).slice(0, 7)}`)) {
      await send(`📥 Nhắc: tải báo cáo <b>Thông tin chi tiết về phiên đấu giá</b> của tháng trước lên Ads Guard để theo dõi đối thủ.\nGoogle Ads → Chiến dịch → Thông tin chi tiết và báo cáo → Thông tin chi tiết về phiên đấu giá → chọn "Tháng trước" → Tải xuống → CSV.${link()}`);
    }
  }

  return { importCsv, analysis, pressure, remove, scopes, notifyImport, tick };
}
