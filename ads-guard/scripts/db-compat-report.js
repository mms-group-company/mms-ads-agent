#!/usr/bin/env node
// G7.1 Kiểm kê SQL: bao nhiêu câu tự dịch sang Postgres được, bao nhiêu phải sửa tay (theo file). Chạy: node scripts/db-compat-report.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inventory } from '../src/dbdialect.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const files = Object.fromEntries(fs.readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]));
const r = inventory(files);
console.log(`Câu SQL: ${r.statements} · tự dịch: ${r.auto} · cần sửa tay: ${r.manual} · bỏ qua (PRAGMA): ${r.skipped}`);
console.log('\nLý do cần sửa tay:');
for (const [k, v] of Object.entries(r.reasons).sort((a, b) => b[1] - a[1])) console.log(`  ${String(v).padStart(4)}  ${k}`);
console.log('\nFile nhiều câu cần sửa tay nhất:');
for (const [f, x] of Object.entries(r.byFile).filter(([, x]) => x.manual).sort((a, b) => b[1].manual - a[1].manual).slice(0, 15)) console.log(`  ${String(x.manual).padStart(4)}/${String(x.statements).padEnd(4)} ${f}`);
