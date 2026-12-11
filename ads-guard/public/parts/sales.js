/* Gọi khách đúng hạn: lead chờ gọi, SLA, xếp hạng sale, cài đặt đội sale, nhật ký chăm sóc.
   Chuyển từ Chuyển đổi website sang Khách liên hệ → tab Gọi khách (giai đoạn 4). API giữ nguyên /api/cv/sales. */
(function () {
  'use strict';
  const P = window.AGParts, { money, pct, esc, when, api, busy, toast } = P.H;
  const badge = (txt, c) => `<span class="badge b-${c}">${esc(txt)}</span>`;
  const empty = (cols, msg) => `<tr><td colspan="${cols}" class="empty">${esc(msg)}</td></tr>`;
  const DAYN = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  const KIND = { followup: 'Đã gọi lại', followup_tg: 'Nhắc chăm sóc', email: 'Email cảm ơn', escalate: 'Báo quản lý', reassign: 'Chuyển sale' };

  P.def('sales', {
    html: `<div class="card">
      <h2>Lead đang chờ gọi <span data-r="waitBadge"></span></h2>
      <p class="muted small" style="margin-top:-4px">Thời gian chờ chỉ tính giờ làm việc. Lead quá <b data-r="remindTxt"></b> phút → Telegram nhắc sale; quá <b data-r="escTxt"></b> phút → báo quản lý. Danh sách này luôn là lead đang chờ lúc này, không theo khoảng thời gian.</p>
      <div class="tbl"><table><thead><tr><th>#</th><th>Khách</th><th>Giao cho</th><th class="num">Đã chờ</th><th>Nhắc</th></tr></thead><tbody data-r="waiting"></tbody></table></div>
    </div>
    <div class="card">
      <h2>Gọi đúng hạn (SLA) <span class="muted small" data-r="rlabel"></span></h2>
      <p class="muted small" style="margin-top:-4px">Cam kết gọi khách trong <b data-r="slaTxt"></b> phút làm việc. Lead đã chốt / rác mà chưa bấm "Đã liên hệ" không tính trễ.</p>
      <div data-r="slaKpi" class="row" style="gap:18px"></div>
      <div class="p-grid2" style="margin-top:8px">
        <div><h3>Theo sale</h3><div class="tbl"><table><thead><tr><th>Sale</th><th class="num">Đúng hạn</th><th class="num">Trễ</th><th class="num">Tỉ lệ</th></tr></thead><tbody data-r="slaReps"></tbody></table></div></div>
        <div><h3>Đang trễ cam kết</h3><div class="tbl"><table><thead><tr><th>#</th><th>Khách</th><th>Giao cho</th><th class="num">Đã chờ</th></tr></thead><tbody data-r="slaLate"></tbody></table></div></div>
      </div>
    </div>
    <div class="card">
      <h2>Bảng xếp hạng sale <span class="muted small" data-r="rlabel"></span></h2>
      <div class="tbl"><table><thead><tr><th>Sale</th><th class="num">Lead</th><th class="num">Đã gọi</th><th class="num">Gọi nhanh</th><th class="num">Thời gian gọi (giữa)</th><th class="num">Chốt</th><th class="num">Doanh thu</th><th class="num">Tỷ lệ chốt</th></tr></thead><tbody data-r="board"></tbody></table></div>
      <p class="muted small" data-r="boardNote"></p>
    </div>
    <details class="card" data-r="cfg">
      <summary><b>Cài đặt đội sale</b> <span class="muted small">— danh sách sale, chia lead, nhắc gọi, giờ làm việc, chăm sóc lại</span></summary>
      <div class="p-rules" style="margin-top:12px">
        <div class="p-rule">
          <h3>Danh sách sale (chia lead lần lượt)</h3>
          <div data-r="reps"></div>
          <div class="row" style="margin-top:8px"><button data-r="addRep">+ Thêm sale</button>
            <label class="row">Chia lead <select data-r="sAssign"><option value="round">Lần lượt cho từng sale</option><option value="load">Cho sale đang ít lead mở nhất</option><option value="off">Không chia</option></select></label></div>
          <p class="muted small">Nhập tên Telegram (dạng @ten) để hệ thống gọi tên sale trong nhóm khi có lead / nhắc gọi. "Tối đa": số lead đang mở (mới / đã liên hệ chưa chốt) — đủ thì tạm không chia thêm cho sale đó.</p>
        </div>
        <div class="p-rule">
          <h3>Quy tắc chia riêng (ưu tiên trước khi chia đều)</h3>
          <div data-r="routes"></div>
          <button data-r="addRoute" style="margin-top:6px">+ Thêm quy tắc</button>
          <p class="muted small" style="margin:4px 0 0">Ví dụ: chiến dịch chứa "Hà Nội" → sale Hà Nội; trang chứa "/bao-gia" → sale giỏi chốt. Sale nghỉ hoặc đã đủ giới hạn thì chia đều như bình thường.</p>
          <label style="margin-top:8px">Quá <input type="number" data-r="sReassign" min="0" max="1440" style="width:70px"> phút làm việc chưa gọi → <b>chuyển cho sale khác</b> (0 = tắt; mỗi lead chuyển 1 lần)</label>
        </div>
        <div class="p-rule">
          <h3>Nhắc gọi ngay</h3>
          <label>Nhắc sale sau <input type="number" data-r="sRemind" min="1" max="240" style="width:80px"> phút</label>
          <label>Báo quản lý sau <input type="number" data-r="sEsc" min="2" max="1440" style="width:80px"> phút</label>
          <label>Cam kết gọi (SLA) trong <input type="number" data-r="sSla" min="1" max="1440" style="width:70px"> phút</label>
          <label>Quản lý (Telegram) <input data-r="sManager" placeholder="@quanly" style="width:140px"></label><br>
          <label>Giờ làm việc từ <input type="number" data-r="sStart" min="0" max="23" style="width:70px"> h đến <input type="number" data-r="sEnd" min="1" max="24" style="width:70px"> h</label>
          <span data-r="sDays"></span>
          <p class="muted small" style="margin:4px 0 0">Giờ làm việc cũng dùng cho Nút liên hệ nổi trên website (ngoài giờ hiện "Để lại SĐT, sáng mai gọi lại").</p>
        </div>
        <div class="p-rule">
          <h3>Chăm sóc lại lead chưa chốt</h3>
          <label><input type="checkbox" data-r="fuOn"> Nhắc sale gọi lại sau</label>
          <label><input data-r="fuDays" style="width:110px" placeholder="1,3,7"> ngày (tính từ lần gọi đầu)</label>
          <p class="muted small" style="margin:4px 0 0">Mỗi lần nhắc kèm gợi ý câu nói theo nhu cầu khách đã ghi. Lead chuyển sang Chốt đơn / Không mua thì tự dừng nhắc.</p>
          <label style="margin-top:8px"><input type="checkbox" data-r="emOn"> Gửi email cảm ơn cho khách (1 lần, sau lần gọi đầu, nếu khách để lại email)</label>
          <div>
            <input data-r="emSubject" style="width:100%;margin:6px 0" placeholder="Tiêu đề" aria-label="Tiêu đề email">
            <textarea data-r="emBody" rows="7" aria-label="Nội dung email" style="width:100%;font:inherit;padding:8px;border:1px solid var(--line);border-radius:6px;background:var(--card);color:var(--text)"></textarea>
            <p class="muted small" style="margin:4px 0 0">Dùng được: {ten} {nhu_cau} {cong_ty} {sale}. Email tự thêm dòng "trả lời KHÔNG NHẬN để từ chối" theo quy định chống thư rác. <span data-r="smtpNote"></span></p>
          </div>
        </div>
      </div>
      <div class="row" style="margin-top:12px"><button class="primary" data-r="save">Lưu cài đặt</button></div>
    </details>
    <div class="card"><h2>Nhật ký chăm sóc <span class="muted small" data-r="rlabel"></span></h2><div class="tbl"><table><thead><tr><th>Lúc</th><th>Lead</th><th>Việc</th><th>Ai</th></tr></thead><tbody data-r="fuLog"></tbody></table></div></div>`,
    init(root, ctx, st) {
      const q = (s) => root.querySelector(s), r = (k) => q(`[data-r=${k}]`);
      st.routeF = {};
      st.repRow = (x = { name: '', tg: '', phone: '', active: true, max: 0 }) => {
        const d = document.createElement('div'); d.className = 'row p-rep'; d.style.margin = '4px 0';
        d.innerHTML = `<input class="rName" placeholder="Tên sale" aria-label="Tên sale" style="width:180px" value="${esc(x.name)}"><input class="rTg" placeholder="@telegram" aria-label="Telegram" style="width:150px" value="${esc(x.tg)}"><input class="rPhone" placeholder="Số Zalo (không bắt buộc)" aria-label="Số Zalo" inputmode="tel" style="width:170px" value="${esc(x.phone || '')}">
          <label>Tối đa <input class="rMax" type="number" min="0" max="500" style="width:64px" placeholder="∞" value="${x.max || ''}"></label>
          <label><input type="checkbox" class="rOn" ${x.active ? 'checked' : ''}> Đang nhận lead</label><button class="sm rDel">Xóa</button>`;
        d.querySelector('.rDel').onclick = () => d.remove();
        return d;
      };
      st.routeRow = (x = { field: 'campaign', contains: '', rep: '' }) => {
        const d = document.createElement('div'); d.className = 'row p-route'; d.style.margin = '4px 0';
        const reps = [...root.querySelectorAll('.p-rep .rName')].map((i) => i.value.trim()).filter(Boolean);
        if (x.rep && !reps.includes(x.rep)) reps.push(x.rep);
        d.innerHTML = `<select class="tField" aria-label="Trường">${Object.entries(st.routeF).map(([k, v]) => `<option value="${k}" ${k === x.field ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select> chứa
          <input class="tText" style="width:160px" placeholder="chữ cần có" aria-label="Chữ cần có" value="${esc(x.contains)}"> → <select class="tRep" aria-label="Sale">${reps.map((n) => `<option ${n === x.rep ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select><button class="sm tDel">Xóa</button>`;
        d.querySelector('.tDel').onclick = () => d.remove();
        return d;
      };
      r('addRep').onclick = () => r('reps').appendChild(st.repRow());
      r('addRoute').onclick = () => r('routes').appendChild(st.routeRow());
      r('save').onclick = (e) => busy(e.target, async () => {
        const reps = [...root.querySelectorAll('.p-rep')].map((x) => ({ name: x.querySelector('.rName').value, tg: x.querySelector('.rTg').value, phone: x.querySelector('.rPhone').value, active: x.querySelector('.rOn').checked, max: Number(x.querySelector('.rMax').value) || 0 }));
        const routes = [...root.querySelectorAll('.p-route')].map((x) => ({ field: x.querySelector('.tField').value, contains: x.querySelector('.tText').value, rep: x.querySelector('.tRep').value }));
        this.render(root, ctx, st, await api(P.H.base() + '/api/cv/sales?' + ctx.q(), { reps, routes, reassignMin: Number(r('sReassign').value) || 0, slaMin: Number(r('sSla').value), assign: r('sAssign').value, remindMin: Number(r('sRemind').value), escalateMin: Number(r('sEsc').value), manager: r('sManager').value,
          work: { start: Number(r('sStart').value), end: Number(r('sEnd').value), days: [...root.querySelectorAll('.p-wd:checked')].map((x) => Number(x.value)) },
          followup: { on: r('fuOn').checked, days: r('fuDays').value.split(/[,\s]+/).map(Number).filter(Boolean) },
          email: { on: r('emOn').checked, subject: r('emSubject').value, body: r('emBody').value } }));
        toast('Đã lưu cài đặt đội sale');
      });
    },
    render(root, ctx, st, d) {
      const r = (k) => root.querySelector(`[data-r=${k}]`), c = d.config;
      root.querySelectorAll('[data-r=rlabel]').forEach((x) => { x.textContent = ctx.label ? '(' + ctx.label() + ')' : ''; });
      r('remindTxt').textContent = c.remindMin; r('escTxt').textContent = c.escalateMin;
      r('waitBadge').innerHTML = d.waiting.length ? badge(d.waiting.length + ' lead', 'red') : badge('0', 'green');
      r('waiting').innerHTML = d.waiting.length ? d.waiting.map((l) => `<tr><td>#${l.id}</td><td>${esc(l.name || '')} <b>${esc(l.phone || '')}</b>${l.score != null ? ` <span class="small muted">khả năng chốt ${l.score}%</span>` : ''}</td><td>${esc(l.assigned_to || '—')}</td>
        <td class="num">${l.minutes} phút</td><td>${l.remind_level >= 2 ? badge('Đã báo quản lý', 'red') : l.remind_level ? badge('Đã nhắc', 'amber') : badge('Mới', 'blue')}</td></tr>`).join('')
        : empty(5, 'Không có lead nào đang chờ — tuyệt vời!');
      const rows = d.board.reps;
      r('board').innerHTML = rows.length ? rows.map((x, i) => `<tr><td>${i === 0 && x.won ? '🏆 ' : ''}<b>${esc(x.name || '(chưa giao)')}</b> <span class="muted small">${esc(x.tg)}</span>${x.waiting ? ' ' + badge(x.waiting + ' chờ gọi', 'amber') : ''}</td>
        <td class="num">${x.leads}</td><td class="num">${x.contacted}</td><td class="num">${pct(x.fastRate)}</td><td class="num">${x.medianMin == null ? '–' : x.medianMin + ' phút'}</td>
        <td class="num">${x.won}</td><td class="num">${money(x.revenue)}</td><td class="num">${pct(x.closeRate)}</td></tr>`).join('') : empty(8, 'Chưa có lead.');
      r('boardNote').textContent = d.board.total.contacted ? `Cả đội: ${pct(d.board.total.fastRate)} lead được gọi trong ${c.remindMin} phút đầu (chỉ tính giờ làm việc). "Thời gian gọi (giữa)": một nửa số lead được gọi nhanh hơn mức này.` : '';
      r('reps').innerHTML = ''; (c.reps.length ? c.reps : [undefined]).forEach((x) => r('reps').appendChild(st.repRow(x)));
      st.routeF = d.routeFields || {};
      r('routes').innerHTML = ''; (c.routes || []).forEach((x) => r('routes').appendChild(st.routeRow(x)));
      r('sReassign').value = c.reassignMin || 0; r('sSla').value = c.slaMin;
      const S = d.sla; r('slaTxt').textContent = S.slaMin;
      r('slaKpi').innerHTML = `<div><div class="muted small">Gọi đúng hạn</div><b style="font-size:22px" class="${S.rate == null ? '' : S.rate >= 0.9 ? 'p-up' : S.rate < 0.7 ? 'p-down' : ''}">${pct(S.rate)}</b></div>
        <div><div class="muted small">Đúng hạn</div><b>${S.met}</b></div><div><div class="muted small">Trễ</div><b>${S.missed}</b></div><div><div class="muted small">Đang trong hạn</div><b>${S.open}</b></div>`;
      r('slaReps').innerHTML = S.reps.length ? S.reps.map((x) => `<tr><td>${esc(x.name || '(chưa giao)')}</td><td class="num">${x.met}</td><td class="num">${x.missed}</td><td class="num">${pct(x.rate)}</td></tr>`).join('') : empty(4, 'Chưa có lead.');
      r('slaLate').innerHTML = S.breaches.length ? S.breaches.map((l) => `<tr><td>#${l.id}</td><td>${esc(l.name || '')} <b>${esc(l.phone || '')}</b>${l.score != null ? ` <span class="small muted">khả năng chốt ${l.score}%</span>` : ''}</td><td>${esc(l.assigned_to || '—')}</td><td class="num p-down">${l.minutes} phút</td></tr>`).join('') : empty(4, 'Không có lead nào đang trễ.');
      r('sAssign').value = c.assign; r('sRemind').value = c.remindMin; r('sEsc').value = c.escalateMin; r('sManager').value = c.manager;
      r('sStart').value = c.work.start; r('sEnd').value = c.work.end;
      r('sDays').innerHTML = DAYN.map((n, i) => `<label style="margin-right:6px"><input type="checkbox" class="p-wd" value="${i}" ${c.work.days.includes(i) ? 'checked' : ''}>${n}</label>`).join('');
      r('fuOn').checked = c.followup.on; r('fuDays').value = c.followup.days.join(',');
      r('emOn').checked = c.email.on; r('emSubject').value = c.email.subject; r('emBody').value = c.email.body;
      r('smtpNote').innerHTML = d.smtpOk ? 'Đã cài email gửi (SMTP).' : 'Chưa cài email gửi: vào <a href="/clients">Khách hàng → Thương hiệu & email gửi báo cáo</a>.';
      r('fuLog').innerHTML = d.followups.length ? d.followups.map((f) => `<tr><td class="small">${when(f.at)}</td><td>#${f.lead_id} ${esc(f.name || '')}</td><td>${KIND[f.kind] || esc(f.kind)} <span class="muted small">${esc(f.note || '')}</span></td><td>${esc(f.who || f.assigned_to || '')}</td></tr>`).join('') : empty(4, 'Chưa có.');
    },
    async load(root, ctx, st) { this.render(root, ctx, st, await api(P.H.base() + '/api/cv/sales?' + ctx.q())); },
  });
})();
