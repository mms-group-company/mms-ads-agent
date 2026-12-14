// Số liệu nhất quán giữa các trang: ngân sách tháng một nguồn, Google đếm ≫ khách thật, gộp cảnh báo chuyển đổi giảm,
// lead từ trang quản trị, nhật ký thao tác không ghi sự kiện giao diện.
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { makeSettings } = await import('../src/settings.js');
const { makeBudget } = await import('../src/budget.js');
const { makeBusiness } = await import('../src/business.js');
const { makeToday } = await import('../src/today.js');
const { siteAudit } = await import('../src/siteaudit.js');
const { actionLabel } = await import('../src/roles.js');
const { vnDate } = await import('../src/range.js');

const D = 86400_000;
const fresh = () => { const db = openDb(':memory:'); return { db, settings: makeSettings(db) }; };

test('Ngân sách tháng: một nguồn cho kế hoạch ngân sách và mục tiêu Kinh doanh', () => {
  const { db, settings } = fresh();
  const budget = makeBudget({ db, settings });
  const biz = makeBusiness({ db, settings, budget });
  // Chỉ đặt mục tiêu ở Kinh doanh → kế hoạch ngân sách dùng luôn con số đó
  biz.saveCfg({ goal: { spend: 50_000_000 } });
  assert.equal(budget.plan().monthly, 50_000_000);
  // Đổi ở trang Ngân sách → mục tiêu Kinh doanh đổi theo
  budget.saveConfig({ monthly: 30_000_000, tolerance: 10 });
  const ym = vnDate(Date.now()).slice(0, 7);
  assert.equal(biz.goalOf(ym).spend, 30_000_000);
  assert.equal(biz.goals().goal.spend, 30_000_000);
  // Lưu mục tiêu khác (không có ngân sách) không xoá ngân sách
  biz.saveCfg({ goal: { leads: 20 } });
  assert.equal(budget.plan().monthly, 30_000_000);
});

test('Việc cần làm: Google đếm gấp nhiều lần khách thật → việc Gấp', () => {
  const { db } = fresh();
  const ad = db.prepare('INSERT INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  for (let i = 1; i <= 10; i++) ad.run(vnDate(Date.now() - i * D), 'A', 'Search A', 'SEARCH', 'ENABLED', 1000, 100, 1_000_000, 10, 0, 0, 1_000_000);
  db.prepare("INSERT INTO leads (name, phone, created_at, status, quality) VALUES ('Lan', '0911000001', ?, 'contacted', 'ok')").run(Date.now() - 2 * D);
  const items = makeToday({ db }).list();
  const x = items.find((i) => i.key === 'conv_vs_leads');
  assert.ok(x, 'phải có cảnh báo');
  assert.equal(x.level, 'critical');
  assert.match(x.title, /100 chuyển đổi.*1 khách thật/);
});

test('Audit Website: lỗi đo lường đang mở được chấm chung, có phần yếu nhất', () => {
  const r = siteAudit({ measure: { issues: [], site: {} }, live: [{ level: 'critical', title: 'Google Ads đếm chuyển đổi giảm mạnh', href: '/coach' }],
    lp: [{ url: 'https://a.vn/', created_at: Date.now(), facts: { psi: { score: 30 } } }] });
  const m = r.pillars.find((p) => p.key === 'measure');
  assert.equal(m.score, 60);
  assert.equal(m.issues[0].title, 'Google Ads đếm chuyển đổi giảm mạnh');
  assert.ok(r.weakest && r.weakest.score <= 60);
});

test('Nhật ký thao tác: đường dẫn chưa có tên không hiện nguyên API', () => {
  assert.equal(actionLabel('/api/negatives'), 'Thêm từ khóa phủ định');
  assert.match(actionLabel('/api/xyz/abc'), /^Thao tác khác/);
});
