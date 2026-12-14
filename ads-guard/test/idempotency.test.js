// Chống ghi trùng (chuyển đổi, webhook Zalo / tổng đài, lệnh Google Ads) + nhật ký trước/sau khi đổi ngân sách / trạng thái chiến dịch
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
process.env.ENV_FILE = '/nonexistent';
process.env.EXPECTED_TIMEZONES = 'Asia/Ho_Chi_Minh';
const { openDb } = await import('../src/db.js');
const { config, tenantStore, rootConfig } = await import('../src/config.js');
const { makeCollector } = await import('../src/collector.js');
const { makeLeads } = await import('../src/leads.js');
const { makeConvCheck } = await import('../src/convcheck.js');
const { makeCalls } = await import('../src/calls.js');
const { makeSettings } = await import('../src/settings.js');
const { makeRules } = await import('../src/rules.js');
const { makeAdsChangeLog, withActor } = await import('../src/adschange.js');
const g = await import('../src/google.js');

const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1';
const MIN = 60_000;
const mapSettings = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (o) => { for (const [k, v] of Object.entries(o)) v === null ? m.delete(k) : m.set(k, String(v)); } }; };

test('Chuyển đổi: cùng mã sự kiện chỉ ghi 1 lần (gửi lại, tải lại trang cảm ơn có mã đơn)', () => {
  const db = openDb(':memory:');
  const c = makeCollector(db);
  const t0 = Date.now() - 3600_000, ctx = { ip: '203.0.113.1', userAgent: UA };
  c.handle({ type: 'pv', sid: 's1', pid: 'p1', vid: 'v1', url: 'https://x.vn/' }, ctx, t0);
  const conv = (sid, eid, at) => c.handle({ type: 'conv', sid, vid: 'v1', name: 'form_submit', eid }, ctx, at);
  assert.equal(conv('s1', 'abc123', t0 + 1000).duplicate, undefined);
  assert.equal(conv('s1', 'abc123', t0 + 2000).duplicate, true);
  // Mã đơn do website truyền: phiên khác (tải lại trang hôm sau) vẫn không tính trùng
  conv('s1', 'o:DH-77', t0 + 3000);
  c.handle({ type: 'pv', sid: 's2', pid: 'p2', vid: 'v1', url: 'https://x.vn/cam-on' }, ctx, t0 + 86400_000);
  assert.equal(conv('s2', 'o:DH-77', t0 + 86400_000 + 1000).duplicate, true);
  // Không có mã (t.js cũ) → ghi như trước
  conv('s1', undefined, t0 + 6000); conv('s1', undefined, t0 + 12000);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM conversions').get().n, 4);
});

test('Webhook Zalo: cùng msg_id chỉ xử lý 1 lần; tin đã ký nhưng quá cũ (gửi lại) bị bỏ', () => {
  const db = openDb(':memory:'), settings = mapSettings();
  const cc = makeConvCheck({ db, settings, leads: makeLeads(db), telegram: { enabled: () => false, send: async () => {} }, dashUrl: () => '' });
  const now = Date.now();
  const z = Number(db.prepare("INSERT INTO conversions (session_id, ip, name, created_at, suspicious) VALUES ('z', '1.1.1.1', 'zalo_click', ?, 0)").run(now - 2 * MIN).lastInsertRowid);
  const body = { event_name: 'user_send_text', sender: { id: 'u1' }, message: { msg_id: 'M1' }, timestamp: String(now) };
  assert.equal(cc.zaloWebhook(body, {}, now).matched, z);
  assert.equal(cc.zaloWebhook(body, {}, now + 1000).duplicate, true);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM zalo_msgs').get().n, 1);

  settings.set({ 'zaloHook.oaSecret': 'bimat' });
  const old = { app_id: 'A', event_name: 'user_send_text', sender: { id: 'u9' }, message: { msg_id: 'M2' }, timestamp: String(now - 3 * 3600_000) };
  const raw = JSON.stringify(old), mac = crypto.createHash('sha256').update('A' + raw + old.timestamp + 'bimat').digest('hex');
  assert.match(cc.zaloWebhook(old, { raw, signature: 'mac=' + mac }, now).ignored, /quá cũ/);
});

test('Webhook tổng đài: không có mã cuộc gọi, gửi lại 2 lần → 1 cuộc gọi, 1 lead', () => {
  const db = openDb(':memory:'), settings = mapSettings();
  const calls = makeCalls({ db, settings, leads: makeLeads(db) });
  const ev = { caller: '0912345678', called: '0281234567', start_time: String(Date.now() - 5 * MIN), duration: 75 };
  calls.webhook(ev); const r2 = calls.webhook(ev);
  assert.equal(r2.duplicate, true);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM calls').get().n, 1);
});

test('Lệnh Google Ads đã duyệt: 2 nơi cùng chạy chỉ thực hiện 1 lần; Script nhận lệnh 1 lần và có nhật ký trước / sau', async () => {
  const db = openDb(':memory:'), settings = makeSettings(db);
  const rules = makeRules({ db, settings, adsScript: { status: () => ({ connected: true, version: 7 }) } });
  const ins = (kind, params = {}) => Number(db.prepare(`INSERT INTO rule_actions (rule, kind, campaign_id, campaign_name, params, reason, dedupe, status, auto, created_at, decided_at, decided_by)
    VALUES ('budget', ?, '111', 'Search A', ?, 'Hết ngân sách sớm', ?, 'approved', 0, ?, ?, 'Chị Lan')`).run(kind, JSON.stringify(params), kind + Math.random(), Date.now(), Date.now()).lastInsertRowid);
  const id = ins('budget', { amount: 600000 });
  const t = Date.now();
  const first = rules.scriptQueue({ now: t });
  assert.deepEqual(first.map((a) => a.id), [id]);
  assert.deepEqual(rules.scriptQueue({ now: t + 30 * MIN }), [], 'đang giao cho Script → không giao lần 2');
  let log = db.prepare('SELECT * FROM ads_change_log').all();
  assert.equal(log.length, 1);
  assert.equal(log[0].status, 'pending'); assert.equal(log[0].via, 'script'); assert.equal(log[0].by, 'Chị Lan');
  assert.deepEqual(JSON.parse(log[0].after), { amount: 600000 });
  // Script không báo kết quả → 2 giờ sau giao lại, dòng nhật ký cũ đóng là lỗi
  assert.equal(rules.scriptQueue({ now: t + 2 * 3600_000 + 1 }).length, 1);
  rules.markResult(id, true, 'Đã đổi ngân sách', t + 2 * 3600_000 + 5);
  log = db.prepare('SELECT status FROM ads_change_log ORDER BY id').all().map((r) => r.status);
  assert.deepEqual(log, ['failed', 'done']);
  // Script bản cũ không làm được lệnh này → không giữ chỗ
  const id2 = ins('add_rsa');
  assert.deepEqual(rules.scriptQueue({ now: t, filter: (a) => a.kind !== 'add_rsa' }).map((a) => a.id), []);
  assert.deepEqual(rules.scriptQueue({ now: t }).map((a) => a.id), [id2]);
});

// Google Ads API giả: đọc trạng thái / ngân sách hiện tại, ghi nhận lệnh đổi
function mockAds({ status = 'ENABLED', amount = 500000, fail = false } = {}) {
  const muts = [];
  globalThis.fetch = async (url, opts = {}) => {
    url = String(url);
    if (url.includes('oauth2')) return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }));
    if (url.includes('searchStream')) return new Response(JSON.stringify([{ results: [{ campaign: { name: 'Search A', status }, campaignBudget: { resourceName: 'customers/1/campaignBudgets/9', amountMicros: String(amount * 1e6), explicitlyShared: false } }] }]));
    muts.push({ url, body: JSON.parse(opts.body) });
    if (fail) return new Response(JSON.stringify({ error: { code: 400, message: 'bad' } }), { status: 400 });
    return new Response('{}');
  };
  return muts;
}

test('Đổi ngân sách / trạng thái qua API: ghi nhật ký trước (giá trị cũ → mới, ai) và sau (thành công / lỗi); không đổi thì không gửi', async () => {
  g._setRetryDelays([]); g.resetTokenCache();
  const db = openDb(':memory:');
  const store = { config: rootConfig, changeLog: makeAdsChangeLog(db) };
  Object.assign(config.google, { clientId: 'c', clientSecret: 's', refreshToken: 'r' });
  Object.assign(config.ads, { customerId: '1', loginCustomerId: '', developerToken: 'd', apiVersion: 'v21' });
  const run = (fn) => tenantStore.run(store, fn);

  let muts = mockAds({ amount: 500000 });
  await run(() => withActor({ by: 'Anh Minh', reason: 'Tăng ngân sách', ref: 'test:1' }, () => g.setCampaignBudget('111', 700000)));
  assert.equal(muts.length, 1);
  let row = store.changeLog.list()[0];
  assert.equal(row.kind, 'budget'); assert.equal(row.status, 'done'); assert.equal(row.by, 'Anh Minh');
  assert.deepEqual(row.before, { amount: 500000 }); assert.deepEqual(row.after, { amount: 700000 });

  muts = mockAds({ amount: 700000 });
  const same = await run(() => g.setCampaignBudget('111', 700000));
  assert.equal(same.unchanged, true); assert.equal(muts.length, 0, 'đã đúng ngân sách → không gửi lại');

  muts = mockAds({ status: 'ENABLED', fail: true });
  await assert.rejects(run(() => g.setCampaignStatus('111', 'PAUSED')));
  row = store.changeLog.list()[0];
  assert.equal(row.kind, 'status'); assert.equal(row.status, 'failed');
  assert.deepEqual(row.before, { status: 'ENABLED' }); assert.deepEqual(row.after, { status: 'PAUSED' });

  muts = mockAds({ status: 'PAUSED' });
  assert.equal((await run(() => g.setCampaignStatus('111', 'PAUSED'))).unchanged, true);
  assert.equal(muts.length, 0);
  assert.equal(store.changeLog.list().length, 2);
});
