// 55. Audit tài khoản Google Ads của khách TIỀM NĂNG (chưa là khách): Sếp tải các báo cáo CSV từ tài khoản của họ
// (Chiến dịch, Từ khóa, Cụm từ tìm kiếm — tiếng Anh hoặc tiếng Việt), hệ thống chấm điểm, tính tiền lãng phí và cách sửa,
// rồi tạo trang báo cáo có thương hiệu agency (in / lưu PDF) gửi cho khách để chốt hợp đồng.
// Chỉ lưu kết quả tổng hợp (không lưu file gốc).
import crypto from 'node:crypto';
import { decodeFile } from './competitors.js';
import { junkOf } from './terms.js';
import { autoChecks, scoreChecks, actionPlan, cleanAnswers, CHECKS, AREAS } from './auditcheck.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (v, d = 0) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: d }).format(v || 0);
const money = (v) => `${nf(Math.round(v || 0))} ₫`;
const pct = (v) => (v == null ? '–' : `${nf(v * 100, v < 0.1 ? 1 : 0)}%`);

export function splitLine(line, sep) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true;
    else if (c === sep) { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out.map((x) => x.trim());
}

// Số kiểu Google Ads xuất: "1,234,567", "1.234.567", "12,5", "1,234.50", "₫1,000", "--", "45,6%"
export function parseNum(v) {
  let s = String(v ?? '').replace(/[₫$€\s%]|VND|đ/gi, '');
  if (!s || /^[-–—]+$/.test(s) || /^(n\/?a|--)$/i.test(s)) return null;
  if (/^<\s*10/.test(String(v))) return 5;
  if (/^>\s*90/.test(String(v))) return 95;
  s = s.replace(/^[<>]/, '');
  const lc = s.lastIndexOf(','), ld = s.lastIndexOf('.');
  if (lc >= 0 && ld >= 0) s = lc > ld ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (lc >= 0) s = /^-?\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
  else if (ld >= 0 && /^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// Cột → khóa. Thứ tự quan trọng: cột cụ thể trước cột chung.
const COLS = [
  ['term', /^(search term|cụm từ tìm kiếm|truy vấn tìm kiếm)$/i],
  ['keyword', /^(keyword|search keyword|từ khóa|từ khoá|từ khóa tìm kiếm|từ khoá tìm kiếm)$/i],
  ['match', /^(match type|search keyword match type|keyword match type|loại so khớp|loại so khớp từ khóa)$/i],
  ['campaign', /^(campaign|chiến dịch)$/i],
  ['ad_group', /^(ad group|nhóm quảng cáo)$/i],
  ['lost_budget', /lost is \(budget\)|lost.*budget|bị mất.*ngân sách/i],
  ['lost_rank', /lost is \(rank\)|lost.*rank|bị mất.*(xếp hạng|thứ hạng)/i],
  ['is', /^(search impr\. share|search impression share|tỷ lệ hiển thị trên mạng tìm kiếm|tỷ lệ hiển thị tìm kiếm)$/i],
  ['qs', /^(quality score|điểm chất lượng)$/i],
  ['conv_value', /^(conv\. value|conversion value|all conv\. value|giá trị chuyển đổi|giá trị chuyển đổi \(tất cả\))$/i],
  ['conv', /^(conversions|conv\.|chuyển đổi|lượt chuyển đổi|số lượt chuyển đổi)$/i],
  ['cost', /^(cost|chi phí)$/i],
  ['clicks', /^(clicks|lượt nhấp|số lượt nhấp|nhấp chuột)$/i],
  ['impr', /^(impr\.|impressions|lượt hiển thị|số lần hiển thị)$/i],
  ['budget', /^(budget|ngân sách)$/i],
  ['type', /^(campaign type|loại chiến dịch)$/i],
];
const NUM = new Set(['cost', 'clicks', 'impr', 'conv', 'conv_value', 'qs', 'is', 'lost_budget', 'lost_rank', 'budget']);
const PCT = new Set(['is', 'lost_budget', 'lost_rank']);

// Đọc 1 file báo cáo → { kind: campaigns | keywords | terms, rows }
export function parseReport(text) {
  const lines = String(text).split(/\r?\n/).filter((l) => l.trim());
  const isHead = (l) => { const sep = l.includes('\t') ? '\t' : l.split(';').length > l.split(',').length ? ';' : ','; const h = splitLine(l, sep); return h.some((x) => /^(cost|chi phí)$/i.test(x)) && h.some((x) => /^(campaign|chiến dịch|keyword|từ kh[oó]a|search term|cụm từ tìm kiếm|search keyword|từ kh[oó]a tìm kiếm)$/i.test(x)); };
  const hi = lines.slice(0, 15).findIndex(isHead);
  if (hi < 0) throw new Error('Không nhận ra file. Cần báo cáo Chiến dịch, Từ khóa hoặc Cụm từ tìm kiếm (CSV) có cột Chi phí.');
  const sep = lines[hi].includes('\t') ? '\t' : lines[hi].split(';').length > lines[hi].split(',').length ? ';' : ',';
  const head = splitLine(lines[hi], sep), idx = {};
  head.forEach((h, i) => { const c = COLS.find(([k, re]) => idx[k] === undefined && re.test(h)); if (c) idx[c[0]] = i; });
  const kind = idx.term !== undefined ? 'terms' : idx.keyword !== undefined ? 'keywords' : idx.campaign !== undefined ? 'campaigns' : null;
  if (!kind) throw new Error('File thiếu cột Chiến dịch / Từ khóa / Cụm từ tìm kiếm.');
  const rows = [];
  for (const l of lines.slice(hi + 1)) {
    const c = splitLine(l, sep);
    if (/^(total|tổng)/i.test(c[0] || '') || c.every((x) => !x)) continue;
    const r = {};
    for (const [k, i] of Object.entries(idx)) {
      if (NUM.has(k)) { const n = parseNum(c[i]); r[k] = n == null ? null : PCT.has(k) ? Math.round((n > 1 || String(c[i]).includes('%') ? n / 100 : n) * 1e4) / 1e4 : n; }
      else {
        const raw = c[i] || '';
        if (k === 'keyword' && idx.match === undefined) r.match = /^\[.*\]$/.test(raw) ? 'exact' : /^".*"$/.test(raw) ? 'phrase' : 'broad';
        r[k] = raw.replace(/^\[|\]$|^"|"$/g, '').slice(0, 200);
      }
    }
    const name = r[kind === 'terms' ? 'term' : kind === 'keywords' ? 'keyword' : 'campaign'];
    if (!name || /^(total|tổng)/i.test(name)) continue;
    for (const k of ['cost', 'clicks', 'impr', 'conv', 'conv_value']) r[k] = r[k] || 0;
    rows.push(r);
  }
  if (!rows.length) throw new Error('File không có dòng dữ liệu nào.');
  return { kind, rows };
}

const matchOf = (m) => { const s = String(m || '').toLowerCase(); return /exact|chính xác/.test(s) ? 'exact' : /phrase|cụm từ/.test(s) ? 'phrase' : /broad|rộng/.test(s) ? 'broad' : ''; };
const MATCH = { broad: 'Đối sánh rộng', phrase: 'Đối sánh cụm từ', exact: 'Đối sánh chính xác' };
const sum = (a, k) => a.reduce((s, r) => s + (r[k] || 0), 0);

// Phân tích: trả điểm, tổng quan, các phát hiện (mức độ, tiền ảnh hưởng/tháng, cách sửa)
export function analyze({ campaigns = [], keywords = [], terms = [] }, { days = 30, answers = {}, known = {}, hasPmax = null } = {}) {
  const base = campaigns.length ? campaigns : keywords.length ? keywords : terms;
  const cost = sum(base, 'cost'), conv = sum(base, 'conv'), clicks = sum(base, 'clicks'), impr = sum(base, 'impr'), value = sum(base, 'conv_value');
  const cpa = conv > 0 ? cost / conv : null, perMonth = 30 / Math.max(1, days);
  // Ngưỡng "tốn tiền không ra đơn": 1,5× CPA, hoặc 3% chi phí nếu chưa có chuyển đổi nào
  const limit = cpa ? cpa * 1.5 : Math.max(cost * 0.03, 1);
  const findings = [];
  const add = (f) => findings.push({ ...f, monthly: Math.round((f.waste || 0) * perMonth) });

  if (!conv) add({ sev: 'high', area: 'Đo lường', title: 'Không ghi nhận chuyển đổi nào', detail: `Đã chi ${money(cost)} nhưng tài khoản không có chuyển đổi — Google không biết khách nào là khách thật để tối ưu, mọi chiến lược giá thầu thông minh đều "mù".`, fix: 'Cài theo dõi chuyển đổi (form, cuộc gọi, Zalo) và nhập lead chất lượng về Google Ads.' });

  if (terms.length) {
    const bad = terms.filter((t) => !t.conv && (t.cost >= limit || (junkOf(String(t.term).toLowerCase()) && t.cost > 0))).sort((a, b) => b.cost - a.cost);
    const w = sum(bad, 'cost');
    if (bad.length) add({ sev: w > cost * 0.1 ? 'high' : 'med', area: 'Cụm từ tìm kiếm', title: `${bad.length} cụm từ tìm kiếm tốn tiền không ra đơn`, waste: w,
      detail: `Tổng ${money(w)} (${pct(cost ? w / cost : 0)} chi phí) cho các tìm kiếm không mang lại chuyển đổi hoặc không có ý định mua.`, fix: 'Thêm làm từ khóa phủ định, rà soát hằng tuần.',
      items: bad.slice(0, 15).map((t) => ({ name: t.term, cost: t.cost, clicks: t.clicks, note: junkOf(String(t.term).toLowerCase()) ? `chứa "${junkOf(String(t.term).toLowerCase())}"` : '0 chuyển đổi' })) });
  }
  if (keywords.length) {
    const bad = keywords.filter((k) => !k.conv && k.cost >= limit).sort((a, b) => b.cost - a.cost);
    const w = sum(bad, 'cost');
    if (bad.length) add({ sev: w > cost * 0.1 ? 'high' : 'med', area: 'Từ khóa', title: `${bad.length} từ khóa tiêu tiền mà chưa ra chuyển đổi`, waste: w,
      detail: `${money(w)} dồn vào từ khóa vượt ${cpa ? '1,5 lần chi phí mỗi chuyển đổi trung bình' : 'mức chi hợp lý'} mà chưa có kết quả.`, fix: 'Tạm dừng hoặc hạ giá thầu, tách nhóm quảng cáo, viết lại quảng cáo sát ý định tìm kiếm.',
      items: bad.slice(0, 15).map((k) => ({ name: k.keyword, cost: k.cost, clicks: k.clicks, note: [MATCH[matchOf(k.match)], k.qs ? `QS ${k.qs}` : ''].filter(Boolean).join(' · ') })) });
    const withQs = keywords.filter((k) => k.qs != null && k.cost > 0);
    if (withQs.length >= 3) {
      const low = withQs.filter((k) => k.qs <= 4), lc = sum(low, 'cost'), tc = sum(withQs, 'cost');
      const avgQs = withQs.reduce((s, k) => s + k.qs * k.cost, 0) / Math.max(1, tc);
      if (low.length && lc > tc * 0.15) add({ sev: lc > tc * 0.4 ? 'high' : 'med', area: 'Điểm chất lượng', title: `${pct(lc / tc)} chi phí vào từ khóa điểm chất lượng thấp (≤ 4/10)`, waste: lc * 0.25,
        detail: `Điểm chất lượng trung bình (theo chi phí) ${nf(avgQs, 1)}/10. Điểm thấp làm giá mỗi click cao hơn khoảng 25–60% so với đối thủ cùng vị trí.`, fix: 'Tách nhóm quảng cáo theo cụm ý định, viết tiêu đề chứa từ khóa, cải thiện trang đích (tốc độ, nội dung khớp).',
        items: low.sort((a, b) => b.cost - a.cost).slice(0, 10).map((k) => ({ name: k.keyword, cost: k.cost, clicks: k.clicks, note: `QS ${k.qs}` })) });
    }
    const byM = {}; for (const k of keywords) { const m = matchOf(k.match); if (m) byM[m] = (byM[m] || 0) + k.cost; }
    const mc = Object.values(byM).reduce((a, b) => a + b, 0);
    if (mc > 0 && (byM.broad || 0) / mc > 0.6 && !terms.length) add({ sev: 'med', area: 'Loại đối sánh', title: `${pct(byM.broad / mc)} chi phí chạy đối sánh rộng`, detail: 'Đối sánh rộng dễ hiển thị cho tìm kiếm không liên quan, nhất là khi chưa có đủ dữ liệu chuyển đổi.', fix: 'Chuyển từ khóa chủ lực sang cụm từ / chính xác, chỉ giữ rộng khi đã có Smart Bidding với chuyển đổi chuẩn.' });
  }
  if (campaigns.length) {
    const byBudget = campaigns.filter((c) => c.lost_budget != null && c.lost_budget >= 0.2 && c.conv > 0 && (!cpa || c.cost / c.conv <= cpa));
    if (byBudget.length) add({ sev: 'opp', area: 'Ngân sách', title: `${byBudget.length} chiến dịch hiệu quả đang bị giới hạn ngân sách`, opportunity: true,
      detail: 'Những chiến dịch này có chi phí mỗi chuyển đổi tốt nhưng mất nhiều lượt hiển thị vì hết ngân sách — dời tiền từ phần lãng phí sang đây sẽ ra thêm khách.', fix: 'Tăng ngân sách dần 20–30%/lần hoặc chuyển ngân sách từ chiến dịch kém.',
      items: byBudget.map((c) => ({ name: c.campaign, cost: c.cost, clicks: c.clicks, note: `mất ${pct(c.lost_budget)} hiển thị do ngân sách · ${money(c.cost / c.conv)}/chuyển đổi` })) });
    const byRank = campaigns.filter((c) => c.lost_rank != null && c.lost_rank >= 0.5 && c.cost > cost * 0.05);
    if (byRank.length) add({ sev: 'med', area: 'Xếp hạng', title: `${byRank.length} chiến dịch mất hơn nửa lượt hiển thị do xếp hạng`, detail: 'Đối thủ đang thắng đấu giá — thường do điểm chất lượng thấp hoặc giá thầu chưa hợp lý.', fix: 'Cải thiện quảng cáo & trang đích trước khi tăng giá thầu.',
      items: byRank.map((c) => ({ name: c.campaign, cost: c.cost, clicks: c.clicks, note: `mất ${pct(c.lost_rank)} do xếp hạng` })) });
    if (cpa) {
      const poor = campaigns.filter((c) => c.cost > cost * 0.05 && (!c.conv || c.cost / c.conv > cpa * 2)).sort((a, b) => b.cost - a.cost);
      const w = poor.reduce((s, c) => s + (c.conv ? c.cost - c.conv * cpa : c.cost), 0);
      if (poor.length) add({ sev: 'high', area: 'Chiến dịch', title: `${poor.length} chiến dịch có chi phí mỗi chuyển đổi gấp đôi trung bình`, waste: w,
        detail: `Nếu đưa các chiến dịch này về mức trung bình (${money(cpa)}/chuyển đổi) sẽ tiết kiệm khoảng ${money(w)}.`, fix: 'Thu hẹp từ khóa, thêm phủ định, điều chỉnh giờ/thiết bị/khu vực, hoặc gộp vào chiến dịch tốt.',
        items: poor.map((c) => ({ name: c.campaign, cost: c.cost, clicks: c.clicks, note: c.conv ? `${money(c.cost / c.conv)}/chuyển đổi` : '0 chuyển đổi' })) });
    }
  }
  const ctr = impr ? clicks / impr : null;
  if (ctr != null && impr > 1000 && ctr < 0.03) add({ sev: 'med', area: 'Quảng cáo', title: `Tỉ lệ click thấp (${pct(ctr)})`, detail: 'Quảng cáo trên mạng tìm kiếm tốt thường đạt 5–10%. CTR thấp kéo điểm chất lượng xuống và đẩy giá click lên.', fix: 'Viết lại quảng cáo: tiêu đề chứa từ khóa, ưu đãi rõ, thêm tiện ích (sitelink, cuộc gọi, giá).' });

  // Gộp tiền lãng phí (không cộng trùng: lấy lớn nhất giữa cụm từ / từ khóa / chiến dịch + phần QS)
  const W = (a) => findings.find((f) => f.area === a)?.waste || 0;
  const waste = Math.min(cost * 0.6, Math.max(W('Cụm từ tìm kiếm'), W('Từ khóa'), W('Chiến dịch')) + W('Điểm chất lượng'));
  let score = 100;
  for (const f of findings) score -= f.sev === 'high' ? 12 : f.sev === 'med' ? 6 : 0;
  score -= Math.round(Math.min(30, cost ? (waste / cost) * 80 : 0));
  score = Math.max(10, Math.min(100, score));
  const order = { high: 0, med: 1, opp: 2 };
  findings.sort((a, b) => order[a.sev] - order[b.sev] || (b.waste || 0) - (a.waste || 0));
  // F3.4 Checklist chuyên gia: số liệu tự chấm > dữ liệu khách đã kết nối > câu trả lời của chuyên viên
  const base0 = { totals: { cost, conv, clicks, impr, ctr: impr ? clicks / impr : null, cpa }, findings, days };
  const checks = scoreChecks({ answers: cleanAnswers(answers), auto: { ...known, ...autoChecks({ campaigns, keywords, terms }, base0) },
    hasPmax: hasPmax ?? (campaigns.some((c) => /performance|pmax/i.test(String(c.type || ''))) || null) });
  const dataScore = score;
  if (checks.score != null) score = Math.max(10, Math.round((dataScore + checks.score) / 2));
  const plan = actionPlan(checks, findings.map((f) => ({ ...f, monthly: Math.round((f.waste || 0) * perMonth) })));
  return { dataScore, checks, plan, score, grade: score >= 80 ? 'Tốt' : score >= 60 ? 'Khá — còn chỗ tối ưu' : score >= 40 ? 'Lãng phí nhiều' : 'Lãng phí nghiêm trọng',
    totals: { cost, conv, clicks, impr, value, cpa, ctr, campaigns: campaigns.length, keywords: keywords.length, terms: terms.length },
    waste, wasteMonthly: Math.round(waste * perMonth), wastePct: cost ? waste / cost : 0, extraConv: cpa ? Math.round((waste * perMonth) / cpa) : null, days, findings };
}

// F3.4 Audit khách đã kết nối (vd tài khoản mới vừa liên kết MCC): lấy số liệu từ dữ liệu đã đồng bộ của khách hàng đó
// + tự trả lời các điểm checklist từ soát cài đặt, PMax, thử nghiệm mẫu quảng cáo, chặn IP, nhập chuyển đổi.
export function dataFromWorkspace(ws, days = 30, now = Date.now()) {
  const db = ws.db, from = new Date(now + 7 * 3600_000 - days * 86_400_000).toISOString().slice(0, 10);
  const safe = (f, d) => { try { return f(); } catch { return d; } };
  const isMap = new Map(safe(() => db.prepare(`SELECT campaign_id, SUM(budget_lost * impressions) / NULLIF(SUM(impressions), 0) lb, SUM(rank_lost * impressions) / NULLIF(SUM(impressions), 0) lr
    FROM ads_is_daily WHERE date >= ? GROUP BY campaign_id`).all(from), []).map((r) => [r.campaign_id, r]));
  const campaigns = safe(() => db.prepare(`SELECT campaign_id, MAX(campaign_name) campaign, MAX(channel) type, SUM(cost) cost, SUM(clicks) clicks, SUM(impressions) impr, SUM(conversions) conv,
    SUM(conv_value) conv_value FROM ads_daily WHERE date >= ? GROUP BY campaign_id HAVING SUM(cost) > 0`).all(from), [])
    .map((c) => ({ ...c, lost_budget: isMap.get(c.campaign_id)?.lb ?? null, lost_rank: isMap.get(c.campaign_id)?.lr ?? null }));
  const qd = safe(() => db.prepare('SELECT MAX(date) d FROM qs_daily').get().d, null);
  const keywords = qd ? safe(() => db.prepare(`SELECT keyword, match_type match, campaign_name campaign, ad_group_name ad_group, qs, cost, clicks, impressions impr, conversions conv
    FROM qs_daily WHERE date = ? AND cost > 0`).all(qd), []) : [];
  const terms = safe(() => db.prepare(`SELECT term, MAX(campaign_name) campaign, SUM(cost) cost, SUM(clicks) clicks, SUM(impressions) impr, SUM(conversions) conv
    FROM search_terms_daily WHERE date >= ? GROUP BY term HAVING SUM(cost) > 0 ORDER BY SUM(cost) DESC LIMIT 5000`).all(from), []);
  const known = {}, k = (key, ok, note) => { known[key] = { status: ok ? 'pass' : 'fail', note, auto: true, src: 'client' }; };
  const run = (f) => safe(() => (ws.run ? ws.run(f) : f()), null);
  // Soát cài đặt chiến dịch (Google Ads API)
  const au = run(() => ws.setup?.audit());
  if (au?.fresh && au.campaigns?.length) {
    const has = (...keys) => au.issues.filter((i) => keys.includes(i.key));
    const note = (xs) => (xs.length ? xs.slice(0, 2).map((i) => `${i.campaign}: ${i.text}`).join(' · ') : 'Đạt ở mọi chiến dịch');
    k('location', !has('presence', 'location').length, note(has('presence', 'location')));
    k('networks', !has('display', 'partners').length, note(has('display', 'partners')));
    k('schedule', !has('schedule').length, note(has('schedule')));
    k('bidding', !has('bidding').length, note(has('bidding')));
    k('autoapply', !has('autoapply').length, note(has('autoapply')));
  }
  // Nhập lead chất lượng về Google Ads
  const up = run(() => ws.setup?.uploadOn());
  if (up != null) k('offline_import', !!up, up ? 'Đang nhập lead về Google Ads' : 'Chưa nhập lead chất lượng về Google Ads');
  // Chuyển đổi chính đếm sai (đếm thổi phồng)
  const diag = run(() => ws.adsplus?.localDiagnostics());
  if (diag && safe(() => db.prepare('SELECT COUNT(*) n FROM ads_conv_actions').get().n, 0) > 0) {
    const bad = (diag.issues || []).filter((x) => x.fixId);
    k('conv_primary', !bad.length, bad.length ? bad.slice(0, 2).map((x) => x.text).join(' · ') : 'Hành động chuyển đổi chính hợp lý');
  }
  // PMax
  const pm = run(() => ws.pmax?.report());
  const hasPmax = pm?.hasData ? pm.campaigns.length > 0 : campaigns.some((c) => c.type === 'PERFORMANCE_MAX') || null;
  if (pm?.hasData && pm.campaigns.length) {
    if (pm.brandInfo) k('pmax_brand', !(pm.brandInfo.clicks >= 10 && pm.brandInfo.convShare >= 0.3), `${Math.round(pm.brandInfo.convShare * 100)}% chuyển đổi PMax từ lượt tìm thương hiệu`);
    if (pm.groups.length) { const w = pm.groups.filter((g) => g.issues.length); k('pmax_assets', !w.length, w.length ? `${w.length} nhóm tài sản cần xem lại` : 'Đủ tài sản'); }
    k('pmax_terms', !pm.terms.waste.length, pm.terms.waste.length ? `${pm.terms.waste.length} cụm từ PMax không ra chuyển đổi` : 'Không có cụm từ lãng phí rõ ràng');
  }
  // Thử nghiệm mẫu quảng cáo
  const at = run(() => ws.adtest?.report());
  if (at?.hasData) { const single = at.groups.filter((g) => g.status === 'single' && g.cost >= 300_000); k('rsa_test', !single.length, single.length ? `${single.length} nhóm tốn tiền chỉ có 1 mẫu` : 'Các nhóm chính có từ 2 mẫu'); }
  // Chặn click ảo (Ads Guard đang theo dõi IP / đã chặn)
  const blocked = safe(() => db.prepare('SELECT COUNT(*) n FROM ads_ip_blocks').get().n, 0), flagged = safe(() => db.prepare('SELECT COUNT(*) n FROM ip_flags').get().n, 0);
  if (blocked || flagged) k('ip_block', true, `${blocked} IP đang chặn, ${flagged} IP đã đánh giá`);
  return { data: { campaigns, keywords, terms }, known, hasPmax, counts: { campaigns: campaigns.length, keywords: keywords.length, terms: terms.length } };
}

export function makeAudits({ rootDb, auth, brand = () => ({}), clients = () => [] }) {
  rootDb.exec(`CREATE TABLE IF NOT EXISTS audits (id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT UNIQUE, name TEXT, website TEXT, note TEXT, days INTEGER,
    result TEXT, files TEXT, created_at INTEGER, created_by TEXT)`);
  const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };

  function create(u, b, now = Date.now()) {
    const name = String(b.name || '').trim().slice(0, 100);
    if (!name) throw new Error('Nhập tên doanh nghiệp được audit');
    const days = Number(b.days) || 30;
    if (!Number.isInteger(days) || days < 7 || days > 365) throw new Error('Số ngày của báo cáo từ 7 đến 365');
    const answers = cleanAnswers(b.answers);
    if (b.source === 'client') {
      const c = clients().find((x) => String(x.id) === String(b.clientId));
      if (!c?.ws) throw new Error('Chọn khách hàng đã kết nối');
      const W = dataFromWorkspace(c.ws, days, now);
      if (!W.counts.campaigns) throw new Error('Khách hàng này chưa có số liệu chiến dịch trong khoảng ngày đã chọn — đợi đồng bộ Google Ads xong');
      const used = Object.entries(W.counts).filter(([, n]) => n).map(([kind, rows]) => ({ name: 'Dữ liệu đã kết nối', kind, rows }));
      const result = analyze(W.data, { days, answers, known: W.known, hasPmax: W.hasPmax });
      return save(u, b, name, days, result, used, now, 'client');
    }
    const files = Array.isArray(b.files) ? b.files.slice(0, 6) : [];
    if (!files.length) throw new Error('Chọn ít nhất 1 file báo cáo CSV');
    const data = { campaigns: [], keywords: [], terms: [] }, used = [];
    for (const f of files) {
      const buf = Buffer.from(String(f.data || ''), 'base64');
      if (!buf.length) continue;
      if (buf.length > 6_000_000) throw new Error(`File ${f.name} quá lớn (tối đa 6 MB)`);
      let r;
      try { r = parseReport(decodeFile(buf)); } catch (e) { throw new Error(`${String(f.name || 'File').slice(0, 60)}: ${e.message}`); }
      data[r.kind].push(...r.rows);
      used.push({ name: String(f.name || '').slice(0, 80), kind: r.kind, rows: r.rows.length });
    }
    const result = analyze(data, { days, answers, hasPmax: b.hasPmax === true ? true : b.hasPmax === false ? false : null });
    return save(u, b, name, days, result, used, now, 'csv');
  }
  function save(u, b, name, days, result, used, now, source) {
    result.source = source;
    const token = crypto.randomBytes(12).toString('base64url');
    const id = Number(rootDb.prepare('INSERT INTO audits (token, name, website, note, days, result, files, created_at, created_by) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(token, name, String(b.website || '').trim().slice(0, 200), String(b.note || '').trim().slice(0, 1000), days, JSON.stringify(result), JSON.stringify(used), now, u.name).lastInsertRowid);
    return get(id);
  }
  const shape = (r) => r && { id: r.id, token: r.token, name: r.name, website: r.website, note: r.note, days: r.days, createdAt: r.created_at, createdBy: r.created_by,
    files: JSON.parse(r.files || '[]'), result: JSON.parse(r.result || '{}'), link: `/audit/${r.token}` };
  const get = (id) => shape(rootDb.prepare('SELECT * FROM audits WHERE id = ?').get(id));
  const list = () => rootDb.prepare('SELECT * FROM audits ORDER BY id DESC LIMIT 100').all().map(shape).map(({ result, ...x }) => ({ ...x, score: result.score, waste: result.wasteMonthly, cost: result.totals?.cost, source: result.source || 'csv' }));
  // Khách đã kết nối Google Ads (chọn làm nguồn audit)
  const clientList = () => clients().filter((c) => c.ws).map((c) => ({ id: c.id, name: c.name }));

  // Trang báo cáo có thương hiệu (công khai qua link bí mật, in / lưu PDF)
  function page(a) {
    const b = brand(), R = a.result, color = /^#[0-9a-f]{6}$/i.test(b.color || '') ? b.color : '#1f5fd1', T = R.totals;
    const scCol = R.score >= 80 ? '#1f9d55' : R.score >= 60 ? '#b07800' : '#d93a3a';
    const SEV = { high: ['Nghiêm trọng', '#d93a3a', '#fdecec'], med: ['Cần cải thiện', '#b07800', '#fff6dc'], opp: ['Cơ hội tăng trưởng', '#1f9d55', '#e7f6ee'] };
    const dmy = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10).split('-').reverse().join('/');
    const C = R.checks || null, ST = { pass: ['✓ Đạt', '#1f9d55'], fail: ['✗ Chưa đạt', '#d93a3a'], unknown: ['? Chưa kiểm', '#8a94a3'], na: ['–', '#8a94a3'] };
    return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>Audit Google Ads — ${esc(a.name)}</title>
<style>*{box-sizing:border-box}body{margin:0;background:#f5f7fa;color:#1b1f24;font:15px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif}
.wrap{max-width:860px;margin:0 auto;padding:20px 14px}.doc{background:#fff;border-radius:12px;border-top:6px solid ${color};padding:28px;box-shadow:0 1px 3px rgba(0,0,0,.06)}
h1{font-size:24px;margin:0}h2{font-size:18px;margin:28px 0 10px}.muted{color:#5f6b7a}.small{font-size:13px}.head{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;align-items:flex-start}
.logo{max-height:48px;max-width:180px}.hero{display:grid;grid-template-columns:auto 1fr;gap:22px;align-items:center;margin-top:22px;padding:18px;background:#f6f8fb;border-radius:12px}
.score{width:120px;height:120px;border-radius:50%;border:10px solid ${scCol};display:flex;flex-direction:column;align-items:center;justify-content:center;font-weight:800;font-size:34px;color:${scCol}}
.score small{font-size:12px;font-weight:600;color:#5f6b7a}.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin-top:14px}
.kpi{background:#f6f8fb;border-radius:10px;padding:10px 12px}.kpi .l{font-size:12px;color:#5f6b7a}.kpi .v{font-size:18px;font-weight:700}
.big{font-size:28px;font-weight:800;color:#d93a3a}.f{border:1px solid #e3e7ec;border-radius:10px;padding:14px 16px;margin-top:12px;break-inside:avoid}
.tag{display:inline-block;font-size:12px;font-weight:700;padding:2px 8px;border-radius:999px}.f h3{margin:6px 0 4px;font-size:16px}
table{width:100%;border-collapse:collapse;margin-top:8px;font-size:13px}td,th{padding:6px 4px;border-bottom:1px solid #eef1f5;text-align:left;vertical-align:top}th{color:#5f6b7a;font-weight:500}.n{text-align:right;white-space:nowrap}
.fix{margin-top:8px;padding:8px 10px;background:#eaf1fe;border-radius:8px;font-size:14px}.cta{margin-top:26px;padding:18px;border-radius:12px;background:${color};color:#fff}
.cta a{color:#fff}.btn{display:inline-block;margin-top:16px;padding:9px 16px;border-radius:8px;background:${color};color:#fff;text-decoration:none;font-weight:600;border:0;font:inherit;cursor:pointer}
@media(max-width:560px){.hero{grid-template-columns:1fr;justify-items:center;text-align:center}.doc{padding:18px}}
.areas{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:8px 18px;margin-top:10px}.ar{font-size:14px}.ar .bar{height:8px;background:#eef1f5;border-radius:99px;overflow:hidden;margin-top:4px}.ar .bar i{display:block;height:100%}
.ck td.st{white-space:nowrap;font-weight:700}.ck .why{color:#5f6b7a;font-size:12px}.pl{border-left:4px solid ${color};padding:8px 12px;margin-top:8px;background:#f6f8fb;border-radius:0 8px 8px 0;break-inside:avoid}.pl .w{font-size:12px;font-weight:700;color:${color}}
.pfoot{display:none}.two{display:flex;gap:14px;flex-wrap:wrap;font-size:13px;color:#5f6b7a;margin-top:6px}
@page{size:A4;margin:14mm 12mm 16mm}
@media print{body{background:#fff;font-size:12.5px}.wrap{padding:0;max-width:none}.doc{box-shadow:none;border-radius:0;padding:0;border-top:0}.noprint{display:none}h2{break-after:avoid}.hero,.kpis,tr{break-inside:avoid}
.pfoot{display:flex;justify-content:space-between;gap:10px;margin-top:18px;font-size:10px;color:#5f6b7a;border-top:1px solid #e3e7ec;padding-top:4px;break-inside:avoid}
*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}</style></head><body><div class="wrap"><div class="doc">
<div class="head"><div><div class="muted small">BÁO CÁO KIỂM TRA TÀI KHOẢN GOOGLE ADS</div><h1>${esc(a.name)}</h1>
<div class="muted small">${a.website ? `${esc(a.website)} · ` : ''}Dữ liệu ${a.days} ngày · Lập ngày ${dmy(a.createdAt)}</div></div>
${b.logo ? `<img class="logo" src="/brand/logo" alt="${esc(b.name || '')}">` : `<b style="color:${color};font-size:18px">${esc(b.name || '')}</b>`}</div>
<div class="hero"><div class="score">${R.score}<small>/ 100</small></div><div><div style="font-weight:700;font-size:18px;color:${scCol}">${esc(R.grade)}</div>
${R.wasteMonthly > 0 ? `<div style="margin-top:6px">Ước tính chi phí lãng phí mỗi tháng</div><div class="big">${money(R.wasteMonthly)}</div><div class="muted small">≈ ${pct(R.wastePct)} tổng chi phí${R.extraConv ? ` — nếu chuyển sang phần hiệu quả có thể thêm khoảng <b>${nf(R.extraConv)} chuyển đổi/tháng</b>` : ''}</div>` : '<div style="margin-top:6px">Không phát hiện lãng phí đáng kể trong dữ liệu được cung cấp.</div>'}</div></div>
<div class="kpis"><div class="kpi"><div class="l">Chi phí (${a.days} ngày)</div><div class="v">${money(T.cost)}</div></div><div class="kpi"><div class="l">Chuyển đổi</div><div class="v">${nf(T.conv, 1)}</div></div>
<div class="kpi"><div class="l">Chi phí / chuyển đổi</div><div class="v">${T.cpa ? money(T.cpa) : '–'}</div></div><div class="kpi"><div class="l">Click · CTR</div><div class="v">${nf(T.clicks)} · ${pct(T.ctr)}</div></div></div>
${C ? `<div class="two"><span>Điểm số liệu: <b>${R.dataScore}</b>/100</span>${C.score != null ? `<span>Điểm checklist chuyên gia: <b>${C.score}</b>/100 (${C.answered}/${C.total} điểm đã kiểm)</span>` : `<span>Checklist chuyên gia: mới kiểm ${C.answered}/${C.total} điểm — chưa tính vào điểm</span>`}</div>
<h2>Điểm theo từng nhóm</h2><div class="areas">${C.areas.filter((x) => x.total).map((x) => { const col = x.score == null ? '#c3cad3' : x.score >= 80 ? '#1f9d55' : x.score >= 50 ? '#b07800' : '#d93a3a';
  return `<div class="ar"><div style="display:flex;justify-content:space-between;gap:8px"><span>${esc(x.label)}</span><b style="color:${col}">${x.score == null ? 'chưa kiểm' : x.score + '/100'}</b></div><div class="bar"><i style="width:${x.score ?? 0}%;background:${col}"></i></div></div>`; }).join('')}</div>` : ''}
${R.plan?.length ? `<h2>Kế hoạch việc cần làm (${R.plan.length})</h2>${R.plan.map((t, i) => `<div class="pl"><div class="w">${esc(t.when)} · ${esc(t.area)}</div><b>${i + 1}. ${esc(t.title)}</b>${t.monthly ? ` <span style="color:#d93a3a;font-weight:600">≈ ${money(t.monthly)}/tháng</span>` : ''}
  <div class="small">${esc(t.why)}</div><div class="small">🔧 ${esc(t.how)}</div></div>`).join('')}` : ''}
<h2>Các vấn đề & cơ hội (${R.findings.length})</h2>
${R.findings.map((f) => { const [lb, c, bg] = SEV[f.sev] || SEV.med; return `<div class="f"><span class="tag" style="background:${bg};color:${c}">${lb}</span> <span class="muted small">${esc(f.area)}</span>
<h3>${esc(f.title)}</h3><div>${esc(f.detail)}</div>${f.monthly ? `<div style="margin-top:4px;font-weight:600;color:#d93a3a">Ảnh hưởng ≈ ${money(f.monthly)}/tháng</div>` : ''}
${f.items?.length ? `<table><thead><tr><th>${f.area === 'Chiến dịch' || f.area === 'Ngân sách' || f.area === 'Xếp hạng' ? 'Chiến dịch' : f.area === 'Cụm từ tìm kiếm' ? 'Cụm từ tìm kiếm' : 'Từ khóa'}</th><th class="n">Chi phí</th><th class="n">Click</th><th>Ghi chú</th></tr></thead><tbody>
${f.items.map((i) => `<tr><td>${esc(i.name)}</td><td class="n">${money(i.cost)}</td><td class="n">${nf(i.clicks)}</td><td class="small muted">${esc(i.note)}</td></tr>`).join('')}</tbody></table>` : ''}
<div class="fix">🔧 <b>Cách khắc phục:</b> ${esc(f.fix)}</div></div>`; }).join('') || '<p class="muted">Không phát hiện vấn đề lớn.</p>'}
${C ? `<h2>Checklist chuyên gia (${C.items.filter((i) => i.status !== 'na').length} điểm)</h2>${C.areas.filter((x) => x.total).map((x) => `<h3 style="margin:14px 0 2px;font-size:15px">${esc(x.label)}</h3>
<table class="ck"><tbody>${C.items.filter((i) => i.area === x.key && i.status !== 'na').map((i) => `<tr><td class="st" style="color:${ST[i.status][1]}">${ST[i.status][0]}</td><td>${esc(i.label)}${i.note ? `<div class="why">${esc(i.note)}</div>` : ''}${i.status === 'fail' ? `<div class="why">🔧 ${esc(i.fix)}</div>` : ''}</td>
<td class="small muted" style="white-space:nowrap">${i.auto ? (i.src === 'client' ? 'dữ liệu tài khoản' : 'tự kiểm từ số liệu') : i.status === 'unknown' ? '' : 'chuyên viên kiểm'}</td></tr>`).join('')}</tbody></table>`).join('')}` : ''}
${a.note ? `<h2>Nhận xét của chuyên viên</h2><p style="white-space:pre-line">${esc(a.note)}</p>` : ''}
<div class="cta"><div style="font-weight:700;font-size:17px">${esc(b.name || 'Chúng tôi')} có thể giúp gì?</div><div>Khắc phục các điểm trên, chặn click ảo, theo dõi khách tiềm năng thật và báo cáo minh bạch hằng tuần.</div>
${b.phone || b.website ? `<div style="margin-top:6px;font-weight:600">${b.phone ? `☎ ${esc(b.phone)}` : ''}${b.phone && b.website ? ' · ' : ''}${b.website ? `<a href="${esc(/^https?:/.test(b.website) ? b.website : 'https://' + b.website)}">${esc(b.website.replace(/^https?:\/\//, ''))}</a>` : ''}</div>` : ''}</div>
<p class="muted small" style="margin-top:16px">${R.source === 'client' ? 'Phân tích dựa trên dữ liệu tài khoản Google Ads đã kết nối (' : 'Phân tích dựa trên báo cáo do doanh nghiệp cung cấp ('}${a.files.map((f) => `${{ campaigns: 'chiến dịch', keywords: 'từ khóa', terms: 'cụm từ tìm kiếm' }[f.kind]}: ${f.rows} dòng`).join(', ')}). Số liệu ước tính mang tính tham khảo.</p>
<div class="noprint"><button class="btn" onclick="print()">⬇ In / lưu PDF</button> <span class="muted small">Trong hộp in, chọn "Lưu dưới dạng PDF", khổ A4.</span></div>
<div class="pfoot"><span>${esc(b.name || '')}${b.phone ? ' · ' + esc(b.phone) : ''}${b.website ? ' · ' + esc(b.website.replace(/^https?:\/\//, '')) : ''}</span><span>Audit Google Ads — ${esc(a.name)} · ${dmy(a.createdAt)}</span></div>
</div></div></body></html>`;
  }

  async function readJson(req) { let s = ''; for await (const ch of req) { s += ch; if (s.length > 40_000_000) throw new Error('Dữ liệu quá lớn'); } return s ? JSON.parse(s) : {}; }

  // /audit/<token> công khai; /audits + /api/audits… cần quyền clients.manage (đã qua gateRoot)
  async function handle(req, res, url, pages) {
    const p = url.pathname;
    const pm = /^\/audit\/([\w-]{10,40})$/.exec(p);
    if (pm && req.method === 'GET') {
      const a = shape(rootDb.prepare('SELECT * FROM audits WHERE token = ?').get(pm[1]));
      res.writeHead(a ? 200 : 404, { 'content-type': 'text/html; charset=utf-8', 'x-robots-tag': 'noindex' });
      res.end(a ? page(a) : '<meta charset="utf-8"><p style="font-family:sans-serif;padding:24px">Không tìm thấy báo cáo.</p>');
      return true;
    }
    if (p !== '/audits' && !p.startsWith('/api/audits')) return false;
    const u = req.user || auth.user(req);
    if (!u) { if (p === '/audits') { res.writeHead(302, { location: '/login?next=/audits' }); res.end(); } else json(res, 401, { error: 'Cần đăng nhập', code: 'LOGIN' }); return true; }
    try {
      if (p === '/audits' && req.method === 'GET') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(pages.audits()); return true; }
      if (p === '/api/audits' && req.method === 'GET') return json(res, 200, { items: list(), clients: clientList(), checks: CHECKS.map(({ key, area, label, weight }) => ({ key, area, label, weight })), areas: AREAS.map(([key, label]) => ({ key, label })) }), true;
      if (p === '/api/audits' && req.method === 'POST') return json(res, 200, { audit: create(u, await readJson(req)) }), true;
      const m = /^\/api\/audits\/(\d+)(\/delete)?$/.exec(p);
      if (m && req.method === 'GET') { const a = get(Number(m[1])); return a ? json(res, 200, { audit: a }) : json(res, 404, { error: 'Không tìm thấy' }), true; }
      if (m && m[2] && req.method === 'POST') { rootDb.prepare('DELETE FROM audits WHERE id = ?').run(Number(m[1])); return json(res, 200, { ok: true }), true; }
    } catch (e) { return json(res, 400, { error: e.message }), true; }
    return json(res, 404, { error: 'not found' }), true;
  }

  return { handle, create, list, get, page };
}
