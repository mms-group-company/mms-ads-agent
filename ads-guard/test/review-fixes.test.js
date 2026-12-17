// Hồi quy cho các lỗi tìm thấy khi rà soát toàn bộ mã nguồn (12/2026)
process.env.ENV_FILE = '/nonexistent';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { execFileSync } from 'node:child_process';

const { openDb } = await import('../src/db.js');
const { makeRules } = await import('../src/rules.js');
const { makeAdsScript } = await import('../src/adsScript.js');
const { snapshot, unpack, copyInto } = await import('../src/backup.js');
const { parseMoney } = await import('../src/revenue.js');
const { resolvesPublic, safeFetch } = await import('../src/safefetch.js');
const Q = await import('../src/adsquota.js');

const mkSettings = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (o) => { for (const [k, v] of Object.entries(o)) v === null ? m.delete(k) : m.set(k, String(v)); } }; };

test('Tạm dừng giao cho Script, báo kết quả SAU giờ hết hạn → vẫn ghi "done" và tự bật lại chiến dịch', async () => {
  const db = openDb(':memory:'), settings = mkSettings();
  const as = makeAdsScript({ db, settings });
  settings.set({ _scriptLastAt: String(Date.now()), _scriptVersion: '19' });
  const rules = makeRules({ db, settings, adsScript: as }); as.setRules(rules);
  const t0 = Date.now();
  db.prepare(`INSERT INTO rule_actions (rule, kind, campaign_id, campaign_name, params, reason, dedupe, status, auto, created_at, decided_at, resume_at)
    VALUES ('surge','pause','C1','C1','{"hours":1}','x','surge|C1|1','approved',1,?,?,?)`).run(t0, t0, t0 + 3600_000);
  const q = rules.scriptQueue({ now: t0 + 50 * 60_000 });
  assert.equal(q.length, 1);
  await rules.tick(t0 + 61 * 60_000);   // đã quá giờ bật lại nhưng Script đang giữ lệnh → chưa được hết hạn
  assert.equal(db.prepare('SELECT status FROM rule_actions WHERE id = ?').get(q[0].id).status, 'approved');
  as.code('http://x');
  const body = JSON.stringify({ key: settings.get('_scriptKey'), results: [{ id: q[0].id, ok: true, message: 'Đã tạm dừng' }] });
  const req = (async function* () { yield body; })(); req.method = 'POST';
  await as.handle(req, { writeHead() {}, end() {} }, new URL('http://x/api/ads-script/action-result'));
  await rules.tick(t0 + 3 * 3600_000);
  const rows = db.prepare('SELECT kind, status FROM rule_actions ORDER BY id').all().map((r) => `${r.kind}:${r.status}`);
  assert.equal(rows[0], 'pause:done');
  assert.ok(rows.some((r) => r.startsWith('enable:')), 'phải tạo lệnh bật lại: ' + rows.join(','));
});

test('Tạm dừng chưa ai nhận, quá giờ → hết hạn như cũ', async () => {
  const db = openDb(':memory:'), settings = mkSettings();
  const rules = makeRules({ db, settings, adsScript: null });
  const t0 = Date.now();
  db.prepare(`INSERT INTO rule_actions (rule, kind, campaign_id, campaign_name, params, reason, dedupe, status, auto, created_at, decided_at, resume_at)
    VALUES ('surge','pause','C1','C1','{"hours":1}','x','surge|C1|2','approved',1,?,?,?)`).run(t0, t0, t0 + 3600_000);
  await rules.tick(t0 + 61 * 60_000);
  assert.equal(db.prepare('SELECT status FROM rule_actions').get().status, 'expired');
});

test('Khôi phục bản sao lưu KHÔNG xóa khóa ký webhook đang dùng', () => {
  const live = new DatabaseSync(':memory:');
  live.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER); CREATE TABLE leads (id INTEGER PRIMARY KEY)');
  live.prepare("INSERT INTO settings VALUES ('hookSig.revenue','SECRET',0),('x','1',0)").run();
  copyInto(live, unpack(snapshot(live)));
  assert.equal(live.prepare("SELECT value FROM settings WHERE key = 'hookSig.revenue'").get()?.value, 'SECRET');
});

test('Đọc số tiền viết tắt: 15tr5, 2 tỷ', () => {
  assert.equal(parseMoney('15tr5'), 15_500_000);
  assert.equal(parseMoney('2tr500'), 2_500_000);
  assert.equal(parseMoney('15tr'), 15_000_000);
  assert.equal(parseMoney('2 tỷ'), 2_000_000_000);
  assert.equal(parseMoney('1,5 tỷ'), 1_500_000_000);
  assert.equal(parseMoney('15.000.000 ₫'), 15_000_000);
  assert.equal(parseMoney('500k'), 500_000);
});

test('Tải trang an toàn: chặn tên miền trỏ về IP nội bộ và chuyển hướng tới địa chỉ nội bộ', async () => {
  const at = (ip) => async () => [{ address: ip }];
  assert.equal(await resolvesPublic('https://127.0.0.1.nip.io/', at('127.0.0.1')), false);
  assert.equal(await resolvesPublic('http://169.254.169.254/latest/meta-data/'), false);
  assert.equal(await resolvesPublic('https://a.vn/', at('::ffff:10.0.0.1')), false);
  assert.equal(await resolvesPublic('https://a.vn/', at('104.20.23.154')), true);
  const seen = [];
  const f = async (u) => { seen.push(u); return { status: 302, headers: new Map([['location', 'http://169.254.169.254/x']]) }; };
  await assert.rejects(safeFetch('https://203.0.113.10/start', {}, f), /không công khai/);
  assert.deepEqual(seen, ['https://203.0.113.10/start'], 'không được gọi tới địa chỉ nội bộ');
});

test('Nâng cấp sổ hạn mức v1→v2 ngay sau 0h PT (máy dừng qua nửa đêm) không báo nhầm "mất sổ"', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qmig-')), file = path.join(dir, 'ads-quota.db');
  // Tạo sổ v1 bằng mã của PR #121 (commit 7a8e5a2) nếu lịch sử git có sẵn; không có thì bỏ qua
  let v1src = '';
  try { v1src = execFileSync('git', ['show', '7a8e5a2:ads-guard/src/adsquota.js'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { /* bản sao nông */ }
  if (!v1src) return;
  const v1file = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'src', `.adsquota-v1-${process.pid}.mjs`);
  fs.writeFileSync(v1file, v1src);
  try {
    const v1 = await import(v1file);
    let T = Date.parse('2026-12-16T08:30:00Z'); const now = () => T;      // 00:30 PT
    const g1 = v1.createGovernor({ store: v1.openQuotaStore({ file, now }), policy: v1.testPolicy(), now, trustNewTokens: true });
    const tk = v1.tokenKeyOf('devtok');
    for (let i = 0; i < 50; i++) { const r = g1.admitSync({ tokenKey: tk, op: 'read', bucket: 'P2', ops: 1, kind: 'x' }); g1.complete(r.lease, { outcome: 'success' }); }
    T = Date.parse('2026-12-17T07:50:00Z');                                // 23:50 PT
    for (let i = 0; i < 5; i++) { const r = g1.admitSync({ tokenKey: tk, op: 'read', bucket: 'P2', ops: 1, kind: 'x' }); g1.complete(r.lease, { outcome: 'success' }); }
    g1.close();
    T = Date.parse('2026-12-17T08:31:00Z');                                // nâng cấp lúc 00:31 PT hôm sau
    const s2 = Q.openQuotaStore({ file, now });
    assert.equal(s2.loss ?? null, null);
    s2.db.close();
  } finally { fs.rmSync(v1file, { force: true }); fs.rmSync(dir, { recursive: true, force: true }); }
});
