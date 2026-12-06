// 🌙 Khách liên hệ ngoài giờ: chờ thật, tỉ lệ chốt, mất đơn (kiểm định), lượt bấm gọi bị lỡ, form gọi lại, KPI, bản tin, giao diện
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { makeSettings } = await import('../src/settings.js');
const { makeKpi } = await import('../src/kpi.js');
const { makeRange, vnDate } = await import('../src/range.js');
const { slotOf, weekly } = await import('../src/cro5/offhours.js');

const D = 86400_000, NOW = Date.now();
const day = (n) => vnDate(NOW - n * D);
const at = (n, h, m = 0) => Date.parse(day(n) + 'T00:00:00+07:00') + h * 3600_000 + m * 60_000;
const wday = (n) => new Date(Date.parse(day(n) + 'T00:00:00Z')).getUTCDay();
// ngày 2..27 (nằm trong cả kỳ 30 ngày và kỳ bản tin 28 ngày), bỏ Chủ nhật (ngày nghỉ)
const WORK = Array.from({ length: 26 }, (_, i) => i + 2).filter((n) => wday(n) !== 0);
const SUNDAY = Array.from({ length: 26 }, (_, i) => i + 2).find((n) => wday(n) === 0);
const R30 = () => makeRange(day(29), day(0));
const PHONE = '0909123456', NAME = 'Nguyễn Văn Khách';
const WORK_HOURS = { work: { start: 8, end: 17, days: [1, 2, 3, 4, 5, 6] } };

let seq = 0;
function mk(sales = WORK_HOURS, widget = null) {
  const db = openDb(':memory:'), settings = makeSettings(db);
  if (sales) settings.set({ sales: JSON.stringify(sales) });
  if (widget) settings.set({ widget: JSON.stringify(widget) });
  return { db, settings, kpi: () => makeKpi({ db, settings }) };
}
// Một khách tự để lại form: phiên quảng cáo riêng + lead (kèm tên, SĐT để kiểm tra không lộ ra)
function lead(db, t, { status = 'contacted', value = 0, wait = 5, source = 'web', form = null, session = true } = {}) {
  const id = 'o' + ++seq;
  if (session) db.prepare('INSERT INTO sessions (id, visitor_id, gclid, landing_url, device, started_at, webdriver, fraud_score) VALUES (?,?,?,?,?,?,0,0)').run(id, 'v' + id, 'g' + id, 'https://nk.vn/', 'mobile', t - 60_000);
  return Number(db.prepare("INSERT INTO leads (session_id, visitor_id, created_at, contacted_at, quality, status, value, won_at, source, form, phone, name) VALUES (?,?,?,?,'ok',?,?,?,?,?,?,?)")
    .run(session ? id : null, session ? 'v' + id : null, t, wait == null ? null : t + wait * 60_000, status, value, status === 'won' ? t + D : null, source, form, PHONE, NAME).lastInsertRowid);
}
// 40 khách lúc 10h (gọi sau 5 phút, cứ 4 khách chốt 1) + 30 khách lúc 21h (chờ tới 8h30 sáng hôm sau, 2/30 chốt)
function base(db, { offWait = 690, offWon = 2 } = {}) {
  for (let i = 0; i < 40; i++) lead(db, at(WORK[i % WORK.length], 10, i), { status: i % 4 === 0 ? 'won' : 'contacted', value: i % 4 === 0 ? 2_000_000 : 0, wait: 5 });
  for (let i = 0; i < 30; i++) lead(db, at(WORK[i % WORK.length], 21, i), { status: i < offWon ? 'won' : 'contacted', value: i < offWon ? 2_000_000 : 0, wait: offWait });
}
// Lượt bấm gọi (không lead, không cuộc gọi) — mỗi lượt một phiên / khách riêng; lease = khách từ quảng cáo được giữ số theo dõi (chế độ theo lượt click)
function clicks(db, n, h, { name = 'call_click', follow = 0, lease = false } = {}) {
  const ins = db.prepare('INSERT INTO conversions (session_id, visitor_id, name, created_at, suspicious) VALUES (?,?,?,?,0)');
  for (let i = 0; i < n; i++) {
    const sid = 'c' + ++seq, t = at(WORK[i % WORK.length], h, i);
    ins.run(sid, 'cv' + seq, name, t);
    if (lease) db.prepare("INSERT INTO number_leases (number, sid, gclid, source, at) VALUES ('0909000001', ?, ?, 'ads', ?)").run(sid, 'g' + sid, t - 60_000);
    if (i < follow) db.prepare("INSERT INTO leads (session_id, visitor_id, created_at, quality, status, source, phone) VALUES (?,?,?,'ok','new','web',?)").run(sid, 'cv' + seq, t + 10 * 60_000, PHONE);
  }
}
// Cuộc gọi tổng đài gắn phiên (chế độ theo lượt click) → hệ thống "thấy" được cuộc gọi thật
function linkedCalls(db, n = 6) {
  const ins = db.prepare("INSERT INTO calls (ext_id, caller, started_at, duration, status, session_id, created_at) VALUES (?,?,?,60,'answered',?,?)");
  for (let i = 0; i < n; i++) ins.run('k' + ++seq, PHONE, at(WORK[i], 10, 30 + i), 'ks' + seq, NOW);
}

test('nhóm giờ: trong giờ / tối / đêm & sáng sớm / ngày nghỉ (giờ Việt Nam)', () => {
  const w = { start: 8, end: 17, days: [1, 2, 3, 4, 5, 6] }, n = WORK[0];
  assert.equal(slotOf(at(n, 10), w), 'in');
  assert.equal(slotOf(at(n, 21), w), 'evening');
  assert.equal(slotOf(at(n, 23, 30), w), 'night');
  assert.equal(slotOf(at(n, 6), w), 'night');
  assert.equal(slotOf(at(SUNDAY, 10), w), 'off_day');
  // giờ kết thúc 23h trở lên → không có nhóm Tối
  assert.equal(slotOf(at(n, 23, 30), { ...w, end: 24 }), 'in');
  assert.equal(slotOf(at(n, 22), { ...w, end: 23 }), 'in');
});

test('khách ngoài giờ chờ qua đêm, chốt kém (chắc chắn) → ước mất đơn; bấm gọi ngoài giờ bị lỡ → cơ hội bật form gọi lại', () => {
  const { db, kpi } = mk();
  base(db); clicks(db, 12, 21, { lease: true }); linkedCalls(db);
  const k = kpi(), r = k.cro(R30()), o = r.offHours;
  assert.equal(o.ready, true);
  assert.equal(o.total, 70);
  assert.equal(o.workSet, true);
  assert.deepEqual(o.work, { start: 8, end: 17, days: [1, 2, 3, 4, 5, 6] });
  const row = (key) => o.rows.find((x) => x.key === key);
  assert.equal(row('in').n, 40); assert.equal(row('evening').n, 30);
  assert.ok(!row('off_day') && !row('night'), 'bỏ nhóm không có khách');
  assert.ok(row('evening').close < row('in').close);
  assert.equal(row('in').close, 0.25);
  assert.equal(row('evening').waitMin, 690);
  assert.equal(row('in').waitMin, 5);
  assert.equal(row('evening').uncontacted, 0);
  assert.equal(row('in').visits, 40, 'chi phí theo khung: lượt vào quảng cáo chia theo giờ vào');
  // mất đơn: z(2/30 so với 10/40) ≈ −2,0 → 30 × (25% − 6,7%) × 0,5 ≈ 2,75 đơn
  assert.ok(o.loss && o.loss.orders > 2 && o.loss.orders < 3.5, JSON.stringify(o.loss));
  assert.ok(o.loss.z <= -1.64);
  assert.ok(o.loss.money > 0);
  assert.equal(o.lossNote, null);
  assert.match(o.advice, /chắc chắn ≥ 95%/);
  // bấm gọi ngoài giờ: tổng đài theo lượt click → đếm thật
  assert.equal(o.linked, true);
  assert.equal(o.lostMode, 'measured');
  assert.equal(o.lostCalls, 12);
  assert.equal(o.offShare, 1, '12/12 lượt bấm gọi rơi vào ngoài giờ');
  assert.equal(o.cbRate, 0.2, 'chưa đủ khách mở form gọi lại → dùng 20%');
  assert.deepEqual(o.missed, { in: null, off: null, inN: 6, offN: 0 }, 'dưới 10 cuộc mỗi phía thì không tính % gọi nhỡ');
  assert.deepEqual(o.widget, { on: false, offCall: true, cbOn: true });
  assert.equal(o.opportunities, undefined, 'cơ hội được đưa lên danh sách chung');
  const opp = r.opportunities.find((x) => x.kind === 'offhours');
  assert.ok(opp, 'có cơ hội ngoài giờ');
  assert.equal(opp.link, '/convert#nut');
  assert.match(opp.title, /Bật form/);
  assert.match(opp.detail, /12 khách bấm gọi từ quảng cáo ngoài giờ/);
  assert.equal(opp.extra, 2.4, '12 × 20%, kỳ 30 ngày');
  // KPI
  const v = k.values(R30()).v;
  assert.ok(Math.abs(v.off_hours - 30 / 70) < 1e-9);
  assert.equal(v.off_wait, 690);
  const vl = k.values(R30(), { light: true }).v;
  assert.ok(Math.abs(vl.off_hours - 30 / 70) < 1e-9, 'một truy vấn nhẹ → vẫn tính trong chuỗi 8 tuần');
  // không lộ thông tin khách
  const js = JSON.stringify(r.offHours) + JSON.stringify(r.opportunities);
  assert.ok(!js.includes(PHONE) && !js.includes(NAME));
});

test('form gọi lại đã bật → đổi sang xếp người trực, ước lượng giảm một nửa; nút gọi ẩn ngoài giờ thì bỏ widget_call khỏi % ngoài giờ', () => {
  const { db, kpi } = mk(WORK_HOURS, { on: true, cbOn: true, offCall: true });
  base(db); clicks(db, 12, 21, { lease: true }); linkedCalls(db);
  clicks(db, 8, 10, { name: 'widget_call' }); // chỉ có trong giờ vì nút bị ẩn ngoài giờ
  const r = kpi().cro(R30()), o = r.offHours;
  assert.equal(o.offShare, 1, 'widget_call không kéo thấp % ngoài giờ');
  const opp = r.opportunities.find((x) => x.kind === 'offhours');
  assert.match(opp.title, /người trực/);
  assert.equal(opp.extra, 1.2);
});

test('lead nhập tay không tính; lead cuộc gọi nhỡ lúc 21h vào nhóm Tối; cuộc gọi đã nghe không tính thời gian chờ', () => {
  const a = mk(); base(a.db);
  lead(a.db, at(WORK[0], 23), { source: 'call', session: false, wait: 2 }); // sale nhập tay lúc 23h
  lead(a.db, at(WORK[1], 22), { source: 'other', session: false });
  assert.ok(Math.abs(a.kpi().values(R30()).v.off_hours - 30 / 70) < 1e-9);

  const b = mk(); base(b.db);
  const t = at(WORK[2], 21, 45);
  const id = lead(b.db, t, { source: 'call', form: 'call-tracking', session: false, status: 'new', wait: null });
  b.db.prepare("INSERT INTO calls (ext_id, caller, started_at, duration, status, lead_id, created_at) VALUES ('m1', ?, ?, 0, 'missed', ?, ?)").run(PHONE, t, id, NOW);
  // cuộc gọi đã nghe lúc 21h: vẫn là khách tự liên hệ, nhưng không có thời gian chờ
  const t2 = at(WORK[3], 21, 50), id2 = lead(b.db, t2, { source: 'call', form: 'call-tracking', session: false, wait: 2000 });
  b.db.prepare("INSERT INTO calls (ext_id, caller, started_at, duration, status, lead_id, created_at) VALUES ('a1', ?, ?, 90, 'answered', ?, ?)").run(PHONE, t2, id2, NOW);
  const k = b.kpi(), o = k.cro(R30()).offHours;
  const ev = o.rows.find((x) => x.key === 'evening');
  assert.equal(ev.n, 32);
  assert.equal(ev.waitMin, 690, 'cuộc gọi đã nghe không làm lệch thời gian chờ');
  assert.ok(ev.uncontacted > 0, 'cuộc gọi nhỡ chưa ai gọi lại sau 1 ngày');
  assert.ok(Math.abs(k.values(R30()).v.off_hours - 32 / 72) < 1e-9);
  assert.equal(o.missed.offN, 2);
});

test('chưa đủ dữ liệu: dưới 20 khách → chưa kết luận, không cơ hội, không dòng bản tin', () => {
  const { db, kpi } = mk(null);
  for (let i = 0; i < 6; i++) lead(db, at(WORK[i], 21), { status: 'contacted', wait: 600 });
  const k = kpi(), r = k.cro(R30()), o = r.offHours;
  assert.equal(o.ready, false);
  assert.equal(o.total, 6);
  assert.equal(o.workSet, false, 'chưa cài giờ làm việc → báo đang dùng giờ mặc định');
  assert.deepEqual(o.work, { start: 8, end: 20, days: [1, 2, 3, 4, 5, 6] });
  assert.equal(o.loss, null); assert.equal(o.lossNote, null);
  assert.equal(o.lostCalls, null);
  assert.equal(o.missed, null, 'chưa nối tổng đài');
  assert.ok(!r.opportunities.some((x) => x.kind === 'offhours'));
  const v = k.values(R30()).v;
  assert.equal(v.off_hours, null, 'cần ≥ 10 khách');
  assert.equal(v.off_wait, 600, 'đủ 5 khách ngoài giờ đã được gọi thì tính thời gian chờ');
  assert.ok(!(k.croWeekly(NOW) || '').includes('🌙'));
});

test('chốt chặn thống kê: mẫu nhỏ thì không báo mất đơn; chênh lệch chưa chắc chắn thì chỉ ghi chú', () => {
  // 15 khách trong giờ + 15 ngoài giờ: chênh nhiều nhưng mỗi bên < 20 → không kết luận
  const a = mk();
  for (let i = 0; i < 15; i++) lead(a.db, at(WORK[i], 10), { status: i < 6 ? 'won' : 'contacted', value: 1 });
  for (let i = 0; i < 15; i++) lead(a.db, at(WORK[i], 21), { status: 'contacted', wait: 600 });
  const oa = a.kpi().cro(R30()).offHours;
  assert.equal(oa.ready, true);
  assert.equal(oa.loss, null); assert.equal(oa.lossNote, null);
  // 40 vs 30, 25% vs 20% → z ≈ −0,5 → "chưa đủ chắc chắn"
  const b = mk(); base(b.db, { offWon: 6 });
  const ob = b.kpi().cro(R30()).offHours;
  assert.equal(ob.loss, null);
  assert.match(ob.lossNote, /chưa đủ chắc chắn/);
  // chưa có đơn chốt nào → không nói "chênh lệch"
  const c = mk(); base(c.db, { offWon: 0 });
  c.db.exec("UPDATE leads SET status = 'contacted', value = 0 WHERE status = 'won'");
  assert.match(c.kpi().cro(R30()).offHours.lossNote, /Chưa có đơn chốt/);
});

test('chưa nối tổng đài: ước lượng tương đối, cần ≥ 20 phiên mỗi phía và chênh lệch chắc chắn', () => {
  // 10 + 10 phiên → chưa ước lượng
  const a = mk(); base(a.db); clicks(a.db, 10, 10, { follow: 5 }); clicks(a.db, 10, 21, { follow: 1 });
  const oa = a.kpi().cro(R30()).offHours;
  assert.equal(oa.linked, false); assert.equal(oa.lostMode, 'relative');
  assert.equal(oa.lostCalls, null);
  // 30 + 30 phiên: trong giờ 50% để lại thông tin, ngoài giờ 10% → ~12 khách bị lỡ
  const b = mk(); base(b.db); clicks(b.db, 30, 10, { follow: 15 }); clicks(b.db, 30, 21, { follow: 3 });
  const rb = b.kpi().cro(R30()), ob = rb.offHours;
  assert.equal(ob.lostMode, 'relative');
  assert.equal(ob.lostCalls, 12);
  assert.equal(ob.clicks.in, 30); assert.equal(ob.clicks.off, 30);
  const opp = rb.opportunities.find((x) => x.kind === 'offhours');
  assert.ok(opp && /chưa nối tổng đài/.test(opp.detail));
  // 30% vs 20%: chưa chắc chắn → không cơ hội
  const c = mk(); base(c.db); clicks(c.db, 30, 10, { follow: 9 }); clicks(c.db, 30, 21, { follow: 6 });
  const rc = c.kpi().cro(R30());
  assert.equal(rc.offHours.lostCalls, 0);
  assert.ok(rc.offHours.lostNote);
  assert.ok(!rc.opportunities.some((x) => x.kind === 'offhours'));
});

test('tổng đài theo lượt click: chỉ đếm khách từ quảng cáo (được giữ số theo dõi); khách vào tự nhiên gọi số chính đã được nghe máy → không tính là lỡ', () => {
  const { db, kpi } = mk();
  base(db); linkedCalls(db);
  clicks(db, 6, 21, { lease: true }); // 6 khách từ quảng cáo bấm gọi lúc 21h, không gọi được, không để lại gì
  // 8 khách từ Google tự nhiên bấm gọi lúc 21h: không được giữ số → gọi số chính, người trực nghe 2 phút → cuộc gọi + lead không gắn phiên
  for (let i = 0; i < 8; i++) {
    const sid = 'org' + ++seq, t = at(WORK[i], 21, 30 + i);
    db.prepare('INSERT INTO conversions (session_id, visitor_id, name, created_at, suspicious) VALUES (?,?,?,?,0)').run(sid, 'v' + sid, 'call_click', t);
    const id = lead(db, t + 5000, { source: 'call', form: 'call-tracking', session: false, wait: null });
    db.prepare("INSERT INTO calls (ext_id, caller, called, started_at, duration, status, source, lead_id, created_at) VALUES (?,?,'0909000000',?,120,'answered','main',?,?)").run(sid, PHONE, t + 5000, id, NOW);
  }
  const r = kpi().cro(R30()), o = r.offHours;
  assert.equal(o.lostMode, 'measured');
  assert.equal(o.clicks.off, 14); assert.equal(o.clicks.offAds, 6);
  assert.equal(o.lostCalls, 6, '8 khách tự nhiên đã được nghe máy — không phải khách bị lỡ');
  const opp = r.opportunities.find((x) => x.kind === 'offhours');
  assert.match(opp.detail, /6 khách bấm gọi từ quảng cáo ngoài giờ không có cuộc gọi được nghe máy/);
  assert.equal(opp.extra, 1.2, '6 × 20%');
});

test('tổng đài theo lượt click: khách đã gửi form ngay trước khi bấm gọi (hoặc hôm trước, cùng khách) → đã để lại thông tin, không tính là lỡ', () => {
  const { db, kpi } = mk();
  base(db); linkedCalls(db);
  clicks(db, 6, 21, { lease: true });
  const S = db.prepare('INSERT INTO sessions (id, visitor_id, gclid, started_at, webdriver, fraud_score) VALUES (?,?,?,?,0,0)');
  const N = db.prepare("INSERT INTO number_leases (number, sid, gclid, source, at) VALUES ('0909000002', ?, ?, 'ads', ?)");
  const F = db.prepare("INSERT INTO leads (session_id, visitor_id, created_at, quality, status, source, phone) VALUES (?,?,?,'ok','new','web',?)");
  const C = db.prepare("INSERT INTO conversions (session_id, visitor_id, name, created_at, suspicious) VALUES (?,?,?,?,0)");
  for (let i = 0; i < 6; i++) {
    const t = at(WORK[10 + i], 21, 30), sid = 'frm' + ++seq, vid = 'v' + sid;
    S.run(sid, vid, 'g' + sid, t - 60_000); N.run(sid, 'g' + sid, t - 30_000);
    // 4 khách gửi form lúc 21h30 trong lượt này; 2 khách đã gửi form tối hôm trước (lượt khác, cùng khách)
    if (i < 4) F.run(sid, vid, t, PHONE); else F.run('old' + sid, vid, t - 20 * 3600_000, PHONE);
    C.run(sid, vid, 'call_click', t + 2 * 60_000); // bấm gọi 2 phút sau, không ai nghe / bấm rồi tắt → không có cuộc gọi nào
  }
  const o = kpi().cro(R30()).offHours;
  assert.equal(o.lostMode, 'measured');
  assert.equal(o.clicks.offAds, 12);
  assert.equal(o.lostCalls, 6, 'chỉ 6 khách bấm gọi không để lại gì');
});

test('tổng đài theo lượt click: nút gọi nổi dùng số riêng (khác số chính) → không đổi sang số theo dõi, lượt bấm từ nút đó không tính là lỡ', () => {
  const { db, settings, kpi } = mk(WORK_HOURS, { on: true, offCall: false, cbOn: false, phone: '0988777666' });
  settings.set({ calls: JSON.stringify({ mode: 'session', main: '0909000000', pool: ['0909000001', '0909000002'] }) });
  base(db); linkedCalls(db);
  clicks(db, 6, 21, { name: 'widget_call', lease: true }); // gọi số riêng 0988777666 → tổng đài không gắn được phiên
  let o = kpi().cro(R30()).offHours;
  assert.equal(o.lostCalls, 0, 'nút nổi gọi số riêng: không biết khách có gọi được hay không');
  clicks(db, 6, 21, { lease: true }); // nút gọi trên trang (đổi sang số theo dõi) vẫn đếm
  o = kpi().cro(R30()).offHours;
  assert.equal(o.lostCalls, 6);
  // nút nổi dùng đúng số chính → được đổi số → lượt bấm nút nổi cũng đếm
  settings.set({ widget: JSON.stringify({ on: true, offCall: false, cbOn: false, phone: '+84 909 000 000' }) });
  o = kpi().cro(R30()).offHours;
  assert.equal(o.lostCalls, 12);
});

test('form gọi lại: đếm khách mở form (không đếm lượt bấm đóng/mở) để ước tỉ lệ để lại số', () => {
  const { db, kpi } = mk();
  base(db); clicks(db, 12, 21, { lease: true }); linkedCalls(db);
  const ev = db.prepare("INSERT INTO page_events (sid, page, name, form, at) VALUES (?, '/', 'widget', 'widget_cb_open', ?)");
  for (let i = 0; i < 20; i++) { const t = at(WORK[i], 22); ev.run('cb' + i, t); ev.run('cb' + i, t + 5000); } // mỗi khách bấm 2 lần (mở rồi đóng)
  for (let i = 0; i < 5; i++) db.prepare("INSERT INTO leads (session_id, created_at, quality, status, source, form, phone) VALUES (?,?,'ok','new','web','ag-callback',?)").run('cb' + i, at(WORK[i], 22, 1), PHONE);
  const o = kpi().cro(R30()).offHours;
  assert.equal(o.callback.opens, 20);
  assert.equal(o.callback.leads, 5);
  assert.equal(o.cbRate, 0.25, '5 / 20 khách, không phải 5 / 40 lượt bấm');
  // widget_callback không tính vào nhu cầu liên hệ (form này chỉ hiện ngoài giờ)
  db.prepare("INSERT INTO conversions (session_id, name, created_at, suspicious) VALUES ('x', 'widget_callback', ?, 0)").run(at(WORK[0], 22));
  db.prepare("INSERT INTO conversions (session_id, name, created_at, suspicious) VALUES ('y', 'zalo_click', ?, 0)").run(at(WORK[0], 11));
  const o2 = kpi().cro(R30()).offHours;
  assert.equal(o2.demand.reduce((a, g) => a + g.n, 0), 13);
  assert.equal(o2.demand.find((g) => g.key === 'chat').offShare, 0);
});

test('bản tin thứ Hai: không cộng trùng với dòng gọi lại chậm', () => {
  // khách 21h chờ qua đêm → mục 📞 gọi lại chậm đã tính mất đơn → dòng 🌙 chỉ nói "trong đó"
  const a = mk(); base(a.db);
  const wa = a.kpi().croWeekly(NOW);
  assert.match(wa, /📞 Gọi lại chậm/);
  assert.match(wa, /🌙 Trong số đơn mất vì gọi lại chậm ở trên, ~[\d,]+ đơn là khách đến ngoài giờ/);
  assert.ok(!/Lead ngoài giờ chốt kém/.test(wa));
  // có người trực gọi ngay (5 phút) nhưng khách đêm vẫn chốt kém → không có 📞, có dòng 🌙 riêng
  const b = mk(); base(b.db, { offWait: 5 });
  const wb = b.kpi().croWeekly(NOW);
  assert.ok(!/📞 Gọi lại chậm/.test(wb));
  assert.match(wb, /🌙 Lead ngoài giờ chốt kém: ước mất ~[\d,]+ đơn\/tháng/);
});

test('bản tin thứ Hai: lead ngoài giờ được gọi nhanh (người trực) hoặc là cuộc gọi nhỡ → không quy vào dòng gọi lại chậm', () => {
  // trong giờ: 20 khách gọi trong 5 phút (10 chốt), 20 khách gọi sau 5 giờ (0 chốt) → dòng 📞 gọi lại chậm chỉ do khách trong giờ
  const inHours = (db) => { for (let i = 0; i < 40; i++) lead(db, at(WORK[i % WORK.length], 10, i), { wait: i < 20 ? 5 : 300, status: i < 20 && i % 2 === 0 ? 'won' : 'contacted', value: i < 20 && i % 2 === 0 ? 2_000_000 : 0 }); };
  // ngoài giờ (21h): 30 khách đều được người trực gọi trong 5 phút, 2 chốt
  const a = mk(); inHours(a.db);
  for (let i = 0; i < 30; i++) lead(a.db, at(WORK[i % WORK.length], 21, i), { wait: 5, status: i < 2 ? 'won' : 'contacted', value: i < 2 ? 2_000_000 : 0 });
  const wa = a.kpi().croWeekly(NOW);
  assert.match(wa, /📞 Gọi lại chậm/);
  assert.ok(!/Trong số đơn mất vì gọi lại chậm/.test(wa), wa);
  assert.match(wa, /🌙 Lead ngoài giờ chốt kém: ước mất ~[\d,]+ đơn\/tháng/);
  // ngoài giờ là cuộc gọi nhỡ (lead tổng đài, sáng hôm sau mới gọi lại): mục 📞 không tính lead cuộc gọi → cũng không trùng
  const b = mk(); inHours(b.db);
  for (let i = 0; i < 30; i++) lead(b.db, at(WORK[i % WORK.length], 21, i), { source: 'call', form: 'call-tracking', session: false, wait: 690, status: i < 2 ? 'won' : 'contacted', value: i < 2 ? 2_000_000 : 0 });
  const wb = b.kpi().croWeekly(NOW);
  assert.match(wb, /📞 Gọi lại chậm/);
  assert.ok(!/Trong số đơn mất vì gọi lại chậm/.test(wb), wb);
  assert.match(wb, /🌙 Lead ngoài giờ chốt kém/);
  assert.equal(b.kpi().cro(R30()).offHours.loss.slowShare, 0);
  // một nửa phần mất là lead chờ lâu: nói phần trùng, rồi phần mất thêm (kèm tiền tương ứng)
  assert.match(weekly({ loss: { orders: 3, money: 3_000_000, slowShare: 0.5 } }, { speed: { loss: { orders: 4 } } }),
    /^🌙 Trong số đơn mất vì gọi lại chậm ở trên, ~1,5 đơn là khách đến ngoài giờ; .*thêm ~1,5 đơn\/tháng \(≈ 1\.500\.000 ₫\)\.$/);
  assert.match(weekly({ loss: { orders: 3, slowShare: 1 } }, { speed: { loss: { orders: 2 } } }), /~2 đơn là khách đến ngoài giờ; .*thêm ~1 đơn\/tháng\.$/);
  assert.equal(weekly({ loss: { orders: 3, slowShare: 1 } }, { speed: { loss: { orders: 5 } } }), '🌙 Trong số đơn mất vì gọi lại chậm ở trên, ~3 đơn là khách đến ngoài giờ.');
  assert.match(weekly({ loss: { orders: 3, money: 3_000_000 } }, {}), /^🌙 Lead ngoài giờ chốt kém: ước mất ~3 đơn\/tháng \(≈ 3\.000\.000 ₫\)/);
});

test('gợi ý giảm thầu khung ngoài giờ chi phí/đơn cao; bỏ khi mục giờ trong ngày đã gợi ý cùng khung', async () => {
  const { makeCvr } = await import('../src/cvr.js');
  const mod = await import('../src/cro5/offhours.js');
  const db = openDb(':memory:'), cvr = makeCvr({ db, work: () => WORK_HOURS.work, workSet: () => true });
  // lượt vào quảng cáo: trong giờ 40 lượt / 10 đơn, tối 30 lượt / 3 đơn → chi phí/đơn gấp 2,5 lần
  const pool = [...Array.from({ length: 40 }, (_, i) => ({ ad: 1, started_at: at(WORK[i % WORK.length], 10, i), won: i < 10 ? 1 : 0 })),
    ...Array.from({ length: 30 }, (_, i) => ({ ad: 1, started_at: at(WORK[i % WORK.length], 21, i), won: i < 3 ? 1 : 0 })),
    { ad: 0, started_at: at(WORK[0], 21), won: 1 }]; // lượt vào tự nhiên không tính chi phí
  const env = (opportunities = [], extra = {}) => ({ R: R30(), scale: 1, pool, costPerVisit: 10_000, opportunities, ...extra });
  const o = mod.run(cvr.ctx, env());
  const ev = o.rows.find((x) => x.key === 'evening'), inn = o.rows.find((x) => x.key === 'in');
  assert.equal(ev.visits, 30); assert.equal(ev.cost, 300_000); assert.equal(ev.cps, 100_000); assert.equal(inn.cps, 40_000);
  assert.equal(o.bidHint.key, 'evening'); assert.equal(o.bidHint.link, '/optimize'); assert.equal(o.bidHint.ratio, 2.5);
  assert.match(o.bidHint.text, /giảm thầu 20–40% khung tối \(17h–23h\).*gấp 2,5 lần/);
  assert.equal(o.ready, false, 'không có lead nào');
  assert.equal(mod.run(cvr.ctx, env([{ kind: 'hour', title: 'Giảm giá thầu khung 21h–24h' }])).bidHint, null, 'trùng khung giờ với mục 6');
  assert.equal(mod.run(cvr.ctx, env([{ kind: 'hour', title: 'Giảm giá thầu khung 0h–6h' }])).bidHint.key, 'evening');
  assert.equal(mod.run(cvr.ctx, env([], { costPerVisit: null })).bidHint, null, 'chưa có chi phí quảng cáo');
  // dưới 3 đơn thì không tính chi phí/đơn
  const few = pool.map((x) => (slotOf(x.started_at, WORK_HOURS.work) === 'evening' ? { ...x, won: 0 } : x));
  assert.equal(mod.run(cvr.ctx, { ...env(), pool: few }).rows.find((x) => x.key === 'evening').cps, null);
});

test('giao diện: vẽ được khi đủ và chưa đủ dữ liệu, không có "undefined" / "NaN"', () => {
  const { db, kpi } = mk(null);
  base(db); clicks(db, 12, 21, { lease: true }); linkedCalls(db);
  const r = kpi().cro(R30());
  globalThis.window = {};
  new Function(readFileSync(new URL('../public/cro5/offhours.js', import.meta.url), 'utf8'))();
  const ui = window.CRO5.find((m) => m.key === 'offHours');
  assert.equal(ui.slot, 'offhours');
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const pc = (v) => (v == null ? '–' : (v * 100).toLocaleString('vi-VN', { maximumFractionDigits: v < 0.1 ? 1 : 0 }) + '%');
  const money = (v) => (v == null ? '–' : Math.round(v).toLocaleString('vi-VN') + ' ₫'), nf = (v, k = 0) => (v == null ? '–' : v.toLocaleString('vi-VN', { maximumFractionDigits: k }));
  const H = { esc, pc, money, nf };
  const d = JSON.parse(JSON.stringify(r.offHours));
  for (const x of [d, { ready: false }, { ...d, ready: false }, { ...d, missed: { in: 0.1, off: 0.4, inN: 20, offN: 12 }, bidHint: { text: 'Cân nhắc giảm thầu <b>', link: '/optimize' } }]) {
    const html = ui.render(x, H, r);
    assert.ok(typeof html === 'string' && html.length > 100);
    assert.ok(!/undefined|NaN/.test(html), html);
    assert.ok(html.startsWith('<div') && html.includes('<h3>🌙 Khách muốn liên hệ ngoài giờ</h3>'));
    assert.ok(!html.includes('<b> ') && !html.includes('giảm thầu <b>'), 'chữ động đã được thoát HTML');
  }
  const full = ui.render(d, H, r);
  assert.match(full, /mặc định — chưa cài/);
  assert.match(full, /T2–T7/);
  assert.match(full, /class="tbl"/);
  assert.match(full, /Cần nối tổng đài|ít cuộc gọi/);
  assert.match(ui.render({ ready: false }, H, r), /Chưa có khách tự liên hệ/);
  // nối tổng đài: chỉ đúng chỗ có cài đặt (📈 Chuyển đổi → 📞 Theo dõi cuộc gọi), không phải "Cài đặt → Cuộc gọi"
  assert.match(ui.render({ ready: false, total: 6 }, H, r), /<a href="\/convert#goi">📈 Chuyển đổi → 📞 Theo dõi cuộc gọi<\/a>/);
  assert.ok(!ui.render({ ready: false }, H, r).includes('Cài đặt → Cuộc gọi'));
  // đếm thật: nói rõ chỉ tính khách từ quảng cáo
  assert.match(full, /📵 12 khách bấm gọi từ quảng cáo ngoài giờ/);
  assert.match(full, /Chỉ đếm được khách đến từ quảng cáo \(12\/12 khách bấm gọi ngoài giờ\)/);
  assert.doesNotThrow(() => ui.bind({}, d, H, r));
});
