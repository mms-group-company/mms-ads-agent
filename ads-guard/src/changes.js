// 43. Nhật ký thay đổi Google Ads kèm tác động: Script bản 8 / Google Ads API gửi lịch sử thay đổi (change_event, tối đa 28 ngày).
// Mỗi thay đổi được dịch sang tiếng Việt ("Ngân sách 500.000 ₫ → 800.000 ₫/ngày"), ghi rõ ai làm (người / Google tự áp dụng đề xuất / Script).
// Tác động: so 7 ngày trước với tối đa 7 ngày sau ngày thay đổi của chiến dịch đó → "tốt lên / xấu đi / chưa đủ dữ liệu".
// Thay đổi làm kết quả xấu đi rõ rệt → báo Telegram 1 lần, kèm nút hoàn tác (ngân sách, bật/tắt chiến dịch).
import crypto from 'node:crypto';

const DAY = 86400_000;
const vnDate = (ms = Date.now()) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
const money = (v) => `${Math.round(v || 0).toLocaleString('vi-VN')} ₫`;
const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const pct = (x) => `${x > 0 ? '+' : ''}${Math.round(x * 100)}%`;
const str = (v, n = 300) => String(v ?? '').slice(0, n);
const dm = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const micros = (v) => (v == null || v === '' ? null : Number(v) / 1e6);
const r1 = (v) => (Math.round(v * 10) / 10).toLocaleString('vi-VN');

export const CLIENT = {
  GOOGLE_ADS_WEB_CLIENT: 'Giao diện Google Ads', GOOGLE_ADS_AUTOMATED_RULE: 'Quy tắc tự động của Google Ads', GOOGLE_ADS_SCRIPTS: 'Google Ads Script',
  GOOGLE_ADS_BULK_UPLOAD: 'Tải lên hàng loạt', GOOGLE_ADS_API: 'Google Ads API', GOOGLE_ADS_EDITOR: 'Google Ads Editor', GOOGLE_ADS_MOBILE_APP: 'Ứng dụng Google Ads',
  GOOGLE_ADS_RECOMMENDATIONS: 'Google tự áp dụng đề xuất', GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION: 'Google tự áp dụng đề xuất', SEARCH_ADS_360_SYNC: 'Search Ads 360',
  SEARCH_ADS_360_POST: 'Search Ads 360', INTERNAL_TOOL: 'Google (công cụ nội bộ)', OTHER: 'Khác',
};
const GOOGLE_AUTO = new Set(['GOOGLE_ADS_RECOMMENDATIONS', 'GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION', 'INTERNAL_TOOL']);
export const KINDS = {
  budget: 'Ngân sách', status: 'Bật / tắt', bidding: 'Chiến lược giá thầu', bid: 'Giá thầu', keyword: 'Từ khóa', negative: 'Từ khóa phủ định',
  ad: 'Quảng cáo', targeting: 'Nhắm mục tiêu', asset: 'Tiện ích', create: 'Tạo mới', setting: 'Cài đặt', ip_block: 'Chặn IP', other: 'Khác',
};
const BID = {
  MANUAL_CPC: 'CPC thủ công', ENHANCED_CPC: 'CPC thủ công nâng cao', MAXIMIZE_CONVERSIONS: 'Tối đa hóa lượt chuyển đổi', MAXIMIZE_CONVERSION_VALUE: 'Tối đa hóa giá trị chuyển đổi',
  TARGET_CPA: 'CPA mục tiêu', TARGET_ROAS: 'ROAS mục tiêu', TARGET_SPEND: 'Tối đa hóa lượt nhấp', TARGET_IMPRESSION_SHARE: 'Tỷ lệ hiển thị mục tiêu',
  MANUAL_CPM: 'CPM thủ công', MANUAL_CPV: 'CPV thủ công', TARGET_CPM: 'CPM mục tiêu', COMMISSION: 'Hoa hồng',
};
const MATCH = { EXACT: 'chính xác', PHRASE: 'cụm từ', BROAD: 'mở rộng' };
const DEVICE = { MOBILE: 'điện thoại', DESKTOP: 'máy tính', TABLET: 'máy tính bảng', CONNECTED_TV: 'TV' };
const DOW = { MONDAY: 'T2', TUESDAY: 'T3', WEDNESDAY: 'T4', THURSDAY: 'T5', FRIDAY: 'T6', SATURDAY: 'T7', SUNDAY: 'CN' };
const FIELD_VI = {
  name: 'tên', status: 'trạng thái', networkSettings: 'mạng hiển thị', geoTargetTypeSetting: 'cách nhắm vị trí', startDate: 'ngày bắt đầu', endDate: 'ngày kết thúc',
  finalUrls: 'link đích', trackingUrlTemplate: 'mẫu theo dõi', finalUrlSuffix: 'hậu tố URL', adSchedule: 'lịch chạy', biddingStrategy: 'chiến lược giá thầu',
  responsiveSearchAd: 'tiêu đề / mô tả', headlines: 'tiêu đề', descriptions: 'mô tả', path1: 'đường dẫn hiển thị', path2: 'đường dẫn hiển thị',
  audienceSetting: 'đối tượng', targetingSetting: 'nhắm mục tiêu', urlCustomParameters: 'tham số URL', languages: 'ngôn ngữ', campaignBudget: 'ngân sách dùng chung',
};

// Dữ liệu Google trả về: { campaign: {...} } → {...}
const unwrap = (o) => { if (!o || typeof o !== 'object') return {}; const v = Object.values(o); return v.length === 1 && v[0] && typeof v[0] === 'object' ? v[0] : o; };
const camel = (s) => String(s).trim().replace(/_([a-z])/g, (_, c) => c.toUpperCase());
export function fieldList(f) {
  if (!f) return [];
  if (Array.isArray(f)) return f.map(camel);
  if (typeof f === 'object') return (f.paths || []).map(camel);
  return String(f).split(',').map(camel).filter(Boolean);
}
const fieldsVi = (f) => [...new Set(f.map((x) => FIELD_VI[x.split('.').pop()] || FIELD_VI[x.split('.')[0]]).filter(Boolean))].join(', ');
const lastId = (rn) => (String(rn || '').match(/\/(\d+)$/) || [])[1] || '';

// Thay đổi → { kind, text, revert }
export function describe(c) {
  const op = c.op || 'UPDATE', o = unwrap(c.old), n = unwrap(c.new), f = fieldList(c.fields);
  const has = (k) => f.some((x) => x === k || x.startsWith(k + '.') || x.endsWith('.' + k));
  const verb = op === 'CREATE' ? 'Thêm' : op === 'REMOVE' ? 'Xóa' : 'Sửa';
  const statusTxt = (what) => (n.status === 'PAUSED' ? `Tạm dừng ${what}` : n.status === 'ENABLED' ? `Bật lại ${what}` : n.status === 'REMOVED' ? `Xóa ${what}` : `Đổi trạng thái ${what}`);
  switch (c.type) {
    case 'CAMPAIGN_BUDGET': {
      const a = micros(o.amountMicros), b = micros(n.amountMicros);
      if (b != null && a != null && a !== b) {
        return { kind: 'budget', text: `Ngân sách ${money(a)} → ${money(b)}/ngày (${pct(b / a - 1)})`, revert: c.campaign_id ? { kind: 'budget', amount: a, label: `Đưa ngân sách về ${money(a)}/ngày` } : null };
      }
      if (b != null && op === 'CREATE') return { kind: 'budget', text: `Tạo ngân sách ${money(b)}/ngày` };
      return { kind: 'budget', text: 'Sửa cài đặt ngân sách' };
    }
    case 'CAMPAIGN': {
      if (op === 'CREATE') return { kind: 'create', text: `Tạo chiến dịch mới${n.name ? ` "${str(n.name, 120)}"` : ''}` };
      if (op === 'REMOVE') return { kind: 'status', text: 'Xóa chiến dịch' };
      const parts = []; let kind = 'setting', revert = null;
      if (n.status && o.status && n.status !== o.status) {
        kind = 'status'; parts.push(statusTxt('chiến dịch'));
        if (n.status !== 'REMOVED' && c.campaign_id) revert = n.status === 'PAUSED' ? { kind: 'enable', label: 'Bật lại chiến dịch' } : { kind: 'pause', label: 'Tạm dừng lại chiến dịch' };
      }
      if (n.biddingStrategyType && o.biddingStrategyType && n.biddingStrategyType !== o.biddingStrategyType) {
        kind = 'bidding'; parts.push(`Chiến lược giá thầu: ${BID[o.biddingStrategyType] || o.biddingStrategyType} → ${BID[n.biddingStrategyType] || n.biddingStrategyType}`);
      }
      const tcpa = (x) => micros(x.targetCpa?.targetCpaMicros ?? x.maximizeConversions?.targetCpaMicros);
      const troas = (x) => { const v = x.targetRoas?.targetRoas ?? x.maximizeConversionValue?.targetRoas; return v == null ? null : Number(v); };
      if (tcpa(n) !== tcpa(o) && (tcpa(n) || tcpa(o))) { kind = 'bidding'; parts.push(tcpa(o) && tcpa(n) ? `CPA mục tiêu ${money(tcpa(o))} → ${money(tcpa(n))} (${pct(tcpa(n) / tcpa(o) - 1)})` : tcpa(n) ? `Đặt CPA mục tiêu ${money(tcpa(n))}` : 'Bỏ CPA mục tiêu'); }
      if (troas(n) !== troas(o) && (troas(n) || troas(o))) { kind = 'bidding'; parts.push(troas(o) && troas(n) ? `ROAS mục tiêu ${Math.round(troas(o) * 100)}% → ${Math.round(troas(n) * 100)}%` : troas(n) ? `Đặt ROAS mục tiêu ${Math.round(troas(n) * 100)}%` : 'Bỏ ROAS mục tiêu'); }
      if (n.name && o.name && n.name !== o.name) parts.push(`Đổi tên "${str(o.name, 80)}" → "${str(n.name, 80)}"`);
      if (has('networkSettings')) {
        const ns = n.networkSettings || {}; parts.push(`Mạng hiển thị: ${[ns.targetGoogleSearch && 'Google Tìm kiếm', ns.targetSearchNetwork && 'đối tác tìm kiếm', ns.targetContentNetwork && 'mạng hiển thị (Display)'].filter(Boolean).join(', ') || 'đã sửa'}`);
        if (kind === 'setting') kind = 'targeting';
      }
      if (!parts.length) parts.push(`Sửa cài đặt chiến dịch${fieldsVi(f) ? ` (${fieldsVi(f)})` : ''}`);
      return { kind, text: parts.join('; '), revert: parts.length === 1 ? revert : null };
    }
    case 'AD_GROUP': {
      if (op === 'CREATE') return { kind: 'create', text: `Tạo nhóm quảng cáo${n.name ? ` "${str(n.name, 120)}"` : ''}` };
      if (op === 'REMOVE') return { kind: 'status', text: 'Xóa nhóm quảng cáo' };
      const parts = []; let kind = 'setting';
      if (n.status && o.status && n.status !== o.status) { kind = 'status'; parts.push(statusTxt('nhóm quảng cáo')); }
      const a = micros(o.cpcBidMicros), b = micros(n.cpcBidMicros);
      if (a !== b && (a || b)) { kind = 'bid'; parts.push(a && b ? `Giá thầu CPC nhóm ${money(a)} → ${money(b)} (${pct(b / a - 1)})` : `Đặt giá thầu CPC nhóm ${money(b)}`); }
      const ta = micros(o.targetCpaMicros), tb = micros(n.targetCpaMicros);
      if (ta !== tb && (ta || tb)) { kind = 'bidding'; parts.push(ta && tb ? `CPA mục tiêu của nhóm ${money(ta)} → ${money(tb)}` : `Đặt CPA mục tiêu của nhóm ${money(tb)}`); }
      if (n.name && o.name && n.name !== o.name) parts.push(`Đổi tên nhóm → "${str(n.name, 80)}"`);
      if (!parts.length) parts.push(`Sửa nhóm quảng cáo${fieldsVi(f) ? ` (${fieldsVi(f)})` : ''}`);
      return { kind, text: parts.join('; ') };
    }
    case 'AD_GROUP_CRITERION': {
      const cr = op === 'REMOVE' ? { ...n, ...o } : { ...o, ...n };
      if (cr.keyword) {
        const kw = `"${str(cr.keyword.text, 100)}"${MATCH[cr.keyword.matchType] ? ` [${MATCH[cr.keyword.matchType]}]` : ''}`;
        if (cr.negative) return { kind: 'negative', text: `${verb} từ khóa phủ định ${kw}`, item: cr.keyword.text };
        if (op !== 'UPDATE') return { kind: 'keyword', text: `${verb} từ khóa ${kw}`, item: cr.keyword.text };
        if (n.status && o.status && n.status !== o.status) return { kind: 'keyword', text: `${statusTxt('từ khóa')} ${kw}`, item: cr.keyword.text };
        const a = micros(o.cpcBidMicros), b = micros(n.cpcBidMicros);
        if (a !== b && (a || b)) return { kind: 'bid', text: a && b ? `Giá thầu từ khóa ${kw}: ${money(a)} → ${money(b)}` : `Đặt giá thầu từ khóa ${kw}: ${money(b)}` };
        return { kind: 'keyword', text: `Sửa từ khóa ${kw}${fieldsVi(f) ? ` (${fieldsVi(f)})` : ''}`, item: cr.keyword.text };
      }
      if (op === 'REMOVE' && !Object.keys(cr).length) return { kind: 'keyword', text: 'Xóa từ khóa / tiêu chí của nhóm quảng cáo' };
      return { kind: 'targeting', text: `${verb} ${cr.negative ? 'loại trừ ' : ''}tiêu chí nhắm mục tiêu của nhóm${cr.type ? ` (${String(cr.type).toLowerCase().replace(/_/g, ' ')})` : ''}` };
    }
    case 'CAMPAIGN_CRITERION': {
      const cr = op === 'REMOVE' ? { ...n, ...o } : { ...o, ...n };
      if (cr.ipBlock) return { kind: 'ip_block', text: `${op === 'REMOVE' ? 'Bỏ chặn' : 'Chặn'} IP ${str(cr.ipBlock.ipAddress, 60)}`, item: cr.ipBlock.ipAddress };
      if (cr.keyword) return { kind: 'negative', text: `${verb} từ khóa phủ định cấp chiến dịch "${str(cr.keyword.text, 100)}"`, item: cr.keyword.text };
      if (cr.placement) return { kind: 'targeting', text: `${op === 'REMOVE' ? 'Bỏ loại trừ' : 'Loại trừ'} vị trí ${str(cr.placement.url, 120)}`, item: cr.placement.url };
      if (cr.mobileApplication || cr.youtubeChannel || cr.youtubeVideo) return { kind: 'targeting', text: `${op === 'REMOVE' ? 'Bỏ loại trừ' : 'Loại trừ'} ứng dụng / kênh YouTube` };
      if (cr.location) return { kind: 'targeting', text: `${verb} ${cr.negative ? 'vùng loại trừ' : 'vùng nhắm tới'} (${lastId(cr.location.geoTargetConstant) || 'địa điểm'})` };
      if (cr.adSchedule) {
        const s = cr.adSchedule;
        return { kind: 'targeting', text: `${verb} lịch chạy ${DOW[s.dayOfWeek] || ''} ${s.startHour ?? 0}h–${s.endHour ?? 24}h${cr.bidModifier && cr.bidModifier !== 1 ? ` (giá thầu ${pct(cr.bidModifier - 1)})` : ''}` };
      }
      if (cr.device) {
        const a = o.bidModifier, b = n.bidModifier;
        return { kind: 'bid', text: `Điều chỉnh giá thầu trên ${DEVICE[cr.device.type] || 'thiết bị'}: ${a != null ? pct(a - 1) : '0%'} → ${b != null ? (b === 0 ? 'không hiển thị (−100%)' : pct(b - 1)) : '0%'}` };
      }
      if (cr.language) return { kind: 'targeting', text: `${verb} ngôn ngữ nhắm tới` };
      if (has('bidModifier')) return { kind: 'bid', text: `Điều chỉnh giá thầu ${o.bidModifier != null ? pct(o.bidModifier - 1) : ''} → ${n.bidModifier != null ? pct(n.bidModifier - 1) : ''}` };
      return { kind: 'targeting', text: `${verb} tiêu chí nhắm mục tiêu của chiến dịch` };
    }
    case 'AD_GROUP_AD': {
      if (op === 'CREATE') return { kind: 'ad', text: `Thêm quảng cáo mới${n.ad?.type ? ` (${n.ad.type === 'RESPONSIVE_SEARCH_AD' ? 'quảng cáo tìm kiếm thích ứng' : String(n.ad.type).toLowerCase().replace(/_/g, ' ')})` : ''}` };
      if (op === 'REMOVE') return { kind: 'ad', text: 'Xóa quảng cáo' };
      if (n.status && o.status && n.status !== o.status) return { kind: 'ad', text: statusTxt('quảng cáo') };
      return { kind: 'ad', text: `Sửa quảng cáo${fieldsVi(f) ? ` (${fieldsVi(f)})` : ''}` };
    }
    case 'AD': return { kind: 'ad', text: `Sửa nội dung quảng cáo${fieldsVi(f) ? ` (${fieldsVi(f)})` : ''}` };
    case 'AD_GROUP_BID_MODIFIER': {
      const a = o.bidModifier, b = n.bidModifier, d = (n.device || o.device)?.type;
      return { kind: 'bid', text: `Điều chỉnh giá thầu nhóm${d ? ` trên ${DEVICE[d] || d}` : ''}: ${a != null ? pct(a - 1) : '0%'} → ${b != null ? pct(b - 1) : '0%'}` };
    }
    case 'ASSET': case 'CUSTOMER_ASSET': case 'CAMPAIGN_ASSET': case 'AD_GROUP_ASSET': case 'ASSET_SET': case 'ASSET_SET_ASSET': case 'CAMPAIGN_ASSET_SET':
    case 'FEED': case 'FEED_ITEM': case 'CAMPAIGN_FEED': case 'AD_GROUP_FEED':
      return { kind: 'asset', text: `${verb} tiện ích / tài sản quảng cáo` };
    default: return { kind: 'other', text: `${verb} ${String(c.type || 'mục').toLowerCase().replace(/_/g, ' ')}` };
  }
}

// Thời điểm Google trả về ("2026-12-03 14:22:31.123456", giờ của tài khoản) → ms (coi như giờ Việt Nam nếu không rõ)
function parseAt(s, offsetMin = 420) {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(String(s || ''));
  if (!m) return null;
  return Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`) - offsetMin * 60_000;
}

// Đánh giá tác động: b = 7 ngày trước, a = các ngày sau thay đổi (không tính ngày thay đổi)
const SENS = { thap: { cpa: 0.4, cpc: 0.45 }, vua: { cpa: 0.25, cpc: 0.3 }, cao: { cpa: 0.15, cpc: 0.2 } };
export function verdictOf(b, a, daysAfter, sensitivity = 'vua') {
  const T = SENS[sensitivity] || SENS.vua;
  if (daysAfter < 3) return { verdict: 'pending', reason: `Mới có ${daysAfter} ngày sau thay đổi, cần ít nhất 3 ngày để đánh giá` };
  const bd = { cost: b.cost / b.days, clicks: b.clicks / b.days, conv: b.conv / b.days }, ad = { cost: a.cost / a.days, clicks: a.clicks / a.days, conv: a.conv / a.days };
  if (bd.cost <= 0) return a.cost > 0 ? { verdict: 'new', reason: 'Trước đó chiến dịch chưa chạy — không có mốc để so' } : { verdict: 'nodata', reason: 'Không có chi tiêu trước và sau thay đổi' };
  if (ad.cost < bd.cost * 0.15) return { verdict: 'stopped', reason: `Sau thay đổi gần như không còn chi tiêu (${money(ad.cost)}/ngày, trước đó ${money(bd.cost)}/ngày)` };
  const bCpa = b.conv ? b.cost / b.conv : null, aCpa = a.conv ? a.cost / a.conv : null;
  if (b.conv >= 5) {
    const convCh = ad.conv / bd.conv - 1;
    if (!a.conv) {
      if (bd.conv * daysAfter >= 3 && ad.cost >= bd.cost * 0.5) return { verdict: 'worse', metric: 'conv', reason: `0 chuyển đổi trong ${daysAfter} ngày sau thay đổi (trước đó ~${r1(bd.conv)}/ngày), vẫn tiêu ${money(ad.cost)}/ngày` };
      return { verdict: 'neutral', reason: 'Chưa có chuyển đổi sau thay đổi' };
    }
    const cpaCh = aCpa / bCpa - 1;
    const line = `CPA ${money(bCpa)} → ${money(aCpa)} (${pct(cpaCh)}), chuyển đổi ${r1(bd.conv)} → ${r1(ad.conv)}/ngày (${pct(convCh)})`;
    if (cpaCh >= T.cpa && convCh <= 0.05) return { verdict: 'worse', metric: 'cpa', change: cpaCh, reason: line };
    if ((cpaCh <= -0.15 && convCh >= -0.1) || (convCh >= 0.25 && cpaCh <= 0.1)) return { verdict: 'better', metric: 'cpa', change: cpaCh, reason: line };
    return { verdict: 'neutral', metric: 'cpa', change: cpaCh, reason: line };
  }
  if (b.clicks >= 50 && a.clicks > 0) {
    const bCpc = b.cost / b.clicks, aCpc = a.cost / a.clicks, cpcCh = aCpc / bCpc - 1, clkCh = ad.clicks / bd.clicks - 1;
    const line = `CPC ${money(bCpc)} → ${money(aCpc)} (${pct(cpcCh)}), click ${Math.round(bd.clicks)} → ${Math.round(ad.clicks)}/ngày (${pct(clkCh)})`;
    if (cpcCh >= T.cpc && clkCh <= 0) return { verdict: 'worse', metric: 'cpc', change: cpcCh, reason: line };
    if ((clkCh >= 0.2 && cpcCh <= 0.1) || (cpcCh <= -0.2 && clkCh >= -0.1)) return { verdict: 'better', metric: 'cpc', change: cpcCh, reason: line };
    return { verdict: 'neutral', metric: 'cpc', change: cpcCh, reason: line + ' — chưa đủ chuyển đổi để đánh giá theo CPA' };
  }
  return { verdict: 'nodata', reason: 'Chiến dịch ít click / chuyển đổi, chưa đủ dữ liệu để kết luận' };
}

export function makeChanges({ db, settings, send = null, dashUrl = () => '', config = () => ({ changeAlert: true, sensitivity: 'vua' }) }) {
  db.exec(`CREATE TABLE IF NOT EXISTS ads_changes (
      id TEXT PRIMARY KEY, at INTEGER, date TEXT, campaign_id TEXT, ad_group_id TEXT, type TEXT, op TEXT, fields TEXT, old TEXT, new TEXT,
      user TEXT, client TEXT, kind TEXT, text TEXT, item TEXT, revert TEXT, source TEXT, seen_at INTEGER);
    CREATE INDEX IF NOT EXISTS idx_changes_date ON ads_changes(date, campaign_id);
    CREATE TABLE IF NOT EXISTS change_impact (
      campaign_id TEXT, date TEXT, days_after INTEGER, before TEXT, after TEXT, verdict TEXT, metric TEXT, change REAL, reason TEXT, overlap TEXT,
      updated_at INTEGER, notified INTEGER DEFAULT 0, PRIMARY KEY (campaign_id, date));`);

  // Lưu danh sách thay đổi (trùng thì bỏ qua). Trả số thay đổi mới.
  function save(list, { source = 'script', tzOffsetMin = 420, now = Date.now() } = {}) {
    if (!Array.isArray(list)) return 0;
    const ins = db.prepare(`INSERT OR IGNORE INTO ads_changes (id, at, date, campaign_id, ad_group_id, type, op, fields, old, new, user, client, kind, text, item, revert, source, seen_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    let added = 0;
    db.exec('BEGIN');
    try {
      for (const raw of list.slice(0, 20000)) {
        const at = parseAt(raw.at, tzOffsetMin);
        if (!at) continue;
        const c = {
          at, type: str(raw.type, 60), op: str(raw.op || 'UPDATE', 20), resource: str(raw.resource, 300), fields: fieldList(raw.fields).join(',').slice(0, 1000),
          old: raw.old && typeof raw.old === 'object' ? raw.old : {}, new: raw.new && typeof raw.new === 'object' ? raw.new : {},
          campaign_id: str(raw.campaign_id || lastId(raw.campaign), 30), ad_group_id: str(raw.ad_group_id || lastId(raw.ad_group), 30),
        };
        const d = describe(c);
        const id = crypto.createHash('sha1').update(`${c.resource}|${raw.at}|${c.fields}|${c.op}`).digest('hex').slice(0, 24);
        const js = (o) => { const s = JSON.stringify(o); return s.length > 4000 ? '{}' : s; };
        const r = ins.run(id, at, vnDate(at), c.campaign_id, c.ad_group_id, c.type, c.op, c.fields, js(c.old), js(c.new), str(raw.user, 200), str(raw.client, 60),
          d.kind, str(d.text, 500), d.item ? str(d.item, 200) : null, d.revert ? JSON.stringify(d.revert) : null, source, now);
        added += Number(r.changes);
      }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    db.prepare('DELETE FROM ads_changes WHERE at < ?').run(now - 400 * DAY);
    return added;
  }

  const names = () => new Map(db.prepare('SELECT campaign_id, campaign_name, MAX(date) d FROM ads_daily GROUP BY campaign_id').all().map((r) => [r.campaign_id, r.campaign_name]));
  const groupNames = () => new Map(db.prepare('SELECT ad_group_id, ad_group_name FROM ads_ad_groups').all().map((r) => [r.ad_group_id, r.ad_group_name]));
  const who = (c) => {
    const tool = CLIENT[c.client] || c.client || '';
    if (GOOGLE_AUTO.has(c.client)) return { label: tool, google: true };
    if (c.client === 'GOOGLE_ADS_WEB_CLIENT') return { label: c.user || tool, google: false };
    return { label: c.user ? `${tool} · ${c.user}` : tool, google: false };
  };

  // ---------- Tác động ----------
  function windowStats(cid, from, to) {
    const q = cid
      ? db.prepare('SELECT COALESCE(SUM(cost),0) cost, COALESCE(SUM(clicks),0) clicks, COALESCE(SUM(impressions),0) impr, COALESCE(SUM(conversions),0) conv FROM ads_daily WHERE campaign_id = ? AND date BETWEEN ? AND ?').get(cid, from, to)
      : db.prepare('SELECT COALESCE(SUM(cost),0) cost, COALESCE(SUM(clicks),0) clicks, COALESCE(SUM(impressions),0) impr, COALESCE(SUM(conversions),0) conv FROM ads_daily WHERE date BETWEEN ? AND ?').get(from, to);
    return { ...q, days: Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1 };
  }
  const MAJOR = "kind NOT IN ('ip_block', 'asset')";
  function impactFor(cid, date, now = Date.now()) {
    const yesterday = vnDate(now - DAY);
    const before = windowStats(cid, addDays(date, -7), addDays(date, -1));
    const end = addDays(date, 7) < yesterday ? addDays(date, 7) : yesterday;
    const daysAfter = end > date ? Math.round((Date.parse(end) - Date.parse(date)) / DAY) : 0;
    const after = daysAfter ? windowStats(cid, addDays(date, 1), end) : { cost: 0, clicks: 0, impr: 0, conv: 0, days: 0 };
    const v = verdictOf(before, after, daysAfter, config().sensitivity);
    // Thay đổi khác của cùng chiến dịch (hoặc cả tài khoản) trong khoảng đánh giá → kết quả có thể do nhiều thay đổi cộng lại
    const overlap = db.prepare(`SELECT DISTINCT date FROM ads_changes WHERE ${MAJOR} AND (campaign_id = ? OR campaign_id = '') AND date != ? AND date BETWEEN ? AND ? ORDER BY date`)
      .all(cid, date, addDays(date, -3), end > date ? end : date).map((r) => r.date);
    return { before, after, daysAfter, ...v, overlap };
  }

  function updateImpacts(now = Date.now()) {
    const since = vnDate(now - 35 * DAY);
    const days = db.prepare(`SELECT DISTINCT campaign_id, date FROM ads_changes WHERE ${MAJOR} AND date >= ?`).all(since);
    const up = db.prepare(`INSERT INTO change_impact (campaign_id, date, days_after, before, after, verdict, metric, change, reason, overlap, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(campaign_id, date) DO UPDATE SET days_after = excluded.days_after, before = excluded.before, after = excluded.after, verdict = excluded.verdict,
      metric = excluded.metric, change = excluded.change, reason = excluded.reason, overlap = excluded.overlap, updated_at = excluded.updated_at`);
    for (const d of days) {
      const i = impactFor(d.campaign_id, d.date, now);
      up.run(d.campaign_id, d.date, i.daysAfter, JSON.stringify(i.before), JSON.stringify(i.after), i.verdict, i.metric || null, i.change ?? null, i.reason, JSON.stringify(i.overlap), now);
    }
    return days.length;
  }

  // Thay đổi gần ngày X (để giải thích bất thường)
  function near(campaignId, date, back = 3) {
    const nm = names();
    const rows = campaignId
      ? db.prepare(`SELECT * FROM ads_changes WHERE ${MAJOR} AND (campaign_id = ? OR campaign_id = '') AND date BETWEEN ? AND ? ORDER BY at DESC LIMIT 20`).all(campaignId, addDays(date, -back), date)
      : db.prepare(`SELECT * FROM ads_changes WHERE ${MAJOR} AND date BETWEEN ? AND ? ORDER BY at DESC LIMIT 20`).all(addDays(date, -back), date);
    return rows.map((c) => ({ id: c.id, date: c.date, text: c.text, kind: c.kind, who: who(c).label, google: who(c).google, campaign: c.campaign_id ? nm.get(c.campaign_id) || '' : '' }));
  }

  // ---------- Danh sách cho giao diện (gom thay đổi cùng loại trong ngày: "Chặn 12 IP", "Thêm 8 từ khóa phủ định") ----------
  const GROUPABLE = new Set(['ip_block', 'negative', 'keyword', 'asset', 'ad', 'targeting']);
  function list({ days = 28, campaign = '', who: whoF = '', maskUser = null, now = Date.now() } = {}) {
    const nm = names(), gn = groupNames();
    const rows = db.prepare(`SELECT * FROM ads_changes WHERE date >= ? ${campaign ? 'AND campaign_id = ?' : ''} ORDER BY at DESC LIMIT 5000`)
      .all(...[vnDate(now - days * DAY), ...(campaign ? [campaign] : [])]);
    const imp = new Map(db.prepare('SELECT * FROM change_impact').all().map((r) => [`${r.campaign_id}|${r.date}`, r]));
    const groups = new Map();
    for (const c of rows) {
      const w = who(c);
      if (whoF === 'google' && !w.google) continue;
      if (whoF === 'people' && (w.google || /SCRIPTS|API|AUTOMATED_RULE/.test(c.client))) continue;
      if (whoF === 'tools' && !/SCRIPTS|API|AUTOMATED_RULE/.test(c.client)) continue;
      const key = GROUPABLE.has(c.kind) ? `${c.date}|${c.campaign_id}|${c.ad_group_id}|${c.kind}|${c.client}|${c.user}|${c.op}` : c.id;
      let g = groups.get(key);
      if (!g) {
        const i = imp.get(`${c.campaign_id}|${c.date}`);
        g = { id: c.id, at: c.at, date: c.date, campaign_id: c.campaign_id, campaign: c.campaign_id ? nm.get(c.campaign_id) || `Chiến dịch ${c.campaign_id}` : 'Cả tài khoản',
          ad_group: c.ad_group_id ? gn.get(c.ad_group_id) || '' : '', kind: c.kind, kindLabel: KINDS[c.kind] || c.kind,
          who: maskUser && c.user ? w.label.replace(c.user, maskUser(c.user)) : w.label, google: w.google, client: c.client,
          texts: [], items: [], count: 0, revert: c.revert ? JSON.parse(c.revert) : null,
          impact: i && c.kind !== 'ip_block' && c.kind !== 'asset' ? { verdict: i.verdict, reason: i.reason, daysAfter: i.days_after, overlap: JSON.parse(i.overlap || '[]') } : null };
        groups.set(key, g);
      }
      g.count++;
      if (g.texts.length < 1) g.texts.push(c.text);
      if (c.item && g.items.length < 30) g.items.push(c.item);
    }
    const out = [...groups.values()].map((g) => {
      if (g.count > 1) {
        const n = g.count;
        const label = { ip_block: `Chặn ${n} IP`, negative: `${g.texts[0].startsWith('Xóa') ? 'Xóa' : 'Thêm'} ${n} từ khóa phủ định`, keyword: `${g.texts[0].split(' ')[0]} ${n} từ khóa`,
          asset: `${n} thay đổi tiện ích / tài sản quảng cáo`, ad: `${n} thay đổi quảng cáo`, targeting: `${n} thay đổi nhắm mục tiêu` }[g.kind] || `${n} thay đổi`;
        if (g.kind === 'ip_block' && g.texts[0].startsWith('Bỏ')) return { ...g, text: `Bỏ chặn ${n} IP`, revert: null };
        return { ...g, text: label, revert: null };
      }
      return { ...g, text: g.texts[0] };
    });
    return out.slice(0, 600);
  }

  // Tóm tắt cho giao diện + thay đổi đáng chú ý (tốt lên / xấu đi)
  function status({ maskUser = null, now = Date.now(), ...f } = {}) {
    const items = list({ ...f, maskUser, now });
    const last = db.prepare('SELECT MAX(seen_at) at, COUNT(*) n FROM ads_changes').get();
    const notable = items.filter((g) => g.impact && ['worse', 'better'].includes(g.impact.verdict) && g.kind !== 'ip_block');
    const seen = new Set(); const uniq = [];
    for (const g of notable) { const k = `${g.campaign_id}|${g.date}`; if (!seen.has(k)) { seen.add(k); uniq.push(g); } }
    return { items, notable: uniq.slice(0, 12), total: last.n, lastAt: last.at,
      campaigns: [...names()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)), kinds: KINDS };
  }

  // Báo Telegram khi một thay đổi làm kết quả xấu đi rõ rệt (sau ≥ 4 ngày), gộp 1 tin, mỗi thay đổi 1 lần
  async function notify(now = Date.now()) {
    if (!send || !config().changeAlert) return 0;
    const rows = db.prepare("SELECT * FROM change_impact WHERE verdict = 'worse' AND notified = 0 AND days_after >= 4 AND date >= ? ORDER BY date DESC LIMIT 5").all(vnDate(now - 14 * DAY));
    if (!rows.length) return 0;
    const nm = names();
    const lines = rows.map((r) => {
      const ch = db.prepare(`SELECT * FROM ads_changes WHERE campaign_id = ? AND date = ? AND ${MAJOR} ORDER BY at DESC LIMIT 3`).all(r.campaign_id, r.date);
      const what = ch.map((c) => `${esc(c.text)}${who(c).label ? ` <i>(${esc(who(c).label)})</i>` : ''}`).join('; ');
      const rev = ch.map((c) => (c.revert ? JSON.parse(c.revert).label : null)).find(Boolean);
      const ov = JSON.parse(r.overlap || '[]');
      return [`• <b>${esc(r.campaign_id ? nm.get(r.campaign_id) || r.campaign_id : 'Cả tài khoản')}</b> — ngày ${dm(r.date)}: ${what}`,
        `  → Sau ${r.days_after} ngày: ${esc(r.reason)}`,
        ov.length ? `  (Cùng thời gian còn thay đổi khác ngày ${ov.map(dm).join(', ')})` : null,
        rev ? `  💡 Cân nhắc hoàn tác: ${esc(rev)}` : null].filter(Boolean).join('\n');
    });
    const text = [`📉 <b>Thay đổi Google Ads làm kết quả xấu đi</b>`, ...lines,
      dashUrl() ? `<a href="${esc(dashUrl())}/optimize#bien-dong">Xem nhật ký & hoàn tác</a>` : null].filter(Boolean).join('\n');
    const mark = db.prepare('UPDATE change_impact SET notified = 1 WHERE campaign_id = ? AND date = ?');
    for (const r of rows) mark.run(r.campaign_id, r.date);
    await Promise.resolve(send(text)).catch(() => {});
    return rows.length;
  }

  async function tick(now = Date.now()) {
    updateImpacts(now);
    return notify(now);
  }

  const get = (id) => db.prepare('SELECT * FROM ads_changes WHERE id = ?').get(String(id));
  return { save, describe, list, status, near, updateImpacts, impactFor, notify, tick, get, names };
}
