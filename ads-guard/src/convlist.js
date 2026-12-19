// Danh sách chuyển đổi: xem từng chuyển đổi trên website (gọi, Zalo, form, mua hàng…), lọc theo loại / nguồn /
// chiến dịch / trạng thái đẩy về Google Ads / đáng ngờ, tổng hợp nhanh, xem hành trình, tải Excel.
// Không trả tên / SĐT khách — chỉ mã lead, trạng thái và chất lượng.
import { DUP_MS, orderKey, NO_ORDER } from './convdup.js';
import { channelOf } from './leads.js';
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); // tin Telegram dạng HTML

const UP = { sent: 'Đã đẩy về Ads', pending: 'Chờ đẩy', skipped: 'Không đẩy (có lý do)', error: 'Lỗi đẩy', none: 'Không có mã click Google', retracted: 'Đã rút khỏi Ads' };
export const UPLOAD_LABELS = UP;
// Tên loại chuyển đổi dễ đọc (tên gốc vẫn dùng để lọc)
const NAMES = { form_submit: 'Gửi form', form: 'Gửi form', call_click: 'Bấm gọi', call: 'Cuộc gọi', phone_click: 'Bấm gọi', zalo_click: 'Bấm Zalo', zalo: 'Zalo',
  messenger_click: 'Bấm Messenger', directions_click: 'Bấm chỉ đường', email_click: 'Bấm email', purchase: 'Mua hàng', add_to_cart: 'Thêm giỏ hàng', begin_checkout: 'Bắt đầu thanh toán', sign_up: 'Đăng ký',
  booking: 'Đặt lịch', lead: 'Để lại thông tin', conversion: 'Chuyển đổi' };
export const nameLabel = (n) => NAMES[n] || String(n || 'Chuyển đổi').replace(/_/g, ' ');
const LEAD_ST = { new: 'Mới', contacted: 'Đã liên hệ', won: 'Chốt đơn', lost: 'Không mua', junk: 'Rác' };
const LEAD_Q = { ok: 'Tốt', suspect: 'Nghi ngờ', spam: 'Rác/ảo', dup: 'Trùng' };

export function deviceOf(ua) {
  const u = String(ua || '');
  if (!u) return 'Không rõ';
  if (/iPad|Tablet/i.test(u)) return 'Máy tính bảng';
  if (/Mobi|Android|iPhone/i.test(u)) return 'Điện thoại';
  return 'Máy tính';
}
// Nhóm nguồn lớn để lọc nhanh
export function groupOf(ch) {
  if (ch === 'Google Ads') return 'ads';
  if (ch === 'Google tự nhiên') return 'organic';
  if (/facebook|fb|instagram|zalo|tiktok|youtube/i.test(ch)) return 'social';
  if (ch === 'Truy cập trực tiếp') return 'direct';
  return 'other';
}
export const GROUPS = { ads: 'Google Ads', organic: 'Google tự nhiên', social: 'Mạng xã hội', direct: 'Truy cập trực tiếp', other: 'Nguồn khác' };

function uploadOf(r) {
  if (r.retract === 2) return 'retracted';
  if (r.uploaded_to_ads === 1) return 'sent';
  if (r.uploaded_to_ads === -1) return 'error';
  if (r.uploaded_to_ads === 2) return 'skipped';
  if (!r.gclid && !r.gbraid && !r.wbraid) return 'none';
  if (r.suspicious) return 'skipped'; // đáng ngờ → hệ thống không gửi
  return 'pending';
}

// Xác nhận liên hệ thật (convcheck.js): Zalo OA nhận tin / sale xác nhận / bấm gọi có mở trình gọi
function checkOf(r) {
  if (r.handled === 'junk') return 'Sale đánh dấu rác';
  if (r.confirmed_at) return r.confirm_src === 'zalo_oa' ? 'Đã nhắn Zalo OA' : 'Sale xác nhận';
  if (r.chk_left === 1) return r.chk_away == null ? 'Đã mở trình gọi' : `Đã mở trình gọi · rời trang ${Math.round(r.chk_away / 1000)} giây`;
  if (r.chk_left === 0) return 'Không mở trình gọi';
  if (r.handled === 'none') return 'Sale: không phải khách';
  return '';
}

const DAY = 86400_000, SESSION_WIN = 30 * 60_000, TWIN_WIN = DUP_MS; // quy tắc trùng dùng chung: convdup.js
export const DUP_KIND = { session: 'Bắn 2 lần trong cùng phiên (thẻ đo bị lặp)', ip: 'Cùng IP, cùng loại trong 24 giờ', lead: 'Lead trùng SĐT với lead cũ', order: 'Gửi lặp cùng mã đơn hàng' };

export function makeConvList({ db, settings = null, telegram = null, dashUrl = () => '', now = () => Date.now() }) {
  const opt = (k) => (settings?.get(k) ?? '') !== '0'; // mặc định bật

  const cols = new Set(db.prepare('PRAGMA table_info(conversions)').all().map((c) => c.name));
  const retract = cols.has('retract') ? 'c.retract' : '0';

  function rows(range) {
    const raw = db.prepare(`SELECT c.id, c.session_id, c.visitor_id, c.ip, c.name, c.event_id, c.value, c.currency, c.gclid, c.gbraid, c.wbraid, c.utm_source, c.utm_campaign, c.page_url, c.created_at,
        c.suspicious, c.uploaded_to_ads, c.upload_error, ${retract} retract, c.confirmed_at, c.confirm_src, c.chk_left, c.chk_away, c.handled,
        s.utm_term, s.utm_medium, s.referrer, s.landing_url, s.user_agent, s.fraud_score, s.utm_source s_utm_source,
        m.campaign_name, m.ad_group_name, m.keyword, m.match_type,
        l.id lead_id, l.status lead_status, l.quality lead_quality, l.source lead_source
      FROM conversions c LEFT JOIN sessions s ON s.id = c.session_id LEFT JOIN gclid_map m ON m.gclid = c.gclid
      LEFT JOIN leads l ON l.conv_id = c.id
      WHERE c.created_at BETWEEN ? AND ? ORDER BY c.created_at DESC LIMIT 50000`).all(range.since - DAY, range.until);
    const seen = new Set();
    const uniq = raw.filter((r) => !seen.has(r.id) && seen.add(r.id));
    // Kiểm tra trùng: duyệt từ cũ → mới (lấy thêm 1 ngày trước khoảng để bắt trùng ở đầu khoảng)
    const lastS = new Map(), lastI = new Map(), lastV = new Map(), lastO = new Map();
    for (const r of [...uniq].sort((a, b) => a.created_at - b.created_at || a.id - b.id)) {
      // Có mã đơn hàng: trùng chỉ khi cùng mã; đơn khác mã luôn giữ (không xét phiên / IP / thời gian)
      const ko = orderKey(r.event_id);
      if (ko) { const po = lastO.get(ko); if (po) r.dup = { kind: 'order', of: po.id, sec: Math.round((r.created_at - po.created_at) / 1000) }; else { lastO.set(ko, r); if (r.lead_quality === 'dup') r.dup = { kind: 'lead' }; } continue; }
      const ks = r.session_id ? r.session_id + '|' + r.name : null, ki = r.ip ? r.ip + '|' + r.name : null, kv = r.visitor_id ? r.visitor_id + '|' + r.name : null;
      const ps = ks && lastS.get(ks), pi = ki && lastI.get(ki), pv = kv && lastV.get(kv);
      if (ps && r.created_at - ps.created_at <= SESSION_WIN) r.dup = { kind: 'session', of: ps.id, sec: Math.round((r.created_at - ps.created_at) / 1000) };
      // Cùng thiết bị, khác phiên / khác IP, cách nhau ≤ 2 giây: mã theo dõi chạy 2 bản (trước đây không bị coi là trùng)
      else if (pv && r.created_at - pv.created_at <= TWIN_WIN) r.dup = { kind: 'session', of: pv.id, sec: 0 };
      else if (pi && pi.session_id !== r.session_id && r.created_at - pi.created_at < DAY) r.dup = { kind: 'ip', of: pi.id, sec: Math.round((r.created_at - pi.created_at) / 1000) };
      else if (r.lead_quality === 'dup') r.dup = { kind: 'lead' };
      if (ks) lastS.set(ks, r); if (ki) lastI.set(ki, r); if (kv) lastV.set(kv, r);
    }
    const inRange = uniq.filter((r) => r.created_at >= range.since);
    const ipCount = new Map();
    for (const r of inRange) if (r.ip) ipCount.set(r.ip, (ipCount.get(r.ip) || 0) + 1);
    return inRange.map((r) => {
      const ck = !!(r.gclid || r.gbraid || r.wbraid);
      const channel = channelOf({ source: r.lead_source, gclid: ck ? (r.gclid || 'braid') : null, utm_source: r.utm_source || r.s_utm_source, referrer: r.referrer });
      return {
        id: r.id, at: r.created_at, name: r.name || 'conversion', value: Number(r.value || 0), currency: r.currency || 'VND', ip: r.ip || '',
        channel, group: groupOf(channel), campaign: r.campaign_name || r.utm_campaign || (ck ? '(Google Ads)' : ''), ad_group: r.ad_group_name || '',
        keyword: r.keyword || r.utm_term || '', match: r.match_type || '', device: deviceOf(r.user_agent), page: r.page_url || '', landing: r.landing_url || '',
        gclid: ck, suspicious: !!r.suspicious, fraud: Number(r.fraud_score || 0), repeat_ip: r.ip ? ipCount.get(r.ip) : 1, check: checkOf(r),
        upload: uploadOf(r), upload_error: r.upload_error || (r.suspicious && !r.uploaded_to_ads && ck ? 'Đáng ngờ click ảo — không đẩy' : ''), label: nameLabel(r.name),
        lead: r.lead_id ? { id: r.lead_id, status: r.lead_status, quality: r.lead_quality } : null,
        dup: r.dup ? { ...r.dup, label: DUP_KIND[r.dup.kind], pushed: r.uploaded_to_ads === 1 } : null,
      };
    });
  }

  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase();
  function apply(all, f = {}) {
    const q = norm(f.q).trim();
    return all.filter((r) => (!f.name || r.name === f.name) && (!f.group || r.group === f.group) && (!f.campaign || r.campaign === f.campaign)
      && (!f.upload || r.upload === f.upload) && (!f.device || r.device === f.device)
      && (!f.quality || (f.quality === 'suspicious' ? r.suspicious : f.quality === 'repeat' ? r.repeat_ip >= 2 : f.quality === 'dup' ? !!r.dup : f.quality === 'dup_pushed' ? !!r.dup?.pushed : !r.suspicious && !r.dup))
      && (!f.lead || (f.lead === 'yes' ? !!r.lead : f.lead === 'no' ? !r.lead : r.lead?.status === f.lead))
      && (!q || norm([r.page, r.ip, r.campaign, r.keyword, r.name, r.label, r.channel, r.ad_group, r.lead ? '#' + r.lead.id : ''].join(' ')).includes(q)));
  }
  const count = (arr, k) => { const m = new Map(); for (const r of arr) { const v = r[k] || ''; m.set(v, (m.get(v) || 0) + 1); } return [...m].sort((a, b) => b[1] - a[1]).map(([key, n]) => ({ key, n })); };

  function summary(arr) {
    const sum = (fn) => arr.reduce((a, r) => a + (fn(r) ? 1 : 0), 0);
    const ads = arr.filter((r) => r.gclid);
    return {
      total: arr.length, value: arr.reduce((a, r) => a + r.value, 0), valid: sum((r) => !r.suspicious && !r.dup), suspicious: sum((r) => r.suspicious),
      repeat: sum((r) => r.repeat_ip >= 2), ads: ads.length, withLead: sum((r) => r.lead),
      dup: sum((r) => r.dup), dupPushed: sum((r) => r.dup?.pushed), dupKind: Object.fromEntries(Object.keys(DUP_KIND).map((k) => [k, sum((r) => r.dup?.kind === k)])),
      upload: Object.fromEntries(Object.keys(UP).map((k) => [k, sum((r) => r.upload === k)])),
      byName: count(arr, 'name'), byGroup: count(arr, 'group'), byCampaign: count(arr.filter((r) => r.campaign), 'campaign').slice(0, 30), byDevice: count(arr, 'device'),
    };
  }

  // Danh sách có lọc + chia trang. Tổng hợp tính trên toàn khoảng ngày (để ô đếm không đổi khi bấm lọc) và trên phần đã lọc.
  function list(range, f = {}, { offset = 0, limit = 50, sort = 'new' } = {}) {
    const all = rows(range), hit = apply(all, f);
    if (sort === 'old') hit.reverse(); else if (sort === 'value') hit.sort((a, b) => b.value - a.value || b.at - a.at);
    const o = Math.max(0, Number(offset) || 0), l = Math.min(200, Math.max(1, Number(limit) || 50));
    return { range: { from: range.from, to: range.to }, total: hit.length, offset: o, items: hit.slice(o, o + l), summary: summary(all), filtered: summary(hit),
      options: { labels: Object.fromEntries(count(all, 'name').map((x) => [x.key, nameLabel(x.key)])), names: count(all, 'name').map((x) => x.key), campaigns: count(all.filter((r) => r.campaign), 'campaign').map((x) => x.key), devices: count(all, 'device').map((x) => x.key) } };
  }

  // Chi tiết 1 chuyển đổi: hành trình các trang trong phiên, lý do đáng ngờ, trạng thái đẩy, lead đi kèm
  function detail(id) {
    const c = db.prepare('SELECT * FROM conversions WHERE id = ?').get(Number(id));
    if (!c) return null;
    const s = c.session_id ? db.prepare('SELECT * FROM sessions WHERE id = ?').get(c.session_id) : null;
    const pages = c.session_id ? db.prepare('SELECT url, duration_ms, max_scroll, clicks FROM pages WHERE sid = ? ORDER BY rowid').all(c.session_id) : [];
    const lead = db.prepare('SELECT id, status, quality, quality_reasons, value FROM leads WHERE conv_id = ?').get(c.id);
    const m = c.gclid ? db.prepare('SELECT * FROM gclid_map WHERE gclid = ?').get(c.gclid) : null;
    const prev = c.ip ? db.prepare('SELECT COUNT(*) n FROM conversions WHERE ip = ? AND id != ? AND created_at > ?').get(c.ip, c.id, c.created_at - 30 * 86400_000).n : 0;
    let meta = null; try { meta = c.meta ? JSON.parse(c.meta) : null; } catch { meta = null; }
    // Trùng: bản gốc trước đó (cùng phiên 30 phút / cùng IP 24 giờ) và các bản lặp sau nó
    const ko = orderKey(c.event_id);
    const before = `name = ? AND id != ? AND (created_at < ? OR (created_at = ? AND id < ?)) AND ${NO_ORDER()}`;
    const bArgs = [c.name, c.id, c.created_at, c.created_at, c.id];
    // Có mã đơn hàng: bản gốc = dòng cũ hơn cùng mã đơn (đơn khác mã không bao giờ là trùng)
    const po = ko ? db.prepare('SELECT id, created_at, uploaded_to_ads FROM conversions WHERE event_id = ? AND id != ? AND (created_at < ? OR (created_at = ? AND id < ?)) ORDER BY created_at, id LIMIT 1').get(ko, c.id, c.created_at, c.created_at, c.id) : null;
    const ps = ko ? null : (c.session_id ? db.prepare(`SELECT id, created_at, uploaded_to_ads FROM conversions WHERE session_id = ? AND ${before} AND created_at >= ? ORDER BY created_at DESC, id DESC LIMIT 1`).get(c.session_id, ...bArgs, c.created_at - SESSION_WIN) : null)
      || (c.visitor_id ? db.prepare(`SELECT id, created_at, uploaded_to_ads FROM conversions WHERE visitor_id = ? AND ${before} AND created_at >= ? ORDER BY created_at DESC, id DESC LIMIT 1`).get(c.visitor_id, ...bArgs, c.created_at - TWIN_WIN) : null);
    const pi = !ps && !ko && c.ip ? db.prepare(`SELECT id, created_at, uploaded_to_ads FROM conversions WHERE ip = ? AND COALESCE(session_id, '') != COALESCE(?, '') AND ${before} AND created_at > ? ORDER BY created_at DESC, id DESC LIMIT 1`).get(c.ip, c.session_id, ...bArgs, c.created_at - DAY) : null;
    const p0 = ps || pi;
    const dup = po ? { kind: 'order', label: DUP_KIND.order, of: po.id, sec: Math.round((c.created_at - po.created_at) / 1000), pushed: c.uploaded_to_ads === 1 } : p0 ? { kind: ps ? 'session' : 'ip', label: DUP_KIND[ps ? 'session' : 'ip'], of: p0.id, sec: Math.round((c.created_at - p0.created_at) / 1000), pushed: c.uploaded_to_ads === 1 }
      : lead?.quality === 'dup' ? { kind: 'lead', label: DUP_KIND.lead, pushed: c.uploaded_to_ads === 1 } : null;
    const copies = ko ? db.prepare('SELECT id FROM conversions WHERE event_id = ? AND id != ? AND (created_at > ? OR (created_at = ? AND id > ?)) ORDER BY created_at LIMIT 20').all(ko, c.id, c.created_at, c.created_at, c.id).map((x) => x.id)
      : c.session_id ? db.prepare(`SELECT id FROM conversions WHERE session_id = ? AND name = ? AND id != ? AND created_at >= ? AND created_at <= ? AND (created_at > ? OR id > ?) AND ${NO_ORDER()} ORDER BY created_at LIMIT 20`)
      .all(c.session_id, c.name, c.id, c.created_at, c.created_at + SESSION_WIN, c.created_at, c.id).map((x) => x.id) : [];
    let reasons = []; try { reasons = JSON.parse(s?.fraud_reasons || '[]'); } catch { reasons = []; }
    let lr = []; try { lr = JSON.parse(lead?.quality_reasons || '[]'); } catch { lr = []; }
    return {
      id: c.id, at: c.created_at, name: c.name, label: nameLabel(c.name), value: c.value, page: c.page_url, ip: c.ip, suspicious: !!c.suspicious,
      upload: uploadOf({ ...c, retract: c.retract || 0 }), upload_error: c.upload_error || (c.suspicious && !c.uploaded_to_ads && (c.gclid || c.gbraid || c.wbraid) ? 'Đáng ngờ click ảo — không đẩy' : ''),
      ads: m ? { campaign: m.campaign_name, ad_group: m.ad_group_name, keyword: m.keyword, match: m.match_type } : null, gclid: !!(c.gclid || c.gbraid || c.wbraid),
      click_id: c.gclid ? 'gclid' : c.gbraid ? 'gbraid (iPhone)' : c.wbraid ? 'wbraid (iPhone, web → ứng dụng)' : '', check: checkOf(c),
      session: s ? { landing: s.landing_url, referrer: s.referrer, device: deviceOf(s.user_agent), started: s.started_at, duration_ms: s.duration_ms, pageviews: s.pageviews,
        fraud: s.fraud_score, reasons, utm: { source: s.utm_source, medium: s.utm_medium, campaign: s.utm_campaign, term: s.utm_term } } : null,
      pages: pages.map((p) => ({ url: p.url, sec: Math.round((p.duration_ms || 0) / 1000), scroll: p.max_scroll, clicks: p.clicks })),
      sameIp30d: prev, meta: meta && typeof meta === 'object' ? Object.fromEntries(Object.entries(meta).filter(([k]) => !/phone|sdt|email|name|ten/i.test(k)).slice(0, 12)) : null,
      lead: lead ? { id: lead.id, status: lead.status, quality: lead.quality, reasons: lr, value: lead.value } : null, dup, copies,
    };
  }

  // Cột Excel: theo cột đang hiện trên bảng (cols), mặc định đủ cột
  const T = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');
  const CSV_COLS = {
    at: ['Thời gian', (r) => T(r.at)], name: ['Loại', (r) => r.label], value: ['Giá trị', (r) => r.value], channel: ['Nguồn', (r) => r.channel],
    campaign: ['Chiến dịch', (r) => r.campaign], ad_group: ['Nhóm QC', (r) => r.ad_group], keyword: ['Từ khóa', (r) => r.keyword], match: ['Kiểu khớp', (r) => r.match],
    device: ['Thiết bị', (r) => r.device], page: ['Trang chuyển đổi', (r) => r.page], landing: ['Trang vào đầu', (r) => r.landing], ip: ['IP', (r) => r.ip],
    repeat: ['Số lần cùng IP', (r) => r.repeat_ip], fraud: ['Điểm click ảo', (r) => r.fraud], suspicious: ['Đáng ngờ', (r) => r.suspicious ? 'Có' : ''],
    dup: ['Trùng', (r) => r.dup ? r.dup.label + (r.dup.of ? ` (bản gốc #${r.dup.of})` : '') : ''],
    upload: ['Đẩy về Google Ads', (r) => UP[r.upload]], upload_error: ['Lý do / lỗi đẩy', (r) => r.upload_error], check: ['Xác nhận liên hệ', (r) => r.check],
    lead: ['Mã lead', (r) => r.lead ? '#' + r.lead.id : ''], lead_status: ['Trạng thái lead', (r) => r.lead ? LEAD_ST[r.lead.status] || r.lead.status : ''],
    lead_quality: ['Chất lượng lead', (r) => r.lead ? LEAD_Q[r.lead.quality] || r.lead.quality : ''], id: ['Mã chuyển đổi', (r) => '#' + r.id],
  };
  function csv(range, f = {}, cols = null) {
    const items = apply(rows(range), f);
    const keys = (Array.isArray(cols) && cols.length ? ['at', ...cols.filter((k) => k !== 'at')] : Object.keys(CSV_COLS)).filter((k) => CSV_COLS[k]);
    const cell = (v) => { let x = String(v ?? ''); if (/^[=+\-@\t\r]/.test(x)) x = "'" + x; return `"${x.replace(/"/g, '""')}"`; };
    const lines = items.map((r) => keys.map((k) => cell(CSV_COLS[k][1](r))).join(','));
    return { n: items.length, text: '\uFEFF' + [keys.map((k) => cell(CSV_COLS[k][0])).join(','), ...lines].join('\r\n') };
  }

  // Tự bỏ chuyển đổi trùng trong cùng phiên (thẻ đo bắn 2 lần) trước khi đẩy về Google Ads — chỉ đánh dấu bản chưa gửi
  function markDups({ sid = null, at = now() } = {}) {
    if (!opt('conv.dedupe')) return 0;
    // Dòng có mã đơn hàng không bị đánh dấu trùng theo phiên / thời gian (quy tắc chung: convdup.js); gửi lặp cùng mã đã bị
    // chặn từ lúc tiếp nhận (mã sự kiện trùng)
    const cand = db.prepare(`SELECT c.id, c.session_id, c.visitor_id, c.name, c.created_at FROM conversions c WHERE c.uploaded_to_ads = 0 AND c.session_id IS NOT NULL
      AND c.created_at > ? AND ${NO_ORDER('c')} ${sid ? 'AND c.session_id = ?' : ''}`).all(...(sid ? [at - 3 * DAY, sid] : [at - 3 * DAY]));
    const prevQ = db.prepare(`SELECT id, created_at FROM conversions WHERE name = ? AND id != ? AND (created_at < ? OR (created_at = ? AND id < ?)) AND ${NO_ORDER()}
      AND ((session_id = ? AND created_at >= ?) OR (? IS NOT NULL AND visitor_id = ? AND created_at >= ?)) ORDER BY created_at DESC, id DESC LIMIT 1`);
    const up = db.prepare("UPDATE conversions SET uploaded_to_ads = 2, upload_error = ? WHERE id = ? AND uploaded_to_ads = 0");
    let n = 0;
    for (const c of cand) {
      const p = prevQ.get(c.name, c.id, c.created_at, c.created_at, c.id, c.session_id, c.created_at - SESSION_WIN, c.visitor_id, c.visitor_id, c.created_at - TWIN_WIN);
      if (p) n += up.run(`Trùng: cùng phiên đã có chuyển đổi #${p.id} cách ${Math.max(0, Math.round((c.created_at - p.created_at) / 1000))} giây — không đẩy`, c.id).changes;
    }
    return n;
  }

  // Báo cáo chuyển đổi đáng ngờ & trùng 7 ngày qua (Telegram, thứ Hai từ 9h)
  function weeklyText(at = now()) {
    const vd = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
    const until = Date.parse(vd(at) + 'T00:00:00+07:00') - 1, since = until + 1 - 7 * DAY;
    const all = rows({ since, until, from: vd(since), to: vd(until) }), S = summary(all);
    if (!S.total) return null;
    const money = (v) => new Intl.NumberFormat('vi-VN').format(Math.round(v || 0)) + ' ₫';
    const dd = (d) => d.split('-').reverse().slice(0, 2).join('/');
    const ipTop = [...all.filter((r) => r.repeat_ip >= 2).reduce((m, r) => m.set(r.ip, (m.get(r.ip) || 0) + 1), new Map())].sort((a, b) => b[1] - a[1]).slice(0, 3);
    const sus = all.filter((r) => r.suspicious);
    const pct = (a) => S.total ? ` (${Math.round(a / S.total * 100)}%)` : '';
    const L = [`🧾 <b>Chuyển đổi tuần ${dd(vd(since))} – ${dd(vd(until))}</b>`, `Tổng: <b>${S.total}</b>${S.value ? ` · giá trị ${money(S.value)}` : ''} · hợp lệ ${S.valid}${pct(S.valid)}`];
    L.push(`${S.suspicious ? '🔴' : '🟢'} Đáng ngờ (click ảo): <b>${S.suspicious}</b>${pct(S.suspicious)}`);
    if (sus.length) { const byCamp = [...sus.reduce((m, r) => m.set(r.campaign || r.channel, (m.get(r.campaign || r.channel) || 0) + 1), new Map())].sort((a, b) => b[1] - a[1]).slice(0, 3);
      L.push(`   nhiều nhất: ${byCamp.map(([k, n]) => `${esc(k)} (${n})`).join(', ')}`); }
    L.push(`${S.dup ? '🟠' : '🟢'} Trùng: <b>${S.dup}</b>${S.dup ? ` — cùng phiên ${S.dupKind.session}, cùng IP ${S.dupKind.ip}, lead trùng ${S.dupKind.lead}` : ''}`);
    if (S.dupPushed) L.push(`   ⚠️ ${S.dupPushed} chuyển đổi trùng đã lỡ đẩy về Google Ads → số trong Ads đang cao hơn thật`);
    if (ipTop.length) L.push(`🔁 IP chuyển đổi nhiều lần: ${ipTop.map(([ip, n]) => `${esc(ip)} ×${n}`).join(', ')}`);
    L.push(`${S.upload.error ? '🔴' : '🟢'} Lỗi đẩy về Google Ads: <b>${S.upload.error}</b> · đã đẩy ${S.upload.sent}`);
    const base = dashUrl();
    if (base) L.push(`<a href="${base}/conversions?quality=${S.suspicious ? 'suspicious' : 'dup'}">Mở danh sách chuyển đổi</a>`);
    return L.join('\n');
  }
  async function weekly(at = now(), { force = false } = {}) {
    if (!telegram?.enabled?.()) return { ok: false, message: 'Chưa kết nối Telegram (Kết nối → Telegram)' };
    let key = null;
    if (!force) {
      const vn = new Date(at + 7 * 3600_000);
      if (!opt('conv.weekly') || vn.getUTCDay() !== 1 || vn.getUTCHours() < 9) return { ok: false };
      key = `convweekly|${vn.toISOString().slice(0, 10)}`;
      if (db.prepare('SELECT 1 FROM alerts_sent WHERE key = ?').get(key)) return { ok: false };
    }
    const text = weeklyText(at);
    if (!text) return { ok: false, message: 'Tuần qua chưa có chuyển đổi nào để báo cáo' };
    await telegram.send(text);
    // ghi "đã gửi" SAU khi gửi được: Telegram lỗi thì lần chạy sau còn gửi lại, không mất báo cáo cả tuần
    if (key) db.prepare('INSERT OR IGNORE INTO alerts_sent (key, at) VALUES (?,?)').run(key, at);
    return { ok: true, message: 'Đã gửi báo cáo qua Telegram' };
  }
  const config = () => ({ dedupe: opt('conv.dedupe'), weekly: opt('conv.weekly'), telegram: !!telegram?.enabled?.() });
  function setConfig(b = {}) {
    if ('dedupe' in b) settings.set({ 'conv.dedupe': b.dedupe ? '1' : '0' });
    if ('weekly' in b) settings.set({ 'conv.weekly': b.weekly ? '1' : '0' });
    let marked = 0; if (b.dedupe) marked = markDups();
    return { ...config(), marked };
  }

  return { list, detail, csv, rows, markDups, weekly, weeklyText, config, setConfig };
}
