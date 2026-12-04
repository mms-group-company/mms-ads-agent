// Kết nối Google Ads API, GA4 Data API, Search Console API bằng REST + OAuth refresh token.
// Không cần thư viện ngoài.
import { config } from './config.js';

let tokenCache = { token: '', exp: 0 };

async function accessToken() {
  if (tokenCache.token && Date.now() < tokenCache.exp - 60_000) return tokenCache.token;
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: config.google.clientId,
      client_secret: config.google.clientSecret,
      refresh_token: config.google.refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(`OAuth lỗi: ${j.error_description || j.error || res.status}`);
  tokenCache = { token: j.access_token, exp: Date.now() + j.expires_in * 1000 };
  return tokenCache.token;
}

async function gfetch(url, body, extraHeaders = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${await accessToken()}`, 'content-type': 'application/json', ...extraHeaders },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let j; try { j = JSON.parse(text); } catch { j = text; }
  if (!res.ok) {
    const msg = Array.isArray(j) ? j[0]?.error?.message : j?.error?.message;
    const detail = JSON.stringify(Array.isArray(j) ? j[0]?.error?.details : j?.error?.details || '').slice(0, 500);
    throw new Error(`${url.split('?')[0]} → ${res.status}: ${msg || text.slice(0, 300)} ${detail}`);
  }
  return j;
}

// ---------------- Google Ads ----------------
const adsBase = () => `https://googleads.googleapis.com/${config.ads.apiVersion}/customers/${config.ads.customerId}`;
const adsHeaders = () => ({
  'developer-token': config.ads.developerToken,
  ...(config.ads.loginCustomerId ? { 'login-customer-id': config.ads.loginCustomerId } : {}),
});

export async function adsQuery(gaql) {
  const chunks = await gfetch(`${adsBase()}/googleAds:searchStream`, { query: gaql }, adsHeaders());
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

// Loại trừ IP chỉ áp dụng cho campaign Search / Display / Video (Google giới hạn 500 IP mỗi campaign).
const IP_EXCLUDABLE = ['SEARCH', 'DISPLAY', 'VIDEO'];

export async function excludeIpInAds(ip) {
  const campaigns = await adsQuery(`
    SELECT campaign.resource_name, campaign.name, campaign.advertising_channel_type
    FROM campaign WHERE campaign.status = 'ENABLED'`);
  const targets = campaigns.filter((c) => IP_EXCLUDABLE.includes(c.campaign.advertisingChannelType));
  if (!targets.length) return { ok: false, message: 'Không có campaign Search/Display/Video đang chạy để chặn IP' };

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

// Đẩy chuyển đổi website về Google Ads theo GCLID
export async function uploadClickConversions(convs) {
  const fmt = (ms) => {
    // Định dạng yyyy-mm-dd hh:mm:ss+07:00 theo giờ Việt Nam
    const d = new Date(ms + 7 * 3600_000).toISOString().replace('T', ' ').slice(0, 19);
    return `${d}+07:00`;
  };
  const body = {
    partialFailure: true,
    conversions: convs.map((c) => ({
      gclid: c.gclid,
      conversionAction: config.ads.conversionAction,
      conversionDateTime: fmt(c.created_at),
      conversionValue: c.value || 0,
      currencyCode: c.currency || 'VND',
    })),
  };
  return gfetch(`https://googleads.googleapis.com/${config.ads.apiVersion}/customers/${config.ads.customerId}:uploadClickConversions`, body, adsHeaders());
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

// ---------------- Search Console ----------------
const gscUrl = () => `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(config.gscSiteUrl)}/searchAnalytics/query`;

export async function fetchGscDaily(from, to) {
  const j = await gfetch(gscUrl(), { startDate: from, endDate: to, dimensions: ['date'], rowLimit: 1000 });
  return (j.rows || []).map((r) => ({ date: r.keys[0], clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position }));
}

export async function fetchGscQueries(from, to) {
  const j = await gfetch(gscUrl(), { startDate: from, endDate: to, dimensions: ['query'], rowLimit: 200 });
  return (j.rows || []).map((r) => ({ query: r.keys[0], clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position }));
}
