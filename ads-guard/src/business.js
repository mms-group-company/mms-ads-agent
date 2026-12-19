// Trang 💼 Kinh doanh của từng khách hàng:
// 73 lợi nhuận thật từ quảng cáo, 74 mục tiêu tháng & tiến độ, 76 chia ngân sách theo chi phí biên,
// 82 sổ thí nghiệm, 83 đo hiệu quả thật (tạm tắt quảng cáo), 84 mùa vụ & nhu cầu, 87 kế hoạch 90 ngày.
import { config } from './config.js';
import { totals } from './report.js';
import { makeRange, vnDate } from './range.js';
import { claudeJson } from './ai.js';

const DAY = 86400_000, VN = 7 * 3600_000;
const LEAD_OK = "quality IN ('ok','suspect') AND status != 'junk'";
const money = (v) => `${new Intl.NumberFormat('vi-VN').format(Math.round(v || 0))} ₫`;
const pct = (v) => (v == null ? '–' : `${Math.round(v * 100)}%`);
const div = (a, b) => (b ? a / b : null);
const startOf = (d) => Date.parse(d + 'T00:00:00Z') - VN;
const monthKey = (ms) => vnDate(ms).slice(0, 7);
const daysIn = (ym) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5)), 0)).getUTCDate();
const addMonth = (ym, n) => { const d = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5)) - 1 + n, 1)); return d.toISOString().slice(0, 7); };
const MONTHS = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];
export const METRICS = { leads: 'Khách tiềm năng / ngày', cpl: 'Chi phí mỗi khách', conv_rate: 'Tỉ lệ click → khách', ctr: 'Tỉ lệ nhấp (CTR)', cpc: 'Giá mỗi click', won: 'Đơn chốt / ngày' };
const LOWER_BETTER = new Set(['cpl', 'cpc']);

export function makeBusiness({ db, settings, budget = null, rules = null, telegram = null, aiFetch = null, keywordHistory = null }) {
  db.exec(`CREATE TABLE IF NOT EXISTS experiments (
      id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, hypothesis TEXT, kind TEXT DEFAULT 'change', campaign TEXT DEFAULT '', metric TEXT DEFAULT 'cpl',
      start TEXT, end TEXT, status TEXT DEFAULT 'running', learning TEXT, result TEXT, created_by TEXT, created_at INTEGER);
    CREATE TABLE IF NOT EXISTS plans (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at INTEGER, by_name TEXT, source TEXT, goal TEXT, plan TEXT);`);

  // ---------- Cài đặt kinh doanh ----------
  const DEF = { margin: 40, repeat: 1, fee: 0, aov: 0, goals: {} };
  function cfg() { try { return { ...DEF, ...JSON.parse(settings.get('biz') || '{}') }; } catch { return { ...DEF }; } }
  function saveCfg(b) {
    const c = cfg(), num = (v, lo, hi) => { const n = Number(v); if (!Number.isFinite(n) || n < lo || n > hi) throw new Error('Số không hợp lệ'); return n; };
    if (b.margin !== undefined) c.margin = num(b.margin, 1, 100);
    if (b.repeat !== undefined) c.repeat = num(b.repeat, 1, 50);
    if (b.fee !== undefined) c.fee = num(b.fee, 0, 1e11);
    if (b.aov !== undefined) c.aov = num(b.aov, 0, 1e12);
    if (b.goal) {
      const ym = /^\d{4}-\d{2}$/.test(b.goal.month || '') ? b.goal.month : monthKey(Date.now());
      const g = {};
      for (const k of ['leads', 'cpl', 'won', 'revenue', 'spend']) if (b.goal[k] !== undefined && b.goal[k] !== '' && b.goal[k] !== null) g[k] = num(b.goal[k], 0, 1e12);
      c.goals = { ...c.goals, [ym]: g };
      // Ngân sách tháng chỉ có MỘT nguồn: sửa ở đây thì kế hoạch ngân sách (cảnh báo, Việc cần làm, Khách hàng) đổi theo
      if (budget && ym >= monthKey(Date.now())) {
        try { const p = budget.plan(); if (g.spend !== undefined) budget.saveConfig({ monthly: g.spend || 0, tolerance: p.tolerance, alert: p.alert }); } catch { /* bỏ qua */ }
      }
      // chỉ giữ 24 tháng gần nhất
      c.goals = Object.fromEntries(Object.entries(c.goals).sort().slice(-24));
    }
    settings.set({ biz: JSON.stringify(c) });
    return cfg();
  }
  // Mục tiêu tháng: chưa đặt thì dùng mục tiêu tháng gần nhất trước đó
  function goalOf(ym) {
    const g = cfg().goals;
    let out = null;
    if (g[ym]) out = { ...g[ym], inherited: false };
    else { const prev = Object.keys(g).filter((k) => k < ym).sort().pop(); out = prev ? { ...g[prev], inherited: prev } : null; }
    // Tháng hiện tại / tương lai: ngân sách lấy từ kế hoạch ngân sách (một nguồn duy nhất)
    if (budget && ym >= monthKey(Date.now())) {
      try { const p = budget.plan(); if (p.monthly) out = { ...(out || { inherited: false }), spend: p.monthly }; } catch { /* bỏ qua */ }
    }
    return out;
  }

  function monthActual(ym, now = Date.now()) {
    const from = `${ym}-01`, last = `${ym}-${String(daysIn(ym)).padStart(2, '0')}`, to = last < vnDate(now) ? last : vnDate(now);
    const t = totals(db, { from, to, start: startOf(from), end: Math.min(startOf(last) + DAY, now + 1) });
    return { leads: t.valid, cost: t.cost, cpl: t.cpl, won: t.won, revenue: t.revenue, spend: t.cost, clicks: t.clicks, conv: t.conv };
  }

  // ---------- 74. Mục tiêu & tiến độ ----------
  function goals(now = Date.now()) {
    const ym = monthKey(now), dim = daysIn(ym), day = Number(vnDate(now).slice(8)), frac = (day - 1 + (((now + VN) % DAY) / DAY)) / dim;
    const g = goalOf(ym), a = monthActual(ym, now);
    let f = null; try { f = budget?.forecast(now); } catch { /* chưa đủ dữ liệu */ }
    const proj = { leads: f?.cur?.leads ?? (frac ? a.leads / frac : 0), spend: f?.spend?.forecast ?? (frac ? a.cost / frac : 0), won: f?.cur?.won ?? (frac ? a.won / frac : 0), revenue: f?.cur?.revenue ?? (frac ? a.revenue / frac : 0) };
    proj.cpl = proj.leads ? proj.spend / proj.leads : null;
    const rows = [];
    const add = (key, label, lower = false) => {
      const target = g?.[key]; if (target == null || target === 0) return;
      const actual = key === 'cpl' ? a.cpl : a[key], p = proj[key];
      const ratio = p == null ? null : lower ? target / p : p / target;
      const status = ratio == null ? 'info' : ratio >= 0.97 ? 'ok' : ratio >= 0.85 ? 'warn' : 'bad';
      const pace = lower ? null : target * frac;
      let advice = '';
      if (status !== 'ok' && ratio != null) {
        if (key === 'leads') advice = `Cần thêm ≈ ${Math.max(0, Math.round(target - p))} khách. Mỗi ngày còn lại cần ${Math.ceil(Math.max(0, target - a.leads) / Math.max(1, dim - day + 1))} khách (hiện ${(f?.cur?.leadRate ?? a.leads / Math.max(1, day)).toFixed(1)}/ngày).`;
        if (key === 'cpl') advice = `Dự kiến ${money(p)}/khách, vượt mục tiêu ${pct(p / target - 1)} — xem trang 🔎 Cơ hội để cắt từ khóa lãng phí.`;
        if (key === 'spend') advice = p > target ? `Đang tiêu nhanh: dự kiến ${money(p)}, vượt ${money(p - target)}.` : `Đang tiêu chậm: dự kiến chỉ ${money(p)}.`;
        if (key === 'won' || key === 'revenue') advice = 'Xem tốc độ gọi lại và tỉ lệ chốt ở trang Lead → Sale.';
      }
      // Ngân sách: vượt hay thiếu đều cảnh báo
      const st = key === 'spend' && p != null ? (Math.abs(p / target - 1) <= 0.07 ? 'ok' : Math.abs(p / target - 1) <= 0.15 ? 'warn' : 'bad') : status;
      rows.push({ key, label, target, actual, projected: p, pace, ratio, status: st, advice, lower });
    };
    add('leads', 'Khách tiềm năng'); add('cpl', 'Chi phí mỗi khách', true); add('won', 'Đơn chốt'); add('revenue', 'Doanh thu'); add('spend', 'Chi phí quảng cáo');
    const history = [];
    for (let i = 6; i >= 1; i--) { const m = addMonth(ym, -i), act = monthActual(m, now), gg = cfg().goals[m] || null; history.push({ month: m, actual: act, goal: gg }); }
    return { month: ym, day, daysInMonth: dim, goal: g, actual: a, projected: proj, rows, history, confidence: f?.confidence || null };
  }
  // Cảnh báo khi dự kiến trượt mục tiêu (10h sáng, mỗi chỉ số tối đa 1 lần/tuần)
  async function tick(now = Date.now()) {
    const vn = new Date(now + VN);
    if (vn.getUTCHours() < 10 || !telegram?.enabled()) return 0;
    const g = goals(now), bad = g.rows.filter((r) => r.status === 'bad' && g.day >= 5);
    let n = 0;
    for (const r of bad) {
      const key = `goal|${g.month}|${r.key}|${Math.floor((g.day - 1) / 7)}`;
      if (db.prepare('SELECT 1 FROM alerts_sent WHERE key = ?').get(key)) continue;
      db.prepare('INSERT INTO alerts_sent (key, at) VALUES (?,?)').run(key, now);
      const fmt = (v) => (r.key === 'cpl' || r.key === 'revenue' || r.key === 'spend' ? money(v) : Math.round(v));
      await telegram.send(`🎯 <b>Có thể trượt mục tiêu tháng ${Number(g.month.slice(5))}: ${r.label}</b>\nMục tiêu ${fmt(r.target)} · dự kiến ${fmt(r.projected)}\n${r.advice.replace(/[<>&]/g, '')}`).catch(() => {});
      n++;
    }
    return n;
  }

  // ---------- 73. Lợi nhuận thật ----------
  function campaignWon(R) {
    return db.prepare(`SELECT COALESCE(m.campaign_name, l.utm_campaign, '') c, COUNT(*) leads, SUM(l.status = 'won') won, COALESCE(SUM(CASE WHEN l.status = 'won' THEN l.value END),0) v
      FROM leads l LEFT JOIN gclid_map m ON m.gclid = l.gclid WHERE l.created_at BETWEEN ? AND ? AND l.${LEAD_OK} GROUP BY 1`).all(R.since, R.until);
  }
  function profit(R) {
    const c = cfg(), m = c.margin / 100;
    const t = totals(db, { from: R.from, to: R.to, start: R.since, end: R.until + 1 });
    const aov = c.aov || (t.won ? t.revenue / t.won : 0);
    const fee = c.fee * R.days / 30;
    const gross = t.revenue * m, net = gross - t.cost - fee;
    const close = div(t.won, t.valid);
    const cac = t.won ? (t.cost + fee) / t.won : null;
    const ltv = aov * m * c.repeat;
    const maxCpl = close != null && aov ? aov * m * c.repeat * close : null; // chi phí tối đa cho 1 khách tiềm năng để hòa vốn
    const camps = new Map(db.prepare('SELECT campaign_name n, SUM(cost) cost, SUM(clicks) clicks FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY campaign_name').all(R.from, R.to).map((r) => [r.n, r]));
    const byCamp = [];
    for (const w of campaignWon(R)) { const k = w.c || '(không rõ chiến dịch)'; const a = camps.get(w.c); byCamp.push({ campaign: k, cost: a?.cost || 0, leads: w.leads, won: w.won || 0, revenue: w.v, profit: w.v * m - (a?.cost || 0) }); camps.delete(w.c); }
    for (const [n, a] of camps) if (a.cost > 0) byCamp.push({ campaign: n, cost: a.cost, leads: 0, won: 0, revenue: 0, profit: -a.cost });
    byCamp.sort((a, b) => a.profit - b.profit);
    const trend = [];
    for (let i = 5; i >= 0; i--) {
      const ym = addMonth(monthKey(R.until), -i), a = monthActual(ym);
      const f = c.fee * (ym === monthKey(Date.now()) ? Math.min(1, (Number(vnDate(Date.now()).slice(8))) / daysIn(ym)) : 1); // chỉ tháng đang chạy mới tính phí theo số ngày
      trend.push({ month: ym, cost: a.cost, revenue: a.revenue, profit: a.revenue * m - a.cost - f, won: a.won });
    }
    const notes = [];
    if (t.revenue === 0 && t.cost > 0) notes.push({ level: 'info', text: 'Chưa có doanh thu: cập nhật đơn chốt + giá trị ở trang Lead, hoặc nối Google Sheet / phần mềm bán hàng ở 📈 Chuyển đổi → Doanh thu.' });
    if (maxCpl && t.cpl && t.cpl > maxCpl) notes.push({ level: 'bad', text: `Chi phí mỗi khách ${money(t.cpl)} cao hơn mức hòa vốn ${money(maxCpl)} → đang lỗ trên mỗi khách mới (chưa tính khách quay lại).` });
    else if (maxCpl && t.cpl) notes.push({ level: 'ok', text: `Còn có thể trả tới ${money(maxCpl)} cho 1 khách tiềm năng mà vẫn hòa vốn (hiện ${money(t.cpl)}) → còn dư địa tăng ngân sách.` });
    if (cac && ltv && ltv / cac < 1) notes.push({ level: 'bad', text: `Giá trị vòng đời 1 khách (${money(ltv)}) thấp hơn chi phí để có 1 khách (${money(cac)}).` });
    return { range: { from: R.from, to: R.to, days: R.days }, settings: { margin: c.margin, repeat: c.repeat, fee: c.fee, aov: c.aov },
      cost: t.cost, fee: Math.round(fee), revenue: t.revenue, gross: Math.round(gross), net: Math.round(net), won: t.won, leads: t.valid, cpl: t.cpl, roas: t.roas,
      breakEvenRoas: 1 / m, aov: Math.round(aov), close, cac: cac && Math.round(cac), ltv: Math.round(ltv), ltvCac: div(ltv, cac), maxCpl: maxCpl && Math.round(maxCpl),
      paybackOrders: cac && aov ? cac / (aov * m) : null, campaigns: byCamp.slice(0, 30), trend, notes };
  }

  // ---------- 76. Chia ngân sách theo chi phí biên ----------
  // Giả lập ngân sách Google (settings _adsSims, lấy 6 giờ / lần): điểm có ngân sách và không có CPA mục tiêu = giả lập NGÂN SÁCH.
  // Mốc = điểm có chi phí / ngày gần chi phí / ngày thật 7 ngày gần nhất; chi phí biên = Δ chi phí ÷ Δ chuyển đổi tới điểm kế bên.
  function simMarginal(id, days) {
    let S = null; try { S = JSON.parse(settings.get('_adsSims') || 'null'); } catch { /* chưa có */ }
    const sims = (S?.list || []).filter((x) => String(x.campaign_id) === String(id) && x.points?.length >= 2 && x.points.every((p) => p.target_cpa == null && p.budget != null));
    if (!sims.length) return null;
    const sim = sims[0], len = sim.start && sim.end ? Math.max(1, Math.round((Date.parse(sim.end) - Date.parse(sim.start)) / DAY) + 1) : 7;
    const pts = [...sim.points].sort((a, b) => a.budget - b.budget);
    const last7 = days.slice(-7), real = last7.reduce((t, r) => t + r.cost, 0) / Math.max(1, last7.length);
    if (!real) return null;
    let bi = 0; pts.forEach((p, k) => { if (Math.abs(p.cost / len - real) < Math.abs(pts[bi].cost / len - real)) bi = k; });
    const m = (a, b) => (!a || !b ? null : b.conversions - a.conversions > 0.05 ? (b.cost - a.cost) / (b.conversions - a.conversions) : Infinity);
    const up = m(pts[bi], pts[bi + 1]), down = m(pts[bi - 1], pts[bi]);
    if (up == null && down == null) return null;
    return { up: up ?? down, down: down ?? up, at: S.at };
  }
  function allocation(now = Date.now()) {
    const from = vnDate(now - 90 * DAY), to = vnDate(now - DAY);
    const rows = db.prepare(`SELECT campaign_id id, campaign_name name, date, cost, conversions conv, budget, status FROM ads_daily WHERE date BETWEEN ? AND ? AND cost > 0 ORDER BY campaign_id, date`).all(from, to);
    const lost = new Map(db.prepare('SELECT campaign_id, AVG(budget_lost) bl FROM ads_is_daily WHERE date >= ? GROUP BY campaign_id').all(vnDate(now - 30 * DAY)).map((r) => [r.campaign_id, r.bl]));
    const by = new Map();
    for (const r of rows) { const x = by.get(r.id) || { id: r.id, name: r.name, days: [], budget: 0, status: r.status }; x.days.push(r); x.budget = r.budget || x.budget; x.status = r.status; by.set(r.id, x); }
    const items = [];
    for (const x of by.values()) {
      const d = x.days.slice(-60), n = d.length, cost = d.reduce((s, r) => s + r.cost, 0), conv = d.reduce((s, r) => s + r.conv, 0);
      const item = { id: x.id, name: x.name, days: n, dailyCost: cost / Math.max(1, n), dailyConv: conv / Math.max(1, n), cpa: div(cost, conv), budget: x.budget, budgetLost: lost.get(x.id) ?? null, marginal: null, saturated: false, confidence: 'thấp' };
      if (n >= 20 && conv >= 5) {
        const s = [...d].sort((a, b) => a.cost - b.cost), h = Math.floor(n / 2), lo = s.slice(0, h), hi = s.slice(n - h);
        const avg = (a, k) => a.reduce((t, r) => t + r[k], 0) / a.length;
        const dc = avg(hi, 'cost') - avg(lo, 'cost'), dv = avg(hi, 'conv') - avg(lo, 'conv');
        if (dc > item.dailyCost * 0.15) { item.marginal = dv > 0.05 ? dc / dv : Infinity; item.saturated = dv <= 0.05; item.confidence = n >= 45 && conv >= 20 ? 'khá' : 'trung bình'; }
      }
      items.push(item);
    }
    // Ưu tiên giả lập NGÂN SÁCH của chính Google (campaign_simulation) khi có: đo chi phí biên quanh mức tiêu hiện tại,
    // cả chiều tăng (thêm tiền → thêm bao nhiêu) và chiều giảm (bớt tiền → mất bao nhiêu)
    for (const i of items) {
      const g = simMarginal(i.id, by.get(i.id)?.days || []);
      if (!g) { i.source = i.marginal != null ? 'history' : null; continue; }
      Object.assign(i, { marginal: g.up, marginalDown: g.down, saturated: !Number.isFinite(g.up), confidence: 'khá', source: 'google', simAt: g.at });
    }
    const ok = items.filter((i) => i.marginal != null && i.status !== 'PAUSED');
    const moves = [];
    // Tối đa 3 cặp: nhận tiền = chi phí biên (tăng) thấp nhất; cho tiền = chi phí biên (giảm) cao nhất; mỗi chiến dịch 1 lần
    const recv = [...ok].filter((i) => Number.isFinite(i.marginal)).sort((a, b) => a.marginal - b.marginal);
    const give = [...ok].sort((a, b) => (b.marginalDown ?? b.marginal) - (a.marginalDown ?? a.marginal));
    const used = new Set();
    for (const best of recv) {
      if (moves.length >= 3) break;
      if (used.has(best.id)) continue;
      const worst = give.find((w) => !used.has(w.id) && w.id !== best.id && w.dailyCost > 0);
      if (!worst) break;
      const wm = worst.marginalDown ?? worst.marginal;
      if (!(wm > best.marginal * 1.3)) break;
      const shift = Math.round(Math.min(worst.dailyCost * 0.2, best.dailyCost * 0.5) / 1000) * 1000;
      if (shift < 10000) continue;
      used.add(best.id); used.add(worst.id);
      const lose = Number.isFinite(wm) ? shift / wm : 0, gain = shift / (best.marginal * (best.source === 'google' ? 1 : 1.15)); // lịch sử: chi phí biên tăng dần khi tăng tiền
      moves.push({ from: { id: worst.id, name: worst.name, budget: worst.budget }, to: { id: best.id, name: best.name, budget: best.budget }, amount: shift,
        gainPerDay: gain - lose, gainMonthly: Math.round((gain - lose) * 30 * 10) / 10, source: best.source === 'google' || worst.source === 'google' ? 'google' : 'history',
        text: `Chuyển ${money(shift)}/ngày từ "${worst.name}" (${Number.isFinite(wm) ? `bớt tiền chỉ mất 1 chuyển đổi mỗi ${money(wm)}` : 'bớt tiền gần như không mất chuyển đổi'}) sang "${best.name}" (thêm 1 chuyển đổi chỉ tốn ≈ ${money(best.marginal)}): dự kiến +${Math.max(0, Math.round((gain - lose) * 30))} chuyển đổi/tháng với cùng tổng tiền.` });
    }
    for (const i of items) {
      i.advice = i.saturated ? 'Đã bão hòa: ngày tiêu nhiều không ra thêm chuyển đổi → không nên tăng, cân nhắc giảm.'
        : i.marginal == null ? (i.days < 20 ? 'Chưa đủ ngày dữ liệu (cần ≥ 20 ngày có chi tiêu).' : 'Chi tiêu các ngày quá đều, chưa đo được chi phí biên.')
        : i.budgetLost != null && i.budgetLost > 0.1 && (!i.cpa || i.marginal <= i.cpa * 1.5) ? `Đang mất ${pct(i.budgetLost)} lượt hiển thị vì hết ngân sách và khách thêm vẫn rẻ → nên tăng.` : '';
    }
    items.sort((a, b) => (a.marginal ?? 1e15) - (b.marginal ?? 1e15));
    return { from, to, items: items.map((i) => ({ ...i, marginal: Number.isFinite(i.marginal) ? i.marginal : null, marginalDown: Number.isFinite(i.marginalDown) ? i.marginalDown : null })), moves };
  }
  function applyMove(m) {
    if (!rules?.suggest) throw new Error('Chưa sẵn sàng');
    const out = [];
    const dec = Math.max(0, Math.round((m.from.budget - m.amount) / 1000) * 1000), inc = Math.round((m.to.budget + m.amount) / 1000) * 1000;
    if (m.from.budget) out.push(rules.suggest({ rule: 'alloc', kind: 'budget', campaign_id: m.from.id, campaign_name: m.from.name, params: { amount: dec, from: m.from.budget }, reason: `Chia lại ngân sách: giảm ${money(m.amount)}/ngày vì chi phí cho mỗi chuyển đổi thêm đang cao.`, dedupe: `alloc|${m.from.id}|${vnDate(Date.now())}` }));
    if (m.to.budget) out.push(rules.suggest({ rule: 'alloc', kind: 'budget', campaign_id: m.to.id, campaign_name: m.to.name, params: { amount: inc, from: m.to.budget }, reason: `Chia lại ngân sách: tăng ${money(m.amount)}/ngày vì chuyển đổi thêm còn rẻ.`, dedupe: `alloc|${m.to.id}|${vnDate(Date.now())}` }));
    return out;
  }

  // ---------- 82 + 83. Sổ thí nghiệm & đo hiệu quả thật ----------
  const campWhere = (c) => (c ? ' AND campaign_name = ?' : '');
  function windowStats(from, to, campaign) {
    const a = db.prepare(`SELECT COALESCE(SUM(cost),0) cost, COALESCE(SUM(clicks),0) clicks, COALESCE(SUM(impressions),0) impr, COALESCE(SUM(conversions),0) conv FROM ads_daily WHERE date BETWEEN ? AND ?${campWhere(campaign)}`).get(from, to, ...(campaign ? [campaign] : []));
    const s = startOf(from), e = startOf(to) + DAY;
    const leadQ = campaign
      ? db.prepare(`SELECT COUNT(*) n, SUM(l.status = 'won') w FROM leads l LEFT JOIN gclid_map m ON m.gclid = l.gclid WHERE l.created_at >= ? AND l.created_at < ? AND l.${LEAD_OK} AND COALESCE(m.campaign_name, l.utm_campaign) = ?`).get(s, e, campaign)
      : db.prepare(`SELECT COUNT(*) n, SUM(status = 'won') w FROM leads WHERE created_at >= ? AND created_at < ? AND ${LEAD_OK}`).get(s, e);
    const all = db.prepare(`SELECT COUNT(*) n FROM leads WHERE created_at >= ? AND created_at < ? AND ${LEAD_OK}`).get(s, e).n;
    const ad = db.prepare(`SELECT COUNT(*) n FROM leads l LEFT JOIN sessions x ON x.id = l.session_id WHERE l.created_at >= ? AND l.created_at < ? AND l.${LEAD_OK} AND ((l.gclid IS NOT NULL AND l.gclid != '') OR x.gclid IS NOT NULL)`).get(s, e).n;
    const days = Math.round((e - s) / DAY);
    const leads = campaign || a.conv === 0 ? leadQ.n : leadQ.n;
    return { days, cost: a.cost, clicks: a.clicks, impr: a.impr, leads, won: leadQ.w || 0, allLeads: all, adLeads: ad, otherLeads: all - ad,
      m: { leads: leads / days, cpl: leads ? a.cost / leads : null, conv_rate: div(leads, a.clicks), ctr: div(a.clicks, a.impr), cpc: div(a.cost, a.clicks), won: (leadQ.w || 0) / days } };
  }
  function measureExp(x, now = Date.now()) {
    const yday = vnDate(now - DAY), end = x.end && x.end < yday ? x.end : yday;
    if (x.start > yday) return { state: 'waiting', text: 'Chưa bắt đầu' };
    const len = Math.max(1, Math.round((startOf(end) - startOf(x.start)) / DAY) + 1);
    const bTo = vnDate(startOf(x.start) - 1), bFrom = vnDate(startOf(x.start) - Math.max(len, 14) * DAY);
    const before = windowStats(bFrom, bTo, x.campaign), during = windowStats(x.start, end, x.campaign);
    const out = { len, before, during, state: len >= 14 ? 'enough' : 'measuring' };
    if (x.kind === 'holdout') {
      // Tạm tắt quảng cáo: khách từ nguồn khác có bù lại không?
      const bAll = before.allLeads / before.days, dAll = during.allLeads / during.days, bAd = before.adLeads / before.days;
      const lost = bAll - dAll, inc = bAd ? lost / bAd : null;
      out.incremental = inc; out.lostPerDay = lost;
      out.text = inc == null ? 'Chưa có khách từ quảng cáo trước thử nghiệm để so.' : inc >= 0.7
        ? `Quảng cáo mang lại thật ≈ ${pct(Math.min(1, inc))} số khách của nó (mất ${lost.toFixed(1)} khách/ngày khi tắt) → nên chạy lại.`
        : inc >= 0.3 ? `Chỉ ≈ ${pct(inc)} khách là nhờ quảng cáo, phần còn lại tự đến từ nguồn khác → có thể giảm ngân sách phần này.`
          : `Tắt quảng cáo gần như không mất khách (${pct(Math.max(0, inc))}) → phần lớn khách vẫn tìm tới qua kênh khác. Nên giữ tắt hoặc chỉ chạy mức tối thiểu.`;
    } else {
      const b = before.m[x.metric], d = during.m[x.metric];
      const ch = b ? (d - b) / b : null, good = ch == null ? null : LOWER_BETTER.has(x.metric) ? ch < 0 : ch > 0;
      const enoughData = (during.leads + before.leads >= 20) || (during.clicks + before.clicks >= 400);
      out.change = ch; out.good = good;
      out.text = ch == null ? 'Chưa có số liệu trước thử nghiệm.' : `${METRICS[x.metric]}: ${fmtM(x.metric, b)} → ${fmtM(x.metric, d)} (${ch > 0 ? '+' : ''}${Math.round(ch * 100)}%) — ${Math.abs(ch) < 0.1 ? 'thay đổi nhỏ, chưa kết luận được' : good ? 'tốt hơn' : 'xấu hơn'}${enoughData ? '' : ' · dữ liệu còn ít, nên chạy thêm'}.`;
    }
    return out;
  }
  const fmtM = (k, v) => (v == null ? '–' : ['cpl', 'cpc'].includes(k) ? money(v) : ['conv_rate', 'ctr'].includes(k) ? `${(v * 100).toFixed(1)}%` : v.toFixed(1));
  function experiments(now = Date.now()) {
    return db.prepare('SELECT * FROM experiments ORDER BY status = \'done\', id DESC LIMIT 100').all().map((x) => ({ ...x, result: x.status === 'done' && x.result ? JSON.parse(x.result) : measureExp(x, now) }));
  }
  function addExperiment(b, by = '', now = Date.now()) {
    const title = String(b.title || '').trim().slice(0, 200); if (!title) throw new Error('Nhập tên thí nghiệm');
    const kind = b.kind === 'holdout' ? 'holdout' : 'change', metric = METRICS[b.metric] ? b.metric : 'cpl';
    const start = /^\d{4}-\d{2}-\d{2}$/.test(b.start || '') ? b.start : vnDate(now), end = /^\d{4}-\d{2}-\d{2}$/.test(b.end || '') ? b.end : null;
    if (end && end < start) throw new Error('Ngày kết thúc phải sau ngày bắt đầu');
    const r = db.prepare('INSERT INTO experiments (title, hypothesis, kind, campaign, metric, start, end, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(title, String(b.hypothesis || '').slice(0, 1000), kind, String(b.campaign || '').slice(0, 300), metric, start, end, String(by).slice(0, 60), now);
    return Number(r.lastInsertRowid);
  }
  function closeExperiment(id, learning, now = Date.now()) {
    const x = db.prepare('SELECT * FROM experiments WHERE id = ?').get(id); if (!x) throw new Error('Không tìm thấy');
    const res = measureExp(x, now);
    db.prepare("UPDATE experiments SET status = 'done', end = COALESCE(end, ?), learning = ?, result = ? WHERE id = ?").run(vnDate(now - DAY), String(learning || '').slice(0, 2000), JSON.stringify(res), id);
  }
  const deleteExperiment = (id) => db.prepare('DELETE FROM experiments WHERE id = ?').run(id);

  // ---------- 84. Mùa vụ & nhu cầu ----------
  async function seasonality(now = Date.now(), { refresh = false } = {}) {
    const ym = monthKey(now), from = addMonth(ym, -24);
    const ads = db.prepare("SELECT substr(date,1,7) m, SUM(impressions) impr, SUM(clicks) clicks, SUM(cost) cost, SUM(conversions) conv FROM ads_daily WHERE date >= ? GROUP BY 1").all(`${from}-01`);
    const gsc = new Map(db.prepare("SELECT substr(date,1,7) m, SUM(impressions) impr FROM gsc_daily WHERE date >= ? GROUP BY 1").all(`${from}-01`).map((r) => [r.m, r.impr]));
    const leads = new Map(db.prepare(`SELECT strftime('%Y-%m', created_at / 1000 + 25200, 'unixepoch') m, COUNT(*) n FROM leads WHERE created_at >= ? AND ${LEAD_OK} GROUP BY 1`).all(startOf(`${from}-01`)).map((r) => [r.m, r.n]));
    const months = new Map();
    for (const r of ads) months.set(r.m, { month: r.m, impr: r.impr, clicks: r.clicks, cost: r.cost, conv: r.conv });
    for (const [m, v] of gsc) months.set(m, { month: m, ...(months.get(m) || {}), orgImpr: v });
    for (const [m, v] of leads) months.set(m, { month: m, ...(months.get(m) || {}), leads: v });
    const list = [...months.values()].filter((x) => x.month < ym).sort((a, b) => a.month.localeCompare(b.month));
    // Nhu cầu thị trường: Keyword Planner (nếu có Google Ads API), nếu không dùng hiển thị tự nhiên + quảng cáo
    let market = null;
    try { const c = JSON.parse(settings.get('_kwHistory') || 'null'); if (c && !refresh && now - c.at < 14 * DAY) market = c; } catch { /* bỏ */ }
    if ((!market || refresh) && keywordHistory) {
      const kws = db.prepare('SELECT term, SUM(clicks) c FROM search_terms_daily WHERE date >= ? GROUP BY term ORDER BY c DESC LIMIT 20').all(vnDate(now - 90 * DAY)).map((r) => r.term);
      if (kws.length) {
        try {
          const rows = await keywordHistory(kws);
          if (!rows) throw new Error('skip');
          const by = new Map();
          for (const k of rows) for (const v of k.monthly || []) { const m = `${v.year}-${String(MONTHS.indexOf(v.month) + 1).padStart(2, '0')}`; by.set(m, (by.get(m) || 0) + Number(v.searches || 0)); }
          market = { at: now, keywords: kws.length, months: [...by.entries()].sort().map(([month, searches]) => ({ month, searches })) };
          settings.set({ _kwHistory: JSON.stringify(market) });
        } catch (e) { market = e.message === 'skip' ? null : { error: e.message }; }
      }
    }
    // Chỉ số mùa vụ theo tháng trong năm (1 = trung bình)
    const series = market?.months?.length >= 12 ? market.months.map((x) => ({ month: x.month, v: x.searches })) : list.map((x) => ({ month: x.month, v: (x.orgImpr || 0) + (x.impr || 0) }));
    const avg = series.length ? series.reduce((s, x) => s + x.v, 0) / series.length : 0;
    const byCal = Array.from({ length: 12 }, () => []);
    for (const x of series) if (avg && x.v) byCal[Number(x.month.slice(5)) - 1].push(x.v / avg);
    const index = byCal.map((a, i) => ({ month: i + 1, index: a.length ? a.reduce((s, v) => s + v, 0) / a.length : null, years: a.length }));
    // Kế hoạch ngân sách 12 tháng tới theo chỉ số mùa vụ
    const last3 = list.slice(-3), base = last3.length ? last3.reduce((s, x) => s + (x.cost || 0), 0) / last3.length : 0;
    const curIdx = (() => { const v = last3.map((x) => index[Number(x.month.slice(5)) - 1].index).filter((v) => v != null); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : 1; })();
    const plan = [];
    for (let i = 0; i < 12; i++) { const m = addMonth(ym, i), ix = index[Number(m.slice(5)) - 1].index; plan.push({ month: m, index: ix, budget: base && ix ? Math.round(base * ix / (curIdx || 1) / 100000) * 100000 : null }); }
    const peaks = index.filter((x) => x.index != null && x.index >= 1.15).map((x) => x.month), lows = index.filter((x) => x.index != null && x.index <= 0.85).map((x) => x.month);
    const notes = [];
    if (peaks.length) notes.push(`Mùa cao điểm: tháng ${peaks.join(', ')} → chuẩn bị ngân sách, mẫu quảng cáo, nhân lực trực điện thoại trước 2–3 tuần.`);
    if (lows.length) notes.push(`Mùa thấp: tháng ${lows.join(', ')} → giảm ngân sách, tập trung từ khóa ra đơn tốt nhất, làm SEO/nội dung.`);
    if (series.length < 12) notes.push('Mới có dưới 12 tháng dữ liệu nên chỉ số mùa vụ chưa chắc chắn. Kết nối Google Ads API để lấy nhu cầu tìm kiếm 4 năm từ Keyword Planner.');
    return { months: list, market: market && !market.error ? market : null, marketError: market?.error || null, source: market?.months?.length >= 12 ? 'keyword_planner' : 'history', index, plan, notes };
  }

  // ---------- 87. Kế hoạch 90 ngày ----------
  function context(now = Date.now()) {
    const R = makeRange(vnDate(now - 30 * DAY), vnDate(now - DAY));
    const p = profit(R), g = goals(now), al = allocation(now);
    const camps = db.prepare('SELECT campaign_name n, SUM(cost) cost, SUM(clicks) clicks, SUM(conversions) conv FROM ads_daily WHERE date >= ? GROUP BY 1 ORDER BY cost DESC LIMIT 10').all(R.from);
    return { goal: g.goal, month: g.month, actual30: { cost: p.cost, leads: p.leads, cpl: p.cpl, won: p.won, revenue: p.revenue, close: p.close, roas: p.roas }, maxCpl: p.maxCpl, margin: p.settings.margin,
      goalRows: g.rows.map((r) => ({ key: r.key, target: r.target, projected: r.projected, status: r.status })), campaigns: camps, budgetMoves: al.moves.map((m) => m.text) };
  }
  function rulePlan(ctx) {
    const ph = [];
    const lead = ctx.goal?.leads, cur = ctx.actual30.leads;
    ph.push({ name: 'Tháng 1 — Sửa nền tảng & cắt lãng phí', weeks: '1–4', items: [
      { title: 'Rà soát đo lường chuyển đổi (trang 🔎 Cơ hội → Đo lường), sửa đếm trùng / thẻ hỏng', owner: 'Quảng cáo', kpi: 'Số chuyển đổi Google Ads lệch < 20% so với lead thật' },
      { title: 'Thêm phủ định cụm từ lãng phí, tạm dừng từ khóa tốn tiền không ra khách', owner: 'Quảng cáo', kpi: ctx.actual30.cpl ? `Chi phí/khách ≤ ${money(ctx.actual30.cpl * 0.85)}` : 'Giảm 15% chi phí/khách' },
      { title: 'Sửa trang đích có tỉ lệ bỏ ngay cao, kiểm tra trên điện thoại', owner: 'Web', kpi: 'Tỉ lệ ra khách +20%' }] });
    ph.push({ name: 'Tháng 2 — Tăng trưởng có kiểm soát', weeks: '5–8', items: [
      { title: ctx.budgetMoves[0] || 'Chuyển ngân sách sang chiến dịch có chi phí biên thấp nhất', owner: 'Quảng cáo', kpi: 'Thêm chuyển đổi với cùng tổng tiền' },
      { title: 'Thêm từ khóa tự nhiên có nhu cầu mà quảng cáo chưa phủ', owner: 'Quảng cáo', kpi: '+10% lượt hiển thị có ích' },
      { title: 'Chạy 1 thí nghiệm A/B tiêu đề trang đích hoặc ưu đãi', owner: 'Web', kpi: 'Có kết quả thắng/thua rõ ràng' }] });
    ph.push({ name: 'Tháng 3 — Mở rộng & chốt đơn', weeks: '9–13', items: [
      { title: 'Tăng ngân sách chiến dịch đang dưới mức chi phí hòa vốn', owner: 'Quảng cáo', kpi: lead ? `Đạt ${lead} khách/tháng` : `+20% khách (từ ${cur})` },
      { title: 'Rút ngắn thời gian gọi lại lead dưới 15 phút, kịch bản chăm sóc sale', owner: 'Sale', kpi: 'Tỉ lệ chốt +5 điểm' },
      { title: 'Viết nội dung SEO cho cụm từ quảng cáo ra khách nhiều', owner: 'Nội dung', kpi: 'Lên trang 1 tự nhiên 3 cụm từ' }] });
    return { summary: `Mục tiêu: ${lead ? `${lead} khách/tháng` : 'tăng khách'} với chi phí/khách ${ctx.goal?.cpl ? `≤ ${money(ctx.goal.cpl)}` : 'giảm dần'}. Hiện 30 ngày: ${cur} khách, ${ctx.actual30.cpl ? money(ctx.actual30.cpl) : '–'}/khách.`, phases: ph, risks: ['Đo lường sai làm mọi tối ưu sai — sửa trước tiên.', 'Tăng ngân sách quá 20%/tuần làm chiến dịch học lại.'] };
  }
  const PLAN_SCHEMA = { type: 'object', additionalProperties: false, required: ['summary', 'phases', 'risks'], properties: {
    summary: { type: 'string' }, risks: { type: 'array', items: { type: 'string' } },
    phases: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name', 'weeks', 'items'], properties: {
      name: { type: 'string' }, weeks: { type: 'string' },
      items: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['title', 'owner', 'kpi'], properties: { title: { type: 'string' }, owner: { type: 'string' }, kpi: { type: 'string' } } } } } } } } };
  async function makePlan({ by = '', useAi = true, now = Date.now() } = {}) {
    const ctx = context(now);
    let plan, source = 'rule', aiError = null;
    if (useAi && config.ai?.apiKey) {
      let r = null;
      try { r = await claudeJson({ key: config.ai.apiKey, ...(aiFetch ? { fetchImpl: aiFetch } : {}), schema: PLAN_SCHEMA, maxTokens: 6000,
        system: 'Bạn là cố vấn Digital Marketing cho doanh nghiệp Việt Nam chạy Google Ads để có khách tiềm năng. Lập kế hoạch 90 ngày chia 3 giai đoạn (mỗi giai đoạn 3–5 việc cụ thể, có người làm và chỉ số đo), bằng tiếng Việt dễ hiểu cho chủ doanh nghiệp không rành kỹ thuật. Dựa đúng số liệu được cho, không bịa số. Tiền là VND.',
        user: `Số liệu (JSON):\n${JSON.stringify(ctx)}` }); } catch (e) { r = null; aiError = e.message; }
      if (r?.out?.phases?.length) { plan = r.out; source = 'ai'; }
    }
    if (!plan) plan = rulePlan(ctx);
    const id = Number(db.prepare('INSERT INTO plans (created_at, by_name, source, goal, plan) VALUES (?,?,?,?,?)').run(now, String(by).slice(0, 60), source, JSON.stringify(ctx.goal || {}), JSON.stringify(plan)).lastInsertRowid);
    return { id, source, plan, created_at: now, aiError };
  }
  function latestPlan() { const r = db.prepare('SELECT * FROM plans ORDER BY id DESC LIMIT 1').get(); return r ? { id: r.id, source: r.source, by: r.by_name, created_at: r.created_at, plan: JSON.parse(r.plan) } : null; }

  // ---------- Attribution: click → phiên → khách tiềm năng → đơn chốt → doanh thu, theo chiến dịch ----------
  function funnel(R) {
    const m = cfg().margin / 100;
    const ads = db.prepare(`SELECT campaign_id id, MAX(campaign_name) name, SUM(clicks) clicks, SUM(cost) cost FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY campaign_id`).all(R.from, R.to);
    const sess = new Map(db.prepare(`SELECT m.campaign_id id, COUNT(*) n FROM sessions s JOIN gclid_map m ON m.gclid = s.gclid
      WHERE s.started_at BETWEEN ? AND ? AND s.fraud_score < ? GROUP BY m.campaign_id`).all(R.since, R.until, Number(config.fraudThreshold) || 60).map((r) => [r.id, r.n]));
    const lead = new Map(db.prepare(`SELECT m.campaign_id id, MAX(m.campaign_name) name, COUNT(*) leads, SUM(l.status = 'won') won,
        COALESCE(SUM(CASE WHEN l.status = 'won' THEN l.value END), 0) rev,
        AVG(CASE WHEN l.status = 'won' AND l.won_at >= l.created_at THEN (l.won_at - l.created_at) / 86400000.0 END) days
      FROM leads l JOIN gclid_map m ON m.gclid = l.gclid WHERE l.created_at BETWEEN ? AND ? AND l.${LEAD_OK} GROUP BY m.campaign_id`).all(R.since, R.until).map((r) => [r.id, r]));
    const rows = [];
    for (const a of ads) {
      const l = lead.get(a.id) || {}; lead.delete(a.id);
      rows.push({ id: a.id, campaign: a.name, clicks: a.clicks || 0, cost: a.cost || 0, sessions: sess.get(a.id) || 0, leads: l.leads || 0, won: l.won || 0, revenue: l.rev || 0, days: l.days ?? null });
    }
    for (const [id, l] of lead) rows.push({ id, campaign: l.name, clicks: 0, cost: 0, sessions: sess.get(id) || 0, leads: l.leads, won: l.won || 0, revenue: l.rev || 0, days: l.days ?? null });
    for (const r of rows) Object.assign(r, { cpl: div(r.cost, r.leads), cpw: div(r.cost, r.won), roas: div(r.revenue, r.cost), profit: Math.round(r.revenue * m - r.cost),
      sessRate: div(r.sessions, r.clicks), leadRate: div(r.leads, r.sessions), closeRate: div(r.won, r.leads) });
    rows.sort((a, b) => b.cost - a.cost);
    const sum = (k) => rows.reduce((x, r) => x + (r[k] || 0), 0);
    const tot = { clicks: sum('clicks'), cost: sum('cost'), sessions: sum('sessions'), leads: sum('leads'), won: sum('won'), revenue: sum('revenue') };
    Object.assign(tot, { cpl: div(tot.cost, tot.leads), cpw: div(tot.cost, tot.won), roas: div(tot.revenue, tot.cost), profit: Math.round(tot.revenue * m - tot.cost),
      sessRate: div(tot.sessions, tot.clicks), leadRate: div(tot.leads, tot.sessions), closeRate: div(tot.won, tot.leads) });
    // Lead không gắn được chiến dịch (thiếu GCLID / chưa có click_view)
    const unattributed = db.prepare(`SELECT COUNT(*) n FROM leads l LEFT JOIN gclid_map m ON m.gclid = l.gclid WHERE l.created_at BETWEEN ? AND ? AND l.${LEAD_OK} AND l.gclid IS NOT NULL AND m.gclid IS NULL`).get(R.since, R.until).n;
    return { range: { from: R.from, to: R.to, days: R.days }, margin: cfg().margin, total: tot, campaigns: rows.slice(0, 50), unattributed };
  }

  // ---------- Cohort: khách tiềm năng theo tháng → doanh thu thu về theo từng tháng sau → tháng hoàn vốn ----------
  function cohorts(now = Date.now(), months = 6) {
    const c = cfg(), m = c.margin / 100, cur = monthKey(now);
    const out = [];
    for (let i = months - 1; i >= 0; i--) {
      const ym = addMonth(cur, -i), t0 = startOf(`${ym}-01`), t1 = startOf(`${addMonth(ym, 1)}-01`);
      const cost = db.prepare('SELECT COALESCE(SUM(cost),0) c FROM ads_daily WHERE date >= ? AND date < ?').get(`${ym}-01`, `${addMonth(ym, 1)}-01`).c + c.fee;
      const leads = db.prepare(`SELECT COUNT(*) n FROM leads WHERE created_at >= ? AND created_at < ? AND ${LEAD_OK}`).get(t0, t1).n;
      const span = i + 1; // số tháng đã quan sát (tháng hiện tại = 1)
      const rev = Array(span).fill(0), won = Array(span).fill(0);
      for (const r of db.prepare(`SELECT won_at, value FROM leads WHERE created_at >= ? AND created_at < ? AND status = 'won' AND won_at IS NOT NULL`).all(t0, t1)) {
        const k = Math.max(0, (Number(monthKey(r.won_at).slice(0, 4)) - Number(ym.slice(0, 4))) * 12 + Number(monthKey(r.won_at).slice(5)) - Number(ym.slice(5)));
        if (k < span) { rev[k] += r.value || 0; won[k]++; }
      }
      let cum = 0, payback = null;
      const cumGross = rev.map((v, k) => { cum += v * m; if (payback == null && cost > 0 && cum >= cost) payback = k; return Math.round(cum); });
      out.push({ month: ym, cost: Math.round(cost), leads, won: won.reduce((a, b) => a + b, 0), revenue: rev.map(Math.round), wonBy: won, cumGross, payback,
        recovered: cost > 0 ? cum / cost : null });
    }
    return { margin: c.margin, fee: c.fee, months: out };
  }

  return { cfg, saveCfg, goalOf, goals, tick, profit, funnel, cohorts, allocation, applyMove, experiments, addExperiment, closeExperiment, deleteExperiment, seasonality, context, makePlan, latestPlan, measureExp };
}
