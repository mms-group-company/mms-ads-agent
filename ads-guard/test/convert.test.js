// Tối ưu chuyển đổi: sale, giá trị chuyển đổi, phễu/form/bản đồ click, A/B, tiêu đề theo từ khóa, nút liên hệ,
// trang đích AI, cuộc gọi, remarketing, quy tắc tăng ngân sách / giờ vàng.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
delete process.env.ANTHROPIC_API_KEY;
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { makeSettings } = await import('../src/settings.js');
const { makeLeads } = await import('../src/leads.js');
const { makeSales, workMinutes, inWork } = await import('../src/sales.js');
const { makeAbTest, probBetter } = await import('../src/abtest.js');
const { valueFor } = await import('../src/values.js');
const { parseCallEvent } = await import('../src/calls.js');
const { analyzeHtml } = await import('../src/lpaudit.js');

const DAY = 86400_000, MIN = 60_000;
const vnDate = (ms = Date.now()) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
// Thứ Tư 10h sáng giờ VN (trong giờ làm việc mặc định)
const WED10 = Date.parse('2026-12-02T03:00:00Z');
let server, base, db, cookie;
const realFetch = globalThis.fetch;
const webCalls = [];
const H = () => ({ cookie, 'content-type': 'application/json' });
const post = (p, body) => realFetch(base + p, { method: 'POST', headers: H(), body: JSON.stringify(body || {}) }).then(async (r) => ({ ...(await r.json().catch(() => ({}))), code: r.status }));
const get = (p) => realFetch(base + p, { headers: { cookie } }).then((r) => r.json());
const collect = (ev, ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1') =>
  realFetch(base + '/collect', { method: 'POST', headers: { 'content-type': 'text/plain', 'user-agent': ua }, body: JSON.stringify(ev) });

before(async () => {
  db = openDb(':memory:');
  server = createServer(db, {
    sync: async () => {}, background: false,
    webFetch: async (url) => {
      webCalls.push(String(url));
      if (String(url).includes('pagespeedonline')) return new Response(JSON.stringify({ lighthouseResult: { categories: { performance: { score: 0.42 } }, audits: { 'largest-contentful-paint': { displayValue: '5.1 s' } } } }));
      return new Response('<html><head><title>Dịch vụ SEO</title></head><body><h1>Dịch vụ SEO tổng thể</h1><form><input name="ten"><input name="sdt"><input name="cty"><input name="ngansach"><input name="web"><input name="email"><textarea name="nd"></textarea></form></body></html>', { headers: { 'content-type': 'text/html' } });
    },
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await realFetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => { globalThis.fetch = realFetch; server.close(); });

test('giờ làm việc: chỉ tính phút trong giờ làm, ngoài giờ = 0', () => {
  const w = { start: 8, end: 20, days: [1, 2, 3, 4, 5, 6] };
  assert.equal(inWork(WED10, w), true);
  assert.equal(inWork(WED10 + 12 * 3600_000, w), false); // 22h
  assert.equal(workMinutes(WED10, WED10 + 30 * MIN, w), 30);
  // 19h30 tối thứ Tư → 8h30 sáng thứ Năm: 30 phút tối + 30 phút sáng
  const t1930 = WED10 + 9.5 * 3600_000;
  assert.equal(Math.round(workMinutes(t1930, t1930 + 13 * 3600_000, w)), 60);
});

test('sale: chia lead lần lượt, nhắc gọi, báo quản lý, chăm sóc lại, bảng xếp hạng', async () => {
  const d = openDb(':memory:');
  const settings = makeSettings(d);
  const sent = [];
  const sales = makeSales({ db: d, settings, send: async (t, x) => { sent.push({ t, x }); }, enabledTg: () => true, buttons: () => true, tag: '' });
  sales.saveConfig({ reps: [{ name: 'Lan', tg: 'lan_sale' }, { name: 'Hùng', tg: '@hung' }], manager: '@sep_mms', remindMin: 5, escalateMin: 15 });
  assert.equal(sales.config().reps[0].tg, '@lan_sale');
  const leads = makeLeads(d, { onLead: (id, q) => sales.assign(id, q, WED10) });
  const ids = [];
  for (let i = 0; i < 4; i++) ids.push(leads.insert({ name: 'Khách ' + i, phone: '091234567' + i, message: 'Báo giá SEO', source: 'web' }, null, WED10 + i * 1000).id);
  const who = ids.map((id) => d.prepare('SELECT assigned_to a FROM leads WHERE id = ?').get(id).a);
  assert.deepEqual(who, ['Lan', 'Hùng', 'Lan', 'Hùng']);

  // waiting() lọc theo thời gian thật → dời lead về gần hiện tại
  const now = Date.now();
  d.prepare('UPDATE leads SET created_at = ?').run(now - 6 * MIN);
  const realInWork = inWork(now, sales.config().work);
  const r1 = await sales.tick(now);
  if (realInWork) {
    assert.ok(r1.reminded >= 1, 'phải nhắc sale');
    assert.match(sent[0].t, /chưa được gọi/);
    assert.match(sent[0].t, /@lan_sale|@hung/);
    assert.match(JSON.stringify(sent[0].x), /ld\|\d+\|contacted/);
    if (inWork(now + 20 * MIN, sales.config().work)) { // lần nhắc thứ 2 cũng phải còn trong giờ làm (chạy test sát giờ nghỉ thì bỏ qua)
      const r2 = await sales.tick(now + 20 * MIN);
      assert.ok(r2.reminded >= 1);
      assert.ok(sent.some((s) => /Báo quản lý @sep_mms/.test(s.t)));
    }
  }

  // Đã liên hệ → 1 ngày sau (trong giờ làm) nhắc chăm sóc lại kèm gợi ý câu nói
  leads.update(ids[0], { status: 'contacted' });
  const c0 = d.prepare('SELECT contacted_at FROM leads WHERE id = ?').get(ids[0]).contacted_at;
  assert.ok(c0 > 0, 'ghi lúc gọi lần đầu');
  d.prepare('UPDATE leads SET contacted_at = ?, created_at = ? WHERE id = ?').run(WED10 - DAY - MIN, WED10 - DAY - 10 * MIN, ids[0]);
  sent.length = 0;
  const r3 = await sales.tick(WED10);
  assert.equal(r3.followups, 1);
  assert.match(sent.find((s) => /Chăm sóc lại/.test(s.t)).t, /lần 1\/3/);
  assert.equal((await sales.tick(WED10)).followups, 0, 'không nhắc trùng');
  sales.followupDone(ids[0], 'Lan', WED10);
  assert.ok(d.prepare("SELECT 1 FROM lead_log WHERE lead_id = ? AND kind = 'followup'").get(ids[0]));

  const b = sales.board(30);
  assert.equal(b.reps.find((r) => r.name === 'Lan').leads, 2);
  assert.equal(b.reps.find((r) => r.name === 'Lan').contacted, 1);
  assert.throws(() => sales.saveConfig({ reps: [{ name: 'A', tg: 'có dấu cách' }] }));
});

test('giá trị chuyển đổi theo chất lượng lead (giữ lại để kịp chấm)', () => {
  const d = openDb(':memory:');
  const cfg = { mode: 'quality', form_ok: 500000, form_suspect: 100000, call: 300000, zalo: 200000, other: 50000, holdHours: 3 };
  const now = Date.now();
  const leads = makeLeads(d);
  const cid = Number(d.prepare("INSERT INTO conversions (session_id, name, value, currency, gclid, created_at, suspicious) VALUES ('s1','form_submit',0,'VND','g1',?,0)").run(now - 5 * 3600_000).lastInsertRowid);
  leads.insert({ conv_id: cid, name: 'A', phone: '0912345678', source: 'web' }, null, now - 5 * 3600_000);
  const conv = d.prepare('SELECT * FROM conversions WHERE id = ?').get(cid);
  assert.equal(valueFor(d, conv, cfg).value, 500000);
  d.prepare("UPDATE leads SET status = 'junk' WHERE conv_id = ?").run(cid);
  const junk = valueFor(d, conv, cfg);
  assert.equal(junk.value, null);
  assert.ok(junk.reason);
  assert.equal(valueFor(d, { ...conv, name: 'call_click', id: 999 }, cfg).value, 300000);
  assert.equal(valueFor(d, conv, { ...cfg, mode: 'off' }).value, 0);
});

test('t.js: chèn cấu hình nút liên hệ, tiêu đề theo từ khóa, A/B, số điện thoại', async () => {
  let r = await post('/api/cv/widget', { on: true, phone: '0909 123 456', zalo: '0909123456', form: '#lien-he', color: '#e53935' });
  assert.equal(r.code, 200);
  r = await post('/api/cv/dki', { rules: [{ page: '/dich-vu', sel: 'h1', map: [['seo', 'Dịch vụ SEO lên top']], tpl: '{kw} — báo giá 5 phút' }] });
  assert.equal(r.code, 200);
  r = await post('/api/cv/ab', { name: 'Tiêu đề', page: '/dich-vu', selector: 'h1', variants: ['Bản B mới'], goal: 'lead' });
  assert.equal(r.tests.length, 1);
  assert.equal((await post('/api/cv/ab', { name: 'x', page: '*', selector: '', variants: ['a'] })).code, 400);
  const js = await realFetch(base + '/t.js').then((x) => x.text());
  assert.ok(!js.includes('/*__AG_CFG__*/null'), 'đã thay chỗ cấu hình');
  const cfg = JSON.parse(/var CFG = (.*?) \|\| \{\};/.exec(js)[1]);
  assert.equal(cfg.wg.phone, '0909123456');
  assert.equal(cfg.dki[0].s, 'h1');
  assert.equal(cfg.ab.length, 1);
  assert.deepEqual(cfg.ab[0].v.length, 2);
  // số điện thoại sai bị từ chối
  assert.equal((await post('/api/cv/widget', { on: true, phone: '0909' })).code, 400);
});

test('thu sự kiện: điểm bấm, form bỏ dở, A/B → phễu, form, bản đồ click, kết quả A/B', async () => {
  const ab = (await get('/api/cv/ab')).tests[0];
  for (let i = 0; i < 6; i++) {
    const sid = 'cv' + i;
    await collect({ type: 'pv', sid, pid: sid, vid: 'v' + i, url: 'https://example.vn/dich-vu?gclid=x', gclid: 'G' + i, timezone: 'Asia/Ho_Chi_Minh', language: 'vi-VN', screen: '390x844', ab: { [ab.id]: i % 2 } });
    await collect({ type: 'end', sid, pid: sid, url: 'https://example.vn/dich-vu', duration_ms: 60000, max_scroll: 80, touches: 10,
      clk: [{ x: 500, y: 100, h: 3000, l: 'Nhận báo giá', i: 1 }, { x: 300, y: 400, h: 3000, l: 'Ảnh dự án', i: 0, r: i === 0 ? 1 : 0 }],
      fev: i < 4 ? [{ n: 'form_start', f: 'lien-he' }, i < 3 ? { n: 'form_abandon', f: 'lien-he', fld: 'ngansach', c: 2 } : { n: 'form_submit', f: 'lien-he' }] : [] });
  }
  // nội dung khách gõ không bao giờ được lưu
  assert.equal(db.prepare("SELECT COUNT(*) n FROM page_events WHERE field NOT IN ('ngansach') AND field IS NOT NULL AND field != ''").get().n, 0);
  const f = await get('/api/cv/funnel?days=30&dim=page');
  assert.equal(f.funnel.total[0], 6);
  assert.equal(f.funnel.rows[0].key, '/dich-vu');
  const fm = f.forms[0];
  assert.equal(fm.starts, 4); assert.equal(fm.submits, 1); assert.equal(fm.abandons, 3);
  assert.equal(fm.fields[0].field, 'ngansach');
  const pages = await get('/api/cv/heat?days=30');
  assert.equal(pages.pages[0].clicks, 12);
  const h = await get(`/api/cv/heat?page=${encodeURIComponent(pages.pages[0].page)}&dev=mobile&days=30`);
  assert.equal(h.points.length, 12);
  assert.ok(h.dead.some((x) => x.label === 'Ảnh dự án'));
  assert.ok(h.rage.some((x) => x.label === 'Ảnh dự án'));
  const t = (await get('/api/cv/ab')).tests[0];
  assert.deepEqual(t.stats.variants.map((v) => v.n), [3, 3]);
  // dữ liệu bấm/form từ bot (webdriver) bị bỏ
  const before = db.prepare('SELECT COUNT(*) n FROM click_points').get().n;
  await collect({ type: 'pv', sid: 'bot1', pid: 'bot1', vid: 'b', url: 'https://example.vn/dich-vu', webdriver: true });
  await collect({ type: 'end', sid: 'bot1', pid: 'bot1', url: 'https://example.vn/dich-vu', clk: [{ x: 1, y: 1, h: 100, l: 'x' }] });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM click_points').get().n, before);
});

test('A/B: xác suất & tự chọn bản thắng khi đủ dữ liệu', async () => {
  assert.ok(probBetter({ n: 1000, conv: 30 }, { n: 1000, conv: 60 }) > 0.99);
  assert.ok(Math.abs(probBetter({ n: 500, conv: 20 }, { n: 500, conv: 20 }) - 0.5) < 0.01);
  const d = openDb(':memory:');
  const sent = [];
  const ab = makeAbTest({ db: d, send: async (t) => sent.push(t) });
  const now = Date.now();
  const t = ab.create({ name: 'Nút', page: '*', selector: '.btn', variants: [null, 'Nhận báo giá ngay'], goal: 'any' }, now - 10 * DAY);
  const ins = d.prepare('INSERT INTO ab_exposures (test_id, variant, vid, sid, at) VALUES (?,?,?,?,?)');
  const conv = d.prepare("INSERT INTO conversions (session_id, visitor_id, name, value, currency, created_at, suspicious) VALUES (?, ?, 'call_click', 0, 'VND', ?, 0)");
  for (let i = 0; i < 600; i++) {
    const v = i % 2, sid = 'ab' + i;
    ins.run(t.id, v, 'vid' + i, sid, now - 9 * DAY);
    if ((v === 0 && i % 40 === 0) || (v === 1 && i % 10 === 1)) conv.run(sid, 'vid' + i, now - 9 * DAY + 1000);
  }
  const st = ab.stats(ab.get(t.id));
  assert.equal(st.leader, 1);
  assert.ok(st.variants[1].prob > 0.95);
  await ab.tick(now);
  const done = ab.get(t.id);
  assert.equal(done.status, 'done');
  assert.equal(done.winner, 1);
  assert.match(sent[0], /Nhận báo giá ngay/);
  // bản thắng được giữ cố định trên website
  assert.deepEqual(ab.trackerTests().find((x) => x.id === t.id)?.w, 1);
});

test('theo dõi cuộc gọi: đọc webhook nhiều tổng đài, khóa bí mật, số theo lượt click', async () => {
  const e = parseCallEvent({ data: { callid: 'abc', from_number: '+84 912 345 678', hotline: '02873001111', billsec: '45', disposition: 'ANSWERED', start_time: '2026-12-01 09:00:00' } });
  assert.equal(e.caller, '0912345678'); assert.equal(e.called, '02873001111'); assert.equal(e.duration, 45); assert.equal(e.missed, false);
  assert.equal(e.started_at, Date.parse('2026-12-01T02:00:00Z'));
  assert.equal(parseCallEvent({ caller: '0912345678', status: 'NO ANSWER', duration: 0 }).missed, true);

  let st = await post('/api/cv/calls', { mode: 'session', main: '0909123456', pool: '02873000001, 02873000002, 02873000003', src: { social: '02873002222' } });
  assert.equal(st.code, 200);
  assert.equal(st.config.key, undefined, 'không lộ khóa trong cấu hình');
  const path = st.webhookPath;
  assert.match(path, /^\/hook\/call\/[\w-]{20,}$/);
  // sai khóa → từ chối
  assert.equal((await realFetch(base + '/hook/call/sai-khoa-0123456789', { method: 'POST', body: '{}' })).status, 403);
  // khách click quảng cáo → nhận 1 số riêng
  await collect({ type: 'pv', sid: 'call1', pid: 'call1', vid: 'vc1', url: 'https://example.vn/dich-vu', gclid: 'GCALL1', timezone: 'Asia/Ho_Chi_Minh', language: 'vi-VN', screen: '390x844' });
  const n = await realFetch(base + '/num?sid=call1&g=GCALL1').then((r) => r.json());
  assert.ok(['02873000001', '02873000002', '02873000003'].includes(n.n));
  assert.equal((await realFetch(base + '/num?sid=call1&g=GCALL1').then((r) => r.json())).n, n.n, 'giữ nguyên số trong phiên');
  const n2 = await realFetch(base + '/num?sid=call2&g=GCALL2').then((r) => r.json());
  assert.notEqual(n2.n, n.n);
  // tổng đài báo cuộc gọi tới số đó → lead + chuyển đổi gắn gclid
  const hook = await realFetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ call_id: 'c1', caller: '0987654321', called: n.n, duration: 75, status: 'answered' }) }).then((r) => r.json());
  assert.equal(hook.ok, true);
  const lead = db.prepare("SELECT * FROM leads WHERE phone = '0987654321'").get();
  assert.equal(lead.source, 'call'); assert.equal(lead.gclid, 'GCALL1');
  assert.ok(db.prepare("SELECT 1 FROM conversions WHERE name = 'call_tracked' AND gclid = 'GCALL1'").get());
  // gửi trùng → bỏ qua; dạng form (GET) cũng nhận
  assert.equal((await realFetch(base + path, { method: 'POST', body: JSON.stringify({ call_id: 'c1', caller: '0987654321', called: n.n, duration: 75 }) }).then((r) => r.json())).duplicate, true);
  const g = await realFetch(base + path + '?callid=c2&from=0911222333&to=02873002222&billsec=0&status=missed').then((r) => r.json());
  assert.equal(g.ok, true);
  assert.match(db.prepare("SELECT message FROM leads WHERE phone = '0911222333'").get().message, /nhỡ/);
  st = await get('/api/cv/calls');
  assert.equal(st.recent.length, 2);
  // đổi khóa → địa chỉ cũ hết hiệu lực
  const rot = await post('/api/cv/calls/rotate');
  assert.notEqual(rot.webhookPath, path);
  assert.equal((await realFetch(base + path, { method: 'POST', body: '{}' })).status, 403);
});

test('remarketing: xuất email/SĐT đã mã hóa SHA-256 (chuẩn Customer Match)', async () => {
  db.prepare("INSERT INTO leads (name, phone, email, source, quality, status, value, created_at) VALUES ('Khách Chốt', '0912 000 111', 'Khach.Chot@Gmail.com', 'web', 'ok', 'won', 5000000, ?)").run(Date.now() - DAY);
  const s = await get('/api/cv/audience');
  assert.ok(s.lists.find((l) => l.key === 'won').count >= 1);
  const csv = await realFetch(base + '/api/cv/audience.csv?list=won', { headers: { cookie } }).then((r) => r.text());
  const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');
  assert.ok(csv.startsWith('"Email","Phone"'));
  assert.ok(csv.includes(sha('khachchot@gmail.com')), 'gmail bỏ dấu chấm, chữ thường');
  assert.ok(csv.includes(sha('+84912000111')), 'SĐT dạng +84');
  assert.ok(!csv.includes('0912') && !csv.includes('Khach'), 'không có dữ liệu gốc');
  assert.equal((await realFetch(base + '/api/cv/audience.csv?list=won')).status, 401);
});

test('trang đích: chấm theo luật khi chưa có API key, chặn địa chỉ nội bộ', async () => {
  const f = analyzeHtml('<html><h1>A</h1><a href="tel:0909123456">Gọi</a><a href="https://zalo.me/0909">Zalo</a><form><input><input></form></html>', 'https://x.vn');
  assert.deepEqual(f.h1, ['A']); assert.equal(f.tel.length, 1); assert.equal(f.zalo, true); assert.equal(f.forms[0].fields, 2);
  assert.equal((await post('/api/cv/lp/run', { url: 'http://127.0.0.1:8080/' })).code, 400);
  assert.equal((await post('/api/cv/lp/run', { url: 'http://192.168.1.1/' })).code, 400);
  const r = await post('/api/cv/lp/run', { url: 'https://example.vn/dich-vu' });
  assert.equal(r.code, 200);
  const a = r.audits[0];
  assert.ok(a.score > 0 && a.score < 100);
  assert.equal(a.facts.psi.score, 42);
  const issues = a.facts.rules.issues.map((x) => x.title).join(' | ');
  assert.match(issues, /gọi|Gọi/);
  assert.match(issues, /form|Form/);
  assert.ok(webCalls.some((u) => u.includes('pagespeedonline')));
  assert.equal((await get('/api/cv/lp')).latest.length, 1);
});

test('quy tắc: tăng ngân sách chiến dịch có lãi bị giới hạn ngân sách', async () => {
  const ads = (date, id, name, cost, conv, budget) =>
    db.prepare('INSERT OR REPLACE INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(date, id, name, 'SEARCH', 'ENABLED', 2000, 100, cost, conv, 0, 0, budget);
  for (let d = 0; d <= 10; d++) {
    ads(vnDate(Date.now() - d * DAY), '501', 'Lãi - bị giới hạn', 500_000, 3, 500_000);
    ads(vnDate(Date.now() - d * DAY), '502', 'Không giới hạn', 100_000, 1, 500_000);
  }
  db.prepare('INSERT INTO gclid_map VALUES (?,?,?,?,?,?,?)').run('GWON', vnDate(), '501', 'Lãi - bị giới hạn', 'N', 'seo', 'PHRASE');
  db.prepare("INSERT INTO leads (gclid, name, phone, source, quality, status, value, created_at) VALUES ('GWON', 'A', '0912999888', 'web', 'ok', 'won', 30000000, ?)").run(Date.now() - 2 * DAY);
  const r = await post('/api/rules/config', { scale: { mode: 'suggest', days: 30, minRoas: 3, step: 20, maxBudget: 550000 } });
  assert.equal(r.code, 200);
  await post('/api/rules/check');
  const acts = (await get('/api/rules')).pending.filter((a) => a.kind === 'budget');
  assert.equal(acts.length, 1);
  assert.equal(acts[0].campaign_id, '501');
  assert.equal(acts[0].params.amount, 550000, 'không vượt trần');
  assert.match(acts[0].reason, /ROAS/);
});
