// 73, 74, 76, 78–84, 86, 87: Kinh doanh, đa kênh, chất lượng lead, đo lường nâng cao, dữ liệu cá nhân (cấp từng khách hàng)
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { makeSettings } = await import('../src/settings.js');
const { makeBusiness } = await import('../src/business.js');
const { makeChannels, parseChannelCsv, channelOf } = await import('../src/channels.js');
const { makePrivacy, maskPhone } = await import('../src/privacy.js');
const { makeRange, vnDate } = await import('../src/range.js');

const D = 86400_000, NOW = Date.now();
const day = (n) => vnDate(NOW - n * D);
const R30 = () => makeRange(day(30), day(0));

function fresh() {
  const db = openDb(':memory:');
  return { db, settings: makeSettings(db) };
}
// 2 chiến dịch, 60 ngày: A tiêu nhiều ngày thì ra thêm chuyển đổi rẻ, B tiêu nhiều cũng không ra thêm (bão hòa)
function seedAds(db) {
  const ad = db.prepare('INSERT INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  for (let i = 1; i <= 60; i++) {
    const hi = i % 2 === 0;
    ad.run(day(i), 'A', 'Search A', 'SEARCH', 'ENABLED', 1000, 50, hi ? 600_000 : 300_000, hi ? 6 : 3, 0, 0, 500_000);
    ad.run(day(i), 'B', 'Search B', 'SEARCH', 'ENABLED', 1000, 50, hi ? 800_000 : 400_000, 2, 0, 0, 700_000);
  }
  db.prepare('INSERT INTO ads_is_daily VALUES (?,?,?,?,?,?,?,?)').run(day(2), 'A', 1000, 0.5, 0.2, 0.3, 0.3, 0.1);
}

test('74: mục tiêu tháng — tiến độ, dự kiến, mục tiêu kế thừa sang tháng sau', () => {
  const { db, settings } = fresh();
  const biz = makeBusiness({ db, settings });
  assert.equal(biz.goals().rows.length, 0, 'chưa đặt mục tiêu');
  const ym = vnDate(NOW).slice(0, 7);
  const ld = db.prepare("INSERT INTO leads (created_at, quality, status) VALUES (?, 'ok', 'new')");
  for (let i = 0; i < 3; i++) ld.run(Date.parse(`${ym}-01T03:00:00Z`) + i * 1000);
  biz.saveCfg({ goal: { month: ym, leads: 10000, cpl: 200000 } });
  const g = biz.goals();
  assert.equal(g.rows[0].key, 'leads');
  assert.equal(g.rows[0].actual, 3);
  assert.equal(g.rows[0].status, 'bad', '3 khách mà mục tiêu 10.000 → trượt');
  assert.match(g.rows[0].advice, /Cần thêm/);
  assert.throws(() => biz.saveCfg({ margin: 0 }), /không hợp lệ/);
  // Tháng sau chưa đặt → dùng lại mục tiêu tháng này
  const next = Date.parse(`${ym}-01T05:00:00Z`) + 40 * D;
  assert.equal(biz.goals(next).goal.inherited, ym);
});

test('73: lợi nhuận thật — hòa vốn, CPL tối đa, lãi theo chiến dịch', () => {
  const { db, settings } = fresh();
  seedAds(db);
  const ins = db.prepare("INSERT INTO leads (created_at, quality, status, value, won_at, utm_campaign) VALUES (?, 'ok', ?, ?, ?, 'Search A')");
  for (let i = 0; i < 20; i++) { const t = NOW - (i + 1) * D; ins.run(t, i < 5 ? 'won' : 'new', i < 5 ? 4_000_000 : 0, i < 5 ? t : null); }
  const biz = makeBusiness({ db, settings });
  biz.saveCfg({ margin: 50, repeat: 2 });
  const p = biz.profit(R30());
  assert.equal(p.won, 5); assert.equal(p.revenue, 20_000_000);
  assert.equal(p.breakEvenRoas, 2);
  assert.equal(p.aov, 4_000_000);
  assert.ok(p.maxCpl > 0, 'có mức CPL hòa vốn');
  assert.equal(p.maxCpl, Math.round(4_000_000 * 0.5 * 2 * (5 / 20)));
  assert.ok(p.campaigns.some((c) => c.campaign === 'Search B' && c.profit < 0), 'chiến dịch B tiêu tiền không ra đơn → lỗ');
  assert.equal(p.trend.length, 6);
});

test('76: chia ngân sách theo chi phí biên → đề xuất chờ duyệt', () => {
  const { db, settings } = fresh();
  seedAds(db);
  const made = [];
  const biz = makeBusiness({ db, settings, rules: { suggest: (a) => { made.push(a); return { id: made.length }; } } });
  const al = biz.allocation();
  const a = al.items.find((x) => x.id === 'A'), b = al.items.find((x) => x.id === 'B');
  assert.ok(a.marginal > 0 && a.marginal < 150_000, `A: thêm ~300k ra thêm 3 chuyển đổi (${a.marginal})`);
  assert.equal(b.saturated, true, 'B tiêu thêm không ra thêm → bão hòa');
  assert.match(a.advice, /hết ngân sách/);
  assert.equal(al.moves.length, 1);
  assert.equal(al.moves[0].from.id, 'B'); assert.equal(al.moves[0].to.id, 'A');
  biz.applyMove(al.moves[0]);
  assert.equal(made.length, 2);
  assert.ok(made.every((x) => x.kind === 'budget' && x.rule === 'alloc'));
  assert.ok(made.find((x) => x.campaign_id === 'B').params.amount < 700_000);
  assert.ok(made.find((x) => x.campaign_id === 'A').params.amount > 500_000);
});

test('76: có giả lập ngân sách của Google → dùng chi phí biên của Google (tăng / giảm), tối đa 3 cặp chuyển tiền', () => {
  const { db, settings } = fresh();
  seedAds(db);
  const ad = db.prepare('INSERT INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  for (let i = 1; i <= 60; i++) { const hi = i % 2 === 0; ad.run(day(i), 'C', 'Search C', 'SEARCH', 'ENABLED', 1000, 50, hi ? 400_000 : 200_000, hi ? 5 : 2.5, 0, 0, 400_000); }
  const pts = (rows) => rows.map(([budget, cost, conversions]) => ({ budget, target_cpa: null, cost, conversions }));
  settings.set({ _adsSims: JSON.stringify({ at: 1, list: [
    { campaign_id: 'A', type: 'TARGET_CPA', start: '2026-12-01', end: '2026-12-07', points: pts([[300_000, 2_100_000, 21], [500_000, 3_150_000, 28], [800_000, 4_200_000, 31]]) },
    { campaign_id: 'B', type: 'BUDGET', start: '2026-12-01', end: '2026-12-07', points: pts([[400_000, 2_800_000, 14], [700_000, 4_200_000, 14.5], [1_000_000, 5_600_000, 14.6]]) },
    { campaign_id: 'C', type: 'TARGET_CPA', start: '2026-12-01', end: '2026-12-07', points: [{ budget: 300_000, target_cpa: 50_000, cost: 2_000_000, conversions: 20 }, { budget: 500_000, target_cpa: 90_000, cost: 3_000_000, conversions: 25 }] },
  ] }) });
  const al = makeBusiness({ db, settings }).allocation();
  const a = al.items.find((x) => x.id === 'A'), b = al.items.find((x) => x.id === 'B'), c = al.items.find((x) => x.id === 'C');
  assert.equal(a.source, 'google'); assert.equal(a.marginal, 350_000); assert.equal(a.marginalDown, 150_000); assert.equal(a.confidence, 'khá');
  assert.equal(b.source, 'google'); assert.equal(b.marginalDown, 2_800_000); assert.equal(b.saturated, false);
  assert.equal(c.source, 'history', 'giả lập CPA mục tiêu không dùng cho ngân sách');
  assert.equal(al.moves[0].from.id, 'B'); assert.equal(al.moves[0].to.id, 'C', 'C có chi phí biên lịch sử thấp nhất'); assert.equal(al.moves[0].source, 'google');
  assert.ok(al.moves.length <= 3 && new Set(al.moves.flatMap((m) => [m.from.id, m.to.id])).size === al.moves.length * 2, 'mỗi chiến dịch chỉ 1 lần');
  assert.match(al.moves[0].text, /bớt tiền chỉ mất 1 chuyển đổi mỗi 2\.800\.000/);
});

test('82–83: sổ thí nghiệm — so trước/sau, đo hiệu quả thật khi tạm tắt quảng cáo', () => {
  const { db, settings } = fresh();
  const biz = makeBusiness({ db, settings });
  const ad = db.prepare('INSERT INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  const ld = db.prepare("INSERT INTO leads (created_at, quality, status, gclid) VALUES (?, 'ok', 'new', ?)");
  // 28 ngày trước: mỗi ngày 2 khách quảng cáo + 1 khách tự nhiên. 14 ngày gần đây: tắt quảng cáo, còn 1,5 khách tự nhiên/ngày
  for (let i = 1; i <= 28; i++) {
    const t = NOW - i * D + 3600_000;
    if (i > 14) { ad.run(day(i), 'A', 'Search A', 'SEARCH', 'ENABLED', 1000, 50, 500_000, 2, 0, 0, 500_000); ld.run(t, 'g' + i); ld.run(t + 1, 'h' + i); ld.run(t + 2, null); }
    else { ld.run(t, null); ld.run(t + 1, null); }
  }
  const id = biz.addExperiment({ title: 'Tắt quảng cáo thương hiệu', kind: 'holdout', start: day(14) }, 'Lan');
  assert.ok(id > 0);
  const x = biz.experiments().find((e) => e.id === id);
  assert.equal(x.result.state, 'enough');
  assert.ok(x.result.incremental > 0.3 && x.result.incremental < 0.7, `chỉ một phần khách là nhờ quảng cáo (${x.result.incremental})`);
  assert.match(x.result.text, /có thể giảm ngân sách/);
  biz.closeExperiment(id, 'Giảm 50% ngân sách thương hiệu');
  const done = biz.experiments().find((e) => e.id === id);
  assert.equal(done.status, 'done'); assert.equal(done.learning, 'Giảm 50% ngân sách thương hiệu');
  assert.throws(() => biz.addExperiment({ title: '' }), /Nhập tên/);
  const c = biz.addExperiment({ title: 'Đổi giá thầu', kind: 'change', metric: 'cpl', start: day(10) });
  assert.match(biz.experiments().find((e) => e.id === c).result.text, /Chi phí mỗi khách/);
});

test('84: mùa vụ — Keyword Planner (có bộ nhớ đệm) + kế hoạch ngân sách 12 tháng', async () => {
  const { db, settings } = fresh();
  const st = db.prepare('INSERT INTO search_terms_daily VALUES (?,?,?,?,?,?,?,?,?,?)');
  st.run(day(3), 'điều hòa giá rẻ', '1', 'C', '1', 'G', 100, 20, 100000, 1);
  const ad = db.prepare('INSERT INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  for (let m = 1; m <= 6; m++) ad.run(vnDate(NOW - m * 31 * D).slice(0, 7) + '-15', '1', 'C', 'SEARCH', 'ENABLED', 1000, 50, 3_000_000, 5, 0, 0, 1e6);
  let calls = 0;
  const MON = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];
  const keywordHistory = async (kws) => { calls++; assert.deepEqual(kws, ['điều hòa giá rẻ']); return [{ text: kws[0], monthly: [2023, 2024].flatMap((y) => MON.map((month, i) => ({ year: y, month, searches: i >= 3 && i <= 6 ? 3000 : 1000 }))) }]; };
  const biz = makeBusiness({ db, settings, keywordHistory });
  const s = await biz.seasonality();
  assert.equal(s.source, 'keyword_planner');
  assert.ok(s.index[4].index > 1.3, 'tháng 5 cao điểm');
  assert.ok(s.index[0].index < 0.8, 'tháng 1 thấp điểm');
  assert.match(s.notes[0], /cao điểm: tháng 4, 5, 6, 7/);
  assert.equal(s.plan.length, 12);
  assert.ok(s.plan.some((p) => p.budget > 0));
  await biz.seasonality();
  assert.equal(calls, 1, 'lần 2 dùng bộ nhớ đệm 14 ngày');
});

test('87: kế hoạch 90 ngày — AI lỗi thì tự lập theo quy tắc, không gửi thông tin khách cho AI', async () => {
  const { db, settings } = fresh();
  seedAds(db);
  db.prepare("INSERT INTO leads (created_at, quality, status, name, phone) VALUES (?, 'ok', 'new', 'Nguyễn Văn A', '0912345678')").run(NOW - D);
  settings.set({ 'ai.apiKey': 'test-key' });
  let sent = '';
  const biz = makeBusiness({ db, settings, aiFetch: async (u, o) => { sent = o.body; return new Response(JSON.stringify({ error: { message: 'sai key' } }), { status: 401 }); } });
  {
    biz.saveCfg({ goal: { leads: 100, cpl: 150000 } });
    const p = await biz.makePlan({ by: 'Chủ' });
    assert.equal(p.source, 'rule');
    assert.ok(p.aiError);
    assert.equal(p.plan.phases.length, 3);
    assert.ok(p.plan.phases.every((ph) => ph.items.length >= 3 && ph.items.every((it) => it.title && it.owner && it.kpi)));
    assert.ok(sent.length > 0, 'đã thử gọi AI');
    assert.ok(!sent.includes('0912345678') && !sent.includes('Nguyễn Văn A'), 'không có SĐT / tên khách trong dữ liệu gửi AI');
    assert.equal(biz.latestPlan().id, p.id);
  }
});

test('79: đa kênh — đọc file CSV Facebook (tiếng Việt), đồng bộ API, tổng hợp đến khách thật', async () => {
  const csv = '﻿"Tên chiến dịch","Ngày bắt đầu báo cáo","Số tiền đã chi tiêu (VND)","Lượt hiển thị","Lượt click vào liên kết","Kết quả"\n'
    + `"Tin nhắn T6","${day(3).split('-').reverse().join('/')}","1.250.000","20.000","300","12"\n"Tin nhắn T6","${day(2)}","750000","10000","150","6"\n`;
  const rows = parseChannelCsv(csv);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].spend, 1_250_000); assert.equal(rows[0].date, day(3)); assert.equal(rows[0].leads, 12);
  assert.throws(() => parseChannelCsv('a,b\n1,2'), /Không nhận ra file/);
  assert.equal(channelOf({ utm_source: 'facebook', utm_medium: 'paid' }), 'facebook_ads');
  assert.equal(channelOf({ utm_source: 'facebook' }), 'social');
  assert.equal(channelOf({ landing_url: 'https://x.vn/?ttclid=1' }), 'tiktok_ads');
  assert.equal(channelOf({ gclid: 'g' }), 'google_ads');
  assert.equal(channelOf({ referrer: 'https://www.google.com/' }), 'google_org');

  const { db, settings } = fresh();
  const reqs = [];
  const fetchImpl = async (u) => { reqs.push(String(u)); return new Response(JSON.stringify({ data: [{ date_start: day(1), campaign_name: 'Lead form', spend: '500000', impressions: '9000', inline_link_clicks: '80', actions: [{ action_type: 'lead', value: '4' }] }] }), { status: 200 }); };
  const ch = makeChannels({ db, settings, fetchImpl });
  const imp = ch.importCsv('facebook_ads', csv);
  assert.equal(imp.rows, 2); assert.equal(imp.spend, 2_000_000);
  ch.importCsv('facebook_ads', csv); // nhập lại không cộng trùng
  assert.equal(db.prepare("SELECT SUM(spend) s FROM channel_daily WHERE channel = 'facebook_ads'").get().s, 2_000_000);
  ch.saveConn({ fbAccount: '123456', fbToken: 'tok-fb-secret' });
  assert.equal(ch.conn().fb.hasToken, true);
  assert.ok(!JSON.stringify(ch.conn()).includes('tok-fb-secret'), 'không trả token ra ngoài');
  const sy = await ch.sync(7);
  assert.equal(sy.facebook.rows, 1); assert.equal(sy.tiktok, null);
  assert.match(reqs[0], /graph\.facebook\.com\/v\d+\.0\/act_123456\/insights/);
  // Google Ads + lead thật theo kênh
  db.prepare('INSERT INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(day(2), '1', 'G', 'SEARCH', 'ENABLED', 1000, 100, 3_000_000, 10, 0, 0, 1e6);
  const ss = db.prepare('INSERT INTO sessions (id, visitor_id, gclid, utm_source, utm_medium, referrer, landing_url, started_at) VALUES (?,?,?,?,?,?,?,?)');
  const ld = db.prepare("INSERT INTO leads (session_id, visitor_id, gclid, created_at, quality, status, value, won_at) VALUES (?,?,?,?, 'ok', ?, ?, ?)");
  for (let i = 0; i < 6; i++) { ss.run('g' + i, 'vg' + i, 'gc' + i, null, null, '', 'https://x.vn/', NOW - 2 * D); ld.run('g' + i, 'vg' + i, 'gc' + i, NOW - 2 * D, i < 2 ? 'won' : 'new', i < 2 ? 5e6 : 0, i < 2 ? NOW - D : null); }
  for (let i = 0; i < 4; i++) { ss.run('f' + i, 'vf' + i, null, 'facebook', 'paid', '', 'https://x.vn/', NOW - 2 * D); ld.run('f' + i, 'vf' + i, null, NOW - 2 * D, 'new', 0, null); }
  const o = ch.overview(R30());
  const fb = o.items.find((x) => x.key === 'facebook_ads'), g = o.items.find((x) => x.key === 'google_ads');
  assert.equal(fb.spend, 2_500_000); assert.equal(fb.leads, 4); assert.equal(fb.platformLeads, 22);
  assert.equal(g.leads, 6); assert.equal(g.won, 2);
  assert.equal(o.blended.spend, 5_500_000); assert.equal(o.blended.leads, 10);
  assert.ok(o.notes.some((n) => /Facebook.*báo 22 kết quả.*4 khách/.test(n.text)), 'cảnh báo lệch giữa nền tảng và website');
});

test('80: ghi nhận nhiều điểm chạm — kênh giới thiệu vs kênh chốt, thời gian cân nhắc', () => {
  const { db, settings } = fresh();
  const ch = makeChannels({ db, settings });
  const ss = db.prepare('INSERT INTO sessions (id, visitor_id, gclid, utm_source, utm_medium, referrer, landing_url, started_at) VALUES (?,?,?,?,?,?,?,?)');
  const ld = db.prepare("INSERT INTO leads (session_id, visitor_id, created_at, quality, status) VALUES (?,?,?, 'ok', 'new')");
  // 6 khách: biết đến qua Facebook Ads, 10 ngày sau quay lại bằng Google tự nhiên rồi liên hệ
  for (let i = 0; i < 6; i++) {
    const t0 = NOW - 15 * D;
    ss.run(`a${i}`, `v${i}`, null, 'facebook', 'cpc', '', 'https://x.vn/', t0);
    ss.run(`b${i}`, `v${i}`, null, null, null, 'https://www.google.com/', 'https://x.vn/', t0 + 10 * D);
    ld.run(`b${i}`, `v${i}`, t0 + 10 * D + 60_000);
  }
  const a = ch.attribution(R30());
  assert.equal(a.leads, 6); assert.equal(a.multi, 6); assert.equal(a.multiRate, 1);
  const fb = a.items.find((x) => x.key === 'facebook_ads'), org = a.items.find((x) => x.key === 'google_org');
  assert.equal(fb.first, 6); assert.equal(fb.last, 0); assert.equal(fb.assist, 6);
  assert.equal(org.last, 6);
  assert.match(fb.role, /Giới thiệu/);
  assert.equal(a.lag['8-30'], 6);
  assert.match(a.paths[0].path, /Facebook.*→.*Google/);
  assert.ok(a.notes.some((n) => /giới thiệu 6 khách/.test(n.text)));
});

test('81: chất lượng lead theo từ khóa → tăng / giảm thầu / sửa đối sánh', () => {
  const { db, settings } = fresh();
  const ch = makeChannels({ db, settings });
  db.prepare('INSERT INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(day(2), '1', 'C', 'SEARCH', 'ENABLED', 1000, 100, 10_000_000, 30, 0, 0, 1e6);
  const gm = db.prepare('INSERT INTO gclid_map (gclid, date, campaign_id, campaign_name, keyword) VALUES (?,?,?,?,?)');
  const ld = db.prepare('INSERT INTO leads (gclid, created_at, quality, status, value) VALUES (?,?,?,?,?)');
  let n = 0;
  const add = (kw, quality, status, value = 0) => { const g = `g${n++}`; gm.run(g, day(2), '1', 'C', kw); ld.run(g, NOW - 2 * D, quality, status, value); };
  for (let i = 0; i < 6; i++) add('sửa máy lạnh tận nhà', 'ok', i < 4 ? 'won' : 'new', i < 4 ? 4e6 : 0);
  for (let i = 0; i < 8; i++) add('máy lạnh', 'ok', i < 1 ? 'won' : 'new', i < 1 ? 2e6 : 0);
  for (let i = 0; i < 4; i++) add('học sửa máy lạnh', i < 3 ? 'spam' : 'ok', i < 3 ? 'junk' : 'new');
  const q = ch.leadQuality(R30(), { margin: 40 });
  const by = Object.fromEntries(q.items.map((x) => [x.keyword, x]));
  assert.equal(by['sửa máy lạnh tận nhà'].action, 'up');
  assert.equal(by['máy lạnh'].action, 'down');
  assert.equal(by['học sửa máy lạnh'].action, 'fix');
  assert.ok(by['máy lạnh'].cost > 0, 'chi phí ước tính theo phần click');
  assert.equal(q.avg.won, 5);
});

test('86: kiểm tra đo lường nâng cao — gắn thẻ tự động, ECL, Consent Mode v2, thẻ Google', async () => {
  const { db, settings } = fresh();
  db.prepare("INSERT INTO sessions (id, landing_url, started_at) VALUES ('s1', 'https://shop.vn/sp', ?)").run(NOW - D);
  const html = `<script async src="https://www.googletagmanager.com/gtag/js?id=AW-123456789"></script><script>gtag('consent','default',{ad_storage:'denied'});gtag('config','AW-123456789');</script>`;
  let fetched = '';
  const ch = makeChannels({ db, settings, webFetch: async (u) => { fetched = u; return new Response(html); } });
  ch.saveAdsTracking({ autoTagging: false, ecl: true, terms: false });
  const a = await ch.trackingAudit();
  const by = Object.fromEntries(a.items.map((i) => [i.key, i]));
  assert.equal(fetched, 'https://shop.vn/');
  assert.equal(by.autotag.status, 'bad'); assert.match(by.autotag.fix[0], /Tự động gắn thẻ/);
  assert.equal(by.ecl.status, 'ok');
  assert.equal(by.terms.status, 'bad');
  assert.equal(by.gtag.status, 'ok'); assert.match(by.gtag.detail, /AW-123456789/);
  assert.equal(by.consent.status, 'warn', 'có consent nhưng thiếu ad_user_data / ad_personalization');
  assert.equal(by.ours.status, 'warn');
  assert.ok(a.score < 60);
  // Lần 2 dùng kết quả quét đã lưu (24 giờ)
  fetched = '';
  await ch.trackingAudit();
  assert.equal(fetched, '');
});

test('78: dữ liệu cá nhân — tự xoá chi tiết cũ (giữ số tổng hợp), xoá theo yêu cầu, nhật ký truy cập', () => {
  const { db, settings } = fresh();
  const pv = makePrivacy({ db, settings });
  assert.equal(maskPhone('0912345678'), '091•••78');
  const old = NOW - 500 * D, recent = NOW - 10 * D;
  const ss = db.prepare('INSERT INTO sessions (id, visitor_id, ip, gclid, started_at, device) VALUES (?,?,?,?,?,?)');
  ss.run('o1', 'v1', '1.2.3.4', 'g1', old, 'mobile'); ss.run('o2', 'v2', '1.2.3.5', null, old + 1000, 'desktop'); ss.run('n1', 'v3', '5.6.7.8', null, recent, 'mobile');
  db.prepare("INSERT INTO pages (sid, pid, url) VALUES ('o1', 'p', 'https://x.vn/')").run();
  db.prepare("INSERT INTO calls (caller, started_at) VALUES ('0912345678', ?)").run(old);
  db.prepare("INSERT INTO leads (visitor_id, name, phone, email, created_at, quality, status, value) VALUES ('v1', 'Chị Hoa', '0912345678', 'hoa@mail.vn', ?, 'ok', 'won', 3000000)").run(old);
  db.prepare("INSERT INTO leads (visitor_id, name, phone, created_at, quality, status) VALUES ('v3', 'Anh Nam', '+84 987 654 321', ?, 'ok', 'new')").run(recent);
  assert.throws(() => pv.saveCfg({ days: 10 }), /90–1100/);
  pv.saveCfg({ leadDays: 365 });
  const r = pv.prune(NOW);
  assert.equal(r.sessions, 2); assert.equal(r.leads, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sessions').get().n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM pages').get().n, 0);
  const sd = db.prepare('SELECT SUM(visits) v, SUM(ad_visits) a FROM site_daily').get();
  assert.equal(sd.v, 2); assert.equal(sd.a, 1);
  const hoa = db.prepare("SELECT name, phone, status, value FROM leads WHERE visitor_id = 'v1'").get();
  assert.equal(hoa.phone, null); assert.equal(hoa.name, null); assert.equal(hoa.status, 'won'); assert.equal(hoa.value, 3000000);
  assert.match(db.prepare('SELECT caller FROM calls').get().caller, /•••/);
  assert.deepEqual(pv.prune(NOW), { skipped: true }, 'mỗi ngày chạy 1 lần');
  // Yêu cầu xoá theo số điện thoại (khác định dạng vẫn tìm ra)
  const f = pv.find('0987654321');
  assert.equal(f.leads.length, 1); assert.equal(f.sessions, 1);
  assert.equal(f.query, '098•••21');
  const e = pv.erase('0987 654 321', 'Chủ');
  assert.equal(e.deleted, 2); assert.equal(e.phone, undefined);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM leads').get().n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sessions').get().n, 0);
  assert.throws(() => pv.find('123'), /đầy đủ/);
  pv.access('view', { name: 'Lan' }); pv.access('view', { name: 'Lan' }); pv.access('export', { name: 'Lan' }, 25);
  const log = pv.status().log;
  assert.equal(log.filter((l) => l.kind === 'view').length, 1, 'xem nhiều lần trong 1 giờ chỉ ghi 1 dòng');
  assert.ok(log.some((l) => l.kind === 'export' && l.n === 25));
  assert.ok(log.some((l) => l.kind === 'erase' && /098•••21/.test(l.detail)));
  assert.ok(!JSON.stringify(log).includes('0987654321'), 'nhật ký không chứa SĐT đầy đủ');
});
