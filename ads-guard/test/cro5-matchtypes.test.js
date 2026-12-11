// 🔬 Đợt 5 — Kiểu khớp từ khóa theo khách thật: so rộng với cụm từ/chính xác cùng chiến dịch, bỏ thương hiệu
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { makeSettings } = await import('../src/settings.js');
const { makeKpi } = await import('../src/kpi.js');
const { makeInsights } = await import('../src/insights.js');
const { makeRules } = await import('../src/rules.js');
const { makeRange, vnDate } = await import('../src/range.js');

const D = 86400_000, NOW = Date.now();
const day = (n) => vnDate(NOW - n * D);
const startOf = (d) => Date.parse(d + 'T00:00:00+07:00');
const PHONE = '0909123456', NAME = 'Nguyễn Văn Bí Mật';
const R30 = () => makeRange(day(29), day(0));

// Ghi dữ liệu: mỗi nhóm click trải đều trên 5 ngày (ngày 2..6 trước hôm nay)
function mk(db) {
  const gm = db.prepare('INSERT INTO gclid_map VALUES (?,?,?,?,?,?,?)');
  const ses = db.prepare('INSERT INTO sessions (id, visitor_id, gclid, started_at, duration_ms, pageviews, max_scroll, webdriver, fraud_score) VALUES (?,?,?,?,?,?,?,?,0)');
  const ld = db.prepare("INSERT INTO leads (gclid, created_at, quality, status, source, name, phone, value) VALUES (?,?,?,?,'web',?,?,?)");
  const ad = db.prepare('INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, status, impressions, clicks, cost, conversions, conv_value, invalid_clicks, budget) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  let sn = 0;
  return {
    // n click; lead(i) → [quality, status] hoặc mảng nhiều lead; bounce(i) → thoát ngay; sess(i) = false → không có lượt vào
    clicks(prefix, n, { cid, cn, ag, kw, mt, days = 5, lead = () => null, bounce = () => false, sess = () => true, extra = () => [] }) {
      for (let i = 0; i < n; i++) {
        const g = `${prefix}${i}`, d = day(2 + (i % days)), t = startOf(d) + 10 * 3600_000 + i * 1000;
        gm.run(g, d, cid, cn, ag, kw, mt);
        if (sess(i)) { const b = bounce(i); ses.run('s' + sn++, 'v' + g, g, t, b ? 3000 : 60000, b ? 1 : 3, b ? 10 : 80, 0); }
        for (const [web] of extra(i)) ses.run('s' + sn++, 'v' + g, g, t + 60_000, web ? 60000 : 3000, web ? 3 : 1, web ? 80 : 10, 0);
        let ls = lead(i); if (!ls) continue; if (!Array.isArray(ls[0])) ls = [ls];
        for (const [q, st] of ls) ld.run(g, t + 120_000, q, st, NAME, PHONE, st === 'won' ? 5_000_000 : 0);
      }
    },
    bot(g) { ses.run('s' + sn++, 'v' + g, g, NOW - 3 * D, 60000, 3, 80, 1); },
    ads(cid, cn, channel, clicks, cost, days = 5) { for (let i = 0; i < days; i++) ad.run(day(2 + i), cid, cn, channel, 'ENABLED', clicks * 10, clicks, cost, 0, 0, 0, 0); },
  };
}

// Kịch bản thật: 1 chiến dịch Search có cả chính xác và rộng, 1 chiến dịch PMax (không có từ khóa)
function seedMain(db, settings) {
  const s = mk(db), C = { cid: '111', cn: 'Search Niềng răng' };
  // 100 chính xác 'niềng răng giá': 10 khách hợp lệ (e0 thêm 1 lead trùng SĐT), e10 chỉ có lead trùng → không phải khách, không phải rác
  s.clicks('e', 100, { ...C, ag: 'Niềng răng', kw: 'niềng răng giá', mt: 'EXACT',
    lead: (i) => i === 0 ? [['ok', 'contacted'], ['dup', 'new']] : i === 1 ? ['ok', 'won'] : i < 10 ? ['ok', 'new'] : i === 10 ? ['dup', 'new'] : null });
  // 20 chính xác thương hiệu 'Nha khoa ABC': 15 khách + 1 lead trùng SĐT nhưng đã chốt (vẫn tính là khách)
  s.clicks('b', 20, { ...C, ag: 'Thương hiệu', kw: 'Nha khoa ABC', mt: 'EXACT', lead: (i) => i < 15 ? ['ok', 'new'] : i === 15 ? ['dup', 'won'] : null });
  // 140 rộng 'niềng răng': 3 khách (n10 có thêm lead spam → không tính rác), 4 rác; một nửa thoát ngay
  s.clicks('n', 140, { ...C, ag: 'Niềng răng', kw: 'niềng răng', mt: 'BROAD', bounce: (i) => i % 2 === 0, sess: (i) => i !== 3,
    extra: (i) => (i === 0 ? [[true]] : []), lead: (i) => i === 10 ? [['ok', 'new'], ['spam', 'new']] : i === 11 || i === 12 ? ['ok', 'new'] : i >= 20 && i < 24 ? ['spam', 'new'] : null });
  s.bot('n3'); // click n3 chỉ có lượt vào của máy (bot) → không tính là lượt vào
  // 45 rộng 'răng sứ' (nhóm đã có bản cụm từ) không ra khách; 15 rộng 'bọc răng' không ra khách nhưng quá ít click để kết luận
  s.clicks('r', 45, { ...C, ag: 'Răng sứ', kw: 'Răng Sứ', mt: 'BROAD', bounce: (i) => i % 2 === 0 });
  s.clicks('k', 15, { ...C, ag: 'Bọc răng', kw: 'bọc răng', mt: 'BROAD', bounce: (i) => i % 2 === 0 });
  // PMax: kiểu khớp lạ → NONE
  s.clicks('p', 30, { cid: '222', cn: 'PMax', ag: null, kw: null, mt: 'UNKNOWN', lead: (i) => i < 2 ? ['ok', 'new'] : null });
  db.prepare("UPDATE gclid_map SET match_type = '' WHERE gclid IN ('p0','p1','p2')").run();
  db.prepare("UPDATE gclid_map SET match_type = NULL WHERE gclid IN ('p3','p4')").run();
  // Google Ads: 64 click/ngày có kiểu khớp, Google báo 70 → độ phủ 320/350; 6,4 triệu/ngày → 100.000 ₫/click
  s.ads('111', 'Search Niềng răng', 'SEARCH', 70, 6_400_000);
  s.ads('222', 'PMax', 'PERFORMANCE_MAX', 10, 500_000);
  // Danh mục tài khoản
  const ag = db.prepare('INSERT INTO ads_ad_groups (ad_group_id, ad_group_name, campaign_id, campaign_name) VALUES (?,?,?,?)');
  ag.run('901', 'Niềng răng', '111', 'Search Niềng răng'); ag.run('902', 'Răng sứ', '111', 'Search Niềng răng');
  db.prepare("INSERT INTO ads_keywords VALUES ('902','111','răng sứ','PHRASE')").run();
  const k = makeKpi({ db, settings });
  k.saveCfg({ brand: 'nha khoa abc' });
  return k;
}

const finiteAll = (o) => { if (typeof o === 'number') return Number.isFinite(o); if (o && typeof o === 'object') return Object.values(o).every(finiteAll); return true; };

test('kiểu khớp: rộng ra khách kém hơn chính xác cùng chiến dịch → thu hẹp, có cơ hội, chỉ số, bản tin', () => {
  const db = openDb(':memory:'), settings = makeSettings(db), k = seedMain(db, settings);
  const R = R30(), r = k.cro(R), m = r.matchTypes;
  assert.ok(m.ready);
  assert.ok(Math.abs(m.coverage - 320 / 350) < 1e-9, String(m.coverage));
  const row = (key) => m.rows.find((x) => x.key === key);
  const B = row('BROAD'), X = row('EXACT'), N = row('NONE');
  assert.equal(B.clicks, 200);
  assert.equal(B.leads, 3);
  assert.equal(B.leadRate, 0.015);
  assert.equal(B.junk, 4, 'click vừa có khách hợp lệ vừa có lead rác không tính là rác');
  assert.ok(Math.abs(B.junkRate - 4 / 7) < 1e-9);
  assert.equal(B.visits, 199, 'lượt vào của máy (bot) không tính');
  // 'niềng răng' 70 thoát + 'răng sứ' 23 + 'bọc răng' 8 = 101; n0 có thêm lượt xem kỹ → không tính là thoát
  assert.equal(B.bounceRate, 100 / 199);
  assert.equal(B.cost, 20_000_000);
  assert.equal(X.clicks, 120);
  assert.equal(X.junk, 0, 'lead trùng SĐT không tính là rác');
  assert.equal(X.leads, 26, '10 + 15 thương hiệu + 1 trùng nhưng đã chốt');
  assert.equal(X.won, 2);
  assert.ok(X.close <= 1);
  assert.equal(X.cost, 12_000_000);
  assert.ok(N && N.clicks === 30 && /PMax/.test(N.name), 'kiểu khớp lạ / trống gom vào nhóm không có từ khóa');
  assert.equal(m.rows.length, 3, 'không có nhóm cụm từ (0 click)');
  // so cùng chiến dịch, đã bỏ thương hiệu: E = 200 × 10/100 = 20 (nếu không bỏ thương hiệu sẽ là 200 × 25/120)
  assert.equal(m.paired, true);
  assert.equal(m.cmp.O, 3);
  assert.equal(m.cmp.E, 20);
  assert.equal(m.cmp.ratio, 0.15);
  assert.ok(m.z < -1.96 && m.sure === true);
  // kiểm định 2 mẫu phân tầng (CMH): 3 khách/200 click rộng so với 10/100 click cụm từ + chính xác → z ≈ −3,40 (không phải (O−E)/√E = −3,80)
  assert.ok(Math.abs(m.z + 3.403) < 0.001, String(m.z));
  assert.equal(m.cmp.pe.cpl, 1_000_000);
  assert.equal(m.verdict, 'narrow');
  assert.equal(m.camps.length, 1);
  assert.equal(m.camps[0].narrow, true);
  assert.match(m.advice, /thu hẹp/);
  assert.ok(m.notes.some((n) => /thương hiệu/.test(n)) && m.notes.some((n) => /giá click như nhau/.test(n)));
  // cơ hội: extra = 20tr × 0,5 × (1/(1tr × 1,15) − 3/20tr) ≈ 7,2 khách / tháng (khoảng 30 ngày)
  const o = r.opportunities.find((x) => x.kind === 'matchtype');
  assert.ok(o, 'có cơ hội thu hẹp');
  assert.ok(Number.isFinite(o.extra) && o.extra > 0);
  assert.ok(Math.abs(o.extra - 7.2) < 0.11, String(o.extra));
  assert.equal(o.sure, true);
  assert.match(o.detail, /chắc chắn ≥ 95%/);
  assert.match(o.how, /TẠM DỪNG bản rộng/);
  assert.equal(o.link, '/convert#phan-tich');
  // từ khóa rộng nên xem lại
  const kw = (t) => m.broadKw.find((x) => x.kw === t);
  const nr = kw('niềng răng');
  assert.ok(nr, 'nhiều rác');
  assert.equal(nr.why, 'junk');
  assert.equal(nr.ad_group_id, '901');
  assert.equal(nr.hasPhrase, false);
  const rs = kw('răng sứ');
  assert.ok(rs, 'không ra khách dù lẽ ra có ~4,5 khách');
  assert.equal(rs.why, 'nolead');
  assert.equal(rs.exp, 4.5);
  assert.equal(rs.hasPhrase, true, 'đã có bản cụm từ trong nhóm');
  assert.ok(!kw('bọc răng'), '15 click × 10% = 1,5 khách kỳ vọng < 2 → chưa kết luận');
  assert.ok(m.broadKw[0].cost >= m.broadKw[1].cost, 'xếp theo chi phí');
  // chỉ số KPI: E/O = 20/3; chuỗi 8 tuần (light) bỏ qua
  const v = k.values(R).v;
  assert.ok(Math.abs(v.broad_cpl - 20 / 3) < 1e-9, String(v.broad_cpl));
  assert.equal(k.values(R, { light: true }).v.broad_cpl, null);
  const g = k.glossary().flatMap((x) => x.items).find((x) => x.id === 'broad_cpl');
  assert.ok(g && /click_view/.test(g.need));
  // bản tin thứ Hai (4 tuần đến hôm qua)
  const w = k.croWeekly(NOW);
  assert.match(w, /🔤 Từ khóa đối sánh rộng/);
  assert.match(w, /tạm dừng bản rộng/);
  // không lộ thông tin khách
  const js = JSON.stringify(m) + JSON.stringify(r.opportunities) + w;
  assert.ok(!js.includes(PHONE) && !js.includes(NAME), 'không có SĐT / tên khách');
  assert.ok(finiteAll(m), 'không có Infinity / NaN');
});

test('kiểu khớp: thiếu click (dưới 100 click / độ phủ thấp / chưa có Script) → chưa sẵn sàng, không kết luận', () => {
  // ít click
  let db = openDb(':memory:'), settings = makeSettings(db), s = mk(db);
  s.clicks('e', 25, { cid: '1', cn: 'C', ag: 'G', kw: 'niềng răng giá', mt: 'EXACT', lead: (i) => i < 5 ? ['ok', 'new'] : null });
  s.clicks('n', 25, { cid: '1', cn: 'C', ag: 'G', kw: 'niềng răng', mt: 'BROAD' });
  s.ads('1', 'C', 'SEARCH', 10, 1_000_000);
  let k = makeKpi({ db, settings }), r = k.cro(R30()), m = r.matchTypes;
  assert.equal(m.ready, false);
  assert.equal(m.verdict, null);
  assert.match(m.advice, /cần ≥ 100/);
  assert.deepEqual(m.broadKw, []);
  assert.ok(!r.opportunities.some((o) => o.kind === 'matchtype'));
  assert.equal(k.croWeekly(NOW)?.includes('🔤') ?? false, false);
  // độ phủ thấp: Google báo 500 click/ngày mà Script chỉ gửi về 30
  db = openDb(':memory:'); settings = makeSettings(db); s = mk(db);
  s.clicks('e', 75, { cid: '1', cn: 'C', ag: 'G', kw: 'niềng răng giá', mt: 'EXACT', lead: (i) => i < 8 ? ['ok', 'new'] : null });
  s.clicks('n', 75, { cid: '1', cn: 'C', ag: 'G', kw: 'niềng răng', mt: 'BROAD' });
  s.ads('1', 'C', 'SEARCH', 500, 1_000_000);
  k = makeKpi({ db, settings }); m = k.cro(R30()).matchTypes;
  assert.equal(m.ready, false);
  assert.ok(m.coverage < 0.5);
  assert.match(m.advice, /Script chưa gửi đủ click/);
  assert.equal(k.values(R30()).v.broad_cpl, null, 'độ phủ thấp → không có chỉ số');
  // chưa có gì
  db = openDb(':memory:'); settings = makeSettings(db);
  k = makeKpi({ db, settings }); m = k.cro(R30()).matchTypes;
  assert.equal(m.ready, false);
  assert.equal(m.coverage, null);
  assert.deepEqual(m.rows, []);
  assert.equal(k.values(R30()).v.broad_cpl, null);
});

test('kiểu khớp: mẫu nhỏ / cụm từ-chính xác không ra khách → không kết luận, không Infinity', () => {
  // cụm từ + chính xác không có khách → E = 0
  let db = openDb(':memory:'), settings = makeSettings(db), s = mk(db);
  s.clicks('e', 60, { cid: '1', cn: 'C', ag: 'G', kw: 'niềng răng giá', mt: 'PHRASE' });
  s.clicks('n', 60, { cid: '1', cn: 'C', ag: 'G', kw: 'niềng răng', mt: 'BROAD', lead: (i) => i < 3 ? ['spam', 'new'] : null });
  s.ads('1', 'C', 'SEARCH', 25, 1_000_000);
  let k = makeKpi({ db, settings }), r = k.cro(R30()), m = r.matchTypes;
  assert.ok(m.ready && m.paired);
  assert.equal(m.cmp.E, 0);
  assert.equal(m.cmp.ratio, null);
  assert.equal(m.z, null);
  assert.equal(m.sure, false);
  assert.equal(m.verdict, null);
  assert.equal(m.cmp.pe.cpl, null);
  assert.ok(finiteAll(m) && finiteAll(r.opportunities), 'không có Infinity / NaN');
  assert.ok(!r.opportunities.some((o) => o.kind === 'matchtype'));
  assert.equal(k.values(R30()).v.broad_cpl, null);
  assert.match(m.notes.join(' '), /Chưa nhập tên thương hiệu/);
  // 0 khách / 100 click rộng nhưng cụm từ/chính xác chỉ ra 1% → kỳ vọng 1 khách: chưa đủ để kết luận
  db = openDb(':memory:'); settings = makeSettings(db); s = mk(db);
  s.clicks('e', 100, { cid: '1', cn: 'C', ag: 'G', kw: 'niềng răng giá', mt: 'EXACT', lead: (i) => i === 0 ? ['ok', 'new'] : null });
  s.clicks('n', 100, { cid: '1', cn: 'C', ag: 'G', kw: 'niềng răng', mt: 'BROAD' });
  s.ads('1', 'C', 'SEARCH', 40, 1_000_000);
  k = makeKpi({ db, settings }); r = k.cro(R30()); m = r.matchTypes;
  assert.ok(m.ready);
  assert.equal(m.cmp.O, 0);
  assert.equal(m.cmp.E, 1);
  assert.equal(m.z, null, 'E < 5 → không kiểm định');
  assert.equal(m.verdict, null);
  assert.deepEqual(m.broadKw, [], '100 × 1% = 1 khách kỳ vọng < 2');
  assert.match(m.advice, /Chưa đủ/);
  assert.ok(!r.opportunities.some((o) => o.kind === 'matchtype'));
});

test('kiểu khớp: cụm từ/chính xác ít click → tỉ lệ của nó cũng chưa chắc, không báo "chắc chắn ≥ 95%"', () => {
  // 20 click chính xác ra 3 khách (15%) — 300 click rộng ra 20 khách (6,7%): rộng có vẻ kém, nhưng 20 click quá ít để chắc chắn
  const db = openDb(':memory:'), settings = makeSettings(db), s = mk(db);
  s.clicks('e', 20, { cid: '1', cn: 'C', ag: 'G', kw: 'niềng răng giá', mt: 'EXACT', lead: (i) => i < 3 ? ['ok', 'new'] : null });
  s.clicks('n', 300, { cid: '1', cn: 'C', ag: 'G', kw: 'niềng răng', mt: 'BROAD', lead: (i) => i < 20 ? ['ok', 'new'] : null });
  s.ads('1', 'C', 'SEARCH', 64, 6_400_000);
  const k = makeKpi({ db, settings }), r = k.cro(R30()), m = r.matchTypes;
  assert.ok(m.ready && m.paired);
  assert.equal(m.cmp.O, 20);
  assert.equal(m.cmp.E, 45);
  assert.equal(m.verdict, 'narrow', 'vẫn gợi ý thu hẹp (chỉ số E, tỉ lệ giữ nguyên)');
  assert.ok(Math.abs(m.z + 1.395) < 0.001, String(m.z)); // công thức cũ (O−E)/√E cho −3,73 → báo nhầm "chắc chắn"
  assert.equal(m.sure, false);
  assert.match(m.advice, /chưa chắc chắn, theo dõi thêm/);
  const o = r.opportunities.find((x) => x.kind === 'matchtype');
  assert.equal(o.sure, false);
  assert.ok(!/chắc chắn ≥ 95%/.test(o.detail) && /chưa chắc chắn/.test(o.detail), o.detail);
  const w = k.croWeekly(NOW);
  assert.match(w, /🔤 Từ khóa đối sánh rộng/);
  assert.ok(!/chắc chắn ≥ 95%/.test(w), w);
});

test('kiểu khớp: rộng và chính xác ở 2 chiến dịch khác nhau → không ghép cặp, chỉ tham khảo', () => {
  const db = openDb(':memory:'), settings = makeSettings(db), s = mk(db);
  s.clicks('e', 100, { cid: '1', cn: 'Chính xác', ag: 'G1', kw: 'niềng răng giá', mt: 'EXACT', lead: (i) => i < 10 ? ['ok', 'new'] : null });
  s.clicks('n', 100, { cid: '2', cn: 'Rộng', ag: 'G2', kw: 'niềng răng', mt: 'BROAD' });
  s.ads('1', 'Chính xác', 'SEARCH', 20, 1_000_000); s.ads('2', 'Rộng', 'SEARCH', 20, 1_000_000);
  const k = makeKpi({ db, settings }), r = k.cro(R30()), m = r.matchTypes;
  assert.ok(m.ready);
  assert.equal(m.paired, false);
  assert.equal(m.verdict, null);
  assert.deepEqual(m.camps, []);
  assert.match(m.advice, /chiến dịch khác nhau/);
  assert.ok(!r.opportunities.some((o) => o.kind === 'matchtype'));
  // danh sách từ khóa vẫn có (dùng tỉ lệ cả tài khoản), nhưng chưa đồng bộ danh mục → chưa có nút
  const kw = m.broadKw.find((x) => x.kw === 'niềng răng');
  assert.ok(kw && kw.exp === 10 && kw.ad_group_id === null && kw.hasPhrase === false);
});

test('kiểu khớp: rộng ra khách không kém, rác không cao hơn → có thể mở rộng (không có cơ hội thu hẹp)', () => {
  const db = openDb(':memory:'), settings = makeSettings(db), s = mk(db);
  s.clicks('e', 100, { cid: '1', cn: 'C', ag: 'G', kw: 'niềng răng giá', mt: 'EXACT', lead: (i) => i < 5 ? ['ok', 'new'] : null });
  s.clicks('n', 100, { cid: '1', cn: 'C', ag: 'G', kw: 'niềng răng', mt: 'BROAD', lead: (i) => i < 8 ? ['ok', 'new'] : null });
  s.ads('1', 'C', 'SEARCH', 40, 1_000_000);
  const k = makeKpi({ db, settings }), r = k.cro(R30()), m = r.matchTypes;
  assert.equal(m.verdict, 'expand');
  assert.equal(m.cmp.ratio, 1.6);
  assert.equal(m.sure, false);
  assert.match(m.advice, /có thể mở rộng/);
  assert.ok(!r.opportunities.some((o) => o.kind === 'matchtype'));
  assert.match(k.croWeekly(NOW), /có thể mở rộng/);
});

test('thêm bản cụm từ: hàng chờ đã duyệt, lý do riêng, không ẩn gợi ý Search Console; cách gọi cũ giữ nguyên', async () => {
  const db = openDb(':memory:'), settings = makeSettings(db);
  db.prepare("INSERT INTO ads_ad_groups (ad_group_id, ad_group_name, campaign_id, campaign_name) VALUES ('901','Niềng răng','111','Search')").run();
  const rules = makeRules({ db, settings, adsScript: { status: () => ({ connected: true, version: 7 }) } });
  const ins = makeInsights({ db, settings: { get: () => '' }, rules });
  const r = await ins.addKeyword({ query: 'Niềng Răng', ad_group_id: '901', match: 'PHRASE', rule: 'matchtype', reason: 'Từ khóa rộng "niềng răng" ra khách kém/nhiều rác — thêm bản cụm từ (nhớ tạm dừng bản rộng)' });
  assert.ok(r.message, 'có thông báo cho Sếp');
  const a = db.prepare("SELECT * FROM rule_actions WHERE kind = 'add_keyword'").get();
  assert.equal(a.rule, 'matchtype');
  assert.equal(a.status, 'approved', 'bấm nút chính là duyệt');
  assert.equal(a.dedupe, 'mt|901|niềng răng|PHRASE');
  assert.match(a.reason, /tạm dừng bản rộng/);
  assert.deepEqual(JSON.parse(a.params), { ad_group_id: '901', text: 'niềng răng', match_type: 'PHRASE' });
  assert.equal(db.prepare("SELECT COUNT(*) n FROM insight_state WHERE key = 'gap|niềng răng'").get().n, 0, 'không ẩn gợi ý Search Console');
  const again = await ins.addKeyword({ query: 'niềng răng', ad_group_id: '901', rule: 'matchtype' });
  assert.match(again.message, /đã có trong hàng chờ/);
  // cách gọi cũ (từ 🔎 Cơ hội): rule 'gap', lý do Search Console, ẩn gợi ý; rule lạ → 'gap'
  await ins.addKeyword({ query: 'răng sứ', ad_group_id: '901', match: 'EXACT', rule: 'xyz' });
  const b = db.prepare("SELECT * FROM rule_actions WHERE dedupe = 'gap|901|răng sứ'").get();
  assert.equal(b.rule, 'gap');
  assert.match(b.reason, /Search Console/);
  assert.equal(db.prepare("SELECT status FROM insight_state WHERE key = 'gap|răng sứ'").get().status, 'done');
  // cùng chữ đã thêm qua gợi ý Search Console (bản chính xác) vẫn thêm được bản cụm từ
  const ph = await ins.addKeyword({ query: 'răng sứ', ad_group_id: '901', match: 'PHRASE', rule: 'matchtype' });
  assert.doesNotMatch(ph.message, /đã có trong hàng chờ/);
  assert.ok(db.prepare("SELECT 1 FROM rule_actions WHERE dedupe = 'mt|901|răng sứ|PHRASE'").get());
});

test('giao diện 🔤: vẽ được khi đủ dữ liệu và khi chưa sẵn sàng', () => {
  const db = openDb(':memory:'), settings = makeSettings(db), k = seedMain(db, settings);
  const d = k.cro(R30()).matchTypes;
  globalThis.window = {};
  new Function(readFileSync(new URL('../public/cro5/matchtypes.js', import.meta.url), 'utf8'))();
  const mod = window.CRO5.find((x) => x.key === 'matchTypes');
  assert.equal(mod.slot, 'matchtypes');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pc = (v) => v == null ? '–' : (v * 100).toLocaleString('vi-VN', { maximumFractionDigits: v < 0.1 ? 1 : 0 }) + '%';
  const money = (v) => v == null ? '–' : Math.round(v).toLocaleString('vi-VN') + ' ₫', nf = (v, n = 0) => v == null ? '–' : v.toLocaleString('vi-VN', { maximumFractionDigits: n });
  const H = { esc, pc, money, nf };
  const html = mod.render(d, H, {});
  assert.ok(html.length > 500);
  assert.ok(!/undefined|NaN/.test(html), 'không có undefined / NaN');
  assert.match(html, /id="croMt"/);
  assert.match(html, /chắc chắn ≥ 95%/);
  assert.match(html, /data-mt-kw="niềng răng" data-mt-ag="901"/);
  assert.match(html, /Đã có bản cụm từ/);
  assert.match(html, /\/optimize/);
  for (const x of [{ ready: false }, { ready: false, coverage: 0.2, kwClicks: 40, advice: 'Google Ads Script chưa gửi đủ click (click_view) — dán Script bản mới, chờ 7 ngày' }, null]) {
    const h = mod.render(x, H, {});
    assert.ok(h.length > 100 && /class="card"/.test(h));
    assert.ok(!/undefined|NaN/.test(h));
  }
  // dữ liệu không ghép cặp + từ khóa chưa đồng bộ danh mục
  const h2 = mod.render({ ...d, paired: false, verdict: null, camps: [], cmp: { broad: {}, pe: {}, O: 0, E: 0, ratio: null }, broadKw: [{ ...d.broadKw[0], ad_group_id: null }] }, H, {});
  assert.match(h2, /Cần đồng bộ danh mục tài khoản/);
  assert.ok(!/undefined|NaN/.test(h2));
  delete globalThis.window;
});

test('nút "Thêm bản cụm từ": hiện đúng kết quả thật (đã thêm / vào hàng chờ / đã có / lỗi), lỗi thì mở lại nút', async () => {
  // Kết quả thật từ insights.addKeyword: vào hàng chờ (Script), trùng việc đang chờ, trùng việc cũ đã lỗi
  const db = openDb(':memory:'), settings = makeSettings(db);
  db.prepare("INSERT INTO ads_ad_groups (ad_group_id, ad_group_name, campaign_id, campaign_name) VALUES ('901','Niềng răng','111','Search')").run();
  db.prepare("INSERT INTO rule_actions (rule, kind, campaign_id, campaign_name, params, reason, dedupe, status, auto, notified, created_at, decided_at, result) VALUES ('matchtype','add_keyword','111','x','{}','r','mt|901|bọc răng|PHRASE','failed',0,1,1,1,'Google Ads API: lỗi')").run();
  const rules = makeRules({ db, settings, adsScript: { status: () => ({ connected: true, version: 7 }) } });
  const ins = makeInsights({ db, settings: { get: () => '' }, rules });
  const add = (q) => ins.addKeyword({ query: q, ad_group_id: '901', match: 'PHRASE', rule: 'matchtype' });
  const queued = await add('niềng răng'), again = await add('niềng răng'), oldFail = await add('bọc răng');
  assert.equal(queued.status, 'approved'); assert.equal(again.status, 'approved'); assert.equal(oldFail.status, 'failed');
  globalThis.window = {};
  new Function(readFileSync(new URL('../public/cro5/matchtypes.js', import.meta.url), 'utf8'))();
  const mod = window.CRO5.find((x) => x.key === 'matchTypes');
  const click = async (resp) => {
    let h; const btn = { dataset: { mtKw: 'niềng răng', mtAg: '901' }, disabled: false, textContent: 'Thêm bản cụm từ', addEventListener: (_, f) => { h = f; } };
    const toasts = [];
    mod.bind({ querySelectorAll: () => [btn] }, {}, { api: async () => resp, toast: (m) => toasts.push(m) });
    await h();
    return { btn, toast: toasts.join(' | ') };
  };
  let x = await click({ id: 5, status: 'done', message: 'Đã thêm từ khóa' });
  assert.equal(x.btn.disabled, true); assert.equal(x.btn.textContent, 'Đã thêm — nhớ tạm dừng bản rộng');
  x = await click(queued);
  assert.equal(x.btn.disabled, true); assert.match(x.btn.textContent, /^Đã vào hàng chờ — thêm xong mới tạm dừng bản rộng/);
  x = await click(again);
  assert.equal(x.btn.disabled, true); assert.match(x.btn.textContent, /^Đã có trong hàng chờ/);
  // Lỗi khi Google Ads API thực hiện / việc cũ đã lỗi, bị bỏ, hết hạn → CHƯA thêm: mở lại nút, không bảo tạm dừng bản rộng
  for (const resp of [{ id: 9, status: 'failed', message: 'Google Ads API: KEYWORD_HAS_INVALID_CHARS' }, oldFail, { status: 'rejected', message: 'đã có trong hàng chờ' }, { status: 'expired' }]) {
    x = await click(resp);
    assert.equal(x.btn.disabled, false, JSON.stringify(resp));
    assert.equal(x.btn.textContent, 'Thêm bản cụm từ');
    assert.match(x.toast, /Chưa nên tạm dừng bản rộng/);
  }
  x = await click({ id: 9, status: 'failed', message: 'Google Ads API: KEYWORD_HAS_INVALID_CHARS' });
  assert.match(x.toast, /^Chưa thêm được từ khóa: Google Ads API: KEYWORD_HAS_INVALID_CHARS/);
  x = await click(oldFail);
  assert.match(x.toast, /trước đó không thành công/);
  assert.ok(!/đã có trong hàng chờ/.test(x.toast), 'không nói "đã có trong hàng chờ" khi việc cũ đã lỗi');
  delete globalThis.window;
});
