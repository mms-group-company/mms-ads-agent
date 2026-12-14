// Xem trước số đơn và giá trị có thể khôi phục từ conversions_twin_backup — CHỈ ĐỌC (mở CSDL ở chế độ readOnly).
// node --no-warnings scripts/twin-restore-preview.js <đường-dẫn-file-sqlite> [số-dòng-liệt-kê]
// Không khôi phục gì. Việc khôi phục thật cần người duyệt và chạy riêng.
import { DatabaseSync } from 'node:sqlite';
import { twinRestorePreview } from '../src/twinrestore.js';

const [file, limit = '50'] = process.argv.slice(2);
if (!file) { console.error('Cách dùng: node --no-warnings scripts/twin-restore-preview.js <file.sqlite> [số-dòng]'); process.exit(2); }
const db = new DatabaseSync(file, { readOnly: true });
const p = twinRestorePreview(db, { limit: Number(limit) || 50 });
const vnd = (v) => new Intl.NumberFormat('vi-VN').format(Math.round(v || 0)) + ' ₫';
if (!p.table) { console.log('Không có bảng conversions_twin_backup — chưa từng dọn bản sinh đôi.'); process.exit(0); }
console.log(`Bảng lưu: ${p.total} dòng`);
console.log(`- Có thể khôi phục (đơn khác mã bị xoá nhầm): ${p.restorable} đơn, ${vnd(p.restorableValue)}`);
console.log(`- Gửi lặp cùng mã đơn (đúng là trùng): ${p.sameOrder}`);
console.log(`- Không có mã đơn (không tự khôi phục): ${p.noOrder}`);
for (const r of p.byName) console.log(`  · ${r.name}: ${r.orders} đơn, ${vnd(r.value)}`);
for (const r of p.rows) console.log(`  #${r.id} ${new Date(r.created_at).toISOString()} ${r.event_id} ${r.name} ${vnd(r.value)}${r.has_gclid ? ' (có gclid)' : ''}`);
db.close();
