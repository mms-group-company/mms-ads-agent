// Dữ liệu sâu Google Ads: giờ & thứ do Google báo, tuổi & giới tính, vị trí thật ngoài vùng, cuộc gọi, mục tiêu đặt giá thầu, giả lập ngân sách.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { syncDeep, deepDue, makeDeepAds, saveSegments } = await import('../src/deepads.js');
const { createServer } = await import('../src/server.js');
const { uiRun } = await import('./ui.js');

const R = { from: '2026-12-01', to: '2026-12-07' };
const row = (date, dim, key, cost, conv, cid = '1') => ({ date, campaign_id: cid, campaign_name: 'Chiến dịch ' + cid, dim, key, impressions: 100, clicks: 10, cost, conversions: conv, conv_value: 0 });
// Giả google.js: đủ các hàm syncDeep gọi
function fakeG() {
  const hours = [];
  for (let d = 1; d <= 7; d++) {
    const date = `2026-12-0${d}`;
    hours.push(row(date, 'hour', '9', 200000, 2), row(date, 'hour', '10', 100000, 2), row(date, 'hour', '22', 150000, 0));
  }
  return {
    fetchAdsHourly: async () => hours,
    fetchAdsDemographics: async () => [row('2026-12-02', 'age', '25–34', 1000000, 10), row('2026-12-02', 'age', '65+', 600000, 0), row('2026-12-02', 'gender', 'Nam', 900000, 6), row('2026-12-02', 'gender', 'Nữ', 700000, 4)],
    fetchAdsUserLocations: async () => [row('2026-12-03', 'loc_in', 'Hồ Chí Minh', 800000, 8), row('2026-12-03', 'loc_out', 'Hà Nội', 200000, 0)],
    fetchAdsCalls: async () => [
      { id: 'a', started: '2026-12-02 09:10:00', ended: '2026-12-02 09:12:00', duration: 120, status: 'RECEIVED', type: 'HIGH_END_MOBILE_SEARCH', area: '28', display: 'AD', campaign_id: '1', campaign_name: 'Chiến dịch 1' },
      { id: 'b', started: '2026-12-02 12:05:00', ended: '', duration: 0, status: 'MISSED', type: 'HIGH_END_MOBILE_SEARCH', area: '', display: 'AD', campaign_id: '1', campaign_name: 'Chiến dịch 1' },
      { id: 'c', started: '2026-12-03 12:30:00', ended: '', duration: 20, status: 'RECEIVED', type: 'MANUALLY_DIALED', area: '24', display: 'LANDING_PAGE', campaign_id: '1', campaign_name: 'Chiến dịch 1' },
    ],
    fetchConversionGoals: async () => ({ account: [{ category: 'SUBMIT_LEAD_FORM', origin: 'WEBSITE', biddable: true }, { category: 'GET_DIRECTIONS', origin: 'GOOGLE_HOSTED', biddable: true }, { category: 'PAGE_VIEW', origin: 'WEBSITE', biddable: false }],
      campaigns: [{ campaign_id: '1', campaign_name: 'Chiến dịch 1', category: 'SUBMIT_LEAD_FORM', origin: 'WEBSITE', biddable: true },
        { campaign_id: '2', campaign_name: 'Chiến dịch 2', category: 'OUTBOUND_CLICK', origin: 'WEBSITE', biddable: true },
        { campaign_id: '2', campaign_name: 'Chiến dịch 2', category: 'MESSAGE_LEAD', origin: 'WEBSITE', biddable: true }] }),
    fetchCampaignSimulations: async () => [{ campaign_id: '1', type: 'BUDGET', method: 'UNIFORM', start: '2026-11-30', end: '2026-12-06',
      points: [{ budget: 500000, cost: 3000000, clicks: 300, impressions: 3000, conversions: 30, conv_value: 0 }, { budget: 1000000, cost: 5000000, clicks: 450, impressions: 4500, conversions: 40, conv_value: 0 },
        { budget: 300000, cost: 2000000, clicks: 200, impressions: 2000, conversions: 22, conv_value: 0 }] }],
  };
}

test('syncDeep lưu đủ 6 phần; 1 phần lỗi không chặn phần khác; chạy tối đa 1 lần / 6 giờ', async () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, status, impressions, clicks, cost, conversions, conv_value, invalid_clicks, budget) VALUES ('2026-12-07', '1', 'Chiến dịch 1', 'SEARCH', 'ENABLED', 100, 10, 500000, 5, 0, 0, 500000)").run();
  assert.equal(deepDue(db), true);
  const G = { ...fakeG(), fetchAdsCalls: async () => { throw new Error('Báo cáo cuộc gọi chưa bật'); } };
  const msg = await syncDeep(db, G, R.from, R.to);
  assert.match(msg, /giờ: 21/); assert.match(msg, /LỖI cuộc gọi: Báo cáo cuộc gọi chưa bật/);
  assert.equal(deepDue(db), false, 'vừa chạy → chờ 6 giờ');
  assert.equal(deepDue(db, Date.now() + 6 * 3600_000 + 1), true);
  await syncDeep(db, fakeG(), R.from, R.to);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ads_calls').get().n, 3);
  // Đồng bộ lại cùng khoảng ngày: thay, không cộng dồn
  await syncDeep(db, fakeG(), R.from, R.to);
  assert.equal(db.prepare("SELECT SUM(cost) c FROM ads_seg_daily WHERE dim = 'hour'").get().c, 7 * 450000);
});

test('báo cáo: giờ tiêu tiền không ra chuyển đổi, nhóm tuổi kém, ngoài vùng nhắm, cuộc gọi nhỡ, mục tiêu nhẹ, giả lập ngân sách', async () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, status, impressions, clicks, cost, conversions, conv_value, invalid_clicks, budget) VALUES ('2026-12-07', '1', 'Chiến dịch 1', 'SEARCH', 'ENABLED', 100, 10, 500000, 5, 0, 0, 500000)").run();
  await syncDeep(db, fakeG(), R.from, R.to);
  const D = makeDeepAds(db);
  const H = D.hours(R);
  assert.equal(H.hours.length, 24);
  assert.equal(H.hours[22].cost, 7 * 150000); assert.equal(H.hours[22].conv, 0);
  assert.ok(H.notes.some((n) => /22h/.test(n.text) && /không ghi nhận chuyển đổi/.test(n.text)));
  assert.ok(H.notes.some((n) => n.level === 'ok' && /10h/.test(n.text)), '10h: CPA 50.000 so với TB 75.000 → tốt');
  assert.equal(H.weekdays.length, 7); assert.equal(H.weekdays[0].label, 'Thứ 2');
  assert.equal(H.grid[2][9].conv, 2, '2026-12-01 là thứ 3');
  const Dm = D.demographics(R);
  assert.equal(Dm.age.find((x) => x.key === '65+').flag, 'bad');
  assert.ok(Dm.notes.some((n) => /65\+/.test(n.text) && /chưa có chuyển đổi/.test(n.text)));
  const L = D.locations(R);
  assert.equal(L.outside[0].key, 'Hà Nội'); assert.equal(Math.round(L.outsideShare * 100), 20);
  assert.equal(L.notes[0].level, 'bad');
  const C = D.calls(R);
  assert.equal(C.total, 3); assert.equal(C.missed, 1); assert.equal(C.long, 1); assert.equal(C.avgSec, 70);
  assert.equal(C.byHour[12].total, 2); assert.equal(C.byHour[12].missed, 1);
  assert.ok(C.notes.some((n) => /1\/3 cuộc gọi bị NHỠ/.test(n.text) && /12h/.test(n.text)));
  const Gl = D.goals();
  assert.equal(Gl.account.find((x) => x.category === 'GET_DIRECTIONS').weak, true);
  assert.equal(Gl.notes.length, 2, 'chỉ cảnh báo mục tiêu nhẹ ĐANG dùng đặt giá thầu'); assert.match(Gl.notes[0].text, /Chỉ đường/);
  assert.match(Gl.notes[1].text, /1 chiến dịch tự đặt giá thầu theo "Bấm ra ngoài".*Chiến dịch 2/, 'mục tiêu nhẹ ở cấp chiến dịch cũng bị cảnh báo');
  assert.equal(Gl.campaigns[0].goals[0].label, 'Gửi form');
  assert.equal(Gl.campaigns[0].custom.length, 0, 'chiến dịch 1 theo đúng mục tiêu tài khoản');
  assert.deepEqual(Gl.campaigns[1].custom.map((x) => x.label), ['Bấm ra ngoài', 'Nhắn tin']);
  const S = D.simulations().list[0];
  assert.equal(S.current_budget, 500000); assert.deepEqual(S.points.map((p) => p.budget), [300000, 500000, 1000000]);
  const up = S.points[2];
  assert.equal(up.extra_conv, 10); assert.equal(up.marginal_cpa, 200000, 'thêm 2 triệu được thêm 10 chuyển đổi');
  assert.equal(S.points[1].base, true);
});

test('thứ trong tuần: ngày CPA cao / thấp hơn trung bình được ghi chú', () => {
  const db = openDb(':memory:'), D = makeDeepAds(db);
  const rows = [];
  // 2026-12-01 là thứ 3 … 2026-12-07 là thứ 2. Chủ nhật (06) CPA 200k, thứ 3 (01) CPA 50k, các ngày khác 100k
  for (let d = 1; d <= 7; d++) {
    const date = `2026-12-0${d}`, conv = d === 6 ? 5 : d === 1 ? 20 : 10;
    rows.push(row(date, 'hour', '9', 1000000, conv));
  }
  saveSegments(db, rows, [['hour', R.from, R.to]]);
  const H = D.hours(R);
  assert.ok(H.notes.some((n) => n.level === 'warn' && /Chủ nhật \(200\.000 ₫\)/.test(n.text)), JSON.stringify(H.notes));
  assert.ok(H.notes.some((n) => n.level === 'ok' && /Thứ 3 \(50\.000 ₫\)/.test(n.text)));
  assert.ok(!H.notes.some((n) => /Thứ 4/.test(n.text)));
});

test('giả lập: loại theo điểm, mốc theo chi phí thật khi là CPA mục tiêu, bỏ chiến dịch không thuộc dự án', async () => {
  const db = openDb(':memory:');
  for (let d = 1; d <= 7; d++) db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, status, impressions, clicks, cost, conversions, conv_value, invalid_clicks, budget) VALUES (?, '1', 'Chiến dịch 1', 'SEARCH', 'ENABLED', 100, 10, 400000, 5, 0, 0, 500000)").run(`2026-12-0${d}`);
  const { saveSims } = await import('../src/deepads.js');
  saveSims(db, [
    { campaign_id: '1', type: 'TARGET_CPA', start: '2026-12-01', end: '2026-12-07', points: [
      { budget: 300000, target_cpa: 50000, cost: 1500000, conversions: 30 }, { budget: 450000, target_cpa: 80000, cost: 2900000, conversions: 36 }, { budget: 700000, target_cpa: 150000, cost: 4500000, conversions: 40 }] },
    { campaign_id: '1', type: 'TARGET_CPA', start: '2026-12-01', end: '2026-12-07', points: [{ budget: 400000, target_cpa: null, cost: 2500000, conversions: 33 }, { budget: 600000, target_cpa: null, cost: 3500000, conversions: 38 }] },
    { campaign_id: '99', type: 'BUDGET', start: '2026-12-01', end: '2026-12-07', points: [{ budget: 1, target_cpa: null, cost: 1, conversions: 1 }] },
  ]);
  const L = makeDeepAds(db).simulations().list;
  assert.equal(L.length, 2, 'chiến dịch 99 không có trong dự án → bỏ');
  assert.equal(L[0].type, 'TARGET_CPA'); assert.equal(L[1].type, 'BUDGET', 'điểm không có CPA mục tiêu → giả lập ngân sách');
  assert.equal(L[0].real_cost, 2800000);
  assert.equal(L[0].points.find((p) => p.base).target_cpa, 80000, 'mốc = điểm có chi phí gần 2,8 triệu thật');
  assert.equal(L[0].points[2].marginal_cpa, 400000, 'thêm 1,6 triệu được thêm 4 chuyển đổi');
  assert.equal(L[1].current_budget, 500000); assert.equal(L[1].points.find((p) => p.base).budget, 400000);
});

test('không có dữ liệu → null (giao diện hiện hướng dẫn kết nối)', () => {
  const db = openDb(':memory:'), D = makeDeepAds(db);
  assert.equal(D.hours(R), null); assert.equal(D.demographics(R), null); assert.equal(D.locations(R), null);
  assert.equal(D.calls(R), null); assert.equal(D.goals(), null); assert.equal(D.simulations(), null);
  assert.equal(saveSegments(db, [{ date: 'x', campaign_id: '1', dim: 'hour', key: '1' }], []), 0, 'bỏ dòng sai ngày');
});

let server, base, cookie, db;
before(async () => {
  db = openDb(':memory:');
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => server.close());

test('[route + UI] Số liệu chi tiết: tab Giờ & thứ (Google), Tuổi & giới tính, Cuộc gọi, Khu vực ngoài vùng; Đo lường: mục tiêu; Ngân sách: giả lập', async (t) => {
  // Dữ liệu trong khoảng mặc định (30 ngày gần nhất tính cả hôm nay)
  const vn = (n) => new Date(Date.now() + 7 * 3600_000 - n * 86400_000).toISOString().slice(0, 10);
  const G = fakeG(), shift = (rows) => rows.map((r) => ({ ...r, date: vn(Number(r.date.slice(8)) + 1) }));
  const g2 = { ...G, fetchAdsHourly: async () => shift(await G.fetchAdsHourly()), fetchAdsDemographics: async () => shift(await G.fetchAdsDemographics()), fetchAdsUserLocations: async () => shift(await G.fetchAdsUserLocations()),
    fetchAdsCalls: async () => (await G.fetchAdsCalls()).map((c) => ({ ...c, started: vn(2) + c.started.slice(10) })) };
  db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, status, impressions, clicks, cost, conversions, conv_value, invalid_clicks, budget) VALUES (?, '1', 'Chiến dịch 1', 'SEARCH', 'ENABLED', 100, 10, 500000, 5, 0, 0, 500000)").run(vn(1));
  await syncDeep(db, g2, vn(10), vn(0));
  const H = { cookie };
  assert.equal((await (await fetch(base + '/api/ads/deep/goals', { headers: H })).json()).goals.account.length, 3);
  assert.equal((await (await fetch(base + '/api/ads/deep/sims', { headers: H })).json()).sims.list.length, 1);
  const A = await (await fetch(base + '/api/analytics', { headers: H })).json();
  assert.ok(A.ads.hours && A.ads.demo && A.ads.loc && A.ads.calls.total === 3);
  await uiRun(t, async (newPage) => {
    const p = await newPage({ viewport: { width: 1280, height: 900 } });
    await p.context().addCookies([{ name: cookie.split('=')[0], value: cookie.split('=').slice(1).join('='), url: base }]);
    const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(base + '/analytics#thoi-gian'); await p.waitForSelector('#body h3');
    assert.match(await p.textContent('#body'), /Giờ trong ngày — số thật từ Google Ads/);
    assert.match(await p.textContent('#body'), /22h/);
    await p.click('#tabs [data-t="doi-tuong"]'); await p.waitForSelector('#body .badge.b-red');
    assert.match(await p.textContent('#body'), /65\+/);
    await p.click('#tabs [data-t="cuoc-goi"]'); await p.waitForSelector('#body .kpis');
    assert.match(await p.textContent('#body'), /bị NHỠ/);
    await p.click('#tabs [data-t="khu-vuc"]'); await p.waitForSelector('#body h3');
    assert.match(await p.textContent('#body'), /Ngoài vùng nhắm/); assert.match(await p.textContent('#body'), /Hà Nội/);
    await p.goto(base + '/measure#doi-chieu'); await p.waitForSelector('#goalPart table');
    assert.match(await p.textContent('#goalPart'), /Chỉ đường/);
    await p.goto(base + '/optimize#ngan-sach'); await p.waitForSelector('#simPart table');
    assert.match(await p.textContent('#simPart'), /hiện tại/);
    assert.deepEqual(errs, []);
  });
});
