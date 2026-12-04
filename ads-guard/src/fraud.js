// Chấm điểm click ảo. Điểm 0–100; càng cao càng đáng ngờ.
// Mỗi điểm cộng đều kèm lý do tiếng Việt để Sếp xem khi duyệt.
import { config, loadDatacenterCidrs } from './config.js';

const BOT_UA = /headless|phantomjs|selenium|puppeteer|playwright|webdriver|bot\b|crawler|spider|python-requests|curl\/|wget|httpclient|okhttp|go-http/i;
const DAY = 24 * 60 * 60 * 1000;

// ---------- IP / CIDR ----------
function ipToBig(ip) {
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

// ---------- Điểm theo từng session ----------
export function scoreSession(s, now = Date.now()) {
  const reasons = [];
  let score = 0;
  const add = (pts, why) => { score += pts; reasons.push(`+${pts} ${why}`); };
  const isAdClick = !!(s.gclid || s.gbraid || s.wbraid);
  const interactions = (s.mouse_moves || 0) + (s.key_presses || 0) + (s.touches || 0) + (s.clicks || 0) + (s.max_scroll || 0);
  const finished = s.ended || now - (s.last_seen_at || s.started_at) > 60_000;

  if (s.webdriver) add(60, 'Trình duyệt tự động (navigator.webdriver)');
  if (BOT_UA.test(s.user_agent || '')) add(60, 'User-Agent của bot/công cụ tự động');
  if (!s.user_agent) add(30, 'Không có User-Agent');
  if (s.timezone && config.expectedTimezones.length && !config.expectedTimezones.includes(s.timezone)) {
    add(15, `Múi giờ thiết bị ngoài khu vực mục tiêu (${s.timezone})`);
  }
  if (s.screen === '0x0' || (s.user_agent && !s.language)) add(10, 'Thông số màn hình/ngôn ngữ bất thường');
  if (s.ip && isDatacenter(s.ip)) add(40, 'IP thuộc datacenter/VPN/proxy');

  if (isAdClick && finished) {
    if ((s.duration_ms || 0) < 3000 && interactions === 0) add(30, 'Click quảng cáo rồi thoát < 3 giây, không tương tác');
    else if ((s.duration_ms || 0) < 8000 && interactions === 0) add(15, 'Click quảng cáo, ở lại < 8 giây, không tương tác');
  }
  return { score: Math.min(100, score), reasons };
}

// ---------- Điểm theo IP (gom 24h) ----------
export function evaluateIp(db, ip, now = Date.now()) {
  ip = normalizeIp(ip);
  if (!ip || config.whitelistIps.has(ip)) return null;
  const since = now - DAY;
  const rows = db.prepare(
    `SELECT * FROM sessions WHERE ip = ? AND started_at >= ? ORDER BY started_at`
  ).all(ip, since);
  const adRows = rows.filter((r) => r.gclid || r.gbraid || r.wbraid);
  if (adRows.length === 0) return null; // chỉ quan tâm IP có click quảng cáo (tốn tiền)

  const reasons = [];
  let score = 0;
  const add = (pts, why) => { score += pts; reasons.push(`+${pts} ${why}`); };

  // Điểm session tệ nhất làm nền
  const worst = adRows.reduce((m, r) => (r.fraud_score > m.fraud_score ? r : m), adRows[0]);
  if (worst.fraud_score > 0) {
    score += worst.fraud_score;
    reasons.push(...JSON.parse(worst.fraud_reasons || '[]'));
  }

  // Số click quảng cáo (mỗi gclid khác nhau = 1 click tính tiền)
  const clicks = new Set(adRows.map((r) => r.gclid || r.gbraid || r.wbraid)).size;
  if (clicks >= 10) add(70, `${clicks} click quảng cáo trong 24h từ cùng IP`);
  else if (clicks >= 5) add(45, `${clicks} click quảng cáo trong 24h từ cùng IP`);
  else if (clicks >= 3) add(25, `${clicks} click quảng cáo trong 24h từ cùng IP`);

  // Click dồn dập: 2 click quảng cáo cách nhau < 2 phút
  for (let i = 1; i < adRows.length; i++) {
    if (adRows[i].started_at - adRows[i - 1].started_at < 120_000 && adRows[i].gclid !== adRows[i - 1].gclid) {
      add(15, 'Nhiều click quảng cáo liên tiếp trong vòng 2 phút');
      break;
    }
  }

  // Cùng 1 thiết bị (fingerprint) nhảy qua nhiều IP để click → đổi IP/4G/VPN
  const fps = [...new Set(adRows.map((r) => r.fingerprint).filter(Boolean))];
  for (const fp of fps) {
    const n = db.prepare(
      `SELECT COUNT(DISTINCT ip) n FROM sessions WHERE fingerprint = ? AND started_at >= ? AND (gclid IS NOT NULL OR gbraid IS NOT NULL OR wbraid IS NOT NULL)`
    ).get(fp, since).n;
    if (n >= 3) { add(30, `Cùng một thiết bị click quảng cáo từ ${n} IP khác nhau (đổi IP)`); break; }
  }

  // Click nhiều nhưng không tương tác
  const avgDur = adRows.reduce((a, r) => a + (r.duration_ms || 0), 0) / adRows.length;
  if (adRows.length >= 2 && avgDur < 5000) add(15, `Thời gian ở lại trung bình chỉ ${(avgDur / 1000).toFixed(1)} giây`);

  // Có chuyển đổi thật → giảm điểm (khách thật, hoặc NAT chung của nhà mạng)
  const conv = db.prepare(`SELECT COUNT(*) n FROM conversions WHERE ip = ? AND created_at >= ? AND suspicious = 0`).get(ip, since).n;
  if (conv > 0) { score -= 40; reasons.push(`-40 Có ${conv} chuyển đổi hợp lệ từ IP này`); }

  return {
    ip,
    score: Math.max(0, Math.min(100, score)),
    reasons: [...new Set(reasons)],
    adClicks: clicks,
    sessions: rows.length,
    firstSeen: rows[0].started_at,
    lastSeen: rows[rows.length - 1].last_seen_at || rows[rows.length - 1].started_at,
  };
}

// Ghi/ cập nhật đề xuất chặn nếu vượt ngưỡng. Không đụng vào IP Sếp đã quyết định.
export function upsertIpFlag(db, ev) {
  if (!ev || ev.score < config.fraudThreshold) return false;
  const existing = db.prepare('SELECT status FROM ip_flags WHERE ip = ?').get(ev.ip);
  if (existing && existing.status !== 'pending') {
    db.prepare('UPDATE ip_flags SET score=?, reasons=?, ad_clicks=?, sessions=?, last_seen=? WHERE ip=?')
      .run(ev.score, JSON.stringify(ev.reasons), ev.adClicks, ev.sessions, ev.lastSeen, ev.ip);
    return false;
  }
  db.prepare(`INSERT INTO ip_flags (ip, score, reasons, ad_clicks, sessions, first_seen, last_seen, status)
              VALUES (?,?,?,?,?,?,?, 'pending')
              ON CONFLICT(ip) DO UPDATE SET score=excluded.score, reasons=excluded.reasons,
                ad_clicks=excluded.ad_clicks, sessions=excluded.sessions, last_seen=excluded.last_seen`)
    .run(ev.ip, ev.score, JSON.stringify(ev.reasons), ev.adClicks, ev.sessions, ev.firstSeen, ev.lastSeen);
  return true;
}
