// Rà soát 10/12: cảnh báo biến động chỉ so NGÀY ĐÃ TRỌN (hôm qua) — hôm nay đang chạy dở / dòng ngày mai không được báo nhầm
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { anomalies } = await import('../src/api.js');

const DAY = 86400_000, vn = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);

test('hôm nay mới chạy vài giờ (0 chuyển đổi) không bị báo "Chuyển đổi giảm 100%" / "Không tiêu tiền"; hôm qua vẫn được so', () => {
  const db = openDb(':memory:'), now = Date.parse('2026-12-10T04:00:00Z'); // 11 giờ sáng VN
  const ins = db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, status, impressions, clicks, cost, conversions, conv_value, invalid_clicks, budget) VALUES (?,?,?, 'SEARCH', 'ENABLED', 1000, ?, ?, ?, 0, 0, 2000000)");
  for (let i = 2; i <= 8; i++) { ins.run(vn(now - i * DAY), 'A', 'Curoa - VN', 100, 1_000_000, 10); ins.run(vn(now - i * DAY), 'B', 'Bangtai-VN', 100, 1_000_000, 10); }
  ins.run(vn(now - DAY), 'A', 'Curoa - VN', 100, 1_000_000, 10); // hôm qua bình thường
  ins.run(vn(now - DAY), 'B', 'Bangtai-VN', 100, 1_000_000, 2);  // hôm qua giảm thật
  ins.run(vn(now), 'A', 'Curoa - VN', 5, 40_000, 0);              // hôm nay đang chạy dở
  ins.run(vn(now), 'B', 'Bangtai-VN', 0, 0, 0);
  ins.run(vn(now + DAY), 'A', 'Curoa - VN', 0, 0, 0);             // dòng ngày mai (lệch múi giờ) — bỏ qua
  const A = anomalies(db, now);
  assert.ok(A.every((a) => a.date === vn(now - DAY)), 'chỉ báo theo hôm qua');
  assert.ok(!A.some((a) => a.campaign === 'Curoa - VN'), JSON.stringify(A));
  assert.ok(A.some((a) => a.campaign === 'Bangtai-VN' && /Chuyển đổi giảm 80%/.test(a.msg)), 'giảm thật hôm qua vẫn được báo');
  assert.deepEqual(anomalies(openDb(':memory:'), now), []);
});
