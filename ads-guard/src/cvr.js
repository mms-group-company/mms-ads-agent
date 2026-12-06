// 🔬 Chỉ số để tối ưu chuyển đổi (cho phòng Digital Marketing).
// Không chỉ cho biết tỉ lệ bao nhiêu, mà ƯỚC LƯỢNG thêm được bao nhiêu khách / tháng nếu sửa từng chỗ,
// để biết việc nào làm trước: bước rơi trong phễu, khoảng cách điện thoại – máy tính, trang đích yếu,
// kênh liên hệ, ý định tìm kiếm, giờ trong ngày, số lần ghé trước khi để lại thông tin.
// Chỉ dùng số tổng hợp — không đọc tên, số điện thoại, email hay nội dung khách gõ.
import { config } from './config.js';
import { pageKey } from './cro.js';
import { compareRange } from './range.js';

const DAY = 86400_000;
const LEAD_OK = "quality IN ('ok','suspect') AND status != 'junk'";
const div = (a, b) => (b ? a / b : null);
const nf = (v, d = 0) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: d }).format(v);
const pc = (v) => (v == null ? '–' : `${nf(v * 100, v < 0.1 ? 1 : 0)}%`);
const money = (v) => (v == null ? '–' : `${nf(Math.round(v))} ₫`);
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
const pathOf = (url) => { const k = pageKey(url || ''); try { return k ? new URL(k).pathname : '(không rõ)'; } catch { return '(không rõ)'; } };
const DEVICE = { mobile: 'Điện thoại', desktop: 'Máy tính', tablet: 'Máy tính bảng' };

// Nhóm ý định tìm kiếm (theo cụm từ khách gõ, đã bỏ dấu)
export const INTENTS = [
  ['brand', 'Tìm đúng tên thương hiệu', null],
  ['urgent', 'Cần gấp', /\b(gap|ngay|khan cap|cap cuu|24\/?7|24h|bay gio|hom nay)\b/],
  ['price', 'Hỏi giá', /\b(gia|bao nhieu|chi phi|bang gia|bao gia|re|tra gop|khuyen mai|uu dai)\b/],
  ['local', 'Tìm địa điểm', /\b(gan|o dau|dia chi|quan \d+|huyen|tphcm|hcm|ha noi|hn|da nang|near|gan day)\b/],
  ['best', 'So sánh / tìm nơi tốt', /\b(tot nhat|uy tin|top|review|danh gia|so sanh|nen chon|o dau tot)\b/],
  ['learn', 'Tìm hiểu kiến thức', /\b(la gi|cach|tai sao|vi sao|co nen|co dau khong|bao lau|kinh nghiem|huong dan|nguyen nhan|trieu chung)\b/],
  ['job', 'Tìm việc / không phải khách', /\b(tuyen dung|viec lam|muc luong|giao trinh|pdf|tai lieu|mien phi)\b/],
];
export function intentOf(term, brand = []) {
  const n = ` ${norm(term).replace(/[^a-z0-9/ ]/g, ' ').replace(/\s+/g, ' ')} `;
  if (brand.some((b) => n.includes(` ${b} `) || n.replace(/ /g, '').includes(b.replace(/ /g, '')))) return 'brand';
  for (const [id, , re] of INTENTS) if (re && re.test(n)) return id;
  return 'other';
}

export function makeCvr({ db, brand = () => [] }) {
  // Mỗi lượt vào trong khoảng: đã xem kỹ? tương tác? ra khách hợp lệ? (1 truy vấn, gộp trong JS)
  function sessions(R) {
    return db.prepare(`SELECT s.id, s.visitor_id, s.landing_url, s.device, s.started_at,
        (s.gclid IS NOT NULL OR s.gbraid IS NOT NULL OR s.wbraid IS NOT NULL) ad,
        (COALESCE(s.max_scroll,0) >= 50 OR COALESCE(s.duration_ms,0) >= 30000) eng,
        EXISTS (SELECT 1 FROM page_events e WHERE e.sid = s.id AND e.name IN ('form_start', 'widget')) OR EXISTS (SELECT 1 FROM conversions c WHERE c.session_id = s.id) act,
        EXISTS (SELECT 1 FROM leads l WHERE l.session_id = s.id AND l.${LEAD_OK}) lead
      FROM sessions s WHERE s.started_at >= ? AND s.started_at < ? AND s.webdriver = 0 AND s.fraud_score < ?`).all(R.since, R.until + 1, config.fraudThreshold)
      // phễu luôn giảm dần: ra khách (kể cả gọi điện/Zalo không qua form) thì coi như đã tương tác và đã xem kỹ
      .map((x) => ({ ...x, act: x.act || x.lead, eng: x.eng || x.act || x.lead }));
  }
  const STEPS = [['visit', 'Vào trang'], ['eng', 'Xem kỹ (cuộn ≥ 50% hoặc ≥ 30 giây)'], ['act', 'Tương tác (điền form / bấm gọi, Zalo)'], ['lead', 'Để lại thông tin hợp lệ']];
  const count = (rows) => ({ visit: rows.length, eng: rows.filter((r) => r.eng).length, act: rows.filter((r) => r.act).length, lead: rows.filter((r) => r.lead).length });
  const rates = (c) => ({ eng: div(c.eng, c.visit), act: div(c.act, c.eng), lead: div(c.lead, c.act), total: div(c.lead, c.visit) });

  function adCost(R) { return db.prepare('SELECT COALESCE(SUM(cost),0) c, COALESCE(SUM(clicks),0) k FROM ads_daily WHERE date BETWEEN ? AND ?').get(R.from, R.to); }

  function report(R) {
    const scale = 30 / Math.max(1, R.days); // quy về "mỗi tháng"
    const rows = sessions(R), ad = rows.filter((r) => r.ad), P = compareRange(R, 'prev'), prevAd = sessions(P).filter((r) => r.ad);
    const pool = ad.length >= 30 ? ad : rows, label = ad.length >= 30 ? 'lượt vào từ quảng cáo' : 'mọi lượt vào web';
    const c = count(pool), cp = count(prevAd.length >= 30 ? prevAd : sessions(P)), r = rates(c), rp = rates(cp);
    const cost = adCost(R), leadsAll = db.prepare(`SELECT COUNT(*) n FROM leads WHERE created_at >= ? AND created_at < ? AND ${LEAD_OK}`).get(R.since, R.until + 1).n;
    const cpl = leadsAll && cost.c ? cost.c / leadsAll : null;
    const opps = [];
    const add = (o) => { if (o.extra > 0.5) opps.push({ ...o, extra: Math.round(o.extra * scale * 10) / 10, value: cpl ? Math.round(o.extra * scale * cpl) : null }); };

    // 1. Phễu: bước nào rơi so với kỳ trước
    const funnel = STEPS.map(([k, name], i) => ({ key: k, name, n: c[k], rate: i ? r[k] : null, prevRate: i ? rp[k] : null, change: i && r[k] != null && rp[k] ? r[k] / rp[k] - 1 : null }));
    for (const s of funnel.slice(1)) {
      if (s.rate == null || s.prevRate == null || c.visit < 50 || s.rate >= s.prevRate * 0.9) continue;
      const before = c[STEPS[STEPS.findIndex((x) => x[0] === s.key) - 1][0]];
      // giữ nguyên các bước sau, chỉ khôi phục bước này về mức kỳ trước
      const after = s.key === 'eng' ? (r.act ?? 0) * (r.lead ?? 0) : s.key === 'act' ? (r.lead ?? 0) : 1;
      add({ kind: 'funnel', title: `Khôi phục bước "${s.name}" về mức kỳ trước`, detail: `Tỉ lệ ${pc(s.rate)}, kỳ trước ${pc(s.prevRate)}.`, extra: before * (s.prevRate - s.rate) * after,
        how: { eng: 'Trang tải chậm hoặc nội dung đầu trang không khớp quảng cáo — kiểm tra tốc độ trên điện thoại, tiêu đề, hình ảnh đầu trang.', act: 'Khách đọc nhưng không bấm: đưa nút gọi / Zalo / form lên màn hình đầu, bật nút liên hệ nổi, thêm ưu đãi rõ ràng.', lead: 'Khách bắt đầu nhưng không gửi: bớt ô bắt buộc, xem ô bị bỏ dở ở 📈 Chuyển đổi → Phễu & form.' }[s.key], link: '/convert#pheu' });
    }
    const leak = funnel.slice(1).filter((s) => s.rate != null).sort((a, b) => a.rate - b.rate)[0] || null;

    // 2. Điện thoại vs máy tính
    const byDev = {};
    for (const x of pool) { const k = x.device === 'mobile' ? 'mobile' : x.device === 'desktop' ? 'desktop' : 'other'; (byDev[k] ||= []).push(x); }
    const devices = Object.entries(byDev).filter(([k]) => k !== 'other').map(([k, xs]) => { const cc = count(xs); return { key: k, name: DEVICE[k], ...cc, ...Object.fromEntries(Object.entries(rates(cc)).map(([a, b]) => ['r_' + a, b])) }; });
    const mob = devices.find((d) => d.key === 'mobile'), desk = devices.find((d) => d.key === 'desktop');
    const devGap = mob && desk && mob.visit >= 30 && desk.visit >= 30 && desk.r_total ? mob.r_total / desk.r_total : null;
    if (devGap != null && devGap < 0.7) add({ kind: 'device', title: 'Nâng tỉ lệ ra khách trên điện thoại', detail: `Điện thoại ${pc(mob.r_total)} so với máy tính ${pc(desk.r_total)} (${mob.visit} lượt vào bằng điện thoại).`,
      extra: mob.visit * (desk.r_total * 0.85 - mob.r_total), how: 'Kiểm tra trang trên điện thoại: tốc độ, chữ dễ đọc, nút gọi/Zalo to và cố định ở cuối màn hình, form ngắn.', link: '/convert#ban-do' });
    else if (devGap != null && devGap > 1.4) add({ kind: 'device', title: 'Nâng tỉ lệ ra khách trên máy tính', detail: `Máy tính ${pc(desk.r_total)} so với điện thoại ${pc(mob.r_total)}.`, extra: desk.visit * (mob.r_total * 0.85 - desk.r_total), how: 'Trên máy tính thêm form ngay màn hình đầu, số điện thoại lớn ở góc trên, nút chat.', link: '/convert#ban-do' });

    // 3. Trang đích: ưu tiên trang nhiều lượt vào mà tỉ lệ ra khách thấp hơn trung bình
    const byPage = new Map();
    for (const x of pool) { const k = pathOf(x.landing_url); if (!byPage.has(k)) byPage.set(k, []); byPage.get(k).push(x); }
    const avg = r.total || 0, costPerVisit = cost.c && ad.length ? cost.c / ad.length : null;
    const pages = [...byPage.entries()].map(([page, xs]) => {
      const cc = count(xs), rr = rates(cc), adN = xs.filter((x) => x.ad).length, spend = costPerVisit ? adN * costPerVisit : null;
      const extra = xs.length >= 30 && rr.total != null && rr.total < avg ? xs.length * (avg - rr.total) : 0;
      // bước yếu nhất của trang so với trung bình
      const weak = [['eng', r.eng], ['act', r.act], ['lead', r.lead]].map(([k, a]) => [k, rr[k] != null && a ? rr[k] / a : null]).filter((x) => x[1] != null).sort((p, q) => p[1] - q[1])[0];
      return { page, visits: xs.length, ad: adN, ...cc, eng: rr.eng, act: rr.act, leadRate: rr.lead, rate: rr.total, spend, cpl: spend && cc.lead ? spend / cc.lead : null, extra: Math.round(extra * scale * 10) / 10, weakStep: weak && weak[1] < 0.8 ? weak[0] : null };
    }).sort((a, b) => b.extra - a.extra || b.visits - a.visits).slice(0, 15);
    const STEP_FIX = { eng: 'khách thoát sớm — sửa phần đầu trang / tốc độ', act: 'khách đọc nhưng không bấm — thêm nút gọi/Zalo, ưu đãi', lead: 'khách bỏ dở form — rút gọn form' };
    for (const p of pages.filter((x) => x.extra > 0).slice(0, 3)) add({ kind: 'page', title: `Sửa trang ${p.page}`, detail: `${p.visits} lượt vào, ra khách ${pc(p.rate)} (trung bình ${pc(avg)})${p.weakStep ? `; yếu nhất: ${STEP_FIX[p.weakStep]}` : ''}.`, extra: p.extra / scale, how: 'Chấm điểm trang bằng AI và chạy A/B ở 📈 Chuyển đổi → Trang đích AI / A/B.', link: '/convert#trang-dich' });

    // 4. Kênh liên hệ: form / gọi / Zalo / nhập tay — kênh nào chốt tốt
    const SRC = { web: 'Form website', call: 'Gọi điện', zalo: 'Zalo', other: 'Nhập tay / khác' };
    const contact = db.prepare(`SELECT COALESCE(source, 'web') s, COUNT(*) total, COALESCE(SUM(${LEAD_OK}),0) valid, COALESCE(SUM(${LEAD_OK} AND (contacted_at IS NOT NULL OR status IN ('contacted','won','lost'))),0) contacted,
        COALESCE(SUM(status = 'won'),0) won, COALESCE(SUM(CASE WHEN status = 'won' THEN value END),0) revenue, AVG(CASE WHEN contacted_at >= created_at THEN (contacted_at - created_at) / 60000.0 END) resp
      FROM leads WHERE created_at >= ? AND created_at < ? GROUP BY 1 ORDER BY total DESC`).all(R.since, R.until + 1)
      .map((x) => ({ key: x.s, name: SRC[x.s] || x.s, ...x, validRate: div(x.valid, x.total), close: div(x.won, x.valid), avgValue: div(x.revenue, x.won) }));
    const widget = db.prepare("SELECT form btn, COUNT(*) n FROM page_events WHERE name = 'widget' AND at >= ? AND at < ? GROUP BY form ORDER BY n DESC").all(R.since, R.until + 1);
    const best = contact.filter((x) => x.valid >= 5 && x.close != null).sort((a, b) => b.close - a.close);
    const contactNote = best.length >= 2 && best[0].close > best[best.length - 1].close * 1.5
      ? `${best[0].name} chốt ${pc(best[0].close)}, cao hơn ${best[best.length - 1].name} (${pc(best[best.length - 1].close)}) — đặt ${best[0].name.toLowerCase()} nổi bật hơn trên trang và quảng cáo (tiện ích cuộc gọi / nút Zalo).` : '';

    // 5. Ý định tìm kiếm (cụm từ khách gõ trên Google Ads)
    const terms = brand();
    const it = new Map([...INTENTS.map(([id, name]) => [id, { id, name, clicks: 0, cost: 0, conv: 0, terms: 0, top: [] }]), ['other', { id: 'other', name: 'Khác', clicks: 0, cost: 0, conv: 0, terms: 0, top: [] }]]);
    for (const t of db.prepare('SELECT term, SUM(clicks) clicks, SUM(cost) cost, SUM(conversions) conv FROM search_terms_daily WHERE date BETWEEN ? AND ? GROUP BY term').all(R.from, R.to)) {
      const g = it.get(intentOf(t.term, terms)); g.clicks += t.clicks || 0; g.cost += t.cost || 0; g.conv += t.conv || 0; g.terms++;
      g.top.push(t);
    }
    const intents = [...it.values()].filter((g) => g.terms).map((g) => ({ ...g, top: g.top.sort((a, b) => b.cost - a.cost).slice(0, 3).map((t) => t.term), cvr: div(g.conv, g.clicks), cpa: g.conv ? g.cost / g.conv : null }))
      .sort((a, b) => b.cost - a.cost);
    const tc = intents.reduce((s, g) => s + g.cost, 0), tv = intents.reduce((s, g) => s + g.conv, 0), tcpa = tv ? tc / tv : null;
    for (const g of intents) {
      g.share = div(g.cost, tc);
      g.verdict = g.cost < tc * 0.03 ? 'small' : !g.conv && g.clicks >= 20 ? 'waste' : tcpa && g.cpa > tcpa * 1.8 ? 'expensive' : tcpa && g.cpa && g.cpa < tcpa * 0.7 ? 'good' : 'ok';
      if ((g.verdict === 'waste' || g.verdict === 'expensive') && ['learn', 'job', 'other', 'best'].includes(g.id) && tcpa) {
        const saved = g.verdict === 'waste' ? g.cost : g.cost - g.conv * tcpa;
        // tiền tiết kiệm đem sang nhóm tốt → thêm khách theo CPA trung bình
        add({ kind: 'intent', title: `${g.id === 'job' || g.id === 'learn' ? 'Loại' : 'Giảm'} cụm từ "${g.name.toLowerCase()}"`, detail: `${money(g.cost)} (${pc(g.share)} chi phí), ${nf(g.conv, 1)} chuyển đổi${g.cpa ? `, ${money(g.cpa)}/chuyển đổi so với trung bình ${money(tcpa)}` : ''}. Ví dụ: ${g.top.map((t) => `"${t}"`).join(', ')}.`,
          extra: saved / tcpa, how: g.id === 'job' || g.id === 'learn' ? 'Thêm từ khóa phủ định (tuyển dụng, là gì, cách...) ở 🎯 Tối ưu → Từ khóa lãng phí.' : 'Hạ giá thầu hoặc tách nhóm quảng cáo riêng với trang đích phù hợp.', link: '/optimize' });
      }
    }

    // 6. Giờ trong ngày & thứ trong tuần (theo lượt vào từ quảng cáo — giờ Việt Nam)
    const hours = Array.from({ length: 24 }, (_, h) => ({ h, visit: 0, lead: 0 })), days = Array.from({ length: 7 }, (_, d) => ({ d, visit: 0, lead: 0 }));
    for (const x of pool) { const t = new Date(x.started_at + 7 * 3600_000), h = t.getUTCHours(), d = (t.getUTCDay() + 6) % 7; hours[h].visit++; days[d].visit++; if (x.lead) { hours[h].lead++; days[d].lead++; } }
    for (const a of [...hours, ...days]) a.rate = div(a.lead, a.visit);
    const blocks = [[0, 6], [6, 9], [9, 12], [12, 14], [14, 18], [18, 21], [21, 24]].map(([a, b]) => { const xs = hours.slice(a, b), v = xs.reduce((s, x) => s + x.visit, 0), l = xs.reduce((s, x) => s + x.lead, 0); return { from: a, to: b, visit: v, lead: l, rate: div(l, v) }; });
    const weakBlocks = blocks.filter((b) => b.visit >= Math.max(20, c.visit * 0.08) && avg && (b.rate ?? 0) < avg * 0.4);
    for (const b of weakBlocks) add({ kind: 'hour', title: `Giảm giá thầu khung ${b.from}h–${b.to}h`, detail: `${b.visit} lượt vào (${pc(div(b.visit, c.visit))}) nhưng tỉ lệ ra khách chỉ ${pc(b.rate)} (trung bình ${pc(avg)}).`,
      extra: costPerVisit && cpl ? (b.visit * costPerVisit * 0.3) / cpl : 0, how: 'Đặt lịch giảm thầu 30–50% cho khung giờ này (🎯 Tối ưu → Quy tắc giờ vàng) và dồn ngân sách sang giờ ra khách.', link: '/optimize' });

    // 7. Hành trình: ghé bao nhiêu lần, sau bao nhiêu ngày mới để lại thông tin
    const ldRows = db.prepare(`SELECT l.created_at t, s.visitor_id v FROM leads l JOIN sessions s ON s.id = l.session_id WHERE l.created_at >= ? AND l.created_at < ? AND l.${LEAD_OK} AND s.visitor_id IS NOT NULL`).all(R.since, R.until + 1);
    const firstSt = db.prepare('SELECT MIN(started_at) f, COUNT(*) n FROM sessions WHERE visitor_id = ? AND started_at <= ?');
    const visitsBefore = [], lagDays = [];
    for (const x of ldRows.slice(0, 2000)) { const f = firstSt.get(x.v, x.t); if (!f?.f) continue; visitsBefore.push(f.n); lagDays.push((x.t - f.f) / DAY); }
    const q = (arr, p) => { if (!arr.length) return null; const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))]; };
    const journey = visitsBefore.length ? {
      leads: visitsBefore.length, firstVisit: visitsBefore.filter((n) => n <= 1).length / visitsBefore.length, avgVisits: visitsBefore.reduce((a, b) => a + b, 0) / visitsBefore.length,
      medianDays: q(lagDays, 0.5), p90Days: q(lagDays, 0.9),
    } : null;
    if (journey) {
      const w = Math.max(7, Math.min(540, Math.ceil((journey.p90Days || 0) + 1)));
      journey.advice = journey.firstVisit >= 0.8 ? 'Đa số khách để lại thông tin ngay lần đầu — tập trung vào trang đích và nút liên hệ hơn là remarketing.'
        : `Chỉ ${pc(journey.firstVisit)} khách liên hệ ngay lần đầu; 90% liên hệ trong vòng ${nf(journey.p90Days, 0)} ngày kể từ lần đầu ghé. Nên chạy remarketing ${w} ngày và đặt thời gian tính chuyển đổi trên Google Ads ≥ ${Math.min(90, Math.max(30, w))} ngày.`;
    }

    opps.sort((a, b) => b.extra - a.extra);
    const totalExtra = Math.round(opps.reduce((s, o) => s + o.extra, 0) * 10) / 10;
    return {
      range: { from: R.from, to: R.to, days: R.days }, basis: label, cpl, totals: c, rates: r, prevRates: rp,
      funnel, leak: leak ? { key: leak.key, name: leak.name, rate: leak.rate } : null,
      devices, devGap, pages, contact, widget, contactNote, intents, intentCpa: tcpa, hours, days, blocks, journey,
      opportunities: opps.slice(0, 10), totalExtra, hasData: c.visit > 0,
    };
  }
  return { report };
}
