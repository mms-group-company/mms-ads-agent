// Nhân viên & phân quyền: chặn đường dẫn theo vai trò + khách hàng được giao, trang /team, nhật ký thao tác.
import { publicBaseUrl } from './auth.js';
import { adsQuotaStatus } from './google.js';
import { ROLES, PERMS, can, canWs, permFor, rootPermFor, homePage, actionLabel } from './roles.js';
// POST không thay đổi gì (sự kiện dùng app ẩn danh, xem trước, kiểm tra thử) → không ghi vào Nhật ký thao tác
const NO_AUDIT = /^(\/c\/[a-z0-9-]+)?\/api\/(ui\/ev$|.*\/preview$|auth\/)/;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function makeTeam({ rootDb, auth, clients, pages }) {
  rootDb.exec(`CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, user_id INTEGER, user_name TEXT, role TEXT, ws_id INTEGER, method TEXT, path TEXT, ip TEXT
  ); CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log(at);`);
  const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
  const redirect = (res, to) => { res.writeHead(302, { location: to }); res.end(); };
  let pruned = 0;

  function audit(u, wsId, req, path) {
    rootDb.prepare('INSERT INTO audit_log (at, user_id, user_name, role, ws_id, method, path, ip) VALUES (?,?,?,?,?,?,?,?)')
      .run(Date.now(), u.id, u.name, u.role, wsId, req.method, path.slice(0, 300), String(req.socket?.remoteAddress || '').slice(0, 60));
    if (Date.now() - pruned > 86400_000) { pruned = Date.now(); rootDb.prepare('DELETE FROM audit_log WHERE at < ?').run(Date.now() - 365 * 86400_000); }
  }

  // Các khách hàng (workspace) nhân viên được vào
  const wsList = (u) => clients.all().filter((e) => e.ws && canWs(u, e.ws.id)).map((e) => ({ id: e.ws.id, slug: e.row.slug, name: e.row.name, prefix: e.ws.prefix }));
  // Màn hình đầu tiên theo vai trò (kế hoạch UX mục 7):
  //   sale → Khách liên hệ · nhân viên quảng cáo → Việc cần làm · khách tự đăng ký → Kết nối (tới khi xong) rồi Tổng quan
  //   chủ agency / quản lý / superadmin có từ 2 khách → Việc cần làm của mọi khách · còn lại → Tổng quan
  function home(u) {
    const page = homePage(u);
    const list = wsList(u), ws = list[0];
    if (u.mustChange || u.needs2fa) return '/team';
    if (page === '/portal') return page;
    if (!page || !ws) return '/team';
    if (u.role === 'ads' && can(u, 'optimize.view')) return ws.prefix + '/coach';
    if (u.role === 'subscriber' && can(u, 'settings') && extra.startLeft && safe(() => extra.startLeft(ws.id), 0) > 0) return ws.prefix + '/start';
    if (['owner', 'manager', 'superadmin'].includes(u.role) && can(u, 'tasks.manage') && list.length > 1) return '/tasks';
    return ws.prefix + page;
  }
  const safe = (f, d) => { try { return f(); } catch { return d; } };

  function deny(req, res, u, path, why) {
    if (path.startsWith('/api/')) return json(res, 403, { error: why || 'Tài khoản của bạn không có quyền làm việc này. Liên hệ chủ agency nếu cần.', code: 'FORBIDDEN' }), true;
    const h = home(u);
    if (req.method === 'GET' && h && h !== (req.url || '').split('?')[0]) return redirect(res, h), true;
    res.writeHead(403, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<meta charset="utf-8"><meta name="viewport" content="width=device-width"><div style="font:15px system-ui;padding:32px;max-width:520px;margin:auto">
      <h2>Không có quyền truy cập</h2><p>Tài khoản <b>${esc(u.name)}</b> (${esc(ROLES[u.role]?.label)}) không được mở trang này.</p><p><a href="/team">Tài khoản của tôi</a> · <a href="#" onclick="fetch('/api/auth/logout',{method:'POST'}).then(()=>location.href='/login');return false">Đăng xuất</a></p></div>`);
    return true;
  }

  // Gọi trước khi xử lý mọi đường dẫn. Trả true nếu đã chặn. Chưa đăng nhập → để phần sau tự chuyển tới trang đăng nhập.
  function check(req, res, path, perm, wsId) {
    if (!perm || perm === 'public') return false;
    const u = auth.user(req);
    if (!u) return false;
    req.user = u;
    if (u.mustChange && perm !== 'login' && !(path === '/api/me/password')) {
      if (path.startsWith('/api/')) return json(res, 403, { error: 'Cần đổi mật khẩu trước khi làm việc', code: 'PW_CHANGE' }), true;
      return redirect(res, '/team'), true;
    }
    // Vai trò bắt buộc đăng nhập 2 lớp mà chưa cài → chỉ được vào trang cài đặt
    if (u.needs2fa && perm !== 'login') {
      if (path.startsWith('/api/')) return json(res, 403, { error: 'Cần bật đăng nhập 2 lớp trước khi làm việc (vào Tài khoản của tôi)', code: '2FA_SETUP' }), true;
      return redirect(res, '/team#2fa'), true;
    }
    const only = ROLES[u.role]?.only; // vai trò chỉ được vào vài đường dẫn (khách hàng)
    if (only && !only.some((x) => path === x || path.startsWith(x + '/'))) return deny(req, res, u, path);
    if (wsId != null && !canWs(u, wsId)) return deny(req, res, u, path, 'Tài khoản của bạn không được giao khách hàng này');
    if (!can(u, perm)) return deny(req, res, u, path);
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS' && !NO_AUDIT.test(path)) audit(u, wsId ?? null, req, path);
    return false;
  }
  const gateWs = (req, res, ws, path) => check(req, res, path, permFor(req.method, path, ws.id), ws.id);
  const gateRoot = (req, res, path) => check(req, res, path, rootPermFor(req.method, path), null);

  const extra = {}; // server gắn thêm: số việc đang mở…
  const meInfo = (u, slug = '') => {
    const list = wsList(u);
    const cur = list.find((w) => w.slug === slug) || null;
    return { id: u.id, name: u.name, username: u.username, role: u.role, roleLabel: ROLES[u.role]?.label, perms: ROLES[u.role]?.perms || [],
      mustChange: u.mustChange, saleName: u.saleName, tg: u.tg || '', twofa: auth.twofaState(u), clients: list.map(({ slug: s, name, prefix }) => ({ slug: s, name, prefix })), current: cur?.slug ?? null,
      tasksOpen: extra.tasksOpen ? extra.tasksOpen(u) : 0, saas: extra.saas ? extra.saas(u) : null, billing: u.role === 'owner',
      pages: { '/': can(u, 'dashboard.view'), '/leads': can(u, 'leads.view'), '/conversions': can(u, 'dashboard.view'), '/optimize': can(u, 'optimize.view'), '/convert': can(u, 'convert.view'), '/growth': can(u, 'optimize.view'), '/business': can(u, 'optimize.view'), '/kpi': can(u, 'dashboard.view'), '/analytics': can(u, 'dashboard.view'), '/exec': can(u, 'clients.manage'), '/chairman': can(u, 'group.view'), '/settings': can(u, 'settings'), '/clients': can(u, 'clients.manage'),
        '/protect': can(u, 'dashboard.view'), '/seo': can(u, 'optimize.view'), '/web-audit': can(u, 'optimize.view'), '/zalo': can(u, 'convert.view'), '/adsplus': can(u, 'optimize.view'), '/setup': can(u, 'optimize.view'), '/measure': can(u, 'optimize.view'), '/start': can(u, 'settings'), '/campaigns': can(u, 'optimize.view'), '/coach': can(u, 'optimize.view'), '/connect': can(u, 'settings'), '/status': can(u, 'clients.manage'), '/audits': can(u, 'clients.manage'),
        '/mcc': can(u, 'clients.manage') && (u.role === 'owner' || u.clients === 'all'), '/billing': u.role === 'owner', '/saas': u.role === 'owner', '/platform': can(u, 'platform.view'), '/ads-quota': can(u, 'system') } };
  };

  function auditList({ user = '', limit = 300 } = {}) {
    const names = new Map(clients.all({ archived: false }).concat(clients.all({ archived: true })).map((e) => [e.row.slug ? e.row.id : 0, e.row.name]));
    // Bỏ dòng cũ đã ghi nhầm (sự kiện dùng app, xem trước) — nhật ký chỉ gồm thao tác thay đổi
    const rows = (user ? rootDb.prepare('SELECT * FROM audit_log WHERE user_id = ? ORDER BY id DESC LIMIT ?').all(Number(user), limit * 3)
      : rootDb.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?').all(limit * 3)).filter((r) => !NO_AUDIT.test(r.path)).slice(0, limit);
    return rows.map((r) => ({ at: r.at, user: r.user_name, userId: r.user_id, role: ROLES[r.role]?.label || r.role, client: r.ws_id == null ? '' : names.get(r.ws_id) || '', action: actionLabel(r.path) }));
  }

  async function readJson(req) { let s = ''; for await (const c of req) { s += c; if (s.length > 20_000) throw new Error('too large'); } return s ? JSON.parse(s) : {}; }

  // /team, /api/me, /api/users, /api/audit (đã qua gateRoot)
  async function handle(req, res, url) {
    const p = url.pathname;
    if (rootPermFor(req.method, p) == null || !['/team', '/api/me', '/api/users', '/api/audit'].some((x) => p === x || p.startsWith(x + '/'))) return false;
    const u = req.user || auth.user(req);
    if (!u) {
      if (p === '/team') return redirect(res, '/login?next=/team'), true;
      return json(res, 401, { error: 'Cần đăng nhập', code: 'LOGIN' }), true;
    }
    if (req.method === 'POST' && req.headers.origin && req.headers.origin !== publicBaseUrl(req)) return json(res, 403, { error: 'origin' }), true;
    try {
      if (p === '/team' && req.method === 'GET') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(pages.team()); return true; }
      if (p === '/api/me' && req.method === 'GET') { const q = adsQuotaStatus(); return json(res, 200, { ...meInfo(u, url.searchParams.get('ws') || ''), home: home(u), ...(q.blocked ? { adsQuota: { blocked: true, kind: q.kind, untilVn: q.untilVn, retryAt: q.retryAt, retryAtVn: q.retryAtVn || null } } : {}) }), true; }
      if (p === '/api/me/password' && req.method === 'POST') {
        const b = await readJson(req);
        const nu = auth.changeOwnPassword(u, b.current, b.password);
        auth.issue(res, req, nu); // phiên cũ hết hạn (đổi mật khẩu) → cấp phiên mới cho thiết bị này
        return json(res, 200, { ok: true, home: home(nu) }), true;
      }
      // ----- Đăng nhập 2 lớp của chính mình -----
      if (p === '/api/me/2fa/start' && req.method === 'POST') return json(res, 200, auth.twofaStart(u)), true;
      if (p === '/api/me/2fa/enable' && req.method === 'POST') {
        const codes = auth.twofaEnable(u, (await readJson(req)).code);
        return json(res, 200, { codes, home: home(auth.getUser(u.id)) }), true;
      }
      if (p === '/api/me/2fa/disable' && req.method === 'POST') {
        const b = await readJson(req);
        auth.twofaDisable(u, b.password, b.code);
        if (u.id) auth.issue(res, req, auth.getUser(u.id)); // phiên cũ hết hạn → cấp lại cho thiết bị này
        return json(res, 200, { ok: true }), true;
      }
      if (p === '/api/me/profile' && req.method === 'POST') {
        const b = await readJson(req);
        if (u.id) auth.updateUser(u.id, { tg: b.tg }); else auth.setOwnerTg(b.tg);
        return json(res, 200, { ok: true }), true;
      }
      // ----- Chỉ chủ agency -----
      if (p === '/api/users' && req.method === 'GET') {
        return json(res, 200, { users: auth.listUsers(), roles: ROLES, perms: PERMS,
          clients: clients.all().filter((e) => e.ws).map((e) => ({ id: e.ws.id, name: e.row.name })),
          owner: { name: auth.adminUser(), twofaOn: auth.twofaOn({ id: 0 }) }, twofaRoles: auth.twofaRoles() }), true;
      }
      if (p === '/api/users/2fa-policy' && req.method === 'POST') {
        const roles = (await readJson(req)).roles || [];
        if (roles.includes('owner') && !auth.twofaOn({ id: 0 })) throw new Error('Hãy bật đăng nhập 2 lớp cho tài khoản của chính mình (ở trên) trước khi bắt buộc cho Chủ agency');
        return json(res, 200, { twofaRoles: auth.setTwofaRoles(roles), users: auth.listUsers() }), true;
      }
      if (p === '/api/users' && req.method === 'POST') return json(res, 200, { user: auth.createUser(await readJson(req)), users: auth.listUsers() }), true;
      // Đăng xuất mọi người ở mọi thiết bị + đổi khoá ký phiên; người đang bấm được đăng nhập lại ngay
      if (p === '/api/users/revoke-all' && req.method === 'POST') {
        auth.revokeAll(); auth.issue(res, req, auth.getUser(u.id));
        return json(res, 200, { ok: true, message: 'Đã đăng xuất tất cả tài khoản trên mọi thiết bị' }), true;
      }
      const rv = /^\/api\/users\/(\d+)\/revoke$/.exec(p);
      if (rv && req.method === 'POST') { auth.revokeUser(Number(rv[1])); return json(res, 200, { ok: true, users: auth.listUsers() }), true; }
      const m = /^\/api\/users\/(\d+)(\/delete)?$/.exec(p);
      if (m && req.method === 'POST') {
        if (m[2]) auth.deleteUser(Number(m[1])); else auth.updateUser(Number(m[1]), await readJson(req));
        return json(res, 200, { users: auth.listUsers() }), true;
      }
      if (p === '/api/audit' && req.method === 'GET') return json(res, 200, { items: auditList({ user: url.searchParams.get('user') || '' }) }), true;
    } catch (e) { return json(res, 400, { error: e.message }), true; }
    return json(res, 404, { error: 'not found' }), true;
  }

  return { gateWs, gateRoot, handle, home, meInfo, extra, wsList, // id trong bảng clients → id khách hàng (website chính = 0)
    canSee: (req, id) => canWs(req.user || auth.user(req), Number(id) === clients.rootRow().id ? 0 : Number(id)) };
}
