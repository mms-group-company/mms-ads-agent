// 🧭 Trợ lý dựng chiến dịch chuẩn chuyên gia — cho người mới chạy Google Ads.
//  1. Hồ sơ + tính CPA tối đa chịu được và ngân sách tối thiểu để thoát giai đoạn học
//  2. Kiểm tra đo lường trước khi chi tiền (+ gửi thử 1 chuyển đổi)
//  3. Nghiên cứu từ khóa + dựng cấu trúc nhóm theo ý định mua + phủ định ban đầu theo ngành → tạo chiến dịch TẠM DỪNG / tải file Google Ads Editor
//  4. Soát "bẫy mặc định" của Google (mạng Hiển thị, đối tác, Hiện diện hoặc quan tâm, tự áp dụng gợi ý…) + sửa giúp
//  5. Đủ tiện ích quảng cáo (chú thích, đường liên kết, đoạn nội dung, số điện thoại)
//  6. Soát chính sách quảng cáo khi soạn
//  7. Theo dõi giai đoạn học + cảnh báo sửa quá nhiều
//  8. Lộ trình nâng cấp chiến lược giá thầu theo điều kiện rõ ràng
//  9. Lịch việc 30 ngày đầu (+ nhắc Telegram mỗi sáng)
// Không gửi thông tin khách hàng ra ngoài: chỉ dùng số liệu tổng hợp + hồ sơ doanh nghiệp do người dùng nhập.
import { withActor } from './adschange.js';
import { config, enabled } from './config.js';
import { readValues, validateValues } from './values.js';
import * as g from './google.js';
import { INDUSTRIES } from './benchmark.js';
import { NEG_PRESETS } from './adsplus.js';
import { LIMITS, writeNewAd } from './rsa.js';
import { analyzeHtml, heuristics } from './lpaudit.js';
import { topicVi } from './adHealth.js';
import { safeUrl } from './safefetch.js';

const DAY = 86400_000;
const vnDate = (ms = Date.now()) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const len = (s) => [...String(s ?? '').normalize('NFC')].length;
const clean = (s, n = 200) => String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, n);
const num = (v, d = 0) => { const n = Number(String(v ?? '').replace(/[^\d.-]/g, '')); return Number.isFinite(n) && String(v ?? '').trim() !== '' ? n : d; };
const r0 = (x) => Math.round(Number(x) || 0);
const cap = (s) => (s ? s[0].toLocaleUpperCase('vi') + s.slice(1) : s);
const round1k = (x) => Math.ceil(Math.round((Number(x) || 0) * 100) / 100000) * 1000; // làm tròn 2 chữ số trước để sai số dấu phẩy động (275.000,00000006) không nhảy lên 276.000
// Lỗi gắn với từng trường của biểu mẫu (giao diện tô đỏ đúng ô): fields = [{ field: 'budget' | 'area' | 'groups.0.ad' …, message }]
export class FieldError extends Error {
  constructor(fields) { const f = (Array.isArray(fields) ? fields : [fields]).filter(Boolean); super(f.map((x) => x.message).join(' · ') || 'Dữ liệu không hợp lệ'); this.fields = f; this.code = 'FIELDS'; }
}
const fieldErr = (field, message) => new FieldError([{ field, message }]);
// So khớp tên địa bàn: bỏ dấu, bỏ "tỉnh / thành phố / tp.", bỏ khoảng trắng ("Hà Nội" = "Hanoi")
export const geoKey = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase()
  .replace(/\b(tinh|thanh pho|tp\.?|city|province)\b/g, ' ').replace(/[^a-z0-9]/g, '');
export const splitArea = (area) => [...new Set(String(area ?? '').split(/[,;\n]/).map((x) => clean(x, 60)).filter(Boolean))];
// Khoá so URL trang đích: bỏ #, bỏ / cuối, tên miền chữ thường (đường dẫn giữ nguyên chữ hoa / thường)
export function urlKey(u) {
  try { const x = new URL(String(u ?? '').trim()); x.hash = ''; x.hostname = x.hostname.toLowerCase().replace(/^www\./, ''); return x.toString().replace(/\/+$/, '').replace(/\/\?/, '?'); } catch { return String(u ?? '').trim().toLowerCase(); }
}
export const LP_TTL = 7 * 86400_000; // kết quả kiểm tra trang đích còn hiệu lực 7 ngày

// Mặc định theo ngành (ước tính thị trường VN — người dùng sửa được; có số liệu thật của tài khoản thì dùng số thật)
export const IND_DEF = {
  'nha-khoa': { cpc: 12000, cvr: 0.06, close: 0.3 }, 'tham-my': { cpc: 10000, cvr: 0.06, close: 0.25 }, 'y-te': { cpc: 8000, cvr: 0.07, close: 0.35 },
  'bat-dong-san': { cpc: 9000, cvr: 0.03, close: 0.03 }, 'noi-that': { cpc: 7000, cvr: 0.04, close: 0.15 }, 'giao-duc': { cpc: 6000, cvr: 0.06, close: 0.2 },
  'du-lich': { cpc: 5000, cvr: 0.04, close: 0.25 }, 'o-to': { cpc: 6000, cvr: 0.03, close: 0.1 }, 'tai-chinh': { cpc: 15000, cvr: 0.04, close: 0.15 },
  luat: { cpc: 8000, cvr: 0.05, close: 0.2 }, 'thuong-mai': { cpc: 3000, cvr: 0.02, close: 0.5 }, 'cong-nghiep': { cpc: 6000, cvr: 0.03, close: 0.15 }, 'dich-vu': { cpc: 5000, cvr: 0.05, close: 0.25 },
};
// Từ phủ định ban đầu theo ngành (cộng thêm các bộ chung: tìm việc, đồ miễn phí, học / tự làm, chỉ tìm thông tin)
export const NEG_INDUSTRY = {
  'nha-khoa': ['tại nhà', 'bảo hiểm y tế', 'bệnh viện công', 'trường đại học', 'học nha khoa'], 'tham-my': ['học spa', 'dạy nghề', 'mỹ phẩm sỉ', 'hàng xách tay'],
  'y-te': ['thuốc nam', 'bài thuốc', 'triệu chứng', 'bảo hiểm y tế'], 'bat-dong-san': ['phong thủy', 'mẫu hợp đồng', 'thuế', 'luật đất đai', 'thủ tục sang tên'],
  'noi-that': ['mẫu cad', 'file 3d', 'sketchup', 'autocad', 'phong thủy'], 'giao-duc': ['đáp án', 'giải bài tập', 'bài giảng', 'ebook'],
  'du-lich': ['visa', 'thời tiết', 'bản đồ', 'review'], 'o-to': ['đồ chơi', 'mô hình', 'game', 'sửa lỗi'], 'tai-chinh': ['lừa đảo', 'tín dụng đen', 'cách tính', 'công thức'],
  luat: ['luận văn', 'bộ luật', 'văn bản', 'thông tư', 'nghị định'], 'thuong-mai': ['tự chế', 'cách làm', 'review'], 'cong-nghiep': ['sơ đồ', 'nguyên lý', 'datasheet', 'giáo trình'], 'dich-vu': [],
};
const BASE_NEG = ['jobs', 'free', 'learn', 'info'];

// Chiến lược giá thầu → tên dễ hiểu
// Chiến lược giá thầu chọn được khi tạo chiến dịch Tìm kiếm (RMF C.96 / C.97 / C.98) và ngôn ngữ (C.30)
export const BID_CHOICES = { maxclicks: 'Tối đa hoá lượt click', maxconv: 'Tối đa hoá chuyển đổi', tcpa: 'CPA mục tiêu', troas: 'ROAS mục tiêu' };
export const LANGS = { vi: ['languageConstants/1040'], en: ['languageConstants/1000'], 'vi+en': ['languageConstants/1040', 'languageConstants/1000'] };
export const BID_LABEL = { MANUAL_CPC: 'CPC thủ công', TARGET_SPEND: 'Tối đa hoá lượt click', MAXIMIZE_CONVERSIONS: 'Tối đa hoá chuyển đổi', TARGET_CPA: 'CPA mục tiêu',
  MAXIMIZE_CONVERSION_VALUE: 'Tối đa hoá giá trị chuyển đổi', TARGET_ROAS: 'ROAS mục tiêu', TARGET_IMPRESSION_SHARE: 'Tỷ lệ hiển thị mục tiêu', ENHANCED_CPC: 'CPC nâng cao', MANUAL_CPM: 'CPM thủ công' };
const SMART = new Set(['MAXIMIZE_CONVERSIONS', 'TARGET_CPA', 'MAXIMIZE_CONVERSION_VALUE', 'TARGET_ROAS']);
const LEARNING = { LEARNING_NEW: 'Mới tạo — đang học', LEARNING_SETTING_CHANGE: 'Đang học lại vì đổi cài đặt', LEARNING_BUDGET_CHANGE: 'Đang học lại vì đổi ngân sách',
  LEARNING_COMPOSITION_CHANGE: 'Đang học lại vì thêm / bớt chiến dịch', LEARNING_CONVERSION_TYPE_CHANGE: 'Đang học lại vì đổi loại chuyển đổi', LEARNING_CONVERSION_SETTING_CHANGE: 'Đang học lại vì đổi cài đặt chuyển đổi',
  LIMITED_BY_BUDGET: 'Bị giới hạn bởi ngân sách', LIMITED_BY_LOW_PRIORITY_SPEND: 'Bị giới hạn chi tiêu', LIMITED_BY_LOW_QUALITY: 'Bị giới hạn vì chất lượng thấp', LIMITED_BY_INVENTORY: 'Ít lượt tìm kiếm',
  LIMITED_BY_DATA: 'Thiếu dữ liệu chuyển đổi', LIMITED_BY_CPC_BID_CEILING: 'Bị chặn bởi giới hạn giá thầu CPC tối đa', MISCONFIGURED_ZERO_ELIGIBILITY: 'Cài đặt sai — không chạy được', MISCONFIGURED_CONVERSION_TYPES: 'Cài đặt chuyển đổi sai', ENABLED: 'Đã học xong', PAUSED: 'Tạm dừng', PENDING: 'Chờ chạy' };

// ---------- Lịch chạy quảng cáo ----------
export const WEEK = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];
const WEEK_VI = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'], WEEK_EN = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const hh = (h) => String(h).padStart(2, '0') + ':00';
// hours = { from, to, days: [0..6] (0 = Thứ 2) } → danh sách khung giờ; null / cả tuần 0–24 = chạy cả ngày
export function scheduleOf(hours) {
  if (!hours) return [];
  const { from, to, days } = hours;
  if (from === 0 && to === 24 && days.length === 7) return [];
  return days.map((d) => ({ day: WEEK[d], from, to }));
}
export function scheduleText(hours) {
  if (!hours || !scheduleOf(hours).length) return 'Cả ngày, mọi ngày trong tuần';
  const d = hours.days, run = d.length === d[d.length - 1] - d[0] + 1 && d.length > 2;
  return `${hh(hours.from)}–${hh(hours.to)}, ${run ? `${WEEK_VI[d[0]]}–${WEEK_VI[d[d.length - 1]]}` : d.map((x) => WEEK_VI[x]).join(', ')}`;
}
const editorSchedule = (hours) => scheduleOf(hours).map((x) => `(${WEEK_EN[WEEK.indexOf(x.day)]}[${hh(x.from)}-${hh(x.to)}])`).join(';');

// Lịch chạy { from, to, days } → chuẩn hoá; null = cả ngày. Sai → lỗi rõ ràng
export function normHours(h) {
  if (!h) return null;
  const from = Number(h.from), to = Number(h.to), days = [...new Set((Array.isArray(h.days) ? h.days : []).map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort((a, c) => a - c);
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to > 24 || from >= to) throw new Error('Giờ chạy không hợp lệ (giờ bắt đầu phải nhỏ hơn giờ kết thúc, 0–24)');
  if (!days.length) throw new Error('Chọn ít nhất 1 ngày chạy trong tuần');
  return from === 0 && to === 24 && days.length === 7 ? null : { from, to, days };
}

// ---------- Chấm điểm mẫu quảng cáo (ước tính theo cách Google chấm "Sức mạnh quảng cáo") ----------
const low = (s) => clean(s).toLowerCase();
const words = (s) => new Set(low(s).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1));
function similar(a, b) { const A = words(a), B = words(b); if (!A.size || !B.size) return false; let n = 0; for (const w of A) if (B.has(w)) n++; return n >= 2 && n / (A.size + B.size - n) >= 0.75; }
const THEMES = [
  ['cta', 'kêu gọi hành động (Gọi ngay, Đặt lịch, Nhận báo giá…)', /(gọi|đặt|nhận|liên hệ|đăng ký|mua|tư vấn|nhắn|zalo|xem ngay)/i],
  ['offer', 'giá / ưu đãi / con số', /(\d|giá|%|miễn phí|ưu đãi|giảm|tặng|trả góp)/i],
  ['trust', 'uy tín (kinh nghiệm, cam kết, bảo hành, đánh giá)', /(uy tín|kinh nghiệm|năm|cam kết|bảo hành|chuyên nghiệp|đánh giá|chứng nhận|bác sĩ|chuyên gia|khách hàng)/i],
  ['speed', 'nhanh / tiện (trong ngày, tận nơi, 24/7)', /(nhanh|trong ngày|tận nơi|tại nhà|24\/7|ngay|đúng hẹn|miễn phí vận chuyển)/i],
];
export function adStrength(ad = {}, keywords = []) {
  const H = (ad.headlines || []).map((x) => clean(x)).filter(Boolean), D = (ad.descriptions || []).map((x) => clean(x)).filter(Boolean);
  const kws = [...new Set(keywords.map((k) => low(typeof k === 'string' ? k : k.text)).filter(Boolean))].sort((a, b) => a.length - b.length).slice(0, 5);
  const tips = []; let score = 0;
  score += H.length >= 15 ? 30 : H.length >= 11 ? 24 : H.length >= 8 ? 15 : H.length >= 3 ? 6 : 0;
  if (H.length < 11) tips.push(`Thêm tiêu đề: đang có ${H.length}/15 (nên từ 11 trở lên)`);
  score += D.length >= 4 ? 15 : D.length === 3 ? 10 : D.length === 2 ? 5 : 0;
  if (D.length < 4) tips.push(`Thêm mô tả: đang có ${D.length}/4`);
  const withKw = kws.length ? H.filter((h) => kws.some((k) => low(h).includes(k))).length : 0;
  if (kws.length) { score += withKw >= 3 ? 20 : withKw === 2 ? 14 : withKw === 1 ? 7 : 0; if (withKw < 3) tips.push(`Đưa từ khóa chính ("${kws[0]}") vào thêm tiêu đề: đang có ${withKw}/3`); }
  else score += 10;
  let dup = 0; const dups = [];
  for (let i = 0; i < H.length; i++) for (let j = i + 1; j < H.length; j++) if (low(H[i]) === low(H[j]) || similar(H[i], H[j])) { dup++; if (dups.length < 2) dups.push(`"${H[i]}" ≈ "${H[j]}"`); }
  score += dup === 0 ? 15 : dup === 1 ? 8 : 0;
  if (dup) tips.push(`Tiêu đề quá giống nhau (${dups.join(', ')}) — Google sẽ coi như 1, nên viết khác hẳn`);
  const all = H.join(' | '), have = THEMES.filter(([, , re]) => re.test(all)), miss = THEMES.filter(([, , re]) => !re.test(all));
  score += Math.min(15, have.length * 5);
  if (have.length < 3) tips.push(`Thêm tiêu đề về: ${miss.slice(0, 2).map(([, l]) => l).join('; ')}`);
  const short = H.filter((h) => len(h) <= 15).length, long = H.filter((h) => len(h) >= 24).length;
  score += short && long ? 5 : 0;
  if (H.length >= 5 && !(short && long)) tips.push(short ? 'Thêm vài tiêu đề dài (≥ 24 ký tự) để quảng cáo đầy đủ hơn' : 'Thêm vài tiêu đề ngắn (≤ 15 ký tự) để Google ghép linh hoạt');
  const label = score >= 85 ? 'Rất tốt' : score >= 70 ? 'Tốt' : score >= 50 ? 'Trung bình' : 'Kém';
  return { score, label, level: score >= 70 ? 'ok' : score >= 50 ? 'warn' : 'bad', tips, headlines: H.length, descriptions: D.length, withKeyword: withKw };
}

// ---------- 6. Soát chính sách khi soạn quảng cáo ----------
const SENSITIVE = [
  [/(chữa khỏi|khỏi hẳn|dứt điểm|trị dứt|đặc trị|thần dược|không tái phát)/i, 'Y tế: không hứa chữa khỏi / dứt điểm (Google từ chối "tuyên bố y tế chưa chứng minh")'],
  [/(giảm \d+ ?kg|giảm cân cấp tốc|trước và sau|trước sau)/i, 'Sức khỏe / thẩm mỹ: không hứa kết quả cụ thể, không dùng "trước – sau"'],
  [/(vay nhanh|giải ngân trong|không cần thẩm định|nợ xấu vẫn vay|lãi suất 0)/i, 'Tài chính: dễ bị hạn chế — cần ghi rõ lãi suất, phí; không hứa "nợ xấu vẫn vay"'],
  [/(cá cược|nhà cái|casino|lô đề|xổ số online)/i, 'Cờ bạc: bị cấm / cần giấy phép'],
  [/(thuốc lá điện tử|vape|pod|rượu)/i, 'Sản phẩm bị hạn chế (thuốc lá điện tử, đồ uống có cồn)'],
  [/(\b100 ?%|cam kết tuyệt đối|bảo đảm tuyệt đối|chắc chắn đậu|đảm bảo đỗ)/i, 'Cam kết tuyệt đối dễ bị coi là gây hiểu lầm — chỉ dùng nếu chứng minh được trên trang đích'],
  [/(số 1|số một|tốt nhất|rẻ nhất|duy nhất|hàng đầu)/i, 'So sánh nhất ("tốt nhất", "số 1"…) cần bằng chứng trên trang đích, nếu không dễ bị hạn chế'],
];
export function policyCheck(texts = []) {
  const out = [];
  for (const raw of texts) {
    const t = String(raw ?? ''), kind = raw && typeof raw === 'object' ? raw.kind : null;
    const s = kind ? String(raw.text ?? '') : t, k = kind || (len(s) <= LIMITS.headline ? 'headline' : 'description');
    const add = (level, msg) => out.push({ text: s, kind: k, level, msg });
    const max = k === 'headline' ? LIMITS.headline : k === 'callout' ? 25 : k === 'sitelink' ? 25 : LIMITS.description;
    if (!s.trim()) continue;
    if (len(s) > max) add('bad', `Dài ${len(s)} ký tự — tối đa ${max}`);
    if (k === 'headline' && s.includes('!')) add('bad', 'Tiêu đề không được có dấu chấm than');
    if (/([!?.,])\1/.test(s)) add('bad', 'Lặp dấu câu (!!, ??, ..) — Google từ chối');
    if (/(\p{Lu}{2,}\s+){1,}\p{Lu}{2,}/u.test(s) || /\b\p{Lu}{5,}\b/u.test(s) && !/\b(HCM|TPHCM|SEO|CEO|VIP|COVID|ISO|BHYT|HCMC)\b/.test(s)) add('bad', 'Viết hoa toàn bộ từ — chỉ được viết hoa chữ viết tắt');
    if (/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}★☆✓✔→←]/u.test(s)) add('bad', 'Có biểu tượng / emoji — Google không cho dùng trong quảng cáo');
    if (/(\d[\s.-]?){9,11}/.test(s)) add('warn', 'Có số điện thoại trong nội dung — dùng tiện ích "Số điện thoại" thay vì ghi vào chữ');
    if (/(https?:\/\/|www\.|\.com\b|\.vn\b)/i.test(s)) add('warn', 'Có địa chỉ web trong nội dung — Google dễ từ chối');
    if (/(click (vào )?đây|bấm vào đây|nhấp vào đây)/i.test(s)) add('warn', '"Bấm vào đây" là lời kêu gọi chung chung, Google không khuyến khích — ghi rõ hành động (Nhận báo giá, Đặt lịch…)');
    for (const [re, msg] of SENSITIVE) if (re.test(s)) add('warn', msg);
  }
  return out;
}

// ---------- 3. Dựng cấu trúc từ khóa / nhóm quảng cáo ----------
const PATTERNS = [
  ['{s}', 'PHRASE'], ['{s}', 'EXACT'], ['giá {s}', 'PHRASE'], ['{s} giá bao nhiêu', 'PHRASE'], ['báo giá {s}', 'PHRASE'], ['{s} {a}', 'PHRASE'],
  ['{s} uy tín', 'PHRASE'], ['{s} ở đâu', 'PHRASE'], ['dịch vụ {s}', 'PHRASE'],
];
const slug = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 15);
function fit(list, max, n) { const out = [], seen = new Set(); for (const x of list) { const t = clean(x); if (t && len(t) <= max && !seen.has(t.toLowerCase())) { seen.add(t.toLowerCase()); out.push(t); } if (out.length >= n) break; } return out; }
export function draftAd(service, area) {
  const S = cap(service), A = area ? clean(area, 20) : '';
  const headlines = fit([S, A && `${S} ${A}`, `Báo giá ${service}`, `${S} uy tín`, `Giá ${service} hợp lý`, A && `Phục vụ tại ${A}`, 'Tư vấn miễn phí', 'Nhận báo giá trong ngày',
    'Gọi ngay để được tư vấn', 'Đặt lịch nhanh chóng', 'Đội ngũ giàu kinh nghiệm', 'Giá rõ ràng, minh bạch', 'Hỗ trợ tận tình', `${S} chuyên nghiệp`, 'Liên hệ qua Zalo', 'Ưu đãi cho khách mới'].filter(Boolean), LIMITS.headline, 15);
  const descriptions = fit([`${S} chuyên nghiệp${A ? ` tại ${A}` : ''}. Tư vấn miễn phí, báo giá rõ ràng trước khi làm.`, `Đội ngũ giàu kinh nghiệm, hỗ trợ tận tình. Gọi ngay hoặc nhắn Zalo để được tư vấn.`,
    `Nhận báo giá ${service} nhanh trong ngày. Giá minh bạch, không phát sinh chi phí ẩn.`, 'Đặt lịch dễ dàng, phục vụ đúng hẹn. Liên hệ ngay hôm nay để nhận ưu đãi cho khách mới.',
    `${S} uy tín${A ? ` tại ${A}` : ''}. Tư vấn miễn phí, báo giá rõ ràng.`, 'Báo giá nhanh trong ngày, giá minh bạch, không phát sinh chi phí ẩn.', 'Tư vấn miễn phí. Gọi ngay hoặc nhắn Zalo để được hỗ trợ.'], LIMITS.description, 4);
  return { headlines, descriptions, path1: slug(service), path2: A ? slug(A) : '' };
}
export function buildStructure(profile, ideas = []) {
  const services = (profile.services || []).map((s) => clean(s, 60).toLowerCase()).filter(Boolean).slice(0, 10);
  const area = clean(profile.area, 30), ar = area.toLowerCase(), byKw = new Map(ideas.map((i) => [String(i.keyword).toLowerCase(), i]));
  const groups = services.map((s) => {
    const kws = [], seen = new Set();
    for (const [p, m] of PATTERNS) {
      if (p.includes('{a}') && !ar) continue;
      const text = p.replace('{s}', s).replace('{a}', ar).replace(/\s+/g, ' ').trim(), key = text + '|' + m;
      if (len(text) > 80 || seen.has(key)) continue; seen.add(key);
      const i = byKw.get(text); kws.push({ text, match: m, searches: i?.searches ?? null, bid: i?.high ?? null, on: true });
    }
    // Ý tưởng từ Keyword Planner có chứa dịch vụ → thêm vào nhưng để người dùng tự tích
    const toks = s.split(' ').filter((w) => w.length > 1);
    for (const i of ideas) { const t = String(i.keyword).toLowerCase(); if (toks.every((w) => t.includes(w)) && !kws.some((k) => k.text === t) && kws.length < 25 && i.searches >= 10)
      kws.push({ text: t, match: 'PHRASE', searches: i.searches, bid: i.high ?? null, on: false }); }
    return { name: cap(s), final_url: profile.website || '', keywords: kws, ad: draftAd(s, area) };
  });
  const negatives = [...new Set([...BASE_NEG.flatMap((k) => NEG_PRESETS[k]?.words || []), ...(NEG_INDUSTRY[profile.industry] || [])])];
  return { groups, negatives };
}
// File nhập Google Ads Editor (cho tài khoản chạy bằng Script): Tệp → Nhập → Dán / Từ tệp
export function editorCsv(plan) {
  const H = ['Campaign', 'Campaign Type', 'Campaign Status', 'Budget', 'Bid Strategy Type', 'Networks', 'Languages', 'Location', 'Ad Schedule', 'Ad Group', 'Keyword', 'Criterion Type', 'Final URL',
    ...Array.from({ length: 15 }, (_, i) => `Headline ${i + 1}`), ...Array.from({ length: 4 }, (_, i) => `Description ${i + 1}`), 'Path 1', 'Path 2'];
  const q = (v) => { const s = String(v ?? ''); return /^[=+\-@]/.test(s) ? `'${s}` : /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const row = (o) => H.map((h) => q(o[h])).join(',');
  const C = plan.name, lines = [row({ Campaign: C, 'Campaign Type': 'Search', 'Campaign Status': 'Paused', Budget: r0(plan.budget), 'Bid Strategy Type': 'Maximize clicks',
    Networks: 'Google search', Languages: 'vi', Location: (plan.areaNames || []).join(';') || 'Vietnam', 'Ad Schedule': editorSchedule(plan.hours) })];
  for (const w of plan.negatives || []) lines.push(row({ Campaign: C, Keyword: w, 'Criterion Type': 'Campaign negative phrase' }));
  for (const gp of plan.groups) {
    lines.push(row({ Campaign: C, 'Ad Group': gp.name }));
    for (const k of gp.keywords) lines.push(row({ Campaign: C, 'Ad Group': gp.name, Keyword: k.text, 'Criterion Type': k.match === 'EXACT' ? 'Exact' : k.match === 'BROAD' ? 'Broad' : 'Phrase' }));
    if (gp.ad) { const o = { Campaign: C, 'Ad Group': gp.name, 'Final URL': gp.final_url, 'Path 1': gp.ad.path1, 'Path 2': gp.ad.path2 };
      gp.ad.headlines.forEach((h, i) => { o[`Headline ${i + 1}`] = h; }); gp.ad.descriptions.forEach((d, i) => { o[`Description ${i + 1}`] = d; }); lines.push(row(o)); }
  }
  return '﻿' + [H.join(','), ...lines].join('\r\n');
}

// ---------- 9. Lịch việc 30 ngày đầu ----------
export const PLAN = [
  { key: 'profile', day: 0, title: 'Điền hồ sơ & tính ngân sách', why: 'Biết CPA tối đa chịu được trước khi chi đồng nào', tab: 'budget' },
  { key: 'tracking', day: 0, title: 'Kiểm tra đo lường + gửi thử 1 chuyển đổi', why: 'Đo sai thì mọi tối ưu sau đều sai', tab: 'tracking' },
  { key: 'settings', day: 0, title: 'Soát cài đặt chiến dịch', why: 'Tắt mạng Hiển thị, chỉ người ở trong vùng, tắt tự áp dụng gợi ý', tab: 'audit' },
  { key: 'landing', day: 0, title: 'Kiểm tra trang đích', why: 'Trang lỗi, chậm, thiếu nút gọi hoặc làm mất mã click thì tiền quảng cáo bị phí', tab: 'landing' },
  { key: 'negatives', day: 0, title: 'Thêm danh sách phủ định ban đầu', why: 'Chặn người tìm việc, đồ miễn phí, tự học… ngay từ đầu', tab: 'build' },
  { key: 'launch', day: 0, title: 'Kiểm tra lần cuối rồi bật chiến dịch', why: 'Bật khi đo lường, trang đích, cài đặt, quảng cáo đều đạt', tab: 'launch' },
  { key: 'assets', day: 1, title: 'Thêm đủ tiện ích quảng cáo', why: 'Quảng cáo to hơn, nhiều chỗ bấm hơn, điểm chất lượng tốt hơn', tab: 'assets' },
  { key: 'approved', day: 1, title: 'Xem quảng cáo đã được duyệt và có hiển thị', why: 'Bị từ chối hoặc link lỗi thì tiền không chạy', link: '/optimize#suc-khoe' },
  { key: 'terms3', day: 3, title: 'Lọc cụm từ tìm kiếm lần 1', why: 'Phủ định từ không liên quan trước khi tốn nhiều tiền', link: '/optimize' },
  { key: 'fraud5', day: 5, title: 'Xem click ảo & IP đáng ngờ', why: 'Chặn sớm đối thủ / bot', link: '/protect' },
  { key: 'leads7', day: 7, title: 'Đối chiếu lead thật với chuyển đổi Google đếm', why: 'Phát hiện đếm trùng hoặc đếm thiếu', link: '/conversions' },
  { key: 'time7', day: 7, title: 'Xem giờ & thiết bị ra khách', why: 'Chưa nên chỉnh mạnh — chỉ ghi nhận xu hướng', link: '/kpi' },
  { key: 'terms10', day: 10, title: 'Lọc cụm từ tìm kiếm lần 2', why: 'Dữ liệu nhiều hơn → phủ định chính xác hơn', link: '/optimize' },
  { key: 'learn14', day: 14, title: 'Kiểm tra chiến dịch đã học xong chưa', why: 'Học xong mới nên đổi giá thầu / ngân sách', tab: 'learning' },
  { key: 'ads14', day: 14, title: 'Thêm 1 mẫu quảng cáo mới để so sánh', why: 'Xem điểm chất lượng và tiêu đề nào được Google chấm thấp', link: '/adsplus#assets' },
  { key: 'bid21', day: 21, title: 'Xem lộ trình giá thầu', why: 'Đủ chuyển đổi thì chuyển sang Tối đa hoá chuyển đổi', tab: 'bidding' },
  { key: 'review30', day: 30, title: 'Đánh giá tháng đầu: CPA thật so với CPA tối đa', why: 'Quyết định tăng ngân sách, giữ nguyên hay sửa trang đích', tab: 'budget' },
];

// Mục giải thích thuật ngữ (dùng chung với nav.js qua API /api/setup/glossary nếu cần)
export function makeSetup({ db, settings, adsplus = null, convCheck = null, telegram = null, dashUrl = () => '', api = g, now = () => Date.now(), isApi = () => enabled.ads, fetchImpl = (...a) => fetch(...a), aiFetch = null }) {
  const getJ = (k, d) => { try { return JSON.parse(settings.get(k) || '') ?? d; } catch { return d; } };
  const setJ = (k, v) => settings.set({ [k]: JSON.stringify(v) });

  // ---------- 1. Hồ sơ + tính ngân sách ----------
  function profile() {
    const p = getJ('setup.profile', {});
    return { industry: p.industry || '', services: Array.isArray(p.services) ? p.services : [], area: p.area || '', website: p.website || '', phone: p.phone || '',
      price: p.price ?? '', profit: p.profit ?? '', close: p.close ?? '', cvr: p.cvr ?? '', cpc: p.cpc ?? '', start: p.start || '', hours: p.hours || null };
  }
  function saveProfile(b = {}) {
    const p = profile();
    if (b.industry !== undefined) { if (b.industry && !INDUSTRIES[b.industry]) throw new Error('Ngành không hợp lệ'); p.industry = b.industry; }
    if (b.services !== undefined) p.services = (Array.isArray(b.services) ? b.services : String(b.services).split(/\n|,/)).map((s) => clean(s, 60)).filter(Boolean).slice(0, 10);
    if (b.area !== undefined) p.area = clean(b.area, 60);
    if (b.website !== undefined) { const w = clean(b.website, 300); if (w && !/^https?:\/\/[^\s.]+\.[^\s]+$/i.test(w)) throw new Error('Website phải bắt đầu bằng https://'); p.website = w; }
    if (b.phone !== undefined) { const ph = String(b.phone).replace(/[^\d+]/g, '').slice(0, 15); if (ph && !/^(\+?84|0)\d{8,10}$/.test(ph)) throw new Error('Số điện thoại doanh nghiệp không hợp lệ'); p.phone = ph; }
    for (const k of ['price', 'profit', 'cpc']) if (b[k] !== undefined) p[k] = b[k] === '' ? '' : Math.max(0, num(b[k]));
    for (const k of ['close', 'cvr']) if (b[k] !== undefined) { const v = b[k] === '' ? '' : num(b[k]); if (v !== '' && (v <= 0 || v > 100)) throw new Error('Tỉ lệ phải từ 0,1 đến 100%'); p[k] = v; }
    if (b.start !== undefined) { if (b.start && !/^\d{4}-\d{2}-\d{2}$/.test(b.start)) throw new Error('Ngày bắt đầu không hợp lệ'); p.start = b.start; }
    if (b.hours !== undefined) p.hours = normHours(b.hours);
    setJ('setup.profile', p);
    markDone('profile', !!(p.industry && p.profit));
    return p;
  }
  // Số thật của tài khoản 30 ngày (nếu đã chạy)
  function actual(days = 30) {
    const from = vnDate(now() - days * DAY);
    const a = db.prepare('SELECT SUM(cost) cost, SUM(clicks) clicks, SUM(conversions) conv FROM ads_daily WHERE date >= ?').get(from) || {};
    const s = db.prepare("SELECT COUNT(*) n FROM sessions WHERE started_at >= ? AND gclid IS NOT NULL").get(now() - days * DAY).n;
    const l = db.prepare("SELECT COUNT(*) n, SUM(status = 'won') won FROM leads WHERE created_at >= ? AND quality IN ('ok','suspect')").get(now() - days * DAY) || {};
    // Liên hệ thật từ quảng cáo đo trên website (form / gọi / Zalo có gclid, đã lọc click ảo)
    const w = db.prepare("SELECT COUNT(*) n FROM conversions WHERE created_at >= ? AND suspicious = 0 AND gclid IS NOT NULL AND gclid != ''").get(now() - days * DAY).n;
    return { cost: a.cost || 0, clicks: a.clicks || 0, conv: a.conv || 0, web: w, adSessions: s, leads: l.n || 0, won: l.won || 0 };
  }
  function calc(p = profile()) {
    const d = IND_DEF[p.industry] || IND_DEF['dich-vu'], A = actual(30), src = {};
    const pick = (k, v, own, def) => { if (v !== '' && v != null && Number(v) > 0) { src[k] = 'Sếp nhập'; return Number(v); } if (own) { src[k] = 'Số thật 30 ngày'; return own; } src[k] = 'Ước tính theo ngành'; return def; };
    const cpc = pick('cpc', p.cpc, A.clicks >= 50 ? A.cost / A.clicks : 0, d.cpc);
    // Website đo được liên hệ thì dùng số đó — chuyển đổi Google hay bị thổi phồng (xem chỉ đường, ghé trang… đặt làm chuyển đổi chính)
    // Số liệu lead chưa cập nhật (Sếp tắt "Dùng số liệu lead") thì không dùng lead / đơn chốt
    const L = settings.get('leads.use') === '1' ? A.leads : 0, W = settings.get('leads.use') === '1' ? A.won : 0;
    const res = A.web >= 5 ? Math.max(A.web, L) : Math.max(L, A.conv);
    const cvr = pick('cvr', p.cvr === '' ? '' : Number(p.cvr) / 100, A.clicks >= 100 && res >= 10 ? res / A.clicks : 0, d.cvr);
    const close = pick('close', p.close === '' ? '' : Number(p.close) / 100, L >= 20 && W ? W / L : 0, d.close);
    const profit = Number(p.profit) || (Number(p.price) ? Number(p.price) * 0.3 : 0);
    src.profit = p.profit ? 'Sếp nhập' : p.price ? 'Ước 30% giá bán' : 'Chưa có';
    const maxCpa = profit * close, targetCpa = maxCpa * 0.7, cpl = cvr ? cpc / cvr : 0;
    const tier = (clicks, label, why) => ({ label, why, daily: round1k(cpc * clicks), monthly: round1k(cpc * clicks * 30.4), clicks, leads: Math.round(clicks * cvr * 30.4 * 10) / 10,
      orders: Math.round(clicks * cvr * close * 30.4 * 10) / 10, profit: r0(clicks * cvr * close * 30.4 * profit - cpc * clicks * 30.4) });
    const learnClicks = cvr ? Math.max(10, Math.ceil(1 / cvr)) : 20; // ~1 khách/ngày = 30 chuyển đổi/tháng → đủ cho Google học
    const tiers = [tier(10, 'Thử nghiệm', 'Tối thiểu ~10 click/ngày để có dữ liệu — chưa đủ cho Google tự tối ưu'),
      tier(learnClicks, 'Đủ để Google học', '≈ 1 khách/ngày (30 chuyển đổi/tháng) — mức khuyên dùng'), tier(learnClicks * 2, 'Tăng tốc', '≈ 2 khách/ngày, khi CPA đã ổn')];
    const verdict = !profit ? { level: 'todo', text: 'Nhập lợi nhuận mỗi đơn để biết CPA tối đa chịu được' }
      : cpl > maxCpa ? { level: 'bad', text: `Chi phí mỗi khách dự kiến ${r0(cpl).toLocaleString('vi')} ₫ cao hơn mức chịu được ${r0(maxCpa).toLocaleString('vi')} ₫ → dễ lỗ. Cần tăng tỉ lệ ra khách của trang (form, nút gọi, ưu đãi), tỉ lệ chốt, hoặc chọn dịch vụ lãi cao hơn để chạy trước.` }
      : cpl > targetCpa ? { level: 'warn', text: 'Có lãi nhưng mỏng — để dư địa, nên tối ưu trang đích và lọc từ khóa kỹ ngay từ đầu.' }
      : { level: 'ok', text: 'Kinh tế đơn vị ổn: chi phí mỗi khách dự kiến thấp hơn mức chịu được.' };
    return { cpc: r0(cpc), cvr, close, profit: r0(profit), maxCpa: r0(maxCpa), targetCpa: r0(targetCpa), cpl: r0(cpl), maxCpc: r0(cpc * 1.6), tiers, verdict, src, actual: A };
  }

  // ---------- 2. Kiểm tra đo lường ----------
  const uploadOn = () => (isApi() ? !!enabled.offlineConversions : settings.get('offlineViaScript') === '1');
  function tracking() {
    // acts: nút sửa ngay trên trang (POST /api/setup/enable { what, id, kind })
    const t = now(), items = [], add = (key, label, status, detail, fix, acts) => items.push({ key, label, status, detail, fix, ...(acts?.length ? { acts } : {}) });
    const s7 = db.prepare('SELECT COUNT(*) n, SUM(gclid IS NOT NULL OR gbraid IS NOT NULL OR wbraid IS NOT NULL) ads FROM sessions WHERE started_at >= ?').get(t - 7 * DAY);
    add('tag', 'Mã theo dõi Ads Guard trên website', s7.n ? 'ok' : 'bad', s7.n ? `${s7.n.toLocaleString('vi')} lượt truy cập 7 ngày qua` : 'Chưa nhận lượt truy cập nào — chưa gắn mã hoặc gắn sai trang', s7.n ? null : '/connect');
    const cv = db.prepare('SELECT name, COUNT(*) n FROM conversions WHERE created_at >= ? GROUP BY name ORDER BY n DESC').all(t - 30 * DAY);
    const tot = cv.reduce((a, x) => a + x.n, 0), names = cv.map((x) => x.name);
    add('conv', 'Ghi nhận chuyển đổi (form, gọi, Zalo)', tot ? 'ok' : s7.n ? 'warn' : 'bad', tot ? `${tot} chuyển đổi 30 ngày: ${cv.slice(0, 5).map((x) => `${x.name} ${x.n}`).join(', ')}` : 'Chưa có chuyển đổi nào — gửi thử 1 chuyển đổi bên dưới', tot ? null : 'test');
    const miss = ['form_submit', 'call_click', 'zalo_click'].filter((k) => !names.some((n) => n === k || n.startsWith(k.split('_')[0])));
    if (tot && miss.length) add('types', 'Đủ loại liên hệ', 'warn', `Chưa thấy: ${miss.map((k) => ({ form_submit: 'gửi form', call_click: 'bấm gọi', zalo_click: 'bấm Zalo' }[k])).join(', ')} — nếu website có nút này thì kiểm tra lại`, '/convert');
    const api = isApi(), scriptAt = Number(settings.get('_scriptLastAt') || 0);
    add('ads', 'Kết nối Google Ads', api ? 'ok' : scriptAt > t - 3 * DAY ? 'ok' : 'bad', api ? 'Google Ads API' : scriptAt ? `Google Ads Script — chạy lần cuối ${new Date(scriptAt + 7 * 3600_000).toISOString().slice(0, 16).replace('T', ' ')}` : 'Chưa kết nối', api || scriptAt > t - 3 * DAY ? null : '/connect');
    const cost7 = db.prepare('SELECT SUM(cost) c FROM ads_daily WHERE date >= ?').get(vnDate(t - 7 * DAY)).c || 0;
    add('gclid', 'Click quảng cáo về tới website (mã click Google)', !cost7 ? 'todo' : s7.ads ? 'ok' : 'bad',
      !cost7 ? 'Chưa chạy quảng cáo — sẽ kiểm tra khi có chi tiêu' : s7.ads ? `${s7.ads} lượt từ quảng cáo 7 ngày qua` : 'Đã tiêu tiền nhưng không thấy click quảng cáo nào về website → tự gắn thẻ đang tắt, hoặc trang đích chưa có mã theo dõi, hoặc trang chuyển hướng làm mất mã', cost7 && !s7.ads ? '/connect' : null);
    const au = getJ('setup.audit', null);
    if (au?.autoTagging != null) add('autotag', 'Tự động gắn thẻ (auto-tagging)', au.autoTagging ? 'ok' : 'bad', au.autoTagging ? 'Đang bật' : 'Đang TẮT — Google không gắn mã click, không đẩy được chuyển đổi về', au.autoTagging ? null : 'Google Ads → Quản trị → Cài đặt tài khoản → Tự động gắn thẻ → Bật');
    const ca = db.prepare("SELECT * FROM ads_conv_actions WHERE status = 'ENABLED'").all();
    if (ca.length) {
      const prim = ca.filter((c) => c.primary_goal), weak = prim.filter((c) => /PAGE_VIEW|ENGAGEMENT|DEFAULT/.test(c.category || '')), many = prim.filter((c) => c.counting === 'MANY_PER_CLICK' && !/PURCHASE/.test(c.category || ''));
      add('primary', 'Chuyển đổi chính trong Google Ads', !prim.length ? 'bad' : weak.length || many.length ? 'warn' : 'ok',
        !prim.length ? 'Chưa có hành động chuyển đổi nào là "Chính" → Google không biết tối ưu theo cái gì'
          : [`${prim.length} chuyển đổi chính: ${prim.slice(0, 4).map((c) => c.name).join(', ')}`, weak.length ? `⚠ "${weak[0].name}" là xem trang / tương tác — không nên là chuyển đổi chính` : '', many.length ? `⚠ "${many[0].name}" đang đếm "Mọi lần" — khách liên hệ nên đếm "Một lần"` : ''].filter(Boolean).join(' · '),
        !prim.length || weak.length || many.length ? '/measure#doi-chieu' : null,
        api ? [...weak.slice(0, 3).map((c) => ({ what: 'convfix', id: c.id, kind: 'secondary', label: `Đổi "${c.name}" thành phụ` })),
          ...many.filter((c) => !weak.includes(c)).slice(0, 3).map((c) => ({ what: 'convfix', id: c.id, kind: 'once', label: `"${c.name}" đếm Một lần` }))] : []);
    } else add('primary', 'Chuyển đổi chính trong Google Ads', api ? 'todo' : 'manual', api ? 'Chưa đọc được danh sách chuyển đổi — bấm "Đồng bộ" ở Ads nâng cao' : 'Tự kiểm tra: Google Ads → Mục tiêu → Chuyển đổi: chỉ "Gửi form / Gọi / Zalo" là Chính, đếm "Một lần"', null);
    const up = uploadOn();
    // "Đang bật" chưa đủ: nếu 7 ngày qua đẩy lỗi hết thì Google không nhận được gì — báo rõ, không ghi "ok"
    const upd = up ? db.prepare(`SELECT COALESCE(SUM(uploaded_to_ads = 1),0) sent, COALESCE(SUM(uploaded_to_ads = -1),0) err,
      (SELECT upload_error FROM conversions WHERE uploaded_to_ads = -1 AND created_at >= ? ORDER BY id DESC LIMIT 1) last FROM conversions WHERE created_at >= ?`).get(t - 7 * DAY, t - 7 * DAY) : null;
    if (up && upd.err) add('upload', 'Đẩy chuyển đổi (đã lọc click ảo) về Google Ads', upd.sent ? 'warn' : 'bad',
      `${upd.sent ? `Đẩy được ${upd.sent}, lỗi ${upd.err}` : `Không đẩy được chuyển đổi nào (${upd.err} lỗi)`} trong 7 ngày. Lỗi gần nhất: ${String(upd.last || '').slice(0, 200)} Sửa xong, các chuyển đổi lỗi tự gửi lại trong vòng 1 giờ.`, '/settings');
    else add('upload', 'Đẩy chuyển đổi (đã lọc click ảo) về Google Ads', up ? 'ok' : 'warn', up ? (upd?.sent ? `Đang bật · đẩy được ${upd.sent} trong 7 ngày` : 'Đang bật') : 'Chưa bật — Google sẽ học cả chuyển đổi ảo / trùng', up ? null : '/settings');
    // Chỉ đẩy liên hệ thật (lọc bấm gọi không gọi, xác nhận Zalo) — convcheck.js
    if (convCheck && up) {
      const C = convCheck.cfg(), S = convCheck.stats(t);
      const lost = S.call.desktop + S.call.noLeave + S.call.back;
      add('verify', 'Chỉ đẩy liên hệ thật (lọc bấm gọi không gọi được, xác nhận Zalo)', C.call === 'smart' ? 'ok' : 'warn',
        C.call === 'smart' ? `Đang lọc · 7 ngày: ${S.call.total} lượt bấm gọi, ${lost} không phải cuộc gọi thật${S.zalo.total ? ` · Zalo ${S.zalo.total} lượt, ${S.zalo.confirmed} đã xác nhận nhắn tin` : ''}${C.zalo === 'confirmed' ? ' · chỉ đẩy Zalo đã nhắn' : ''}`
          : 'Đang đẩy mọi lượt bấm gọi — kể cả bấm trên máy tính (không gọi được) → Google học sai', '/conversions#xac-nhan',
        C.call === 'smart' ? [] : [{ what: 'verify', label: 'Bật lọc' }]);
    }
    // Cho Google biết khách nào đáng giá: giá trị theo chất lượng → đơn chốt kèm doanh thu → khớp bằng email / SĐT
    if (up) {
      const V = readValues(settings);
      add('values', 'Giá trị chuyển đổi theo chất lượng khách', V.mode === 'quality' ? 'ok' : 'warn',
        V.mode === 'quality' ? `Đang bật: form tốt ${V.form_ok.toLocaleString('vi')} ₫ · gọi ${V.call.toLocaleString('vi')} ₫ · Zalo ${V.zalo.toLocaleString('vi')} ₫ · lead rác không đẩy`
          : 'Đang TẮT — mọi chuyển đổi gửi giá trị 0, Google tối ưu theo số lượt bấm chứ không theo khách tốt', '/convert#gia-tri',
        V.mode === 'quality' ? [] : [{ what: 'values', label: 'Bật với giá trị mặc định' }]);
      const won = api ? !!config.ads.wonConversionAction : settings.get('wonViaScript') === '1';
      add('won', 'Đẩy đơn chốt kèm doanh thu thật về Google Ads', won ? 'ok' : 'warn',
        won ? 'Đang bật — lead chuyển "Chốt đơn" kèm giá trị được gửi thành chuyển đổi "Chốt đơn"' : 'Chưa bật — Google không biết lượt liên hệ nào thành đơn hàng, không dùng được giá thầu theo doanh thu',
        api ? null : '/start#sec-ads', api && !won ? [{ what: 'won', label: 'Tạo chuyển đổi "Chốt đơn"' }] : []);
      if (api) {
        let tr = null; try { tr = JSON.parse(settings.get('_adsTracking') || 'null'); } catch { tr = null; }
        const on = !!config.ads.ecl;
        add('ecl', 'Chuyển đổi nâng cao cho khách tiềm năng (khớp bằng SĐT / email đã mã hoá)', on && tr?.ecl !== false ? 'ok' : 'warn',
          !on ? 'Đang TẮT — khách gửi form không còn mã click (đổi máy, sau nhiều ngày) thì Google không khớp được'
            : tr?.ecl === false ? 'Ads Guard đã bật nhưng trong Google Ads chưa bật: Mục tiêu → Chuyển đổi → Cài đặt → Chuyển đổi nâng cao cho khách hàng tiềm năng → Bật → chọn "Google Ads API"'
              : 'Đang bật — gửi kèm SĐT / email đã mã hoá SHA-256', '/adsplus#ecl', on ? [] : [{ what: 'ecl', label: 'Bật' }]);
      }
    }
    const test = getJ('setup.test', null);
    let golive = null;
    if (test?.at) {
      // Chỉ tính chuyển đổi thuộc ĐÚNG phiên thử (mở bằng link có ?ag_test=MÃ). Khách thật gửi form cùng lúc vẫn được ghi nhận
      // bình thường ở mọi báo cáo, nhưng không làm bài kiểm tra "đạt".
      const ids = testSessions(test);
      const got = ids.length ? db.prepare(`SELECT name, COUNT(*) n FROM conversions WHERE session_id IN (${ids.map(() => '?').join(',')}) GROUP BY name`).all(...ids) : [];
      const other = got.length ? 0 : db.prepare('SELECT COUNT(*) n FROM conversions WHERE created_at >= ?').get(test.at).n;
      add('test', 'Gửi thử 1 chuyển đổi', got.length ? 'ok' : t - test.at > 30 * 60_000 ? 'bad' : 'wait', got.length ? `Đã nhận từ phiên thử: ${got.map((x) => `${x.name} ×${x.n}`).join(', ')}`
        : (t - test.at > 30 * 60_000 ? 'Quá 30 phút chưa nhận chuyển đổi nào từ phiên thử — kiểm tra mã theo dõi trên trang có form / nút' : 'Đang chờ… mở link thử, gửi form hoặc bấm nút gọi / Zalo')
          + (other ? ` (có ${other} chuyển đổi khác trong lúc chờ — không thuộc phiên thử nên không tính; nếu đó là lượt Sếp thử, hãy mở đúng link có mã ${test.code || ''})` : ''), null);
      golive = goLive(test, up);
    }
    const bad = items.filter((x) => x.status === 'bad').length;
    if (!bad && items.some((x) => x.key === 'test' && x.status === 'ok')) markDone('tracking', true);
    return { items, golive, bad, warn: items.filter((x) => x.status === 'warn').length, ok: items.filter((x) => x.status === 'ok').length };
  }

  // 🚦 Chạy thử TOÀN BỘ luồng trước khi nhận khách / bật quảng cáo: mở website bằng link có ?ag_test=MÃ → gửi form →
  // từng bước được kiểm: có lượt vào → có chuyển đổi → không bị coi là click ảo → thành khách tiềm năng → báo Telegram →
  // giao cho sale → sẵn sàng đẩy về Google Ads. Lượt thử nhận ra nhờ mã trong địa chỉ trang (không lẫn với khách thật).
  function goLive(test, uploadOn) {
    const t = now(), late = t - test.at > 30 * 60_000, steps = [];
    const step = (key, label, status, detail) => steps.push({ key, label, status, detail });
    const code = test.code || '';
    const ids = testSessions(test);
    // Chỉ chuyển đổi của ĐÚNG phiên thử mới được tính. Không còn "lấy chuyển đổi đầu tiên sau khi bấm Bắt đầu":
    // lead thật đến cùng lúc sẽ làm bài kiểm tra đạt sai (lead thật vẫn được ghi nhận bình thường, chỉ không tính cho bài thử).
    const conv = ids.length ? db.prepare(`SELECT * FROM conversions WHERE session_id IN (${ids.map(() => '?').join(',')}) ORDER BY id LIMIT 1`).get(...ids) : null;
    const others = !ids.length ? db.prepare('SELECT COUNT(*) n FROM conversions WHERE created_at >= ?').get(test.at).n : 0;
    const wait = late ? 'bad' : 'wait';
    step('visit', 'Có lượt vào website từ link thử', ids.length ? 'ok' : others ? (late ? 'bad' : 'warn') : wait,
      ids.length ? 'Mã theo dõi đang chạy' : others ? `Có ${others} chuyển đổi trong lúc chờ nhưng không thuộc phiên mở bằng link thử (mã ${code}) nên không tính — nếu Sếp đã mở đúng link, website có thể đang bỏ tham số trên địa chỉ trang (chuyển hướng), làm mất cả mã click Google` : late ? 'Quá 30 phút chưa thấy — kiểm tra mã theo dõi đã gắn trên website chưa' : 'Đang chờ… mở link thử trên điện thoại');
    step('conv', 'Gửi form / bấm gọi được ghi nhận', conv ? 'ok' : ids.length ? (late ? 'bad' : 'wait') : 'wait',
      conv ? `Đã nhận "${conv.name}" từ phiên thử` : ids.length ? (late ? 'Có lượt vào nhưng chưa có chuyển đổi — form / nút chưa được theo dõi (xem mục "Chuyển đổi" ở trên)' : 'Đang chờ… gửi form hoặc bấm nút gọi / Zalo') : 'Chờ bước trên');
    if (!conv) return { code, steps, passed: false, done: !!(late && !ids.length) };
    const lead = db.prepare('SELECT * FROM leads WHERE conv_id = ? ORDER BY id LIMIT 1').get(conv.id);
    let leadWhy = []; try { leadWhy = JSON.parse(lead?.quality_reasons || '[]'); } catch { leadWhy = []; }
    const why = conv.flag_reason || (lead?.quality === 'spam' ? `lead bị chấm rác (${leadWhy.slice(0, 2).join('; ') || 'xem chất lượng'}) — khi thử hãy điền tên, SĐT thật và thao tác như khách` : 'điểm click ảo cao');
    step('clean', 'Không bị chặn nhầm là click ảo / lead rác', conv.suspicious ? 'bad' : 'ok',
      conv.suspicious ? `Bị đánh dấu đáng ngờ: ${why}${conv.flag_reason ? ' — ngưỡng chặn có thể đang quá chặt, hoặc IP mạng công ty đang bị gắn cờ' : ''}` : 'Khách thật được giữ nguyên');
    step('lead', 'Thành khách tiềm năng (có tên / SĐT)', lead ? (lead.quality === 'spam' ? 'bad' : 'ok') : 'warn',
      lead ? (lead.quality === 'spam' ? 'Bị chấm là lead rác — kiểm tra lại bộ lọc chất lượng' : `Khách #${lead.id}${lead.phone ? ' · có SĐT' : ''}`) : 'Chuyển đổi chưa tạo khách — với nút gọi / Zalo là bình thường; hãy thử thêm 1 lần GỬI FORM để kiểm tra form có gửi tên / SĐT về Ads Guard');
    if (lead) {
      const tg = telegram?.enabled?.();
      step('telegram', 'Báo khách mới qua Telegram', !tg ? 'warn' : lead.notified ? 'ok' : t - lead.created_at > 3 * 60_000 ? 'bad' : 'wait',
        !tg ? 'Chưa kết nối Telegram — sale sẽ không được báo ngay khi có khách' : lead.notified ? 'Đã gửi vào nhóm Telegram' : t - lead.created_at > 3 * 60_000 ? 'Quá 3 phút chưa gửi — kiểm tra "Báo lead" trong Cài đặt Telegram' : 'Đang chờ gửi…');
      step('assign', 'Giao cho sale', lead.assigned_to ? 'ok' : 'warn', lead.assigned_to ? `Đã giao cho ${lead.assigned_to}` : 'Chưa giao cho ai — bật Phân công tự động ở Chuyển đổi → Sale (không bắt buộc nếu chỉ 1 người gọi)');
    }
    const click = conv.gclid || conv.gbraid || conv.wbraid;
    step('upload', 'Sẵn sàng đẩy chuyển đổi về Google Ads', !uploadOn ? 'warn' : 'ok',
      !uploadOn ? 'Chưa bật đẩy chuyển đổi — Google không học được khách thật' : click ? (conv.uploaded_to_ads === 1 ? 'Lượt thử có mã click và đã đẩy' : 'Lượt thử có mã click — sẽ được đẩy ở lần đồng bộ tới') : 'Đang bật · lượt thử không đến từ quảng cáo nên không đẩy (đúng)');
    const done = steps.every((s) => s.status !== 'wait'), passed = done && !steps.some((s) => s.status === 'bad');
    if (passed && !test.passedAt) setJ('setup.test', { ...test, passedAt: t });
    return { code, steps, passed, done, passedAt: passed ? test.passedAt || t : null, lead: lead?.id || null, cleaned: !!test.cleaned };
  }
  // Phiên mở bằng link thử (?ag_test=MÃ) — mã có ở địa chỉ trang đầu tiên của phiên
  function testSessions(test) {
    const code = test?.code || '';
    if (!/^[A-Z0-9]{4,12}$/.test(code)) return [];
    const re = new RegExp(`[?&#]ag_test=${code}(?![A-Za-z0-9])`);
    return db.prepare("SELECT id, landing_url FROM sessions WHERE started_at >= ? AND landing_url LIKE ? ORDER BY started_at LIMIT 20").all(test.at - 60_000, `%ag_test=${code}%`)
      .filter((r) => re.test(r.landing_url || '')).map((r) => r.id);
  }
  // Dọn dữ liệu thử: khách thử chuyển sang "rác", không đẩy về Google Ads, không tính vào báo cáo
  function cleanTest() {
    const test = getJ('setup.test', null);
    if (!test?.at) throw new Error('Chưa chạy thử');
    const ids = testSessions(test);
    if (!ids.length) return { leads: 0, conversions: 0 };
    const q = ids.map(() => '?').join(',');
    const c = db.prepare(`UPDATE conversions SET uploaded_to_ads = CASE WHEN uploaded_to_ads = 0 THEN 2 ELSE uploaded_to_ads END,
      upload_error = COALESCE(upload_error, 'Lượt chạy thử'), flag_reason = 'Lượt chạy thử go-live' WHERE session_id IN (${q})`).run(...ids).changes;
    const l = db.prepare(`UPDATE leads SET status = 'junk', note = TRIM(COALESCE(note, '') || ' [Chạy thử go-live]'), updated_at = ? WHERE session_id IN (${q})`).run(now(), ...ids).changes;
    setJ('setup.test', { ...test, cleaned: now() });
    return { leads: l, conversions: c };
  }
  // Nút "sửa ngay" trong bảng kiểm tra đo lường
  async function enable({ what, id, kind } = {}) {
    if (what === 'values') settings.set({ convValues: JSON.stringify(validateValues({ mode: 'quality' }, readValues(settings))) });
    else if (what === 'verify') { if (!convCheck) throw new Error('Chưa có'); convCheck.save({ call: 'smart' }); }
    else if (what === 'ecl') { if (!isApi()) throw new Error('Cần kết nối Google Ads API'); settings.set({ 'ads.ecl': '1' }); }
    else if (what === 'won') {
      if (!isApi()) throw new Error('Cần kết nối Google Ads API — tài khoản chạy bằng Script: bật "Đẩy đơn chốt" trong Cài đặt');
      if (!config.ads.wonConversionAction) settings.set({ 'ads.wonConversionAction': await api.createUploadConversionAction(config.wonConvName, 'CONVERTED_LEAD') });
    } else if (what === 'convfix') {
      if (!adsplus) throw new Error('Chưa có');
      await adsplus.fixConversion({ id, kind });
    } else throw new Error('Việc không hợp lệ');
    return tracking();
  }
  function startTest() {
    const at = now(), code = Math.random().toString(36).slice(2, 8).toUpperCase();
    setJ('setup.test', { at, code });
    let url = profile().website || '';
    if (url) { try { const u = new URL(/^https?:/i.test(url) ? url : `https://${url}`); u.searchParams.set('ag_test', code); url = u.toString(); } catch { url = ''; } }
    return { at, code, url };
  }

  // ---------- 4 + 5. Soát cài đặt + tiện ích ----------
  async function refreshAudit() {
    if (!isApi()) throw new Error('Cần kết nối Google Ads API để đọc cài đặt. Tài khoản chạy bằng Script: dùng danh sách tự kiểm tra bên dưới.');
    const r = await api.fetchCampaignSetup();
    setJ('setup.audit', { ...r, at: now() });
    return audit();
  }
  const MANUAL = [
    ['display', 'Chiến dịch Tìm kiếm: TẮT "Mạng hiển thị"', 'Cài đặt chiến dịch → Mạng → bỏ tích "Mạng hiển thị của Google"'],
    ['partners', 'Người mới: tắt "Đối tác tìm kiếm"', 'Cài đặt chiến dịch → Mạng → bỏ tích "Đối tác tìm kiếm của Google"'],
    ['presence', 'Vị trí: chỉ "Hiện diện" (người đang ở trong vùng)', 'Cài đặt chiến dịch → Vị trí → Tùy chọn vị trí → "Hiện diện: người ở hoặc thường xuyên ở vị trí đã chọn"'],
    ['location', 'Chọn đúng tỉnh / thành phục vụ', 'Không để "Tất cả quốc gia và lãnh thổ"'],
    ['language', 'Ngôn ngữ: Tiếng Việt (+ Tiếng Anh nếu cần)', 'Cài đặt chiến dịch → Ngôn ngữ'],
    ['schedule', 'Lịch chạy theo giờ có người nghe máy', 'Cài đặt chiến dịch → Lịch quảng cáo'],
    ['autoapply', 'Tắt "Tự động áp dụng đề xuất"', 'Đề xuất → Tự động áp dụng → bỏ tích tất cả'],
    ['bidding', 'Giá thầu: mới chạy dùng "Tối đa hoá lượt click" có giới hạn CPC', 'Chưa có ≥15 chuyển đổi/30 ngày thì chưa dùng CPA / ROAS mục tiêu'],
    ['broad', 'Không dùng từ khóa "Đối sánh rộng" khi chưa có giá thầu thông minh', 'Dùng Cụm từ / Chính xác'],
  ];
  function audit() {
    const au = getJ('setup.audit', null), manual = getJ('setup.manual', {}), C = calc();
    if (!au) return { mode: isApi() ? 'api' : 'manual', fresh: false, manual: MANUAL.map(([key, label, how]) => ({ key, label, how, done: !!manual[key] })), campaigns: [], issues: [] };
    const kwBroad = new Map(db.prepare("SELECT campaign_id, COUNT(*) n FROM ads_keywords WHERE match_type = 'BROAD' GROUP BY campaign_id").all().map((x) => [x.campaign_id, x.n]));
    const conv30 = new Map(db.prepare('SELECT campaign_id, SUM(conversions) c FROM ads_daily WHERE date >= ? GROUP BY campaign_id').all(vnDate(now() - 29 * DAY)).map((x) => [x.campaign_id, x.c]));
    const issues = [], push = (c, key, level, text, fix, how) => issues.push({ campaign_id: c?.id || '', campaign: c?.name || 'Toàn tài khoản', key, level, text, fix: fix || null, how: how || '' });
    for (const c of au.campaigns) {
      const search = c.type === 'SEARCH';
      if (search && c.display) push(c, 'display', 'bad', 'Chiến dịch Tìm kiếm đang bật Mạng Hiển thị — tiền bị chia sang banner kém chất lượng', 'display');
      if (search && c.partners) push(c, 'partners', 'warn', 'Đang bật Đối tác tìm kiếm — người mới nên tắt để dễ kiểm soát', 'partners');
      if (c.geoType === 'PRESENCE_OR_INTEREST') push(c, 'presence', 'bad', 'Vị trí đang là "Hiện diện hoặc quan tâm" — người ở nơi khác chỉ tìm về vùng này cũng thấy quảng cáo', 'presence');
      if (!c.crit.LOCATION && !c.crit.PROXIMITY) push(c, 'location', 'bad', 'Chưa chọn vùng — quảng cáo hiện ở mọi nơi trên thế giới', null, 'Cài đặt chiến dịch → Vị trí → nhập tỉnh / thành phục vụ');
      if (!c.crit.LANGUAGE) push(c, 'language', 'warn', 'Chưa chọn ngôn ngữ', null, 'Cài đặt chiến dịch → Ngôn ngữ → Tiếng Việt');
      if (search && !c.crit.AD_SCHEDULE) push(c, 'schedule', 'info', 'Chưa đặt lịch chạy — nếu ngoài giờ không ai nghe máy thì nên giới hạn giờ', null, 'Cài đặt chiến dịch → Lịch quảng cáo');
      const conv = conv30.get(c.id) || 0;
      if (SMART.has(c.bidding) && conv < 15) push(c, 'bidding', 'warn', `Dùng "${BID_LABEL[c.bidding] || c.bidding}" nhưng mới có ${Math.round(conv)} chuyển đổi/30 ngày — Google thiếu dữ liệu, chi phí dễ thất thường`, null, 'Cân nhắc "Tối đa hoá lượt click" có giới hạn CPC tới khi đủ 15–30 chuyển đổi/tháng');
      if (kwBroad.get(c.id) && !SMART.has(c.bidding)) push(c, 'broad', 'warn', `${kwBroad.get(c.id)} từ khóa Đối sánh rộng nhưng giá thầu không phải thông minh — dễ khớp từ không liên quan`, null, 'Đổi sang Cụm từ / Chính xác');
      if (search && c.budget && C.tiers[1].daily && c.budget < C.tiers[0].daily) push(c, 'budget', 'warn', `Ngân sách ${r0(c.budget).toLocaleString('vi')} ₫/ngày thấp hơn mức thử nghiệm tối thiểu ${C.tiers[0].daily.toLocaleString('vi')} ₫ — khó có dữ liệu`, null, 'Tăng ngân sách hoặc gộp bớt chiến dịch / nhóm');
      if (search) {
        const has = (f) => (c.assets[f] || 0) + (au.accountAssets?.[f] || 0);
        const miss = [['SITELINK', 4, 'đường liên kết'], ['CALLOUT', 4, 'chú thích'], ['STRUCTURED_SNIPPET', 1, 'đoạn nội dung có cấu trúc'], ['CALL', 1, 'số điện thoại']].filter(([f, n]) => has(f) < n);
        if (miss.length) push(c, 'assets', 'warn', `Thiếu tiện ích: ${miss.map(([f, n, l]) => `${l} (có ${has(f)}/${n})`).join(', ')}`, 'assets');
      }
    }
    if (au.autoApply?.length) push(null, 'autoapply', 'bad', `Đang bật tự áp dụng ${au.autoApply.length} loại đề xuất của Google (vd tự tăng ngân sách, đổi kiểu khớp) — tắt để không bị đổi tài khoản mà không biết`, null, 'Google Ads → Đề xuất → Tự động áp dụng → bỏ tích');
    if (au.autoTagging === false) push(null, 'autotag', 'bad', 'Tự động gắn thẻ đang TẮT', null, 'Quản trị → Cài đặt tài khoản → Tự động gắn thẻ');
    const order = { bad: 0, warn: 1, info: 2 };
    issues.sort((a, b) => order[a.level] - order[b.level]);
    if (!issues.some((x) => x.level === 'bad')) markDone('settings', true);
    return { mode: 'api', fresh: true, at: au.at, warnings: au.warnings || [], campaigns: au.campaigns.map((c) => ({ id: c.id, name: c.name, type: c.type, bidding: BID_LABEL[c.bidding] || c.bidding, budget: c.budget, assets: c.assets })),
      issues, manual: MANUAL.map(([key, label, how]) => ({ key, label, how, done: !!manual[key] })) };
  }
  function tick(key, done) { const m = getJ('setup.manual', {}); if (!MANUAL.some((x) => x[0] === key)) throw new Error('Mục không hợp lệ'); if (done) m[key] = now(); else delete m[key]; setJ('setup.manual', m);
    if (MANUAL.every(([k]) => m[k])) markDone('settings', true); return audit(); }
  async function fix(campaignId, kind) {
    if (!isApi()) throw new Error('Cần Google Ads API để sửa tự động');
    if (!/^\d+$/.test(String(campaignId))) throw new Error('Chiến dịch không hợp lệ');
    await api.fixCampaignSetting(campaignId, kind);
    const au = getJ('setup.audit', null), c = au?.campaigns.find((x) => x.id === String(campaignId));
    if (c) { if (kind === 'display') c.display = false; if (kind === 'partners') c.partners = false; if (kind === 'presence') c.geoType = 'PRESENCE'; setJ('setup.audit', au); }
    return { ok: true, message: { display: 'Đã tắt Mạng Hiển thị', partners: 'Đã tắt Đối tác tìm kiếm', presence: 'Đã chuyển sang "Hiện diện"' }[kind], audit: audit() };
  }

  // Tiện ích: bản nháp từ hồ sơ + link đích sẵn có
  function assetDraft() {
    const p = profile(), svc = p.services.map((s) => cap(clean(s, 25)));
    const urls = [...new Set(db.prepare("SELECT final_url FROM ads_ad_groups WHERE final_url != ''").all().map((x) => x.final_url))];
    const callouts = fit(['Tư vấn miễn phí', 'Báo giá trong ngày', 'Giá minh bạch', 'Hỗ trợ qua Zalo', 'Đội ngũ kinh nghiệm', 'Đặt lịch nhanh', p.area ? `Phục vụ tại ${clean(p.area, 14)}` : ''], 25, 6);
    const sitelinks = svc.slice(0, 4).map((s, i) => ({ text: s.slice(0, 25), url: urls[i] || p.website || '', d1: 'Tư vấn miễn phí', d2: 'Báo giá rõ ràng' }));
    for (const [t] of [['Liên hệ'], ['Bảng giá'], ['Giới thiệu']]) if (sitelinks.length < 4) sitelinks.push({ text: t, url: p.website || '', d1: '', d2: '' });
    return { callouts, sitelinks, snippet: { header: 'Dịch vụ', values: svc.slice(0, 10).map((s) => s.slice(0, 25)) }, phone: p.phone };
  }
  async function pushAssets(b = {}) {
    if (!isApi()) throw new Error('Cần Google Ads API. Tài khoản chạy Script: thêm tay trong Google Ads → Quảng cáo → Thành phần.');
    const camps = (Array.isArray(b.campaigns) ? b.campaigns : []).map(String).filter((x) => /^\d+$/.test(x));
    if (!camps.length) throw new Error('Chọn ít nhất 1 chiến dịch');
    const a = { callouts: fit(b.callouts || [], 25, 10), sitelinks: (b.sitelinks || []).filter((s) => s && clean(s.text) && /^https?:\/\//.test(s.url || '')).slice(0, 8).map((s) => ({ text: clean(s.text, 25), url: clean(s.url, 1000), d1: clean(s.d1, 35), d2: clean(s.d2, 35) })),
      snippet: b.snippet?.values?.length ? { header: clean(b.snippet.header, 30) || 'Dịch vụ', values: fit(b.snippet.values, 25, 10) } : null, phone: b.phone ? String(b.phone).replace(/[^\d+]/g, '') : '' };
    const issues = policyCheck([...a.callouts.map((text) => ({ text, kind: 'callout' })), ...a.sitelinks.map((s) => ({ text: s.text, kind: 'sitelink' }))]).filter((x) => x.level === 'bad');
    if (issues.length) throw new Error(`Có ${issues.length} lỗi chính sách: "${issues[0].text}" — ${issues[0].msg}`);
    if (new Set(a.sitelinks.map((s) => s.url)).size < a.sitelinks.length) throw new Error('Mỗi đường liên kết phải trỏ tới 1 trang khác nhau (Google từ chối link trùng)');
    const r = await api.addCampaignAssets(camps, a);
    markDone('assets', true);
    return { ...r, message: `Đã thêm ${r.added} tiện ích cho ${camps.length} chiến dịch${r.snippet?.startsWith('lỗi') ? ' (đoạn nội dung có cấu trúc chưa thêm được: ' + r.snippet.slice(5) + ')' : ''}` };
  }

  // ---------- 3. Dựng chiến dịch ----------
  async function structure({ useIdeas = true } = {}) {
    const p = profile();
    if (!p.services.length) throw new Error('Nhập ít nhất 1 dịch vụ / sản phẩm ở phần Hồ sơ');
    let ideas = [], ideaNote = '';
    if (useIdeas && isApi()) { try { ideas = await api.fetchKeywordIdeas({ keywords: p.services.slice(0, 10), url: p.website || '' }); } catch (e) { ideaNote = 'Không lấy được số lượt tìm từ Keyword Planner: ' + e.message; } }
    else if (!isApi()) ideaNote = 'Tài khoản chạy Script: chưa có số lượt tìm (Keyword Planner cần Google Ads API) — vẫn dựng được cấu trúc.';
    const s = buildStructure(p, ideas), C = calc(p);
    for (const gp of s.groups) gp.strength = adStrength(gp.ad, gp.keywords.filter((k) => k.on));
    return { name: `Tìm kiếm – ${INDUSTRIES[p.industry] || 'Dịch vụ'} – ${p.area || 'Việt Nam'}`, budget: C.tiers[1].daily, maxCpc: C.maxCpc, area: p.area, ...s, ideaNote, api: isApi(),
      schedule: scheduleText(p.hours), hours: p.hours, leadHours: leadHours(),
      issues: policyCheck(s.groups.flatMap((gp) => [...gp.ad.headlines.map((text) => ({ text, kind: 'headline' })), ...gp.ad.descriptions.map((text) => ({ text, kind: 'description' }))])) };
  }
  // Soát kế hoạch trước khi gửi sang Google: gom MỌI lỗi, mỗi lỗi gắn với đúng trường để giao diện tô đỏ đúng ô
  // (ngân sách thiếu / không hợp lệ, nhóm thiếu mẫu quảng cáo, thiếu URL, tiêu đề quá dài / sai chính sách…).
  // Lưu nháp KHÔNG đi qua bước này (nháp được phép dở dang).
  function planErrors(b = {}) {
    const errs = [], E = (field, message) => errs.push({ field, message });
    const rawB = String(b.budget ?? '').trim();
    let budget = null;
    const money = (v) => typeof v === 'number' ? Math.round(v) : Number(String(v).replace(/(₫|đ|vnd)\s*$/i, '').replace(/[.,\s]/g, '')) || 0; // 500.000 ₫ = 500,000 = 500000
    if (!rawB) E('budget', 'Chưa nhập ngân sách / ngày.');
    else if (!/^[\d.,\s]+\s*(₫|đ|vnd)?$/i.test(rawB) || !money(rawB)) E('budget', `Ngân sách "${rawB.slice(0, 30)}" không hợp lệ — nhập số tiền mỗi ngày, vd 500000.`);
    else if (money(rawB) < 10000) E('budget', 'Ngân sách tối thiểu 10.000 ₫ / ngày.');
    else if (money(rawB) > 1e9) E('budget', 'Ngân sách quá lớn (tối đa 1.000.000.000 ₫ / ngày) — kiểm tra lại số 0.');
    else budget = money(rawB);
    const rawC = String(b.maxCpc ?? '').trim();
    if (rawC && (!/^[\d.,\s]+\s*(₫|đ|vnd)?$/i.test(rawC))) E('maxCpc', 'Giới hạn giá click không hợp lệ — để trống hoặc nhập số tiền.');
    else if (rawC && budget && money(rawC) > budget) E('maxCpc', 'Giới hạn giá click lớn hơn ngân sách cả ngày.');
    // RMF C.96/97/98: chọn chiến lược giá thầu ngay khi tạo (mặc định Tối đa hoá lượt click theo lộ trình giá thầu)
    const strat = String(b.bidding || 'maxclicks');
    if (!BID_CHOICES[strat]) E('bidding', 'Chiến lược giá thầu không hợp lệ.');
    else if (strat === 'tcpa' && !(money(b.bidTarget) >= 1000)) E('bidTarget', 'Nhập CPA mục tiêu (từ 1.000 ₫).');
    else if (strat === 'troas' && !(Number(String(b.bidTarget ?? '').replace(',', '.').replace('%', '')) >= 10)) E('bidTarget', 'Nhập ROAS mục tiêu theo %, vd 400 (= doanh thu gấp 4 lần chi phí), tối thiểu 10%.');
    if (b.language !== undefined && !LANGS[b.language]) E('language', 'Ngôn ngữ không hợp lệ.');
    const src = Array.isArray(b.groups) ? b.groups.slice(0, 20) : [];
    if (!src.length) E('groups', 'Chưa có nhóm quảng cáo nào.');
    const groups = [];
    src.forEach((gp, i) => {
      const f = (k) => `groups.${i}.${k}`, name = clean(gp?.name, 80), url = clean(gp?.final_url, 1000);
      const keywords = (gp?.keywords || []).filter((k) => k && k.on !== false && clean(k.text)).slice(0, 50).map((k) => ({ text: clean(k.text, 80).toLowerCase(), match: ['EXACT', 'PHRASE', 'BROAD'].includes(k.match) ? k.match : 'PHRASE' }));
      if (!name) E(f('name'), `Nhóm ${i + 1}: chưa có tên nhóm.`);
      const label = name || `Nhóm ${i + 1}`;
      if (!keywords.length) E(f('keywords'), `Nhóm "${label}": chưa có từ khóa nào được chọn.`);
      if (!/^https?:\/\/[^\s.]+\.[^\s]+$/i.test(url)) E(f('final_url'), `Nhóm "${label}": thiếu hoặc sai link trang đích (https://…).`);
      const H = (gp?.ad?.headlines || []).map((x) => clean(x)).filter(Boolean), D = (gp?.ad?.descriptions || []).map((x) => clean(x)).filter(Boolean);
      if (!gp?.ad || !H.length && !D.length) E(f('ad'), `Nhóm "${label}": thiếu mẫu quảng cáo (RSA) — cần ít nhất ${LIMITS.minH} tiêu đề và ${LIMITS.minD} mô tả.`);
      else {
        // Từng dòng: quá dài / lỗi chính sách đỏ → báo đúng dòng (không âm thầm bỏ đi như trước)
        H.forEach((h, j) => { const bad = policyCheck([{ text: h, kind: 'headline' }]).find((x) => x.level === 'bad'); if (bad) E(f(`ad.headlines.${j}`), `Nhóm "${label}", tiêu đề ${j + 1} "${h}" lỗi chính sách / giới hạn: ${bad.msg}`); });
        D.forEach((d, j) => { const bad = policyCheck([{ text: d, kind: 'description' }]).find((x) => x.level === 'bad'); if (bad) E(f(`ad.descriptions.${j}`), `Nhóm "${label}", mô tả ${j + 1} lỗi chính sách / giới hạn: ${bad.msg}`); });
        const okH = fit(H, LIMITS.headline, 15), okD = fit(D, LIMITS.description, 4);
        if (okH.length < LIMITS.minH || okD.length < LIMITS.minD) E(f('ad'), `Nhóm "${label}": cần ít nhất ${LIMITS.minH} tiêu đề và ${LIMITS.minD} mô tả hợp lệ (đang có ${okH.length} tiêu đề, ${okD.length} mô tả).`);
      }
      groups.push({ name, final_url: url, keywords, ad: gp?.ad ? { headlines: fit(H, LIMITS.headline, 15), descriptions: fit(D, LIMITS.description, 4), path1: slug(gp.ad.path1 || ''), path2: slug(gp.ad.path2 || '') } : null });
    });
    return { errs, budget, groups };
  }
  function sanitizePlan(b = {}) {
    const { errs, budget, groups } = planErrors(b);
    let hours = profile().hours;
    if (b.hours !== undefined) { try { hours = normHours(b.hours); } catch (e) { errs.push({ field: 'hours', message: e.message }); } }
    if (errs.length) throw new FieldError(errs);
    const maxCpc = typeof b.maxCpc === 'number' ? Math.max(0, Math.round(b.maxCpc)) : Number(String(b.maxCpc ?? '').replace(/(₫|đ|vnd)\s*$/i, '').replace(/[.,\s]/g, '')) || 0;
    const strategy = String(b.bidding || 'maxclicks');
    const target = strategy === 'tcpa' ? Number(String(b.bidTarget).replace(/(₫|đ|vnd)\s*$/i, '').replace(/[.,\s]/g, ''))
      : strategy === 'troas' ? Number(String(b.bidTarget).replace(',', '.').replace('%', '')) / 100 : null;
    return { name: clean(b.name, 120) || 'Tìm kiếm – Ads Guard', budget, maxCpc, negatives: [...new Set((b.negatives || []).map((w) => clean(w, 80).toLowerCase()).filter(Boolean))].slice(0, 200),
      groups, area: clean(b.area, 120), hours, bidding: { strategy, target }, languages: LANGS[b.language || 'vi'] };
  }
  // Địa bàn: mọi tên tỉnh / thành phải khớp đúng 1 vùng của Google; không khớp → báo lỗi TRƯỚC khi tạo.
  // Chỉ chạy toàn Việt Nam khi người dùng chọn rõ "Toàn Việt Nam" (nationwide) — không bao giờ tự rơi về toàn quốc.
  async function resolveGeo(area, nationwide = false) {
    const names = splitArea(area);
    if (nationwide && names.length) throw fieldErr('area', 'Đã chọn "Toàn Việt Nam" nhưng vẫn nhập tỉnh / thành — bỏ một trong hai.');
    if (nationwide) return { geo: [], names: [], note: 'Toàn Việt Nam (đã chọn rõ)', nationwide: true };
    if (!names.length) throw fieldErr('area', 'Chưa chọn địa bàn. Nhập tỉnh / thành phục vụ, hoặc chọn rõ "Toàn Việt Nam".');
    let sg;
    try { sg = await api.suggestGeo(names); } catch (e) { throw fieldErr('area', `Không tra được địa bàn trên Google (${String(e.message).slice(0, 160)}) — chưa tạo gì, thử lại sau.`); }
    const picked = [], miss = [];
    for (const n of names) {
      const k = geoKey(n);
      // Ưu tiên gợi ý Google trả cho đúng cụm đã nhập (searchTerm); không có thì so tên vùng
      const hit = (sg || []).find((x) => x.rn && x.q != null && geoKey(x.q) === k && x.name)
        || (sg || []).find((x) => x.rn && x.q == null && x.name && (geoKey(x.name) === k || geoKey(x.name).startsWith(k) || k.startsWith(geoKey(x.name))));
      if (hit) picked.push({ input: n, rn: hit.rn, name: hit.name }); else miss.push(n);
    }
    if (miss.length) throw fieldErr('area', `Không tìm thấy địa bàn khớp trên Google: ${miss.join(', ')}. Sửa lại tên tỉnh / thành (vd "Hà Nội", "Hồ Chí Minh"), hoặc chọn rõ "Toàn Việt Nam".`);
    return { geo: [...new Set(picked.map((x) => x.rn))].slice(0, 20), names, matched: picked, note: picked.map((x) => x.name).join(', '), nationwide: false };
  }
  const account = () => String(settings.get('ads.customerId') || config.ads.customerId || '').replace(/\D/g, '');
  // Sau khi Google xác nhận tạo: gắn mã chiến dịch với dự án (danh sách chiến dịch của dự án) + tài khoản Ads,
  // để chiến dịch hiện ở bước "Kiểm tra & bật" và số liệu của nó không bị bộ lọc dự án xoá mất.
  function attachCreated(campaignId, name, extra = {}) {
    const id = String(campaignId || '').replace(/\D/g, '');
    if (!id) return null;
    const camps = String(settings.get('ads.campaigns') || '').split(',').map((x) => x.trim()).filter((x) => /^\d+$/.test(x));
    if (camps.length && !camps.includes(id)) settings.set({ 'ads.campaigns': [...camps, id].join(',') });
    const row = { id, name, customer_id: account(), at: now(), ...extra };
    const cr = getJ('setup.created', []);
    setJ('setup.created', [row, ...cr.filter((x) => !(x.id === id && (x.customer_id || '') === row.customer_id))].slice(0, 50));
    return row;
  }
  async function createCampaign(b) {
    if (!isApi()) throw new Error('Cần Google Ads API để tạo chiến dịch. Tài khoản chạy Script: bấm "Tải file Google Ads Editor".');
    const plan = sanitizePlan(b);
    const G = await resolveGeo(plan.area, !!b.nationwide);
    const r = await api.createSearchCampaign({ ...plan, geo: G.geo, nationwide: G.nationwide, schedule: scheduleOf(plan.hours) });
    markDone('negatives', plan.negatives.length > 0);
    if (r.campaignId) attachCreated(r.campaignId, plan.name);
    if (!profile().start) saveProfile({ start: vnDate(now()) });
    return { ...r, message: `Đã tạo chiến dịch "${plan.name}" ở trạng thái TẠM DỪNG: ${plan.groups.length} nhóm, ${plan.groups.reduce((a, x) => a + x.keywords.length, 0)} từ khóa, ${plan.negatives.length} từ phủ định, vùng: ${G.note}, lịch chạy: ${scheduleText(plan.hours)}. Sang bước "Kiểm tra & bật" để soát lần cuối rồi bật.` };
  }
  function csv(b) {
    const plan = sanitizePlan(b), names = splitArea(plan.area);
    if (b.nationwide && names.length) throw fieldErr('area', 'Đã chọn "Toàn Việt Nam" nhưng vẫn nhập tỉnh / thành — bỏ một trong hai.');
    if (!b.nationwide && !names.length) throw fieldErr('area', 'Chưa chọn địa bàn. Nhập tỉnh / thành phục vụ, hoặc chọn rõ "Toàn Việt Nam".');
    return editorCsv({ ...plan, areaNames: b.nationwide ? ['Vietnam'] : names });
  }

  // Giờ ra khách thật (90 ngày) → gợi ý khung giờ chạy phủ ≥ 90% khách
  function leadHours() {
    if (settings.get('leads.use') !== '1') return { n: 0, hist: Array(24).fill(0), from: null, to: null, share: null, off: true };
    const rows = db.prepare("SELECT created_at FROM leads WHERE created_at >= ? AND quality IN ('ok','suspect')").all(now() - 90 * DAY);
    const hist = Array(24).fill(0); for (const r of rows) hist[new Date(r.created_at + 7 * 3600_000).getUTCHours()]++;
    const n = rows.length; if (n < 20) return { n, hist, from: null, to: null, share: null };
    let best = null;
    for (let w = 1; w <= 24 && !best; w++) for (let f = 0; f + w <= 24; f++) { const c = hist.slice(f, f + w).reduce((a, x) => a + x, 0); if (c / n >= 0.9) { best = { from: f, to: f + w, share: c / n }; break; } }
    const outside = (h) => !h ? 0 : hist.filter((_, i) => i < h.from || i >= h.to).reduce((a, x) => a + x, 0) / n;
    return { n, hist, ...best, outsideNow: outside(profile().hours) };
  }
  function strength(b = {}) { return adStrength(b.ad || {}, b.keywords || []); }
  // AI viết mẫu RSA cho 1 nhóm trong bản nháp: chỉ trả về để điền vào ô soạn, không lưu, không gửi Google
  async function aiAd(b = {}) {
    const gp = b.group || {};
    const keywords = (Array.isArray(gp.keywords) ? gp.keywords : []).filter((k) => typeof k === 'string' || k?.on !== false).map((k) => (typeof k === 'string' ? k : k.text));
    const r = await writeNewAd({ group: { name: gp.name, keywords, final_url: gp.final_url }, profile: profile(), brands: b.brands, note: b.note }, { fetchImpl, ...(aiFetch ? { aiFetch } : {}) });
    const issues = policyCheck([...r.ad.headlines.map((text) => ({ text, kind: 'headline' })), ...r.ad.descriptions.map((text) => ({ text, kind: 'description' }))]);
    return { ...r, strength: adStrength(r.ad, keywords.map((text) => ({ text, on: true }))), issues };
  }

  // ---------- Kiểm tra trang đích trước khi chạy ----------
  const UA = 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36 AdsGuardSetup';
  async function fetchSafe(url) {
    let cur = url; const hops = [], t0 = Date.now();
    for (let hop = 0; hop < 6; hop++) {
      if (!(await safeUrl(cur))) throw new Error(hop ? 'Chuyển hướng tới địa chỉ không hợp lệ' : 'Link không hợp lệ (không phải địa chỉ công khai)');
      const r = await fetchImpl(cur, { redirect: 'manual', signal: AbortSignal.timeout(20_000), headers: { 'user-agent': UA, accept: 'text/html,*/*' } });
      if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { try { await r.body?.cancel(); } catch { /* bỏ qua */ } cur = new URL(r.headers.get('location'), cur).href; hops.push(cur); continue; }
      const html = r.status < 400 ? (await r.text()).slice(0, 3_000_000) : (await r.body?.cancel().catch(() => {}), '');
      return { status: r.status, final: cur, hops, html, ms: Date.now() - t0 };
    }
    throw new Error('Chuyển hướng quá nhiều lần');
  }
  async function checkPage(url, kws) {
    const items = [], add = (level, title, how = '') => items.push({ level, title, how });
    let res;
    const test = new URL(url); test.searchParams.set('gclid', 'AdsGuardTest123');
    try { res = await fetchSafe(test.href); } catch (e) {
      const m = String(e?.cause?.code || (/Timeout|Abort/.test(e?.name) ? e.name : e?.message) || e);
      add('bad', /ENOTFOUND|EAI_AGAIN/.test(m) ? 'Tên miền không truy cập được' : /Timeout|abort/i.test(m) ? 'Trang tải quá 20 giây' : /^(Link|Chuyển hướng)/.test(m) ? m : 'Không mở được trang: ' + m.slice(0, 120), 'Kiểm tra lại link, tên miền và máy chủ website');
      return { url, ok: false, score: 0, items };
    }
    if (res.status >= 400) { add('bad', `Trang trả về lỗi ${res.status}`, 'Google sẽ từ chối quảng cáo trỏ vào trang lỗi'); return { url, final: res.final, status: res.status, ok: false, score: 0, items }; }
    const fin = new URL(res.final);
    if (!fin.searchParams.has('gclid')) add('bad', 'Trang chuyển hướng làm MẤT mã click Google (gclid)', `Link quảng cáo nên trỏ thẳng tới ${res.final.split('?')[0]} — hoặc sửa chuyển hướng giữ nguyên ?tham số. Mất gclid thì không đẩy được chuyển đổi về Google.`);
    else if (res.hops.length) add('info', `Trang chuyển hướng ${res.hops.length} lần trước khi tới ${res.final.split('?')[0]}`, 'Nên trỏ link quảng cáo thẳng tới trang cuối để tải nhanh hơn');
    if (res.ms > 6000) add('bad', `Máy chủ phản hồi rất chậm (${(res.ms / 1000).toFixed(1)} giây)`, 'Khách trên điện thoại sẽ bỏ đi trước khi trang hiện ra — nâng hosting, bật cache / CDN');
    else if (res.ms > 3000) add('warn', `Máy chủ phản hồi chậm (${(res.ms / 1000).toFixed(1)} giây)`, 'Nên dưới 3 giây: bật cache, nén ảnh, bớt plugin');
    const f = analyzeHtml(res.html, res.final), h = heuristics(f, null, kws);
    for (const x of h.issues) add(/viewport/.test(x.title) ? 'bad' : x.priority === 'cao' ? 'warn' : 'info', x.title, x.how);
    const host = fin.hostname.replace(/^www\./, '');
    if (/\/t\.js/.test(res.html)) add('ok', 'Có mã theo dõi Ads Guard trên trang');
    else if (db.prepare("SELECT 1 FROM sessions WHERE started_at >= ? AND landing_url LIKE ? LIMIT 1").get(now() - 14 * DAY, `%${host}%`)) add('ok', 'Ads Guard đã nhận lượt truy cập từ trang này (mã gắn qua GTM / plugin)');
    else add('bad', 'Chưa thấy mã theo dõi Ads Guard trên trang', 'Gắn mã ở trang Kết nối (hoặc qua plugin WordPress / GTM) rồi kiểm tra lại');
    if (/googletagmanager\.com\/(gtag\/js|gtm\.js)/.test(res.html)) add('ok', 'Có thẻ Google (gtag / GTM)');
    else add('info', 'Chưa thấy thẻ Google (gtag / GTM)', 'Không bắt buộc nếu chuyển đổi đã được Ads Guard đẩy về Google Ads; nên có để làm danh sách tiếp thị lại');
    const order = { bad: 0, warn: 1, info: 2, ok: 3 }; items.sort((a, b) => order[a.level] - order[b.level]);
    const score = Math.max(0, h.score - items.filter((x) => x.level === 'bad' && !/viewport/.test(x.title)).length * 15);
    return { url, final: res.final.replace(/[?&]gclid=AdsGuardTest123/, '').replace(/\?$/, ''), status: res.status, ms: res.ms, ok: !items.some((x) => x.level === 'bad'), score,
      facts: { title: f.title, h1: f.h1[0] || '', tel: f.tel.length, forms: f.forms.length, zalo: f.zalo }, items };
  }
  async function landing(b = {}) {
    const p = profile(), kws = p.services;
    const urls = [...new Set([...(Array.isArray(b.urls) ? b.urls : []), p.website].map((u) => clean(u, 1000)).filter((u) => /^https?:\/\//i.test(u)))].slice(0, 10);
    if (!urls.length) throw new Error('Chưa có link trang đích — điền Website ở bước 1');
    const pages = [];
    for (const u of urls) pages.push(await checkPage(u, kws));
    const r = { at: now(), pages };
    setJ('setup.lp', r);
    // Lưu kết quả theo TỪNG URL (bước Kiểm tra & bật dùng đúng kết quả của URL trong chiến dịch, không dùng lần kiểm tra gần nhất chung chung)
    const cache = lpCache();
    for (const pg of pages) cache[urlKey(pg.url)] = { url: pg.url, final: pg.final || '', ok: !!pg.ok, score: pg.score || 0, at: r.at,
      bad: (pg.items || []).filter((x) => x.level === 'bad').map((x) => x.title).slice(0, 5) };
    const keep = Object.entries(cache).sort((a, b) => b[1].at - a[1].at).slice(0, 200);
    setJ('setup.lpUrls', Object.fromEntries(keep));
    if (pages.every((x) => x.ok)) markDone('landing', true);
    return r;
  }
  const lastLanding = () => getJ('setup.lp', null);
  const lpCache = () => { const c = getJ('setup.lpUrls', {}); return c && typeof c === 'object' && !Array.isArray(c) ? c : {}; };
  // Kết quả còn hiệu lực của từng URL: ok / lỗi / chưa kiểm tra (URL mới hoặc đã đổi) / hết hạn (quá 7 ngày)
  function landingFor(urls) {
    const cache = lpCache(), t = now();
    return [...new Set(urls.filter(Boolean))].map((u) => {
      const c = cache[urlKey(u)];
      if (!c) return { url: u, state: 'missing' };
      if (t - c.at > LP_TTL) return { url: u, state: 'expired', at: c.at };
      return { url: u, state: c.ok ? 'ok' : 'bad', at: c.at, bad: c.bad || [] };
    });
  }

  // ---------- Kiểm tra lần cuối + bật chiến dịch ----------
  async function launchList() {
    // Chỉ chiến dịch tạo cho đúng tài khoản Ads của dự án này (bản cũ không ghi tài khoản → coi như của dự án)
    const acc = account(), created = getJ('setup.created', []).filter((x) => !x.customer_id || !acc || x.customer_id === acc);
    if (!isApi()) return { mode: 'manual', created, campaigns: [], manual: LAUNCH_MANUAL };
    const list = await api.listPausedSearch();
    const mine = new Set(created.map((x) => x.id));
    return { mode: 'api', created, campaigns: list.map((c) => ({ ...c, fromSetup: mine.has(c.id) })).sort((a, b) => b.fromSetup - a.fromSetup), manual: LAUNCH_MANUAL };
  }
  const LAUNCH_MANUAL = [
    'Quảng cáo đã được duyệt (cột Trạng thái: "Đủ điều kiện" / "Đã duyệt") — không có "Bị từ chối"',
    'Mạng: chỉ Tìm kiếm Google; vị trí: "Hiện diện"; đúng tỉnh / thành; ngôn ngữ Tiếng Việt',
    'Mỗi nhóm có từ khóa và ít nhất 1 quảng cáo; đã thêm từ phủ định',
    'Ngân sách / ngày đúng mức đã tính; giá thầu Tối đa hoá lượt click có giới hạn CPC',
    'Phương thức thanh toán đã được thêm và còn hiệu lực',
  ];
  async function launchCheck(campaignId) {
    if (!isApi()) throw new Error('Cần Google Ads API để đọc chiến dịch. Tài khoản chạy Script: dùng danh sách tự kiểm tra rồi bật trong Google Ads.');
    const c = await api.fetchLaunchCheck(String(campaignId)), C = calc(), T = tracking();
    const items = [], add = (key, level, title, detail = '', fix = null) => items.push({ key, level, title, detail, fix });
    add('tracking', T.bad ? 'bad' : T.warn ? 'warn' : 'ok', 'Đo lường', T.bad ? `${T.bad} lỗi đo lường chưa sửa` : T.warn ? `${T.warn} cảnh báo` : 'Đạt', T.bad || T.warn ? 'tracking' : null);
    // Trang đích: dùng kết quả còn hiệu lực của ĐÚNG từng URL trong chiến dịch (nhóm đang bật, quảng cáo đang bật).
    // URL mới / URL đã đổi chưa có kết quả → phải kiểm tra lại; kết quả quá 7 ngày → hết hạn, kiểm tra lại.
    const urls = [...new Set(c.groups.filter((gp) => gp.status === 'ENABLED').flatMap((gp) => gp.ads.filter((a) => a.status === 'ENABLED').map((a) => a.url)).filter(Boolean))];
    const LS = landingFor(urls), stamp = (at) => new Date(at + 7 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');
    const lpBad = LS.filter((x) => x.state === 'bad'), lpNeed = LS.filter((x) => x.state === 'missing' || x.state === 'expired');
    const lpItem = { key: 'landing', level: !urls.length ? 'warn' : lpBad.length || lpNeed.length ? 'bad' : 'ok', title: 'Trang đích',
      detail: !urls.length ? 'Không đọc được URL nào của quảng cáo trong chiến dịch'
        : [lpBad.length ? `${lpBad.length} trang còn lỗi: ${lpBad.map((x) => `${x.url}${x.bad.length ? ` (${x.bad[0]})` : ''}`).join(', ')}` : '',
          lpNeed.length ? `${lpNeed.length} trang chưa có kết quả kiểm tra còn hiệu lực (URL mới, URL đã đổi hoặc quá 7 ngày): ${lpNeed.map((x) => x.url).join(', ')}` : '',
          !lpBad.length && !lpNeed.length ? `Đạt cả ${urls.length} URL của chiến dịch (kiểm tra gần nhất ${stamp(Math.min(...LS.map((x) => x.at)))})` : ''].filter(Boolean).join(' · '),
      fix: lpBad.length || lpNeed.length ? 'landing' : null, urls: [...lpBad, ...lpNeed].map((x) => x.url), pages: LS };
    items.push(lpItem);
    if (c.display) add('display', 'bad', 'Đang bật Mạng Hiển thị', 'Tiền bị chia sang banner kém chất lượng', 'fix:display');
    if (c.partners) add('partners', 'warn', 'Đang bật Đối tác tìm kiếm', 'Người mới nên tắt để dễ kiểm soát', 'fix:partners');
    if (c.geoType === 'PRESENCE_OR_INTEREST') add('presence', 'bad', 'Vị trí đang là "Hiện diện hoặc quan tâm"', 'Người ở nơi khác cũng thấy quảng cáo', 'fix:presence');
    if (!c.crit.LOCATION && !c.crit.PROXIMITY) add('location', 'bad', 'Chưa chọn vùng', 'Quảng cáo sẽ hiện ở mọi nơi trên thế giới');
    if (!c.crit.LANGUAGE) add('language', 'warn', 'Chưa chọn ngôn ngữ');
    if (!c.crit.NEGATIVE) add('negatives', 'warn', 'Chưa có từ phủ định cấp chiến dịch', 'Thêm danh sách phủ định ban đầu ở bước Từ khóa', 'build');
    add('schedule', c.crit.AD_SCHEDULE ? 'ok' : 'info', 'Lịch chạy', c.crit.AD_SCHEDULE ? `${c.crit.AD_SCHEDULE} khung giờ` : 'Chạy cả ngày — nếu ngoài giờ không ai nghe máy, đặt giờ ở bước 1');
    if (C.tiers[0].daily && c.budget < C.tiers[0].daily) add('budget', 'warn', `Ngân sách ${r0(c.budget).toLocaleString('vi')} ₫/ngày thấp`, `Thấp hơn mức thử nghiệm tối thiểu ${C.tiers[0].daily.toLocaleString('vi')} ₫ — khó có dữ liệu`);
    else add('budget', 'ok', `Ngân sách ${r0(c.budget).toLocaleString('vi')} ₫/ngày`);
    if (SMART.has(c.bidding)) add('bidding', 'warn', `Giá thầu "${BID_LABEL[c.bidding] || c.bidding}" khi chưa có dữ liệu`, 'Chiến dịch mới nên dùng Tối đa hoá lượt click có giới hạn CPC tới khi đủ 15–30 chuyển đổi/tháng');
    const groups = c.groups.filter((gp) => gp.status === 'ENABLED');
    if (!groups.length) add('groups', 'bad', 'Không có nhóm quảng cáo nào đang bật');
    const noKw = groups.filter((gp) => !gp.keywords), noAd = groups.filter((gp) => !gp.ads.some((a) => a.status === 'ENABLED'));
    if (noKw.length) add('keywords', 'bad', `${noKw.length} nhóm chưa có từ khóa`, noKw.map((x) => x.name).join(', '));
    if (noAd.length) add('ads', 'bad', `${noAd.length} nhóm chưa có quảng cáo đang bật`, noAd.map((x) => x.name).join(', '));
    const ads = groups.flatMap((gp) => gp.ads.filter((a) => a.status === 'ENABLED').map((a) => ({ ...a, group: gp.name })));
    const dis = ads.filter((a) => a.approval === 'DISAPPROVED'), lim = ads.filter((a) => a.approval === 'APPROVED_LIMITED' || a.approval === 'AREA_OF_INTEREST_ONLY'),
      rev = ads.filter((a) => a.approval !== 'DISAPPROVED' && (a.review === 'REVIEW_IN_PROGRESS' || a.approval === 'UNDER_REVIEW' || a.approval === 'UNKNOWN' || !a.approval));
    if (dis.length) add('approval', 'bad', `${dis.length} quảng cáo bị từ chối`, dis.map((a) => `${a.group}: ${a.topics.map(topicVi).join(', ') || 'không rõ lý do'}`).join(' · '));
    else if (lim.length) add('approval', 'warn', `${lim.length} quảng cáo bị hạn chế`, lim.map((a) => `${a.group}: ${a.topics.map(topicVi).join(', ') || 'hạn chế'}`).join(' · '));
    else if (rev.length) add('approval', 'wait', `${rev.length} quảng cáo đang chờ Google duyệt`, 'Thường xong trong 1 ngày làm việc. Có thể bật trước — quảng cáo tự chạy khi được duyệt.');
    else if (ads.length) add('approval', 'ok', `${ads.length} quảng cáo đã được duyệt`);
    const weak = ads.filter((a) => a.strength === 'POOR' || a.strength === 'AVERAGE');
    if (weak.length) add('strength', 'info', `${weak.length} quảng cáo có Sức mạnh "${weak.some((a) => a.strength === 'POOR') ? 'Kém' : 'Trung bình'}"`, 'Thêm tiêu đề khác nhau, đưa từ khóa vào tiêu đề — xem gợi ý ở bước Từ khóa', 'build');
    const has = (f) => (c.assets[f] || 0) + (c.accountAssets[f] || 0);
    const miss = [['SITELINK', 4, 'đường liên kết'], ['CALLOUT', 4, 'chú thích'], ['STRUCTURED_SNIPPET', 1, 'đoạn nội dung'], ['CALL', 1, 'số điện thoại']].filter(([f, n]) => has(f) < n);
    add('assets', miss.length ? 'warn' : 'ok', 'Tiện ích quảng cáo', miss.length ? `Thiếu: ${miss.map(([f, n, l]) => `${l} (${has(f)}/${n})`).join(', ')}` : 'Đủ', miss.length ? 'assets' : null);
    add('billing', 'manual', 'Thanh toán', 'Tự kiểm tra: Google Ads → Thanh toán → đã có thẻ / chuyển khoản còn hiệu lực (Google không cho đọc qua API)');
    const order = { bad: 0, warn: 1, wait: 2, manual: 3, info: 4, ok: 5 }; items.sort((a, b) => order[a.level] - order[b.level]);
    const bad = items.filter((x) => x.level === 'bad').length;
    return { campaign: { id: c.id, name: c.name, status: c.status, budget: c.budget, groups: groups.length, keywords: groups.reduce((a, x) => a + x.keywords, 0), ads: ads.length },
      items, bad, warn: items.filter((x) => x.level === 'warn').length, ready: !bad, warnings: c.warnings || [] };
  }
  async function launch(campaignId, { force = false, by = '' } = {}) {
    const R = await launchCheck(campaignId);
    if (R.campaign.status === 'ENABLED') return { ok: true, message: 'Chiến dịch đã đang chạy', check: R };
    if (R.bad && !force) throw new Error(`Còn ${R.bad} lỗi đỏ — sửa trước khi bật: ${R.items.filter((x) => x.level === 'bad').map((x) => x.title).join('; ')}`);
    await withActor({ by: by || 'Thiết lập chiến dịch', reason: 'Bật chiến dịch mới sau khi kiểm tra trước khi chạy', ref: 'setup:launch' }, () => api.setCampaignStatus(R.campaign.id, 'ENABLED'));
    const first = !getJ('setup.done', {}).launch;
    markDone('launch', true);
    if (first) saveProfile({ start: vnDate(now()) });
    return { ok: true, message: `Đã bật chiến dịch "${R.campaign.name}". Hôm nay là ngày 1 — lịch 30 ngày bắt đầu từ hôm nay. Trong 1–2 tuần đầu hạn chế sửa để Google học.`, check: { ...R, campaign: { ...R.campaign, status: 'ENABLED' } } };
  }

  // ---------- 7. Giai đoạn học + 8. Lộ trình giá thầu ----------
  function campaignStats() {
    const rows = db.prepare(`SELECT campaign_id id, MAX(campaign_name) name, MAX(channel) channel, MIN(date) first, SUM(CASE WHEN date >= ? THEN conversions END) conv30, SUM(CASE WHEN date >= ? THEN cost END) cost30,
      SUM(CASE WHEN date >= ? THEN conversions END) conv7, SUM(CASE WHEN date >= ? THEN cost END) cost7, SUM(CASE WHEN date >= ? AND date < ? THEN conversions END) convP, SUM(CASE WHEN date >= ? AND date < ? THEN cost END) costP
      FROM ads_daily WHERE date >= ? GROUP BY campaign_id HAVING SUM(cost) > 0`).all(vnDate(now() - 29 * DAY), vnDate(now() - 29 * DAY), vnDate(now() - 6 * DAY), vnDate(now() - 6 * DAY),
      vnDate(now() - 13 * DAY), vnDate(now() - 6 * DAY), vnDate(now() - 13 * DAY), vnDate(now() - 6 * DAY), vnDate(now() - 120 * DAY)); // "30 ngày" = hôm nay + 29 ngày trước (khớp mọi trang)
    const au = getJ('setup.audit', null), meta = new Map((au?.campaigns || []).map((c) => [c.id, c]));
    return rows.map((r) => ({ ...r, conv30: r.conv30 || 0, cost30: r.cost30 || 0, conv7: r.conv7 || 0, cost7: r.cost7 || 0, convP: r.convP || 0, costP: r.costP || 0, meta: meta.get(r.id) || null }));
  }
  function learning() {
    const t = now(), out = [];
    const chg = db.prepare("SELECT campaign_id, COUNT(*) n, SUM(type = 'CAMPAIGN_BUDGET') budget, MAX(at) last FROM ads_changes WHERE at >= ? AND campaign_id != '' "
      + "AND type IN ('CAMPAIGN', 'CAMPAIGN_BUDGET', 'AD_GROUP', 'AD_GROUP_AD', 'CAMPAIGN_BID_MODIFIER', 'AD_GROUP_BID_MODIFIER', 'BIDDING_STRATEGY') GROUP BY campaign_id");
    // Chỉ đếm thay đổi lớn (cài đặt / ngân sách / giá thầu / nhóm / quảng cáo) — bỏ qua chặn IP, phủ định, vùng (Ads Guard tự làm hằng ngày, không làm Google học lại)
    let changes = new Map(); try { changes = new Map(chg.all(t - 7 * DAY).map((x) => [x.campaign_id, x])); } catch { /* chưa có bảng thay đổi */ }
    const bud = new Map(db.prepare('SELECT campaign_id, MIN(budget) lo, MAX(budget) hi FROM ads_daily WHERE date >= ? AND budget > 0 GROUP BY campaign_id').all(vnDate(t - 7 * DAY)).map((x) => [x.campaign_id, x]));
    for (const c of campaignStats()) {
      const start = c.meta?.start || c.first, age = Math.floor((t - Date.parse(start + 'T00:00:00+07:00')) / DAY), st = c.meta?.learning || '';
      const ch = changes.get(c.id), b = bud.get(c.id), bj = b && b.lo ? (b.hi - b.lo) / b.lo : 0;
      const learningNow = /^LEARNING/.test(st) || (!st && age < 14);
      const warn = [];
      if (ch && ch.n >= 5) warn.push(`${ch.n} lần sửa lớn (cài đặt, ngân sách, giá thầu, quảng cáo) trong 7 ngày — Google có thể phải học lại`);
      if (bj > 0.2) warn.push(`Ngân sách thay đổi ${Math.round(bj * 100)}% trong 7 ngày — nên thay đổi mỗi lần ≤ 20%, cách nhau vài ngày`);
      const until = learningNow ? vnDate(Date.parse(start + 'T00:00:00+07:00') + 14 * DAY) : null;
      out.push({ id: c.id, name: c.name, age, start, status: st, statusLabel: LEARNING[st] || (learningNow ? 'Mới chạy (< 14 ngày) — coi như đang học' : st ? st : 'Đã chạy ổn định'),
        learning: learningNow, until: until && until > vnDate(t) ? until : null, changes7: ch?.n || 0, warn,
        advice: learningNow ? `Chưa nên đổi giá thầu, ngân sách lớn, hay thêm / xoá nhiều từ khóa${until && until > vnDate(t) ? ` tới ${until.split('-').reverse().join('/')}` : ''}. Chỉ nên: thêm từ phủ định, sửa lỗi link / quảng cáo bị từ chối.`
          : /^LIMITED_BY_BUDGET/.test(st) ? 'Bị giới hạn ngân sách: nếu CPA đang tốt thì tăng ≤ 20% mỗi lần.'
          : st === 'LIMITED_BY_CPC_BID_CEILING' ? 'Giới hạn giá thầu CPC tối đa (trong chiến lược giá thầu) đang chặn Google đấu giá → mất lượt hiển thị. Nếu CPA đang tốt: nâng giới hạn 20–30% hoặc bỏ giới hạn.' : warn.length ? 'Giảm tần suất sửa để chiến dịch ổn định.' : 'Có thể tối ưu bình thường.' });
    }
    if (out.length && out.every((x) => !x.learning)) markDone('learn14', true);
    return { items: out.sort((a, b) => (b.learning - a.learning) || b.warn.length - a.warn.length) };
  }
  function bidding() {
    const C = calc(), items = [];
    for (const c of campaignStats()) {
      const type = c.meta?.type || c.channel; // chiến dịch không có trong lần soát cài đặt (vd mới tạo) → lấy loại từ số liệu ngày
      if (type && !['SEARCH', 'DISPLAY'].includes(type)) continue; // PMax / Video… không có bước "lượt click"
      const bs = c.meta ? (Object.keys(BID_LABEL).find((k) => BID_LABEL[k] === c.meta.bidding) || c.meta.bidding) : '';
      const cpa30 = c.conv30 ? c.cost30 / c.conv30 : null, cpa7 = c.conv7 ? c.cost7 / c.conv7 : null, cpaP = c.convP ? c.costP / c.convP : null;
      const stable = cpa7 && cpaP ? Math.abs(cpa7 - cpaP) / cpaP <= 0.3 : false;
      let step, next, cond, ready = false, level = 'info';
      if (!bs || ['MANUAL_CPC', 'TARGET_SPEND', 'ENHANCED_CPC'].includes(bs)) {
        step = 1; next = 'Tối đa hoá chuyển đổi'; cond = `${bs ? '' : 'Nếu đang dùng Tối đa hoá lượt click / CPC thủ công: '}cần ≥ 15 chuyển đổi thật / 30 ngày và đo lường đúng (đang có ${Math.round(c.conv30)})`; ready = c.conv30 >= 15;
      } else if (bs === 'MAXIMIZE_CONVERSIONS') {
        step = 2; next = `CPA mục tiêu ≈ ${cpa30 ? round1k(cpa30 * 1.1).toLocaleString('vi') : '…'} ₫`; cond = `Cần ≥ 30 chuyển đổi / 30 ngày (đang có ${Math.round(c.conv30)}) và CPA 2 tuần gần nhất chênh nhau ≤ 30% (${stable ? 'đạt' : 'chưa'})`;
        ready = c.conv30 >= 30 && stable;
        if (c.conv30 < 10) { level = 'warn'; cond += '. ⚠ Quá ít chuyển đổi cho giá thầu thông minh — cân nhắc quay về Tối đa hoá lượt click.'; }
      } else if (bs === 'TARGET_CPA') {
        step = 3; next = 'Giữ CPA mục tiêu, chỉnh ≤ 15% mỗi lần'; cond = C.maxCpa && cpa30 ? `CPA 30 ngày ${r0(cpa30).toLocaleString('vi')} ₫ so với CPA tối đa chịu được ${C.maxCpa.toLocaleString('vi')} ₫` : 'Theo dõi CPA thật';
        ready = !!(C.maxCpa && cpa30 && cpa30 < C.targetCpa); if (C.maxCpa && cpa30 > C.maxCpa) { level = 'warn'; next = 'Hạ CPA mục tiêu 10–15% hoặc sửa trang đích'; }
        else if (ready) next = 'CPA tốt — có thể tăng ngân sách 15–20%';
      } else { step = 3; next = 'Theo dõi'; cond = BID_LABEL[bs] || bs; }
      items.push({ id: c.id, name: c.name, current: BID_LABEL[bs] || (bs || 'Chưa rõ (cần Google Ads API)'), step, next, cond, ready, level, conv30: Math.round(c.conv30 * 10) / 10, cpa30: cpa30 && r0(cpa30),
        how: step === 1 ? 'Cài đặt chiến dịch → Giá thầu → Tối đa hoá lượt chuyển đổi (không đặt CPA mục tiêu ở bước này)' : step === 2 ? 'Cài đặt chiến dịch → Giá thầu → tích "Đặt CPA mục tiêu" → nhập con số trên' : '' });
    }
    if (items.length && items.every((x) => x.step >= 2)) markDone('bid21', true);
    return { steps: ['Tối đa hoá lượt click (có giới hạn CPC) — thu thập dữ liệu', 'Tối đa hoá chuyển đổi — khi ≥ 15 chuyển đổi/tháng', 'CPA mục tiêu — khi ≥ 30 chuyển đổi/tháng và CPA ổn định'], items };
  }

  // ---------- G3.4 Sẵn sàng tối ưu theo khách thật / giá trị ----------
  // Google (Help PMax cho lead): chọn mục tiêu gần chốt sale nhất, có ≥ 15 chuyển đổi trong 30 ngày; tối ưu theo giai đoạn sâu hơn khi có thể.
  // 1) Chiến dịch giá thầu thông minh (kể cả PMax) mà < 15 chuyển đổi/30 ngày → máy học thiếu dữ liệu.
  // 2) Mục tiêu chính chỉ là form / gọi / liên hệ trong khi tài khoản đã có chuyển đổi "khách đạt chuẩn / chốt đơn" đủ dày → nên chuyển.
  const DEEP_CAT = new Set(['QUALIFIED_LEAD', 'CONVERTED_LEAD', 'PURCHASE', 'STORE_SALE']);
  const CAT_VI = { QUALIFIED_LEAD: 'Khách đạt chuẩn', CONVERTED_LEAD: 'Khách đã chốt', PURCHASE: 'Mua hàng', STORE_SALE: 'Bán tại cửa hàng' };
  function goalReadiness() {
    const smartIds = (c) => { const bs = c.meta ? (Object.keys(BID_LABEL).find((k) => BID_LABEL[k] === c.meta.bidding) || c.meta.bidding) : ''; return SMART.has(bs) ? bs : ''; };
    const thin = campaignStats().filter((c) => smartIds(c) && c.conv30 < 15 && c.cost30 > 0)
      .map((c) => ({ id: c.id, name: c.name, type: c.meta?.type || c.channel || '', bidding: BID_LABEL[smartIds(c)], conv30: Math.round(c.conv30 * 10) / 10 }));
    let acts = [];
    try { acts = db.prepare("SELECT id, name, category, primary_goal, conv FROM ads_conv_actions WHERE status = 'ENABLED'").all(); } catch { /* chưa đồng bộ */ }
    const primary = acts.filter((a) => a.primary_goal), deep = acts.filter((a) => DEEP_CAT.has(a.category));
    const deepConv = deep.reduce((t, a) => t + (a.conv || 0), 0);
    const shallowOnly = primary.length > 0 && !primary.some((a) => DEEP_CAT.has(a.category));
    const switchGoal = shallowOnly && deep.length > 0 && deepConv >= 15
      ? { actions: deep.filter((a) => a.conv > 0).map((a) => ({ id: a.id, name: a.name, category: CAT_VI[a.category] || a.category, conv30: Math.round(a.conv * 10) / 10 })), conv30: Math.round(deepConv) }
      : null;
    return { thin, switchGoal, deepConv: Math.round(deepConv), hasDeep: deep.length > 0 };
  }
  function goalTodo() {
    let r; try { r = goalReadiness(); } catch { return []; }
    const out = [];
    if (r.thin.length) out.push({ key: 'goal_thin', level: 'warning', perm: 'optimize.view', n: r.thin.length,
      title: `${r.thin.length} chiến dịch giá thầu thông minh có dưới 15 chuyển đổi / 30 ngày`,
      detail: `${r.thin.slice(0, 3).map((c) => `${c.name} (${c.bidding}, ${c.conv30} chuyển đổi)`).join('; ')}${r.thin.length > 3 ? '…' : ''}. Google khuyên mục tiêu có ít nhất 15 chuyển đổi trong 30 ngày; ít hơn thì máy học thiếu dữ liệu, CPA dao động. Cách sửa: gộp chiến dịch nhỏ, dùng mục tiêu gần hơn (gửi form + gọi) cho tới khi đủ, hoặc tạm quay về Tối đa hoá lượt click có giới hạn CPC.`,
      href: '/setup#bidding', cta: 'Xem lộ trình giá thầu' });
    if (r.switchGoal) out.push({ key: 'goal_deep', level: 'info', perm: 'optimize.view',
      title: `Đã có ${r.switchGoal.conv30} chuyển đổi "khách thật / chốt đơn" trong 30 ngày — nên tối ưu theo mục tiêu này thay vì gửi form`,
      detail: `Mục tiêu chính đang chỉ là gửi form / gọi / liên hệ, trong khi ${r.switchGoal.actions.map((a) => `${a.name} (${a.category}, ${a.conv30})`).join('; ')} đã đủ dày. Google khuyên chọn mục tiêu gần chốt sale nhất để Performance Max / Smart Bidding tìm đúng khách ra tiền. Cách sửa: Google Ads → Mục tiêu → đặt hành động "chốt đơn" làm Chính, form / gọi làm Phụ; đổi từng chiến dịch, theo dõi 2 tuần.`,
      href: '/measure#cai-dat', cta: 'Xem hành động chuyển đổi' });
    return out;
  }

  // ---------- 9. Lịch 30 ngày ----------
  function markDone(key, ok) { if (!ok) return; const d = getJ('setup.done', {}); if (!d[key]) { d[key] = now(); setJ('setup.done', d); } }
  function startDate() {
    const p = profile(); if (p.start) return p.start;
    return db.prepare('SELECT MIN(date) d FROM ads_daily WHERE cost > 0').get().d || '';
  }
  function plan() {
    const st = startDate(), done = getJ('setup.done', {}), today = vnDate(now());
    const day = st ? Math.floor((Date.parse(today + 'T00:00:00Z') - Date.parse(st + 'T00:00:00Z')) / DAY) : 0;
    const items = PLAN.map((x) => {
      const due = st ? vnDate(Date.parse(st + 'T00:00:00+07:00') + x.day * DAY + 3600_000) : '';
      return { ...x, due, done: !!done[x.key], doneAt: done[x.key] || null, state: done[x.key] ? 'done' : !st ? 'todo' : day > 35 ? 'skipped' : x.day < day ? 'late' : x.day === day ? 'today' : 'later' };
    });
    return { start: st, day, ended: day > 35, items, doneCount: items.filter((x) => x.done).length, total: items.length, remind: settings.get('setup.remind') !== '0' };
  }
  function setDone(key, d) { if (!PLAN.some((x) => x.key === key)) throw new Error('Việc không hợp lệ'); const m = getJ('setup.done', {}); if (d) m[key] = now(); else delete m[key]; setJ('setup.done', m); return plan(); }
  // Nhắc việc mỗi sáng 9 giờ qua Telegram (1 lần/ngày), chỉ trong 35 ngày đầu
  async function remind({ force = false } = {}) {
    if (!telegram?.enabled?.()) return { ok: false, message: 'Chưa kết nối Telegram' };
    const P = plan(), vn = new Date(now() + 7 * 3600_000);
    if (!force && (!P.remind || !P.start || P.day > 35 || vn.getUTCHours() < 9)) return { ok: false };
    const key = `setup|${vnDate(now())}`;
    if (!force && db.prepare('SELECT 1 FROM alerts_sent WHERE key = ?').get(key)) return { ok: false };
    const due = P.items.filter((x) => x.state === 'today' || x.state === 'late');
    if (!due.length) return { ok: false, message: 'Hôm nay không có việc' };
    const url = dashUrl() ? dashUrl() + '/setup#plan' : '';
    await telegram.send(`🧭 <b>Ngày ${P.day + 1} chạy quảng cáo — việc cần làm</b>\n${due.map((x) => `${x.state === 'late' ? '⏰' : '•'} ${x.title}\n   <i>${x.why}</i>`).join('\n')}${url ? `\n\n👉 ${url}` : ''}`);
    db.prepare('INSERT OR REPLACE INTO alerts_sent (key, at) VALUES (?, ?)').run(key, now());
    return { ok: true, message: 'Đã gửi nhắc việc qua Telegram' };
  }

  function overview() {
    const P = plan(), T = tracking(), C = calc();
    return { profile: profile(), calc: C, tracking: { bad: T.bad, warn: T.warn, ok: T.ok }, plan: { day: P.day, start: P.start, done: P.doneCount, total: P.total, today: P.items.filter((x) => x.state === 'today' || x.state === 'late').map((x) => x.title) },
      api: isApi(), industries: INDUSTRIES, defaults: IND_DEF, schedule: scheduleText(profile().hours), leadHours: leadHours(), landing: lastLanding() && { at: lastLanding().at, bad: lastLanding().pages.filter((x) => !x.ok).length, total: lastLanding().pages.length } };
  }
  function restart() { saveProfile({ start: vnDate(now()) }); const d = getJ('setup.done', {}); const keep = {}; for (const k of ['profile', 'tracking', 'settings', 'landing']) if (d[k]) keep[k] = d[k]; setJ('setup.done', keep); return plan(); }
  function setRemind(on) { settings.set({ 'setup.remind': on ? '1' : '0' }); return plan(); }

  return { goalReadiness, goalTodo, aiAd, profile, saveProfile, calc, tracking, enable, startTest, cleanTest, uploadOn, refreshAudit, audit, tick, fix, assetDraft, pushAssets, structure, createCampaign, csv, learning, bidding, plan, setDone, remind, setRemind, restart, overview, policyCheck,
    leadHours, strength, landing, lastLanding, launchList, launchCheck, launch, sanitizePlan, planErrors, resolveGeo, attachCreated, account };
}
