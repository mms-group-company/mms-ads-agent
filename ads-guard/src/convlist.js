// Danh sách chuyển đổi: xem từng chuyển đổi trên website (gọi, Zalo, form, mua hàng…), lọc theo loại / nguồn /
// chiến dịch / trạng thái đẩy về Google Ads / đáng ngờ, tổng hợp nhanh, xem hành trình, tải Excel.
// Không trả tên / SĐT khách — chỉ mã lead, trạng thái và chất lượng.
import { channelOf } from './leads.js';

const UP = { sent: 'Đã đẩy về Ads', pending: 'Chờ đẩy', skipped: 'Không đẩy (có lý do)', error: 'Lỗi đẩy', none: 'Không có mã click Google', retracted: 'Đã rút khỏi Ads' };
export const UPLOAD_LABELS = UP;
// Tên loại chuyển đổi dễ đọc (tên gốc vẫn dùng để lọc)
const NAMES = { form_submit: 'Gửi form', form: 'Gửi form', call_click: 'Bấm gọi', call: 'Cuộc gọi', phone_click: 'Bấm gọi', zalo_click: 'Bấm Zalo', zalo: 'Zalo',
  messenger_click: 'Bấm Messenger', email_click: 'Bấm email', purchase: 'Mua hàng', add_to_cart: 'Thêm giỏ hàng', begin_checkout: 'Bắt đầu thanh toán', sign_up: 'Đăng ký',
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
  if (!r.gclid) return 'none';
  if (r.suspicious) return 'skipped'; // đáng ngờ → hệ thống không gửi
  return 'pending';
}

export function makeConvList({ db, now = () => Date.now() }) {
  const cols = new Set(db.prepare('PRAGMA table_info(conversions)').all().map((c) => c.name));
  const retract = cols.has('retract') ? 'c.retract' : '0';

  function rows(range) {
    const raw = db.prepare(`SELECT c.id, c.session_id, c.ip, c.name, c.value, c.currency, c.gclid, c.utm_source, c.utm_campaign, c.page_url, c.created_at,
        c.suspicious, c.uploaded_to_ads, c.upload_error, ${retract} retract,
        s.utm_term, s.utm_medium, s.referrer, s.landing_url, s.user_agent, s.fraud_score, s.utm_source s_utm_source,
        m.campaign_name, m.ad_group_name, m.keyword, m.match_type,
        l.id lead_id, l.status lead_status, l.quality lead_quality, l.source lead_source
      FROM conversions c LEFT JOIN sessions s ON s.id = c.session_id LEFT JOIN gclid_map m ON m.gclid = c.gclid
      LEFT JOIN leads l ON l.conv_id = c.id
      WHERE c.created_at BETWEEN ? AND ? ORDER BY c.created_at DESC LIMIT 50000`).all(range.since, range.until);
    const ipCount = new Map();
    for (const r of raw) if (r.ip) ipCount.set(r.ip, (ipCount.get(r.ip) || 0) + 1);
    const seen = new Set();
    return raw.filter((r) => !seen.has(r.id) && seen.add(r.id)).map((r) => {
      const channel = channelOf({ source: r.lead_source, gclid: r.gclid, utm_source: r.utm_source || r.s_utm_source, referrer: r.referrer });
      return {
        id: r.id, at: r.created_at, name: r.name || 'conversion', value: Number(r.value || 0), currency: r.currency || 'VND', ip: r.ip || '',
        channel, group: groupOf(channel), campaign: r.campaign_name || r.utm_campaign || (r.gclid ? '(Google Ads)' : ''), ad_group: r.ad_group_name || '',
        keyword: r.keyword || r.utm_term || '', match: r.match_type || '', device: deviceOf(r.user_agent), page: r.page_url || '', landing: r.landing_url || '',
        gclid: !!r.gclid, suspicious: !!r.suspicious, fraud: Number(r.fraud_score || 0), repeat_ip: r.ip ? ipCount.get(r.ip) : 1,
        upload: uploadOf(r), upload_error: r.upload_error || (r.suspicious && !r.uploaded_to_ads && r.gclid ? 'Đáng ngờ click ảo — không đẩy' : ''), label: nameLabel(r.name),
        lead: r.lead_id ? { id: r.lead_id, status: r.lead_status, quality: r.lead_quality } : null,
      };
    });
  }

  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase();
  function apply(all, f = {}) {
    const q = norm(f.q).trim();
    return all.filter((r) => (!f.name || r.name === f.name) && (!f.group || r.group === f.group) && (!f.campaign || r.campaign === f.campaign)
      && (!f.upload || r.upload === f.upload) && (!f.device || r.device === f.device)
      && (!f.quality || (f.quality === 'suspicious' ? r.suspicious : f.quality === 'repeat' ? r.repeat_ip >= 2 : !r.suspicious))
      && (!f.lead || (f.lead === 'yes' ? !!r.lead : f.lead === 'no' ? !r.lead : r.lead?.status === f.lead))
      && (!q || norm([r.page, r.ip, r.campaign, r.keyword, r.name, r.label, r.channel, r.ad_group, r.lead ? '#' + r.lead.id : ''].join(' ')).includes(q)));
  }
  const count = (arr, k) => { const m = new Map(); for (const r of arr) { const v = r[k] || ''; m.set(v, (m.get(v) || 0) + 1); } return [...m].sort((a, b) => b[1] - a[1]).map(([key, n]) => ({ key, n })); };

  function summary(arr) {
    const sum = (fn) => arr.reduce((a, r) => a + (fn(r) ? 1 : 0), 0);
    const ads = arr.filter((r) => r.gclid);
    return {
      total: arr.length, value: arr.reduce((a, r) => a + r.value, 0), valid: sum((r) => !r.suspicious), suspicious: sum((r) => r.suspicious),
      repeat: sum((r) => r.repeat_ip >= 2), ads: ads.length, withLead: sum((r) => r.lead),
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
    let reasons = []; try { reasons = JSON.parse(s?.fraud_reasons || '[]'); } catch { reasons = []; }
    let lr = []; try { lr = JSON.parse(lead?.quality_reasons || '[]'); } catch { lr = []; }
    return {
      id: c.id, at: c.created_at, name: c.name, label: nameLabel(c.name), value: c.value, page: c.page_url, ip: c.ip, suspicious: !!c.suspicious,
      upload: uploadOf({ ...c, retract: c.retract || 0 }), upload_error: c.upload_error || (c.suspicious && !c.uploaded_to_ads && c.gclid ? 'Đáng ngờ click ảo — không đẩy' : ''),
      ads: m ? { campaign: m.campaign_name, ad_group: m.ad_group_name, keyword: m.keyword, match: m.match_type } : null, gclid: !!c.gclid,
      session: s ? { landing: s.landing_url, referrer: s.referrer, device: deviceOf(s.user_agent), started: s.started_at, duration_ms: s.duration_ms, pageviews: s.pageviews,
        fraud: s.fraud_score, reasons, utm: { source: s.utm_source, medium: s.utm_medium, campaign: s.utm_campaign, term: s.utm_term } } : null,
      pages: pages.map((p) => ({ url: p.url, sec: Math.round((p.duration_ms || 0) / 1000), scroll: p.max_scroll, clicks: p.clicks })),
      sameIp30d: prev, meta: meta && typeof meta === 'object' ? Object.fromEntries(Object.entries(meta).filter(([k]) => !/phone|sdt|email|name|ten/i.test(k)).slice(0, 12)) : null,
      lead: lead ? { id: lead.id, status: lead.status, quality: lead.quality, reasons: lr, value: lead.value } : null,
    };
  }

  function csv(range, f = {}) {
    const items = apply(rows(range), f);
    const cell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
    const t = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');
    const head = ['Thời gian', 'Loại', 'Giá trị', 'Nguồn', 'Chiến dịch', 'Nhóm QC', 'Từ khóa', 'Thiết bị', 'Trang', 'IP', 'Số lần cùng IP', 'Đáng ngờ', 'Đẩy về Google Ads', 'Lỗi đẩy', 'Lead', 'Trạng thái lead', 'Chất lượng lead'];
    const lines = items.map((r) => [t(r.at), r.label, r.value, r.channel, r.campaign, r.ad_group, r.keyword, r.device, r.page, r.ip, r.repeat_ip, r.suspicious ? 'Có' : '', UP[r.upload], r.upload_error,
      r.lead ? '#' + r.lead.id : '', r.lead ? LEAD_ST[r.lead.status] || r.lead.status : '', r.lead ? LEAD_Q[r.lead.quality] || r.lead.quality : ''].map(cell).join(','));
    return { n: items.length, text: '﻿' + [head.map(cell).join(','), ...lines].join('\r\n') };
  }

  return { list, detail, csv, rows };
}
