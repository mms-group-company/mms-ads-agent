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
import { evaluateIp, rulesNow } from './fraud.js';
import { inIpScope } from './ipblocks.js';
import { DUP_MS as TWIN_MS, ORDER_MATCH } from './convdup.js';

const DAY = 86400_000;
export const EDGE_NOTE = 'IP máy chủ trung gian (hosting / Cloudflare), không phải IP khách — tự bỏ';
const netOf = (ip) => String(ip || '').split('/')[0];
export const EDGE_BY = 'IP máy chủ trung gian', CASCADE_BY = 'Chấm lại sau lỗi IP trung gian';
// IP còn bị chặn ở chiến dịch nào trong phạm vi dự án (theo ảnh chụp danh sách IP mới nhất)
const blockedInScope = (db, ip) => db.prepare('SELECT campaign_id FROM ads_ip_blocks WHERE ip = ?').all(ip).some((r) => inIpScope(r.campaign_id));
// Lệnh bỏ chặn tự động đã lỗi hết số lần thử → không tự xếp lại (tránh lặp vô hạn); người dùng xem lỗi và gỡ tay
const gaveUp = (db, ip, by) => !!db.prepare("SELECT 1 FROM ip_unblock_queue WHERE ip = ? AND by = ? AND status = 'failed' LIMIT 1").get(ip, by);

export function edgeFlags(db) {
  return db.prepare("SELECT ip, status FROM ip_flags WHERE status IN ('pending','approved','pushed','push_failed')").all()
    .filter((f) => isProxyIp(netOf(f.ip)));
}

export async function repairEdgeData(db, { now = Date.now(), threshold = 60, ipBlocks = null, days = 85 } = {}) {
  const out = { flags: 0, unblock: 0, convs: 0, twins: 0, marks: 0 };
  // 1. Cờ IP
  const flags = edgeFlags(db);
  const rej = db.prepare("UPDATE ip_flags SET status = 'rejected', decided_at = ?, push_result = ? WHERE ip = ?");
  const pushed = [], live = ['api', 'script'].includes(ipBlocks?.mode?.());
  for (const f of flags) {
    // Đang bị chặn trên Google Ads + gỡ được → lệnh bỏ chặn bền (cờ chỉ đổi khi Google Ads xác nhận; lỗi thì thử lại)
    if (['pushed', 'push_failed'].includes(f.status) && live && blockedInScope(db, f.ip)) { if (!gaveUp(db, f.ip, EDGE_BY)) pushed.push(f.ip); }
    else { rej.run(now, EDGE_NOTE, f.ip); out.flags++; }
  }
  if (pushed.length) {
    try { const r = await ipBlocks.unblock({ ips: pushed, by: EDGE_BY, durable: true }); out.unblock = r.queued || 0; }
    catch (e) { console.error('[edge] unblock', e.message); }
  }

  // 1b. Cờ IP khách thật bị kéo theo dây chuyền: "đổi IP" (đếm cả IP edge), "thiết bị từng bị chặn quay lại" (thiết bị từng
  //     đi qua IP edge bị chặn), "múi giờ Asia/Bangkok" (Windows ở VN). Chấm lại đúng khung 24 giờ lúc bị nghi bằng luật đã sửa;
  //     không còn đủ điểm → bỏ cờ, gỡ chặn trên Google Ads. Lặp vài vòng vì gỡ IP này có thể làm IP khác hết "quay lại".
  try { Object.assign(out, await rescoreCascade(db, { now, threshold, ipBlocks })); } catch (e) { console.error('[edge] cascade', e.message); }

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
  const twin = db.prepare(`SELECT t.id FROM conversions t JOIN conversions c ON c.id = ? WHERE t.name = ? AND t.id != c.id AND t.created_at BETWEEN ? AND ? AND t.suspicious = 0 AND ${ORDER_MATCH('t', 'c')}
      AND (t.session_id = ? OR (? IS NOT NULL AND t.visitor_id = ?) OR (? IS NOT NULL AND t.gclid = ?)) LIMIT 1`);
  const ok = db.prepare(`UPDATE conversions SET suspicious = 0, uploaded_to_ads = 0, upload_error = NULL,
      flag_reason = COALESCE(flag_reason || '; ', '') || ? WHERE id = ? AND suspicious = 1`);
  const dup = db.prepare(`UPDATE conversions SET suspicious = 0, uploaded_to_ads = 2, upload_error = ?,
      flag_reason = COALESCE(flag_reason || '; ', '') || ? WHERE id = ? AND suspicious = 1`);
  db.exec('BEGIN');
  try {
    for (const c of cand) {
      const t = twin.get(c.id, c.name, c.created_at - TWIN_MS, c.created_at + TWIN_MS, c.session_id, c.visitor_id, c.visitor_id, c.gclid, c.gclid);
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

  // 4. Xoá dữ liệu lỗi đang hiển thị (có bản lưu để khôi phục): IP máy chủ trung gian trong phiên / chuyển đổi / lead / click,
  //    cờ IP trung gian đã gỡ xong, và bản chuyển đổi sinh đôi do mã theo dõi chạy 2 lần
  try { Object.assign(out, purgeBadData(db)); } catch (e) { console.error('[edge] purge', e.message); }
  return out;
}

// IP sai (máy chủ trung gian) → để trống "không rõ IP"; giá trị cũ lưu ở edge_ip_backup. Bản sinh đôi chưa đẩy về Ads, không có
// lead → chuyển sang conversions_twin_backup rồi xoá khỏi danh sách (1 lần bấm chỉ còn 1 dòng ở mọi báo cáo).
export function purgeBadData(db) {
  const out = { ipCleared: 0, flagsRemoved: 0, twinsRemoved: 0 };
  db.exec(`CREATE TABLE IF NOT EXISTS edge_ip_backup (tbl TEXT, rid INTEGER, ip TEXT, at INTEGER);
    CREATE TABLE IF NOT EXISTS conversions_twin_backup AS SELECT * FROM conversions WHERE 0;`);
  const now = Date.now();
  // Mỗi phần chạy riêng (1 phần lỗi không chặn phần khác), lỗi ghi ra nhật ký kèm tên phần
  const part = (name, fn) => { db.exec('BEGIN'); try { fn(); db.exec('COMMIT'); } catch (e) { try { db.exec('ROLLBACK'); } catch { /* đã đóng */ } console.error(`[edge] purge ${name}:`, e.message); } };
  for (const t of ['sessions', 'conversions', 'leads', 'ad_clicks']) part('ip ' + t, () => {
    let ips;
    try { ips = db.prepare(`SELECT DISTINCT ip FROM ${t} WHERE ip IS NOT NULL AND ip != ''`).all().map((r) => r.ip).filter(isProxyIp); } catch { return; }
    const bk = db.prepare(`INSERT INTO edge_ip_backup (tbl, rid, ip, at) SELECT ?, rowid, ip, ? FROM ${t} WHERE ip = ?`);
    const clr = db.prepare(`UPDATE ${t} SET ip = NULL WHERE ip = ?`);
    for (const ip of ips) { bk.run(t, now, ip); out.ipCleared += Number(clr.run(ip).changes); }
  });
  part('flags', () => {
    const del = db.prepare(`DELETE FROM ip_flags WHERE ip = ? AND status = 'rejected' AND NOT EXISTS (SELECT 1 FROM ads_ip_blocks WHERE ip = ?)
      AND NOT EXISTS (SELECT 1 FROM ip_unblock_queue WHERE ip = ? AND status = 'queued')`);
    for (const f of db.prepare("SELECT ip FROM ip_flags WHERE status = 'rejected'").all()) if (isProxyIp(netOf(f.ip))) out.flagsRemoved += Number(del.run(f.ip, f.ip, f.ip).changes);
  });
  part('twins', () => {
    const pairs = db.prepare(`SELECT a.id a, b.id b, a.uploaded_to_ads ua, b.uploaded_to_ads ub,
        EXISTS (SELECT 1 FROM leads WHERE conv_id = a.id) la, EXISTS (SELECT 1 FROM leads WHERE conv_id = b.id) lb
      FROM conversions a JOIN conversions b ON b.name = a.name AND b.id > a.id AND b.created_at BETWEEN a.created_at AND a.created_at + ${TWIN_MS} AND ${ORDER_MATCH('a', 'b')}
        AND (b.session_id = a.session_id OR (a.visitor_id IS NOT NULL AND b.visitor_id = a.visitor_id))`).all();
    const gone = new Set();
    // Cột của bảng lưu (tạo lúc đầu) — bảng chuyển đổi có thể thêm cột sau này
    const cols = db.prepare('PRAGMA table_info(conversions_twin_backup)').all().map((c) => `"${c.name}"`).join(', ');
    const save = db.prepare(`INSERT INTO conversions_twin_backup (${cols}) SELECT ${cols} FROM conversions WHERE id = ?`);
    const drop = db.prepare('DELETE FROM conversions WHERE id = ?');
    for (const p of pairs) {
      if (gone.has(p.a) || gone.has(p.b)) continue;
      const victim = p.ub !== 1 && !p.lb ? p.b : p.ua !== 1 && !p.la ? p.a : null;
      if (!victim) continue;
      save.run(victim); drop.run(victim); gone.add(victim); out.twinsRemoved++;
    }
  });
  return out;
}

// Tỉ lệ phiên 24 giờ qua mang IP máy chủ trung gian — > 0 là ứng dụng đang không thấy IP thật của khách
// Lượt truy cập theo loại IP: real (IP khách hợp lệ), edge (đang mang IP máy chủ trung gian), cleared (IP trung gian đã bị dọn
// thành trống — vẫn là lượt KHÔNG có IP thật), unknown (trống, không rõ vì sao). Sau khi dọn, IP trống KHÔNG được tính là IP thật.
// last: chỉ xét N lượt gần nhất trong khoảng (đánh giá TÌNH TRẠNG HIỆN TẠI, không bị dữ liệu sự cố cũ kéo theo 24 giờ)
export function edgeShare(db, { now = Date.now(), hours = 24, last = 0 } = {}) {
  const since = now - hours * 3600_000;
  const hasBk = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'edge_ip_backup'").get();
  const rows = db.prepare(`SELECT s.ip, ${hasBk ? "EXISTS (SELECT 1 FROM edge_ip_backup b WHERE b.tbl = 'sessions' AND b.rid = s.rowid)" : '0'} cleared, COUNT(*) n
    FROM ${last ? `(SELECT rowid, ip FROM sessions WHERE started_at >= ? AND started_at <= ? ORDER BY started_at DESC LIMIT ${Math.max(1, Math.floor(last))})` : 'sessions'} s
    ${last ? '' : 'WHERE s.started_at >= ? AND s.started_at <= ?'} GROUP BY s.ip, cleared`).all(since, now);
  let total = 0, real = 0, edge = 0, cleared = 0, unknown = 0;
  for (const r of rows) {
    total += r.n;
    if (r.ip && isProxyIp(r.ip)) edge += r.n;
    else if (r.ip) real += r.n;
    else if (r.cleared) cleared += r.n;
    else unknown += r.n;
  }
  const f = (x) => (total ? x / total : null);
  // share: phần lượt đi qua máy chủ trung gian (đang mang hoặc đã dọn); missing: phần lượt không có IP thật (gồm cả không rõ)
  return { total, real, edge, cleared, unknown, share: f(edge + cleared), missing: f(edge + cleared + unknown), realShare: f(real) };
}

export const CASCADE_NOTE = 'Chấm lại sau khi sửa lỗi IP máy chủ trung gian: không còn đủ điểm nghi — tự bỏ';
const CASCADE_RE = /đổi IP|từng bị chặn quay lại|Asia\/(Bangkok|Saigon)/;
export async function rescoreCascade(db, { now = Date.now(), threshold = 60, ipBlocks = null } = {}) {
  const out = { cascade: 0, cascadeUnblock: 0, cascadeWait: 0 };
  const rej = db.prepare("UPDATE ip_flags SET status = 'rejected', decided_at = ?, push_result = ? WHERE ip = ?");
  // Kết quả chấm lại lưu riêng (rescore_*): điểm / lý do gốc và trạng thái chặn trên Google Ads không bị ghi đè
  const mark = db.prepare('UPDATE ip_flags SET rescore_score = ?, rescore_at = ?, rescore_note = ? WHERE ip = ?');
  const live = ['api', 'script'].includes(ipBlocks?.mode?.()), snap = ipBlocks?.snapshotAt?.() || 0;
  // Bỏ luật "thiết bị từng bị chặn quay lại" khi chấm lại: căn cứ của nó (IP bị chặn trước đó) chính là IP edge hoặc IP bị kéo
  // theo, và các IP của cùng 1 điện thoại (4G IPv4 + IPv6) giữ cờ cho nhau thành vòng tròn. Click ảo thật tái diễn sẽ bị chấm lại.
  const base = rulesNow(), R = { ...base, returning: { ...(base.returning || {}), on: false } };
  const rows = db.prepare(`SELECT ip, status, reasons, last_seen, rescore_score, rescore_at FROM ip_flags
    WHERE status IN ('approved','pushed','push_failed') AND COALESCE(kind, 'ip') = 'ip'`).all()
    .filter((f) => CASCADE_RE.test(f.reasons || '') && !isProxyIp(f.ip));
  const low = [];
  for (const f of rows) {
    if (f.rescore_at && f.rescore_score != null && f.rescore_score < threshold) { low.push(f); continue; } // đã chấm, đang chờ gỡ
    const at = Math.min(now, (f.last_seen || now) + 61_000);
    const ev = evaluateIp(db, f.ip, at, R);
    if (!ev) continue; // hết dữ liệu phiên → không đủ căn cứ để gỡ, giữ nguyên
    mark.run(ev.score, now, `${ev.score < threshold ? 'Không còn đủ điểm' : 'Vẫn đủ điểm'} khi chấm lại bằng luật đã sửa (${ev.score}/${threshold}): ${ev.reasons.join('; ')}`.slice(0, 500), f.ip);
    if (ev.score < threshold) low.push(f);
  }
  const unb = [];
  for (const f of low) {
    if (f.status === 'approved') { rej.run(now, CASCADE_NOTE, f.ip); out.cascade++; continue; } // chưa đẩy lên Google Ads
    const blocked = blockedInScope(db, f.ip);
    if (blocked && live) { if (!gaveUp(db, f.ip, CASCADE_BY)) unb.push(f.ip); continue; }
    if (!blocked && snap) { rej.run(now, `${CASCADE_NOTE} (không còn bị chặn trên Google Ads theo danh sách mới nhất)`, f.ip); out.cascade++; continue; }
    // Chưa gỡ được (chưa kết nối / chưa có danh sách IP đang chặn) → giữ "đã chặn", ghi rõ cần gỡ
    db.prepare('UPDATE ip_flags SET push_result = ? WHERE ip = ?').run('Chấm lại: không còn đủ điểm — cần bỏ chặn trên Google Ads', f.ip); out.cascadeWait++;
  }
  if (unb.length) {
    try { const r = await ipBlocks.unblock({ ips: unb, by: CASCADE_BY, durable: true }); out.cascadeUnblock += r.queued || 0; }
    catch (e) { console.error('[edge] cascade unblock', e.message); }
  }
  return out;
}
