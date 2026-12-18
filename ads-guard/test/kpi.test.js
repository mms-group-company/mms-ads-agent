import fs from 'node:fs';
// 📐 Chỉ số Digital Marketing: bảng chỉ số theo phễu, mục tiêu, cây chỉ số, cảnh báo, trang & quyền
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { makeSettings } = await import('../src/settings.js');
const { makeBusiness } = await import('../src/business.js');
const { makeKpi, METRICS, fmtValue } = await import('../src/kpi.js');
const { makeRange, vnDate } = await import('../src/range.js');
const { createServer } = await import('../src/server.js');

const D = 86400_000, NOW = Date.now();
const day = (n) => vnDate(NOW - n * D);
const startOf = (d) => Date.parse(d + 'T00:00:00+07:00');
const R30 = () => makeRange(day(29), day(0));

// Kỳ trước (ngày 30–59): 50 click, 2 khách/ngày. Kỳ này (0–29): 40 click, 1 khách/ngày. Hiển thị như nhau.
function seed(db) {
  const ad = db.prepare('INSERT INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  const ld = db.prepare("INSERT INTO leads (created_at, quality, status, contacted_at, value, won_at) VALUES (?, 'ok', ?, ?, ?, ?)");
  for (let i = 0; i < 60; i++) {
    const cur = i < 30, s = startOf(day(i)) + 60_000;
    ad.run(day(i), 'A', 'Search A', 'SEARCH', 'ENABLED', 1000, cur ? 40 : 50, 400_000, cur ? 1 : 2, 0, cur ? 2 : 0, 500_000);
    const n = cur ? 1 : 2;
    for (let k = 0; k < n; k++) {
      const won = cur && i % 5 === 2; // kỳ này: 6 đơn, chốt sau 2 ngày
      ld.run(s + k * 1000, won ? 'won' : 'contacted', s + k * 1000 + (i % 2 ? 5 : 40) * 60_000, won ? 5_000_000 : 0, won ? s + k * 1000 + 2 * D : null);
    }
  }
  db.prepare('INSERT INTO ads_is_daily VALUES (?,?,?,?,?,?,?,?)').run(day(3), 'A', 1000, 0.4, 0.35, 0.25, 0.5, 0.2);
}
function fresh() {
  const db = openDb(':memory:'), settings = makeSettings(db);
  const business = makeBusiness({ db, settings });
  return { db, settings, business };
}

test('bảng chỉ số: số liệu đúng công thức, chỉ số thiếu dữ liệu có hướng dẫn', () => {
  const { db, settings, business } = fresh();
  seed(db);
  business.saveCfg({ margin: 50, repeat: 3 });
  const k = makeKpi({ db, settings, business });
  const b = k.board(R30());
  const v = Object.fromEntries(b.items.map((x) => [x.id, x]));
  assert.equal(b.groups.length, 6);
  assert.equal(b.items.length, Object.keys(METRICS).length);
  assert.equal(v.impressions.value, 30_000);
  assert.equal(v.clicks.value, 1200);
  assert.equal(v.ctr.value, 0.04);
  assert.equal(v.leads.value, 30);
  assert.equal(v.cpl.value, 400_000);
  assert.equal(v.cvr.value, 30 / 1200);
  assert.equal(v.won.value, 6);
  assert.equal(v.revenue.value, 30_000_000);
  assert.equal(v.roas.value, 30_000_000 / 12_000_000);
  assert.equal(v.poas.value, 15_000_000 / 12_000_000);
  assert.equal(v.profit.value, 3_000_000);
  assert.equal(v.ltv.value, 5_000_000 * 3 * 0.5);
  assert.equal(v.close_rate.value, 6 / 30);
  assert.equal(v.fast_rate.value, 15 / 30, 'nửa số khách gọi trong 5 phút, nửa sau 40 phút');
  assert.equal(v.contact_rate.value, 1);
  assert.ok(Math.abs(v.cycle_days.value - 2) < 0.01);
  assert.equal(v.invalid_rate.value, 60 / 1260);
  assert.equal(v.search_is.value, 0.4);
  assert.equal(v.lost_budget.value, 0.25);
  // kỳ trước & chiều tốt/xấu
  assert.equal(v.leads.prev, 60);
  assert.equal(v.leads.change, -0.5);
  assert.equal(v.leads.better, false);
  assert.equal(v.cpl.prev, 200_000);
  assert.equal(v.cpl.better, false, 'CPL tăng là xấu');
  // ROAS hòa vốn = 1 / 50% = 2 → 2,5 đạt; lost_budget 25% > 10% → chưa đạt
  assert.equal(v.roas.target.min, 2); assert.equal(v.roas.status, 'ok');
  assert.equal(v.lost_budget.status, 'bad');
  assert.equal(v.fast_rate.status, 'bad');
  // chưa nối Search Console → không có số, có hướng dẫn
  assert.equal(v.org_position.value, null);
  assert.match(v.org_position.need, /Search Console/);
  assert.equal(v.leads.trend.length, 8);
  assert.equal(v.leads.trend[7], 7, 'tuần gần nhất 7 khách');
  assert.ok(b.score >= 0 && b.score <= 100);
  assert.ok(b.attention.some((a) => a.id === 'lost_budget'));
  assert.equal(fmtValue('pct', 0.045), '4,5%');
  assert.equal(fmtValue('min', 90), '1,5 giờ');
});

test('cây chỉ số: tách vì sao khách giảm và chi phí/khách tăng', () => {
  const { db, settings, business } = fresh();
  seed(db);
  const k = makeKpi({ db, settings, business });
  const dr = k.board(R30(), { trend: false }).drivers;
  const leads = dr.find((t) => t.target === 'leads'), cpl = dr.find((t) => t.target === 'cpl');
  assert.ok(leads.ok);
  assert.ok(Math.abs(leads.change + 0.5) < 1e-9);
  assert.equal(leads.main, 'cvr', 'tỉ lệ ra khách giảm 37,5% là nguyên nhân chính (CTR chỉ −20%)');
  assert.equal(leads.items.find((x) => x.id === 'impressions').share, 0);
  assert.match(leads.text, /giảm 50%.*tỉ lệ click → khách −38%/);
  assert.match(leads.advice, /trang đích/);
  assert.equal(cpl.good, false);
  assert.ok(Math.abs(cpl.change - 1) < 1e-9, 'CPL gấp đôi');
});

test('mục tiêu: Sếp tự đặt, mục tiêu tháng ở Kinh doanh, ghim, kiểm tra số nhập', () => {
  const { db, settings, business } = fresh();
  seed(db);
  const k = makeKpi({ db, settings, business });
  // nhập % theo phần trăm
  k.saveCfg({ target: { id: 'cvr', min: 5 } });
  assert.equal(k.cfg().targets.cvr.min, 0.05);
  let v = Object.fromEntries(k.board(R30(), { trend: false }).items.map((x) => [x.id, x]));
  assert.equal(v.cvr.status, 'bad'); assert.equal(v.cvr.target.source, 'user');
  assert.match(v.cvr.targetText, /≥ 5%/);
  // để trống → xoá mục tiêu
  k.saveCfg({ target: { id: 'cvr', min: '', max: '' } });
  assert.equal(k.cfg().targets.cvr, undefined);
  assert.throws(() => k.saveCfg({ target: { id: 'khong-co' } }), /Không có chỉ số/);
  assert.throws(() => k.saveCfg({ target: { id: 'cpl', min: -1 } }), /không âm/);
  assert.throws(() => k.saveCfg({ target: { id: 'cpl', min: 500, max: 100 } }), /nhỏ hơn/);
  // ghim: bỏ chỉ số lạ, tối đa 12
  k.saveCfg({ pinned: ['leads', 'xyz', 'roas', 'leads'] });
  assert.deepEqual(k.cfg().pinned, ['leads', 'roas']);
  k.saveCfg({ pinned: Object.keys(METRICS) });
  assert.equal(k.cfg().pinned.length, 12);
  // mục tiêu tháng (Kinh doanh) quy theo số ngày đang xem
  const ym = day(0).slice(0, 7);
  business.saveCfg({ goal: { month: ym, leads: 310, cpl: 300_000 } });
  v = Object.fromEntries(k.board(makeRange(`${ym}-01`, `${ym}-10`), { trend: false }).items.map((x) => [x.id, x]));
  const dim = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5)), 0)).getUTCDate();
  assert.equal(v.leads.target.source, 'goal');
  assert.ok(Math.abs(v.leads.target.min - 3100 / dim) < 1e-9);
  assert.equal(v.cpl.target.max, 300_000);
});

test('cảnh báo Telegram 9h sáng: chỉ báo chỉ số chưa đạt, mỗi ngày 1 lần, tắt được', async () => {
  const { db, settings, business } = fresh();
  seed(db);
  const sent = [];
  const k = makeKpi({ db, settings, business, telegram: { enabled: () => true, send: async (t) => sent.push(t) }, dashUrl: () => 'https://ag.example.vn' });
  const at = (h) => startOf(vnDate(NOW)) + h * 3600_000;
  assert.equal(await k.tick(at(7)), null, 'trước 9h chưa gửi');
  const r = await k.tick(at(10));
  assert.ok(r.sent);
  assert.match(sent[0], /Chỉ số cần chú ý/);
  assert.match(sent[0], /Khách được gọi trong 15 phút/, 'chỉ số ghim mặc định chưa đạt');
  assert.match(sent[0], /ag\.example\.vn\/kpi/);
  assert.doesNotMatch(sent[0], /Mất hiển thị do ngân sách/, 'không ghim, không tự đặt → không báo');
  assert.equal(await k.tick(at(11)), null, 'đã gửi hôm nay');
  k.saveCfg({ alert: false });
  db.exec('DELETE FROM alerts_sent');
  assert.equal(await k.tick(at(12)), null);
  assert.equal(sent.length, 1);
});

// ---------- Trang & API qua máy chủ ----------
let server, base, db, owner;
const login = async (user, password) => (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user, password }) })).headers.get('set-cookie').split(';')[0];
const call = (cookie, p, b) => fetch(base + p, b === undefined ? { headers: { cookie } } : { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(b) });
before(async () => {
  db = openDb(':memory:');
  seed(db);
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  owner = await login('admin', 'matkhau-test-1');
});
after(() => server.close());

test('trang /kpi, API, file Excel và phân quyền', async () => {
  const page = await call(owner, '/kpi');
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Chỉ số chính/);
  assert.match(html, /Vì sao tăng \/ giảm/);
  const j = await (await call(owner, `/api/kpi?from=${day(29)}&to=${day(0)}`)).json();
  assert.equal(j.items.find((x) => x.id === 'leads').value, 30);
  assert.equal(j.range.days, 30);
  assert.equal(j.compare.to, day(30));
  const g = await (await call(owner, '/api/kpi/glossary')).json();
  assert.equal(g.groups.length, 6);
  assert.ok(g.groups.every((x) => x.items.every((m) => m.what && m.formula && m.good && m.improve)));
  let r = await call(owner, '/api/kpi/settings', { target: { id: 'ctr', min: 6 } });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).settings.targets.ctr.min, 0.06);
  r = await call(owner, '/api/kpi/settings', { target: { id: 'ctr', min: 'abc' } });
  assert.equal(r.status, 400);
  const csv = await call(owner, `/api/kpi.csv?from=${day(29)}&to=${day(0)}`);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  const bytes = Buffer.from(await csv.arrayBuffer()), text = bytes.toString('utf8');
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'có BOM để Excel đọc đúng tiếng Việt');
  assert.match(text, /"Nhóm","Chỉ số","Kỳ này"/);
  assert.match(text, /"Khách tiềm năng hợp lệ","30","60","-50%"/);
  // Trang có trong menu (nav.js) — Dashboard không còn nút chuyển trang riêng
  assert.match(await (await call(owner, '/')).text(), /src="\/nav\.js/);
  assert.match(fs.readFileSync(new URL('../public/nav.js', import.meta.url), 'utf8'), /\['\/kpi', 'Chỉ số chính'/);
  // Tài khoản "Chỉ xem": xem được, không sửa được mục tiêu
  await call(owner, '/api/users', { name: 'Xem', username: 'xemkpi', role: 'viewer', clients: 'all', password: 'matkhau-xem-1', mustChange: false });
  const viewer = await login('xemkpi', 'matkhau-xem-1');
  assert.equal((await call(viewer, '/api/kpi')).status, 200);
  assert.equal((await call(viewer, '/kpi')).status, 200);
  assert.equal((await call(viewer, '/api/kpi/settings', { alert: false })).status, 403);
  const me = await (await call(viewer, '/api/me')).json();
  assert.equal(me.pages['/kpi'], true);
});

test('📝 nhật ký sửa trang qua API (chủ ghi được, tài khoản chỉ xem thì không)', async () => {
  let r = await call(owner, '/api/kpi/changes', { date: day(5), page: '/bang-gia', note: 'Rút form còn 2 ô' });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.changes[0].note, 'Rút form còn 2 ô');
  assert.ok(j.changes[0].by);
  assert.equal((await (await call(owner, '/api/kpi/changes')).json()).changes.length, 1);
  assert.equal((await call(owner, '/api/kpi/changes', { date: day(5), note: '' })).status, 400);
  const viewer = await login('xemkpi', 'matkhau-xem-1');
  assert.equal((await call(viewer, '/api/kpi/changes', { date: day(5), note: 'x' })).status, 403);
  r = await call(owner, '/api/kpi/changes/delete', { id: j.changes[0].id });
  assert.equal((await r.json()).changes.length, 0);
  const html = await (await call(owner, '/convert')).text(); // phần tối ưu website nằm ở trang Website
  assert.match(html, /Nhật ký sửa trang/);
  assert.match(html, /Tốc độ tải thật/);
});

// ---------- Nâng cấp: chỉ số mới, bất thường, chia nhỏ, so ngành, ma trận agency, cổng khách ----------
test('chỉ số mới: vị trí số 1, thị phần đối thủ, thương hiệu, khách quay lại, nghe máy, chốt theo nhóm, CPL mọi kênh', () => {
  const { db, settings, business } = fresh();
  seed(db);
  const k = makeKpi({ db, settings, business });
  // thương hiệu: Search Console + cụm từ tìm kiếm
  const gq = db.prepare('INSERT INTO gsc_query_daily VALUES (?,?,?,?,?)');
  gq.run(day(2), 'nha khoa bình minh', 10, 300, 1.2); gq.run(day(2), 'NhaKhoaBinhMinh quận 3', 2, 50, 1.5); gq.run(day(2), 'niềng răng giá rẻ', 5, 900, 8);
  const st = db.prepare('INSERT INTO search_terms_daily VALUES (?,?,?,?,?,?,?,?,?,?)');
  st.run(day(2), 'nha khoa binh minh', 'A', 'Search A', 'g', 'G', 100, 20, 400_000, 2); st.run(day(2), 'niềng răng', 'A', 'Search A', 'g', 'G', 100, 20, 1_600_000, 1);
  // đấu giá: mình 40%, 2 đối thủ 30% + 30%
  const ai = db.prepare("INSERT INTO auction_insights VALUES (?,?,'',?,?,0,0,0,0,0,0)");
  ai.run(day(40), day(10), '__me__', 0.4); ai.run(day(40), day(10), 'a.vn', 0.3); ai.run(day(40), day(10), 'b.vn', 0.3);
  // khách quay lại: 30 người, 6 người vào 2 lần
  const ses = db.prepare('INSERT INTO sessions (id, visitor_id, started_at, pageviews, webdriver, fraud_score) VALUES (?,?,?,?,0,0)');
  for (let i = 0; i < 30; i++) { ses.run('v' + i, 'u' + i, NOW - (i + 1) * 3600_000, 2); if (i < 6) ses.run('w' + i, 'u' + i, NOW - (i + 2) * 3600_000, 4); }
  // cuộc gọi: 4 cuộc, 1 nhỡ
  const ca = db.prepare('INSERT INTO calls (ext_id, started_at, duration, status) VALUES (?,?,?,?)');
  ['answered', 'answered', 'short', 'missed'].forEach((x, i) => ca.run('c' + i, NOW - (i + 1) * D, 30, x));
  // Facebook tốn thêm 3 triệu
  db.exec('CREATE TABLE IF NOT EXISTS channel_daily (date TEXT, channel TEXT, campaign TEXT, spend REAL, impressions INTEGER, clicks INTEGER, leads REAL, source TEXT)');
  db.prepare("INSERT INTO channel_daily VALUES (?, 'facebook', 'FB', 3000000, 0, 0, 0, 'csv')").run(day(3));
  assert.throws(() => k.saveCfg({ target: { id: 'brand_impr', min: -2 } }), /không âm/);
  k.saveCfg({ brand: 'Nha Khoa Bình Minh, nhakhoabinhminh, x' });
  assert.deepEqual(k.cfg().brand, ['nha khoa binh minh', 'nhakhoabinhminh'], 'bỏ dấu, bỏ từ quá ngắn');
  const v = Object.fromEntries(k.board(R30(), { trend: false }).items.map((x) => [x.id, x]));
  assert.equal(v.abs_top_is.value, 0.2);
  assert.equal(v.sov.value, 0.4);
  assert.equal(v.brand_impr.value, 350);
  assert.equal(v.brand_cost.value, 0.2);
  assert.equal(v.returning.value, 6 / 30);
  assert.equal(v.pages_per.value, (30 * 2 + 6 * 4) / 36);
  assert.equal(v.call_answer.value, 0.75);
  assert.equal(v.cohort_close.value, 6 / 30);
  assert.equal(v.blended_cpl.value, 15_000_000 / 30);
  // chưa nhập thương hiệu → hướng dẫn
  k.saveCfg({ brand: '' });
  const v2 = Object.fromEntries(k.board(R30(), { trend: false }).items.map((x) => [x.id, x]));
  assert.equal(v2.brand_impr.value, null); assert.match(v2.brand_impr.need, /tên thương hiệu/);
});

test('biến động bất thường: tuần gần nhất lệch mạnh so với 7 tuần trước', () => {
  const { db, settings, business } = fresh();
  const ad = db.prepare('INSERT INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  for (let i = 0; i < 70; i++) ad.run(day(i), 'A', 'A', 'SEARCH', 'ENABLED', 1000 + (i % 3) * 20, i < 7 ? 100 : 50 + (i % 4), 500_000, 0, 0, 0, 0);
  const k = makeKpi({ db, settings, business });
  const b = k.board(makeRange(day(6), day(0)));
  const clicks = b.items.find((x) => x.id === 'clicks'), imp = b.items.find((x) => x.id === 'impressions'), cpc = b.items.find((x) => x.id === 'cpc');
  assert.equal(clicks.signal, 'up'); assert.equal(clicks.signalBad, false);
  assert.equal(imp.signal, 'normal');
  assert.equal(cpc.signal, 'down'); assert.equal(cpc.signalBad, false, 'giá click giảm là tốt');
  assert.ok(b.unusual.some((u) => u.id === 'clicks'));
});

test('chia theo chiến dịch / thiết bị / kênh: tô màu chỗ lệch, gợi ý việc làm', () => {
  const { db, settings, business } = fresh();
  const ad = db.prepare('INSERT INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  const dev = db.prepare('INSERT INTO ads_device_daily VALUES (?,?,?,?,?,?,?,?)');
  const ld = db.prepare("INSERT INTO leads (created_at, quality, status, gclid, utm_campaign, session_id, value, won_at) VALUES (?, 'ok', ?, ?, ?, ?, ?, ?)");
  const ses = db.prepare('INSERT INTO sessions (id, gclid, device, started_at, webdriver, fraud_score) VALUES (?,?,?,?,0,0)');
  for (let i = 1; i <= 20; i++) {
    ad.run(day(i), 'R', 'Rẻ', 'SEARCH', 'ENABLED', 1000, 50, 500_000, 0, 0, 0, 0);
    ad.run(day(i), 'D', 'Đắt', 'SEARCH', 'ENABLED', 1000, 50, 500_000, 0, 0, 0, 0);
    ad.run(day(i), 'Z', 'Không ra khách', 'DISPLAY', 'ENABLED', 5000, 20, 200_000, 0, 0, 0, 0);
    dev.run(day(i), 'R', 'Rẻ', 'MOBILE', 800, 40, 400_000, 0); dev.run(day(i), 'R', 'Rẻ', 'DESKTOP', 200, 10, 100_000, 0);
  }
  db.prepare('INSERT INTO ads_is_daily VALUES (?,?,?,?,?,?,?,?)').run(day(2), 'R', 1000, 0.5, 0.1, 0.3, 0.4, 0.1);
  for (let i = 0; i < 40; i++) { const t = NOW - (i % 20 + 1) * D, g = 'g' + i; ses.run('s' + i, g, i % 4 ? 'mobile' : 'desktop', t); ld.run(t, i < 4 ? 'won' : 'new', g, i < 36 ? 'Rẻ' : 'Đắt', 's' + i, i < 4 ? 3_000_000 : 0, i < 4 ? t : null); }
  ld.run(NOW - D, 'new', null, null, null, 0, null); // khách tự nhiên
  const k = makeKpi({ db, settings, business });
  const c = k.breakdown(makeRange(day(20), day(0)), 'campaign');
  const by = Object.fromEntries(c.rows.map((r) => [r.name, r]));
  assert.equal(by['Rẻ'].leads, 36); assert.equal(by['Đắt'].leads, 4);
  assert.equal(by['Rẻ'].flags.cpl, 'good'); assert.equal(by['Đắt'].flags.cpl, 'bad'); assert.equal(by['Không ra khách'].flags.cpl, 'bad');
  assert.equal(by['Rẻ'].lost_budget, 0.3);
  assert.ok(by['Không qua Google Ads / không rõ chiến dịch'].other);
  assert.equal(c.total.leads, 41);
  assert.ok(c.notes.some((n) => /Không ra khách.*chưa ra khách nào/.test(n.text)));
  assert.ok(c.notes.some((n) => /Rẻ.*nên tăng ngân sách/.test(n.text)));
  const d = k.breakdown(makeRange(day(20), day(0)), 'device');
  const dv = Object.fromEntries(d.rows.map((r) => [r.name, r]));
  assert.equal(dv['Điện thoại'].leads, 30); assert.equal(dv['Máy tính'].leads, 10);
  assert.equal(dv['Điện thoại'].spend, 8_000_000);
  assert.throws(() => k.breakdown(R30(), 'xyz'), /không hợp lệ/);
  assert.match(k.breakdown(R30(), 'channel').note, /Chưa bật/);
});

test('so với ngành: gắn trung vị vào thẻ chỉ số', () => {
  const { db, settings, business } = fresh();
  seed(db);
  const k = makeKpi({ db, settings, business });
  const b = k.board(R30(), { trend: false, bench: { industryLabel: 'Nha khoa', metrics: { cpl: { median: 300_000, p25: 250_000, p75: 400_000, n: 4, scope: 'industry', verdict: 'bad-ish' }, ctr: { median: null } } } });
  const cpl = b.items.find((x) => x.id === 'cpl');
  assert.equal(cpl.bench.text, '300.000 ₫'); assert.equal(cpl.bench.label, 'ngành Nha khoa'); assert.equal(cpl.bench.verdict, 'bad-ish');
  assert.equal(b.items.find((x) => x.id === 'ctr').bench, undefined);
});

test('🔬 API tối ưu chuyển đổi + tab "Rơi khách ở đâu" ở trang Website', async () => {
  const r = await call(owner, `/api/kpi/cro?from=${day(29)}&to=${day(0)}`);
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.funnel.length, 4);
  assert.ok(Array.isArray(j.opportunities));
  const web = await (await call(owner, '/convert')).text();
  assert.match(web, /data-t="phan-tich">Rơi khách ở đâu/);
  assert.match(web, /id="tab-phan-tich"/);
  assert.doesNotMatch(await (await call(owner, '/kpi')).text(), /id="tab-cro"/, 'Chỉ số chính không còn phần tối ưu website');
});
