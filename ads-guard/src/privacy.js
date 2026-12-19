// 78. Tuân thủ dữ liệu cá nhân (Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15, Nghị định 356/2025/NĐ-CP — hiệu lực 01/01/2026;
//     xử phạt theo Nghị định 330/2026/NĐ-CP):
// - Xin đồng ý trước khi theo dõi hành vi (Điều 28 Luật 91/2025): banner tiếng Việt có sẵn trong t.js, 2 nút ngang nhau,
//   không chọn sẵn; nhật ký đồng ý (thời điểm + nội dung đã đồng ý) để chứng minh khi được hỏi (Nghị định 356/2025).
// - Tự xoá chi tiết lượt truy cập (IP, trang đã xem, điểm click…) cũ hơn N ngày, vẫn giữ số tổng hợp theo ngày (site_daily).
// - Tuỳ chọn ẩn tên / số điện thoại / email của lead cũ hơn M ngày (giữ trạng thái, giá trị đơn để báo cáo).
// - Xử lý yêu cầu xoá dữ liệu của 1 người (theo số điện thoại / email).
// - Nhật ký ai xem / tải danh sách khách (không lưu thông tin cá nhân trong nhật ký).
import crypto from 'node:crypto';
import { config } from './config.js';
import { vnDate } from './range.js';

const DAY = 86400_000, VN = 7 * 3600_000;
const AD = '(gclid IS NOT NULL OR gbraid IS NOT NULL OR wbraid IS NOT NULL)';
const ORG = "(referrer LIKE '%google.%' OR referrer LIKE '%bing.%' OR referrer LIKE '%coccoc%')";
export const maskPhone = (p) => { const s = String(p || '').replace(/\D/g, ''); return s ? `${s.slice(0, 3)}•••${s.slice(-2)}` : ''; };
// IP rút gọn cho nhật ký đồng ý: đủ để đối chiếu, không lưu IP đầy đủ (IPv4 bỏ số cuối, IPv6 giữ 3 nhóm đầu)
export const maskIp = (ip) => { const s = String(ip || ''); if (!s) return null; if (s.includes(':')) return s.split(':').slice(0, 3).join(':') + '::'; const p = s.split('.'); return p.length === 4 ? `${p[0]}.${p[1]}.${p[2]}.0` : null; };
export const CONSENT_TEXT = 'Website dùng cookie và công cụ đo lường để biết bạn đến từ quảng cáo nào và chống click ảo. Bạn có đồng ý cho thu thập dữ liệu này không? Bạn có thể đổi ý bất cứ lúc nào.';
const isUrl = (u) => { try { return ['http:', 'https:'].includes(new URL(u).protocol); } catch { return false; } };
export function ensureConsentTables(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS consent_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, visitor_id TEXT, session_id TEXT, choice INTEGER,
      source TEXT, version TEXT, url TEXT, ip TEXT);
    CREATE INDEX IF NOT EXISTS idx_consent_at ON consent_log(at);
    CREATE INDEX IF NOT EXISTS idx_consent_vid ON consent_log(visitor_id);
    CREATE TABLE IF NOT EXISTS consent_texts (version TEXT PRIMARY KEY, text TEXT, policy_url TEXT, first_at INTEGER);`);
}
const normPhone = (p) => { let s = String(p || '').replace(/\D/g, ''); if (s.startsWith('84')) s = '0' + s.slice(2); return s; };

export function makePrivacy({ db, settings }) {
  db.exec(`CREATE TABLE IF NOT EXISTS site_daily (date TEXT PRIMARY KEY, visits INTEGER, ad_visits INTEGER, org_visits INTEGER, mobile INTEGER, desktop INTEGER, quick INTEGER);
    CREATE TABLE IF NOT EXISTS privacy_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, kind TEXT, who TEXT, detail TEXT, n INTEGER);
    CREATE INDEX IF NOT EXISTS idx_privacy_log ON privacy_log(at);`);
  ensureConsentTables(db);

  const DEF = { days: 395, leadDays: 0, on: true, consent: 'off', formFields: '', policyUrl: '', bannerText: '' };
  function cfg() { try { return { ...DEF, ...JSON.parse(settings.get('privacy') || '{}') }; } catch { return { ...DEF }; } }
  function saveCfg(b) {
    const c = cfg();
    if (b.on !== undefined) c.on = !!b.on;
    if (b.days !== undefined) { const n = Number(b.days); if (!(n >= 90 && n <= 1100)) throw new Error('Thời gian giữ lượt truy cập: 90–1100 ngày'); c.days = Math.round(n); }
    if (b.leadDays !== undefined) { const n = Number(b.leadDays); if (!(n === 0 || (n >= 180 && n <= 3650))) throw new Error('Ẩn thông tin lead: 0 (không ẩn) hoặc 180–3650 ngày'); c.leadDays = Math.round(n); }
    if (b.consent !== undefined) { if (!['off', 'gcm', 'required', 'banner'].includes(b.consent)) throw new Error('Chế độ đồng ý không hợp lệ'); c.consent = b.consent; }
    if (b.policyUrl !== undefined) { const u = String(b.policyUrl || '').trim(); if (u && (!isUrl(u) || u.length > 300)) throw new Error('Link chính sách bảo mật phải bắt đầu bằng https://'); c.policyUrl = u; }
    if (b.bannerText !== undefined) { const t = String(b.bannerText || '').replace(/\s+/g, ' ').trim(); if (t.length > 400) throw new Error('Lời xin đồng ý tối đa 400 ký tự'); c.bannerText = t; }
    if (b.formFields !== undefined) {
      const raw = String(b.formFields || '').trim();
      const list = raw === '-' ? ['-'] : [...new Set(raw.split(/[\s,;]+/).filter(Boolean))];
      if (list.length > 30) throw new Error('Tối đa 30 tên ô');
      const bad = list.find((x) => x !== '-' && !/^[\w\-[\].]{1,60}$/.test(x));
      if (bad) throw new Error(`Tên ô không hợp lệ: ${bad.slice(0, 60)}`);
      c.formFields = list.join(', ');
    }
    settings.set({ privacy: JSON.stringify(c) });
    if (c.consent === 'banner') { const v = consentVersion(c); putText.run(v.version, v.text, v.url, Date.now()); }
    return cfg();
  }
  // Cấu hình gửi cho t.js (chỉ khi khác mặc định)
  function trackerConfig() {
    const c = cfg(), o = {};
    if (c.consent && c.consent !== 'off') o.c = c.consent;
    if (c.consent === 'banner') { const v = consentVersion(c); o.cv = v.version; o.bt = v.text; if (c.policyUrl) o.pu = c.policyUrl; }
    if (c.formFields) o.ff = c.formFields === '-' ? [] : c.formFields.split(/,\s*/).filter(Boolean);
    return Object.keys(o).length ? o : null;
  }
  // Phiên bản lời xin đồng ý = mã băm của nội dung + link chính sách: đổi nội dung → khách được hỏi lại,
  // và nhật ký lưu đúng nội dung khách đã thấy khi bấm (bằng chứng theo Nghị định 356/2025)
  function consentVersion(c = cfg()) {
    const text = c.bannerText || CONSENT_TEXT, url = c.policyUrl || '';
    const version = crypto.createHash('sha256').update(text + '\n' + url).digest('hex').slice(0, 10);
    return { version, text, url };
  }
  const putText = db.prepare('INSERT OR IGNORE INTO consent_texts (version, text, policy_url, first_at) VALUES (?,?,?,?)');
  const putConsent = db.prepare('INSERT INTO consent_log (at, visitor_id, session_id, choice, source, version, url, ip) VALUES (?,?,?,?,?,?,?,?)');
  // t.js gửi khi khách bấm Đồng ý / Từ chối (banner) hoặc website gọi adsGuard('consent', …)
  function recordConsent(ev, ip, now = Date.now()) {
    const s = (v, n) => (v == null ? null : String(v).slice(0, n));
    const vid = s(ev.vid, 64);
    if (!vid) return false;
    const cur = consentVersion();
    const version = s(ev.cv, 20) || null;
    if (version && version === cur.version) putText.run(cur.version, cur.text, cur.url, now);
    const source = ['banner', 'api', 'gcm'].includes(ev.src) ? ev.src : 'api';
    putConsent.run(now, vid, s(ev.sid, 64), ev.choice ? 1 : 0, source, version, s(ev.url, 500), maskIp(ip));
    return true;
  }
  function consentStats(now = Date.now()) {
    const since = now - 30 * DAY;
    const r = db.prepare('SELECT SUM(choice = 1) yes, SUM(choice = 0) no FROM consent_log WHERE at >= ?').get(since);
    const recent = db.prepare(`SELECT l.at, l.choice, l.source, l.version, l.url, l.ip, substr(l.visitor_id, 1, 6) vid FROM consent_log l ORDER BY l.id DESC LIMIT 50`).all();
    const texts = db.prepare('SELECT version, text, policy_url, first_at FROM consent_texts ORDER BY first_at DESC LIMIT 10').all();
    return { d30: { yes: r.yes || 0, no: r.no || 0 }, recent, texts, current: consentVersion() };
  }
  // CSV nhật ký đồng ý (gửi cơ quan / khách khi được yêu cầu chứng minh)
  function consentCsv(days = 365, now = Date.now()) {
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = db.prepare(`SELECT l.at, l.visitor_id, l.choice, l.source, l.version, t.text, t.policy_url, l.url, l.ip FROM consent_log l
      LEFT JOIN consent_texts t ON t.version = l.version WHERE l.at >= ? ORDER BY l.id`).all(now - days * DAY);
    const head = 'thoi_gian,ma_khach,lua_chon,cach_dong_y,phien_ban,noi_dung_da_thay,link_chinh_sach,trang,ip_rut_gon';
    return [head, ...rows.map((r) => [new Date(r.at).toISOString(), r.visitor_id, r.choice ? 'dong_y' : 'tu_choi', r.source, r.version, r.text, r.policy_url, r.url, r.ip].map(q).join(','))].join('\n') + '\n';
  }
  const log = (kind, who, detail, n = 0) => db.prepare('INSERT INTO privacy_log (at, kind, who, detail, n) VALUES (?,?,?,?,?)').run(Date.now(), kind, String(who || '').slice(0, 80), String(detail || '').slice(0, 300), n);

  // Tổng hợp theo ngày trước khi xoá chi tiết
  function aggregate(beforeMs) {
    const rows = db.prepare(`SELECT strftime('%Y-%m-%d', started_at / 1000 + 25200, 'unixepoch') d, COUNT(*) v, SUM(${AD}) ad, SUM(NOT ${AD} AND ${ORG}) org,
        SUM(device = 'mobile') mob, SUM(device = 'desktop') desk, SUM(COALESCE(duration_ms,0) < 10000 AND COALESCE(pageviews,1) <= 1 AND COALESCE(max_scroll,0) < 50) q
      FROM sessions WHERE started_at < ? AND webdriver = 0 AND fraud_score < ? GROUP BY 1`).all(beforeMs, config.fraudThreshold);
    const st = db.prepare(`INSERT INTO site_daily VALUES (?,?,?,?,?,?,?) ON CONFLICT(date) DO UPDATE SET visits = visits + excluded.visits, ad_visits = ad_visits + excluded.ad_visits,
      org_visits = org_visits + excluded.org_visits, mobile = mobile + excluded.mobile, desktop = desktop + excluded.desktop, quick = quick + excluded.quick`);
    for (const r of rows) st.run(r.d, r.v, r.ad || 0, r.org || 0, r.mob || 0, r.desk || 0, r.q || 0);
    return rows.length;
  }

  // Chạy mỗi ngày: xoá chi tiết cũ
  const hasTable = (n) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(n);
  function prune(now = Date.now(), { force = false } = {}) {
    const c = cfg();
    if (!c.on && !force) return { skipped: true };
    const key = `privacy|${vnDate(now)}`;
    if (!force) { if (db.prepare('SELECT 1 FROM alerts_sent WHERE key = ?').get(key)) return { skipped: true }; db.prepare('INSERT INTO alerts_sent (key, at) VALUES (?,?)').run(key, now); }
    // cắt theo đầu ngày (giờ VN) để số tổng hợp mỗi ngày đầy đủ
    const cut = Date.parse(vnDate(now - c.days * DAY) + 'T00:00:00Z') - VN;
    const out = { sessions: 0, events: 0, leads: 0 };
    db.exec('BEGIN');
    try {
      aggregate(cut);
      const ids = 'SELECT id FROM sessions WHERE started_at < ?';
      db.prepare(`DELETE FROM pages WHERE sid IN (${ids})`).run(cut);
      if (hasTable('session_trail')) out.events += db.prepare('DELETE FROM session_trail WHERE at < ?').run(cut).changes; // dòng thời gian phiên
      db.prepare(`DELETE FROM ab_exposures WHERE sid IN (${ids})`).run(cut);
      out.events += db.prepare('DELETE FROM page_events WHERE at < ?').run(cut).changes;
      out.events += db.prepare('DELETE FROM click_points WHERE at < ?').run(cut).changes;
      out.sessions = db.prepare('DELETE FROM sessions WHERE started_at < ?').run(cut).changes;
      db.prepare('DELETE FROM number_leases WHERE at < ?').run(cut); // số điện thoại riêng đã cấp cho lượt click (gắn mã click)
      db.prepare('UPDATE conversions SET ip = NULL, visitor_id = NULL WHERE created_at < ? AND ip IS NOT NULL').run(cut);
      if (hasTable('zalo_rot')) db.prepare('UPDATE zalo_rot SET ip = NULL, visitor_id = NULL, session_id = NULL WHERE at < ? AND (ip IS NOT NULL OR visitor_id IS NOT NULL)').run(cut); // chia khách Zalo
      db.prepare("UPDATE calls SET caller = substr(caller, 1, 3) || '•••' || substr(caller, -2), recording = NULL WHERE started_at < ? AND caller NOT LIKE '%•••%'").run(cut);
      if (c.leadDays) {
        const lc = now - c.leadDays * DAY;
        out.leads = db.prepare("UPDATE leads SET name = NULL, phone = NULL, email = NULL, message = NULL, extra = NULL, ip = NULL, fingerprint = NULL, note = CASE WHEN note IS NULL THEN NULL ELSE '(đã ẩn)' END WHERE created_at < ? AND (phone IS NOT NULL OR email IS NOT NULL OR name IS NOT NULL)").run(lc).changes;
      }
      db.prepare('DELETE FROM privacy_log WHERE at < ?').run(now - 730 * DAY);
      // Nhật ký đồng ý giữ lâu hơn dữ liệu (ít nhất 3 năm) để còn chứng minh được sau khi chi tiết đã xoá
      db.prepare('DELETE FROM consent_log WHERE at < ?').run(now - Math.max(1095, c.days) * DAY);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    if (out.sessions || out.leads) log('prune', 'Tự động', `Xoá lượt truy cập trước ${vnDate(cut)}${out.leads ? `, ẩn thông tin ${out.leads} lead` : ''}`, out.sessions + out.leads);
    return out;
  }

  // Tìm mọi dữ liệu của 1 người
  function find(q) {
    const s = String(q || '').trim();
    if (s.length < 6) throw new Error('Nhập số điện thoại hoặc email đầy đủ');
    const email = s.includes('@') ? s.toLowerCase() : null, phone = email ? null : normPhone(s);
    if (!email && phone.length < 9) throw new Error('Số điện thoại không hợp lệ');
    const leads = email
      ? db.prepare('SELECT id, session_id, visitor_id, created_at, status FROM leads WHERE lower(email) = ?').all(email)
      : db.prepare("SELECT id, session_id, visitor_id, created_at, status, phone FROM leads WHERE phone IS NOT NULL").all().filter((l) => normPhone(l.phone) === phone);
    const visitors = [...new Set(leads.map((l) => l.visitor_id).filter(Boolean))];
    const sessions = visitors.length ? db.prepare(`SELECT COUNT(*) n FROM sessions WHERE visitor_id IN (${visitors.map(() => '?').join(',')})`).get(...visitors).n : 0;
    const calls = phone ? db.prepare('SELECT id, caller, called FROM calls').all().filter((c) => normPhone(c.caller) === phone || normPhone(c.called) === phone).length : 0;
    const hasOrders = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'revenue_orders'").get();
    const orders = !hasOrders ? 0 : db.prepare(`SELECT COUNT(*) n FROM revenue_orders WHERE ${email ? 'lower(email) = ?' : 'phone = ?'}`).get(email || phone)?.n || 0;
    return { hasOrders, query: email ? email.replace(/^(.{2}).*(@.*)$/, '$1•••$2') : maskPhone(phone), email, phone, leads: leads.map((l) => ({ id: l.id, created_at: l.created_at, status: l.status })), visitors, sessions, calls, orders };
  }
  function erase(q, who = '') {
    const f = find(q);
    const total = f.leads.length + f.sessions + f.calls + f.orders;
    if (!total) return { ...f, deleted: 0 };
    db.exec('BEGIN');
    try {
      const ids = f.leads.map((l) => l.id);
      if (ids.length) {
        const ph = ids.map(() => '?').join(',');
        db.prepare(`DELETE FROM lead_log WHERE lead_id IN (${ph})`).run(...ids);
        db.prepare(`UPDATE calls SET lead_id = NULL WHERE lead_id IN (${ph})`).run(...ids);
        if (f.hasOrders) db.prepare(`UPDATE revenue_orders SET lead_id = NULL WHERE lead_id IN (${ph})`).run(...ids);
        db.prepare(`DELETE FROM leads WHERE id IN (${ph})`).run(...ids);
      }
      if (f.visitors.length) {
        const ph = f.visitors.map(() => '?').join(',');
        db.prepare(`DELETE FROM pages WHERE sid IN (SELECT id FROM sessions WHERE visitor_id IN (${ph}))`).run(...f.visitors);
        if (hasTable('session_trail')) db.prepare(`DELETE FROM session_trail WHERE sid IN (SELECT id FROM sessions WHERE visitor_id IN (${ph}))`).run(...f.visitors);
        db.prepare(`DELETE FROM sessions WHERE visitor_id IN (${ph})`).run(...f.visitors);
        db.prepare(`DELETE FROM conversions WHERE visitor_id IN (${ph})`).run(...f.visitors);
        db.prepare(`DELETE FROM ab_exposures WHERE vid IN (${ph})`).run(...f.visitors);
        if (hasTable('zalo_rot')) db.prepare(`DELETE FROM zalo_rot WHERE visitor_id IN (${ph})`).run(...f.visitors);
        db.prepare(`DELETE FROM consent_log WHERE visitor_id IN (${ph})`).run(...f.visitors);
      }
      if (f.phone) { for (const c of db.prepare('SELECT id, caller, called FROM calls').all()) if (normPhone(c.caller) === f.phone || normPhone(c.called) === f.phone) db.prepare('DELETE FROM calls WHERE id = ?').run(c.id); if (f.hasOrders) db.prepare('DELETE FROM revenue_orders WHERE phone = ?').run(f.phone); }
      if (f.email && f.hasOrders) db.prepare('DELETE FROM revenue_orders WHERE lower(email) = ?').run(f.email);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    log('erase', who, `Xoá theo yêu cầu: ${f.query} (${f.leads.length} lead, ${f.sessions} lượt truy cập, ${f.calls} cuộc gọi, ${f.orders} đơn)`, total);
    return { ...f, deleted: total, email: undefined, phone: undefined, hasOrders: undefined };
  }

  // Nhật ký xem / tải danh sách khách (gộp: mỗi người tối đa 1 dòng "xem" mỗi giờ)
  function access(kind, u, n = 0) {
    const who = u?.name || u?.username || 'Chủ';
    if (kind === 'view' && db.prepare("SELECT 1 FROM privacy_log WHERE kind = 'view' AND who = ? AND at > ?").get(who, Date.now() - 3600_000)) return;
    log(kind, who, kind === 'export' ? `Tải file danh sách khách (${n} dòng)` : kind === 'view' ? 'Xem danh sách lead (có số điện thoại)' : kind === 'consent_export' ? 'Tải nhật ký đồng ý' : kind, n);
  }
  function status(now = Date.now()) {
    const c = cfg();
    const oldest = db.prepare('SELECT MIN(started_at) t FROM sessions').get().t;
    const size = { sessions: db.prepare('SELECT COUNT(*) n FROM sessions').get().n, pages: db.prepare('SELECT COUNT(*) n FROM pages').get().n, leads: db.prepare('SELECT COUNT(*) n FROM leads').get().n };
    return { config: c, oldest, size, nextCut: vnDate(now - c.days * DAY), consent: consentStats(now), log: db.prepare('SELECT at, kind, who, detail, n FROM privacy_log ORDER BY id DESC LIMIT 100').all() };
  }
  return { cfg, saveCfg, trackerConfig, prune, find, erase, access, status, aggregate, recordConsent, consentStats, consentCsv, consentVersion };
}
