// Luồng tạo chiến dịch Search có duyệt: Lưu bản nháp → Gửi duyệt → Duyệt → Kiểm tra với Google (validateOnly) → Tạo ở trạng thái TẠM DỪNG.
// SQLite tạm trong bộ nhớ + Google Ads giả lập. Không gọi Google thật, không bật chiến dịch.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { makeSettings } = await import('../src/settings.js');
const { makeSetup, policyCheck, FieldError } = await import('../src/setup.js');
const { makeSearchDrafts, tmtcTemplate, negConflicts } = await import('../src/searchdrafts.js');
const { buildSearchOps, mapAdsErrors } = await import('../src/google.js');
const { createServer } = await import('../src/server.js');
const { inScope } = await import('../src/scope.js');
const { permFor, can } = await import('../src/roles.js');

const ACC = '1234567890';
const ADMIN = { name: 'Anh Thịnh', can: () => true };
const STAFF = { name: 'NV quảng cáo', can: (p) => p !== 'ads.approve' };
function mockAds({ delay = 0 } = {}) {
  const calls = [], state = { fail: null, created: [], currency: 'VND' };
  return { calls, state,
    suggestGeo: async (names) => names.map((n) => ({ rn: `geoTargetConstants/${n.length}00${n.charCodeAt(0)}`, name: n, type: 'Province', q: n })),
    fetchAccountCurrency: async () => ({ currency: state.currency, name: 'TMTC Ads' }),
    createSearchCampaign: async (p) => {
      calls.push({ validateOnly: !!p.validateOnly, budgetName: p.budgetName, p });
      if (delay) await new Promise((r) => setTimeout(r, delay));
      if (state.fail) { const f = state.fail; if (!f.keep) state.fail = null; throw f.err(p); }
      if (p.validateOnly) return { ok: true, validateOnly: true, operations: 50 };
      const id = String(7000 + state.created.length); state.created.push({ id, budgetName: p.budgetName }); return { ok: true, campaignId: id, operations: 50 };
    },
    findCampaignByBudgetName: async (n) => state.created.filter((c) => c.budgetName === n).map((c) => ({ id: c.id, name: 'x', status: 'PAUSED' })),
    listPausedSearch: async () => state.created.filter((c) => inScope(c.id)).map((c) => ({ id: c.id, name: 'Search – TMTC', budget: 500000 })),
  };
}
function setupAll({ api = mockAds(), t0 = Date.parse('2026-12-14T03:00:00Z') } = {}) {
  const db = openDb(':memory:'), settings = makeSettings(db);
  settings.set({ 'ads.customerId': ACC, 'ads.campaigns': '111' });
  db.prepare("INSERT INTO ads_conv_actions (id, name, status, category, primary_goal) VALUES ('55', 'Gửi form báo giá', 'ENABLED', 'SUBMIT_LEAD_FORM', 1), ('66', 'Gọi điện', 'ENABLED', 'PHONE_CALL_LEAD', 1)").run();
  const clock = { t: t0 };
  const setup = makeSetup({ db, settings, api, isApi: () => true, now: () => clock.t });
  const D = makeSearchDrafts({ db, setup, settings, api, now: () => clock.t, project: () => ({ id: 3, name: 'TMTC' }), isApi: () => true });
  return { db, settings, setup, D, api, clock };
}
const reset = (st) => st.set({ 'ads.customerId': '', 'ads.campaigns': '' });
const ready = (D, actor = ADMIN, o = {}) => { const v = D.save({ template: 'tmtc', data: { goals: ['55'], ...o } }, actor); D.submit(v.id, actor); return D.approve(v.id, ADMIN); };

test('Mẫu B2B TMTC: 3 nhóm, URL riêng sửa được, giữ ý định mua cũ / thanh lý + thương hiệu, gợi ý phủ định dịch vụ rửa / sửa xe', () => {
  const T = tmtcTemplate();
  assert.deepEqual(T.groups.map((g) => g.name), ['Cầu nâng 1 trụ', 'Phòng sơn', 'Thiết bị rửa xe']);
  assert.equal(new Set(T.groups.map((g) => g.final_url)).size, 3, 'mỗi nhóm có URL mẫu riêng');
  const kws = T.groups.flatMap((g) => g.keywords.map((k) => k.text)).join(' | ');
  for (const re of [/cũ/, /thanh lý/, /heshbon/, /peak/, /guangli/, /ritian/]) assert.match(kws, re);
  for (const g of T.groups) { assert.ok(g.keywords.some((k) => /cũ|thanh lý/.test(k.text)), `${g.name}: có từ khóa mua cũ / thanh lý`); assert.equal(g.ad.headlines.length, 15); assert.equal(g.ad.descriptions.length, 4); }
  assert.ok(T.negatives.some((n) => /rửa xe/.test(n)) && T.negatives.some((n) => /sửa xe/.test(n)));
  assert.deepEqual(negConflicts(T.groups, T.negatives), [], 'phủ định không chặn nhầm từ khóa của chính chiến dịch');
  assert.deepEqual(negConflicts(T.groups, ['tiệm rửa xe']).map((x) => x.keyword), ['thiết bị mở tiệm rửa xe'], 'bắt được phủ định chặn nhầm');
  const bad = policyCheck(T.groups.flatMap((g) => [...g.ad.headlines.map((text) => ({ text, kind: 'headline' })), ...g.ad.descriptions.map((text) => ({ text, kind: 'description' }))])).filter((x) => x.level === 'bad');
  assert.deepEqual(bad, [], 'RSA mẫu đúng giới hạn ký tự + chính sách');
  assert.ok(T.sample && T.budget === 500000 && /tmtc\.example/.test(T.groups[0].final_url), 'ngân sách + URL là dữ liệu mẫu');
  const S = setupAll(); assert.deepEqual(S.setup.planErrors(T).errs, []); reset(S.settings);
});

test('Lưu nháp theo dự án + tài khoản (cho phép dở dang), mở lại sửa được; gửi duyệt mới soát lỗi theo trường', () => {
  const S = setupAll(), { D } = S;
  const v = D.save({ data: { name: 'Nháp dở', budget: '', groups: [{ name: 'Phòng sơn', final_url: '', keywords: [], ad: null }] } }, STAFF);
  assert.equal(v.status, 'draft'); assert.equal(v.customerId, ACC); assert.equal(D.get(v.id, STAFF).data.name, 'Nháp dở');
  const e = (() => { try { D.submit(v.id, STAFF); } catch (x) { return x; } })();
  assert.ok(e instanceof FieldError);
  const f = e.fields.map((x) => x.field);
  for (const k of ['budget', 'area', 'groups.0.final_url', 'groups.0.keywords', 'groups.0.ad']) assert.ok(f.includes(k), `thiếu lỗi ${k}: ${f}`);
  // mở lại, sửa tiếp (vẫn là nháp, không mất dữ liệu)
  const v2 = D.save({ id: v.id, version: v.version, data: { ...tmtcTemplate(), name: 'TMTC sửa' } }, STAFF);
  assert.equal(v2.version, v.version + 1); assert.equal(v2.data.groups.length, 3);
  assert.throws(() => D.save({ id: v.id, version: v.version, data: {} }, STAFF), /người khác sửa/, 'sửa trên bản cũ → báo xung đột');
  assert.equal(D.submit(v.id, STAFF).status, 'submitted');
  assert.equal(D.list(STAFF).items.length, 1);
  // đổi tài khoản Ads của dự án → nháp của tài khoản cũ không hiện lẫn
  S.settings.set({ 'ads.customerId': '9999999999' }); assert.equal(D.list(STAFF).items.length, 0); assert.equal(D.list(STAFF, { all: true }).items[0].otherAccount, true);
  reset(S.settings);
});

test('Màn duyệt: tài khoản, ngân sách + tiền tệ, địa bàn, lịch, mục tiêu chuyển đổi, nhóm, từ khóa, phủ định, RSA, URL', () => {
  const S = setupAll(), { D } = S;
  const v = D.save({ template: 'tmtc', data: { goals: ['55'] } }, STAFF);
  const R = D.review(v.id, ADMIN).summary;
  assert.equal(R.account, ACC); assert.equal(R.currency, 'VND'); assert.equal(R.budget, 500000);
  assert.equal(R.area, 'Hà Nội, Hồ Chí Minh'); assert.match(R.schedule, /07:00–19:00, T2–T7/); assert.deepEqual(R.goals, ['Gửi form báo giá']);
  assert.equal(R.groups.length, 3); assert.ok(R.groups.every((g) => g.url && g.keywords.length && g.headlines.length === 15 && g.descriptions.length === 4));
  assert.ok(R.negatives.length >= 10); assert.deepEqual(R.negConflicts, []); assert.equal(R.sample, true); assert.deepEqual(R.errors, []);
  reset(S.settings);
});

test('Quyền ở backend: nhân viên không duyệt được; sửa tài khoản / ngân sách / tiền tệ / địa bàn / URL / mục tiêu sau duyệt → duyệt lại', () => {
  const S = setupAll(), { D } = S;
  const v = D.save({ template: 'tmtc', data: { goals: ['55'] } }, STAFF); D.submit(v.id, STAFF);
  assert.throws(() => D.approve(v.id, STAFF), (e) => e.status === 403);
  assert.throws(() => D.save({ template: 'tmtc' }, { name: 'Chỉ xem', can: () => false }), (e) => e.status === 403);
  let a = D.approve(v.id, ADMIN); assert.equal(a.status, 'approved'); assert.equal(a.approvedBy, 'Anh Thịnh');
  // sửa không quan trọng (thêm từ khóa, sửa tiêu đề) → vẫn đã duyệt
  const d = structuredClone(a.data); d.groups[0].keywords.push({ text: 'cầu nâng 1 trụ giá rẻ', match: 'PHRASE' }); d.groups[0].ad.headlines[5] = 'Giao lắp tận nơi';
  a = D.save({ id: v.id, data: d }, STAFF); assert.equal(a.status, 'approved');
  const cases = [['ngân sách', (x) => { x.budget = 800000; }], ['URL trang đích', (x) => { x.groups[1].final_url = 'https://tmtc.example/phong-son-moi'; }],
    ['địa bàn', (x) => { x.area = 'Hà Nội, Đà Nẵng'; }], ['mục tiêu chuyển đổi', (x) => { x.goals = ['66']; }], ['tiền tệ', (x) => { x.currency = 'USD'; }], ['tài khoản Ads', (x) => { x.customerId = '5555555555'; }]];
  for (const [label, fn] of cases) {
    const cur = D.get(v.id, ADMIN), x = structuredClone(cur.data); fn(x);
    const out = D.save({ id: v.id, data: x }, STAFF);
    assert.equal(out.status, 'submitted', label); assert.match(out.reviewNote, new RegExp(label)); assert.equal(out.approvedBy, null);
    const back = structuredClone(out.data); Object.assign(back, { budget: 500000, area: 'Hà Nội, Hồ Chí Minh', goals: ['55'], currency: 'VND', customerId: ACC }); back.groups[1].final_url = 'https://tmtc.example/phong-son';
    D.save({ id: v.id, data: back }, STAFF); assert.equal(D.approve(v.id, ADMIN).status, 'approved');
  }
  reset(S.settings);
});

test('Kiểm tra với Google (validateOnly) → tạo TẠM DỪNG: lưu campaign ID, liên kết Google Ads, dự án sở hữu; hiện ở Kiểm tra & bật', async () => {
  const S = setupAll(), { D, api } = S;
  const v = ready(D, STAFF);
  await assert.rejects(D.create(v.id, STAFF), /Kiểm tra với Google/, 'chưa kiểm tra với Google thì chưa cho tạo');
  const ok = await D.validate(v.id, STAFF);
  assert.ok(ok.validated); assert.equal(api.calls.at(-1).validateOnly, true); assert.ok(ok.can.create);
  const p = api.calls.at(-1).p;
  assert.equal(p.budget, 500000); assert.equal(p.geo.length, 2); assert.equal(p.nationwide, false); assert.equal(p.schedule.length, 6); assert.equal(p.groups.length, 3);
  // sửa nội dung sau khi kiểm tra → phải kiểm tra lại
  const d = structuredClone(ok.data); d.negatives.push('rửa xe máy'); D.save({ id: v.id, data: d }, STAFF);
  await assert.rejects(D.create(v.id, STAFF), /Kiểm tra với Google/);
  await D.validate(v.id, STAFF);
  const c = await D.create(v.id, STAFF);
  assert.equal(c.status, 'created'); assert.equal(c.campaignId, '7000'); assert.match(c.adsUrl, /campaignId=7000/); assert.match(c.adsUrl, /__e=1234567890/);
  assert.equal(c.ownerProject, 3); assert.equal(c.ownerName, 'TMTC'); assert.match(c.message, /TẠM DỪNG/);
  assert.match(api.calls.at(-1).budgetName, new RegExp(`#ag${v.id}-[0-9a-f]{8}$`), 'tên ngân sách duy nhất để đối soát');
  assert.equal(S.settings.get('ads.campaigns'), '111,7000', 'gắn với dự án');
  const L = await S.setup.launchList();
  assert.deepEqual(L.campaigns.map((x) => [x.id, x.fromSetup]), [['7000', true]]); assert.equal(L.created[0].draft, v.id);
  // bấm lại sau khi đã tạo → không tạo thêm
  const again = await D.create(v.id, STAFF); assert.equal(again.already, true);
  assert.equal(api.calls.filter((x) => !x.validateOnly).length, 1);
  assert.throws(() => D.save({ id: v.id, data: {} }, STAFF), /không sửa được/);
  reset(S.settings);
});

test('validateOnly: lỗi của Google ánh xạ về đúng mục (ngân sách, tiêu đề thứ n của nhóm, URL), tiền tệ / tài khoản lệch báo trước', async () => {
  const T = tmtcTemplate(), plan = { ...T, groups: T.groups.map((g) => ({ ...g, keywords: g.keywords.map(({ text, match }) => ({ text, match })) })), geo: ['geoTargetConstants/1'], schedule: [] };
  const { where } = buildSearchOps(plan, '1');
  const adIdx = where.indexOf('groups.1.ad'), budIdx = where.indexOf('budget'), kwIdx = where.indexOf('groups.2.keywords.3');
  const details = [{ '@type': 'type.googleapis.com/google.ads.googleads.v21.errors.GoogleAdsFailure', errors: [
    { errorCode: { adError: 'TOO_LONG' }, message: 'Too long.', trigger: { stringValue: 'Tiêu đề' }, location: { fieldPathElements: [{ fieldName: 'mutate_operations', index: adIdx }, { fieldName: 'ad_group_ad_operation' }, { fieldName: 'create' }, { fieldName: 'ad' }, { fieldName: 'responsive_search_ad' }, { fieldName: 'headlines', index: 2 }, { fieldName: 'text' }] } },
    { errorCode: { campaignBudgetError: 'MONEY_AMOUNT_TOO_SMALL' }, message: 'Budget too small', location: { fieldPathElements: [{ fieldName: 'mutate_operations', index: budIdx }] } },
    { errorCode: { policyViolationError: 'POLICY_ERROR' }, message: 'Trademark', location: { fieldPathElements: [{ fieldName: 'mutate_operations', index: kwIdx }] } },
    { errorCode: { urlFieldError: 'INVALID_URL' }, message: 'URL lỗi', location: { fieldPathElements: [{ fieldName: 'mutate_operations', index: adIdx }, { fieldName: 'ad_group_ad_operation' }, { fieldName: 'create' }, { fieldName: 'ad' }, { fieldName: 'final_urls', index: 0 }] } }] }];
  const F = mapAdsErrors(details, where);
  assert.deepEqual(F.map((x) => x.field), ['groups.1.ad.headlines.2', 'budget', 'groups.2.keywords.3', 'groups.1.final_url']);
  assert.equal(F[0].code, 'adError.TOO_LONG'); assert.match(F[0].message, /Tiêu đề/);
  assert.throws(() => buildSearchOps({ ...plan, geo: [] }, '1'), /địa bàn/, 'không có vùng khớp và không chọn toàn quốc → không dựng lệnh');
  assert.equal(buildSearchOps({ ...plan, geo: [], nationwide: true }, '1').ops.filter((o) => o.campaignCriterionOperation?.create?.location).length, 1);
  // qua luồng nháp: Google báo lỗi → lưu lỗi theo trường, không đánh dấu đã kiểm tra
  const S = setupAll(), { D, api } = S;
  const v = ready(D, STAFF);
  api.state.fail = { err: () => Object.assign(new Error('Google từ chối'), { status: 400, fields: F }) };
  const e = await D.validate(v.id, STAFF).catch((x) => x);
  assert.ok(e instanceof FieldError); assert.equal(e.fields[0].field, 'groups.1.ad.headlines.2');
  assert.equal(D.get(v.id, STAFF).validated, null); assert.equal(D.get(v.id, STAFF).validateErrors.length, 4);
  // tiền tệ tài khoản khác bản nháp
  api.state.currency = 'USD';
  assert.equal((await D.validate(v.id, STAFF).catch((x) => x)).fields[0].field, 'currency');
  api.state.currency = 'VND';
  // dự án đổi sang tài khoản Ads khác → không kiểm tra / tạo nhầm tài khoản
  S.settings.set({ 'ads.customerId': '9999999999' });
  assert.equal((await D.validate(v.id, STAFF).catch((x) => x)).fields[0].field, 'customerId');
  reset(S.settings);
});

test('Chống tạo trùng: bấm 2 lần / gửi đồng thời chỉ 1 lệnh tới Google; hết giờ chờ → "chưa rõ kết quả", đối soát trước khi cho tạo lại', async () => {
  const api = mockAds({ delay: 30 }), S = setupAll({ api }), { D, clock } = S;
  let v = ready(D, STAFF); await D.validate(v.id, STAFF);
  const both = await Promise.allSettled([D.create(v.id, STAFF), D.create(v.id, STAFF), D.create(v.id, ADMIN)]);
  assert.equal(both.filter((x) => x.status === 'fulfilled').length, 1);
  assert.ok(both.filter((x) => x.status === 'rejected').every((x) => x.reason.status === 409 && x.reason.code === 'IN_PROGRESS'));
  assert.equal(api.calls.filter((x) => !x.validateOnly).length, 1, 'chỉ 1 lệnh tạo tới Google');
  // Hết giờ chờ: Google có thể đã tạo xong nhưng mình không nhận được trả lời
  api.calls.length = 0;
  v = ready(D, STAFF, { name: 'Search – TMTC – lần 2' }); await D.validate(v.id, STAFF);
  api.state.fail = { err: (p) => { api.state.created.push({ id: '8888', budgetName: p.budgetName }); return Object.assign(new Error('Máy chủ Google không phản hồi'), { code: 'NETWORK' }); } };
  const e = await D.create(v.id, STAFF).catch((x) => x);
  assert.equal(e.status, 202); assert.equal(e.code, 'UNKNOWN'); assert.equal(D.get(v.id, STAFF).status, 'unknown');
  assert.throws(() => D.save({ id: v.id, data: {} }, STAFF), /không sửa được/, 'đang chưa rõ kết quả thì khoá sửa');
  // Bấm tạo lại → không gửi lệnh mới mà đối soát, thấy chiến dịch Google đã tạo
  const r = await D.create(v.id, STAFF);
  assert.equal(r.status, 'created'); assert.equal(r.campaignId, '8888');
  assert.equal(api.calls.filter((x) => !x.validateOnly).length, 1, 'không tạo lần 2');
  // Hết giờ chờ và Google thật sự chưa tạo: chưa đủ 2 phút → chưa cho tạo lại; sau 2 phút → trả về "Đã duyệt" để tạo lại
  v = ready(D, STAFF, { name: 'Search – TMTC – lần 3' }); await D.validate(v.id, STAFF);
  api.state.fail = { err: () => Object.assign(new Error('timeout'), { code: 'NETWORK' }) };
  await D.create(v.id, STAFF).catch(() => {});
  await assert.rejects(D.reconcile(v.id, STAFF), /chờ 2 phút/);
  clock.t += 3 * 60_000;
  assert.equal((await D.reconcile(v.id, STAFF)).status, 'approved');
  assert.equal((await D.create(v.id, STAFF)).status, 'created');
  // Tự đối soát định kỳ
  v = ready(D, STAFF, { name: 'Search – TMTC – lần 4' }); await D.validate(v.id, STAFF);
  api.state.fail = { err: (p) => { api.state.created.push({ id: '9999', budgetName: p.budgetName }); return Object.assign(new Error('timeout'), { code: 'NETWORK' }); } };
  await D.create(v.id, STAFF).catch(() => {});
  clock.t += 3 * 60_000;
  assert.equal(await D.tick(), 1); assert.equal(D.get(v.id, STAFF).campaignId, '9999');
  reset(S.settings);
});

// ---------- Qua HTTP: quyền thật theo vai trò ----------
let server, base, owner, staff;
const H = (c) => ({ cookie: c, 'content-type': 'application/json' });
const post = (path, c, body = {}) => fetch(base + path, { method: 'POST', headers: H(c), body: JSON.stringify(body) });
before(async () => {
  const db = openDb(':memory:');
  makeSettings(db).set({ 'ads.customerId': ACC });
  server = createServer(db, { sync: async () => {}, background: false, adsApi: mockAds() });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const login = async (user, password) => (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user, password }) })).headers.get('set-cookie').split(';')[0];
  owner = await login('admin', 'matkhau-test-1');
  await post('/api/users', owner, { name: 'NV QC', username: 'nvqc', role: 'ads', clients: 'all', password: 'matkhau-nvqc-1', mustChange: false });
  staff = await login('nvqc', 'matkhau-nvqc-1');
});
after(() => server?.close());

test('API bản nháp: nhân viên quảng cáo lưu / gửi duyệt được nhưng không duyệt được (403); người có quyền duyệt → kiểm tra → tạo', async () => {
  assert.equal(permFor('POST', '/api/setup/drafts/1/approve'), 'ads.approve'); assert.equal(permFor('POST', '/api/setup/drafts/1/create'), 'ads.edit');
  assert.equal(can({ role: 'ads' }, 'ads.approve'), false); assert.equal(can({ role: 'manager' }, 'ads.approve'), true); assert.equal(can({ role: 'chairman' }, 'ads.approve'), true);
  let r = await post('/api/setup/drafts', staff, { template: 'tmtc' }); assert.equal(r.status, 200);
  const v = await r.json(); assert.equal(v.status, 'draft'); assert.equal(v.can.approve, false);
  r = await post(`/api/setup/drafts/${v.id}/approve`, staff); assert.equal(r.status, 403, 'chưa gửi duyệt + không có quyền');
  r = await post(`/api/setup/drafts/${v.id}`, staff, { version: v.version, data: { ...v.data, budget: '' } }); assert.equal(r.status, 200, 'lưu nháp dở dang vẫn được');
  r = await post(`/api/setup/drafts/${v.id}/submit`, staff); assert.equal(r.status, 400);
  const j = await r.json(); assert.deepEqual(j.fields.map((x) => x.field), ['budget']);
  await post(`/api/setup/drafts/${v.id}`, staff, { data: { ...v.data, budget: '500.000' } });
  assert.equal((await post(`/api/setup/drafts/${v.id}/submit`, staff)).status, 200);
  assert.equal((await post(`/api/setup/drafts/${v.id}/approve`, staff)).status, 403);
  const rv = await (await fetch(`${base}/api/setup/drafts/${v.id}/review`, { headers: H(owner) })).json();
  assert.equal(rv.summary.groups.length, 3); assert.equal(rv.can.approve, true);
  assert.equal((await post(`/api/setup/drafts/${v.id}/approve`, owner)).status, 200);
  assert.equal((await post(`/api/setup/drafts/${v.id}/validate`, staff)).status, 200);
  r = await post(`/api/setup/drafts/${v.id}/create`, staff); assert.equal(r.status, 200);
  const c = await r.json(); assert.equal(c.status, 'created'); assert.ok(c.campaignId);
  // tạo thẳng không qua duyệt đã bị bỏ
  r = await post('/api/setup/create', owner, {}); assert.equal(r.status, 400); assert.match((await r.json()).error, /luồng duyệt|Google Ads Editor/);
  // người chỉ xem không lưu được nháp
  await post('/api/users', owner, { name: 'Xem', username: 'xem', role: 'viewer', clients: 'all', password: 'matkhau-xem-1', mustChange: false });
  const viewer = (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'xem', password: 'matkhau-xem-1' }) })).headers.get('set-cookie').split(';')[0];
  assert.equal((await post('/api/setup/drafts', viewer, { template: 'tmtc' })).status, 403);
  assert.equal((await fetch(base + '/api/setup/drafts', { headers: H(viewer) })).status, 200, 'người xem vẫn xem được danh sách');
});

test('[UI] Luồng TMTC trên trang /setup: mẫu → lỗi tại đúng ô → lưu nháp → gửi duyệt → màn duyệt → duyệt → kiểm tra với Google → tạo TẠM DỪNG', async (t) => {
  const { uiRun } = await import('./ui.js');
  await uiRun(t, async (newPage) => {
    const page = await newPage({ viewport: { width: 1280, height: 900 } });
    const [name, value] = owner.split('=');
    await page.context().addCookies([{ name, value, url: base }]);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(base + '/setup#build', { waitUntil: 'networkidle' });
    await page.click('#tmtcBtn');
    await page.waitForSelector('#build .grp[data-g="2"]');
    assert.equal(await page.locator('#build .grp[data-g]').count(), 3);
    assert.match(await page.textContent('#build'), /Dữ liệu mẫu/);
    // Ngân sách trống → gửi duyệt báo lỗi ngay dưới ô ngân sách, vẫn lưu được nháp
    await page.fill('#bBudget', '');
    await page.click('#dSubmit');
    await page.waitForSelector('.ferr[data-field="budget"]');
    assert.equal(await page.getAttribute('#bBudget', 'aria-invalid'), 'true');
    assert.match(await page.textContent('#dflow'), /Nháp/);
    await page.fill('#bBudget', '500000');
    await page.fill('#build .grp[data-g="1"] [data-f=url]', 'https://tmtc.example/phong-son-sua');
    await page.click('#dSubmit');
    await page.waitForSelector('#dApprove');
    const rv = await page.textContent('#review');
    for (const re of [/Tài khoản Google Ads/, /1234567890/, /500\.000/, /VND/, /Hà Nội, Hồ Chí Minh/, /07:00–19:00/, /Mục tiêu chuyển đổi/, /Cầu nâng 1 trụ/, /phong-son-sua/, /thanh lý/, /rửa xe gần đây/, /15 tiêu đề/]) assert.match(rv, re);
    await page.click('#dApprove');
    await page.waitForSelector('#dValidate');
    await page.click('#dValidate');
    await page.waitForSelector('#dCreate');
    await page.click('#dCreate');
    await page.click('.ui-dlg button[data-v="1"]');
    await page.waitForFunction(() => /Đã tạo \(TẠM DỪNG\)/.test(document.querySelector('#dflow')?.textContent || ''));
    assert.match(await page.textContent('#dflow'), /trên Google Ads/);
    assert.deepEqual(errs, []);
  });
});

test('Tạo chiến dịch còn đang chờ Google (quá 2 phút): tự đối soát KHÔNG trả về "Đã duyệt" → không tạo trùng', async () => {
  const api = mockAds();
  const S = setupAll({ api });
  const { D, clock } = S;
  const v = ready(D, STAFF, { name: 'Search – TMTC – chậm' }); await D.validate(v.id, STAFF);
  let release; const gate = new Promise((r) => { release = r; });
  const orig = api.createSearchCampaign;
  api.createSearchCampaign = async (p) => { if (!p.validateOnly) await gate; return orig(p); };
  const pending = D.create(v.id, STAFF);
  await new Promise((r) => setImmediate(r));
  clock.t += 3 * 60_000; // lệnh tạo vẫn chưa xong sau 3 phút
  await D.tick();
  assert.equal(D.get(v.id, STAFF).status, 'creating', 'không đặt lại "Đã duyệt" khi lượt tạo còn đang chạy');
  await assert.rejects(D.create(v.id, STAFF), /chờ|Đang tạo/);
  release();
  assert.equal((await pending).status, 'created');
  assert.equal(api.state.created.length, 1, 'chỉ 1 chiến dịch trên Google');
  reset(S.settings);
});
