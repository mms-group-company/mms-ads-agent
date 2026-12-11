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

  P.def('web', {
    html: `<h2>Google Analytics 4 theo kênh</h2>
      <div data-r="ga4"></div>
      <div class="p-grid2" style="margin-top:18px">
        <div><h2>Search Console — click & hiển thị</h2><div data-r="gscBox" style="position:relative;height:240px"><canvas data-r="gsc"></canvas></div></div>
        <div><h2>Từ khóa tự nhiên hàng đầu (28 ngày)</h2><div class="tbl" data-r="gscq"></div></div>
      </div>
      <h2 style="margin-top:18px">Click quảng cáo về web theo khung giờ</h2>
      <p class="small muted" style="margin-top:-4px">Khung giờ có nhiều click nghi ảo: cân nhắc giảm giá thầu hoặc tắt quảng cáo theo lịch (tab Giờ & thứ).</p>
      <div style="position:relative;height:240px"><canvas data-r="hour"></canvas></div>`,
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
      draw(q('[data-r=hour]'), { type: 'bar', data: { labels: hour.map((r) => r.h + 'h'), datasets: [
        { label: 'Hợp lệ', data: hour.map((r) => r.n - r.bad), backgroundColor: css('--accent2'), stack: 's', borderRadius: 3 },
        { label: 'Nghi ảo', data: hour.map((r) => r.bad), backgroundColor: css('--red'), stack: 's', borderRadius: 3 }] }, options: opts(false) });
    },
  });
})();
