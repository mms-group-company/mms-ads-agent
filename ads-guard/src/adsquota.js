// Bộ điều phối hạn mức Google Ads API (quota governor) — sổ cái dùng chung, bền qua khởi động lại, công bằng, quan sát được.
//
// - Sổ cái SQLite riêng (ads-quota.db) cạnh DB gốc: MỌI tiến trình (máy chủ, `npm run sync -- --once`, các vòng nền) trên CÙNG 1 máy
//   dùng chung 1 file. Không hỗ trợ nhiều máy / nhiều bản sao: muốn chạy ngang cần kho dùng chung có giao dịch (Postgres) — xem
//   docs/ads-quota-governor.md.
// - Mỗi lệnh HTTP tới Google Ads API (kể cả thử lại, dò phiên bản) phải được "cấp vé" trong 1 giao dịch BEGIN IMMEDIATE:
//   kiểm tra cầu dao (Google đã ngắt / chờ thăm dò), giới hạn tốc độ & số lệnh đang chạy, hạn mức cửa sổ trượt 24 giờ theo dự án GCP
//   (tổng / nhóm ưu tiên / tài khoản),
//   rồi GHI NỢ số operation ước tính và COMMIT trước khi gửi. Không giữ giao dịch qua await / mạng.
// - Không có dự phòng bằng RAM: sổ cái hỏng / không ghi được → mọi lệnh Google Ads bị từ chối (ADS_QUOTA_STORE_UNAVAILABLE),
//   GA4 / Search Console / Data Manager không bị ảnh hưởng (không đi qua cổng này).
import { DatabaseSync } from 'node:sqlite';
import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const SCHEMA_VERSION = 2;
// Google tính hạn mức "operation / ngày" theo GOOGLE CLOUD PROJECT (dự án chứa OAuth client), trên CỬA SỔ TRƯỢT 24 GIỜ
// (không reset lúc 0h PT). Nguồn: developers.google.com/google-ads/api/docs/best-practices/quotas + access-levels.
// → Khoá sổ cái = dự án GCP (lấy từ số đầu của OAuth client ID "<số dự án>-xxx.apps.googleusercontent.com"); ngân sách = tổng
//   operation đã cấp vé trong 24 giờ gần nhất (ô 1 phút, tính bảo thủ: ô chỉ hết hạn khi CẢ phút đã quá 24 giờ).
export const SLOT_MS = 60_000;
export const DEFAULT_WINDOW_MS = 24 * 3600_000;
export const BUCKETS = ['P0', 'P1', 'P2', 'P3'];
const RANK = { P0: 0, P1: 1, P2: 2, P3: 3 };
export const BUCKET_LABEL = {
  P0: 'Quan trọng (đẩy chuyển đổi, điều chỉnh giá trị, chặn IP)',
  P1: 'Thao tác người dùng đã duyệt / xem trực tiếp',
  P2: 'Báo cáo cốt lõi, click → từ khóa',
  P3: 'Báo cáo nặng, MCC, dò phiên bản, chạy nền phụ',
};
// Mã lỗi của cổng (không gọi Google). ADS_QUOTA = Google đã ngắt; ADS_RATE_LIMIT = giới hạn tần suất ngắn / chờ thăm dò;
// ADS_QUOTA_BUDGET = hết ngân sách nội bộ MMS (≠ hạn mức Google); ADS_QUOTA_DEFERRED = hoãn (chưa có số liệu nền / mất sổ cái);
// ADS_QUOTA_STORE_UNAVAILABLE = sổ cái không dùng được.
export const GATE_CODES = new Set(['ADS_QUOTA', 'ADS_RATE_LIMIT', 'ADS_QUOTA_BUDGET', 'ADS_QUOTA_DEFERRED', 'ADS_QUOTA_STORE_UNAVAILABLE']);
export const isGateError = (e) => !!e && GATE_CODES.has(e.code);
export const gateHttpStatus = (code) => (code === 'ADS_QUOTA_STORE_UNAVAILABLE' || code === 'ADS_QUOTA_DEFERRED' ? 503 : 429);

// ---------------- Thời gian: ngày hạn mức của Google = ngày theo giờ Thái Bình Dương ----------------
const PT_FMT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
export function ptOffsetMs(ms) {
  const p = Object.fromEntries(PT_FMT.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000;
}
export const ptDay = (ms) => new Date(ms + ptOffsetMs(ms)).toISOString().slice(0, 10);
export function nextPtMidnight(ms) {
  const d = new Date(ms + ptOffsetMs(ms)); d.setUTCHours(24, 0, 0, 0);
  const guess = d.getTime() - ptOffsetMs(ms);
  return d.getTime() - ptOffsetMs(guess); // ngày đổi giờ: lấy độ lệch tại đúng nửa đêm
}
export const vnClock = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(11, 16);
export function vnFull(ms) {
  const s = new Date(ms + 7 * 3600_000).toISOString();
  return `${s.slice(11, 16)} ngày ${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)} (giờ VN, UTC+7)`;
}
const iso = (ms) => (ms ? new Date(ms).toISOString() : null);

// ---------------- Nhận diện (không lưu token thô) ----------------
const ID_SALT = 'mms-ads-quota/v1';
const hmac = (v) => crypto.createHmac('sha256', ID_SALT).update(String(v)).digest('hex');
export const tokenKeyOf = (devToken) => (devToken ? 'tk_' + hmac(devToken).slice(0, 24) : 'tk_none');
export const credKeyOf = (clientId, refreshToken) => 'cr_' + hmac(`${clientId || ''}\n${refreshToken || ''}`).slice(0, 16);
// Số dự án Google Cloud trong OAuth client ID (dạng "123456789012-abc.apps.googleusercontent.com"); không đọc được → null
export function gcpProjectOf(clientId) {
  const m = /^(\d{5,20})-[a-z0-9]+\.apps\.googleusercontent\.com$/i.exec(String(clientId || '').trim());
  return m ? m[1] : null;
}
// Khoá hạn mức: theo dự án GCP (đúng cách Google tính). Không đọc được số dự án → theo OAuth client; không có client → theo developer token (cũ).
// Nhiều developer token / nhiều khách dùng CHUNG 1 OAuth client (cùng dự án GCP) → dùng chung 1 sổ, không cộng dồn hạn mức.
export function quotaKeyOf({ clientId = '', devToken = '' } = {}) {
  const p = gcpProjectOf(clientId);
  if (p) return 'gp_' + hmac(`gcp:${p}`).slice(0, 24);
  if (clientId) return 'gc_' + hmac(`client:${String(clientId).trim()}`).slice(0, 24);
  return tokenKeyOf(devToken);
}
export const quotaScopeOf = (key) => (String(key).startsWith('gp_') ? 'gcp_project' : String(key).startsWith('gc_') ? 'oauth_client' : 'developer_token');
export const shortKey = (k) => (k ? String(k).slice(0, 7) + '…' : '');

// ---------------- Chính sách (chỉ quản trị đặt qua biến môi trường) ----------------
const DEFAULT_PCT = { P0: 25, P1: 20, P2: 40, P3: 15 };
// Chia hạn mức theo %: làm tròn xuống từng nhóm, phần dư (tối đa 3 đơn vị) cộng lần lượt cho P2, P3, P0, P1.
// VD 2.304 → 576 / 460 / 922 / 346 (tổng đúng bằng hạn mức).
export function partition(cap, pct = DEFAULT_PCT) {
  if (!Number.isFinite(cap)) return { P0: Infinity, P1: Infinity, P2: Infinity, P3: Infinity };
  const out = {}; let used = 0;
  for (const b of BUCKETS) { out[b] = Math.floor((cap * (pct[b] || 0)) / 100); used += out[b]; }
  let left = cap - used;
  for (const b of ['P2', 'P3', 'P0', 'P1']) { if (left <= 0) break; if (pct[b] > 0) { out[b]++; left--; } }
  return out;
}
function parsePct(s) {
  if (!s) return { ...DEFAULT_PCT };
  const o = {};
  for (const part of String(s).split(',')) { const [k, v] = part.split(':').map((x) => x.trim()); if (RANK[k] !== undefined && Number(v) >= 0) o[k] = Number(v); }
  const sum = BUCKETS.reduce((a, b) => a + (o[b] || 0), 0);
  if (sum !== 100) { console.error('[ads-quota] ADS_QUOTA_BUCKETS phải cộng đủ 100% — dùng mặc định 25/20/40/15'); return { ...DEFAULT_PCT }; }
  return o;
}
function parseWeights(s) {
  const m = {};
  for (const part of String(s || '').split(',')) { const [k, v] = part.split(':').map((x) => x.trim()); if (/^\d+$/.test(k || '') && Number(v) > 0) m[k] = Number(v); }
  return m;
}
const num = (v, d) => (v === undefined || v === '' || !Number.isFinite(Number(v)) ? d : Number(v));
// Chế độ "google" (mặc định): mọi nhóm dùng CHUNG hạn mức của Google (không chia cứng). Mỗi nhóm có TRẦN theo tổng đã dùng:
// việc ít quan trọng dừng sớm hơn để luôn chừa chỗ cho việc quan trọng (P0 đẩy chuyển đổi / chặn IP dùng được tới 100%).
const DEFAULT_CEIL = { P0: 100, P1: 97, P2: 92, P3: 85 };
function parseCeil(s) {
  const o = { ...DEFAULT_CEIL };
  if (!s) return o;
  for (const part of String(s).split(',')) { const [k, v] = part.split(':').map((x) => x.trim()); if (RANK[k] !== undefined && Number(v) >= 0 && Number(v) <= 100) o[k] = Number(v); }
  return o;
}
export const ceilingCaps = (cap, ceil = DEFAULT_CEIL) => Object.fromEntries(BUCKETS.map((b) => [b, Number.isFinite(cap) ? Math.floor((cap * ceil[b]) / 100) : Infinity]));

export function loadPolicy(env = process.env) {
  const dailyLimit = env.GOOGLE_ADS_DAILY_LIMIT ? Math.floor(Number(env.GOOGLE_ADS_DAILY_LIMIT)) : null;
  // google: theo hạn mức Google (dùng 95%, không chia cứng theo nhóm / tài khoản) · strict: chia cứng như bản trước (80%, % nhóm, chia đều tài khoản)
  const mode = String(env.ADS_QUOTA_MODE || '').trim().toLowerCase() === 'strict' ? 'strict' : 'google';
  const utilization = Math.min(1, Math.max(0.05, num(env.GOOGLE_ADS_QUOTA_UTILIZATION, mode === 'google' ? 0.95 : 0.8)));
  const tierVerified = Number.isFinite(dailyLimit) && dailyLimit > 0;
  const cap = tierVerified ? Math.floor(dailyLimit * utilization) : null;
  const pct = parsePct(env.ADS_QUOTA_BUCKETS);
  const ceilings = parseCeil(env.ADS_QUOTA_CEILINGS);
  const p = {
    unlimited: false, mode, tierVerified, dailyLimit: tierVerified ? dailyLimit : null, utilization, cap, pct, ceilings,
    buckets: mode === 'google' ? ceilingCaps(tierVerified ? cap : 0, ceilings) : tierVerified ? partition(cap, pct) : partition(0, pct),
    // google: 1 tài khoản (CID) dùng tối đa accountMaxPct% hạn mức trong 24 giờ — chặn 1 tài khoản chạy lỗi ăn hết hạn mức của mọi khách
    accountMaxPct: Math.min(100, Math.max(5, num(env.ADS_QUOTA_ACCOUNT_MAX_PCT, 50))),
    // google: bước báo cáo PHỤ dừng sớm hơn trần của nhóm softGapPct điểm % (giữ chỗ cho số liệu chiến dịch / click hôm nay)
    softGapPct: Math.min(50, Math.max(0, num(env.ADS_QUOTA_SOFT_GAP, 10))),
    agencyPct: Math.min(100, Math.max(0, num(env.ADS_QUOTA_AGENCY_PCT, 6))),
    // Bước báo cáo PHỤ (soft) chỉ được dùng tới softPct% phần nhóm / tài khoản; phần còn lại giữ cho bước lõi (số liệu chiến dịch,
    // click → từ khóa hôm nay, lịch sử thay đổi). Đo với hạn mức Explorer 2.880: không có dự trữ này, số liệu chiến dịch trễ tới ~6 giờ.
    softPct: Math.min(100, Math.max(10, num(env.ADS_QUOTA_SOFT_PCT, 60))), // MCC / không rõ tài khoản: nằm TRONG P3
    accountCaps: env.ADS_QUOTA_ACCOUNT_CAPS !== '0',
    accountWeights: parseWeights(env.ADS_QUOTA_ACCOUNT_WEIGHTS),
    maxInflightToken: Math.max(1, num(env.ADS_QUOTA_MAX_INFLIGHT_TOKEN, 2)),
    maxInflightCid: Math.max(1, num(env.ADS_QUOTA_MAX_INFLIGHT_CID, 1)),
    spacingTokenMs: Math.max(0, num(env.ADS_QUOTA_SPACING_TOKEN_MS, 1000)),
    spacingCidMs: Math.max(0, num(env.ADS_QUOTA_SPACING_CID_MS, 1000)),
    serviceSpacingMs: { kp: Math.max(0, num(env.ADS_QUOTA_KP_SPACING_MS, 1000)) },
    queueMax: Math.max(1, num(env.ADS_QUOTA_QUEUE_MAX, 100)),
    interactiveWaitMs: Math.max(0, num(env.ADS_QUOTA_INTERACTIVE_WAIT_MS, 10_000)),
    backgroundWaitMs: Math.max(0, num(env.ADS_QUOTA_BACKGROUND_WAIT_MS, 120_000)),
    windowMs: Math.max(3600_000, num(env.ADS_QUOTA_WINDOW_HOURS, 24) * 3600_000), // cửa sổ trượt của Google (mặc định 24 giờ)
    dailyNoHintMs: Math.max(60_000, num(env.ADS_QUOTA_DAILY_NO_HINT_MIN, 60) * 60_000), // Google báo hết hạn mức ngày mà không nói chờ bao lâu → chờ rồi thăm dò
    leaseMs: 135_000,              // > thời gian chờ tối đa của 1 lệnh (120 giây, gồm cả đọc thân trả lời)
    probeLeaseMs: 60_000,
    probeFailCooldownMs: 60_000,   // thăm dò lỗi mạng / đăng nhập → chờ an toàn rồi mới thăm dò lại
    agingMs: 30_000,
    retentionDays: Math.max(7, num(env.ADS_QUOTA_RETENTION_DAYS, 90)),
    reservationRetentionDays: Math.min(30, Math.max(14, num(env.ADS_QUOTA_RESERVATION_RETENTION_DAYS, 21))),
    alertThresholds: String(env.ADS_QUOTA_ALERT_THRESHOLDS || '70,85,95').split(',').map(Number).filter((x) => x > 0 && x < 100).sort((a, b) => a - b),
  };
  p.version = crypto.createHash('sha256').update(JSON.stringify([p.mode, p.dailyLimit, p.utilization, p.pct, p.ceilings, p.accountMaxPct, p.softGapPct, p.agencyPct, p.accountCaps, p.accountWeights, p.windowMs])).digest('hex').slice(0, 12);
  return p;
}
// Chính sách cho test: không giới hạn, không giãn cách (mỗi test tự đặt khi cần)
export function testPolicy(over = {}) {
  const p = loadPolicy({ ADS_QUOTA_MODE: 'strict' }); // test cũ: chia cứng theo nhóm (đặt mode: 'google' để thử chế độ mới)
  Object.assign(p, { unlimited: true, tierVerified: true, cap: Infinity, buckets: partition(Infinity), maxInflightToken: Infinity, maxInflightCid: Infinity,
    spacingTokenMs: 0, spacingCidMs: 0, serviceSpacingMs: { kp: 0 }, version: 'test' }, over);
  if (over.cap !== undefined && Number.isFinite(over.cap)) { p.unlimited = false; p.buckets = over.buckets || (p.mode === 'google' ? ceilingCaps(over.cap, p.ceilings) : partition(over.cap, p.pct)); }
  return p;
}

// ---------------- Ước tính operation (quy tắc tính của Google) ----------------
// Search / SearchStream = 1 (dù nhiều trang / nhiều khúc); mutate = số operation; lệnh không phải mutate (upload chuyển đổi, gợi ý từ khóa…) = 1.
// validate_only cũng tính như thật. Lỗi Google trả không làm giảm số đã ghi.
export function estimateOps(url, body) {
  const u = String(url).split('?')[0];
  const n = (a) => (Array.isArray(a) ? a.length : 0);
  if (/:mutate$/.test(u)) return Math.max(1, n(body?.mutateOperations) || n(body?.operations));
  if (/recommendations:(apply|dismiss)$/.test(u)) return Math.max(1, n(body?.operations));
  return 1;
}
export const isAdsRead = (url, method) => method === 'GET' || /:(search|searchStream|generateKeywordIdeas|generateKeywordHistoricalMetrics|suggest)(\?|$)/.test(String(url)) || /customers:listAccessibleCustomers/.test(String(url));
export function adsKind(url, body) {
  const q = typeof body?.query === 'string' ? /\bFROM\s+([a-z_]+)/i.exec(body.query)?.[1] : null;
  if (q) return q.toLowerCase();
  return (/\/customers\/\d+\/?([A-Za-z]+(?::[A-Za-z]+)?)|\/([A-Za-z]+:[A-Za-z]+)/.exec(String(url).split('?')[0]) || []).slice(1).find(Boolean) || 'khác';
}
export const serviceOf = (url) => (/:generateKeyword(Ideas|HistoricalMetrics)/.test(String(url)) ? 'kp' : null);
// Phân loại do MÁY CHỦ quyết (không tin mức ưu tiên do người gọi gửi lên). Lệnh ghi: chuyển đổi / điều chỉnh / chặn IP → P0, còn lại P1.
export function classifyWrite(url, body) {
  const u = String(url).split('?')[0];
  if (/:(uploadClickConversions|uploadConversionAdjustments|uploadCallConversions)$/.test(u)) return 'P0';
  // Cấp tài khoản: chặn / bỏ chặn IP → P0; tạo loại trừ khác (vị trí, ứng dụng, YouTube… — có thể vài trăm operation) → P1
  if (/\/customerNegativeCriteria:mutate$/.test(u)) return (body?.operations || []).some((o) => o?.create && !o.create.ipBlock) ? 'P1' : 'P0';
  if (/\/campaignCriteria:mutate$/.test(u) && /"ipBlock"/.test(JSON.stringify(body || {}))) return 'P0';
  return 'P1';
}
export function bucketFor({ op, url, body, ctx }) {
  if (op === 'write') return classifyWrite(url, body);
  if (ctx?.bucket && RANK[ctx.bucket] !== undefined) return ctx.bucket;
  return 'P3';
}

// ---------------- Ngữ cảnh mục đích (do mã máy chủ đặt) ----------------
export const adsCtx = new AsyncLocalStorage();
export function withAdsPurpose(p, fn) { return adsCtx.run({ ...(adsCtx.getStore() || {}), ...p }, fn); }
export const currentPurpose = () => adsCtx.getStore() || null;

// ---------------- Đọc lỗi hạn mức của Google ----------------
export function parseDuration(v) {
  if (v == null) return null;
  if (typeof v === 'object') { const s = Number(v.seconds || 0) + Number(v.nanos || 0) / 1e9; return Number.isFinite(s) && s >= 0 ? Math.ceil(s * 1000) : null; }
  const m = /^\s*(\d+(?:\.\d+)?)s\s*$/.exec(String(v));
  return m ? Math.ceil(Number(m[1]) * 1000) : null;
}
export function retryAfterMs(headers, now = Date.now()) {
  const h = headers?.get?.('retry-after');
  if (h == null || h === '') return null;
  if (/^\s*\d+(\.\d+)?\s*$/.test(h)) return Math.ceil(Number(h) * 1000);
  const t = Date.parse(h);
  return Number.isFinite(t) ? Math.max(0, t - now) : null;
}
const SAFE = (s) => String(s || '').replace(/[^\p{L}\p{N} _.:,()/%·-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 120);
// → null (không phải lỗi hạn mức) | { type: 'daily'|'quota'|'short'|'unknown'|'too_large', retryMs, scope: 'token'|'cid'|'service', service, reasonCode, reason }
export function parseQuotaFailure(status, text, headers, { url = '', now = Date.now() } = {}) {
  const t = String(text || '');
  let j = null; try { j = JSON.parse(t); } catch { /* không phải JSON */ }
  const err = Array.isArray(j) ? j[0]?.error : j?.error;
  const details = Array.isArray(err?.details) ? err.details : [];
  const failure = details.find((d) => /GoogleAdsFailure/.test(d?.['@type'] || ''));
  const errs = failure?.errors || [];
  const qe = errs.find((e) => e?.errorCode?.quotaError);
  const qcode = qe?.errorCode?.quotaError || '';
  const qd = qe?.details?.quotaErrorDetails || {};
  const retryInfo = details.find((d) => /RetryInfo/.test(d?.['@type'] || ''));
  const tooLarge = /RESPONSE_TOO_LARGE|response (is )?too large/i.test(t) && !qcode;
  const quotaish = status === 429 || /RESOURCE_EXHAUSTED/.test(t) || !!qcode;
  if (tooLarge) return { type: 'too_large', retryMs: null, scope: 'cid', service: null, reasonCode: 'RESPONSE_TOO_LARGE', reason: 'Kết quả quá lớn — cần thu hẹp truy vấn' };
  if (!quotaish) return null;
  const msg = err?.message || qe?.message || '';
  const inMsg = /Retry in (\d+(?:\.\d+)?) seconds?/i.exec(msg) || /Retry in (\d+(?:\.\d+)?) seconds?/i.exec(t);
  const hints = [parseDuration(qd.retryDelay), parseDuration(retryInfo?.retryDelay), inMsg ? Math.ceil(Number(inMsg[1]) * 1000) : null, retryAfterMs(headers, now)]
    .filter((x) => Number.isFinite(x) && x >= 0);
  const retryMs = hints.length ? Math.max(...hints) : null; // không rút ngắn thời gian Google yêu cầu
  const daily = /\b(daily|per day)\b|quota.*\bday\b/i.test(`${msg} ${qd.rateName || ''} ${qcode}`) || /\bdaily\b/i.test(t);
  const scope = qd.rateScope === 'ACCOUNT' ? 'cid' : 'token';
  const service = serviceOf(url);
  const reason = SAFE(`${qcode || err?.status || status}${qd.rateName ? ' · ' + qd.rateName : ''}`);
  if (daily) return { type: 'daily', retryMs, scope: 'token', service: null, reasonCode: 'DAILY_QUOTA', reason };
  if (/EXCESSIVE_(SHORT|LONG)_TERM_QUERY_RESOURCE_CONSUMPTION/.test(qcode)) return { type: retryMs > 30_000 ? 'quota' : 'short', retryMs, scope: 'cid', service, reasonCode: qcode, reason };
  if (retryMs == null) return { type: 'unknown', retryMs: null, scope, service, reasonCode: 'RATE_UNKNOWN', reason };
  return { type: retryMs > 30_000 ? 'quota' : 'short', retryMs, scope: service ? 'service' : scope, service, reasonCode: retryMs > 30_000 ? 'LONG_RETRY' : 'SHORT_RETRY', reason };
}

// ---------------- Sổ cái ----------------
const MIGRATIONS = [
  null,
  `CREATE TABLE IF NOT EXISTS quota_meta (key TEXT PRIMARY KEY, value TEXT);
   -- Cầu dao theo phạm vi: 'token' | 'cid:<cid>' | 'svc:<tên>'. stage CLOSED | OPEN (chờ thăm dò) | HALF_OPEN (đang thăm dò)
   CREATE TABLE IF NOT EXISTS quota_token_state (token_key TEXT NOT NULL, scope TEXT NOT NULL, block_until_ms INTEGER NOT NULL DEFAULT 0, since_ms INTEGER,
     reason_code TEXT, reason TEXT, daily INTEGER NOT NULL DEFAULT 0, generation INTEGER NOT NULL DEFAULT 0, stage TEXT NOT NULL DEFAULT 'CLOSED',
     probe_owner TEXT, probe_lease_until_ms INTEGER NOT NULL DEFAULT 0, alerted_gen INTEGER NOT NULL DEFAULT 0, updated_at_ms INTEGER, PRIMARY KEY (token_key, scope));
   -- Token đã biết: chưa có số liệu nền (onboarding) / mất sổ cái (loss) → hoãn tới kỳ reset kế tiếp hoặc quản trị nhập số đã dùng
   CREATE TABLE IF NOT EXISTS quota_token_known (token_key TEXT PRIMARY KEY, first_seen_ms INTEGER, mode TEXT NOT NULL, eligible_from_ms INTEGER NOT NULL DEFAULT 0, updated_at_ms INTEGER);
   CREATE TABLE IF NOT EXISTS quota_usage_daily (token_key TEXT NOT NULL, pt_day TEXT NOT NULL, bucket TEXT NOT NULL, customer_key TEXT NOT NULL, tenant_key TEXT NOT NULL, kind TEXT NOT NULL,
     requests_dispatched INTEGER NOT NULL DEFAULT 0, estimated_ops INTEGER NOT NULL DEFAULT 0, blocked_requests INTEGER NOT NULL DEFAULT 0, retries INTEGER NOT NULL DEFAULT 0,
     ok INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0, unknown INTEGER NOT NULL DEFAULT 0, cache_hits INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (token_key, pt_day, bucket, customer_key, tenant_key, kind));
   CREATE INDEX IF NOT EXISTS idx_qud_day ON quota_usage_daily(pt_day);
   -- Tổng hợp để cấp vé O(1): (bucket='*', acct='*') tổng; (bucket, '*'); (bucket, acct)
   CREATE TABLE IF NOT EXISTS quota_usage_agg (token_key TEXT NOT NULL, pt_day TEXT NOT NULL, bucket TEXT NOT NULL, acct TEXT NOT NULL, ops INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (token_key, pt_day, bucket, acct));
   CREATE TABLE IF NOT EXISTS quota_reservation (request_id TEXT PRIMARY KEY, token_key TEXT NOT NULL, pt_day TEXT NOT NULL, customer_key TEXT, tenant_key TEXT, bucket TEXT, acct TEXT,
     kind TEXT, op TEXT, estimated_ops INTEGER NOT NULL, attempt INTEGER NOT NULL DEFAULT 0, probe INTEGER NOT NULL DEFAULT 0, lease_until_ms INTEGER NOT NULL, state TEXT NOT NULL,
     owner TEXT, outcome TEXT, http_status INTEGER, created_at_ms INTEGER NOT NULL, finished_at_ms INTEGER);
   CREATE INDEX IF NOT EXISTS idx_qr_inflight ON quota_reservation(token_key, state, lease_until_ms);
   CREATE INDEX IF NOT EXISTS idx_qr_created ON quota_reservation(created_at_ms);
   CREATE TABLE IF NOT EXISTS quota_rate_state (scope_key TEXT PRIMARY KEY, next_allowed_ms INTEGER NOT NULL DEFAULT 0, updated_at_ms INTEGER);
   CREATE TABLE IF NOT EXISTS quota_cids (cid TEXT PRIMARY KEY, updated_at_ms INTEGER);
   -- Ảnh chụp tài khoản + phiên bản cấu hình theo NGÀY PT: thêm tài khoản giữa ngày không tạo thêm hạn mức
   CREATE TABLE IF NOT EXISTS quota_alloc_snapshot (token_key TEXT NOT NULL, pt_day TEXT NOT NULL, config_version TEXT, cids_json TEXT NOT NULL, created_at_ms INTEGER, PRIMARY KEY (token_key, pt_day));
   CREATE TABLE IF NOT EXISTS quota_job_state (job_key TEXT PRIMARY KEY, last_attempt_ms INTEGER, last_success_ms INTEGER, next_eligible_ms INTEGER, lease_until_ms INTEGER NOT NULL DEFAULT 0, lease_owner TEXT, note TEXT);
   CREATE TABLE IF NOT EXISTS quota_audit (id INTEGER PRIMARY KEY AUTOINCREMENT, at_ms INTEGER, actor TEXT, action TEXT, detail TEXT);`,
  // v2: cửa sổ trượt 24 giờ (ô 1 phút) thay cho tổng theo ngày PT. quota_usage_agg (v1) không còn dùng để quyết định.
  (db, t) => {
    db.exec(`CREATE TABLE IF NOT EXISTS quota_window (token_key TEXT NOT NULL, slot_ms INTEGER NOT NULL, bucket TEXT NOT NULL, acct TEXT NOT NULL, ops INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (token_key, slot_ms, bucket, acct));
      CREATE INDEX IF NOT EXISTS idx_qw_slot ON quota_window(token_key, slot_ms);
      CREATE INDEX IF NOT EXISTS idx_qw_bucket ON quota_window(token_key, bucket, acct, slot_ms);`);
    // Chuyển số đã dùng của sổ v1: mỗi vé cấp trong 24 giờ (+1 ô) gần nhất → đúng ô phút của nó; số quản trị đã nhập (seed_baseline) → ô lúc nhập
    // Chép 2 cửa sổ: marker v1 (tổng cả ngày PT tới lúc ghi) có thể cũ hơn lúc nâng cấp → chép thiếu sẽ báo nhầm "mất sổ".
    // Ô cũ hơn 24 giờ không tính vào số đang dùng (truy vấn chỉ lấy 24 giờ gần nhất), sweep tự dọn sau 2 cửa sổ.
    const from = t - 2 * DEFAULT_WINDOW_MS - SLOT_MS;
    const add = db.prepare(`INSERT INTO quota_window (token_key, slot_ms, bucket, acct, ops) VALUES (?,?,?,?,?)
      ON CONFLICT(token_key, slot_ms, bucket, acct) DO UPDATE SET ops = ops + excluded.ops`);
    for (const r of db.prepare('SELECT token_key, created_at_ms, bucket, acct, estimated_ops FROM quota_reservation WHERE created_at_ms > ?').all(from)) {
      add.run(r.token_key, Math.floor(r.created_at_ms / SLOT_MS) * SLOT_MS, r.bucket || 'P3', r.acct || 'agency', r.estimated_ops || 0);
    }
    for (const a of db.prepare("SELECT at_ms, detail FROM quota_audit WHERE action = 'seed_baseline' AND at_ms > ?").all(from)) {
      let d = null; try { d = JSON.parse(a.detail); } catch { /* */ }
      const tk = db.prepare("SELECT token_key FROM quota_token_known WHERE substr(token_key, 1, 7) = ? LIMIT 1").get(String(d?.token || '').replace('…', ''))?.token_key;
      if (tk && d?.added > 0) add.run(tk, Math.floor(a.at_ms / SLOT_MS) * SLOT_MS, 'EXT', 'EXT', d.added);
    }
  },
];

const isBusy = (e) => /SQLITE_BUSY|database is locked|SQLITE_LOCKED/i.test(String(e?.message || e?.errstr || e?.code || ''));

// Đường dẫn mặc định: cùng thư mục với DB gốc (KHÔNG lấy từ cấu hình khách hàng).
export function defaultQuotaPath(rootDbPath, env = process.env) {
  if (env.ADS_QUOTA_DB_PATH) return path.resolve(env.ADS_QUOTA_DB_PATH);
  if (!rootDbPath || rootDbPath === ':memory:') return null;
  return path.join(path.dirname(path.resolve(rootDbPath)), 'ads-quota.db');
}
const markerPath = (file) => `${file}.marker.json`;
function readMarker(file) { try { return JSON.parse(fs.readFileSync(markerPath(file), 'utf8')); } catch { return null; } }

// Mở + kiểm tra + nâng cấp sổ cái. Lỗi bất kỳ → ném lỗi (bên gọi chuyển sang chế độ "không dùng được", không dự phòng RAM).
export function openQuotaStore({ file = null, memory = false, now = () => Date.now() } = {}) {
  let existed = false, marker = null;
  if (!memory) {
    if (!file) throw new Error('Chưa xác định đường dẫn sổ cái hạn mức (ADS_QUOTA_DB_PATH / DB_PATH)');
    file = path.resolve(file);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    existed = fs.existsSync(file);
    marker = readMarker(file);
  }
  const db = new DatabaseSync(memory ? ':memory:' : file);
  try {
    if (!memory) {
      const jm = db.prepare('PRAGMA journal_mode = WAL').get();
      if (String(Object.values(jm || {})[0]).toLowerCase() !== 'wal') throw new Error('Không bật được WAL cho sổ cái hạn mức');
      try { fs.chmodSync(file, 0o600); } catch { /* hệ thống tệp không hỗ trợ */ }
    }
    db.exec('PRAGMA synchronous = FULL; PRAGMA busy_timeout = 200;');
    const qc = db.prepare('PRAGMA quick_check').get();
    if (String(Object.values(qc || {})[0]) !== 'ok') throw new Error('Sổ cái hạn mức bị hỏng (quick_check)');
    const hasMeta = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'quota_meta'").get();
    const cur = hasMeta ? Number(db.prepare("SELECT value FROM quota_meta WHERE key = 'schema_version'").get()?.value || 0) : 0;
    if (cur > SCHEMA_VERSION) throw new Error(`Sổ cái hạn mức có phiên bản ${cur} mới hơn mã (${SCHEMA_VERSION}) — không chạy bản cũ trên sổ cái mới`);
    if (existed && !hasMeta) {
      const other = db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type = 'table'").get().n;
      if (other > 0) throw new Error('File sổ cái hạn mức không đúng định dạng');
    }
    for (let v = cur + 1; v <= SCHEMA_VERSION; v++) {
      db.exec('BEGIN IMMEDIATE');
      try {
        if (typeof MIGRATIONS[v] === 'function') MIGRATIONS[v](db, now()); else db.exec(MIGRATIONS[v]);
        db.prepare("INSERT INTO quota_meta (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(v));
        db.exec('COMMIT');
      } catch (e) { try { db.exec('ROLLBACK'); } catch { /* */ } throw e; }
    }
    const t = now();
    db.exec('BEGIN IMMEDIATE');
    let install, loss = null;
    try {
      install = db.prepare("SELECT value FROM quota_meta WHERE key = 'install_id'").get()?.value;
      if (!install) {
        install = crypto.randomUUID();
        db.prepare("INSERT INTO quota_meta (key, value) VALUES ('install_id', ?), ('created_at_ms', ?)").run(install, String(t));
      }
      // Phân biệt cài mới (onboarding) với mất / khôi phục sổ cái cũ (loss)
      if (!memory && marker?.install) {
        if (!existed) loss = 'LEDGER_MISSING';
        else if (marker.install !== install) loss = 'LEDGER_REPLACED';
        else if (marker.at && t - marker.at < DEFAULT_WINDOW_MS + SLOT_MS) {
          // Khôi phục bản sao lưu cũ (dù khác ngày PT): số trong cửa sổ 24 giờ tính tới lúc ghi marker phải ≥ số marker đã ghi
          const win = db.prepare('SELECT COALESCE(SUM(ops), 0) n FROM quota_window WHERE token_key = ? AND slot_ms > ? AND slot_ms <= ?');
          for (const [tk, ops] of Object.entries(marker.win || marker.totals || {})) {
            if (win.get(tk, marker.at - DEFAULT_WINDOW_MS - SLOT_MS, marker.at).n < ops) { loss = 'LEDGER_REGRESSED'; break; }
          }
        }
      }
      if (loss) {
        const until = t + DEFAULT_WINDOW_MS; // không biết đã dùng bao nhiêu trong 24 giờ qua → chờ hết 1 cửa sổ
        db.prepare("INSERT INTO quota_meta (key, value) VALUES ('loss', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify({ reason: loss, until, at: t }));
        db.prepare("UPDATE quota_token_known SET mode = 'loss', eligible_from_ms = MAX(eligible_from_ms, ?), updated_at_ms = ?").run(until, t);
        db.prepare('INSERT INTO quota_audit (at_ms, actor, action, detail) VALUES (?,?,?,?)').run(t, 'system', 'ledger_loss', JSON.stringify({ reason: loss, until }));
      }
      db.prepare("INSERT INTO quota_meta (key, value) VALUES ('opened_at_ms', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(t)); // kiểm tra ghi được
      db.exec('COMMIT');
    } catch (e) { try { db.exec('ROLLBACK'); } catch { /* */ } throw e; }
    if (loss) console.error(`[ads-quota] Sổ cái hạn mức: ${loss} — tạm ngừng gọi Google Ads 24 giờ (cửa sổ trượt của Google), hoặc tới khi quản trị nhập số đã dùng đã xác minh`);
    let ino = null; try { ino = memory ? null : fs.statSync(file).ino; } catch { /* */ }
    return { db, file: memory ? null : file, memory, install, loss, ino };
  } catch (e) { try { db.close(); } catch { /* */ } throw e; }
}

function gate(code, { reason, reasonCode, scope, retryAt = null, wait = null, counted = false } = {}) {
  return { deny: true, code, reason, reasonCode, scope, retryAt, counted, wait };
}

// Bộ điều phối trên 1 sổ cái
export function createGovernor({ store, policy, now = () => Date.now(), random = Math.random, owner = null, trustNewTokens = false, log = console } = {}) {
  const db = store.db;
  const me = owner || `${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  const S = (sql) => db.prepare(sql);
  const st = {
    known: S('SELECT * FROM quota_token_known WHERE token_key = ?'),
    knownIns: S('INSERT INTO quota_token_known (token_key, first_seen_ms, mode, eligible_from_ms, updated_at_ms) VALUES (?,?,?,?,?)'),
    knownSet: S('UPDATE quota_token_known SET mode = ?, eligible_from_ms = ?, updated_at_ms = ? WHERE token_key = ?'),
    circ: S('SELECT * FROM quota_token_state WHERE token_key = ? AND scope = ?'),
    circAll: S('SELECT * FROM quota_token_state WHERE token_key = ?'),
    inflightTok: S("SELECT COUNT(*) n FROM quota_reservation WHERE token_key = ? AND state = 'inflight' AND lease_until_ms > ?"),
    inflightCid: S("SELECT COUNT(*) n FROM quota_reservation WHERE token_key = ? AND customer_key = ? AND state = 'inflight' AND lease_until_ms > ?"),
    rate: S('SELECT next_allowed_ms FROM quota_rate_state WHERE scope_key = ?'),
    rateSet: S('INSERT INTO quota_rate_state (scope_key, next_allowed_ms, updated_at_ms) VALUES (?,?,?) ON CONFLICT(scope_key) DO UPDATE SET next_allowed_ms = MAX(next_allowed_ms, excluded.next_allowed_ms), updated_at_ms = excluded.updated_at_ms'),
    usage: S(`INSERT INTO quota_usage_daily (token_key, pt_day, bucket, customer_key, tenant_key, kind, requests_dispatched, estimated_ops, blocked_requests, retries, ok, failed, unknown, cache_hits)
      VALUES (:tk,:day,:bucket,:cid,:tenant,:kind,:req,:ops,:blocked,:retries,:ok,:failed,:unknown,:hits)
      ON CONFLICT(token_key, pt_day, bucket, customer_key, tenant_key, kind) DO UPDATE SET requests_dispatched = requests_dispatched + excluded.requests_dispatched,
        estimated_ops = estimated_ops + excluded.estimated_ops, blocked_requests = blocked_requests + excluded.blocked_requests, retries = retries + excluded.retries,
        ok = ok + excluded.ok, failed = failed + excluded.failed, unknown = unknown + excluded.unknown, cache_hits = cache_hits + excluded.cache_hits`),
    resIns: S(`INSERT INTO quota_reservation (request_id, token_key, pt_day, customer_key, tenant_key, bucket, acct, kind, op, estimated_ops, attempt, probe, lease_until_ms, state, owner, created_at_ms)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'inflight',?,?)`),
    resGet: S('SELECT * FROM quota_reservation WHERE request_id = ?'),
    resDone: S("UPDATE quota_reservation SET state = 'done', outcome = ?, http_status = ?, finished_at_ms = ? WHERE request_id = ? AND owner = ? AND state IN ('inflight', 'expired')"),
    snap: S('SELECT * FROM quota_alloc_snapshot WHERE token_key = ? AND pt_day = ?'),
    snapIns: S('INSERT OR IGNORE INTO quota_alloc_snapshot (token_key, pt_day, config_version, cids_json, created_at_ms) VALUES (?,?,?,?,?)'),
    cids: S('SELECT cid FROM quota_cids ORDER BY cid'),
    audit: S('INSERT INTO quota_audit (at_ms, actor, action, detail) VALUES (?,?,?,?)'),
    winTot: S('SELECT COALESCE(SUM(ops), 0) n FROM quota_window WHERE token_key = ? AND slot_ms > ?'),
    winBkt: S('SELECT COALESCE(SUM(ops), 0) n FROM quota_window WHERE token_key = ? AND bucket = ? AND slot_ms > ?'),
    winAcct: S('SELECT COALESCE(SUM(ops), 0) n FROM quota_window WHERE token_key = ? AND bucket = ? AND acct = ? AND slot_ms > ?'),
    winAcctAll: S('SELECT COALESCE(SUM(ops), 0) n FROM quota_window WHERE token_key = ? AND acct = ? AND slot_ms > ?'),
    winAdd: S(`INSERT INTO quota_window (token_key, slot_ms, bucket, acct, ops) VALUES (?,?,?,?,?)
      ON CONFLICT(token_key, slot_ms, bucket, acct) DO UPDATE SET ops = ops + excluded.ops`),
  };
  // ---- Cửa sổ trượt 24 giờ ----
  const W = policy.windowMs || DEFAULT_WINDOW_MS;
  const slotOf = (t) => Math.floor(t / SLOT_MS) * SLOT_MS;
  const winFrom = (t) => t - W - SLOT_MS; // ô s còn tính khi s + 1 phút + 24 giờ > t (bảo thủ: hết hạn muộn nhất)
  function used(tk, t, bucket = null, acct = null) {
    if (acct && !bucket) return st.winAcctAll.get(tk, acct, winFrom(t)).n;
    if (acct) return st.winAcct.get(tk, bucket, acct, winFrom(t)).n;
    if (bucket) return st.winBkt.get(tk, bucket, winFrom(t)).n;
    return st.winTot.get(tk, winFrom(t)).n;
  }
  // Lúc sớm nhất đủ operation cũ ra khỏi cửa sổ để lệnh `need` op lọt vào hạn mức `cap`
  function releaseAt(tk, t, need, cap, bucket = null, acct = null) {
    if (!Number.isFinite(cap)) return t;
    if (need > cap) return t + W;
    const rows = S(`SELECT slot_ms, SUM(ops) ops FROM quota_window WHERE token_key = ? AND slot_ms > ?${bucket ? ' AND bucket = ?' : ''}${acct ? ' AND acct = ?' : ''}
      GROUP BY slot_ms ORDER BY slot_ms`).all(tk, winFrom(t), ...(bucket ? [bucket] : []), ...(acct ? [acct] : []));
    let u = rows.reduce((a, r) => a + r.ops, 0);
    if (u + need <= cap) return t;
    for (const r of rows) { u -= r.ops; if (u + need <= cap) return r.slot_ms + SLOT_MS + W; }
    return t + W;
  }
  // ---- Sổ cái bị xoá / thay file khi đang chạy → ngừng (không ghi tiếp vào inode đã mất) ----
  let broken = null;
  function verifyStore() {
    if (broken || store.memory || !store.file) return !broken;
    try {
      const ino = fs.statSync(store.file).ino;
      if (store.ino != null && ino !== store.ino) broken = 'File sổ cái hạn mức đã bị thay khi đang chạy';
      else if (S("SELECT value FROM quota_meta WHERE key = 'install_id'").get()?.value !== store.install) broken = 'Sổ cái hạn mức không còn đúng bản đã mở';
    } catch (e) { broken = `Sổ cái hạn mức không còn trên ổ đĩa (${e.code || e.message})`; }
    if (broken) log.error?.(`[ads-quota] ${broken} — ngừng mọi lệnh Google Ads tới khi khởi động lại`);
    return !broken;
  }
  const lossMeta = () => { try { return JSON.parse(S("SELECT value FROM quota_meta WHERE key = 'loss'").get()?.value || 'null'); } catch { return null; } };

  function tx(fn) {
    try { db.exec('BEGIN IMMEDIATE'); } catch (e) { if (isBusy(e)) return { busy: true, wait: 20 + Math.floor(random() * 60) }; throw e; }
    try { const r = fn(); db.exec('COMMIT'); return r; }
    catch (e) { try { db.exec('ROLLBACK'); } catch { /* */ } if (isBusy(e)) return { busy: true, wait: 20 + Math.floor(random() * 60) }; throw e; }
  }
  // Ghi không phải cấp vé: thử lại vài lần khi sổ cái bận (mỗi lần chờ tối đa busy_timeout 200ms)
  function txRetry(fn, n = 5) {
    for (let i = 0; ; i++) { const r = tx(fn); if (!(r && r.busy) || i >= n) { if (r && r.busy) throw new Error('Sổ cái hạn mức bận'); return r; } }
  }
  const acctOf = (snapCids, cid) => (cid && snapCids.includes(String(cid)) ? String(cid) : 'agency');
  function snapshot(tk, day, t) {
    let s = st.snap.get(tk, day);
    if (!s) { st.snapIns.run(tk, day, policy.version, JSON.stringify(st.cids.all().map((r) => r.cid)), t); s = st.snap.get(tk, day); }
    try { return JSON.parse(s.cids_json); } catch { return []; }
  }
  // Hạn mức của 1 tài khoản trong 1 nhóm: chia theo trọng số (mặc định bằng nhau) giữa các tài khoản trong ảnh chụp ngày;
  // 'agency' (MCC / không rõ / tài khoản mới giữa ngày) là 1 phần trong P0–P2 và phần riêng agencyPct% (nằm trong P3) ở P3.
  function acctCap(bucket, acct, snapCids) {
    const bcap = policy.buckets[bucket];
    if (!Number.isFinite(bcap)) return Infinity;
    const w = (c) => policy.accountWeights[c] || 1;
    if (bucket === 'P3') {
      const agency = Math.min(bcap, Math.floor((policy.cap * policy.agencyPct) / 100));
      if (acct === 'agency') return agency;
      const rest = bcap - agency, sum = snapCids.reduce((a, c) => a + w(c), 0);
      return sum ? Math.floor((rest * w(acct)) / sum) : 0;
    }
    const sum = snapCids.reduce((a, c) => a + w(c), 0) + 1;
    return Math.floor((bcap * (acct === 'agency' ? 1 : w(acct))) / sum);
  }

  function decide(req, t, day) {
    if (!policy.unlimited && !policy.tierVerified) return gate('ADS_QUOTA_BUDGET', { reasonCode: 'TIER_UNVERIFIED', scope: 'global', reason: 'Chưa xác minh mức truy cập của developer token (GOOGLE_ADS_DAILY_LIMIT) — chưa bật gọi Google Ads thật' });
    let k = st.known.get(req.tokenKey);
    if (!k) {
      const loss = lossMeta();
      let mode = trustNewTokens ? 'active' : (loss && loss.until > t ? 'loss' : 'onboarding');
      let elig = mode === 'active' ? 0 : t + W; // cửa sổ trượt: không biết đã dùng bao nhiêu trong 24 giờ qua → chờ đủ 24 giờ
      // Chuyển từ sổ theo developer token (bản trước) sang sổ theo dự án GCP: kế thừa số đã dùng trong cửa sổ + cầu dao đang ngắt
      const lk = req.legacyKey && req.legacyKey !== req.tokenKey ? st.known.get(req.legacyKey) : null;
      if (lk && mode !== 'loss') {
        const active = lk.mode === 'active' || lk.eligible_from_ms <= t;
        mode = active ? 'active' : lk.mode;
        elig = active ? 0 : Math.max(lk.eligible_from_ms, (lk.first_seen_ms || t) + W);
        S(`INSERT INTO quota_window (token_key, slot_ms, bucket, acct, ops) SELECT ?, slot_ms, bucket, acct, ops FROM quota_window WHERE token_key = ? AND slot_ms > ?
          ON CONFLICT(token_key, slot_ms, bucket, acct) DO UPDATE SET ops = ops + excluded.ops`).run(req.tokenKey, req.legacyKey, winFrom(t));
        S(`INSERT OR IGNORE INTO quota_token_state (token_key, scope, block_until_ms, since_ms, reason_code, reason, daily, generation, stage, probe_owner, probe_lease_until_ms, alerted_gen, updated_at_ms)
          SELECT ?, scope, block_until_ms, since_ms, reason_code, reason, daily, generation, CASE WHEN stage = 'HALF_OPEN' THEN 'OPEN' ELSE stage END, NULL, 0, alerted_gen, ?
          FROM quota_token_state WHERE token_key = ? AND (block_until_ms > ? OR stage != 'CLOSED')`).run(req.tokenKey, t, req.legacyKey, t);
        st.audit.run(t, 'system', 'inherit_legacy', JSON.stringify({ from: shortKey(req.legacyKey), to: shortKey(req.tokenKey), mode, used: used(req.tokenKey, t) }));
      }
      st.knownIns.run(req.tokenKey, t, mode, elig, t);
      st.audit.run(t, 'system', 'token_seen', JSON.stringify({ token: shortKey(req.tokenKey), scope: quotaScopeOf(req.tokenKey), mode, eligibleFrom: iso(elig) }));
      k = { mode, eligible_from_ms: elig };
    }
    if (k.mode !== 'active') {
      if (t < k.eligible_from_ms) return gate('ADS_QUOTA_DEFERRED', { reasonCode: k.mode === 'loss' ? 'LEDGER_LOST' : 'ONBOARDING', scope: 'token', retryAt: k.eligible_from_ms,
        reason: k.mode === 'loss' ? 'Sổ cái hạn mức bị mất / khôi phục bản cũ — chờ hết cửa sổ 24 giờ để không gọi vượt hạn mức' : 'Dự án Google Cloud chưa có số liệu đã dùng trong 24 giờ qua — chờ đủ 24 giờ hoặc quản trị nhập số đã dùng' });
      st.knownSet.run('active', k.eligible_from_ms, t, req.tokenKey);
    }
    // Cầu dao
    const scopes = ['token', req.cid ? `cid:${req.cid}` : null, req.service ? `svc:${req.service}` : null].filter(Boolean);
    const probes = [];
    for (const sc of scopes) {
      const c = st.circ.get(req.tokenKey, sc);
      if (!c) continue;
      if (c.block_until_ms > t) {
        const short = c.reason_code === 'SHORT_RETRY' || c.reason_code === 'RATE_UNKNOWN' || c.reason_code === 'PROBE_FAILED';
        if (short && c.stage === 'CLOSED') return { wait: c.block_until_ms - t, waitKind: 'cooldown', scope: sc, retryAt: c.block_until_ms, reasonCode: c.reason_code };
        return gate(c.daily ? 'ADS_QUOTA' : (short ? 'ADS_RATE_LIMIT' : 'ADS_QUOTA'), { reasonCode: c.reason_code, scope: sc, retryAt: c.block_until_ms, reason: c.reason, counted: true });
      }
      if (c.stage !== 'CLOSED') {
        if (c.probe_owner && c.probe_lease_until_ms > t) return { wait: 250, waitKind: 'probe', scope: sc, retryAt: c.probe_lease_until_ms, reasonCode: 'HALF_OPEN' };
        // Lệnh ghi không được làm thăm dò; KHÔNG chờ (có thể không có lệnh đọc nào tới để thăm dò) → hoãn ngay, bên gọi giữ trong hàng chờ
        if (req.op !== 'read') return gate('ADS_RATE_LIMIT', { reasonCode: 'AWAIT_PROBE', scope: sc, retryAt: t + 60_000, counted: true, reason: 'Chờ 1 lệnh đọc thăm dò sau khi Google ngắt — lệnh ghi chưa gửi' });
        probes.push(sc);
      }
    }
    // Giới hạn tốc độ / số lệnh đang chạy (dùng chung giữa các tiến trình)
    if (st.inflightTok.get(req.tokenKey, t).n >= policy.maxInflightToken) return { wait: 100, waitKind: 'token' };
    if (req.cid && st.inflightCid.get(req.tokenKey, req.cid, t).n >= policy.maxInflightCid) return { wait: 100, waitKind: 'cid' };
    const nx = Math.max(st.rate.get(`tok:${req.tokenKey}`)?.next_allowed_ms || 0, 0);
    if (nx > t) return { wait: nx - t, waitKind: 'token' };
    if (req.cid) { const n2 = st.rate.get(`cid:${req.tokenKey}:${req.cid}`)?.next_allowed_ms || 0; if (n2 > t) return { wait: n2 - t, waitKind: 'cid' }; }
    if (req.service) { const n3 = st.rate.get(`svc:${req.tokenKey}:${req.service}:${req.cid || ''}`)?.next_allowed_ms || 0; if (n3 > t) return { wait: n3 - t, waitKind: 'cid' }; }
    // Hạn mức ngày (tổng / nhóm / tài khoản) — kiểm đồng thời trong cùng giao dịch, không ngoại lệ (kể cả làm mới tay, quản trị, thăm dò)
    // Hạn mức trên CỬA SỔ TRƯỢT 24 giờ (tổng / nhóm / tài khoản); giờ thử lại = lúc đủ operation cũ ra khỏi cửa sổ
    let acct = 'agency';
    if (!policy.unlimited && policy.mode === 'google') {
      // Theo hạn mức Google: tổng ≤ cap; nhóm dừng ở trần của mình (tính trên TỔNG đã dùng); 1 tài khoản ≤ accountMaxPct% cap
      const tk = req.tokenKey, total = used(tk, t);
      if (total + req.ops > policy.cap) return gate('ADS_QUOTA_BUDGET', { reasonCode: 'GLOBAL_CAP', scope: 'global', retryAt: releaseAt(tk, t, req.ops, policy.cap), counted: true, reason: `Đã dùng ${total}/${policy.cap} operation trong 24 giờ gần nhất` });
      const ceilPct = Math.max(0, (policy.ceilings?.[req.bucket] ?? 100) - (req.soft ? policy.softGapPct ?? 0 : 0));
      const ceil = Math.floor((policy.cap * ceilPct) / 100);
      if (total + req.ops > ceil) return gate('ADS_QUOTA_BUDGET', { reasonCode: 'BUCKET_CAP', scope: `bucket:${req.bucket}`, retryAt: releaseAt(tk, t, req.ops, ceil), counted: true, reason: `Đã dùng ${total}/${policy.cap}; nhóm ${req.bucket}${req.soft ? ' (báo cáo phụ)' : ''} chỉ chạy khi tổng dưới ${ceil} — chừa chỗ cho việc quan trọng hơn` });
      // Theo mã tài khoản thật (không theo ảnh chụp ngày như chế độ chia cứng): tài khoản mới thêm giữa ngày không bị gộp chung vào 'agency'
      acct = req.acct === 'agency' || !req.cid ? 'agency' : String(req.cid);
      if (policy.accountCaps !== false && (policy.accountMaxPct ?? 100) < 100) {
        const acap = Math.floor((policy.cap * policy.accountMaxPct) / 100), aused = used(tk, t, null, acct);
        if (aused + req.ops > acap) return gate('ADS_QUOTA_BUDGET', { reasonCode: 'ACCOUNT_CAP', scope: `account:${req.bucket}`, retryAt: releaseAt(tk, t, req.ops, acap, null, acct), counted: true, reason: `Tài khoản đã dùng ${aused}/${acap} (${policy.accountMaxPct}% hạn mức, 24 giờ gần nhất)` });
      }
    } else if (!policy.unlimited) {
      const tk = req.tokenKey;
      const total = used(tk, t);
      if (total + req.ops > policy.cap) return gate('ADS_QUOTA_BUDGET', { reasonCode: 'GLOBAL_CAP', scope: 'global', retryAt: releaseAt(tk, t, req.ops, policy.cap), counted: true, reason: `Đã dùng ${total}/${policy.cap} operation ngân sách nội bộ trong 24 giờ gần nhất` });
      const sk = req.soft ? (policy.softPct ?? 100) / 100 : 1;
      const bcap = Math.floor(policy.buckets[req.bucket] * sk), bused = used(tk, t, req.bucket);
      if (bused + req.ops > bcap) return gate('ADS_QUOTA_BUDGET', { reasonCode: 'BUCKET_CAP', scope: `bucket:${req.bucket}`, retryAt: releaseAt(tk, t, req.ops, bcap, req.bucket), counted: true, reason: `Nhóm ${req.bucket} đã dùng ${bused}/${bcap} trong 24 giờ gần nhất` });
      const snapCids = snapshot(tk, day, t);
      acct = req.acct === 'agency' ? 'agency' : acctOf(snapCids, req.cid);
      if (policy.accountCaps) {
        const cap = Math.floor(acctCap(req.bucket, acct, snapCids) * sk), aused = used(tk, t, req.bucket, acct);
        if (aused + req.ops > cap) return gate('ADS_QUOTA_BUDGET', { reasonCode: 'ACCOUNT_CAP', scope: `account:${req.bucket}`, retryAt: releaseAt(tk, t, req.ops, cap, req.bucket, acct), counted: true, reason: `Tài khoản đã dùng ${aused}/${cap} trong nhóm ${req.bucket} (24 giờ gần nhất)` });
      }
    } else if (req.cid) acct = String(req.cid);
    return { ok: true, probes, acct };
  }

  function countBlocked(req, day) {
    st.usage.run({ tk: req.tokenKey, day, bucket: req.bucket, cid: req.cid || '-', tenant: String(req.tenant ?? '-'), kind: req.kind || 'khác', req: 0, ops: 0, blocked: 1, retries: 0, ok: 0, failed: 0, unknown: 0, hits: 0 });
  }

  let admits = 0, lastMarker = 0;
  function admitSync(req) {
    const t = now(), day = ptDay(t);
    if ((admits % 25 === 0 && !verifyStore()) || broken) return gate('ADS_QUOTA_STORE_UNAVAILABLE', { reasonCode: 'STORE_LOST', scope: 'store', reason: broken });
    let r;
    try {
      r = tx(() => {
        const d = decide(req, t, day);
        if (d.deny) { if (d.counted) countBlocked(req, day); return d; }
        if (!d.ok) return d;
        const id = req.requestId || crypto.randomUUID();
        st.resIns.run(id, req.tokenKey, day, req.cid || '-', String(req.tenant ?? '-'), req.bucket, d.acct, req.kind || 'khác', req.op, req.ops, req.attempt || 0, d.probes.length ? 1 : 0, t + policy.leaseMs, me, t);
        st.winAdd.run(req.tokenKey, slotOf(t), req.bucket, d.acct, req.ops);
        st.usage.run({ tk: req.tokenKey, day, bucket: req.bucket, cid: req.cid || '-', tenant: String(req.tenant ?? '-'), kind: req.kind || 'khác', req: 1, ops: req.ops, blocked: 0, retries: req.attempt ? 1 : 0, ok: 0, failed: 0, unknown: 0, hits: 0 });
        if (policy.spacingTokenMs) st.rateSet.run(`tok:${req.tokenKey}`, t + policy.spacingTokenMs, t);
        if (req.cid && policy.spacingCidMs) st.rateSet.run(`cid:${req.tokenKey}:${req.cid}`, t + policy.spacingCidMs, t);
        const sv = req.service && policy.serviceSpacingMs[req.service];
        if (sv) st.rateSet.run(`svc:${req.tokenKey}:${req.service}:${req.cid || ''}`, t + sv, t);
        for (const sc of d.probes) S("UPDATE quota_token_state SET stage = 'HALF_OPEN', probe_owner = ?, probe_lease_until_ms = ?, updated_at_ms = ? WHERE token_key = ? AND scope = ?").run(id, t + policy.probeLeaseMs, t, req.tokenKey, sc);
        return { ok: true, lease: { id, tokenKey: req.tokenKey, cid: req.cid || null, day, bucket: req.bucket, acct: d.acct, ops: req.ops, probe: d.probes, at: t } };
      });
    } catch (e) {
      log.error?.('[ads-quota] lỗi sổ cái:', e.message);
      return gate('ADS_QUOTA_STORE_UNAVAILABLE', { reasonCode: 'STORE_ERROR', scope: 'store', reason: 'Sổ cái hạn mức đang lỗi — không gửi lệnh Google Ads' });
    }
    if (r.ok && (++admits % 20 === 0 || t - lastMarker > 60_000)) writeMarker();
    return r;
  }

  function complete(lease, { outcome = 'unknown', status = null, reachable = false } = {}) {
    if (!lease) return;
    const t = now();
    try {
      txRetry(() => {
        const row = st.resGet.get(lease.id);
        if (!row || row.owner !== me) return; // không nhả vé của tiến trình khác
        st.resDone.run(outcome, status, t, lease.id, me);
        st.usage.run({ tk: row.token_key, day: row.pt_day, bucket: row.bucket, cid: row.customer_key, tenant: row.tenant_key, kind: row.kind, req: 0, ops: 0, blocked: 0, retries: 0,
          ok: outcome === 'success' ? 1 : 0, failed: outcome === 'failure' || outcome === 'quota' ? 1 : 0, unknown: outcome === 'unknown' ? 1 : 0, hits: 0 });
        if (row.probe) {
          if (outcome === 'success' || reachable) S("UPDATE quota_token_state SET stage = 'CLOSED', probe_owner = NULL, probe_lease_until_ms = 0, updated_at_ms = ? WHERE token_key = ? AND probe_owner = ?").run(t, row.token_key, lease.id);
          else if (outcome !== 'quota') S("UPDATE quota_token_state SET stage = 'OPEN', probe_owner = NULL, probe_lease_until_ms = 0, block_until_ms = MAX(block_until_ms, ?), reason_code = 'PROBE_FAILED', updated_at_ms = ? WHERE token_key = ? AND probe_owner = ?")
            .run(t + policy.probeFailCooldownMs, t, row.token_key, lease.id);
        }
      });
    } catch (e) { log.error?.('[ads-quota] không ghi được kết quả lệnh:', e.message); }
    pump();
  }

  // Ghi ngắt (atomic max): không bao giờ rút ngắn hạn đã ghi; lần chuyển trạng thái đầu tiên mới báo.
  function recordBlock({ tokenKey, scope = 'token', untilMs, reasonCode, reason = '', daily = false, needsProbe = true }) {
    const t = now();
    const r = txRetry(() => {
      const c = st.circ.get(tokenKey, scope);
      const active = !!c && c.block_until_ms > t;
      const until = Math.max(c?.block_until_ms || 0, untilMs);
      const longer = !c || untilMs > c.block_until_ms;
      const stage = needsProbe || (active && c.stage !== 'CLOSED') ? 'OPEN' : (c?.stage === 'CLOSED' || !c ? 'CLOSED' : c.stage);
      const gen = (c?.generation || 0) + (active ? 0 : 1);
      S(`INSERT INTO quota_token_state (token_key, scope, block_until_ms, since_ms, reason_code, reason, daily, generation, stage, probe_owner, probe_lease_until_ms, updated_at_ms)
        VALUES (?,?,?,?,?,?,?,?,?,NULL,0,?) ON CONFLICT(token_key, scope) DO UPDATE SET block_until_ms = excluded.block_until_ms, since_ms = excluded.since_ms,
          reason_code = excluded.reason_code, reason = excluded.reason, daily = excluded.daily, generation = excluded.generation, stage = excluded.stage,
          probe_owner = NULL, probe_lease_until_ms = 0, updated_at_ms = excluded.updated_at_ms`)
        .run(tokenKey, scope, until, active ? c.since_ms : t, longer ? reasonCode : c.reason_code, SAFE(longer ? reason : c.reason), (active && c.daily) || (longer && daily) ? 1 : 0, gen, stage, t);
      const big = needsProbe || daily;
      let transition = false;
      if (big) {
        const g2 = st.circ.get(tokenKey, scope);
        if (g2.alerted_gen < g2.generation) { S('UPDATE quota_token_state SET alerted_gen = generation WHERE token_key = ? AND scope = ?').run(tokenKey, scope); transition = true; }
      }
      return { until, transition, since: active ? c.since_ms : t };
    });
    pump();
    return r;
  }

  // ---- Chờ có giới hạn + hàng đợi ưu tiên trong tiến trình (P0 > P1 > P2 > P3, xoay vòng giữa tài khoản, cộng tuổi chờ) ----
  const queues = new Map(); // tokenKey → Set(entry)
  const served = new Map(); // cid → lần cấp vé gần nhất
  const wakers = new Set();
  function pump() { for (const w of [...wakers]) w(); }
  const eff = (e, t) => RANK[e.req.bucket] - Math.floor((t - e.enq) / policy.agingMs);
  function better(a, b, t) {
    const ra = eff(a, t), rb = eff(b, t);
    if (ra !== rb) return ra < rb;
    const sa = served.get(a.req.cid || '-') || 0, sb = served.get(b.req.cid || '-') || 0;
    if (sa !== sb) return sa < sb;
    return a.enq < b.enq;
  }
  // Thời gian chờ đo bằng đồng hồ đơn điệu (không bị ảnh hưởng khi đồng hồ hệ thống nhảy / lùi)
  const mono = () => performance.now();
  async function acquire(req, { maxWaitMs, signal } = {}) {
    const t0 = now(), m0 = mono();
    const limit = maxWaitMs ?? (req.interactive ? policy.interactiveWaitMs : policy.backgroundWaitMs);
    let q = queues.get(req.tokenKey);
    if (!q) queues.set(req.tokenKey, (q = new Set()));
    if (q.size >= policy.queueMax) {
      const t = now(); try { tx(() => countBlocked(req, ptDay(t))); } catch { /* */ }
      throw Object.assign(gate('ADS_RATE_LIMIT', { reasonCode: 'QUEUE_FULL', scope: 'token', retryAt: t + 5_000, reason: 'Hàng chờ lệnh Google Ads đầy' }), { counted: true });
    }
    const entry = { req, enq: t0, cidWait: false };
    q.add(entry);
    let busy = 0;
    try {
      for (;;) {
        if (signal?.aborted) throw Object.assign(new Error('Đã huỷ'), { name: 'AbortError' });
        const t = now();
        const ahead = [...q].some((e) => e !== entry && !e.cidWait && better(e, entry, t));
        let d;
        if (ahead && mono() - m0 < limit) d = { wait: 20, waitKind: 'queue' };
        else d = admitSync(req);
        if (d.ok) { served.set(req.cid || '-', now()); return d.lease; }
        if (d.deny) throw d;
        if (d.busy && ++busy > 150) throw gate('ADS_QUOTA_STORE_UNAVAILABLE', { reasonCode: 'STORE_BUSY', scope: 'store', reason: 'Sổ cái hạn mức đang bận quá lâu' });
        entry.cidWait = d.waitKind === 'cid';
        const left = m0 + limit - mono();
        if (d.wait > left) {
          const t2 = now();
          try { tx(() => countBlocked(req, ptDay(t2))); } catch { /* */ }
          throw gate('ADS_RATE_LIMIT', { reasonCode: d.reasonCode || 'LOCAL_RATE', scope: d.scope || d.waitKind || 'token', retryAt: d.retryAt || t2 + d.wait, counted: true,
            reason: d.waitKind === 'probe' ? 'Đang thăm dò Google Ads sau khi bị ngắt — thử lại sau' : 'Đang giới hạn tần suất gọi Google Ads' });
        }
        await new Promise((resolve, reject) => {
          let h;
          const wake = () => { clearTimeout(h); wakers.delete(wake); resolve(); };
          wakers.add(wake);
          h = setTimeout(wake, Math.max(5, Math.min(d.wait, left)));
          if (signal) signal.addEventListener('abort', () => { clearTimeout(h); wakers.delete(wake); reject(Object.assign(new Error('Đã huỷ'), { name: 'AbortError' })); }, { once: true });
        });
      }
    } finally { q.delete(entry); if (!q.size) queues.delete(req.tokenKey); pump(); }
  }

  // Lệnh chờ ngắn trước khi thử lại (tôn trọng Retry-After, có jitter) — rồi vẫn phải qua cổng lại
  const backoff = (attempt, hintMs) => {
    const base = Math.min(30_000, 2_000 * 4 ** attempt);
    const jitter = Math.floor(random() * Math.min(1000, base / 4));
    return Math.max(hintMs || 0, base) + jitter;
  };

  // ---- Việc định kỳ dùng chung giữa các tiến trình (dò phiên bản, quét MCC…) ----
  function tryJob(key, { leaseMs = 60_000, minIntervalMs = 0 } = {}) {
    const t = now();
    const r = txRetry(() => {
      const row = S('SELECT * FROM quota_job_state WHERE job_key = ?').get(key);
      if (row && row.lease_until_ms > t && row.lease_owner !== me) return false;
      if (row?.next_eligible_ms && row.next_eligible_ms > t) return false;
      if (row?.last_attempt_ms && minIntervalMs && t - row.last_attempt_ms < minIntervalMs) return false;
      S(`INSERT INTO quota_job_state (job_key, last_attempt_ms, lease_until_ms, lease_owner) VALUES (?,?,?,?)
        ON CONFLICT(job_key) DO UPDATE SET last_attempt_ms = excluded.last_attempt_ms, lease_until_ms = excluded.lease_until_ms, lease_owner = excluded.lease_owner`).run(key, t, t + leaseMs, me);
      return true;
    });
    return r === true;
  }
  function finishJob(key, { ok = true, nextEligibleMs = null, note = null } = {}) {
    const t = now();
    txRetry(() => S(`UPDATE quota_job_state SET lease_until_ms = 0, lease_owner = NULL, last_success_ms = CASE WHEN ? THEN ? ELSE last_success_ms END,
      next_eligible_ms = COALESCE(?, next_eligible_ms), note = COALESCE(?, note) WHERE job_key = ? AND lease_owner = ?`).run(ok ? 1 : 0, t, nextEligibleMs, note, key, me));
  }
  const jobState = (key) => S('SELECT job_key, last_attempt_ms, last_success_ms, next_eligible_ms, note FROM quota_job_state WHERE job_key = ?').get(key) || null;

  // Danh sách tài khoản (CID) đang bật — ảnh chụp ngày lấy từ đây ở lệnh đầu tiên của ngày PT
  function registerCids(cids) {
    const t = now();
    txRetry(() => {
      const set = [...new Set((cids || []).map((c) => String(c).replace(/-/g, '')).filter((c) => /^\d{1,20}$/.test(c)))];
      S('DELETE FROM quota_cids').run();
      for (const c of set) S('INSERT INTO quota_cids (cid, updated_at_ms) VALUES (?,?)').run(c, t);
    });
  }

  // Quản trị nhập số operation đã dùng trong 24 GIỜ GẦN NHẤT của dự án GCP (đọc ở Google Cloud Console → APIs & Services → Google Ads API
  // → Quotas / Metrics, gồm cả app khác dùng chung dự án) → bật lại ngay, có ghi nhật ký. Số nhập được đặt BẢO THỦ ở thời điểm nhập:
  // chỉ ra khỏi cửa sổ sau đúng 24 giờ (thực tế các lệnh đó cũ hơn nên ra sớm hơn — app chỉ chặn dư, không gọi vượt).
  function seedBaseline({ tokenKey, usedOps, actor, note = '' }) {
    if (!(Number.isInteger(usedOps) && usedOps >= 0)) throw new Error('usedOps phải là số nguyên ≥ 0');
    if (!actor) throw new Error('Cần người thực hiện');
    if (!tokenKey) throw new Error('Thiếu khoá hạn mức (dự án Google Cloud)');
    if (Number.isFinite(policy.dailyLimit) && policy.dailyLimit > 0 && usedOps > policy.dailyLimit) throw new Error(`usedOps (${usedOps}) lớn hơn hạn mức Google đã cấu hình (${policy.dailyLimit}) — kiểm tra lại số đọc trong Cloud Console`);
    const t = now(), day = ptDay(t);
    return txRetry(() => {
      const cur = used(tokenKey, t);
      const add = Math.max(0, usedOps - cur); // không bao giờ giảm số đã ghi
      if (add) st.winAdd.run(tokenKey, slotOf(t), 'EXT', 'EXT', add);
      if (st.known.get(tokenKey)) st.knownSet.run('active', 0, t, tokenKey);
      else st.knownIns.run(tokenKey, t, 'active', 0, t);
      st.audit.run(t, String(actor).slice(0, 80), 'seed_baseline', JSON.stringify({ token: shortKey(tokenKey), scope: quotaScopeOf(tokenKey), day, window: '24h', usedOps, added: add, note: SAFE(note) }));
      return { day, window: '24h', before: cur, after: cur + add, expiresAt: add ? iso(slotOf(t) + SLOT_MS + W) : null };
    });
  }

  // Marker cạnh sổ cái: tổng cửa sổ 24 giờ của từng khoá lúc ghi → mở lại phát hiện mất / khôi phục bản cũ (kể cả khác ngày PT).
  // Ghi bền: file tạm + fsync + rename + fsync thư mục (mất điện giữa chừng không để lại marker rỗng / nửa vời).
  function writeMarker() {
    if (store.memory || !store.file || broken) return;
    try {
      const t = now();
      const win = Object.fromEntries(S('SELECT token_key, SUM(ops) ops FROM quota_window WHERE slot_ms > ? AND slot_ms <= ? GROUP BY token_key').all(winFrom(t), t).map((r) => [r.token_key, r.ops]));
      const tmp = markerPath(store.file) + '.tmp';
      const fd = fs.openSync(tmp, 'w', 0o600);
      try { fs.writeSync(fd, JSON.stringify({ v: 2, install: store.install, day: ptDay(t), win, at: t })); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(tmp, markerPath(store.file));
      try { const dfd = fs.openSync(path.dirname(store.file), 'r'); try { fs.fsyncSync(dfd); } finally { fs.closeSync(dfd); } } catch { /* hệ thống tệp không hỗ trợ fsync thư mục */ }
      lastMarker = t;
    } catch (e) { log.error?.('[ads-quota] không ghi được marker:', e.message); }
  }

  // Dọn: vé quá hạn (giữ nguyên số đã ghi nợ), lịch sử quá hạn lưu (không xoá ngày hiện tại / vé đang chạy / ngắt còn hiệu lực)
  function sweep() {
    if (!verifyStore()) return;
    const t = now(), today = ptDay(t);
    const cutDay = ptDay(t - policy.retentionDays * 86400_000);
    const cutRes = t - policy.reservationRetentionDays * 86400_000;
    txRetry(() => {
      S("UPDATE quota_reservation SET state = 'expired' WHERE state = 'inflight' AND lease_until_ms <= ?").run(t);
      S("DELETE FROM quota_reservation WHERE state != 'inflight' AND created_at_ms < ? AND pt_day != ?").run(cutRes, today);
      S('DELETE FROM quota_usage_daily WHERE pt_day < ? AND pt_day != ?').run(cutDay, today);
      S('DELETE FROM quota_usage_agg WHERE pt_day < ? AND pt_day != ?').run(cutDay, today);
      S('DELETE FROM quota_alloc_snapshot WHERE pt_day < ? AND pt_day != ?').run(cutDay, today);
      S('DELETE FROM quota_window WHERE slot_ms <= ?').run(t - 2 * W - SLOT_MS); // giữ 2 cửa sổ (đối chiếu marker / xem lại)
      S('DELETE FROM quota_audit WHERE at_ms < ?').run(t - 365 * 86400_000);
    });
    writeMarker();
  }

  // ---- Trạng thái (không gọi Google) ----
  function status(tokenKey, { admin = false, legacy = true } = {}) {
    const t = now(), day = ptDay(t);
    const circs = st.circAll.all(tokenKey);
    const tokCirc = circs.find((c) => c.scope === 'token');
    const known = st.known.get(tokenKey);
    const sum = S(`SELECT COALESCE(SUM(requests_dispatched),0) req, COALESCE(SUM(estimated_ops),0) ops, COALESCE(SUM(blocked_requests),0) blocked, COALESCE(SUM(retries),0) retries,
      COALESCE(SUM(ok),0) ok, COALESCE(SUM(failed),0) failed, COALESCE(SUM(unknown),0) unknown, COALESCE(SUM(cache_hits),0) hits FROM quota_usage_daily WHERE token_key = ? AND pt_day = ?`).get(tokenKey, day);
    const usedNow = used(tokenKey, t);
    const top = S('SELECT kind, SUM(requests_dispatched) n FROM quota_usage_daily WHERE token_key = ? AND pt_day = ? GROUP BY kind HAVING n > 0 ORDER BY n DESC, kind LIMIT 12').all(tokenKey, day)
      .map((r) => ({ kind: r.kind, n: r.n }));
    const inflight = st.inflightTok.get(tokenKey, t).n;
    const cap = Number.isFinite(policy.cap) ? policy.cap : null;
    // Lý do đang chặn toàn bộ (theo thứ tự nặng nhất)
    let kind = null, until = null, reason = null, reasonCode = null, scope = null, since = null;
    if (!policy.unlimited && !policy.tierVerified) { kind = 'tier_unverified'; reasonCode = 'TIER_UNVERIFIED'; scope = 'global'; reason = 'Chưa xác minh mức truy cập developer token'; }
    else if (known && known.mode !== 'active' && known.eligible_from_ms > t) { kind = known.mode === 'loss' ? 'ledger_lost' : 'onboarding'; until = known.eligible_from_ms; reasonCode = known.mode === 'loss' ? 'LEDGER_LOST' : 'ONBOARDING'; scope = 'token'; }
    else if (tokCirc && tokCirc.block_until_ms > t) { kind = tokCirc.daily ? 'daily_quota' : (tokCirc.reason_code === 'SHORT_RETRY' || tokCirc.reason_code === 'RATE_UNKNOWN' ? 'google_rate' : 'google_quota'); until = tokCirc.block_until_ms; since = tokCirc.since_ms; reason = tokCirc.reason; reasonCode = tokCirc.reason_code; scope = 'token'; }
    else if (cap != null && usedNow >= cap) { kind = 'local_budget'; until = releaseAt(tokenKey, t, 1, cap); reasonCode = 'GLOBAL_CAP'; scope = 'global'; }
    if (broken) { kind = 'store_unavailable'; reasonCode = 'STORE_LOST'; scope = 'store'; reason = broken; until = null; }
    const blocked = !!kind;
    const out = {
      blocked, until: blocked ? until : null, untilVn: blocked && until ? vnClock(until) : null, since: since || tokCirc?.since_ms || null, reason: reason || tokCirc?.reason || null,
      day, calls: sum.req, blockedCalls: sum.blocked, top,
      // Mới (không phải số chính xác của Google — là "usage do MMS ghi nhận")
      source: 'mms_ledger', kind, reasonCode, scope, retryAt: blocked && until ? iso(until) : null, retryAtVn: blocked && until ? vnFull(until) : null,
      tierVerified: !!policy.tierVerified, dailyLimit: policy.dailyLimit ?? null, utilization: policy.utilization, cap, usedOps: usedNow,
      mode: policy.mode || 'strict', ceilings: policy.mode === 'google' ? policy.ceilings : null, accountMaxPct: policy.mode === 'google' ? policy.accountMaxPct : null,
      accountCap: policy.mode === 'google' && cap != null ? Math.floor((cap * policy.accountMaxPct) / 100) : null, softGapPct: policy.mode === 'google' ? policy.softGapPct : null,
      remainingOps: cap != null ? Math.max(0, cap - usedNow) : null, usedPct: cap ? Math.round((usedNow / cap) * 1000) / 10 : null,
      // Hạn mức của Google: theo dự án Google Cloud, cửa sổ trượt 24 giờ (usedOps = operation đã cấp vé trong 24 giờ gần nhất)
      quotaScope: quotaScopeOf(tokenKey), window: 'rolling_24h', windowHours: W / 3600_000,
      requests: sum.req, estimatedOps: sum.ops, retries: sum.retries, deferred: sum.blocked, outcomes: { ok: sum.ok, failed: sum.failed, unknown: sum.unknown },
      cacheHits: sum.hits, cacheHitRatio: sum.req + sum.hits ? Math.round((sum.hits / (sum.req + sum.hits)) * 1000) / 1000 : 0,
      inflight, queued: queues.get(tokenKey)?.size || 0, stage: tokCirc?.stage || 'CLOSED', policyVersion: policy.version,
      // Không có giờ "reset": operation cũ nhất ra khỏi cửa sổ lúc nextReleaseAt (kèm số op được nhả)
      ...(() => { const r = S('SELECT slot_ms, SUM(ops) ops FROM quota_window WHERE token_key = ? AND slot_ms > ? GROUP BY slot_ms ORDER BY slot_ms LIMIT 1').get(tokenKey, winFrom(t));
        const at = r ? r.slot_ms + SLOT_MS + W : null; return { nextReleaseAt: iso(at), nextReleaseAtVn: at ? vnFull(at) : null, nextReleaseOps: r?.ops || 0 }; })(),
      buckets: Object.fromEntries(BUCKETS.map((b) => [b, { cap: Number.isFinite(policy.buckets[b]) ? policy.buckets[b] : null, used: used(tokenKey, t, b) }])),
      externalOps: used(tokenKey, t, 'EXT'),
    };
    if (admin) {
      out.token = shortKey(tokenKey);
      out.circuits = circs.filter((c) => c.block_until_ms > t || c.stage !== 'CLOSED').map((c) => ({ scope: c.scope, until: iso(c.block_until_ms), untilVn: c.block_until_ms > t ? vnFull(c.block_until_ms) : null, stage: c.stage, daily: !!c.daily, reasonCode: c.reason_code, reason: c.reason }));
      out.byPurpose = S('SELECT bucket, SUM(requests_dispatched) requests, SUM(estimated_ops) ops, SUM(blocked_requests) blocked FROM quota_usage_daily WHERE token_key = ? AND pt_day = ? GROUP BY bucket ORDER BY bucket').all(tokenKey, day);
      out.byAccount = S('SELECT customer_key cid, SUM(requests_dispatched) requests, SUM(estimated_ops) ops, SUM(blocked_requests) blocked FROM quota_usage_daily WHERE token_key = ? AND pt_day = ? GROUP BY customer_key ORDER BY ops DESC LIMIT 30').all(tokenKey, day);
      out.byKind = S('SELECT kind, SUM(requests_dispatched) requests, SUM(estimated_ops) ops, SUM(blocked_requests) blocked FROM quota_usage_daily WHERE token_key = ? AND pt_day = ? GROUP BY kind ORDER BY ops DESC LIMIT 40').all(tokenKey, day);
      out.history = S(`SELECT pt_day day, SUM(requests_dispatched) requests, SUM(estimated_ops) ops, SUM(blocked_requests) blocked FROM quota_usage_daily WHERE token_key = ? AND pt_day >= ?
        GROUP BY pt_day ORDER BY pt_day`).all(tokenKey, ptDay(t - 30 * 86400_000));
      out.onboarding = known ? { mode: known.mode, eligibleFrom: iso(known.eligible_from_ms) } : null;
      out.alertThresholds = policy.alertThresholds;
    }
    return out;
  }

  // Phần trăm đã dùng (cửa sổ 24 giờ) vừa vượt ngưỡng cảnh báo nào — mỗi ngưỡng báo 1 lần, chỉ báo lại sau khi đã xuống dưới ngưỡng thấp nhất
  function crossedThreshold(tokenKey) {
    if (!Number.isFinite(policy.cap) || !policy.cap) return null;
    const t = now();
    const r = tx(() => {
      const u = used(tokenKey, t), pct = (u / policy.cap) * 100;
      const key = `alert:${tokenKey}`;
      let last = Number(S('SELECT note FROM quota_job_state WHERE job_key = ?').get(key)?.note || 0);
      if (last && pct < (policy.alertThresholds[0] ?? 0)) last = 0;
      const hit = policy.alertThresholds.filter((x) => pct >= x && x > last).pop();
      if (hit || last === 0) S('INSERT INTO quota_job_state (job_key, note) VALUES (?,?) ON CONFLICT(job_key) DO UPDATE SET note = excluded.note').run(key, String(hit || 0));
      return hit ? { pct: Math.round(pct), threshold: hit, used: u, cap: policy.cap } : null;
    });
    return r && !r.busy ? r : null;
  }
  const knownKeys = () => S('SELECT token_key FROM quota_token_known ORDER BY token_key').all().map((r) => r.token_key);

  function countCacheHit(req) { const t = now(); try { tx(() => st.usage.run({ tk: req.tokenKey, day: ptDay(t), bucket: req.bucket, cid: req.cid || '-', tenant: String(req.tenant ?? '-'), kind: req.kind || 'khác', req: 0, ops: 0, blocked: 0, retries: 0, ok: 0, failed: 0, unknown: 0, hits: 1 })); } catch { /* */ } }

  return {
    owner: me, policy, store,
    get available() { return !broken; },
    admitSync, acquire, complete, recordBlock, backoff, status, seedBaseline, registerCids, sweep, tryJob, finishJob, jobState, crossedThreshold, countCacheHit, knownKeys, verifyStore,
    close() {
      try { writeMarker(); } catch { /* */ }
      // Gộp WAL vào file chính khi tắt êm → sao lưu / sao chép file đơn lẻ không thiếu dữ liệu mới
      if (!store.memory && !broken) { try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* tiến trình khác đang đọc */ } }
      try { db.close(); } catch { /* */ }
    },
  };
}

// Bộ điều phối khi sổ cái không dùng được: chặn mọi lệnh Google Ads (không gọi Google), báo rõ lý do
export function unavailableGovernor(reason = 'Sổ cái hạn mức không dùng được') {
  const g = gate('ADS_QUOTA_STORE_UNAVAILABLE', { reasonCode: 'STORE_UNAVAILABLE', scope: 'store', reason: SAFE(reason) });
  return {
    owner: 'none', policy: null, store: null, available: false,
    admitSync: () => g, acquire: async () => { throw g; }, complete() {}, recordBlock: () => ({ until: 0, transition: false }), backoff: () => 2000,
    status: () => ({ blocked: true, until: null, untilVn: null, since: null, reason: g.reason, day: ptDay(Date.now()), calls: 0, blockedCalls: 0, top: [],
      source: 'mms_ledger', kind: 'store_unavailable', reasonCode: 'STORE_UNAVAILABLE', scope: 'store', retryAt: null, cap: null, usedOps: null, remainingOps: null }),
    seedBaseline() { throw new Error(g.reason); }, registerCids() {}, sweep() {}, tryJob: () => false, finishJob() {}, jobState: () => null, crossedThreshold: () => null, countCacheHit() {},
    knownKeys: () => [], verifyStore: () => false,
    close() {},
  };
}

// Mở sổ cái file cho tiến trình thật. Lỗi → bộ điều phối "không dùng được" (fail closed), không dự phòng RAM.
export function openGovernor({ rootDbPath, env = process.env, now, random } = {}) {
  const file = defaultQuotaPath(rootDbPath, env);
  if (!file) return unavailableGovernor('Không xác định được đường dẫn sổ cái hạn mức (DB gốc trong bộ nhớ — đặt ADS_QUOTA_DB_PATH)');
  try {
    const store = openQuotaStore({ file, now });
    const gov = createGovernor({ store, policy: loadPolicy(env), now, random });
    gov.sweep();
    return gov;
  } catch (e) {
    console.error('[ads-quota] KHÔNG mở được sổ cái hạn mức — ngừng mọi lệnh Google Ads:', e.message);
    return unavailableGovernor(`Không mở được sổ cái hạn mức: ${e.message}`);
  }
}
