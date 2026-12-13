/* 🏆 Chấm SEO theo 200 yếu tố xếp hạng của Google → Báo cáo · Số liệu chi tiết (tab SEO 200 yếu tố).
   API: GET /api/growth/seo200[?id=], POST /api/growth/seo200/run { url, keyword }, POST /api/growth/seo200/manual { id, status, note } */
(function () {
  'use strict';
  const P = window.AGParts, { esc, api, busy, toast, when } = P.H;
  const ST = { pass: ['✅', 'Đạt', 'b-green'], warn: ['🟡', 'Cần cải thiện', 'b-amber'], fail: ['❌', 'Chưa đạt', 'b-red'], na: ['➖', 'Không áp dụng', 'b-muted'], todo: ['⬜', 'Chưa đánh giá', 'b-muted'] };
  const color = (s) => (s == null ? 'var(--muted)' : s >= 80 ? 'var(--green)' : s >= 50 ? 'var(--amber)' : 'var(--red)');
  const css = `.s2-top{display:grid;grid-template-columns:170px minmax(0,1fr);gap:16px;align-items:center}
    .s2-ring{width:150px;height:150px;border-radius:50%;display:grid;place-items:center;text-align:center}
    .s2-ring>div{width:118px;height:118px;border-radius:50%;background:var(--card,#fff);display:grid;place-items:center;align-content:center}
    .s2-ring b{font-size:34px;line-height:1}.s2-g{display:grid;grid-template-columns:minmax(0,1fr) 54px;gap:4px 10px;align-items:center;font-size:13px}
    .s2-bar{height:8px;background:var(--soft,#f1f4f8);border-radius:4px;overflow:hidden}.s2-bar i{display:block;height:100%}
    .s2-form{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr) auto;gap:8px;align-items:end}.s2-form label{display:grid;gap:2px;min-width:0}
    .s2-fix{border:1px solid var(--line);border-radius:8px;padding:10px 12px;margin-bottom:8px}.s2-fix .v{font-size:12px;color:var(--muted)}
    .s2-grp summary{cursor:pointer;padding:8px 0}.s2-grp td.st{white-space:nowrap}.s2-grp select{max-width:170px}
    .s2-filter button{padding:5px 10px}.s2-filter button.on{background:var(--accent);color:#fff;border-color:var(--accent)}
    .s2-ai li{margin:2px 0}.s2-copy{font-family:inherit;background:var(--soft,#f1f4f8);border-radius:6px;padding:8px 10px;margin:4px 0 10px;overflow-wrap:anywhere}
    @media (max-width:700px){.s2-top,.s2-form{grid-template-columns:minmax(0,1fr)}}`;
  const st0 = document.createElement('style'); st0.textContent = css; document.head.appendChild(st0);

  P.def('seo200', {
    html: `<h2>🏆 Chấm điểm SEO theo 200 yếu tố xếp hạng của Google</h2>
      <p class="muted small">Hệ thống tự đo các yếu tố trên trang, kỹ thuật, tốc độ (PageSpeed), robots.txt, sitemap, Search Console, GA4. Các yếu tố không công cụ nào đo được từ bên ngoài
        (backlink, lịch sử tên miền, spam ngoài trang…) bạn tự đánh giá trong danh sách bên dưới. Điểm chỉ tính trên yếu tố đã có kết quả — xem thêm <b>độ phủ</b>.</p>
      <div class="s2-form">
        <label class="small">Địa chỉ trang<input data-r="url" type="url" list="s2Cands" placeholder="https://tenmien.vn/dich-vu" autocomplete="off"><datalist id="s2Cands" data-r="cands"></datalist></label>
        <label class="small">Từ khóa chính (để trống = từ khóa quảng cáo ra nhiều click nhất)<input data-r="kw" placeholder="vd: thiết kế website" maxlength="120"></label>
        <button class="primary" data-r="run">Chấm 200 yếu tố</button>
      </div>
      <div class="small muted mt-2" data-r="runNote"></div>
      <div class="mt-3" data-r="out"></div>`,
    init(root, ctx, st) {
      const q = (s) => root.querySelector(s);
      st.filter = 'auto'; // mặc định chỉ hiện yếu tố tự đo; yếu tố tự đánh giá ở bộ lọc riêng
      const render = () => this.render(root, st);
      q('[data-r=run]').onclick = (e) => busy(e.target, async () => {
        const url = q('[data-r=url]').value.trim();
        if (!/^https?:\/\/[^/]+\.[^/]+/i.test(url)) throw new Error('Nhập địa chỉ trang đầy đủ, bắt đầu bằng https://');
        q('[data-r=runNote]').textContent = 'Đang kiểm tra trang, robots.txt, sitemap, các trang mẫu và PageSpeed — thường mất 30–90 giây…';
        try { st.d = await api(P.H.base() + '/api/growth/seo200/run', { url, keyword: q('[data-r=kw]').value.trim() }); } finally { q('[data-r=runNote]').textContent = ''; }
        if (st.d.latest?.error && st.d.latest.score == null) toast(st.d.latest.error); else toast(`Xong: ${st.d.latest?.score ?? '–'}/100`);
        render();
      });
      root.addEventListener('click', (e) => {
        const f = e.target.closest('[data-f]'); if (f) { st.filter = f.dataset.f; render(); return; }
        const h = e.target.closest('[data-h]');
        if (h) busy(h, async () => { st.d = await api(P.H.base() + '/api/growth/seo200?id=' + h.dataset.h); render(); });
        const t = e.target.closest('[data-task]');
        if (t) busy(t, async () => {
          const a = st.d.latest, i = a.fixes[Number(t.dataset.task)];
          await api(P.H.base() + '/api/growth/task', { title: `SEO: ${i.name} — ${a.url.replace(/^https?:\/\//, '')}`.slice(0, 200), detail: `${i.v}\nCách sửa: ${i.fix}`, tab: 'seo200', priority: i.w >= 3 && i.s === 'fail' ? 'cao' : 'trung bình' });
          t.textContent = '✓ Đã giao'; t.dataset.done = '1'; toast('Đã giao việc — xem ở Việc cần làm');
        });
        const c = e.target.closest('[data-r=cmpRun]');
        if (c) busy(c, async () => {
          const comp = root.querySelector('[data-r=cmpUrl]').value.trim();
          if (!/^https?:\/\/[^/]+\.[^/]+/i.test(comp)) throw new Error('Nhập địa chỉ trang đối thủ đầy đủ, bắt đầu bằng https://');
          root.querySelector('[data-r=cmpNote]').textContent = 'Đang chấm trang đối thủ — thường mất 30–90 giây…';
          try { const r = await api(P.H.base() + '/api/growth/seo200/compare', { url: st.d.latest.url, competitor: comp, keyword: st.d.latest.keyword || '' }); st.d.compare = r.compare; st.cmpUrl = comp; }
          finally { const n = root.querySelector('[data-r=cmpNote]'); if (n) n.textContent = ''; }
          render();
        });
      });
      root.addEventListener('change', (e) => {
        const mo = e.target.closest('[data-r=monitor]'); if (!mo) return;
        busy(mo, async () => {
          const a = st.d.latest;
          st.d = await api(P.H.base() + '/api/growth/seo200/monitor', { url: a.url, keyword: a.keyword || '', on: mo.checked, audit: a.id });
          toast(mo.checked ? 'Sẽ chấm lại trang này mỗi thứ Năm và báo Telegram' : 'Đã bỏ theo dõi trang này'); render();
        });
      });
      root.addEventListener('change', (e) => {
        const m = e.target.closest('[data-m]'); if (!m) return;
        busy(m, async () => {
          st.d = await api(P.H.base() + '/api/growth/seo200/manual', { id: m.dataset.m, status: m.value, audit: st.d?.latest?.id || null });
          const open = [...root.querySelectorAll('details[data-g][open]')].map((d) => d.dataset.g);
          render();
          for (const g of open) { const d = root.querySelector(`details[data-g="${g}"]`); if (d) d.open = true; }
        });
      });
    },
    async load(root, ctx, st) {
      st.d = await api(P.H.base() + '/api/growth/seo200?' + ctx.q());
      const q = (s) => root.querySelector(s);
      q('[data-r=cands]').innerHTML = (st.d.candidates || []).map((u) => `<option value="${esc(u)}">`).join('');
      if (!q('[data-r=url]').value) q('[data-r=url]').value = st.d.latest?.url || st.d.candidates?.[0] || '';
      if (!q('[data-r=kw]').value && st.d.latest?.keyword) q('[data-r=kw]').value = st.d.latest.keyword;
      this.render(root, st);
    },
    render(root, st) {
      const d = st.d, a = d.latest || null, out = root.querySelector('[data-r=out]');
      const S = a && a.items ? a : d.manual; // chưa chấm trang nào: vẫn cho tự đánh giá
      if (a && a.error && !a.items) { out.innerHTML = `<div class="p-lvl bad">${esc(a.error)}</div>` + history(d); return; }
      const ring = (s) => `<div class="s2-ring" style="background:conic-gradient(${color(s)} ${(s || 0) * 3.6}deg,var(--soft,#eef1f5) 0)"><div><b style="color:${color(s)}">${s ?? '–'}</b><span class="small muted">/100</span></div></div>`;
      const top = a && a.items ? `<div class="s2-top">${ring(a.score)}<div>
          <div><b>${esc(a.url)}</b>${a.keyword ? ` · từ khóa <b>"${esc(a.keyword)}"</b>` : ' · <span class="p-down">chưa có từ khóa chính — các yếu tố từ khóa bị bỏ qua</span>'}</div>
          <div class="small muted">Chấm lúc ${when(a.created_at)} · đo tự động ${a.autoScore ?? '–'}/100 · độ phủ ${a.coverage}% trọng số · ${a.counts.pass} đạt · ${a.counts.warn} cần cải thiện · ${a.counts.fail} chưa đạt · ${a.counts.todo} chưa đánh giá · ${a.counts.na} không áp dụng${a.facts?.psi ? '' : ' · <span title="Google PageSpeed không trả kết quả">chưa có số liệu PageSpeed</span>'}</div>
          <div class="s2-g mt-2">${a.groups.map((g) => `<div>${esc(g.label)} <span class="muted small">(${g.total}${g.auto < g.total ? `, ${g.total - g.auto} tự đánh giá` : ''})</span><div class="s2-bar"><i style="width:${g.score ?? 0}%;background:${color(g.score)}"></i></div></div><b style="color:${color(g.score)}">${g.score ?? '–'}</b>`).join('')}</div>
        </div></div>` : `<div class="p-lvl info">Nhập địa chỉ trang và bấm <b>Chấm 200 yếu tố</b>. Trong lúc chờ có thể tự đánh giá ${S.items.filter((i) => !i.auto).length} yếu tố bên dưới.</div>`;
      const fixes = a && a.fixes?.length ? `<h3 class="mt-4">${Math.min(10, a.fixes.length)} việc tác động lớn nhất</h3><p class="small muted">Xếp theo số điểm có thể tăng × độ dễ làm. ${d.total} yếu tố đầy đủ ở cuối trang.</p>${a.fixes.slice(0, 10).map((i, n) => `<div class="s2-fix"><b>${n + 1}. ${ST[i.s][0]} ${esc(i.name)}</b> <span class="badge ${ST[i.s][2]}">${ST[i.s][1]}</span>${i.gain != null ? ` <span class="small muted">+${String(i.gain).replace('.', ',')} điểm · ${esc(i.ease)}</span>` : ''}
          <div class="v">${esc(i.v)}</div><div class="small mt-1">👉 ${esc(i.fix)}</div><button class="sm mt-1" data-task="${n}">Giao việc</button></div>`).join('')}` : '';
      const pv = a?.prev, dl = (x) => (x == null ? '' : x > 0 ? `<b class="p-up">+${x}</b>` : x < 0 ? `<b class="p-down">${x}</b>` : '<b class="muted">=</b>');
      const trend = a?.trend?.length >= 2 ? (() => { const T = a.trend, W = 220, H = 40, xy = T.map((t, i) => `${Math.round(i / (T.length - 1) * W)},${Math.round(H - 2 - t.score / 100 * (H - 4))}`).join(' ');
        return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Điểm ${T.length} lần chấm: ${T.map((t) => t.score).join(', ')}"><polyline fill="none" stroke="var(--accent)" stroke-width="2" points="${xy}"/></svg>`; })() : '';
      const since = a && a.items ? `<div class="p-grid2 mt-3"><div>${pv ? `<h3>So với lần chấm ${when(pv.created_at)}: ${pv.score ?? '–'} → ${a.score} ${dl(pv.delta)}</h3>
          ${pv.fixed.length ? `<div class="small"><b class="p-up">✅ Đã sửa ${pv.fixed.length}:</b> ${pv.fixed.slice(0, 8).map((x) => esc(x.name)).join(' · ')}</div>` : ''}
          ${pv.worse.length ? `<div class="small mt-1"><b class="p-down">❌ Mới lỗi ${pv.worse.length}:</b> ${pv.worse.slice(0, 8).map((x) => `${esc(x.name)} <span class="muted">(${esc(x.v)})</span>`).join(' · ')}</div>` : ''}
          ${!pv.fixed.length && !pv.worse.length ? '<div class="small muted">Không có yếu tố tự đo nào thay đổi.</div>' : ''}` : '<h3>Lần chấm đầu tiên của trang này</h3><div class="small muted">Chấm lại sau khi sửa để thấy yếu tố nào đã đạt.</div>'}
          ${trend ? `<div class="small muted mt-2">Điểm qua ${a.trend.length} lần chấm</div>${trend}` : ''}</div>
        <div><h3>Theo dõi trang này</h3><label class="small"><input type="checkbox" data-r="monitor"${a.monitored ? ' checked' : ''}> Chấm lại mỗi thứ Năm 9h, báo Telegram khi điểm đổi / có lỗi mới</label>
          ${d.monitored?.length ? `<div class="small muted mt-1">Đang theo dõi ${d.monitored.length}/5 trang${d.weekly ? '' : ' — <b>báo cáo hằng tuần đang tắt</b> (bật ở tab Từ khóa)'}</div>` : ''}</div></div>` : '';
      const C = d.compare, cmpRow = (x, mine) => `<tr><td class="wrap"><b>${esc(x.name)}</b><div class="small muted">trọng số ${x.w}</div></td><td><span class="badge ${ST[x.mine.s][2]}">${ST[x.mine.s][1]}</span><div class="small muted">${esc(x.mine.v)}</div></td>
          <td><span class="badge ${ST[x.theirs.s][2]}">${ST[x.theirs.s][1]}</span><div class="small muted">${esc(x.theirs.v)}</div></td>${mine ? '' : `<td class="small">${esc(x.fix)}</td>`}</tr>`;
      const cmp = a && a.items ? `<h3 class="mt-4">So sánh với đối thủ</h3><p class="small muted">Dán trang của đối thủ đang đứng trên bạn với cùng từ khóa — hệ thống chấm trang đó theo cùng 200 yếu tố và chỉ ra họ hơn bạn ở đâu.</p>
        <div class="s2-form" style="grid-template-columns:minmax(0,1fr) auto"><label class="small">Trang đối thủ<input data-r="cmpUrl" type="url" placeholder="https://doithu.vn/dich-vu" value="${esc(st.cmpUrl || C?.theirs.url || '')}"></label><button data-r="cmpRun">So sánh</button></div>
        <div class="small muted mt-1" data-r="cmpNote"></div>
        ${C ? `<div class="tbl mt-2"><table><tr><th></th><th class="num">Điểm</th><th class="num">Số từ</th><th class="num">Tốc độ ĐT</th><th class="num">Số H2</th><th>Schema</th></tr>
          ${[['Trang của bạn', C.mine], ['Đối thủ', C.theirs]].map(([l, x]) => `<tr><td class="wrap"><b>${l}</b><div class="small muted">${esc(x.url)}</div></td><td class="num"><b style="color:${color(x.score)}">${x.score ?? '–'}</b></td><td class="num">${x.words ?? '–'}</td><td class="num">${x.psi ?? '–'}</td><td class="num">${x.h2}</td><td class="small">${esc(x.schema.slice(0, 5).join(', ') || '–')}</td></tr>`).join('')}</table></div>
          <h3 class="mt-3">Đối thủ hơn bạn ở ${C.theyBetter.length} yếu tố</h3>${C.theyBetter.length ? `<div class="tbl"><table><tr><th>Yếu tố</th><th>Bạn</th><th>Đối thủ</th><th>Cách bắt kịp</th></tr>${C.theyBetter.slice(0, 25).map((x) => cmpRow(x)).join('')}</table></div>` : '<div class="empty">Không có — trang của bạn không kém ở yếu tố tự đo nào.</div>'}
          <details class="mt-2"><summary class="small">Bạn hơn đối thủ ở ${C.weBetter.length} yếu tố</summary><div class="tbl"><table><tr><th>Yếu tố</th><th>Bạn</th><th>Đối thủ</th></tr>${C.weBetter.map((x) => cmpRow(x, true)).join('')}</table></div></details>` : ''}` : '';
      const ai = a?.ai ? `<h3 class="mt-4">✨ Gợi ý viết lại (AI)</h3><div class="s2-ai"><p>${esc(a.ai.summary)}</p>
          <div class="small muted">Title</div><div class="s2-copy">${esc(a.ai.title)}</div>
          <div class="small muted">Meta description</div><div class="s2-copy">${esc(a.ai.description)}</div>
          <div class="small muted">H1</div><div class="s2-copy">${esc(a.ai.h1)}</div>
          <div class="p-grid2"><div><b class="small">Dàn ý H2 đề xuất</b><ol class="small">${a.ai.outline.map((x) => `<li>${esc(x)}</li>`).join('')}</ol></div>
          <div><b class="small">Nội dung còn thiếu</b><ul class="small">${a.ai.content_gaps.map((x) => `<li>${esc(x)}</li>`).join('')}</ul><b class="small">Câu hỏi nên trả lời</b><ul class="small">${a.ai.faq.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div></div></div>`
        : a && a.items && !d.ai ? '<div class="note small mt-3">Nhập API key Claude trong Trợ lý AI để nhận gợi ý viết lại title, mô tả, H1 và dàn ý nội dung.</div>' : a?.error ? `<div class="p-lvl warn mt-3">${esc(a.error)}</div>` : '';
      const F = { auto: 'Tự đo', all: 'Tất cả', bad: 'Chưa đạt & cần cải thiện', todo: 'Chưa tự đánh giá', manual: 'Tự đánh giá' };
      const keep = (i) => st.filter === 'all' || (st.filter === 'auto' && (i.auto || !(a && a.items))) || (st.filter === 'bad' && (i.s === 'fail' || i.s === 'warn')) || (st.filter === 'todo' && i.s === 'todo') || (st.filter === 'manual' && !i.auto);
      const groups = Object.entries(d.groups).map(([g, label]) => {
        const L = S.items.filter((i) => i.g === g && keep(i)); if (!L.length) return '';
        const G = S.groups.find((x) => x.key === g);
        return `<details class="s2-grp" data-g="${g}"${!['all', 'auto'].includes(st.filter) ? ' open' : ''}><summary><b>${esc(label)}</b> <span class="small muted">${G.score ?? '–'}/100 · ${L.length} yếu tố</span></summary><div class="tbl"><table>
          <tr><th>Yếu tố</th><th>Kết quả</th><th>Đo được / ghi chú</th><th>Cách tối ưu</th></tr>
          ${L.map((i) => `<tr><td class="wrap"><b>${esc(i.name)}</b><div class="small muted">${i.id.toUpperCase()} · trọng số ${i.w}${i.auto ? ' · tự đo' : ''}</div></td>
            <td class="st">${i.auto ? `<span class="badge ${ST[i.s][2]}">${ST[i.s][0]} ${ST[i.s][1]}</span>` : `<select data-m="${esc(i.id)}" aria-label="Tự đánh giá: ${esc(i.name)}">${['todo', 'pass', 'warn', 'fail', 'na'].map((s) => `<option value="${s}"${i.s === s ? ' selected' : ''}>${ST[s][0]} ${ST[s][1]}</option>`).join('')}</select>`}</td>
            <td class="small">${esc(i.v)}${i.by ? `<div class="muted">${esc(i.by)}</div>` : ''}</td><td class="small">${esc(i.fix)}</td></tr>`).join('')}</table></div></details>`;
      }).join('');
      out.innerHTML = top + fixes + since + ai + cmp + `<h3 class="mt-4">Toàn bộ ${d.total} yếu tố <span class="small muted">(${d.autoTotal} tự đo · ${d.total - d.autoTotal} tự đánh giá)</span></h3>
        <div class="row s2-filter mb-2">${Object.entries(F).map(([k, l]) => `<button class="sm${st.filter === k ? ' on' : ''}" data-f="${k}" aria-pressed="${st.filter === k}">${l}</button>`).join('')}</div>${groups || '<div class="empty">Không có yếu tố nào.</div>'}` + history(d);
    },
  });
  function history(d) {
    if (!d.history?.length) return '';
    return `<h3 class="mt-4">Lần chấm trước</h3><div class="tbl"><table><tr><th>Lúc</th><th>Trang</th><th>Từ khóa</th><th class="num">Điểm</th><th class="num">Độ phủ</th><th></th></tr>
      ${d.history.map((h) => `<tr><td>${when(h.created_at)}</td><td class="wrap small">${esc(h.url)}</td><td class="small">${esc(h.keyword || '')}${h.trigger === 'weekly' ? ' <span class="badge b-blue">tự động</span>' : ''}</td><td class="num"><b style="color:${color(h.score)}">${h.score ?? '–'}</b>${h.error && h.score == null ? ' <span class="small p-down">lỗi</span>' : ''}</td><td class="num">${h.coverage != null ? h.coverage + '%' : '–'}</td>
        <td><button class="sm" data-h="${h.id}">Xem</button></td></tr>`).join('')}</table></div>`;
  }
})();
