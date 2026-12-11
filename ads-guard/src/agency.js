// Chế độ agency: quản lý nhiều khách hàng, thương hiệu (logo MMS), báo cáo tuần/tháng qua link & email.
import crypto from 'node:crypto';
import { enabled } from './config.js';
import { publicBaseUrl } from './auth.js';
import { buildReport, renderReportPage, renderEmail, quickStats, periodRange, PERIODS } from './report.js';
import { sendMail } from './mailer.js';

const VN = 7 * 3600_000;
const LOGO_MAX = 400_000;

export function makeAgency({ rootDb, rootSettings, clients, auth, pages, canSee = () => true, grant = () => {}, billing = null, benchmark = null }) {
  const get = (k) => rootSettings.get(k) || '';
  // Chưa nhập "Website công ty" → dùng website của dự án được chọn làm website chính
  const mainSite = () => { try { return rootDb.prepare('SELECT website FROM clients WHERE id = ?').get(clients.mainId())?.website || ''; } catch { return ''; } };
  const brand = () => ({ name: get('agency.name'), color: get('agency.color') || '#1f5fd1', phone: get('agency.phone'), website: get('agency.website') || mainSite(), logo: get('agency.logo'), email: get('agency.email'), address: get('agency.address'), appName: get('agency.appName') });
  const smtp = () => ({ host: get('agency.smtpHost'), port: Number(get('agency.smtpPort')) || 465, user: get('agency.smtpUser'), pass: get('agency.smtpPass'), from: get('agency.smtpFrom') || get('agency.smtpUser'), fromName: get('agency.name') });
  const baseUrl = (req) => (req ? publicBaseUrl(req) : (process.env.PUBLIC_URL || get('_publicUrl') || '').replace(/\/$/, ''));
  const logoUrl = (base) => { const l = get('agency.logo'); return l && base ? `${base}/brand/logo?v=${crypto.createHash('md5').update(l).digest('hex').slice(0, 8)}` : ''; };
  const link = (row, base, p) => `${base}/r/${row.report_token}${p ? `?p=${p}` : ''}`;

  function report(entry, p, now = Date.now()) {
    return entry.ws.run(() => buildReport(entry.ws.db, p, now));
  }

  async function sendReport(entry, p = 'week', { to = null, now = Date.now(), base = baseUrl() } = {}) {
    if (!base) throw new Error('Chưa biết địa chỉ web của hệ thống — mở trang quản trị 1 lần để hệ thống ghi nhận');
    const R = report(entry, p, now);
    // Báo cáo tháng gửi cho khách: kèm đề nghị thanh toán phí dịch vụ (47) + so sánh mặt bằng ngành (48)
    const extra = [];
    if (p === 'month' && !to && billing) { const b = billing.forMonthlyReport(entry, R.period.from.slice(0, 7), base); if (b) extra.push(b); }
    if (benchmark) { const b = benchmark.emailBlock(entry, now); if (b) extra.push(b); }
    const mail = renderEmail({ report: R, client: entry.row.name, brand: brand(), link: link(entry.row, base, R.period.p), logoUrl: logoUrl(base),
      extra: extra.length ? { html: extra.map((x) => x.html).join(''), text: extra.map((x) => x.text).join('\n') } : null });
    const recipients = to || entry.row.report_emails;
    const out = { email: null, telegram: false };
    if (recipients) out.email = await sendMail(smtp(), { to: recipients, ...mail });
    if (!to && entry.ws.telegram.enabled() && !entry.ws.telegram.muted?.('reports')) {
      await entry.ws.run(() => entry.ws.telegram.send(`📑 <b>${mail.subject.replace(/[<>&]/g, '')}</b>\n${R.highlights.slice(0, 3).map((h) => '• ' + h.replace(/[<>&]/g, '')).join('\n')}\n<a href="${link(entry.row, base, R.period.p)}">Xem báo cáo</a>`)).catch(() => {});
      out.telegram = true;
    }
    return out;
  }

  const once = (key) => {
    if (rootDb.prepare('SELECT 1 FROM alerts_sent WHERE key = ?').get(key)) return false;
    rootDb.prepare('INSERT INTO alerts_sent (key, at) VALUES (?,?)').run(key, Date.now());
    return true;
  };

  // Xóa hẳn 1 khách + dọn dữ liệu liên quan ở CSDL chung (giữ hóa đơn / đơn thanh toán làm chứng từ)
  function purge(id) {
    clients.remove(id);
    for (const sql of ['DELETE FROM tasks WHERE ws_id = ?', 'DELETE FROM billing_plans WHERE client_id = ?', 'DELETE FROM saas_subs WHERE client_id = ?']) { try { rootDb.prepare(sql).run(id); } catch { /* bảng chưa có */ } }
    try {
      for (const x of rootDb.prepare("SELECT id, clients FROM users WHERE clients != 'all'").all()) {
        let ids = []; try { ids = JSON.parse(x.clients || '[]'); } catch { continue; }
        if (ids.includes(id)) rootDb.prepare('UPDATE users SET clients = ? WHERE id = ?').run(JSON.stringify(ids.filter((v) => v !== id)), x.id);
      }
    } catch { /* bỏ qua */ }
  }
  // Thùng rác quá 7 ngày → xóa hẳn
  function purgeTrash(now = Date.now()) {
    const done = [];
    for (const id of clients.purgeDue(now)) { try { purge(id); done.push(id); } catch (e) { console.error('[trash]', e.message); } }
    return done;
  }

  // Lịch gửi: báo cáo tuần sáng thứ Hai, báo cáo tháng sáng ngày 1 (từ 8h giờ VN)
  async function tick(now = Date.now()) {
    purgeTrash(now);
    const vn = new Date(now + VN);
    if (vn.getUTCHours() < 8) return [];
    const sent = [];
    const jobs = [];
    if (vn.getUTCDay() === 1) jobs.push('week');
    if (vn.getUTCDate() === 1) jobs.push('month');
    for (const p of jobs) {
      const r = periodRange(p, now);
      for (const entry of clients.all()) {
        if (!entry.ws || !(p === 'week' ? entry.row.report_weekly : entry.row.report_monthly)) continue;
        if (!entry.row.report_emails && !entry.ws.telegram.enabled()) continue;
        if (!once(`report|${p}|${entry.row.id}|${r.from}`)) continue;
        try { await sendReport(entry, p, { now }); sent.push([entry.row.id, p]); }
        catch (e) { console.error(`[report] ${entry.row.name}: ${e.message}`); rootDb.prepare('INSERT INTO sync_log (source, ok, message, at) VALUES (?,?,?,?)').run(`report_${entry.row.id}`, 0, e.message, Date.now()); }
      }
    }
    // 53. Nhắc công nợ (từ 9h sáng)
    if (billing && vn.getUTCHours() >= 9) {
      const rootEntry = clients.all().find((e) => !e.row.slug && e.ws);
      await billing.remindDebts({ now, base: baseUrl(), once,
        send: (to, mail) => sendMail(smtp(), { to, ...mail }),
        notify: rootEntry?.ws.telegram.agencyEnabled() ? (t) => rootEntry.ws.run(() => rootEntry.ws.telegram.sendAgency(t)) : null }).catch((e) => console.error('[debt]', e.message));
    }
    return sent;
  }
  function start() { const h = setInterval(() => tick().catch(() => {}), 10 * 60_000); h.unref(); return h; }

  function listClients(req) {
    const base = baseUrl(req);
    const mainId = clients.mainId();
    return clients.all().filter(({ row }) => canSee(req, row.id)).map(({ row, ws }) => {
      const info = ws.run(() => ({ stats: quickStats(ws.db), forecast: (() => { try { const f = ws.budget.forecast(); return f.hasData ? { leads: f.cur.leads, cost: f.spend.forecast, cpl: f.cur.cpl, prevLeads: f.prev.leads, plan: f.spend.plan } : null; } catch { return null; } })(), ads: enabled.ads, script: ws.adsScript.status().connected, ga4: enabled.ga4, gsc: enabled.gsc }));
      const err = rootDb.prepare('SELECT message, at FROM sync_log WHERE source = ? ORDER BY id DESC LIMIT 1').get(`report_${row.id}`);
      return { id: row.id, slug: row.slug, name: row.name, website: row.website, isRoot: !row.slug, isMain: row.id === mainId, dashboard: ws.prefix + '/',
        reportLink: link(row, base), reportEmails: row.report_emails, weekly: !!row.report_weekly, monthly: !!row.report_monthly,
        reportError: err && Date.now() - err.at < 8 * 86400_000 ? err.message : null, industry: row.industry || '', benchReport: row.bench_report !== 0, ...info };
    });
  }

  function agencyState() {
    const b = brand(), s = smtp();
    return { brand: { name: b.name, color: b.color, phone: b.phone, website: b.website, logo: b.logo, email: b.email, address: b.address, appName: b.appName },
      smtp: { host: s.host, port: s.port, user: s.user, from: get('agency.smtpFrom'), hasPass: !!s.pass } };
  }

  function saveAgency(b) {
    const v = {};
    const str = (x, n = 200) => String(x ?? '').trim().slice(0, n);
    if (b.name !== undefined) v['agency.name'] = str(b.name, 100);
    if (b.color !== undefined) { if (b.color && !/^#[0-9a-f]{6}$/i.test(b.color)) throw new Error('Màu không hợp lệ'); v['agency.color'] = str(b.color, 7); }
    if (b.phone !== undefined) v['agency.phone'] = str(b.phone, 50);
    if (b.website !== undefined) v['agency.website'] = str(b.website, 200);
    if (b.email !== undefined) { const e = str(b.email, 200); if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new Error('Email liên hệ không hợp lệ'); v['agency.email'] = e; }
    if (b.address !== undefined) v['agency.address'] = str(b.address, 300);
    if (b.appName !== undefined) v['agency.appName'] = str(b.appName, 80);
    if (b.logo !== undefined) {
      if (b.logo && !/^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(b.logo)) throw new Error('Logo phải là ảnh PNG, JPG, WEBP hoặc SVG');
      if (b.logo.length > LOGO_MAX) throw new Error('Logo quá lớn (tối đa ~300KB)');
      v['agency.logo'] = b.logo || null;
    }
    if (b.smtpHost !== undefined) v['agency.smtpHost'] = str(b.smtpHost, 100);
    if (b.smtpPort !== undefined) { const p = Number(b.smtpPort); if (![25, 465, 587, 2525].includes(p)) throw new Error('Cổng SMTP thường là 465 hoặc 587'); v['agency.smtpPort'] = String(p); }
    if (b.smtpUser !== undefined) v['agency.smtpUser'] = str(b.smtpUser, 200);
    if (b.smtpPass) v['agency.smtpPass'] = String(b.smtpPass).replace(/\s+/g, '').slice(0, 200); // mật khẩu ứng dụng Gmail hay có dấu cách
    if (b.smtpFrom !== undefined) v['agency.smtpFrom'] = str(b.smtpFrom, 200);
    rootSettings.set(v);
  }

  const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
  async function readJson(req, limit = 600_000) {
    let s = ''; for await (const c of req) { s += c; if (s.length > limit) throw new Error('Dữ liệu quá lớn'); }
    return s ? JSON.parse(s) : {};
  }

  // Trả true nếu đã xử lý
  async function handle(req, res, url) {
    const p = url.pathname;
    // ----- Công khai: trang báo cáo cho khách & logo -----
    const rm = /^\/r\/([\w-]{16,})$/.exec(p);
    if (rm && req.method === 'GET') {
      const entry = clients.byToken(rm[1]);
      if (!entry) { res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' }); res.end('<meta charset="utf-8"><p style="font-family:sans-serif;padding:24px">Link báo cáo không tồn tại hoặc đã được thay mới. Vui lòng liên hệ đơn vị quản lý quảng cáo.</p>'); return true; }
      const per = PERIODS[url.searchParams.get('p')] ? url.searchParams.get('p') : 'week';
      const R = report(entry, per);
      const extra = (per === 'month' && billing ? billing.reportBlock(entry, R.period.from.slice(0, 7), rm[1]) : '') + (benchmark ? benchmark.pageBlock(entry) : '');
      const html = renderReportPage({ report: R, client: entry.row.name, brand: brand(), token: rm[1], logoUrl: logoUrl(baseUrl(req)), extra });
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, max-age=300', 'x-robots-tag': 'noindex', 'referrer-policy': 'no-referrer' });
      res.end(html); return true;
    }
    if (p === '/brand/logo' && req.method === 'GET') {
      const m = /^data:([^;]+);base64,(.*)$/.exec(get('agency.logo'));
      if (!m) { res.writeHead(404); res.end(); return true; }
      res.writeHead(200, { 'content-type': m[1], 'cache-control': 'public, max-age=86400', ...(m[1].includes('svg') ? { 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" } : {}) });
      res.end(Buffer.from(m[2], 'base64')); return true;
    }

    // ----- Quản trị agency (cần đăng nhập) -----
    if (p !== '/clients' && !p.startsWith('/api/clients') && !p.startsWith('/api/agency')) return false;
    if (!auth.isAuthed(req)) {
      if (p === '/clients') { res.writeHead(302, { location: '/login?next=/clients' }); res.end(); } else json(res, 401, { error: 'Cần đăng nhập', code: 'LOGIN' });
      return true;
    }
    if (req.method === 'POST' && req.headers.origin && req.headers.origin !== publicBaseUrl(req)) { json(res, 403, { error: 'origin' }); return true; }
    if (p === '/clients' && req.method === 'GET') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(pages.clients()); return true; }

    try {
      const owner = !req.user || req.user.role === 'owner';
      if (p.startsWith('/api/agency') && !owner) return json(res, 403, { error: 'Chỉ chủ agency', code: 'FORBIDDEN' }), true;
      if (p === '/api/agency' && req.method === 'GET') return json(res, 200, agencyState()), true;
      if (p === '/api/agency' && req.method === 'POST') { saveAgency(await readJson(req)); return json(res, 200, agencyState()), true; }
      // Chọn dự án làm website chính của agency (chỉ chủ agency)
      if (p === '/api/agency/main' && req.method === 'POST') return json(res, 200, { ok: true, ...clients.setMain((await readJson(req)).id) }), true;
      if (p === '/api/agency/test-email' && req.method === 'POST') {
        const b = await readJson(req);
        if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(String(b.to || ''))) throw new Error('Nhập email nhận thử');
        const entry = clients.all().find((e) => canSee(req, e.row.id)) || clients.all()[0];
        await sendReport(entry, 'week', { to: String(b.to), base: baseUrl(req) });
        return json(res, 200, { ok: true, message: `Đã gửi email thử tới ${b.to}` }), true;
      }
      if (p === '/api/clients' && req.method === 'GET') return json(res, 200, { items: listClients(req), archived: clients.all({ archived: true }).filter((e) => e.row.slug && canSee(req, e.row.id)).map((e) => ({ id: e.row.id, name: e.row.name })),
        trash: clients.trashed().filter((x) => canSee(req, x.id)) }), true;
      if (p === '/api/clients' && req.method === 'POST') {
        const ws = clients.create(await readJson(req));
        grant(req, ws); // quản lý chỉ được giao vài khách → tự thêm khách vừa tạo vào danh sách của mình
        return json(res, 200, { ok: true, id: ws.id, dashboard: ws.prefix + '/', settings: ws.prefix + '/settings', onboard: `/status?c=${ws.id}&new=1` }), true;
      }
      const dm = /^\/api\/clients\/(\d+)\/delete$/.exec(p);
      if (dm && req.method === 'POST') {
        const id = Number(dm[1]), u = auth.user(req);
        if (u?.role !== 'owner') throw new Error('Chỉ chủ tài khoản mới được xóa vĩnh viễn');
        const r = rootDb.prepare('SELECT name, archived, deleted_at FROM clients WHERE id = ?').get(id);
        if (!r) throw new Error('Không tìm thấy khách hàng');
        const b = await readJson(req);
        if (String(b.confirm || '').trim().toLowerCase() !== String(r.name).trim().toLowerCase()) throw new Error('Gõ đúng tên khách hàng để xác nhận xóa');
        // Bấm xóa → thùng rác 7 ngày (ngừng ngay, khôi phục được). now: true (chỉ với khách đã trong thùng rác) → xóa hẳn luôn
        if (b.now) {
          if (r.deleted_at == null) throw new Error('Chỉ xóa ngay được khách đã nằm trong thùng rác');
          purge(id);
          return json(res, 200, { ok: true, purged: true }), true;
        }
        return json(res, 200, { ok: true, ...clients.trash(id) }), true;
      }
      const m = /^\/api\/clients\/(\d+)(\/send-report)?$/.exec(p);
      if (m && req.method === 'POST') {
        if (!canSee(req, Number(m[1]))) throw new Error('Tài khoản của bạn không được giao khách hàng này');
        const b = await readJson(req);
        if (m[2]) {
          const entry = clients.all().find((e) => e.row.id === Number(m[1]));
          if (!entry) throw new Error('Không tìm thấy khách hàng');
          if (!entry.row.report_emails && !entry.ws.telegram.enabled()) throw new Error('Chưa có email nhận báo cáo');
          const r = await sendReport(entry, PERIODS[b.period] ? b.period : 'week', { base: baseUrl(req) });
          return json(res, 200, { ok: true, message: `Đã gửi${r.email ? ` email tới ${r.email.to.join(', ')}` : ''}${r.telegram ? `${r.email ? ' và' : ''} Telegram` : ''}` }), true;
        }
        clients.update(Number(m[1]), b);
        return json(res, 200, { ok: true }), true;
      }
    } catch (e) { return json(res, 400, { error: e.message }), true; }
    return json(res, 404, { error: 'not found' }), true;
  }

  return { handle, tick, start, sendReport, brand, listClients, purgeTrash };
}
