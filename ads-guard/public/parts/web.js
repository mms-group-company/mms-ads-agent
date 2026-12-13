/* Số liệu website & tìm kiếm tự nhiên (chuyển từ "Xem thêm số liệu" ở Tổng quan sang Báo cáo · Số liệu chi tiết):
   GA4 theo kênh · Search Console (click, hiển thị, từ khóa tự nhiên) · click quảng cáo về web theo khung giờ (thật / nghi ảo) */
(function () {
  'use strict';
  const P = window.AGParts, { num, money, esc } = P.H;
  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const pct1 = (v) => (v == null || !isFinite(v) ? '–' : (v * 100).toFixed(1).replace('.', ',') + '%');
  const lab = (rows) => rows.map((r) => r.date.slice(8, 10) + '/' + r.date.slice(5, 7));
  const charts = new WeakMap();
  function draw(canvas, cfg) {
    if (!window.Chart || !canvas) return;
    charts.get(canvas)?.destroy();
    charts.set(canvas, new window.Chart(canvas, cfg));
  }

  const pathOf = (u) => String(u || '').replace(/^https?:\/\/[^/]+/, '') || '/';
  const pos = (v) => (v == null ? '–' : (Math.round(v * 10) / 10).toLocaleString('vi-VN'));
  const sec = (v) => (v == null ? '–' : Math.round(v) + 's');
  const lv = (ns) => (ns || []).map((n) => `<div class="p-lvl ${esc(n.level)}">${esc(n.text)}</div>`).join('');
  const tbl = (head, rows) => `<div class="tbl"><table><tr>${head.map((h, i) => `<th${i ? ' class="num"' : ''}>${h}</th>`).join('')}</tr>${rows.join('') || `<tr><td colspan="${head.length}" class="muted">Chưa có số liệu.</td></tr>`}</table></div>`;
  const td = (v, i) => (i ? `<td class="num">${v}</td>` : `<td class="wrap">${v}</td>`);
  const tr = (cells) => `<tr>${cells.map(td).join('')}</tr>`;
  const COUNTRY = { vnm: 'Việt Nam', usa: 'Mỹ', sgp: 'Singapore', jpn: 'Nhật Bản', kor: 'Hàn Quốc', chn: 'Trung Quốc', aus: 'Úc', twn: 'Đài Loan', tha: 'Thái Lan', ind: 'Ấn Độ', deu: 'Đức', gbr: 'Anh', can: 'Canada', fra: 'Pháp', mys: 'Malaysia' };
  const DEV = { MOBILE: 'Điện thoại', DESKTOP: 'Máy tính', TABLET: 'Máy tính bảng' };
  function idxTable(I) {
    if (!I) return '<div class="note small">Chưa kiểm tra trang nào. Hệ thống tự kiểm tra các trang có hiển thị trên Google và trang đích quảng cáo (6 giờ / lần, mỗi trang 7 ngày / lần).</div>';
    return `${lv(I.notes)}<p class="small muted">${I.indexed}/${I.total} trang đã được index.</p>` + tbl(['Trang', 'Trạng thái', 'Lần Google ghé gần nhất'],
      I.items.map((x) => `<tr><td class="wrap">${x.link ? `<a href="${esc(x.link)}" target="_blank" rel="noopener">${esc(pathOf(x.url))}</a>` : esc(pathOf(x.url))}${x.ads ? ' <span class="badge b-blue">trang đích QC</span>' : ''}${x.canonicalDiff ? ' <span class="badge b-amber">canonical khác</span>' : ''}
        <div class="small muted">${esc(x.error || x.coverage || '')}</div></td><td class="num"><span class="badge ${x.verdict === 'PASS' ? 'b-green' : x.error ? 'b-muted' : 'b-red'}">${esc(x.label)}</span></td><td class="num small">${x.lastCrawl ? esc(x.lastCrawl.slice(8, 10) + '/' + x.lastCrawl.slice(5, 7) + '/' + x.lastCrawl.slice(0, 4)) : '–'}</td></tr>`));
  }
  const dlt = (cur, prev) => { if (!prev) return ''; const d = (cur - prev) / prev; if (Math.abs(d) < 0.005) return ''; return ` <span class="small ${d > 0 ? 'p-up' : 'p-down'}">${d > 0 ? '▲' : '▼'}${Math.abs(Math.round(d * 100))}%</span>`; };
  const when = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '–');
  function rtHtml(R) {
    if (!R) return '';
    const DV = { mobile: 'Điện thoại', desktop: 'Máy tính', tablet: 'Máy tính bảng' };
    return `<div class="p-grid2" style="align-items:start"><div><h2>Đang có người trên web <span class="muted small" style="font-weight:400">· GA4 thời gian thực</span></h2>
      <div class="row" style="gap:24px;align-items:baseline"><div><b style="font-size:28px">${num(R.active5)}</b> <span class="muted small">người trong 5 phút</span></div><div><b style="font-size:20px">${num(R.active30)}</b> <span class="muted small">trong 30 phút</span></div>
      <button class="sm" data-r="rtgo" type="button">Cập nhật</button></div>
      <p class="small muted">${(R.devices || []).map((x) => `${esc(DV[x.deviceCategory] || x.deviceCategory)}: ${num(x.activeUsers)}`).join(' · ')}${R.cities?.length ? ' — ' + R.cities.slice(0, 5).map((x) => `${esc(x.city)} ${num(x.activeUsers)}`).join(', ') : ''}</p></div>
      <div>${R.pages?.length ? tbl(['Trang đang xem (30 phút)', 'Người', 'Lượt xem', 'Sự kiện chính'], R.pages.slice(0, 8).map((x) => tr([esc(x.unifiedScreenName), num(x.activeUsers), num(x.screenPageViews), num(x.keyEvents)]))) : ''}</div></div>`;
  }
  function deepHtml(D) {
    if (!D) return '';
    const G = D.gsc, A = D.ga4, out = [`<h2>Search Console & GA4 chi tiết <span class="muted small" style="font-weight:400">${D.from ? `· ${D.from.split('-').reverse().join('/')} – ${D.to.split('-').reverse().join('/')} (28 ngày, cập nhật 6 giờ / lần)` : ''}</span></h2>`, lv(D.notes)];
    if (G?.pages?.length) out.push(`<h3 class="mt-3">Từ khóa tự nhiên theo từng trang</h3><p class="small muted">Bấm vào trang để xem 10 từ khóa đưa khách tới trang đó.</p>` + tbl(['Trang', 'Click (so 28 ngày trước)', 'Hiển thị', 'CTR', 'Vị trí TB', 'Số từ khóa'],
      G.pages.slice(0, 50).map((p) => `<tr><td class="wrap"><details><summary>${esc(pathOf(p.page))}</summary>${p.queries.map((x) => `<div class="small">${esc(x.query)} · ${num(x.clicks)} click · ${num(x.impressions)} hiển thị · vị trí ${pos(x.position)}</div>`).join('')}</details></td>
        <td class="num">${num(p.clicks)}${p.prevClicks != null ? dlt(p.clicks, p.prevClicks) : ''}</td><td class="num">${num(p.impressions)}</td><td class="num">${pct1(p.ctr)}</td><td class="num">${pos(p.position)}</td><td class="num">${num(p.nQueries)}</td></tr>`)));
    if (G?.device?.length || G?.country?.length) out.push(`<div class="p-grid2 mt-3"><div><h3>Theo thiết bị</h3>${tbl(['Thiết bị', 'Click', 'Hiển thị', 'CTR', 'Vị trí'], (G.device || []).map((x) => tr([esc(DEV[x.key] || x.key), num(x.clicks), num(x.impressions), pct1(x.ctr), pos(x.position)])))}</div>
      <div><h3>Theo quốc gia</h3>${tbl(['Quốc gia', 'Click', 'Hiển thị', 'CTR', 'Vị trí'], (G.country || []).slice(0, 10).map((x) => tr([esc(COUNTRY[x.key] || x.key.toUpperCase()), num(x.clicks), num(x.impressions), pct1(x.ctr), pos(x.position)])))}</div></div>`);
    if (G?.appearance?.length) out.push(`<h3 class="mt-3">Kiểu hiển thị đặc biệt trên Google</h3>${tbl(['Kiểu', 'Click', 'Hiển thị', 'CTR'], G.appearance.map((x) => tr([esc(x.key), num(x.clicks), num(x.impressions), pct1(x.ctr)])))}`);
    if (G?.sitemaps?.length) out.push(`<h3 class="mt-3">Sitemap đã gửi</h3>` + tbl(['Sitemap', 'Số URL đã gửi', 'Lỗi', 'Cảnh báo', 'Google tải gần nhất'],
      G.sitemaps.map((x) => `<tr><td class="wrap">${esc(x.path)}${x.isIndex ? ' <span class="badge b-muted">sitemap index</span>' : ''}${x.pending ? ' <span class="badge b-amber">đang xử lý</span>' : ''}</td><td class="num">${num(x.submitted)}</td><td class="num">${x.errors ? `<span class="badge b-red">${num(x.errors)}</span>` : '0'}</td><td class="num">${num(x.warnings)}</td><td class="num small">${when(x.lastDownloaded)}</td></tr>`)));
    if (G) out.push(`<h3 class="mt-4">Google đã index trang nào?</h3><form class="row" data-r="insp"><input class="text" type="url" placeholder="https://… trang cần kiểm tra" aria-label="Địa chỉ trang cần kiểm tra index" style="max-width:420px" required><button class="sm">Kiểm tra ngay</button></form><div data-r="idx" class="mt-2">${idxTable(D.index)}</div>`);
    if (A) {
      if (D.funnel) out.push(`<h3 class="mt-4">Phễu chuyển đổi GA4</h3><p class="small muted">Số người dùng có từng sự kiện trong 28 ngày (GA4 không bắt buộc đúng thứ tự). % = so với bước trước.</p>` + tbl(['Bước', 'Người dùng', 'So với bước đầu', 'So với bước trước'],
        D.funnel.map((x, i) => tr([`${esc(x.label)} <span class="muted small">(${esc(x.event)})</span>`, num(x.users), pct1(x.ofFirst), i ? `<span class="${x.ofPrev < 0.3 ? 'badge b-red' : ''}">${pct1(x.ofPrev)}</span>` : '–']))));
      if (A.sources?.length) out.push(`<h3 class="mt-4">GA4 — nguồn / phương tiện</h3>` + tbl(['Nguồn / phương tiện', 'Phiên (so kỳ trước)', 'Người dùng', 'Người mới', 'Tương tác', 'Sự kiện chính (so kỳ trước)', 'Doanh thu'],
        A.sources.slice(0, 30).map((x) => tr([esc(`${x.sessionSource} / ${x.sessionMedium}`), num(x.sessions) + (x.prevSessions != null ? dlt(x.sessions, x.prevSessions) : ''), num(x.totalUsers), num(x.newUsers), num(x.engagedSessions), num(x.keyEvents) + (x.prevKeyEvents != null ? dlt(x.keyEvents, x.prevKeyEvents) : ''), money(x.totalRevenue)]))));
      if (A.nvr?.length) out.push(`<h3 class="mt-3">Khách mới / quay lại</h3>` + tbl(['Loại', 'Phiên', 'Người dùng', 'Tương tác', 'Sự kiện chính', 'Tỉ lệ chuyển đổi'],
        A.nvr.filter((x) => x.newVsReturning).map((x) => tr([x.newVsReturning === 'new' ? 'Khách mới' : x.newVsReturning === 'returning' ? 'Khách quay lại' : esc(x.newVsReturning), num(x.sessions), num(x.totalUsers), num(x.engagedSessions), num(x.keyEvents), pct1(x.sessions ? x.keyEvents / x.sessions : null)]))));
      if (A.events?.length) out.push(`<h3 class="mt-3">Sự kiện trên web</h3><p class="small muted">"Sự kiện chính" = sự kiện đánh dấu là chuyển đổi trong GA4.</p>` + tbl(['Sự kiện', 'Số lần', 'Sự kiện chính', 'Người dùng'],
        A.events.slice(0, 40).map((x) => tr([esc(x.eventName), num(x.eventCount), x.keyEvents ? `<b>${num(x.keyEvents)}</b>` : '–', num(x.totalUsers)]))));
      if (A.landing?.length) out.push(`<h3 class="mt-3">Trang đích — mọi kênh</h3>` + tbl(['Trang', 'Kênh', 'Phiên', 'Tương tác', 'Sự kiện chính', 'Thời gian TB'],
        A.landing.slice(0, 60).map((x) => `<tr><td class="wrap">${esc(x.landingPage || '(không rõ)')}</td><td class="num small">${esc(x.sessionDefaultChannelGroup)}</td><td class="num">${num(x.sessions)}</td><td class="num">${num(x.engagedSessions)}</td><td class="num">${num(x.keyEvents)}</td><td class="num">${sec(x.averageSessionDuration)}</td></tr>`)));
      if (A.geo?.length) out.push(`<h3 class="mt-3">Tỉnh / thành phố (GA4)</h3>` + tbl(['Tỉnh / thành', 'Phiên', 'Người dùng', 'Sự kiện chính'], A.geo.slice(0, 30).map((x) => tr([esc(x.region || '(không rõ)'), num(x.sessions), num(x.totalUsers), num(x.keyEvents)]))));
    }
    return out.join('');
  }

  P.def('web', {
    html: `<div data-r="rt"></div>
      <h2>Google Analytics 4 theo kênh</h2>
      <div data-r="ga4"></div>
      <div class="p-grid2 mt-4">
        <div><h2>Search Console — click & hiển thị</h2><div data-r="gscBox" style="position:relative;height:240px"><canvas data-r="gsc"></canvas></div></div>
        <div><h2>Từ khóa tự nhiên hàng đầu (28 ngày)</h2><div class="tbl" data-r="gscq"></div></div>
      </div>
      <h2 class="mt-4">Click quảng cáo về web theo khung giờ</h2>
      <p class="small muted" style="margin-top:-4px">Khung giờ có nhiều click nghi ảo: cân nhắc giảm giá thầu hoặc tắt quảng cáo theo lịch (tab Giờ & thứ).</p>
      <div style="position:relative;height:240px"><canvas data-r="hour"></canvas></div>
      <div data-r="deep" class="mt-4"></div>`,
    init(root) {
      root.addEventListener('click', (e) => {
        const b = e.target.closest('[data-r=rtgo]'); if (!b) return;
        P.H.busy(b, async () => { const r = await P.H.api(P.H.base() + '/api/web/realtime'); root.querySelector('[data-r=rt]').innerHTML = rtHtml(r.realtime); });
      });
      // Kiểm tra index 1 URL theo yêu cầu
      root.addEventListener('submit', (e) => {
        const f = e.target.closest('[data-r=insp]'); if (!f) return; e.preventDefault();
        const b = f.querySelector('button');
        P.H.busy(b, async () => { const r = await P.H.api(P.H.base() + '/api/web/inspect', { url: f.querySelector('input').value.trim() }); root.querySelector('[data-r=idx]').innerHTML = idxTable(r.index); P.H.toast('Đã hỏi Google xong'); });
      });
    },
    async load(root, ctx) {
      const q = (s) => root.querySelector(s);
      const d = await P.H.api(P.H.base() + '/api/summary?' + ctx.q());
      const ga4 = d.ga4Channels || [], gscq = d.gscQueries || [], gscd = d.gscDaily || [], hour = d.byHour || [];
      q('[data-r=ga4]').innerHTML = ga4.length
        ? `<div class="tbl"><table><tr><th>Kênh</th><th class="num">Phiên</th><th class="num">Tương tác</th><th class="num">Sự kiện chính</th><th class="num">Doanh thu</th></tr>${ga4.map((c) => `<tr><td>${esc(c.channel)}</td><td class="num">${num(c.sessions)}</td><td class="num">${pct1(c.sessions ? c.engaged / c.sessions : null)}</td><td class="num">${num(c.conversions)}</td><td class="num">${money(c.revenue)}</td></tr>`).join('')}</table></div>`
        : UI.empty({ title: 'Chưa kết nối GA4', text: 'GA4 cho biết khách đến từ kênh nào và làm gì trên web. Không bắt buộc.', href: P.H.base() + '/start#sec-gsc', cta: 'Kết nối GA4 →' });
      q('[data-r=gscq]').innerHTML = gscq.length
        ? `<table><tr><th>Từ khóa</th><th class="num">Click</th><th class="num">Hiển thị</th><th class="num">CTR</th><th class="num">Vị trí</th></tr>${gscq.map((x) => `<tr><td class="wrap">${esc(x.query)}</td><td class="num">${num(x.clicks)}</td><td class="num">${num(x.impressions)}</td><td class="num">${pct1(x.ctr)}</td><td class="num">${x.position == null ? '–' : x.position.toFixed(1).replace('.', ',')}</td></tr>`).join('')}</table>`
        : UI.empty({ title: 'Chưa kết nối Search Console', text: 'Search Console cho biết từ khóa tự nhiên (không trả tiền) đưa khách về web. Không bắt buộc.', href: P.H.base() + '/start#sec-gsc', cta: 'Kết nối Search Console →' });
      q('[data-r=gscBox]').hidden = !gscd.length;
      const opts = (two) => ({ maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, plugins: { legend: { position: 'bottom' } },
        scales: two ? { y: { beginAtZero: true }, y1: { beginAtZero: true, position: 'right', grid: { drawOnChartArea: false } } } : { x: { stacked: true, grid: { display: false } }, y: { stacked: true, beginAtZero: true } } });
      if (gscd.length) draw(q('[data-r=gsc]'), { type: 'line', data: { labels: lab(gscd), datasets: [
        { label: 'Click', data: gscd.map((r) => r.clicks), borderColor: css('--accent'), backgroundColor: css('--accent'), pointRadius: 0, tension: .3, yAxisID: 'y' },
        { label: 'Hiển thị', data: gscd.map((r) => r.impressions), borderColor: css('--amber'), backgroundColor: css('--amber'), pointRadius: 0, tension: .3, yAxisID: 'y1' }] }, options: opts(true) });
      P.H.api(P.H.base() + '/api/web/realtime').then((r) => { q('[data-r=rt]').innerHTML = rtHtml(r.realtime); }).catch(() => {});
      const dp = await P.H.api(P.H.base() + '/api/web/deep').catch(() => ({ deep: null }));
      q('[data-r=deep]').innerHTML = deepHtml(dp.deep);
      draw(q('[data-r=hour]'), { type: 'bar', data: { labels: hour.map((r) => r.h + 'h'), datasets: [
        { label: 'Hợp lệ', data: hour.map((r) => r.n - r.bad), backgroundColor: css('--accent2'), stack: 's', borderRadius: 3 },
        { label: 'Nghi ảo', data: hour.map((r) => r.bad), backgroundColor: css('--red'), stack: 's', borderRadius: 3 }] }, options: opts(false) });
    },
  });
})();
