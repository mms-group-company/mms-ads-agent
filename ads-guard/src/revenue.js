// Nhập doanh thu từ Google Sheet hoặc phần mềm quản lý khách hàng (CRM):
// đơn chốt ở nơi khác → tự tìm lead theo số điện thoại / email → cập nhật "Chốt đơn" + giá trị đơn.
// 3 cách nhận dữ liệu: (1) Apps Script dán vào Google Sheet tự gửi mỗi giờ (riêng tư, khuyên dùng),
// (2) link Google Sheet chia sẻ / công bố dạng CSV — hệ thống tự đọc mỗi giờ, (3) CRM / Zapier / Make gửi về webhook.
import crypto from 'node:crypto';
import { normalizePhone } from './leads.js';
import { publicUrl } from './adHealth.js';
import { resolvesPublic } from './safefetch.js';

const HOUR = 3600_000, DAY = 86400_000;
const str = (v, n = 200) => String(v ?? '').trim().slice(0, n);
const plain = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/[_\-.:]+/g, ' ').replace(/\s+/g, ' ').trim();

// Tên cột → trường dữ liệu (so sánh không dấu, chữ thường). Lượt 1 khớp đúng tên, lượt 2 khớp gần đúng.
export const FIELDS = {
  phone: { label: 'Số điện thoại', exact: /^(sdt|so dt|so dien thoai|dien thoai|dt|phone|phone number|mobile|tel|telephone|so di dong|di dong)$/, loose: /(sdt|dien thoai|phone|mobile|di dong)/ },
  email: { label: 'Email', exact: /^(e ?mail|mail|thu dien tu)$/, loose: /e ?mail/ },
  value: { label: 'Doanh thu', exact: /^(doanh thu|doanh so|gia tri|gia tri don( hang)?|thanh tien|tong tien|tong cong|tong|so tien|tien|value|amount|revenue|total|price|gia)$/, loose: /(doanh thu|doanh so|thanh tien|tong tien|gia tri|so tien|amount|revenue|total)/ },
  status: { label: 'Trạng thái', exact: /^(trang thai|tinh trang|status|state|ket qua)$/, loose: /(trang thai|tinh trang|status)/ },
  date: { label: 'Ngày chốt', exact: /^(ngay|ngay chot|ngay ban|ngay mua|ngay tao|ngay dat|ngay don|ngay hoa don|date|created|created at|order date|thoi gian|time)$/, loose: /^(ngay|date|thoi gian)|(date|created)$/ },
  order: { label: 'Mã đơn', exact: /^(ma don|ma don hang|so don|so hd|so hoa don|ma hd|ma hoa don|order|order id|order number|id don|invoice|ma|id)$/, loose: /^(ma|so|id) ?(don|hd|hoa don)|order (id|no|number)|invoice/ },
  lead: { label: 'Mã lead (Ads Guard)', exact: /^(lead|lead id|ma lead|id lead)$/, loose: /^$/ },
};
const FIELD_ORDER = ['lead', 'order', 'phone', 'email', 'date', 'status', 'value'];

// Đơn huỷ / hoàn trả → không tính doanh thu
export const isCancelled = (s) => /\b(huy|da huy|cancel(l?ed)?|tra hang|tra lai|hoan (tien|hang|don)|refund(ed)?|that bai|failed|returned|void)\b/.test(plain(s));

// "15.000.000 ₫", "15,000,000", "15tr", "1,5 triệu", 15000000 → số đồng
export function parseMoney(v) {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? Math.round(v) : 0;
  const s = String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/đ/g, 'd').trim();
  if (!s) return 0;
  const b = /^(\d+(?:[.,]\d+)?)\s*(ty|ti)(?:\s*(\d{1,3})\b)?/.exec(s);       // "2 tỷ", "1,5 tỷ", "2ty3" (= 2,3 tỷ)
  if (b) return Math.round((Number(b[1].replace(',', '.')) + (b[3] ? Number('0.' + b[3]) : 0)) * 1e9);
  const m = /^(\d+(?:[.,]\d+)?)\s*(tr|trieu|m)(?:\s*(\d{1,3})\b|\b)/.exec(s); // "15tr", "15tr5" (= 15,5 triệu)
  if (m) return Math.round((Number(m[1].replace(',', '.')) + (m[3] ? Number('0.' + m[3]) : 0)) * 1e6);
  const k = /^(\d+(?:[.,]\d+)?)\s*(k|nghin|ngan)\b/.exec(s);
  if (k) return Math.round(Number(k[1].replace(',', '.')) * 1e3);
  const neg = /^-/.test(s);
  // Có phần thập phân 1–2 chữ số ("1500000.50", "1,500,000.00", "1.500.000,00") → làm tròn phần lẻ;
  // còn lại dấu . , là phân cách hàng nghìn
  const raw = s.replace(/[^\d.,-]/g, '');
  const dec = /^-?([\d.,]*?\d)[.,](\d{1,2})$/.exec(raw);
  const n = dec ? Math.round(Number(dec[1].replace(/[.,]/g, '') + '.' + dec[2])) : Number(s.replace(/[^\d]/g, '') || 0);
  return neg ? 0 : n;
}

// "05/12/2026", "5/12/2026 14:30", "2026-12-05", ISO, số mili-giây/giây → thời điểm (giờ VN)
export function parseDate(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v > 1e12 ? v : v > 1e9 ? v * 1000 : null;
  const s = String(v).trim();
  let m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:[ T,]+(\d{1,2}):(\d{2}))?/.exec(s);
  if (m) {
    const t = Date.UTC(+m[3], +m[2] - 1, +m[1], +(m[4] || 12), +(m[5] || 0)) - 7 * HOUR;
    return +m[2] >= 1 && +m[2] <= 12 && +m[1] >= 1 && +m[1] <= 31 ? t : null;
  }
  m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3], 12) - 7 * HOUR;
  // "2026-12-05 23:30" / "2026-12-05T23:30:00" không ghi múi giờ → hiểu là giờ VN (không theo múi giờ máy chủ)
  m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/.exec(s);
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) - 7 * HOUR;
  if (/^\d{10,13}$/.test(s)) return parseDate(Number(s));
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
}

// Số điện thoại trong Sheet hay mất số 0 đầu (912345678) → thêm lại
export function phoneOf(v) {
  let p = normalizePhone(str(v, 40));
  if (!p) return null;
  if (/^[35789]\d{8}$/.test(p)) p = '0' + p;
  return /^(0\d{9,10}|\+\d{8,14})$/.test(p) ? p : null;
}
export const maskPhone = (p) => (p ? String(p).slice(0, 3) + '••••' + String(p).slice(-3) : '');
export const maskEmail = (e) => { const [a, d] = String(e || '').split('@'); return d ? `${a.slice(0, 2)}•••@${d}` : ''; };

// CSV (phẩy / chấm phẩy / tab, có ngoặc kép, xuống dòng trong ô)
export function parseCsv(text) {
  text = String(text || '').replace(/^\uFEFF/, '');
  const first = text.split(/\r?\n/, 1)[0] || '';
  const sep = first.includes('\t') ? '\t' : first.split(';').length > first.split(',').length ? ';' : ',';
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; continue; }
    if (c === '"') q = true;
    else if (c === sep) { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.map((r) => r.map((x) => x.trim())).filter((r) => r.some((x) => x));
}

// Tìm dòng tiêu đề (trong 10 dòng đầu) + đoán cột cho từng trường; `map` = cột Sếp tự chọn (ghi đè)
export function detect(rows, map = {}) {
  let best = { idx: -1, score: 0, cols: {} };
  for (let i = 0; i < Math.min(10, rows.length); i++) {
    const head = rows[i].map(plain);
    const cols = {}, used = new Set();
    for (const f of FIELD_ORDER) {
      const want = map[f] ? plain(map[f]) : null;
      const j = want ? head.findIndex((h, k) => h === want && !used.has(k)) : -1;
      if (j >= 0) { cols[f] = j; used.add(j); }
    }
    for (const pass of ['exact', 'loose']) {
      for (const f of FIELD_ORDER) {
        if (cols[f] != null) continue;
        const j = head.findIndex((h, k) => h && !used.has(k) && FIELDS[f][pass].test(h));
        if (j >= 0) { cols[f] = j; used.add(j); }
      }
    }
    const score = (cols.phone != null || cols.email != null || cols.lead != null ? 2 : 0) + (cols.value != null ? 2 : 0) + Object.keys(cols).length * 0.1;
    if (score > best.score) best = { idx: i, score, cols };
  }
  if (best.idx < 0 || best.score < 4) {
    throw new Error('Không tìm thấy cột "Số điện thoại" (hoặc Email) và cột "Doanh thu" trong dòng tiêu đề. Đặt tên cột rõ ràng hoặc tự chọn cột bên dưới.');
  }
  return { header: rows[best.idx], headerRow: best.idx, cols: best.cols };
}

// Danh sách object (CRM / Zapier) → bảng có dòng tiêu đề
export function objectsToRows(list) {
  const keys = [];
  for (const o of list) for (const k of Object.keys(o || {})) if (!keys.includes(k) && keys.length < 60) keys.push(k);
  return [keys, ...list.map((o) => keys.map((k) => (o?.[k] == null ? '' : typeof o[k] === 'object' ? JSON.stringify(o[k]) : String(o[k]))))];
}

export function makeRevenue({ db, settings, fetchImpl = (...a) => fetch(...a), now: clock = () => Date.now() }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS revenue_orders (
      source TEXT, order_id TEXT, lead_id INTEGER, phone TEXT, email TEXT, value REAL, active INTEGER, status TEXT,
      order_at INTEGER, seen_at INTEGER, reason TEXT, PRIMARY KEY (source, order_id)
    );
    CREATE INDEX IF NOT EXISTS idx_revenue_lead ON revenue_orders(lead_id);
  `);
  const DEF = { sheetUrl: '', map: {}, auto: true };
  const cfg = () => { try { return { ...DEF, ...JSON.parse(settings.get('revenue') || '{}') }; } catch { return { ...DEF }; } };
  const saveCfg = (patch) => { const c = { ...cfg(), ...patch }; settings.set({ revenue: JSON.stringify(c) }); return c; };
  const key = () => settings.get('revenueKey') || '';
  function ensureKey() { let k = key(); if (!k) { k = crypto.randomBytes(18).toString('base64url'); settings.set({ revenueKey: k }); } return k; }
  const log = (o) => saveCfg({ last: { at: clock(), ...o } });

  // Link Google Sheet bất kỳ → link tải CSV của đúng trang tính
  function csvUrl(u) {
    u = str(u, 1000);
    if (!u) return '';
    const m = /docs\.google\.com\/spreadsheets\/d\/(e\/)?([\w-]{20,})/.exec(u);
    if (m && m[1]) return /output=csv/.test(u) ? u : `https://docs.google.com/spreadsheets/d/e/${m[2]}/pub?output=csv${(/gid=(\d+)/.exec(u) || [])[1] ? `&gid=${/gid=(\d+)/.exec(u)[1]}` : ''}`;
    if (m) return `https://docs.google.com/spreadsheets/d/${m[2]}/export?format=csv${(/gid=(\d+)/.exec(u) || [])[1] ? `&gid=${/gid=(\d+)/.exec(u)[1]}` : ''}`;
    return u;
  }

  async function fetchSheet(u) {
    const url = csvUrl(u);
    if (!publicUrl(url)) throw new Error('Link không hợp lệ (phải là link https công khai)');
    let cur = url, r;
    for (let hop = 0; hop < 6; hop++) {
      if (!(await resolvesPublic(cur))) throw new Error('Link trỏ tới địa chỉ nội bộ — không được phép');
      r = await fetchImpl(cur, { redirect: 'manual', signal: AbortSignal.timeout(30_000), headers: { accept: 'text/csv,*/*' } });
      if (r.status >= 300 && r.status < 400 && r.headers.get('location')) {
        const next = new URL(r.headers.get('location'), cur).href;
        try { await r.body?.cancel(); } catch { /* bỏ qua */ }
        if (/accounts\.google\.com|ServiceLogin/.test(next)) throw new Error('Google Sheet chưa được chia sẻ: bấm Chia sẻ → "Bất kỳ ai có đường liên kết" → Người xem (hoặc dùng cách Apps Script).');
        if (!publicUrl(next)) throw new Error('Link chuyển hướng tới địa chỉ không hợp lệ');
        cur = next; continue;
      }
      break;
    }
    if (r.status === 401 || r.status === 403) throw new Error('Không có quyền đọc Google Sheet: bấm Chia sẻ → "Bất kỳ ai có đường liên kết" → Người xem.');
    if (r.status === 404) throw new Error('Không tìm thấy Google Sheet (link sai hoặc đã xóa).');
    if (!r.ok) throw new Error(`Không đọc được link (lỗi ${r.status})`);
    const len = Number(r.headers.get('content-length') || 0);
    if (len > 8_000_000) throw new Error('File quá lớn (tối đa 8MB)');
    const text = await r.text();
    if (text.length > 8_000_000) throw new Error('File quá lớn (tối đa 8MB)');
    if (/^\s*<(!doctype|html)/i.test(text)) throw new Error('Link trả về trang web chứ không phải bảng dữ liệu. Kiểm tra lại quyền chia sẻ của Google Sheet.');
    return parseCsv(text);
  }

  // Bảng → danh sách đơn đã chuẩn hóa
  function toOrders(rows, map = cfg().map) {
    const d = detect(rows, map);
    const c = d.cols, at = (r, f) => (c[f] != null ? r[c[f]] : '');
    const out = [], seenKey = new Map();
    for (const r of rows.slice(d.headerRow + 1).slice(0, 50_000)) {
      const phone = phoneOf(at(r, 'phone')), email = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(str(at(r, 'email'))) ? str(at(r, 'email'), 160).toLowerCase() : null;
      const leadId = Number(String(at(r, 'lead')).replace(/[^\d]/g, '')) || null;
      const value = parseMoney(at(r, 'value'));
      if (!phone && !email && !leadId) continue;
      const status = str(at(r, 'status'), 60), orderAt = parseDate(at(r, 'date'));
      let id = str(at(r, 'order'), 80);
      if (!id) {
        // Không có mã đơn → mã tự sinh từ nội dung dòng (dòng giống hệt nhau đánh số thứ tự)
        const base = crypto.createHash('sha1').update([phone, email, leadId, value, orderAt].join('|')).digest('hex').slice(0, 16);
        const n = (seenKey.get(base) || 0) + 1; seenKey.set(base, n);
        id = `h:${base}:${n}`;
      }
      out.push({ order_id: id, phone, email, lead_id: leadId, value, status, active: isCancelled(status) ? 0 : 1, order_at: orderAt });
    }
    return { orders: out, detected: d };
  }

  // Tìm lead: theo mã lead → số điện thoại → email. Không nhận đơn trước ngày có lead (khách cũ mua từ trước quảng cáo).
  function match(o) {
    const before = (o.order_at || clock()) + DAY;
    if (o.lead_id) {
      const l = db.prepare('SELECT id, created_at FROM leads WHERE id = ?').get(o.lead_id);
      if (l) return { id: l.id };
    }
    for (const [col, v] of [['phone', o.phone], ['email', o.email]]) {
      if (!v) continue;
      const l = db.prepare(`SELECT id FROM leads WHERE ${col === 'email' ? 'lower(email)' : 'phone'} = ? AND created_at <= ? AND status != 'junk' ORDER BY created_at DESC LIMIT 1`).get(v, before);
      if (l) return { id: l.id };
      if (db.prepare(`SELECT 1 FROM leads WHERE ${col === 'email' ? 'lower(email)' : 'phone'} = ? LIMIT 1`).get(v)) return { id: null, reason: 'Đơn trước ngày khách để lại thông tin' };
    }
    return { id: null, reason: 'Không có lead trùng số điện thoại / email' };
  }

  // Tổng doanh thu các đơn còn hiệu lực → giá trị lead; có đơn thì lead thành "Chốt đơn"
  function recompute(leadId, source) {
    const l = db.prepare('SELECT * FROM leads WHERE id = ?').get(leadId);
    if (!l) return null;
    const rows = db.prepare('SELECT value, active, order_at, seen_at FROM revenue_orders WHERE lead_id = ?').all(leadId);
    const act = rows.filter((r) => r.active);
    const total = act.reduce((a, r) => a + (r.value || 0), 0);
    const t = clock(), set = {};
    if (act.length) {
      if (l.status !== 'won') {
        const first = Math.min(...act.map((r) => r.order_at || r.seen_at || t));
        Object.assign(set, { status: 'won', won_at: Math.min(first, t), won_uploaded: 0, won_upload_error: null });
        if (!l.contacted_at) set.contacted_at = t;
      }
      if (total !== l.value) {
        set.value = total;
        if (l.won_uploaded === 1) set.won_upload_error = 'Đã đẩy giá trị cũ về Google Ads trước đó';
      }
    } else if (rows.length && l.status === 'won' && l.won_uploaded !== 1) {
      Object.assign(set, { status: 'lost', value: 0, won_at: null }); // mọi đơn đã huỷ / hoàn
    } else if (!rows.length) return null;
    if (!Object.keys(set).length) return null;
    set.updated_at = t;
    const cols = Object.keys(set);
    db.prepare(`UPDATE leads SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...cols.map((c) => set[c]), leadId);
    db.prepare('INSERT INTO lead_log (lead_id, at, kind, who, note) VALUES (?,?,?,?,?)').run(leadId, t, 'revenue', source === 'sheet' ? 'Google Sheet' : 'Phần mềm bán hàng',
      set.status === 'lost' ? 'Đơn đã huỷ / hoàn' : `Doanh thu ${total.toLocaleString('vi-VN')}đ (${act.length} đơn)`);
    return { id: leadId, ...set };
  }

  // full = danh sách đầy đủ (Google Sheet): đơn không còn trong Sheet sẽ bị xoá
  function ingest(orders, { source, full = false }) {
    const t = clock(), touched = new Set();
    const up = db.prepare(`INSERT INTO revenue_orders (source, order_id, lead_id, phone, email, value, active, status, order_at, seen_at, reason) VALUES (?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(source, order_id) DO UPDATE SET lead_id = excluded.lead_id, phone = excluded.phone, email = excluded.email, value = excluded.value,
        active = excluded.active, status = excluded.status, order_at = excluded.order_at, seen_at = excluded.seen_at, reason = excluded.reason`);
    const old = new Map(db.prepare('SELECT order_id, lead_id FROM revenue_orders WHERE source = ?').all(source).map((r) => [r.order_id, r.lead_id]));
    db.exec('BEGIN');
    try {
      const keep = new Set();
      for (const o of orders) {
        const m = match(o);
        up.run(source, o.order_id, m.id, o.phone, o.email, o.value, o.active, o.status, o.order_at, t, m.id ? null : m.reason);
        keep.add(o.order_id);
        if (m.id) touched.add(m.id);
        const prev = old.get(o.order_id); if (prev && prev !== m.id) touched.add(prev);
      }
      if (full && orders.length) {
        const del = db.prepare('DELETE FROM revenue_orders WHERE source = ? AND order_id = ?');
        for (const [id, lid] of old) if (!keep.has(id)) { del.run(source, id); if (lid) touched.add(lid); }
      }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    const updated = [];
    for (const id of touched) { const r = recompute(id, source); if (r) updated.push(r); }
    const stats = { rows: orders.length, matched: orders.filter((o) => db.prepare('SELECT lead_id FROM revenue_orders WHERE source = ? AND order_id = ?').get(source, o.order_id)?.lead_id).length, updated: updated.length,
      won: updated.filter((u) => u.status === 'won').length };
    return stats;
  }

  // Lead mới đến sau → ghép lại các đơn chưa khớp
  function rematch() {
    const rows = db.prepare('SELECT * FROM revenue_orders WHERE lead_id IS NULL').all();
    const touched = new Set();
    const up = db.prepare('UPDATE revenue_orders SET lead_id = ?, reason = ? WHERE source = ? AND order_id = ?');
    for (const r of rows) {
      const m = match(r);
      if (m.id) { up.run(m.id, null, r.source, r.order_id); touched.add(`${m.id}|${r.source}`); }
    }
    let n = 0;
    for (const k of touched) { const [id, src] = k.split('|'); if (recompute(Number(id), src)) n++; }
    return n;
  }

  // ----- Nguồn 1 & 2: bảng (Apps Script gửi về / link CSV) -----
  function importRows(rows, { source = 'sheet', full = true } = {}) {
    if (!Array.isArray(rows) || !rows.length) throw new Error('Bảng trống');
    const { orders, detected } = toOrders(rows.slice(0, 50_001).map((r) => (Array.isArray(r) ? r.map((x) => str(x, 300)) : [])));
    const stats = ingest(orders, { source, full });
    log({ ok: true, source, ...stats, columns: Object.fromEntries(Object.entries(detected.cols).map(([f, j]) => [f, detected.header[j]])) });
    return stats;
  }
  async function syncSheet({ url = cfg().sheetUrl } = {}) {
    if (!url) throw new Error('Chưa nhập link Google Sheet');
    try { return importRows(await fetchSheet(url), { source: 'sheet', full: true }); }
    catch (e) { log({ ok: false, source: 'sheet', error: e.message }); throw e; }
  }
  // Xem thử trước khi lưu: cột nhận diện + 5 dòng đầu (đã che số điện thoại)
  async function preview({ url, map } = {}) {
    const rows = await fetchSheet(url);
    const { orders, detected } = toOrders(rows, map || {});
    return {
      header: detected.header, columns: Object.fromEntries(Object.entries(detected.cols).map(([f, j]) => [f, detected.header[j]])),
      total: orders.length, cancelled: orders.filter((o) => !o.active).length, revenue: orders.filter((o) => o.active).reduce((a, o) => a + o.value, 0),
      sample: orders.slice(0, 5).map((o) => ({ phone: maskPhone(o.phone), email: maskEmail(o.email), value: o.value, status: o.status, date: o.order_at, active: o.active, match: !!match(o).id })),
    };
  }

  // ----- Nguồn 3: webhook (Apps Script, CRM, Zapier, Make…) -----
  function webhook(body) {
    if (Array.isArray(body?.rows)) return importRows(body.rows, { source: 'sheet', full: body.full !== false });
    const list = Array.isArray(body) ? body : Array.isArray(body?.orders) ? body.orders : Array.isArray(body?.data) ? body.data : body && typeof body === 'object' ? [body] : [];
    if (!list.length) throw new Error('Không có đơn nào');
    const rows = objectsToRows(list.slice(0, 5000));
    const { orders, detected } = toOrders(rows);
    const stats = ingest(orders, { source: 'crm', full: false });
    log({ ok: true, source: 'crm', ...stats, columns: Object.fromEntries(Object.entries(detected.cols).map(([f, j]) => [f, detected.header[j]])) });
    return { ok: true, ...stats };
  }

  async function tick(t = clock()) {
    const c = cfg();
    rematch();
    if (!c.sheetUrl || !c.auto) return null;
    if (c.last?.source === 'sheet' && c.last.at && t - c.last.at < (c.last.ok ? HOUR : 3 * HOUR) - 60_000) return null;
    return syncSheet().catch((e) => { console.error('[revenue]', e.message); return null; });
  }

  function status(base = '') {
    const c = cfg();
    const k = key();
    const totals = db.prepare(`SELECT COUNT(*) orders, SUM(CASE WHEN lead_id IS NOT NULL THEN 1 ELSE 0 END) matched,
      COALESCE(SUM(CASE WHEN active = 1 THEN value ELSE 0 END), 0) revenue,
      COALESCE(SUM(CASE WHEN active = 1 AND lead_id IS NOT NULL THEN value ELSE 0 END), 0) matched_revenue,
      COUNT(DISTINCT lead_id) leads FROM revenue_orders`).get();
    const adsRevenue = db.prepare(`SELECT COALESCE(SUM(o.value), 0) v FROM revenue_orders o JOIN leads l ON l.id = o.lead_id WHERE o.active = 1 AND l.gclid IS NOT NULL`).get().v;
    const unmatched = db.prepare(`SELECT source, order_id, phone, email, value, status, order_at, reason FROM revenue_orders WHERE lead_id IS NULL AND active = 1 ORDER BY COALESCE(order_at, seen_at) DESC LIMIT 50`).all()
      .map((r) => ({ ...r, phone: maskPhone(r.phone), email: maskEmail(r.email), order_id: /^h:/.test(r.order_id) ? '' : r.order_id }));
    const recent = db.prepare(`SELECT l.id, l.name, l.phone, l.value, l.gclid IS NOT NULL ads, l.won_uploaded, MAX(o.seen_at) at, COUNT(*) orders
      FROM revenue_orders o JOIN leads l ON l.id = o.lead_id WHERE o.active = 1 GROUP BY l.id ORDER BY at DESC LIMIT 30`).all()
      .map((r) => ({ ...r, name: r.name ? String(r.name).slice(0, 1) + '•••' : '', phone: maskPhone(r.phone) }));
    return {
      config: { sheetUrl: c.sheetUrl, map: c.map, auto: c.auto }, last: c.last || null, totals: { ...totals, adsRevenue },
      unmatched, recent, fields: Object.fromEntries(Object.entries(FIELDS).map(([f, v]) => [f, v.label])),
      hook: k && base ? `${base}/hook/revenue/${k}` : null, appsScript: k && base ? appsScript(`${base}/hook/revenue/${k}`) : null,
    };
  }

  function saveConfig(b) {
    const patch = {};
    if ('sheetUrl' in b) {
      const u = str(b.sheetUrl, 1000);
      if (u && !publicUrl(csvUrl(u))) throw new Error('Link không hợp lệ (phải là link https)');
      patch.sheetUrl = u;
    }
    if ('auto' in b) patch.auto = !!b.auto;
    if (b.map && typeof b.map === 'object') patch.map = Object.fromEntries(Object.keys(FIELDS).filter((f) => b.map[f]).map((f) => [f, str(b.map[f], 100)]));
    saveCfg(patch);
    if (b.enableHook) ensureKey();
  }
  function rotateKey() { settings.set({ revenueKey: crypto.randomBytes(18).toString('base64url') }); }

  return { status, saveConfig, syncSheet, preview, importRows, webhook, tick, rematch, rotateKey, key, ensureKey, csvUrl, recompute };
}

// Mã Apps Script Sếp dán vào Google Sheet: tự gửi cả trang tính về Ads Guard mỗi giờ (Sheet vẫn riêng tư)
export function appsScript(hook) {
  return `// Ads Guard — tự gửi doanh thu từ Google Sheet này về Ads Guard mỗi giờ.
// Cách dùng: mở Google Sheet → Tiện ích mở rộng → Apps Script → xóa hết, dán đoạn này → Lưu
// → chọn hàm "caiDatTuDong" → bấm Chạy → cho phép quyền. Xong (từ giờ tự chạy mỗi giờ).
var ADS_GUARD_URL = '${hook}';
var TEN_TRANG_TINH = ''; // để trống = trang tính đầu tiên; hoặc ghi tên, ví dụ 'Đơn hàng'

function guiDoanhThu() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = TEN_TRANG_TINH ? ss.getSheetByName(TEN_TRANG_TINH) : ss.getSheets()[0];
  var rows = sh.getDataRange().getDisplayValues().slice(0, 50000);
  var r = UrlFetchApp.fetch(ADS_GUARD_URL, { method: 'post', contentType: 'application/json', payload: JSON.stringify({ rows: rows }), muteHttpExceptions: true });
  Logger.log(r.getResponseCode() + ' ' + r.getContentText().slice(0, 500));
}

function caiDatTuDong() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'guiDoanhThu') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('guiDoanhThu').timeBased().everyHours(1).create();
  guiDoanhThu();
}
`;
}
