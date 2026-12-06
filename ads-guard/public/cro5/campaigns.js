// 📡 Google báo vs khách thật theo chiến dịch (giao diện, xem hợp đồng ở src/cro5/index.js)
(function () {
  const V = { misled: ['b-red', 'Google học sai'], acct: ['b-amber', 'Lệch cả tài khoản'], junk: ['b-amber', 'Nhiều lead rác'], under: ['b-amber', 'Google thiếu tín hiệu'],
    ok: ['b-green', 'Ổn'], few: ['b-muted', 'Ít dữ liệu'], nocov: ['b-muted', 'Thiếu mã click'], na: ['b-muted', 'Chưa đủ dữ liệu'] };
  const SHORT = { misled: 'học sai', acct: 'lệch cả tài khoản', junk: 'nhiều lead rác', under: 'thiếu tín hiệu', few: 'ít dữ liệu', nocov: 'thiếu mã click', na: 'chưa đủ dữ liệu' };
  const ST = { PAUSED: 'tạm dừng', REMOVED: 'đã xoá' };
  const HEAD = '<div class="card" style="margin-top:16px"><h2>📡 Google báo vs khách thật theo chiến dịch</h2>'
    + '<p class="muted small" style="margin-top:0">Giá thầu tự động chỉ học từ số Google đếm. Chiến dịch Google báo nhiều mà khách thật ít = Google đang dồn tiền sai chỗ.</p>';
  const NOTE = '"Khách có chạm" = khách từng bấm quảng cáo của chiến dịch trong 90 ngày trước khi liên hệ, kể cả khi lần cuối họ vào bằng chiến dịch khác — dùng cột này để kết luận cho công bằng với PMax/YouTube; khách chưa ghép được chiến dịch được chia theo số click chưa có mã click. Chỉ kết luận "học sai" khi chênh lệch đủ lớn để không phải do ngẫu nhiên và lệch hơn hẳn phần còn lại của tài khoản. Chi phí/đơn của lead mới có thể chưa chín (xem ⏳ Doanh thu khi lead chín).';

  const dm = (s) => (s ? s.slice(8, 10) + '/' + s.slice(5, 7) : '');

  function render(d, H, all) {
    const { esc, pc, money, nf } = H;
    const rows = (d && d.rows) || [];
    if (!rows.length) return HEAD + `<div class="note">${esc((d && d.note) || 'Cần dữ liệu Google Ads (Script hoặc API) và khách tiềm năng có mã click quảng cáo để so sánh.')}</div></div>`;
    const num = (v, k = 0) => (v == null || !Number.isFinite(v) ? '–' : nf(v, k));
    const x = (v) => (v == null || !Number.isFinite(v) ? '–' : nf(v, v < 10 ? 1 : 0) + '×');
    const badge = (v, tip) => { const b = V[v] || V.na; return `<span class="badge ${b[0]}"${tip ? ` title="${esc(tip)}"` : ''}>${b[1]}</span>`; };
    // ⏳ nhãn doanh thu khi lead chín của cùng chiến dịch (mục maturity): chờ chín → đừng cắt sớm; lỗ thật
    const mat = new Map(((all && all.maturity && all.maturity.rows) || []).map((r) => [String(r.id), r]));
    const matBadge = (r) => {
      const m = mat.get(String(r.id));
      if (m && m.label === 'wait') return ` <span class="badge b-blue" title="Doanh thu hiện còn thấp nhưng dự kiến hòa vốn khi lead chín — đừng cắt sớm (xem ⏳ Doanh thu khi lead chín)">${m.until ? `Chờ chín đến ${esc(dm(m.until))}` : 'Chờ chín'}</span>`;
      if (m && m.label === 'loss') return ' <span class="badge b-red" title="Kể cả khi lead đang mở chốt hết theo tỉ lệ thường gặp vẫn dưới hòa vốn (xem ⏳ Doanh thu khi lead chín)">Lỗ thật</span>';
      return '';
    };
    // đang ghi 'ENABLED' nhưng mấy ngày gần đây không có số liệu (thường là đã xoá trên Google Ads)
    const stBadge = (r) => (ST[r.status] ? ` <span class="badge b-muted">${ST[r.status]}</span>` : r.running === false && r.status === 'ENABLED' ? ' <span class="badge b-muted">ngừng chạy</span>' : '');
    const ratioCell = (r) => `<b${r.ratio != null && r.ratio >= 2 ? ' class="down"' : r.ratio != null && r.ratio <= 0.5 ? ' style="color:var(--amber)"' : ''}>${x(r.ratio)}</b>`;
    const upCell = (r) => (r.n ? `${pc(r.upRate)} <span class="muted small">(${num(r.up)}/${num(r.n)})</span>` : '–');
    const cells = (r) => `<td class="num">${money(r.cost)}</td><td class="num">${num(r.G, 1)}</td><td class="num">${num(r.V)}</td>`
      + `<td class="num">${num(r.Vt)}${r.Vadj - r.Vt >= 0.05 ? `<div class="muted small">+${num(r.Vadj - r.Vt, 1)} chưa ghép</div>` : ''}</td>`
      + `<td class="num">${pc(r.junkRate)}${r.J ? ` <span class="muted small">(${num(r.J)})</span>` : ''}</td><td class="num">${num(r.W)}</td>`
      + `<td class="num">${ratioCell(r)}</td><td class="num">${money(r.cpaG)}</td><td class="num">${money(r.cplReal)}</td><td class="num">${money(r.cps)}</td><td class="num">${upCell(r)}</td>`;
    const t = d.total || {};
    let h = '';
    if (!d.ready && d.note) h += `<div class="lvl warn">${esc(d.note)}</div>`;
    if (d.hidden && d.hidden.length) h += `<div class="lvl warn">Google đang tính cả ${d.hidden.map((n) => `"${esc(n)}"`).join(', ')} — Ads Guard không thấy các lượt này nên "Google báo" cao hơn khách thật. Nếu đó là khách thật thì nối tổng đài (📈 Chuyển đổi → 📞 Theo dõi cuộc gọi), nếu không thì đặt chúng là "Phụ".</div>`;
    const share = d.ready && t.cost ? (d.misledCost || 0) / t.cost : null;
    h += '<div class="kpis">'
      + `<div class="kpi"><div class="l">Google báo chuyển đổi</div><div class="v">${num(t.G, 1)}</div></div>`
      + `<div class="kpi"><div class="l">Khách thật (click cuối)</div><div class="v">${num(t.V)}</div></div>`
      + `<div class="kpi"><div class="l">Ghép được vào chiến dịch</div><div class="v">${pc(d.matchRate)}</div><div class="small muted">${num(d.matched)}/${num(d.adLeads)} khách từ Google</div></div>`
      + `<div class="kpi"><div class="l">Chi phí ở chiến dịch học sai</div><div class="v ${share >= 0.2 ? 'down' : ''}">${pc(share)}</div></div></div>`;
    const head = '<thead><tr><th>Chiến dịch</th><th>Loại</th><th class="num">Chi phí</th><th class="num">Google báo</th><th class="num">Khách thật (click cuối)</th><th class="num">Khách có chạm</th>'
      + '<th class="num">Rác</th><th class="num">Đơn</th><th class="num">Google ÷ thật</th><th class="num">CPA Google</th><th class="num">Chi phí/khách thật</th><th class="num">Chi phí/đơn</th><th class="num">Đã gửi về Google</th><th>Kết luận</th></tr></thead>';
    const MAX = 30, shown = rows.slice(0, MAX); // bảng sắp theo chi phí; chiến dịch nhỏ còn lại vẫn nằm trong dòng cộng theo loại
    const body = '<tbody>' + shown.map((r) => `<tr><td class="wrap">${esc(r.name)}${stBadge(r)}</td><td>${esc(r.type)}</td>${cells(r)}<td>${badge(r.verdict, r.fix)}${matBadge(r)}</td></tr>`).join('')
      + (rows.length > MAX ? `<tr><td colspan="14" class="muted small">… và ${num(rows.length - MAX)} chiến dịch chi ít hơn (đã cộng vào các dòng theo loại bên dưới).</td></tr>` : '') + '</tbody>';
    // mỗi loại chiến dịch 1 dòng
    const vsum = (vs) => Object.entries(vs || {}).filter(([v]) => SHORT[v]).map(([v, n]) => `${num(n)} ${SHORT[v]}`).join(', ');
    const foot = (d.byType || []).length ? '<tfoot>' + d.byType.map((g) => `<tr><td><b>Cộng ${esc(g.type)}</b> <span class="muted small">(${num(g.campaigns)} chiến dịch)</span></td><td></td>${cells(g)}<td class="small muted">${esc(vsum(g.verdicts))}</td></tr>`).join('') + '</tfoot>' : '';
    h += `<div class="tbl"><table>${head}${body}${foot}</table></div>`;
    // hướng dẫn từng bước
    const bad = rows.filter((r) => r.verdict === 'misled');
    if (d.ready && !bad.length) h += '<div class="lvl ok" style="margin-top:8px">Chưa thấy chiến dịch nào Google học lệch hơn hẳn phần còn lại của tài khoản.</div>';
    for (const r of bad) h += `<div class="act cao"><p><b>${esc(r.name)}</b> ${badge('misled')}${r.extraMonth > 0.5 ? ` <b class="up">+${num(r.extraMonth, 1)} khách/tháng</b>` : ''}</p><p class="small">${esc(r.detail || '')}</p><p class="small">💡 ${esc(r.fix || '')}</p></div>`;
    const other = rows.filter((r) => d.ready && r.fix && r.verdict !== 'misled');
    if (other.length) h += '<ul class="items">' + other.map((r) => `<li><b>${esc(r.name)}</b> ${badge(r.verdict)} — ${esc(r.fix)}</li>`).join('') + '</ul>';
    // chỉ khẳng định điều đã kiểm tra trên số liệu: có tên thương hiệu → kiểm tra thương hiệu; có tỉ lệ hiển thị → kiểm tra bão hòa
    if (d.best) {
      const b = d.best, why = [`${money(b.cplReal)}/khách thật`, b.brandChecked ? 'không phải từ khóa thương hiệu' : 'chưa biết có phải chiến dịch thương hiệu — nhập tên thương hiệu ở 🎯 Mục tiêu', b.isChecked ? 'chưa bão hòa' : ''].filter(Boolean);
      h += `<p class="small">Chiến dịch Tìm kiếm nên nhận thêm tiền: <b>${esc(b.name)}</b> (${esc(why.join(', '))}).</p>`;
    }
    h += `<p class="muted small">${esc(NOTE)}</p>`;
    return HEAD + h + '</div>';
  }

  (window.CRO5 = window.CRO5 || []).push({ key: 'campaigns', slot: 'campaigns', render, bind() {} });
})();
