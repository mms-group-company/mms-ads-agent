// 🔤 Kiểu khớp từ khóa theo khách thật: Chính xác / Cụm từ / Rộng — so trong cùng chiến dịch, bỏ từ khóa thương hiệu.
// Ghép từng click quảng cáo (gclid_map, lấy từ click_view của Google Ads) với lượt vào web (sessions) và khách (leads) qua GCLID.
// - Chi phí theo kiểu khớp chỉ ƯỚC TÍNH theo số click: chia chi phí từng (ngày, chiến dịch) theo click, coi giá click như nhau trong chiến dịch;
//   chỉ tính những ngày có click_view nên thiếu click thì chi phí/khách không bị đội lên.
// - Khách tính theo lần bấm quảng cáo cuối (cookie gclid 90 ngày). Lead 'dup' (khách thật gửi lại) không tính là rác.
// - So rộng với cụm từ + chính xác TRONG CÙNG chiến dịch (phân tầng), bỏ từ khóa thương hiệu → tránh so nhầm từ khóa khác nhau.
// Chỉ dùng số tổng hợp — không đọc tên, số điện thoại, email hay nội dung khách gõ.
import { normKw } from '../inventory.js';

export const KEY = 'matchTypes';
export const METRICS = [
  { id: 'broad_cpl', g: 'convert', label: 'Chi phí/khách: đối sánh rộng so với cụm từ + chính xác', fmt: 'x', lower: true, src: 'clicks', def: { max: 1.3 },
    what: 'Một khách từ từ khóa đối sánh rộng đắt gấp mấy lần khách từ từ khóa cụm từ/chính xác trong cùng chiến dịch',
    formula: 'Số khách lẽ ra có (nếu click rộng ra khách như cụm từ/chính xác cùng chiến dịch) ÷ số khách thật từ click rộng; giá click coi như nhau trong chiến dịch; bỏ từ khóa thương hiệu; khách ghép qua GCLID',
    good: '≤ 1,3 lần', improve: '🔬 → Kiểu khớp từ khóa' },
];
export const NEED = { clicks: 'Cần Google Ads Script bản mới (gửi click_view) và khách tiềm năng có GCLID.' };
export const NO_SIGNAL = ['broad_cpl']; // nhiễu theo tuần

const NAMES = { EXACT: 'Chính xác', PHRASE: 'Cụm từ', BROAD: 'Rộng', NONE: 'Không có từ khóa (PMax, DSA, AI Max, Hiển thị…)' };
const ORDER = ['EXACT', 'PHRASE', 'BROAD', 'NONE'];
const F = ['clicks', 'visits', 'bounce', 'leads', 'junk', 'won', 'cost'];
// Kiểu khớp lạ ('UNKNOWN', 'UNSPECIFIED', '', NULL) → NONE
const MT = "CASE WHEN m.match_type IN ('EXACT','PHRASE','BROAD') THEN m.match_type ELSE 'NONE' END";
const S_OK = 's.webdriver = 0 AND s.fraud_score < :th';
const BOUNCE = 'COALESCE(s.duration_ms,0) < 10000 AND COALESCE(s.pageviews,1) <= 1 AND COALESCE(s.max_scroll,0) < 50';
const HOW = 'Với các từ khóa rộng tốn tiền (danh sách dưới bảng): bấm "Thêm bản cụm từ", rồi TẠM DỪNG bản rộng trong Google Ads (thêm bản cụm từ mà không dừng bản rộng thì không thu hẹp được). Thêm phủ định ở 🎯 Tối ưu → Từ khóa lãng phí. Nếu dùng giá thầu tự động, đặt mục tiêu = lead hợp lệ trước khi mở rộng đối sánh rộng.';
const EXPAND = 'Đối sánh rộng đang ra khách không kém cụm từ/chính xác cùng chiến dịch, rác không cao hơn → có thể mở rộng';
const SPLIT = 'Rộng và cụm từ/chính xác nằm ở chiến dịch khác nhau → đang so từ khóa khác nhau, chỉ để tham khảo';

const Z = () => ({ clicks: 0, visits: 0, bounce: 0, leads: 0, junk: 0, won: 0, cost: 0 });
const addTo = (a, x) => { for (const f of F) a[f] += x[f] || 0; return a; };

// Kết quả dùng lại trong 1 phút cho cùng khoảng ngày (run() và values() gọi chung) — tách theo từng ctx (mỗi khách hàng một db)
const memo = new WeakMap();
function compute(ctx, R) {
  let m = memo.get(ctx); if (!m) memo.set(ctx, (m = new Map()));
  const k = `${R.since}|${R.until}|${Math.floor(ctx.now() / 60000)}`;
  if (!m.has(k)) { if (m.size > 8) m.clear(); m.set(k, build(ctx, R)); }
  return m.get(k);
}

function build(ctx, R) {
  const { db, config, div, pc, nf, money, LEAD_OK } = ctx;
  const LOK = `(l.${LEAD_OK} OR l.status = 'won')`;
  // 1 dòng / (ngày, chiến dịch, nhóm, từ khóa, kiểu khớp). "Thoát ngay" = MỌI lượt vào (thật) của click đó đều thoát ngay.
  // Gom lượt vào / khách theo GCLID một lần (sv, lv) rồi ghép — nhanh hơn ~2 lần so với 7 truy vấn con cho mỗi click.
  const IN_R = 'IN (SELECT gclid FROM gclid_map WHERE date BETWEEN :from AND :to)';
  const raw = db.prepare(`WITH sv AS (SELECT s.gclid g, MIN(CASE WHEN ${BOUNCE} THEN 1 ELSE 0 END) b FROM sessions s WHERE s.gclid ${IN_R} AND ${S_OK} GROUP BY s.gclid),
      lv AS (SELECT l.gclid g, MAX(CASE WHEN ${LOK} THEN 1 ELSE 0 END) ok, MAX(CASE WHEN l.quality = 'spam' OR l.status = 'junk' THEN 1 ELSE 0 END) jk,
          MAX(CASE WHEN l.status = 'won' THEN 1 ELSE 0 END) w FROM leads l WHERE l.gclid ${IN_R} GROUP BY l.gclid)
    SELECT m.date d, m.campaign_id cid, MAX(m.campaign_name) cn, m.ad_group_name ag, m.keyword kw, ${MT} mt, COUNT(*) clicks,
      COUNT(sv.g) visits, COALESCE(SUM(sv.b),0) bounce, COALESCE(SUM(lv.ok),0) leads, COALESCE(SUM(lv.jk AND NOT lv.ok),0) junk, COALESCE(SUM(lv.w),0) won
    FROM gclid_map m LEFT JOIN sv ON sv.g = m.gclid LEFT JOIN lv ON lv.g = m.gclid WHERE m.date BETWEEN :from AND :to GROUP BY 1, 2, 4, 5, 6`).all({ from: R.from, to: R.to, th: config.fraudThreshold });

  // Chi phí ước tính: chi phí (ngày, chiến dịch) chia theo số click có trong gclid_map của ngày đó
  const costDay = new Map(db.prepare('SELECT date d, campaign_id cid, COALESCE(SUM(cost),0) c FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY 1, 2').all(R.from, R.to).map((x) => [`${x.d}|${x.cid}`, x.c]));
  const clkDay = new Map();
  for (const x of raw) { const k = `${x.d}|${x.cid}`; clkDay.set(k, (clkDay.get(k) || 0) + x.clicks); }
  for (const x of raw) { const k = `${x.d}|${x.cid}`; x.cost = ((costDay.get(k) || 0) * x.clicks) / clkDay.get(k); }

  // Độ phủ: click có kiểu khớp của chiến dịch Search ÷ click Search Google Ads báo
  const ads = db.prepare("SELECT campaign_id cid, COALESCE(SUM(clicks),0) k FROM ads_daily WHERE channel = 'SEARCH' AND date BETWEEN ? AND ? GROUP BY 1").all(R.from, R.to);
  const search = new Set(ads.map((x) => String(x.cid))), adsClicks = ads.reduce((a, x) => a + x.k, 0);
  const mapClicks = raw.filter((x) => search.has(String(x.cid))).reduce((a, x) => a + x.clicks, 0);
  const coverage = adsClicks ? Math.min(1, mapClicks / adsClicks) : null;

  const stat = (a) => ({ clicks: a.clicks, visits: a.visits, leads: a.leads, junk: a.junk, won: a.won, cost: Math.round(a.cost),
    bounceRate: div(a.bounce, a.visits), leadRate: div(a.leads, a.clicks), junkRate: div(a.junk, a.leads + a.junk), close: div(a.won, a.leads), cpl: a.leads ? a.cost / a.leads : null });
  const tot = Object.fromEntries(ORDER.map((k) => [k, Z()]));
  for (const x of raw) addTo(tot[x.mt], x);
  const rows = ORDER.filter((k) => tot[k].clicks).map((k) => ({ key: k, name: NAMES[k], ...stat(tot[k]) }));
  const kwClicks = tot.EXACT.clicks + tot.PHRASE.clicks + tot.BROAD.clicks;
  const ready = coverage != null && coverage >= 0.5 && kwClicks >= 100;

  // So sánh: bỏ thương hiệu, PE = cụm từ + chính xác, phân tầng theo chiến dịch
  const brand = ctx.brand() || [];
  const brandC = new Map(); // cùng từ khóa lặp lại theo từng ngày → nhớ kết quả
  const isBrand = (kw) => { if (!kw || !brand.length) return false; let v = brandC.get(kw); if (v === undefined) brandC.set(kw, (v = ctx.intentOf(kw, brand) === 'brand')); return v; };
  const camp = new Map();
  for (const x of raw) {
    if (x.mt === 'NONE' || isBrand(x.kw)) continue;
    const c = camp.get(x.cid) || { cid: x.cid, name: x.cn || String(x.cid), broad: Z(), pe: Z() };
    if (x.cn) c.name = x.cn;
    addTo(x.mt === 'BROAD' ? c.broad : c.pe, x); camp.set(x.cid, c);
  }
  const pairs = [...camp.values()].filter((c) => c.broad.clicks >= 10 && c.pe.clicks >= 10);
  let O = 0, E = 0; const bP = Z(), pP = Z();
  for (const c of pairs) { c.E = (c.broad.clicks * c.pe.leads) / c.pe.clicks; O += c.broad.leads; E += c.E; addTo(bP, c.broad); addTo(pP, c.pe); }
  E = Math.round(E * 1e6) / 1e6;
  // Kiểm định 2 mẫu phân tầng theo chiến dịch (Cochran–Mantel–Haenszel): tỉ lệ ra khách của cụm từ/chính xác cũng chỉ là ƯỚC TÍNH
  // từ ít click → không coi là con số chắc chắn (công thức (O−E)/√E cũ báo "chắc chắn" quá dễ)
  let zs = 0, zv = 0;
  for (const c of pairs) {
    const n1 = c.broad.clicks, n2 = c.pe.clicks, N = n1 + n2, X = c.broad.leads + c.pe.leads;
    zs += c.broad.leads - (n1 * X) / N; zv += (n1 * n2 * X * (N - X)) / (N * N * (N - 1));
  }
  const ratio = E ? O / E : null, z = E >= 5 && zv > 0 ? zs / Math.sqrt(zv) : null;
  // một hướng: rộng kém hơn thật — và cùng chiều với tỉ lệ thực/kỳ vọng (z gộp theo chiến dịch có thể ngược chiều tỉ lệ chung khi cỡ mẫu lệch)
  const sure = z != null && z <= -1.96 && ratio != null && ratio < 1;
  const B = stat(bP), P = stat(pP), paired = pairs.length > 0;
  // Thu hẹp: rộng đủ lớn, đủ khách để so, và ra khách kém hẳn hoặc nhiều rác hẳn
  const narrowOf = (b, p, e, r) => b.clicks >= 30 && b.cost >= 0.2 * (b.cost + p.cost) && p.leads >= 3 && e >= 3
    && (r <= 0.67 || (b.junk >= 3 && b.junkRate >= 0.3 && b.junkRate >= 1.5 * (p.junkRate ?? 0)));
  let verdict = null;
  if (ready && paired) {
    if (narrowOf(B, P, E, ratio)) verdict = 'narrow';
    else if (B.leads >= 5 && ratio != null && ratio >= 1 && B.junkRate <= (P.junkRate ?? 0) * 1.1 + 0.02) verdict = 'expand';
  }
  const camps = pairs.map((c) => {
    const b = stat(c.broad), p = stat(c.pe), r = c.E ? c.broad.leads / c.E : null;
    return { cid: c.cid, name: c.name, broad: b, pe: p, E: Math.round(c.E * 10) / 10, ratio: r, narrow: ready && narrowOf(b, p, c.E, r) };
  }).sort((a, b) => b.broad.cost - a.broad.cost).slice(0, 20);

  // Từ khóa rộng nên xem lại: không ra khách dù lẽ ra phải có ≥ 2 khách, hoặc quá nửa là rác
  let broadKw = [];
  if (ready) {
    const peAll = Z(); for (const c of camp.values()) addTo(peAll, c.pe);
    const rAll = div(peAll.leads, peAll.clicks), kws = new Map();
    for (const x of raw) {
      if (x.mt !== 'BROAD' || isBrand(x.kw)) continue;
      const kw = normKw(x.kw); if (!kw) continue;
      const k = `${x.cid}\u0001${x.ag || ''}\u0001${kw}`, o = kws.get(k) || { cid: x.cid, campaign: x.cn || String(x.cid), adGroup: x.ag || '', kw, ...Z() };
      addTo(o, x); kws.set(k, o);
    }
    const agQ = db.prepare('SELECT ad_group_id FROM ads_ad_groups WHERE campaign_id = ? AND ad_group_name = ?');
    const phQ = db.prepare("SELECT 1 FROM ads_keywords WHERE ad_group_id = ? AND text = ? AND match_type = 'PHRASE'");
    broadKw = [...kws.values()].map((o) => {
      const c = camp.get(o.cid), rPE = c && c.pe.clicks >= 10 ? div(c.pe.leads, c.pe.clicks) : rAll;
      return { ...o, exp: rPE != null ? o.clicks * rPE : null };
    }).filter((o) => o.clicks >= 15 && ((o.leads === 0 && o.exp != null && o.exp >= 2) || (o.junk >= 2 && o.junk / (o.leads + o.junk) >= 0.5)))
      .sort((a, b) => b.cost - a.cost).slice(0, 10).map((o) => {
        const ag = o.adGroup ? agQ.get(String(o.cid), o.adGroup)?.ad_group_id ?? null : null;
        return { campaign: o.campaign, adGroup: o.adGroup, kw: o.kw, clicks: o.clicks, leads: o.leads, junk: o.junk, cost: Math.round(o.cost),
          exp: o.exp == null ? null : Math.round(o.exp * 10) / 10, why: o.leads === 0 && o.exp >= 2 ? 'nolead' : 'junk',
          ad_group_id: ag == null ? null : String(ag), hasPhrase: ag != null && !!phQ.get(String(ag), o.kw) };
      });
  }

  // Lời khuyên & ghi chú
  let advice = '';
  if (!ready) advice = !adsClicks ? 'Chưa có số click chiến dịch Search từ Google Ads trong khoảng này (cần Google Ads Script hoặc API) để kiểm tra độ phủ.'
    : coverage < 0.5 ? 'Google Ads Script chưa gửi đủ click (click_view) — dán Script bản mới, chờ 7 ngày'
      : `Mới có ${nf(kwClicks)} click từ khóa có kiểu khớp trong khoảng này (cần ≥ 100) — chọn khoảng ngày dài hơn.`;
  else if (!paired) advice = SPLIT;
  else if (verdict === 'narrow') advice = `Đối sánh rộng ra khách kém hơn cụm từ/chính xác cùng chiến dịch${sure ? ' (chắc chắn ≥ 95%)' : ' (chưa chắc chắn, theo dõi thêm)'} → nên thu hẹp: thêm bản cụm từ cho từ khóa rộng tốn tiền rồi tạm dừng bản rộng trong Google Ads.`;
  else if (verdict === 'expand') advice = EXPAND;
  else if (B.clicks < 30 || P.leads < 3 || E < 3) advice = 'Chưa đủ click/khách ở từ khóa rộng hoặc cụm từ/chính xác cùng chiến dịch để kết luận — chọn khoảng ngày dài hơn.';
  else if (B.cost < 0.2 * (B.cost + P.cost)) advice = 'Từ khóa rộng chỉ chiếm phần nhỏ chi phí trong các chiến dịch có cả hai kiểu khớp — chưa cần đổi.';
  else advice = 'Chưa thấy khác biệt rõ giữa đối sánh rộng và cụm từ/chính xác cùng chiến dịch — chưa cần đổi, tiếp tục theo dõi.';
  const notes = [];
  if (tot.NONE.clicks) notes.push('PMax/DSA/Hiển thị không có từ khóa nên tách riêng, không đưa vào so sánh');
  notes.push(brand.length ? 'Đã bỏ từ khóa thương hiệu khi so sánh' : 'Chưa nhập tên thương hiệu (tab 🎯 Mục tiêu) nên chưa bỏ được từ khóa thương hiệu khi so sánh');
  notes.push('Chi phí ước tính theo số click, coi giá click như nhau trong cùng chiến dịch (Google không cho biết chi phí từng kiểu khớp ở dữ liệu hiện có)');
  notes.push('Khách tính theo lần bấm quảng cáo cuối trước khi liên hệ');
  notes.push('Chốt tính đến nay — khách bấm gần cuối kỳ có thể chưa kịp chốt');
  if (ready && !paired) notes.push(SPLIT);
  if (coverage != null && coverage < 0.95) notes.push(`Script mới gửi về ${pc(coverage)} số click Search của khoảng này (Google Ads chỉ giữ click 100 ngày gần nhất) — chi phí chỉ tính trên những ngày có dữ liệu`);

  // Cơ hội: chỉ khi nên thu hẹp. extra theo kỳ R: dời nửa tiền rộng sang cụm từ/chính xác (chi phí/khách đắt hơn 15% khi tăng)
  const opportunities = [];
  if (verdict === 'narrow') {
    const extra = B.cost > 0 && P.leads >= 3 && P.cpl > 0 ? Math.max(0, B.cost * 0.5 * (1 / (P.cpl * 1.15) - B.leads / B.cost)) : 0;
    opportunities.push({ kind: 'matchtype', sure, title: 'Thu hẹp từ khóa đối sánh rộng',
      detail: `Rộng: ${nf(B.clicks)} click, ra khách ${pc(B.leadRate)}, rác ${pc(B.junkRate ?? 0)}, ${B.cpl != null ? `${money(B.cpl)}/khách` : 'chưa ra khách nào'}; Cụm từ + chính xác cùng chiến dịch: ${pc(P.leadRate)}, ${money(P.cpl)}/khách (${brand.length ? 'đã bỏ từ khóa thương hiệu' : 'chưa bỏ từ khóa thương hiệu vì chưa nhập tên thương hiệu'})${sure ? ' — rộng kém hơn thật (chắc chắn ≥ 95%)' : ' — chưa chắc chắn, theo dõi thêm'}.`,
      extra: Number.isFinite(extra) ? extra : 0, how: HOW, link: '/convert#phan-tich' });
  }
  return { ready, coverage, paired, kwClicks, brandSet: brand.length > 0, rows, cmp: { broad: B, pe: P, O, E, ratio }, sure, z, verdict, camps, broadKw, advice, notes, opportunities };
}

export function run(ctx, env) { const d = compute(ctx, env.R); return { ...d, opportunities: [...d.opportunities] }; }

// Chuỗi 8 tuần (light) bỏ qua: mỗi tuần quá ít khách để so, và chỉ số này không báo bất thường theo tuần
export function values(ctx, R, { light = false } = {}) {
  if (light) return { broad_cpl: null };
  const d = compute(ctx, R), { O, E } = d.cmp;
  return { broad_cpl: d.coverage != null && d.coverage >= 0.5 && O >= 3 && E >= 3 ? E / O : null };
}

export function weekly(data) {
  if (!data?.ready || !data.verdict) return null;
  if (data.verdict === 'expand') return `🔤 Kiểu khớp từ khóa: ${EXPAND}.`;
  const { broad: b, pe: p, ratio } = data.cmp;
  const why = ratio != null && ratio <= 0.67 ? `click rộng ra khách chỉ bằng ${nf2(ratio)} lần cụm từ/chính xác cùng chiến dịch` : `khách từ đối sánh rộng ${pct(b.junkRate)} là rác (cụm từ/chính xác: ${pct(p.junkRate ?? 0)})`;
  return `🔤 Từ khóa đối sánh rộng: ${why}${data.sure ? ' (chắc chắn ≥ 95%)' : ''} — ${data.broadKw?.length ? `${data.broadKw.length} từ khóa rộng cần xem lại: ` : ''}thêm bản cụm từ rồi tạm dừng bản rộng trong Google Ads.`;
}
const nf2 = (v) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(v);
const pct = (v) => (v == null ? '–' : `${Math.round(v * 100)}%`);
