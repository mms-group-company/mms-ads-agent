/* Chia lại ngân sách giữa các chiến dịch (chi phí biên). Chuyển từ Lợi nhuận & mục tiêu → "Dồn tiền vào đâu"
   sang Tối ưu tự động → Ngân sách (giai đoạn 4: ngân sách một chỗ). API giữ nguyên /api/biz/allocation. */
(function () {
  'use strict';
  const P = window.AGParts, { money, pct, esc, api, busy, toast } = P.H;
  P.def('alloc', {
    html: `<h2>Chia lại ngân sách: chiến dịch nào nên thêm / bớt tiền?</h2>
      <p class="muted small" style="margin-top:-4px">Thêm tiền thì thêm được bao nhiêu chuyển đổi: ưu tiên giả lập ngân sách của chính Google Ads; chiến dịch chưa có giả lập thì so các ngày tiêu nhiều với ngày tiêu ít (60 ngày). Chiến dịch có "chi phí biên" thấp nên được thêm tiền; chiến dịch bão hòa nên bớt. Bấm <b>Tạo đề xuất</b> → duyệt ở tab Quy tắc tự động trước khi đổi thật trên Google Ads.</p>
      <div data-r="moves"></div><div class="tbl" data-r="tbl"></div>`,
    init(root) {
      root.querySelector('[data-r=moves]').addEventListener('click', (e) => {
        const b = e.target.closest('[data-move]'); if (!b) return;
        busy(b, async () => { const r = await api(P.H.base() + '/api/biz/allocation/apply', { index: Number(b.dataset.move) }); toast(r.message); b.textContent = 'Đã tạo đề xuất'; b.dataset.done = '1'; });
      });
    },
    async load(root) {
      const d = await api(P.H.base() + '/api/biz/allocation');
      root.querySelector('[data-r=moves]').innerHTML = d.moves.length ? d.moves.map((m, i) => `<div class="p-rule mb-2"><div><b>${esc(m.text)}</b></div>
        <div class="small p-up">${m.gainMonthly > 0 ? `≈ +${m.gainMonthly} chuyển đổi / tháng với cùng tổng tiền` : ''}${m.source === 'google' ? ' <span class="muted">· theo giả lập Google</span>' : ''}</div>
        <div class="row mt-2"><button class="ok sm" data-move="${i}">Tạo đề xuất đổi ngân sách</button></div></div>`).join('')
        : '<div class="note">Chưa có đề xuất chuyển tiền: cần ít nhất 2 chiến dịch đang chạy có ≥ 20 ngày chi tiêu và chênh lệch chi phí biên rõ rệt.</div>';
      root.querySelector('[data-r=tbl]').innerHTML = d.items.length ? `<table class="mt-3"><tr><th>Chiến dịch</th><th class="num">Tiêu / ngày</th><th class="num">Chuyển đổi / ngày</th><th class="num">CPA trung bình</th><th class="num">Chi phí biên</th><th class="num">Mất do hết NS</th><th>Nhận xét</th></tr>
        ${d.items.map((x) => `<tr><td class="wrap">${esc(x.name)}${x.status === 'PAUSED' ? ' <span class="badge b-muted">tạm dừng</span>' : ''}</td><td class="num">${money(x.dailyCost)}</td><td class="num">${(x.dailyConv || 0).toFixed(1)}</td><td class="num">${money(x.cpa)}</td>
          <td class="num">${x.saturated ? '<span class="badge b-red">bão hòa</span>' : x.marginal != null ? money(x.marginal) + (x.marginalDown != null && x.source === 'google' ? `<div class="small muted">bớt tiền: mất 1 / ${money(x.marginalDown)}</div>` : '') + `<div class="small muted">${x.source === 'google' ? 'theo giả lập Google' : 'theo lịch sử'} · độ tin ${esc(x.confidence)}</div>` : '–'}</td><td class="num">${x.budgetLost != null ? pct(x.budgetLost) : '–'}</td><td class="small">${esc(x.advice)}</td></tr>`).join('')}</table>`
        : UI.empty({ title: 'Chưa có số liệu chiến dịch', text: 'Cần kết nối Google Ads (API hoặc Script) để biết chiến dịch nào thiếu hay thừa ngân sách.', href: '/start#sec-ads', cta: 'Kết nối Google Ads →' });
    },
  });
})();
