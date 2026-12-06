// 🎛️ Nút liên hệ nào hiệu quả (giao diện, xem hợp đồng ở src/cro5/index.js)
(function () {
  const DEV = { mobile: 'điện thoại', desktop: 'máy tính' };
  const HEAD = '<div class="card" style="margin-top:16px"><h2>🎛️ Nút liên hệ nào hiệu quả</h2>'
    + '<p class="muted small" style="margin-top:0">Từng nút gọi / Zalo / form / nút nổi trên từng trang, tách điện thoại và máy tính: bao nhiêu người xem trang thì bấm, bấm rồi có ra khách thật không.</p>';
  const NOTE = 'Zalo/Messenger và nút nổi Form chỉ đếm lượt bấm (chưa nối được với khách); nút gọi cần bật số theo lượt click mới biết ra khách. '
    + 'Máy tính bảng được tính vào máy tính (bản đồ click thì gộp máy tính bảng vào điện thoại). Ô màu đỏ = thấp hơn hẳn các trang khác, không phải do ngẫu nhiên.';
  const ISS = { format: ['lvl bad', '❌'], noswap: ['lvl bad', '❌'], typo: ['lvl warn', '🟠'], other: ['note', '🟡'] };
  const FLAG = { low: ['b-red', 'ít bấm'], junk: ['b-amber', 'nhiều rác'], noconv: ['b-amber', 'ít thành cuộc gọi'] };
  const TYPE = { call: 'nút gọi', chat: 'Zalo/chat', form: 'form', other: 'nút nổi khác' };

  function render(d, H) {
    const { esc, pc, money, nf } = H;
    d = d || {};
    const num = (v, k = 0) => (v == null || !Number.isFinite(v) ? '–' : nf(v, k));
    let h = '';
    // Lỗi link gọi: ❌ đỏ (sai định dạng / không đổi số theo dõi), cam (gõ nhầm), vàng (số lạ — cần kiểm tra)
    const iss = d.telIssues || [];
    if (iss.length) h += '<div id="croTelIssues">' + iss.map((x) => { const c = ISS[x.kind] || ISS.other; return `<div class="${c[0]}" style="margin-bottom:6px">${c[1]} ${esc(x.text)} <span class="small">(${num(x.clicks)} lượt bấm)</span></div>`; }).join('') + '</div>';
    if (!d.ready) return HEAD + h + `<div class="note">${esc(d.note || 'Chưa đủ dữ liệu: cần mã theo dõi trên website và ít nhất 300 lượt xem trang trong khoảng này để so sánh các nút liên hệ.')}</div></div>`;

    const rows = d.rows || [], sales = !!d.anySales;
    const cur = rows.some((r) => r.dev === 'mobile') || !rows.length ? 'mobile' : 'desktop';
    h += `<div class="row" style="margin:8px 0">${['mobile', 'desktop'].map((v) => `<button class="sm${v === cur ? ' primary' : ''}" data-pdev="${v}">${v === 'mobile' ? '📱 Điện thoại' : '💻 Máy tính'}</button>`).join('')}</div>`;
    const cols = sales ? 8 : 6;
    const head = '<thead><tr><th>Điểm liên hệ</th><th>Trang</th><th class="num">Lượt xem</th><th class="num">Bấm/100 lượt xem</th><th class="num">Ra khách hợp lệ</th><th class="num">% rác</th>'
      + (sales ? '<th class="num">Chốt</th><th class="num">Doanh thu/100 lượt xem</th>' : '') + '</tr></thead>';
    const okCell = (r) => {
      if (r.okRate == null) return r.type === 'call' ? '<span class="muted" title="Cần bật số theo lượt click (📈 Chuyển đổi → 📞 Theo dõi cuộc gọi)">–</span>' : '–';
      let s = `${pc(r.okRate)} <span class="muted small">(${num(r.ok)}/${num(r.measured)})</span>`;
      if (r.connectRate != null) s += `<div class="muted small">${pc(r.connectRate)} thành cuộc gọi</div>`;
      return s;
    };
    const tr = (r) => {
      const f = r.flags || [], cls = (k) => (f.includes(k) ? ' down' : '');
      const badges = f.map((k) => (FLAG[k] ? `<span class="badge ${FLAG[k][0]}">${FLAG[k][1]}</span>` : '')).join(' ');
      return `<tr data-dev="${esc(r.dev)}"${r.dev !== cur ? ' hidden' : ''}><td class="wrap">${esc(r.label)}${badges ? `<div>${badges}</div>` : ''}</td><td class="wrap">${esc(r.page)}</td>`
        + `<td class="num">${num(r.views)}</td><td class="num${cls('low')}"><b>${num(r.per100, 1)}</b> <span class="muted small">(${num(r.sessions)})</span></td>`
        + `<td class="num${cls('noconv')}">${okCell(r)}</td><td class="num${cls('junk')}">${pc(r.junkRate)}</td>`
        + (sales ? `<td class="num">${pc(r.close)}</td><td class="num">${money(r.revPer100)}</td>` : '') + '</tr>';
    };
    const empty = ['mobile', 'desktop'].filter((v) => !rows.some((r) => r.dev === v))
      .map((v) => `<tr data-dev="${v}"${v !== cur ? ' hidden' : ''}><td colspan="${cols}" class="muted">Chưa có nút nào đủ 30 lượt xem trên ${DEV[v]}.</td></tr>`).join('');
    h += `<div class="tbl"><table id="croPoints">${head}<tbody>${rows.map(tr).join('')}${empty}</tbody></table></div>`;
    // trung bình bấm / 100 lượt xem theo loại nút
    const avg = d.avg || {};
    for (const v of ['mobile', 'desktop']) {
      const parts = Object.keys(TYPE).filter((t) => avg[t] && avg[t][v] != null).map((t) => `${TYPE[t]} ${num(avg[t][v], 1)}`);
      if (parts.length) h += `<p class="muted small" data-dev="${v}"${v !== cur ? ' hidden' : ''} style="margin:6px 0 0">Trung bình trên ${DEV[v]} (bấm/100 lượt xem): ${esc(parts.join(' · '))}</p>`;
    }
    h += `<p class="muted small">${esc(NOTE)}</p>`;

    // Bấm gọi → thành cuộc gọi
    const c = d.calls || {}, by = c.byDev || {};
    h += '<h3 style="margin-top:14px">☎️ Bấm gọi → thành cuộc gọi</h3>';
    if (c.session) {
      const any = ['mobile', 'desktop'].some((v) => by[v] && by[v].sessions);
      h += any ? '<div class="tbl"><table id="croCallConn"><thead><tr><th>Thiết bị</th><th class="num">Lượt bấm gọi</th><th class="num">Thành cuộc gọi</th><th class="num">Nghe máy</th><th class="num">Gọi nhỡ</th></tr></thead><tbody>'
        + ['mobile', 'desktop'].map((v) => { const o = by[v] || {};
          return `<tr><td>${v === 'mobile' ? 'Điện thoại' : 'Máy tính'}</td><td class="num">${num(o.sessions)}</td><td class="num"><b>${num(o.connected)}</b> <span class="muted small">(${o.connectRate == null ? 'cần ≥ 10 lượt' : pc(o.connectRate)})</span></td><td class="num">${num(o.answered)}</td><td class="num">${num(o.missed)}</td></tr>`; }).join('')
        + '</tbody></table></div><p class="muted small" style="margin:4px 0 0">Đếm theo lượt truy cập từ quảng cáo đã được giữ số; "thành cuộc gọi" = có cuộc gọi tới số theo dõi trong 15 phút sau khi bấm.</p>'
        : '<div class="empty">Chưa có lượt bấm gọi nào từ lượt vào quảng cáo được giữ số trong khoảng này.</div>';
    } else {
      const m = by.mobile || {}, k = by.desktop || {};
      h += (m.sessions || k.sessions)
        ? `<div class="tbl"><table id="croCallConn"><thead><tr><th>Thiết bị</th><th class="num">Lượt có bấm gọi</th><th class="num">Số lần bấm</th></tr></thead><tbody>`
          + `<tr><td>Điện thoại</td><td class="num">${num(m.sessions)}</td><td class="num">${num(m.clicks)}</td></tr><tr><td>Máy tính</td><td class="num">${num(k.sessions)}</td><td class="num">${num(k.clicks)}</td></tr></tbody></table></div>`
          + `<p class="small">${pc(c.deskShare)} lượt bấm gọi đến từ máy tính — máy tính thường không gọi được qua link "tel:".</p>`
        : '<div class="empty">Chưa có lượt bấm nút gọi nào trong khoảng này.</div>';
    }
    for (const n of c.notes || []) h += `<div class="lvl ${c.session ? 'warn' : 'info'}" style="margin-top:6px">${esc(n)}</div>`;
    // Lời khuyên
    const adv = d.advice || [];
    if (adv.length) h += '<div id="croPointsNote" style="margin-top:10px">' + adv.map((a) => `<div class="note" style="margin-top:6px">💡 ${esc(a)}</div>`).join('') + '</div>';
    return HEAD + h + '</div>';
  }

  // Lọc Điện thoại / Máy tính ngay trên trình duyệt
  function bind(el) {
    if (!el || !el.querySelectorAll) return;
    const btns = el.querySelectorAll('[data-pdev]');
    btns.forEach((b) => b.addEventListener('click', () => {
      const v = b.getAttribute('data-pdev');
      btns.forEach((x) => x.classList.toggle('primary', x === b));
      el.querySelectorAll('[data-dev]').forEach((x) => { x.hidden = x.getAttribute('data-dev') !== v; });
    }));
  }

  (window.CRO5 = window.CRO5 || []).push({ key: 'points', slot: 'points', render, bind });
})();
