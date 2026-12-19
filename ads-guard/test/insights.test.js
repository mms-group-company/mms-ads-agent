// 59–68. Cơ hội: Google Ads × Search Console × GA4 × dữ liệu website
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { makeInsights } = await import('../src/insights.js');
const { makeRange, vnDate } = await import('../src/range.js');
const { permFor } = await import('../src/roles.js');

const D = 86400_000, NOW = Date.now();
const day = (n) => vnDate(NOW - n * D);
let server, base, db, owner, viewer;
const call = (cookie, p, body) => fetch(base + p, { method: body === undefined ? 'GET' : 'POST', redirect: 'manual', headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (cookie, p, body) => { const r = await call(cookie, p, body); return { ...(await r.json().catch(() => ({}))), code: r.status }; };
const login = async (user, password) => (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user, password }) })).headers.get('set-cookie')?.split(';')[0];
const RQ = `from=${day(28)}&to=${day(1)}`;

function seed(db) {
  const st = db.prepare('INSERT INTO search_terms_daily VALUES (?,?,?,?,?,?,?,?,?,?)');
  const gq = db.prepare('INSERT INTO gsc_query_daily VALUES (?,?,?,?,?)');
  const ad = db.prepare('INSERT INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  for (let i = 1; i <= 28; i++) {
    const d = day(i);
    // 59: từ khóa thương hiệu đứng top 1 tự nhiên nhưng vẫn trả tiền
    st.run(d, 'Nha Khoa ABC', '111', 'Search - Niềng', '901', 'Niềng răng', 300, 20, 200000, 1);
    gq.run(d, 'nha khoa abc', 40, 100, 1.2);
    // 60: có nhu cầu tự nhiên (vị trí 12) mà quảng cáo chưa phủ
    gq.run(d, 'niềng răng trong suốt', 1, 30, 12);
    // 61: quảng cáo ra chuyển đổi nhưng tự nhiên ở trang 2
    st.run(d, 'giá niềng răng mắc cài', '111', 'Search - Niềng', '901', 'Niềng răng', 100, 10, 150000, i % 7 === 0 ? 1 : 0);
    gq.run(d, 'giá niềng răng mắc cài', 0, 5, 18);
    ad.run(d, '111', 'Search - Niềng', 'SEARCH', 'ENABLED', 1000, 60, 600000, 2, 0, 0, 1e6);
    db.prepare('INSERT INTO gsc_daily VALUES (?,?,?,?,?)').run(d, 50, 400, 0.12, 5);
  }
  db.prepare('INSERT INTO ads_ad_groups VALUES (?,?,?,?,?,?)').run('901', 'Niềng răng', '111', 'Search - Niềng', 'https://abc.vn/nieng-rang', null);
  db.prepare('INSERT INTO ads_keywords VALUES (?,?,?,?)').run('901', '111', 'niềng răng', 'PHRASE');
  // Phiên từ quảng cáo: /bang-gia bỏ ngay trên điện thoại, /dich-vu ra khách
  const ss = db.prepare(`INSERT INTO sessions (id, gclid, landing_url, referrer, started_at, last_seen_at, duration_ms, max_scroll, pageviews, webdriver, fraud_score, device) VALUES (?,?,?,?,?,?,?,?,?,0,0,?)`);
  const pg = db.prepare('INSERT INTO pages (sid, pid, url) VALUES (?,?,?)');
  const gm = db.prepare('INSERT INTO gclid_map (gclid, date, campaign_id, campaign_name, keyword) VALUES (?,?,?,?,?)');
  const ld = db.prepare(`INSERT INTO leads (session_id, gclid, name, phone, created_at, quality, status) VALUES (?,?,?,?,?, 'ok', 'new')`);
  for (let i = 0; i < 40; i++) {
    const id = `b${i}`, t = NOW - (2 + (i % 20)) * D;
    ss.run(id, `g-${id}`, 'https://abc.vn/bang-gia?gclid=x', '', t, t, 4000, 10, 1, i < 34 ? 'mobile' : 'desktop');
    pg.run(id, 'p1', 'https://abc.vn/bang-gia'); gm.run(`g-${id}`, day(3), '111', 'Search - Niềng', 'niềng răng giá');
  }
  for (let i = 0; i < 30; i++) {
    const id = `d${i}`, t = NOW - (2 + (i % 20)) * D;
    ss.run(id, `g-${id}`, 'https://abc.vn/dich-vu', '', t, t, 90000, 80, 3, i % 2 ? 'mobile' : 'desktop');
    pg.run(id, 'p1', 'https://abc.vn/dich-vu'); pg.run(id, 'p2', 'https://abc.vn/bac-si'); pg.run(id, 'p3', 'https://abc.vn/lien-he');
    gm.run(`g-${id}`, day(3), '111', 'Search - Niềng', 'niềng răng');
    if (i < 8) ld.run(id, `g-${id}`, 'Khách ' + i, '0900000' + String(i).padStart(3, '0'), t + 60000);
  }
  // 68: chi phí theo thiết bị (điện thoại đắt hơn hẳn)
  const dv = db.prepare('INSERT INTO ads_device_daily VALUES (?,?,?,?,?,?,?,?)');
  dv.run(day(3), '111', 'Search - Niềng', 'mobile', 20000, 1300, 13e6, 30); dv.run(day(3), '111', 'Search - Niềng', 'desktop', 8000, 380, 3.8e6, 26);
}

before(async () => {
  db = openDb(':memory:');
  seed(db);
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  owner = await login('admin', 'matkhau-test-1');
  await json(owner, '/api/users', { name: 'Chủ DN', username: 'xem', role: 'viewer', clients: 'all', password: 'tam-thoi-123', mustChange: false });
  viewer = await login('xem', 'tam-thoi-123');
});
after(() => server.close());

test('64: Script bản 9 gửi chi phí theo thiết bị + danh sách hành động chuyển đổi', async () => {
  const s = await json(owner, '/api/settings');
  const key = /var KEY = '([^']+)'/.exec(s.adsScript.code)[1];
  assert.match(s.adsScript.code, /device_rows/);
  const r = await fetch(base + '/api/ads-script/report', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key, version: 9, rows: [],
    device_rows: [{ date: day(2), campaign_id: '111', campaign_name: 'Search - Niềng', device: 'TABLET', impressions: 100, clicks: 5, cost: 50000, conversions: 0 }],
    conv_actions: [
      { id: '1', name: 'Xem trang', status: 'ENABLED', type: 'WEBPAGE', category: 'PAGE_VIEW', primary: true, counting: 'MANY_PER_CLICK', lookback: 30, all_conv: 900, conv: 900 },
      { id: '2', name: 'Gửi form', status: 'ENABLED', type: 'WEBPAGE', category: 'SUBMIT_LEAD_FORM', primary: true, counting: 'MANY_PER_CLICK', lookback: 7, all_conv: 40, conv: 40 },
      { id: '3', name: 'GA4 generate_lead', status: 'ENABLED', type: 'GOOGLE_ANALYTICS_4_CUSTOM', category: 'SUBMIT_LEAD_FORM', primary: true, counting: 'ONE_PER_CLICK', lookback: 30, all_conv: 20, conv: 20 },
    ] }) });
  assert.equal(r.status, 200);
  assert.equal(db.prepare("SELECT device FROM ads_device_daily WHERE date = ?").get(day(2)).device, 'tablet');
  const m = await json(owner, `/api/growth/measure?${RQ}`);
  assert.equal(m.code, 200);
  assert.ok(m.conv.ready && m.conv.can);
  const titles = m.conv.issues.map((i) => i.title).join('\n');
  assert.match(titles, /"Xem trang" \(Xem trang\) đang được tính là chuyển đổi chính/);
  assert.match(titles, /"Gửi form" đang đếm "Mọi lượt"/);
  assert.match(titles, /2 hành động "Gửi biểu mẫu" cùng đặt "Chính"/);
  assert.match(titles, /chỉ tính chuyển đổi trong 7 ngày/);
  assert.ok(m.conv.issues.every((i) => i.level === 'ok' || (i.fix || []).length), 'mỗi lỗi có cách sửa');
  // 63: Google Ads đếm 56 chuyển đổi, lead thật từ quảng cáo chỉ 8 → đếm trùng
  assert.equal(m.sources.find((s) => s.key === 'leads').value, 8);
  assert.match(m.issues.map((i) => i.title).join(), /Google Ads đếm nhiều gấp/);
});

test('59/60/61: quảng cáo × SEO', async () => {
  const d = await json(owner, `/api/growth/seo?${RQ}`);
  assert.equal(d.code, 200);
  assert.ok(d.connected);
  const ov = d.overlap.items.find((x) => x.query === 'nha khoa abc');
  assert.ok(ov, 'phát hiện trả tiền cho từ khóa đứng top 1');
  assert.equal(ov.pos, 1.2);
  assert.ok(ov.saveMonthly > 3e6 && ov.saveMonthly < 4e6, String(ov.saveMonthly)); // 5.6tr × 0.6 × 30/28
  const gap = d.gaps.items.find((x) => x.query === 'niềng răng trong suốt');
  assert.ok(gap, 'phát hiện từ khóa chưa phủ');
  assert.equal(gap.adGroup.id, '901');
  assert.ok(!d.gaps.items.some((x) => x.query === 'nha khoa abc'), 'đã trả tiền thì không tính là chưa phủ');
  const idea = d.ideas.items.find((x) => x.query === 'giá niềng răng mắc cài');
  assert.ok(idea && idea.pos === 18 && /vị trí 18/.test(idea.idea));

  // Làm ngay: thêm từ khóa → hàng đợi thay đổi (chờ Script vì chưa có API)
  const r = await json(owner, '/api/growth/add-keyword', { query: gap.query, ad_group_id: '901', match: 'EXACT' });
  assert.equal(r.code, 200);
  const a = db.prepare("SELECT * FROM rule_actions WHERE kind = 'add_keyword'").get();
  assert.deepEqual(JSON.parse(a.params), { ad_group_id: '901', text: 'niềng răng trong suốt', match_type: 'EXACT' });
  assert.equal(a.status, 'approved');
  const again = await json(owner, '/api/growth/add-keyword', { query: gap.query, ad_group_id: '901', match: 'EXACT' });
  assert.equal(again.code, 200);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM rule_actions WHERE kind = 'add_keyword'").get().n, 1, 'không thêm trùng');

  // Hạ thầu & đo
  const w = await json(owner, '/api/growth/watch', { query: 'Nha Khoa ABC' });
  assert.equal(w.watch.query, 'nha khoa abc');
  assert.equal(w.watch.before.paid, 20);
  assert.equal(w.watch.before.org, 40);
  assert.equal(w.watch.verdict, 'measuring');
  const d2 = await json(owner, `/api/growth/seo?${RQ}`);
  assert.ok(d2.overlap.items.find((x) => x.query === 'nha khoa abc').watching);
  assert.equal(d2.watch.length, 1);
  await json(owner, '/api/growth/unwatch', { query: 'nha khoa abc' });
  assert.equal((await json(owner, `/api/growth/seo?${RQ}`)).watch.length, 0);
});

test('59: kết luận trước / sau khi hạ thầu', () => {
  const t = openDb(':memory:');
  const ins = makeInsights({ db: t, settings: { get: () => '' } });
  const T0 = Date.parse('2026-11-01T05:00:00Z');
  for (let i = -16; i <= 20; i++) { // mốc trước: ngày −16 … −3
    const d = vnDate(T0 + i * D), after = i >= 0;
    t.prepare('INSERT INTO search_terms_daily VALUES (?,?,?,?,?,?,?,?,?,?)').run(d, 'nha khoa abc', '1', 'C', '2', 'G', 100, after ? 4 : 20, after ? 40000 : 200000, 0);
    t.prepare('INSERT INTO gsc_query_daily VALUES (?,?,?,?,?)').run(d, 'nha khoa abc', after ? 54 : 40, 100, 1.1);
  }
  ins.watch('nha khoa abc', 'Lan', T0);
  let w = ins.watchList(T0 + 5 * D)[0];
  assert.equal(w.verdict, 'measuring');
  w = ins.watchList(T0 + 16 * D)[0];
  assert.equal(w.verdict, 'good', w.text);
  assert.ok(w.saved > 4e6, String(w.saved)); // (200k − 40k) × 30
  assert.match(w.text, /nên giữ mức thầu mới/);
  // Tổng click giảm mạnh → khuyên trả lại thầu cũ
  t.prepare('UPDATE gsc_query_daily SET clicks = 30 WHERE date >= ?').run(vnDate(T0));
  assert.equal(ins.watchList(T0 + 16 * D)[0].verdict, 'bad');
});

test('62/65: trang đích + hành trình', async () => {
  const lp = await json(owner, `/api/growth/landing?${RQ}&by=page`);
  const bad = lp.items.find((x) => x.key === '/bang-gia'), good = lp.items.find((x) => x.key === '/dich-vu');
  assert.equal(bad.sessions, 40);
  assert.equal(bad.quickRate, 1);
  assert.ok(bad.flags.some((f) => f.level === 'bad' && /bỏ trang ngay/.test(f.text)));
  assert.equal(good.leads, 8);
  assert.equal(good.flags.length, 0);
  const byKw = await json(owner, `/api/growth/landing?${RQ}&by=keyword`);
  assert.ok(byKw.items.some((x) => x.key === 'niềng răng giá'));
  const j = await json(owner, `/api/growth/journey?${RQ}`);
  assert.equal(j.converted, 8);
  assert.equal(j.paths[0].path, '/dich-vu → /bac-si → /lien-he');
  assert.equal(j.avgPagesBefore, 3);
  assert.equal(j.exits[0].page, '/bang-gia');
  assert.ok(!JSON.stringify(j).includes('0900000'), 'không lộ số điện thoại');
});

test('67/68: phễu một màn hình + thiết bị', async () => {
  const f = await json(owner, `/api/growth/funnel?${RQ}&cmp=prev`);
  assert.deepEqual(f.steps.map((s) => s.key), ['impr', 'clicks', 'visits', 'leads', 'won']);
  assert.equal(f.steps[1].ads, 28 * 60);
  assert.equal(f.steps[1].org, 28 * 50);
  assert.equal(f.steps[2].ads, 70);
  assert.equal(f.steps[3].ads, 8);
  assert.equal(Math.round(f.steps[3].costPer), Math.round(28 * 600000 / 8));
  assert.equal(f.prevCost, 0);
  assert.match(f.notes.map((n) => n.text).join(), /click quảng cáo vào tới trang/);
  const mob = f.devices.items.find((x) => x.key === 'mobile'), desk = f.devices.items.find((x) => x.key === 'desktop');
  assert.equal(mob.label, 'Điện thoại');
  assert.equal(mob.visits, 49); assert.equal(desk.visits, 21);
  assert.equal(mob.leads, 4); assert.equal(desk.leads, 4);
  assert.match(f.devices.notes.map((n) => n.text).join('\n'), /Chi phí mỗi khách trên điện thoại .* cao gấp/);
  assert.ok(f.campaigns.items.some((x) => x.key === 'Search - Niềng' && x.leads === 8));
});

test('66: trang Cơ hội — xếp hạng, giao việc, bỏ qua, quyền', async () => {
  const o = await json(owner, `/api/growth/opportunities?${RQ}`);
  assert.equal(o.code, 200);
  const kinds = new Set(o.items.map((x) => x.kind));
  for (const k of ['measure', 'conv', 'overlap', 'landing', 'device', 'seo']) assert.ok(kinds.has(k), 'thiếu ' + k);
  assert.ok(['measure', 'conv'].includes(o.items[0].kind), 'lỗi đo lường đứng đầu');
  assert.ok(o.total > 0);
  const ov = o.items.find((x) => x.kind === 'overlap');
  assert.deepEqual(ov.actions, ['watch', 'task', 'dismiss']);
  assert.equal(o.items.find((x) => x.kind === 'gap'), undefined, 'từ khóa đã thêm không hiện lại');

  // Giao việc
  const lp = o.items.find((x) => x.kind === 'landing');
  const t = await json(owner, '/api/growth/task', { key: lp.key, title: lp.title, detail: lp.detail, tab: 'trang-dich', priority: 'cao' });
  assert.equal(t.code, 200);
  assert.equal(t.task.link, '/convert#trang-dich');
  assert.equal(db.prepare('SELECT status FROM insight_state WHERE key = ?').get(lp.key).status, 'doing');
  // Bỏ qua → ẩn
  await json(owner, '/api/growth/state', { key: ov.key, status: 'dismissed' });
  const o2 = await json(owner, `/api/growth/opportunities?${RQ}`);
  assert.ok(!o2.items.some((x) => x.key === ov.key));
  assert.equal(o2.items.find((x) => x.key === lp.key).state, 'doing');
  assert.equal((await json(owner, '/api/growth/state', { key: 'x', status: 'xoa' })).code, 400);

  // Người chỉ xem: xem được, không sửa được
  assert.equal((await json(viewer, `/api/growth/opportunities?${RQ}`)).code, 200);
  assert.equal((await json(viewer, '/api/growth/watch', { query: 'nha khoa abc' })).code, 403);
  assert.equal((await json(viewer, '/api/growth/task', { title: 'x' })).code, 403);
  assert.equal(permFor('GET', '/growth'), 'optimize.view');
  assert.equal(permFor('POST', '/api/growth/add-keyword'), 'ads.edit');
  const page = await call(owner, '/growth');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Cơ hội tăng trưởng đã được chia/);
  assert.equal((await json(owner, '/api/growth/khong-co')).code, 404);
});

test('66: Thứ Hai 9h gửi Telegram 5 cơ hội lớn nhất, mỗi tuần 1 lần', async () => {
  const sent = [];
  const ins = makeInsights({ db, settings: { get: () => '' }, telegram: { enabled: () => true, send: async (t) => sent.push(t) } });
  const mon = Date.parse('2026-11-30T02:30:00Z'); // Thứ Hai 9h30 giờ VN
  assert.equal(await ins.weekly(mon - 2 * 3600_000), false, 'trước 9h chưa gửi');
  assert.equal(await ins.weekly(mon + D), false, 'thứ Ba không gửi');
  // dữ liệu nằm quanh "hôm nay" thật → dùng mốc thứ Hai gần nhất sau NOW
  let m = NOW; while (new Date(m + 7 * 3600_000).getUTCDay() !== 1) m += D;
  m = Date.parse(vnDate(m) + 'T02:30:00Z');
  assert.equal(await ins.weekly(m, 'https://ag.vn/growth'), true);
  assert.equal(await ins.weekly(m + 3600_000), false, 'không gửi trùng');
  assert.equal(sent.length, 1);
  assert.match(sent[0], /Cơ hội tối ưu tuần này/);
  assert.match(sent[0], /^1\. /m);
  assert.match(sent[0], /ag\.vn\/growth/);
  void makeRange;
});
