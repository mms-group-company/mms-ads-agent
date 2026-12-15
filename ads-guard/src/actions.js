// Hành động dùng chung cho web, Telegram và tự động: duyệt/bỏ qua IP, đẩy phủ định.
import { enabled } from './config.js';
import { excludeIpInAds, addCampaignNegatives } from './google.js';
import { queueNegatives } from './terms.js';

export function makeActions({ db, adsScript, ipBlocks = null }) {
  const getFlag = (ip) => db.prepare('SELECT * FROM ip_flags WHERE ip = ?').get(ip);
  const setFlag = (ip, status, note) => db.prepare('UPDATE ip_flags SET status=?, decided_at=?, push_result=? WHERE ip=?').run(status, Date.now(), note, ip);

  async function pushIp(ip) {
    if (!enabled.ads) {
      const viaScript = adsScript.status().connected;
      const note = viaScript ? 'Đang chờ Google Ads Script chặn (tối đa 1 giờ)' : 'Chưa kết nối Google Ads — vào Cài đặt để kết nối, hoặc thêm IP thủ công';
      setFlag(ip, 'approved', note);
      return { ok: true, status: 'approved', message: viaScript ? `Đã duyệt. Google Ads Script sẽ chặn ${ip} trong lần chạy tới (tối đa 1 giờ).` : `Đã duyệt. ${note}.` };
    }
    try {
      // chiến dịch đã đủ 500 IP → tự gỡ IP cũ không còn click (nếu đang bật tự xoay vòng)
      if (ipBlocks) await ipBlocks.rotateFor([ip]).catch((e) => console.error('[rotate]', e.message));
      const r = await excludeIpInAds(ip);
      setFlag(ip, r.ok ? 'pushed' : 'push_failed', r.message);
      return { ok: r.ok, status: r.ok ? 'pushed' : 'push_failed', message: r.message };
    } catch (e) {
      setFlag(ip, 'push_failed', e.message);
      return { ok: false, status: 'push_failed', message: e.message };
    }
  }

  // action: approve | reject | reset
  async function decideFlag(ip, action, by = '') {
    const f = getFlag(ip);
    if (by) { try { db.prepare('UPDATE ip_flags SET decided_by = ? WHERE ip = ?').run(String(by).slice(0, 80), ip); } catch { /* cột chưa có */ } }
    if (!f) return { ok: false, status: null, message: 'Không tìm thấy IP' };
    if (action === 'reject' || action === 'reset') {
      const st = action === 'reject' ? 'rejected' : 'pending';
      db.prepare('UPDATE ip_flags SET status = ?, decided_at = ? WHERE ip = ?').run(st, Date.now(), ip);
      return { ok: true, status: st, message: action === 'reject' ? `Đã bỏ qua ${ip}` : `Đưa ${ip} về chờ duyệt` };
    }
    if (f.status === 'pushed') return { ok: true, status: 'pushed', message: `${ip} đã được chặn trước đó` };
    return pushIp(ip);
  }

  // Đẩy các IP được hệ thống tự duyệt (khi đang dùng Google Ads API)
  async function pushAutoApproved() {
    if (!enabled.ads) return;
    const rows = db.prepare("SELECT ip FROM ip_flags WHERE status = 'approved' AND auto = 1").all();
    for (const r of rows) await pushIp(r.ip);
  }

  async function addNegatives(items) {
    const n = queueNegatives(db, items);
    const r = enabled.ads ? await pushNegatives() : null;
    const pending = db.prepare("SELECT COUNT(*) n FROM neg_queue WHERE status = 'approved'").get().n;
    const msg = !enabled.ads ? (adsScript.status().connected ? `Đã duyệt ${n} từ. Google Ads Script sẽ thêm trong lần chạy tới (tối đa 1 giờ).` : `Đã duyệt ${n} từ (${pending} chờ). Chưa kết nối Google Ads để tự thêm.`)
      : r && r.fail ? `Đã thêm ${r.ok} từ khóa phủ định vào Google Ads, ${r.fail} từ lỗi: ${r.error || 'không rõ'}` : `Đã thêm ${n} từ khóa phủ định vào Google Ads`;
    return { added: n, pushed: r ? r.ok : 0, failed: r ? r.fail : 0, message: msg };
  }

  async function pushNegatives() {
    if (!enabled.ads) return null;
    const rows = db.prepare("SELECT * FROM neg_queue WHERE status = 'approved' LIMIT 200").all();
    if (!rows.length) return { ok: 0, fail: 0 };
    const up = db.prepare('UPDATE neg_queue SET status = ?, result = ?, done_at = ? WHERE id = ?');
    try {
      const res = await addCampaignNegatives(rows);
      rows.forEach((r, i) => up.run(res[i].ok ? 'pushed' : 'push_failed', res[i].message, Date.now(), r.id));
      const bad = res.filter((x) => !x.ok);
      return { ok: res.length - bad.length, fail: bad.length, error: bad[0]?.message };
    } catch (e) {
      rows.forEach((r) => up.run('push_failed', e.message, Date.now(), r.id));
      return { ok: 0, fail: rows.length, error: e.message };
    }
  }

  return { decideFlag, pushAutoApproved, addNegatives, pushNegatives };
}
