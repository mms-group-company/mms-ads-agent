// F1.2 Ngắt khẩn cấp: giả lập đợt click phá / tiêu tiền đột biến → tự tạm dừng chiến dịch vài giờ, báo, rồi tự bật lại
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { makeSettings } = await import('../src/settings.js');
const { makeRules, validateRules } = await import('../src/rules.js');

const DAY = 86400_000, MIN = 60_000;
const vnDate = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
// Giữa trưa giờ VN để khung 60 phút không vắt qua ngày
const NOW = Date.parse(vnDate(Date.now()) + 'T12:00:00+07:00');

function setup() {
  const db = openDb(':memory:'), settings = makeSettings(db);
  const ads = (date, id, name, { cost = 0, budget = 3_000_000, conv = 5 } = {}) =>
    db.prepare('INSERT OR REPLACE INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(date, id, name, 'SEARCH', 'ENABLED', 1000, 100, cost, conv, 0, 0, budget);
  for (let d = 1; d <= 7; d++) {
    ads(vnDate(NOW - d * DAY), '111', 'Search Niềng răng', { cost: 2_400_000 });
    ads(vnDate(NOW - d * DAY), '222', 'Search Thương hiệu', { cost: 2_400_000 });
  }
  ads(vnDate(NOW), '111', 'Search Niềng răng', { cost: 500_000, conv: 1 });
  ads(vnDate(NOW), '222', 'Search Thương hiệu', { cost: 500_000, conv: 1 });
  let n = 0;
  // Click quảng cáo: score ≥ 60 = click ảo. camp = ID chiến dịch Google tự gắn vào trang đích (gad_campaignid)
  const click = (at, { camp = '111', score = 0, ip = `10.0.0.${n % 250}` } = {}) => db.prepare(`INSERT INTO sessions (id, ip, gclid, landing_url, started_at, last_seen_at, fraud_score, finalized)
    VALUES (?,?,?,?,?,?,?,1)`).run(`s${++n}`, ip, `G-${n}`, `https://nhakhoa.example/?gad_source=1${camp ? `&gad_campaignid=${camp}` : ''}&gclid=G-${n}`, at, at, score);
  // Thường ngày: mỗi ngày 1 click ảo + 20 click thật trên chiến dịch 111
  for (let d = 1; d <= 7; d++) { click(NOW - d * DAY, { score: 90 }); for (let i = 0; i < 20; i++) click(NOW - d * DAY + i * MIN); }
  const rules = makeRules({ db, settings, adsScript: { status: () => ({ connected: true, version: 8 }) } });
  return { db, settings, rules, click, ads };
}
const surge = (db) => db.prepare("SELECT * FROM rule_actions WHERE rule = 'surge' ORDER BY id").all();

test('lượng click bình thường (ít click ảo) → không ngắt', async () => {
  const { db, rules, click } = setup();
  for (let i = 0; i < 30; i++) click(NOW - i * MIN, { score: i < 4 ? 90 : 0 });
  await rules.tick(NOW);
  assert.equal(surge(db).length, 0);
});

test('đợt click phá: tự tạm dừng 2 giờ, không lặp, rồi tự bật lại', async () => {
  const { db, rules, click } = setup();
  // 50 phút qua: 25 click ảo + 5 click thật trên chiến dịch 111; chiến dịch 222 vẫn bình thường
  for (let i = 0; i < 30; i++) click(NOW - i * 100_000, { score: i < 25 ? 95 : 0 });
  for (let i = 0; i < 10; i++) click(NOW - i * MIN, { camp: '222' });
  const ids = await rules.tick(NOW);
  const s = surge(db);
  assert.equal(s.length, 1, 'chỉ dừng chiến dịch bị phá');
  const a = s[0];
  assert.ok(ids.includes(a.id));
  assert.equal(a.kind, 'pause'); assert.equal(a.campaign_id, '111');
  assert.equal(a.status, 'approved', 'mặc định tự động làm'); assert.equal(a.auto, 1);
  assert.equal(a.resume_at, NOW + 2 * 3600_000);
  assert.match(a.reason, /25\/30 click quảng cáo trong 60 phút qua là click ảo \(83%\)/);
  assert.match(a.reason, /Tạm dừng 2 giờ rồi tự bật lại/);
  assert.match(a.reason, /Dự kiến trong 2 giờ tạm dừng/, 'ước tính tác động theo số giờ dừng, không phải mỗi ngày');
  assert.deepEqual(JSON.parse(a.params), { hours: 2 });

  // 10 phút sau vẫn còn click ảo → không tạo thêm lệnh dừng
  click(NOW + 5 * MIN, { score: 95 });
  await rules.tick(NOW + 10 * MIN);
  assert.equal(surge(db).length, 1);
  // Đã dừng xong (Script báo kết quả) → vẫn không dừng chồng
  rules.markResult(a.id, true, 'Đã tạm dừng', NOW + 20 * MIN);
  await rules.tick(NOW + 30 * MIN);
  assert.equal(surge(db).length, 1);

  // Hết 2 giờ → tự bật lại, chỉ 1 lần
  await rules.tick(NOW + 2 * 3600_000 + MIN);
  const r = db.prepare("SELECT * FROM rule_actions WHERE rule = 'resume'").all();
  assert.equal(r.length, 1);
  assert.equal(r[0].kind, 'enable'); assert.equal(r[0].campaign_id, '111'); assert.equal(r[0].status, 'approved');
  assert.match(r[0].reason, /Bật lại sau 2 giờ tạm dừng khẩn cấp/);
  await rules.tick(NOW + 2 * 3600_000 + 11 * MIN);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM rule_actions WHERE rule = 'resume'").get().n, 1);
});

test('ngắt khẩn cấp không bị chặn bởi giới hạn số thao tác/ngày, nhưng tôn trọng "Dừng mọi thao tác tự động" và vùng bảo vệ', async () => {
  {
    const { db, rules, click, settings } = setup();
    rules.saveConfig({ guard: { stop: false, maxPerDay: 0, maxBudgetUp: 30, protect: '', twoStep: false, bigShare: 30, bigAmount: 0 } });
    for (let i = 0; i < 20; i++) click(NOW - i * MIN, { score: 95 });
    await rules.tick(NOW);
    assert.equal(surge(db)[0].status, 'approved');
    void settings;
  }
  {
    const { db, rules, click } = setup();
    rules.saveConfig({ guard: { stop: true, maxPerDay: 5, maxBudgetUp: 30, protect: '', twoStep: false, bigShare: 30, bigAmount: 0 } });
    for (let i = 0; i < 20; i++) click(NOW - i * MIN, { score: 95 });
    await rules.tick(NOW);
    const a = surge(db)[0];
    assert.equal(a.status, 'pending', 'đang dừng mọi thao tác tự động → chỉ đề xuất');
    assert.match(a.reason, /Không tự làm vì đang bật "Dừng mọi thao tác tự động"/);
  }
  {
    const { db, rules, click } = setup();
    rules.saveConfig({ guard: { stop: false, maxPerDay: 5, maxBudgetUp: 30, protect: 'Niềng răng', twoStep: false, bigShare: 30, bigAmount: 0 } });
    for (let i = 0; i < 20; i++) click(NOW - i * MIN, { score: 95 });
    await rules.tick(NOW);
    assert.equal(surge(db)[0].status, 'pending', 'chiến dịch trong vùng bảo vệ → chờ duyệt');
  }
});

test('tắt quy tắc → không làm gì; click ảo không rõ chiến dịch → chỉ cảnh báo, không dừng', async () => {
  {
    const { db, rules, click } = setup();
    rules.saveConfig({ surge: { mode: 'off', minutes: 60, minBad: 15, rate: 50, spike: 3, spend: 3, hours: 2 } });
    for (let i = 0; i < 30; i++) click(NOW - i * MIN, { score: 95 });
    await rules.tick(NOW);
    assert.equal(surge(db).length, 0);
  }
  const { db, rules, click } = setup();
  for (let i = 0; i < 30; i++) click(NOW - i * MIN, { camp: '', score: 95 });
  await rules.tick(NOW);
  const s = surge(db);
  assert.equal(s.length, 1);
  assert.equal(s[0].kind, 'alert'); assert.equal(s[0].status, 'done'); assert.equal(s[0].auto, 0); assert.equal(s[0].notified, 0, 'chờ gửi Telegram');
  assert.match(s[0].reason, /30\/30 click quảng cáo .* chưa xác định được chiến dịch/);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM rule_actions WHERE kind = 'pause'").get().n, 0);
  await rules.tick(NOW + 10 * MIN);
  assert.equal(surge(db).length, 1, 'không cảnh báo lặp trong cùng khung');
  assert.ok(rules.list().history.some((x) => x.kind === 'alert'), 'hiện ở Lịch sử');
});

test('chi tiêu tăng đột biến trong 1 giờ → tự tạm dừng', async () => {
  const { db, rules, ads } = setup();
  await rules.tick(NOW); // ghi mốc chi phí hôm nay: 500k
  assert.equal(surge(db).length, 0);
  // 61 phút sau: 111 tiêu thêm 900k (mức thường ≈ 100k/giờ, 30% ngân sách = 900k); 222 tiêu thêm 150k (bình thường)
  ads(vnDate(NOW), '111', 'Search Niềng răng', { cost: 1_400_000, conv: 1 });
  ads(vnDate(NOW), '222', 'Search Thương hiệu', { cost: 650_000, conv: 1 });
  await rules.tick(NOW + 61 * MIN);
  const s = surge(db);
  assert.equal(s.length, 1);
  assert.equal(s[0].campaign_id, '111'); assert.equal(s[0].kind, 'pause');
  assert.match(s[0].reason, /tiêu thêm 900\.000 ₫ trong 61 phút, gấp 8\.9 lần mức trung bình/);
});

test('kiểm tra cài đặt ngắt khẩn cấp', () => {
  const ok = validateRules({ surge: { mode: 'auto', minutes: 60, minBad: 15, rate: 50, spike: 3, spend: 0, hours: 2 } });
  assert.equal(ok.surge.spend, 0, '0 = không xét chi tiêu');
  assert.throws(() => validateRules({ surge: { mode: 'auto', minutes: 60, minBad: 15, rate: 50, spike: 3, spend: 1, hours: 2 } }), /0 \(không xét\) hoặc từ 1,5/);
  assert.throws(() => validateRules({ surge: { mode: 'auto', minutes: 10, minBad: 15, rate: 50, spike: 3, spend: 3, hours: 2 } }), /Số phút xét phải từ 30 đến 180/);
  assert.throws(() => validateRules({ surge: { mode: 'auto', minutes: 60, minBad: 15, rate: 50, spike: 3, spend: 3, hours: 48 } }), /Số giờ tạm dừng/);
});
