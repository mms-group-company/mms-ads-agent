// Kiểm thử hồi quy cho các lỗi tìm thấy khi rà soát toàn bộ mã nguồn (12/2026):
// tỉ lệ thay đổi sai chiều khi kỳ trước âm / kỳ này trống, lượt tự bật lại chiếm giới hạn thao tác tự động,
// mốc so sánh khi hạ thầu thiếu dữ liệu Search Console trễ, phí tháng cũ bị tính theo ngày hôm nay, cửa sổ lead lệch cửa sổ chi phí.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { makeSettings } = await import('../src/settings.js');
const { createServer } = await import('../src/server.js');
const { makeExec } = await import('../src/exec.js');
const { relChange } = await import('../src/kpi.js');
const { makeInsights } = await import('../src/insights.js');
const { makeBusiness } = await import('../src/business.js');
const { quickStats } = await import('../src/report.js');
const { makeRange, vnDate } = await import('../src/range.js');

const D = 86400_000;

test('Báo cáo tháng: kỳ này không có khách → không hiện "−100%" (tốt lên) cho chi phí / khách', () => {
  const db = openDb(':memory:');
  const ex = makeExec({ rootDb: db, rootSettings: makeSettings(db) });
  const cur = { cost: 5_000_000, valid: 0, cpl: null, won: 0, revenue: 0, clicks: 300 };
  const prev = { cost: 5_000_000, valid: 20, cpl: 250_000, won: 2, revenue: 10_000_000, clicks: 320 };
  const html = ex.renderReview({ client: 'A', label: 'Tháng 11/2026', partial: false, cur, prev, goal: null, nextGoal: null,
    campaigns: [], daily: [], done: [], actions: [], protect: { blocked: 0, negatives: 0, suspicious: 0 }, highlights: [], opportunities: [], next: [] }, { brand: {} });
  const tile = html.split('Chi phí / khách')[1].split('</div></div>')[0];
  assert.doesNotMatch(tile, /so với tháng trước/, tile);
});

test('Bảng chỉ số: % thay đổi đúng chiều khi kỳ trước âm (lãi âm → bớt âm là tốt lên)', () => {
  assert.equal(relChange(-1_000_000, -2_000_000), 0.5);
  assert.equal(relChange(500_000, -1_000_000), 1.5);
  assert.equal(relChange(-3_000_000, -2_000_000), -0.5);
  assert.equal(relChange(150, 100), 0.5);
  assert.equal(relChange(5, 0), null);
  assert.equal(relChange(null, 100), null);
  assert.equal(relChange(100, null), null);
});

let server, base, db, cookie;
before(async () => {
  db = openDb(':memory:');
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => server.close());
const post = (p, body) => fetch(base + p, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body || {}) }).then(async (r) => ({ ...(await r.json().catch(() => ({}))), code: r.status }));

test('Tự bật lại chiến dịch sau khi tạm dừng không chiếm giới hạn thao tác tự động mỗi ngày', async () => {
  await post('/api/rules/config', { overspend: { mode: 'auto', pct: 150, accountCap: 0 }, guard: { stop: false, maxPerDay: 1, maxBudgetUp: 30, protect: '' } });
  const now = Date.now();
  db.prepare(`INSERT INTO rule_actions (rule, kind, campaign_id, campaign_name, params, reason, dedupe, status, auto, created_at, decided_at, resume_at)
    VALUES ('resume','enable','9','Cũ','{}','Bật lại','resume|1','approved',1,?,?,NULL)`).run(now, now);
  db.prepare('INSERT OR REPLACE INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(vnDate(now), '2', 'Dịch vụ SEO', 'SEARCH', 'ENABLED', 2000, 100, 400_000, 0, 0, 0, 100_000);
  await server.root.run(() => server.root.rules.tick());
  const row = db.prepare("SELECT status, auto, reason FROM rule_actions WHERE rule = 'overspend' AND campaign_id = '2'").get();
  assert.equal(row.status, 'approved', row.reason);
  assert.equal(row.auto, 1);
  const st = await (await fetch(base + '/api/rules', { headers: { cookie } })).json();
  assert.equal(st.autoToday, 1, 'chỉ đếm thao tác tự động thật, không đếm lượt tự bật lại');
});

test('Đo trước / sau khi hạ thầu: mốc trước bỏ 3 ngày gần nhất (Search Console trễ) như mốc sau', () => {
  const t = openDb(':memory:');
  const ins = makeInsights({ db: t, settings: { get: () => '' } });
  const T0 = Date.parse('2026-11-01T05:00:00Z');
  for (let i = -20; i <= 0; i++) {
    const d = vnDate(T0 + i * D), late = i >= -2; // 2–3 ngày gần nhất Search Console chưa có số
    t.prepare('INSERT INTO search_terms_daily VALUES (?,?,?,?,?,?,?,?,?,?)').run(d, 'nha khoa abc', '1', 'C', '2', 'G', 100, 20, 200000, 0);
    if (!late) t.prepare('INSERT INTO gsc_query_daily VALUES (?,?,?,?,?)').run(d, 'nha khoa abc', 40, 100, 1.1);
  }
  const w = ins.watch('nha khoa abc', 'Lan', T0);
  assert.equal(w.before.org, 40, 'trung bình click tự nhiên / ngày không bị kéo thấp bởi ngày chưa có số');
  assert.equal(w.before.paid, 20);
});

test('Lãi theo tháng: tháng đã qua tính đủ phí, không chia theo ngày hôm nay', () => {
  const t = openDb(':memory:');
  const biz = makeBusiness({ db: t, settings: makeSettings(t) });
  biz.saveCfg({ fee: 3_000_000 });
  // xem tháng trước (đã kết thúc): phí tháng đó phải đủ 3.000.000
  const now = Date.now(), first = vnDate(now).slice(0, 8) + '01';
  const lastPrev = vnDate(Date.parse(first + 'T00:00:00+07:00') - D);
  const p = biz.profit(makeRange(lastPrev.slice(0, 8) + '01', lastPrev));
  const m = p.trend.at(-1);
  assert.equal(m.month, lastPrev.slice(0, 7));
  assert.equal(m.profit, -3_000_000);
});

test('Số liệu nhanh: lead và chi phí cùng tính từ đầu ngày đầu tiên (giờ Việt Nam)', () => {
  const t = openDb(':memory:');
  const now = Date.parse('2026-12-19T10:00:00+07:00');
  const first = vnDate(now - 6 * D);
  t.prepare('INSERT INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(first, '1', 'C', 'SEARCH', 'ENABLED', 100, 10, 700_000, 0, 0, 0, 100_000);
  // lead lúc 8h sáng ngày đầu tiên (được tính) + lead 15h chiều ngày hôm trước đó (ngoài khoảng: chi phí ngày đó không được tính)
  const ins = t.prepare("INSERT INTO leads (created_at, status, quality, phone) VALUES (?, 'new', 'ok', ?)");
  ins.run(Date.parse(first + 'T08:00:00+07:00'), '0900000001');
  ins.run(Date.parse(first + 'T08:00:00+07:00') - 17 * 3600_000, '0900000002');
  const s = quickStats(t, 7, now);
  assert.equal(s.cost, 700_000);
  assert.equal(s.leads, 1, 'chỉ tính lead trong đúng 7 ngày (từ 0h ngày đầu, giờ Việt Nam) như chi phí');
});

test('Quản lý chiến dịch: tăng ngân sách vượt mức nhân viên → vào Đề xuất chờ duyệt, không làm ngay', async () => {
  const { makeCampaigns } = await import('../src/campaigns.js');
  const { levelFor, readMatrix } = await import('../src/approvals.js');
  const t = openDb(':memory:'), st = makeSettings(t);
  const ins = t.prepare('INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, status, impressions, clicks, cost, conversions, conv_value, invalid_clicks, budget) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  for (let i = 1; i <= 5; i++) ins.run(vnDate(Date.now() - i * D), '11', 'Niềng răng', 'SEARCH', 'ENABLED', 100, 10, 900_000, 1, 0, 0, 1_000_000);
  const q = [], sug = [];
  const rules = { enqueue: async (a) => { q.push(a); return { status: 'done', message: 'ok' }; }, suggest: (a) => { sug.push(a); return { id: 1 }; },
    levelOf: (a) => levelFor(a, readMatrix(st)) };
  const C = makeCampaigns({ db: t, settings: st, rules, actions: {} });
  // nhân viên quảng cáo: 1.000.000 → 5.000.000 (+400%) → cần Chủ tịch duyệt
  const r = await C.act('11', { kind: 'budget', amount: '5000000' }, 'staff');
  assert.equal(q.length, 0, 'không gửi thẳng lên Google');
  assert.equal(sug.length, 1); assert.equal(sug[0].params.from, 1_000_000); assert.equal(sug[0].params.amount, 5_000_000);
  assert.match(r.message, /chờ duyệt/);
  // +5%: trong mức nhân viên tự quyết → làm ngay, có ghi ngân sách cũ
  await C.act('11', { kind: 'budget', amount: '1050000' }, 'staff');
  assert.equal(q.length, 1); assert.equal(q[0].params.from, 1_000_000);
  // chủ tài khoản được duyệt mọi cấp → làm ngay
  await C.act('11', { kind: 'budget', amount: '5000000' }, 'owner');
  assert.equal(q.length, 2);
});

test('Khôi phục sao lưu không làm sống lại nhân viên đã khoá, mật khẩu cũ, 2FA cũ, phiên đã thu hồi', async () => {
  const { snapshot, unpack, copyInto } = await import('../src/backup.js');
  const fs = await import('node:fs');
  const t = openDb(':memory:'), st = makeSettings(t);
  t.exec(`CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE, name TEXT, role TEXT, clients TEXT DEFAULT 'all', sale_name TEXT,
    pass_hash TEXT, ver INTEGER DEFAULT 1, active INTEGER DEFAULT 1, must_change INTEGER DEFAULT 1, created_at INTEGER, last_login INTEGER, note TEXT)`);
  t.prepare("INSERT INTO users (id, username, name, role, pass_hash, ver, active) VALUES (5, 'lan', 'Lan', 'manager', 'hash-cu', 1, 1)").run();
  st.set({ _totp: 'totp-cu', _ownerVer: '1', leadAlerts: 'all' });
  const gz = snapshot(t);
  // sau sao lưu: cho nghỉ việc, đổi 2FA, thu hồi mọi phiên; thêm 1 nhân viên mới
  t.prepare("UPDATE users SET active = 0, ver = 2, pass_hash = 'hash-moi' WHERE id = 5").run();
  t.prepare("INSERT INTO users (id, username, name, role, pass_hash) VALUES (6, 'nam', 'Nam', 'staff', 'h6')").run();
  t.prepare('DELETE FROM users WHERE id = 6').run();
  st.set({ _totp: 'totp-moi', _ownerVer: '2', _sessionsRevokedAt: '123', leadAlerts: 'off' });
  const f = unpack(gz);
  try { copyInto(t, f, { isRoot: true }); } finally { fs.rmSync(f, { force: true }); }
  const u = t.prepare('SELECT * FROM users WHERE id = 5').get();
  assert.equal(u.active, 0); assert.equal(u.ver, 2); assert.equal(u.pass_hash, 'hash-moi');
  assert.equal(st.get('_totp'), 'totp-moi'); assert.equal(st.get('_ownerVer'), '2'); assert.equal(st.get('_sessionsRevokedAt'), '123');
  assert.equal(st.get('leadAlerts'), 'all', 'cài đặt thường vẫn quay về bản sao lưu');
});

test('Khoá đăng nhập: rải tên đăng nhập ngẫu nhiên để làm đầy bộ đếm không xoá được khoá của tài khoản đang bị dò', async () => {
  const { _loginGuard: g } = await import('../src/admin.js');
  for (let i = 0; i < 50; i++) g.fail(`2001:db8::${i}`, 'admin'); // dò mật khẩu "admin" từ 50 IP
  assert.equal(g.locked('203.0.113.9', 'admin'), true);
  for (let i = 0; i < 2500; i++) g.fail(`2001:db8:1::${i}`, `rac${i}`); // ~7.500 khoá rác
  assert.equal(g.locked('203.0.113.9', 'admin'), true, 'vẫn khoá theo tên trên mọi IP');
});

test('Khoá MCP dự án gốc (có số liệu cả tập đoàn): quản lý không có quyền Phòng điều hành không xem / bật được', async () => {
  await post('/api/users', { name: 'Hà', username: 'ha-ql', role: 'manager', clients: [0], // chỉ được giao dự án gốc
    password: 'matkhau-ha-123', mustChange: false });
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'ha-ql', password: 'matkhau-ha-123' }) });
  const ha = r.headers.get('set-cookie').split(';')[0];
  const call = (p, method = 'GET') => fetch(base + p, { method, headers: { cookie: ha, 'content-type': 'application/json' }, body: method === 'POST' ? '{}' : undefined });
  assert.equal((await call('/api/open')).status, 403);
  assert.equal((await call('/api/open/enable', 'POST')).status, 403);
  // chủ tài khoản vẫn dùng được
  assert.equal((await post('/api/open/enable')).code, 200);
});

test('Điều chỉnh giá trị chuyển đổi: lỗi từng dòng của Google (tên trường snake_case) được nhận ra, không ghi là thành công', async () => {
  const { failures } = await import('../src/sync.js');
  const res = { partialFailureError: { details: [{ errors: [{ message: 'Không tìm thấy chuyển đổi', location: { fieldPathElements: [{ fieldName: 'conversion_adjustments', index: 1 }] } }] }] } };
  const f = failures(res, 'conversionAdjustments');
  assert.equal(f.get(1), 'Không tìm thấy chuyển đổi');
  assert.equal(failures(res, 'conversion_adjustments').size, 1);
  assert.equal(failures({ partialFailureError: { details: [{ errors: [{ message: 'x', location: { fieldPathElements: [{ fieldName: 'conversions', index: 0 }] } }] }] } }).size, 1);
});

test('Tự xoay vòng IP: Google trả IP dạng "1.2.3.4/32" vẫn chọn được IP cũ để gỡ khi chiến dịch đủ 500', async () => {
  const { planRotation } = await import('../src/ipblocks.js');
  const t = openDb(':memory:');
  const ins = t.prepare("INSERT INTO ads_ip_blocks (campaign_id, campaign_name, channel, status, ip, criterion_id, seen_at, first_seen) VALUES ('1','C','SEARCH','ENABLED',?,?,?,0)");
  for (let i = 0; i < 500; i++) ins.run(`10.9.${i >> 8}.${i & 255}/32`.replace(/^10\./, '45.'), String(1000 + i), Date.now());
  ins.run('46.0.0.0/24', '9999', Date.now()); // dải IP thật → không gỡ (501 mục)
  t.prepare("UPDATE ads_ip_blocks SET status = 'ENABLED'").run();
  const p = planRotation(t, ['77.0.0.1']);
  assert.equal(p.ok, true, JSON.stringify(p));
  assert.equal(p.remove.length, 2);
  assert.ok(p.remove.every((ip) => ip.endsWith('/32')), 'gỡ đúng mục như đang lưu để hàng chờ khớp được');
  // IP sắp chặn đã có trên chiến dịch (Google trả kèm /32) → không cần chỗ mới
  assert.deepEqual(planRotation(t, ['45.9.0.5']).remove.length, 1);
});

test('Google Ads Script: đơn chốt gửi theo cách tính đã chọn (lãi gộp) như khi gửi qua API', async () => {
  const s = server.root.settings;
  s.set({ wonViaScript: '1', offlineViaScript: '0', _scriptVersion: '12', biz: JSON.stringify({ margin: 40 }) });
  s.set({ convValues: JSON.stringify({ ...JSON.parse(s.get('convValues') || '{}'), wonBasis: 'profit' }) });
  const now = Date.now();
  db.prepare("INSERT INTO leads (phone, gclid, status, value, won_at, created_at, quality) VALUES ('0912000999','GCLID-LAI','won',10000000,?,?,'ok')").run(now - 4 * 3600_000, now - 30 * 3600_000);
  const key = s.get('_scriptKey') || (server.root.adsScript.code(base), s.get('_scriptKey'));
  const r = await (await fetch(`${base}/api/ads-script/conversions?key=${encodeURIComponent(key)}`)).json();
  const it = r.items.find((x) => x.gclid === 'GCLID-LAI');
  assert.ok(it, JSON.stringify(r));
  assert.equal(it.value, 4_000_000);
});

test('Tin Telegram (HTML): tên công ty đăng ký / tên chiến dịch từ link quảng cáo được escape', async () => {
  const { makeSaas } = await import('../src/saas.js');
  const { makeConvList } = await import('../src/convlist.js');
  const t = openDb(':memory:'), st = makeSettings(t), sent = [];
  const saas = makeSaas({ rootDb: t, rootSettings: st, clients: { create: () => ({ id: 9, settings: { set() {} } }), update() {} }, auth: { createUser: () => ({ id: 1 }) }, notify: (m) => sent.push(m) });
  saas.saveCfg({ on: true });
  saas.signup({ company: 'ACME <a href="https://evil">Bấm</a>', name: 'An <b', phone: '0912000111', email: 'a@b.vn', password: 'matkhau-123', agree: true });
  await new Promise((r) => setImmediate(r));
  assert.ok(sent[0], 'có báo đăng ký');
  assert.doesNotMatch(sent[0], /<a href|<b\b(?!>)/);
  assert.match(sent[0], /&lt;a href/);
  // Báo cáo chuyển đổi tuần: utm_campaign do khách truy cập đặt
  const now = Date.now(), at = Date.parse(new Date(now + 7 * 3600_000).toISOString().slice(0, 10) + 'T10:00:00+07:00');
  t.prepare("INSERT INTO sessions (id, ip, utm_source, utm_medium, utm_campaign, started_at) VALUES ('sx', '5.5.5.5', 'google', 'cpc', '<a href=\"https://evil\">Xem</a>', ?)").run(at - 2 * D);
  t.prepare("INSERT INTO conversions (session_id, ip, name, value, created_at, suspicious) VALUES ('sx', '5.5.5.5', 'form_submit', 0, ?, 1)").run(at - 2 * D);
  const text = makeConvList({ db: t, settings: st }).weeklyText(at);
  assert.ok(text);
  assert.doesNotMatch(text, /<a href="https:\/\/evil/);
});

test('Gửi email: máy chủ SMTP nhận kết nối nhưng không bắt tay TLS → báo lỗi khi hết giờ, không treo mãi', async () => {
  const net = await import('node:net');
  const { sendMail } = await import('../src/mailer.js');
  const silent = net.createServer(() => {}); // nhận TCP, không nói gì
  await new Promise((ok) => silent.listen(0, '127.0.0.1', ok));
  const socks = []; silent.on('connection', (s) => socks.push(s));
  try {
    const r = await Promise.race([
      sendMail({ host: '127.0.0.1', port: silent.address().port, secure: true, user: 'u', pass: 'p', timeout: 300 }, { to: 'a@b.vn', subject: 's', text: 't' }).then(() => 'ok', (e) => 'lỗi: ' + e.message),
      new Promise((ok) => setTimeout(() => ok('treo'), 3000)),
    ]);
    assert.match(r, /^lỗi: .*không phản hồi/);
  } finally { for (const s of socks) s.destroy(); silent.close(); }
});

test('Zalo OA: 2 lead cùng lúc khi token hết hạn → chỉ đổi refresh token 1 lần (refresh token Zalo dùng 1 lần)', async () => {
  const { makeZalo } = await import('../src/zalo.js');
  const t = openDb(':memory:'), st = makeSettings(t);
  st.set({ 'zalo.appId': '123456', 'zalo.secretKey': 'k', 'zalo.refreshToken': 'rt-1' });
  const z = makeZalo({ db: t, settings: st });
  const orig = globalThis.fetch; let refreshes = 0;
  globalThis.fetch = async (url, o) => {
    if (/oauth/.test(String(url))) {
      refreshes++; const used = new URLSearchParams(String(o.body)).get('refresh_token');
      await new Promise((r) => setTimeout(r, 20));
      if (used !== `rt-${refreshes}`) return { status: 400, json: async () => ({ error_name: 'Invalid refresh token' }) };
      return { status: 200, json: async () => ({ access_token: 'at-' + refreshes, refresh_token: `rt-${refreshes + 1}`, expires_in: 3600 }) };
    }
    return orig(url, o);
  };
  try {
    const [a, b] = await Promise.all([z.token(), z.token()]);
    assert.equal(refreshes, 1);
    assert.equal(a, 'at-1'); assert.equal(b, 'at-1');
    assert.equal(st.get('zalo.refreshToken'), 'rt-2');
  } finally { globalThis.fetch = orig; }
});
