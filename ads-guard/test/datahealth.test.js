// Issue #6: Độ tin cậy dữ liệu trên trang Điều hành
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { vnDate } = await import('../src/range.js');
const { dataHealth, vnTime, timeText, safeError } = await import('../src/datahealth.js');
const { uiRun } = await import('./ui.js');

const D = 86400_000, NOW = Date.now();
const day = (n) => vnDate(NOW - n * D);
let server, base, db, owner, manager, viewer, E = {};
const call = (cookie, p, body) => fetch(base + p, { method: body === undefined ? 'GET' : 'POST', redirect: 'manual', headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (cookie, p, body) => { const r = await call(cookie, p, body); return { ...(await r.json().catch(() => ({}))), code: r.status }; };
const login = async (user, password) => (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user, password }) })).headers.get('set-cookie')?.split(';')[0];
const ov = (who = owner) => json(who, '/api/exec/overview');
const find = (d, name) => d.clients.find((x) => x.name === name);

// ads: ngày cuối có số liệu (số ngày trước), script: lần cuối script gửi (số ngày trước, null = chưa từng), seen: lượt truy cập cuối, leads: bật dữ liệu lead
function seed(e, { ads = 1, script = 0, seen = 0, leads = true, spend = 300_000 }) {
  const d = e.ws.db, ad = d.prepare('INSERT INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  if (ads != null) for (let i = ads; i <= ads + 14; i++) ad.run(day(i), '1', 'Search', 'SEARCH', 'ENABLED', 1000, 40, spend, 1, 0, 0, 500_000);
  const ss = d.prepare("INSERT INTO sessions (id, visitor_id, gclid, landing_url, started_at, device) VALUES (?,?,?,?,?, 'mobile')");
  const ld = d.prepare("INSERT INTO leads (session_id, visitor_id, gclid, name, phone, created_at, quality, status) VALUES (?,?,?,?,?,?, 'ok', 'new')");
  if (seen != null) for (let i = 0; i < 10; i++) { const t = NOW - (seen + i) * D - 3600_000, id = `${e.ws.id}-${i}`; ss.run(id, 'v' + id, 'g' + id, 'https://x.vn/', t); ld.run(id, 'v' + id, 'g' + id, 'Khách', '0900000' + String(100 + i), t + 60_000); }
  e.ws.run(() => e.ws.settings.set({ 'leads.use': leads ? '1' : '0', ...(script != null ? { _scriptVersion: '99', _scriptLastAt: String(NOW - script * D) } : {}) }));
}

before(async () => {
  db = openDb(':memory:');
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  owner = await login('admin', 'matkhau-test-1');
  for (const [k, name] of [['fresh', 'Khách Đầy Đủ'], ['stale', 'Khách Đồng Bộ Cũ'], ['off', 'Khách Tắt Lead'], ['notrack', 'Khách Mất Mã'], ['apierr', 'Khách Lỗi API'], ['never', 'Khách Chưa Kết Nối']]) {
    const c = await json(owner, '/api/clients', { name, website: `${k}.vn` });
    E[k] = server.clients.all().find((x) => x.row.id === c.id);
  }
  E.root = server.clients.all().find((x) => !x.row.slug);
  seed(E.fresh, {});
  seed(E.stale, { ads: 6, script: 5 });
  seed(E.off, { leads: false });
  seed(E.notrack, { seen: null });
  seed(E.never, { ads: null, script: null });
  // Khách dùng Google Ads API: lần đồng bộ cuối lỗi (thông báo lỗi chứa token / đường dẫn — không được lộ ra)
  seed(E.apierr, { script: null });
  server.root.run(() => server.root.settings.set({ 'google.clientId': 'cid', 'google.clientSecret': 'sec', 'google.refreshToken': 'rt', 'ads.developerToken': 'dev' }));
  E.apierr.ws.run(() => E.apierr.ws.settings.set({ 'ads.customerId': '1234567890' }));
  const lg = E.apierr.ws.db.prepare('INSERT INTO sync_log (source, ok, message, at) VALUES (?,?,?,?)');
  lg.run('google_ads', 1, 'OK', NOW - 2 * D);
  lg.run('google_ads', 0, 'invalid_grant: token ya29.SECRETTOKEN at /srv/app/data/x.db', NOW - 3600_000);
  await json(owner, '/api/users', { name: 'Quản lý Hà', username: 'quanly', role: 'manager', clients: 'all', password: 'matkhau-ql-12', mustChange: false });
  await json(owner, '/api/users', { name: 'Xem', username: 'xem', role: 'viewer', clients: 'all', password: 'matkhau-xem-1', mustChange: false });
  manager = await login('quanly', 'matkhau-ql-12'); viewer = await login('xem', 'matkhau-xem-1');
  // Người phụ trách mặc định của khách đồng bộ cũ = quản lý
  const mgr = server.auth.listUsers().find((u) => u.username === 'quanly');
  server.tasks.saveConfig({ assign: { [E.stale.ws.id]: mgr.id } });
});
after(() => server.close());

test('giờ Việt Nam, null, lỗi được lọc an toàn', () => {
  assert.equal(vnTime(Date.parse('2026-12-08T17:30:00Z')), '00:30 09/12/2026', 'sang ngày mới theo giờ VN');
  assert.equal(vnTime(null), null);
  assert.equal(timeText(null), 'Chưa từng đồng bộ');
  assert.match(timeText(NOW - 2 * 3600_000, NOW), /\(2 giờ trước\)$/);
  const m = safeError('invalid_grant: token ya29.ABC at /srv/app/data/x.db');
  assert.match(m, /đăng nhập Google lại/); assert.doesNotMatch(m, /ya29|srv|\.db/);
  assert.doesNotMatch(safeError('SQLITE_CORRUPT: /data/c/7.db malformed'), /data|SQLITE/);
});

test('mức tin cậy từng khách: đầy đủ / cũ / thiếu nguồn / lỗi nguồn / chưa kết nối', async () => {
  const d = await ov();
  assert.equal(d.code, 200);
  const f = find(d, 'Khách Đầy Đủ');
  assert.equal(f.dataConfidence, 'good', JSON.stringify(f.issues));
  assert.deepEqual(f.missingReasons, []); assert.deepEqual(f.nextActions, []);
  assert.ok(f.lastUpdatedAt > NOW - D); assert.match(f.lastUpdatedText, /^\d\d:\d\d \d\d\/\d\d\/\d{4} \(/);
  assert.deepEqual(f.sources.map((s) => s.key), ['ads', 'leads', 'ga4', 'gsc', 'upload']);
  assert.deepEqual(f.sources.filter((s) => !s.required).map((s) => s.status), ['off', 'off', 'off'], 'nguồn phụ chưa cài = tắt, không làm giảm mức tin cậy');
  for (const s of f.sources) assert.ok('status' in s && 'lastSyncAt' in s && 'error' in s);

  const s = find(d, 'Khách Đồng Bộ Cũ');
  assert.equal(s.dataConfidence, 'stale');
  assert.equal(s.sources[0].status, 'stale'); assert.match(s.missingReasons[0], /Google Ads Script ngừng gửi dữ liệu/);
  assert.equal(s.nextActions[0].page, 'connect');

  const o = find(d, 'Khách Tắt Lead');
  assert.equal(o.dataConfidence, 'partial');
  assert.equal(o.sources[1].status, 'off');
  assert.equal(o.nextActions[0].page, 'coach', 'mở Trợ lý tuần để bật dữ liệu lead');
  assert.equal(o.eligible.leads, false); assert.equal(o.eligible.spend, true);

  const n = find(d, 'Khách Mất Mã');
  assert.equal(n.dataConfidence, 'partial'); assert.equal(n.sources[1].status, 'missing');
  assert.equal(n.nextActions[0].page, 'status');

  const a = find(d, 'Khách Lỗi API');
  assert.equal(a.dataConfidence, 'error', 'lỗi nguồn bắt buộc');
  assert.equal(a.sources[0].status, 'error'); assert.equal(a.sources[0].mode, 'api');
  assert.match(a.sources[0].error, /đăng nhập Google lại/);
  assert.equal(a.sources[0].lastSyncAt, NOW - 2 * D, 'lần đồng bộ thành công gần nhất');
  assert.equal(a.lastUpdatedAt, NOW - 2 * D, 'cập nhật = nguồn bắt buộc cũ nhất, không phải lượt truy cập mới nhất');
  assert.ok(a.latestSyncAt > a.lastUpdatedAt);
  assert.equal(find(d, 'Khách Chưa Kết Nối').lastUpdatedText, 'Chưa từng đồng bộ');
  assert.doesNotMatch(JSON.stringify(d), /ya29|SECRETTOKEN|\/srv\//, 'không lộ token / đường dẫn');

  const v = find(d, 'Khách Chưa Kết Nối');
  assert.equal(v.dataConfidence, 'partial');
  assert.equal(v.sources[0].status, 'missing'); assert.equal(v.sources[0].lastSyncText, 'Chưa từng đồng bộ');
  assert.equal(v.eligible.spend, false);
  assert.equal(v.nextActions[0].page, 'connect');
});

test('tổng cấp agency: đếm theo mức, đồng bộ gần nhất, khách bị loại khỏi từng tổng', async () => {
  const d = await ov(), A = d.agency, D = A.data;
  assert.equal(D.total, A.clients);
  assert.equal(D.good + D.stale + D.partial + D.error, D.total);
  assert.equal(D.error, 1); assert.equal(D.stale, 1); assert.ok(D.good >= 1);
  assert.equal(D.untrusted[0].name, 'Khách Lỗi API', 'khách lỗi đứng đầu');
  assert.ok(D.lastSyncAt && D.lastSyncText);
  // Chi phí chỉ tính khách có số liệu Google Ads; khách tiềm năng chỉ tính khách bật lead + có mã theo dõi
  const elig = (k) => d.clients.filter((c) => c.eligible[k]);
  assert.equal(D.included.spend, elig('spend').length); assert.equal(D.excluded.spend, A.clients - elig('spend').length);
  assert.ok(D.excluded.leads >= 3, 'tắt lead, mất mã, chưa kết nối');
  assert.equal(A.spend, elig('spend').reduce((s, c) => s + c.spend, 0));
  assert.equal(A.leads, elig('leads').reduce((s, c) => s + c.leads, 0));
  assert.ok(!elig('leads').some((c) => c.name === 'Khách Tắt Lead'));
  const dg = await json(owner, '/api/exec/digest');
  assert.match(dg.text, new RegExp(`Dữ liệu đủ tin cậy: <b>${D.good}/${D.total}</b>`));
  assert.match(dg.text, /Tổng chi phí tính trên \d+\/\d+ khách/);
});

test('nhiều workspace: lỗi đọc 1 khách → mức "error", các khách khác không bị ảnh hưởng', async () => {
  const run = E.fresh.ws.run;
  E.fresh.ws.run = () => { throw new Error('SQLITE_CORRUPT: database disk image is malformed /data/c/1.db'); };
  try {
    const d = await ov(), f = find(d, 'Khách Đầy Đủ');
    assert.equal(f.dataConfidence, 'error'); assert.equal(f.risk.level, 'unknown', 'giữ hành vi PR #5');
    assert.equal(f.eligible.spend, false); assert.equal(f.lastUpdatedText, 'Không đọc được');
    assert.doesNotMatch(JSON.stringify(f), /SQLITE|\/data\//);
    assert.equal(find(d, 'Khách Đồng Bộ Cũ').dataConfidence, 'stale');
  } finally { E.fresh.ws.run = run; }
});

test('giao việc sửa dữ liệu: có người phụ trách, hạn, không tạo trùng khi bấm nhiều lần', async () => {
  let d = await ov(), s = find(d, 'Khách Đồng Bộ Cũ');
  const iss = s.issues[0];
  assert.equal(iss.assigned, false); assert.equal(iss.task, null);
  assert.equal(s.responsible.name, 'Quản lý Hà');
  const before = db.prepare("SELECT COUNT(*) n FROM tasks WHERE source = 'data'").get().n;
  const rs = await Promise.all([1, 2, 3].map(() => json(owner, '/api/exec/data-task', { wsId: s.wsId, key: iss.key })));
  assert.equal(rs.filter((r) => r.created).length, 1, 'chỉ 1 việc');
  assert.ok(rs.every((r) => r.code === 200 && r.task.id === rs[0].task.id));
  assert.equal(db.prepare("SELECT COUNT(*) n FROM tasks WHERE source = 'data'").get().n, before + 1);
  const t = rs[0].task;
  assert.equal(t.assigneeName, 'Quản lý Hà'); assert.ok(t.due_at > NOW);
  assert.match(t.detail, /Google Ads Script ngừng gửi dữ liệu/); assert.match(t.detail, /Nguồn: Google Ads \(bắt buộc\)/);
  assert.equal(t.link, '/connect');
  d = await ov(); s = find(d, 'Khách Đồng Bộ Cũ');
  assert.equal(s.issues[0].assigned, true); assert.equal(s.issues[0].task.assigneeName, 'Quản lý Hà'); assert.match(s.issues[0].task.dueText, /^\d\d\/\d\d\/\d{4}$/);
  // Xong việc mà vấn đề còn → giao được việc mới
  db.prepare("UPDATE tasks SET status = 'done', done_at = ? WHERE id = ?").run(NOW, t.id);
  const again = await json(manager, '/api/exec/data-task', { wsId: s.wsId, key: iss.key });
  assert.equal(again.created, true, 'quản lý giao việc được');
  // Vấn đề không tồn tại / khóa sai
  assert.equal((await json(owner, '/api/exec/data-task', { wsId: s.wsId, key: 'ga4:error' })).code, 400);
  assert.equal((await json(owner, '/api/exec/data-task', { wsId: s.wsId, key: "x'; DROP" })).code, 400);
  // Không tự sửa: leads.use của khách tắt lead vẫn tắt
  assert.equal(E.off.ws.run(() => E.off.ws.settings.get('leads.use')), '0');
});

test('quyền: quản lý thấy trạng thái dữ liệu nhưng không thấy tài chính; viewer bị chặn', async () => {
  const m = await ov(manager);
  assert.equal(m.code, 200);
  assert.ok(m.agency.data && m.clients.every((c) => c.dataConfidence && Array.isArray(c.sources)));
  assert.doesNotMatch(JSON.stringify(m), /"(fee|debt|debtLate|mrr|rate|rates)":/);
  for (const p of ['/api/exec/overview', '/api/exec/digest']) assert.equal((await json(viewer, p)).code, 403);
  assert.equal((await json(viewer, '/api/exec/data-task', { wsId: E.stale.ws.id, key: 'ads:stale' })).code, 403);
  assert.notEqual((await call(viewer, '/exec')).status, 200, 'viewer không vào trang Điều hành');
});

test('dataHealth gọi trực tiếp không phụ thuộc HTTP', () => {
  const h = dataHealth(E.fresh, NOW);
  assert.equal(h.dataConfidence, 'good');
});

test('[UI] giao diện /exec: trả lời được 3 câu hỏi trong 10 giây (owner + manager)', async (t) => {
  // Tự chuẩn bị: 1 việc đã giao cho khách đồng bộ cũ (không phụ thuộc thứ tự test — CI chạy riêng test [UI])
  const st = find(await ov(), 'Khách Đồng Bộ Cũ');
  assert.equal((await json(owner, '/api/exec/data-task', { wsId: st.wsId, key: st.issues[0].key })).code, 200);
  await uiRun(t, async (newPage) => {
    for (const who of [owner, manager]) {
      const page = await newPage();
      const [name, value] = who.split('=');
      await page.context().addCookies([{ name, value, url: base }]);
      await page.goto(base + '/exec');
      await page.waitForSelector('#ovTbl table');
      // 1. Bao nhiêu khách đủ tin cậy
      assert.match(await page.locator('#kpiData').innerText(), /Dữ liệu đủ tin cậy\s+\d+\/\d+ khách/);
      // 2. Khách nào làm sai tổng số
      const banner = await page.locator('#ovNote').innerText();
      assert.match(banner, /chỉ tính trên khách có dữ liệu đủ điều kiện/); assert.match(banner, /Khách Lỗi API \(lỗi\)/);
      assert.match(await page.locator('#ovTbl tr', { hasText: 'Khách Lỗi API' }).innerText(), /Lỗi/);
      // 3. Giao ai, hạn nào
      await page.click('#kpiData');
      await page.waitForSelector('#dataList .opp');
      const card = page.locator('#dataList .opp', { hasText: 'Khách Lỗi API' });
      assert.match(await card.innerText(), /đăng nhập Google lại/);
      assert.doesNotMatch(await page.locator('#dataList').innerText(), /ya29|\/srv\//);
      assert.match(await page.locator('#dataList .opp', { hasText: 'Khách Đồng Bộ Cũ' }).innerText(), /Đã giao: Quản lý Hà · hạn \d\d\/\d\d\/\d{4}/);
      if (who === owner) {
        await card.locator('[data-task]').first().click();
        await page.waitForSelector('#dataList .opp:has-text("Khách Lỗi API") [data-assigned]');
        assert.match(await page.locator('#dataList .opp', { hasText: 'Khách Lỗi API' }).innerText(), /Đã giao:/);
      }
      if (who === manager) assert.equal(await page.locator('text=Phí dịch vụ dự kiến').count(), 0, 'quản lý không thấy phí');
      await page.close();
    }
  });
});
