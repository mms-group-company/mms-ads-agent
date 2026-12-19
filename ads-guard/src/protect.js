// 🛡 Bảo vệ nâng cao (đợt 6):
//  1. Chặn theo ĐỐI TƯỢNG: thiết bị bị nghi click ảo → t.js đánh dấu vào danh sách "Ads Guard - Click ảo" (Google), sự kiện AgFraud (Meta / TikTok)
//     → loại trừ khỏi chiến dịch. Vượt giới hạn 500 IP và xử lý được 4G đổi IP liên tục.
//  2. Bảo vệ Performance Max / YouTube: loại trừ IP CẤP TÀI KHOẢN (tối đa 500, ưu tiên IP mới nhất).
//  3. Dữ liệu chuyển đổi sạch: chặn mã chuyển đổi bắn từ thiết bị nghi ảo (Pixel Guard) + RÚT LẠI chuyển đổi đã gửi khi lead hoá ra rác.
//  4. Hồ sơ đòi Google hoàn tiền click ảo (CSV + nội dung gửi).
//  5. IP tự hết hạn sau N ngày + bộ cấu hình mẫu theo ngành.
import { config, enabled } from './config.js';
import { ROTATE_BY, EXPIRE_BY } from './ipblocks.js';
import * as g from './google.js';
import { OTHER_AD_SQL, PAID_SQL, evaluateIp, FRAUD_SIGNALS, parseFraudRules, validateFraudRules, validIp, paidClick, fpReliable, CLICK_KEY, FLAG_JOIN, BAD_SQL } from './fraud.js';
import { ipScoped } from './scope.js';
import { isProxyIp } from './clientip.js';
import { repairEdgeData } from './edgerepair.js';
import { clickMoney } from './wasted.js';
import { channelOf, CHANNEL } from './channels.js';

const DAY = 86400_000;
export const FRAUD_LIST = 'Ads Guard - Click ảo';
export { EXPIRE_BY };
export const ACCOUNT_LIMIT = 500;
// Nhịp gọi Google Ads của vòng bảo vệ (10 phút / lần): chỉ gọi khi có việc, còn lại đối chiếu định kỳ — tiết kiệm hạn mức P0
export const ACCOUNT_RECHECK_MS = 6 * 3600_000;   // không có IP mới cần thêm / gỡ → 6 giờ mới đọc lại danh sách IP trên Google 1 lần
export const ACCOUNT_REJECT_MS = 24 * 3600_000;   // IP Google từ chối → 24 giờ sau mới gửi lại (trước đây gửi lại mỗi 10 phút)
export const AUDIENCE_RECHECK_MS = 6 * 3600_000;  // đối chiếu danh sách đối tượng "click ảo" với chiến dịch
export const AUDIENCE_RETRY_MS = 3600_000;        // lần trước lỗi → 1 giờ sau thử lại
// Dạng chuẩn để so IP với dạng Google trả về: bỏ ::ffff:, chữ thường, IPv6 viết gọn, bỏ /32 (v4) và /128 (v6)
export function canonIp(ip) {
  let s = String(ip || '').trim().toLowerCase();
  if (s.startsWith('::ffff:') && s.includes('.')) s = s.slice(7);
  let [addr, bits] = s.split('/');
  if (addr.includes(':')) { try { addr = new URL(`http://[${addr}]`).hostname.slice(1, -1); } catch { /* giữ nguyên */ } if (bits === '128') bits = undefined; }
  else if (bits === '32') bits = undefined;
  return bits === undefined ? addr : `${addr}/${bits}`;
}
const AD = '(s.gclid IS NOT NULL OR s.gbraid IS NOT NULL OR s.wbraid IS NOT NULL)';
const DEF = { audience: true, aw: '', awLoad: false, meta: false, tiktok: false, guard: true, account: true, retract: true, expiryDays: 0, sharedExpiryDays: 3, preset: '' };

// Bộ cấu hình mẫu theo ngành: ngưỡng nghi ngờ, ngưỡng tự chặn, chặn cả dải IP, số ngày IP tự hết hạn
export const PRESETS = {
  default: { label: 'Mặc định', threshold: 60, auto: 0, ranges: true, expiry: 0, why: 'Cân bằng: Sếp duyệt từng IP, không tự gỡ.' },
  health: { label: 'Nha khoa / Thẩm mỹ / Phòng khám', threshold: 50, auto: 85, ranges: true, expiry: 60, why: 'Giá click cao, đối thủ hay click phá → nghi sớm hơn, tự chặn IP rất xấu, giữ chặn 60 ngày.' },
  realestate: { label: 'Bất động sản', threshold: 55, auto: 85, ranges: true, expiry: 45, why: 'Cạnh tranh gay gắt, môi giới hay click dò giá → tự chặn IP rất xấu.' },
  finance: { label: 'Luật / Tài chính / Bảo hiểm', threshold: 55, auto: 90, ranges: true, expiry: 60, why: 'Click rất đắt → nghi sớm, nhưng chỉ tự chặn khi gần như chắc chắn.' },
  beauty: { label: 'Spa / Làm đẹp / Giáo dục', threshold: 60, auto: 90, ranges: true, expiry: 30, why: 'Khách xem nhiều lần trước khi đặt lịch → không nghi quá sớm, gỡ chặn sau 30 ngày.' },
  shop: { label: 'Bán hàng online', threshold: 65, auto: 95, ranges: false, expiry: 30, why: 'Nhiều khách thật dùng 4G chung dải IP → không chặn cả dải, chỉ tự chặn khi rất chắc.' },
  local: { label: 'Dịch vụ tại nhà (sửa chữa, vận chuyển, cứu hộ)', threshold: 60, auto: 90, ranges: false, expiry: 30, why: 'Khách gấp hay bấm lại nhiều lần từ 4G → không chặn cả dải IP.' },
};

// Ô CSV: ô bắt đầu bằng = + - @ (không phải số) thêm ' để Excel / Sheets không hiểu là công thức
// (lý do "+30 …" luôn bắt đầu bằng +; gclid lấy nguyên từ link nên khách truy cập đặt được "=HYPERLINK(…)")
const csvCell = (v) => { let x = String(v ?? ''); if (/^[=+\-@\t\r]/.test(x) && !/^-?\d+(\.\d+)?$/.test(x)) x = "'" + x; return `"${x.replace(/"/g, '""')}"`; };

export function makeProtect({ db, settings, ipBlocks, adsScript, notify = null }) {
  db.exec(`CREATE TABLE IF NOT EXISTS fraud_marks (vid TEXT PRIMARY KEY, at INTEGER, reason TEXT);
    CREATE TABLE IF NOT EXISTS acct_ip_ours (ip TEXT PRIMARY KEY, id TEXT, added_at INTEGER);
    CREATE TABLE IF NOT EXISTS acct_ip_rejected (ip TEXT PRIMARY KEY, at INTEGER);`);
  const cols = db.prepare('PRAGMA table_info(conversions)').all().map((c) => c.name);
  if (!cols.includes('retract')) db.exec('ALTER TABLE conversions ADD COLUMN retract INTEGER DEFAULT 0'); // 1 chờ rút · 2 đã rút · -1 lỗi
  if (!cols.includes('retract_error')) db.exec('ALTER TABLE conversions ADD COLUMN retract_error TEXT');
  if (!cols.includes('retract_at')) db.exec('ALTER TABLE conversions ADD COLUMN retract_at INTEGER');

  function cfg() { let c = {}; try { c = JSON.parse(settings.get('protect') || '{}'); } catch { c = {}; } return { ...DEF, ...c }; }
  function save(b = {}) {
    const c = cfg(), out = { ...c };
    for (const k of ['audience', 'awLoad', 'meta', 'tiktok', 'guard', 'account', 'retract']) if (k in b) out[k] = !!b[k];
    if ('aw' in b) {
      const aw = String(b.aw || '').trim().toUpperCase();
      if (aw && !/^AW-\d{6,12}$/.test(aw)) throw new Error('Mã thẻ Google Ads phải dạng AW-123456789 (Google Ads → Mục tiêu → Chuyển đổi → Thẻ Google)');
      out.aw = aw;
    }
    if ('sharedExpiryDays' in b) { const n = Number(b.sharedExpiryDays); if (!Number.isInteger(n) || n < 0 || n > 90) throw new Error('Số ngày gỡ chặn IP dùng chung phải từ 0 (không tự gỡ) đến 90'); out.sharedExpiryDays = n; }
    if ('expiryDays' in b) { const n = Number(b.expiryDays); if (!Number.isInteger(n) || n < 0 || n > 365) throw new Error('Số ngày phải từ 0 (không tự gỡ) đến 365'); out.expiryDays = n; }
    settings.set({ protect: JSON.stringify(out), _acctIpsCheckAt: '0', _fraudListCheckAt: '0' }); // đổi cài đặt → vòng sau đối chiếu ngay
    return out;
  }
  function applyPreset(key) {
    const p = PRESETS[key]; if (!p) throw new Error('Không có mẫu này');
    settings.set({ fraudThreshold: String(p.threshold), autoApproveScore: String(p.auto), blockRanges: p.ranges ? '1' : '0' });
    save({ expiryDays: p.expiry });
    const c = cfg(); c.preset = key; settings.set({ protect: JSON.stringify(c) });
    return { ok: true, message: `Đã áp dụng mẫu "${p.label}": nghi ngờ từ ${p.threshold} điểm, ${p.auto ? `tự chặn từ ${p.auto} điểm` : 'không tự chặn'}, ${p.ranges ? 'có' : 'không'} chặn cả dải IP, ${p.expiry ? `IP tự hết hạn sau ${p.expiry} ngày` : 'không tự gỡ IP'}.` };
  }

  // ---- 1. Phán quyết cho t.js: thiết bị này có bị nghi click ảo không (chỉ trả có / không) ----
  const thr = () => config.fraudThreshold;
  function verdict({ vid, fp, ip, ua = '' }, now = Date.now()) {
    if (ip && config.whitelistIps?.has?.(ip)) return { b: 0 };
    // khách thật (đã để lại lead tốt / đã mua) không bao giờ bị đánh dấu
    if (vid && db.prepare("SELECT 1 FROM leads WHERE visitor_id = ? AND (status IN ('won','contacted') OR quality = 'ok') LIMIT 1").get(String(vid))) return { b: 0 };
    let why = null;
    // IP dùng chung (4G / wifi công ty): IP bị chặn không có nghĩa mọi thiết bị trên đó là click ảo
    if (ip && !isProxyIp(ip) && db.prepare("SELECT 1 FROM ip_flags WHERE ip = ? AND status IN ('approved','pushed','push_failed') AND COALESCE(shared, 0) = 0 LIMIT 1").get(ip)) why = 'IP bị chặn';
    else if (vid && db.prepare(`SELECT 1 FROM sessions s WHERE s.visitor_id = ? AND s.started_at >= ? AND s.fraud_score >= ? AND (${AD} OR ${OTHER_AD_SQL('s.')}) LIMIT 1`).get(String(vid), now - 30 * DAY, thr())) why = 'Thiết bị có click ảo';
    // dấu vân tay chỉ tính khi đủ riêng (iPhone cùng đời / máy phổ biến trùng dấu vân tay → đánh dấu oan cả loạt khách thật)
    else if (fp && fpReliable(db, String(fp), String(ua || ''), now) && db.prepare(`SELECT 1 FROM sessions s JOIN ip_flags f ON f.ip = s.ip WHERE s.fingerprint = ? AND s.started_at >= ? AND f.status IN ('approved','pushed') AND COALESCE(f.shared, 0) = 0 LIMIT 1`).get(String(fp), now - 30 * DAY)) why = 'Thiết bị từng dùng IP bị chặn';
    if (!why) return { b: 0 };
    if (vid) db.prepare('INSERT OR IGNORE INTO fraud_marks (vid, at, reason) VALUES (?,?,?)').run(String(vid).slice(0, 64), now, why);
    return { b: 1 };
  }
  // Cấu hình chèn vào t.js (chỉ khi có bật)
  function trackerConfig() {
    const c = cfg();
    if (!c.audience && !c.guard && !c.meta && !c.tiktok) return null;
    return { a: c.audience ? c.aw : '', l: c.awLoad && c.aw ? 1 : 0, m: c.meta ? 1 : 0, t: c.tiktok ? 1 : 0, g: c.guard ? 1 : 0 };
  }

  // ---- 2. IP cấp tài khoản: IP Ads Guard chặn gần nhất, nhường chỗ cho IP thêm tay ----
  function accountWant() {
    const c = cfg(); if (!c.account) return [];
    const other = Number(settings.get('_acctIpsOther') || 0);
    return db.prepare("SELECT ip FROM ip_flags WHERE status = 'pushed' ORDER BY decided_at DESC LIMIT ?").all(Math.max(0, ACCOUNT_LIMIT - other)).map((r) => r.ip);
  }
  const ours = () => new Set(db.prepare('SELECT ip FROM acct_ip_ours').all().map((r) => canonIp(r.ip)));
  // IP Google đã từ chối trong 24 giờ qua (không gửi lại mỗi vòng)
  const rejected = (now = Date.now()) => new Set(db.prepare('SELECT ip FROM acct_ip_rejected WHERE at > ?').all(now - ACCOUNT_REJECT_MS).map((r) => r.ip));
  // existing: [{ id, ip }] đang có trên tài khoản → { add: [ip], remove: [{ id, ip }] }
  function accountPlan(existing, want = accountWant(), now = Date.now()) {
    const mine = ours(), wantSet = new Set(want.map(canonIp)), have = new Map(existing.map((e) => [canonIp(e.ip), e])), rej = rejected(now);
    const remove = existing.filter((e) => mine.has(canonIp(e.ip)) && !wantSet.has(canonIp(e.ip)));
    let room = ACCOUNT_LIMIT - existing.length + remove.length;
    const add = [];
    for (const ip of want) { if (room <= 0) break; const c = canonIp(ip); if (!have.has(c) && !rej.has(c)) { add.push(ip); room--; } }
    return { add, remove };
  }
  // Theo sổ của Ads Guard đã khớp chưa: mọi IP muốn chặn (trừ IP Google vừa từ chối) đã có, không còn IP của mình cần gỡ
  function accountInSync(want = accountWant(), now = Date.now()) {
    const mine = ours(), rej = rejected(now), w = new Set(want.map(canonIp));
    for (const c of w) if (!mine.has(c) && !rej.has(c)) return false;
    for (const c of mine) if (!w.has(c)) return false;
    return true;
  }
  // Kết quả sau khi thêm/gỡ: present = [{ id, ip }] đang có trên tài khoản; added = [ip] do Ads Guard vừa gửi thêm
  // IP đã gửi mà Google không có → bị từ chối, ghi lại để 24 giờ sau mới thử lại
  function accountReport({ present = [], added = [], removed = [], error = '' }, now = Date.now()) {
    const ins = db.prepare('INSERT OR REPLACE INTO acct_ip_ours (ip, id, added_at) VALUES (?,?,?)'), del = db.prepare('DELETE FROM acct_ip_ours WHERE ip = ?');
    const ids = new Map(present.map((p) => [canonIp(p.ip), String(p.id)]));
    let rej = 0;
    for (const ip of removed) del.run(String(ip));
    for (const ip of added) {
      const c = canonIp(ip);
      if (ids.has(c)) { ins.run(String(ip), ids.get(c), now); db.prepare('DELETE FROM acct_ip_rejected WHERE ip = ?').run(c); }
      else { rej++; db.prepare('INSERT OR REPLACE INTO acct_ip_rejected (ip, at) VALUES (?,?)').run(c, now); }
    }
    for (const r of db.prepare('SELECT ip FROM acct_ip_ours').all()) if (!ids.has(canonIp(r.ip))) del.run(r.ip); // đã bị gỡ tay trên Google Ads
    db.prepare('DELETE FROM acct_ip_rejected WHERE at <= ?').run(now - ACCOUNT_REJECT_MS);
    const mine = ours();
    if (!error && rej) error = `Google Ads không nhận ${rej} IP — sẽ thử lại sau 24 giờ`;
    settings.set({ _acctIpsAt: String(now), _acctIpsCheckAt: String(now), _acctIpsN: String(present.length), _acctIpsOther: String(present.filter((p) => !mine.has(canonIp(p.ip))).length), _acctIpsErr: String(error || '').slice(0, 300) });
    return rej;
  }
  // force: bỏ qua nhịp 6 giờ (đối chiếu ngay). Không có việc + chưa tới hạn đối chiếu → không gọi Google.
  async function syncAccountApi({ force = false, now = Date.now() } = {}) {
    if (!enabled.ads || !cfg().account || ipScoped()) return null; // IP cấp tài khoản ảnh hưởng mọi website trong tài khoản
    const want = accountWant();
    const last = Number(settings.get('_acctIpsCheckAt') || 0);
    if (!force && last && now - last < ACCOUNT_RECHECK_MS && accountInSync(want, now)) return { added: 0, removed: 0, error: '', skipped: true };
    const existing = await g.listAccountIpBlocks();
    const p = accountPlan(existing, want, now);
    let added = [], err = '', present = existing;
    if (p.add.length || p.remove.length) {
      try { await g.mutateAccountIpBlocks({ add: p.add, remove: p.remove.map((r) => r.id) }); added = p.add; } catch (e) { err = e.message; }
      present = await g.listAccountIpBlocks(); // đọc lại chỉ khi vừa thêm / gỡ (lấy mã IP, phát hiện IP bị từ chối)
    }
    const rejectedN = accountReport({ present, added, removed: err ? [] : p.remove.map((r) => r.ip), error: err }, now);
    return { added: added.length - rejectedN, removed: err ? 0 : p.remove.length, rejected: rejectedN, error: err };
  }

  // ---- 1b. Danh sách đối tượng trên Google Ads ----
  function audienceReport({ rn = '', search = 0, display = 0, total = 0, added = 0, error = '' }) {
    settings.set({ _fraudListAt: String(Date.now()), _fraudListRn: String(rn).slice(0, 200), _fraudListSize: String(Math.max(Number(search) || 0, Number(display) || 0)),
      _fraudListCamps: String(Number(total) || 0), _fraudListErr: String(error || '').slice(0, 300) });
    return { ok: true, added };
  }
  async function syncAudienceApi({ force = false, now = Date.now() } = {}) {
    const c = cfg(); if (!enabled.ads || !c.audience || !c.aw) return null;
    const last = Number(settings.get('_fraudListCheckAt') || 0), wait = settings.get('_fraudListErr') ? AUDIENCE_RETRY_MS : AUDIENCE_RECHECK_MS;
    if (!force && last && now - last < wait) return { ok: true, added: 0, skipped: true };
    settings.set({ _fraudListCheckAt: String(now) });
    try {
      let u = await g.findUserList(FRAUD_LIST);
      if (!u) { await g.createUserList(FRAUD_LIST); u = await g.findUserList(FRAUD_LIST); }
      const ex = await g.excludeUserListInCampaigns(u.rn);
      return audienceReport({ rn: u.rn, search: u.search, display: u.display, total: ex.total, added: ex.added });
    } catch (e) { return audienceReport({ error: e.message }); }
  }

  // ---- 3b. Rút lại chuyển đổi đã gửi lên Google Ads khi lead hoá ra rác / phiên click ảo ----
  function markRetractions(now = Date.now()) {
    if (!cfg().retract) return 0;
    return Number(db.prepare(`UPDATE conversions SET retract = 1 WHERE uploaded_to_ads = 1 AND COALESCE(retract, 0) = 0 AND created_at >= ? AND gclid IS NOT NULL AND (
        id IN (SELECT conv_id FROM leads WHERE conv_id IS NOT NULL AND (status = 'junk' OR quality = 'spam'))
        OR handled = 'junk'
        OR session_id IN (SELECT id FROM sessions WHERE fraud_score >= ? AND started_at >= ?))`).run(now - 55 * DAY, thr(), now - 60 * DAY).changes);
  }
  const retractQueue = (limit = 500) => db.prepare('SELECT id, gclid, created_at FROM conversions WHERE retract = 1 ORDER BY created_at LIMIT ?').all(limit);
  async function retractApi() {
    if (!enabled.offlineConversions || !cfg().retract) return null;
    const items = retractQueue(200); if (!items.length) return { done: 0 };
    const up = db.prepare('UPDATE conversions SET retract = ?, retract_error = ?, retract_at = ? WHERE id = ?');
    try {
      const r = await g.retractConversions(items);
      const bad = new Map();
      for (const d of r?.partialFailureError?.details || []) for (const e of d.errors || []) {
        const i = e.location?.fieldPathElements?.find((f) => f.fieldName === 'conversion_adjustments')?.index;
        if (i != null) bad.set(i, e.message || 'Lỗi');
      }
      items.forEach((c, i) => up.run(bad.has(i) ? -1 : 2, bad.get(i) || null, Date.now(), c.id));
      return { done: items.length - bad.size, failed: bad.size };
    } catch (e) { for (const c of items) up.run(-1, String(e.message).slice(0, 300), Date.now(), c.id); return { done: 0, failed: items.length, error: e.message }; }
  }
  // Google Ads Script không tải được "điều chỉnh chuyển đổi" → xuất file theo mẫu của Google để tải lên tay (Mục tiêu → Chuyển đổi → Tải lên)
  function retractCsv() {
    const fmt = (ms) => new Date(ms + 7 * 3600_000).toISOString().replace('T', ' ').slice(0, 19);
    const lines = ['Parameters:TimeZone=Asia/Ho_Chi_Minh', 'Google Click ID,Conversion Name,Conversion Time,Adjustment Time,Adjustment Type,Adjusted Value,Adjusted Value Currency'];
    const name = String(config.offlineConvName || '').replace(/[",\n]/g, ' ');
    for (const c of retractQueue(5000)) lines.push([c.gclid, name, fmt(c.created_at), fmt(Math.max(Date.now() - 60_000, c.created_at + 60_000)), 'RETRACT', '', ''].join(','));
    return lines.join('\n') + '\n';
  }
  function retractDone() { return { ok: true, n: Number(db.prepare('UPDATE conversions SET retract = 2, retract_at = ? WHERE retract = 1').run(Date.now()).changes) }; }

  // ---- 5. IP tự hết hạn: gỡ IP Ads Guard chặn đã quá N ngày và không còn click quảng cáo ----
  // IP dùng chung (4G nhà mạng / wifi công ty): nhà mạng cấp lại IP cho người khác sau vài giờ – vài ngày → chặn lâu là chặn
  // khách thật và chiếm chỗ trong giới hạn 500 IP. Gỡ sau sharedExpiryDays ngày kể từ lần cuối IP còn bị nghi (không chờ "hết
  // click quảng cáo": IP dùng chung lúc nào cũng có khách khác click).
  function expireCandidates(now = Date.now()) {
    const c = cfg(), days = c.expiryDays, sd = c.sharedExpiryDays;
    const base = `f.status = 'pushed' AND COALESCE(f.kind, 'ip') = 'ip'
        AND EXISTS (SELECT 1 FROM ads_ip_blocks b WHERE b.ip = f.ip)
        AND NOT EXISTS (SELECT 1 FROM ip_unblock_queue q WHERE q.ip = f.ip AND q.status = 'queued')`;
    const shared = sd ? db.prepare(`SELECT f.ip FROM ip_flags f WHERE ${base} AND COALESCE(f.shared, 0) > 0
        AND COALESCE(f.decided_at, 0) < ? AND COALESCE(f.last_seen, 0) < ? ORDER BY f.decided_at LIMIT 500`).all(now - sd * DAY, now - sd * DAY).map((r) => r.ip) : [];
    const normal = days ? db.prepare(`SELECT f.ip FROM ip_flags f WHERE ${base} AND COALESCE(f.shared, 0) = 0 AND f.decided_at < ?
        AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.ip = f.ip AND s.started_at >= ? AND ${AD})
      ORDER BY f.decided_at LIMIT 500`).all(now - days * DAY, now - days * DAY).map((r) => r.ip) : [];
    return [...new Set([...shared, ...normal])].slice(0, 500);
  }
  async function expireTick(now = Date.now()) {
    if (!ipBlocks) return { queued: 0 };
    const m = ipBlocks.mode(); if (m !== 'api' && m !== 'script') return { queued: 0 };
    const ips = expireCandidates(now);
    if (!ips.length) return { queued: 0 };
    const r = await ipBlocks.unblock({ ips, by: EXPIRE_BY, durable: true });
    return { queued: r.queued || r.done || 0 };
  }

  // ---- 4. Hồ sơ đòi Google hoàn tiền click ảo ----
  // Mỗi CLICK một dòng (phiên tải lại trang cùng gclid gộp làm 1), click nghi ảo = phiên điểm cao HOẶC thuộc giai đoạn IP bị gắn cờ
  // (trước đây chỉ xét điểm phiên → IP click lặp 10 lần nhưng mỗi lần trông bình thường không có trong hồ sơ, lệch với bảng điều khiển)
  function refundRows(R) {
    return db.prepare(`SELECT s.started_at, s.ip, s.gclid, MAX(s.fraud_score) fraud_score, s.fraud_reasons, s.duration_ms, s.device, s.utm_campaign,
        m.campaign_name, m.keyword, f.reasons ip_reasons FROM sessions s ${FLAG_JOIN()} LEFT JOIN gclid_map m ON m.gclid = s.gclid
      WHERE s.started_at >= ? AND s.started_at <= ? AND ${AD} AND ${BAD_SQL(thr())} GROUP BY ${CLICK_KEY()} ORDER BY s.started_at`).all(R.since, R.until);
  }
  const vnDay = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
  function refund(R) {
    const rows = refundRows(R), d0 = R.from, d1 = R.to;
    const ads = db.prepare('SELECT COALESCE(SUM(clicks),0) clicks, COALESCE(SUM(cost),0) cost, COALESCE(SUM(invalid_clicks),0) inv FROM ads_daily WHERE date >= ? AND date <= ?').get(d0, d1);
    const cpc = ads.clicks ? ads.cost / ads.clicks : 0, ips = new Set(rows.map((r) => r.ip));
    const byDay = new Map(); for (const r of rows) byDay.set(vnDay(r.started_at), (byDay.get(vnDay(r.started_at)) || 0) + 1);
    // Giá click theo chiến dịch-ngày; "extra" = click nghi ảo VƯỢT phần Google đã tự loại (wasted.js) — đó là phần đáng đòi hoàn
    const money = clickMoney(db, rows.map((r) => ({ gclid: r.gclid, t: r.started_at })), { from: d0, to: d1 });
    const est = money.extra, extra = money.extraClicks;
    const text = `Kính gửi Google Ads,\n\nTừ ${d0} đến ${d1}, hệ thống theo dõi trên website của chúng tôi ghi nhận ${rows.length} lượt click quảng cáo có dấu hiệu không hợp lệ `
      + `từ ${ips.size} địa chỉ IP (click lặp lại nhiều lần, thoát ngay không tương tác, trình duyệt tự động, IP trung tâm dữ liệu/VPN, cùng thiết bị đổi nhiều IP). `
      + `Google Ads đã tự loại ${ads.inv} lượt click không hợp lệ trong cùng kỳ. Sau khi trừ phần Google đã tự loại, còn ${extra} lượt click nghi ngờ, chi phí ước tính khoảng ${est.toLocaleString('vi-VN')} đ (theo giá click của từng chiến dịch).\n\n`
      + `Đính kèm danh sách chi tiết (thời gian, IP, GCLID, chiến dịch, từ khóa, lý do). Đề nghị Google điều tra và hoàn tiền các lượt click không hợp lệ.\n\nTrân trọng.`;
    return { from: d0, to: d1, clicks: rows.length, ips: ips.size, googleInvalid: ads.inv, adClicks: ads.clicks, cpc: Math.round(cpc), estCost: est, estRaw: money.raw, extra,
      byDay: [...byDay].map(([d, n]) => ({ d, n })), top: [...rows.reduce((m, r) => m.set(r.ip, (m.get(r.ip) || 0) + 1), new Map())].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([ip, n]) => ({ ip, n })), text };
  }
  function refundCsv(R) {
    const q = csvCell;
    const out = [['Thời gian (giờ VN)', 'IP', 'GCLID', 'Chiến dịch', 'Từ khóa', 'Thiết bị', 'Ở lại (giây)', 'Điểm nghi ngờ', 'Lý do'].map(q).join(',')];
    for (const r of refundRows(R)) {
      let why = ''; try { why = JSON.parse(r.fraud_reasons || '[]').join('; '); } catch { why = ''; }
      if (!why && r.ip_reasons) { try { why = 'IP: ' + JSON.parse(r.ip_reasons).join('; '); } catch { why = ''; } }
      out.push([new Date(r.started_at + 7 * 3600_000).toISOString().replace('T', ' ').slice(0, 19), r.ip, r.gclid, r.campaign_name || r.utm_campaign || '', r.keyword || '', r.device || '', Math.round((r.duration_ms || 0) / 1000), r.fraud_score, why].map(q).join(','));
    }
    return '﻿' + out.join('\n') + '\n';
  }

  // 11. Click ảo theo kênh: Google Ads, Facebook/Instagram, TikTok, Zalo Ads, Cốc Cốc Ads, kênh khác
  const ADV = { facebook_ads: 'Đối tượng tuỳ chỉnh từ sự kiện "AgFraud" của Pixel → loại trừ trong nhóm quảng cáo (bật ở mục Chặn theo đối tượng).',
    tiktok_ads: 'Đối tượng từ sự kiện "AgFraud" của TikTok Pixel → loại trừ trong nhóm quảng cáo (bật ở mục Chặn theo đối tượng).',
    zalo_ads: 'Tải danh sách IP click ảo, gửi kèm khi khiếu nại click không hợp lệ với Zalo Ads; nếu trình quản lý quảng cáo có mục loại trừ IP thì dán vào đó.',
    coccoc_ads: 'Tải danh sách IP click ảo, gửi kèm khi khiếu nại với Cốc Cốc Ads; nếu trình quản lý quảng cáo có mục loại trừ IP thì dán vào đó.',
    other_ads: 'Tải danh sách IP click ảo để khiếu nại / loại trừ trên nền tảng quảng cáo đó.',
    google_ads: 'Ads Guard tự chặn IP, chặn theo đối tượng và chặn IP cấp tài khoản.' };
  // Mỗi click một dòng (gộp phiên tải lại cùng mã click); bad = phiên điểm cao hoặc thuộc giai đoạn IP bị gắn cờ — cùng cách tính với bảng điều khiển.
  // Trước đây lấy đến R.until + 1 ngày (R.until đã là cuối ngày) → đếm lố sang ngày sau khoảng chọn.
  function channelRows(R) {
    const seen = new Set(), out = [];
    for (const r of db.prepare(`SELECT s.id, s.ip, s.gclid, s.gbraid, s.wbraid, s.utm_source, s.utm_medium, s.landing_url, s.referrer, s.fraud_score, s.started_at,
        CASE WHEN ${BAD_SQL(thr())} THEN 1 ELSE 0 END bad FROM sessions s ${FLAG_JOIN()}
      WHERE s.started_at >= ? AND s.started_at <= ? AND (${AD} OR ${OTHER_AD_SQL('s.')}) ORDER BY bad DESC, s.started_at`).all(R.since, R.until)) {
      const ch = channelOf(r); if (ch !== 'google_ads' && !ch.endsWith('_ads')) continue;
      const k = paidClick(r)?.id ?? `sid:${r.id}`; if (seen.has(k)) continue; seen.add(k);
      out.push({ ...r, ch });
    }
    return out;
  }
  function channels(R) {
    const by = new Map(), rows = channelRows(R);
    for (const r of rows) {
      const x = by.get(r.ch) || { channel: r.ch, label: CHANNEL[r.ch] || r.ch, visits: 0, fraud: 0, ips: new Set() };
      x.visits++; if (r.bad) { x.fraud++; x.ips.add(r.ip); }
      by.set(r.ch, x);
    }
    const cpcOf = (ch) => {
      const t = ch === 'google_ads' ? db.prepare('SELECT COALESCE(SUM(cost),0) c, COALESCE(SUM(clicks),0) k FROM ads_daily WHERE date BETWEEN ? AND ?').get(R.from, R.to)
        : (() => { try { return db.prepare('SELECT COALESCE(SUM(spend),0) c, COALESCE(SUM(clicks),0) k FROM channel_daily WHERE channel = ? AND date BETWEEN ? AND ?').get(ch, R.from, R.to); } catch { return { c: 0, k: 0 }; } })();
      return t.k ? t.c / t.k : 0;
    };
    // Google Ads: giá click theo chiến dịch-ngày, trừ phần Google đã tự loại; kênh khác: giá click trung bình kênh
    const gMoney = clickMoney(db, rows.filter((r) => r.ch === 'google_ads' && r.bad && r.gclid).map((r) => ({ gclid: r.gclid, t: r.started_at }))
      .concat(rows.filter((r) => r.ch === 'google_ads' && r.bad && !r.gclid).map((r) => ({ gclid: null, t: r.started_at }))), { from: R.from, to: R.to });
    const items = [...by.values()].map((x) => { const cpc = cpcOf(x.channel); return { channel: x.channel, label: x.label, visits: x.visits, fraud: x.fraud, pct: x.visits ? Math.round(x.fraud / x.visits * 1000) / 10 : 0,
      ips: x.ips.size, cpc: Math.round(cpc), waste: x.channel === 'google_ads' ? gMoney.extra : Math.round(cpc * x.fraud), how: ADV[x.channel] || ADV.other_ads }; }).sort((a, b) => b.visits - a.visits);
    return { from: R.from, to: R.to, items, total: { visits: items.reduce((a, x) => a + x.visits, 0), fraud: items.reduce((a, x) => a + x.fraud, 0), waste: items.reduce((a, x) => a + x.waste, 0) } };
  }
  function channelIpsCsv(ch, R) {
    const m = new Map();
    for (const r of channelRows(R)) if (r.ch === ch && r.bad) { const x = m.get(r.ip) || { n: 0, last: 0, max: 0 }; x.n++; x.last = Math.max(x.last, r.started_at); x.max = Math.max(x.max, r.fraud_score); m.set(r.ip, x); }
    const q = csvCell;
    return '\ufeff' + [['IP', 'Số lượt click nghi ảo', 'Điểm cao nhất', 'Lần cuối (giờ VN)'].map(q).join(','),
      ...[...m].sort((a, b) => b[1].n - a[1].n).map(([ip, x]) => [ip, x.n, x.max, new Date(x.last + 7 * 3600_000).toISOString().replace('T', ' ').slice(0, 16)].map(q).join(','))].join('\n') + '\n';
  }

  function status() {
    const c = cfg(), n = (k) => Number(settings.get(k) || 0);
    const rq = db.prepare('SELECT COALESCE(SUM(retract = 1),0) q, COALESCE(SUM(retract = 2),0) done, COALESCE(SUM(retract = -1),0) err FROM conversions').get();
    const mode = enabled.ads ? 'api' : adsScript?.status().connected ? 'script' : 'none';
    return {
      cfg: c, mode, presets: Object.entries(PRESETS).map(([key, p]) => ({ key, ...p })),
      current: { threshold: config.fraudThreshold, auto: config.autoApproveScore, ranges: config.blockRanges },
      audience: { marked: db.prepare('SELECT COUNT(*) n FROM fraud_marks WHERE at >= ?').get(Date.now() - 540 * DAY).n, marked7: db.prepare('SELECT COUNT(*) n FROM fraud_marks WHERE at >= ?').get(Date.now() - 7 * DAY).n,
        listAt: n('_fraudListAt') || null, size: n('_fraudListSize'), camps: n('_fraudListCamps'), error: settings.get('_fraudListErr') || '', name: FRAUD_LIST },
      account: { at: n('_acctIpsAt') || null, total: n('_acctIpsN'), other: n('_acctIpsOther'), ours: db.prepare('SELECT COUNT(*) n FROM acct_ip_ours').get().n, want: accountWant().length, limit: ACCOUNT_LIMIT, error: settings.get('_acctIpsErr') || '' },
      retract: { queued: rq.q, done: rq.done, failed: rq.err, auto: mode === 'api' && enabled.offlineConversions },
      expiry: { days: c.expiryDays, sharedDays: c.sharedExpiryDays, done30: db.prepare("SELECT COUNT(*) n FROM ip_unblock_queue WHERE by = ? AND status = 'done' AND done_at >= ?").get(EXPIRE_BY, Date.now() - 30 * DAY).n },
    };
  }

  // ---- 6. Điểm click ảo: ngưỡng, tự chặn, từng loại điểm (bật/tắt, số điểm, tham số) + mô phỏng 7 ngày ----
  function scoring() {
    return { threshold: config.fraudThreshold, auto: config.autoApproveScore, ranges: config.blockRanges, rangeMin: config.rangeMin || 3,
      whitelist: [...(config.whitelistIps || [])].join(', '), timezones: (config.expectedTimezones || []).join(', '),
      rules: config.fraudRules || parseFraudRules({}), defaults: parseFraudRules({}),
      signals: FRAUD_SIGNALS.map(({ k, g, label, help, minus, p }) => ({ k, g, label, help, minus: !!minus, params: Object.keys(p || {}) })) };
  }
  const num = (v, lo, hi, what) => { const n = Number(v); if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(`${what} phải là số nguyên từ ${lo} đến ${hi}`); return n; };
  function checkScoring(b = {}) {
    const threshold = num(b.threshold ?? config.fraudThreshold, 20, 100, 'Ngưỡng nghi ngờ');
    const auto = num(b.auto ?? config.autoApproveScore, 0, 100, 'Ngưỡng tự chặn');
    if (auto && auto < 50) throw new Error('Ngưỡng tự chặn phải là 0 (tắt) hoặc từ 50 đến 100');
    if (auto && auto < threshold) throw new Error('Ngưỡng tự chặn phải lớn hơn hoặc bằng ngưỡng nghi ngờ (hoặc 0 = tắt tự chặn)');
    const rangeMin = num(b.rangeMin ?? config.rangeMin ?? 3, 2, 20, 'Số IP để chặn cả dải');
    const rules = b.rules ? validateFraudRules(b.rules) : null;
    // IP không bao giờ chặn (văn phòng, nhân viên) + múi giờ khách mục tiêu — trước nằm ở Cài đặt, nay gom về đây
    let whitelist = null, timezones = null;
    if ('whitelist' in b) {
      whitelist = String(b.whitelist ?? '').slice(0, 5000).split(/[\s,;]+/).filter(Boolean);
      const bad = whitelist.find((ip) => !validIp(ip)); if (bad) throw new Error(`IP không hợp lệ: ${bad.slice(0, 60)}`);
    }
    if ('timezones' in b) timezones = String(b.timezones ?? '').slice(0, 500).split(/[\s,]+/).filter(Boolean);
    return { threshold, auto, ranges: 'ranges' in b ? !!b.ranges : config.blockRanges, rangeMin, rules, whitelist, timezones };
  }
  function saveScoring(b = {}) {
    const x = checkScoring(b);
    settings.set({ fraudThreshold: String(x.threshold), autoApproveScore: String(x.auto), blockRanges: x.ranges ? '1' : '0', rangeMin: String(x.rangeMin),
      ...(x.rules ? { fraudRules: JSON.stringify(x.rules) } : {}),
      ...(x.whitelist ? { whitelistIps: x.whitelist.join(',') } : {}), ...(x.timezones ? { expectedTimezones: x.timezones.join(',') } : {}) });
    const c = cfg(); c.preset = ''; settings.set({ protect: JSON.stringify(c) }); // đã chỉnh tay → không còn đúng mẫu ngành
    return scoring();
  }
  // Chấm lại các IP có click quảng cáo trong N ngày qua bằng bộ điểm đang dùng và bộ điểm mới → cho biết đổi xong sẽ chặn thêm / bớt bao nhiêu
  function preview(b = {}, now = Date.now()) {
    const x = checkScoring(b), days = Math.min(30, Math.max(1, Number(b.days) || 7));
    const R1 = config.fraudRules || parseFraudRules({}), R2 = x.rules ? parseFraudRules(x.rules) : R1;
    const ips = db.prepare(`SELECT ip, MAX(started_at) last FROM sessions WHERE started_at >= ? AND ip IS NOT NULL AND ${PAID_SQL()} GROUP BY ip ORDER BY last DESC LIMIT 3000`).all(now - days * DAY);
    const white = x.whitelist ? new Set(x.whitelist) : config.whitelistIps || new Set();
    const out = { days, ips: ips.length, cur: { flag: 0, auto: 0 }, next: { flag: 0, auto: 0, conv: 0 }, added: 0, removed: 0,
      buckets: [[0, 20], [20, 40], [40, 60], [60, 80], [80, 101]].map(([lo, hi]) => ({ lo, hi: Math.min(hi, 100), n: 0 })), signals: {}, top: [] };
    const thr1 = config.fraudThreshold, auto1 = config.autoApproveScore;
    for (const r of ips) {
      if (white.has(r.ip)) continue;
      const at = r.last + 61_000, a = evaluateIp(db, r.ip, at, R1), e = evaluateIp(db, r.ip, at, R2); if (!e) continue;
      const f1 = !!a && a.score >= thr1, f2 = e.score >= x.threshold;
      if (f1) { out.cur.flag++; if (auto1 && a.score >= auto1) out.cur.auto++; }
      if (f2) { out.next.flag++; if (x.auto && e.score >= x.auto) out.next.auto++; if (e.conv) out.next.conv++; }
      if (f2 && !f1) out.added++; if (f1 && !f2) out.removed++;
      out.buckets.find((bk) => e.score >= bk.lo && e.score < (bk.hi === 100 ? 101 : bk.hi)).n++;
      for (const k of e.hits) out.signals[k] = (out.signals[k] || 0) + 1;
      out.top.push({ ip: r.ip, score: e.score, was: a ? a.score : 0, clicks: e.adClicks, flag: f2, auto: !!x.auto && e.score >= x.auto, conv: e.conv, reasons: e.reasons });
    }
    out.top.sort((p, q) => q.score - p.score); out.top = out.top.slice(0, 30);
    return out;
  }

  // ---- 7. Tỉ lệ chặn nhầm: IP / thiết bị bị đánh dấu click ảo mà SAU ĐÓ vẫn ra khách tiềm năng tốt hoặc đơn chốt ----
  // Đây là cách đo "sai số" trực tiếp nhất: hệ thống nói là ảo, nhưng thực tế là khách thật.
  const GOOD_LEAD = "(l.status = 'won' OR (l.quality = 'ok' AND COALESCE(l.status, '') != 'junk'))";
  function accuracy(days = 30, now = Date.now()) {
    const since = now - days * DAY;
    const ips = db.prepare(`SELECT f.ip, f.status, f.shared, f.first_seen,
        (SELECT COUNT(*) FROM leads l WHERE ${GOOD_LEAD} AND l.created_at >= COALESCE(f.first_seen, 0)
           AND (l.ip = f.ip OR l.session_id IN (SELECT s.id FROM sessions s WHERE s.ip = f.ip AND s.started_at >= COALESCE(f.first_seen, 0)))) leads,
        (SELECT COUNT(*) FROM leads l WHERE l.status = 'won' AND l.created_at >= COALESCE(f.first_seen, 0)
           AND (l.ip = f.ip OR l.session_id IN (SELECT s.id FROM sessions s WHERE s.ip = f.ip AND s.started_at >= COALESCE(f.first_seen, 0)))) won
      FROM ip_flags f WHERE COALESCE(f.kind, 'ip') = 'ip' AND f.status IN ('pending','approved','pushed','push_failed') AND COALESCE(f.first_seen, f.decided_at, 0) >= ?`).all(since);
    const devs = db.prepare(`SELECT m.vid, (SELECT COUNT(*) FROM leads l WHERE l.visitor_id = m.vid AND ${GOOD_LEAD} AND l.created_at >= m.at) leads
      FROM fraud_marks m WHERE m.at >= ?`).all(since);
    const badIps = ips.filter((x) => x.leads > 0), badDevs = devs.filter((x) => x.leads > 0);
    const n = ips.length + devs.length, fp = badIps.length + badDevs.length;
    return {
      days, rate: n ? fp / n : null, alertPct: Number(settings.get('fpAlertPct') || 10),
      ips: { flagged: ips.length, wrong: badIps.length, rate: ips.length ? badIps.length / ips.length : null, shared: badIps.filter((x) => x.shared > 0).length,
        list: badIps.sort((a, b) => b.won - a.won || b.leads - a.leads).slice(0, 10).map((x) => ({ ip: x.ip, status: x.status, shared: x.shared || 0, leads: x.leads, won: x.won })) },
      devices: { marked: devs.length, wrong: badDevs.length, rate: devs.length ? badDevs.length / devs.length : null },
    };
  }
  // Cảnh báo Telegram tối đa 1 lần / 7 ngày khi tỉ lệ chặn nhầm vượt mức (cần ≥ 10 IP / thiết bị để tránh báo nhầm khi ít dữ liệu)
  async function accuracyAlert(now = Date.now()) {
    if (!notify) return null;
    if (now - Number(settings.get('_fpAlertAt') || 0) < 7 * DAY) return null;
    const a = accuracy(30, now), n = a.ips.flagged + a.devices.marked;
    if (n < 10 || a.rate == null || a.rate * 100 <= a.alertPct) return null;
    settings.set({ _fpAlertAt: String(now) });
    const pct = (v) => `${Math.round((v || 0) * 1000) / 10}%`;
    const text = `⚠️ <b>Chống click ảo đang chặn nhầm ${pct(a.rate)}</b> (mức cho phép ${a.alertPct}%) trong 30 ngày\n`
      + `• ${a.ips.wrong}/${a.ips.flagged} IP bị gắn cờ sau đó vẫn ra khách tốt / đơn chốt${a.ips.shared ? ` (${a.ips.shared} IP dùng chung)` : ''}\n`
      + `• ${a.devices.wrong}/${a.devices.marked} thiết bị bị đánh dấu sau đó vẫn ra khách tốt\n`
      + (a.ips.list.length ? `IP nên xem lại: ${a.ips.list.slice(0, 5).map((x) => x.ip).join(', ')}\n` : '')
      + 'Xem trang 🛡 Bảo vệ → "Tỉ lệ chặn nhầm"; cân nhắc nâng ngưỡng hoặc bỏ chặn các IP trên.';
    await notify(text);
    return a;
  }

  async function repairNow() {
    return repairEdgeData(db, { threshold: config.fraudThreshold, ipBlocks }).then((r) => {
      if (r.flags || r.unblock || r.convs || r.marks || r.ipCleared || r.flagsRemoved || r.twinsRemoved) console.log(`[edge] bỏ ${r.flags} cờ IP, gỡ chặn ${r.unblock} IP, trả ${r.convs} chuyển đổi (${r.twins} bản trùng), xoá ${r.marks} dấu thiết bị, xoá IP sai ở ${r.ipCleared} dòng, ${r.flagsRemoved} cờ IP, ${r.twinsRemoved} chuyển đổi sinh đôi`);
      return r;
    });
  }
  async function tick() {
    await repairNow().catch((e) => console.error('[edge]', e.message));
    await ipBlocks?.drain?.().catch((e) => console.error('[unblock]', e.message)); // lệnh bỏ chặn chờ thử lại (Google Ads API)
    markRetractions();
    await retractApi().catch((e) => console.error('[retract]', e.message));
    await expireTick().catch((e) => console.error('[expire]', e.message));
    await syncAccountApi().catch((e) => console.error('[acct-ip]', e.message));
    await syncAudienceApi().catch((e) => console.error('[audience]', e.message));
    await accuracyAlert().catch((e) => console.error('[fp-alert]', e.message));
  }

  return { cfg, save, applyPreset, scoring, saveScoring, preview, verdict, trackerConfig, accountWant, accountPlan, accountReport, syncAccountApi, audienceReport, syncAudienceApi,
    markRetractions, retractQueue, retractApi, retractCsv, retractDone, expireTick, expireCandidates, repairNow, accuracy, accuracyAlert, refund, refundCsv, channels, channelIpsCsv, status, tick };
}

export const REMOVED_BY_AUTO = [ROTATE_BY, EXPIRE_BY];
