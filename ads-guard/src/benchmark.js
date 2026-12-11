// 48. So sánh với mặt bằng ngành: mỗi khách hàng được đặt cạnh các khách CÙNG NGÀNH trong agency (30 ngày gần nhất).
// Chỉ đưa ra số trung vị / khoảng phổ biến, KHÔNG BAO GIỜ lộ tên hay số liệu riêng của khách khác.
// Cần tối thiểu 3 khách cùng ngành có đủ dữ liệu cho chỉ số đó; không đủ thì so với toàn agency (cũng cần ≥ 3).
import { totals } from './report.js';

const VN = 7 * 3600_000, DAY = 86400_000;
const vnDate = (ms) => new Date(ms + VN).toISOString().slice(0, 10);
const startOf = (d) => Date.parse(d + 'T00:00:00Z') - VN;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (v, d = 0) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: d }).format(v);
export const MIN_PEERS = 3;

export const INDUSTRIES = {
  'nha-khoa': 'Nha khoa', 'tham-my': 'Thẩm mỹ / spa', 'y-te': 'Phòng khám / y tế', 'bat-dong-san': 'Bất động sản', 'noi-that': 'Nội thất / xây dựng',
  'giao-duc': 'Giáo dục / đào tạo', 'du-lich': 'Du lịch / khách sạn', 'o-to': 'Ô tô / xe máy', 'tai-chinh': 'Tài chính / bảo hiểm', 'luat': 'Luật / tư vấn',
  'thuong-mai': 'Bán lẻ / thương mại điện tử', 'cong-nghiep': 'Thiết bị / công nghiệp (B2B)', 'dich-vu': 'Dịch vụ khác',
};

// lower = số nhỏ là tốt
export const METRICS = {
  cpc: { label: 'Giá mỗi click', fmt: 'money', lower: true },
  ctr: { label: 'Tỉ lệ click (CTR)', fmt: 'pct', lower: false },
  cvr: { label: 'Tỉ lệ ra khách (lead / click)', fmt: 'pct', lower: false },
  cpl: { label: 'Chi phí mỗi khách tiềm năng', fmt: 'money', lower: true },
  close: { label: 'Tỉ lệ chốt đơn (đơn / lead)', fmt: 'pct', lower: false },
  invalid: { label: 'Tỉ lệ click nghi ảo', fmt: 'pct', lower: true },
};
const fmt = (m, v) => (v == null ? '–' : METRICS[m].fmt === 'money' ? `${nf(Math.round(v))} ₫` : `${nf(v * 100, v < 0.1 ? 1 : 0)}%`);

function quantile(sorted, q) {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function makeBenchmark({ clients, canSee = () => true }) {
  // Số liệu 30 ngày (đến hết hôm qua) của từng khách
  function metricsOf(entry, now) {
    const to = vnDate(now - DAY), from = vnDate(now - 30 * DAY);
    const t = entry.ws.run(() => totals(entry.ws.db, { from, to, start: startOf(from), end: startOf(to) + DAY }));
    const tracksWon = entry.ws.db.prepare("SELECT 1 FROM leads WHERE status = 'won' LIMIT 1").get();
    const m = {};
    if (t.cost > 0 && t.clicks >= 30) { m.cpc = t.cost / t.clicks; if (t.impressions >= 300) m.ctr = t.clicks / t.impressions; }
    // Khoảng có ngày trước khi bắt đầu ghi nhận khách: click có mà khách chưa đo → không so tỉ lệ ra khách; chi phí / khách chỉ tính từ ngày ghi nhận
    if (!t.tracking && t.clicks >= 30 && t.adSessions >= 20) m.cvr = t.valid / t.clicks;
    if (t.trackedCost > 0 && t.valid >= 3) m.cpl = t.trackedCost / t.valid;
    if (tracksWon && t.valid >= 5) m.close = t.won / t.valid;
    if (t.adSessions >= 30) m.invalid = t.badSessions / t.adSessions;
    else if (t.clicks + t.invalid >= 30) m.invalid = t.invalid / (t.clicks + t.invalid);
    return m;
  }

  // Số liệu tính lại tối đa 10 phút/lần; ngành đọc mới mỗi lần (đổi ngành thấy ngay)
  let cache = null;
  function all(now = Date.now()) {
    if (!cache || Date.now() - cache.at > 10 * 60_000 || Math.abs(now - cache.now) > 10 * 60_000) cache = { at: Date.now(), now, m: new Map() };
    return clients.all().filter((e) => e.ws).map((e) => {
      if (!cache.m.has(e.row.id)) { let m = {}; try { m = metricsOf(e, now); } catch { /* khách chưa có dữ liệu */ } cache.m.set(e.row.id, m); }
      return { id: e.row.id, industry: e.row.industry || '', m: cache.m.get(e.row.id) };
    });
  }

  // So sánh 1 khách: mỗi chỉ số → giá trị của khách, trung vị, khoảng 25–75%, số khách so sánh, phạm vi (ngành / toàn agency)
  function compare(entry, now = Date.now()) {
    const data = all(now), me = data.find((d) => d.id === entry.row.id);
    if (!me) return null;
    const ind = entry.row.industry || '';
    const out = { industry: ind, industryLabel: INDUSTRIES[ind] || '', metrics: {}, peers: 0, scope: null };
    for (const k of Object.keys(METRICS)) {
      const v = me.m[k];
      let pool = ind ? data.filter((d) => d.industry === ind && d.m[k] != null) : [], scope = 'industry';
      if (pool.length < MIN_PEERS) { pool = data.filter((d) => d.m[k] != null); scope = 'all'; }
      if (pool.length < MIN_PEERS) { out.metrics[k] = { value: v ?? null, median: null, n: pool.length, scope: null }; continue; }
      const s = pool.map((d) => d.m[k]).sort((a, b) => a - b);
      const med = quantile(s, 0.5), p25 = quantile(s, 0.25), p75 = quantile(s, 0.75);
      let verdict = null;
      if (v != null) {
        const better = METRICS[k].lower ? v <= p25 : v >= p75, worse = METRICS[k].lower ? v >= p75 : v <= p25;
        verdict = s.length >= 4 && better ? 'good' : s.length >= 4 && worse ? 'bad' : v === med ? 'mid' : (METRICS[k].lower ? v < med : v > med) ? 'good-ish' : 'bad-ish';
      }
      out.metrics[k] = { value: v ?? null, median: med, p25, p75, n: pool.length, scope, verdict };
      out.peers = Math.max(out.peers, pool.length); if (!out.scope || scope === 'industry') out.scope = scope;
    }
    return out;
  }

  const VERDICT = { good: ['Tốt hơn hẳn mặt bằng', '#1f9d55'], 'good-ish': ['Tốt hơn trung vị', '#1f9d55'], mid: ['Ngang mặt bằng', '#5f6b7a'], 'bad-ish': ['Kém hơn trung vị', '#b07800'], bad: ['Kém hơn hẳn mặt bằng', '#d93a3a'] };
  function rowsHtml(c) {
    return Object.entries(c.metrics).filter(([, x]) => x.median != null && x.value != null).map(([k, x]) => {
      const [txt, col] = VERDICT[x.verdict] || ['', '#5f6b7a'];
      return `<tr><td style="padding:7px 0;border-bottom:1px solid #eee">${esc(METRICS[k].label)}</td><td style="padding:7px 4px;border-bottom:1px solid #eee;text-align:right;font-weight:600">${fmt(k, x.value)}</td>
<td style="padding:7px 4px;border-bottom:1px solid #eee;text-align:right;color:#5f6b7a">${fmt(k, x.median)}</td><td style="padding:7px 0;border-bottom:1px solid #eee;text-align:right;color:${col};font-size:12px">${txt}</td></tr>`;
    }).join('');
  }
  const scopeText = (c) => (c.scope === 'industry' ? `${c.peers} doanh nghiệp ngành ${esc(c.industryLabel)} do chúng tôi quản lý` : `${c.peers} doanh nghiệp do chúng tôi quản lý`);

  // Đoạn chèn email / trang báo cáo của khách (tôn trọng tuỳ chọn "hiện trong báo cáo")
  function emailBlock(entry, now = Date.now()) {
    if (entry.row.bench_report === 0) return null;
    const c = compare(entry, now); if (!c) return null;
    const rows = rowsHtml(c); if (!rows) return null;
    const html = `<div style="margin:18px 0 0;font-size:14px"><div style="font-weight:700;margin-bottom:2px">📊 So với mặt bằng ngành (30 ngày)</div>
<div style="color:#5f6b7a;font-size:12px;margin-bottom:6px">Trung vị của ${scopeText(c)} — không gồm tên hay số liệu riêng của doanh nghiệp nào.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:13px"><tr><td style="color:#5f6b7a;font-size:12px">Chỉ số</td><td style="text-align:right;color:#5f6b7a;font-size:12px">Của bạn</td><td style="text-align:right;color:#5f6b7a;font-size:12px">Mặt bằng</td><td></td></tr>${rows}</table></div>`;
    const text = '\nSo với mặt bằng ngành (30 ngày):\n' + Object.entries(c.metrics).filter(([, x]) => x.median != null && x.value != null)
      .map(([k, x]) => `• ${METRICS[k].label}: ${fmt(k, x.value)} (mặt bằng ${fmt(k, x.median)})`).join('\n');
    return { html, text };
  }
  function pageBlock(entry, now = Date.now()) {
    const b = emailBlock(entry, now);
    return b ? `<div class="card">${b.html.replace('margin:18px 0 0;', 'margin:0;')}</div>` : '';
  }

  const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
  // GET /api/clients/benchmark (quyền clients.manage — đã qua gateRoot)
  async function handle(req, res, url) {
    if (url.pathname !== '/api/clients/benchmark' || req.method !== 'GET') return false;
    if (!req.user) return json(res, 401, { error: 'Cần đăng nhập', code: 'LOGIN' }), true; // gateRoot bỏ qua người chưa đăng nhập
    const now = Date.now(), list = clients.all().filter((e) => e.ws && canSee(req, e.row.id));
    const data = all(now);
    const byInd = {};
    for (const d of data) if (d.industry) byInd[d.industry] = (byInd[d.industry] || 0) + 1;
    json(res, 200, { minPeers: MIN_PEERS, industries: INDUSTRIES, metrics: METRICS, counts: byInd, total: data.length,
      items: list.map((e) => ({ id: e.row.id, name: e.row.name, industry: e.row.industry || '', benchReport: e.row.bench_report !== 0, ...compare(e, now) })) });
    return true;
  }

  return { compare, emailBlock, pageBlock, handle, all, reset: () => { cache = null; } };
}
