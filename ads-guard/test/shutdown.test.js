// Railway gửi SIGTERM cho bản cũ mỗi lần deploy: máy chủ phải đóng DB và thoát mã 0 (không bị báo "Deployment crashed")
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const serverJs = fileURLToPath(new URL('../src/server.js', import.meta.url));

test('SIGTERM: máy chủ tắt êm, thoát mã 0 và đóng DB', { timeout: 30_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-shutdown-'));
  const dbPath = path.join(dir, 'ads-guard.db');
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, ['--no-warnings', serverJs], {
    cwd: dir,
    env: { ...process.env, PORT: String(port), DB_PATH: dbPath, ENV_FILE: path.join(dir, 'none.env') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Máy chủ không khởi động:\n${out}`)), 20_000);
    child.stdout.on('data', () => { if (out.includes('chạy tại')) { clearTimeout(t); resolve(); } });
    child.on('exit', (c) => { clearTimeout(t); reject(new Error(`Thoát sớm (${c}):\n${out}`)); });
  });
  const exited = new Promise((resolve) => child.on('exit', (code, signal) => resolve({ code, signal })));
  child.kill('SIGTERM');
  const { code, signal } = await exited;
  assert.equal(signal, null, `bị giết bởi ${signal}:\n${out}`);
  assert.equal(code, 0, out);
  assert.match(out, /SIGTERM/);
  // DB đóng đúng cách: WAL đã gộp vào file chính
  assert.ok(!fs.existsSync(`${dbPath}-wal`) || fs.statSync(`${dbPath}-wal`).size === 0, 'còn WAL chưa gộp');
  fs.rmSync(dir, { recursive: true, force: true });
});
