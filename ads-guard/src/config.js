import fs from 'node:fs';
import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';
import { parseFraudRules } from './fraudrules.js';

try { process.loadEnvFile(process.env.ENV_FILE || '.env'); } catch { /* không có .env thì dùng biến môi trường */ }

const list = (v) => (v || '').split(',').map((s) => s.trim()).filter(Boolean);
const env = process.env;
// Phiên bản Google Ads API mặc định; nếu Google ngừng hỗ trợ, hệ thống tự dò bản mới hơn
export const DEFAULT_ADS_VERSION = 'v26';

// Cấu hình gốc (MMS). Mỗi khách hàng có 1 bản cấu hình riêng, chọn theo ngữ cảnh đang chạy.
export function baseConfig() { return {
  port: Number(env.PORT || 8080),
  trustProxy: env.TRUST_PROXY === 'true',
  // Số proxy đứng trước ứng dụng (Railway / Nginx = 1) — dùng để lấy đúng IP khách trong X-Forwarded-For
  trustProxyHops: Math.max(1, Number(env.TRUST_PROXY_HOPS) || 1),
  dbPath: env.DB_PATH || './data/ads-guard.db',
  adminUser: env.ADMIN_USER || 'admin',
  adminPassword: env.ADMIN_PASSWORD || '',
  allowedOrigins: list(env.ALLOWED_ORIGINS),

  fraudThreshold: Number(env.FRAUD_THRESHOLD || 60),
  autoApproveScore: 0, blockRanges: true,
  telegram: { botToken: '', chatId: '', dailyHour: 8, mute: new Set() },
  ai: { apiKey: '' },
  offlineConvName: 'Ads Guard - Chuyển đổi website',
  wonConvName: 'Ads Guard - Chốt đơn',
  leadAlerts: 'good',          // all | good (bỏ lead rác) | off
  contactAlerts: 'good',       // báo bấm gọi / Zalo: good (bỏ click ảo + bấm gọi bị lọc) | ads (chỉ từ Google Ads) | all | off
  monitorOn: true, monitorUrls: [],
  expectedTimezones: list(env.EXPECTED_TIMEZONES || 'Asia/Ho_Chi_Minh,Asia/Saigon'),
  datacenterCidrFile: env.DATACENTER_CIDR_FILE || '',
  whitelistIps: new Set(list(env.WHITELIST_IPS)),

  google: {
    clientId: env.GOOGLE_CLIENT_ID || '',
    clientSecret: env.GOOGLE_CLIENT_SECRET || '',
    refreshToken: env.GOOGLE_REFRESH_TOKEN || '',
  },
  ads: {
    developerToken: env.GOOGLE_ADS_DEVELOPER_TOKEN || '',
    customerId: (env.GOOGLE_ADS_CUSTOMER_ID || '').replace(/-/g, ''),
    loginCustomerId: (env.GOOGLE_ADS_LOGIN_CUSTOMER_ID || '').replace(/-/g, ''),
    apiVersion: env.GOOGLE_ADS_API_VERSION || DEFAULT_ADS_VERSION,
    conversionAction: env.GOOGLE_ADS_CONVERSION_ACTION || '',
    wonConversionAction: '',
    campaigns: [],     // chỉ các chiến dịch này thuộc dự án (rỗng = cả tài khoản)
    mode: '',          // 'script' = chỉ kết nối bằng Google Ads Script (khách dùng thử, không dùng đăng nhập Google chung)
    ecl: false,        // Enhanced Conversions for Leads: gửi kèm email / SĐT đã băm SHA-256
    ipScope: 'own',    // own: chặn IP chỉ trên chiến dịch của dự án | account: toàn tài khoản
  },
  ga4PropertyId: env.GA4_PROPERTY_ID || '',
  gscSiteUrl: env.GSC_SITE_URL || '',
  syncIntervalMinutes: Number(env.SYNC_INTERVAL_MINUTES || 60),
}; }

export const rootConfig = baseConfig();
// Ngữ cảnh khách hàng đang xử lý (request, vòng đồng bộ, Telegram…)
export const tenantStore = new AsyncLocalStorage();
const cur = () => tenantStore.getStore()?.config || rootConfig;
export const config = new Proxy({}, {
  get: (_, p) => cur()[p],
  set: (_, p, v) => { cur()[p] = v; return true; },
  has: (_, p) => p in cur(),
  ownKeys: () => Reflect.ownKeys(cur()),
  getOwnPropertyDescriptor: (_, p) => ({ ...Reflect.getOwnPropertyDescriptor(cur(), p), configurable: true }),
});

export const enabled = {
  // Dự án chỉ dùng Script (khách dùng thử) không được dùng đăng nhập Google chung của agency
  get oauth() { return config.ads.mode !== 'script' && !!(config.google.clientId && config.google.clientSecret && config.google.refreshToken); },
  get ads() { return this.oauth && !!(config.ads.developerToken && config.ads.customerId); },
  get ga4() { return this.oauth && !!config.ga4PropertyId; },
  get gsc() { return this.oauth && !!config.gscSiteUrl; },
  get offlineConversions() { return this.ads && !!config.ads.conversionAction; },
};

export function loadDatacenterCidrs() {
  const f = config.datacenterCidrFile;
  if (!f || !fs.existsSync(f)) return [];
  return fs.readFileSync(path.resolve(f), 'utf8')
    .split(/\r?\n/).map((l) => l.replace(/#.*/, '').trim()).filter(Boolean);
}

// ---------- Cài đặt lưu trong DB (trang quản trị) ghi đè biến môi trường ----------
// key trong bảng settings → cách áp vào config
const SETTERS = {
  'google.clientId': (c, v) => { c.google.clientId = v; },
  'google.clientSecret': (c, v) => { c.google.clientSecret = v; },
  'google.refreshToken': (c, v) => { c.google.refreshToken = v; },
  'google.email': (c, v) => { c.google.email = v; },
  'ads.developerToken': (c, v) => { c.ads.developerToken = v; },
  'ads.customerId': (c, v) => { c.ads.customerId = String(v).replace(/-/g, ''); },
  'ads.customerName': (c, v) => { c.ads.customerName = v; },
  'ads.loginCustomerId': (c, v) => { c.ads.loginCustomerId = String(v).replace(/-/g, ''); },
  'ads.conversionAction': (c, v) => { c.ads.conversionAction = v; },
  'ads.wonConversionAction': (c, v) => { c.ads.wonConversionAction = v; },
  'ads.campaigns': (c, v) => { c.ads.campaigns = list(v).filter((x) => /^\d+$/.test(x)); },
  'ads.mode': (c, v) => { c.ads.mode = v === 'script' ? 'script' : ''; },
  'ads.ipScope': (c, v) => { c.ads.ipScope = v === 'account' ? 'account' : 'own'; },
  'ads.ecl': (c, v) => { c.ads.ecl = v === '1' || v === 'true'; },
  'ads.apiVersion': (c, v) => { if (/^v\d+$/.test(v)) c.ads.apiVersion = v; },
  'ga4PropertyId': (c, v) => { c.ga4PropertyId = String(v).replace(/^properties\//, ''); },
  'ga4PropertyName': (c, v) => { c.ga4PropertyName = v; },
  'gscSiteUrl': (c, v) => { c.gscSiteUrl = v; },
  'allowedOrigins': (c, v) => { c.allowedOrigins = list(v); },
  'fraudThreshold': (c, v) => { c.fraudThreshold = Number(v) || 60; },
  'autoApproveScore': (c, v) => { c.autoApproveScore = Number(v) || 0; },
  'blockRanges': (c, v) => { c.blockRanges = v !== '0' && v !== 'false'; },
  'rangeMin': (c, v) => { const n = Number(v); c.rangeMin = Number.isInteger(n) && n >= 2 && n <= 20 ? n : 3; },
  'fraudRules': (c, v) => { c.fraudRules = parseFraudRules(v); },
  'telegram.botToken': (c, v) => { c.telegram.botToken = v; },
  'ai.apiKey': (c, v) => { c.ai.apiKey = v; },
  'telegram.chatId': (c, v) => { c.telegram.chatId = String(v); },
  'telegram.dailyHour': (c, v) => { c.telegram.dailyHour = Number.isFinite(Number(v)) && v !== '' ? Number(v) : 8; },
  // Loại thông báo tắt ở dự án này (fraud, leads, reports, optimize, tracking)
  'telegram.mute': (c, v) => { c.telegram.mute = new Set(list(v).filter((k) => TG_KINDS.includes(k))); },
  'offlineConvName': (c, v) => { c.offlineConvName = v; },
  'wonConvName': (c, v) => { c.wonConvName = v || 'Ads Guard - Chốt đơn'; },
  'leadAlerts': (c, v) => { c.leadAlerts = ['all', 'good', 'off'].includes(v) ? v : 'good'; },
  'contactAlerts': (c, v) => { c.contactAlerts = ['all', 'good', 'ads', 'off'].includes(v) ? v : 'good'; },
  'monitorOn': (c, v) => { c.monitorOn = v !== '0' && v !== 'false'; },
  'monitorUrls': (c, v) => { c.monitorUrls = list(v); },
  'whitelistIps': (c, v) => { c.whitelistIps = new Set(list(v)); },
  'expectedTimezones': (c, v) => { c.expectedTimezones = list(v); },
};
export const SETTING_KEYS = Object.keys(SETTERS);

// Giá trị gốc từ biến môi trường để khôi phục khi xóa 1 cài đặt
const ENV_DEFAULTS = {
  'google.clientId': env.GOOGLE_CLIENT_ID || '', 'google.clientSecret': env.GOOGLE_CLIENT_SECRET || '',
  'google.refreshToken': env.GOOGLE_REFRESH_TOKEN || '', 'google.email': '',
  'ads.developerToken': env.GOOGLE_ADS_DEVELOPER_TOKEN || '', 'ads.customerId': env.GOOGLE_ADS_CUSTOMER_ID || '',
  'ads.customerName': '', 'ads.loginCustomerId': env.GOOGLE_ADS_LOGIN_CUSTOMER_ID || '',
  'ads.conversionAction': env.GOOGLE_ADS_CONVERSION_ACTION || '', 'ads.wonConversionAction': '',
  'ads.apiVersion': env.GOOGLE_ADS_API_VERSION || DEFAULT_ADS_VERSION,
  'ads.campaigns': '', 'ads.ipScope': 'own', 'ads.mode': '', 'ads.ecl': '0',
  'ga4PropertyId': env.GA4_PROPERTY_ID || '', 'ga4PropertyName': '', 'gscSiteUrl': env.GSC_SITE_URL || '',
  'allowedOrigins': env.ALLOWED_ORIGINS || '', 'fraudThreshold': env.FRAUD_THRESHOLD || '60',
  'autoApproveScore': env.AUTO_APPROVE_SCORE || '0', 'blockRanges': '1', 'rangeMin': '3', 'fraudRules': '',
  'telegram.botToken': env.TELEGRAM_BOT_TOKEN || '', 'ai.apiKey': env.ANTHROPIC_API_KEY || '', 'telegram.chatId': env.TELEGRAM_CHAT_ID || '', 'telegram.dailyHour': '8', 'telegram.mute': '',
  'offlineConvName': 'Ads Guard - Chuyển đổi website', 'wonConvName': 'Ads Guard - Chốt đơn',
  'leadAlerts': 'good', 'contactAlerts': 'good', 'monitorOn': '1', 'monitorUrls': env.MONITOR_URLS || '',
  'whitelistIps': env.WHITELIST_IPS || '', 'expectedTimezones': env.EXPECTED_TIMEZONES || 'Asia/Ho_Chi_Minh,Asia/Saigon',
};

// Cài đặt dùng chung cho mọi khách hàng (1 tài khoản Google của agency, 1 bot Telegram)
export const TG_KINDS = ['fraud', 'leads', 'reports', 'optimize', 'tracking'];

export const SHARED_KEYS = ['google.clientId', 'google.clientSecret', 'google.refreshToken', 'google.email', 'ads.developerToken', 'ads.apiVersion', 'telegram.botToken', 'ai.apiKey'];

export function applySettings(map, target = cur()) {
  for (const k of SETTING_KEYS) {
    const v = map[k] !== undefined && map[k] !== null ? map[k] : ENV_DEFAULTS[k];
    SETTERS[k](target, v ?? '');
  }
}
