// Chấm điểm click ảo. Điểm 0–100; càng cao càng đáng ngờ.
// Mỗi điểm cộng đều kèm lý do tiếng Việt để Sếp xem khi duyệt.
import net from 'node:net';
import { config, loadDatacenterCidrs } from './config.js';
import { parseFraudRules } from './fraudrules.js';
import { ghostClicks } from './clicklog.js';
import { isProxyIp } from './clientip.js';
export { FRAUD_SIGNALS, parseFraudRules, validateFraudRules } from './fraudrules.js';

const BOT_UA = /headless|phantomjs|selenium|puppeteer|playwright|webdriver|bot\b|crawler|spider|python-requests|curl\/|wget|httpclient|okhttp|go-http/i;
const DAY = 24 * 60 * 60 * 1000;

// ---------- IP / CIDR ----------
export function ipToBig(ip) {
  if (!ip) return null; // IP trống (đã xoá IP máy chủ trung gian)
  if (ip.includes('.') && !ip.includes(':')) {
    const p = ip.split('.').map(Number);
    if (p.length !== 4 || p.some((n) => !(n >= 0 && n <= 255))) return null;
    return { v: 4, n: p.reduce((a, b) => (a << 8n) + BigInt(b), 0n) };
  }
  if (ip.startsWith('::ffff:') && ip.includes('.')) return ipToBig(ip.slice(7));
  const [head, tail] = ip.split('::');
  const h = head ? head.split(':') : [];
  const t = tail !== undefined && tail !== '' ? tail.split(':') : [];
  const fill = tail !== undefined ? 8 - h.length - t.length : 0;
  const parts = [...h, ...Array(fill).fill('0'), ...t];
  if (parts.length !== 8) return null;
  return { v: 6, n: parts.reduce((a, b) => (a << 16n) + BigInt(parseInt(b || '0', 16)), 0n) };
}

// IP đơn (v4/v6) hoặc dải CIDR hợp lệ — kiểm tra trước khi lưu, chặn trên Google Ads hay đưa vào danh sách trắng.
// Dải quá rộng (IPv4 < /16, IPv6 < /48) bị từ chối để không lỡ tay chặn cả nhà mạng.
export function validIp(ip) { return net.isIP(normalizeIp(ip)) !== 0; }
export function validCidr(c, { minV4 = 16, minV6 = 48 } = {}) {
  const m = /^([^/\s]+)\/(\d{1,3})$/.exec(String(c || '').trim());
  if (!m) return false;
  const v = net.isIP(m[1]), bits = Number(m[2]);
  if (v === 4) return bits >= minV4 && bits <= 32;
  if (v === 6) return bits >= minV6 && bits <= 128;
  return false;
}
export const validIpOrCidr = (x, o) => validIp(x) || validCidr(x, o);

export function normalizeIp(ip) {
  if (!ip) return '';
  ip = String(ip).trim();
  return ip.startsWith('::ffff:') && ip.includes('.') ? ip.slice(7) : ip;
}

export function makeCidrMatcher(cidrs) {
  const ranges = [];
  for (const c of cidrs) {
    const [addr, bitsStr] = c.split('/');
    const a = ipToBig(addr);
    if (!a) continue;
    const total = a.v === 4 ? 32 : 128;
    const bits = bitsStr === undefined ? total : Number(bitsStr);
    if (!Number.isInteger(bits) || bits < 0 || bits > total) continue; // dải sai (vd /99) → bỏ, không khớp nhầm mọi IP
    const shift = BigInt(total - bits);
    ranges.push({ v: a.v, shift, net: a.n >> shift });
  }
  return (ip) => {
    const a = ipToBig(ip);
    if (!a) return false;
    return ranges.some((r) => r.v === a.v && (a.n >> r.shift) === r.net);
  };
}

let dcMatcher = null;
function isDatacenter(ip) {
  if (!dcMatcher) dcMatcher = makeCidrMatcher(loadDatacenterCidrs());
  return dcMatcher(ip);
}
export function _setDatacenterCidrs(cidrs) { dcMatcher = makeCidrMatcher(cidrs); }

// ---------- Nhận diện click quảng cáo (tốn tiền) cho MỌI kênh ----------
// Google (gclid / gbraid / wbraid), Facebook/Instagram (fbclid), TikTok (ttclid), Microsoft/Bing (msclkid), X (twclid),
// và mọi kênh khác có utm_medium trả tiền (Zalo Ads, Cốc Cốc Ads…). Một chỗ duy nhất để chấm điểm phiên, chấm điểm IP và
// quét định kỳ dùng chung — trước đây chấm điểm IP chỉ xét click Google nên click ảo Facebook/TikTok không bao giờ bị gom theo IP.
export const PAID_MEDIUMS = ['cpc', 'ppc', 'paid', 'ad', 'ads', 'paidsocial', 'paid_social', 'cpm', 'display'];
const CLICK_PARAMS = [['fbclid', 'facebook'], ['ttclid', 'tiktok'], ['msclkid', 'microsoft'], ['twclid', 'x']];
export function paidClick(s) {
  if (!s) return null;
  const g = s.gclid || s.gbraid || s.wbraid;
  if (g) return { network: 'google', id: g };
  const url = String(s.landing_url || '');
  for (const [p, network] of CLICK_PARAMS) {
    const m = new RegExp(`[?&]${p}=([^&#]+)`).exec(url);
    if (m) return { network, id: `${p}:${m[1].slice(0, 200)}` };
  }
  if (PAID_MEDIUMS.includes(String(s.utm_medium || '').toLowerCase())) return { network: String(s.utm_source || 'other').toLowerCase().slice(0, 40), id: `sid:${s.id}` };
  return null;
}
export const otherAdClick = (s) => { const p = paidClick(s); return !!p && p.network !== 'google'; };
export const OTHER_AD_SQL = (a = '') => `(${CLICK_PARAMS.map(([p]) => `${a}landing_url LIKE '%${p}=%'`).join(' OR ')} OR lower(${a}utm_medium) IN (${PAID_MEDIUMS.map((x) => `'${x}'`).join(',')}))`;
export const PAID_SQL = (a = '') => `(${a}gclid IS NOT NULL OR ${a}gbraid IS NOT NULL OR ${a}wbraid IS NOT NULL OR ${OTHER_AD_SQL(a)})`;
const clickId = (r) => paidClick(r)?.id ?? null;

// ---------- Dấu vân tay có thật sự là 1 thiết bị? ----------
// iPhone / iPad cùng đời + cùng bản iOS cho ra dấu vân tay GIỐNG HỆT nhau (Apple cố ý chống nhận diện), máy Android phổ biến
// cùng bản Chrome cũng vậy. Trước đây coi mỗi dấu vân tay là 1 thiết bị → 3 khách thật khác nhau cùng đời iPhone bấm quảng cáo
// từ 3 IP bị cộng "1 thiết bị đổi 3 IP"; 1 người bị chặn thì MỌI người cùng đời máy bị cộng "thiết bị bị chặn quay lại" và bị
// đánh dấu click ảo (loại khỏi quảng cáo, chặn mã chuyển đổi). Chỉ dùng dấu vân tay khi: không phải iOS, và trong 30 ngày
// gặp ở ít hơn FP_COMMON mã người xem (cookie) khác nhau. Còn lại nhận diện thiết bị bằng cookie.
export const FP_COMMON = 10;
const SHARED_FP_UA = /iPhone|iPad|iPod/i;
export function deviceFps(db, rows, now = Date.now()) {
  const fps = [...new Set(rows.filter((r) => r.fingerprint && !SHARED_FP_UA.test(r.user_agent || '')).map((r) => r.fingerprint))];
  if (!fps.length) return fps;
  const q = db.prepare('SELECT COUNT(DISTINCT visitor_id) n FROM sessions WHERE fingerprint = ? AND started_at >= ?');
  return fps.filter((fp) => q.get(fp, now - 30 * DAY).n < FP_COMMON);
}
export const fpReliable = (db, fp, ua = '', now = Date.now()) => !!fp && deviceFps(db, [{ fingerprint: fp, user_agent: ua }], now).length > 0;

// ---------- Đếm theo CLICK, không theo phiên ----------
// t.js (bản cũ) mở phiên mới mỗi lần trang có gclid được tải lại / quay lại bằng nút Back / mở thêm tab → 1 click Google tính tiền
// thành 2–3 phiên. Đếm phiên làm số "click nghi ảo", tỉ lệ và tiền ước tính bị thổi lên. Mã click Google là khoá của 1 click.
export const CLICK_KEY = (a = 's.') => `COALESCE(${a}gclid, ${a}gbraid, ${a}wbraid)`;
// Phiên thuộc GIAI ĐOẠN IP bị gắn cờ (first_seen → last_seen). Trước đây nối mọi phiên của IP bất kể thời gian → phiên khách thật
// cách đó vài tuần (cùng NAT nhà mạng) cũng bị tính là click ảo.
// IP dùng chung (shared > 0) không làm mọi phiên trên IP thành "ảo" — ở đó chỉ xét điểm từng phiên.
export const FLAG_JOIN = (s = 's', f = 'f') => `LEFT JOIN ip_flags ${f} ON ${f}.ip = ${s}.ip AND ${f}.status != 'rejected' AND COALESCE(${f}.shared, 0) = 0
  AND ${s}.started_at >= COALESCE(${f}.first_seen, 0) AND ${s}.started_at <= COALESCE(${f}.last_seen, ${s}.started_at)`;
export const BAD_SQL = (thr, s = 's', f = 'f') => `(${s}.fraud_score >= ${Number(thr) || 60} OR ${f}.ip IS NOT NULL)`;

export const rulesNow = () => config.fraudRules || parseFraudRules({});
const fill = (t, r) => t.replace(/\{(\w+)\}/g, (_, k) => r[k]);
const vnHour = (ms) => new Date(ms + 7 * 3600_000).getUTCHours();

// Windows đặt múi giờ "(UTC+07:00) Bangkok, Hanoi, Jakarta" → trình duyệt báo Asia/Bangkok cho máy tính ở Việt Nam.
// Dữ liệu thật 12/2026: phần lớn máy tính khách VN báo Asia/Bangkok → bị +15 điểm "múi giờ ngoài khu vực" oan.
const TZ_SAME = { 'Asia/Ho_Chi_Minh': ['Asia/Saigon', 'Asia/Bangkok'], 'Asia/Saigon': ['Asia/Ho_Chi_Minh', 'Asia/Bangkok'] };
export const tzOk = (tz, list) => list.includes(tz) || list.some((x) => (TZ_SAME[x] || []).includes(tz));

// ---------- Điểm theo từng session ----------
export function scoreSession(s, now = Date.now(), R = rulesNow()) {
  const reasons = [], hits = [];
  let score = 0;
  const add = (k, why) => { const r = R[k]; if (!r || !r.on || !r.pts) return; score += r.pts; reasons.push(`+${r.pts} ${why}`); hits.push(k); };
  const isAdClick = !!paidClick(s);
  const interactions = (s.mouse_moves || 0) + (s.key_presses || 0) + (s.touches || 0) + (s.clicks || 0) + (s.max_scroll || 0);
  const finished = s.ended || now - (s.last_seen_at || s.started_at) > 60_000;

  if (s.webdriver) add('webdriver', 'Trình duyệt tự động (navigator.webdriver)');
  if (BOT_UA.test(s.user_agent || '')) add('bot_ua', 'User-Agent của bot/công cụ tự động');
  if (!s.user_agent) add('no_ua', 'Không có User-Agent');
  if (s.timezone && config.expectedTimezones.length && !tzOk(s.timezone, config.expectedTimezones)) {
    add('timezone', `Múi giờ thiết bị ngoài khu vực mục tiêu (${s.timezone})`);
  }
  if (s.screen === '0x0' || (s.user_agent && !s.language)) add('odd_screen', 'Thông số màn hình/ngôn ngữ bất thường');
  if (s.ip && isDatacenter(s.ip) && !isProxyIp(s.ip)) add('datacenter', 'IP thuộc datacenter/VPN/proxy');

  if (isAdClick && finished && interactions === 0) {
    const fast = R.bounce_fast, slow = R.bounce_slow, d = s.duration_ms || 0;
    if (fast.on && fast.pts && d < fast.sec * 1000) add('bounce_fast', `Click quảng cáo rồi thoát < ${fast.sec} giây, không tương tác`);
    else if (d < slow.sec * 1000) add('bounce_slow', `Click quảng cáo, ở lại < ${slow.sec} giây, không tương tác`);
  }
  if (isAdClick && R.night.on && s.started_at) { const h = vnHour(s.started_at); if (h >= R.night.from && h < R.night.to) add('night', `Click quảng cáo lúc ${h}h (khung ${R.night.from}h–${R.night.to}h)`); }
  return { score: Math.min(100, score), reasons, hits };
}

// ---------- IP dùng chung (4G CGNAT / wifi công ty) ----------
// Thiết bị = trình duyệt + màn hình + ngôn ngữ (không dùng cookie: kẻ click mở ẩn danh mỗi lần có cookie mới nhưng vẫn 1 máy).
export const SHARED_MIN = 3;
export const devSig = (r) => `${r.user_agent || ''}|${r.screen || ''}|${r.language || ''}`;
export function sharedDevices(db, ip, now = Date.now()) {
  return db.prepare(`SELECT COUNT(*) n FROM (SELECT DISTINCT user_agent, screen, language FROM sessions WHERE ip = ? AND started_at >= ? AND started_at <= ?)`)
    .get(ip, now - 7 * DAY, now).n;
}

// ---------- Điểm theo IP (gom 24h) ----------
// R: bộ điểm (mặc định theo cài đặt); truyền bộ khác để mô phỏng trước khi lưu.
export function evaluateIp(db, ip, now = Date.now(), R = rulesNow()) {
  ip = normalizeIp(ip);
  // IP máy chủ trung gian (edge hosting / Cloudflare) không phải khách: không chấm, không chặn
  if (!ip || !validIp(ip) || config.whitelistIps.has(ip) || isProxyIp(ip)) return null;
  const since = now - DAY;
  const rows = db.prepare(
    `SELECT * FROM sessions WHERE ip = ? AND started_at >= ? AND started_at <= ? ORDER BY started_at`
  ).all(ip, since, now);
  const adRows = rows.filter((r) => paidClick(r));
  // Click ghi qua mẫu theo dõi mà không bao giờ tới trang (bot không chạy JavaScript / click rồi tắt) — xem clicklog.js
  const ghosts = R.no_land?.on ? ghostClicks(db, ip, since, now).map((c) => ({ ...c, started_at: c.at, screen: '', language: '', duration_ms: 0, ghost: 1 })) : [];
  if (adRows.length === 0 && ghosts.length < (R.no_land?.n || Infinity)) return null; // chỉ quan tâm IP có click quảng cáo (tốn tiền) — mọi kênh

  const reasons = [], hits = [];
  let score = 0;
  const add = (k, why) => { const r = R[k]; if (!r || !r.on || !r.pts) return; score += r.pts; reasons.push(`+${r.pts} ${why}`); hits.push(k); };
  const on = (k) => R[k]?.on && R[k].pts > 0;

  // Điểm session tệ nhất làm nền (chấm lại theo bộ điểm đang dùng — đổi điểm có hiệu lực ngay, không phải chờ lượt mới)
  let worst = { score: 0 };
  for (const r of adRows) { const x = scoreSession(r, now, R); if (x.score > worst.score) worst = x; }
  if (worst.score > 0) { score += worst.score; reasons.push(...worst.reasons); hits.push(...worst.hits); }

  // IP dùng chung (4G nhà mạng CGNAT, wifi công ty / quán cà phê): nhiều thiết bị khác nhau ra Internet bằng CÙNG 1 IP.
  // Trước đây cộng dồn click của mọi người trên IP → 10 khách thật cùng nhà mạng mỗi người 1 click = "10 click từ 1 IP" (+70)
  // → chặn IP, chặn luôn khách thật. Nay: IP có ≥ SHARED_MIN thiết bị khác nhau (trình duyệt + màn hình + ngôn ngữ) trong 7 ngày
  // thì xét click / click dồn dập / thời gian ở lại theo TỪNG thiết bị, lấy thiết bị tệ nhất.
  const shared = sharedDevices(db, ip, now);
  // Click không tới trang cũng là click tính tiền: đếm vào số click / click dồn dập (thời gian ở lại chỉ xét phiên thật)
  const clickRows = [...adRows, ...ghosts].sort((a, b) => a.started_at - b.started_at);
  const groups = shared >= SHARED_MIN ? [...Map.groupBy(clickRows, devSig).values()] : [clickRows];
  const sec = (x) => (x >= 120 && x % 60 === 0 ? x / 60 + ' phút' : x + ' giây');
  let best = [], bestPts = -1;
  for (const g of groups) {
    const out = [], from = shared >= SHARED_MIN ? 'cùng một thiết bị trên IP dùng chung' : 'cùng IP';
    // Số click quảng cáo (mỗi mã click khác nhau = 1 click tính tiền; kênh chỉ có utm → mỗi phiên = 1 click)
    const clicks = new Set(g.map(clickId)).size;
    const tier = ['clicks_high', 'clicks_mid', 'clicks_low'].find((k) => on(k) && clicks >= R[k].n);
    if (tier) out.push([tier, `${clicks} click quảng cáo trong 24h từ ${from}`]);
    // Click dồn dập: 2 click quảng cáo (gclid / gbraid / wbraid khác nhau) cách nhau quá gần
    if (on('rapid')) for (let i = 1; i < g.length; i++) {
      if (g[i].started_at - g[i - 1].started_at < R.rapid.sec * 1000 && clickId(g[i]) !== clickId(g[i - 1])) { out.push(['rapid', `Nhiều click quảng cáo liên tiếp trong vòng ${sec(R.rapid.sec)}`]); break; }
    }
    // Click nhiều nhưng không tương tác
    const real = g.filter((r) => !r.ghost), avgDur = real.reduce((a, r) => a + (r.duration_ms || 0), 0) / Math.max(1, real.length);
    if (real.length >= 2 && on('low_dwell') && avgDur < R.low_dwell.sec * 1000) out.push(['low_dwell', `Thời gian ở lại trung bình chỉ ${(avgDur / 1000).toFixed(1)} giây`]);
    const pts = out.reduce((a, [k]) => a + R[k].pts, 0);
    if (pts > bestPts) { best = out; bestPts = pts; }
  }
  for (const [k, why] of best) add(k, why);
  const clicks = new Set(clickRows.map(clickId)).size;
  if (ghosts.length >= (R.no_land?.n || Infinity)) add('no_land', `${ghosts.length} click quảng cáo trong 24h không bao giờ tới trang (bot không chạy JavaScript / click rồi tắt ngay)`);
  if (shared >= SHARED_MIN) reasons.push(`IP dùng chung (4G nhà mạng / wifi công ty): ${shared} thiết bị khác nhau trong 7 ngày — chỉ tính click theo từng thiết bị, không tự chặn (chặn IP sẽ chặn cả khách thật; nên chặn theo đối tượng)`);

  // Cùng 1 thiết bị nhảy qua nhiều IP để click → đổi IP/4G/VPN. Thiết bị = cookie (mã người xem) hoặc dấu vân tay ĐỦ RIÊNG
  // (xem deviceFps: iPhone cùng đời / máy Android phổ biến cho ra dấu vân tay giống hệt nhau giữa nhiều người khác nhau)
  const fps = deviceFps(db, adRows, now);
  const vids = [...new Set(adRows.map((r) => r.visitor_id).filter(Boolean))];
  if (on('ip_hop')) {
    // Không đếm IP máy chủ trung gian: 1 lần bấm đi qua 2 máy edge khác nhau = "2 IP" giả
    const byFp = db.prepare(`SELECT DISTINCT ip FROM sessions WHERE fingerprint = ? AND started_at >= ? AND started_at <= ? AND ${PAID_SQL()}`);
    const byVid = db.prepare(`SELECT DISTINCT ip FROM sessions WHERE visitor_id = ? AND started_at >= ? AND started_at <= ? AND ${PAID_SQL()}`);
    for (const [q, k] of [...fps.map((x) => [byFp, x]), ...vids.map((x) => [byVid, x])]) {
      const n = q.all(k, since, now).filter((r) => r.ip && !isProxyIp(r.ip)).length;
      if (n >= R.ip_hop.n) { add('ip_hop', `Cùng một thiết bị click quảng cáo từ ${n} IP khác nhau (đổi IP)`); break; }
    }
  }

  // Thiết bị đã từng bị chặn quay lại bằng IP mới
  if ((fps.length || vids.length) && on('returning')) {
    const ph = (a) => a.map(() => '?').join(',') || 'NULL';
    const bad = db.prepare(`SELECT COUNT(*) n FROM sessions s JOIN ip_flags f ON f.ip = s.ip
      WHERE (s.fingerprint IN (${ph(fps)}) OR s.visitor_id IN (${ph(vids)})) AND s.ip != ? AND f.status IN ('approved','pushed') AND COALESCE(f.shared, 0) = 0
        AND (f.rescore_at IS NULL OR COALESCE(f.rescore_score, 0) >= ?) AND s.started_at >= ?`).get(...fps, ...vids, ip, config.fraudThreshold, now - 30 * DAY).n; // IP chấm lại đã hết nghi (đang chờ gỡ) không tính
    if (bad > 0) add('returning', 'Thiết bị từng bị chặn quay lại bằng IP mới');
  }

  // Có chuyển đổi thật → giảm điểm (khách thật, hoặc NAT chung của nhà mạng)
  // Chỉ tính chuyển đổi từ phiên có ở lại thật (≥ 5 giây, không phải trình duyệt tự động): script gửi sự kiện "conv" giả
  // ngay sau khi click không còn được trừ điểm để né bị chặn
  const conv = db.prepare(`SELECT COUNT(*) n FROM conversions c LEFT JOIN sessions s ON s.id = c.session_id
    WHERE c.ip = ? AND c.created_at >= ? AND c.created_at <= ? AND c.suspicious = 0
      AND (c.session_id IS NULL OR (s.webdriver = 0 AND s.duration_ms >= 5000))`).get(ip, since, now).n;
  if (conv > 0 && on('conv_bonus')) { score -= R.conv_bonus.pts; reasons.push(`-${R.conv_bonus.pts} Có ${conv} chuyển đổi hợp lệ từ IP này`); hits.push('conv_bonus'); }

  return {
    ip,
    score: Math.max(0, Math.min(100, score)),
    reasons: [...new Set(reasons)],
    hits: [...new Set(hits)], conv, shared: shared >= SHARED_MIN ? shared : 0,
    adClicks: clicks,
    sessions: rows.length, ghosts: ghosts.length,
    firstSeen: Math.min(rows[0]?.started_at ?? Infinity, ghosts[0]?.at ?? Infinity),
    lastSeen: Math.max(rows.length ? rows[rows.length - 1].last_seen_at || rows[rows.length - 1].started_at : 0, ghosts.length ? ghosts[ghosts.length - 1].at : 0),
  };
}

// Ghi/ cập nhật đề xuất chặn nếu vượt ngưỡng. Không đụng vào IP Sếp đã quyết định.
// Trả về: 'new' (mới chờ duyệt), 'auto' (mới & tự duyệt vì điểm rất cao), 'updated', hoặc false.
export function upsertIpFlag(db, ev) {
  if (!ev || ev.score < config.fraudThreshold || !validIpOrCidr(ev.ip)) return false;
  const existing = db.prepare('SELECT status FROM ip_flags WHERE ip = ?').get(ev.ip);
  if (existing && existing.status !== 'pending') {
    db.prepare('UPDATE ip_flags SET score=?, reasons=?, ad_clicks=?, sessions=?, last_seen=?, shared=? WHERE ip=?')
      .run(ev.score, JSON.stringify(ev.reasons), ev.adClicks, ev.sessions, ev.lastSeen, ev.shared || 0, ev.ip);
    return false;
  }
  const auto = config.autoApproveScore > 0 && ev.score >= config.autoApproveScore && !ev.shared; // IP dùng chung: luôn để Sếp duyệt
  db.prepare(`INSERT INTO ip_flags (ip, score, reasons, ad_clicks, sessions, first_seen, last_seen, status, auto, decided_at, kind, shared)
              VALUES (?,?,?,?,?,?,?,?,?,?,'ip',?)
              ON CONFLICT(ip) DO UPDATE SET score=excluded.score, reasons=excluded.reasons, shared=excluded.shared,
                ad_clicks=excluded.ad_clicks, sessions=excluded.sessions, last_seen=excluded.last_seen,
                status=excluded.status, auto=excluded.auto, decided_at=excluded.decided_at`)
    .run(ev.ip, ev.score, JSON.stringify(ev.reasons), ev.adClicks, ev.sessions, ev.firstSeen, ev.lastSeen,
      auto ? 'approved' : 'pending', auto ? 1 : 0, auto ? Date.now() : null, ev.shared || 0);
  if (auto) return 'auto';
  return existing ? 'updated' : 'new';
}

// ---------- Chấm lại IP đang chờ duyệt ----------
// Điểm của IP "chờ duyệt" trước đây giữ nguyên mãi: đổi bộ điểm, sửa lỗi chấm điểm, thêm IP vào danh sách không chặn… đều
// không cập nhật. Chấm lại ĐÚNG khung 24 giờ đã làm IP bị nghi (tính đến lần cuối bị nghi + 61 giây) bằng bộ điểm hiện tại:
// vẫn ≥ ngưỡng → cập nhật điểm / lý do; không còn đủ → rút khỏi danh sách chờ (chưa ai duyệt nên không mất quyết định nào).
// Không dùng "bây giờ" làm mốc: click cũ trôi khỏi 24 giờ sẽ làm IP tự hết nghi dù Sếp chưa kịp xem.
export function rescorePending(db, now = Date.now()) {
  const rows = db.prepare("SELECT ip, last_seen FROM ip_flags WHERE status = 'pending' AND COALESCE(kind, 'ip') = 'ip'").all();
  const del = db.prepare("DELETE FROM ip_flags WHERE ip = ? AND status = 'pending'");
  const upd = db.prepare("UPDATE ip_flags SET score = ?, reasons = ?, ad_clicks = ?, shared = ? WHERE ip = ? AND status = 'pending'");
  const out = { checked: rows.length, updated: 0, dropped: [] };
  for (const f of rows) {
    const at = Math.min(now, (f.last_seen || now) + 61_000);
    const ev = validIp(f.ip) ? evaluateIp(db, f.ip, at) : null;
    if (!ev || ev.score < config.fraudThreshold) { if (validIp(f.ip)) { del.run(f.ip); out.dropped.push(f.ip); } continue; }
    upd.run(ev.score, JSON.stringify(ev.reasons), ev.adClicks, ev.shared || 0, f.ip); out.updated++;
  }
  return out;
}

// ---------- Gom IP cùng dải (4G/nhà mạng xoay IP trong cùng dải) ----------
// IPv4 → /24, IPv6 → /64. Đề xuất chặn cả dải khi >= rangeMin (mặc định 3) IP nghi ảo cùng dải trong 7 ngày
// và dải đó không có chuyển đổi hợp lệ, không chứa IP trong danh sách không chặn.
export function rangeOf(ip) {
  const a = ipToBig(ip);
  if (!a) return null;
  if (a.v === 4) return ip.split('.').slice(0, 3).join('.') + '.0/24';
  const n = (a.n >> 64n) << 64n;
  const parts = []; for (let i = 7; i >= 0; i--) parts.push(((n >> BigInt(i * 16)) & 0xffffn).toString(16));
  return parts.slice(0, 4).join(':') + '::/64';
}

export const RANGE_SHARED_MIN = 5;
export function evaluateRanges(db, now = Date.now()) {
  if (!config.blockRanges) return [];
  // IP dùng chung không tính vào dải: dải 4G nhà mạng có hàng trăm khách thật
  const flagged = db.prepare(`SELECT ip, score, ad_clicks, first_seen, last_seen FROM ip_flags
    WHERE kind = 'ip' AND status != 'rejected' AND COALESCE(shared, 0) = 0 AND last_seen >= ?`).all(now - 7 * DAY);
  const groups = new Map();
  for (const f of flagged) {
    const r = rangeOf(f.ip); if (!r) continue;
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(f);
  }
  const created = [];
  let convIps = null, rangeDevs = null;
  for (const [range, list] of groups) {
    if (list.length < (config.rangeMin || 3)) continue;
    if (!validCidr(range)) continue;
    const inRange = makeCidrMatcher([range]);
    if ([...config.whitelistIps].some((w) => inRange(w))) continue;
    convIps ??= db.prepare('SELECT DISTINCT ip FROM conversions WHERE suspicious = 0 AND created_at >= ? AND ip IS NOT NULL').all(now - 7 * DAY).map((r) => r.ip);
    if (convIps.some((ip) => inRange(ip))) continue; // có khách thật trong dải → không chặn cả dải
    // Dải nhà mạng / CGNAT: nhiều thiết bị khác nhau trong dải trong 7 ngày → nhiều khách thật dùng chung dải, không chặn cả dải.
    // Kẻ click đổi IP trong 1 dải thường chỉ 1–2 máy.
    rangeDevs ??= (() => { const m = new Map(); for (const r of db.prepare('SELECT DISTINCT ip, user_agent, screen, language FROM sessions WHERE started_at >= ? AND ip IS NOT NULL').all(now - 7 * DAY)) {
      const k = rangeOf(r.ip); if (!k) continue; (m.get(k) || m.set(k, new Set()).get(k)).add(devSig(r)); } return m; })();
    if ((rangeDevs.get(range)?.size || 0) >= RANGE_SHARED_MIN) continue;
    const existing = db.prepare('SELECT status FROM ip_flags WHERE ip = ?').get(range);
    if (existing && existing.status !== 'pending') continue;
    const reasons = [`${list.length} IP nghi click ảo cùng dải ${range} trong 7 ngày (nhà mạng/4G xoay IP)`, ...list.slice(0, 8).map((f) => `• ${f.ip} (${f.score} điểm, ${f.ad_clicks} click)`)];
    db.prepare(`INSERT INTO ip_flags (ip, score, reasons, ad_clicks, sessions, first_seen, last_seen, status, kind)
                VALUES (?,?,?,?,?,?,?, 'pending', 'range')
                ON CONFLICT(ip) DO UPDATE SET score=excluded.score, reasons=excluded.reasons, ad_clicks=excluded.ad_clicks,
                  sessions=excluded.sessions, last_seen=excluded.last_seen`)
      .run(range, Math.max(...list.map((f) => f.score)), JSON.stringify(reasons), list.reduce((a, f) => a + (f.ad_clicks || 0), 0),
        list.length, Math.min(...list.map((f) => f.first_seen)), Math.max(...list.map((f) => f.last_seen)));
    if (!existing) created.push(range);
  }
  return created;
}

export function deviceOf(ua = '') {
  if (/iPad|Tablet|PlayBook|Silk|(Android(?!.*Mobile))/i.test(ua)) return 'tablet';
  if (/Mobi|iPhone|iPod|Android|Windows Phone/i.test(ua)) return 'mobile';
  return 'desktop';
}
