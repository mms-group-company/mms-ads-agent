// F3.1 bổ sung: tạm dừng từ khóa tụt điểm chất lượng ≤ 4 không ra khách; nâng trần giá click cho "Tối đa hoá lượt click" bị chặn xếp hạng
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { makeFixes } = await import('../src/fixes.js');

const DAY = 86_400_000;
const vn = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);

function setup({ maxCpa = 200_000, budgetLost = 0.02, ceiling = 8_000_000_000 } = {}) {
  const db = openDb(':memory:');
  const now = Date.now();
  const m = new Map(), settings = { get: (k) => m.get(k) ?? null, set: (o) => { for (const [k, v] of Object.entries(o)) m.set(k, String(v)); } };
  const log = [], ceil = new Map([['1', ceiling], ['2', 5_000_000_000]]);
  const api = {
    setKeywordStatus: async (ag, cr, st) => { log.push(['kw', ag, cr, st]); return { ok: true }; },
    getCpcCeiling: async (id) => ({ name: 'C' + id, bidding: 'TARGET_SPEND', micros: ceil.get(String(id)) || 0 }),
    setCpcCeiling: async (id, v) => { log.push(['cpc', String(id), Math.round(v)]); ceil.set(String(id), Math.round(v)); return { ok: true }; },
  };
  const drops = [
    { campaign_id: '1', ad_group_id: '11', criterion_id: '501', keyword: 'niềng răng trả góp', match_type: 'BROAD', qs: 3, old_qs: 7, why: ['Trang đích: Trung bình → Dưới trung bình'], clicks: 20, cost: 500_000, conversions: 0 },
    { campaign_id: '1', ad_group_id: '11', criterion_id: '502', keyword: 'niềng răng mắc cài', match_type: 'PHRASE', qs: 5, old_qs: 8, why: [], clicks: 10, cost: 300_000, conversions: 0 },
    { campaign_id: '1', ad_group_id: '11', criterion_id: '503', keyword: 'niềng răng giá', match_type: 'PHRASE', qs: 4, old_qs: 7, why: [], clicks: 10, cost: 300_000, conversions: 2 },
    { campaign_id: '1', ad_group_id: '11', criterion_id: '504', keyword: 'niềng răng invisalign', match_type: 'PHRASE', qs: 2, old_qs: 6, why: [], clicks: 10, cost: 300_000, conversions: 0 },
  ];
  const adsplus = { qsDrops: () => drops };
  const setupMod = { calc: () => ({ maxCpa }) };
  settings.set({ 'setup.audit': JSON.stringify({ campaigns: [
    { id: '1', name: 'Niềng răng', bidding: 'TARGET_SPEND' }, { id: '2', name: 'Implant', bidding: 'TARGET_SPEND' }, { id: '3', name: 'Tẩy trắng', bidding: 'MAXIMIZE_CONVERSIONS' }] }) });
  for (let i = 1; i <= 14; i++) {
    const d = vn(now - i * DAY);
    // 1: mất 45% do xếp hạng, CPA 100k → nâng; 2: mất 40% nhưng CPA 190k (sát mức) → không; 3: không phải TARGET_SPEND
    for (const [cid, lr] of [['1', 0.45], ['2', 0.4], ['3', 0.6]]) db.prepare('INSERT INTO ads_is_daily (date, campaign_id, impressions, search_is, rank_lost, budget_lost) VALUES (?,?,?,?,?,?)').run(d, cid, 100, 0.5, lr, budgetLost);
    for (const [cid, cost, conv] of [['1', 100_000, 1], ['2', 190_000, 1], ['3', 50_000, 1]])
      db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, status, impressions, clicks, cost, conversions, conv_value, invalid_clicks, budget) VALUES (?,?,?,'SEARCH','ENABLED',100,10,?,?,0,0,500000)").run(d, cid, 'C' + cid, cost, conv);
  }
  db.prepare("INSERT INTO gclid_map (gclid, date, campaign_id, campaign_name, ad_group_name, keyword, match_type) VALUES ('G1', ?, '1', 'Niềng răng', 'Nhóm 1', 'niềng răng invisalign', 'PHRASE')").run(vn(now));
  db.prepare("INSERT INTO leads (phone, gclid, status, quality, created_at) VALUES ('0912345678', 'G1', 'new', 'ok', ?)").run(now);
  const fixes = makeFixes({ db, settings, adsplus, setup: setupMod, api, isApi: () => true });
  return { db, fixes, log, now, ceil };
}

test('qs_drop: chỉ dừng từ khóa điểm ≤ 4, không chuyển đổi, không có khách thật; hoàn tác bật lại', async () => {
  const { fixes, log } = setup();
  assert.ok(fixes.has('qs_drop'));
  const p = fixes.preview('qs_drop');
  assert.deepEqual(p.items.map((x) => x.text), ['niềng răng trả góp (broad)']);
  assert.match(p.items[0].sub, /Điểm 7 → 3/);
  const r = await fixes.apply('qs_drop', null, 'Sếp');
  assert.match(r.message, /1\/1/);
  assert.deepEqual(log.at(-1), ['kw', '11', '501', 'PAUSED']);
  await fixes.undo(r.id);
  assert.deepEqual(log.at(-1), ['kw', '11', '501', 'ENABLED']);
});

test('cpc_cap: việc mới + nâng trần 20% cho chiến dịch bị chặn xếp hạng mà CPA tốt; hoàn tác trả về mức cũ', async () => {
  const { fixes, log, now, ceil } = setup();
  const t = fixes.todo(now).find((x) => x.key === 'cpc_cap');
  assert.ok(t, 'có việc cpc_cap'); assert.equal(t.n, 1); assert.match(t.detail, /45%/);
  assert.equal(fixes.decorate(t).fix.label, 'Nâng trần giá click 20%');
  const p = fixes.preview('cpc_cap');
  assert.deepEqual(p.items.map((x) => x.id), ['1'], 'Implant sát mức chịu được, Tẩy trắng không phải TARGET_SPEND');
  const r = await fixes.apply('cpc_cap', null);
  assert.deepEqual(log.at(-1), ['cpc', '1', 9_600_000_000]);
  await fixes.undo(r.id);
  assert.deepEqual(log.at(-1), ['cpc', '1', 8_000_000_000]);
  assert.equal(ceil.get('1'), 8_000_000_000);
});

test('cpc_cap: thiếu ngân sách thì không gợi ý nâng giá; chưa đặt trần thì bỏ qua', async () => {
  assert.deepEqual(setup({ budgetLost: 0.3 }).fixes.cpcCapped(), []);
  const { fixes, log } = setup({ ceiling: 0 });
  const r = await fixes.apply('cpc_cap', null);
  assert.equal(r.ok, false); assert.match(r.message, /chưa đặt trần/);
  assert.equal(log.length, 0);
});

test('qs_drop: tạm dừng từ khóa chỉ bỏ dòng ngày mới nhất, giữ lịch sử điểm chất lượng các ngày trước', async () => {
  const { db, fixes, now } = setup();
  db.exec(`CREATE TABLE IF NOT EXISTS qs_daily (date TEXT, campaign_id TEXT, campaign_name TEXT, ad_group_id TEXT, ad_group_name TEXT, criterion_id TEXT,
      keyword TEXT, match_type TEXT, qs INTEGER, ctr INTEGER, rel INTEGER, lp INTEGER, impressions INTEGER, clicks INTEGER, cost REAL, conversions REAL,
      PRIMARY KEY (date, ad_group_id, criterion_id))`);
  for (let i = 1; i <= 3; i++) db.prepare("INSERT INTO qs_daily (date, campaign_id, ad_group_id, criterion_id, keyword, qs) VALUES (?, '1', '11', '501', 'niềng răng trả góp', ?)").run(vn(now - i * DAY), i === 1 ? 3 : 7);
  await fixes.apply('qs_drop', null, 'Sếp');
  const left = db.prepare("SELECT date FROM qs_daily WHERE criterion_id = '501' ORDER BY date").all().map((r) => r.date);
  assert.deepEqual(left, [vn(now - 3 * DAY), vn(now - 2 * DAY)]);
});
