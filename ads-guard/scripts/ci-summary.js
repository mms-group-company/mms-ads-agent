// Tổng kết kết quả test (TAP của node --test) cho GitHub Actions summary.
// node scripts/ci-summary.js <file.tap> "<tên job>" [--min-tests=N] [--no-skip]
//   --min-tests=N : ít hơn N test chạy → lỗi (vd. job giao diện lọc nhầm, không chạy test nào)
//   --no-skip     : có test bị bỏ qua → lỗi (job giao diện không được âm thầm bỏ qua)
// In markdown ra stdout; mã thoát 1 nếu file không có / có test lỗi / vi phạm 2 điều kiện trên.
import fs from 'node:fs';

const [file, title = 'Kiểm thử', ...flags] = process.argv.slice(2);
const minTests = Number((flags.find((f) => f.startsWith('--min-tests=')) || '').split('=')[1] || 0);
const noSkip = flags.includes('--no-skip');
const out = [`### ${title}`, ''];
let bad = false;

if (!file || !fs.existsSync(file)) {
  out.push(`❌ Không có kết quả test (\`${file || '?'}\`) — bước chạy test có thể đã dừng trước khi ghi kết quả. Xem log của bước "Chạy test".`);
  console.log(out.join('\n')); process.exit(1);
}
const tap = fs.readFileSync(file, 'utf8').split('\n');
const num = (k) => Number((tap.find((l) => l.startsWith(`# ${k} `)) || '').split(' ')[2] || 0);
const n = { tests: num('tests'), pass: num('pass'), fail: num('fail'), skipped: num('skipped'), todo: num('todo'), cancelled: num('cancelled') };

const failed = [], skipped = [];
for (const l of tap) {
  const m = /^(\s*)(not ok|ok) \d+ - (.*?)(?: # (SKIP|TODO)\b ?(.*))?$/.exec(l);
  if (!m) continue;
  if (m[2] === 'not ok' && !m[4]) failed.push(m[3]);
  if (m[4] === 'SKIP') skipped.push(`${m[3]}${m[5] ? ` — ${m[5]}` : ''}`);
}

out.push('| Tổng | ✅ Đạt | ❌ Lỗi | ⏭ Bỏ qua | ⛔ Huỷ |', '|---:|---:|---:|---:|---:|', `| ${n.tests} | ${n.pass} | ${n.fail} | ${n.skipped} | ${n.cancelled} |`, '');
if (n.fail || n.cancelled) { bad = true; out.push('**Test lỗi:**', ...failed.slice(0, 50).map((x) => `- ${x}`), ''); }
if (skipped.length) {
  out.push(noSkip ? '❌ **Có test bị bỏ qua (job này không cho phép bỏ qua):**' : '**Test bị bỏ qua (kèm lý do):**', ...skipped.map((x) => `- ${x}`), '');
  if (noSkip) bad = true;
}
if (n.tests < minTests) { bad = true; out.push(`❌ Chỉ chạy ${n.tests} test, cần ít nhất ${minTests} — bộ lọc test có thể sai.`, ''); }
if (!bad) out.push(`✅ ${n.pass}/${n.tests} test đạt${n.skipped ? ` (${n.skipped} bỏ qua, xem lý do ở trên)` : ''}.`);
console.log(out.join('\n'));
process.exit(bad ? 1 : 0);
