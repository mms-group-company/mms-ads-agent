// 🎛️ Nút liên hệ nào hiệu quả: từng nút gọi / Zalo / form / nút nổi theo trang × thiết bị — bao nhiêu lượt xem thì bấm,
// bấm rồi có ra khách hợp lệ / rác / chốt không; bấm gọi có thành cuộc gọi thật không; link gọi có sai số không.
// Mẫu số = lượt truy cập có xem trang (bảng pages) ∪ lượt có bấm trên trang → không chia 0, không vượt 100%.
// Lọc bot / click ảo ở mức lượt truy cập (KHÔNG lọc conversions.suspicious: lead spam đã làm cờ đó = 1 → mất hết lead rác).
// Nút gọi chỉ đo được kết quả khi bật số theo lượt click (calls.session_id) và chỉ với lượt đã được giữ số (number_leases).
// Zalo / Messenger / nút nổi Form chưa nối được với khách → chỉ đếm lượt bấm (kết quả = null, không phải 0).
// Chỉ dùng số tổng hợp — không đọc tên, số điện thoại, email hay nội dung khách gõ (số trong link gọi là số của doanh nghiệp).
import { normalizePhone } from '../leads.js';

export const KEY = 'points';

export const METRICS = [
  { id: 'call_connect', g: 'convert', label: 'Bấm gọi → thành cuộc gọi (điện thoại)', fmt: 'pct', lower: false, src: 'callsess', def: { min: 0.5 },
    what: 'Trong số lượt vào từ quảng cáo trên điện thoại có bấm nút gọi, bao nhiêu lượt có cuộc gọi tới tổng đài trong 15 phút.',
    formula: 'Lượt có bấm gọi và có cuộc gọi cùng lượt trong 15 phút ÷ Lượt có bấm gọi (lượt vào từ quảng cáo trên điện thoại; cần bật số theo lượt click)',
    good: 'Trên 50%', improve: '🔬 Tối ưu chuyển đổi → Nút liên hệ nào hiệu quả' },
];
export const NEED = { callsess: 'Cần bật số điện thoại theo lượt click (📈 Chuyển đổi → 📞 Theo dõi cuộc gọi).' };
export const NO_SIGNAL = [];

const MIN = 60_000;
// Điểm liên hệ cho phép: [loại, biểu tượng, tên, tên ngắn trong câu]. Tên khác ('lead', data-ag-name, adsGuard()) → 'conv_other'.
// 'call_tracked' do webhook tổng đài tự tạo, không phải lượt bấm → bỏ.
const POINTS = {
  call_click: ['call', '📞', 'Nút gọi trên trang', 'nút gọi'],
  widget_call: ['call', '🔘', 'Nút nổi: Gọi', 'nút nổi Gọi'],
  zalo_click: ['chat', '💬', 'Link Zalo', 'link Zalo'],
  widget_zalo: ['chat', '🔘', 'Nút nổi: Zalo', 'nút nổi Zalo'],
  messenger_click: ['chat', '💬', 'Messenger', 'nút Messenger'],
  form_submit: ['form', '📝', 'Form', 'form'],
  widget_callback: ['form', '🌙', 'Form gọi lại ngoài giờ', 'form gọi lại ngoài giờ'],
  widget_form: ['other', '🔘', 'Nút nổi: Form', 'nút nổi Form'],
  widget_cb_open: ['other', '🌙', 'Mở form gọi lại', 'nút mở form gọi lại'],
  conv_other: ['form', '📝', 'Chuyển đổi khác', 'chuyển đổi khác'],
};
const DEV = { mobile: 'điện thoại', desktop: 'máy tính' };
const OKPC = { 'call|mobile': 0.5, 'call|desktop': 0.2, 'chat|mobile': 0.3, 'chat|desktop': 0.3 }; // mặc định khi chưa đo được
const nf = (v, d = 0) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: d }).format(v);
const pc = (v) => (v == null ? '–' : `${nf(v * 100, v < 0.1 ? 1 : 0)}%`);
const htm = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); // bản tin Telegram dùng HTML
const pl = (p) => (p === '/' ? 'trang chủ' : `trang ${p}`);
const Pl = (p) => { const s = pl(p); return s[0].toUpperCase() + s.slice(1); };
const devOf = (d) => (d === 'mobile' ? 'mobile' : d ? 'desktop' : null); // máy tính bảng tính vào máy tính (gọi qua tel: như máy tính)

// Số trong link tel: → dạng chuẩn. Bỏ phần máy lẻ sau ';' / ',', bỏ "(0)" của dạng +84 (0) 909…, bỏ dấu cách/chấm/gạch/ngoặc.
// n = null khi sai định dạng (không phải 0 + 9–10 số, 1800/1900 + 4–6 số, hay + 8–14 số).
export function telOf(v) {
  let raw = String(v ?? '');
  try { raw = decodeURIComponent(raw); } catch { /* giữ nguyên chuỗi gốc */ }
  raw = raw.split(/[;,]/)[0].trim();
  const d = raw.replace(/\(0\)/, '').replace(/[\s.\-()]/g, '');
  const n = /^\+?\d+$/.test(d) ? normalizePhone(d) : null;
  return { raw: raw.slice(0, 40), n: n && (/^0\d{9,10}$/.test(n) || /^1[89]00\d{4,6}$/.test(n) || /^\+\d{8,14}$/.test(n)) ? n : null };
}
const pretty = (n) => (/^1[89]00/.test(n) ? `${n.slice(0, 4)} ${n.slice(4)}` : n.replace(/^(0\d{3})(\d{3})(\d+)$/, '$1 $2 $3'));
// Khác bao nhiêu chữ số (cùng độ dài) — 1–2 chữ số = có thể gõ nhầm
const diff = (a, b) => { if (a.length !== b.length) return 99; let k = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) k++; return k; };
const formName = (v) => { let s = String(v ?? '').trim(); if (/^https?:/i.test(s)) { try { s = new URL(s).pathname; } catch { /* giữ nguyên */ } } return s.slice(0, 40) || '(không tên)'; };

// Số trên nút nổi khác số chính → t.js không đổi sang số theo dõi → nút nổi Gọi chưa đo được
function widgetOff(ctx, cc) {
  if (cc.mode !== 'session') return false;
  const main = telOf(cc.main).n, w = telOf(ctx.widgetPhone()).n;
  return !!main && !!w && w !== main;
}

// Ghi nhớ theo (ctx, khoảng ngày, phút): run() gọi lại cùng khoảng không tính lại
const memo = new WeakMap();
function data(ctx, R) {
  const k = `${R.since}|${R.until}|${Math.floor(ctx.now() / 60000)}`;
  let m = memo.get(ctx);
  if (!m) memo.set(ctx, (m = new Map()));
  if (!m.has(k)) { if (m.size > 8) m.clear(); m.set(k, compute(ctx, R)); }
  return m.get(k);
}

function compute(ctx, R) {
  const { db, div, zTest, pathOf } = ctx, s0 = R.since, s1 = R.until + 1, thr = ctx.config.fraudThreshold;
  const F = 's.webdriver = 0 AND s.fraud_score < ?';
  const OKl = ctx.LEAD_OK.replace(/\b(quality|status)\b/g, 'l.$1'), JUNKl = "(l.quality IN ('spam','dup') OR l.status = 'junk')";
  const cc = ctx.callsCfg() || {}, sess = cc.mode === 'session', wOff = widgetOff(ctx, cc);
  const anySales = !!db.prepare("SELECT 1 FROM leads WHERE status IN ('won','lost') LIMIT 1").get();
  const addTo = (m, k, v) => { let s = m.get(k); if (!s) m.set(k, (s = new Set())); s.add(v); };

  // a. Mẫu số: lượt truy cập có xem từng trang × thiết bị
  const seen = new Map();
  for (const p of db.prepare(`SELECT p.sid, p.url, s.device FROM pages p JOIN sessions s ON s.id = p.sid WHERE s.started_at >= ? AND s.started_at < ? AND ${F}`).all(s0, s1, thr)) {
    const dev = devOf(p.device); if (dev) addTo(seen, `${pathOf(p.url)}|${dev}`, p.sid);
  }
  // b. Lượt bấm (conversions) + nút nổi chỉ có lượt bấm (page_events) — nạp sẵn kết quả, không dùng truy vấn con theo từng dòng
  const convs = db.prepare(`SELECT c.id, c.session_id sid, c.name, c.meta, c.page_url, c.created_at t, s.device FROM conversions c JOIN sessions s ON s.id = c.session_id
      WHERE c.created_at >= ? AND c.created_at < ? AND COALESCE(c.name, '') NOT IN ('', 'call_tracked') AND ${F}`).all(s0, s1, thr);
  const byConv = new Map(db.prepare(`SELECT l.conv_id id, MAX(${OKl}) ok, MAX(${JUNKl}) junk, MAX(l.status = 'won') won, COALESCE(SUM(CASE WHEN l.status = 'won' THEN l.value END), 0) rev
      FROM leads l JOIN conversions c ON c.id = l.conv_id WHERE c.created_at >= ? AND c.created_at < ? GROUP BY l.conv_id`).all(s0, s1).map((x) => [x.id, x]));
  // lượt đã được giữ số (chỉ lượt vào từ quảng cáo mới được giữ số → chỉ những lượt này đo được bấm gọi → cuộc gọi)
  const leased = sess ? new Set(db.prepare(`SELECT DISTINCT nl.sid FROM number_leases nl JOIN conversions c ON c.session_id = nl.sid
      WHERE c.created_at >= ? AND c.created_at < ? AND c.name IN ('call_click','widget_call')`).all(s0, s1).map((x) => x.sid)) : new Set();
  const callsBy = new Map();
  if (sess) for (const k of db.prepare(`SELECT k.id, k.session_id sid, k.started_at t, k.status, k.lead_id, (${OKl}) lok, ${JUNKl} ljunk, l.status = 'won' lwon, CASE WHEN l.status = 'won' THEN COALESCE(l.value, 0) ELSE 0 END lrev
      FROM calls k LEFT JOIN leads l ON l.id = k.lead_id WHERE k.session_id IS NOT NULL AND k.started_at >= ? AND k.started_at < ? ORDER BY k.started_at`).all(s0 - MIN, s1 + 15 * MIN)) {
    if (!callsBy.has(k.sid)) callsBy.set(k.sid, []);
    callsBy.get(k.sid).push(k);
  }
  const ev = [];
  for (const c of convs) {
    const dev = devOf(c.device); if (!dev || !c.sid) continue;
    const name = POINTS[c.name] ? c.name : 'conv_other';
    let meta = {};
    try { meta = JSON.parse(c.meta || '{}') || {}; } catch { /* bỏ qua */ }
    const f = name === 'form_submit' ? formName(meta.form) : null;
    ev.push({ id: c.id, sid: c.sid, name, key: f ? `form_submit:${f}` : name, label: f ? `Form "${f}"` : POINTS[name][2], page: pathOf(c.page_url), dev, t: c.t, tel: name === 'call_click' ? meta.tel : undefined });
  }
  for (const e of db.prepare(`SELECT e.sid, e.page, e.form name, e.at t, s.device FROM page_events e JOIN sessions s ON s.id = e.sid
      WHERE e.name = 'widget' AND e.form IN ('widget_form','widget_cb_open') AND e.at >= ? AND e.at < ? AND ${F}`).all(s0, s1, thr)) {
    const dev = devOf(e.device); if (dev) ev.push({ sid: e.sid, name: e.name, key: e.name, label: POINTS[e.name][2], page: pathOf(e.page), dev, t: e.t });
  }
  // 'Chuyển đổi khác' (vd adsGuard('mua_hang')) không có lead nối kèm → không đo được (null), không phải "0% ra khách"
  const otherLead = ev.some((e) => e.name === 'conv_other' && byConv.has(e.id));
  const callable = (e) => sess && leased.has(e.sid) && !(e.name === 'widget_call' && wOff);
  const outcome = (e) => {
    const type = POINTS[e.name][0];
    if (type === 'form') {
      if (e.name === 'conv_other' && !otherLead) return null;
      const l = byConv.get(e.id);
      return { ok: !!l?.ok, junk: !l?.ok && !!l?.junk, won: !!l?.won, rev: l?.rev || 0 };
    }
    if (type === 'call' && callable(e)) return { call: (callsBy.get(e.sid) || []).find((k) => k.t >= e.t - MIN && k.t <= e.t + 15 * MIN) || null };
    return null;
  };

  // c. Gộp theo (điểm liên hệ, trang, thiết bị). Nút gọi đếm theo LƯỢT TRUY CẬP (bấm 3 lần, 1 cuộc gọi = 1), form theo từng lần gửi (mỗi lần 1 lead)
  const rowsM = new Map(), contact = new Map(), callSess = new Map();
  for (const e of ev) {
    const type = POINTS[e.name][0], rk = `${e.key}|${e.page}|${e.dev}`;
    let r = rowsM.get(rk);
    if (!r) rowsM.set(rk, (r = { key: e.key, point: e.name, type, label: `${POINTS[e.name][1]} ${e.label}`, short: e.name === 'form_submit' ? e.label.replace(/^Form/, 'form') : POINTS[e.name][3], page: e.page, dev: e.dev,
      sids: new Set(), clicks: 0, measured: 0, ok: 0, junk: 0, won: 0, rev: 0, per: new Map() }));
    r.clicks++; r.sids.add(e.sid); addTo(contact, `${e.page}|${e.dev}`, e.sid);
    const o = outcome(e);
    if (!o) continue;
    if (type === 'call') {
      let s = r.per.get(e.sid); if (!s) r.per.set(e.sid, (s = new Map()));
      let g = callSess.get(e.sid); if (!g) callSess.set(e.sid, (g = { dev: e.dev, calls: new Map() }));
      if (o.call) { s.set(o.call.id, o.call); g.calls.set(o.call.id, o.call); }
    } else { r.measured++; if (o.ok) r.ok++; if (o.junk) r.junk++; if (o.won) r.won++; r.rev += o.rev; }
  }
  const okOf = (k) => (k.lead_id ? !!k.lok : k.status === 'answered'); // cuộc gọi không tạo lead (quá ngắn) → tính theo nghe máy
  const viewsOf = (pd) => { const a = seen.get(pd), b = contact.get(pd); if (!b) return a ? a.size : 0; let n = b.size; if (a) for (const x of a) if (!b.has(x)) n++; return n; };
  const all = [...rowsM.values()].map((r) => {
    const out = { key: r.key, point: r.point, type: r.type, label: r.label, short: r.short, page: r.page, dev: r.dev, views: viewsOf(`${r.page}|${r.dev}`), sessions: r.sids.size, clicks: r.clicks,
      measured: r.measured, ok: r.ok, junk: r.junk, won: r.won, rev: r.rev, calls: null };
    if (r.type === 'call') {
      const c = { connected: 0, answered: 0, missed: 0 };
      out.measured = r.per.size;
      for (const s of r.per.values()) {
        const ks = [...s.values()], ok = ks.some(okOf);
        if (ks.length) c.connected++;
        if (ks.some((k) => k.status === 'answered')) c.answered++; else if (ks.some((k) => k.status === 'missed')) c.missed++;
        if (ok) out.ok++; else if (ks.some((k) => k.lead_id && k.ljunk)) out.junk++;
        if (ks.some((k) => k.lwon)) out.won++;
        out.rev += ks.reduce((a, k) => a + (k.lrev || 0), 0);
      }
      out.calls = c;
    }
    const unmeasured = !out.measured && !(r.type === 'form' && (r.point !== 'conv_other' || otherLead));
    if (unmeasured) Object.assign(out, { measured: 0, ok: null, junk: null, won: null, rev: null, calls: null });
    out.per100 = out.views ? (out.sessions / out.views) * 100 : null;
    out.okRate = out.measured ? out.ok / out.measured : null;
    out.junkRate = !unmeasured && out.ok + out.junk >= 5 ? out.junk / (out.ok + out.junk) : null;
    out.close = anySales && !unmeasured && out.ok >= 5 ? out.won / out.ok : null; // khách mới chưa kịp chốt → cần ≥ 5 khách
    out.revPer100 = anySales && out.measured && out.views ? (out.rev / out.views) * 100 : null;
    out.connectRate = out.calls && out.measured ? out.calls.connected / out.measured : null;
    return out;
  });

  // d. Trung bình theo loại × thiết bị; tổng liên hệ (mọi nút) của trang và của cả thiết bị
  const grp = new Map();
  for (const r of all) { const k = `${r.type}|${r.dev}`, g = grp.get(k) || { s: 0, v: 0, ok: 0, m: 0, con: 0, cm: 0 }; grp.set(k, g); g.s += r.sessions; g.v += r.views; if (r.measured) { g.ok += r.ok; g.m += r.measured; } if (r.calls) { g.con += r.calls.connected; g.cm += r.measured; } }
  const avgOf = (type, dev) => { const g = grp.get(`${type}|${dev}`); return g && g.v ? (g.s / g.v) * 100 : null; };
  const avg = Object.fromEntries(['call', 'chat', 'form', 'other'].map((t) => [t, { mobile: avgOf(t, 'mobile'), desktop: avgOf(t, 'desktop') }]));
  const pdKeys = new Set([...seen.keys(), ...contact.keys()]), dc = { mobile: { c: 0, v: 0 }, desktop: { c: 0, v: 0 } };
  for (const pd of pdKeys) { const dev = pd.slice(pd.lastIndexOf('|') + 1); dc[dev].c += contact.get(pd)?.size || 0; dc[dev].v += viewsOf(pd); }
  const devContact = { mobile: div(dc.mobile.c, dc.mobile.v), desktop: div(dc.desktop.c, dc.desktop.v) };
  const totalViews = dc.mobile.v + dc.desktop.v;
  const okPerClick = (type, dev) => { const g = grp.get(`${type}|${dev}`); return g && g.m >= 20 ? g.ok / g.m : OKPC[`${type}|${dev}`] ?? 0.3; };

  // e. Cờ: ít bấm (có kiểm định, không do khách chuyển sang nút khác), nhiều rác, bấm gọi mà ít thành cuộc gọi
  for (const r of all) {
    const g = grp.get(`${r.type}|${r.dev}`), a = avgOf(r.type, r.dev), pd = `${r.page}|${r.dev}`;
    r.avg = a; r.flags = [];
    r.pageContact = div(contact.get(pd)?.size || 0, r.views);
    const z = g ? zTest(r.sessions, r.views, g.s - r.sessions, g.v - r.views) : null;
    if (r.views >= 100 && a != null && r.per100 < 0.5 * a && z != null && z <= -1.96 && devContact[r.dev] != null && r.pageContact < devContact[r.dev]) r.flags.push('low');
    if (r.type === 'form' && r.ok != null && r.ok + r.junk >= 10 && r.junkRate >= 0.4) r.flags.push('junk');
    const devConn = g && g.cm ? g.con / g.cm : null;
    if (r.type === 'call' && sess && r.measured >= 20 && devConn && r.connectRate < 0.5 * devConn) r.flags.push('noconv');
    if (r.flags.includes('low') && (r.type === 'call' || r.type === 'chat')) r.extra = (r.views * Math.max(0, a * 0.8 - r.per100)) / 100 * okPerClick(r.type, r.dev);
  }

  // f. Bấm gọi → cuộc gọi (đếm theo lượt truy cập; chỉ lượt đã được giữ số)
  const notes = [];
  let calls;
  if (sess) {
    const by = { mobile: { sessions: 0, connected: 0, answered: 0, missed: 0 }, desktop: { sessions: 0, connected: 0, answered: 0, missed: 0 } };
    let conn = 0, okc = 0;
    for (const g of callSess.values()) {
      const o = by[g.dev], ks = [...g.calls.values()];
      o.sessions++;
      if (ks.length) o.connected++;
      if (ks.some((k) => k.status === 'answered')) o.answered++; else if (ks.some((k) => k.status === 'missed')) o.missed++;
      for (const k of ks) { conn++; if (k.lok) okc++; } // cuộc nhỡ cũng tạo lead → chia cho mọi cuộc gọi đã nối
    }
    for (const o of Object.values(by)) o.connectRate = o.sessions >= 10 ? o.connected / o.sessions : null;
    if (wOff) notes.push('Số trên nút nổi khác số chính nên không được đổi sang số theo dõi — chưa đo được nút nổi (sửa số nút nổi ở 📈 Chuyển đổi → Nút liên hệ cho trùng số chính).');
    // dải số ít mà lượt click nhiều → 1 số bị cấp lại cho người khác trong 15 phút → ghép nhầm lượt truy cập
    const ls = db.prepare('SELECT number, sid, at FROM number_leases WHERE at >= ? AND at < ? ORDER BY number, at').all(s0, s1);
    let reused = 0;
    for (let i = 0; i + 1 < ls.length; i++) if (ls[i + 1].number === ls[i].number && ls[i + 1].sid !== ls[i].sid && ls[i + 1].at - ls[i].at < 15 * MIN) reused++;
    if (ls.length >= 20 && reused / ls.length > 0.2) notes.push(`${pc(reused / ls.length)} số theo dõi bị cấp lại cho lượt click khác trong vòng 15 phút — dải số quá ít so với lượt click, tỉ lệ thấp hơn thực tế: thêm số vào dải (📈 Chuyển đổi → 📞 Theo dõi cuộc gọi).`);
    calls = { session: true, byDev: by, leadPerCall: conn >= 10 ? okc / conn : null, notes };
  } else {
    // chưa bật số theo lượt click: KHÔNG ước lượng (bảng calls gồm cả khách gọi từ Google Maps, danh thiếp, khách cũ…)
    const by = { mobile: { sessions: 0, clicks: 0 }, desktop: { sessions: 0, clicks: 0 } }, sids = { mobile: new Set(), desktop: new Set() };
    for (const e of ev) if (POINTS[e.name][0] === 'call') { by[e.dev].clicks++; sids[e.dev].add(e.sid); }
    for (const d of ['mobile', 'desktop']) by[d].sessions = sids[d].size;
    const n = by.mobile.sessions + by.desktop.sessions;
    if (n) notes.push('Bật số theo lượt click ở 📈 Chuyển đổi → 📞 Theo dõi cuộc gọi để biết bao nhiêu lượt bấm gọi thành cuộc gọi.');
    calls = { session: false, byDev: by, deskShare: div(by.desktop.sessions, n), notes };
  }

  // g. Kiểm tra link gọi (số của doanh nghiệp, không phải số của khách)
  const telIssues = telCheck(ctx, cc, ev.filter((e) => e.name === 'call_click'), sess, leased);

  // h. Kết quả + lời khuyên
  const advice = [], seenForm = new Set();
  for (const r of all.filter((x) => x.flags.includes('junk')).sort((a, b) => b.ok + b.junk - a.ok - a.junk)) {
    if (seenForm.has(r.key)) continue;
    seenForm.add(r.key);
    advice.push(`${r.label.replace(/^\S+ /, '')} ra ${pc(r.junkRate)} rác: thêm ô xác nhận SĐT hoặc tắt popup.`);
  }
  const dk = calls.session && calls.byDev.desktop;
  if (dk && dk.sessions >= 20 && dk.connectRate != null && dk.connectRate < 0.3) advice.push(`Trên máy tính chỉ ${pc(dk.connectRate)} lượt bấm gọi thành cuộc gọi: thay nút gọi bằng số to + QR Zalo + form gọi lại.`);
  if (all.some((r) => r.close != null)) advice.push('Chốt ở kỳ gần đây thấp vì khách chưa kịp chốt — so cột Chốt giữa các nút, đừng so với tháng trước.');
  const rows = all.filter((r) => r.views >= 30 && r.sessions > 0).sort((a, b) => b.views - a.views || b.sessions - a.sessions).slice(0, 40);
  const ready = totalViews >= 300;
  const note = ready ? '' : totalViews
    ? `Mới có ${nf(totalViews)} lượt xem trang trong khoảng này (cần ít nhất 300 để so sánh các nút liên hệ) — chọn khoảng ngày dài hơn.`
    : 'Chưa có lượt xem trang nào trong khoảng này — cần gắn mã theo dõi lên mọi trang của website.';

  // Ứng viên cơ hội (run() lọc trang đã có cơ hội 'page' / 'devpage')
  const cand = all.filter((r) => r.extra > 0).map((r) => ({ page: r.page, dev: r.dev, extra: r.extra, label: r.label, short: r.short, views: r.views, per100: r.per100, avg: r.avg, pageContact: r.pageContact, devContact: devContact[r.dev] }));
  for (const r of all) delete r.extra;
  let desk = null;
  const m = calls.session && calls.byDev.mobile, d = calls.session && calls.byDev.desktop;
  if (m && d && m.sessions >= 20 && d.sessions >= 20 && m.connectRate - d.connectRate >= 0.2) {
    const z = zTest(m.connected, m.sessions, d.connected, d.sessions);
    desk = { m, d, sure: z != null && z >= 1.96, extra: d.sessions * (m.connectRate - d.connectRate) * 0.5 * (calls.leadPerCall ?? 0.5) };
  }
  return { ready, views: totalViews, rows, avg, devContact, calls, telIssues, advice: advice.slice(0, 3), anySales, note, _cand: cand, _desk: desk };
}

function telCheck(ctx, cc, clicks, sess, leased) {
  const { db } = ctx;
  const leaseNums = db.prepare('SELECT number n FROM number_leases WHERE number IS NOT NULL GROUP BY number ORDER BY MAX(at) DESC LIMIT 300').all().map((x) => x.n);
  const known = new Set([cc.main, ...Object.values(cc.src || {}), ...(cc.pool || []), ctx.widgetPhone(), ...leaseNums,
    ...db.prepare("SELECT DISTINCT called n FROM calls WHERE called IS NOT NULL AND called != '' AND COALESCE(direction, 'in') = 'in' LIMIT 300").all().map((x) => x.n)].map((x) => telOf(x).n).filter(Boolean));
  // Số theo dõi = kho số hiện tại + mọi số đã từng giữ cho lượt truy cập (Sếp thay kho số thì lượt cũ hiện số cũ vẫn là đã đổi đúng)
  // …trừ số chính / số theo nguồn / số nút nổi hiện tại (một số từng nằm trong kho rồi được đặt làm số chính thì link hiện số đó là CHƯA đổi)
  const fixed = new Set([cc.main, ...Object.values(cc.src || {}), ctx.widgetPhone()].map((x) => telOf(x).n).filter(Boolean));
  const pool = new Set([...(cc.pool || []), ...leaseNums].map((x) => telOf(x).n).filter((n) => n && !fixed.has(n)));
  const pages = new Map(), total = new Map();
  for (const e of clicks) {
    const t = telOf(e.tel);
    let p = pages.get(e.page);
    if (!p) pages.set(e.page, (p = { leased: 0, nums: new Map(), bad: new Map(), unswapped: new Map() }));
    if (!t.n) { p.bad.set(t.raw, (p.bad.get(t.raw) || 0) + 1); continue; }
    p.nums.set(t.n, (p.nums.get(t.n) || 0) + 1);
    total.set(t.n, (total.get(t.n) || 0) + 1);
    if (sess && leased.has(e.sid)) { p.leased++; if (!pool.has(t.n)) p.unswapped.set(t.n, (p.unswapped.get(t.n) || 0) + 1); }
  }
  // chưa cài số nào: chỉ so với số nhiều lượt bấm nhất (khách nhiều chi nhánh, mỗi chi nhánh một số → số khác hẳn không phải lỗi)
  const top = [...total.entries()].sort((a, b) => b[1] - a[1])[0];
  const out = [];
  for (const [page, p] of pages) {
    for (const [raw, clicks] of p.bad) out.push({ page, tel: raw || '(trống)', kind: 'format', clicks, text: `${Pl(page)} có link gọi "${raw || '(trống)'}" sai định dạng — bấm vào sẽ không gọi được.` });
    for (const [n, clicks] of p.nums) {
      if (known.has(n)) continue;
      const near = known.size ? [...known].find((k) => diff(k, n) <= 2) : top && top[0] !== n && top[1] >= 3 && top[1] > clicks && diff(top[0], n) <= 2 ? top[0] : null;
      const P = Pl(page);
      if (near) out.push({ page, tel: pretty(n), near: pretty(near), kind: 'typo', clicks, text: `${P} có link gọi ${pretty(n)} gần giống số ${pretty(near)}, có thể gõ nhầm.` });
      else if (known.size && clicks >= 3) out.push({ page, tel: pretty(n), kind: 'other', clicks, text: `${P} dùng số ${pretty(n)} khác các số đã cài — kiểm tra lại (số chi nhánh?).` });
    }
    const u = [...p.unswapped.entries()].sort((a, b) => b[1] - a[1]), un = u.reduce((a, x) => a + x[1], 0);
    if (sess && un >= 3 && un >= 0.3 * p.leased) out.push({ page, tel: pretty(u[0][0]), kind: 'noswap', clicks: un, text: `Link gọi ở ${pl(page)} (${pretty(u[0][0])}) không được đổi sang số theo dõi → cuộc gọi không biết từ quảng cáo nào.` });
  }
  const ORDER = { format: 0, noswap: 1, typo: 2, other: 3 };
  return out.sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || b.clicks - a.clicks).slice(0, 12);
}

export function run(ctx, env) {
  const { _cand, _desk, ...d } = data(ctx, env.R);
  // trang × thiết bị đã có cơ hội "Sửa trang …" → không cộng trùng
  const taken = new Set();
  for (const o of env.opportunities || []) {
    const m = /^Sửa trang (.+?)( trên điện thoại)?$/.exec(o.title || '');
    if (!m) continue;
    if (o.kind === 'page') { taken.add(`${m[1]}|mobile`); taken.add(`${m[1]}|desktop`); } else if (o.kind === 'devpage') taken.add(`${m[1]}|mobile`);
  }
  const opportunities = _cand.filter((c) => !taken.has(`${c.page}|${c.dev}`)).sort((a, b) => b.extra - a.extra).slice(0, 2).map((c) => ({
    kind: 'cta', sure: true, title: `Đưa ${c.short} lên rõ hơn ở ${pl(c.page)} trên ${DEV[c.dev]}`,
    detail: `${nf(c.views)} lượt xem trên ${DEV[c.dev]} nhưng chỉ ${nf(c.per100, 1)} lượt bấm / 100 lượt xem (trung bình ${nf(c.avg, 1)}); tổng liên hệ của trang (mọi nút) cũng thấp hơn mức chung (${pc(c.pageContact)} so với ${pc(c.devContact)}).`,
    extra: c.extra, how: 'Ghim nút gọi/Zalo cố định cuối màn hình, đặt ngay dưới tiêu đề, chữ ≥ 16px; xem bản đồ click lọc theo thiết bị (điện thoại gồm cả máy tính bảng).', link: '/convert#ban-do' }));
  if (_desk) opportunities.push({ kind: 'deskcall', sure: _desk.sure, title: 'Đổi nút gọi trên máy tính thành số to + QR Zalo + form gọi lại',
    detail: `Trên điện thoại ${pc(_desk.m.connectRate)} lượt bấm gọi thành cuộc gọi, trên máy tính chỉ ${pc(_desk.d.connectRate)} (${nf(_desk.d.sessions)} lượt bấm) — máy tính thường không gọi được qua link "tel:".`,
    extra: _desk.extra, how: 'Trên máy tính: hiện số điện thoại thật to để khách bấm bằng điện thoại, thêm mã QR Zalo và form "Gọi lại cho tôi" thay cho nút gọi; điện thoại giữ nguyên nút gọi.', link: '/convert#ban-do' });
  return { ...d, opportunities };
}

// Chỉ số KPI: truy vấn nhẹ (có index) → tính cả trong chuỗi 8 tuần
export function values(ctx, R) {
  const cc = ctx.callsCfg() || {};
  if (cc.mode !== 'session') return { call_connect: null };
  const names = widgetOff(ctx, cc) ? "('call_click')" : "('call_click','widget_call')";
  const x = ctx.db.prepare(`SELECT COUNT(DISTINCT c.session_id) n,
      COUNT(DISTINCT CASE WHEN EXISTS (SELECT 1 FROM calls k WHERE k.session_id = c.session_id AND k.started_at BETWEEN c.created_at - 60000 AND c.created_at + 900000) THEN c.session_id END) ok
    FROM conversions c JOIN sessions s ON s.id = c.session_id
    WHERE c.name IN ${names} AND c.created_at >= ? AND c.created_at < ? AND s.device = 'mobile' AND s.webdriver = 0 AND s.fraud_score < ?
      AND EXISTS (SELECT 1 FROM number_leases nl WHERE nl.sid = c.session_id)`).get(R.since, R.until + 1, ctx.config.fraudThreshold);
  return { call_connect: x.n >= 10 ? x.ok / x.n : null };
}

export function weekly(d) {
  if (!d) return null;
  const out = [];
  const bad = (d.telIssues || []).filter((x) => x.kind !== 'other');
  if (bad.length) out.push(`🎛️ Link gọi cần sửa: ${htm(bad[0].text.replace(/\.$/, ''))}${bad.length > 1 ? ` (và ${bad.length - 1} chỗ khác)` : ''}.`);
  const low = d.ready ? (d.rows || []).find((r) => r.flags?.includes('low') && (r.type === 'call' || r.type === 'chat')) : null;
  if (low) out.push(`🎛️ ${htm(low.short[0].toUpperCase() + low.short.slice(1))} ở ${htm(pl(low.page))} trên ${DEV[low.dev]} ít được bấm: ${nf(low.per100, 1)}/100 lượt xem (trung bình ${nf(low.avg, 1)}) — đưa lên rõ hơn.`);
  const dk = d.ready && d.calls?.session ? d.calls.byDev?.desktop : null;
  if (dk && dk.sessions >= 20 && dk.connectRate != null && dk.connectRate < 0.3) out.push(`☎️ Trên máy tính chỉ ${pc(dk.connectRate)} lượt bấm gọi thành cuộc gọi — thay nút gọi bằng số to + QR Zalo + form gọi lại.`);
  return out.length ? out.slice(0, 2) : null;
}

// 🔎 Cơ hội → Đo lường: link gọi sai định dạng / gõ nhầm số / không đổi sang số theo dõi (có nút Giao việc)
export function insights(d) {
  const FIX = { format: 'Sửa link thành tel:<số đúng> (chỉ chữ số) trong trình soạn trang.', typo: 'Đối chiếu số trên trang với số chính, sửa link tel: cho đúng.',
    noswap: 'Đổi link gọi trên trang này về đúng số chính đã cài (📈 Chuyển đổi → 📞 Theo dõi cuộc gọi) để mã theo dõi tự đổi sang số theo dõi.' };
  const TITLE = { format: 'Link gọi sai định dạng', typo: 'Link gọi có thể gõ nhầm số', noswap: 'Link gọi không đổi sang số theo dõi' };
  return (d?.telIssues || []).filter((x) => FIX[x.kind]).slice(0, 5).map((x) => ({
    key: `tel|${x.kind}|${x.page}|${x.tel}`, kind: x.kind === 'noswap' ? 'conv' : 'measure', tab: 'measure', priority: x.kind === 'format' ? 9.5e11 : x.kind === 'typo' ? 7e11 : 6e11,
    title: `${TITLE[x.kind]} ở ${pl(x.page)}`, detail: `${x.text} Cách sửa: ${FIX[x.kind]}`,
    impact: x.kind === 'noswap' ? 'Cuộc gọi không gắn được với quảng cáo' : `${nf(x.clicks)} lượt bấm gọi có thể không tới được tổng đài`, actions: ['task', 'dismiss'],
  }));
}
