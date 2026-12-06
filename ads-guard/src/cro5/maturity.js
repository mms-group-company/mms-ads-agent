// ⏳ Doanh thu & đơn khi lead chín: khách đến hôm nay vài tuần sau mới chốt → ROAS "hiện tại" của khách mới luôn thấp.
// Học chu kỳ chốt thật (90% đơn chốt trong H ngày) từ lô khách đã đủ cũ, ước tính đơn còn về từ lead đang mở,
// gắn nhãn chiến dịch "Chờ chín" (chưa nên cắt) / "Lỗ thật" (kể cả khi chín vẫn lỗ), đếm lead "Đã liên hệ" bị bỏ quên quá chu kỳ.
// Không tạo cơ hội "+ khách" (đây là doanh thu, không phải thêm khách).
// Chỉ dùng số tổng hợp và tên nhân viên sale — không đọc tên, số điện thoại, email hay nội dung của khách.
import { vnDate } from '../range.js';
import { coverage } from './campaigns.js';

export const KEY = 'maturity';

export const METRICS = [
  { id: 'mature_roas', g: 'money', label: 'ROAS khi lead chín (dự kiến)', fmt: 'x', lower: false, src: 'sales', def: (c) => ({ min: 100 / c.margin }),
    what: 'ROAS của các khách đến TRONG kỳ sau khi họ chốt xong theo chu kỳ chốt thật (khác ROAS thường tính theo ngày chốt đơn).',
    formula: '(Doanh thu đã chốt của khách kỳ này + Đơn dự kiến từ lead đang mở × Giá trị đơn) ÷ Chi phí Google Ads. Đơn đã chốt mà sale chưa nhập giá trị được tính theo giá trị đơn trung bình.',
    good: 'Cao hơn ROAS hòa vốn; đừng cắt chiến dịch chỉ vì ROAS hiện tại thấp khi lead chưa chín.', improve: '🔬 Tối ưu chuyển đổi → ⏳ Doanh thu khi lead chín' },
  { id: 'stuck_leads', g: 'sales', label: 'Lead treo quá chu kỳ chốt', fmt: 'int', lower: true, src: 'sales', state: 'snap',
    what: 'Số khách đang "Đã liên hệ" mà quá chu kỳ chốt (90% đơn chốt trong khoảng này) chưa được cập nhật.',
    formula: 'Lead hợp lệ trạng thái Đã liên hệ, lần cập nhật cuối cũ hơn chu kỳ chốt', good: 'Càng ít càng tốt — 0 là sale đang cập nhật đầy đủ.',
    improve: 'Sale gọi lại (bấm "Đã gọi lại") hoặc đánh "Không mua" để số liệu đúng.' },
];
export const NEED = {};
export const NO_SIGNAL = ['mature_roas', 'stuck_leads'];

const MIN_WON = 10, MIN_LEADS = 30;       // cần ≥ 10 đơn có ngày chốt và ≥ 30 khách đã chín mới tính chu kỳ
const GRP_LEADS = 30, GRP_WON = 5;        // chiến dịch đủ lớn mới có chu kỳ riêng, còn lại dùng toàn tài khoản
const MIN_AOV = 3, STUCK_DEF = 60;        // giá trị đơn cần ≥ 3 đơn có giá trị; chưa có chu kỳ thì lead treo tính mốc 60 ngày
const nf = (v, d = 0) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: d }).format(v);
const money = (v) => (v == null ? '–' : `${nf(Math.round(v))} ₫`);
const htm = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); // bản tin Telegram dùng HTML
const low = (s) => String(s ?? '').trim().toLowerCase();
// bỏ dấu + ký tự lạ như 📡 chiến dịch (campaigns.js): 'chien-dich-d', 'Chien_dich D' = 'Chiến dịch D'
const nmz = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const COV_MIN = 0.3;                      // dưới 30% click có mã → Google không trả mã click của chiến dịch (như 📡)
const lok = (ctx) => ctx.LEAD_OK.replace(/\b(quality|status)\b/g, 'l.$1');

// F(a) = tỉ lệ lead của nhóm đã chốt trong ≤ a ngày (delays đã sắp tăng dần)
function F(g, a) {
  let lo = 0, hi = g.delays.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (g.delays[m] <= a) lo = m + 1; else hi = m; }
  return g.n ? lo / g.n : 0;
}
// Khả năng lead đang mở ở tuổi `age` ngày còn chốt: (pInf − F(a)) ÷ (1 − F(a)), a ≤ H.
// Thận trọng: mẫu số gồm cả lead đã "Không mua" → hơi thấp hơn thật.
export function pOpen(g, age) {
  if (!g || !g.n) return 0;
  const x = F(g, Math.min(Math.max(0, age), g.H));
  return x >= 1 ? 0 : Math.max(0, (g.pInf - x) / (1 - x));
}

// Gắn chiến dịch: mã click (gclid_map) → tên utm_campaign trùng tên chiến dịch → utm_campaign là mã chiến dịch ({campaignid})
// → tên utm_campaign không dấu / gạch nối trùng tên chiến dịch
function campMaps(db) {
  const ids = new Set(), names = new Map(), byName = new Map(), byNm = new Map();
  for (const r of db.prepare('SELECT campaign_id id, MAX(campaign_name) name FROM ads_daily WHERE campaign_id IS NOT NULL GROUP BY campaign_id').all()) {
    const id = String(r.id); ids.add(id); names.set(id, r.name || id);
    if (r.name) {
      byName.set(String(r.name).trim(), id); if (!byName.has(low(r.name))) byName.set(low(r.name), id);
      const k = nmz(r.name); if (k && !byNm.has(k)) byNm.set(k, id);
    }
  }
  return { ids, names, byName, byNm };
}
export function campaignKeyOf(l, maps) {
  if (l.cid != null && l.cid !== '') return String(l.cid);
  const u = String(l.utm ?? '').trim();
  if (!u) return null;
  return maps.byName.get(u) || maps.byName.get(low(u)) || (maps.ids.has(u) ? u : null) || maps.byNm?.get(nmz(u)) || null;
}
const keyOf = (l, maps) => { const k = campaignKeyOf(l, maps); if (k && l.cname && !maps.names.has(k)) maps.names.set(k, l.cname); return k; };

// Ghi nhớ theo (ctx, dữ liệu, phút): sale cập nhật / thêm lead / đổi cài đặt → tính lại ngay
const memo = new WeakMap();
function cached(ctx, k, fn) {
  let m = memo.get(ctx);
  if (!m) memo.set(ctx, (m = new Map()));
  if (!m.has(k)) { if (m.size > 16) m.clear(); m.set(k, fn()); }
  return m.get(k);
}
function sig(ctx) {
  const { db } = ctx, b = ctx.biz() || {};
  const l = db.prepare("SELECT COUNT(*) n, MAX(updated_at) u, TOTAL(value) v, TOTAL(status = 'won') w, TOTAL(status = 'contacted') c FROM leads").get();
  const a = db.prepare('SELECT COUNT(*) n, TOTAL(cost) c FROM ads_daily').get(), g = db.prepare('SELECT MAX(rowid) r FROM gclid_map').get();
  return [Math.floor(ctx.now() / 60000), l.n, l.u, l.v, l.w, l.c, a.n, a.c, g.r, b.margin, b.aov].join('|');
}

// Chu kỳ chốt + lô khách đã chín (không phụ thuộc khoảng ngày đang xem)
function cycle(ctx) {
  const { db, DAY } = ctx, now = ctx.now(), y0 = now - 365 * DAY, OK = lok(ctx);
  const dq = db.prepare(`SELECT (won_at - created_at) * 1.0 / ${DAY} d FROM leads WHERE status = 'won' AND ${ctx.LEAD_OK} AND won_at IS NOT NULL AND won_at >= created_at AND created_at >= ? AND created_at < ?`);
  // lấy độ trễ từ khách đến trước 90 ngày (khách mới chỉ kịp có đơn chốt nhanh → chu kỳ bị ngắn giả); thiếu mới lùi về cả 12 tháng
  let ds = dq.all(y0, now - 90 * DAY).map((r) => r.d), short = false;
  if (ds.length < MIN_WON) { ds = dq.all(y0, now + 1).map((r) => r.d); short = true; }
  ds.sort((a, b) => a - b);
  const sample = ds.length;
  if (sample < MIN_WON) return { ready: false, sample, matured: null, short, H: null, p90: null };
  const p90 = ds[Math.floor(0.9 * (sample - 1))], H = Math.min(180, Math.max(14, Math.ceil(p90)));
  const maps = campMaps(db);
  const rows = db.prepare(`SELECT l.created_at c, l.status s, l.value v, l.won_at w, m.campaign_id cid, m.campaign_name cname, l.utm_campaign utm
    FROM leads l LEFT JOIN gclid_map m ON m.gclid = l.gclid WHERE l.created_at >= ? AND l.created_at < ? AND ${OK}`).all(y0, now - H * DAY);
  if (rows.length < MIN_LEADS) return { ready: false, sample, matured: rows.length, short, H, p90 };
  // giá trị đơn toàn tài khoản: đơn có giá trị của khách 12 tháng qua → không có thì giá trị đơn TB ở 💼 Kinh doanh → không có thì null
  const av = db.prepare(`SELECT COUNT(*) n, AVG(value) a FROM leads WHERE status = 'won' AND value > 0 AND ${ctx.LEAD_OK} AND created_at >= ?`).get(y0);
  const bAov = Number(ctx.biz()?.aov) || 0;
  const aovAcc = av.n >= MIN_AOV ? av.a : bAov > 0 ? bAov : null, aovSrc = av.n >= MIN_AOV ? 'orders' : bAov > 0 ? 'biz' : null;
  const mk = (xs, fallback) => {
    const won = xs.filter((r) => r.s === 'won'), vals = won.filter((r) => r.v > 0);
    // won_at trống hoặc sớm hơn ngày có lead (đơn nhập từ file doanh thu) → coi như chốt ngay
    const delays = won.map((r) => (r.w == null ? 0 : Math.max(0, (r.w - r.c) / DAY))).sort((a, b) => a - b);
    return { n: xs.length, won: won.length, pInf: won.length / xs.length, delays, H, aov: vals.length >= MIN_AOV ? vals.reduce((a, r) => a + r.v, 0) / vals.length : fallback };
  };
  const account = { ...mk(rows, aovAcc), aov: aovAcc };
  const by = new Map();
  for (const r of rows) { const k = keyOf(r, maps); if (k) (by.get(k) || by.set(k, []).get(k)).push(r); }
  const groups = new Map();
  for (const [k, xs] of by) if (xs.length >= GRP_LEADS && xs.filter((r) => r.s === 'won').length >= GRP_WON) groups.set(k, mk(xs, aovAcc));
  return { ready: true, sample, matured: rows.length, short, H, p90, maps, account, groups, aovSrc };
}
const cycleOf = (ctx, s = sig(ctx)) => cached(ctx, 'cy|' + s, () => cycle(ctx));
export const cycleStats = (ctx) => cycleOf(ctx);

// Lead "Đã liên hệ" không được cập nhật quá chu kỳ chốt (chưa có chu kỳ → 60 ngày)
function stuck(ctx, cy) {
  const { db, DAY } = ctx, now = ctx.now(), Hs = cy.ready ? cy.H : STUCK_DEF;
  const xs = db.prepare(`SELECT l.assigned_to who, l.created_at c, COALESCE(l.updated_at, l.created_at) u, m.campaign_id cid, m.campaign_name cname, l.utm_campaign utm
    FROM leads l LEFT JOIN gclid_map m ON m.gclid = l.gclid WHERE l.status = 'contacted' AND ${lok(ctx)} AND COALESCE(l.updated_at, l.created_at) < ?`).all(now - Hs * DAY);
  const maps = cy.maps || campMaps(db), sale = new Map(), camp = new Map();
  let remain = cy.ready && cy.account.aov != null ? 0 : null, oldest = 0;
  for (const x of xs) {
    const who = String(x.who || '').trim() || '(chưa giao)', k = keyOf(x, maps);
    sale.set(who, (sale.get(who) || 0) + 1);
    camp.set(k, (camp.get(k) || 0) + 1);
    oldest = Math.max(oldest, (now - x.u) / DAY);
    if (remain != null) { const g = cy.groups.get(k) || cy.account; remain += pOpen(g, (now - x.c) / DAY) * (g.aov ?? 0); }
  }
  return {
    n: xs.length, horizon: Hs, oldestDays: xs.length ? Math.floor(oldest) : null, remain,
    bySale: [...sale].map(([who, n]) => ({ who, n })).sort((a, b) => b.n - a.n || a.who.localeCompare(b.who)).slice(0, 30),
    byCamp: [...camp].map(([k, n]) => ({ id: k, name: k ? maps.names.get(k) || k : '(không rõ)', n })).sort((a, b) => b.n - a.n).slice(0, 10),
  };
}
const stuckOf = (ctx, s, cy) => cached(ctx, 'st|' + s, () => stuck(ctx, cy));

function compute(ctx, R, s) {
  const { db, DAY } = ctx, now = ctx.now(), cy = cycleOf(ctx, s), st = stuckOf(ctx, s, cy);
  const base = { horizon: cy.H, p90: cy.p90 == null ? null : Math.round(cy.p90 * 10) / 10, sample: cy.sample, matured: cy.matured, short: cy.short, stuck: st };
  if (!cy.ready) return { ready: false, ...base, need: { won: MIN_WON, leads: MIN_LEADS }, notes: [] };
  const H = cy.H, b = ctx.biz() || {}, margin = Math.min(100, Math.max(1, Number(b.margin) || 40)), be = 100 / margin;
  const leads = db.prepare(`SELECT l.created_at c, l.status s, l.value v, m.campaign_id cid, m.campaign_name cname, l.utm_campaign utm
    FROM leads l LEFT JOIN gclid_map m ON m.gclid = l.gclid WHERE l.created_at >= ? AND l.created_at < ? AND ${lok(ctx)}`).all(R.since, R.until + 1);
  const camps = db.prepare('SELECT campaign_id id, MAX(campaign_name) name, SUM(cost) cost, COALESCE(SUM(clicks),0) clicks FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY campaign_id HAVING SUM(cost) > 0 ORDER BY SUM(cost) DESC').all(R.from, R.to);
  // số click có mã của từng chiến dịch (PMax/YouTube/Demand Gen trên iPhone thường không có gclid)
  const mapped = new Map(db.prepare('SELECT campaign_id id, COUNT(*) n FROM gclid_map WHERE date BETWEEN ? AND ? GROUP BY 1').all(R.from, R.to).map((x) => [String(x.id), x.n]));
  // độ phủ giống thẻ 📡 (mã click hoặc utm_campaign) — không có thì chỉ tính theo mã click
  let covMap = new Map(); try { covMap = coverage(ctx, R); } catch { /* giữ cách tính theo mã click */ }
  // revImp: đơn đã chốt nhưng sale chưa nhập giá trị → tạm tính bằng giá trị đơn trung bình (đã dùng cho lead đang mở)
  const blank = () => ({ leads: 0, wonNow: 0, revNow: 0, revImp: 0, noVal: 0, expWon: 0, expRevSum: 0, noAov: false, tailWon: 0 });
  const T = blank(), byKey = new Map();
  let unknown = 0;
  for (const l of leads) {
    const k = keyOf(l, cy.maps), g = cy.groups.get(k) || cy.account, age = (now - l.c) / DAY;
    if (!k) unknown++;
    const accs = [T]; if (k) accs.push(byKey.get(k) || byKey.set(k, blank()).get(k));
    for (const a of accs) {
      a.leads++;
      if (l.s === 'won') { a.wonNow++; if (l.v > 0) a.revNow += l.v; else if (g.aov != null) { a.revImp += g.aov; a.noVal++; } }
      else if (l.s === 'new' || l.s === 'contacted') {
        const P = pOpen(g, age);
        a.expWon += P; if (age >= H) a.tailWon += P;
        if (g.aov == null) { if (P > 0) a.noAov = true; } else a.expRevSum += P * g.aov;
      }
    }
  }
  const unmatched = leads.length ? unknown / leads.length : 0;
  const costAll = camps.reduce((a, c) => a + c.cost, 0), mature = R.until + H * DAY > now, until = vnDate(R.until + H * DAY);
  const rows = camps.map((c) => {
    const id = String(c.id), a = byKey.get(id) || blank(), g = cy.groups.get(id) || cy.account;
    const expRev = g.aov == null || a.noAov ? null : a.expRevSum, rv = a.revNow + a.revImp;
    const roasNow = rv / c.cost, roasMature = expRev == null ? null : (rv + expRev) / c.cost;
    // Google không trả mã click (< 30% click có mã) mà có khách chưa gắn được chiến dịch → khách của chiến dịch này có thể nằm trong đó
    const cv = covMap.get(id), nocov = unknown > 0 && c.clicks >= 30 && (cv ? !cv.covered : (mapped.get(id) || 0) / c.clicks < COV_MIN);
    // nhãn theo thứ tự: đã hòa vốn → thiếu giá trị đơn → chờ chín → lỗ thật (kể cả thêm 1 đơn ngoài dự kiến) → chưa đủ dữ liệu
    let label = 'few';
    if (roasNow >= be) label = 'ok';
    else if (roasMature == null) label = 'noval';
    else if (roasMature >= be && mature) label = 'wait';
    else if (!nocov && c.cost >= costAll * 0.05 && (rv + expRev + g.aov) / c.cost < be && unmatched <= 0.5) label = 'loss';
    return { id, name: c.name || id, cost: c.cost, share: costAll ? c.cost / costAll : null, leads: a.leads, wonNow: a.wonNow, revNow: a.revNow, revImp: a.revImp,
      expWon: a.expWon, expRev, roasNow, roasMature, label, nocov, until: label === 'wait' ? until : null, own: cy.groups.has(id), aov: g.aov };
  });
  // Tổng: mọi khách hợp lệ của kỳ (kể cả không qua quảng cáo) ÷ tổng chi phí Google Ads — giống cohort_close / 🧩 chiến dịch
  const cost = ctx.adCost(R).c, expRev = cy.account.aov == null || T.noAov ? null : T.expRevSum, rvT = T.revNow + T.revImp;
  const total = { cost, leads: T.leads, wonNow: T.wonNow, revNow: T.revNow, revImp: T.revImp, expWon: T.expWon, expRev, tailWon: T.tailWon,
    roasNow: cost ? rvT / cost : null, roasMature: cost && expRev != null ? (rvT + expRev) / cost : null };
  const notes = [];
  if (unmatched > 0.5 && leads.length) notes.push('Hơn nửa khách chưa gắn được chiến dịch (gọi điện/Zalo/nhập tay) → ROAS theo chiến dịch thấp hơn thực tế, chưa kết luận lỗ.');
  if (T.noVal) notes.push(`${nf(T.noVal)} đơn đã chốt chưa nhập giá trị → khi tính ROAS tạm coi mỗi đơn bằng giá trị đơn trung bình. Sale nên nhập giá trị khi bấm "Chốt đơn" để doanh thu đúng.`);
  if (rows.some((r) => r.nocov && r.label === 'few')) notes.push('Có chiến dịch Google không trả mã click (hay gặp ở PMax/YouTube/Demand Gen trên iPhone) → chưa biết khách nào đến từ đó, chưa kết luận lỗ. Thêm utm_campaign={campaignid} vào mẫu theo dõi cấp tài khoản.');
  if (cy.account.aov == null) notes.push('Chưa có giá trị đơn (sale chưa nhập giá trị khi chốt, và chưa đặt giá trị đơn trung bình ở 💼 Kinh doanh) → chưa quy được ra doanh thu.');
  else if (cy.aovSrc === 'biz') notes.push('Đơn chốt chưa có giá trị → đang dùng giá trị đơn trung bình đặt ở 💼 Kinh doanh.');
  if (cy.short) notes.push('Chu kỳ chốt có thể bị đánh giá thấp vì dữ liệu còn ngắn (chưa đủ 10 đơn của khách đến từ hơn 90 ngày trước).');
  if (rows.length) notes.push('Google chỉ giữ mã click 100 ngày → lead cũ hơn tính theo toàn tài khoản. Chiến dịch có từ 30 khách và 5 đơn đã chín mới dùng chu kỳ riêng.');
  notes.push('Chu kỳ tính từ lúc khách để lại thông tin đến lúc sale bấm "Chốt đơn" — sale cập nhật dồn thì chu kỳ dài hơn thật. ROAS ở đây tính theo khách đến trong kỳ (khác ROAS ở 📐 tính theo ngày chốt đơn).');
  return { ready: true, ...base, n: cy.matured, won: cy.account.won, pInf: cy.account.pInf, tailP: pOpen(cy.account, H), aov: cy.account.aov, aovSrc: cy.aovSrc,
    margin, be, unmatched, until, mature, rows, total, notes };
}

// Dùng chung cho run() và values() cùng khoảng ngày
export function data(ctx, R) {
  const s = sig(ctx);
  return cached(ctx, `${R.since}|${R.until}|${s}`, () => compute(ctx, R, s));
}

export function run(ctx, env) { return { ...data(ctx, env.R) }; }

// Chuỗi 8 tuần (light / days) bỏ qua: lead tuần gần nhất chưa kịp chín, chỉ tính cho kỳ đang xem và kỳ so sánh
export function values(ctx, R, { light = false, days = null } = {}) {
  if (light || days != null) return { mature_roas: null };
  const m = data(ctx, R);
  return { mature_roas: m.ready && m.total?.cost && m.total.roasMature != null ? m.total.roasMature : null };
}

export function snapshot(ctx) {
  if (!ctx.db.prepare('SELECT 1 FROM leads LIMIT 1').get()) return { stuck_leads: null };
  const s = sig(ctx);
  return { stuck_leads: stuckOf(ctx, s, cycleOf(ctx, s)).n };
}

// Bản tin thứ Hai (R = 28 ngày)
export function weekly(d) {
  if (!d) return null;
  const st = d.stuck || { n: 0 }, parts = [];
  if (d.ready && d.total && d.total.expWon >= 0.05) parts.push(`Lead 4 tuần qua dự kiến thêm ~${nf(d.total.expWon, 1)} đơn${d.total.expRev != null ? ` (≈ ${money(d.total.expRev)})` : ''} khi chín`);
  if (st.n) parts.push(`${nf(st.n)} lead "Đã liên hệ" treo quá ${nf(st.horizon)} ngày`);
  if (!parts.length) return null;
  let line = `⏳ ${parts.join('; ')}.`;
  const loss = (d.rows || []).filter((r) => r.label === 'loss');
  if (loss.length) line += ` Lỗ thật kể cả khi lead chín: ${loss.slice(0, 2).map((r) => `"${htm(r.name)}"`).join(', ')}${loss.length > 2 ? ` và ${loss.length - 2} chiến dịch khác` : ''}.`;
  return line;
}
