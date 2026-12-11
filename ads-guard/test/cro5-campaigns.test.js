// Google báo vs khách thật theo chiến dịch: học sai / lệch cả tài khoản / lệch click cuối / thiếu mã click / ít dữ liệu
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { makeSettings } = await import('../src/settings.js');
const { makeKpi } = await import('../src/kpi.js');
const { makeRange, vnDate } = await import('../src/range.js');
const mod = await import('../src/cro5/campaigns.js');

const D = 86400_000, NOW = Date.now();
const day = (n) => vnDate(NOW - n * D);
const at = (n, h = 10) => Date.parse(day(n) + 'T00:00:00+07:00') + h * 3600_000;
const R30 = () => makeRange(day(29), day(0));
const PHONE = '0909123456', NAME = 'Nguyễn Văn Khách';

// conv: chuyển đổi Google báo mỗi ngày của từng chiến dịch; map: có ghi gclid_map hay không; from: ngày gần nhất có số liệu (chiến dịch đã xoá / đồng bộ trễ)
function ads(db, camps) {
  const ad = db.prepare('INSERT INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  const gm = db.prepare('INSERT INTO gclid_map (gclid, date, campaign_id, campaign_name) VALUES (?,?,?,?)');
  for (const c of camps) {
    for (let i = c.from || 0; i < 30; i++) ad.run(day(i), c.id, c.name || c.id, c.ch, c.status || 'ENABLED', 300, c.clicks ?? 3, c.cost ?? 1_000_000, typeof c.conv === 'function' ? c.conv(i) : c.conv, 0, 0, 0);
    if (c.map !== false) for (let k = 1; k <= 40; k++) gm.run(`g${c.id}${k}`, day(k % 30), c.id, c.name || c.id);
  }
}
let seq = 0;
// một khách: phiên riêng + khách riêng; before = gclid của một lượt click trước đó (5 ngày trước) của cùng khách; gbraid: click iPhone không có gclid
function lead(db, { gclid, gbraid = null, n = 1 + (seq % 27), quality = 'ok', status = 'new', value = 0, before = null, bot = false }) {
  const id = 's' + ++seq, vid = 'v' + seq, t = at(n);
  const ses = db.prepare('INSERT INTO sessions (id, visitor_id, gclid, gbraid, landing_url, device, started_at, webdriver, fraud_score) VALUES (?,?,?,?,?,?,?,?,0)');
  if (before) ses.run(id + 'b', vid, before, null, 'https://nk.vn/', 'mobile', t - 5 * D, 0);
  ses.run(id, vid, gclid, gbraid, 'https://nk.vn/', 'mobile', t - 60_000, bot ? 1 : 0);
  db.prepare("INSERT INTO leads (session_id, visitor_id, gclid, created_at, quality, status, value, source, phone, name) VALUES (?,?,?,?,?,?,?,'web',?,?)")
    .run(id, vid, gclid, t, quality, status, value, PHONE, NAME);
}
// Kịch bản chuẩn: S (Tìm kiếm) Google báo 1/ngày, 30 khách thật (3 chốt); P (PMax) Google báo 4/ngày, 10 khách thật + 10 rác
function main(db, { sName = 'S' } = {}) {
  ads(db, [{ id: 'S', name: sName, ch: 'SEARCH', conv: 1 }, { id: 'P', ch: 'PERFORMANCE_MAX', conv: 4 }]);
  for (let k = 1; k <= 30; k++) lead(db, { gclid: 'gS' + k, status: k <= 3 ? 'won' : 'contacted', value: k <= 3 ? 5_000_000 : 0 });
  for (let k = 1; k <= 20; k++) lead(db, { gclid: 'gP' + k, quality: k <= 10 ? 'ok' : 'spam' });
}
const fresh = (seedFn) => { const db = openDb(':memory:'), settings = makeSettings(db); seedFn(db); return { db, kpi: makeKpi({ db, settings }) }; };
const row = (c, id) => c.rows.find((r) => r.id === id);
// giao diện dùng chung cho các test
const H = {
  esc: (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])),
  pc: (v) => (v == null ? '–' : (v * 100).toLocaleString('vi-VN', { maximumFractionDigits: v < 0.1 ? 1 : 0 }) + '%'),
  money: (v) => (v == null ? '–' : Math.round(v).toLocaleString('vi-VN') + ' ₫'),
  nf: (v, k = 0) => (v == null ? '–' : v.toLocaleString('vi-VN', { maximumFractionDigits: k })),
};
const ui = () => { globalThis.window = {}; new Function(readFileSync(new URL('../public/cro5/campaigns.js', import.meta.url), 'utf8'))(); return window.CRO5.find((m) => m.key === 'campaigns'); };

test('chiến dịch: PMax Google học sai, Search ổn, gộp theo loại, cơ hội, KPI, 🔎 Cơ hội, bản tin', () => {
  const { db, kpi } = fresh((db) => {
    main(db);
    // chuyển đổi đã gửi về Google: 8 đã gửi, 2 trùng SĐT (cố ý không gửi), 1 chưa quá 1 ngày → không tính
    const cv = db.prepare('INSERT INTO conversions (gclid, created_at, uploaded_to_ads, suspicious) VALUES (?,?,?,0)');
    for (let k = 1; k <= 8; k++) cv.run('gS' + k, at(3), 1);
    for (let k = 9; k <= 10; k++) cv.run('gS' + k, at(3), 2);
    cv.run('gS11', NOW - 3600_000, 0);
    db.prepare("INSERT INTO ads_conv_actions (id, name, status, type, category, primary_goal, conv) VALUES ('1','Cuộc gọi từ quảng cáo','ENABLED','AD_CALL','PHONE_CALL_LEAD',1,5)").run();
  });
  kpi.saveCfg({ brand: 'nha khoa kim' }); // đã nhập tên thương hiệu → S thật sự được kiểm tra không phải thương hiệu
  const R = R30(), r = kpi.cro(R), c = r.campaigns;
  assert.equal(c.ready, true);
  assert.equal(c.adLeads, 50);
  assert.equal(c.matched, 50);
  assert.equal(c.unmatched, 0);
  const P = row(c, 'P'), S = row(c, 'S');
  assert.equal(P.verdict, 'misled');
  assert.ok(Math.abs(P.ratio - 12) < 1e-9, `P.ratio = ${P.ratio}`);
  assert.equal(P.junkRate, 0.5);
  assert.equal(P.Vt, 10);
  assert.equal(P.type, 'PMax');
  assert.equal(S.verdict, 'ok');
  assert.equal(S.W, 3);
  assert.equal(S.Rev, 15_000_000);
  assert.equal(S.cps, 10_000_000);
  assert.equal(S.n, 8, 'bỏ lead trùng SĐT và chuyển đổi chưa quá 1 ngày');
  assert.equal(S.upRate, 1);
  assert.ok(c.byType.some((g) => g.type === 'PMax' && g.verdicts.misled === 1));
  assert.ok(c.byType.some((g) => g.type === 'Tìm kiếm'));
  assert.equal(c.total.cost, 60_000_000);
  assert.deepEqual(c.best, { id: 'S', name: 'S', cplReal: 1_000_000, brandChecked: true, isChecked: false });
  assert.ok(c.rows.every((x) => x.running === true));
  assert.deepEqual(c.hidden, ['Cuộc gọi từ quảng cáo']);
  assert.equal(c.rows[0].cost, 30_000_000);
  // cơ hội: dời 30% tiền từ P sang S → 0,3 × 30tr / (1,15 × 1tr) − 0,3 × 10 ≈ 4,8 khách / tháng
  const o = r.opportunities.find((x) => x.kind === 'campaign');
  assert.ok(o, 'có cơ hội campaign');
  assert.equal(o.extra, 4.8);
  assert.ok(o.value > 0);
  assert.match(o.title, /"P"/);
  assert.match(o.detail, /Google báo 120 chuyển đổi/);
  assert.match(o.how, /^Bước 1: bật gửi chuyển đổi/, 'P chưa gửi được chuyển đổi → làm bước gửi trước');
  assert.match(o.how, /chuyển 30% ngân sách sang "S", 2 tuần/);
  assert.equal(o.link, '/convert#phan-tich');
  assert.equal(c.opportunities, undefined, 'cơ hội không lặp trong dữ liệu mục');
  // KPI
  const v = kpi.values(R).v;
  assert.ok(Math.abs(v.misled_spend - 0.5) < 1e-9);
  assert.equal(kpi.values(R, { light: true }).v.misled_spend, null);
  const item = kpi.board(R, { trend: false }).items.find((x) => x.id === 'misled_spend');
  assert.ok(item && Math.abs(item.value - 0.5) < 1e-9 && item.status === 'bad');
  // 🔎 Cơ hội → Đo lường
  const ins = mod.insights(kpi.croModule('campaigns', R), R);
  assert.equal(ins.length, 1);
  assert.equal(ins[0].key, 'camp|P');
  assert.equal(ins[0].kind, 'campaign');
  assert.equal(ins[0].tab, 'measure');
  assert.equal(ins[0].priority, 8e11);
  assert.deepEqual(ins[0].actions, ['task', 'dismiss']);
  // bản tin thứ Hai
  const w = kpi.croWeekly(NOW);
  assert.match(w, /📡 Chiến dịch Google học sai: "P" \(Google báo gấp [\d,]+ lần khách thật có chạm\)/);
  // không lộ thông tin khách
  const json = JSON.stringify({ c, o, ins, w });
  assert.ok(!json.includes(PHONE) && !json.includes(NAME) && !json.includes('Khách"'));
});

test('chiến dịch: đã gửi đủ chuyển đổi → hướng dẫn đổi mục tiêu ngay; chiến dịch thương hiệu không nhận thêm tiền', () => {
  const a = fresh((db) => {
    main(db);
    const cv = db.prepare('INSERT INTO conversions (gclid, created_at, uploaded_to_ads, suspicious) VALUES (?,?,1,0)');
    for (let k = 1; k <= 10; k++) cv.run('gP' + k, at(3));
  });
  const o = a.kpi.cro(R30()).opportunities.find((x) => x.kind === 'campaign');
  assert.match(o.how, /^Google Ads → Công cụ → Chuyển đổi → Mục tiêu tùy chỉnh/);
  // S là chiến dịch thương hiệu → không có chiến dịch nhận thêm tiền → không cộng khách, nhưng P vẫn hiện ở bảng và 🔎 Cơ hội
  const b = fresh((db) => main(db, { sName: 'Search - Thương hiệu' }));
  const R = R30(), r = b.kpi.cro(R);
  assert.equal(row(r.campaigns, 'P').verdict, 'misled');
  assert.equal(r.campaigns.best, null);
  assert.ok(!r.opportunities.some((x) => x.kind === 'campaign'));
  assert.equal(mod.insights(b.kpi.croModule('campaigns', R), R).length, 1);
});

test('chiến dịch: chỉ ghép được 40% khách → chưa kết luận, không có cơ hội', () => {
  const { kpi } = fresh((db) => {
    ads(db, [{ id: 'S', ch: 'SEARCH', conv: 1 }, { id: 'P', ch: 'PERFORMANCE_MAX', conv: 4 }]);
    for (let k = 1; k <= 30; k++) lead(db, { gclid: 'gX' + k }); // mã click không có trong gclid_map
    for (let k = 1; k <= 20; k++) lead(db, { gclid: 'gP' + k });
  });
  const R = R30(), r = kpi.cro(R), c = r.campaigns;
  assert.equal(c.ready, false);
  assert.ok(c.rows.every((x) => x.verdict === 'na'));
  assert.match(c.note, /Mới ghép được 40%/);
  assert.ok(!r.opportunities.some((x) => x.kind === 'campaign'));
  assert.equal(kpi.values(R).v.misled_spend, null);
  assert.deepEqual(mod.insights(c, R), []);
  assert.equal(mod.weekly(c), null);
});

test('chiến dịch: lệch click cuối — khách từng bấm PMax rồi quay lại qua Search vẫn tính cho PMax', () => {
  const { kpi } = fresh((db) => {
    ads(db, [{ id: 'S', ch: 'SEARCH', conv: 1 }, { id: 'P', ch: 'PERFORMANCE_MAX', conv: (i) => (i % 2 ? 1 : 0) }]); // P: 0,5/ngày → 15
    for (let k = 1; k <= 30; k++) lead(db, { gclid: 'gS' + k });
    for (let k = 1; k <= 10; k++) lead(db, { gclid: 'gS' + (30 + k), before: 'gP' + k });
    for (let k = 11; k <= 12; k++) lead(db, { gclid: 'gP' + k });
  });
  const c = kpi.cro(R30()).campaigns, P = row(c, 'P');
  assert.equal(c.ready, true);
  assert.equal(P.G, 15);
  assert.equal(P.V, 2);
  assert.equal(P.Vt, 12);
  assert.notEqual(P.verdict, 'misled', 'luật cũ (G/V = 7,5) sẽ báo nhầm');
  assert.equal(row(c, 'S').Vt, 40);
});

test('chiến dịch: cả tài khoản cùng lệch → "Lệch cả tài khoản", không giao việc riêng', () => {
  const { kpi } = fresh((db) => {
    ads(db, [{ id: 'S', ch: 'SEARCH', conv: 3 }, { id: 'P', ch: 'PERFORMANCE_MAX', conv: 2 }]);
    for (let k = 1; k <= 30; k++) lead(db, { gclid: 'gS' + k });
    for (let k = 1; k <= 20; k++) lead(db, { gclid: 'gP' + k });
  });
  const R = R30(), r = kpi.cro(R), c = r.campaigns;
  assert.equal(row(c, 'S').verdict, 'acct');
  assert.equal(row(c, 'P').verdict, 'acct');
  assert.match(row(c, 'P').fix, /Đo lường/);
  assert.ok(!r.opportunities.some((x) => x.kind === 'campaign'));
  assert.equal(kpi.values(R).v.misled_spend, 0);
  assert.deepEqual(mod.insights(kpi.croModule('campaigns', R), R), []);
});

test('chiến dịch: PMax không có mã click → "Thiếu mã click", lead chưa ghép chia cho chiến dịch có mã', () => {
  const { kpi } = fresh((db) => {
    ads(db, [{ id: 'S', ch: 'SEARCH', conv: 1 }, { id: 'P', ch: 'PERFORMANCE_MAX', conv: 4, map: false }]);
    for (let k = 1; k <= 30; k++) lead(db, { gclid: 'gS' + k });
    for (let k = 1; k <= 20; k++) lead(db, { gclid: 'gP' + k, quality: k <= 10 ? 'ok' : 'spam' });
  });
  const c = kpi.cro(R30()).campaigns, P = row(c, 'P'), S = row(c, 'S');
  assert.equal(c.ready, true);
  assert.equal(c.unmatched, 10);
  assert.equal(P.verdict, 'nocov');
  assert.equal(P.cov, 0);
  assert.match(P.fix, /utm_campaign=\{campaignid\}/);
  assert.equal(S.Vadj, 40, '10 khách chưa ghép chia hết cho S (chiến dịch duy nhất có mã click)');
  assert.equal(P.Vadj, 0);
});

test('chiến dịch: ít số liệu thì không kết luận; rác mà Google không đếm → vấn đề nguồn traffic', () => {
  const { kpi } = fresh((db) => {
    ads(db, [{ id: 'S', ch: 'SEARCH', conv: 1 }, { id: 'P', ch: 'PERFORMANCE_MAX', conv: (i) => (i < 8 ? 1 : 0) },
      { id: 'D', ch: 'DISPLAY', conv: 0 }, { id: 'T', ch: 'VIDEO', cost: 3000, clicks: 0, conv: 0, map: false }]);
    for (let k = 1; k <= 30; k++) lead(db, { gclid: 'gS' + k });
    for (let k = 1; k <= 3; k++) lead(db, { gclid: 'gP' + k }); // G = 8, V = 3: gấp 2,7 lần nhưng có thể do ngẫu nhiên
    for (let k = 1; k <= 12; k++) lead(db, { gclid: 'gD' + k, quality: k <= 6 ? 'ok' : 'spam' });
    lead(db, { gclid: 'gS31', bot: true }); // lượt vào của bot: không phải khách thật, tính là rác
  });
  const c = kpi.cro(R30()).campaigns;
  const P = row(c, 'P');
  assert.equal(row(c, 'S').V, 30);
  assert.equal(row(c, 'S').J, 1);
  assert.equal(c.ready, true);
  assert.ok(P.ratio > 2);
  assert.equal(P.sure, false);
  assert.equal(P.verdict, 'ok');
  assert.equal(row(c, 'D').verdict, 'junk');
  assert.equal(row(c, 'T').verdict, 'few');
  assert.equal(row(c, 'T').type, 'YouTube');
  assert.equal(row(c, 'T').cov, null);
  // Poisson một phía: P(X ≤ 3 | λ = 8/1,4) ≈ 0,18 → chưa chắc; P(X ≤ 0 | λ = 5/1,4) ≈ 0,028 → chắc
  assert.ok(Math.abs(mod.poissonCdf(3, 8 / 1.4) - 0.1795) < 0.002);
  assert.ok(mod.poissonCdf(0, 5 / 1.4) < 0.05);
  assert.ok(mod.poissonCdf(900, 1000 / 1.4) > 0.99 && mod.poissonCdf(500, 1000 / 1.4) < 1e-6, 'λ lớn không tràn số');
});

test('chiến dịch: chưa đủ khách / chưa có dữ liệu Google Ads → báo thiếu gì', () => {
  const a = fresh((db) => {
    ads(db, [{ id: 'S', ch: 'SEARCH', conv: 1 }]);
    for (let k = 1; k <= 5; k++) lead(db, { gclid: 'gS' + k });
  });
  const c = a.kpi.cro(R30()).campaigns;
  assert.equal(c.ready, false);
  assert.match(c.note, /Mới có 5 khách/);
  const b = fresh(() => {});
  const e = b.kpi.cro(R30()).campaigns;
  assert.equal(e.ready, false);
  assert.deepEqual(e.rows, []);
  assert.match(e.note, /Google Ads/);
  assert.equal(b.kpi.values(R30()).v.misled_spend, null);
});

test('chiến dịch: lead chưa ghép chia theo số click CHƯA có mã — PMax phủ 40% không bị kết luận học sai nhầm', () => {
  const { kpi } = fresh((db) => {
    ads(db, [{ id: 'S', ch: 'SEARCH', clicks: 10, conv: (i) => (i < 6 ? 2 : 1), map: false }, { id: 'P', ch: 'PERFORMANCE_MAX', clicks: 10, conv: (i) => (i < 15 ? 2 : 1), map: false }]);
    const gm = db.prepare('INSERT INTO gclid_map (gclid, date, campaign_id, campaign_name) VALUES (?,?,?,?)');
    for (let k = 0; k < 300; k++) gm.run('gS' + k, day(k % 30), 'S', 'S'); // S: 300 click, 100% có mã
    for (let k = 0; k < 120; k++) gm.run('gP' + k, day(k % 30), 'P', 'P'); // P: 300 click, 40% có mã (còn lại là iPhone gbraid)
    for (let k = 0; k < 30; k++) lead(db, { gclid: 'gS' + k }); // S: 30 khách → Google ÷ thật = 36 ÷ 30 = 1,2
    for (let k = 0; k < 12; k++) lead(db, { gclid: 'gP' + k }); // P: 12 khách có mã + 18 khách iPhone → 45 ÷ 30 = 1,5 (dưới 2 lần)
    for (let k = 0; k < 18; k++) lead(db, { gclid: null, gbraid: 'gb' + k });
  });
  const r = kpi.cro(R30()), c = r.campaigns, P = row(c, 'P'), S = row(c, 'S');
  assert.equal(c.ready, true);
  assert.equal(c.unmatched, 18);
  assert.equal(P.cov, 0.4);
  assert.equal(P.Vadj, 30, '18 khách chưa ghép về hết P (180 click chưa có mã), S không có click nào thiếu mã');
  assert.equal(S.Vadj, 30);
  assert.ok(Math.abs(P.ratio - 1.5) < 1e-9, `P.ratio = ${P.ratio}`);
  assert.notEqual(P.verdict, 'misled');
  assert.ok(!r.opportunities.some((x) => x.kind === 'campaign'));
});

test('chiến dịch: chỉ dùng utm_campaign={campaignid} (không có click_view) → vẫn đủ độ phủ để kết luận; cả tài khoản không có mã click → nhắc Script', () => {
  const { kpi } = fresh((db) => {
    ads(db, [{ id: '1111111', name: 'Search', ch: 'SEARCH', clicks: 10, conv: 1, map: false }, { id: '2222222', name: 'PMax', ch: 'PERFORMANCE_MAX', clicks: 10, conv: 4, map: false },
      { id: '3333333', name: 'Hiển thị', ch: 'DISPLAY', clicks: 10, conv: 0, map: false }]);
    const ses = db.prepare("INSERT INTO sessions (id, visitor_id, gclid, utm_source, utm_medium, utm_campaign, landing_url, device, started_at, webdriver, fraud_score) VALUES (?,?,?,'google','cpc',?,'https://nk.vn/','mobile',?,0,0)");
    const ld = db.prepare("INSERT INTO leads (session_id, visitor_id, gclid, utm_source, utm_campaign, created_at, quality, status, source) VALUES (?,?,?,'google',?,?,?,'new','web')");
    let s = 0;
    const visit = (cid, q) => { const id = 'u' + ++s, t = at(1 + (s % 27)); ses.run(id, 'uv' + s, 'gu' + s, cid, t - 60_000); if (q) ld.run(id, 'uv' + s, 'gu' + s, cid, t, q); };
    for (let k = 0; k < 30; k++) visit('1111111', 'ok');
    for (let k = 0; k < 20; k++) visit('2222222', k < 10 ? 'ok' : 'spam');
    for (let k = 0; k < 250; k++) { visit('1111111'); visit('2222222'); } // lượt vào không để lại thông tin (mỗi click ≈ 1 lượt vào)
  });
  const R = R30(), c = kpi.cro(R).campaigns, S = row(c, '1111111'), P = row(c, '2222222'), Dp = row(c, '3333333');
  assert.equal(c.ready, true);
  assert.equal(c.matched, 50);
  assert.ok(P.cov >= 0.3 && S.cov >= 0.3, `cov S ${S.cov} P ${P.cov}`);
  assert.equal(P.verdict, 'misled');
  assert.equal(S.verdict, 'ok');
  assert.equal(Dp.verdict, 'nocov');
  assert.match(Dp.fix, /chưa nhận được mã click nào/);
  assert.match(Dp.fix, /dán Script bản mới \(có click_view\).*Google Ads API/);
  assert.match(Dp.fix, /utm_campaign=\{campaignid\}/, 'chiến dịch này chưa có utm → vẫn gợi ý thêm utm');
  assert.ok(Math.abs(kpi.values(R).v.misled_spend - 1 / 3) < 1e-9);
});

test('chiến dịch: chưa nhập tên thương hiệu → không khẳng định "không phải thương hiệu", ước lượng khách thêm không thổi phồng', () => {
  const seed = (db) => {
    ads(db, [{ id: 'K', name: 'Nha Khoa Kim', ch: 'SEARCH', cost: 200_000, conv: 1 }, { id: 'S', name: 'Trồng răng Implant', ch: 'SEARCH', conv: 1 }, { id: 'P', ch: 'PERFORMANCE_MAX', conv: 4 }]);
    for (let k = 1; k <= 25; k++) lead(db, { gclid: 'gK' + k });
    for (let k = 1; k <= 25; k++) lead(db, { gclid: 'gS' + k });
    for (let k = 1; k <= 20; k++) lead(db, { gclid: 'gP' + k, quality: k <= 10 ? 'ok' : 'spam' });
  };
  const a = fresh(seed), all = a.kpi.cro(R30()), c = all.campaigns;
  assert.deepEqual(c.best, { id: 'K', name: 'Nha Khoa Kim', cplReal: 240_000, brandChecked: false, isChecked: false });
  const o = all.opportunities.find((x) => x.kind === 'campaign');
  // ước lượng theo chi phí/khách bình quân (1,1tr) thay vì 240k của chiến dịch có thể là thương hiệu: 0,3 × 30tr / (1,15 × 1,1tr) − 0,3 × 10 ≈ 4,1 (không phải 29,6)
  assert.equal(c.avgCpl, 1_100_000);
  assert.equal(o.extra, 4.1);
  assert.match(o.how, /chuyển 30% ngân sách sang "Nha Khoa Kim" \(nếu đó không phải chiến dịch tên thương hiệu\)/);
  const h1 = ui().render(c, H, all);
  assert.match(h1, /chưa biết có phải chiến dịch thương hiệu — nhập tên thương hiệu ở 🎯 Mục tiêu/);
  assert.ok(!h1.includes('không phải từ khóa thương hiệu') && !h1.includes('chưa bão hòa'), 'không khẳng định điều chưa kiểm tra');
  // đã nhập thương hiệu + có tỉ lệ hiển thị → K bị loại (thương hiệu), S được kiểm tra đủ
  const b = fresh((db) => { seed(db); const is = db.prepare('INSERT INTO ads_is_daily (date, campaign_id, impressions, search_is) VALUES (?,?,?,?)'); for (let i = 0; i < 30; i++) is.run(day(i), 'S', 100, 0.5); });
  b.kpi.saveCfg({ brand: 'Nha Khoa Kim' });
  const all2 = b.kpi.cro(R30());
  assert.deepEqual(all2.campaigns.best, { id: 'S', name: 'Trồng răng Implant', cplReal: 1_200_000, brandChecked: true, isChecked: true });
  assert.match(all2.opportunities.find((x) => x.kind === 'campaign').how, /sang "Trồng răng Implant", 2 tuần/);
  assert.match(ui().render(all2.campaigns, H, all2), /\/khách thật, không phải từ khóa thương hiệu, chưa bão hòa\)/);
});

test('chiến dịch: chiến dịch Tìm kiếm đang tạm dừng không được chọn để nhận thêm tiền', () => {
  const { kpi } = fresh((db) => {
    ads(db, [{ id: 'S', ch: 'SEARCH', status: 'PAUSED', conv: 1 }, { id: 'A', ch: 'SEARCH', cost: 1_500_000, conv: 1 }, { id: 'P', ch: 'PERFORMANCE_MAX', conv: 4 }]);
    for (let k = 1; k <= 30; k++) lead(db, { gclid: 'gS' + k }); // S rẻ nhất (1tr/khách) nhưng đã tạm dừng
    for (let k = 1; k <= 30; k++) lead(db, { gclid: 'gA' + k });
    for (let k = 1; k <= 20; k++) lead(db, { gclid: 'gP' + k, quality: k <= 10 ? 'ok' : 'spam' });
  });
  kpi.saveCfg({ brand: 'nha khoa kim' });
  const r = kpi.cro(R30()), c = r.campaigns, P = row(c, 'P');
  assert.equal(row(c, 'S').running, false);
  assert.equal(row(c, 'S').verdict, 'ok');
  assert.equal(c.best.id, 'A');
  assert.equal(P.verdict, 'misled');
  assert.match(P.fix, /chuyển 30% ngân sách sang "A"/);
  assert.ok(!P.fix.includes('sang "S"'));
  const o = r.opportunities.find((x) => x.kind === 'campaign');
  assert.match(o.how, /sang "A"/);
});

test('chiến dịch: chiến dịch đã xoá (dòng cuối vẫn ghi ENABLED) → không giao việc, không nhận thêm tiền; đồng bộ trễ 2 ngày vẫn là đang chạy', () => {
  const { kpi } = fresh((db) => {
    ads(db, [{ id: 'S', name: 'Search A', ch: 'SEARCH', conv: 1 }, { id: 'P', name: 'PMax cu', ch: 'PERFORMANCE_MAX', from: 12, cost: 2_000_000, conv: 6 },
      { id: 'B', name: 'Search B', ch: 'SEARCH', from: 12, cost: 200_000, conv: 1 }, { id: 'L', name: 'Search tre', ch: 'SEARCH', from: 2, conv: 1 }]);
    for (let k = 1; k <= 25; k++) lead(db, { gclid: 'gS' + k });
    for (let k = 1; k <= 8; k++) lead(db, { gclid: 'gP' + k, n: 12 + k });
    for (let k = 1; k <= 10; k++) lead(db, { gclid: 'gB' + k, n: 12 + k });
    for (let k = 1; k <= 25; k++) lead(db, { gclid: 'gL' + k, n: 2 + (k % 25) });
  });
  const R = R30(), all = kpi.cro(R), c = all.campaigns, P = row(c, 'P');
  assert.equal(c.ready, true);
  assert.equal(P.status, 'ENABLED');
  assert.equal(P.running, false, 'xoá 12 ngày trước: không còn dòng mới');
  assert.equal(row(c, 'B').running, false);
  assert.equal(row(c, 'L').running, true, 'trễ 2 ngày so với ngày mới nhất vẫn là đang chạy');
  assert.equal(P.verdict, 'misled');
  assert.match(P.fix, /đã ngừng chạy/);
  assert.equal(c.best.id, 'L', 'B rẻ nhất nhưng đã xoá');
  assert.ok(!all.opportunities.some((x) => x.kind === 'campaign'));
  assert.deepEqual(mod.insights(kpi.croModule('campaigns', R), R), []);
  const h = ui().render(c, H, all);
  assert.match(h, /PMax cu <span class="badge b-muted">ngừng chạy<\/span>/);
  assert.ok(!/Search A <span class="badge/.test(h));
});

test('giao diện: nhãn ⏳ lead chín theo từng chiến dịch cạnh kết luận', () => {
  const { kpi } = fresh((db) => main(db));
  const all = kpi.cro(R30());
  const mat = { rows: [{ id: 'P', label: 'loss', until: null }, { id: 'S', label: 'wait', until: '2027-01-05' }] };
  const html = ui().render(all.campaigns, H, { ...all, maturity: mat });
  assert.match(html, /<span class="badge b-red"[^>]*>Lỗ thật<\/span>/);
  assert.match(html, /<span class="badge b-blue"[^>]*>Chờ chín đến 05\/01<\/span>/);
  assert.match(html, /chia theo số click chưa có mã click/);
  const h0 = ui().render(all.campaigns, H, { ...all, maturity: { rows: [{ id: 'P', label: 'ok' }, { id: 'S', label: 'few' }] } });
  assert.ok(!/Chờ chín|Lỗ thật/.test(h0), 'nhãn khác không hiện');
  assert.ok(!/Chờ chín|Lỗ thật|undefined|NaN/.test(ui().render(all.campaigns, H)), 'không có all vẫn vẽ được');
});

test('giao diện: vẽ bảng chiến dịch và trạng thái chưa đủ dữ liệu', () => {
  globalThis.window = {};
  new Function(readFileSync(new URL('../public/cro5/campaigns.js', import.meta.url), 'utf8'))();
  const ui = window.CRO5.find((m) => m.key === 'campaigns');
  assert.equal(ui.slot, 'campaigns');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const pc = (v) => (v == null ? '–' : (v * 100).toLocaleString('vi-VN', { maximumFractionDigits: v < 0.1 ? 1 : 0 }) + '%');
  const money = (v) => (v == null ? '–' : Math.round(v).toLocaleString('vi-VN') + ' ₫');
  const nf = (v, k = 0) => (v == null ? '–' : v.toLocaleString('vi-VN', { maximumFractionDigits: k }));
  const H = { esc, pc, money, nf };
  const ok = (html) => { assert.equal(typeof html, 'string'); assert.ok(html.length > 50); assert.ok(!/undefined|NaN/.test(html), html); };
  const { kpi } = fresh((db) => main(db, { sName: 'S <b>&' }));
  const all = kpi.cro(R30());
  const html = ui.render(all.campaigns, H, all);
  ok(html);
  assert.match(html, /Google học sai/);
  assert.match(html, /Cộng PMax/);
  assert.match(html, /S &lt;b&gt;&amp;/, 'tên chiến dịch được escape');
  assert.ok(!html.includes('<b>&'));
  ok(ui.render({ ready: false }, H, {}));
  // chưa ghép đủ nhưng đã có chi phí → vẫn hiện bảng kèm lời nhắc
  const nr = fresh((db) => { ads(db, [{ id: 'S', ch: 'SEARCH', conv: 1 }]); for (let k = 1; k <= 3; k++) lead(db, { gclid: 'gS' + k }); });
  const h2 = ui.render(nr.kpi.cro(R30()).campaigns, H, {});
  ok(h2);
  assert.match(h2, /Chưa đủ dữ liệu/);
  assert.match(h2, /Mới có 3 khách/);
  ui.bind(null, all.campaigns, H, all);
});
