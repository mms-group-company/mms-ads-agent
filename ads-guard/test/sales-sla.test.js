// Phân công lead tự động (quy tắc riêng, ít việc nhất, giới hạn, chuyển sale khi quá hạn) + SLA gọi khách
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { makeSettings } = await import('../src/settings.js');
const { makeLeads } = await import('../src/leads.js');
const { makeSales } = await import('../src/sales.js');

const MIN = 60_000;
const ALLDAY = { start: 0, end: 24, days: [0, 1, 2, 3, 4, 5, 6] }; // không phụ thuộc giờ chạy test

function setup(cfg, now = Date.now()) {
  const db = openDb(':memory:'), settings = makeSettings(db), sent = [];
  const sales = makeSales({ db, settings, send: async (t) => { sent.push(t); }, enabledTg: () => true, buttons: () => false });
  sales.saveConfig({ work: ALLDAY, ...cfg });
  const leads = makeLeads(db, { onLead: (id, q) => sales.assign(id, q, now) });
  const add = (o = {}, at = now) => leads.insert({ name: 'Khách', phone: `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`, message: 'Báo giá', source: 'web', ...o }, null, at).id;
  const owner = (id) => db.prepare('SELECT assigned_to a FROM leads WHERE id = ?').get(id).a;
  return { db, sales, leads, add, owner, sent };
}

test('Chia lead: quy tắc riêng theo chiến dịch / trang được ưu tiên, sale nghỉ hoặc đủ giới hạn thì chia đều', () => {
  const { db, sales, add, owner } = setup({
    reps: [{ name: 'Lan' }, { name: 'Hùng' }, { name: 'Mai', max: 1 }],
    routes: [{ field: 'campaign', contains: 'hà nội', rep: 'Mai' }, { field: 'page', contains: '/bao-gia', rep: 'Hùng' }],
  });
  const a = add({ utm_campaign: 'Search - Hà Nội' });
  assert.equal(owner(a), 'Mai');
  assert.match(db.prepare("SELECT note FROM lead_log WHERE lead_id = ? AND kind = 'assign'").get(a).note, /quy tắc chiến dịch chứa "hà nội"/);
  // Mai đã đủ 1 lead đang mở → lead Hà Nội tiếp theo chia đều
  const b = add({ utm_campaign: 'Search - Hà Nội' });
  assert.notEqual(owner(b), 'Mai');
  assert.equal(owner(add({ page_url: 'https://x.vn/bao-gia?sp=1' })), 'Hùng');
  // Quy tắc trỏ tới sale không có trong danh sách → báo lỗi
  assert.throws(() => sales.saveConfig({ routes: [{ field: 'campaign', contains: 'x', rep: 'Không có' }] }), /chưa có sale tên/);
  assert.throws(() => sales.saveConfig({ routes: [{ field: 'bad', contains: 'x', rep: 'Lan' }] }), /không hợp lệ/);
});

test('Chia lead: chế độ "ít lead đang mở nhất"', () => {
  const { db, add, owner } = setup({ reps: [{ name: 'Lan' }, { name: 'Hùng' }], assign: 'load' });
  const ids = [add(), add(), add()];
  assert.deepEqual(ids.map(owner), ['Lan', 'Hùng', 'Lan']);
  // Lan chốt xong 2 lead → lead mới cho Lan (ít lead mở hơn Hùng... bằng 0 so với 1)
  db.prepare("UPDATE leads SET status = 'won' WHERE assigned_to = 'Lan'").run();
  assert.equal(owner(add()), 'Lan');
});

test('Quá hạn chưa gọi → chuyển cho sale khác 1 lần; tắt thì không chuyển', async () => {
  const now = Date.now();
  const { db, sales, add, owner, sent } = setup({ reps: [{ name: 'Lan' }, { name: 'Hùng' }], remindMin: 5, escalateMin: 15, reassignMin: 10 }, now - 12 * MIN);
  const id = add({}, now - 12 * MIN);
  assert.equal(owner(id), 'Lan');
  const fresh = add({}, now - 2 * MIN);
  const r = await sales.tick(now);
  assert.equal(r.reassigned, 1);
  assert.equal(owner(id), 'Hùng');
  assert.equal(owner(fresh), 'Hùng');                    // lead mới chưa quá hạn: giữ nguyên
  assert.ok(sent.some((t) => /Lead #\d+ chuyển cho <b>Hùng<\/b>/.test(t)));
  db.prepare('UPDATE leads SET contacted_at = ? WHERE id = ?').run(now, fresh);
  assert.equal((await sales.tick(now + 30 * MIN)).reassigned, 0); // mỗi lead chỉ chuyển 1 lần
  assert.equal(owner(id), 'Hùng');
  assert.throws(() => sales.saveConfig({ reassignMin: 3 }), /lâu hơn thời gian nhắc/);
  sales.saveConfig({ reassignMin: 0 });
  const late = add({}, now - 60 * MIN);
  assert.equal((await sales.tick(now)).reassigned, 0);
  assert.ok(owner(late));
  assert.equal(db.prepare("SELECT COUNT(*) n FROM lead_log WHERE kind = 'reassign'").get().n, 1);
});

test('SLA: tỉ lệ gọi đúng hạn theo sale, lead đang trễ, lead đã xử lý không tính trễ', () => {
  const now = Date.now();
  const { db, sales, add } = setup({ reps: [{ name: 'Lan' }, { name: 'Hùng' }], slaMin: 15 }, now);
  const set = (id, created, contacted, status = null) => db.prepare('UPDATE leads SET created_at = ?, contacted_at = ?, status = COALESCE(?, status) WHERE id = ?').run(created, contacted, status, id);
  const a = add(), b = add(), c = add(), d = add(), e = add(), f = add();
  set(a, now - 120 * MIN, now - 110 * MIN, 'contacted');   // Lan: 10 phút → đúng hạn
  set(b, now - 120 * MIN, now - 60 * MIN, 'contacted');    // Hùng: 60 phút → trễ
  set(c, now - 100 * MIN, now - 95 * MIN, 'contacted');    // Lan: đúng hạn
  set(d, now - 40 * MIN, null);                            // Hùng: chưa gọi, chờ 40 phút → đang trễ
  set(e, now - 5 * MIN, null);                             // Lan: chờ 5 phút → còn trong hạn
  set(f, now - 90 * MIN, null, 'won');                     // Hùng: chốt mà chưa bấm "đã liên hệ" → không tính trễ
  const s = sales.sla(7, now);
  assert.equal(s.slaMin, 15);
  assert.deepEqual([s.met, s.missed, s.open], [3, 2, 1]);
  assert.equal(s.rate, 0.6);
  assert.deepEqual(s.breaches.map((x) => x.id), [d]);
  const lan = s.reps.find((r) => r.name === 'Lan'), hung = s.reps.find((r) => r.name === 'Hùng');
  assert.deepEqual([lan.met, lan.missed, lan.open, lan.rate], [2, 0, 1, 1]);
  assert.deepEqual([hung.met, hung.missed, hung.rate], [1, 2, 1 / 3]);
  assert.equal(s.reps[0].name, 'Hùng');                  // sale tệ nhất lên đầu
  assert.equal(sales.status(7, now).sla.rate, 0.6);
});
