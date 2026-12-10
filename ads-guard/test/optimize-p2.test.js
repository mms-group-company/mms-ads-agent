// Bước 6: mô phỏng tác động bằng tiền, duyệt 2 cấp cho thay đổi lớn, tự hoàn tác, học ngưỡng click ảo, attribution + cohort
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { makeRules } = await import('../src/rules.js');
const { fraudLearn } = await import('../src/fraudlearn.js');
const { makeBusiness } = await import('../src/business.js');

const DAY = 86400_000;
const vnDate = (ms = Date.now()) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const mapSettings = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (o) => { for (const [k, v] of Object.entries(o)) v === null ? m.delete(k) : m.set(k, String(v)); } }; };
const ads = (db, date, id, { cost = 0, conv = 0, budget = 0, clicks = 0 } = {}) =>
  db.prepare('INSERT OR REPLACE INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(date, id, `Chiến dịch ${id}`, 'SEARCH', 'ENABLED', clicks * 20, clicks, cost, conv, 0, 0, budget);
const script = { status: () => ({ connected: true, version: 7 }) };
const row = (db, id) => { const a = db.prepare('SELECT * FROM rule_actions WHERE id = ?').get(id); return { ...a, impact: a.impact && JSON.parse(a.impact) }; };

function setup() {
  const db = openDb(':memory:'), settings = mapSettings(), now = Date.now();
  // 10 ngày: C1 tiêu 1 triệu/ngày, 10 chuyển đổi/ngày (CPA 100k), C2 nhỏ 100k/ngày
  for (let d = 1; d <= 10; d++) { ads(db, vnDate(now - d * DAY), 'C1', { cost: 1_000_000, conv: 10, budget: 1_000_000 }); ads(db, vnDate(now - d * DAY), 'C2', { cost: 100_000, conv: 1, budget: 200_000 }); }
  return { db, settings, now, rules: makeRules({ db, settings, adsScript: script }) };
}

test('Mô phỏng: đề xuất tăng ngân sách / tạm dừng kèm tác động dự kiến bằng tiền', () => {
  const { db, settings, now, rules } = setup();
  settings.set({ biz: JSON.stringify({ margin: 50 }) });
  // doanh thu chốt từ C1: 10 đơn × 2 triệu trong 14 ngày
  db.prepare("INSERT INTO gclid_map (gclid, date, campaign_id, campaign_name) VALUES ('g1', ?, 'C1', 'Chiến dịch C1')").run(vnDate(now - 3 * DAY));
  for (let i = 0; i < 10; i++) db.prepare("INSERT INTO leads (gclid, created_at, status, value) VALUES ('g1', ?, 'won', 2000000)").run(now - 3 * DAY);
  const up = rules.suggest({ rule: 'scale', kind: 'budget', campaign_id: 'C1', campaign_name: 'Chiến dịch C1', params: { amount: 1_200_000, from: 1_000_000 }, reason: 'Lãi tốt', dedupe: 'up' }, now);
  const a = row(db, up);
  assert.equal(a.impact.cost, 180000);                  // 90% phần tăng thêm
  assert.equal(a.impact.conv, 1.4);                     // 180k / (100k × 1,25)
  assert.equal(a.impact.revenue, Math.round(180000 / 125000 * 200000));
  assert.match(a.reason, /📊 Dự kiến mỗi ngày: chi phí \+180\.000 ₫/);
  assert.match(a.reason, /lãi gộp/);
  const p = row(db, rules.suggest({ rule: 'cpa', kind: 'pause', campaign_id: 'C2', campaign_name: 'Chiến dịch C2', reason: 'CPA cao', dedupe: 'p' }, now));
  assert.equal(p.impact.cost, -100000);
  assert.equal(p.impact.conv, -1);
  assert.equal(p.need2, 0);                              // chưa bật duyệt 2 cấp
  // Mô phỏng tay
  const w = rules.whatIf({ kind: 'budget', campaign_id: 'C2', amount: 400000 }, now);
  assert.equal(w.params.from, 200000);
  assert.equal(w.impact.cost, 180000);
  assert.throws(() => rules.whatIf({ kind: 'budget', campaign_id: 'X', amount: 1 }, now), /Không tìm thấy/);
});

test('Duyệt 2 cấp: thay đổi lớn cần 2 người khác nhau; vùng bảo vệ luôn là thay đổi lớn', async () => {
  const { db, settings, now, rules } = setup();
  rules.saveConfig({ guard: { stop: false, maxPerDay: 5, maxBudgetUp: 30, protect: 'C2', twoStep: true, bigShare: 50, bigAmount: 0 } });
  const big = rules.suggest({ rule: 'cpa', kind: 'pause', campaign_id: 'C1', campaign_name: 'Chiến dịch C1', reason: 'CPA cao', dedupe: 'b1' }, now);
  assert.equal(row(db, big).need2, 1);                   // C1 chiếm ~91% chi phí
  assert.match(row(db, big).reason, /cần 2 người khác nhau duyệt/);
  let r = await rules.decide(big, 'approve', now, 'An');
  assert.equal(r.status, 'pending'); assert.equal(r.step, 1);
  r = await rules.decide(big, 'approve', now, 'An');
  assert.equal(r.ok, false); assert.match(r.message, /người KHÁC/);
  r = await rules.decide(big, 'approve', now, '');
  assert.equal(r.ok, false);
  r = await rules.decide(big, 'approve', now, 'Bình');
  assert.equal(r.status, 'approved');
  assert.equal(row(db, big).decided_by, 'An + Bình');
  // Chiến dịch nhỏ trong vùng bảo vệ vẫn cần 2 người
  const prot = rules.suggest({ rule: 'cpa', kind: 'pause', campaign_id: 'C2', campaign_name: 'Chiến dịch C2', reason: 'x', dedupe: 'b2' }, now);
  assert.equal(row(db, prot).need2, 1);
  assert.match(row(db, prot).reason, /vùng bảo vệ/);
  // Tăng ngân sách nhỏ: 1 người duyệt là đủ
  const small = rules.suggest({ rule: 'scale', kind: 'budget', campaign_id: 'C1', campaign_name: 'Chiến dịch C1', params: { amount: 1_100_000, from: 1_000_000 }, reason: 'x', dedupe: 'b3' }, now);
  assert.equal(row(db, small).need2, 0);
  assert.equal((await rules.decide(small, 'approve', now, 'An')).status, 'approved');
  // Từ chối 1 lần là xong
  const big2 = rules.suggest({ rule: 'scale', kind: 'budget', campaign_id: 'C1', campaign_name: 'Chiến dịch C1', params: { amount: 2_000_000, from: 1_000_000 }, reason: 'x', dedupe: 'b4' }, now);
  assert.equal(row(db, big2).need2, 1);                  // +1 triệu ≥ 50% tổng ngân sách 1,2 triệu
  assert.equal((await rules.decide(big2, 'reject', now, 'An')).status, 'rejected');
});

test('Tự hoàn tác: tăng ngân sách xong CPA xấu đi → trả về ngân sách cũ (1 lần)', async () => {
  const db = openDb(':memory:'), settings = mapSettings(), now = Date.now();
  const rules = makeRules({ db, settings, adsScript: script });
  for (let d = 6; d <= 12; d++) ads(db, vnDate(now - d * DAY), 'C1', { cost: 1_000_000, conv: 10, budget: 1_000_000 });
  ads(db, vnDate(now - 5 * DAY), 'C1', { cost: 1_200_000, conv: 9, budget: 1_500_000 });
  for (let d = 1; d <= 4; d++) ads(db, vnDate(now - d * DAY), 'C1', { cost: 1_500_000, conv: 8, budget: 1_500_000 }); // CPA 187,5k (+87%)
  const id = Number(db.prepare(`INSERT INTO rule_actions (rule, kind, campaign_id, campaign_name, params, reason, dedupe, status, auto, created_at, done_at)
    VALUES ('scale','budget','C1','Chiến dịch C1',?, 'tăng', 'scale|C1', 'done', 1, ?, ?)`).run(JSON.stringify({ amount: 1_500_000, from: 1_000_000 }), now - 5 * DAY, now - 5 * DAY).lastInsertRowid);
  rules.saveConfig({ rollback: { mode: 'auto', days: 3, worse: 30 }, cpa: { mode: 'off', days: 7, maxCpa: 0, factor: 2 }, scale: { mode: 'off', days: 30, minRoas: 3, step: 20, maxBudget: 0 }, overspend: { mode: 'off', pct: 150, accountCap: 0 } });
  await rules.tick(now);
  const undo = db.prepare("SELECT * FROM rule_actions WHERE rule = 'rollback'").all();
  assert.equal(undo.length, 1);
  assert.deepEqual(JSON.parse(undo[0].params), { amount: 1_000_000, from: 1_500_000, undo: id });
  assert.equal(undo[0].status, 'approved');              // chế độ tự động → vào hàng chờ thực hiện
  assert.match(undo[0].reason, /CPA 3 ngày sau khi tăng ngân sách tăng từ 100\.000 ₫ lên 187\.500 ₫/);
  assert.equal(JSON.parse(db.prepare('SELECT review FROM rule_actions WHERE id = ?').get(id).review).verdict, 'worse');
  await rules.tick(now + 3600_000);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM rule_actions WHERE rule = 'rollback'").get().n, 1);
  // Ngân sách bị đổi tay sau đó → không hoàn tác
  const db2 = openDb(':memory:'), r2 = makeRules({ db: db2, settings: mapSettings(), adsScript: script });
  for (let d = 6; d <= 12; d++) ads(db2, vnDate(now - d * DAY), 'C1', { cost: 1_000_000, conv: 10, budget: 1_000_000 });
  for (let d = 1; d <= 4; d++) ads(db2, vnDate(now - d * DAY), 'C1', { cost: 1_500_000, conv: 8, budget: d === 1 ? 3_000_000 : 1_500_000 });
  db2.prepare(`INSERT INTO rule_actions (rule, kind, campaign_id, campaign_name, params, reason, dedupe, status, auto, created_at, done_at)
    VALUES ('scale','budget','C1','C1',?, 'tăng', 'scale|C1', 'done', 1, ?, ?)`).run(JSON.stringify({ amount: 1_500_000, from: 1_000_000 }), now - 5 * DAY, now - 5 * DAY);
  await r2.tick(now);
  assert.equal(db2.prepare("SELECT COUNT(*) n FROM rule_actions WHERE rule = 'rollback'").get().n, 0);
});

test('Học ngưỡng click ảo: gợi ý hạ ngưỡng khi điểm trung bình cũng không ra khách, nâng khi đang bắt nhầm khách thật', () => {
  const build = (groups) => {
    const db = openDb(':memory:'), now = Date.now(); let k = 0;
    for (const [score, n, leads] of groups) for (let i = 0; i < n; i++) {
      const sid = `s${k++}`;
      db.prepare('INSERT INTO sessions (id, started_at, gclid, fraud_score) VALUES (?,?,?,?)').run(sid, now - DAY, 'g' + sid, score);
      if (i < leads) db.prepare("INSERT INTO leads (session_id, created_at, status) VALUES (?, ?, ?)").run(sid, now - DAY, i === 0 && score >= 60 ? 'won' : 'new');
    }
    return db;
  };
  let r = fraudLearn(build([[10, 100, 10], [45, 50, 0], [55, 50, 0], [65, 50, 0], [85, 40, 0]]), 60);
  assert.equal(r.verdict, 'can_lower'); assert.equal(r.suggested, 40);
  assert.match(r.notes[0], /hạ ngưỡng xuống 40/);
  r = fraudLearn(build([[10, 100, 10], [45, 40, 4], [65, 50, 5], [75, 50, 0], [85, 40, 0]]), 60);
  assert.equal(r.verdict, 'too_strict'); assert.equal(r.suggested, 70);
  assert.equal(r.falsePositiveWon, 1);
  r = fraudLearn(build([[10, 100, 10], [45, 40, 0], [55, 40, 0], [65, 50, 0]]), 60);
  assert.equal(r.verdict, 'can_lower');
  r = fraudLearn(build([[10, 100, 10], [45, 40, 3], [55, 40, 0], [65, 50, 0]]), 50);
  assert.equal(r.verdict, 'ok'); assert.equal(r.suggested, 50);
  assert.equal(fraudLearn(build([[10, 5, 1]]), 60).verdict, 'insufficient');
});

test('Attribution theo chiến dịch + cohort hoàn vốn', () => {
  const db = openDb(':memory:'), settings = mapSettings(), now = Date.now();
  settings.set({ biz: JSON.stringify({ margin: 50 }) });
  const biz = makeBusiness({ db, settings });
  const day = vnDate(now - DAY);
  ads(db, day, 'C1', { cost: 2_000_000, clicks: 100, budget: 2_000_000 });
  ads(db, day, 'C2', { cost: 500_000, clicks: 40, budget: 500_000 });
  db.prepare("INSERT INTO gclid_map (gclid, date, campaign_id, campaign_name) VALUES ('ga', ?, 'C1', 'Chiến dịch C1'), ('gb', ?, 'C1', 'Chiến dịch C1')").run(day, day);
  for (const [sid, g] of [['s1', 'ga'], ['s2', 'gb'], ['s3', 'ga']]) db.prepare('INSERT INTO sessions (id, started_at, gclid, fraud_score) VALUES (?,?,?,0)').run(sid, now - DAY, g);
  db.prepare("INSERT INTO leads (session_id, gclid, created_at, status, value, won_at) VALUES ('s1','ga',?, 'won', 3000000, ?), ('s2','gb',?, 'new', 0, NULL)").run(now - DAY, now - DAY / 2, now - DAY);
  db.prepare("INSERT INTO leads (gclid, created_at, status) VALUES ('khong-co', ?, 'new')").run(now - DAY);
  const since = Date.parse(vnDate(now - 7 * DAY) + 'T00:00:00+07:00');
  const f = biz.funnel({ from: vnDate(now - 7 * DAY), to: vnDate(now), since, until: now, days: 8 });
  const c1 = f.campaigns.find((x) => x.id === 'C1');
  assert.deepEqual([c1.clicks, c1.sessions, c1.leads, c1.won, c1.revenue], [100, 3, 2, 1, 3_000_000]);
  assert.equal(c1.roas, 1.5); assert.equal(c1.profit, -500_000); assert.equal(c1.cpl, 1_000_000);
  assert.equal(f.unattributed, 1);
  assert.equal(f.total.cost, 2_500_000);
  const co = biz.cohorts(now);
  const last = co.months.at(-1);
  assert.equal(co.months.length, 6);
  if (vnDate(now).slice(0, 7) === day.slice(0, 7) && vnDate(now - DAY / 2).slice(0, 7) === day.slice(0, 7)) {
    assert.equal(last.revenue[0], 3_000_000);
    assert.equal(last.cumGross[0], 1_500_000);
    assert.equal(last.payback, null);                    // lãi gộp 1,5 triệu < chi 2,5 triệu
  }
});
