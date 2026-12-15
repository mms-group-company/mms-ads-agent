// F1.4 Nhóm nghi cùng một người: cùng thiết bị / cookie bấm quảng cáo qua nhiều IP, nhiều ngày
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { suspectGroups } = await import('../src/groups.js');
const { createServer } = await import('../src/server.js');
const { uiRun } = await import('./ui.js');

const DAY = 86400_000;
const vnDate = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const NOW = Date.parse(vnDate(Date.now()) + 'T23:00:00+07:00');
const at = (daysAgo, h, m = 0) => Date.parse(vnDate(NOW - daysAgo * DAY) + `T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+07:00`);

function seed(db) {
  // Chiến dịch đắt (CPC 30k) và rẻ (CPC 5k): trung bình tài khoản ~ 9,2k
  const ads = db.prepare('INSERT OR REPLACE INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  for (let d = 1; d <= 30; d++) {
    ads.run(vnDate(NOW - d * DAY), '111', 'Niềng răng', 'SEARCH', 'ENABLED', 1000, 20, 600_000, 1, 0, 0, 1_000_000);
    ads.run(vnDate(NOW - d * DAY), '222', 'Thương hiệu', 'SEARCH', 'ENABLED', 1000, 100, 500_000, 5, 0, 0, 1_000_000);
  }
  let n = 0;
  const click = (t, { ip, fp = null, vid = null, score = 80, camp = '111', kw = 'niềng răng giá rẻ', dev = 'mobile' }) => {
    const g = `G${++n}`;
    db.prepare(`INSERT INTO sessions (id, visitor_id, ip, fingerprint, gclid, landing_url, started_at, last_seen_at, fraud_score, device, finalized)
      VALUES (?,?,?,?,?,?,?,?,?,?,1)`).run(`s${n}`, vid, ip, fp, g, `https://x.vn/?gclid=${g}`, t, t + 3000, score, dev);
    db.prepare('INSERT INTO gclid_map VALUES (?,?,?,?,?,?,?)').run(g, vnDate(t), camp, camp === '111' ? 'Niềng răng' : 'Thương hiệu', 'NQC', kw, 'PHRASE');
    return `s${n}`;
  };
  // Đối thủ: 1 thiết bị, 4 IP (đổi 4G), 4 ngày, đều 9h sáng, chỉ bấm chiến dịch đắt
  click(at(4, 9, 5), { ip: '10.1.1.1', fp: 'FP-X', vid: 'V1' });
  click(at(3, 9, 10), { ip: '10.1.1.2', fp: 'FP-X', vid: 'V1' });
  click(at(2, 9, 2), { ip: '10.1.1.3', fp: 'FP-X', vid: 'V2' }); // xoá cookie nhưng cùng thiết bị
  click(at(1, 9, 30), { ip: '10.1.1.3', fp: 'FP-X', vid: 'V2' });
  click(at(1, 10, 0), { ip: '172.16.0.9', fp: 'FP-Y', vid: 'V2' }); // đổi trình duyệt nhưng cùng cookie → vẫn cùng nhóm
  db.prepare("INSERT INTO ip_flags (ip, score, reasons, status, kind) VALUES ('10.1.1.1', 90, '[]', 'pushed', 'ip')").run();
  // Khách thật: cùng điện thoại, 2 IP (nhà / công ty), 3 ngày, có gửi form hợp lệ
  click(at(5, 8), { ip: '20.0.0.1', fp: 'FP-K', score: 10, camp: '222', kw: 'nha khoa abc' });
  click(at(3, 20), { ip: '20.0.0.2', fp: 'FP-K', score: 10, camp: '222', kw: 'nha khoa abc' });
  const sk = click(at(1, 12), { ip: '20.0.0.1', fp: 'FP-K', score: 10, camp: '222', kw: 'nha khoa abc' });
  db.prepare("INSERT INTO conversions (session_id, ip, name, created_at, suspicious) VALUES (?, '20.0.0.1', 'form', ?, 0)").run(sk, at(1, 12, 5));
  // 1 IP, 1 ngày, 5 click: để chấm điểm theo IP lo
  for (let i = 0; i < 5; i++) click(at(1, 15, i), { ip: '30.0.0.1', fp: 'FP-Z' });
}

test('gom thiết bị đổi IP qua nhiều ngày thành 1 nhóm, chấm điểm, ước tiền, cách chặn; bỏ khách thật và IP đơn lẻ', () => {
  const db = openDb(':memory:'); seed(db);
  const r = suspectGroups(db, { now: NOW });
  assert.equal(r.groups.length, 1, JSON.stringify(r.groups.map((g) => g.ips)));
  const g = r.groups[0];
  assert.deepEqual(g.ips.sort(), ['10.1.1.1', '10.1.1.2', '10.1.1.3', '172.16.0.9']);
  assert.equal(g.clicks, 5); assert.equal(g.days, 4); assert.equal(g.conv, 0);
  assert.deepEqual(g.blockedIps, ['10.1.1.1']);
  assert.deepEqual(g.left.sort(), ['10.1.1.2', '10.1.1.3', '172.16.0.9']);
  const why = g.signs.map((x) => x.why).join('\n');
  assert.match(why, /từ 4 IP khác nhau/);
  assert.match(why, /Quay lại bấm quảng cáo 4 ngày khác nhau/);
  assert.match(why, /Giờ giấc đều đặn: ngày nào cũng bấm lúc khoảng 9h$/m);
  assert.match(why, /Chỉ bấm chiến dịch đắt \(giá click ~30\.000 ₫, gấp 3,3 lần trung bình\)/);
  assert.match(why, /5\/5 lượt bị chấm là click ảo/);
  assert.match(why, /1 IP của nhóm đã bị chặn/);
  assert.equal(g.score, 100);
  assert.equal(g.money, 150_000, '5 click × 30k');
  assert.deepEqual(g.campaigns, [{ name: 'Niềng răng', n: 5 }]);
  assert.match(g.how[0], /Chặn 3 IP chưa bị chặn/);
  assert.equal(r.total.money, 150_000);
  // Khoảng 2 ngày: chỉ còn 2 lượt cuối cùng IP ... không đủ thành nhóm
  assert.equal(suspectGroups(db, { now: NOW, days: 1 }).groups.length, 0);
  // Hạ ngưỡng để thấy khách thật bị trừ điểm vì có chuyển đổi
  const k = suspectGroups(db, { now: NOW, minScore: 0 }).groups.find((x) => x.ips.includes('20.0.0.1'));
  assert.equal(k.conv, 1);
  assert.ok(k.signs.some((x) => x.pts === -40));
  assert.ok(k.score < 40);
});

let server, base, cookie;
before(async () => {
  const db = openDb(':memory:'); seed(db);
  // Dời mốc thời gian về hiện tại để API (dùng Date.now) thấy dữ liệu
  const shift = Date.now() - NOW;
  db.prepare('UPDATE sessions SET started_at = started_at + ?, last_seen_at = last_seen_at + ?').run(shift, shift);
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
  server._db = db;
});
after(() => server?.close());

test('API: danh sách nhóm, chặn IP còn lại của nhóm', async () => {
  const H = { cookie, 'content-type': 'application/json' };
  const r = await (await fetch(base + '/api/protect/groups?days=30', { headers: H })).json();
  assert.equal(r.groups.length, 1);
  const g = r.groups[0];
  assert.equal((await fetch(base + '/api/protect/groups/block', { method: 'POST', headers: H, body: JSON.stringify({ key: 'gkhongco' }) })).status, 404);
  const b = await (await fetch(base + '/api/protect/groups/block', { method: 'POST', headers: H, body: JSON.stringify({ key: g.key, days: 30 }) })).json();
  assert.equal(b.blocked, 3, JSON.stringify(b));
  const flags = server._db.prepare("SELECT ip, status, reasons FROM ip_flags WHERE ip LIKE '10.1.1.%' OR ip = '172.16.0.9' ORDER BY ip").all();
  assert.deepEqual(flags.map((f) => [f.ip, f.status]), [['10.1.1.1', 'pushed'], ['10.1.1.2', 'approved'], ['10.1.1.3', 'approved'], ['172.16.0.9', 'approved']]);
  assert.match(flags[1].reasons, /Nhóm nghi cùng một người/);
  const again = await (await fetch(base + '/api/protect/groups?days=30', { headers: H })).json();
  assert.deepEqual(again.groups[0].left, [], 'đã chặn hết');
});

test('[UI] Nhóm nghi cùng một người: hiện nhóm, mở chi tiết, bấm IP để xem lại phiên', async (t) => {
  await uiRun(t, async (newPage) => {
    const page = await newPage({ viewport: { width: 1280, height: 900 } });
    const [name, value] = cookie.split('=');
    await page.context().addCookies([{ name, value, url: base }]);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(base + '/protect#sGroups', { waitUntil: 'networkidle' });
    await page.waitForSelector('#gOut details.grp');
    // Chọn đúng nhóm của dữ liệu mẫu (có IP 10.1.1.2) — không dựa vào thứ tự: test khác có thể thêm nhóm điểm cao hơn
    const grp = page.locator('#gOut details.grp', { has: page.locator('[data-ip="10.1.1.2"]') }).first();
    await grp.locator('summary').click();
    assert.match(await grp.innerText(), /4 IP · \d+ ngày/); // số ngày phụ thuộc giờ chạy test (giờ máy trình duyệt ≠ giờ VN)
    await page.locator('#gOut [data-ip="10.1.1.2"]').click();
    await page.waitForSelector('.rp-steps li');
    assert.equal(await page.inputValue('#rpIp'), '10.1.1.2');
    assert.deepEqual(errs, []);
  });
});
