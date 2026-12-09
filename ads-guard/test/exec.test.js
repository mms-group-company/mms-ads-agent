// 69–72, 75, 77, 85 (Điều hành cấp agency) + đường dẫn / phân quyền của 73–87
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { vnDate } = await import('../src/range.js');
const { permFor, rootPermFor } = await import('../src/roles.js');

const D = 86400_000, NOW = Date.now();
const day = (n) => vnDate(NOW - n * D);
const monthAgo = (n) => { const d = new Date(NOW + 7 * 3600_000); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - n); return d.toISOString().slice(0, 7); };
let server, base, db, owner, lan, viewer, manager, A, B;
const call = (cookie, p, body) => fetch(base + p, { method: body === undefined ? 'GET' : 'POST', redirect: 'manual', headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (cookie, p, body) => { const r = await call(cookie, p, body); return { ...(await r.json().catch(() => ({}))), code: r.status }; };
const login = async (user, password) => (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user, password }) })).headers.get('set-cookie')?.split(';')[0];
const SITE = '<html><head><script src="https://www.googletagmanager.com/gtag/js?id=AW-111"></script></head><body><a href="tel:0900000000">Gọi</a></body></html>';

function seedClient(ws, { good, tel }) {
  const d = ws.db;
  const ad = d.prepare('INSERT INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  const ld = d.prepare("INSERT INTO leads (session_id, visitor_id, gclid, name, phone, created_at, quality, status, assigned_to, contacted_at) VALUES (?,?,?,?,?,?, 'ok', 'new', ?, ?)");
  const ss = d.prepare("INSERT INTO sessions (id, visitor_id, gclid, landing_url, started_at, device) VALUES (?,?,?,?,?, 'mobile')");
  const st = d.prepare('INSERT INTO search_terms_daily VALUES (?,?,?,?,?,?,?,?,?,?)');
  for (let i = 1; i <= 60; i++) {
    ad.run(day(i), '1', 'Search', 'SEARCH', 'ENABLED', 1000, 40, 400_000, 1, 0, 0, 500_000);
    st.run(day(i), 'niềng răng trả góp', '1', 'Search', '1', 'G', 50, 10, 100_000, good ? 2 : 1.5);
    st.run(day(i), 'học điều dưỡng', '1', 'Search', '1', 'G', 30, 6, 60_000, 0);
  }
  // A: đều đặn ~1 khách/ngày. B: 30 ngày trước có 20 khách, 30 ngày gần đây chỉ 3 khách (lần cuối 15 ngày trước)
  const leadDays = good ? Array.from({ length: 55 }, (_, i) => i + 1) : [...Array.from({ length: 20 }, (_, i) => 31 + i), 15, 18, 20];
  let n = 0;
  for (const k of leadDays) { const t = NOW - k * D + 3600_000, id = `${ws.id}-${n++}`; ss.run(id, 'v' + id, 'g' + id, 'https://nk.vn/', t - 60_000); ld.run(id, 'v' + id, 'g' + id, 'Khách ' + n, '09' + String(10000000 + n), t, good ? 'Tú' : null, good ? t + 10 * 60_000 : null); }
  for (let i = 0; i < 60; i++) ss.run(`${ws.id}-x${i}`, `vx${ws.id}${i}`, `gx${ws.id}${i}`, 'https://nk.vn/', NOW - (i % 25 + 1) * D);
  d.prepare("INSERT INTO lp_audits (url, created_at, facts) VALUES ('https://nk.vn/', ?, ?)").run(NOW - D, JSON.stringify({ tel: tel ? ['0900000000'] : [], zalo: [], forms: [{ fields: tel ? 2 : 6 }], trust: [], psi: { score: 70 } }));
}

before(async () => {
  db = openDb(':memory:');
  server = createServer(db, { sync: async () => {}, background: false, webFetch: async () => new Response(SITE) });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  owner = await login('admin', 'matkhau-test-1');
  const a = await json(owner, '/api/clients', { name: 'Nha khoa Ánh Dương', website: 'anhduong.vn' });
  const b = await json(owner, '/api/clients', { name: 'Nha khoa Bình Minh', website: 'binhminh.vn' });
  for (const c of [a, b]) await json(owner, `/api/clients/${c.id}`, { industry: 'nha-khoa' });
  A = server.clients.all().find((x) => x.row.id === a.id); B = server.clients.all().find((x) => x.row.id === b.id);
  seedClient(A.ws, { good: true, tel: true }); seedClient(B.ws, { good: false, tel: false });
  // Bật "dùng dữ liệu khách tiềm năng" cho mọi workspace (mặc định tắt → rủi ro sẽ là "chưa đánh giá được", xem test #4)
  for (const e of server.clients.all()) if (e.ws) e.ws.run(() => e.ws.settings.set({ 'leads.use': '1' }));
  // Google Ads Script đang gửi dữ liệu cho 2 khách (để chi phí được tính vào tổng — xem độ tin cậy dữ liệu, issue #6)
  for (const e of [A, B]) e.ws.run(() => e.ws.settings.set({ _scriptVersion: '99', _scriptLastAt: String(NOW) }));
  // Phí dịch vụ, công nợ quá hạn, cổng khách hàng chưa mở, yêu cầu tồn đọng (khách B)
  server.billing.savePlan(A.row.id, { mode: 'fixed', fixed: 1_000_000 });
  server.billing.savePlan(B.row.id, { mode: 'fixed', fixed: 5_000_000 });
  db.prepare("INSERT INTO invoices (client_id, month, number, spend, fee, total, status, created_at, sent_at) VALUES (?, ?, 'X-1', 0, 5000000, 5000000, 'sent', ?, ?)").run(B.row.id, monthAgo(2), NOW - 50 * D, NOW - 50 * D);
  db.prepare("INSERT INTO tasks (ws_id, title, source, ref, priority, created_at, due_at, status) VALUES (?, 'Khách nhờ đổi số hotline', 'client', 'c1', 'cao', ?, ?, 'todo')").run(B.ws.id, NOW - 5 * D, NOW - 4 * D);
  await json(owner, '/api/users', { name: 'Chủ PK Bình Minh', username: 'binhminh', role: 'client', clients: [B.ws.id], password: 'matkhau-bm-123', mustChange: false });
  await json(owner, '/api/users', { name: 'Lan', username: 'lan', role: 'ads', clients: [A.ws.id], password: 'matkhau-lan-1', mustChange: false });
  await json(owner, '/api/users', { name: 'Tú', username: 'saletu', role: 'sale', clients: 'all', saleName: 'Tú', password: 'matkhau-tu-12', mustChange: false });
  await json(owner, '/api/users', { name: 'Xem', username: 'xem', role: 'viewer', clients: 'all', password: 'matkhau-xem-1', mustChange: false });
  await json(owner, '/api/users', { name: 'Quản lý Hà', username: 'quanly', role: 'manager', clients: 'all', password: 'matkhau-ql-12', mustChange: false });
  lan = await login('lan', 'matkhau-lan-1'); viewer = await login('xem', 'matkhau-xem-1'); manager = await login('quanly', 'matkhau-ql-12');
});
after(() => server.close());

test('69–70: bảng điều hành + chấm điểm khách sắp bỏ', async () => {
  const d = await json(owner, '/api/exec/overview');
  assert.equal(d.code, 200);
  assert.equal(d.agency.clients, 3, 'website chính + 2 khách');
  assert.equal(d.agency.mrr, 6_000_000);
  assert.equal(d.agency.debt, 5_000_000);
  const b = d.clients[0];
  assert.equal(b.name, 'Nha khoa Bình Minh', 'khách rủi ro cao nhất đứng đầu');
  assert.equal(b.risk.level, 'high');
  const why = b.risk.reasons.join(' | ');
  assert.match(why, /giảm/); assert.match(why, /chưa có khách tiềm năng/); assert.match(why, /quá hạn/); assert.match(why, /cổng khách hàng/); assert.match(why, /yêu cầu/);
  assert.ok(b.risk.actions.length >= 3);
  assert.equal(b.debtLate > 7, true);
  const a = d.clients.find((x) => x.name === 'Nha khoa Ánh Dương');
  assert.equal(a.risk.level, 'low');
  assert.ok(a.leads > 0 && a.spend > 0 && a.fee === 1_000_000);
  // Nhân viên quảng cáo không xem được trang điều hành
  assert.equal((await json(lan, '/api/exec/overview')).code, 403);
  assert.equal((await call(lan, '/exec')).status, 302, 'chuyển về trang làm việc của nhân viên');
  assert.equal((await call(owner, '/exec')).status, 200);
});

test('69–70: không đọc được dữ liệu khách → "chưa đánh giá được", không phải rủi ro thấp', async () => {
  const run = A.ws.run;
  A.ws.run = () => { throw new Error('database disk image is malformed'); };
  try {
    const d = await json(owner, '/api/exec/overview');
    assert.equal(d.code, 200);
    const a = d.clients.find((x) => x.name === 'Nha khoa Ánh Dương');
    assert.equal(a.error, 'Lỗi đọc cơ sở dữ liệu của khách', 'chỉ nêu loại lỗi');
    assert.doesNotMatch(JSON.stringify(a), /malformed|disk image/, 'không lộ thông báo lỗi gốc');
    assert.equal(a.risk.level, 'unknown', 'không được ghi rủi ro thấp khi không có dữ liệu');
    assert.notEqual(a.risk.level, 'low');
    assert.equal(a.risk.score, null, 'không có điểm 0 giả');
    assert.match(a.risk.reasons.join(' '), /Chưa đánh giá được/);
    assert.deepEqual(d.clients.slice(0, 2).map((x) => x.risk.level), ['high', 'unknown'], 'rủi ro cao trước, rồi tới khách chưa đánh giá được');
    assert.equal(d.agency.unassessed, 1);
    assert.equal(d.agency.dataErrors, 1); assert.equal(d.agency.withData, d.agency.clients - 1, 'tổng chỉ tính khách có dữ liệu');
    assert.equal(d.agency.atRisk, 1, 'chỉ Bình Minh là rủi ro cao');
    const b = d.clients.find((x) => x.name === 'Nha khoa Bình Minh');
    assert.equal(b.risk.level, 'high', 'khách khác vẫn được chấm bình thường');
    const dg = await json(owner, '/api/exec/digest');
    assert.match(dg.text, /Chưa đánh giá được rủi ro \(1\)/);
    assert.match(dg.text, /chỉ tính 2\/3 khách đọc được dữ liệu/);
    assert.doesNotMatch(dg.text, /malformed/);
    const kp = await json(owner, '/api/exec/kpi');
    const ka = kp.rows.find((x) => x.name === 'Nha khoa Ánh Dương');
    if (ka?.error) assert.doesNotMatch(ka.error, /malformed/);
    assert.doesNotMatch(dg.text, /Không có khách nào cần chú ý/);
  } finally { A.ws.run = run; }
  assert.equal((await json(owner, '/api/exec/overview')).clients.find((x) => x.name === 'Nha khoa Ánh Dương').risk.level, 'low', 'đọc lại được → chấm bình thường');
});

test('71: ghi giờ công → lãi / lỗ theo khách', async () => {
  assert.equal((await json(lan, '/api/time', { ws_id: B.ws.id, minutes: 60 })).code, 400, 'không ghi giờ cho khách không được giao');
  assert.equal((await json(lan, '/api/time', { ws_id: A.ws.id, minutes: 2 })).code, 400, 'tối thiểu 5 phút');
  const r = await json(lan, '/api/time', { ws_id: A.ws.id, minutes: 720, note: 'Tối ưu tài khoản' });
  assert.equal(r.code, 200);
  const mine = await json(lan, '/api/time');
  assert.equal(mine.total, 720); assert.equal(mine.rows[0].client, 'Nha khoa Ánh Dương');
  assert.deepEqual(mine.clients.map((c) => c.id), [A.ws.id]);
  const lanId = (await json(owner, '/api/exec/config')).people.find((p) => p.name === 'Lan').id;
  assert.equal((await json(lan, '/api/exec/config', { rate: 1 })).code, 403);
  await json(owner, '/api/exec/config', { rate: 120000, rates: { [lanId]: 100000 } });
  const p = await json(owner, '/api/exec/pnl');
  const a = p.rows.find((x) => x.name === 'Nha khoa Ánh Dương');
  assert.equal(a.hours, 12); assert.equal(a.cost, 1_200_000); assert.equal(a.fee, 1_000_000);
  assert.equal(a.profit, -200_000); assert.equal(a.flag, 'loss');
  assert.ok(p.notes.some((n) => /đang lỗ/.test(n)));
  assert.equal(p.rows[0].name, 'Nha khoa Ánh Dương', 'lỗ nhiều nhất lên đầu');
  // Quản lý không xem lãi lỗ; nhân viên chỉ xoá giờ của mình
  await json(owner, '/api/users', { name: 'Hà', username: 'hamanager', role: 'manager', clients: 'all', password: 'matkhau-ha-123', mustChange: false });
  const ha = await login('hamanager', 'matkhau-ha-123');
  assert.equal((await json(ha, '/api/exec/pnl')).code, 400);
  assert.equal((await json(ha, `/api/time/${r.id}/delete`, {})).code, 400);
  const tmp = await json(lan, '/api/time', { ws_id: A.ws.id, minutes: 30 });
  assert.equal((await json(lan, `/api/time/${tmp.id}/delete`, {})).code, 200);
});

test('72: bảng điểm nhân viên — việc đúng hạn, khách phụ trách, tốc độ sale gọi lại', async () => {
  const lanId = (await json(owner, '/api/exec/config')).people.find((p) => p.name === 'Lan').id;
  server.tasks.saveConfig({ assign: { [A.ws.id]: lanId } });
  db.prepare("INSERT INTO tasks (ws_id, title, source, ref, priority, assignee, created_at, due_at, status, done_at) VALUES (?, 'Thêm phủ định', 'manual', 'm1', 'cao', ?, ?, ?, 'done', ?)").run(A.ws.id, lanId, NOW - 3 * D, NOW - D, NOW - 2 * D);
  const s = await json(owner, '/api/exec/staff');
  const l = s.rows.find((x) => x.name === 'Lan');
  assert.equal(l.done, 1); assert.equal(l.onTimeRate, 1); assert.equal(l.hours, 12);
  assert.deepEqual(l.clients.map((c) => c.name), ['Nha khoa Ánh Dương']);
  assert.ok(l.score >= 60);
  const tu = s.rows.find((x) => x.name === 'Tú');
  assert.ok(tu.sale.leads >= 25); assert.equal(tu.sale.medianMinutes, 10); assert.equal(tu.sale.contactRate, 1);
});

test('75: báo cáo họp tháng — trang trình chiếu công khai theo token, không lộ số điện thoại', async () => {
  const m = monthAgo(1);
  const r = await fetch(`${base}/r/${A.row.report_token}/review?m=${m}`);
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /Nha khoa Ánh Dương/);
  assert.match(html, /Kết quả chính/); assert.match(html, /Việc đã làm/); assert.match(html, /Cơ hội &amp; kế hoạch/);
  assert.match(html, new RegExp(`Tháng ${Number(m.slice(5))}/${m.slice(0, 4)}`));
  assert.match(html, /@page\{size:1280px 720px/);
  assert.ok(!/09\d{8}/.test(html), 'không có số điện thoại khách');
  assert.equal((await fetch(`${base}/r/khong-ton-tai-token-1234/review`)).status, 404);
  // Dữ liệu dùng cho trang
  const d = server.exec.reviewData(A, m);
  assert.ok(d.cur.cost > 0 && d.cur.valid > 0 && d.prev.cost > 0);
  assert.ok(d.highlights.length >= 1);
  // Cổng khách hàng có link
  const bm = await login('binhminh', 'matkhau-bm-123');
  const pt = await json(bm, '/api/portal');
  assert.match(JSON.stringify(pt), /\/review/);
});

test('77: bản tin CEO — xem trước, gửi thử báo lỗi rõ, sáng thứ Hai gửi 1 lần', async () => {
  const d = await json(owner, '/api/exec/digest');
  assert.match(d.text, /Bản tin điều hành/);
  assert.match(d.text, /Khách có nguy cơ bỏ/); assert.match(d.text, /Nha khoa Bình Minh/);
  assert.match(d.text, /Nợ phí quá hạn/);
  assert.equal(d.config.on, true);
  assert.equal((await json(owner, '/api/exec/config', { digest: { email: 'sai-email' } })).code, 400);
  const t = await json(owner, '/api/exec/digest/test', {});
  assert.equal(t.code, 400); assert.match(t.error, /Telegram/);
  // Thứ Hai 9h sáng giờ VN
  let mon = NOW; while (new Date(mon + 7 * 3600_000).getUTCDay() !== 1) mon += D;
  mon = Date.parse(vnDate(mon) + 'T02:00:00Z');
  const sunday = mon - D;
  assert.equal(await server.exec.tick(sunday), null, 'không gửi ngày khác');
  const r1 = await server.exec.tick(mon);
  assert.ok(r1 && typeof r1.telegram === 'string', 'đã thử gửi (chưa có Telegram → lỗi ghi lại)');
  assert.equal(await server.exec.tick(mon + 3600_000), null, 'mỗi tuần 1 lần');
});

test('85: bài học chung theo ngành — ẩn tên khách', async () => {
  const d = await json(owner, '/api/exec/learnings');
  const g = d.groups.find((x) => x.industry === 'nha-khoa');
  assert.ok(g, JSON.stringify(d));
  assert.equal(g.clients, 2); assert.equal(g.sites, 2);
  const tel = g.features.find((f) => f.key === 'tel');
  assert.ok(tel.lift > 0, 'trang có số điện thoại ra khách tốt hơn');
  assert.ok(g.terms.good.some((t) => t.word === 'tra' || t.word === 'gop' || t.word === 'nieng'));
  assert.ok(g.terms.bad.some((t) => t.word === 'hoc' || t.word === 'duong'));
  const s = JSON.stringify(d);
  assert.ok(!/Ánh Dương|Bình Minh|anhduong|binhminh/.test(s), 'không lộ tên khách');
});

test('73–87: đường dẫn trang Kinh doanh, Đa kênh, Dữ liệu cá nhân + phân quyền', async () => {
  const P = `/c/${A.row.slug}`;
  assert.equal((await call(owner, P + '/business')).status, 200);
  assert.equal((await call(viewer, P + '/business')).status, 200);
  const ym = vnDate(NOW).slice(0, 7);
  let r = await json(owner, P + '/api/biz/settings', { goal: { month: ym, leads: 40, cpl: 300000 }, margin: 50 });
  assert.equal(r.code, 200); assert.equal(r.settings.margin, 50); assert.equal(r.rows.length, 2);
  assert.equal((await json(viewer, P + '/api/biz/settings', { margin: 10 })).code, 403, 'Chỉ xem không sửa được');
  assert.equal((await json(viewer, P + '/api/biz/goals')).goal.leads, 40);
  r = await json(owner, P + '/api/biz/profit?from=' + day(30) + '&to=' + day(1));
  assert.equal(r.code, 200); assert.ok(r.cost > 0);
  assert.equal((await json(owner, P + '/api/biz/allocation')).code, 200);
  r = await json(owner, P + '/api/biz/experiments', { title: 'Đổi trang đích', start: day(10) });
  assert.equal(r.items.length, 1);
  r = await json(owner, `${P}/api/biz/experiments/${r.id}/close`, { learning: 'Trang mới tốt hơn' });
  assert.equal(r.items[0].status, 'done');
  assert.equal((await json(owner, P + '/api/biz/seasonality')).code, 200);
  r = await json(owner, P + '/api/biz/plan', {});
  assert.equal(r.source, 'rule'); assert.equal(r.plan.phases.length, 3);
  r = await json(owner, P + '/api/biz/plan/tasks', { phase: 0 });
  assert.equal(r.count, 3);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM tasks WHERE ws_id = ? AND link = '/business#ke-hoach'").get(A.ws.id).n, 3);
  // Cơ hội: đa kênh, chất lượng lead, kiểm tra đo lường
  r = await json(owner, P + '/api/growth/channels?from=' + day(30) + '&to=' + day(0));
  assert.equal(r.code, 200); assert.ok(r.items.some((x) => x.key === 'google_ads')); assert.ok(r.attribution);
  assert.equal((await json(viewer, P + '/api/growth/quality')).code, 200);
  r = await json(owner, P + '/api/growth/tracking');
  assert.equal(r.items.find((i) => i.key === 'gtag').status, 'ok');
  assert.equal((await json(lan, P + '/api/channels/connect', { fbToken: 'x' })).code, 403, 'kết nối kênh cần quyền Cài đặt');
  r = await json(owner, P + '/api/channels/import', { channel: 'facebook_ads', text: `Ngày,Chiến dịch,Số tiền đã chi tiêu\n${day(2)},FB,300000\n` });
  assert.equal(r.rows, 1);
  // Dữ liệu cá nhân: xem danh sách lead được ghi nhật ký; nhân viên không vào cài đặt
  await call(owner, P + '/api/leads');
  r = await json(owner, P + '/api/privacy');
  assert.equal(r.config.days, 395);
  assert.ok(r.log.some((l) => l.kind === 'view'));
  assert.equal((await json(lan, P + '/api/privacy')).code, 403);
  assert.equal((await json(owner, P + '/api/privacy/erase', { q: '0910000001' })).code, 400, 'phải gõ XOA');
  r = await json(owner, P + '/api/privacy/erase', { q: '0910000001', confirm: 'XOA' });
  assert.equal(r.deleted, 2); assert.equal(r.phone, undefined);
  r = await call(owner, P + '/api/leads.csv');
  assert.equal(r.status, 200);
  assert.ok((await json(owner, P + '/api/privacy')).log.some((l) => l.kind === 'export'));
  // Phân quyền đường dẫn
  assert.equal(permFor('GET', '/business'), 'optimize.view');
  assert.equal(permFor('POST', '/api/biz/plan'), 'ads.edit');
  assert.equal(permFor('POST', '/api/channels/connect'), 'settings');
  assert.equal(permFor('GET', '/api/privacy'), 'settings');
  assert.equal(rootPermFor('GET', '/exec'), 'clients.manage');
  assert.equal(rootPermFor('POST', '/api/time'), 'login');
  // Trang & nút điều hướng theo quyền
  const me = await json(lan, '/api/me');
  assert.equal(me.pages['/business'], true); assert.equal(me.pages['/exec'], false);
});

test('📐 chỉ số mọi khách (Điều hành) + chỉ số ghim trong cổng khách + so ngành + chia theo chiến dịch', async () => {
  const m = await json(owner, '/api/exec/kpi');
  assert.equal(m.code, 200);
  assert.ok(m.rows.length >= 2);
  assert.ok(m.metrics.some((x) => x.id === 'cpl' && x.label));
  const a = m.rows.find((r) => r.name === 'Nha khoa Ánh Dương');
  assert.equal(a.prefix, `/c/${A.row.slug}`);
  assert.ok(a.cells.leads.text !== '–');
  assert.equal((await json(lan, '/api/exec/kpi')).code, 403, 'nhân viên ads không xem trang Điều hành');
  // cổng khách: chỉ số ghim, không có thông tin cá nhân
  const bm = await login('binhminh', 'matkhau-bm-123');
  const pt = await json(bm, '/api/portal');
  const k = pt.current.kpi;
  assert.ok(k && k.items.some((x) => x.id === 'leads'), 'có chỉ số khách tiềm năng');
  assert.doesNotMatch(JSON.stringify(k), /09\d{8}/);
  // trang chỉ số của khách: so ngành (2 khách cùng ngành < 3 → chưa đủ để so), chia theo chiến dịch
  const P = `/c/${A.row.slug}`;
  const b = await json(owner, P + '/api/kpi');
  assert.equal(b.code, 200);
  assert.equal(b.items.find((x) => x.id === 'cpl').bench, undefined);
  const bd = await json(owner, P + '/api/kpi/breakdown?dim=campaign&from=' + day(30) + '&to=' + day(1));
  assert.equal(bd.code, 200); assert.ok(bd.rows.length >= 1);
  assert.equal((await json(viewer, P + '/api/kpi/breakdown?dim=device')).code, 200);
  assert.equal((await json(owner, P + '/api/kpi/breakdown?dim=abc')).code, 400);
});

test('#2: giao diện điều hành hiện "Chưa đánh giá được", không báo an toàn khi khách lỗi dữ liệu', async (t) => {
  let chromium;
  try { ({ chromium } = (await import('node:module')).createRequire(import.meta.url)('playwright')); } catch { t.skip('máy này chưa có Playwright'); return; }
  const run = A.ws.run;
  A.ws.run = () => { throw new Error('database disk image is malformed'); };
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const [name, value] = owner.split('=');
    await page.context().addCookies([{ name, value, url: base }]);
    await page.goto(base + '/exec');
    await page.waitForSelector('#ovTbl table');
    const row = await page.locator('#ovTbl tr', { hasText: 'Nha khoa Ánh Dương' }).innerText();
    assert.match(row, /Chưa đánh giá được/); assert.doesNotMatch(row, /Thấp/); assert.doesNotMatch(row, /malformed/);
    assert.match(await page.locator('#ovKpi').innerText(), /Chưa đánh giá được/);
    const note = await page.locator('#ovNote').innerText();
    assert.match(note, /chỉ tính trên khách có dữ liệu đủ điều kiện/); assert.match(note, /1 khách không đọc được dữ liệu/);
    assert.match(note, /Nha khoa Ánh Dương \(lỗi\)/);
    await page.click('button[data-t="sap-bo"]');
    await page.waitForSelector('#riskList .opp');
    const risk = await page.locator('#riskList').innerText();
    assert.match(risk, /Nha khoa Ánh Dương[\s\S]*Chưa đánh giá được/);
    assert.doesNotMatch(risk, /Không có khách nào có dấu hiệu rủi ro/);
  } finally { A.ws.run = run; await browser.close(); }
});

test('#3: chỉ chủ agency nhận phí dịch vụ, công nợ, đơn giá giờ từ /api/exec/*', async () => {
  const FIN = /"(fee|debt|debtLate|mrr|rate|rates)":/;
  const o = await json(owner, '/api/exec/overview');
  assert.equal(o.agency.mrr, 6_000_000); assert.ok(o.clients.some((c) => c.fee > 0 && 'debt' in c));
  const so = await json(owner, '/api/exec/staff'); assert.ok(so.rows.every((r) => typeof r.rate === 'number'));
  const co = await json(owner, '/api/exec/config'); assert.ok(co.rate > 0 && co.rates && co.people);
  assert.match((await json(owner, '/api/exec/digest')).text, /Phí dịch vụ dự kiến/);

  const m = await json(manager, '/api/exec/overview');
  assert.equal(m.code, 200); assert.equal(m.owner, false);
  assert.doesNotMatch(JSON.stringify(m), FIN, 'không có trường tài chính, kể cả trường lồng nhau');
  assert.ok(m.clients.length === o.clients.length && m.clients.every((c) => 'spend' in c || c.error), 'vẫn có chỉ số vận hành');
  const bm = m.clients.find((x) => x.name === 'Nha khoa Bình Minh');
  assert.equal(bm.risk.level, 'high', 'điểm rủi ro giữ nguyên');
  assert.doesNotMatch(bm.risk.reasons.join(' '), /5\.000\.000|quá hạn \d+ ngày/, 'lý do rủi ro không lộ số tiền / số ngày nợ');
  const sm = await json(manager, '/api/exec/staff'); assert.equal(sm.code, 200); assert.doesNotMatch(JSON.stringify(sm), FIN);
  const cm = await json(manager, '/api/exec/config'); assert.equal(cm.code, 200); assert.doesNotMatch(JSON.stringify(cm), FIN); assert.ok(cm.digest);
  const dm = await json(manager, '/api/exec/digest'); assert.equal(dm.code, 200);
  assert.doesNotMatch(dm.text, /Phí dịch vụ|Công nợ|Nợ phí/); assert.match(dm.text, /Khách có nguy cơ bỏ/);
  assert.equal((await json(manager, '/api/exec/pnl')).code, 400, 'lãi lỗ vẫn chỉ cho chủ');
  assert.equal((await json(manager, '/api/exec/kpi')).code, 200);
  assert.equal((await call(manager, '/exec')).status, 200, 'trang điều hành vẫn mở được');
  for (const p of ['/api/exec/overview', '/api/exec/staff', '/api/exec/config', '/api/exec/digest']) assert.equal((await json(viewer, p)).code, 403, p);
});

test('#4: chi quảng cáo nhưng chưa từng có lead / lead cũ / tắt dữ liệu lead / chưa đo lường', async () => {
  const c = await json(owner, '/api/clients', { name: 'Spa Chưa Ra Khách', website: 'spa.vn' });
  const C = server.clients.all().find((x) => x.row.id === c.id);
  const ad = C.ws.db.prepare('INSERT INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  for (let i = 1; i <= 20; i++) ad.run(day(i), '1', 'Search', 'SEARCH', 'ENABLED', 1000, 40, 400_000, 0, 0, 0, 500_000);
  const ss = C.ws.db.prepare("INSERT INTO sessions (id, visitor_id, gclid, landing_url, started_at, device) VALUES (?,?,?,?,?, 'mobile')");
  for (let i = 1; i <= 20; i++) ss.run(`c-${i}`, `vc${i}`, `gc${i}`, 'https://spa.vn/', NOW - i * D);
  const set = (k, v) => C.ws.run(() => C.ws.settings.set({ [k]: v }));
  const find = async (who = owner) => (await json(who, '/api/exec/overview')).clients.find((x) => x.name === 'Spa Chưa Ra Khách');

  // 1) Bật dữ liệu lead, có đo lường, chưa từng có lead
  set('leads.use', '1');
  let x = await find();
  assert.ok(x.risk.codes.includes('no_lead_ever'));
  assert.match(x.risk.reasons.join(' '), /chưa từng ghi nhận khách tiềm năng/);
  assert.notEqual(x.risk.level, 'low');
  assert.match(x.risk.actions.join(' '), /form/);
  let dg = (await json(owner, '/api/exec/digest')).text;
  assert.match(dg, /Đang chi quảng cáo nhưng không ra khách[\s\S]*Spa Chưa Ra Khách — Đang tiêu tiền/);
  assert.doesNotMatch(dg, /Không có khách nào cần chú ý/);

  // 2) Lead cuối quá 10 ngày (khách B: lần cuối 15 ngày trước) — nhất quán ở tổng quan và bản tin
  const b = (await json(owner, '/api/exec/overview')).clients.find((y) => y.name === 'Nha khoa Bình Minh');
  assert.ok(b.risk.codes.includes('no_lead_recent')); assert.ok(!b.risk.codes.includes('no_lead_ever'));
  assert.match(dg, /Nha khoa Bình Minh — Đang tiêu tiền nhưng 15 ngày chưa có khách tiềm năng/);

  // 3) Tắt dữ liệu lead → thiếu dữ liệu, không chấm "thấp" và không cảnh báo "không ra khách"
  set('leads.use', '0');
  x = await find();
  assert.equal(x.risk.level, 'unknown'); assert.equal(x.risk.score, null);
  assert.deepEqual(x.risk.missing, ['leads_off']);
  assert.ok(!x.risk.codes.includes('no_lead_ever'));
  assert.match(x.risk.reasons[0], /Thiếu dữ liệu: Đang tắt "dùng dữ liệu khách tiềm năng"/);
  dg = (await json(owner, '/api/exec/digest')).text;
  assert.match(dg, /Chưa đánh giá được rủi ro[\s\S]*Spa Chưa Ra Khách: Đang tắt/);
  assert.doesNotMatch(dg, /Spa Chưa Ra Khách — Đang tiêu tiền/);
  // Khách đã có rủi ro vì lý do khác (nợ, yêu cầu tồn…) thì vẫn chấm theo các lý do đó, kèm ghi chú thiếu dữ liệu
  B.ws.run(() => B.ws.settings.set({ 'leads.use': '0' }));
  const b2 = (await json(owner, '/api/exec/overview')).clients.find((y) => y.name === 'Nha khoa Bình Minh');
  assert.ok(['medium', 'high'].includes(b2.risk.level), b2.risk.level); assert.ok(b2.risk.score >= 25);
  assert.match(b2.risk.reasons.at(-1), /Thiếu dữ liệu/); assert.deepEqual(b2.risk.missing, ['leads_off']);
  B.ws.run(() => B.ws.settings.set({ 'leads.use': '1' }));

  // 4) Bật lead nhưng website chưa ghi nhận lượt click quảng cáo nào → thiếu đo lường
  set('leads.use', '1');
  C.ws.db.prepare('DELETE FROM sessions').run();
  x = await find();
  assert.equal(x.risk.level, 'unknown'); assert.deepEqual(x.risk.missing, ['no_tracking']);
  assert.match(x.risk.reasons[0], /chưa ghi nhận lượt click quảng cáo/);
});
