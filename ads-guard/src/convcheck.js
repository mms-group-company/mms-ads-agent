// Xác nhận liên hệ thật trước khi đẩy chuyển đổi về Google Ads, và các việc quanh nó:
//  A1. Zalo: Zalo OA báo tin nhắn về (webhook) → ghép với lượt bấm Zalo ngay trước đó → "Đã nhắn Zalo" (liên hệ thật).
//  A2. Bấm gọi: máy tính không gọi được → không đẩy; điện thoại chỉ tính khi trang bị ẩn ngay sau khi bấm (đã mở trình gọi)
//      và không quay lại ngay (huỷ gọi). Tín hiệu do t.js gửi (sự kiện "cchk").
//  C1. Hộp liên hệ chờ xử lý: lượt gọi / Zalo chưa thành khách → sale bấm 1 nút (thành khách / chốt / không phải khách / rác).
//  C2. CPA theo khách duy nhất: gộp nhiều lần gọi / Zalo / form của cùng 1 người thành 1 liên hệ.
//  C3. Cảnh báo mất đo lường trong ngày: có click quảng cáo mà không có chuyển đổi / website không nhận lượt nào.
// Không gửi gì ra ngoài ngoài Telegram của chính khách hàng; người gửi Zalo chỉ lưu dạng băm.
import crypto from 'node:crypto';
import { safeEqual } from './safeeq.js';
import { normalizePhone } from './leads.js';
import { trackedCost, trackedCostBy, trackingNote } from './tracking.js';

const MIN = 60_000, HOUR = 3600_000, DAY = 86400_000;
const VN = 7 * HOUR;
const vnDate = (ms) => new Date(ms + VN).toISOString().slice(0, 10);

export const isCall = (n) => /call|phone|tel/i.test(String(n || '')) && !/callback/i.test(String(n || ''));
export const isZalo = (n) => /zalo/i.test(String(n || ''));
export const clickId = (c) => !!(c && (c.gclid || c.gbraid || c.wbraid));

export const DEFAULT_CHECK = {
  call: 'smart',      // smart = lọc bấm gọi trên máy tính / không rời trang / quay lại ngay; all = đẩy mọi lượt bấm gọi như cũ
  minAwaySec: 8,      // rời trang ít hơn số giây này rồi quay lại = huỷ gọi
  zalo: 'all',        // all = đẩy mọi lượt bấm Zalo; confirmed = chỉ đẩy lượt có tin nhắn tới Zalo OA (cần nối webhook)
  zaloWaitMin: 60,    // chờ tin nhắn tối đa bao lâu sau khi bấm
  zaloWindowMin: 15,  // tin nhắn đến trong bao lâu sau lượt bấm thì ghép được
  inboxRemind: true,  // Telegram nhắc liên hệ chưa xử lý quá 24 giờ
  health: true,       // Telegram cảnh báo mất đo lường trong ngày
};

export function readCheck(settings) {
  let s = {};
  try { s = JSON.parse(settings.get('convCheck') || '{}') || {}; } catch { s = {}; }
  return { ...DEFAULT_CHECK, ...s };
}

export function validateCheck(b = {}, cur = DEFAULT_CHECK, { zaloReady = false } = {}) {
  const out = { ...cur };
  if (b.call !== undefined) out.call = b.call === 'all' ? 'all' : 'smart';
  if (b.zalo !== undefined) {
    out.zalo = b.zalo === 'confirmed' ? 'confirmed' : 'all';
    if (out.zalo === 'confirmed' && !zaloReady) throw new Error('Nối Zalo OA (webhook) và nhận được ít nhất 1 tin nhắn trước khi bật "chỉ đẩy Zalo đã nhắn tin"');
  }
  const int = (k, lo, hi, label) => {
    if (b[k] === undefined) return;
    const n = Number(b[k]);
    if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(`${label} phải từ ${lo} đến ${hi}`);
    out[k] = n;
  };
  int('minAwaySec', 3, 60, 'Số giây rời trang tối thiểu');
  int('zaloWaitMin', 15, 1440, 'Thời gian chờ tin nhắn Zalo (phút)');
  int('zaloWindowMin', 2, 60, 'Khoảng ghép tin nhắn Zalo (phút)');
  for (const k of ['inboxRemind', 'health']) if (b[k] !== undefined) out[k] = !!b[k];
  return out;
}

const metaOf = (c) => { try { const m = JSON.parse(c?.meta || 'null'); return m && typeof m === 'object' ? m : {}; } catch { return {}; } };

// Quyết định 1 chuyển đổi: { push } | { wait } (chưa đủ tín hiệu, để lượt sau) | { skip, reason } (không đẩy)
// device: 'mobile' | 'tablet' | 'desktop' (từ phiên); không truyền thì tự đọc.
export function decide(db, c, cfg = DEFAULT_CHECK, now = Date.now(), device) {
  if (c.confirmed_at) return { push: true }; // Zalo OA nhận tin / sale đã xác nhận
  if (isCall(c.name) && cfg.call === 'smart') {
    if (!metaOf(c).ck) return { push: true }; // ghi nhận trước khi có t.js mới (không có tín hiệu) → giữ cách cũ
    const dev = device !== undefined ? device : (c.session_id ? db.prepare('SELECT device FROM sessions WHERE id = ?').get(c.session_id)?.device : null);
    if (dev === 'desktop') return { skip: true, reason: 'Bấm gọi trên máy tính — máy tính không gọi được, không đẩy' };
    if (c.chk_left === 0) return { skip: true, reason: 'Bấm gọi nhưng không mở trình gọi (không rời trang) — không đẩy' };
    if (c.chk_left === 1 && c.chk_away != null && c.chk_away < cfg.minAwaySec * 1000) {
      return { skip: true, reason: `Quay lại trang sau ${Math.max(1, Math.round(c.chk_away / 1000))} giây — huỷ gọi, không đẩy` };
    }
    if (c.chk_left == null && now - c.created_at < 20 * MIN) return { wait: true };
    return { push: true }; // đã mở trình gọi (hoặc mất tín hiệu sau 20 phút → không phạt khách)
  }
  if (isZalo(c.name) && cfg.zalo === 'confirmed') {
    if (now - c.created_at < cfg.zaloWaitMin * MIN) return { wait: true };
    return { skip: true, reason: `Không thấy khách nhắn Zalo OA trong ${cfg.zaloWaitMin} phút sau khi bấm — không đẩy` };
  }
  return { push: true };
}

// Bỏ qua vì chưa đủ tín hiệu xác nhận → sale / Zalo xác nhận sau thì gửi lại được
const RECHECK = ['Không thấy khách nhắn Zalo%', 'Bấm gọi nhưng không mở trình gọi%', 'Quay lại trang sau%', 'Bấm gọi trên máy tính%'];
const recheckSql = `(${RECHECK.map(() => 'upload_error LIKE ?').join(' OR ')})`;

export function makeConvCheck({ db, settings, leads = null, telegram = null, dashUrl = () => '', zaloRot = null, zaloAds = null, now = () => Date.now() }) {
  db.exec(`CREATE TABLE IF NOT EXISTS zalo_msgs (sender TEXT, at INTEGER, event TEXT, conv_id INTEGER);
    CREATE INDEX IF NOT EXISTS idx_zalo_msgs ON zalo_msgs(sender, at);`);
  try { db.exec('ALTER TABLE zalo_msgs ADD COLUMN msg_id TEXT'); } catch { /* đã có */ }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_zalo_msg_id ON zalo_msgs(msg_id) WHERE msg_id IS NOT NULL');
  const cfg = () => readCheck(settings);
  const once = (key, at) => {
    if (db.prepare('SELECT 1 FROM alerts_sent WHERE key = ?').get(key)) return false;
    db.prepare('INSERT INTO alerts_sent (key, at) VALUES (?,?)').run(key, at);
    return true;
  };

  // ---------- A2. Tín hiệu bấm gọi từ t.js ----------
  // ev: { left: 0|1, away_ms? } — gắn vào lượt bấm gọi gần nhất của phiên (30 phút)
  function callSignal(sid, ev, at = now()) {
    if (!sid) return null;
    const c = db.prepare(`SELECT id, name FROM conversions WHERE session_id = ? AND created_at > ? AND created_at <= ? ORDER BY created_at DESC, id DESC LIMIT 5`)
      .all(sid, at - 30 * MIN, at + MIN).find((x) => isCall(x.name));
    if (!c) return null;
    const left = ev.left ? 1 : 0;
    const away = ev.away_ms == null ? null : Math.max(0, Math.min(Number(ev.away_ms) || 0, 7 * DAY));
    // Đã thấy rời trang thì không hạ xuống "không rời"; thời gian rời trang lấy lần quay lại đầu tiên
    db.prepare('UPDATE conversions SET chk_left = CASE WHEN chk_left = 1 THEN 1 ELSE ? END, chk_away = COALESCE(chk_away, ?) WHERE id = ?').run(left, left ? away : null, c.id);
    return c.id;
  }

  // ---------- A1. Zalo OA webhook ----------
  function zaloKey({ create = false } = {}) {
    let k = settings.get('zaloHook.key') || '';
    if (!k && create) { k = crypto.randomBytes(18).toString('base64url'); settings.set({ 'zaloHook.key': k }); }
    return k;
  }
  const zaloLast = () => Number(settings.get('_zaloHookAt') || 0);
  const zaloReady = () => !!zaloKey() && zaloLast() > 0;
  // Zalo ký mỗi lần gửi: X-ZEvent-Signature = "mac=" + sha256(appId + body + timestamp + OA secret key). Có nhập OA secret thì bắt buộc khớp.
  function verifyZalo(raw, body, sig) {
    const secret = settings.get('zaloHook.oaSecret') || '';
    if (!secret) return true;
    const mac = crypto.createHash('sha256').update(`${body.app_id || ''}${raw}${body.timestamp || ''}${secret}`).digest('hex');
    const got = String(sig || '').replace(/^mac=/, '');
    return safeEqual(got, mac);
  }
  function zaloWebhook(body = {}, { raw = '', signature = '' } = {}, at = now()) {
    if (!verifyZalo(raw || JSON.stringify(body), body, signature)) throw new Error('Sai chữ ký Zalo');
    settings.set({ _zaloHookAt: String(at) });
    const ev = String(body.event_name || '');
    // OA trả lời khách → ghi lại để đo thời gian phản hồi (trang Zalo sale), không xác nhận gì
    if (/^oa_send_/.test(ev)) {
      const to = String(body.recipient?.id || '');
      if (!to) return { ok: true, ignored: 'không có người nhận' };
      let t2 = Number(body.timestamp) || at; if (t2 < 1e12) t2 *= 1000;
      if (t2 > at + 5 * MIN || t2 < at - DAY) t2 = at;
      const mid = String(body.message?.msg_id || '').slice(0, 100) || null;
      if (mid && db.prepare('SELECT 1 FROM zalo_msgs WHERE msg_id = ?').get(mid)) return { ok: true, duplicate: true };
      db.prepare('INSERT INTO zalo_msgs (sender, at, event, conv_id, msg_id) VALUES (?,?,?,NULL,?)').run(crypto.createHash('sha256').update('zalo|' + to).digest('hex').slice(0, 32), t2, ev.slice(0, 40), mid);
      return { ok: true, reply: true };
    }
    if (!/^user_send_/.test(ev)) return { ok: true, ignored: ev || 'không có event_name' };
    const sender = String(body.sender?.id || body.user_id_by_app || '');
    if (!sender) return { ok: true, ignored: 'không có người gửi' };
    const h = crypto.createHash('sha256').update('zalo|' + sender).digest('hex').slice(0, 32);
    let ts = Number(body.timestamp) || at;
    if (ts < 1e12) ts *= 1000;
    // Chống phát lại: tin đã ký mà thời điểm quá cũ / ở tương lai → bỏ (trước đây coi như "vừa nhận" nên gửi lại tin cũ
    // được tính là xác nhận cho lượt bấm Zalo mới)
    if (settings.get('zaloHook.oaSecret') && Number(body.timestamp) && (ts > at + 5 * MIN || ts < at - 30 * MIN)) return { ok: true, ignored: 'tin quá cũ (gửi lại?)' };
    if (ts > at + 5 * MIN || ts < at - DAY) ts = at;
    // Zalo gửi lại cùng 1 tin (thử lại khi mạng chậm) → chỉ xử lý 1 lần
    const msgId = String(body.message?.msg_id || '').slice(0, 100) || null;
    if (msgId && db.prepare('SELECT 1 FROM zalo_msgs WHERE msg_id = ?').get(msgId)) return { ok: true, duplicate: true };
    const c = cfg();
    // Khách cũ đang nhắn tiếp (đã nhắn trong 7 ngày) → không phải lượt liên hệ mới từ quảng cáo
    const prev = db.prepare("SELECT 1 FROM zalo_msgs WHERE sender = ? AND event LIKE 'user_send%' AND at < ? AND at > ? LIMIT 1").get(h, ts - 2 * MIN, ts - 7 * DAY);
    let match = null, ads = null;
    if (!prev) {
      // F2.1 Khách đến từ quảng cáo nhắn tin Zalo (có mã click / mã chiến dịch) → tạo liên hệ riêng, không ghép nhầm vào lượt bấm trên website
      ads = zaloAds ? zaloAds.onFirstMessage({ body, text: body.message?.text || '', at: ts }) : null;
      if (ads?.conv) match = ads.conv;
      else {
        match = db.prepare(`SELECT id FROM conversions WHERE (name LIKE '%zalo%') AND confirmed_at IS NULL AND suspicious = 0 AND created_at BETWEEN ? AND ?
          ORDER BY created_at DESC LIMIT 1`).get(ts - c.zaloWindowMin * MIN, ts + MIN)?.id ?? null;
        if (match) confirm(match, 'zalo_oa', ts);
      }
    }
    db.prepare('INSERT INTO zalo_msgs (sender, at, event, conv_id, msg_id) VALUES (?,?,?,?,?)').run(h, ts, ev.slice(0, 40), match, msgId);
    db.prepare('DELETE FROM zalo_msgs WHERE at < ?').run(at - 30 * DAY);
    // Chưa rõ nguồn → tra hồ sơ Zalo (server gọi zaloAds.lookup sau khi trả lời Zalo, ID người gửi không lưu)
    const lookup = ads?.lookup && (!match || ads.conv) ? { userId: sender, senderHash: h, conv: ads.conv || null, at: ts } : null;
    return { ok: true, matched: match, returning: !!prev, ...(ads?.conv ? { messageAds: ads.conv } : {}), ...(lookup ? { _lookup: lookup } : {}) };
  }

  // Đánh dấu liên hệ thật; nếu trước đó bị bỏ qua vì chưa xác nhận → đưa lại hàng chờ đẩy
  function confirm(id, src, at = now()) {
    db.prepare('UPDATE conversions SET confirmed_at = COALESCE(confirmed_at, ?), confirm_src = COALESCE(confirm_src, ?) WHERE id = ?').run(at, src, id);
    db.prepare(`UPDATE conversions SET uploaded_to_ads = 0, upload_error = NULL WHERE id = ? AND uploaded_to_ads = 2 AND suspicious = 0 AND ${recheckSql}`).run(id, ...RECHECK);
  }

  // ---------- C1. Hộp liên hệ chờ xử lý ----------
  // Lượt gọi / Zalo (không phải form — form đã tự thành lead) chưa có lead, chưa xử lý, không đáng ngờ, không trùng
  const INBOX_WHERE = `c.created_at >= ? AND c.suspicious = 0 AND c.handled IS NULL
    AND (c.name LIKE '%zalo%' OR ((c.name LIKE '%call%' OR c.name LIKE '%phone%' OR c.name LIKE '%tel%') AND c.name NOT LIKE '%callback%'))
    AND NOT EXISTS (SELECT 1 FROM leads l WHERE l.conv_id = c.id)
    AND NOT (c.uploaded_to_ads = 2 AND c.upload_error LIKE 'Trùng%')
    AND NOT (c.uploaded_to_ads = 2 AND (c.upload_error LIKE 'Bấm gọi%' OR c.upload_error LIKE 'Quay lại trang%'))`;
  // Bật / tạm tắt hộp liên hệ (phòng sales chưa dùng → không đếm "chờ xử lý", không nhắc việc).
  // 'inbox.since': '' = bật từ trước tới nay · 'off' = tạm tắt · số ms = bật, chỉ tính liên hệ từ lúc đó
  function inboxMode() {
    const v = String(settings.get('inbox.since') || '');
    return v === 'off' ? { on: false, since: null } : { on: true, since: Number(v) || null };
  }
  function setInbox(on, at = now()) { settings.set({ 'inbox.since': on ? String(at) : 'off' }); return inboxMode(); }
  function inbox({ days = 14, at = now() } = {}) {
    const M = inboxMode();
    if (!M.on) return { items: [], total: 0, old: 0, zaloOa: zaloReady(), on: false, since: null };
    const rows = db.prepare(`SELECT c.id, c.name, c.created_at, c.gclid, c.gbraid, c.wbraid, c.page_url, c.confirmed_at, c.confirm_src, c.chk_left, c.chk_away,
        c.uploaded_to_ads, c.upload_error, s.device, s.utm_source, s.referrer, m.campaign_name, m.keyword, c.utm_campaign
      FROM conversions c LEFT JOIN sessions s ON s.id = c.session_id LEFT JOIN gclid_map m ON m.gclid = c.gclid
      WHERE ${INBOX_WHERE} ORDER BY c.created_at DESC LIMIT 300`).all(Math.max(at - days * DAY, M.since || 0));
    const zl = zaloRot ? zaloRot.linesOf(rows.filter((r) => isZalo(r.name)).map((r) => r.id)) : new Map();
    const items = rows.map((r) => ({
      id: r.id, at: r.created_at, kind: isZalo(r.name) ? 'zalo' : 'call', ads: clickId(r), ...(zl.get(r.id) ? { sale: zl.get(r.id) } : {}),
      campaign: r.campaign_name || r.utm_campaign || (clickId(r) || r.name === 'zalo_ads' ? '(Google Ads)' : ''), keyword: r.keyword || '',
      device: r.device || '', page: r.page_url ? String(r.page_url).replace(/^https?:\/\/[^/]+/, '').split('?')[0] || '/' : '',
      confirmed: r.name === 'zalo_ads' ? 'Nhắn Zalo OA từ quảng cáo nhắn tin' : r.confirmed_at ? (r.confirm_src === 'zalo_oa' ? 'Đã nhắn Zalo OA' : 'Sale xác nhận') : '',
      signal: isZalo(r.name) ? '' : r.chk_left === 1 ? (r.chk_away == null ? 'Đã mở trình gọi' : `Đã mở trình gọi, rời trang ${Math.round(r.chk_away / 1000)} giây`) : r.chk_left === 0 ? 'Không mở trình gọi' : '',
      upload: r.uploaded_to_ads === 1 ? 'sent' : r.uploaded_to_ads === -1 ? 'error' : r.uploaded_to_ads === 2 ? 'skipped' : clickId(r) ? 'pending' : 'none',
      old: at - r.created_at > DAY,
    }));
    return { items, total: items.length, old: items.filter((x) => x.old).length, zaloOa: zaloReady(), on: true, since: M.since };
  }
  // Lượt bấm gọi / Zalo mới để báo Telegram ngay (chờ 30 giây để có tín hiệu bấm gọi: có mở trình gọi không)
  function fresh(afterId, at = now()) {
    const rows = db.prepare(`SELECT c.*, s.device, s.utm_source s_utm, m.campaign_name, m.keyword FROM conversions c
      LEFT JOIN sessions s ON s.id = c.session_id LEFT JOIN gclid_map m ON m.gclid = c.gclid
      WHERE c.id > ? AND c.created_at <= ? AND c.created_at > ?
        AND (c.name LIKE '%zalo%' OR ((c.name LIKE '%call%' OR c.name LIKE '%phone%' OR c.name LIKE '%tel%') AND c.name NOT LIKE '%callback%'))
      ORDER BY c.id LIMIT 20`).all(Number(afterId) || 0, at - 30_000, at - 6 * HOUR);
    const zl = zaloRot ? zaloRot.linesOf(rows.filter((r) => isZalo(r.name)).map((r) => r.id)) : new Map();
    return rows.map((r) => {
      const d = decide(db, r, cfg(), at, r.device ?? null);
      return {
        id: r.id, at: r.created_at, kind: isZalo(r.name) ? 'zalo' : 'call', ads: clickId(r), sale: zl.get(r.id) || '',
        campaign: r.campaign_name || r.utm_campaign || '', keyword: r.keyword || '', source: r.utm_source || r.s_utm || '',
        device: r.device || '', page: r.page_url ? String(r.page_url).replace(/^https?:\/\/[^/]+/, '').split('?')[0] || '/' : '',
        suspicious: r.suspicious === 1, filtered: d.skip && !isZalo(r.name) ? d.reason.replace(/ — .*$/, '') : '', handled: r.handled || '',
        signal: isZalo(r.name) ? '' : r.chk_left === 1 ? 'Đã mở trình gọi' : '',
      };
    });
  }
  const maxId = () => db.prepare('SELECT COALESCE(MAX(id), 0) m FROM conversions').get().m;

  // action: lead (thành khách) | won (chốt đơn ngay) | none (không phải khách / không liên lạc được) | junk (rác / click ảo)
  function resolve(id, b = {}, who = '', at = now()) {
    const c = db.prepare('SELECT * FROM conversions WHERE id = ?').get(Number(id));
    if (!c) throw new Error('Không tìm thấy liên hệ');
    if (c.handled) throw new Error('Liên hệ này đã được xử lý');
    const action = String(b.action || '');
    if (!['lead', 'won', 'none', 'junk'].includes(action)) throw new Error('Thao tác không hợp lệ');
    const mark = (h) => db.prepare('UPDATE conversions SET handled = ?, handled_at = ?, handled_by = ? WHERE id = ?').run(h, at, String(who || '').slice(0, 60) || null, c.id);
    if (action === 'none') { mark('none'); return { ok: true, id: c.id, handled: 'none' }; }
    if (action === 'junk') {
      // Chưa đẩy → không đẩy nữa; đã đẩy → protect.js rút lại khỏi Google Ads (cột handled = 'junk')
      mark('junk');
      db.prepare("UPDATE conversions SET suspicious = 1 WHERE id = ? AND uploaded_to_ads = 0").run(c.id);
      return { ok: true, id: c.id, handled: 'junk' };
    }
    if (!leads) throw new Error('Chưa bật quản lý khách');
    const phone = normalizePhone(String(b.phone || '').slice(0, 40));
    if (b.phone && !/^\+?\d{8,13}$/.test(phone || '')) throw new Error('Số điện thoại không hợp lệ');
    const name = String(b.name || '').trim().slice(0, 120);
    const l = leads.addManual({ conv_id: c.id, name: name || (isZalo(c.name) ? 'Khách Zalo' : 'Khách gọi điện'), phone: phone || '', message: String(b.note || '').slice(0, 2000),
      source: isZalo(c.name) ? 'zalo' : 'call' }, at);
    // Khách nhắn vào Zalo của sale nào thì lead giao cho sale đó (chia Zalo — zalorot.js); không có thì người bấm xử lý
    const owner = isZalo(c.name) && zaloRot ? zaloRot.lineOf(c.id) : null;
    if (owner || who) leads.update(l.id, { assigned_to: owner || who }, at);
    if (action === 'won') leads.update(l.id, { status: 'won', ...(b.value !== undefined && b.value !== '' ? { value: b.value } : {}) }, at);
    else leads.update(l.id, { status: 'contacted' }, at);
    confirm(c.id, 'sale', at);
    mark('lead');
    return { ok: true, id: c.id, handled: 'lead', lead_id: l.id };
  }

  // ---------- C2. CPA theo khách duy nhất ----------
  // Liên hệ thật = không đáng ngờ, không bị lọc (gọi trên máy tính / huỷ gọi / trùng), không bị sale đánh rác.
  // 1 người = SĐT của lead (nếu có) → mã thiết bị (visitor) → phiên → IP.
  function unique(range) {
    const rows = db.prepare(`SELECT c.id, c.name, c.visitor_id, c.session_id, c.ip, c.gclid, c.gbraid, c.wbraid, c.utm_campaign, m.campaign_name, l.phone
      FROM conversions c LEFT JOIN gclid_map m ON m.gclid = c.gclid LEFT JOIN leads l ON l.conv_id = c.id
      WHERE c.created_at BETWEEN ? AND ? AND c.suspicious = 0 AND COALESCE(c.handled, '') != 'junk'
        AND NOT (c.uploaded_to_ads = 2 AND (c.upload_error LIKE 'Trùng%' OR c.upload_error LIKE 'Bấm gọi%' OR c.upload_error LIKE 'Quay lại trang%' OR c.upload_error LIKE 'Lead rác%'))`)
      .all(range.since, range.until);
    const seen = new Map(); // id → key người
    const person = (r) => (r.phone ? 'p:' + normalizePhone(r.phone) : r.visitor_id ? 'v:' + r.visitor_id : r.session_id ? 's:' + r.session_id : 'i:' + (r.ip || r.id));
    // Gộp: cùng mã thiết bị mà có SĐT ở 1 lượt → mọi lượt của thiết bị đó tính theo SĐT
    const vToP = new Map();
    for (const r of rows) if (r.phone && r.visitor_id) vToP.set(r.visitor_id, 'p:' + normalizePhone(r.phone));
    for (const r of rows) seen.set(r.id, (r.visitor_id && vToP.get(r.visitor_id)) || person(r));
    const camp = new Map();
    const all = new Set(), ads = new Set();
    let adsContacts = 0;
    for (const r of rows) {
      const k = seen.get(r.id); all.add(k);
      if (!clickId(r)) continue;
      adsContacts++; ads.add(k);
      const name = r.campaign_name || r.utm_campaign || '(Google Ads — chưa rõ chiến dịch)';
      const e = camp.get(name) || { campaign: name, contacts: 0, people: new Set() };
      e.contacts++; e.people.add(k); camp.set(name, e);
    }
    // Chi phí từ ngày bắt đầu ghi nhận (trước đó có chi phí Google Ads nhưng chưa đo được liên hệ)
    const tc = trackedCost(db, range.from, range.to);
    const cost = trackedCostBy(db, range.from, range.to, 'campaign_name', tc.since);
    const totalCost = [...cost.values()].reduce((a, b) => a + b, 0);
    const r0 = (v) => (v == null ? null : Math.round(v));
    const byCampaign = [...camp.values()].map((e) => {
      const c = cost.get(e.campaign) ?? null;
      return { campaign: e.campaign, contacts: e.contacts, unique: e.people.size, cost: r0(c), cpa_contact: c != null && e.contacts ? r0(c / e.contacts) : null, cpa_unique: c != null && e.people.size ? r0(c / e.people.size) : null };
    }).sort((a, b) => (b.cost || 0) - (a.cost || 0) || b.unique - a.unique);
    return {
      contacts: rows.length, unique: all.size,
      ads: { contacts: adsContacts, unique: ads.size, cost: r0(totalCost), cpa_contact: adsContacts && totalCost ? r0(totalCost / adsContacts) : null, cpa_unique: ads.size && totalCost ? r0(totalCost / ads.size) : null },
      byCampaign, tracking: trackingNote(tc),
    };
  }

  // ---------- C3. Cảnh báo mất đo lường trong ngày ----------
  function health(at = now()) {
    const issues = [];
    const adSess = (a, b) => db.prepare('SELECT COUNT(*) n FROM sessions WHERE started_at >= ? AND started_at < ? AND (gclid IS NOT NULL OR gbraid IS NOT NULL OR wbraid IS NOT NULL)').get(a, b).n;
    const adConv = (a, b) => db.prepare("SELECT COUNT(*) n FROM conversions WHERE created_at >= ? AND created_at < ? AND ((gclid IS NOT NULL AND gclid != '') OR gbraid IS NOT NULL OR wbraid IS NOT NULL)").get(a, b).n;
    const allSess = (a, b) => db.prepare('SELECT COUNT(*) n FROM sessions WHERE started_at >= ? AND started_at < ?').get(a, b).n;
    // 1. Có click quảng cáo về website, 3 giờ liền không có chuyển đổi nào từ quảng cáo dù bình thường phải có
    const s3 = adSess(at - 3 * HOUR, at), c3 = adConv(at - 3 * HOUR, at);
    const s14 = adSess(at - 14 * DAY, at - 3 * HOUR), c14 = adConv(at - 14 * DAY, at - 3 * HOUR);
    const rate = s14 >= 50 ? c14 / s14 : 0, expected = s3 * rate;
    if (s3 >= 10 && expected >= 3 && c3 === 0) {
      issues.push({ key: 'noconv', level: 'critical', title: `${s3} lượt từ quảng cáo trong 3 giờ qua mà không có chuyển đổi nào`,
        detail: `Bình thường ${Math.round(rate * 1000) / 10}% lượt từ quảng cáo liên hệ → lẽ ra có khoảng ${Math.round(expected)}. Kiểm tra form, nút gọi, nút Zalo trên website còn bấm được và còn mã theo dõi.`,
        href: '/measure#cai-dat' });
    }
    // 2. Google báo có click hôm nay nhưng website gần như không nhận lượt nào từ quảng cáo
    const today = vnDate(at), dayStart = Date.parse(today + 'T00:00:00+07:00');
    const gClicks = db.prepare('SELECT COALESCE(SUM(clicks), 0) n FROM ads_daily WHERE date = ?').get(today).n;
    const sToday = adSess(dayStart, at);
    if (gClicks >= 20 && sToday < gClicks * 0.15) {
      issues.push({ key: 'noclick', level: 'critical', title: `Google báo ${gClicks} click hôm nay, website chỉ nhận ${sToday} lượt từ quảng cáo`,
        detail: 'Mã theo dõi có thể đã rơi khỏi trang đích, trang chuyển hướng làm mất mã click, hoặc tự gắn thẻ (auto-tagging) bị tắt.', href: '/measure#cai-dat' });
    }
    // 3. Website không nhận lượt truy cập nào 3 giờ dù 7 ngày qua cùng khung giờ có nhiều
    const s3all = allSess(at - 3 * HOUR, at);
    let base = 0;
    for (let d = 1; d <= 7; d++) base += allSess(at - d * DAY - 3 * HOUR, at - d * DAY);
    if (s3all === 0 && base / 7 >= 10) {
      issues.push({ key: 'notag', level: 'critical', title: 'Website không gửi lượt truy cập nào về Ads Guard trong 3 giờ qua',
        detail: `Cùng khung giờ 7 ngày qua trung bình ${Math.round(base / 7)} lượt. Có thể mã theo dõi bị gỡ khi sửa website, hoặc website đang lỗi.`, href: '/connect' });
    }
    return { at, issues, stats: { adSessions3h: s3, adConversions3h: c3, expected3h: Math.round(expected * 10) / 10, googleClicksToday: gClicks, adSessionsToday: sToday } };
  }

  // Chạy mỗi 10 phút: cảnh báo mất đo lường (mỗi loại 1 lần / ngày) + nhắc liên hệ chưa xử lý (1 lần / ngày từ 9 giờ)
  async function tick(at = now()) {
    if (!telegram?.enabled?.()) return { sent: 0 };
    const c = cfg(), hr = new Date(at + VN).getUTCHours(), day = vnDate(at), base = dashUrl() || '';
    let sent = 0;
    if (c.health && hr >= 7 && hr < 22) {
      for (const x of health(at).issues) {
        if (!once(`trkhealth|${x.key}|${day}`, at)) continue;
        await telegram.send(`🚨 <b>Mất đo lường?</b> ${x.title}\n${x.detail}${base ? `\n<a href="${base}${x.href}">Kiểm tra ngay</a>` : ''}`); sent++;
      }
    }
    if (c.inboxRemind && hr >= 9 && hr < 20) {
      const I = inbox({ at });
      if (I.old && once(`inbox|${day}`, at)) {
        await telegram.send(`📥 <b>${I.old} liên hệ gọi / Zalo chưa xử lý quá 24 giờ</b>\nBấm "Thành khách", "Không phải khách" hoặc "Rác" để Google Ads học đúng khách thật.${base ? `\n<a href="${base}/leads#inbox">Mở hộp liên hệ</a>` : ''}`, undefined, 'leads');
        sent++;
      }
    }
    return { sent };
  }

  // ---------- Trạng thái cho trang Cài đặt / Danh sách chuyển đổi ----------
  function stats(at = now(), days = 7) {
    const since = at - days * DAY;
    const q = (where, ...a) => db.prepare(`SELECT COUNT(*) n FROM conversions WHERE created_at >= ? AND ${where}`).get(since, ...a).n;
    const callW = "((name LIKE '%call%' OR name LIKE '%phone%' OR name LIKE '%tel%') AND name NOT LIKE '%callback%')";
    return {
      days,
      call: { total: q(callW), checked: q(`${callW} AND meta LIKE '%"ck":1%'`), real: q(`${callW} AND chk_left = 1 AND (chk_away IS NULL OR chk_away >= ?)`, cfg().minAwaySec * 1000),
        desktop: q(`${callW} AND upload_error LIKE 'Bấm gọi trên máy tính%'`), noLeave: q(`${callW} AND upload_error LIKE 'Bấm gọi nhưng không mở%'`), back: q(`${callW} AND upload_error LIKE 'Quay lại trang%'`) },
      zalo: { total: q("name LIKE '%zalo%'"), confirmed: q("name LIKE '%zalo%' AND confirmed_at IS NOT NULL"), oa: q("name LIKE '%zalo%' AND confirm_src = 'zalo_oa'") },
      braid: q('(gbraid IS NOT NULL OR wbraid IS NOT NULL)'),
    };
  }
  function state(base = '') {
    const k = zaloKey();
    return { config: cfg(), stats: stats(), zalo: { url: k ? `${base}/hook/zalo/${k}` : '', lastAt: zaloLast() || null, ready: zaloReady(), signed: !!settings.get('zaloHook.oaSecret') } };
  }
  function save(b = {}) {
    if (b.oaSecret !== undefined) settings.set({ 'zaloHook.oaSecret': String(b.oaSecret || '').trim().slice(0, 120) || null });
    settings.set({ convCheck: JSON.stringify(validateCheck(b, cfg(), { zaloReady: zaloReady() })) });
    return cfg();
  }

  return { cfg, decide: (c, at = now(), device) => decide(db, c, cfg(), at, device), callSignal, zaloKey, zaloWebhook, confirm, inbox, inboxMode, setInbox, fresh, maxId, resolve, unique, health, tick, stats, state, save };
}
