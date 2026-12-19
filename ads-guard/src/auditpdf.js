// Báo cáo audit tổng thể (in / lưu PDF, khổ A4) mang thương hiệu agency (mặc định MMS): sức khỏe website 5 trụ,
// việc nên sửa trước, Google Ads 30 ngày (so 30 ngày trước, chiến dịch, nhận xét giờ / tuổi / vị trí / mục tiêu đặt giá thầu),
// SEO (từ khóa Search Console 30 ngày so kỳ trước, cơ hội lên top, index, sitemap). Chỉ đọc số đã lưu — không gọi Google, không đổi gì.
import { makeDeepAds } from './deepads.js';
import { makeWebDeep } from './webdeep.js';
import { makeSeoKw } from './seokw.js';

const DAY = 86400_000;
const vnDate = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (v, d = 0) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: d }).format(v || 0);
const money = (v) => (v == null ? '–' : `${nf(Math.round(v))} ₫`);
const dmy = (ymd) => String(ymd || '').split('-').reverse().join('/');
const safe = (f, d = null) => { try { return f(); } catch { return d; } };

// Gom số liệu cho báo cáo (tách khỏi phần vẽ để test)
export function collectAudit({ db, siteAudit = null, now = Date.now() }) {
  const to = vnDate(now - DAY), from = vnDate(now - 30 * DAY), pTo = vnDate(now - 31 * DAY), pFrom = vnDate(now - 60 * DAY);
  const R = { from, to, days: 30 };
  const sum = (a, b) => safe(() => db.prepare('SELECT COALESCE(SUM(cost),0) cost, COALESCE(SUM(clicks),0) clicks, COALESCE(SUM(impressions),0) impr, COALESCE(SUM(conversions),0) conv, COALESCE(SUM(invalid_clicks),0) invalid FROM ads_daily WHERE date BETWEEN ? AND ?').get(a, b), null);
  const cur = sum(from, to), prev = sum(pFrom, pTo);
  const camps = safe(() => db.prepare(`SELECT campaign_id id, MAX(campaign_name) name, MAX(channel) channel, SUM(cost) cost, SUM(clicks) clicks, SUM(conversions) conv
    FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY campaign_id HAVING SUM(cost) > 0 ORDER BY SUM(cost) DESC LIMIT 10`).all(from, to), []);
  const D = makeDeepAds(db);
  const adsNotes = [
    ...(safe(() => D.goals()?.notes, []) || []).map((n) => ({ ...n, area: 'Mục tiêu đặt giá thầu' })),
    ...(safe(() => D.hours(R)?.notes, []) || []).map((n) => ({ ...n, area: 'Giờ & thứ' })),
    ...(safe(() => D.demographics(R)?.notes, []) || []).map((n) => ({ ...n, area: 'Tuổi & giới tính' })),
    ...(safe(() => D.locations(R)?.notes, []) || []).map((n) => ({ ...n, area: 'Vị trí' })),
    ...(safe(() => D.calls(R)?.notes, []) || []).filter((n) => n.level !== 'info').map((n) => ({ ...n, area: 'Cuộc gọi' })),
  ];
  const leads = safe(() => db.prepare("SELECT COUNT(*) n FROM leads WHERE created_at >= ? AND quality IN ('ok','suspect') AND status != 'junk'").get(Date.parse(from + 'T00:00:00+07:00')).n, 0);
  const web = safe(() => makeWebDeep(db).report(), null);
  const seo = safe(() => {
    const K = makeSeoKw({ db, settings: { get: () => null } });
    if (!db.prepare('SELECT 1 FROM gsc_query_daily LIMIT 1').get()) return null;
    const kw = K.keywords(R), o = K.opportunities(R, kw);
    return { totals: kw.totals, prev: kw.prev, near: o.near.slice(0, 6), lowCtr: o.lowCtr.slice(0, 4), drop: o.drop.slice(0, 6), gain: o.total };
  }, null);
  return { now, range: R, site: siteAudit ? safe(() => siteAudit.read(), null) : null, ads: cur?.cost ? { cur, prev: prev?.cost ? prev : null, camps, notes: adsNotes, leads } : null,
    web: web ? { notes: web.notes || [], index: web.index ? { total: web.index.total, indexed: web.index.indexed } : null, sitemaps: web.gsc?.sitemaps || null } : null, seo };
}

const SC = (s) => (s == null ? '#8a94a3' : s >= 80 ? '#1f9d55' : s >= 50 ? '#b07800' : '#d93a3a');
const LV = { bad: ['Nghiêm trọng', '#d93a3a', '#fdecec'], critical: ['Nghiêm trọng', '#d93a3a', '#fdecec'], warn: ['Cần sửa', '#b07800', '#fff6dc'], warning: ['Cần sửa', '#b07800', '#fff6dc'], info: ['Gợi ý', '#1f5fd1', '#eaf1fe'], ok: ['Tốt', '#1f9d55', '#e7f6ee'] };
const tag = (lv) => { const [t, c, bg] = LV[lv] || LV.info; return `<span class="tag" style="background:${bg};color:${c}">${t}</span>`; };
const chg = (a, b, lowerBetter = false) => {
  if (b == null || !b || a == null) return '';
  const d = (a - b) / b; if (Math.abs(d) < 0.005) return '<span class="muted">=</span>';
  const good = lowerBetter ? d < 0 : d > 0;
  return `<span style="color:${good ? '#1f9d55' : '#d93a3a'}">${d > 0 ? '▲' : '▼'} ${nf(Math.abs(d) * 100, 0)}%</span>`;
};

export function renderAuditReport(A, { name = '', brand = {}, autoPrint = false } = {}) {
  const b = brand || {}, color = /^#[0-9a-f]{6}$/i.test(b.color || '') ? b.color : '#1f5fd1', org = b.name || b.appName || 'Ads Guard';
  const S = A.site, Ad = A.ads, W = A.web, Sk = A.seo;
  const k = (l, v, s = '') => `<div class="kpi"><div class="l">${l}</div><div class="v">${v}</div><div class="s">${s}</div></div>`;
  const out = [];
  // 1. Tóm tắt
  out.push(`<div class="kpis">${[
    k('Sức khỏe website', S?.score != null ? `<span style="color:${SC(S.score)}">${S.score}</span>/100` : '–', S ? `${S.checked}/${S.total} phần đã chấm` : 'chưa chấm'),
    Ad ? k('Chi Google Ads 30 ngày', money(Ad.cur.cost), chg(Ad.cur.cost, Ad.prev?.cost)) : '',
    Ad ? k('Chi phí / chuyển đổi', money(Ad.cur.conv ? Ad.cur.cost / Ad.cur.conv : null), chg(Ad.cur.conv ? Ad.cur.cost / Ad.cur.conv : null, Ad.prev?.conv ? Ad.prev.cost / Ad.prev.conv : null, true)) : '',
    Ad ? k('Chuyển đổi (Google)', nf(Ad.cur.conv, 1), Ad.leads ? `${nf(Ad.leads)} khách hợp lệ ghi nhận trên web` : '') : '',
    Sk ? k('Từ khóa top 10 (Google)', nf(Sk.totals.top10), `30 ngày trước ${nf(Sk.prev.top10)}`) : '',
  ].join('')}</div>`);
  // 2. Website
  if (S) {
    out.push(`<h2>1. Sức khỏe website${S.url ? ` <span class="muted small">${esc(S.url.replace(/^https?:\/\//, ''))}</span>` : ''}</h2><div class="areas">${S.pillars.map((p) => `<div class="ar"><div class="row"><span>${esc(p.label)}</span><b style="color:${SC(p.score)}">${p.score == null ? 'chưa kiểm tra' : p.score + '/100'}</b></div>
      <div class="bar"><i style="width:${p.score ?? 0}%;background:${SC(p.score)}"></i></div>${p.facts?.length ? `<div class="small muted">${p.facts.map(esc).join(' · ')}</div>` : ''}</div>`).join('')}</div>`);
    if (S.todo?.length) out.push(`<h2>2. Nên sửa trước (${S.todo.length})</h2>${S.todo.map((t, i) => `<div class="f">${tag(t.level)} <span class="muted small">${esc(t.pillar)}</span><h3>${i + 1}. ${esc(t.title)}</h3>${t.detail ? `<div class="small">${esc(t.detail)}</div>` : ''}${t.fix ? `<div class="fix"><b>Cách sửa:</b> ${esc(t.fix)}</div>` : ''}</div>`).join('')}`);
  } else out.push('<h2>1. Sức khỏe website</h2><p class="muted">Chưa chấm. Vào Audit Website → "Chấm lại cả 5 phần".</p>');
  // 3. Google Ads
  if (Ad) {
    const c = Ad.cur;
    out.push(`<h2>3. Google Ads 30 ngày <span class="muted small">${dmy(A.range.from)} – ${dmy(A.range.to)}</span></h2>
      <div class="kpis">${k('Chi phí', money(c.cost), chg(c.cost, Ad.prev?.cost))}${k('Click', nf(c.clicks), `CTR ${c.impr ? nf(c.clicks / c.impr * 100, 1) : '–'}%`)}${k('Chuyển đổi', nf(c.conv, 1), chg(c.conv, Ad.prev?.conv))}${k('Click không hợp lệ Google đã loại', nf(c.invalid), c.clicks ? `${nf(c.invalid / (c.clicks + c.invalid) * 100, 1)}% tổng click` : '')}</div>
      <table><thead><tr><th>Chiến dịch</th><th class="n">Chi phí</th><th class="n">Click</th><th class="n">Chuyển đổi</th><th class="n">CPA</th></tr></thead><tbody>
      ${Ad.camps.map((x) => `<tr><td>${esc(x.name)}</td><td class="n">${money(x.cost)}</td><td class="n">${nf(x.clicks)}</td><td class="n">${nf(x.conv, 1)}</td><td class="n">${money(x.conv ? x.cost / x.conv : null)}</td></tr>`).join('')}</tbody></table>
      ${Ad.notes.length ? `<h3 class="sub">Nhận xét</h3>${Ad.notes.map((n) => `<div class="f">${tag(n.level)} <span class="muted small">${esc(n.area)}</span><div>${esc(n.text)}</div></div>`).join('')}` : ''}`);
  } else out.push('<h2>3. Google Ads</h2><p class="muted">Chưa có số liệu Google Ads 30 ngày.</p>');
  // 4. SEO
  const seo = [];
  if (Sk) {
    const T = Sk.totals, P = Sk.prev;
    seo.push(`<div class="kpis">${k('Click tự nhiên', nf(T.clicks), chg(T.clicks, P.clicks))}${k('Lượt hiển thị', nf(T.impr), chg(T.impr, P.impr))}${k('Từ khóa top 3', nf(T.top3), `trước ${nf(P.top3)}`)}${k('Vị trí trung bình', nf(T.pos, 1), P.pos != null ? `trước ${nf(P.pos, 1)}` : '')}</div>`);
    const li = (t, L, f) => (L.length ? `<h3 class="sub">${t}</h3><table><tbody>${L.map((x) => `<tr><td>${esc(x.query)}</td><td class="n">vị trí ${nf(x.pos, 1)}${x.prevPos != null && f === 'drop' ? ` (trước ${nf(x.prevPos, 1)})` : ''}</td><td class="n">${nf(x.impr)} hiển thị</td><td class="n">${x.gain ? `${f === 'drop' ? 'mất ≈ ' : '≈ +'}${nf(x.gain)} click/tháng` : ''}</td></tr>`).join('')}</tbody></table>` : '');
    seo.push(li('Sắp lên top — đẩy thêm là có nhiều click', Sk.near) + li('Đã ở trang 1 nhưng ít người bấm — viết lại tiêu đề & mô tả', Sk.lowCtr) + li('Đang tụt hạng', Sk.drop, 'drop'));
    if (Sk.gain) seo.push(`<p class="small">Ước tính có thể thêm <b>≈ ${nf(Sk.gain)} click tự nhiên / tháng</b> nếu xử lý các từ khóa trên.</p>`);
  }
  if (W?.index) seo.push(`<p class="small">Google đã index <b>${nf(W.index.indexed)}/${nf(W.index.total)}</b> trang đã kiểm tra.</p>`);
  const notes = W?.notes || [];
  if (notes.length) seo.push(notes.map((n) => `<div class="f">${tag(n.level)} <div>${esc(n.text)}</div></div>`).join(''));
  out.push(`<h2>4. SEO & Search Console</h2>${seo.join('') || '<p class="muted">Chưa kết nối Search Console.</p>'}`);

  const today = dmy(vnDate(A.now));
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>Báo cáo audit — ${esc(name)} — ${today}</title>
<style>*{box-sizing:border-box}body{margin:0;background:#f5f7fa;color:#1b1f24;font:14.5px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif}
.wrap{max-width:880px;margin:0 auto;padding:20px 14px}.doc{background:#fff;border-radius:12px;border-top:6px solid ${color};padding:28px;box-shadow:0 1px 3px rgba(0,0,0,.06)}
h1{font-size:24px;margin:2px 0}h2{font-size:18px;margin:26px 0 10px;padding-bottom:4px;border-bottom:2px solid ${color}22}h3.sub{font-size:15px;margin:16px 0 4px}.muted{color:#5f6b7a}.small{font-size:12.5px}
.head{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;align-items:flex-start}.logo{max-height:48px;max-width:180px}.org{color:${color};font-size:20px;font-weight:800;letter-spacing:.5px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-top:14px}.kpi{background:#f6f8fb;border-radius:10px;padding:10px 12px}.kpi .l{font-size:12px;color:#5f6b7a}.kpi .v{font-size:19px;font-weight:700}.kpi .s{font-size:12px;color:#5f6b7a}
.areas{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px 18px}.ar .row{display:flex;justify-content:space-between;gap:8px}.ar .bar{height:8px;background:#eef1f5;border-radius:99px;overflow:hidden;margin:4px 0}.ar .bar i{display:block;height:100%}
.f{border:1px solid #e3e7ec;border-radius:10px;padding:10px 14px;margin-top:8px;break-inside:avoid}.f h3{margin:4px 0;font-size:15px}.tag{display:inline-block;font-size:11.5px;font-weight:700;padding:1px 8px;border-radius:999px}
.fix{margin-top:6px;padding:6px 10px;background:#eaf1fe;border-radius:8px;font-size:13px}
table{width:100%;border-collapse:collapse;margin-top:10px;font-size:13px}td,th{padding:6px 4px;border-bottom:1px solid #eef1f5;text-align:left;vertical-align:top}th{color:#5f6b7a;font-weight:500}.n{text-align:right;white-space:nowrap}
.btn{display:inline-block;margin-top:16px;padding:9px 16px;border-radius:8px;background:${color};color:#fff;border:0;font:inherit;font-weight:600;cursor:pointer}.pfoot{display:none}
@page{size:A4;margin:14mm 12mm 16mm}
@media print{body{background:#fff;font-size:12px}.wrap{padding:0;max-width:none}.doc{box-shadow:none;border-radius:0;padding:0;border-top:0}.noprint{display:none}h2{break-after:avoid}.kpis,tr,.ar{break-inside:avoid}
.pfoot{display:flex;justify-content:space-between;gap:10px;margin-top:18px;font-size:10px;color:#5f6b7a;border-top:1px solid #e3e7ec;padding-top:4px}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}</style></head>
<body><div class="wrap"><div class="doc">
<div class="head"><div><div class="muted small">BÁO CÁO AUDIT MARKETING SỐ</div><h1>${esc(name)}</h1><div class="muted small">Website · Google Ads · SEO — lập ngày ${today}</div></div>
${b.logo ? `<img class="logo" src="/brand/logo" alt="${esc(org)}">` : `<div class="org">${esc(org)}</div>`}</div>
${out.join('\n')}
<p class="muted small" style="margin-top:18px">Số liệu lấy từ Google Ads, Google Search Console, Google Analytics 4 và mã theo dõi của Ads Guard đã kết nối; các mức ước tính chỉ để tham khảo.</p>
<div class="noprint"><button class="btn" onclick="print()">In / lưu PDF</button> <span class="muted small">Trong hộp in, chọn "Lưu dưới dạng PDF", khổ A4.</span></div>
<div class="pfoot"><span>${esc(org)}${b.phone ? ' · ' + esc(b.phone) : ''}${b.website ? ' · ' + esc(String(b.website).replace(/^https?:\/\//, '')) : ''}</span><span>Báo cáo audit — ${esc(name)} · ${today}</span></div>
</div></div>${autoPrint ? '<script>addEventListener("load",()=>setTimeout(()=>print(),300))</script>' : ''}</body></html>`;
}
