/* 🔎 SEO mở rộng → trang SEO: Tổng quan, Nhiều trang tranh từ khóa (tab Từ khóa), Trang & nội dung, Kế hoạch nội dung,
   Kỹ thuật & index, Đối thủ & AI, Địa phương (Google Business Profile).
   API: GET /api/growth/seo/{overview|cannibal|pages|content|tech|rivals|local}, POST /api/growth/seo/… */
(function () {
  'use strict';
  const P = window.AGParts, { esc, api, busy, toast, num, money, delta } = P.H;
  const B = () => P.H.base() + '/api/growth/';
  const post = (p, body) => api(B() + p, body || {});
  const pct1 = (x) => (x == null || !isFinite(x) ? '–' : (Math.round(x * 1000) / 10).toLocaleString('vi-VN') + '%');
  const pos = (x) => (x == null ? '–' : Number(x).toLocaleString('vi-VN'));
  const path = (u) => { try { const x = new URL(u); return (x.pathname + x.search) || '/'; } catch { return String(u || ''); } };
  const link = (u, t) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(t || path(u))}</a>`;
  const when = P.H.when;
  const k = (l, v, s) => `<div class="p-kpi"><div class="l">${l}</div><div class="v">${v}</div><div class="small">${s || ''}</div></div>`;
  const empty = (t) => `<div class="empty muted small">${t}</div>`;
  const copyBtn = (text) => `<button class="sm" data-copy="${esc(text)}" title="Sao chép">Sao chép</button>`;
  const spark = (vals, label) => {
    const v = vals.filter((x) => x != null); if (v.length < 2) return '';
    const W = 600, H = 80, max = Math.max(...v, 1);
    const pts = vals.map((x, i) => `${Math.round(i / (vals.length - 1) * W)},${Math.round(H - 4 - (x || 0) / max * (H - 8))}`).join(' ');
    return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="width:100%;height:80px" role="img" aria-label="${esc(label)}"><polyline fill="none" stroke="var(--accent)" stroke-width="2" vector-effect="non-scaling-stroke" points="${pts}"/></svg>`;
  };
  const css = `.sp-card{border:1px solid var(--line);border-radius:8px;padding:10px 12px;margin:8px 0;min-width:0}.sp-card h3{margin:0 0 4px;font-size:14px}
    .sp-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px}.sp-sug{display:flex;gap:8px;align-items:flex-start;padding:6px 0;border-top:1px dashed var(--line)}
    .sp-sug .x{flex:1;min-width:0;overflow-wrap:anywhere}.sp-sug input[type=radio]{margin-top:4px}.sp-len{font-size:11px;color:var(--muted)}.sp-len.bad{color:var(--red)}
    .sp-week{border-left:3px solid var(--accent);padding-left:10px;margin:10px 0}.sp-bars{display:flex;gap:2px;align-items:flex-end;height:60px}.sp-bars i{flex:1;background:var(--accent);opacity:.8;border-radius:2px 2px 0 0;min-height:1px}
    .sp-todo{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px}.sp-todo a{display:block;border:1px solid var(--line);border-radius:8px;padding:8px 10px;text-decoration:none;color:var(--text)}
    .sp-todo a b{font-size:18px;display:block}.sp-todo a:hover{border-color:var(--accent)}.sp-outline li{margin:3px 0}.sp-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
    details.sp-set{border:1px solid var(--line);border-radius:8px;padding:8px 12px;margin:8px 0}details.sp-set summary{cursor:pointer;font-weight:600}
    .sp-stars{color:#b26a00;letter-spacing:1px}a.sp-btn{display:inline-block;padding:3px 9px;border-radius:6px;background:var(--accent);color:#fff;text-decoration:none;font-size:13px}.sp-rev{border-top:1px solid var(--line);padding:8px 0}.sp-rev textarea{width:100%;min-height:60px;margin-top:4px}`;
  const st0 = document.createElement('style'); st0.textContent = css; document.head.appendChild(st0);
  // Nút sao chép dùng chung
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-copy]'); if (!b) return; navigator.clipboard?.writeText(b.dataset.copy).then(() => toast('Đã sao chép'), () => toast('Không sao chép được')); });
  const goTab = (t) => { location.hash = t; };
  const task = (title, detail, tab, priority) => post('task', { title, detail, tab: tab || 'seokw', priority: priority || 'trung bình' }).then(() => toast('Đã giao việc — xem ở Việc cần làm'));

  // ================= Tổng quan =================
  P.def('seo-overview', {
    html: `<div class="p-src"></div>
      <h2>💰 SEO đang mang về bao nhiêu tiền?</h2>
      <p class="muted small">Số click tự nhiên (không tốn tiền) × giá mỗi click nếu mua bằng quảng cáo Google cho đúng từ khóa đó. Không tính từ khóa thương hiệu (khách đã biết tên mình, không cần quảng cáo vẫn tìm thấy).</p>
      <div class="p-kpis" data-r="kpi"></div>
      <div data-r="notes"></div>
      <details class="sp-set"><summary>Cách tính (giá click, từ khóa thương hiệu)</summary>
        <div class="sp-row mt-2"><label>Giá click trung bình (₫) <input data-r="cpc" class="money" inputmode="numeric" placeholder="tự lấy từ Google Ads"></label>
          <label>Từ khóa thương hiệu <input data-r="brand" placeholder="vd: webviet, web viet" style="min-width:220px"></label>
          <label>Tên thương hiệu <input data-r="brandName" placeholder="vd: Webviet" style="max-width:160px"></label><button class="primary sm" data-r="saveCfg">Lưu</button></div>
        <div class="small muted mt-1" data-r="cfgNote"></div></details>
      <h2 class="mt-4">Việc SEO nên làm</h2><div class="sp-todo" data-r="todo"></div>
      <h2 class="mt-4">Click tự nhiên theo ngày</h2><div data-r="chart"></div>
      <div class="p-grid2 mt-3"><div><h2>Từ khóa mang về nhiều giá trị nhất</h2><div class="tbl" data-r="top"></div></div>
        <div><h2>Khách liên hệ từ Google tự nhiên</h2><div data-r="leads"></div>
          <h2 class="mt-4">🤖 Khách đến từ công cụ AI</h2><p class="muted small">ChatGPT, Gemini, Perplexity, Copilot… giới thiệu website mình cho người hỏi.</p><div data-r="ai"></div></div></div>
      <h2 class="mt-4">Cảnh báo gần đây</h2><div data-r="alerts"></div>`,
    init(root, ctx, st) {
      const q = (s) => root.querySelector(s);
      q('[data-r=saveCfg]').onclick = (e) => busy(e.target, async () => {
        await api(B() + 'seo/value-settings?' + ctx.q(), { cpc: q('[data-r=cpc]').value, brand: q('[data-r=brand]').value, brandName: q('[data-r=brandName]').value });
        toast('Đã lưu cách tính'); await this.load(root, ctx, st);
      });
    },
    async load(root, ctx, st) {
      const q = (s) => root.querySelector(s), d = st.d = await api(B() + 'seo/overview?' + ctx.q());
      P.H.sources(root, { gsc: d.ready.gsc });
      const V = d.value, L = d.leads;
      q('[data-r=kpi]').innerHTML = k('Giá trị SEO trong kỳ', money(V.value), delta(V.value, V.prev.value) + ' <span class="muted">so với kỳ trước</span>')
        + k('Quy ra mỗi tháng', money(V.monthly), 'tiền quảng cáo tiết kiệm được')
        + k('Click tự nhiên', num(V.clicks), delta(V.clicks, V.prev.clicks))
        + k('Click không phải thương hiệu', num(V.nonBrandClicks + V.hiddenClicks), `thương hiệu: ${num(V.brandClicks)}`)
        + k('Khách liên hệ từ SEO', num(L.leads), delta(L.leads, L.prev.leads) + (L.won ? ` · ${num(L.won)} chốt` : ''))
        + (d.ga4 ? k('Phiên GA4 tự nhiên', num(d.ga4.sessions), delta(d.ga4.sessions, d.ga4.prevSessions) + ` · ${num(d.ga4.conversions)} chuyển đổi`) : '');
      q('[data-r=notes]').innerHTML = P.H.lv(d.notes);
      q('[data-r=cpc]').value = V.manualCpc || '';
      q('[data-r=brand]').value = (V.brandTokens || []).join(', ');
      q('[data-r=brandName]').value = V.brandName || '';
      q('[data-r=cfgNote]').textContent = `Đang dùng giá click trung bình ${money(V.avgCpc)} (${V.cpcSource === 'manual' ? 'Sếp tự nhập' : V.cpcSource === 'ads' ? 'từ Google Ads 90 ngày' : 'chưa có'})`
        + (V.exactShare != null ? ` · ${Math.round(V.exactShare * 100)}% click tính bằng giá click thật của đúng cụm từ đó trong quảng cáo` : '') + (V.hiddenClicks ? ` · ${num(V.hiddenClicks)} click Google ẩn từ khóa tính theo giá trung bình` : '');
      const T = d.todo, todo = [['tu-khoa', T.cannibal, 'từ khóa bị nhiều trang tranh nhau'], ['trang', T.decay, 'trang đang mất lượt truy cập'], ['trang', T.rewrite, 'trang nên viết lại title & mô tả'],
        ['trang', T.links, 'trang sắp lên top cần thêm link nội bộ'], ['ky-thuat', T.index, 'trang chưa được Google index'], ['noi-dung', T.ideas, 'bài viết trong kế hoạch chờ viết']];
      q('[data-r=todo]').innerHTML = todo.map(([t, n, l]) => `<a href="#${t}" data-go="${t}"><b class="${n ? '' : 'muted'}">${num(n)}</b><span class="small">${l}</span></a>`).join('');
      q('[data-r=todo]').onclick = (e) => { const a = e.target.closest('[data-go]'); if (a) { e.preventDefault(); goTab(a.dataset.go); } };
      q('[data-r=chart]').innerHTML = d.daily.length ? spark(d.daily.map((x) => x.clicks), 'Click tự nhiên theo ngày') + `<div class="small muted">${esc(d.daily[0].date)} → ${esc(d.daily.at(-1).date)} · số liệu Search Console chậm 2–3 ngày</div>` : empty('Chưa có số liệu Search Console.');
      q('[data-r=top]').innerHTML = V.top.length ? `<table><tr><th>Từ khóa</th><th class="num">Click</th><th class="num">Giá click</th><th class="num">Giá trị</th></tr>${V.top.slice(0, 12).map((x) => `<tr><td class="wrap">${esc(x.query)}${x.exact ? '' : ' <span class="small muted" title="Chưa chạy quảng cáo cho đúng cụm từ này → dùng giá trung bình">~</span>'}</td><td class="num">${num(x.clicks)}</td><td class="num">${money(x.cpc)}</td><td class="num"><b>${money(x.value)}</b></td></tr>`).join('')}</table>` : empty('Chưa có.');
      q('[data-r=leads]').innerHTML = `<div class="p-kpis">${k('Khách liên hệ', num(L.leads), `${L.all ? Math.round(L.leads / L.all * 100) : 0}% tổng số khách`)}${k('Đã chốt', num(L.won), L.revenue ? money(L.revenue) : '')}</div>`
        + (L.pages.length ? `<table><tr><th>Trang khách vào đầu tiên</th><th class="num">Khách</th><th class="num">Chốt</th></tr>${L.pages.map((x) => `<tr><td class="wrap">${esc(x.page)}</td><td class="num">${x.leads}</td><td class="num">${x.won}</td></tr>`).join('')}</table>` : empty('Chưa có khách liên hệ nào đến từ Google tự nhiên trong kỳ (cần gắn mã theo dõi Ads Guard trên website).'));
      const A = d.ai;
      q('[data-r=ai]').innerHTML = A.items.length ? `<table><tr><th>Công cụ AI</th><th class="num">Lượt vào web</th><th class="num">Khách liên hệ</th><th class="num">GA4 (28 ngày)</th></tr>${A.items.map((x) => `<tr><td>${esc(x.source)}</td><td class="num">${num(x.sessions)}</td><td class="num">${num(x.leads)}</td><td class="num">${num(x.ga4Sessions)}</td></tr>`).join('')}</table>`
        : empty('Chưa thấy lượt truy cập nào từ ChatGPT / Gemini / Perplexity. Xem tab Đối thủ & AI để biết Google AI Overview có trích dẫn website mình không.');
      q('[data-r=alerts]').innerHTML = d.alerts.length ? d.alerts.map((a) => `<div class="p-lvl ${esc(a.level)}">${esc(when(a.at))} · ${esc(a.text)}</div>`).join('') : empty('Chưa có cảnh báo nào. Bật / tắt ở tab Kỹ thuật & index.');
    },
  });

  // ================= Nhiều trang tranh cùng từ khóa (tab Từ khóa) =================
  const FIX = { noindex: 'Trang thẻ / danh mục tranh chỗ', focus: 'Đã có trang chính', merge: 'Nên gộp bài' };
  P.def('seo-cannibal', {
    html: `<h2 class="mt-4">🔀 Nhiều trang tranh cùng từ khóa <span class="small muted" data-r="cnt"></span></h2>
      <p class="muted small">Một từ khóa có từ 2 trang trở lên của website cùng xuất hiện trên Google → Google không biết chọn trang nào, thứ hạng lên xuống thất thường và cả hai trang đều yếu. Số liệu 28 ngày gần nhất (cập nhật 6 giờ / lần).</p>
      <div data-r="list"></div>`,
    init(root, ctx, st) {
      root.addEventListener('click', (e) => {
        const s = e.target.closest('[data-cstate]'), t = e.target.closest('[data-ctask]');
        if (s) busy(s, async () => { await post('seo/cannibal/state', { query: s.dataset.q, status: s.dataset.cstate }); toast('Đã cập nhật'); await this.load(root, ctx, st); });
        if (t) busy(t, async () => { const x = st.d.items[Number(t.dataset.ctask)]; await task(`SEO – ${x.pages.length} trang tranh từ khóa "${x.query}"`, `${x.how}\nCác trang: ${x.pages.map((p) => p.page).join(', ')}`, 'seokw', x.impressions >= 500 ? 'cao' : 'trung bình'); });
      });
    },
    async load(root, ctx, st) {
      const q = (s) => root.querySelector(s), d = st.d = await api(B() + 'seo/cannibal');
      q('[data-r=cnt]').textContent = d.items.length ? `(${d.items.length})` : '';
      if (!d.at) { q('[data-r=list]').innerHTML = empty('Chưa có số liệu trang × từ khóa từ Search Console (đồng bộ 6 giờ / lần sau khi kết nối).'); return; }
      q('[data-r=list]').innerHTML = d.items.length ? d.items.slice(0, 30).map((x, i) => `<div class="sp-card"><h3>"${esc(x.query)}" <span class="badge b-amber">${esc(FIX[x.fix])}</span> <span class="small muted">${num(x.impressions)} hiển thị · ${num(x.clicks)} click${x.spread ? ` · vị trí chênh ${pos(x.spread)}` : ''}</span></h3>
        <div class="tbl"><table><tr><th>Trang</th><th class="num">Hiển thị</th><th class="num">Click</th><th class="num">Vị trí</th></tr>${x.pages.map((p) => `<tr><td class="wrap">${p.page === x.main ? '⭐ ' : ''}${link(p.page)}</td><td class="num">${num(p.impressions)} <span class="muted small">(${Math.round(p.share * 100)}%)</span></td><td class="num">${num(p.clicks)}</td><td class="num">${pos(Math.round(p.position * 10) / 10)}</td></tr>`).join('')}</table></div>
        <div class="small mt-1">👉 ${esc(x.how)}</div><div class="sp-row mt-1"><button class="sm" data-ctask="${i}">Giao việc</button><button class="sm" data-cstate="done" data-q="${esc(x.query)}">Đã xử lý</button><button class="sm" data-cstate="skip" data-q="${esc(x.query)}">Bỏ qua</button></div></div>`).join('')
        : `<div class="p-lvl ok">Không có từ khóa nào bị nhiều trang tranh nhau. 👍</div>`;
    },
  });

  // ================= Trang & nội dung: mất lượt truy cập, viết lại title, link nội bộ =================
  const REASON = { index: ['b-red', 'Chưa được index'], gone: ['b-red', 'Biến mất khỏi Google'], rank: ['b-amber', 'Tụt hạng'], demand: ['b-blue', 'Ít người tìm hơn'], ctr: ['b-amber', 'Ít người bấm hơn'] };
  const lenBadge = (t, max) => `<span class="sp-len ${t.length > max ? 'bad' : ''}">${t.length}/${max} ký tự</span>`;
  P.def('seo-pages', {
    html: `<div class="p-src"></div>
      <h2>📉 Trang đang mất lượt truy cập <span class="small muted" data-r="dcnt"></span></h2>
      <p class="muted small" data-r="drange"></p><div class="tbl" data-r="decay"></div>
      <div data-r="refresh"></div>
      <h2 class="mt-4">✍️ Viết lại title & mô tả</h2>
      <p class="muted small">Trang đã ở trang 1 Google nhưng ít người bấm hơn mức thường gặp ở vị trí đó. Bấm "Gợi ý" → chọn 1 title + 1 mô tả → sửa trên website → bấm "Đã sửa trên web". Hệ thống tự đo tỉ lệ bấm (CTR) 14–28 ngày sau để biết cách viết mới có hiệu quả không.</p>
      <div data-r="rwAi"></div><div class="tbl" data-r="cands"></div><div data-r="rws"></div>
      <h2 class="mt-4">🔗 Gợi ý liên kết nội bộ</h2>
      <p class="muted small">Trang đang ở vị trí 4–15: đặt thêm link từ các trang cùng chủ đề (đã có người xem) trỏ về trang này, dùng đúng cụm từ khóa làm chữ gắn link → giúp lên top nhanh hơn. Bấm "Kiểm tra" để xem các trang nguồn đã có link chưa.</p>
      <div data-r="links"></div>`,
    init(root, ctx, st) {
      root.addEventListener('click', (e) => {
        const sg = e.target.closest('[data-suggest]'), ap = e.target.closest('[data-apply]'), dr = e.target.closest('[data-drop]'), ck = e.target.closest('[data-check]'), tk = e.target.closest('[data-dtask]'), lt = e.target.closest('[data-ltask]');
        if (sg) busy(sg, async () => { toast('Đang đọc trang và viết gợi ý…'); await post('seo/rewrite/suggest', { url: sg.dataset.suggest }); await this.load(root, ctx, st); root.querySelector('[data-r=rws]').scrollIntoView({ behavior: 'smooth' }); });
        if (ap) busy(ap, async () => {
          const box = ap.closest('[data-rw]'), t = box.querySelector('input[name^=t]:checked'), dsc = box.querySelector('input[name^=d]:checked');
          const title = box.querySelector('[data-r=nt]').value.trim() || t?.value || '', desc = box.querySelector('[data-r=nd]').value.trim() || dsc?.value || '';
          if (!title && !desc) throw new Error('Chọn hoặc nhập title / mô tả mới');
          await post('seo/rewrite/apply', { id: Number(box.dataset.rw), title, desc }); toast('Đã ghi mốc — sẽ đo hiệu quả sau 14 ngày'); await this.load(root, ctx, st);
        });
        if (dr) busy(dr, async () => { await post('seo/rewrite/drop', { id: Number(dr.dataset.drop) }); await this.load(root, ctx, st); });
        if (ck) busy(ck, async () => { await post('seo/links/check', { target: ck.dataset.check }); toast('Đã kiểm tra'); await this.load(root, ctx, st); });
        if (tk) busy(tk, async () => { const x = st.d.decay.items[Number(tk.dataset.dtask)]; await task(`SEO – Lấy lại lượt truy cập trang ${path(x.page)}`, `Mất ${x.lost} click (${x.base.clicks} → ${x.clicks}). ${x.how}\n${x.page}`, 'seo-trang', x.lost >= 50 ? 'cao' : 'trung bình'); });
        if (lt) busy(lt, async () => { const x = st.d.links.items[Number(lt.dataset.ltask)]; await task(`SEO – Thêm link nội bộ về ${path(x.target)}`, `Đặt link với chữ "${x.anchor}" trỏ về ${x.target} từ các trang:\n${x.sources.filter((s) => s.has !== true).map((s) => '- ' + s.page).join('\n')}`, 'seo-trang'); });
      });
      root.addEventListener('change', (e) => { const r = e.target.closest('input[type=radio]'); if (!r) return; const box = r.closest('[data-rw]'); box.querySelector(r.name.startsWith('t') ? '[data-r=nt]' : '[data-r=nd]').value = r.value; });
    },
    async load(root, ctx, st) {
      const q = (s) => root.querySelector(s), d = st.d = await api(B() + 'seo/pages');
      const D = d.decay;
      q('[data-r=dcnt]').textContent = D.items.length ? `(${D.items.length})` : '';
      q('[data-r=drange]').textContent = D.from ? `So 28 ngày gần nhất (${D.from} → ${D.to}) với 28 ngày liền trước${D.oldRange ? ` và cùng kỳ 3 tháng trước (${D.oldRange.from} → ${D.oldRange.to})` : ''}. Chỉ hiện trang mất ≥ 30% click.` : '';
      q('[data-r=decay]').innerHTML = !D.at ? empty('Chưa có số liệu trang từ Search Console (đồng bộ 6 giờ / lần sau khi kết nối).') : D.items.length ? `<table><tr><th>Trang</th><th>Lý do</th><th class="num">Click</th><th class="num">Vị trí</th><th>Nên làm</th><th></th></tr>${D.items.slice(0, 25).map((x, i) => `<tr>
          <td class="wrap">${link(x.page)}${x.queries.length ? `<div class="small muted">${x.queries.slice(0, 3).map((k2) => esc(k2.query)).join(' · ')}</div>` : ''}${x.lastmodDays != null ? `<div class="small muted">Cập nhật lần cuối ${num(x.lastmodDays)} ngày trước</div>` : ''}</td>
          <td><span class="badge ${REASON[x.reason][0]}">${REASON[x.reason][1]}</span></td>
          <td class="num">${num(x.base.clicks)} → <b>${num(x.clicks)}</b><div class="small p-down">−${num(x.lost)} (${Math.round(x.lostPct * 100)}%)</div><div class="small muted">${x.base.when === 'old' ? 'so 3 tháng trước' : 'so kỳ trước'}</div></td>
          <td class="num">${pos(x.base.position)} → ${pos(x.position)}</td><td class="small">${esc(x.how)}</td><td><button class="sm" data-dtask="${i}">Giao việc</button></td></tr>`).join('')}</table>`
        : '<div class="p-lvl ok">Không có trang nào mất nhiều lượt truy cập. 👍</div>';
      q('[data-r=refresh]').innerHTML = D.refresh?.length ? `<h3 class="mt-3">🕰️ Bài lâu chưa cập nhật nhưng vẫn nhiều người thấy (${D.refresh.length})</h3><p class="muted small">Theo ngày cập nhật trong sitemap. Làm mới (số liệu, năm, ví dụ, câu hỏi mới) trước khi bị tụt hạng.</p>
        <div class="tbl"><table><tr><th>Trang</th><th class="num">Hiển thị</th><th class="num">Vị trí</th><th class="num">Chưa cập nhật</th></tr>${D.refresh.map((x) => `<tr><td class="wrap">${link(x.page)}</td><td class="num">${num(x.impressions)}</td><td class="num">${pos(x.position)}</td><td class="num">${num(x.days)} ngày</td></tr>`).join('')}</table></div>` : '';
      const RW = d.rewrites;
      q('[data-r=rwAi]').innerHTML = RW.ai ? '' : `<div class="note small mb-2">Chưa nhập API key Claude (Cài đặt › Trợ lý AI) → gợi ý dùng mẫu có sẵn. Có API key thì AI đọc nội dung trang và viết riêng cho từng trang.</div>`;
      q('[data-r=cands]').innerHTML = RW.candidates.length ? `<table><tr><th>Trang</th><th class="num">Vị trí</th><th class="num">CTR</th><th class="num">Thường gặp</th><th class="num">Có thể thêm</th><th></th></tr>${RW.candidates.slice(0, 15).map((x) => `<tr>
          <td class="wrap">${link(x.page)}<div class="small muted">${esc(x.query)}</div></td><td class="num">${pos(x.position)}</td><td class="num p-down">${pct1(x.ctr)}</td><td class="num">${pct1(x.expected)}</td>
          <td class="num"><b>+${num(x.gain)}</b> <span class="small muted">click/tháng</span></td><td><button class="sm primary" data-suggest="${esc(x.page)}">Gợi ý</button></td></tr>`).join('')}</table>`
        : empty(d.decay.at ? 'Không có trang nào CTR thấp bất thường. 👍' : 'Chưa có số liệu.');
      q('[data-r=rws]').innerHTML = RW.list.map((r) => {
        const S = r.suggestions || {}, measured = r.result;
        const head = `<h3>${link(r.url)} ${r.status === 'draft' ? '<span class="badge b-blue">Gợi ý mới</span>' : r.status === 'applied' ? '<span class="badge b-amber">Đã sửa — chờ đủ 14 ngày để đo</span>' : r.status === 'measuring' ? '<span class="badge b-amber">Đang đo</span>' : '<span class="badge b-green">Đã đo xong</span>'}</h3>
          <div class="small muted">Tạo ${esc(when(r.created_at))}${r.ai ? ' · AI viết' : ' · mẫu có sẵn'}${r.query ? ` · từ khóa chính: ${esc(r.query)}` : ''}</div>`;
        const base = r.base_ctr != null ? `CTR trước: <b>${pct1(r.base_ctr)}</b> · vị trí ${pos(Math.round(r.base_pos * 10) / 10)} · ${num(r.base_clicks * 28)} click / 28 ngày` : 'Chưa có số liệu trước';
        if (r.status !== 'draft') return `<div class="sp-card">${head}<div class="small mt-1"><b>Title mới:</b> ${esc(r.new_title || '–')}<br><b>Mô tả mới:</b> ${esc(r.new_desc || '–')}</div>
          <div class="small mt-1">${base}${measured ? `<br>CTR sau (${esc(r.after_from)} → ${esc(r.after_to)}): <b>${pct1(r.after_ctr)}</b> <span class="${measured.ctr >= 0 ? 'p-up' : 'p-down'}">(${measured.ctr >= 0 ? '+' : ''}${(Math.round(measured.ctr * 1000) / 10).toLocaleString('vi-VN')} điểm %)</span> · click/ngày ${(Math.round(r.base_clicks * 10) / 10).toLocaleString('vi-VN')} → <b>${(Math.round(r.after_clicks * 10) / 10).toLocaleString('vi-VN')}</b>${measured.pos != null ? ` · vị trí ${measured.pos >= 0 ? 'lên' : 'xuống'} ${pos(Math.abs(measured.pos))}` : ''}` : `<br>Đã sửa ${esc(when(r.applied_at))}; kết quả có sau ≈ ${Math.max(0, Math.ceil((r.applied_at + 17 * 864e5 - Date.now()) / 864e5))} ngày.`}</div></div>`;
        const opt = (arr, name, max) => (arr || []).map((x, i) => `<label class="sp-sug"><input type="radio" name="${name}${r.id}" value="${esc(x.text)}"${i ? '' : ''}><span class="x">${esc(x.text)} ${lenBadge(x.text, max)}<br><span class="small muted">${esc(x.why || '')}</span></span>${copyBtn(x.text)}</label>`).join('');
        return `<div class="sp-card" data-rw="${r.id}">${head}<div class="small mt-1"><b>Title hiện tại:</b> ${esc(r.cur_title || '(trống)')} ${lenBadge(r.cur_title || '', 60)}<br><b>Mô tả hiện tại:</b> ${esc(r.cur_desc || '(trống)')}</div><div class="small muted">${base}</div>
          <div class="p-grid2 mt-2"><div><b class="small">Chọn title</b>${opt(S.titles, 't', 60)}<input data-r="nt" aria-label="Title mới" placeholder="hoặc tự sửa title cuối cùng ở đây" style="width:100%;margin-top:6px"></div>
          <div><b class="small">Chọn mô tả</b>${opt(S.descriptions, 'd', 155)}<input data-r="nd" aria-label="Mô tả mới" placeholder="hoặc tự sửa mô tả cuối cùng ở đây" style="width:100%;margin-top:6px"></div></div>
          <div class="sp-row mt-2"><button class="sm ok" data-apply>Đã sửa trên web → bắt đầu đo</button><button class="sm" data-drop="${r.id}">Bỏ</button></div></div>`;
      }).join('');
      const LK = d.links;
      q('[data-r=links]').innerHTML = LK.items.length ? LK.items.map((x, i) => `<div class="sp-card"><h3>${link(x.target)} <span class="small muted">vị trí ${pos(x.position)} · ${num(x.impressions)} hiển thị</span></h3>
        <div class="small">Chữ gắn link nên dùng: <b>${esc(x.anchor)}</b> ${copyBtn(x.anchor)}</div>
        <div class="tbl mt-1"><table><tr><th>Đặt link từ trang</th><th class="num">Click</th><th class="num">Liên quan</th><th>Đã có link?</th></tr>${x.sources.map((s) => `<tr><td class="wrap">${link(s.page)}</td><td class="num">${num(s.clicks)}</td><td class="num">${Math.round(s.score * 100)}%</td>
          <td>${s.has === true ? '<span class="badge b-green">Đã có</span>' : s.has === false ? '<span class="badge b-red">Chưa có</span>' : s.err ? `<span class="badge b-muted" title="${esc(s.err)}">Không kiểm được</span>` : '<span class="muted small">chưa kiểm</span>'}</td></tr>`).join('')}</table></div>
        <div class="sp-row mt-1"><button class="sm" data-check="${esc(x.target)}">Kiểm tra</button><button class="sm" data-ltask="${i}">Giao việc</button></div></div>`).join('')
        : empty(LK.at ? 'Không có trang nào ở vị trí 4–15 cần thêm link.' : 'Chưa có số liệu.');
    },
  });

  // ================= Kế hoạch nội dung =================
  const SRC = { ads: ['b-green', 'Quảng cáo ra khách'], fresh: ['b-blue', 'Từ khóa mới'], page2: ['b-amber', 'Đang ở trang 2'], manual: ['b-muted', 'Tự thêm'] };
  const STATUS = { idea: 'Ý tưởng', planned: 'Đã lên lịch', writing: 'Đang viết', published: 'Đã đăng', dropped: 'Bỏ' };
  const briefHtml = (b) => !b ? '' : `<div class="small mt-2"><b>Tên bài:</b> ${esc(b.title)}<br><b>Title SEO:</b> ${esc(b.meta_title)} ${copyBtn(b.meta_title)}<br><b>Mô tả:</b> ${esc(b.meta_description)} ${copyBtn(b.meta_description)}
    <br><b>Đường dẫn:</b> /${esc(b.slug)} · <b>Độ dài:</b> ≈ ${num(b.words)} chữ<br><b>Người tìm muốn:</b> ${esc(b.intent)}<br><b>H1:</b> ${esc(b.h1)}</div>
    <ol class="sp-outline small">${(b.outline || []).map((o) => `<li><b>${esc(o.h2)}</b><ul>${(o.points || []).map((p) => `<li>${esc(p)}</li>`).join('')}</ul></li>`).join('')}</ol>
    ${b.faq?.length ? `<div class="small"><b>Câu hỏi thường gặp</b><ul>${b.faq.map((f) => `<li><b>${esc(f.q)}</b> — ${esc(f.a)}</li>`).join('')}</ul></div>` : ''}
    ${b.internal_links?.length ? `<div class="small"><b>Link nội bộ nên đặt</b><ul>${b.internal_links.map((l) => `<li>"${esc(l.anchor)}" → ${link(l.url)}</li>`).join('')}</ul></div>` : ''}
    <div class="small"><b>Kêu gọi hành động:</b> ${esc(b.cta)}</div>`;
  const briefText = (q, b) => !b ? q : [`CHỦ ĐỀ: ${q}`, `Tên bài: ${b.title}`, `Title SEO: ${b.meta_title}`, `Mô tả: ${b.meta_description}`, `Đường dẫn: /${b.slug}`, `Độ dài: ~${b.words} chữ`, `Người tìm muốn: ${b.intent}`, `H1: ${b.h1}`, '',
    ...(b.outline || []).flatMap((o) => [`## ${o.h2}`, ...(o.points || []).map((p) => `- ${p}`)]), '', 'Câu hỏi thường gặp:', ...(b.faq || []).map((f) => `- ${f.q}: ${f.a}`), '', 'Link nội bộ:', ...(b.internal_links || []).map((l) => `- "${l.anchor}" → ${l.url}`), '', `Kêu gọi: ${b.cta}`].join('\n');
  P.def('seo-content', {
    html: `<h2>💡 Ý tưởng bài viết từ số liệu</h2>
      <p class="muted small">Cụm từ quảng cáo đang ra khách nhưng website chưa lên top tự nhiên (viết bài → bớt tiền quảng cáo), từ khóa mới có người tìm, từ khóa đang ở trang 2.</p>
      <div class="tbl" data-r="ideas"></div>
      <div class="sp-row mt-2"><input data-r="newq" aria-label="Chủ đề / từ khóa muốn viết" placeholder="Tự thêm chủ đề / từ khóa…" style="min-width:260px" maxlength="150"><button class="sm" data-r="add">Thêm vào kế hoạch</button></div>
      <h2 class="mt-4">🗓️ Lịch đăng bài</h2>
      <div class="sp-row"><label>Mỗi tuần <input type="number" min="1" max="10" data-r="pw" style="width:70px"> bài</label><button class="sm primary" data-r="sched">Xếp lịch các bài chưa có tuần</button><span class="small muted" data-r="aiNote"></span></div>
      <div data-r="plan"></div>`,
    init(root, ctx, st) {
      const q = (s) => root.querySelector(s), reload = () => this.load(root, ctx, st);
      q('[data-r=add]').onclick = (e) => busy(e.target, async () => { const v = q('[data-r=newq]').value.trim(); if (!v) throw new Error('Nhập chủ đề'); await post('seo/idea', { query: v, source: 'manual' }); q('[data-r=newq]').value = ''; await reload(); });
      q('[data-r=sched]').onclick = (e) => busy(e.target, async () => { await post('seo/schedule', { perWeek: Number(q('[data-r=pw]').value) || 2 }); toast('Đã xếp lịch'); await reload(); });
      root.addEventListener('click', (e) => {
        const a = e.target.closest('[data-idea]'), mb = e.target.closest('[data-brief]'), gt = e.target.closest('[data-btask]');
        if (a) busy(a, async () => { const x = st.d.ideas[Number(a.dataset.idea)]; const r = await post('seo/idea', { query: x.query, source: x.source, reason: x.reason }); const nb = r.briefs.find((b) => b.query === x.query); if (nb) st.open.add(String(nb.id)); toast('Đã thêm vào kế hoạch'); await reload(); });
        if (mb) busy(mb, async () => { toast('Đang lập dàn ý…'); await post('seo/brief', { id: Number(mb.dataset.brief) }); await reload(); });
        if (gt) busy(gt, async () => { const b = st.d.briefs.find((x) => x.id === Number(gt.dataset.btask)); await task(`Viết bài SEO: "${b.query}"${b.week ? ` (tuần ${b.week})` : ''}`, briefText(b.query, b.brief).slice(0, 1900), 'seo-noidung'); await post('seo/brief/update', { id: b.id, status: b.status === 'idea' || b.status === 'planned' ? 'writing' : b.status }); await reload(); });
      });
      // Giữ thẻ bài đang mở sau khi tải lại
      st.open = new Set();
      root.addEventListener('toggle', (e) => { const d2 = e.target.closest?.('details[data-bid]'); if (d2) { if (d2.open) st.open.add(d2.dataset.bid); else st.open.delete(d2.dataset.bid); } }, true);
      root.addEventListener('change', (e) => {
        const s = e.target.closest('[data-bstatus]'), w = e.target.closest('[data-bweek]'), u = e.target.closest('[data-burl]');
        const id = Number((s || w || u)?.closest('[data-bid]')?.dataset.bid); if (!id) return;
        const body = { id }; if (s) body.status = s.value; if (w) body.week = w.value; if (u) body.url = u.value.trim();
        api(B() + 'seo/brief/update', body).then(() => { toast('Đã lưu'); return reload(); }).catch((er) => toast(er.message));
      });
    },
    async load(root, ctx, st) {
      const q = (s) => root.querySelector(s), d = st.d = await api(B() + 'seo/content?' + ctx.q());
      q('[data-r=pw]').value = d.perWeek;
      q('[data-r=aiNote]').textContent = d.ai ? '' : 'Chưa có API key Claude → dàn ý dùng mẫu có sẵn.';
      q('[data-r=ideas]').innerHTML = d.ideas.length ? `<table><tr><th>Chủ đề</th><th>Nguồn</th><th>Vì sao</th><th></th></tr>${d.ideas.slice(0, 20).map((x, i) => `<tr><td class="wrap"><b>${esc(x.query)}</b></td><td><span class="badge ${SRC[x.source]?.[0] || 'b-muted'}">${SRC[x.source]?.[1] || esc(x.source)}</span></td><td class="small">${esc(x.reason)}</td><td><button class="sm" data-idea="${i}">+ Kế hoạch</button></td></tr>`).join('')}</table>` : empty('Chưa có ý tưởng mới (cần số liệu Search Console / cụm từ tìm kiếm quảng cáo).');
      const groups = new Map();
      for (const b of d.briefs) { const g = b.week || ''; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(b); }
      q('[data-r=plan]').innerHTML = d.briefs.length ? [...groups.entries()].map(([wk, list]) => `<div class="sp-week"><h3>${wk ? `Tuần bắt đầu ${esc(wk.split('-').reverse().join('/'))}` : 'Chưa xếp lịch'}</h3>${list.map((b) => `<details class="sp-card" data-bid="${b.id}"${st.open?.has(String(b.id)) ? ' open' : ''}><summary><b>${esc(b.query)}</b> <span class="badge ${b.status === 'published' ? 'b-green' : b.status === 'writing' ? 'b-amber' : 'b-blue'}">${STATUS[b.status]}</span>
          ${b.source ? `<span class="badge ${SRC[b.source]?.[0] || 'b-muted'}">${SRC[b.source]?.[1] || esc(b.source)}</span>` : ''}${b.perf ? ` <span class="small">· ${num(b.perf.clicks)} click, vị trí ${pos(b.perf.position)}</span>` : ''}${b.brief ? '' : ' <span class="small muted">· chưa có dàn ý</span>'}</summary>
          ${b.reason ? `<div class="small muted mt-1">${esc(b.reason)}</div>` : ''}
          <div class="sp-row mt-2"><label class="small">Trạng thái <select data-bstatus>${Object.entries(STATUS).map(([v, l]) => `<option value="${v}"${v === b.status ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
            <label class="small">Tuần <input type="date" data-bweek value="${esc(b.week || '')}"></label>
            <label class="small">Link bài đã đăng <input data-burl value="${esc(b.url || '')}" placeholder="https://…" style="min-width:220px"></label></div>
          <div class="sp-row mt-2"><button class="sm primary" data-brief="${b.id}">${b.brief ? 'Lập lại dàn ý' : 'Lập dàn ý'}</button>${b.brief ? copyBtn(briefText(b.query, b.brief)) : ''}<button class="sm" data-btask="${b.id}">Giao việc viết</button></div>
          ${briefHtml(b.brief)}</details>`).join('')}</div>`).join('') : empty('Kế hoạch còn trống — thêm ý tưởng ở trên.');
    },
  });

  // ================= Kỹ thuật & index =================
  P.def('seo-tech', {
    html: `<div class="p-src"></div>
      <h2>🚨 Cảnh báo tức thì qua Telegram</h2>
      <div class="sp-row"><label><input type="checkbox" data-r="alertsOn"> Báo ngay khi: trang chính bị lỗi / gắn noindex, trang mất index, từ khóa rơi khỏi top 10, click tự nhiên tụt bất thường</label><button class="sm" data-r="runAlerts">Kiểm tra ngay</button></div>
      <div class="mt-2" data-r="alerts"></div>
      <h2 class="mt-4">🗂️ Tình trạng index <span class="small muted" data-r="idxAt"></span></h2>
      <div data-r="notes"></div><div class="p-kpis" data-r="kpi"></div>
      <div class="sp-row"><input data-r="url" aria-label="Địa chỉ trang cần kiểm tra index" placeholder="https://… kiểm tra 1 trang bất kỳ" style="min-width:280px"><button class="sm primary" data-r="inspect">Kiểm tra index</button></div>
      <div class="tbl mt-2" data-r="idx"></div>
      <h2 class="mt-4">Trang trong sitemap chưa xuất hiện trên Google <span class="small muted" data-r="nsCnt"></span></h2>
      <p class="muted small">Có trong sitemap nhưng 28 ngày qua chưa có lượt hiển thị nào → thường là chưa được index hoặc nội dung quá mỏng / trùng.</p>
      <div class="sp-row"><button class="sm" data-r="inspectNs">Kiểm tra index 10 trang đầu</button></div><div class="tbl mt-2" data-r="ns"></div>
      <h2 class="mt-4">Sitemap đã gửi</h2><div class="tbl" data-r="sm"></div>
      <h2 class="mt-4">Kiểu hiển thị đặc biệt trên Google</h2><div class="tbl" data-r="app"></div>
      <p class="small mt-3">Chấm chi tiết từng trang theo 200 yếu tố (tốc độ, onpage, dữ liệu có cấu trúc…): <a href="#200-yeu-to">tab Chấm 200 yếu tố</a>.</p>`,
    init(root, ctx, st) {
      const q = (s) => root.querySelector(s), reload = () => this.load(root, ctx, st);
      q('[data-r=alertsOn]').onchange = (e) => busy(e.target, async () => { await post('seo/alerts/settings', { on: e.target.checked }); toast(e.target.checked ? 'Đã bật cảnh báo SEO' : 'Đã tắt cảnh báo SEO'); });
      q('[data-r=runAlerts]').onclick = (e) => busy(e.target, async () => { const r = await post('seo/alerts/run'); toast(r.fresh.length ? `${r.fresh.length} cảnh báo mới (đã gửi Telegram)` : 'Không có vấn đề mới'); await reload(); });
      q('[data-r=inspect]').onclick = (e) => busy(e.target, async () => { const u = q('[data-r=url]').value.trim(); await post('seo/inspect', { url: u }); toast('Đã kiểm tra'); await reload(); });
      q('[data-r=inspectNs]').onclick = (e) => busy(e.target, async () => { const urls = (st.d.notShown || []).filter((x) => !x.index).slice(0, 10).map((x) => x.url); if (!urls.length) throw new Error('Không còn trang nào chưa kiểm'); toast('Đang hỏi Google…'); await post('seo/inspect', { urls }); await reload(); });
    },
    async load(root, ctx, st) {
      const q = (s) => root.querySelector(s), d = st.d = await api(B() + 'seo/tech');
      q('[data-r=alertsOn]').checked = d.alertsOn;
      q('[data-r=alerts]').innerHTML = d.alerts.length ? d.alerts.slice(0, 15).map((a) => `<div class="p-lvl ${esc(a.level)}">${esc(when(a.at))} · ${esc(a.text)}</div>`).join('') : empty('Chưa có cảnh báo.');
      q('[data-r=notes]').innerHTML = P.H.lv(d.notes);
      const I = d.index;
      q('[data-r=idxAt]').textContent = d.at ? `· cập nhật ${when(d.at)}` : '';
      q('[data-r=kpi]').innerHTML = I ? Object.entries(d.verdicts).map(([l, n]) => k(esc(l), num(n), '')).join('') + k('Trang trong sitemap', num(d.sitemapCount), d.notShownCount ? `${num(d.notShownCount)} chưa hiện trên Google` : '') : '';
      q('[data-r=idx]').innerHTML = I?.items?.length ? `<table><tr><th>Trang</th><th>Trạng thái</th><th>Chi tiết</th><th>Google ghé lần cuối</th></tr>${I.items.slice(0, 80).map((x) => `<tr><td class="wrap">${link(x.url)}${x.ads ? ' <span class="badge b-blue">trang đích QC</span>' : ''}</td>
          <td><span class="badge ${x.error ? 'b-muted' : x.verdict === 'PASS' ? 'b-green' : 'b-red'}">${esc(x.label)}</span></td><td class="small">${esc(x.error || x.coverage || '')}${x.canonicalDiff ? `<br>Google chọn URL chuẩn khác: ${esc(x.googleCanonical)}` : ''}</td>
          <td class="small">${esc(x.lastCrawl ? x.lastCrawl.slice(0, 10) : '–')}</td></tr>`).join('')}</table>` : empty('Chưa kiểm tra trang nào (tự kiểm 40 trang / 6 giờ sau khi kết nối Search Console).');
      q('[data-r=nsCnt]').textContent = d.notShownCount ? `(${num(d.notShownCount)})` : '';
      q('[data-r=ns]').innerHTML = d.notShown.length ? `<table><tr><th>Trang</th><th>Cập nhật</th><th>Index</th></tr>${d.notShown.slice(0, 50).map((x) => `<tr><td class="wrap">${link(x.url)}</td><td class="small">${esc((x.lastmod || '').slice(0, 10) || '–')}</td><td>${x.index ? `<span class="badge ${x.verdict === 'PASS' ? 'b-green' : 'b-red'}">${esc(x.index)}</span>` : '<span class="muted small">chưa kiểm</span>'}</td></tr>`).join('')}</table>`
        : empty(d.sitemapCount ? 'Mọi trang trong sitemap đều đã xuất hiện trên Google. 👍' : 'Chưa đọc được sitemap (cần gửi sitemap lên Search Console).');
      q('[data-r=sm]').innerHTML = d.sitemaps.length ? `<table><tr><th>Sitemap</th><th class="num">URL đã gửi</th><th class="num">Lỗi</th><th class="num">Cảnh báo</th><th>Google tải lần cuối</th></tr>${d.sitemaps.map((x) => `<tr><td class="wrap">${link(x.path)}</td><td class="num">${num(x.submitted)}</td><td class="num ${x.errors ? 'p-down' : ''}">${num(x.errors)}</td><td class="num">${num(x.warnings)}</td><td class="small">${esc((x.lastDownloaded || '').slice(0, 10) || '–')}</td></tr>`).join('')}</table>` : empty('Chưa có sitemap nào.');
      q('[data-r=app]').innerHTML = d.appearance.length ? `<table><tr><th>Kiểu hiển thị</th><th class="num">Hiển thị</th><th class="num">Click</th></tr>${d.appearance.map((x) => `<tr><td>${esc(x.key)}</td><td class="num">${num(x.impressions)}</td><td class="num">${num(x.clicks)}</td></tr>`).join('')}</table>` : empty('Chưa có (thêm dữ liệu có cấu trúc: FAQ, đánh giá, sản phẩm… để có kết quả nổi bật).');
    },
  });

  // ================= Đối thủ & AI =================
  P.def('seo-rivals', {
    html: `<h2>🥊 Thứ hạng của mình và đối thủ trên Google</h2>
      <p class="muted small">Kiểm tra trực tiếp trang kết quả Google (vị trí thật, không phải trung bình) cho các từ khóa đang theo dõi ở tab Từ khóa, cùng lúc biết Google có hiện hộp trả lời AI (AI Overview) không và có trích dẫn website mình không.
        Dùng dịch vụ <a href="https://dataforseo.com" target="_blank" rel="noopener">DataForSEO</a> (trả theo lượt, ≈ 0,002–0,004 USD / từ khóa / lần).</p>
      <details class="sp-set" data-r="setBox"><summary>Cài đặt dịch vụ & đối thủ</summary>
        <div class="sp-row mt-2"><label>API login <input data-r="login" autocomplete="off" placeholder="email API"></label><label>API password <input data-r="pass" type="password" autocomplete="new-password" placeholder="để trống = giữ nguyên"></label></div>
        <div class="sp-row mt-2"><label>Tên miền của mình <input data-r="domain" placeholder="vd: webviet.vn"></label><label>Đối thủ (tối đa 5) <input data-r="rivals" placeholder="doithu1.vn, doithu2.com" style="min-width:300px"></label></div>
        <div class="sp-row mt-2"><label>Thiết bị <select data-r="device"><option value="mobile">Điện thoại</option><option value="desktop">Máy tính</option></select></label><label>Tối đa <input type="number" data-r="max" min="5" max="100" style="width:70px"> từ khóa / lần</label>
          <label><input type="checkbox" data-r="auto"> Tự kiểm mỗi thứ Hai và báo Telegram</label></div>
        <div class="sp-row mt-2"><button class="primary sm" data-r="save">Lưu</button><button class="sm" data-r="clear">Xóa tài khoản API</button><span class="small muted" data-r="cost"></span></div></details>
      <div class="sp-row"><button class="primary" data-r="run">Kiểm tra thứ hạng ngay</button><span class="small muted" data-r="date"></span></div>
      <div class="p-kpis" data-r="kpi"></div>
      <div class="tbl" data-r="ranks"></div>
      <h2 class="mt-4">🤖 Google AI Overview</h2><div data-r="ai"></div>
      <h2 class="mt-4">🔗 Backlink (link từ website khác trỏ về)</h2>
      <div class="sp-row"><button class="sm" data-r="bl">Cập nhật backlink</button><span class="small muted" data-r="blAt"></span></div>
      <div data-r="blNotes"></div><div data-r="blKpi" class="p-kpis"></div><div class="p-grid2" data-r="blLists"></div>`,
    init(root, ctx, st) {
      const q = (s) => root.querySelector(s), reload = () => this.load(root, ctx, st);
      q('[data-r=save]').onclick = (e) => busy(e.target, async () => {
        await post('seo/serp/settings', { login: q('[data-r=login]').value.trim(), ...(q('[data-r=pass]').value ? { password: q('[data-r=pass]').value } : {}), domain: q('[data-r=domain]').value, rivals: q('[data-r=rivals]').value,
          device: q('[data-r=device]').value, max: Number(q('[data-r=max]').value) || 30, auto: q('[data-r=auto]').checked });
        q('[data-r=pass]').value = ''; toast('Đã lưu'); await reload();
      });
      q('[data-r=clear]').onclick = (e) => busy(e.target, async () => { if (!(await UI.confirm('Xóa tài khoản API DataForSEO?'))) return; await post('seo/serp/settings', { clear: true }); await reload(); });
      q('[data-r=run]').onclick = (e) => busy(e.target, async () => { toast('Đang kiểm tra trên Google, có thể mất 1–2 phút…'); const r = await post('seo/serp/run'); toast(`Đã kiểm ${r.ok} từ khóa${r.errors.length ? `, ${r.errors.length} lỗi` : ''}`); await reload(); });
      q('[data-r=bl]').onclick = (e) => busy(e.target, async () => { await post('seo/backlinks/run'); toast('Đã cập nhật backlink'); await reload(); });
    },
    async load(root, ctx, st) {
      const q = (s) => root.querySelector(s), d = st.d = await api(B() + 'seo/rivals'), C = d.cfg, R = d.ranks;
      q('[data-r=login]').value = C.login; q('[data-r=domain]').value = C.domain; q('[data-r=rivals]').value = C.rivals.join(', '); q('[data-r=device]').value = C.device; q('[data-r=max]').value = C.max; q('[data-r=auto]').checked = C.auto;
      q('[data-r=pass]').placeholder = C.hasPassword ? 'đã lưu — để trống = giữ nguyên' : 'API password';
      const m = Object.entries(C.cost || {}).slice(-1)[0];
      q('[data-r=cost]').textContent = m ? `Chi phí tháng ${m[0]}: ≈ ${m[1].toLocaleString('vi-VN')} USD` : '';
      const ready = C.login && C.hasPassword;
      if (!ready) q('[data-r=setBox]').open = true;
      q('[data-r=run]').disabled = !ready; q('[data-r=bl]').disabled = !ready;
      q('[data-r=date]').textContent = R.date ? `Lần kiểm gần nhất: ${R.date.split('-').reverse().join('/')}` : ready ? 'Chưa kiểm lần nào.' : 'Nhập tài khoản API DataForSEO để bắt đầu.';
      if (R.items.length) {
        q('[data-r=kpi]').innerHTML = k('Top 3', num(R.summary.top3), `trên ${num(R.summary.total)} từ khóa`) + k('Top 10 (mình)', num(R.summary.top10), '') + R.rivals.map((r) => k(`Top 10: ${esc(r)}`, num(R.summary.rivalsTop10[r]), '')).join('');
        q('[data-r=ranks]').innerHTML = `<table><tr><th>Từ khóa</th><th class="num">Mình</th>${R.rivals.map((r) => `<th class="num">${esc(r)}</th>`).join('')}<th>AI</th><th>Top 3 trên Google</th></tr>${R.items.map((x) => `<tr>
          <td class="wrap">${esc(x.query)}${x.overtook.length ? `<div class="small p-down">⚠️ ${esc(x.overtook.join(', '))} vừa vượt</div>` : ''}</td>
          <td class="num"><b>${x.our_pos ?? '>30'}</b>${x.change ? ` <span class="${x.change > 0 ? 'p-up' : 'p-down'} small">${x.change > 0 ? '▲' : '▼'}${Math.abs(x.change)}</span>` : ''}</td>
          ${R.rivals.map((r) => `<td class="num ${x.rivals[r] != null && (x.our_pos == null || x.rivals[r] < x.our_pos) ? 'p-down' : ''}">${x.rivals[r] ?? '–'}</td>`).join('')}
          <td>${x.ai_overview ? (x.ai_cited ? '<span class="badge b-green" title="Google AI trích dẫn website mình">Có trích dẫn</span>' : '<span class="badge b-amber" title="Có hộp AI nhưng không trích dẫn website mình">Không trích</span>') : '<span class="muted small">không có</span>'}</td>
          <td class="small">${x.top.slice(0, 3).map((t) => esc(t.domain)).join(' · ')}</td></tr>`).join('')}</table>`;
        const A = R.ai;
        q('[data-r=ai]').innerHTML = `<div class="p-kpis">${k('Từ khóa có hộp AI', num(A.withOverview), `/${num(R.summary.total)}`)}${k('Trích dẫn website mình', num(A.cited), '')}${Object.entries(A.rivalCites).map(([dm, n]) => k(`Trích dẫn ${esc(dm)}`, num(n), '')).join('')}</div>`
          + (A.missed.length ? `<div class="p-lvl warn">Đang ở top 10 nhưng AI không trích dẫn: ${A.missed.map((x) => `"${esc(x)}"`).join(', ')}. Thêm đoạn trả lời ngắn, rõ ở đầu bài (định nghĩa, con số, bước làm), mục Câu hỏi thường gặp và dữ liệu có cấu trúc FAQ.</div>` : '')
          + (A.topSources.length ? `<h3 class="mt-2">Website được AI trích dẫn nhiều nhất</h3><div class="tbl"><table><tr><th>Website</th><th class="num">Số từ khóa</th></tr>${A.topSources.map((s) => `<tr><td>${esc(s.domain)}${s.me ? ' <span class="badge b-green">mình</span>' : ''}</td><td class="num">${num(s.n)}</td></tr>`).join('')}</table></div>` : '');
      } else { q('[data-r=kpi]').innerHTML = ''; q('[data-r=ranks]').innerHTML = ''; q('[data-r=ai]').innerHTML = empty('Chưa có số liệu.'); }
      const BL = d.backlinks;
      q('[data-r=blAt]').textContent = BL?.at ? `Cập nhật ${when(BL.at)}` : '';
      q('[data-r=blNotes]').innerHTML = BL ? P.H.lv(BL.notes) : '';
      const S = BL?.me?.summary;
      q('[data-r=blKpi]').innerHTML = S ? k('Tên miền trỏ link', num(S.domains), BL.prev?.summary ? delta(S.domains, BL.prev.summary.domains) : '') + k('Tổng backlink', num(S.backlinks), '') + k('Mới (30 ngày)', num(BL.me.new.length), '') + k('Mất (30 ngày)', num(BL.me.lost.length), '')
        + (BL.rivals || []).map((r) => k(esc(r.domain), r.summary ? num(r.summary.domains) : '–', r.error ? esc(r.error) : 'tên miền trỏ link')).join('') : '';
      const ltab = (arr, title) => `<div><h3>${title}</h3>${arr?.length ? `<div class="tbl"><table><tr><th>Từ trang</th><th>Chữ gắn link</th><th></th></tr>${arr.slice(0, 30).map((x) => `<tr><td class="wrap">${link(x.from, x.domain)}</td><td class="small">${esc(x.anchor)}</td><td>${x.dofollow ? '<span class="badge b-green">dofollow</span>' : '<span class="badge b-muted">nofollow</span>'}</td></tr>`).join('')}</table></div>` : empty('Không có.')}</div>`;
      q('[data-r=blLists]').innerHTML = BL ? ltab(BL.me.new, 'Backlink mới') + ltab(BL.me.lost, 'Backlink bị mất') : '';
    },
  });

  // ================= Địa phương: Google Business Profile =================
  const stars = (n) => `<span class="sp-stars" aria-label="${n} sao">${'★'.repeat(n || 0)}${'☆'.repeat(5 - (n || 0))}</span>`;
  const TPL = { 5: 'Cảm ơn anh/chị đã tin tưởng và dành thời gian đánh giá! Rất mong được tiếp tục phục vụ anh/chị.', 4: 'Cảm ơn anh/chị đã đánh giá! Nếu có điểm nào chưa hài lòng, mong anh/chị góp ý để chúng tôi làm tốt hơn.',
    3: 'Cảm ơn anh/chị đã góp ý. Chúng tôi rất tiếc trải nghiệm chưa trọn vẹn — mong anh/chị liên hệ hotline để chúng tôi hỗ trợ tốt hơn.', 2: 'Chúng tôi thành thật xin lỗi vì trải nghiệm chưa tốt. Mong anh/chị liên hệ trực tiếp để chúng tôi tìm hiểu và khắc phục ngay.', 1: 'Chúng tôi thành thật xin lỗi. Ý kiến của anh/chị rất quan trọng — mong anh/chị liên hệ trực tiếp để được giải quyết trong hôm nay.' };
  P.def('seo-local', {
    html: `<h2>📍 Google Business Profile (Google Maps)</h2>
      <div data-r="setup"></div><div data-r="notes"></div>
      <div class="p-kpis" data-r="kpi"></div><div data-r="chart"></div>
      <div class="p-grid2 mt-3"><div><h2>Hành động của khách</h2><div class="tbl" data-r="acts"></div></div><div><h2>Khách tìm gì rồi thấy doanh nghiệp</h2><div class="tbl" data-r="kw"></div></div></div>
      <h2 class="mt-4">⭐ Đánh giá</h2><div data-r="revSum"></div><div data-r="revs"></div>`,
    init(root, ctx, st) {
      const reload = () => this.load(root, ctx, st);
      root.addEventListener('click', (e) => {
        const f = e.target.closest('[data-r=find]'), sel = e.target.closest('[data-pick]'), sy = e.target.closest('[data-r=sync]'), rp = e.target.closest('[data-reply]'), tp = e.target.closest('[data-tpl]'), ch = e.target.closest('[data-r=change]');
        if (f) busy(f, async () => { const r = await post('seo/local/locations'); st.locs = r.locations; this.renderSetup(root, st); });
        if (sel) busy(sel, async () => { const l = st.locs[Number(sel.dataset.pick)]; await post('seo/local/set', { account: l.account, location: l.location, title: l.title }); toast('Đã chọn — đang lấy số liệu…'); await post('seo/local/sync').catch((er) => toast(er.message)); await reload(); });
        if (sy) busy(sy, async () => { await post('seo/local/sync'); toast('Đã cập nhật'); await reload(); });
        if (ch) { st.change = true; this.renderSetup(root, st); }
        if (tp) { const box = tp.closest('.sp-rev'); box.querySelector('textarea').value = TPL[Number(tp.dataset.tpl)] || TPL[5]; }
        if (rp) busy(rp, async () => { const box = rp.closest('.sp-rev'); await post('seo/local/reply', { id: rp.dataset.reply, comment: box.querySelector('textarea').value }); toast('Đã gửi trả lời lên Google'); await reload(); });
      });
    },
    renderSetup(root, st) {
      const q = (s) => root.querySelector(s), C = st.d?.cfg || {};
      if (C.location && !st.change) { q('[data-r=setup]').innerHTML = `<div class="sp-row small"><b>${esc(C.title || C.location)}</b>${C.at ? ` · cập nhật ${esc(when(C.at))}` : ''}<button class="sm" data-r="sync">Cập nhật ngay</button><button class="sm" data-r="change">Đổi địa điểm</button></div>`; return; }
      const auth = `<a class="sp-btn" href="/oauth/start?gbp=1">Cấp quyền Google Business Profile</a>`;
      q('[data-r=setup]').innerHTML = `<div class="note small">Xem lượt hiển thị trên Google Maps / Tìm kiếm, lượt gọi, chỉ đường, đánh giá mới (báo Telegram khi có đánh giá ≤ 3 sao) và trả lời đánh giá ngay tại đây.
        <ol><li>Bấm "Cấp quyền Google Business Profile", đăng nhập đúng tài khoản Google đang quản lý hồ sơ doanh nghiệp (chỉ cần làm 1 lần cho cả hệ thống).</li>
        <li>Trong Google Cloud của OAuth Client, bật: My Business Account Management API, My Business Business Information API, Business Profile Performance API (và xin quyền truy cập Business Profile API nếu Google yêu cầu).</li>
        <li>Bấm "Tìm địa điểm" rồi chọn hồ sơ của dự án này.</li></ol>
        ${C.scope === false ? '<div class="p-lvl warn">Tài khoản Google đã kết nối chưa có quyền Google Business Profile.</div>' : ''}
        <div class="sp-row">${auth}<button class="sm" data-r="find">Tìm địa điểm</button></div></div>
        ${st.locs ? (st.locs.length ? `<div class="tbl mt-2"><table><tr><th>Địa điểm</th><th>Địa chỉ</th><th></th></tr>${st.locs.map((l, i) => `<tr><td>${esc(l.title)}</td><td class="small">${esc(l.address)}</td><td><button class="sm primary" data-pick="${i}">Chọn</button></td></tr>`).join('')}</table></div>` : empty('Tài khoản Google này chưa quản lý hồ sơ doanh nghiệp nào.')) : ''}`;
    },
    async load(root, ctx, st) {
      const q = (s) => root.querySelector(s), d = st.d = await api(B() + 'seo/local?' + ctx.q());
      st.change = false; this.renderSetup(root, st);
      for (const r of ['notes', 'kpi', 'chart', 'acts', 'kw', 'revSum', 'revs']) q(`[data-r=${r}]`).innerHTML = '';
      if (!d.cfg.location) return;
      q('[data-r=notes]').innerHTML = P.H.lv(d.notes);
      if (!d.ready) { q('[data-r=kpi]').innerHTML = empty('Chưa có số liệu — bấm "Cập nhật ngay" (Google chậm 2–3 ngày).'); }
      else {
        const T = d.totals, M = d.metrics, Pm = d.prev;
        q('[data-r=kpi]').innerHTML = k('Lượt hiển thị', num(T.impressions), delta(T.impressions, T.prevImpressions) + ` · Maps ${num(T.maps)}`) + k('Khách hành động', num(T.actions), delta(T.actions, T.prevActions))
          + k('Bấm gọi', num(M.CALL_CLICKS || 0), delta(M.CALL_CLICKS, Pm.CALL_CLICKS)) + k('Hỏi đường', num(M.BUSINESS_DIRECTION_REQUESTS || 0), delta(M.BUSINESS_DIRECTION_REQUESTS, Pm.BUSINESS_DIRECTION_REQUESTS))
          + k('Vào website', num(M.WEBSITE_CLICKS || 0), delta(M.WEBSITE_CLICKS, Pm.WEBSITE_CLICKS));
        q('[data-r=chart]').innerHTML = d.daily.length ? `<div class="small muted mt-2">Lượt hiển thị theo ngày (${esc(d.range.from)} → ${esc(d.range.to)})</div>` + spark(d.daily.map((x) => x.impressions), 'Lượt hiển thị theo ngày') : '';
        q('[data-r=acts]').innerHTML = `<table><tr><th>Chỉ số</th><th class="num">Kỳ này</th><th class="num">Kỳ trước</th></tr>${Object.entries(d.labels).map(([key, l]) => `<tr><td>${esc(l)}</td><td class="num">${num(M[key] || 0)}</td><td class="num">${num(Pm[key] || 0)}</td></tr>`).join('')}</table>`;
      }
      q('[data-r=kw]').innerHTML = d.keywords.length ? `<table><tr><th>Từ khóa</th><th class="num">Lượt hiển thị</th></tr>${d.keywords.slice(0, 25).map((x) => `<tr><td class="wrap">${esc(x.keyword)}</td><td class="num">${x.value != null ? num(x.value) : `< ${num(x.threshold)}`}</td></tr>`).join('')}</table><div class="small muted">${esc(d.keywords[0].month.replace('..', ' → '))}</div>` : empty('Chưa có.');
      const RV = d.reviews;
      q('[data-r=revSum]').innerHTML = `<div class="p-kpis">${k('Điểm trung bình', RV.average != null ? `${(Math.round(RV.average * 10) / 10).toLocaleString('vi-VN')} ★` : '–', `${num(RV.total)} đánh giá`)}${k('Chưa trả lời', num(RV.unreplied), '')}${k('30 ngày qua', num(RV.last30), 'đánh giá mới')}</div>`
        + `<div class="small">${RV.dist.map((x) => `${x.stars}★: ${num(x.n)}`).join(' · ')}</div>`;
      q('[data-r=revs]').innerHTML = RV.items.length ? RV.items.map((r) => `<div class="sp-rev">${stars(r.rating)} <span class="small muted">${esc(r.author || 'Khách')} · ${esc((r.created || '').slice(0, 10))}</span><div>${esc(r.comment || '(không có nội dung)')}</div>
        ${r.replied ? `<div class="small muted">↪ Đã trả lời: ${esc(r.reply)}</div>` : `<textarea aria-label="Trả lời đánh giá" placeholder="Viết trả lời…"></textarea><div class="sp-row"><button class="sm" data-tpl="${r.rating || 5}">Dùng mẫu</button><button class="sm primary" data-reply="${esc(r.id)}">Gửi trả lời</button></div>`}</div>`).join('') : empty('Chưa có đánh giá (cần chọn địa điểm có tài khoản).');
    },
  });
})();
