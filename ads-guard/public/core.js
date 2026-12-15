/* =====================================================================
   Ads Guard — JS dùng chung cho mọi trang (nạp trong <head>, trước mã của trang)
   - api(đường dẫn, body?)   gọi API: không có body → GET, có body → POST JSON.
                              Hết phiên → về trang đăng nhập rồi quay lại đúng chỗ.
   - toast(chữ, loại?)       thông báo ngắn; loại: ok | warn | bad | info, hoặc { kind, retry, ms }
   - busy(nút, hàm)          khoá nút + vòng quay khi đang chạy; lỗi → toast có nút "Thử lại"
   - UI.confirm(chữ, tuỳ chọn?) → Promise<true|false>   hộp xác nhận chung (thay confirm() của trình duyệt)
   - UI.empty({ title, text, href, cta })                trạng thái rỗng: vì sao chưa có + 1 việc làm tiếp
   - UI.kpi({ label, value, sub, delta, help })          thẻ số liệu chung
   - UI.num / UI.money / UI.pct / UI.esc                 định dạng số kiểu Việt Nam
   ===================================================================== */
(function () {
  'use strict';
  if (window.UI) return;

  // ---------- Giờ Việt Nam ở mọi trang ----------
  // Ngày giờ định dạng kiểu 'vi-VN' mà không ghi múi giờ thì luôn theo giờ Việt Nam (UTC+7), dù máy người xem đặt múi giờ khác
  // (sếp đi công tác nước ngoài vẫn thấy giờ khách gọi đúng giờ Việt Nam). Định dạng số không bị ảnh hưởng.
  const VN_TZ = 'Asia/Ho_Chi_Minh';
  for (const fn of ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString']) {
    const orig = Date.prototype[fn];
    Date.prototype[fn] = function (loc, opt) {
      if ((loc === undefined || String(loc).startsWith('vi')) && !(opt && opt.timeZone)) return orig.call(this, loc || 'vi-VN', { ...(opt || {}), timeZone: VN_TZ });
      return orig.call(this, loc, opt);
    };
  }

  // ---------- Danh sách dài: hiện N dòng đầu + "Xem thêm" ----------
  // Gắn data-more="10" vào khung chứa (tbody, div danh sách). Danh sách vẽ lại bao nhiêu lần cũng tự thu gọn lại.
  // Không thu gọn khi người dùng đang lọc / tìm kiếm ít dòng hơn N.
  function collapse(box) {
    const n = Number(box.dataset.more) || 10;
    const rows = [...box.children].filter((c) => !c.classList.contains('ui-more'));
    const old = box.querySelector(':scope > .ui-more'); if (old) old.remove();
    if (box.dataset.moreOpen === '1' || rows.length <= n + 2) { rows.forEach((r) => r.classList.remove('ui-more-hid')); return; }
    rows.forEach((r, i) => r.classList.toggle('ui-more-hid', i >= n));
    const tr = box.tagName === 'TBODY';
    const more = document.createElement(tr ? 'tr' : 'div'); more.className = 'ui-more';
    const label = `Xem thêm ${rows.length - n} dòng`;
    more.innerHTML = tr ? `<td colspan="99"><button type="button">${label}</button></td>` : `<button type="button">${label}</button>`;
    more.querySelector('button').onclick = () => { box.dataset.moreOpen = '1'; collapse(box); };
    box.appendChild(more);
  }
  const moreObs = new MutationObserver((list) => {
    const boxes = new Set();
    for (const m of list) { const b = m.target.closest && m.target.closest('[data-more]'); if (b) boxes.add(b); m.addedNodes.forEach((n) => { if (n.querySelectorAll) n.querySelectorAll('[data-more]').forEach((x) => boxes.add(x)); }); }
    moreObs.disconnect();
    boxes.forEach(collapse);
    moreObs.observe(document.documentElement, { childList: true, subtree: true });
  });
  document.addEventListener('DOMContentLoaded', () => { document.querySelectorAll('[data-more]').forEach(collapse); moreObs.observe(document.documentElement, { childList: true, subtree: true }); });
  const nf = new Intl.NumberFormat('vi-VN');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (v, d = 0) => (v == null || !isFinite(v) ? '–' : d ? new Intl.NumberFormat('vi-VN', { maximumFractionDigits: d }).format(v) : nf.format(Math.round(v)));
  const money = (v) => (v == null || !isFinite(v) ? '–' : nf.format(Math.round(v)) + ' ₫');
  const pct = (x, d = 0) => (x == null || !isFinite(x) ? '–' : (d ? (x * 100).toFixed(d).replace('.', ',') : Math.round(x * 100)) + '%');

  // ---------- Gọi API ----------
  async function api(path, body) {
    const r = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && (!j.code || j.code === 'LOGIN')) {
      location.href = '/login?next=' + encodeURIComponent(location.pathname + location.search + location.hash);
      throw Object.assign(new Error('login'), { status: 401 });
    }
    if (!r.ok) {
      const msg = r.status === 403 ? (j.error || 'Tài khoản của bạn không có quyền làm việc này') : (j.error || j.message || (r.status === 401 ? 'Cần đăng nhập Google lại' : 'Lỗi ' + r.status));
      throw Object.assign(new Error(msg), j, { message: msg, status: r.status });
    }
    return j;
  }

  // ---------- Thông báo ----------
  function toast(msg, opt) {
    opt = typeof opt === 'string' ? { kind: opt } : opt || {};
    let t = document.getElementById('toast');
    if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
    const text = String(msg ?? '');
    t.className = opt.kind ? 'is-' + opt.kind : '';
    t.setAttribute('role', opt.kind === 'bad' ? 'alert' : 'status');
    t.textContent = text;
    if (opt.retry) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'ui-toast-act'; b.textContent = 'Thử lại';
      b.addEventListener('click', () => { t.style.display = 'none'; opt.retry(); });
      t.appendChild(b);
    }
    t.style.display = 'block';
    clearTimeout(t._h);
    // Đọc kịp: tối thiểu 4 giây, dài thì lâu hơn (tối đa 10 giây); có nút "Thử lại" thì giữ thêm 4 giây
    const ms = opt.ms || Math.min(10000, Math.max(4000, text.length * 70)) + (opt.retry ? 4000 : 0);
    t._h = setTimeout(() => { t.style.display = 'none'; }, ms);
  }

  // ---------- Sự kiện dùng app ẩn danh (kế hoạch UX mục 9) ----------
  // Chỉ ghi khi đã đăng nhập (nav.js đặt window.AG). Gom 2 giây rồi gửi 1 lần; lưu trong dự án, không gửi ra ngoài.
  let evQ = [], evT = 0;
  const sid = (() => { try { let v = sessionStorage.getItem('agSid'); if (!v) { v = Math.random().toString(36).slice(2, 10); sessionStorage.setItem('agSid', v); } return v; } catch { return ''; } })();
  const label = (el) => (el && (el.getAttribute('aria-label') || el.textContent) || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  function flushEv() {
    evT = 0; if (!evQ.length || !window.AG) { evQ = []; return; }
    const body = JSON.stringify({ e: evQ.splice(0, 20) });
    try { navigator.sendBeacon((window.BASE || '') + '/api/ui/ev', new Blob([body], { type: 'application/json' })); } catch { /* bỏ qua */ }
  }
  function track(k, o = {}) {
    evQ.push({ k, p: location.pathname, t: o.t ?? (location.hash.slice(1) || undefined), a: o.a, n: o.n, s: sid });
    if (!evT) evT = setTimeout(flushEv, 2000);
  }
  window.addEventListener('pagehide', flushEv);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushEv(); });
  window.addEventListener('load', () => track('view'));
  window.addEventListener('hashchange', () => track('view'));
  window.addEventListener('error', (e) => track('err', { a: e.message || 'Lỗi' }));
  window.addEventListener('unhandledrejection', (e) => { const m = e.reason && e.reason.message; if (m !== 'login') track('err', { a: m || String(e.reason || 'Lỗi') }); });

  // ---------- Nút đang chạy ----------
  // btn.dataset.done = '1' trong fn → nút giữ trạng thái khoá sau khi xong (vd "✓ Đã giao"), tránh bấm trùng
  async function busy(btn, fn) {
    if (btn) track('act', { a: label(btn) });
    if (btn) { btn.disabled = true; btn.classList.add('is-busy'); btn.setAttribute('aria-busy', 'true'); }
    try { return await fn(); }
    catch (e) { if (e && e.message !== 'login') toast(e.message || String(e), { kind: 'bad', retry: () => busy(btn && btn.isConnected ? btn : null, fn) }); }
    finally { if (btn) { btn.disabled = !!btn.dataset.done; btn.classList.remove('is-busy'); btn.removeAttribute('aria-busy'); } }
  }

  // ---------- Hộp xác nhận ----------
  // Câu đầu (tới dấu ? hoặc xuống dòng) là tiêu đề, phần sau là giải thích. Dòng bắt đầu bằng "• " thành danh sách.
  // Tự nhận biết: thay đổi trên Google Ads, có hoàn tác được không, việc nguy hiểm (nút đỏ) và chữ trên nút.
  const VERB = /^(bỏ chặn|áp dụng|kết thúc|lưu trữ|khôi phục|đánh dấu rác|xo[aá] hẳn|xóa hẳn|ngắt kết nối|đổi kho[aá]|đổi link|xo[aá]|xóa|ngắt|kho[aá]|đổi|tạo|chặn|thêm|bật|tắt|đẩy|gỡ|sửa|đặt|bỏ)/i;
  const DANGER = /^(xo[aá]|xóa|ngắt|kho[aá]|bỏ|tắt|đổi kho[aá]|đổi link|khôi phục|lưu trữ|kết thúc|đánh dấu rác)/i;
  const NO_UNDO = /vĩnh viễn|xo[aá] hẳn|xóa hẳn|sẽ mất|ngừng hoạt động|không dùng được nữa|không mở được nữa|ngừng nhận|bị xóa|bị xoá/i;
  const UNDO = /khôi phục được|có thể khôi phục|hoàn tác|tạm dừng|bật lại|vẫn giữ/i;
  function split(msg) {
    const s = String(msg ?? '').trim();
    const m = s.match(/^([^\n?]{1,160}\?)\s*([\s\S]*)$/) || s.match(/^([^\n]{1,160})\n+([\s\S]*)$/);
    return m ? { title: m[1].trim(), body: m[2].trim() } : { title: s, body: '' };
  }
  function bodyHtml(body) {
    if (!body) return '';
    return body.split(/\n{2,}/).map((p) => {
      const lines = p.split('\n');
      if (lines.every((l) => /^\s*•\s/.test(l))) return '<ul>' + lines.map((l) => `<li>${esc(l.replace(/^\s*•\s/, ''))}</li>`).join('') + '</ul>';
      return `<p>${lines.map(esc).join('<br>')}</p>`;
    }).join('');
  }
  let open = null;
  function confirmBox(msg, opt = {}) {
    if (open) open(false);
    const { title, body } = opt.title ? { title: opt.title, body: String(msg ?? '') } : split(msg);
    const all = title + ' ' + body;
    const danger = opt.danger ?? DANGER.test(title);
    const ads = opt.ads ?? /google ads/i.test(all);
    const undo = opt.undo ?? (UNDO.test(all) ? true : NO_UNDO.test(all) ? false : null);
    const v = title.match(VERB);
    const ok = opt.ok || (v ? v[1].charAt(0).toUpperCase() + v[1].slice(1).toLowerCase() : 'Đồng ý');
    const chips = [ads ? '<span class="ui-chip is-ads">Thay đổi trên Google Ads</span>' : '',
      undo === true ? '<span class="ui-chip is-ok">Hoàn tác được</span>' : undo === false ? '<span class="ui-chip is-bad">Không hoàn tác được</span>' : ''].join('');
    const wrap = document.createElement('div');
    wrap.className = 'ui-dlg';
    wrap.innerHTML = `<div class="ui-dlg-box" role="alertdialog" aria-modal="true" aria-labelledby="uiDlgT" aria-describedby="uiDlgB">
      <h3 id="uiDlgT">${esc(title)}</h3>${chips ? `<div class="ui-chips">${chips}</div>` : ''}<div id="uiDlgB" class="ui-dlg-body">${bodyHtml(body)}</div>
      <div class="ui-dlg-act"><button type="button" data-v="0">${esc(opt.cancel || 'Huỷ')}</button><button type="button" data-v="1" class="${danger ? 'danger' : 'primary'}">${esc(ok)}</button></div></div>`;
    const prev = document.activeElement;
    document.body.appendChild(wrap);
    return new Promise((resolve) => {
      const done = (v) => { if (!wrap.isConnected) return; open = null; wrap.remove(); document.removeEventListener('keydown', key, true); try { prev && prev.focus && prev.focus(); } catch { /* bỏ qua */ } resolve(v); };
      const btns = [...wrap.querySelectorAll('.ui-dlg-act button')];
      const key = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); done(false); }
        else if (e.key === 'Tab') { const i = btns.indexOf(document.activeElement); e.preventDefault(); btns[(i + (e.shiftKey ? btns.length - 1 : 1)) % btns.length].focus(); }
      };
      open = done;
      wrap.addEventListener('click', (e) => { const b = e.target.closest('button[data-v]'); if (b && b.dataset.v === '1') track('act', { a: ok }); if (b) done(b.dataset.v === '1'); else if (e.target === wrap) done(false); });
      document.addEventListener('keydown', key, true);
      // Việc nguy hiểm: con trỏ đứng ở nút Huỷ để Enter không lỡ tay đồng ý
      btns[danger ? 0 : 1].focus();
    });
  }

  // ---------- Trạng thái rỗng & thẻ số ----------
  function empty({ title = 'Chưa có dữ liệu', text = '', href = '', cta = '', icon = '' } = {}) {
    return `<div class="ui-empty">${icon ? `<div class="ui-empty-ico" aria-hidden="true">${esc(icon)}</div>` : ''}<b>${esc(title)}</b>${text ? `<p>${esc(text)}</p>` : ''}${href && cta ? `<a class="btn primary sm" href="${esc(href)}">${esc(cta)}</a>` : ''}</div>`;
  }
  // delta: { cur, prev, lowerBetter } → ▲▼ có màu đúng chiều tốt / xấu
  function trend(d) {
    if (!d || d.cur == null || !d.prev) return '';
    const r = (d.cur - d.prev) / d.prev;
    if (Math.abs(r) < 0.005) return '<span class="ui-kpi-d">=</span>';
    const good = d.lowerBetter ? r < 0 : r > 0;
    return `<span class="ui-kpi-d ${good ? 'is-up' : 'is-down'}">${r > 0 ? '▲' : '▼'} ${Math.abs(Math.round(r * 100))}%</span>`;
  }
  function kpi({ label, value, sub = '', delta = null, help = '', tone = '' }) {
    return `<div class="ui-kpi${tone ? ' is-' + esc(tone) : ''}"><div class="ui-kpi-l">${esc(label)}${help ? ` <span class="ui-help" title="${esc(help)}" aria-label="${esc(help)}">?</span>` : ''}</div>`
      + `<div class="ui-kpi-v">${value}</div><div class="ui-kpi-s">${trend(delta)}${sub ? ` <span>${sub}</span>` : ''}</div></div>`;
  }

  // ---------- Bảng cuộn ngang dùng được bằng bàn phím (WCAG: vùng cuộn phải nhận focus) ----------
  let scanQ = 0;
  function scanScroll() {
    scanQ = 0;
    document.querySelectorAll('.tbl, .p-part .tbl').forEach((el) => {
      const scroll = el.scrollWidth > el.clientWidth + 1;
      if (scroll && !el.hasAttribute('tabindex')) {
        el.tabIndex = 0; el.dataset.uiScroll = '1'; el.setAttribute('role', 'region');
        const h = el.closest('section, .card, details')?.querySelector('h2, h3, summary');
        el.setAttribute('aria-label', (h ? h.textContent.trim().slice(0, 60) + ' — ' : '') + 'bảng cuộn ngang');
      } else if (!scroll && el.dataset.uiScroll) { el.removeAttribute('tabindex'); el.removeAttribute('role'); el.removeAttribute('aria-label'); delete el.dataset.uiScroll; }
    });
  }
  // ---------- Tài khoản chỉ xem (kế hoạch UX mục 7): ẩn hẳn nút thay đổi thay vì để bấm rồi báo "không có quyền" ----------
  // Trang có thể đánh dấu rõ: data-edit (luôn ẩn khi chỉ xem) / data-view (luôn giữ). Còn lại đoán theo chữ trên nút.
  const EDIT = /^(lưu|áp dụng|bỏ qua|bỏ chặn|phủ định|hoãn|giao việc|tạo|đã làm|xong|kiểm tra ngay|chấm điểm|gửi|soạn|khôi phục|bắt đầu chạy thử|chạy thử|quét lại|mô phỏng|xo[aá]|xóa|chặn|duyệt|thêm|bật|tắt|sửa|đẩy|đổi|ghi|nhập|kết nối|ngắt|đánh dấu|chia|hoàn tác|dừng|tạm dừng|đồng bộ)/i;
  const KEEP = '.ag-side, .ag-top, .ag-mtop, .ag-bottom, .ag-sub, .ag-pal, .ag-desc, .ag-note, .tabs, [role=tablist], .steps-bar, .seg, .ui-dlg, #toast, a, [data-f], [data-view]';
  let ro = false;
  function scanRo() {
    if (!ro) return;
    document.querySelectorAll('button:not([data-ro]), input[type=submit]:not([data-ro]), [data-edit]:not([data-ro])').forEach((b) => {
      if (!b.hasAttribute('data-edit') && b.closest(KEEP)) return;
      const t = (b.textContent || b.value || '').replace(/^[^\p{L}]+/u, '').trim();
      if (!b.hasAttribute('data-edit') && !EDIT.test(t)) return;
      b.dataset.ro = '1'; b.hidden = true;
      // Nút Lưu ẩn → khoá luôn các ô nhập cùng khung, để không gõ được mà không lưu được
      if (/^lưu/i.test(t)) b.closest('form, .card, section, details')?.querySelectorAll('input:not([type=search]), select, textarea').forEach((i) => { if (!i.closest(KEEP)) i.disabled = true; });
    });
  }
  function readOnly() {
    if (ro) return; ro = true;
    document.documentElement.classList.add('ag-ro');
    scanRo();
  }
  // ---------- Tab dài trên điện thoại → ô chọn (kế hoạch UX mục 8) ----------
  // Thanh .tabs từ 4 nút trở lên có thêm 1 ô chọn; CSS chỉ hiện ô chọn ở màn hình hẹp. Chọn = bấm đúng nút tab đó.
  function scanTabs() {
    document.querySelectorAll('.tabs').forEach((bar) => {
      const btns = [...bar.querySelectorAll('button')].filter((b) => !b.hidden && b.style.display !== 'none');
      let sel = bar.previousElementSibling && bar.previousElementSibling.classList.contains('ui-tabsel') ? bar.previousElementSibling : null;
      if (btns.length < 4) { if (sel) { sel.remove(); bar.classList.remove('has-sel'); } return; }
      const label = (b) => b.textContent.replace(/\s+/g, ' ').trim();
      const sig = btns.map(label).join('|');
      if (!sel) {
        sel = document.createElement('select'); sel.className = 'ui-tabsel';
        sel.setAttribute('aria-label', bar.getAttribute('aria-label') || 'Chọn mục trong trang');
        sel.addEventListener('change', () => { const b = sel._btns[sel.selectedIndex]; if (b) b.click(); });
        bar.before(sel); bar.classList.add('has-sel');
      }
      if (sel._sig !== sig) { sel._sig = sig; sel._btns = btns; sel.innerHTML = btns.map((b) => `<option>${esc(label(b))}</option>`).join(''); }
      const on = btns.findIndex((b) => b.classList.contains('active') || b.getAttribute('aria-selected') === 'true' || b.getAttribute('aria-pressed') === 'true');
      if (on >= 0 && sel.selectedIndex !== on) sel.selectedIndex = on;
    });
  }
  const queueScan = () => { if (!scanQ) scanQ = requestAnimationFrame(() => { scanScroll(); scanRo(); scanTabs(); }); };
  document.addEventListener('DOMContentLoaded', () => {
    queueScan();
    new MutationObserver(queueScan).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'aria-selected', 'hidden'] });
    window.addEventListener('resize', queueScan);
  });

  // ---------- Biểu đồ trên điện thoại: 1 chỉ số + nút chuyển (kế hoạch UX mục 8) ----------
  // Plugin Chart.js chung: màn hình ≤ 560px, biểu đồ đường / cột có từ 2 chuỗi số → chỉ hiện 1 chuỗi, bỏ chú giải, thêm hàng nút chọn.
  const phone = () => window.matchMedia && window.matchMedia('(max-width: 560px)').matches;
  const ONE = {
    id: 'agOneMetric',
    afterInit(chart) {
      const type = chart.config.type, ds = chart.data.datasets || [];
      if (!phone() || ds.length < 2 || /pie|doughnut|polar|radar/.test(type || '')) return;
      let cur = Math.max(0, ds.findIndex((d) => !d.hidden));
      const show = (i) => { cur = i; ds.forEach((_, k) => chart.setDatasetVisibility(k, k === i)); chart.update('none');
        sw.querySelectorAll('button').forEach((b, k) => b.setAttribute('aria-pressed', String(k === i))); };
      const sw = document.createElement('div'); sw.className = 'ui-chartsw'; sw.setAttribute('role', 'group'); sw.setAttribute('aria-label', 'Chọn chỉ số trên biểu đồ');
      sw.innerHTML = ds.map((d, i) => `<button type="button" data-view aria-pressed="false">${esc(d.label || 'Chuỗi ' + (i + 1))}</button>`).join('');
      sw.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) show([...sw.children].indexOf(b)); });
      const cv = chart.canvas, box = cv.parentElement && cv.parentElement.children.length === 1 && cv.parentElement !== document.body ? cv.parentElement : cv;
      box.before(sw); chart.$agSw = sw;
      if (chart.options.plugins && chart.options.plugins.legend) chart.options.plugins.legend.display = false;
      // Lần đầu: đặt cờ ẩn trước khi Chart.js vẽ (afterInit chạy trước lần update đầu tiên)
      ds.forEach((d, k) => { d.hidden = k !== cur; });
      sw.querySelectorAll('button').forEach((b, k) => b.setAttribute('aria-pressed', String(k === cur)));
    },
    afterDestroy(chart) { if (chart.$agSw) { chart.$agSw.remove(); chart.$agSw = null; } },
  };
  const hookChart = (C) => { try { C.register(ONE); } catch { /* bản Chart.js lạ: bỏ qua */ } };
  if (window.Chart) hookChart(window.Chart);
  else {
    let C;
    try { Object.defineProperty(window, 'Chart', { configurable: true, get: () => C, set: (v) => { C = v; Object.defineProperty(window, 'Chart', { value: v, writable: true, configurable: true }); hookChart(v); } }); } catch { /* bỏ qua */ }
  }

  // ---------- ⚡ Sửa bằng 1 nút (F3.1): xem trước có ô chọn → áp dụng; dùng ở Việc cần làm, Quản lý chiến dịch ----------
  const UNDO_CHIP = { yes: '<span class="ui-chip is-ok">Hoàn tác được</span>', partial: '<span class="ui-chip">Hoàn tác được một phần</span>', no: '' };
  function fixDialog(P) {
    const wrap = document.createElement('div'); wrap.className = 'ui-dlg';
    const rows = P.items.map((it, i) => `<label class="fx-row"><input type="checkbox" checked data-id="${esc(it.id)}"><span><span class="t">${esc(it.text)}</span>${it.sub ? `<span class="s"><br>${esc(it.sub)}</span>` : ''}</span></label>`).join('');
    wrap.innerHTML = `<div class="ui-dlg-box fx" role="dialog" aria-modal="true" aria-labelledby="fxT"><h3 id="fxT">⚡ ${esc(P.label)}</h3>
      <div class="ui-chips">${P.key === 'conv_upload' ? '' : '<span class="ui-chip is-ads">Thay đổi trên Google Ads</span>'}${UNDO_CHIP[P.undo] || ''}</div>
      ${P.blocked ? `<p>${esc(P.blocked)}</p>` : `<p class="small">${esc(P.intro || '')}</p>${P.impact ? `<p class="small fx-impact"><b>Tác động dự kiến:</b> ${esc(P.impact)}</p>` : ''}
      ${P.items.length ? `<div class="fx-all"><label><input type="checkbox" id="fxAll" checked> Chọn tất cả (${P.items.length})</label><span class="muted" id="fxN"></span></div><div class="fx-list">${rows}</div>` : '<p class="muted">Không còn gì cần sửa.</p>'}
      ${P.undoNote ? `<p class="small muted">${esc(P.undoNote)}</p>` : ''}`}
      <div class="ui-dlg-act"><button type="button" data-v="0">Huỷ</button>${!P.blocked && P.items.length ? '<button type="button" data-v="1" class="primary" id="fxGo">Áp dụng</button>' : ''}</div></div>`;
    document.body.appendChild(wrap);
    const boxes = () => [...wrap.querySelectorAll('.fx-list input')];
    const count = () => { const n = boxes().filter((b) => b.checked).length; const go = wrap.querySelector('#fxGo'); if (go) { go.disabled = !n; go.textContent = `Áp dụng${P.items.length > 1 ? ` (${n})` : ''}`; } };
    count();
    return new Promise((resolve) => {
      const done = (v) => { wrap.remove(); document.removeEventListener('keydown', key, true); resolve(v); };
      const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); done(null); } };
      document.addEventListener('keydown', key, true);
      wrap.addEventListener('change', (e) => { if (e.target.id === 'fxAll') boxes().forEach((b) => { b.checked = e.target.checked; }); count(); });
      wrap.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-v]');
        if (b) done(b.dataset.v === '1' ? boxes().filter((x) => x.checked).map((x) => x.dataset.id) : null);
        else if (e.target === wrap) done(null);
      });
      (wrap.querySelector('#fxGo') || wrap.querySelector('[data-v="0"]')).focus();
    });
  }
  // opt.only: chỉ xem / áp dụng các dòng có id trong danh sách (ví dụ: mẫu thua của 1 nhóm quảng cáo)
  async function runFix(key, opt) {
    const P = await api('/api/fix/preview?key=' + encodeURIComponent(key));
    const all = P.items.length;
    if (opt && opt.only) { const only = new Set(opt.only.map(String)); P.items = P.items.filter((x) => only.has(String(x.id))); }
    const ids = await fixDialog(P);
    if (!ids) return false;
    const r = await api('/api/fix/apply', { key, ids: ids.length === all ? null : ids });
    toast(r.message || 'Đã áp dụng', { kind: r.ok ? 'ok' : 'bad' });
    return true;
  }
  window.UI = { api, toast, busy, confirm: confirmBox, track, readOnly, empty, kpi, trend, num, money, pct, esc, nf, fixDialog, runFix };
  // Tên ngắn cho mã của từng trang (trang nào tự khai báo lại thì bản của trang được dùng)
  window.api = api; window.toast = toast; window.busy = busy;
})();
