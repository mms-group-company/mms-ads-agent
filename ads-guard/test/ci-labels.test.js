// Quy ước nhãn test giữa 2 job CI (.github/workflows/test.yml): test cần trình duyệt có tên BẮT ĐẦU bằng "[UI]".
// Job "API & logic" bỏ qua theo --test-skip-pattern="\[UI\]", job "Giao diện" chọn theo --test-name-pattern="\[UI\]".
// Nhãn khác ("[route + UI]", "[ui]", "UI:") lọt khỏi cả 2 bộ lọc: chạy ở job không có Playwright → âm thầm bị bỏ qua.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const dir = path.dirname(new URL(import.meta.url).pathname);
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.test.js') && f !== 'ci-labels.test.js');

test('Test dùng giao diện (uiRun / loadChromium) có tên bắt đầu bằng "[UI]"; không có nhãn UI kiểu khác', () => {
  const bad = [];
  for (const f of files) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    // Tách theo từng lời gọi test('...') cấp trên cùng
    const parts = src.split(/\ntest\(/).slice(1);
    for (const p of parts) {
      const name = (/^(['"`])((?:\\.|(?!\1).)*)\1/.exec(p) || [])[2] || '';
      const body = p.split(/\n\}\);?\n/)[0];
      const usesUi = /\b(uiRun|loadChromium)\(/.test(body);
      if (usesUi && !name.startsWith('[UI]')) bad.push(`${f}: "${name.slice(0, 60)}" dùng trình duyệt nhưng tên không bắt đầu bằng [UI]`);
      if (/\[[^\]]*\bUI\b[^\]]*\]/i.test(name) && !name.startsWith('[UI]')) bad.push(`${f}: "${name.slice(0, 60)}" dùng nhãn UI không chuẩn`);
    }
  }
  assert.deepEqual(bad, []);
});
