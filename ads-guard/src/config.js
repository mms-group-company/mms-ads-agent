import fs from 'node:fs';
import path from 'node:path';

try { process.loadEnvFile(process.env.ENV_FILE || '.env'); } catch { /* không có .env thì dùng biến môi trường */ }

const list = (v) => (v || '').split(',').map((s) => s.trim()).filter(Boolean);
const env = process.env;

export const config = {
  port: Number(env.PORT || 8080),
  trustProxy: env.TRUST_PROXY === 'true',
  dbPath: env.DB_PATH || './data/ads-guard.db',
  adminUser: env.ADMIN_USER || 'admin',
  adminPassword: env.ADMIN_PASSWORD || '',
  allowedOrigins: list(env.ALLOWED_ORIGINS),

  fraudThreshold: Number(env.FRAUD_THRESHOLD || 60),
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
    apiVersion: env.GOOGLE_ADS_API_VERSION || 'v22',
    conversionAction: env.GOOGLE_ADS_CONVERSION_ACTION || '',
  },
  ga4PropertyId: env.GA4_PROPERTY_ID || '',
  gscSiteUrl: env.GSC_SITE_URL || '',
  syncIntervalMinutes: Number(env.SYNC_INTERVAL_MINUTES || 60),
};

export const enabled = {
  oauth: !!(config.google.clientId && config.google.clientSecret && config.google.refreshToken),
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
