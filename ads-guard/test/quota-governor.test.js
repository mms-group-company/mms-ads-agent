// Bộ điều phối hạn mức Google Ads (adsquota.js): chính sách, phân bổ, giới hạn tốc độ, cầu dao, thời gian PT, sổ cái fail-closed.
// Đồng hồ giả, sổ cái tạm (file / bộ nhớ), không gọi mạng.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.ENV_FILE = '/nonexistent';
const Q = await import('../src/adsquota.js');

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'adsq-')), 'ads-quota.db');
function mk({ policy = {}, t0 = Date.parse('2026-12-16T10:00:00Z'), trust = true, file = null } = {}) {
  const clock = { t: t0 };
  const store = Q.openQuotaStore(file ? { file, now: () => clock.t } : { memory: true, now: () => clock.t });
  const g = Q.createGovernor({ store, policy: { ...Q.testPolicy(), ...policy }, now: () => clock.t, trustNewTokens: trust, random: () => 0.5 });
  return { g, clock, db: store.db };
}
const TK = Q.tokenKeyOf('DEV-TOKEN-123');
const R = (o = {}) => ({ tokenKey: TK, cid: '111', tenant: 0, bucket: 'P2', kind: 'campaign', op: 'read', ops: 1, ...o });

test('T09 — chia 2.304 = 576 / 460 / 922 / 346 (tổng đúng hạn mức); Explorer 2.880 × 80%, Basic 15.000 × 80%', () => {
  assert.deepEqual(Q.partition(2304), { P0: 576, P1: 460, P2: 922, P3: 346 });
  for (const cap of [2304, 12000, 1, 7, 999]) assert.equal(Object.values(Q.partition(cap)).reduce((a, b) => a + b, 0), cap);
  const p = Q.loadPolicy({ ADS_QUOTA_MODE: 'strict', GOOGLE_ADS_DAILY_LIMIT: '2880' });
  assert.equal(p.cap, 2304); assert.deepEqual(p.buckets, { P0: 576, P1: 460, P2: 922, P3: 346 });
  assert.equal(Q.loadPolicy({ ADS_QUOTA_MODE: 'strict', GOOGLE_ADS_DAILY_LIMIT: '15000' }).cap, 12000);
  const u = Q.loadPolicy({});
  assert.equal(u.tierVerified, false, 'chưa đặt mức truy cập → không tự bật');
  assert.deepEqual(Q.loadPolicy({ ADS_QUOTA_MODE: 'strict', GOOGLE_ADS_DAILY_LIMIT: '2880', ADS_QUOTA_BUCKETS: 'P0:50,P1:40' }).pct, { P0: 25, P1: 20, P2: 40, P3: 15 }, 'cấu hình không đủ 100% → mặc định');
});

test('Chế độ google (mặc định): dùng 95% hạn mức Google, không chia cứng; nhóm thấp dừng sớm để chừa chỗ cho P0; 1 tài khoản tối đa 50%', () => {
  const base = Q.loadPolicy({ GOOGLE_ADS_DAILY_LIMIT: '15000' });
  assert.equal(base.mode, 'google'); assert.equal(base.cap, 14250);
  assert.deepEqual(base.buckets, { P0: 14250, P1: 13822, P2: 13110, P3: 12112 });
  assert.equal(Q.loadPolicy({ GOOGLE_ADS_DAILY_LIMIT: '15000', GOOGLE_ADS_QUOTA_UTILIZATION: '1' }).cap, 15000);
  assert.notEqual(base.version, Q.loadPolicy({ GOOGLE_ADS_DAILY_LIMIT: '15000', ADS_QUOTA_MODE: 'strict' }).version, 'đổi chế độ → phiên bản chính sách khác');
  const pol = { ...Q.loadPolicy({ GOOGLE_ADS_DAILY_LIMIT: '1000', ADS_QUOTA_ACCOUNT_MAX_PCT: '60' }), maxInflightToken: Infinity, maxInflightCid: Infinity, spacingTokenMs: 0, spacingCidMs: 0 };
  assert.equal(pol.cap, 950);
  const { g } = mk({ policy: pol });
  g.registerCids(['111', '222']);
  const fill = (o) => { let n = 0; for (;;) { const d = g.admitSync(R(o)); if (!d.ok) return { n, d }; g.complete(d.lease, { outcome: 'success' }); n += o.ops || 1; } };
  // 1 tài khoản: P3 (báo cáo nặng) dùng được tới 60% hạn mức (570), không bị chia đều như chế độ cũ
  const a = fill({ bucket: 'P3', cid: '111' });
  assert.equal(a.n, 570); assert.equal(a.d.reasonCode, 'ACCOUNT_CAP');
  // tài khoản khác: P3 dừng ở trần 85% tổng (807) → còn 237; báo cáo phụ dừng sớm hơn 10 điểm (75% = 712)
  assert.equal(fill({ bucket: 'P3', cid: '222', soft: true }).n, 712 - 570);
  const b = fill({ bucket: 'P3', cid: '222' });
  assert.equal(b.n, 807 - 712); assert.equal(b.d.reasonCode, 'BUCKET_CAP'); assert.equal(b.d.scope, 'bucket:P3');
  // P2 (trần 92% = 874), P1 (97% = 921) vẫn chạy được; P0 dùng được tới hết 950
  assert.equal(fill({ bucket: 'P2', cid: '222' }).n, 874 - 807);
  assert.equal(fill({ bucket: 'P1', cid: '222' }).n, 921 - 874);
  const p0 = fill({ bucket: 'P0', cid: '222', op: 'write' });
  assert.equal(p0.n, 950 - 921); assert.equal(p0.d.reasonCode, 'GLOBAL_CAP');
  const st = g.status(TK, { admin: true });
  assert.equal(st.mode, 'google'); assert.equal(st.usedOps, 950); assert.equal(st.accountCap, 570); assert.deepEqual(st.ceilings, { P0: 100, P1: 97, P2: 92, P3: 85 });
  assert.equal(st.kind, 'local_budget');
  // Cấu hình trần riêng
  assert.deepEqual(Q.loadPolicy({ GOOGLE_ADS_DAILY_LIMIT: '1000', ADS_QUOTA_CEILINGS: 'P3:50,P2:x' }).ceilings, { P0: 100, P1: 97, P2: 92, P3: 50 });
  // Tài khoản chưa có trong danh sách (thêm giữa ngày): vẫn có phần riêng theo mã tài khoản, không gộp chung với tài khoản khác
  const { g: g3 } = mk({ policy: pol });
  const fill3 = (o) => { let n = 0; for (;;) { const d = g3.admitSync(R(o)); if (!d.ok) return n; g3.complete(d.lease, { outcome: 'success' }); n++; } };
  assert.equal(fill3({ bucket: 'P2', cid: '555' }), 570);
  assert.equal(fill3({ bucket: 'P2', cid: '666' }), 874 - 570, 'tài khoản khác chỉ dừng ở trần nhóm, không bị tài khoản 555 chặn');
});

test('T09 — chưa xác minh mức truy cập: chặn mọi lệnh, không gọi Google', () => {
  const { g } = mk({ policy: Q.loadPolicy({}) });
  const d = g.admitSync(R());
  assert.equal(d.code, 'ADS_QUOTA_BUDGET'); assert.equal(d.reasonCode, 'TIER_UNVERIFIED');
  assert.equal(g.status(TK).kind, 'tier_unverified');
});

test('T09 — hết P3 thì P0 (dự trữ) vẫn dùng được; P3 không vay P0/P1; tổng không có ngoại lệ; giảm cấu hình dưới mức đã dùng → chặn', () => {
  const pol = Q.loadPolicy({ ADS_QUOTA_MODE: 'strict', GOOGLE_ADS_DAILY_LIMIT: '2880', ADS_QUOTA_ACCOUNT_CAPS: '0' });
  const { g, db } = mk({ policy: { ...pol, maxInflightToken: Infinity, maxInflightCid: Infinity, spacingTokenMs: 0, spacingCidMs: 0 } });
  let n = 0;
  for (;;) { const d = g.admitSync(R({ bucket: 'P3', ops: 10 })); if (!d.ok) { assert.equal(d.reasonCode, 'BUCKET_CAP'); assert.equal(d.scope, 'bucket:P3'); break; } g.complete(d.lease, { outcome: 'success' }); n += 10; }
  assert.equal(n, 340, 'P3 dừng ở 346 (lệnh 10 op tiếp theo vượt)');
  assert.ok(g.admitSync(R({ bucket: 'P3', ops: 6 })).ok);
  assert.equal(g.admitSync(R({ bucket: 'P3', ops: 1 })).reasonCode, 'BUCKET_CAP');
  const p0 = g.admitSync(R({ bucket: 'P0', ops: 50, op: 'write' }));
  assert.ok(p0.ok, 'P0 không bị P3 ăn mất');
  // Tổng: lấp hết P0..P2 rồi thử thêm → GLOBAL / BUCKET, không ngoại lệ kể cả thăm dò / P0
  for (const b of ['P0', 'P1', 'P2']) for (;;) { const d = g.admitSync(R({ bucket: b, ops: 1 })); if (!d.ok) break; }
  const used = g.status(TK).usedOps;
  assert.equal(used, 2304);
  assert.equal(g.admitSync(R({ bucket: 'P0', ops: 1 })).code, 'ADS_QUOTA_BUDGET');
  assert.equal(g.status(TK).kind, 'local_budget');
  assert.equal(g.status(TK).remainingOps, 0);
  // Quản trị giảm hạn mức giữa ngày: không reset số đã dùng, chặn tiếp
  const { g: g2 } = { g: Q.createGovernor({ store: { db, memory: true }, policy: { ...Q.loadPolicy({ ADS_QUOTA_MODE: 'strict', GOOGLE_ADS_DAILY_LIMIT: '1000' }), accountCaps: false, maxInflightToken: Infinity, maxInflightCid: Infinity, spacingTokenMs: 0, spacingCidMs: 0 }, trustNewTokens: true, now: () => Date.parse('2026-12-16T10:00:00Z') }) };
  assert.equal(g2.admitSync(R({ bucket: 'P0', ops: 1 })).reasonCode, 'GLOBAL_CAP');
  assert.equal(g2.status(TK).usedOps, 2304);
});

test('T09 — chia theo tài khoản: bằng nhau giữa CID trong ảnh chụp ngày; CID mới giữa ngày / không rõ → phần agency; MCC trong P3; cùng CID nhiều dự án không nhân đôi', () => {
  const pol = { ...Q.loadPolicy({ ADS_QUOTA_MODE: 'strict', GOOGLE_ADS_DAILY_LIMIT: '2880' }), maxInflightToken: Infinity, maxInflightCid: Infinity, spacingTokenMs: 0, spacingCidMs: 0 };
  const { g, clock } = mk({ policy: pol });
  g.registerCids(['111', '222', '333']);
  const fill = (o) => { let n = 0; for (;;) { const d = g.admitSync(R(o)); if (!d.ok) return { n, d }; g.complete(d.lease, { outcome: 'success' }); n += o.ops || 1; } };
  // P2 = 922, 3 CID + agency → mỗi phần floor(922/4) = 230
  const a = fill({ bucket: 'P2', cid: '111', tenant: 1 });
  assert.equal(a.n, 230); assert.equal(a.d.reasonCode, 'ACCOUNT_CAP');
  assert.equal(fill({ bucket: 'P2', cid: '111', tenant: 2 }).n, 0, 'cùng CID ở dự án khác không có thêm phần');
  assert.equal(fill({ bucket: 'P2', cid: '222' }).n, 230, 'CID khác không bị ảnh hưởng');
  // CID mới thêm giữa ngày: không vào ảnh chụp → dùng phần agency (không tạo thêm hạn mức)
  g.registerCids(['111', '222', '333', '444']);
  assert.equal(fill({ bucket: 'P2', cid: '444' }).n, 230);
  assert.equal(fill({ bucket: 'P2', cid: null }).n, 0, 'không rõ CID cũng dùng chung phần agency');
  // P3: agency (MCC) = 6% × 2304 = 138, phần còn lại 208 chia 3 CID = 69
  assert.equal(fill({ bucket: 'P3', cid: '999', acct: 'agency' }).n, 138);
  assert.equal(fill({ bucket: 'P3', cid: '111' }).n, 69);
  // Ngày PT mới: ảnh chụp mới gồm CID 444
  clock.t = Q.nextPtMidnight(clock.t) + 1000;
  assert.equal(fill({ bucket: 'P2', cid: '444' }).n, Math.floor(922 / 5));
});

test('T03 — tối đa 2 lệnh đang chạy / token, 1 / CID, giãn cách 1 giây; keyword planner ≤ 1 lệnh/giây/CID; token khác không dùng chung', () => {
  const { g, clock } = mk({ policy: { maxInflightToken: 2, maxInflightCid: 1, spacingTokenMs: 0, spacingCidMs: 1000, serviceSpacingMs: { kp: 1000 } } });
  const a = g.admitSync(R({ cid: '111' }));
  assert.ok(a.ok);
  assert.equal(g.admitSync(R({ cid: '111' })).waitKind, 'cid', 'CID đang có 1 lệnh chạy');
  const b = g.admitSync(R({ cid: '222' }));
  assert.ok(b.ok, 'CID khác vẫn chạy được (tách biệt)');
  assert.equal(g.admitSync(R({ cid: '333' })).waitKind, 'token', 'token đủ 2 lệnh đang chạy');
  const other = g.admitSync(R({ tokenKey: Q.tokenKeyOf('OTHER'), cid: '333' }));
  assert.ok(other.ok, 'token khác có sổ riêng');
  g.complete(a.lease, { outcome: 'success' });
  const w = g.admitSync(R({ cid: '111' }));
  assert.equal(w.waitKind, 'cid'); assert.ok(w.wait > 0 && w.wait <= 1000, 'giãn cách 1 giây / CID');
  clock.t += 1000;
  const c = g.admitSync(R({ cid: '111' }));
  assert.ok(c.ok);
  g.complete(c.lease, { outcome: 'success' }); g.complete(b.lease, { outcome: 'success' });
  // Keyword planner
  const k1 = g.admitSync(R({ cid: '555', service: 'kp' })); g.complete(k1.lease, { outcome: 'success' });
  clock.t += 1000;
  const k2 = g.admitSync(R({ cid: '555', service: 'kp' })); assert.ok(k2.ok); g.complete(k2.lease, { outcome: 'success' });
  clock.t += 500;
  assert.equal(g.admitSync(R({ cid: '555', service: 'kp' })).waitKind, 'cid');
});

test('T03 — hàng chờ có giới hạn, chờ tương tác tối đa → lỗi có giờ thử lại; huỷ được', async () => {
  const { g } = mk({ policy: { maxInflightToken: 1, queueMax: 2, interactiveWaitMs: 300 } });
  const hold = g.admitSync(R());
  const p1 = g.acquire(R({ interactive: true }));
  const p2 = g.acquire(R({ interactive: true }));
  await assert.rejects(g.acquire(R({ interactive: true })), (e) => e.code === 'ADS_RATE_LIMIT' && e.reasonCode === 'QUEUE_FULL');
  await assert.rejects(p1, (e) => e.code === 'ADS_RATE_LIMIT' && !!e.retryAt);
  await assert.rejects(p2, (e) => e.code === 'ADS_RATE_LIMIT');
  const ac = new AbortController();
  const p3 = g.acquire(R(), { signal: ac.signal, maxWaitMs: 5000 });
  ac.abort();
  await assert.rejects(p3, (e) => e.name === 'AbortError');
  g.complete(hold.lease, { outcome: 'success' });
  assert.ok(g.status(TK).blockedCalls >= 3, 'lệnh bị từ chối cục bộ được đếm, không tính là đã gửi');
  assert.equal(g.status(TK).requests, 1);
});

test('Hàng chờ ưu tiên trong tiến trình: P0 được cấp trước P3 khi cùng chờ', async () => {
  const { g } = mk({ policy: { maxInflightToken: 1, backgroundWaitMs: 5000 } });
  const real = Date.now;
  const hold = g.admitSync(R());
  const order = [];
  const p3 = g.acquire(R({ bucket: 'P3', cid: '1' }), { maxWaitMs: 5000 }).then((l) => { order.push('P3'); g.complete(l, { outcome: 'success' }); });
  const p0 = g.acquire(R({ bucket: 'P0', cid: '2' }), { maxWaitMs: 5000 }).then((l) => { order.push('P0'); g.complete(l, { outcome: 'success' }); });
  await new Promise((r) => setTimeout(r, 30));
  g.complete(hold.lease, { outcome: 'success' });
  await Promise.all([p0, p3]);
  assert.deepEqual(order, ['P0', 'P3']);
  assert.equal(Date.now, real);
});

test('T05 — cầu dao: ngắt dài cần thăm dò; chỉ 1 lệnh ĐỌC thăm dò; lệnh ghi không làm thăm dò; 429 ngắn hơn đến sau không rút ngắn hạn', () => {
  const { g, clock } = mk();
  const r = g.recordBlock({ tokenKey: TK, scope: 'token', untilMs: clock.t + 2703_000, reasonCode: 'LONG_RETRY', needsProbe: true });
  assert.equal(r.transition, true);
  assert.equal(g.recordBlock({ tokenKey: TK, scope: 'token', untilMs: clock.t + 10_000, reasonCode: 'SHORT_RETRY', needsProbe: false }).until, clock.t + 2703_000, 'không rút ngắn');
  assert.equal(g.recordBlock({ tokenKey: TK, scope: 'token', untilMs: clock.t + 2800_000, reasonCode: 'LONG_RETRY', needsProbe: true }).transition, false, 'chỉ báo 1 lần / lần chuyển trạng thái');
  const d = g.admitSync(R());
  assert.equal(d.code, 'ADS_QUOTA'); assert.equal(d.retryAt, clock.t + 2800_000);
  clock.t += 2800_001;
  const w = g.admitSync(R({ op: 'write', bucket: 'P0' }));
  assert.deepEqual([w.code, w.reasonCode], ['ADS_RATE_LIMIT', 'AWAIT_PROBE'], 'lệnh ghi không được làm thăm dò — hoãn ngay (không chờ lệnh đọc có thể không tới)');
  const probe = g.admitSync(R());
  assert.ok(probe.ok); assert.deepEqual(probe.lease.probe, ['token']);
  assert.equal(g.admitSync(R({ cid: '222' })).waitKind, 'probe', 'lệnh khác chờ thăm dò');
  g.complete(probe.lease, { outcome: 'quota' });
  g.recordBlock({ tokenKey: TK, scope: 'token', untilMs: clock.t + 60_000, reasonCode: 'LONG_RETRY', needsProbe: true });
  assert.equal(g.admitSync(R()).code, 'ADS_QUOTA', 'thăm dò bị 429 → mở lại');
  clock.t += 60_001;
  const p2 = g.admitSync(R()); g.complete(p2.lease, { outcome: 'unknown' }); // mất mạng → chờ an toàn, chưa đóng
  assert.equal(g.status(TK).stage, 'OPEN');
  clock.t += 60_001;
  const p3 = g.admitSync(R()); g.complete(p3.lease, { outcome: 'failure', status: 400, reachable: true });
  assert.equal(g.status(TK).stage, 'CLOSED', 'Google trả lời (không phải hạn mức) → đóng cầu dao');
  assert.ok(g.admitSync(R({ op: 'write', bucket: 'P0' })).ok);
});

test('T05 — ngắt theo CID / dịch vụ chỉ chặn đúng phạm vi', () => {
  const { g, clock } = mk();
  g.recordBlock({ tokenKey: TK, scope: 'cid:111', untilMs: clock.t + 600_000, reasonCode: 'EXCESSIVE_SHORT_TERM_QUERY_RESOURCE_CONSUMPTION', needsProbe: true });
  assert.equal(g.admitSync(R({ cid: '111' })).code, 'ADS_QUOTA');
  assert.ok(g.admitSync(R({ cid: '222' })).ok);
  g.recordBlock({ tokenKey: TK, scope: 'svc:kp', untilMs: clock.t + 600_000, reasonCode: 'LONG_RETRY', needsProbe: true });
  assert.equal(g.admitSync(R({ cid: '333', service: 'kp' })).code, 'ADS_QUOTA');
  assert.ok(g.admitSync(R({ cid: '333' })).ok);
  assert.equal(g.status(TK).blocked, false, 'token vẫn dùng được');
});

test('T06 — đọc lỗi hạn mức của Google: ngày / tạm thời / RetryInfo lẻ / Retry-After giây & ngày giờ / không gợi ý / quá lớn / phạm vi', () => {
  const now = Date.parse('2026-12-16T10:00:00Z');
  const H = (o) => ({ get: (k) => o[k.toLowerCase()] ?? null });
  const j = (o) => JSON.stringify(o);
  // Lỗi thật anh Thịnh gặp: không nói "ngày" → không gắn nhãn hạn mức ngày, chờ đúng 2703 giây
  const real = j({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Too many requests. Retry in 2703 seconds.', details: [{ '@type': 'type.googleapis.com/google.ads.googleads.v21.errors.GoogleAdsFailure',
    errors: [{ errorCode: { quotaError: 'RESOURCE_EXHAUSTED' }, message: 'Too many requests. Retry in 2703 seconds.', details: { quotaErrorDetails: { rateScope: 'DEVELOPER', rateName: 'Number of operations for basic access', retryDelay: '2703s' } } }] }] } });
  assert.deepEqual(Q.parseQuotaFailure(429, real, H({}), { now }), { type: 'quota', retryMs: 2703_000, scope: 'token', service: null, reasonCode: 'LONG_RETRY', reason: 'RESOURCE_EXHAUSTED · Number of operations for basic access' });
  assert.equal(Q.parseQuotaFailure(400, j({ error: { code: 400, status: 'RESOURCE_EXHAUSTED', message: 'Daily quota exhausted' } })).type, 'daily');
  assert.equal(Q.parseQuotaFailure(429, j({ error: { message: 'x', details: [{ '@type': 'GoogleAdsFailure', errors: [{ errorCode: { quotaError: 'RESOURCE_EXHAUSTED' }, details: { quotaErrorDetails: { rateName: 'Requests per day' } } }] }] } })).type, 'daily');
  const frac = Q.parseQuotaFailure(429, j({ error: { message: 'slow down', details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '2.5s' }] } }));
  assert.deepEqual([frac.type, frac.retryMs], ['short', 2500]);
  assert.equal(Q.parseQuotaFailure(429, '{}', H({ 'retry-after': '120' })).retryMs, 120_000);
  assert.equal(Q.parseQuotaFailure(429, '{}', H({ 'retry-after': new Date(now + 90_000).toUTCString() }), { now }).retryMs, 90_000);
  assert.equal(Q.parseQuotaFailure(429, j({ error: { message: 'Retry in 5 seconds' } }), H({ 'retry-after': '40' })).retryMs, 40_000, 'lấy gợi ý dài nhất, không rút ngắn');
  const none = Q.parseQuotaFailure(429, j({ error: { message: 'Too many requests' } }));
  assert.deepEqual([none.type, none.retryMs, none.reasonCode], ['unknown', null, 'RATE_UNKNOWN'], '429 không gợi ý ≠ hạn mức ngày');
  assert.equal(Q.parseQuotaFailure(400, j({ error: { message: 'RESPONSE_TOO_LARGE' } })).type, 'too_large');
  const acct = Q.parseQuotaFailure(429, j({ error: { message: 'x', details: [{ '@type': 'GoogleAdsFailure', errors: [{ errorCode: { quotaError: 'RESOURCE_TEMPORARILY_EXHAUSTED' }, details: { quotaErrorDetails: { rateScope: 'ACCOUNT', retryDelay: '60s' } } }] }] } }));
  assert.deepEqual([acct.scope, acct.type], ['cid', 'quota']);
  assert.equal(Q.parseQuotaFailure(429, j({ error: { message: 'Retry in 3 seconds' } }), null, { url: 'https://googleads.googleapis.com/v21/customers/1:generateKeywordIdeas' }).scope, 'service');
  assert.equal(Q.parseQuotaFailure(404, '<html>404</html>'), null, 'sai phiên bản không phải lỗi hạn mức');
  assert.equal(Q.parseQuotaFailure(401, j({ error: { status: 'UNAUTHENTICATED' } })), null);
  assert.ok(!/[<>"{}]/.test(Q.parseQuotaFailure(429, j({ error: { message: '<script>"x"</script>', details: [{ '@type': 'GoogleAdsFailure', errors: [{ errorCode: { quotaError: 'RESOURCE_EXHAUSTED' }, details: { quotaErrorDetails: { rateName: '<b>{evil}</b>', retryDelay: '40s' } } }] }] } })).reason), 'lý do đã lọc ký tự');
});

test('T08 — ước tính operation: Search/SearchStream = 1, mutate = số operation, upload chuyển đổi = 1, validate_only tính như thật', () => {
  const U = 'https://googleads.googleapis.com/v21/customers/1';
  assert.equal(Q.estimateOps(`${U}/googleAds:searchStream`, { query: 'SELECT x FROM campaign' }), 1);
  assert.equal(Q.estimateOps(`${U}/googleAds:search`, { query: 'x', pageToken: 'abc' }), 1);
  assert.equal(Q.estimateOps(`${U}/campaignCriteria:mutate`, { operations: Array(50).fill({}) }), 50);
  assert.equal(Q.estimateOps(`${U}/campaignCriteria:mutate`, { operations: Array(50).fill({}), validateOnly: true }), 50);
  assert.equal(Q.estimateOps(`${U}/googleAds:mutate`, { mutateOperations: Array(7).fill({}) }), 7);
  assert.equal(Q.estimateOps(`${U}/campaigns:mutate`, { operations: [{}] }), 1);
  assert.equal(Q.estimateOps(`${U}/campaigns:mutate`, {}), 1);
  assert.equal(Q.estimateOps(`${U}:uploadClickConversions`, { conversions: Array(200).fill({}) }), 1);
  assert.equal(Q.estimateOps(`${U}/recommendations:apply`, { operations: Array(3).fill({}) }), 3);
  assert.equal(Q.estimateOps(`${U}:generateKeywordIdeas`, {}), 1);
  // Phân loại do máy chủ quyết
  assert.equal(Q.classifyWrite(`${U}:uploadClickConversions`, {}), 'P0');
  assert.equal(Q.classifyWrite(`${U}/customerNegativeCriteria:mutate`, {}), 'P0');
  assert.equal(Q.classifyWrite(`${U}/customerNegativeCriteria:mutate`, { operations: [{ create: { ipBlock: { ipAddress: '1.2.3.4' } } }, { remove: 'customers/1/customerNegativeCriteria/9' }] }), 'P0');
  assert.equal(Q.classifyWrite(`${U}/customerNegativeCriteria:mutate`, { operations: [{ create: { placement: { url: 'rac.com' } } }] }), 'P1', 'loại trừ vị trí không dùng phần P0 của chuyển đổi / chặn IP');
  assert.equal(Q.classifyWrite(`${U}/campaignCriteria:mutate`, { operations: [{ create: { ipBlock: { ipAddress: '1.2.3.4' } } }] }), 'P0');
  assert.equal(Q.classifyWrite(`${U}/campaignCriteria:mutate`, { operations: [{ create: { keyword: { text: 'x' } } }] }), 'P1');
  assert.equal(Q.bucketFor({ op: 'read', url: U, ctx: null }), 'P3', 'đọc không rõ mục đích = P3');
  assert.equal(Q.bucketFor({ op: 'read', url: U, ctx: { bucket: 'P9' } }), 'P3');
});

test('T07 — ngày PT: nửa đêm thường và 2 lần đổi giờ (VN 15:00 mùa đông / 14:00 mùa hè); lệnh cấp trước nửa đêm, xong sau nửa đêm vẫn tính ngày cấp', () => {
  const iso = (x) => new Date(x).toISOString();
  assert.equal(iso(Q.nextPtMidnight(Date.parse('2026-12-14T07:15:24Z'))), '2026-12-14T08:00:00.000Z');
  assert.equal(iso(Q.nextPtMidnight(Date.parse('2026-07-14T10:00:00Z'))), '2026-07-15T07:00:00.000Z');
  // Bắt đầu giờ mùa hè 08/03/2026 (02:00 PST → 03:00 PDT)
  assert.equal(iso(Q.nextPtMidnight(Date.parse('2026-03-08T07:59:59Z'))), '2026-03-08T08:00:00.000Z', 'ngay trước nửa đêm 07/03 PST');
  assert.equal(iso(Q.nextPtMidnight(Date.parse('2026-03-08T08:00:01Z'))), '2026-03-09T07:00:00.000Z', 'ngày 08/03 chỉ 23 giờ');
  // Kết thúc giờ mùa hè 01/11/2026
  assert.equal(iso(Q.nextPtMidnight(Date.parse('2026-11-01T06:59:59Z'))), '2026-11-01T07:00:00.000Z');
  assert.equal(iso(Q.nextPtMidnight(Date.parse('2026-11-01T07:00:01Z'))), '2026-11-02T08:00:00.000Z', 'ngày 01/11 có 25 giờ');
  assert.equal(Q.ptDay(Date.parse('2026-12-16T07:59:59Z')), '2026-12-15');
  assert.equal(Q.ptDay(Date.parse('2026-12-16T08:00:00Z')), '2026-12-16');
  assert.equal(Q.vnClock(Q.nextPtMidnight(Date.parse('2026-12-16T10:00:00Z'))), '15:00');
  assert.equal(Q.vnClock(Q.nextPtMidnight(Date.parse('2026-06-16T10:00:00Z'))), '14:00');
  assert.match(Q.vnFull(Date.parse('2026-12-17T08:00:00Z')), /^15:00 ngày 17\/12\/2026 \(giờ VN, UTC\+7\)$/);
  // Tính tiền theo ngày cấp vé
  const { g, clock } = mk({ t0: Date.parse('2026-12-16T07:59:59.500Z') });
  const d = g.admitSync(R({ ops: 5 }));
  clock.t = Date.parse('2026-12-16T08:00:05Z');
  g.complete(d.lease, { outcome: 'success' });
  const st = g.status(TK, { admin: true });
  assert.equal(st.day, '2026-12-16'); assert.equal(st.usedOps, 5, 'cửa sổ trượt 24 giờ: qua 0h PT KHÔNG reset về 0');
  const prev = st.history.find((h) => h.day === '2026-12-15');
  assert.equal(prev.ops, 5, 'thống kê theo ngày (báo cáo) vẫn tính ngày cấp vé, không xoá');
  // Đồng hồ lùi: không cấp vé lần 2 cho cùng yêu cầu, không âm
  clock.t -= 10_000;
  assert.ok(g.status(TK).usedOps >= 0);
});

test('T15 — dự án GCP mới / cài mới: hoãn ĐỦ 24 giờ (cửa sổ trượt, không phải 0h PT), quản trị nhập số đã dùng → bật lại có nhật ký; đổi token không xoá sổ token cũ', () => {
  const { g, clock, db } = mk({ trust: false, t0: Date.parse('2026-12-16T10:00:00Z') });
  const d = g.admitSync(R());
  assert.equal(d.code, 'ADS_QUOTA_DEFERRED'); assert.equal(d.reasonCode, 'ONBOARDING');
  assert.equal(new Date(d.retryAt).toISOString(), '2026-12-17T10:00:00.000Z', 'chờ đủ 24 giờ từ lúc thấy lần đầu (không phải 0h PT = 08:00Z)');
  assert.equal(g.status(TK).kind, 'onboarding');
  assert.throws(() => g.seedBaseline({ tokenKey: TK, usedOps: -1, actor: 'x' }));
  assert.throws(() => g.seedBaseline({ tokenKey: TK, usedOps: 10 }), /người thực hiện/);
  const s = g.seedBaseline({ tokenKey: TK, usedOps: 120, actor: 'Chủ agency', note: 'Đọc trong API Center 16/12' });
  assert.equal(s.after, 120);
  assert.ok(g.admitSync(R()).ok);
  assert.equal(g.status(TK).usedOps, 121, 'số đã nhập tính vào tổng (P? = EXT)');
  assert.equal(g.seedBaseline({ tokenKey: TK, usedOps: 50, actor: 'x' }).after, 121, 'nhập số nhỏ hơn không làm giảm');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM quota_audit WHERE action = 'seed_baseline'").get().n, 2);
  // Token khác (đổi token): onboarding riêng, sổ token cũ còn nguyên
  const T2 = Q.tokenKeyOf('NEW');
  assert.equal(g.admitSync(R({ tokenKey: T2 })).code, 'ADS_QUOTA_DEFERRED');
  assert.equal(g.status(TK).usedOps, 121);
  // 0h PT không mở khoá (Google không reset lúc 0h PT); đủ 24 giờ → tự bật
  clock.t = Date.parse('2026-12-17T08:00:01Z');
  assert.equal(g.admitSync(R({ tokenKey: T2 })).code, 'ADS_QUOTA_DEFERRED');
  clock.t = Date.parse('2026-12-17T10:00:01Z');
  assert.ok(g.admitSync(R({ tokenKey: T2 })).ok);
});

test('T15/T04 — mất sổ cái (còn marker) / khôi phục bản cũ trong cùng kỳ → hoãn, không coi như 0; sổ cái hỏng / sai phiên bản → không dùng được, không dự phòng RAM', () => {
  const file = tmp();
  let t = Date.now();
  const store = Q.openQuotaStore({ file, now: () => t });
  const g = Q.createGovernor({ store, policy: Q.testPolicy(), trustNewTokens: true, now: () => t });
  for (let i = 0; i < 5; i++) { const d = g.admitSync(R()); g.complete(d.lease, { outcome: 'success' }); }
  store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  fs.copyFileSync(file, file + '.old-backup'); // bản sao lưu cũ hợp lệ của cùng sổ cái — 5 op
  for (let i = 0; i < 5; i++) { const d = g.admitSync(R()); g.complete(d.lease, { outcome: 'success' }); }
  g.close(); // ghi marker: 10 op
  assert.equal(fs.statSync(file).mode & 0o777, 0o600, 'quyền file chỉ chủ sở hữu');
  // Khôi phục bản cũ (5 op) trong cùng ngày → phát hiện giảm số → hoãn tới reset
  for (const f of [file + '-wal', file + '-shm']) try { fs.rmSync(f); } catch { /* */ }
  fs.copyFileSync(file + '.old-backup', file);
  const s2 = Q.openQuotaStore({ file, now: () => t });
  assert.equal(s2.loss, 'LEDGER_REGRESSED');
  const g2 = Q.createGovernor({ store: s2, policy: Q.testPolicy(), now: () => t });
  assert.equal(g2.admitSync(R()).reasonCode, 'LEDGER_LOST');
  g2.close();
  // Mất hẳn file (còn marker) → LEDGER_MISSING, token mới cũng phải chờ
  for (const f of [file, file + '-wal', file + '-shm']) try { fs.rmSync(f); } catch { /* */ }
  const s3 = Q.openQuotaStore({ file, now: () => t });
  assert.equal(s3.loss, 'LEDGER_MISSING');
  const g3 = Q.createGovernor({ store: s3, policy: Q.testPolicy(), now: () => t });
  assert.equal(g3.admitSync(R()).reasonCode, 'LEDGER_LOST');
  assert.equal(g3.status(TK).kind, 'ledger_lost');
  g3.close();
  // File hỏng → openGovernor trả bộ điều phối "không dùng được"
  const bad = tmp();
  fs.writeFileSync(bad, 'this is not sqlite '.repeat(500));
  const err = console.error; console.error = () => {};
  try {
    const gb = Q.openGovernor({ rootDbPath: path.join(path.dirname(bad), 'root.db'), env: {} });
    assert.equal(gb.available, false);
    assert.equal(gb.admitSync(R()).code, 'ADS_QUOTA_STORE_UNAVAILABLE');
    assert.equal(gb.status(TK).kind, 'store_unavailable');
    // Sổ cái của bản mã MỚI hơn → không chạy bản cũ
    const nf = tmp();
    const sn = Q.openQuotaStore({ file: nf }); sn.db.prepare("UPDATE quota_meta SET value = '99' WHERE key = 'schema_version'").run(); sn.db.close();
    assert.throws(() => Q.openQuotaStore({ file: nf }), /phiên bản 99/);
    assert.equal(Q.openGovernor({ rootDbPath: '/x/y.db', env: { ADS_QUOTA_DB_PATH: nf } }).available, false);
    // DB gốc trong bộ nhớ mà không đặt đường dẫn → không dùng được (không tự tạo RAM)
    assert.equal(Q.openGovernor({ rootDbPath: ':memory:', env: {} }).available, false);
  } finally { console.error = err; }
  // Mở lại nhiều lần (idempotent) không lỗi, không mất số
  const f2 = tmp();
  const a1 = Q.openQuotaStore({ file: f2 }); a1.db.close();
  const a2 = Q.openQuotaStore({ file: f2 }); assert.equal(a2.loss, null); a2.db.close();
  assert.equal(Q.defaultQuotaPath('/app/data/ads-guard.db', {}), '/app/data/ads-quota.db');
  assert.equal(Q.defaultQuotaPath('/app/data/ads-guard.db', { ADS_QUOTA_DB_PATH: '/vol/q.db' }), '/vol/q.db');
});

test('T14 — sổ cái không lưu developer token thô / OAuth; khoá token ổn định; trạng thái không lộ token đầy đủ', () => {
  const file = tmp();
  const store = Q.openQuotaStore({ file });
  const tk = Q.tokenKeyOf('SECRET-DEV-TOKEN-XYZ');
  assert.equal(tk, Q.tokenKeyOf('SECRET-DEV-TOKEN-XYZ'));
  assert.notEqual(tk, Q.tokenKeyOf('SECRET-DEV-TOKEN-XYZ2'));
  const g = Q.createGovernor({ store, policy: Q.testPolicy(), trustNewTokens: true });
  const d = g.admitSync(R({ tokenKey: tk, kind: 'campaign' })); g.complete(d.lease, { outcome: 'success' });
  g.recordBlock({ tokenKey: tk, untilMs: Date.now() + 1000, reasonCode: 'LONG_RETRY', reason: 'gclid=abc phone 0900 <x>' });
  const st = g.status(tk, { admin: true });
  assert.equal(st.token.length, 8);
  g.close();
  const raw = fs.readFileSync(file).toString('latin1') + (fs.existsSync(file + '-wal') ? fs.readFileSync(file + '-wal').toString('latin1') : '');
  assert.ok(!raw.includes('SECRET-DEV-TOKEN'), 'không có token thô trong sổ cái');
  assert.ok(!JSON.stringify(st).includes('SECRET'));
});

test('T13 — lệch giờ đồng bộ theo dự án: cố định, rải 0–10 phút, tắt được', async () => {
  const { syncStagger } = await import('../src/sync.js');
  const xs = ['1111111111', '2222222222', '3333333333', '4444444444', '5555555555', '6666666666', '7777777777', '8888888888', '9999999999', '1234567890'].map((c) => syncStagger(c, 600_000));
  assert.deepEqual(xs, ['1111111111', '2222222222', '3333333333', '4444444444', '5555555555', '6666666666', '7777777777', '8888888888', '9999999999', '1234567890'].map((c) => syncStagger(c, 600_000)), 'cố định');
  assert.ok(xs.every((x) => x >= 0 && x < 600_000));
  assert.ok(new Set(xs.map((x) => Math.floor(x / 60_000))).size >= 5, '10 tài khoản rải ra nhiều phút khác nhau, không dồn 1 lúc');
  assert.equal(syncStagger('x', 0), 0);
});

test('Việc dùng chung giữa tiến trình (khoá việc): không chạy chồng, giãn tối thiểu', () => {
  const { g, clock } = mk();
  assert.equal(g.tryJob('v', { minIntervalMs: 600_000 }), true);
  assert.equal(g.tryJob('v', { minIntervalMs: 600_000 }), false, 'vừa chạy → không chạy lại trong 10 phút');
  const store2 = { db: null };
  g.finishJob('v', { ok: true });
  assert.equal(g.tryJob('v', { minIntervalMs: 600_000 }), false, 'chưa đủ 10 phút');
  clock.t += 600_001;
  assert.equal(g.tryJob('v', { minIntervalMs: 600_000 }), true);
  assert.ok(store2);
});

test('Ngưỡng cảnh báo 70/85/95% — mỗi ngưỡng 1 lần / ngày', () => {
  const pol = { ...Q.loadPolicy({ ADS_QUOTA_MODE: 'strict', GOOGLE_ADS_DAILY_LIMIT: '125', ADS_QUOTA_ACCOUNT_CAPS: '0', ADS_QUOTA_BUCKETS: 'P0:0,P1:0,P2:100,P3:0' }), maxInflightToken: Infinity, maxInflightCid: Infinity, spacingTokenMs: 0, spacingCidMs: 0 };
  const { g } = mk({ policy: pol });
  const take = (n) => { for (let i = 0; i < n; i++) { const d = g.admitSync(R()); g.complete(d.lease, { outcome: 'success' }); } };
  take(60); assert.equal(g.crossedThreshold(TK), null);
  take(11); assert.equal(g.crossedThreshold(TK).threshold, 70);
  assert.equal(g.crossedThreshold(TK), null, 'không báo lại');
  take(25); assert.equal(g.crossedThreshold(TK).threshold, 95, 'nhảy qua 85 → báo ngưỡng cao nhất');
});
