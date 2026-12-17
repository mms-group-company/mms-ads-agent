/* Phần giao diện dùng chung giữa nhiều trang (giai đoạn 4: mỗi việc một chỗ chính).
   Mỗi phần đăng ký AGParts.def(tên, { html, init(root, ctx), load(root, ctx) }) trong file riêng ở /parts/.
   Trang gắn bằng AGParts.mount(tên, phầnTử, { q: () => 'from=…&to=…' }) → trả về { load() }.
   Mọi truy vấn DOM đều trong root của phần nên không đụng mã của trang. */
(function () {
  'use strict';
  if (window.AGParts) return;
  const nf = new Intl.NumberFormat('vi-VN');
  const H = {
    nf,
    num: (v) => (v == null ? '–' : nf.format(Math.round(v))),
    money: (v) => (v == null ? '–' : nf.format(Math.round(v || 0)) + ' ₫'),
    pct: (x) => (x === null || x === undefined || !isFinite(x) ? '–' : Math.round(x * 100) + '%'),
    esc: (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    secs: (s) => (s == null ? '–' : s >= 60 ? Math.floor(s / 60) + ' phút ' + Math.round(s % 60) + 's' : Math.round(s) + 's'),
    when: (ms) => { if (!ms) return '–'; const d = new Date(ms + 7 * 3600e3), p = (x) => String(x).padStart(2, '0'); return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`; }, // giờ VN
    delta(cur, prev, lowerBetter) {
      if (cur == null || !prev) return '';
      const d = (cur - prev) / prev; if (Math.abs(d) < 0.005) return '<span class="muted">=</span>';
      const good = lowerBetter ? d < 0 : d > 0;
      return `<span class="${good ? 'p-up' : 'p-down'}">${d > 0 ? '▲' : '▼'} ${Math.abs(Math.round(d * 100))}%</span>`;
    },
    lv: (items) => (items || []).map((n) => `<div class="p-lvl ${H.esc(n.level)}">${H.esc(n.text)}</div>`).join(''),
    base: () => window.BASE || '',
    toast(m) {
      let t = document.getElementById('toast');
      if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
      t.textContent = m; t.style.display = 'block'; clearTimeout(t._h); t._h = setTimeout(() => { t.style.display = 'none'; }, 5000);
    },
    async api(path, body) {
      const r = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      if (r.status === 401) { location.href = '/login?next=' + encodeURIComponent(location.pathname + location.hash); throw new Error('login'); }
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { const e = new Error(r.status === 403 ? 'Tài khoản của bạn không có quyền làm việc này' : (j.error || j.message || 'Lỗi ' + r.status)); e.status = r.status; throw e; }
      return j;
    },
    async busy(btn, fn) { btn.disabled = true; try { await fn(); } catch (e) { if (e.message !== 'login') H.toast(e.message); } finally { btn.disabled = !!btn.dataset.done; } }, // data-done: việc đã xong → giữ nút khoá
    // Ghi chú "chưa kết nối" chung cho các phần dùng Search Console / GA4 / Google Ads
    sources(root, s) {
      const el = root.querySelector('.p-src'); if (!el || !s) return;
      const miss = [];
      if (s.gsc === false) miss.push('<b>Google Search Console</b>');
      if (s.ga4 === false) miss.push('<b>Google Analytics 4</b>');
      if (s.ads === false) miss.push('<b>Google Ads</b>');
      el.innerHTML = miss.length ? `<div class="note small mb-3">Chưa kết nối: ${miss.join(', ')}. Vào <a href="${H.base()}/start">Kết nối</a> — phần còn lại vẫn chạy bằng dữ liệu website.</div>` : '';
    },
  };

  // Kiểu riêng của các phần (tiền tố p- để không trùng kiểu của trang)
  const css = `
  .p-part{min-width:0}.p-part .tbl{overflow-x:auto}.p-part td.wrap{overflow-wrap:anywhere;min-width:140px}.p-part .tbl td.small{min-width:200px}
  .p-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:10px 0}
  .p-kpi{background:var(--soft,#f1f4f8);border-radius:8px;padding:10px 12px;min-width:0}.p-kpi .l{color:var(--muted);font-size:12px}.p-kpi .v{font-size:18px;font-weight:650;overflow-wrap:anywhere}
  .p-lvl{padding:9px 12px;border-radius:8px;margin-bottom:6px;font-size:13px}
  .p-lvl.bad{background:var(--red-bg);color:var(--red)}.p-lvl.warn{background:var(--amber-bg);color:var(--amber)}.p-lvl.ok{background:var(--green-bg);color:var(--green)}.p-lvl.info{background:var(--blue-bg);color:var(--blue)}
  .p-fun{display:grid;gap:8px}.p-fstep{display:grid;grid-template-columns:130px minmax(0,1fr) 150px;gap:10px;align-items:center}
  .p-fbar{background:var(--soft,#f1f4f8);border-radius:6px;height:30px;position:relative;overflow:hidden}
  .p-fbar i{position:absolute;left:0;top:0;bottom:0;background:var(--accent);opacity:.85;border-radius:6px}
  .p-fbar b{position:relative;padding:0 8px;line-height:30px;font-size:13px;white-space:nowrap}
  .p-fside{font-size:12px;color:var(--muted);text-align:right}
  .p-up{color:var(--green)}.p-down{color:var(--red)}
  .p-grid2{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px}
  .p-ed{display:grid;gap:6px;grid-template-columns:minmax(0,1fr);min-width:0}.p-ed>*{min-width:0}
  .p-rules{display:grid;gap:12px}.p-rule{border:1px solid var(--line);border-radius:8px;padding:12px}
  .p-rule label{display:inline-flex;gap:6px;align-items:center;margin:4px 14px 4px 0;flex-wrap:wrap;max-width:100%}
  .p-part h2+.p-sub{margin-top:-4px}
  @media (max-width:800px){.p-grid2{grid-template-columns:minmax(0,1fr)}}
  @media (max-width:640px){.p-fstep{grid-template-columns:minmax(0,1fr);gap:4px}.p-fside{text-align:left}}`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  const DEFS = {};
  window.AGParts = {
    H,
    def(name, d) { DEFS[name] = d; },
    // Gắn phần vào el. ctx.q: hàm trả chuỗi khoảng thời gian. Trả về { load } (tự bắt lỗi, hiện toast).
    mount(name, el, ctx = {}) {
      const d = DEFS[name]; if (!d || !el) return { load: async () => {} };
      el.classList.add('p-part'); el.innerHTML = d.html;
      const c = { q: () => '', ...ctx };
      const st = {};
      d.init?.(el, c, st);
      let pending = null;
      return {
        load() {
          if (pending) return pending;
          pending = Promise.resolve(d.load(el, c, st)).catch((e) => { if (e.message !== 'login') { if (c.onError) c.onError(e); else H.toast(e.message); } }).finally(() => { pending = null; });
          return pending;
        },
      };
    },
  };
})();
