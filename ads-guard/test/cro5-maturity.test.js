// ⏳ Doanh thu khi lead chín: chu kỳ chốt, ROAS khi chín theo chiến dịch (Chờ chín / Lỗ thật), lead treo quá chu kỳ
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { makeSettings } = await import('../src/settings.js');
const { makeKpi } = await import('../src/kpi.js');
const { makeCvr } = await import('../src/cvr.js');
const { makeRange, vnDate } = await import('../src/range.js');
const mod = await import('../src/cro5/maturity.js');

const D = 86400_000, NOW = Date.now();
const day = (n) => vnDate(NOW - n * D);
const R30 = () => makeRange(day(29), day(0));
const PHONE = '0909123456', NAME = 'Nguyễn Văn Khách', EMAIL = 'khach@example.com';
const T = (ms) => Math.round(ms);

// Kịch bản chuẩn (biên lãi 40% → hòa vốn ROAS 2,5):
// 100 khách cũ (200–120 ngày trước), 20 chốt sau 5 + 35·i/19 ngày, giá trị 5tr → p90 = 36,3, H = 37, F(37) = 18/103
// 3 khách "Đã liên hệ" tạo 70 ngày trước, cập nhật lần cuối 60 ngày trước (2 của Lan, 1 của Hùng)
// Kỳ 30 ngày: C 1tr/ngày (30 lead mở 0–29 ngày + 1 đơn 5tr), D 100k/ngày (10 lead mở 0–4 ngày + 1 đơn 5tr), E 300k/ngày (0 lead)
function seed(db, { won = 20, oldLeads = 100, value = 5_000_000, stuckAgo = 60 } = {}) {
  const ld = db.prepare("INSERT INTO leads (created_at, quality, status, value, won_at, updated_at, gclid, assigned_to, source, name, phone, email, message) VALUES (?,'ok',?,?,?,?,?,?,'web',?,?,?,'tư vấn giúp')");
  for (let k = 0; k < oldLeads; k++) {
    const c = T(NOW - (120 + (k * 80) / oldLeads) * D);
    if (k < won) { const w = T(c + (5 + (35 * k) / 19) * D); ld.run(c, 'won', value, w, w, null, 'Lan', NAME, PHONE, EMAIL); }
    else ld.run(c, 'lost', 0, null, c, null, 'Lan', NAME, PHONE, EMAIL);
  }
  for (const who of ['Lan', 'Lan', 'Hùng']) ld.run(T(NOW - 70 * D), 'contacted', 0, null, T(NOW - stuckAgo * D - 3600_000), null, who, NAME, PHONE, EMAIL);
  const ad = db.prepare('INSERT INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  const gm = db.prepare('INSERT INTO gclid_map (gclid, date, campaign_id, campaign_name) VALUES (?,?,?,?)');
  for (let i = 0; i < 30; i++) for (const [id, cost] of [['C', 1_000_000], ['D', 100_000], ['E', 300_000]]) ad.run(day(i), id, 'Chiến dịch ' + id, 'SEARCH', 'ENABLED', 1000, 10, cost, 1, 0, 0, 0);
  for (let i = 0; i < 30; i++) { gm.run('gC' + i, day(i), 'C', 'Chiến dịch C'); ld.run(T(NOW - i * D), i % 2 ? 'contacted' : 'new', 0, null, T(NOW - i * D), 'gC' + i, 'Minh', NAME, PHONE, EMAIL); }
  gm.run('gCw', day(10), 'C', 'Chiến dịch C'); ld.run(T(NOW - 10 * D), 'won', value, T(NOW - 3 * D), T(NOW - 3 * D), 'gCw', 'Minh', NAME, PHONE, EMAIL);
  for (let i = 0; i < 10; i++) { gm.run('gD' + i, day(i % 5), 'D', 'Chiến dịch D'); ld.run(T(NOW - (i % 5) * D), 'new', 0, null, T(NOW - (i % 5) * D), 'gD' + i, null, NAME, PHONE, EMAIL); }
  gm.run('gDw', day(2), 'D', 'Chiến dịch D'); ld.run(T(NOW - 2 * D), 'won', value, T(NOW - D), T(NOW - D), 'gDw', 'Minh', NAME, PHONE, EMAIL);
}
// Vài lượt vào web trong 4 tuần qua để bản tin thứ Hai có dữ liệu
function sessions(db) {
  const s = db.prepare('INSERT INTO sessions (id, visitor_id, landing_url, device, started_at, webdriver, fraud_score) VALUES (?,?,?,?,?,0,0)');
  for (let i = 1; i <= 20; i++) s.run('s' + i, 'v' + i, 'https://nk.vn/', 'mobile', T(NOW - i * D));
}
const fresh = (opts, kpiOpts = {}) => { const db = openDb(':memory:'), settings = makeSettings(db); seed(db, opts); return { db, k: makeKpi({ db, settings, ...kpiOpts }) }; };

test('chu kỳ chốt: p90 = 36,3 ngày → H = 37; lead quá chu kỳ còn rất ít khả năng chốt', () => {
  const db = openDb(':memory:'); seed(db);
  const ctx = makeCvr({ db }).ctx, cy = mod.cycleStats(ctx);
  assert.equal(cy.ready, true);
  assert.equal(cy.sample, 20);
  assert.ok(Math.abs(cy.p90 - 36.3) < 0.05, `p90 = ${cy.p90}`);
  assert.equal(cy.H, 37);
  assert.equal(cy.matured, 103);
  assert.equal(cy.account.n, 103);
  assert.ok(Math.abs(cy.account.pInf - 20 / 103) < 1e-9);
  assert.equal(cy.short, false);
  // F(37) = 18/103 → P(tuổi ≥ H) = (20 − 18) / (103 − 18) ≈ 0,0235
  assert.ok(Math.abs(mod.pOpen(cy.account, 50) - 2 / 85) < 1e-9);
  assert.ok(mod.pOpen(cy.account, 50) < 0.05);
  assert.ok(Math.abs(mod.pOpen(cy.account, 0) - 20 / 103) < 1e-9, 'lead mới: khả năng chốt = tỉ lệ chốt chung');
  assert.equal(mod.pOpen({ n: 10, pInf: 1, delays: Array(10).fill(1), H: 14 }, 20), 0, '1 − F ≤ 0 → 0, không chia cho 0');
  assert.equal(mod.pOpen(null, 5), 0);
});

test('ROAS khi chín theo chiến dịch: C lỗ thật, D chờ chín, E tốn tiền không khách = lỗ thật; lead treo theo sale', () => {
  const { k } = fresh();
  const R = R30(), m = k.cro(R).maturity;
  assert.equal(m.ready, true);
  assert.equal(m.horizon, 37);
  assert.equal(m.p90, 36.3);
  assert.equal(m.n, 103);
  assert.equal(m.be, 2.5);
  assert.equal(m.unmatched, 0);
  assert.equal(m.aov, 5_000_000);
  const C = m.rows.find((r) => r.id === 'C'), Dd = m.rows.find((r) => r.id === 'D'), E = m.rows.find((r) => r.id === 'E');
  assert.equal(m.rows[0].id, 'C', 'sắp theo chi phí');
  // C
  assert.equal(C.leads, 31); assert.equal(C.wonNow, 1); assert.equal(C.revNow, 5_000_000);
  assert.ok(C.expWon > 3 && C.expWon < 5, `C.expWon = ${C.expWon}`);
  assert.ok(C.roasMature > C.roasNow && C.roasMature < 2.5);
  assert.equal(C.label, 'loss');
  // D
  assert.ok(Math.abs(Dd.roasNow - 5 / 3) < 1e-6);
  assert.ok(Dd.roasNow < 2.5 && Dd.roasMature >= 2.5);
  assert.equal(Dd.label, 'wait');
  assert.equal(Dd.until, vnDate(R.until + 37 * D));
  // E: 21% chi phí, 0 khách → lỗ thật (không bị gắn "Ổn")
  assert.equal(E.leads, 0); assert.equal(E.expWon, 0); assert.equal(E.label, 'loss');
  // tổng
  assert.equal(m.total.cost, 42_000_000);
  assert.equal(m.total.wonNow, 2);
  assert.ok(Math.abs(m.total.expWon - (C.expWon + Dd.expWon)) < 1e-9);
  assert.ok(m.total.roasMature > m.total.roasNow);
  assert.equal(m.total.tailWon, 0, 'kỳ 30 ngày < H: không có lead quá chu kỳ');
  // lead treo: chỉ 3 lead "Đã liên hệ" không cập nhật quá 37 ngày, theo tên sale
  assert.equal(m.stuck.n, 3);
  assert.equal(m.stuck.horizon, 37);
  assert.equal(m.stuck.oldestDays, 60);
  assert.deepEqual(m.stuck.bySale, [{ who: 'Lan', n: 2 }, { who: 'Hùng', n: 1 }]);
  assert.ok(m.stuck.remain > 0 && m.stuck.remain < 3 * 0.05 * 5_000_000, 'giá trị còn lại tính theo mô hình, không phải n × tỉ lệ chốt × giá trị đơn');
  assert.ok(m.notes.some((n) => /100 ngày/.test(n)));
  // không tạo cơ hội "+ khách" (đây là doanh thu)
  assert.ok(!k.cro(R).opportunities.some((o) => /chín|maturity/i.test(`${o.kind} ${o.title}`)));
});

test('KPI: mature_roas cho kỳ đang xem (null ở chuỗi 8 tuần), stuck_leads là số hiện tại', () => {
  const { k } = fresh();
  const R = R30(), m = k.cro(R).maturity;
  assert.ok(Math.abs(k.values(R).v.mature_roas - m.total.roasMature) < 1e-9);
  assert.equal(k.values(R, { light: true }).v.mature_roas, null);
  assert.equal(k.values(R, { days: 7 }).v.mature_roas, null);
  const b = k.board(R, { now: NOW });
  const mr = b.items.find((x) => x.id === 'mature_roas'), sl = b.items.find((x) => x.id === 'stuck_leads');
  assert.ok(mr && sl);
  assert.ok(Math.abs(mr.value - m.total.roasMature) < 1e-9);
  assert.equal(mr.target.min, 2.5);
  assert.ok(mr.trend.every((v) => v == null), 'không tính cho chuỗi 8 tuần');
  assert.equal(mr.signal, null);
  assert.equal(sl.value, 3);
  assert.equal(sl.snap, true);
  // chưa có lead nào → stuck_leads = null
  const db2 = openDb(':memory:'), k2 = makeKpi({ db: db2, settings: makeSettings(db2) });
  assert.equal(k2.board(R, { now: NOW, trend: false }).items.find((x) => x.id === 'stuck_leads').value, null);
});

test('chưa đủ dữ liệu: < 10 đơn có ngày chốt → không kết luận, lead treo tính mốc 60 ngày', () => {
  const { k } = fresh({ won: 4 });
  const R = R30(), m = k.cro(R).maturity;
  assert.equal(m.ready, false);
  assert.equal(m.sample, 6, '4 đơn cũ + 2 đơn của kỳ (đã lùi về cả 12 tháng)');
  assert.equal(m.rows, undefined);
  assert.equal(k.values(R).v.mature_roas, null);
  assert.equal(m.stuck.horizon, 60);
  assert.equal(m.stuck.n, 3);
  assert.equal(m.stuck.remain, null);
});

test('chưa đủ dữ liệu: đủ đơn nhưng < 30 khách đã chín → không kết luận', () => {
  const { k } = fresh({ oldLeads: 24 });
  const m = k.cro(R30()).maturity;
  assert.equal(m.sample, 20);
  assert.equal(m.matured, 27);
  assert.equal(m.ready, false);
});

test('dữ liệu ngắn: chưa đủ 10 đơn của khách đến trước 90 ngày → lùi về 12 tháng, ghi chú chu kỳ có thể bị đánh giá thấp', () => {
  const db = openDb(':memory:'), settings = makeSettings(db);
  const ld = db.prepare("INSERT INTO leads (created_at, quality, status, value, won_at, updated_at) VALUES (?,'ok',?,?,?,?)");
  for (let k = 0; k < 40; k++) {
    const c = T(NOW - (50 + k) * D);
    if (k < 12) { const w = T(c + (2 + k) * D); ld.run(c, 'won', 3_000_000, w, w); } else ld.run(c, 'lost', 0, null, c);
  }
  const m = makeKpi({ db, settings }).cro(R30()).maturity;
  assert.equal(m.ready, true);
  assert.equal(m.short, true);
  assert.equal(m.horizon, 14, 'chu kỳ ngắn vẫn tối thiểu 14 ngày');
  assert.ok(m.notes.some((n) => /đánh giá thấp/.test(n)));
});

test('thiếu giá trị đơn: mọi đơn = 0 và chưa đặt giá trị đơn TB → "Thiếu giá trị đơn", không quy ra tiền', () => {
  const { k } = fresh({ value: 0 });
  const R = R30(), m = k.cro(R).maturity;
  assert.equal(m.ready, true);
  assert.equal(m.aov, null);
  assert.equal(m.total.expRev, null);
  assert.equal(m.total.roasMature, null);
  assert.ok(m.total.expWon > 0, 'vẫn ước tính được số đơn');
  assert.ok(m.rows.every((r) => r.label === 'noval'));
  assert.equal(k.values(R).v.mature_roas, null);
  assert.ok(m.notes.some((n) => /giá trị đơn/.test(n)));
  assert.equal(m.stuck.remain, null);
  assert.ok(!/₫/.test(mod.weekly(m)), 'bản tin bỏ phần tiền khi chưa có giá trị đơn');
  // có giá trị đơn trung bình ở 💼 Kinh doanh → dùng làm giá trị đơn
  const { k: k2 } = fresh({ value: 0 }, { business: { cfg: () => ({ margin: 40, repeat: 1, fee: 0, aov: 4_000_000, goals: {} }) } });
  const m2 = k2.cro(R).maturity;
  assert.equal(m2.aov, 4_000_000);
  assert.equal(m2.aovSrc, 'biz');
  assert.ok(m2.total.expRev > 0);
});

test('hơn nửa khách chưa gắn được chiến dịch → không gắn "Lỗ thật"', () => {
  const { db, k } = fresh();
  const ld = db.prepare("INSERT INTO leads (created_at, quality, status, source) VALUES (?,'ok','new','call')");
  for (let i = 0; i < 50; i++) ld.run(T(NOW - (i % 29) * D));
  const m = k.cro(R30()).maturity;
  assert.ok(m.unmatched > 0.5);
  assert.ok(m.rows.every((r) => r.label !== 'loss'));
  assert.equal(m.rows.find((r) => r.id === 'C').label, 'few');
  assert.equal(m.rows.find((r) => r.id === 'D').label, 'wait', 'chờ chín không phụ thuộc phần chưa gắn');
  assert.ok(m.notes.some((n) => /Hơn nửa khách/.test(n)));
});

test('gắn chiến dịch: mã click, utm_campaign theo tên (không phân biệt hoa thường, dấu, gạch nối) hoặc theo mã chiến dịch', () => {
  const { db, k } = fresh();
  const ld = db.prepare("INSERT INTO leads (created_at, quality, status, utm_campaign, source) VALUES (?,'ok','new',?,'web')");
  ld.run(T(NOW - D), 'chiến dịch d'); ld.run(T(NOW - D), 'D'); ld.run(T(NOW - D), 'khuyen-mai-thang-12');
  // tên viết tay không dấu như 📡 chiến dịch vẫn gắn được
  ld.run(T(NOW - D), 'chien-dich-d'); ld.run(T(NOW - D), 'Chien_dich_D');
  const m = k.cro(R30()).maturity;
  assert.equal(m.rows.find((r) => r.id === 'D').leads, 15);
  assert.ok(Math.abs(m.unmatched - 1 / 47) < 1e-9);
  const m5 = { ids: new Set(['123']), byName: new Map(), byNm: new Map([['tim kiem', '123']]), names: new Map() };
  assert.equal(mod.campaignKeyOf({ utm: 'tim-kiem' }, m5), '123');
  assert.equal(mod.campaignKeyOf({ utm: 'Tìm  Kiếm!' }, m5), '123');
  assert.equal(mod.campaignKeyOf({ utm: '---' }, m5), null);
  const maps = { ids: new Set(['123']), byName: new Map([['Tìm kiếm', '123'], ['tìm kiếm', '123']]), names: new Map() };
  assert.equal(mod.campaignKeyOf({ cid: '9', utm: 'Tìm kiếm' }, maps), '9', 'mã click được ưu tiên');
  assert.equal(mod.campaignKeyOf({ utm: ' TÌM KIẾM ' }, maps), '123');
  assert.equal(mod.campaignKeyOf({ utm: '123' }, maps), '123');
  assert.equal(mod.campaignKeyOf({ utm: '456' }, maps), null);
  assert.equal(mod.campaignKeyOf({}, maps), null);
});

test('chiến dịch Google không trả mã click (PMax/YouTube trên iPhone) + có khách chưa gắn được → không gắn "Lỗ thật"', () => {
  const { db, k } = fresh();
  const ad = db.prepare('INSERT INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  const gm = db.prepare('INSERT INTO gclid_map (gclid, date, campaign_id, campaign_name) VALUES (?,?,?,?)');
  // P: 300 click, 9tr, không có mã click nào; C được bổ sung mã click cho đủ phủ (Search)
  for (let i = 0; i < 30; i++) ad.run(day(i), 'P', 'PMax P', 'PERFORMANCE_MAX', 'ENABLED', 1000, 10, 300_000, 1, 0, 0, 0);
  for (let j = 0; j < 270; j++) gm.run('gCx' + j, day(j % 30), 'C', 'Chiến dịch C');
  // 10 khách thật của P đến không có mã click (gbraid), 3 đã mua → không gắn được chiến dịch, nhưng < nửa số khách
  const ld = db.prepare("INSERT INTO leads (created_at, quality, status, value, won_at, updated_at, source) VALUES (?,'ok',?,?,?,?,'web')");
  for (let i = 0; i < 10; i++) { const t = T(NOW - (i + 1) * D); ld.run(t, i < 3 ? 'won' : 'new', i < 3 ? 5_000_000 : 0, i < 3 ? t + 3600_000 : null, t); }
  const m = k.cro(R30()).maturity, P = m.rows.find((r) => r.id === 'P'), C = m.rows.find((r) => r.id === 'C');
  assert.ok(m.unmatched > 0 && m.unmatched <= 0.5, `unmatched = ${m.unmatched}`);
  assert.equal(P.leads, 0);
  assert.equal(P.label, 'few', 'thiếu mã click → chưa kết luận lỗ');
  assert.equal(P.nocov, true);
  assert.equal(C.nocov, false);
  assert.equal(C.label, 'loss', 'chiến dịch đủ mã click vẫn lỗ thật');
  assert.ok(m.notes.some((n) => /không trả mã click/.test(n)));
  assert.ok(!/PMax P/.test(mod.weekly(m) || ''), 'bản tin không báo lỗ thật cho P');
  // E (spec): 0 mã click nhưng KHÔNG có khách nào chưa gắn được → vẫn "Lỗ thật" (xem test ROAS khi chín)
});

test('đơn đã chốt chưa nhập giá trị → tạm tính bằng giá trị đơn trung bình, không làm chiến dịch thành "Lỗ thật"', () => {
  const { db, k } = fresh();
  const ad = db.prepare('INSERT INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  const gm = db.prepare('INSERT INTO gclid_map (gclid, date, campaign_id, campaign_name) VALUES (?,?,?,?)');
  const ld = db.prepare("INSERT INTO leads (created_at, quality, status, value, won_at, updated_at, gclid, source) VALUES (?,'ok',?,?,?,?,?,'web')");
  // G: 12tr, 26 khách: 6 đã chốt nhưng sale không nhập giá trị (0), 20 đang "Đã liên hệ"
  for (let i = 0; i < 30; i++) ad.run(day(i), 'G', 'Chiến dịch G', 'SEARCH', 'ENABLED', 1000, 1, 400_000, 1, 0, 0, 0);
  for (let i = 0; i < 26; i++) { const t = T(NOW - (i % 28) * D - 3600_000); gm.run('gG' + i, day(i % 28), 'G', 'Chiến dịch G'); ld.run(t, i < 6 ? 'won' : 'contacted', 0, i < 6 ? t + 1000 : null, t, 'gG' + i); }
  const m = k.cro(R30()).maturity, G = m.rows.find((r) => r.id === 'G');
  assert.equal(m.aov, 5_000_000);
  assert.equal(G.wonNow, 6);
  assert.equal(G.revNow, 0, 'doanh thu đã có vẫn là số sale nhập');
  assert.equal(G.label, 'ok');
  assert.ok(Math.abs(G.roasNow - 2.5) < 1e-9, `G.roasNow = ${G.roasNow}`);
  assert.equal(G.revImp, 30_000_000);
  assert.ok(G.roasMature > G.roasNow);
  assert.equal(m.total.revImp, 30_000_000);
  assert.ok(Math.abs(m.total.roasNow - (m.total.revNow + 30_000_000) / m.total.cost) < 1e-9);
  assert.ok(m.notes.some((n) => /^6 đơn đã chốt chưa nhập giá trị/.test(n)));
  assert.ok(!/Chiến dịch G/.test(mod.weekly(m) || ''));
  // chốt đơn (dù chưa nhập giá trị) không làm ROAS khi chín giảm so với để lead mở
  db.prepare("UPDATE leads SET status = 'contacted', won_at = NULL, updated_at = ? WHERE gclid IN ('gG0','gG1','gG2','gG3','gG4','gG5')").run(Date.now() + 1);
  const G0 = k.cro(R30()).maturity.rows.find((r) => r.id === 'G');
  assert.ok(G.roasMature > G0.roasMature, `${G.roasMature} > ${G0.roasMature}`);
});

test('chiến dịch có ≥ 30 khách và ≥ 5 đơn đã chín → dùng chu kỳ chốt riêng', () => {
  const { db, k } = fresh();
  const ld = db.prepare("INSERT INTO leads (created_at, quality, status, value, won_at, gclid) VALUES (?,'ok',?,?,?,?)");
  const gm = db.prepare('INSERT INTO gclid_map (gclid, date, campaign_id, campaign_name) VALUES (?,?,?,?)');
  // C: 40 khách 40–79 ngày trước, 20 chốt ngay hôm sau → tỉ lệ chốt 50%, chốt nhanh
  for (let i = 0; i < 40; i++) { const c = T(NOW - (40 + i) * D); gm.run('gCo' + i, day(40 + i), 'C', 'Chiến dịch C'); ld.run(c, i < 20 ? 'won' : 'lost', i < 20 ? 5_000_000 : 0, i < 20 ? c + D : null, 'gCo' + i); }
  const m = k.cro(R30()).maturity, C = m.rows.find((r) => r.id === 'C'), Dd = m.rows.find((r) => r.id === 'D');
  assert.equal(C.own, true);
  assert.equal(Dd.own, false);
  // lead C ≥ 1 ngày tuổi đã qua gần hết chu kỳ riêng → chỉ lead 0 ngày tuổi còn khả năng cao
  assert.ok(C.expWon < 2, `C.expWon = ${C.expWon}`);
});

test('khoảng ngày đã cũ (quá chu kỳ chốt) → không còn "Chờ chín"', () => {
  const db = openDb(':memory:'), settings = makeSettings(db);
  seed(db);
  // chiến dịch F chạy 160–131 ngày trước: 1 khách chốt (ROAS hiện tại thấp), lead còn lại đều "Không mua"
  const R = makeRange(day(160), day(131));
  const ad = db.prepare('INSERT INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  for (let i = 131; i <= 160; i++) ad.run(day(i), 'F', 'Chiến dịch F', 'SEARCH', 'ENABLED', 1000, 10, 100_000, 1, 0, 0, 0);
  const m = makeKpi({ db, settings }).cro(R).maturity;
  assert.equal(m.mature, false);
  assert.ok(m.rows.every((r) => r.label !== 'wait'));
});

test('bản tin thứ Hai: đơn dự kiến khi chín + lead treo; bỏ dòng khi chưa đủ dữ liệu và không có lead treo', () => {
  const { db, k } = fresh();
  sessions(db);
  const w = k.croWeekly(NOW);
  assert.ok(w && /⏳ Lead 4 tuần qua dự kiến thêm ~[\d,]+ đơn \(≈ [\d.]+ ₫\) khi chín; 3 lead "Đã liên hệ" treo quá 37 ngày/.test(w), w);
  assert.ok(/Lỗ thật kể cả khi lead chín: "Chiến dịch C"/.test(w));
  assert.equal(mod.weekly({ ready: false, stuck: { n: 0, horizon: 60 } }), null);
  assert.equal(mod.weekly({ ready: false }), null);
  assert.equal(mod.weekly({ ready: false, stuck: { n: 2, horizon: 60 } }), '⏳ 2 lead "Đã liên hệ" treo quá 60 ngày.');
  assert.equal(mod.weekly({ ready: false }, {}), null);
});

test('ghi nhớ: sale cập nhật lead → tính lại ngay, không đợi hết phút', () => {
  const { db, k } = fresh();
  const R = R30();
  assert.equal(k.cro(R).maturity.stuck.n, 3);
  db.prepare("UPDATE leads SET updated_at = ? WHERE status = 'contacted' AND assigned_to = 'Hùng'").run(Date.now() + 1); // như leads.update: ghi thời điểm cập nhật
  assert.equal(k.cro(R).maturity.stuck.n, 2);
});

test('không lộ thông tin khách: kết quả chỉ có số tổng hợp và tên sale', () => {
  const { k } = fresh();
  const R = R30(), s = JSON.stringify(k.cro(R).maturity) + JSON.stringify(k.values(R).v) + String(mod.weekly(k.cro(R).maturity));
  for (const bad of [PHONE, NAME, EMAIL, 'tư vấn giúp']) assert.ok(!s.includes(bad), `lộ ${bad}`);
  assert.ok(s.includes('Lan'), 'tên sale được phép');
});

test('giao diện: vẽ thẻ khi có dữ liệu, khi chưa đủ dữ liệu và khi mục lỗi', () => {
  globalThis.window = {};
  new Function(readFileSync(new URL('../public/cro5/maturity.js', import.meta.url), 'utf8'))();
  const ui = window.CRO5.find((m) => m.key === 'maturity');
  assert.equal(ui.slot, 'maturity');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pc = (v) => (v == null ? '–' : (v * 100).toLocaleString('vi-VN', { maximumFractionDigits: v < 0.1 ? 1 : 0 }) + '%');
  const money = (v) => (v == null ? '–' : Math.round(v).toLocaleString('vi-VN') + ' ₫');
  const nf = (v, k = 0) => (v == null ? '–' : v.toLocaleString('vi-VN', { maximumFractionDigits: k }));
  const H = { esc, pc, money, nf };
  const ok = (html) => { assert.ok(typeof html === 'string' && html.length > 50); assert.ok(!/undefined|NaN/.test(html), html); assert.ok(html.includes('<div class="card"')); return html; };
  const { k } = fresh();
  const d = k.cro(R30());
  const h = ok(ui.render(d.maturity, H, d));
  assert.ok(h.includes('Lỗ thật') && h.includes('Chờ chín đến') && h.includes('Lan') && h.includes('<div class="tbl"><table>'));
  // link mở sẵn danh sách "Đã liên hệ", toàn bộ thời gian, cũ nhất trước (khách treo ngoài 30 ngày mặc định)
  assert.ok(h.includes('href="/leads?status=contacted&amp;range=all&amp;order=old"'), 'link danh sách khách');
  assert.ok(!h.includes(PHONE) && !h.includes(NAME));
  ok(ui.render({ ready: false }, H, {}));
  const { k: k2 } = fresh({ won: 4 });
  const h2 = ok(ui.render(k2.cro(R30()).maturity, H, {}));
  assert.ok(h2.includes('Chưa đủ dữ liệu') && h2.includes('60 ngày'));
  const { k: k3 } = fresh({ value: 0 });
  ok(ui.render(k3.cro(R30()).maturity, H, {}));
  ui.bind({}, d.maturity, H, d);
  // tên chiến dịch có ký tự HTML được thoát
  const x = { ...d.maturity, rows: [{ ...d.maturity.rows[0], name: '<img src=x>' }] };
  assert.ok(!ok(ui.render(x, H, d)).includes('<img src=x>'));
});
