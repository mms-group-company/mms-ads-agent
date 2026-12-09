/* Ads Guard — khung app dùng chung: menu trái (máy tính), thanh 5 nút dưới đáy (điện thoại),
   chọn khách hàng, tài khoản, ẩn nút không có quyền, thu gọn số tiền dài. Không cần thư viện ngoài. */
(function () {
  'use strict';
  var AG = window.AG || {}, B = window.BASE || '', doc = document;
  if (/\/login$/.test(location.pathname)) return;

  // ---------- Icon nét mảnh (24×24) ----------
  var P = {
    home: 'M3 10.5 12 3l9 7.5M5 9.5V20h5v-6h4v6h5V9.5',
    ads: 'M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1zM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13',
    users: 'M16 20v-1.5A3.5 3.5 0 0 0 12.5 15h-5A3.5 3.5 0 0 0 4 18.5V20M10 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM20 20v-1.5a3.5 3.5 0 0 0-2.5-3.35M15.5 4.6a3.5 3.5 0 0 1 0 6.8',
    chart: 'M4 20h16M7 16v-5M12 16V6M17 16v-8',
    more: 'M5 12h.01M12 12h.01M19 12h.01',
    target: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 12h.01',
    rocket: 'M5 15c-1.5 1.5-2 5-2 5s3.5-.5 5-2M9 15l-3-3c1-3 3.5-7 9-8 1.5 0 3 0 4 1 1 1 1 2.5 1 4-1 5.5-5 8-8 9zM15 9.5a1 1 0 1 0 0-.01',
    shield: 'M12 3 5 6v5c0 4.5 3 8.2 7 10 4-1.8 7-5.5 7-10V6l-7-3zM9 12l2 2 4-4',
    lead: 'M4 5h16v11H8l-4 4V5zM8 9h8M8 12h5',
    wand: 'M15 4V2M15 16v-2M8 9h2M20 9h2M17.8 11.8 19 13M17.8 6.2 19 5M3 21l9-9M12.2 6.2 11 5',
    list: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01',
    funnel: 'M3 5h18l-7 8v6l-4 2v-8L3 5z',
    gauge: 'M4 19a9 9 0 1 1 16 0M12 14l4-5M12 15a1 1 0 1 0 0-2 1 1 0 0 0 0 2z',
    bulb: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z',
    wallet: 'M4 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a1 1 0 0 1-1-1V7zM4 7l11-3v3M16 13.5h.01',
    plug: 'M9 3v5M15 3v5M7 8h10v3a5 5 0 0 1-10 0V8zM12 16v5',
    gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
    building: 'M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16M16 9h2a2 2 0 0 1 2 2v10M3 21h18M8 7h4M8 11h4M8 15h4',
    briefcase: 'M3 8h18v11H3V8zM8 8V6a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 13h18',
    tree: 'M12 3v6M6 9h12M6 9v4M18 9v4M12 9v4M4 13h4v4H4zM10 13h4v4h-4zM16 13h4v4h-4z',
    check: 'M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9',
    pulse: 'M3 12h4l3-8 4 16 3-8h4',
    search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
    cash: 'M3 6h18v12H3zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 9v.01M18 15v.01',
    store: 'M4 9l1.5-5h13L20 9M4 9h16v2a2.5 2.5 0 0 1-5 0 2.5 2.5 0 0 1-5 0 2.5 2.5 0 0 1-5 0V9zM5 13v8h14v-8M10 21v-5h4v5',
    team: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
    out: 'M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10',
    menu: 'M4 6h16M4 12h16M4 18h16',
    swap: 'M7 7h13l-3-3M17 17H4l3 3'
  };
  function ico(n) { return '<svg class="ag-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="' + (P[n] || P.more) + '"/></svg>'; }
  function e(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  // ---------- Sơ đồ trang ----------
  var GROUPS = [
    { k: 'home', t: 'Tổng quan', i: 'home', items: [['/', 'Tổng quan', 'home']] },
    { k: 'ads', t: 'Quảng cáo', i: 'ads', items: [['/coach', 'Trợ lý tuần', 'target'], ['/campaigns', 'Quản lý chiến dịch', 'list'], ['/setup', 'Dựng chiến dịch', 'wand'], ['/optimize', 'Tối ưu tự động', 'target'], ['/adsplus', 'Ads nâng cao', 'rocket'], ['/protect', 'Chống click ảo', 'shield']] },
    { k: 'cus', t: 'Khách hàng', i: 'users', items: [['/leads', 'Khách hàng (lead)', 'lead'], ['/conversions', 'Danh sách chuyển đổi', 'list'], ['/convert', 'Chuyển đổi website', 'funnel']] },
    { k: 'rep', t: 'Báo cáo', i: 'chart', items: [['/kpi', 'Chỉ số', 'gauge'], ['/growth', 'Cơ hội', 'bulb'], ['/business', 'Kinh doanh', 'wallet']] }
  ];
  var SETUP = [['/connect', 'Kết nối', 'plug'], ['/settings', 'Cài đặt', 'gear']];
  var AGENCY = [['/clients', 'Danh sách khách hàng', 'building'], ['/exec', 'Điều hành', 'briefcase'], ['/mcc', 'Tài khoản MCC', 'tree'], ['/tasks', 'Việc cần làm', 'check'],
    ['/status', 'Kiểm tra hệ thống', 'pulse'], ['/audits', 'Audit khách mới', 'search'], ['/billing', 'Phí dịch vụ', 'cash'], ['/saas', 'Bán phần mềm', 'store']];
  var WS_PATHS = {}; GROUPS.forEach(function (g) { g.items.forEach(function (it) { WS_PATHS[it[0]] = g.k; }); });
  SETUP.forEach(function (it) { WS_PATHS[it[0]] = 'setup'; });
  var ROOT_PATHS = {}; AGENCY.concat([['/team']]).forEach(function (it) { ROOT_PATHS[it[0]] = 1; });

  // Đường dẫn hiện tại (bỏ tiền tố /c/<tên>)
  var cur = location.pathname;
  if (B && cur.indexOf(B) === 0) cur = cur.slice(B.length) || '/';
  if (cur === '/dashboard') cur = '/';
  var curGroup = WS_PATHS[cur] || (ROOT_PATHS[cur] ? 'agency' : '');

  // Trang agency (không có BASE): menu trái trỏ về khách hàng mở gần nhất
  var wsBase = B;
  try {
    if (B) localStorage.setItem('agLastWs', B);
    else if (AG.agency) wsBase = localStorage.getItem('agLastWs') || '';
  } catch (x) { /* chế độ riêng tư */ }
  if (!/^(\/c\/[a-z0-9-]+)?$/.test(wsBase)) wsBase = '';
  function wsHref(p) { return wsBase + p; }

  var EMOJI = /^[\s←-⇿⌀-➿⬀-⯿️‍]*(?:(?:\p{Extended_Pictographic}|\p{Regional_Indicator})[️‍⃣\s]*)+/u;
  function stripEmoji(el) {
    if (!el) return;
    for (var n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3) { if (!n.nodeValue.trim()) continue; n.nodeValue = n.nodeValue.replace(EMOJI, ''); return; }
      if (n.nodeType === 1) return;
    }
  }

  function render(me) {
    if (!me || me.role === 'client') return; // cổng khách hàng: giữ giao diện riêng
    var pages = me.pages || {};
    var allowed = (me.clients || []).map(function (c) { return c.prefix; });
    if (!B && allowed.length && allowed.indexOf(wsBase) < 0) wsBase = allowed[0]; // khách hàng được giao đầu tiên
    var ok = function (p) { return !Object.prototype.hasOwnProperty.call(pages, p) || pages[p]; };
    var initials = (me.name || '?').trim().split(/\s+/).slice(-1)[0].charAt(0).toUpperCase();

    // --- Ẩn nút chuyển trang cũ ở đầu trang (menu mới đã có) ---
    var header = doc.querySelector('body > header') || doc.querySelector('header');
    var badgeSrc = doc.getElementById('freshBadge');
    if (header) {
      header.querySelectorAll('a[href]').forEach(function (a) {
        var h = a.getAttribute('href') || '';
        if (/[#?]/.test(h)) return; // liên kết sâu (vd. /kpi#cro) giữ lại
        if (B && h.indexOf(B + '/') === 0) h = h.slice(B.length) || '/';
        if (h === '/dashboard') h = '/';
        if (!(WS_PATHS[h] || ROOT_PATHS[h])) return;
        // Giữ lại ô số đếm (vd. #freshBadge) trong nút cũ: trang vẫn ghi số vào đó, menu mới đọc lại để hiện huy hiệu
        a.querySelectorAll('[id]').forEach(function (x) { x.hidden = true; doc.body.appendChild(x); });
        a.remove();
      });
      header.querySelectorAll('#logout, #back').forEach(function (x) { x.remove(); });
      stripEmoji(header.querySelector('h1'));
    }
    doc.querySelectorAll('.tabs > button, .tabs > a').forEach(stripEmoji);

    // --- Menu trái ---
    var link = function (href, label, icon, active, badgeId) {
      return '<a class="ag-link" href="' + e(href) + '"' + (active ? ' aria-current="page"' : '') + '>' + ico(icon) + '<span>' + e(label) + '</span>' +
        (badgeId ? '<em class="ag-badge" data-badge="' + badgeId + '"></em>' : '') + '</a>';
    };
    var inWs = !!B || !AG.agency;
    var html = '';
    GROUPS.forEach(function (g) {
      var items = g.items.filter(function (it) { return ok(it[0]); });
      if (!items.length) return;
      if (g.k !== 'home') html += '<div class="ag-gt">' + e(g.t) + '</div>';
      items.forEach(function (it) { html += link(wsHref(it[0]), it[1], it[2], inWs && cur === it[0], it[0] === '/leads' ? 'leads' : ''); });
    });
    var setup = SETUP.filter(function (it) { return ok(it[0]); });
    if (setup.length) { html += '<div class="ag-gt">Thiết lập</div>'; setup.forEach(function (it) { html += link(wsHref(it[0]), it[1], it[2], inWs && cur === it[0]); }); }
    var agency = AGENCY.filter(function (it) {
      if (it[0] === '/tasks') return true;
      if (it[0] === '/billing' || it[0] === '/saas') return !!me.billing;
      if (it[0] === '/exec' || it[0] === '/mcc' || it[0] === '/status' || it[0] === '/audits') return !!pages['/clients'] && ok(it[0]);
      return ok(it[0]);
    });
    var agOpen = curGroup === 'agency'; try { agOpen = agOpen || localStorage.getItem('agAgencyOpen') === '1'; } catch (x) { /* */ }
    if (agency.length) {
      html += '<button type="button" class="ag-gt ag-tog" id="agAgTog" aria-expanded="' + agOpen + '" aria-controls="agAgGrp"><span>Agency</span><em class="ag-badge" data-badge="tasks"></em>' +
        '<svg class="ag-ico ag-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></button><div id="agAgGrp"' + (agOpen ? '' : ' hidden') + '>';
      agency.forEach(function (it) { html += link(it[0], it[1], it[2], !B && AG.agency && cur === it[0], it[0] === '/tasks' ? 'tasks' : ''); });
      html += '</div>';
    }

    var clients = me.clients || [];
    var curWs = clients.filter(function (c) { return c.prefix === wsBase; })[0];
    var wsName = curWs ? curWs.name : (AG.wsName || 'Website chính');
    var wsBox = clients.length > 1
      ? '<small>Đang xem khách hàng</small><select id="agWs" aria-label="Chọn khách hàng">' + clients.map(function (c) { return '<option value="' + e(c.prefix) + '"' + (c.prefix === wsBase ? ' selected' : '') + '>' + e(c.name) + '</option>'; }).join('') + '</select>'
      : '<small>Khách hàng</small><b>' + e(wsName) + '</b>';
    if (pages['/clients']) wsBox += '<a href="/clients">' + (clients.length > 1 ? 'Xem tất cả khách hàng →' : '+ Thêm khách hàng') + '</a>';

    var brand = AG.logo ? '<img src="' + e(AG.logo) + '" alt="">' : '<span class="ag-logo">' + ico('shield') + '</span>';
    var side = doc.createElement('aside');
    side.className = 'ag-side'; side.id = 'agSide'; side.setAttribute('aria-label', 'Menu chính');
    side.innerHTML = '<a class="ag-brand" href="' + e(wsHref('/')) + '">' + brand + '<span>' + e(AG.app || 'Ads Guard') + '</span></a>' +
      '<div class="ag-ws">' + wsBox + '</div><button type="button" class="ag-find" data-ag-search>' + ico('search') + '<span>Tìm nhanh…</span><kbd>Ctrl K</kbd></button><nav class="ag-scroll">' + html + '</nav>' +
      '<div class="ag-foot"><div class="ag-user"><span class="ag-ava">' + e(initials) + '</span><div><b>' + e(me.name) + '</b><small>' + e(me.roleLabel || '') + '</small></div></div>' +
      link('/team', me.role === 'owner' ? 'Tài khoản & nhân viên' : 'Tài khoản của tôi', 'team', cur === '/team') +
      '<a class="ag-link" href="#" id="agOut">' + ico('out') + '<span>Đăng xuất</span></a></div>';

    var shell = doc.getElementById('agShell') || doc.body.insertBefore(doc.createElement('div'), doc.body.firstChild);
    shell.id = 'agShell'; shell.innerHTML = '';
    var me0 = doc.getElementById('agMe'); if (me0) me0.remove();
    shell.appendChild(side);

    // --- Điện thoại: thanh trên mỏng + thanh 5 nút dưới đáy + nhóm trang con ---
    var mtop = doc.createElement('div'); mtop.className = 'ag-mtop';
    mtop.innerHTML = '<button type="button" id="agMenu" aria-label="Mở menu" aria-controls="agSide" aria-expanded="false">' + ico('menu') + '</button><b>' + e(wsName) + '</b><button type="button" data-ag-search aria-label="Tìm nhanh">' + ico('search') + '</button>';
    shell.appendChild(mtop);
    var scrim = doc.createElement('div'); scrim.className = 'ag-scrim'; shell.appendChild(scrim);

    var bottom = doc.createElement('nav'); bottom.className = 'ag-bottom'; bottom.setAttribute('aria-label', 'Điều hướng nhanh');
    var bhtml = '';
    GROUPS.forEach(function (g) {
      var items = g.items.filter(function (it) { return ok(it[0]); });
      if (!items.length) return;
      var target = items[0][0];
      bhtml += '<a href="' + e(wsHref(target)) + '"' + (inWs && curGroup === g.k ? ' aria-current="page"' : '') + '>' + ico(g.i) + '<span>' + e(g.t) + '</span>' +
        (g.k === 'cus' ? '<em class="ag-badge" data-badge="leads"></em>' : '') + '</a>';
    });
    bhtml += '<button type="button" id="agMore"' + (curGroup === 'setup' || curGroup === 'agency' ? ' aria-current="page"' : '') + '>' + ico('more') + '<span>Thêm</span><em class="ag-badge" data-badge="tasks"></em></button>';
    bottom.innerHTML = bhtml; shell.appendChild(bottom);

    var g = GROUPS.filter(function (x) { return x.k === curGroup; })[0];
    if (g && inWs) {
      var subs = g.items.filter(function (it) { return ok(it[0]); });
      if (subs.length > 1 && header) {
        var sub = doc.createElement('nav'); sub.className = 'ag-sub'; sub.setAttribute('aria-label', g.t);
        sub.innerHTML = subs.map(function (it) { return '<a href="' + e(wsHref(it[0])) + '"' + (cur === it[0] ? ' aria-current="page"' : '') + '>' + e(it[1]) + '</a>'; }).join('');
        header.after(sub);
      }
    }
    buildIndex(me, ok, wsHref, agency);
    doc.querySelectorAll('[data-ag-search]').forEach(function (b) { b.onclick = function () { openPal(); }; });
    doc.body.classList.add('ag-app');
    var act = side.querySelector('.ag-scroll [aria-current="page"]'), sc = side.querySelector('.ag-scroll');
    if (act && sc && act.offsetTop + act.offsetHeight > sc.clientHeight) sc.scrollTop = act.offsetTop - sc.clientHeight / 2;

    // --- Mở / đóng menu trên điện thoại ---
    var btn = doc.getElementById('agMenu');
    function setOpen(v) { doc.body.classList.toggle('ag-open', v); btn.setAttribute('aria-expanded', v ? 'true' : 'false'); if (v) { var f = side.querySelector('[aria-current="page"], a'); if (f) f.focus(); } }
    btn.onclick = function () { setOpen(true); };
    doc.getElementById('agMore').onclick = function () { setOpen(true); };
    scrim.onclick = function () { setOpen(false); };
    doc.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && doc.body.classList.contains('ag-open')) { setOpen(false); btn.focus(); } });

    var tog = doc.getElementById('agAgTog');
    if (tog) tog.onclick = function () {
      var grp = doc.getElementById('agAgGrp'), v = grp.hidden; grp.hidden = !v; tog.setAttribute('aria-expanded', String(v));
      try { localStorage.setItem('agAgencyOpen', v ? '1' : '0'); } catch (x) { /* */ }
    };
    var sel = doc.getElementById('agWs');
    if (sel) sel.onchange = function () {
      var p = this.value, keep = WS_PATHS[cur] && inWs ? cur : '/';
      location.href = p + (keep === '/' ? '/' : keep);
    };
    doc.getElementById('agOut').onclick = function (ev) { ev.preventDefault(); fetch('/api/auth/logout', { method: 'POST' }).then(function () { location.href = '/login'; }); };

    // --- Số trên huy hiệu ---
    function setBadge(k, v) { doc.querySelectorAll('[data-badge="' + k + '"]').forEach(function (b) { b.textContent = v && v !== '0' ? v : ''; }); }
    setBadge('tasks', me.tasksOpen ? String(me.tasksOpen) : '');
    if (badgeSrc) {
      var sync = function () { setBadge('leads', (badgeSrc.textContent || '').replace(/\D/g, '')); };
      sync(); new MutationObserver(sync).observe(badgeSrc, { childList: true, subtree: true, characterData: true });
    }

    // --- Thông báo: gói dùng thử / chỉ xem ---
    var notes = [];
    if (me.saas) {
      var k = me.saas.kind, warn = k === 'trial' || me.saas.daysLeft <= 5;
      if (k !== 'paid' || me.saas.daysLeft <= 7) notes.push(['' + (warn ? 'warn' : 'info'),
        (k === 'trial' ? 'Đang dùng thử, còn <b>' + me.saas.daysLeft + ' ngày</b>.' : k === 'paid' ? 'Gói ' + e(me.saas.plan && me.saas.plan.name) + ', còn ' + me.saas.daysLeft + ' ngày.' : 'Gói đã hết hạn.') +
        ' <a href="' + e(B) + '/subscribe">' + (k === 'paid' ? 'Gia hạn' : 'Chọn gói & thanh toán') + ' →</a>']);
    }
    var perms = me.perms || [];
    if (inWs && perms.indexOf('ads.edit') < 0 && perms.indexOf('convert.edit') < 0 && perms.indexOf('leads.edit') < 0) notes.push(['ro', 'Chế độ chỉ xem: các nút thay đổi sẽ không có tác dụng.']);
    notes.reverse().forEach(function (n) { var d = doc.createElement('div'); d.className = 'ag-note ' + n[0]; d.setAttribute('role', 'status'); d.innerHTML = n[1]; doc.body.insertBefore(d, shell.nextSibling); });
  }

  function applyPerms(me) {
    var pages = me.pages || {}, perms = me.perms || [];
    doc.querySelectorAll('a[href]').forEach(function (a) {
      if (a.closest('#agShell')) return;
      var h = a.getAttribute('href'); if (B && h.indexOf(B + '/') === 0) h = h.slice(B.length) || '/';
      h = h.split('?')[0].split('#')[0]; if (h === '/dashboard') h = '/';
      if (Object.prototype.hasOwnProperty.call(pages, h) && !pages[h]) a.style.display = 'none';
    });
    if (perms.indexOf('leads.export') < 0) {
      var cv = doc.getElementById('csv'); if (cv) cv.style.display = 'none';
      doc.querySelectorAll('a[href*="audience.csv"]').forEach(function (a) { a.style.display = 'none'; });
    }
  }

  // ---------- Số tiền dài: tự thu nhỏ chữ, vẫn tràn thì viết gọn (51,5 tr ₫) — chạm/rê để xem đủ ----------
  function compact(txt) {
    var m = /^([\d.]+)\s*(₫|đ)?$/.exec(txt.trim()); if (!m) return null;
    var n = Number(m[1].replace(/\./g, '')); if (!isFinite(n) || n < 1e6) return null;
    var u = n >= 1e9 ? [1e9, ' tỷ'] : [1e6, ' tr'];
    return (n / u[0]).toLocaleString('vi-VN', { maximumFractionDigits: n / u[0] >= 100 ? 0 : 1 }) + u[1] + (m[2] ? ' ' + m[2] : '');
  }
  function fit(el) {
    if (!el.isConnected || !el.clientWidth || el.hasAttribute('data-open')) return;
    el.style.fontSize = '';
    var base = parseFloat(getComputedStyle(el).fontSize), s = base;
    while (el.scrollWidth > el.clientWidth + 1 && s > base * 0.72) { s -= 1; el.style.fontSize = s + 'px'; }
    if (el.scrollWidth > el.clientWidth + 1) {
      for (var n = el.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === 3 && n.nodeValue.trim()) {
          var c = compact(n.nodeValue);
          if (c) { el.title = n.nodeValue.trim(); el.dataset.full = n.nodeValue; n.nodeValue = c; el.style.fontSize = base + 'px'; }
          break;
        }
      }
    }
  }
  var fitQ = null;
  function fitAll() { fitQ = null; doc.querySelectorAll('.kpi .val').forEach(fit); }
  function queueFit() { if (!fitQ) fitQ = (window.requestAnimationFrame || setTimeout)(fitAll); }
  new MutationObserver(function (ms) {
    for (var i = 0; i < ms.length; i++) { var t = ms[i].target; t = t.nodeType === 3 ? t.parentNode : t; if (t && t.closest && (t.closest('.kpi') || t.querySelector && t.querySelector('.kpi'))) { queueFit(); return; } }
  }).observe(doc.body, { childList: true, subtree: true, characterData: true });
  window.addEventListener('resize', queueFit);
  doc.addEventListener('click', function (ev) {
    var v = ev.target.closest && ev.target.closest('.kpi .val[data-full]'); if (!v) return;
    var n = v.firstChild; while (n && n.nodeType !== 3) n = n.nextSibling; if (!n) return;
    var other = v.dataset.full; v.dataset.full = n.nodeValue; n.nodeValue = other;
    if (v.hasAttribute('data-open')) { v.removeAttribute('data-open'); } else { v.setAttribute('data-open', ''); v.style.fontSize = ''; }
  });
  queueFit();


  // ---------- Đường dẫn #id: mở nhóm đang thu gọn chứa phần đó rồi cuộn tới ----------
  function reveal() {
    var id = location.hash.slice(1); if (!/^[A-Za-z][\w-]*$/.test(id)) return;
    var el = doc.getElementById(id); if (!el) return;
    for (var d = el.closest('details'); d; d = d.parentElement && d.parentElement.closest('details')) d.open = true;
    setTimeout(function () { el.scrollIntoView({ block: 'start', behavior: 'smooth' }); }, 60);
  }
  window.addEventListener('hashchange', reveal);
  if (doc.readyState === 'complete') reveal(); else window.addEventListener('load', reveal);

  // ---------- Bảng nhiều cột → dạng thẻ trên điện thoại (gắn nhãn cột cho từng ô) ----------
  // Ô có nhiều phần (tên + số điện thoại, huy hiệu + danh sách lý do…) → gom vào 1 khối để
  // không bị dàn hàng ngang dính chữ khi ô thành dòng "nhãn — giá trị" trên điện thoại.
  function wrap(td) {
    if (td.colSpan > 1 || td.cellIndex === 0) return;
    var n = td.childNodes, real = 0;
    if (n.length === 1 && n[0].nodeType === 1 && n[0].classList.contains('ag-v')) return;
    for (var i = 0; i < n.length; i++) if (n[i].nodeType === 1 || n[i].textContent.trim()) real++;
    if (real < 2) return;
    var box = doc.createElement('div'); box.className = 'ag-v';
    while (td.firstChild) box.appendChild(td.firstChild);
    td.appendChild(box);
  }
  function stack(t) {
    var ths = t.tHead ? t.tHead.rows[0] && t.tHead.rows[0].cells : null;
    if (!ths || ths.length < 4) return;
    t.classList.add('ag-stack');
    var labels = []; for (var i = 0; i < ths.length; i++) { var sp = ths[i].colSpan || 1, tx = ths[i].textContent.replace(/\?$/, '').trim(); while (sp--) labels.push(tx); }
    for (var b = 0; b < t.tBodies.length; b++) for (var r = 0; r < t.tBodies[b].rows.length; r++) {
      var cells = t.tBodies[b].rows[r].cells;
      for (var c = 0, col = 0; c < cells.length; c++) { if (!cells[c].hasAttribute('data-label')) cells[c].setAttribute('data-label', labels[col] || ''); wrap(cells[c]); col += cells[c].colSpan || 1; }
    }
  }
  var stackQ = null;
  // ---------- Giải thích thuật ngữ ngay tại chỗ (di chuột / chạm vào dấu ?) ----------
  var GL = [
    ['CPA', /\bCPA\b/, 'Chi phí cho mỗi chuyển đổi (mỗi khách liên hệ / mỗi đơn) = tiền quảng cáo ÷ số chuyển đổi. Càng thấp càng tốt — so với CPA tối đa chịu được = lợi nhuận mỗi đơn × tỉ lệ chốt.'],
    ['CPC', /\bCPC\b|giá (mỗi )?click/i, 'Giá trung bình phải trả cho 1 lần bấm vào quảng cáo. Ngành cạnh tranh (nha khoa, tài chính) thường 8.000–20.000 ₫; bán lẻ 2.000–5.000 ₫.'],
    ['CTR', /\bCTR\b|tỷ lệ click|tỉ lệ click/i, 'Tỉ lệ người thấy quảng cáo rồi bấm vào. Quảng cáo tìm kiếm tốt thường ≥ 5%; dưới 2% là tiêu đề chưa hấp dẫn hoặc từ khóa chưa đúng.'],
    ['CVR', /\bCVR\b|tỉ lệ (ra khách|chuyển đổi)|tỷ lệ chuyển đổi/i, 'Tỉ lệ click thành khách liên hệ / đơn hàng. Trang dịch vụ tốt thường 5–10%; dưới 2% nên xem lại trang đích (tốc độ, form, nút gọi).'],
    ['CPL', /\bCPL\b|chi phí (mỗi|\/) ?(khách|lead)/i, 'Chi phí cho mỗi khách tiềm năng (lead) = tiền quảng cáo ÷ số lead thật.'],
    ['ROAS', /\bROAS\b/, 'Doanh thu ÷ tiền quảng cáo. ROAS 4 = mỗi 1 đồng quảng cáo mang về 4 đồng doanh thu. Hoà vốn khi ROAS = 1 ÷ tỉ lệ lãi gộp.'],
    ['QS', /\bQS\b|điểm chất lượng/i, 'Điểm chất lượng (1–10) Google chấm cho từ khóa: tỉ lệ click dự kiến, mức liên quan của quảng cáo, trải nghiệm trang đích. Điểm ≥ 7 thì giá click rẻ hơn; ≤ 4 là đắt.'],
    ['IS', /tỷ lệ hiển thị|tỉ lệ hiển thị|impression share/i, 'Phần trăm số lần quảng cáo được hiện trên tổng số lần có thể hiện. Mất do ngân sách → thiếu tiền; mất do thứ hạng → giá thầu hoặc điểm chất lượng thấp.'],
    ['MATCH', /kiểu khớp|đối sánh/i, 'Cách Google so từ khóa với cụm khách gõ. Chính xác [ ]: đúng nghĩa; Cụm từ " ": chứa ý đó; Rộng: liên quan rộng — chỉ nên dùng với giá thầu thông minh và nhiều dữ liệu.'],
    ['GCLID', /\bgclid\b|mã click/i, 'Mã Google gắn vào đường link khi khách bấm quảng cáo (cần bật Tự động gắn thẻ). Nhờ mã này Ads Guard mới đẩy được chuyển đổi đúng click về Google Ads.'],
    ['LEARN', /giai đoạn học|đang học/i, 'Khoảng 1–2 tuần sau khi tạo hoặc sửa lớn chiến dịch, Google thử nghiệm để tìm khách phù hợp. Trong thời gian này chi phí dao động — hạn chế sửa.'],
    ['NEG', /phủ định/i, 'Từ khóa phủ định: cụm từ mà nếu khách gõ có chứa thì KHÔNG hiện quảng cáo (vd "tuyển dụng", "miễn phí") — chặn click không phải khách mua.'],
    ['CONV', /^chuyển đổi$|chuyển đổi chính/i, 'Chuyển đổi = hành động có giá trị của khách (gửi form, bấm gọi, nhắn Zalo, mua hàng). Chuyển đổi "chính" là cái Google dùng để tối ưu giá thầu — chỉ nên là khách liên hệ thật.'],
    ['FRAUD', /click ảo/i, 'Click không phải khách thật: đối thủ bấm, bot, công cụ tự động. Ads Guard chấm điểm từng lượt và chặn IP đáng ngờ.'],
  ];
  var glTip = null;
  function glShow(el) {
    if (!glTip) { glTip = doc.createElement('div'); glTip.className = 'ag-gltip'; glTip.setAttribute('role', 'tooltip'); doc.body.appendChild(glTip); }
    var it = GL.filter(function (g) { return g[0] === el.getAttribute('data-gl'); })[0]; if (!it) return;
    glTip.textContent = it[2]; glTip.style.display = 'block';
    var r = el.getBoundingClientRect(), w = Math.min(320, window.innerWidth - 24);
    glTip.style.width = w + 'px'; glTip.style.left = Math.max(12, Math.min(window.innerWidth - w - 12, r.left + r.width / 2 - w / 2)) + 'px';
    var top = r.bottom + 8; glTip.style.top = top + 'px';
    if (top + glTip.offsetHeight > window.innerHeight - 70) glTip.style.top = Math.max(8, r.top - glTip.offsetHeight - 8) + 'px';
  }
  function glHide() { if (glTip) glTip.style.display = 'none'; }
  function gloss() {
    var els = doc.querySelectorAll('th, .kpi .l, .kpi .label, .label, dt, h2, h3, .ag-glossable');
    for (var i = 0; i < els.length; i++) {
      var el = els[i]; if (el.querySelector('.ag-gl') || el.closest('.ag-side, .ag-bottom, nav, #toast')) continue;
      var tx = (el.textContent || '').trim(); if (!tx || tx.length > 70) continue;
      for (var j = 0; j < GL.length; j++) if (GL[j][1].test(tx)) {
        var q = doc.createElement('span'); q.className = 'ag-gl'; q.setAttribute('data-gl', GL[j][0]); q.setAttribute('tabindex', '0'); q.setAttribute('aria-label', 'Giải thích'); q.textContent = '?';
        el.appendChild(q); break;
      }
    }
  }
  doc.addEventListener('mouseover', function (e) { var q = e.target.closest && e.target.closest('.ag-gl'); if (q) glShow(q); });
  doc.addEventListener('mouseout', function (e) { if (e.target.closest && e.target.closest('.ag-gl')) glHide(); });
  doc.addEventListener('focusin', function (e) { if (e.target.classList && e.target.classList.contains('ag-gl')) glShow(e.target); });
  doc.addEventListener('focusout', function (e) { if (e.target.classList && e.target.classList.contains('ag-gl')) glHide(); });
  doc.addEventListener('click', function (e) { var q = e.target.closest && e.target.closest('.ag-gl'); if (q) { e.preventDefault(); e.stopPropagation(); glShow(q); } else glHide(); }, true);
  window.addEventListener('scroll', glHide, { passive: true });
  // ---------- Ô nhập chưa có nhãn → tự gắn aria-label (cho trình đọc màn hình và tự điền) ----------
  // Lấy theo thứ tự: tên cột của ô bảng, chữ ngay phía trước, tiêu đề khối gần nhất. Không đè nhãn đã có.
  function txt(el) { return el ? (el.textContent || '').replace(/\s+/g, ' ').replace(/[:：*]\s*$/, '').trim().slice(0, 60) : ''; }
  function labelOf(f) {
    var td = f.closest('td,th');
    if (td) {
      var col = td.getAttribute('data-label') || td.getAttribute('data-l');
      if (!col) { var t = td.closest('table'), hr = t && t.tHead && t.tHead.rows[0]; if (hr && hr.cells[td.cellIndex]) col = txt(hr.cells[td.cellIndex]); }
      var row = td.parentElement && td.parentElement.cells[0] !== td ? txt(td.parentElement.cells[0]) : '';
      if (col || row) return [col, row].filter(Boolean).join(' — ').slice(0, 80);
    }
    for (var p = f.previousElementSibling; p; p = p.previousElementSibling) { if (/^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(p.tagName)) break; var s1 = txt(p); if (s1) return s1; }
    var box = f.parentElement;
    for (var k = 0; box && k < 3; k++, box = box.parentElement) { var h = box.querySelector('h2,h3,h4,b,strong,legend,.label'); if (h && !h.contains(f)) { var s2 = txt(h); if (s2) return s2; } }
    return '';
  }
  function a11y() {
    doc.querySelectorAll('input:not([type=hidden]):not([aria-label]):not([aria-labelledby]), select:not([aria-label]):not([aria-labelledby]), textarea:not([aria-label]):not([aria-labelledby])').forEach(function (f) {
      if ((f.labels && f.labels.length) || f.title || f.closest('.ag-side,.ag-pal')) return;
      var l = labelOf(f) || f.placeholder; if (l) f.setAttribute('aria-label', l);
    });
  }
  function stackAll() { stackQ = null; doc.querySelectorAll('table').forEach(stack); try { gloss(); } catch (e) { /* bỏ qua */ } try { a11y(); } catch (e) { /* bỏ qua */ } }
  function queueStack() { if (!stackQ) stackQ = setTimeout(stackAll, 60); }
  new MutationObserver(function (ms) {
    for (var i = 0; i < ms.length; i++) { var t = ms[i].target; if (t.nodeType === 1 && !(t.classList && (t.classList.contains('ag-gltip') || t.classList.contains('ag-gl')))) { queueStack(); return; } }
  }).observe(doc.body, { childList: true, subtree: true });
  queueStack();

  // ---------- Tìm nhanh (Ctrl + K): trang, tab, phần trong trang, khách hàng ----------
  var TABS = {
    '/': [['flagsCard', 'IP nghi click ảo chờ duyệt', 'click ảo chặn ip'], ['ipbCard', 'IP đang chặn trên Google Ads', 'bỏ chặn ip 500'], ['wasteCard', 'Từ khóa lãng phí tiền', 'phủ định từ khóa rác cụm từ tìm kiếm negative'], ['healthCard', 'Sức khỏe website & tracking', 'web sập gclid đối chiếu']],
    '/optimize': [['quy-tac', 'Quy tắc tự động', 'đề xuất duyệt rule'], ['ngan-sach', 'Ngân sách', 'dự báo cuối tháng chi tiêu'], ['suc-khoe', 'Sức khỏe quảng cáo', 'từ chối link lỗi disapproved'], ['bien-dong', 'Bất thường & thay đổi', 'cảnh báo'], ['mau-qc', 'AI viết quảng cáo', 'tiêu đề rsa'], ['doi-thu', 'Đối thủ', 'auction insights'], ['ai', 'Trợ lý AI', 'phân tích tuần']],
    '/coach': [['', 'Trợ lý tuần', 'điểm sức khỏe việc tuần chuyên gia checklist']],
    '/campaigns': [['', 'Quản lý chiến dịch', 'tạm dừng bật ngân sách AI tối ưu']],
    '/setup': [['budget', 'Tính ngân sách & CPA tối đa', 'người mới hồ sơ'], ['tracking', 'Kiểm tra đo lường', 'gửi thử chuyển đổi'], ['build', 'Dựng từ khóa & chiến dịch', 'cấu trúc nhóm phủ định ban đầu'], ['assets', 'Tiện ích quảng cáo', 'chú thích sitelink'], ['audit', 'Soát cài đặt chiến dịch', 'mạng hiển thị hiện diện'], ['learning', 'Giai đoạn học & lộ trình giá thầu', 'learning'], ['plan', 'Lịch 30 ngày đầu', 'việc cần làm'], ['policy', 'Soát chính sách quảng cáo', 'bị từ chối']],
    '/adsplus': [['qs', 'Điểm chất lượng', 'quality score qs'], ['assets', 'Tiêu đề & mô tả', 'asset'], ['neg', 'Phủ định chung', 'danh sách phủ định'], ['ideas', 'Gợi ý từ khóa', 'keyword planner'], ['diag', 'Chẩn đoán chuyển đổi', 'theo dõi từ khóa'], ['recs', 'Gợi ý của Google', 'recommendation'], ['exp', 'Thử nghiệm chiến dịch', 'a/b experiment'], ['data', 'Khớp khách hàng', 'customer match ecl']],
    '/convert': [['sale', 'Sale & gọi khách', 'chia lead'], ['gia-tri', 'Giá trị chuyển đổi', ''], ['pheu', 'Phễu & form', 'bỏ dở form'], ['ban-do', 'Bản đồ click', 'heatmap'], ['trang-dich', 'Trang đích AI', 'landing page'], ['ab', 'A/B & tiêu đề', 'thử nghiệm'], ['nut', 'Nút liên hệ', 'zalo gọi'], ['goi', 'Theo dõi cuộc gọi', ''], ['remarketing', 'Remarketing', 'tiếp thị lại'], ['doanh-thu', 'Nhập doanh thu', 'đơn chốt']],
    '/growth': [['co-hoi', 'Cơ hội tuần này', ''], ['pheu', 'Phễu & thiết bị', ''], ['seo', 'Quảng cáo × SEO', 'search console'], ['trang-dich', 'Trang đích', ''], ['do-luong', 'Đo lường chuyển đổi', ''], ['hanh-trinh', 'Hành trình khách', 'điểm chạm'], ['da-kenh', 'Đa kênh', 'facebook zalo tiktok'], ['chat-luong', 'Chất lượng lead', '']],
    '/business': [['muc-tieu', 'Mục tiêu tháng', ''], ['loi-nhuan', 'Lợi nhuận thật', ''], ['ngan-sach', 'Chia ngân sách', ''], ['mua-vu', 'Mùa vụ', ''], ['thi-nghiem', 'Thí nghiệm', ''], ['ke-hoach', 'Kế hoạch 90 ngày', '']],
    '/kpi': [['bang', 'Bảng chỉ số', ''], ['vi-sao', 'Vì sao tăng / giảm', 'cpa tăng nguyên nhân'], ['cro', 'Nên sửa gì trước', 'tối ưu chuyển đổi cro'], ['chia', 'Theo chiến dịch / thiết bị / kênh', ''], ['muc-tieu', 'Mục tiêu & cảnh báo', ''], ['giai-thich', 'Giải thích chỉ số', '']]
  };
  function norm(x) { return String(x || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd'); }
  var idx = [], pal = null, palSel = 0, palHits = [];
  function buildIndex(me, ok, wsHrefFn, labelOf) {
    idx = [];
    var add = function (t, sub, href, k) { idx.push({ t: t, sub: sub, href: href, n: norm(t + ' ' + sub + ' ' + (k || '')) }); };
    GROUPS.concat([{ t: 'Thiết lập', items: SETUP }]).forEach(function (g) {
      g.items.forEach(function (it) {
        if (!ok(it[0])) return;
        add(it[1], g.t, wsHrefFn(it[0]), it[0] === '/' ? 'dashboard trang chủ hôm nay' : '');
        (TABS[it[0]] || []).forEach(function (tb) { add(tb[1], it[1], wsHrefFn(it[0]) + '#' + tb[0], tb[2]); });
      });
    });
    labelOf.forEach(function (it) { add(it[1], 'Agency', it[0], ''); });
    add(me.role === 'owner' ? 'Tài khoản & nhân viên' : 'Tài khoản của tôi', 'Tài khoản', '/team', 'mật khẩu đăng nhập 2 lớp phân quyền');
    (me.clients || []).forEach(function (c) { add(c.name, 'Chuyển sang khách hàng', (c.prefix || '') + '/', 'khach hang doi'); });
  }
  function search(q) {
    var toks = norm(q).split(/\s+/).filter(Boolean);
    if (!toks.length) return idx.slice(0, 8);
    return idx.filter(function (x) { return toks.every(function (t) { return x.n.indexOf(t) >= 0; }); })
      .sort(function (a, b) { var A = norm(a.t).indexOf(toks[0]), Bb = norm(b.t).indexOf(toks[0]); return (A < 0 ? 99 : A) - (Bb < 0 ? 99 : Bb); }).slice(0, 12);
  }
  function drawPal() {
    var list = pal.querySelector('ul'), q = pal.querySelector('input').value;
    palHits = search(q); palSel = Math.min(palSel, Math.max(0, palHits.length - 1));
    list.innerHTML = palHits.length ? palHits.map(function (h, i) {
      return '<li role="option" id="agP' + i + '" aria-selected="' + (i === palSel) + '" data-i="' + i + '"><b>' + e(h.t) + '</b><small>' + e(h.sub) + '</small></li>';
    }).join('') : '<li class="none">Không tìm thấy. Thử từ khác, vd. "phủ định", "click ảo", "ngân sách".</li>';
    pal.querySelector('input').setAttribute('aria-activedescendant', palHits.length ? 'agP' + palSel : '');
    var cur = list.querySelector('[aria-selected="true"]'); if (cur) cur.scrollIntoView({ block: 'nearest' });
  }
  function go(h) { if (!h) return; closePal(); location.href = h.href; if (h.href.indexOf('#') > 0 && h.href.split('#')[0] === location.pathname) reveal(); }
  function openPal() {
    if (!idx.length) return;
    if (!pal) {
      pal = doc.createElement('div'); pal.className = 'ag-pal'; pal.hidden = true;
      pal.innerHTML = '<div class="ag-pal-box" role="dialog" aria-modal="true" aria-label="Tìm nhanh"><div class="ag-pal-in">' + ico('search') +
        '<input type="search" placeholder="Tìm trang, chức năng, khách hàng…" role="combobox" aria-expanded="true" aria-controls="agPalList" autocomplete="off"><kbd>Esc</kbd></div><ul id="agPalList" role="listbox"></ul></div>';
      doc.body.appendChild(pal);
      var inp = pal.querySelector('input');
      inp.addEventListener('input', function () { palSel = 0; drawPal(); });
      inp.addEventListener('keydown', function (ev) {
        if (ev.key === 'ArrowDown') { palSel = Math.min(palSel + 1, palHits.length - 1); drawPal(); ev.preventDefault(); }
        else if (ev.key === 'ArrowUp') { palSel = Math.max(palSel - 1, 0); drawPal(); ev.preventDefault(); }
        else if (ev.key === 'Enter') { go(palHits[palSel]); ev.preventDefault(); }
        else if (ev.key === 'Escape') closePal();
      });
      pal.addEventListener('mousedown', function (ev) { if (ev.target === pal) closePal(); });
      pal.querySelector('ul').addEventListener('click', function (ev) { var li = ev.target.closest('li[data-i]'); if (li) go(palHits[+li.dataset.i]); });
    }
    pal.hidden = false; doc.body.classList.remove('ag-open');
    var inp2 = pal.querySelector('input'); inp2.value = ''; palSel = 0; drawPal(); inp2.focus();
  }
  function closePal() { if (pal) pal.hidden = true; }
  doc.addEventListener('keydown', function (ev) {
    var typing = /^(INPUT|TEXTAREA|SELECT)$/.test((ev.target.tagName || '')) || ev.target.isContentEditable;
    if ((ev.ctrlKey || ev.metaKey) && (ev.key === 'k' || ev.key === 'K')) { ev.preventDefault(); if (pal && !pal.hidden) closePal(); else openPal(); }
    else if (ev.key === '/' && !typing) { ev.preventDefault(); openPal(); }
  });

  window.UI = { icon: ico, compact: compact, search: function () { openPal(); } };

  fetch('/api/me?ws=' + encodeURIComponent(B.replace(/^\/c\//, ''))).then(function (r) { return r.ok ? r.json() : null; }).then(function (me) {
    if (!me) return;
    try { render(me); } catch (x) { if (window.console) console.error(x); }
    applyPerms(me);
  }).catch(function () {});
})();
