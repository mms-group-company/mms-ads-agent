// G7 Bước đầu Postgres / nhiều máy: bộ dịch SQL SQLite → Postgres, kiểm kê, lease việc nền
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
const { toPostgres, inventory, needsReturning } = await import('../src/dbdialect.js');
const { makeJobLock } = await import('../src/joblock.js');

test('dịch SQL: tham số, OR IGNORE, OR REPLACE có khoá, hàm, kiểu cột', () => {
  assert.equal(toPostgres("SELECT * FROM t WHERE a = ? AND b = '?' AND c = ?").sql, "SELECT * FROM t WHERE a = $1 AND b = '?' AND c = $2");
  assert.equal(toPostgres('INSERT OR IGNORE INTO t (a) VALUES (?)').sql, 'INSERT INTO t (a) VALUES ($1) ON CONFLICT DO NOTHING');
  const r = toPostgres('INSERT OR REPLACE INTO kv (k, v, at) VALUES (?,?,?)', { conflictKeys: { kv: ['k'] } });
  assert.equal(r.sql, 'INSERT INTO kv (k, v, at) VALUES ($1,$2,$3) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v, at = EXCLUDED.at');
  assert.equal(toPostgres('INSERT OR REPLACE INTO kv (k, v) VALUES (?,?)').manual, true, 'chưa biết khoá → sửa tay');
  assert.match(toPostgres('CREATE TABLE x (id INTEGER PRIMARY KEY AUTOINCREMENT, v REAL, n INTEGER)').sql, /id BIGSERIAL PRIMARY KEY, v DOUBLE PRECISION, n BIGINT/);
  assert.equal(toPostgres("SELECT IFNULL(a, 0), GROUP_CONCAT(name) FROM t WHERE name LIKE ?").sql, "SELECT COALESCE(a, 0), STRING_AGG((name)::text, ',') FROM t WHERE name ILIKE $1");
  assert.equal(toPostgres('PRAGMA journal_mode = WAL').skip, true);
  assert.equal(toPostgres("SELECT strftime('%H', x) FROM t").manual, true);
  assert.equal(needsReturning('INSERT INTO t (a) VALUES (1)'), true);
});

test('kiểm kê toàn bộ src: phần lớn tự dịch, có danh sách sửa tay', () => {
  const dir = path.join(import.meta.dirname, '..', 'src');
  const files = Object.fromEntries(fs.readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]));
  const r = inventory(files);
  assert.ok(r.statements > 1000, `có ${r.statements} câu`);
  assert.ok(r.auto / r.statements > 0.9, 'trên 90% câu dịch tự động được');
  assert.ok(r.manual > 0 && r.reasons['INSERT OR REPLACE'] > 0);
});

test('lease việc nền: 2 máy cùng DB → chỉ 1 máy chạy mỗi chu kỳ; máy chết thì máy kia nhận', () => {
  const db = new DatabaseSync(':memory:');
  let t = 1_000_000;
  const a = makeJobLock(db, { node: 'A', clock: () => t }), b = makeJobLock(db, { node: 'B', clock: () => t });
  assert.equal(a.acquire('job1', 60_000), true);
  assert.equal(b.acquire('job1', 60_000), false, 'A đang giữ');
  t += 61_000;
  assert.equal(a.acquire('job1', 60_000), true, 'A giữ tiếp chu kỳ sau');
  t += 30_000;
  assert.equal(b.acquire('job1', 60_000), false);
  t += 31_000; // A không gia hạn (chết) → hết hạn
  assert.equal(b.acquire('job1', 60_000), true);
  assert.equal(a.list()[0].holder, 'B'); assert.equal(a.list()[0].runs, 3);
});

test('lease.run: chạy xong nhả lease', async () => {
  const db = new DatabaseSync(':memory:');
  const a = makeJobLock(db, { node: 'A' }), b = makeJobLock(db, { node: 'B' });
  assert.deepEqual(await a.run('x', 60_000, async () => 7), { result: 7 });
  assert.deepEqual(await b.run('x', 60_000, async () => 8), { result: 8 });
});
