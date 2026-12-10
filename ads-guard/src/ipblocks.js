// 🚫 IP đang bị loại trừ trên Google Ads: xem toàn bộ (kể cả IP thêm tay / do công cụ khác thêm) và BỎ CHẶN.
// - Google Ads API: đọc + gỡ trực tiếp.
// - Google Ads Script (bản ≥ 11): Script gửi danh sách mỗi giờ; lệnh bỏ chặn xếp hàng chờ, Script làm trong lần chạy tới.
// Bỏ chặn hết các chiến dịch → IP chuyển sang "Bỏ qua" để hệ thống không tự đề xuất chặn lại (bấm "Xem xét lại" nếu muốn).
import { enabled } from './config.js';
import { listIpBlocksInAds, removeIpBlocksInAds } from './google.js';
import { normalizeIp, makeCidrMatcher, validIpOrCidr } from './fraud.js';

export const UNBLOCK_SCRIPT_VERSION = 11;
export const UNBLOCK_ALL_VERSION = 13; // lệnh "bỏ chặn TẤT CẢ" (ip = '*') cần Script bản 13
const D = 86400_000, MAX_IPS = 2000;
const AD = '(gclid IS NOT NULL OR gbraid IS NOT NULL OR wbraid IS NOT NULL)';
export const ROTATE_BY = 'Tự xoay vòng';
export const EXPIRE_BY = 'Hết hạn tự gỡ'; // IP tự hết hạn sau N ngày (🛡 Bảo vệ)
const EXCLUDABLE = ['SEARCH', 'DISPLAY', 'VIDEO'];
export const rotateOn = (settings) => settings.get('ipRotate') !== '0'; // mặc định BẬT
export const ROTATE_MIN_DAYS = 14;
const n0 = (x) => Number(x).toLocaleString('vi-VN');
const short = (m) => String(m || '').replace(/\s+/g, ' ').slice(0, 300);

// Lưu ảnh chụp mới nhất (thay toàn bộ) — dùng chung cho API và Script
export function saveIpBlocks(db, settings, rows, source, sig = '') {
  const now = Date.now(), list = (Array.isArray(rows) ? rows : []).slice(0, 100_000);
  const ins = db.prepare('INSERT OR REPLACE INTO ads_ip_blocks (campaign_id, campaign_name, channel, status, ip, criterion_id, seen_at, first_seen) VALUES (?,?,?,?,?,?,?,?)');
  // Ngày IP xuất hiện lần đầu trên chiến dịch (để "tự xoay vòng" gỡ IP cũ nhất); 0 = có từ trước khi Ads Guard theo dõi
  const old = new Map(db.prepare('SELECT campaign_id, ip, first_seen FROM ads_ip_blocks').all().map((r) => [`${r.campaign_id}|${r.ip}`, r.first_seen || 0]));
  const first = !old.size;
  db.exec('BEGIN');
  try {
    db.exec('DELETE FROM ads_ip_blocks');
    for (const r of list) {
      const ip = normalizeIp(r?.ip), cid = String(r?.campaign_id ?? '').replace(/\D/g, ''), crit = String(r?.criterion_id ?? '').replace(/\D/g, '');
      if (!ip || !cid || !crit || ip.length > 60) continue;
      ins.run(cid, String(r.campaign_name || '').slice(0, 200), String(r.channel || '').slice(0, 30), String(r.status || '').slice(0, 20), ip, crit, now, old.get(`${cid}|${ip}`) ?? (first ? 0 : now));
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  settings.set({ _ipBlocksAt: String(now), _ipBlocksSrc: source, _ipBlocksSig: String(sig || '').slice(0, 60) });
  return list.length;
}

// IP đã gỡ khỏi chiến dịch: xoá khỏi ảnh chụp; gỡ hết mọi chiến dịch → chuyển IP sang "Bỏ qua"
function afterRemoved(db, ip, campaignIds, by) {
  const del = db.prepare('DELETE FROM ads_ip_blocks WHERE ip = ? AND campaign_id = ?');
  for (const c of campaignIds) del.run(ip, String(c));
  const left = db.prepare('SELECT COUNT(*) n FROM ads_ip_blocks WHERE ip = ?').get(ip).n;
  // Tự xoay vòng: xoá đề xuất cũ → nếu IP quay lại click ảo, hệ thống phát hiện & chặn lại như IP mới
  if (!left && (by === ROTATE_BY || by === EXPIRE_BY)) db.prepare('DELETE FROM ip_flags WHERE ip = ?').run(ip);
  else if (!left) db.prepare("UPDATE ip_flags SET status = 'rejected', decided_at = ?, push_result = ? WHERE ip = ?")
    .run(Date.now(), `Đã bỏ chặn trên Google Ads${by ? ` (${by})` : ''}`, ip);
  return left;
}

// Kết quả Script gửi về: [{ id, ok, message, removed: [campaign_id] }]
export function applyUnblockResults(db, results) {
  const q = db.prepare('SELECT * FROM ip_unblock_queue WHERE id = ?');
  const up = db.prepare("UPDATE ip_unblock_queue SET status = ?, result = ?, done_at = ? WHERE id = ? AND status = 'queued'");
  let n = 0;
  for (const r of Array.isArray(results) ? results.slice(0, 1000) : []) {
    const row = q.get(Number(r?.id)); if (!row || row.status !== 'queued') continue;
    if (row.ip === '*') { // bỏ chặn TẤT CẢ: removedBy = { campaign_id: [ip] }; partial = còn IP để lần chạy sau
      const touched = new Set(), del = db.prepare('DELETE FROM ads_ip_blocks WHERE ip = ? AND campaign_id = ?');
      for (const [c, list] of Object.entries(r.removedBy && typeof r.removedBy === 'object' ? r.removedBy : {}))
        for (const ip of Array.isArray(list) ? list.slice(0, 100_000) : []) { del.run(String(ip), String(c).replace(/\D/g, '')); touched.add(String(ip)); }
      for (const ip of touched) afterRemoved(db, ip, [], row.by);
      if (r.partial) db.prepare('UPDATE ip_unblock_queue SET result = ? WHERE id = ?').run(short(r.message), row.id);
      else { up.run(r.ok ? 'done' : 'failed', short(r.message), Date.now(), row.id); n++; }
      continue;
    }
    up.run(r.ok ? 'done' : 'failed', short(r.message), Date.now(), row.id); n++;
    const removed = (Array.isArray(r.removed) ? r.removed : []).map((x) => String(x).replace(/\D/g, '')).filter(Boolean);
    if (removed.length) afterRemoved(db, row.ip, removed, row.by);
  }
  return n;
}

// 🔄 Tự xoay vòng: chiến dịch sắp vượt 500 IP → chọn IP cũ nhất, không còn click quảng cáo 30 ngày, đã chặn ≥ 14 ngày
// để gỡ (gỡ khỏi MỌI chiến dịch), nhường chỗ cho IP click ảo mới. Không đụng dải IP và IP vừa chặn.
// want: IP sắp chặn. Trả về { remove: [ip], ok: đủ chỗ cho mọi IP sắp chặn, full: số chiến dịch còn thiếu chỗ }
export function planRotation(db, want, { now = Date.now() } = {}) {
  const rows = db.prepare('SELECT campaign_id, ip, channel, status, first_seen FROM ads_ip_blocks').all();
  const pend = db.prepare("SELECT ip, campaign_id FROM ip_unblock_queue WHERE status = 'queued'").all();
  if (pend.some((q) => q.ip === '*' && !q.campaign_id)) return { remove: [], ok: true, full: 0 }; // đang bỏ chặn tất cả → sẽ có chỗ
  const starCamp = new Set(pend.filter((q) => q.ip === '*').map((q) => String(q.campaign_id)));
  const goneAll = new Set(pend.filter((q) => !q.campaign_id).map((q) => q.ip)), goneOne = new Set(pend.filter((q) => q.campaign_id).map((q) => `${q.campaign_id}|${q.ip}`));
  const wantSet = new Set(want);
  const camps = new Map(), ipCamps = new Map();
  for (const r of rows) {
    if (r.status !== 'ENABLED' || !EXCLUDABLE.includes(r.channel)) continue;
    let c = camps.get(r.campaign_id); if (!c) camps.set(r.campaign_id, (c = { n: 0, has: new Set() }));
    c.has.add(r.ip);
    if (starCamp.has(r.campaign_id) || goneAll.has(r.ip) || goneOne.has(`${r.campaign_id}|${r.ip}`)) continue; // đang chờ gỡ → coi như đã có chỗ
    c.n++;
    let o = ipCamps.get(r.ip); if (!o) ipCamps.set(r.ip, (o = { ip: r.ip, camps: [], seen: Infinity })); o.camps.push(r.campaign_id); o.seen = Math.min(o.seen, r.first_seen || 0);
  }
  const need = new Map();
  for (const [id, c] of camps) { let add = 0; for (const ip of wantSet) if (!c.has.has(ip)) add++; if (c.n + add > 500) need.set(id, c.n + add - 500); }
  if (!need.size) return { remove: [], ok: true, full: 0 };
  // Ứng viên: IP đơn (không phải dải), không phải IP sắp chặn, không có click quảng cáo 30 ngày, đã chặn đủ lâu, không bị huỷ xoay vòng gần đây
  const since = now - 30 * D, minAge = now - ROTATE_MIN_DAYS * D;
  const clicked = new Set(db.prepare(`SELECT DISTINCT ip FROM sessions WHERE started_at >= ? AND ip IS NOT NULL AND ${AD}`).all(since).map((r) => r.ip));
  const flags = new Map(db.prepare('SELECT ip, status, decided_at FROM ip_flags').all().map((f) => [f.ip, f]));
  const cancelled = new Set(db.prepare("SELECT ip FROM ip_unblock_queue WHERE status = 'cancelled' AND by = ? AND created_at >= ?").all(ROTATE_BY, since).map((r) => r.ip));
  const cands = [];
  for (const o of ipCamps.values()) {
    if (o.ip.includes('/') || wantSet.has(o.ip) || clicked.has(o.ip) || cancelled.has(o.ip)) continue;
    const f = flags.get(o.ip), ours = f && ['pushed', 'approved', 'push_failed'].includes(f.status);
    const at = ours && f.decided_at ? Math.max(f.decided_at, o.seen) : o.seen; // 0 = có từ trước khi theo dõi → cũ nhất
    if (at > minAge) continue;
    cands.push({ ...o, at });
  }
  cands.sort((a, b) => a.at - b.at || a.ip.localeCompare(b.ip));
  const remove = [];
  for (const c of cands) {
    if (!need.size || remove.length >= 500) break;
    if (!c.camps.some((id) => need.has(id))) continue;
    remove.push(c.ip);
    for (const id of c.camps) { const v = need.get(id); if (v != null) { if (v <= 1) need.delete(id); else need.set(id, v - 1); } }
  }
  return { remove, ok: !need.size, full: need.size };
}

// IP sắp chặn: IP đã duyệt + (khi xoay vòng) IP trước đây không chặn được vì chiến dịch đã đủ 500
function rotationWant(db) {
  const approved = db.prepare("SELECT ip FROM ip_flags WHERE status = 'approved' ORDER BY decided_at LIMIT 200").all().map((r) => r.ip);
  const retry = db.prepare("SELECT ip FROM ip_flags WHERE status IN ('pushed','push_failed') AND push_result LIKE '%đủ 500 IP%' AND COALESCE(kind,'ip') = 'ip' ORDER BY decided_at DESC LIMIT ?").all(Math.max(0, 200 - approved.length)).map((r) => r.ip);
  return { approved, retry };
}

// Script: gọi mỗi lần Script lấy lệnh bỏ chặn → xếp IP cần gỡ vào hàng chờ (Script gỡ trước, rồi mới chặn IP mới)
export function queueRotation(db, settings) {
  if (!rotateOn(settings)) return { queued: 0 };
  const { approved, retry } = rotationWant(db);
  if (!approved.length && !retry.length) return { queued: 0 };
  const p = planRotation(db, [...approved, ...retry]);
  const ins = db.prepare("INSERT INTO ip_unblock_queue (ip, campaign_id, status, by, prev, created_at) VALUES (?,NULL,'queued',?,?,?)");
  const flagOf = db.prepare('SELECT status FROM ip_flags WHERE ip = ?');
  for (const ip of p.remove) ins.run(ip, ROTATE_BY, flagOf.get(ip)?.status || null, Date.now());
  // đủ chỗ → thử chặn lại các IP trước đây bị bỏ qua vì chiến dịch đầy
  if (p.ok && retry.length) { const up = db.prepare("UPDATE ip_flags SET status = 'approved', push_result = 'Tự xoay vòng: đã có chỗ, đang chờ chặn' WHERE ip = ?"); for (const ip of retry) up.run(ip); }
  return { queued: p.remove.length, ok: p.ok, full: p.full };
}

export function queuedUnblocks(db, ver = 99) {
  // Script cũ (< 13) không hiểu lệnh "tất cả" → không gửi cho nó (tránh báo xong mà chưa gỡ)
  return db.prepare(`SELECT id, ip, campaign_id FROM ip_unblock_queue WHERE status = 'queued'${ver < UNBLOCK_ALL_VERSION ? " AND ip != '*'" : ''} ORDER BY (ip = '*') DESC, id LIMIT 500`).all()
    .map((x) => ({ id: x.id, ip: x.ip, campaign_id: x.campaign_id || null }));
}

export function makeIpBlocks({ db, settings, adsScript }) {
  const scriptVer = () => Number(settings.get('_scriptVersion') || 0);
  const mode = () => (enabled.ads ? 'api' : adsScript.status().connected ? (scriptVer() >= UNBLOCK_SCRIPT_VERSION ? 'script' : 'script_old') : 'none');

  async function refresh() {
    if (!enabled.ads) return { ok: false };
    const rows = await listIpBlocksInAds();
    saveIpBlocks(db, settings, rows, 'api');
    return { ok: true, n: rows.length };
  }

  function list() {
    const rows = db.prepare('SELECT * FROM ads_ip_blocks ORDER BY ip').all();
    const by = new Map(), camps = new Map();
    for (const r of rows) {
      let o = by.get(r.ip); if (!o) by.set(r.ip, (o = { ip: r.ip, kind: r.ip.includes('/') ? 'range' : 'ip', campaigns: [] }));
      o.campaigns.push({ id: r.campaign_id, name: r.campaign_name });
      let c = camps.get(r.campaign_id); if (!c) camps.set(r.campaign_id, (c = { id: r.campaign_id, name: r.campaign_name, channel: r.channel, status: r.status, n: 0 }));
      c.n++;
    }
    // Click quảng cáo 30 ngày từ IP / dải IP đó (theo dõi trên website)
    const since = Date.now() - 30 * D;
    const clicks = db.prepare(`SELECT ip, COUNT(*) n, MAX(started_at) last FROM sessions WHERE started_at >= ? AND ip IS NOT NULL AND ${AD} GROUP BY ip`).all(since);
    const exact = new Map(clicks.map((c) => [c.ip, c]));
    const flags = new Map(db.prepare('SELECT ip, status, score, decided_at, auto, push_result FROM ip_flags').all().map((f) => [f.ip, f]));
    const pend = new Map();
    let starAll = false; const starCamp = new Set();
    for (const q of db.prepare("SELECT ip, campaign_id FROM ip_unblock_queue WHERE status = 'queued'").all()) {
      if (q.ip === '*') { if (q.campaign_id) starCamp.add(String(q.campaign_id)); else starAll = true; } else pend.set(q.ip, q.campaign_id || 'all');
    }
    const pendOf = (o) => (starAll ? 'all' : pend.get(o.ip) || (starCamp.size && o.campaigns.some((c) => starCamp.has(c.id)) ? [...starCamp][0] : null));
    const ips = [...by.values()].map((o) => {
      let n = 0, last = null;
      if (o.kind === 'range') { let m = null; try { m = makeCidrMatcher([o.ip]); } catch { /* dải lạ */ } if (m) for (const c of clicks) if (m(c.ip)) { n += c.n; last = Math.max(last || 0, c.last); } }
      else { const c = exact.get(o.ip); if (c) { n = c.n; last = c.last; } }
      const f = flags.get(o.ip);
      // Ads Guard chặn = IP có trong danh sách đề xuất và đã được đẩy (hoặc đang chờ đẩy); còn lại = thêm tay / công cụ khác
      const ours = f && ['pushed', 'approved', 'push_failed'].includes(f.status);
      return { ...o, adClicks30: n, lastAdClick: last, by: ours ? 'adsguard' : 'other', score: ours ? f.score : null, blockedAt: ours ? f.decided_at : null, pending: pendOf(o) };
    }).sort((a, b) => b.campaigns.length - a.campaigns.length || (a.lastAdClick || 0) - (b.lastAdClick || 0) || a.ip.localeCompare(b.ip));
    const queue = db.prepare('SELECT id, ip, campaign_id, status, result, by, created_at, done_at FROM ip_unblock_queue ORDER BY id DESC LIMIT 30').all();
    return { mode: mode(), scriptVersion: scriptVer(), need: UNBLOCK_SCRIPT_VERSION, at: Number(settings.get('_ipBlocksAt') || 0) || null, source: settings.get('_ipBlocksSrc') || null,
      allQueued: starAll ? 'all' : starCamp.size ? [...starCamp] : null, allNeed: UNBLOCK_ALL_VERSION,
      limit: 500, rotate: { on: rotateOn(settings), minDays: ROTATE_MIN_DAYS,
        done30: db.prepare("SELECT COUNT(*) n FROM ip_unblock_queue WHERE by = ? AND status = 'done' AND done_at >= ?").get(ROTATE_BY, Date.now() - 30 * D).n },
      campaigns: [...camps.values()].sort((a, b) => b.n - a.n), ips, total: rows.length, queue };
  }

  // ips: danh sách IP / dải; campaignId: chỉ gỡ ở 1 chiến dịch (bỏ trống = mọi chiến dịch)
  async function unblock({ ips, campaignId = null, by = '' } = {}) {
    const all = [...new Set((Array.isArray(ips) ? ips : []).map((x) => normalizeIp(x)).filter((x) => x && x.length <= 60 && validIpOrCidr(x, { minV4: 0, minV6: 0 })))];
    const want = all.slice(0, MAX_IPS), cut = all.length > MAX_IPS ? ` Mỗi lần tối đa ${MAX_IPS} IP — bấm lại để làm tiếp ${all.length - MAX_IPS} IP còn lại.` : '';
    if (!want.length) return { ok: false, message: 'Chưa chọn IP nào' };
    const cid = campaignId ? String(campaignId).replace(/\D/g, '') : null;
    const rowsOf = (ip) => (cid ? db.prepare('SELECT * FROM ads_ip_blocks WHERE ip = ? AND campaign_id = ?').all(ip, cid) : db.prepare('SELECT * FROM ads_ip_blocks WHERE ip = ?').all(ip));
    const m = mode();
    if (m === 'api') {
      let done = 0, camps = 0; const errs = [];
      // Gom nhiều IP vào 1 lần gọi (≤ 2.000 lệnh, vd. 20 IP × 99 chiến dịch); lô lỗi thì thử lại từng IP để IP hỏng không kéo theo IP khác
      const jobs = want.map((ip) => ({ ip, rows: rowsOf(ip) })).filter((j) => j.rows.length);
      const ok = (j) => { afterRemoved(db, j.ip, j.rows.map((r) => r.campaign_id), by); done++; camps += j.rows.length; };
      const one = async (j) => { try { await removeIpBlocksInAds(j.rows); ok(j); } catch (e) { errs.push(`${j.ip}: ${short(e.message).slice(0, 160)}`); } };
      for (let i = 0; i < jobs.length;) {
        const batch = []; let n = 0;
        while (i < jobs.length && (!batch.length || n + jobs[i].rows.length <= 2000)) { batch.push(jobs[i]); n += jobs[i].rows.length; i++; }
        if (batch.length === 1) { await one(batch[0]); continue; }
        try { await removeIpBlocksInAds(batch.flatMap((j) => j.rows)); batch.forEach(ok); }
        catch { for (const j of batch) await one(j); }
      }
      try { await refresh(); } catch { /* giữ ảnh chụp cũ */ }
      if (!done && !errs.length) return { ok: false, message: 'Các IP này không còn bị chặn trên Google Ads' };
      return { ok: done > 0, done, message: `${done ? `Đã bỏ chặn ${done} IP (${camps} lượt chiến dịch) trên Google Ads.` : 'Chưa bỏ chặn được IP nào.'}${errs.length ? ` Lỗi: ${errs.slice(0, 3).join(' | ')}` : ''}${cut}` };
    }
    if (m === 'none') return { ok: false, message: 'Chưa kết nối Google Ads — vào Cài đặt → Google Ads' };
    if (m === 'script_old') return { ok: false, message: `Cần dán lại Google Ads Script bản mới (bản ${UNBLOCK_SCRIPT_VERSION}) ở Cài đặt → Google Ads để bỏ chặn IP` };
    const has = db.prepare("SELECT 1 FROM ip_unblock_queue WHERE ip = ? AND COALESCE(campaign_id, '') = ? AND status = 'queued'");
    const ins = db.prepare("INSERT INTO ip_unblock_queue (ip, campaign_id, status, by, prev, created_at) VALUES (?,?,'queued',?,?,?)");
    const flagOf = db.prepare('SELECT status FROM ip_flags WHERE ip = ?');
    let n = 0;
    for (const ip of want) {
      if (!rowsOf(ip).length || has.get(ip, cid || '')) continue;
      ins.run(ip, cid, String(by || '').slice(0, 80), flagOf.get(ip)?.status || null, Date.now()); n++;
      // gỡ mọi chiến dịch → chuyển "Bỏ qua" ngay để Script không chặn lại IP đang chờ đẩy
      if (!cid) db.prepare("UPDATE ip_flags SET status = 'rejected', decided_at = ?, push_result = ? WHERE ip = ?").run(Date.now(), 'Đang chờ Google Ads Script bỏ chặn', ip);
    }
    if (!n) return { ok: false, message: 'Các IP này không còn bị chặn hoặc đã chờ bỏ chặn' };
    return { ok: true, queued: n, message: `Đã xếp ${n} IP chờ bỏ chặn — Google Ads Script sẽ gỡ trong lần chạy tới (tối đa 1 giờ; nhiều IP thì có thể cần 2–3 lần chạy).${cut}` };
  }

  // Huỷ lệnh bỏ chặn đang chờ Script
  function cancel(id) {
    const r = db.prepare("SELECT * FROM ip_unblock_queue WHERE id = ? AND status = 'queued'").get(Number(id));
    if (!r) return { ok: false, message: 'Không tìm thấy lệnh đang chờ' };
    db.prepare("UPDATE ip_unblock_queue SET status = 'cancelled', done_at = ? WHERE id = ?").run(Date.now(), r.id);
    // trả IP về trạng thái trước khi bấm bỏ chặn (IP vẫn đang bị chặn trên Google Ads)
    if (!r.campaign_id && r.prev && r.prev !== 'rejected') db.prepare("UPDATE ip_flags SET status = ?, push_result = 'Đã huỷ bỏ chặn — IP vẫn đang bị chặn' WHERE ip = ? AND status = 'rejected'").run(r.prev === 'approved' || r.prev === 'push_failed' ? 'pushed' : r.prev, r.ip);
    return { ok: true, message: `Đã huỷ bỏ chặn ${r.ip === '*' ? 'tất cả IP' : r.ip}` };
  }

  // 🗑 Bỏ chặn TẤT CẢ IP (mọi chiến dịch, hoặc 1 chiến dịch) — không giới hạn số IP, không cần chọn từng IP
  async function unblockAll({ campaignId = null, by = '' } = {}) {
    const cid = campaignId ? String(campaignId).replace(/\D/g, '') : null, m = mode();
    if (m === 'none') return { ok: false, message: 'Chưa kết nối Google Ads — vào Cài đặt → Google Ads' };
    if (m === 'api') {
      try { await refresh(); } catch { /* dùng ảnh chụp cũ */ }
      const rows = cid ? db.prepare('SELECT * FROM ads_ip_blocks WHERE campaign_id = ?').all(cid) : db.prepare('SELECT * FROM ads_ip_blocks').all();
      if (!rows.length) return { ok: false, message: 'Không còn IP nào bị chặn' };
      let done = 0; const errs = [], ok = new Map();
      const mark = (list) => { for (const r of list) { (ok.get(r.ip) || ok.set(r.ip, []).get(r.ip)).push(r.campaign_id); done++; } };
      for (let i = 0; i < rows.length; i += 2000) {
        const batch = rows.slice(i, i + 2000);
        try { await removeIpBlocksInAds(batch); mark(batch); }
        catch { // lô lỗi → thử lại theo từng IP để IP hỏng không kéo theo IP khác
          const g = new Map(); for (const r of batch) (g.get(r.ip) || g.set(r.ip, []).get(r.ip)).push(r);
          for (const [ip, list] of g) { try { await removeIpBlocksInAds(list); mark(list); } catch (e) { errs.push(`${ip}: ${short(e.message).slice(0, 160)}`); } }
        }
      }
      for (const [ip, camps] of ok) afterRemoved(db, ip, camps, by);
      try { await refresh(); } catch { /* giữ ảnh chụp cũ */ }
      return { ok: done > 0, done, message: `Đã bỏ chặn ${n0(ok.size)} IP (${n0(done)} lượt chiến dịch) trên Google Ads.${errs.length ? ` Lỗi: ${errs.slice(0, 3).join(' | ')}` : ''}` };
    }
    if (scriptVer() < UNBLOCK_ALL_VERSION) return { ok: false, message: `Cần dán lại Google Ads Script bản mới (bản ${UNBLOCK_ALL_VERSION}) ở Cài đặt → Google Ads để bỏ chặn tất cả IP` };
    if (db.prepare("SELECT 1 FROM ip_unblock_queue WHERE ip = '*' AND COALESCE(campaign_id, '') = ? AND status = 'queued'").get(cid || '')) return { ok: false, message: 'Lệnh bỏ chặn tất cả đang chờ Script chạy' };
    const { total, ips } = cid ? db.prepare('SELECT COUNT(*) total, COUNT(DISTINCT ip) ips FROM ads_ip_blocks WHERE campaign_id = ?').get(cid) : db.prepare('SELECT COUNT(*) total, COUNT(DISTINCT ip) ips FROM ads_ip_blocks').get();
    if (!total) return { ok: false, message: 'Không còn IP nào bị chặn' };
    // lệnh lẻ cùng phạm vi đang chờ → không cần nữa
    if (!cid) db.prepare("UPDATE ip_unblock_queue SET status = 'cancelled', result = 'Gộp vào lệnh bỏ chặn tất cả', done_at = ? WHERE status = 'queued' AND ip != '*'").run(Date.now());
    db.prepare("INSERT INTO ip_unblock_queue (ip, campaign_id, status, by, created_at) VALUES ('*', ?, 'queued', ?, ?)").run(cid, String(by || '').slice(0, 80), Date.now());
    return { ok: true, queued: total, message: `Đã ra lệnh bỏ chặn tất cả ${n0(ips)} IP${cid ? ' ở chiến dịch này' : ` trên mọi chiến dịch (${n0(total)} lượt chiến dịch)`} — Google Ads Script sẽ gỡ trong lần chạy tới (tối đa 1 giờ; mỗi lần chạy gỡ được hàng chục nghìn IP, nếu chưa hết sẽ tự làm tiếp lần sau).` };
  }

  // Google Ads API: trước khi chặn IP mới, gỡ IP cũ nếu chiến dịch đã đủ 500
  async function rotateFor(ips) {
    if (mode() !== 'api' || !rotateOn(settings)) return { removed: 0 };
    try { await refresh(); } catch { /* dùng ảnh chụp cũ */ }
    const p = planRotation(db, ips);
    if (!p.remove.length) return { removed: 0, ok: p.ok };
    const r = await unblock({ ips: p.remove, by: ROTATE_BY });
    return { removed: r.done || 0, ok: p.ok };
  }

  function setRotate(on) {
    settings.set({ ipRotate: on ? '1' : '0' });
    return { ok: true, on: !!on, message: on ? 'Đã bật tự xoay vòng' : 'Đã tắt tự xoay vòng' };
  }

  return { list, refresh, unblock, unblockAll, cancel, mode, rotateFor, setRotate };
}
