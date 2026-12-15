// Danh sách toàn bộ IP truy cập (Chống click ảo → Danh sách IP)
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { ipList, ipListCsv } = await import('../src/iplist.js');

test('Gộp theo IP: lượt vào, click QC, nghi ảo, chuyển đổi, trạng thái chặn; lọc & CSV', () => {
  const db = openDb(':memory:'), now = Date.now();
  const ins = db.prepare('INSERT INTO sessions (id, visitor_id, ip, gclid, started_at, last_seen_at, duration_ms, fraud_score, device) VALUES (?,?,?,?,?,?,?,?,?)');
  ins.run('a1', 'v1', '1.2.3.4', 'g1', now - 3600e3, now - 3500e3, 20000, 80, 'mobile');
  ins.run('a2', 'v2', '1.2.3.4', 'g2', now - 1800e3, now - 1700e3, 5000, 10, 'desktop');
  ins.run('b1', 'v3', '5.6.7.8', null, now - 600e3, now - 500e3, 90000, 0, 'desktop');
  ins.run('old', 'v9', '9.9.9.9', 'g9', now - 40 * 86400e3, now - 40 * 86400e3, 1000, 0, 'mobile');
  db.prepare("INSERT INTO conversions (ip, name, created_at, suspicious) VALUES ('5.6.7.8', 'call_click', ?, 0)").run(now - 500e3);
  db.prepare("INSERT INTO ip_flags (ip, score, status) VALUES ('1.2.3.4', 80, 'pushed')").run();
  db.prepare("INSERT INTO ads_daily (date, campaign_id, cost, clicks) VALUES (?, 'c', 100000, 10)").run(new Date(now + 7 * 3600e3).toISOString().slice(0, 10));

  const d = ipList(db, { days: 7, threshold: 60, now });
  assert.equal(d.total.ips, 2);
  const a = d.rows.find((r) => r.ip === '1.2.3.4');
  assert.equal(a.visits, 2); assert.equal(a.adClicks, 2); assert.equal(a.suspect, 2); // IP đã bị chặn → mọi click QC của IP tính nghi ảo (như thẻ Click quảng cáo nghi ảo) assert.equal(a.maxScore, 80);
  assert.equal(a.visitors, 2); assert.equal(a.estCost, 20000); assert.equal(a.status.key, 'blocked');
  assert.equal(d.rows.find((r) => r.ip === '5.6.7.8').conv, 1);
  assert.deepEqual(ipList(db, { days: 7, filter: 'suspect', now }).rows.map((r) => r.ip), ['1.2.3.4']);
  assert.deepEqual(ipList(db, { days: 7, filter: 'conv', now }).rows.map((r) => r.ip), ['5.6.7.8']);
  assert.deepEqual(ipList(db, { days: 7, filter: 'blocked', now }).rows.map((r) => r.ip), ['1.2.3.4']);
  assert.deepEqual(ipList(db, { days: 7, q: '5.6', now }).rows.map((r) => r.ip), ['5.6.7.8']);
  assert.equal(ipList(db, { days: 90, now }).total.ips, 3);
  assert.match(ipListCsv(d), /^﻿IP,Lượt vào,Click quảng cáo/);
});
