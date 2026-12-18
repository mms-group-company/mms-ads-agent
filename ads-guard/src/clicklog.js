// Ghi click quảng cáo NGAY TRÊN MÁY CHỦ qua mẫu theo dõi (tracking template) của Google Ads:  https://<máy chủ>/r?u={lpurl}
// t.js chỉ thấy khách chạy được JavaScript và chờ trang tải xong. Bot không chạy JavaScript, hoặc click rồi tắt ngay, thì không
// để lại dấu vết nào — đó lại là loại click ảo rẻ nhất. Mẫu theo dõi ghi mọi click (Google gửi kèm gclid / gbraid / wbraid),
// rồi chuyển sang trang thật. Click có trong ad_clicks mà không bao giờ có phiên t.js = "click không tới trang".
// Google Search dùng theo dõi song song (parallel tracking): trình duyệt của khách gọi mẫu theo dõi ngầm, khách vào thẳng trang
// → không làm chậm trang. Các loại quảng cáo khác: chuyển hướng 302 (~vài chục mili giây).
const DAY = 86400_000;
export const LAND_GRACE = 120_000; // chờ 2 phút cho trang tải xong và t.js gửi lượt xem trang trước khi coi là "không tới trang"
const CLICK_PARAMS = ['gclid', 'gbraid', 'wbraid'];

export function ensureClickLog(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS ad_clicks (
      click TEXT PRIMARY KEY, at INTEGER, ip TEXT, user_agent TEXT, gclid TEXT, gbraid TEXT, wbraid TEXT, host TEXT, url TEXT);
    CREATE INDEX IF NOT EXISTS idx_ad_clicks_ip ON ad_clicks(ip, at);
    CREATE INDEX IF NOT EXISTS idx_ad_clicks_at ON ad_clicks(at);`);
}

const bare = (h) => String(h || '').toLowerCase().replace(/^www\./, '');
// Tên miền được phép chuyển tới (chống dùng máy chủ làm "chuyển hướng mở" cho lừa đảo): cài đặt clickHosts + trang đích của phiên có gclid đã được Google xác nhận (gclid_map từ click_view) trong 90 ngày.
// KHÔNG lấy trang đích bất kỳ do t.js gửi: ai cũng gửi được sự kiện với url=https://lua-dao.example → biến /r thành chuyển hướng mở.
const hostCache = new WeakMap();
export function allowedHosts(db, settings, now = Date.now()) {
  const c = hostCache.get(db);
  if (c && now - c.at < 10 * 60_000) return c.set;
  const set = new Set(String(settings?.get?.('clickHosts') || '').split(/[\s,]+/).filter(Boolean).map(bare));
  try {
    for (const r of db.prepare(`SELECT s.landing_url FROM sessions s JOIN gclid_map g ON g.gclid = s.gclid
        WHERE s.started_at >= ? AND s.landing_url IS NOT NULL ORDER BY s.started_at DESC LIMIT 20000`).all(now - 90 * DAY)) {
      try { set.add(bare(new URL(r.landing_url).hostname)); } catch { /* bỏ */ }
    }
  } catch { /* chưa có bảng gclid_map */ }
  hostCache.set(db, { at: now, set });
  return set;
}
export const _resetHostCache = (db) => hostCache.delete(db);

// Từ yêu cầu /r → { dest, ids, host } hoặc { error }
export function redirectTarget(params, hosts) {
  const raw = params.get('u') || params.get('lpurl') || '';
  let dest;
  try { dest = new URL(raw); } catch { return { error: 'Thiếu hoặc sai địa chỉ trang đích (u={lpurl})' }; }
  if (!/^https?:$/.test(dest.protocol)) return { error: 'Địa chỉ trang đích phải là http(s)' };
  const host = bare(dest.hostname);
  if (!hosts.has(host)) return { error: `Tên miền ${host} chưa được phép — thêm vào "Tên miền website" ở trang Bảo vệ` };
  // Google gắn gclid… vào mẫu theo dõi hoặc vào {lpurl}: tham số nào có ở /r mà trang đích chưa có thì chuyển tiếp
  for (const [k, v] of params) if (k !== 'u' && k !== 'lpurl' && !dest.searchParams.has(k)) dest.searchParams.set(k, v);
  const ids = Object.fromEntries(CLICK_PARAMS.map((k) => [k, (dest.searchParams.get(k) || '').slice(0, 200) || null]));
  return { dest: dest.toString(), ids, host };
}

export function recordClick(db, { ids, host, url, ip, userAgent }, now = Date.now()) {
  const click = ids.gclid || ids.gbraid || ids.wbraid;
  if (!click) return false;
  return db.prepare('INSERT OR IGNORE INTO ad_clicks (click, at, ip, user_agent, gclid, gbraid, wbraid, host, url) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(click, now, ip || null, String(userAgent || '').slice(0, 400) || null, ids.gclid, ids.gbraid, ids.wbraid, host, String(url || '').slice(0, 1000)).changes > 0;
}

const LANDED = `((c.gclid IS NOT NULL AND EXISTS (SELECT 1 FROM sessions s WHERE s.gclid = c.gclid))
  OR (c.gbraid IS NOT NULL AND EXISTS (SELECT 1 FROM sessions s WHERE s.gbraid = c.gbraid))
  OR (c.wbraid IS NOT NULL AND EXISTS (SELECT 1 FROM sessions s WHERE s.wbraid = c.wbraid)))`;
const hasTable = (db) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ad_clicks'").get();

// Click của 1 IP trong [since, now] không bao giờ tới trang (đã quá thời gian chờ)
export function ghostClicks(db, ip, since, now = Date.now()) {
  if (!hasTable(db)) return [];
  return db.prepare(`SELECT c.* FROM ad_clicks c WHERE c.ip = ? AND c.at >= ? AND c.at <= ? AND NOT ${LANDED} ORDER BY c.at`).all(ip, since, now - LAND_GRACE);
}
// IP có click không tới trang trong 24 giờ (để quét định kỳ — IP không có phiên t.js nào thì collector không bao giờ chấm)
export function ghostIps(db, now = Date.now()) {
  if (!hasTable(db)) return [];
  return db.prepare(`SELECT c.ip, COUNT(*) n FROM ad_clicks c WHERE c.at >= ? AND c.at <= ? AND c.ip IS NOT NULL AND NOT ${LANDED} GROUP BY c.ip`).all(now - DAY, now - LAND_GRACE);
}

// Thống kê: bao nhiêu click ghi qua mẫu theo dõi, bao nhiêu tới trang
export function landingStats(db, days = 7, now = Date.now()) {
  if (!hasTable(db)) return { days, clicks: 0, landed: 0, ghost: 0, rate: null, topIps: [], lastAt: null };
  const since = now - days * DAY, until = now - LAND_GRACE;
  const r = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(${LANDED}), 0) landed FROM ad_clicks c WHERE c.at >= ? AND c.at <= ?`).get(since, until);
  const topIps = db.prepare(`SELECT c.ip, COUNT(*) n FROM ad_clicks c WHERE c.at >= ? AND c.at <= ? AND NOT ${LANDED} GROUP BY c.ip HAVING n >= 2 ORDER BY n DESC LIMIT 10`).all(since, until);
  const lastAt = db.prepare('SELECT MAX(at) t FROM ad_clicks').get().t || null;
  return { days, clicks: r.n, landed: r.landed, ghost: r.n - r.landed, rate: r.n ? r.landed / r.n : null, topIps, lastAt };
}

// ---------- Tự gán mẫu theo dõi qua Google Ads API ----------
// Kiểm tra trước khi gán (gán sai = click báo lỗi 400 trên các quảng cáo không dùng theo dõi song song):
//  • địa chỉ máy chủ phải là https công khai (không phải localhost / IP nội bộ — Google không gọi tới được);
//  • mọi tên miền trang đích của quảng cáo (đồng bộ từ Google Ads) phải nằm trong danh sách được phép chuyển tới;
//  • tài khoản đang có mẫu theo dõi KHÁC (công cụ đo khác) → không ghi đè, trừ khi Sếp bấm "Thay thế".
export const isOurTemplate = (t) => /\/r\?u=\{lpurl\}$/.test(String(t || ''));

// ---------- Chính sách "Trình theo dõi lượt nhấp" của Google ----------
// Mẫu theo dõi chuyển hướng qua tên miền KHÁC trang đích (vd ads.mmsgroup.vn → sanwu.vn) bị Google coi là trình theo dõi
// bên thứ ba, phải được Google chứng nhận — nếu không: "Trình theo dõi lượt nhấp – Chưa được chứng nhận", quảng cáo KHÔNG chạy.
// Cách hợp lệ: chạy /r trên tên miền phụ của chính website khách (vd t.sanwu.vn → CNAME về máy chủ Ads Guard).
const SLD = /^(com|net|org|edu|gov|ac|co|info|biz|name|pro|int|health|id)$/;
export function siteOf(host) {
  const parts = bare(host).split('.').filter(Boolean);
  if (parts.length <= 2) return parts.join('.');
  const n = parts.length, two = parts.slice(-2);
  // com.vn, co.uk, com.au… → lấy 3 nhãn cuối
  return (two[1].length === 2 && SLD.test(two[0]) ? parts.slice(-3) : two).join('.');
}
export const validHost = (h) => /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(h);
// Mẫu theo dõi của 1 khách: có "tên miền theo dõi" riêng (tên miền phụ của website khách) thì dùng nó
export function trackingTemplate(base, prefix = '', trackHost = '') {
  return `${trackHost ? `https://${trackHost}` : base}${prefix}/r?u={lpurl}`;
}
// Tên miền trang đích nào khác "site" với tên miền của mẫu theo dõi → Google sẽ từ chối quảng cáo
export function foreignHosts(template, finalHosts = []) {
  let h; try { h = new URL(String(template).replace('{lpurl}', 'x')).hostname; } catch { return []; }
  const site = siteOf(h);
  return [...new Set(finalHosts.map(bare))].filter((x) => x && siteOf(x) !== site);
}
export function policyError(foreign, template, allHosts = foreign) {
  let h = ''; try { h = new URL(String(template).replace('{lpurl}', 'x')).hostname; } catch { /* bỏ */ }
  const sites = [...new Set([...foreign, ...allHosts].map(siteOf))];
  const sug = sites.length === 1 ? ` (vd t.${sites[0]})` : '';
  return `Google sẽ từ chối quảng cáo ("Trình theo dõi lượt nhấp – Chưa được chứng nhận"): mẫu theo dõi chạy trên ${h} nhưng trang đích là ${foreign.slice(0, 5).join(', ')}. `
    + (sites.length > 1
      ? 'Các trang đích thuộc nhiều website khác nhau nên không thể dùng chung 1 mẫu cấp tài khoản — tách tài khoản hoặc dán tay mẫu ở cấp chiến dịch với tên miền theo dõi của từng website.'
      : `Tạo tên miền phụ của website${sug}, trỏ CNAME về máy chủ Ads Guard (có https), nhập vào ô "Tên miền theo dõi" rồi gán lại.`);
}

export function templatePlan({ ours, current = '', finalHosts = [], hosts = new Set(), force = false }) {
  let u; try { u = new URL(ours.replace('{lpurl}', 'x')); } catch { return { ok: false, error: 'Địa chỉ máy chủ không hợp lệ' }; }
  if (u.protocol !== 'https:' || /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1)/.test(u.hostname))
    return { ok: false, error: `Mẫu theo dõi cần địa chỉ https công khai (đang là ${u.origin}) — mở trang quản trị bằng tên miền thật của máy chủ rồi thử lại` };
  const missing = [...new Set(finalHosts.map(bare))].filter((h) => h && !hosts.has(h));
  if (missing.length) return { ok: false, error: `Trang đích của quảng cáo có tên miền chưa được phép: ${missing.slice(0, 5).join(', ')} — thêm vào ô "Tên miền website" trước, nếu không click sẽ báo lỗi`, missing };
  const landing = finalHosts.length ? finalHosts : [...hosts], foreign = foreignHosts(ours, landing);
  if (foreign.length) return { ok: false, policy: true, foreign, error: policyError(foreign, ours, landing) };
  if (current === ours) return { ok: true, unchanged: true };
  if (current && !isOurTemplate(current) && !force) return { ok: false, conflict: true, current, error: 'Tài khoản đang dùng mẫu theo dõi khác (công cụ đo khác). Thay thế sẽ làm công cụ đó ngừng nhận click.' };
  return { ok: true, set: ours, previous: current };
}
export function finalUrlHosts(db) {
  try {
    return [...new Set(db.prepare('SELECT DISTINCT final_url FROM ads_ad_groups WHERE final_url IS NOT NULL').all()
      .map((r) => { try { return bare(new URL(r.final_url).hostname); } catch { return ''; } }).filter(Boolean))];
  } catch { return []; }
}
