// 46. Giao việc cho nhân viên: đề xuất của Trợ lý AI, cảnh báo bất thường, thay đổi làm kết quả xấu đi, quảng cáo bị từ chối / link hỏng
// tự thành "việc cần làm" của từng khách hàng, giao cho người phụ trách, có hạn chót, nhắc qua Telegram; chủ xem ai làm xong, ai trễ.
import { can, canWs, ROLES } from './roles.js';
import { publicBaseUrl } from './auth.js';

const DAY = 86400_000, VN = 7 * 3600_000;
const vnDate = (ms = Date.now()) => new Date(ms + VN).toISOString().slice(0, 10);
const dm = (ms) => { const d = vnDate(ms); return `${d.slice(8, 10)}/${d.slice(5, 7)}`; };
const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const str = (v, n) => String(v ?? '').trim().slice(0, n);
// Hạn chót = cuối ngày (23:59 giờ VN) sau n ngày
export const dueIn = (days, now = Date.now()) => Date.parse(vnDate(now + days * DAY) + 'T23:59:00Z') - VN;
const dueOf = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) ? Date.parse(s + 'T23:59:00Z') - VN : null);

export const PRIORITY = { cao: 'Cao', 'trung bình': 'Trung bình', thấp: 'Thấp' };
export const STATUS = { todo: 'Cần làm', doing: 'Đang làm', done: 'Xong', cancelled: 'Huỷ' };
export const SOURCES = { manual: 'Tự tạo', ai: 'Trợ lý AI', anomaly: 'Cảnh báo bất thường', change: 'Thay đổi xấu đi', health: 'Quảng cáo / link lỗi', client: 'Khách hàng yêu cầu', data: 'Dữ liệu chưa tin cậy' };
const DEFAULT_CFG = { auto: { ai: true, anomaly: true, change: true, health: true }, assign: {}, due: { cao: 1, 'trung bình': 3, thấp: 7 }, remind: true };

export function makeTasks({ rootDb, rootSettings, clients, auth }) {
  rootDb.exec(`CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ws_id INTEGER, title TEXT, detail TEXT, source TEXT, ref TEXT, priority TEXT, link TEXT,
    assignee INTEGER, created_by INTEGER, created_by_name TEXT, created_at INTEGER, due_at INTEGER, status TEXT DEFAULT 'todo',
    started_at INTEGER, done_at INTEGER, done_by TEXT, note TEXT, notified INTEGER DEFAULT 0, overdue_notified INTEGER DEFAULT 0,
    UNIQUE (ws_id, source, ref));
    CREATE INDEX IF NOT EXISTS idx_tasks_open ON tasks(status, assignee);`);
  const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
  async function readJson(req) { let s = ''; for await (const c of req) { s += c; if (s.length > 50_000) throw new Error('Dữ liệu quá lớn'); } return s ? JSON.parse(s) : {}; }

  function config() {
    let c = {}; try { c = JSON.parse(rootSettings.get('_tasks') || '{}'); } catch { /* mặc định */ }
    return { ...DEFAULT_CFG, ...c, auto: { ...DEFAULT_CFG.auto, ...(c.auto || {}) }, due: { ...DEFAULT_CFG.due, ...(c.due || {}) }, assign: c.assign || {} };
  }
  function saveConfig(b) {
    const cur = config();
    const auto = Object.fromEntries(Object.keys(DEFAULT_CFG.auto).map((k) => [k, b.auto?.[k] ?? cur.auto[k]]).map(([k, v]) => [k, !!v]));
    const due = Object.fromEntries(Object.keys(DEFAULT_CFG.due).map((k) => { const n = Number(b.due?.[k] ?? cur.due[k]); if (!Number.isInteger(n) || n < 0 || n > 60) throw new Error('Số ngày hạn chót phải từ 0 đến 60'); return [k, n]; }));
    const assign = {};
    for (const [ws, uid] of Object.entries(b.assign ?? cur.assign)) {
      if (uid === '' || uid == null) continue;
      const u = auth.getUser(Number(uid));
      if (!u || (u.id && !u.active)) throw new Error('Người phụ trách không hợp lệ');
      if (!canWs(u, Number(ws))) throw new Error(`${u.name} chưa được giao khách hàng này`);
      assign[ws] = Number(uid);
    }
    rootSettings.set({ _tasks: JSON.stringify({ auto, due, assign, remind: b.remind ?? cur.remind }) });
    return config();
  }

  // Người có thể nhận việc của 1 khách hàng
  function assignable(wsId) {
    const owner = auth.getUser(0);
    return [{ id: 0, name: owner.name, role: 'owner', tg: owner.tg }, ...auth.listUsers().filter((u) => u.active && canWs(u, wsId)).map((u) => ({ id: u.id, name: u.name, role: u.role, tg: u.tg }))];
  }
  const userName = (id) => (id == null ? '' : auth.getUser(id)?.name || `#${id}`);
  const mention = (id) => { if (id == null) return 'Chưa giao'; const u = auth.getUser(id); return u ? (u.tg ? `${esc(u.name)} (${esc(u.tg)})` : esc(u.name)) : `#${id}`; };
  const wsName = (id) => clients.all().find((e) => e.ws?.id === id)?.row.name || '';
  const wsOf = (id) => clients.all().find((e) => e.ws?.id === id)?.ws || null;

  function insert(t, now = Date.now()) {
    const cfg = config();
    const assignee = t.assignee !== undefined ? t.assignee : (cfg.assign[t.ws_id] ?? null);
    const due = t.due_at ?? dueIn(cfg.due[t.priority] ?? 3, now);
    const r = rootDb.prepare(`INSERT OR IGNORE INTO tasks (ws_id, title, detail, source, ref, priority, link, assignee, created_by, created_by_name, created_at, due_at, status)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'todo')`).run(t.ws_id, str(t.title, 200), str(t.detail, 2000), t.source, t.ref ?? null, PRIORITY[t.priority] ? t.priority : 'trung bình',
      str(t.link, 200), assignee, t.created_by ?? null, t.created_by_name ?? 'Hệ thống', now, due);
    return r.changes ? Number(r.lastInsertRowid) : null;
  }

  // ---------- Tự tạo việc từ dữ liệu của từng khách ----------
  function collect(now = Date.now()) {
    const cfg = config(); let added = 0;
    for (const e of clients.all()) {
      const ws = e.ws; if (!ws) continue;
      const db = ws.db, has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
      const add = (t) => { if (insert({ ws_id: ws.id, ...t }, now)) added++; };
      if (cfg.auto.ai && has('ai_reports')) {
        const r = db.prepare('SELECT id, actions FROM ai_reports WHERE error IS NULL AND created_at >= ? ORDER BY id DESC LIMIT 1').get(now - 8 * DAY);
        let acts = []; try { acts = JSON.parse(r?.actions || '[]'); } catch { /* bỏ qua */ }
        acts.slice(0, 6).forEach((a, i) => add({ source: 'ai', ref: `ai|${r.id}|${i}`, title: a.title, priority: a.priority,
          detail: [a.campaign && `Chiến dịch: ${a.campaign}`, a.why && `Lý do: ${a.why}`, a.how && `Cách làm: ${a.how}`, a.impact && `Kỳ vọng: ${a.impact}`].filter(Boolean).join('\n'), link: '/optimize#ai' }));
      }
      if (cfg.auto.anomaly && has('anomalies')) {
        for (const a of db.prepare("SELECT * FROM anomalies WHERE severity = 'high' AND date >= ?").all(vnDate(now - 2 * DAY))) {
          add({ source: 'anomaly', ref: `anom|${a.date}|${a.campaign_id}|${a.metric}`, title: `Xử lý bất thường: ${a.campaign_name}`, priority: 'cao',
            detail: `Ngày ${a.date.slice(8, 10)}/${a.date.slice(5, 7)}: ${a.text}`, link: '/optimize#bien-dong' });
        }
      }
      if (cfg.auto.change && has('change_impact')) {
        const names = new Map(db.prepare('SELECT campaign_id, campaign_name, MAX(date) d FROM ads_daily GROUP BY campaign_id').all().map((r) => [r.campaign_id, r.campaign_name]));
        for (const c of db.prepare("SELECT * FROM change_impact WHERE verdict = 'worse' AND days_after >= 4 AND date >= ?").all(vnDate(now - 14 * DAY))) {
          add({ source: 'change', ref: `chg|${c.campaign_id}|${c.date}`, priority: 'cao', link: '/optimize#bien-dong',
            title: `Xem lại thay đổi ngày ${c.date.slice(8, 10)}/${c.date.slice(5, 7)}: ${c.campaign_id ? names.get(c.campaign_id) || c.campaign_id : 'cả tài khoản'}`,
            detail: `Sau ${c.days_after} ngày: ${c.reason}. Cân nhắc hoàn tác trong Tối ưu → Bất thường & thay đổi.` });
        }
      }
      if (cfg.auto.health && has('ads_ad_issues')) {
        for (const a of db.prepare("SELECT * FROM ads_ad_issues WHERE approval = 'DISAPPROVED'").all()) {
          add({ source: 'health', ref: `ad|${a.ad_id}`, priority: 'cao', link: '/optimize#suc-khoe', title: `Sửa quảng cáo bị từ chối: ${a.campaign_name} › ${a.ad_group_name}`,
            detail: `Lý do của Google: ${(() => { try { return JSON.parse(a.topics || '[]').join(', '); } catch { return ''; } })() || 'xem trong Google Ads'}${a.final_url ? `\nLink: ${a.final_url}` : ''}` });
        }
        for (const u of db.prepare('SELECT * FROM ads_urls WHERE ok = 0 AND fails >= 2').all()) {
          add({ source: 'health', ref: `url|${u.url}`, priority: 'cao', link: '/optimize#suc-khoe', title: `Sửa link đích bị lỗi (${u.ads} quảng cáo)`, detail: `${u.url}\nLỗi: ${u.error || ''}` });
        }
        // Lỗi đã hết (Google duyệt lại / link chạy lại) → tự đóng việc còn mở
        const open = rootDb.prepare("SELECT id, ref FROM tasks WHERE ws_id = ? AND source = 'health' AND status IN ('todo','doing')").all(ws.id);
        for (const t of open) {
          const [kind, ...rest] = String(t.ref).split('|'), key = rest.join('|');
          const still = kind === 'ad' ? db.prepare("SELECT 1 FROM ads_ad_issues WHERE ad_id = ? AND approval = 'DISAPPROVED'").get(key)
            : db.prepare('SELECT 1 FROM ads_urls WHERE url = ? AND ok = 0').get(key);
          if (!still) rootDb.prepare("UPDATE tasks SET status = 'done', done_at = ?, done_by = 'Tự đóng', note = TRIM(COALESCE(note,'') || ' Tự đóng: lỗi đã được khắc phục.') WHERE id = ?").run(now, t.id);
        }
      }
    }
    return added;
  }

  // ---------- Nhắc Telegram (gửi vào nhóm Telegram của khách hàng đó) ----------
  const tasksUrl = (ws) => { const d = ws.run(() => ws.telegram.dashUrl()); return d ? d.replace(/\/c\/[a-z0-9-]+$/, '') + '/tasks' : ''; };
  async function sendWs(ws, text) { if (!ws || !ws.telegram.enabled()) return false; await ws.run(() => ws.telegram.send(text)).catch(() => {}); return true; }

  async function notify(now = Date.now()) {
    const cfg = config(); if (!cfg.remind) return 0;
    let n = 0;
    // Việc mới được giao
    const fresh = rootDb.prepare("SELECT * FROM tasks WHERE notified = 0 AND assignee IS NOT NULL AND status IN ('todo','doing') ORDER BY ws_id, id").all();
    const byWs = Map.groupBy ? Map.groupBy(fresh, (t) => t.ws_id) : fresh.reduce((m, t) => m.set(t.ws_id, [...(m.get(t.ws_id) || []), t]), new Map());
    for (const [wsId, list] of byWs) {
      const ws = wsOf(wsId), url = ws ? tasksUrl(ws) : '';
      const text = [`📌 <b>${list.length > 1 ? `${list.length} việc mới` : 'Việc mới'}</b>`,
        ...list.slice(0, 10).map((t) => `• ${mention(t.assignee)}: ${esc(t.title)} — hạn <b>${dm(t.due_at)}</b>${t.priority === 'cao' ? ' 🔴' : ''}`),
        url ? `<a href="${esc(url)}">Mở danh sách việc</a>` : null].filter(Boolean).join('\n');
      await sendWs(ws, text);
      const up = rootDb.prepare('UPDATE tasks SET notified = 1 WHERE id = ?'); for (const t of list) up.run(t.id);
      n += list.length;
    }
    // Mỗi sáng (từ 8h): việc đến hạn hôm nay + quá hạn
    if (new Date(now + VN).getUTCHours() >= 8) {
      for (const e of clients.all()) {
        if (!e.ws) continue;
        const key = `tasks|${e.ws.id}|${vnDate(now)}`;
        if (rootDb.prepare('SELECT 1 FROM alerts_sent WHERE key = ?').get(key)) continue;
        const due = rootDb.prepare("SELECT * FROM tasks WHERE ws_id = ? AND status IN ('todo','doing') AND due_at <= ? ORDER BY due_at").all(e.ws.id, dueIn(0, now));
        rootDb.prepare('INSERT OR IGNORE INTO alerts_sent (key, at) VALUES (?,?)').run(key, now);
        if (!due.length) continue;
        const late = due.filter((t) => t.due_at < now);
        const url = tasksUrl(e.ws);
        await sendWs(e.ws, [`⏰ <b>Việc cần xong hôm nay${late.length ? ` (${late.length} việc quá hạn)` : ''}</b>`,
          ...due.slice(0, 12).map((t) => `• ${mention(t.assignee)}: ${esc(t.title)} — ${t.due_at < now ? `<b>quá hạn từ ${dm(t.due_at)}</b>` : 'hạn hôm nay'}`),
          url ? `<a href="${esc(url)}">Mở danh sách việc</a>` : null].filter(Boolean).join('\n'));
        n++;
      }
    }
    return n;
  }
  async function tick(now = Date.now()) { collect(now); return notify(now); }
  function start() { const h = setInterval(() => tick().catch((e) => console.error('[tasks]', e.message)), 10 * 60_000); h.unref(); return h; }

  // ---------- Đọc / sửa ----------
  const shape = (t, now = Date.now()) => ({ ...t, client: wsName(t.ws_id), assigneeName: t.assignee == null ? '' : userName(t.assignee),
    overdue: ['todo', 'doing'].includes(t.status) && t.due_at < now, late: t.status === 'done' && t.done_at > t.due_at });
  const visible = (u) => new Set(clients.all().filter((e) => e.ws && canWs(u, e.ws.id)).map((e) => e.ws.id));

  function list(u, { scope = 'mine', ws = '', status = 'open', now = Date.now() } = {}) {
    const vis = visible(u), manage = can(u, 'tasks.manage');
    const where = ['1=1'], args = [];
    if (status === 'open') where.push("status IN ('todo','doing')");
    else if (status === 'done') { where.push("status IN ('done','cancelled') AND COALESCE(done_at, created_at) >= ?"); args.push(now - 30 * DAY); }
    if (!manage || scope === 'mine') { where.push('assignee = ?'); args.push(u.id); }
    else if (scope === 'unassigned') where.push('assignee IS NULL');
    if (ws !== '' && ws != null) { where.push('ws_id = ?'); args.push(Number(ws)); }
    return rootDb.prepare(`SELECT * FROM tasks WHERE ${where.join(' AND ')} ORDER BY CASE status WHEN 'doing' THEN 0 WHEN 'todo' THEN 1 ELSE 2 END, due_at, id LIMIT 500`).all(...args)
      .filter((t) => vis.has(t.ws_id)).map((t) => shape(t, now));
  }

  // Năng suất 30 ngày theo người
  function stats(u, now = Date.now()) {
    const vis = visible(u);
    const rows = rootDb.prepare('SELECT * FROM tasks WHERE assignee IS NOT NULL AND (created_at >= ? OR status IN (\'todo\',\'doing\'))').all(now - 30 * DAY).filter((t) => vis.has(t.ws_id));
    const by = new Map();
    for (const t of rows) {
      const s = by.get(t.assignee) || { id: t.assignee, name: userName(t.assignee), open: 0, overdue: 0, done: 0, onTime: 0, hours: 0 };
      if (['todo', 'doing'].includes(t.status)) { s.open++; if (t.due_at < now) s.overdue++; }
      if (t.status === 'done' && t.done_at >= now - 30 * DAY && t.done_by !== 'Tự đóng') { s.done++; if (t.done_at <= t.due_at) s.onTime++; s.hours += (t.done_at - t.created_at) / 3600_000; }
      by.set(t.assignee, s);
    }
    return [...by.values()].map((s) => ({ ...s, onTimeRate: s.done ? s.onTime / s.done : null, avgHours: s.done ? Math.round(s.hours / s.done) : null, hours: undefined }))
      .sort((a, b) => b.done - a.done || a.overdue - b.overdue);
  }

  function create(u, b, now = Date.now()) {
    const wsId = Number(b.ws_id);
    if (!visible(u).has(wsId)) throw new Error('Tài khoản của bạn không được giao khách hàng này');
    if (!str(b.title, 200)) throw new Error('Nhập tên việc');
    let assignee = b.assignee === '' || b.assignee == null ? null : Number(b.assignee);
    if (!can(u, 'tasks.manage')) assignee = u.id; // nhân viên chỉ tạo việc cho chính mình
    else if (assignee != null && !assignable(wsId).some((x) => x.id === assignee)) throw new Error('Người nhận không làm khách hàng này');
    const due = dueOf(b.due) ?? dueIn(config().due[b.priority] ?? 3, now);
    // Giao từ 1 thẻ ở Việc cần làm: gắn mã thẻ để thẻ hiện người phụ trách / hạn / trạng thái; không giao trùng khi việc cũ còn mở
    const item = /^(alert|opp|idea|cro|week|g):[^|]{1,280}$/.test(String(b.item || '')) ? String(b.item) : '';
    if (item) {
      const open = rootDb.prepare("SELECT assignee FROM tasks WHERE ws_id = ? AND ref LIKE ? AND status IN ('todo','doing') LIMIT 1").get(wsId, `item|${item.replace(/[%_]/g, '')}|%`);
      if (open) throw new Error(`Việc này đã được giao${open.assignee != null ? ' cho ' + userName(open.assignee) : ''} và đang mở`);
    }
    const id = insert({ ws_id: wsId, title: b.title, detail: b.detail, source: 'manual', ref: item ? `item|${item}|${now}` : `m|${now}|${Math.random().toString(36).slice(2, 8)}`, priority: b.priority,
      link: /^\/[\w\-/#?=&.%]*$/.test(String(b.link || '')) ? b.link : '', assignee, created_by: u.id, created_by_name: u.name, due_at: due }, now);
    if (assignee === u.id) rootDb.prepare('UPDATE tasks SET notified = 1 WHERE id = ?').run(id); // tự giao cho mình thì không cần nhắc
    return shape(rootDb.prepare('SELECT * FROM tasks WHERE id = ?').get(id), now);
  }

  // 54. Yêu cầu khách gửi từ cổng khách hàng → việc giao người phụ trách mặc định của khách đó
  function fromClient(u, wsId, b, now = Date.now()) {
    if (!str(b.title, 200)) throw new Error('Nhập nội dung yêu cầu');
    const id = insert({ ws_id: wsId, title: `[Khách] ${str(b.title, 180)}`, detail: b.detail, source: 'client', ref: `c|${u.id}|${now}`, priority: b.urgent ? 'cao' : 'trung bình',
      created_by: u.id, created_by_name: u.name }, now);
    return shape(rootDb.prepare('SELECT * FROM tasks WHERE id = ?').get(id), now);
  }
  const clientRequests = (u, wsId) => rootDb.prepare("SELECT * FROM tasks WHERE source = 'client' AND ws_id = ? ORDER BY id DESC LIMIT 20").all(wsId)
    .map((t) => ({ id: t.id, title: t.title.replace(/^\[Khách\] /, ''), detail: t.detail, status: t.status, statusLabel: STATUS[t.status], at: t.created_at, doneAt: t.done_at, by: t.created_by_name, mine: t.created_by === u.id }));

  function update(u, id, b, now = Date.now()) {
    const t = rootDb.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
    if (!t || !visible(u).has(t.ws_id)) throw new Error('Không tìm thấy việc');
    const manage = can(u, 'tasks.manage');
    if (!manage && t.assignee !== u.id) throw new Error('Đây không phải việc của bạn');
    const set = {};
    if (b.status !== undefined) {
      if (!STATUS[b.status]) throw new Error('Trạng thái không hợp lệ');
      if (b.status === 'cancelled' && !manage) throw new Error('Chỉ quản lý được huỷ việc');
      set.status = b.status;
      if (b.status === 'doing' && !t.started_at) set.started_at = now;
      if (b.status === 'done' || b.status === 'cancelled') { set.done_at = now; set.done_by = u.name; }
      if (b.status === 'todo' || b.status === 'doing') { set.done_at = null; set.done_by = null; }
    }
    if (b.note !== undefined) set.note = str(b.note, 1000);
    if (manage) {
      if (b.assignee !== undefined) {
        const a = b.assignee === '' || b.assignee == null ? null : Number(b.assignee);
        if (a != null && !assignable(t.ws_id).some((x) => x.id === a)) throw new Error('Người nhận không làm khách hàng này');
        if (a !== t.assignee) { set.assignee = a; set.notified = a === u.id ? 1 : 0; }
      }
      if (b.due !== undefined) { const d = dueOf(b.due); if (!d) throw new Error('Hạn chót không hợp lệ'); set.due_at = d; }
      if (b.priority !== undefined && PRIORITY[b.priority]) set.priority = b.priority;
      if (b.title !== undefined) { set.title = str(b.title, 200); if (!set.title) throw new Error('Nhập tên việc'); }
      if (b.detail !== undefined) set.detail = str(b.detail, 2000);
    }
    const cols = Object.keys(set);
    if (cols.length) rootDb.prepare(`UPDATE tasks SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...cols.map((c) => set[c]), id);
    return shape(rootDb.prepare('SELECT * FROM tasks WHERE id = ?').get(id), now);
  }

  const openCount = (u) => list(u, { scope: 'mine' }).length;

  // Việc giao từ thẻ của 1 khách hàng: mã thẻ → việc mới nhất (đang mở, hoặc xong trong 14 ngày)
  function byItem(wsId, now = Date.now()) {
    const rows = rootDb.prepare("SELECT * FROM tasks WHERE ws_id = ? AND ref LIKE 'item|%' AND (status IN ('todo','doing') OR COALESCE(done_at, created_at) >= ?) ORDER BY id").all(wsId, now - 14 * DAY);
    const m = new Map();
    for (const t of rows) {
      const k = String(t.ref).split('|').slice(1, -1).join('|');
      m.set(k, { id: t.id, status: t.status, statusLabel: STATUS[t.status], assignee: t.assignee, assigneeName: t.assignee == null ? '' : userName(t.assignee),
        due: vnDate(t.due_at), overdue: ['todo', 'doing'].includes(t.status) && t.due_at < now, doneAt: t.done_at, doneBy: t.done_by || '' });
    }
    return m;
  }

  // /tasks, /api/tasks… (đã qua gateRoot: chỉ cần đăng nhập)
  async function handle(req, res, url, pages) {
    const p = url.pathname;
    if (p !== '/tasks' && p !== '/api/tasks' && !p.startsWith('/api/tasks/')) return false;
    const u = req.user || auth.user(req);
    if (!u) { if (p === '/tasks') { res.writeHead(302, { location: '/login?next=/tasks' }); res.end(); } else json(res, 401, { error: 'Cần đăng nhập', code: 'LOGIN' }); return true; }
    if (req.method === 'POST' && req.headers.origin && req.headers.origin !== publicBaseUrl(req)) return json(res, 403, { error: 'origin' }), true;
    try {
      if (p === '/tasks' && req.method === 'GET') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(pages.tasks()); return true; }
      const manage = can(u, 'tasks.manage');
      if (p === '/api/tasks' && req.method === 'GET') {
        const q = url.searchParams, vis = visible(u);
        const cl = clients.all().filter((e) => e.ws && vis.has(e.ws.id)).map((e) => ({ id: e.ws.id, slug: e.row.slug, name: e.row.name, people: manage ? assignable(e.ws.id) : [] }));
        return json(res, 200, { items: list(u, { scope: q.get('scope') || (manage ? 'all' : 'mine'), ws: q.get('ws') ?? '', status: q.get('status') || 'open' }),
          me: { id: u.id, name: u.name, role: u.role }, canManage: manage, clients: cl, stats: manage ? stats(u) : null,
          config: u.role === 'owner' ? config() : null, labels: { priority: PRIORITY, status: STATUS, source: SOURCES, roles: Object.fromEntries(Object.entries(ROLES).map(([k, v]) => [k, v.label])) } }), true;
      }
      if (p === '/api/tasks/today' && req.method === 'GET') return json(res, 200, todayAll(u)), true;
      if (p === '/api/tasks' && req.method === 'POST') return json(res, 200, { task: create(u, await readJson(req)) }), true;
      if (p === '/api/tasks/config' && req.method === 'POST') {
        if (u.role !== 'owner') throw new Error('Chỉ chủ agency');
        const c = saveConfig(await readJson(req)); collect();
        return json(res, 200, { config: c }), true;
      }
      const m = /^\/api\/tasks\/(\d+)(\/delete)?$/.exec(p);
      if (m && req.method === 'POST') {
        if (m[2]) {
          if (!manage) throw new Error('Chỉ quản lý được xoá việc');
          const t = rootDb.prepare('SELECT ws_id FROM tasks WHERE id = ?').get(Number(m[1]));
          if (!t || !visible(u).has(t.ws_id)) throw new Error('Không tìm thấy việc');
          // Việc tự tạo: chỉ huỷ (giữ dấu để không tự tạo lại); việc tự thêm: xoá hẳn
          rootDb.prepare("UPDATE tasks SET status = 'cancelled', done_at = ?, done_by = ? WHERE id = ? AND source != 'manual'").run(Date.now(), u.name, Number(m[1]));
          rootDb.prepare("DELETE FROM tasks WHERE id = ? AND source = 'manual'").run(Number(m[1]));
          return json(res, 200, { ok: true }), true;
        }
        return json(res, 200, { task: update(u, Number(m[1]), await readJson(req)) }), true;
      }
    } catch (e) { return json(res, 400, { error: e.message }), true; }
    return json(res, 404, { error: 'not found' }), true;
  }

  // Việc gấp / nên làm hôm nay của mọi khách hàng người này xem được (cùng nguồn với "Việc cần làm" ở Tổng quan từng khách)
  function todayAll(u) {
    const out = [];
    for (const e of clients.all()) {
      const ws = e.ws;
      if (!ws || !canWs(u, ws.id) || !ws.today) continue;
      let items = [];
      try { items = ws.run(() => ws.today.list()); } catch { continue; }
      items = items.filter((x) => (x.level === 'critical' || x.level === 'warning') && can(u, x.perm));
      if (!items.length) continue;
      out.push({ id: ws.id, name: e.row.name, prefix: ws.prefix || '', critical: items.filter((x) => x.level === 'critical').length,
        items: items.slice(0, 8).map((x) => ({ key: x.key, level: x.level, title: x.title, detail: x.detail || '', href: (ws.prefix || '') + (x.href || '/'), cta: x.cta || 'Mở' })) });
    }
    out.sort((a, b) => b.critical - a.critical || b.items.length - a.items.length);
    return { clients: out, total: out.reduce((n, c) => n + c.items.length, 0), critical: out.reduce((n, c) => n + c.critical, 0) };
  }

  // Việc do hệ thống tạo (vd. sửa dữ liệu từ trang Điều hành) — người nhận / hạn mặc định theo cấu hình của khách
  const addSystem = (t, now = Date.now()) => insert(t, now);
  const get = (id, now = Date.now()) => { const t = rootDb.prepare('SELECT * FROM tasks WHERE id = ?').get(id); return t ? shape(t, now) : null; };
  return { handle, tick, start, collect, notify, list, stats, create, update, config, saveConfig, openCount, assignable, fromClient, clientRequests, addSystem, get, userName, byItem };
}
