// Tự sao lưu dữ liệu lên Google Drive mỗi đêm (2 giờ sáng giờ VN) + khôi phục bằng 1 nút.
// Mỗi CSDL (website chính + từng khách hàng) → 1 file .db.gz trong thư mục "Ads Guard - Sao lưu" trên Drive của Sếp.
// File sao lưu KHÔNG chứa mật khẩu / mã bí mật (Google, Telegram, AI, SMTP): khôi phục xong vẫn giữ các mã đang dùng.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';
import { drive as googleDrive } from './google.js';
import { publicBaseUrl } from './auth.js';
import { SECRET_KEYS as ALL_SECRETS } from './secrets.js';

const VN = 7 * 3600_000;
const DAY = 86400_000;
const FOLDER = 'Ads Guard - Sao lưu';
const vnDay = (t) => new Date(t + VN).toISOString().slice(0, 10);
const vnTime = (t) => new Date(t + VN).toISOString().slice(11, 16).replace(':', '');

// Mã bí mật: xóa khỏi bản sao lưu
export const SECRET_KEYS = [...new Set([...ALL_SECRETS, '_adminHash', '_ingestKey', '_ingestKeyPrev'])];
// Khi khôi phục: giữ nguyên giá trị đang dùng (đăng nhập, kết nối Google, chính trạng thái sao lưu).
// Trạng thái bảo mật đăng nhập (2FA, phiên bản chủ tài khoản, thu hồi phiên) không được lùi về bản cũ.
const KEEP_KEYS = [...SECRET_KEYS, '_totp', '_twofaRoles', '_ownerVer', '_sessionsRevokedAt', 'google.clientId', 'google.email', '_googleScopes', '_adminUser', '_publicUrl', '_tgWebhook', '_tgBotUsername', 'backup'];

const qi = (x) => `"${String(x).replace(/"/g, '""')}"`;
const tmpFile = (tag) => path.join(os.tmpdir(), `adsguard-${tag}-${process.pid}-${crypto.randomBytes(5).toString('hex')}.db`);
const rm = (f) => { for (const x of [f, f + '-wal', f + '-shm', f + '-journal']) try { fs.unlinkSync(x); } catch { /* không có */ } };

// Chụp 1 bản CSDL đang chạy (không khóa hệ thống) rồi xóa mã bí mật trong bản chụp → nén gzip
export function snapshot(db) {
  const f = tmpFile('snap');
  try {
    db.prepare('VACUUM INTO ?').run(f);
    const c = new DatabaseSync(f);
    try {
      c.exec('PRAGMA secure_delete = ON');
      if (c.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'settings'").get()) {
        c.prepare(`DELETE FROM settings WHERE key IN (${SECRET_KEYS.map(() => '?').join(',')}) OR key LIKE 'hookSig.%'`).run(...SECRET_KEYS);
      }
      c.exec('PRAGMA journal_mode = DELETE');
    } finally { c.close(); }
    return zlib.gzipSync(fs.readFileSync(f), { level: 6 });
  } finally { rm(f); }
}

// Giải nén + kiểm tra đúng là CSDL Ads Guard còn nguyên vẹn → trả đường dẫn file tạm
export function unpack(gz) {
  let buf;
  try { buf = zlib.gunzipSync(gz); } catch { throw new Error('File sao lưu bị hỏng (không giải nén được)'); }
  if (buf.subarray(0, 16).toString('latin1') !== 'SQLite format 3\0') throw new Error('File sao lưu không phải dữ liệu Ads Guard');
  const f = tmpFile('restore');
  fs.writeFileSync(f, buf);
  try {
    const c = new DatabaseSync(f);
    try {
      const ok = c.prepare('PRAGMA integrity_check').get();
      if (Object.values(ok || {})[0] !== 'ok') throw new Error('File sao lưu bị hỏng (kiểm tra toàn vẹn không đạt)');
      const t = new Set(c.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name));
      if (!t.has('settings') || !t.has('leads')) throw new Error('File sao lưu không phải dữ liệu Ads Guard');
    } finally { c.close(); }
    return f;
  } catch (e) { rm(f); throw e; }
}

// Chép dữ liệu từ bản sao lưu vào CSDL đang chạy (trong 1 giao dịch — lỗi giữa chừng thì không đổi gì).
// Chỉ chép những cột có ở cả 2 bên → bản sao lưu cũ vẫn khôi phục được vào phiên bản mới.
export function copyInto(db, file, { isRoot = false } = {}) {
  db.prepare('ATTACH DATABASE ? AS bk').run(file);
  const out = { tables: 0, rows: 0, leads: 0 };
  try {
    const names = (s) => db.prepare(`SELECT name FROM ${s}.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`).all().map((r) => r.name);
    const colsOf = (s, t) => db.prepare(`PRAGMA ${s}.table_info(${qi(t)})`).all().map((c) => c.name);
    const live = new Set(names('main'));
    const ph = KEEP_KEYS.map(() => '?').join(',');
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const t of names('bk')) {
        if (!live.has(t)) continue;
        const bc = new Set(colsOf('bk', t));
        const cols = colsOf('main', t).filter((c) => bc.has(c));
        if (!cols.length) continue;
        const cl = cols.map(qi).join(', ');
        if (t === 'settings') {
          // Khóa ký webhook (hookSig.*) không có trong bản sao lưu → giữ khóa đang chạy (xóa đi thì webhook không ký cũng lọt)
          db.prepare(`DELETE FROM main.settings WHERE key NOT IN (${ph}) AND key NOT LIKE 'hookSig.%'`).run(...KEEP_KEYS);
          db.prepare(`INSERT OR IGNORE INTO main.settings (${cl}) SELECT ${cl} FROM bk.settings WHERE key NOT IN (${ph}) AND key NOT LIKE 'hookSig.%'`).run(...KEEP_KEYS);
        } else if (t === 'users') {
          // Nhân viên: chỉ THÊM người còn thiếu (máy mới / lỡ xóa). Không ghi đè người đang có → nhân viên đã khoá / đổi mật khẩu /
          // bị thu hồi phiên (ver) không sống lại với mật khẩu và cookie cũ
          db.exec(`INSERT OR IGNORE INTO main.users (${cl}) SELECT ${cl} FROM bk.users WHERE id NOT IN (SELECT id FROM main.users) AND username NOT IN (SELECT username FROM main.users)`);
        } else if (t === 'clients') {
          // Danh sách khách hàng: chỉ THÊM khách còn thiếu (máy mới / lỡ xóa), không xóa khách đang có
          if (!isRoot) continue;
          db.exec(`INSERT OR IGNORE INTO main.clients (${cl}) SELECT ${cl} FROM bk.clients WHERE slug NOT IN (SELECT slug FROM main.clients) AND id NOT IN (SELECT id FROM main.clients)`);
          const noId = cols.filter((c) => c !== 'id'); const nl = noId.map(qi).join(', ');
          db.exec(`INSERT OR IGNORE INTO main.clients (${nl}) SELECT ${nl} FROM bk.clients WHERE slug NOT IN (SELECT slug FROM main.clients)`);
        } else {
          db.exec(`DELETE FROM main.${qi(t)}`);
          db.exec(`INSERT OR IGNORE INTO main.${qi(t)} (${cl}) SELECT ${cl} FROM bk.${qi(t)}`);
        }
        out.tables++;
        out.rows += db.prepare(`SELECT COUNT(*) n FROM bk.${qi(t)}`).get().n;
      }
      out.leads = db.prepare('SELECT COUNT(*) n FROM main.leads').get().n;
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  } finally { db.exec('DETACH DATABASE bk'); }
  return out;
}

export function makeBackup({ rootDb, rootSettings, clients, auth = null, send = null, drive = googleDrive, dataDir = null, now: clock = () => Date.now() }) {
  const DEF = { on: false, keep: 30 };
  const state = () => { try { return { ...DEF, ...JSON.parse(rootSettings.get('backup') || '{}') }; } catch { return { ...DEF }; } };
  const save = (patch) => { const s = { ...state(), ...patch }; rootSettings.set({ backup: JSON.stringify(s) }); return s; };
  const scopes = () => String(rootSettings.get('_googleScopes') || '');
  // null = đăng nhập từ bản cũ, chưa biết đã cấp quyền Drive chưa (thử sẽ biết)
  const driveScope = () => (!config.google.refreshToken ? false : !scopes() ? null : scopes().includes('drive.file'));
  const label = (key) => {
    if (key === 'main') return rootSettings.get('agency.name') || 'Website chính';
    return rootDb.prepare('SELECT name FROM clients WHERE slug = ?').get(key)?.name || key;
  };
  const targets = () => clients.all().filter((e) => e.ws).map((e) => ({ key: e.row.slug || 'main', ws: e.ws, isRoot: !e.row.slug }));

  async function folderId() {
    const s = state();
    if (s.folderId) return s.folderId;
    const id = await drive.folder(FOLDER);
    save({ folderId: id });
    return id;
  }

  // Sao lưu toàn bộ lên Drive + xóa bản cũ quá hạn (luôn giữ ít nhất 3 bản mới nhất mỗi CSDL)
  async function run({ trigger = 'auto' } = {}) {
    const t0 = clock();
    if (!config.google.refreshToken) throw new Error('Chưa đăng nhập Google — vào mục 1 để đăng nhập');
    const day = vnDay(t0), stamp = `${day}-${vnTime(t0)}`;
    const files = [];
    try {
      let fid = await folderId();
      for (const tg of targets()) {
        const buf = tg.ws.run(() => snapshot(tg.ws.db));
        const props = { adsguard: '1', db: tg.key, day, at: String(t0) };
        const name = `adsguard-${tg.key}-${stamp}.db.gz`;
        let id;
        try { id = await drive.upload(name, fid, buf, props); } catch (e) {
          // Thư mục bị xóa trên Drive → tạo lại 1 lần
          if (!/404|not found/i.test(e.message) || files.length) throw e;
          save({ folderId: '' }); fid = await folderId(); id = await drive.upload(name, fid, buf, props);
        }
        files.push({ db: tg.key, name, size: buf.length, id });
      }
      const removed = await prune(fid, t0);
      const s = save({ lastAt: t0, lastOk: true, lastError: null, lastDay: day, lastTrigger: trigger, files: files.map(({ id, ...f }) => f), removed, failDay: null });
      return { ok: true, files, removed, state: s };
    } catch (e) {
      const first = state().failDay !== day;
      save({ lastAt: t0, lastOk: false, lastError: e.message, lastTrigger: trigger, failDay: day });
      if (send && first && trigger === 'auto') {
        await Promise.resolve(send(`💾 <b>Sao lưu dữ liệu lên Google Drive THẤT BẠI</b>\n${String(e.message).replace(/[<>&]/g, '')}\nVào 👔 Điều hành → 🔑 Kết nối chung → Sao lưu để xem và bấm "Sao lưu ngay".`)).catch(() => {});
      }
      throw e;
    }
  }

  async function prune(fid, t0) {
    const keep = Math.max(7, Math.min(365, Number(state().keep) || 30));
    const all = (await drive.list(fid)).filter((f) => f.props.adsguard === '1');
    const byDb = new Map();
    for (const f of all) { if (!byDb.has(f.props.db)) byDb.set(f.props.db, []); byDb.get(f.props.db).push(f); }
    let removed = 0;
    for (const list of byDb.values()) {
      list.sort((a, b) => Number(b.props.at || Date.parse(b.createdTime)) - Number(a.props.at || Date.parse(a.createdTime)));
      for (const f of list.slice(3)) {
        if (t0 - Number(f.props.at || Date.parse(f.createdTime)) > keep * DAY) { await drive.remove(f.id).catch(() => {}); removed++; }
      }
    }
    return removed;
  }

  // Các bản sao lưu trên Drive, gom theo lần sao lưu (ngày + giờ)
  async function list() {
    const fid = await folderId();
    const files = (await drive.list(fid)).filter((f) => f.props.adsguard === '1');
    const sets = new Map();
    for (const f of files) {
      const at = Number(f.props.at) || Date.parse(f.createdTime);
      const k = String(at);
      if (!sets.has(k)) sets.set(k, { at, day: f.props.day || vnDay(at), files: [] });
      sets.get(k).files.push({ id: f.id, db: f.props.db, label: label(f.props.db), size: f.size });
    }
    return [...sets.values()].sort((a, b) => b.at - a.at).map((s) => ({ ...s, size: s.files.reduce((a, f) => a + f.size, 0),
      files: s.files.sort((a, b) => (a.db === 'main' ? -1 : b.db === 'main' ? 1 : a.label.localeCompare(b.label))) }));
  }

  // Bản chụp ngay trên máy chủ trước khi khôi phục (giữ 10 bản gần nhất) — lỡ khôi phục nhầm vẫn quay lại được
  function localSafety(db, key) {
    if (!dataDir) return null;
    const dir = path.join(dataDir, 'backups');
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, `truoc-khoi-phuc-${key}-${vnDay(clock())}-${vnTime(clock())}-${crypto.randomBytes(2).toString('hex')}.db`);
    db.prepare('VACUUM INTO ?').run(f);
    const old = fs.readdirSync(dir).filter((x) => x.startsWith('truoc-khoi-phuc-')).map((x) => ({ x, t: fs.statSync(path.join(dir, x)).mtimeMs })).sort((a, b) => b.t - a.t);
    for (const o of old.slice(10)) rm(path.join(dir, o.x));
    return f;
  }

  async function restoreFile(fileId, key) {
    const gz = await drive.download(fileId);
    const f = unpack(gz);
    try {
      const isRoot = key === 'main';
      const ws = isRoot ? clients.bySlug('') : clients.bySlug(key);
      if (!ws) throw new Error(`Không tìm thấy khách hàng "${key}"`);
      return ws.run(() => {
        localSafety(ws.db, key);
        const r = copyInto(ws.db, f, { isRoot });
        ws.settings.reload();
        return r;
      });
    } finally { rm(f); }
  }

  let busy = null;
  const exclusive = (fn) => {
    if (busy) throw new Error('Đang sao lưu / khôi phục, đợi xong rồi thử lại');
    busy = fn().finally(() => { busy = null; });
    return busy;
  };

  // Khôi phục 1 lần sao lưu: toàn bộ (website chính trước, rồi từng khách hàng) hoặc chỉ 1 CSDL
  function restore({ at, db: only = 'all' }) {
    return exclusive(async () => {
      const set = (await list()).find((s) => String(s.at) === String(at));
      if (!set) throw new Error('Không tìm thấy bản sao lưu này trên Google Drive');
      let files = only === 'all' ? set.files : set.files.filter((f) => f.db === only);
      if (!files.length) throw new Error('Bản sao lưu này không có dữ liệu cần khôi phục');
      files = [...files.filter((f) => f.db === 'main'), ...files.filter((f) => f.db !== 'main')];
      const done = [], skipped = [];
      for (const f of files) {
        try { done.push({ db: f.db, label: label(f.db), ...(await restoreFile(f.id, f.db)) }); }
        catch (e) { if (/Không tìm thấy khách hàng/.test(e.message)) skipped.push({ db: f.db, label: f.label, error: e.message }); else throw Object.assign(e, { done }); }
      }
      save({ lastRestore: { at: clock(), from: set.at, dbs: done.map((d) => d.db) } });
      return { done, skipped, from: set.at };
    });
  }

  // Lịch: mỗi đêm từ 2 giờ sáng (giờ VN), lỗi thì 1 tiếng sau thử lại
  async function tick(t = clock()) {
    const s = state();
    if (!s.on || !config.google.refreshToken || busy) return null;
    if (new Date(t + VN).getUTCHours() < 2) return null;
    if (s.lastDay === vnDay(t)) return null;
    if (s.lastAt && !s.lastOk && t - s.lastAt < 3600_000) return null;
    return exclusive(() => run({ trigger: 'auto' })).catch((e) => { console.error('[backup]', e.message); return null; });
  }
  function start() { const h = setInterval(() => tick().catch(() => {}), 10 * 60_000); h.unref(); return h; }

  function status() {
    const s = state();
    return { on: !!s.on, keep: s.keep, connected: !!config.google.refreshToken, email: config.google.email || '', driveScope: driveScope(),
      lastAt: s.lastAt || null, lastOk: s.lastOk ?? null, lastError: s.lastError || null, lastTrigger: s.lastTrigger || null, files: s.files || [],
      lastRestore: s.lastRestore || null, folder: FOLDER, folderUrl: s.folderId ? `https://drive.google.com/drive/folders/${s.folderId}` : null,
      dbs: targets().map((t) => ({ key: t.key, label: label(t.key) })) };
  }
  function saveConfig(b) {
    const patch = {};
    if ('on' in b) patch.on = !!b.on;
    if ('keep' in b) { const k = Math.round(Number(b.keep)); if (!(k >= 7 && k <= 365)) throw new Error('Số ngày giữ bản sao lưu: từ 7 đến 365'); patch.keep = k; }
    save(patch);
    return status();
  }

  // ----- Đường dẫn quản trị (chỉ ở hệ thống gốc, cần đăng nhập) -----
  const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
  async function readJson(req) { let s = ''; for await (const c of req) { s += c; if (s.length > 10_000) throw new Error('too large'); } return s ? JSON.parse(s) : {}; }
  async function handle(req, res, url) {
    const p = url.pathname;
    if (!p.startsWith('/api/backup')) return false;
    if (!auth?.isOwner(req)) return json(res, auth?.isAuthed(req) ? 403 : 401, { error: 'Cần đăng nhập', code: 'LOGIN' }), true;
    if (req.method === 'POST' && req.headers.origin && req.headers.origin !== publicBaseUrl(req)) return json(res, 403, { error: 'origin' }), true;
    try {
      if (p === '/api/backup' && req.method === 'GET') return json(res, 200, status()), true;
      if (p === '/api/backup' && req.method === 'POST') return json(res, 200, saveConfig(await readJson(req))), true;
      if (p === '/api/backup/list' && req.method === 'GET') return json(res, 200, { sets: await list(), status: status() }), true;
      if (p === '/api/backup/run' && req.method === 'POST') {
        const r = await exclusive(() => run({ trigger: 'manual' }));
        return json(res, 200, { ok: true, files: r.files.length, size: r.files.reduce((a, f) => a + f.size, 0), status: status() }), true;
      }
      if (p === '/api/backup/restore' && req.method === 'POST') {
        const b = await readJson(req);
        if (b.confirm !== true) throw new Error('Cần xác nhận trước khi khôi phục');
        const r = await restore({ at: b.at, db: String(b.db || 'all') });
        return json(res, 200, { ...r, status: status() }), true;
      }
      if (p === '/api/backup/download' && req.method === 'GET') {
        const key = url.searchParams.get('db') || 'main';
        const tg = targets().find((x) => x.key === key);
        if (!tg) throw new Error('Không tìm thấy dữ liệu cần tải');
        const buf = tg.ws.run(() => snapshot(tg.ws.db));
        res.writeHead(200, { 'content-type': 'application/gzip', 'content-disposition': `attachment; filename="adsguard-${key}-${vnDay(clock())}.db.gz"`, 'content-length': buf.length });
        return res.end(buf), true;
      }
    } catch (e) { return json(res, e.code === 'REAUTH' ? 401 : 400, { error: e.message, code: e.code || 'ERROR', fixUrl: e.fixUrl || null }), true; }
    return json(res, 404, { error: 'not found' }), true;
  }

  return { run, list, restore, restoreFile, tick, start, status, saveConfig, handle, state };
}
