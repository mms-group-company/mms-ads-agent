// 🌙 Khách liên hệ ngoài giờ: đang mất bao nhiêu khách / đơn; nên bật form gọi lại, xếp người trực hay giảm thầu (gộp onsite#6 + sales#5).
// Chỉ xét khách TỰ liên hệ (form website, cuộc gọi tổng đài): lead nhập tay có giờ tạo = lúc sale nhập, không phải lúc khách liên hệ.
// Thời gian chờ tính theo giờ đồng hồ (gồm cả qua đêm) như speedOf / response_min — mục này chỉ tách riêng nhóm ngoài giờ.
// Chỉ dùng số tổng hợp — không đọc tên, số điện thoại, email hay nội dung khách gõ.
export const KEY = 'offHours';

export const METRICS = [
  { id: 'off_hours', g: 'sales', label: 'Khách đến ngoài giờ làm việc', fmt: 'pct', lower: null, src: 'leads',
    what: 'Phần trăm khách tự liên hệ (form, cuộc gọi tổng đài) rơi vào ngoài giờ làm việc.',
    formula: 'Lead hợp lệ do khách tự liên hệ (form website, cuộc gọi tổng đài; không tính lead nhập tay) tạo ngoài giờ làm việc ÷ cùng loại lead',
    good: 'Chỉ để theo dõi; trên 30% thì cần form gọi lại / người trực', improve: '🔬 → Giờ & ngày → Khách muốn liên hệ ngoài giờ' },
  { id: 'off_wait', g: 'sales', label: 'Thời gian chờ thật của khách ngoài giờ', fmt: 'min', lower: true, src: 'sales', def: { max: 720 },
    what: 'Khách để lại thông tin ngoài giờ phải chờ bao lâu (giờ đồng hồ) mới được gọi lần đầu.',
    formula: 'Trung vị (lần liên hệ đầu − lúc để lại thông tin) theo giờ đồng hồ, chỉ lead ngoài giờ, bỏ cuộc gọi đã nghe máy, bỏ chênh > 7 ngày',
    good: 'Dưới 12 giờ; tốt nhất gọi trước 9h sáng hôm sau', improve: 'Nhắc gọi đầu giờ (📈 Chuyển đổi → ☎️ Sale), Zalo ZNS xác nhận ngay' },
];
export const NEED = {}; // 'leads' và 'sales' đã có câu báo thiếu trong kpi.js
export const NO_SIGNAL = [];

const HOUR = 3600_000, WAIT_MAX = 7 * 86400_000, FOLLOW = 2 * 86400_000, SLOW = 15 * 60_000;
const DEF_WORK = { start: 8, end: 20, days: [1, 2, 3, 4, 5, 6] };
// Khách tự liên hệ: created_at là lúc khách liên hệ thật (bỏ lead nhập tay; giữ cuộc gọi tổng đài kể cả gọi nhỡ)
const SELF = "(COALESCE(source,'web') = 'web' OR form = 'call-tracking')";
const ANSWERED = "EXISTS (SELECT 1 FROM calls k WHERE k.lead_id = leads.id AND k.status = 'answered')";
const SLOTS = ['in', 'evening', 'night', 'off_day'], OFF = ['evening', 'night', 'off_day'];
const DEMAND = { call: ['call_click', 'widget_call'], chat: ['zalo_click', 'widget_zalo', 'messenger_click'], form: ['form_submit'] };
const DNAME = { call: 'Bấm gọi', chat: 'Nhắn Zalo / Messenger', form: 'Gửi form' };
const nf = (v, d = 0) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: d }).format(v);
const money = (v) => (v == null ? '–' : `${nf(Math.round(v))} ₫`);
const r1 = (v) => Math.round(v * 10) / 10;
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// Giờ làm việc (giờ VN, 0 = Chủ nhật); cài đặt hỏng → mặc định 8–20h T2–T7
function workOf(ctx) {
  let w = {};
  try { w = ctx.work() || {}; } catch { /* dùng mặc định */ }
  const start = Number.isInteger(+w.start) ? +w.start : DEF_WORK.start, end = Number.isInteger(+w.end) ? +w.end : DEF_WORK.end;
  const days = Array.isArray(w.days) && w.days.length ? [...new Set(w.days.map(Number).filter((d) => d >= 0 && d <= 6))].sort() : DEF_WORK.days;
  return end > start ? { start, end, days } : DEF_WORK;
}
// Nhóm giờ của một thời điểm: trong giờ / tối (hết giờ – 23h) / đêm & sáng sớm / ngày nghỉ
export function slotOf(t, w) {
  const p = new Date(t + 7 * HOUR), h = p.getUTCHours();
  if (!w.days.includes(p.getUTCDay())) return 'off_day';
  if (h >= w.start && h < w.end) return 'in';
  if (h >= w.end && h < 23) return 'evening';
  return 'night';
}
const slotName = (k, w) => ({ in: 'Trong giờ làm việc', evening: `Tối (${w.end}h–23h)`, night: `Đêm & sáng sớm (${Math.max(23, w.end) % 24}h–${w.start}h)`, off_day: 'Ngày nghỉ' })[k];
const hoursOf = (k, w) => { const r = (a, b) => Array.from({ length: Math.max(0, b - a) }, (_, i) => a + i); return k === 'evening' ? r(w.end, 23) : k === 'night' ? [...r(Math.max(23, w.end), 24), ...r(0, w.start)] : []; };

// Lead theo nhóm giờ — dùng chung cho run() và values(); ghi nhớ theo (ctx, khoảng ngày, phút)
const memo = new WeakMap();
function leadsOf(ctx, R) {
  const k = `${R.since}|${R.until}|${Math.floor(ctx.now() / 60000)}`;
  let m = memo.get(ctx);
  if (!m) memo.set(ctx, (m = new Map()));
  if (!m.has(k)) { if (m.size > 8) m.clear(); m.set(k, computeLeads(ctx, R)); }
  return m.get(k);
}
function computeLeads(ctx, R) {
  const { db, LEAD_OK, DAY } = ctx, w = workOf(ctx), now = ctx.now();
  const S = Object.fromEntries(SLOTS.map((k) => [k, { n: 0, won: 0, rev: 0, waits: [], old: 0, uncontacted: 0, slow: 0 }]));
  for (const l of db.prepare(`SELECT created_at, contacted_at, status, value, source, ${ANSWERED} ans FROM leads WHERE created_at >= ? AND created_at < ? AND ${LEAD_OK} AND ${SELF}`).all(R.since, R.until + 1)) {
    const o = S[slotOf(l.created_at, w)];
    o.n++; if (l.status === 'won') { o.won++; o.rev += l.value || 0; }
    // "Gọi lại chậm" đúng như speedOf (dòng 📞 bản tin): không phải cuộc gọi, gọi lần đầu sau ≥ 15 phút hoặc quá 1 ngày chưa gọi
    if ((l.source ?? 'web') !== 'call' && (l.contacted_at ? l.contacted_at >= l.created_at && l.contacted_at - l.created_at >= SLOW : l.status === 'new' && l.created_at < now - DAY)) o.slow++;
    if (l.ans) continue; // cuộc gọi đã nghe máy: khách được nói chuyện ngay, không có thời gian chờ
    const d = l.contacted_at != null ? l.contacted_at - l.created_at : null;
    if (d != null && d >= 0 && d <= WAIT_MAX) o.waits.push(d / 60000); // > 7 ngày thường là contacted_at do nhập doanh thu ghi
    if (l.created_at < now - DAY) { o.old++; if (l.status === 'new' && l.contacted_at == null) o.uncontacted++; }
  }
  const total = SLOTS.reduce((a, k) => a + S[k].n, 0);
  const off = { n: OFF.reduce((a, k) => a + S[k].n, 0), won: OFF.reduce((a, k) => a + S[k].won, 0) };
  return { w, S, total, off, offWaits: OFF.flatMap((k) => S[k].waits) };
}

export function values(ctx, R) {
  // Một truy vấn nhẹ trên bảng leads → tính cả trong chuỗi 8 tuần (light)
  const L = leadsOf(ctx, R);
  return { off_hours: L.total >= 10 ? L.off.n / L.total : null, off_wait: L.offWaits.length >= 5 ? median(L.offWaits) : null };
}

export function run(ctx, env) {
  const { db, div, pc, LEAD_OK, zTest, config } = ctx, { R, scale = 1, pool = [], costPerVisit = null } = env;
  const L = leadsOf(ctx, R), w = L.w, s0 = R.since, s1 = R.until + 1;
  let wc = {};
  try { wc = ctx.widgetCfg() || {}; } catch { /* mặc định */ }
  const widget = { on: !!wc.on, offCall: wc.offCall !== false, cbOn: wc.cbOn !== false };
  const NOBOT = 'NOT EXISTS (SELECT 1 FROM sessions s WHERE s.id = c.session_id AND (s.webdriver = 1 OR s.fraud_score >= ?))';

  // Chi phí theo khung: lượt vào từ quảng cáo chia theo giờ VÀO (giả định giá click như nhau mọi giờ)
  const V = Object.fromEntries(SLOTS.map((k) => [k, { visits: 0, wonAd: 0 }]));
  for (const x of pool) if (x.ad) { const v = V[slotOf(x.started_at, w)]; v.visits++; if (x.won) v.wonAd++; }
  const rows = SLOTS.map((k) => {
    const o = L.S[k], v = V[k], cost = costPerVisit ? v.visits * costPerVisit : null;
    return { key: k, name: slotName(k, w), n: o.n, share: div(o.n, L.total), won: o.won, close: div(o.won, o.n), revPerLead: div(o.rev, o.n),
      waitMin: o.waits.length >= 3 ? median(o.waits) : null, waitN: o.waits.length, uncontacted: o.old >= 5 ? o.uncontacted / o.old : null,
      visits: v.visits, cost, wonAd: v.wonAd, cps: cost != null && v.wonAd >= 3 ? cost / v.wonAd : null };
  }).filter((r) => r.n || r.visits); // khi giờ kết thúc ≥ 23h thì không có nhóm Tối

  // Nhu cầu liên hệ theo giờ (lượt bấm thật, đã bỏ chuyển đổi nghi ảo / máy tự động)
  // widget_callback không tính vì form gọi lại chỉ hiện ngoài giờ; nút gọi nổi bị ẩn ngoài giờ thì widget_call chỉ có trong giờ → cũng bỏ
  const skip = widget.on && widget.offCall ? new Set(['widget_call']) : new Set();
  const names = Object.values(DEMAND).flat(), grp = Object.fromEntries(Object.entries(DEMAND).flatMap(([g, ns]) => ns.map((n) => [n, g])));
  const D = Object.fromEntries(Object.keys(DEMAND).map((g) => [g, { key: g, name: DNAME[g], n: 0, off: 0 }]));
  for (const c of db.prepare(`SELECT c.name, c.created_at t FROM conversions c WHERE c.created_at >= ? AND c.created_at < ? AND c.suspicious = 0 AND c.name IN (${names.map(() => '?').join(',')}) AND ${NOBOT}`)
    .all(s0, s1, ...names, config.fraudThreshold)) {
    if (skip.has(c.name)) continue;
    const g = D[grp[c.name]]; g.n++; if (slotOf(c.t, w) !== 'in') g.off++;
  }
  const demand = Object.values(D).filter((g) => g.n).map((g) => ({ key: g.key, name: g.name, n: g.n, off: g.off, offShare: g.off / g.n }));
  const dn = demand.reduce((a, g) => a + g.n, 0), doff = demand.reduce((a, g) => a + g.off, 0), offShare = dn >= 10 ? doff / dn : null;

  // Form gọi lại: đếm khách (sid) mở form chứ không đếm lượt bấm — nút 🌙 bấm lần nữa là đóng form
  const cbOpen = db.prepare("SELECT COUNT(DISTINCT sid) n FROM page_events WHERE name = 'widget' AND form = 'widget_cb_open' AND at >= ? AND at < ?").get(s0, s1).n;
  const cbLead = db.prepare(`SELECT COUNT(DISTINCT session_id) s, COUNT(*) n FROM leads WHERE form = 'ag-callback' AND created_at >= ? AND created_at < ? AND ${LEAD_OK}`).get(s0, s1);
  const cbRate = cbOpen >= 10 ? Math.min(1, cbLead.s / cbOpen) : 0.2;

  // Gọi nhỡ trong giờ / ngoài giờ (cần nối tổng đài; cột status: answered / missed / short)
  const cl = { in: { n: 0, m: 0 }, off: { n: 0, m: 0 } };
  for (const k of db.prepare("SELECT started_at t, status FROM calls WHERE started_at >= ? AND started_at < ? AND COALESCE(direction, 'in') = 'in'").all(s0, s1)) { const o = slotOf(k.t, w) === 'in' ? cl.in : cl.off; o.n++; if (k.status === 'missed') o.m++; }
  const missed = cl.in.n + cl.off.n ? { in: cl.in.n >= 10 ? cl.in.m / cl.in.n : null, off: cl.off.n >= 10 ? cl.off.m / cl.off.n : null, inN: cl.in.n, offN: cl.off.n } : null;

  // Khách bấm gọi ngoài giờ có "đi tiếp" không: lead (cùng phiên — kể cả form gửi ngay trước khi bấm gọi — hoặc cùng khách ±48 giờ)
  // hoặc cuộc gọi được nghe trong 48 giờ (qua cả Chủ nhật nghỉ). ld = phiên được giữ số theo dõi (chỉ khách từ quảng cáo, xem t.js)
  const linked = db.prepare("SELECT COUNT(*) n FROM calls WHERE started_at >= ? AND started_at < ? AND session_id IS NOT NULL AND session_id != ''").get(s0, s1).n >= 5;
  const ck = { in: { n: 0, f: 0, ln: 0, lf: 0 }, off: { n: 0, f: 0, ln: 0, lf: 0 } };
  // nút gọi nổi dùng số riêng (khác số chính) thì không được đổi sang số theo dõi → cuộc gọi từ nút đó không gắn được phiên, không tính "mất"
  const dg = (x) => String(x || '').replace(/\D/g, '').replace(/^84/, '0'), wp = dg(ctx.widgetPhone?.()), mainNo = dg(ctx.callsCfg?.()?.main);
  const wcTracked = !wp || wp === mainNo;
  for (const x of db.prepare(`SELECT x.t, (EXISTS (SELECT 1 FROM leads l WHERE l.session_id = x.sid AND l.created_at <= x.t + ${FOLLOW})
        OR (x.vid IS NOT NULL AND EXISTS (SELECT 1 FROM leads l WHERE l.visitor_id = x.vid AND l.created_at BETWEEN x.t - ${FOLLOW} AND x.t + ${FOLLOW}))
        OR EXISTS (SELECT 1 FROM calls k WHERE k.session_id = x.sid AND k.status = 'answered' AND k.started_at BETWEEN x.t AND x.t + ${FOLLOW})) f,
        EXISTS (SELECT 1 FROM number_leases n WHERE n.sid = x.sid) ld, x.cc
      FROM (SELECT c.session_id sid, MIN(c.created_at) t, MAX(c.visitor_id) vid, MAX(c.name = 'call_click') cc FROM conversions c WHERE c.created_at >= ? AND c.created_at < ? AND c.suspicious = 0
        AND c.name IN ('call_click', 'widget_call') AND c.session_id IS NOT NULL AND c.session_id != '' AND ${NOBOT} GROUP BY c.session_id) x`).all(s0, s1, config.fraudThreshold)) {
    const o = slotOf(x.t, w) === 'in' ? ck.in : ck.off; o.n++; if (x.f) o.f++;
    if (x.ld && (x.cc || wcTracked)) { o.ln++; if (x.f) o.lf++; }
  }
  const inFollow = div(ck.in.f, ck.in.n), offFollow = div(ck.off.f, ck.off.n);
  let lost = null, lostZ = null, lostNote = null;
  const lostMode = linked ? 'measured' : 'relative';
  // Tổng đài theo lượt click: chỉ phiên được giữ số theo dõi mới thấy được cuộc gọi thật. Khách vào tự nhiên / gõ trực tiếp gọi số chính
  // → cuộc gọi không gắn được phiên, nên không đếm là "mất" (dù họ đã được nghe máy)
  if (linked) lost = ck.off.ln - ck.off.lf;
  else if (ck.in.n >= 20 && ck.off.n >= 20) {
    // chưa thấy cuộc gọi thật → chỉ ước lượng theo chênh lệch so với trong giờ, và chỉ khi chênh lệch đủ chắc chắn
    lostZ = zTest(ck.off.f, ck.off.n, ck.in.f, ck.in.n);
    if (lostZ != null && lostZ <= -1.64) lost = ck.off.n * Math.max(0, inFollow - offFollow);
    else { lost = 0; lostNote = 'Khách bấm gọi ngoài giờ để lại thông tin không kém rõ rệt so với trong giờ.'; }
  }

  // Mất đơn: tỉ lệ chốt ngoài giờ thấp hơn trong giờ (kiểm định một phía 95%); chỉ tính một nửa mức chênh vì khách đêm có thể vốn ít ý định mua
  const I = L.S.in, inClose = I.n >= 20 ? I.won / I.n : null, offClose = div(L.off.won, L.off.n);
  const z = zTest(L.off.won, L.off.n, I.won, I.n);
  let loss = null, lossNote = null;
  if (L.off.n >= 20 && inClose != null) {
    if (!(I.won + L.off.won)) lossNote = 'Chưa có đơn chốt nào trong nhóm khách này — cần sale cập nhật "Đã chốt" để so tỉ lệ chốt';
    else if (z != null && z <= -1.64) {
      // xs = phần mất của lead ngoài giờ bị gọi lại chậm (đã nằm trong dòng 📞 gọi lại chậm của bản tin)
      let x = 0, xs = 0;
      for (const k of OFF) { const o = L.S[k]; if (o.n >= 10) { const g = Math.max(0, inClose - o.won / o.n) * 0.5; x += o.n * g; xs += o.slow * g; } }
      const wonAll = SLOTS.reduce((a, k) => a + L.S[k].won, 0), revAll = SLOTS.reduce((a, k) => a + L.S[k].rev, 0), aov = wonAll && revAll ? revAll / wonAll : null;
      if (x > 0.2) loss = { orders: r1(x * scale), money: aov ? Math.round(x * scale * aov) : null, z: Math.round(z * 100) / 100, slowShare: Math.round((xs / x) * 1000) / 1000 };
    } else lossNote = 'Chênh lệch tỉ lệ chốt chưa đủ chắc chắn';
  }

  // Gợi ý giảm thầu khung ngoài giờ chi phí/đơn cao (không tự tạo quy tắc); bỏ nếu mục 6 đã gợi ý giảm thầu khung giờ trùng
  const inRow = rows.find((r) => r.key === 'in');
  const hourOpps = (env.opportunities || []).filter((o) => o.kind === 'hour').map((o) => /(\d+)h\s*[–-]\s*(\d+)h/.exec(o.title || '')).filter(Boolean).map((m) => [+m[1], +m[2]]);
  const clash = (k) => hoursOf(k, w).some((h) => hourOpps.some(([a, b]) => h >= a && h < b));
  const cand = inRow?.cps ? rows.filter((r) => r.key !== 'in' && r.visits >= 20 && r.cps != null && r.cps >= 1.5 * inRow.cps && !clash(r.key)).sort((a, b) => b.cps - a.cps)[0] : null;
  const bidHint = cand ? { key: cand.key, ratio: r1(cand.cps / inRow.cps), link: '/optimize',
    text: `Cân nhắc giảm thầu 20–40% khung ${cand.name.charAt(0).toLowerCase() + cand.name.slice(1)} (chi phí/đơn ước tính gấp ${nf(cand.cps / inRow.cps, 1)} lần trong giờ)` } : null;

  const offLeadShare = div(L.off.n, L.total);
  const advice = loss ? `Khách đến ngoài giờ chốt ${pc(offClose)}, trong giờ ${pc(inClose)} (chắc chắn ≥ 95%). Ước tính mất ~${nf(loss.orders, 1)} đơn/tháng${loss.money ? ` (≈ ${money(loss.money)})` : ''} — chỉ tính một nửa mức chênh vì khách ban đêm có thể vốn ít ý định mua hơn. Gọi lại trước 9h sáng hôm sau, bật form gọi lại và tin Zalo xác nhận ngay.`
    : L.total >= 20 && offLeadShare >= 0.3 ? `${pc(offLeadShare)} khách tự liên hệ rơi vào ngoài giờ — nên có form gọi lại, tin Zalo xác nhận ngay và người trực buổi tối.` : '';

  const opportunities = [];
  if (lost != null && lost >= 5) {
    const cbLive = widget.on && widget.cbOn;
    opportunities.push({ kind: 'offhours',
      title: cbLive ? 'Xếp người trực / chuyển máy ngoài giờ để giữ khách bấm gọi' : 'Bật form "Để lại SĐT, sáng mai gọi lại" ngoài giờ',
      detail: cap((offShare != null ? `${pc(offShare)} lượt bấm liên hệ rơi vào ngoài giờ; ` : '') + (lostMode === 'measured'
        ? `${nf(lost)} khách bấm gọi từ quảng cáo ngoài giờ không có cuộc gọi được nghe máy hay để lại thông tin trong 48 giờ.`
        : `khách bấm gọi ngoài giờ ít để lại thông tin hơn trong giờ (ước ~${nf(lost)} khách; chưa nối tổng đài nên chưa thấy cuộc gọi thật).`)),
      extra: lost * cbRate * (cbLive ? 0.5 : 1), // khách trong kỳ R; form đã bật thì khách đã thấy form → chỉ tính một nửa
      how: '📈 Chuyển đổi → 📲 Nút liên hệ: bật nút nổi, bật "Ẩn nút gọi ngoài giờ" và form gọi lại; bật Zalo ZNS xác nhận ngay; nếu buổi tối nhiều khách thì xếp người trực tới 22h hoặc chuyển máy hotline.',
      link: '/convert#nut' });
  }

  let workSet = false;
  try { workSet = !!ctx.workSet(); } catch { /* chưa cài */ }
  return { ready: L.total >= 20, total: L.total, work: w, workSet, rows, demand, offShare, offLeadShare,
    callback: { opens: cbOpen, leads: cbLead.n }, missed, linked, clicks: { in: ck.in.n, off: ck.off.n, inFollow, offFollow, offAds: ck.off.ln },
    lostCalls: lost == null ? null : r1(lost), lostMode, lostNote, cbRate: Math.round(cbRate * 1000) / 1000,
    inN: I.n, offN: L.off.n, inClose, offClose, loss, lossNote, bidHint, widget, advice, opportunities };
}

// Bản tin thứ Hai: mất đơn vì khách ngoài giờ — không cộng trùng với dòng 📞 gọi lại chậm.
// Chỉ phần của lead ngoài giờ bị gọi lại chậm (slowShare) mới nằm trong dòng 📞; lead được gọi nhanh (người trực) hay cuộc gọi nhỡ thì không.
export function weekly(d, rp) {
  if (!d?.loss) return null;
  const L = d.loss, sp = rp?.speed?.loss;
  const ov = sp ? Math.min(L.orders * (L.slowShare ?? 1), sp.orders) : 0, rest = L.orders - ov;
  const mo = (x) => (L.money && L.orders ? ` (≈ ${money((L.money * x) / L.orders)})` : '');
  if (ov < 0.1) return `🌙 Lead ngoài giờ chốt kém: ước mất ~${nf(L.orders, 1)} đơn/tháng${mo(L.orders)}. Gọi lại trước 9h sáng hôm sau và bật form gọi lại ngoài giờ.`;
  return `🌙 Trong số đơn mất vì gọi lại chậm ở trên, ~${nf(ov, 1)} đơn là khách đến ngoài giờ`
    + (rest >= 0.5 ? `; ngoài phần đó, khách đến ngoài giờ vẫn chốt kém hơn trong giờ — ước mất thêm ~${nf(rest, 1)} đơn/tháng${mo(rest)}.` : '.');
}
