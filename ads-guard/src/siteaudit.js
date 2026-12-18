// Audit Website (Giai đoạn 4): MỘT điểm sức khỏe website 0–100 gộp từ các công cụ đã có, chia 5 trụ:
//   1. Đo lường           — kiểm tra đo lường (measurecheck.js): mã theo dõi, thẻ Google, Consent Mode, Google nhận đủ chuyển đổi
//   2. Tốc độ điện thoại  — PageSpeed mobile trong lần chấm SEO 200 yếu tố (t5–t8, t23), chưa có thì lấy từ chấm trang đích
//   3. Trang đích         — chấm trang đích (lpaudit.js): nút gọi, form, khớp từ khóa, niềm tin
//   4. SEO kỹ thuật       — các yếu tố tự đo nhóm Kỹ thuật + Toàn website của SEO 200 (trừ tốc độ, tin cậy)
//   5. Tin cậy & pháp lý  — HTTPS, HSTS, nội dung hỗn hợp, trang Liên hệ / Chính sách bảo mật / Điều khoản,
//                           banner đồng ý thu thập dữ liệu (Luật 91/2025/QH15)
// Không đo lại gì: chỉ đọc kết quả đã lưu. Nút "Chấm lại" gọi lại 3 công cụ gốc.
// Điểm tổng = trung bình các trụ đã có số (trụ chưa có số không kéo điểm xuống, nhưng hiện "chưa kiểm tra").

const W8 = { pass: 1, warn: 0.5, fail: 0 };
export const SPEED = ['t5', 't6', 't7', 't8', 't23'];
export const TRUST = ['t1', 't2', 't3', 't19', 's6', 's7', 's8'];
export const PILLARS = [
  { key: 'measure', label: 'Đo lường', href: '/measure', cta: 'Mở Đo lường' },
  { key: 'speed', label: 'Tốc độ trên điện thoại', href: '/seo#200-yeu-to', cta: 'Chấm SEO' },
  { key: 'landing', label: 'Trang đích & chuyển đổi', href: '/convert#trang-dich', cta: 'Chấm trang đích' },
  { key: 'seo', label: 'SEO kỹ thuật', href: '/seo#200-yeu-to', cta: 'Xem 200 yếu tố' },
  { key: 'trust', label: 'Tin cậy & pháp lý', href: '/seo#200-yeu-to', cta: 'Xem chi tiết' },
];

// Điểm theo trọng số các yếu tố SEO 200 đã chấm (bỏ qua "không áp dụng" / chưa chấm)
function factorScore(items) {
  const ev = items.filter((i) => W8[i.s] != null), tw = ev.reduce((s, i) => s + i.w, 0);
  return tw ? Math.round(ev.reduce((s, i) => s + i.w * W8[i.s], 0) / tw * 100) : null;
}
const factorIssues = (items) => items.filter((i) => i.s === 'fail' || i.s === 'warn')
  .sort((a, b) => b.w * (1 - W8[b.s]) - a.w * (1 - W8[a.s]))
  .map((i) => ({ level: i.s === 'fail' ? 'critical' : 'warning', title: i.name, detail: i.v, fix: i.fix }));

// seo: seo200.status().latest · lp: lpaudit.status().latest (mới nhất mỗi trang) · measure: measureCheck.read()
// live: việc đo lường đang mở ở Việc cần làm (chuyển đổi giảm mạnh, lỗi gửi chuyển đổi…) — chấm chung để 2 trang cùng một điểm
export function siteAudit({ seo = null, lp = [], measure = null, live = [], now = Date.now() } = {}) {
  const items = seo?.items?.filter((i) => i.auto) || [];
  const byId = new Map(items.map((i) => [i.id, i]));
  const pick = (ids) => ids.map((id) => byId.get(id)).filter(Boolean);
  const out = {};

  // 1. Đo lường: mỗi lỗi nghiêm trọng -35, cảnh báo -15
  if (measure || live.length) {
    const iss = (measure?.issues || []).map((x) => ({ level: x.level, title: x.title, detail: x.detail, fix: x.fix, href: x.href }));
    let s = 100 - iss.filter((x) => x.level === 'critical').length * 35 - iss.filter((x) => x.level !== 'critical').length * 15;
    // Việc đo lường đang mở: trừ điểm GIỐNG Việc cần làm (Gấp 40, Nên làm 20, Cơ hội 10) để 2 trang ra cùng một điểm
    for (const x of live) {
      if (iss.some((i) => i.title === x.title)) continue;
      iss.push({ level: x.level === 'critical' ? 'critical' : 'warning', title: x.title, detail: x.detail || '', fix: x.cta ? `${x.cta} ở Việc cần làm.` : '', href: x.href || '/coach' });
      s -= x.level === 'critical' ? 40 : x.level === 'warning' ? 20 : 10;
    }
    measure = measure || {};
    const site = measure.site || {};
    const facts = site.url && !site.error ? [
      site.tjs === 'ok' || site.tjs === 'gtm' ? 'Có mã theo dõi Ads Guard' : site.tjs === 'copied' ? 'Mã theo dõi Ads Guard bị plugin tăng tốc sao chép' : 'Thiếu mã theo dõi Ads Guard',
      site.aw?.length || site.gtm || site.ga ? 'Có thẻ Google' : 'Chưa có thẻ Google',
      site.gcm ? 'Có Consent Mode v2' : 'Chưa khai báo Consent Mode',
      // Có lỗi đo lường đang mở thì không ghi "Google nhận 100%" ngay cạnh (dễ hiểu nhầm là đo lường ổn)
      measure.google?.rate != null && !live.length ? `Google nhận ${Math.round(measure.google.rate * 100)}% chuyển đổi` : '',
    ].filter(Boolean) : [];
    out.measure = { score: Math.max(0, s), at: measure.at, issues: iss, facts };
  }

  // 2. Tốc độ: ưu tiên số PageSpeed trong SEO 200, không có thì lấy điểm PageSpeed của trang đích
  const sp = pick(SPEED);
  const spScore = factorScore(sp);
  const lpPsi = lp.map((a) => a.facts?.psi?.score).filter((x) => x != null);
  if (spScore != null) out.speed = { score: spScore, at: seo.created_at, issues: factorIssues(sp), facts: [seo.facts?.psi?.performance != null ? `PageSpeed điện thoại ${seo.facts.psi.performance}/100` : ''].filter(Boolean) };
  else if (lpPsi.length) {
    const v = Math.round(lpPsi.reduce((a, b) => a + b, 0) / lpPsi.length);
    out.speed = { score: v, at: lp[0].created_at, facts: [`PageSpeed điện thoại trung bình ${lpPsi.length} trang đích`],
      issues: v < 90 ? [{ level: v < 50 ? 'critical' : 'warning', title: `Trang đích tải chậm trên điện thoại (PageSpeed ${v}/100)`, detail: 'Khách bấm quảng cáo phải chờ lâu, nhiều người thoát trước khi trang hiện.', fix: 'Nén ảnh sang WebP, bỏ plugin / script thừa, bật bộ nhớ đệm. Chấm SEO 200 yếu tố để xem chi tiết LCP, CLS.' }] : [] };
  }

  // 3. Trang đích: trung bình điểm các trang đích đã chấm (mới nhất mỗi trang, bỏ lần lỗi)
  const okLp = lp.filter((a) => a.score != null && !a.error);
  if (okLp.length) {
    const fixes = okLp.flatMap((a) => (a.ai?.fixes || a.facts?.rules?.issues || []).map((f) => ({ level: f.priority === 'cao' ? 'critical' : 'warning', title: f.title, detail: a.url, fix: f.how })));
    out.landing = { score: Math.round(okLp.reduce((s, a) => s + a.score, 0) / okLp.length), at: Math.max(...okLp.map((a) => a.created_at)), issues: fixes,
      facts: okLp.slice(0, 3).map((a) => `${a.url.replace(/^https?:\/\//, '')}: ${a.score}/100`) };
  }

  // 4. SEO kỹ thuật
  const skip = new Set([...SPEED, ...TRUST]);
  const tech = items.filter((i) => (i.g === 'tech' || i.g === 'site') && !skip.has(i.id));
  const tScore = factorScore(tech);
  if (tScore != null) out.seo = { score: tScore, at: seo.created_at, issues: factorIssues(tech), facts: [`${tech.filter((i) => i.s === 'pass').length}/${tech.length} yếu tố đạt`] };

  // 5. Tin cậy & pháp lý: yếu tố SEO 200 + banner đồng ý (từ kiểm tra đo lường)
  const tr = pick(TRUST);
  const site = measure?.site && !measure.site.error ? measure.site : null;
  if (site) tr.push(site.cmp || site.gcm || site.agConsent || site.agBanner
    ? { s: 'pass', w: 2, name: 'Có banner / khai báo đồng ý thu thập dữ liệu', v: 'Có', fix: '' }
    : { s: 'fail', w: 2, name: 'Chưa có banner đồng ý thu thập dữ liệu', v: 'Không thấy công cụ đồng ý cookie hay Consent Mode', fix: 'Thêm banner đồng ý trước khi thu thập dữ liệu cá nhân (Luật 91/2025/QH15; Ads Guard có banner sẵn ở Cài đặt → Dữ liệu cá nhân) và Consent Mode v2 của Google.' });
  const trScore = factorScore(tr);
  if (trScore != null) out.trust = { score: trScore, at: seo?.created_at || measure?.at, issues: factorIssues(tr), facts: [`${tr.filter((i) => i.s === 'pass').length}/${tr.length} mục đạt`] };

  const pillars = PILLARS.map((p) => ({ ...p, ...(out[p.key] || { score: null, issues: [], facts: [] }), issues: (out[p.key]?.issues || []).slice(0, 5) }));
  const have = pillars.filter((p) => p.score != null);
  const score = have.length ? Math.round(have.reduce((s, p) => s + p.score, 0) / have.length) : null;
  // Phần yếu nhất: hiện cạnh điểm tổng để điểm trung bình không che phần đang kém (ví dụ trang đích 30/100)
  const weakest = have.length ? [...have].sort((a, b) => a.score - b.score)[0] : null;
  // Việc nên sửa trước: lỗi nghiêm trọng ở trụ điểm thấp nhất lên đầu
  const todo = pillars.flatMap((p) => p.issues.map((i) => ({ ...i, pillar: p.label, href: i.href || p.href, rank: (i.level === 'critical' ? 0 : 100) + (p.score ?? 100) })))
    .sort((a, b) => a.rank - b.rank).slice(0, 8).map(({ rank, ...x }) => x);
  const url = seo?.url || lp[0]?.url || measure?.site?.url || null;
  return { url, score, weakest: weakest ? { key: weakest.key, label: weakest.label, score: weakest.score } : null, checked: have.length, total: PILLARS.length, pillars, todo, generatedAt: now };
}

export function makeSiteAudit({ seo200, lpaudit, measureCheck, liveMeasure = () => [] }) {
  const live = () => { try { return liveMeasure() || []; } catch { return []; } };
  const read = () => siteAudit({ seo: seo200.status().latest, lp: lpaudit.status().latest, measure: measureCheck.read(), live: live() });
  // Chấm lại cả 3 công cụ gốc (song song). Lỗi của từng công cụ trả về riêng, không làm hỏng cả lần chấm.
  async function run({ url = null } = {}) {
    const st = seo200.status(), target = url || st.latest?.url || st.candidates?.[0] || null;
    const jobs = {
      measure: measureCheck.run({ force: true }),
      landing: lpaudit.run({ trigger: 'manual' }),
      seo: target ? seo200.run({ url: target, keyword: st.latest?.url === target ? st.latest?.keyword || '' : '' }) : Promise.reject(new Error('Chưa biết trang nào để chấm SEO — mở trang SEO và nhập địa chỉ.')),
    };
    const done = await Promise.allSettled(Object.values(jobs));
    const errors = Object.keys(jobs).map((k, i) => (done[i].status === 'rejected' ? { tool: k, error: String(done[i].reason?.message || done[i].reason) } : null)).filter(Boolean);
    return { ...read(), errors };
  }
  return { read, run };
}
