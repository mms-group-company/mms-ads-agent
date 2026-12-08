// 🚀 Google Ads nâng cao: Điểm chất lượng, tiêu đề yếu, phủ định chung, Keyword Planner, chẩn đoán chuyển đổi, EC for Leads, Customer Match
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { makeSettings } = await import('../src/settings.js');
const { rootConfig, config } = await import('../src/config.js');
const { makeAdsPlus, NEG_SET, CM_LIST } = await import('../src/adsplus.js');
const { normPhone, normEmail, userIdentifiers } = await import('../src/hashid.js');
const { permFor } = await import('../src/roles.js');

const sha = (s) => createHash('sha256').update(s).digest('hex');
const DAY = 86400_000;

function setup(over = {}) {
  const db = openDb(':memory:'), settings = makeSettings(db);
  settings.set({ 'google.clientId': 'c', 'google.clientSecret': 's', 'google.refreshToken': 'r', 'ads.developerToken': 'd', 'ads.customerId': '1234567890', 'ads.mode': '', 'ads.campaigns': '' });
  const calls = [];
  const api = {
    fetchKeywordQuality: async () => [],
    fetchAssetLabels: async () => [],
    findSharedNegativeSet: async () => null,
    createSharedNegativeSet: async (n) => { calls.push(['createSet', n]); return { id: '77', rn: 'customers/1/sharedSets/77', count: 0 }; },
    listSharedNegatives: async () => [{ id: '1', text: 'việc làm', match: 'PHRASE' }],
    addSharedNegatives: async (rn, items) => { calls.push(['addNeg', rn, items]); return items.length; },
    removeSharedNegatives: async (id, ids) => { calls.push(['rmNeg', id, ids]); return ids.length; },
    attachSharedSet: async (rn) => { calls.push(['attach', rn]); return { total: 3, added: 1 }; },
    fetchKeywordIdeas: async (q) => { calls.push(['ideas', q]); return [{ keyword: 'niềng răng', searches: 9900, competition: 'HIGH', low: 5000, high: 20000 }, { keyword: 'niềng răng miễn phí', searches: 50, competition: 'LOW', low: 0, high: 0 }, { keyword: 'niềng răng trong suốt', searches: 2400, competition: 'MEDIUM', low: 8000, high: 30000 }]; },
    addKeyword: async (ag, t, m) => { calls.push(['addKw', ag, t, m]); return { ok: true }; },
    fetchOfflineUploadDiagnostics: async () => ({ clients: [], actions: [{ name: 'Ads Guard - Chuyển đổi website', status: 'NEEDS_ATTENTION', total: 10, ok: 6, alerts: [{ error: 'CLICK_NOT_FOUND', pct: 0.4 }] }] }),
    findCrmList: async () => null,
    createCustomerMatchList: async (n) => { calls.push(['cmCreate', n]); return 'customers/1/userLists/9'; },
    uploadCustomerMatch: async (rn, people) => { calls.push(['cmUpload', rn, people]); return { sent: people.length }; },
    excludeUserListInCampaigns: async (rn, o) => { calls.push(['cmExclude', rn, o]); return { total: 2, added: 2 }; },
    ...over,
  };
  const sent = [];
  let t = Date.parse('2026-12-08T03:00:00Z');
  const ap = makeAdsPlus({ db, settings, api, send: async (m) => sent.push(m), dashUrl: () => 'https://x', now: () => t, rsa: { generate: async (b) => ({ id: 1, ...b }) } });
  return { db, settings, ap, calls, sent, setNow: (v) => { t = v; }, now: () => t };
}
const kw = (id, qs, o = {}) => ({ campaign_id: '1', campaign_name: 'C1', ad_group_id: '11', ad_group_name: 'G1', criterion_id: id, keyword: 'kw' + id, match_type: 'PHRASE', qs, ctr: 2, rel: 2, lp: 2, impressions: 100, clicks: 10, cost: 50000, conversions: 1, ...o });

test('chuẩn hoá + băm email / SĐT theo chuẩn Google', () => {
  assert.equal(normPhone('0912 345 678'), '+84912345678');
  assert.equal(normPhone('84912345678'), '+84912345678');
  assert.equal(normPhone('+84 912-345-678'), '+84912345678');
  assert.equal(normPhone('912345678'), '+84912345678');
  assert.equal(normPhone('123'), '');
  assert.equal(normEmail(' John.Doe+ads@Gmail.com '), 'johndoe@gmail.com');
  assert.equal(normEmail('A.B@company.vn'), 'a.b@company.vn');
  assert.equal(normEmail('khong-phai-email'), '');
  const ids = userIdentifiers({ email: 'a@b.vn', phone: '0912345678' });
  assert.deepEqual(ids, [{ hashedEmail: sha('a@b.vn') }, { hashedPhoneNumber: sha('+84912345678') }]);
  assert.ok(!JSON.stringify(ids).includes('0912345678'), 'không lộ số gốc');
});

test('Điểm chất lượng: lưu theo ngày, tóm tắt, phát hiện tụt điểm + báo Telegram 1 lần/ngày', async () => {
  const { ap, sent, setNow, now } = setup();
  ap.saveQs([kw('1', 8), kw('2', 7, { lp: 2 }), kw('3', 5)], '2026-12-01');
  let rows = [kw('1', 5, { lp: 1, ctr: 2 }), kw('2', 7), kw('3', 3, { rel: 1 })];
  const api2 = setup({ fetchKeywordQuality: async () => rows });
  api2.ap.saveQs([kw('1', 8), kw('2', 7), kw('3', 5)], '2026-12-01');
  const r = await api2.ap.tick();
  assert.equal(r.qs, 3);
  const v = api2.ap.qsView();
  assert.equal(v.latest, '2026-12-08');
  assert.equal(v.summary.low, 1); assert.equal(v.summary.lowCost, 50000);
  assert.equal(v.drops.length, 2, 'kw1 8→5, kw3 5→3');
  assert.ok(v.drops.find((d) => d.criterion_id === '1').why.some((w) => w.includes('Trải nghiệm trang đích')));
  assert.equal(api2.sent.length, 1); assert.match(api2.sent[0], /Điểm chất lượng tụt ở 2 từ khóa/);
  assert.match(v.rows.find((x) => x.criterion_id === '1').advice, /trang đích/);
  await api2.ap.tick(); // cùng ngày → không chạy lại, không báo lại
  assert.equal(api2.sent.length, 1);
  assert.equal(api2.ap.qsHistory('11', '1').length, 2);
  assert.equal(api2.ap.qsView().trend.length, 2);
  // Chỉ chiến dịch thuộc dự án
  api2.settings.set({ 'ads.campaigns': '999' });
  assert.equal(api2.ap.qsView().rows.length, 0);
  api2.settings.set({ 'ads.campaigns': '' });
  void ap; void sent; void setNow; void now;
});

test('Tiêu đề / mô tả: nhóm theo nhóm QC, đếm câu Thấp, AI viết lại tránh câu yếu', async () => {
  const A = (text, label, field = 'HEADLINE', imp = 1000, clicks = 50) => ({ campaign_id: '1', campaign_name: 'C1', ad_group_id: '11', ad_group_name: 'G1', ad_id: '501', final_url: 'https://a.vn', field, text, label, impressions: imp, clicks });
  const { ap } = setup({ fetchAssetLabels: async () => [A('Niềng răng giá tốt', 'BEST'), A('Gọi ngay', 'LOW'), A('Uy tín 10 năm', 'GOOD'), A('Mô tả yếu', 'LOW', 'DESCRIPTION')] });
  await ap.tick();
  const v = ap.assetsView();
  assert.equal(v.groups.length, 1); assert.equal(v.low, 2); assert.equal(v.labeled, true);
  const d = await ap.aiRewrite('11');
  assert.equal(d.ad_group_id, '11'); assert.equal(d.final_url, 'https://a.vn');
  assert.match(d.note, /THẤP.*Gọi ngay/); assert.match(d.note, /TỐT NHẤT.*Niềng răng giá tốt/);
  await assert.rejects(ap.aiRewrite('999'), /Không tìm thấy/);
  // API không trả nhãn → tự xếp theo tỷ lệ click
  const { ap: ap2 } = setup({ fetchAssetLabels: async () => [A('a', '', 'HEADLINE', 1000, 100), A('b', '', 'HEADLINE', 1000, 10), A('c', '', 'HEADLINE', 1000, 40), A('d', '', 'HEADLINE', 50, 0)] });
  await ap2.tick();
  const items = ap2.assetsView().groups[0].ads[0].items;
  const lab = Object.fromEntries(items.map((i) => [i.text, i.label]));
  assert.deepEqual(lab, { a: 'BEST', b: 'LOW', c: 'GOOD', d: 'LEARNING' });
});

test('Phủ định chung: tạo danh sách, thêm bộ mẫu + từ tự nhập (bỏ trùng), gắn vào chiến dịch, xoá', async () => {
  const { ap, calls } = setup();
  const r = await ap.addNegatives({ words: 'Tuyển dụng\nmiễn phí; abc', presets: ['jobs'], match: 'PHRASE' });
  assert.deepEqual(calls[0], ['createSet', NEG_SET]);
  const added = calls.find((c) => c[0] === 'addNeg')[2].map((x) => x.text);
  assert.ok(added.includes('tuyển dụng') && added.includes('miễn phí') && added.includes('abc') && added.includes('lương'));
  assert.ok(!added.includes('việc làm'), 'đã có trong danh sách → bỏ qua');
  assert.equal(r.attached.total, 3); assert.match(r.message, /gắn vào 3 chiến dịch/);
  await assert.rejects(ap.addNegatives({ words: '' }), /ít nhất 1 từ/);
  const { ap: ap2, calls: c2 } = setup({ findSharedNegativeSet: async () => ({ id: '77', rn: 'rn77', count: 1 }) });
  assert.equal((await ap2.removeNegatives(['1', 'x;drop'])).removed, 1);
  assert.deepEqual(c2.find((c) => c[0] === 'rmNeg'), ['rmNeg', '77', ['1']]);
});

test('Gợi ý từ khóa: đánh dấu từ đã có / từ rác, chỉ thêm vào nhóm QC thuộc dự án', async () => {
  const { ap, db, calls, settings } = setup();
  db.prepare('INSERT INTO ads_ad_groups VALUES (?,?,?,?,?,0)').run('11', 'G1', '1', 'C1', 'https://a.vn');
  db.prepare('INSERT INTO ads_ad_groups VALUES (?,?,?,?,?,0)').run('22', 'G2', '2', 'C2', 'https://b.vn');
  db.prepare('INSERT INTO ads_keywords VALUES (?,?,?,?)').run('11', '1', 'niềng răng', 'PHRASE');
  const r = await ap.ideas({ keywords: 'niềng răng', url: 'https://a.vn' });
  assert.deepEqual(calls[0], ['ideas', { keywords: ['niềng răng'], url: 'https://a.vn' }]);
  assert.equal(r.ideas[0].keyword, 'niềng răng'); assert.equal(r.ideas[0].have, true);
  assert.equal(r.ideas.find((i) => i.keyword === 'niềng răng miễn phí').junk, true);
  await assert.rejects(ap.ideas({ url: 'javascript:alert(1)' }), /http/);
  settings.set({ 'ads.campaigns': '1' });
  assert.deepEqual(ap.adGroups().map((g) => g.ad_group_id), ['11']);
  await assert.rejects(ap.addIdeas({ ad_group_id: '22', keywords: ['x'] }), /thuộc dự án/);
  const a = await ap.addIdeas({ ad_group_id: '11', keywords: ['niềng răng trong suốt'], match: 'EXACT' });
  assert.equal(a.added, 1); assert.deepEqual(calls.at(-1), ['addKw', '11', 'niềng răng trong suốt', 'EXACT']);
});

test('Chẩn đoán chuyển đổi: Ads báo gấp nhiều lần lead thật, hành động xem trang làm chuyển đổi chính, đếm mọi lần', async () => {
  const { ap, db, now } = setup();
  const d = new Date(now() + 7 * 3600_000).toISOString().slice(0, 10);
  db.prepare(`INSERT INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(d, '1', 'C1', 'SEARCH', 'ENABLED', 1000, 100, 500000, 40, 0, 0, 0);
  for (let i = 0; i < 5; i++) db.prepare(`INSERT INTO leads (name, phone, created_at, gclid) VALUES (?,?,?,?)`).run('k' + i, '090000000' + i, now() - DAY, i ? null : 'g1');
  const act = db.prepare('INSERT INTO ads_conv_actions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');
  act.run('1', 'Xem trang cảm ơn', 'ENABLED', 'WEBPAGE', 'PAGE_VIEW', 1, 'ONE_PER_CLICK', 30, 1, '', 30, 30, 0);
  act.run('2', 'Gửi form', 'ENABLED', 'WEBPAGE', 'SUBMIT_LEAD_FORM', 1, 'MANY_PER_CLICK', 30, 1, '', 10, 10, 0);
  act.run('3', 'Ads Guard - Chuyển đổi website', 'ENABLED', 'UPLOAD_CLICKS', 'SUBMIT_LEAD_FORM', 1, 'ONE_PER_CLICK', 30, 1, '', 2, 2, 0);
  db.prepare(`INSERT INTO conversions (gclid, created_at, uploaded_to_ads, upload_error) VALUES ('g', ?, -1, 'CLICK_NOT_FOUND')`).run(now() - DAY);
  const r = await ap.diagnostics();
  assert.equal(r.ads.conv, 40); assert.equal(r.leads.n, 5); assert.equal(r.ratio, 8);
  const txt = r.issues.map((i) => i.text).join('\n');
  assert.match(r.issues[0].text, /gấp 8 lần/);
  assert.match(txt, /"Xem trang cảm ơn" \(PAGE_VIEW\)/);
  assert.match(txt, /"Gửi form" đếm MỌI lần/);
  assert.match(txt, /2 hành động cùng loại SUBMIT_LEAD_FORM/);
  assert.match(txt, /Chỉ 1\/5 lead có mã click/);
  assert.equal(r.upload.failed, 1); assert.equal(r.upload.errors[0].e, 'CLICK_NOT_FOUND');
  assert.equal(r.google.actions[0].ok, 6);
});

test('Customer Match: chỉ khách chốt đơn có liên hệ, gửi 1 lần, tuỳ chọn loại trừ; EC for Leads lưu cài đặt', async () => {
  const { ap, db, calls } = setup();
  db.prepare(`INSERT INTO leads (name, phone, email, status, created_at) VALUES ('a', '0912345678', '', 'won', 1), ('b', '', 'b@x.vn', 'won', 2), ('c', '0900000000', '', 'new', 3), ('d', '', '', 'won', 4)`).run();
  assert.equal((await ap.customerMatch()).skipped, true, 'mặc định tắt');
  const c = ap.save({ cm: true, cmExclude: true, ecl: true });
  assert.equal(c.cm, true); assert.equal(c.ecl, true); assert.equal(rootConfig.ads.ecl, true);
  const r = await ap.customerMatch();
  assert.equal(r.sent, 2);
  assert.deepEqual(calls.find((x) => x[0] === 'cmCreate'), ['cmCreate', CM_LIST]);
  assert.deepEqual(calls.find((x) => x[0] === 'cmExclude')[2], { scope: true });
  assert.equal((await ap.customerMatch()).sent, 0, 'không gửi lại khách đã gửi');
  ap.save({ ecl: false });
  assert.equal(rootConfig.ads.ecl, false);
});

test('Dự án chỉ dùng Script (khách dùng thử) không chạy; phân quyền đường dẫn', async () => {
  const { ap, settings } = setup();
  settings.set({ 'ads.mode': 'script' });
  assert.equal((await ap.tick()).skipped, true);
  await assert.rejects(ap.ideas({ keywords: 'a' }), /Google Ads API/);
  settings.set({ 'ads.mode': '' });
  assert.equal(permFor('GET', '/adsplus'), 'optimize.view');
  assert.equal(permFor('GET', '/api/adsplus/qs'), 'optimize.view');
  assert.equal(permFor('POST', '/api/adsplus/negatives/add'), 'ads.edit');
  assert.equal(permFor('POST', '/api/adsplus/settings'), 'settings');
});

test('Sửa chuyển đổi bằng 1 nút: Phụ / đếm Một lần, chặn khi là chuyển đổi chính duy nhất, Google từ chối thì hướng dẫn tay', async () => {
  const fixes = [];
  const { db, ap } = setup({ updateConversionAction: async (id, o) => { fixes.push([id, o]); if (id === '9') throw Object.assign(new Error('MUTATE_NOT_ALLOWED'), { raw: '' }); return {}; } });
  const old = { ...config.ads }, oldG = { ...config.google };
  Object.assign(config.google, { clientId: 'c', clientSecret: 's', refreshToken: 'r' }); Object.assign(config.ads, { developerToken: 'd', customerId: '1', mode: 'api' });
  try {
    const ins = db.prepare('INSERT INTO ads_conv_actions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');
    ins.run('7', 'Local actions - Directions', 'ENABLED', 'GOOGLE_HOSTED', 'GET_DIRECTIONS', 1, 'MANY_PER_CLICK', 30, 1, '', 300, 300, 0);
    ins.run('8', 'Gửi form', 'ENABLED', 'WEBPAGE', 'SUBMIT_LEAD_FORM', 1, 'MANY_PER_CLICK', 30, 1, '', 20, 20, 0);
    ins.run('9', 'Local actions - Other', 'ENABLED', 'GOOGLE_HOSTED', 'ENGAGEMENT', 1, 'MANY_PER_CLICK', 30, 1, '', 50, 50, 0);
    const D = await ap.diagnostics();
    assert.ok(D.issues.some((i) => i.fixId === '7' && i.fixKind === 'secondary')); assert.ok(D.issues.some((i) => i.fixId === '8' && i.fixKind === 'once'));
    assert.equal(D.issues.filter((i) => i.fixId === '7' && i.fixKind === 'secondary').length, 1, 'không trùng nút');
    assert.match((await ap.fixConversion({ id: '7', kind: 'secondary' })).message, /Hành động phụ.*học lại/);
    assert.deepEqual(fixes.at(-1), ['7', { primary: false }]); assert.equal(db.prepare("SELECT primary_goal FROM ads_conv_actions WHERE id = '7'").get().primary_goal, 0);
    await ap.fixConversion({ id: '8', kind: 'once' }); assert.deepEqual(fixes.at(-1), ['8', { counting: 'ONE_PER_CLICK' }]);
    await assert.rejects(ap.fixConversion({ id: '9', kind: 'secondary' }), /sửa tay|Sửa tay/);
    db.prepare("UPDATE ads_conv_actions SET primary_goal = 0 WHERE id = '9'").run();
    await assert.rejects(ap.fixConversion({ id: '8', kind: 'secondary' }), /duy nhất/);
    await assert.rejects(ap.fixConversion({ id: '8', kind: 'xoa' }), /không hợp lệ/);
  } finally { Object.assign(config.ads, old); Object.assign(config.google, oldG); }
});
