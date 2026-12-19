// Báo cáo tuần / tháng cho khách hàng: số liệu, nhận xét tự động, trang web gắn thương hiệu agency và email.
import { CLICK_KEY, FLAG_JOIN } from './fraud.js';
import { trackedCost, trackingNote } from './tracking.js';
import { config } from './config.js';
import { trackingIssues } from './monitor.js';
import { savedMoney } from './saved.js';

const DAY = 86400_000, VN = 7 * 3600_000;
const vnDate = (ms) => new Date(ms + VN).toISOString().slice(0, 10);
const startOf = (d) => Date.parse(d + 'T00:00:00+07:00');
const addDays = (d, n) => vnDate(startOf(d) + n * DAY + 12 * 3600_000);
const dm = (d) => d.slice(8, 10) + '/' + d.slice(5, 7);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (v, d = 0) => (v == null || !Number.isFinite(v) ? '–' : new Intl.NumberFormat('vi-VN', { maximumFractionDigits: d }).format(v));
const money = (v) => `${nf(Math.round(v || 0))} ₫`;

export const PERIODS = { week: 'Tuần trước', month: 'Tháng trước', last7: '7 ngày qua', last30: '30 ngày qua' };

// Kỳ báo cáo theo giờ Việt Nam
export function periodRange(p = 'week', now = Date.now()) {
  const today = vnDate(now);
  let from, to, label;
  if (p === 'month') {
    const [y, m] = today.split('-').map(Number);
    const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1;
    from = `${py}-${String(pm).padStart(2, '0')}-01`;
    to = addDays(`${y}-${String(m).padStart(2, '0')}-01`, -1);
    label = `Tháng ${pm}/${py}`;
  } else if (p === 'last7' || p === 'last30') {
    const n = p === 'last7' ? 7 : 30;
    to = addDays(today, -1); from = addDays(today, -n);
    label = `${n} ngày qua (${dm(from)} – ${dm(to)}/${to.slice(0, 4)})`;
  } else {
    p = 'week';
    const wd = (new Date(startOf(today) + 12 * 3600_000).getUTCDay() + 6) % 7; // T2 = 0
    from = addDays(today, -wd - 7); to = addDays(from, 6);
    label = `Tuần ${dm(from)} – ${dm(to)}/${to.slice(0, 4)}`;
  }
  const days = Math.round((startOf(to) - startOf(from)) / DAY) + 1;
  return { p, from, to, label, days, start: startOf(from), end: startOf(to) + DAY, prev: { from: addDays(from, -days), to: addDays(from, -1), start: startOf(from) - days * DAY, end: startOf(from) } };
}

export function totals(db, r) {
  const a = db.prepare(`SELECT COALESCE(SUM(cost),0) cost, COALESCE(SUM(clicks),0) clicks, COALESCE(SUM(impressions),0) impressions,
    COALESCE(SUM(conversions),0) conv, COALESCE(SUM(conv_value),0) value, COALESCE(SUM(invalid_clicks),0) invalid
    FROM ads_daily WHERE date BETWEEN ? AND ?`).get(r.from, r.to);
  const l = db.prepare(`SELECT COUNT(*) total, COALESCE(SUM(CASE WHEN quality IN ('ok','suspect') AND status != 'junk' THEN 1 ELSE 0 END),0) valid,
    COALESCE(SUM(CASE WHEN quality = 'spam' OR status = 'junk' THEN 1 ELSE 0 END),0) spam FROM leads WHERE created_at >= ? AND created_at < ?`).get(r.start, r.end);
  const w = db.prepare(`SELECT COUNT(*) won, COALESCE(SUM(value),0) revenue FROM leads WHERE status = 'won' AND won_at >= ? AND won_at < ?`).get(r.start, r.end);
  const s = db.prepare(`SELECT COUNT(DISTINCT ${CLICK_KEY()}) ad, COUNT(DISTINCT CASE WHEN s.fraud_score >= ? OR f.ip IS NOT NULL THEN ${CLICK_KEY()} END) bad
    FROM sessions s ${FLAG_JOIN()}
    WHERE s.started_at >= ? AND s.started_at < ? AND (s.gclid IS NOT NULL OR s.gbraid IS NOT NULL OR s.wbraid IS NOT NULL)`).get(config.fraudThreshold, r.start, r.end);
  const site = db.prepare('SELECT COUNT(*) n FROM conversions WHERE suspicious = 0 AND created_at >= ? AND created_at < ?').get(r.start, r.end).n;
  // Chi phí / khách, ROAS: chỉ tính chi phí từ ngày bắt đầu ghi nhận khách (trước đó Google Ads có chi phí nhưng chưa đo được khách)
  const tc = trackedCost(db, r.from, r.to);
  return { ...a, ...l, ...w, adSessions: s.ad, badSessions: s.bad, siteConv: site,
    cpc: a.clicks ? a.cost / a.clicks : null, ctr: a.impressions ? a.clicks / a.impressions : null, cpa: a.conv ? a.cost / a.conv : null,
    cpl: l.valid && tc.cost ? tc.cost / l.valid : null, roas: tc.cost && w.revenue ? w.revenue / tc.cost : null,
    trackedCost: tc.cost, tracking: trackingNote(tc), kept: savedMoney(db, r) };
}

export function buildReport(db, p = 'week', now = Date.now()) {
  const r = periodRange(p, now);
  const cur = totals(db, r), prev = totals(db, r.prev);
  const daily = [];
  const ad = new Map(db.prepare('SELECT date, SUM(cost) cost, SUM(clicks) clicks, SUM(conversions) conv FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY date').all(r.from, r.to).map((x) => [x.date, x]));
  const ld = new Map(db.prepare(`SELECT date(created_at/1000, 'unixepoch', '+7 hours') d, COUNT(*) n FROM leads WHERE created_at >= ? AND created_at < ?
    AND quality IN ('ok','suspect') AND status != 'junk' GROUP BY 1`).all(r.start, r.end).map((x) => [x.d, x.n]));
  for (let d = r.from; d <= r.to; d = addDays(d, 1)) daily.push({ date: d, cost: ad.get(d)?.cost || 0, clicks: ad.get(d)?.clicks || 0, conv: ad.get(d)?.conv || 0, leads: ld.get(d) || 0 });
  const campaigns = db.prepare(`SELECT campaign_name name, channel, SUM(cost) cost, SUM(clicks) clicks, SUM(impressions) impressions, SUM(conversions) conv, SUM(conv_value) value
    FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY campaign_id HAVING SUM(cost) > 0 OR SUM(clicks) > 0 ORDER BY cost DESC LIMIT 15`).all(r.from, r.to);
  const keywords = db.prepare(`SELECT COALESCE(m.keyword, l.utm_term) keyword, COUNT(*) leads,
      SUM(CASE WHEN l.status = 'won' THEN 1 ELSE 0 END) won, COALESCE(SUM(CASE WHEN l.status = 'won' THEN l.value ELSE 0 END),0) revenue
    FROM leads l LEFT JOIN gclid_map m ON m.gclid = l.gclid
    WHERE l.created_at >= ? AND l.created_at < ? AND l.quality IN ('ok','suspect') AND l.status != 'junk' AND COALESCE(m.keyword, l.utm_term) IS NOT NULL AND COALESCE(m.keyword, l.utm_term) != ''
    GROUP BY 1 ORDER BY leads DESC, revenue DESC LIMIT 10`).all(r.start, r.end);
  const blocked = db.prepare("SELECT COUNT(*) n FROM ip_flags WHERE status = 'pushed' AND decided_at >= ? AND decided_at < ?").get(r.start, r.end).n;
  const negatives = db.prepare("SELECT COUNT(*) n FROM neg_queue WHERE status = 'pushed' AND done_at >= ? AND done_at < ?").get(r.start, r.end).n;
  const gsc = db.prepare('SELECT COALESCE(SUM(clicks),0) clicks, COALESCE(SUM(impressions),0) impressions FROM gsc_daily WHERE date BETWEEN ? AND ?').get(r.from, r.to);
  // kept = tiền đã giữ lại (saved.js); suspiciousCost = tiền click nghi ảo ĐÃ bị tính (để đòi hoàn), không phải tiền giữ lại
  const protect = { suspicious: cur.badSessions, suspiciousCost: cur.cpc ? cur.badSessions * cur.cpc : 0, kept: cur.kept.total, keptHow: cur.kept.how, blocked, negatives, invalid: cur.invalid, spamLeads: cur.spam };
  return { period: r, cur, prev, daily, campaigns, keywords, protect, gsc, highlights: highlights(cur, prev, protect, campaigns, keywords), generatedAt: now };
}

const change = (a, b) => (b ? (a - b) / b : null);
function highlights(c, p, pr, camps, kws) {
  const out = [];
  const pc = (x) => `${Math.abs(Math.round(x * 100))}%`;
  if (!c.cost && !c.clicks && !c.total) return ['Chưa có dữ liệu quảng cáo trong kỳ này.'];
  const dc = change(c.cost, p.cost);
  if (dc != null) out.push(`Chi phí quảng cáo ${money(c.cost)}, ${dc >= 0 ? 'tăng' : 'giảm'} ${pc(dc)} so với kỳ trước.`);
  if (c.valid) {
    const dl = change(c.valid, p.valid);
    out.push(`Thu về ${c.valid} khách hàng tiềm năng hợp lệ${dl != null ? ` (${dl >= 0 ? '▲' : '▼'} ${pc(dl)})` : ''}${c.cpl ? `, chi phí ${money(c.cpl)}/khách` : ''}.`);
  } else if (c.conv) {
    const dv = change(c.conv, p.conv);
    out.push(`Ghi nhận ${nf(c.conv, 1)} chuyển đổi${dv != null ? ` (${dv >= 0 ? '▲' : '▼'} ${pc(dv)})` : ''}${c.cpa ? `, CPA ${money(c.cpa)}` : ''}.`);
  }
  if (c.won) out.push(`Chốt ${c.won} đơn, doanh thu ${money(c.revenue)}${c.roas ? ` — mỗi 1 đồng quảng cáo mang về ${nf(c.roas, 1)} đồng` : ''}.`);
  if (pr.kept) out.push(`Ads Guard đã giữ lại khoảng ${money(pr.kept)} tiền quảng cáo nhờ chặn IP click ảo và loại từ khóa lãng phí.`);
  if (pr.suspicious || pr.blocked) out.push(`Hệ thống phát hiện ${pr.suspicious} lượt click nghi ảo${pr.suspiciousCost ? ` (~${money(pr.suspiciousCost)})` : ''} và đã chặn ${pr.blocked} IP.`);
  if (pr.spamLeads) out.push(`Đã lọc ${pr.spamLeads} lead rác/ảo, không tính vào kết quả và không gửi về Google Ads.`);
  const best = kws.find((k) => k.won) || kws[0];
  if (best) out.push(`Từ khóa hiệu quả nhất: "${best.keyword}" — ${best.leads} khách${best.won ? `, ${best.won} đơn` : ''}.`);
  const top = camps[0];
  if (top && camps.length > 1) out.push(`Chiến dịch chi nhiều nhất: ${top.name} (${money(top.cost)}${top.conv ? `, ${nf(top.conv, 1)} chuyển đổi` : ''}).`);
  return out.slice(0, 6);
}

// Số liệu nhanh cho danh sách khách hàng
export function quickStats(db, days = 7, now = Date.now()) {
  const from = vnDate(now - (days - 1) * DAY);
  const r = { from, to: vnDate(now), start: Date.parse(from + 'T00:00:00+07:00'), end: now + 1 }; // lead cùng khoảng ngày với chi phí
  const t = totals(db, r);
  const last = db.prepare('SELECT MAX(last_seen_at) t FROM sessions').get().t;
  const pending = db.prepare("SELECT COUNT(*) n FROM ip_flags WHERE status = 'pending'").get().n;
  const fresh = db.prepare("SELECT COUNT(*) n FROM leads WHERE status = 'new' AND quality != 'spam' AND created_at > ?").get(now - 7 * DAY).n;
  const down = db.prepare('SELECT COUNT(*) n FROM monitor_state WHERE up = 0').get().n;
  const issues = trackingIssues(db, now).length + down;
  return { cost: t.cost, clicks: t.clicks, conv: t.conv, leads: t.valid, won: t.won, revenue: t.revenue, cpl: t.cpl,
    suspiciousRate: t.adSessions ? t.badSessions / t.adSessions : null, pending, fresh, issues, siteDown: down, lastSeen: last };
}

// ---------------- Giao diện ----------------
function delta(cur, prev, goodWhenUp = true) {
  const c = change(cur, prev);
  if (c == null || !Number.isFinite(c) || Math.abs(c) < 0.005) return '';
  const good = goodWhenUp ? c > 0 : c < 0;
  return `<span class="d ${good ? 'up' : 'down'}">${c > 0 ? '▲' : '▼'} ${Math.abs(Math.round(c * 100))}%</span>`;
}

function chart(daily) {
  const W = 720, H = 200, pad = 28, n = daily.length;
  const maxC = Math.max(1, ...daily.map((d) => d.cost)), maxL = Math.max(1, ...daily.map((d) => Math.max(d.leads, d.conv)));
  const bw = (W - pad * 2) / n;
  const bars = daily.map((d, i) => {
    const h = (d.cost / maxC) * (H - 50);
    return `<rect x="${(pad + i * bw + bw * 0.18).toFixed(1)}" y="${(H - 24 - h).toFixed(1)}" width="${(bw * 0.64).toFixed(1)}" height="${h.toFixed(1)}" rx="2" class="bar"><title>${dm(d.date)}: ${money(d.cost)}</title></rect>`;
  }).join('');
  const series = daily.some((d) => d.leads) ? 'leads' : 'conv';
  const pts = daily.map((d, i) => `${(pad + i * bw + bw / 2).toFixed(1)},${(H - 24 - (d[series] / maxL) * (H - 50)).toFixed(1)}`).join(' ');
  const step = Math.ceil(n / 10);
  const labels = daily.map((d, i) => (i % step === 0 ? `<text x="${(pad + i * bw + bw / 2).toFixed(1)}" y="${H - 6}" text-anchor="middle">${dm(d.date)}</text>` : '')).join('');
  return `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Chi phí và ${series === 'leads' ? 'khách hàng' : 'chuyển đổi'} theo ngày">
    ${bars}<polyline points="${pts}" class="line"/>${daily.map((d, i) => `<circle cx="${(pad + i * bw + bw / 2).toFixed(1)}" cy="${(H - 24 - (d[series] / maxL) * (H - 50)).toFixed(1)}" r="3" class="dot"><title>${dm(d.date)}: ${d[series]}</title></circle>`).join('')}${labels}</svg>
    <div class="legend"><span><i class="lb"></i>Chi phí</span><span><i class="ll"></i>${series === 'leads' ? 'Khách hàng tiềm năng' : 'Chuyển đổi'}</span></div>`;
}

export function renderReportPage({ report: R, client, brand, token, logoUrl, extra = '' }) {
  const c = R.cur, p = R.prev, pr = R.protect;
  const color = /^#[0-9a-f]{6}$/i.test(brand.color || '') ? brand.color : '#1f5fd1';
  const kpi = (label, val, d, sub = '') => `<div class="kpi"><div class="kl">${label}</div><div class="kv">${val}</div><div class="ks">${d}${sub ? ` <span>${sub}</span>` : ''}</div></div>`;
  const tabs = Object.entries(PERIODS).map(([k, v]) => `<a href="?p=${k}" class="${k === R.period.p ? 'on' : ''}">${v}</a>`).join('');
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>Báo cáo quảng cáo — ${esc(client)}</title>
<style>
  :root { --brand: ${color}; --text: #1b1f24; --muted: #5f6b7a; --line: #e3e7ec; --bg: #f5f7fa; --card: #fff; --good: #1f9d55; --bad: #d93a3a; color-scheme: light; }
  * { box-sizing: border-box; } body { margin: 0; background: var(--bg); color: var(--text); font: 15px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  .wrap { max-width: 920px; margin: 0 auto; padding: 24px 16px 48px; }
  header { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; padding-bottom: 16px; border-bottom: 3px solid var(--brand); }
  .brand { display: flex; align-items: center; gap: 12px; } .brand img { max-height: 48px; max-width: 180px; } .brand b { font-size: 18px; color: var(--brand); }
  h1 { font-size: 24px; margin: 20px 0 2px; } .period { color: var(--muted); margin: 0 0 16px; }
  .tabs { display: flex; gap: 6px; flex-wrap: wrap; } .tabs a { padding: 5px 12px; border-radius: 999px; border: 1px solid var(--line); color: var(--text); text-decoration: none; font-size: 13px; background: var(--card); }
  .tabs a.on { background: var(--brand); color: #fff; border-color: var(--brand); }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 18px; margin-top: 16px; }
  h2 { font-size: 16px; margin: 0 0 12px; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 10px; }
  .kpi { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 12px 14px; }
  .kl { color: var(--muted); font-size: 12px; } .kv { font-size: 21px; font-weight: 700; margin: 2px 0; font-variant-numeric: tabular-nums; } .ks { font-size: 12px; color: var(--muted); }
  .d { font-weight: 600; } .d.up { color: var(--good); } .d.down { color: var(--bad); }
  ul.hl { margin: 0; padding-left: 20px; display: grid; gap: 6px; }
  .chart { width: 100%; height: auto; } .chart text { font-size: 10px; fill: var(--muted); } .bar { fill: var(--brand); opacity: .75; } .line { fill: none; stroke: #f08a24; stroke-width: 2.5; } .dot { fill: #f08a24; }
  .legend { display: flex; gap: 16px; font-size: 12px; color: var(--muted); margin-top: 4px; } .legend i { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 5px; vertical-align: -1px; }
  .lb { background: var(--brand); opacity: .75; } .ll { background: #f08a24; }
  .tbl { overflow-x: auto; } table { width: 100%; border-collapse: collapse; font-size: 14px; font-variant-numeric: tabular-nums; }
  th, td { padding: 8px 6px; border-bottom: 1px solid var(--line); text-align: left; } th { color: var(--muted); font-weight: 500; font-size: 12px; } .n { text-align: right; white-space: nowrap; }
  .shield { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 10px; }
  .shield div { background: #f2f8f4; border-radius: 10px; padding: 12px; } .shield b { display: block; font-size: 20px; color: var(--good); }
  footer { margin-top: 28px; color: var(--muted); font-size: 13px; text-align: center; }
  .print { padding: 6px 12px; border-radius: 8px; border: 1px solid var(--line); background: var(--card); cursor: pointer; font: inherit; font-size: 13px; }
  @media print { .tabs, .print { display: none; } body { background: #fff; } .card, .kpi { break-inside: avoid; } }
</style></head><body><div class="wrap">
<header><div class="brand">${logoUrl ? `<img src="${esc(logoUrl)}" alt="${esc(brand.name || 'Logo')}">` : ''}<b>${esc(brand.name || '')}</b></div>
  <div class="tabs">${tabs}<button class="print" onclick="print()">In / Lưu PDF</button></div></header>
<h1>Báo cáo quảng cáo — ${esc(client)}</h1>
<p class="period">${esc(R.period.label)} · so sánh với ${R.period.days} ngày liền trước</p>

<div class="card"><h2>Tóm tắt</h2><ul class="hl">${R.highlights.map((h) => `<li>${esc(h)}</li>`).join('')}</ul></div>

<div class="kpis" style="margin-top:16px">
  ${kpi('Chi phí quảng cáo', money(c.cost), delta(c.cost, p.cost, false) || '&nbsp;')}
  ${kpi('Lượt click', nf(c.clicks), delta(c.clicks, p.clicks), c.cpc ? `CPC ${money(c.cpc)}` : '')}
  ${kpi('Khách hàng tiềm năng', nf(c.valid), delta(c.valid, p.valid), c.cpl ? `${money(c.cpl)}/khách` : '')}
  ${kpi('Chuyển đổi (Google Ads)', nf(c.conv, 1), delta(c.conv, p.conv), c.cpa ? `CPA ${money(c.cpa)}` : '')}
  ${c.won || p.won ? kpi('Đơn chốt', nf(c.won), delta(c.won, p.won), money(c.revenue)) : ''}
  ${c.roas ? kpi('Doanh thu / chi phí', `${nf(c.roas, 1)}×`, delta(c.roas, p.roas)) : ''}
  ${kpi('Tỷ lệ click (CTR)', c.ctr == null ? '–' : `${nf(c.ctr * 100, 2)}%`, delta(c.ctr, p.ctr), `${nf(c.impressions)} hiển thị`)}
  ${R.gsc.clicks ? kpi('Google tự nhiên (SEO)', `${nf(R.gsc.clicks)} click`, '', `${nf(R.gsc.impressions)} hiển thị`) : ''}
</div>

<div class="card"><h2>Diễn biến theo ngày</h2>${chart(R.daily)}</div>

<div class="card"><h2>🛡 Bảo vệ ngân sách</h2><div class="shield">
  ${pr.kept ? `<div title="${esc(pr.keptHow)}"><b>${money(pr.kept)}</b>tiền quảng cáo đã giữ lại (ước tính)</div>` : ''}
  <div><b>${nf(pr.suspicious)}</b>lượt click nghi ảo được phát hiện${pr.suspiciousCost ? ` (~${money(pr.suspiciousCost)})` : ''}</div>
  <div><b>${nf(pr.blocked)}</b>IP / dải IP click ảo đã chặn</div>
  <div><b>${nf(pr.negatives)}</b>từ khóa lãng phí đã loại bỏ</div>
  <div><b>${nf(pr.spamLeads)}</b>lead rác/ảo đã lọc</div>
  ${pr.invalid ? `<div><b>${nf(pr.invalid)}</b>click không hợp lệ Google tự hoàn tiền</div>` : ''}
</div></div>

${R.campaigns.length ? `<div class="card"><h2>Chiến dịch</h2><div class="tbl"><table><thead><tr><th>Chiến dịch</th><th class="n">Chi phí</th><th class="n">Click</th><th class="n">CTR</th><th class="n">Chuyển đổi</th><th class="n">CPA</th></tr></thead><tbody>
${R.campaigns.map((x) => `<tr><td>${esc(x.name)}</td><td class="n">${money(x.cost)}</td><td class="n">${nf(x.clicks)}</td><td class="n">${x.impressions ? nf(x.clicks / x.impressions * 100, 2) + '%' : '–'}</td><td class="n">${nf(x.conv, 1)}</td><td class="n">${x.conv ? money(x.cost / x.conv) : '–'}</td></tr>`).join('')}
</tbody></table></div></div>` : ''}

${R.keywords.length ? `<div class="card"><h2>Từ khóa mang về khách hàng</h2><div class="tbl"><table><thead><tr><th>Từ khóa</th><th class="n">Khách hàng</th><th class="n">Đơn chốt</th><th class="n">Doanh thu</th></tr></thead><tbody>
${R.keywords.map((k) => `<tr><td>${esc(k.keyword)}</td><td class="n">${nf(k.leads)}</td><td class="n">${nf(k.won)}</td><td class="n">${k.revenue ? money(k.revenue) : '–'}</td></tr>`).join('')}
</tbody></table></div></div>` : ''}

${extra}
<footer>${esc(brand.name || '')}${brand.phone ? ` · ${esc(brand.phone)}` : ''}${brand.website ? ` · <a href="${esc(brand.website)}" style="color:inherit">${esc(brand.website.replace(/^https?:\/\//, ''))}</a>` : ''}<br>
Cập nhật ${new Date(R.generatedAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour12: false })}${token ? '' : ''}</footer>
</div></body></html>`;
}

// Email ngắn gọn (bảng + nút xem báo cáo đầy đủ); Gmail không hiện ảnh data: nên logo dùng link
export function renderEmail({ report: R, client, brand, link, logoUrl, extra = null }) {
  const c = R.cur, p = R.prev;
  const color = /^#[0-9a-f]{6}$/i.test(brand.color || '') ? brand.color : '#1f5fd1';
  const d = (a, b, up = true) => { const x = change(a, b); if (x == null || !Number.isFinite(x) || Math.abs(x) < 0.005) return ''; const g = up ? x > 0 : x < 0; return ` <span style="color:${g ? '#1f9d55' : '#d93a3a'};font-size:12px">${x > 0 ? '▲' : '▼'}${Math.abs(Math.round(x * 100))}%</span>`; };
  const row = (l, v) => `<tr><td style="padding:8px 0;color:#5f6b7a;border-bottom:1px solid #eee">${l}</td><td style="padding:8px 0;text-align:right;font-weight:600;border-bottom:1px solid #eee">${v}</td></tr>`;
  const html = `<div style="background:#f5f7fa;padding:24px 12px;font-family:Arial,Helvetica,sans-serif;color:#1b1f24">
<table role="presentation" width="100%" style="max-width:560px;margin:0 auto;background:#fff;border-radius:12px;border-top:4px solid ${color}" cellpadding="0" cellspacing="0"><tr><td style="padding:24px">
${logoUrl ? `<img src="${esc(logoUrl)}" alt="${esc(brand.name || '')}" style="max-height:40px;max-width:160px;display:block;margin-bottom:12px">` : `<div style="font-weight:700;color:${color};margin-bottom:12px">${esc(brand.name || '')}</div>`}
<div style="font-size:20px;font-weight:700">Báo cáo quảng cáo — ${esc(client)}</div>
<div style="color:#5f6b7a;margin:4px 0 16px">${esc(R.period.label)}</div>
<ul style="padding-left:18px;margin:0 0 16px;line-height:1.6">${R.highlights.map((h) => `<li>${esc(h)}</li>`).join('')}</ul>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px">
${row('Chi phí quảng cáo', money(c.cost) + d(c.cost, p.cost, false))}
${row('Lượt click', nf(c.clicks) + d(c.clicks, p.clicks))}
${row('Khách hàng tiềm năng', nf(c.valid) + d(c.valid, p.valid))}
${c.cpl ? row('Chi phí / khách', money(c.cpl) + d(c.cpl, p.cpl, false)) : ''}
${row('Chuyển đổi (Google Ads)', nf(c.conv, 1) + d(c.conv, p.conv))}
${c.won ? row('Đơn chốt / doanh thu', `${nf(c.won)} · ${money(c.revenue)}`) : ''}
${R.protect.kept ? row('Tiền đã giữ lại (ước tính)', money(R.protect.kept)) : ''}
${row('Click nghi ảo đã phát hiện', nf(R.protect.suspicious))}
${row('IP click ảo đã chặn', nf(R.protect.blocked))}
</table>${extra?.html || ''}
<div style="text-align:center;margin:22px 0 6px"><a href="${esc(link)}" style="background:${color};color:#fff;text-decoration:none;padding:11px 22px;border-radius:8px;font-weight:600;display:inline-block">Xem báo cáo đầy đủ</a></div>
</td></tr></table>
<div style="text-align:center;color:#8a94a3;font-size:12px;margin-top:12px">${esc(brand.name || '')}${brand.phone ? ` · ${esc(brand.phone)}` : ''}${brand.website ? ` · ${esc(brand.website.replace(/^https?:\/\//, ''))}` : ''}</div></div>`;
  const text = [`Báo cáo quảng cáo — ${client}`, R.period.label, '', ...R.highlights.map((h) => '• ' + h), '', `Xem báo cáo đầy đủ: ${link}`, extra?.text || ''].join('\n');
  return { subject: `${brand.name ? `[${brand.name}] ` : ''}Báo cáo ${R.period.p === 'month' ? 'tháng' : 'tuần'} ${R.period.p === 'month' ? R.period.label.replace('Tháng ', '') : `${dm(R.period.from)}–${dm(R.period.to)}`} — ${client}`, html, text };
}
