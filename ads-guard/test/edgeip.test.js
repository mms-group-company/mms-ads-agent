// Sự cố 11/12/2026 (dữ liệu thật): edge mới của Railway ghi IP của nó (DataPacket 79.127.228.x / 152.233.x) vào X-Forwarded-For
// → ứng dụng coi đó là IP khách: hàng trăm khách "cùng 1 IP", chấm click ảo oan, không đẩy chuyển đổi thật về Google Ads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.EXPECTED_TIMEZONES = 'Asia/Ho_Chi_Minh';
process.env.FRAUD_THRESHOLD = '60';
const { openDb } = await import('../src/db.js');
const { pickClientIp, isProxyIp } = await import('../src/clientip.js');
const { evaluateIp, scoreSession, tzOk } = await import('../src/fraud.js');
const { repairEdgeData, edgeShare } = await import('../src/edgerepair.js');

const on = { trustProxy: true };
const EDGE = '79.127.228.15', EDGE2 = '152.233.15.120', VN = '113.161.218.20', VN2 = '14.191.176.9';

test('IP khách sau Cloudflare → edge Railway (DataPacket): lấy CF-Connecting-IP, không lấy IP edge', () => {
  assert.equal(isProxyIp(EDGE), true);
  assert.equal(isProxyIp(EDGE2), true);
  assert.equal(isProxyIp('162.158.1.2'), true); // Cloudflare
  assert.equal(isProxyIp(VN), false);
  // Railway ghi đè X-Forwarded-For bằng IP edge của nó
  assert.equal(pickClientIp({ 'x-forwarded-for': EDGE, 'cf-connecting-ip': VN }, '10.0.0.2', on), VN);
  // Chuỗi đủ: khách tự ghi, Cloudflare, edge
  assert.equal(pickClientIp({ 'x-forwarded-for': `1.1.1.1, 162.158.1.2, ${EDGE}`, 'cf-connecting-ip': VN }, '10.0.0.2', on), VN);
  // Không có CF-Connecting-IP: X-Real-IP (Railway ghi đè) khác IP edge → dùng nó
  assert.equal(pickClientIp({ 'x-forwarded-for': EDGE, 'x-real-ip': VN2 }, '10.0.0.2', on), VN2);
  // Không qua edge / Cloudflare: header CF giả vẫn không được tin (giữ nguyên bảo mật cũ)
  assert.equal(pickClientIp({ 'x-forwarded-for': VN2, 'cf-connecting-ip': '8.8.8.8' }, '10.0.0.2', on), VN2);
  // Gọi thẳng tên miền Railway (bỏ qua Cloudflare) + tự ghi CF-Connecting-IP = IP người khác → bỏ, lấy X-Real-IP
  assert.equal(pickClientIp({ 'x-forwarded-for': EDGE, 'x-real-ip': VN2, 'cf-connecting-ip': '8.8.8.8' }, '10.0.0.2', on), VN2);
  // Đi qua Cloudflare → Railway: X-Real-IP là IP Cloudflare → tin CF-Connecting-IP
  assert.equal(pickClientIp({ 'x-forwarded-for': EDGE, 'x-real-ip': '162.158.1.2', 'cf-connecting-ip': VN }, '10.0.0.2', on), VN);
  // CF-Connecting-IP là chính IP edge (giả) → bỏ
  assert.equal(pickClientIp({ 'x-forwarded-for': EDGE, 'cf-connecting-ip': EDGE2 }, '10.0.0.2', on), EDGE);
});

test('Máy tính ở Việt Nam báo múi giờ Asia/Bangkok (Windows UTC+7) không bị chấm "múi giờ lạ"', () => {
  assert.equal(tzOk('Asia/Bangkok', ['Asia/Ho_Chi_Minh']), true);
  assert.equal(tzOk('Asia/Tokyo', ['Asia/Ho_Chi_Minh']), false);
  const s = scoreSession({ timezone: 'Asia/Bangkok', user_agent: 'Mozilla/5.0', language: 'vi', screen: '1920x1080', started_at: Date.now() });
  assert.ok(!s.hits.includes('timezone'), JSON.stringify(s));
  const t = scoreSession({ timezone: 'America/Los_Angeles', user_agent: 'Mozilla/5.0', language: 'vi', screen: '1920x1080', started_at: Date.now() });
  assert.ok(t.hits.includes('timezone'));
});

function seed(db, now) {
  const ins = db.prepare(`INSERT INTO sessions (id, visitor_id, ip, user_agent, language, screen, timezone, gclid, started_at, last_seen_at, duration_ms, fraud_score, mouse_moves)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  // 5 khách thật khác nhau, ứng dụng chỉ thấy IP edge
  for (let i = 0; i < 5; i++) ins.run('s' + i, 'v' + i, EDGE, 'UA' + i, 'vi', '390x844', 'Asia/Ho_Chi_Minh', 'G' + i, now - 3600_000 + i * 60_000, now - 3000_000, 120_000, 0, 10);
  ins.run('t0', 'v0', EDGE2, 'UA0', 'vi', '390x844', 'Asia/Ho_Chi_Minh', 'G0', now - 3600_000, now - 3000_000, 120_000, 0, 10); // phiên sinh đôi
  ins.run('bad', 'vb', EDGE, 'UAb', 'vi', '390x844', 'Asia/Ho_Chi_Minh', 'GB', now - 3600_000, now - 3000_000, 1000, 80, 0); // phiên điểm cao thật
}

test('Không chấm điểm / gắn cờ IP máy chủ trung gian', () => {
  const db = openDb(':memory:'), now = Date.now();
  seed(db, now);
  assert.equal(evaluateIp(db, EDGE, now), null);
  assert.equal(evaluateIp(db, EDGE2, now), null);
});

test('Dọn dữ liệu hỏng: bỏ cờ IP edge, trả chuyển đổi thật về hàng chờ, bản sinh đôi chỉ giữ 1', async () => {
  const db = openDb(':memory:'), now = Date.now();
  seed(db, now);
  db.exec(`CREATE TABLE IF NOT EXISTS fraud_marks (vid TEXT PRIMARY KEY, at INTEGER, reason TEXT)`);
  db.prepare("INSERT INTO ip_flags (ip, score, status, first_seen, last_seen) VALUES (?,?,?,?,?)").run(EDGE, 100, 'pending', now - DAY(), now);
  db.prepare("INSERT INTO ip_flags (ip, score, status, first_seen, last_seen) VALUES (?,?,?,?,?)").run('152.233.15.0/24', 90, 'approved', now - DAY(), now);
  db.prepare("INSERT INTO ip_flags (ip, score, status, first_seen, last_seen) VALUES (?,?,?,?,?)").run(VN, 90, 'pending', now - DAY(), now);
  const c = db.prepare(`INSERT INTO conversions (session_id, visitor_id, ip, name, gclid, created_at, suspicious, uploaded_to_ads, upload_error, flag_reason) VALUES (?,?,?,?,?,?,?,?,?,?)`);
  const t = now - 3500_000;
  const a = c.run('s0', 'v0', EDGE, 'zalo_click', 'G0', t, 1, 0, null, 'IP đang bị gắn cờ (pending)').lastInsertRowid;
  const twin = c.run('t0', 'v0', EDGE2, 'zalo_click', 'G0', t + 30, 1, 0, null, 'IP đang bị gắn cờ (approved)').lastInsertRowid;
  const b = c.run('s1', 'v1', EDGE, 'call_click', 'G1', t, 1, 0, null, 'IP đang bị gắn cờ (pending)').lastInsertRowid;
  const real = c.run('bad', 'vb', EDGE, 'zalo_click', 'GB', t, 1, 0, null, 'Phiên 80 điểm click ảo (ngưỡng 60); IP đang bị gắn cờ (pending)').lastInsertRowid;
  const vn = c.run('x', 'vx', VN, 'zalo_click', 'GX', t, 1, 0, null, 'IP đang bị gắn cờ (pending)').lastInsertRowid;
  const dupd = c.run('s2', 'v2', EDGE, 'zalo_click', 'G2', t, 1, 2, 'Trùng: cùng phiên đã có chuyển đổi #1 cách 0 giây — không đẩy', null).lastInsertRowid;
  db.prepare('INSERT INTO fraud_marks (vid, at, reason) VALUES (?,?,?)').run('v3', now - 1000, 'IP bị chặn');
  db.prepare('INSERT INTO fraud_marks (vid, at, reason) VALUES (?,?,?)').run('vb', now - 1000, 'IP bị chặn');

  const r = await repairEdgeData(db, { now, threshold: 60 });
  const get = (id) => db.prepare('SELECT suspicious, uploaded_to_ads, upload_error FROM conversions WHERE id = ?').get(id);
  assert.deepEqual({ ...get(a) }, { suspicious: 0, uploaded_to_ads: 0, upload_error: null });
  assert.equal(get(twin), undefined, 'bản sinh đôi bị xoá khỏi danh sách');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM conversions_twin_backup WHERE id = ?').get(twin).n, 1, 'có bản lưu để khôi phục');
  assert.equal(get(b).suspicious, 0);
  assert.equal(get(real).suspicious, 1, 'phiên điểm cao thật vẫn đáng ngờ');
  assert.equal(get(vn).suspicious, 1, 'IP khách thật bị gắn cờ: không đụng');
  assert.equal(get(dupd).uploaded_to_ads, 2, 'bản trùng cũ giữ nguyên');
  const st = (ip) => db.prepare('SELECT status FROM ip_flags WHERE ip = ?').get(ip).status;
  assert.equal(st(VN), 'pending');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ip_flags WHERE ip IN (?, ?)').get(EDGE, '152.233.15.0/24').n, 0, 'cờ IP trung gian bị xoá khỏi danh sách');
  // IP sai bị để trống ở mọi bảng, giá trị cũ còn trong bản lưu
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sessions WHERE ip = ? OR ip = ?').get(EDGE, EDGE2).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM conversions WHERE ip = ?').get(EDGE).n, 0);
  assert.ok(db.prepare("SELECT COUNT(*) n FROM edge_ip_backup WHERE tbl = 'sessions'").get().n >= 7);
  assert.equal(db.prepare('SELECT ip FROM conversions WHERE id = ?').get(vn).ip, VN, 'IP thật giữ nguyên');
  assert.ok(!db.prepare("SELECT 1 FROM fraud_marks WHERE vid = 'v3'").get());
  assert.ok(db.prepare("SELECT 1 FROM fraud_marks WHERE vid = 'vb'").get(), 'thiết bị có phiên click ảo thật giữ dấu');
  assert.equal(r.convs, 2); assert.equal(r.twins, 1);
  // Chạy lại không làm gì thêm
  const r2 = await repairEdgeData(db, { now, threshold: 60 });
  assert.equal(r2.convs + r2.twins + r2.flags + r2.marks, 0);
  assert.equal(edgeShare(db, { now, hours: 2 }).edge, 0);
  assert.equal(r.twinsRemoved, 1);
});

function DAY() { return 86400_000; }

test('Cờ IP khách thật bị kéo theo (đổi IP đếm cả IP edge, "thiết bị từng bị chặn") → chấm lại, không đủ điểm thì bỏ', async () => {
  const db = openDb(':memory:'), now = Date.now();
  const ins = db.prepare(`INSERT INTO sessions (id, visitor_id, ip, user_agent, language, screen, timezone, gclid, started_at, last_seen_at, duration_ms, fraud_score, mouse_moves)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  // 1 khách thật: 1 click từ IP VN (ở lại lâu), 2 lần đi qua edge (trước khi sửa: "3 IP khác nhau")
  ins.run('k1', 'vk', VN, 'UAk', 'vi', '390x844', 'Asia/Ho_Chi_Minh', 'GK1', now - 7200_000, now - 7000_000, 90_000, 0, 10);
  ins.run('k2', 'vk', EDGE, 'UAk', 'vi', '390x844', 'Asia/Ho_Chi_Minh', 'GK2', now - 7100_000, now - 7000_000, 90_000, 0, 10);
  ins.run('k3', 'vk', EDGE2, 'UAk', 'vi', '390x844', 'Asia/Ho_Chi_Minh', 'GK3', now - 7050_000, now - 7000_000, 90_000, 0, 10);
  db.prepare("INSERT INTO ip_flags (ip, score, reasons, status, first_seen, last_seen) VALUES (?,?,?,?,?,?)")
    .run(VN, 70, JSON.stringify(['+30 Cùng một thiết bị click quảng cáo từ 3 IP khác nhau (đổi IP)', '+40 Thiết bị từng bị chặn quay lại bằng IP mới']), 'pushed', now - 7200_000, now - 7000_000);
  db.prepare("INSERT INTO ip_flags (ip, score, reasons, status, first_seen, last_seen) VALUES (?,?,?,?,?,?)").run(EDGE, 100, '[]', 'pushed', now - 7200_000, now - 7000_000);
  // IP click ảo thật (lý do khác) không bị đụng
  db.prepare("INSERT INTO ip_flags (ip, score, reasons, status, first_seen, last_seen) VALUES (?,?,?,?,?,?)").run(VN2, 85, JSON.stringify(['+25 3 click quảng cáo trong 24h từ cùng IP']), 'pushed', now - 7200_000, now - 7000_000);
  const noAds = { mode: () => 'none', snapshotAt: () => now - 1000 }; // đã có danh sách IP đang chặn, VN không còn trong đó
  const r = await repairEdgeData(db, { now, threshold: 60, ipBlocks: noAds });
  const f = db.prepare('SELECT status, push_result FROM ip_flags WHERE ip = ?').get(VN);
  assert.equal(f.status, 'rejected');
  assert.match(f.push_result, /Chấm lại/);
  assert.equal(db.prepare('SELECT status FROM ip_flags WHERE ip = ?').get(VN2).status, 'pushed');
  assert.ok(r.cascade >= 1);
  assert.equal(isProxyIp('89.222.103.77'), true, 'edge Railway (CDNEXT / Datacamp) mới thấy trên dữ liệu thật');
});

test('Chấm lại dây chuyền: các IP của cùng 1 điện thoại không giữ cờ cho nhau qua luật "từng bị chặn quay lại"', async () => {
  const db = openDb(':memory:'), now = Date.now();
  const ins = db.prepare(`INSERT INTO sessions (id, visitor_id, ip, user_agent, language, screen, timezone, gclid, started_at, last_seen_at, duration_ms, fraud_score, mouse_moves)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const A = '125.235.213.10', B = '2402:800:63dd:1688::1';
  ins.run('p1', 'vp', A, 'UAp', 'vi', '390x844', 'Asia/Ho_Chi_Minh', 'GP1', now - 7200_000, now - 7100_000, 60_000, 0, 10);
  ins.run('p2', 'vp', B, 'UAp', 'vi', '390x844', 'Asia/Ho_Chi_Minh', 'GP2', now - 7000_000, now - 6900_000, 60_000, 0, 10);
  const why = JSON.stringify(['+40 Thiết bị từng bị chặn quay lại bằng IP mới', '+30 Cùng một thiết bị click quảng cáo từ 3 IP khác nhau (đổi IP)']);
  for (const ip of [A, B]) db.prepare("INSERT INTO ip_flags (ip, score, reasons, status, first_seen, last_seen) VALUES (?,?,?,?,?,?)").run(ip, 70, why, 'pushed', now - 7200_000, now - 6900_000);
  await repairEdgeData(db, { now, threshold: 40, ipBlocks: { mode: () => 'none', snapshotAt: () => now } });
  for (const ip of [A, B]) assert.equal(db.prepare('SELECT status FROM ip_flags WHERE ip = ?').get(ip).status, 'rejected', ip);
});

test('Sau khi dọn IP trung gian thành trống: báo cáo vẫn thấy thiếu IP thật, không báo "mọi lượt có IP thật"', async () => {
  const { dataQuality } = await import('../src/dataquality.js');
  const { integrityIssues } = await import('../src/integrity.js');
  const { purgeBadData } = await import('../src/edgerepair.js');
  const db = openDb(':memory:'), now = Date.now();
  const ins = db.prepare('INSERT INTO sessions (id, visitor_id, ip, user_agent, started_at, last_seen_at) VALUES (?,?,?,?,?,?)');
  for (let i = 0; i < 20; i++) ins.run('e' + i, 've' + i, EDGE, 'UA' + i, now - 3600_000, now - 3500_000); // 20 phiên qua edge
  for (let i = 0; i < 5; i++) ins.run('r' + i, 'vr' + i, VN, 'UAr' + i, now - 3600_000, now - 3500_000);   // 5 phiên IP thật
  ins.run('u0', 'vu', null, 'UAu', now - 3600_000, now - 3500_000);                                        // 1 phiên không rõ IP
  purgeBadData(db);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sessions WHERE ip IS NULL').get().n, 21);
  const es = edgeShare(db, { now });
  assert.deepEqual({ total: es.total, real: es.real, edge: es.edge, cleared: es.cleared, unknown: es.unknown }, { total: 26, real: 5, edge: 0, cleared: 20, unknown: 1 });
  assert.ok(es.missing > 0.8 && es.share > 0.7);
  const iss = integrityIssues(db, now);
  assert.ok(iss.some((x) => x.key === 'proxy_ip'), 'vẫn cảnh báo không lấy được IP thật');
  {
    const it = dataQuality(db, { now }).items.find((x) => x.key === 'real_ip');
    assert.equal(it.status, 'bad'); assert.doesNotMatch(it.detail, /Mọi lượt/); assert.match(it.detail, /\d+ đã dọn/);
  }
});

test('Sự cố đã sửa: 223 lượt cũ đã dọn IP, các lượt mới có IP thật → không còn cảnh báo "không lấy được IP thật"', async () => {
  const { dataQuality } = await import('../src/dataquality.js');
  const { integrityIssues } = await import('../src/integrity.js');
  const { purgeBadData } = await import('../src/edgerepair.js');
  const db = openDb(':memory:'), now = Date.now();
  const ins = db.prepare('INSERT INTO sessions (id, visitor_id, ip, user_agent, started_at, last_seen_at) VALUES (?,?,?,?,?,?)');
  for (let i = 0; i < 223; i++) ins.run('e' + i, 've' + i, EDGE, 'UA' + i, now - 20 * 3600_000 + i * 60_000, now - 20 * 3600_000 + i * 60_000); // trước khi sửa
  for (let i = 0; i < 33; i++) ins.run('r' + i, 'vr' + i, VN, 'UAr' + i, now - 6 * 3600_000 + i * 600_000, now - 6 * 3600_000 + i * 600_000); // sau khi sửa
  purgeBadData(db);
  assert.ok(edgeShare(db, { now }).share > 0.8, '24 giờ vẫn có 87% lượt cũ');
  assert.ok(!integrityIssues(db, now).some((x) => ['proxy_ip', 'unknown_ip'].includes(x.key)));
  const it = dataQuality(db, { now }).items.find((x) => x.key === 'real_ip');
  assert.notEqual(it.status, 'bad'); assert.match(it.detail, /lượt cũ/);
  // Lượt mới lại mang IP trung gian → cảnh báo ngay
  for (let i = 0; i < 40; i++) ins.run('n' + i, 'vn' + i, EDGE2, 'UAn' + i, now - 30 * 60_000 + i * 1000, now);
  assert.ok(integrityIssues(db, now).some((x) => x.key === 'proxy_ip'));
});
