// 🚫 IP đang bị loại trừ trên Google Ads: xem toàn bộ (kể cả IP thêm tay / do công cụ khác thêm) và BỎ CHẶN.
// - Google Ads API: đọc + gỡ trực tiếp.
// - Google Ads Script (bản ≥ 11): Script gửi danh sách mỗi giờ; lệnh bỏ chặn xếp hàng chờ, Script làm trong lần chạy tới.
// Bỏ chặn hết các chiến dịch → IP chuyển sang "Bỏ qua" để hệ thống không tự đề xuất chặn lại (bấm "Xem xét lại" nếu muốn).
import { enabled } from './config.js';
import { listIpBlocksInAds, removeIpBlocksInAds } from './google.js';
import { normalizeIp, makeCidrMatcher } from './fraud.js';

export const UNBLOCK_SCRIPT_VERSION = 11;
const D = 86400_000, MAX_IPS = 2000;
const AD = '(gclid IS NOT NULL OR gbraid IS NOT NULL OR wbraid IS NOT NULL)';
const short = (m) => String(m || '').replace(/\s+/g, ' ').slice(0, 300);

// Lưu ảnh chụp mới nhất (thay toàn bộ) — dùng chung cho API và Script
export function saveIpBlocks(db, settings, rows, source, sig = '') {
  const now = Date.now(), list = (Array.isArray(rows) ? rows : []).slice(0, 100_000);
  const ins = db.prepare('INSERT OR REPLACE INTO ads_ip_blocks (campaign_id, campaign_name, channel, status, ip, criterion_id, seen_at) VALUES (?,?,?,?,?,?,?)');
  db.exec('BEGIN');
  try {
    db.exec('DELETE FROM ads_ip_blocks');
    for (const r of list) {
      const ip = normalizeIp(r?.ip), cid = String(r?.campaign_id ?? '').replace(/\D/g, ''), crit = String(r?.criterion_id ?? '').replace(/\D/g, '');
      if (!ip || !cid || !crit || ip.length > 60) continue;
      ins.run(cid, String(r.campaign_name || '').slice(0, 200), String(r.channel || '').slice(0, 30), String(r.status || '').slice(0, 20), ip, crit, now);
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
  if (!left) db.prepare("UPDATE ip_flags SET status = 'rejected', decided_at = ?, push_result = ? WHERE ip = ?")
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
    up.run(r.ok ? 'done' : 'failed', short(r.message), Date.now(), row.id); n++;
    const removed = (Array.isArray(r.removed) ? r.removed : []).map((x) => String(x).replace(/\D/g, '')).filter(Boolean);
    if (removed.length) afterRemoved(db, row.ip, removed, row.by);
  }
  return n;
}

export function queuedUnblocks(db) {
  return db.prepare("SELECT id, ip, campaign_id FROM ip_unblock_queue WHERE status = 'queued' ORDER BY id LIMIT 500").all()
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
    for (const q of db.prepare("SELECT ip, campaign_id FROM ip_unblock_queue WHERE status = 'queued'").all()) pend.set(q.ip, q.campaign_id || 'all');
    const ips = [...by.values()].map((o) => {
      let n = 0, last = null;
      if (o.kind === 'range') { let m = null; try { m = makeCidrMatcher([o.ip]); } catch { /* dải lạ */ } if (m) for (const c of clicks) if (m(c.ip)) { n += c.n; last = Math.max(last || 0, c.last); } }
      else { const c = exact.get(o.ip); if (c) { n = c.n; last = c.last; } }
      const f = flags.get(o.ip);
      // Ads Guard chặn = IP có trong danh sách đề xuất và đã được đẩy (hoặc đang chờ đẩy); còn lại = thêm tay / công cụ khác
      const ours = f && ['pushed', 'approved', 'push_failed'].includes(f.status);
      return { ...o, adClicks30: n, lastAdClick: last, by: ours ? 'adsguard' : 'other', score: ours ? f.score : null, blockedAt: ours ? f.decided_at : null, pending: pend.get(o.ip) || null };
    }).sort((a, b) => b.campaigns.length - a.campaigns.length || (a.lastAdClick || 0) - (b.lastAdClick || 0) || a.ip.localeCompare(b.ip));
    const queue = db.prepare('SELECT id, ip, campaign_id, status, result, by, created_at, done_at FROM ip_unblock_queue ORDER BY id DESC LIMIT 30').all();
    return { mode: mode(), scriptVersion: scriptVer(), need: UNBLOCK_SCRIPT_VERSION, at: Number(settings.get('_ipBlocksAt') || 0) || null, source: settings.get('_ipBlocksSrc') || null,
      limit: 500, campaigns: [...camps.values()].sort((a, b) => b.n - a.n), ips, total: rows.length, queue };
  }

  // ips: danh sách IP / dải; campaignId: chỉ gỡ ở 1 chiến dịch (bỏ trống = mọi chiến dịch)
  async function unblock({ ips, campaignId = null, by = '' } = {}) {
    const all = [...new Set((Array.isArray(ips) ? ips : []).map((x) => normalizeIp(x)).filter((x) => x && x.length <= 60))];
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
    return { ok: true, message: `Đã huỷ bỏ chặn ${r.ip}` };
  }

  return { list, refresh, unblock, cancel, mode };
}
