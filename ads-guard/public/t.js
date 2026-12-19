/*! ads-guard tracker — gắn vào mọi trang:
 *  <script>window.adsGuard=window.adsGuard||function(){(adsGuard.q=adsGuard.q||[]).push(arguments)};</script>
 *  <script src="https://track.ten-mien-cua-sep.vn/t.js" async></script>
 *  (dòng đầu là hàng chờ: gọi adsGuard(...) trước khi t.js tải xong vẫn không lỗi, t.js chạy lại sau)
 *  Ghi chuyển đổi thủ công:  adsGuard('conversion', 'dat_hang', { value: 1500000, eventId: 'DH123' })  // eventId: mã đơn, chống tính trùng
 *  Ghi lead thủ công:        adsGuard('lead', { name: 'A', phone: '0912345678', message: '...' })
 *  Không lấy nội dung form: thêm data-ag-nolead vào thẻ <form>.
 *  Tắt tự bắt form/điện thoại/Zalo: thêm data-auto="0" vào thẻ script.
 *  Đồng ý cookie (khi bật chế độ "Bắt buộc đồng ý"):  adsGuard('consent', true)   — từ chối: adsGuard('consent', false)
 *  Chế độ "Banner có sẵn" (Luật 91/2025): t.js tự hiện banner Đồng ý / Từ chối. Link "Cài đặt cookie" ở chân trang để khách đổi ý:
 *    <a href="#" onclick="adsGuard('consentBanner');return false">Cài đặt cookie</a>
 */
(function () {
  'use strict';
  var script = document.currentScript || document.querySelector('script[src*="/t.js"]');
  if (!script) return;
  var CFG = /*__AG_CFG__*/null || {}; // cấu hình do máy chủ chèn: A/B, tiêu đề theo từ khóa, nút liên hệ, số điện thoại
  // Plugin tăng tốc (WP Rocket, LiteSpeed, Autoptimize…) có thể tải mã về lưu thành bản sao trên chính website
  // (…/wp-content/cache/…/t.js) → địa chỉ suy từ src thành sai, mọi sự kiện gửi vào 404. Khi đó dùng địa chỉ máy chủ ghi sẵn (CFG.b).
  var SRC = script.src || '';
  var COPIED = !/\/t\.js(\?|#|$)/.test(SRC) || /\/(wp-content|cache|litespeed|autoptimize)\//i.test(SRC.replace(/^[a-z]+:\/\/[^/]+/i, ''));
  var BASE = COPIED && CFG.b ? CFG.b : SRC.replace(/\/t\.js.*$/, ''), ENDPOINT = BASE + '/collect';
  // Gắn trùng (thẻ trong theme + GTM, 2 plugin…) → mỗi bản tự bắt click/form riêng → 1 lần bấm thành 2 chuyển đổi
  // "cùng phiên, cách 0 giây", lượt xem trang đếm gấp đôi. Chỉ chạy bản đầu tiên cho mỗi dự án Ads Guard.
  // Nhận theo khóa nhận sự kiện (CFG.k) chứ không theo địa chỉ: cùng 1 dự án gắn bằng 2 tên miền (tên miền riêng + tên miền
  // Railway, http + https, www + không www) trước đây có BASE khác nhau → 2 bản cùng chạy, gửi qua 2 kết nối khác nhau
  // → 2 chuyển đổi cách nhau 20–60 ms, có khi khác IP (nhà mạng cấp IP khác cho từng kết nối).
  var LOADED = window.__agLoaded = window.__agLoaded || {};
  var TAG = CFG.k ? 'k:' + CFG.k : BASE;
  var ME = LOADED[TAG] || LOADED[BASE];
  if (ME) { if (typeof ME === 'object') ME.dup++; return; } // bản thừa: chỉ báo cho bản đang chạy biết để hiện cảnh báo "gắn mã 2 lần"
  ME = LOADED[TAG] = LOADED[BASE] = { dup: 0 };
  var AUTO = script.getAttribute('data-auto') !== '0';
  var IDLE = 30 * 60 * 1000;

  function rnd() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 10); }
  // iframe sandbox (không allow-same-origin) đọc / ghi document.cookie ném SecurityError → bỏ qua, không làm hỏng trang
  function getCookie(n) { try { var m = document.cookie.match('(?:^|; )' + n + '=([^;]*)'); return m ? decodeURIComponent(m[1]) : ''; } catch (e) { return ''; } }
  function setCookie(n, v, days) {
    try { document.cookie = n + '=' + encodeURIComponent(v) + '; path=/; max-age=' + days * 86400 + '; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : ''); } catch (e) { }
  }
  function store(k, v) { try { if (v === undefined) return sessionStorage.getItem(k); sessionStorage.setItem(k, v); } catch (e) { return null; } }
  // Tên form: đọc thuộc tính, KHÔNG dùng f.id / f.action (form có ô <input name="id|action"> thì đó là phần tử → JSON vòng lặp)
  function fkey(f) { try { return f.getAttribute('id') || f.getAttribute('name') || f.getAttribute('action') || ''; } catch (e) { return ''; } }
  function hash(s) { var h = 0x811c9dc5; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(16); }

  // Cookie lâu dài (mã khách, mã click, utm): website bật chế độ đồng ý mà khách CHƯA đồng ý → chỉ giữ trong phiên
  // (sessionStorage, mất khi đóng tab); khách đồng ý thì mới ghi cookie. Không bật chế độ đồng ý → ghi cookie như cũ.
  var KEEP = { _ag_vid: 365, _ag_gclid: 90, _ag_gbraid: 90, _ag_wbraid: 90, _ag_utm: 90 };
  function pset(n, v) { if (consentOk()) { setCookie(n, v, KEEP[n]); store('_agp' + n, ''); } else store('_agp' + n, v); }
  function pget(n) { return getCookie(n) || store('_agp' + n) || ''; }
  function pclear(n) { clearCookie(n); store('_agp' + n, ''); }
  function flushConsent() { if (!consentOk()) return; for (var n in KEEP) { var v = store('_agp' + n); if (v) { setCookie(n, v, KEEP[n]); store('_agp' + n, ''); } } }

  // ---- Định danh ----
  var vid = pget('_ag_vid') || rnd();
  pset('_ag_vid', vid);
  var now = Date.now();
  var sid = store('_ag_sid'), last = +store('_ag_last') || 0;
  var params = new URLSearchParams(location.search);
  var gclid = params.get('gclid'), gbraid = params.get('gbraid'), wbraid = params.get('wbraid');
  // Mỗi click QC = 1 session riêng. Tải lại trang / quay lại bằng nút Back (địa chỉ vẫn còn gclid) là CÙNG click → giữ phiên cũ;
  // trước đây mỗi lần tải lại thành 1 phiên mới → 1 click Google bị đếm thành 2–3 lượt click (thổi phồng số click ảo, tiền mất)
  var ck = gclid || gbraid || wbraid || '';
  var newSession = !sid || now - last > IDLE || (ck && ck !== store('_ag_ck'));
  if (newSession) { sid = rnd(); store('_ag_sid', sid); }
  if (ck) store('_ag_ck', ck);
  store('_ag_last', String(now));
  // Mã click mới nhất thắng: iPhone / ứng dụng Google gắn gbraid / wbraid thay cho gclid
  function clearCookie(n) { try { document.cookie = n + '=; path=/; max-age=0'; } catch (e) { } }
  if (gclid) { pset('_ag_gclid', gclid); pclear('_ag_gbraid'); pclear('_ag_wbraid'); }
  else if (gbraid || wbraid) {
    pclear('_ag_gclid');
    if (gbraid) pset('_ag_gbraid', gbraid); else pclear('_ag_gbraid');
    if (wbraid) pset('_ag_wbraid', wbraid); else pclear('_ag_wbraid');
  }

  // ---- Nhân viên nội bộ (marketing, sale, quản trị web): không ghi gì vào số liệu ----
  // · Trang quản trị / xem trước / trình dựng trang, hoặc có thanh quản trị WordPress (#wpadminbar, chỉ người đăng nhập quản trị thấy)
  //   → bỏ, và đánh dấu luôn thiết bị này là nội bộ (kể cả khi sau đó xem trang ngoài như khách).
  // · Thiết bị nhân viên: mở 1 lần link có ?ag_internal=1 (?ag_internal=0 để bỏ đánh dấu).
  // · Phiên chạy thử đo lường (?ag_test=…) vẫn ghi để kiểm tra luồng.
  // Không dùng class "logged-in" vì khách mua hàng đăng nhập WooCommerce cũng có class này.
  var INT = CFG.int || {};
  if (/[?&#]ag_test=/.test(location.href)) store('_ag_itest', '1');
  (function () {
    var m = /[?&]ag_internal=([01])\b/.exec(location.search);
    if (!m) return;
    if (m[1] === '1') { setCookie('_ag_internal', '1', 3650); try { localStorage.setItem('_ag_internal', '1'); } catch (e) { } }
    else { clearCookie('_ag_internal'); try { localStorage.setItem('_ag_internal', '0'); } catch (e) { } }
  })();
  function adminPage() {
    if (INT.wp === 0) return false;
    if (/^\/(wp-admin|wp-login\.php)(\/|$|\?)/.test(location.pathname)) return true;
    if (/[?&](preview=true|preview_id=|elementor-preview=|customize_changeset_uuid=|fl_builder|et_fb=1|ct_builder=)/.test(location.search)) return true;
    try { return !!document.getElementById('wpadminbar'); } catch (e) { return false; }
  }
  function internal() {
    if (store('_ag_itest') === '1') return false;
    var ls = null; try { ls = localStorage.getItem('_ag_internal'); } catch (e) { }
    if (getCookie('_ag_internal') === '1' || ls === '1') return true;
    if (adminPage()) { setCookie('_ag_internal', '1', 3650); try { localStorage.setItem('_ag_internal', '1'); } catch (e) { } return true; }
    return false;
  }
  window.adsGuardInternal = internal;

  var utm = {};
  ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term'].forEach(function (k) { if (params.get(k)) utm[k] = params.get(k); });
  // Từ khóa Google Ads gắn vào đuôi link (ag_kw={keyword}) — dùng khi link không có utm_term
  if (!utm.utm_term && params.get('ag_kw') && params.get('ag_kw').indexOf('{') < 0) utm.utm_term = params.get('ag_kw');
  if (Object.keys(utm).length) pset('_ag_utm', JSON.stringify(utm));

  // ---- Đồng ý thu thập (consent): chưa đồng ý thì KHÔNG tạo dấu vân tay thiết bị, KHÔNG lấy nội dung / tên ô form ----
  // CFG.priv.c: (không có) = luôn thu thập như trước · 'gcm' = theo Google Consent Mode v2 của website (ad_storage / analytics_storage)
  // · 'required' = chỉ khi website gọi adsGuard('consent', true) (hoặc khách đã đồng ý trước đó)
  // · 'banner' = t.js tự hiện banner tiếng Việt; lời xin đồng ý đổi (CFG.priv.cv khác) → hỏi lại
  var PRIV = CFG.priv || {};
  function consentOk() {
    var PRIV = CFG.priv || {};
    if (PRIV.c === 'required') return lsGet('_ag_consent') === '1';
    if (PRIV.c === 'banner') return lsGet('_ag_consent') === '1' && lsGet('_ag_cv') === String(PRIV.cv || '');
    if (PRIV.c === 'gcm') {
      var dl = window.dataLayer || [], st = {};
      for (var i = 0; i < dl.length; i++) { var e = dl[i]; if (e && e[0] === 'consent' && e[2] && typeof e[2] === 'object') for (var k in e[2]) st[k] = e[2][k]; }
      return st.ad_storage !== 'denied' && st.analytics_storage !== 'denied';
    }
    return true;
  }
  // Danh sách tên ô form được lấy thêm (ngoài tên / SĐT / email / nội dung); không cấu hình = tự lấy tối đa 8 ô như trước
  function fieldAllowed(name) { return !PRIV.ff || PRIV.ff.indexOf(name) >= 0; }

  // ---- Dấu vân tay thiết bị (không lưu thông tin cá nhân) ----
  function fingerprint() {
    var c = '';
    try {
      var cv = document.createElement('canvas'), ctx = cv.getContext('2d');
      ctx.textBaseline = 'top'; ctx.font = '14px Arial'; ctx.fillStyle = '#f60'; ctx.fillRect(1, 1, 60, 20);
      ctx.fillStyle = '#069'; ctx.fillText('ads-guard ♥', 2, 2); c = cv.toDataURL();
    } catch (e) { }
    var n = navigator;
    return hash([n.userAgent, n.language, n.platform, n.hardwareConcurrency, n.deviceMemory, screen.width + 'x' + screen.height,
      screen.colorDepth, (Intl.DateTimeFormat().resolvedOptions().timeZone || ''), n.maxTouchPoints, c].join('|'));
  }

  // ---- Hành vi ----
  var pid = rnd();
  var start = Date.now(), b = { mouse_moves: 0, key_presses: 0, clicks: 0, touches: 0, max_scroll: 0 };
  var mm = 0;
  addEventListener('mousemove', function () { if (++mm % 5 === 0) b.mouse_moves++; }, { passive: true });
  addEventListener('keydown', function () { b.key_presses++; }, { passive: true });
  // Bản đồ bấm: vị trí (phần nghìn chiều rộng/cao trang) + tên phần tử; ô nhập chỉ lấy tên ô, không lấy nội dung
  var clk = [], fev = [], recent = [];
  function docH() { return Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0, 1); }
  function isAction(el) { return !!(el.closest && el.closest('a,button,input,select,textarea,label,summary,[onclick],[role=button],[role=link],[role=tab]')); }
  function labelOf(el) {
    var t = (el.closest && el.closest('a,button,[role=button],img,h1,h2,h3,label,input,select,textarea')) || el, tag = t.tagName.toLowerCase(), x = '';
    if (tag === 'img') x = t.getAttribute('alt') || (t.getAttribute('src') || '').split('/').pop().split('?')[0];
    else if (/^(input|select|textarea)$/.test(tag)) x = t.getAttribute('name') || t.getAttribute('placeholder') || t.type || '';
    else { x = (t.innerText || t.textContent || '').replace(/\s+/g, ' ').trim(); if (x.length > 40 && !/^(a|button|h1|h2|h3|label)$/.test(tag)) x = ''; }
    if (!x) x = t.id ? '#' + t.id : (typeof t.className === 'string' && t.className.trim() ? '.' + t.className.trim().split(/\s+/)[0] : '');
    return (tag + ' ' + x).slice(0, 60);
  }
  addEventListener('click', function (e) {
    b.clicks++;
    var el = e.target;
    if (!el || el.nodeType !== 1 || clk.length >= 40 || (el.closest && el.closest('[data-ag-w]'))) return;
    var W = Math.max(document.documentElement.scrollWidth, innerWidth, 1), H = docH(), t = Date.now();
    recent = recent.filter(function (c) { return t - c.t < 1000 && Math.abs(c.x - e.pageX) < 30 && Math.abs(c.y - e.pageY) < 30; });
    recent.push({ t: t, x: e.pageX, y: e.pageY });
    if (recent.length > 3) return; // bấm liên tục: chỉ ghi 1 lần
    clk.push({ x: Math.round(e.pageX / W * 1000), y: Math.round(e.pageY / H * 1000), h: H, l: labelOf(el), i: isAction(el) ? 1 : 0, r: recent.length === 3 ? 1 : 0 });
  }, { passive: true, capture: true });
  addEventListener('touchstart', function () { b.touches++; }, { passive: true });
  addEventListener('scroll', function () {
    var h = document.documentElement.scrollHeight - innerHeight;
    if (h > 0) b.max_scroll = Math.max(b.max_scroll, Math.round(scrollY / h * 100));
  }, { passive: true });

  // ---- Tốc độ tải thật trên máy khách (LCP — phần nội dung lớn nhất hiện ra; dự phòng: thời gian tải xong) ----
  var perf = {};
  try { new PerformanceObserver(function (l) { var e = l.getEntries(); if (e.length) perf.lcp = Math.round(e[e.length - 1].startTime); }).observe({ type: 'largest-contentful-paint', buffered: true }); } catch (x) { }
  function loadMs() {
    if (perf.lcp) return perf.lcp;
    try { var n = performance.getEntriesByType('navigation')[0]; if (n && n.loadEventEnd > 0) return Math.round(n.loadEventEnd); } catch (x) { }
    return 0;
  }

  function send(type, extra) {
    // Thanh quản trị WordPress nằm cuối trang: chờ trang dựng xong mới biết có phải nhân viên không
    if (INT.wp !== 0 && document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', function () { send(type, extra); }); return; }
    if (internal()) return;
    flushConsent();
    var data = { v: 2, type: type, sid: sid, pid: pid, vid: vid, url: location.href, t: Date.now(), duration_ms: Date.now() - start }; // v: phiên bản cấu trúc sự kiện
    if (CFG.k) data.k = CFG.k; // khóa nhận sự kiện riêng của khách hàng (máy chủ chèn sẵn)
    if (ME.dup) data.dt = ME.dup; // trang gắn mã theo dõi nhiều lần (đã tự bỏ bản thừa)
    if (!FP && type !== 'pv' && consentOk()) { FP = fingerprint(); data.fingerprint = FP; } // vừa đồng ý → gửi bổ sung
    var lm = loadMs(); if (lm) data.load_ms = lm;
    for (var k in b) data[k] = b[k];
    for (var e in extra || {}) data[e] = extra[e];
    if (clk.length) { data.clk = clk; clk = []; }
    if (fev.length) { data.fev = fev; fev = []; }
    post(data);
  }
  function post(data) {
    var body; try { body = JSON.stringify(data); } catch (x) { return; }
    if (navigator.sendBeacon && navigator.sendBeacon(ENDPOINT, new Blob([body], { type: 'text/plain' }))) return;
    try { fetch(ENDPOINT, { method: 'POST', body: body, keepalive: true, mode: 'cors', headers: { 'content-type': 'text/plain' } }); } catch (x) { }
  }

  // ---- Đổi chữ trên trang (A/B, tiêu đề theo từ khóa): chỉ đặt textContent, không chèn HTML ----
  var PATH = location.pathname.replace(/\/+$/, '') || '/';
  function pageMatch(p) {
    if (!p || p === '*') return true;
    p = p.replace(/\/+$/, '') || '/';
    return p.slice(-1) === '*' ? PATH.indexOf(p.slice(0, -1).replace(/\/+$/, '')) === 0 : PATH === p;
  }
  function setText(sel, txt) {
    function apply() {
      try { var els = document.querySelectorAll(sel); for (var i = 0; i < els.length; i++) if (els[i].getAttribute('data-ag-t') !== txt) { els[i].textContent = txt; els[i].setAttribute('data-ag-t', txt); } } catch (x) { }
    }
    apply();
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', apply);
    try { var mo = new MutationObserver(apply); mo.observe(document.documentElement, { childList: true, subtree: true }); setTimeout(function () { mo.disconnect(); }, 5000); } catch (x) { }
  }
  var ab = {}, hasAb = false;
  (CFG.ab || []).forEach(function (t) {
    if (!pageMatch(t.p)) return;
    var v = t.w != null ? t.w : parseInt(hash(vid + '|' + t.id), 16) % t.v.length; // cố định theo thiết bị
    if (t.w == null) { ab[t.id] = v; hasAb = true; }
    if (t.v[v] != null) setText(t.s, t.v[v]);
  });
  // Tiêu đề theo từ khóa khách tìm (utm_term={keyword} trong mẫu theo dõi của Google Ads)
  var term = params.get('utm_term') || params.get('ag_kw') || params.get('kw') || params.get('keyword') || store('_ag_kw') || '';
  term = String(term).toLowerCase().replace(/[+_]/g, ' ').replace(/[^0-9a-z\u00c0-\u024f\u1e00-\u1eff\s]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (term) store('_ag_kw', term);
  (CFG.dki || []).forEach(function (r) {
    if (!term || !pageMatch(r.p)) return;
    var txt = null;
    for (var i = 0; i < (r.m || []).length && txt == null; i++) if (term.indexOf(r.m[i][0]) >= 0) txt = r.m[i][1];
    if (txt == null && r.t && (CFG.kw || []).indexOf(term) >= 0) txt = r.t.replace('{kw}', term.charAt(0).toUpperCase() + term.slice(1));
    if (txt != null) setText(r.s, txt);
  });

  var FP = consentOk() ? fingerprint() : '';
  send('pv', {
    new_session: !!newSession, gclid: gclid, gbraid: gbraid, wbraid: wbraid, utm: utm,
    referrer: document.referrer, fingerprint: FP, webdriver: !!navigator.webdriver,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || '', language: navigator.language || '',
    screen: screen.width + 'x' + screen.height, ab: hasAb ? ab : undefined
  });
  var hb = setInterval(function () { send('hb'); store('_ag_last', String(Date.now())); }, 15000);
  setTimeout(function () { clearInterval(hb); }, 10 * 60 * 1000);
  addEventListener('pagehide', function () { flushForms(); send('end'); });
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') send('hb'); });

  // ---- 🛡 Bảo vệ: thiết bị bị nghi click ảo → đánh dấu vào đối tượng LOẠI TRỪ (Google / Meta / TikTok) + không cho bắn mã chuyển đổi ----
  // Ads Guard chỉ trả lời "có / không" — không gửi thông tin cá nhân nào ra ngoài.
  var PG = CFG.pg, BAD = false;
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { } }
  var CONV = /^(conversion|purchase|generate_lead|sign_up|submit_lead_form|close_convert_lead|qualify_lead|contact)$/;
  function guard() { // bọc hàm gtag của website: thiết bị bị nghi ảo thì bỏ qua sự kiện chuyển đổi (giữ Smart Bidding sạch)
    var f = window.gtag; if (typeof f !== 'function' || f._ag) return;
    var w2 = function () { if (BAD && arguments[0] === 'event' && CONV.test(String(arguments[1]))) return; return f.apply(this, arguments); };
    w2._ag = 1; window.gtag = w2;
  }
  function mark() {
    var w = window; w.adsGuardBad = true;
    w.dataLayer = w.dataLayer || []; w.dataLayer.push({ event: 'ag_fraud', ag_bad: true }); // Google Tag Manager: điều kiện loại trừ "ag_bad = true"
    if (store('_ag_marked')) return; store('_ag_marked', '1');
    if (PG.a) {
      if (typeof w.gtag !== 'function' && PG.l) {
        var gs = document.createElement('script'); gs.async = true; gs.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(PG.a); document.head.appendChild(gs);
        w.gtag = function () { w.dataLayer.push(arguments); }; w.gtag('js', new Date()); w.gtag('config', PG.a, { send_page_view: false });
      }
      if (typeof w.gtag === 'function') w.gtag('event', 'page_view', { send_to: PG.a, page_location: location.protocol + '//' + location.host + '/ag-fraud', page_path: '/ag-fraud' });
    }
    if (PG.m && typeof w.fbq === 'function') { try { w.fbq('trackCustom', 'AgFraud'); } catch (e) { } }
    if (PG.t && w.ttq && typeof w.ttq.track === 'function') { try { w.ttq.track('AgFraud'); } catch (e) { } }
  }
  if (PG) {
    BAD = Date.now() - (+lsGet('_ag_bad') || 0) < 7 * 86400000;
    if (PG.g) { guard(); document.addEventListener('DOMContentLoaded', guard); setTimeout(guard, 1500); setTimeout(guard, 5000); }
    if (BAD) mark();
    // Thiết bị đã bị đánh dấu: hỏi lại máy chủ mỗi giờ → đánh dấu nhầm (vd. IP máy chủ trung gian) được gỡ, thẻ chuyển đổi chạy lại
    var ask = BAD ? !(+lsGet('_ag_badchk') > Date.now() - 3600000) : (!(+lsGet('_ag_ok') > Date.now() - 6 * 3600000) || gclid || gbraid || wbraid);
    if (ask) {
      try {
        fetch(BASE + '/v?vid=' + encodeURIComponent(vid) + '&fp=' + encodeURIComponent(FP), { mode: 'cors' }).then(function (r) { return r.ok ? r.json() : null; }) // 429 / lỗi: không kết luận gì
          .then(function (j) {
            var t = String(Date.now());
            if (j && j.b) { lsSet('_ag_badchk', t); if (!BAD) { BAD = true; lsSet('_ag_bad', t); mark(); } }
            else if (j && j.b === 0) { lsSet('_ag_ok', t); if (BAD) { BAD = false; lsSet('_ag_bad', '0'); window.adsGuardBad = false; (window.dataLayer = window.dataLayer || []).push({ event: 'ag_ok', ag_bad: false }); } }
          }).catch(function () { });
      } catch (x) { }
    }
  }

  // ---- Chuyển đổi ----
  var sent = {};
  // ev: sự kiện bấm / gửi form gây ra chuyển đổi. Mã sự kiện gắn lên chính đối tượng sự kiện → mọi bản mã theo dõi khác trên trang
  // (nếu còn) nhận cùng 1 sự kiện sẽ gửi CÙNG mã → máy chủ chỉ ghi 1 lần.
  function conversion(name, opts, ev) {
    opts = opts || {};
    var key = name + '|' + location.pathname;
    if (sent[key] && Date.now() - sent[key] < 5000) return; // chống bắn trùng
    sent[key] = Date.now();
    var u = {}; try { u = JSON.parse(pget('_ag_utm') || '{}'); } catch (e) { }
    // Mã sự kiện: website truyền mã đơn hàng (eventId) thì tải lại trang cảm ơn cũng không tính 2 lần; không có thì tạo ngẫu nhiên
    var eid = opts.eventId ? 'o:' + String(opts.eventId).slice(0, 80) : (ev && ev.__agEid) || rnd() + rnd();
    if (ev && !opts.eventId) { try { ev.__agEid = eid; } catch (x) { } }
    send('conv', { eid: eid, name: name, value: opts.value || 0, currency: opts.currency || 'VND', gclid: pget('_ag_gclid') || null,
      gbraid: pget('_ag_gbraid') || null, wbraid: pget('_ag_wbraid') || null, utm: u, meta: opts.meta || null, lead: opts.lead || null });
  }

  // ---- Bấm gọi có thật sự gọi không: trang bị ẩn ngay sau khi bấm = đã mở trình gọi; quay lại ngay = huỷ gọi ----
  var watching = 0;
  function watchCall() {
    var at = Date.now(), hid = 0, done = false;
    if (at - watching < 3000) return; watching = at;
    function off() { document.removeEventListener('visibilitychange', onVis); }
    function onVis() {
      if (document.visibilityState === 'hidden') { if (!hid && Date.now() - at < 15000) { hid = Date.now(); send('cchk', { left: 1 }); } }
      else if (hid && !done) { done = true; send('cchk', { left: 1, away_ms: Date.now() - hid }); off(); }
    }
    document.addEventListener('visibilitychange', onVis);
    setTimeout(function () { if (!hid) { send('cchk', { left: 0 }); off(); } }, 15000); // iPhone hỏi "Gọi …?" — chờ khách bấm Gọi tối đa 15 giây
  }

  // ---- Lấy thông tin khách từ form (tên, SĐT, email, nội dung) — bỏ qua mật khẩu, thẻ, OTP ----
  var SKIP = /pass|card|cvv|cvc|otp|token|captcha|csrf|nonce|cmnd|cccd|cmt|bank|stk|so_?tk|account_?no/i;
  var focusAt = {};
  document.addEventListener('focusin', function (e) {
    var f = e.target && e.target.form; if (!f) return;
    var k = fkey(f) || 'f';
    if (!focusAt[k]) focusAt[k] = Date.now();
  }, true);
  function readForm(f) {
    if (!consentOk()) return null; // chưa đồng ý: vẫn tính chuyển đổi, không lấy nội dung form
    var lead = { extra: {} }, n = 0;
    var els = f.elements || [];
    for (var i = 0; i < els.length; i++) {
      var el = els[i], type = (el.type || '').toLowerCase(), v = el.value;
      if (!v || /^(password|hidden|file|submit|button|reset|image)$/.test(type)) continue;
      if ((type === 'checkbox' || type === 'radio') && !el.checked) continue;
      var key = [el.name, el.id, el.getAttribute('placeholder'), el.getAttribute('aria-label'), el.getAttribute('autocomplete')].join(' ').toLowerCase();
      if (SKIP.test(key)) continue;
      v = String(v).slice(0, 2000);
      if (!lead.phone && (type === 'tel' || /phone|sdt|s\u1ed1 \u0111i\u1ec7n|so.?dien|dien.?thoai|\u0111i\u1ec7n tho\u1ea1i|mobile|tel\b|hotline|s\u0111t/.test(key)) && /\d{6,}/.test(v.replace(/\D/g, ''))) lead.phone = v;
      else if (!lead.email && (type === 'email' || /mail/.test(key)) && v.indexOf('@') > 0) lead.email = v;
      else if (!lead.name && el.tagName !== 'TEXTAREA' && /name|\bten\b|t\u00ean|h\u1ecd|ho.?ten|fullname/.test(key) && !/company|cong.?ty|c\u00f4ng ty|user/.test(key)) lead.name = v;
      else if (!lead.message && (el.tagName === 'TEXTAREA' || /message|noi.?dung|n\u1ed9i dung|ghi.?chu|ghi ch\u00fa|note|yeu.?cau|y\u00eau c\u1ea7u|content|comment|tin.?nhan/.test(key))) lead.message = v;
      else if (n < 8 && el.name && fieldAllowed(el.name) && !/^(_|g-recaptcha|wpcf7|action|utm_|gclid)/.test(el.name)) { lead.extra[el.name.slice(0, 60)] = v.slice(0, 300); n++; }
    }
    var k = fkey(f) || 'f';
    if (focusAt[k]) lead.fill_ms = Date.now() - focusAt[k];
    lead.form = fkey(f);
    return lead;
  }

  if (AUTO) {
    document.addEventListener('submit', function (e) {
      var f = e.target; if (!f || f.getAttribute('data-ag-ignore') !== null) return;
      var lead = f.getAttribute('data-ag-nolead') !== null ? null : readForm(f);
      if ((lead && (lead.phone || lead.email)) || f.querySelector('input[type=email],input[type=tel],input[name*=phone],input[name*=sdt],input[name*=email]')) {
        conversion(f.getAttribute('data-ag-name') || 'form_submit', { meta: { form: fkey(f) }, lead: lead }, e);
      }
    }, true);
    var MAPS = /^geo:|^(https?:)?\/\/([a-z0-9-]+\.)*(google\.[a-z.]+\/maps|maps\.google\.[a-z.]+|goo\.gl\/maps|maps\.app\.goo\.gl|g\.page\/|maps\.apple\.com|waze\.com\/(ul|live-map))/i;
    document.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a[href]'); if (!a || a.closest('[data-ag-w]')) return;
      var h = a.getAttribute('href');
      if (/^tel:/i.test(h)) { conversion('call_click', { meta: { tel: h.slice(4), ck: 1 } }, e); watchCall(); }
      else if (/zalo\.me|zalo:\/\//i.test(a.getAttribute('data-ag-zh') || h)) { if (!ZT) conversion('zalo_click', null, e); } // chế độ thử: không tính
      else if (/m\.me\/|messenger\.com/i.test(h)) conversion('messenger_click', null, e);
      // Bấm "Chỉ đường" / mở bản đồ (Google Maps, Apple Maps, Waze) — khách sắp tới cửa hàng
      else if (MAPS.test(h)) conversion('directions_click', { meta: { map: (h.match(/^[a-z]+:\/\/([^/?#]+)/i) || [0, h.split(':')[0]])[1] } }, e);
    }, true);
  }

  // ---- Chia khách Zalo cho nhiều sale (CFG.zr): nút / link Zalo đi qua /z của Ads Guard → chọn số Zalo của 1 sale ----
  // Mặc định chỉ đổi link Zalo dạng số điện thoại (zalo.me/09…); CFG.zr.m = chỉ đổi link có chứa chữ này. Gắn data-ag-nozr để giữ nguyên 1 link.
  var ZR = CFG.zr;
  function zrHit(h) { return ZR && ZR.m ? (/zalo/i.test(h) && h.indexOf(ZR.m) >= 0) : /zalo\.me\/(0|\+?84)\d{9}(\D|$)|^zalo:\/\//i.test(h); }
  function zrHref(test) { return BASE + '/z?sid=' + encodeURIComponent(sid || '') + '&vid=' + encodeURIComponent(vid || '') + (test ? '&t=1&j=1' : '&s=web') + '&p=' + encodeURIComponent(location.pathname); }
  // 🧪 Chế độ thử: thêm #ag-zalo-test vào địa chỉ trang → đánh dấu từng nút Zalo (có chia / không, vì sao). Bấm thử chỉ hiện sale nhận,
  // không mở Zalo, không tính vào báo cáo, bỏ qua "khách cũ → sale cũ". Giữ trong tab này đến khi bấm Tắt (hoặc #ag-zalo-test-off).
  var ZT = false;
  try {
    if (/ag-zalo-test-off/.test(location.hash)) sessionStorage.removeItem('_ag_zt'); else if (/ag-zalo-test/.test(location.hash)) sessionStorage.setItem('_ag_zt', '1');
    ZT = sessionStorage.getItem('_ag_zt') === '1';
  } catch (x) { ZT = /ag-zalo-test(?!-off)/.test(location.hash); }
  if (ZR || ZT) document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href]'); if (!a || (a.closest('[data-ag-zt]'))) return;
    var h = a.getAttribute('data-ag-zh') || a.getAttribute('href') || '';
    if (!/zalo/i.test(h)) return;
    if (ZT) { e.preventDefault(); ztClick(a, h); return; }
    if (a.getAttribute('data-ag-nozr') !== null || !zrHit(h)) return;
    a.setAttribute('data-ag-zh', h);
    a.href = zrHref(0);
  }, true);
  function ztWhy(a, h) {
    if (!ZR) return 'đang tắt chia (vừa bật thì chờ 5 phút rồi tải lại trang)';
    if (a.getAttribute('data-ag-nozr') !== null) return 'có data-ag-nozr (cố ý giữ nguyên)';
    if (zrHit(h)) return '';
    if (ZR.m) return 'link không chứa "' + ZR.m + '"';
    return /oa\.zalo\.me|zalo\.me\/\d{12,}/i.test(h) ? 'link Zalo OA' : /zalo\.me\/g\//i.test(h) ? 'link nhóm Zalo' : 'không phải link zalo.me/<số điện thoại>';
  }
  var ztBox = null, ztRes = null, ztSum = null, ztN = 0;
  function el(tag, css, text) { var x = document.createElement(tag); if (css) x.style.cssText = css; if (text != null) x.textContent = text; x.setAttribute('data-ag-w', '1'); x.setAttribute('data-ag-zt', '1'); return x; }
  function ztScan() {
    if (!document.body) return;
    if (!ztBox) {
      ztBox = el('div', 'position:fixed;left:12px;bottom:12px;z-index:2147483646;max-width:min(380px,calc(100vw - 24px));background:#fff;color:#1b1f24;border:2px solid #0068ff;border-radius:12px;padding:10px 12px;box-shadow:0 6px 24px rgba(0,0,0,.25);font:13px/1.45 system-ui,Arial,sans-serif');
      ztBox.appendChild(el('div', 'font-weight:700;margin-bottom:4px', '🧪 Ads Guard — thử chia Zalo'));
      ztSum = el('div'); ztBox.appendChild(ztSum);
      ztRes = el('div', 'margin-top:6px;padding:6px 8px;background:#eaf1fe;border-radius:8px', 'Bấm 1 nút Zalo trên trang để xem lượt này chia cho sale nào (không mở Zalo, không tính vào báo cáo).'); ztBox.appendChild(ztRes);
      var row = el('div', 'margin-top:8px;display:flex;gap:6px;flex-wrap:wrap'), bs = 'padding:4px 10px;border:1px solid #ccd;border-radius:6px;background:#fff;color:#1b1f24;cursor:pointer;font:inherit';
      var re = el('button', bs, 'Quét lại'); re.type = 'button'; re.onclick = ztScan;
      var off = el('button', bs, 'Tắt chế độ thử'); off.type = 'button';
      off.onclick = function () { try { sessionStorage.removeItem('_ag_zt'); } catch (x) { } location.hash = ''; location.reload(); };
      row.appendChild(re); row.appendChild(off); ztBox.appendChild(row);
      document.body.appendChild(ztBox);
    }
    var all = document.querySelectorAll('a[href]'), yes = 0, no = 0;
    for (var i = 0; i < all.length; i++) {
      var a = all[i]; if (a.closest('[data-ag-zt]')) continue;
      var h = a.getAttribute('data-ag-zh') || a.getAttribute('href') || '';
      if (!/zalo/i.test(h)) continue;
      var why = ztWhy(a, h);
      if (why) no++; else yes++;
      if (a.getAttribute('data-ag-ztm')) continue;
      a.setAttribute('data-ag-ztm', '1');
      a.style.outline = '3px dashed ' + (why ? '#d97706' : '#16a34a'); a.style.outlineOffset = '2px';
      var tag = el('span', 'display:inline-block;margin:2px 4px;padding:1px 6px;border-radius:999px;font:600 11px/1.5 system-ui,Arial,sans-serif;vertical-align:middle;color:#fff;background:' + (why ? '#d97706' : '#16a34a'), why ? '⚠️ Không chia: ' + why : '✅ Chia cho sale');
      if (a.closest('[data-ag-w]')) { tag.style.position = 'absolute'; tag.style.right = '100%'; tag.style.whiteSpace = 'nowrap'; a.style.position = 'relative'; a.appendChild(tag); }
      else if (a.parentNode) a.parentNode.insertBefore(tag, a.nextSibling);
    }
    ztSum.textContent = (yes + no) ? '✅ ' + yes + ' nút sẽ chia · ⚠️ ' + no + ' nút không chia' : 'Không thấy nút / link Zalo nào trên trang này.';
  }
  function ztClick(a, h) {
    if (!ztBox) ztScan();
    var why = ztWhy(a, h);
    ztRes.textContent = '';
    if (why) { ztRes.appendChild(el('div', '', '⚠️ Nút này KHÔNG chia (' + why + '). Khách sẽ mở thẳng: ' + h.slice(0, 80))); return; }
    ztRes.textContent = 'Đang chọn sale…';
    fetch(zrHref(1), { mode: 'cors' }).then(function (r) { return r.json(); }).then(function (j) {
      ztRes.textContent = '';
      if (!j.line) { ztRes.appendChild(el('div', '', '⚠️ ' + (j.error || 'Không chọn được sale'))); return; }
      ztN++;
      var d = el('div'); d.appendChild(el('span', '', 'Lượt thử ' + ztN + ' → ')); d.appendChild(el('b', '', j.line)); d.appendChild(el('span', 'color:#5f6b7a', ' (' + j.why + ')'));
      ztRes.appendChild(d);
      var go = el('a', 'color:#0068ff', 'Mở Zalo của ' + j.line + ' ↗'); go.href = j.url; go.target = '_blank'; go.rel = 'noopener';
      var d2 = el('div'); d2.appendChild(go); ztRes.appendChild(d2);
      if (!j.on) ztRes.appendChild(el('div', 'color:#b45309', 'Đang tắt chia: khách luôn vào số đầu tiên.'));
    }).catch(function () { ztRes.textContent = '⚠️ Không kết nối được Ads Guard.'; });
  }
  if (ZT) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ztScan); else ztScan();
    setTimeout(ztScan, 1500); setTimeout(ztScan, 4000);
  }

  // ---- Bỏ dở form: chỉ ghi TÊN ô khách dừng lại và số ô đã điền, không lấy nội dung ----
  var forms = {};
  function formKey(f) { return String(fkey(f) || 'form').slice(0, 80); }
  function fieldKey(el) {
    var l = '';
    if (el.id) { try { var lb = document.querySelector('label[for="' + el.id.replace(/["\\]/g, '') + '"]'); if (lb) l = lb.textContent; } catch (x) { } }
    if (!l && el.closest) { var pl = el.closest('label'); if (pl) l = pl.textContent; }
    l = l || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.name || el.id || el.type || el.tagName;
    return String(l).replace(/\s+/g, ' ').trim().slice(0, 40);
  }
  function filled(f) { var n = 0, els = f.elements || []; for (var i = 0; i < els.length; i++) { var el = els[i]; if (!/^(submit|button|hidden|reset|image|checkbox|radio)$/i.test(el.type || '') && el.value) n++; } return n; }
  document.addEventListener('focusin', function (e) {
    var el = e.target, f = el && el.form;
    if (!f || f.closest('[data-ag-w]') || /^(submit|button|hidden|reset|image)$/i.test(el.type || '')) return;
    if (!consentOk()) return; // chưa đồng ý: không ghi tên ô khách đang điền
    var k = formKey(f);
    if (!forms[k]) { forms[k] = { f: f, done: false }; fev.push({ n: 'form_start', f: k }); }
    forms[k].last = fieldKey(el);
  }, true);
  document.addEventListener('submit', function (e) {
    var f = e.target; if (!f || !f.tagName || f.closest('[data-ag-w]')) return;
    var k = formKey(f);
    if (forms[k]) forms[k].done = true;
    fev.push({ n: 'form_submit', f: k });
  }, true);
  function flushForms() {
    for (var k in forms) if (!forms[k].done && !forms[k].sent) { forms[k].sent = true; fev.push({ n: 'form_abandon', f: k, fld: forms[k].last, c: filled(forms[k].f) }); }
  }

  // ---- Số điện thoại theo nguồn / theo lượt click quảng cáo (theo dõi cuộc gọi) ----
  var NUM = null;
  function srcOf() {
    if (gclid || gbraid || wbraid || pget('_ag_gclid') || /cpc|ppc|paid/i.test(utm.utm_medium || '')) return 'ads';
    var r = document.referrer + ' ' + (utm.utm_source || '');
    if (/facebook|fb\.|instagram|zalo|tiktok|youtube/i.test(r)) return 'social';
    if (/google\.|bing\.|coccoc|yahoo/i.test(r)) return 'organic';
    return 'direct';
  }
  function swapNumber(to) {
    var main = String(CFG.num.main).replace(/\D/g, '').replace(/^84/, '0');
    if (!to || !main || to === main) return;
    var core = main.replace(/^0/, '').split('').join('[\\s.\\-]?');
    var re = new RegExp('(?:\\+?84[\\s.\\-]?|0)' + core + '(?!\\d)', 'g');
    var pretty = to.replace(/^(\d{4})(\d{3})(\d+)$/, '$1 $2 $3');
    function run() {
      try {
        var links = document.querySelectorAll('a[href^="tel:"]');
        for (var i = 0; i < links.length; i++) { var h = links[i].getAttribute('href'); if (h.replace(/\D/g, '').replace(/^84/, '0') === main) links[i].setAttribute('href', 'tel:' + to); }
        var w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null), n, hits = [];
        while ((n = w.nextNode())) { re.lastIndex = 0; if (re.test(n.nodeValue) && !/^(SCRIPT|STYLE|TEXTAREA)$/.test(n.parentNode.nodeName)) hits.push(n); }
        for (var j = 0; j < hits.length; j++) hits[j].nodeValue = hits[j].nodeValue.replace(re, pretty);
      } catch (x) { }
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else run();
    try { var mo = new MutationObserver(function () { mo.disconnect(); run(); mo.observe(document.body, { childList: true, subtree: true }); });
      var start = function () { mo.observe(document.body, { childList: true, subtree: true }); setTimeout(function () { mo.disconnect(); }, 8000); };
      if (document.body) start(); else document.addEventListener('DOMContentLoaded', start); } catch (x) { }
  }
  if (CFG.num) {
    var src = srcOf(), saved = store('_ag_num');
    if (saved) { NUM = saved; swapNumber(NUM); }
    else if (CFG.num.sess && src === 'ads') {
      try {
        fetch(BASE + '/num?sid=' + encodeURIComponent(sid) + '&g=' + encodeURIComponent(gclid || pget('_ag_gclid') || ''), { mode: 'cors' })
          .then(function (r) { return r.json(); }).then(function (j) { if (j && j.n) { NUM = j.n; store('_ag_num', NUM); swapNumber(NUM); } }).catch(function () { });
      } catch (x) { }
    } else if (CFG.num.src && CFG.num.src[src]) { NUM = CFG.num.src[src]; store('_ag_num', NUM); swapNumber(NUM); }
  }

  // ---- Nút liên hệ nổi (Gọi / Zalo / Form), đổi theo giờ làm việc ----
  function widget(w) {
    if (!document.body) return document.addEventListener('DOMContentLoaded', function () { widget(w); });
    var d = new Date(Date.now() + 7 * 3600000), hr = w.hours || { start: 0, end: 24, days: [0, 1, 2, 3, 4, 5, 6] };
    var open = hr.days.indexOf(d.getUTCDay()) >= 0 && d.getUTCHours() >= hr.start && d.getUTCHours() < hr.end;
    var right = w.pos !== 'left', box = document.createElement('div');
    box.setAttribute('data-ag-w', '1');
    box.style.cssText = 'position:fixed;bottom:16px;' + (right ? 'right' : 'left') + ':16px;z-index:2147483000;display:flex;flex-direction:column;gap:10px;align-items:' + (right ? 'flex-end' : 'flex-start') + ';font:600 14px/1.3 system-ui,Arial,sans-serif';
    function btn(label, bg, href, name) {
      var a = document.createElement('a');
      a.textContent = label; a.setAttribute('data-ag-w', '1');
      if (href) { a.href = href; if (/^https?:/.test(href)) a.target = '_blank'; } else a.href = '#';
      a.style.cssText = 'display:block;padding:11px 16px;border-radius:999px;color:#fff;text-decoration:none;box-shadow:0 4px 14px rgba(0,0,0,.25);cursor:pointer;background:' + bg;
      a.addEventListener('click', function () {
        fev.push({ n: 'widget', f: name });
        if (name === 'widget_call') { conversion(name, { meta: { open: open, ck: 1 } }); watchCall(); }
        else if (name === 'widget_zalo') { if (!ZT) conversion(name, { meta: { open: open } }); }
        else send('hb');
      });
      return a;
    }
    var phone = NUM || w.phone;
    if (phone && (open || !w.offCall)) box.appendChild(btn('📞 ' + (w.phoneLabel || 'Gọi ngay'), w.color, 'tel:' + phone, 'widget_call'));
    if (w.zalo) box.appendChild(btn('💬 Zalo', '#0068ff', w.zalo, 'widget_zalo'));
    if (w.form && open) {
      var link = /^(https?:|\/)/.test(w.form), fb = btn('📝 ' + (w.formLabel || 'Nhận tư vấn'), '#333', link ? w.form : null, 'widget_form');
      if (!link) fb.addEventListener('click', function (e) { e.preventDefault(); try { var t = document.querySelector(w.form); if (t) { t.scrollIntoView({ behavior: 'smooth', block: 'center' }); var i = t.querySelector('input,textarea'); if (i) i.focus(); } } catch (x) { } });
      box.appendChild(fb);
    }
    if (!open && w.cb) {
      var panel = document.createElement('div'), opened = 0;
      panel.style.cssText = 'display:none;background:#fff;color:#222;padding:12px;border-radius:12px;box-shadow:0 6px 24px rgba(0,0,0,.25);width:240px;font-weight:400';
      var p1 = document.createElement('div'); p1.textContent = 'Ngoài giờ làm việc. Để lại số, chúng tôi gọi lại ngay đầu giờ.'; p1.style.marginBottom = '8px';
      function inp(ph, type) { var i = document.createElement('input'); i.placeholder = ph; i.type = type || 'text'; i.style.cssText = 'display:block;width:100%;box-sizing:border-box;margin:0 0 8px;padding:9px;border:1px solid #ccc;border-radius:8px;font:14px system-ui,Arial'; return i; }
      var nm = inp('Tên của bạn'), ph = inp('Số điện thoại', 'tel'), go = document.createElement('button');
      go.type = 'button'; go.textContent = 'Gửi'; go.style.cssText = 'width:100%;padding:10px;border:0;border-radius:8px;color:#fff;font:600 14px system-ui,Arial;cursor:pointer;background:' + w.color;
      go.addEventListener('click', function () {
        if (!/\d{9,}/.test(ph.value.replace(/\D/g, ''))) { ph.style.borderColor = '#e53935'; ph.focus(); return; }
        fev.push({ n: 'widget', f: 'widget_callback' });
        conversion('widget_callback', { lead: { name: nm.value.slice(0, 120), phone: ph.value.slice(0, 40), form: 'ag-callback', fill_ms: Date.now() - opened } });
        panel.textContent = '✅ Đã nhận! Chúng tôi sẽ gọi lại sớm.';
      });
      panel.appendChild(p1); panel.appendChild(nm); panel.appendChild(ph); panel.appendChild(go);
      var cbb = btn('🌙 ' + w.cb, '#5b3cc4', null, 'widget_cb_open');
      cbb.addEventListener('click', function (e) { e.preventDefault(); opened = opened || Date.now(); panel.style.display = panel.style.display === 'none' ? 'block' : 'none'; });
      box.appendChild(panel); box.appendChild(cbb);
    }
    if (box.childNodes.length) document.body.appendChild(box);
  }
  if (CFG.wg && pageMatch(CFG.wg.p)) widget(CFG.wg);

  // ---- Đồng ý / từ chối: lưu lựa chọn, gửi nhật ký đồng ý (bằng chứng: thời điểm + phiên bản lời xin đồng ý) ----
  function setConsent(ok, src) {
    lsSet('_ag_consent', ok ? '1' : '0');
    if (PRIV.cv) lsSet('_ag_cv', String(PRIV.cv));
    if (internal()) return;
    var ev = { v: 2, type: 'consent', sid: sid, vid: vid, url: location.href, t: Date.now(), choice: ok ? 1 : 0, src: src || 'api' };
    if (PRIV.cv) ev.cv = String(PRIV.cv);
    if (CFG.k) ev.k = CFG.k;
    post(ev);
    if (ok) { flushConsent(); send('hb'); }
    else for (var n in KEEP) { clearCookie(n); } // rút lại đồng ý: xoá cookie lâu dài, chỉ giữ mã trong phiên
    if (!ok) { pset('_ag_vid', vid); }
  }
  // Banner có sẵn: 2 nút ngang nhau, không chọn sẵn, chỉ đặt textContent (không chèn HTML)
  var BANNER = null;
  function consentBanner() {
    if (BANNER || !document.body) return;
    var b = BANNER = document.createElement('div');
    b.setAttribute('role', 'dialog'); b.setAttribute('aria-label', 'Đồng ý thu thập dữ liệu'); b.id = 'ag-consent';
    b.style.cssText = 'position:fixed;left:12px;right:12px;bottom:12px;z-index:2147483646;max-width:560px;margin:0 auto;background:#fff;color:#222;border-radius:12px;box-shadow:0 6px 28px rgba(0,0,0,.25);padding:14px 16px;font:14px/1.5 system-ui,Arial';
    var p = document.createElement('div'); p.textContent = PRIV.bt || 'Website dùng cookie và công cụ đo lường. Bạn có đồng ý cho thu thập dữ liệu này không?';
    b.appendChild(p);
    if (PRIV.pu) { var a = document.createElement('a'); a.href = PRIV.pu; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Chính sách bảo mật'; a.style.cssText = 'color:#1565c0;text-decoration:underline'; b.appendChild(a); }
    var row = document.createElement('div'); row.style.cssText = 'display:flex;gap:8px;margin-top:10px';
    function bt(label, ok) {
      var x = document.createElement('button'); x.type = 'button'; x.textContent = label;
      x.style.cssText = 'flex:1;padding:10px;border-radius:8px;border:1px solid #1565c0;font:600 14px system-ui,Arial;cursor:pointer;' + (ok ? 'background:#1565c0;color:#fff' : 'background:#fff;color:#1565c0');
      x.addEventListener('click', function () { setConsent(ok, 'banner'); if (b.parentNode) b.parentNode.removeChild(b); BANNER = null; });
      return x;
    }
    row.appendChild(bt('Từ chối', false)); row.appendChild(bt('Đồng ý', true));
    b.appendChild(row); document.body.appendChild(b);
  }
  if (PRIV.c === 'banner' && !(lsGet('_ag_cv') === String(PRIV.cv || '') && lsGet('_ag_consent'))) {
    if (document.body) consentBanner(); else document.addEventListener('DOMContentLoaded', consentBanner);
  }

  var q = (window.adsGuard && window.adsGuard.q) || [];
  window.adsGuard = function (cmd, a, b2) {
    if (cmd === 'consent') setConsent(!!a, 'api');
    else if (cmd === 'consentBanner') consentBanner();
    else if (cmd === 'conversion') conversion(a, b2);
    else if (cmd === 'lead') conversion((a && a.conversion) || 'lead', { value: a && a.value, lead: a || {} });
  };
  q.forEach(function (args) { window.adsGuard.apply(null, args); });
})();
