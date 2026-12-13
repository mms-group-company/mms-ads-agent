// 54. Cổng khách hàng: chủ doanh nghiệp (vai trò "client") đăng nhập để xem kết quả quảng cáo, báo cáo, phí dịch vụ,
// duyệt / từ chối đề xuất lớn (tăng ngân sách, tạm dừng chiến dịch) và gửi yêu cầu cho agency.
// KHÔNG trả thông tin cá nhân của người mua (tên, số điện thoại) — chỉ số tổng hợp.
import { makeRange } from './range.js';
import { totals } from './report.js';
import { canWs } from './roles.js';
import { KIND_LABEL } from './rules.js';
import { STATUS as INV_STATUS } from './billing.js';

const VN = 7 * 3600_000, DAY = 86400_000;
const vnDate = (ms) => new Date(ms + VN).toISOString().slice(0, 10);
const startOf = (d) => Date.parse(d + 'T00:00:00Z') - VN;
export const BIG_KINDS = ['budget', 'pause'];

async function readJson(req) { let s = ''; for await (const ch of req) { s += ch; if (s.length > 20_000) throw new Error('Dữ liệu quá lớn'); } return s ? JSON.parse(s) : {}; }

export function makePortal({ rootDb, clients, auth, tasks, billing, brand = () => ({}), notify = null }) {
  const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
  const mine = (u) => clients.all().filter((e) => e.ws && canWs(u, e.ws.id));

  function kpis(entry, days, now) {
    const to = vnDate(now - DAY), from = vnDate(now - days * DAY), pFrom = vnDate(now - 2 * days * DAY), pTo = vnDate(now - (days + 1) * DAY);
    return entry.ws.run(() => {
      const t = totals(entry.ws.db, { from, to, start: startOf(from), end: startOf(to) + DAY });
      const p = totals(entry.ws.db, { from: pFrom, to: pTo, start: startOf(pFrom), end: startOf(pTo) + DAY });
      const pick = (x) => ({ cost: x.cost, clicks: x.clicks, leads: x.valid, cpl: x.cpl, won: x.won, revenue: x.revenue, roas: x.roas, invalid: x.invalid, kept: x.kept?.total || 0 });
      return { from, to, cur: pick(t), prev: pick(p) };
    });
  }

  function proposals(entry) {
    return entry.ws.db.prepare(`SELECT id, kind, campaign_name, params, reason, created_at FROM rule_actions WHERE status = 'pending' AND kind IN (${BIG_KINDS.map(() => '?').join(',')}) ORDER BY id DESC LIMIT 20`)
      .all(...BIG_KINDS).map((a) => ({ ...a, params: JSON.parse(a.params || '{}'), label: KIND_LABEL[a.kind] || a.kind }));
  }

  function view(u, entry, now = Date.now()) {
    const row = entry.row;
    let forecast = null;
    try { const f = entry.ws.run(() => entry.ws.budget.forecast(now)); if (f?.hasData) forecast = { leads: f.cur.leads, cost: f.cur.cost, cpl: f.cur.cpl, leadsMtd: f.cur.leadsMtd, prevLeads: f.prev?.leads ?? null }; } catch { /* chưa có dữ liệu */ }
    const invoices = rootDb.prepare("SELECT id, month, number, total, status, paid_at FROM invoices WHERE client_id = ? AND status != 'draft' ORDER BY month DESC LIMIT 12").all(row.id)
      .map((i) => ({ ...i, statusLabel: INV_STATUS[i.status], link: `/r/${row.report_token}/invoice/${i.month}` }));
    return {
      id: row.id, name: row.name, website: row.website,
      k30: kpis(entry, 30, now), k7: kpis(entry, 7, now), forecast,
      reports: { week: `/r/${row.report_token}?p=week`, month: `/r/${row.report_token}?p=month`, last30: `/r/${row.report_token}?p=last30`, review: `/r/${row.report_token}/review` },
      invoices, proposals: proposals(entry), requests: tasks.clientRequests(u, entry.ws.id),
      kpi: (() => { try { return entry.ws.kpi ? entry.ws.run(() => entry.ws.kpi.pinnedSummary(makeRange(vnDate(now - 30 * DAY), vnDate(now - DAY)))) : null; } catch { return null; } })(),
    };
  }

  async function handle(req, res, url, pages) {
    const p = url.pathname;
    if (p !== '/portal' && !p.startsWith('/api/portal')) return false;
    const u = req.user || auth.user(req);
    if (!u) { if (p === '/portal') { res.writeHead(302, { location: '/login?next=/portal' }); res.end(); } else json(res, 401, { error: 'Cần đăng nhập', code: 'LOGIN' }); return true; }
    try {
      if (p === '/portal' && req.method === 'GET') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(pages.portal()); return true; }
      const list = mine(u);
      if (p === '/api/portal' && req.method === 'GET') {
        const id = Number(url.searchParams.get('c') || 0);
        const entry = (id && list.find((e) => e.row.id === id)) || list[0];
        const b = brand();
        return json(res, 200, { me: { name: u.name }, brand: { name: b.name, color: b.color, phone: b.phone, website: b.website, logo: !!b.logo },
          clients: list.map((e) => ({ id: e.row.id, name: e.row.name })), current: entry ? view(u, entry) : null }), true;
      }
      const m = /^\/api\/portal\/(\d+)\/(approve|reject|request)(?:\/(\d+))?$/.exec(p);
      if (m && req.method === 'POST') {
        const entry = list.find((e) => e.row.id === Number(m[1]));
        if (!entry) throw new Error('Không tìm thấy doanh nghiệp');
        if (m[2] === 'request') {
          const b = await readJson(req);
          const t = tasks.fromClient(u, entry.ws.id, { title: b.title, detail: b.detail, urgent: !!b.urgent });
          if (notify) notify(`📨 <b>Yêu cầu từ khách ${String(entry.row.name).replace(/[<>&]/g, '')}</b>${b.urgent ? ' (gấp)' : ''}\n${String(b.title || '').replace(/[<>&]/g, '').slice(0, 200)}${t.assigneeName ? `\nĐã giao: ${t.assigneeName}` : ''}`).catch(() => {});
          return json(res, 200, { ok: true, message: 'Đã gửi yêu cầu — agency sẽ phản hồi sớm' }), true;
        }
        const aid = Number(m[3]);
        const a = entry.ws.db.prepare('SELECT kind, status FROM rule_actions WHERE id = ?').get(aid);
        if (!a || !BIG_KINDS.includes(a.kind)) throw new Error('Không tìm thấy đề xuất');
        const r = await entry.ws.run(() => entry.ws.rules.decide(aid, m[2] === 'approve' ? 'approve' : 'reject', Date.now(), `Khách · ${String(u.name || '').slice(0, 60)}`, { role: 'client' }));
        entry.ws.db.prepare('UPDATE rule_actions SET result = COALESCE(result, ?) WHERE id = ?').run(`${m[2] === 'approve' ? 'Khách duyệt' : 'Khách từ chối'}: ${u.name}`, aid);
        if (notify) notify(`${m[2] === 'approve' ? '✅' : '✋'} Khách <b>${String(entry.row.name).replace(/[<>&]/g, '')}</b> ${m[2] === 'approve' ? 'đã duyệt' : 'đã từ chối'} đề xuất: ${KIND_LABEL[a.kind]}`).catch(() => {});
        return json(res, 200, r), true;
      }
    } catch (e) { return json(res, 400, { error: e.message }), true; }
    return json(res, 404, { error: 'not found' }), true;
  }

  return { handle, view, proposals };
}
