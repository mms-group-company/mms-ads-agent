// Việc cần làm (12/2026): tiền thật trên cảnh báo, công tắc lead, tỉ trọng điểm, gom việc cùng nguyên nhân,
// ẩn việc Gấp phải có lý do, ngân sách sửa nhanh an toàn + tác động dự kiến, đo kết quả sau khi sửa, giao việc gắn thẻ.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { makeToday } = await import('../src/today.js');
const { makeCoach } = await import('../src/coach.js');
const { makeTodo } = await import('../src/todo.js');
const { makeFixes } = await import('../src/fixes.js');
const { createServer } = await import('../src/server.js');

const NOW = Date.parse('2026-12-15T05:00:00Z'), DAY = 86_400_000, HOUR = 3_600_000;
const vn = (ms) => new Date(ms + 7 * HOUR).toISOString().slice(0, 10);
const mem = () => { const m = new Map(); return { get: (k) => m.get(k), set: (o) => { for (const [k, v] of Object.entries(o)) m.set(k, String(v)); } }; };
const insDaily = (db) => db.prepare(`INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, status, impressions, clicks, cost, conversions, conv_value, invalid_clicks, budget) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);

// 2 chiến dịch: 7 ngày trước mỗi ngày 1 triệu / 10 chuyển đổi; hôm qua 1 triệu / 2 chuyển đổi → CPA tăng + chuyển đổi giảm ở cả 2
function anomalyDb() {
  const db = openDb(':memory:'), ins = insDaily(db);
  for (const [id, name] of [['1', 'Curoa - VN'], ['2', 'Curoa-TKC-HCM']]) {
    for (let i = 2; i <= 8; i++) ins.run(vn(NOW - i * DAY), id, name, 'SEARCH', 'ENABLED', 1000, 100, 1_000_000, 10, 0, 0, 2_000_000);
    ins.run(vn(NOW - DAY), id, name, 'SEARCH', 'ENABLED', 1000, 100, 1_000_000, 2, 0, 0, 2_000_000);
  }
  return db;
}
const fakeWs = (db, today, settings = mem()) => ({ id: 0, db, settings, today, coach: { routine: () => ({ items: [], week: '2026-12-14' }) } });
const noTasks = { list: () => [], byItem: () => new Map() };

test('Cảnh báo bất thường mang tiền (₫/30 ngày), ngày + chiến dịch, link giữ đúng ngày; 2 cảnh báo CPA của 2 chiến dịch không bị gộp mất', () => {
  const T = makeToday({ db: anomalyDb() });
  const L = T.list(NOW).filter((x) => x.key === 'anomaly');
  const cpa = L.filter((x) => /CPA tăng/.test(x.title));
  assert.equal(cpa.length, 2);
  assert.equal(cpa[0].loss, 800_000 * 30, 'hôm qua chi thêm 800k so với CPA thường × 30 ngày');
  assert.equal(cpa[0].lossKind, 'loss');
  assert.equal(cpa[0].href, `/kpi?from=${vn(NOW - DAY)}&to=${vn(NOW - DAY)}&cmp=prev#vi-sao`);
  const drop = L.find((x) => /Chuyển đổi giảm ở 2 chiến dịch/.test(x.title));
  assert.deepEqual(drop.campaigns, ['Curoa - VN', 'Curoa-TKC-HCM']);
  assert.ok(L.every((x) => x.cause === 'conv'));
  // Danh sách Việc cần làm: không mất cảnh báo CPA thứ 2; gom 3 việc cùng nguyên nhân thành 1 nhóm sự cố
  const D = makeTodo({ ws: fakeWs(anomalyDb(), makeToday({ db: anomalyDb() })), tasks: noTasks, can: () => true, now: () => NOW }).list(null, { full: false });
  assert.equal(D.items.filter((x) => /CPA tăng/.test(x.title)).length, 2);
  assert.equal(D.groups.length, 1);
  assert.equal(D.groups[0].ids.length, 3); assert.equal(D.groups[0].level, 'critical');
  assert.equal(D.groups[0].money, 48_000_000, 'tiền của nhóm = việc lớn nhất (chuyển đổi mất ở 2 chiến dịch), không cộng thêm 2 cảnh báo CPA trùng gốc');
  assert.ok(D.items.every((x) => x.money > 0 && x.moneyKind === 'loss'));
  assert.ok(D.items.every((x) => x.levelLabel && x.horizon === 'now'));
});

test('Công tắc lead: tắt → không kết luận "Google đếm gấp N lần khách thật"; bật → có', () => {
  const db = openDb(':memory:'), ins = insDaily(db);
  for (let i = 1; i <= 30; i++) ins.run(vn(NOW - i * DAY), '1', 'Curoa', 'SEARCH', 'ENABLED', 1600, 125, 1_500_000, 14, 0, 0, 2_000_000);
  for (let i = 0; i < 5; i++) db.prepare("INSERT INTO leads (name, phone, created_at, status, quality) VALUES (?, ?, ?, 'won', 'ok')").run('K' + i, '090000000' + i, NOW - (i + 2) * DAY);
  let on = false;
  const T = makeToday({ db, useLeads: () => on });
  assert.ok(!T.list(NOW).some((x) => x.key === 'conv_vs_leads'), 'tắt lead → không dùng số khách');
  on = true;
  const x = T.list(NOW).find((i) => i.key === 'conv_vs_leads');
  assert.ok(x); assert.equal(x.lossKind, 'risk'); assert.equal(x.loss, 45_000_000);
  assert.equal(x.href, '/convert?range=last30#gia-tri');
});

test('Điểm sức khỏe: tỉ trọng hiển thị cộng đủ 100%, ghi rõ phần không chấm; lỗi gấp của phần không chấm không giới hạn điểm', () => {
  const db = openDb(':memory:'), ins = insDaily(db), settings = mem();
  for (let i = 1; i <= 10; i++) ins.run(vn(NOW - i * DAY), '1', 'Curoa', 'SEARCH', 'ENABLED', 1000, 100, 1_000_000, 10, 0, 0, 1_500_000);
  db.prepare("INSERT INTO leads (name, phone, created_at, status, quality) VALUES ('Lan', '0911000001', ?, 'new', 'ok')").run(NOW - 3 * HOUR);
  const today = makeToday({ db, useLeads: () => settings.get('leads.use') === '1' });
  assert.equal(today.list(NOW).find((x) => x.key === 'fresh_leads').level, 'critical');
  const C = makeCoach({ db, settings, today, now: () => NOW });
  const H = C.health();
  assert.deepEqual(H.parts.map((p) => p.share), [33, 56, 11]);
  assert.equal(H.parts.reduce((a, p) => a + p.share, 0), 100);
  assert.deepEqual(H.skipped.map((p) => p.key), ['sales']);
  assert.equal(H.capped, null, 'khách chưa gọi (phần Chăm sóc khách đang tắt) không giới hạn điểm 59');
  assert.equal(H.score, 100);
  C.setUseLeads(true);
  const H2 = C.health();
  assert.equal(H2.parts.reduce((a, p) => a + p.share, 0), 100); assert.deepEqual(H2.skipped, []);
  assert.ok(H2.score <= 59, 'bật lead → lỗi gấp của phần Chăm sóc khách tính vào');
});

test('Ngân sách: vượt kế hoạch + ngân sách ngày quá cao → 1 việc (không 2 việc trùng), có tiền vượt', () => {
  const budget = { pacing: () => ({ status: 'over', forecast: 48_400_000, plan: { monthly: 30_000_000 }, diff: 18_400_000, advice: 'Giảm.', daysInMonth: 31, dailyBudgets: 15_470_000 }) };
  const L = makeToday({ db: openDb(':memory:'), budget }).list(NOW);
  const b = L.filter((x) => ['budget', 'budget_cap'].includes(x.key));
  assert.equal(b.length, 1); assert.equal(b[0].key, 'budget');
  assert.equal(b[0].loss, 18_400_000); assert.match(b[0].detail, /Trần chi tiêu/); assert.match(b[0].detail, /gấp 16 lần/);
  // Không vượt kế hoạch nhưng không có trần → vẫn báo riêng
  const only = makeToday({ db: openDb(':memory:'), budget: { pacing: () => ({ ...budget.pacing(), status: 'ok' }) } }).list(NOW);
  assert.deepEqual(only.filter((x) => /^budget/.test(x.key)).map((x) => x.key), ['budget_cap']);
});

function fixDb() {
  const db = openDb(':memory:'), ins = insDaily(db);
  // C1 CPA tốt (100k), C2 CPA cao (500k), C3 chưa ra chuyển đổi; ngân sách 5 triệu/ngày nhưng chỉ tiêu 1,6 triệu
  for (let i = 1; i <= 10; i++) {
    ins.run(vn(NOW - i * DAY), '1', 'Tốt', 'SEARCH', 'ENABLED', 1000, 100, 1_000_000, 10, 0, 0, 5_000_000);
    ins.run(vn(NOW - i * DAY), '2', 'Đắt', 'SEARCH', 'ENABLED', 1000, 50, 500_000, 1, 0, 0, 5_000_000);
    ins.run(vn(NOW - i * DAY), '3', 'Chưa ra', 'SEARCH', 'ENABLED', 1000, 20, 100_000, 0, 0, 0, 5_000_000);
  }
  return db;
}
const rulesMock = (log) => ({ levelOf: () => 0, suggest: () => {}, enqueue: async (x) => { log.push(x); return { status: 'ok' }; } });

test('⚡ Chỉnh ngân sách khi ngân sách chưa phải giới hạn: chia theo mức tiêu thật, CPA cao giảm nhiều hơn, có sàn ~10 click/ngày, có tác động dự kiến', async () => {
  const db = fixDb(), log = [];
  const budget = { pacing: () => ({ status: 'over', needDaily: 600_000, dailyBudgets: 15_000_000, loose: true, remaining: 17, toYesterday: 20_000_000, forecast: 48_000_000, plan: { monthly: 30_000_000 }, advice: 'Vượt kế hoạch.' }) };
  const fixes = makeFixes({ db, settings: mem(), rules: rulesMock(log), budget, isApi: () => true });
  const p = fixes.preview('budget', NOW);
  const to = Object.fromEntries(p.items.map((x) => [x.id, Number(x.text.match(/→ ([\d.]+) ₫/)[1].replace(/\./g, ''))]));
  assert.equal(to['3'], 50_000, 'sàn 50.000 ₫ (10 click × 5k)');
  assert.ok(to['1'] > to['2'], 'chiến dịch CPA tốt giữ nhiều tiền hơn');
  assert.ok(to['1'] + to['2'] + to['3'] <= 700_000, 'tổng sát mức cần tiêu, không phải chỉ giảm một nửa');
  assert.match(p.intro, /mức đang tiêu thật/);
  assert.match(p.impact, /Chi dự kiến tháng này: 48\.000\.000 ₫ → khoảng/);
  assert.match(p.items[0].sub, /7 ngày: tiêu ~/);
});

test('Kết quả sau khi sửa: so 7 ngày trước / sau ở đúng chiến dịch; chưa đủ 3 ngày → đang đo', () => {
  const db = openDb(':memory:'), ins = insDaily(db);
  const at = NOW - 8 * DAY;
  for (let i = 1; i <= 7; i++) ins.run(vn(at - i * DAY), '1', 'C', 'SEARCH', 'ENABLED', 1000, 100, 1_000_000, 5, 0, 0, 2_000_000);
  for (let i = 1; i <= 7; i++) ins.run(vn(at + i * DAY), '1', 'C', 'SEARCH', 'ENABLED', 1000, 100, 800_000, 8, 0, 0, 2_000_000);
  for (let i = 1; i <= 7; i++) ins.run(vn(at + i * DAY), '9', 'Khác', 'SEARCH', 'ENABLED', 1000, 100, 9_000_000, 1, 0, 0, 2_000_000);
  const fixes = makeFixes({ db, settings: mem(), rules: rulesMock([]), isApi: () => true });
  db.prepare("INSERT INTO fix_log (key, title, changes, result, status, by, at) VALUES ('budget', 'Chỉnh ngân sách', ?, 'ok', 'applied', 'Lan', ?)").run(JSON.stringify([{ id: '1', text: 'C: 2tr → 1tr' }]), at);
  db.prepare("INSERT INTO fix_log (key, title, changes, result, status, by, at) VALUES ('budget', 'Chỉnh ngân sách', ?, 'ok', 'applied', 'Lan', ?)").run(JSON.stringify([{ id: '1', text: 'x' }]), NOW - DAY);
  const [fresh, old] = fixes.history(30, NOW);
  assert.equal(fresh.outcome.pending, true);
  assert.equal(old.outcome.verdict, 'better'); assert.equal(old.outcome.scope, 'chiến dịch');
  assert.match(old.outcome.text, /CPA 200\.000 ₫ → 100\.000 ₫ \(-50%\)/, 'chỉ tính chiến dịch đã sửa, không lẫn chiến dịch khác');
});

let server, base, owner, A;
before(async () => {
  server = createServer(openDb(':memory:'), { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  owner = (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) })).headers.get('set-cookie').split(';')[0];
  A = server.clients.create({ name: 'Khách giao việc', website: 'gv.vn' });
  A.db.prepare("INSERT INTO rule_actions (rule, kind, campaign_name, reason, dedupe, status, created_at) VALUES ('x', 'pause', 'C1', 'r', 'd1', 'pending', ?)").run(Date.now());
});
after(() => server.close());
const post = (p, b) => fetch(base + p, { method: 'POST', headers: { cookie: owner, 'content-type': 'application/json' }, body: JSON.stringify(b) });
const get = async (p) => (await fetch(base + p, { headers: { cookie: owner } })).json();

test('Giao việc từ thẻ: thẻ hiện người phụ trách / hạn / trạng thái, không tách thành dòng riêng, không giao trùng; xong mà lỗi còn → nhắc', async () => {
  const pre = `/c/${A.slug}`;
  const D = await get(pre + '/api/actions');
  const x = D.items.find((i) => i.id === 'alert:rules');
  assert.ok(x && !x.task);
  const r = await post('/api/tasks', { ws_id: A.id, item: x.id, title: x.title, assignee: 0, due: '2030-01-10', priority: 'trung bình' });
  assert.equal(r.status, 200);
  const D2 = await get(pre + '/api/actions');
  const y = D2.items.find((i) => i.id === 'alert:rules');
  assert.equal(y.task.status, 'todo'); assert.equal(y.task.due, '2030-01-10'); assert.ok(y.task.assigneeName);
  assert.ok(!D2.items.some((i) => i.src === 'task' && i.title === x.title), 'không hiện thêm 1 dòng "Việc được giao" trùng');
  const dup = await post('/api/tasks', { ws_id: A.id, item: x.id, title: x.title });
  assert.equal(dup.status, 400); assert.match((await dup.json()).error, /đã được giao/);
  assert.equal((await post('/api/tasks/' + y.task.id, { status: 'done' })).status, 200);
  const y3 = (await get(pre + '/api/actions')).items.find((i) => i.id === 'alert:rules');
  assert.equal(y3.task.status, 'done', 'đã báo xong nhưng đề xuất vẫn chờ → thẻ còn, kèm trạng thái để nhắc kiểm tra');
  // Số việc gấp trong kiểm tra định kỳ khớp danh sách
  const V = await get(pre + '/api/coach');
  assert.equal(V.routine.items.find((i) => i.key === 'critical').n, (await get(pre + '/api/actions')).counts.critical);
});
