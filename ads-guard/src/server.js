import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, enabled } from './config.js';
import { openDb } from './db.js';
import { makeCollector } from './collector.js';
import { normalizeIp } from './fraud.js';
import { summary } from './api.js';
import { excludeIpInAds, onAdsVersionDetected } from './google.js';
import { runSync, startSyncLoop } from './sync.js';
import { makeSettings } from './settings.js';
import { makeAuth } from './auth.js';
import { makeAdmin } from './admin.js';
import { makeAdsScript } from './adsScript.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = (f) => fs.readFileSync(path.join(ROOT, 'public', f));
const TRACKER = file('t.js');
const CHARTJS = file('chart.umd.js');
// Đọc lại HTML mỗi lần để sửa giao diện không cần khởi động lại
const pages = { dashboard: () => file('dashboard.html'), settings: () => file('settings.html'), login: () => file('login.html') };

export function createServer(db = openDb(), { sync = runSync } = {}) {
  const settings = makeSettings(db);
  const auth = makeAuth(settings);
  onAdsVersionDetected((v) => settings.set({ 'ads.apiVersion': v }));
  const collector = makeCollector(db);
  const rate = new Map(); // giới hạn 120 sự kiện/phút/IP để chống spam DB
  setInterval(() => rate.clear(), 60_000).unref();
  setInterval(() => collector.sweep(), 30_000).unref();

  function clientIp(req) {
    if (config.trustProxy) {
      const h = req.headers['cf-connecting-ip'] || req.headers['x-real-ip'] || (req.headers['x-forwarded-for'] || '').split(',')[0];
      if (h) return normalizeIp(h);
    }
    return normalizeIp(req.socket.remoteAddress);
  }
  const adsScript = makeAdsScript({ db, settings });
  const admin = makeAdmin({ db, settings, auth, runSync: sync, clientIp, adsScript });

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
        return json(res, 200, summary(db, days));
      }
      const m = /^\/api\/flags\/([^/]+)\/(approve|reject|reset)$/.exec(url.pathname);
      if (req.method === 'POST' && m) {
        const ip = normalizeIp(decodeURIComponent(m[1]));
        const f = db.prepare('SELECT * FROM ip_flags WHERE ip = ?').get(ip);
        if (!f) return json(res, 404, { error: 'Không tìm thấy IP' });
        if (m[2] === 'reject' || m[2] === 'reset') {
          db.prepare('UPDATE ip_flags SET status = ?, decided_at = ? WHERE ip = ?').run(m[2] === 'reject' ? 'rejected' : 'pending', Date.now(), ip);
          return json(res, 200, { ok: true, status: m[2] === 'reject' ? 'rejected' : 'pending' });
        }
        if (!enabled.ads) {
          const viaScript = adsScript.status().connected;
          const note = viaScript ? 'Đang chờ Google Ads Script chặn (tối đa 1 giờ)' : 'Chưa kết nối Google Ads — vào Cài đặt để kết nối, hoặc thêm IP thủ công';
          db.prepare("UPDATE ip_flags SET status='approved', decided_at=?, push_result=? WHERE ip=?").run(Date.now(), note, ip);
          return json(res, 200, { ok: true, status: 'approved', message: viaScript ? 'Đã duyệt. Google Ads Script sẽ chặn IP này trong lần chạy tới (tối đa 1 giờ).' : 'Đã duyệt. ' + note + '.' });
        }
        try {
          const r = await excludeIpInAds(ip);
          db.prepare('UPDATE ip_flags SET status=?, decided_at=?, push_result=? WHERE ip=?').run(r.ok ? 'pushed' : 'push_failed', Date.now(), r.message, ip);
          return json(res, 200, { ok: r.ok, status: r.ok ? 'pushed' : 'push_failed', message: r.message });
        } catch (e) {
          db.prepare("UPDATE ip_flags SET status='push_failed', decided_at=?, push_result=? WHERE ip=?").run(Date.now(), e.message, ip);
          return json(res, 502, { ok: false, status: 'push_failed', message: e.message });
        }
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
