// 🔬 Chỉ số để tối ưu chuyển đổi (cho phòng Digital Marketing).
// Không chỉ cho biết tỉ lệ bao nhiêu, mà ƯỚC LƯỢNG thêm được bao nhiêu khách / tháng nếu sửa từng chỗ,
// để biết việc nào làm trước: bước rơi trong phễu, khoảng cách điện thoại – máy tính, trang đích yếu,
// kênh liên hệ, ý định tìm kiếm, giờ trong ngày, số lần ghé trước khi để lại thông tin.
// Chỉ dùng số tổng hợp — không đọc tên, số điện thoại, email hay nội dung khách gõ.
import { config } from './config.js';
import { pageKey, DEFAULT_WIDGET } from './cro.js';
import { compareRange } from './range.js';
import { DEFAULT_SALES } from './sales.js';
import { MODS } from './cro5/index.js';
import { srcKind } from './cro5/abandon.js';

const DAY = 86400_000;
const LEAD_OK = "quality IN ('ok','suspect') AND status != 'junk'";
const div = (a, b) => (b ? a / b : null);
const nf = (v, d = 0) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: d }).format(v);
const pc = (v) => (v == null ? '–' : `${nf(v * 100, v < 0.1 ? 1 : 0)}%`);
const money = (v) => (v == null ? '–' : `${nf(Math.round(v))} ₫`);
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
const pathRaw = (url) => { const k = pageKey(url || ''); try { return k ? new URL(k).pathname : '(không rõ)'; } catch { return '(không rõ)'; } };
// Nhớ sẵn kết quả: cùng một URL lặp lại hàng trăm nghìn lần trong bảng pages (new URL() chậm)
const PATHS = new Map();
const pathOf = (url) => { const u = url || ''; let v = PATHS.get(u); if (v === undefined) { if (PATHS.size >= 50_000) PATHS.clear(); v = pathRaw(u); PATHS.set(u, v); } return v; };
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

// Kiểm định 2 tỉ lệ: thay đổi là thật hay chỉ do ngẫu nhiên (|z| ≥ 1,96 ≈ chắc chắn 95%)
export function zTest(x1, n1, x2, n2) {
  if (!(n1 >= 20 && n2 >= 20)) return null;
  const p = (x1 + x2) / (n1 + n2), se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2));
  return se ? (x1 / n1 - x2 / n2) / se : null;
}
const sureOf = (z) => (z == null ? null : Math.abs(z) >= 1.96);

export function makeCvr({ db, brand = () => [], goal = () => null, work = () => DEFAULT_SALES.work, workSet = () => false, widget = () => ({ ...DEFAULT_WIDGET }),
  callsCfg = () => ({ mode: 'off', pool: [] }), widgetPhone = () => '', biz = () => ({ margin: 40, repeat: 1, fee: 0, aov: 0 }), now = () => Date.now() }) {
  // Mỗi lượt vào trong khoảng: đã xem kỹ? tương tác? ra khách hợp lệ? (1 truy vấn, gộp trong JS)
  function sessions(R) {
    return db.prepare(`SELECT s.id, s.visitor_id, s.landing_url, s.device, s.started_at, COALESCE(s.max_scroll,0) sc, COALESCE(s.duration_ms,0) dur, s.utm_term term, COALESCE(s.load_ms,0) lm, s.referrer ref, s.utm_source us, s.utm_medium um,
        EXISTS (SELECT 1 FROM sessions p WHERE p.visitor_id = s.visitor_id AND p.started_at < s.started_at) ret,
        (s.gclid IS NOT NULL OR s.gbraid IS NOT NULL OR s.wbraid IS NOT NULL) ad,
        (COALESCE(s.max_scroll,0) >= 50 OR COALESCE(s.duration_ms,0) >= 30000) eng,
        EXISTS (SELECT 1 FROM page_events e WHERE e.sid = s.id AND e.name IN ('form_start', 'widget')) OR EXISTS (SELECT 1 FROM conversions c WHERE c.session_id = s.id) act,
        EXISTS (SELECT 1 FROM leads l WHERE l.session_id = s.id AND l.${LEAD_OK}) lead,
        EXISTS (SELECT 1 FROM leads l WHERE l.session_id = s.id AND (l.quality IN ('spam','dup') OR l.status = 'junk')) junk,
        EXISTS (SELECT 1 FROM leads l WHERE l.session_id = s.id AND l.status = 'won') won,
        COALESCE((SELECT SUM(l.value) FROM leads l WHERE l.session_id = s.id AND l.status = 'won'), 0) rev
      FROM sessions s WHERE s.started_at >= ? AND s.started_at < ? AND s.webdriver = 0 AND s.fraud_score < ?`).all(R.since, R.until + 1, config.fraudThreshold)
      // phễu luôn giảm dần: ra khách (kể cả gọi điện/Zalo không qua form) thì coi như đã tương tác và đã xem kỹ
      .map((x) => ({ ...x, act: x.act || x.lead, eng: x.eng || x.act || x.lead }));
  }
  const STEPS = [['visit', 'Vào trang'], ['eng', 'Xem kỹ (cuộn ≥ 50% hoặc ≥ 30 giây)'], ['act', 'Tương tác (điền form / bấm gọi, Zalo)'], ['lead', 'Để lại thông tin hợp lệ']];
  const count = (rows) => ({ visit: rows.length, eng: rows.filter((r) => r.eng).length, act: rows.filter((r) => r.act).length, lead: rows.filter((r) => r.lead).length });
  const rates = (c) => ({ eng: div(c.eng, c.visit), act: div(c.act, c.eng), lead: div(c.lead, c.act), total: div(c.lead, c.visit) });

  function adCost(R) { return db.prepare('SELECT COALESCE(SUM(cost),0) c, COALESCE(SUM(clicks),0) k FROM ads_daily WHERE date BETWEEN ? AND ?').get(R.from, R.to); }

  // Dùng chung cho các mục 🔬 đợt 5 (src/cro5/*.js) — xem hợp đồng ở src/cro5/index.js
  const ctx = { db, config, LEAD_OK, DAY, div, pc, nf, money, norm, pathOf, zTest, sureOf, intentOf, INTENTS, DEVICE, STEPS,
    brand, goal, work, workSet, widgetCfg: widget, callsCfg, widgetPhone, biz, now, sessions, count, rates, adCost };
  // Một mục hỏng không được làm hỏng cả báo cáo
  const safe = (name, fn, fb) => { try { return fn(); } catch (e) { console.error(`[cvr] mục ${name} lỗi:`, e?.message || e); return fb; } };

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
    const funnel = STEPS.map(([k, name], i) => {
      const b = i ? STEPS[i - 1][0] : null, z = i ? zTest(c[k], c[b], cp[k], cp[b]) : null;
      return { key: k, name, n: c[k], rate: i ? r[k] : null, prevRate: i ? rp[k] : null, change: i && r[k] != null && rp[k] ? r[k] / rp[k] - 1 : null, sure: sureOf(z) };
    });
    for (const s of funnel.slice(1)) {
      if (s.rate == null || s.prevRate == null || c.visit < 50 || s.rate >= s.prevRate * 0.9) continue;
      const before = c[STEPS[STEPS.findIndex((x) => x[0] === s.key) - 1][0]];
      // giữ nguyên các bước sau, chỉ khôi phục bước này về mức kỳ trước
      const after = s.key === 'eng' ? (r.act ?? 0) * (r.lead ?? 0) : s.key === 'act' ? (r.lead ?? 0) : 1;
      add({ kind: 'funnel', sure: s.sure, title: `Khôi phục bước "${s.name}" về mức kỳ trước`, detail: `Tỉ lệ ${pc(s.rate)}, kỳ trước ${pc(s.prevRate)}${s.sure === false ? ' — chênh lệch có thể do ngẫu nhiên, theo dõi thêm trước khi sửa lớn' : s.sure ? ' — giảm thật (chắc chắn ≥ 95%)' : ''}.`, extra: before * (s.prevRate - s.rate) * after,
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
    const anySales = !!db.prepare("SELECT 1 FROM leads WHERE status IN ('won','lost') LIMIT 1").get();
    const byPage = new Map();
    for (const x of pool) { const k = pathOf(x.landing_url); if (!byPage.has(k)) byPage.set(k, []); byPage.get(k).push(x); }
    const avg = r.total || 0, costPerVisit = cost.c && ad.length ? cost.c / ad.length : null;
    const pages = [...byPage.entries()].map(([page, xs]) => {
      const cc = count(xs), rr = rates(cc), adN = xs.filter((x) => x.ad).length, spend = costPerVisit ? adN * costPerVisit : null;
      const extra = xs.length >= 30 && rr.total != null && rr.total < avg ? xs.length * (avg - rr.total) : 0;
      // bước yếu nhất của trang so với trung bình
      const weak = [['eng', r.eng], ['act', r.act], ['lead', r.lead]].map(([k, a]) => [k, rr[k] != null && a ? rr[k] / a : null]).filter((x) => x[1] != null).sort((p, q) => p[1] - q[1])[0];
      // chất lượng khách của trang: rác bao nhiêu, chốt bao nhiêu, doanh thu mỗi lượt vào
      const junk = xs.filter((x) => x.junk).length, won = xs.filter((x) => x.won).length, rev = xs.reduce((a, x) => a + (x.rev || 0), 0);
      const spamRate = div(junk, junk + cc.lead), close = div(won, cc.lead);
      const quality = cc.lead + junk >= 5 && spamRate >= 0.4 ? 'spam' : anySales && cc.lead >= 10 && !won ? 'nowon' : null;
      return { page, visits: xs.length, ad: adN, ...cc, eng: rr.eng, act: rr.act, leadRate: rr.lead, rate: rr.total, spend, cpl: spend && cc.lead ? spend / cc.lead : null, extra: Math.round(extra * scale * 10) / 10, weakStep: weak && weak[1] < 0.8 ? weak[0] : null,
        junk, spamRate, won, close: anySales ? close : null, rpv: anySales ? rev / xs.length : null, roas: spend && anySales ? rev / spend : null, quality };
    }).sort((a, b) => b.extra - a.extra || b.visits - a.visits).slice(0, 15);
    const STEP_FIX = { eng: 'khách thoát sớm — sửa phần đầu trang / tốc độ', act: 'khách đọc nhưng không bấm — thêm nút gọi/Zalo, ưu đãi', lead: 'khách bỏ dở form — rút gọn form' };
    for (const p of pages.filter((x) => x.extra > 0).slice(0, 3)) add({ kind: 'page', title: `Sửa trang ${p.page}`, detail: `${p.visits} lượt vào, ra khách ${pc(p.rate)} (trung bình ${pc(avg)})${p.weakStep ? `; yếu nhất: ${STEP_FIX[p.weakStep]}` : ''}.`, extra: p.extra / scale, how: 'Chấm điểm trang bằng AI và chạy A/B ở 📈 Chuyển đổi → Trang đích AI / A/B.', link: '/convert#trang-dich' });

    // 3b. Trang × thiết bị: trang nào kém riêng trên điện thoại
    const devPages = [...byPage.entries()].map(([page, xs]) => {
      const m = xs.filter((x) => x.device === 'mobile'), d = xs.filter((x) => x.device === 'desktop');
      const mr = div(m.filter((x) => x.lead).length, m.length), dr = div(d.filter((x) => x.lead).length, d.length);
      return { page, mobile: m.length, desktop: d.length, mRate: mr, dRate: dr, gap: mr != null && dr ? mr / dr : null };
    }).filter((x) => x.mobile >= 30 && x.desktop >= 30).sort((a, b) => b.mobile + b.desktop - a.mobile - a.desktop).slice(0, 10);
    if (!(devGap != null && devGap < 0.7)) for (const x of devPages.filter((y) => y.gap != null && y.gap < 0.5).slice(0, 2))
      add({ kind: 'devpage', title: `Sửa trang ${x.page} trên điện thoại`, detail: `Trên điện thoại ra khách ${pc(x.mRate)}, máy tính ${pc(x.dRate)} (${x.mobile} lượt vào bằng điện thoại).`,
        extra: x.mobile * (x.dRate * 0.85 - x.mRate), how: 'Mở trang này trên điện thoại: kiểm tra nút gọi/Zalo có bị che, form có quá dài, ảnh có làm trang tải chậm. Xem bản đồ click lọc theo điện thoại.', link: '/convert#ban-do' });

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

    // 8. Độ sâu đọc trang: khách cuộn / ở lại bao lâu thì mới liên hệ → đặt nút liên hệ ở đâu
    const depth = depthOf(pool, avg);
    if (depth.shallow) add({ kind: 'depth', title: 'Đưa nút liên hệ lên sớm hơn trên trang', detail: depth.advice, extra: depth.shallow.n * (depth.shallow.deepRate - depth.shallow.rate) * 0.1,
      how: 'Đặt nút gọi / Zalo / form ngắn ngay màn hình đầu, lặp lại sau mỗi phần nội dung; tóm tắt ưu đãi + giá ngay đầu trang. Kiểm tra bằng A/B ở 📈 Chuyển đổi.', link: '/convert#ab' });

    // 9. Ý định tìm kiếm × trang đích (cần utm_term={keyword} trong mẫu theo dõi Google Ads)
    const match = matchOf(pool, terms);
    const pl = (p) => (p === '/' ? 'trang chủ' : `trang ${p}`);
    for (const m of match.fixes.filter((x) => !['other', 'learn', 'job'].includes(x.id)).slice(0, 3)) add({ kind: 'match', title: `Khách tìm "${m.name.toLowerCase()}" nên vào ${pl(m.best.page)}`, detail: `Đang vào ${pl(m.page.page)}: ${m.page.visits} lượt, ra khách ${pc(m.page.rate)}; ${pl(m.best.page)} ra khách ${pc(m.best.rate)} với cùng nhóm khách.`,
      extra: m.page.visits * (m.best.rate - m.page.rate) * 0.5, how: 'Đổi URL cuối cùng của nhóm quảng cáo/từ khóa thuộc nhóm ý định này sang trang tốt hơn, hoặc thêm nội dung đúng ý định (bảng giá, địa chỉ, cam kết…) vào trang đang dùng.', link: '/optimize' });

    // 10. Tốc độ gọi lại → tỉ lệ chốt (mất bao nhiêu đơn vì gọi chậm)
    const speed = speedOf(R, scale);

    // 11. Tín hiệu chuyển đổi gửi cho Google (Google học sai thì giá thầu tự động tìm sai khách)
    const signal = signalOf(R, journey, cost, leadsAll);

    // 13. Tốc độ tải thật (đo trên máy khách) → tỉ lệ ra khách
    const load = loadOf(pool);
    if (load.slow) add({ kind: 'load', title: 'Tăng tốc trang (đang chậm trên máy khách)', detail: `${pc(load.slow.share)} lượt vào phải chờ trên 4 giây mới thấy nội dung chính, ra khách ${pc(load.slow.rate)} so với ${pc(load.fastRate)} ở lượt vào tải nhanh (dưới 2,5 giây).`,
      extra: load.slow.n * (load.fastRate - load.slow.rate) * 0.5, how: 'Nén ảnh (WebP, ≤ 200KB), bỏ bớt plugin/chat/pixel không cần, dùng hosting/CDN gần Việt Nam; ưu tiên trang đích nhiều lượt vào nhất. Kiểm tra bằng PageSpeed Insights trên điện thoại.', link: '/convert#trang-dich' });

    // 14. Trang giúp ra khách: khách có xem trang này thì ra khách nhiều hơn bao nhiêu lần
    const assist = assistOf(R, pool);
    const ab = assist.rows.find((x) => x.lift >= 2 && x.share < 0.3 && !x.landing);
    if (ab) add({ kind: 'assist', title: `Dẫn khách tới trang ${ab.page}`, detail: `Khách có xem ${ab.page} ra khách ${pc(ab.rateWith)}, gấp ${nf(ab.lift, 1)} lần khách không xem (${pc(ab.rateWithout)}) — nhưng chỉ ${pc(ab.share)} lượt vào ghé trang này.`,
      extra: (assist.total - ab.n) * (ab.rateWith - ab.rateWithout) * 0.1, how: 'Thêm liên kết / nút nổi bật tới trang này từ trang đích (ví dụ "Xem bảng giá", "Xem ca thực tế"), hoặc đưa nội dung chính của trang này vào trang đích.', link: '/convert#trang-dich' });

    // 18. Xu hướng 8 tuần (tuần kết thúc ở ngày cuối của khoảng đang xem)
    const trend = trendOf(R);
    // 19. Thử nghiệm A/B cần chạy bao lâu
    const planner = planOf(R, c, r, pages);

    // 15. Nguồn truy cập & khách mới / quay lại
    const sources = sourcesOf(rows);

    // 12. Dự phóng / mô phỏng: cần tỉ lệ ra khách bao nhiêu để đạt mục tiêu tháng
    const visitsM = c.visit * scale, leadsM = c.lead * scale, g = goal();
    const pacing = { visitsMonth: Math.round(visitsM), leadsMonth: Math.round(leadsM * 10) / 10, costMonth: cost.c * scale, rate: r.total, cpc: cost.k ? cost.c / cost.k : null, cpl,
      goalLeads: g || null, needRate: g && visitsM ? g / visitsM : null, base: label };

    // 21–26. Các mục đợt 5 (mỗi mục một file trong src/cro5/)
    const env = { R, scale, pool, rows, label, costPerVisit, cost, cpl, avg, leadsAll, journey, speed, intents, blocks, anySales, totals: c, rates: r, opportunities: opps };
    const mods = {};
    for (const m of MODS) {
      const out = safe(m.KEY, () => m.run(ctx, env), null) || { ready: false };
      const { opportunities: mo = [], ...data } = out;
      mods[m.KEY] = data;
      for (const o of mo) if (o && Number.isFinite(o.extra)) add(o);
    }

    opps.sort((a, b) => b.extra - a.extra);
    const totalExtra = Math.round(opps.reduce((s, o) => s + o.extra, 0) * 10) / 10;
    return {
      range: { from: R.from, to: R.to, days: R.days }, basis: label, cpl, totals: c, rates: r, prevRates: rp,
      funnel, leak: leak ? { key: leak.key, name: leak.name, rate: leak.rate } : null,
      devices, devGap, pages, contact, widget, contactNote, intents, intentCpa: tcpa, hours, days, blocks, journey,
      load, assist, sources, devPages, trend, planner, changes: changes(),
      depth, match: { ready: match.ready, rows: match.rows, tagged: match.tagged }, speed, signal, pacing,
      ...mods,
      opportunities: opps.slice(0, 12), totalExtra, hasData: c.visit > 0,
    };
  }
  // Báo cáo dùng lại trong 60 giây (cho nguồn cơ hội / chỉ số gọi lặp lại cùng khoảng ngày)
  const memo = new Map();
  function cached(R) {
    const k = `${R.since}|${R.until}|${Math.floor(now() / 60000)}`;
    if (!memo.has(k)) { if (memo.size > 8) memo.clear(); memo.set(k, report(R)); }
    return memo.get(k);
  }
  const runModule = (key, R) => cached(R)[key] || { ready: false };
  // ---------- 18. Xu hướng 8 tuần ----------
  function trendOf(R) {
    const end = R.until + 1, since = end - 56 * DAY;
    const xs = sessions({ since, until: end - 1 }), pool = xs.filter((x) => x.ad).length >= 100 ? xs.filter((x) => x.ad) : xs;
    const weeks = Array.from({ length: 8 }, (_, i) => { const a = since + i * 7 * DAY; return { from: new Date(a + 7 * 3600_000).toISOString().slice(0, 10), to: new Date(a + 7 * DAY - 1 + 7 * 3600_000).toISOString().slice(0, 10), rows: [] }; });
    for (const x of pool) { const i = Math.floor((x.started_at - since) / (7 * DAY)); if (i >= 0 && i < 8) weeks[i].rows.push(x); }
    const out = weeks.map((w) => { const cc = count(w.rows), rr = rates(cc); return { from: w.from, to: w.to, ...cc, eng: rr.eng, act: rr.act, leadStep: rr.lead, rate: rr.total }; });
    // xu hướng: 4 tuần gần nhất so với 4 tuần trước (kiểm định)
    const sum = (a) => a.reduce((s2, w) => ({ v: s2.v + w.visit, l: s2.l + w.lead }), { v: 0, l: 0 }), A = sum(out.slice(4)), B = sum(out.slice(0, 4));
    const z = zTest(A.l, A.v, B.l, B.v);
    return { weeks: out, dir: z == null ? null : z >= 1.96 ? 'up' : z <= -1.96 ? 'down' : 'flat', recent: div(A.l, A.v), before: div(B.l, B.v) };
  }

  // ---------- 19. Thử nghiệm A/B cần bao nhiêu ngày ----------
  // Cỡ mẫu mỗi phiên bản (độ tin cậy 95%, khả năng phát hiện 80%): n ≈ 7,85 × [p₁(1−p₁) + p₂(1−p₂)] ÷ (p₂ − p₁)²
  function planOf(R, c, r, pages) {
    const need = (p, lift) => { const p2 = p * (1 + lift); return p > 0 && p2 < 1 ? Math.ceil((7.85 * (p * (1 - p) + p2 * (1 - p2))) / (p2 - p) ** 2) : null; };
    const row = (name, visits, p) => { const daily = visits / Math.max(1, R.days);
      return { name, daily: Math.round(daily * 10) / 10, rate: p, lifts: [0.1, 0.2, 0.3, 0.5].map((L) => { const n = p ? need(p, L) : null, d = n && daily ? Math.ceil((2 * n) / daily) : null; return { lift: L, perVariant: n, days: d && d <= 365 ? d : null }; }) }; };
    const rows = [row('Cả website', c.visit, r.total)];
    for (const p of pages.filter((x) => x.visits >= 50 && x.rate).sort((a, b) => b.visits - a.visits).slice(0, 5)) rows.push(row(p.page, p.visits, p.rate));
    return { rows };
  }

  // ---------- 13. Tốc độ tải ----------
  function loadOf(pool) {
    const xs = pool.filter((x) => x.lm > 0), B = [[0, 2500, 'Dưới 2,5 giây (nhanh)'], [2500, 4000, '2,5 – 4 giây'], [4000, 1e9, 'Trên 4 giây (chậm)']];
    const rows = B.map(([a, b, label]) => { const ys = xs.filter((x) => x.lm >= a && x.lm < b), l = ys.filter((x) => x.lead).length; return { label, n: ys.length, share: div(ys.length, xs.length), lead: l, rate: div(l, ys.length) }; });
    const med = (arr) => { if (!arr.length) return null; const s2 = arr.map((x) => x.lm).sort((a, b) => a - b); return s2[Math.floor((s2.length - 1) / 2)]; };
    const devices = ['mobile', 'desktop'].map((d) => { const ys = xs.filter((x) => x.device === d); return { key: d, name: DEVICE[d], n: ys.length, median: med(ys), slow: div(ys.filter((x) => x.lm >= 4000).length, ys.length) }; }).filter((d) => d.n);
    const fast = rows[0], slow = rows[2];
    const out = { ready: xs.length >= 30, measured: xs.length, rows, devices, median: med(xs), fastRate: fast.rate, slow: null };
    if (out.ready && slow.n >= 30 && fast.n >= 30 && fast.rate > (slow.rate ?? 0) * 1.2) out.slow = { n: slow.n, share: slow.share, rate: slow.rate ?? 0 };
    return out;
  }

  // ---------- 14. Trang giúp ra khách ----------
  function assistOf(R, pool) {
    const ids = new Map(pool.map((x) => [x.id, x])), seen = new Map();
    for (const p of db.prepare('SELECT p.sid, p.url FROM pages p JOIN sessions s ON s.id = p.sid WHERE s.started_at >= ? AND s.started_at < ?').all(R.since, R.until + 1)) {
      if (!ids.has(p.sid)) continue; const k = pathOf(p.url);
      if (!seen.has(k)) seen.set(k, new Set()); seen.get(k).add(p.sid);
    }
    const total = pool.length, totalLead = pool.filter((x) => x.lead).length, land = new Map();
    for (const x of pool) { const k = pathOf(x.landing_url); land.set(k, (land.get(k) || 0) + 1); }
    const rows = [];
    for (const [page, set] of seen) {
      // bỏ trang cảm ơn / hoàn tất (khách xem SAU khi đã gửi thông tin)
      if (/cam-?on|thank|success|thanh-?cong|hoan-?tat|confirm/i.test(page)) continue;
      const n = set.size; if (n < 30 || total - n < 30) continue;
      let l = 0; for (const id of set) if (ids.get(id).lead) l++;
      const rw = l / n, ro = (totalLead - l) / (total - n);
      rows.push({ page, n, share: n / total, rateWith: rw, rateWithout: ro, lift: ro ? rw / ro : rw ? 99 : 1, landing: (land.get(page) || 0) / n > 0.6 });
    }
    rows.sort((a, b) => b.lift - a.lift);
    return { ready: total >= 100, total, rows: rows.slice(0, 12) };
  }

  // ---------- 15. Nguồn truy cập & khách mới / quay lại ----------
  function sourcesOf(rows) {
    const SRC = { ads: 'Quảng cáo Google', organic: 'Tìm kiếm tự nhiên', social: 'Mạng xã hội', referral: 'Website khác', direct: 'Gõ trực tiếp / không rõ' };
    const kind = srcKind; // dùng chung với mục 🔁 bỏ dở form
    const agg = (keyFn, names) => { const m = new Map(); for (const x of rows) { const k = keyFn(x); if (!m.has(k)) m.set(k, { key: k, name: names[k], visit: 0, eng: 0, lead: 0 }); const o = m.get(k); o.visit++; if (x.eng) o.eng++; if (x.lead) o.lead++; }
      return [...m.values()].map((o) => ({ ...o, engRate: div(o.eng, o.visit), rate: div(o.lead, o.visit) })).sort((a, b) => b.visit - a.visit); };
    const channels = agg(kind, SRC), visitors = agg((x) => (x.ret ? 'back' : 'new'), { new: 'Khách mới (lần đầu ghé)', back: 'Khách quay lại' });
    const nw = visitors.find((v) => v.key === 'new'), bk = visitors.find((v) => v.key === 'back');
    const note = nw && bk && nw.visit >= 30 && bk.visit >= 30 && nw.rate != null && bk.rate > nw.rate * 1.5
      ? `Khách quay lại ra khách ${pc(bk.rate)}, gấp ${nf(bk.rate / (nw.rate || 1e-9), 1)} lần khách mới (${pc(nw.rate)}) → remarketing (hiển thị lại quảng cáo cho người đã ghé) đáng đầu tư.` : '';
    return { channels, visitors, note };
  }

  // ---------- 16. Nhật ký thay đổi trang + đo trước / sau ----------
  const getS = (k) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value;
  const setS = (k, v) => db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').run(k, v, Date.now());
  const normPage = (p) => { p = String(p || '').trim(); if (!p || p === '*') return '*'; try { if (/^https?:/i.test(p)) p = new URL(p).pathname; } catch { /* giữ nguyên */ } p = ('/' + p.replace(/^\/+/, '')).replace(/\/+$/, ''); return p || '/'; };
  function listChanges() { try { return JSON.parse(getS('cro_changes') || '[]'); } catch { return []; } }
  function addChange(b = {}, who = '') {
    const date = String(b.date || '').slice(0, 10), note = String(b.note || '').trim().slice(0, 300);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Date.parse(date)) throw new Error('Ngày không hợp lệ');
    if (!note) throw new Error('Ghi rõ đã thay đổi gì');
    const list = listChanges(); const id = Math.max(0, ...list.map((x) => x.id)) + 1;
    list.unshift({ id, date, page: normPage(b.page), note, by: String(who).slice(0, 60), at: Date.now() });
    setS('cro_changes', JSON.stringify(list.slice(0, 100)));
    return changes();
  }
  function delChange(id) { setS('cro_changes', JSON.stringify(listChanges().filter((x) => x.id !== Number(id)))); return changes(); }
  function changes(now = Date.now()) {
    const W = 14, today = Date.parse(new Date(now + 7 * 3600_000).toISOString().slice(0, 10) + 'T00:00:00+07:00');
    const q = db.prepare(`SELECT s.landing_url u, EXISTS (SELECT 1 FROM leads l WHERE l.session_id = s.id AND l.${LEAD_OK}) lead FROM sessions s WHERE s.started_at >= ? AND s.started_at < ? AND s.webdriver = 0 AND s.fraud_score < ?`);
    const stat = (a, b, page) => { let n = 0, l = 0; for (const x of q.all(a, b, config.fraudThreshold)) if (page === '*' || normPage(pathOf(x.u)) === page) { n++; if (x.lead) l++; } return { n, lead: l, rate: div(l, n) }; };
    return listChanges().map((c) => {
      const t0 = Date.parse(c.date + 'T00:00:00+07:00'), after = Math.max(0, Math.min(W, Math.floor((today - t0) / DAY) - 1));
      const before = stat(t0 - W * DAY, t0, c.page), aft = after ? stat(t0 + DAY, t0 + DAY + after * DAY, c.page) : { n: 0, lead: 0, rate: null };
      const z = zTest(aft.lead, aft.n, before.lead, before.n);
      const verdict = after < 3 ? 'wait' : before.n < 50 || aft.n < 50 ? 'few' : z >= 1.96 ? 'up' : z <= -1.96 ? 'down' : 'same';
      return { ...c, days: after, before, after: aft, change: before.rate && aft.rate != null ? aft.rate / before.rate - 1 : null, verdict };
    });
  }

  // ---------- 17. Cảnh báo tỉ lệ ra khách giảm thật (7 ngày qua so với 28 ngày trước đó) ----------
  function alertCheck(now = Date.now()) {
    const d = (n) => new Date(now + 7 * 3600_000 - n * DAY).toISOString().slice(0, 10);
    const mk = (a, b) => { const since = Date.parse(d(a) + 'T00:00:00+07:00'), until = Date.parse(d(b) + 'T00:00:00+07:00') + DAY - 1; return { from: d(a), to: d(b), since, until, days: a - b + 1 }; };
    const cur = sessions(mk(7, 1)), base = sessions(mk(35, 8));
    const pick = (xs) => (xs.filter((x) => x.ad).length >= 100 ? xs.filter((x) => x.ad) : xs);
    const a = count(pick(cur)), b = count(pick(base));
    if (a.visit < 100 || b.visit < 200) return null;
    const ra = div(a.lead, a.visit), rb = div(b.lead, b.visit), z = zTest(a.lead, a.visit, b.lead, b.visit);
    if (!rb || z == null || z > -2.58 || ra > rb * 0.8) return null;
    const steps = STEPS.slice(1).map(([k, name], i) => { const pk = STEPS[i][0]; return { name, z: zTest(a[k], a[pk], b[k], b[pk]), ra: div(a[k], a[pk]), rb: div(b[k], b[pk]) }; }).filter((x) => x.z != null).sort((p, q2) => p.z - q2.z);
    const w = steps[0];
    return { rate: ra, base: rb, change: ra / rb - 1, step: w && w.z <= -1.96 ? w : null,
      text: `🔻 Tỉ lệ ra khách 7 ngày qua: ${pc(ra)} — giảm ${Math.round((1 - ra / rb) * 100)}% so với 4 tuần trước (${pc(rb)}), chắc chắn không phải ngẫu nhiên.` + (w && w.z <= -1.96 ? `\nBước rơi nhiều nhất: "${w.name}" ${pc(w.rb)} → ${pc(w.ra)}.` : '') };
  }

  // ---------- 8. Độ sâu đọc trang ----------
  function depthOf(pool, avg) {
    const SB = [[0, 25, 'Dưới 25% trang'], [25, 50, '25 – 50%'], [50, 75, '50 – 75%'], [75, 1e9, 'Từ 75% trở xuống cuối']];
    const TB = [[0, 10, 'Dưới 10 giây'], [10, 30, '10 – 30 giây'], [30, 60, '30 – 60 giây'], [60, 180, '1 – 3 phút'], [180, 1e12, 'Trên 3 phút']];
    const bucket = (B, f) => B.map(([a, b, label]) => { const xs = pool.filter((x) => f(x) >= a && f(x) < b), l = xs.filter((x) => x.lead).length; return { label, n: xs.length, share: div(xs.length, pool.length), lead: l, rate: div(l, xs.length) }; });
    const scroll = bucket(SB, (x) => x.sc), time = bucket(TB, (x) => x.dur / 1000);
    const sh = pool.filter((x) => x.sc < 50), dp = pool.filter((x) => x.sc >= 50);
    const rs = div(sh.filter((x) => x.lead).length, sh.length), rd = div(dp.filter((x) => x.lead).length, dp.length);
    const out = { scroll, time, advice: '', shallow: null, quick: time[0].share };
    const notes = [];
    if (pool.length >= 100 && sh.length / pool.length >= 0.4 && rd && (rs ?? 0) < rd * 0.5) {
      out.shallow = { n: sh.length, share: sh.length / pool.length, rate: rs ?? 0, deepRate: rd };
      notes.push(`${pc(sh.length / pool.length)} lượt vào không cuộn tới nửa trang và gần như không liên hệ (${pc(rs)}), trong khi khách cuộn quá nửa ra khách ${pc(rd)} → phần lớn khách chưa kịp thấy nút liên hệ / lời mời.`);
    }
    if (pool.length >= 100 && time[0].share >= 0.4) notes.push(`${pc(time[0].share)} lượt vào rời trang trong 10 giây — thường do trang tải chậm trên điện thoại hoặc nội dung đầu trang không khớp quảng cáo.`);
    const top = scroll.filter((b) => b.n >= 20 && b.rate != null).sort((a, b) => b.rate - a.rate)[0];
    if (!notes.length && top && avg && top !== scroll[0]) notes.push(`Khách cuộn ${top.label.toLowerCase()} ra khách nhiều nhất (${pc(top.rate)}).`);
    out.advice = notes.join(' ');
    return out;
  }

  // ---------- 9. Ý định × trang đích ----------
  function matchOf(pool, terms) {
    const tagged = pool.filter((x) => x.term && !/^\{.*\}$/.test(x.term));
    const out = { ready: tagged.length >= 30, tagged: tagged.length, rows: [], fixes: [] };
    if (!out.ready) return out;
    const by = new Map();
    for (const x of tagged) { const k = intentOf(x.term, terms); if (!by.has(k)) by.set(k, []); by.get(k).push(x); }
    const NAME = Object.fromEntries([...INTENTS.map(([id, n]) => [id, n]), ['other', 'Khác']]);
    for (const [id, xs] of by) {
      const pg = new Map();
      for (const x of xs) { const p = pathOf(x.landing_url); if (!pg.has(p)) pg.set(p, { page: p, visits: 0, lead: 0 }); const o = pg.get(p); o.visits++; if (x.lead) o.lead++; }
      const pages = [...pg.values()].map((p) => ({ ...p, rate: p.lead / p.visits })).sort((a, b) => b.visits - a.visits);
      const lead = xs.filter((x) => x.lead).length, ok = pages.filter((p) => p.visits >= 15), best = ok.slice().sort((a, b) => b.rate - a.rate)[0] || null;
      out.rows.push({ id, name: NAME[id], visits: xs.length, lead, rate: lead / xs.length, pages: pages.slice(0, 4), best: best && ok.length >= 2 ? best.page : null });
      if (best && best.rate > 0) for (const p of ok) if (p !== best && p.rate < best.rate * 0.5) out.fixes.push({ id, name: NAME[id], page: p, best });
    }
    out.rows.sort((a, b) => b.visits - a.visits);
    out.fixes.sort((a, b) => b.page.visits * (b.best.rate - b.page.rate) - a.page.visits * (a.best.rate - a.page.rate));
    return out;
  }

  // ---------- 10. Tốc độ gọi lại → tỉ lệ chốt ----------
  function speedOf(R, scale) {
    const anySales = !!db.prepare("SELECT 1 FROM leads WHERE contacted_at IS NOT NULL OR status IN ('won','lost') LIMIT 1").get();
    if (!anySales) return { ready: false, rows: [], loss: null };
    const B = [[0, 5, 'Trong 5 phút'], [5, 15, '5 – 15 phút'], [15, 60, '15 – 60 phút'], [60, 240, '1 – 4 giờ'], [240, 1e12, 'Sau 4 giờ']];
    const rows = B.map(([a, b, label]) => ({ label, n: 0, won: 0, rev: 0 })), never = { label: 'Chưa gọi (quá 1 ngày)', n: 0, won: 0, rev: 0, never: true };
    const now = Date.now();
    // Khách gọi điện thì đã nói chuyện ngay → chỉ xét khách để lại thông tin (form, Zalo, nhập tay)
    for (const l of db.prepare(`SELECT created_at, contacted_at, status, value FROM leads WHERE created_at >= ? AND created_at < ? AND ${LEAD_OK} AND COALESCE(source,'web') != 'call'`).all(R.since, R.until + 1)) {
      let o = null;
      if (l.contacted_at && l.contacted_at >= l.created_at) { const m = (l.contacted_at - l.created_at) / 60000; o = rows[B.findIndex(([a, b]) => m >= a && m < b)]; }
      else if (!l.contacted_at && l.status === 'new' && l.created_at < now - DAY) o = never;
      if (!o) continue;
      o.n++; if (l.status === 'won') { o.won++; o.rev += l.value || 0; }
    }
    const all = [...rows, never].filter((x) => x.n);
    for (const x of all) x.close = div(x.won, x.n);
    const fastN = rows[0].n + rows[1].n, fastW = rows[0].won + rows[1].won, fastClose = fastN >= 5 ? fastW / fastN : null;
    const wonAll = all.reduce((s, x) => s + x.won, 0), revAll = all.reduce((s, x) => s + x.rev, 0), aov = wonAll ? revAll / wonAll : null;
    let lost = 0, slowN = 0;
    for (const x of [...rows.slice(2), never]) { if (!x.n) continue; slowN += x.n; if (fastClose != null && x.n >= 3) lost += x.n * Math.max(0, fastClose - x.close) * 0.5; }
    const total = all.reduce((s, x) => s + x.n, 0);
    const loss = fastClose != null && lost > 0.2 ? { orders: Math.round(lost * scale * 10) / 10, money: aov ? Math.round(lost * scale * aov) : null, slowShare: div(slowN, total), fastClose } : null;
    return { ready: total >= 5, rows: all, fastClose, aov, loss,
      advice: loss ? `${pc(loss.slowShare)} khách được gọi lại sau 15 phút hoặc chưa gọi. Khách gọi trong 15 phút chốt ${pc(fastClose)} — nếu nhóm gọi chậm chốt được một nửa mức chênh đó, thêm ~${nf(loss.orders, 1)} đơn/tháng${loss.money ? ` (≈ ${money(loss.money)})` : ''}. Bật nhắc gọi qua Telegram/Zalo ở 💬 Khách tiềm năng → Sale.` : '' };
  }

  // ---------- 11. Tín hiệu chuyển đổi gửi cho Google ----------
  function signalOf(R, journey, cost, leadsAll) {
    const s0 = R.since, s1 = R.until + 1, checks = [];
    const add = (id, name, status, value, detail, fix) => checks.push({ id, name, status, value, detail, fix });
    // a. Khách gọi / Zalo không rõ đến từ đâu
    const cz = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM((session_id IS NULL OR session_id = '') AND (gclid IS NULL OR gclid = '')),0) un FROM leads WHERE created_at >= ? AND created_at < ? AND ${LEAD_OK} AND source IN ('call','zalo')`).get(s0, s1);
    if (cz.n >= 5) { const r = cz.un / cz.n; add('untracked', 'Khách gọi điện / Zalo biết được nguồn', r > 0.5 ? 'bad' : r > 0.25 ? 'warn' : 'ok', `${pc(1 - r)} biết nguồn`, `${cz.un}/${cz.n} khách gọi điện hoặc Zalo không gắn được với lượt click nào → Google không biết quảng cáo nào ra khách này.`, 'Bật số điện thoại theo nguồn (📈 Chuyển đổi → 📞 Theo dõi cuộc gọi) và dùng nút Zalo của Ads Guard thay cho link Zalo trực tiếp.'); }
    else add('untracked', 'Khách gọi điện / Zalo biết được nguồn', 'na', '–', 'Chưa có đủ khách gọi điện / Zalo trong khoảng này.', '');
    // b. Chuyển đổi đã gửi về Google Ads
    const up = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(uploaded_to_ads = 1),0) ok FROM conversions WHERE created_at >= ? AND created_at < ? AND created_at < ? AND gclid IS NOT NULL AND gclid != '' AND suspicious = 0`).get(s0, s1, Date.now() - DAY);
    if (up.n >= 5) { const r = up.ok / up.n; add('upload', 'Chuyển đổi đã lọc rác gửi về Google', r >= 0.9 ? 'ok' : r >= 0.6 ? 'warn' : 'bad', pc(r), `${up.ok}/${up.n} chuyển đổi có mã click (quá 1 ngày) đã gửi về Google Ads.`, r < 0.05 ? 'Chưa bật gửi chuyển đổi: Cài đặt → Google Ads → bật "Gửi chuyển đổi về Google Ads" và cài Google Ads Script.' : 'Xem lỗi gửi ở 📊 Tổng quan → Chuyển đổi; kiểm tra tên hành động chuyển đổi trùng khớp.'); }
    else add('upload', 'Chuyển đổi đã lọc rác gửi về Google', 'na', '–', 'Chưa có đủ chuyển đổi có mã click Google.', '');
    // c. Đơn chốt gửi về Google (để Google tìm người MUA chứ không chỉ người để lại số)
    const wu = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(won_uploaded = 1),0) ok FROM leads WHERE created_at >= ? AND created_at < ? AND status = 'won' AND gclid IS NOT NULL AND gclid != ''`).get(s0, s1);
    if (wu.n >= 3) { const r = wu.ok / wu.n; add('won', 'Đơn chốt (kèm giá trị) gửi về Google', r >= 0.8 ? 'ok' : r >= 0.4 ? 'warn' : 'bad', pc(r), `${wu.ok}/${wu.n} đơn chốt từ quảng cáo đã báo về Google kèm giá trị.`, 'Sale cập nhật "Đã chốt" + giá trị đơn trên Ads Guard; bật gửi đơn chốt trong Cài đặt → Google Ads, rồi chuyển chiến dịch sang tối ưu theo giá trị khi đủ ~30 đơn/tháng.'); }
    else add('won', 'Đơn chốt (kèm giá trị) gửi về Google', 'na', '–', 'Chưa có đơn chốt có mã click Google trong khoảng này.', 'Sale cần cập nhật trạng thái "Đã chốt" và giá trị đơn.');
    // d. Google đếm bao nhiêu so với khách thật
    const gc = db.prepare('SELECT COALESCE(SUM(conversions),0) c FROM ads_daily WHERE date BETWEEN ? AND ?').get(R.from, R.to).c;
    if (cost.c > 0 && leadsAll >= 5) { const r = gc / leadsAll; add('gap', 'Google đếm so với khách thật', r > 1.4 ? 'bad' : r < 0.7 ? 'warn' : 'ok', `${nf(r, 2)} lần`, `Google Ads báo ${nf(gc, 1)} chuyển đổi, Ads Guard ghi nhận ${leadsAll} khách hợp lệ.`, r > 1.4 ? 'Google đang đếm cả lead rác / đếm trùng → giá thầu tự động bị "học" sai. Xem 🚀 Tăng trưởng → Đo lường để sửa cài đặt chuyển đổi.' : r < 0.7 ? 'Google thấy ít khách hơn thực tế (gọi điện, Zalo không được đếm) → bật gửi chuyển đổi offline.' : ''); }
    else add('gap', 'Google đếm so với khách thật', 'na', '–', 'Cần dữ liệu Google Ads và ít nhất 5 khách hợp lệ.', '');
    // e. Thời gian tính chuyển đổi so với thời gian khách cân nhắc thật
    const lb = db.prepare("SELECT MIN(lookback) lb FROM ads_conv_actions WHERE status = 'ENABLED' AND primary_goal = 1 AND lookback > 0").get()?.lb;
    if (journey?.p90Days != null && lb) { const bad = journey.p90Days > lb; add('lookback', 'Thời gian tính chuyển đổi đủ dài', bad ? 'warn' : 'ok', `${lb} ngày`, `90% khách liên hệ trong ${nf(journey.p90Days, 0)} ngày kể từ lần đầu ghé; Google Ads đang tính chuyển đổi trong ${lb} ngày sau click.`, bad ? `Tăng "khoảng thời gian chuyển đổi" của hành động chính lên ≥ ${Math.min(90, Math.ceil(journey.p90Days / 7) * 7)} ngày.` : ''); }
    else add('lookback', 'Thời gian tính chuyển đổi đủ dài', 'na', '–', 'Cần danh sách hành động chuyển đổi (Google Ads Script bản 9 / API) và khách có mã theo dõi.', '');
    // f. Đủ chuyển đổi để giá thầu tự động học (~30 / tháng / chiến dịch)
    const days = Math.max(1, R.days), camps = db.prepare('SELECT campaign_name n, SUM(cost) c, SUM(conversions) v FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY campaign_id HAVING c > 0 ORDER BY c DESC').all(R.from, R.to);
    if (camps.length) {
      const tc = camps.reduce((a, x) => a + x.c, 0), thin = camps.filter((x) => x.c >= tc * 0.1 && (x.v * 30) / days < 15);
      add('volume', 'Đủ chuyển đổi để Google tự tối ưu', thin.length ? 'warn' : 'ok', `${thin.length}/${camps.length} chiến dịch thiếu`, thin.length ? `${thin.slice(0, 3).map((x) => `"${x.n}" ~${nf((x.v * 30) / days, 0)}/tháng`).join(', ')} — dưới 15 chuyển đổi/tháng thì giá thầu tự động học chậm, dao động mạnh.` : 'Các chiến dịch chính đều có đủ chuyển đổi để tối ưu.', thin.length ? 'Gộp các chiến dịch nhỏ cùng mục tiêu, hoặc tạm dùng "Tối đa hóa lượt nhấp"/CPC thủ công đến khi đủ ~30 chuyển đổi/tháng.' : '');
    } else add('volume', 'Đủ chuyển đổi để Google tự tối ưu', 'na', '–', 'Cần dữ liệu Google Ads.', '');
    const scored = checks.filter((x) => x.status !== 'na');
    return { checks, score: scored.length ? Math.round((scored.reduce((a, x) => a + (x.status === 'ok' ? 1 : x.status === 'warn' ? 0.5 : 0), 0) / scored.length) * 100) : null };
  }
  // ---------- 20. Bản tin tối ưu chuyển đổi hằng tuần (thứ Hai) ----------
  const h = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); // Telegram gửi dạng HTML
  function weekly(now = Date.now()) {
    const d = (n) => new Date(now + 7 * 3600_000 - n * DAY).toISOString().slice(0, 10);
    const R = { from: d(28), to: d(1), since: Date.parse(d(28) + 'T00:00:00+07:00'), until: Date.parse(d(1) + 'T00:00:00+07:00') + DAY - 1, days: 28 };
    const rp = report(R);
    if (!rp.hasData) return null;
    const lines = [`🔬 Tối ưu chuyển đổi — tuần mới`, `Tỉ lệ ra khách 4 tuần qua: ${pc(rp.rates.total)}${rp.trend.dir === 'up' ? ' (đang tăng thật ▲)' : rp.trend.dir === 'down' ? ' (đang giảm thật ▼)' : ''}.`];
    if (rp.opportunities.length) {
      lines.push('', `3 việc nên làm tuần này (tổng ~${nf(rp.totalExtra, 1)} khách/tháng nếu làm hết):`);
      rp.opportunities.slice(0, 3).forEach((o, i) => lines.push(`${i + 1}. ${h(o.title)} → +${nf(o.extra, 1)} khách/tháng`));
    }
    const done = rp.changes.filter((c2) => (c2.verdict === 'up' || c2.verdict === 'down') && c2.date >= d(42)).slice(0, 3);
    if (done.length) { lines.push('', 'Kết quả các lần sửa trang:'); for (const c2 of done) lines.push(`${c2.verdict === 'up' ? '✅' : '❌'} ${h(c2.note)} (${c2.page === '*' ? 'cả web' : h(c2.page)}): ${pc(c2.before.rate)} → ${pc(c2.after.rate)}`); }
    if (rp.speed.loss) lines.push('', `📞 Gọi lại chậm: ước mất ~${nf(rp.speed.loss.orders, 1)} đơn/tháng${rp.speed.loss.money ? ` (≈ ${money(rp.speed.loss.money)})` : ''}.`);
    const bad = rp.signal.checks.filter((x) => x.status === 'bad').map((x) => x.name);
    if (bad.length) lines.push('', `📡 Tín hiệu cho Google cần sửa: ${bad.join('; ')}.`);
    for (const m of MODS) {
      const w = safe(m.KEY, () => m.weekly(rp[m.KEY] || { ready: false }, rp), null);
      if (w) lines.push('', ...(Array.isArray(w) ? w : [w]));
    }
    return lines.length > 2 ? lines.join('\n') : null;
  }
  return { report, cached, runModule, ctx, changes, addChange, delChange, alertCheck, weekly };
}
