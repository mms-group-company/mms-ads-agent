// Khách hàng tiềm năng (lead): lưu form khách gửi, chấm lead ảo, sale cập nhật trạng thái,
// đơn chốt được đẩy về Google Ads kèm doanh thu.
import { config } from './config.js';
import { toRange } from './range.js';
import { trackedCost, trackingNote } from './tracking.js';
import { makeLeadScore } from './leadscore.js';

const str = (v, n = 500) => (v == null || v === '' ? null : String(v).trim().slice(0, n) || null);
const DAY = 86400_000;

export const STATUSES = { new: 'Mới', contacted: 'Đã liên hệ', won: 'Chốt đơn', lost: 'Không mua', junk: 'Rác' };

// 0912.345.678 / +84 912 345 678 / 84912345678 → 0912345678
export function normalizePhone(p) {
  if (!p) return null;
  let d = String(p).replace(/[^\d+]/g, '');
  const intl = d.startsWith('+');
  d = d.replace(/\+/g, '');
  if (d.startsWith('840') && (d.length === 12 || d.length === 13)) d = d.slice(2); // "+84 0912 345 678" → 0912345678
  else if (d.startsWith('84') && (d.length === 11 || d.length === 12)) d = '0' + d.slice(2);
  else if (intl) return '+' + d;
  else if (/^[35789]\d{8}$/.test(d)) d = '0' + d; // tổng đài / Sheet hay mất số 0 đầu: 912345678
  return d || null;
}

const DISPOSABLE = /@(mailinator|yopmail|tempmail|temp-mail|10minutemail|guerrillamail|trashmail|sharklasers|getnada|maildrop|dispostable|fakeinbox|throwawaymail|mohmal|emailondeck)\./i;
const JUNK_NAME = /^(test|testing|thu|thử|asdf\w*|qwe\w*|abc|aaa+|xxx+|zzz+|admin|no ?name|null|undefined|\.+|-+)$/i;

// Chấm điểm 1 lead (0–100). Trả { score, quality, reasons }
export const ADMIN_PAGE = /^\/(wp-admin|wp-login\.php|xmlrpc\.php|administrator|admin)(\/|$|\?|\.)/i;

export function scoreLead(db, lead, session, now = Date.now()) {
  let score = 0; const reasons = [];
  const add = (pts, msg) => { score += pts; reasons.push(msg); };
  const phone = lead.phone;

  if (phone) {
    const vn = /^0(3|5|7|8|9)\d{8}$/.test(phone) || /^02\d{9}$/.test(phone) || /^1[89]00\d{4,6}$/.test(phone);
    const foreign = phone.startsWith('+') && phone.length >= 9 && phone.length <= 16;
    if (/(\d)\1{6,}/.test(phone) || /0123456789|1234567890|0987654321|9876543210/.test(phone)) add(60, 'Số điện thoại giả (dãy số lặp/liên tiếp)');
    else if (!vn && !foreign) add(50, `Số điện thoại sai định dạng (${phone})`);
  }
  if (lead.email) {
    if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(lead.email)) add(25, 'Email sai định dạng');
    else if (DISPOSABLE.test(lead.email)) add(35, 'Email tạm thời (dùng 1 lần)');
  }
  if (!phone && !lead.email && lead.source === 'web') add(30, 'Không để lại SĐT hay email');
  if (lead.name) {
    if (JUNK_NAME.test(lead.name.trim()) || /^\d+$/.test(lead.name.trim())) add(30, `Tên vô nghĩa ("${lead.name}")`);
    if (/https?:\/\/|www\./i.test(lead.name)) add(50, 'Tên chứa đường link (spam)');
  }
  if (lead.message && (lead.message.match(/https?:\/\/|www\./gi) || []).length >= 2) add(45, 'Nội dung chứa nhiều đường link (spam quảng cáo)');
  if (lead.message && /[Ѐ-ӿ]{5,}|[一-鿿]{5,}/.test(lead.message)) add(30, 'Nội dung tiếng Nga/Trung (spam bot)');

  if (session) {
    if (session.webdriver) add(60, 'Trình duyệt tự động (bot) gửi form');
    if (session.fraud_score >= config.fraudThreshold) add(35, `Lượt truy cập bị chấm click ảo (${session.fraud_score} điểm)`);
    if (lead.fill_ms != null && lead.fill_ms < 2500) add(35, `Điền form quá nhanh (${(lead.fill_ms / 1000).toFixed(1)} giây)`);
    if (!session.key_presses && !session.touches && !session.mouse_moves && !session.clicks) add(30, 'Không có thao tác chuột / bàn phím / chạm');
  }
  if (lead.ip) {
    const flag = db.prepare("SELECT 1 FROM ip_flags WHERE ip = ? AND status != 'rejected'").get(lead.ip);
    if (flag) add(30, 'IP nằm trong danh sách nghi click ảo');
    // Cùng IP / thiết bị gửi liên tục
    const burst = db.prepare(`SELECT COUNT(*) n, SUM(CASE WHEN phone IS NOT NULL AND phone != ? THEN 1 ELSE 0 END) other FROM leads
      WHERE created_at > ? AND id != ? AND (ip = ? OR (fingerprint IS NOT NULL AND fingerprint = ?) OR (visitor_id IS NOT NULL AND visitor_id = ?))`)
      .get(phone || '', now - 3600_000, lead.id || 0, lead.ip, lead.fingerprint || '', lead.visitor_id || '');
    if (burst.n >= 2) add(40, `Cùng thiết bị/IP đã gửi ${burst.n} form trong 1 giờ`);
    else if (burst.n === 1 && phone && burst.other) add(20, 'Cùng thiết bị gửi 2 số điện thoại khác nhau');
  }

  score = Math.min(100, score);
  let quality = score >= 60 ? 'spam' : score >= 30 ? 'suspect' : 'ok';
  if (quality !== 'spam' && phone) {
    const dup = db.prepare('SELECT id, created_at FROM leads WHERE phone = ? AND created_at > ? AND id != ? ORDER BY created_at LIMIT 1').get(phone, now - 30 * DAY, lead.id || 0);
    if (dup) { quality = 'dup'; reasons.push(`Trùng SĐT với lead #${dup.id} (${new Date(dup.created_at + 7 * 3600_000).toISOString().slice(0, 10).split('-').reverse().join('/')})`); }
  }
  return { score, quality, reasons };
}

// Tách thông tin lead từ dữ liệu form gửi lên từ t.js
export function leadFromEvent(ev) {
  const l = ev.lead && typeof ev.lead === 'object' ? ev.lead : null;
  if (!l) return null;
  const extra = l.extra && typeof l.extra === 'object'
    ? Object.fromEntries(Object.entries(l.extra).slice(0, 10).map(([k, v]) => [String(k).slice(0, 60), String(v).slice(0, 300)]))
    : null;
  const out = {
    name: str(l.name, 120), phone: normalizePhone(str(l.phone, 40)), email: str(l.email, 160)?.toLowerCase() || null,
    message: str(l.message, 2000), extra: extra && Object.keys(extra).length ? JSON.stringify(extra) : null,
    fill_ms: Number.isFinite(Number(l.fill_ms)) ? Number(l.fill_ms) : null, form: str(l.form, 200),
  };
  return out.phone || out.email || out.name || out.message ? out : null;
}

export function makeLeads(db, hooks = {}) {
  const onLead = hooks.onLead || (() => {});
  const scorer = makeLeadScore(db);

  function insert(lead, session, now = Date.now()) {
    const r = db.prepare(`INSERT INTO leads (conv_id, session_id, visitor_id, ip, fingerprint, name, phone, email, message, extra, form, page_url, source,
        gclid, utm_source, utm_campaign, utm_term, referrer, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      lead.conv_id ?? null, lead.session_id ?? null, lead.visitor_id ?? null, lead.ip ?? null, lead.fingerprint ?? null,
      lead.name ?? null, lead.phone ?? null, lead.email ?? null, lead.message ?? null, lead.extra ?? null, lead.form ?? null, lead.page_url ?? null,
      lead.source || 'web', lead.gclid ?? null, lead.utm_source ?? null, lead.utm_campaign ?? null, lead.utm_term ?? null, lead.referrer ?? null, now, now);
    const id = Number(r.lastInsertRowid);
    const q = scoreLead(db, { ...lead, id }, session, now);
    db.prepare('UPDATE leads SET quality = ?, quality_score = ?, quality_reasons = ? WHERE id = ?').run(q.quality, q.score, JSON.stringify(q.reasons), id);
    // Lead ảo / trùng: không đẩy chuyển đổi về Google Ads (tránh dạy sai thuật toán)
    if (lead.conv_id && q.quality === 'spam') db.prepare('UPDATE conversions SET suspicious = 1 WHERE id = ? AND uploaded_to_ads = 0').run(lead.conv_id);
    if (lead.conv_id && q.quality === 'dup') db.prepare("UPDATE conversions SET uploaded_to_ads = 2, upload_error = 'Lead trùng SĐT — không đẩy' WHERE id = ? AND uploaded_to_ads = 0").run(lead.conv_id);
    try { scorer.scoreOne(id); } catch (e) { console.error('[leadscore]', e.message); } // trước khi báo Telegram / giao sale
    onLead(id, q.quality);
    return { id, ...q };
  }

  // Lead từ form website (gọi trong collector)
  function fromConversion(convId, ev, s, ip, now) {
    const l = leadFromEvent(ev);
    if (!l) return null;
    // Form ở trang quản trị (WordPress / admin) là thao tác của chủ web hoặc bot dò — không phải khách
    if (ADMIN_PAGE.test(String(ev.url || '').replace(/^https?:\/\/[^/]+/, ''))) return null;
    const utm = ev.utm && typeof ev.utm === 'object' ? ev.utm : {};
    return insert({
      ...l, conv_id: convId, session_id: s?.id, visitor_id: s?.visitor_id || str(ev.vid, 64), ip, fingerprint: s?.fingerprint,
      page_url: str(ev.url, 1000), source: 'web', gclid: str(ev.gclid, 200) || s?.gclid || null,
      utm_source: str(utm.utm_source, 100) || s?.utm_source, utm_campaign: str(utm.utm_campaign, 200) || s?.utm_campaign,
      utm_term: str(utm.utm_term, 200) || s?.utm_term, referrer: s?.referrer,
    }, s, now);
  }

  // Lead nhập tay (khách gọi điện / nhắn Zalo)
  // conv_id: tạo khách từ 1 lượt bấm gọi / Zalo / form đã ghi nhận → khách gắn với chiến dịch, từ khóa (qua mã click GCLID)
  function addManual(b, now = Date.now()) {
    const lead = { name: str(b.name, 120), phone: normalizePhone(str(b.phone, 40)), email: str(b.email, 160), message: str(b.message, 2000),
      source: ['call', 'zalo', 'other', 'web'].includes(b.source) ? b.source : 'other' };
    if (!lead.phone && !lead.name) throw new Error('Nhập ít nhất tên hoặc số điện thoại');
    let s = null;
    if (b.conv_id != null && b.conv_id !== '') {
      const c = db.prepare('SELECT * FROM conversions WHERE id = ?').get(Number(b.conv_id));
      if (!c) throw new Error('Không tìm thấy chuyển đổi');
      const had = db.prepare('SELECT id FROM leads WHERE conv_id = ?').get(c.id);
      if (had) throw new Error(`Chuyển đổi này đã có khách #${had.id}`);
      s = c.session_id ? db.prepare('SELECT * FROM sessions WHERE id = ?').get(c.session_id) : null;
      Object.assign(lead, { conv_id: c.id, session_id: c.session_id, visitor_id: c.visitor_id || s?.visitor_id, ip: c.ip, fingerprint: s?.fingerprint, page_url: c.page_url,
        gclid: c.gclid || s?.gclid || null, utm_source: c.utm_source || s?.utm_source, utm_campaign: c.utm_campaign || s?.utm_campaign, utm_term: s?.utm_term, referrer: s?.referrer,
        source: /zalo/i.test(c.name) ? 'zalo' : /call|phone|tel/i.test(c.name) ? 'call' : 'web' });
    }
    const r = insert(lead, s, now);
    db.prepare('UPDATE leads SET notified = 1 WHERE id = ?').run(r.id); // nhập tay thì không cần báo Telegram
    return r;
  }

  // Sale cập nhật trạng thái / giá trị đơn / ghi chú
  function update(id, b, now = Date.now()) {
    const l = db.prepare('SELECT * FROM leads WHERE id = ?').get(id);
    if (!l) throw new Error('Không tìm thấy lead');
    const set = { updated_at: now };
    if (b.status !== undefined) {
      if (!STATUSES[b.status]) throw new Error('Trạng thái không hợp lệ');
      set.status = b.status;
      if (b.status === 'won' && l.status !== 'won') { set.won_at = now; set.won_uploaded = 0; set.won_upload_error = null; }
      if (b.status !== 'won' && l.status === 'won' && l.won_uploaded !== 1) { set.won_at = null; }
      // Lần đầu sale xử lý lead (gọi / chốt / không mua) → tính thời gian phản hồi
      if (b.status !== 'new' && !l.contacted_at) set.contacted_at = now;
    }
    if (b.assigned_to !== undefined) set.assigned_to = str(b.assigned_to, 60);
    if (b.value !== undefined) {
      // VND không có số lẻ: "15.000.000", "15,000,000 đ" → 15000000
      const v = typeof b.value === 'number' ? b.value : Number(String(b.value).replace(/[^\d]/g, '') || 0);
      if (!Number.isFinite(v) || v < 0) throw new Error('Giá trị đơn không hợp lệ');
      set.value = v;
      if (l.won_uploaded === 1 && v !== l.value) set.won_upload_error = 'Đã đẩy giá trị cũ về Google Ads trước đó';
    }
    if (b.note !== undefined) set.note = str(b.note, 2000);
    const cols = Object.keys(set);
    db.prepare(`UPDATE leads SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...cols.map((c) => set[c]), id);
    if ((set.status === 'won' || set.status === 'lost') && set.status !== l.status) scorer.invalidate(); // có kết quả mới → lần sau học lại
    // Sale đánh dấu Rác → không đẩy chuyển đổi form về Google Ads (nếu chưa đẩy)
    if (l.conv_id && set.status === 'junk') db.prepare('UPDATE conversions SET suspicious = 1 WHERE id = ? AND uploaded_to_ads = 0').run(l.conv_id);
    if (l.conv_id && set.status && set.status !== 'junk' && l.status === 'junk' && l.quality !== 'spam') db.prepare('UPDATE conversions SET suspicious = 0 WHERE id = ? AND uploaded_to_ads = 0').run(l.conv_id);
    return get(id);
  }

  const SELECT = `SELECT l.*, m.campaign_name ads_campaign, m.ad_group_name ads_ad_group, m.keyword ads_keyword, m.match_type ads_match
    FROM leads l LEFT JOIN gclid_map m ON m.gclid = l.gclid`;
  const shape = (r) => r && ({ ...r, quality_reasons: JSON.parse(r.quality_reasons || '[]'), win_reasons: JSON.parse(r.win_reasons || '[]'), extra: r.extra ? JSON.parse(r.extra) : null,
    channel: channelOf(r), campaign: r.ads_campaign || r.utm_campaign || null, keyword: r.ads_keyword || r.utm_term || null });
  const get = (id) => shape(db.prepare(`${SELECT} WHERE l.id = ?`).get(id));

  // old = true: khách cũ nhất trước (danh sách lead "Đã liên hệ" treo lâu từ 🔬 ⏳)
  function list({ days = 30, status = '', quality = '', q = '', limit = 500, onlySale = '', old = false, sort = '' } = {}) {
    const { since, until } = toRange(days);
    try { scorer.refresh(); } catch (e) { console.error('[leadscore]', e.message); }
    const where = ['l.created_at BETWEEN ? AND ?']; const args = [since, until];
    if (status) { where.push('l.status = ?'); args.push(status); }
    if (quality === 'valid') where.push("l.quality IN ('ok','suspect')");
    else if (quality) { where.push('l.quality = ?'); args.push(quality); }
    if (onlySale) { where.push("(l.assigned_to = ? OR l.assigned_to IS NULL OR l.assigned_to = '')"); args.push(onlySale); }
    const byId = /^#(\d+)$/.exec(String(q || '').trim());
    if (byId) { where.push('l.id = ?'); args.push(Number(byId[1])); }
    else if (q) { where.push('(l.name LIKE ? OR l.phone LIKE ? OR l.email LIKE ? OR l.message LIKE ?)'); const k = `%${q}%`; args.push(k, k, k, k); }
    const order = sort === 'score' ? "CASE WHEN l.status IN ('new','contacted') THEN 0 ELSE 1 END, COALESCE(l.win_score, -1) DESC, l.created_at DESC" : `l.created_at ${old ? 'ASC' : 'DESC'}`;
    const items = db.prepare(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ?`).all(...args, limit).map(shape);
    // Sale chỉ thấy lead của mình → số tổng / theo chiến dịch cũng chỉ tính lead của mình (không lộ đơn chốt, doanh thu của người khác)
    return { items, stats: stats(days, onlySale), byCampaign: byCampaign(days, onlySale), scoring: scorer.info() };
  }

  // onlySale: tên sale → chỉ tính lead giao cho sale đó hoặc chưa giao ai (giống danh sách)
  const saleWhere = (onlySale, p = '') => (onlySale ? ` AND (${p}assigned_to = ? OR ${p}assigned_to IS NULL OR ${p}assigned_to = '')` : '');
  function stats(days = 30, onlySale = '') {
    const { since, until, from: fromDate, to: toDate } = toRange(days);
    const s = db.prepare(`SELECT COUNT(*) total,
        SUM(CASE WHEN quality IN ('ok','suspect') AND status != 'junk' THEN 1 ELSE 0 END) valid,
        SUM(CASE WHEN quality = 'spam' OR status = 'junk' THEN 1 ELSE 0 END) spam,
        SUM(CASE WHEN quality = 'dup' THEN 1 ELSE 0 END) dup,
        SUM(CASE WHEN status = 'new' AND quality != 'spam' THEN 1 ELSE 0 END) fresh,
        SUM(CASE WHEN status = 'won' THEN 1 ELSE 0 END) won,
        COALESCE(SUM(CASE WHEN status = 'won' THEN value ELSE 0 END), 0) revenue,
        SUM(CASE WHEN gclid IS NOT NULL AND quality IN ('ok','suspect') AND status != 'junk' THEN 1 ELSE 0 END) ads_valid,
        SUM(CASE WHEN gclid IS NOT NULL AND status = 'won' THEN 1 ELSE 0 END) ads_won,
        COALESCE(SUM(CASE WHEN gclid IS NOT NULL AND status = 'won' THEN value ELSE 0 END), 0) ads_revenue
      FROM leads WHERE created_at BETWEEN ? AND ?${saleWhere(onlySale)}`).get(since, until, ...(onlySale ? [onlySale] : []));
    // adsCost: chi phí cả khoảng; các tỉ lệ chia theo chi phí từ ngày bắt đầu ghi nhận khách (trước đó chưa đo được khách)
    const tc = trackedCost(db, fromDate, toDate), cost = tc.cost;
    // Khách chưa liên hệ: luôn tính 30 ngày gần nhất (không theo kỳ đang xem) — cùng cách đếm với việc "N khách chưa được liên hệ"
    const f30 = db.prepare(`SELECT COUNT(*) n, MIN(created_at) oldest FROM leads WHERE status = 'new' AND quality != 'spam' AND created_at > ?${saleWhere(onlySale)}`)
      .get(Date.now() - 30 * 86_400_000, ...(onlySale ? [onlySale] : []));
    return { ...s, fresh30: f30.n, fresh30Oldest: f30.oldest, adsCost: tc.costAll, trackedCost: cost, tracking: trackingNote(tc),
      costPerLead: s.ads_valid && cost ? cost / s.ads_valid : null, costPerWon: s.ads_won && cost ? cost / s.ads_won : null,
      roas: cost ? s.ads_revenue / cost : null, closeRate: s.valid ? s.won / s.valid : null };
  }

  // Chất lượng lead theo chiến dịch / từ khóa — biết từ khóa nào ra khách mua thật
  function byCampaign(days = 30, onlySale = '') {
    const { since, until } = toRange(days);
    return db.prepare(`SELECT COALESCE(m.campaign_name, l.utm_campaign, CASE WHEN l.gclid IS NOT NULL THEN '(Google Ads)' ELSE NULL END,
          CASE l.source WHEN 'call' THEN '(Gọi điện)' WHEN 'zalo' THEN '(Zalo)' WHEN 'other' THEN '(Nhập tay)' ELSE '(' || COALESCE(l.utm_source, 'Không qua quảng cáo') || ')' END) campaign,
        COALESCE(m.keyword, l.utm_term, '') keyword,
        COUNT(*) total,
        SUM(CASE WHEN l.quality IN ('ok','suspect') AND l.status != 'junk' THEN 1 ELSE 0 END) valid,
        SUM(CASE WHEN l.quality = 'spam' OR l.status = 'junk' THEN 1 ELSE 0 END) spam,
        SUM(CASE WHEN l.status = 'won' THEN 1 ELSE 0 END) won,
        COALESCE(SUM(CASE WHEN l.status = 'won' THEN l.value ELSE 0 END), 0) revenue
      FROM leads l LEFT JOIN gclid_map m ON m.gclid = l.gclid
      WHERE l.created_at BETWEEN ? AND ?${saleWhere(onlySale, 'l.')} GROUP BY 1, 2 ORDER BY total DESC LIMIT 100`).all(since, until, ...(onlySale ? [onlySale] : []));
  }

  function csv(days = 90) {
    const rows = list({ days, limit: 100000 }).items;
    const cols = [['created_at', 'Thời gian'], ['name', 'Tên'], ['phone', 'SĐT'], ['email', 'Email'], ['message', 'Nội dung'], ['channel', 'Nguồn'],
      ['campaign', 'Chiến dịch'], ['keyword', 'Từ khóa'], ['quality', 'Chất lượng'], ['status', 'Trạng thái'], ['value', 'Giá trị đơn'], ['note', 'Ghi chú'], ['page_url', 'Trang']];
    // Ô bắt đầu bằng = + - @ (khách tự gõ vào form) → thêm ' để Excel / Sheets không chạy như công thức
    const cell = (v) => { let x = String(v ?? ''); if (/^[=+\-@\t\r]/.test(x) && !/^-?\d+(\.\d+)?$/.test(x)) x = "'" + x; return `"${x.replace(/"/g, '""')}"`; };
    const fmt = (r, k) => k === 'created_at' ? new Date(r[k] + 7 * 3600_000).toISOString().slice(0, 16).replace('T', ' ')
      : k === 'status' ? STATUSES[r[k]] : k === 'quality' ? QUALITY[r[k]] : r[k];
    return '﻿' + [cols.map((c) => cell(c[1])).join(','), ...rows.map((r) => cols.map(([k]) => cell(fmt(r, k))).join(','))].join('\r\n');
  }

  return { insert, fromConversion, addManual, update, get, list, stats, byCampaign, csv, scorer };
}

export const QUALITY = { ok: 'Tốt', suspect: 'Nghi ngờ', spam: 'Rác/ảo', dup: 'Trùng' };

export function channelOf(l) {
  if (l.source === 'call') return 'Gọi điện';
  if (l.source === 'zalo') return 'Zalo';
  if (l.source === 'other') return 'Nhập tay';
  if (l.gclid) return 'Google Ads';
  if (/maps\.google\.|google\.[a-z.]+\/maps|com\.google\.android\.apps\.maps|maps\.app\.goo\.gl/i.test(l.referrer || '')) return 'Google Maps';
  if (l.utm_source) return `${l.utm_source}`;
  if (l.referrer) { try { const h = new URL(l.referrer).hostname.replace(/^www\./, ''); if (/google\./.test(h)) return 'Google tự nhiên'; if (/facebook|fb\.|instagram/.test(h)) return 'Facebook'; return h; } catch { /* */ } }
  return 'Truy cập trực tiếp';
}
