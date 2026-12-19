// Quy tắc tự động trên Google Ads: CPA cao → tạm dừng, tiêu vượt ngân sách ngày → tạm dừng đến hết ngày rồi tự bật lại,
// khung giờ / thiết bị nhiều click ảo → giảm giá thầu. Mặc định chỉ ĐỀ XUẤT, Sếp duyệt mới làm (giống chặn IP).
import { CLICK_KEY, FLAG_JOIN } from './fraud.js';
import { config, enabled } from './config.js';
import * as g from './google.js';
import { makeAdsChangeLog, withActor } from './adschange.js';
import { inventoryAt, normKw, placementCriterion } from './inventory.js';
import { wastedTerms } from './terms.js';
import { readMatrix, levelFor, levelText, canApprove } from './approvals.js';

const DAY = 86400_000;
const vnDate = (ms = Date.now()) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const money = (v) => `${Math.round(v || 0).toLocaleString('vi-VN')} ₫`;
const pct = (x) => `${Math.round(x * 100)}%`;
// Đầu ngày hôm sau (giờ VN) + 5 phút
const nextVnMidnight = (now) => Date.parse(vnDate(now + DAY) + 'T00:05:00+07:00');
const weekKey = (now) => { const d = new Date(now + 7 * 3600_000); const day = (d.getUTCDay() + 6) % 7; return vnDate(now - day * DAY); };

export const MODES = { off: 'Tắt', suggest: 'Đề xuất, chờ duyệt', auto: 'Tự động làm' };
export const KIND_LABEL = { pause: 'Tạm dừng chiến dịch', enable: 'Bật lại chiến dịch', device_bid: 'Giảm giá thầu theo thiết bị', schedule_bid: 'Điều chỉnh giá thầu theo khung giờ', budget: 'Tăng ngân sách chiến dịch',
  add_keyword: 'Thêm từ khóa đang ra đơn', add_rsa: 'Tạo mẫu quảng cáo mới (tạm dừng)', exclude_placement: 'Loại trừ vị trí đặt quảng cáo rác', exclude_location: 'Loại trừ vùng ngoài khu vực bán hàng', negative: 'Thêm từ khóa phủ định (cụm từ lãng phí)',
  alert: 'Cảnh báo click ảo đột biến' };
// Các việc cần Google Ads Script bản 7 trở lên
export const SCRIPT7_KINDS = ['add_keyword', 'add_rsa', 'exclude_placement', 'exclude_location'];
export const DEVICE_LABEL = { MOBILE: 'Điện thoại', DESKTOP: 'Máy tính', TABLET: 'Máy tính bảng' };
const DEVICE_OF = { mobile: 'MOBILE', desktop: 'DESKTOP', tablet: 'TABLET' };

export const DEFAULT_RULES = {
  cpa: { mode: 'suggest', days: 7, maxCpa: 0, factor: 2 },          // maxCpa = 0: tự lấy factor × CPA trung bình tài khoản
  overspend: { mode: 'suggest', pct: 150, accountCap: 0 },          // % ngân sách ngày; accountCap: trần chi tiêu cả tài khoản/ngày (0 = tắt)
  fraud: { mode: 'suggest', days: 14, rate: 40, minClicks: 20, cut: 30 },
  scale: { mode: 'suggest', days: 30, minRoas: 3, step: 20, maxBudget: 0 },    // chiến dịch lãi + hết ngân sách → tăng ngân sách
  golden: { mode: 'suggest', days: 30, lift: 150, minLeads: 5, boost: 20 },   // giờ ra lead tốt → tăng giá thầu
  harvest: { mode: 'suggest', days: 30, minConv: 2, match: 'PHRASE' },        // cụm từ ra đơn chưa là từ khóa → thêm từ khóa
  placement: { mode: 'suggest', minCost: 100000, minClicks: 30, ctr: 8 },      // vị trí Display/Video/PMax rác → loại trừ
  geo: { mode: 'suggest', area: '', minCost: 100000 },                         // vùng ngoài khu vực bán hàng → loại trừ
  waste: { mode: 'suggest', minCost: 150000, maxItems: 10 },                  // cụm từ tìm kiếm tốn tiền 0 chuyển đổi → phủ định khớp chính xác
  // 58. Giới hạn an toàn cho chế độ "Tự động làm": vượt giới hạn thì chuyển thành đề xuất chờ duyệt
  guard: { stop: false, maxPerDay: 5, maxBudgetUp: 30, protect: '', twoStep: false, bigShare: 30, bigAmount: 0 },
  // Tăng ngân sách xong mà CPA xấu đi / doanh thu không tăng → trả về ngân sách cũ
  rollback: { mode: 'suggest', days: 3, worse: 30 },
  // F1.2 Ngắt khẩn cấp: click ảo / chi tiêu tăng đột biến trong `minutes` phút → tạm dừng chiến dịch `hours` giờ rồi tự bật lại.
  // Click: ≥ minBad click ảo, chiếm ≥ rate% click quảng cáo, và ≥ spike lần mức click ảo thường ngày (7 ngày trước).
  // Chi tiêu: tiêu thêm ≥ spend lần mức trung bình mỗi giờ (7 ngày trước) và ≥ 30% ngân sách ngày. spend = 0: không xét chi tiêu.
  surge: { mode: 'auto', minutes: 60, minBad: 15, rate: 50, spike: 3, spend: 3, hours: 2 },
};

export function readRules(settings) {
  let saved = {};
  try { saved = JSON.parse(settings.get('rules') || '{}'); } catch { /* hỏng thì dùng mặc định */ }
  const out = {};
  for (const [k, def] of Object.entries(DEFAULT_RULES)) out[k] = { ...def, ...(saved[k] || {}) };
  return out;
}

export function validateRules(body) {
  const r = {};
  const num = (v, lo, hi, name) => { const n = Number(v); if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(`${name} phải từ ${lo} đến ${hi}`); return n; };
  const mode = (m) => { if (!MODES[m]) throw new Error('Chế độ không hợp lệ'); return m; };
  if (body.cpa) r.cpa = { mode: mode(body.cpa.mode), days: num(body.cpa.days, 3, 30, 'Số ngày'), maxCpa: num(body.cpa.maxCpa || 0, 0, 1e10, 'CPA tối đa'), factor: num(body.cpa.factor, 1.2, 10, 'Hệ số') };
  if (body.overspend) r.overspend = { mode: mode(body.overspend.mode), pct: num(body.overspend.pct, 105, 300, '% ngân sách'), accountCap: num(body.overspend.accountCap || 0, 0, 1e11, 'Trần chi tiêu') };
  if (body.fraud) r.fraud = { mode: mode(body.fraud.mode), days: num(body.fraud.days, 7, 60, 'Số ngày'), rate: num(body.fraud.rate, 15, 90, 'Tỷ lệ click ảo'),
    minClicks: num(body.fraud.minClicks, 5, 1000, 'Số click tối thiểu'), cut: num(body.fraud.cut, 10, 90, 'Mức giảm') };
  if (body.scale) r.scale = { mode: mode(body.scale.mode), days: num(body.scale.days, 7, 90, 'Số ngày'), minRoas: num(body.scale.minRoas, 1, 50, 'ROAS tối thiểu'),
    step: num(body.scale.step, 5, 50, 'Mức tăng'), maxBudget: num(body.scale.maxBudget || 0, 0, 1e11, 'Ngân sách tối đa') };
  if (body.golden) r.golden = { mode: mode(body.golden.mode), days: num(body.golden.days, 14, 90, 'Số ngày'), lift: num(body.golden.lift, 120, 500, 'Mức vượt trung bình'),
    minLeads: num(body.golden.minLeads, 3, 1000, 'Số lead tối thiểu'), boost: num(body.golden.boost, 5, 50, 'Mức tăng giá thầu') };
  if (body.harvest) {
    if (!['PHRASE', 'EXACT'].includes(body.harvest.match)) throw new Error('Kiểu khớp từ khóa không hợp lệ');
    r.harvest = { mode: mode(body.harvest.mode), days: num(body.harvest.days, 7, 90, 'Số ngày'), minConv: num(body.harvest.minConv, 1, 100, 'Số chuyển đổi tối thiểu'), match: body.harvest.match };
  }
  if (body.placement) r.placement = { mode: mode(body.placement.mode), minCost: num(body.placement.minCost || 0, 10000, 1e10, 'Chi phí tối thiểu'),
    minClicks: num(body.placement.minClicks, 5, 10000, 'Số click tối thiểu'), ctr: num(body.placement.ctr, 2, 50, 'Tỷ lệ click') };
  if (body.geo) r.geo = { mode: mode(body.geo.mode), area: String(body.geo.area || '').replace(/[\r\n]+/g, ', ').slice(0, 500), minCost: num(body.geo.minCost || 0, 10000, 1e10, 'Chi phí tối thiểu') };
  if (body.waste) r.waste = { mode: mode(body.waste.mode), minCost: num(body.waste.minCost || 0, 10000, 1e10, 'Chi phí tối thiểu'), maxItems: num(body.waste.maxItems, 1, 50, 'Số cụm từ mỗi lần') };
  if (body.guard) r.guard = { stop: body.guard.stop === true || body.guard.stop === 'true', maxPerDay: num(body.guard.maxPerDay, 0, 100, 'Số thao tác tự động mỗi ngày'),
    maxBudgetUp: num(body.guard.maxBudgetUp, 0, 200, 'Mức tăng ngân sách tối đa'), protect: String(body.guard.protect || '').replace(/[\r\n]+/g, ', ').slice(0, 1000),
    twoStep: body.guard.twoStep === true || body.guard.twoStep === 'true', bigShare: num(body.guard.bigShare ?? 30, 5, 100, '% chi phí tài khoản'),
    bigAmount: num(body.guard.bigAmount || 0, 0, 1e11, 'Mức tăng ngân sách lớn') };
  if (body.surge) {
    const spend = num(body.surge.spend ?? 0, 0, 20, 'Mức chi tiêu tăng đột biến');
    if (spend > 0 && spend < 1.5) throw new Error('Mức chi tiêu tăng đột biến phải là 0 (không xét) hoặc từ 1,5 trở lên');
    r.surge = { mode: mode(body.surge.mode), minutes: num(body.surge.minutes, 30, 180, 'Số phút xét'), minBad: num(body.surge.minBad, 5, 1000, 'Số click ảo tối thiểu'),
      rate: num(body.surge.rate, 20, 95, 'Tỷ lệ click ảo'), spike: num(body.surge.spike, 1.5, 20, 'Mức tăng so với thường ngày'), spend, hours: num(body.surge.hours, 1, 24, 'Số giờ tạm dừng') };
  }
  if (body.rollback) r.rollback = { mode: mode(body.rollback.mode), days: num(body.rollback.days, 2, 14, 'Số ngày theo dõi'), worse: num(body.rollback.worse, 10, 200, 'Mức CPA xấu đi') };
  return r;
}

// Gộp các giờ liên tiếp thành khoảng [bắt đầu, kết thúc); giữ tối đa 2 khoảng tệ nhất (Google cho tối đa 6 lịch/ngày)
export function hourRanges(hours, score = () => 0) {
  const sorted = [...new Set(hours)].sort((a, b) => a - b);
  const ranges = [];
  for (const h of sorted) {
    const last = ranges[ranges.length - 1];
    if (last && last[1] === h) last[1] = h + 1; else ranges.push([h, h + 1]);
  }
  return ranges.map((r) => ({ r, s: Array.from({ length: r[1] - r[0] }, (_, i) => score(r[0] + i)).reduce((a, b) => a + b, 0) }))
    .sort((a, b) => b.s - a.s).slice(0, 2).map((x) => x.r).sort((a, b) => a[0] - b[0]);
}
const fmtRanges = (ranges) => ranges.map(([s, e]) => `${s}h–${e}h`).join(', ');

// So khớp tên vùng: bỏ dấu, bỏ "tỉnh / thành phố / city / province", bỏ khoảng trắng ("Hà Nội" = "Hanoi")
export const geoKey = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase()
  .replace(/\b(thanh pho|tinh|tp\.?|city|province|municipality)\b/g, '').replace(/[^a-z0-9,]/g, '');
export const areaTerms = (area) => String(area || '').split(/[,;\n]+/).map(geoKey).map((x) => x.replace(/,/g, '')).filter((x) => x.length >= 2);
export function inArea(geoName, terms) {
  const k = geoKey(geoName).split(',');
  return terms.some((t) => k.some((part) => part && (part.includes(t) || t.includes(part))));
}
const VN = '2704';
const JUNK_APP = /game|puzzle|casino|slot|vpn|wallpaper|flashlight|cleaner|booster|launcher|keyboard|emoji|sticker|horoscope|ringtone|coloring|kids|solitaire|sudoku|bubble|piano|tiles/i;
// Tên công ty / pháp nhân: thường là người tìm thông tin doanh nghiệp (nhà cung cấp, đối tác, tuyển dụng) chứ không phải khách mua
const COMPANY = /\b(company|co\.?,? ?ltd|limited|jsc|corp(oration)?|inc|llc|gmbh|công ty|cong ty|cty|tnhh|cổ phần|co phan)\b/i;
// Đề xuất thêm từ khóa chỉ khi đủ dữ liệu và rẻ hơn trung bình — tránh thêm từ ăn may 2–3 click
export const HARVEST_MIN_CLICKS = 5;
export function harvestOk(x, avgCpa) {
  if (COMPANY.test(x.term)) return { ok: false, why: 'là tên công ty' };
  if (x.clicks < HARVEST_MIN_CLICKS) return { ok: false, why: `mới ${x.clicks} click (cần ≥ ${HARVEST_MIN_CLICKS})` };
  if (avgCpa && x.conv > 0 && x.cost / x.conv > avgCpa) return { ok: false, why: 'CPA cao hơn trung bình tài khoản' };
  return { ok: x.conv > 0 };
}
const pickTerm = (t) => t.length <= 80 && t.split(' ').length <= 10 && !/\d{7,}|@/.test(t.replace(/[\s.-]/g, ''));

export function makeRules({ db, settings, adsScript, onNegatives = () => {} }) {
  const clog = makeAdsChangeLog(db);
  const LOGGED = ['pause', 'enable', 'budget'];
  const actorOf = (a) => ({ by: a.auto ? 'Tự động (quy tắc)' : a.decided_by || 'Đã duyệt', reason: `${a.rule || ''}: ${String(a.reason || '').slice(0, 300)}`, ref: `rule:${a.id}` });
  // Giữ chỗ 1 lệnh trước khi thực hiện: chỉ 1 nơi (lượt đồng bộ, nút duyệt, Telegram, Script) được chạy lệnh đó.
  // API: giữ 10 phút; Script: giữ 2 giờ (Script chạy mỗi giờ — chưa báo kết quả thì lần sau mới giao lại).
  // Hết hạn giữ chỗ tính theo NƠI ĐANG GIỮ (không theo nơi muốn lấy): Script giữ 2 giờ thì API không được lấy lại sau 10 phút
  // (trước đây Script chạy chậm / chưa kịp báo kết quả → API chạy lại lệnh: lịch giờ vàng bị xoá-thêm lại, từ khóa thêm trùng).
  const LEASE = { api: 10 * 60_000, script: 2 * 3600_000 };
  const claim = (id, now, by) => db.prepare(`UPDATE rule_actions SET claimed_at = ?, claimed_by = ? WHERE id = ? AND status = 'approved'
    AND (claimed_at IS NULL OR claimed_at < ? - CASE WHEN claimed_by = 'script' THEN ${LEASE.script} ELSE ${LEASE.api} END)`).run(now, by, id, now).changes === 1;
  const getCfg = () => readRules(settings);
  const insert = db.prepare(`INSERT OR IGNORE INTO rule_actions (rule, kind, campaign_id, campaign_name, params, reason, dedupe, status, auto, created_at, decided_at, resume_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);

  // 58. Kiểm tra giới hạn trước khi tự làm. Trả lý do chặn (→ chuyển thành chờ duyệt) hoặc null.
  const dayStart = (now) => Date.parse(vnDate(now) + 'T00:00:00+07:00');
  function guardBlock(a, now) {
    const gc = getCfg().guard;
    if (gc.stop) return 'đang bật "Dừng mọi thao tác tự động"';
    if (protectedCamp(a)) return `chiến dịch "${a.campaign_name}" nằm trong danh sách không cho tự động`;
    const n = db.prepare(`SELECT COUNT(*) n FROM rule_actions WHERE auto = 1 AND rule != 'resume' AND created_at >= ?`).get(dayStart(now)).n; // lượt tự bật lại đi kèm thao tác đã đếm
    if (n >= gc.maxPerDay && a.rule !== 'surge') return `hôm nay đã tự làm đủ ${gc.maxPerDay} thao tác (giới hạn mỗi ngày)`;
    if (a.kind === 'budget') {
      const latest = db.prepare('SELECT MAX(date) d FROM ads_daily').get().d;
      const total = latest ? db.prepare("SELECT COALESCE(SUM(budget),0) b FROM ads_daily WHERE date = ? AND status = 'ENABLED'").get(latest).b : 0;
      const done = db.prepare("SELECT params FROM rule_actions WHERE auto = 1 AND kind = 'budget' AND created_at >= ? AND status IN ('approved','done')").all(dayStart(now))
        .reduce((x, r) => { const p = JSON.parse(r.params || '{}'); return x + Math.max(0, (p.amount || 0) - (p.from || 0)); }, 0);
      const add = Math.max(0, (a.params?.amount || 0) - (a.params?.from || 0));
      if (total > 0 && done + add > total * gc.maxBudgetUp / 100) return `tổng ngân sách tăng tự động hôm nay sẽ vượt ${gc.maxBudgetUp}% ngân sách ngày của tài khoản`;
    }
    return null;
  }

  // ---------- Mô phỏng: tác động dự kiến bằng tiền trước khi dừng chiến dịch / đổi ngân sách ----------
  const margin = () => { try { const m = Number(JSON.parse(settings.get('biz') || '{}').margin); return m > 0 && m <= 100 ? m / 100 : 0.4; } catch { return 0.4; } };
  function campStats(cid, now, days = 14) {
    const from = vnDate(now - days * DAY), to = vnDate(now - DAY);
    const r = db.prepare('SELECT COUNT(DISTINCT date) d, COALESCE(SUM(cost),0) cost, COALESCE(SUM(conversions),0) conv FROM ads_daily WHERE campaign_id = ? AND date BETWEEN ? AND ? AND cost > 0').get(String(cid), from, to);
    const acct = db.prepare('SELECT COALESCE(SUM(cost),0) c FROM ads_daily WHERE date BETWEEN ? AND ?').get(from, to).c;
    const w = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(l.value),0) v FROM leads l JOIN gclid_map m ON m.gclid = l.gclid
      WHERE m.campaign_id = ? AND l.status = 'won' AND l.created_at >= ?`).get(String(cid), now - days * DAY);
    const d = r.d || 0;
    return { days: d, cost: r.cost, conv: r.conv, won: w.n, revenue: w.v, share: acct ? r.cost / acct : 0 };
  }
  // Chi phí biên: thêm tiền thì mỗi chuyển đổi thêm đắt hơn trung bình ~25% (bớt tiền thì mất những chuyển đổi đắt nhất)
  const MARGINAL = 1.25;
  function simulate(a, now = Date.now()) {
    const p = a.params || {};
    if (!a.campaign_id || !['pause', 'budget'].includes(a.kind)) return null;
    const st = campStats(a.campaign_id, now), m = margin();
    if (!st.days) return { confidence: 'none', text: 'Chưa đủ số liệu 14 ngày để ước tính tác động.' };
    const cpa = st.conv ? st.cost / st.conv : null, revPerConv = st.conv && st.revenue ? st.revenue / st.conv : 0;
    let cost, conv, revenue, label;
    if (a.kind === 'pause') {
      const f = p.untilTomorrow ? Math.max(0, (nextVnMidnight(now) - now) / DAY) : p.hours ? p.hours / 24 : 1;
      cost = -st.cost / st.days * f; conv = -st.conv / st.days * f; revenue = -st.revenue / st.days * f;
      label = p.untilTomorrow ? 'đến hết hôm nay' : p.hours ? `trong ${p.hours} giờ tạm dừng` : 'mỗi ngày';
    } else {
      const delta = (Number(p.amount) || 0) - (Number(p.from) || 0);
      cost = delta > 0 ? delta * 0.9 : delta; // chiến dịch bị giới hạn ngân sách thường tiêu ~90% phần tăng thêm
      conv = cpa ? cost / (cpa * MARGINAL) : 0; revenue = conv * revPerConv; label = 'mỗi ngày';
    }
    const profit = revenue * m - cost;
    const confidence = st.conv >= 10 && st.days >= 10 ? 'high' : st.conv >= 3 ? 'medium' : 'low';
    const sign = (v, f) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${f(Math.abs(v))}`;
    const num1 = (v) => (Math.round(v * 10) / 10).toLocaleString('vi-VN');
    let text = `📊 Dự kiến ${label}: chi phí ${sign(cost, money)}, chuyển đổi ${sign(conv, num1)}`;
    if (st.revenue > 0) text += `, doanh thu ${sign(revenue, money)}, lãi gộp ${sign(profit, money)} (biên lãi ${Math.round(m * 100)}%)`;
    if (a.kind === 'budget' || (!p.untilTomorrow && !p.hours)) text += `; ≈ ${sign(cost * 30, money)} chi phí/tháng`;
    text += ` — dựa trên ${st.days} ngày gần nhất${confidence === 'low' ? ', ít dữ liệu nên chỉ tham khảo' : ''}.`;
    return { label, cost: Math.round(cost), conv: Math.round(conv * 10) / 10, revenue: Math.round(revenue), profit: Math.round(profit), monthCost: Math.round(cost * 30),
      share: Math.round(st.share * 100), cpa: cpa && Math.round(cpa), basis: st, confidence, text };
  }

  // ---------- Thay đổi lớn: cần 2 người khác nhau duyệt ----------
  const protectedCamp = (a) => {
    const prot = String(getCfg().guard.protect || '').split(/[,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
    const name = String(a.campaign_name || '').toLowerCase();
    return !!a.campaign_id && prot.some((x) => x === String(a.campaign_id).toLowerCase() || (x.length >= 3 && name.includes(x)));
  };
  function bigReason(a, impact) {
    const gc = getCfg().guard;
    if (!gc.twoStep || !['pause', 'budget'].includes(a.kind)) return null;
    if (protectedCamp(a)) return 'chiến dịch nằm trong vùng bảo vệ (thương hiệu / không cho tự động)';
    if (a.kind === 'pause' && impact?.basis && impact.basis.share * 100 >= gc.bigShare) return `chiến dịch chiếm ${Math.round(impact.basis.share * 100)}% chi phí tài khoản`;
    if (a.kind === 'budget') {
      const add = (Number(a.params?.amount) || 0) - (Number(a.params?.from) || 0);
      if (add <= 0) return null;
      if (gc.bigAmount > 0 && add >= gc.bigAmount) return `tăng ${money(add)}/ngày (từ ${money(gc.bigAmount)} trở lên)`;
      const latest = db.prepare('SELECT MAX(date) d FROM ads_daily').get().d;
      const total = latest ? db.prepare("SELECT COALESCE(SUM(budget),0) b FROM ads_daily WHERE date = ? AND status = 'ENABLED'").get(latest).b : 0;
      if (total > 0 && add >= total * gc.bigShare / 100) return `tăng ${pct(add / total)} tổng ngân sách ngày của tài khoản`;
    }
    return null;
  }

  function propose(mode, a, now) {
    let auto = mode === 'auto';
    const impact = simulate(a, now);
    const big = bigReason(a, impact);
    const level = levelFor(a, readMatrix(settings));
    if (level) { a = { ...a, reason: `${a.reason}\n👤 Cần ${levelText(level).toLowerCase()} (ma trận duyệt ngân sách).` }; if (auto) { auto = false; a = { ...a, reason: `${a.reason}\n⚠️ Không tự làm — vượt mức nhân viên được tự quyết.` }; } }
    if (impact) a = { ...a, reason: `${a.reason}\n${impact.text}` };
    if (big) a = { ...a, reason: `${a.reason}\n🔐 Thay đổi lớn (${big}): cần 2 người khác nhau duyệt.` };
    if (auto) {
      const why = big ? 'đây là thay đổi lớn' : a.rule === 'rollback' ? (getCfg().guard.stop ? 'đang bật "Dừng mọi thao tác tự động"' : null) : guardBlock(a, now);
      if (why) { auto = false; a = { ...a, reason: `${a.reason}\n⚠️ Không tự làm vì ${why} — chờ Sếp duyệt.` }; }
    }
    const r = insert.run(a.rule, a.kind, a.campaign_id || '', a.campaign_name || '', JSON.stringify(a.params || {}), a.reason, a.dedupe,
      auto ? 'approved' : 'pending', auto ? 1 : 0, now, auto ? now : null, a.resume_at || null);
    if (!r.changes) return null;
    const id = Number(r.lastInsertRowid);
    if (impact || big) db.prepare('UPDATE rule_actions SET impact = ?, need2 = ? WHERE id = ?').run(impact ? JSON.stringify(impact) : null, big ? 1 : 0, id);
    if (level) db.prepare('UPDATE rule_actions SET level = ? WHERE id = ?').run(level, id);
    return id;
  }
  const openFor = (campaignId, kind) => db.prepare("SELECT 1 FROM rule_actions WHERE campaign_id = ? AND kind = ? AND status IN ('pending','approved')").get(campaignId, kind);

  // Chiến dịch đang chạy (theo ngày có số liệu gần nhất)
  function activeCampaigns() {
    const latest = db.prepare('SELECT MAX(date) d FROM ads_daily').get().d;
    if (!latest) return { latest: null, list: [] };
    return { latest, list: db.prepare("SELECT campaign_id, campaign_name, channel, budget, cost FROM ads_daily WHERE date = ? AND status = 'ENABLED'").all(latest) };
  }

  // ---------- 1. CPA cao ----------
  function checkCpa(rc, now) {
    if (rc.mode === 'off') return [];
    const to = vnDate(now - DAY), from = vnDate(now - rc.days * DAY);
    const rows = db.prepare(`SELECT campaign_id, MAX(campaign_name) name, SUM(cost) cost, SUM(conversions) conv FROM ads_daily
      WHERE date BETWEEN ? AND ? GROUP BY campaign_id`).all(from, to);
    const tc = rows.reduce((a, r) => a + r.cost, 0), tv = rows.reduce((a, r) => a + r.conv, 0);
    const avg = tv ? tc / tv : null;
    const limit = rc.maxCpa > 0 ? rc.maxCpa : avg ? avg * rc.factor : null;
    if (!limit) return [];
    const active = new Set(activeCampaigns().list.map((c) => c.campaign_id));
    const leadsBy = db.prepare(`SELECT m.campaign_id, COUNT(*) n FROM leads l JOIN gclid_map m ON m.gclid = l.gclid
      WHERE l.created_at >= ? AND l.quality IN ('ok','suspect') AND l.status != 'junk' GROUP BY m.campaign_id`).all(now - rc.days * DAY);
    const leadMap = new Map(leadsBy.map((r) => [r.campaign_id, r.n]));
    const basis = rc.maxCpa > 0 ? `ngưỡng ${money(limit)}` : `ngưỡng ${money(limit)} = ${rc.factor}× CPA trung bình tài khoản (${money(avg)})`;
    const ids = [];
    for (const r of rows) {
      if (!active.has(r.campaign_id) || openFor(r.campaign_id, 'pause')) continue;
      let reason = null;
      if (r.conv > 0 && r.cost / r.conv > limit && r.cost >= limit) reason = `CPA ${rc.days} ngày ${money(r.cost / r.conv)} (${money(r.cost)} / ${Math.round(r.conv * 10) / 10} chuyển đổi) vượt ${basis}`;
      else if (r.conv === 0 && r.cost >= limit * 1.5) {
        if (leadMap.get(r.campaign_id)) continue; // có lead thật mà Ads báo 0 chuyển đổi → nghi lỗi tracking, không dừng
        reason = `Tiêu ${money(r.cost)} trong ${rc.days} ngày nhưng 0 chuyển đổi (≥ 1,5× ${basis})`;
      }
      if (!reason) continue;
      const id = propose(rc.mode, { rule: 'cpa', kind: 'pause', campaign_id: r.campaign_id, campaign_name: r.name, reason, dedupe: `cpa|${r.campaign_id}|${weekKey(now)}` }, now);
      if (id) ids.push(id);
    }
    return ids;
  }

  // ---------- 2. Tiêu vượt ngân sách ngày ----------
  function checkOverspend(rc, now) {
    if (rc.mode === 'off') return [];
    const today = vnDate(now);
    const rows = db.prepare("SELECT campaign_id, campaign_name, budget, cost FROM ads_daily WHERE date = ? AND status = 'ENABLED'").all(today);
    const ids = [];
    const pause = (r, rule, reason) => {
      if (openFor(r.campaign_id, 'pause')) return;
      const id = propose(rc.mode, { rule, kind: 'pause', campaign_id: r.campaign_id, campaign_name: r.campaign_name, params: { untilTomorrow: true },
        reason: reason + '. Tạm dừng đến hết hôm nay, 0h05 sáng mai tự bật lại.', dedupe: `${rule}|${r.campaign_id}|${today}`, resume_at: nextVnMidnight(now) }, now);
      if (id) ids.push(id);
    };
    for (const r of rows) {
      if (r.budget > 0 && r.cost > r.budget * rc.pct / 100) pause(r, 'overspend', `Hôm nay đã tiêu ${money(r.cost)} = ${pct(r.cost / r.budget)} ngân sách ngày (${money(r.budget)})`);
    }
    const total = rows.reduce((a, r) => a + r.cost, 0);
    if (rc.accountCap > 0 && total > rc.accountCap) {
      for (const r of rows.filter((x) => x.cost > 0)) pause(r, 'account_cap', `Cả tài khoản hôm nay đã tiêu ${money(total)}, vượt trần ${money(rc.accountCap)}/ngày`);
    }
    return ids;
  }

  // ---------- 11. Ngắt khẩn cấp: click ảo / chi tiêu tăng đột biến → tạm dừng vài giờ rồi tự bật lại ----------
  db.exec('CREATE TABLE IF NOT EXISTS surge_spend (campaign_id TEXT, date TEXT, at INTEGER, cost REAL); CREATE INDEX IF NOT EXISTS idx_surge_spend ON surge_spend(campaign_id, date, at)');
  const AD_CLICK = '(s.gclid IS NOT NULL OR s.gbraid IS NOT NULL OR s.wbraid IS NOT NULL)';
  const BAD = () => `(s.fraud_score >= ${Number(config.fraudThreshold)} OR f.ip IS NOT NULL)`;
  // Click quảng cáo thuộc chiến dịch nào: tham số Google tự gắn vào trang đích (gad_campaignid), bảng GCLID, rồi utm_campaign (ID hoặc tên)
  function campaignResolver() {
    const camps = db.prepare('SELECT campaign_id, MAX(campaign_name) name FROM ads_daily WHERE date >= ? GROUP BY campaign_id').all(vnDate(Date.now() - 60 * DAY));
    const ids = new Set(camps.map((c) => String(c.campaign_id)));
    const byName = new Map(camps.map((c) => [String(c.name || '').trim().toLowerCase(), String(c.campaign_id)]));
    const gmap = db.prepare('SELECT campaign_id FROM gclid_map WHERE gclid = ?');
    return (x) => {
      const m = /[?&#](?:gad_campaignid|campaignid|campaign_id|utm_id)=(\d{1,20})/.exec(String(x.landing_url || ''));
      if (m && ids.has(m[1])) return m[1];
      if (x.gclid) { const r = gmap.get(x.gclid); if (r?.campaign_id) return String(r.campaign_id); }
      const u = String(x.utm_campaign || '').trim();
      if (ids.has(u)) return u;
      return byName.get(u.toLowerCase()) || '';
    };
  }
  function clickSurge(rc, now) {
    const win = rc.minutes * 60_000, resolve = campaignResolver();
    const cur = new Map(), add = (cid, bad) => { const c = cur.get(cid) || { n: 0, bad: 0 }; c.n++; c.bad += bad; cur.set(cid, c); };
    for (const x of db.prepare(`SELECT s.landing_url, s.gclid, s.utm_campaign, CASE WHEN ${BAD()} THEN 1 ELSE 0 END bad FROM sessions s
      ${FLAG_JOIN()} WHERE s.started_at >= ? AND s.started_at <= ? AND ${AD_CLICK} LIMIT 20000`).all(now - win, now)) add(resolve(x), x.bad);
    const hot = [...cur].filter(([, c]) => c.bad >= rc.minBad && c.bad * 100 >= c.n * rc.rate);
    if (!hot.length) return [];
    // Mức click ảo thường ngày: 7 ngày trước khung đang xét, quy về cùng độ dài khung
    const prev = new Map();
    for (const x of db.prepare(`SELECT s.landing_url, s.gclid, s.utm_campaign FROM sessions s ${FLAG_JOIN()}
      WHERE s.started_at >= ? AND s.started_at < ? AND ${AD_CLICK} AND ${BAD()} LIMIT 50000`).all(now - win - 7 * DAY, now - win)) { const k = resolve(x); prev.set(k, (prev.get(k) || 0) + 1); }
    const slots = 7 * DAY / win;
    return hot.map(([cid, c]) => ({ cid, ...c, usual: (prev.get(cid) || 0) / slots })).filter((x) => x.bad >= rc.spike * x.usual);
  }
  function spendSurge(rc, now) {
    if (!(rc.spend > 0)) return [];
    const today = vnDate(now), win = rc.minutes * 60_000;
    db.prepare('DELETE FROM surge_spend WHERE at < ?').run(now - 2 * DAY);
    const last = db.prepare('SELECT cost FROM surge_spend WHERE campaign_id = ? AND date = ? ORDER BY at DESC LIMIT 1');
    const base = db.prepare('SELECT at, cost FROM surge_spend WHERE campaign_id = ? AND date = ? AND at <= ? ORDER BY at DESC LIMIT 1');
    const avg = db.prepare('SELECT COUNT(*) d, COALESCE(SUM(cost),0) cost FROM ads_daily WHERE campaign_id = ? AND date BETWEEN ? AND ? AND cost > 0');
    const out = [];
    for (const r of db.prepare("SELECT campaign_id, budget, cost FROM ads_daily WHERE date = ? AND status = 'ENABLED'").all(today)) {
      const cid = String(r.campaign_id), b = base.get(cid, today, now - win);
      if (last.get(cid, today)?.cost !== r.cost) db.prepare('INSERT INTO surge_spend VALUES (?,?,?,?)').run(cid, today, now, r.cost);
      if (!b) continue;
      const a = avg.get(cid, vnDate(now - 7 * DAY), vnDate(now - DAY));
      if (a.d < 3) continue; // chưa đủ lịch sử để biết thế nào là "bất thường"
      const delta = r.cost - b.cost, hours = Math.max(rc.minutes, (now - b.at) / 60_000) / 60, usual = a.cost / a.d / 24 * hours;
      if (delta >= rc.spend * usual && delta >= Math.max(100_000, (r.budget || 0) * 0.3)) out.push({ cid, delta, usual, mins: Math.round(hours * 60) });
    }
    return out;
  }
  // Chiến dịch đang bị tạm dừng chờ tự bật lại (quy tắc nào cũng vậy) thì không dừng thêm
  const pausedByUs = (cid) => db.prepare("SELECT 1 FROM rule_actions WHERE campaign_id = ? AND kind = 'pause' AND status = 'done' AND resume_at IS NOT NULL").get(cid);
  function checkSurge(rc, now) {
    if (rc.mode === 'off') return [];
    const active = new Map(activeCampaigns().list.map((c) => [String(c.campaign_id), c]));
    const clicks = clickSurge(rc, now), spend = spendSurge(rc, now);
    const slot = Math.floor(now / (rc.hours * 3600_000)), ids = [];
    const hit = new Map();
    for (const x of clicks) if (x.cid) hit.set(x.cid, [`${x.bad}/${x.n} click quảng cáo trong ${rc.minutes} phút qua là click ảo (${pct(x.bad / x.n)}), gấp ${x.usual ? `${Math.round(x.bad / x.usual)} lần` : 'nhiều lần'} mức thường ngày`]);
    for (const x of spend) hit.set(x.cid, [...(hit.get(x.cid) || []), `tiêu thêm ${money(x.delta)} trong ${x.mins} phút, gấp ${x.usual ? Math.round(x.delta / x.usual * 10) / 10 : 'nhiều'} lần mức trung bình`]);
    for (const [cid, why] of hit) {
      const c = active.get(cid);
      if (!c || openFor(cid, 'pause') || pausedByUs(cid)) continue;
      const id = propose(rc.mode, { rule: 'surge', kind: 'pause', campaign_id: cid, campaign_name: c.campaign_name, params: { hours: rc.hours },
        reason: `🚨 Nghi bị phá: ${why.join('; ')}. Tạm dừng ${rc.hours} giờ rồi tự bật lại.`, dedupe: `surge|${cid}|${slot}`, resume_at: now + rc.hours * 3600_000 }, now);
      if (id) ids.push(id);
    }
    // Click ảo dồn dập nhưng không biết thuộc chiến dịch nào → chỉ cảnh báo (không đoán mà dừng nhầm)
    const lost = clicks.find((x) => !x.cid);
    if (lost) {
      const r = insert.run('surge', 'alert', '', 'Chưa rõ chiến dịch', JSON.stringify({ bad: lost.bad, n: lost.n }),
        `🚨 ${lost.bad}/${lost.n} click quảng cáo trong ${rc.minutes} phút qua là click ảo (${pct(lost.bad / lost.n)}) nhưng chưa xác định được chiến dịch nên chưa tự tạm dừng. Hãy xem trang Chống click ảo, cân nhắc tạm dừng chiến dịch đang chạy. Bật tự động gắn thẻ (auto-tagging) để lần sau Ads Guard biết chiến dịch.`,
        `surge|alert|${slot}`, 'done', 0, now, now, null);
      if (r.changes) ids.push(Number(r.lastInsertRowid));
    }
    return ids;
  }

  // ---------- 3. Khung giờ / thiết bị nhiều click ảo ----------
  function fraudStats(days, now) {
    const since = now - days * DAY;
    const bad = `(s.fraud_score >= ${Number(config.fraudThreshold)} OR f.ip IS NOT NULL)`;
    const base = `FROM sessions s ${FLAG_JOIN()}
      WHERE s.started_at >= ? AND (s.gclid IS NOT NULL OR s.gbraid IS NOT NULL OR s.wbraid IS NOT NULL)`;
    const all = db.prepare(`SELECT COUNT(DISTINCT ${CLICK_KEY()}) n, COUNT(DISTINCT CASE WHEN ${bad} THEN ${CLICK_KEY()} END) bad ${base}`).get(since);
    const hours = db.prepare(`SELECT CAST(strftime('%H', s.started_at/1000, 'unixepoch', '+7 hours') AS INTEGER) h, COUNT(DISTINCT ${CLICK_KEY()}) n,
      COUNT(DISTINCT CASE WHEN ${bad} THEN ${CLICK_KEY()} END) bad ${base} GROUP BY h`).all(since);
    const devices = db.prepare(`SELECT s.device, COUNT(DISTINCT ${CLICK_KEY()}) n, COUNT(DISTINCT CASE WHEN ${bad} THEN ${CLICK_KEY()} END) bad ${base} GROUP BY s.device`).all(since);
    return { n: all.n || 0, bad: all.bad || 0, rate: all.n ? (all.bad || 0) / all.n : 0, hours, devices };
  }

  // Khung giờ click ảo cao (tối đa 2 khoảng)
  function fraudHours(rc, now) {
    const st = fraudStats(rc.days, now);
    if (st.n < rc.minClicks) return { st, ranges: [] };
    const hot = (x) => x.n >= rc.minClicks && x.bad / x.n >= rc.rate / 100 && x.bad / x.n >= st.rate * 1.5;
    const hotHours = st.hours.filter(hot);
    if (!hotHours.length || hotHours.length >= 20) return { st, hot, ranges: [] };
    const rate = new Map(hotHours.map((x) => [x.h, x.bad]));
    const ranges = hourRanges(hotHours.map((x) => x.h), (h) => rate.get(h) || 0);
    const inR = hotHours.filter((x) => ranges.some(([s, e]) => x.h >= s && x.h < e));
    return { st, hot, ranges, n: inR.reduce((a, x) => a + x.n, 0), bad: inR.reduce((a, x) => a + x.bad, 0) };
  }

  function checkFraud(rc, now, goldenOn = false) {
    if (rc.mode === 'off') return [];
    const fh = fraudHours(rc, now), st = fh.st;
    if (st.n < rc.minClicks) return [];
    const modifier = Math.round((1 - rc.cut / 100) * 100) / 100;
    const ids = [];
    // Khi bật "Giờ vàng", lịch giá thầu được gộp chung (giảm giờ click ảo + tăng giờ vàng) trong checkGolden
    if (fh.ranges.length && !goldenOn) {
      const ranges = fh.ranges, n = fh.n, b = fh.bad;
      if (!db.prepare("SELECT 1 FROM rule_actions WHERE kind = 'schedule_bid' AND status IN ('pending','approved','done')").get()) {
        const id = propose(rc.mode, { rule: 'fraud', kind: 'schedule_bid', campaign_name: 'Tất cả chiến dịch Search', params: { ranges, modifier },
          reason: `Khung giờ ${fmtRanges(ranges)}: ${pct(b / n)} click quảng cáo nghi ảo (${b}/${n} click, ${rc.days} ngày), trung bình chỉ ${pct(st.rate)}. Giảm giá thầu ${rc.cut}% ở các giờ này.`,
          dedupe: `sched|${JSON.stringify(ranges)}|${weekKey(now)}` }, now);
        if (id) ids.push(id);
      }
    }
    for (const d of st.devices) {
      const dev = DEVICE_OF[d.device];
      if (!dev || !fh.hot(d)) continue;
      if (db.prepare("SELECT 1 FROM rule_actions WHERE kind = 'device_bid' AND params LIKE ? AND status IN ('pending','approved','done')").get(`%"${dev}"%`)) continue;
      const id = propose(rc.mode, { rule: 'fraud', kind: 'device_bid', campaign_name: 'Tất cả chiến dịch Search/Display', params: { device: dev, modifier },
        reason: `${DEVICE_LABEL[dev]}: ${pct(d.bad / d.n)} click quảng cáo nghi ảo (${d.bad}/${d.n} click, ${rc.days} ngày), trung bình chỉ ${pct(st.rate)}. Giảm giá thầu ${rc.cut}% trên ${DEVICE_LABEL[dev].toLowerCase()}.`,
        dedupe: `dev|${dev}|${weekKey(now)}` }, now);
      if (id) ids.push(id);
    }
    return ids;
  }

  // ---------- 4. Chiến dịch lãi nhưng hết ngân sách → tăng ngân sách ----------
  function checkScale(rc, cpaRc, now) {
    if (rc.mode === 'off') return [];
    const to = vnDate(now - DAY), from = vnDate(now - rc.days * DAY), from7 = vnDate(now - 7 * DAY);
    const { list } = activeCampaigns();
    const stats = new Map(db.prepare(`SELECT campaign_id, SUM(cost) cost, SUM(conversions) conv,
        SUM(CASE WHEN date >= ? AND budget > 0 AND cost >= budget * 0.9 THEN 1 ELSE 0 END) capped FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY campaign_id`)
      .all(from7, from, to).map((r) => [r.campaign_id, r]));
    const rev = new Map(db.prepare(`SELECT m.campaign_id, COALESCE(SUM(l.value), 0) v, COUNT(*) n FROM leads l JOIN gclid_map m ON m.gclid = l.gclid
      WHERE l.status = 'won' AND l.created_at >= ? GROUP BY m.campaign_id`).all(now - rc.days * DAY).map((r) => [r.campaign_id, r]));
    const lost = new Map(db.prepare('SELECT campaign_id, AVG(budget_lost) b FROM ads_is_daily WHERE date >= ? GROUP BY campaign_id').all(from7).map((r) => [r.campaign_id, r.b]));
    const tot = [...stats.values()].reduce((a, r) => ({ c: a.c + r.cost, v: a.v + r.conv }), { c: 0, v: 0 });
    const avgCpa = tot.v ? tot.c / tot.v : null;
    const cpaLimit = cpaRc.maxCpa > 0 ? cpaRc.maxCpa : avgCpa;
    const ids = [];
    for (const c of list) {
      const st = stats.get(c.campaign_id);
      if (!st || !c.budget || st.cost <= 0 || openFor(c.campaign_id, 'budget') || openFor(c.campaign_id, 'pause')) continue;
      const r = rev.get(c.campaign_id), roas = r ? r.v / st.cost : 0;
      const lostB = lost.get(c.campaign_id);
      const limited = (lostB != null && lostB >= 0.1) || st.capped >= 3;
      if (!limited) continue;
      let why = null;
      if (r && r.v > 0 && roas >= rc.minRoas) why = `ROAS thật ${roas.toFixed(1)} (doanh thu chốt ${money(r.v)} / chi ${money(st.cost)}, ${rc.days} ngày) ≥ ${rc.minRoas}`;
      else if ((!r || !r.v) && st.conv >= 5 && cpaLimit && st.cost / st.conv <= cpaLimit * 0.7) why = `CPA ${money(st.cost / st.conv)} thấp hơn 30% so với ${cpaRc.maxCpa > 0 ? 'ngưỡng' : 'trung bình tài khoản'} (${money(cpaLimit)}), ${Math.round(st.conv)} chuyển đổi`;
      if (!why) continue;
      let amount = Math.ceil(c.budget * (1 + rc.step / 100) / 1000) * 1000;
      if (rc.maxBudget > 0) amount = Math.min(amount, rc.maxBudget);
      if (amount <= c.budget) continue;
      const limitTxt = lostB != null && lostB >= 0.1 ? `mất ${pct(lostB)} lượt hiển thị do hết ngân sách` : `tiêu hết ngân sách ${st.capped}/7 ngày gần nhất`;
      const id = propose(rc.mode, { rule: 'scale', kind: 'budget', campaign_id: c.campaign_id, campaign_name: c.campaign_name, params: { amount, from: c.budget },
        reason: `${why}, nhưng đang ${limitTxt}. Tăng ngân sách ${money(c.budget)} → ${money(amount)}/ngày (+${rc.step}%).`,
        dedupe: `scale|${c.campaign_id}|${weekKey(now)}` }, now);
      if (id) ids.push(id);
    }
    return ids;
  }

  // ---------- 5. Giờ vàng: giờ ra lead tốt → tăng giá thầu (gộp với giờ click ảo → giảm) ----------
  function goldenStats(days, now) {
    const since = now - days * DAY;
    const hours = db.prepare(`SELECT CAST(strftime('%H', s.started_at/1000, 'unixepoch', '+7 hours') AS INTEGER) h, COUNT(*) n,
        SUM(EXISTS (SELECT 1 FROM leads l WHERE l.session_id = s.id AND l.quality IN ('ok','suspect') AND l.status != 'junk')) leads,
        SUM(EXISTS (SELECT 1 FROM leads l WHERE l.session_id = s.id AND l.status = 'won')) won
      FROM sessions s WHERE s.started_at >= ? AND s.gclid IS NOT NULL AND s.fraud_score < ? GROUP BY h`).all(since, Number(config.fraudThreshold));
    const n = hours.reduce((a, x) => a + x.n, 0), leads = hours.reduce((a, x) => a + x.leads, 0);
    return { hours, n, leads, rate: n ? leads / n : 0 };
  }

  function checkGolden(rc, fraudRc, now) {
    if (rc.mode === 'off') return [];
    const gs = goldenStats(rc.days, now);
    const good = gs.hours.filter((x) => x.leads >= rc.minLeads && gs.rate > 0 && x.leads / x.n >= gs.rate * rc.lift / 100);
    const fh = fraudRc.mode === 'off' ? { ranges: [] } : fraudHours(fraudRc, now);
    const down = Math.round((1 - fraudRc.cut / 100) * 100) / 100, up = Math.round((1 + rc.boost / 100) * 100) / 100;
    const badH = new Set(fh.ranges.flatMap(([s, e]) => Array.from({ length: e - s }, (_, i) => s + i)));
    const lead = new Map(good.map((x) => [x.h, x.leads]));
    let up_ = hourRanges(good.map((x) => x.h).filter((h) => !badH.has(h)), (h) => lead.get(h) || 0);
    let ranges = [...fh.ranges.map(([s, e]) => [s, e, down]), ...up_.map(([s, e]) => [s, e, up])].sort((a, b) => a[0] - b[0]);
    // Google cho tối đa 6 lịch/ngày: bớt khoảng giờ vàng yếu nhất nếu vượt
    while (g.scheduleSegments(ranges, 1).length > 6 && up_.length) {
      up_ = up_.slice(0, -1);
      ranges = [...fh.ranges.map(([s, e]) => [s, e, down]), ...up_.map(([s, e]) => [s, e, up])].sort((a, b) => a[0] - b[0]);
    }
    if (!ranges.length) return [];
    const json = JSON.stringify(ranges);
    if (db.prepare("SELECT 1 FROM rule_actions WHERE kind = 'schedule_bid' AND status IN ('pending','approved')").get()) return [];
    const last = db.prepare("SELECT params FROM rule_actions WHERE kind = 'schedule_bid' AND status = 'done' ORDER BY id DESC LIMIT 1").get();
    if (last && JSON.stringify(JSON.parse(last.params).ranges) === json) return [];
    const parts = [];
    if (up_.length) {
      const inR = good.filter((x) => up_.some(([s, e]) => x.h >= s && x.h < e));
      const n = inR.reduce((a, x) => a + x.n, 0), l = inR.reduce((a, x) => a + x.leads, 0);
      parts.push(`Giờ vàng ${fmtRanges(up_)}: tỷ lệ ra lead ${pct(l / n)} (${l} lead / ${n} click, ${rc.days} ngày), gấp ${(l / n / gs.rate).toFixed(1)}× trung bình ${pct(gs.rate)} → tăng giá thầu ${rc.boost}%`);
    }
    if (fh.ranges.length) parts.push(`giờ ${fmtRanges(fh.ranges)} nhiều click ảo (${pct(fh.bad / fh.n)}) → giảm giá thầu ${fraudRc.cut}%`);
    const id = propose(up_.length ? rc.mode : fraudRc.mode, { rule: up_.length ? 'golden' : 'fraud', kind: 'schedule_bid', campaign_name: 'Tất cả chiến dịch Search',
      params: { ranges, modifier: null, replaceOwned: true }, reason: parts.join('; ') + '. Các giờ khác giữ nguyên.', dedupe: `golden|${json}|${weekKey(now)}` }, now);
    return id ? [id] : [];
  }

  // Đánh dấu đã đề xuất (không đề xuất lại dù Sếp bỏ qua)
  const seen = (key) => !!db.prepare('SELECT 1 FROM alerts_sent WHERE key = ?').get(key);
  const markSeen = (key, now) => db.prepare('INSERT OR IGNORE INTO alerts_sent (key, at) VALUES (?,?)').run(key, now);
  const openKind = (kind) => db.prepare("SELECT 1 FROM rule_actions WHERE kind = ? AND status IN ('pending','approved')").get(kind);

  // ---------- 6. Cụm từ tìm kiếm ra đơn nhưng chưa là từ khóa → thêm từ khóa ----------
  function checkHarvest(rc, now) {
    if (rc.mode === 'off' || !inventoryAt(db, 'keywords')) return [];
    const from = vnDate(now - rc.days * DAY), to = vnDate(now);
    const daily = db.prepare('SELECT 1 FROM search_terms_daily LIMIT 1').get();
    const rows = daily
      ? db.prepare(`SELECT term, ad_group_id, MAX(ad_group_name) ag, campaign_id, MAX(campaign_name) camp, SUM(clicks) clicks, SUM(cost) cost, SUM(conversions) conv
          FROM search_terms_daily WHERE date BETWEEN ? AND ? GROUP BY term, ad_group_id, campaign_id`).all(from, to)
      : db.prepare('SELECT term, ad_group_id, ad_group_name ag, campaign_id, campaign_name camp, clicks, cost, conversions conv FROM search_terms').all();
    const tot = db.prepare('SELECT COALESCE(SUM(cost),0) c, COALESCE(SUM(conversions),0) v FROM ads_daily WHERE date BETWEEN ? AND ?').get(from, to);
    const avgCpa = tot.v ? tot.c / tot.v : null;
    const have = new Set(db.prepare('SELECT DISTINCT text FROM ads_keywords').all().map((r) => r.text));
    const negs = new Set(db.prepare("SELECT text FROM neg_queue WHERE status != 'rejected'").all().map((r) => normKw(r.text)));
    const groups = inventoryAt(db, 'ad_groups') ? new Set(db.prepare('SELECT ad_group_id FROM ads_ad_groups').all().map((r) => r.ad_group_id)) : null;
    const byTerm = new Map();
    for (const r of rows) {
      const t = normKw(r.term);
      const x = byTerm.get(t) || { term: t, conv: 0, cost: 0, clicks: 0, best: null };
      x.conv += r.conv; x.cost += r.cost; x.clicks += r.clicks;
      if (r.ad_group_id && (!groups || groups.has(String(r.ad_group_id))) && (!x.best || r.conv > x.best.conv)) x.best = r;
      byTerm.set(t, x);
    }
    // Đề xuất cũ không còn đạt tiêu chuẩn mới → cho hết hạn (không bắt người duyệt phải đoán)
    if (rows.length) for (const a of db.prepare("SELECT id, params FROM rule_actions WHERE rule = 'harvest' AND kind = 'add_keyword' AND status = 'pending'").all()) {
      let t = ''; try { t = normKw(JSON.parse(a.params || '{}').text || ''); } catch { /* bỏ qua */ }
      const x = byTerm.get(t), chk = x ? harvestOk(x, avgCpa) : { ok: false };
      if (!chk.ok) db.prepare("UPDATE rule_actions SET status = 'expired', decided_at = ? WHERE id = ?").run(now, a.id);
    }
    const cands = [...byTerm.values()].filter((x) => x.best && x.conv >= rc.minConv && pickTerm(x.term) && !have.has(x.term) && !negs.has(x.term)
      && harvestOk(x, avgCpa).ok && !seen(`kw|${x.term}`)).sort((a, b) => b.conv - a.conv).slice(0, 10);
    const MATCH = { PHRASE: 'khớp cụm từ', EXACT: 'khớp chính xác' };
    const ids = [];
    for (const x of cands) {
      const b = x.best, cpa = x.cost / x.conv;
      const id = propose(rc.mode, { rule: 'harvest', kind: 'add_keyword', campaign_id: String(b.campaign_id), campaign_name: `${b.camp} › ${b.ag}`,
        params: { ad_group_id: String(b.ad_group_id), ad_group_name: b.ag, text: x.term, match_type: rc.match },
        reason: `Khách tìm "${x.term}" ra ${Math.round(x.conv * 10) / 10} chuyển đổi (${x.clicks} click, CPA ${money(cpa)}${avgCpa ? `, trung bình tài khoản ${money(avgCpa)}` : ''}, ${rc.days} ngày) nhưng chưa là từ khóa. Thêm vào nhóm "${b.ag}" (${MATCH[rc.match]}) để chủ động đấu giá cụm này.`,
        dedupe: `kw|${x.term}` }, now);
      markSeen(`kw|${x.term}`, now);
      if (id) ids.push(id);
    }
    return ids;
  }

  // ---------- 7. Vị trí đặt quảng cáo rác (ứng dụng, web lạ trên Display / Video / PMax) → loại trừ ----------
  function placementCandidates(rc) {
    const rows = db.prepare(`SELECT placement, MAX(type) type, MAX(name) name, GROUP_CONCAT(DISTINCT channel) channels, SUM(impressions) imp, SUM(clicks) clicks,
      SUM(cost) cost, SUM(conversions) conv FROM ads_placements GROUP BY placement`).all();
    const out = [];
    for (const r of rows) {
      if (r.conv > 0) continue;
      const crit = placementCriterion(r.placement, r.type);
      if (!crit) continue;
      const ctr = r.imp ? r.clicks / r.imp : 0, isApp = r.type === 'MOBILE_APPLICATION' || /^mobileapp::/.test(r.placement);
      let why = null;
      if (r.cost >= rc.minCost) why = `tốn ${money(r.cost)}, ${r.clicks} click, 0 chuyển đổi`;
      else if (isApp && r.clicks >= rc.minClicks && ctr >= rc.ctr / 100) why = `ứng dụng có tỷ lệ click ${pct(ctr)} bất thường (thường do bấm nhầm), ${r.clicks} click, 0 chuyển đổi`;
      else if (isApp && JUNK_APP.test(`${r.name} ${r.placement}`) && (r.clicks >= 5 || r.imp >= 1000)) why = `ứng dụng trò chơi/tiện ích ít khả năng ra khách, ${r.imp.toLocaleString('vi-VN')} lượt hiển thị${r.clicks ? `, ${r.clicks} click` : ''}`;
      if (why) out.push({ placement: r.placement, type: r.type, name: r.name || r.placement, channels: r.channels, cost: Math.round(r.cost), clicks: r.clicks, imp: r.imp, crit, why });
    }
    return out.sort((a, b) => b.cost - a.cost || b.imp - a.imp);
  }
  function checkPlacements(rc, now) {
    if (rc.mode === 'off' || !inventoryAt(db, 'placements') || openKind('exclude_placement')) return [];
    const items = placementCandidates(rc).filter((x) => !seen(`pl|${x.placement}`)).slice(0, 50);
    if (!items.length) return [];
    const total = items.reduce((a, x) => a + x.cost, 0);
    const id = propose(rc.mode, { rule: 'placement', kind: 'exclude_placement', campaign_name: 'Cả tài khoản (Display, Video, Performance Max)', params: { items },
      reason: `${items.length} vị trí đặt quảng cáo 30 ngày qua không ra chuyển đổi${total ? `, tổng ${money(total)}` : ''}: ${items.slice(0, 3).map((x) => `"${x.name}"`).join(', ')}${items.length > 3 ? '…' : ''}. Loại trừ ở cấp tài khoản để không chạy vào đó nữa.`,
      dedupe: `pl|${now}` }, now);
    for (const x of items) markSeen(`pl|${x.placement}`, now);
    return id ? [id] : [];
  }

  // ---------- 8. Vùng địa lý ngoài khu vực bán hàng → loại trừ khỏi chiến dịch ----------
  function geoCandidates(rc) {
    const terms = areaTerms(rc.area);
    const active = new Map(activeCampaigns().list.map((c) => [c.campaign_id, c]));
    const rows = db.prepare('SELECT * FROM ads_geo').all();
    const spend = new Map();
    for (const r of rows) spend.set(r.campaign_id, (spend.get(r.campaign_id) || 0) + r.cost);
    const byCamp = new Map();
    for (const r of rows) {
      if (!active.has(r.campaign_id) || r.cost < rc.minCost) continue;
      // Không bao giờ loại trừ cả nước Việt Nam (dữ liệu chỉ có cấp quốc gia)
      if (r.country_id === VN && (r.geo_type === 'Country' || r.geo_id === `geoTargetConstants/${VN}`)) continue;
      const outside = terms.length ? !inArea(r.geo_name, terms) : r.country_id !== VN;
      if (!outside) continue;
      const l = byCamp.get(r.campaign_id) || [];
      l.push({ geo_id: r.geo_id, name: r.geo_name.split(',')[0], full: r.geo_name, cost: Math.round(r.cost), clicks: r.clicks, conv: r.conversions });
      byCamp.set(r.campaign_id, l);
    }
    const out = [];
    for (const [cid, items] of byCamp) {
      const out$ = items.reduce((a, x) => a + x.cost, 0);
      // Phần lớn chi phí "ngoài vùng" → nhiều khả năng Sếp nhập sai khu vực, không đề xuất
      if (out$ > (spend.get(cid) || 0) * 0.6) continue;
      out.push({ campaign_id: cid, campaign_name: active.get(cid).campaign_name, items: items.sort((a, b) => b.cost - a.cost) });
    }
    return out;
  }
  function checkGeo(rc, now) {
    if (rc.mode === 'off' || !inventoryAt(db, 'geo')) return [];
    const ids = [];
    for (const c of geoCandidates(rc)) {
      if (openFor(c.campaign_id, 'exclude_location')) continue;
      const items = c.items.filter((x) => !seen(`geo|${c.campaign_id}|${x.geo_id}`)).slice(0, 20);
      if (!items.length) continue;
      const total = items.reduce((a, x) => a + x.cost, 0), conv = items.reduce((a, x) => a + x.conv, 0);
      const id = propose(rc.mode, { rule: 'geo', kind: 'exclude_location', campaign_id: c.campaign_id, campaign_name: c.campaign_name, params: { items },
        reason: `30 ngày qua tiêu ${money(total)} ở ${items.length} vùng ngoài khu vực bán hàng (${items.slice(0, 4).map((x) => x.name).join(', ')}${items.length > 4 ? '…' : ''})${conv ? `, có ${Math.round(conv * 10) / 10} chuyển đổi` : ', 0 chuyển đổi'}. Loại trừ các vùng này khỏi chiến dịch.`,
        dedupe: `geo|${c.campaign_id}|${now}` }, now);
      for (const x of items) markSeen(`geo|${c.campaign_id}|${x.geo_id}`, now);
      if (id) ids.push(id);
    }
    return ids;
  }

  // ---------- Thực hiện ----------
  const viaApi = () => enabled.ads;
  const scriptReady = () => adsScript.status().connected && adsScript.status().version >= 4;

  async function execute(a) {
    const p = JSON.parse(a.params || '{}');
    if (a.kind === 'pause') return g.setCampaignStatus(a.campaign_id, 'PAUSED');
    if (a.kind === 'enable') return g.setCampaignStatus(a.campaign_id, 'ENABLED');
    if (a.kind === 'device_bid') return g.setDeviceBidModifier(p.device, p.modifier);
    if (a.kind === 'schedule_bid') return g.setAdScheduleBids(p.ranges, p.modifier, owned());
    if (a.kind === 'budget') return g.setCampaignBudget(a.campaign_id, p.amount);
    if (a.kind === 'add_keyword') return g.addKeyword(p.ad_group_id, p.text, p.match_type);
    if (a.kind === 'add_rsa') return g.addResponsiveSearchAd(p.ad_group_id, p);
    if (a.kind === 'exclude_placement') return g.excludePlacements(p.items);
    if (a.kind === 'exclude_location') return g.excludeLocations(a.campaign_id, p.items);
    return { ok: false, message: 'Không rõ hành động' };
  }

  const finish = db.prepare('UPDATE rule_actions SET status = ?, result = ?, done_at = ? WHERE id = ?');
  const owned = () => db.prepare('SELECT campaign_id FROM ads_schedule_owned').all().map((r) => r.campaign_id);
  function markResult(id, ok, message, now = Date.now(), campaigns = null) {
    finish.run(ok ? 'done' : 'failed', String(message || '').slice(0, 500), now, id);
    // Lệnh giao cho Script: kết quả về thì đóng dòng nhật ký (API tự đóng trong google.js)
    const lg = db.prepare("SELECT id FROM ads_change_log WHERE ref = ? AND status = 'pending' AND via = 'script'").get(`rule:${id}`);
    if (lg) clog.end(lg.id, { ok, message }, now);
    // Ghi nhớ chiến dịch Ads Guard đã đặt lịch → lần sau được thay lịch đó
    if (ok && Array.isArray(campaigns)) for (const c of campaigns.slice(0, 500)) db.prepare('INSERT OR REPLACE INTO ads_schedule_owned VALUES (?,?)').run(String(c).slice(0, 30), now);
    const a = db.prepare('SELECT kind, params FROM rule_actions WHERE id = ?').get(id);
    if (a?.kind === 'add_rsa') db.prepare('UPDATE rsa_drafts SET status = ? WHERE action_id = ?').run(ok ? 'done' : 'failed', id);
    if (a?.kind === 'add_keyword' && ok) { const p = JSON.parse(a.params || '{}'); db.prepare('INSERT OR IGNORE INTO ads_keywords VALUES (?,?,?,?)').run(p.ad_group_id, '', normKw(p.text), p.match_type); }
  }

  // Việc Sếp đã tự duyệt trên giao diện (ví dụ đẩy mẫu quảng cáo AI viết) → vào hàng chờ thực hiện ngay
  async function enqueue(a, now = Date.now()) {
    const r = db.prepare(`INSERT INTO rule_actions (rule, kind, campaign_id, campaign_name, params, reason, dedupe, status, auto, notified, created_at, decided_at)
      VALUES (?,?,?,?,?,?,?,'approved',0,1,?,?)`).run(a.rule, a.kind, a.campaign_id || '', a.campaign_name || '', JSON.stringify(a.params || {}), a.reason, a.dedupe, now, now);
    const id = Number(r.lastInsertRowid);
    if (viaApi()) await runApproved();
    const row = db.prepare('SELECT status, result FROM rule_actions WHERE id = ?').get(id);
    return { id, status: row.status, message: row.status === 'approved' ? waitingNote() : row.result || '' };
  }

  async function runApproved() {
    if (!viaApi()) return;
    const rows = db.prepare("SELECT * FROM rule_actions WHERE status = 'approved' AND kind != 'negative' ORDER BY id LIMIT 20").all();
    for (const a of rows) {
      if (!claim(a.id, Date.now(), 'api')) continue; // nơi khác đang chạy lệnh này
      try { const r = await withActor(actorOf(a), () => execute(a)); markResult(a.id, r.ok, r.message, Date.now(), r.campaigns); } catch (e) { markResult(a.id, false, e.message); }
    }
  }

  function waitingNote() {
    if (viaApi()) return '';
    const v = adsScript.status().version;
    if (scriptReady()) return v >= 7 ? 'Google Ads Script sẽ thực hiện trong lần chạy tới (tối đa 1 giờ).'
      : `Google Ads Script sẽ thực hiện trong lần chạy tới. Riêng ${v < 5 ? 'tăng ngân sách, lịch giờ vàng, ' : ''}thêm từ khóa, mẫu quảng cáo, loại trừ vị trí / vùng cần dán lại Script bản 7.`;
    if (adsScript.status().connected) return 'Cần dán lại Google Ads Script bản mới nhất (Kết nối → Google Ads Script) để tự thực hiện.';
    return 'Chưa kết nối Google Ads để tự thực hiện.';
  }

  // actor: { role } của người bấm duyệt (web, Telegram đã khớp nhân viên). Thiếu vai trò thì không duyệt được đề xuất có cấp duyệt.
  async function decide(id, action, now = Date.now(), by = '', actor = null) {
    const a = db.prepare('SELECT * FROM rule_actions WHERE id = ?').get(id);
    if (!a) return { ok: false, message: 'Không tìm thấy đề xuất' };
    if (a.status !== 'pending') return { ok: true, status: a.status, message: 'Đề xuất này đã được xử lý trước đó' };
    if (action === 'reject') {
      db.prepare("UPDATE rule_actions SET status = 'rejected', decided_at = ? WHERE id = ?").run(now, id);
      return { ok: true, status: 'rejected', message: 'Đã bỏ qua đề xuất' };
    }
    if (a.resume_at && a.resume_at <= now) {
      db.prepare("UPDATE rule_actions SET status = 'expired', decided_at = ? WHERE id = ?").run(now, id);
      return { ok: false, status: 'expired', message: 'Đề xuất đã hết hạn (sang ngày mới)' };
    }
    const who = String(by || '').slice(0, 80);
    if (a.level && !canApprove(a.level, actor?.role)) {
      return { ok: false, status: 'pending', level: a.level, message: `Đề xuất này cần ${levelText(a.level).toLowerCase()}${actor?.role ? '' : ' — hãy duyệt trên web, hoặc gắn tài khoản Telegram của bạn ở trang Nhân viên'}.` };
    }
    if (a.need2) {
      if (!a.approved1_by) {
        if (!who) return { ok: false, status: 'pending', message: 'Thay đổi lớn: cần biết ai duyệt — hãy duyệt trên trang Tối ưu hoặc Telegram.' };
        db.prepare('UPDATE rule_actions SET approved1_by = ?, approved1_at = ? WHERE id = ?').run(who, now, id);
        return { ok: true, status: 'pending', step: 1, message: `Đã duyệt bước 1${who ? ` (${who})` : ''}. Thay đổi lớn: cần thêm 1 người khác duyệt nữa mới thực hiện.` };
      }
      if (!who || who === a.approved1_by) return { ok: false, status: 'pending', step: 1, message: `Thay đổi lớn: cần một người KHÁC ${a.approved1_by} duyệt bước 2.` };
    }
    db.prepare("UPDATE rule_actions SET status = 'approved', decided_at = ?, decided_by = ? WHERE id = ?").run(now, (a.need2 ? `${a.approved1_by} + ${who}` : who).slice(0, 160) || null, id);
    if (a.kind === 'negative') { flushNegatives(now); onNegatives(); const r = db.prepare('SELECT result FROM rule_actions WHERE id = ?').get(id); return { ok: true, status: 'done', message: r.result }; }
    if (viaApi()) {
      await runApproved();
      const r = db.prepare('SELECT status, result FROM rule_actions WHERE id = ?').get(id);
      return { ok: r.status === 'done', status: r.status, message: r.result || '' };
    }
    return { ok: true, status: 'approved', message: `Đã duyệt. ${waitingNote()}` };
  }

  // Sau khi quy tắc tự tạm dừng, chiến dịch có bị đổi trạng thái bằng tay không (qua app hoặc trên Google Ads)?
  function changedByHandSince(a) {
    const since = (a.done_at || a.decided_at || a.created_at) + 60_000; // bỏ qua chính lệnh tạm dừng vừa ghi nhận
    const inApp = db.prepare("SELECT 1 FROM ads_change_log WHERE campaign_id = ? AND kind = 'status' AND status = 'done' AND created_at > ? AND COALESCE(ref, '') != ?")
      .get(String(a.campaign_id || ''), since, `rule:${a.id}`);
    if (inApp) return true;
    try { // lịch sử thay đổi Google (Script bản 8 / API) — bảng có thể chưa có
      return !!db.prepare("SELECT 1 FROM ads_changes WHERE campaign_id = ? AND kind = 'status' AND at > ? AND COALESCE(client, '') NOT IN ('GOOGLE_ADS_API', 'GOOGLE_ADS_SCRIPTS')")
        .get(String(a.campaign_id || ''), since);
    } catch { return false; }
  }

  // Hết ngày: đề xuất "tạm dừng đến hết ngày" chưa duyệt thì hết hạn; chiến dịch đã tạm dừng thì tự bật lại
  // (trừ khi có người đổi trạng thái chiến dịch bằng tay sau đó)
  function housekeeping(now) {
    // Lệnh đã giao (Script / API đang giữ chỗ) thì KHÔNG cho hết hạn: kết quả về muộn vẫn phải ghi 'done' để còn tự bật lại.
    // Hết thời gian giữ chỗ mà chưa báo kết quả mới cho hết hạn.
    db.prepare(`UPDATE rule_actions SET status = 'expired' WHERE kind = 'pause' AND resume_at IS NOT NULL AND resume_at <= ?
      AND (status = 'pending' OR (status = 'approved' AND (claimed_at IS NULL
        OR claimed_at < ? - CASE WHEN claimed_by = 'script' THEN ${LEASE.script} ELSE ${LEASE.api} END)))`).run(now, now);
    db.prepare("UPDATE rule_actions SET status = 'expired' WHERE status = 'pending' AND created_at < ?").run(now - 7 * DAY);
    const due = db.prepare("SELECT * FROM rule_actions WHERE kind = 'pause' AND status = 'done' AND resume_at IS NOT NULL AND resume_at <= ?").all(now);
    for (const a of due) {
      db.prepare('UPDATE rule_actions SET resume_at = NULL WHERE id = ?').run(a.id);
      if (changedByHandSince(a)) continue; // có người đổi trạng thái chiến dịch sau lần tự tạm dừng → tôn trọng, không tự bật lại
      const why = a.rule === 'surge' ? `Bật lại sau ${JSON.parse(a.params || '{}').hours || ''} giờ tạm dừng khẩn cấp (click ảo / chi tiêu tăng đột biến)`.replace('  ', ' ')
        : `Bật lại sau khi tạm dừng vì tiêu vượt ngân sách hôm ${vnDate(a.created_at).split('-').reverse().join('/')}`;
      insert.run('resume', 'enable', a.campaign_id, a.campaign_name, '{}', why,
        `resume|${a.id}`, 'approved', 1, now, now, null);
    }
  }

  // ---------- 9. Cụm từ tìm kiếm lãng phí → phủ định khớp chính xác ----------
  function checkWaste(rc, now) {
    if (rc.mode === 'off') return [];
    const wt = wastedTerms(db, 30);
    const by = new Map();
    for (const t of wt.terms.filter((x) => x.cost >= rc.minCost || x.junk).slice(0, rc.maxItems)) {
      if (db.prepare("SELECT 1 FROM rule_actions WHERE kind = 'negative' AND status IN ('pending','approved') AND params LIKE ?").get(`%${JSON.stringify(t.term).slice(1, -1)}%`)) continue;
      const g = by.get(t.campaign_id) || { name: t.campaign_name, items: [] }; g.items.push({ text: t.term, cost: Math.round(t.cost), clicks: t.clicks, reason: t.reason }); by.set(t.campaign_id, g);
    }
    const ids = [];
    for (const [cid, g] of by) {
      const total = g.items.reduce((a, x) => a + x.cost, 0);
      const id = propose(rc.mode, { rule: 'waste', kind: 'negative', campaign_id: cid, campaign_name: g.name, params: { items: g.items },
        reason: `${g.items.length} cụm từ khách gõ tìm tốn ${money(total)} trong 30 ngày mà 0 chuyển đổi. Thêm làm từ khóa phủ định (khớp chính xác) để không tốn tiền tiếp.`,
        dedupe: `waste|${cid}|${g.items.map((x) => x.text).sort().join('|').slice(0, 300)}` }, now);
      if (id) ids.push(id);
    }
    return ids;
  }
  // Phủ định đã duyệt → đưa vào hàng chờ phủ định (API / Script đẩy lên như phủ định thêm tay)
  function flushNegatives(now = Date.now()) {
    for (const a of db.prepare("SELECT * FROM rule_actions WHERE kind = 'negative' AND status = 'approved'").all()) {
      const items = JSON.parse(a.params || '{}').items || [];
      const ins = db.prepare("INSERT OR IGNORE INTO neg_queue (campaign_id, campaign_name, text, match_type, status, created_at) VALUES (?,?,?,'EXACT','approved',?)");
      let n = 0; for (const x of items) n += ins.run(a.campaign_id, a.campaign_name, x.text, now).changes;
      finish.run('done', `Đã đưa ${n} từ phủ định vào hàng chờ — ${viaApi() ? 'đẩy lên Google Ads ngay' : 'Google Ads Script đẩy lên trong lần chạy tới'}`, now, a.id);
    }
  }

  // ---------- Tự hoàn tác: tăng ngân sách xong mà CPA xấu đi / doanh thu không tăng → trả về ngân sách cũ ----------
  function windowStats(cid, from, to) {
    const r = db.prepare('SELECT COUNT(DISTINCT date) d, COALESCE(SUM(cost),0) cost, COALESCE(SUM(conversions),0) conv FROM ads_daily WHERE campaign_id = ? AND date BETWEEN ? AND ?').get(cid, from, to);
    const t0 = Date.parse(from + 'T00:00:00+07:00'), t1 = Date.parse(to + 'T00:00:00+07:00') + DAY;
    const w = db.prepare(`SELECT COALESCE(SUM(l.value),0) v FROM leads l JOIN gclid_map m ON m.gclid = l.gclid
      WHERE m.campaign_id = ? AND l.status = 'won' AND l.created_at >= ? AND l.created_at < ?`).get(cid, t0, t1).v;
    return { ...r, revenue: w, cpa: r.conv ? r.cost / r.conv : null, roas: r.cost ? w / r.cost : 0 };
  }
  function checkRollback(rc, now) {
    if (rc.mode === 'off') return [];
    const ids = [];
    const latest = db.prepare('SELECT MAX(date) d FROM ads_daily').get().d;
    const rows = db.prepare("SELECT * FROM rule_actions WHERE kind = 'budget' AND status = 'done' AND rule != 'rollback' AND review IS NULL AND done_at >= ? AND done_at <= ?")
      .all(now - 30 * DAY, now - (rc.days + 1) * DAY);
    for (const a of rows) {
      const p = JSON.parse(a.params || '{}');
      const doneDay = vnDate(a.done_at);
      const beforeFrom = vnDate(a.done_at - 7 * DAY), beforeTo = vnDate(a.done_at - DAY);
      const afterFrom = vnDate(a.done_at + DAY), afterTo = vnDate(a.done_at + rc.days * DAY);
      if (!latest || latest < afterTo) continue; // chưa đủ số liệu sau thay đổi
      const b = windowStats(a.campaign_id, beforeFrom, beforeTo), af = windowStats(a.campaign_id, afterFrom, afterTo);
      let verdict = 'ok', why = '';
      if (!b.conv || b.conv < 3 || !af.d) verdict = 'unknown';
      else {
        const cpaWorse = af.cpa == null ? af.cost >= b.cpa * 2 : af.cpa > b.cpa * (1 + rc.worse / 100);
        const revUp = b.revenue > 0 ? af.roas >= b.roas : af.revenue > 0;
        if (cpaWorse && !revUp) {
          verdict = 'worse';
          why = af.cpa == null ? `${rc.days} ngày sau khi tăng ngân sách (${doneDay.split('-').reverse().join('/')}) tiêu ${money(af.cost)} mà 0 chuyển đổi (trước đó CPA ${money(b.cpa)})`
            : `CPA ${rc.days} ngày sau khi tăng ngân sách tăng từ ${money(b.cpa)} lên ${money(af.cpa)} (+${pct(af.cpa / b.cpa - 1)}, ngưỡng ${rc.worse}%)${b.revenue > 0 ? ` và ROAS giảm ${b.roas.toFixed(1)} → ${af.roas.toFixed(1)}` : ''}`;
        }
      }
      db.prepare('UPDATE rule_actions SET review = ? WHERE id = ?').run(JSON.stringify({ at: now, verdict, before: { cost: b.cost, conv: b.conv, cpa: b.cpa, roas: b.roas }, after: { cost: af.cost, conv: af.conv, cpa: af.cpa, roas: af.roas } }), a.id);
      if (verdict !== 'worse') continue;
      const cur = db.prepare('SELECT budget FROM ads_daily WHERE campaign_id = ? AND date = ?').get(a.campaign_id, latest)?.budget;
      if (cur != null && Math.abs(cur - p.amount) > 1000) continue; // ngân sách đã bị đổi tay sau đó → không đụng
      if (openFor(a.campaign_id, 'budget')) continue;
      const id = propose(rc.mode, { rule: 'rollback', kind: 'budget', campaign_id: a.campaign_id, campaign_name: a.campaign_name, params: { amount: p.from, from: p.amount, undo: a.id },
        reason: `${why}. Trả ngân sách về ${money(p.from)}/ngày như trước.`, dedupe: `rollback|${a.id}` }, now);
      if (id) ids.push(id);
    }
    return ids;
  }

  async function tick(now = Date.now()) {
    housekeeping(now);
    const rc = getCfg();
    const goldenOn = rc.golden.mode !== 'off';
    const ids = [...checkSurge(rc.surge, now), ...checkCpa(rc.cpa, now), ...checkOverspend(rc.overspend, now), ...checkFraud(rc.fraud, now, goldenOn),
      ...checkScale(rc.scale, rc.cpa, now), ...checkGolden(rc.golden, rc.fraud, now),
      ...checkHarvest(rc.harvest, now), ...checkPlacements(rc.placement, now), ...checkGeo(rc.geo, now), ...checkWaste(rc.waste, now),
      ...checkRollback(rc.rollback, now)];
    flushNegatives(now); onNegatives();
    await runApproved();
    return ids;
  }

  // ---------- Cho Google Ads Script ----------
  // filter: Script bản cũ chưa làm được loại lệnh này → không giữ chỗ, để lại chờ
  function scriptQueue({ filter = () => true, now = Date.now() } = {}) {
    const out = [];
    for (const a of db.prepare("SELECT * FROM rule_actions WHERE status = 'approved' AND kind != 'negative' ORDER BY id LIMIT 50").all()) {
      const p = JSON.parse(a.params || '{}');
      if (!filter({ ...a, params: p }) || !claim(a.id, now, 'script')) continue;
      if (LOGGED.includes(a.kind)) {
        db.prepare("UPDATE ads_change_log SET status = 'failed', result = 'Script không báo kết quả — giao lại', done_at = ? WHERE ref = ? AND status = 'pending'").run(now, `rule:${a.id}`);
        clog.begin({ kind: a.kind === 'budget' ? 'budget' : 'status', campaignId: a.campaign_id, campaignName: a.campaign_name, via: 'script',
          after: a.kind === 'budget' ? { amount: Math.round(Number(p.amount) || 0) } : { status: a.kind === 'pause' ? 'PAUSED' : 'ENABLED' }, ...actorOf(a) }, now);
      }
      out.push({ id: a.id, kind: a.kind, campaign_id: a.campaign_id, params: a.kind === 'schedule_bid' ? { ...p, owned: owned() } : p });
    }
    return out;
  }

  function list() {
    const parse = (a) => ({ ...a, params: JSON.parse(a.params || '{}'), impact: a.impact ? JSON.parse(a.impact) : null, review: a.review ? JSON.parse(a.review) : null });
    return {
      config: getCfg(), modes: MODES, note: waitingNote(), viaApi: viaApi(), scriptReady: scriptReady(),
      pending: db.prepare("SELECT * FROM rule_actions WHERE status IN ('pending','approved') ORDER BY id DESC").all().map(parse),
      history: db.prepare("SELECT * FROM rule_actions WHERE status NOT IN ('pending','approved') ORDER BY COALESCE(done_at, decided_at, created_at) DESC LIMIT 50").all().map(parse),
      autoToday: db.prepare(`SELECT COUNT(*) n FROM rule_actions WHERE auto = 1 AND rule != 'resume' AND created_at >= ?`).get(dayStart(Date.now())).n,
      fraud: (() => { const s = fraudStats(getCfg().fraud.days, Date.now()); return { n: s.n, bad: s.bad, rate: s.rate }; })(),
      inventory: Object.fromEntries(db.prepare('SELECT kind, at FROM inventory_meta').all().map((r) => [r.kind, r.at])),
      scriptVersion: adsScript.status().version,
      campaigns: activeCampaigns().list.map((c) => ({ campaign_id: c.campaign_id, campaign_name: c.campaign_name, budget: c.budget })),
    };
  }

  function saveConfig(body) {
    const cur = getCfg();
    settings.set({ rules: JSON.stringify({ ...cur, ...validateRules(body) }) });
    return getCfg();
  }

  // Đề xuất chờ Sếp duyệt (không tự làm), dùng cho các trang phân tích
  const suggest = (a, now = Date.now()) => propose('suggest', a, now);
  // Mô phỏng tay (trang Tối ưu): "nếu dừng / đổi ngân sách chiến dịch này thì sao?"
  function whatIf({ kind, campaign_id, amount } = {}, now = Date.now()) {
    if (!['pause', 'budget'].includes(kind)) throw new Error('Chỉ mô phỏng được tạm dừng hoặc đổi ngân sách');
    const latest = db.prepare('SELECT MAX(date) d FROM ads_daily').get().d;
    const c = latest && db.prepare('SELECT campaign_id, campaign_name, budget FROM ads_daily WHERE date = ? AND campaign_id = ?').get(latest, String(campaign_id || ''));
    if (!c) throw new Error('Không tìm thấy chiến dịch');
    const params = kind === 'budget' ? { amount: Number(amount) || 0, from: c.budget } : {};
    if (kind === 'budget' && !(params.amount > 0)) throw new Error('Nhập ngân sách mới');
    const a = { kind, campaign_id: c.campaign_id, campaign_name: c.campaign_name, params };
    const impact = simulate(a, now);
    const big = bigReason(a, impact), level = levelFor(a, readMatrix(settings));
    return { campaign: c.campaign_name, params, impact, big, level, levelText: level ? `cần ${levelText(level).toLowerCase()}` : null };
  }
  return { tick, decide, list, whatIf, levelOf: (a) => levelFor(a, readMatrix(settings)), simulate, saveConfig, scriptQueue, markResult, runApproved, enqueue, suggest, waitingNote, viaApi, config: getCfg,
    placementCandidates: () => placementCandidates(getCfg().placement), geoCandidates: () => geoCandidates(getCfg().geo) };
}
