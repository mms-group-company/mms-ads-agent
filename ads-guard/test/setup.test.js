// 🧭 Trợ lý dựng chiến dịch cho người mới: tính ngân sách, kiểm tra đo lường, dựng từ khóa + phủ định, soát cài đặt,
// tiện ích, soát chính sách, giai đoạn học, lộ trình giá thầu, lịch 30 ngày + nhắc việc, trang /setup + phân quyền
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { makeSetup, policyCheck, buildStructure, editorCsv } = await import('../src/setup.js');
const { permFor } = await import('../src/roles.js');

const DAY = 86400_000;
const vn = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const mkSettings = () => { const m = new Map(); return { get: (k) => m.get(k), set: (o) => { for (const [k, v] of Object.entries(o)) m.set(k, String(v)); } }; };
function fakeApi() {
  const calls = [];
  return { calls,
    fetchCampaignSetup: async () => ({ campaigns: [
      { id: '11', name: 'Tìm kiếm cũ', type: 'SEARCH', bidding: 'TARGET_CPA', budget: 20000, search: true, partners: true, display: true, geoType: 'PRESENCE_OR_INTEREST', learning: 'ENABLED', start: '', crit: { LOCATION: 0, PROXIMITY: 0, LANGUAGE: 1, AD_SCHEDULE: 0 }, assets: { CALLOUT: 2 } },
      { id: '22', name: 'Tìm kiếm chuẩn', type: 'SEARCH', bidding: 'MAXIMIZE_CONVERSIONS', budget: 500000, search: true, partners: false, display: false, geoType: 'PRESENCE', learning: 'ENABLED', start: '', crit: { LOCATION: 1, LANGUAGE: 1, AD_SCHEDULE: 7 }, assets: { SITELINK: 4, CALLOUT: 4, STRUCTURED_SNIPPET: 1, CALL: 1 } },
    ], accountAssets: {}, autoApply: ['CAMPAIGN_BUDGET'], autoTagging: true, warnings: [] }),
    fixCampaignSetting: async (id, kind) => { calls.push(['fix', id, kind]); return { ok: true }; },
    fetchKeywordIdeas: async () => [{ keyword: 'niềng răng', searches: 9900, high: 15000 }, { keyword: 'niềng răng mắc cài sứ', searches: 880, high: 12000 }, { keyword: 'răng khôn', searches: 5000 }],
    suggestGeo: async (names) => { calls.push(['geo', names]); return [{ rn: 'geoTargetConstants/9040331', name: 'Hà Nội', type: 'City' }]; },
    createSearchCampaign: async (p) => { calls.push(['create', p]); return { ok: true, campaignId: '999', operations: 42 }; },
    addCampaignAssets: async (ids, a) => { calls.push(['assets', ids, a]); return { ok: true, added: a.callouts.length + a.sitelinks.length + (a.phone ? 1 : 0) + 1, snippet: 'Dịch vụ' }; },
  };
}
const PROFILE = { industry: 'nha-khoa', services: 'niềng răng\ntrồng răng implant', area: 'Hà Nội', website: 'https://nhakhoa.vn', phone: '0901234567', price: '30000000', profit: '3000000', close: '30' };

let server, base, owner, sale;
const login = async (user, password) => (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user, password }) })).headers.get('set-cookie').split(';')[0];
before(async () => {
  server = createServer(openDb(':memory:'), { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  owner = await login('admin', 'matkhau-test-1');
  await fetch(base + '/api/users', { method: 'POST', headers: { cookie: owner, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Sale', username: 'sales', role: 'viewer', clients: 'all', password: 'matkhau-sale-1', mustChange: false }) });
  sale = await login('sales', 'matkhau-sale-1');
});
after(() => server.close());

test('1. Tính ngân sách: CPA tối đa = lợi nhuận × tỉ lệ chốt, 3 mức ngân sách, cảnh báo khi dự kiến lỗ', () => {
  const S = makeSetup({ db: openDb(':memory:'), settings: mkSettings(), isApi: () => false });
  S.saveProfile(PROFILE);
  let C = S.calc();
  assert.equal(C.maxCpa, 900000); assert.equal(C.targetCpa, 630000);
  assert.equal(C.cpc, 12000); assert.equal(C.src.cpc, 'Ước tính theo ngành');
  assert.equal(C.cpl, 200000); assert.equal(C.verdict.level, 'ok');
  assert.equal(C.tiers[1].clicks, 17); assert.equal(C.tiers[1].daily, 204000);
  assert.ok(C.tiers[1].profit > 0 && C.tiers[0].daily < C.tiers[1].daily && C.tiers[1].daily < C.tiers[2].daily);
  S.saveProfile({ profit: '300000', close: '10' }); // lãi mỏng, chốt thấp → lỗ
  C = S.calc(); assert.equal(C.maxCpa, 30000); assert.equal(C.verdict.level, 'bad'); assert.match(C.verdict.text, /dễ lỗ/);
  S.saveProfile({ cpc: '5000', cvr: '10' }); C = S.calc(); assert.equal(C.cpl, 50000); assert.equal(C.src.cpc, 'Sếp nhập');
  assert.throws(() => S.saveProfile({ website: 'nhakhoa.vn' }), /https/);
  assert.throws(() => S.saveProfile({ close: '150' }), /Tỉ lệ/);
  assert.throws(() => S.saveProfile({ industry: 'xyz' }), /Ngành/);
  assert.throws(() => S.saveProfile({ phone: '123' }), /điện thoại/);
});

test('2. Kiểm tra đo lường: mã theo dõi, chuyển đổi, mã click Google, chuyển đổi chính, gửi thử 1 chuyển đổi', () => {
  const db = openDb(':memory:'), st = mkSettings(); let t = Date.now();
  const S = makeSetup({ db, settings: st, isApi: () => false, now: () => t });
  let T = S.tracking(), k = (key) => T.items.find((x) => x.key === key);
  assert.equal(k('tag').status, 'bad'); assert.equal(k('conv').status, 'bad'); assert.equal(k('ads').status, 'bad'); assert.equal(k('gclid').status, 'todo');
  db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, status, impressions, clicks, cost, conversions, conv_value, invalid_clicks, budget) VALUES (?, '1', 'A', 'SEARCH', 'ENABLED', 100, 10, 100000, 0, 0, 0, 200000)").run(vn(t - DAY));
  db.prepare("INSERT INTO sessions (id, ip, started_at) VALUES ('s1', '1.1.1.1', ?)").run(t - DAY);
  st.set({ _scriptLastAt: String(t - DAY) });
  T = S.tracking(); k = (key) => T.items.find((x) => x.key === key);
  assert.equal(k('tag').status, 'ok'); assert.equal(k('ads').status, 'ok');
  assert.equal(k('gclid').status, 'bad', 'đã tiêu tiền mà không có click quảng cáo nào về website'); assert.match(k('gclid').detail, /tự gắn thẻ/);
  db.prepare("INSERT INTO ads_conv_actions (id, name, status, type, category, primary_goal, counting) VALUES ('1', 'Xem trang', 'ENABLED', 'WEBPAGE', 'PAGE_VIEW', 1, 'MANY_PER_CLICK')").run();
  T = S.tracking(); assert.equal(T.items.find((x) => x.key === 'primary').status, 'warn'); assert.match(T.items.find((x) => x.key === 'primary').detail, /không nên là chuyển đổi chính/);
  const TS = S.startTest();
  T = S.tracking(); assert.equal(T.items.find((x) => x.key === 'test').status, 'wait');
  // Chỉ chuyển đổi của phiên mở bằng link thử (?ag_test=MÃ) mới được tính (lỗi P1: trước đây lấy mọi chuyển đổi sau khi bấm thử)
  t += 60_000; db.prepare("INSERT INTO conversions (session_id, ip, name, created_at) VALUES ('s1', '1.1.1.1', 'form_submit', ?)").run(t);
  assert.equal(S.tracking().items.find((x) => x.key === 'test').status, 'wait', 'chuyển đổi ngoài phiên thử không tính');
  db.prepare("INSERT INTO sessions (id, ip, started_at, landing_url) VALUES ('s2', '1.1.1.1', ?, ?)").run(t, `https://nhakhoa.vn/?ag_test=${TS.code}`);
  db.prepare("INSERT INTO conversions (session_id, ip, name, created_at) VALUES ('s2', '1.1.1.1', 'form_submit', ?)").run(t);
  T = S.tracking(); assert.equal(T.items.find((x) => x.key === 'test').status, 'ok'); assert.match(T.items.find((x) => x.key === 'test').detail, /form_submit ×1/);
  assert.ok(!JSON.stringify(T).includes('1.1.1.1'), 'không lộ IP');
});

test('3. Dựng từ khóa theo ý định mua + phủ định theo ngành + mẫu quảng cáo đúng giới hạn; file Google Ads Editor chống công thức', () => {
  const s = buildStructure({ services: ['niềng răng'], area: 'Hà Nội', industry: 'nha-khoa', website: 'https://a.vn' }, [{ keyword: 'niềng răng giá bao nhiêu', searches: 1300, high: 9000 }, { keyword: 'niềng răng trong suốt', searches: 2400 }]);
  const g = s.groups[0], texts = g.keywords.map((k) => `${k.text}|${k.match}`);
  assert.ok(texts.includes('niềng răng|EXACT') && texts.includes('giá niềng răng|PHRASE') && texts.includes('niềng răng hà nội|PHRASE'));
  assert.equal(g.keywords.find((k) => k.text === 'niềng răng giá bao nhiêu').searches, 1300);
  assert.equal(g.keywords.find((k) => k.text === 'niềng răng trong suốt').on, false, 'ý tưởng Keyword Planner để người dùng tự tích');
  assert.ok(!g.keywords.some((k) => k.match === 'BROAD'), 'người mới không dùng đối sánh rộng');
  assert.ok(s.negatives.includes('tuyển dụng') && s.negatives.includes('miễn phí') && s.negatives.includes('học nha khoa'));
  assert.ok(g.ad.headlines.length >= 10 && g.ad.headlines.every((h) => [...h].length <= 30));
  assert.ok(g.ad.descriptions.length === 4 && g.ad.descriptions.every((d) => [...d].length <= 90));
  assert.deepEqual(policyCheck(g.ad.headlines.map((text) => ({ text, kind: 'headline' }))).filter((x) => x.level === 'bad'), []);
  const csv = editorCsv({ name: 'C', budget: 200000, negatives: ['=cmd'], groups: [{ ...g, name: '+evil' }], areaNames: ['Hà Nội'] });
  assert.match(csv, /^﻿Campaign,Campaign Type/); assert.match(csv, /Campaign negative phrase/); assert.match(csv, /'=cmd/); assert.match(csv, /'\+evil/);
  assert.match(csv, /niềng răng hà nội,Phrase/);
});

test('6. Soát chính sách: độ dài, chấm than, viết hoa, lặp dấu, emoji, số điện thoại, y tế, cam kết tuyệt đối', () => {
  const r = policyCheck([{ text: 'Niềng răng TỐT NHẤT!!', kind: 'headline' }, { text: 'Gọi 0912 345 678 ngay', kind: 'description' }, { text: 'Chữa khỏi hẳn hôi miệng', kind: 'headline' },
    { text: 'Tiêu đề này dài quá ba mươi ký tự rồi', kind: 'headline' }, { text: 'Ưu đãi ✓', kind: 'headline' }, { text: 'Cam kết hiệu quả 100%', kind: 'description' }, { text: 'Tư vấn miễn phí', kind: 'headline' }]);
  const m = (t) => r.filter((x) => x.text === t).map((x) => x.msg).join(' | ');
  assert.match(m('Niềng răng TỐT NHẤT!!'), /chấm than/); assert.match(m('Niềng răng TỐT NHẤT!!'), /Lặp dấu/); assert.match(m('Niềng răng TỐT NHẤT!!'), /Viết hoa/); assert.match(m('Niềng răng TỐT NHẤT!!'), /So sánh nhất/);
  assert.match(m('Gọi 0912 345 678 ngay'), /số điện thoại/); assert.match(m('Chữa khỏi hẳn hôi miệng'), /Y tế/);
  assert.match(m('Tiêu đề này dài quá ba mươi ký tự rồi'), /tối đa 30/); assert.match(m('Ưu đãi ✓'), /emoji/); assert.match(m('Cam kết hiệu quả 100%'), /tuyệt đối/);
  assert.equal(m('Tư vấn miễn phí'), '');
});

test('4+5. Soát cài đặt (API): Hiển thị, đối tác, "hiện diện hoặc quan tâm", thiếu vùng, giá thầu thông minh thiếu dữ liệu, tự áp dụng, thiếu tiện ích → sửa giúp + thêm tiện ích', async () => {
  const db = openDb(':memory:'), api = fakeApi();
  const S = makeSetup({ db, settings: mkSettings(), api, isApi: () => true });
  S.saveProfile(PROFILE);
  db.prepare("INSERT INTO ads_keywords VALUES ('a1', '11', 'niềng răng', 'BROAD')").run();
  db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, status, impressions, clicks, cost, conversions, conv_value, invalid_clicks, budget) VALUES (?, '22', 'Tìm kiếm chuẩn', 'SEARCH', 'ENABLED', 1000, 100, 1000000, 20, 0, 0, 500000)").run(vn(Date.now() - DAY));
  let A = await S.refreshAudit();
  const keys = (cid) => A.issues.filter((x) => x.campaign_id === cid).map((x) => x.key).sort();
  for (const k of ['display', 'partners', 'presence', 'location', 'bidding', 'assets', 'budget']) assert.ok(keys('11').includes(k), 'thiếu cảnh báo ' + k);
  assert.ok(!keys('11').includes('broad'), 'giá thầu CPA mục tiêu là thông minh → không cảnh báo đối sánh rộng');
  assert.deepEqual(keys('22'), [], 'chiến dịch chuẩn không có lỗi');
  assert.ok(A.issues.some((x) => x.key === 'autoapply' && x.level === 'bad'));
  assert.equal(A.issues[0].level, 'bad', 'lỗi nặng xếp trước');
  const r = await S.fix('11', 'display');
  assert.deepEqual(api.calls.at(-1), ['fix', '11', 'display']); assert.match(r.message, /Hiển thị/);
  assert.ok(!r.audit.issues.some((x) => x.campaign_id === '11' && x.key === 'display'));
  await assert.rejects(S.fix('abc', 'display'), /không hợp lệ/);
  // tiện ích
  const D = S.assetDraft();
  assert.ok(D.callouts.length >= 4 && D.callouts.every((c) => [...c].length <= 25)); assert.equal(D.phone, '0901234567');
  assert.deepEqual(D.snippet.values, ['Niềng răng', 'Trồng răng implant']);
  await assert.rejects(S.pushAssets({ campaigns: ['11'], callouts: ['Ưu đãi tốt nhất!!'], sitelinks: [] }), /chính sách/);
  await assert.rejects(S.pushAssets({ campaigns: ['11'], callouts: ['Tư vấn miễn phí'], sitelinks: [{ text: 'A', url: 'https://a.vn' }, { text: 'B', url: 'https://a.vn' }] }), /trang khác nhau/);
  const pa = await S.pushAssets({ campaigns: ['11'], callouts: ['Tư vấn miễn phí', 'Báo giá trong ngày'], sitelinks: [{ text: 'Bảng giá', url: 'https://a.vn/gia' }], snippet: { values: ['Niềng răng', 'Implant', 'Bọc sứ'] }, phone: '0901234567' });
  assert.match(pa.message, /Đã thêm 5 tiện ích cho 1 chiến dịch/);
  // tài khoản Script: danh sách tự kiểm tra
  const S2 = makeSetup({ db: openDb(':memory:'), settings: mkSettings(), api, isApi: () => false });
  let M = S2.audit(); assert.equal(M.mode, 'manual'); assert.equal(M.manual.length, 9);
  await assert.rejects(S2.refreshAudit(), /Script/);
  for (const m of M.manual) M = S2.tick(m.key, true);
  assert.ok(S2.plan().items.find((x) => x.key === 'settings').done, 'tích đủ danh sách → việc "Soát cài đặt" xong');
});

test('3b. Tạo chiến dịch TẠM DỪNG qua API: kiểm tra link, chính sách, tìm vùng; Script → chỉ tải file', async () => {
  const db = openDb(':memory:'), api = fakeApi();
  const S = makeSetup({ db, settings: mkSettings(), api, isApi: () => true });
  S.saveProfile(PROFILE);
  const P = await S.structure({ useIdeas: true });
  assert.equal(P.groups.length, 2); assert.equal(P.budget, S.calc().tiers[1].daily);
  assert.ok(P.groups[0].keywords.some((k) => k.text === 'niềng răng mắc cài sứ' && !k.on && k.searches === 880));
  assert.ok(!P.groups[0].keywords.some((k) => k.text === 'răng khôn'), 'ý tưởng không chứa dịch vụ bị bỏ');
  await assert.rejects(S.createCampaign({ ...P, groups: [{ ...P.groups[0], final_url: 'a.vn' }] }), /link trang đích/);
  await assert.rejects(S.createCampaign({ ...P, groups: [{ ...P.groups[0], ad: { ...P.groups[0].ad, headlines: ['Giảm giá SỐC!', ...P.groups[0].ad.headlines.slice(1)] } }] }), /chính sách/);
  await assert.rejects(S.createCampaign({ ...P, groups: [{ ...P.groups[0], keywords: P.groups[0].keywords.map((k) => ({ ...k, on: false })) }] }), /từ khóa/);
  const r = await S.createCampaign({ ...P, area: 'Hà Nội' });
  const [, plan] = api.calls.find((c) => c[0] === 'create');
  assert.deepEqual(plan.geo, ['geoTargetConstants/9040331']);
  assert.ok(plan.negatives.includes('tuyển dụng')); assert.equal(plan.groups.length, 2);
  assert.ok(!plan.groups[0].keywords.some((k) => k.text === 'niềng răng mắc cài sứ'), 'từ chưa tích không được tạo');
  assert.ok(plan.maxCpc > 0 && plan.budget >= 10000);
  assert.match(r.message, /TẠM DỪNG/); assert.match(r.message, /Hà Nội/);
  assert.ok(S.plan().items.find((x) => x.key === 'negatives').done); assert.equal(S.profile().start, vn(Date.now()));
  const S2 = makeSetup({ db: openDb(':memory:'), settings: mkSettings(), api, isApi: () => false });
  S2.saveProfile(PROFILE);
  const P2 = await S2.structure(); assert.match(P2.ideaNote, /Script/);
  await assert.rejects(S2.createCampaign(P2), /Google Ads Editor/);
  assert.match(S2.csv(P2), /Maximize clicks/);
});

test('7+8. Giai đoạn học (chiến dịch mới, sửa quá nhiều, đổi ngân sách mạnh) + lộ trình giá thầu theo điều kiện', () => {
  const db = openDb(':memory:'), st = mkSettings(), t = Date.now();
  const S = makeSetup({ db, settings: st, isApi: () => true });
  const ins = db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, status, impressions, clicks, cost, conversions, conv_value, invalid_clicks, budget) VALUES (?,?,?, 'SEARCH', 'ENABLED', 100, 10, ?, ?, 0, 0, ?)");
  for (let i = 1; i <= 5; i++) ins.run(vn(t - i * DAY), 'N', 'Mới', 200000, 0, i <= 2 ? 400000 : 200000);
  for (let i = 1; i <= 60; i++) ins.run(vn(t - i * DAY), 'O', 'Cũ', 300000, 1.2, 300000);
  for (let i = 1; i <= 40; i++) ins.run(vn(t - i * DAY), 'C', 'Click', 100000, 0.6, 100000);
  st.set({ 'setup.audit': JSON.stringify({ at: t, campaigns: [{ id: 'O', name: 'Cũ', bidding: 'MAXIMIZE_CONVERSIONS', learning: 'ENABLED' }, { id: 'C', name: 'Click', bidding: 'TARGET_SPEND', learning: 'ENABLED' }] }) });
  db.prepare('CREATE TABLE IF NOT EXISTS ads_changes (id TEXT PRIMARY KEY, at INTEGER, date TEXT, campaign_id TEXT, ad_group_id TEXT, type TEXT, op TEXT, fields TEXT, old TEXT, new TEXT, user TEXT, client TEXT, kind TEXT, text TEXT, item TEXT, revert TEXT, source TEXT, seen_at INTEGER)').run();
  for (let i = 0; i < 6; i++) db.prepare("INSERT INTO ads_changes (id, at, campaign_id, type) VALUES (?, ?, 'N', 'CAMPAIGN')").run('c' + i, t - i * 3600_000);
  const L = S.learning().items, n = L.find((x) => x.id === 'N'), o = L.find((x) => x.id === 'O');
  assert.equal(n.learning, true); assert.ok(n.until); assert.match(n.advice, /Chưa nên đổi giá thầu/);
  assert.ok(n.warn.some((w) => /6 lần sửa/.test(w))); assert.ok(n.warn.some((w) => /Ngân sách thay đổi 100%/.test(w)));
  assert.equal(o.learning, false); assert.equal(L[0].id, 'N', 'chiến dịch đang học xếp trước');
  const G = S.bidding().items, go = G.find((x) => x.id === 'O'), gc = G.find((x) => x.id === 'C'), gn = G.find((x) => x.id === 'N');
  assert.equal(go.step, 2); assert.equal(go.ready, true, '35 chuyển đổi/30 ngày + CPA ổn định → lên CPA mục tiêu'); assert.match(go.next, /CPA mục tiêu ≈ 275\.000/);
  assert.equal(gc.step, 1); assert.equal(gc.ready, true, '18 chuyển đổi → lên Tối đa hoá chuyển đổi'); assert.equal(gn.ready, false);
  assert.match(gn.current, /Chưa rõ/);
});

test('9. Lịch 30 ngày: hạn từng việc theo ngày bắt đầu, quá hạn / hôm nay, tích xong; nhắc Telegram 1 lần mỗi sáng', async () => {
  const db = openDb(':memory:'), sent = []; let t = Date.parse('2026-12-10T03:00:00Z'); // 10 giờ sáng VN
  const S = makeSetup({ db, settings: mkSettings(), isApi: () => false, now: () => t, telegram: { enabled: () => true, send: async (x) => { sent.push(x); } }, dashUrl: () => 'https://ads.x' });
  S.saveProfile({ start: '2026-12-07' });
  let P = S.plan();
  assert.equal(P.day, 3); assert.equal(P.items.find((x) => x.key === 'terms3').state, 'today'); assert.equal(P.items.find((x) => x.key === 'tracking').state, 'late');
  assert.equal(P.items.find((x) => x.key === 'review30').due, '2027-01-06'); assert.equal(P.items.find((x) => x.key === 'review30').state, 'later');
  P = S.setDone('tracking', true); assert.equal(P.items.find((x) => x.key === 'tracking').state, 'done');
  assert.throws(() => S.setDone('xyz', true), /không hợp lệ/);
  let r = await S.remind(); assert.equal(r.ok, true); assert.equal(sent.length, 1);
  assert.match(sent[0], /Ngày 4/); assert.match(sent[0], /Lọc cụm từ tìm kiếm lần 1/); assert.match(sent[0], /https:\/\/ads\.x\/setup#plan/); assert.ok(!sent[0].includes('Kiểm tra đo lường'), 'việc đã xong không nhắc');
  r = await S.remind(); assert.equal(r.ok, false, 'mỗi ngày chỉ nhắc 1 lần');
  S.setRemind(false); t += DAY; r = await S.remind(); assert.equal(r.ok, false);
  t += 40 * DAY; S.setRemind(true); r = await S.remind(); assert.equal(r.ok, false, 'quá 35 ngày thì thôi nhắc');
});

test('10. Trang /setup + API + phân quyền (sale chỉ xem, không sửa / tạo chiến dịch) + công cụ MCP setup_status', async () => {
  const H = (c) => ({ cookie: c, 'content-type': 'application/json' });
  let r = await fetch(base + '/setup', { headers: { cookie: owner } });
  assert.equal(r.status, 200); const html = await r.text(); assert.match(html, /Dựng chiến dịch chuẩn chuyên gia/); assert.match(html, /nav\.js/);
  r = await fetch(base + '/api/setup/profile', { method: 'POST', headers: H(owner), body: JSON.stringify({ website: 'abc' }) }); assert.equal(r.status, 400);
  r = await fetch(base + '/api/setup/profile', { method: 'POST', headers: H(owner), body: JSON.stringify(PROFILE) }); assert.equal(r.status, 200);
  const O = await r.json(); assert.equal(O.calc.maxCpa, 900000); assert.equal(O.api, false); assert.ok(O.industries['nha-khoa']);
  for (const p of ['/tracking', '/audit', '/assets', '/learning', '/bidding', '/plan']) assert.equal((await fetch(base + '/api/setup' + p, { headers: { cookie: owner } })).status, 200, p);
  r = await fetch(base + '/api/setup/structure', { method: 'POST', headers: H(owner), body: '{}' }); const P = await r.json(); assert.equal(P.groups.length, 2);
  r = await fetch(base + '/api/setup/editor.csv', { method: 'POST', headers: H(owner), body: JSON.stringify(P) }); assert.equal(r.status, 200); assert.match(r.headers.get('content-disposition'), /google-ads-editor/);
  r = await fetch(base + '/api/setup/create', { method: 'POST', headers: H(owner), body: JSON.stringify(P) }); assert.equal(r.status, 400); assert.match((await r.json()).error, /Google Ads Editor/);
  r = await fetch(base + '/api/setup/policy', { method: 'POST', headers: H(owner), body: JSON.stringify({ texts: ['Rẻ nhất!!'] }) }); assert.ok((await r.json()).issues.length >= 2);
  // người chỉ xem: xem được, không sửa / tạo được
  assert.equal((await fetch(base + '/api/setup', { headers: { cookie: sale } })).status, 200);
  assert.equal((await fetch(base + '/api/setup/profile', { method: 'POST', headers: H(sale), body: '{}' })).status, 403);
  assert.equal((await fetch(base + '/api/setup/create', { method: 'POST', headers: H(sale), body: '{}' })).status, 403);
  // Chất lượng dữ liệu + chạy thử go-live; sự kiện bị loại ở /collect được đếm theo lý do
  assert.equal((await fetch(base + '/collect', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{hỏng' })).status, 400);
  const Q = await (await fetch(base + '/api/setup/quality', { headers: { cookie: sale } })).json();
  assert.ok(Q.items.some((x) => x.key === 'gclid_land')); assert.ok(Q.rejected.some((x) => x.key === 'bad_event'));
  const TY = await (await fetch(base + '/api/setup/types?days=7', { headers: { cookie: sale } })).json(); assert.equal(TY.types.length, 9); assert.equal(TY.days, 7);
  assert.equal((await fetch(base + '/api/setup/test/clean', { method: 'POST', headers: H(sale), body: '{}' })).status, 403);
  const T = await (await fetch(base + '/api/setup/test', { method: 'POST', headers: H(owner), body: '{}' })).json(); assert.match(T.url, /\?ag_test=[A-Z0-9]{6}$/);
  assert.equal((await fetch(base + '/api/setup/test/clean', { method: 'POST', headers: H(owner), body: '{}' })).status, 200);
  assert.equal(permFor('POST', '/api/setup/assets'), 'ads.edit'); assert.equal(permFor('GET', '/api/setup/plan'), 'optimize.view'); assert.equal(permFor('POST', '/api/setup/policy'), 'optimize.view');
  // MCP
  const key = (await (await fetch(base + '/api/open/enable', { method: 'POST', headers: H(owner), body: '{}' })).json()).mcpUrl?.split('/').pop()
    || (await (await fetch(base + '/api/open', { headers: { cookie: owner } })).json()).mcpUrl.split('/').pop();
  const j = await (await fetch(base + '/mcp/' + key, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'setup_status', arguments: {} } }) })).json();
  const s = j.result.structuredContent;
  assert.equal(s.max_cpa, 900000); assert.equal(s.budgets.length, 3); assert.ok(s.tracking.length >= 4); assert.equal(s.plan.total, 17);
});

// ---------- Đợt 2: lịch chạy, chấm điểm quảng cáo, kiểm tra trang đích, kiểm tra lần cuối + bật ----------
const { adStrength, scheduleOf, scheduleText, draftAd } = await import('../src/setup.js');

test('11. Lịch chạy: lưu giờ, kiểm tra hợp lệ, đưa vào chiến dịch + file Editor; gợi ý theo giờ ra khách thật', async () => {
  const db = openDb(':memory:'), api = fakeApi(), S = makeSetup({ db, settings: mkSettings(), api, isApi: () => true });
  S.saveProfile(PROFILE);
  assert.throws(() => S.saveProfile({ hours: { from: 20, to: 8, days: [0] } }), /Giờ chạy/);
  assert.throws(() => S.saveProfile({ hours: { from: 8, to: 20, days: [] } }), /ít nhất 1 ngày/);
  assert.equal(S.saveProfile({ hours: { from: 0, to: 24, days: [0, 1, 2, 3, 4, 5, 6] } }).hours, null, 'cả tuần 0–24 = chạy cả ngày');
  S.saveProfile({ hours: { from: 7, to: 21, days: [5, 0, 1, 2, 3, 4, 9] } });
  assert.deepEqual(S.profile().hours, { from: 7, to: 21, days: [0, 1, 2, 3, 4, 5] });
  assert.equal(scheduleText(S.profile().hours), '07:00–21:00, T2–T7');
  assert.equal(scheduleOf(S.profile().hours).length, 6); assert.deepEqual(scheduleOf(S.profile().hours)[0], { day: 'MONDAY', from: 7, to: 21 });
  const st = await S.structure({ useIdeas: false });
  assert.equal(st.schedule, '07:00–21:00, T2–T7'); assert.ok(st.groups[0].strength.score > 0);
  await S.createCampaign({ ...st, name: 'Test lịch' });
  const sent = api.calls.find((c) => c[0] === 'create')[1];
  assert.equal(sent.schedule.length, 6); assert.equal(sent.schedule[5].day, 'SATURDAY');
  const csv = S.csv({ ...st, name: 'Test lịch' });
  assert.match(csv, /Ad Schedule/); assert.match(csv, /\(Monday\[07:00-21:00\]\);\(Tuesday/); assert.doesNotMatch(csv, /Sunday/);
  // gợi ý giờ: 30 khách, đa số 8–17 giờ VN
  const base = Date.parse('2026-12-01T00:00:00Z'), ins = db.prepare("INSERT INTO leads (created_at, quality) VALUES (?, 'ok')");
  for (let i = 0; i < 30; i++) ins.run(base + (1 + (i % 9)) * 3600_000 - DAY * (1 + (i % 5)));
  assert.equal(makeSetup({ db, settings: mkSettings(), api, isApi: () => true, now: () => base + 3 * DAY }).leadHours().off, true, 'chưa bật dùng số liệu lead → không gợi ý');
  const st3 = mkSettings(); st3.set({ 'leads.use': '1' });
  const S3 = makeSetup({ db, settings: st3, api, isApi: () => true, now: () => base + 3 * DAY });
  const LH = S3.leadHours();
  assert.equal(LH.n, 30); assert.ok(LH.from >= 8 && LH.to <= 17 && LH.share >= 0.9, JSON.stringify(LH));
});

test('12. Chấm điểm mẫu quảng cáo: số tiêu đề, từ khóa trong tiêu đề, tiêu đề trùng ý, đa dạng thông điệp', () => {
  const good = adStrength(draftAd('niềng răng', 'Hà Nội'), ['niềng răng', 'giá niềng răng']);
  assert.ok(good.score >= 85 && good.label === 'Rất tốt', JSON.stringify(good));
  const bad = adStrength({ headlines: ['Niềng răng giá rẻ', 'Niềng răng giá rẻ!', 'Nha khoa'], descriptions: ['Mô tả'] }, [{ text: 'trồng răng implant' }]);
  assert.equal(bad.label, 'Kém'); assert.equal(bad.withKeyword, 0);
  const t = bad.tips.join(' | ');
  assert.match(t, /3\/15/); assert.match(t, /1\/4/); assert.match(t, /trồng răng implant/); assert.match(t, /quá giống nhau/); assert.match(t, /kêu gọi hành động/);
});

function fakeFetch(map) {
  const calls = [];
  const f = async (url) => { calls.push(url); const u = new URL(url), k = u.origin + u.pathname, r = map[k];
    if (!r) throw Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } });
    if (r.redirect) return { status: 301, headers: new Headers({ location: typeof r.redirect === 'function' ? r.redirect(u) : r.redirect }), body: { cancel: async () => {} } };
    return { status: r.status || 200, headers: new Headers(), text: async () => r.html, body: { cancel: async () => {} } }; };
  f.calls = calls; return f;
}
const GOOD_HTML = `<html><head><title>Niềng răng Hà Nội</title><meta name="viewport" content="width=device-width"><script src="https://ads.mmsgroup.vn/t.js?k=1"></script>
  <script src="https://www.googletagmanager.com/gtag/js?id=AW-1"></script></head><body><h1>Niềng răng uy tín</h1><a href="tel:0901234567">Gọi</a>
  <form><input name="name"><input name="phone"></form><p>Khách hàng đánh giá, bảo hành, cam kết, kinh nghiệm 10 năm</p></body></html>`;

test('13. Kiểm tra trang đích: lỗi, chuyển hướng làm mất gclid, thiếu viewport / mã theo dõi, chặn địa chỉ nội bộ', async () => {
  const db = openDb(':memory:');
  const f = fakeFetch({
    'https://nhakhoa.vn/': { html: GOOD_HTML },
    'https://nhakhoa.vn/cu': { redirect: 'https://nhakhoa.vn/moi' },   // mất ?gclid
    'https://nhakhoa.vn/moi': { html: '<html><head><title>Trang</title></head><body>Xin chào</body></html>' },
    'https://nhakhoa.vn/giu': { redirect: (u) => 'https://nhakhoa.vn/' + u.search },
    'https://nhakhoa.vn/hong': { status: 404, html: '' },
  });
  const S = makeSetup({ db, settings: mkSettings(), api: fakeApi(), isApi: () => true, fetchImpl: f });
  S.saveProfile({ ...PROFILE, website: 'https://nhakhoa.vn/' });
  const r = await S.landing({ urls: ['https://nhakhoa.vn/cu', 'https://nhakhoa.vn/giu', 'https://nhakhoa.vn/hong', 'http://127.0.0.1/admin'] });
  const by = (u) => r.pages.find((x) => x.url === u);
  assert.equal(r.pages.length, 5);
  const ok = by('https://nhakhoa.vn/');
  assert.ok(ok.ok, JSON.stringify(ok.items)); assert.ok(ok.items.some((x) => /Ads Guard/.test(x.title) && x.level === 'ok')); assert.ok(f.calls[0].includes('gclid='), 'gửi kèm gclid thử');
  const cu = by('https://nhakhoa.vn/cu');
  assert.ok(!cu.ok); const t = cu.items.map((x) => x.level + ':' + x.title).join(' | ');
  assert.match(t, /bad:Trang chuyển hướng làm MẤT mã click/); assert.match(t, /bad:.*viewport/); assert.match(t, /bad:Chưa thấy mã theo dõi Ads Guard/);
  assert.ok(by('https://nhakhoa.vn/giu').ok, 'chuyển hướng giữ ?gclid → không lỗi');
  assert.ok(by('https://nhakhoa.vn/giu').items.some((x) => x.level === 'info' && /chuyển hướng 1 lần/.test(x.title)));
  assert.match(by('https://nhakhoa.vn/hong').items[0].title, /lỗi 404/);
  assert.match(by('http://127.0.0.1/admin').items[0].title, /không phải địa chỉ công khai/);
  assert.ok(!f.calls.some((u) => u.includes('127.0.0.1')), 'không gọi vào mạng nội bộ');
  assert.ok(!S.plan().items.find((x) => x.key === 'landing').done);
  const r2 = await S.landing({ urls: [] });
  assert.equal(r2.pages.length, 1); assert.ok(S.plan().items.find((x) => x.key === 'landing').done, 'trang đạt → xong việc "Kiểm tra trang đích"');
  assert.equal(S.lastLanding().pages.length, 1);
});

test('14. Kiểm tra lần cuối + bật chiến dịch: chặn khi còn lỗi đỏ, bật qua API, lịch 30 ngày tính từ hôm bật', async () => {
  const db = openDb(':memory:'), api = fakeApi(), settings = mkSettings();
  let camp = { id: '999', name: 'Tìm kiếm mới', status: 'PAUSED', type: 'SEARCH', bidding: 'TARGET_SPEND', budget: 300000, partners: false, display: true, geoType: 'PRESENCE',
    crit: { LOCATION: 1, LANGUAGE: 1, AD_SCHEDULE: 6, NEGATIVE: 30, PROXIMITY: 0 }, assets: { SITELINK: 4, CALLOUT: 4, STRUCTURED_SNIPPET: 1, CALL: 1 }, accountAssets: {}, warnings: [],
    groups: [{ id: '1', name: 'Niềng răng', status: 'ENABLED', keywords: 9, ads: [{ id: 'a', status: 'ENABLED', strength: 'GOOD', approval: 'DISAPPROVED', review: 'REVIEWED', topics: ['HEALTHCARE_AND_MEDICINES'], url: 'https://nhakhoa.vn/' }] },
      { id: '2', name: 'Implant', status: 'ENABLED', keywords: 0, ads: [] }] };
  Object.assign(api, { listPausedSearch: async () => [{ id: '999', name: 'Tìm kiếm mới', budget: 300000 }, { id: '5', name: 'Cũ', budget: 1 }], fetchLaunchCheck: async () => structuredClone(camp),
    setCampaignStatus: async (id, st) => { api.calls.push(['status', id, st]); return { ok: true }; } });
  const T0 = Date.parse('2026-12-08T03:00:00Z');
  const S = makeSetup({ db, settings, api, isApi: () => true, now: () => T0, fetchImpl: fakeFetch({ 'https://nhakhoa.vn/': { html: GOOD_HTML } }) });
  S.saveProfile({ ...PROFILE, website: 'https://nhakhoa.vn/', start: '2026-10-01' });
  db.prepare("INSERT INTO sessions (id, ip, started_at) VALUES ('s1', '1.1.1.1', ?)").run(T0 - DAY);
  db.prepare("INSERT INTO conversions (session_id, ip, name, created_at) VALUES ('s1', '1.1.1.1', 'form_submit', ?)").run(T0 - DAY);
  await S.createCampaign({ ...(await S.structure({ useIdeas: false })), name: 'Tìm kiếm mới' });
  const L = await S.launchList();
  assert.equal(L.campaigns[0].id, '999'); assert.ok(L.campaigns[0].fromSetup);
  let R = await S.launchCheck('999');
  const lv = (k) => R.items.find((x) => x.key === k)?.level;
  assert.equal(lv('display'), 'bad'); assert.equal(lv('keywords'), 'bad'); assert.equal(lv('ads'), 'bad'); assert.equal(lv('approval'), 'bad'); assert.equal(lv('landing'), 'bad', 'URL của chiến dịch chưa có kết quả kiểm tra → đỏ (lỗi P1)'); assert.equal(lv('billing'), 'manual');
  assert.match(R.items.find((x) => x.key === 'approval').detail, /Y tế/);
  assert.ok(!R.ready); await assert.rejects(S.launch('999'), /lỗi đỏ/);
  assert.ok(!api.calls.some((c) => c[0] === 'status'));
  // sửa xong: tắt Hiển thị, thêm từ khóa + quảng cáo, quảng cáo đang chờ duyệt
  camp.display = false; camp.groups[0].ads[0].approval = 'UNKNOWN'; camp.groups[0].ads[0].review = 'REVIEW_IN_PROGRESS';
  camp.groups[1] = { ...camp.groups[1], keywords: 5, ads: [{ id: 'b', status: 'ENABLED', strength: 'POOR', approval: 'UNKNOWN', review: 'REVIEW_IN_PROGRESS', topics: [], url: 'https://nhakhoa.vn/' }] };
  await S.landing({});
  R = await S.launchCheck('999');
  assert.equal(R.bad, 0, JSON.stringify(R.items.filter((x) => x.level === 'bad'))); assert.equal(lv('approval'), 'wait'); assert.equal(lv('landing'), 'ok'); assert.equal(lv('strength'), 'info');
  const out = await S.launch('999');
  assert.deepEqual(api.calls.at(-1), ['status', '999', 'ENABLED']); assert.match(out.message, /Đã bật/);
  assert.equal(S.profile().start, '2026-12-08', 'lịch 30 ngày tính từ ngày bật');
  assert.ok(S.plan().items.find((x) => x.key === 'launch').done);
  // tài khoản Script: chỉ danh sách tự kiểm tra
  const S2 = makeSetup({ db: openDb(':memory:'), settings: mkSettings(), api, isApi: () => false });
  const M = await S2.launchList(); assert.equal(M.mode, 'manual'); assert.ok(M.manual.length >= 4);
  await assert.rejects(S2.launchCheck('999'), /Script/);
});

test('15. API đợt 2: chấm điểm / kiểm tra trang đích cho người xem; bật chiến dịch cần quyền sửa', async () => {
  const st = await (await fetch(base + '/api/setup/strength', { method: 'POST', headers: { cookie: sale, 'content-type': 'application/json' }, body: JSON.stringify({ ad: { headlines: ['A'], descriptions: [] }, keywords: [] }) })).json();
  assert.equal(st.label, 'Kém');
  assert.equal((await fetch(base + '/api/setup/launch', { method: 'POST', headers: { cookie: sale, 'content-type': 'application/json' }, body: JSON.stringify({ campaign: '1' }) })).status, 403);
  const own = await fetch(base + '/api/setup/launch', { method: 'POST', headers: { cookie: owner, 'content-type': 'application/json' }, body: JSON.stringify({ campaign: '1' }) });
  assert.equal(own.status, 400); assert.match((await own.json()).error, /Google Ads API/);
  assert.equal((await (await fetch(base + '/api/setup/landing', { headers: { cookie: sale } })).json()).pages.length, 0);
  assert.equal(permFor('POST', '/api/setup/launch'), 'ads.edit'); assert.equal(permFor('POST', '/api/setup/landing'), 'optimize.view');
});

test('Rà soát 10/12: lộ trình giá thầu bỏ qua PMax kể cả khi chưa có trong lần soát cài đặt (lấy loại từ số liệu ngày)', () => {
  const db = openDb(':memory:'), st = mkSettings(), t = Date.now();
  const S = makeSetup({ db, settings: st, isApi: () => true });
  const ins = db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, status, impressions, clicks, cost, conversions, conv_value, invalid_clicks, budget) VALUES (?,?,?,?, 'ENABLED', 100, 10, 200000, 1, 0, 0, 300000)");
  for (let i = 1; i <= 20; i++) { ins.run(vn(t - i * DAY), 'P', 'Leads-Performance Max', 'PERFORMANCE_MAX'); ins.run(vn(t - i * DAY), 'S', 'Tìm kiếm', 'SEARCH'); }
  st.set({ 'setup.audit': JSON.stringify({ at: t, campaigns: [] }) });
  const ids = S.bidding().items.map((x) => x.id);
  assert.ok(!ids.includes('P'), 'PMax không có bước "Tối đa hoá lượt click"'); assert.ok(ids.includes('S'));
});

test('G3.4: giá thầu thông minh < 15 chuyển đổi/30 ngày (kể cả PMax) → việc cần làm; đã có chuyển đổi chốt đơn đủ dày mà mục tiêu chính vẫn là form → gợi ý chuyển', () => {
  const db = openDb(':memory:'), st = mkSettings(), t = Date.now();
  const S = makeSetup({ db, settings: st, isApi: () => true });
  const ins = db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, status, impressions, clicks, cost, conversions, conv_value, invalid_clicks, budget) VALUES (?,?,?,?, 'ENABLED', 100, 10, 200000, ?, 0, 0, 300000)");
  for (let i = 1; i <= 20; i++) { ins.run(vn(t - i * DAY), 'P', 'PMax lead', 'PERFORMANCE_MAX', 0.3); ins.run(vn(t - i * DAY), 'S', 'Tìm kiếm', 'SEARCH', 2); ins.run(vn(t - i * DAY), 'M', 'Thủ công', 'SEARCH', 0.1); }
  st.set({ 'setup.audit': JSON.stringify({ at: t, campaigns: [{ id: 'P', name: 'PMax lead', type: 'PERFORMANCE_MAX', bidding: 'MAXIMIZE_CONVERSIONS' }, { id: 'S', name: 'Tìm kiếm', type: 'SEARCH', bidding: 'TARGET_CPA' }, { id: 'M', name: 'Thủ công', type: 'SEARCH', bidding: 'MANUAL_CPC' }] }) });
  const act = db.prepare("INSERT INTO ads_conv_actions (id, name, status, type, category, primary_goal, conv) VALUES (?,?, 'ENABLED', ?, ?, ?, ?)");
  act.run('1', 'Gửi form', 'WEBPAGE', 'SUBMIT_LEAD_FORM', 1, 120); act.run('2', 'Chốt đơn (Ads Guard)', 'UPLOAD_CLICKS', 'CONVERTED_LEAD', 0, 9);
  let R = S.goalReadiness();
  assert.deepEqual(R.thin.map((c) => c.id), ['P'], 'PMax 6 chuyển đổi bị báo; Search 40 không báo; CPC thủ công không xét');
  assert.equal(R.switchGoal, null, 'chốt đơn mới 9 → chưa đủ để chuyển');
  db.prepare("UPDATE ads_conv_actions SET conv = 18 WHERE id = '2'").run();
  R = S.goalReadiness();
  assert.equal(R.switchGoal.conv30, 18);
  const todo = S.goalTodo();
  assert.deepEqual(todo.map((x) => x.key), ['goal_thin', 'goal_deep']);
  assert.match(todo[0].detail, /PMax lead/); assert.match(todo[1].detail, /Chốt đơn \(Ads Guard\)/);
  db.prepare("UPDATE ads_conv_actions SET primary_goal = 1 WHERE id = '2'").run();
  assert.equal(S.goalReadiness().switchGoal, null, 'đã đặt chốt đơn làm mục tiêu chính → không nhắc');
});
