// Sổ cái hạn mức Google Ads dùng chung giữa NHIỀU TIẾN TRÌNH trên cùng 1 file SQLite (T01, T02, T04, T05).
// Không gọi mạng: mỗi tiến trình phụ giả lập fetch. Sổ cái nằm trong thư mục tạm, xoá sau test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
process.env.ENV_FILE = '/nonexistent';
const Q = await import('../src/adsquota.js');

const WORKER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'quota-worker.mjs');
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'adsq-')), 'ads-quota.db');
function run(args) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
    const p = spawn(process.execPath, ['--no-warnings', WORKER, JSON.stringify(args)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let o = '', e = '';
    p.stdout.on('data', (d) => { o += d; }); p.stderr.on('data', (d) => { e += d; });
    p.on('close', (code) => { const line = o.trim().split('\n').filter(Boolean).pop(); try { resolve({ code, ...JSON.parse(line) }); } catch { reject(new Error(`worker lỗi (${code}): ${e || o}`)); } });
  });
}
const TK = Q.tokenKeyOf('DEV');

test('T02 — 2 tiến trình × 50 người gọi tranh vé trên cùng file, cap = 10: tối đa 10 vé, không mất số, tổng khớp mọi chiều', async () => {
  const file = tmp();
  Q.openQuotaStore({ file }).db.close(); // tạo + nâng cấp sổ cái trước
  const startAt = Date.now() + 400;
  const common = { file, token: TK, startAt, n: 50, cids: ['111', '222', '333'], buckets: ['P2'], policy: { cap: 10, buckets: { P0: 0, P1: 0, P2: 10, P3: 0 }, accountCaps: false } };
  const [a, b] = await Promise.all([run({ ...common, mode: 'race' }), run({ ...common, mode: 'race' })]);
  assert.equal(a.ok + b.ok, 10, `đúng 10 vé (A ${a.ok}, B ${b.ok})`);
  assert.equal(a.denied + b.denied, 90, 'còn lại bị từ chối cục bộ (không gọi Google)');
  assert.equal(a.other + b.other, 0);
  const s = Q.openQuotaStore({ file });
  const day = Q.ptDay(Date.now());
  const agg = (b2, acct) => s.db.prepare('SELECT ops FROM quota_usage_agg WHERE token_key = ? AND pt_day = ? AND bucket = ? AND acct = ?').get(TK, day, b2, acct)?.ops || 0;
  assert.equal(agg('*', '*'), 10);
  assert.equal(agg('P2', '*'), 10);
  const u = s.db.prepare('SELECT SUM(requests_dispatched) r, SUM(estimated_ops) o, SUM(blocked_requests) bl, SUM(ok) k FROM quota_usage_daily WHERE token_key = ? AND pt_day = ?').get(TK, day);
  assert.deepEqual({ ...u }, { r: 10, o: 10, bl: 90, k: 10 });
  const byCid = s.db.prepare("SELECT SUM(estimated_ops) o FROM quota_usage_daily WHERE token_key = ? AND pt_day = ? GROUP BY customer_key").all(TK, day).reduce((x, r) => x + r.o, 0);
  const byTenant = s.db.prepare("SELECT SUM(estimated_ops) o FROM quota_usage_daily WHERE token_key = ? AND pt_day = ? GROUP BY tenant_key").all(TK, day).reduce((x, r) => x + r.o, 0);
  const byKind = s.db.prepare("SELECT SUM(estimated_ops) o FROM quota_usage_daily WHERE token_key = ? AND pt_day = ? GROUP BY kind").all(TK, day).reduce((x, r) => x + r.o, 0);
  assert.deepEqual([byCid, byTenant, byKind], [10, 10, 10], 'tổng theo tài khoản / khách / loại khớp tổng');
  assert.equal(s.db.prepare("SELECT COUNT(*) n FROM quota_reservation WHERE state = 'done'").get().n, 10);
  s.db.close();
});

test('T01 — tiến trình A nhận 429 "Retry in 2703 seconds" rồi thoát; tiến trình B mở cùng sổ cái: 0 lệnh tới Google (đọc, ghi, dò phiên bản), giữ số đếm; quá hạn → đúng 1 lệnh đọc thăm dò, không phát lại lệnh ghi', async () => {
  const file = tmp();
  const A = await run({ mode: 'google', file, script: 'quota2703', steps: ['read'] });
  assert.equal(A.res.read, 'ADS_QUOTA');
  assert.equal(A.calls.length, 1);
  const B = await run({ mode: 'google', file, script: 'ok', steps: ['read', 'write', 'version'] });
  assert.equal(B.calls.length, 0, 'B không gọi Google lần nào');
  assert.deepEqual([B.res.read, B.res.write], ['ADS_QUOTA', 'ADS_QUOTA']);
  assert.equal(B.res.version, 'ok', 'dò phiên bản không chạy (không đổi phiên bản) khi đang bị ngắt');
  assert.equal(B.res.status.blocked, true);
  assert.equal(B.res.status.calls, 1, 'giữ số lệnh đã gửi trong ngày PT');
  assert.ok(B.res.status.blockedCalls >= 2, 'đếm lệnh bị chặn');
  assert.ok(B.res.status.until >= Date.now() + 2600_000);
  // Sau hạn: 3 tiến trình… ở đây 1 tiến trình C với nhiều lệnh đọc khác nhau cùng lúc + 1 lệnh ghi: lệnh đầu tiên là thăm dò đọc, chạy MỘT MÌNH
  const C = await run({ mode: 'google', file, script: 'slowok', delay: 150, offsetMs: 2710_000, steps: ['many'], n: 5, base: 100 });
  const calls = C.calls.sort((x, y) => x.start - y.start);
  assert.equal(calls.length, 5);
  assert.ok(calls.every((c) => !c.write), 'không phát lại lệnh ghi đã bị chặn');
  assert.ok(calls[1].start >= calls[0].end, 'lệnh thăm dò chạy một mình, các lệnh khác chờ tới khi nó xong');
  assert.ok(C.res.many.every((x) => x === 'ok'));
  assert.equal(C.res.status.blocked, false);
  assert.equal(C.res.status.stage, 'CLOSED');
});

test('T05 — 2 tiến trình × 50 lệnh đọc chờ lúc Google mở lại → chỉ 1 lệnh thăm dò, không dồn dập', async () => {
  const file = tmp();
  const s = Q.openQuotaStore({ file });
  const g = Q.createGovernor({ store: s, policy: Q.testPolicy(), trustNewTokens: true });
  g.recordBlock({ tokenKey: TK, scope: 'token', untilMs: Date.now() + 600, reasonCode: 'LONG_RETRY', needsProbe: true });
  g.recordBlock({ tokenKey: TK, scope: 'token', untilMs: Date.now() + 100, reasonCode: 'SHORT_RETRY', needsProbe: false }); // 429 ngắn hơn đến sau không rút ngắn hạn
  assert.ok(g.status(TK).until >= Date.now() + 400);
  g.close();
  const startAt = Date.now() + 900;
  const [a, b] = await Promise.all([
    run({ mode: 'google', file, script: 'slowok', delay: 250, startAt, steps: ['many'], n: 50, base: 1000 }),
    run({ mode: 'google', file, script: 'slowok', delay: 250, startAt, steps: ['many'], n: 50, base: 5000 }),
  ]);
  const all = [...a.calls, ...b.calls].sort((x, y) => x.start - y.start);
  assert.equal(all.length, 100);
  const firstEnd = all[0].end;
  assert.equal(all.filter((c) => c.start < firstEnd).length, 1, 'trong lúc thăm dò chỉ có đúng 1 lệnh tới Google (cả 2 tiến trình)');
  assert.ok([...a.res.many, ...b.res.many].every((x) => x === 'ok'));
});

test('T04 — tiến trình chết sau khi cấp vé: số đã ghi nợ còn nguyên, vé hết hạn an toàn, không hoàn lại', async () => {
  const file = tmp();
  const r = await run({ mode: 'crash', file, token: TK });
  assert.equal(r.ok, true);
  assert.equal(r.code, 9);
  const s = Q.openQuotaStore({ file });
  let t = Date.now();
  const g = Q.createGovernor({ store: s, policy: Q.testPolicy({ maxInflightToken: 1, leaseMs: 135_000 }), trustNewTokens: true, now: () => t });
  const day = Q.ptDay(t);
  assert.equal(s.db.prepare("SELECT ops FROM quota_usage_agg WHERE token_key = ? AND pt_day = ? AND bucket = '*' AND acct = '*'").get(TK, day).ops, 3);
  const req = { tokenKey: TK, cid: '111', bucket: 'P2', kind: 'x', op: 'read', ops: 1 };
  assert.equal(g.admitSync(req).waitKind, 'token', 'vé của tiến trình đã chết vẫn tính là đang chạy tới khi hết hạn');
  t += 136_000;
  const d = g.admitSync(req);
  assert.ok(d.ok, 'hết hạn vé → cấp tiếp');
  g.complete(d.lease, { outcome: 'success' });
  g.sweep();
  assert.equal(s.db.prepare("SELECT state FROM quota_reservation WHERE estimated_ops = 3").get().state, 'expired');
  assert.equal(s.db.prepare("SELECT ops FROM quota_usage_agg WHERE token_key = ? AND pt_day = ? AND bucket = '*' AND acct = '*'").get(TK, day).ops, 4, 'không hoàn credit của vé chết');
  g.close();
});
