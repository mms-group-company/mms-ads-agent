// Kiểm soát ngân sách tháng: dự báo chi tiêu cuối tháng, cảnh báo tiêu nhanh / chậm hơn kế hoạch.
// Mô phỏng ngân sách: "tăng thêm X ₫/tháng thì được thêm khoảng bao nhiêu lead" — tính từ số liệu thật 30 ngày.
const DAY = 86400_000;
const vnDate = (ms = Date.now()) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const money = (v) => `${Math.round(v || 0).toLocaleString('vi-VN')} ₫`;
const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const daysIn = (ym) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate();

export const DEFAULT_PLAN = { monthly: 0, tolerance: 10, alert: true };

export function makeBudget({ db, settings, send = null, dashUrl = () => '' }) {
  // MỘT nguồn ngân sách tháng: budgetPlan.monthly. Chưa đặt thì lấy "Chi phí quảng cáo" ở mục tiêu tháng (💼 Kinh doanh)
  // để mọi trang (Việc cần làm, Kinh doanh, Chỉ số chính, Khách hàng) cùng một con số.
  function plan(now = Date.now()) {
    let p = {}; try { p = JSON.parse(settings.get('budgetPlan') || '{}'); } catch { /* mặc định */ }
    const out = { ...DEFAULT_PLAN, ...p, source: p.monthly ? 'budget' : 'unset' };
    if (!out.monthly) {
      try {
        const goals = JSON.parse(settings.get('biz') || '{}').goals || {}, ym = vnDate(now).slice(0, 7);
        const key = goals[ym]?.spend ? ym : Object.keys(goals).filter((k) => k <= ym && goals[k]?.spend).sort().pop();
        if (key) { out.monthly = Math.round(Number(goals[key].spend) || 0); out.source = 'goal'; }
      } catch { /* chưa có mục tiêu */ }
    }
    return out;
  }
  function saveConfig(b) {
    const monthly = typeof b.monthly === 'number' ? Math.round(b.monthly) : Math.round(Number(String(b.monthly ?? '').replace(/\D/g, '')) || 0);
    if (monthly < 0 || monthly > 1e12) throw new Error('Ngân sách tháng không hợp lệ');
    const tolerance = Number(b.tolerance ?? 10);
    if (!Number.isFinite(tolerance) || tolerance < 3 || tolerance > 50) throw new Error('Mức lệch cho phép phải từ 3 đến 50%');
    settings.set({ budgetPlan: JSON.stringify({ monthly, tolerance, alert: b.alert !== false }) });
    // Đồng bộ sang mục tiêu tháng hiện tại để trang 💼 Kinh doanh không giữ con số cũ
    try {
      const biz = JSON.parse(settings.get('biz') || '{}'), ym = vnDate().slice(0, 7);
      biz.goals = biz.goals || {};
      if (monthly) biz.goals[ym] = { ...(biz.goals[ym] || {}), spend: monthly };
      else if (biz.goals[ym]) delete biz.goals[ym].spend;
      settings.set({ biz: JSON.stringify(biz) });
    } catch { /* bỏ qua */ }
    return plan();
  }

  // ---------- 29. Tiến độ chi tiêu trong tháng ----------
  function pacing(now = Date.now()) {
    const p = plan(now);
    const today = vnDate(now), ym = today.slice(0, 7), dim = daysIn(ym), d = Number(today.slice(8, 10));
    const hour = new Date(now + 7 * 3600_000).getUTCHours() + new Date(now).getUTCMinutes() / 60;
    const rows = db.prepare('SELECT date, SUM(cost) cost FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY date').all(`${ym}-01`, today);
    const byDay = new Map(rows.map((r) => [r.date, r.cost]));
    const spent = rows.reduce((a, r) => a + r.cost, 0), todaySpent = byDay.get(today) || 0, toYesterday = spent - todaySpent;
    // Tốc độ chi tiêu gần đây: trung bình 7 ngày trọn vẹn gần nhất (kể cả tháng trước)
    const last7 = db.prepare('SELECT COUNT(DISTINCT date) n, COALESCE(SUM(cost),0) c FROM ads_daily WHERE date BETWEEN ? AND ?').get(vnDate(now - 7 * DAY), vnDate(now - DAY));
    const runRate = last7.n ? last7.c / last7.n : (d > 1 ? toYesterday / (d - 1) : todaySpent);
    const remaining = dim - d + 1; // tính cả hôm nay
    const forecast = toYesterday + Math.max(runRate, todaySpent) * remaining;
    const latest = db.prepare('SELECT MAX(date) d FROM ads_daily').get().d;
    const dailyBudgets = latest ? db.prepare("SELECT COALESCE(SUM(budget),0) b, COUNT(*) n FROM ads_daily WHERE date = ? AND status = 'ENABLED'").get(latest) : { b: 0, n: 0 };
    const elapsed = d - 1 + Math.min(24, Math.max(0, hour)) / 24;
    const out = { month: ym, day: d, daysInMonth: dim, spent: Math.round(spent), today: Math.round(todaySpent), runRate: Math.round(runRate),
      forecast: Math.round(forecast), dailyBudgets: Math.round(dailyBudgets.b), campaigns: dailyBudgets.n, plan: p, hasData: rows.length > 0 || last7.n > 0 };
    // Đường lũy kế: thực tế, kế hoạch, dự báo
    const series = []; let cum = 0;
    for (let i = 1; i <= dim; i++) {
      const date = `${ym}-${String(i).padStart(2, '0')}`;
      if (i <= d) cum += byDay.get(date) || 0;
      series.push({ date, actual: i <= d ? Math.round(cum) : null, ideal: p.monthly ? Math.round(p.monthly * i / dim) : null,
        forecast: i >= d ? Math.round(toYesterday + Math.max(runRate, todaySpent) * (i - d + 1)) : null });
    }
    out.series = series;
    if (!p.monthly) return { ...out, status: 'unset' };
    const ideal = p.monthly * elapsed / dim, ratio = forecast / p.monthly;
    const needDaily = Math.max(0, (p.monthly - toYesterday) / remaining);
    const status = ratio > 1 + p.tolerance / 100 ? 'over' : ratio < 1 - p.tolerance / 100 ? 'under' : 'ok';
    let advice = '';
    // Ngân sách ngày cộng lại cao hơn hẳn mức đang tiêu → ngân sách chưa phải là giới hạn: hạ đều theo tỉ lệ sẽ không làm giảm chi
    const loose = out.dailyBudgets > runRate * 1.5 && runRate > 0;
    if (status === 'over') advice = `Để không vượt ${money(p.monthly)}, mỗi ngày còn lại chỉ nên tiêu khoảng ${money(needDaily)} (đang tiêu ~${money(runRate)}/ngày). `
      + (loose ? `Ngân sách ngày hiện cho phép tới ${money(out.dailyBudgets)} nên chưa chặn được chi tiêu — cần đặt lại ngân sách từng chiến dịch theo mức đang tiêu thực tế, tổng khoảng ${money(needDaily)}, giảm mạnh hơn ở chiến dịch CPA cao.`
        : `Giảm tổng ngân sách ngày các chiến dịch xuống khoảng ${money(needDaily)}${out.dailyBudgets ? ` (hiện ${money(out.dailyBudgets)})` : ''}, ưu tiên giảm chiến dịch CPA cao.`);
    else if (status === 'under') advice = `Đang tiêu chậm: để dùng hết ${money(p.monthly)}, mỗi ngày còn lại cần tiêu khoảng ${money(needDaily)} (đang tiêu ~${money(runRate)}/ngày). Có thể tăng ngân sách chiến dịch đang ra lead tốt — xem phần Mô phỏng bên dưới.`;
    else advice = `Đúng tiến độ. Mỗi ngày còn lại tiêu khoảng ${money(needDaily)} là vừa ${money(p.monthly)}.`;
    return { ...out, status, ideal: Math.round(ideal), ratio, diff: Math.round(forecast - p.monthly), needDaily: Math.round(needDaily), spentPct: spent / p.monthly, advice, loose, remaining, toYesterday: Math.round(toYesterday) };
  }

  // Báo Telegram 1 lần/ngày (sau 10h) khi lệch kế hoạch; từ ngày 3 của tháng để có đủ số liệu
  async function tick(now = Date.now()) {
    const p = plan();
    if (!send || !p.monthly || !p.alert) return null;
    const hour = new Date(now + 7 * 3600_000).getUTCHours();
    const s = pacing(now);
    if (hour < 10 || s.day < 3 || s.status === 'ok' || !s.hasData) return null;
    const key = `pace|${vnDate(now)}`;
    if (db.prepare('SELECT 1 FROM alerts_sent WHERE key = ?').get(key)) return null;
    db.prepare('INSERT INTO alerts_sent (key, at) VALUES (?,?)').run(key, now);
    const text = [
      `${s.status === 'over' ? '🔥' : '🐢'} <b>Ngân sách tháng ${s.month.slice(5)}/${s.month.slice(0, 4)}: ${s.status === 'over' ? 'đang tiêu NHANH hơn kế hoạch' : 'đang tiêu CHẬM hơn kế hoạch'}</b>`,
      `Đã tiêu: <b>${money(s.spent)}</b> / ${money(p.monthly)} (${Math.round(s.spentPct * 100)}%) sau ${s.day}/${s.daysInMonth} ngày`,
      `Dự báo cuối tháng: <b>${money(s.forecast)}</b> (${s.diff > 0 ? 'vượt' : 'thiếu'} ${money(Math.abs(s.diff))})`,
      esc(s.advice),
      dashUrl() ? `<a href="${esc(dashUrl())}/optimize#ngan-sach">Xem chi tiết</a>` : null,
    ].filter(Boolean).join('\n');
    await Promise.resolve(send(text)).catch(() => {});
    return text;
  }

  // ---------- 34. Mô phỏng: thêm / bớt ngân sách tháng → thêm / mất bao nhiêu lead ----------
  // Cách tính: mỗi chiến dịch có "khoảng còn chi được" ở 3 mức giá:
  //  1) phần hiển thị bị mất do HẾT NGÂN SÁCH (cùng chất lượng phiên đấu giá) → CPA gần như hiện tại (×1,15)
  //  2) phần mất do XẾP HẠNG (phải trả giá cao hơn) → CPA ×1,6
  //  3) vượt nữa → bão hòa, CPA ×2,5
  // Tiền thêm được rót vào chỗ rẻ nhất trước. Kết quả là khoảng ước lượng, không phải cam kết.
  function baseline(now = Date.now()) {
    const from = vnDate(now - 30 * DAY), to = vnDate(now - DAY), from7 = vnDate(now - 7 * DAY);
    const latest = db.prepare('SELECT MAX(date) d FROM ads_daily').get().d;
    const active = new Map((latest ? db.prepare("SELECT campaign_id, budget FROM ads_daily WHERE date = ? AND status = 'ENABLED'").all(latest) : []).map((r) => [r.campaign_id, r.budget]));
    const camps = db.prepare(`SELECT campaign_id, MAX(campaign_name) name, MAX(channel) channel, SUM(cost) cost, SUM(clicks) clicks, SUM(conversions) conv, COUNT(DISTINCT date) days,
        SUM(CASE WHEN date >= ? AND budget > 0 AND cost >= budget * 0.9 THEN 1 ELSE 0 END) capped
      FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY campaign_id`).all(from7, from, to);
    const is = new Map(db.prepare(`SELECT campaign_id, SUM(search_is * impressions) / SUM(impressions) si, SUM(budget_lost * impressions) / SUM(impressions) bl,
        SUM(rank_lost * impressions) / SUM(impressions) rl FROM ads_is_daily WHERE date BETWEEN ? AND ? AND search_is IS NOT NULL GROUP BY campaign_id`).all(from, to).map((r) => [r.campaign_id, r]));
    const leadsBy = new Map(db.prepare(`SELECT m.campaign_id, COUNT(*) n, SUM(CASE WHEN l.status = 'won' THEN 1 ELSE 0 END) won, COALESCE(SUM(CASE WHEN l.status = 'won' THEN l.value END), 0) rev
        FROM leads l JOIN gclid_map m ON m.gclid = l.gclid WHERE l.created_at >= ? AND l.quality IN ('ok','suspect') AND l.status != 'junk' GROUP BY m.campaign_id`)
      .all(Date.parse(from + 'T00:00:00+07:00')).map((r) => [r.campaign_id, r]));
    const live = camps.filter((c) => c.cost > 0 && active.has(c.campaign_id));
    // Chỉ tính theo lead thật khi đủ lead gắn được với chiến dịch đang chạy
    const totalLeads = live.reduce((a, c) => a + (leadsBy.get(c.campaign_id)?.n || 0), 0);
    const basis = totalLeads >= 10 ? 'leads' : 'conv';
    const list = live.map((c) => {
      const l = leadsBy.get(c.campaign_id);
      const results = basis === 'leads' ? (l?.n || 0) : c.conv;
      const scale = 30 / Math.max(1, Math.min(30, c.days)); // quy về 30 ngày nếu chiến dịch mới chạy
      return { id: c.campaign_id, name: c.name, channel: c.channel, cost: c.cost * scale, results: results * scale, capped: c.capped, budget: active.get(c.campaign_id) || 0,
        is: is.get(c.campaign_id) || null, won: (l?.won || 0) * scale, rev: (l?.rev || 0) * scale }; // cùng quy về 30 ngày như kết quả
    });
    return { basis, list, totalLeads };
  }

  function segments(c) {
    if (!(c.results > 0)) return [];
    const cpa = c.cost / c.results, segs = [];
    if (c.is && c.is.si > 0) {
      const si = Math.max(c.is.si, 0.05);
      const budgetRoom = c.cost * (c.is.bl || 0) / si, rankRoom = c.cost * (c.is.rl || 0) / si * 0.5;
      if (budgetRoom > 0) segs.push({ room: budgetRoom, cpa: cpa * 1.15, why: `mất ${Math.round((c.is.bl || 0) * 100)}% hiển thị do hết ngân sách` });
      if (rankRoom > 0) segs.push({ room: rankRoom, cpa: cpa * 1.6, why: `cần trả giá cao hơn (mất ${Math.round((c.is.rl || 0) * 100)}% do xếp hạng)` });
    } else {
      const limited = c.capped >= 3;
      segs.push({ room: c.cost * (limited ? 0.3 : 0.15), cpa: cpa * (limited ? 1.3 : 1.5), why: limited ? `tiêu hết ngân sách ${c.capped}/7 ngày gần nhất` : 'mở rộng thêm' });
    }
    segs.push({ room: Infinity, cpa: cpa * 2.5, why: 'gần bão hòa, thêm tiền hiệu quả giảm mạnh' });
    return segs.map((s) => ({ ...s, id: c.id, name: c.name }));
  }

  function simulate(extra, now = Date.now()) {
    extra = Math.round(Number(extra) || 0);
    const { basis, list } = baseline(now);
    const cost = list.reduce((a, c) => a + c.cost, 0), results = list.reduce((a, c) => a + c.results, 0);
    const unit = basis === 'leads' ? 'lead' : 'chuyển đổi';
    const rev = list.reduce((a, c) => a + c.rev, 0), won = list.reduce((a, c) => a + c.won, 0);
    const base = { basis, unit, current: { cost: Math.round(cost), results: Math.round(results * 10) / 10, cpa: results ? Math.round(cost / results) : null }, extra };
    if (!list.length || results < 3) return { ...base, ok: false, message: 'Chưa đủ số liệu: cần ít nhất 3 lead/chuyển đổi trong 30 ngày qua từ các chiến dịch đang chạy.' };
    const alloc = new Map();
    let gain = 0;
    if (extra >= 0) {
      const segs = list.flatMap(segments).sort((a, b) => a.cpa - b.cpa);
      let left = extra;
      for (const s of segs) {
        if (left <= 0) break;
        const put = Math.min(left, s.room);
        left -= put; gain += put / s.cpa;
        const a = alloc.get(s.id) || { name: s.name, add: 0, results: 0, why: [] };
        a.add += put; a.results += put / s.cpa; if (!a.why.includes(s.why)) a.why.push(s.why);
        alloc.set(s.id, a);
      }
    } else {
      // Cắt bớt: bỏ phần đắt nhất trước (chiến dịch CPA cao), mỗi đồng cắt mất kết quả ở mức CPA ×1,2 (click đắt nhất đi trước)
      let left = -extra;
      for (const c of [...list].sort((a, b) => (b.results ? b.cost / b.results : Infinity) - (a.results ? a.cost / a.results : Infinity))) {
        if (left <= 0) break;
        const cut = Math.min(left, c.cost * 0.8);
        const cpa = c.results ? c.cost / c.results * 1.2 : Infinity;
        left -= cut; gain -= cpa === Infinity ? 0 : cut / cpa;
        alloc.set(c.id, { name: c.name, add: -cut, results: cpa === Infinity ? 0 : -cut / cpa, why: [c.results ? `CPA cao nhất (${money(c.cost / c.results)})` : 'chưa ra kết quả'] });
      }
    }
    const conf = results >= 30 ? 'khá' : results >= 10 ? 'trung bình' : 'thấp';
    const newCost = cost + extra, newResults = results + gain;
    return { ...base, ok: true, confidence: conf,
      gain: Math.round(gain * 10) / 10, low: Math.round(gain * (gain >= 0 ? 0.75 : 1.15) * 10) / 10, high: Math.round(gain * (gain >= 0 ? 1.15 : 0.75) * 10) / 10,
      marginalCpa: gain ? Math.round(Math.abs(extra / gain)) : null, newCpa: newResults > 0 ? Math.round(newCost / newResults) : null,
      revenuePerResult: basis === 'leads' && won ? Math.round(rev / results) : null,
      allocation: [...alloc.values()].sort((a, b) => Math.abs(b.add) - Math.abs(a.add)).map((a) => ({ ...a, add: Math.round(a.add), results: Math.round(a.results * 10) / 10 })) };
  }

  // Đường cong: nhiều mức ngân sách để Sếp thấy điểm "thêm tiền không đáng"
  function curve(now = Date.now()) {
    const s0 = simulate(0, now);
    if (!s0.ok) return [];
    const c = s0.current.cost;
    return [-0.3, -0.15, 0.15, 0.3, 0.5, 1].map((f) => {
      const extra = Math.round(c * f / 1e6) * 1e6 || Math.sign(f) * 1e6;
      const s = simulate(extra, now);
      return { extra, gain: s.gain, total: Math.round((s.current.results + s.gain) * 10) / 10, marginalCpa: s.marginalCpa };
    });
  }

  // ---------- 57. Dự báo cuối tháng: lead, chi phí/lead, đơn chốt, doanh thu + so tháng trước + kịch bản ngân sách những ngày còn lại ----------
  function forecast(now = Date.now()) {
    const pc = pacing(now);
    const today = vnDate(now), ym = today.slice(0, 7), dim = pc.daysInMonth, d = pc.day;
    const t0 = Date.parse(`${ym}-01T00:00:00+07:00`), tToday = Date.parse(`${today}T00:00:00+07:00`);
    const valid = "quality IN ('ok','suspect') AND status != 'junk'";
    const cnt = (a, b) => db.prepare(`SELECT COUNT(*) n FROM leads WHERE ${valid} AND created_at >= ? AND created_at < ?`).get(a, b).n;
    const wonQ = (a, b) => db.prepare("SELECT COUNT(*) n, COALESCE(SUM(value),0) v FROM leads WHERE status = 'won' AND won_at >= ? AND won_at < ?").get(a, b);
    const leadsMtd = cnt(t0, now), leadsToY = cnt(t0, tToday);
    const last7 = cnt(tToday - 7 * DAY, tToday);
    const rate = last7 ? last7 / 7 : d > 1 ? leadsToY / (d - 1) : 0;
    const remaining = dim - d + 1;
    const fLeads = leadsToY + rate * remaining;
    const wonMtd = wonQ(t0, now);
    // Tỉ lệ chốt & giá trị đơn: 60 ngày gần nhất (ổn định hơn tháng đang chạy)
    const l60 = cnt(now - 60 * DAY, now), w60 = wonQ(now - 60 * DAY, now);
    const close = l60 >= 10 && w60.n ? w60.n / l60 : null, aov = w60.n ? w60.v / w60.n : null;
    const fWon = close != null ? Math.max(wonMtd.n, Math.round(fLeads * close)) : null;
    // Tháng trước
    const [y, m] = ym.split('-').map(Number), pym = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
    const p0 = Date.parse(`${pym}-01T00:00:00+07:00`);
    const prevCost = db.prepare('SELECT COALESCE(SUM(cost),0) c FROM ads_daily WHERE date BETWEEN ? AND ?').get(`${pym}-01`, `${pym}-31`).c;
    const prevLeads = cnt(p0, t0), prevWon = wonQ(p0, t0);
    const prev = { month: pym, cost: Math.round(prevCost), leads: prevLeads, cpl: prevLeads ? Math.round(prevCost / prevLeads) : null, won: prevWon.n, revenue: Math.round(prevWon.v) };
    const cur = { leadsMtd, wonMtd: wonMtd.n, revenueMtd: Math.round(wonMtd.v), leadRate: Math.round(rate * 10) / 10,
      leads: Math.round(fLeads), cost: pc.forecast, cpl: fLeads >= 1 ? Math.round(pc.forecast / fLeads) : null,
      won: fWon, revenue: fWon != null && aov ? Math.round(fWon * aov) : null, closeRate: close, aov: aov ? Math.round(aov) : null };
    // Kịch bản: những ngày còn lại tăng / giảm 20%, 50% ngân sách (dựa trên mô phỏng 30 ngày, quy về số ngày còn lại)
    const restCost = pc.runRate * remaining;
    const scenarios = remaining >= 3 && rate > 0 ? [-0.2, 0.2, 0.5].map((f) => {
      const extra = Math.round(restCost * f);
      const sim = simulate(Math.round(extra * 30 / remaining), now);
      const gain = sim.ok ? sim.gain * remaining / 30 : (extra / (pc.runRate || 1)) * rate * (f > 0 ? 0.7 : 1.2);
      const leads = Math.max(0, Math.round(fLeads + gain));
      return { pct: Math.round(f * 100), extra, cost: Math.round(pc.forecast + extra), leads, cpl: leads ? Math.round((pc.forecast + extra) / leads) : null };
    }) : [];
    const vs = (a, b) => (a != null && b ? (a - b) / b : null);
    const notes = [];
    if (prev.leads && cur.leads) notes.push(`Dự kiến ${cur.leads} lead, ${vs(cur.leads, prev.leads) >= 0 ? 'tăng' : 'giảm'} ${Math.abs(Math.round(vs(cur.leads, prev.leads) * 100))}% so với tháng ${Number(pym.slice(5))} (${prev.leads} lead).`);
    if (prev.cpl && cur.cpl) notes.push(`Chi phí/lead ${money(cur.cpl)} — ${cur.cpl <= prev.cpl ? 'rẻ hơn' : 'đắt hơn'} tháng trước (${money(prev.cpl)}).`);
    if (pc.plan.monthly && pc.status && pc.status !== 'ok') notes.push(pc.advice);
    return { month: ym, day: d, daysInMonth: dim, remaining, hasData: pc.hasData || leadsMtd > 0, spend: { spent: pc.spent, forecast: pc.forecast, plan: pc.plan.monthly, runRate: pc.runRate },
      cur, prev, scenarios, notes, confidence: leadsToY + last7 >= 20 ? 'khá' : leadsToY + last7 >= 7 ? 'trung bình' : 'thấp' };
  }

  return { plan, saveConfig, pacing, tick, simulate, curve, forecast, status: (now) => ({ pacing: pacing(now), sim: simulate(0, now), forecast: forecast(now) }) };
}
