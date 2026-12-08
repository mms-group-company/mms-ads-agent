// Nhóm 3: MCC, gợi ý của Google đã lọc, thử nghiệm chiến dịch
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { makeSettings } = await import('../src/settings.js');
const { makeAdsPlus, normCdf } = await import('../src/adsplus.js');
const { makeMcc, assessAccount } = await import('../src/mcc.js');
const { createServer } = await import('../src/server.js');
const { permFor, rootPermFor } = await import('../src/roles.js');

const DAY = 86400_000;
const T0 = Date.parse('2026-12-08T03:00:00Z');
const vn = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);

function setup(over = {}) {
  const db = openDb(':memory:'), settings = makeSettings(db);
  settings.set({ 'google.clientId': 'c', 'google.clientSecret': 's', 'google.refreshToken': 'r', 'ads.developerToken': 'd', 'ads.customerId': '1234567890', 'ads.mode': '', 'ads.campaigns': '' });
  const calls = [], sent = [];
  let t = T0;
  const api = {
    fetchRecommendations: async () => [],
    applyRecommendation: async (rn) => { calls.push(['apply', rn]); return { ok: true }; },
    dismissRecommendation: async (rn) => { calls.push(['dismiss', rn]); return { ok: true }; },
    createCampaignExperiment: async (o) => { calls.push(['createExp', o]); return { rn: 'customers/1/experiments/5', draft: 'customers/1/campaigns/900' }; },
    setDraftBidding: async (d, c) => { calls.push(['bid', d, c]); },
    setDraftFinalUrl: async (d, u) => { calls.push(['url', d, u]); return 3; },
    scheduleExperiment: async (rn) => { calls.push(['schedule', rn]); },
    removeExperiment: async (rn) => { calls.push(['remove', rn]); },
    endExperiment: async (rn) => { calls.push(['end', rn]); },
    promoteExperiment: async (rn) => { calls.push(['promote', rn]); },
    fetchExperiment: async () => null,
    fetchKeywordQuality: async () => [], fetchAssetLabels: async () => [],
    ...over,
  };
  const ap = makeAdsPlus({ db, settings, api, send: async (m) => sent.push(m), dashUrl: () => 'https://x', now: () => t });
  return { db, settings, ap, calls, sent, setNow: (v) => { t = v; } };
}
const daily = (db, id, name, cost, conv, clicks = 100) => db.prepare('INSERT INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(vn(T0 - DAY), id, name, 'SEARCH', 'ENABLED', 1000, clicks, cost, conv, 0, 0, 0);

test('Gợi ý của Google: tăng ngân sách chỉ "cân nhắc" khi CPA tốt; mở rộng hiển thị = không nên; giá thầu tự động cần đủ chuyển đổi', async () => {
  const recs = [
    { rn: 'r1', type: 'CAMPAIGN_BUDGET', campaign_id: '1', budget: { cur: 100000, rec: 200000 }, impact: {} },
    { rn: 'r2', type: 'CAMPAIGN_BUDGET', campaign_id: '2', impact: {} },
    { rn: 'r3', type: 'USE_BROAD_MATCH_KEYWORD', campaign_id: '1', impact: {} },
    { rn: 'r4', type: 'MAXIMIZE_CONVERSIONS_OPT_IN', campaign_id: '1', impact: {} },
    { rn: 'r5', type: 'MAXIMIZE_CONVERSIONS_OPT_IN', campaign_id: '2', impact: {} },
    { rn: 'r6', type: 'SITELINK_ASSET', campaign_id: '1', impact: {} },
    { rn: 'r7', type: 'KEYWORD', campaign_id: '1', keyword: { text: 'tuyển dụng nha sĩ', match: 'PHRASE' }, impact: {} },
    { rn: 'r8', type: 'KEYWORD', campaign_id: '1', keyword: { text: 'niềng răng', match: 'PHRASE' }, impact: { conv: 2 } },
    { rn: 'r9', type: 'SOMETHING_NEW', campaign_id: '1', impact: {} },
  ];
  const { ap, db, calls } = setup({ fetchRecommendations: async () => recs });
  daily(db, '1', 'Tốt', 1_000_000, 20);   // CPA 50k
  daily(db, '2', 'Đắt', 1_000_000, 4);    // CPA 250k
  const R = await ap.recommendations();
  const v = Object.fromEntries(R.items.map((i) => [i.rn, i.verdict]));
  assert.deepEqual(v, { r1: 'consider', r2: 'skip', r3: 'skip', r4: 'consider', r5: 'skip', r6: 'do', r7: 'skip', r8: 'do', r9: 'consider' });
  assert.equal(R.items[0].verdict, 'do', 'Nên làm lên đầu');
  assert.match(R.items.find((i) => i.rn === 'r2').why, /CPA chiến dịch/);
  assert.match(R.items.find((i) => i.rn === 'r5').why, /cần ≥ 15/);
  // Đo chuyển đổi lệch → mọi gợi ý tăng tiền / giá thầu tự động thành "không nên"
  for (let i = 0; i < 3; i++) db.prepare('INSERT INTO leads (name, created_at) VALUES (?, ?)').run('k', T0 - DAY);
  const R2 = await ap.recommendations();
  assert.equal(R2.items.find((i) => i.rn === 'r1').verdict, 'skip');
  assert.match(R2.items.find((i) => i.rn === 'r4').why, /lệch/);
  await ap.recAction('r6', 'apply'); await ap.recAction('r3', 'dismiss');
  assert.deepEqual(calls, [['apply', 'r6'], ['dismiss', 'r3']]);
  await assert.rejects(ap.recAction('r6', 'apply'), /không còn/);
});

test('Gợi ý của Google: hết hạn thì gỡ khỏi danh sách; loại Google không cho áp dụng qua API thì nhớ và chuyển sang "Làm trong Google Ads"', async () => {
  const recs = [{ rn: 'a1', type: 'CALLOUT_ASSET', campaign_id: '1', impact: {} }, { rn: 'a2', type: 'CALLOUT_ASSET', campaign_id: '1', impact: {} },
    { rn: 'a3', type: 'KEYWORD', campaign_id: '1', keyword: { text: 'x', match: 'PHRASE' }, impact: {} }, { rn: 'a4', type: 'IMPROVE_PERFORMANCE_MAX_AD_STRENGTH', campaign_id: '1', impact: {} }];
  const fail = (code) => { const e = new Error(`Google không áp dụng được gợi ý: x [${code}]`); e.code = code; return e; };
  const { ap } = setup({ fetchRecommendations: async () => recs,
    applyRecommendation: async (rn) => { if (rn === 'a1') throw fail('RECOMMENDATION_TYPE_APPLY_NOT_SUPPORTED'); if (rn === 'a3') throw fail('RECOMMENDATION_INVALIDATED'); throw fail('POLICY_ERROR'); } });
  let R = await ap.recommendations();
  assert.equal(R.items.find((i) => i.rn === 'a4').manual, true, 'loại sửa quảng cáo luôn làm tay');
  assert.equal(R.items.find((i) => i.rn === 'a1').manual, false);
  await assert.rejects(ap.recAction('a1', 'apply'), (e) => e.code === 'REC_MANUAL' && /giao diện Google Ads/.test(e.message));
  R = await ap.recommendations();
  assert.ok(R.items.filter((i) => i.type === 'CALLOUT_ASSET').every((i) => i.manual), 'nhớ loại này cho các gợi ý cùng loại');
  const g = await ap.recAction('a3', 'apply');
  assert.ok(g.ok && g.gone && /hết hạn/.test(g.message));
  await assert.rejects(ap.recAction('a2', 'apply'), /POLICY_ERROR/, 'lỗi khác vẫn báo nguyên văn');
});

test('Lỗi áp dụng gợi ý (partialFailure) hiện mã lỗi và giải thích tiếng Việt', async () => {
  const g = await import('../src/google.js');
  const pf = { code: 3, message: 'generic', details: [{ '@type': 'type.googleapis.com/google.ads.googleads.v21.errors.GoogleAdsFailure',
    errors: [{ errorCode: { recommendationError: 'RECOMMENDATION_TYPE_APPLY_NOT_SUPPORTED' }, message: 'Apply not supported.' }] }] };
  const a = g.adsFailure(pf);
  assert.equal(a.code, 'RECOMMENDATION_TYPE_APPLY_NOT_SUPPORTED');
  assert.match(a.text, /chỉ làm được trong Google Ads.*\[RECOMMENDATION_TYPE_APPLY_NOT_SUPPORTED\]/);
});

test('Thử nghiệm chiến dịch: tạo + đổi giá thầu / trang đích + lên lịch; lỗi giữa chừng thì xoá thử nghiệm', async () => {
  const { ap, db, calls } = setup();
  daily(db, '1', 'Niềng răng', 2_000_000, 20);
  await assert.rejects(ap.createExperiment({ campaign_id: '9', type: 'bidding', strategy: 'tcpa', value: 100000 }), /Chọn chiến dịch/);
  await assert.rejects(ap.createExperiment({ campaign_id: '1', type: 'bidding', strategy: 'tcpa' }), /Nhập số tiền/);
  await assert.rejects(ap.createExperiment({ campaign_id: '1', type: 'url', url: 'ftp://x' }), /http/);
  const r = await ap.createExperiment({ campaign_id: '1', type: 'bidding', strategy: 'tcpa', value: 100000, split: 50 });
  assert.equal(r.ok, true);
  assert.deepEqual(calls.map((c) => c[0]), ['createExp', 'bid', 'schedule']);
  assert.deepEqual(calls[1][2], { type: 'bidding', strategy: 'tcpa', value: 100000 });
  await assert.rejects(ap.createExperiment({ campaign_id: '1', type: 'url', url: 'https://a.vn/moi' }), /đang có thử nghiệm/);
  const bad = setup({ setDraftFinalUrl: async () => { throw new Error('Không có quảng cáo'); } });
  daily(bad.db, '1', 'C', 100, 1);
  await assert.rejects(bad.ap.createExperiment({ campaign_id: '1', type: 'url', url: 'https://a.vn/moi' }), /Không có quảng cáo/);
  assert.ok(bad.calls.some((c) => c[0] === 'remove'), 'xoá thử nghiệm hỏng trên Google');
  assert.equal(bad.ap.experiments().items.length, 0);
});

test('Thử nghiệm: chấm bên thắng (kiểm định 2 tỷ lệ), thêm chiến dịch bản thử vào phạm vi dự án, báo Telegram 1 lần, áp dụng', async () => {
  assert.ok(Math.abs(normCdf(1.96) - 0.975) < 0.001);
  let d = { status: 'ENABLED', start: vn(T0 - 20 * DAY), arms: [
    { control: true, campaign_id: '1', clicks: 1000, conv: 30, cost: 3_000_000 },
    { control: false, campaign_id: '901', clicks: 1000, conv: 60, cost: 3_000_000 }] };
  const { ap, db, sent, settings, calls } = setup({ fetchExperiment: async () => d });
  daily(db, '1', 'Niềng răng', 2_000_000, 20);
  settings.set({ 'ads.campaigns': '1' });
  await ap.createExperiment({ campaign_id: '1', type: 'url', url: 'https://a.vn/moi' });
  await ap.refreshExperiments({ force: true });
  const x = ap.experiments().items[0];
  assert.equal(x.verdict.state, 'winner'); assert.equal(x.verdict.winner, 'trial'); assert.equal(x.verdict.lift, 100);
  assert.equal(settings.get('ads.campaigns'), '1,901', 'chiến dịch bản thử thuộc dự án');
  assert.equal(sent.length, 1); assert.match(sent[0], /Bản thử thắng/);
  await ap.refreshExperiments({ force: true });
  assert.equal(sent.length, 1, 'không báo lại');
  // Chưa đủ ngày / click → chờ
  assert.equal(ap.judgeExperiment({ start: vn(T0 - 5 * DAY), arms: d.arms }).state, 'waiting');
  assert.equal(ap.judgeExperiment({ start: vn(T0 - 20 * DAY), arms: [{ ...d.arms[0], clicks: 50 }, d.arms[1]] }).state, 'waiting');
  // Không khác biệt sau 6 tuần
  assert.equal(ap.judgeExperiment({ start: vn(T0 - 45 * DAY), arms: [d.arms[0], { ...d.arms[1], conv: 31 }] }).state, 'nodiff');
  const r = await ap.expAction(x.id, 'promote');
  assert.match(r.message, /Đã áp dụng/); assert.deepEqual(calls.at(-1), ['promote', 'customers/1/experiments/5']);
  assert.equal(ap.experiments().items[0].status, 'PROMOTED');
});

test('MCC: đánh giá sức khỏe từng tài khoản', () => {
  const t = T0, day = (n, cost, conv = 1) => ({ date: vn(t - n * DAY), cost, conv, clicks: 10 });
  assert.equal(assessAccount({ status: 'SUSPENDED' }, null, t)[0].key, 'suspended');
  assert.deepEqual(assessAccount({ status: 'CANCELED' }, null, t), []);
  const keys = (h) => assessAccount({ status: 'ENABLED' }, { campaigns: 2, dailyBudget: 100000, disapproved: 0, accountBudget: null, ...h }, t).map((i) => i.key);
  assert.deepEqual(keys({ days: [day(3, 100000), day(2, 0), day(1, 0)] }), ['nospend']);
  assert.deepEqual(keys({ days: [day(3, 150000), day(2, 150000), day(1, 150000)] }), ['over']);
  assert.deepEqual(keys({ days: [day(3, 30000), day(2, 30000), day(1, 30000)] }), ['under']);
  assert.deepEqual(keys({ days: [1, 2, 3, 4, 5].map((n) => day(n, 100000, 0)) }), ['noconv']);
  assert.deepEqual(keys({ days: [day(3, 100000), day(2, 100000), day(1, 100000)], disapproved: 2, accountBudget: { limit: 1_000_000, served: 850_000, end: null } }), ['disapproved', 'budget_low']);
  assert.deepEqual(keys({ days: [day(1, 100000), day(2, 100000)], accountBudget: { limit: 500_000, served: 500_000, end: null } }), ['budget_out']);
});

let server;
after(() => server?.close());
test('MCC: quét tài khoản, gắn dự án có sẵn, tạo dự án mới bằng 1 nút, báo Telegram vấn đề đỏ, phân quyền', async () => {
  server = createServer(openDb(':memory:'), { sync: async () => {}, background: false });
  const rs = server.root.settings;
  rs.set({ 'google.clientId': 'c', 'google.clientSecret': 's', 'google.refreshToken': 'r', 'ads.developerToken': 'd' });
  const a = server.clients.create({ name: 'Curoa', website: 'curoa.vn' });
  a.settings.set({ 'ads.customerId': '1111111111' });
  const notes = [];
  const mcc = makeMcc({ rootDb: server.root.db, rootSettings: rs, clients: server.clients, root: server.root, auth: server.auth, notify: (t) => notes.push(t), now: () => T0,
    api: {
      listMccClients: async () => [{ id: '1111111111', name: 'Curoa', login: '999', status: 'ENABLED' }, { id: '2222222222', name: 'Nha khoa A', login: '999', status: 'ENABLED' }, { id: '3333333333', name: 'Cũ', login: '999', status: 'SUSPENDED' }],
      fetchAccountHealth: async (acc) => ({ days: [1, 2, 3].map((n) => ({ date: vn(T0 - n * DAY), cost: 100000, conv: 1, clicks: 10 })), campaigns: 1, dailyBudget: 100000, disapproved: acc.id === '2222222222' ? 1 : 0, accountBudget: null }),
    } });
  await mcc.refresh();
  let v = mcc.view();
  assert.equal(v.summary.accounts, 3); assert.equal(v.summary.red, 2); assert.equal(v.summary.noProject, 1);
  assert.deepEqual(v.rows.find((r) => r.id === '1111111111').projects.map((p) => p.name), ['Curoa']);
  assert.equal(notes.length, 1); assert.match(notes[0], /TẠM NGƯNG/); assert.match(notes[0], /TỪ CHỐI/);
  await mcc.refresh(); assert.equal(notes.length, 1, 'cùng ngày không báo lại');
  const r = mcc.createProject('2222222222', { name: 'Nha khoa A', website: 'nhakhoa-a.vn' });
  const ws = server.clients.bySlug(r.href.split('/')[2]);
  assert.equal(ws.settings.get('ads.customerId'), '2222222222'); assert.equal(ws.settings.get('ads.loginCustomerId'), '999');
  assert.throws(() => mcc.createProject('2222222222'), /đã có dự án/);
  assert.equal(mcc.view().summary.noProject, 0);
  assert.equal(rootPermFor('GET', '/mcc'), 'clients.manage');
  assert.equal(permFor('GET', '/api/adsplus/recs'), 'optimize.view');
  assert.equal(permFor('POST', '/api/adsplus/experiments'), 'ads.edit');
  // Qua HTTP: chủ agency vào được
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  const lg = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  const cookie = lg.headers.get('set-cookie').split(';')[0];
  const res = await fetch(base + '/api/mcc', { headers: { cookie } });
  assert.equal(res.status, 200); assert.equal((await res.json()).ready, true);
  assert.equal((await fetch(base + '/mcc', { headers: { cookie } })).status, 200);
  assert.equal((await fetch(base + '/api/mcc')).status, 401);
});
