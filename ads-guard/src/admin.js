// Trang quản trị: kết nối Google 1 chạm, tự dò tài khoản, cài đặt tracker & chống click ảo.
import crypto from 'node:crypto';
import { config, enabled, TG_KINDS } from './config.js';
import * as g from './google.js';
import { parseCookies, publicBaseUrl, isHttps } from './auth.js';
import { monitorTargets } from './monitor.js';
import { validIp } from './fraud.js';
import { publicUrl } from './adHealth.js';

const mask = (s) => (s ? `••••${String(s).slice(-4)}` : '');

// Đếm lần đăng nhập sai (dùng chung mọi khách hàng)
const fails = new Map();
const WINDOW = 15 * 60_000;
// Bộ đếm đầy: KHÔNG xoá sạch (kẻ dò mật khẩu rải tên ngẫu nhiên để xoá khoá của tài khoản đang bị dò).
// Bỏ lượt hết hạn trước, rồi bỏ khoá ít lần sai nhất (cũ trước); khoá đang có hiệu lực (≥ 5 lần) giữ lại tới trần cứng.
function trim(now) {
  for (const [k, f] of fails) if (!f.some((t) => now - t < WINDOW)) fails.delete(k);
  if (fails.size <= 5000) return;
  for (const [k, f] of fails) { if (fails.size <= 4000) break; if (f.length < 5) fails.delete(k); }
  for (const k of fails.keys()) { if (fails.size <= 20000) break; fails.delete(k); }
}
function fail1(k) { const now = Date.now(); const f = (fails.get(k) || []).filter((t) => now - t < WINDOW); f.push(now); fails.set(k, f); if (fails.size > 5000) trim(now); }
const locked = (k, max = 5) => (fails.get(k) || []).filter((t) => Date.now() - t < WINDOW).length >= max;
// Khoá theo tên đăng nhập + IP (5 lần), theo IP (20 lần), theo tên đăng nhập trên mọi IP (50 lần — dò mật khẩu từ nhiều máy).
// Trước đây chỉ cần 5 lần sai từ BẤT KỲ đâu là khoá tên đó → người lạ gửi 5 mật khẩu sai mỗi 15 phút là chủ không vào được mãi.
// IP đã từng đăng nhập đúng tên đó (30 ngày) không bị khoá chung theo tên.
const good = new Map(); // tên → Map(ip → lần đúng gần nhất)
const GOOD_TTL = 30 * 86400_000;
const goodIp = (name, ip) => { const t = good.get(name)?.get(ip); return !!t && Date.now() - t < GOOD_TTL; };
function remember(name, ip) {
  const m = good.get(name) || new Map(); m.delete(ip); m.set(ip, Date.now());
  while (m.size > 20) m.delete(m.keys().next().value);
  good.set(name, m); if (good.size > 5000) good.clear();
}
const loginLocked = (ip, name) => locked(ip, 20) || locked(`u:${name}|${ip}`) || (!goodIp(name, ip) && locked('u:' + name, 50));
const loginFail = (ip, name) => { fail1(ip); fail1(`u:${name}|${ip}`); fail1('u:' + name); };
const loginOk = (ip, name) => { fails.delete(ip); fails.delete(`u:${name}|${ip}`); remember(name, ip); };
export const _loginGuard = { fail: loginFail, locked: loginLocked }; // cho test

export function makeAdmin({ db, settings, auth, runSync, clientIp, adsScript, telegram, monitor, ws = { id: 0, prefix: '' } }) {
  const redirectUri = (req) => `${publicBaseUrl(req)}/oauth/callback`;
  const syncSoon = () => { if (enabled.oauth) runSync(db).catch(() => {}); };

  function trackingStatus() {
    const rows = db.prepare(`SELECT landing_url, last_seen_at FROM sessions WHERE started_at >= ? ORDER BY started_at DESC LIMIT 3000`).all(Date.now() - 7 * 86400_000);
    const hosts = new Map();
    for (const r of rows) {
      let h; try { h = new URL(r.landing_url).host; } catch { continue; }
      const cur = hosts.get(h) || { host: h, last: 0, sessions: 0 };
      cur.sessions++; cur.last = Math.max(cur.last, r.last_seen_at || 0);
      hosts.set(h, cur);
    }
    return [...hosts.values()].sort((a, b) => b.last - a.last);
  }

  function state(req) {
    const root = publicBaseUrl(req);
    if (settings.get('_publicUrl') !== root) settings.set({ _publicUrl: root }); // dùng cho link trong Telegram
    const base = root + ws.prefix; // địa chỉ riêng của khách hàng (mã theo dõi, Ads Script)
    const sites = trackingStatus();
    const s = {
      baseUrl: base,
      redirectUri: redirectUri(req),
      account: { user: auth.adminUser() },
      me: req.user ? { name: req.user.name, role: req.user.role, owner: req.user.role === 'owner' } : { owner: true },
      scriptOnly: config.ads.mode === 'script' || req.user?.role === 'subscriber',
      google: { clientId: config.google.clientId, hasSecret: !!config.google.clientSecret, secretMasked: mask(config.google.clientSecret), connected: !!config.google.refreshToken, email: config.google.email || '' },
      ga4: { id: config.ga4PropertyId, name: config.ga4PropertyName || '' },
      gsc: { url: config.gscSiteUrl },
      adsScript: { ...adsScript.status(), code: adsScript.code(base) },
      ads: { hasDevToken: !!config.ads.developerToken, devTokenMasked: mask(config.ads.developerToken), customerId: config.ads.customerId, customerName: config.ads.customerName || '', loginCustomerId: config.ads.loginCustomerId, conversionAction: config.ads.conversionAction, wonConversionAction: config.ads.wonConversionAction },
      tracking: { snippet: `<script>window.adsGuard=window.adsGuard||function(){(adsGuard.q=adsGuard.q||[]).push(arguments)};</script>\n<script src="${base}/t.js" async></script>`, allowedOrigins: config.allowedOrigins.join(', '), sites },
      fraud: { threshold: config.fraudThreshold, whitelist: [...config.whitelistIps].join(', '), timezones: config.expectedTimezones.join(', '), autoApprove: config.autoApproveScore, blockRanges: config.blockRanges },
      telegram: telegram.status(),
      offline: { viaScript: settings.get('offlineViaScript') === '1', name: config.offlineConvName, wonViaScript: settings.get('wonViaScript') === '1', wonName: config.wonConvName },
      leads: { alerts: config.leadAlerts, contacts: config.contactAlerts },
      monitor: { on: config.monitorOn, urls: config.monitorUrls.join('\n'), targets: monitorTargets(db) },
      myIp: clientIp(req),
      tenant: ws.id ? { name: ws.name, prefix: ws.prefix } : null,
      project: ws.id ? null : ws.name || '', // tên dự án gốc (cài đặt của nó cũng chỉ là cài đặt 1 dự án)
    };
    if (s.scriptOnly) { // không lộ đăng nhập Google / token chung của agency cho khách dùng thử
      s.google = { clientId: '', hasSecret: false, secretMasked: '', connected: false, email: '' };
      s.ads = { ...s.ads, hasDevToken: false, devTokenMasked: '' };
    }
    s.checklist = [
      { key: 'google', label: 'Đăng nhập Google', done: s.google.connected },
      { key: 'tracking', label: 'Gắn mã theo dõi lên website', done: sites.length > 0 },
      { key: 'ga4', label: 'Chọn Google Analytics 4', done: !!s.ga4.id },
      { key: 'gsc', label: 'Chọn Search Console', done: !!s.gsc.url },
      { key: 'ads', label: 'Kết nối Google Ads', done: !!(s.ads.hasDevToken && s.ads.customerId) || s.adsScript.connected },
    ];
    if (s.scriptOnly) s.checklist = s.checklist.filter((c) => !['google', 'ga4', 'gsc'].includes(c.key));
    return s;
  }

  const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
  const fail = (res, e) => json(res, e.code === 'REAUTH' ? 401 : 400, { error: e.message, code: e.code || 'ERROR', fixUrl: e.fixUrl || null });
  const redirect = (res, to) => { res.writeHead(302, { location: to }); res.end(); };

  // Cập nhật từ form; chỉ nhận các trường cho phép
  function saveSettings(body) {
    const v = {};
    const str = (x, n = 500) => String(x ?? '').trim().slice(0, n);
    if ('clientId' in body || 'clientSecret' in body) {
      const id = str(body.clientId), sec = str(body.clientSecret);
      if (id && !/\.apps\.googleusercontent\.com$/.test(id)) throw new Error('Client ID phải kết thúc bằng .apps.googleusercontent.com');
      if (id !== config.google.clientId) { // đổi Client → phải đăng nhập lại
        v['google.clientId'] = id; v['google.refreshToken'] = ''; v['google.email'] = '';
      }
      if (sec) v['google.clientSecret'] = sec;
    }
    if ('developerToken' in body) v['ads.developerToken'] = str(body.developerToken, 100);
    if ('ga4' in body) { v.ga4PropertyId = str(body.ga4?.id, 20); v.ga4PropertyName = str(body.ga4?.name, 200); }
    if ('gscSiteUrl' in body) v.gscSiteUrl = str(body.gscSiteUrl, 300);
    if ('adsAccount' in body) {
      const a = body.adsAccount || {};
      if (a.id && !/^\d{10}$/.test(String(a.id).replace(/-/g, ''))) throw new Error('Mã tài khoản Google Ads gồm 10 chữ số');
      v['ads.customerId'] = str(a.id, 12); v['ads.customerName'] = str(a.name, 200); v['ads.loginCustomerId'] = str(a.loginCustomerId, 12);
      v['ads.conversionAction'] = '';
    }
    if ('conversionAction' in body) v['ads.conversionAction'] = str(body.conversionAction, 200);
    if ('wonConversionAction' in body) v['ads.wonConversionAction'] = str(body.wonConversionAction, 200);
    if ('wonViaScript' in body) v.wonViaScript = body.wonViaScript ? '1' : '0';
    if ('wonConvName' in body) {
      const n = str(body.wonConvName, 100);
      if (!n) throw new Error('Tên hành động chốt đơn không được trống');
      if (n === (v.offlineConvName || config.offlineConvName)) throw new Error('Tên hành động chốt đơn phải khác tên hành động chuyển đổi website');
      v.wonConvName = n;
    }
    if ('contactAlerts' in body) {
      if (!['all', 'good', 'ads', 'off'].includes(body.contactAlerts)) throw new Error('Lựa chọn báo bấm gọi / Zalo không hợp lệ');
      v.contactAlerts = body.contactAlerts;
    }
    if ('leadAlerts' in body) {
      if (!['all', 'good', 'off'].includes(body.leadAlerts)) throw new Error('Lựa chọn báo lead không hợp lệ');
      v.leadAlerts = body.leadAlerts;
    }
    if ('monitorOn' in body) v.monitorOn = body.monitorOn ? '1' : '0';
    if ('monitorUrls' in body) {
      const urls = str(body.monitorUrls, 5000).split(/[\s,]+/).filter(Boolean).slice(0, 10).map((u) => {
        let x; try { x = new URL(/^https?:\/\//.test(u) ? u : `https://${u}`); } catch { throw new Error(`Địa chỉ không hợp lệ: ${u}`); }
        if (!/^https?:$/.test(x.protocol) || !publicUrl(x.href)) throw new Error(`Địa chỉ không hợp lệ (phải là trang công khai): ${u}`);
        return x.href;
      });
      v.monitorUrls = urls.join(',');
    }
    if ('allowedOrigins' in body) {
      const origins = str(body.allowedOrigins, 2000).split(/[\s,]+/).filter(Boolean).map((o) => {
        const u = new URL(/^https?:\/\//.test(o) ? o : `https://${o}`);
        return u.origin;
      });
      // tự thêm cả bản có/không www
      const all = new Set(origins);
      for (const o of origins) { const u = new URL(o); all.add(u.hostname.startsWith('www.') ? `${u.protocol}//${u.hostname.slice(4)}` : `${u.protocol}//www.${u.hostname}`); }
      v.allowedOrigins = [...all].join(',');
    }
    if ('fraudThreshold' in body) {
      const t = Number(body.fraudThreshold);
      if (!(t >= 20 && t <= 100)) throw new Error('Ngưỡng phải từ 20 đến 100');
      v.fraudThreshold = String(Math.round(t));
    }
    if ('whitelistIps' in body) {
      const ips = str(body.whitelistIps, 5000).split(/[\s,]+/).filter(Boolean);
      const bad = ips.find((ip) => !validIp(ip));
      if (bad) throw new Error(`IP không hợp lệ: ${bad}`);
      v.whitelistIps = ips.join(',');
    }
    if ('autoApprove' in body) {
      const a = Number(body.autoApprove);
      if (!(a === 0 || (a >= 50 && a <= 100))) throw new Error('Mức tự chặn phải là Tắt hoặc từ 50 đến 100');
      if (a && a < Number(v.fraudThreshold || config.fraudThreshold)) throw new Error('Mức tự chặn phải cao hơn hoặc bằng ngưỡng nghi ngờ');
      v.autoApproveScore = String(a);
    }
    if ('blockRanges' in body) v.blockRanges = body.blockRanges ? '1' : '0';
    if ('telegramHour' in body) {
      const h = Number(body.telegramHour);
      if (!(Number.isInteger(h) && h >= -1 && h <= 23)) throw new Error('Giờ gửi báo cáo không hợp lệ');
      v['telegram.dailyHour'] = String(h);
    }
    if ('telegramMute' in body) {
      const m = Array.isArray(body.telegramMute) ? body.telegramMute.map(String) : [];
      if (m.some((k) => !TG_KINDS.includes(k))) throw new Error('Loại thông báo không hợp lệ');
      v['telegram.mute'] = [...new Set(m)].join(',');
    }
    if ('offlineViaScript' in body) v.offlineViaScript = body.offlineViaScript ? '1' : '0';
    if ('offlineConvName' in body) {
      const n = str(body.offlineConvName, 100);
      if (!n) throw new Error('Tên hành động chuyển đổi không được trống');
      v.offlineConvName = n;
    }
    if ('timezones' in body) v.expectedTimezones = str(body.timezones, 500).split(/[\s,]+/).filter(Boolean).join(',');
    settings.set(v);
    if ('google.clientId' in v || 'google.clientSecret' in v) g.resetTokenCache();
  }

  async function readJson(req) {
    let s = ''; for await (const c of req) { s += c; if (s.length > 20000) throw new Error('too large'); }
    return s ? JSON.parse(s) : {};
  }

  // Trả true nếu đã xử lý request
  // Tiến độ "Kết nối — bắt đầu từ đây": 6 bước để có số liệu thật (dùng cho trang /start và dải nhắc trên mọi trang)
  function startProgress(req) {
    const scriptOnly = config.ads.mode === 'script' || req.user?.role === 'subscriber';
    const tg = telegram.status();
    let test = null; try { test = JSON.parse(settings.get('setup.test') || 'null'); } catch { test = null; }
    const steps = [
      !scriptOnly && { key: 'google', label: 'Đăng nhập Google', done: !!config.google.refreshToken, agency: true },
      { key: 'tracking', label: 'Gắn mã theo dõi lên website', done: trackingStatus().length > 0 },
      { key: 'ads', label: 'Kết nối Google Ads', done: !!(config.ads.developerToken && config.ads.customerId) || adsScript.status().connected },
      !scriptOnly && { key: 'analytics', label: 'GA4 & Search Console', done: !!(config.ga4PropertyId || config.gscSiteUrl), optional: true },
      { key: 'telegram', label: 'Nhận cảnh báo qua Telegram', done: !!(tg.hasToken && tg.chatId) },
      { key: 'test', label: 'Chạy thử toàn bộ luồng', done: !!test?.passedAt },
    ].filter(Boolean);
    const req1 = steps.filter((x) => !x.optional);
    return { steps, done: req1.filter((x) => x.done).length, total: req1.length, left: req1.filter((x) => !x.done).length };
  }

  // startProgress dùng thêm cho báo cáo cách dùng app (giai đoạn 5)
  return Object.assign(async function handle(req, res, url, pages) {
    const p = url.pathname;

    // ----- Đăng nhập / tạo tài khoản -----
    if (p === '/login' && req.method === 'GET') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(pages.login()); return true; }
    if (p === '/api/auth/status') { json(res, 200, { needsSetup: !auth.hasAccount(), authed: auth.isAuthed(req) }); return true; }
    if (p === '/api/auth/login' && req.method === 'POST') {
      const b = await readJson(req);
      if (!auth.hasAccount()) {
        if (!b.user || String(b.password || '').length < 8) { json(res, 400, { error: 'Mật khẩu tối thiểu 8 ký tự' }); return true; }
        auth.setAccount(String(b.user).trim(), String(b.password));
        auth.issue(res, req); json(res, 200, { ok: true }); return true;
      }
      // Sai nhiều lần trong 15 phút → khoá 15 phút (xem loginLocked)
      const ip = clientIp(req), name = String(b.user || '').trim().toLowerCase();
      if (loginLocked(ip, name)) { json(res, 429, { error: 'Sai mật khẩu quá nhiều lần. Thử lại sau 15 phút.' }); return true; }
      const u = auth.login(String(b.user || '').trim(), String(b.password || ''));
      if (!u) {
        loginFail(ip, name);
        await new Promise((r) => setTimeout(r, 800));
        json(res, 401, { error: 'Sai tên đăng nhập hoặc mật khẩu' }); return true;
      }
      // Đã bật đăng nhập 2 lớp → chưa cấp phiên, chờ mã 6 số
      if (u.twofaOn) { json(res, 200, { need2fa: true, ticket: auth.ticket(u) }); return true; }
      loginOk(ip, name);
      auth.issue(res, req, u); json(res, 200, { ok: true, mustChange: !!u.mustChange, needs2fa: !!u.needs2fa }); return true;
    }
    if (p === '/api/auth/login2' && req.method === 'POST') {
      const b = await readJson(req);
      const ip = clientIp(req), u = auth.fromTicket(b.ticket);
      if (!u) { json(res, 401, { error: 'Phiên đăng nhập đã hết hạn, nhập lại mật khẩu', code: 'TICKET' }); return true; }
      const name = String(u.username).toLowerCase();
      if (loginLocked(ip, name)) { json(res, 429, { error: 'Nhập sai quá nhiều lần. Thử lại sau 15 phút.' }); return true; }
      const ok = auth.twofaCheck(u.id, String(b.code || ''));
      if (!ok) {
        loginFail(ip, name);
        await new Promise((r) => setTimeout(r, 800));
        json(res, 401, { error: 'Mã không đúng hoặc đã dùng. Nhập mã mới nhất trên ứng dụng (đổi mỗi 30 giây)' }); return true;
      }
      loginOk(ip, name);
      auth.issue(res, req, u);
      json(res, 200, { ok: true, mustChange: !!u.mustChange, usedRecovery: ok === 'recovery', recoveryLeft: auth.twofaState(u).recoveryLeft }); return true;
    }
    if (p === '/api/auth/logout' && req.method === 'POST') { auth.clear(res); json(res, 200, { ok: true }); return true; }

    // ----- Mọi thứ phía dưới cần đăng nhập -----
    const isApi = p.startsWith('/api/');
    const adminPaths = ['/', '/dashboard', '/settings', '/start', '/leads', '/optimize', '/convert', '/oauth/start', '/oauth/callback', '/chart.umd.js'];
    if (!isApi && !adminPaths.includes(p)) return false;
    if (!auth.isAuthed(req)) {
      if (isApi) json(res, 401, { error: 'Cần đăng nhập', code: 'LOGIN' });
      else redirect(res, '/login?next=' + encodeURIComponent(ws.prefix + p));
      return true;
    }
    // Chống CSRF: POST phải đến từ chính trang quản trị
    if (req.method === 'POST' && req.headers.origin && req.headers.origin !== publicBaseUrl(req)) { json(res, 403, { error: 'origin' }); return true; }

    if (p === '/settings' || p === '/start') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(pages.settings()); return true; }
    if (p === '/api/start' && req.method === 'GET') { json(res, 200, startProgress(req)); return true; }
    if (p === '/api/settings' && req.method === 'GET') { json(res, 200, state(req)); return true; }
    if (p === '/api/settings' && req.method === 'POST') {
      try {
        const b = await readJson(req);
        // Mã dùng chung cả agency (Google Client, developer token) chỉ chủ agency được đổi
        if (req.user && req.user.role !== 'owner' && ['clientId', 'clientSecret', 'developerToken'].some((k) => k in b)) { json(res, 403, { error: 'Chỉ chủ agency được đổi mã Google dùng chung', code: 'FORBIDDEN' }); return true; }
        if ((config.ads.mode === 'script' || req.user?.role === 'subscriber') && ['clientId', 'clientSecret', 'developerToken', 'ga4', 'gscSiteUrl', 'adsAccount', 'conversionAction', 'wonConversionAction'].some((k) => k in b)) {
          json(res, 403, { error: 'Gói dùng thử kết nối Google Ads bằng Google Ads Script (không dùng tài khoản Google chung).', code: 'SCRIPT_ONLY' }); return true;
        }
        saveSettings(b);
      } catch (e) { json(res, 400, { error: e.message }); return true; }
      json(res, 200, state(req)); return true;
    }
    if (p === '/api/account' && req.method === 'POST') {
      const b = await readJson(req);
      if (!auth.checkPassword(auth.adminUser(), String(b.current || ''))) { json(res, 400, { error: 'Mật khẩu hiện tại không đúng' }); return true; }
      if (String(b.password || '').length < 8) { json(res, 400, { error: 'Mật khẩu mới tối thiểu 8 ký tự' }); return true; }
      auth.setAccount(String(b.user || auth.adminUser()).trim() || 'admin', String(b.password));
      auth.issue(res, req); json(res, 200, { ok: true }); return true;
    }

    // ----- Đăng nhập Google -----
    if (p === '/oauth/start') {
      if (!config.google.clientId || !config.google.clientSecret) { redirect(res, '/settings?agency=1&err=' + encodeURIComponent('Hãy nhập Client ID và Client secret trước')); return true; }
      const st = crypto.randomBytes(16).toString('hex');
      res.setHeader('set-cookie', `ag_oauth=${st}; Path=/oauth; HttpOnly; SameSite=Lax; Max-Age=600${isHttps(req) ? '; Secure' : ''}`);
      // ?gbp=1: thêm quyền Google Business Profile (SEO › Địa phương) — chỉ khi người dùng bật
      redirect(res, g.oauthUrl(redirectUri(req), st, url.searchParams.get('gbp') === '1' ? [g.GBP_SCOPE || 'https://www.googleapis.com/auth/business.manage'] : [])); return true;
    }
    if (p === '/oauth/callback') {
      const err = url.searchParams.get('error');
      if (err) { redirect(res, '/settings?agency=1&err=' + encodeURIComponent(err === 'access_denied' ? 'Sếp đã hủy đăng nhập Google' : `Google báo lỗi: ${err}`)); return true; }
      if (!url.searchParams.get('state') || url.searchParams.get('state') !== parseCookies(req).ag_oauth) {
        redirect(res, '/settings?agency=1&err=' + encodeURIComponent('Phiên đăng nhập đã hết hạn, bấm Đăng nhập Google lại')); return true;
      }
      try {
        const r = await g.exchangeCode(url.searchParams.get('code'), redirectUri(req));
        const missing = ['adwords', 'analytics.readonly', 'webmasters.readonly'].filter((s) => !r.scopes.some((x) => x.endsWith(s)));
        if (config.google.refreshToken && config.google.refreshToken !== r.refreshToken) g.revokeToken(config.google.refreshToken);
        settings.set({ 'google.refreshToken': r.refreshToken, 'google.email': r.email, _googleScopes: r.scopes.join(' ') });
        g.resetTokenCache();
        syncSoon();
        redirect(res, '/settings?agency=1&connected=1' + (missing.length ? '&missing=' + encodeURIComponent(missing.join(',')) : ''));
      } catch (e) { redirect(res, '/settings?agency=1&err=' + encodeURIComponent(e.message)); }
      return true;
    }
    if ((p.startsWith('/api/discover/') || p.startsWith('/api/ads/') || p.startsWith('/api/adsplus') || p === '/api/google/disconnect') && (config.ads.mode === 'script' || req.user?.role === 'subscriber')) {
      json(res, 403, { error: 'Gói dùng thử kết nối Google Ads bằng Google Ads Script.', code: 'SCRIPT_ONLY' }); return true;
    }
    if (p === '/api/google/disconnect' && req.method === 'POST') {
      if (config.google.refreshToken) await g.revokeToken(config.google.refreshToken);
      settings.set({ 'google.refreshToken': '', 'google.email': '', _googleScopes: '' }); g.resetTokenCache();
      json(res, 200, state(req)); return true;
    }

    // ----- Tự dò tài khoản -----
    const discover = { '/api/discover/ga4': g.listGa4Properties, '/api/discover/gsc': g.listGscSites, '/api/discover/ads': g.listAdsAccounts, '/api/discover/conversions': g.listUploadConversionActions };
    if (discover[p]) {
      if (p === '/api/discover/ads' && !config.ads.developerToken) { json(res, 400, { error: 'Nhập Developer token trước', code: 'NO_DEV_TOKEN' }); return true; }
      try { json(res, 200, { items: await discover[p]() }); } catch (e) { fail(res, e); }
      return true;
    }
    if (p === '/api/ads/conversion-action' && req.method === 'POST') {
      try {
        const b = await readJson(req);
        if (b.kind === 'won') {
          const rn = await g.createUploadConversionAction(config.wonConvName, 'CONVERTED_LEAD');
          settings.set({ 'ads.wonConversionAction': rn });
        } else {
          const rn = await g.createUploadConversionAction();
          settings.set({ 'ads.conversionAction': rn });
        }
        json(res, 200, state(req));
      } catch (e) { fail(res, e); }
      return true;
    }
    // ----- Telegram -----
    if (p.startsWith('/api/telegram/') && req.method === 'POST') {
      const b = await readJson(req);
      try {
        if (p === '/api/telegram/token') {
          const t = String(b.token || '').trim();
          if (!/^\d+:[\w-]{30,}$/.test(t)) throw new Error('Token không đúng dạng. Token từ @BotFather có dạng 123456789:ABC…');
          await telegram.connectBot(t);
        } else if (p === '/api/telegram/detect') {
          await telegram.detectChat();
          await telegram.send('✅ Ads Guard đã kết nối Telegram. Từ giờ cảnh báo click ảo và báo cáo hằng ngày sẽ gửi vào đây.');
        } else if (p === '/api/telegram/invite') {
          telegram.invite({ kinds: b.kinds, renew: !!b.renew });
        } else if (p === '/api/telegram/route/add') {
          await telegram.addRoute();
        } else if (p === '/api/telegram/route/save') {
          telegram.setRoute(b.id, b.kinds);
        } else if (p === '/api/telegram/route/remove') {
          telegram.removeRoute(b.id);
        } else if (p === '/api/telegram/route/test') {
          await telegram.testRoute(b.id);
        } else if (p === '/api/telegram/diagnose') {
          json(res, 200, await telegram.diagnose()); return true;
        } else if (p === '/api/telegram/webhook') {
          json(res, 200, await telegram.fixWebhook()); return true;
        } else if (p === '/api/telegram/test') {
          await telegram.send('🧪 <b>Tin thử</b> — dưới đây là mẫu báo cáo hằng ngày:\n\n' + telegram.dailyText());
        } else if (p === '/api/telegram/disconnect') {
          settings.set({ 'telegram.chatId': '', _tgChatTitle: null }); // dự án quay về chat riêng / nhóm chung của Agency (ngắt bot ở 👔 Điều hành)
        } else { json(res, 404, {}); return true; }
        json(res, 200, state(req));
      } catch (e) { json(res, 400, { error: e.message }); }
      return true;
    }
    if (p === '/api/script-key/rotate' && req.method === 'POST') { adsScript.rotateKey(); json(res, 200, state(req)); return true; }
    if (p === '/api/settings/saved' && req.method === 'POST') { syncSoon(); json(res, 200, { ok: true }); return true; }
    return false;
  }, { startProgress });
}
