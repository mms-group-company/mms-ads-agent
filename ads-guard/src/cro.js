// Tối ưu chuyển đổi trên website: phễu chuyển đổi, bỏ dở form, bản đồ bấm & cuộn, tiêu đề theo từ khóa,
// nút liên hệ nổi. Mã theo dõi t.js chỉ gửi TÊN ô form / vị trí bấm — không bao giờ gửi nội dung khách gõ mà chưa gửi.
import { toRange } from './range.js';
import { config } from './config.js';

const DAY = 86400_000;
const str = (v, n) => (v == null ? null : String(v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n) || null);
const int = (v, lo, hi) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : null; };

// Khóa trang: https://ten-mien/duong-dan (bỏ ?query, #hash, dấu / cuối)
export function pageKey(url) {
  try { const u = new URL(url); return u.origin + (u.pathname.replace(/\/+$/, '') || '/'); } catch { return null; }
}
const pathOf = (key) => { try { return new URL(key).pathname; } catch { return key || ''; } };

export const FUNNEL_STEPS = ['Truy cập', 'Xem kỹ (cuộn ≥50% hoặc ≥30 giây)', 'Tương tác (điền form / bấm gọi, Zalo)', 'Để lại thông tin (lead)', 'Lead hợp lệ', 'Sale đã liên hệ', 'Chốt đơn'];
export const DIMS = { page: 'Trang đích', device: 'Thiết bị', source: 'Nguồn', keyword: 'Từ khóa' };
const DEVICE = { mobile: 'Điện thoại', desktop: 'Máy tính', tablet: 'Máy tính bảng' };

function sourceOf(s) {
  if (s.gclid || s.gbraid || s.wbraid || /cpc|ppc|paid/i.test(s.utm_medium || '')) return 'Quảng cáo Google';
  const r = (s.referrer || '') + ' ' + (s.utm_source || '');
  if (/facebook|fb\.|instagram|zalo|tiktok|youtube/i.test(r)) return 'Mạng xã hội';
  if (/google\.|bing\.|coccoc|yahoo/i.test(r)) return 'Tìm kiếm tự nhiên';
  if (s.referrer) return 'Website khác';
  return 'Truy cập trực tiếp';
}

// ---------- Cài đặt: tiêu đề theo từ khóa & nút liên hệ nổi ----------
export const DEFAULT_DKI = { rules: [] };
export const DEFAULT_WIDGET = { on: false, pos: 'right', color: '#e53935', phone: '', phoneLabel: 'Gọi ngay', zalo: '', form: '', formLabel: 'Nhận tư vấn',
  offCall: true, cbOn: true, cbLabel: 'Để lại SĐT, sáng mai gọi lại', pages: '*' };

const readJson = (settings, k, def) => { try { return { ...def, ...JSON.parse(settings.get(k) || '{}') }; } catch { return { ...def }; } };
const pagePattern = (p) => { const v = str(p, 200) || '*'; if (v !== '*' && !/^\/[^\s<>"']*\*?$/.test(v)) throw new Error(`Trang "${v}" phải bắt đầu bằng / (ví dụ /dich-vu, /dich-vu*, hoặc * cho mọi trang)`); return v; };
const selector = (s) => { const v = str(s, 200); if (!v) throw new Error('Nhập vị trí cần đổi chữ (ví dụ h1)'); if (/[<>{}]/.test(v)) throw new Error('Vị trí (CSS selector) không hợp lệ'); return v; };

export function validateDki(b) {
  if (!Array.isArray(b.rules) || b.rules.length > 10) throw new Error('Tối đa 10 quy tắc');
  return { rules: b.rules.map((r) => {
    const map = (Array.isArray(r.map) ? r.map : []).slice(0, 30).map((m) => [String(m?.[0] ?? '').toLowerCase().trim().slice(0, 60), str(m?.[1], 200)]).filter((m) => m[0] && m[1]);
    const tpl = str(r.tpl, 200);
    if (tpl && !tpl.includes('{kw}')) throw new Error('Mẫu chèn từ khóa phải có {kw}');
    if (!map.length && !tpl) throw new Error('Mỗi quy tắc cần ít nhất 1 cặp "từ khóa chứa → chữ hiển thị" hoặc mẫu {kw}');
    return { page: pagePattern(r.page), sel: selector(r.sel), map, tpl: tpl || '' };
  }) };
}

export function validateWidget(b, cur) {
  const o = { ...cur };
  if (b.on !== undefined) o.on = !!b.on;
  if (b.pos !== undefined) o.pos = b.pos === 'left' ? 'left' : 'right';
  if (b.color !== undefined) { if (!/^#[0-9a-f]{6}$/i.test(b.color)) throw new Error('Màu không hợp lệ'); o.color = b.color; }
  if (b.phone !== undefined) { const p = String(b.phone).replace(/[^\d+]/g, ''); if (p && !/^\+?\d{8,12}$/.test(p)) throw new Error('Số điện thoại không hợp lệ'); o.phone = p; }
  if (b.zalo !== undefined) {
    let z = String(b.zalo || '').trim();
    if (/^0\d{9}$/.test(z)) z = 'https://zalo.me/' + z;
    if (z && !/^https:\/\/(zalo\.me|oa\.zalo\.me)\/[\w./-]+$/.test(z)) throw new Error('Zalo: nhập số điện thoại Zalo hoặc link https://zalo.me/...');
    o.zalo = z;
  }
  if (b.form !== undefined) { const f = str(b.form, 300) || ''; if (f && !/^(https?:\/\/|\/|#)/.test(f) && /[<>{}]/.test(f)) throw new Error('Form: nhập link trang form hoặc vị trí (#id)'); o.form = f; }
  for (const k of ['phoneLabel', 'formLabel', 'cbLabel']) if (b[k] !== undefined) o[k] = str(b[k], 60) || DEFAULT_WIDGET[k];
  if (b.offCall !== undefined) o.offCall = !!b.offCall;
  if (b.cbOn !== undefined) o.cbOn = !!b.cbOn;
  if (b.pages !== undefined) o.pages = pagePattern(b.pages);
  if (o.on && !o.phone && !o.zalo && !o.form) throw new Error('Nhập ít nhất số điện thoại, Zalo hoặc form');
  return o;
}

export function makeCro({ db, settings, workHours = () => ({ start: 8, end: 20, days: [1, 2, 3, 4, 5, 6] }), abtest = null, calls = null }) {
  const dki = () => readJson(settings, 'dki', DEFAULT_DKI);
  const widget = () => readJson(settings, 'widget', DEFAULT_WIDGET);

  // ---------- Nhận dữ liệu từ t.js ----------
  const insClick = db.prepare('INSERT INTO click_points (page, dev, x, y, doc_h, label, interactive, rage, at) VALUES (?,?,?,?,?,?,?,?,?)');
  const insEv = db.prepare('INSERT INTO page_events (sid, page, name, form, field, filled, at) VALUES (?,?,?,?,?,?,?)');
  function ingest(ev, s, now = Date.now()) {
    if (!s || s.webdriver) return;
    const page = pageKey(ev.url);
    if (!page) return;
    if (Array.isArray(ev.clk)) {
      for (const c of ev.clk.slice(0, 40)) {
        const x = int(c?.x, 0, 1000), y = int(c?.y, 0, 1000);
        if (x === null || y === null) continue;
        insClick.run(page, s.device || 'desktop', x, y, int(c.h, 0, 100000) || 0, str(c.l, 60), c.i ? 1 : 0, c.r ? 1 : 0, now);
      }
    }
    if (Array.isArray(ev.fev)) {
      for (const e of ev.fev.slice(0, 20)) {
        if (!['form_start', 'form_submit', 'form_abandon', 'widget'].includes(e?.n)) continue;
        insEv.run(s.id, page, e.n, str(e.f, 80), str(e.fld, 40), int(e.c, 0, 100) ?? 0, now);
      }
    }
    if (ev.type === 'pv' && ev.ab && typeof ev.ab === 'object' && abtest) abtest.expose(ev.ab, s, now);
  }

  // ---------- 13. Phễu chuyển đổi ----------
  function funnel(days = 30, dim = 'page', now = Date.now()) {
    if (!DIMS[dim]) dim = 'page';
    const R = toRange(days, now);
    const rows = db.prepare(`SELECT s.id, s.landing_url, s.device, s.gclid, s.gbraid, s.wbraid, s.utm_source, s.utm_medium, s.utm_term, s.referrer,
        s.max_scroll, s.duration_ms, m.keyword,
        EXISTS (SELECT 1 FROM page_events e WHERE e.sid = s.id AND e.name = 'form_start') fstart,
        EXISTS (SELECT 1 FROM conversions c WHERE c.session_id = s.id) conv,
        l.lead, l.valid, l.contacted, l.won
      FROM sessions s LEFT JOIN gclid_map m ON m.gclid = s.gclid
      LEFT JOIN (SELECT session_id, 1 lead, MAX(quality IN ('ok','suspect') AND status != 'junk') valid,
          MAX(contacted_at IS NOT NULL OR status IN ('contacted','won','lost')) contacted, MAX(status = 'won') won
        FROM leads WHERE session_id IS NOT NULL GROUP BY session_id) l ON l.session_id = s.id
      WHERE s.started_at BETWEEN ? AND ? AND s.fraud_score < ? AND s.webdriver = 0`).all(R.since, R.until, config.fraudThreshold);
    const keyOf = (s) => dim === 'device' ? (DEVICE[s.device] || 'Khác') : dim === 'source' ? sourceOf(s)
      : dim === 'keyword' ? (s.keyword || s.utm_term || '(không rõ)') : (pathOf(pageKey(s.landing_url) || '') || '(không rõ)');
    const by = new Map(); const total = Array(7).fill(0);
    for (const s of rows) {
      const flags = [1, s.max_scroll >= 50 || s.duration_ms >= 30000, s.fstart || s.conv, s.lead, s.valid, s.contacted, s.won].map((x) => (x ? 1 : 0));
      const k = keyOf(s);
      if (!by.has(k)) by.set(k, Array(7).fill(0));
      const a = by.get(k);
      flags.forEach((f, i) => { a[i] += f; total[i] += f; });
    }
    const list = [...by.entries()].map(([key, counts]) => ({ key, counts })).sort((a, b) => b.counts[0] - a.counts[0]).slice(0, 30);
    return { days: R.days, dim, dims: DIMS, steps: FUNNEL_STEPS, total, rows: list, insights: insights(total, list) };
  }

  function insights(t, rows) {
    const out = [];
    const r = (a, b) => (b ? a / b : null);
    if (t[0] < 30) return [{ level: 'info', msg: `Mới có ${t[0]} lượt truy cập — cần thêm dữ liệu để phân tích phễu chính xác.` }];
    if (r(t[1], t[0]) < 0.4) out.push({ level: 'bad', step: 1, msg: `${Math.round((1 - r(t[1], t[0])) * 100)}% khách rời trang ngay (không cuộn tới nửa trang, ở lại dưới 30 giây). Kiểm tra tốc độ tải trên điện thoại và tiêu đề có khớp từ khóa quảng cáo không (tab Trang đích AI).` });
    if (r(t[2], t[1]) !== null && r(t[2], t[1]) < 0.12) out.push({ level: 'bad', step: 2, msg: `Khách đọc kỹ nhưng chỉ ${Math.round(r(t[2], t[1]) * 100)}% bấm gọi / điền form. Đưa nút gọi, Zalo, form lên màn hình đầu và bật "Nút liên hệ nổi".` });
    if (r(t[3], t[2]) !== null && t[2] >= 10 && r(t[3], t[2]) < 0.35) out.push({ level: 'warn', step: 3, msg: `Nhiều khách bắt đầu tương tác nhưng không để lại thông tin (${Math.round(r(t[3], t[2]) * 100)}%). Xem phần "Bỏ dở form" bên dưới để biết khách bỏ ở ô nào.` });
    if (r(t[4], t[3]) !== null && t[3] >= 5 && r(t[4], t[3]) < 0.7) out.push({ level: 'warn', step: 4, msg: `${Math.round((1 - r(t[4], t[3])) * 100)}% lead là rác/trùng — kiểm tra từ khóa, vị trí hiển thị quảng cáo và chống click ảo.` });
    if (r(t[5], t[4]) !== null && t[4] >= 5 && r(t[5], t[4]) < 0.85) out.push({ level: 'bad', step: 5, msg: `Sale mới liên hệ ${Math.round(r(t[5], t[4]) * 100)}% lead hợp lệ — đang bỏ phí lead đã trả tiền. Bật nhắc gọi trong tab Sale.` });
    if (r(t[6], t[5]) !== null && t[5] >= 10 && r(t[6], t[5]) < 0.1) out.push({ level: 'warn', step: 6, msg: `Tỷ lệ chốt chỉ ${Math.round(r(t[6], t[5]) * 100)}% — bật chăm sóc lại lead ngày 1/3/7 và xem lại kịch bản tư vấn, báo giá.` });
    const lr = r(t[3], t[0]);
    const weak = rows.filter((x) => x.counts[0] >= 50 && lr && x.counts[3] / x.counts[0] < lr * 0.5).slice(0, 3);
    for (const w of weak) out.push({ level: 'warn', msg: `"${w.key}": ${w.counts[0]} lượt truy cập nhưng tỷ lệ ra lead chỉ ${(w.counts[3] / w.counts[0] * 100).toFixed(1)}% (trung bình ${(lr * 100).toFixed(1)}%).` });
    if (!out.length) out.push({ level: 'good', msg: 'Phễu chưa có điểm rơi bất thường. Tiếp tục thử nghiệm A/B để tăng tỷ lệ chuyển đổi.' });
    return out;
  }

  // ---------- 14. Bỏ dở form ----------
  function forms(days = 30, now = Date.now()) {
    const { since, until } = toRange(days, now);
    const list = db.prepare(`SELECT page, form, SUM(name = 'form_start') starts, SUM(name = 'form_submit') submits, SUM(name = 'form_abandon') abandons
      FROM page_events WHERE at BETWEEN ? AND ? AND name LIKE 'form_%' GROUP BY page, form HAVING starts > 0 ORDER BY starts DESC LIMIT 30`).all(since, until);
    const fields = db.prepare(`SELECT page, form, field, COUNT(*) n, AVG(filled) filled FROM page_events WHERE at BETWEEN ? AND ? AND name = 'form_abandon'
      GROUP BY page, form, field ORDER BY n DESC`).all(since, until);
    return list.map((f) => {
      const fl = fields.filter((x) => x.page === f.page && x.form === f.form).slice(0, 8)
        .map((x) => ({ field: x.field || '(không rõ)', n: x.n, share: f.abandons ? x.n / f.abandons : 0, filled: Math.round((x.filled || 0) * 10) / 10 }));
      const rate = f.starts ? Math.max(0, 1 - f.submits / f.starts) : 0;
      const tips = [];
      const top = fl[0];
      if (top && f.abandons >= 5 && top.share >= 0.3) tips.push(`${Math.round(top.share * 100)}% khách bỏ dở dừng ở ô "${top.field}" — cân nhắc bỏ ô này, để không bắt buộc, hoặc ghi rõ lý do cần.`);
      if (f.starts >= 10 && rate >= 0.6) tips.push(`${Math.round(rate * 100)}% khách bắt đầu điền nhưng không gửi — rút gọn form còn Tên + SĐT, thêm "Gọi lại trong 5 phút" cạnh nút gửi.`);
      return { page: pathOf(f.page), url: f.page, form: f.form, starts: f.starts, submits: f.submits, abandons: f.abandons, rate, fields: fl, tips };
    });
  }

  // ---------- 15. Bản đồ bấm & cuộn ----------
  function heatPages(days = 30, now = Date.now()) {
    return db.prepare(`SELECT page, COUNT(*) clicks, SUM(dev = 'mobile') mobile FROM click_points WHERE at BETWEEN ? AND ? GROUP BY page ORDER BY clicks DESC LIMIT 30`).all(toRange(days, now).since, toRange(days, now).until)
      .map((p) => ({ ...p, path: pathOf(p.page) }));
  }

  function heat(page, dev = 'mobile', days = 30, now = Date.now()) {
    const { since, until } = toRange(days, now);
    const devs = dev === 'mobile' ? ['mobile', 'tablet'] : ['desktop'];
    const ph = devs.map(() => '?').join(',');
    const pts = db.prepare(`SELECT x, y, doc_h h, rage r, interactive i FROM click_points WHERE page = ? AND dev IN (${ph}) AND at BETWEEN ? AND ? ORDER BY at DESC LIMIT 5000`).all(page, ...devs, since, until);
    const hs = pts.map((p) => p.h).filter((h) => h > 0).sort((a, b) => a - b);
    const top = db.prepare(`SELECT label, COUNT(*) n, MAX(interactive) i, SUM(rage) rage FROM click_points WHERE page = ? AND dev IN (${ph}) AND at BETWEEN ? AND ? AND label IS NOT NULL
      GROUP BY label ORDER BY n DESC LIMIT 60`).all(page, ...devs, since, until);
    const dead = top.filter((t) => !t.i && t.n >= 3 && !/^(body|html|main|section|div|p|span)\s*$/.test(t.label)).slice(0, 10);
    const rage = top.filter((t) => t.rage > 0).sort((a, b) => b.rage - a.rage).slice(0, 10);
    // Độ sâu cuộn: % lượt xem trang kéo tới 25/50/75/100%
    const views = db.prepare(`SELECT p.url, p.max_scroll FROM pages p JOIN sessions s ON s.id = p.sid WHERE s.started_at BETWEEN ? AND ? AND s.webdriver = 0
      AND s.device IN (${ph}) AND p.url LIKE ? LIMIT 50000`).all(since, until, ...devs, page.split('?')[0] + '%').filter((v) => pageKey(v.url) === page);
    const reach = [25, 50, 75, 100].map((t) => ({ at: t, share: views.length ? views.filter((v) => v.max_scroll >= t - 2).length / views.length : 0 }));
    return { page, dev, points: pts.map((p) => [p.x, p.y, p.r]), docH: hs.length ? hs[Math.floor(hs.length / 2)] : 0, top: top.slice(0, 15), dead, rage, views: views.length, reach };
  }

  // ---------- 19. Nút liên hệ nổi: thống kê ----------
  function widgetStats(days = 30, now = Date.now()) {
    const { since, until } = toRange(days, now);
    const clicks = db.prepare(`SELECT form btn, COUNT(*) n FROM page_events WHERE name = 'widget' AND at BETWEEN ? AND ? GROUP BY form`).all(since, until);
    const leads = db.prepare(`SELECT COUNT(*) n, SUM(quality IN ('ok','suspect') AND status != 'junk') valid, SUM(status = 'won') won, COALESCE(SUM(CASE WHEN status = 'won' THEN value END), 0) revenue
      FROM leads WHERE form = 'ag-callback' AND created_at BETWEEN ? AND ?`).get(since, until);
    // Lead (form trên trang) của các lượt truy cập có bấm nút nổi
    const after = db.prepare(`SELECT e.form btn, COUNT(DISTINCT l.id) leads, SUM(l.status = 'won') won FROM page_events e JOIN leads l ON l.session_id = e.sid
      WHERE e.name = 'widget' AND e.at BETWEEN ? AND ? AND l.quality IN ('ok','suspect') GROUP BY e.form`).all(since, until);
    const LABEL = { widget_call: '📞 Gọi', widget_zalo: '💬 Zalo', widget_form: '📝 Form', widget_cb_open: '🌙 Mở form gọi lại', widget_callback: '🌙 Gửi SĐT ngoài giờ' };
    return { buttons: Object.keys(LABEL).map((k) => ({ key: k, label: LABEL[k], clicks: clicks.find((c) => c.btn === k)?.n || 0,
      leads: after.find((a) => a.btn === k)?.leads || 0, won: after.find((a) => a.btn === k)?.won || 0 })), callback: leads };
  }

  // ---------- Cấu hình nhúng vào t.js (đổi chữ A/B, tiêu đề theo từ khóa, nút nổi, số điện thoại) ----------
  let cache = null;
  function trackerConfig(now = Date.now()) {
    if (cache && now - cache.at < 60_000) return cache.cfg;
    const cfg = {};
    const tests = abtest ? abtest.trackerTests() : [];
    if (tests.length) cfg.ab = tests;
    const d = dki();
    if (d.rules.length) {
      cfg.dki = d.rules.map((r) => ({ p: r.page, s: r.sel, m: r.map, t: r.tpl || undefined }));
      if (d.rules.some((r) => r.tpl)) {
        // Chỉ chèn nguyên văn những từ khóa có thật trong tài khoản (tránh kẻ xấu tự gõ chữ bậy lên link)
        cfg.kw = db.prepare(`SELECT LOWER(keyword) k, COUNT(*) n FROM gclid_map WHERE keyword IS NOT NULL AND keyword != '' GROUP BY LOWER(keyword) ORDER BY n DESC LIMIT 300`).all()
          .map((r) => r.k.replace(/[+"\[\]]/g, '').replace(/\s+/g, ' ').trim()).filter(Boolean);
      }
    }
    const w = widget();
    if (w.on) cfg.wg = { pos: w.pos, color: w.color, phone: w.phone, phoneLabel: w.phoneLabel, zalo: w.zalo, form: w.form, formLabel: w.formLabel,
      offCall: w.offCall, cb: w.cbOn ? w.cbLabel : '', p: w.pages, hours: workHours() };
    const n = calls ? calls.trackerNumbers() : null;
    if (n) cfg.num = n;
    cache = { at: now, cfg };
    return cfg;
  }
  const invalidate = () => { cache = null; };

  function saveDki(b) { const v = validateDki(b); settings.set({ dki: JSON.stringify(v) }); invalidate(); return v; }
  function saveWidget(b) { const v = validateWidget(b, widget()); settings.set({ widget: JSON.stringify(v) }); invalidate(); return v; }
  // Từ khóa gợi ý cho quy tắc tiêu đề (từ khóa ra nhiều click nhất)
  const topKeywords = () => db.prepare(`SELECT LOWER(keyword) k, COUNT(*) n FROM gclid_map WHERE keyword IS NOT NULL AND keyword != '' GROUP BY LOWER(keyword) ORDER BY n DESC LIMIT 30`).all();

  return { ingest, funnel, forms, heatPages, heat, widgetStats, trackerConfig, invalidate, dki, widget, saveDki, saveWidget, topKeywords };
}
