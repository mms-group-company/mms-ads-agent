// G7.2 Bước 1 để chạy nhiều máy: "thuê" việc nền theo tên (lease). Mỗi lần đến giờ, máy nào giành được lease mới chạy việc đó;
// máy chết thì lease hết hạn sau ttl và máy khác nhận. Cùng 1 câu SQL chạy trên SQLite (1 máy, luôn giành được) và Postgres (nhiều máy).
// Bật bằng MULTI_NODE=1 (mặc định tắt: chạy như cũ, không ghi gì thêm).
import crypto from 'node:crypto';
import os from 'node:os';

export const NODE_ID = `${os.hostname().slice(0, 40)}:${process.pid}:${crypto.randomBytes(3).toString('hex')}`;

export function makeJobLock(db, { node = NODE_ID, clock = Date.now } = {}) {
  db.exec('CREATE TABLE IF NOT EXISTS job_leases (name TEXT PRIMARY KEY, holder TEXT, until INTEGER, runs INTEGER DEFAULT 0, last_at INTEGER)');
  // Giành lease: chưa ai giữ / hết hạn / chính mình đang giữ → nhận (1 câu UPSERT có điều kiện, an toàn khi 2 máy cùng lúc)
  function acquire(name, ttl) {
    const now = clock();
    const r = db.prepare(`INSERT INTO job_leases (name, holder, until, runs, last_at) VALUES (?, ?, ?, 1, ?)
      ON CONFLICT (name) DO UPDATE SET holder = excluded.holder, until = excluded.until, runs = job_leases.runs + 1, last_at = excluded.last_at
      WHERE job_leases.until < ? OR job_leases.holder = excluded.holder`).run(name, node, now + ttl, now, now);
    return r.changes > 0;
  }
  function release(name) { db.prepare('UPDATE job_leases SET until = 0 WHERE name = ? AND holder = ?').run(name, node); }
  // Chạy fn nếu giành được lease; giữ lease tới khi xong (ttl là thời gian tối đa 1 lần chạy)
  async function run(name, ttl, fn) {
    if (!acquire(name, ttl)) return { skipped: true };
    try { return { result: await fn() }; } finally { release(name); }
  }
  const list = () => db.prepare('SELECT name, holder, until, runs, last_at FROM job_leases ORDER BY name').all();
  return { acquire, release, run, list, node };
}
