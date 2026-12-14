// Dọn dữ liệu hỏng do ghi nhầm IP máy chủ trung gian (edge của hosting / Cloudflare) làm IP khách.
// Sự cố 11/12/2026: edge mới của Railway (máy DataPacket ở Hồng Kông / Singapore / Tokyo) ghi IP của nó vào X-Forwarded-For
// → mọi khách cùng 1 vài IP → IP bị chấm "68 click / 24h", "đổi IP", bị chặn trên Google Ads; chuyển đổi của khách thật trên
// các IP đó bị coi là đáng ngờ → không đẩy về Google Ads; t.js đánh dấu thiết bị "click ảo" → chặn luôn thẻ chuyển đổi gtag.
// Hàm này chạy mỗi chu kỳ (rẻ, không làm lại việc đã làm):
//   1. Cờ IP / dải IP là máy chủ trung gian → "Bỏ qua"; đã chặn trên Google Ads → gỡ chặn (qua đường bỏ chặn bình thường).
//   2. Chuyển đổi bị coi đáng ngờ CHỈ vì IP trung gian bị gắn cờ (phiên điểm thấp, không phải lead rác, không phải bản trùng)
//      → trả về hợp lệ để đẩy về Google Ads (Google nhận chuyển đổi click trong 90 ngày). Bản sinh đôi (2 bản t.js) giữ 1.
//   3. Thiết bị bị t.js đánh dấu click ảo chỉ vì IP trung gian → xoá dấu (t.js hỏi lại sẽ được gỡ, thẻ chuyển đổi chạy lại).
import { isProxyIp } from './clientip.js';

const DAY = 86400_000;
const TWIN_MS = 2000;
export const EDGE_NOTE = 'IP máy chủ trung gian (hosting / Cloudflare), không phải IP khách — tự bỏ';
const netOf = (ip) => String(ip || '').split('/')[0];

export function edgeFlags(db) {
  return db.prepare("SELECT ip, status FROM ip_flags WHERE status IN ('pending','approved','pushed','push_failed')").all()
    .filter((f) => isProxyIp(netOf(f.ip)));
}

export async function repairEdgeData(db, { now = Date.now(), threshold = 60, ipBlocks = null, days = 85 } = {}) {
  const out = { flags: 0, unblock: 0, convs: 0, twins: 0, marks: 0 };
  // 1. Cờ IP
  const flags = edgeFlags(db);
  const rej = db.prepare("UPDATE ip_flags SET status = 'rejected', decided_at = ?, push_result = ? WHERE ip = ?");
  const pushed = [];
  for (const f of flags) {
    if (f.status === 'pushed' && db.prepare('SELECT 1 FROM ads_ip_blocks WHERE ip = ? LIMIT 1').get(f.ip)) pushed.push(f.ip);
    else { rej.run(now, EDGE_NOTE, f.ip); out.flags++; }
  }
  if (pushed.length && ipBlocks && ['api', 'script'].includes(ipBlocks.mode?.())) {
    try { const r = await ipBlocks.unblock({ ips: pushed, by: 'IP máy chủ trung gian' }); out.unblock = r.done || r.queued || 0; }
    catch (e) { console.error('[edge] unblock', e.message); }
  } else for (const ip of pushed) { rej.run(now, EDGE_NOTE, ip); out.flags++; }

  // 2. Chuyển đổi
  const cand = db.prepare(`SELECT c.id, c.ip, c.name, c.session_id, c.visitor_id, c.gclid, c.created_at, c.flag_reason, c.uploaded_to_ads, c.upload_error,
      COALESCE(s.fraud_score, 0) score
    FROM conversions c LEFT JOIN sessions s ON s.id = c.session_id
    WHERE c.suspicious = 1 AND c.created_at >= ? AND c.uploaded_to_ads IN (0, 2) AND COALESCE(c.retract, 0) = 0
      AND NOT (c.uploaded_to_ads = 2 AND c.upload_error IS NOT NULL AND c.upload_error NOT LIKE 'Đáng ngờ%')
      AND NOT EXISTS (SELECT 1 FROM leads l WHERE l.conv_id = c.id AND (l.status = 'junk' OR l.quality = 'spam'))
    ORDER BY c.created_at, c.id`).all(now - days * DAY)
    .filter((c) => isProxyIp(c.ip) && c.score < threshold && !/Phiên \d+ điểm/.test(c.flag_reason || ''));
  // Bản sinh đôi: cùng loại, cùng thiết bị / phiên / mã click, cách ≤ 2 giây, đã có bản khác được tính
  const twin = db.prepare(`SELECT id FROM conversions WHERE name = ? AND id != ? AND created_at BETWEEN ? AND ? AND suspicious = 0
      AND (session_id = ? OR (? IS NOT NULL AND visitor_id = ?) OR (? IS NOT NULL AND gclid = ?)) LIMIT 1`);
  const ok = db.prepare(`UPDATE conversions SET suspicious = 0, uploaded_to_ads = 0, upload_error = NULL,
      flag_reason = COALESCE(flag_reason || '; ', '') || ? WHERE id = ? AND suspicious = 1`);
  const dup = db.prepare(`UPDATE conversions SET suspicious = 0, uploaded_to_ads = 2, upload_error = ?,
      flag_reason = COALESCE(flag_reason || '; ', '') || ? WHERE id = ? AND suspicious = 1`);
  db.exec('BEGIN');
  try {
    for (const c of cand) {
      const t = twin.get(c.name, c.id, c.created_at - TWIN_MS, c.created_at + TWIN_MS, c.session_id, c.visitor_id, c.visitor_id, c.gclid, c.gclid);
      if (t) { dup.run(`Trùng: 1 lần bấm gửi 2 lần (bản của chuyển đổi #${t.id}) — không đẩy`, 'Bỏ cờ IP trung gian', c.id); out.twins++; }
      else { ok.run('Bỏ cờ IP trung gian — đưa lại hàng chờ đẩy về Google Ads', c.id); out.convs++; }
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }

  // 3. Dấu "thiết bị click ảo" do IP trung gian (thiết bị không có phiên điểm cao thật)
  try {
    const marks = db.prepare(`SELECT m.vid FROM fraud_marks m WHERE m.reason IN ('IP bị chặn', 'Thiết bị từng dùng IP bị chặn') AND m.at >= ?
      AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.visitor_id = m.vid AND s.fraud_score >= ?)`).all(now - days * DAY, threshold);
    const del = db.prepare('DELETE FROM fraud_marks WHERE vid = ?');
    for (const m of marks) {
      const ips = db.prepare('SELECT DISTINCT ip FROM sessions WHERE visitor_id = ? AND started_at >= ?').all(m.vid, now - days * DAY).map((r) => r.ip);
      if (ips.length && ips.some(isProxyIp)) { del.run(m.vid); out.marks++; }
    }
  } catch { /* bảng fraud_marks chưa có */ }
  return out;
}

// Tỉ lệ phiên 24 giờ qua mang IP máy chủ trung gian — > 0 là ứng dụng đang không thấy IP thật của khách
export function edgeShare(db, { now = Date.now(), hours = 24 } = {}) {
  const rows = db.prepare('SELECT ip, COUNT(*) n FROM sessions WHERE started_at >= ? GROUP BY ip').all(now - hours * 3600_000);
  let total = 0, edge = 0;
  for (const r of rows) { total += r.n; if (isProxyIp(r.ip)) edge += r.n; }
  return { total, edge, share: total ? edge / total : null };
}
