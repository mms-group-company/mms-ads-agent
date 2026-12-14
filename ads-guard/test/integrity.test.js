// Cảnh báo tính đúng của dữ liệu thật: dựng lại đúng 2 sự cố 12/2026 và kiểm tra hệ thống TỰ báo
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { integrityIssues } = await import('../src/integrity.js');
const { trackingIssues } = await import('../src/monitor.js');
const { dataQuality } = await import('../src/dataquality.js');
const { vnDate } = await import('../src/range.js');

const DAY = 86400_000;
const keys = (a) => a.map((x) => x.key).sort();
const sess = (db) => db.prepare(`INSERT INTO sessions (id, visitor_id, ip, user_agent, language, screen, gclid, started_at, last_seen_at) VALUES (?,?,?,?,?,?,?,?,?)`);
const conv = (db) => db.prepare('INSERT INTO conversions (session_id, visitor_id, ip, name, gclid, created_at, suspicious) VALUES (?,?,?,?,?,?,?)');
const ads = (db) => db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, status, impressions, clicks, cost, conversions) VALUES (?,'1','C','SEARCH','ENABLED',100,?,100000,?)");

test('Dữ liệu sạch: không cảnh báo', () => {
  const db = openDb(':memory:'), now = Date.now(), s = sess(db);
  for (let i = 0; i < 30; i++) s.run('s' + i, 'v' + i, `113.161.${i}.5`, 'UA' + i, 'vi', '390x844', 'G' + i, now - i * 60_000, now - i * 60_000);
  for (let k = 1; k <= 17; k++) ads(db).run(vnDate(now - k * DAY), 100, 20);
  assert.deepEqual(keys(integrityIssues(db, now)), []);
});

test('Sự cố IP máy chủ trung gian: báo "không lấy được IP thật" + "chuyển đổi bị coi click ảo" + "Google Ads đếm tụt"', () => {
  const db = openDb(':memory:'), now = Date.now(), s = sess(db), c = conv(db);
  for (let i = 0; i < 40; i++) s.run('s' + i, 'v' + i, i % 2 ? '79.127.228.15' : '152.233.15.120', 'UA' + i, 'vi', '390x844', 'G' + i, now - i * 60_000, now - i * 60_000);
  // 30 ngày trước: ít đáng ngờ; 3 ngày qua: phần lớn đáng ngờ
  for (let i = 0; i < 40; i++) c.run('o' + i, 'ov' + i, '113.161.1.1', 'zalo_click', 'O' + i, now - 10 * DAY - i * 1000, i < 4 ? 1 : 0);
  for (let i = 0; i < 20; i++) c.run('s' + i, 'v' + i, '79.127.228.15', 'zalo_click', 'G' + i, now - DAY - i * 60_000, i < 15 ? 1 : 0);
  for (let k = 4; k <= 17; k++) ads(db).run(vnDate(now - k * DAY), 180, 20);
  for (let k = 1; k <= 3; k++) ads(db).run(vnDate(now - k * DAY), 170, 3);
  const k = keys(integrityIssues(db, now));
  for (const want of ['proxy_ip', 'susp_spike', 'ads_conv_drop']) assert.ok(k.includes(want), `thiếu ${want}: ${k}`);
  // đi qua giám sát (Telegram) và Chất lượng dữ liệu
  assert.ok(keys(trackingIssues(db, now)).includes('proxy_ip'));
  const dq = dataQuality(db, { days: 7, now });
  assert.equal(dq.items.find((x) => x.key === 'real_ip').status, 'bad');
});

test('Sự cố gắn mã 2 lần: báo "mã theo dõi chạy 2 lần"', () => {
  const db = openDb(':memory:'), now = Date.now(), s = sess(db), c = conv(db);
  for (let i = 0; i < 5; i++) {
    s.run('s' + i, 'v' + i, '113.161.1.' + i, 'UA', 'vi', '390x844', 'G' + i, now - i * 600_000, now);
    c.run('s' + i, 'v' + i, '113.161.1.' + i, 'zalo_click', 'G' + i, now - i * 600_000, 0);
    c.run('s' + i, 'v' + i, '113.161.1.' + i, 'zalo_click', 'G' + i, now - i * 600_000 + 30, 0);
  }
  assert.ok(keys(integrityIssues(db, now)).includes('double_tag'));
});

test('1 IP thường (không trong danh sách proxy) gom ≥ 30 thiết bị: cảnh báo có thể là proxy mới', () => {
  const db = openDb(':memory:'), now = Date.now(), s = sess(db);
  for (let i = 0; i < 35; i++) s.run('s' + i, 'v' + i, '203.0.113.7', 'UA' + i, 'vi', '390x844', null, now - i * 60_000, now);
  assert.ok(keys(integrityIssues(db, now)).includes('crowded_ip'));
});
