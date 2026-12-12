// "Tiền đã giữ lại" (kế hoạch chức năng F0.3): số tiền quảng cáo KHÔNG bị tiêu nhờ Ads Guard trong 1 kỳ.
// Chỉ cộng 2 thứ đo được, mỗi thứ giải thích được cách tính:
//  1. IP click ảo đã chặn: trước khi chặn, IP đó click quảng cáo trung bình X lần/ngày (14 ngày trước khi chặn, tối đa 5/ngày)
//     → số click tránh được = X × số ngày đã chặn nằm trong kỳ, trừ số click vẫn lọt qua sau khi chặn; × giá click trung bình.
//  2. Từ khóa lãng phí đã phủ định: cụm từ tốn trung bình Y đồng/ngày (30 ngày trước khi phủ định)
//     → Y × số ngày đã phủ định nằm trong kỳ.
// Không cộng vào tổng (chỉ để biết): click nghi ảo ĐÃ bị tính tiền (có thể đòi Google hoàn), click Google tự loại,
// chuyển đổi rác đã rút khỏi Google, lead rác đã lọc.
import { config } from './config.js';

const DAY = 86400_000;
const PRE_IP = 14, PRE_NEG = 30, MAX_PER_DAY = 5;
const AD = '(s.gclid IS NOT NULL OR s.gbraid IS NOT NULL OR s.wbraid IS NOT NULL)';
const startOf = (d) => Date.parse(d + 'T00:00:00+07:00');

// r: { from, to } (ngày giờ VN) + { start, end } hoặc { since, until } (ms)
export function savedMoney(db, r, now = Date.now()) {
  const start = r.start ?? r.since ?? startOf(r.from);
  const end = Math.min(r.end ?? (r.until != null ? r.until + 1 : startOf(r.to) + DAY), now);
  const days = (t0) => Math.max(0, (end - Math.max(start, t0)) / DAY); // số ngày (lẻ) đã có hiệu lực trong kỳ
  const ads = db.prepare('SELECT COALESCE(SUM(clicks),0) clicks, COALESCE(SUM(cost),0) cost, COALESCE(SUM(invalid_clicks),0) inv FROM ads_daily WHERE date BETWEEN ? AND ?').get(r.from, r.to);
  let cpc = ads.clicks ? ads.cost / ads.clicks : 0;
  if (!cpc) { // kỳ chưa có số Google Ads → lấy giá click 90 ngày gần nhất
    const a = db.prepare("SELECT COALESCE(SUM(clicks),0) c, COALESCE(SUM(cost),0) v FROM ads_daily WHERE date >= date('now', '-90 days')").get();
    cpc = a.c ? a.v / a.c : 0;
  }

  // 1. IP đã chặn
  const ips = db.prepare(`SELECT f.ip, f.decided_at,
      (SELECT COUNT(*) FROM sessions s WHERE s.ip = f.ip AND ${AD} AND s.started_at >= f.decided_at - ? AND s.started_at < f.decided_at) pre,
      (SELECT COUNT(*) FROM sessions s WHERE s.ip = f.ip AND ${AD} AND s.started_at >= MAX(f.decided_at, ?) AND s.started_at < ?) leak
    FROM ip_flags f WHERE f.status = 'pushed' AND f.decided_at IS NOT NULL AND f.decided_at < ?`).all(PRE_IP * DAY, start, end, end);
  let avoided = 0, activeIps = 0;
  for (const x of ips) {
    const d = days(x.decided_at); if (!d) continue;
    activeIps++;
    avoided += Math.max(0, Math.min(x.pre / PRE_IP, MAX_PER_DAY) * d - x.leak);
  }
  const ipMoney = Math.round(avoided * cpc);

  // 2. Từ khóa phủ định (khớp gần đúng: chính xác = trùng cụm từ; cụm từ / rộng = cụm từ tìm kiếm chứa từ phủ định)
  const negs = db.prepare("SELECT campaign_id, text, match_type, done_at FROM neg_queue WHERE status = 'pushed' AND done_at IS NOT NULL AND done_at < ?").all(end);
  const toDate = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
  const preCost = db.prepare(`SELECT COALESCE(SUM(cost),0) v FROM search_terms_daily WHERE date >= ? AND date < ?
    AND (? = '' OR campaign_id = ?) AND (CASE WHEN ? = 'EXACT' THEN lower(term) = ? ELSE instr(lower(term), ?) > 0 END)`);
  let negMoney = 0, activeNegs = 0;
  for (const x of negs) {
    const d = days(x.done_at); if (!d) continue;
    activeNegs++;
    const t = String(x.text || '').toLowerCase().replace(/^[\["+]+|[\]"]+$/g, '').trim(); if (!t) continue;
    const c = preCost.get(toDate(x.done_at - PRE_NEG * DAY), toDate(x.done_at), x.campaign_id || '', x.campaign_id || '', String(x.match_type || '').toUpperCase(), t, t).v;
    negMoney += (c / PRE_NEG) * d;
  }
  negMoney = Math.round(negMoney);

  // Không cộng vào tổng
  const thr = config.fraudThreshold;
  const wasted = db.prepare(`SELECT COUNT(*) n FROM sessions s WHERE ${AD} AND s.started_at >= ? AND s.started_at < ? AND s.fraud_score >= ?`).get(start, end, thr).n;
  let retracted = 0; // cột retract do module Chống click ảo thêm khi khởi động
  try { retracted = db.prepare('SELECT COUNT(*) n FROM conversions WHERE retract = 2 AND retract_at >= ? AND retract_at < ?').get(start, end).n; } catch { retracted = 0; }
  // F1.5 Tiền Google đã hoàn lại (theo tháng phát sinh click chạm kỳ) — bảng có khi đã mở trang / đồng bộ hoá đơn
  let refunded = 0;
  try { refunded = db.prepare('SELECT COALESCE(SUM(amount),0) a FROM google_refunds WHERE month >= ? AND month <= ?').get(String(r.from).slice(0, 7), String(r.to).slice(0, 7)).a; } catch { refunded = 0; }
  const spamLeads = db.prepare("SELECT COUNT(*) n FROM leads WHERE (quality = 'spam' OR status = 'junk') AND created_at >= ? AND created_at < ?").get(start, end).n;

  return {
    total: ipMoney + negMoney, cpc: Math.round(cpc),
    ips: { active: activeIps, clicks: Math.round(avoided), money: ipMoney },
    negatives: { active: activeNegs, money: negMoney },
    info: { wastedClicks: wasted, wastedMoney: Math.round(wasted * cpc), googleInvalid: ads.inv, retracted, spamLeads, refunded: Math.round(refunded) },
    how: `IP đã chặn: số click quảng cáo trung bình mỗi ngày trong ${PRE_IP} ngày trước khi chặn (tối đa ${MAX_PER_DAY}) × số ngày đã chặn trong kỳ, `
      + `trừ click vẫn lọt qua, × giá click trung bình. Từ khóa phủ định: chi phí trung bình mỗi ngày trong ${PRE_NEG} ngày trước khi phủ định × số ngày đã phủ định trong kỳ. `
      + 'Đây là ước tính; không gồm click nghi ảo đã bị tính tiền (phần đó nằm ở Hồ sơ đòi hoàn tiền).',
  };
}
