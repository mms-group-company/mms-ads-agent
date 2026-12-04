import fs from 'node:fs';
import path from 'node:path';

try { process.loadEnvFile(process.env.ENV_FILE || '.env'); } catch { /* không có .env thì dùng biến môi trường */ }

const list = (v) => (v || '').split(',').map((s) => s.trim()).filter(Boolean);
const env = process.env;
// Phiên bản Google Ads API mặc định; nếu Google ngừng hỗ trợ, hệ thống tự dò bản mới hơn
export const DEFAULT_ADS_VERSION = 'v26';

export const config = {
  port: Number(env.PORT || 8080),
  trustProxy: env.TRUST_PROXY === 'true',
  dbPath: env.DB_PATH || './data/ads-guard.db',
  adminUser: env.ADMIN_USER || 'admin',
  adminPassword: env.ADMIN_PASSWORD || '',
  allowedOrigins: list(env.ALLOWED_ORIGINS),

  fraudThreshold: Number(env.FRAUD_THRESHOLD || 60),
  autoApproveScore: 0, blockRanges: true,
  telegram: { botToken: '', chatId: '', dailyHour: 8 },
  offlineConvName: 'Ads Guard - Chuyển đổi website',
  wonConvName: 'Ads Guard - Chốt đơn',
  leadAlerts: 'good',          // all | good (bỏ lead rác) | off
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
  },
  ga4PropertyId: env.GA4_PROPERTY_ID || '',
  gscSiteUrl: env.GSC_SITE_URL || '',
  syncIntervalMinutes: Number(env.SYNC_INTERVAL_MINUTES || 60),
};

export const enabled = {
  get oauth() { return !!(config.google.clientId && config.google.clientSecret && config.google.refreshToken); },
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
  'google.clientId': (v) => { config.google.clientId = v; },
  'google.clientSecret': (v) => { config.google.clientSecret = v; },
  'google.refreshToken': (v) => { config.google.refreshToken = v; },
  'google.email': (v) => { config.google.email = v; },
  'ads.developerToken': (v) => { config.ads.developerToken = v; },
  'ads.customerId': (v) => { config.ads.customerId = String(v).replace(/-/g, ''); },
  'ads.customerName': (v) => { config.ads.customerName = v; },
  'ads.loginCustomerId': (v) => { config.ads.loginCustomerId = String(v).replace(/-/g, ''); },
  'ads.conversionAction': (v) => { config.ads.conversionAction = v; },
  'ads.wonConversionAction': (v) => { config.ads.wonConversionAction = v; },
  'ads.apiVersion': (v) => { if (/^v\d+$/.test(v)) config.ads.apiVersion = v; },
  'ga4PropertyId': (v) => { config.ga4PropertyId = String(v).replace(/^properties\//, ''); },
  'ga4PropertyName': (v) => { config.ga4PropertyName = v; },
  'gscSiteUrl': (v) => { config.gscSiteUrl = v; },
  'allowedOrigins': (v) => { config.allowedOrigins = list(v); },
  'fraudThreshold': (v) => { config.fraudThreshold = Number(v) || 60; },
  'autoApproveScore': (v) => { config.autoApproveScore = Number(v) || 0; },
  'blockRanges': (v) => { config.blockRanges = v !== '0' && v !== 'false'; },
  'telegram.botToken': (v) => { config.telegram.botToken = v; },
  'telegram.chatId': (v) => { config.telegram.chatId = String(v); },
  'telegram.dailyHour': (v) => { config.telegram.dailyHour = Number.isFinite(Number(v)) && v !== '' ? Number(v) : 8; },
  'offlineConvName': (v) => { config.offlineConvName = v; },
  'wonConvName': (v) => { config.wonConvName = v || 'Ads Guard - Chốt đơn'; },
  'leadAlerts': (v) => { config.leadAlerts = ['all', 'good', 'off'].includes(v) ? v : 'good'; },
  'monitorOn': (v) => { config.monitorOn = v !== '0' && v !== 'false'; },
  'monitorUrls': (v) => { config.monitorUrls = list(v); },
  'whitelistIps': (v) => { config.whitelistIps = new Set(list(v)); },
  'expectedTimezones': (v) => { config.expectedTimezones = list(v); },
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
  'ga4PropertyId': env.GA4_PROPERTY_ID || '', 'ga4PropertyName': '', 'gscSiteUrl': env.GSC_SITE_URL || '',
  'allowedOrigins': env.ALLOWED_ORIGINS || '', 'fraudThreshold': env.FRAUD_THRESHOLD || '60',
  'autoApproveScore': env.AUTO_APPROVE_SCORE || '0', 'blockRanges': '1',
  'telegram.botToken': env.TELEGRAM_BOT_TOKEN || '', 'telegram.chatId': env.TELEGRAM_CHAT_ID || '', 'telegram.dailyHour': '8',
  'offlineConvName': 'Ads Guard - Chuyển đổi website', 'wonConvName': 'Ads Guard - Chốt đơn',
  'leadAlerts': 'good', 'monitorOn': '1', 'monitorUrls': env.MONITOR_URLS || '',
  'whitelistIps': env.WHITELIST_IPS || '', 'expectedTimezones': env.EXPECTED_TIMEZONES || 'Asia/Ho_Chi_Minh,Asia/Saigon',
};

export function applySettings(map) {
  for (const k of SETTING_KEYS) {
    const v = map[k] !== undefined && map[k] !== null ? map[k] : ENV_DEFAULTS[k];
    SETTERS[k](v ?? '');
  }
}
