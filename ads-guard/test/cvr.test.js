// 🔬 Chỉ số tối ưu chuyển đổi: ước lượng thêm khách theo phễu, thiết bị, trang đích, kênh liên hệ, ý định tìm kiếm, giờ, hành trình
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { makeSettings } = await import('../src/settings.js');
const { makeKpi } = await import('../src/kpi.js');
const { intentOf } = await import('../src/cvr.js');
const { makeRange, vnDate } = await import('../src/range.js');

const D = 86400_000, NOW = Date.now();
const day = (n) => vnDate(NOW - n * D);
const startOf = (d) => Date.parse(d + 'T00:00:00+07:00');

test('ý định tìm kiếm: thương hiệu, gấp, giá, địa điểm, tìm hiểu, tìm việc', () => {
  const b = ['nha khoa binh minh'];
  assert.equal(intentOf('Nha khoa Bình Minh quận 3', b), 'brand');
  assert.equal(intentOf('nhổ răng khôn cấp cứu', b), 'urgent');
  assert.equal(intentOf('giá niềng răng', b), 'price');
  assert.equal(intentOf('niềng răng bao nhiêu tiền', b), 'price');
  assert.equal(intentOf('nha khoa gần đây', b), 'local');
  assert.equal(intentOf('nha khoa uy tín', b), 'best');
  assert.equal(intentOf('niềng răng là gì', b), 'learn');
  assert.equal(intentOf('tuyển dụng nha sĩ', b), 'job');
  assert.equal(intentOf('chất lượng niềng răng', b), 'other', '"lượng" không bị nhầm thành "lương"');
  assert.equal(intentOf('bọc răng sứ', b), 'other');
});

// Kỳ trước (30–59 ngày): điện thoại & máy tính đều ra khách 10%.
// Kỳ này (0–29): máy tính 10%, điện thoại 2% (bước "tương tác" rơi); trang /bang-gia nhiều lượt vào mà kém.
function seed(db) {
  const ses = db.prepare('INSERT INTO sessions (id, visitor_id, gclid, landing_url, device, started_at, max_scroll, duration_ms, webdriver, fraud_score) VALUES (?,?,?,?,?,?,?,?,0,0)');
  const ev = db.prepare("INSERT INTO page_events (sid, page, name, at) VALUES (?, '/', 'form_start', ?)");
  const ld = db.prepare("INSERT INTO leads (session_id, created_at, quality, status, source, contacted_at, value, won_at) VALUES (?,?,'ok',?,?,?,?,?)");
  const ad = db.prepare('INSERT INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  let n = 0;
  for (let i = 0; i < 60; i++) {
    const cur = i < 30, base = startOf(day(i));
    ad.run(day(i), 'A', 'A', 'SEARCH', 'ENABLED', 2000, 40, 1_000_000, 4, 0, 0, 0);
    for (let k = 0; k < 40; k++) {
      const id = 's' + n++, mob = k % 2 === 0, page = cur && k % 4 === 0 ? 'https://nk.vn/bang-gia' : 'https://nk.vn/';
      const t = base + 9 * 3600_000 + k * 60_000; // 9h sáng
      ses.run(id, 'v' + id, 'g' + id, page, mob ? 'mobile' : 'desktop', t, 80, 40000);
      // tỉ lệ ra khách: 10% (cứ 10 lượt ra 1); kỳ này điện thoại chỉ 2% (1/50)
      const isLead = mob && cur ? (i * 20 + k / 2) % 50 === 0 : k % 10 === (mob ? 0 : 1);
      const act = isLead || k % 5 === (mob ? 0 : 1);
      if (act && !(mob && cur && !isLead)) ev.run(id, t + 1000);
      if (isLead) { const won = n % 3 === 0; ld.run(id, t + 60_000, won ? 'won' : 'contacted', mob ? 'zalo' : 'web', t + 5 * 60_000, won ? 2_000_000 : 0, won ? t + 2 * D : null); }
    }
  }
}

test('báo cáo tối ưu chuyển đổi: điểm rơi, điện thoại kém, trang yếu, kênh liên hệ, ước lượng thêm khách', () => {
  const db = openDb(':memory:'), settings = makeSettings(db);
  seed(db);
  const k = makeKpi({ db, settings });
  const r = k.cro(makeRange(day(29), day(0)));
  assert.ok(r.hasData);
  assert.equal(r.basis, 'lượt vào từ quảng cáo');
  assert.equal(r.totals.visit, 1200);
  assert.equal(r.funnel.length, 4);
  // bước "tương tác" rơi so với kỳ trước
  const act = r.funnel.find((s) => s.key === 'act');
  assert.ok(act.change < -0.2, 'tỉ lệ tương tác giảm');
  assert.equal(r.leak.key, 'act');
  assert.ok(r.opportunities.some((o) => o.kind === 'funnel' && /Tương tác/.test(o.title)));
  // điện thoại so với máy tính
  assert.ok(r.devGap < 0.4);
  const dev = r.opportunities.find((o) => o.kind === 'device');
  assert.ok(dev && dev.extra > 0 && /điện thoại/.test(dev.title));
  assert.ok(dev.value > 0, 'quy ra tiền theo chi phí/khách');
  // trang đích: có ước lượng & điểm yếu
  assert.ok(r.pages.length >= 2);
  assert.ok(r.pages.every((p) => p.visits > 0));
  // kênh liên hệ
  const web = r.contact.find((c) => c.key === 'web'), zalo = r.contact.find((c) => c.key === 'zalo');
  assert.ok(web.total > zalo.total);
  assert.ok(web.close != null);
  // giờ: mọi lượt vào lúc 9h–10h
  assert.equal(r.hours[9].visit + r.hours[10].visit, 1200);
  // hành trình: mỗi khách ghé 1 lần
  assert.equal(r.journey.firstVisit, 1);
  assert.match(r.journey.advice, /ngay lần đầu/);
  // tổng ước lượng = cộng các cơ hội, sắp giảm dần
  assert.ok(r.totalExtra > 0);
  for (let i = 1; i < r.opportunities.length; i++) assert.ok(r.opportunities[i - 1].extra >= r.opportunities[i].extra);
  // 5 chỉ số mới trên bảng chỉ số
  const v = Object.fromEntries(k.board(makeRange(day(29), day(0)), { trend: false }).items.map((x) => [x.id, x]));
  assert.equal(v.read_rate.value, 1, 'mọi lượt đều cuộn 80%');
  assert.ok(v.cta_rate.value > 0 && v.cta_rate.value < 0.3);
  assert.ok(v.mobile_gap.value < 0.4); assert.equal(v.mobile_gap.status, 'bad');
  assert.equal(v.first_visit.value, 1);
  assert.equal(v.rage_rate.value, 0);
});

test('ý định tìm kiếm trong báo cáo: nhóm tìm việc tốn tiền không ra → gợi ý loại, quy ra khách', () => {
  const db = openDb(':memory:'), settings = makeSettings(db);
  const k = makeKpi({ db, settings });
  k.saveCfg({ brand: 'binh minh' });
  const st = db.prepare('INSERT INTO search_terms_daily VALUES (?,?,?,?,?,?,?,?,?,?)');
  st.run(day(3), 'giá niềng răng', 'A', 'A', 'g', 'G', 500, 100, 5_000_000, 10);
  st.run(day(3), 'nha khoa binh minh', 'A', 'A', 'g', 'G', 200, 80, 1_000_000, 8);
  st.run(day(3), 'tuyển dụng nha sĩ', 'A', 'A', 'g', 'G', 300, 60, 2_000_000, 0);
  const r = k.cro(makeRange(day(29), day(0)));
  const job = r.intents.find((g) => g.id === 'job'), brand = r.intents.find((g) => g.id === 'brand');
  assert.equal(job.verdict, 'waste'); assert.equal(brand.verdict, 'good');
  assert.equal(r.intentCpa, 8_000_000 / 18);
  const o = r.opportunities.find((x) => x.kind === 'intent');
  assert.match(o.title, /Loại/); assert.match(o.how, /phủ định/);
  assert.ok(Math.abs(o.extra - 2_000_000 / (8_000_000 / 18)) < 0.11);
  assert.equal(r.hasData, false, 'chưa có lượt truy cập');
});

test('kiểm định ngẫu nhiên: ít lượt thì "có thể do ngẫu nhiên", nhiều lượt thì "thay đổi thật"', async () => {
  const { zTest } = await import('../src/cvr.js');
  assert.equal(zTest(1, 10, 2, 10), null, 'dưới 20 lượt → không kết luận');
  assert.ok(Math.abs(zTest(5, 50, 7, 50)) < 1.96);
  assert.ok(Math.abs(zTest(50, 1000, 100, 1000)) >= 1.96);
});

test('độ sâu đọc trang, gọi lại nhanh, tín hiệu cho Google, ý định × trang đích, mô phỏng', () => {
  const db = openDb(':memory:'), settings = makeSettings(db);
  const ses = db.prepare('INSERT INTO sessions (id, visitor_id, gclid, landing_url, device, started_at, max_scroll, duration_ms, utm_term, webdriver, fraud_score) VALUES (?,?,?,?,?,?,?,?,?,0,0)');
  const ld = db.prepare("INSERT INTO leads (session_id, gclid, created_at, quality, status, source, contacted_at, value, won_uploaded) VALUES (?,?,?,'ok',?,?,?,?,?)");
  const base = startOf(day(10)) + 9 * 3600_000;
  // 300 lượt: 60% cuộn < 25% (không ai liên hệ), 40% cuộn 80% (15% ra khách)
  // từ khóa "giá ..." vào /bang-gia (ra khách tốt) hoặc / (kém)
  let leadN = 0;
  for (let k = 0; k < 300; k++) {
    const id = 'x' + k, deep = k % 5 >= 3, page = k % 2 ? 'https://nk.vn/bang-gia' : 'https://nk.vn/';
    ses.run(id, 'v' + id, 'g' + id, page, 'mobile', base + k * 60_000, deep ? 80 : 10, deep ? 90_000 : 5000, 'giá niềng răng');
    if (deep && (page.endsWith('bang-gia') ? k % 3 === 0 : k % 15 === 0)) {
      const fast = leadN % 2 === 0, won = fast ? leadN % 4 === 0 : leadN % 12 === 1;
      ld.run(id, 'g' + id, base + k * 60_000 + 1000, won ? 'won' : 'contacted', 'web', base + k * 60_000 + (fast ? 3 : 120) * 60_000, won ? 5_000_000 : 0, won && fast ? 1 : 0);
      leadN++;
    }
  }
  // khách gọi điện không rõ nguồn
  for (let i = 0; i < 6; i++) ld.run(null, null, base + i * 1000, 'contacted', 'call', base + i * 1000, 0, 0);
  db.prepare("INSERT INTO ads_daily VALUES (?, 'A', 'Chiến dịch A', 'SEARCH', 'ENABLED', 5000, 300, 3000000, 2, 0, 0, 0)").run(day(10));
  const k = makeKpi({ db, settings, business: { cfg: () => ({ goals: { [day(0).slice(0, 7)]: { leads: 999 } } }) } });
  const r = k.cro(makeRange(day(29), day(0)));
  // độ sâu
  assert.equal(r.depth.scroll[0].n, 180);
  assert.equal(r.depth.scroll[0].lead, 0);
  assert.ok(r.depth.shallow, 'phát hiện khách không cuộn tới nửa trang');
  assert.ok(r.opportunities.some((o) => o.kind === 'depth'));
  assert.ok(r.depth.quick >= 0.4 && /10 giây/.test(r.depth.advice));
  // ý định × trang đích
  assert.ok(r.match.ready);
  const price = r.match.rows.find((m) => m.id === 'price');
  assert.equal(price.best, '/bang-gia');
  assert.ok(r.opportunities.some((o) => o.kind === 'match' && o.title.includes('/bang-gia')));
  // gọi lại nhanh
  assert.ok(r.speed.ready);
  assert.ok(r.speed.rows.find((x) => x.label === 'Trong 5 phút').close > r.speed.rows.find((x) => x.label === '1 – 4 giờ').close);
  assert.ok(r.speed.loss && r.speed.loss.orders > 0 && r.speed.loss.money > 0);
  // tín hiệu cho Google
  const ck = Object.fromEntries(r.signal.checks.map((c) => [c.id, c]));
  assert.equal(ck.untracked.status, 'bad', 'khách gọi điện không rõ nguồn');
  assert.equal(ck.gap.status, 'warn', 'Google đếm 2 so với ~20 khách thật');
  assert.equal(ck.volume.status, 'warn', 'chiến dịch thiếu chuyển đổi để học');
  assert.ok(['ok', 'warn', 'bad'].includes(ck.won.status));
  assert.ok(r.signal.score != null && r.signal.score < 80);
  // mô phỏng
  assert.equal(r.pacing.goalLeads, 999);
  assert.ok(r.pacing.needRate > r.pacing.rate);
  // chỉ số mới trên bảng
  const v = k.values(makeRange(day(29), day(0))).v;
  assert.equal(v.untracked, 1);
  assert.ok(v.conv_volume > 0 && v.conv_volume < 30);
  assert.ok(v.won_upload > 0 && v.won_upload < 1);
});

test('tốc độ tải thật, trang giúp ra khách, nguồn & khách quay lại, nhật ký sửa trang, cảnh báo giảm thật', async () => {
  const db = openDb(':memory:'), settings = makeSettings(db);
  const { makeCollector } = await import('../src/collector.js');
  // mã theo dõi gửi tốc độ tải → lưu vào lượt vào (chỉ trang đầu tiên)
  const col = makeCollector(db);
  col.handle({ type: 'pv', sid: 'c1', pid: 'p1', vid: 'v', url: 'https://nk.vn/', load_ms: 1800 }, { ip: '1.1.1.1', userAgent: 'Mozilla/5.0 (iPhone)' });
  col.handle({ type: 'hb', sid: 'c1', pid: 'p1', vid: 'v', url: 'https://nk.vn/', load_ms: 2100 }, { ip: '1.1.1.1', userAgent: 'Mozilla/5.0 (iPhone)' });
  col.handle({ type: 'pv', sid: 'c1', pid: 'p2', vid: 'v', url: 'https://nk.vn/x', load_ms: 9000 }, { ip: '1.1.1.1', userAgent: 'Mozilla/5.0 (iPhone)' });
  assert.equal(db.prepare("SELECT load_ms FROM sessions WHERE id = 'c1'").get().load_ms, 2100);
  db.exec("DELETE FROM sessions; DELETE FROM pages");

  const ses = db.prepare('INSERT INTO sessions (id, visitor_id, gclid, landing_url, referrer, device, started_at, max_scroll, duration_ms, load_ms, webdriver, fraud_score) VALUES (?,?,?,?,?,?,?,?,?,?,0,0)');
  const pg = db.prepare('INSERT INTO pages (sid, pid, url, duration_ms) VALUES (?,?,?,1000)');
  const ld = db.prepare("INSERT INTO leads (session_id, created_at, quality, status) VALUES (?,?,'ok','new')");
  const t0 = startOf(day(20)) + 9 * 3600_000;
  // 400 lượt: 1/2 tải nhanh, 1/2 tải chậm. Tải nhanh ra khách 10%, chậm 2%. Khách xem /bang-gia (1/5) ra khách nhiều.
  for (let k = 0; k < 400; k++) {
    const id = 'z' + k, slow = k % 2 === 1, sawPrice = k % 5 === 0;
    const lead = slow ? k % 50 === 1 : (sawPrice ? k % 10 === 0 : k % 20 === 2);
    ses.run(id, 'v' + (k % 300), 'g' + id, 'https://nk.vn/', k % 3 ? null : 'https://www.facebook.com/', 'mobile', t0 + k * 60_000, 60, 40000, slow ? 6000 : 1500);
    pg.run(id, 'a', 'https://nk.vn/'); if (sawPrice) pg.run(id, 'b', 'https://nk.vn/bang-gia');
    if (k % 7 === 0) pg.run(id, 'c', 'https://nk.vn/cam-on');
    if (lead) ld.run(id, t0 + k * 60_000 + 1000);
  }
  const k = makeKpi({ db, settings });
  const r = k.cro(makeRange(day(29), day(0)));
  assert.ok(r.load.ready);
  assert.equal(r.load.rows[0].n, 200); assert.equal(r.load.rows[2].n, 200);
  assert.ok(r.load.slow, 'tải chậm ra khách kém');
  assert.ok(r.opportunities.some((o) => o.kind === 'load'));
  const price = r.assist.rows.find((x) => x.page === '/bang-gia');
  assert.ok(price && price.lift >= 2);
  assert.ok(!r.assist.rows.some((x) => x.page === '/cam-on'), 'bỏ trang cảm ơn');
  assert.ok(r.opportunities.some((o) => o.kind === 'assist' && o.title.includes('/bang-gia')));
  assert.equal(r.sources.channels.find((x) => x.key === 'ads').visit, 400, 'có gclid → quảng cáo');
  assert.ok(r.sources.visitors.find((x) => x.key === 'back').visit === 100);
  // chỉ số trên bảng
  const v = k.values(makeRange(day(29), day(0))).v;
  assert.equal(v.slow_load, 0.5);
  assert.ok(v.lcp_ms >= 1500 && v.lcp_ms <= 6000);

  // nhật ký sửa trang
  assert.throws(() => k.addCroChange({ date: 'abc', note: 'x' }), /Ngày/);
  assert.throws(() => k.addCroChange({ date: day(20) }), /thay đổi gì/);
  const list = k.addCroChange({ date: day(21), page: 'https://nk.vn/', note: 'Đưa nút Zalo lên đầu' }, 'Sếp');
  assert.equal(list[0].page, '/');
  assert.equal(list[0].before.n, 0, 'trước ngày sửa chưa có lượt vào');
  assert.ok(list[0].after.n > 0 && list[0].days === 14);
  assert.equal(list[0].verdict, 'few');
  assert.equal(k.delCroChange(list[0].id).length, 0);
});

test('cảnh báo tỉ lệ ra khách giảm thật', () => {
  const db = openDb(':memory:'), settings = makeSettings(db);
  const ses = db.prepare('INSERT INTO sessions (id, visitor_id, gclid, landing_url, device, started_at, max_scroll, duration_ms, webdriver, fraud_score) VALUES (?,?,?,?,?,?,80,40000,0,0)');
  const ev = db.prepare("INSERT INTO page_events (sid, page, name, at) VALUES (?, '/', 'form_start', ?)");
  const ld = db.prepare("INSERT INTO leads (session_id, created_at, quality, status) VALUES (?,?,'ok','new')");
  let n = 0;
  for (let i = 1; i <= 35; i++) for (let k = 0; k < 40; k++) {
    const id = 'q' + n++, t = startOf(day(i)) + 10 * 3600_000 + k * 60_000, recent = i <= 7;
    ses.run(id, 'v' + id, 'g' + id, 'https://nk.vn/', 'mobile', t);
    if (k % 5 === 0) ev.run(id, t);
    if (recent ? k === 0 && i % 2 === 0 : k % 10 === 0) ld.run(id, t + 1000); // 10% → ~1,4%
  }
  const k = makeKpi({ db, settings });
  const a = k.croAlert(Date.now());
  assert.ok(a && a.change < -0.5, 'phát hiện giảm thật');
  assert.match(a.text, /giảm \d+%/);
  assert.match(a.text, /Bước rơi nhiều nhất/);
});

test('chất lượng khách theo trang, trang × thiết bị, xu hướng 8 tuần, thời gian thử nghiệm, bản tin tuần', () => {
  const db = openDb(':memory:'), settings = makeSettings(db);
  const ses = db.prepare('INSERT INTO sessions (id, visitor_id, gclid, landing_url, device, started_at, max_scroll, duration_ms, webdriver, fraud_score) VALUES (?,?,?,?,?,?,80,40000,0,0)');
  const ld = db.prepare('INSERT INTO leads (session_id, created_at, quality, status, value) VALUES (?,?,?,?,?)');
  let n = 0;
  // 56 ngày, 20 lượt/ngày. /a: ra khách tốt, chốt được; /b: nhiều khách rác; /c: điện thoại kém hẳn máy tính
  for (let i = 1; i <= 56; i++) for (let k = 0; k < 20; k++) {
    const id = 'w' + n++, t = startOf(day(i)) + 9 * 3600_000 + k * 60_000, pg = ['a', 'b', 'c'][k % 3], mob = k % 2 === 0;
    ses.run(id, 'v' + id, 'g' + id, 'https://nk.vn/' + pg, mob ? 'mobile' : 'desktop', t);
    const lead = pg === 'c' ? (mob ? (i % 10 === 0 && k < 2) : i % 2 === 0) : k % 6 < 2;
    if (lead) ld.run(id, t + 1000, 'ok', pg === 'a' && i % 3 === 0 ? 'won' : 'contacted', pg === 'a' && i % 3 === 0 ? 3_000_000 : 0);
    if (pg === 'b' && k % 2 === 1) ld.run(id, t + 2000, 'spam', 'new', 0);
  }
  db.prepare("INSERT INTO ads_daily VALUES (?, 'A', 'A', 'SEARCH', 'ENABLED', 5000, 300, 3000000, 10, 0, 0, 0)").run(day(3));
  db.exec("UPDATE leads SET won_at = created_at + 3600000 WHERE status = 'won'");
  const k = makeKpi({ db, settings });
  const r = k.cro(makeRange(day(28), day(1)));
  const P = Object.fromEntries(r.pages.map((p) => [p.page, p]));
  assert.equal(P['/b'].quality, 'spam');
  assert.ok(P['/a'].close > 0 && P['/a'].rpv > 0);
  assert.equal(P['/b'].rpv, 0);
  const c = r.devPages.find((x) => x.page === '/c');
  assert.ok(c && c.gap < 0.5, 'trang /c kém trên điện thoại');
  assert.ok(r.opportunities.some((o) => o.kind === 'devpage' && o.title.includes('/c')));
  assert.equal(r.trend.weeks.length, 8);
  assert.equal(r.trend.weeks.reduce((a, w) => a + w.visit, 0), 56 * 20);
  assert.equal(r.trend.dir, 'flat');
  const site = r.planner.rows[0];
  assert.equal(site.name, 'Cả website');
  assert.ok(site.lifts[0].perVariant > site.lifts[3].perVariant, 'thay đổi nhỏ cần nhiều lượt hơn');
  assert.ok(site.lifts[3].days > 0);
  const w = k.croWeekly(Date.now());
  assert.match(w, /Tối ưu chuyển đổi — tuần mới/);
  assert.match(w, /việc nên làm tuần này/);
  const v = k.values(makeRange(day(28), day(1))).v;
  assert.ok(v.rpv > 0);
  assert.equal(Math.round(v.cost_per_read), Math.round(3_000_000 / (28 * 20)));
});
