// RMF R.130 báo cáo chiến lược giá thầu + R.50 giá ước tính trang đầu / đầu trang / vị trí 1
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { makeAdsPlus } = await import('../src/adsplus.js');
const g = await import('../src/google.js');
const { config, enabled } = await import('../src/config.js');

test('R.50: lưu và hiện giá ước tính lên trang đầu cạnh điểm chất lượng', () => {
  const db = openDb(':memory:');
  const m = new Map(), settings = { get: (k) => m.get(k) ?? null, set: (o) => { for (const [k, v] of Object.entries(o)) m.set(k, String(v)); } };
  const ap = makeAdsPlus({ db, settings, api: {} });
  ap.saveQs([{ campaign_id: '1', ad_group_id: '11', criterion_id: '501', keyword: 'niềng răng', match_type: 'PHRASE', qs: 6, ctr: 2, rel: 2, lp: 2, cost: 100000, clicks: 10,
    first_page_cpc: 4000, top_of_page_cpc: 9000, first_position_cpc: 20000 },
  { campaign_id: '1', ad_group_id: '11', criterion_id: '502', keyword: 'răng sứ', match_type: 'BROAD', qs: 5, cost: 50000, clicks: 5 }]);
  const v = ap.qsView();
  const a = v.rows.find((r) => r.criterion_id === '501'), b = v.rows.find((r) => r.criterion_id === '502');
  assert.deepEqual([a.first_page_cpc, a.top_of_page_cpc, a.first_position_cpc], [4000, 9000, 20000]);
  assert.equal(b.first_page_cpc, null);
});

test('R.130: gộp chiến lược giá thầu theo chiến dịch, mục tiêu, trạng thái học, CPA / ROAS 30 ngày', async () => {
  const real = globalThis.fetch, saved = { ...config.ads }, savedG = { ...config.google };
  Object.assign(config.ads, { customerId: '1234567890', developerToken: 'x', mode: 'api' }); Object.assign(config.google, { clientId: 'a', clientSecret: 'b', refreshToken: 'c' });
  globalThis.fetch = async (url, o) => {
    if (String(url).includes('oauth2')) return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }));
    const q = JSON.parse(o.body).query;
    const results = /FROM bidding_strategy/.test(q) ? [{ biddingStrategy: { id: '9', name: 'Danh mục CPA', type: 'TARGET_CPA', status: 'ENABLED', campaignCount: '2' } }]
      : [{ campaign: { id: '1', name: 'Niềng răng', biddingStrategyType: 'MAXIMIZE_CONVERSIONS', biddingStrategySystemStatus: 'LEARNING_NEW', maximizeConversions: { targetCpaMicros: '200000000000' } }, metrics: { costMicros: '1000000000000', clicks: '100', conversions: '4', conversionsValue: '0' } },
        { campaign: { id: '1', name: 'Niềng răng', biddingStrategyType: 'MAXIMIZE_CONVERSIONS', biddingStrategySystemStatus: 'LEARNING_NEW', maximizeConversions: { targetCpaMicros: '200000000000' } }, metrics: { costMicros: '600000000000', clicks: '50', conversions: '4', conversionsValue: '0' } },
        { campaign: { id: '2', name: 'Shop', biddingStrategyType: 'MAXIMIZE_CONVERSION_VALUE', biddingStrategySystemStatus: 'ENABLED', maximizeConversionValue: { targetRoas: 4 } }, metrics: { costMicros: '500000000000', clicks: '40', conversions: '5', conversionsValue: '2500000' } }];
    return new Response(JSON.stringify([{ results }]), { headers: { 'content-type': 'application/json' } });
  };
  try {
    g.resetTokenCache();
    const r = await g.fetchBiddingReport();
    assert.equal(r.campaigns.length, 2);
    const a = r.campaigns[0];
    assert.equal(a.name, 'Niềng răng'); assert.equal(a.cost, 1_600_000); assert.equal(a.conversions, 8); assert.equal(a.cpa, 200_000); assert.equal(a.target_cpa, 200_000); assert.equal(a.status, 'LEARNING_NEW');
    assert.equal(r.campaigns[1].target_roas, 4); assert.equal(r.campaigns[1].roas, 5);
    assert.deepEqual(r.portfolios[0], { id: '9', name: 'Danh mục CPA', type: 'TARGET_CPA', status: 'ENABLED', campaigns: 2 });
  } finally { globalThis.fetch = real; Object.assign(config.ads, saved); Object.assign(config.google, savedG); g.resetTokenCache(); void enabled; }
});
