// G5 "Chỉ số click ảo Việt Nam" theo quý: ẩn danh, mỗi ngành cần ≥ 5 doanh nghiệp
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { makeBenchmark, quarterRange } = await import('../src/benchmark.js');

test('quarterRange: quý cụ thể và quý gần nhất đã kết thúc', () => {
  assert.deepEqual(quarterRange('2026-Q4'), { key: '2026-Q4', label: 'Quý 4/2026', from: '2026-10-01', to: '2026-12-31' });
  assert.deepEqual(quarterRange('2026-Q1'), { key: '2026-Q1', label: 'Quý 1/2026', from: '2026-01-01', to: '2026-03-31' });
  assert.equal(quarterRange('', Date.parse('2026-12-19T05:00:00Z')).key, '2026-Q3');
  assert.equal(quarterRange('', Date.parse('2027-02-01T05:00:00Z')).key, '2026-Q4');
});

test('chỉ số theo ngành ≥ 5 DN, ngành ít hơn bị ẩn, không lộ tên; trang HTML có so với quý trước', () => {
  const mk = (id, name, industry, rate, q = '2026-07-15', clicks = 1000) => {
    const db = openDb(':memory:');
    const inv = Math.round(clicks * rate);
    db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, impressions, clicks, cost, invalid_clicks) VALUES (?, '1', 'C', 10000, ?, 5000000, ?)").run(q, clicks - inv, inv);
    return { row: { id, name, industry }, ws: { db, run: (f) => f() } };
  };
  const list = [
    ...[0.04, 0.06, 0.08, 0.12, 0.2].map((r, i) => mk(i + 1, `Nha khoa Bí Mật ${i}`, 'nha-khoa', r)),
    mk(10, 'Spa Kín', 'tham-my', 0.3), mk(11, 'Spa Kín 2', 'tham-my', 0.25),
    mk(12, 'Ít dữ liệu', 'nha-khoa', 0.5, '2026-07-15', 50),
    // quý trước (Q2) để so xu hướng
    ...[0.05, 0.05, 0.05, 0.05, 0.05].map((r, i) => mk(20 + i, `Q2 ${i}`, 'nha-khoa', r, '2026-05-10')),
  ];
  const b = makeBenchmark({ clients: { all: () => list }, brand: () => 'MMS GROUP' });
  const x = b.fraudIndex('2026-Q3');
  assert.equal(x.businesses, 7, 'DN dưới 100 lượt không tính');
  assert.equal(x.industries.length, 1);
  assert.equal(x.industries[0].key, 'nha-khoa'); assert.equal(x.industries[0].n, 5);
  assert.ok(Math.abs(x.industries[0].median - 0.08) < 1e-9);
  assert.ok(Math.abs(x.industries[0].over10 - 0.4) < 1e-9);
  assert.equal(x.hiddenIndustries, 1);
  assert.equal(x.overall.n, 7); assert.equal(x.overall.clicks, 7000);
  const html = b.fraudIndexHtml('2026-Q3');
  assert.match(html, /Chỉ số click ảo Việt Nam/); assert.match(html, /MMS GROUP · Quý 3\/2026/);
  assert.match(html, /Nha khoa/); assert.match(html, /▲ 3 điểm so với quý trước/);
  assert.doesNotMatch(html, /Bí Mật|Spa Kín|Thẩm mỹ/);
  // Quý chưa đủ 5 DN → không công bố
  assert.equal(b.fraudIndex('2025-Q1').overall, null);
  assert.match(b.fraudIndexHtml('2025-Q1'), /Chưa đủ 5 doanh nghiệp/);
});
