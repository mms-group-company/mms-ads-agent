/* Các phần tách từ trang Cơ hội tăng trưởng cũ (giai đoạn 4):
   funnel  → Báo cáo · Chỉ số chính (tab Phễu)
   seo, channels → Báo cáo · Số liệu chi tiết (tab Quảng cáo × SEO, Đa kênh)
   landing, journey → Website (tab Trang đích)
   quality → Khách liên hệ (tab Chất lượng) */
(function () {
  'use strict';
  const P = window.AGParts, { num, money, pct, esc, secs, delta, lv, api, busy, toast } = P.H;
  const $ = (root) => (s) => root.querySelector(s);
  const dataTbl = (items, first) => items.length ? `<table><tr><th>${first}</th><th class="num">Chi phí</th><th class="num">Click</th><th class="num">CPC</th><th class="num">Vào trang</th><th class="num">Bỏ ngay</th><th class="num">Khách</th><th class="num">Tỉ lệ ra khách</th><th class="num">Chi phí/khách</th><th class="num">Chốt</th></tr>
    ${items.map((x) => `<tr><td class="wrap">${esc(x.label)}</td><td class="num">${money(x.cost)}</td><td class="num">${num(x.clicks)}</td><td class="num">${x.cpc != null ? money(x.cpc) : '–'}</td><td class="num">${num(x.visits)} <span class="muted small">${x.visitRate != null ? pct(x.visitRate) : ''}</span></td>
      <td class="num">${pct(x.quickRate)}</td><td class="num">${num(x.leads)}</td><td class="num">${pct(x.leadRate)}</td><td class="num">${x.cpl != null ? money(x.cpl) : '–'}</td><td class="num">${num(x.won)}</td></tr>`).join('')}</table>` : '<div class="empty">Chưa có dữ liệu.</div>';

  // ---------- Phễu Ads → chốt đơn ----------
  P.def('funnel', {
    html: `<h2>Phễu từ quảng cáo đến chốt đơn</h2>
      <div class="p-src"></div>
      <div class="row small muted" style="margin-bottom:8px">Hiển thị → Click → Vào trang → Khách tiềm năng → Chốt đơn. Thanh xanh = từ quảng cáo · cột phải = chi phí mỗi bước và so với kỳ trước · dòng "Tự nhiên" = từ Google không trả tiền (Search Console).</div>
      <div class="p-fun" data-r="funnel"></div>
      <div data-r="notes" style="margin-top:10px"></div>
      <h2 style="margin-top:18px">Điện thoại hay máy tính — từng bước</h2>
      <div data-r="devNotes"></div><div class="tbl" data-r="devTbl"></div>
      <h2 style="margin-top:18px">Theo chiến dịch</h2>
      <div class="tbl" data-r="campTbl"></div>`,
    async load(root, ctx) {
      const q = $(root), d = await api(P.H.base() + '/api/growth/funnel?' + ctx.q());
      P.H.sources(root, d.connected);
      const max = Math.max(1, ...d.steps.map((s) => s.ads || 0));
      const scale = (v) => v ? Math.max(3, Math.log10(v + 1) / Math.log10(max + 1) * 100) : 0;
      q('[data-r=funnel]').innerHTML = d.steps.map((s, i) => `<div class="p-fstep">
        <div><b>${esc(s.label)}</b>${i ? `<div class="small muted">${pct(s.rate)} từ bước trước ${s.prevRate != null ? delta(s.rate, s.prevRate) : ''}</div>` : ''}</div>
        <div><div class="p-fbar"><i style="width:${scale(s.ads)}%"></i><b>${num(s.ads)} quảng cáo ${delta(s.ads, s.prevAds)}</b></div>
          ${s.org != null ? `<div class="small muted">Tự nhiên: ${num(s.org)} ${delta(s.org, s.prevOrg)}${s.ga4 ? ` · GA4: ${num(s.ga4.ads)} QC / ${num(s.ga4.org)} tự nhiên` : ''}</div>` : s.key === 'won' ? `<div class="small muted">Tất cả nguồn: ${num(s.total)} · doanh thu ${money(s.revenue)}</div>` : ''}</div>
        <div class="p-fside">${s.costPer != null ? `${s.key === 'impr' ? 'Mỗi 1.000 lượt' : 'Mỗi ' + esc(s.label.toLowerCase())}: <b>${money(s.costPer)}</b><br>${s.prevCostPer != null ? 'kỳ trước ' + money(s.prevCostPer) + ' ' + delta(s.costPer, s.prevCostPer, true) : ''}` : ''}</div>
      </div>`).join('') + `<div class="small muted">Chi phí quảng cáo: <b>${money(d.cost)}</b>${d.prevCost != null ? ` · kỳ trước ${money(d.prevCost)} (${esc(d.compare.from)} → ${esc(d.compare.to)})` : ''}</div>`;
      q('[data-r=notes]').innerHTML = lv(d.notes);
      q('[data-r=devNotes]').innerHTML = lv(d.devices.notes);
      q('[data-r=devTbl]').innerHTML = dataTbl(d.devices.items, 'Thiết bị');
      q('[data-r=campTbl]').innerHTML = dataTbl(d.campaigns.items, 'Chiến dịch');
    },
  });

  // ---------- Quảng cáo × SEO ----------
  P.def('seo', {
    html: `<div class="p-src"></div>
      <h2>① Đang trả tiền cho từ khóa đã đứng top 1–3 tự nhiên</h2>
      <p class="muted small">Người tìm vẫn thấy bạn ở kết quả miễn phí → có thể hạ giá thầu. Bấm <b>Hạ thầu & đo</b>: hệ thống ghi lại số click 14 ngày trước, sau 10–14 ngày so tổng click (quảng cáo + tự nhiên) để biết có nên giữ.</p>
      <div data-r="ov"></div>
      <h3 style="margin-top:14px">Đang đo trước / sau</h3><div data-r="watch"></div>
      <h2 style="margin-top:18px">② Từ khóa có nhiều người tìm (vị trí 8–30 tự nhiên) mà quảng cáo chưa phủ</h2><div data-r="gap"></div>
      <h2 style="margin-top:18px">③ Cụm từ quảng cáo ra khách nhưng chưa lên top tự nhiên → nên viết nội dung SEO</h2><div data-r="idea"></div>`,
    init(root, ctx, st) {
      const reload = () => this.load(root, ctx, st);
      root.addEventListener('click', (e) => {
        const w = e.target.closest('[data-w]'), uw = e.target.closest('[data-uw]'), g = e.target.closest('[data-g]');
        if (w) busy(w, async () => { await api(P.H.base() + '/api/growth/watch', { query: st.d.overlap.items[w.dataset.w].query }); toast('Đã ghi mốc. Hãy hạ giá thầu trong Google Ads — sau 10–14 ngày có kết quả.'); await reload(); });
        if (uw) busy(uw, async () => { await api(P.H.base() + '/api/growth/unwatch', { query: uw.dataset.uw }); await reload(); });
        if (g) busy(g, async () => { const x = st.d.gaps.items[g.dataset.g]; const r = await api(P.H.base() + '/api/growth/add-keyword', { query: x.query, ad_group_id: x.adGroup.id, match: root.querySelector(`[data-m="${g.dataset.g}"]`).value }); toast(r.message || 'Đã thêm'); });
      });
    },
    async load(root, ctx, st) {
      const q = $(root), d = st.d = await api(P.H.base() + '/api/growth/seo?' + ctx.q());
      P.H.sources(root, d.connected);
      const needGsc = !d.overlap.ready.gsc ? `<div class="note">Cần kết nối Google Search Console trong <a href="${P.H.base()}/start">Kết nối</a> (dữ liệu được lấy theo ngày, tối đa 16 tháng).</div>` : '';
      q('[data-r=ov]').innerHTML = needGsc || (d.overlap.items.length ? `<div class="muted small" style="margin-bottom:6px">Tổng có thể tiết kiệm ≈ <b>${money(d.overlap.total)}</b>/tháng</div><div class="tbl"><table>
        <tr><th>Từ khóa</th><th class="num">Vị trí tự nhiên</th><th class="num">Click tự nhiên</th><th class="num">Click QC</th><th class="num">Chi phí QC</th><th class="num">Chuyển đổi</th><th class="num">Tiết kiệm/tháng</th><th>Gợi ý</th><th></th></tr>
        ${d.overlap.items.map((x, i) => `<tr><td class="wrap"><b>${esc(x.query)}</b><div class="small muted">${esc(x.campaigns.join(', '))}</div></td><td class="num">${x.pos}</td><td class="num">${num(x.orgClicks)}</td><td class="num">${num(x.paidClicks)}</td><td class="num">${money(x.cost)}</td><td class="num">${num(x.conv)}</td><td class="num"><b>${money(x.saveMonthly)}</b></td><td class="small">${esc(x.advice)}</td>
          <td>${x.watching ? '<span class="badge b-blue">Đang đo</span>' : `<button class="ok sm" data-w="${i}">Hạ thầu & đo</button>`}</td></tr>`).join('')}</table></div>` : '<div class="empty">Không có từ khóa nào vừa trả tiền vừa đứng top 3 tự nhiên.</div>');
      q('[data-r=watch]').innerHTML = d.watch.length ? `<div class="tbl"><table><tr><th>Từ khóa</th><th>Bắt đầu</th><th class="num">Trước (click/ngày)</th><th class="num">Sau (click/ngày)</th><th class="num">Chi phí/ngày trước → sau</th><th>Kết quả</th><th></th></tr>
        ${d.watch.map((w) => `<tr><td class="wrap"><b>${esc(w.query)}</b>${w.by ? `<div class="small muted">${esc(w.by)}</div>` : ''}</td><td>${esc(w.started)}</td>
          <td class="num">${(w.before.paid + w.before.org).toFixed(1)} <span class="small muted">(QC ${w.before.paid.toFixed(1)} · TN ${w.before.org.toFixed(1)})</span></td>
          <td class="num">${w.after ? `${(w.after.paid + w.after.org).toFixed(1)} <span class="small muted">(QC ${w.after.paid.toFixed(1)} · TN ${w.after.org.toFixed(1)})</span>` : '–'}</td>
          <td class="num">${money(w.before.cost)} → ${w.after ? money(w.after.cost) : '–'}</td>
          <td><span class="badge ${w.verdict === 'good' ? 'b-green' : w.verdict === 'bad' ? 'b-red' : 'b-muted'}">${esc(w.text)}</span></td><td><button class="sm" data-uw="${esc(w.query)}">Dừng đo</button></td></tr>`).join('')}</table></div>` : '<div class="empty">Chưa đo từ khóa nào.</div>';
      q('[data-r=gap]').innerHTML = needGsc || (d.gaps.items.length ? `<div class="tbl"><table><tr><th>Từ khóa</th><th class="num">Hiển thị tự nhiên</th><th class="num">Vị trí</th><th>Thêm vào nhóm quảng cáo</th><th>Kiểu khớp</th><th></th></tr>
        ${d.gaps.items.map((x, i) => `<tr><td class="wrap"><b>${esc(x.query)}</b></td><td class="num">${num(x.impr)}</td><td class="num">${x.pos}</td>
          <td class="wrap">${x.adGroup ? `${esc(x.adGroup.name)}<div class="small muted">${esc(x.adGroup.campaign)}</div>` : '<span class="muted small">Chưa có nhóm phù hợp — nên tạo nhóm mới</span>'}</td>
          <td>${x.adGroup ? `<select data-m="${i}" aria-label="Kiểu khớp"><option value="PHRASE">Cụm từ</option><option value="EXACT">Chính xác</option><option value="BROAD">Rộng</option></select>` : ''}</td>
          <td>${x.adGroup ? `<button class="ok sm" data-g="${i}">Thêm từ khóa</button>` : ''}</td></tr>`).join('')}</table></div>${d.gaps.ready.inventory ? '' : '<div class="note small" style="margin-top:6px">Chưa có danh mục nhóm quảng cáo — cần kết nối Google Ads để gợi ý nhóm.</div>'}` : '<div class="empty">Không thấy từ khóa nào đáng thêm.</div>');
      q('[data-r=idea]').innerHTML = d.ideas.items.length ? `<div class="tbl"><table><tr><th>Cụm từ</th><th class="num">Chuyển đổi QC</th><th class="num">Chi phí/chuyển đổi</th><th class="num">Vị trí tự nhiên</th><th class="num">Tiền QC/tháng</th><th>Gợi ý nội dung</th></tr>
        ${d.ideas.items.map((x) => `<tr><td class="wrap"><b>${esc(x.query)}</b></td><td class="num">${num(x.conv)}</td><td class="num">${money(x.cpa)}</td><td class="num">${x.pos ?? 'Chưa có'}</td><td class="num">${money(x.costMonthly)}</td><td class="small">${esc(x.idea)}</td></tr>`).join('')}</table></div>` : '<div class="empty">Chưa có cụm từ nào (cần ít nhất 2 chuyển đổi từ quảng cáo trong kỳ).</div>';
    },
  });

  // ---------- Khách có đọc trang đích không ----------
  P.def('landing', {
    html: `<div class="row" style="justify-content:space-between"><h2 style="margin:0">Khách từ quảng cáo có đọc trang không?</h2>
        <select data-r="by" aria-label="Xem theo"><option value="page">Theo trang</option><option value="campaign">Theo chiến dịch</option><option value="keyword">Theo từ khóa</option></select></div>
      <div class="p-src" style="margin-top:8px"></div>
      <p class="muted small">"Bỏ ngay" = ở dưới 10 giây, không cuộn, không xem trang khác. "Đọc kỹ" = cuộn quá nửa trang hoặc ở trên 30 giây. Cột GA4 hiện khi đã kết nối Google Analytics.</p>
      <div class="p-kpis" data-r="avg"></div><div class="tbl" data-r="tbl"></div>`,
    init(root, ctx, st) { root.querySelector('[data-r=by]').onchange = () => this.load(root, ctx, st).catch((e) => toast(e.message)); },
    async load(root, ctx) {
      const q = $(root), d = await api(P.H.base() + '/api/growth/landing?' + ctx.q() + '&by=' + q('[data-r=by]').value);
      P.H.sources(root, d.connected);
      q('[data-r=avg]').innerHTML = `<div class="p-kpi"><div class="l">Lượt từ quảng cáo</div><div class="v">${num(d.avg.sessions)}</div></div>
        <div class="p-kpi"><div class="l">Bỏ ngay (trung bình)</div><div class="v">${pct(d.avg.quickRate)}</div></div>
        <div class="p-kpi"><div class="l">Tỉ lệ ra khách (trung bình)</div><div class="v">${pct(d.avg.leadRate)}</div></div>`;
      const first = { page: 'Trang', campaign: 'Chiến dịch', keyword: 'Từ khóa' }[d.by];
      q('[data-r=tbl]').innerHTML = d.items.length ? `<table><tr><th>${first}</th><th class="num">Lượt</th><th class="num">Bỏ ngay</th><th class="num">Đọc kỹ</th><th class="num">Thời gian TB</th><th class="num">Điện thoại</th><th class="num">Khách</th><th class="num">Tỉ lệ ra khách</th><th class="num">Chi phí/khách</th>${d.by === 'page' ? '<th class="num">Tốc độ</th>' : ''}${d.hasGa4 && d.by !== 'keyword' ? '<th class="num">GA4 tương tác</th><th class="num">GA4 sự kiện chính</th>' : ''}</tr>
        ${d.items.map((x) => `<tr><td class="wrap"><b>${esc(x.key)}</b>${x.flags.map((f) => `<div class="small ${f.level === 'bad' ? 'p-down' : ''}" style="${f.level === 'warn' ? 'color:var(--amber)' : ''}">⚠ ${esc(f.text)}</div>`).join('')}</td>
          <td class="num">${num(x.sessions)}</td><td class="num">${pct(x.quickRate)}</td><td class="num">${pct(x.deepRate)}</td><td class="num">${secs(x.avgDuration)}</td><td class="num">${pct(x.mobileShare)}</td><td class="num">${num(x.leads)}</td><td class="num">${pct(x.leadRate)}</td><td class="num">${x.cpl != null ? money(x.cpl) : '–'}</td>
          ${d.by === 'page' ? `<td class="num">${x.speed != null ? x.speed + '/100' : '–'}</td>` : ''}${d.hasGa4 && d.by !== 'keyword' ? `<td class="num">${x.ga4 ? pct(x.ga4.engagedRate) : '–'}</td><td class="num">${x.ga4 ? num(x.ga4.keyEvents) : '–'}</td>` : ''}</tr>`).join('')}</table>` : '<div class="empty">Chưa đủ dữ liệu (mỗi dòng cần ít nhất 5 lượt từ quảng cáo). Kiểm tra mã theo dõi đã gắn trên website chưa.</div>';
    },
  });

  // ---------- Hành trình trên website ----------
  P.def('journey', {
    html: `<h2>Khách đi qua những trang nào trước khi để lại thông tin?</h2>
      <div class="p-kpis" data-r="kpi"></div>
      <div class="p-grid2">
        <div><h3>Đường đi phổ biến của khách đã liên hệ</h3><div class="tbl" data-r="paths"></div></div>
        <div><h3>Trang khách rời đi nhiều nhất (chưa liên hệ)</h3><div class="tbl" data-r="exits"></div></div>
      </div>
      <h3 style="margin-top:14px">Theo thiết bị</h3><div class="tbl" data-r="dev"></div>`,
    async load(root, ctx) {
      const q = $(root), d = await api(P.H.base() + '/api/growth/journey?' + ctx.q());
      q('[data-r=kpi]').innerHTML = `<div class="p-kpi"><div class="l">Lượt từ quảng cáo</div><div class="v">${num(d.sessions)}</div></div>
        <div class="p-kpi"><div class="l">Đã liên hệ</div><div class="v">${num(d.converted)}</div></div>
        <div class="p-kpi"><div class="l">Số trang xem trước khi liên hệ</div><div class="v">${d.avgPagesBefore != null ? d.avgPagesBefore.toFixed(1) : '–'}</div></div>
        <div class="p-kpi"><div class="l">Thời gian trước khi liên hệ</div><div class="v">${secs(d.avgSecondsBefore)}</div></div>`;
      q('[data-r=paths]').innerHTML = d.paths.length ? `<table>${d.paths.map((p) => `<tr><td class="wrap small">${esc(p.path)}</td><td class="num">${num(p.n)}</td><td class="num muted">${pct(p.share)}</td></tr>`).join('')}</table>` : '<div class="empty">Chưa có khách liên hệ trong kỳ.</div>';
      q('[data-r=exits]').innerHTML = d.exits.length ? `<table><tr><th>Trang</th><th class="num">Rời đi</th><th class="num">Tỉ lệ rời</th></tr>${d.exits.map((x) => `<tr><td class="wrap small">${esc(x.page)}</td><td class="num">${num(x.exits)}</td><td class="num ${x.exitRate >= 0.7 ? 'p-down' : ''}">${pct(x.exitRate)}</td></tr>`).join('')}</table>` : '<div class="empty">Chưa đủ dữ liệu.</div>';
      q('[data-r=dev]').innerHTML = d.devices.length ? `<table><tr><th>Thiết bị</th><th class="num">Lượt</th><th class="num">Khách</th><th class="num">Tỉ lệ</th><th class="num">Trang/lượt</th><th class="num">Thời gian TB</th></tr>${d.devices.map((x) => `<tr><td>${esc(x.label)}</td><td class="num">${num(x.sessions)}</td><td class="num">${num(x.leads)}</td><td class="num">${pct(x.rate)}</td><td class="num">${x.pages != null ? x.pages.toFixed(1) : '–'}</td><td class="num">${secs(x.seconds)}</td></tr>`).join('')}</table>` : '<div class="empty">Chưa có dữ liệu.</div>';
    },
  });

  // ---------- Đa kênh ----------
  const syncMsg = (r) => Object.entries(r).filter(([, v]) => v).map(([k, v]) => `${k === 'facebook' ? 'Facebook' : 'TikTok'}: ${v.error ? 'lỗi — ' + v.error : `${v.rows ?? 0} dòng`}`).join(' · ') || 'Chưa có kênh nào kết nối API';
  P.def('channels', {
    html: `<h2>Tất cả kênh quảng cáo trên 1 bảng — tính đến khách thật và đơn chốt</h2>
      <div data-r="notes"></div><div class="p-kpis" data-r="kpi"></div><div class="tbl" data-r="tbl"></div>
      <details style="margin-top:12px" data-r="conn"><summary><b>Kết nối Facebook / TikTok / Zalo Ads</b> <span class="muted small" data-r="connSt"></span></summary>
        <div class="p-grid2" style="margin-top:10px">
          <div><h3>Kết nối tự động (API)</h3>
            <div class="p-ed"><label class="small">Facebook — ID tài khoản quảng cáo (act_…)<input data-r="fbAcc" placeholder="act_1234567890"></label>
              <label class="small">Facebook — Access token (quyền ads_read)<input data-r="fbTok" type="password" autocomplete="off" placeholder="dán token — không hiện lại sau khi lưu"></label>
              <label class="small">TikTok — Advertiser ID<input data-r="ttAcc" placeholder="7012345678901234567"></label>
              <label class="small">TikTok — Access token<input data-r="ttTok" type="password" autocomplete="off" placeholder="dán token — không hiện lại sau khi lưu"></label>
              <div class="row"><button class="primary" data-r="save">Lưu & đồng bộ</button><button data-r="sync">Đồng bộ ngay</button><button class="sm" data-disc="fb">Ngắt Facebook</button><button class="sm" data-disc="tiktok">Ngắt TikTok</button></div>
            </div></div>
          <div><h3>Hoặc tải file CSV</h3>
            <p class="small muted">Trong Trình quản lý quảng cáo: chọn cột Ngày, Chiến dịch, Số tiền đã chi tiêu, Lượt hiển thị, Lượt click, Kết quả → chia nhỏ theo <b>Ngày</b> → Xuất CSV. Zalo Ads / Cốc Cốc cũng dùng cách này.</p>
            <div class="row"><select data-r="csvCh" aria-label="Kênh"><option value="facebook_ads">Facebook / Instagram</option><option value="tiktok_ads">TikTok</option><option value="zalo_ads">Zalo Ads</option><option value="coccoc_ads">Cốc Cốc Ads</option><option value="other_ads">Kênh khác</option></select>
              <input type="file" data-r="csvFile" accept=".csv,text/csv" aria-label="File CSV"><button data-r="csvUp" class="primary">Tải lên</button></div></div>
        </div>
        <p class="small muted">Để biết khách đến từ kênh nào, link quảng cáo cần có <code>utm_source=facebook</code> / <code>tiktok</code> / <code>zalo</code> (Facebook có thể thêm ở "Tham số URL": <code>utm_source=facebook&amp;utm_medium=paid&amp;utm_campaign={{campaign.name}}</code>).</p>
      </details>
      <h2 style="margin-top:18px">Khách đi qua những kênh nào trước khi liên hệ? (ghi nhận nhiều điểm chạm)</h2>
      <div data-r="atNotes"></div><div class="p-kpis" data-r="atKpi"></div><div class="tbl" data-r="atTbl"></div>
      <div class="p-grid2" style="margin-top:12px"><div><h3>Đường đi phổ biến</h3><div class="tbl" data-r="atPaths"></div></div><div><h3>Từ lần đầu ghé đến khi liên hệ</h3><div data-r="atLag"></div></div></div>`,
    init(root, ctx, st) {
      const q = $(root), reload = () => this.load(root, ctx, st), B = P.H.base;
      q('[data-r=save]').onclick = (e) => busy(e.target, async () => {
        const b = { fbAccount: q('[data-r=fbAcc]').value.trim(), tiktokAdvertiser: q('[data-r=ttAcc]').value.trim() };
        if (q('[data-r=fbTok]').value) b.fbToken = q('[data-r=fbTok]').value; if (q('[data-r=ttTok]').value) b.tiktokToken = q('[data-r=ttTok]').value;
        await api(B() + '/api/channels/connect', b); q('[data-r=fbTok]').value = ''; q('[data-r=ttTok]').value = '';
        toast(syncMsg(await api(B() + '/api/channels/sync', {}))); await reload();
      });
      q('[data-r=sync]').onclick = (e) => busy(e.target, async () => { toast(syncMsg(await api(B() + '/api/channels/sync', {}))); await reload(); });
      q('[data-r=conn]').addEventListener('click', async (e) => { const b = e.target.closest('[data-disc]'); if (!b || !await UI.confirm('Ngắt kết nối và xoá token?')) return; busy(b, async () => { await api(B() + '/api/channels/connect', { disconnect: b.dataset.disc }); toast('Đã ngắt'); await reload(); }); });
      q('[data-r=csvUp]').onclick = (e) => busy(e.target, async () => {
        const f = q('[data-r=csvFile]').files[0]; if (!f) throw new Error('Chọn file CSV');
        if (f.size > 2_500_000) throw new Error('File quá lớn (tối đa 2,5 MB) — xuất ít ngày hơn');
        const r = await api(B() + '/api/channels/import', { channel: q('[data-r=csvCh]').value, text: await f.text() });
        toast(`Đã nhập ${r.rows} dòng, ${r.days} ngày (${r.from} → ${r.to}), chi phí ${money(r.spend)}`); q('[data-r=csvFile]').value = ''; await reload();
      });
    },
    async load(root, ctx) {
      const q = $(root), d = await api(P.H.base() + '/api/growth/channels?' + ctx.q());
      const b = d.blended, c = d.conn;
      q('[data-r=notes]').innerHTML = lv(d.notes);
      q('[data-r=kpi]').innerHTML = `<div class="p-kpi"><div class="l">Tổng chi quảng cáo</div><div class="v">${money(b.spend)}</div></div>
        <div class="p-kpi"><div class="l">Khách tiềm năng (mọi nguồn)</div><div class="v">${num(b.leads)}</div><div class="small muted">${num(b.paidLeads)} từ quảng cáo</div></div>
        <div class="p-kpi"><div class="l">Chi phí / khách (gộp)</div><div class="v">${money(b.cpl)}</div><div class="small muted">Chỉ tính khách từ QC: ${money(b.paidCpl)}</div></div>
        <div class="p-kpi"><div class="l">Đơn chốt / doanh thu</div><div class="v">${num(b.won)}</div><div class="small muted">${money(b.revenue)}${b.roas ? ' · ROAS ' + b.roas.toFixed(1) + 'x' : ''}</div></div>`;
      q('[data-r=tbl]').innerHTML = d.items.length ? `<table><tr><th>Kênh</th><th class="num">Chi phí</th><th class="num">Click</th><th class="num">Nền tảng báo</th><th class="num">Khách thật</th><th class="num">Chi phí / khách</th><th class="num">Đơn chốt</th><th class="num">Chi phí / đơn</th><th class="num">Doanh thu</th></tr>
        ${d.items.map((x) => `<tr><td>${esc(x.label)}${x.paid ? '' : ' <span class="badge b-muted">miễn phí</span>'}</td><td class="num">${x.paid ? money(x.spend) : '–'}</td><td class="num">${x.clicks ? num(x.clicks) : '–'}</td><td class="num">${x.platformLeads ? num(x.platformLeads) : '–'}</td>
          <td class="num">${num(x.leads)}${x.gap != null && x.gap < 0.5 ? ' <span class="badge b-amber">lệch</span>' : ''}</td><td class="num">${money(x.cpl)}</td><td class="num">${num(x.won)}${x.close != null ? ` <span class="muted small">${pct(x.close)}</span>` : ''}</td><td class="num">${money(x.costPerWon)}</td><td class="num">${money(x.revenue)}</td></tr>`).join('')}</table>` : '<div class="empty">Chưa có số liệu</div>';
      const cs = q('[data-r=connSt]');
      cs.textContent = [c.fb.hasToken ? 'Facebook ✓' : '', c.tiktok.hasToken ? 'TikTok ✓' : ''].filter(Boolean).join(' · ') || 'chưa kết nối';
      q('[data-r=fbAcc]').value = c.fb.account || ''; q('[data-r=ttAcc]').value = c.tiktok.advertiser || '';
      for (const [k, l] of Object.entries(c.last || {})) cs.textContent += ` · ${k === 'facebook' ? 'Facebook' : 'TikTok'} đồng bộ ${new Date(l.at).toLocaleString('vi-VN')}${l.ok ? '' : ' (lỗi: ' + l.message + ')'}`;
      const a = d.attribution;
      q('[data-r=atNotes]').innerHTML = lv(a.notes);
      q('[data-r=atKpi]').innerHTML = `<div class="p-kpi"><div class="l">Khách có dữ liệu hành trình</div><div class="v">${num(a.leads)}</div></div>
        <div class="p-kpi"><div class="l">Đi qua ≥ 2 kênh</div><div class="v">${pct(a.multiRate)}</div><div class="small muted">${num(a.multi)} khách</div></div>
        <div class="p-kpi"><div class="l">Số lượt ghé trung bình</div><div class="v">${a.avgTouches ? a.avgTouches.toFixed(1) : '–'}</div></div>`;
      q('[data-r=atTbl]').innerHTML = a.items.length ? `<table><tr><th>Kênh</th><th class="num">Lần đầu biết đến</th><th class="num">Lần cuối (liên hệ)</th><th class="num">Hỗ trợ giữa đường</th><th class="num">Chia đều</th><th>Vai trò</th></tr>
        ${a.items.map((x) => `<tr><td>${esc(x.label)}</td><td class="num">${num(x.first)}</td><td class="num">${num(x.last)}</td><td class="num">${num(x.assist)}</td><td class="num">${x.linear}</td><td class="small">${esc(x.role)}</td></tr>`).join('')}</table>` : '<div class="empty">Chưa đủ dữ liệu hành trình (cần mã theo dõi ghi nhận khách trước khi để lại thông tin).</div>';
      q('[data-r=atPaths]').innerHTML = a.paths.length ? `<table>${a.paths.map((p) => `<tr><td class="wrap">${esc(p.path)}</td><td class="num">${num(p.n)}</td></tr>`).join('')}</table>` : '<div class="empty">Phần lớn khách chỉ đi qua 1 kênh.</div>';
      const LAG = { '0': 'Trong ngày', '1-3': '1–3 ngày', '4-7': '4–7 ngày', '8-30': '8–30 ngày', '>30': 'Trên 30 ngày' }, lagMax = Math.max(1, ...Object.values(a.lag));
      q('[data-r=atLag]').innerHTML = Object.entries(a.lag).map(([k, v]) => `<div class="p-fstep" style="grid-template-columns:100px minmax(0,1fr) 50px"><span class="small">${LAG[k]}</span><div class="p-fbar" style="height:18px"><i style="width:${v / lagMax * 100}%"></i></div><span class="small">${num(v)}</span></div>`).join('');
    },
  });

  // ---------- Chất lượng lead theo từ khóa → tăng / giảm thầu ----------
  const QA = { up: ['b-green', '▲ Tăng thầu'], down: ['b-red', '▼ Giảm thầu'], fix: ['b-amber', '⚠ Sửa đối sánh'], keep: ['b-muted', 'Giữ'] };
  P.def('quality', {
    html: `<h2>Từ khóa nào ra khách thật? → nên tăng / giảm giá thầu</h2>
      <p class="muted small">Ghép khách (đã chốt / rác) với từ khóa qua mã click Google (GCLID). Chi phí từng từ khóa ước tính theo phần click của từ khóa trong chiến dịch. "Mức có lãi" = doanh thu mỗi khách × biên lợi nhuận (cài ở Lợi nhuận & mục tiêu).</p>
      <div data-r="notes"></div><div class="p-kpis" data-r="kpi"></div>
      <div class="row" style="margin:6px 0"><label class="small"><input type="checkbox" data-r="only" checked> Chỉ hiện từ khóa cần làm</label></div>
      <div class="tbl" data-r="tbl"></div>`,
    init(root, ctx, st) { root.querySelector('[data-r=only]').onchange = () => st.d && this.render(root, st); },
    render(root, st) {
      const items = st.d.items.filter((x) => !root.querySelector('[data-r=only]').checked || x.action !== 'keep');
      root.querySelector('[data-r=tbl]').innerHTML = items.length ? `<table><tr><th>Từ khóa</th><th class="num">Khách</th><th class="num">Rác</th><th class="num">Chốt</th><th class="num">Chi phí ước tính</th><th class="num">Chi phí / khách</th><th class="num">Mức có lãi</th><th>Nên làm</th></tr>
        ${items.map((x) => `<tr><td class="wrap"><b>${esc(x.keyword)}</b><div class="small muted">${esc(x.campaign)}</div></td><td class="num">${num(x.leads)}</td><td class="num">${num(x.junk)}</td><td class="num">${num(x.won)}${x.close != null ? ` <span class="small muted">${pct(x.close)}</span>` : ''}</td>
          <td class="num">${money(x.cost)}</td><td class="num">${money(x.cpl)}</td><td class="num">${money(x.maxCpl)}</td><td class="small"><span class="badge ${QA[x.action][0]}">${QA[x.action][1]}</span> ${esc(x.advice)}</td></tr>`).join('')}</table>`
        : '<div class="empty">Không có từ khóa nào cần đổi giá thầu trong khoảng này.</div>';
    },
    async load(root, ctx, st) {
      const q = $(root), d = st.d = await api(P.H.base() + '/api/growth/quality?' + ctx.q());
      q('[data-r=notes]').innerHTML = lv(d.notes);
      q('[data-r=kpi]').innerHTML = `<div class="p-kpi"><div class="l">Khách từ quảng cáo có từ khóa</div><div class="v">${num(d.avg.leads)}</div></div>
        <div class="p-kpi"><div class="l">Tỉ lệ chốt trung bình</div><div class="v">${pct(d.avg.close)}</div></div>
        <div class="p-kpi"><div class="l">Doanh thu mỗi khách</div><div class="v">${money(d.avg.vpl)}</div></div>
        <div class="p-kpi"><div class="l">Từ khóa cần làm</div><div class="v">${d.items.filter((x) => x.action !== 'keep').length}</div></div>`;
      this.render(root, st);
    },
  });
})();
