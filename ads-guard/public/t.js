/*! ads-guard tracker — gắn vào mọi trang:
 *  <script src="https://track.ten-mien-cua-sep.vn/t.js" async></script>
 *  Ghi chuyển đổi thủ công:  adsGuard('conversion', 'dat_hang', { value: 1500000 })
 *  Ghi lead thủ công:        adsGuard('lead', { name: 'A', phone: '0912345678', message: '...' })
 *  Không lấy nội dung form: thêm data-ag-nolead vào thẻ <form>.
 *  Tắt tự bắt form/điện thoại/Zalo: thêm data-auto="0" vào thẻ script.
 */
(function () {
  'use strict';
  var script = document.currentScript || document.querySelector('script[src*="/t.js"]');
  if (!script) return;
  var ENDPOINT = script.src.replace(/\/t\.js.*$/, '') + '/collect';
  var AUTO = script.getAttribute('data-auto') !== '0';
  var IDLE = 30 * 60 * 1000;

  function rnd() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 10); }
  function getCookie(n) { var m = document.cookie.match('(?:^|; )' + n + '=([^;]*)'); return m ? decodeURIComponent(m[1]) : ''; }
  function setCookie(n, v, days) {
    document.cookie = n + '=' + encodeURIComponent(v) + '; path=/; max-age=' + days * 86400 + '; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : '');
  }
  function store(k, v) { try { if (v === undefined) return sessionStorage.getItem(k); sessionStorage.setItem(k, v); } catch (e) { return null; } }
  function hash(s) { var h = 0x811c9dc5; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(16); }

  // ---- Định danh ----
  var vid = getCookie('_ag_vid') || rnd();
  setCookie('_ag_vid', vid, 365);
  var now = Date.now();
  var sid = store('_ag_sid'), last = +store('_ag_last') || 0;
  var params = new URLSearchParams(location.search);
  var gclid = params.get('gclid'), gbraid = params.get('gbraid'), wbraid = params.get('wbraid');
  var newSession = !sid || now - last > IDLE || gclid || gbraid || wbraid; // mỗi click QC = 1 session riêng
  if (newSession) { sid = rnd(); store('_ag_sid', sid); }
  store('_ag_last', String(now));
  if (gclid) setCookie('_ag_gclid', gclid, 90);

  var utm = {};
  ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term'].forEach(function (k) { if (params.get(k)) utm[k] = params.get(k); });
  if (Object.keys(utm).length) setCookie('_ag_utm', JSON.stringify(utm), 90);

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
  addEventListener('click', function () { b.clicks++; }, { passive: true });
  addEventListener('touchstart', function () { b.touches++; }, { passive: true });
  addEventListener('scroll', function () {
    var h = document.documentElement.scrollHeight - innerHeight;
    if (h > 0) b.max_scroll = Math.max(b.max_scroll, Math.round(scrollY / h * 100));
  }, { passive: true });

  function send(type, extra) {
    var data = { type: type, sid: sid, pid: pid, vid: vid, url: location.href, t: Date.now(), duration_ms: Date.now() - start };
    for (var k in b) data[k] = b[k];
    for (var e in extra || {}) data[e] = extra[e];
    var body = JSON.stringify(data);
    if (navigator.sendBeacon && navigator.sendBeacon(ENDPOINT, new Blob([body], { type: 'text/plain' }))) return;
    try { fetch(ENDPOINT, { method: 'POST', body: body, keepalive: true, mode: 'cors', headers: { 'content-type': 'text/plain' } }); } catch (x) { }
  }

  send('pv', {
    new_session: !!newSession, gclid: gclid, gbraid: gbraid, wbraid: wbraid, utm: utm,
    referrer: document.referrer, fingerprint: fingerprint(), webdriver: !!navigator.webdriver,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || '', language: navigator.language || '',
    screen: screen.width + 'x' + screen.height
  });
  var hb = setInterval(function () { send('hb'); store('_ag_last', String(Date.now())); }, 15000);
  setTimeout(function () { clearInterval(hb); }, 10 * 60 * 1000);
  addEventListener('pagehide', function () { send('end'); });
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') send('hb'); });

  // ---- Chuyển đổi ----
  var sent = {};
  function conversion(name, opts) {
    opts = opts || {};
    var key = name + '|' + location.pathname;
    if (sent[key] && Date.now() - sent[key] < 5000) return; // chống bắn trùng
    sent[key] = Date.now();
    var u = {}; try { u = JSON.parse(getCookie('_ag_utm') || '{}'); } catch (e) { }
    send('conv', { name: name, value: opts.value || 0, currency: opts.currency || 'VND', gclid: getCookie('_ag_gclid') || null, utm: u, meta: opts.meta || null, lead: opts.lead || null });
  }

  // ---- Lấy thông tin khách từ form (tên, SĐT, email, nội dung) — bỏ qua mật khẩu, thẻ, OTP ----
  var SKIP = /pass|card|cvv|cvc|otp|token|captcha|csrf|nonce|cmnd|cccd|cmt|bank|stk|so_?tk|account_?no/i;
  var focusAt = {};
  document.addEventListener('focusin', function (e) {
    var f = e.target && e.target.form; if (!f) return;
    var k = f.id || f.getAttribute('name') || f.action || 'f';
    if (!focusAt[k]) focusAt[k] = Date.now();
  }, true);
  function readForm(f) {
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
      else if (n < 8 && el.name && !/^(_|g-recaptcha|wpcf7|action|utm_|gclid)/.test(el.name)) { lead.extra[el.name.slice(0, 60)] = v.slice(0, 300); n++; }
    }
    var k = f.id || f.getAttribute('name') || f.action || 'f';
    if (focusAt[k]) lead.fill_ms = Date.now() - focusAt[k];
    lead.form = f.id || f.getAttribute('name') || f.getAttribute('action') || '';
    return lead;
  }

  if (AUTO) {
    document.addEventListener('submit', function (e) {
      var f = e.target; if (!f || f.getAttribute('data-ag-ignore') !== null) return;
      var lead = f.getAttribute('data-ag-nolead') !== null ? null : readForm(f);
      if ((lead && (lead.phone || lead.email)) || f.querySelector('input[type=email],input[type=tel],input[name*=phone],input[name*=sdt],input[name*=email]')) {
        conversion(f.getAttribute('data-ag-name') || 'form_submit', { meta: { form: f.id || f.getAttribute('name') || f.action }, lead: lead });
      }
    }, true);
    document.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a[href]'); if (!a) return;
      var h = a.getAttribute('href');
      if (/^tel:/i.test(h)) conversion('call_click', { meta: { tel: h.slice(4) } });
      else if (/zalo\.me|zalo:\/\//i.test(h)) conversion('zalo_click');
      else if (/m\.me\/|messenger\.com/i.test(h)) conversion('messenger_click');
    }, true);
  }

  var q = (window.adsGuard && window.adsGuard.q) || [];
  window.adsGuard = function (cmd, a, b2) {
    if (cmd === 'conversion') conversion(a, b2);
    else if (cmd === 'lead') conversion((a && a.conversion) || 'lead', { value: a && a.value, lead: a || {} });
  };
  q.forEach(function (args) { window.adsGuard.apply(null, args); });
})();
