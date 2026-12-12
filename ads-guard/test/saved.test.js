// Kế hoạch chức năng F0.3: "Tiền đã giữ lại" — tính đúng, giải thích được, không đếm trùng.
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { savedMoney } = await import('../src/saved.js');

const DAY = 86400_000;
const startOf = (d) => Date.parse(d + 'T00:00:00+07:00');
const add = (d, n) => new Date(startOf(d) + n * DAY + 7 * 3600_000).toISOString().slice(0, 10);

function seed() {
  const db = openDb(':memory:');
  const from = '2026-11-01', to = '2026-11-10';
  // 10 ngày, mỗi ngày 100 click, 1.000.000 đ → giá click 10.000 đ
  for (let i = 0; i < 10; i++) db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, clicks, cost, invalid_clicks) VALUES (?, 'c1', 'C1', 100, 1000000, 3)").run(add(from, i));
  const sess = db.prepare("INSERT INTO sessions (id, ip, gclid, started_at, fraud_score) VALUES (?, ?, 'g', ?, ?)");
  let id = 0;
  // IP A: 28 click quảng cáo trong 14 ngày trước khi chặn (2/ngày), chặn đúng đầu kỳ, sau đó lọt 1 click
  for (let i = 0; i < 28; i++) sess.run('s' + id++, '1.1.1.1', startOf(from) - (i % 14 + 1) * DAY + 3600_000, 80);
  sess.run('s' + id++, '1.1.1.1', startOf(from) + 2 * DAY, 80);
  db.prepare("INSERT INTO ip_flags (ip, status, decided_at) VALUES ('1.1.1.1', 'pushed', ?)").run(startOf(from));
  // IP B: click rất nhiều (50/ngày) → chỉ tính tối đa 5/ngày; chặn giữa kỳ (còn 5 ngày)
  for (let i = 0; i < 14 * 50; i++) sess.run('s' + id++, '2.2.2.2', startOf(add(from, 5)) - (i % 14 + 1) * DAY + 60_000, 90);
  db.prepare("INSERT INTO ip_flags (ip, status, decided_at) VALUES ('2.2.2.2', 'pushed', ?)").run(startOf(add(from, 5)));
  // IP chờ duyệt / bị từ chối: không tính
  db.prepare("INSERT INTO ip_flags (ip, status, decided_at) VALUES ('3.3.3.3', 'pending', ?)").run(startOf(from));
  // Từ khóa "miễn phí" (cụm từ) tốn 300.000 đ trong 30 ngày trước khi phủ định, phủ định đầu kỳ → 10.000 đ/ngày × 10 ngày
  db.prepare("INSERT INTO search_terms_daily (date, term, campaign_id, clicks, cost) VALUES (?, 'khoá học miễn phí', 'c1', 30, 300000)").run(add(from, -10));
  db.prepare("INSERT INTO search_terms_daily (date, term, campaign_id, clicks, cost) VALUES (?, 'mua ngay', 'c1', 30, 999999)").run(add(from, -10));
  db.prepare("INSERT INTO neg_queue (campaign_id, text, match_type, status, done_at) VALUES ('c1', 'miễn phí', 'PHRASE', 'pushed', ?)").run(startOf(from));
  db.prepare("INSERT INTO neg_queue (campaign_id, text, match_type, status, done_at) VALUES ('c1', 'mua ngay', 'PHRASE', 'approved', NULL)").run();
  return { db, r: { from, to, start: startOf(from), end: startOf(to) + DAY } };
}

test('Tiền đã giữ lại: IP đã chặn + từ khóa phủ định, đúng từng phần', () => {
  const { db, r } = seed();
  const s = savedMoney(db, r, r.end);
  assert.equal(s.cpc, 10000);
  // IP A: 2/ngày × 10 ngày − 1 lọt = 19; IP B: min(50, 5)/ngày × 5 ngày = 25 → 44 click × 10.000
  assert.equal(s.ips.active, 2);
  assert.equal(s.ips.clicks, 44);
  assert.equal(s.ips.money, 440000);
  assert.equal(s.negatives.active, 1);
  assert.equal(s.negatives.money, 100000);
  assert.equal(s.total, 540000);
  assert.equal(s.info.googleInvalid, 30);
  assert.ok(s.info.wastedClicks > 0 && s.info.wastedMoney === s.info.wastedClicks * 10000, 'click nghi ảo đã bị tính tiền: chỉ để biết');
  assert.match(s.how, /ước tính/);
});

test('Tiền đã giữ lại: kỳ chưa kết thúc chỉ tính tới hôm nay; chặn sau kỳ không tính', () => {
  const { db, r } = seed();
  const mid = startOf('2026-11-03'); // mới qua 2 ngày
  const s = savedMoney(db, r, mid);
  // IP A: 2/ngày × 2 ngày − 0 lọt (click lọt ở ngày thứ 3) = 4; IP B chưa chặn
  assert.equal(s.ips.clicks, 4);
  assert.equal(s.negatives.money, 20000);
  const before = savedMoney(db, { from: '2026-10-01', to: '2026-10-10' }, r.end);
  assert.equal(before.total, 0, 'kỳ trước khi chặn: 0');
});

test('Báo cáo / cổng khách dùng cùng số "Tiền đã giữ lại"', async () => {
  const { totals } = await import('../src/report.js');
  const { db, r } = seed();
  const t = totals(db, r);
  assert.equal(t.kept.total, 540000, 'kỳ đã qua: tính đủ cả kỳ');
});
