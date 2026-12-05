// Phí dịch vụ (47) + so sánh mặt bằng ngành (48)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { calcFee } = await import('../src/billing.js');

let server, base, db, owner;
before(async () => {
  db = openDb(':memory:');
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
const post = (p, body, cookie = owner) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body || {}) })
  .then(async (r) => ({ ...(await r.clone().json().catch(() => ({}))), code: r.status, cookie: r.headers.get('set-cookie')?.split(';')[0] }));
const getJ = (p, cookie = owner) => fetch(base + p, { headers: { cookie } }).then(async (r) => ({ ...(await r.json().catch(() => ({}))), code: r.status }));
const VN = 7 * 3600e3;
const entryOf = (ws) => server.clients.all().find((x) => x.ws === ws);
const day = (n) => new Date(Date.now() + VN - n * 86400e3).toISOString().slice(0, 10);

test('cách tính phí', () => {
  assert.equal(calcFee({ mode: 'fixed', fixed: 5e6 }, 1e8), 5e6);
  assert.equal(calcFee({ mode: 'percent', percent: 10 }, 3e7), 3e6);
  assert.equal(calcFee({ mode: 'percent', percent: 10, min_fee: 5e6 }, 3e7), 5e6, 'tối thiểu');
  assert.equal(calcFee({ mode: 'mixed', fixed: 2e6, percent: 5 }, 4e7), 4e6);
});

test('lập phiếu tháng, VAT, điều chỉnh, đã thu, trang phiếu có QR, kèm báo cáo tháng', async () => {
  owner = (await post('/api/auth/login', { user: 'admin', password: 'matkhau-test-1' }, null)).cookie;
  await post('/api/clients', { name: 'Nha khoa Ánh Dương' });
  const e = server.clients.bySlug('nha-khoa-anh-duong');
  // Chi phí tháng 11/2026: 40 triệu (2 ngày × 20 triệu); tháng 12 không tính
  const ins = e.db.prepare('INSERT INTO ads_daily (date, campaign_id, campaign_name, impressions, clicks, cost, conversions, invalid_clicks) VALUES (?,?,?,?,?,?,?,?)');
  ins.run('2026-11-03', '1', 'Implant', 5000, 400, 2e7, 10, 5); ins.run('2026-11-20', '1', 'Implant', 5000, 400, 2e7, 10, 5); ins.run('2026-12-01', '1', 'Implant', 100, 10, 9e6, 0, 0);

  // Sai dữ liệu
  assert.equal((await post(`/api/billing/plan/${e.id}`, { mode: 'percent', percent: 0 })).code, 400);
  assert.equal((await post(`/api/billing/plan/${e.id}`, { mode: 'fixed', fixed: 1, vat: 7 })).code, 400);
  let r = await post(`/api/billing/plan/${e.id}`, { mode: 'mixed', fixed: 3e6, percent: 10, vat: 8, bill_to: 'Công ty TNHH Ánh Dương\nMST 0312345678' });
  assert.equal(r.plan.mode, 'mixed');
  assert.equal((await post('/api/billing/config', { bin: '970436', account: '0071 000 123 456', holder: 'Công ty MMS' })).config.account, '0071000123456');
  assert.equal((await post('/api/billing/config', { bin: '999999' })).code, 400);

  r = await post('/api/billing/generate', { month: '2026-11' });
  assert.equal(r.invoices.length, 1);
  let inv = r.invoices[0];
  assert.equal(inv.spend, 4e7); assert.equal(inv.fee, 7e6); assert.equal(inv.vat, 560000); assert.equal(inv.total, 7_560_000);
  assert.equal(inv.status, 'draft');
  assert.match(inv.number, /^DNTT-202611-\d{3}$/);
  // Phiếu nháp: khách không xem được
  const tok = db.prepare('SELECT report_token FROM clients WHERE id = ?').get(e.id).report_token;
  assert.equal((await fetch(`${base}/r/${tok}/invoice/2026-11`)).status, 404);
  // Điều chỉnh giảm 1 triệu → VAT tính lại
  r = await post(`/api/billing/invoice/${inv.id}`, { adjust: -1e6, adjust_note: 'Giảm do nghỉ lễ' });
  assert.equal(r.invoice.total, 6_480_000);
  // Chi phí tăng thêm → tính lại vẫn giữ điều chỉnh
  ins.run('2026-11-25', '2', 'Niềng', 1000, 100, 1e7, 1, 0);
  r = await post(`/api/billing/invoice/${inv.id}`, { recalc: true });
  assert.equal(r.invoice.fee, 8e6); assert.equal(r.invoice.total, 7_560_000);

  // Gửi kèm báo cáo tháng (ngày 1/12): chuyển "Đã gửi", email có phần phí + link phiếu
  const b = server.billing.forMonthlyReport(entryOf(e), '2026-11', 'https://ads.example.vn');
  assert.match(b.html, /Phí dịch vụ tháng 11\/2026/); assert.match(b.html, /Vietcombank · 0071000123456/);
  assert.match(b.text, new RegExp(`/r/${tok}/invoice/2026-11`));
  inv = db.prepare('SELECT * FROM invoices WHERE id = ?').get(inv.id);
  assert.equal(inv.status, 'sent');
  // Đã gửi thì "lập lại" không đổi
  await post('/api/billing/generate', { month: '2026-11' });
  assert.equal(db.prepare('SELECT total FROM invoices WHERE id = ?').get(inv.id).total, inv.total);

  // Trang phiếu công khai: có QR + thông tin chuyển khoản, nội dung không dấu
  let html = await (await fetch(`${base}/r/${tok}/invoice/2026-11`)).text();
  assert.match(html, /ĐỀ NGHỊ THANH TOÁN/); assert.match(html, /<svg[^>]+aria-label="Mã QR"/);
  assert.match(html, /Công ty TNHH Ánh Dương/); assert.match(html, /DNTT 202611 \d{3} Nha khoa Anh Duong/);
  // Trang báo cáo tháng có thẻ phí dịch vụ

  // Trang báo cáo tháng 11 có thẻ phí dịch vụ (xem lúc 1/12)
  assert.match(server.billing.reportBlock(entryOf(e), '2026-11', tok), /Phí dịch vụ tháng 11\/2026[\s\S]*invoice\/2026-11/);
  // Danh sách + chưa thu
  let L = await getJ('/api/billing?month=2026-11');
  assert.equal(L.totals.invoiced, inv.total); assert.equal(L.unpaid.length, 1);
  r = await post(`/api/billing/invoice/${inv.id}/paid`, { note: 'CK 05/12' });
  assert.equal(r.invoice.status, 'paid');
  L = await getJ('/api/billing?month=2026-11');
  assert.equal(L.totals.paid, inv.total); assert.equal(L.unpaid.length, 0);
  assert.equal((await post(`/api/billing/invoice/${inv.id}`, { adjust: 5 })).code, 400, 'đã thu không sửa');
  html = await (await fetch(`${base}/r/${tok}/invoice/2026-11`)).text();
  assert.match(html, /ĐÃ THANH TOÁN/); assert.doesNotMatch(html, /aria-label="Mã QR"/);

  // Nhân viên (kể cả quản lý) không vào được phí dịch vụ
  await post('/api/users', { name: 'Hà', username: 'hathu', role: 'manager', clients: 'all', password: 'matkhau-ha-123', mustChange: false });
  const mc = (await post('/api/auth/login', { user: 'hathu', password: 'matkhau-ha-123' }, null)).cookie;
  assert.ok(mc, 'quản lý đăng nhập được');
  assert.equal((await getJ('/api/billing', mc)).code, 403);
  assert.equal((await fetch(base + '/billing', { headers: { cookie: mc }, redirect: 'manual' })).status, 302, 'về trang chủ của nhân viên');
});

test('so sánh mặt bằng ngành: cần ≥ 3 khách, không lộ tên khách khác', async () => {
  const mk = async (name, cpcK, leads, won) => {
    await post('/api/clients', { name });
    const slug = name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const e = server.clients.bySlug(slug);
    for (let i = 1; i <= 20; i++) e.db.prepare('INSERT INTO ads_daily (date, campaign_id, campaign_name, impressions, clicks, cost, invalid_clicks) VALUES (?,?,?,?,?,?,?)').run(day(i), '1', 'C', 1000, 20, 20 * cpcK * 1000, 1);
    const ld = e.db.prepare("INSERT INTO leads (created_at, name, phone, quality, status, won_at, value) VALUES (?,?,?,?,?,?,?)");
    for (let i = 0; i < leads; i++) ld.run(Date.now() - (i + 2) * 86400e3, 'K' + i, '090000000' + (i % 10), 'ok', i < won ? 'won' : 'new', i < won ? Date.now() - 86400e3 : null, i < won ? 1e6 : 0);
    await post(`/api/clients/${e.id}`, { industry: 'nha-khoa' });
    return e;
  };
  const a = await mk('Nha khoa Một', 5, 20, 4);
  await mk('Nha khoa Hai', 8, 10, 1);
  let B = await getJ('/api/clients/benchmark');
  let me = B.items.find((x) => x.id === a.id);
  // Mới 2 khách nha khoa có số liệu (Ánh Dương: dữ liệu cũ) → so với toàn agency hoặc chưa đủ
  assert.notEqual(me.metrics.cpc.scope, 'industry');
  await mk('Nha khoa Ba', 12, 8, 0);
  server.benchmark.reset();
  B = await getJ('/api/clients/benchmark');
  me = B.items.find((x) => x.id === a.id);
  assert.equal(me.metrics.cpc.scope, 'industry'); assert.equal(me.metrics.cpc.n, 3);
  assert.equal(Math.round(me.metrics.cpc.median), 8000);
  assert.equal(me.metrics.cpc.value, 5000);
  assert.match(me.metrics.cpc.verdict, /^good/);
  assert.ok(me.metrics.cpl.median > 0);
  assert.equal(me.metrics.close.value, 0.2);
  // Khối trong báo cáo gửi khách: có số trung vị, không có tên khách khác
  const blk = server.benchmark.emailBlock(entryOf(a));
  assert.match(blk.html, /So với mặt bằng ngành/); assert.match(blk.html, /3 doanh nghiệp ngành Nha khoa/);
  assert.doesNotMatch(blk.html + blk.text, /Hai|Ba\b|Ánh Dương/);
  const tok = db.prepare('SELECT report_token FROM clients WHERE id = ?').get(a.id).report_token;
  const page = await (await fetch(`${base}/r/${tok}`)).text();
  assert.match(page, /So với mặt bằng ngành/); assert.doesNotMatch(page, /Nha khoa Hai/);
  // Tắt hiện trong báo cáo
  await post(`/api/clients/${a.id}`, { bench_report: false });
  assert.equal(server.benchmark.emailBlock(entryOf(a)), null);
  assert.equal((await post(`/api/clients/${a.id}`, { industry: 'abc' })).code, 400);
});
