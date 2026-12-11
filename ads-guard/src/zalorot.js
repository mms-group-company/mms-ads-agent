// 💬 Chia khách Zalo cho nhiều sale (mỗi sale 1 số Zalo công ty cấp).
// Khách bấm nút Zalo trên website → qua đường dẫn /z của Ads Guard → chọn 1 số Zalo theo cách chia đã cài → chuyển sang zalo.me/<số>.
// Mỗi lượt ghi lại: giờ bấm, sale nhận, chiến dịch / từ khóa / trang, thiết bị → báo cáo giờ khách nhắn, tỉ lệ chốt, tốc độ xử lý theo sale.
// Zalo OA (tuỳ chọn): khách nào dùng OA thì có thêm giờ khách nhắn thật + thời gian OA trả lời (convcheck.js nhận webhook).
import { config } from './config.js';
import { readSales, ROUTE_FIELDS } from './sales.js';

const DAY = 86400_000, MIN = 60_000, VN = 7 * 3600_000;
const str = (v, n) => String(v ?? '').trim().slice(0, n);
export const ZR_MODES = {
  round: 'Lần lượt (mỗi người 1 khách)',
  weight: 'Theo tỉ lệ (người tỉ lệ cao nhận nhiều hơn)',
  load: 'Ai ít khách Zalo nhất hôm nay',
  random: 'Ngẫu nhiên (theo tỉ lệ)',
  best: 'Ưu tiên sale chốt tốt (tỉ lệ chốt 30 ngày)',
};
export const DEFAULT_ZR = {
  on: false,
  mode: 'round',
  lines: [],            // [{ name, zalo: '09xxxxxxxx' | 'https://zalo.me/...', active, weight: 1–10, shift: { start, end, days } | null }]
  sticky: true,         // khách cũ (cùng trình duyệt) quay lại → gặp lại đúng sale cũ
  stickyDays: 30,
  shift: true,          // chỉ chia cho số đang trong ca của mình (số không cài ca = luôn trong ca)
  offLine: '',          // ngoài ca của tất cả: '' = chia cho mọi số đang bật · tên 1 số = dồn về số trực
  routes: [],           // [{ field: campaign | keyword | page | source, contains, line }] — ưu tiên trước cách chia
  match: '',            // chỉ đổi nút Zalo có chứa chữ này (trống = mọi nút / link Zalo trên website)
};

// Số Zalo → đường dẫn mở chat. Nhận số điện thoại VN hoặc link zalo.me (OA / link mời).
export function zaloUrl(z) {
  const s = str(z, 200);
  const d = s.replace(/[\s.()-]/g, '');
  if (/^(0|\+?84)\d{9}$/.test(d)) return 'https://zalo.me/' + d.replace(/^\+?84/, '0');
  if (/^https:\/\/(zalo\.me|oa\.zalo\.me)\/[\w./?=&%-]{1,150}$/i.test(s)) return s;
  return '';
}

export function readZr(settings) {
  let s = {};
  try { s = JSON.parse(settings.get('zaloRot') || '{}'); } catch { /* mặc định */ }
  return { ...DEFAULT_ZR, ...s, lines: Array.isArray(s.lines) ? s.lines : [], routes: Array.isArray(s.routes) ? s.routes : [] };
}

export function validateZr(b = {}, cur = DEFAULT_ZR) {
  const num = (v, lo, hi, name) => { const n = Number(v); if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(`${name} phải từ ${lo} đến ${hi}`); return n; };
  const out = { ...cur };
  if (b.on !== undefined) out.on = !!b.on;
  if (b.mode !== undefined) { if (!ZR_MODES[b.mode]) throw new Error('Cách chia không hợp lệ'); out.mode = b.mode; }
  if (b.lines !== undefined) {
    if (!Array.isArray(b.lines) || b.lines.length > 50) throw new Error('Tối đa 50 số Zalo');
    const names = new Set();
    out.lines = b.lines.filter((l) => str(l?.name, 60) || str(l?.zalo, 200)).map((l) => {
      const name = str(l.name, 60);
      if (!name) throw new Error(`Số Zalo "${str(l.zalo, 40)}" chưa có tên sale`);
      if (names.has(name.toLowerCase())) throw new Error(`Trùng tên "${name}"`);
      names.add(name.toLowerCase());
      if (!zaloUrl(l.zalo)) throw new Error(`Số Zalo của "${name}" không hợp lệ (nhập số điện thoại 0xxxxxxxxx hoặc link https://zalo.me/...)`);
      let shift = null;
      if (l.shift && (l.shift.start !== undefined || l.shift.end !== undefined)) {
        const start = num(l.shift.start, 0, 23, `Giờ vào ca của "${name}"`), end = num(l.shift.end, 1, 24, `Giờ hết ca của "${name}"`);
        if (end <= start) throw new Error(`Ca của "${name}": giờ hết ca phải sau giờ vào ca`);
        const days = [...new Set((l.shift.days || [0, 1, 2, 3, 4, 5, 6]).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
        if (!days.length) throw new Error(`Ca của "${name}": chọn ít nhất 1 ngày`);
        shift = { start, end, days };
      }
      return { name, zalo: str(l.zalo, 200), active: l.active !== false, weight: l.weight === undefined || l.weight === '' ? 1 : num(l.weight, 1, 10, `Tỉ lệ của "${name}"`), shift };
    });
  }
  const lineNames = new Set(out.lines.map((l) => l.name));
  if (b.sticky !== undefined) out.sticky = !!b.sticky;
  if (b.stickyDays !== undefined) out.stickyDays = num(b.stickyDays, 1, 365, 'Số ngày nhớ khách cũ');
  if (b.shift !== undefined) out.shift = !!b.shift;
  if (b.offLine !== undefined) out.offLine = str(b.offLine, 60);
  if (out.offLine && !lineNames.has(out.offLine)) throw new Error(`Số trực ngoài giờ "${out.offLine}" không có trong danh sách`);
  if (b.match !== undefined) out.match = str(b.match, 80);
  if (b.routes !== undefined) {
    if (!Array.isArray(b.routes) || b.routes.length > 20) throw new Error('Tối đa 20 quy tắc');
    out.routes = b.routes.filter((r) => str(r?.contains, 80)).map((r) => {
      if (!ROUTE_FIELDS[r.field]) throw new Error('Loại quy tắc không hợp lệ');
      if (!lineNames.has(str(r.line, 60))) throw new Error(`Quy tắc "${str(r.contains, 80)}": không có số Zalo tên "${str(r.line, 60)}"`);
      return { field: r.field, contains: str(r.contains, 80), line: str(r.line, 60) };
    });
  } else out.routes = out.routes.filter((r) => lineNames.has(r.line));
  if (out.on && !out.lines.some((l) => l.active)) throw new Error('Bật chia Zalo cần ít nhất 1 số Zalo đang bật');
  return out;
}

const vnParts = (ms) => { const d = new Date(ms + VN); return { day: d.getUTCDay(), hour: d.getUTCHours() }; };
const dayStart = (ms) => ms - ((ms + VN) % DAY);
export function inShift(line, now) {
  if (!line.shift) return true;
  const p = vnParts(now);
  return line.shift.days.includes(p.day) && p.hour >= line.shift.start && p.hour < line.shift.end;
}
const deviceOf = (ua = '') => (/ipad|tablet/i.test(ua) ? 'tablet' : /mobi|android|iphone/i.test(ua) ? 'mobile' : ua ? 'desktop' : '');

export function makeZaloRot({ db, settings, now: clock = () => Date.now(), rand = Math.random }) {
  db.exec(`CREATE TABLE IF NOT EXISTS zalo_rot (
      id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, line TEXT, zalo TEXT, why TEXT,
      session_id TEXT, visitor_id TEXT, ip TEXT, gclid TEXT, utm_source TEXT, utm_campaign TEXT, utm_term TEXT,
      page TEXT, src TEXT, device TEXT, conv_id INTEGER);
    CREATE INDEX IF NOT EXISTS idx_zalo_rot_at ON zalo_rot(at);
    CREATE INDEX IF NOT EXISTS idx_zalo_rot_vid ON zalo_rot(visitor_id, at);
    CREATE INDEX IF NOT EXISTS idx_zalo_rot_conv ON zalo_rot(conv_id);`);
  const cfg = () => readZr(settings);

  // ---------- Chọn số Zalo ----------
  function pick(ctx = {}, at = clock(), c = cfg()) {
    const act = c.lines.filter((l) => l.active && zaloUrl(l.zalo));
    if (!act.length) return null;
    const byName = (n) => act.find((l) => l.name === n);
    // 1. Khách cũ quay lại → sale cũ (nếu số đó còn bật)
    if (c.sticky && ctx.vid) {
      const prev = db.prepare('SELECT line FROM zalo_rot WHERE visitor_id = ? AND at > ? ORDER BY at DESC LIMIT 1').get(ctx.vid, at - c.stickyDays * DAY);
      if (prev && byName(prev.line)) return { line: byName(prev.line), why: 'khách cũ → sale cũ' };
    }
    // 2. Số trong ca
    let pool = act, why = '';
    if (c.shift) {
      const on = act.filter((l) => inShift(l, at));
      if (on.length) pool = on;
      else if (c.offLine && byName(c.offLine)) return { line: byName(c.offLine), why: 'ngoài giờ → số trực' };
      else why = 'ngoài ca của tất cả · ';
    }
    // 3. Quy tắc theo chiến dịch / từ khóa / trang / nguồn
    const val = { campaign: [ctx.campaign, ctx.utm_campaign], keyword: [ctx.keyword, ctx.utm_term], page: [ctx.page], source: [ctx.src, ctx.utm_source, 'zalo'] };
    for (const rt of c.routes) {
      const l = pool.find((x) => x.name === rt.line);
      if (l && (val[rt.field] || []).some((v) => v && String(v).toLowerCase().includes(rt.contains.toLowerCase()))) return { line: l, why: why + `quy tắc ${ROUTE_FIELDS[rt.field].toLowerCase()} chứa "${rt.contains}"` };
    }
    if (pool.length === 1) return { line: pool[0], why: why + 'chỉ 1 số trong ca' };
    // 4. Cách chia
    const idx = (l) => pool.indexOf(l);
    const counts = (since) => new Map(db.prepare('SELECT line, COUNT(*) n FROM zalo_rot WHERE at >= ? GROUP BY line').all(since).map((r) => [r.line, r.n]));
    const byRatio = (score, label) => {
      const n = counts(at - 7 * DAY);
      const l = pool.map((x) => ({ x, r: ((n.get(x.name) || 0) + 1) / score(x) })).sort((a, b) => a.r - b.r || idx(a.x) - idx(b.x))[0].x;
      return { line: l, why: why + label };
    };
    if (c.mode === 'weight') return byRatio((x) => x.weight || 1, 'theo tỉ lệ');
    if (c.mode === 'best') {
      const rate = new Map(db.prepare(`SELECT assigned_to n, COUNT(*) t, SUM(status = 'won') w FROM leads WHERE assigned_to IS NOT NULL AND created_at > ? AND quality != 'spam' GROUP BY assigned_to`)
        .all(at - 30 * DAY).map((r) => [r.n, (r.w + 1) / (r.t + 5)])); // làm mượt: sale mới (chưa có lead) ≈ 20%
      return byRatio((x) => (rate.get(x.name) ?? 0.2) * (x.weight || 1), 'ưu tiên sale chốt tốt');
    }
    if (c.mode === 'load') {
      const n = counts(dayStart(at));
      const l = pool.map((x) => ({ x, k: n.get(x.name) || 0 })).sort((a, b) => a.k - b.k || idx(a.x) - idx(b.x))[0].x;
      return { line: l, why: why + 'ít khách Zalo nhất hôm nay' };
    }
    if (c.mode === 'random') {
      const tot = pool.reduce((s, x) => s + (x.weight || 1), 0);
      let r = rand() * tot;
      for (const x of pool) { r -= x.weight || 1; if (r < 0) return { line: x, why: why + 'ngẫu nhiên' }; }
      return { line: pool[pool.length - 1], why: why + 'ngẫu nhiên' };
    }
    const last = new Map(db.prepare('SELECT line, MAX(id) t FROM zalo_rot GROUP BY line').all().map((r) => [r.line, r.t]));
    return { line: pool.map((x) => ({ x, t: last.get(x.name) ?? -1 })).sort((a, b) => a.t - b.t || idx(a.x) - idx(b.x))[0].x, why: why + 'lần lượt' };
  }

  // ---------- Khách bấm nút Zalo (GET /z) ----------
  // q: { sid, vid, p (trang), s (nguồn khi dùng link tay: qr, fb…) }
  function route(q = {}, { ip = '', userAgent = '' } = {}, at = clock()) {
    const c = cfg();
    if (!c.lines.length) return null;
    const sid = str(q.sid, 64) || null, vid = str(q.vid, 64) || null;
    const s = sid ? db.prepare('SELECT * FROM sessions WHERE id = ?').get(sid) : null;
    const g = s?.gclid ? db.prepare('SELECT campaign_name, keyword FROM gclid_map WHERE gclid = ?').get(s.gclid) : null;
    const ctx = { vid: vid || s?.visitor_id, campaign: g?.campaign_name, keyword: g?.keyword, utm_campaign: s?.utm_campaign, utm_term: s?.utm_term,
      utm_source: s?.utm_source, page: str(q.p, 300) || s?.landing_url, src: str(q.s, 30) };
    // Tắt chia → vẫn mở số đầu tiên đang bật (link /z đã dán ở Facebook / mã QR không bị hỏng)
    const p = c.on ? pick(ctx, at, c) : (() => { const l = c.lines.find((x) => x.active && zaloUrl(x.zalo)); return l ? { line: l, why: 'đang tắt chia → số đầu tiên' } : null; })();
    if (!p) return null;
    const page = str(q.p, 300) || (s?.landing_url ? String(s.landing_url).replace(/^https?:\/\/[^/]+/, '').split('?')[0] : '');
    const r = db.prepare(`INSERT INTO zalo_rot (at, line, zalo, why, session_id, visitor_id, ip, gclid, utm_source, utm_campaign, utm_term, page, src, device)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(at, p.line.name, p.line.zalo, p.why.slice(0, 120), sid, ctx.vid || null, ip || null, s?.gclid || null,
      s?.utm_source || null, s?.utm_campaign || null, s?.utm_term || null, page.slice(0, 300), ctx.src || (sid ? 'web' : 'link'), deviceOf(userAgent));
    const id = Number(r.lastInsertRowid);
    // Link dán tay (Facebook, mã QR, chữ ký email…): không có t.js báo lượt bấm → tự tạo 1 liên hệ Zalo để sale xử lý trong hộp "chưa xử lý"
    // (có sid = bấm trên website có t.js: t.js tự báo lượt bấm Zalo, không tạo thêm)
    if (!sid && ctx.src !== 'web') {
      // Cùng người (hoặc cùng IP) mở lại link trong 10 phút → không tạo thêm liên hệ (chống spam hộp chờ xử lý)
      const dup = db.prepare('SELECT 1 FROM zalo_rot WHERE id != ? AND at > ? AND conv_id IS NOT NULL AND session_id IS NULL AND ((? IS NOT NULL AND visitor_id = ?) OR (? IS NOT NULL AND ip = ?))')
        .get(id, at - 10 * MIN, vid, vid, ip || null, ip || null);
      if (!dup) {
        const cr = db.prepare(`INSERT INTO conversions (session_id, visitor_id, ip, name, value, currency, utm_source, page_url, meta, created_at, suspicious, uploaded_to_ads, upload_error)
          VALUES (NULL,?,?,?,0,'VND',?,?,?,?,0,2,?)`).run(vid, ip || null, 'zalo_link', ctx.src || 'link', page || null, JSON.stringify({ zr: p.line.name }), at, 'Link Zalo dán tay — không qua quảng cáo');
        db.prepare('UPDATE zalo_rot SET conv_id = ? WHERE id = ?').run(Number(cr.lastInsertRowid), id);
      }
    }
    return { id, line: p.line.name, url: zaloUrl(p.line.zalo), why: p.why };
  }

  // Ghép lượt chia với lượt bấm Zalo mà t.js báo (cùng phiên, lệch ≤ 2 phút)
  function link(at = clock()) {
    db.prepare(`UPDATE zalo_rot SET conv_id = (SELECT c.id FROM conversions c WHERE c.session_id = zalo_rot.session_id AND c.name LIKE '%zalo%'
        AND c.created_at BETWEEN zalo_rot.at - 120000 AND zalo_rot.at + 120000 AND NOT EXISTS (SELECT 1 FROM zalo_rot z2 WHERE z2.conv_id = c.id)
        ORDER BY ABS(c.created_at - zalo_rot.at) LIMIT 1)
      WHERE conv_id IS NULL AND session_id IS NOT NULL AND at > ?`).run(at - 3 * DAY);
  }
  // Liên hệ Zalo này đã được chia cho sale nào (hộp liên hệ chưa xử lý + giao lead)
  function lineOf(convId) {
    if (!convId) return null;
    let r = db.prepare('SELECT line FROM zalo_rot WHERE conv_id = ?').get(convId);
    if (!r) { link(); r = db.prepare('SELECT line FROM zalo_rot WHERE conv_id = ?').get(convId); }
    return r?.line || null;
  }
  function linesOf(ids = []) {
    if (!ids.length) return new Map();
    link();
    return new Map(db.prepare(`SELECT conv_id, line FROM zalo_rot WHERE conv_id IN (${ids.map(() => '?').join(',')})`).all(...ids).map((r) => [r.conv_id, r.line]));
  }

  // ---------- Cấu hình cho t.js ----------
  function trackerConfig() {
    const c = cfg();
    if (!c.on || !c.lines.some((l) => l.active && zaloUrl(l.zalo))) return null;
    return { m: c.match || '' };
  }

  function config_() {
    const c = cfg();
    const reps = readSales(settings).reps;
    return { ...c, modes: ZR_MODES, routeFields: ROUTE_FIELDS, lines: c.lines.map((l) => ({ ...l, url: zaloUrl(l.zalo), inShift: inShift(l, clock()) })),
      fromSales: reps.filter((r) => r.phone).map((r) => ({ name: r.name, zalo: r.phone, active: r.active !== false })) };
  }
  function save(b = {}) {
    const v = validateZr(b, cfg());
    settings.set({ zaloRot: JSON.stringify(v) });
    return config_();
  }
  // Thử chia n lượt (không ghi gì): xem mỗi sale sẽ nhận bao nhiêu
  function simulate(b = {}, n = 20, at = clock()) {
    const c = b && Object.keys(b).length ? validateZr({ ...b, on: true }, cfg()) : { ...cfg(), on: true };
    const ins = db.prepare('INSERT INTO zalo_rot (at, line, zalo, why) VALUES (?,?,?,?)');
    const out = [];
    db.exec('SAVEPOINT zr_sim');
    try {
      for (let i = 0; i < Math.min(50, Math.max(1, Number(n) || 20)); i++) {
        const p = pick({}, at + i, c);
        if (!p) break;
        out.push({ line: p.line.name, why: p.why });
        ins.run(at + i, p.line.name, p.line.zalo, 'sim');
      }
    } finally { db.exec('ROLLBACK TO zr_sim'); db.exec('RELEASE zr_sim'); }
    const by = {};
    for (const x of out) by[x.line] = (by[x.line] || 0) + 1;
    return { order: out, count: by };
  }

  // ---------- Báo cáo ----------
  function report(R) {
    link();
    const c = cfg();
    const thr = config.fraudThreshold;
    const rows = db.prepare(`SELECT z.*, s.fraud_score, m.campaign_name, m.keyword, c.handled, c.handled_at, c.created_at c_at, c.suspicious c_susp,
        l.id lead_id, l.status, l.value, l.contacted_at, l.created_at l_at
      FROM zalo_rot z LEFT JOIN sessions s ON s.id = z.session_id LEFT JOIN gclid_map m ON m.gclid = z.gclid
      LEFT JOIN conversions c ON c.id = z.conv_id LEFT JOIN leads l ON l.conv_id = z.conv_id
      WHERE z.at >= ? AND z.at < ? AND z.why != 'sim' ORDER BY z.at`).all(R.since, R.until);
    const by = new Map();
    const lineRow = (n) => {
      if (!by.has(n)) by.set(n, { line: n, clicks: 0, visitors: new Set(), sus: 0, ads: 0, handled: 0, waiting: 0, leads: 0, won: 0, value: 0, junk: 0, resp: [] });
      return by.get(n);
    };
    for (const l of c.lines) lineRow(l.name);
    const heat = Array.from({ length: 7 }, () => Array(24).fill(0));
    const camp = new Map(), daily = new Map(), pages = new Map();
    let susTotal = 0;
    for (const r of rows) {
      const x = lineRow(r.line);
      const sus = (r.fraud_score || 0) >= thr || r.c_susp === 1 || r.handled === 'junk';
      x.clicks++; if (r.visitor_id) x.visitors.add(r.visitor_id);
      if (sus) { x.sus++; susTotal++; }
      if (r.gclid) x.ads++;
      if (r.handled) x.handled++; else if (r.conv_id && !sus) x.waiting++;
      if (r.handled === 'junk') x.junk++;
      if (r.lead_id) { x.leads++; if (r.status === 'won') { x.won++; x.value += r.value || 0; } }
      // Thời gian xử lý: từ lúc khách bấm Zalo tới lúc sale bấm xử lý trong hộp liên hệ
      if (r.handled_at && r.handled_at >= r.at) x.resp.push((r.handled_at - r.at) / MIN);
      if (sus) continue;
      const p = vnParts(r.at);
      heat[p.day][p.hour]++;
      const ck = r.campaign_name || r.utm_campaign || (r.src === 'link' || (r.src && r.src !== 'web') ? `Link tay (${r.src})` : r.gclid ? '(Google Ads)' : 'Không qua quảng cáo');
      const cm = camp.get(ck) || { name: ck, clicks: 0, leads: 0, won: 0, kw: new Map() };
      cm.clicks++; if (r.lead_id) cm.leads++; if (r.status === 'won') cm.won++;
      if (r.keyword || r.utm_term) { const k = r.keyword || r.utm_term; cm.kw.set(k, (cm.kw.get(k) || 0) + 1); }
      camp.set(ck, cm);
      const d = new Date(r.at + VN).toISOString().slice(0, 10);
      const dd = daily.get(d) || { date: d, clicks: 0, leads: 0 }; dd.clicks++; if (r.lead_id) dd.leads++; daily.set(d, dd);
      if (r.page) pages.set(r.page, (pages.get(r.page) || 0) + 1);
    }
    const median = (a) => { if (!a.length) return null; const s = [...a].sort((p, q) => p - q), m = s.length >> 1; return Math.round(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2); };
    const lines = [...by.values()].map((x) => {
      const cfgLine = c.lines.find((l) => l.name === x.line);
      const real = x.clicks - x.sus;
      return { line: x.line, active: cfgLine ? cfgLine.active : false, removed: !cfgLine, zalo: cfgLine?.zalo || '', clicks: x.clicks, visitors: x.visitors.size, sus: x.sus, ads: x.ads,
        handled: x.handled, waiting: x.waiting, junk: x.junk, leads: x.leads, won: x.won, value: x.value,
        leadRate: real ? x.leads / real : null, winRate: x.leads ? x.won / x.leads : null, respMin: median(x.resp), share: rows.length ? x.clicks / rows.length : 0 };
    }).filter((x) => !x.removed || x.clicks).sort((a, b) => b.clicks - a.clicks);
    // Giờ cao điểm: 3 khung giờ nhiều khách nhắn nhất
    const hours = Array(24).fill(0);
    heat.forEach((row) => row.forEach((v, h) => { hours[h] += v; }));
    const peak = hours.map((n, h) => ({ h, n })).filter((x) => x.n).sort((a, b) => b.n - a.n).slice(0, 3);
    return {
      on: c.on, total: rows.length, sus: susTotal, leads: lines.reduce((s, x) => s + x.leads, 0), won: lines.reduce((s, x) => s + x.won, 0),
      value: lines.reduce((s, x) => s + x.value, 0), waiting: lines.reduce((s, x) => s + x.waiting, 0),
      lines, heat, hours, peak,
      campaigns: [...camp.values()].sort((a, b) => b.clicks - a.clicks).slice(0, 15).map((x) => ({ ...x, kw: [...x.kw].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, n]) => ({ k, n })) })),
      pages: [...pages].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([p, n]) => ({ p, n })),
      daily: [...daily.values()],
      oa: oaReport(R),
    };
  }

  // Zalo OA (nếu khách nối webhook): giờ khách nhắn thật + thời gian OA trả lời tin đầu tiên
  function oaReport(R) {
    let msgs = [];
    try { msgs = db.prepare('SELECT sender, at, event, conv_id FROM zalo_msgs WHERE at >= ? AND at < ? ORDER BY at').all(R.since, R.until); } catch { return { connected: false, messages: 0 }; }
    const connected = Number(settings.get('_zaloHookAt') || 0) > 0;
    const user = msgs.filter((m) => /^user_send_/.test(m.event)), oa = msgs.filter((m) => /^oa_send_/.test(m.event));
    const hours = Array(24).fill(0);
    for (const m of user) hours[vnParts(m.at).hour]++;
    // Cuộc trò chuyện mới = tin đầu tiên của khách sau ≥ 12 giờ im lặng; thời gian trả lời = tin OA đầu tiên sau đó
    const lastUser = new Map(), conv = [];
    for (const m of msgs) {
      if (/^user_send_/.test(m.event)) {
        const prev = lastUser.get(m.sender);
        if (!prev || m.at - prev > 12 * 3600_000) conv.push({ sender: m.sender, at: m.at, reply: null, matched: !!m.conv_id });
        lastUser.set(m.sender, m.at);
      } else if (/^oa_send_/.test(m.event)) {
        const open = conv.findLast((x) => x.sender === m.sender && x.reply == null && m.at >= x.at);
        if (open) open.reply = m.at - open.at;
      }
    }
    const rep = conv.filter((x) => x.reply != null).map((x) => x.reply / MIN).sort((a, b) => a - b);
    const med = rep.length ? Math.round(rep[rep.length >> 1]) : null;
    return { connected, messages: user.length, replies: oa.length, chats: conv.length, matched: conv.filter((x) => x.matched).length,
      answered: rep.length, unanswered: conv.length - rep.length, respMin: med, within5: rep.filter((m) => m <= 5).length, hours };
  }

  function recent(limit = 50) {
    link();
    return db.prepare(`SELECT z.id, z.at, z.line, z.why, z.src, z.page, z.device, z.gclid IS NOT NULL ads, m.campaign_name campaign, m.keyword, s.fraud_score, c.handled, l.status
      FROM zalo_rot z LEFT JOIN sessions s ON s.id = z.session_id LEFT JOIN gclid_map m ON m.gclid = z.gclid LEFT JOIN conversions c ON c.id = z.conv_id LEFT JOIN leads l ON l.conv_id = z.conv_id
      WHERE z.why != 'sim' ORDER BY z.id DESC LIMIT ?`).all(Math.min(200, limit)).map((r) => ({ ...r, ads: !!r.ads, sus: (r.fraud_score || 0) >= config.fraudThreshold }));
  }

  return { config: config_, save, pick, route, link, lineOf, linesOf, trackerConfig, simulate, report, recent };
}
