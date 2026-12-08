// Bộ chọn khoảng thời gian giống Google Ads: các mốc có sẵn + tùy chỉnh từ ngày – đến ngày + so sánh.
// Dùng: const rp = AGRange.mount(document.getElementById('range'), { compare: true, onChange: load }); rp.query() → "from=…&to=…&cmp=…"
(function () {
  var DAY = 86400000;
  var vnToday = function () { return new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10); };
  var add = function (d, n) { var t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
  var parts = function (d) { return d.split('-').map(Number); };
  var ymd = function (y, m, d) { return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10); };
  var dow = function (d) { return (new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7; }; // 0 = thứ Hai

  // Mỗi mốc trả về [từ, đến] theo hôm nay (giờ Việt Nam)
  var PRESETS = [
    ['today', 'Hôm nay', function (t) { return [t, t]; }],
    ['yesterday', 'Hôm qua', function (t) { return [add(t, -1), add(t, -1)]; }],
    ['last7', '7 ngày qua', function (t) { return [add(t, -7), add(t, -1)]; }],
    ['last14', '14 ngày qua', function (t) { return [add(t, -14), add(t, -1)]; }],
    ['last30', '30 ngày qua', function (t) { return [add(t, -30), add(t, -1)]; }],
    ['thisWeek', 'Tuần này (T2 – hôm nay)', function (t) { return [add(t, -dow(t)), t]; }],
    ['lastWeek', 'Tuần trước (T2 – CN)', function (t) { var s = add(t, -dow(t) - 7); return [s, add(s, 6)]; }],
    ['thisMonth', 'Tháng này', function (t) { var p = parts(t); return [ymd(p[0], p[1], 1), t]; }],
    ['lastMonth', 'Tháng trước', function (t) { var p = parts(t); return [ymd(p[0], p[1] - 1, 1), ymd(p[0], p[1], 0)]; }],
    ['last90', '90 ngày qua', function (t) { return [add(t, -90), add(t, -1)]; }],
    ['thisQuarter', 'Quý này', function (t) { var p = parts(t), q = Math.floor((p[1] - 1) / 3) * 3 + 1; return [ymd(p[0], q, 1), t]; }],
    ['lastQuarter', 'Quý trước', function (t) { var p = parts(t), q = Math.floor((p[1] - 1) / 3) * 3 + 1; return [ymd(p[0], q - 3, 1), ymd(p[0], q, 0)]; }],
    ['thisYear', 'Năm nay', function (t) { return [parts(t)[0] + '-01-01', t]; }],
    ['lastYear', 'Năm trước', function (t) { var y = parts(t)[0] - 1; return [y + '-01-01', y + '-12-31']; }],
    ['all', 'Toàn bộ (tối đa 3 năm)', function (t) { return [add(t, -1095), t]; }],
  ];
  var CMP = [['', 'Không so sánh'], ['prev', 'Kỳ trước (cùng số ngày)'], ['year', 'Cùng kỳ năm trước']];
  var fmt = function (d) { var p = parts(d); return ('0' + p[2]).slice(-2) + '/' + ('0' + p[1]).slice(-2) + '/' + p[0]; };
  var span = function (a, b) { return Math.round((Date.parse(b) - Date.parse(a)) / DAY) + 1; };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };

  var CSS = '.agr{position:relative;display:inline-block}.agr-btn{display:inline-flex;align-items:center;gap:8px;max-width:100%;text-align:left}' +
    '.agr-btn b{font-weight:600}.agr-btn small{color:var(--muted);white-space:nowrap}' +
    '.agr-pop{position:absolute;z-index:30;top:calc(100% + 6px);right:0;background:var(--card);color:var(--text);border:1px solid var(--line);border-radius:10px;' +
    'box-shadow:0 8px 28px rgba(0,0,0,.18);display:flex;width:min(560px,calc(100vw - 24px))}.agr-pop[hidden]{display:none}' +
    '.agr-list{border-right:1px solid var(--line);padding:6px 0;min-width:190px;max-height:420px;overflow:auto}' +
    '.agr-list button{display:block;width:100%;text-align:left;border:0;border-radius:0;background:none;padding:7px 14px;color:var(--text);font:inherit;cursor:pointer}' +
    '.agr-list button:hover{background:var(--soft)}.agr-list button.on{background:var(--soft);color:var(--accent);font-weight:600}' +
    '.agr-side{padding:14px;flex:1;display:flex;flex-direction:column;gap:10px;min-width:0}.agr-side label{display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--muted)}' +
    '.agr-side input,.agr-side select{width:100%;box-sizing:border-box}.agr-dates{display:grid;grid-template-columns:1fr 1fr;gap:8px}' +
    '.agr-info{font-size:13px;color:var(--muted)}.agr-act{display:flex;gap:8px;justify-content:flex-end;margin-top:auto}' +
    '@media (max-width:640px){.agr{display:block}.agr-btn{width:100%;justify-content:space-between}.agr-pop{position:fixed;left:12px;right:12px;top:auto;bottom:12px;width:auto;flex-direction:column;max-height:calc(100vh - 24px)}' +
    '.agr-list{border-right:0;border-bottom:1px solid var(--line);display:flex;flex-wrap:wrap;gap:6px;padding:10px;max-height:none}.agr-list button{width:auto;border:1px solid var(--line);border-radius:999px;padding:5px 10px;font-size:13px}}';

  function mount(el, opts) {
    opts = opts || {};
    var KEY = 'ag_range' + (opts.key ? '_' + opts.key : '');
    if (!document.getElementById('agr-css')) { var st = document.createElement('style'); st.id = 'agr-css'; st.textContent = CSS; document.head.appendChild(st); }
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { saved = null; }
    var state = { preset: opts.preset || 'last30', from: '', to: '', cmp: '' };
    // opts.once: dùng khoảng này cho lần mở này (link từ trang khác), không ghi đè lựa chọn đã lưu
    if (opts.once) state = { preset: opts.once, from: '', to: '', cmp: '' };
    else if (saved && (saved.preset || (saved.from && saved.to))) state = { preset: saved.preset || '', from: saved.from || '', to: saved.to || '', cmp: opts.compare ? (saved.cmp || '') : '' };
    function resolve(s) {
      var p = PRESETS.filter(function (x) { return x[0] === s.preset; })[0];
      if (p) { var r = p[2](vnToday()); return { from: r[0], to: r[1], label: p[1] }; }
      return { from: s.from, to: s.to, label: 'Tùy chỉnh' };
    }
    el.classList.add('agr');
    el.innerHTML = '<button type="button" class="agr-btn"></button><div class="agr-pop" hidden><div class="agr-list"></div><div class="agr-side">' +
      '<div class="agr-dates"><label>Từ ngày<input type="date" class="agr-from"></label><label>Đến ngày<input type="date" class="agr-to"></label></div>' +
      '<div class="agr-info"></div>' + (opts.compare ? '<label>So sánh với<select class="agr-cmp">' + CMP.map(function (c) { return '<option value="' + c[0] + '">' + c[1] + '</option>'; }).join('') + '</select></label>' : '') +
      '<div class="agr-act"><button type="button" class="agr-cancel">Hủy</button><button type="button" class="primary agr-ok">Áp dụng</button></div></div></div>';
    var btn = el.querySelector('.agr-btn'), pop = el.querySelector('.agr-pop'), list = el.querySelector('.agr-list');
    var fIn = el.querySelector('.agr-from'), tIn = el.querySelector('.agr-to'), info = el.querySelector('.agr-info'), cmpIn = el.querySelector('.agr-cmp');
    var draft = null;
    list.innerHTML = PRESETS.map(function (p) { return '<button type="button" data-p="' + p[0] + '">' + p[1] + '</button>'; }).join('') + '<button type="button" data-p="">Tùy chỉnh…</button>';
    function paintBtn() {
      var r = resolve(state), c = state.cmp ? CMP.filter(function (x) { return x[0] === state.cmp; })[0][1] : '';
      btn.innerHTML = '📅 <b>' + esc(r.label) + '</b> <small>' + fmt(r.from) + (r.from !== r.to ? ' – ' + fmt(r.to) : '') + (c ? ' · so với ' + esc(c.toLowerCase()) : '') + '</small> ▾';
    }
    function paintDraft() {
      var r = resolve(draft);
      [].forEach.call(list.children, function (b) { b.classList.toggle('on', b.getAttribute('data-p') === draft.preset); });
      fIn.value = r.from; tIn.value = r.to; fIn.max = tIn.max = vnToday();
      info.textContent = r.from && r.to ? span(r.from, r.to) + ' ngày (giờ Việt Nam, tính cả 2 ngày đầu cuối)' : '';
      if (cmpIn) cmpIn.value = draft.cmp;
    }
    // Đặt bảng chọn vừa màn hình: mặc định canh phải theo nút; nút nằm sát lề trái (trang chủ, iPad) thì canh trái, không để tràn ra ngoài
    function place() {
      pop.style.left = ''; pop.style.right = '';
      if (window.matchMedia && window.matchMedia('(max-width:640px)').matches) return; // điện thoại: bảng nổi ở đáy màn hình
      var r = pop.getBoundingClientRect(), vw = document.documentElement.clientWidth || window.innerWidth;
      if (r.left < 8) {
        pop.style.right = 'auto'; pop.style.left = '0px';
        r = pop.getBoundingClientRect();
        if (r.right > vw - 8) pop.style.left = Math.round(vw - 8 - r.right) + 'px';
      }
    }
    btn.onclick = function () { if (!pop.hidden) { pop.hidden = true; return; } draft = Object.assign({}, state); paintDraft(); pop.hidden = false; place(); };
    window.addEventListener('resize', function () { if (!pop.hidden) place(); });
    list.onclick = function (e) { var b = e.target.closest('button'); if (!b) return; var p = b.getAttribute('data-p'); var r = resolve(draft); draft.preset = p; if (!p) { draft.from = r.from; draft.to = r.to; } paintDraft(); };
    var onDate = function () { if (!fIn.value || !tIn.value) return; draft.preset = ''; draft.from = fIn.value <= tIn.value ? fIn.value : tIn.value; draft.to = fIn.value <= tIn.value ? tIn.value : fIn.value; paintDraft(); };
    fIn.onchange = tIn.onchange = onDate;
    if (cmpIn) cmpIn.onchange = function () { draft.cmp = cmpIn.value; };
    el.querySelector('.agr-cancel').onclick = function () { pop.hidden = true; };
    el.querySelector('.agr-ok').onclick = function () {
      var r = resolve(draft);
      if (!r.from || !r.to) return;
      if (!draft.preset) { draft.from = r.from; draft.to = r.to; }
      state = draft; pop.hidden = true; paintBtn();
      try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* trình duyệt chặn lưu */ }
      if (opts.onChange) opts.onChange(api);
    };
    document.addEventListener('click', function (e) { if (!pop.hidden && !el.contains(e.target)) pop.hidden = true; });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') pop.hidden = true; });
    var api = {
      value: function () { var r = resolve(state); return { from: r.from, to: r.to, label: r.label, days: span(r.from, r.to), cmp: state.cmp }; },
      query: function () { var r = resolve(state); return 'from=' + r.from + '&to=' + r.to + (state.cmp ? '&cmp=' + state.cmp : ''); },
      label: function () { var r = resolve(state); return r.label === 'Tùy chỉnh' ? fmt(r.from) + ' – ' + fmt(r.to) : r.label; },
    };
    paintBtn();
    return api;
  }
  window.AGRange = { mount: mount, PRESETS: PRESETS };
})();
