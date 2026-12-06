// 🔁 Bỏ dở form rồi có quay lại không: nhóm khách theo dõi 7 ngày, xếp nhóm, ô dừng, thiết bị, trình duyệt theo dõi được, KPI, cơ hội, bản tin, giao diện
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { makeSettings } = await import('../src/settings.js');
const { makeKpi } = await import('../src/kpi.js');
const { makeRange, vnDate } = await import('../src/range.js');
const { srcKind, WEAK_TRACK, fieldLabel, FIELD_NAMES, weekly } = await import('../src/cro5/abandon.js');

const D = 86400_000, MIN = 60_000, NOW = Date.now();
const day = (n) => vnDate(NOW - n * D);
const R30 = () => makeRange(day(29), day(0));
const PHONE = '0909123456', NAME = 'Nguyễn Văn Khách';
const AND = 'Mozilla/5.0 (Linux; Android 13; SM-A536E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Mobile/15E148 Safari/604.1';

function mk() { const db = openDb(':memory:'), settings = makeSettings(db); return { db, kpi: () => makeKpi({ db, settings }) }; }
let seq = 0;
const ses = (db, vid, t, { ua = AND, dev = 'mobile', gclid = null, ref = null, webdriver = 0, fraud = 0 } = {}) => {
  const id = 's' + ++seq;
  db.prepare('INSERT INTO sessions (id, visitor_id, user_agent, device, gclid, referrer, landing_url, started_at, webdriver, fraud_score, ip) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run(id, vid, ua, dev, gclid, ref, 'https://nk.vn/dat-lich', t, webdriver, fraud, '203.0.113.9');
  return id;
};
const abandon = (db, sid, t, field) => db.prepare("INSERT INTO page_events (sid, page, name, form, field, filled, at) VALUES (?, '/dat-lich', 'form_abandon', 'f1', ?, 50, ?)").run(sid, field, t);
const lead = (db, sid, vid, t, quality = 'ok') => db.prepare("INSERT INTO leads (session_id, visitor_id, created_at, quality, status, source, phone, name, email, message) VALUES (?,?,?,?,'new','web',?,?,?,?)")
  .run(sid, vid, t, quality, PHONE, NAME, 'khach@vd.vn', 'Tôi muốn đặt lịch');
const conv = (db, sid, vid, name, t, suspicious = 0) => db.prepare('INSERT INTO conversions (session_id, visitor_id, name, created_at, suspicious) VALUES (?,?,?,?,?)').run(sid, vid, name, t, suspicious);
// Một khách bỏ dở form lúc t (lượt vào bắt đầu 1 phút trước) → { vid, sid }
function visitor(db, t, field = 'Số điện thoại', opts = {}) {
  const vid = 'v' + ++seq, sid = ses(db, vid, t - MIN, opts);
  abandon(db, sid, t, field);
  return { vid, sid };
}

// 40 khách (Android Chrome) bỏ dở cách đây 10–20 ngày; 25 dừng ở "Số điện thoại", 10 ở "Họ và tên", 5 ô không rõ tên.
// 8 người quay lại sau 3 ngày (bấm quảng cáo) để lại lead; 12 người quay lại sau 2 ngày (gõ trực tiếp) không lead; 20 người không quay lại.
// Cộng các ca phải bị loại: 5 người bỏ dở cách đây 2 ngày, 1 người đã là lead từ 30 ngày trước, bot, click ảo, lượt không có mã khách.
function seed(db) {
  for (let i = 0; i < 40; i++) {
    const t = NOW - (10 + (i % 11)) * D - i * MIN, { vid } = visitor(db, t, i < 25 ? 'Số điện thoại' : i < 35 ? 'Họ và tên' : '');
    if (i < 8) { const r = ses(db, vid, t + 3 * D, { gclid: 'g' + i }); lead(db, r, vid, t + 3 * D + 5 * MIN); }
    else if (i < 20) ses(db, vid, t + 2 * D);
  }
  for (let i = 0; i < 5; i++) visitor(db, NOW - 2 * D - i * MIN);
  const old = 'vold', p = ses(db, old, NOW - 30 * D); lead(db, p, old, NOW - 30 * D + MIN);
  abandon(db, ses(db, old, NOW - 12 * D), NOW - 12 * D + MIN, 'Số điện thoại');
  visitor(db, NOW - 12 * D, 'Số điện thoại', { webdriver: 1 });
  visitor(db, NOW - 12 * D, 'Số điện thoại', { fraud: 95 });
  abandon(db, ses(db, null, NOW - 12 * D), NOW - 12 * D + MIN, 'Số điện thoại');
}

test('phân loại nguồn quay lại và trình duyệt theo dõi được', () => {
  assert.equal(srcKind({ ad: 'g1' }), 'ads');
  assert.equal(srcKind({ um: 'cpc' }), 'ads');
  assert.equal(srcKind({ ref: 'https://www.google.com/' }), 'organic');
  assert.equal(srcKind({ ref: 'https://m.facebook.com/' }), 'social');
  assert.equal(srcKind({ ref: 'https://baomoi.com/x' }), 'referral');
  assert.equal(srcKind({}), 'direct');
  assert.ok(WEAK_TRACK.test(IOS));
  assert.ok(WEAK_TRACK.test('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Safari/605.1.15'));
  assert.ok(WEAK_TRACK.test(AND + ' Zalo iOS/1.0'));
  assert.ok(WEAK_TRACK.test(AND + ' [FB_IAB/FB4A;FBAV/440.0.0.0;]'));
  assert.ok(!WEAK_TRACK.test(AND));
  assert.ok(!WEAK_TRACK.test('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'), 'Chrome trên Mac giữ cookie');
});

test('nhóm khách bỏ dở: cứu lại 20%, quay lại chưa liên hệ 30%, không thấy quay lại 50%; loại ca không hợp lệ; cơ hội + KPI', () => {
  const { db, kpi } = mk();
  seed(db);
  const k = kpi(), R = R30(), r = k.cro(R), a = r.abandon;
  assert.equal(a.ready, true);
  assert.equal(a.n, 40, 'bỏ người bỏ dở < 7 ngày, người đã là lead, bot, click ảo, lượt không có mã khách');
  assert.equal(a.windowDays, 7);
  assert.equal(a.groups.same.n, 0);
  assert.equal(a.groups.back_lead.share, 0.2);
  assert.equal(a.groups.back_nolead.share, 0.3);
  assert.equal(a.groups.gone.share, 0.5);
  assert.equal(a.rescue, 0.2);
  assert.ok(Math.abs(a.medianDays - 3) < 0.1, `trung vị ${a.medianDays}`);
  assert.equal(a.fields[0].field, 'Số điện thoại');
  assert.equal(a.fields[0].n, 25);
  assert.equal(a.fields[0].gone, 0.2); assert.equal(a.fields[0].rescue, 8 / 25);
  assert.deepEqual(a.fields.map((f) => f.field), ['Số điện thoại', 'Họ và tên', '(không rõ)']);
  assert.equal(a.fields[1].gone, 1);
  assert.deepEqual(a.devices.map((x) => [x.key, x.n]), [['mobile', 40]]);
  assert.equal(a.reliable.n, 40);
  assert.equal(a.basis.kind, 'reliable');
  assert.deepEqual(a.sources.map((x) => [x.key, x.n]), [['direct', 12], ['ads', 8]]);
  assert.equal(a.to, vnDate(NOW - 7 * D));
  assert.ok(Math.abs(a.effDays - (NOW - 7 * D - R.since) / D) < 0.01);
  // lời khuyên: khách tự quay lại (gõ trực tiếp) → nội dung tạo tin tưởng; luôn kèm giới hạn đo ở cuối
  assert.ok(a.advice.some((t) => /tự quay lại/.test(t)));
  assert.ok(!a.advice.some((t) => /^Đa số khách/.test(t)), 'không thấy quay lại 50% < 70%');
  assert.match(a.advice[a.advice.length - 1], /cùng máy và cùng trình duyệt/);
  // cơ hội: n × không thấy quay lại × 10% quy về / tháng theo số ngày nhóm khách thật sự phủ
  const o = r.opportunities.find((x) => x.kind === 'abandon');
  assert.ok(o, 'có cơ hội giữ khách bỏ dở');
  assert.equal(o.title, 'Giữ khách bỏ dở form');
  assert.match(o.detail, /^50% khách .* ô "Số điện thoại"/);
  assert.equal(o.link, '/convert#pheu');
  const want = (40 * 0.5 * 0.1 * 30) / ((NOW - 7 * D - R.since) / D);
  assert.ok(Math.abs(o.extra - want) <= 0.11, `${o.extra} ≈ ${want}`);
  assert.ok(!('opportunities' in a) && !('span' in a));
  // KPI trùng định nghĩa nhóm back_lead; tính được cả trong chuỗi 8 tuần (light); tuần chưa qua 7 ngày → trống
  assert.equal(k.values(R).v.abandon_back, 0.2);
  assert.equal(k.values(R, { days: 30, light: true }).v.abandon_back, 0.2);
  assert.equal(k.values(makeRange(day(6), day(0))).v.abandon_back, null);
  const b = k.board(R).items.find((x) => x.id === 'abandon_back');
  assert.equal(b.value, 0.2); assert.equal(b.signal, null, 'không báo bất thường theo tuần');
  assert.equal(b.group, 'convert'); assert.equal(b.fmt, 'pct');
  // không lộ dữ liệu cá nhân của khách
  const js = JSON.stringify({ a, o });
  for (const s of [PHONE, NAME, 'khach@vd.vn', 'đặt lịch', '203.0.113', 'Mozilla', 'Android', 'vold']) assert.ok(!js.includes(s), `lộ "${s}"`);
});

test('liên hệ luôn bằng Zalo / lead cùng lượt → "same", không tính vào KPI; lead sau 10 ngày → ngoài cửa sổ; iPhone không vào số chắc hơn', () => {
  const { db, kpi } = mk();
  const t = (i) => NOW - (9 + (i % 7)) * D - i * MIN;
  for (let i = 0; i < 30; i++) { const { vid } = visitor(db, t(i)); if (i < 6) { const r = ses(db, vid, t(i) + D); lead(db, r, vid, t(i) + D + MIN); } }
  const A = visitor(db, t(30)); conv(db, A.sid, A.vid, 'zalo_click', t(30) + MIN); // bấm Zalo ngay trong lượt đó
  const A2 = visitor(db, t(31)); lead(db, A2.sid, A2.vid, t(31) + 2 * MIN); // để lại form khác ngay trong lượt đó
  const B = visitor(db, t(32)); { const r = ses(db, B.vid, t(32) + 10 * D); lead(db, r, B.vid, t(32) + 10 * D + MIN); } // quay lại sau 10 ngày
  const C = visitor(db, t(33), 'Số điện thoại', { ua: IOS }); { const r = ses(db, C.vid, t(33) + D, { ua: IOS }); lead(db, r, C.vid, t(33) + D + MIN); }
  const Dv = visitor(db, t(34)); { const r = ses(db, Dv.vid, t(34) + 2 * D); conv(db, r, Dv.vid, 'call_click', t(34) + 2 * D + MIN); } // quay lại bấm gọi
  const E = visitor(db, t(35)); { const r = ses(db, E.vid, t(35) + 2 * D); conv(db, r, E.vid, 'call_click', t(35) + 2 * D + MIN, 1); } // bấm gọi nghi ảo
  const F = visitor(db, t(36)); { const r = ses(db, F.vid, t(36) + D); lead(db, r, F.vid, t(36) + D + MIN, 'spam'); } // lead rác
  const G = visitor(db, t(37)); conv(db, G.sid, G.vid, 'zalo_click', t(37) + MIN, 1); // Zalo nghi ảo cùng lượt → không tính
  const k = kpi(), R = R30(), a = k.cro(R).abandon;
  assert.equal(a.n, 38);
  assert.equal(a.groups.same.n, 2, 'Zalo cùng lượt + lead cùng lượt');
  assert.equal(a.groups.back_lead.n, 8, '6 lead + iPhone + bấm gọi khi quay lại');
  assert.equal(a.groups.back_nolead.n, 2, 'bấm gọi nghi ảo + lead rác: chỉ tính là quay lại');
  assert.equal(a.groups.gone.n, 26, '24 + quay lại sau 10 ngày + Zalo nghi ảo');
  assert.equal(a.reliable.n, 37, 'không tính iPhone');
  assert.equal(a.reliable.rescue, 7 / 37);
  assert.equal(a.basis.kind, 'reliable');
  assert.ok(Math.abs(a.medianDays - 1) < 0.1);
  // KPI: tử số = back_lead (không tính "same"), mẫu số = mọi khách bỏ dở trong nhóm
  assert.equal(k.values(R).v.abandon_back, 8 / 38);
});

test('ngưỡng: ít khách → chưa kết luận; khoảng trong 7 ngày gần đây → chưa có số; nhóm chưa phủ đủ 7 ngày → không cơ hội', () => {
  // 15 khách: chưa đủ để kết luận, KPI trống
  const a = mk();
  for (let i = 0; i < 15; i++) visitor(a.db, NOW - 10 * D - i * MIN);
  const ka = a.kpi(), ra = ka.cro(R30());
  assert.equal(ra.abandon.ready, false); assert.equal(ra.abandon.n, 15);
  assert.ok(!ra.opportunities.some((x) => x.kind === 'abandon'));
  assert.equal(ka.values(R30()).v.abandon_back, null);
  // 25 khách: KPI có số (≥ 20) nhưng chưa đủ 30 để kết luận / gợi ý
  const b = mk();
  for (let i = 0; i < 25; i++) visitor(b.db, NOW - 10 * D - i * MIN);
  const kb = b.kpi(), rb = kb.cro(R30());
  assert.equal(rb.abandon.ready, false);
  assert.equal(kb.values(R30()).v.abandon_back, 0);
  assert.ok(!rb.opportunities.some((x) => x.kind === 'abandon'));
  // khoảng 7 ngày gần nhất: chưa ai đủ 7 ngày để theo dõi
  const rc = kb.cro(makeRange(day(6), day(0))).abandon;
  assert.equal(rc.ready, false); assert.equal(rc.reason, 'recent'); assert.equal(rc.effDays, 0); assert.equal(rc.n, 0);
  // 40 khách iPhone không quay lại, bỏ dở cách đây 8 ngày
  const c = mk();
  for (let i = 0; i < 40; i++) visitor(c.db, NOW - 8 * D - i * MIN, 'Họ và tên', { ua: IOS });
  const kc = c.kpi();
  // khoảng 14 ngày: nhóm khách chỉ phủ 6,x ngày (< 7) → đủ khách nhưng không gợi ý cơ hội
  const r14 = kc.cro(makeRange(day(13), day(0)));
  assert.equal(r14.abandon.ready, true);
  assert.ok(r14.abandon.effDays < 7);
  assert.ok(!r14.opportunities.some((x) => x.kind === 'abandon'));
  // khoảng 30 ngày: trình duyệt theo dõi được < 30 khách → dùng số của cả nhóm; đa số không quay lại → gợi ý rút gọn form
  const r30 = kc.cro(R30()), d = r30.abandon;
  assert.equal(d.reliable.n, 0);
  assert.equal(d.basis.kind, 'all'); assert.equal(d.basis.gone, 1);
  assert.ok(d.advice.some((t) => /^Đa số khách bỏ dở không quay lại/.test(t)));
  const o = r30.opportunities.find((x) => x.kind === 'abandon');
  assert.ok(o && /^100% khách/.test(o.detail) && /ô "Họ và tên"/.test(o.detail));
});

test('bản tin thứ Hai: 1 dòng tỉ lệ cứu lại; không có khi chưa đủ dữ liệu', () => {
  const a = mk(); seed(a.db);
  const w = a.kpi().croWeekly(NOW);
  assert.match(w, /🔁 Khách bỏ dở form: 20% quay lại liên hệ trong 7 ngày, 50% không thấy quay lại \(40 khách/);
  const b = mk();
  for (let i = 0; i < 10; i++) visitor(b.db, NOW - 10 * D - i * MIN);
  assert.ok(!(b.kpi().croWeekly(NOW) || '').includes('🔁'));
});

test('giao diện: vẽ được khi đủ và chưa đủ dữ liệu, không có "undefined" / "NaN", chữ động được thoát HTML', () => {
  const { db, kpi } = mk();
  seed(db);
  const r = kpi().cro(R30());
  globalThis.window = {};
  new Function(readFileSync(new URL('../public/cro5/abandon.js', import.meta.url), 'utf8'))();
  const ui = window.CRO5.find((m) => m.key === 'abandon');
  assert.equal(ui.slot, 'abandon');
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const pc = (v) => (v == null ? '–' : (v * 100).toLocaleString('vi-VN', { maximumFractionDigits: v < 0.1 ? 1 : 0 }) + '%');
  const money = (v) => (v == null ? '–' : Math.round(v).toLocaleString('vi-VN') + ' ₫'), nf = (v, k = 0) => (v == null ? '–' : v.toLocaleString('vi-VN', { maximumFractionDigits: k }));
  const H = { esc, pc, money, nf };
  const d = JSON.parse(JSON.stringify(r.abandon));
  const evil = { ...d, fields: [{ field: '<img src=x>', n: 6, gone: 0.5, rescue: 0.1 }], sources: [] };
  for (const x of [d, evil, { ready: false }, { ready: false, reason: 'recent', n: 0, effDays: 0 }, { ready: false, n: 12 }, { ...d, reliable: { n: 0, gone: null, rescue: null }, devices: [] }]) {
    const html = ui.render(x, H, r);
    assert.ok(typeof html === 'string' && html.length > 100);
    assert.ok(!/undefined|NaN|null/.test(html), html);
    assert.ok(html.startsWith('<div class="card" style="margin-top:16px"><h2>🔁 Bỏ dở form rồi có quay lại không?</h2>'));
    assert.ok(!html.includes('<img'), 'chữ động đã được thoát HTML');
  }
  const full = ui.render(d, H, r);
  for (const s of ['id="croAbBar"', 'id="croAbFields"', 'id="croAbNote"', 'class="tbl"', '/convert#pheu', 'Tính theo khách', 'Số điện thoại', 'Theo thiết bị',
    'Quay lại &amp; liên hệ trong 7 ngày', 'Trình duyệt theo dõi được', 'trung vị', 'Gõ trực tiếp']) assert.ok(full.includes(s), s);
  assert.match(ui.render({ ready: false }, H, r), /Cần ≥ 30 khách bỏ dở form đã qua 7 ngày/);
  assert.match(ui.render({ ready: false, n: 12 }, H, r), /Mới có 12 khách/);
  assert.match(ui.render({ ready: false, reason: 'recent' }, H, r), /7 ngày gần đây/);
  assert.doesNotThrow(() => ui.bind({}, d, H, r));
});

test('tên ô dễ hiểu: tên kỹ thuật của ô trên web (phone, ho_ten, your-email…) → "Số điện thoại", "Họ tên"…; bản tin, cơ hội và giao diện dùng tên dễ hiểu', () => {
  for (const [raw, want] of [['phone', 'Số điện thoại'], ['sdt', 'Số điện thoại'], ['so_dien_thoai', 'Số điện thoại'], ['Số điện thoại *', 'Số điện thoại'], ['your-phone', 'Số điện thoại'],
    ['tel-456', 'Số điện thoại'], ['MOBILE', 'Số điện thoại'], ['dien-thoai', 'Số điện thoại'], ['name', 'Họ tên'], ['ho_ten', 'Họ tên'], ['HoTen', 'Họ tên'], ['fullname', 'Họ tên'], ['ten', 'Họ tên'],
    ['email', 'Email'], ['your-email', 'Email'], ['mail', 'Email'], ['note', 'Lời nhắn'], ['message', 'Lời nhắn'], ['noi_dung', 'Lời nhắn'], ['ghi-chu', 'Lời nhắn'], ['loi_nhan', 'Lời nhắn'],
    ['address', 'Địa chỉ'], ['dia_chi', 'Địa chỉ'], ['service', 'Dịch vụ'], ['dich_vu', 'Dịch vụ'],
    ['Họ và tên', 'Họ và tên'], ['(không rõ)', '(không rõ)'], ['city', 'city'], ['text-123', 'text-123'], ['', ''], [null, '']]) assert.equal(fieldLabel(raw), want, String(raw));
  // bản tin thứ Hai: tên ô dễ hiểu, vẫn thoát HTML
  const d = { ready: true, n: 40, rescue: 0.1, groups: { gone: { share: 0.8 } }, basis: { gone: 0.8 }, fields: [{ field: 'so_dien_thoai', n: 30 }] };
  const w = weekly(d, { opportunities: [] });
  assert.match(w, /\(hay dừng ở ô "Số điện thoại"\)/); assert.ok(!w.includes('so_dien_thoai'));
  assert.match(weekly({ ...d, fields: [{ field: '<b>x', n: 30 }] }, { opportunities: [] }), /ô "&lt;b&gt;x"/);
  // cả luồng: dữ liệu giữ tên gốc, cơ hội và giao diện hiện tên dễ hiểu (kèm tên gốc mờ khi khác hẳn)
  const { db, kpi } = mk();
  for (let i = 0; i < 40; i++) visitor(db, NOW - (10 + (i % 11)) * D - i * MIN, i < 30 ? 'phone' : 'your-email');
  const r = kpi().cro(R30()), a = r.abandon;
  assert.deepEqual(a.fields.map((f) => f.field), ['phone', 'your-email'], 'dữ liệu giữ tên gốc');
  assert.match(r.opportunities.find((x) => x.kind === 'abandon').detail, /dừng nhiều nhất ở ô "Số điện thoại"/);
  globalThis.window = {};
  new Function(readFileSync(new URL('../public/cro5/abandon.js', import.meta.url), 'utf8'))();
  const ui = window.CRO5.find((m) => m.key === 'abandon');
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const H = { esc, pc: (v) => (v == null ? '–' : Math.round(v * 100) + '%'), nf: (v) => String(v), money: (v) => String(v) };
  const html = ui.render(JSON.parse(JSON.stringify(a)), H, r);
  assert.match(html, /<td style="overflow-wrap:anywhere">Số điện thoại <span class="muted small">\(phone\)<\/span><\/td>/);
  assert.match(html, /<td style="overflow-wrap:anywhere">Email <span class="badge b-muted">ít khách<\/span><\/td>/, 'your-email chỉ là Email → không cần ghi tên gốc');
  assert.ok(!ui.render({ ...a, fields: [{ field: '<img src=x>', n: 6, gone: 0.5, rescue: 0.1 }] }, H, r).includes('<img'));
  // bản sao bảng tên trong giao diện khớp với bản ở server
  for (const [label, ks] of Object.entries(FIELD_NAMES)) for (const k of ks) assert.equal(ui.fieldLabel(k), label, k);
  for (const raw of ['your-phone', 'tel-456', 'Số điện thoại *', 'Ghi chú', 'Họ và tên', 'city', '(không rõ)', '']) assert.equal(ui.fieldLabel(raw), fieldLabel(raw), raw);
});
