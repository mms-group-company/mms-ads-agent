// 6. "Vì sao CPA tăng?" — tách mức thay đổi chi phí / chuyển đổi (CPA) giữa 2 kỳ thành:
//  • cả tài khoản: do giá click (CPC) hay tỉ lệ chuyển đổi (CVR); CTR và lượng click để tham khảo
//  • từng chiến dịch / thiết bị / cụm từ tìm kiếm: mỗi phần góp bao nhiêu đồng vào mức tăng CPA
// Công thức góp phần (cộng lại đúng bằng mức thay đổi CPA):  góp_i = (ΔChi_i − CPA_trước × ΔChuyểnĐổi_i) ÷ ChuyểnĐổi_kỳ_này
const DEV = { MOBILE: 'Điện thoại', DESKTOP: 'Máy tính', TABLET: 'Máy tính bảng', CONNECTED_TV: 'TV', OTHER: 'Khác' };
const r0 = (x) => Math.round(x || 0);
const pct = (a, b) => (b > 0 ? (a - b) / b * 100 : null);
const money = (v) => `${Math.round(v || 0).toLocaleString('vi-VN')} ₫`;
const sp = (x) => `${x > 0 ? '+' : ''}${Math.round(x)}%`;

export function makeWhyCpa({ db }) {
  const SQL = {
    campaign: `SELECT campaign_id k, MAX(campaign_name) name, SUM(cost) cost, SUM(clicks) clicks, SUM(impressions) imp, SUM(conversions) conv FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY campaign_id`,
    device: `SELECT device k, device name, SUM(cost) cost, SUM(clicks) clicks, SUM(impressions) imp, SUM(conversions) conv FROM ads_device_daily WHERE date BETWEEN ? AND ? GROUP BY device`,
    term: `SELECT term k, term name, MAX(campaign_name) camp, SUM(cost) cost, SUM(clicks) clicks, SUM(impressions) imp, SUM(conversions) conv FROM search_terms_daily WHERE date BETWEEN ? AND ? GROUP BY term`,
  };
  const rows = (dim, a, b) => db.prepare(SQL[dim]).all(a, b);
  const tot = (list) => list.reduce((t, x) => ({ cost: t.cost + (x.cost || 0), clicks: t.clicks + (x.clicks || 0), imp: t.imp + (x.imp || 0), conv: t.conv + (x.conv || 0) }), { cost: 0, clicks: 0, imp: 0, conv: 0 });
  const kpis = (t) => ({ cost: r0(t.cost), clicks: t.clicks, impressions: t.imp, conversions: Math.round(t.conv * 10) / 10,
    cpa: t.conv > 0 ? r0(t.cost / t.conv) : null, cpc: t.clicks ? r0(t.cost / t.clicks) : null,
    cvr: t.clicks ? Math.round(t.conv / t.clicks * 1000) / 10 : null, ctr: t.imp ? Math.round(t.clicks / t.imp * 1000) / 10 : null });

  // Lý do dễ hiểu cho 1 phần (chiến dịch / thiết bị / cụm từ)
  function why(c, p) {
    if (!p.cost && c.cost > 0) return c.conv > 0 ? 'Mới chạy trong kỳ này' : 'Mới chạy, chưa có chuyển đổi';
    if (c.cost > 0 && !c.conv && p.conv > 0) return `Hết ra chuyển đổi (kỳ trước ${Math.round(p.conv)})`;
    if (c.cost > 0 && !c.conv) return 'Tiêu tiền nhưng không có chuyển đổi';
    if (!c.cost && p.cost > 0) return 'Đã ngừng chạy';
    const out = [];
    const dCpc = pct(c.clicks ? c.cost / c.clicks : 0, p.clicks ? p.cost / p.clicks : 0);
    const dCvr = pct(c.clicks ? c.conv / c.clicks : 0, p.clicks ? p.conv / p.clicks : 0);
    const dCost = pct(c.cost, p.cost);
    if (dCpc != null && Math.abs(dCpc) >= 10) out.push(`giá click ${sp(dCpc)}`);
    if (dCvr != null && Math.abs(dCvr) >= 10) out.push(`tỉ lệ chuyển đổi ${sp(dCvr)}`);
    if (dCost != null && Math.abs(dCost) >= 25) out.push(`chi tiêu ${sp(dCost)}`);
    return out.length ? out.join(', ') : 'Thay đổi nhỏ';
  }

  function split(dim, R, P, cpaPrev, convCur) {
    const cur = new Map(rows(dim, R.from, R.to).map((x) => [x.k, x]));
    const prev = new Map(rows(dim, P.from, P.to).map((x) => [x.k, x]));
    const keys = new Set([...cur.keys(), ...prev.keys()]);
    const zero = { cost: 0, clicks: 0, imp: 0, conv: 0 };
    const out = [];
    for (const k of keys) {
      const c = cur.get(k) || { ...zero, name: prev.get(k).name }, p = prev.get(k) || { ...zero };
      // Không có chuyển đổi kỳ này → tính phần "tiền chi thêm" thay cho đồng CPA
      const impact = convCur > 0 ? ((c.cost - p.cost) - cpaPrev * ((c.conv || 0) - (p.conv || 0))) / convCur : (c.cost - p.cost);
      if (!Number.isFinite(impact) || Math.abs(impact) < 1) continue;
      out.push({ key: k, name: dim === 'device' ? (DEV[k] || k) : (c.name || p.name || k), camp: c.camp || p.camp, impact: r0(impact), why: why(c, p),
        cur: kpis(c), prev: kpis(p) });
    }
    out.sort((a, b) => b.impact - a.impact);
    return { worse: out.filter((x) => x.impact > 0).slice(0, 8), better: out.filter((x) => x.impact < 0).sort((a, b) => a.impact - b.impact).slice(0, 5) };
  }

  function report(R, P) {
    const C = tot(rows('campaign', R.from, R.to)), Pv = tot(rows('campaign', P.from, P.to));
    const cur = kpis(C), prev = kpis(Pv);
    const res = { range: { from: R.from, to: R.to }, compare: { from: P.from, to: P.to }, cur, prev, ok: !!(C.cost || Pv.cost) };
    if (!res.ok) return { ...res, summary: 'Chưa có số liệu Google Ads trong 2 kỳ để so sánh.' };
    const cpaPrev = Pv.conv > 0 ? Pv.cost / Pv.conv : 0;
    res.change = cur.cpa != null && prev.cpa != null ? { abs: cur.cpa - prev.cpa, pct: Math.round(pct(cur.cpa, prev.cpa)) } : null;
    // CPA = CPC ÷ CVR → log tách đúng tỉ lệ đóng góp của 2 yếu tố
    if (res.change && cur.cpc && prev.cpc && cur.cvr && prev.cvr) {
      const a = Math.log(cur.cpc / prev.cpc), b = -Math.log(cur.cvr / prev.cvr), s = Math.abs(a) + Math.abs(b) || 1;
      res.factors = [
        { key: 'cpc', label: 'Giá mỗi click (CPC)', cur: cur.cpc, prev: prev.cpc, pct: Math.round(pct(cur.cpc, prev.cpc)), share: Math.round(Math.abs(a) / s * 100), up: a > 0 },
        { key: 'cvr', label: 'Tỉ lệ click → chuyển đổi (CVR)', cur: cur.cvr, prev: prev.cvr, pct: Math.round(pct(cur.cvr, prev.cvr)), share: Math.round(Math.abs(b) / s * 100), up: b > 0 },
      ];
    }
    const hasDev = db.prepare('SELECT 1 FROM ads_device_daily WHERE date BETWEEN ? AND ? LIMIT 1').get(P.from, R.to);
    const hasTerm = db.prepare('SELECT 1 FROM search_terms_daily WHERE date BETWEEN ? AND ? LIMIT 1').get(P.from, R.to);
    res.campaigns = split('campaign', R, P, cpaPrev, C.conv);
    res.devices = hasDev ? split('device', R, P, cpaPrev, C.conv) : null;
    res.terms = hasTerm ? split('term', R, P, cpaPrev, C.conv) : null;
    res.unit = C.conv > 0 ? 'cpa' : 'cost';
    res.summary = summary(res);
    return res;
  }

  function summary(r) {
    if (!r.change) {
      if (!r.cur.conversions && r.cur.cost) return `Kỳ này chi ${money(r.cur.cost)} nhưng chưa có chuyển đổi nào được ghi nhận — kiểm tra mã chuyển đổi trước, sau đó xem các phần tiêu nhiều tiền bên dưới.`;
      return 'Kỳ trước chưa có chuyển đổi nên chưa so được CPA.';
    }
    const { abs, pct: p } = r.change;
    const lines = [];
    if (Math.abs(p) < 5) lines.push(`CPA gần như không đổi (${money(r.prev.cpa)} → ${money(r.cur.cpa)}).`);
    else lines.push(`CPA ${p > 0 ? 'tăng' : 'giảm'} ${Math.abs(p)}% (${money(r.prev.cpa)} → ${money(r.cur.cpa)}, ${abs > 0 ? '+' : ''}${money(abs)}).`);
    if (r.factors && Math.abs(p) >= 5) {
      const main = [...r.factors].sort((a, b) => b.share - a.share)[0];
      lines.push(main.key === 'cpc'
        ? `Nguyên nhân chính (${main.share}%): giá mỗi click ${main.pct > 0 ? 'tăng' : 'giảm'} ${Math.abs(main.pct)}% — thường do đối thủ trả giá cao hơn, điểm chất lượng giảm hoặc chiến lược giá thầu đẩy giá.`
        : `Nguyên nhân chính (${main.share}%): tỉ lệ chuyển đổi ${main.pct > 0 ? 'tăng' : 'giảm'} ${Math.abs(main.pct)}% — xem lại trang đích, cụm từ tìm kiếm kém chất lượng, click ảo hoặc mã chuyển đổi.`);
    }
    const top = r.campaigns.worse[0];
    if (top && p > 0) lines.push(`Chiến dịch kéo CPA lên nhiều nhất: "${top.name}" (+${money(top.impact)} mỗi chuyển đổi — ${top.why}).`);
    const dv = r.devices?.worse[0];
    if (dv && p > 0 && dv.impact > abs * 0.3) lines.push(`Thiết bị: ${dv.name} góp +${money(dv.impact)} (${dv.why}).`);
    const tm = r.terms?.worse[0];
    if (tm && p > 0) lines.push(`Cụm từ tìm kiếm tốn kém nhất: "${tm.name}" (+${money(tm.impact)} — ${tm.why}).`);
    return lines.join(' ');
  }

  return { report };
}
