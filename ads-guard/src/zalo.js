// 56. Zalo: gửi tin ZNS (Zalo Notification Service — tin mẫu đã được Zalo duyệt, gửi tới số điện thoại) từ Zalo OA của khách hàng:
//  - Xác nhận cho khách vừa để lại thông tin ("Cảm ơn anh/chị, chúng tôi sẽ gọi trong ít phút…")
//  - Báo lead mới cho sale được chia lead (số điện thoại Zalo của sale)
// Mỗi khách hàng (doanh nghiệp) dùng Zalo OA riêng: App ID + Secret key + Refresh token (khóa bí mật, không sao lưu).
// Refresh token của Zalo đổi mỗi lần dùng → lưu ngay token mới.
import { normalizePhone } from './leads.js';
import { readSales } from './sales.js';

const OAUTH = 'https://oauth.zaloapp.com/v4/oa/access_token';
const ZNS = 'https://business.openapi.zalo.me/message/template';
export const VARS = { ten: 'Tên khách', sdt: 'Số điện thoại khách', nhu_cau: 'Nội dung khách để lại', cong_ty: 'Tên doanh nghiệp', ma_lead: 'Mã lead', ngay: 'Ngày giờ', sale: 'Tên sale phụ trách' };
const DEFAULT = { lead: { on: false, template: '', params: '' }, sale: { on: false, template: '', params: '' } };
const mask = (p) => (p ? p.slice(0, 4) + '•••' + p.slice(-3) : '');
// 0912345678 → 84912345678
export const toZaloPhone = (p) => { const n = normalizePhone(p); return /^0\d{9}$/.test(n) ? '84' + n.slice(1) : null; };

// "customer_name = {ten}" mỗi dòng → { customer_name: '{ten}' }
export function parseParams(text) {
  const out = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z0-9_]{1,40})\s*[=:]\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].slice(0, 200);
    else if (line.trim()) throw new Error(`Dòng "${line.trim().slice(0, 40)}" sai dạng — viết: ten_tham_so = {ten}`);
  }
  return out;
}
const fill = (tpl, v) => String(tpl).replace(/\{(\w+)\}/g, (_, k) => (v[k] ?? '')).slice(0, 200);

export function makeZalo({ db, settings, company = () => '' }) {
  db.exec(`CREATE TABLE IF NOT EXISTS zalo_log (id INTEGER PRIMARY KEY AUTOINCREMENT, lead_id INTEGER, kind TEXT, phone TEXT, template TEXT, ok INTEGER, error TEXT, at INTEGER,
    UNIQUE (lead_id, kind))`);
  function cfg() {
    let c = {}; try { c = JSON.parse(settings.get('zalo') || '{}'); } catch { /* mặc định */ }
    return { lead: { ...DEFAULT.lead, ...(c.lead || {}) }, sale: { ...DEFAULT.sale, ...(c.sale || {}) } };
  }
  const connected = () => !!(settings.get('zalo.appId') && settings.get('zalo.secretKey') && settings.get('zalo.refreshToken'));

  function save(b) {
    const v = {}, c = cfg();
    if (b.appId !== undefined) { const a = String(b.appId).trim(); if (a && !/^\d{5,25}$/.test(a)) throw new Error('App ID chỉ gồm chữ số'); v['zalo.appId'] = a || null; }
    if (b.secretKey) v['zalo.secretKey'] = String(b.secretKey).trim().slice(0, 100);
    if (b.refreshToken) { v['zalo.refreshToken'] = String(b.refreshToken).trim().slice(0, 1000); v._zaloAccess = null; }
    for (const k of ['lead', 'sale']) {
      if (!b[k]) continue;
      const t = String(b[k].template ?? c[k].template).trim();
      if (t && !/^\d{3,12}$/.test(t)) throw new Error('Mã mẫu tin (Template ID) chỉ gồm chữ số');
      const params = String(b[k].params ?? c[k].params);
      parseParams(params);
      if (b[k].on && (!t || !params.trim())) throw new Error('Nhập Template ID và tham số trước khi bật');
      c[k] = { on: !!b[k].on, template: t, params: params.slice(0, 2000) };
    }
    v.zalo = JSON.stringify(c);
    settings.set(v);
    return state();
  }
  function disconnect() { settings.set({ 'zalo.appId': null, 'zalo.secretKey': null, 'zalo.refreshToken': null, _zaloAccess: null }); return state(); }

  // Lấy access token (còn hạn thì dùng lại; hết thì đổi bằng refresh token và LƯU refresh token mới)
  // Refresh token của Zalo chỉ dùng được 1 lần → nhiều lead cùng lúc phải dùng CHUNG 1 lượt đổi đang chạy,
  // không thì lượt thứ 2 gửi refresh token đã bị đổi → Zalo từ chối → tin ZNS của lead đó mất hẳn
  let refreshing = null;
  async function token(force = false) {
    let a = null; try { a = JSON.parse(settings.get('_zaloAccess') || 'null'); } catch { /* bỏ */ }
    if (!force && a?.token && a.exp > Date.now() + 60_000) return a.token;
    if (!refreshing) refreshing = refresh().finally(() => { refreshing = null; });
    return refreshing;
  }
  async function refresh() {
    const body = new URLSearchParams({ refresh_token: settings.get('zalo.refreshToken') || '', app_id: settings.get('zalo.appId') || '', grant_type: 'refresh_token' });
    const r = await fetch(OAUTH, { method: 'POST', signal: AbortSignal.timeout(20_000), headers: { secret_key: settings.get('zalo.secretKey') || '', 'content-type': 'application/x-www-form-urlencoded' }, body });
    const j = await r.json().catch(() => ({}));
    if (!j.access_token) throw new Error(`Zalo không cấp quyền: ${j.error_description || j.error_name || j.message || r.status} — tạo lại Refresh token trong Zalo for Developers`);
    settings.set({ _zaloAccess: JSON.stringify({ token: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 }), ...(j.refresh_token ? { 'zalo.refreshToken': j.refresh_token } : {}) });
    return j.access_token;
  }

  async function sendZns(phone, template, data, tracking) {
    const to = toZaloPhone(phone); if (!to) throw new Error('Số điện thoại không hợp lệ');
    const call = async (tk) => {
      const r = await fetch(ZNS, { method: 'POST', signal: AbortSignal.timeout(20_000), headers: { access_token: tk, 'content-type': 'application/json' }, body: JSON.stringify({ phone: to, template_id: template, template_data: data, tracking_id: tracking }) });
      return r.json().catch(() => ({ error: r.status, message: 'Phản hồi lạ từ Zalo' }));
    };
    let j = await call(await token());
    if (j.error === -124 || j.error === -216) j = await call(await token(true)); // token hết hạn → lấy lại 1 lần
    if (j.error !== 0) throw new Error(`Zalo báo lỗi ${j.error}: ${j.message || ''}`.trim());
    return j.data?.msg_id || '';
  }

  const varsOf = (l, sale = '') => ({ ten: l.name || 'Quý khách', sdt: l.phone || '', nhu_cau: (l.message || l.form || '').slice(0, 100), cong_ty: company(), ma_lead: String(l.id),
    ngay: (() => { const d = new Date((l.created_at || Date.now()) + 7 * 3600_000).toISOString(); return `${d.slice(11, 16)} ${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`; })(), sale });

  async function one(lead, kind, phone, c) {
    if (db.prepare('SELECT 1 FROM zalo_log WHERE lead_id = ? AND kind = ?').get(lead.id, kind)) return null;
    db.prepare('INSERT INTO zalo_log (lead_id, kind, phone, template, ok, at) VALUES (?,?,?,?,0,?)').run(lead.id, kind, mask(normalizePhone(phone)), c.template, Date.now());
    try {
      const data = Object.fromEntries(Object.entries(parseParams(c.params)).map(([k, v]) => [k, fill(v, varsOf(lead, lead.assigned_to || ''))]));
      await sendZns(phone, c.template, data, `ag-${lead.id}-${kind}`);
      db.prepare('UPDATE zalo_log SET ok = 1 WHERE lead_id = ? AND kind = ?').run(lead.id, kind);
      return true;
    } catch (e) {
      db.prepare('UPDATE zalo_log SET error = ? WHERE lead_id = ? AND kind = ?').run(e.message.slice(0, 300), lead.id, kind);
      return false;
    }
  }

  // Gọi sau khi có lead mới (đã chấm điểm + chia sale)
  async function onLead(id) {
    if (!connected()) return null;
    const c = cfg();
    if (!c.lead.on && !c.sale.on) return null;
    const l = db.prepare('SELECT * FROM leads WHERE id = ?').get(id);
    if (!l || ['spam', 'dup'].includes(l.quality) || l.status === 'junk') return null;
    const out = {};
    if (c.lead.on && toZaloPhone(l.phone)) out.lead = await one(l, 'lead', l.phone, c.lead);
    if (c.sale.on && l.assigned_to) {
      const rep = readSales(settings).reps.find((r) => r.name === l.assigned_to);
      if (rep?.phone && toZaloPhone(rep.phone)) out.sale = await one(l, 'sale', rep.phone, c.sale);
    }
    return out;
  }

  // Gửi thử tới 1 số (dữ liệu mẫu)
  async function test(kind, phone) {
    const c = cfg()[kind === 'sale' ? 'sale' : 'lead'];
    if (!connected()) throw new Error('Chưa kết nối Zalo OA');
    if (!c.template) throw new Error('Chưa nhập Template ID');
    const v = varsOf({ id: 0, name: 'Nguyễn Văn A', phone: '0912345678', message: 'Tư vấn dịch vụ', created_at: Date.now() }, 'Sale mẫu');
    const data = Object.fromEntries(Object.entries(parseParams(c.params)).map(([k, x]) => [k, fill(x, v)]));
    await sendZns(phone, c.template, data, `ag-test-${Date.now()}`);
    return { ok: true, message: 'Đã gửi tin thử qua Zalo' };
  }

  function state() {
    const c = cfg();
    const st = db.prepare('SELECT kind, COUNT(*) n, SUM(ok) ok FROM zalo_log WHERE at >= ? GROUP BY kind').all(Date.now() - 30 * 86400_000);
    return { connected: connected(), appId: settings.get('zalo.appId') || '', hasSecret: !!settings.get('zalo.secretKey'), hasToken: !!settings.get('zalo.refreshToken'),
      lead: c.lead, sale: c.sale, vars: VARS, stats: Object.fromEntries(st.map((r) => [r.kind, { sent: r.ok || 0, failed: r.n - (r.ok || 0) }])),
      recent: db.prepare('SELECT lead_id, kind, phone, ok, error, at FROM zalo_log ORDER BY id DESC LIMIT 10').all() };
  }

  return { onLead, save, disconnect, state, test, connected, cfg, token };
}
