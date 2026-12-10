// Chất lượng dữ liệu (lý do loại, phiên bản t.js, trang chất lượng) · Chạy thử go-live · Chấm điểm khả năng chốt
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { makeCollector } = await import('../src/collector.js');
const { dataQuality, bump } = await import('../src/dataquality.js');
const { makeSetup } = await import('../src/setup.js');
const { makeLeads } = await import('../src/leads.js');
const { train, predict, ruleScore } = await import('../src/leadscore.js');

const DAY = 86400_000;
const vn = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const mkSettings = () => { const m = new Map(); return { get: (k) => m.get(k), set: (o) => { for (const [k, v] of Object.entries(o)) m.set(k, String(v)); } }; };
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1';

test('Thu thập: ghi phiên bản t.js, đếm sự kiện bị loại (thiếu phiên, gửi trùng, mã click lạ) và lý do chuyển đổi đáng ngờ', () => {
  const db = openDb(':memory:'), c = makeCollector(db), now = Date.now();
  c.handle({ v: 2, type: 'pv', sid: 'n1', vid: 'v1', url: 'https://a.vn/?gclid=G1', gclid: 'G1' }, { ip: '1.1.1.1', userAgent: UA }, now);
  c.handle({ type: 'pv', sid: 'o1', vid: 'v2', url: 'https://a.vn/' }, { ip: '1.1.1.2', userAgent: UA }, now);
  assert.equal(db.prepare("SELECT schema_v FROM sessions WHERE id = 'n1'").get().schema_v, 2);
  assert.equal(db.prepare("SELECT schema_v FROM sessions WHERE id = 'o1'").get().schema_v, null, 't.js bản cũ vẫn nhận');
  c.handle({ type: 'pv', vid: 'x' }, { ip: '1.1.1.3', userAgent: UA }, now);
  c.handle({ v: 2, type: 'conv', sid: 'n1', name: 'form_submit', eid: 'E1', gclid: 'BIA-DAT' }, { ip: '1.1.1.1', userAgent: UA }, now + 1000);
  c.handle({ v: 2, type: 'conv', sid: 'n1', name: 'form_submit', eid: 'E1' }, { ip: '1.1.1.1', userAgent: UA }, now + 2000);
  const st = Object.fromEntries(db.prepare("SELECT kind || ':' || key k, n FROM ingest_stats").all().map((r) => [r.k, r.n]));
  assert.equal(st['reject:no_sid'], 1); assert.equal(st['reject:duplicate'], 1); assert.equal(st['note:gclid_unknown'], 1);
  const cv = db.prepare('SELECT gclid, flag_reason FROM conversions').all();
  assert.equal(cv.length, 1); assert.equal(cv[0].gclid, 'G1', 'mã bịa bị bỏ, dùng mã thật của phiên'); assert.match(cv[0].flag_reason, /mã click lạ/);
  // IP bị gắn cờ → đáng ngờ, có lý do
  db.prepare("INSERT INTO ip_flags (ip, status, score, first_seen, last_seen) VALUES ('9.9.9.9', 'pending', 90, ?, ?)").run(now, now);
  c.handle({ v: 2, type: 'pv', sid: 'b1', vid: 'v9', url: 'https://a.vn/' }, { ip: '9.9.9.9', userAgent: UA }, now);
  c.handle({ v: 2, type: 'conv', sid: 'b1', name: 'call_click', eid: 'E9' }, { ip: '9.9.9.9', userAgent: UA }, now + 500);
  const b = db.prepare("SELECT suspicious, flag_reason FROM conversions WHERE session_id = 'b1'").get();
  assert.equal(b.suspicious, 1); assert.match(b.flag_reason, /IP đang bị gắn cờ/);
});

test('Trang chất lượng dữ liệu: mất mã click, đẩy lỗi / kẹt, độ trễ đồng bộ, chênh lệch Ads ↔ website, bị loại, t.js cũ', () => {
  const db = openDb(':memory:'), now = Date.now();
  db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, clicks, cost, conversions) VALUES (?, '1', 'A', 100, 1000000, 20)").run(vn(now - 2 * DAY));
  const ses = db.prepare('INSERT INTO sessions (id, gclid, utm_source, utm_medium, started_at, schema_v) VALUES (?,?,?,?,?,?)');
  for (let i = 0; i < 30; i++) ses.run('g' + i, 'G' + i, null, null, now - DAY, 2);
  for (let i = 0; i < 10; i++) ses.run('l' + i, null, 'google', 'cpc', now - DAY, null);
  const cv = db.prepare('INSERT INTO conversions (session_id, name, gclid, created_at, uploaded_to_ads, upload_error, suspicious) VALUES (?,?,?,?,?,?,0)');
  for (let i = 0; i < 6; i++) cv.run('g' + i, 'form', 'G' + i, now - 2 * DAY, 1, null);
  cv.run('g7', 'form', 'G7', now - 2 * DAY, -1, 'INVALID_GCLID');
  cv.run('g8', 'form', 'G8', now - 2 * DAY, 0, null); // kẹt > 24h
  db.prepare("INSERT INTO sync_log (source, ok, message, at) VALUES ('google_ads', 1, 'ok', ?)").run(now - 30 * 3600_000);
  bump(db, 'reject', 'ingest_key', now, 60); bump(db, 'reject', 'origin', now, 3);
  const Q = dataQuality(db, { now, uploadOn: true }), k = (x) => Q.items.find((i) => i.key === x);
  assert.equal(k('gclid_land').status, 'bad'); assert.equal(Math.round(k('gclid_land').value * 100), 30);
  assert.equal(k('gclid_lost').value, 10);
  assert.equal(k('upload').status, 'bad'); assert.match(k('upload').detail, /6 đã đẩy · 1 lỗi · 1 chờ quá 24 giờ/); assert.match(k('upload').detail, /INVALID_GCLID/);
  assert.equal(k('sync').status, 'bad', 'quá 26 giờ không đồng bộ được');
  assert.ok(k('gap').value > 2.4 && k('gap').status === 'bad'); assert.match(k('gap').detail, /đếm trùng/);
  assert.equal(k('rejects').status, 'warn'); assert.equal(Q.rejected[0].key, 'ingest_key');
  assert.equal(k('schema').status, 'warn'); assert.match(k('schema').detail, /10 \/ 40 lượt từ t.js bản cũ/);
  assert.equal(Q.level, 'bad'); assert.equal(Q.items[0].status, 'bad', 'mục đỏ lên đầu');
});

test('Chạy thử go-live: link có mã → lượt vào → chuyển đổi → khách → Telegram → giao sale → đạt, dọn dữ liệu thử; checkup ghi nhận', () => {
  const db = openDb(':memory:'), st = mkSettings(); let t = Date.now();
  const tg = { on: true, enabled() { return this.on; } };
  const S = makeSetup({ db, settings: st, isApi: () => false, telegram: tg, now: () => t });
  S.saveProfile({ website: 'https://nhakhoa.vn', industry: 'nha-khoa' });
  const r = S.startTest();
  assert.match(r.code, /^[A-Z0-9]{6}$/); assert.equal(r.url, `https://nhakhoa.vn/?ag_test=${r.code}`);
  let G = S.tracking().golive;
  assert.equal(G.steps.find((s) => s.key === 'visit').status, 'wait'); assert.equal(G.passed, false);
  // khách thật khác vào cùng lúc → không bị lấy nhầm làm lượt thử
  const leads = makeLeads(db);
  const c = makeCollector(db, { leads });
  t += 60_000;
  c.handle({ v: 2, type: 'pv', sid: 'real', vid: 'r', url: 'https://nhakhoa.vn/' }, { ip: '2.2.2.2', userAgent: UA }, t);
  c.handle({ v: 2, type: 'pv', sid: 'tst', vid: 't', url: `https://nhakhoa.vn/?ag_test=${r.code}` }, { ip: '3.3.3.3', userAgent: UA }, t);
  G = S.tracking().golive;
  assert.equal(G.steps.find((s) => s.key === 'visit').status, 'ok'); assert.equal(G.steps.find((s) => s.key === 'conv').status, 'wait');
  t += 30_000;
  db.prepare("UPDATE sessions SET mouse_moves = 0, touches = 25, key_presses = 30, clicks = 3, duration_ms = 45000, max_scroll = 70 WHERE id = 'tst'").run();
  c.handle({ v: 2, type: 'conv', sid: 'tst', name: 'form_submit', eid: 'T1', lead: { name: 'Nguyễn Văn An', phone: '0901234567', message: 'Tư vấn niềng răng' } }, { ip: '3.3.3.3', userAgent: UA }, t);
  const lead = db.prepare("SELECT * FROM leads WHERE session_id = 'tst'").get();
  assert.ok(lead);
  G = S.tracking().golive; const s = (k) => G.steps.find((x) => x.key === k);
  assert.equal(s('clean').status, 'ok'); assert.equal(s('lead').status, 'ok'); assert.equal(s('telegram').status, 'wait'); assert.equal(s('assign').status, 'warn');
  assert.equal(s('upload').status, 'warn', 'chưa bật đẩy chuyển đổi');
  db.prepare("UPDATE leads SET notified = 1, assigned_to = 'Lan' WHERE id = ?").run(lead.id);
  st.set({ offlineViaScript: '1' });
  G = S.tracking().golive;
  assert.ok(G.done && G.passed, JSON.stringify(G.steps)); assert.match(G.steps.find((x) => x.key === 'upload').detail, /không đến từ quảng cáo/);
  assert.ok(JSON.parse(st.get('setup.test')).passedAt);
  const cl = S.cleanTest();
  assert.deepEqual(cl, { leads: 1, conversions: 1 });
  assert.equal(db.prepare('SELECT status FROM leads WHERE id = ?').get(lead.id).status, 'junk');
  assert.equal(db.prepare("SELECT uploaded_to_ads FROM conversions WHERE session_id = 'tst'").get().uploaded_to_ads, 2);
  assert.ok(S.tracking().golive.cleaned);
  // Telegram chưa nối thì báo vàng chứ không đỏ
  tg.on = false; assert.equal(S.tracking().golive.steps.find((x) => x.key === 'telegram').status, 'warn');
});

test('Go-live: chuyển đổi bị chặn nhầm là click ảo → không đạt, nêu lý do', () => {
  const db = openDb(':memory:'), st = mkSettings(); let t = Date.now();
  const S = makeSetup({ db, settings: st, isApi: () => false, now: () => t });
  const r = S.startTest(); t += 1000;
  db.prepare("INSERT INTO sessions (id, landing_url, started_at) VALUES ('x', ?, ?)").run(`https://a.vn/?ag_test=${r.code}`, t);
  db.prepare("INSERT INTO conversions (session_id, name, created_at, suspicious, flag_reason) VALUES ('x', 'call_click', ?, 1, 'IP đang bị gắn cờ (approved)')").run(t);
  const G = S.tracking().golive;
  assert.equal(G.steps.find((x) => x.key === 'clean').status, 'bad'); assert.match(G.steps.find((x) => x.key === 'clean').detail, /IP đang bị gắn cờ/);
  assert.equal(G.steps.find((x) => x.key === 'lead').status, 'warn', 'nút gọi không có SĐT → nhắc thử thêm form');
  assert.equal(G.passed, false);
});

test('Khả năng chốt: chưa đủ dữ liệu → quy tắc; đủ dữ liệu → học theo chiến dịch / nguồn, giải thích được', () => {
  const R = ruleScore({ phone: '09', source: 'call', message: 'Cần làm răng sứ cho 2 răng cửa, báo giá giúp', created_at: Date.now() });
  const R2 = ruleScore({ source: 'web', created_at: Date.now() });
  assert.ok(R.score > R2.score); assert.ok(R.reasons.includes('Khách gọi điện (nhu cầu gấp)'));
  assert.equal(ruleScore({ quality: 'spam' }).score, 2);
  assert.equal(train([{ status: 'won' }, { status: 'lost' }]).kind, 'rule');
  const rows = [], at = Date.UTC(2026, 10, 3, 3); // 10h sáng VN ngày thường
  for (let i = 0; i < 20; i++) rows.push({ status: i < 12 ? 'won' : 'lost', utm_campaign: 'Implant', source: 'web', created_at: at });
  for (let i = 0; i < 20; i++) rows.push({ status: i < 2 ? 'won' : 'lost', utm_campaign: 'Tẩy trắng', source: 'web', created_at: at });
  const m = train(rows);
  assert.equal(m.kind, 'nb'); assert.equal(m.won, 14);
  const hot = predict(m, { utm_campaign: 'Implant', source: 'web', created_at: at }), cold = predict(m, { utm_campaign: 'Tẩy trắng', source: 'web', created_at: at });
  assert.ok(hot.score > 45 && cold.score < 15, `${hot.score} / ${cold.score}`);
  assert.match(hot.reasons[0], /▲ Chiến dịch "implant": chốt 60% \(20 khách\)/);
  const unseen = predict(m, { utm_campaign: 'Mới tinh', source: 'web', created_at: at });
  assert.ok(Math.abs(unseen.score - 35) <= 8, 'chiến dịch chưa gặp → gần tỉ lệ chốt chung');
});

test('Khả năng chốt gắn vào khách mới, sắp xếp "dễ chốt nhất trước", học lại khi có kết quả', () => {
  const db = openDb(':memory:'), leads = makeLeads(db), at = Date.now() - 5 * DAY;
  const add = (o) => leads.insert({ name: 'K', phone: `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`, source: 'web', ...o }, null, at).id;
  const a = add({ utm_campaign: 'Implant' });
  assert.ok(db.prepare('SELECT win_score FROM leads WHERE id = ?').get(a).win_score > 0, 'chấm ngay khi tạo (quy tắc)');
  assert.equal(leads.list({ days: 30 }).scoring.model, 'rule');
  const ids = [];
  for (let i = 0; i < 20; i++) ids.push([add({ utm_campaign: 'Implant' }), i < 12]);
  for (let i = 0; i < 20; i++) ids.push([add({ utm_campaign: 'Tẩy trắng' }), i < 2]);
  for (const [id, won] of ids) leads.update(id, { status: won ? 'won' : 'lost' });
  const hot = add({ utm_campaign: 'Implant' }), cold = add({ utm_campaign: 'Tẩy trắng' });
  const L = leads.list({ days: 30, sort: 'score' });
  assert.equal(L.scoring.model, 'nb');
  const open = L.items.filter((x) => x.status === 'new').map((x) => x.id);
  assert.equal(open[open.length - 1], cold, 'khách khó chốt xuống cuối');
  assert.ok(L.items.find((x) => x.id === hot).win_score > L.items.find((x) => x.id === cold).win_score);
  assert.ok(Array.isArray(L.items[0].win_reasons));
});
