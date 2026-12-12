// F1.4 Nhóm nghi cùng một người: gom các lượt click quảng cáo cùng thiết bị (dấu vân tay) hoặc cùng mã người xem (cookie)
// dù đổi IP / đổi ngày. Chấm điểm nhóm: nhiều IP, nhiều ngày, giờ giấc đều đặn, chỉ bấm chiến dịch đắt, nhiều phiên bị chấm
// click ảo, có IP đã bị chặn — trừ điểm nếu có chuyển đổi thật. Kèm tiền ước tính và cách chặn.
import { createHash } from 'node:crypto';
import { config } from './config.js';
import { paidClick, PAID_SQL, rangeOf, validIp, deviceFps } from './fraud.js';

const DAY = 86400_000;
const vnDate = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const vnHour = (ms) => new Date(ms + 7 * 3600_000).getUTCHours();
export const MIN_SCORE = 40;

export function suspectGroups(db, { days = 30, now = Date.now(), minScore = MIN_SCORE } = {}) {
  const since = now - days * DAY;
  let rows = db.prepare(`SELECT id, ip, fingerprint, visitor_id, user_agent, gclid, gbraid, wbraid, landing_url, utm_source, utm_medium, started_at, fraud_score, device
    FROM sessions WHERE started_at >= ? AND started_at <= ? AND ${PAID_SQL()} AND (fingerprint IS NOT NULL OR visitor_id IS NOT NULL) ORDER BY started_at LIMIT 50000`).all(since, now);

  // Gom bằng hợp nhất (union-find) theo khoá thiết bị / người xem
  const parent = new Map();
  const find = (k) => { while (parent.get(k) !== k) { parent.set(k, parent.get(parent.get(k))); k = parent.get(k); } return k; };
  const join = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb); };
  // Dấu vân tay chỉ dùng khi đủ riêng (iPhone cùng đời / máy phổ biến trùng dấu vân tay → gộp oan hàng trăm khách thật thành 1 "người")
  const okFp = new Set(deviceFps(db, rows, now));
  const keysOf = (r) => [r.fingerprint && okFp.has(r.fingerprint) && `f:${r.fingerprint}`, r.visitor_id && `v:${r.visitor_id}`].filter(Boolean);
  rows = rows.filter((r) => keysOf(r).length);
  for (const r of rows) { const ks = keysOf(r); for (const k of ks) if (!parent.has(k)) parent.set(k, k); for (let i = 1; i < ks.length; i++) join(ks[0], ks[i]); }
  const comps = new Map();
  for (const r of rows) { const root = find(keysOf(r)[0]); (comps.get(root) || comps.set(root, []).get(root)).push(r); }

  // Giá click: theo chiến dịch (90 ngày), không biết chiến dịch thì lấy trung bình tài khoản
  const from = vnDate(now - 90 * DAY), to = vnDate(now);
  const acct = db.prepare('SELECT COALESCE(SUM(cost),0) c, COALESCE(SUM(clicks),0) k FROM ads_daily WHERE date BETWEEN ? AND ?').get(from, to);
  const avgCpc = acct.k ? acct.c / acct.k : 0;
  const campCpc = new Map(db.prepare('SELECT campaign_id, SUM(cost) c, SUM(clicks) k FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY campaign_id HAVING k > 0').all(from, to).map((x) => [String(x.campaign_id), x.c / x.k]));
  const gmap = db.prepare('SELECT campaign_id, campaign_name, keyword FROM gclid_map WHERE gclid = ?');
  const blocked = db.prepare("SELECT status FROM ip_flags WHERE ip = ? AND status IN ('approved','pushed')");
  const thr = Number(config.fraudThreshold);

  const out = [];
  for (const list of comps.values()) {
    if (list.length < 3) continue;
    const ips = [...new Set(list.map((r) => r.ip).filter(Boolean))];
    const dayset = [...new Set(list.map((r) => vnDate(r.started_at)))];
    if (ips.length < 2 && dayset.length < 3) continue; // 1 IP trong 1–2 ngày: chấm điểm theo IP đã đủ
    const clickIds = new Set(list.map((r) => paidClick(r)?.id).filter(Boolean));
    const clicks = clickIds.size;
    if (clicks < 3) continue;
    const ph = list.map(() => '?').join(',');
    const conv = db.prepare(`SELECT COUNT(*) n FROM conversions WHERE session_id IN (${ph}) AND suspicious = 0`).get(...list.map((r) => r.id)).n;
    const fraud = list.filter((r) => r.fraud_score >= thr).length;
    const blockedIps = ips.filter((ip) => blocked.get(ip));

    // Tiền + chiến dịch / từ khóa đã bấm
    let money = 0, known = 0, knownCost = 0;
    const camps = new Map(), kws = new Map();
    const counted = new Set(); // tiền tính theo CLICK: phiên tải lại trang cùng mã click không tính thêm lần nữa
    for (const r of list) {
      const id = paidClick(r)?.id; if (id) { if (counted.has(id)) continue; counted.add(id); }
      const m = r.gclid ? gmap.get(r.gclid) : null;
      const cpc = (m && campCpc.get(String(m.campaign_id))) || avgCpc;
      money += cpc;
      if (m && campCpc.get(String(m.campaign_id))) { known++; knownCost += cpc; }
      if (m?.campaign_name) camps.set(m.campaign_name, (camps.get(m.campaign_name) || 0) + 1);
      if (m?.keyword) kws.set(m.keyword, (kws.get(m.keyword) || 0) + 1);
    }
    // Giờ bấm đầu tiên mỗi ngày gần như cố định → hành vi có lịch (người / máy cố ý)
    const firstByDay = new Map(); for (const r of list) { const d = vnDate(r.started_at); if (!firstByDay.has(d)) firstByDay.set(d, vnHour(r.started_at)); }
    const hrs = [...firstByDay.values()], hMin = Math.min(...hrs), hMax = Math.max(...hrs);
    const regular = hrs.length >= 3 && hMax - hMin <= 2;
    const pricey = known >= 3 && avgCpc > 0 && knownCost / known >= avgCpc * 1.5;

    let score = 0; const signs = [];
    const add = (pts, why) => { score += pts; signs.push({ pts, why }); };
    if (ips.length >= 3) add(30, `Cùng thiết bị / người bấm quảng cáo từ ${ips.length} IP khác nhau`);
    else if (ips.length === 2) add(15, 'Cùng thiết bị / người bấm quảng cáo từ 2 IP');
    if (dayset.length >= 3) add(20, `Quay lại bấm quảng cáo ${dayset.length} ngày khác nhau`);
    if (regular) add(20, `Giờ giấc đều đặn: ngày nào cũng bấm lúc khoảng ${hMin}h${hMax > hMin ? `–${hMax + 1}h` : ''}`);
    if (pricey) add(15, `Chỉ bấm chiến dịch đắt (giá click ~${Math.round(knownCost / known).toLocaleString('vi-VN')} ₫, gấp ${(knownCost / known / avgCpc).toFixed(1).replace('.', ',')} lần trung bình)`);
    if (fraud * 2 >= list.length) add(20, `${fraud}/${list.length} lượt bị chấm là click ảo`);
    if (blockedIps.length) add(15, `${blockedIps.length} IP của nhóm đã bị chặn`);
    if (conv > 0) add(-40, `Có ${conv} chuyển đổi hợp lệ — có thể là khách thật quay lại`);
    score = Math.max(0, Math.min(100, score));
    if (score < minScore) continue;

    const keys = [...new Set(list.flatMap(keysOf))].sort();
    const left = ips.filter((ip) => !blockedIps.includes(ip) && validIp(ip) && !config.whitelistIps.has(ip));
    const ranges = new Map(); for (const ip of ips) { const r = rangeOf(ip); if (r) ranges.set(r, (ranges.get(r) || 0) + 1); }
    const bigRange = [...ranges].filter(([, n]) => n >= 3).map(([r]) => r);
    const how = [];
    if (left.length) how.push(`Chặn ${left.length} IP chưa bị chặn của nhóm.`);
    if (bigRange.length) how.push(`${bigRange.length > 1 ? 'Các dải' : 'Dải'} ${bigRange.join(', ')} có ≥ 3 IP của nhóm: cân nhắc chặn cả dải (mục "Đề xuất chặn dải /24").`);
    how.push('Bật "Chặn theo đối tượng" ở trên để Google loại cả thiết bị này dù đổi IP.');
    out.push({
      key: 'g' + createHash('sha1').update(keys.join('|')).digest('hex').slice(0, 10),
      score, signs, sessions: list.length, clicks, ips, blockedIps, left, days: dayset.length, conv, fraud,
      devices: [...new Set(list.map((r) => r.device).filter(Boolean))], firstAt: list[0].started_at, lastAt: list[list.length - 1].started_at,
      money: Math.round(money), campaigns: [...camps].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, n]) => ({ name, n })),
      keywords: [...kws].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([text, n]) => ({ text, n })), how,
    });
  }
  out.sort((a, b) => b.money - a.money || b.score - a.score);
  return { days, groups: out.slice(0, 50), total: { groups: out.length, clicks: out.reduce((a, g) => a + g.clicks, 0), money: out.reduce((a, g) => a + g.money, 0) } };
}
