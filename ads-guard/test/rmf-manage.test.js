// RMF bổ sung: R.40 mẫu quảng cáo · M.10 tên / ngày · M.110 xoá · M.140 từ khoá · C.190 thêm nhóm · C.75 chú thích tài khoản · C.65 chuyển đổi trang web
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { config } = await import('../src/config.js');
const g = await import('../src/google.js');
const { createServer } = await import('../src/server.js');
const { permFor } = await import('../src/roles.js');

// Giả lập Google Ads: answer(query) cho search, ghi lại mọi lệnh mutate
async function withAds(answer, fn) {
  const real = globalThis.fetch, saved = { ...config.ads }, savedG = { ...config.google }, sent = [];
  Object.assign(config.ads, { customerId: '1234567890', developerToken: 'x', mode: 'api' }); Object.assign(config.google, { clientId: 'a', clientSecret: 'b', refreshToken: 'c' });
  globalThis.fetch = async (url, o) => {
    const u = String(url);
    if (u.includes('oauth2')) return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }));
    const body = JSON.parse(o.body);
    if (u.includes(':search')) return new Response(JSON.stringify([{ results: answer(body.query) || [] }]), { headers: { 'content-type': 'application/json' } });
    sent.push({ url: u.split('/').pop(), body });
    const resp = u.endsWith('googleAds:mutate') ? { mutateOperationResponses: [{ adGroupResult: { resourceName: 'customers/1234567890/adGroups/555' } }] } : { results: [{ resourceName: 'customers/1234567890/conversionActions/777' }] };
    return new Response(JSON.stringify(resp), { headers: { 'content-type': 'application/json' } });
  };
  try { g.resetTokenCache(); await fn(sent); } finally { globalThis.fetch = real; Object.assign(config.ads, saved); Object.assign(config.google, savedG); g.resetTokenCache(); }
}
const camp = { campaign: { id: '11', name: 'Niềng răng HN', status: 'ENABLED', advertisingChannelType: 'SEARCH', startDateTime: '2026-12-01 00:00:00', endDateTime: '2037-12-30 23:59:59' } };

test('M.110 xoá chiến dịch: phải gõ đúng tên; đúng thì gửi lệnh remove', async () => {
  await withAds(() => [camp], async (sent) => {
    await assert.rejects(g.removeCampaign('11', 'sai tên'), /không khớp/);
    assert.equal(sent.length, 0);
    const r = await g.removeCampaign('11', ' Niềng răng HN ');
    assert.equal(r.ok, true);
    assert.deepEqual(sent[0], { url: 'campaigns:mutate', body: { operations: [{ remove: 'customers/1234567890/campaigns/11' }] } });
  });
});

test('M.10 sửa tên / ngày: chỉ gửi trường đổi; kết thúc trước bắt đầu thì từ chối', async () => {
  await withAds(() => [camp], async (sent) => {
    assert.equal((await g.updateCampaignSettings('11', { name: 'Niềng răng HN', start: '2026-12-01', end: '' })).unchanged, true);
    await g.updateCampaignSettings('11', { name: 'Niềng răng Hà Nội', end: '2027-01-31' });
    const op = sent[0].body.operations[0];
    assert.equal(op.updateMask, 'name,end_date_time'); assert.equal(op.update.name, 'Niềng răng Hà Nội'); assert.equal(op.update.endDateTime, '2027-01-31 23:59:59');
    await assert.rejects(g.updateCampaignSettings('11', { end: '2026-11-01' }), /sau ngày bắt đầu/);
    await assert.rejects(g.updateCampaignSettings('11', { start: '01/12/2026' }), /không hợp lệ/);
  });
});

test('M.140 từ khoá: đổi giá thầu (làm tròn 100 ₫, 0 = theo nhóm) và xoá', async () => {
  const kw = [{ campaign: { id: '11', name: 'Niềng răng HN' }, adGroupCriterion: { status: 'ENABLED', keyword: { text: 'niềng răng' }, cpcBidMicros: '5000000000' } }];
  await withAds(() => kw, async (sent) => {
    await g.setKeywordBid('21', '301', 7250);
    assert.deepEqual(sent[0].body.operations[0], { update: { resourceName: 'customers/1234567890/adGroupCriteria/21~301', cpcBidMicros: '7300000000' }, updateMask: 'cpc_bid_micros' });
    await g.setKeywordBid('21', '301', 0); assert.equal(sent[1].body.operations[0].update.cpcBidMicros, '0');
    await assert.rejects(g.setKeywordBid('21', '301', 50_000_000), /10\.000\.000/);
    await g.removeKeyword('21', '301'); assert.deepEqual(sent.at(-1).body.operations[0], { remove: 'customers/1234567890/adGroupCriteria/21~301' });
    await assert.rejects(g.removeKeyword('21', 'x'), /Mã không hợp lệ/);
  });
});

test('C.190 thêm nhóm quảng cáo vào chiến dịch Tìm kiếm có sẵn: kiểm tra đầu vào, quảng cáo TẠM DỪNG', async () => {
  const p = g.parseAdGroupInput({ name: 'Implant', keywords: '[trồng răng implant]\n"implant giá"\nimplant hà nội\nimplant hà nội', match: 'broad' });
  assert.deepEqual(p.keywords, [{ text: 'trồng răng implant', match: 'EXACT' }, { text: 'implant giá', match: 'PHRASE' }, { text: 'implant hà nội', match: 'BROAD' }]);
  assert.equal(p.ad, null); assert.deepEqual(p.errors, []);
  const bad = g.parseAdGroupInput({ name: '', keywords: '', final_url: 'abc', headlines: 'a\nb', descriptions: 'x'.repeat(91) });
  assert.ok(bad.errors.some((e) => /Tên nhóm/.test(e)) && bad.errors.some((e) => /1 từ khoá/.test(e)) && bad.errors.some((e) => /Link/.test(e)) && bad.errors.some((e) => /3–15 tiêu đề/.test(e)) && bad.errors.some((e) => /90 ký tự/.test(e)));
  await withAds(() => [camp], async (sent) => {
    const r = await g.addAdGroupToCampaign('11', { name: 'Implant', keywords: 'implant\nimplant giá', final_url: 'https://nhakhoa.vn/implant', headlines: 'Trồng Implant\nGiá Tốt\nBảo Hành', descriptions: 'Mô tả 1\nMô tả 2' });
    assert.equal(r.adGroupId, '555');
    const ops = sent[0].body.mutateOperations;
    assert.equal(ops.length, 4); assert.equal(ops[0].adGroupOperation.create.campaign, 'customers/1234567890/campaigns/11');
    assert.equal(ops[3].adGroupAdOperation.create.status, 'PAUSED'); assert.equal(ops[3].adGroupAdOperation.create.ad.responsiveSearchAd.headlines.length, 3);
    await assert.rejects(g.addAdGroupToCampaign('11', { name: 'X', keywords: '' }), /1 từ khoá/);
  });
  await withAds(() => [{ campaign: { ...camp.campaign, advertisingChannelType: 'PERFORMANCE_MAX' } }], async () => {
    await assert.rejects(g.addAdGroupToCampaign('11', { name: 'X', keywords: 'a' }), /chiến dịch Tìm kiếm/);
  });
});

test('C.75 chú thích cấp tài khoản: thêm (≤ 25 ký tự, bỏ trùng), liệt kê, gỡ', async () => {
  await withAds((q) => /customer_asset/.test(q) ? [{ asset: { id: '91', calloutAsset: { calloutText: 'Tư vấn miễn phí' } }, customerAsset: { status: 'ENABLED', resourceName: 'customers/1234567890/customerAssets/91~CALLOUT' } }] : [], async (sent) => {
    assert.deepEqual((await g.listAccountCallouts())[0], { id: '91', text: 'Tư vấn miễn phí', status: 'ENABLED', rn: 'customers/1234567890/customerAssets/91~CALLOUT' });
    await assert.rejects(g.addAccountCallouts(['x'.repeat(26)]), /25 ký tự/);
    await g.addAccountCallouts(['Bảo hành 5 năm', 'Trả góp 0%', 'Bảo hành 5 năm']);
    const ops = sent[0].body.mutateOperations;
    assert.equal(ops.length, 4); assert.equal(ops[2].customerAssetOperation.create.fieldType, 'CALLOUT'); assert.equal(ops[2].customerAssetOperation.create.asset, ops[0].assetOperation.create.resourceName);
    await g.removeAccountCallout('91'); assert.deepEqual(sent[1], { url: 'customerAssets:mutate', body: { operations: [{ remove: 'customers/1234567890/customerAssets/91~CALLOUT' }] } });
  });
});

test('C.65 chuyển đổi trang web: tạo WEBPAGE rồi trả thẻ toàn trang + đoạn mã sự kiện', async () => {
  const snip = { tagSnippets: [{ type: 'WEBPAGE', pageFormat: 'HTML', globalSiteTag: '<script>gtag-global</script>', eventSnippet: "<script>gtag('event','conversion')</script>" }] };
  await withAds((q) => /tag_snippets/.test(q) ? [{ conversionAction: { id: '777', name: 'Gửi form', status: 'ENABLED', category: 'SUBMIT_LEAD_FORM', ...snip } }] : [], async (sent) => {
    await assert.rejects(g.createWebConversion({ name: '' }), /1–100/);
    await assert.rejects(g.createWebConversion({ name: 'A', category: 'XYZ' }), /không hợp lệ/);
    const r = await g.createWebConversion({ name: 'Gửi form', value: 50000 });
    const c = sent[0].body.operations[0].create;
    assert.equal(c.type, 'WEBPAGE'); assert.equal(c.countingType, 'ONE_PER_CLICK'); assert.equal(c.valueSettings.defaultValue, 50000);
    assert.equal(r.id, '777'); assert.match(r.global_site_tag, /gtag-global/); assert.match(r.event_snippet, /conversion/);
    assert.equal((await g.listWebConversions())[0].event_snippet, snip.tagSnippets[0].eventSnippet);
  });
});

test('R.40 + M.140: bảng mẫu quảng cáo và từ khoá của chiến dịch, gộp số liệu 30 ngày', async () => {
  await withAds((q) => {
    if (/FROM campaign WHERE/.test(q)) return [camp];
    if (/FROM ad_group WHERE/.test(q)) return [{ adGroup: { id: '21', name: 'Nhóm A', status: 'ENABLED', cpcBidMicros: '3000000000' } }];
    if (/FROM ad_group_criterion/.test(q)) return [{ adGroup: { id: '21', name: 'Nhóm A' }, adGroupCriterion: { criterionId: '301', status: 'ENABLED', keyword: { text: 'niềng răng', matchType: 'PHRASE' }, qualityInfo: { qualityScore: 7 } } }];
    if (/FROM keyword_view/.test(q)) return [{ adGroup: { id: '21' }, adGroupCriterion: { criterionId: '301' }, metrics: { impressions: '100', clicks: '10', costMicros: '200000000000', conversions: '2' } },
      { adGroup: { id: '21' }, adGroupCriterion: { criterionId: '301' }, metrics: { impressions: '50', clicks: '5', costMicros: '100000000000', conversions: '1' } }];
    if (/ad_group_ad.policy_summary/.test(q)) return [{ adGroup: { id: '21', name: 'Nhóm A' }, adGroupAd: { status: 'ENABLED', adStrength: 'GOOD', policySummary: { approvalStatus: 'APPROVED' },
      ad: { id: '401', type: 'RESPONSIVE_SEARCH_AD', finalUrls: ['https://nhakhoa.vn'], responsiveSearchAd: { headlines: [{ text: 'H1' }, { text: 'H2' }], descriptions: [{ text: 'D1' }] } } } }];
    if (/FROM ad_group_ad/.test(q)) return [{ adGroup: { id: '21' }, adGroupAd: { ad: { id: '401' } }, metrics: { impressions: '1000', clicks: '40', costMicros: '400000000000', conversions: '4' } }];
    return [];
  }, async () => {
    const r = await g.fetchCampaignManage('11');
    assert.equal(r.campaign.start, '2026-12-01');
    assert.deepEqual([r.keywords[0].clicks, r.keywords[0].cost, r.keywords[0].conversions, r.keywords[0].qs], [15, 300000, 3, 7]);
    const a = r.ads[0]; assert.deepEqual([a.headlines, a.approval, a.strength, a.clicks, a.ctr, a.cpa], [['H1', 'H2'], 'APPROVED', 'GOOD', 40, 0.04, 100000]);
    assert.equal(r.groups[0].cpc, 3000);
  });
});

let server, base, owner, viewer;
const login = async (user, password) => (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user, password }) })).headers.get('set-cookie').split(';')[0];
before(async () => {
  server = createServer(openDb(':memory:'), { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok)); base = `http://127.0.0.1:${server.address().port}`;
  owner = await login('admin', 'matkhau-test-1');
  await fetch(base + '/api/users', { method: 'POST', headers: { cookie: owner, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Xem', username: 'xem2', role: 'viewer', clients: 'all', password: 'matkhau-xem-2', mustChange: false }) });
  viewer = await login('xem2', 'matkhau-xem-2');
});
after(() => server.close());

test('Route: người xem không sửa được; chưa kết nối Google Ads thì báo rõ', async () => {
  const post = (p, cookie, body = {}) => fetch(base + p, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  for (const p of ['/api/campaigns/11/bidding', '/api/campaigns/ads/edit', '/api/campaigns/11/remove', '/api/campaigns/11/settings', '/api/campaigns/11/adgroups', '/api/campaigns/keywords/bid', '/api/campaigns/keywords/remove', '/api/campaigns/account/callouts', '/api/campaigns/account/conversions'])
    assert.equal((await post(p, viewer)).status, 403, p);
  const a = await (await fetch(base + '/api/campaigns/account', { headers: { cookie: viewer } })).json();
  assert.equal(a.on, false); assert.ok(a.categories.SUBMIT_LEAD_FORM);
  const r = await post('/api/campaigns/11/remove', owner, { confirm: 'x' });
  assert.equal(r.status, 400); assert.match((await r.json()).error, /Google Ads API/);
  assert.equal(permFor('GET', '/api/campaigns/11/manage'), 'optimize.view'); assert.equal(permFor('POST', '/api/campaigns/11/remove'), 'ads.edit');
  assert.equal((await fetch(base + '/campaigns', { headers: { cookie: viewer } })).status, 200);
});

test('M.96/97/98 đổi chiến lược / mục tiêu giá thầu trực tiếp; chiến lược danh mục thì từ chối', async () => {
  const row = (x = {}) => [{ campaign: { id: '11', name: 'Niềng răng HN', biddingStrategyType: 'MAXIMIZE_CONVERSIONS', ...x } }];
  await withAds(() => row(), async (sent) => {
    await g.setCampaignBidding('11', { strategy: 'tcpa', target: 250000 });
    assert.deepEqual(sent[0].body.operations[0], { update: { resourceName: 'customers/1234567890/campaigns/11', maximizeConversions: { targetCpaMicros: '250000000000' } }, updateMask: 'maximize_conversions.target_cpa_micros' });
    await g.setCampaignBidding('11', { strategy: 'troas', target: 4 }); assert.equal(sent[1].body.operations[0].updateMask, 'maximize_conversion_value.target_roas');
    await g.setCampaignBidding('11', { strategy: 'maxconv' }); assert.equal(sent[2].body.operations[0].update.maximizeConversions.targetCpaMicros, '0');
    await g.setCampaignBidding('11', { strategy: 'maxclicks', target: 8000 }); assert.equal(sent[3].body.operations[0].update.targetSpend.cpcBidCeilingMicros, '8000000000');
    await assert.rejects(g.setCampaignBidding('11', { strategy: 'tcpa', target: 500 }), /1\.000/);
    await assert.rejects(g.setCampaignBidding('11', { strategy: 'troas', target: 0.05 }), /10%/);
    await assert.rejects(g.setCampaignBidding('11', { strategy: 'x' }), /không hợp lệ/);
  });
  await withAds(() => row({ biddingStrategyType: 'TARGET_CPA' }), async (sent) => {
    await g.setCampaignBidding('11', { strategy: 'tcpa', target: 300000 }); assert.equal(sent[0].body.operations[0].updateMask, 'target_cpa.target_cpa_micros');
  });
  await withAds(() => row({ biddingStrategy: 'customers/1/biddingStrategies/9' }), async (sent) => {
    await assert.rejects(g.setCampaignBidding('11', { strategy: 'tcpa', target: 300000 }), /danh mục/); assert.equal(sent.length, 0);
  });
});

test('M.130 sửa mẫu quảng cáo RSA: cập nhật tiêu đề / mô tả / link; loại khác thì từ chối', async () => {
  const ad = (type) => [{ campaign: { id: '11', name: 'Niềng răng HN' }, adGroupAd: { ad: { type, finalUrls: ['https://a.vn'], responsiveSearchAd: { headlines: [{ text: 'Cũ' }], descriptions: [] } } } }];
  await withAds(() => ad('RESPONSIVE_SEARCH_AD'), async (sent) => {
    await g.updateResponsiveSearchAd('21', '401', { headlines: 'H1\nH2\nH3', descriptions: 'D1\nD2', final_url: 'https://nhakhoa.vn' });
    const op = sent[0].body.operations[0];
    assert.equal(sent[0].url, 'ads:mutate'); assert.equal(op.update.resourceName, 'customers/1234567890/ads/401');
    assert.equal(op.updateMask, 'final_urls,responsive_search_ad.headlines,responsive_search_ad.descriptions'); assert.deepEqual(op.update.finalUrls, ['https://nhakhoa.vn']);
    await assert.rejects(g.updateResponsiveSearchAd('21', '401', { headlines: 'H1', descriptions: 'D1\nD2', final_url: 'https://nhakhoa.vn' }), /3–15/);
  });
  await withAds(() => ad('EXPANDED_TEXT_AD'), async () => { await assert.rejects(g.updateResponsiveSearchAd('21', '401', { headlines: 'a\nb\nc', descriptions: 'd\ne', final_url: 'https://x.vn' }), /RSA/); });
});
