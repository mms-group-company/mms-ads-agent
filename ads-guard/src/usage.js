// Giai đoạn 5: đo người dùng dùng app thế nào (kế hoạch UX, mục 9).
// Sự kiện nội bộ ẩn danh, lưu ngay trong SQLite của từng dự án, KHÔNG gửi ra ngoài:
//   view = mở trang / tab · act = bấm hành động chính (nút có busy(), hộp xác nhận) · list = số việc đang hiện · err = lỗi JS
// Không lưu tên, email, IP: người dùng chỉ là mã băm (đổi muối là không nối lại được), tự xoá sau 90 ngày.
import crypto from 'node:crypto';

const DAY = 86_400_000;
const KEEP = 90 * DAY;
const KINDS = new Set(['view', 'act', 'list', 'err']);
const clip = (s, n) => String(s ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, n);
// Bỏ số điện thoại / email / dãy số dài khỏi chữ trên nút và lỗi — không giữ dữ liệu cá nhân
const scrub = (s) => s.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '…@…').replace(/\+?\d[\d .-]{6,}\d/g, '#');

export function makeUsage(db, { salt = '', now = () => Date.now() } = {}) {
  db.exec(`CREATE TABLE IF NOT EXISTS ui_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, u TEXT, s TEXT, kind TEXT, page TEXT, tab TEXT, action TEXT, n INTEGER
  ); CREATE INDEX IF NOT EXISTS ui_events_at ON ui_events (at);`);
  const ins = db.prepare('INSERT INTO ui_events (at, u, s, kind, page, tab, action, n) VALUES (?,?,?,?,?,?,?,?)');
  let lastPrune = 0;
  const userKey = (user) => crypto.createHash('sha256').update(salt + '|' + (user?.id ?? 'owner') + '|' + (user?.role || '')).digest('hex').slice(0, 12);

  function record(user, b = {}) {
    const kind = String(b.k || b.kind || '');
    if (!KINDS.has(kind)) throw new Error('Loại sự kiện không hợp lệ');
    const page = clip(b.p ?? b.page, 60).replace(/^\/c\/[^/]+/, '') || '/';
    if (!/^\/[\w/-]*$/.test(page)) throw new Error('Trang không hợp lệ');
    const t = now();
    ins.run(t, userKey(user), clip(b.s, 16), kind, page, clip(b.t ?? b.tab, 40) || null, scrub(clip(b.a ?? b.action, kind === 'err' ? 160 : 60)) || null,
      Number.isFinite(+b.n) ? Math.max(0, Math.min(10_000, Math.round(+b.n))) : null);
    if (t - lastPrune > DAY) { lastPrune = t; db.prepare('DELETE FROM ui_events WHERE at < ?').run(t - KEEP); }
    return { ok: true };
  }

  // Dữ liệu thô trong khoảng (để gộp nhiều dự án ở báo cáo agency)
  const rows = (days = 30) => db.prepare('SELECT at, u, s, kind, page, tab, action, n FROM ui_events WHERE at >= ? ORDER BY at, id').all(now() - days * DAY);
  return { record, rows, userKey };
}

// Hành động "chính" (mục 9: số lần bấm từ Tổng quan tới việc): chặn IP, duyệt đề xuất, gọi / xử lý khách, việc cần làm
const MAIN = /chặn|duyệt|áp dụng|thành khách|chốt đơn|rác|làm ngay|giao việc|hoãn|bỏ qua|phủ định|gọi/i;
const COACH_ACTS = /làm ngay|đã làm|^xong|giao việc|hoãn|bỏ qua|xem nguyên nhân|^mở|kiểm tra|sửa|duyệt|phủ định/i;
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// Gộp sự kiện của nhiều dự án thành báo cáo mục 9. clients: [{ name, rows, created, firstData, start }]
export function usageReport(clients, { days = 30, pages = [] } = {}) {
  const all = clients.flatMap((c) => c.rows.map((r) => ({ ...r, ws: c.name })));
  const users = new Set(all.map((r) => r.u));
  // Trang: lượt mở, số người mở, % người dùng
  const byPage = new Map();
  for (const r of all.filter((x) => x.kind === 'view')) {
    const p = byPage.get(r.page) || { page: r.page, views: 0, users: new Set() };
    p.views++; p.users.add(r.u); byPage.set(r.page, p);
  }
  for (const p of pages) if (!byPage.has(p)) byPage.set(p, { page: p, views: 0, users: new Set() });
  const pageRows = [...byPage.values()].map((p) => ({ page: p.page, views: p.views, users: p.users.size, share: users.size ? p.users.size / users.size : 0 }))
    .sort((a, b) => b.users - a.users || b.views - a.views);
  // Việc được xử lý: bấm trên trang Việc cần làm ÷ số việc đang hiện (lấy số lớn nhất mỗi người mỗi tuần)
  const shown = new Map();
  for (const r of all.filter((x) => x.kind === 'list' && x.page === '/coach')) {
    const k = r.u + '|' + Math.floor(r.at / (7 * 86_400_000)); shown.set(k, Math.max(shown.get(k) || 0, r.n || 0));
  }
  const handled = all.filter((r) => r.kind === 'act' && r.page === '/coach' && COACH_ACTS.test(r.action || '')).length;
  const shownSum = [...shown.values()].reduce((a, b) => a + b, 0);
  // Số lần bấm từ Tổng quan tới hành động chính (theo phiên, mỗi người)
  const steps = [], last = new Map();
  for (const r of all) {
    const k = r.ws + '|' + r.u + '|' + r.s;
    if (r.kind === 'view' && r.page === '/') { last.set(k, 0); continue; }
    if (!last.has(k)) continue;
    if (r.kind === 'view') last.set(k, last.get(k) + 1);
    else if (r.kind === 'act') { last.set(k, last.get(k) + 1); if (MAIN.test(r.action || '')) { steps.push(last.get(k)); last.delete(k); } }
  }
  const errs = new Map();
  for (const r of all.filter((x) => x.kind === 'err')) { const k = r.page + ' · ' + (r.action || ''); errs.set(k, (errs.get(k) || 0) + 1); }
  const acts = new Map();
  for (const r of all.filter((x) => x.kind === 'act')) { const k = r.page + ' · ' + (r.action || ''); acts.set(k, (acts.get(k) || 0) + 1); }
  // Thời gian đến số liệu đầu tiên + tỉ lệ hoàn tất Kết nối (dự án tạo trong khoảng)
  const since = Date.now() - days * 86_400_000;
  const fresh = clients.filter((c) => c.created && c.created >= since);
  const ttf = fresh.filter((c) => c.firstData && c.firstData >= c.created).map((c) => (c.firstData - c.created) / 60_000);
  const old7 = fresh.filter((c) => Date.now() - c.created >= 7 * 86_400_000);
  const startDone = (list) => list.filter((c) => c.start && c.start.total && c.start.done >= c.start.total - 1).length;
  return {
    days, users: users.size, events: all.length,
    metrics: [
      { key: 'ttf', label: 'Thời gian đến số liệu đầu tiên (trung vị)', value: median(ttf), unit: 'phút', target: '≤ 15 phút', ok: median(ttf) == null ? null : median(ttf) <= 15, n: ttf.length },
      { key: 'start', label: 'Dự án mới xong Kết nối (thiếu tối đa 1 bước) sau 7 ngày', value: old7.length ? startDone(old7) / old7.length : null, unit: '%', target: '≥ 80%', ok: old7.length ? startDone(old7) / old7.length >= 0.8 : null, n: old7.length },
      { key: 'handled', label: 'Việc được xử lý (Làm ngay / Giao / Hoãn / Bỏ qua ÷ việc hiện ra)', value: shownSum ? handled / shownSum : null, unit: '%', target: '≥ 60%/tuần', ok: shownSum ? handled / shownSum >= 0.6 : null, n: shownSum },
      { key: 'steps', label: 'Số lần bấm từ Tổng quan tới hành động chính (trung vị)', value: median(steps), unit: 'lần', target: '≤ 3', ok: median(steps) == null ? null : median(steps) <= 3, n: steps.length },
      { key: 'unused', label: 'Trang có < 5% người dùng mở', value: users.size ? pageRows.filter((p) => p.share < 0.05).length : null, unit: 'trang', target: 'Xem xét chuyển vào Chuyên gia', ok: null, n: pageRows.length },
      { key: 'err', label: 'Lỗi giao diện bắt được', value: [...errs.values()].reduce((a, b) => a + b, 0), unit: 'lỗi', target: '0', ok: ![...errs.values()].length, n: null },
    ],
    pages: pageRows,
    unused: users.size ? pageRows.filter((p) => p.share < 0.05).map((p) => p.page) : [],
    topActions: [...acts].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, n]) => ({ action: k, n })),
    errors: [...errs].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, n]) => ({ error: k, n })),
  };
}
