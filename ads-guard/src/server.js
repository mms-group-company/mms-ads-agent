import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, enabled } from './config.js';
import { openDb } from './db.js';
import { makeCollector } from './collector.js';
import { normalizeIp } from './fraud.js';
import { summary } from './api.js';
import { onAdsVersionDetected } from './google.js';
import { makeActions } from './actions.js';
import { makeTelegram } from './telegram.js';
import { runSync, startSyncLoop } from './sync.js';
import { makeSettings } from './settings.js';
import { makeAuth } from './auth.js';
import { makeAdmin } from './admin.js';
import { makeAdsScript } from './adsScript.js';
import { makeLeads } from './leads.js';
import { makeMonitor, healthSummary } from './monitor.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = (f) => fs.readFileSync(path.join(ROOT, 'public', f));
const TRACKER = file('t.js');
const CHARTJS = file('chart.umd.js');
// Đọc lại HTML mỗi lần để sửa giao diện không cần khởi động lại
const pages = { dashboard: () => file('dashboard.html'), settings: () => file('settings.html'), login: () => file('login.html'), leads: () => file('leads.html') };

export function createServer(db = openDb(), { sync = runSync, monitorFetch } = {}) {
  const settings = makeSettings(db);
  const auth = makeAuth(settings);
  onAdsVersionDetected((v) => settings.set({ 'ads.apiVersion': v }));
  const adsScript = makeAdsScript({ db, settings });
  const actions = makeActions({ db, adsScript });
  const leads = makeLeads(db);
  const telegram = makeTelegram({ db, settings, actions, leads });
  const monitor = makeMonitor({ db, send: (t) => (telegram.enabled() ? telegram.send(t) : null), ...(monitorFetch ? { fetchImpl: monitorFetch } : {}) });
  const collector = makeCollector(db, {
    leads,
    // IP điểm rất cao được tự duyệt → đẩy ngay nếu đang dùng Google Ads API (Script sẽ tự lấy trong lần chạy tới)
    onFlag: (ip, kind) => { if (kind === 'auto') actions.pushAutoApproved().catch((e) => console.error('[auto]', e.message)); },
  });
  const rate = new Map(); // giới hạn 120 sự kiện/phút/IP để chống spam DB
  setInterval(() => rate.clear(), 60_000).unref();
  setInterval(() => collector.sweep(), 30_000).unref();
  setInterval(() => { actions.pushAutoApproved().catch(() => {}); actions.pushNegatives().catch(() => {}); }, 10 * 60_000).unref();
  telegram.start();
  if (!monitorFetch) monitor.start();

  function clientIp(req) {
    if (config.trustProxy) {
      const h = req.headers['cf-connecting-ip'] || req.headers['x-real-ip'] || (req.headers['x-forwarded-for'] || '').split(',')[0];
      if (h) return normalizeIp(h);
    }
    return normalizeIp(req.socket.remoteAddress);
  }
  const admin = makeAdmin({ db, settings, auth, runSync: sync, clientIp, adsScript, telegram, monitor });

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

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    try {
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
      if (url.pathname === '/healthz') return json(res, 200, { ok: true });

      // ----- Google Ads Script gửi số liệu / lấy IP cần chặn (xác thực bằng khóa riêng) -----
      if (await adsScript.handle(req, res, url)) return;
      if (url.pathname === '/tg/webhook' && req.method === 'POST') return telegram.handleWebhook(req, res);

      // ----- Đăng nhập, cài đặt, kết nối Google (tự kiểm tra quyền bên trong) -----
      if (await admin(req, res, url, pages)) return;

      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/dashboard')) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(pages.dashboard());
      }
      if (req.method === 'GET' && url.pathname === '/chart.umd.js') {
        res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': 'private, max-age=86400' }); return res.end(CHARTJS);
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
    } catch (e) {
      console.error(e);
      if (!res.headersSent) return json(res, 400, { error: 'bad request' });
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const db = openDb();
  createServer(db).listen(config.port, () => {
    console.log(`ads-guard chạy tại http://localhost:${config.port}`);
    console.log(`Kết nối: Ads=${enabled.ads} GA4=${enabled.ga4} GSC=${enabled.gsc} OfflineConv=${enabled.offlineConversions}`);
  });
  startSyncLoop(db);
}
