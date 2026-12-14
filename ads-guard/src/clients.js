// Danh sách khách hàng của agency. Mỗi khách: 1 file CSDL riêng (data/clients/<ten>.db), dashboard riêng /c/<ten>/,
// link báo cáo riêng /r/<mã>. Hệ thống gốc (MMS) là khách hàng mặc định, đường dẫn "/".
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { openDb } from './db.js';
import { makeSettings } from './settings.js';
import { baseConfig } from './config.js';
import { makeWorkspace } from './workspace.js';
import { INDUSTRIES } from './benchmark.js';

const token = () => crypto.randomBytes(18).toString('base64url');
export const TRASH_DAYS = 7;
const DAY = 86400_000;

// "Nội thất An Phát" → "noi-that-an-phat"
export function slugify(name) {
  return String(name).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'khach-hang';
}

export function makeClients({ rootDb, rootDbPath, root, rootSettings, monitorFetch = null, aiFetch = null, webFetch = null, adsApi = null, background = true, onCreate = () => {} }) {
  rootDb.exec(`CREATE TABLE IF NOT EXISTS clients (
    id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT UNIQUE, name TEXT, website TEXT,
    report_token TEXT, report_emails TEXT DEFAULT '', report_weekly INTEGER DEFAULT 1, report_monthly INTEGER DEFAULT 1,
    created_at INTEGER, archived INTEGER DEFAULT 0
  )`);
  // Ngành nghề (so sánh mặt bằng ngành) + có hiện phần so sánh trong báo cáo gửi khách không
  const cols = rootDb.prepare('PRAGMA table_info(clients)').all().map((c) => c.name);
  if (!cols.includes('industry')) rootDb.exec("ALTER TABLE clients ADD COLUMN industry TEXT DEFAULT ''");
  if (!cols.includes('bench_report')) rootDb.exec('ALTER TABLE clients ADD COLUMN bench_report INTEGER DEFAULT 1');
  // Thùng rác: đã bấm xóa → giữ TRASH_DAYS ngày (khôi phục được), hết hạn mới xóa hẳn (xem purgeDue)
  if (!cols.includes('deleted_at')) rootDb.exec('ALTER TABLE clients ADD COLUMN deleted_at INTEGER');
  // Hàng của hệ thống gốc (slug rỗng) để dùng chung cơ chế báo cáo
  if (!rootDb.prepare("SELECT 1 FROM clients WHERE slug = ''").get()) {
    rootDb.prepare("INSERT INTO clients (slug, name, website, report_token, created_at) VALUES ('', '', '', ?, ?)").run(token(), Date.now());
  }
  const dir = rootDbPath === ':memory:' ? null : path.join(path.dirname(path.resolve(rootDbPath)), 'clients');
  const live = new Map(); // id → workspace
  const rootRow = () => rootDb.prepare("SELECT * FROM clients WHERE slug = ''").get();
  const row = (id) => rootDb.prepare('SELECT * FROM clients WHERE id = ?').get(id);
  // Website chính của agency: 1 dự án do chủ chọn (lưu id ở agency.mainClient). Chưa chọn / dự án đã lưu trữ → dự án gốc "/".
  // Chỉ là đánh dấu: dữ liệu mọi dự án giữ nguyên chỗ; dự án được chọn đứng đầu danh sách và mở mặc định khi đăng nhập.
  function mainId() {
    const id = Number(rootSettings.get('agency.mainClient') || 0);
    const r = id ? row(id) : null;
    return r && r.slug && !r.archived ? r.id : rootRow().id;
  }
  function setMain(id) {
    const r = row(Number(id));
    if (!r) throw new Error('Không tìm thấy dự án');
    if (r.archived) throw new Error('Dự án đã lưu trữ — khôi phục trước khi đặt làm website chính');
    rootSettings.set({ 'agency.mainClient': r.slug ? String(r.id) : '' });
    return { id: r.id, name: displayName(r) };
  }
  const displayName = (r) => r.name || rootSettings.get('agency.name') || (mainId() === r.id ? 'Website chính' : 'Dự án gốc');

  function open(r) {
    if (live.has(r.id)) return live.get(r.id);
    if (dir) fs.mkdirSync(dir, { recursive: true });
    const db = openDb(dir ? path.join(dir, `${r.slug}.db`) : ':memory:');
    const settings = makeSettings(db, { parent: rootSettings, target: baseConfig() });
    const ws = makeWorkspace({ id: r.id, slug: r.slug, name: () => row(r.id)?.name || r.name, db, settings, monitorFetch, aiFetch, webFetch, adsApi, background });
    live.set(r.id, ws);
    onCreate(ws);
    return ws;
  }
  for (const r of rootDb.prepare("SELECT * FROM clients WHERE slug != '' AND archived = 0").all()) open(r);

  function bySlug(slug) {
    if (!slug) return root;
    const r = rootDb.prepare('SELECT * FROM clients WHERE slug = ? AND archived = 0').get(slug);
    return r ? open(r) : null;
  }
  function byId(id) {
    if (!id) return root;
    const r = row(id);
    return r && !r.archived ? open(r) : null;
  }
  function byToken(t) {
    if (!t || t.length < 16) return null;
    const r = rootDb.prepare('SELECT * FROM clients WHERE report_token = ? AND archived = 0').get(t);
    if (!r) return null;
    return { row: { ...r, name: displayName(r) }, ws: r.slug ? open(r) : root };
  }

  function create({ name, website }) {
    name = String(name || '').trim().slice(0, 100);
    if (!name) throw new Error('Nhập tên khách hàng');
    let slug = slugify(name), i = 2;
    while (rootDb.prepare('SELECT 1 FROM clients WHERE slug = ?').get(slug)) slug = `${slugify(name).slice(0, 36)}-${i++}`;
    const r = rootDb.prepare('INSERT INTO clients (slug, name, website, report_token, created_at) VALUES (?,?,?,?,?)')
      .run(slug, name, cleanSite(website), token(), Date.now());
    const ws = open(row(Number(r.lastInsertRowid)));
    if (website) ws.run(() => { try { ws.settings.set({ allowedOrigins: originsOf(website) }); } catch { /* bỏ qua */ } });
    return ws;
  }

  function update(id, b) {
    const r = row(id);
    if (!r) throw new Error('Không tìm thấy khách hàng');
    const set = {};
    if (b.name !== undefined) { set.name = String(b.name).trim().slice(0, 100); if (!set.name && r.slug) throw new Error('Tên không được trống'); }
    if (b.website !== undefined) set.website = cleanSite(b.website);
    if (b.report_emails !== undefined) {
      const emails = String(b.report_emails).split(/[\s,;]+/).filter(Boolean);
      const bad = emails.find((e) => !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(e));
      if (bad) throw new Error(`Email không hợp lệ: ${bad}`);
      if (emails.length > 10) throw new Error('Tối đa 10 email');
      set.report_emails = emails.join(', ');
    }
    if (b.industry !== undefined) { if (b.industry && !INDUSTRIES[b.industry]) throw new Error('Ngành không hợp lệ'); set.industry = b.industry || ''; }
    if (b.bench_report !== undefined) set.bench_report = b.bench_report ? 1 : 0;
    if (b.report_weekly !== undefined) set.report_weekly = b.report_weekly ? 1 : 0;
    if (b.report_monthly !== undefined) set.report_monthly = b.report_monthly ? 1 : 0;
    if (b.archived !== undefined) {
      if (!r.slug) throw new Error('Không thể lưu trữ website chính');
      set.archived = b.archived ? 1 : 0;
      if (!b.archived) set.deleted_at = null; // khôi phục (từ lưu trữ hoặc thùng rác)
      if (set.archived && live.has(id)) { live.get(id).close(); live.delete(id); }
    }
    if (b.rotateToken) set.report_token = token();
    const cols = Object.keys(set);
    if (cols.length) rootDb.prepare(`UPDATE clients SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...cols.map((c) => set[c]), id);
    // Đổi website (kể cả website chính) → thêm tên miền mới vào danh sách được gửi dữ liệu theo dõi.
    // Giữ tên miền cũ để không mất dữ liệu trong lúc chuyển; muốn bỏ thì xóa ở Kết nối → Mã theo dõi.
    // Danh sách đang trống (nhận mọi website) thì để nguyên.
    if (set.website && set.website !== r.website) {
      const ws = !r.slug ? root : (!r.archived && live.has(id) ? live.get(id) : null);
      if (ws) ws.run(() => {
        const cur = ws.settings.target?.allowedOrigins || []; // danh sách đang chạy (kể cả lấy từ biến môi trường)
        if (!cur.length) return; // đang nhận mọi website → giữ nguyên, không tự thu hẹp
        ws.settings.set({ allowedOrigins: [...new Set([...cur, ...originsOf(set.website).split(',')])].join(',') });
      });
    }
    return { ...row(id), name: displayName(row(id)) };
  }

  // Tất cả khách hàng đang hoạt động, kèm workspace (website chính đứng đầu, rồi hệ thống gốc)
  function all({ archived = false } = {}) {
    const rows = rootDb.prepare(`SELECT * FROM clients WHERE slug = '' OR (archived = ? AND deleted_at IS NULL) ORDER BY id = ? DESC, slug = '' DESC, name COLLATE NOCASE`).all(archived ? 1 : 0, mainId());
    return rows.map((r) => ({ row: { ...r, name: displayName(r) }, ws: !r.slug ? root : r.archived ? null : open(r) }));
  }

  // Bấm xóa → vào thùng rác: ngừng ngay (như lưu trữ), giữ dữ liệu TRASH_DAYS ngày để khôi phục
  function trash(id, now = Date.now()) {
    const r = row(id);
    if (!r) throw new Error('Không tìm thấy khách hàng');
    if (!r.slug) throw new Error('Không thể xóa website chính');
    if (live.has(id)) { try { live.get(id).close(); } catch { /* bỏ qua */ } live.delete(id); }
    rootDb.prepare('UPDATE clients SET archived = 1, deleted_at = ? WHERE id = ?').run(now, id);
    return { id, name: r.name, purgeAt: now + TRASH_DAYS * DAY };
  }
  function trashed(now = Date.now()) {
    return rootDb.prepare('SELECT id, name, deleted_at FROM clients WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC').all()
      .map((r) => ({ id: r.id, name: r.name, deletedAt: r.deleted_at, purgeAt: r.deleted_at + TRASH_DAYS * DAY, daysLeft: Math.max(0, Math.ceil((r.deleted_at + TRASH_DAYS * DAY - now) / DAY)) }));
  }
  // Khách trong thùng rác đã quá hạn → trả danh sách id để xóa hẳn
  const purgeDue = (now = Date.now()) => rootDb.prepare('SELECT id FROM clients WHERE deleted_at IS NOT NULL AND deleted_at <= ?').all(now - TRASH_DAYS * DAY).map((r) => r.id);

  // Xóa vĩnh viễn 1 khách đã lưu trữ: bỏ hàng trong danh sách + xóa file CSDL riêng. Không hoàn tác được.
  function remove(id) {
    const r = row(id);
    if (!r) throw new Error('Không tìm thấy khách hàng');
    if (!r.slug) throw new Error('Không thể xóa website chính');
    if (!r.archived) throw new Error('Hãy lưu trữ khách hàng trước khi xóa vĩnh viễn');
    if (live.has(id)) { try { live.get(id).close(); } catch { /* bỏ qua */ } live.delete(id); }
    rootDb.prepare('DELETE FROM clients WHERE id = ?').run(id);
    if (dir) for (const f of [`${r.slug}.db`, `${r.slug}.db-wal`, `${r.slug}.db-shm`]) { try { fs.unlinkSync(path.join(dir, f)); } catch { /* không có */ } }
    return { id, name: r.name, slug: r.slug };
  }

  return { bySlug, byId, byToken, create, update, remove, trash, trashed, purgeDue, all, rootRow, live, mainId, setMain };
}

function cleanSite(w) {
  w = String(w || '').trim().slice(0, 200);
  if (!w) return '';
  try { return new URL(/^https?:\/\//.test(w) ? w : `https://${w}`).origin; } catch { throw new Error('Website không hợp lệ'); }
}
function originsOf(website) {
  const u = new URL(cleanSite(website));
  const alt = u.hostname.startsWith('www.') ? u.hostname.slice(4) : `www.${u.hostname}`;
  return `${u.origin},${u.protocol}//${alt}`;
}
