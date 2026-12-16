// MCC: hạn mức tài khoản (account budget) — các lỗi thấy trên /mcc ngày 16-12
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { assessAccount, budgetRunway, runwayText } = await import('../src/mcc.js');
const { pickAccountBudget } = await import('../src/google.js');

const DAY = 86400_000;
const T = Date.parse('2026-12-16T05:00:00Z'); // 12:00 giờ VN
const vn = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const day = (n, cost, conv = 1) => ({ date: vn(T - n * DAY), cost, conv, clicks: 10 });
const ok = { status: 'ENABLED' };
const keys = (h) => assessAccount(ok, { campaigns: 1, dailyBudget: 100000, disapproved: 0, accountBudget: null, days: [], ...h }, T).map((i) => `${i.key}:${i.level}`);

test('Agrita: hạn mức còn 991 ₫, chiến dịch bật, Google không trả dòng nào cho 7 ngày → phải báo đỏ', () => {
  const k = keys({ dailyBudget: 200000, days: [], accountBudget: { limit: 10_000_000, served: 9_999_009, end: null } });
  assert.ok(k.includes('budget_low:red'), k.join());
  assert.ok(k.includes('nospend:red'), 'ngày thiếu dữ liệu phải tính là 0 ₫');
});

test('HCN: còn ~13 giờ thì hiện theo giờ, không phải "0 ngày"', () => {
  const days = [1, 2, 3, 4, 5, 6, 7].map((n) => day(n, 265000));
  const i = assessAccount(ok, { campaigns: 1, dailyBudget: 1300000, disapproved: 0, days, accountBudget: { limit: 5_000_000, served: 4_851_852, end: null } }, T).find((x) => x.key === 'budget_low');
  assert.equal(i.level, 'red');
  assert.match(i.text, /≈ 13 giờ chạy — dự kiến hết khoảng \d\d:\d\d 17\/12/);
  assert.equal(runwayText(5.7), '5,7 ngày');
});

test('TKC: còn ~5,7 ngày → cảnh báo vàng sớm', () => {
  const days = [1, 2, 3, 4, 5, 6, 7].map((n) => day(n, 2_020_000));
  assert.ok(keys({ dailyBudget: 6_290_000, days, accountBudget: { limit: 50_000_000, served: 38_511_203, end: null } }).includes('budget_low:amber'));
});

test('Không có ngân sách tài khoản (thanh toán tự động) → không báo "HẾT"', () => {
  assert.deepEqual(keys({ campaigns: 0, dailyBudget: 0, accountBudget: null }), []);
  assert.equal(budgetRunway({ days: [], accountBudget: null }, T).kind, 'none');
});

test('Chọn đúng ngân sách đang hiệu lực, không lấy ngân sách cũ đã hết hạn', () => {
  const old = { approvedStartDateTime: '2026-10-01 00:00:00', approvedEndDateTime: '2026-11-30 23:59:59', approvedSpendingLimitMicros: '5000000000000', amountServedMicros: '5000000000000' };
  const cur = { approvedStartDateTime: '2026-12-01 00:00:00', approvedEndTimeType: 'FOREVER', approvedSpendingLimitMicros: '8000000000000',
    adjustedSpendingLimitMicros: '9000000000000', amountServedMicros: '2000000000000' };
  const b = pickAccountBudget([old, cur], T);
  assert.deepEqual([b.limit, b.served, b.end, !!b.expired], [9_000_000, 2_000_000, null, false], 'dùng hạn mức ĐÃ điều chỉnh');
  const ex = pickAccountBudget([old], T);
  assert.equal(ex.expired, true);
  assert.ok(keys({ accountBudget: ex, days: [day(1, 0), day(2, 50000)] }).includes('budget_expired:red'));
  assert.equal(pickAccountBudget([{ ...cur, approvedSpendingLimitType: 'INFINITE', adjustedSpendingLimitMicros: undefined, approvedSpendingLimitMicros: undefined }], T).limit, null);
  // Thiếu số hạn mức (không phải INFINITE) → "không đọc được", không coi là 0 ₫ = hết
  const unk = pickAccountBudget([{ approvedStartDateTime: '2026-12-01 00:00:00', amountServedMicros: '1000000' }], T);
  assert.equal(budgetRunway({ days: [], accountBudget: unk }, T).kind, 'unknown');
  assert.equal(pickAccountBudget([], T), null);
});

test('Hết hạn mức thì không báo trùng "2 ngày không tiêu"', () => {
  assert.deepEqual(keys({ days: [day(3, 100000), day(2, 0), day(1, 0)], accountBudget: { limit: 1_000_000, served: 1_000_000, end: null } }), ['budget_out:red']);
});
