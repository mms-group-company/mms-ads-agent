/* Gộp chức năng trùng (rà soát UX 12/2026): mỗi việc một chỗ, đủ thông số như cũ.
   - 'kpiTargets': mục tiêu từng chỉ số + ghim + cảnh báo Telegram + tên thương hiệu.
     Trước ở Chỉ số chính → tab "Mục tiêu & cảnh báo"; nay nằm chung với Mục tiêu tháng (Lợi nhuận & mục tiêu).
   - 'kpiBreakdown': chỉ số đến doanh thu theo chiến dịch / thiết bị / kênh (đơn, tỉ lệ chốt, doanh thu, ROAS, ROAS khi chín…).
     Trước ở Chỉ số chính → tab "Theo chiến dịch / thiết bị / kênh"; nay nằm trong Số liệu chi tiết.
   API giữ nguyên: /api/kpi, /api/kpi/settings, /api/kpi/breakdown. */
(function () {
  'use strict';
  const P = window.AGParts, { esc, api, toast } = P.H;
  const SRC = { user: 'Bạn đặt', goal: 'mục tiêu tháng', default: 'khuyến nghị' };
  const err = (e) => { if (e.message !== 'login') toast(e.message); };

  P.def('kpiTargets', {
    html: `<h2>Mục tiêu từng chỉ số & cảnh báo</h2>
      <p class="muted small" style="margin-top:-4px">Ngưỡng cho từng chỉ số trên trang <a href="${P.H.base()}/kpi">Chỉ số chính</a>. Để trống = dùng <b>mức khuyến nghị</b>; riêng khách, chi phí/khách, đơn, doanh thu lấy từ <b>mục tiêu tháng</b> ở trên (quy theo số ngày đang xem). Chỉ số theo % thì nhập số phần trăm (ví dụ 5 = 5%). Cột "Hiện tại" tính 30 ngày qua.</p>
      <label class="row mb-3"><input type="checkbox" data-r="alert"> <span>Báo Telegram lúc 9h sáng khi chỉ số ghim / có mục tiêu / lỗi kỹ thuật <b>chưa đạt</b> (tính 7 ngày qua)</span></label>
      <div class="row mb-3"><label class="small" for="kpiBrand"><b>Tên thương hiệu</b> (cách nhau dấu phẩy, không cần dấu tiếng Việt — dùng cho "Lượt tìm tên thương hiệu", "Chi phí cho từ khóa thương hiệu" và phân loại cụm từ):</label>
        <input id="kpiBrand" data-r="brand" class="text" placeholder="vd: binh minh, nha khoa binh minh, bmdental"><button class="sm" data-r="brandSave">Lưu</button></div>
      <div class="tbl"><table>
        <thead><tr><th>Ghim</th><th>Chỉ số</th><th class="num">Hiện tại (30 ngày)</th><th>Mục tiêu đang dùng</th><th>Thấp nhất</th><th>Cao nhất</th><th></th></tr></thead>
        <tbody data-r="rows"><tr><td colspan="7" class="muted">Đang tải…</td></tr></tbody>
      </table></div>
      <button class="sm mt-2" data-r="all" hidden></button>`,
    init(root, c, st) {
      const q = (s) => root.querySelector(s);
      st.save = async (body) => { const j = await api(P.H.base() + '/api/kpi/settings', body); st.d.settings = j.settings; return j; };
      st.reload = () => P.H.api(P.H.base() + '/api/kpi?trend=0&' + c.q()).then((d) => { st.d = d; st.render(); });
      st.render = () => {
        const d = st.d;
        q('[data-r=alert]').checked = !!d.settings.alert;
        q('[data-r=brand]').value = (d.settings.brand || []).join(', ');
        const unit = (x) => x.fmt === 'pct' ? '%' : x.fmt === 'money' ? '₫' : '';
        const show = (x, v) => v == null ? '' : x.fmt === 'pct' ? +(v * 100).toFixed(2) : +Number(v).toFixed(2);
        let last = '';
        // Mặc định chỉ hiện chỉ số đang ghim / có mục tiêu (≈ 70 chỉ số làm trang dài hàng chục màn hình trên điện thoại)
        const key = (x) => x.pinned || d.settings.targets[x.id] || x.target?.source === 'goal' || x.status === 'bad' || x.status === 'warn';
        const list = st.all ? d.items : d.items.filter(key), hiddenN = d.items.length - d.items.filter(key).length;
        const ab = q('[data-r=all]'); ab.hidden = !hiddenN; ab.textContent = st.all ? 'Chỉ hiện chỉ số đang ghim, có mục tiêu riêng hoặc chưa đạt' : `Hiện tất cả ${d.items.length} chỉ số (thêm ${hiddenN} chỉ số đang ổn hoặc chưa có số)`;
        q('[data-r=rows]').innerHTML = list.map((x) => {
          const g = d.groups.find((y) => y.id === x.group), head = g.id !== last ? `<tr><td colspan="7"><b>${esc(g.label)}</b></td></tr>` : ''; last = g.id;
          const u = d.settings.targets[x.id] || {};
          return head + `<tr data-id="${x.id}"><td><input type="checkbox" class="tp" ${x.pinned ? 'checked' : ''} aria-label="Ghim ${esc(x.label)}"></td><td>${esc(x.label)}</td><td class="num">${esc(x.text)}</td>
            <td class="small">${x.targetText ? `${esc(x.targetText)} <span class="muted">(${SRC[x.target.source]})</span>` : '<span class="muted">—</span>'}</td>
            <td><input type="number" step="any" min="0" class="tmin" value="${show(x, u.min)}" placeholder="${unit(x)}" aria-label="Mục tiêu tối thiểu — ${esc(x.label)}"></td>
            <td><input type="number" step="any" min="0" class="tmax" value="${show(x, u.max)}" placeholder="${unit(x)}" aria-label="Mục tiêu tối đa — ${esc(x.label)}"></td>
            <td><button class="sm tsave">Lưu</button></td></tr>`;
        }).join('');
      };
      q('[data-r=all]').onclick = () => { st.all = !st.all; st.render(); };
      q('[data-r=alert]').onchange = async (e) => { try { await st.save({ alert: e.target.checked }); toast(e.target.checked ? 'Đã bật cảnh báo Telegram' : 'Đã tắt cảnh báo'); } catch (er) { err(er); } };
      q('[data-r=brandSave]').onclick = async () => { try { await st.save({ brand: q('[data-r=brand]').value }); toast('Đã lưu tên thương hiệu'); await st.reload(); } catch (er) { err(er); } };
      q('[data-r=rows]').addEventListener('click', async (e) => {
        const b = e.target.closest('.tsave'); if (!b) return;
        const tr = b.closest('tr');
        b.disabled = true;
        try { await st.save({ target: { id: tr.dataset.id, min: tr.querySelector('.tmin').value, max: tr.querySelector('.tmax').value } }); toast('Đã lưu mục tiêu'); await st.reload(); }
        catch (er) { err(er); } finally { b.disabled = false; }
      });
      q('[data-r=rows]').addEventListener('change', async (e) => {
        if (!e.target.classList.contains('tp')) return;
        const ids = [...root.querySelectorAll('[data-r=rows] tr[data-id]')].filter((tr) => tr.querySelector('.tp').checked).map((tr) => tr.dataset.id);
        if (ids.length > 12) { e.target.checked = false; return toast('Tối đa 12 chỉ số ghim'); }
        try { await st.save({ pinned: ids }); toast('Đã cập nhật chỉ số ghim'); } catch (er) { err(er); }
      });
    },
    load(root, c, st) { return st.reload(); },
  });

  P.def('kpiBreakdown', {
    html: `<div class="row" style="justify-content:space-between">
        <h2 style="margin:0">Từ quảng cáo đến doanh thu</h2>
        <div class="row" data-r="dims"><button data-dim="campaign" class="primary">Chiến dịch</button><button data-dim="device">Thiết bị</button><button data-dim="channel">Kênh</button></div>
      </div>
      <p class="muted small" data-r="note"></p>
      <div data-r="notes"></div>
      <div class="tbl"><table data-r="tbl"></table></div>
      <p class="muted small">Ô xanh / đỏ = tốt hơn / kém hơn trung bình từ 30% trở lên (chỉ tô dòng chiếm ≥ 5% chi phí hoặc có ≥ 5 khách).</p>`,
    init(root, c, st) {
      st.dim = 'campaign';
      root.querySelector('[data-r=dims]').addEventListener('click', (e) => {
        const b = e.target.closest('[data-dim]'); if (!b) return;
        st.dim = b.dataset.dim; this.load(root, c, st).catch(err);
      });
    },
    async load(root, c, st) {
      const q = (s) => root.querySelector(s), DIM = st.dim;
      q('[data-r=tbl]').innerHTML = '<tr><td class="muted">Đang tính…</td></tr>';
      const d = await api(P.H.base() + '/api/kpi/breakdown?dim=' + DIM + '&' + c.q());
      root.querySelectorAll('[data-dim]').forEach((b) => { b.classList.toggle('primary', b.dataset.dim === DIM); b.setAttribute('aria-pressed', String(b.dataset.dim === DIM)); });
      q('[data-r=note]').textContent = d.note || '';
      q('[data-r=notes]').innerHTML = (d.notes || []).map((n) => `<div class="p-lvl ${esc(n.level)}">${esc(n.text)}</div>`).join('');
      const money = (v) => v == null ? '–' : Math.round(v).toLocaleString('vi-VN') + ' ₫', pc = (v) => v == null ? '–' : (v * 100).toLocaleString('vi-VN', { maximumFractionDigits: v < 0.1 ? 1 : 0 }) + '%';
      const nf = (v) => v == null ? '–' : Math.round(v).toLocaleString('vi-VN'), xx = (v) => v == null ? '–' : v.toLocaleString('vi-VN', { maximumFractionDigits: 2 });
      const camp = DIM === 'campaign', mat = camp && d.rows.some((r) => r.matLabel), n1 = (v) => v == null ? '–' : v.toLocaleString('vi-VN', { maximumFractionDigits: 1 });
      const cols = [['spend', 'Chi phí', money], ['impressions', 'Hiển thị', nf], ['clicks', 'Click', nf], ['ctr', 'CTR', pc], ['cpc', 'Giá/click', money], ['leads', 'Khách', nf], ['cvr', 'Click→khách', pc],
        ['cpl', 'Chi phí/khách', money], ['won', 'Đơn', nf], ['close', 'Tỉ lệ chốt', pc], ['revenue', 'Doanh thu', money], ['roas', 'ROAS', xx], ...(camp ? [['search_is', 'Tỉ lệ hiển thị', pc], ['lost_budget', 'Mất do ngân sách', pc]] : []),
        ...(mat ? [['expWon', 'Đơn dự kiến thêm', n1], ['roasMature', 'ROAS khi chín', xx]] : [])];
      const dm = (x) => x ? x.slice(8, 10) + '/' + x.slice(5, 7) : '';
      const MB = { wait: (r) => `<span class="badge b-blue" title="Lead mới chưa kịp chốt — ROAS khi chín đạt hòa vốn">Chờ chín${r.until ? ' đến ' + dm(r.until) : ''}</span>`, loss: () => '<span class="badge b-red" title="Kể cả khi lead chín vẫn dưới hòa vốn">Lỗ thật</span>' };
      const cell = (r, col) => { const f = r.flags?.[col[0]]; return `<td class="num"${f ? ` style="background:var(--${f === 'good' ? 'green' : 'red'}-bg);color:var(--${f === 'good' ? 'green' : 'red'})"` : ''}>${col[2](r[col[0]])}</td>`; };
      q('[data-r=tbl]').innerHTML = `<thead><tr><th>${camp ? 'Chiến dịch' : DIM === 'device' ? 'Thiết bị' : 'Kênh'}</th>${cols.map((col) => `<th class="num">${col[1]}</th>`).join('')}</tr></thead><tbody>` +
        (d.rows.length ? d.rows.map((r) => `<tr><td class="wrap">${esc(r.name)}${MB[r.matLabel] ? ' ' + MB[r.matLabel](r) : ''}${r.sub ? `<div class="muted small">${esc(r.sub)}</div>` : ''}</td>${cols.map((col) => cell(r, col)).join('')}</tr>`).join('') +
          (d.total ? `<tr style="font-weight:650"><td>Tổng</td>${cols.map((col) => `<td class="num">${col[0] === 'search_is' || col[0] === 'lost_budget' ? '' : col[2](d.total[col[0]])}</td>`).join('')}</tr>` : '')
          : `<tr><td class="muted" colspan="${cols.length + 1}">Chưa có dữ liệu trong khoảng này.</td></tr>`) + '</tbody>';
    },
  });
})();
