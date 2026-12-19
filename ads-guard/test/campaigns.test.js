// 📋 Quản lý chiến dịch + AI tối ưu từng chiến dịch
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { config } = await import('../src/config.js');
const { createServer } = await import('../src/server.js');
const { makeCampaigns } = await import('../src/campaigns.js');
const { permFor } = await import('../src/roles.js');

const DAY = 86400_000, T = Date.parse('2026-12-08T05:00:00Z');
const vn = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const mkSettings = () => { const m = new Map(); return { get: (k) => m.get(k), set: (o) => { for (const [k, v] of Object.entries(o)) m.set(k, String(v)); } }; };
function seed(db) {
  const ins = db.prepare(`INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, status, impressions, clicks, cost, conversions, conv_value, invalid_clicks, budget) VALUES (?,?,?,?,?,?,?,?,?,?,0,?)`);
  for (let i = 1; i <= 30; i++) {
    ins.run(vn(T - i * DAY), '11', 'Niềng răng HN', 'SEARCH', 'ENABLED', 1000, 50, 500000, 2, 0, 500000);
    ins.run(vn(T - i * DAY), '22', 'Implant', 'SEARCH', 'ENABLED', 800, 40, 400000, 0, 0, 400000);
    ins.run(vn(T - (i + 30) * DAY), '11', 'Niềng răng HN', 'SEARCH', 'ENABLED', 1000, 50, 400000, 2, 0, 500000);
  }
  ins.run(vn(T - DAY * 40), '33', 'Cũ', 'SEARCH', 'PAUSED', 0, 0, 0, 0, 0, 100000);
  db.prepare("INSERT INTO ads_ad_groups (ad_group_id, ad_group_name, campaign_id, campaign_name, final_url) VALUES ('901', 'Niềng răng', '11', 'Niềng răng HN', 'https://a.vn')").run();
  db.prepare("INSERT INTO ads_keywords VALUES ('901', '11', 'niềng răng', 'PHRASE')").run();
  const st = db.prepare('INSERT INTO search_terms (term, campaign_id, campaign_name, ad_group_id, ad_group_name, impressions, clicks, cost, conversions, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)');
  st.run('niềng răng tại nhà', '11', 'Niềng răng HN', '901', 'Niềng răng', 100, 30, 900000, 0, T);
  st.run('giá niềng răng mắc cài', '11', 'Niềng răng HN', '901', 'Niềng răng', 100, 20, 300000, 5, T);
  // Mã theo dõi đã chạy từ trước cả kỳ 30 ngày → chi phí / lead tính trên cả kỳ (xem src/tracking.js)
  db.prepare("INSERT INTO sessions (id, ip, started_at) VALUES ('s-old', '2.2.2.2', ?)").run(T - 40 * DAY);
  for (let i = 0; i < 6; i++) {
    db.prepare("INSERT INTO gclid_map (gclid, date, campaign_id, campaign_name, keyword) VALUES (?, ?, '11', 'Niềng răng HN', 'niềng răng')").run('g' + i, vn(T - DAY));
    db.prepare("INSERT INTO sessions (id, ip, gclid, started_at) VALUES (?, '1.1.1.1', ?, ?)").run('s' + i, 'g' + i, T - DAY - i * 3600_000);
    db.prepare("INSERT INTO leads (gclid, created_at, quality, status, name, phone) VALUES (?, ?, 'ok', ?, 'Tên Khách', '0909999999')").run('g' + i, T - DAY - i * 3600_000, i === 0 ? 'won' : 'new');
  }
}
function fakeRules() {
  const q = []; return { q, enqueue: async (a) => { q.push(a); return { id: q.length, status: 'done', message: 'Đã thực hiện (giả lập)' }; } };
}
function aiFetch(out, seen) {
  return async (url, init) => { seen.push(JSON.parse(init.body)); return { ok: true, status: 200, headers: new Headers(), json: async () => ({ model: 'm', stop_reason: 'end_turn', usage: { input_tokens: 1000, output_tokens: 500 }, content: [{ type: 'text', text: JSON.stringify(out) }] }) }; };
}
const OUT = { headline: 'Implant tiêu 12 triệu chưa ra khách', diagnosis: ['Niềng răng: CPA 250.000 ₫'], watch: [],
  proposals: [
    { type: 'negative', priority: 'cao', title: 'Phủ định cụm từ lãng phí', why: '900.000 ₫, 0 chuyển đổi', how: '', impact: 'tiết kiệm', amount: 0, terms: [{ text: 'niềng răng tại nhà', match: 'PHRASE' }, { text: 'giá niềng răng mắc cài', match: 'EXACT' }, { text: 'niềng răng', match: 'EXACT' }], keywords: [] },
    { type: 'budget', priority: 'cao', title: 'Tăng ngân sách', why: 'tốt', how: '', impact: '', amount: 600000, terms: [], keywords: [] },
    { type: 'budget', priority: 'thấp', title: 'Tăng gấp đôi', why: '', how: '', impact: '', amount: 1000000, terms: [], keywords: [] },
    { type: 'add_keyword', priority: 'trung bình', title: 'Thêm từ khóa ra đơn', why: '5 chuyển đổi', how: '', impact: '', amount: 0, terms: [], keywords: [{ ad_group_id: '901', text: 'giá niềng răng mắc cài', match: 'EXACT' }, { ad_group_id: '999', text: 'x', match: 'EXACT' }] },
    { type: 'pause', priority: 'thấp', title: 'Tạm dừng', why: '', how: '', impact: '', amount: 0, terms: [], keywords: [] },
    { type: 'manual', priority: 'thấp', title: 'Sửa trang đích', why: '', how: 'Thêm nút gọi', impact: '', amount: 0, terms: [], keywords: [] },
  ] };

test('Danh sách chiến dịch: số liệu kỳ này / kỳ trước, lead thật, đánh giá theo CPA', () => {
  const db = openDb(':memory:'); seed(db);
  const C = makeCampaigns({ db, settings: mkSettings(), rules: fakeRules(), actions: {}, now: () => T });
  const L = C.list({ days: 30 });
  const a = L.items.find((x) => x.id === '11'), b = L.items.find((x) => x.id === '22');
  assert.equal(a.cost, 15_000_000); assert.equal(a.conversions, 60); assert.equal(a.cpa, 250000); assert.equal(a.prev.cost, 12_000_000);
  assert.equal(a.leads_valid, 6); assert.equal(a.won, 1); assert.equal(a.budget, 500000); assert.equal(Math.round(a.budget_use * 100), 100);
  // CPA = chi phí ÷ chuyển đổi Google (250.000 ₫), KHÔNG phải chi phí ÷ lead thật (2.500.000 ₫) → tốt hơn trung bình 450.000 ₫
  assert.equal(a.cost_per_lead, 2_500_000); assert.equal(a.verdict.level, 'ok'); assert.doesNotMatch(a.verdict.text, /2\.500\.000/);
  assert.equal(b.verdict.level, 'bad', 'Implant chi 12 triệu không ra khách'); assert.match(b.verdict.text, /chưa ra khách/);
  assert.equal(L.items.at(-1).id, '33'); assert.equal(L.items.at(-1).verdict.text, 'Đang tạm dừng');
  assert.equal(L.total.leads_valid, 6);
});

test('Chi tiết + dữ liệu gửi AI: có cụm từ, giờ, thiết bị — KHÔNG có tên / SĐT / IP khách', () => {
  const db = openDb(':memory:'); seed(db);
  const C = makeCampaigns({ db, settings: mkSettings(), rules: fakeRules(), actions: {}, now: () => T });
  const D = C.detail('11', { days: 30 });
  assert.equal(D.wasted[0].term, 'niềng răng tại nhà'); assert.equal(D.converting[0].term, 'giá niềng răng mắc cài');
  assert.equal(D.hours.reduce((s, h) => s + h.leads, 0), 6); assert.equal(D.kwLeads[0].ok, 6);
  const ctx = JSON.stringify(C.aiContext(D));
  for (const pii of ['Tên Khách', '0909999999', '1.1.1.1']) assert.ok(!ctx.includes(pii), 'lộ ' + pii);
  assert.throws(() => C.detail('abc'), /không hợp lệ/); assert.throws(() => C.detail('777'), /Không tìm thấy/);
});

test('Chi tiết: cụm từ lãng phí kèm trạng thái phủ định (nút ⛔ Chặn ở trang Chiến dịch); cụm đã chặn không gửi AI', () => {
  const db = openDb(':memory:'); seed(db);
  const C = makeCampaigns({ db, settings: mkSettings(), rules: fakeRules(), actions: {}, now: () => T });
  assert.equal(C.detail('11', { days: 30 }).wasted[0].neg, null);
  db.prepare("INSERT INTO neg_queue (campaign_id, campaign_name, text, match_type, status, created_at) VALUES ('11', 'Niềng răng HN', 'tại nhà', 'PHRASE', 'approved', ?)").run(T);
  const D = C.detail('11', { days: 30 });
  assert.deepEqual(D.wasted[0].neg, { status: 'approved', match_type: 'PHRASE', text: 'tại nhà' });
  assert.ok(!JSON.stringify(C.aiContext(D)).includes('niềng răng tại nhà'), 'cụm đã phủ định không cần AI đề xuất lại');
});

test('AI tối ưu: kiểm tra đề xuất (giới hạn ±30%, không phủ định từ ra đơn / từ khóa chính, nhóm hợp lệ) → áp dụng qua hàng chờ', async () => {
  const db = openDb(':memory:'); seed(db);
  const R = fakeRules(), negs = [], seen = [];
  const old = config.ai.apiKey; config.ai.apiKey = 'sk-test';
  try {
    const C = makeCampaigns({ db, settings: mkSettings(), rules: R, actions: { addNegatives: async (items) => { negs.push(...items); return { added: items.length, message: `Đã thêm ${items.length} từ` }; } }, fetchImpl: aiFetch(OUT, seen), now: () => T });
    const r = await C.optimize('11', { days: 30 });
    assert.ok(seen[0].messages[0].content.includes('niềng răng tại nhà')); assert.ok(!seen[0].messages[0].content.includes('0909999999'));
    const P = r.proposals;
    assert.deepEqual(P[0].terms.map((t) => t.text), ['niềng răng tại nhà'], 'bỏ từ đang ra đơn và từ khóa chính');
    assert.ok(P[1].applicable); assert.equal(P[1].amount, 600000);
    assert.ok(!P[2].applicable); assert.match(P[2].note, /30%/);
    assert.equal(P[3].keywords.length, 1); assert.equal(P[3].keywords[0].ad_group, 'Niềng răng');
    assert.ok(P[4].applicable); assert.ok(!P[5].applicable);
    let a = await C.apply(r.id, 0); assert.equal(negs.length, 1); assert.equal(negs[0].campaign_id, '11'); assert.match(a.message, /Đã thêm 1/);
    await assert.rejects(C.apply(r.id, 0), /đã được áp dụng/);
    a = await C.apply(r.id, 1); assert.equal(R.q.at(-1).kind, 'budget'); assert.equal(R.q.at(-1).params.amount, 600000); assert.equal(R.q.at(-1).rule, 'ai');
    await C.apply(r.id, 3); assert.equal(R.q.at(-1).kind, 'add_keyword'); assert.equal(R.q.at(-1).params.ad_group_id, '901');
    await assert.rejects(C.apply(r.id, 2), /làm tay/); await assert.rejects(C.apply(r.id, 5), /làm tay/);
    assert.equal(Object.keys(C.get(r.id).applied).length, 3);
    assert.ok(C.list().items.find((x) => x.id === '11').aiAt);
    // thao tác tay
    await C.act('11', { kind: 'pause' }); assert.equal(R.q.at(-1).kind, 'pause'); assert.equal(R.q.at(-1).rule, 'manual');
    await C.act('11', { kind: 'budget', amount: '700.000' }); assert.equal(R.q.at(-1).params.amount, 700000); assert.match(R.q.at(-1).reason, /> 20%/);
    await assert.rejects(C.act('11', { kind: 'budget', amount: '500' }), /10\.000/); await assert.rejects(C.act('11', { kind: 'delete' }), /không hợp lệ/);
  } finally { config.ai.apiKey = old; }
  const C2 = makeCampaigns({ db: openDb(':memory:'), settings: mkSettings(), rules: R, actions: {}, now: () => T });
  config.ai.apiKey = ''; await assert.rejects(C2.optimize('11'), /API key/); config.ai.apiKey = old;
});

let server, base, owner, viewer;
const login = async (user, password) => (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user, password }) })).headers.get('set-cookie').split(';')[0];
before(async () => {
  server = createServer(openDb(':memory:'), { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok)); base = `http://127.0.0.1:${server.address().port}`;
  owner = await login('admin', 'matkhau-test-1');
  await fetch(base + '/api/users', { method: 'POST', headers: { cookie: owner, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Xem', username: 'xem1', role: 'viewer', clients: 'all', password: 'matkhau-xem-1', mustChange: false }) });
  viewer = await login('xem1', 'matkhau-xem-1');
});
after(() => server.close());
test('Trang /campaigns + API: người xem chỉ xem; thao tác / AI cần quyền sửa quảng cáo', async () => {
  assert.equal((await fetch(base + '/campaigns', { headers: { cookie: viewer } })).status, 200);
  const l = await (await fetch(base + '/api/campaigns?days=7', { headers: { cookie: viewer } })).json(); assert.equal(l.days, 7); assert.ok(Array.isArray(l.items));
  assert.equal((await fetch(base + '/api/campaigns/11/act', { method: 'POST', headers: { cookie: viewer, 'content-type': 'application/json' }, body: '{"kind":"pause"}' })).status, 403);
  assert.equal((await fetch(base + '/api/campaigns/11/ai', { method: 'POST', headers: { cookie: viewer, 'content-type': 'application/json' }, body: '{}' })).status, 403);
  const r = await fetch(base + '/api/campaigns/11/act', { method: 'POST', headers: { cookie: owner, 'content-type': 'application/json' }, body: '{"kind":"pause"}' });
  assert.equal(r.status, 400); assert.match((await r.json()).error, /Không tìm thấy/);
  assert.equal(permFor('POST', '/api/campaigns/ai/3/apply'), 'ads.edit'); assert.equal(permFor('GET', '/api/campaigns/11'), 'optimize.view');
});

test('RMF R.10: tổng tài khoản có hiển thị, CTR, CPC trung bình', () => {
  const db = openDb(':memory:'); seed(db);
  const C = makeCampaigns({ db, settings: mkSettings(), rules: {}, actions: {}, now: () => T });
  const t = C.list({ days: 30 }).total;
  assert.equal(t.impressions, 30 * 1800); assert.equal(t.clicks, 30 * 90);
  assert.equal(t.ctr, 90 / 1800); assert.equal(t.cpc, 10000);
});
