// 47. Phí dịch vụ hàng tháng của từng khách hàng: cố định, % chi phí quảng cáo, hoặc cả hai.
// Ngày 1 hằng tháng tự lập "đề nghị thanh toán" tháng trước (gửi kèm báo cáo tháng), có mã QR chuyển khoản VietQR.
import { BANKS, vietqrPayload, plain } from './vietqr.js';
import { qrSvg } from './qr.js';

const VN = 7 * 3600_000;
const vnDate = (ms = Date.now()) => new Date(ms + VN).toISOString().slice(0, 10);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (v) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 }).format(Math.round(v || 0));
const money = (v) => `${nf(v)} ₫`;
const MODES = { fixed: 'Phí cố định', percent: '% chi phí quảng cáo', mixed: 'Cố định + % chi phí' };
export const STATUS = { draft: 'Nháp', sent: 'Đã gửi', paid: 'Đã thanh toán' };
const monthOk = (m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(m || ''));
export const prevMonth = (now = Date.now()) => { const [y, m] = vnDate(now).split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; };
const monthEnd = (mk) => { const [y, m] = mk.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const mLabel = (mk) => `${Number(mk.slice(5))}/${mk.slice(0, 4)}`;

// Tính phí từ gói + chi phí quảng cáo
export function calcFee(plan, spend) {
  const pct = plan.mode === 'fixed' ? 0 : (spend * (Number(plan.percent) || 0)) / 100;
  let fee = (plan.mode === 'percent' ? 0 : Number(plan.fixed) || 0) + pct;
  if (plan.min_fee && fee < plan.min_fee) fee = Number(plan.min_fee);
  return Math.round(fee);
}

import { makeLicence } from './licence.js';

export function makeBilling({ rootDb, rootSettings, clients, brand = () => ({}) }) {
  const licence = makeLicence({ rootSettings, clients });
  rootDb.exec(`CREATE TABLE IF NOT EXISTS billing_plans (
      client_id INTEGER PRIMARY KEY, mode TEXT DEFAULT 'fixed', fixed REAL DEFAULT 0, percent REAL DEFAULT 0, min_fee REAL DEFAULT 0,
      vat REAL DEFAULT 0, bill_spend INTEGER DEFAULT 0, attach INTEGER DEFAULT 1, bill_to TEXT, note TEXT, updated_at INTEGER);
    CREATE TABLE IF NOT EXISTS invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT, client_id INTEGER, month TEXT, number TEXT, spend REAL, fee REAL, spend_billed REAL DEFAULT 0,
      adjust REAL DEFAULT 0, adjust_note TEXT, vat_rate REAL DEFAULT 0, vat REAL DEFAULT 0, total REAL, plan TEXT, status TEXT DEFAULT 'draft',
      created_at INTEGER, sent_at INTEGER, paid_at INTEGER, paid_note TEXT, UNIQUE (client_id, month));`);
  try { rootDb.exec('ALTER TABLE invoices ADD COLUMN reminders INTEGER DEFAULT 0'); } catch { /* đã có */ }
  try { rootDb.exec('ALTER TABLE invoices ADD COLUMN reminded_at INTEGER'); } catch { /* đã có */ }

  function config() {
    let c = {}; try { c = JSON.parse(rootSettings.get('billing.config') || '{}'); } catch { /* mặc định */ }
    return { bin: c.bin || '', account: c.account || '', holder: c.holder || '', prefix: c.prefix || 'DNTT', dueDays: c.dueDays ?? 7, footer: c.footer || '', auto: c.auto !== false, remind: c.remind !== false };
  }
  function saveConfig(b) {
    const cur = config(), s = (v, n) => String(v ?? '').trim().slice(0, n);
    const c = { ...cur };
    if (b.bin !== undefined) { if (b.bin && !BANKS[b.bin]) throw new Error('Chọn ngân hàng trong danh sách'); c.bin = b.bin; }
    if (b.account !== undefined) { const a = s(b.account, 30).replace(/\s/g, ''); if (a && !/^[0-9A-Za-z]{4,19}$/.test(a)) throw new Error('Số tài khoản chỉ gồm chữ số (4–19 ký tự)'); c.account = a; }
    if (b.holder !== undefined) c.holder = plain(b.holder, 60).toUpperCase();
    if (b.prefix !== undefined) { const p = s(b.prefix, 10).toUpperCase().replace(/[^A-Z0-9]/g, ''); c.prefix = p || 'DNTT'; }
    if (b.dueDays !== undefined) { const n = Number(b.dueDays); if (!Number.isInteger(n) || n < 0 || n > 60) throw new Error('Hạn thanh toán từ 0 đến 60 ngày'); c.dueDays = n; }
    if (b.footer !== undefined) c.footer = s(b.footer, 500);
    if (b.auto !== undefined) c.auto = !!b.auto;
    if (b.remind !== undefined) c.remind = !!b.remind;
    rootSettings.set({ 'billing.config': JSON.stringify(c) });
    return config();
  }

  const planOf = (clientId) => rootDb.prepare('SELECT * FROM billing_plans WHERE client_id = ?').get(clientId) || null;
  function savePlan(clientId, b) {
    const n = (v, max = 1e12) => { const x = Number(String(v ?? 0).replace(/[^\d.]/g, '')); if (!Number.isFinite(x) || x < 0 || x > max) throw new Error('Số tiền / tỉ lệ không hợp lệ'); return x; };
    if (!clients.all().some((e) => e.row.id === clientId)) throw new Error('Không tìm thấy khách hàng');
    if (b.mode === 'none') { rootDb.prepare('DELETE FROM billing_plans WHERE client_id = ?').run(clientId); return null; }
    if (!MODES[b.mode]) throw new Error('Chọn cách tính phí');
    const vat = Number(b.vat || 0); if (![0, 5, 8, 10].includes(vat)) throw new Error('VAT chỉ 0%, 5%, 8% hoặc 10%');
    const p = { mode: b.mode, fixed: n(b.fixed), percent: n(b.percent, 100), min_fee: n(b.min_fee), vat, bill_spend: b.bill_spend ? 1 : 0, attach: b.attach === false ? 0 : 1,
      bill_to: String(b.bill_to ?? '').trim().slice(0, 300), note: String(b.note ?? '').trim().slice(0, 300) };
    if (p.mode !== 'percent' && !p.fixed) throw new Error('Nhập phí cố định');
    if (p.mode !== 'fixed' && !p.percent) throw new Error('Nhập tỉ lệ % phí');
    rootDb.prepare(`INSERT INTO billing_plans (client_id, mode, fixed, percent, min_fee, vat, bill_spend, attach, bill_to, note, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(client_id) DO UPDATE SET mode=excluded.mode, fixed=excluded.fixed, percent=excluded.percent, min_fee=excluded.min_fee, vat=excluded.vat,
      bill_spend=excluded.bill_spend, attach=excluded.attach, bill_to=excluded.bill_to, note=excluded.note, updated_at=excluded.updated_at`)
      .run(clientId, p.mode, p.fixed, p.percent, p.min_fee, p.vat, p.bill_spend, p.attach, p.bill_to, p.note, Date.now());
    return planOf(clientId);
  }

  const entryOf = (clientId) => clients.all().find((e) => e.row.id === clientId) || null;
  function spendOf(entry, mk) {
    if (!entry?.ws) return 0;
    return entry.ws.db.prepare('SELECT COALESCE(SUM(cost),0) s FROM ads_daily WHERE date BETWEEN ? AND ?').get(`${mk}-01`, monthEnd(mk)).s || 0;
  }
  function totals(plan, spend, adjust = 0) {
    const fee = calcFee(plan, spend), spendBilled = plan.bill_spend ? Math.round(spend) : 0;
    const base = Math.max(0, fee + Math.round(adjust || 0)), vat = Math.round((base * (plan.vat || 0)) / 100);
    return { fee, spend_billed: spendBilled, vat_rate: plan.vat || 0, vat, total: base + vat + spendBilled };
  }

  // Lập (hoặc tính lại nếu còn nháp) phiếu của 1 khách cho 1 tháng
  function generate(clientId, mk, { force = false, now = Date.now() } = {}) {
    if (!monthOk(mk)) throw new Error('Tháng không hợp lệ');
    const plan = planOf(clientId); if (!plan) return null;
    const entry = entryOf(clientId); if (!entry) return null;
    const cur = rootDb.prepare('SELECT * FROM invoices WHERE client_id = ? AND month = ?').get(clientId, mk);
    if (cur && (cur.status !== 'draft' && !force)) return cur;
    const spend = Math.round(spendOf(entry, mk)), t = totals(plan, spend, cur?.adjust || 0);
    const number = `${config().prefix}-${mk.replace('-', '')}-${String(clientId).padStart(3, '0')}`;
    const snap = JSON.stringify({ mode: plan.mode, fixed: plan.fixed, percent: plan.percent, min_fee: plan.min_fee, bill_to: plan.bill_to, note: plan.note });
    if (cur) rootDb.prepare('UPDATE invoices SET spend=?, fee=?, spend_billed=?, vat_rate=?, vat=?, total=?, plan=? WHERE id = ?').run(spend, t.fee, t.spend_billed, t.vat_rate, t.vat, t.total, snap, cur.id);
    else rootDb.prepare(`INSERT INTO invoices (client_id, month, number, spend, fee, spend_billed, vat_rate, vat, total, plan, status, created_at) VALUES (?,?,?,?,?,?,?,?,?,?, 'draft', ?)`)
      .run(clientId, mk, number, spend, t.fee, t.spend_billed, t.vat_rate, t.vat, t.total, snap, now);
    return rootDb.prepare('SELECT * FROM invoices WHERE client_id = ? AND month = ?').get(clientId, mk);
  }
  const generateAll = (mk, opts) => clients.all().map((e) => (planOf(e.row.id) ? generate(e.row.id, mk, opts) : null)).filter(Boolean);

  function update(id, b, now = Date.now()) {
    const inv = rootDb.prepare('SELECT * FROM invoices WHERE id = ?').get(id);
    if (!inv) throw new Error('Không tìm thấy phiếu');
    if (b.adjust !== undefined || b.adjust_note !== undefined) {
      if (inv.status === 'paid') throw new Error('Phiếu đã thanh toán — mở lại trước khi sửa');
      const adj = Math.round(Number(b.adjust ?? inv.adjust) || 0);
      if (Math.abs(adj) > 1e11) throw new Error('Số tiền điều chỉnh không hợp lệ');
      const base = Math.max(0, inv.fee + adj), vat = Math.round((base * inv.vat_rate) / 100);
      rootDb.prepare('UPDATE invoices SET adjust = ?, adjust_note = ?, vat = ?, total = ? WHERE id = ?')
        .run(adj, String(b.adjust_note ?? inv.adjust_note ?? '').trim().slice(0, 200), vat, base + vat + inv.spend_billed, id);
    }
    if (b.status !== undefined) {
      if (!STATUS[b.status]) throw new Error('Trạng thái không hợp lệ');
      rootDb.prepare('UPDATE invoices SET status = ?, sent_at = COALESCE(sent_at, ?), paid_at = ?, paid_note = ? WHERE id = ?')
        .run(b.status, b.status === 'draft' ? null : now, b.status === 'paid' ? now : null, b.status === 'paid' ? String(b.paid_note || '').slice(0, 200) : null, id);
    }
    if (b.recalc) {
      const cur = rootDb.prepare('SELECT * FROM invoices WHERE id = ?').get(id);
      if (cur.status === 'paid') throw new Error('Phiếu đã thanh toán — không tính lại');
      const plan = planOf(cur.client_id); if (!plan) throw new Error('Khách hàng chưa cài phí');
      const spend = Math.round(spendOf(entryOf(cur.client_id), cur.month)), t = totals(plan, spend, cur.adjust);
      rootDb.prepare('UPDATE invoices SET spend=?, fee=?, spend_billed=?, vat_rate=?, vat=?, total=? WHERE id = ?').run(spend, t.fee, t.spend_billed, t.vat_rate, t.vat, t.total, id);
    }
    return rootDb.prepare('SELECT * FROM invoices WHERE id = ?').get(id);
  }

  // ---------- Hiển thị ----------
  const transferInfo = (inv, clientName) => plain(`${inv.number} ${clientName}`, 50);
  function qr(inv, clientName) {
    const c = config(); if (!c.bin || !c.account) return '';
    try { return qrSvg(vietqrPayload({ bin: c.bin, account: c.account, amount: inv.total, info: transferInfo(inv, clientName) }), { size: 200 }); } catch { return ''; }
  }
  function lines(inv) {
    const p = JSON.parse(inv.plan || '{}'), out = [];
    const how = p.mode === 'fixed' ? 'cố định' : p.mode === 'percent' ? `${p.percent}% × ${money(inv.spend)} chi phí quảng cáo` : `${money(p.fixed)} + ${p.percent}% × ${money(inv.spend)} chi phí quảng cáo`;
    out.push([`Phí dịch vụ quản lý quảng cáo tháng ${mLabel(inv.month)} (${how}${p.min_fee && inv.fee === p.min_fee && p.mode !== 'fixed' ? `, tối thiểu ${money(p.min_fee)}` : ''})`, inv.fee]);
    if (inv.adjust) out.push([`Điều chỉnh${inv.adjust_note ? `: ${inv.adjust_note}` : ''}`, inv.adjust]);
    if (inv.vat) out.push([`Thuế GTGT ${inv.vat_rate}%`, inv.vat]);
    if (inv.spend_billed) out.push([`Chi phí quảng cáo Google Ads đã chi hộ tháng ${mLabel(inv.month)}`, inv.spend_billed]);
    return out;
  }
  const dueDate = (inv) => { const d = new Date(Date.parse(monthEnd(inv.month) + 'T00:00:00Z') + (1 + config().dueDays) * 86400_000); return d.toISOString().slice(0, 10); };
  const dmy = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

  // Trang đề nghị thanh toán (in được, công khai qua link bí mật của khách)
  function invoicePage(inv, entry) {
    const b = brand(), c = config(), color = /^#[0-9a-f]{6}$/i.test(b.color || '') ? b.color : '#1f5fd1', p = JSON.parse(inv.plan || '{}');
    const code = qr(inv, entry.row.name), paid = inv.status === 'paid';
    return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>Đề nghị thanh toán ${esc(inv.number)} — ${esc(entry.row.name)}</title>
<style>*{box-sizing:border-box}body{margin:0;background:#f5f7fa;color:#1b1f24;font:15px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif}
.wrap{max-width:760px;margin:0 auto;padding:20px 14px}.doc{background:#fff;border-radius:12px;border-top:5px solid ${color};padding:26px;box-shadow:0 1px 3px rgba(0,0,0,.06)}
h1{font-size:22px;margin:0 0 4px;letter-spacing:.3px}.muted{color:#5f6b7a}.small{font-size:13px}.head{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap;align-items:flex-start}
.logo{max-height:46px;max-width:180px}.parties{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px;margin:20px 0}.parties>div{background:#f6f8fb;border-radius:8px;padding:12px}
table{width:100%;border-collapse:collapse;margin-top:8px}td,th{padding:10px 6px;border-bottom:1px solid #e8ecf1;text-align:left;vertical-align:top}th{font-size:12px;color:#5f6b7a;font-weight:500}.n{text-align:right;white-space:nowrap}
.total td{font-weight:700;font-size:17px;border-bottom:0;border-top:2px solid #1b1f24}.pay{display:flex;gap:20px;flex-wrap:wrap;align-items:center;margin-top:22px;padding:16px;border:1px dashed #c9d2de;border-radius:10px}
.pay .qr{line-height:0;background:#fff}.pay dl{margin:0;display:grid;grid-template-columns:auto 1fr;gap:4px 12px;font-size:14px}.pay dt{color:#5f6b7a}.pay dd{margin:0;font-weight:600;overflow-wrap:anywhere}
.stamp{display:inline-block;border:2px solid #1f9d55;color:#1f9d55;border-radius:8px;padding:4px 12px;font-weight:700;transform:rotate(-4deg)}
.btn{display:inline-block;margin-top:16px;padding:9px 16px;border-radius:8px;background:${color};color:#fff;text-decoration:none;font-weight:600;border:0;font:inherit;cursor:pointer}
@media print{body{background:#fff}.wrap{padding:0}.doc{box-shadow:none;border-radius:0}.noprint{display:none}}</style></head><body><div class="wrap"><div class="doc">
<div class="head"><div><h1>ĐỀ NGHỊ THANH TOÁN</h1><div class="muted small">Số: <b>${esc(inv.number)}</b> · Ngày ${dmy(vnDate(inv.sent_at || inv.created_at))}</div></div>
${b.logo ? `<img class="logo" src="/brand/logo" alt="${esc(b.name || '')}">` : `<b style="color:${color}">${esc(b.name || '')}</b>`}</div>
<div class="parties"><div><div class="muted small">Bên cung cấp dịch vụ</div><b>${esc(b.name || '—')}</b>${b.phone ? `<div class="small">${esc(b.phone)}</div>` : ''}${b.website ? `<div class="small">${esc(b.website.replace(/^https?:\/\//, ''))}</div>` : ''}</div>
<div><div class="muted small">Khách hàng</div><b>${esc(entry.row.name)}</b>${p.bill_to ? `<div class="small" style="white-space:pre-line">${esc(p.bill_to)}</div>` : ''}</div></div>
<table><thead><tr><th>Nội dung</th><th class="n">Số tiền</th></tr></thead><tbody>
${lines(inv).map(([l, v]) => `<tr><td>${esc(l)}</td><td class="n">${money(v)}</td></tr>`).join('')}
<tr class="total"><td>Tổng cần thanh toán</td><td class="n">${money(inv.total)}</td></tr></tbody></table>
${p.note ? `<p class="small muted">${esc(p.note)}</p>` : ''}
${paid ? `<p style="margin-top:20px"><span class="stamp">ĐÃ THANH TOÁN ${inv.paid_at ? dmy(vnDate(inv.paid_at)) : ''}</span></p>` : `
<div class="pay">${code ? `<div class="qr">${code}</div>` : ''}<div><div style="font-weight:600;margin-bottom:6px">Chuyển khoản trước ngày ${dmy(dueDate(inv))}${code ? ' — quét mã QR bằng app ngân hàng' : ''}</div>
${c.account ? `<dl><dt>Ngân hàng</dt><dd>${esc(BANKS[c.bin] || '')}</dd><dt>Số tài khoản</dt><dd>${esc(c.account)}</dd><dt>Chủ tài khoản</dt><dd>${esc(c.holder)}</dd><dt>Số tiền</dt><dd>${money(inv.total)}</dd><dt>Nội dung</dt><dd>${esc(transferInfo(inv, entry.row.name))}</dd></dl>` : '<div class="muted small">Vui lòng liên hệ để nhận thông tin chuyển khoản.</div>'}</div></div>`}
${c.footer ? `<p class="small muted" style="white-space:pre-line;margin-top:18px">${esc(c.footer)}</p>` : ''}
<div class="noprint"><button class="btn" onclick="print()">🖨 In / lưu PDF</button></div>
</div></div></body></html>`;
  }

  // Đoạn chèn vào email báo cáo tháng (không dùng ảnh QR vì nhiều hộp thư chặn — dẫn về trang có QR)
  function emailBlock(inv, entry, link) {
    const c = config();
    const html = `<div style="margin:18px 0 0;padding:14px;border:1px dashed #c9d2de;border-radius:10px;font-size:14px">
<div style="font-weight:700;margin-bottom:6px">💵 Phí dịch vụ tháng ${mLabel(inv.month)}: ${money(inv.total)}</div>
${lines(inv).map(([l, v]) => `<div style="color:#5f6b7a">${esc(l)}: <b style="color:#1b1f24">${money(v)}</b></div>`).join('')}
${c.account ? `<div style="margin-top:8px">Chuyển khoản: <b>${esc(BANKS[c.bin] || '')} · ${esc(c.account)} · ${esc(c.holder)}</b><br>Nội dung: <b>${esc(transferInfo(inv, entry.row.name))}</b> · Hạn ${dmy(dueDate(inv))}</div>` : ''}
<div style="margin-top:10px"><a href="${esc(link)}" style="color:#1f5fd1;font-weight:600">Xem đề nghị thanh toán & mã QR chuyển khoản →</a></div></div>`;
    const text = `\nPhí dịch vụ tháng ${mLabel(inv.month)}: ${money(inv.total)}${c.account ? `\nChuyển khoản: ${BANKS[c.bin] || ''} ${c.account} ${c.holder} — nội dung: ${transferInfo(inv, entry.row.name)}` : ''}\nĐề nghị thanh toán: ${link}`;
    return { html, text };
  }

  // Dùng khi gửi báo cáo tháng: lập phiếu (nếu có cài phí và cho gửi kèm), chuyển sang "Đã gửi", trả đoạn chèn email
  function forMonthlyReport(entry, mk, base) {
    const c = config(), plan = planOf(entry.row.id);
    if (!c.auto || !plan || !plan.attach) return null;
    let inv = generate(entry.row.id, mk);
    if (!inv || inv.total <= 0) return null;
    if (inv.status === 'draft') inv = update(inv.id, { status: 'sent' });
    if (inv.status === 'paid') return null;
    return emailBlock(inv, entry, `${base}/r/${entry.row.report_token}/invoice/${mk}`);
  }

  // Thẻ trên trang báo cáo tháng của khách: link tới đề nghị thanh toán (chỉ khi đã gửi / đã thanh toán)
  function reportBlock(entry, mk, token) {
    const inv = rootDb.prepare('SELECT * FROM invoices WHERE client_id = ? AND month = ?').get(entry.row.id, mk);
    if (!inv || inv.status === 'draft') return '';
    return `<div class="card"><h2>Phí dịch vụ tháng ${mLabel(mk)}</h2><p style="margin:0 0 8px"><b>${money(inv.total)}</b> · ${inv.status === 'paid' ? '<span style="color:#1f9d55;font-weight:600">Đã thanh toán ✓</span>' : `hạn ${dmy(dueDate(inv))}`}</p>
<a href="/r/${esc(token)}/invoice/${mk}">Xem đề nghị thanh toán${inv.status === 'paid' ? '' : ' & mã QR chuyển khoản'} →</a></div>`;
  }

  // 53. Nhắc công nợ: phiếu "Đã gửi" quá hạn → email nhắc khách sau 1, 7, 14 ngày; Telegram tóm tắt cho chủ mỗi sáng
  const REMIND_AT = [1, 7, 14];
  const daysLate = (inv, now = Date.now()) => Math.floor((Date.parse(vnDate(now) + 'T00:00:00Z') - Date.parse(dueDate(inv) + 'T00:00:00Z')) / 86400_000);
  function overdue(now = Date.now()) {
    const by = new Map(clients.all().map((e) => [e.row.id, e]));
    return rootDb.prepare("SELECT * FROM invoices WHERE status = 'sent' AND total > 0 ORDER BY month").all()
      .map((i) => ({ inv: i, entry: by.get(i.client_id), late: daysLate(i, now) })).filter((x) => x.entry && x.late >= 1);
  }
  // Mốc nhắc tiếp theo cần gửi (chỉ gửi 1 email kể cả khi bỏ lỡ nhiều mốc)
  const dueStage = (x) => { const st = [...REMIND_AT].reverse().find((d) => x.late >= d); return st && (x.inv.reminders || 0) < REMIND_AT.indexOf(st) + 1 ? REMIND_AT.indexOf(st) + 1 : 0; };
  function reminderMail(inv, entry, link, late) {
    const b = brand(), c = config(), name = b.name || 'Bộ phận kế toán';
    const subject = `Nhắc thanh toán phí dịch vụ tháng ${mLabel(inv.month)} — ${entry.row.name}`;
    const intro = late >= 14 ? `Phiếu đề nghị thanh toán dưới đây đã quá hạn <b>${late} ngày</b>. Kính mong Quý khách sắp xếp thanh toán sớm để dịch vụ không bị gián đoạn.`
      : `Chúng tôi xin nhắc nhẹ: phiếu đề nghị thanh toán dưới đây đã đến hạn ngày ${dmy(dueDate(inv))}. Nếu Quý khách đã chuyển khoản, xin bỏ qua email này.`;
    const blk = emailBlock(inv, entry, link);
    const html = `<!doctype html><html><body style="margin:0;background:#f5f7fa;font:15px/1.55 Arial,sans-serif;color:#1b1f24"><div style="max-width:600px;margin:0 auto;padding:20px 14px">
<div style="background:#fff;border-radius:12px;padding:22px;border-top:4px solid ${/^#[0-9a-f]{6}$/i.test(b.color || '') ? b.color : '#1f5fd1'}">
<p style="margin:0 0 10px">Kính gửi <b>${esc(entry.row.name)}</b>,</p><p style="margin:0">${intro}</p>${blk.html}
<p style="margin:18px 0 0;color:#5f6b7a;font-size:13px">Trân trọng,<br>${esc(name)}${b.phone ? ` · ${esc(b.phone)}` : ''}</p></div></div></body></html>`;
    const text = `Kính gửi ${entry.row.name},\n${intro.replace(/<[^>]+>/g, '')}\n${blk.text}\n\nTrân trọng,\n${name}${b.phone ? ' · ' + b.phone : ''}`;
    return { subject, html, text };
  }
  // send(to, mail) gửi email; notify(text) gửi Telegram cho chủ. Trả số email đã gửi.
  async function remindDebts({ now = Date.now(), base = '', send, notify, once }) {
    const c = config(), list = overdue(now), out = { emailed: [], overdue: list.length };
    if (c.remind && base && send) {
      for (const x of list) {
        const stage = dueStage(x); if (!stage || !x.entry.row.report_emails) continue;
        try {
          await send(x.entry.row.report_emails, reminderMail(x.inv, x.entry, `${base}/r/${x.entry.row.report_token}/invoice/${x.inv.month}`, x.late));
          rootDb.prepare('UPDATE invoices SET reminders = ?, reminded_at = ? WHERE id = ?').run(stage, now, x.inv.id);
          out.emailed.push(x.inv.id);
        } catch (e) { rootDb.prepare('INSERT INTO sync_log (source, ok, message, at) VALUES (?,?,?,?)').run(`debt_${x.entry.row.id}`, 0, e.message.slice(0, 300), now); }
      }
    }
    const remindedOf = (id) => rootDb.prepare('SELECT reminders FROM invoices WHERE id = ?').get(id)?.reminders || 0;
    if (list.length && notify && once(`debtsum|${vnDate(now)}`)) {
      const sum = list.reduce((a, x) => a + x.inv.total, 0);
      await notify(`💵 <b>Công nợ quá hạn: ${list.length} phiếu · ${money(sum)}</b>\n${list.slice(0, 15).map((x) => `• ${esc(x.entry.row.name)} — tháng ${mLabel(x.inv.month)}: ${money(x.inv.total)} (trễ ${x.late} ngày${remindedOf(x.inv.id) ? `, đã nhắc khách ${remindedOf(x.inv.id)} lần` : ''})`).join('\n')}${list.length > 15 ? `\n… và ${list.length - 15} phiếu khác` : ''}${base ? `\n<a href="${base}/billing">Mở trang Phí dịch vụ</a>` : ''}`).catch(() => {});
    }
    return out;
  }

  function list(mk) {
    const names = new Map(clients.all().map((e) => [e.row.id, e]));
    const plans = rootDb.prepare('SELECT * FROM billing_plans').all();
    const invs = rootDb.prepare('SELECT * FROM invoices WHERE month = ?').all(mk);
    const rows = clients.all().map((e) => ({ clientId: e.row.id, name: e.row.name, token: e.row.report_token, isRoot: !e.row.slug,
      plan: plans.find((p) => p.client_id === e.row.id) || null, invoice: invs.find((i) => i.client_id === e.row.id) || null }));
    const sum = (f) => invs.reduce((a, i) => a + f(i), 0);
    const unpaid = rootDb.prepare("SELECT * FROM invoices WHERE status = 'sent' ORDER BY month").all().filter((i) => names.has(i.client_id))
      .map((i) => ({ ...i, name: names.get(i.client_id).row.name, due: dueDate(i), late: Math.max(0, daysLate(i)) }));
    return { month: mk, rows, totals: { invoiced: sum((i) => i.total), fees: sum((i) => i.fee + (i.adjust || 0)), paid: sum((i) => (i.status === 'paid' ? i.total : 0)), count: invs.length },
      unpaid, config: config(), banks: BANKS, modes: MODES, status: STATUS };
  }

  const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
  async function readJson(req) { let s = ''; for await (const ch of req) { s += ch; if (s.length > 20_000) throw new Error('Dữ liệu quá lớn'); } return s ? JSON.parse(s) : {}; }

  // /r/<token>/invoice/<YYYY-MM> (công khai), /billing + /api/billing… (chỉ chủ — đã qua gateRoot với quyền 'system')
  async function handle(req, res, url, { pages, auth }) {
    const p = url.pathname;
    const im = /^\/r\/([\w-]{16,})\/invoice\/(\d{4}-\d{2})$/.exec(p);
    if (im && req.method === 'GET') {
      const entry = clients.byToken(im[1]);
      const inv = entry && rootDb.prepare('SELECT * FROM invoices WHERE client_id = ? AND month = ?').get(entry.row.id, im[2]);
      const owner = auth.user(req)?.role === 'owner';
      if (!inv || (inv.status === 'draft' && !owner)) { res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' }); res.end('<meta charset="utf-8"><p style="font-family:sans-serif;padding:24px">Không tìm thấy đề nghị thanh toán.</p>'); return true; }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex', 'referrer-policy': 'no-referrer' });
      res.end(invoicePage(inv, entry)); return true;
    }
    if (p !== '/billing' && !p.startsWith('/api/billing')) return false;
    const u = req.user || auth.user(req);
    if (!u || u.role !== 'owner') { if (p === '/billing') { res.writeHead(302, { location: '/login?next=/billing' }); res.end(); } else json(res, 403, { error: 'Chỉ chủ agency' }); return true; }
    try {
      if (p === '/billing' && req.method === 'GET') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(pages.billing()); return true; }
      if (p === '/api/billing' && req.method === 'GET') {
        const mk = monthOk(url.searchParams.get('month')) ? url.searchParams.get('month') : prevMonth();
        return json(res, 200, list(mk)), true;
      }
      // G6.1 Gói Agency: phí theo số khách đang hoạt động trong tháng
      if (p === '/api/billing/licence' && req.method === 'GET') {
        const mk = monthOk(url.searchParams.get('month')) ? url.searchParams.get('month') : prevMonth();
        const n = url.searchParams.get('quote');
        return json(res, 200, n != null ? licence.quote(Number(n)) : licence.usage(mk)), true;
      }
      if (req.method !== 'POST') return json(res, 404, { error: 'not found' }), true;
      const b = await readJson(req);
      if (p === '/api/billing/config') return json(res, 200, { config: saveConfig(b) }), true;
      if (p === '/api/billing/licence') return json(res, 200, { config: licence.saveConfig(b) }), true;
      let m = /^\/api\/billing\/plan\/(\d+)$/.exec(p);
      if (m) return json(res, 200, { plan: savePlan(Number(m[1]), b) }), true;
      if (p === '/api/billing/generate') return json(res, 200, { invoices: generateAll(monthOk(b.month) ? b.month : prevMonth()) }), true;
      m = /^\/api\/billing\/invoice\/(\d+)(\/paid)?$/.exec(p);
      if (m) return json(res, 200, { invoice: update(Number(m[1]), m[2] ? { status: 'paid', paid_note: b.note } : b) }), true;
    } catch (e) { return json(res, 400, { error: e.message }), true; }
    return json(res, 404, { error: 'not found' }), true;
  }

  return { handle, reportBlock, config, saveConfig, planOf, savePlan, generate, generateAll, update, list, forMonthlyReport, invoicePage, calcFee, overdue, remindDebts, reminderMail, licence };
}
