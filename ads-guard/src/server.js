import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, enabled } from './config.js';
import { openDb } from './db.js';
import { normalizeIp } from './fraud.js';
import { summary } from './api.js';
import { onAdsVersionDetected } from './google.js';
import { runSync } from './sync.js';
import { makeSettings } from './settings.js';
import { makeAuth } from './auth.js';
import { makeAdmin } from './admin.js';
import { healthSummary } from './monitor.js';
import { makeWorkspace } from './workspace.js';
import { makeClients } from './clients.js';
import { makeAgency } from './agency.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = (f) => fs.readFileSync(path.join(ROOT, 'public', f));
const TRACKER = file('t.js');
const CHARTJS = file('chart.umd.js');
// Đọc lại HTML mỗi lần để sửa giao diện không cần khởi động lại
const pages = { dashboard: () => file('dashboard.html'), settings: () => file('settings.html'), login: () => file('login.html'), leads: () => file('leads.html'), clients: () => file('clients.html'), optimize: () => file('optimize.html') };

export function createServer(db = openDb(), { sync = runSync, monitorFetch, aiFetch, autoSync = false, background = true } = {}) {
  const rootSettings = makeSettings(db);
  const auth = makeAuth(rootSettings);
  onAdsVersionDetected((v) => rootSettings.set({ 'ads.apiVersion': v }));
  const opts = { monitorFetch: monitorFetch || null, aiFetch: aiFetch || null, background: background && !monitorFetch };
  const root = makeWorkspace({ id: 0, slug: '', db, settings: rootSettings, ...opts });
  const clients = makeClients({ rootDb: db, rootDbPath: db.path || ':memory:', root, rootSettings, ...opts, onCreate: (ws) => { if (autoSync) ws.startSync(); } });
  if (autoSync) root.startSync();
  const agency = makeAgency({ rootDb: db, rootSettings, clients, auth, pages });
  if (background && !monitorFetch) agency.start();

  const rate = new Map(); // giới hạn 120 sự kiện/phút/IP để chống spam DB
  setInterval(() => rate.clear(), 60_000).unref();

  function clientIp(req) {
    if (config.trustProxy) {
      const h = req.headers['cf-connecting-ip'] || req.headers['x-real-ip'] || (req.headers['x-forwarded-for'] || '').split(',')[0];
      if (h) return normalizeIp(h);
    }
    return normalizeIp(req.socket.remoteAddress);
  }
  const admins = new WeakMap();
  const adminOf = (ws) => {
    if (!admins.has(ws)) admins.set(ws, makeAdmin({ db: ws.db, settings: ws.settings, auth, runSync: sync, clientIp, adsScript: ws.adsScript, telegram: ws.telegram, monitor: ws.monitor, ws }));
    return admins.get(ws);
  };

  function cors(req, res) {
    const origin = req.headers.origin;
    if (!origin) return true;
    const ok = !config.allowedOrigins.length || config.allowedOrigins.includes(origin);
    if (ok) { res.setHeader('access-control-allow-origin', origin); res.setHeader('vary', 'origin'); }
    return ok;
  }

  const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };

  async function readBody(req, limit = 16_384) {
    let size = 0; const chunks = [];
    for await (const c of req) { size += c.length; if (size > limit) throw new Error('too large'); chunks.push(c); }
    return Buffer.concat(chunks).toString();
  }

  // Trang HTML của 1 khách hàng: thêm thanh chọn khách + tự thêm tiền tố /c/<tên> vào đường dẫn
  const wsPages = (ws) => Object.fromEntries(Object.entries(pages).map(([k, f]) => [k, () => withBar(f(), ws)]));
  function withBar(html, ws) {
    const B = JSON.stringify(ws.prefix);
    const others = clients.all().length > 1 || ws.id;
    const bar = `<div style="background:#1b1f24;color:#e7eaee;font:13px/1.4 system-ui,sans-serif;padding:7px 16px;display:flex;gap:10px;align-items:center;flex-wrap:wrap">
      <span>Khách hàng: <b>${esc(ws.id ? ws.name : (rootSettings.get('agency.name') || 'Website chính'))}</b></span>
      <a href="/clients" style="color:#9cc0ff">${others ? '⇄ Đổi khách hàng / Báo cáo' : '+ Quản lý nhiều khách hàng'}</a></div>`;
    const script = `<script>(function(){var B=window.BASE=${B};if(!B)return;var f=window.fetch;
      var fix=function(u){return typeof u==='string'&&/^\\/(api|leads|settings|t\\.js)(\\/|\\?|\\.|$)/.test(u)&&!/^\\/api\\/(auth|clients|agency)/.test(u)?B+u:u};
      window.fetch=function(u,o){return f.call(this,fix(u),o)};
      document.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a[href^="/"]');if(!a)return;var h=a.getAttribute('href');
        if(h.indexOf(B+'/')===0||/^\\/(login|clients|oauth|r\\/)/.test(h))return;a.setAttribute('href',B+(h==='/'?'/':h))},true);})();</script>`;
    return String(html).replace('<head>', () => '<head>' + script).replace('<body>', () => '<body>' + bar);
  }

  return Object.assign(http.createServer(async (req, res) => {
    const raw = new URL(req.url, 'http://x');
    try {
      // ----- Dùng chung: Telegram, báo cáo khách hàng, quản lý agency -----
      if (raw.pathname === '/healthz') return json(res, 200, { ok: true });
      if (raw.pathname === '/tg/webhook' && req.method === 'POST') {
        return root.telegram.handleWebhook(req, res, (id) => { const w = clients.byId(id); return w && w.id ? (q, data) => w.run(() => w.telegram.handleCallback(q, data)) : null; });
      }
      if (req.method === 'GET' && raw.pathname === '/chart.umd.js') {
        res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': 'public, max-age=86400' }); return res.end(CHARTJS);
      }
      if (await agency.handle(req, res, raw)) return;

      // ----- Chọn khách hàng theo đường dẫn /c/<tên>/… (không có = website chính) -----
      let ws = root, url = raw;
      const cm = /^\/c\/([a-z0-9-]+)(\/.*)?$/.exec(raw.pathname);
      if (cm) {
        ws = clients.bySlug(cm[1]);
        if (!ws) return json(res, 404, { error: 'Không tìm thấy khách hàng' });
        if (!cm[2]) { res.writeHead(302, { location: ws.prefix + '/' }); return res.end(); }
        url = new URL(cm[2] + raw.search, 'http://x');
      }
      return await ws.run(() => handleWs(ws, req, res, url));
    } catch (e) {
      console.error(e);
      if (!res.headersSent) return json(res, 400, { error: 'bad request' });
    }
  }), { clients, root, agency });

  async function handleWs(ws, req, res, url) {
    const { collector, adsScript, telegram, actions, leads, monitor, rules, competitors, ai } = ws;
    const db = ws.db, admin = adminOf(ws), pages = wsPages(ws);
    {
      // ----- Công khai: script + thu sự kiện -----
      if (req.method === 'GET' && url.pathname === '/t.js') {
        res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': 'public, max-age=3600', 'access-control-allow-origin': '*' });
        return res.end(TRACKER);
      }
      if (url.pathname === '/collect') {
        if (req.method === 'OPTIONS') { cors(req, res); res.setHeader('access-control-allow-methods', 'POST'); res.setHeader('access-control-allow-headers', 'content-type'); res.writeHead(204); return res.end(); }
        if (req.method !== 'POST') return json(res, 405, {});
        if (!cors(req, res)) return json(res, 403, { error: 'origin' });
        const ip = clientIp(req);
        const n = (rate.get(ip) || 0) + 1; rate.set(ip, n);
        if (n > 120) return json(res, 429, {});
        const ev = JSON.parse(await readBody(req));
        collector.handle(ev, { ip, userAgent: req.headers['user-agent'] || '' });
        res.writeHead(204); return res.end();
      }

      // ----- Google Ads Script gửi số liệu / lấy IP cần chặn (xác thực bằng khóa riêng) -----
      if (await adsScript.handle(req, res, url)) return;

      // ----- Đăng nhập, cài đặt, kết nối Google (tự kiểm tra quyền bên trong) -----
      if (await admin(req, res, url, pages)) return;

      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/dashboard')) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(pages.dashboard());
      }
      if (req.method === 'GET' && url.pathname === '/api/summary') {
        const days = Math.min(90, Math.max(1, Number(url.searchParams.get('days')) || 30));
        return json(res, 200, { ...summary(db, days), leadStats: leads.stats(days), health: healthSummary(db) });
      }
      // ----- Khách hàng tiềm năng -----
      if (req.method === 'GET' && url.pathname === '/leads') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(pages.leads()); }
      if (req.method === 'GET' && url.pathname === '/api/leads') {
        const q = url.searchParams;
        return json(res, 200, leads.list({ days: Math.min(365, Math.max(1, Number(q.get('days')) || 30)), status: q.get('status') || '', quality: q.get('quality') || '', q: (q.get('q') || '').slice(0, 100) }));
      }
      if (req.method === 'GET' && url.pathname === '/api/leads.csv') {
        res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="leads-${new Date().toISOString().slice(0, 10)}.csv"` });
        return res.end(leads.csv(Math.min(365, Number(url.searchParams.get('days')) || 90)));
      }
      if (req.method === 'POST' && url.pathname === '/api/leads') {
        try { const r = leads.addManual(JSON.parse(await readBody(req) || '{}')); return json(res, 200, leads.get(r.id)); }
        catch (e) { return json(res, 400, { error: e.message }); }
      }
      const lm = /^\/api\/leads\/(\d+)$/.exec(url.pathname);
      if (req.method === 'POST' && lm) {
        try { return json(res, 200, leads.update(Number(lm[1]), JSON.parse(await readBody(req) || '{}'))); }
        catch (e) { return json(res, 400, { error: e.message }); }
      }
      // ----- Tối ưu: quy tắc tự động, đối thủ, trợ lý AI -----
      if (req.method === 'GET' && url.pathname === '/optimize') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(pages.optimize()); }
      if (req.method === 'GET' && url.pathname === '/api/rules') return json(res, 200, rules.list());
      if (req.method === 'POST' && url.pathname === '/api/rules/config') {
        try { rules.saveConfig(JSON.parse(await readBody(req) || '{}')); } catch (e) { return json(res, 400, { error: e.message }); }
        return json(res, 200, rules.list());
      }
      if (req.method === 'POST' && url.pathname === '/api/rules/check') {
        const ids = await rules.tick();
        return json(res, 200, { ...rules.list(), created: ids.length });
      }
      const rm = /^\/api\/rules\/(\d+)\/(approve|reject)$/.exec(url.pathname);
      if (req.method === 'POST' && rm) {
        const r = await rules.decide(Number(rm[1]), rm[2]);
        return json(res, r.status ? 200 : 404, { ...r, state: rules.list() });
      }
      if (req.method === 'GET' && url.pathname === '/api/competitors') {
        return json(res, 200, competitors.analysis(url.searchParams.has('scope') ? url.searchParams.get('scope') : null));
      }
      if (req.method === 'POST' && url.pathname === '/api/competitors/upload') {
        try {
          const b = JSON.parse(await readBody(req, 8_000_000) || '{}');
          const buf = Buffer.from(String(b.file || ''), 'base64');
          if (!buf.length) throw new Error('Chưa chọn file');
          const r = competitors.importCsv(buf, { from: b.from || '', to: b.to || '' });
          competitors.notifyImport(r.alerts).catch(() => {});
          return json(res, 200, { ...r, analysis: competitors.analysis(null) });
        } catch (e) { return json(res, 400, { error: e.message }); }
      }
      if (req.method === 'POST' && url.pathname === '/api/competitors/delete') {
        const b = JSON.parse(await readBody(req) || '{}');
        competitors.remove(String(b.period_start || ''), String(b.period_end || ''), String(b.scope || ''));
        return json(res, 200, competitors.analysis(null));
      }
      if (req.method === 'GET' && url.pathname === '/api/ai') return json(res, 200, ai.status());
      if (req.method === 'POST' && url.pathname === '/api/ai/settings') {
        const b = JSON.parse(await readBody(req) || '{}');
        const v = {};
        if ('apiKey' in b) {
          const k = String(b.apiKey || '').trim();
          if (k && !/^sk-ant-[\w-]{20,}$/.test(k)) return json(res, 400, { error: 'API key không đúng dạng (bắt đầu bằng sk-ant-…)' });
          v['ai.apiKey'] = k;
        }
        if ('weekly' in b) v.aiWeekly = b.weekly ? '1' : '0';
        ws.settings.set(v);
        return json(res, 200, ai.status());
      }
      if (req.method === 'POST' && url.pathname === '/api/ai/run') {
        const b = JSON.parse(await readBody(req) || '{}');
        const r = await ai.run({ trigger: 'manual' });
        if (b.telegram && !r.error && telegram.enabled()) await telegram.send(ai.telegramText(r)).catch(() => {});
        return json(res, r.error ? 400 : 200, { report: r, error: r.error || null, status: ai.status() });
      }
      if (req.method === 'POST' && url.pathname === '/api/monitor/check') {
        await monitor.tick();
        return json(res, 200, healthSummary(db));
      }
      const m = /^\/api\/flags\/([^/]+)\/(approve|reject|reset)$/.exec(url.pathname);
      if (req.method === 'POST' && m) {
        const r = await actions.decideFlag(normalizeIp(decodeURIComponent(m[1])), m[2]);
        return json(res, r.status ? 200 : 404, r);
      }
      if (req.method === 'POST' && url.pathname === '/api/negatives') {
        const b = JSON.parse(await readBody(req, 200_000) || '{}');
        if (!Array.isArray(b.items) || !b.items.length) return json(res, 400, { message: 'Không có từ nào' });
        return json(res, 200, await actions.addNegatives(b.items.slice(0, 200)));
      }
      if (req.method === 'POST' && url.pathname === '/api/sync') {
        if (!enabled.oauth) return json(res, 400, { message: 'Chưa đăng nhập Google — vào Cài đặt để kết nối' });
        await sync(db);
        return json(res, 200, { ok: true, message: 'Đồng bộ xong' });
      }
      return json(res, 404, { error: 'not found' });
    }
  }
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const db = openDb();
  const server = createServer(db, { autoSync: true });
  server.listen(config.port, () => {
    console.log(`ads-guard chạy tại http://localhost:${config.port}`);
    console.log(`Kết nối: Ads=${enabled.ads} GA4=${enabled.ga4} GSC=${enabled.gsc} · ${server.clients.live.size} khách hàng khác`);
  });
}
