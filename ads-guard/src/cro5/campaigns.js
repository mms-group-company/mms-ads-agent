// 📡 Google báo – khách thật – đơn chốt theo TỪNG chiến dịch, gộp theo loại (Tìm kiếm / PMax / Hiển thị / YouTube / Demand Gen / Mua sắm).
// Giá thầu tự động chỉ học từ số Google đếm: chiến dịch Google báo nhiều mà khách thật ít = Google đang dồn tiền sai chỗ.
// Chỉ gắn "học sai" khi chiến dịch lệch HƠN HẲN phần còn lại của tài khoản (lệch đều cả tài khoản → mục Đo lường đã xử lý).
// Chống lệch click cuối: kết luận theo "khách có chạm" (khách từng bấm quảng cáo của chiến dịch trong 90 ngày trước khi liên hệ).
// Chỉ dùng số tổng hợp — không đọc tên, số điện thoại, email hay nội dung khách gõ.
export const KEY = 'campaigns';

export const METRICS = [
  { id: 'misled_spend', g: 'health', label: 'Chi phí ở chiến dịch Google học sai', fmt: 'pct', lower: true, src: 'match', def: { max: 0.2 },
    what: 'Phần trăm tiền quảng cáo ở chiến dịch mà Google báo chuyển đổi gấp ≥ 2 lần số khách thật có chạm chiến dịch (lệch hơn hẳn phần còn lại của tài khoản), hoặc ≥ 40% lead rác mà Google vẫn đếm',
    formula: 'Chi phí chiến dịch "Google học sai" ÷ Tổng chi phí Google Ads', good: 'Dưới 20%', improve: '🔬 Tối ưu chuyển đổi → Google báo vs khách thật theo chiến dịch' },
];
export const NEED = { match: 'Cần ghép được ≥ 60% khách quảng cáo Google vào chiến dịch (Google Ads Script bản mới có click_view, hoặc utm_campaign={campaignid}).' };
export const NO_SIGNAL = ['misled_spend'];

const TYPE = { SEARCH: 'Tìm kiếm', PERFORMANCE_MAX: 'PMax', DISPLAY: 'Hiển thị', VIDEO: 'YouTube', DEMAND_GEN: 'Demand Gen', SHOPPING: 'Mua sắm' };
const COV_MIN = 0.3; // dưới 30% click có mã → Google không trả mã click của chiến dịch này
const FAIR = 1.4; // Google đếm ≤ 1,4 lần khách thật là 'ổn' (khớp tín hiệu 'gap' ở cvr.js)
const VERDICTS = ['misled', 'acct', 'junk', 'under', 'ok', 'few', 'nocov', 'na'];
const nf = (v, d = 0) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: d }).format(v);
const pc = (v) => (v == null ? '–' : `${nf(v * 100, v < 0.1 ? 1 : 0)}%`);
const money = (v) => (v == null ? '–' : `${nf(Math.round(v))} ₫`);
const htm = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); // bản tin Telegram dùng HTML

// P(X ≤ k) với X ~ Poisson(λ) — cộng dồn e^−λ·λ^i/i! trong miền log để λ lớn không tràn số
export function poissonCdf(k, lam) {
  if (!(lam > 0)) return 1;
  if (k < 0) return 0;
  let lt = -lam, s = Math.exp(lt);
  for (let i = 1; i <= k; i++) { lt += Math.log(lam / i); s += Math.exp(lt); }
  return Math.min(1, s);
}

// Ghi nhớ theo (ctx, khoảng ngày, phút): run() và values() cùng khoảng không tính lại
const memo = new WeakMap();
function data(ctx, R) {
  const k = `${R.since}|${R.until}|${Math.floor(ctx.now() / 60000)}`;
  let m = memo.get(ctx);
  if (!m) memo.set(ctx, (m = new Map()));
  if (!m.has(k)) { if (m.size > 8) m.clear(); m.set(k, compute(ctx, R)); }
  return m.get(k);
}

const SUMS = ['cost', 'clicks', 'G', 'V', 'Vt', 'Vadj', 'J', 'W', 'Rev', 'n', 'up'];
// Các tỉ lệ (0/0 → null)
function derive(x, totalCost, div) {
  return Object.assign(x, { ratio: x.G >= 1 ? x.G / Math.max(x.Vadj, 1) : null, junkRate: div(x.J, x.V + x.J), cpaG: div(x.cost, x.G), cplReal: div(x.cost, x.V),
    cps: div(x.cost, x.W), upRate: div(x.up, x.n), share: div(x.cost, totalCost) });
}
function sumOf(rows, extra = {}) {
  const o = { ...extra };
  for (const k of SUMS) o[k] = rows.reduce((a, r) => a + (r[k] || 0), 0);
  return o;
}

function compute(ctx, R) {
  const { db, div, norm, DAY } = ctx, s0 = R.since, s1 = R.until + 1;
  const OK = ctx.LEAD_OK.replace(/\b(quality|status)\b/g, 'l.$1');
  const nm = (s) => norm(s).replace(/[^a-z0-9]+/g, ' ').trim();
  const hidden = db.prepare(`SELECT name FROM ads_conv_actions WHERE status = 'ENABLED' AND primary_goal = 1 AND conv > 0
      AND (type IN ('AD_CALL','GOOGLE_HOSTED','STORE_VISITS') OR type LIKE '%SMART_CAMPAIGN%' OR type LIKE '%LEAD_FORM%' OR category IN ('GET_DIRECTIONS','STORE_VISIT')) ORDER BY conv DESC LIMIT 5`)
    .all().map((x) => x.name || '(không tên)');
  // a. Chi phí & số Google báo theo chiến dịch
  const base = db.prepare('SELECT campaign_id id, MAX(campaign_name) name, MAX(channel) ch, SUM(cost) cost, COALESCE(SUM(clicks),0) clicks, COALESCE(SUM(conversions),0) g FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY campaign_id HAVING SUM(cost) > 0').all(R.from, R.to);
  const empty = { ready: false, matched: 0, adLeads: 0, unmatched: 0, matchRate: null, rows: [], byType: [], total: null, best: null, avgCpl: null, misledCost: 0, hidden };
  if (!base.length) return { ...empty, note: 'Chưa có chi phí Google Ads trong khoảng này — cần Google Ads Script hoặc kết nối Google Ads API (Kết nối → Google Ads).' };
  // trạng thái & tên ở NGÀY MỚI NHẤT (MAX(status) sai: 'PAUSED' > 'ENABLED' theo chữ cái)
  const last = new Map(db.prepare('SELECT a.campaign_id id, a.status, a.campaign_name name, a.date d FROM ads_daily a JOIN (SELECT campaign_id, MAX(date) d FROM ads_daily GROUP BY campaign_id) b ON b.campaign_id = a.campaign_id AND b.d = a.date').all().map((x) => [String(x.id), x]));
  // Script / API bỏ qua chiến dịch đã xoá → dòng cuối vẫn ghi 'ENABLED'. Đang chạy = ENABLED và có số liệu trong 7 ngày trước ngày mới nhất của cả tài khoản
  // (chịu được đồng bộ trễ và lịch chạy nghỉ cuối tuần — ngày không có lượt hiển thị Google không trả dòng nào)
  const maxD = [...last.values()].reduce((m, x) => (x.d > m ? x.d : m), ''), cut = maxD ? new Date(Date.parse(maxD + 'T00:00:00Z') - 7 * DAY).toISOString().slice(0, 10) : '';
  const rows = base.map((x) => {
    const id = String(x.id), l = last.get(id) || {};
    return { id, name: l.name || x.name || id, ch: x.ch || '', type: TYPE[x.ch] || 'Khác', status: l.status || '', running: l.status === 'ENABLED' && l.d >= cut,
      cost: x.cost, clicks: x.clicks, G: x.g, V: 0, Vt: 0, Vadj: 0, J: 0, W: 0, Rev: 0, n: 0, up: 0, mapped: 0 };
  });
  const byId = new Map(rows.map((r) => [r.id, r])), byName = new Map();
  for (const r of rows) { const k = nm(r.name); if (k && !byName.has(k)) byName.set(k, r.id); }
  // ghép về chiến dịch: mã click (gclid_map) → utm_campaign là mã chiến dịch → utm_campaign trùng tên chiến dịch
  const resolve = (mid, uc) => {
    if (mid != null && mid !== '') return String(mid);
    const u = String(uc ?? '').trim();
    if (!u) return null;
    if (/^\d{6,}$/.test(u)) return u;
    return byName.get(nm(u)) || null;
  };
  // b. Độ phủ mã click theo từng chiến dịch (PMax/YouTube/Demand Gen trên iPhone thường không có gclid)
  for (const x of db.prepare('SELECT campaign_id id, COUNT(*) n FROM gclid_map WHERE date BETWEEN ? AND ? GROUP BY 1').all(R.from, R.to)) { const r = byId.get(String(x.id)); if (r) r.mapped = x.n; }
  // lượt vào từ quảng cáo Google gắn được chiến dịch qua utm_campaign (mã hoặc tên chiến dịch) cũng là độ phủ — tài khoản chỉ dùng utm, không có click_view
  const viaUtm = new Map();
  for (const x of db.prepare(`SELECT utm_campaign uc, COUNT(*) n FROM sessions WHERE started_at >= ? AND started_at < ? AND COALESCE(utm_campaign, '') != ''
      AND (COALESCE(gclid, '') != '' OR COALESCE(gbraid, '') != '' OR COALESCE(wbraid, '') != '' OR LOWER(COALESCE(utm_source, '')) LIKE '%google%') GROUP BY 1`).all(s0, s1)) {
    const id = resolve(null, x.uc); if (id) viaUtm.set(id, (viaUtm.get(id) || 0) + x.n);
  }
  for (const r of rows) {
    r.utmN = viaUtm.get(r.id) || 0;
    r.cov = r.clicks ? Math.min(1, Math.max(r.mapped, r.utmN) / r.clicks) : null; r.covered = r.cov != null && r.cov >= COV_MIN;
  }
  const anyMap = rows.some((r) => r.mapped > 0); // không có mã click nào trong khoảng này → Script cũ / click_view lỗi

  // c. Lead từ quảng cáo GOOGLE (utm_medium cpc cũng có ở Facebook/TikTok/Cốc Cốc → bắt buộc nguồn google)
  const leads = db.prepare(`SELECT l.quality, l.status, COALESCE(l.value, 0) value, l.created_at t, COALESCE(s.visitor_id, l.visitor_id) vid, m.campaign_id mid,
        COALESCE(NULLIF(l.utm_campaign, ''), s.utm_campaign) uc, (${OK}) ok, (s.id IS NOT NULL AND (s.webdriver != 0 OR s.fraud_score >= ?)) bot
      FROM leads l LEFT JOIN sessions s ON s.id = l.session_id LEFT JOIN gclid_map m ON m.gclid = COALESCE(NULLIF(l.gclid, ''), s.gclid)
      WHERE l.created_at >= ? AND l.created_at < ? AND (COALESCE(l.gclid, '') != '' OR COALESCE(s.gclid, '') != '' OR COALESCE(s.gbraid, '') != '' OR COALESCE(s.wbraid, '') != ''
        OR (s.utm_medium IN ('cpc','ppc','paid') AND LOWER(COALESCE(l.utm_source, s.utm_source, '')) LIKE '%google%'))`).all(ctx.config.fraudThreshold, s0, s1);
  let matched = 0, U = 0;
  const valid = [];
  for (const l of leads) {
    l.ok = l.ok && !l.bot; // lead từ lượt vào của bot / click ảo không phải khách thật (nhưng Google vẫn có thể đếm → tính là rác)
    const id = resolve(l.mid, l.uc), r = id ? byId.get(id) : null;
    if (id) matched++; else if (l.ok) U++;
    if (r) {
      if (l.ok) r.V++; else if (l.bot || l.quality === 'spam' || l.quality === 'dup' || l.status === 'junk') r.J++;
      if (l.status === 'won') { r.W++; r.Rev += l.value || 0; }
    }
    if (l.ok) valid.push({ vid: l.vid, t: l.t, last: id });
  }
  const adLeads = leads.length;

  // d. Khách CÓ CHẠM: lượt vào trước đó (≤ 90 ngày) của cùng khách có click quảng cáo chiến dịch nào (bỏ bot / click ảo)
  const touchQ = db.prepare(`SELECT DISTINCT m.campaign_id mid, s.utm_campaign uc FROM sessions s LEFT JOIN gclid_map m ON m.gclid = s.gclid
      WHERE s.visitor_id = ? AND s.started_at BETWEEN ? AND ? AND s.webdriver = 0 AND s.fraud_score < ?
        AND (m.campaign_id IS NOT NULL OR (COALESCE(s.utm_campaign, '') != '' AND (COALESCE(s.gclid, '') != '' OR COALESCE(s.gbraid, '') != '' OR COALESCE(s.wbraid, '') != '' OR LOWER(COALESCE(s.utm_source, '')) LIKE '%google%')))`);
  let q = 0;
  for (const l of valid) {
    const set = new Set(l.last ? [l.last] : []);
    if (l.vid && q++ < 3000) for (const x of touchQ.all(l.vid, l.t - 90 * DAY, l.t + 60_000, ctx.config.fraudThreshold)) { const id = resolve(x.mid, x.uc); if (id) set.add(id); }
    for (const id of set) { const r = byId.get(id); if (r) r.Vt++; }
  }
  // e. Lead chưa ghép được đến từ click CHƯA có mã (iPhone gbraid…) → chia cho các chiến dịch có độ phủ theo số click chưa có mã
  //    (chia theo tổng click thì PMax phủ một phần nhận quá ít, Search phủ đủ nhận quá nhiều); không ai thiếu mã thì chia theo click
  const cov = rows.filter((r) => r.covered), covClicks = cov.reduce((a, r) => a + r.clicks, 0);
  const unm = (r) => Math.max(0, r.clicks - Math.max(r.mapped, r.utmN)), covW = cov.reduce((a, r) => a + unm(r), 0);
  for (const r of rows) r.Vadj = r.Vt + (!r.covered ? 0 : covW ? (U * unm(r)) / covW : covClicks ? (U * r.clicks) / covClicks : 0);
  // f. Đã gửi về Google (bỏ chuyển đổi chưa quá 1 ngày — chưa tới lượt gửi; bỏ uploaded_to_ads = 2 — lead trùng SĐT, cố ý không gửi)
  for (const x of db.prepare(`SELECT m.campaign_id id, COUNT(*) n, COALESCE(SUM(c.uploaded_to_ads = 1), 0) up FROM conversions c JOIN gclid_map m ON m.gclid = c.gclid
      WHERE c.created_at >= ? AND c.created_at < ? AND c.created_at < ? AND COALESCE(c.suspicious, 0) = 0 AND COALESCE(c.uploaded_to_ads, 0) != 2 GROUP BY 1`).all(s0, s1, ctx.now() - DAY)) {
    const r = byId.get(String(x.id)); if (r) { r.n = x.n; r.up = x.up; }
  }
  // g. Tỉ lệ từng dòng
  const totalCost = rows.reduce((a, r) => a + r.cost, 0);
  for (const r of rows) derive(r, totalCost, div);

  // h. Kết luận
  const ready = adLeads >= 10 && matched / adLeads >= 0.6;
  const note = ready ? '' : adLeads < 10
    ? `Mới có ${adLeads} khách đến từ quảng cáo Google trong khoảng này (cần ít nhất 10) — chọn khoảng ngày dài hơn hoặc chờ thêm khách.`
    : `Mới ghép được ${pc(matched / adLeads)} khách quảng cáo Google vào chiến dịch (${matched}/${adLeads}, cần ≥ 60%) — dán Google Ads Script bản mới (có click_view) hoặc thêm utm_campaign={campaignid} vào mẫu theo dõi cấp tài khoản.`;
  const sumG = cov.reduce((a, r) => a + r.G, 0), sumVa = cov.reduce((a, r) => a + r.Vadj, 0);
  for (const r of rows) {
    // Poisson một phía: nếu Google đếm "ổn" (≤ 1,4 lần) thì khách thật hiếm khi thấp tới mức này (< 5%)
    r.sure = r.G > 0 ? poissonCdf(Math.floor(r.Vadj), r.G / FAIR) < 0.05 : false;
    // tỉ lệ của PHẦN CÒN LẠI (chiến dịch có mã click, trừ chính nó) — không để chiến dịch lớn tự kéo trung bình
    const others = cov.length - (r.covered ? 1 : 0);
    r.rest = others > 0 ? (sumG - (r.covered ? r.G : 0)) / Math.max(sumVa - (r.covered ? r.Vadj : 0), 1) : null;
    r.lift = r.ratio != null && r.rest ? r.ratio / r.rest : null;
    r.lean = r.G >= 5 && r.ratio >= 2 && r.sure; // Google báo gấp ≥ 2 lần và chắc chắn không phải ngẫu nhiên
    const vj = r.V + r.J, junky = vj >= 8 && r.junkRate >= 0.4;
    r.verdict = !ready ? 'na'
      : r.clicks >= 30 && !r.covered ? 'nocov'
      : r.share < 0.05 && vj < 5 ? 'few'
      : (r.lean && (r.rest == null || r.ratio >= 1.5 * r.rest)) || (junky && r.G >= 1.3 * Math.max(r.V, 1)) ? 'misled'
      : r.lean ? 'acct'
      : junky ? 'junk'
      : r.V >= 5 && r.G <= 0.5 * r.V ? 'under' : 'ok';
  }
  // i. Gộp theo loại chiến dịch
  const types = new Map();
  for (const r of rows) { if (!types.has(r.type)) types.set(r.type, []); types.get(r.type).push(r); }
  const byType = [...types.entries()].map(([type, xs]) => derive(sumOf(xs, { type, campaigns: xs.length, verdicts: Object.fromEntries(VERDICTS.map((v) => [v, xs.filter((x) => x.verdict === v).length]).filter((p) => p[1])) }), totalCost, div))
    .sort((a, b) => b.cost - a.cost);
  const total = derive(sumOf(rows, { campaigns: rows.length }), totalCost, div);
  // j. Chi phí / khách thật bình quân (chỉ các chiến dịch có khách)
  const withV = rows.filter((r) => r.V >= 1), sumV = withV.reduce((a, r) => a + r.V, 0);
  const avgCpl = sumV ? withV.reduce((a, r) => a + r.cost, 0) / sumV : null;
  // k. Chiến dịch Search nhận thêm tiền: rẻ nhất theo khách thật, KHÔNG phải thương hiệu (nhu cầu có hạn) và chưa bão hòa (IS < 90%)
  const terms = (ctx.brand() || []).map(nm).filter((b) => b.length >= 2);
  const isBrand = (r) => {
    const n = ` ${nm(r.name)} `;
    if (/ (brand|thuong hieu) /.test(n) || terms.some((b) => n.includes(` ${b} `) || (b.length >= 4 && n.replace(/ /g, '').includes(b.replace(/ /g, ''))))) return true;
    if (!terms.length) return false;
    const st = db.prepare('SELECT term, SUM(cost) cost FROM search_terms_daily WHERE campaign_id = ? AND date BETWEEN ? AND ? GROUP BY term').all(r.id, R.from, R.to);
    const tc = st.reduce((a, x) => a + (x.cost || 0), 0), bc = st.filter((x) => ctx.intentOf(x.term, terms) === 'brand').reduce((a, x) => a + (x.cost || 0), 0);
    return tc > 0 && bc / tc >= 0.5;
  };
  // tỉ lệ hiển thị (IS) bình quân theo lượt hiển thị; null = chưa có số liệu IS → không biết đã bão hòa chưa
  const isOf = (r) => {
    const x = db.prepare('SELECT SUM(search_is * impressions) si, SUM(impressions) w FROM ads_is_daily WHERE campaign_id = ? AND date BETWEEN ? AND ? AND search_is IS NOT NULL AND impressions > 0').get(r.id, R.from, R.to);
    return x && x.w > 0 ? x.si / x.w : null;
  };
  // chỉ chiến dịch ĐANG CHẠY (không nhận tiền vào chiến dịch đã tạm dừng / đã xoá)
  const bestRow = ready ? rows.filter((r) => r.running && r.type === 'Tìm kiếm' && (r.verdict === 'ok' || r.verdict === 'under') && r.V >= 5).sort((a, b) => a.cplReal - b.cplReal).find((r) => !isBrand(r) && !(isOf(r) >= 0.9)) : null;
  // brandChecked / isChecked: đã thật sự kiểm tra thương hiệu (có tên thương hiệu) / độ bão hòa (có số IS) hay chưa
  const best = bestRow ? { id: bestRow.id, name: bestRow.name, cplReal: bestRow.cplReal, brandChecked: terms.length > 0, isChecked: isOf(bestRow) != null } : null;
  // chưa biết có phải chiến dịch thương hiệu (chi phí/khách rẻ bất thường, nhu cầu có hạn) → ước lượng theo mức không rẻ hơn bình quân
  const bestCpl = best && (best.brandChecked ? best.cplReal : Math.max(best.cplReal, avgCpl));

  // Hướng dẫn từng dòng + ước lượng khách thêm (đơn vị: khách trong kỳ R)
  for (const r of rows) {
    r.sent = r.n >= 5 && r.upRate >= 0.6;
    r.fix = fixOf(r, best, anyMap);
    r.extra = 0; r.extraMonth = 0;
    if (r.verdict !== 'misled') continue;
    const tail = r.lean && r.lift ? `lệch gấp ${nf(r.lift, 1)} lần phần còn lại của tài khoản` : r.lean ? `Google báo gấp ${nf(r.ratio, 1)} lần khách thật` : 'Google vẫn đếm cả lead rác là chuyển đổi';
    r.title = `Đổi mục tiêu chuyển đổi của "${r.name}" sang khách thật`;
    r.detail = `Google báo ${nf(r.G, 1)} chuyển đổi (CPA ${money(r.cpaG)}), thực tế ${r.Vt} khách hợp lệ có chạm chiến dịch (${r.V} khách click cuối${r.cplReal != null ? `, ${money(r.cplReal)}/khách` : ''})${r.junkRate != null ? `, ${pc(r.junkRate)} rác` : ''} — ${tail}.`;
    // Dời 30% ngân sách sang chiến dịch tốt nhất: khách mới theo chi phí/khách của nó (+15% vì càng chi càng đắt), trừ khách mất ở chiến dịch này
    if (r.running && best && best.id !== r.id && (r.cplReal == null || r.cplReal >= 1.5 * avgCpl)) {
      r.extra = (0.3 * r.cost) / (1.15 * bestCpl) - 0.3 * r.Vadj;
      r.extraMonth = Math.round(((r.extra * 30) / Math.max(1, R.days)) * 10) / 10;
    }
  }
  rows.sort((a, b) => b.cost - a.cost);
  const misledCost = rows.filter((r) => r.verdict === 'misled').reduce((a, r) => a + r.cost, 0);
  return { ready, matched, adLeads, unmatched: U, matchRate: div(matched, adLeads), rows, byType, total, best, avgCpl, misledCost, hidden, note };
}

// Câu hướng dẫn theo kết luận và theo việc gửi chuyển đổi về Google đã chạy chưa
function fixOf(r, best, anyMap = true) {
  const goal = `Google Ads → Công cụ → Chuyển đổi → Mục tiêu tùy chỉnh → tạo mục tiêu chỉ gồm hành động "Ads Guard …" (lead hợp lệ / đơn chốt) → Chiến dịch "${r.name}" → Cài đặt → Mục tiêu → "Dùng mục tiêu riêng cho chiến dịch" → chọn mục tiêu vừa tạo`;
  const move = best && best.id !== r.id ? `; chuyển 30% ngân sách sang "${best.name}"${best.brandChecked ? '' : ' (nếu đó không phải chiến dịch tên thương hiệu)'}, 2 tuần sau xem lại bảng này` : '; 2 tuần sau xem lại bảng này';
  switch (r.verdict) {
    case 'misled':
      if (!r.running) return r.status === 'ENABLED'
        ? 'Chiến dịch đã ngừng chạy (mấy ngày gần đây không có số liệu, có thể đã bị xoá) — nếu chạy lại, hãy đổi mục tiêu chuyển đổi sang khách thật trước.'
        : 'Chiến dịch đang tạm dừng — nếu bật lại, hãy đổi mục tiêu chuyển đổi sang khách thật trước.';
      return r.sent ? goal + move
        : `Bước 1: bật gửi chuyển đổi về Google (Kết nối → Google Ads) và chờ ≥ 2 tuần để Google nhận đủ số. Bước 2: ${goal}${move} — đừng đổi trước bước 1, chiến dịch sẽ về 0 chuyển đổi và giá thầu tự động bị sập.`;
    case 'acct': return 'Lệch giống cả tài khoản (Google đếm trùng / đếm cả hành động phụ) — sửa cài đặt chuyển đổi ở 🔎 Cơ hội → Đo lường, không cần sửa riêng chiến dịch này.';
    case 'junk': return 'Nhiều lead rác nhưng Google không đếm số rác này nên không học sai — vấn đề nằm ở nguồn traffic: loại vị trí đặt quảng cáo kém, xem chất lượng lead theo từ khóa (🔎 Cơ hội → Chất lượng lead).';
    case 'under': return r.sent ? 'Google đã nhận chuyển đổi; chênh lệch thường do Google chia công cho chiến dịch khác — không cần sửa.' : 'Bật gửi chuyển đổi offline (Kết nối → Google Ads) để Google thấy đủ khách thật của chiến dịch này.';
    case 'nocov': return anyMap
      ? 'Google không trả mã click của chiến dịch này (hay gặp ở PMax/YouTube/Demand Gen trên iPhone) — thêm utm_campaign={campaignid} vào mẫu theo dõi cấp tài khoản.'
      // cả tài khoản không có mã click nào → Script bản cũ hoặc bước lấy mã click (click_view) đang lỗi, không phải do chiến dịch
      : `Ads Guard chưa nhận được mã click nào từ Google Ads — nếu nối bằng Google Ads Script: dán Script bản mới (có click_view) ở Kết nối → Google Ads, rồi xem Script có chạy lỗi không (Google Ads → Công cụ → Hành động hàng loạt → Tập lệnh); nếu nối bằng Google Ads API: kiểm tra mục Google Ads ở Cài đặt còn báo kết nối tốt.${r.utmN ? '' : ' Cách khác: thêm utm_campaign={campaignid} vào mẫu theo dõi cấp tài khoản.'}`;
    default: return '';
  }
}

export function run(ctx, env) {
  const d = data(ctx, env.R);
  const opportunities = d.rows.filter((r) => r.extra > 0).sort((a, b) => b.extra - a.extra).slice(0, 2)
    .map((r) => ({ kind: 'campaign', sure: !!r.sure, title: r.title, detail: r.detail, extra: r.extra, how: r.fix, link: '/convert#phan-tich' }));
  return { ...d, opportunities };
}

export function values(ctx, R, { light = false } = {}) {
  if (light) return { misled_spend: null }; // chuỗi 8 tuần: bỏ (ghép khách theo từng lượt vào khá nặng)
  const d = data(ctx, R);
  return { misled_spend: d.ready && d.total?.cost ? d.misledCost / d.total.cost : null };
}

export function weekly(d) {
  if (!d?.ready) return null;
  const xs = (d.rows || []).filter((r) => r.verdict === 'misled' && r.running); // chiến dịch đã dừng / đã xoá thì không nhắc
  if (!xs.length) return null;
  const one = (r) => `"${htm(r.name)}" (${r.ratio >= 2 ? `Google báo gấp ${nf(r.ratio, 1)} lần khách thật có chạm` : `${pc(r.junkRate)} lead rác mà Google vẫn đếm`})`;
  return `📡 Chiến dịch Google học sai: ${xs.slice(0, 3).map(one).join('; ')}${xs.length > 3 ? ` và ${xs.length - 3} chiến dịch khác` : ''}.`;
}

// Độ phủ mã click / utm theo chiến dịch (dùng chung với ⏳ lead chín để hai thẻ kết luận giống nhau)
export function coverage(ctx, R) {
  return new Map((data(ctx, R).rows || []).map((r) => [r.id, { cov: r.cov, covered: r.covered }]));
}

// 🔎 Cơ hội → Đo lường: chiến dịch đang chạy mà Google học sai (có nút Giao việc)
export function insights(d, R) {
  if (!d?.ready) return [];
  return (d.rows || []).filter((r) => r.verdict === 'misled' && r.running).map((r) => ({
    key: `camp|${r.id}`, kind: 'campaign', tab: 'measure', priority: r.share >= 0.1 ? 8e11 : 3e5,
    title: r.title, detail: `${r.detail} Cách sửa: ${r.fix}`,
    impact: r.extraMonth > 0.5 ? `Có thể thêm ≈ ${nf(r.extraMonth, 1)} khách/tháng` : `Giá thầu tự động đang học sai — ${pc(r.share)} chi phí Google Ads`,
    actions: ['task', 'dismiss'],
  }));
}
