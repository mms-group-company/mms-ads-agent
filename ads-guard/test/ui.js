// Trợ giúp cho test giao diện (Playwright). Tên test giao diện bắt đầu bằng "[UI]" để CI tách job:
//   job "API & logic": --test-skip-pattern="\[UI\]"   job "Giao diện": --test-name-pattern="\[UI\]" + REQUIRE_UI=1
// REQUIRE_UI=1 → thiếu Playwright / trình duyệt là LỖI (không được âm thầm bỏ qua).
// Không đặt → máy chưa cài Playwright thì bỏ qua, kèm lý do (xem README, mục Chạy kiểm thử).
// UI_ARTIFACTS=<thư mục> → khi test giao diện lỗi, chụp màn hình mọi trang đang mở vào thư mục đó.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

export function loadChromium(t) {
  try { return createRequire(import.meta.url)('playwright').chromium; } catch (e) {
    if (process.env.REQUIRE_UI === '1') throw new Error(`REQUIRE_UI=1 nhưng không tải được Playwright: ${e.message}`);
    t.skip('Máy này chưa cài Playwright — cài theo README (mục Chạy kiểm thử) để chạy test giao diện');
    return null;
  }
}

// Chạy fn(newPage) với 1 trình duyệt; lỗi → chụp màn hình các trang rồi ném lỗi tiếp
export async function uiRun(t, fn) {
  const chromium = loadChromium(t);
  if (!chromium) return;
  // UI_CHROME=<đường dẫn> → dùng Chrome có sẵn trên máy (không cần tải trình duyệt của Playwright)
  const browser = await chromium.launch(process.env.UI_CHROME ? { executablePath: process.env.UI_CHROME } : {}), pages = [];
  const newPage = async (opts) => { const p = await browser.newPage(opts); pages.push(p); return p; };
  try { await fn(newPage); } catch (e) {
    const dir = process.env.UI_ARTIFACTS;
    if (dir) {
      fs.mkdirSync(dir, { recursive: true });
      const base = String(t.name).normalize('NFD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
      for (const [i, p] of pages.entries()) if (!p.isClosed()) await p.screenshot({ path: path.join(dir, `${base}-${i + 1}.png`), fullPage: true }).catch(() => {});
    }
    throw e;
  } finally { await browser.close(); }
}
