// 🧭 Trợ lý tuần: điểm sức khỏe tài khoản 0–100 + việc cần làm mỗi tuần (tự sinh từ số liệu).
// Điểm trừ lấy đúng từ "Việc cần làm hôm nay" (today.js) → điểm thấp vì đâu thì danh sách việc nói đúng cái đó.
// Chỉ đọc dữ liệu đã có, không gọi Google.
const DAY = 86_400_000;
const nf = new Intl.NumberFormat('vi-VN');
const money = (v) => nf.format(Math.round(v || 0)) + ' ₫';
const vnDate = (ms) => new Date(ms + 7 * 3_600_000).toISOString().slice(0, 10);
// Thứ Hai đầu tuần (giờ VN) → khóa tuần
export function weekOf(ms) {
  const d = new Date(ms + 7 * 3_600_000), dow = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - dow)).toISOString().slice(0, 10);
}

// 4 phần: Đo lường · Quảng cáo · Website · Chăm sóc khách.
// "Quảng cáo" gộp 3 mảng (từ khóa & click ảo · giá thầu & ngân sách · nội dung quảng cáo); điểm của phần = trung bình
// có trọng số của 3 mảng, mỗi mảng tối thiểu 0 → tổng điểm giữ đúng như cách chấm 6 phần cũ, lịch sử các tuần so được với nhau.
export const PARTS = [
  { key: 'measure', label: 'Đo lường', weight: 30, why: 'Đo sai thì Google tối ưu sai và mọi con số đều sai' },
  { key: 'ads', label: 'Quảng cáo', weight: 50, why: 'Tiền tiêu vào từ khóa không liên quan / click ảo, giá thầu & ngân sách lệch, quảng cáo bị từ chối, điểm chất lượng tụt' },
  { key: 'landing', label: 'Website', weight: 10, why: 'Website sập / chậm, trang đích kém làm mất khách đã trả tiền click' },
  { key: 'sales', label: 'Chăm sóc khách', weight: 10, why: 'Khách không được gọi lại, không biết chiến dịch nào ra đơn' },
];
const ADS_AREAS = { waste: 20, bidding: 15, ads: 15 };
const AREA_OF = { conv_upload: 'measure', conv_inflated: 'measure', conv_vs_leads: 'measure', tracking: 'measure', sync: 'measure', setup: 'measure',
  waste: 'waste', ip_flags: 'waste', rules: 'waste',
  bid_ceiling: 'bidding', budget: 'bidding', budget_cap: 'bidding', profit_check: 'bidding', anomaly: 'bidding',
  disapproved: 'ads', broken_url: 'ads', qs_drop: 'ads',
  site_down: 'landing', lp_slow: 'landing',
  fresh_leads: 'sales', lead_link: 'sales' };
// Việc (theo khóa cảnh báo) thuộc phần nào trong 4 phần — trang Việc cần làm lọc theo đây
export const PART_OF = Object.fromEntries(Object.entries(AREA_OF).map(([k, a]) => [k, a in ADS_AREAS ? 'ads' : a]));
const PENALTY = { critical: 40, warning: 20, info: 10 };

export function makeCoach({ db, settings, today, siteAudit = () => null, telegram = null, dashUrl = () => '', now = () => Date.now() }) {
  const safe = (f, d) => { try { return f(); } catch { return d; } };
  db.exec('CREATE TABLE IF NOT EXISTS health_weekly (week TEXT PRIMARY KEY, score INTEGER, parts TEXT, at INTEGER)');
  const getJ = (k, d) => { try { return JSON.parse(settings.get(k) || '') ?? d; } catch { return d; } };

  // Số liệu lead chưa cập nhật đầy đủ thì không chấm phần "Chăm sóc khách" và không nhắc cập nhật khách
  const useLeads = () => settings.get('leads.use') === '1';
  function health(t = now()) {
    const cost = safe(() => db.prepare('SELECT COALESCE(SUM(cost),0) c FROM ads_daily WHERE date >= ?').get(vnDate(t - 30 * DAY)).c, 0);
    if (!cost) return { score: null, grade: 'Chưa đủ dữ liệu', parts: [], text: 'Chưa có chi tiêu quảng cáo 30 ngày qua — kết nối Google Ads để chấm điểm.' };
    const items = safe(() => today.list(t), []);
    const parts = PARTS.filter((p) => p.key !== 'sales' || useLeads()).map((p) => ({ ...p, score: 100, minus: [] }));
    const by = Object.fromEntries(parts.map((p) => [p.key, p]));
    const area = Object.fromEntries(Object.keys(ADS_AREAS).map((k) => [k, 100]));
    const minus = (a, m, row) => { if (a in area) { area[a] -= m; by.ads.minus.push(row); } else if (by[a]) { by[a].score -= m; by[a].minus.push(row); } };
    for (const x of items) {
      const a = AREA_OF[x.key]; if (!a) continue;
      const m = PENALTY[x.level] || 10; minus(a, m, { title: x.title, points: m, href: x.href, cta: x.cta });
    }
    // Tỉ lệ tiền tiêu vào cụm từ 0 chuyển đổi (≥ 10% tổng chi là đáng lo)
    const w = safe(() => db.prepare('SELECT COALESCE(SUM(cost),0) c FROM search_terms WHERE conversions = 0 AND clicks >= 2').get().c, 0);
    const share = cost ? w / cost : 0;
    if (share >= 0.05) { const m = Math.min(40, Math.round(share * 200)); minus('waste', m, { title: `${Math.round(share * 100)}% chi phí (${money(w)}) vào cụm từ không ra chuyển đổi`, points: m, href: '/#wasteCard', cta: 'Phủ định' }); }
    // Website & Đo lường: lấy cùng điểm với trang Audit Website (lấy số thấp hơn) để 2 trang không lệch nhau
    const sa = safe(() => siteAudit()?.read(), null);
    if (sa?.pillars) {
      const pm = sa.pillars.find((p) => p.key === 'measure');
      const web = sa.pillars.filter((p) => p.key !== 'measure' && p.score != null), ws = web.length ? Math.round(web.reduce((a, p) => a + p.score, 0) / web.length) : null;
      if (pm?.score != null && by.measure && pm.score < by.measure.score) { by.measure.minus.push({ title: `Audit Website chấm Đo lường ${pm.score}/100`, points: by.measure.score - pm.score, href: '/web-audit', cta: 'Xem Audit' }); by.measure.score = pm.score; }
      if (ws != null && by.landing && ws < by.landing.score) { by.landing.minus.push({ title: `Audit Website chấm website ${ws}/100`, points: by.landing.score - ws, href: '/web-audit', cta: 'Xem Audit' }); by.landing.score = ws; }
    }
    for (const p of parts) p.score = Math.max(0, p.score);
    const aw = Object.values(ADS_AREAS).reduce((x, y) => x + y, 0);
    by.ads.score = Math.round(Object.entries(ADS_AREAS).reduce((x, [k, wt]) => x + Math.max(0, area[k]) * wt, 0) / aw);
    by.ads.areas = Object.fromEntries(Object.keys(ADS_AREAS).map((k) => [k, Math.max(0, area[k])]));
    // Còn lỗi gấp (đo lường hỏng, web sập, QC bị từ chối…) thì tối đa 59 — số liệu khác không đáng tin tới khi sửa
    // Chỉ tính lỗi gấp thuộc phần đang được chấm (tắt dữ liệu lead → phần Chăm sóc khách không chấm, lỗi của nó không giới hạn điểm)
    const crit = items.filter((x) => x.level === 'critical' && by[PART_OF[x.key]]);
    const wsum = parts.reduce((s, p) => s + p.weight, 0);
    // Tỉ trọng hiển thị: quy về tổng 100% theo các phần đang chấm (bỏ phần Chăm sóc khách thì 30/50/10 → 33/56/11)
    // (làm tròn kiểu "phần dư lớn nhất" để tổng luôn đúng 100)
    const shares = (() => { const raw = parts.map((p) => p.weight * 100 / wsum), fl = raw.map(Math.floor); let left = 100 - fl.reduce((a, b) => a + b, 0);
      raw.map((r, i) => [r - fl[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left > 0) { fl[i]++; left--; } }); return Object.fromEntries(parts.map((p, i) => [p.key, fl[i]])); })();
    const raw = Math.round(parts.reduce((s, p) => s + p.score * p.weight, 0) / wsum), score = crit.length ? Math.min(59, raw) : raw;
    const week = weekOf(t);
    db.prepare('INSERT OR REPLACE INTO health_weekly (week, score, parts, at) VALUES (?, ?, ?, ?)').run(week, score, JSON.stringify(parts.map((p) => [p.key, p.score])), t);
    const hist = db.prepare('SELECT week, score FROM health_weekly ORDER BY week DESC LIMIT 12').all().reverse();
    const prev = hist.filter((h) => h.week < week).at(-1);
    const worst = [...parts].sort((a, b) => (a.score - b.score) || (b.weight - a.weight))[0];
    return { score, grade: score >= 80 ? 'Tốt' : score >= 60 ? 'Cần cải thiện' : 'Yếu', delta: prev ? score - prev.score : null, prevWeek: prev?.week || null,
      parts: parts.map(({ key, label, weight, why, score: s, minus, areas }) => ({ key, label, weight, share: shares[key], why, score: s, minus, ...(areas ? { areas } : {}) })), history: hist,
      skipped: PARTS.filter((p) => !by[p.key]).map((p) => ({ key: p.key, label: p.label, reason: p.key === 'sales' ? 'Đang tắt "Dùng số liệu khách hàng (lead)"' : '' })),
      capped: crit.length && raw > 59 ? raw : null,
      text: crit.length && raw > 59 ? `Còn ${crit.length} lỗi gấp (${crit[0].title}) — điểm bị giới hạn 59 tới khi sửa, vì số liệu khác không đáng tin.` : worst.score < 100 ? `Kéo điểm xuống nhiều nhất: ${worst.label} (${worst.score}/100) — ${worst.minus[0]?.title || worst.why}.` : 'Không có điểm trừ — giữ nhịp kiểm tra hằng tuần.' };
  }

  // ---------- Việc cần làm trong tuần ----------
  function routine(t = now()) {
    const week = weekOf(t), done = getJ(`coach.done.${week}`, {}), from7 = t - 7 * DAY;
    const items = safe(() => today.list(t), []), k = (key) => items.find((x) => x.key === key);
    const crit = items.filter((x) => x.level === 'critical');
    const out = [];
    const add = (x) => out.push({ ...x, done: !!done[x.key], auto: x.n === 0 });
    add({ key: 'critical', title: 'Xử lý việc gấp', why: 'Lỗi đo lường / website / quảng cáo bị từ chối làm mất tiền mỗi ngày', n: crit.length,
      detail: crit.length ? crit.map((x) => x.title).slice(0, 3).join(' · ') : 'Không có việc gấp', href: '/', cta: 'Xem' });
    const w = k('waste');
    add({ key: 'waste', title: 'Phủ định cụm từ tìm kiếm lãng phí', why: 'Việc tiết kiệm tiền nhanh nhất — chuyên gia làm mỗi tuần', n: w?.n || 0, detail: w ? w.title : 'Không có cụm từ lãng phí mới', href: '/#wasteCard', cta: 'Phủ định' });
    const r = k('rules');
    add({ key: 'rules', title: 'Duyệt đề xuất tối ưu', why: 'Đọc lý do từng đề xuất, duyệt hoặc bỏ qua — đừng để tồn', n: r?.n || 0, detail: r ? r.title : 'Không có đề xuất chờ', href: '/optimize#quy-tac', cta: 'Duyệt' });
    const cu = cpaUp(t);
    add({ key: 'cpa', title: 'Xem chiến dịch có CPA tăng', why: 'Bắt sớm chiến dịch xấu đi trước khi tốn nhiều tiền', n: cu.length,
      detail: cu.length ? cu.slice(0, 3).map((c) => `${c.name}: ${money(c.prev)} → ${money(c.cur)}`).join(' · ') : 'Không chiến dịch nào CPA tăng > 30% so với tuần trước', href: '/campaigns', cta: 'Mở chiến dịch' });
    if (useLeads()) {
    const stale = safe(() => db.prepare("SELECT COUNT(*) n FROM leads WHERE status IN ('new','contacted','quoted') AND quality != 'spam' AND created_at < ? AND created_at > ?").get(from7, t - 60 * DAY).n, 0);
    add({ key: 'leads', title: 'Cập nhật trạng thái khách (chốt / không chốt)', why: 'Có trạng thái chốt đơn mới biết chiến dịch nào ra tiền và đẩy đơn chốt về Google', n: stale,
      detail: stale ? `${stale} khách quá 7 ngày chưa có kết quả` : 'Khách đều đã có kết quả', href: '/leads', cta: 'Cập nhật' });
    }
    const ads = (k('disapproved')?.n || 0) + (k('broken_url')?.n || 0) + (k('qs_drop')?.n || 0);
    add({ key: 'ads', title: 'Kiểm tra quảng cáo & điểm chất lượng', why: 'QC bị từ chối không chạy; điểm chất lượng thấp làm giá click cao', n: ads,
      detail: ads ? [k('disapproved')?.title, k('broken_url')?.title, k('qs_drop')?.title].filter(Boolean).join(' · ') : 'Không có quảng cáo lỗi / điểm tụt', href: '/optimize#suc-khoe', cta: 'Xem' });
    const ip = k('ip_flags');
    add({ key: 'fraud', title: 'Duyệt IP nghi click ảo', why: 'Chặn đối thủ / bot trước khi tiêu thêm tiền', n: ip?.n || 0, detail: ip ? ip.title : 'Không có IP chờ duyệt', href: '/#flagsCard', cta: 'Duyệt' });
    const vn = new Date(t + 7 * 3_600_000);
    if (vn.getUTCDate() <= 7) {
      add({ key: 'month', title: 'Đánh giá tháng: chi phí thật mỗi khách so với mức chịu được', why: 'Quyết định tăng ngân sách, giữ nguyên hay sửa trang đích', n: 1, detail: 'Tuần đầu tháng — xem lại Hồ sơ & ngân sách', href: '/setup#budget', cta: 'Đánh giá' });
      add({ key: 'newad', title: 'Thêm 1 mẫu quảng cáo mới để thử', why: 'Luôn có 1 mẫu mới so với mẫu cũ — tiêu đề yếu thì thay', n: 1, detail: 'Mỗi tháng 1 lần', href: '/adsplus#assets', cta: 'Viết mẫu mới' });
    }
    const need = out.filter((x) => !x.auto);
    return { week, items: out, total: need.length, doneCount: need.filter((x) => x.done).length };
  }
  // Chiến dịch CPA 7 ngày qua tăng > 30% so với 7 ngày trước (đủ dữ liệu)
  function cpaUp(t) {
    const q = (a, b) => new Map(safe(() => db.prepare('SELECT campaign_id, MAX(campaign_name) name, SUM(cost) cost, SUM(conversions) conv FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY campaign_id').all(a, b), []).map((r) => [r.campaign_id, r]));
    const cur = q(vnDate(t - 7 * DAY), vnDate(t - DAY)), prev = q(vnDate(t - 14 * DAY), vnDate(t - 8 * DAY));
    const out = [];
    for (const [id, c] of cur) {
      const p = prev.get(id); if (!p || c.conv < 2 || p.conv < 2) continue;
      const a = c.cost / c.conv, b = p.cost / p.conv;
      if (a > b * 1.3) out.push({ id, name: c.name, cur: a, prev: b });
    }
    return out.sort((x, y) => y.cur / y.prev - x.cur / x.prev);
  }
  function setDone(key, d, t = now()) {
    const wk = weekOf(t), m = getJ(`coach.done.${wk}`, {});
    if (d) m[key] = t; else delete m[key];
    settings.set({ [`coach.done.${wk}`]: JSON.stringify(m) });
    return routine(t);
  }

  // Nhắc thứ Hai 9 giờ qua Telegram (1 lần / tuần)
  async function remind({ force = false } = {}) {
    if (!telegram?.enabled?.()) return { ok: false, message: 'Chưa kết nối Telegram' };
    if (settings.get('coach.remind') === '0' && !force) return { ok: false };
    const t = now(), vn = new Date(t + 7 * 3_600_000);
    if (!force && (vn.getUTCDay() !== 1 || vn.getUTCHours() < 9)) return { ok: false };
    const key = `coach|${weekOf(t)}`;
    if (!force && db.prepare('SELECT 1 FROM alerts_sent WHERE key = ?').get(key)) return { ok: false };
    const H = health(t), R = routine(t), todo = R.items.filter((x) => !x.auto);
    const url = dashUrl() ? dashUrl() + '/coach' : '';
    await telegram.send(`🧭 <b>Trợ lý tuần — ${vn.toISOString().slice(8, 10)}/${vn.toISOString().slice(5, 7)}</b>\n`
      + (H.score != null ? `Điểm sức khỏe: <b>${H.score}/100</b> (${H.grade})${H.delta != null ? ` · ${H.delta >= 0 ? '+' : ''}${H.delta} so với tuần trước` : ''}\n${H.text}\n\n` : '')
      + (todo.length ? `<b>Việc tuần này (${todo.length}):</b>\n${todo.map((x) => `• ${x.title} — <i>${x.detail}</i>`).join('\n')}` : '✅ Tuần này không có việc cần làm.')
      + (url ? `\n\n👉 ${url}` : ''));
    db.prepare('INSERT OR REPLACE INTO alerts_sent (key, at) VALUES (?, ?)').run(key, t);
    return { ok: true, message: 'Đã gửi trợ lý tuần qua Telegram' };
  }
  function setRemind(on) { settings.set({ 'coach.remind': on ? '1' : '0' }); return { remind: on }; }
  function setUseLeads(on) { settings.set({ 'leads.use': on ? '1' : '0' }); return view(); }
  function view(t = now()) { return { health: health(t), routine: routine(t), remind: settings.get('coach.remind') !== '0', telegram: !!telegram?.enabled?.(), useLeads: useLeads() }; }

  return { health, routine, setDone, remind, setRemind, setUseLeads, view };
}
