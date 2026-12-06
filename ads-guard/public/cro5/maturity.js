// ⏳ Doanh thu khi lead chín (giao diện, xem hợp đồng ở src/cro5/index.js)
(function () {
  const L = { wait: ['b-blue', 'Chờ chín'], loss: ['b-red', 'Lỗ thật'], ok: ['b-green', 'Ổn'], few: ['b-muted', 'Chưa đủ dữ liệu'], noval: ['b-muted', 'Thiếu giá trị đơn'] };
  const TIP = { ok: 'ROAS hiện tại đã đạt mức hòa vốn.', wait: 'ROAS hiện tại còn thấp nhưng khi lead chín dự kiến đạt hòa vốn — đừng cắt trước ngày này.',
    loss: 'Kể cả khi lead đang mở chốt theo tỉ lệ thường gặp và có thêm 1 đơn ngoài dự kiến vẫn dưới hòa vốn.',
    few: 'Chưa đủ chắc để kết luận: chi phí nhỏ, nhiều khách chưa gắn được chiến dịch, hoặc khoảng ngày đã cũ.', noval: 'Chưa có giá trị đơn để quy ra doanh thu.',
    nocov: 'Google không trả mã click của chiến dịch này (hay gặp ở PMax/YouTube/Demand Gen trên iPhone) nên chưa biết khách nào đến từ đây — chưa kết luận lỗ.' };
  const HEAD = '<div class="card" style="margin-top:16px"><h2>⏳ Doanh thu khi lead chín</h2>'
    + '<p class="muted small" style="margin-top:0">Khách để lại thông tin hôm nay có thể vài tuần sau mới chốt, nên ROAS của khách mới luôn thấp. Mục này ước tính doanh thu của khách đến TRONG khoảng đang xem khi họ chốt xong theo chu kỳ chốt thật — để không cắt nhầm chiến dịch đang "chờ chín", và nhận ra chiến dịch lỗ thật.</p>';
  const dm = (s) => (s ? s.slice(8, 10) + '/' + s.slice(5, 7) : '');

  function stuckBlock(st, d, H) {
    const { esc, money, nf } = H;
    const num = (v, k = 0) => (v == null || !Number.isFinite(v) ? '–' : nf(v, k));
    let h = '<h3 style="margin-top:16px">🧊 Lead treo quá chu kỳ chốt</h3>';
    if (!st.n) return h + `<div class="lvl ok">Không có khách "Đã liên hệ" nào bị bỏ quên quá ${num(st.horizon)} ngày.</div>`;
    const tail = d.ready && d.tailP != null && Number.isFinite(d.tailP) ? ` Khách đã quá chu kỳ chỉ còn khoảng ${num(d.tailP * 100, 1)}% khả năng chốt` : '';
    const rem = st.remain != null && Number.isFinite(st.remain) && st.remain >= 1 ? ` (giá trị còn lại dự kiến ≈ ${money(st.remain)})` : '';
    h += `<p class="small" style="margin:0 0 8px"><b>${num(st.n)} khách</b> đang "Đã liên hệ" mà chưa được cập nhật quá ${num(st.horizon)} ngày${st.oldestDays != null ? ` (lâu nhất ${num(st.oldestDays)} ngày)` : ''}.${tail ? tail + rem + '.' : ''}`
      + ' Sale nên gọi lại (bấm "Đã gọi lại") hoặc đánh "Không mua" để số liệu chu kỳ chốt và tỉ lệ chốt đúng.</p>';
    h += '<div class="tbl"><table><thead><tr><th>Sale phụ trách</th><th class="num">Lead treo</th></tr></thead><tbody>'
      + (st.bySale || []).map((x) => `<tr><td class="wrap">${esc(x.who)}</td><td class="num"><b>${num(x.n)}</b></td></tr>`).join('') + '</tbody></table></div>';
    const bc = (st.byCamp || []).filter((x) => x.n);
    if (bc.some((x) => x.id)) h += `<p class="muted small" style="margin:6px 0 0">Theo chiến dịch: ${bc.map((x) => `${esc(x.name)} (${num(x.n)})`).join(' · ')}</p>`;
    // mở sẵn danh sách "Đã liên hệ", toàn bộ thời gian, khách cũ nhất trước (khách treo đã đến từ lâu, ngoài 30 ngày mặc định)
    h += `<p class="small" style="margin:6px 0 0"><a href="${esc((window.BASE || '') + '/leads?status=contacted&range=all&order=old')}">Mở danh sách lead "Đã liên hệ" (cũ nhất trước) để cập nhật →</a></p>`;
    return h;
  }

  function render(d, H) {
    const { esc, money, nf } = H;
    d = d || {};
    const num = (v, k = 0) => (v == null || !Number.isFinite(v) ? '–' : nf(v, k));
    const mo = (v) => (v == null || !Number.isFinite(v) ? '–' : money(v));
    const x = (v) => (v == null || !Number.isFinite(v) ? '–' : nf(v, 2) + '×');
    const be = d.be, roasCell = (v) => `<b${be && v != null && Number.isFinite(v) ? ` class="${v >= be ? 'up' : 'down'}"` : ''}>${x(v)}</b>`;
    if (!d.ready) {
      const have = d.sample != null ? ` Hiện có ${num(d.sample)} đơn chốt có ngày chốt${d.matured != null ? ` và ${num(d.matured)} khách đã đủ cũ để tính` : ''}.` : '';
      let h = `<div class="lvl warn">Chưa đủ dữ liệu để tính chu kỳ chốt: cần ≥ ${num(d.need?.won ?? 10)} đơn chốt có ngày chốt và ≥ ${num(d.need?.leads ?? 30)} khách trong 12 tháng qua (sale bấm "Chốt đơn" + nhập giá trị đơn ở 💬 Khách tiềm năng).${have}</div>`;
      if (d.stuck) h += stuckBlock(d.stuck, d, H);
      return HEAD + h + '</div>';
    }
    const t = d.total || {}, rows = d.rows || [];
    const days = d.p90 != null && Number.isFinite(d.p90) ? Math.max(1, Math.ceil(d.p90)) : d.horizon;
    let h = `<div class="lvl info">Khách đến trong khoảng này dự kiến thêm <b>~${num(t.expWon, 1)} đơn</b>${t.expRev != null ? ` (≈ ${mo(t.expRev)})` : ''} khi chín; 90% đơn chốt trong <b>${num(days)} ngày</b> kể từ lúc khách để lại thông tin.</div>`;
    h += '<div class="kpis">'
      + `<div class="kpi"><div class="l">Đơn đã có / dự kiến thêm</div><div class="v">${num(t.wonNow)} + ~${num(t.expWon, 1)}</div><div class="small muted">${num(t.leads)} khách trong kỳ</div></div>`
      + `<div class="kpi"><div class="l">ROAS hiện tại (khách kỳ này)</div><div class="v">${roasCell(t.roasNow)}</div></div>`
      + `<div class="kpi"><div class="l">ROAS khi chín (dự kiến)</div><div class="v">${roasCell(t.roasMature)}</div></div>`
      + `<div class="kpi"><div class="l">Hòa vốn khi ROAS ≥</div><div class="v">${x(be)}</div><div class="small muted">biên lãi ${num(d.margin)}%</div></div></div>`;
    const badge = (r) => { const b = L[r.label] || L.few; return `<span class="badge ${b[0]}" title="${esc((r.label === 'few' && r.nocov ? TIP.nocov : TIP[r.label]) || '')}">${r.label === 'wait' && r.until ? `Chờ chín đến ${esc(dm(r.until))}` : b[1]}</span>`; };
    const tip = esc(`Hòa vốn khi ROAS ≥ ${x(be)}`);
    // đơn chốt chưa nhập giá trị: ROAS tạm tính bằng giá trị đơn trung bình
    const imp = (r) => (r.revImp > 0 && Number.isFinite(r.revImp) ? `<div class="muted small" title="Đơn đã chốt nhưng chưa nhập giá trị — tạm tính bằng giá trị đơn trung bình">+ ~${mo(r.revImp)} tạm tính</div>` : '');
    if (rows.length) {
      const MAX = 30, shown = rows.slice(0, MAX);
      h += '<div class="tbl"><table><thead><tr><th>Chiến dịch</th><th class="num">Chi phí</th><th class="num">Khách</th><th class="num">Đơn đã có</th><th class="num">Doanh thu đã có</th><th class="num">Đơn dự kiến thêm</th>'
        + `<th class="num" title="${tip}">ROAS hiện tại (khách kỳ này)</th><th class="num" title="${tip}">ROAS khi chín</th><th>Nhãn</th></tr></thead><tbody>`
        + shown.map((r) => `<tr><td class="wrap">${esc(r.name)}${r.own ? ' <span class="badge b-muted" title="Đủ khách và đơn đã chín để dùng chu kỳ chốt riêng của chiến dịch">chu kỳ riêng</span>' : ''}</td><td class="num">${mo(r.cost)}</td><td class="num">${num(r.leads)}</td><td class="num">${num(r.wonNow)}</td>`
          + `<td class="num">${mo(r.revNow)}${imp(r)}</td><td class="num">~${num(r.expWon, 1)}</td><td class="num" title="${tip}">${roasCell(r.roasNow)}</td><td class="num" title="${tip}">${roasCell(r.roasMature)}</td><td>${badge(r)}</td></tr>`).join('')
        + (rows.length > MAX ? `<tr><td colspan="9" class="muted small">… và ${num(rows.length - MAX)} chiến dịch chi ít hơn.</td></tr>` : '')
        + `</tbody><tfoot><tr><td><b>Tổng</b> <span class="muted small">(mọi khách, kể cả không qua quảng cáo)</span></td><td class="num">${mo(t.cost)}</td><td class="num">${num(t.leads)}</td><td class="num">${num(t.wonNow)}</td>`
        + `<td class="num">${mo(t.revNow)}${imp(t)}</td><td class="num">~${num(t.expWon, 1)}</td><td class="num">${roasCell(t.roasNow)}</td><td class="num">${roasCell(t.roasMature)}</td><td></td></tr></tfoot></table></div>`;
    } else h += '<div class="empty">Chưa có chiến dịch Google Ads nào tốn tiền trong khoảng này.</div>';
    const loss = rows.filter((r) => r.label === 'loss'), wait = rows.filter((r) => r.label === 'wait');
    if (loss.length) h += `<div class="lvl bad" style="margin-top:8px">❌ Lỗ thật: ${loss.slice(0, 5).map((r) => `<b>${esc(r.name)}</b>`).join(', ')} — kể cả khi lead đang mở chốt hết theo tỉ lệ thường gặp (và thêm 1 đơn ngoài dự kiến) vẫn dưới hòa vốn. Nên giảm ngân sách, xem lại từ khóa và trang đích.</div>`;
    if (wait.length) h += `<div class="lvl info" style="margin-top:8px">⏳ Chờ chín: ${wait.slice(0, 5).map((r) => `<b>${esc(r.name)}</b>`).join(', ')} — ROAS hiện tại còn thấp nhưng dự kiến hòa vốn khi lead chín. Chờ đến ${esc(dm(d.until))} rồi hãy đánh giá lại, đừng cắt sớm.</div>`;
    if (t.tailWon >= 0.05) h += `<p class="muted small">Trong số đơn dự kiến có ~${num(t.tailWon, 1)} đơn từ lead đã quá chu kỳ chốt (ít khả năng chốt).</p>`;
    const notes = (d.notes || []).filter(Boolean);
    if (notes.length) h += `<div class="note" style="margin-top:8px"><ul class="items" style="margin:0">${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></div>`;
    if (d.stuck) h += stuckBlock(d.stuck, d, H);
    return HEAD + h + '</div>';
  }

  (window.CRO5 = window.CRO5 || []).push({ key: 'maturity', slot: 'maturity', render, bind() {} });
})();
