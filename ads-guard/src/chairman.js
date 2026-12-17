// Phòng điều hành Marketing tập đoàn (màn hình Chủ tịch): Tập đoàn → Đơn vị / thương hiệu → Website (khách hàng trong app).
// Trả lời trong 30 giây: tiền marketing đang đi đâu, ra bao nhiêu doanh thu, chỗ nào cần lãnh đạo quyết.
//
// - Đơn vị: mỗi khách hàng (dự án) trong app gán vào 1 đơn vị (mặc định = tên dự án). Nhiều website cùng thương hiệu gộp 1 đơn vị.
// - Kế hoạch tháng theo đơn vị: ngân sách + doanh thu mục tiêu (nhập ở trang Chủ tịch). Chưa nhập thì lấy mục tiêu tháng
//   ở trang Kinh doanh của từng dự án (nếu có).
// - Mọi tỉ lệ (chi phí / khách, ROAS) cùng quy tắc với src/metrics.js: chi phí tính từ ngày bắt đầu ghi nhận khách.
// - Đèn: đỏ = có rủi ro cần quyết, vàng = cần để ý, xanh = ổn, xám = thiếu dữ liệu.
import { dataHealth, errorHealth, safeError } from './datahealth.js';
import { canApprove, levelText } from './approvals.js';
import { can } from './roles.js';

const DAY = 86400_000, VN = 7 * 3600_000;
const vnDate = (ms) => new Date(ms + VN).toISOString().slice(0, 10);
const monthKey = (now) => vnDate(now).slice(0, 7);
const daysIn = (mk) => { const [y, m] = mk.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
const div = (a, b) => (b ? a / b : null);
const money = (v) => `${new Intl.NumberFormat('vi-VN').format(Math.round(v || 0))} ₫`;
const short = (v) => { const a = Math.abs(v || 0); return a >= 1e9 ? `${(v / 1e9).toFixed(2).replace('.', ',')} tỷ` : a >= 1e6 ? `${(v / 1e6).toFixed(1).replace('.', ',')} tr` : money(v); };
const CH_SHORT = { google_ads: 'Google', facebook_ads: 'Facebook', tiktok_ads: 'TikTok', zalo_ads: 'Zalo', coccoc_ads: 'Cốc Cốc', other_ads: 'Khác' };
// Gợi ý chia lại ngân sách giữa đơn vị
export const REALLOC = { minSpend: 1_000_000, minLeads: 5, gap: 1.5, share: 0.15, decay: 0.8 };
const LIGHT_RANK = { red: 3, amber: 2, grey: 1, green: 0 };

// Ngưỡng rủi ro (giữ ở 1 chỗ để test và giải thích trên màn hình)
export const RISK = {
  cplUp: 0.3,        // chi phí / khách 30 ngày tăng > 30% so với 30 ngày trước
  revDown: 0.3,      // doanh thu 30 ngày giảm > 30%
  overPace: 1.1,     // dự báo chi cả tháng vượt kế hoạch > 10%
  underRev: 0.8,     // dự báo doanh thu cả tháng < 80% mục tiêu
  noLeadDays: 3,     // đang tiêu tiền nhưng 3 ngày không có khách
  fraud: 0.2,        // > 20% click quảng cáo về web nghi ảo
};

// Gợi ý chia lại ngân sách Google Ads giữa các đơn vị (30 ngày): CHỈ ĐỀ XUẤT, lãnh đạo quyết, không đổi gì trên tài khoản.
// Đủ điều kiện: chi Google ≥ 1 triệu và ≥ 5 khách hợp lệ trong 30 ngày. So bằng ROAS khi ≥ 2 đơn vị có doanh thu, không thì chi phí / khách.
// Chuyển 15% chi 30 ngày của đơn vị kém sang đơn vị tốt; đơn vị nhận giả định hiệu quả giảm 20% (thêm tiền thì khách thêm đắt hơn).
export function realloc(units) {
  const ok = units.filter((u) => u.trackedLast >= REALLOC.minSpend && u.last30.valid >= REALLOC.minLeads);
  if (ok.length < 2) return { by: null, moves: [], note: `Cần ít nhất 2 đơn vị có chi Google ≥ ${short(REALLOC.minSpend)} và ≥ ${REALLOC.minLeads} khách trong 30 ngày để so sánh.` };
  const withRev = ok.filter((u) => u.last30.revenue > 0);
  const by = withRev.length >= 2 ? 'roas' : 'cpl';
  const pool = by === 'roas' ? withRev : ok;
  const score = (u) => (by === 'roas' ? u.last30.revenue / u.trackedLast : -(u.trackedLast / u.last30.valid));
  const sorted = [...pool].sort((a, b) => score(b) - score(a));
  const moves = [];
  for (let i = 0; i < Math.floor(sorted.length / 2) && moves.length < 2; i++) {
    const best = sorted[i], worst = sorted[sorted.length - 1 - i];
    const bRoas = best.last30.revenue / best.trackedLast, wRoas = worst.last30.revenue / worst.trackedLast;
    const bCpl = best.trackedLast / best.last30.valid, wCpl = worst.trackedLast / worst.last30.valid;
    const gap = by === 'roas' ? (wRoas > 0 ? bRoas / wRoas : Infinity) : wCpl / bCpl;
    if (gap < REALLOC.gap) break;
    const amount = Math.max(100_000, Math.round((worst.trackedLast * REALLOC.share) / 100_000) * 100_000);
    const leads = amount / (bCpl / REALLOC.decay) - amount / wCpl, revenue = by === 'roas' ? amount * (bRoas * REALLOC.decay - wRoas) : null;
    const why = by === 'roas' ? `ROAS 30 ngày ${bRoas.toFixed(1).replace('.', ',')} so với ${wRoas.toFixed(1).replace('.', ',')}` : `chi phí / khách ${short(bCpl)} so với ${short(wCpl)}`;
    moves.push({ from: worst.name, to: best.name, amount, by, gap: Number.isFinite(gap) ? Math.round(gap * 10) / 10 : null, leads: Math.round(leads * 10) / 10, revenue: revenue == null ? null : Math.round(revenue),
      text: `Cân nhắc chuyển ≈ ${short(amount)}/tháng ngân sách Google Ads từ "${worst.name}" sang "${best.name}" (${why}). Ước tính ${revenue != null ? `${revenue >= 0 ? '+' : ''}${short(revenue)} doanh thu` : `${leads >= 0 ? '+' : ''}${Math.round(leads)} khách`}/tháng với cùng tổng tiền.` });
  }
  return { by, moves, note: moves.length ? '' : 'Hiệu quả các đơn vị chưa chênh lệch đủ lớn (cần gấp ≥ 1,5 lần) để chuyển ngân sách.' };
}

export function makeChairman({ rootDb, rootSettings, clients, exec, assets = null, canSee = () => true, notify = null }) {
  const KEY = 'chairman.config';
  function cfg() {
    try { const c = JSON.parse(rootSettings.get(KEY) || '{}'); return { group: c.group || 'MMS GROUP', units: c.units || {}, plans: c.plans || {}, brief: { on: false, hour: 7, ...(c.brief || {}) } }; }
    catch { return { group: 'MMS GROUP', units: {}, plans: {}, brief: { on: false, hour: 7 } }; }
  }
  // b: { group?, units?: {clientId: 'Tên đơn vị'}, plans?: {'Tên đơn vị': {spend, revenue}} (theo tháng), brief?: {on, hour} }
  function saveCfg(b = {}) {
    const c = cfg();
    if (typeof b.group === 'string') c.group = b.group.trim().slice(0, 80) || 'MMS GROUP';
    if (b.units && typeof b.units === 'object') {
      for (const [id, name] of Object.entries(b.units)) {
        const v = String(name || '').trim().slice(0, 80);
        if (v) c.units[id] = v; else delete c.units[id];
      }
    }
    if (b.plans && typeof b.plans === 'object') {
      for (const [unit, p] of Object.entries(b.plans)) {
        const spend = Math.max(0, Number(p?.spend) || 0), revenue = Math.max(0, Number(p?.revenue) || 0);
        if (spend || revenue) c.plans[String(unit).slice(0, 80)] = { spend, revenue }; else delete c.plans[unit];
      }
    }
    if (b.brief) c.brief = { on: !!b.brief.on, hour: Math.min(12, Math.max(5, Number(b.brief.hour) || 7)) };
    rootSettings.set({ [KEY]: JSON.stringify(c) });
    return c;
  }

  const unitOf = (c, row) => c.units[row.id] || row.name || 'Dự án gốc';
  const visible = (req) => clients.all().filter((e) => e.ws && (!req || canSee(req, e.row.id)));

  // Số của 1 dự án: tháng này (đến hôm nay) + 30 ngày qua so với 30 ngày trước + rủi ro
  function project(entry, now) {
    const { row, ws } = entry;
    const nb = exec.clientNumbers(entry, now);
    let dh; try { dh = dataHealth(entry, now); } catch (e) { dh = errorHealth(safeError(e, `chairman ${row.name}`)); }
    const extra = ws.run(() => {
      const since = vnDate(now - RISK.noLeadDays * DAY);
      const spent = ws.db.prepare('SELECT COALESCE(SUM(cost),0) c FROM ads_daily WHERE date >= ?').get(since).c;
      const leads = ws.db.prepare("SELECT COUNT(*) n FROM leads WHERE created_at >= ? AND quality IN ('ok','suspect') AND status != 'junk'").get(now - RISK.noLeadDays * DAY).n;
      let pending = 0; try { pending = ws.db.prepare("SELECT COUNT(*) n FROM rule_actions WHERE status = 'pending'").get().n; } catch { /* bảng chưa có */ }
      let disapproved = 0; try { disapproved = ws.db.prepare("SELECT COUNT(*) n FROM ads_ad_issues WHERE approval = 'DISAPPROVED'").get().n; } catch { /* chưa đồng bộ kho quảng cáo */ }
      // Chi các kênh khác (Facebook / TikTok qua API, Zalo / Cốc Cốc / khác qua file CSV) — src/channels.js
      const ch = { month: {}, last: 0, prev: 0 };
      try {
        const mk = monthKey(now);
        for (const r of ws.db.prepare('SELECT channel, SUM(spend) s FROM channel_daily WHERE date >= ? AND date <= ? GROUP BY channel').all(mk + '-01', vnDate(now))) ch.month[r.channel] = r.s || 0;
        ch.last = ws.db.prepare('SELECT COALESCE(SUM(spend),0) s FROM channel_daily WHERE date BETWEEN ? AND ?').get(vnDate(now - 30 * DAY), vnDate(now - DAY)).s;
        ch.prev = ws.db.prepare('SELECT COALESCE(SUM(spend),0) s FROM channel_daily WHERE date BETWEEN ? AND ?').get(vnDate(now - 60 * DAY), vnDate(now - 31 * DAY)).s;
      } catch { /* chưa có bảng kênh khác */ }
      return { spent3: spent, leads3: leads, pending, disapproved, ch };
    });
    return { row, ws, nb, dh, extra };
  }

  function risksOf(p, plan, mk, day, dim) {
    const out = [], { nb, dh, extra } = p, L = nb.last, P = nb.prev;
    const fcSpend = nb.forecast?.spend ?? (day ? (nb.cur.cost / day) * dim : null);
    if (dh.dataConfidence && dh.dataConfidence !== 'good') {
      // Ghi rõ lý do (nguồn nào thiếu / lỗi) thay vì 1 nhãn chung cho mọi đơn vị
      const why = (dh.issues || []).filter((i) => i.required || i.status === 'error').map((i) => i.text).slice(0, 2);
      out.push({ level: 'amber', code: 'data', text: why.length ? `Số liệu chưa đủ: ${why.join(' · ')}` : 'Số liệu chưa đủ tin cậy (thiếu hoặc lỗi kết nối)' });
    }
    if (L.cpl && P.cpl && L.cpl / P.cpl - 1 > RISK.cplUp) out.push({ level: 'red', code: 'cpl', text: `Chi phí / khách tăng ${Math.round((L.cpl / P.cpl - 1) * 100)}% (${short(P.cpl)} → ${short(L.cpl)})` });
    if (L.revenue != null && P.revenue > 0 && 1 - L.revenue / P.revenue > RISK.revDown) out.push({ level: 'red', code: 'rev', text: `Doanh thu 30 ngày giảm ${Math.round((1 - L.revenue / P.revenue) * 100)}%` });
    if (plan?.spend && fcSpend != null && fcSpend > plan.spend * RISK.overPace) out.push({ level: 'red', code: 'pace', text: `Dự báo chi ${short(fcSpend)}, vượt kế hoạch ${short(plan.spend)}` });
    const fcRev = day ? (nb.cur.revenue / day) * dim : null;
    if (plan?.revenue && fcRev != null && day >= 7 && fcRev < plan.revenue * RISK.underRev) out.push({ level: 'amber', code: 'rev_plan', text: `Dự báo doanh thu ${short(fcRev)}, đạt ${Math.round((fcRev / plan.revenue) * 100)}% mục tiêu` });
    if (extra.spent3 > 0 && !extra.leads3 && nb.lastLead) out.push({ level: 'red', code: 'noleads', text: `Tiêu ${short(extra.spent3)} trong ${RISK.noLeadDays} ngày mà không có khách nào` });
    const fr = div(L.badSessions, L.adSessions);
    if (L.adSessions >= 30 && fr > RISK.fraud) out.push({ level: 'amber', code: 'fraud', text: `${Math.round(fr * 100)}% click quảng cáo nghi ảo` });
    if (extra.disapproved >= 3) out.push({ level: 'amber', code: 'policy', text: `${extra.disapproved} quảng cáo bị Google từ chối` });
    return out;
  }

  // Tổng hợp: nhóm theo đơn vị, cộng dồn, so kế hoạch, xếp hạng
  function overview(req, now = Date.now()) {
    const c = cfg(), mk = monthKey(now), dim = daysIn(mk), day = Number(vnDate(now).slice(8));
    const units = new Map();
    for (const entry of visible(req)) {
      let p; try { p = project(entry, now); } catch (e) {
        const u = unitOf(c, entry.row);
        const x = units.get(u) || newUnit(u); x.projects.push({ id: entry.row.id, name: entry.row.name, error: safeError(e, `chairman ${entry.row.name}`) }); x.errors++; units.set(u, x); continue;
      }
      const u = unitOf(c, p.row), x = units.get(u) || newUnit(u);
      const { cur, last, prev } = p.nb;
      add(x.month, cur); add(x.last30, last); add(x.prev30, prev);
      x.trackedMonth += cur.trackedCost || 0; x.trackedLast += last.trackedCost || 0; x.trackedPrev += prev.trackedCost || 0;
      x.fcSpend += p.nb.forecast?.spend ?? (day ? (cur.cost / day) * dim : 0);
      x.pending += p.extra.pending;
      // Đơn vị chưa có kế hoạch riêng: cộng kế hoạch ngân sách tháng của từng website (cùng nguồn với trang Khách hàng)
      try { x.projPlan = (x.projPlan || 0) + (p.ws.run ? p.ws.run(() => p.ws.budget?.plan?.().monthly || 0) : p.ws.budget?.plan?.().monthly || 0); } catch { /* chưa đặt */ }
      const ch = p.extra.ch, other = Object.values(ch.month).reduce((a, b) => a + b, 0);
      for (const [k, v] of Object.entries(ch.month)) x.channels[k] = (x.channels[k] || 0) + v;
      x.otherMonth += other; x.otherLast += ch.last; x.otherPrev += ch.prev;
      if (day) x.fcSpend += (other / day) * dim;
      x.projects.push({ id: p.row.id, name: p.row.name, dashboard: p.ws.prefix + '/', spend: cur.cost + other, leads: cur.valid, revenue: cur.revenue, cpl: cur.cpl, roas: cur.roas, data: p.dh.dataConfidence, risks: risksOf(p, null, mk, day, dim) });
      units.set(u, x);
    }
    const list = [...units.values()].map((x) => finishUnit(x, c.plans[x.name] || (x.projPlan ? { spend: x.projPlan, revenue: 0, source: 'projects' } : null), day, dim));
    const T = newUnit(c.group);
    for (const x of list) {
      add(T.month, x.month); add(T.last30, x.last30); add(T.prev30, x.prev30);
      T.trackedMonth += x.trackedMonth; T.trackedLast += x.trackedLast; T.trackedPrev += x.trackedPrev; T.fcSpend += x.fcSpend; T.pending += x.pending; T.errors += x.errors;
      T.otherMonth += x.otherMonth; T.otherLast += x.otherLast; T.otherPrev += x.otherPrev;
      for (const [k, v] of Object.entries(x.kpi.channels)) if (k !== 'google_ads') T.channels[k] = (T.channels[k] || 0) + v;
    }
    const planT = list.reduce((a, x) => ({ spend: a.spend + (x.plan?.spend || 0), revenue: a.revenue + (x.plan?.revenue || 0) }), { spend: 0, revenue: 0 });
    const total = finishUnit(T, planT.spend || planT.revenue ? planT : null, day, dim);
    delete total.projects;
    // Xếp hạng: đèn xấu trước, rồi doanh thu tháng
    list.sort((a, b) => LIGHT_RANK[b.light] - LIGHT_RANK[a.light] || b.month.revenue - a.month.revenue);
    const decisions = list.flatMap((x) => x.risks.filter((r) => r.level === 'red').map((r) => ({ unit: x.name, ...r }))).slice(0, 5);
    // Tài sản số: không đứng tên tập đoàn, người đã nghỉ còn quyền, tên miền sắp hết hạn → cũng là việc cần quyết
    let assetRisks = []; try { assetRisks = assets ? assets.redLines((id) => !req || canSee(req, id), now) : []; } catch { /* bảng chưa có */ }
    for (const a of assetRisks) if (decisions.length < 6) decisions.push({ unit: 'Tài sản số', level: 'red', code: 'asset', text: `${a.asset} — ${a.text}`, href: '/assets' });
    return { group: c.group, month: mk, day, daysInMonth: dim, total, units: list, decisions, realloc: realloc(list), thresholds: RISK, generatedAt: now };
  }


  function newUnit(name) { return { name, month: zero(), last30: zero(), prev30: zero(), trackedMonth: 0, trackedLast: 0, trackedPrev: 0, fcSpend: 0, pending: 0, errors: 0, projects: [], channels: {}, otherMonth: 0, otherLast: 0, otherPrev: 0 }; }
  function zero() { return { cost: 0, valid: 0, won: 0, revenue: 0, clicks: 0, adSessions: 0, badSessions: 0 }; }
  function add(a, b) { for (const k of Object.keys(a)) a[k] += Number(b?.[k]) || 0; }

  function finishUnit(x, plan, day, dim) {
    const m = x.month, L = x.last30, P = x.prev30;
    // spend = chi mọi kênh (Google + kênh khác). Chi phí / khách, ROAS tổng giữ định nghĩa chung (src/metrics.js: chi Google từ ngày ghi nhận khách);
    // roasMix = doanh thu ÷ chi mọi kênh, dùng khi có chi Facebook / TikTok / khác
    const spendAll = m.cost + (x.otherMonth || 0);
    const kpi = {
      spend: spendAll, spendGoogle: m.cost, spendOther: x.otherMonth || 0, channels: { google_ads: m.cost, ...x.channels },
      roasMix: x.otherMonth ? div(m.revenue, spendAll) : null,
      revenue: m.revenue, leads: m.valid, won: m.won,
      cpl: div(x.trackedMonth, m.valid), roas: div(m.revenue, x.trackedMonth),
      fcSpend: x.fcSpend, fcRevenue: day ? (m.revenue / day) * dim : null,
      cpl30: div(x.trackedLast, L.valid), cplPrev30: div(x.trackedPrev, P.valid),
      rev30: L.revenue, revPrev30: P.revenue, roas30: div(L.revenue, x.trackedLast),
      spendPace: plan?.spend ? div(spendAll, plan.spend * (day / dim)) : null,
      revPace: plan?.revenue ? div(m.revenue, plan.revenue * (day / dim)) : null,
    };
    // Rủi ro của đơn vị = rủi ro của từng dự án + so với kế hoạch của đơn vị
    const risks = [];
    for (const p of x.projects || []) for (const r of p.risks || []) risks.push({ ...r, text: (x.projects.length > 1 ? `${p.name}: ` : '') + r.text });
    if (plan?.spend && kpi.fcSpend > plan.spend * RISK.overPace) risks.push({ level: 'red', code: 'pace', text: `Dự báo chi cả tháng ${short(kpi.fcSpend)}, vượt kế hoạch ${short(plan.spend)}` });
    if (plan?.revenue && day >= 7 && kpi.fcRevenue < plan.revenue * RISK.underRev) risks.push({ level: 'amber', code: 'rev_plan', text: `Dự báo doanh thu ${short(kpi.fcRevenue)}, đạt ${Math.round((kpi.fcRevenue / plan.revenue) * 100)}% mục tiêu` });
    if (x.errors) risks.push({ level: 'amber', code: 'error', text: `${x.errors} dự án chưa đọc được số liệu` });
    const light = risks.some((r) => r.level === 'red') ? 'red' : risks.some((r) => r.level === 'amber') ? 'amber' : !spendAll && !m.revenue ? 'grey' : 'green';
    return { name: x.name, light, plan, kpi, month: x.month, last30: x.last30, prev30: x.prev30, trackedMonth: x.trackedMonth, trackedLast: x.trackedLast, trackedPrev: x.trackedPrev, fcSpend: x.fcSpend,
      otherMonth: x.otherMonth, otherLast: x.otherLast, otherPrev: x.otherPrev, pending: x.pending, errors: x.errors, risks: dedupe(risks), projects: x.projects };
  }
  const dedupe = (rs) => { const seen = new Set(); return rs.filter((r) => { const k = r.text; if (seen.has(k)) return false; seen.add(k); return true; }); };

  // Bản tin sáng: 5 dòng, gửi Telegram agency
  function brief(req = null, now = Date.now()) {
    const o = overview(req, now), t = o.total.kpi;
    const reds = o.units.filter((u) => u.light === 'red').length;
    const lines = [
      `<b>${o.group} · Marketing ngày ${o.day}/${o.month.slice(5)}</b>`,
      `Chi tháng: <b>${short(t.spend)}</b>${t.spendOther ? ` (${Object.entries(t.channels).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${CH_SHORT[k] || k} ${short(v)}`).join(', ')})` : ''}${o.total.plan?.spend ? ` (${Math.round((t.spend / o.total.plan.spend) * 100)}% kế hoạch, đã qua ${Math.round((o.day / o.daysInMonth) * 100)}% tháng)` : ''} · Doanh thu: <b>${short(t.revenue)}</b>${t.roas ? ` · ROAS ${t.roas.toFixed(2).replace('.', ',')}` : ''}`,
      `Khách: ${t.leads}${t.cpl ? ` · ${short(t.cpl)}/khách` : ''} · Dự báo cuối tháng: chi ${short(t.fcSpend)}, doanh thu ${short(t.fcRevenue)}`,
      reds ? `Cần quyết: ${o.decisions.slice(0, 3).map((d) => `${d.unit} — ${d.text}`).join('; ')}` : 'Không đơn vị nào ở mức đỏ.',
      o.total.pending ? `${o.total.pending} đề xuất đang chờ duyệt.` : '',
    ].filter(Boolean);
    return { text: lines.join('\n'), overview: o };
  }
  async function tick(now = Date.now()) {
    const c = cfg(); if (!c.brief.on || !notify) return null;
    const vn = new Date(now + VN); if (vn.getUTCHours() < c.brief.hour) return null;
    const key = `chairman-brief|${vnDate(now)}`;
    if (rootDb.prepare('SELECT 1 FROM alerts_sent WHERE key = ?').get(key)) return null;
    rootDb.prepare('INSERT INTO alerts_sent (key, at) VALUES (?,?)').run(key, now);
    if (!clients.all().length) return null;
    return notify(brief(null, now).text);
  }
  function start() { const h = setInterval(() => tick().catch((e) => console.error('[chairman]', e.message)), 15 * 60_000); h.unref(); return h; }

  // Hàng chờ duyệt theo ma trận (src/approvals.js): đề xuất đổi ngân sách / tạm dừng lớn ở mọi dự án người xem thấy.
  // mine = người xem có quyền duyệt cấp này. Duyệt ở đây vẫn đi qua rules.decide (giữ luật 2 người với thay đổi lớn).
  function approvals(req, now = Date.now()) {
    const c = cfg(), role = req?.user?.role, out = [];
    for (const entry of visible(req)) {
      let rows = []; try { rows = entry.ws.run(() => entry.ws.db.prepare("SELECT id, kind, campaign_name, params, reason, level, need2, approved1_by, created_at FROM rule_actions WHERE status = 'pending' AND level IS NOT NULL ORDER BY id DESC LIMIT 20").all()); } catch { continue; }
      for (const r of rows) {
        let p = {}; try { p = JSON.parse(r.params || '{}'); } catch { /* bỏ qua */ }
        const up = r.kind === 'budget' && p.from > 0 ? Math.round(((p.amount - p.from) / p.from) * 100) : null;
        out.push({ clientId: entry.row.id, id: r.id, unit: unitOf(c, entry.row), project: entry.row.name || 'Dự án gốc', kind: r.kind, campaign: r.campaign_name,
          from: p.from || null, amount: p.amount || null, upPct: up, level: r.level, levelText: levelText(r.level), mine: canApprove(r.level, role),
          need2: !!r.need2, firstBy: r.approved1_by || null, reason: String(r.reason || '').split('\n')[0].slice(0, 240), createdAt: r.created_at, dashboard: entry.ws.prefix + '/optimize' });
      }
    }
    return out.sort((a, b) => (a.level === 'exec' ? 0 : 1) - (b.level === 'exec' ? 0 : 1) || b.createdAt - a.createdAt);
  }
  async function decideApproval(req, clientId, id, action, now = Date.now()) {
    const entry = visible(req).find((e) => Number(e.row.id) === Number(clientId));
    if (!entry) throw new Error('Không thấy dự án này');
    const u = req.user || {};
    // Đề xuất KHÔNG gắn cấp duyệt (tạm dừng, ngân sách, từ khóa…) là việc của người được sửa quảng cáo — Chủ tịch chỉ duyệt đề xuất có cấp
    if (action === 'approve' && !can(u, 'ads.edit')) {
      const lv = entry.ws.run(() => entry.ws.db.prepare('SELECT level FROM rule_actions WHERE id = ?').get(Number(id))?.level);
      if (!lv) throw new Error('Đề xuất này không cần Chủ tịch duyệt — người phụ trách quảng cáo sẽ xử lý');
    }
    return entry.ws.run(() => entry.ws.rules.decide(Number(id), action === 'approve' ? 'approve' : 'reject', now, String(u.name || u.username || 'Chủ tịch').slice(0, 80), { role: u.role }));
  }

  return { cfg, saveCfg, overview, brief, tick, start, approvals, decideApproval };
}
