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
