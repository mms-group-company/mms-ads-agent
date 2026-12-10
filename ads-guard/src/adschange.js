// Nhật ký thay đổi ngân sách / trạng thái chiến dịch Google Ads.
// begin(): ghi TRƯỚC khi gửi lệnh (giá trị cũ → mới, ai, vì sao, qua API hay Script). end(): cập nhật SAU khi có kết quả.
// Lệnh gửi rồi mà máy chủ tắt giữa chừng thì dòng vẫn ở 'pending' → biết để kiểm tra tay trên Google Ads.
import { tenantStore } from './config.js';

const j = (v) => (v === undefined || v === null ? null : typeof v === 'string' ? v : JSON.stringify(v));

export function makeAdsChangeLog(db) {
  const ins = db.prepare(`INSERT INTO ads_change_log (kind, campaign_id, campaign_name, before, after, via, by, reason, ref, status, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,'pending',?)`);
  const upd = db.prepare('UPDATE ads_change_log SET status = ?, result = ?, after = COALESCE(?, after), campaign_name = COALESCE(campaign_name, ?), done_at = ? WHERE id = ? AND status = \'pending\'');
  function begin({ kind, campaignId = '', campaignName = null, before = null, after = null, via = 'api', by = '', reason = '', ref = null }, now = Date.now()) {
    return Number(ins.run(String(kind), String(campaignId || ''), campaignName, j(before), j(after), via, String(by || '').slice(0, 120), String(reason || '').slice(0, 500), ref, now).lastInsertRowid);
  }
  function end(id, { ok, message = '', after = null, campaignName = null } = {}, now = Date.now()) {
    if (!id) return;
    upd.run(ok ? 'done' : 'failed', String(message || '').slice(0, 500), j(after), campaignName, now, id);
  }
  function list({ limit = 100, campaignId = '' } = {}) {
    const rows = campaignId
      ? db.prepare('SELECT * FROM ads_change_log WHERE campaign_id = ? ORDER BY id DESC LIMIT ?').all(String(campaignId), limit)
      : db.prepare('SELECT * FROM ads_change_log ORDER BY id DESC LIMIT ?').all(limit);
    const parse = (v) => { try { return JSON.parse(v); } catch { return v; } };
    return rows.map((r) => ({ ...r, before: parse(r.before), after: parse(r.after) }));
  }
  return { begin, end, list };
}

// google.js gọi qua đây: nhật ký của đúng khách hàng đang xử lý (tenantStore), cùng người / lý do do nơi gọi đặt
export const changeLog = () => tenantStore.getStore()?.changeLog || null;
export const changeActor = () => tenantStore.getStore()?.actor || {};
// Đặt "ai / vì sao" cho các lệnh Google Ads bên trong fn (giữ nguyên ngữ cảnh khách hàng)
export function withActor(actor, fn) {
  const s = tenantStore.getStore();
  if (!s) return fn();
  return tenantStore.run({ ...s, actor: { ...(s.actor || {}), ...actor } }, fn);
}
