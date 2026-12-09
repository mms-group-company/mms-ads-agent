// TẠM THỜI — kiểm chứng CI báo đỏ (issue #8). Commit sau sẽ xoá file này.
import { test } from 'node:test';
import assert from 'node:assert/strict';
const { uiRun } = await import('./ui.js');

test('canary: test logic cố ý lỗi để kiểm chứng CI báo đỏ', () => {
  assert.equal(1 + 1, 3, 'cố ý lỗi');
});

test('[UI] canary: test giao diện cố ý lỗi để kiểm chứng ảnh chụp màn hình', async (t) => {
  await uiRun(t, async (newPage) => {
    const page = await newPage();
    await page.setContent('<h1>CI canary — trang này phải được chụp lại</h1>');
    assert.equal(await page.textContent('h1'), 'không khớp', 'cố ý lỗi');
  });
});
