// 🌙 Khách muốn liên hệ ngoài giờ (giao diện, xem hợp đồng ở src/cro5/index.js) — vẽ BÊN TRONG thẻ "🕘 Giờ & ngày ra khách"
(window.CRO5 = window.CRO5 || []).push({
  key: 'offHours', slot: 'offhours',
  render(d, H) {
    const { esc, pc, money, nf } = H;
    d = d || {};
    const ok = (v) => typeof v === 'number' && Number.isFinite(v);
    const P = (v) => (ok(v) ? pc(v) : '–'), N = (v, k = 0) => (ok(v) ? nf(v, k) : '–'), M = (v) => (ok(v) ? money(v) : '–');
    const mins = (v) => (!ok(v) ? '–' : v < 60 ? `${nf(v, v < 10 ? 1 : 0)} phút` : `${nf(v / 60, 1)} giờ`);
    // Ngày làm việc: [1..6] → "T2–T7"
    const DN = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'], ORD = [1, 2, 3, 4, 5, 6, 0];
    const daysTxt = (ds) => {
      const set = new Set((ds || []).map(Number)); if (set.size === 7) return 'cả tuần';
      const runs = []; let cur = [];
      for (const x of ORD) { if (set.has(x)) cur.push(x); else if (cur.length) { runs.push(cur); cur = []; } }
      if (cur.length) runs.push(cur);
      return runs.map((r) => (r.length >= 3 ? `${DN[r[0]]}–${DN[r[r.length - 1]]}` : r.map((x) => DN[x]).join(', '))).join(', ') || 'chưa chọn ngày';
    };
    const w = d.work, wd = d.widget || {};
    let h = '<div style="margin-top:18px;padding-top:14px;border-top:1px solid var(--line)"><h3>Khách muốn liên hệ ngoài giờ</h3>'
      + '<p class="muted small" style="margin-top:0">So khách tự liên hệ (form website, cuộc gọi tổng đài) trong giờ và ngoài giờ làm việc: phải chờ bao lâu mới được gọi, chốt được bao nhiêu, có đang mất đơn không. Lead nhập tay không tính vì giờ ghi là lúc sale nhập.</p>';
    if (w) h += `<p class="small" style="margin:0 0 8px">Giờ làm việc: <b>${N(w.start)}h–${N(w.end)}h, ${esc(daysTxt(w.days))}</b>${d.workSet ? '' : ' <span class="badge b-amber">mặc định — chưa cài</span>'}, sửa ở <a href="/convert#sale">📈 Chuyển đổi → ☎️ Sale</a>.</p>`;

    // Việc nên làm (trạng thái lấy từ cài đặt nút liên hệ nổi)
    const todo = () => {
      const items = [
        [wd.on && wd.cbOn, 'Form "Để lại SĐT, sáng mai gọi lại" hiện ngoài giờ'],
        [wd.on && wd.offCall, 'Ẩn nút gọi ngoài giờ (khách không gọi vào máy không ai nghe)'],
      ];
      return '<ul class="items">' + items.map(([on, t]) => `<li>${on ? '✅' : '⬜'} ${esc(t)} — <a href="/convert#nut">${on ? 'xem' : 'bật'} ở 📲 Nút liên hệ</a>${!wd.on && !on ? ' <span class="muted small">(nút liên hệ nổi đang tắt)</span>' : ''}</li>`).join('')
        + '<li>💡 Gọi lại khách ngoài giờ trước 9h sáng hôm sau, bật tin Zalo xác nhận ngay — <a href="/leads#goi-khach">Gọi khách</a></li>'
        + (d.bidHint ? `<li>💡 ${esc(d.bidHint.text)} — <a href="${esc(d.bidHint.link || '/optimize')}">🎯 Tối ưu</a></li>` : '') + '</ul>';
    };
    const demandLine = () => {
      const ds = d.demand || [];
      if (!ds.length) return '';
      return `<p class="small" style="margin:6px 0">Lượt bấm liên hệ ngoài giờ: ${ds.map((g) => `${esc(g.name)} <b>${P(g.offShare)}</b> <span class="muted">(${N(g.n)})</span>`).join(' · ')}`
        + (d.callback && (d.callback.opens || d.callback.leads) ? ` · 🌙 Form gọi lại: ${N(d.callback.opens)} khách mở, ${N(d.callback.leads)} để lại số` : '') + '.</p>';
    };

    if (!d.ready) {
      h += `<div class="note">${ok(d.total) && d.total > 0 ? `Mới có ${nf(d.total)} khách tự liên hệ (form website, cuộc gọi tổng đài) trong khoảng này — cần ít nhất 20 để so trong giờ và ngoài giờ.`
        : 'Chưa có khách tự liên hệ (form website, cuộc gọi tổng đài) trong khoảng này.'} Chọn khoảng ngày dài hơn, gắn mã theo dõi lên website hoặc nối tổng đài (<a href="/convert#goi">📈 Chuyển đổi → 📞 Theo dõi cuộc gọi</a>) để có thêm dữ liệu.</div>`;
      return h + demandLine() + todo() + '</div>';
    }

    // 3 ô số
    const ms = d.missed;
    const missedV = !ms ? '<span class="small muted">Cần nối tổng đài</span>'
      : `${ms.off == null ? '–' : P(ms.off)} / ${ms.in == null ? '–' : P(ms.in)}${ms.off == null || ms.in == null ? ' <span class="small muted">(ít cuộc gọi)</span>' : ''}`;
    const sure = d.loss ? ' <span class="badge b-blue" title="Chênh lệch đủ lớn so với số khách — chắc chắn ≥ 95% không phải ngẫu nhiên">chắc chắn ≥ 95%</span>'
      : d.lossNote ? `<div class="small muted">${esc(d.lossNote)}</div>` : '';
    h += '<div class="kpis">'
      + `<div class="kpi"><div class="l">Lượt bấm liên hệ rơi vào ngoài giờ</div><div class="v">${P(d.offShare)}</div>${d.offShare == null ? '<div class="small muted">Cần ≥ 10 lượt bấm gọi / Zalo / form</div>' : ''}</div>`
      + `<div class="kpi"><div class="l">Gọi nhỡ: ngoài giờ / trong giờ</div><div class="v">${missedV}</div></div>`
      + `<div class="kpi"><div class="l">Tỉ lệ chốt: ngoài giờ / trong giờ</div><div class="v">${P(d.offClose)} / ${P(d.inClose)}${sure}</div></div></div>`;
    if (d.advice) h += `<div class="lvl ${d.loss ? 'warn' : 'info'}">💡 ${esc(d.advice)}</div>`;

    // Bảng theo nhóm giờ
    const rows = d.rows || [];
    h += '<div class="tbl"><table><thead><tr><th>Nhóm giờ</th><th class="num">Khách</th><th class="num">%</th><th class="num">Chờ thật</th><th class="num">Chưa gọi sau 1 ngày</th><th class="num">Tỉ lệ chốt</th><th class="num">Doanh thu/khách</th><th class="num">Chi phí ước tính</th><th class="num">Chi phí/đơn</th></tr></thead><tbody>'
      + (rows.map((r) => {
        const bad = r.key !== 'in' && ok(r.close) && ok(d.inClose) && r.n >= 10 && r.close < d.inClose * 0.6;
        return `<tr><td class="wrap">${esc(r.name)}</td><td class="num">${N(r.n)}</td><td class="num">${P(r.share)}</td><td class="num">${mins(r.waitMin)}</td><td class="num">${P(r.uncontacted)}</td>`
          + `<td class="num"><b${bad ? ' class="down"' : ''}>${P(r.close)}</b></td><td class="num">${M(r.revPerLead)}</td><td class="num">${M(r.cost)}${ok(r.visits) && r.visits ? ` <span class="muted small">(${nf(r.visits)} lượt)</span>` : ''}</td><td class="num">${M(r.cps)}</td></tr>`;
      }).join('') || '<tr><td colspan="9" class="muted">Chưa có dữ liệu</td></tr>') + '</tbody></table></div>'
      + '<p class="muted small" style="margin:4px 0 8px">Chờ thật = từ lúc khách để lại thông tin đến lần gọi đầu, tính cả thời gian qua đêm (bỏ cuộc gọi đã nghe máy). Chi phí theo khung là ước tính: lượt vào từ quảng cáo × chi phí trung bình mỗi lượt, giả định giá click như nhau mọi giờ (thực tế giá ban đêm thường rẻ hơn).</p>';

    h += demandLine();
    // Khách bấm gọi ngoài giờ mà không đi tiếp
    if (ok(d.lostCalls) && d.lostCalls > 0) {
      h += d.lostMode === 'measured'
        ? `<div class="lvl warn">📵 ${nf(d.lostCalls)} khách bấm gọi từ quảng cáo ngoài giờ không có cuộc gọi được nghe máy hay để lại thông tin trong 48 giờ.</div>`
        : `<div class="lvl warn">📵 Khách bấm gọi ngoài giờ để lại thông tin ${P(d.clicks && d.clicks.offFollow)}, trong giờ ${P(d.clicks && d.clicks.inFollow)} — ước ~${nf(d.lostCalls, 1)} khách bị lỡ.</div>`;
    } else if (d.lostNote) h += `<p class="small muted" style="margin:4px 0">${esc(d.lostNote)}</p>`;
    if (d.lostMode === 'measured' && d.clicks && d.clicks.off) h += `<p class="small muted" style="margin:4px 0">Chỉ đếm được khách đến từ quảng cáo (${N(d.clicks.offAds)}/${N(d.clicks.off)} khách bấm gọi ngoài giờ): khách vào tự nhiên hay gõ trực tiếp gọi số chính nên không gắn được với lượt bấm.</p>`;
    if (d.lostMode !== 'measured' && d.clicks && d.clicks.off) h += '<p class="small muted" style="margin:4px 0">Chưa thấy được cuộc gọi thật: bật Theo dõi cuộc gọi theo từng lượt click ở <a href="/convert#goi">📈 Chuyển đổi → 📞 Theo dõi cuộc gọi</a>.</p>';
    return h + todo() + '</div>';
  },
  bind() {},
});
