// Từ điển chỉ số dùng chung: chi phí / khách, ROAS tính cùng một quy tắc trên mọi trang; khách thật theo chiến dịch
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { makeSettings } = await import('../src/settings.js');
const { makeBusiness } = await import('../src/business.js');
const { makeKpi } = await import('../src/kpi.js');
const { makeRange, vnDate } = await import('../src/range.js');
const { totals } = await import('../src/report.js');
const { METRIC_DEFS, metricHelp, realByCampaign } = await import('../src/metrics.js');

const D = 86400_000, NOW = Date.now();
const day = (n) => vnDate(NOW - n * D);
const startOf = (d) => Date.parse(d + 'T00:00:00+07:00');

// 30 ngày quảng cáo 400.000 ₫/ngày, nhưng mã theo dõi chỉ gắn 10 ngày gần nhất (1 khách/ngày, 2 đơn 5 triệu)
function seed(db) {
  const ad = db.prepare('INSERT INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  const ld = db.prepare("INSERT INTO leads (created_at, quality, status, value, won_at, gclid, utm_campaign) VALUES (?, 'ok', ?, ?, ?, ?, ?)");
  for (let i = 0; i < 30; i++) {
    ad.run(day(i), 'A', 'Search A', 'SEARCH', 'ENABLED', 1000, 40, 400_000, 5, 0, 0, 0);
    if (i < 10) {
      const s = startOf(day(i)) + 3600_000, won = i === 2 || i === 4;
      ld.run(s, won ? 'won' : 'contacted', won ? 5_000_000 : 0, won ? s + 1000 : null, 'g' + i, 'Search A');
    }
  }
}

test('Chỉ số chính: chi phí / khách và ROAS chỉ tính chi phí từ ngày bắt đầu ghi nhận khách (khớp Tổng quan / Điều hành)', () => {
  const db = openDb(':memory:'), settings = makeSettings(db), business = makeBusiness({ db, settings });
  seed(db);
  const R = makeRange(day(29), day(0));
  const v = Object.fromEntries(makeKpi({ db, settings, business }).board(R).items.map((x) => [x.id, x.value]));
  assert.equal(v.spend, 30 * 400_000, 'chi phí cả kỳ vẫn hiện đủ');
  assert.equal(v.cpl, 400_000, '10 ngày ghi nhận × 400.000 ÷ 10 khách');
  assert.equal(v.roas, 10_000_000 / 4_000_000);
  assert.equal(v.cost_per_sale, 2_000_000);
  // Cùng quy tắc với report.totals (Tổng quan agency, Điều hành, báo cáo tuần)
  const t = totals(db, { from: R.from, to: R.to, start: R.since, end: R.until + 1 });
  assert.equal(t.cpl, v.cpl);
  assert.equal(t.roas, v.roas);
});

test('Khách thật theo chiến dịch: chi phí từ ngày ghi nhận, Google đếm gấp bao nhiêu lần', () => {
  const real = realByCampaign({
    leadsRows: [{ campaign: 'Search A', valid: 6, won: 1, revenue: 9_000_000 }, { campaign: 'Search A', valid: 4, won: 1, revenue: 1_000_000 }, { campaign: '(Gọi điện)', valid: 3 }],
    campaigns: [{ campaign_name: 'Search A', conversions: 50 }, { campaign_name: 'PMax', conversions: 20 }],
    trackedBy: new Map([['Search A', 4_000_000], ['PMax', 1_000_000]]),
  });
  const a = real.get('Search A'), p = real.get('PMax');
  assert.deepEqual({ leads: a.leads, won: a.won, revenue: a.revenue }, { leads: 10, won: 2, revenue: 10_000_000 });
  assert.equal(a.cpl, 400_000);
  assert.equal(a.roas, 2.5);
  assert.equal(a.gap, 5, 'Google đếm 50 chuyển đổi cho 10 khách thật');
  assert.equal(p.leads, 0); assert.equal(p.cpl, null); assert.equal(p.gap, null, 'chưa đủ khách thì không so');
});

test('Từ điển chỉ số: tên khác nhau cho chỉ số khác định nghĩa, có công thức', () => {
  const labels = Object.values(METRIC_DEFS).map((d) => d.label);
  assert.equal(new Set(labels).size, labels.length, 'không trùng tên');
  for (const [k, d] of Object.entries(METRIC_DEFS)) { assert.ok(d.formula, k); assert.ok(metricHelp(k).startsWith(d.label)); }
  assert.notEqual(METRIC_DEFS.cpl_ads.label, METRIC_DEFS.cpl_all.label);
  assert.match(METRIC_DEFS.cpa_google.label, /theo Google/);
});
