// G5 Duyệt đề xuất qua Zalo OA + G4.2 chẩn đoán webhook Zalo
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { makeZaloApprove } = await import('../src/zaloapprove.js');
const { uiRun } = await import('./ui.js');

function setup() {
  const db = openDb(':memory:');
  const m = new Map(), settings = { get: (k) => m.get(k) ?? null, set: (o) => { for (const [k, v] of Object.entries(o)) (v == null ? m.delete(k) : m.set(k, String(v))); } };
  const sent = [], decided = [];
  const fetchImpl = async (url, o) => { sent.push(JSON.parse(o.body)); return { json: async () => ({ error: 0, data: { message_id: 'm' + sent.length } }) }; };
  const zalo = { connected: () => true, token: async () => 'tk', state: () => ({ connected: true }) };
  const rules = { decide: async (id, action, now, by, actor) => { decided.push({ id, action, by, actor }); return { ok: true, status: action === 'approve' ? 'done' : 'rejected', message: action === 'approve' ? 'Đã thực hiện' : 'Đã bỏ qua đề xuất' }; } };
  const za = makeZaloApprove({ db, settings, zalo, rules, baseUrl: () => 'https://ag.example.vn/c/nha-khoa', fetchImpl });
  const add = (level = null) => db.prepare("INSERT INTO rule_actions (rule, kind, campaign_id, campaign_name, params, reason, dedupe, status, created_at, level) VALUES ('cpa','pause','1','Niềng răng','{}','CPA cao gấp 3 lần', ?, 'pending', ?, ?)").run('d' + Math.random(), Date.now(), level).lastInsertRowid;
  return { db, settings, za, sent, decided, add };
}
const msg = (zid, text) => ({ event_name: 'user_send_text', sender: { id: zid }, message: { text, msg_id: 'x' + Math.random() }, timestamp: String(Date.now()) });

test('gắn người duyệt bằng mã nhắn vào OA; mã sai / hết hạn bị từ chối', async () => {
  const { za, sent } = setup();
  const { code } = za.linkCode({ id: 3, name: 'Chị Lan', role: 'manager' });
  assert.match(code, /^MMS-[A-Z2-9]{6}$/);
  assert.deepEqual(await za.onWebhook(msg('Z1', 'MMS-ZZZZZZ')), { linked: null });
  assert.deepEqual(await za.onWebhook(msg('Z1', `mã của em: ${code.toLowerCase()}`)), { linked: 'Chị Lan' });
  assert.match(sent.at(-1).message.text, /Đã gắn Zalo này với Chị Lan/);
  assert.equal(za.state().approvers.length, 1);
  assert.deepEqual(await za.onWebhook(msg('Z1', code)), { linked: null }, 'mã chỉ dùng 1 lần');
});

test('đề xuất mới → gửi link riêng cho người đủ quyền; link duyệt 1 lần; vai trò truyền vào rules.decide', async () => {
  const { za, sent, decided, add, db } = setup();
  const { code } = za.linkCode({ id: 3, name: 'Chị Lan', role: 'manager' });
  await za.onWebhook(msg('Z1', code));
  assert.throws(() => za.linkCode({ id: 5, name: 'Sale', role: 'sale' }), /không duyệt/);
  const c2 = za.linkCode({ id: 4, name: 'Anh Ads', role: 'ads' }).code;
  await za.onWebhook(msg('Z2', c2));
  const id = add('lead');
  sent.length = 0;
  assert.deepEqual(await za.flush(), { sent: 1 }, 'nhân viên quảng cáo không đủ cấp "Trưởng nhóm duyệt"');
  assert.equal(sent[0].recipient.user_id, 'Z1');
  const url = sent[0].message.attachment.payload.buttons[0].payload.url;
  assert.match(url, /^https:\/\/ag\.example\.vn\/c\/nha-khoa\/z\/ok\/[A-Za-z0-9_-]{20,}$/);
  assert.deepEqual(await za.flush(), { sent: 0 }, 'không gửi lại');
  const token = url.split('/').pop();
  const v = za.view(token);
  assert.equal(v.ok, true); assert.equal(v.who, 'Chị Lan'); assert.equal(v.kind, 'Tạm dừng chiến dịch'); assert.equal(v.used, false);
  const r = await za.decide(token, 'approve');
  assert.equal(r.ok, true);
  assert.deepEqual(decided[0], { id: Number(id), action: 'approve', by: 'Zalo · Chị Lan', actor: { role: 'manager', name: 'Chị Lan' } });
  assert.match((await za.decide(token, 'approve')).message, /đã dùng/);
  assert.equal(za.view(token).used, true);
  assert.equal(za.view('khong-co-token-nay-1234567').ok, false);
  // Gỡ người duyệt → link còn lại mất hiệu lực
  const id2 = add(); await za.flush();
  const t2 = sent.findLast((x) => x.recipient.user_id === 'Z1').message.attachment.payload.buttons[0].payload.url.split('/').pop();
  za.removeApprover(za.state().approvers.find((a) => a.name === 'Chị Lan').id);
  assert.match(za.view(t2).message, /không còn trong danh sách/);
  assert.ok(id2);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM zalo_approve_links').get().n, 3, 'đề xuất không cần cấp duyệt → nhân viên quảng cáo cũng nhận');
});

test('quá 7 ngày chưa nhắn OA → không gửi, ghi lý do; chẩn đoán webhook ghi sự kiện đã che ID', async () => {
  const { za, settings, add } = setup();
  const { code } = za.linkCode({ id: 3, name: 'Chị Lan', role: 'owner' });
  await za.onWebhook(msg('Z1', code));
  const list = JSON.parse(settings.get('zalo.approvers')); list[0].lastAt = Date.now() - 8 * 86_400_000; settings.set({ 'zalo.approvers': JSON.stringify(list) });
  add();
  assert.deepEqual(await za.flush(), { sent: 0 });
  const st = za.state();
  assert.equal(st.approvers[0].stale, true); assert.match(st.approvers[0].lastError, /7 ngày/);

  za.record(msg('USER-ID-THAT-SHOULD-BE-MASKED', 'xin chào shop'), { ok: true });
  za.record({ event_name: 'user_send_text' }, { ok: false, note: 'Sai chữ ký Zalo' });
  settings.set({ _zaloHookAt: String(Date.now()) });
  const d = za.diagnose();
  assert.equal(d.events.length, 2);
  assert.equal(d.events[0].ok, false); assert.equal(d.events[0].note, 'Sai chữ ký Zalo');
  assert.doesNotMatch(JSON.stringify(d.events), /USER-ID-THAT-SHOULD-BE-MASKED/);
  assert.equal(d.checks.find((c) => c.key === 'secret').ok, false);
  assert.equal(d.checks.find((c) => c.key === 'hook').ok, true);
  assert.equal(d.ok, false);
});

test('[UI] /z/ok/<link> + tab Zalo OA: người duyệt, lấy mã, chẩn đoán', async (t) => {
  await routeAndUi(t);
});

async function routeAndUi(t) {
  process.env.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'matkhau-test-1';
  const { createServer } = await import('../src/server.js');
  const db = openDb(':memory:');
  const server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const ws = server.root;
    ws.settings.set({ 'zalo.approvers': JSON.stringify([{ zid: 'Z9', name: 'Chị Lan', role: 'manager', lastAt: Date.now() }]) });
    const id = db.prepare("INSERT INTO rule_actions (rule, kind, campaign_id, campaign_name, params, reason, dedupe, status, created_at) VALUES ('cpa','pause','1','Niềng răng','{}','CPA cao <b>gấp 3</b>','r1','pending',?)").run(Date.now()).lastInsertRowid;
    const crypto = await import('node:crypto');
    const token = crypto.randomBytes(24).toString('base64url');
    db.prepare('INSERT INTO zalo_approve_links (hash, ref, zid, name, role, created_at, exp) VALUES (?,?,?,?,?,?,?)').run(crypto.createHash('sha256').update(token).digest('hex'), id, 'Z9', 'Chị Lan', 'manager', Date.now(), Date.now() + 86_400_000);
    let r = await fetch(`${base}/z/ok/${token}`);
    assert.equal(r.status, 200); assert.equal(r.headers.get('cache-control'), 'no-store');
    let html = await r.text();
    assert.match(html, /Tạm dừng chiến dịch/); assert.match(html, /&lt;b&gt;gấp 3/, 'nội dung được thoát HTML'); assert.match(html, /name="action" value="approve"/);
    assert.equal(db.prepare('SELECT status FROM rule_actions WHERE id = ?').get(id).status, 'pending', 'GET không làm gì');
    r = await fetch(`${base}/z/ok/${token}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'action=reject' });
    html = await r.text();
    assert.match(html, /Đã bỏ qua đề xuất/);
    assert.equal(db.prepare('SELECT status FROM rule_actions WHERE id = ?').get(id).status, 'rejected');
    html = await (await fetch(`${base}/z/ok/${token}`)).text();
    assert.match(html, /Link đã dùng/);
    html = await (await fetch(`${base}/z/ok/AAAAAAAAAAAAAAAAAAAAAAAAAAAA`)).text();
    assert.match(html, /Link không hợp lệ/);
    // API cần đăng nhập
    assert.equal((await fetch(`${base}/api/zalo/approvers`)).status, 401);
    const lg = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: process.env.ADMIN_PASSWORD }) });
    const H = { cookie: lg.headers.get('set-cookie').split(';')[0], 'content-type': 'application/json', origin: base };
    const st = await (await fetch(`${base}/api/zalo/approvers`, { headers: H })).json();
    assert.equal(st.approvers[0].name, 'Chị Lan'); assert.ok(Array.isArray(st.diag.checks));
    const c = await (await fetch(`${base}/api/zalo/approvers/code`, { method: 'POST', headers: H, body: '{}' })).json();
    assert.match(c.code, /^MMS-/);
    await uiRun(t, async (newPage) => {
      const page = await newPage({ viewport: { width: 1280, height: 900 } });
      const [name, value] = H.cookie.split('=');
      await page.context().addCookies([{ name, value, url: base }]);
      const errs = []; page.on('pageerror', (e) => errs.push(e.message));
      await page.goto(base + '/zalo#oa', { waitUntil: 'networkidle' });
      await page.waitForSelector('#duyet-zalo');
      const txt = await page.locator('#body').innerText();
      assert.match(txt, /Duyệt đề xuất qua Zalo OA/); assert.match(txt, /Chị Lan/); assert.match(txt, /Chẩn đoán Zalo OA/);
      await page.click('#zaCode');
      await page.waitForFunction(() => /MMS-/.test(document.querySelector('#zaCodeOut')?.textContent || ''));
      assert.deepEqual(errs, []);
    });
  } finally { server.close(); }
}

test('nhân viên bị khoá / hạ quyền sau khi gắn Zalo → mất quyền duyệt qua Zalo ngay', async () => {
  const { setZaloUserLookup } = await import('../src/zaloapprove.js');
  const users = new Map([[3, { id: 3, role: 'manager', active: true }]]);
  setZaloUserLookup((uid) => users.get(uid) || null);
  try {
    const { za, sent, decided, add } = setup();
    await za.onWebhook(msg('Z1', za.linkCode({ id: 3, name: 'Chị Lan', role: 'manager' }).code));
    add('lead'); sent.length = 0;
    await za.flush();
    const token = sent[0].message.attachment.payload.buttons[0].payload.url.split('/').pop();
    users.set(3, { id: 3, role: 'manager', active: false }); // bị khoá tài khoản
    assert.equal((await za.decide(token, 'approve')).ok, false);
    assert.equal(decided.length, 0);
    users.set(3, { id: 3, role: 'viewer', active: true }); // hạ xuống chỉ xem
    assert.equal((await za.decide(token, 'approve')).ok, false);
    add('lead'); sent.length = 0;
    assert.deepEqual(await za.flush(), { sent: 0 }, 'không gửi link duyệt cho người không còn quyền');
    users.set(3, { id: 3, role: 'manager', active: true });
    assert.equal((await za.decide(token, 'approve')).ok, true);
  } finally { setZaloUserLookup(null); }
});
