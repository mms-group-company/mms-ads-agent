// 📊 Phân tích chỉ số: CPA, CPC, CPM, CTR, thiết bị, trình duyệt, giờ, từ khóa, cụm từ, trang đích, ý tưởng tối ưu
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { makeAnalytics, parseAgent, derive, negMatcher, kwMatcher } = await import('../src/analytics.js');
const { queueNegatives } = await import('../src/terms.js');
const { makeRange, vnDate } = await import('../src/range.js');
const { createServer } = await import('../src/server.js');

const DAY = 86400_000, H = 3600_000;
const at = (ymd, hour) => Date.parse(`${ymd}T${String(hour).padStart(2, '0')}:10:00+07:00`);
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Zalo iOS/600';
const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

test('Nhận diện trình duyệt / hệ điều hành và công thức chỉ số', () => {
  assert.deepEqual(parseAgent(IPHONE), { browser: 'Zalo (trong app)', os: 'iOS' });
  assert.deepEqual(parseAgent(WIN), { browser: 'Chrome', os: 'Windows' });
  assert.equal(parseAgent('Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) coc_coc_browser/120 Mobile Safari/537.36').browser, 'Cốc Cốc');
  assert.equal(parseAgent('Mozilla/5.0 (Linux; Android 13; SM) [FBAN/FB4A;FBAV/450.0]').browser, 'Facebook / Instagram (trong app)');
  assert.equal(parseAgent('').browser, 'Không rõ');
  const x = derive({ impressions: 2000, clicks: 100, cost: 1_000_000, conv: 4, leads: 5 });
  assert.equal(x.ctr, 0.05); assert.equal(x.cpc, 10_000); assert.equal(x.cpm, 500_000); assert.equal(x.cvr, 0.04); assert.equal(x.cpa, 250_000); assert.equal(x.cpl, 200_000);
});

function seed(db, now) {
  const d1 = vnDate(now - 2 * DAY), d2 = vnDate(now - 3 * DAY), old = vnDate(now - 40 * DAY);
  const ad = db.prepare('INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, impressions, clicks, cost, conversions, conv_value, invalid_clicks) VALUES (?,?,?,?,?,?,?,?,?,?)');
  ad.run(d1, '1', 'Search Niềng răng', 'SEARCH', 2000, 100, 2_000_000, 4, 0, 5);
  ad.run(d2, '1', 'Search Niềng răng', 'SEARCH', 2000, 100, 2_000_000, 4, 0, 5);
  ad.run(old, '1', 'Search Niềng răng', 'SEARCH', 2000, 100, 1_000_000, 8, 0, 0); // kỳ trước: CPA rẻ hơn nhiều
  const dv = db.prepare('INSERT INTO ads_device_daily (date, campaign_id, campaign_name, device, impressions, clicks, cost, conversions) VALUES (?,?,?,?,?,?,?,?)');
  dv.run(d1, '1', 'x', 'MOBILE', 1500, 80, 1_000_000, 4); dv.run(d1, '1', 'x', 'DESKTOP', 500, 20, 1_000_000, 0);
  const st = db.prepare('INSERT INTO search_terms_daily (date, term, campaign_id, campaign_name, ad_group_id, ad_group_name, impressions, clicks, cost, conversions) VALUES (?,?,?,?,?,?,?,?,?,?)');
  st.run(d1, 'niềng răng giá rẻ', '1', 'x', 'g', 'G', 300, 30, 900_000, 0);
  st.run(d1, 'niềng răng mắc cài sứ', '1', 'x', 'g', 'G', 300, 30, 300_000, 3);
  db.exec(`CREATE TABLE IF NOT EXISTS qs_daily (date TEXT, campaign_id TEXT, campaign_name TEXT, ad_group_id TEXT, ad_group_name TEXT, criterion_id TEXT,
      keyword TEXT, match_type TEXT, qs INTEGER, ctr INTEGER, rel INTEGER, lp INTEGER, impressions INTEGER, clicks INTEGER, cost REAL, conversions REAL, PRIMARY KEY (date, ad_group_id, criterion_id))`);
  db.prepare("INSERT INTO qs_daily VALUES (?, '1', 'Search Niềng răng', 'g', 'G', 'k1', 'niềng răng', 'PHRASE', 3, 1, 2, 2, 3000, 150, 3000000, 0)").run(d1);
  // Website: 30 lượt vào từ quảng cáo — 20 iPhone (Zalo) lúc 9h có 4 chuyển đổi, 10 Windows lúc 23h không chuyển đổi
  const ss = db.prepare('INSERT INTO sessions (id, gclid, started_at, device, user_agent, landing_url, fraud_score, duration_ms) VALUES (?,?,?,?,?,?,?,?)');
  const gm = db.prepare('INSERT INTO gclid_map (gclid, date, campaign_id, campaign_name, keyword, match_type) VALUES (?,?,?,?,?,?)');
  for (let i = 0; i < 30; i++) {
    const mob = i < 20, t = at(i % 2 ? d1 : d2, mob ? 9 : 23);
    ss.run('s' + i, 'G' + i, t, mob ? 'mobile' : 'desktop', mob ? IPHONE : WIN, mob ? 'https://nhakhoa.vn/nieng-rang?gclid=x' : 'https://nhakhoa.vn/', 0, 30_000);
    gm.run('G' + i, vnDate(t), '1', 'Search Niềng răng', 'niềng răng', 'PHRASE');
  }
  const cv = db.prepare("INSERT INTO conversions (session_id, gclid, name, created_at, suspicious) VALUES (?,?,'form',?,0)");
  for (let i = 0; i < 4; i++) cv.run('s' + i, 'G' + i, at(i % 2 ? d1 : d2, 9) + 5 * 60_000);
  db.prepare("INSERT INTO conversions (session_id, gclid, name, created_at, suspicious) VALUES ('s25','G25','form',?,1)").run(at(d1, 23)); // đáng ngờ → bỏ
  const ld = db.prepare("INSERT INTO leads (name, phone, session_id, gclid, created_at, quality, status) VALUES (?,?,?,?,?,'ok','new')");
  for (let i = 0; i < 3; i++) ld.run('K' + i, '0900' + i, 's' + i, 'G' + i, at(i % 2 ? d1 : d2, 9) + 6 * 60_000);
  db.prepare("INSERT INTO ads_geo (campaign_id, campaign_name, geo_id, geo_name, geo_type, impressions, clicks, cost, conversions) VALUES ('1','x','g1','Hà Nội','City',1000,50,800000,3)").run();
}

test('Báo cáo: tổng + so kỳ trước, chiến dịch, thiết bị, trình duyệt, giờ, thứ, từ khóa, cụm từ, trang đích, khu vực, ý tưởng', () => {
  const db = openDb(':memory:'), now = Date.now(); seed(db, now);
  const R = makeRange(vnDate(now - 6 * DAY), vnDate(now)), D = makeAnalytics(db).report(R);
  const T = D.totals;
  assert.equal(T.cost, 4_000_000); assert.equal(T.clicks, 200); assert.equal(T.impressions, 4000);
  assert.equal(T.cpc, 20_000); assert.equal(T.cpm, 1_000_000); assert.equal(T.ctr, 0.05); assert.equal(T.cpa, 500_000);
  assert.equal(T.sessions, 30); assert.equal(T.webConv, 4, 'bỏ chuyển đổi đáng ngờ'); assert.equal(T.leads, 3);
  assert.ok(D.prev && D.prev.cost === 0, 'kỳ trước liền kề không có số liệu');
  assert.equal(D.daily.length, 7);
  assert.equal(D.campaigns[0].sessions, 30); assert.equal(D.campaigns[0].webConv, 4); assert.equal(D.campaigns[0].leads, 3);
  const mob = D.devices.find((d) => d.device === 'mobile'), desk = D.devices.find((d) => d.device === 'desktop');
  assert.equal(mob.cpa, 250_000); assert.equal(mob.sessions, 20); assert.equal(mob.webConv, 4); assert.equal(desk.conv, 0);
  assert.equal(D.agents.browsers[0].name, 'Zalo (trong app)'); assert.equal(D.agents.browsers[0].webConv, 4);
  assert.equal(D.agents.os.find((o) => o.name === 'Windows').sessions, 10);
  assert.equal(D.hours[9].sessions, 20); assert.equal(D.hours[9].webConv, 4); assert.equal(D.hours[23].webConv, 0);
  assert.ok(Math.abs(D.hours.reduce((a, h) => a + h.estCost, 0) - 4_000_000) < 1, 'chia hết chi phí ngày theo giờ');
  assert.ok(D.hours[23].estCost > 1_000_000);
  assert.equal(D.weekdays.length, 7); assert.equal(D.weekdays.reduce((a, w) => a + w.cost, 0), 4_000_000);
  assert.equal(D.grid.conv.flat().reduce((a, b) => a + b, 0), 4);
  const k = D.keywords.find((x) => x.keyword === 'niềng răng'); assert.equal(k.cost, 3_000_000); assert.equal(k.sessions, 30); assert.equal(k.webConv, 4); assert.equal(k.qs, 3);
  assert.equal(D.terms[0].term, 'niềng răng giá rẻ');
  assert.equal(D.landing.find((p) => p.page === 'nhakhoa.vn/nieng-rang').webConv, 4);
  assert.equal(D.geo[0].name, 'Hà Nội');
  const has = (area, re) => D.ideas.some((x) => x.area === area && re.test(x.title));
  assert.ok(has('Thiết bị', /Máy tính: chi .* chưa có chuyển đổi/));
  assert.ok(has('Thời gian', /23h/));
  assert.ok(has('Cụm từ tìm kiếm', /không ra chuyển đổi/));
  assert.ok(has('Cụm từ tìm kiếm', /CPA rẻ/));
  assert.ok(has('Từ khóa', /Điểm chất lượng ≤ 4/));
  assert.ok(has('Trình duyệt', /trong app/));
  // So cùng khoảng 40 ngày trước → CPA tăng
  const R2 = makeRange(vnDate(now - 41 * DAY), vnDate(now)), D2 = makeAnalytics(db).report(R2, { cmp: null });
  assert.equal(D2.prev, null);
  const csv = makeAnalytics(db).csv(R, 'devices'); assert.match(csv, /"Thiết bị","Hiển thị","Click"/); assert.match(csv, /Di động/);
});

test('API /api/analytics: quyền, trang, CSV', async () => {
  const db = openDb(':memory:'); seed(db, Date.now());
  const server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const cookie = (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) })).headers.get('set-cookie').split(';')[0];
    assert.equal((await fetch(base + '/api/analytics')).status, 401);
    const D = await (await fetch(base + '/api/analytics?days=7', { headers: { cookie } })).json();
    assert.equal(D.totals.cost, 4_000_000); assert.ok(D.prev); assert.ok(Array.isArray(D.ideas));
    assert.equal((await (await fetch(base + '/api/analytics?days=7&cmp=none', { headers: { cookie } })).json()).prev, null);
    const page = await fetch(base + '/analytics', { headers: { cookie } }); assert.equal(page.status, 200); assert.match(await page.text(), /Số liệu chi tiết/);
    assert.deepEqual(D.negatives, { canEdit: true, via: 'none', kwVia: 'none' });
    const nr = await (await fetch(base + '/api/negatives', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ items: ['EXACT', 'PHRASE', 'BROAD'].map((mt) => ({ campaign_id: '1', campaign_name: 'Search Niềng răng', text: 'giá rẻ', match_type: mt })) }) })).json();
    assert.equal(nr.added, 3);
    const D2 = await (await fetch(base + '/api/analytics?days=7', { headers: { cookie } })).json();
    assert.equal(D2.terms.find((t) => t.term === 'niềng răng giá rẻ').neg.status, 'approved');
    // Thêm cụm từ thành từ khóa (vào nhóm quảng cáo khách đã tìm ra cụm)
    db.prepare("INSERT INTO ads_ad_groups (ad_group_id, ad_group_name, campaign_id, campaign_name) VALUES ('g', 'G', '1', 'Search Niềng răng')").run();
    const D3 = await (await fetch(base + '/api/analytics?days=7', { headers: { cookie } })).json();
    const gold = D3.terms.find((t) => t.term === 'niềng răng mắc cài sứ');
    assert.equal(gold.ad_group_id, 'g'); assert.equal(gold.kw, null); assert.deepEqual(D3.adGroups.map((g) => g.id), ['g']); assert.equal(D3.negatives.kwVia, 'none');
    const add = (b) => fetch(base + '/api/growth/add-keyword', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json());
    const k1 = await add({ query: 'Niềng răng mắc cài sứ!', ad_group_id: 'g', match: 'EXACT', rule: 'term' });
    assert.equal(k1.status, 'approved');
    assert.deepEqual(JSON.parse(db.prepare("SELECT params FROM rule_actions WHERE kind = 'add_keyword'").get().params), { ad_group_id: 'g', text: 'niềng răng mắc cài sứ', match_type: 'EXACT' });
    assert.match((await add({ query: 'niềng răng mắc cài sứ', ad_group_id: 'g', match: 'EXACT', rule: 'term' })).message, /đã có trong hàng chờ/);
    const D4 = await (await fetch(base + '/api/analytics?days=7', { headers: { cookie } })).json();
    assert.deepEqual(D4.terms.find((t) => t.term === 'niềng răng mắc cài sứ').kw, { status: 'approved', match_type: 'EXACT', ad_group: 'G' });
    // Lỗi → thêm lại được
    db.prepare("UPDATE rule_actions SET status = 'failed', result = 'x' WHERE kind = 'add_keyword'").run();
    assert.equal((await add({ query: 'niềng răng mắc cài sứ', ad_group_id: 'g', match: 'EXACT', rule: 'term' })).status, 'approved');
    const c = await fetch(base + '/api/analytics.csv?days=7&dim=terms', { headers: { cookie } }); assert.match(c.headers.get('content-disposition'), /phan-tich-terms/); assert.match(await c.text(), /niềng răng giá rẻ/);
  } finally { server.close(); }
});

test('Chặn cụm từ: khớp cụm từ / chính xác / mở rộng, trạng thái trên báo cáo, thử lại khi lỗi', () => {
  const db = openDb(':memory:'), now = Date.now(); seed(db, now);
  // Làm sạch ký tự Google không nhận, tối đa 10 từ
  assert.equal(queueNegatives(db, [{ campaign_id: '1', text: 'Giá  Rẻ!!', match_type: 'PHRASE' }, { campaign_id: 'abc', text: 'x', match_type: 'EXACT' }]), 1);
  assert.equal(db.prepare("SELECT text FROM neg_queue").get().text, 'giá rẻ');
  queueNegatives(db, [{ campaign_id: '1', text: 'a b c d e f g h i j k l', match_type: 'BROAD' }]);
  assert.equal(db.prepare("SELECT text FROM neg_queue WHERE match_type = 'BROAD'").get().text, 'a b c d e f g h i j');
  const m = negMatcher(db);
  assert.equal(m('1', 'niềng răng giá rẻ').match_type, 'PHRASE');
  assert.equal(m('1', 'rẻ giá niềng răng'), null); // cụm từ: phải đúng thứ tự
  assert.equal(m('2', 'niềng răng giá rẻ'), null); // phủ định gắn theo chiến dịch
  queueNegatives(db, [{ campaign_id: '1', text: 'răng sứ thẩm mỹ', match_type: 'BROAD' }, { campaign_id: '1', text: 'niềng răng', match_type: 'EXACT' }]);
  const m2 = negMatcher(db);
  assert.equal(m2('1', 'thẩm mỹ bọc răng sứ').match_type, 'BROAD'); // mở rộng: đủ từ, bất kỳ thứ tự
  assert.equal(m2('1', 'niềng răng').match_type, 'EXACT');
  assert.equal(m2('1', 'niềng răng trẻ em'), null); // chính xác: thêm từ thì không chặn
  // Báo cáo: mỗi cụm có campaign_id + trạng thái chặn; danh sách chiến dịch Search
  const D = makeAnalytics(db).report(makeRange(vnDate(now - 6 * DAY), vnDate(now)), { cmp: null });
  const cheap = D.terms.find((t) => t.term === 'niềng răng giá rẻ');
  assert.equal(cheap.campaign_id, '1'); assert.equal(cheap.neg.status, 'approved');
  assert.equal(D.terms.find((t) => t.term === 'niềng răng mắc cài sứ').neg, null);
  assert.deepEqual(D.searchCampaigns, [{ id: '1', name: 'Search Niềng răng' }]);
  // Đẩy lỗi → chặn lại thì được duyệt lại để thử lần nữa
  db.prepare("UPDATE neg_queue SET status = 'push_failed', result = 'lỗi' WHERE text = 'giá rẻ'").run();
  assert.equal(negMatcher(db)('1', 'niềng răng giá rẻ').error, 'lỗi');
  assert.equal(queueNegatives(db, [{ campaign_id: '1', text: 'giá rẻ', match_type: 'PHRASE' }]), 1);
  assert.equal(db.prepare("SELECT status FROM neg_queue WHERE text = 'giá rẻ'").get().status, 'approved');
  assert.equal(queueNegatives(db, [{ campaign_id: '1', text: 'giá rẻ', match_type: 'PHRASE' }]), 0); // đã chờ đẩy: không nhân đôi
});

test('Thêm từ khóa: nhận ra cụm đã là từ khóa hoặc đang chờ thêm', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO ads_ad_groups (ad_group_id, ad_group_name, campaign_id, campaign_name) VALUES ('g1', 'Niềng', '1', 'C1'), ('g2', 'Sứ', '2', 'C2')").run();
  db.prepare("INSERT INTO ads_keywords VALUES ('g1', '1', '[niềng răng trong suốt]', 'EXACT')").run();
  db.prepare("INSERT INTO rule_actions (rule, kind, campaign_id, params, dedupe, status, created_at) VALUES ('harvest', 'add_keyword', '2', ?, 'kw|x', 'pending', 0)").run(JSON.stringify({ ad_group_id: 'g2', text: 'bọc răng sứ', match_type: 'PHRASE' }));
  const m = kwMatcher(db);
  assert.deepEqual(m('1', 'Niềng răng  trong suốt'), { status: 'exists', match_type: 'EXACT', ad_group: 'Niềng' });
  assert.equal(m('2', 'niềng răng trong suốt'), null); // khác chiến dịch
  assert.equal(m('2', 'bọc răng sứ').status, 'pending');
});
