// 🔁 Bỏ dở form rồi có quay lại không (giao diện, xem hợp đồng ở src/cro5/index.js) — thẻ rộng hết hàng, ngay sau "☎️ Kênh liên hệ / 🧭 Hành trình"
(function () {
  // [nhóm, tên, màu] — thứ tự trên thanh chia
  const G = [
    ['same', 'Liên hệ luôn trong lượt đó (gọi/Zalo)', 'var(--blue)'],
    ['back_lead', 'Quay lại & liên hệ trong 7 ngày', 'var(--green)'],
    ['back_nolead', 'Quay lại nhưng chưa liên hệ', 'var(--amber)'],
    ['gone', 'Không thấy quay lại', 'var(--red)'],
  ];
  // Tên ô dễ hiểu: BẢN SAO của FIELD_NAMES / fieldLabel trong src/cro5/abandon.js (trình duyệt không import được) — sửa bên đó thì sửa cả ở đây
  const FIELD_NAMES = {
    'Số điện thoại': ['phone', 'sdt', 'sodienthoai', 'dienthoai', 'tel', 'mobile', 'phonenumber', 'sodt', 'didong'],
    'Họ tên': ['name', 'hoten', 'fullname', 'ten'],
    Email: ['email', 'mail'],
    'Lời nhắn': ['note', 'message', 'noidung', 'ghichu', 'loinhan', 'textarea'],
    'Địa chỉ': ['address', 'diachi'],
    'Dịch vụ': ['service', 'dichvu'],
  };
  const FIELD_KEY = new Map(Object.entries(FIELD_NAMES).flatMap(([label, ks]) => ks.map((k) => [k, label])));
  const fieldNorm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase()
    .replace(/[^a-z0-9]/g, '').replace(/^your/, '').replace(/\d+$/, '');
  const fieldLabel = (s) => FIELD_KEY.get(fieldNorm(s)) || String(s ?? '');
  const HEAD = '<div class="card" style="margin-top:16px"><h2>🔁 Bỏ dở form rồi có quay lại không?</h2>'
    + '<p class="muted small" style="margin-top:0">Khách đã bắt đầu điền form rồi bỏ đi: trong 7 ngày sau họ liên hệ bằng cách khác, quay lại liên hệ, hay không thấy quay lại. '
    + 'Tính theo khách (mỗi người 1 lần), khác số "lượt bỏ dở" ở 📈 Chuyển đổi.</p>';

  function render(d, H) {
    const { esc, pc, nf } = H;
    d = d || {};
    const ok = (v) => typeof v === 'number' && Number.isFinite(v);
    const P = (v) => (ok(v) ? pc(v) : '–'), N = (v, k = 0) => (ok(v) ? nf(v, k) : '–');
    const dm = (s) => (typeof s === 'string' && s.length >= 10 ? `${s.slice(8, 10)}/${s.slice(5, 7)}` : '');

    if (!d.ready) {
      const msg = d.reason === 'recent'
        ? 'Khoảng ngày đang xem nằm trong 7 ngày gần đây — chưa đủ 7 ngày để biết khách bỏ dở form có quay lại không. Chọn khoảng dài hơn (ví dụ 30 ngày).'
        : `${ok(d.n) && d.n > 0 ? `Mới có ${nf(d.n)} khách bỏ dở form đã qua 7 ngày trong khoảng này. ` : 'Chưa có khách bỏ dở form nào đã qua 7 ngày trong khoảng này. '}`
          + 'Cần ≥ 30 khách bỏ dở form đã qua 7 ngày (mã theo dõi bản mới tự ghi trên trang có form). Chọn khoảng ngày dài hơn hoặc chờ thêm vài ngày.';
      return HEAD + `<div class="note">${esc(msg)}</div></div>`;
    }

    const gs = d.groups || {};
    const segs = G.map(([k, name, col]) => { const g = gs[k] || {}; return { k, name, col, n: ok(g.n) ? g.n : 0, s: ok(g.share) ? g.share : 0 }; });
    let h = HEAD + `<p class="small" style="margin:0 0 6px">Tính trên <b>${N(d.n)}</b> khách bỏ dở form${d.from && d.to ? ` từ ${esc(dm(d.from))} đến ${esc(dm(d.to))}` : ''} (chỉ người đã qua đủ 7 ngày để theo dõi${d.capped ? '; lấy 3.000 khách gần nhất' : ''}).</p>`;

    // Thanh chia 4 màu (độ rộng theo số khách) + chú thích có %
    h += '<div id="croAbBar" style="display:flex;height:28px;border-radius:6px;overflow:hidden;background:var(--soft);margin:8px 0 6px">'
      + segs.filter((x) => x.n > 0).map((x) => `<div style="flex:${x.n} 1 0;min-width:0;background:${x.col};color:var(--card);font-size:12px;font-weight:600;line-height:28px;text-align:center;overflow:hidden;white-space:nowrap" title="${esc(x.name)}: ${esc(P(x.s))} (${esc(N(x.n))} khách)">${x.s >= 0.08 ? esc(P(x.s)) : ''}</div>`).join('')
      + '</div><div class="row small" style="gap:4px 14px;margin-bottom:8px">'
      + segs.map((x) => `<span><span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${x.col};margin-right:5px;vertical-align:-1px"></span>${esc(x.name)}: <b>${esc(P(x.s))}</b> <span class="muted">(${esc(N(x.n))})</span></span>`).join('')
      + '</div>';

    // Quay lại sau bao lâu, qua nguồn nào
    const src = d.sources || [], top = src[0];
    const back = (gs.back_lead?.n || 0) + (gs.back_nolead?.n || 0);
    h += back
      ? `<p class="small" style="margin:4px 0">${ok(d.medianDays) ? `Quay lại liên hệ sau trung vị <b>${esc(N(d.medianDays, 1))} ngày</b>` : 'Chưa có khách quay lại liên hệ'}`
        + `${top ? `, khách quay lại chủ yếu qua <b>${esc(top.name)}</b> (${esc(P(top.share))})` : ''}.`
        + `${src.length > 1 ? ` <span class="muted">Nguồn quay lại: ${src.map((x) => `${esc(x.name)} ${esc(N(x.n))}`).join(' · ')}.</span>` : ''}</p>`
      : '<p class="small" style="margin:4px 0">Chưa thấy khách bỏ dở nào quay lại trong 7 ngày (trên cùng máy và trình duyệt).</p>';

    // Số chắc hơn: chỉ trình duyệt giữ được cookie
    const rl = d.reliable || {};
    h += ok(rl.n) && rl.n > 0
      ? `<p class="small" style="margin:4px 0">Trình duyệt theo dõi được (không tính iPhone/Safari, Zalo, Facebook): quay lại liên hệ <b>${esc(P(rl.rescue))}</b>, không thấy quay lại <b>${esc(P(rl.gone))}</b> (${esc(N(rl.n))} khách)${rl.n < 30 ? ' <span class="badge b-muted">ít khách — chỉ tham khảo</span>' : ''}.</p>`
      : '<p class="small" style="margin:4px 0">Trình duyệt theo dõi được (không tính iPhone/Safari, Zalo, Facebook): chưa có khách nào — mọi số trên là mức tối thiểu.</p>';

    // Bảng theo ô dừng + theo thiết bị
    const row = (name, x, few) => `<tr><td style="overflow-wrap:anywhere">${name}${few ? ' <span class="badge b-muted">ít khách</span>' : ''}</td><td class="num">${esc(N(x.n))}</td>`
      + `<td class="num"><b${ok(x.gone) && x.gone >= 0.7 ? ' class="down"' : ''}>${esc(P(x.gone))}</b></td><td class="num">${esc(P(x.rescue))}</td></tr>`;
    const fs = d.fields || [], ds = d.devices || [];
    // tên dễ hiểu, kèm tên gốc trên web (mờ) khi khác hẳn — để biết là ô nào trong form
    // hai ô khác tên gốc mà cùng tên dễ hiểu (vd "your-email" và "email") → luôn kèm tên gốc để phân biệt
    const dupL = new Map(); for (const x of fs) { const l = fieldLabel(x.field); dupL.set(l, (dupL.get(l) || 0) + 1); }
    const fname = (raw) => { const l = fieldLabel(raw); return esc(l) + (fieldNorm(l) !== fieldNorm(raw) || dupL.get(l) > 1 ? ` <span class="muted small">(${esc(raw)})</span>` : ''); };
    h += '<div class="tbl"><table id="croAbFields"><thead><tr><th>Dừng ở ô</th><th class="num">Khách</th><th class="num" style="white-space:normal">Không thấy quay lại</th><th class="num" style="white-space:normal">Quay lại liên hệ</th></tr></thead><tbody>'
      + (fs.map((x) => row(fname(x.field), x, x.n < 20)).join('') || '<tr><td colspan="4" class="muted">Chưa có ô nào đủ 5 khách dừng lại.</td></tr>')
      + (ds.length ? '<tr><td colspan="4"><b>Theo thiết bị</b></td></tr>' + ds.map((x) => row(esc(x.name), x, x.n < 20)).join('') : '')
      + '</tbody></table></div>'
      + '<p class="muted small" style="margin:4px 0 8px">Khách dừng ở ô cuối vốn đã gần xong, nên đừng chỉ dựa vào bảng để kết luận ô nào "xấu". Máy tính thường nhận ra khách quay lại tốt hơn điện thoại (không bị Safari cắt cookie) — chênh lệch giữa thiết bị phần lớn do cách đo, không hẳn do form.</p>';

    // Lời khuyên + giới hạn đo (phần tử cuối của advice luôn là ghi chú giới hạn đo)
    const adv = (d.advice || []).filter((t) => typeof t === 'string' && t);
    const tips = adv.slice(0, -1), lim = adv[adv.length - 1];
    h += '<div id="croAbNote">'
      + tips.map((t) => `<div class="lvl ${/^Đa số/.test(t) ? 'warn' : 'info'}">💡 ${esc(t.replace(/\.?$/, '.'))}</div>`).join('')
      + (lim ? `<div class="note">${esc(lim)}</div>` : '')
      + '<p class="muted small" style="margin:6px 0 0">Tính theo khách (mỗi người 1 lần), khác số "lượt bỏ dở" ở 📈 Chuyển đổi. Không tính lead nhập tay (không gắn được với lượt vào web). '
      + 'Xem ô hay bị bỏ theo từng trang ở <a href="/convert#pheu">📈 Chuyển đổi → Phễu & form</a>.</p></div>';
    return h + '</div>';
  }

  (window.CRO5 = window.CRO5 || []).push({ key: 'abandon', slot: 'abandon', render, bind() {}, fieldLabel });
})();
