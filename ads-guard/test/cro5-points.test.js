// 🎛️ Nút liên hệ nào hiệu quả: bấm / 100 lượt xem theo trang × thiết bị, ra khách, rác, bấm gọi → cuộc gọi, kiểm tra link gọi
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { makeSettings } = await import('../src/settings.js');
const { makeKpi } = await import('../src/kpi.js');
const { makeLeads } = await import('../src/leads.js');
const { makeRange, vnDate } = await import('../src/range.js');
const mod = await import('../src/cro5/points.js');

const D = 86400_000, MIN = 60_000, NOW = Date.now();
const day = (n) => vnDate(NOW - n * D);
const R30 = () => makeRange(day(29), day(0));
const MAIN = '0909123456', POOL = ['0901000001', '0901000002', '0901000003'];
const NAME = 'Nguyễn Văn Khách', CPH = '0987'; // số khách: 0987xxxxxx / 0912xxxxxx
const SESSION = { mode: 'session', main: MAIN, pool: POOL };

// Bộ dựng dữ liệu: mỗi lượt truy cập cách nhau 50 phút (2–24 ngày trước) → số theo dõi không bị cấp lại trong 15 phút
function mk({ calls = SESSION, widget = { phone: MAIN } } = {}) {
  const db = openDb(':memory:'), settings = makeSettings(db);
  settings.set({ calls: JSON.stringify(calls), widget: JSON.stringify(widget) });
  const leads = makeLeads(db);
  let seq = 0, k = 0, ph = 0;
  const S = {
    db, settings, leads, kpi: () => makeKpi({ db, settings }),
    visit(page, dev, { gclid = true, bot = false, gap = 50 } = {}) {
      const id = 's' + ++seq, t = NOW - 2 * D - seq * gap * MIN;
      db.prepare('INSERT INTO sessions (id, visitor_id, gclid, landing_url, device, started_at, webdriver, fraud_score) VALUES (?,?,?,?,?,?,?,0)').run(id, 'v' + id, gclid ? 'g' + id : null, 'https://nk.vn' + page, dev, t, bot ? 1 : 0);
      db.prepare("INSERT INTO pages (sid, pid, url) VALUES (?, 'p1', ?)").run(id, 'https://nk.vn' + page);
      return { id, t, page };
    },
    conv(s, name, meta = null, dt = MIN) {
      return Number(db.prepare('INSERT INTO conversions (session_id, name, page_url, meta, created_at) VALUES (?,?,?,?,?)').run(s.id, name, 'https://nk.vn' + s.page, meta ? JSON.stringify(meta) : null, s.t + dt).lastInsertRowid);
    },
    lease(s) { const n = POOL[k++ % 3]; db.prepare("INSERT INTO number_leases (number, sid, gclid, source, at) VALUES (?,?,?,'ads',?)").run(n, s.id, 'g' + s.id, s.t + 1000); return n; },
    // bấm nút gọi (lượt đã được giữ số → link đã đổi sang số theo dõi)
    callClick(s, { leased = true, tel, name = 'call_click' } = {}) { const n = leased ? S.lease(s) : null; S.conv(s, name, name === 'call_click' ? { tel: tel ?? n ?? MAIN } : { open: true }); },
    // cuộc gọi tổng đài báo về, khớp lượt truy cập (kèm lead 'call' như calls.webhook)
    call(s, { status = 'answered', won = false } = {}) {
      const t = s.t + MIN + 30_000, caller = CPH + String(100000 + ++ph);
      const lid = db.prepare("INSERT INTO leads (session_id, source, form, phone, name, created_at, quality, status, value, won_at) VALUES (?, 'call', 'call-tracking', ?, ?, ?, 'ok', ?, ?, ?)")
        .run(s.id, caller, NAME, t, won ? 'won' : 'new', won ? 5_000_000 : 0, won ? t + D : null).lastInsertRowid;
      db.prepare('INSERT INTO calls (ext_id, caller, called, started_at, duration, status, session_id, lead_id, created_at) VALUES (?,?,?,?,?,?,?,?,?)').run('x' + s.id, caller, POOL[0], t, 60, status, s.id, lid, t);
    },
    // gửi form → lead chấm tự động (spam → conversions.suspicious = 1, như thật)
    form(s, formId, { spam = false } = {}) {
      const cid = S.conv(s, 'form_submit', { form: formId });
      leads.insert({ conv_id: cid, session_id: s.id, name: NAME, phone: spam ? '0999999999' : '0912' + String(100000 + ++ph), source: 'web', form: formId }, null, s.t + MIN);
      return cid;
    },
    widgetEv(s, form) { db.prepare("INSERT INTO page_events (sid, page, name, form, at) VALUES (?, ?, 'widget', ?, ?)").run(s.id, 'https://nk.vn' + s.page, form, s.t + 2 * MIN); },
  };
  return S;
}
const many = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));

// Kịch bản chuẩn:
//  '/' điện thoại 230 lượt xem: 23 bấm gọi (13 thành cuộc gọi, 3 chốt), form popup 10 lần (6 rác), 5 bấm Zalo, 3 bấm nút nổi Form
//  '/bang-gia' điện thoại 100 lượt xem: 2 bấm gọi (đều thành cuộc gọi) + 4 form báo giá → nút gọi ít được bấm
//  '/' máy tính 300 lượt xem: 30 bấm gọi, chỉ 3 thành cuộc gọi
function main(S) {
  const home = many(230, () => S.visit('/', 'mobile')), bg = many(100, () => S.visit('/bang-gia', 'mobile')), desk = many(300, () => S.visit('/', 'desktop'));
  home.slice(0, 23).forEach((s, i) => { S.callClick(s); if (i < 13) S.call(s, { status: i < 2 ? 'missed' : 'answered', won: i >= 10 }); });
  S.conv(home[0], 'call_tracked', { duration: 60 }, 90_000); // do webhook tạo, không phải lượt bấm
  S.callClick(home[0], { leased: false, tel: POOL[0] }); // bấm lần 2 cùng lượt → vẫn 1 lượt, 1 cuộc gọi
  home.slice(30, 40).forEach((s, i) => S.form(s, 'popup', { spam: i < 6 }));
  home.slice(50, 55).forEach((s) => S.conv(s, 'zalo_click'));
  home.slice(60, 63).forEach((s) => S.widgetEv(s, 'widget_form'));
  bg.slice(0, 2).forEach((s) => { S.callClick(s); S.call(s); });
  bg.slice(10, 14).forEach((s) => S.form(s, 'bao-gia'));
  desk.slice(0, 30).forEach((s, i) => { S.callClick(s); if (i < 3) S.call(s); });
  return { home, bg, desk };
}
const row = (p, key, page, dev = 'mobile') => p.rows.find((r) => r.key === key && r.page === page && r.dev === dev);

test('nút liên hệ: bấm/100 lượt xem, ra khách, rác, bấm gọi → cuộc gọi, cơ hội, KPI, bản tin', () => {
  const S = mk();
  main(S);
  const kpi = S.kpi(), R = R30(), r = kpi.cro(R), p = r.points;
  assert.equal(p.ready, true);
  assert.equal(p.views, 630);
  // nút gọi '/' điện thoại: đếm theo lượt truy cập (lượt bấm 2 lần vẫn 1)
  const hc = row(p, 'call_click', '/');
  assert.equal(hc.views, 230);
  assert.equal(hc.sessions, 23);
  assert.equal(hc.clicks, 24);
  assert.equal(hc.measured, 23);
  assert.equal(hc.ok, 13);
  assert.equal(hc.calls.connected, 13);
  assert.equal(hc.calls.answered, 11);
  assert.equal(hc.calls.missed, 2);
  assert.ok(Math.abs(hc.connectRate - 13 / 23) < 1e-9);
  assert.ok(Math.abs(hc.per100 - 10) < 1e-9);
  assert.ok(!hc.flags.includes('low'));
  assert.equal(hc.won, 3);
  assert.equal(hc.rev, 15_000_000);
  assert.ok(Math.abs(hc.close - 3 / 13) < 1e-9, 'có đơn chốt và ≥ 5 khách → hiện cột chốt');
  // '/bang-gia' điện thoại: 2/100 so với trung bình 7,6 → ít bấm thật (kiểm định) và tổng liên hệ của trang thấp
  const bc = row(p, 'call_click', '/bang-gia');
  assert.equal(bc.views, 100);
  assert.ok(Math.abs(bc.per100 - 2) < 1e-9);
  assert.ok(bc.flags.includes('low'), JSON.stringify(bc));
  assert.ok(Math.abs(p.avg.call.mobile - 25 / 330 * 100) < 1e-9);
  assert.ok(bc.pageContact < p.devContact.mobile);
  // form popup: 6/10 rác dù lead rác đã làm conversions.suspicious = 1
  assert.equal(S.db.prepare('SELECT COUNT(*) n FROM conversions WHERE suspicious = 1').get().n, 6);
  const fp = row(p, 'form_submit:popup', '/');
  assert.equal(fp.label, '📝 Form "popup"');
  assert.equal(fp.ok, 4);
  assert.equal(fp.junk, 6);
  assert.equal(fp.junkRate, 0.6);
  assert.ok(fp.flags.includes('junk'));
  // Zalo / nút nổi Form: chỉ đếm bấm, kết quả null (không phải 0)
  const z = row(p, 'zalo_click', '/');
  assert.equal(z.sessions, 5);
  assert.equal(z.ok, null);
  assert.equal(z.okRate, null);
  const wf = row(p, 'widget_form', '/');
  assert.equal(wf.type, 'other');
  assert.equal(wf.ok, null);
  assert.ok(!p.rows.some((x) => x.key === 'call_tracked' || x.key === 'conv_other'), 'call_tracked không phải lượt bấm');
  // bấm gọi → cuộc gọi theo thiết bị
  assert.equal(p.calls.session, true);
  assert.deepEqual(p.calls.byDev.mobile, { sessions: 25, connected: 15, answered: 13, missed: 2, connectRate: 0.6 });
  assert.equal(p.calls.byDev.desktop.sessions, 30);
  assert.ok(Math.abs(p.calls.byDev.desktop.connectRate - 0.1) < 1e-9);
  assert.equal(p.calls.leadPerCall, 1);
  assert.deepEqual(p.calls.notes, []);
  assert.deepEqual(p.telIssues, []);
  assert.equal(p.advice.length, 3);
  assert.match(p.advice[0], /^Form "popup" ra 60% rác/);
  assert.match(p.advice[1], /máy tính chỉ 10% lượt bấm gọi/);
  assert.match(p.advice[2], /chưa kịp chốt/);
  // cơ hội: đưa nút gọi lên ở /bang-gia trên điện thoại; đổi nút gọi trên máy tính
  const cta = r.opportunities.find((o) => o.kind === 'cta');
  assert.ok(cta, JSON.stringify(r.opportunities.map((o) => o.kind)));
  assert.match(cta.title, /nút gọi .*\/bang-gia trên điện thoại/);
  // 100 × (7,58 × 0,8 − 2) / 100 × 0,6 (lead / lượt bấm gọi đo được) ≈ 2,4 khách / tháng
  assert.ok(Math.abs(cta.extra - 2.4) < 0.051, `cta.extra = ${cta.extra}`);
  assert.ok(!r.opportunities.some((o) => o.kind === 'cta' && /trang chủ/.test(o.title)));
  const dk = r.opportunities.find((o) => o.kind === 'deskcall');
  assert.ok(dk);
  assert.equal(dk.extra, 7.5, '30 × (0,6 − 0,1) × 0,5 × 1');
  assert.equal(dk.sure, true);
  // KPI: chỉ tính điện thoại, lượt đã giữ số; chuỗi 8 tuần vẫn tính (truy vấn nhẹ)
  assert.equal(kpi.values(R).v.call_connect, 0.6);
  assert.equal(kpi.values(R, { light: true }).v.call_connect, 0.6);
  assert.equal(kpi.values(R).v.call_connect, p.calls.byDev.mobile.connectRate, 'KPI khớp bảng');
  const g = kpi.glossary().flatMap((x) => x.items).find((x) => x.id === 'call_connect');
  assert.ok(g && /số điện thoại theo lượt click/.test(g.need));
  // bản tin thứ Hai
  const w = kpi.croWeekly(NOW);
  assert.match(w, /🎛️ Nút gọi ở trang \/bang-gia trên điện thoại ít được bấm: 2\/100 lượt xem/);
  assert.match(w, /☎️ Trên máy tính chỉ 10%/);
  // không lộ số / tên khách
  const json = JSON.stringify(p) + JSON.stringify(r.opportunities) + w;
  assert.ok(!json.includes(NAME));
  assert.ok(!/0987\d{6}|0912\d{6}|0999999999/.test(json));
});

test('kiểm tra link gọi: sai định dạng, không đổi số theo dõi, gõ nhầm, số lạ; 1900 và +84 (0) không báo nhầm', () => {
  const S = mk();
  const v = (page, n, dev = 'mobile') => many(n, () => S.visit(page, dev, { gclid: false }));
  v('/lien-he', 40).slice(0, 1).forEach((s) => S.callClick(s, { leased: false, tel: '0909%20123%20465' }));
  v('/chi-nhanh', 40).slice(0, 3).forEach((s) => S.callClick(s, { leased: false, tel: '0909.999.888' }));
  const home = v('/', 40);
  S.callClick(home[0], { leased: false, tel: '1900 1234' });
  S.callClick(home[1], { leased: false, tel: '+84 (0) 909 123 456;ext=12' });
  S.callClick(home[2], { leased: false, tel: '%2B84909123456' });
  v('/sai', 40).slice(0, 2).forEach((s, i) => S.callClick(s, { leased: false, tel: i ? '%E0%A4%A' : '0909 12' }));
  // lượt từ quảng cáo đã giữ số nhưng link vẫn là số chính → không đổi sang số theo dõi
  const km = many(40, () => S.visit('/khuyen-mai', 'mobile'));
  km.slice(0, 5).forEach((s) => S.callClick(s, { tel: MAIN }));
  km.slice(5, 7).forEach((s) => S.callClick(s));
  const p = S.kpi().cro(R30()).points;
  const kinds = p.telIssues.map((x) => `${x.kind}:${x.page}`);
  assert.deepEqual(kinds, ['format:/sai', 'format:/sai', 'noswap:/khuyen-mai', 'typo:/lien-he', 'other:/chi-nhanh'], JSON.stringify(p.telIssues));
  const typo = p.telIssues.find((x) => x.kind === 'typo');
  assert.equal(typo.tel, '0909 123 465');
  assert.equal(typo.near, '0909 123 456');
  assert.match(typo.text, /gần giống số 0909 123 456, có thể gõ nhầm/);
  const ns = p.telIssues.find((x) => x.kind === 'noswap');
  assert.equal(ns.clicks, 5);
  assert.match(ns.text, /không được đổi sang số theo dõi/);
  assert.equal(p.telIssues.find((x) => x.kind === 'other').clicks, 3);
  assert.ok(!p.telIssues.some((x) => x.page === '/'), '1900 1234, +84 (0) …;ext, %2B84… đều hợp lệ');
  // 🔎 Cơ hội: chỉ lỗi chắc chắn (sai định dạng / gõ nhầm / không đổi số), có nút giao việc
  const ins = mod.insights(p);
  assert.deepEqual(ins.map((x) => x.kind), ['measure', 'measure', 'conv', 'measure']);
  assert.ok(ins.every((x) => x.tab === 'measure' && x.actions.includes('task') && x.key.startsWith('tel|')));
  // bản tin: lỗi link gọi được báo kể cả khi chưa đủ lượt xem để so sánh nút
  const w = mod.weekly(p);
  assert.match(w[0], /^🎛️ Link gọi cần sửa: Trang \/sai có link gọi/);
  assert.match(w[0], /và 3 chỗ khác/);
});

test('kiểm tra link gọi sau khi Sếp thay kho số: lượt cũ hiện số cũ đã giữ vẫn là đã đổi đúng; link còn số chính vẫn báo', () => {
  const S = mk();
  // trong kỳ: 6 lượt quảng cáo ở /bang-gia được giữ số kho CŨ, link đổi đúng sang số đã giữ
  many(40, () => S.visit('/bang-gia', 'mobile')).slice(0, 6).forEach((s) => S.callClick(s));
  // 5 lượt ở /khuyen-mai đã giữ số nhưng link vẫn là số chính → lỗi thật
  many(40, () => S.visit('/khuyen-mai', 'mobile')).slice(0, 5).forEach((s) => S.callClick(s, { tel: MAIN }));
  S.settings.set({ calls: JSON.stringify({ ...SESSION, pool: ['0902000001', '0902000002', '0902000003'] }) });
  const k = S.kpi(), r = k.cro(R30()), p = r.points;
  assert.deepEqual(p.telIssues.map((x) => `${x.kind}:${x.page}`), ['noswap:/khuyen-mai'], JSON.stringify(p.telIssues));
  assert.ok(!mod.insights(p).some((x) => /bang-gia/.test(JSON.stringify(x))), 'không giao việc sửa link ở /bang-gia');
  assert.ok(!(mod.weekly(p) || []).some((x) => /bang-gia/.test(x)));
});

test('kiểm tra link gọi khi chưa cài số nào: chỉ báo gõ nhầm so với số bấm nhiều nhất, không báo số chi nhánh', () => {
  const S = mk({ calls: { mode: 'off' }, widget: {} });
  const v = (page, n) => many(n, () => S.visit(page, 'mobile', { gclid: false }));
  v('/', 40).slice(0, 5).forEach((s) => S.callClick(s, { leased: false, tel: MAIN }));
  v('/x', 40).slice(0, 1).forEach((s) => S.callClick(s, { leased: false, tel: '0909123465' }));
  v('/y', 40).slice(0, 3).forEach((s) => S.callClick(s, { leased: false, tel: '0288888888' }));
  const p = S.kpi().cro(R30()).points;
  assert.deepEqual(p.telIssues.map((x) => `${x.kind}:${x.page}`), ['typo:/x']);
  // chưa bật số theo lượt click: KHÔNG ước lượng tỉ lệ thành cuộc gọi
  assert.equal(p.calls.session, false);
  assert.equal(p.calls.byDev.mobile.sessions, 9);
  assert.equal(p.calls.deskShare, 0);
  assert.match(p.calls.notes[0], /Bật số theo lượt click/);
  assert.equal(p.calls.byDev.mobile.connectRate, undefined);
});

test('chưa đủ dữ liệu: không có lượt xem / ít lượt xem / chưa bật số theo lượt click', () => {
  const e = mk({ calls: { mode: 'off' }, widget: {} }), k = e.kpi(), R = R30();
  const p = k.cro(R).points;
  assert.equal(p.ready, false);
  assert.deepEqual(p.rows, []);
  assert.match(p.note, /Chưa có lượt xem trang nào/);
  assert.equal(k.values(R).v.call_connect, null);
  assert.equal(mod.weekly(p), null);
  assert.ok(!k.cro(R).opportunities.some((o) => o.kind === 'cta' || o.kind === 'deskcall'));
  const f = mk();
  many(100, () => f.visit('/', 'mobile')).slice(0, 5).forEach((s) => { f.callClick(s); f.call(s); });
  const q = f.kpi().cro(R).points;
  assert.equal(q.ready, false);
  assert.match(q.note, /Mới có 100 lượt xem/);
  assert.equal(q.calls.byDev.mobile.connectRate, null, 'dưới 10 lượt bấm gọi → chưa kết luận');
  assert.equal(f.kpi().values(R).v.call_connect, null);
});

test('ngưỡng an toàn: ít lượt xem, chênh do ngẫu nhiên, khách chuyển sang nút khác, ít lead, ít lượt bấm trên máy tính', () => {
  const S = mk(), V = (page, n, dev = 'mobile') => many(n, () => S.visit(page, dev, { gap: 10 }));
  const a = V('/a', 100), b = V('/b', 100), c = V('/c', 99), d = V('/d', 1000), e = V('/e', 200);
  // '/a' 3/100: dưới nửa trung bình (≈ 7,3) nhưng z ≈ −1,7 → có thể do ngẫu nhiên, chưa kết luận
  a.slice(0, 3).forEach((s) => S.callClick(s)); b.slice(0, 4).forEach((s) => S.callClick(s));
  // '/c' 1/99: z ≈ −2,5 và tổng liên hệ thấp, nhưng chưa đủ 100 lượt xem → không gắn cờ
  S.callClick(c[0]); d.slice(0, 100).forEach((s) => S.callClick(s));
  // '/e' 2/200: ít bấm gọi thật nhưng 40 lượt gửi form → khách liên hệ bằng form, không phải nút gọi kém
  S.callClick(e[0]); S.callClick(e[1]); e.slice(10, 50).forEach((s) => S.form(s, 'f-e'));
  // form 9 lead (5 rác) → chưa đủ 10 để gắn cờ rác
  d.slice(200, 209).forEach((s, i) => S.form(s, 'nho', { spam: i < 5 }));
  // điện thoại 60/110 thành cuộc gọi; máy tính 15 lượt bấm gọi, không cuộc gọi nào → dưới 20 lượt: không cơ hội / lời khuyên máy tính
  d.slice(0, 60).forEach((s) => S.call(s));
  V('/d', 100, 'desktop').slice(0, 15).forEach((s) => S.callClick(s));
  const kpi = S.kpi(), r = kpi.cro(R30()), p = r.points;
  assert.equal(p.ready, true);
  for (const pg of ['/a', '/c', '/e']) assert.ok(!row(p, 'call_click', pg).flags.includes('low'), pg);
  assert.ok(row(p, 'call_click', '/a').per100 < 0.5 * p.avg.call.mobile);
  assert.equal(row(p, 'call_click', '/c').views, 99);
  assert.ok(row(p, 'call_click', '/c').pageContact < p.devContact.mobile);
  assert.ok(row(p, 'call_click', '/e').per100 < 0.5 * p.avg.call.mobile);
  assert.ok(row(p, 'call_click', '/e').pageContact >= p.devContact.mobile);
  const fn = row(p, 'form_submit:nho', '/d');
  assert.equal(fn.junkRate, 5 / 9);
  assert.ok(!fn.flags.includes('junk'));
  assert.equal(p.calls.byDev.desktop.sessions, 15);
  assert.equal(p.calls.byDev.desktop.connectRate, 0);
  assert.ok(p.calls.byDev.mobile.connectRate - p.calls.byDev.desktop.connectRate >= 0.2);
  assert.ok(!r.opportunities.some((o) => o.kind === 'deskcall' || o.kind === 'cta'));
  assert.deepEqual(p.advice, []);
  assert.equal(row(p, 'call_click', '/d').close, null, 'chưa có đơn chốt nào → không hiện cột chốt');
});

test('nút nổi khác số chính: chưa đo được nút nổi (KPI chỉ tính nút gọi trên trang); dải số quá ít', () => {
  const run = (widget) => {
    const S = mk({ widget });
    const xs = many(40, () => S.visit('/', 'mobile'));
    xs.slice(0, 12).forEach((s, i) => { S.callClick(s); if (i < 6) S.call(s); });
    xs.slice(20, 25).forEach((s) => S.callClick(s, { name: 'widget_call' }));
    return S.kpi();
  };
  const k1 = run({ phone: '0909 000 000' }), p1 = k1.cro(R30()).points;
  assert.equal(k1.values(R30()).v.call_connect, 0.5);
  assert.equal(p1.calls.byDev.mobile.sessions, 12);
  assert.match(p1.calls.notes.join(' '), /Số trên nút nổi khác số chính/);
  assert.ok(!p1.rows.length || !p1.rows.some((r) => r.point === 'widget_call' && r.ok != null));
  const k2 = run({ phone: MAIN }), p2 = k2.cro(R30()).points;
  assert.equal(k2.values(R30()).v.call_connect, 6 / 17);
  assert.equal(p2.calls.byDev.mobile.sessions, 17);
  assert.deepEqual(p2.calls.notes, []);
  // 30 lượt click cách nhau 4 phút, dải 3 số → mỗi số bị cấp lại cho người khác sau 12 phút
  const T = mk();
  many(30, () => T.visit('/', 'mobile', { gap: 4 })).forEach((s) => T.callClick(s));
  assert.match(T.kpi().cro(R30()).points.calls.notes.join(' '), /bị cấp lại cho lượt click khác trong vòng 15 phút/);
});

test('giao diện: vẽ bảng nút liên hệ, lỗi link gọi và trạng thái chưa đủ dữ liệu', () => {
  globalThis.window = {};
  new Function(readFileSync(new URL('../public/cro5/points.js', import.meta.url), 'utf8'))();
  const ui = window.CRO5.find((m) => m.key === 'points');
  assert.equal(ui.slot, 'points');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const pc = (v) => (v == null ? '–' : (v * 100).toLocaleString('vi-VN', { maximumFractionDigits: v < 0.1 ? 1 : 0 }) + '%');
  const money = (v) => (v == null ? '–' : Math.round(v).toLocaleString('vi-VN') + ' ₫');
  const nf = (v, k = 0) => (v == null ? '–' : v.toLocaleString('vi-VN', { maximumFractionDigits: k }));
  const H = { esc, pc, money, nf };
  const ok = (html) => { assert.equal(typeof html, 'string'); assert.ok(html.length > 50); assert.ok(!/undefined|NaN/.test(html), html); };
  const S = mk();
  main(S);
  const all = S.kpi().cro(R30());
  const html = ui.render(all.points, H, all);
  ok(html);
  assert.match(html, /🎛️ Nút liên hệ nào hiệu quả/);
  assert.match(html, /id="croPoints"/);
  assert.match(html, /id="croCallConn"/);
  assert.match(html, /id="croPointsNote"/);
  assert.match(html, /ít bấm/);
  assert.match(html, /nhiều rác/);
  assert.match(html, /data-dev="desktop" hidden/);
  assert.match(html, /📝 Form &quot;popup&quot;/, 'tên form được escape');
  // tên lạ được escape
  const d2 = { ...all.points, rows: all.points.rows.map((r, i) => (i ? r : { ...r, label: '<b>&x', page: '/<i>' })), telIssues: [{ page: '/a', tel: '0909', kind: 'format', clicks: 1, text: 'Trang /a có link gọi "<x>"' }] };
  const h2 = ui.render(d2, H, all);
  ok(h2);
  assert.ok(!h2.includes('<b>&x') && !h2.includes('/<i>') && !h2.includes('"<x>"'));
  assert.match(h2, /id="croTelIssues"/);
  ok(ui.render({ ready: false }, H, {}));
  ok(ui.render(undefined, H, {}));
  // chưa bật số theo lượt click
  const e = mk({ calls: { mode: 'off' }, widget: {} });
  many(320, () => e.visit('/', 'mobile')).slice(0, 10).forEach((s) => e.callClick(s, { leased: false }));
  const h3 = ui.render(e.kpi().cro(R30()).points, H, {});
  ok(h3);
  assert.match(h3, /Bật số theo lượt click/);
  ui.bind(null, all.points, H, all);
  delete globalThis.window;
});
