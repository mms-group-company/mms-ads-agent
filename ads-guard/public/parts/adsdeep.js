/* Dữ liệu sâu Google Ads (src/deepads.js):
   - 'convGoals': mục tiêu chuyển đổi Google đang dùng để đặt giá thầu (tài khoản + từng chiến dịch) → trang Đo lường.
   - 'budgetSim': giả lập của Google khi đổi ngân sách / CPA mục tiêu → Tối ưu tự động · Ngân sách. */
(function () {
  'use strict';
  const P = window.AGParts, { esc, api, money, num } = P.H;
  const lv = (ns) => (ns || []).map((n) => `<div class="p-lvl ${esc(n.level)}">${esc(n.text)}</div>`).join('');
  const none = (t) => `<div class="note small">${t}</div>`;

  P.def('convGoals', {
    html: `<h2>Mục tiêu Google dùng để đặt giá thầu</h2>
      <p class="muted small" style="margin-top:-4px">Google tối ưu theo các mục tiêu có dấu ✓ "Đặt giá thầu". Mục tiêu nhẹ (xem trang, chỉ đường, tương tác) không nên dùng để đặt giá thầu.</p>
      <div data-r="out"><span class="muted small">Đang tải…</span></div>`,
    async load(root) {
      const d = await api(P.H.base() + '/api/ads/deep/goals'), out = root.querySelector('[data-r=out]');
      if (!d.goals) { out.innerHTML = none('Chưa có dữ liệu mục tiêu chuyển đổi — cần kết nối Google Ads qua API; tự cập nhật 6 giờ / lần.'); return; }
      const G = d.goals, row = (x) => `<tr><td>${esc(x.label)}${x.weak ? ' <span class="badge b-amber">nhẹ</span>' : ''}</td><td class="small">${esc(x.origin_label)}</td><td>${x.biddable ? '<b style="color:var(--green)">✓ Đặt giá thầu</b>' : '<span class="muted">không</span>'}</td></tr>`;
      out.innerHTML = lv(G.notes) + `<div class="tbl"><table><tr><th>Mục tiêu (cấp tài khoản)</th><th>Nguồn</th><th>Đặt giá thầu</th></tr>${G.account.map(row).join('')}</table></div>`
        + (G.campaigns.length ? `<details class="mt-3"><summary><b>Theo từng chiến dịch</b> <span class="muted small">(${G.campaigns.length} chiến dịch đang chạy)</span></summary>${[...G.campaigns].sort((a, b) => (b.custom?.length || 0) - (a.custom?.length || 0)).map((c) => `<h3 class="mt-3">${esc(c.campaign)} <span class="muted small">${c.custom?.length ? `· tự đặt ${c.custom.length} mục tiêu khác tài khoản` : '· theo mục tiêu tài khoản'}</span></h3><div class="tbl"><table><tr><th>Mục tiêu</th><th>Nguồn</th><th>Đặt giá thầu</th></tr>${c.goals.map(row).join('')}</table></div>`).join('')}</details>` : '');
    },
  });

  P.def('budgetSim', {
    html: `<h2>Nếu đổi ngân sách thì được thêm bao nhiêu? (giả lập của Google)</h2>
      <p class="muted small" style="margin-top:-4px">Google tự tính từ đấu giá 7 ngày gần nhất. "Chi phí / chuyển đổi thêm" = mỗi chuyển đổi tăng thêm tốn bao nhiêu so với ngân sách hiện tại — nếu thấp hơn CPA chịu được thì nên tăng.</p>
      <div data-r="out"><span class="muted small">Đang tải…</span></div>`,
    async load(root) {
      const d = await api(P.H.base() + '/api/ads/deep/sims'), out = root.querySelector('[data-r=out]');
      if (!d.sims) { out.innerHTML = none('Chưa có giả lập — Google chỉ có giả lập cho chiến dịch đủ dữ liệu (thường Tìm kiếm chạy ≥ 7 ngày). Cần kết nối Google Ads qua API.'); return; }
      const T = { BUDGET: 'Ngân sách / ngày', TARGET_CPA: 'CPA mục tiêu' };
      out.innerHTML = d.sims.list.map((s) => `<h3 class="mt-3">${esc(s.campaign)} <span class="muted small" style="font-weight:400">· đổi ${esc(T[s.type] || s.type)}${s.current_budget ? ` · hiện tại ${money(s.current_budget)}/ngày` : ''}</span></h3>
        <div class="tbl"><table><tr><th class="num">${esc(T[s.type] || 'Mức')}</th><th class="num">Chi phí (7 ngày)</th><th class="num">Click</th><th class="num">Chuyển đổi</th><th class="num">CPA</th><th class="num">Chi phí / chuyển đổi thêm</th></tr>
        ${s.points.map((p) => `<tr${p.base ? ' style="font-weight:650;background:var(--soft)"' : ''}><td class="num">${money(s.type === 'BUDGET' ? p.budget : p.target_cpa)}${p.base ? ' <span class="badge b-blue">hiện tại</span>' : ''}</td><td class="num">${money(p.cost)}</td><td class="num">${num(p.clicks)}</td><td class="num">${(p.conversions || 0).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}</td><td class="num">${money(p.cpa)}</td><td class="num">${p.marginal_cpa != null ? money(p.marginal_cpa) : '–'}</td></tr>`).join('')}</table></div>`).join('');
    },
  });
})();
