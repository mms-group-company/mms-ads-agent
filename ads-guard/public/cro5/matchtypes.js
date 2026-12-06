// 🔤 Kiểu khớp từ khóa — khớp nào ra khách thật (giao diện, xem hợp đồng ở src/cro5/index.js)
(window.CRO5 = window.CRO5 || []).push({
  key: 'matchTypes', slot: 'matchtypes',
  render(d, H) {
    const { esc, pc, money, nf } = H;
    const head = '<div class="card" style="margin-top:16px"><h2>🔤 Kiểu khớp từ khóa — khớp nào ra khách thật</h2>'
      + '<p class="muted small" style="margin-top:0">Ghép từng click quảng cáo (mã GCLID) với lượt vào web và khách để lại thông tin, chia theo kiểu khớp: chính xác, cụm từ, rộng. Đối sánh rộng được so với cụm từ + chính xác <b>trong cùng chiến dịch</b>.</p>';
    if (!d || !d.ready) {
      return head + `<div class="note warn">${esc((d && d.advice) || 'Chưa có dữ liệu click theo từ khóa — cần Google Ads Script bản mới (gửi click_view).')}</div>`
        + (d && d.coverage != null ? `<p class="muted small">Độ phủ: Script đã gửi về ${pc(d.coverage)} số click Search trong khoảng này (cần ≥ 50%) · ${nf(d.kwClicks || 0)} click có từ khóa (cần ≥ 100).</p>` : '')
        + '<p class="muted small">Cần: Google Ads Script bản mới (Cài đặt → Google Ads Script) để gửi về từng click kèm từ khóa và kiểu khớp, và mã theo dõi trên website để ghép click với khách để lại thông tin.</p></div>';
    }
    const c = d.cmp || {}, b = c.broad || {}, p = c.pe || {};
    const sure = d.sure ? ' <span class="badge b-blue" title="Chênh lệch đủ lớn so với số click — chắc chắn ≥ 95% không phải ngẫu nhiên">chắc chắn ≥ 95%</span>' : '';
    const lv = d.verdict === 'narrow' ? 'warn' : d.verdict === 'expand' ? 'ok' : 'info';
    let h = head + (d.advice ? `<div class="lvl ${lv}">💡 ${esc(d.advice)}</div>` : '');
    if (d.paired && c.ratio != null) {
      h += `<p style="margin:0 0 4px">Click rộng ra khách bằng <b>${nf(c.ratio, 2)} lần</b> cụm từ/chính xác cùng chiến dịch.</p>`
        + `<div class="kpis"><div class="kpi"><div class="l">Khách thật / lẽ ra có (rộng)</div><div class="v">${nf(c.O)} / ~${nf(c.E, 1)}</div></div>`
        + `<div class="kpi"><div class="l">Chi phí/khách: rộng</div><div class="v">${b.cpl != null ? money(b.cpl) : 'chưa ra khách'}</div></div>`
        + `<div class="kpi"><div class="l">Chi phí/khách: cụm từ + chính xác</div><div class="v">${money(p.cpl)}</div></div></div>`;
    }
    h += '<div class="tbl"><table id="croMt"><thead><tr><th>Kiểu khớp</th><th class="num">Click</th><th class="num">Thoát ngay</th><th class="num">Ra khách/click</th><th class="num">Rác</th><th class="num">Chốt (tính đến nay)</th><th class="num">Chi phí ước tính</th><th class="num">Chi phí/khách</th></tr></thead><tbody>'
      + ((d.rows || []).map((r) => `<tr><td class="wrap">${esc(r.name)}${r.key === 'BROAD' ? sure : ''}${r.key === 'NONE' ? ' <span class="badge b-muted">tách riêng</span>' : ''}</td><td class="num">${nf(r.clicks)}</td><td class="num">${pc(r.bounceRate)}</td>`
        + `<td class="num"><b>${pc(r.leadRate)}</b> <span class="muted small">(${nf(r.leads)})</span></td><td class="num">${pc(r.junkRate)}</td><td class="num">${pc(r.close)}</td><td class="num">${money(r.cost)}</td><td class="num">${money(r.cpl)}</td></tr>`).join('')
        || '<tr><td colspan="8" class="muted">Chưa có click nào trong khoảng này.</td></tr>') + '</tbody></table></div>';
    // So trong từng chiến dịch
    if ((d.camps || []).length) {
      h += `<details style="margin-top:10px"><summary class="small">So trong từng chiến dịch (${d.camps.length})</summary><div class="tbl"><table><thead><tr><th>Chiến dịch</th><th class="num">Click rộng</th><th class="num">Khách rộng</th><th class="num">Lẽ ra có</th><th class="num">Rộng ÷ cụm từ/chính xác</th><th class="num">Cụm từ + chính xác ra khách</th><th></th></tr></thead><tbody>`
        + d.camps.map((x) => `<tr><td class="wrap">${esc(x.name)}</td><td class="num">${nf(x.broad.clicks)}</td><td class="num">${nf(x.broad.leads)}</td><td class="num">~${nf(x.E, 1)}</td><td class="num"><b class="${x.ratio != null && x.ratio <= 0.67 ? 'down' : ''}">${x.ratio == null ? '–' : nf(x.ratio, 2) + ' lần'}</b></td>`
          + `<td class="num">${pc(x.pe.leadRate)} <span class="muted small">(${nf(x.pe.clicks)} click)</span></td><td>${x.narrow ? '<span class="badge b-amber">nên thu hẹp</span>' : ''}</td></tr>`).join('') + '</tbody></table></div></details>';
    }
    // Từ khóa rộng nên xem lại
    if ((d.broadKw || []).length) {
      h += '<h3 style="margin-top:14px">Từ khóa rộng nên xem lại</h3><div class="tbl"><table id="croMtKw"><thead><tr><th>Chiến dịch › Nhóm</th><th>Từ khóa</th><th class="num">Click</th><th class="num">Khách</th><th class="num">Rác</th><th class="num">Chi phí</th><th></th></tr></thead><tbody>'
        + d.broadKw.map((k) => {
          const act = !k.ad_group_id ? '<span class="small muted">Cần đồng bộ danh mục tài khoản (Script bản 7+)</span>'
            : k.hasPhrase ? '<span class="small"><span class="badge b-green">Đã có bản cụm từ</span> — tạm dừng bản rộng trong Google Ads</span>'
              : `<button class="sm" data-mt-kw="${esc(k.kw)}" data-mt-ag="${esc(k.ad_group_id)}">Thêm bản cụm từ</button>`;
          return `<tr><td class="wrap"><span class="small">${esc(k.campaign)}${k.adGroup ? ` › ${esc(k.adGroup)}` : ''}</span></td><td class="wrap"><b>${esc(k.kw)}</b>${k.why === 'nolead' ? ' <span class="badge b-red">không ra khách</span>' : ' <span class="badge b-amber">nhiều rác</span>'}</td>`
            + `<td class="num">${nf(k.clicks)}</td><td class="num">${nf(k.leads)}${k.exp != null ? ` <span class="muted small" title="Số khách lẽ ra có nếu ra khách như cụm từ/chính xác">/ ~${nf(k.exp, 1)}</span>` : ''}</td><td class="num">${nf(k.junk)}</td><td class="num">${money(k.cost)}</td><td>${act}</td></tr>`;
        }).join('') + '</tbody></table></div>'
        + '<p class="muted small">Bấm "Thêm bản cụm từ" là duyệt luôn (vào hàng chờ thực hiện trên Google Ads), sau đó <b>tạm dừng bản rộng</b> trong Google Ads. Thêm phủ định cho cụm từ tìm kiếm lãng phí ở <a href="/optimize">🎯 Tối ưu → Từ khóa lãng phí</a>.</p>';
    }
    h += `<p class="muted small" style="margin-bottom:0">Độ phủ click: ${pc(d.coverage)}.</p>`;
    if ((d.notes || []).length) h += `<ul class="items small muted">${d.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>`;
    return h + '</div>';
  },
  bind(el, d, H) {
    el.querySelectorAll('button[data-mt-kw]').forEach((btn) => btn.addEventListener('click', async () => {
      const kw = btn.dataset.mtKw, ag = btn.dataset.mtAg;
      btn.disabled = true;
      try {
        const r = await H.api('/api/growth/add-keyword', { query: kw, ad_group_id: ag, match: 'PHRASE', rule: 'matchtype',
          reason: `Từ khóa rộng "${kw}" ra khách kém/nhiều rác — thêm bản cụm từ (nhớ tạm dừng bản rộng)` });
        // Xem kết quả thật: 'done' = đã thêm trên Google Ads, 'approved' = đang chờ Script thực hiện; còn lại (lỗi / bị bỏ / hết hạn) = CHƯA thêm.
        // Không có id = việc cũ cùng từ khóa đã có sẵn trong hàng chờ.
        const st = r && r.status, old = !!r && r.id == null;
        if (st !== 'done' && st !== 'approved') {
          btn.disabled = false;
          H.toast(old ? `Lần thêm "${kw}" trước đó không thành công nên chưa có bản cụm từ — xem lý do ở 🎯 Tối ưu → Lịch sử hoặc thêm tay trong Google Ads. Chưa nên tạm dừng bản rộng.`
            : `Chưa thêm được từ khóa${r && r.message ? `: ${String(r.message).replace(/[.\s]+$/, '')}` : ''}. Chưa nên tạm dừng bản rộng.`);
          return;
        }
        H.toast((r && r.message) || (st === 'done' ? 'Đã thêm từ khóa' : 'Đã vào hàng chờ'));
        btn.textContent = st === 'done' ? 'Đã thêm — nhớ tạm dừng bản rộng' : `${old ? 'Đã có trong' : 'Đã vào'} hàng chờ — thêm xong mới tạm dừng bản rộng`;
      } catch (e) { btn.disabled = false; if (e.message !== 'login') H.toast(e.message || 'Không thêm được từ khóa'); }
    }));
  },
});
