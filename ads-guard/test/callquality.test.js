// F2.4 Đo cuộc gọi: đọc webhook nhiều tổng đài (Stringee, OMICall, Asterisk), cuộc gọi ra, gọi lại khách gọi nhỡ, chất lượng cuộc gọi
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { makeLeads } = await import('../src/leads.js');
const { makeCalls, parseCallEvent, PROVIDERS } = await import('../src/calls.js');
const { createServer } = await import('../src/server.js');
const { uiRun } = await import('./ui.js');

const MIN = 60_000;
function setup() {
  const db = openDb(':memory:');
  const m = new Map(), settings = { get: (k) => m.get(k) ?? null, set: (o) => { for (const [k, v] of Object.entries(o)) v === null ? m.delete(k) : m.set(k, String(v)); } };
  const calls = makeCalls({ db, settings, leads: makeLeads(db) });
  calls.saveConfig({ mode: 'source', provider: 'stringee', main: '0909123456', src: { ads: '02873001111' } });
  return { db, calls, settings };
}

test('đọc webhook Stringee / OMICall / Asterisk, bỏ qua sự kiện giữa cuộc gọi', () => {
  // Stringee: from/to là object, chỉ ghi khi kết thúc
  const ring = parseCallEvent({ type: 'call', call_id: 'call-vn-1', call_status: 'ringing', from: { number: '84912345678', type: 'external' }, to: { number: '842873001111', alias: '02873001111' }, timestamp_ms: 1764554400000 });
  assert.equal(ring.midcall, true);
  const end = parseCallEvent({ type: 'call', call_id: 'call-vn-1', call_status: 'ended', from: { number: '84912345678' }, to: { number: '842873001111' }, duration: 70, answerDuration: 62, timestamp_ms: 1764554400000 });
  assert.equal(end.midcall, false); assert.equal(end.duration, 62); assert.equal(end.caller, '0912345678'); assert.equal(end.direction, 'in'); assert.equal(end.missed, false);
  assert.equal(end.started_at, 1764554400000);
  const noAns = parseCallEvent({ call_id: 'call-vn-2', call_status: 'ended', from: { number: '84912345678' }, to: { number: '842873001111' }, duration: 15, answerDuration: 0 });
  assert.equal(noAns.missed, true);
  // OMICall / tổng đài đám mây: transaction_id, source_number, destination_number, bill_sec, direction
  const omi = parseCallEvent({ transaction_id: 'tx-9', direction: 'outbound', source_number: '02873001111', destination_number: '0912345678', bill_sec: 40, disposition: 'answered', created_date: '2026-12-01 09:05:00' });
  assert.equal(omi.direction, 'out'); assert.equal(omi.called, '0912345678'); assert.equal(omi.duration, 40); assert.equal(omi.ext_id, 'tx-9');
  // Asterisk / FreePBX CDR
  const cdr = parseCallEvent({ uniqueid: '1764.1', src: '0912345678', dst: '02873001111', calldate: '2026-12-01 09:00:00', billsec: '0', disposition: 'NO ANSWER', recordingfile: 'https://pbx.vn/r.wav' });
  assert.equal(cdr.missed, true); assert.equal(cdr.midcall, false); assert.equal(cdr.recording, 'https://pbx.vn/r.wav');
  assert.ok(PROVIDERS.length >= 3 && PROVIDERS.every((p) => p.steps.length >= 3));
});

test('cuộc gọi nhỡ → Việc cần làm; sale gọi ra → tự đánh dấu đã gọi lại; thời gian chờ', () => {
  const { db, calls, settings } = setup();
  const now = Date.now(), t0 = now - 90 * MIN;
  // sự kiện đổ chuông bị bỏ qua, không tạo dòng
  assert.equal(calls.webhook({ call_id: 'a', call_status: 'ringing', from: { number: '0912345678' }, to: { number: '02873001111' } }, now).ignored, 'midcall');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM calls').get().n, 0);
  assert.match(JSON.parse(settings.get('_callLast')).result, /giữa cuộc gọi/);
  calls.webhook({ call_id: 'm1', call_status: 'ended', from: { number: '0912345678' }, to: { number: '02873001111' }, answerDuration: 0, timestamp_ms: t0 }, now);
  calls.webhook({ call_id: 'm2', status: 'missed', caller: '0912345678', called: '02873001111', duration: 0, started_at: t0 + 5 * MIN }, now);
  calls.webhook({ call_id: 'm3', status: 'no answer', caller: '0987654321', called: '02873001111', duration: 0, started_at: now - 20 * MIN }, now);
  calls.webhook({ call_id: 'ok1', status: 'answered', caller: '0977000111', called: '02873001111', duration: 200, started_at: now - 30 * MIN }, now);
  let p = calls.pending(now);
  assert.equal(p.length, 2, 'gộp theo số khách');
  assert.equal(p[0].caller, '0912345678'); assert.equal(p[0].n, 2); assert.ok(p[0].waitMin >= 89);
  let td = calls.todo(now);
  assert.equal(td[0].key, 'calls_missed'); assert.equal(td[0].level, 'critical'); assert.match(td[0].title, /2 khách gọi nhỡ/); assert.equal(td[0].href, '/convert#goi');
  // sale gọi ra cho khách → 2 cuộc nhỡ được đóng, không tạo lead mới
  const leadsBefore = db.prepare('SELECT COUNT(*) n FROM leads').get().n;
  const r = calls.webhook({ transaction_id: 'out1', direction: 'outbound', source_number: '02873001111', destination_number: '0912345678', bill_sec: 45, created_date: new Date(t0 + 20 * MIN).toISOString() }, now);
  assert.equal(r.direction, 'out'); assert.equal(r.closed, 2);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM leads').get().n, leadsBefore);
  p = calls.pending(now);
  assert.deepEqual(p.map((x) => x.caller), ['0987654321']);
  // khách nhỡ thứ 2: bấm "Đã gọi lại"
  assert.equal(calls.markCalledBack('0987654321', now), 1);
  assert.throws(() => calls.markCalledBack('0987654321', now), /Không có cuộc gọi nhỡ/);
  assert.deepEqual(calls.todo(now), []);
  const q = calls.quality(now - 86400_000, now, now);
  assert.equal(q.total, 4, 'không tính cuộc gọi ra'); assert.equal(q.missed, 3); assert.equal(q.calledBack, 3);
  assert.equal(q.medianWaitMin, 20, 'không tính lần bấm tay vào thời gian chờ');
  assert.equal(q.answerRate, 0.25); assert.equal(q.avgTalk, 200);
  assert.deepEqual(q.buckets.map((b) => b.n), [0, 0, 1, 0]);
  // nguồn cuộc gọi không đếm cuộc gọi ra
  const st = calls.status(2, now); // 2 ngày: cuộc gọi 90 phút trước có thể thuộc hôm qua (giờ VN) nếu chạy test ngay sau nửa đêm
  assert.equal(st.bySource.reduce((a, b) => a + b.n, 0), 4);
  assert.equal(st.recent.filter((x) => x.direction === 'out').length, 1);
  assert.match(st.last.result, /gọi ra/);
});

test('khách gọi lại được → cuộc nhỡ trước đó coi như đã xử lý; lead đã liên hệ cũng vậy; tắt theo dõi → không nhắc', () => {
  const { db, calls } = setup();
  const now = Date.now();
  calls.webhook({ call_id: 'x1', status: 'missed', caller: '0912000001', called: '02873001111', duration: 0, started_at: now - 60 * MIN }, now);
  calls.webhook({ call_id: 'x2', status: 'answered', caller: '0912000001', called: '02873001111', duration: 90, started_at: now - 40 * MIN }, now);
  assert.equal(db.prepare("SELECT callback_by FROM calls WHERE ext_id = 'x1'").get().callback_by, 'customer');
  calls.webhook({ call_id: 'y1', status: 'missed', caller: '0912000002', called: '02873001111', duration: 0, started_at: now - 60 * MIN }, now);
  const lid = db.prepare("SELECT lead_id FROM calls WHERE ext_id = 'y1'").get().lead_id;
  assert.ok(lid);
  db.prepare("UPDATE leads SET status = 'contacted' WHERE id = ?").run(lid);
  assert.deepEqual(calls.pending(now), []);
  calls.webhook({ call_id: 'z1', status: 'missed', caller: '0912000003', called: '02873001111', duration: 0, started_at: now - 60 * MIN }, now);
  assert.equal(calls.todo(now).length, 1);
  calls.saveConfig({ mode: 'off' });
  assert.deepEqual(calls.todo(now), []);
  assert.throws(() => calls.saveConfig({ provider: 'abc' }), /Nhà cung cấp/);
});

let server, base, cookie, hook;
before(async () => {
  const db = openDb(':memory:');
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
  const st = await (await fetch(base + '/api/cv/calls', { method: 'POST', headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ mode: 'source', provider: 'omicall', main: '0909123456', src: { ads: '02873001111' } }) })).json();
  hook = base + st.webhookPath;
  const now = Date.now();
  for (const b of [
    { call_id: 'w1', status: 'missed', caller: '0912345678', called: '02873001111', duration: 0, started_at: now - 70 * MIN },
    { call_id: 'w2', status: 'answered', caller: '0977000111', called: '02873001111', duration: 150, started_at: now - 26 * 60 * MIN },
    { call_id: 'w3', status: 'answered', caller: '0977000222', called: '02873001111', duration: 25, started_at: now - 25 * 60 * MIN },
  ]) await fetch(hook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
});
after(() => server?.close());

test('[route] chất lượng cuộc gọi, Việc cần làm, bấm Đã gọi lại', async () => {
  const H = { cookie, 'content-type': 'application/json' };
  let st = await (await fetch(base + '/api/cv/calls', { headers: H })).json();
  assert.equal(st.config.provider, 'omicall');
  assert.equal(st.quality.pending.length, 1); assert.equal(st.quality.total, 3);
  assert.ok(st.last && st.last.read.caller);
  const t = await (await fetch(base + '/api/today', { headers: H })).json();
  assert.ok(JSON.stringify(t).includes('khách gọi nhỡ chưa ai gọi lại'));
  st = await (await fetch(base + '/api/cv/calls/callback', { method: 'POST', headers: H, body: JSON.stringify({ caller: '0912345678' }) })).json();
  assert.equal(st.quality.pending.length, 0); assert.equal(st.quality.calledBack, 1);
  // gọi lại cho cuộc gọi tiếp theo trong UI test
  await fetch(hook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ call_id: 'w4', status: 'missed', caller: '0912999888', called: '02873001111', duration: 0, started_at: Date.now() - 30 * MIN }) });
});

test('[UI] Chuyển đổi → Cuộc gọi: khách gọi nhỡ chưa gọi lại, chất lượng, hướng dẫn tổng đài', async (t) => {
  // tự gieo dữ liệu (CI chạy riêng test [UI])
  await fetch(hook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ call_id: 'u1', status: 'missed', caller: '0912111222', called: '02873001111', duration: 0, started_at: Date.now() - 25 * MIN }) });
  await uiRun(t, async (newPage) => {
    const page = await newPage({ viewport: { width: 1280, height: 900 } });
    const [name, value] = cookie.split('=');
    await page.context().addCookies([{ name, value, url: base }]);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(base + '/convert#goi', { waitUntil: 'networkidle' });
    await page.waitForSelector('#cPend .cpend-row');
    assert.match(await page.locator('#cQKpi').innerText(), /Tỉ lệ nghe máy/);
    assert.match(await page.locator('#cGuide').innerText(), /OMICall/);
    await page.selectOption('#cProv', 'pbx');
    assert.match(await page.locator('#cGuide').innerText(), /Asterisk/);
    assert.match(await page.locator('#cLast').innerHTML(), /u1/);
    const before = await page.locator('#cPend .cpend-row').count();
    await page.locator('#cPend button[data-cb="0912111222"]').click();
    await page.waitForFunction((n) => document.querySelectorAll('#cPend .cpend-row').length === n - 1, before);
    assert.deepEqual(errs, []);
  });
});
