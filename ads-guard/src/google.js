// Kết nối Google Ads API, GA4 Data API, Search Console API bằng REST + OAuth refresh token.
// Không cần thư viện ngoài.
import { inScope, ipScoped } from './scope.js';
import crypto from 'node:crypto';
import { config, tenantStore, DEFAULT_ADS_VERSION } from './config.js';
import * as Q from './adsquota.js';
import { normalizeIp, validIpOrCidr } from './fraud.js';
import { changeLog, changeActor } from './adschange.js';
import { userIdentifiers } from './hashid.js';

let tokenCache = { token: '', exp: 0, rt: '' };
export function resetTokenCache() { tokenCache = { token: '', exp: 0, rt: '' }; }

// Lỗi Google dịch sang tiếng Việt dễ hiểu, kèm link sửa nếu có
export class GoogleError extends Error {
  constructor(message, { code = 'GOOGLE_ERROR', fixUrl = null, raw = '' } = {}) {
    super(message); this.code = code; this.fixUrl = fixUrl; this.raw = raw;
  }
}
function friendly(status, j, text, url) {
  const err = Array.isArray(j) ? j[0]?.error : j?.error;
  const msg = err?.message || (typeof j === 'string' ? j.slice(0, 300) : '');
  const details = JSON.stringify(err?.details || '');
  if (url.includes('datamanager') && status === 400) return new GoogleError(`Data Manager API từ chối dữ liệu: ${msg}`, { code: 'DM_INVALID', raw: details.slice(0, 1500) });
  const api = url.includes('googleads') ? 'Google Ads API' : url.includes('analyticsadmin') ? 'Google Analytics Admin API'
    : url.includes('analyticsdata') ? 'Google Analytics Data API' : (url.includes('webmasters') || url.includes('searchconsole')) ? 'Google Search Console API'
    : url.includes('/drive/') ? 'Google Drive API' : url.includes('datamanager') ? 'Data Manager API'
    : /mybusiness|businessprofileperformance/.test(url) ? 'Google Business Profile API' : 'Google API';
  if (/mybusiness|businessprofileperformance/.test(url) && (status === 401 || status === 403) && /insufficient.*scope|ACCESS_TOKEN_SCOPE_INSUFFICIENT|PERMISSION_DENIED/i.test(msg + details) && !/SERVICE_DISABLED|has not been used/i.test(msg + details)) {
    return new GoogleError('Chưa cấp quyền Google Business Profile. Vào SEO › Địa phương, bấm "Cấp quyền Google Business Profile" rồi đăng nhập Google lại.', { code: 'NO_GBP_SCOPE', raw: msg });
  }
  if (url.includes('/drive/') && /insufficient.*scope|ACCESS_TOKEN_SCOPE_INSUFFICIENT/i.test(msg + details)) {
    return new GoogleError('Chưa cấp quyền Google Drive. Bấm "Đăng nhập Google lại" và tick ô cho phép Google Drive.', { code: 'NO_DRIVE_SCOPE', raw: msg });
  }
  const act = /"activationUrl":"([^"]+)"/.exec(details)?.[1] || /(https:\/\/console\.developers\.google\.com\/apis\/api\/[^\s"]+)/.exec(msg)?.[1];
  if (/SERVICE_DISABLED|has not been used in project|is disabled/i.test(msg + details)) {
    return new GoogleError(`${api} chưa được bật trong Google Cloud. Bấm "Bật API", chờ 1–2 phút rồi thử lại.`, { code: 'API_DISABLED', fixUrl: act, raw: msg });
  }
  if (/DEVELOPER_TOKEN_NOT_APPROVED|only approved for use with test accounts/i.test(msg + details)) {
    return new GoogleError('Developer token mới ở mức Test, chưa dùng được với tài khoản thật. Cần xin "Basic access" trong Trung tâm API của tài khoản MCC.', { code: 'DEV_TOKEN_TEST', fixUrl: 'https://ads.google.com/aw/apicenter', raw: msg });
  }
  if (/DEVELOPER_TOKEN_INVALID|developer token is not valid/i.test(msg + details)) {
    return new GoogleError('Developer token không đúng. Kiểm tra lại trong Trung tâm API (MCC).', { code: 'DEV_TOKEN_INVALID', fixUrl: 'https://ads.google.com/aw/apicenter', raw: msg });
  }
  if (/USER_PERMISSION_DENIED|CUSTOMER_NOT_ENABLED|does not have permission|PERMISSION_DENIED/i.test(msg + details) || status === 403) {
    return new GoogleError(`Tài khoản Google đã kết nối không có quyền truy cập (${api}). Hãy cấp quyền cho email này hoặc đăng nhập bằng email khác.`, { code: 'NO_PERMISSION', raw: msg });
  }
  if (status === 401 || /invalid_grant|UNAUTHENTICATED/i.test(msg + details)) {
    return new GoogleError('Phiên đăng nhập Google đã hết hạn hoặc bị thu hồi. Bấm "Đăng nhập Google" lại.', { code: 'REAUTH', raw: msg });
  }
  const ads = adsFailure(err);
  if (ads) return new GoogleError(`${api} lỗi ${status}: ${ads.text}`, { code: ads.code || undefined, raw: details.slice(0, 800) });
  return new GoogleError(`${api} lỗi ${status}: ${msg}`, { raw: details.slice(0, 500) });
}

// Google Ads chỉ ghi chung "Request contains an invalid argument" — lý do thật nằm trong details (GoogleAdsFailure)
const ADS_HINT = {
  DATE_RANGE_TOO_OLD: 'ngày hỏi quá cũ (Google chỉ giữ chi tiết click 90 ngày)',
  INVALID_DATE: 'ngày không hợp lệ',
  PROHIBITED_FIELD_COMBINATION_IN_SELECT_CLAUSE: 'không lấy được các cột này cùng nhau (phiên bản Google Ads API mới đổi quy tắc)',
  PROHIBITED_SEGMENT_WITH_METRIC_IN_SELECT_OR_WHERE_CLAUSE: 'không chia theo ngày được với cột này',
  UNRECOGNIZED_FIELD: 'phiên bản Google Ads API mới đã đổi / bỏ một cột dữ liệu',
  INVALID_TAG_IN_FINAL_URL_SUFFIX: 'đuôi link quảng cáo có thẻ {…} không hợp lệ',
  INVALID_TAG_IN_URL: 'link có thẻ {…} không hợp lệ',
  OPERATION_NOT_PERMITTED_FOR_CONTEXT: 'tài khoản này không cho phép thao tác đó',
  NOT_ALLOWLISTED: 'tính năng chưa được Google mở cho tài khoản này',
  CUSTOMER_NOT_ALLOWLISTED_FOR_THIS_FEATURE: 'tính năng chưa được Google mở cho tài khoản này',
  INVALID_CUSTOMER_ID: 'mã tài khoản Google Ads (Customer ID) không đúng',
  REQUESTED_METRICS_FOR_MANAGER: 'đang chọn tài khoản quản lý (MCC) — hãy chọn tài khoản quảng cáo con',
  CUSTOMER_NOT_FOUND: 'không tìm thấy tài khoản Google Ads này',
  CAN_NOT_UPDATE_IMMUTABLE_FIELD: 'trường này không sửa được sau khi tạo',
  // Gợi ý của Google (RecommendationError)
  RECOMMENDATION_ALREADY_APPLIED: 'gợi ý này đã được áp dụng rồi',
  RECOMMENDATION_ALREADY_DISMISSED: 'gợi ý này đã bị bỏ qua rồi',
  RECOMMENDATION_INVALIDATED: 'gợi ý đã hết hạn (Google vừa làm mới đề xuất)',
  RECOMMENDATION_TYPE_APPLY_NOT_SUPPORTED: 'Google không cho áp dụng loại gợi ý này qua phần mềm — chỉ làm được trong Google Ads',
  INVALID_APPLY_REQUEST: 'loại gợi ý này cần chọn nội dung cụ thể, chỉ làm được trong Google Ads',
  BUDGET_AMOUNT_TOO_SMALL: 'ngân sách đề xuất thấp hơn mức tối thiểu',
  BUDGET_AMOUNT_TOO_LARGE: 'ngân sách đề xuất vượt mức cho phép',
  INVALID_BUDGET_AMOUNT: 'số tiền ngân sách không hợp lệ',
  ADGROUP_KEYWORD_LIMIT: 'nhóm quảng cáo đã đủ số từ khóa tối đa',
  DUPLICATE_KEYWORD: 'từ khóa này đã có trong nhóm quảng cáo',
  POLICY_ERROR: 'nội dung vi phạm chính sách quảng cáo của Google',
  RESOURCE_NOT_FOUND: 'không tìm thấy (đã bị xóa hoặc hết hạn)',
  USER_PERMISSION_DENIED: 'tài khoản Google đang kết nối chỉ có quyền xem, không có quyền sửa',
};
export function adsFailure(err) {
  const f = (err?.details || []).find((d) => /GoogleAdsFailure/.test(d?.['@type'] || ''));
  const list = f?.errors || [];
  if (!list.length) return null;
  const parts = list.slice(0, 3).map((e) => {
    const [kind, code] = Object.entries(e.errorCode || {})[0] || [];
    const field = (e.location?.fieldPathElements || []).map((x) => x.fieldName + (x.index != null ? `[${x.index}]` : '')).join('.');
    const hint = ADS_HINT[code];
    return { code: code || kind || '', text: `${hint ? hint + ' — ' : ''}${e.message || code || 'lỗi không rõ'}${code ? ` [${code}]` : ''}${field ? ` (trường: ${field})` : ''}${e.trigger?.stringValue ? ` (giá trị: ${String(e.trigger.stringValue).slice(0, 80)})` : ''}` };
  });
  return { code: parts[0].code, text: parts.map((x) => x.text).join(' · ') + (list.length > 3 ? ` · và ${list.length - 3} lỗi khác` : '') };
}

// fetch có báo lỗi mạng bằng tiếng Việt + giới hạn thời gian chờ: trước đây Google treo kết nối thì lượt đồng bộ treo mãi,
// và vì mỗi khách chỉ chạy 1 lượt đồng bộ một lúc (sync.js) nên mọi lượt sau cũng không chạy nữa
const TIMEOUT_MS = 120_000;
async function netFetch(url, opts, timeoutMs = TIMEOUT_MS) {
  try { return await fetch(url, { ...opts, signal: opts?.signal || AbortSignal.timeout(timeoutMs) }); } catch (e) {
    const slow = e?.name === 'TimeoutError' || e?.name === 'AbortError';
    throw new GoogleError(`${slow ? 'Máy chủ Google không phản hồi' : 'Không kết nối được tới máy chủ Google'} (${new URL(url).host}). Thử lại sau ít phút.`, { code: 'NETWORK', raw: e.message });
  }
}

// Google báo quá tải / giới hạn tần suất (429, RESOURCE_EXHAUSTED) hoặc lỗi tạm thời (500, 502, 503, 504) → chờ rồi thử lại.
// Lệnh ghi (đẩy chuyển đổi, chặn IP…) chỉ thử lại khi Google đã từ chối hẳn (429) để không ghi 2 lần;
// lệnh đọc (GET, :search, :searchStream) thử lại cả khi lỗi máy chủ / mất mạng.
let retryDelays = [2_000, 8_000];
export function _setRetryDelays(d) { retryDelays = d; }
const READ_ONLY = (url, method) => method === 'GET' || /:(search|searchStream)(\?|$)/.test(url);
function retryWait(res, attempt) {
  const ra = Number(res?.headers?.get?.('retry-after'));
  const base = retryDelays[attempt] ?? retryDelays[retryDelays.length - 1] ?? 0;
  return Math.min(30_000, Number.isFinite(ra) && ra > 0 ? ra * 1000 : base);
}
const sleep = (ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

async function accessToken() {
  if (!config.google.refreshToken) throw new GoogleError('Chưa đăng nhập Google.', { code: 'REAUTH' });
  if (tokenCache.token && tokenCache.rt === config.google.refreshToken && Date.now() < tokenCache.exp - 60_000) return tokenCache.token;
  const res = await netFetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: config.google.clientId,
      client_secret: config.google.clientSecret,
      refresh_token: config.google.refreshToken,
      grant_type: 'refresh_token',
    }),
  }, 30_000);
  const j = await res.json();
  if (!res.ok) {
    if (j.error === 'invalid_grant') throw new GoogleError('Phiên đăng nhập Google đã hết hạn hoặc bị thu hồi. Bấm "Đăng nhập Google" lại.', { code: 'REAUTH' });
    if (j.error === 'invalid_client') throw new GoogleError('Client ID hoặc Client secret không đúng.', { code: 'BAD_CLIENT' });
    throw new GoogleError(`OAuth lỗi: ${j.error_description || j.error || res.status}`);
  }
  tokenCache = { token: j.access_token, exp: Date.now() + j.expires_in * 1000, rt: config.google.refreshToken };
  return tokenCache.token;
}

// ---------- Hạn mức Google Ads API: MỌI lệnh tới googleads.googleapis.com đi qua bộ điều phối (adsquota.js) ----------
// Sổ cái dùng chung mọi tiến trình trên máy (bền qua khởi động lại). Trước mỗi lần gửi (kể cả thử lại, dò phiên bản) phải được cấp vé;
// Google báo hết hạn mức → ghi ngắt vào sổ cái (không rút ngắn), mọi tiến trình cùng ngừng tới đúng giờ, sau đó chỉ 1 lệnh đọc thăm dò.
const ADS_HOST = 'googleads.googleapis.com';
const isAds = (url) => { try { return new URL(url).hostname === ADS_HOST; } catch { return false; } };
let governor = null;
let quotaListener = () => {};
export function onAdsQuota(fn) { quotaListener = fn; }
// Gắn sổ cái thật (server.js / sync.js khởi tạo trước khi chạy việc nền)
export function setAdsGovernor(gov) { governor = gov; }
export function adsGovernor() {
  if (governor) return governor;
  // Chỉ khi chạy test (node --test) hoặc bật rõ ràng mới dùng sổ cái tạm trong bộ nhớ; còn lại: chặn (không dự phòng RAM)
  if (process.env.NODE_TEST_CONTEXT || process.env.ADS_QUOTA_ALLOW_MEMORY === '1') {
    governor = Q.createGovernor({ store: Q.openQuotaStore({ memory: true }), policy: Q.testPolicy(), trustNewTokens: true });
  } else governor = Q.unavailableGovernor('Chưa khởi tạo sổ cái hạn mức Google Ads');
  return governor;
}
export function _resetAdsQuota() { try { if (governor?.store?.memory) governor.close(); } catch { /* */ } governor = null; inflightReads.clear(); }
export const nextPtMidnight = Q.nextPtMidnight;
const vnClock = Q.vnClock;
// Số giây Google bảo chờ (giữ cho tương thích): "Retry in 2703 seconds", retryDelay "2703s" / "2.5s", RetryInfo, header Retry-After
export function quotaRetrySeconds(text, res) {
  const f = Q.parseQuotaFailure(429, text, res?.headers);
  if (f?.retryMs != null) return Math.ceil(f.retryMs / 1000);
  const m = /Retry in (\d+(?:\.\d+)?) seconds?/i.exec(text) || /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(text);
  if (m) return Math.ceil(Number(m[1]));
  const ra = Q.retryAfterMs(res?.headers);
  return ra != null && ra > 0 ? Math.ceil(ra / 1000) : null;
}
const devTokenKey = (t = config.ads.developerToken) => Q.tokenKeyOf(t); // khoá cũ (theo developer token) — chỉ để kế thừa sổ bản trước
// Khoá hạn mức THẬT của Google: dự án Google Cloud của OAuth client đang dùng (theo ngữ cảnh khách hàng hiện tại)
export const adsQuotaKey = (devToken = config.ads.developerToken) => Q.quotaKeyOf({ clientId: config.google.clientId, devToken });
export function adsQuotaStatus(opts = {}) { return adsGovernor().status(adsQuotaKey(), { admin: !!opts.admin }); }
export function adsQuotaGovernorStatus(devToken, opts) { return adsGovernor().status(adsQuotaKey(devToken), opts); }

// Lỗi cổng → GoogleError có mã, giờ mở lại (ISO + giờ VN), phạm vi. Không kèm nội dung thô của Google.
const FIX_API = 'https://ads.google.com/aw/apicenter';
export function gateError(d) {
  const at = d.retryAt || null, vn = at ? vnClock(at) : null, full = at ? Q.vnFull(at) : null;
  const cidScope = /^cid:(\d+)/.exec(d.scope || '')?.[1];
  let msg;
  switch (d.code) {
    case 'ADS_QUOTA':
      msg = d.reasonCode === 'DAILY_QUOTA'
        ? `Google Ads API đã hết hạn mức operation trong 24 giờ gần nhất của dự án Google Cloud. App tạm ngừng gọi Google Ads tới ${vn} (giờ VN), sau đó thử 1 lệnh đọc trước rồi mới chạy lại; số liệu đã lưu vẫn xem được. Muốn tăng hạn mức: xin nâng mức truy cập (Basic / Standard) trong Trung tâm API của MCC.`
        : `Google Ads API báo hết hạn mức gọi${cidScope ? ` cho tài khoản ${cidScope}` : ' của dự án Google Cloud'} (Google chưa nói rõ là hạn mức ngày). App tạm ngừng gọi Google Ads tới ${vn} (giờ VN), sau đó thử 1 lệnh đọc trước rồi mới chạy lại; số liệu đã lưu vẫn xem được.`;
      break;
    case 'ADS_RATE_LIMIT':
      msg = `Google Ads đang giới hạn tần suất gọi${d.reasonCode === 'QUEUE_FULL' ? ' (hàng chờ đầy)' : ''}. Thử lại sau ${full || 'ít phút'}.`; break;
    case 'ADS_QUOTA_BUDGET':
      msg = d.reasonCode === 'TIER_UNVERIFIED'
        ? 'Chưa bật gọi Google Ads thật: quản trị cần xác minh mức truy cập developer token trong Trung tâm API (MCC) rồi đặt GOOGLE_ADS_DAILY_LIMIT. Số liệu đã lưu vẫn xem được.'
        : d.reasonCode === 'BUCKET_CAP'
          ? `Hạn mức Google Ads API trong 24 giờ gần nhất sắp hết — app tạm dừng nhóm việc này để giữ chỗ cho việc quan trọng hơn (đẩy chuyển đổi, chặn IP). Đây là giới hạn an toàn của MMS, không phải Google chặn. Tự chạy lại lúc ${full}, khi các lệnh cũ ra khỏi cửa sổ 24 giờ.`
          : d.reasonCode === 'ACCOUNT_CAP'
            ? `Tài khoản này đã dùng hết phần hạn mức tối đa dành cho 1 tài khoản trong 24 giờ gần nhất (giới hạn an toàn của MMS, không phải Google chặn). Tự chạy lại lúc ${full}, khi các lệnh cũ ra khỏi cửa sổ 24 giờ.`
            : `Đã dùng hết phần hạn mức Google Ads API app được phép dùng trong 24 giờ gần nhất (giới hạn an toàn của MMS, không phải Google chặn). Tự chạy lại lúc ${full}, khi các lệnh cũ ra khỏi cửa sổ 24 giờ.`;
      break;
    case 'ADS_QUOTA_DEFERRED':
      msg = d.reasonCode === 'LEDGER_LOST'
        ? `Sổ cái hạn mức Google Ads bị mất / khôi phục bản cũ — tạm ngừng gọi Google Ads tới ${full} (hết cửa sổ 24 giờ) để không gọi vượt hạn mức (quản trị có thể nhập số đã dùng đã xác minh).`
        : `Dự án Google Cloud chưa có số liệu đã dùng trong 24 giờ qua — tạm ngừng gọi Google Ads tới ${full} hoặc tới khi quản trị nhập số đã dùng đọc trong Google Cloud Console.`;
      break;
    default:
      msg = 'Sổ cái hạn mức Google Ads không dùng được — tạm ngừng gọi Google Ads. Báo kỹ thuật kiểm tra ổ lưu dữ liệu.';
  }
  return Object.assign(new GoogleError(msg, { code: d.code, fixUrl: d.code === 'ADS_QUOTA' || d.reasonCode === 'TIER_UNVERIFIED' ? FIX_API : null, raw: String(d.reason || '').slice(0, 200) }),
    { retryAt: at, retryAtIso: at ? new Date(at).toISOString() : null, retryAtVn: full, untilVn: vn, scope: d.scope || null, reasonCode: d.reasonCode || null, gate: true });
}
export const isAdsGateError = Q.isGateError;

// Gom lệnh đọc giống hệt nhau đang chạy cùng lúc trong 1 tiến trình (singleflight, không lưu đệm sau khi xong).
// Khoá gồm developer token, tài khoản OAuth, CID, login CID, URL (có phiên bản) và nguyên văn truy vấn. Không gom dữ liệu có thông tin cá nhân.
const inflightReads = new Map();
const NO_SHARE = /\bFROM\s+(click_view|lead_form_submission_data|local_services_lead|call_view)\b/i;
function readKey(url, body, headers, tokenKey) {
  return crypto.createHash('sha256').update(JSON.stringify([tokenKey, Q.credKeyOf(config.google.clientId, config.google.refreshToken), url, headers['login-customer-id'] || '', body ?? null])).digest('hex');
}

async function gfetch(url, body, extraHeaders = {}, method, retried = false) {
  if (isAds(url)) return adsFetch(url, body, extraHeaders, method, { versionRetried: retried });
  const m0 = method || (body === undefined ? 'GET' : 'POST'), readOnly = READ_ONLY(url, m0);
  let res, text;
  for (let attempt = 0; ; attempt++) {
    const more = attempt < retryDelays.length;
    try {
      res = await netFetch(url, {
        method: m0,
        headers: { authorization: `Bearer ${await accessToken()}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...extraHeaders },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      text = await res.text();
    } catch (e) {
      if (more && readOnly && e?.code === 'NETWORK') { await sleep(retryWait(null, attempt)); continue; }
      throw e;
    }
    const busy = res.status === 429 || (res.status === 400 && /RESOURCE_EXHAUSTED/.test(text) && !/quota.*(day|daily)|DAILY/i.test(text));
    const transient = [500, 502, 503, 504].includes(res.status);
    if (more && (busy || (transient && readOnly))) { await sleep(retryWait(res, attempt)); continue; }
    break;
  }
  let j; try { j = JSON.parse(text); } catch { j = text; }
  if (!res.ok) {
    const ge = friendly(res.status, j, text, url), er = Array.isArray(j) ? j[0]?.error : j?.error;
    throw Object.assign(ge, { details: Array.isArray(er?.details) ? er.details : null, status: res.status });
  }
  return j;
}

// Đường DUY NHẤT tới Google Ads API. Ảnh chụp danh tính (token, CID, khách hàng, mục đích) lấy TRƯỚC mọi await.
async function adsFetch(url, body, extraHeaders = {}, method, opts = {}) {
  const m0 = method || (body === undefined ? 'GET' : 'POST');
  const devToken = extraHeaders['developer-token'] ?? config.ads.developerToken;
  const tokenKey = adsQuotaKey(devToken), legacyKey = devTokenKey(devToken);
  const ctx = Q.currentPurpose();
  const op = Q.isAdsRead(url, m0) ? 'read' : 'write';
  const base = {
    tokenKey, legacyKey, cid: /\/customers\/(\d+)/.exec(url)?.[1] || null, tenant: tenantStore.getStore()?.id ?? 0, op,
    bucket: opts.bucket || Q.bucketFor({ op, url, body, ctx }), kind: opts.kind || Q.adsKind(url, body), ops: Q.estimateOps(url, body),
    service: Q.serviceOf(url), interactive: !!ctx?.interactive, acct: ctx?.acct === 'agency' ? 'agency' : null, soft: op === 'read' && !!ctx?.soft,
  };
  if (op === 'read' && !opts.noShare && !(typeof body?.query === 'string' && NO_SHARE.test(body.query))) {
    const key = readKey(url, body, extraHeaders, `${tokenKey}|${legacyKey}`); // khác developer token (dù chung dự án GCP) → không gom
    const cur = inflightReads.get(key);
    if (cur) { adsGovernor().countCacheHit(base); return structuredClone(await cur); }
    const p = adsSend(url, body, extraHeaders, m0, base, opts);
    inflightReads.set(key, p);
    try { return structuredClone(await p); } finally { if (inflightReads.get(key) === p) inflightReads.delete(key); }
  }
  return adsSend(url, body, extraHeaders, m0, base, opts);
}

async function adsSend(url, body, extraHeaders, m0, base, opts) {
  const gov = adsGovernor();
  const readOnly = READ_ONLY(url, m0);
  const payload = body === undefined ? undefined : JSON.stringify(body);
  let res, text;
  for (let attempt = 0; ; attempt++) {
    const more = !opts.noRetry && attempt < retryDelays.length;
    const bearer = await accessToken(); // lấy token OAuth TRƯỚC cổng cuối, để giữa cấp vé và gửi không có chờ mạng nào khác
    let lease;
    try { lease = await gov.acquire({ ...base, attempt }, { signal: opts.signal }); }
    catch (d) { if (d?.deny) throw gateError(d); throw d; }
    try {
      res = await netFetch(url, { method: m0, headers: { authorization: `Bearer ${bearer}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...extraHeaders }, body: payload });
      try { text = await res.text(); }
      catch (e) { throw new GoogleError(`Máy chủ Google không phản hồi (${ADS_HOST}). Thử lại sau ít phút.`, { code: 'NETWORK', raw: e.message }); }
    } catch (e) {
      gov.complete(lease, { outcome: 'unknown' }); // có thể đã tới Google → giữ nguyên số đã ghi nợ, không hoàn
      if (more && readOnly && e?.code === 'NETWORK') { await sleep(retryWait(null, attempt)); continue; }
      throw e;
    }
    const qf = res.ok ? null : Q.parseQuotaFailure(res.status, text, res.headers, { url });
    if (qf && qf.type !== 'too_large') {
      gov.complete(lease, { outcome: 'quota', status: res.status });
      const now = Date.now();
      const scope = qf.scope === 'cid' && base.cid ? `cid:${base.cid}` : qf.scope === 'service' && qf.service ? `svc:${qf.service}` : 'token';
      if (qf.type === 'daily' || qf.type === 'quota') {
        // Cửa sổ trượt 24 giờ: KHÔNG chờ tới 0h PT. Google nói chờ bao lâu thì chờ đúng vậy; không nói → chờ dailyNoHintMs (mặc định 60 phút) rồi 1 lệnh đọc thăm dò
        const until = now + (qf.retryMs ?? (qf.type === 'daily' ? gov.policy?.dailyNoHintMs ?? 3600_000 : 0));
        const r = gov.recordBlock({ tokenKey: base.tokenKey, scope, untilMs: until, reasonCode: qf.reasonCode, reason: qf.reason, daily: qf.type === 'daily', needsProbe: true });
        if (r.transition) {
          console.error(`[google-ads] Google báo hết hạn mức (${qf.reasonCode}, phạm vi ${scope}) — ngừng gọi tới ${vnClock(r.until)} giờ VN`);
          try { quotaListener(adsGovernor().status(base.tokenKey)); } catch { /* */ }
        }
        throw gateError({ code: 'ADS_QUOTA', reasonCode: qf.reasonCode, scope, retryAt: r.until, reason: qf.reason });
      }
      // Giới hạn ngắn / không rõ: ghi thời gian chờ chung (mọi tiến trình cùng chờ), rồi thử lại qua cổng nếu còn lượt.
      // Lệnh ghi bị 429 = Google từ chối trước khi áp dụng → được thử lại như chính sách cũ.
      const hint = retryWait(res, attempt);
      const wait = Math.max(qf.retryMs ?? 0, hint) + (hint > 0 ? Math.floor(Math.random() * Math.min(1000, hint / 4)) : 0);
      const cool = gov.recordBlock({ tokenKey: base.tokenKey, scope, untilMs: now + wait, reasonCode: qf.retryMs != null ? 'SHORT_RETRY' : 'RATE_UNKNOWN', reason: qf.reason, needsProbe: false });
      if (more) continue;
      throw gateError({ code: 'ADS_RATE_LIMIT', reasonCode: 'GOOGLE_RATE', scope, retryAt: cool.until || now + wait, reason: qf.reason });
    }
    const transient = [500, 502, 503, 504].includes(res.status);
    const reachable = res.status < 500 && res.status !== 401 && res.status !== 403;
    gov.complete(lease, { outcome: res.ok ? 'success' : 'failure', status: res.status, reachable });
    if (more && transient && readOnly) { await sleep(retryWait(res, attempt)); continue; }
    break;
  }
  let j; try { j = JSON.parse(text); } catch { j = text; }
  if (!res.ok) {
    // Phiên bản Google Ads API đã bị Google ngừng → dò có giới hạn (qua cổng) rồi thử lại 1 lần
    const m = /^https:\/\/googleads\.googleapis\.com\/(v\d+)\//.exec(url);
    if (m && !opts.versionRetried && (res.status === 404 || /UNSUPPORTED_VERSION|version.*(deprecated|sunset|no longer)/i.test(text))) {
      const v = await detectAdsVersion();
      if (v && v !== m[1]) return adsFetch(url.replace(`/${m[1]}/`, `/${v}/`), body, extraHeaders, m0, { ...opts, versionRetried: true });
      if (res.status === 404) throw Object.assign(new GoogleError(`Phiên bản Google Ads API ${m[1]} không còn hoạt động và không dò được bản mới. Báo kỹ thuật cập nhật.`, { code: 'ADS_VERSION', raw: text.slice(0, 300) }), { status: 404 });
    }
    // Giữ chi tiết lỗi của Google (vị trí từng lỗi trong lệnh) để ánh xạ về đúng mục trên biểu mẫu
    const ge = friendly(res.status, j, text, url), er = Array.isArray(j) ? j[0]?.error : j?.error;
    throw Object.assign(ge, { details: Array.isArray(er?.details) ? er.details : null, status: res.status });
  }
  return j;
}

// Lỗi "phụ" được phép bỏ qua (cột / tính năng không có ở tài khoản này). Lỗi cổng hạn mức, mất mạng, đăng nhập, máy chủ Google
// thì KHÔNG được biến thành [] / null — phải báo lên để không ghi đè dữ liệu cũ bằng dữ liệu rỗng.
const HARD = new Set(['ADS_QUOTA', 'ADS_RATE_LIMIT', 'ADS_QUOTA_BUDGET', 'ADS_QUOTA_DEFERRED', 'ADS_QUOTA_STORE_UNAVAILABLE', 'NETWORK', 'REAUTH', 'BAD_CLIENT', 'DEV_TOKEN_INVALID', 'DEV_TOKEN_TEST', 'API_DISABLED', 'ADS_VERSION']);
export const isHardAdsError = (e) => !!e && (HARD.has(e.code) || (Number(e.status) >= 500));
export const soft = (fallback) => (e) => { if (isHardAdsError(e)) throw e; return typeof fallback === 'function' ? fallback(e) : fallback; };

// ---------- Tự dò phiên bản Google Ads API (có giới hạn) ----------
// Tối đa 3 bản ứng viên, gửi LẦN LƯỢT qua cổng hạn mức; chỉ 2xx mới tính là bản dùng được (429 / 401 / 403 / 5xx không phải);
// 1 lần dò / token / 10 phút dùng chung mọi tiến trình; đang bị ngắt hạn mức thì không dò.
let versionListener = () => {};
export function onAdsVersionDetected(fn) { versionListener = fn; }
let detecting = null;
export function detectAdsVersion() {
  if (!detecting) {
    detecting = (async () => {
      const gov = adsGovernor(), tk = adsQuotaKey();
      const job = `version_probe:${tk}`;
      if (!gov.tryJob(job, { leaseMs: 120_000, minIntervalMs: 10 * 60_000 })) return null;
      let found = null;
      try {
        const cur = config.ads.apiVersion, n = Number(String(cur).slice(1)) || 20;
        const cands = [...new Set([DEFAULT_ADS_VERSION, `v${n + 1}`, `v${n + 2}`])].filter((v) => v !== cur).slice(0, 3);
        for (const v of cands) {
          try {
            await adsFetch(`https://${ADS_HOST}/${v}/customers:listAccessibleCustomers`, undefined, { 'developer-token': config.ads.developerToken }, 'GET',
              { bucket: 'P3', kind: 'version_probe', versionRetried: true, noRetry: true, noShare: true });
            found = v; break;
          } catch (e) { if (e?.status === 404) continue; break; } // lỗi khác (hạn mức, đăng nhập, máy chủ) → dừng, không coi là thành công
        }
      } finally { try { gov.finishJob(job, { ok: !!found }); } catch { /* */ } }
      if (found && found !== config.ads.apiVersion) {
        console.log(`[google-ads] Đổi phiên bản API ${config.ads.apiVersion} → ${found}`);
        config.ads.apiVersion = found;
        versionListener(found);
      }
      return found;
    })().finally(() => { detecting = null; });
  }
  return detecting;
}

// ---------------- Google Ads ----------------
const ADS_ROOT = () => `https://googleads.googleapis.com/${config.ads.apiVersion}`;
const adsBase = (cid = config.ads.customerId) => `${ADS_ROOT()}/customers/${cid}`;
const adsHeaders = (login = config.ads.loginCustomerId) => ({
  'developer-token': config.ads.developerToken,
  ...(login ? { 'login-customer-id': login } : {}),
});

export async function adsQuery(gaql, { customerId, loginCustomerId } = {}) {
  const cid = customerId || config.ads.customerId;
  const login = customerId ? loginCustomerId : config.ads.loginCustomerId;
  const chunks = await gfetch(`${adsBase(cid)}/googleAds:searchStream`, { query: gaql }, adsHeaders(login));
  return chunks.flatMap((c) => c.results || []);
}

export async function fetchAdsDaily(from, to) {
  const rows = await adsQuery(`
    SELECT segments.date, campaign.id, campaign.name, campaign.status,
           campaign.advertising_channel_type, campaign_budget.amount_micros,
           metrics.impressions, metrics.clicks, metrics.cost_micros,
           metrics.conversions, metrics.conversions_value, metrics.invalid_clicks
    FROM campaign
    WHERE segments.date BETWEEN '${from}' AND '${to}' AND campaign.status != 'REMOVED'`);
  return rows.map((r) => ({
    date: r.segments.date,
    campaign_id: String(r.campaign.id),
    campaign_name: r.campaign.name,
    channel: r.campaign.advertisingChannelType,
    status: r.campaign.status,
    impressions: Number(r.metrics.impressions || 0),
    clicks: Number(r.metrics.clicks || 0),
    cost: Number(r.metrics.costMicros || 0) / 1e6,
    conversions: Number(r.metrics.conversions || 0),
    conv_value: Number(r.metrics.conversionsValue || 0),
    invalid_clicks: Number(r.metrics.invalidClicks || 0),
    budget: Number(r.campaignBudget?.amountMicros || 0) / 1e6,
  }));
}

// 68. Chi phí / click / chuyển đổi theo thiết bị (máy tính, điện thoại, máy tính bảng) mỗi chiến dịch mỗi ngày
// F1.5 Tiền Google hoàn lại vì click không hợp lệ: đọc từ hoá đơn (chỉ có khi tài khoản thanh toán bằng hoá đơn hàng tháng).
// Trả [{ invoiceId, issued: 'YYYY-MM', month: 'YYYY-MM' (tháng phát sinh click), amount (VND, số dương) }].
// Tài khoản trả bằng thẻ / nạp tiền không có hoá đơn → Google báo lỗi → trả null (người dùng nhập tay).
const MONTHS = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];
export async function fetchInvoiceCredits(months = 3, now = Date.now()) {
  let setups;
  try { setups = await adsQuery("SELECT billing_setup.id FROM billing_setup WHERE billing_setup.status = 'APPROVED'"); } catch (e) { soft(null)(e); return null; }
  if (!setups.length) return null;
  const out = [], ym = (y, m) => `${y}-${String(m).padStart(2, '0')}`;
  const mIdx = (x) => (typeof x === 'number' ? x : MONTHS.indexOf(String(x)) + 1);
  for (const st of setups) {
    const bs = `customers/${config.ads.customerId}/billingSetups/${st.billingSetup.id}`;
    for (let k = 0; k < months; k++) {
      const d = new Date(now); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - k);
      const y = d.getUTCFullYear(), m = d.getUTCMonth() + 1;
      let res;
      try { res = await gfetch(`${adsBase()}/invoices?billingSetup=${encodeURIComponent(bs)}&issueYear=${y}&issueMonth=${MONTHS[m - 1]}`, undefined, adsHeaders()); }
      catch (e) { soft(null)(e); if (k === 0) return null; continue; } // không có hoá đơn hàng tháng
      for (const inv of res?.invoices || []) {
        const sums = inv.invalidActivitySummaries || [];
        if (sums.length) for (const x of sums) {
          const amt = Math.abs(Number(x.amountMicros || 0)) / 1e6;
          if (amt > 0) out.push({ invoiceId: String(inv.id || ''), issued: ym(y, m), month: x.originalYear && x.originalMonthOfYear ? ym(x.originalYear, mIdx(x.originalMonthOfYear)) : ym(y, m), amount: Math.round(amt) });
        } else {
          // Bản API cũ: số tiền nằm trong tóm tắt theo ngân sách / tài khoản
          const amt = [...(inv.accountSummaries || []), ...(inv.accountBudgetSummaries || [])].reduce((a, x) => a + Math.abs(Number(x.invalidActivityAmountMicros || x.totalInvalidActivityAmountMicros || 0)), 0) / 1e6;
          if (amt > 0) out.push({ invoiceId: String(inv.id || ''), issued: ym(y, m), month: ym(y, m), amount: Math.round(amt) });
        }
      }
    }
  }
  return out;
}

export async function fetchAdsDevice(from, to) {
  const rows = await adsQuery(`
    SELECT segments.date, segments.device, campaign.id, campaign.name,
           metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions
    FROM campaign
    WHERE segments.date BETWEEN '${from}' AND '${to}' AND campaign.status != 'REMOVED' AND metrics.impressions > 0`);
  return rows.map((r) => ({ date: r.segments.date, device: r.segments.device, campaign_id: String(r.campaign.id), campaign_name: r.campaign.name,
    impressions: Number(r.metrics.impressions || 0), clicks: Number(r.metrics.clicks || 0), cost: Number(r.metrics.costMicros || 0) / 1e6, conversions: Number(r.metrics.conversions || 0) }));
}

// ---------- Dữ liệu sâu Google Ads (deepads.js) ----------
const M = (r) => ({ impressions: Number(r.metrics?.impressions || 0), clicks: Number(r.metrics?.clicks || 0), cost: Number(r.metrics?.costMicros || 0) / 1e6,
  conversions: Number(r.metrics?.conversions || 0), conv_value: Number(r.metrics?.conversionsValue || 0) });
const MSEL = 'metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.conversions_value';
// Giờ trong ngày do Google báo (không ước tính): mỗi ngày × giờ × chiến dịch
export async function fetchAdsHourly(from, to) {
  const rows = await adsQuery(`SELECT segments.date, segments.hour, campaign.id, campaign.name, ${MSEL}
    FROM campaign WHERE segments.date BETWEEN '${from}' AND '${to}' AND campaign.status != 'REMOVED' AND metrics.impressions > 0`);
  return rows.map((r) => ({ date: r.segments.date, campaign_id: String(r.campaign.id), campaign_name: r.campaign.name, dim: 'hour', key: String(r.segments.hour ?? ''), ...M(r) }));
}
// Độ tuổi / giới tính (Search, Hiển thị, Video; PMax không có)
const AGE = { AGE_RANGE_18_24: '18–24', AGE_RANGE_25_34: '25–34', AGE_RANGE_35_44: '35–44', AGE_RANGE_45_54: '45–54', AGE_RANGE_55_64: '55–64', AGE_RANGE_65_UP: '65+', AGE_RANGE_UNDETERMINED: 'Chưa xác định' };
const GENDER = { MALE: 'Nam', FEMALE: 'Nữ', UNDETERMINED: 'Chưa xác định' };
export async function fetchAdsDemographics(from, to) {
  const w = `segments.date BETWEEN '${from}' AND '${to}' AND campaign.status != 'REMOVED' AND metrics.impressions > 0`;
  const age = await adsQuery(`SELECT segments.date, campaign.id, campaign.name, ad_group_criterion.age_range.type, ${MSEL} FROM age_range_view WHERE ${w}`);
  const gen = await adsQuery(`SELECT segments.date, campaign.id, campaign.name, ad_group_criterion.gender.type, ${MSEL} FROM gender_view WHERE ${w}`);
  return [
    ...age.map((r) => ({ date: r.segments.date, campaign_id: String(r.campaign.id), campaign_name: r.campaign.name, dim: 'age', key: AGE[r.adGroupCriterion?.ageRange?.type] || 'Chưa xác định', ...M(r) })),
    ...gen.map((r) => ({ date: r.segments.date, campaign_id: String(r.campaign.id), campaign_name: r.campaign.name, dim: 'gender', key: GENDER[r.adGroupCriterion?.gender?.type] || 'Chưa xác định', ...M(r) })),
  ];
}
async function geoNames(ids) {
  const names = new Map(), list = [...new Set(ids.filter(Boolean))].slice(0, 1000);
  for (let i = 0; i < list.length; i += 200) {
    const part = list.slice(i, i + 200).map((x) => `'${String(x).replace(/'/g, '')}'`).join(',');
    for (const r of await adsQuery(`SELECT geo_target_constant.resource_name, geo_target_constant.canonical_name, geo_target_constant.name FROM geo_target_constant
      WHERE geo_target_constant.resource_name IN (${part})`)) names.set(r.geoTargetConstant.resourceName, r.geoTargetConstant.name || r.geoTargetConstant.canonicalName);
  }
  return names;
}
// Vị trí THẬT của người bấm (user_location_view): trong vùng nhắm hay ngoài vùng (do "Quan tâm tới vị trí")
export async function fetchAdsUserLocations(from, to) {
  const q = (seg) => adsQuery(`SELECT segments.date, campaign.id, campaign.name, user_location_view.targeting_location, user_location_view.country_criterion_id${seg ? ', segments.geo_target_province' : ''}, ${MSEL}
    FROM user_location_view WHERE segments.date BETWEEN '${from}' AND '${to}' AND metrics.impressions > 0`);
  let rows, byProv = true;
  try { rows = await q(true); } catch (e) { soft(null)(e); rows = await q(false); byProv = false; }
  const geoOf = (r) => (byProv && r.segments?.geoTargetProvince) || `geoTargetConstants/${r.userLocationView?.countryCriterionId || ''}`;
  const names = await geoNames(rows.map(geoOf));
  return rows.map((r) => ({ date: r.segments.date, campaign_id: String(r.campaign.id), campaign_name: r.campaign.name,
    dim: r.userLocationView?.targetingLocation ? 'loc_in' : 'loc_out', key: names.get(geoOf(r)) || geoOf(r).split('/').pop() || 'Không rõ', ...M(r) }));
}
// Cuộc gọi từ quảng cáo / tiện ích gọi (cần bật "Báo cáo cuộc gọi" trong Google Ads). Google không trả số của khách.
export async function fetchAdsCalls(from) {
  const rows = await adsQuery(`SELECT call_view.resource_name, call_view.start_call_date_time, call_view.end_call_date_time, call_view.call_duration_seconds, call_view.call_status,
      call_view.type, call_view.caller_area_code, call_view.caller_country_code, call_view.call_tracking_display_location, campaign.id, campaign.name
    FROM call_view WHERE call_view.start_call_date_time >= '${from} 00:00:00'`);
  return rows.map((r) => ({ id: String(r.callView.resourceName).split('/').pop(), started: r.callView.startCallDateTime || '', ended: r.callView.endCallDateTime || '',
    duration: Number(r.callView.callDurationSeconds || 0), status: r.callView.callStatus || '', type: r.callView.type || '', area: r.callView.callerAreaCode || '',
    country: r.callView.callerCountryCode || '', display: r.callView.callTrackingDisplayLocation || '', campaign_id: String(r.campaign?.id || ''), campaign_name: r.campaign?.name || '' }));
}
// Mục tiêu chuyển đổi Google dùng để đặt giá thầu (cấp tài khoản + từng chiến dịch)
export async function fetchConversionGoals() {
  const acct = await adsQuery('SELECT customer_conversion_goal.category, customer_conversion_goal.origin, customer_conversion_goal.biddable FROM customer_conversion_goal');
  let camp = [];
  try { camp = await adsQuery(`SELECT campaign.id, campaign.name, campaign_conversion_goal.category, campaign_conversion_goal.origin, campaign_conversion_goal.biddable
    FROM campaign_conversion_goal WHERE campaign.status = 'ENABLED'`); } catch (e) { soft(null)(e); /* bản API cũ */ }
  return { account: acct.map((r) => ({ category: r.customerConversionGoal.category, origin: r.customerConversionGoal.origin, biddable: !!r.customerConversionGoal.biddable })),
    campaigns: camp.map((r) => ({ campaign_id: String(r.campaign.id), campaign_name: r.campaign.name, category: r.campaignConversionGoal.category, origin: r.campaignConversionGoal.origin, biddable: !!r.campaignConversionGoal.biddable })) };
}
// Giả lập của Google: đổi ngân sách / CPA mục tiêu thì được bao nhiêu click, chuyển đổi
export async function fetchCampaignSimulations() {
  const rows = await adsQuery(`SELECT campaign_simulation.campaign_id, campaign_simulation.type, campaign_simulation.modification_method, campaign_simulation.start_date, campaign_simulation.end_date,
      campaign_simulation.budget_point_list.points, campaign_simulation.target_cpa_point_list.points
    FROM campaign_simulation WHERE campaign_simulation.type IN ('BUDGET', 'TARGET_CPA')`);
  const num = (v) => Number(v || 0);
  return rows.map((r) => {
    const s = r.campaignSimulation || {}, pts = s.budgetPointList?.points || s.targetCpaPointList?.points || [];
    // Loại theo danh sách điểm (số thật cho thấy type có thể lệch với danh sách điểm trả về)
    const type = s.targetCpaPointList?.points?.length ? 'TARGET_CPA' : s.budgetPointList?.points?.length ? 'BUDGET' : s.type;
    return { campaign_id: String(s.campaignId || ''), type, method: s.modificationMethod, start: s.startDate, end: s.endDate,
      points: pts.map((p) => ({ budget: p.budgetAmountMicros != null ? num(p.budgetAmountMicros) / 1e6 : p.requiredBudgetAmountMicros != null ? num(p.requiredBudgetAmountMicros) / 1e6 : null,
        target_cpa: p.targetCpaMicros != null ? num(p.targetCpaMicros) / 1e6 : null, cost: num(p.costMicros) / 1e6, clicks: num(p.clicks), impressions: num(p.impressions),
        conversions: num(p.biddableConversions), conv_value: num(p.biddableConversionsValue) })) };
  }).filter((x) => x.campaign_id && x.points.length && inScope(x.campaign_id));
}

// ---------- Google Ads bổ sung (adsmore.js): tệp đối tượng, trang đích, quảng cáo × tự nhiên, Display / YouTube, Lead Form ----------
const mm = (m = {}) => ({ impressions: Number(m.impressions || 0), clicks: Number(m.clicks || 0), cost: Number(m.costMicros || 0) / 1e6, conversions: Number(m.conversions || 0), conv_value: Number(m.conversionsValue || 0) });
const BASE_M = 'metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.conversions_value';
// Hiệu quả từng tệp đối tượng (remarketing, in-market, tệp khách hàng…) gắn ở cấp chiến dịch và nhóm quảng cáo
export async function fetchAudiencePerf(from, to) {
  const W = `segments.date BETWEEN '${from}' AND '${to}' AND metrics.impressions > 0`;
  const camp = await adsQuery(`SELECT campaign.id, campaign.name, campaign_criterion.criterion_id, campaign_criterion.display_name, campaign_criterion.type, campaign_criterion.bid_modifier, ${BASE_M}
    FROM campaign_audience_view WHERE ${W}`);
  const ag = await adsQuery(`SELECT campaign.id, campaign.name, ad_group.name, ad_group_criterion.criterion_id, ad_group_criterion.display_name, ad_group_criterion.type, ad_group_criterion.bid_modifier, ${BASE_M}
    FROM ad_group_audience_view WHERE ${W}`);
  const out = [
    ...camp.map((r) => ({ level: 'campaign', campaign_id: String(r.campaign.id), campaign: r.campaign.name, ad_group: '', id: String(r.campaignCriterion.criterionId), name: r.campaignCriterion.displayName || '',
      type: r.campaignCriterion.type || '', bid_modifier: r.campaignCriterion.bidModifier ?? null, ...mm(r.metrics) })),
    ...ag.map((r) => ({ level: 'ad_group', campaign_id: String(r.campaign.id), campaign: r.campaign.name, ad_group: r.adGroup?.name || '', id: String(r.adGroupCriterion.criterionId), name: r.adGroupCriterion.displayName || '',
      type: r.adGroupCriterion.type || '', bid_modifier: r.adGroupCriterion.bidModifier ?? null, ...mm(r.metrics) })),
  ].filter((x) => inScope(x.campaign_id));
  // Tên dạng "uservertical::92800" / "userinterest::…" → tra tên sở thích (user_interest)
  const ids = [...new Set(out.map((x) => /::(\d+)$/.exec(x.name)?.[1]).filter(Boolean))].slice(0, 500);
  if (ids.length) {
    try {
      const names = new Map((await adsQuery(`SELECT user_interest.user_interest_id, user_interest.name FROM user_interest WHERE user_interest.user_interest_id IN (${ids.join(',')})`))
        .map((r) => [String(r.userInterest.userInterestId), r.userInterest.name]));
      for (const x of out) { const id = /::(\d+)$/.exec(x.name)?.[1]; if (id && names.get(id)) x.name = names.get(id); }
    } catch (e) { soft(null)(e); /* giữ tên gốc */ }
  }
  return out;
}
// Trang đích theo Google Ads: chi phí, chuyển đổi, điểm tốc độ trang trên di động, % click thân thiện di động
export async function fetchAdsLandingPages(from, to) {
  const rows = await adsQuery(`SELECT landing_page_view.unexpanded_final_url, ${BASE_M}, metrics.speed_score, metrics.mobile_friendly_clicks_percentage
    FROM landing_page_view WHERE segments.date BETWEEN '${from}' AND '${to}' AND metrics.impressions > 0 ORDER BY metrics.cost_micros DESC LIMIT 1000`);
  return rows.map((r) => ({ url: r.landingPageView.unexpandedFinalUrl || '', ...mm(r.metrics), speed: r.metrics.speedScore == null ? null : Number(r.metrics.speedScore),
    mobile_friendly: r.metrics.mobileFriendlyClicksPercentage == null ? null : Number(r.metrics.mobileFriendlyClicksPercentage) }));
}
// Từ khóa có cả quảng cáo và kết quả tự nhiên (cần liên kết Search Console với Google Ads)
export async function fetchPaidOrganic(from, to) {
  const rows = await adsQuery(`SELECT paid_organic_search_term_view.search_term, metrics.impressions, metrics.clicks, metrics.organic_impressions, metrics.organic_clicks,
      metrics.organic_queries, metrics.combined_clicks, metrics.combined_queries
    FROM paid_organic_search_term_view WHERE segments.date BETWEEN '${from}' AND '${to}' ORDER BY metrics.combined_clicks DESC LIMIT 2000`);
  const by = new Map();
  for (const r of rows) {
    const t = r.paidOrganicSearchTermView.searchTerm || '', m = r.metrics || {}, x = by.get(t) || { term: t, ad_impressions: 0, ad_clicks: 0, organic_impressions: 0, organic_clicks: 0, queries: 0, combined_clicks: 0 };
    x.ad_impressions += Number(m.impressions || 0); x.ad_clicks += Number(m.clicks || 0); x.organic_impressions += Number(m.organicImpressions || 0); x.organic_clicks += Number(m.organicClicks || 0);
    x.queries = Math.max(x.queries, Number(m.combinedQueries || m.organicQueries || 0)); x.combined_clicks += Number(m.combinedClicks || 0);
    by.set(t, x);
  }
  return [...by.values()];
}
// Display / YouTube: từ khóa hiển thị, chủ đề, video
export async function fetchDisplayTargets(from, to) {
  const W = `segments.date BETWEEN '${from}' AND '${to}' AND metrics.impressions > 0`, out = { keywords: [], topics: [], videos: [] }, err = [];
  const run = async (k, fn) => { try { out[k] = await fn(); } catch (e) { if (isHardAdsError(e)) throw e; err.push(`${k}: ${e.message}`); } };
  await run('keywords', async () => (await adsQuery(`SELECT campaign.id, campaign.name, ad_group_criterion.keyword.text, ${BASE_M} FROM display_keyword_view WHERE ${W} ORDER BY metrics.cost_micros DESC LIMIT 1000`))
    .filter((r) => inScope(r.campaign.id)).map((r) => ({ campaign: r.campaign.name, name: r.adGroupCriterion?.keyword?.text || '', ...mm(r.metrics) })));
  await run('topics', async () => (await adsQuery(`SELECT campaign.id, campaign.name, ad_group_criterion.topic.path, ${BASE_M} FROM topic_view WHERE ${W} ORDER BY metrics.cost_micros DESC LIMIT 1000`))
    .filter((r) => inScope(r.campaign.id)).map((r) => ({ campaign: r.campaign.name, name: (r.adGroupCriterion?.topic?.path || []).join(' › '), ...mm(r.metrics) })));
  await run('videos', async () => (await adsQuery(`SELECT campaign.id, campaign.name, video.id, video.title, video.duration_millis, ${BASE_M}, metrics.video_trueview_views, metrics.video_trueview_view_rate,
      metrics.video_quartile_p25_rate, metrics.video_quartile_p50_rate, metrics.video_quartile_p75_rate, metrics.video_quartile_p100_rate FROM video WHERE ${W} ORDER BY metrics.cost_micros DESC LIMIT 500`))
    .filter((r) => inScope(r.campaign.id)).map((r) => { const m = r.metrics || {}; return { campaign: r.campaign.name, id: r.video?.id || '', name: r.video?.title || '', duration_s: Math.round(Number(r.video?.durationMillis || 0) / 1000), ...mm(m),
      views: Number(m.videoTrueviewViews || 0), view_rate: m.videoTrueviewViewRate == null ? null : Number(m.videoTrueviewViewRate),
      p25: Number(m.videoQuartileP25Rate || 0), p50: Number(m.videoQuartileP50Rate || 0), p75: Number(m.videoQuartileP75Rate || 0), p100: Number(m.videoQuartileP100Rate || 0) }; }));
  if (err.length === 3) throw new Error(err.join(' · '));
  return { ...out, errors: err };
}
// Khách gửi Form khách hàng tiềm năng (Lead Form) ngay trên quảng cáo Google — có tên / SĐT / email khách
export async function fetchLeadForms(from) {
  const rows = await adsQuery(`SELECT lead_form_submission_data.id, lead_form_submission_data.campaign, lead_form_submission_data.gclid, lead_form_submission_data.submission_date_time,
      lead_form_submission_data.lead_form_submission_fields, lead_form_submission_data.custom_lead_form_submission_fields
    FROM lead_form_submission_data WHERE lead_form_submission_data.submission_date_time >= '${from} 00:00:00'`);
  return rows.map((r) => { const x = r.leadFormSubmissionData || {};
    return { id: String(x.id || ''), campaign_id: String(x.campaign || '').split('/').pop(), gclid: x.gclid || '', submitted: x.submissionDateTime || '',
      fields: (x.leadFormSubmissionFields || []).map((f) => ({ type: f.fieldType || '', value: f.fieldValue || '' })),
      custom: (x.customLeadFormSubmissionFields || []).map((f) => ({ question: f.questionText || '', value: f.fieldValue || '' })) }; })
    .filter((x) => x.id && (!x.campaign_id || inScope(x.campaign_id)));
}

// 📍 Chuyển đổi theo hành động chuyển đổi × chiến dịch × ngày — tách "Hành động tại địa phương" (Google Maps)
export async function fetchAdsConvDaily(from, to) {
  const rows = await adsQuery(`
    SELECT segments.date, campaign.id, campaign.name, segments.conversion_action, segments.conversion_action_name, segments.conversion_action_category,
           metrics.conversions, metrics.all_conversions
    FROM campaign WHERE segments.date BETWEEN '${from}' AND '${to}' AND campaign.status != 'REMOVED' AND metrics.all_conversions > 0`);
  return rows.map((r) => ({ date: r.segments.date, campaign_id: String(r.campaign.id), campaign_name: r.campaign.name,
    action_id: String(r.segments.conversionAction || '').split('/').pop(), action_name: r.segments.conversionActionName || '', category: r.segments.conversionActionCategory || '',
    conversions: Number(r.metrics.conversions || 0), all_conv: Number(r.metrics.allConversions || 0) }));
}
// 📍 Tài khoản đã liên kết Google Business Profile (tiện ích vị trí) chưa — thiếu thì quảng cáo không hiện trên Google Maps
export async function fetchLocationLink() {
  const rows = await adsQuery("SELECT asset_set.id, asset_set.type, asset_set.status FROM customer_asset_set WHERE asset_set.type IN ('LOCATION_SYNC', 'BUSINESS_PROFILE_DYNAMIC_LOCATION_GROUP') AND customer_asset_set.status = 'ENABLED'").catch(soft(null));
  return rows == null ? null : { linked: rows.length > 0, sets: rows.length };
}

// 64. Các hành động chuyển đổi + số chuyển đổi 30 ngày của từng hành động
export async function fetchConversionActions() {
  const acts = await adsQuery(`
    SELECT conversion_action.id, conversion_action.name, conversion_action.status, conversion_action.type, conversion_action.category,
           conversion_action.primary_for_goal, conversion_action.counting_type, conversion_action.click_through_lookback_window_days,
           conversion_action.include_in_conversions_metric, conversion_action.origin
    FROM conversion_action WHERE conversion_action.status != 'REMOVED'`);
  const stats = await adsQuery(`
    SELECT segments.conversion_action, metrics.all_conversions, metrics.conversions
    FROM customer WHERE segments.date DURING LAST_30_DAYS`).catch(soft([]));
  const by = new Map(stats.map((r) => [String(r.segments.conversionAction || '').split('/').pop(), r.metrics]));
  return acts.map((r) => { const c = r.conversionAction, m = by.get(String(c.id)) || {}; return { id: String(c.id), name: c.name, status: c.status, type: c.type, category: c.category,
    primary: c.primaryForGoal ? 1 : 0, counting: c.countingType, lookback: Number(c.clickThroughLookbackWindowDays || 0), in_conv: c.includeInConversionsMetric ? 1 : 0, origin: c.origin || '',
    all_conv: Number(m.allConversions || 0), conv: Number(m.conversions || 0) }; });
}

// Đổi 1 hành động chuyển đổi: primary = false → "Hành động phụ"; counting = 'ONE_PER_CLICK' → đếm "Một lần"
export async function updateConversionAction(id, { primary, counting } = {}) {
  const cid = config.ads.customerId, upd = { resourceName: `customers/${cid}/conversionActions/${id}` }, mask = [];
  if (primary != null) { upd.primaryForGoal = !!primary; mask.push('primary_for_goal'); }
  if (counting) { upd.countingType = counting; mask.push('counting_type'); }
  if (!mask.length) throw new Error('Không có gì để đổi');
  return gfetch(`${adsBase()}/conversionActions:mutate`, { operations: [{ update: upd, updateMask: mask.join(',') }] }, adsHeaders());
}

// 86. Cài đặt đo lường của tài khoản: tự gắn thẻ, Enhanced Conversions for Leads, điều khoản dữ liệu khách hàng
export async function fetchTrackingSettings() {
  // Cột ECL bị Google bỏ ở phiên bản API mới → hỏi riêng, lỗi thì để "chưa rõ" thay vì làm hỏng cả bước.
  const r = (await adsQuery(`SELECT customer.auto_tagging_enabled, customer.conversion_tracking_setting.accepted_customer_data_terms FROM customer`))[0]?.customer || {};
  const t = r.conversionTrackingSetting || {};
  let ecl = null;
  try {
    const e = (await adsQuery(`SELECT customer.conversion_tracking_setting.enhanced_conversions_for_leads_enabled FROM customer`))[0]?.customer?.conversionTrackingSetting || {};
    if (e.enhancedConversionsForLeadsEnabled != null) ecl = !!e.enhancedConversionsForLeadsEnabled;
  } catch (e) { soft(null)(e); /* Google không còn cho đọc cột này */ }
  return { autoTagging: !!r.autoTaggingEnabled, ecl, terms: t.acceptedCustomerDataTerms == null ? null : !!t.acceptedCustomerDataTerms };
}

// Mẫu theo dõi (tracking template): cấp tài khoản + chiến dịch / nhóm quảng cáo có mẫu riêng (mẫu cấp thấp hơn GHI ĐÈ mẫu tài khoản)
export async function fetchTrackingTemplates() {
  const c = (await adsQuery('SELECT customer.tracking_url_template FROM customer'))[0]?.customer || {};
  const camps = (await adsQuery("SELECT campaign.id, campaign.name, campaign.tracking_url_template FROM campaign WHERE campaign.status != 'REMOVED'"))
    .map((r) => r.campaign || {}).filter((x) => x.trackingUrlTemplate).map((x) => ({ id: String(x.id), name: x.name, template: x.trackingUrlTemplate }));
  const groups = (await adsQuery("SELECT ad_group.id, ad_group.name, campaign.name, ad_group.tracking_url_template FROM ad_group WHERE ad_group.status != 'REMOVED' AND campaign.status != 'REMOVED'"))
    .filter((r) => r.adGroup?.trackingUrlTemplate).map((r) => ({ id: String(r.adGroup.id), name: r.adGroup.name, campaign: r.campaign?.name || '', template: r.adGroup.trackingUrlTemplate }));
  return { account: c.trackingUrlTemplate || '', campaigns: camps, adGroups: groups };
}
// Đặt mẫu theo dõi cấp tài khoản ('' = gỡ)
export async function setAccountTrackingTemplate(template, before = '') {
  return logged({ kind: 'tracking_template', before: { template: before }, after: { template } }, async () => {
    await gfetch(`${adsBase()}:mutate`, {
      operation: { update: { resourceName: `customers/${config.ads.customerId}`, trackingUrlTemplate: template }, updateMask: 'tracking_url_template' },
    }, adsHeaders());
    return { ok: true, message: template ? 'Đã đặt mẫu theo dõi cấp tài khoản (Google Ads API)' : 'Đã gỡ mẫu theo dõi cấp tài khoản (Google Ads API)' };
  });
}

// 84. Nhu cầu tìm kiếm theo tháng (Keyword Planner, Việt Nam, tiếng Việt)
export async function fetchKeywordHistory(keywords) {
  const j = await gfetch(`${adsBase()}:generateKeywordHistoricalMetrics`, { keywords: keywords.slice(0, 20), keywordPlanNetwork: 'GOOGLE_SEARCH',
    geoTargetConstants: ['geoTargetConstants/2704'], language: 'languageConstants/1040' }, adsHeaders());
  return (j.results || []).map((r) => ({ keyword: r.text, monthly: (r.keywordMetrics?.monthlySearchVolumes || []).map((m) => ({ year: Number(m.year), month: m.month, searches: Number(m.monthlySearches || 0) })) }));
}

// Loại trừ IP chỉ áp dụng cho campaign Search / Display / Video (Google giới hạn 500 IP mỗi campaign).
const IP_EXCLUDABLE = ['SEARCH', 'DISPLAY', 'VIDEO'];

export async function excludeIpInAds(ip) {
  ip = normalizeIp(ip);
  if (!validIpOrCidr(ip)) throw new GoogleError(`IP / dải IP không hợp lệ: ${String(ip).slice(0, 60)}`, { code: 'BAD_IP' });
  const campaigns = await adsQuery(`
    SELECT campaign.resource_name, campaign.name, campaign.advertising_channel_type
    FROM campaign WHERE campaign.status = 'ENABLED'`);
  const targets = campaigns.filter((c) => IP_EXCLUDABLE.includes(c.campaign.advertisingChannelType) && (!ipScoped() || inScope(c.campaign.resourceName)));
  if (!targets.length) return { ok: false, message: 'Không có campaign Search/Display/Video đang chạy để chặn IP' + (ipScoped() ? ' trong các chiến dịch của dự án' : '') };

  const existing = await adsQuery(`
    SELECT campaign.resource_name, campaign_criterion.ip_block.ip_address
    FROM campaign_criterion WHERE campaign_criterion.type = 'IP_BLOCK'`);
  const has = new Set(existing.map((e) => `${e.campaign.resourceName}|${e.campaignCriterion.ipBlock?.ipAddress}`));
  const count = {};
  for (const e of existing) count[e.campaign.resourceName] = (count[e.campaign.resourceName] || 0) + 1;

  const ops = [];
  const skipped = [];
  for (const t of targets) {
    const rn = t.campaign.resourceName;
    if (has.has(`${rn}|${ip}`)) continue;
    if ((count[rn] || 0) >= 500) { skipped.push(`${t.campaign.name} (đã đủ 500 IP)`); continue; }
    ops.push({ create: { campaign: rn, negative: true, ipBlock: { ipAddress: ip } } });
  }
  if (ops.length) await gfetch(`${adsBase()}/campaignCriteria:mutate`, { operations: ops }, adsHeaders());
  return {
    ok: true,
    message: `Đã chặn ${ip} trên ${ops.length} campaign` + (skipped.length ? `; bỏ qua: ${skipped.join(', ')}` : ''),
  };
}

// Danh sách IP / dải IP đang bị loại trừ trên mọi chiến dịch (kể cả IP thêm tay hoặc do công cụ khác thêm)
export async function listIpBlocksInAds() {
  const rows = await adsQuery(`
    SELECT campaign.id, campaign.name, campaign.advertising_channel_type, campaign.status,
      campaign_criterion.criterion_id, campaign_criterion.ip_block.ip_address
    FROM campaign_criterion WHERE campaign_criterion.type = 'IP_BLOCK' AND campaign.status != 'REMOVED'`);
  return rows.map((r) => ({ campaign_id: String(r.campaign?.id ?? ''), campaign_name: r.campaign?.name || '', channel: r.campaign?.advertisingChannelType || '',
    status: r.campaign?.status || '', ip: r.campaignCriterion?.ipBlock?.ipAddress || '', criterion_id: String(r.campaignCriterion?.criterionId ?? '') }))
    .filter((x) => x.ip && x.campaign_id && x.criterion_id);
}

// Bỏ loại trừ IP: items = [{ campaign_id, criterion_id }] (cùng 1 IP) — 1 lần gọi, lỗi thì không gỡ cái nào
export async function removeIpBlocksInAds(items) {
  if (!items.length) return;
  const cid = config.ads.customerId;
  await gfetch(`${adsBase()}/campaignCriteria:mutate`, { operations: items.map((b) => ({ remove: `customers/${cid}/campaignCriteria/${b.campaign_id}~${b.criterion_id}` })) }, adsHeaders());
}

// Đẩy chuyển đổi website về Google Ads theo GCLID.
// Google đã khóa ConversionUploadService cho tài khoản mới ("New integrations … should use the Data Manager API"):
// thử cách cũ trước (tài khoản cũ vẫn chạy), gặp lỗi đó thì tự chuyển sang Data Manager API và nhớ lựa chọn.
const DM_NEEDED = /Data Manager API|limited to existing users/i;
const dmCustomers = new Set();
export function usesDataManager(cid = config.ads.customerId) { return dmCustomers.has(String(cid)); }
export function _resetDataManager() { dmCustomers.clear(); }

export async function uploadClickConversions(convs, action = config.ads.conversionAction, { kind = 'conv' } = {}) {
  const cid = String(config.ads.customerId);
  if (dmCustomers.has(cid)) return uploadViaDataManager(convs, action, kind);
  let res;
  try { res = await uploadLegacy(convs, action); } catch (e) {
    if (!DM_NEEDED.test(`${e.message} ${e.raw || ''}`)) throw e;
    dmCustomers.add(cid); return uploadViaDataManager(convs, action, kind);
  }
  if (DM_NEEDED.test(JSON.stringify(res.partialFailureError || ''))) { dmCustomers.add(cid); return uploadViaDataManager(convs, action, kind); }
  return res;
}

async function uploadLegacy(convs, action) {
  const fmt = (ms) => {
    // Định dạng yyyy-mm-dd hh:mm:ss+07:00 theo giờ Việt Nam
    const d = new Date(ms + 7 * 3600_000).toISOString().replace('T', ' ').slice(0, 19);
    return `${d}+07:00`;
  };
  const body = {
    partialFailure: true,
    conversions: convs.map((c) => ({
      // Mỗi chuyển đổi chỉ 1 mã click: gclid, hoặc gbraid / wbraid (click từ iPhone / ứng dụng)
      ...(c.gclid ? { gclid: c.gclid } : c.gbraid ? { gbraid: c.gbraid } : c.wbraid ? { wbraid: c.wbraid } : {}),
      // Enhanced Conversions for Leads: thêm email / SĐT đã băm SHA-256 → Google khớp được cả lead không có gclid
      // (không gửi kèm gbraid / wbraid — Google không nhận thông tin khách cho 2 loại mã này)
      ...(c.ids?.length && !(!c.gclid && (c.gbraid || c.wbraid)) ? { userIdentifiers: c.ids.map((x) => ({ ...x, userIdentifierSource: 'FIRST_PARTY' })) } : {}),
      conversionAction: action,
      conversionDateTime: fmt(c.created_at),
      conversionValue: c.value || 0,
      currencyCode: c.currency || 'VND',
    })),
  };
  return gfetch(`${adsBase()}:uploadClickConversions`, body, adsHeaders());
}

// Data Manager API (events:ingest). Lỗi kiểm tra dữ liệu làm hỏng CẢ lô → tách các dòng lỗi ra rồi gửi lại phần còn lại 1 lần.
// Trả về cùng dạng với cách cũ (partialFailureError…conversions[index]) để phần đồng bộ dùng chung.
export function dataManagerBody(convs, action, kind = 'conv') {
  const actionId = String(action || '').split('/').pop();
  const login = config.ads.loginCustomerId;
  const withIds = convs.some((c) => c.ids?.length);
  return {
    destinations: [{ operatingAccount: { accountType: 'GOOGLE_ADS', accountId: String(config.ads.customerId) },
      ...(login && String(login) !== String(config.ads.customerId) ? { loginAccount: { accountType: 'GOOGLE_ADS', accountId: String(login) } } : {}),
      productDestinationId: actionId }],
    ...(withIds ? { encoding: 'HEX', consent: { adUserData: 'CONSENT_GRANTED', adPersonalization: 'CONSENT_DENIED' } } : {}),
    events: convs.map((c) => ({
      ...(c.gclid ? { adIdentifiers: { gclid: c.gclid } } : c.gbraid ? { adIdentifiers: { gbraid: c.gbraid } } : c.wbraid ? { adIdentifiers: { wbraid: c.wbraid } } : {}),
      ...(c.ids?.length ? { userData: { userIdentifiers: c.ids.map((x) => (x.hashedEmail ? { emailAddress: x.hashedEmail } : { phoneNumber: x.hashedPhoneNumber })) } } : {}),
      eventTimestamp: new Date(c.created_at).toISOString(),
      eventSource: 'WEB',
      transactionId: `ag-${kind}-${c.id}`,
      conversionValue: c.value || 0,
      currency: c.currency || 'VND',
    })),
  };
}
const DM_URL = 'https://datamanager.googleapis.com/v1/events:ingest';
async function uploadViaDataManager(convs, action, kind) {
  const failed = new Map();
  const send = (list) => gfetch(DM_URL, dataManagerBody(list.map((i) => convs[i]), action, kind));
  let idx = convs.map((_, i) => i);
  for (let round = 0; round < 2 && idx.length; round++) {
    try { await send(idx); idx = []; break; } catch (e) {
      if (/insufficient.*scope|ACCESS_TOKEN_SCOPE_INSUFFICIENT/i.test(`${e.message} ${e.raw || ''}`)) {
        throw new GoogleError('Google bắt buộc đẩy chuyển đổi qua Data Manager API: vào Kết nối → bấm "Đăng nhập Google lại" để cấp thêm quyền Data Manager (và bật Data Manager API trong Google Cloud nếu được hỏi).', { code: 'NO_DM_SCOPE', raw: e.raw });
      }
      const bad = [...`${e.raw || ''} ${e.message}`.matchAll(/events\[(\d+)\]/g)].map((m) => idx[Number(m[1])]).filter((x) => x !== undefined);
      if (!bad.length || round === 1) { for (const i of idx) failed.set(i, e.message.slice(0, 300)); idx = []; break; }
      for (const i of new Set(bad)) failed.set(i, `Google từ chối dòng này: ${e.message.slice(0, 250)}`);
      idx = idx.filter((i) => !failed.has(i));
    }
  }
  return { via: 'datamanager', partialFailureError: failed.size ? { details: [{ errors: [...failed].map(([index, message]) => ({ message, location: { fieldPathElements: [{ fieldName: 'conversions', index }] } })) }] } : undefined };
}

// ---------------- GA4 ----------------
export async function fetchGa4Daily(from, to) {
  const j = await gfetch(`https://analyticsdata.googleapis.com/v1beta/properties/${config.ga4PropertyId}:runReport`, {
    dateRanges: [{ startDate: from, endDate: to }],
    dimensions: [{ name: 'date' }, { name: 'sessionDefaultChannelGroup' }],
    metrics: [{ name: 'sessions' }, { name: 'totalUsers' }, { name: 'engagedSessions' }, { name: 'keyEvents' }, { name: 'totalRevenue' }],
    limit: 10000,
  });
  return (j.rows || []).map((r) => {
    const d = r.dimensionValues[0].value;
    const m = r.metricValues.map((x) => Number(x.value || 0));
    return {
      date: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`,
      channel: r.dimensionValues[1].value,
      sessions: m[0], users: m[1], engaged_sessions: m[2], conversions: m[3], revenue: m[4],
    };
  });
}

// 62. GA4: lượt truy cập từ Google Ads theo chiến dịch × trang đích × thiết bị (tổng cả khoảng)
export async function fetchGa4Landing(from, to) {
  const j = await gfetch(`https://analyticsdata.googleapis.com/v1beta/properties/${config.ga4PropertyId}:runReport`, {
    dateRanges: [{ startDate: from, endDate: to }],
    dimensions: [{ name: 'sessionGoogleAdsCampaignName' }, { name: 'landingPage' }, { name: 'deviceCategory' }],
    metrics: [{ name: 'sessions' }, { name: 'engagedSessions' }, { name: 'averageSessionDuration' }, { name: 'keyEvents' }, { name: 'screenPageViewsPerSession' }],
    dimensionFilter: { andGroup: { expressions: [
      { filter: { fieldName: 'sessionSource', stringFilter: { matchType: 'EXACT', value: 'google' } } },
      { filter: { fieldName: 'sessionMedium', stringFilter: { matchType: 'EXACT', value: 'cpc' } } }] } },
    orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
    limit: 2000,
  });
  return (j.rows || []).map((r) => {
    const m = r.metricValues.map((x) => Number(x.value || 0));
    return { campaign: r.dimensionValues[0].value, page: r.dimensionValues[1].value, device: r.dimensionValues[2].value,
      sessions: m[0], engaged: m[1], avg_duration: m[2], key_events: m[3], pages_per: m[4] };
  });
}

// ---------------- Search Console ----------------
const gscUrl = () => `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(config.gscSiteUrl)}/searchAnalytics/query`;

export async function fetchGscDaily(from, to) {
  const j = await gfetch(gscUrl(), { startDate: from, endDate: to, dimensions: ['date'], rowLimit: 1000 });
  return (j.rows || []).map((r) => ({ date: r.keys[0], clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position }));
}

// 59–61. Từ khóa tự nhiên theo ngày (để so với quảng cáo và đo trước / sau khi giảm thầu)
export async function fetchGscQueryDaily(from, to) {
  const out = [];
  for (let start = 0; start < 50000; start += 25000) {
    const j = await gfetch(gscUrl(), { startDate: from, endDate: to, dimensions: ['date', 'query'], rowLimit: 25000, startRow: start });
    const rows = j.rows || [];
    out.push(...rows.map((r) => ({ date: r.keys[0], query: r.keys[1], clicks: r.clicks, impressions: r.impressions, position: r.position })));
    if (rows.length < 25000) break;
  }
  return out;
}

export async function fetchGscQueries(from, to) {
  const j = await gfetch(gscUrl(), { startDate: from, endDate: to, dimensions: ['query'], rowLimit: 1000 });
  return (j.rows || []).map((r) => ({ query: r.keys[0], clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position }));
}

// ---------- Search Console & GA4 chi tiết (webdeep.js) ----------
// Từ khóa tự nhiên theo TỪNG TRANG (trang × từ khóa)
export async function fetchGscPageQueries(from, to) {
  const out = [];
  for (let start = 0; start < 50000; start += 25000) {
    const j = await gfetch(gscUrl(), { startDate: from, endDate: to, dimensions: ['page', 'query'], rowLimit: 25000, startRow: start });
    const rows = j.rows || [];
    out.push(...rows.map((r) => ({ page: r.keys[0], query: r.keys[1], clicks: r.clicks, impressions: r.impressions, position: r.position })));
    if (rows.length < 25000) break;
  }
  return out;
}
// Theo 1 chiều: 'page' | 'device' | 'country' | 'searchAppearance'
export async function fetchGscBy(dim, from, to, rowLimit = 1000) {
  const j = await gfetch(gscUrl(), { startDate: from, endDate: to, dimensions: [dim], rowLimit });
  return (j.rows || []).map((r) => ({ key: r.keys[0], clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position }));
}
// Tổng số liệu 1 trang trong 1 khoảng ngày (đo hiệu quả sau khi đổi title / mô tả)
export async function fetchGscPageTotals(page, from, to) {
  const j = await gfetch(gscUrl(), { startDate: from, endDate: to, dimensions: [], rowLimit: 1,
    dimensionFilterGroups: [{ filters: [{ dimension: 'page', operator: 'equals', expression: page }] }] });
  const r = (j.rows || [])[0];
  return r ? { clicks: r.clicks || 0, impressions: r.impressions || 0, ctr: r.ctr ?? null, position: r.position ?? null } : { clicks: 0, impressions: 0, ctr: null, position: null };
}
// Kiểm tra lập chỉ mục 1 URL (URL Inspection API; giới hạn của Google ~2.000 URL / ngày / trang web)
export async function inspectUrl(url) {
  const j = await gfetch('https://searchconsole.googleapis.com/v1/urlInspection/index:inspect', { inspectionUrl: url, siteUrl: config.gscSiteUrl, languageCode: 'vi' });
  const x = j.inspectionResult?.indexStatusResult || {}, m = j.inspectionResult?.mobileUsabilityResult || {};
  return { url, verdict: x.verdict || '', coverage: x.coverageState || '', indexing: x.indexingState || '', robots: x.robotsTxtState || '', fetch: x.pageFetchState || '',
    lastCrawl: x.lastCrawlTime || '', googleCanonical: x.googleCanonical || '', userCanonical: x.userCanonical || '', mobile: m.verdict || '', link: j.inspectionResult?.inspectionResultLink || '' };
}
const ga4Report = (body) => gfetch(`https://analyticsdata.googleapis.com/v1beta/properties/${config.ga4PropertyId}:runReport`, body);
const ga4Rows = (j, dims, mets) => (j.rows || []).map((r) => Object.fromEntries([...dims.map((d, i) => [d, r.dimensionValues[i].value]), ...mets.map((m, i) => [m, Number(r.metricValues[i].value || 0)])]));
// GA4: 1 báo cáo tổng cả khoảng theo các chiều cho trước
export async function fetchGa4By(dims, mets, from, to, limit = 500) {
  const j = await ga4Report({ dateRanges: [{ startDate: from, endDate: to }], dimensions: dims.map((name) => ({ name })), metrics: mets.map((name) => ({ name })),
    orderBys: [{ metric: { metricName: mets[0] }, desc: true }], limit });
  return ga4Rows(j, dims, mets);
}

// Sitemap đã gửi lên Search Console: số URL đã gửi, lỗi, cảnh báo, lần Google tải gần nhất
export async function fetchSitemaps() {
  const j = await gfetch(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(config.gscSiteUrl)}/sitemaps`);
  return (j.sitemap || []).map((x) => ({ path: x.path || '', type: x.type || '', isIndex: !!x.isSitemapsIndex, pending: !!x.isPending, lastSubmitted: x.lastSubmitted || '', lastDownloaded: x.lastDownloaded || '',
    errors: Number(x.errors || 0), warnings: Number(x.warnings || 0), submitted: (x.contents || []).reduce((a, c) => a + Number(c.submitted || 0), 0) }));
}
// GA4 thời gian thực (30 phút gần nhất): người đang hoạt động theo trang, thành phố, thiết bị
export async function fetchGa4Realtime() {
  const rt = (dims, mets) => gfetch(`https://analyticsdata.googleapis.com/v1beta/properties/${config.ga4PropertyId}:runRealtimeReport`,
    { dimensions: dims.map((name) => ({ name })), metrics: mets.map((name) => ({ name })), limit: 50 }).then((j) => ga4Rows(j, dims, mets));
  const [total, pages, cities, devices, recent] = await Promise.all([
    rt([], ['activeUsers']), rt(['unifiedScreenName'], ['activeUsers', 'screenPageViews', 'keyEvents']), rt(['city'], ['activeUsers']), rt(['deviceCategory'], ['activeUsers']),
    gfetch(`https://analyticsdata.googleapis.com/v1beta/properties/${config.ga4PropertyId}:runRealtimeReport`, { metrics: [{ name: 'activeUsers' }], minuteRanges: [{ name: '5p', startMinutesAgo: 4 }] }).then((j) => ga4Rows(j, [], ['activeUsers'])),
  ]);
  return { active30: total[0]?.activeUsers || 0, active5: recent[0]?.activeUsers || 0, pages, cities, devices, at: Date.now() };
}

// ---------- Google Business Profile (SEO địa phương) — cần quyền business.manage (bật riêng ở mục SEO › Địa phương) ----------
export const GBP_SCOPE = 'https://www.googleapis.com/auth/business.manage';
const gd = (d) => { const [y, m, dd] = String(d).split('-').map(Number); return { y, m, dd }; };
// Danh sách địa điểm (cửa hàng / văn phòng) mà tài khoản Google đang quản lý
export async function listGbpLocations() {
  const out = [];
  const acc = await gfetch('https://mybusinessaccountmanagement.googleapis.com/v1/accounts?pageSize=20');
  for (const a of acc.accounts || []) {
    let pageToken = '';
    do {
      const j = await gfetch(`https://mybusinessbusinessinformation.googleapis.com/v1/${a.name}/locations?pageSize=100&readMask=name,title,storefrontAddress,metadata${pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''}`);
      for (const l of j.locations || []) {
        const ad = l.storefrontAddress || {};
        out.push({ account: a.name, location: l.name, title: l.title || '', address: [...(ad.addressLines || []), ad.locality, ad.administrativeArea].filter(Boolean).join(', '),
          mapsUri: l.metadata?.mapsUri || '', reviewUri: l.metadata?.newReviewUri || '' });
      }
      pageToken = j.nextPageToken || '';
    } while (pageToken && out.length < 500);
  }
  return out;
}
export const GBP_METRICS = ['BUSINESS_IMPRESSIONS_MOBILE_SEARCH', 'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH', 'BUSINESS_IMPRESSIONS_MOBILE_MAPS', 'BUSINESS_IMPRESSIONS_DESKTOP_MAPS',
  'CALL_CLICKS', 'WEBSITE_CLICKS', 'BUSINESS_DIRECTION_REQUESTS', 'BUSINESS_CONVERSATIONS'];
// Số liệu theo ngày của 1 địa điểm: lượt hiển thị (Tìm kiếm / Maps), gọi, vào web, chỉ đường, nhắn tin
export async function fetchGbpDaily(location, from, to) {
  const a = gd(from), b = gd(to);
  const qs = GBP_METRICS.map((m) => 'dailyMetrics=' + m).join('&') + `&dailyRange.start_date.year=${a.y}&dailyRange.start_date.month=${a.m}&dailyRange.start_date.day=${a.dd}`
    + `&dailyRange.end_date.year=${b.y}&dailyRange.end_date.month=${b.m}&dailyRange.end_date.day=${b.dd}`;
  const j = await gfetch(`https://businessprofileperformance.googleapis.com/v1/${location}:fetchMultiDailyMetricsTimeSeries?${qs}`);
  const out = [];
  for (const g of j.multiDailyMetricTimeSeries || []) {
    for (const s of g.dailyMetricTimeSeries || []) {
      for (const v of s.timeSeries?.datedValues || []) {
        const d = v.date; if (!d?.year) continue;
        out.push({ date: `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`, metric: s.dailyMetric, value: Number(v.value || 0) });
      }
    }
  }
  return out;
}
// Từ khóa khách gõ trên Google / Maps rồi thấy doanh nghiệp (theo tháng; số nhỏ Google chỉ báo "dưới N")
export async function fetchGbpKeywords(location, fromMonth, toMonth) {
  const [y1, m1] = fromMonth.split('-').map(Number), [y2, m2] = toMonth.split('-').map(Number);
  const out = [];
  let pageToken = '';
  do {
    const j = await gfetch(`https://businessprofileperformance.googleapis.com/v1/${location}/searchkeywords/impressions/monthly?monthlyRange.start_month.year=${y1}&monthlyRange.start_month.month=${m1}`
      + `&monthlyRange.end_month.year=${y2}&monthlyRange.end_month.month=${m2}&pageSize=100${pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''}`);
    for (const k of j.searchKeywordsCounts || []) {
      const v = k.insightsValue || {};
      out.push({ keyword: k.searchKeyword || '', value: v.value != null ? Number(v.value) : null, threshold: v.threshold != null ? Number(v.threshold) : null });
    }
    pageToken = j.nextPageToken || '';
  } while (pageToken && out.length < 300);
  return out;
}
const STARS = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
// Đánh giá (API v4): chỉ lấy số sao, nội dung, thời gian, đã trả lời chưa — không lấy ảnh / hồ sơ người viết
export async function fetchGbpReviews(account, location, max = 200) {
  const out = []; let pageToken = '', avg = null, total = null;
  const loc = location.replace(/^locations\//, '');
  do {
    const j = await gfetch(`https://mybusiness.googleapis.com/v4/${account}/locations/${loc}/reviews?pageSize=50${pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''}`);
    avg ??= j.averageRating ?? null; total ??= j.totalReviewCount ?? null;
    for (const r of j.reviews || []) out.push({ id: r.reviewId || r.name, author: r.reviewer?.displayName || '', rating: STARS[r.starRating] || null, comment: r.comment || '',
      created: r.createTime || '', replied: !!r.reviewReply?.comment, reply: r.reviewReply?.comment || '' });
    pageToken = j.nextPageToken || '';
  } while (pageToken && out.length < max);
  return { reviews: out, average: avg, total };
}
export async function replyGbpReview(account, location, reviewId, comment) {
  const loc = location.replace(/^locations\//, '');
  return gfetch(`https://mybusiness.googleapis.com/v4/${account}/locations/${loc}/reviews/${encodeURIComponent(reviewId)}/reply`, { comment }, {}, 'PUT');
}

// ================= Đăng nhập Google (OAuth web) =================
export const OAUTH_SCOPES = [
  'openid', 'email',
  'https://www.googleapis.com/auth/adwords',
  'https://www.googleapis.com/auth/analytics.readonly',
  // Chỉ thấy/sửa các file do Ads Guard tự tạo trên Google Drive (dùng để sao lưu dữ liệu)
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/webmasters.readonly',
  // Đẩy chuyển đổi (đã lọc click ảo) về Google Ads — Google bắt buộc dùng Data Manager API cho tài khoản mới
  'https://www.googleapis.com/auth/datamanager',
];

// extra: quyền bật thêm khi cần (vd. Google Business Profile) — không bắt mọi người cấp quyền họ không dùng
export function oauthUrl(redirectUri, state, extra = []) {
  return 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
    client_id: config.google.clientId, redirect_uri: redirectUri, response_type: 'code',
    access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true',
    scope: [...OAUTH_SCOPES, ...extra].join(' '), state,
  });
}

export async function exchangeCode(code, redirectUri) {
  const res = await netFetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: config.google.clientId, client_secret: config.google.clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code' }),
  });
  const j = await res.json();
  if (!res.ok) {
    if (j.error === 'redirect_uri_mismatch') throw new GoogleError('Địa chỉ chuyển hướng (Redirect URI) chưa được khai báo trong OAuth Client.', { code: 'REDIRECT_MISMATCH' });
    throw new GoogleError(`Google từ chối đăng nhập: ${j.error_description || j.error}`);
  }
  if (!j.refresh_token) throw new GoogleError('Google không trả về refresh token. Vào myaccount.google.com/permissions xóa quyền của ứng dụng rồi đăng nhập lại.', { fixUrl: 'https://myaccount.google.com/permissions' });
  let email = '';
  try { email = JSON.parse(Buffer.from(j.id_token.split('.')[1], 'base64url').toString()).email || ''; } catch { /* không có id_token */ }
  return { refreshToken: j.refresh_token, email, scopes: (j.scope || '').split(' ') };
}

export async function revokeToken(token) {
  try { await fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(token), { method: 'POST' }); } catch { /* bỏ qua */ }
}

// ================= Tự dò tài khoản =================
export async function listGa4Properties() {
  const out = [];
  let pageToken = '';
  do {
    const j = await gfetch(`https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=200${pageToken ? '&pageToken=' + pageToken : ''}`);
    for (const a of j.accountSummaries || []) {
      for (const p of a.propertySummaries || []) {
        out.push({ id: p.property.replace('properties/', ''), name: p.displayName, account: a.displayName });
      }
    }
    pageToken = j.nextPageToken || '';
  } while (pageToken);
  return out;
}

export async function listGscSites() {
  const j = await gfetch('https://www.googleapis.com/webmasters/v3/sites');
  return (j.siteEntry || [])
    .filter((s) => s.permissionLevel !== 'siteUnverifiedUser')
    .map((s) => ({ url: s.siteUrl, permission: s.permissionLevel }))
    .sort((a, b) => a.url.localeCompare(b.url));
}

// Trả về danh sách tài khoản quảng cáo (không phải MCC) kèm login-customer-id phù hợp
export async function listAdsAccounts() {
  const j = await gfetch(`${ADS_ROOT()}/customers:listAccessibleCustomers`, undefined, { 'developer-token': config.ads.developerToken });
  const ids = (j.resourceNames || []).map((r) => r.split('/')[1]);
  const seen = new Map();
  for (const id of ids.slice(0, 30)) {
    let info;
    try {
      [info] = await adsQuery('SELECT customer.id, customer.descriptive_name, customer.manager, customer.test_account, customer.currency_code FROM customer LIMIT 1', { customerId: id, loginCustomerId: id });
    } catch (e) {
      if (['DEV_TOKEN_TEST', 'DEV_TOKEN_INVALID', 'API_DISABLED'].includes(e.code) || isHardAdsError(e)) throw e;
      continue; // tài khoản bị hủy/không truy cập được
    }
    const c = info?.customer;
    if (!c) continue;
    if (!c.manager) {
      if (!seen.has(id)) seen.set(id, { id, name: c.descriptiveName || id, loginCustomerId: id, via: '', test: !!c.testAccount, currency: c.currencyCode });
      continue;
    }
    const children = await adsQuery(`SELECT customer_client.id, customer_client.descriptive_name, customer_client.manager, customer_client.status, customer_client.test_account, customer_client.currency_code
      FROM customer_client WHERE customer_client.level <= 3 AND customer_client.manager = FALSE AND customer_client.status = 'ENABLED'`, { customerId: id, loginCustomerId: id }).catch(soft([]));
    for (const ch of children) {
      const cc = ch.customerClient, cid = String(cc.id);
      if (!seen.has(cid)) seen.set(cid, { id: cid, name: cc.descriptiveName || cid, loginCustomerId: id, via: c.descriptiveName || id, test: !!cc.testAccount, currency: cc.currencyCode });
    }
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export async function listUploadConversionActions() {
  const rows = await adsQuery(`SELECT conversion_action.resource_name, conversion_action.name, conversion_action.status, conversion_action.primary_for_goal
    FROM conversion_action WHERE conversion_action.type = 'UPLOAD_CLICKS' AND conversion_action.status = 'ENABLED'`);
  return rows.map((r) => ({ resourceName: r.conversionAction.resourceName, name: r.conversionAction.name, primary: !!r.conversionAction.primaryForGoal }));
}

// GCLID → chiến dịch / từ khóa của 1 ngày (click_view chỉ cho truy vấn từng ngày)
export async function fetchClickView(date) {
  const rows = await adsQuery(`SELECT click_view.gclid, click_view.keyword_info.text, click_view.keyword_info.match_type, click_view.ad_group_ad,
      campaign.id, campaign.name, ad_group.name, segments.date FROM click_view WHERE segments.date = '${date}'`);
  return rows.map((r) => {
    // click_view.ad_group_ad = customers/{cid}/adGroupAds/{ad_group_id}~{ad_id} → biết lead đến từ mẫu quảng cáo nào (F3.3)
    const m = /adGroupAds\/(\d+)~(\d+)$/.exec(r.clickView?.adGroupAd || '');
    return { gclid: r.clickView?.gclid, date: r.segments?.date, campaign_id: String(r.campaign?.id || ''), campaign_name: r.campaign?.name,
      ad_group_name: r.adGroup?.name || '', keyword: r.clickView?.keywordInfo?.text || '', match_type: r.clickView?.keywordInfo?.matchType || '',
      ad_group_id: m ? m[1] : '', ad_id: m ? m[2] : '' };
  });
}

export async function createUploadConversionAction(name = 'Ads Guard - Chuyển đổi website', category = 'SUBMIT_LEAD_FORM') {
  const j = await gfetch(`${adsBase()}/conversionActions:mutate`, {
    operations: [{ create: {
      name, type: 'UPLOAD_CLICKS', category, status: 'ENABLED',
      countingType: 'ONE_PER_CLICK', primaryForGoal: false,
      valueSettings: { defaultValue: 0, alwaysUseDefaultValue: false },
    } }],
  }, adsHeaders());
  return j.results?.[0]?.resourceName;
}

// ================= Cụm từ tìm kiếm & từ khóa phủ định =================
export async function fetchSearchTerms(from, to) {
  const rows = await adsQuery(`
    SELECT segments.date, search_term_view.search_term, campaign.id, campaign.name, ad_group.id, ad_group.name,
           metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions
    FROM search_term_view
    WHERE segments.date BETWEEN '${from}' AND '${to}' AND metrics.clicks > 0
    ORDER BY metrics.cost_micros DESC LIMIT 50000`);
  return rows.map((r) => ({
    date: r.segments.date, term: r.searchTermView.searchTerm, campaign_id: String(r.campaign.id), campaign_name: r.campaign.name,
    ad_group_id: String(r.adGroup.id), ad_group_name: r.adGroup.name,
    impressions: Number(r.metrics.impressions || 0), clicks: Number(r.metrics.clicks || 0),
    cost: Number(r.metrics.costMicros || 0) / 1e6, conversions: Number(r.metrics.conversions || 0),
  }));
}

// items: [{ campaign_id, text, match_type: 'EXACT'|'PHRASE'|'BROAD' }]
export async function addCampaignNegatives(items) {
  const ops = items.map((n) => ({ create: {
    campaign: `customers/${config.ads.customerId}/campaigns/${n.campaign_id}`,
    negative: true, keyword: { text: n.text, matchType: n.match_type },
  } }));
  const j = await gfetch(`${adsBase()}/campaignCriteria:mutate`, { operations: ops, partialFailure: true }, adsHeaders());
  const failed = new Map();
  for (const d of j.partialFailureError?.details || []) {
    for (const e of d.errors || []) {
      const idx = e.location?.fieldPathElements?.find((f) => f.fieldName === 'operations')?.index;
      if (idx !== undefined) failed.set(idx, e.message);
    }
  }
  return items.map((_, i) => ({ ok: !failed.has(i), message: failed.get(i) || 'Đã thêm phủ định (Google Ads API)' }));
}

// ================= Mức cạnh tranh & quy tắc tự động =================
// Tỷ lệ hiển thị chiến dịch Search theo ngày (đối thủ cạnh tranh mạnh → mất hiển thị do xếp hạng tăng)
export async function fetchImpressionShare(from, to) {
  const rows = await adsQuery(`
    SELECT segments.date, campaign.id, metrics.impressions, metrics.search_impression_share,
           metrics.search_rank_lost_impression_share, metrics.search_budget_lost_impression_share,
           metrics.search_top_impression_share, metrics.search_absolute_top_impression_share
    FROM campaign
    WHERE segments.date BETWEEN '${from}' AND '${to}' AND campaign.advertising_channel_type = 'SEARCH' AND metrics.impressions > 0`);
  return rows.map((r) => ({
    date: r.segments.date, campaign_id: String(r.campaign.id), impressions: Number(r.metrics.impressions || 0),
    search_is: r.metrics.searchImpressionShare ?? null, rank_lost: r.metrics.searchRankLostImpressionShare ?? null,
    budget_lost: r.metrics.searchBudgetLostImpressionShare ?? null, top_is: r.metrics.searchTopImpressionShare ?? null,
    abs_top_is: r.metrics.searchAbsoluteTopImpressionShare ?? null,
  }));
}

// Ghi nhật ký TRƯỚC khi gửi lệnh và cập nhật SAU khi có kết quả (adschange.js)
async function logged(entry, fn) {
  const L = changeLog(), a = changeActor();
  const id = L ? L.begin({ via: 'api', by: a.by, reason: a.reason, ref: a.ref, ...entry }) : 0;
  try { const r = await fn(); L?.end(id, { ok: r?.ok !== false, message: r?.message }); return r; }
  catch (e) { L?.end(id, { ok: false, message: e.message }); throw e; }
}

export async function setCampaignStatus(campaignId, status) {
  if (!['PAUSED', 'ENABLED'].includes(status)) throw new GoogleError(`Trạng thái không hợp lệ: ${status}`);
  const cur = (await adsQuery(`SELECT campaign.name, campaign.status FROM campaign WHERE campaign.id = ${Number(campaignId)}`))[0];
  if (!cur) return { ok: false, message: 'Không tìm thấy chiến dịch' };
  // Đã đúng trạng thái (lệnh chạy lại / 2 người cùng bấm) → không gửi lại
  if (cur.campaign.status === status) return { ok: true, unchanged: true, message: status === 'PAUSED' ? 'Chiến dịch đã tạm dừng từ trước' : 'Chiến dịch đã đang chạy' };
  return logged({ kind: 'status', campaignId: String(Number(campaignId)), campaignName: cur.campaign.name, before: { status: cur.campaign.status }, after: { status } }, async () => {
    await gfetch(`${adsBase()}/campaigns:mutate`, {
      operations: [{ update: { resourceName: `customers/${config.ads.customerId}/campaigns/${Number(campaignId)}`, status }, updateMask: 'status' }],
    }, adsHeaders());
    return { ok: true, message: status === 'PAUSED' ? 'Đã tạm dừng chiến dịch (Google Ads API)' : 'Đã bật lại chiến dịch (Google Ads API)' };
  });
}

// F3.1 Trần giá mỗi click của chiến dịch "Tối đa hoá lượt click" (TARGET_SPEND): đọc / đặt lại (có ghi nhật ký thay đổi)
export async function getCpcCeiling(campaignId) {
  const r = (await adsQuery(`SELECT campaign.name, campaign.bidding_strategy_type, campaign.target_spend.cpc_bid_ceiling_micros FROM campaign WHERE campaign.id = ${Number(campaignId)}`))[0];
  if (!r) return null;
  return { name: r.campaign.name, bidding: r.campaign.biddingStrategyType || '', micros: Number(r.campaign.targetSpend?.cpcBidCeilingMicros || 0) };
}
export async function setCpcCeiling(campaignId, ceilingMicros) {
  const v = Math.round(Number(ceilingMicros) / 10_000) * 10_000;
  if (!(v > 0)) throw new GoogleError('Trần giá click không hợp lệ');
  const cur = await getCpcCeiling(campaignId);
  if (!cur) return { ok: false, message: 'Không tìm thấy chiến dịch' };
  if (cur.bidding !== 'TARGET_SPEND') return { ok: false, message: `${cur.name}: không còn dùng "Tối đa hoá lượt click" — bỏ qua` };
  if (cur.micros === v) return { ok: true, unchanged: true, before: cur.micros, message: 'Trần giá click đã đúng mức này' };
  return logged({ kind: 'cpc_ceiling', campaignId: String(Number(campaignId)), campaignName: cur.name, before: { cpcCeiling: micros(cur.micros) }, after: { cpcCeiling: micros(v) } }, async () => {
    await gfetch(`${adsBase()}/campaigns:mutate`, {
      operations: [{ update: { resourceName: `customers/${config.ads.customerId}/campaigns/${Number(campaignId)}`, targetSpend: { cpcBidCeilingMicros: String(v) } }, updateMask: 'target_spend.cpc_bid_ceiling_micros' }],
    }, adsHeaders());
    return { ok: true, before: cur.micros, message: `Đã đặt trần giá click ${cur.name}: ${Math.round(micros(cur.micros)).toLocaleString('vi')} ₫ → ${Math.round(micros(v)).toLocaleString('vi')} ₫` };
  });
}

const DEVICE_IDS = { DESKTOP: 30000, MOBILE: 30001, TABLET: 30002 };
const BID_TYPES = ['SEARCH', 'DISPLAY'];

// Điều chỉnh giá thầu theo thiết bị trên mọi chiến dịch Search/Display đang chạy
export async function setDeviceBidModifier(device, modifier) {
  const camps = (await adsQuery("SELECT campaign.id, campaign.name, campaign.advertising_channel_type FROM campaign WHERE campaign.status = 'ENABLED'"))
    .filter((c) => BID_TYPES.includes(c.campaign.advertisingChannelType) && inScope(c.campaign.id));
  if (!camps.length) return { ok: false, message: 'Không có chiến dịch Search/Display đang chạy' };
  const existing = new Set((await adsQuery(`SELECT campaign.id, campaign_criterion.criterion_id FROM campaign_criterion
    WHERE campaign_criterion.type = 'DEVICE' AND campaign_criterion.device.type = '${device}'`)).map((r) => String(r.campaign.id)));
  const ops = camps.map((c) => {
    const id = String(c.campaign.id);
    const resourceName = `customers/${config.ads.customerId}/campaignCriteria/${id}~${DEVICE_IDS[device]}`;
    return existing.has(id)
      ? { update: { resourceName, bidModifier: modifier }, updateMask: 'bid_modifier' }
      : { create: { campaign: `customers/${config.ads.customerId}/campaigns/${id}`, device: { type: device }, bidModifier: modifier } };
  });
  await gfetch(`${adsBase()}/campaignCriteria:mutate`, { operations: ops }, adsHeaders());
  return { ok: true, message: `Đã đặt giá thầu ${device} ${Math.round((modifier - 1) * 100)}% trên ${ops.length} chiến dịch (Google Ads API)` };
}

const DAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];
// Chia 24 giờ thành các đoạn: đoạn có click ảo cao → giảm giá thầu, còn lại giữ nguyên (lịch phải phủ đủ 24 giờ,
// nếu không quảng cáo sẽ ngừng chạy ở giờ không có lịch)
export function scheduleSegments(ranges, modifier) {
  const segs = []; let h = 0;
  for (const r of [...ranges].sort((a, b) => a[0] - b[0])) {
    const [s, e] = r;
    if (s > h) segs.push({ start: h, end: s, mod: null });
    segs.push({ start: s, end: e, mod: r[2] ?? modifier }); h = e;
  }
  if (h < 24) segs.push({ start: h, end: 24, mod: null });
  return segs;
}

// ranges: [[giờ bắt đầu, giờ kết thúc, hệ số?]...]. owned: chiến dịch Ads Guard từng đặt lịch → được thay lịch cũ.
// Chiến dịch Sếp tự đặt lịch thì bỏ qua để không làm hỏng lịch của Sếp.
export async function setAdScheduleBids(ranges, modifier, owned = []) {
  const camps = (await adsQuery("SELECT campaign.id, campaign.name, campaign.advertising_channel_type FROM campaign WHERE campaign.status = 'ENABLED'"))
    .filter((c) => c.campaign.advertisingChannelType === 'SEARCH' && inScope(c.campaign.id));
  if (!camps.length) return { ok: false, message: 'Không có chiến dịch Search đang chạy' };
  const crit = await adsQuery("SELECT campaign.id, campaign_criterion.resource_name FROM campaign_criterion WHERE campaign_criterion.type = 'AD_SCHEDULE'");
  const withSchedule = new Map();
  for (const r of crit) { const id = String(r.campaign.id); if (!withSchedule.has(id)) withSchedule.set(id, []); withSchedule.get(id).push(r.campaignCriterion.resourceName); }
  const own = new Set(owned.map(String));
  const segs = scheduleSegments(ranges, modifier);
  const ops = [], skipped = [], touched = [];
  for (const c of camps) {
    const id = String(c.campaign.id);
    if (withSchedule.has(id)) {
      if (!own.has(id)) { skipped.push(c.campaign.name); continue; }
      for (const rn of withSchedule.get(id)) ops.push({ remove: rn });
    }
    touched.push(id);
    for (const d of DAYS) for (const sg of segs) {
      ops.push({ create: { campaign: `customers/${config.ads.customerId}/campaigns/${id}`,
        adSchedule: { dayOfWeek: d, startHour: sg.start, startMinute: 'ZERO', endHour: sg.end, endMinute: 'ZERO' }, ...(sg.mod && sg.mod !== 1 ? { bidModifier: sg.mod } : {}) } });
    }
  }
  if (ops.length) await gfetch(`${adsBase()}/campaignCriteria:mutate`, { operations: ops }, adsHeaders());
  return { ok: touched.length > 0, campaigns: touched,
    message: `Đã đặt lịch giá thầu theo giờ trên ${touched.length} chiến dịch (Google Ads API)` + (skipped.length ? `; bỏ qua vì đã có lịch quảng cáo riêng: ${skipped.join(', ')}` : '') };
}

// Đổi ngân sách ngày của 1 chiến dịch (không đụng ngân sách dùng chung nhiều chiến dịch)
export async function setCampaignBudget(campaignId, amount) {
  const r = (await adsQuery(`SELECT campaign.name, campaign_budget.resource_name, campaign_budget.amount_micros, campaign_budget.explicitly_shared
    FROM campaign WHERE campaign.id = ${Number(campaignId)}`))[0];
  if (!r) return { ok: false, message: 'Không tìm thấy chiến dịch' };
  if (r.campaignBudget.explicitlyShared) return { ok: false, message: 'Chiến dịch dùng ngân sách chung với chiến dịch khác — Sếp đổi tay trong Google Ads để tránh ảnh hưởng chiến dịch khác' };
  if (!(Number(amount) > 0)) return { ok: false, message: 'Ngân sách mới không hợp lệ' };
  const old = Math.round(Number(r.campaignBudget.amountMicros) / 1e6), next = Math.round(amount);
  if (old === next) return { ok: true, unchanged: true, message: `Ngân sách "${r.campaign.name}" đã là ${next.toLocaleString('vi-VN')} ₫/ngày` };
  return logged({ kind: 'budget', campaignId: String(Number(campaignId)), campaignName: r.campaign.name, before: { amount: old }, after: { amount: next } }, async () => {
    await gfetch(`${adsBase()}/campaignBudgets:mutate`, {
      operations: [{ update: { resourceName: r.campaignBudget.resourceName, amountMicros: String(next * 1_000_000) }, updateMask: 'amount_micros' }],
    }, adsHeaders());
    return { ok: true, message: `Đã đổi ngân sách "${r.campaign.name}" ${old.toLocaleString('vi-VN')} ₫ → ${next.toLocaleString('vi-VN')} ₫/ngày (Google Ads API)` };
  });
}

// ================= Danh mục tài khoản: từ khóa, nhóm QC, vị trí, vùng địa lý, quảng cáo bị từ chối =================
const RANGE30 = () => { const d = (n) => new Date(Date.now() + 7 * 3600_000 - n * 86400_000).toISOString().slice(0, 10); return `segments.date BETWEEN '${d(30)}' AND '${d(0)}'`; };

// daily = true: lấy thêm phần nặng (từ khóa, vị trí, vùng) — chỉ cần 1 lần/ngày
export async function fetchInventory({ daily = true } = {}) {
  const out = { ads: [], urls: [], ad_groups: [] };
  const ads = await adsQuery(`SELECT ad_group_ad.ad.id, ad_group_ad.ad.type, ad_group_ad.ad.final_urls, ad_group_ad.policy_summary.approval_status,
      ad_group_ad.policy_summary.review_status, ad_group_ad.policy_summary.policy_topic_entries, ad_group.id, ad_group.name, campaign.id, campaign.name
    FROM ad_group_ad WHERE ad_group_ad.status = 'ENABLED' AND ad_group.status = 'ENABLED' AND campaign.status = 'ENABLED'`);
  const urls = new Map(), groups = new Map();
  for (const r of ads) {
    const a = r.adGroupAd, fu = (a.ad.finalUrls || [])[0] || '', ps = a.policySummary || {};
    if (fu) { const u = urls.get(fu) || { url: fu, ads: 0, campaigns: new Set() }; u.ads++; u.campaigns.add(r.campaign.name); urls.set(fu, u); }
    const gid = String(r.adGroup.id);
    const g = groups.get(gid) || { ad_group_id: gid, ad_group_name: r.adGroup.name, campaign_id: String(r.campaign.id), campaign_name: r.campaign.name, final_url: fu, rsa: 0 };
    if (a.ad.type === 'RESPONSIVE_SEARCH_AD') g.rsa++;
    if (!g.final_url && fu) g.final_url = fu;
    groups.set(gid, g);
    if (ps.approvalStatus && ps.approvalStatus !== 'APPROVED') {
      out.ads.push({ ad_id: String(a.ad.id), ad_group_id: gid, ad_group_name: r.adGroup.name, campaign_id: String(r.campaign.id), campaign_name: r.campaign.name,
        type: a.ad.type, approval: ps.approvalStatus, review: ps.reviewStatus, final_url: fu, topics: (ps.policyTopicEntries || []).map((t) => t.topic).filter(Boolean) });
    }
  }
  out.urls = [...urls.values()].map((u) => ({ ...u, campaigns: [...u.campaigns] }));
  out.ad_groups = [...groups.values()];
  if (!daily) return out;
  out.keywords = (await adsQuery(`SELECT ad_group.id, campaign.id, ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type FROM ad_group_criterion
    WHERE ad_group_criterion.type = 'KEYWORD' AND ad_group_criterion.status != 'REMOVED' AND ad_group_criterion.negative = FALSE AND campaign.status != 'REMOVED' LIMIT 100000`))
    .map((r) => ({ ad_group_id: String(r.adGroup.id), campaign_id: String(r.campaign.id), text: r.adGroupCriterion.keyword.text, match_type: r.adGroupCriterion.keyword.matchType }));
  out.placements = (await adsQuery(`SELECT group_placement_view.placement, group_placement_view.placement_type, group_placement_view.display_name, group_placement_view.target_url,
      campaign.id, campaign.name, campaign.advertising_channel_type, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions
    FROM group_placement_view WHERE ${RANGE30()} AND metrics.impressions > 0 ORDER BY metrics.cost_micros DESC LIMIT 5000`))
    .map((r) => ({ placement: r.groupPlacementView.placement, type: r.groupPlacementView.placementType, name: r.groupPlacementView.displayName, target_url: r.groupPlacementView.targetUrl,
      campaign_id: String(r.campaign.id), campaign_name: r.campaign.name, channel: r.campaign.advertisingChannelType,
      impressions: Number(r.metrics.impressions || 0), clicks: Number(r.metrics.clicks || 0), cost: Number(r.metrics.costMicros || 0) / 1e6, conversions: Number(r.metrics.conversions || 0) }));
  try {
    for (const r of await adsQuery(`SELECT performance_max_placement_view.placement, performance_max_placement_view.placement_type, performance_max_placement_view.display_name,
        performance_max_placement_view.target_url, campaign.id, campaign.name, metrics.impressions FROM performance_max_placement_view
        WHERE ${RANGE30()} AND metrics.impressions > 0 ORDER BY metrics.impressions DESC LIMIT 3000`)) {
      const v = r.performanceMaxPlacementView;
      out.placements.push({ placement: v.placement, type: v.placementType, name: v.displayName, target_url: v.targetUrl, campaign_id: String(r.campaign.id), campaign_name: r.campaign.name,
        channel: 'PERFORMANCE_MAX', impressions: Number(r.metrics.impressions || 0), clicks: 0, cost: 0, conversions: 0 });
    }
  } catch (e) { soft(null)(e); /* tài khoản không có PMax */ }
  out.geo = await fetchGeo();
  return out;
}

// Chi phí theo tỉnh/thành nơi người xem đang ở (30 ngày) + tên địa điểm
async function fetchGeo() {
  let rows, byProvince = true;
  const q = (seg) => adsQuery(`SELECT campaign.id, campaign.name, geographic_view.country_criterion_id${seg ? ', segments.geo_target_province' : ''},
      metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions
    FROM geographic_view WHERE ${RANGE30()} AND geographic_view.location_type = 'LOCATION_OF_PRESENCE' AND metrics.impressions > 0`);
  try { rows = await q(true); } catch (e) { soft(null)(e); rows = await q(false); byProvince = false; }
  const list = rows.map((r) => {
    const country = String(r.geographicView.countryCriterionId || '');
    const geo = (byProvince && r.segments?.geoTargetProvince) || `geoTargetConstants/${country}`;
    return { campaign_id: String(r.campaign.id), campaign_name: r.campaign.name, geo_id: geo, country_id: country,
      impressions: Number(r.metrics.impressions || 0), clicks: Number(r.metrics.clicks || 0), cost: Number(r.metrics.costMicros || 0) / 1e6, conversions: Number(r.metrics.conversions || 0) };
  });
  const ids = [...new Set(list.map((g) => g.geo_id))].slice(0, 1000);
  const names = new Map();
  for (let i = 0; i < ids.length; i += 200) {
    const part = ids.slice(i, i + 200).map((x) => `'${x.replace(/'/g, '')}'`).join(',');
    for (const r of await adsQuery(`SELECT geo_target_constant.resource_name, geo_target_constant.canonical_name, geo_target_constant.target_type FROM geo_target_constant
      WHERE geo_target_constant.resource_name IN (${part})`)) names.set(r.geoTargetConstant.resourceName, r.geoTargetConstant);
  }
  return list.map((g) => ({ ...g, geo_name: names.get(g.geo_id)?.canonicalName || g.geo_id, geo_type: names.get(g.geo_id)?.targetType || '' }));
}

// Lịch sử thay đổi trong tài khoản (Google giữ 30 ngày; bắt buộc có khoảng ngày + LIMIT ≤ 10000)
export async function fetchChanges(days = 28) {
  const d = (n) => new Date(Date.now() + 7 * 3600_000 - n * 86400_000).toISOString().slice(0, 10);
  const budgets = new Map();
  for (const r of await adsQuery("SELECT campaign.id, campaign.campaign_budget FROM campaign WHERE campaign.status != 'REMOVED'")) {
    if (r.campaign.campaignBudget && !budgets.has(r.campaign.campaignBudget)) budgets.set(r.campaign.campaignBudget, String(r.campaign.id));
  }
  const rows = await adsQuery(`SELECT change_event.change_date_time, change_event.change_resource_type, change_event.change_resource_name, change_event.changed_fields,
      change_event.old_resource, change_event.new_resource, change_event.user_email, change_event.client_type, change_event.resource_change_operation,
      change_event.campaign, change_event.ad_group FROM change_event
    WHERE change_event.change_date_time >= '${d(Math.min(28, days))}' AND change_event.change_date_time <= '${d(0)} 23:59:59'
    ORDER BY change_event.change_date_time DESC LIMIT 10000`);
  return rows.map((r) => {
    const c = r.changeEvent || {};
    let cid = c.campaign ? String(c.campaign).split('/').pop() : '';
    if (!cid && c.changeResourceType === 'CAMPAIGN_BUDGET') cid = budgets.get(c.changeResourceName) || '';
    return { at: c.changeDateTime, type: c.changeResourceType, resource: c.changeResourceName, fields: c.changedFields || '', old: c.oldResource || null, new: c.newResource || null,
      user: c.userEmail || '', client: c.clientType || '', op: c.resourceChangeOperation || '', campaign_id: cid, ad_group_id: c.adGroup ? String(c.adGroup).split('/').pop() : '' };
  });
}

// Thêm từ khóa (đang ra đơn) vào nhóm quảng cáo
export async function addKeyword(adGroupId, text, matchType = 'PHRASE') {
  await gfetch(`${adsBase()}/adGroupCriteria:mutate`, { operations: [{ create: {
    adGroup: `customers/${config.ads.customerId}/adGroups/${adGroupId}`, status: 'ENABLED', keyword: { text, matchType } } }] }, adsHeaders());
  return { ok: true, message: `Đã thêm từ khóa "${text}" (Google Ads API)` };
}

// Mẫu quảng cáo tìm kiếm thích ứng — luôn tạo ở trạng thái TẠM DỪNG để Sếp xem lại rồi tự bật
export async function addResponsiveSearchAd(adGroupId, p) {
  const ad = { finalUrls: [p.final_url], responsiveSearchAd: { headlines: p.headlines.map((text) => ({ text })), descriptions: p.descriptions.map((text) => ({ text })),
    ...(p.path1 ? { path1: p.path1 } : {}), ...(p.path1 && p.path2 ? { path2: p.path2 } : {}) } };
  await gfetch(`${adsBase()}/adGroupAds:mutate`, { operations: [{ create: { adGroup: `customers/${config.ads.customerId}/adGroups/${adGroupId}`, status: 'PAUSED', ad } }] }, adsHeaders());
  return { ok: true, message: 'Đã tạo mẫu quảng cáo ở trạng thái TẠM DỪNG (Google Ads API) — Sếp xem lại rồi bật trong Google Ads' };
}

// Loại trừ vị trí đặt quảng cáo ở cấp tài khoản (áp dụng cho Display, Video, Performance Max)
export async function excludePlacements(items) {
  const ops = items.map((i) => ({ create: i.crit }));
  const j = await gfetch(`${adsBase()}/customerNegativeCriteria:mutate`, { operations: ops, partialFailure: true }, adsHeaders());
  const failed = (j.partialFailureError?.details || []).flatMap((d) => d.errors || []).length;
  return { ok: failed < ops.length, message: `Đã loại trừ ${ops.length - failed}/${ops.length} vị trí đặt quảng cáo (Google Ads API)${failed ? ` — ${failed} vị trí lỗi (có thể đã loại trừ trước đó)` : ''}` };
}

// Loại trừ vùng địa lý (tỉnh/thành, quốc gia) khỏi 1 chiến dịch
export async function excludeLocations(campaignId, items) {
  const ops = items.map((i) => ({ create: { campaign: `customers/${config.ads.customerId}/campaigns/${campaignId}`, negative: true, location: { geoTargetConstant: i.geo_id } } }));
  const j = await gfetch(`${adsBase()}/campaignCriteria:mutate`, { operations: ops, partialFailure: true }, adsHeaders());
  const failed = (j.partialFailureError?.details || []).flatMap((d) => d.errors || []).length;
  return { ok: failed < ops.length, message: `Đã loại trừ ${ops.length - failed}/${ops.length} vùng (Google Ads API)` };
}

// ---------------- Google Drive (sao lưu) ----------------
// Quyền drive.file: Ads Guard chỉ thấy thư mục + file sao lưu do chính nó tạo, không đọc được file khác của Sếp.
const DRIVE = 'https://www.googleapis.com/drive/v3';
async function driveRaw(url, opts = {}) {
  const res = await netFetch(url, { ...opts, headers: { authorization: `Bearer ${await accessToken()}`, ...(opts.headers || {}) } });
  if (!res.ok) {
    const text = await res.text();
    let j; try { j = JSON.parse(text); } catch { j = text; }
    throw friendly(res.status, j, text, url);
  }
  return res;
}
export const drive = {
  async folder(name) {
    const q = `mimeType = 'application/vnd.google-apps.folder' and name = '${name.replace(/'/g, "\\'")}' and trashed = false`;
    const r = await gfetch(`${DRIVE}/files?` + new URLSearchParams({ q, fields: 'files(id,name)', spaces: 'drive' }));
    if (r.files?.length) return r.files[0].id;
    const c = await gfetch(`${DRIVE}/files?fields=id`, { name, mimeType: 'application/vnd.google-apps.folder' });
    return c.id;
  },
  async list(folderId) {
    const out = []; let pageToken = '';
    do {
      const r = await gfetch(`${DRIVE}/files?` + new URLSearchParams({ q: `'${folderId}' in parents and trashed = false`, fields: 'nextPageToken,files(id,name,size,createdTime,appProperties)', pageSize: '1000', orderBy: 'createdTime desc', ...(pageToken ? { pageToken } : {}) }));
      out.push(...(r.files || [])); pageToken = r.nextPageToken || '';
    } while (pageToken && out.length < 5000);
    return out.map((f) => ({ id: f.id, name: f.name, size: Number(f.size) || 0, createdTime: f.createdTime, props: f.appProperties || {} }));
  },
  // Tải lên kiểu "resumable": 1 lệnh tạo phiên + 1 lệnh gửi toàn bộ file (không giới hạn 5MB như multipart)
  async upload(name, folderId, buf, props = {}) {
    const init = await driveRaw('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id', {
      method: 'POST', headers: { 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': 'application/gzip', 'x-upload-content-length': String(buf.length) },
      body: JSON.stringify({ name, parents: [folderId], appProperties: props, mimeType: 'application/gzip' }),
    });
    const loc = init.headers.get('location');
    if (!loc) throw new GoogleError('Google Drive không trả về địa chỉ tải lên');
    const r = await driveRaw(loc, { method: 'PUT', headers: { 'content-type': 'application/gzip' }, body: buf });
    return (await r.json()).id;
  },
  async download(id) {
    const r = await driveRaw(`${DRIVE}/files/${encodeURIComponent(id)}?alt=media`);
    return Buffer.from(await r.arrayBuffer());
  },
  async remove(id) { await driveRaw(`${DRIVE}/files/${encodeURIComponent(id)}`, { method: 'DELETE' }); },
};

// ---------------- 🛡 Bảo vệ nâng cao ----------------
// Loại trừ IP CẤP TÀI KHOẢN (áp cho mọi chiến dịch, kể cả Performance Max / YouTube) — Google cho tối đa 500 IP
export async function listAccountIpBlocks() {
  const rows = await adsQuery(`SELECT customer_negative_criterion.id, customer_negative_criterion.ip_block.ip_address
    FROM customer_negative_criterion WHERE customer_negative_criterion.type = 'IP_BLOCK'`);
  return rows.map((r) => ({ id: String(r.customerNegativeCriterion?.id ?? ''), ip: r.customerNegativeCriterion?.ipBlock?.ipAddress || '' })).filter((x) => x.id && x.ip);
}
export async function mutateAccountIpBlocks({ add = [], remove = [] }) {
  add = add.map(normalizeIp).filter((ip) => validIpOrCidr(ip)); // IP sai định dạng không gửi lên Google
  const cid = config.ads.customerId;
  const operations = [...add.map((ip) => ({ create: { ipBlock: { ipAddress: ip } } })), ...remove.map((id) => ({ remove: `customers/${cid}/customerNegativeCriteria/${id}` }))];
  if (!operations.length) return { results: [] };
  return gfetch(`${adsBase()}/customerNegativeCriteria:mutate`, { operations, partialFailure: true }, adsHeaders());
}

// Đối tượng "Ads Guard - Click ảo": người truy cập trang ảo /ag-fraud (t.js tự gửi khi thiết bị bị nghi click ảo)
export async function findUserList(name) {
  const rows = await adsQuery(`SELECT user_list.resource_name, user_list.id, user_list.size_for_search, user_list.size_for_display FROM user_list
    WHERE user_list.name = '${String(name).replace(/'/g, "\\'")}'`);
  const u = rows[0]?.userList; return u ? { rn: u.resourceName, id: String(u.id), search: Number(u.sizeForSearch || 0), display: Number(u.sizeForDisplay || 0) } : null;
}
export const fraudListSpec = (name) => ({ name, description: 'Ads Guard: thiết bị bị nghi click ảo — dùng để LOẠI TRỪ khỏi chiến dịch', membershipLifeSpan: 540,
  ruleBasedUserList: { prepopulationStatus: 'REQUESTED', flexibleRuleUserList: { inclusiveRuleOperator: 'AND', inclusiveOperands: [{ rule: { ruleItemGroups: [{ ruleItems: [{ name: 'url__', stringRuleItem: { operator: 'CONTAINS', value: 'ag-fraud' } }] }] } }] } } });
export async function createUserList(name) {
  const j = await gfetch(`${adsBase()}/userLists:mutate`, { operations: [{ create: fraudListSpec(name) }] }, adsHeaders());
  return j.results?.[0]?.resourceName || '';
}
export async function excludeUserListInCampaigns(listRn, { scope = ipScoped() } = {}) {
  const camps = await adsQuery(`SELECT campaign.resource_name, campaign.advertising_channel_type FROM campaign WHERE campaign.status = 'ENABLED'`);
  const targets = camps.filter((c) => ['SEARCH', 'DISPLAY', 'VIDEO'].includes(c.campaign.advertisingChannelType) && (!scope || inScope(c.campaign.resourceName))).map((c) => c.campaign.resourceName);
  const have = new Set((await adsQuery(`SELECT campaign.resource_name, campaign_criterion.user_list.user_list FROM campaign_criterion
    WHERE campaign_criterion.type = 'USER_LIST' AND campaign_criterion.negative = TRUE`)).filter((r) => r.campaignCriterion?.userList?.userList === listRn).map((r) => r.campaign.resourceName));
  const ops = targets.filter((rn) => !have.has(rn)).map((rn) => ({ create: { campaign: rn, negative: true, userList: { userList: listRn } } }));
  if (ops.length) await gfetch(`${adsBase()}/campaignCriteria:mutate`, { operations: ops, partialFailure: true }, adsHeaders());
  return { total: targets.length, added: ops.length };
}

// Rút lại chuyển đổi đã gửi (lead rác / click ảo) — Google bỏ chuyển đổi đó khỏi báo cáo và Smart Bidding
export async function retractConversions(items, action = config.ads.conversionAction) {
  const fmt = (ms) => `${new Date(ms + 7 * 3600_000).toISOString().replace('T', ' ').slice(0, 19)}+07:00`;
  return gfetch(`${adsBase()}:uploadConversionAdjustments`, { partialFailure: true, conversionAdjustments: items.map((c) => ({
    conversionAction: c.action || action, adjustmentType: 'RETRACTION', adjustmentDateTime: fmt(Math.max(Date.now() - 60_000, c.created_at + 60_000)),
    gclidDateTimePair: { gclid: c.gclid, conversionDateTime: fmt(c.created_at) } })) }, adsHeaders());
}

// F2.2 Điều chỉnh giá trị chuyển đổi đã gửi (lead đổi trạng thái: tốt hơn / chốt đơn / không mua)
export async function restateConversions(items, action = config.ads.conversionAction) {
  const fmt = (ms) => `${new Date(ms + 7 * 3600_000).toISOString().replace('T', ' ').slice(0, 19)}+07:00`;
  return gfetch(`${adsBase()}:uploadConversionAdjustments`, { partialFailure: true, conversionAdjustments: items.map((c) => ({
    conversionAction: c.action || action, adjustmentType: 'RESTATEMENT', adjustmentDateTime: fmt(Math.max(Date.now() - 60_000, c.created_at + 60_000)),
    restatementValue: { adjustedValue: c.value, currencyCode: c.currency || 'VND' },
    gclidDateTimePair: { gclid: c.gclid, conversionDateTime: fmt(c.created_at) } })) }, adsHeaders());
}

// ================= 🚀 Google Ads nâng cao (nhóm 1 + 2) =================
const micros = (v) => Number(v || 0) / 1e6;
const QS_LEVEL = { BELOW_AVERAGE: 1, AVERAGE: 2, ABOVE_AVERAGE: 3 };

// 1. Điểm chất lượng từng từ khóa + 3 thành phần (tỷ lệ click dự kiến, mức liên quan quảng cáo, trải nghiệm trang đích)
export async function fetchKeywordQuality() {
  const rows = await adsQuery(`SELECT campaign.id, campaign.name, ad_group.id, ad_group.name, ad_group_criterion.criterion_id, ad_group_criterion.keyword.text,
      ad_group_criterion.keyword.match_type, ad_group_criterion.quality_info.quality_score, ad_group_criterion.quality_info.search_predicted_ctr,
      ad_group_criterion.quality_info.creative_quality_score, ad_group_criterion.quality_info.post_click_quality_score,
      ad_group_criterion.position_estimates.first_page_cpc_micros, ad_group_criterion.position_estimates.top_of_page_cpc_micros,
      ad_group_criterion.position_estimates.first_position_cpc_micros,
      metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions
    FROM keyword_view WHERE segments.date DURING LAST_30_DAYS AND ad_group_criterion.status = 'ENABLED' AND ad_group.status = 'ENABLED' AND campaign.status = 'ENABLED'`);
  return rows.filter((r) => inScope(r.campaign.id)).map((r) => { const k = r.adGroupCriterion, q = k.qualityInfo || {}, m = r.metrics || {};
    return { campaign_id: String(r.campaign.id), campaign_name: r.campaign.name, ad_group_id: String(r.adGroup.id), ad_group_name: r.adGroup.name, criterion_id: String(k.criterionId),
      keyword: k.keyword?.text || '', match_type: k.keyword?.matchType || '', qs: q.qualityScore == null ? null : Number(q.qualityScore),
      ctr: QS_LEVEL[q.searchPredictedCtr] || 0, rel: QS_LEVEL[q.creativeQualityScore] || 0, lp: QS_LEVEL[q.postClickQualityScore] || 0,
      impressions: Number(m.impressions || 0), clicks: Number(m.clicks || 0), cost: micros(m.costMicros), conversions: Number(m.conversions || 0),
      // RMF R.50: giá ước tính để lên trang đầu / đầu trang / vị trí số 1
      first_page_cpc: k.positionEstimates?.firstPageCpcMicros != null ? micros(k.positionEstimates.firstPageCpcMicros) : null,
      top_of_page_cpc: k.positionEstimates?.topOfPageCpcMicros != null ? micros(k.positionEstimates.topOfPageCpcMicros) : null,
      first_position_cpc: k.positionEstimates?.firstPositionCpcMicros != null ? micros(k.positionEstimates.firstPositionCpcMicros) : null }; });
}

// 2. Hiệu quả từng tiêu đề / mô tả của quảng cáo thích ứng (Google chấm Tốt nhất / Tốt / Thấp)
export async function fetchAssetLabels() {
  const sel = (label) => `SELECT campaign.id, campaign.name, ad_group.id, ad_group.name, ad_group_ad.ad.id, ad_group_ad.ad.final_urls, asset.text_asset.text,
      ad_group_ad_asset_view.field_type${label ? ', ad_group_ad_asset_view.performance_label' : ''}, metrics.impressions, metrics.clicks, metrics.conversions
    FROM ad_group_ad_asset_view WHERE segments.date DURING LAST_30_DAYS AND ad_group_ad_asset_view.field_type IN ('HEADLINE', 'DESCRIPTION')
      AND ad_group_ad_asset_view.enabled = TRUE AND ad_group_ad.status = 'ENABLED' AND campaign.status = 'ENABLED' AND ad_group.status = 'ENABLED'`;
  let rows, labeled = true;
  try { rows = await adsQuery(sel(true)); } catch (e) { soft(null)(e); rows = await adsQuery(sel(false)); labeled = false; } // phiên bản API mới có thể đã bỏ nhãn
  return rows.filter((r) => inScope(r.campaign.id) && r.asset?.textAsset?.text).map((r) => ({ campaign_id: String(r.campaign.id), campaign_name: r.campaign.name,
    ad_group_id: String(r.adGroup.id), ad_group_name: r.adGroup.name, ad_id: String(r.adGroupAd?.ad?.id || ''), final_url: r.adGroupAd?.ad?.finalUrls?.[0] || '',
    field: r.adGroupAdAssetView.fieldType, text: r.asset.textAsset.text, label: labeled ? (r.adGroupAdAssetView.performanceLabel || '') : '',
    impressions: Number(r.metrics?.impressions || 0), clicks: Number(r.metrics?.clicks || 0), conversions: Number(r.metrics?.conversions || 0) }));
}

// 3. Danh sách từ khóa phủ định dùng chung (shared set) gắn vào nhiều chiến dịch
export async function findSharedNegativeSet(name) {
  const rows = await adsQuery(`SELECT shared_set.id, shared_set.resource_name, shared_set.name, shared_set.member_count FROM shared_set
    WHERE shared_set.type = 'NEGATIVE_KEYWORDS' AND shared_set.status = 'ENABLED'`);
  const r = rows.find((x) => x.sharedSet.name === name);
  return r ? { id: String(r.sharedSet.id), rn: r.sharedSet.resourceName, count: Number(r.sharedSet.memberCount || 0) } : null;
}
export async function createSharedNegativeSet(name) {
  const j = await gfetch(`${adsBase()}/sharedSets:mutate`, { operations: [{ create: { name, type: 'NEGATIVE_KEYWORDS' } }] }, adsHeaders());
  const rn = j.results?.[0]?.resourceName || '';
  return { id: rn.split('/').pop(), rn, count: 0 };
}
export async function listSharedNegatives(setId) {
  const rows = await adsQuery(`SELECT shared_criterion.criterion_id, shared_criterion.keyword.text, shared_criterion.keyword.match_type FROM shared_criterion
    WHERE shared_set.id = ${Number(setId)} AND shared_criterion.type = 'KEYWORD'`);
  return rows.map((r) => ({ id: String(r.sharedCriterion.criterionId), text: r.sharedCriterion.keyword?.text || '', match: r.sharedCriterion.keyword?.matchType || '' }));
}
export async function addSharedNegatives(setRn, items) {
  if (!items.length) return 0;
  const j = await gfetch(`${adsBase()}/sharedCriteria:mutate`, { partialFailure: true,
    operations: items.map((k) => ({ create: { sharedSet: setRn, keyword: { text: k.text, matchType: k.match || 'PHRASE' } } })) }, adsHeaders());
  return (j.results || []).filter((r) => r.resourceName).length;
}
export async function removeSharedNegatives(setId, ids) {
  if (!ids.length) return 0;
  await gfetch(`${adsBase()}/sharedCriteria:mutate`, { partialFailure: true,
    operations: ids.map((id) => ({ remove: `customers/${config.ads.customerId}/sharedCriteria/${Number(setId)}~${Number(id)}` })) }, adsHeaders());
  return ids.length;
}
// Gắn danh sách vào mọi chiến dịch Tìm kiếm / Mua sắm đang chạy thuộc dự án
export async function attachSharedSet(setRn) {
  const camps = await adsQuery(`SELECT campaign.id, campaign.resource_name, campaign.advertising_channel_type FROM campaign WHERE campaign.status = 'ENABLED'`);
  const targets = camps.filter((c) => ['SEARCH', 'SHOPPING'].includes(c.campaign.advertisingChannelType) && inScope(c.campaign.id)).map((c) => c.campaign.resourceName);
  const have = new Set((await adsQuery(`SELECT campaign.resource_name, campaign_shared_set.shared_set FROM campaign_shared_set WHERE campaign_shared_set.status = 'ENABLED'`))
    .filter((r) => r.campaignSharedSet?.sharedSet === setRn).map((r) => r.campaign.resourceName));
  const ops = targets.filter((rn) => !have.has(rn)).map((rn) => ({ create: { campaign: rn, sharedSet: setRn } }));
  if (ops.length) await gfetch(`${adsBase()}/campaignSharedSets:mutate`, { operations: ops, partialFailure: true }, adsHeaders());
  return { total: targets.length, added: ops.length };
}

// 4. Gợi ý từ khóa (Keyword Planner): lượt tìm/tháng, mức cạnh tranh, giá thầu đầu trang — Việt Nam, tiếng Việt
export async function fetchKeywordIdeas({ keywords = [], url = '' } = {}) {
  const kw = keywords.map((k) => String(k).trim()).filter(Boolean).slice(0, 20);
  const seed = kw.length && url ? { keywordAndUrlSeed: { keywords: kw, url } } : kw.length ? { keywordSeed: { keywords: kw } } : url ? { urlSeed: { url } } : null;
  if (!seed) throw new Error('Nhập ít nhất 1 từ khóa hoặc link trang web');
  const j = await gfetch(`${adsBase()}:generateKeywordIdeas`, { language: 'languageConstants/1040', geoTargetConstants: ['geoTargetConstants/2704'],
    keywordPlanNetwork: 'GOOGLE_SEARCH', includeAdultKeywords: false, ...seed }, adsHeaders());
  return (j.results || []).map((r) => { const m = r.keywordIdeaMetrics || {};
    return { keyword: r.text, searches: Number(m.avgMonthlySearches || 0), competition: m.competition || 'UNSPECIFIED', index: Number(m.competitionIndex || 0),
      low: micros(m.lowTopOfPageBidMicros), high: micros(m.highTopOfPageBidMicros) }; });
}

// 5. Chẩn đoán chuyển đổi offline: Google báo tỷ lệ nhận thành công + lỗi theo từng hành động chuyển đổi
export async function fetchOfflineUploadDiagnostics() {
  const alerts = (a) => (a || []).map((x) => ({ error: Object.values(x.error || {})[0] || 'UNKNOWN', pct: Number(x.errorPercentage || 0) }));
  const client = await adsQuery(`SELECT offline_conversion_upload_client_summary.client, offline_conversion_upload_client_summary.status,
      offline_conversion_upload_client_summary.total_event_count, offline_conversion_upload_client_summary.successful_event_count,
      offline_conversion_upload_client_summary.success_rate, offline_conversion_upload_client_summary.last_upload_date_time, offline_conversion_upload_client_summary.alerts
    FROM offline_conversion_upload_client_summary`).catch(soft([]));
  const actions = await adsQuery(`SELECT offline_conversion_upload_conversion_action_summary.conversion_action_name, offline_conversion_upload_conversion_action_summary.client,
      offline_conversion_upload_conversion_action_summary.status, offline_conversion_upload_conversion_action_summary.total_event_count,
      offline_conversion_upload_conversion_action_summary.successful_event_count, offline_conversion_upload_conversion_action_summary.last_upload_date_time,
      offline_conversion_upload_conversion_action_summary.alerts
    FROM offline_conversion_upload_conversion_action_summary`).catch(soft([]));
  return {
    clients: client.map((r) => { const s = r.offlineConversionUploadClientSummary; return { client: s.client, status: s.status, total: Number(s.totalEventCount || 0),
      ok: Number(s.successfulEventCount || 0), rate: Number(s.successRate || 0), last: s.lastUploadDateTime || '', alerts: alerts(s.alerts) }; }),
    actions: actions.map((r) => { const s = r.offlineConversionUploadConversionActionSummary; return { name: s.conversionActionName, client: s.client, status: s.status,
      total: Number(s.totalEventCount || 0), ok: Number(s.successfulEventCount || 0), last: s.lastUploadDateTime || '', alerts: alerts(s.alerts) }; }),
  };
}

// 7. Customer Match: danh sách khách đã mua (email / SĐT đã băm) → loại trừ hoặc làm tệp tương tự
export async function createCustomerMatchList(name) {
  const j = await gfetch(`${adsBase()}/userLists:mutate`, { operations: [{ create: { name, description: 'Ads Guard: khách đã mua (email / SĐT đã mã hoá SHA-256)',
    membershipLifeSpan: 10000, crmBasedUserList: { uploadKeyType: 'CONTACT_INFO', dataSourceType: 'FIRST_PARTY' } } }] }, adsHeaders());
  return j.results?.[0]?.resourceName || '';
}
export async function findCrmList(name) {
  const rows = await adsQuery(`SELECT user_list.resource_name, user_list.name, user_list.size_for_search, user_list.size_for_display, user_list.match_rate_percentage
    FROM user_list WHERE user_list.type = 'CRM_BASED'`);
  const r = rows.find((x) => x.userList.name === name);
  return r ? { rn: r.userList.resourceName, search: Number(r.userList.sizeForSearch || 0), display: Number(r.userList.sizeForDisplay || 0), match: Number(r.userList.matchRatePercentage || 0) } : null;
}
// people: [{ email, phone }] — mã hoá ngay tại đây, không gửi dữ liệu gốc
export async function uploadCustomerMatch(listRn, people) {
  const ops = people.map((p) => userIdentifiers(p)).filter((ids) => ids.length).map((ids) => ({ create: { userIdentifiers: ids } }));
  if (!ops.length) return { sent: 0 };
  const job = await gfetch(`${adsBase()}/offlineUserDataJobs:create`, { job: { type: 'CUSTOMER_MATCH_USER_LIST', customerMatchUserListMetadata: { userList: listRn } } }, adsHeaders());
  const rn = job.resourceName;
  for (let i = 0; i < ops.length; i += 1000) await gfetch(`${ADS_ROOT()}/${rn}:addOperations`, { enablePartialFailure: true, operations: ops.slice(i, i + 1000) }, adsHeaders());
  await gfetch(`${ADS_ROOT()}/${rn}:run`, {}, adsHeaders());
  return { sent: ops.length, job: rn };
}

// ================= 🚀 Nhóm 3: MCC, gợi ý của Google, thử nghiệm chiến dịch =================
const quoteGaql = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

// 8. Sức khỏe từng tài khoản trong MCC (cả tài khoản bị tạm ngưng / huỷ)
export async function listMccClients() {
  const j = await gfetch(`${ADS_ROOT()}/customers:listAccessibleCustomers`, undefined, { 'developer-token': config.ads.developerToken });
  const ids = (j.resourceNames || []).map((r) => r.split('/')[1]);
  const seen = new Map();
  for (const id of ids.slice(0, 30)) {
    let info;
    try { [info] = await adsQuery('SELECT customer.id, customer.descriptive_name, customer.manager, customer.status, customer.currency_code FROM customer LIMIT 1', { customerId: id, loginCustomerId: id }); } catch (e) { soft(null)(e); continue; }
    const c = info?.customer; if (!c) continue;
    if (!c.manager) { if (!seen.has(id)) seen.set(id, { id, name: c.descriptiveName || id, login: id, via: '', status: c.status || 'ENABLED', currency: c.currencyCode }); continue; }
    const kids = await adsQuery(`SELECT customer_client.id, customer_client.descriptive_name, customer_client.manager, customer_client.status, customer_client.currency_code
      FROM customer_client WHERE customer_client.level <= 3 AND customer_client.manager = FALSE`, { customerId: id, loginCustomerId: id }).catch(soft([]));
    for (const k of kids) { const cc = k.customerClient, cid = String(cc.id);
      if (!seen.has(cid)) seen.set(cid, { id: cid, name: cc.descriptiveName || cid, login: id, via: c.descriptiveName || id, status: cc.status || 'ENABLED', currency: cc.currencyCode }); }
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}
export async function fetchAccountHealth(acc) {
  const o = { customerId: acc.id, loginCustomerId: acc.login };
  const daily = await adsQuery(`SELECT segments.date, metrics.cost_micros, metrics.conversions, metrics.clicks FROM customer WHERE segments.date DURING LAST_7_DAYS`, o);
  const camps = await adsQuery(`SELECT campaign.id, campaign_budget.amount_micros, campaign_budget.explicitly_shared, campaign_budget.id FROM campaign
    WHERE campaign.status = 'ENABLED' AND campaign.serving_status = 'SERVING'`, o).catch(soft([]));
  const budgets = new Map(); for (const c of camps) if (c.campaignBudget) budgets.set(String(c.campaignBudget.id), micros(c.campaignBudget.amountMicros));
  const dis = await adsQuery(`SELECT ad_group_ad.ad.id FROM ad_group_ad WHERE ad_group_ad.policy_summary.approval_status = 'DISAPPROVED'
    AND ad_group_ad.status = 'ENABLED' AND ad_group.status = 'ENABLED' AND campaign.status = 'ENABLED'`, o).catch(soft([]));
  const abBase = `account_budget.status, account_budget.approved_spending_limit_micros, account_budget.approved_spending_limit_type,
    account_budget.amount_served_micros, account_budget.approved_end_date_time, account_budget.approved_end_time_type`;
  // Lấy thêm ngày bắt đầu + hạn mức ĐÃ ĐIỀU CHỈNH (gồm các lần nạp / điều chỉnh); lỗi thì lùi về câu truy vấn cũ
  const ab = await adsQuery(`SELECT ${abBase}, account_budget.approved_start_date_time, account_budget.adjusted_spending_limit_micros,
    account_budget.adjusted_spending_limit_type FROM account_budget WHERE account_budget.status = 'APPROVED'`, o)
    .catch(soft(() => adsQuery(`SELECT ${abBase} FROM account_budget WHERE account_budget.status = 'APPROVED'`, o))).catch(soft([]));
  const days = daily.map((r) => ({ date: r.segments.date, cost: micros(r.metrics.costMicros), conv: Number(r.metrics.conversions || 0), clicks: Number(r.metrics.clicks || 0) })).sort((a, b) => a.date.localeCompare(b.date));
  return { days, campaigns: camps.length, dailyBudget: [...budgets.values()].reduce((s, v) => s + v, 0), disapproved: dis.length,
    accountBudget: pickAccountBudget(ab.map((r) => r.accountBudget).filter(Boolean)) };
}

// Một tài khoản có thể có NHIỀU ngân sách tài khoản "APPROVED" (cũ đã hết hạn, đang chạy, sắp tới).
// Trước đây lấy đại cái đầu tiên → hay đọc nhầm ngân sách cũ đã hết hạn → "Hạn mức còn 0 ₫ / 991 ₫" sai.
// Chọn: đang hiệu lực → sắp bắt đầu → (không có) báo "đã hết hạn" kèm ngày hết.
const vnMs = (s) => (s ? Date.parse(String(s).replace(' ', 'T') + '+07:00') : NaN);
export function pickAccountBudget(list, t = Date.now()) {
  if (!list.length) return null; // không có ngân sách tài khoản = thanh toán tự động / không giới hạn
  const norm = (b) => {
    const adjInf = b.adjustedSpendingLimitType === 'INFINITE', apprInf = b.approvedSpendingLimitType === 'INFINITE';
    const raw = b.adjustedSpendingLimitMicros ?? b.approvedSpendingLimitMicros;
    const limit = (b.adjustedSpendingLimitMicros != null ? adjInf : apprInf) ? null : raw == null ? undefined : micros(raw);
    const end = b.approvedEndTimeType === 'FOREVER' ? null : (b.approvedEndDateTime || null);
    return { limit, served: micros(b.amountServedMicros), start: b.approvedStartDateTime || null, end };
  };
  const all = list.map(norm);
  const startMs = (b) => (b.start ? vnMs(b.start) : -Infinity), endMs = (b) => (b.end ? vnMs(b.end) : Infinity);
  const active = all.filter((b) => startMs(b) <= t && endMs(b) > t).sort((a, b) => startMs(b) - startMs(a))[0];
  if (active) return active.limit === undefined ? { ...active, limit: null, unknown: true } : active;
  const upcoming = all.filter((b) => startMs(b) > t).sort((a, b) => startMs(a) - startMs(b))[0];
  if (upcoming) return { ...upcoming, limit: upcoming.limit ?? null, upcoming: true };
  const last = all.sort((a, b) => endMs(b) - endMs(a))[0];
  return { limit: last.limit ?? null, served: last.served, start: last.start, end: last.end, expired: true };
}

// 9. Gợi ý của Google (Recommendations)
export async function fetchRecommendations() {
  const base = 'recommendation.resource_name, recommendation.type, recommendation.campaign, recommendation.ad_group';
  const rich = `${base}, recommendation.impact.base_metrics.cost_micros, recommendation.impact.potential_metrics.cost_micros,
    recommendation.impact.base_metrics.conversions, recommendation.impact.potential_metrics.conversions, recommendation.impact.base_metrics.clicks,
    recommendation.impact.potential_metrics.clicks, recommendation.campaign_budget_recommendation.current_budget_amount_micros,
    recommendation.campaign_budget_recommendation.recommended_budget_amount_micros, recommendation.keyword_recommendation.keyword.text,
    recommendation.keyword_recommendation.keyword.match_type`;
  let rows;
  try { rows = await adsQuery(`SELECT ${rich} FROM recommendation WHERE recommendation.dismissed = FALSE`); }
  catch (e) { soft(null)(e); rows = await adsQuery(`SELECT ${base} FROM recommendation WHERE recommendation.dismissed = FALSE`); }
  return rows.filter((r) => !r.recommendation.campaign || inScope(r.recommendation.campaign)).map((r) => { const x = r.recommendation, im = x.impact || {}, bm = im.baseMetrics || {}, pm = im.potentialMetrics || {};
    const cb = x.campaignBudgetRecommendation, kw = x.keywordRecommendation?.keyword;
    return { rn: x.resourceName, type: x.type, campaign_id: String(x.campaign || '').split('/').pop(), ad_group_id: String(x.adGroup || '').split('/').pop(),
      impact: { cost: micros(pm.costMicros) - micros(bm.costMicros), conv: Number(pm.conversions || 0) - Number(bm.conversions || 0), clicks: Number(pm.clicks || 0) - Number(bm.clicks || 0) },
      budget: cb ? { cur: micros(cb.currentBudgetAmountMicros), rec: micros(cb.recommendedBudgetAmountMicros) } : null,
      keyword: kw ? { text: kw.text, match: kw.matchType } : null }; });
}
// Lỗi từng thao tác (partialFailure) → câu tiếng Việt có mã lỗi, giống lỗi thường
function partialError(j, what) {
  const pf = j?.partialFailureError; if (!pf || (!pf.message && !pf.details)) return null;
  const a = adsFailure(pf);
  return new GoogleError(`${what}: ${a ? a.text : pf.message || 'Google từ chối'}`, { code: a?.code || 'PARTIAL_FAILURE', raw: JSON.stringify(pf).slice(0, 800) });
}
export async function applyRecommendation(rn) {
  const j = await gfetch(`${adsBase()}/recommendations:apply`, { operations: [{ resourceName: rn }], partialFailure: true }, adsHeaders());
  const e = partialError(j, 'Google không áp dụng được gợi ý'); if (e) throw e;
  return { ok: true };
}
export async function dismissRecommendation(rn) {
  const j = await gfetch(`${adsBase()}/recommendations:dismiss`, { operations: [{ resourceName: rn }], partialFailure: true }, adsHeaders());
  const e = partialError(j, 'Google không bỏ qua được gợi ý'); if (e) throw e;
  return { ok: true };
}

// 10. Thử nghiệm chiến dịch của Google (Experiments): chia 50/50 lượt xem giữa chiến dịch gốc và bản thử
export async function createCampaignExperiment({ name, campaignId, split = 50 }) {
  const cid = config.ads.customerId, camp = `customers/${cid}/campaigns/${Number(campaignId)}`;
  const e = await gfetch(`${adsBase()}/experiments:mutate`, { operations: [{ create: { name, suffix: '[thử nghiệm]', type: 'SEARCH_CUSTOM', status: 'SETUP' } }] }, adsHeaders());
  const rn = e.results?.[0]?.resourceName; if (!rn) throw new Error('Google không tạo được thử nghiệm');
  await gfetch(`${adsBase()}/experimentArms:mutate`, { operations: [
    { create: { experiment: rn, name: 'Gốc', control: true, trafficSplit: 100 - split, campaigns: [camp] } },
    { create: { experiment: rn, name: 'Bản thử', control: false, trafficSplit: split } }] }, adsHeaders());
  const arm = (await adsQuery(`SELECT experiment_arm.in_design_campaigns FROM experiment_arm WHERE experiment_arm.experiment = ${quoteGaql(rn)} AND experiment_arm.control = FALSE`))[0];
  const draft = arm?.experimentArm?.inDesignCampaigns?.[0];
  if (!draft) throw new Error('Google chưa tạo bản nháp của chiến dịch thử nghiệm');
  return { rn, draft };
}
// Đổi cách đặt giá thầu của bản nháp
export async function setDraftBidding(draftRn, { strategy, value }) {
  const v = Math.round(Number(value || 0) * 1e6);
  const spec = { tcpa: [{ maximizeConversions: { targetCpaMicros: v } }, 'maximize_conversions.target_cpa_micros'],
    maxclicks: [{ targetSpend: { cpcBidCeilingMicros: v } }, 'target_spend.cpc_bid_ceiling_micros'],
    troas: [{ maximizeConversionValue: { targetRoas: Number(value) } }, 'maximize_conversion_value.target_roas'] }[strategy];
  if (!spec) throw new Error('Cách đặt giá thầu không hợp lệ');
  await gfetch(`${adsBase()}/campaigns:mutate`, { operations: [{ update: { resourceName: draftRn, ...spec[0] }, updateMask: spec[1] }] }, adsHeaders());
}
// Đổi trang đích của mọi quảng cáo trong bản nháp
export async function setDraftFinalUrl(draftRn, url) {
  const ads = await adsQuery(`SELECT ad_group_ad.ad.resource_name FROM ad_group_ad WHERE campaign.resource_name = ${quoteGaql(draftRn)} AND ad_group_ad.status != 'REMOVED'`);
  const ops = ads.map((r) => ({ update: { resourceName: r.adGroupAd.ad.resourceName, finalUrls: [url] }, updateMask: 'final_urls' }));
  if (!ops.length) throw new Error('Bản nháp không có quảng cáo nào để đổi trang đích');
  await gfetch(`${adsBase()}/ads:mutate`, { operations: ops, partialFailure: true }, adsHeaders());
  return ops.length;
}
export const scheduleExperiment = (rn) => gfetch(`${ADS_ROOT()}/${rn}:scheduleExperiment`, {}, adsHeaders());
export const endExperiment = (rn) => gfetch(`${ADS_ROOT()}/${rn}:endExperiment`, {}, adsHeaders());
export const promoteExperiment = (rn) => gfetch(`${ADS_ROOT()}/${rn}:promoteExperiment`, {}, adsHeaders());
export async function removeExperiment(rn) { await gfetch(`${adsBase()}/experiments:mutate`, { operations: [{ remove: rn }] }, adsHeaders()); }
// Tình trạng + số liệu 2 nhánh từ ngày bắt đầu
export async function fetchExperiment(rn) {
  const ex = (await adsQuery(`SELECT experiment.status, experiment.start_date, experiment.end_date FROM experiment WHERE experiment.resource_name = ${quoteGaql(rn)}`))[0]?.experiment;
  if (!ex) return null;
  const arms = await adsQuery(`SELECT experiment_arm.control, experiment_arm.campaigns, experiment_arm.traffic_split FROM experiment_arm WHERE experiment_arm.experiment = ${quoteGaql(rn)}`);
  const out = { status: ex.status, start: ex.startDate || null, end: ex.endDate || null, arms: [] };
  const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  for (const a of arms) {
    const camp = a.experimentArm.campaigns?.[0] || '';
    let m = { impressions: 0, clicks: 0, cost: 0, conv: 0 };
    if (camp && out.start && out.start <= today) {
      const rows = await adsQuery(`SELECT metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM campaign
        WHERE campaign.resource_name = ${quoteGaql(camp)} AND segments.date BETWEEN '${out.start}' AND '${today}'`).catch(soft([]));
      for (const r of rows) { m.impressions += Number(r.metrics.impressions || 0); m.clicks += Number(r.metrics.clicks || 0); m.cost += micros(r.metrics.costMicros); m.conv += Number(r.metrics.conversions || 0); }
    }
    out.arms.push({ control: !!a.experimentArm.control, campaign: camp, campaign_id: camp.split('/').pop(), split: Number(a.experimentArm.trafficSplit || 0), ...m });
  }
  return out;
}

// 🔑 Gắn từ khóa vào link quảng cáo: thêm ag_kw={keyword}&ag_mt={matchtype} vào "Hậu tố URL cuối cùng" (final URL suffix)
export async function fetchUrlSuffixes() {
  const cust = (await adsQuery('SELECT customer.final_url_suffix FROM customer LIMIT 1'))[0]?.customer?.finalUrlSuffix || '';
  const camps = await adsQuery(`SELECT campaign.id, campaign.name, campaign.resource_name, campaign.final_url_suffix, campaign.advertising_channel_type FROM campaign
    WHERE campaign.status IN ('ENABLED', 'PAUSED')`);
  return { customer: cust, campaigns: camps.filter((c) => inScope(c.campaign.id)).map((c) => ({ id: String(c.campaign.id), name: c.campaign.name, rn: c.campaign.resourceName,
    suffix: c.campaign.finalUrlSuffix || '', channel: c.campaign.advertisingChannelType })) };
}
export async function setCustomerUrlSuffix(suffix) {
  await gfetch(`${adsBase()}:mutate`, { operation: { update: { resourceName: `customers/${config.ads.customerId}`, finalUrlSuffix: suffix }, updateMask: 'final_url_suffix' } }, adsHeaders());
}
export async function setCampaignUrlSuffixes(items) {
  if (!items.length) return 0;
  await gfetch(`${adsBase()}/campaigns:mutate`, { partialFailure: true, operations: items.map((i) => ({ update: { resourceName: i.rn, finalUrlSuffix: i.suffix }, updateMask: 'final_url_suffix' })) }, adsHeaders());
  return items.length;
}

// ---------------- 🧭 Trợ lý dựng chiến dịch (setup.js) ----------------
// Đọc cài đặt các chiến dịch đang chạy để soát "bẫy mặc định" của Google. Mỗi truy vấn phụ lỗi → bỏ qua phần đó (không chặn cả trang).
// RMF R.130 Báo cáo chiến lược giá thầu: mỗi chiến dịch đang chạy — loại, mục tiêu, trạng thái học, kết quả 30 ngày; kèm chiến lược danh mục (portfolio)
export async function fetchBiddingReport() {
  const rows = (await adsQuery(`SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign.bidding_strategy_type,
      campaign.bidding_strategy_system_status, campaign.bidding_strategy, campaign.maximize_conversions.target_cpa_micros, campaign.maximize_conversion_value.target_roas,
      campaign.target_cpa.target_cpa_micros, campaign.target_roas.target_roas, campaign.target_spend.cpc_bid_ceiling_micros,
      metrics.cost_micros, metrics.clicks, metrics.conversions, metrics.conversions_value
    FROM campaign WHERE campaign.status = 'ENABLED' AND segments.date DURING LAST_30_DAYS`)).filter((r) => inScope(r.campaign.id));
  const by = new Map();
  for (const r of rows) {
    const c = r.campaign, m = r.metrics || {}, id = String(c.id);
    const x = by.get(id) || { id, name: c.name, type: c.advertisingChannelType || '', strategy: c.biddingStrategyType || '', status: c.biddingStrategySystemStatus || '',
      portfolio: c.biddingStrategy || null,
      target_cpa: micros(c.maximizeConversions?.targetCpaMicros || c.targetCpa?.targetCpaMicros) || null,
      target_roas: Number(c.maximizeConversionValue?.targetRoas || c.targetRoas?.targetRoas) || null,
      cpc_ceiling: micros(c.targetSpend?.cpcBidCeilingMicros) || null, cost: 0, clicks: 0, conversions: 0, value: 0 };
    x.cost += micros(m.costMicros); x.clicks += Number(m.clicks || 0); x.conversions += Number(m.conversions || 0); x.value += Number(m.conversionsValue || 0);
    by.set(id, x);
  }
  let portfolios = [];
  try {
    portfolios = (await adsQuery('SELECT bidding_strategy.id, bidding_strategy.name, bidding_strategy.type, bidding_strategy.status, bidding_strategy.campaign_count FROM bidding_strategy'))
      .map((r) => ({ id: String(r.biddingStrategy.id), name: r.biddingStrategy.name, type: r.biddingStrategy.type || '', status: r.biddingStrategy.status || '', campaigns: Number(r.biddingStrategy.campaignCount || 0) }));
  } catch { portfolios = []; }
  const campaigns = [...by.values()].map((x) => ({ ...x, cpa: x.conversions ? x.cost / x.conversions : null, roas: x.cost ? x.value / x.cost : null })).sort((a, b) => b.cost - a.cost);
  return { campaigns, portfolios, at: Date.now() };
}

export async function fetchCampaignSetup() {
  const camps = (await adsQuery(`SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign.bidding_strategy_type,
      campaign.network_settings.target_google_search, campaign.network_settings.target_search_network, campaign.network_settings.target_content_network,
      campaign.geo_target_type_setting.positive_geo_target_type, campaign_budget.amount_micros
    FROM campaign WHERE campaign.status = 'ENABLED'`)).filter((r) => inScope(r.campaign.id)).map((r) => {
    const c = r.campaign, n = c.networkSettings || {};
    return { id: String(c.id), name: c.name, type: c.advertisingChannelType || '', bidding: c.biddingStrategyType || '', budget: micros(r.campaignBudget?.amountMicros),
      search: !!n.targetGoogleSearch, partners: !!n.targetSearchNetwork, display: !!n.targetContentNetwork, geoType: c.geoTargetTypeSetting?.positiveGeoTargetType || '',
      learning: '', start: '', crit: { LOCATION: 0, PROXIMITY: 0, LANGUAGE: 0, AD_SCHEDULE: 0 }, assets: {} };
  });
  const by = new Map(camps.map((c) => [c.id, c])), warn = [];
  const opt = async (what, fn) => { try { await fn(); } catch (e) { warn.push(`${what}: ${e.message}`.slice(0, 200)); } };
  await opt('Trạng thái học', async () => { for (const r of await adsQuery("SELECT campaign.id, campaign.bidding_strategy_system_status FROM campaign WHERE campaign.status = 'ENABLED'")) {
    const c = by.get(String(r.campaign.id)); if (c) c.learning = r.campaign.biddingStrategySystemStatus || ''; } });
  await opt('Ngày bắt đầu', async () => { for (const r of await adsQuery("SELECT campaign.id, campaign.start_date_time FROM campaign WHERE campaign.status = 'ENABLED'")) {
    const c = by.get(String(r.campaign.id)); if (c) c.start = String(r.campaign.startDateTime || '').slice(0, 10); } });
  await opt('Vùng / ngôn ngữ / lịch', async () => { for (const r of await adsQuery(`SELECT campaign.id, campaign_criterion.type, campaign_criterion.negative FROM campaign_criterion
      WHERE campaign.status = 'ENABLED' AND campaign_criterion.type IN ('LOCATION', 'PROXIMITY', 'LANGUAGE', 'AD_SCHEDULE')`)) {
    const c = by.get(String(r.campaign.id)), k = r.campaignCriterion?.type; if (c && k && !r.campaignCriterion.negative) c.crit[k] = (c.crit[k] || 0) + 1; } });
  let account = {};
  await opt('Tiện ích', async () => {
    for (const r of await adsQuery("SELECT campaign.id, campaign_asset.field_type FROM campaign_asset WHERE campaign.status = 'ENABLED' AND campaign_asset.status = 'ENABLED'")) {
      const c = by.get(String(r.campaign.id)), f = r.campaignAsset?.fieldType; if (c && f) c.assets[f] = (c.assets[f] || 0) + 1; }
    for (const r of await adsQuery("SELECT customer_asset.field_type FROM customer_asset WHERE customer_asset.status = 'ENABLED'")) { const f = r.customerAsset?.fieldType; if (f) account[f] = (account[f] || 0) + 1; }
  });
  let autoApply = null;
  await opt('Tự áp dụng gợi ý', async () => { autoApply = (await adsQuery('SELECT recommendation_subscription.type, recommendation_subscription.status FROM recommendation_subscription'))
    .filter((r) => r.recommendationSubscription?.status === 'ENABLED').map((r) => r.recommendationSubscription.type); });
  let tagging = null;
  await opt('Tự gắn thẻ', async () => { tagging = (await fetchTrackingSettings()).autoTagging ?? null; });
  return { campaigns: camps, accountAssets: account, autoApply, autoTagging: tagging, warnings: warn };
}

// Sửa nhanh 1 cài đặt chiến dịch (người dùng bấm "Sửa giúp")
export async function fixCampaignSetting(campaignId, kind) {
  const rn = `customers/${config.ads.customerId}/campaigns/${Number(campaignId)}`;
  const M = { display: [{ networkSettings: { targetContentNetwork: false } }, 'network_settings.target_content_network'],
    partners: [{ networkSettings: { targetSearchNetwork: false } }, 'network_settings.target_search_network'],
    presence: [{ geoTargetTypeSetting: { positiveGeoTargetType: 'PRESENCE' } }, 'geo_target_type_setting.positive_geo_target_type'] }[kind];
  if (!M) throw new Error('Không sửa được mục này tự động');
  await gfetch(`${adsBase()}/campaigns:mutate`, { operations: [{ update: { resourceName: rn, ...M[0] }, updateMask: M[1] }] }, adsHeaders());
  return { ok: true };
}

// Tìm mã vùng của Google theo tên (vd "Hà Nội", "Hồ Chí Minh") — chỉ trong Việt Nam
export async function suggestGeo(names) {
  const j = await gfetch(`${ADS_ROOT()}/geoTargetConstants:suggest`, { locale: 'vi', countryCode: 'VN', locationNames: { names: names.slice(0, 20) } }, adsHeaders());
  return (j.geoTargetConstantSuggestions || []).map((s) => ({ rn: s.geoTargetConstant?.resourceName, name: s.geoTargetConstant?.name, type: s.geoTargetConstant?.targetType, q: s.searchTerm }))
    .filter((x) => x.rn && x.type !== 'Country');
}

// Tạo 1 chiến dịch Tìm kiếm hoàn chỉnh ở trạng thái TẠM DỪNG: ngân sách, cài đặt chuẩn, vùng, tiếng Việt, phủ định, nhóm + từ khóa + mẫu quảng cáo.
// Gửi 1 lần (nguyên khối): lỗi bất kỳ chỗ nào → không tạo gì cả.
// where[i] = mục trên biểu mẫu ứng với lệnh thứ i (để ánh xạ lỗi của Google về đúng ô).
export function buildSearchOps(p, cid = config.ads.customerId) {
  const R = (k, id) => `customers/${cid}/${k}/${id}`, ops = [], where = [];
  const push = (op, field) => { ops.push(op); where.push(field); };
  push({ campaignBudgetOperation: { create: { resourceName: R('campaignBudgets', -1), name: p.budgetName || `${p.name} – ngân sách #${Date.now().toString(36)}`, amountMicros: String(Math.round(p.budget) * 1e6), deliveryMethod: 'STANDARD', explicitlyShared: false } } }, 'budget');
  // RMF C.96/97/98: chiến lược giá thầu chọn khi tạo; mặc định Tối đa hoá lượt click (có trần giá click nếu nhập)
  const st = p.bidding?.strategy || 'maxclicks', tg = Number(p.bidding?.target) || 0;
  const bid = st === 'maxconv' ? { maximizeConversions: {} }
    : st === 'tcpa' ? { maximizeConversions: { targetCpaMicros: String(Math.round(tg) * 1e6) } }
    : st === 'troas' ? { maximizeConversionValue: { targetRoas: tg } }
    : p.maxCpc ? { targetSpend: { cpcBidCeilingMicros: String(Math.round(p.maxCpc) * 1e6) } } : { targetSpend: {} };
  if ((st === 'tcpa' && !(tg >= 1000)) || (st === 'troas' && !(tg > 0))) throw new GoogleError('Thiếu mục tiêu giá thầu — chưa tạo gì', { code: 'NO_BID_TARGET' });
  push({ campaignOperation: { create: { resourceName: R('campaigns', -2), name: p.name, status: 'PAUSED', advertisingChannelType: 'SEARCH', campaignBudget: R('campaignBudgets', -1),
    networkSettings: { targetGoogleSearch: true, targetSearchNetwork: false, targetContentNetwork: false, targetPartnerSearchNetwork: false },
    geoTargetTypeSetting: { positiveGeoTargetType: 'PRESENCE', negativeGeoTargetType: 'PRESENCE' }, containsEuPoliticalAdvertising: 'DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING', ...bid } } }, 'name');
  const camp = R('campaigns', -2);
  // Toàn Việt Nam (2704) CHỈ khi người dùng chọn rõ — thiếu vùng mà không chọn rõ thì từ chối, không tự rơi về toàn quốc
  if (!p.geo?.length && !p.nationwide) throw new GoogleError('Chưa có địa bàn khớp — chưa tạo gì', { code: 'NO_GEO' });
  for (const g of (p.geo?.length ? p.geo : ['geoTargetConstants/2704'])) push({ campaignCriterionOperation: { create: { campaign: camp, location: { geoTargetConstant: g } } } }, 'area');
  for (const l of (p.languages?.length ? p.languages : ['languageConstants/1040'])) push({ campaignCriterionOperation: { create: { campaign: camp, language: { languageConstant: l } } } }, 'language');
  // Lịch chạy (giờ có người nghe máy) — không có thì chạy cả ngày
  for (const x of p.schedule || []) push({ campaignCriterionOperation: { create: { campaign: camp, adSchedule: { dayOfWeek: x.day, startHour: x.from, startMinute: 'ZERO', endHour: x.to, endMinute: 'ZERO' } } } }, 'hours');
  (p.negatives || []).forEach((w, i) => push({ campaignCriterionOperation: { create: { campaign: camp, negative: true, keyword: { text: w, matchType: 'PHRASE' } } } }, `negatives.${i}`));
  p.groups.forEach((g, i) => {
    const ag = R('adGroups', -10 - i);
    push({ adGroupOperation: { create: { resourceName: ag, campaign: camp, name: g.name, status: 'ENABLED', type: 'SEARCH_STANDARD' } } }, `groups.${i}.name`);
    g.keywords.forEach((k, j) => push({ adGroupCriterionOperation: { create: { adGroup: ag, status: 'ENABLED', keyword: { text: k.text, matchType: k.match } } } }, `groups.${i}.keywords.${j}`));
    if (g.ad) push({ adGroupAdOperation: { create: { adGroup: ag, status: 'ENABLED', ad: { finalUrls: [g.final_url], responsiveSearchAd: {
      headlines: g.ad.headlines.map((text) => ({ text })), descriptions: g.ad.descriptions.map((text) => ({ text })), ...(g.ad.path1 ? { path1: g.ad.path1 } : {}), ...(g.ad.path1 && g.ad.path2 ? { path2: g.ad.path2 } : {}) } } } } }, `groups.${i}.ad`);
  });
  return { ops, where };
}
// Lỗi của Google (GoogleAdsFailure) → [{ field, message, code }] theo vị trí lệnh + đường dẫn trường (vd tiêu đề thứ 3 của nhóm 2)
export function mapAdsErrors(details, where = []) {
  const out = [];
  for (const d of Array.isArray(details) ? details : []) for (const e of d?.errors || []) {
    const path = e.location?.fieldPathElements || [];
    const i = path.find((x) => x.fieldName === 'mutate_operations')?.index;
    let field = Number.isInteger(i) ? where[i] || 'google' : 'google';
    const sub = path.find((x) => (x.fieldName === 'headlines' || x.fieldName === 'descriptions') && Number.isInteger(x.index));
    if (sub && /^groups\.\d+\.ad$/.test(field)) field += `.${sub.fieldName}.${sub.index}`;
    if (path.some((x) => x.fieldName === 'final_urls') && /^groups\.\d+\.ad$/.test(field)) field = field.replace(/\.ad$/, '.final_url');
    const code = Object.entries(e.errorCode || {}).map(([k, v]) => `${k}.${v}`)[0] || '';
    out.push({ field, code, message: `${e.message || 'Google từ chối'}${e.trigger?.stringValue ? ` ("${String(e.trigger.stringValue).slice(0, 60)}")` : ''}` });
  }
  return out;
}
export async function createSearchCampaign(p) {
  const cid = config.ads.customerId, { ops, where } = buildSearchOps(p, cid);
  try {
    const j = await gfetch(`${adsBase()}/googleAds:mutate`, { mutateOperations: ops, ...(p.validateOnly ? { validateOnly: true } : {}) }, adsHeaders());
    if (p.validateOnly) return { ok: true, validateOnly: true, operations: ops.length };
    const rn = (j.mutateOperationResponses || []).map((x) => x.campaignResult?.resourceName).find(Boolean) || '';
    return { ok: true, campaignId: rn.split('/').pop(), operations: ops.length };
  } catch (e) { if (e.details) e.fields = mapAdsErrors(e.details, where); throw e; }
}
// Đối soát sau khi gửi lệnh tạo mà chưa rõ kết quả (hết giờ chờ): tìm chiến dịch theo tên ngân sách duy nhất đã gửi kèm
export async function findCampaignByBudgetName(budgetName) {
  const rows = await adsQuery(`SELECT campaign.id, campaign.name, campaign.status FROM campaign WHERE campaign_budget.name = ${quoteGaql(budgetName)} AND campaign.status != 'REMOVED' LIMIT 5`);
  return rows.map((r) => ({ id: String(r.campaign.id), name: r.campaign.name, status: r.campaign.status }));
}
// Tiền tệ của tài khoản Google Ads (đối chiếu với tiền tệ trong bản nháp trước khi tạo)
export async function fetchAccountCurrency() {
  const [r] = await adsQuery('SELECT customer.currency_code, customer.descriptive_name FROM customer LIMIT 1');
  return { currency: r?.customer?.currencyCode || '', name: r?.customer?.descriptiveName || '' };
}

// Thêm tiện ích (chú thích, đường liên kết, đoạn nội dung có cấu trúc, số điện thoại) cho các chiến dịch
export async function addCampaignAssets(campaignIds, a) {
  const cid = config.ads.customerId, assets = [];
  for (const t of a.callouts || []) assets.push([{ calloutAsset: { calloutText: t } }, 'CALLOUT']);
  for (const s of a.sitelinks || []) assets.push([{ finalUrls: [s.url], sitelinkAsset: { linkText: s.text, ...(s.d1 && s.d2 ? { description1: s.d1, description2: s.d2 } : {}) } }, 'SITELINK']);
  if (a.phone) assets.push([{ callAsset: { countryCode: 'VN', phoneNumber: a.phone } }, 'CALL']);
  const run = async (list) => {
    if (!list.length) return 0;
    const ops = list.map(([asset], i) => ({ assetOperation: { create: { resourceName: `customers/${cid}/assets/${-1 - i}`, ...asset } } }));
    for (const c of campaignIds) list.forEach(([, f], i) => ops.push({ campaignAssetOperation: { create: { campaign: `customers/${cid}/campaigns/${Number(c)}`, asset: `customers/${cid}/assets/${-1 - i}`, fieldType: f } } }));
    await gfetch(`${adsBase()}/googleAds:mutate`, { mutateOperations: ops }, adsHeaders());
    return list.length;
  };
  let n = await run(assets), snippetNote = '';
  if (a.snippet?.values?.length >= 3) {
    // Tiêu đề đoạn nội dung phải đúng danh sách của Google → thử tiếng Việt trước, không được thì dùng tiếng Anh
    for (const header of [a.snippet.header || 'Dịch vụ', 'Services']) {
      try { n += await run([[{ structuredSnippetAsset: { header, values: a.snippet.values } }, 'STRUCTURED_SNIPPET']]); snippetNote = header; break; } catch (e) { snippetNote = 'lỗi: ' + e.message; }
    }
  }
  return { ok: true, added: n, snippet: snippetNote };
}

// Chiến dịch Tìm kiếm đang TẠM DỪNG (để kiểm tra trước khi bật)
export async function listPausedSearch() {
  return (await adsQuery(`SELECT campaign.id, campaign.name, campaign_budget.amount_micros FROM campaign
    WHERE campaign.status = 'PAUSED' AND campaign.advertising_channel_type = 'SEARCH' ORDER BY campaign.id DESC LIMIT 50`))
    .filter((r) => inScope(r.campaign.id)).map((r) => ({ id: String(r.campaign.id), name: r.campaign.name, budget: micros(r.campaignBudget?.amountMicros) }));
}

// Đọc đủ thông tin 1 chiến dịch để kiểm tra trước khi bật: mạng, vùng, ngôn ngữ, lịch, phủ định, nhóm, từ khóa, quảng cáo (duyệt / sức mạnh), tiện ích
export async function fetchLaunchCheck(campaignId) {
  const id = Number(campaignId);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Chiến dịch không hợp lệ');
  const [r] = await adsQuery(`SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign.bidding_strategy_type,
      campaign.network_settings.target_search_network, campaign.network_settings.target_content_network,
      campaign.geo_target_type_setting.positive_geo_target_type, campaign_budget.amount_micros FROM campaign WHERE campaign.id = ${id}`);
  if (!r || !inScope(r.campaign.id)) throw new Error('Không tìm thấy chiến dịch');
  const c = r.campaign, n = c.networkSettings || {}, warn = [];
  const out = { id: String(c.id), name: c.name, status: c.status, type: c.advertisingChannelType || '', bidding: c.biddingStrategyType || '', budget: micros(r.campaignBudget?.amountMicros),
    partners: !!n.targetSearchNetwork, display: !!n.targetContentNetwork, geoType: c.geoTargetTypeSetting?.positiveGeoTargetType || '',
    crit: { LOCATION: 0, PROXIMITY: 0, LANGUAGE: 0, AD_SCHEDULE: 0, NEGATIVE: 0 }, groups: [], assets: {}, accountAssets: {}, warnings: warn };
  const opt = async (what, fn) => { try { await fn(); } catch (e) { warn.push(`${what}: ${e.message}`.slice(0, 200)); } };
  await opt('Vùng / ngôn ngữ / lịch', async () => { for (const x of await adsQuery(`SELECT campaign_criterion.type, campaign_criterion.negative FROM campaign_criterion WHERE campaign.id = ${id}`)) {
    const k = x.campaignCriterion?.type; if (!k) continue; if (x.campaignCriterion.negative) { if (k === 'KEYWORD') out.crit.NEGATIVE++; } else out.crit[k] = (out.crit[k] || 0) + 1; } });
  const by = new Map();
  await opt('Nhóm quảng cáo', async () => { for (const x of await adsQuery(`SELECT ad_group.id, ad_group.name, ad_group.status FROM ad_group WHERE campaign.id = ${id} AND ad_group.status != 'REMOVED'`)) {
    const gp = { id: String(x.adGroup.id), name: x.adGroup.name, status: x.adGroup.status, keywords: 0, ads: [] }; by.set(gp.id, gp); out.groups.push(gp); } });
  await opt('Từ khóa', async () => { for (const x of await adsQuery(`SELECT ad_group.id, ad_group_criterion.criterion_id FROM ad_group_criterion WHERE campaign.id = ${id}
      AND ad_group_criterion.type = 'KEYWORD' AND ad_group_criterion.negative = FALSE AND ad_group_criterion.status != 'REMOVED'`)) { const gp = by.get(String(x.adGroup.id)); if (gp) gp.keywords++; } });
  await opt('Quảng cáo', async () => { for (const x of await adsQuery(`SELECT ad_group.id, ad_group_ad.ad.id, ad_group_ad.status, ad_group_ad.ad_strength, ad_group_ad.ad.final_urls,
      ad_group_ad.policy_summary.approval_status, ad_group_ad.policy_summary.review_status, ad_group_ad.policy_summary.policy_topic_entries FROM ad_group_ad WHERE campaign.id = ${id} AND ad_group_ad.status != 'REMOVED'`)) {
    const gp = by.get(String(x.adGroup.id)), a = x.adGroupAd || {}, ps = a.policySummary || {};
    if (gp) gp.ads.push({ id: String(a.ad?.id || ''), status: a.status, strength: a.adStrength || '', approval: ps.approvalStatus || '', review: ps.reviewStatus || '',
      topics: (ps.policyTopicEntries || []).map((t) => t.topic).filter(Boolean).slice(0, 5), url: (a.ad?.finalUrls || [])[0] || '' }); } });
  await opt('Tiện ích', async () => {
    for (const x of await adsQuery(`SELECT campaign_asset.field_type FROM campaign_asset WHERE campaign.id = ${id} AND campaign_asset.status = 'ENABLED'`)) { const f = x.campaignAsset?.fieldType; if (f) out.assets[f] = (out.assets[f] || 0) + 1; }
    for (const x of await adsQuery("SELECT customer_asset.field_type FROM customer_asset WHERE customer_asset.status = 'ENABLED'")) { const f = x.customerAsset?.fieldType; if (f) out.accountAssets[f] = (out.accountAssets[f] || 0) + 1; }
  });
  return out;
}

// ================= F3.1 Sửa bằng 1 nút: tạm dừng / bật từ khóa, quảng cáo; gỡ từ khóa phủ định =================
const idNum = (v) => { const n = String(v ?? '').trim(); if (!/^\d+$/.test(n)) throw new GoogleError(`Mã không hợp lệ: ${v}`); return n; };

// Tạm dừng / bật 1 từ khóa (ad_group_criterion)
export async function setKeywordStatus(adGroupId, criterionId, status) {
  if (!['PAUSED', 'ENABLED'].includes(status)) throw new GoogleError(`Trạng thái không hợp lệ: ${status}`);
  const ag = idNum(adGroupId), cr = idNum(criterionId);
  const cur = (await adsQuery(`SELECT campaign.id, campaign.name, ad_group_criterion.status, ad_group_criterion.keyword.text FROM ad_group_criterion
    WHERE ad_group.id = ${ag} AND ad_group_criterion.criterion_id = ${cr}`))[0];
  if (!cur) return { ok: false, message: 'Không tìm thấy từ khóa (có thể đã bị xóa)' };
  const kw = cur.adGroupCriterion?.keyword?.text || cr;
  if (cur.adGroupCriterion?.status === status) return { ok: true, unchanged: true, message: `Từ khóa "${kw}" đã ${status === 'PAUSED' ? 'tạm dừng' : 'đang chạy'} từ trước` };
  return logged({ kind: 'keyword', campaignId: String(cur.campaign.id), campaignName: cur.campaign.name, before: { keyword: kw, status: cur.adGroupCriterion?.status }, after: { keyword: kw, status } }, async () => {
    await gfetch(`${adsBase()}/adGroupCriteria:mutate`, {
      operations: [{ update: { resourceName: `customers/${config.ads.customerId}/adGroupCriteria/${ag}~${cr}`, status }, updateMask: 'status' }],
    }, adsHeaders());
    return { ok: true, message: `${status === 'PAUSED' ? 'Đã tạm dừng' : 'Đã bật lại'} từ khóa "${kw}"` };
  });
}

// Quảng cáo đang chạy có link cuối = 1 trong các url (so khớp bỏ dấu / cuối và phần sau #)
export async function findAdsByUrl(urls) {
  const key = (u) => String(u || '').split('#')[0].replace(/\/+$/, '').toLowerCase();
  const want = new Set(urls.map(key));
  const rows = await adsQuery(`SELECT campaign.id, campaign.name, ad_group.id, ad_group.name, ad_group_ad.ad.id, ad_group_ad.ad.final_urls FROM ad_group_ad
    WHERE ad_group_ad.status = 'ENABLED' AND ad_group.status = 'ENABLED' AND campaign.status = 'ENABLED'`);
  return rows.filter((r) => inScope(r.campaign.id) && (r.adGroupAd?.ad?.finalUrls || []).some((u) => want.has(key(u))))
    .map((r) => ({ campaign_id: String(r.campaign.id), campaign_name: r.campaign.name, ad_group_id: String(r.adGroup.id), ad_group_name: r.adGroup.name,
      ad_id: String(r.adGroupAd.ad.id), url: r.adGroupAd.ad.finalUrls[0] }));
}

// Tạm dừng / bật nhiều quảng cáo: items [{ad_group_id, ad_id, campaign_id, campaign_name}]
export async function setAdsStatus(items, status) {
  if (!['PAUSED', 'ENABLED'].includes(status)) throw new GoogleError(`Trạng thái không hợp lệ: ${status}`);
  if (!items.length) return { ok: true, done: 0, message: 'Không có quảng cáo nào' };
  const ops = items.map((a) => ({ update: { resourceName: `customers/${config.ads.customerId}/adGroupAds/${idNum(a.ad_group_id)}~${idNum(a.ad_id)}`, status }, updateMask: 'status' }));
  const c0 = items[0];
  return logged({ kind: 'ad', campaignId: items.length === 1 ? c0.campaign_id : '', campaignName: items.length === 1 ? c0.campaign_name : `${items.length} quảng cáo`,
    before: { ads: items.length, status: status === 'PAUSED' ? 'ENABLED' : 'PAUSED' }, after: { ads: items.length, status } }, async () => {
    const j = await gfetch(`${adsBase()}/adGroupAds:mutate`, { operations: ops, partialFailure: true }, adsHeaders());
    const bad = (j.partialFailureError?.details || []).flatMap((d) => d.errors || []).length;
    return { ok: bad < items.length, done: items.length - bad, message: `${status === 'PAUSED' ? 'Đã tạm dừng' : 'Đã bật lại'} ${items.length - bad} quảng cáo${bad ? `, ${bad} lỗi` : ''}` };
  });
}

// Gỡ từ khóa phủ định cấp chiến dịch: items [{campaign_id, text, match_type}]
export async function removeCampaignNegatives(items) {
  const byCamp = new Map();
  for (const it of items) { const c = idNum(it.campaign_id); byCamp.set(c, [...(byCamp.get(c) || []), it]); }
  const names = [];
  for (const [cid, list] of byCamp) {
    const rows = await adsQuery(`SELECT campaign_criterion.resource_name, campaign_criterion.keyword.text, campaign_criterion.keyword.match_type FROM campaign_criterion
      WHERE campaign.id = ${cid} AND campaign_criterion.negative = TRUE AND campaign_criterion.type = 'KEYWORD'`);
    const want = new Set(list.map((x) => `${String(x.text).toLowerCase()}|${x.match_type}`));
    for (const r of rows) { const k = r.campaignCriterion?.keyword; if (k && want.has(`${String(k.text).toLowerCase()}|${k.matchType}`)) names.push(r.campaignCriterion.resourceName); }
  }
  if (!names.length) return { ok: true, removed: 0, message: 'Không tìm thấy từ khóa phủ định nào để gỡ (có thể đã bị gỡ)' };
  await gfetch(`${adsBase()}/campaignCriteria:mutate`, { operations: names.map((n) => ({ remove: n })) }, adsHeaders());
  return { ok: true, removed: names.length, message: `Đã gỡ ${names.length} từ khóa phủ định` };
}

// ================= F3.2 Soi Performance Max & AI Max =================
// Mỗi phần hỏi riêng: phiên bản API cũ / tài khoản không có PMax thì phần đó trả null, không làm hỏng phần khác.
const PMAX = "campaign.advertising_channel_type = 'PERFORMANCE_MAX'";
const between = (from, to) => `segments.date BETWEEN '${from}' AND '${to}'`;
const mOf = (m = {}) => ({ impressions: Number(m.impressions || 0), clicks: Number(m.clicks || 0), cost: micros(m.costMicros), conversions: Number(m.conversions || 0), value: Number(m.conversionsValue || 0) });
const tryQ = async (q) => { try { return await adsQuery(q); } catch (e) { soft(null)(e); return null; } };

// Chi tiêu PMax theo kênh: Tìm kiếm, YouTube, Hiển thị (CONTENT), Gmail, Discover, Maps…
export async function fetchPmaxChannels(from, to) {
  const rows = await tryQ(`SELECT campaign.id, campaign.name, segments.ad_network_type, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.conversions_value
    FROM campaign WHERE ${PMAX} AND ${between(from, to)}`);
  return rows && rows.filter((r) => inScope(r.campaign.id)).map((r) => ({ campaign_id: String(r.campaign.id), campaign_name: r.campaign.name, network: r.segments?.adNetworkType || 'UNKNOWN', ...mOf(r.metrics) }));
}

// Cụm từ tìm kiếm của PMax (cấp chiến dịch). Bản API chưa có chi phí ở view này → hỏi lại không có chi phí.
export async function fetchPmaxSearchTerms(from, to) {
  const sel = (cost) => `SELECT campaign.id, campaign.name, campaign_search_term_view.search_term, metrics.impressions, metrics.clicks${cost ? ', metrics.cost_micros' : ''}, metrics.conversions
    FROM campaign_search_term_view WHERE ${PMAX} AND ${between(from, to)} AND metrics.clicks > 0`;
  const rows = (await tryQ(sel(true))) || (await tryQ(sel(false)));
  return rows && rows.filter((r) => inScope(r.campaign.id) && r.campaignSearchTermView?.searchTerm).map((r) => ({ campaign_id: String(r.campaign.id), campaign_name: r.campaign.name,
    term: r.campaignSearchTermView.searchTerm, ...mOf(r.metrics), hasCost: r.metrics?.costMicros !== undefined }));
}

// Nhóm tài sản: độ mạnh quảng cáo, trạng thái, chi phí / chuyển đổi; tài sản từng nhóm (loại, trạng thái, bị từ chối)
export async function fetchPmaxAssetGroups(from, to) {
  const groups = await tryQ(`SELECT campaign.id, campaign.name, asset_group.id, asset_group.name, asset_group.status, asset_group.ad_strength, asset_group.primary_status,
      metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.conversions_value
    FROM asset_group WHERE ${PMAX} AND asset_group.status = 'ENABLED' AND campaign.status = 'ENABLED' AND ${between(from, to)}`);
  if (!groups) return null;
  const assets = (await tryQ(`SELECT campaign.id, asset_group.id, asset_group_asset.field_type, asset_group_asset.status, asset_group_asset.primary_status,
      asset_group_asset.policy_summary.approval_status, asset.text_asset.text, asset.name
    FROM asset_group_asset WHERE ${PMAX} AND asset_group.status = 'ENABLED' AND asset_group_asset.status = 'ENABLED'`)) || [];
  const byGroup = new Map();
  for (const a of assets) {
    if (!inScope(a.campaign.id)) continue;
    const k = String(a.assetGroup.id), x = a.assetGroupAsset || {};
    byGroup.set(k, [...(byGroup.get(k) || []), { field: x.fieldType || '', status: x.primaryStatus || '', approval: x.policySummary?.approvalStatus || '', text: a.asset?.textAsset?.text || a.asset?.name || '' }]);
  }
  const out = new Map();
  for (const r of groups.filter((x) => inScope(x.campaign.id))) {
    const id = String(r.assetGroup.id), cur = out.get(id) || { campaign_id: String(r.campaign.id), campaign_name: r.campaign.name, id, name: r.assetGroup.name,
      strength: r.assetGroup.adStrength || '', status: r.assetGroup.primaryStatus || '', impressions: 0, clicks: 0, cost: 0, conversions: 0, value: 0, assets: byGroup.get(id) || [] };
    const m = mOf(r.metrics); for (const k of ['impressions', 'clicks', 'cost', 'conversions', 'value']) cur[k] += m[k];
    out.set(id, cur);
  }
  return [...out.values()];
}

// AI Max cho chiến dịch Tìm kiếm: chiến dịch nào bật, cụm từ tìm kiếm theo nguồn khớp (từ khóa của bạn / AI Max mở rộng / AI Max không từ khóa)
export async function fetchAiMax(from, to) {
  const camps = await tryQ("SELECT campaign.id, campaign.name, campaign.ai_max_setting.enable_ai_max FROM campaign WHERE campaign.advertising_channel_type = 'SEARCH' AND campaign.status = 'ENABLED'");
  if (!camps) return null;
  const on = camps.filter((c) => inScope(c.campaign.id) && c.campaign.aiMaxSetting?.enableAiMax).map((c) => ({ campaign_id: String(c.campaign.id), campaign_name: c.campaign.name }));
  if (!on.length) return { campaigns: [], terms: [] };
  const rows = (await tryQ(`SELECT campaign.id, campaign.name, search_term_view.search_term, segments.search_term_match_source, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions
    FROM search_term_view WHERE campaign.id IN (${on.map((c) => Number(c.campaign_id)).join(',')}) AND ${between(from, to)} AND metrics.impressions > 0`)) || [];
  return { campaigns: on, terms: rows.map((r) => ({ campaign_id: String(r.campaign.id), campaign_name: r.campaign.name, term: r.searchTermView?.searchTerm || '',
    source: r.segments?.searchTermMatchSource || 'UNKNOWN', ...mOf(r.metrics) })).filter((x) => x.term) };
}

// ================= F3.3 Thử nghiệm mẫu quảng cáo =================
// Số liệu từng mẫu quảng cáo của chiến dịch Tìm kiếm (gộp cả khoảng ngày) + nội dung RSA để hiện và so sánh
export async function fetchAdTests(from, to) {
  const rows = await adsQuery(`SELECT campaign.id, campaign.name, ad_group.id, ad_group.name, ad_group_ad.ad.id, ad_group_ad.ad.type, ad_group_ad.status, ad_group_ad.ad_strength,
      ad_group_ad.ad.final_urls, ad_group_ad.ad.responsive_search_ad.headlines, ad_group_ad.ad.responsive_search_ad.descriptions,
      metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions
    FROM ad_group_ad WHERE campaign.advertising_channel_type = 'SEARCH' AND campaign.status = 'ENABLED' AND ad_group.status = 'ENABLED'
      AND ad_group_ad.status IN ('ENABLED', 'PAUSED') AND segments.date BETWEEN '${from}' AND '${to}'`);
  const txt = (a) => (a || []).map((x) => x.text).filter(Boolean);
  return rows.filter((r) => inScope(r.campaign.id)).map((r) => {
    const a = r.adGroupAd || {}, ad = a.ad || {}, m = r.metrics || {};
    return { campaign_id: String(r.campaign.id), campaign_name: r.campaign.name, ad_group_id: String(r.adGroup.id), ad_group_name: r.adGroup.name, ad_id: String(ad.id),
      type: ad.type || '', status: a.status || '', strength: a.adStrength || '', final_url: (ad.finalUrls || [])[0] || '',
      headlines: txt(ad.responsiveSearchAd?.headlines), descriptions: txt(ad.responsiveSearchAd?.descriptions),
      impressions: Number(m.impressions || 0), clicks: Number(m.clicks || 0), cost: micros(m.costMicros), conversions: Number(m.conversions || 0) };
  });
}

// ================= RMF bổ sung: R.40 · M.10 · M.110 · M.140 · C.190 · C.75 · C.65 =================
const campRn = (id) => `customers/${config.ads.customerId}/campaigns/${idNum(id)}`;
async function campHead(id) {
  const r = (await adsQuery(`SELECT campaign.id, campaign.name, campaign.status, campaign.start_date_time, campaign.end_date_time FROM campaign WHERE campaign.id = ${idNum(id)}`))[0];
  if (!r || !inScope(r.campaign.id)) return null;
  const c = r.campaign;
  return { id: String(c.id), name: c.name, status: c.status, start: String(c.startDateTime || '').slice(0, 10), end: (String(c.endDateTime || '').slice(0, 10)).replace(/^2037-12-30$/, '') }; // 2037-12-30 = không có ngày kết thúc
}

// R.40 (mẫu quảng cáo) + M.140 (từ khoá có giá thầu) của 1 chiến dịch, số liệu 30 ngày
export async function fetchCampaignManage(campaignId) {
  const id = idNum(campaignId), head = await campHead(id);
  if (!head) throw new GoogleError('Không tìm thấy chiến dịch');
  const groups = (await adsQuery(`SELECT ad_group.id, ad_group.name, ad_group.status, ad_group.cpc_bid_micros FROM ad_group WHERE campaign.id = ${id} AND ad_group.status != 'REMOVED'`))
    .map((r) => ({ id: String(r.adGroup.id), name: r.adGroup.name, status: r.adGroup.status, cpc: micros(r.adGroup.cpcBidMicros) || null }));
  const m0 = () => ({ impressions: 0, clicks: 0, cost: 0, conversions: 0 });
  const add = (x, m = {}) => { x.impressions += Number(m.impressions || 0); x.clicks += Number(m.clicks || 0); x.cost += micros(m.costMicros); x.conversions += Number(m.conversions || 0); };
  const kws = new Map(), ads = new Map();
  for (const r of await adsQuery(`SELECT ad_group.id, ad_group.name, ad_group_criterion.criterion_id, ad_group_criterion.status, ad_group_criterion.keyword.text,
      ad_group_criterion.keyword.match_type, ad_group_criterion.cpc_bid_micros, ad_group_criterion.effective_cpc_bid_micros, ad_group_criterion.quality_info.quality_score FROM ad_group_criterion
      WHERE campaign.id = ${id} AND ad_group_criterion.type = 'KEYWORD' AND ad_group_criterion.negative = FALSE AND ad_group_criterion.status != 'REMOVED'`)) {
    const k = r.adGroupCriterion || {}, key = `${r.adGroup.id}~${k.criterionId}`;
    kws.set(key, { ad_group_id: String(r.adGroup.id), ad_group_name: r.adGroup.name, criterion_id: String(k.criterionId), text: k.keyword?.text || '', match: k.keyword?.matchType || '',
      status: k.status || '', bid: micros(k.cpcBidMicros) || null, effective_bid: micros(k.effectiveCpcBidMicros) || null, qs: Number(k.qualityInfo?.qualityScore) || null, ...m0() });
  }
  for (const r of await adsQuery(`SELECT ad_group.id, ad_group_criterion.criterion_id, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM keyword_view
      WHERE campaign.id = ${id} AND segments.date DURING LAST_30_DAYS`)) { const x = kws.get(`${r.adGroup.id}~${r.adGroupCriterion?.criterionId}`); if (x) add(x, r.metrics); }
  const txt = (a) => (a || []).map((x) => x.text).filter(Boolean);
  for (const r of await adsQuery(`SELECT ad_group.id, ad_group.name, ad_group_ad.ad.id, ad_group_ad.ad.type, ad_group_ad.status, ad_group_ad.ad_strength, ad_group_ad.ad.final_urls,
      ad_group_ad.ad.responsive_search_ad.headlines, ad_group_ad.ad.responsive_search_ad.descriptions, ad_group_ad.policy_summary.approval_status FROM ad_group_ad
      WHERE campaign.id = ${id} AND ad_group_ad.status != 'REMOVED'`)) {
    const a = r.adGroupAd || {}, ad = a.ad || {};
    ads.set(`${r.adGroup.id}~${ad.id}`, { ad_group_id: String(r.adGroup.id), ad_group_name: r.adGroup.name, ad_id: String(ad.id), type: ad.type || '', status: a.status || '',
      strength: a.adStrength || '', approval: a.policySummary?.approvalStatus || '', final_url: (ad.finalUrls || [])[0] || '',
      headlines: txt(ad.responsiveSearchAd?.headlines), descriptions: txt(ad.responsiveSearchAd?.descriptions), ...m0() });
  }
  for (const r of await adsQuery(`SELECT ad_group.id, ad_group_ad.ad.id, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM ad_group_ad
      WHERE campaign.id = ${id} AND segments.date DURING LAST_30_DAYS`)) { const x = ads.get(`${r.adGroup.id}~${r.adGroupAd?.ad?.id}`); if (x) add(x, r.metrics); }
  const fin = (x) => ({ ...x, ctr: x.impressions ? x.clicks / x.impressions : null, cpa: x.conversions ? x.cost / x.conversions : null });
  return { campaign: head, groups, keywords: [...kws.values()].map(fin).sort((a, b) => b.cost - a.cost), ads: [...ads.values()].map(fin).sort((a, b) => b.impressions - a.impressions) };
}

// M.10 Sửa tên, ngày bắt đầu, ngày kết thúc (end = '' → bỏ ngày kết thúc)
const DAY = /^\d{4}-\d{2}-\d{2}$/;
export async function updateCampaignSettings(campaignId, { name, start, end } = {}) {
  const cur = await campHead(campaignId);
  if (!cur) return { ok: false, message: 'Không tìm thấy chiến dịch' };
  const upd = { resourceName: campRn(campaignId) }, mask = [], after = {}, before = {};
  if (name != null && String(name).trim() !== cur.name) {
    const n = String(name).trim(); if (!n || n.length > 255) throw new GoogleError('Tên chiến dịch phải có 1–255 ký tự');
    upd.name = n; mask.push('name'); before.name = cur.name; after.name = n;
  }
  if (start != null && start !== cur.start) {
    if (!DAY.test(start)) throw new GoogleError('Ngày bắt đầu không hợp lệ');
    upd.startDateTime = `${start} 00:00:00`; mask.push('start_date_time'); before.start = cur.start; after.start = start;
  }
  if (end != null && end !== cur.end) {
    if (end && !DAY.test(end)) throw new GoogleError('Ngày kết thúc không hợp lệ');
    const s = after.start || cur.start; if (end && s && end < s) throw new GoogleError('Ngày kết thúc phải sau ngày bắt đầu');
    upd.endDateTime = end ? `${end} 23:59:59` : '2037-12-30 23:59:59'; mask.push('end_date_time'); before.end = cur.end; after.end = end || '(không có)';
  }
  if (!mask.length) return { ok: true, unchanged: true, message: 'Không có gì thay đổi' };
  return logged({ kind: 'settings', campaignId: cur.id, campaignName: cur.name, before, after }, async () => {
    await gfetch(`${adsBase()}/campaigns:mutate`, { operations: [{ update: upd, updateMask: mask.join(',') }] }, adsHeaders());
    return { ok: true, message: `Đã cập nhật ${mask.map((m) => ({ name: 'tên', start_date_time: 'ngày bắt đầu', end_date_time: 'ngày kết thúc' }[m])).join(', ')} chiến dịch` };
  });
}

// M.110 Xoá chiến dịch (REMOVED — Google không cho khôi phục). Bắt nhập đúng tên để xác nhận.
export async function removeCampaign(campaignId, confirmName) {
  const cur = await campHead(campaignId);
  if (!cur) return { ok: false, message: 'Không tìm thấy chiến dịch' };
  if (String(confirmName ?? '').trim() !== cur.name) throw new GoogleError('Tên xác nhận không khớp — chưa xoá');
  return logged({ kind: 'remove', campaignId: cur.id, campaignName: cur.name, before: { status: cur.status }, after: { status: 'REMOVED' } }, async () => {
    await gfetch(`${adsBase()}/campaigns:mutate`, { operations: [{ remove: campRn(campaignId) }] }, adsHeaders());
    return { ok: true, message: `Đã xoá chiến dịch "${cur.name}" trên Google Ads` };
  });
}

async function kwHead(adGroupId, criterionId) {
  const ag = idNum(adGroupId), cr = idNum(criterionId);
  const r = (await adsQuery(`SELECT campaign.id, campaign.name, ad_group_criterion.status, ad_group_criterion.keyword.text, ad_group_criterion.cpc_bid_micros FROM ad_group_criterion
    WHERE ad_group.id = ${ag} AND ad_group_criterion.criterion_id = ${cr}`))[0];
  if (!r || !inScope(r.campaign.id)) return null;
  return { rn: `customers/${config.ads.customerId}/adGroupCriteria/${ag}~${cr}`, campaignId: String(r.campaign.id), campaignName: r.campaign.name,
    text: r.adGroupCriterion?.keyword?.text || cr, bid: micros(r.adGroupCriterion?.cpcBidMicros) || null };
}
// M.140 Đổi giá thầu từ khoá (₫; 0 / rỗng = dùng giá của nhóm) — chỉ có tác dụng với giá thầu thủ công
export async function setKeywordBid(adGroupId, criterionId, bid) {
  const k = await kwHead(adGroupId, criterionId);
  if (!k) return { ok: false, message: 'Không tìm thấy từ khoá' };
  const v = Math.round(Number(bid || 0) / 100) * 100;
  if (v && (v < 100 || v > 10_000_000)) throw new GoogleError('Giá thầu phải từ 100 ₫ đến 10.000.000 ₫');
  return logged({ kind: 'keyword_bid', campaignId: k.campaignId, campaignName: k.campaignName, before: { keyword: k.text, bid: k.bid }, after: { keyword: k.text, bid: v || null } }, async () => {
    await gfetch(`${adsBase()}/adGroupCriteria:mutate`, { operations: [{ update: { resourceName: k.rn, cpcBidMicros: String(v * 1e6) }, updateMask: 'cpc_bid_micros' }] }, adsHeaders());
    return { ok: true, message: v ? `Đã đặt giá thầu từ khoá "${k.text}" = ${v.toLocaleString('vi-VN')} ₫` : `Từ khoá "${k.text}" dùng lại giá thầu của nhóm` };
  });
}
// M.140 Xoá từ khoá
export async function removeKeyword(adGroupId, criterionId) {
  const k = await kwHead(adGroupId, criterionId);
  if (!k) return { ok: false, message: 'Không tìm thấy từ khoá (có thể đã bị xoá)' };
  return logged({ kind: 'keyword_remove', campaignId: k.campaignId, campaignName: k.campaignName, before: { keyword: k.text }, after: { keyword: k.text, status: 'REMOVED' } }, async () => {
    await gfetch(`${adsBase()}/adGroupCriteria:mutate`, { operations: [{ remove: k.rn }] }, adsHeaders());
    return { ok: true, message: `Đã xoá từ khoá "${k.text}"` };
  });
}

// C.190 Thêm nhóm quảng cáo (kèm từ khoá + mẫu quảng cáo TẠM DỪNG) vào chiến dịch Tìm kiếm có sẵn
const MATCH = { exact: 'EXACT', phrase: 'PHRASE', broad: 'BROAD' };
export function parseAdGroupInput(b = {}) {
  const errs = [], name = String(b.name || '').trim();
  if (!name || name.length > 255) errs.push('Tên nhóm phải có 1–255 ký tự');
  const keywords = [];
  for (const raw of String(b.keywords || '').split(/\n/).map((s) => s.trim()).filter(Boolean)) {
    let text = raw, match = 'PHRASE';
    if (/^\[.*\]$/.test(raw)) { text = raw.slice(1, -1); match = 'EXACT'; } else if (/^".*"$/.test(raw)) { text = raw.slice(1, -1); match = 'PHRASE'; } else if (b.match && MATCH[b.match]) match = MATCH[b.match];
    text = text.trim().toLowerCase(); if (!text) continue;
    if (text.length > 80 || text.split(/\s+/).length > 10) errs.push(`Từ khoá quá dài: "${text.slice(0, 40)}"`);
    else if (!keywords.some((k) => k.text === text && k.match === match)) keywords.push({ text, match });
  }
  if (!keywords.length) errs.push('Cần ít nhất 1 từ khoá');
  if (keywords.length > 200) errs.push('Tối đa 200 từ khoá mỗi lần');
  const lines = (s) => String(s || '').split(/\n/).map((x) => x.trim()).filter(Boolean);
  const headlines = lines(b.headlines), descriptions = lines(b.descriptions), url = String(b.final_url || '').trim();
  let ad = null;
  if (headlines.length || descriptions.length || url) {
    if (!/^https?:\/\/[^\s]+\.[^\s]+/.test(url)) errs.push('Link trang đích không hợp lệ');
    if (headlines.length < 3 || headlines.length > 15) errs.push('Cần 3–15 tiêu đề');
    if (descriptions.length < 2 || descriptions.length > 4) errs.push('Cần 2–4 mô tả');
    headlines.forEach((h, i) => { if (h.length > 30) errs.push(`Tiêu đề ${i + 1} dài quá 30 ký tự`); });
    descriptions.forEach((d, i) => { if (d.length > 90) errs.push(`Mô tả ${i + 1} dài quá 90 ký tự`); });
    ad = { final_url: url, headlines, descriptions };
  }
  return { errors: errs, name, keywords, ad };
}
export async function addAdGroupToCampaign(campaignId, input) {
  const p = parseAdGroupInput(input);
  if (p.errors.length) throw new GoogleError(p.errors.join('; '));
  const cur = (await adsQuery(`SELECT campaign.id, campaign.name, campaign.advertising_channel_type FROM campaign WHERE campaign.id = ${idNum(campaignId)}`))[0];
  if (!cur || !inScope(cur.campaign.id)) return { ok: false, message: 'Không tìm thấy chiến dịch' };
  if (cur.campaign.advertisingChannelType !== 'SEARCH') throw new GoogleError('Chỉ thêm được nhóm quảng cáo vào chiến dịch Tìm kiếm');
  const cid = config.ads.customerId, ag = `customers/${cid}/adGroups/-1`;
  const ops = [{ adGroupOperation: { create: { resourceName: ag, campaign: campRn(campaignId), name: p.name, status: 'ENABLED', type: 'SEARCH_STANDARD' } } },
    ...p.keywords.map((k) => ({ adGroupCriterionOperation: { create: { adGroup: ag, status: 'ENABLED', keyword: { text: k.text, matchType: k.match } } } }))];
  if (p.ad) ops.push({ adGroupAdOperation: { create: { adGroup: ag, status: 'PAUSED', ad: { finalUrls: [p.ad.final_url], responsiveSearchAd: {
    headlines: p.ad.headlines.map((text) => ({ text })), descriptions: p.ad.descriptions.map((text) => ({ text })) } } } } });
  return logged({ kind: 'ad_group', campaignId: String(cur.campaign.id), campaignName: cur.campaign.name, before: {}, after: { ad_group: p.name, keywords: p.keywords.length, ad: !!p.ad } }, async () => {
    const j = await gfetch(`${adsBase()}/googleAds:mutate`, { mutateOperations: ops }, adsHeaders());
    const rn = (j.mutateOperationResponses || []).map((x) => x.adGroupResult?.resourceName).find(Boolean) || '';
    return { ok: true, adGroupId: rn.split('/').pop(), message: `Đã thêm nhóm "${p.name}" với ${p.keywords.length} từ khoá${p.ad ? ' và 1 mẫu quảng cáo (TẠM DỪNG, xem lại rồi bật)' : ''}` };
  });
}

// C.75 Chú thích (callout) cấp tài khoản
export async function listAccountCallouts() {
  return (await adsQuery(`SELECT asset.id, asset.callout_asset.callout_text, customer_asset.status, customer_asset.resource_name FROM customer_asset
    WHERE customer_asset.field_type = 'CALLOUT' AND customer_asset.status != 'REMOVED'`))
    .map((r) => ({ id: String(r.asset?.id || ''), text: r.asset?.calloutAsset?.calloutText || '', status: r.customerAsset?.status || '', rn: r.customerAsset?.resourceName || '' }));
}
export async function addAccountCallouts(texts) {
  const list = [...new Set((texts || []).map((t) => String(t).trim()).filter(Boolean))];
  if (!list.length) throw new GoogleError('Chưa nhập chú thích nào');
  if (list.length > 20) throw new GoogleError('Tối đa 20 chú thích mỗi lần');
  for (const t of list) if (t.length > 25) throw new GoogleError(`Chú thích dài quá 25 ký tự: "${t}"`);
  const cid = config.ads.customerId, ops = [];
  list.forEach((t, i) => ops.push({ assetOperation: { create: { resourceName: `customers/${cid}/assets/${-1 - i}`, calloutAsset: { calloutText: t } } } }));
  list.forEach((_, i) => ops.push({ customerAssetOperation: { create: { asset: `customers/${cid}/assets/${-1 - i}`, fieldType: 'CALLOUT' } } }));
  return logged({ kind: 'account_callout', campaignId: '', campaignName: 'Tài khoản', before: {}, after: { callouts: list } }, async () => {
    await gfetch(`${adsBase()}/googleAds:mutate`, { mutateOperations: ops }, adsHeaders());
    return { ok: true, added: list.length, message: `Đã thêm ${list.length} chú thích cấp tài khoản` };
  });
}
export async function removeAccountCallout(assetId) {
  const id = idNum(assetId), rn = `customers/${config.ads.customerId}/customerAssets/${id}~CALLOUT`;
  return logged({ kind: 'account_callout', campaignId: '', campaignName: 'Tài khoản', before: { asset: id }, after: { status: 'REMOVED' } }, async () => {
    await gfetch(`${adsBase()}/customerAssets:mutate`, { operations: [{ remove: rn }] }, adsHeaders());
    return { ok: true, message: 'Đã gỡ chú thích khỏi tài khoản' };
  });
}

// C.65 Hành động chuyển đổi trang web + đoạn mã thẻ để gắn lên website
export const CONV_CATEGORIES = { SUBMIT_LEAD_FORM: 'Gửi biểu mẫu', CONTACT: 'Liên hệ', PHONE_CALL_LEAD: 'Gọi điện', PURCHASE: 'Mua hàng', SIGNUP: 'Đăng ký', BOOK_APPOINTMENT: 'Đặt lịch', PAGE_VIEW: 'Xem trang' };
const snipOf = (ca) => {
  const s = (ca.tagSnippets || []).find((x) => x.type === 'WEBPAGE' && x.pageFormat === 'HTML') || (ca.tagSnippets || [])[0] || {};
  return { global_site_tag: s.globalSiteTag || '', event_snippet: s.eventSnippet || '' };
};
export async function listWebConversions() {
  return (await adsQuery(`SELECT conversion_action.id, conversion_action.name, conversion_action.status, conversion_action.category, conversion_action.tag_snippets FROM conversion_action
    WHERE conversion_action.type = 'WEBPAGE' AND conversion_action.status != 'REMOVED'`))
    .map((r) => { const c = r.conversionAction || {}; return { id: String(c.id), name: c.name, status: c.status, category: c.category || '', ...snipOf(c) }; });
}
export async function createWebConversion({ name, category = 'SUBMIT_LEAD_FORM', value = 0 } = {}) {
  const n = String(name || '').trim();
  if (!n || n.length > 100) throw new GoogleError('Tên chuyển đổi phải có 1–100 ký tự');
  if (!CONV_CATEGORIES[category]) throw new GoogleError('Loại chuyển đổi không hợp lệ');
  const v = Math.max(0, Math.round(Number(value) || 0));
  return logged({ kind: 'conversion_action', campaignId: '', campaignName: 'Tài khoản', before: {}, after: { name: n, type: 'WEBPAGE', category } }, async () => {
    const j = await gfetch(`${adsBase()}/conversionActions:mutate`, { operations: [{ create: { name: n, type: 'WEBPAGE', category, status: 'ENABLED',
      countingType: category === 'PURCHASE' ? 'MANY_PER_CLICK' : 'ONE_PER_CLICK', valueSettings: { defaultValue: v, alwaysUseDefaultValue: false } } }] }, adsHeaders());
    const rn = j.results?.[0]?.resourceName || '', id = rn.split('/').pop();
    let snip = { global_site_tag: '', event_snippet: '' };
    if (id) { const r = (await adsQuery(`SELECT conversion_action.tag_snippets FROM conversion_action WHERE conversion_action.id = ${idNum(id)}`))[0]; if (r) snip = snipOf(r.conversionAction || {}); }
    return { ok: true, id, name: n, ...snip, message: `Đã tạo chuyển đổi trang web "${n}". Gắn đoạn mã bên dưới lên website.` };
  });
}

// M.96/97/98 Đổi chiến lược giá thầu / mục tiêu ngay trên chiến dịch (không qua thử nghiệm).
// strategy: maxclicks (target = trần click ₫, tuỳ chọn) · maxconv · tcpa (target ₫) · troas (target = tỉ lệ, 4 = 400%)
export async function setCampaignBidding(campaignId, { strategy, target } = {}) {
  const r = (await adsQuery(`SELECT campaign.id, campaign.name, campaign.bidding_strategy_type, campaign.bidding_strategy, campaign.maximize_conversions.target_cpa_micros,
      campaign.target_cpa.target_cpa_micros, campaign.maximize_conversion_value.target_roas, campaign.target_roas.target_roas, campaign.target_spend.cpc_bid_ceiling_micros
    FROM campaign WHERE campaign.id = ${idNum(campaignId)}`))[0];
  if (!r || !inScope(r.campaign.id)) return { ok: false, message: 'Không tìm thấy chiến dịch' };
  const c = r.campaign, cur = c.biddingStrategyType || '';
  if (c.biddingStrategy) throw new GoogleError('Chiến dịch dùng chiến lược danh mục (dùng chung) — sửa trong Google Ads để không ảnh hưởng chiến dịch khác');
  const t = Number(target) || 0, M = (v) => String(Math.round(v) * 1e6);
  let upd, mask, label;
  if (strategy === 'tcpa') {
    if (!(t >= 1000)) throw new GoogleError('CPA mục tiêu phải từ 1.000 ₫');
    if (cur === 'TARGET_CPA') { upd = { targetCpa: { targetCpaMicros: M(t) } }; mask = 'target_cpa.target_cpa_micros'; } else { upd = { maximizeConversions: { targetCpaMicros: M(t) } }; mask = 'maximize_conversions.target_cpa_micros'; }
    label = `CPA mục tiêu ${Math.round(t).toLocaleString('vi-VN')} ₫`;
  } else if (strategy === 'troas') {
    if (!(t >= 0.1 && t <= 100)) throw new GoogleError('ROAS mục tiêu phải từ 10% đến 10.000%');
    if (cur === 'TARGET_ROAS') { upd = { targetRoas: { targetRoas: t } }; mask = 'target_roas.target_roas'; } else { upd = { maximizeConversionValue: { targetRoas: t } }; mask = 'maximize_conversion_value.target_roas'; }
    label = `ROAS mục tiêu ${Math.round(t * 100)}%`;
  } else if (strategy === 'maxconv') {
    upd = { maximizeConversions: { targetCpaMicros: '0' } }; mask = 'maximize_conversions.target_cpa_micros'; label = 'Tối đa hoá chuyển đổi (không đặt CPA mục tiêu)';
  } else if (strategy === 'maxclicks') {
    if (t && t < 100) throw new GoogleError('Trần giá click phải từ 100 ₫');
    upd = { targetSpend: { cpcBidCeilingMicros: t ? M(t) : '0' } }; mask = 'target_spend.cpc_bid_ceiling_micros'; label = `Tối đa hoá lượt click${t ? `, trần ${Math.round(t).toLocaleString('vi-VN')} ₫` : ''}`;
  } else throw new GoogleError('Chiến lược giá thầu không hợp lệ');
  const before = { strategy: cur, target_cpa: micros(c.maximizeConversions?.targetCpaMicros || c.targetCpa?.targetCpaMicros) || null,
    target_roas: Number(c.maximizeConversionValue?.targetRoas || c.targetRoas?.targetRoas) || null, cpc_ceiling: micros(c.targetSpend?.cpcBidCeilingMicros) || null };
  return logged({ kind: 'bidding', campaignId: String(c.id), campaignName: c.name, before, after: { strategy, target: t || null } }, async () => {
    await gfetch(`${adsBase()}/campaigns:mutate`, { operations: [{ update: { resourceName: campRn(campaignId), ...upd }, updateMask: mask }] }, adsHeaders());
    return { ok: true, message: `Đã đổi giá thầu "${c.name}": ${label}. Google có thể học lại 1–2 tuần.` };
  });
}

// M.130 Sửa nội dung mẫu quảng cáo tìm kiếm thích ứng (tiêu đề, mô tả, link). Google xét duyệt lại sau khi sửa.
export async function updateResponsiveSearchAd(adGroupId, adId, input = {}) {
  const ag = idNum(adGroupId), id = idNum(adId);
  const r = (await adsQuery(`SELECT campaign.id, campaign.name, ad_group_ad.ad.type, ad_group_ad.ad.final_urls, ad_group_ad.ad.responsive_search_ad.headlines, ad_group_ad.ad.responsive_search_ad.descriptions
    FROM ad_group_ad WHERE ad_group.id = ${ag} AND ad_group_ad.ad.id = ${id}`))[0];
  if (!r || !inScope(r.campaign.id)) return { ok: false, message: 'Không tìm thấy mẫu quảng cáo' };
  if (r.adGroupAd?.ad?.type !== 'RESPONSIVE_SEARCH_AD') throw new GoogleError('Chỉ sửa được mẫu quảng cáo tìm kiếm thích ứng (RSA)');
  const p = parseAdGroupInput({ name: '-', keywords: '-', final_url: input.final_url, headlines: input.headlines, descriptions: input.descriptions });
  if (!p.ad) throw new GoogleError('Thiếu nội dung quảng cáo');
  if (p.errors.length) throw new GoogleError(p.errors.join('; '));
  const old = r.adGroupAd.ad, txt = (a) => (a || []).map((x) => x.text);
  return logged({ kind: 'ad_edit', campaignId: String(r.campaign.id), campaignName: r.campaign.name,
    before: { headlines: txt(old.responsiveSearchAd?.headlines), descriptions: txt(old.responsiveSearchAd?.descriptions), final_url: (old.finalUrls || [])[0] || '' },
    after: { headlines: p.ad.headlines, descriptions: p.ad.descriptions, final_url: p.ad.final_url } }, async () => {
    await gfetch(`${adsBase()}/ads:mutate`, { operations: [{ update: { resourceName: `customers/${config.ads.customerId}/ads/${id}`, finalUrls: [p.ad.final_url],
      responsiveSearchAd: { headlines: p.ad.headlines.map((text) => ({ text })), descriptions: p.ad.descriptions.map((text) => ({ text })) } },
      updateMask: 'final_urls,responsive_search_ad.headlines,responsive_search_ad.descriptions' }] }, adsHeaders());
    return { ok: true, message: 'Đã sửa mẫu quảng cáo — Google sẽ xét duyệt lại (thường trong 1 ngày)' };
  });
}
