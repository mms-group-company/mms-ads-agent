/* 📈 SEO theo từ khóa (Search Console) → trang SEO, tab Từ khóa.
   API: GET /api/growth/seokw?from&to, POST /api/growth/seokw/track|untrack { query }, POST /api/growth/seo/settings { weekly }, POST /api/growth/seo/report */
(function () {
  'use strict';
  const P = window.AGParts, { esc, api, busy, toast, num, delta } = P.H;
  const pct1 = (x) => (x == null ? '–' : (Math.round(x * 1000) / 10).toLocaleString('vi-VN') + '%');
  const pos = (x) => (x == null ? '–' : x.toLocaleString('vi-VN'));
  // Vị trí: số nhỏ hơn là tốt hơn → mũi tên lên khi lên hạng
  const mv = (c) => (c == null ? '' : Math.abs(c) < 0.5 ? '<span class="muted">=</span>' : `<span class="${c > 0 ? 'p-up' : 'p-down'}">${c > 0 ? '▲' : '▼'} ${Math.abs(c).toLocaleString('vi-VN')}</span>`);
  const spark = (series) => {
    const pts = series.filter((s) => s[1] != null); if (pts.length < 2) return '<span class="muted small">chưa đủ dữ liệu</span>';
    const W = 140, H = 34, max = Math.max(...pts.map((p) => p[1])), min = Math.min(...pts.map((p) => p[1])), sp = Math.max(1, max - min);
    const xy = pts.map((p, i) => `${Math.round(i / (pts.length - 1) * W)},${Math.round(2 + (p[1] - min) / sp * (H - 4))}`).join(' ');
    return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Vị trí từ ${pts[0][1]} đến ${pts[pts.length - 1][1]}"><polyline fill="none" stroke="var(--accent)" stroke-width="2" points="${xy}"/></svg>`;
  };
  const css = `.kw-opp{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px}.kw-opp>div{border:1px solid var(--line);border-radius:8px;padding:10px 12px;min-width:0}
    .kw-opp h3{margin:0 0 4px}.kw-opp li{margin:6px 0;font-size:13px}.kw-opp li .s{color:var(--muted);font-size:12px}.kw-add{display:flex;gap:8px;flex-wrap:wrap}.kw-add input{flex:1;min-width:180px}`;
  const st0 = document.createElement('style'); st0.textContent = css; document.head.appendChild(st0);
  const OPP = [['near', '🚀 Sắp lên top', 'Vị trí 4–20, nhiều lượt hiển thị: đẩy thêm một chút là có nhiều click.'], ['lowCtr', '✍️ CTR thấp so với vị trí', 'Đã ở trang 1 nhưng ít người bấm: viết lại title & mô tả.'],
    ['drop', '📉 Đang tụt hạng', 'Tụt ≥ 3 bậc so với kỳ trước.'], ['fresh', '✨ Từ khóa mới xuất hiện', 'Kỳ trước chưa có, giờ đã có người tìm.']];

  P.def('seokw', {
    html: `<div class="p-src"></div>
      <h2>📈 Thứ hạng từ khóa trên Google (Search Console)</h2>
      <div class="p-kpis" data-r="kpi"></div>
      <h2 class="mt-4">Cơ hội nhanh <span class="small muted" data-r="oppTotal"></span></h2>
      <div class="kw-opp" data-r="opp"></div>
      <h2 class="mt-4">Thứ hạng theo tuần <span class="small muted" data-r="rkLast"></span></h2>
      <p class="muted small">Tất cả từ khóa trên Search Console, mỗi tuần = 7 ngày (số liệu Google chậm 2–3 ngày). So tuần gần nhất với tuần trước.</p>
      <div data-r="rkNotes"></div>
      <div class="tbl" data-r="rkWeeks"></div>
      <div class="kw-opp mt-3" data-r="rkMoves"></div>
      <h2 class="mt-4">Từ khóa đang theo dõi</h2>
      <p class="muted small">Vị trí trung bình 7 ngày có số liệu gần nhất so với 7 ngày trước đó; biểu đồ 90 ngày (càng thấp càng tốt). Báo Telegram khi lên / xuống ≥ 3 bậc.</p>
      <div class="kw-add"><input data-r="kw" placeholder="Nhập từ khóa muốn theo dõi, vd: thiết kế website" aria-label="Từ khóa muốn theo dõi" maxlength="120"><button class="primary" data-r="add">Theo dõi</button></div>
      <div class="tbl mt-2" data-r="tracked"></div>
      <h2 class="mt-4">Báo cáo SEO hằng tuần</h2>
      <div class="row"><label><input type="checkbox" data-r="weekly"> Gửi Telegram mỗi thứ Năm 9h: điểm 200 yếu tố các trang đang theo dõi, từ khóa lên / xuống hạng, cơ hội mới</label>
        <button class="sm" data-r="report">Gửi báo cáo ngay</button></div>
      <div class="small muted mt-1" data-r="mon"></div>
      <h2 class="mt-4">Tất cả từ khóa <span class="small muted" data-r="count"></span></h2>
      <input data-r="filter" placeholder="Lọc từ khóa…" aria-label="Lọc từ khóa" style="max-width:320px">
      <div class="tbl mt-2" data-r="all"></div>`,
    init(root, ctx, st) {
      const q = (s) => root.querySelector(s), reload = () => this.load(root, ctx, st);
      const track = (query) => api(P.H.base() + '/api/growth/seokw/track', { query });
      q('[data-r=add]').onclick = (e) => busy(e.target, async () => { const v = q('[data-r=kw]').value.trim(); if (!v) throw new Error('Nhập từ khóa'); await track(v); q('[data-r=kw]').value = ''; toast('Đã thêm vào danh sách theo dõi'); await reload(); });
      q('[data-r=filter]').oninput = () => this.renderAll(root, st);
      q('[data-r=weekly]').onchange = (e) => busy(e.target, async () => { await api(P.H.base() + '/api/growth/seo/settings', { weekly: e.target.checked }); toast(e.target.checked ? 'Đã bật báo cáo SEO hằng tuần' : 'Đã tắt báo cáo SEO hằng tuần'); });
      q('[data-r=report]').onclick = (e) => busy(e.target, async () => { const r = await api(P.H.base() + '/api/growth/seo/report', {}); toast(r.report ? 'Đã gửi báo cáo SEO qua Telegram' : 'Chưa có trang hay từ khóa nào đang theo dõi'); if (r.report) await reload(); });
      root.addEventListener('click', (e) => {
        const t = e.target.closest('[data-track]'), u = e.target.closest('[data-untrack]'), g = e.target.closest('[data-task]');
        if (t) busy(t, async () => { await track(t.dataset.track); toast(`Đang theo dõi "${t.dataset.track}"`); await reload(); });
        if (u) busy(u, async () => { await api(P.H.base() + '/api/growth/seokw/untrack', { query: u.dataset.untrack }); await reload(); });
        if (g) busy(g, async () => {
          const [k, i] = g.dataset.task.split(':'), x = st.d.opportunities[k][Number(i)], name = OPP.find((o) => o[0] === k)[1].replace(/^\S+\s/, '');
          await api(P.H.base() + '/api/growth/task', { title: `SEO – ${name}: "${x.query}"`, detail: `Vị trí ${x.pos}, ${x.impr} lượt hiển thị, ${x.clicks} click. ${x.advice}. Lợi ích ước tính: ${x.gain} click/tháng.`, tab: 'seokw', priority: x.gain >= 30 ? 'cao' : 'trung bình' });
          toast('Đã giao việc — xem ở Việc cần làm');
        });
      });
    },
    async load(root, ctx, st) {
      const q = (s) => root.querySelector(s), d = st.d = await api(P.H.base() + '/api/growth/seokw?' + ctx.q());
      P.H.sources(root, d.connected);
      q('[data-r=weekly]').checked = d.weekly;
      q('[data-r=mon]').innerHTML = d.monitored.length ? `Trang chấm lại hằng tuần: ${d.monitored.map((m) => esc(m.url.replace(/^https?:\/\//, ''))).join(' · ')}` : 'Chưa có trang nào được chấm lại hằng tuần — bật "Theo dõi trang này" ở tab Chấm 200 yếu tố.';
      if (!d.ready.gsc) {
        q('[data-r=kpi]').innerHTML = `<div class="note">Cần kết nối Google Search Console ở <a href="${P.H.base()}/start">Kết nối</a> để xem thứ hạng từ khóa (số liệu theo ngày, tối đa 16 tháng).</div>`;
        for (const r of ['opp', 'all']) q(`[data-r=${r}]`).innerHTML = '';
      } else {
        const T = d.totals, V = d.prev;
        const k = (l, v, d2) => `<div class="p-kpi"><div class="l">${l}</div><div class="v">${v}</div><div class="small">${d2 || ''}</div></div>`;
        q('[data-r=kpi]').innerHTML = k('Click tự nhiên', num(T.clicks), delta(T.clicks, V.clicks)) + k('Lượt hiển thị', num(T.impr), delta(T.impr, V.impr)) + k('CTR', pct1(T.ctr), delta(T.ctr, V.ctr))
          + k('Vị trí trung bình', pos(T.pos), V.pos != null && T.pos != null ? mv(Math.round((V.pos - T.pos) * 10) / 10) : '') + k('Từ khóa top 3', num(T.top3), delta(T.top3, V.top3)) + k('Từ khóa top 10', num(T.top10), delta(T.top10, V.top10));
        const O = d.opportunities;
        q('[data-r=oppTotal]').textContent = O.total ? `· ≈ ${num(O.total)} click tự nhiên/tháng có thể thêm` : '';
        q('[data-r=opp]').innerHTML = OPP.map(([key, title, hint]) => `<div><h3>${title} <span class="small muted">(${O[key].length})</span></h3><div class="small muted">${hint}</div>
          ${O[key].length ? `<ul style="padding-left:16px;margin:6px 0 0">${O[key].slice(0, 8).map((x, i) => `<li><b>${esc(x.query)}</b> · vị trí ${pos(x.pos)}${x.prevPos != null && key === 'drop' ? ` (trước ${pos(x.prevPos)})` : ''} · ${num(x.impr)} hiển thị · CTR ${pct1(x.ctr)}
            <div class="s">${esc(x.advice)}${x.gain ? ` · <b>${key === 'drop' ? 'đang mất' : '+'}≈ ${num(x.gain)} click/tháng</b>` : ''}</div>
            <div class="row" style="gap:4px;margin-top:2px">${x.tracked ? '<span class="badge b-blue">Đang theo dõi</span>' : `<button class="sm" data-track="${esc(x.query)}">Theo dõi</button>`}<button class="sm" data-task="${key}:${i}">Giao việc</button></div></li>`).join('')}</ul>` : '<div class="empty">Không có.</div>'}</div>`).join('');
      }
      this.renderRank(root, d.rankWeekly);
      q('[data-r=tracked]').innerHTML = d.tracked.length ? `<table><tr><th>Từ khóa</th><th class="num">Vị trí 7 ngày</th><th class="num">Thay đổi</th><th class="num">Tốt nhất 90 ngày</th><th class="num">Click 28 ngày</th><th>90 ngày</th><th></th></tr>
        ${d.tracked.map((t) => `<tr><td class="wrap"><b>${esc(t.query)}</b>${t.by ? `<div class="small muted">${esc(t.by)}</div>` : ''}</td><td class="num">${t.pos != null ? pos(t.pos) : '<span class="muted small">chưa có trên Google</span>'}</td><td class="num">${mv(t.change)}</td>
          <td class="num">${pos(t.best)}</td><td class="num">${num(t.clicks28)}</td><td>${spark(t.series)}</td><td><button class="sm" data-untrack="${esc(t.query)}">Bỏ theo dõi</button></td></tr>`).join('')}</table>` : '<div class="empty">Chưa theo dõi từ khóa nào — thêm ở ô trên hoặc bấm "Theo dõi" trong bảng.</div>';
      this.renderAll(root, st);
    },
    renderRank(root, R) {
      const q = (s) => root.querySelector(s);
      if (!R || !R.weeks.length) { q('[data-r=rkWeeks]').innerHTML = '<div class="empty">Chưa có số liệu Search Console theo ngày.</div>'; q('[data-r=rkMoves]').innerHTML = q('[data-r=rkNotes]').innerHTML = ''; return; }
      q('[data-r=rkLast]').textContent = `· số liệu tới ${R.last.split('-').reverse().join('/')}`;
      q('[data-r=rkNotes]').innerHTML = R.notes.map((n) => `<div class="p-lvl ${esc(n.level)}">${esc(n.text)}</div>`).join('');
      const W = [...R.weeks].reverse(), dm = (a, b) => (b == null ? '' : a === b ? '' : ` <span class="small ${a > b ? 'p-up' : 'p-down'}">${a > b ? '+' : ''}${num(a - b)}</span>`);
      const dd = (ymd) => ymd.slice(8, 10) + '/' + ymd.slice(5, 7);
      q('[data-r=rkWeeks]').innerHTML = `<table><thead><tr><th>Tuần</th><th class="num">Top 3</th><th class="num">Top 10</th><th class="num">Top 20</th><th class="num">Số từ khóa</th><th class="num">Click</th><th class="num">Hiển thị</th><th class="num">Vị trí TB</th></tr></thead><tbody data-more="6">
        ${W.map((w, i) => { const p = W[i + 1]; return `<tr><td>${dd(w.from)} – ${dd(w.to)}</td><td class="num">${num(w.top3)}${dm(w.top3, p?.top3)}</td><td class="num">${num(w.top10)}${dm(w.top10, p?.top10)}</td><td class="num">${num(w.top20)}${dm(w.top20, p?.top20)}</td>
          <td class="num">${num(w.count)}</td><td class="num">${num(w.clicks)}${dm(w.clicks, p?.clicks)}</td><td class="num">${num(w.impr)}</td><td class="num">${pos(w.pos)}</td></tr>`; }).join('')}</tbody></table>`;
      const box = (title, hint, L) => `<div><h3>${title} <span class="small muted">(${L.length})</span></h3><div class="small muted">${hint}</div>${L.length ? `<ul style="padding-left:16px;margin:6px 0 0">${L.slice(0, 10).map((x) => `<li><b>${esc(x.query)}</b> · ${pos(x.prevPos)} → ${pos(x.pos)} ${mv(x.change)}<div class="s">${num(x.impr)} hiển thị · ${num(x.clicks)} click (tuần trước ${num(x.prevClicks)})</div></li>`).join('')}</ul>` : '<div class="empty">Không có.</div>'}</div>`;
      const any = R.winners.length + R.losers.length + R.enteredTop10.length + R.leftTop10.length;
      q('[data-r=rkMoves]').innerHTML = !any ? '<div class="small muted">Tuần này không có từ khóa nào lên / xuống ≥ 2 bậc hay vào / rời top 10.</div>' : box('Lên hạng', 'Lên ≥ 2 bậc so với tuần trước.', R.winners) + box('Xuống hạng', 'Tụt ≥ 2 bậc: kiểm tra trang, nội dung, đối thủ.', R.losers)
        + box('Vào top 10', 'Tuần trước ở trang 2 trở đi.', R.enteredTop10) + box('Rơi khỏi top 10', 'Tuần trước ở trang 1.', R.leftTop10);
    },
    renderAll(root, st) {
      const d = st.d; if (!d?.ready.gsc) return;
      const f = (root.querySelector('[data-r=filter]').value || '').toLowerCase().trim();
      const L = d.keywords.filter((k) => !f || k.query.includes(f));
      root.querySelector('[data-r=count]').textContent = `(${num(d.totals.count)})`;
      root.querySelector('[data-r=all]').innerHTML = L.length ? `<table><tr><th>Từ khóa</th><th class="num">Click</th><th class="num">Hiển thị</th><th class="num">CTR</th><th class="num">Vị trí</th><th class="num">So kỳ trước</th><th></th></tr>
        ${L.slice(0, 200).map((k) => `<tr><td class="wrap">${esc(k.query)}</td><td class="num">${num(k.clicks)}</td><td class="num">${num(k.impr)}</td><td class="num">${pct1(k.ctr)}</td><td class="num">${pos(k.pos)}</td>
          <td class="num">${k.prevPos == null ? '<span class="badge b-blue">Mới</span>' : mv(k.change)}</td><td>${k.tracked ? '<span class="small muted">Đang theo dõi</span>' : `<button class="sm" data-track="${esc(k.query)}">Theo dõi</button>`}</td></tr>`).join('')}</table>${L.length > 200 ? `<p class="small muted">Hiện 200/${L.length} — dùng ô lọc để tìm.</p>` : ''}` : '<div class="empty">Không có từ khóa nào.</div>';
    },
  });
})();
