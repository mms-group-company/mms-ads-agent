// Hồi quy cho hotfix sau PR #121 (bộ điều phối hạn mức Google Ads):
//  H1 khoá hạn mức theo DỰ ÁN GOOGLE CLOUD (không theo developer token)   H2 cửa sổ TRƯỢT 24 giờ (không reset 0h PT)
//  H3 baseline (số đã dùng nhập tay) theo cửa sổ 24 giờ                   H4 chuyển sổ v1 → v2 + kế thừa sổ developer token cũ
//  H5 độ bền SQLite (marker khác ngày, file bị xoá / thay khi chạy, WAL)   H6 trạng thái đồng bộ "tạm hoãn" ≠ lỗi
//  H7 hàng chờ chuyển đổi P0 (chạy trước, vòng riêng, không bị P2/P3 làm hoãn)   H8 429 "daily" không gợi ý → không chờ tới 0h PT
// Đồng hồ giả, sổ cái tạm, fetch giả lập — không gọi mạng / Google Ads thật.
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.ENV_FILE = '/nonexistent';
const Q = await import('../src/adsquota.js');
const { config } = await import('../src/config.js');
const g = await import('../src/google.js');
const { openDb } = await import('../src/db.js');
const S = await import('../src/sync.js');
const { dataHealth } = await import('../src/datahealth.js');

const H = 3600_000;
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'adsq-hf-')), 'ads-quota.db');
const CLIENT_A = '123456789012-aaaa.apps.googleusercontent.com';
const CLIENT_A2 = '123456789012-bbbb.apps.googleusercontent.com'; // client khác, CÙNG dự án GCP
const CLIENT_B = '987654321098-cccc.apps.googleusercontent.com';
const GP = Q.quotaKeyOf({ clientId: CLIENT_A, devToken: 'DEV' });
const pol = (over = {}) => ({ ...Q.loadPolicy({ ADS_QUOTA_MODE: 'strict', GOOGLE_ADS_DAILY_LIMIT: '125', ADS_QUOTA_ACCOUNT_CAPS: '0', ADS_QUOTA_BUCKETS: 'P0:20,P1:0,P2:80,P3:0' }),
  maxInflightToken: Infinity, maxInflightCid: Infinity, spacingTokenMs: 0, spacingCidMs: 0, ...over });
function mk({ policy = pol(), t0 = Date.parse('2026-12-16T10:00:00Z'), trust = true, file = null } = {}) {
  const clock = { t: t0 };
  const store = Q.openQuotaStore(file ? { file, now: () => clock.t } : { memory: true, now: () => clock.t });
  const gv = Q.createGovernor({ store, policy, now: () => clock.t, trustNewTokens: trust, random: () => 0.5, log: { error() {} } });
  return { g: gv, clock, store, db: store.db };
}
const R = (o = {}) => ({ tokenKey: GP, cid: '111', tenant: 0, bucket: 'P2', kind: 'campaign', op: 'read', ops: 1, ...o });
const take = (gv, n, o) => { for (let i = 0; i < n; i++) { const d = gv.admitSync(R(o)); assert.ok(d.ok, `lệnh ${i + 1}: ${d.reasonCode || d.waitKind}`); gv.complete(d.lease, { outcome: 'success' }); } };

test('H1 — khoá hạn mức = dự án Google Cloud: nhiều developer token / OAuth client cùng dự án dùng CHUNG 1 sổ; dự án khác sổ riêng; không lộ số dự án', () => {
  assert.equal(Q.gcpProjectOf(CLIENT_A), '123456789012');
  assert.equal(Q.gcpProjectOf('c'), null);
  assert.equal(Q.quotaKeyOf({ clientId: CLIENT_A, devToken: 'DEV-1' }), Q.quotaKeyOf({ clientId: CLIENT_A, devToken: 'DEV-2' }), 'đổi developer token không tạo thêm hạn mức');
  assert.equal(Q.quotaKeyOf({ clientId: CLIENT_A }), Q.quotaKeyOf({ clientId: CLIENT_A2 }), '2 OAuth client cùng dự án → chung hạn mức');
  assert.notEqual(Q.quotaKeyOf({ clientId: CLIENT_A }), Q.quotaKeyOf({ clientId: CLIENT_B }));
  assert.match(GP, /^gp_[0-9a-f]{24}$/); assert.ok(!GP.includes('123456789012'), 'không lưu số dự án thô');
  assert.equal(Q.quotaScopeOf(GP), 'gcp_project');
  assert.match(Q.quotaKeyOf({ clientId: 'khong-chuan' }), /^gc_/, 'client ID lạ → theo OAuth client');
  assert.equal(Q.quotaKeyOf({ devToken: 'DEV' }), Q.tokenKeyOf('DEV'), 'chưa có OAuth → như cũ (developer token)');
  // Hai developer token cùng dự án GCP: tổng chung bị chặn ở 100 (= 125 × 0,8)
  const { g: gv } = mk();
  take(gv, 60, { tokenKey: Q.quotaKeyOf({ clientId: CLIENT_A, devToken: 'X' }) });
  take(gv, 20, { tokenKey: Q.quotaKeyOf({ clientId: CLIENT_A2, devToken: 'Y' }) });
  assert.equal(gv.admitSync(R({ tokenKey: Q.quotaKeyOf({ clientId: CLIENT_A2, devToken: 'Y' }) })).reasonCode, 'BUCKET_CAP');
  assert.ok(gv.admitSync(R({ tokenKey: Q.quotaKeyOf({ clientId: CLIENT_B }) })).ok, 'dự án GCP khác không bị ảnh hưởng');
  assert.equal(gv.status(GP).quotaScope, 'gcp_project');
});

test('H1 — đường gửi (google.js) dùng khoá dự án GCP của OAuth client hiện tại; đổi developer token vẫn chung sổ', async () => {
  const real = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => (String(url).includes('oauth2') ? new Response(JSON.stringify({ access_token: 't', expires_in: 3600 })) : new Response(JSON.stringify([{ results: [] }])));
    g._resetAdsQuota(); g.resetTokenCache();
    Object.assign(config.google, { clientId: CLIENT_A, clientSecret: 's', refreshToken: 'r' });
    Object.assign(config.ads, { customerId: '1234567890', loginCustomerId: '', developerToken: 'DEV-1', apiVersion: 'v21' });
    await g.adsQuery('SELECT campaign.id FROM campaign');
    config.ads.developerToken = 'DEV-2';
    await g.adsQuery('SELECT campaign.name FROM campaign');
    assert.equal(g.adsQuotaKey(), GP);
    const st = g.adsQuotaStatus({ admin: true });
    assert.equal(st.requests, 2, '2 developer token → cùng 1 sổ dự án GCP');
    assert.equal(st.quotaScope, 'gcp_project'); assert.equal(st.window, 'rolling_24h');
  } finally { globalThis.fetch = real; g._resetAdsQuota(); }
});

test('H2 — cửa sổ trượt 24 giờ: hết ngân sách lúc 17:00 VN → 0h PT (15:00 VN hôm sau) KHÔNG mở lại; mở đúng khi lệnh cũ ra khỏi cửa sổ', () => {
  const t0 = Date.parse('2026-12-16T10:00:00Z'); // 17:00 VN, 02:00 PT
  const { g: gv, clock } = mk({ t0 });
  take(gv, 50);
  clock.t = t0 + 3 * H; take(gv, 30);   // P2 = 80 trong cửa sổ
  const d = gv.admitSync(R());
  assert.equal(d.reasonCode, 'BUCKET_CAP');
  assert.equal(d.retryAt, t0 + 60_000 + 24 * H, 'mở lại khi ô phút đầu tiên (50 op) hết 24 giờ — tính bảo thủ +1 phút');
  assert.match(gv.status(GP).nextReleaseAtVn, /^17:01 ngày 17\/12\/2026/);
  clock.t = Q.nextPtMidnight(t0) + 1000; // qua 0h PT
  assert.equal(gv.admitSync(R()).reasonCode, 'BUCKET_CAP', 'Google không reset lúc 0h PT → app cũng không');
  assert.equal(gv.status(GP).usedOps, 80);
  clock.t = t0 + 24 * H + 59_000;
  assert.equal(gv.admitSync(R()).reasonCode, 'BUCKET_CAP', 'chưa đủ 24 giờ + 1 phút');
  clock.t = t0 + 24 * H + 60_000;
  take(gv, 50);
  assert.equal(gv.admitSync(R()).reasonCode, 'BUCKET_CAP', '30 op lúc +3h vẫn còn trong cửa sổ');
  assert.equal(gv.status(GP).usedOps, 80);
  clock.t = t0 + 27 * H + 60_000;
  take(gv, 30);
});

test('H2 — tổng ngân sách (GLOBAL) cũng trượt; giờ thử lại tính theo lượng cần nhả, không phải 0h PT', () => {
  const t0 = Date.parse('2026-12-16T10:00:00Z');
  const { g: gv, clock } = mk({ t0, policy: pol({ buckets: { P0: 100, P1: 0, P2: 100, P3: 0 } }) });
  take(gv, 40); clock.t += H; take(gv, 40); clock.t += H; take(gv, 20);
  const d = gv.admitSync(R({ ops: 30, bucket: 'P0', op: 'write' }));
  assert.equal(d.reasonCode, 'GLOBAL_CAP');
  assert.equal(d.retryAt, t0 + 60_000 + 24 * H, 'nhả 40 op của ô đầu là đủ cho 30 op');
  const e = gv.admitSync(R({ ops: 70, bucket: 'P0', op: 'write' }));
  assert.equal(e.retryAt, t0 + H + 60_000 + 24 * H, 'cần 70 op → phải chờ thêm ô thứ 2');
  assert.equal(gv.admitSync(R({ ops: 101, bucket: 'P0', op: 'write' })).retryAt, clock.t + 24 * H, 'lệnh lớn hơn cả ngân sách → không bao giờ lọt, báo 24 giờ');
});

test('H3 — baseline: nhập số đã dùng trong 24 giờ của dự án GCP; không quá hạn mức Google; bảo thủ (hết hạn sau 24 giờ); có nhật ký', () => {
  const t0 = Date.parse('2026-12-16T10:00:00Z');
  const { g: gv, clock, db } = mk({ t0, trust: false });
  const d = gv.admitSync(R());
  assert.equal(d.reasonCode, 'ONBOARDING'); assert.equal(d.retryAt, t0 + 24 * H);
  assert.throws(() => gv.seedBaseline({ tokenKey: GP, usedOps: 126, actor: 'x' }), /lớn hơn hạn mức Google/);
  assert.throws(() => gv.seedBaseline({ tokenKey: GP, usedOps: 1.5, actor: 'x' }), /số nguyên/);
  assert.throws(() => gv.seedBaseline({ tokenKey: '', usedOps: 1, actor: 'x' }), /khoá hạn mức/);
  const r = gv.seedBaseline({ tokenKey: GP, usedOps: 95, actor: 'Chủ agency', note: 'Cloud Console 16/12 17:00' });
  assert.deepEqual([r.before, r.after, r.window], [0, 95, '24h']);
  assert.equal(r.expiresAt, new Date(t0 + 60_000 + 24 * H).toISOString());
  const st = gv.status(GP);
  assert.equal(st.externalOps, 95); assert.equal(st.usedOps, 95); assert.equal(st.remainingOps, 5);
  take(gv, 5);
  assert.equal(gv.admitSync(R()).reasonCode, 'GLOBAL_CAP', 'số nhập + số app gọi ≤ ngân sách');
  assert.equal(gv.seedBaseline({ tokenKey: GP, usedOps: 50, actor: 'x' }).after, 100, 'nhập số nhỏ hơn không làm giảm');
  clock.t = t0 + 24 * H + 60_000;
  assert.equal(gv.status(GP).usedOps, 0, 'baseline ra khỏi cửa sổ sau 24 giờ');
  assert.ok(gv.admitSync(R()).ok);
  const a = db.prepare("SELECT detail FROM quota_audit WHERE action = 'seed_baseline' ORDER BY id").all().map((x) => JSON.parse(x.detail));
  assert.equal(a.length, 2); assert.equal(a[0].scope, 'gcp_project'); assert.equal(a[0].window, '24h');
});

test('H3 — POST /api/ads-quota/baseline dùng CÙNG khoá với /api/ads-quota (dự án GCP), từ chối số không hợp lệ', () => {
  const src = fs.readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  const route = src.slice(src.indexOf("url.pathname === '/api/ads-quota/baseline'"), src.indexOf("url.pathname === '/api/sync'"));
  assert.match(route, /seedBaseline\(\{ tokenKey: adsQuotaKey\(\)/);
  assert.match(route, /usedOps phải là số nguyên/);
  assert.ok(!/tokenKeyOf\(/.test(src), 'server không còn tự tính khoá theo developer token');
});

test('H4 — sổ v1 (theo ngày PT) nâng lên v2: vé 24 giờ gần nhất + baseline đã nhập chuyển vào cửa sổ; vé cũ hơn không tính', () => {
  const file = tmp();
  const t = Date.now();
  const s1 = Q.openQuotaStore({ file, now: () => t });
  const TK = Q.tokenKeyOf('DEV');
  // Giả lập sổ v1: bỏ bảng v2, hạ phiên bản, ghi vé như bản #121
  s1.db.exec("DROP TABLE quota_window; UPDATE quota_meta SET value = '1' WHERE key = 'schema_version'");
  const ins = s1.db.prepare("INSERT INTO quota_reservation (request_id, token_key, pt_day, customer_key, tenant_key, bucket, acct, kind, op, estimated_ops, lease_until_ms, state, owner, created_at_ms) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  ins.run('a', TK, '2026-12-15', '111', '0', 'P2', '111', 'campaign', 'read', 7, 0, 'done', 'x', t - 2 * H);
  ins.run('b', TK, '2026-12-15', '111', '0', 'P0', 'agency', 'upload', 'write', 3, 0, 'done', 'x', t - 23 * H);
  ins.run('c', TK, '2026-12-14', '111', '0', 'P2', '111', 'campaign', 'read', 50, 0, 'done', 'x', t - 30 * H);
  s1.db.prepare("INSERT INTO quota_token_known (token_key, first_seen_ms, mode, eligible_from_ms, updated_at_ms) VALUES (?,?, 'active', 0, ?)").run(TK, t - 40 * H, t);
  s1.db.prepare("INSERT INTO quota_audit (at_ms, actor, action, detail) VALUES (?, 'owner', 'seed_baseline', ?)").run(t - H, JSON.stringify({ token: Q.shortKey(TK), added: 20 }));
  s1.db.close();
  const s2 = Q.openQuotaStore({ file, now: () => t });
  assert.equal(s2.db.prepare("SELECT value FROM quota_meta WHERE key = 'schema_version'").get().value, String(Q.SCHEMA_VERSION));
  const gv = Q.createGovernor({ store: s2, policy: pol(), now: () => t, log: { error() {} } });
  assert.equal(gv.status(TK).usedOps, 30, '7 + 3 + 20 baseline; vé 30 giờ trước không tính');
  // Kế thừa: lệnh đầu tiên theo khoá dự án GCP mang theo khoá cũ → hoạt động ngay, giữ số đã dùng
  const d = gv.admitSync(R({ legacyKey: TK }));
  assert.ok(d.ok, 'sổ cũ đang active → khoá mới active, không phải chờ 24 giờ');
  assert.equal(gv.status(GP).usedOps, 31);
  assert.equal(s2.db.prepare("SELECT COUNT(*) n FROM quota_audit WHERE action = 'inherit_legacy'").get().n, 1);
  gv.close();
});

test('H4 — kế thừa sổ cũ: cầu dao Google đang ngắt được mang sang; sổ cũ đang chờ (onboarding) → khoá mới chờ đủ 24 giờ', () => {
  const t0 = Date.parse('2026-12-16T10:00:00Z');
  const { g: gv, clock } = mk({ t0, trust: false });
  const OLD = Q.tokenKeyOf('DEV'), OLD2 = Q.tokenKeyOf('DEV2');
  gv.seedBaseline({ tokenKey: OLD, usedOps: 10, actor: 'x' });
  gv.recordBlock({ tokenKey: OLD, untilMs: t0 + 2 * H, reasonCode: 'LONG_RETRY', needsProbe: true });
  const d = gv.admitSync(R({ legacyKey: OLD }));
  assert.equal(d.code, 'ADS_QUOTA', 'Google đang ngắt theo sổ cũ → khoá mới cũng ngắt'); assert.equal(d.retryAt, t0 + 2 * H);
  assert.equal(gv.admitSync(R({ legacyKey: OLD2 })).code, 'ADS_QUOTA', 'đã có sổ mới — không kế thừa lại lần 2');
  // Sổ cũ chưa active (chờ tới 0h PT theo luật cũ) → khoá mới chờ max(hạn cũ, lần đầu + 24 giờ)
  const GP_B = Q.quotaKeyOf({ clientId: CLIENT_B });
  gv.admitSync(R({ tokenKey: OLD2 })); // OLD2 lần đầu thấy lúc t0 → onboarding
  clock.t = t0 + H;
  const e = gv.admitSync(R({ tokenKey: GP_B, legacyKey: OLD2 }));
  assert.equal(e.reasonCode, 'ONBOARDING'); assert.equal(e.retryAt, t0 + 24 * H);
});

test('H5 — khôi phục bản sao lưu cũ SANG NGÀY PT KHÁC (trong 24 giờ) vẫn bị phát hiện; marker ghi bền (không để file tạm)', () => {
  const file = tmp();
  let t = Date.parse('2026-12-16T07:30:00Z'); // 23:30 PT 15/12
  const s = Q.openQuotaStore({ file, now: () => t });
  const gv = Q.createGovernor({ store: s, policy: Q.testPolicy(), trustNewTokens: true, now: () => t });
  for (let i = 0; i < 5; i++) { const d = gv.admitSync(R()); gv.complete(d.lease, { outcome: 'success' }); }
  s.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  fs.copyFileSync(file, file + '.bak');
  t += H; // 00:30 PT 16/12 — ngày PT mới
  for (let i = 0; i < 5; i++) { const d = gv.admitSync(R()); gv.complete(d.lease, { outcome: 'success' }); }
  gv.close();
  assert.ok(!fs.existsSync(`${file}.marker.json.tmp`), 'không còn file tạm');
  const mk2 = JSON.parse(fs.readFileSync(`${file}.marker.json`, 'utf8'));
  assert.equal(mk2.v, 2); assert.equal(mk2.win[GP], 10);
  assert.equal(fs.existsSync(file + '-wal') ? fs.statSync(file + '-wal').size : 0, 0, 'tắt êm → WAL đã gộp vào file chính');
  for (const f of [file + '-wal', file + '-shm']) try { fs.rmSync(f); } catch { /* */ }
  fs.copyFileSync(file + '.bak', file);
  t += 10 * 60_000;
  const s2 = Q.openQuotaStore({ file, now: () => t });
  assert.equal(s2.loss, 'LEDGER_REGRESSED', 'bản #121 chỉ so trong cùng ngày PT → bỏ lọt ca này');
  const g2 = Q.createGovernor({ store: s2, policy: Q.testPolicy(), now: () => t });
  const d = g2.admitSync(R());
  assert.equal(d.reasonCode, 'LEDGER_LOST'); assert.equal(d.retryAt, t + 24 * H, 'chờ hết cửa sổ 24 giờ (không phải 0h PT)');
  g2.close();
  // Marker cũ hơn 24 giờ: không còn ý nghĩa → không báo mất
  const f3 = tmp();
  let t3 = Date.parse('2026-12-16T10:00:00Z');
  const s3 = Q.openQuotaStore({ file: f3, now: () => t3 });
  const g3 = Q.createGovernor({ store: s3, policy: Q.testPolicy(), trustNewTokens: true, now: () => t3 });
  const x = g3.admitSync(R()); g3.complete(x.lease, { outcome: 'success' }); g3.close();
  t3 += 25 * H;
  const s4 = Q.openQuotaStore({ file: f3, now: () => t3 });
  assert.equal(s4.loss, null); s4.db.close();
});

test('H5 — file sổ cái bị xoá / thay khi đang chạy → ngừng gọi Google Ads (không ghi tiếp vào file đã mất), báo rõ', () => {
  const file = tmp();
  const t = Date.now();
  const s = Q.openQuotaStore({ file, now: () => t });
  const gv = Q.createGovernor({ store: s, policy: Q.testPolicy(), trustNewTokens: true, now: () => t, log: { error() {} } });
  assert.ok(gv.admitSync(R()).ok);
  assert.equal(gv.available, true);
  fs.rmSync(file);
  gv.sweep();
  assert.equal(gv.available, false);
  const d = gv.admitSync(R());
  assert.equal(d.code, 'ADS_QUOTA_STORE_UNAVAILABLE'); assert.equal(d.reasonCode, 'STORE_LOST');
  assert.equal(gv.status(GP).kind, 'store_unavailable');
  gv.close();
  // Thay bằng file khác (khôi phục đè) → cũng ngừng
  const f2 = tmp();
  const s2 = Q.openQuotaStore({ file: f2, now: () => t });
  const g2 = Q.createGovernor({ store: s2, policy: Q.testPolicy(), trustNewTokens: true, now: () => t, log: { error() {} } });
  fs.copyFileSync(f2, f2 + '.x'); fs.renameSync(f2 + '.x', f2);
  assert.equal(g2.verifyStore(), false);
  assert.equal(g2.admitSync(R()).code, 'ADS_QUOTA_STORE_UNAVAILABLE');
  g2.close();
});

test('H6 — trạng thái đồng bộ: bước bị cổng hạn mức hoãn ghi ok = 2, KHÔNG hiện là lỗi; độ tin cậy giữ theo độ mới số liệu', async () => {
  const real = globalThis.fetch;
  const db = openDb(':memory:');
  try {
    g._resetAdsQuota(); g.resetTokenCache(); g._setRetryDelays([0, 0]);
    Object.assign(config.google, { clientId: CLIENT_A, clientSecret: 's', refreshToken: 'r' });
    Object.assign(config.ads, { customerId: '1234567890', loginCustomerId: '', developerToken: 'DEV', apiVersion: 'v21', conversionAction: '', mode: '' });
    globalThis.fetch = async (url) => (String(url).includes('oauth2') ? new Response(JSON.stringify({ access_token: 't', expires_in: 3600 })) : new Response(JSON.stringify([{ results: [] }])));
    // Lần 1 đồng bộ được; sau đó Google ngắt → lượt 2 hoãn
    const log = console.log; console.log = () => {};
    try {
      await S.runSync(db);
      const yday = new Date(Date.now() + 7 * H - 24 * H).toISOString().slice(0, 10);
      db.prepare("INSERT OR REPLACE INTO ads_daily (date, campaign_id, campaign_name, channel, status, impressions, clicks, cost, conversions, conv_value, invalid_clicks, budget) VALUES (?, '1', 'c', 'SEARCH', 'ENABLED', 1, 1, 1, 0, 0, 0, 1)").run(yday);
      g.adsGovernor().recordBlock({ tokenKey: g.adsQuotaKey(), untilMs: Date.now() + 2 * H, reasonCode: 'LONG_RETRY', needsProbe: true });
      await S.runSync(db, { force: true });
    } finally { console.log = log; }
    const last = db.prepare("SELECT ok, message FROM sync_log WHERE source = 'google_ads' ORDER BY id DESC LIMIT 1").get();
    assert.equal(last.ok, S.SYNC_DEFERRED); assert.match(last.message, /^Tạm hoãn/);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM sync_log WHERE ok = 0").get().n, 0, 'không có dòng "lỗi" nào');
    const ws = { db, prefix: '/c/x', run: (fn) => fn(), adsScript: null };
    const h = dataHealth({ ws });
    const ads = h.sources.find((x) => x.key === 'ads');
    assert.notEqual(ads.status, 'error', 'tạm hoãn ≠ lỗi');
    assert.equal(ads.deferred, true);
    assert.match(ads.detail, /tạm hoãn/i);
  } finally { globalThis.fetch = real; g._resetAdsQuota(); db.close(); }
});

test('H7 — hàng chờ chuyển đổi P0: chạy ĐẦU lượt; P2/P3 hết ngân sách không làm hoãn P0; vòng riêng gửi được không cần lượt giờ; Google ngắt cả dự án → giữ trong hàng chờ', async () => {
  const real = globalThis.fetch;
  const calls = [];
  const db = openDb(':memory:');
  try {
    g._resetAdsQuota(); g.resetTokenCache(); g._setRetryDelays([0, 0]);
    // Ngân sách: P2/P3 = 0 → mọi báo cáo bị hoãn (BUCKET_CAP), P0 còn chỗ
    const store = Q.openQuotaStore({ memory: true });
    g.setAdsGovernor(Q.createGovernor({ store, policy: { ...Q.testPolicy(), unlimited: false, tierVerified: true, cap: 100, buckets: { P0: 100, P1: 0, P2: 0, P3: 0 }, accountCaps: false }, trustNewTokens: true }));
    Object.assign(config.google, { clientId: CLIENT_A, clientSecret: 's', refreshToken: 'r' });
    Object.assign(config.ads, { customerId: '1234567890', loginCustomerId: '', developerToken: 'DEV', apiVersion: 'v21', conversionAction: 'customers/1234567890/conversionActions/5', mode: '' });
    globalThis.fetch = async (url, opts = {}) => {
      url = String(url);
      if (url.includes('oauth2')) return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }));
      calls.push(url);
      return new Response(JSON.stringify(url.includes(':searchStream') ? [{ results: [] }] : { results: [] }));
    };
    const add = (gclid) => Number(db.prepare("INSERT INTO conversions (session_id, name, gclid, created_at, uploaded_to_ads, suspicious) VALUES ('s', 'form', ?, ?, 0, 0)").run(gclid, Date.now() - H).lastInsertRowid);
    const c1 = add('G-1');
    const log = console.log; console.log = () => {};
    try { await S.runSync(db); } finally { console.log = log; }
    const ads = calls.filter((u) => u.includes('googleads'));
    assert.ok(ads[0]?.includes(':uploadClickConversions'), 'lệnh Google Ads đầu tiên của lượt là đẩy chuyển đổi');
    assert.equal(db.prepare('SELECT uploaded_to_ads u FROM conversions WHERE id = ?').get(c1).u, 1, 'P0 gửi được dù P2/P3 hết ngân sách');
    const lg = db.prepare("SELECT ok FROM sync_log WHERE source = 'google_ads' ORDER BY id DESC LIMIT 1").get();
    assert.equal(lg.ok, S.SYNC_DEFERRED, 'báo cáo P2 bị hoãn (không phải lỗi)');
    // Vòng riêng: chuyển đổi mới gửi ngay, không đồng bộ báo cáo
    const c2 = add('G-2');
    calls.length = 0;
    await Promise.all([S.runConversionPush(db), S.runConversionPush(db)]);
    assert.equal(calls.filter((u) => u.includes(':uploadClickConversions')).length, 1, '2 lần gọi cùng lúc → 1 lượt (khoá trong tiến trình)');
    assert.ok(!calls.some((u) => u.includes(':searchStream')), 'vòng P0 không chạy báo cáo');
    assert.equal(db.prepare('SELECT uploaded_to_ads u FROM conversions WHERE id = ?').get(c2).u, 1);
    // Google ngắt cả dự án → chuyển đổi giữ trong hàng chờ (0), nhật ký tạm hoãn, không gọi Google
    const c3 = add('G-3');
    g.adsGovernor().recordBlock({ tokenKey: g.adsQuotaKey(), untilMs: Date.now() + H, reasonCode: 'LONG_RETRY', needsProbe: true });
    calls.length = 0;
    console.log = () => {};
    try { await S.runConversionPush(db); } finally { console.log = log; }
    assert.equal(calls.filter((u) => u.includes('googleads')).length, 0);
    assert.deepEqual({ ...db.prepare('SELECT uploaded_to_ads u, upload_error e FROM conversions WHERE id = ?').get(c3) }, { u: 0, e: null });
    assert.equal(db.prepare("SELECT ok FROM sync_log WHERE source = 'offline_conversions' ORDER BY id DESC LIMIT 1").get().ok, S.SYNC_DEFERRED);
  } finally { globalThis.fetch = real; g._resetAdsQuota(); db.close(); }
});

test('H7 — vòng đẩy chuyển đổi riêng có trong vòng đồng bộ (mặc định 15 phút, tắt được bằng CONV_PUSH_MINUTES=0)', () => {
  const src = fs.readFileSync(new URL('../src/sync.js', import.meta.url), 'utf8');
  assert.match(src, /CONV_PUSH_MINUTES \?\? 15/);
  const loop = src.slice(src.indexOf('export function startSyncLoop'));
  assert.match(loop, /runConversionPush\(db\)/);
  const doSync = src.slice(src.indexOf('async function doSync'), src.indexOf("await step(db, 'google_ads'"));
  assert.match(doSync, /await runConversionPush\(db\)/, 'P0 chạy trước bước báo cáo đầu tiên');
});

test('H8 — Google báo hết hạn mức "daily" KHÔNG kèm thời gian chờ → ngắt 60 phút rồi thăm dò (không chờ tới 0h PT); có gợi ý → đúng gợi ý', async () => {
  const real = globalThis.fetch;
  try {
    g._resetAdsQuota(); g.resetTokenCache(); g._setRetryDelays([0, 0]);
    Object.assign(config.google, { clientId: CLIENT_A, clientSecret: 's', refreshToken: 'r' });
    Object.assign(config.ads, { customerId: '1234567890', loginCustomerId: '', developerToken: 'DEV', apiVersion: 'v21' });
    let body = { error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Exceeded daily quota for basic access.' } };
    globalThis.fetch = async (url) => (String(url).includes('oauth2') ? new Response(JSON.stringify({ access_token: 't', expires_in: 3600 })) : new Response(JSON.stringify(body), { status: 429 }));
    const t = Date.now();
    await assert.rejects(g.adsQuery('SELECT campaign.id FROM campaign'), (e) => e.code === 'ADS_QUOTA' && e.reasonCode === 'DAILY_QUOTA');
    const st = g.adsQuotaStatus({ admin: true });
    assert.equal(st.kind, 'daily_quota');
    assert.ok(st.until >= t + 60 * 60_000 && st.until < t + 61 * 60_000, `ngắt ~60 phút (không phải 0h PT): ${new Date(st.until).toISOString()}`);
    g._resetAdsQuota();
    body = { error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Exceeded daily quota. Retry in 7200 seconds.' } };
    await assert.rejects(g.adsQuery('SELECT campaign.id FROM campaign'), (e) => e.code === 'ADS_QUOTA');
    const st2 = g.adsQuotaStatus();
    assert.ok(st2.until >= t + 7200_000 && st2.until < t + 7260_000, 'đúng thời gian Google yêu cầu');
  } finally { globalThis.fetch = real; g._resetAdsQuota(); }
});

test('H9 — benchmark với HẠN MỨC THẬT (Explorer 2.880 → ngân sách 2.304), 11 dự án, 24 giờ: số liệu chiến dịch đủ mỗi giờ, chuyển đổi P0 ≤ 30 phút, không vượt ngân sách; sự cố 429 không làm kẹt cầu dao', async () => {
  const { spawnSync } = await import('node:child_process');
  const script = new URL('../scripts/quota-workload.mjs', import.meta.url).pathname;
  const runW = (scenario) => {
    const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
    const r = spawnSync(process.execPath, ['--no-warnings', script, path.join(path.dirname(script), '..'), scenario, '2880', '24'], { env, encoding: 'utf8', timeout: 240_000 });
    return JSON.parse(r.stdout.trim().split('\n').pop());
  };
  const n = runW('normal');
  assert.equal(n.budget, 2304);
  assert.ok(n.peakOps24hRolling <= n.budget, `đỉnh 24 giờ trượt ${n.peakOps24hRolling} ≤ ${n.budget}`);
  assert.equal(n.campaignSyncsOk, n.campaignSyncsPlanned, 'bước lõi (số liệu chiến dịch) đủ 24 lượt × 11 dự án — trước hotfix 459/528, trễ tới 5–6 giờ');
  assert.ok(n.campaignDataMaxGapHours <= 1);
  assert.equal(n.conversions.pending, 0);
  assert.ok(n.conversions.latencyMin.p95 <= 30, `p95 đẩy chuyển đổi ${n.conversions.latencyMin.p95} phút (trước hotfix ~69)`);
  assert.equal(n.errorSteps, 0, 'bị hoãn không ghi thành lỗi');
  const i = runW('incident');
  assert.equal(i.conversions.pending, 0, 'sau sự cố, hàng chờ chuyển đổi được gửi hết (không kẹt chờ thăm dò)');
  assert.ok(i.campaignSyncsOk >= 0.9 * i.campaignSyncsPlanned, `chiến dịch ${i.campaignSyncsOk}/${i.campaignSyncsPlanned} — cầu dao mở lại sau thăm dò`);
  assert.ok(i.campaignDataMaxGapHours <= 2);
});

after(() => { g._resetAdsQuota(); });
beforeEach(() => { g._setRetryDelays?.([0, 0]); });
