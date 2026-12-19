// 12. Bán MMS Ads Guard như sản phẩm: tự đăng ký → dùng thử N ngày → chọn gói → thanh toán VNPay / MoMo / chuyển khoản (VietQR).
// Mỗi khách tự đăng ký = 1 "khách hàng" (workspace riêng) + 1 tài khoản vai trò "subscriber" chỉ thấy workspace của mình.
// Hết hạn dùng thử / hết hạn gói: mã theo dõi vẫn thu số liệu, nhưng khách chỉ vào được trang Gia hạn.
// Khoá bí mật VNPay / MoMo chỉ lưu trên máy chủ (Cài đặt → Bán phần mềm), không bao giờ trả về trình duyệt.
import crypto from 'node:crypto';
import { safeEqual } from './safeeq.js';
import { BANKS, vietqrPayload, plain } from './vietqr.js';
import { qrSvg } from './qr.js';
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); // tin Telegram dạng HTML

const DAY = 86400_000;
export const VNPAY_URL = { sandbox: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html', live: 'https://pay.vnpay.vn/vpcpay.html' };
export const MOMO_URL = { sandbox: 'https://test-payment.momo.vn/v2/gateway/api/create', live: 'https://payment.momo.vn/v2/gateway/api/create' };
export const DEFAULT_PLANS = [
  { key: 'basic', name: 'Cơ bản', price: 490000, desc: '1 website · chặn click ảo Google Ads · báo cáo Telegram' },
  { key: 'pro', name: 'Chuyên nghiệp', price: 990000, desc: 'Thêm bảo vệ nâng cao, tối ưu chuyển đổi, trợ lý AI' },
  { key: 'agency', name: 'Agency', price: 2490000, desc: 'Nhiều website, MCP, xuất Google Sheets, hỗ trợ ưu tiên' },
];
export const MONTHS = [1, 3, 6, 12];
const money = (v) => `${Math.round(v || 0).toLocaleString('vi-VN')} ₫`;
const vnStamp = (ms) => new Date(ms + 7 * 3600_000).toISOString().replace(/[-T:]/g, '').slice(0, 14); // yyyyMMddHHmmss giờ VN

// ---------- VNPay (chữ ký HMAC-SHA512 trên chuỗi tham số đã sắp xếp) ----------
const vnEnc = (v) => encodeURIComponent(String(v)).replace(/%20/g, '+');
export const vnpaySignData = (params) => Object.keys(params).filter((k) => params[k] !== '' && params[k] != null).sort().map((k) => `${k}=${vnEnc(params[k])}`).join('&');
export const hmac = (alg, key, data) => crypto.createHmac(alg, key).update(Buffer.from(data, 'utf8')).digest('hex');
export function vnpayUrl({ tmn, secret, sandbox, amount, ref, info, returnUrl, ip, now = Date.now() }) {
  const p = { vnp_Version: '2.1.0', vnp_Command: 'pay', vnp_TmnCode: tmn, vnp_Amount: Math.round(amount) * 100, vnp_CurrCode: 'VND', vnp_TxnRef: ref,
    vnp_OrderInfo: plain(info, 200), vnp_OrderType: 'other', vnp_Locale: 'vn', vnp_ReturnUrl: returnUrl, vnp_IpAddr: ip || '127.0.0.1',
    vnp_CreateDate: vnStamp(now), vnp_ExpireDate: vnStamp(now + 15 * 60_000) };
  const data = vnpaySignData(p);
  return `${sandbox ? VNPAY_URL.sandbox : VNPAY_URL.live}?${data}&vnp_SecureHash=${hmac('sha512', secret, data)}`;
}
export function vnpayVerify(query, secret) {
  const p = {};
  for (const [k, v] of Object.entries(query)) if (k.startsWith('vnp_') && k !== 'vnp_SecureHash' && k !== 'vnp_SecureHashType') p[k] = v;
  const want = hmac('sha512', secret, vnpaySignData(p)), got = String(query.vnp_SecureHash || '').toLowerCase();
  return safeEqual(want, got);
}

// ---------- MoMo (chữ ký HMAC-SHA256, thứ tự trường cố định theo tài liệu MoMo) ----------
export const momoCreateSig = (b, accessKey, secret) => hmac('sha256', secret,
  `accessKey=${accessKey}&amount=${b.amount}&extraData=${b.extraData}&ipnUrl=${b.ipnUrl}&orderId=${b.orderId}&orderInfo=${b.orderInfo}&partnerCode=${b.partnerCode}&redirectUrl=${b.redirectUrl}&requestId=${b.requestId}&requestType=${b.requestType}`);
export const momoResultSig = (b, accessKey, secret) => hmac('sha256', secret,
  `accessKey=${accessKey}&amount=${b.amount}&extraData=${b.extraData ?? ''}&message=${b.message ?? ''}&orderId=${b.orderId}&orderInfo=${b.orderInfo ?? ''}&orderType=${b.orderType ?? ''}&partnerCode=${b.partnerCode}&payType=${b.payType ?? ''}&requestId=${b.requestId}&responseTime=${b.responseTime ?? ''}&resultCode=${b.resultCode}&transId=${b.transId ?? ''}`);

export function makeSaas({ rootDb, rootSettings, clients, auth, notify = () => {}, fetchImpl = (...a) => fetch(...a) }) {
  rootDb.exec(`CREATE TABLE IF NOT EXISTS saas_subs (
      client_id INTEGER PRIMARY KEY, user_id INTEGER, company TEXT, contact TEXT, email TEXT, phone TEXT, website TEXT,
      plan TEXT, trial_until INTEGER, paid_until INTEGER, created_at INTEGER, signup_ip TEXT, note TEXT);
    CREATE TABLE IF NOT EXISTS saas_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT, ref TEXT UNIQUE, client_id INTEGER, plan TEXT, months INTEGER, amount INTEGER, method TEXT,
      status TEXT DEFAULT 'pending', created_at INTEGER, paid_at INTEGER, gw_txn TEXT, note TEXT);`);

  // ---------- Cài đặt (chủ agency) ----------
  function cfg() {
    let c = {}; try { c = JSON.parse(rootSettings.get('saas.config') || '{}'); } catch { /* mặc định */ }
    return { on: !!c.on, trialDays: c.trialDays ?? 14, plans: Array.isArray(c.plans) && c.plans.length ? c.plans : DEFAULT_PLANS, defaultPlan: c.defaultPlan || 'pro',
      vnpay: { tmn: c.vnpay?.tmn || '', sandbox: c.vnpay?.sandbox !== false, ready: !!(c.vnpay?.tmn && rootSettings.get('saas.vnpaySecret')) },
      momo: { partner: c.momo?.partner || '', access: c.momo?.access || '', sandbox: c.momo?.sandbox !== false, ready: !!(c.momo?.partner && c.momo?.access && rootSettings.get('saas.momoSecret')) },
      bank: !!(bankCfg().bin && bankCfg().account), terms: c.terms || '' };
  }
  const bankCfg = () => { try { return JSON.parse(rootSettings.get('billing.config') || '{}'); } catch { return {}; } };
  function saveCfg(b) {
    let c = {}; try { c = JSON.parse(rootSettings.get('saas.config') || '{}'); } catch { /* mặc định */ }
    if (b.on !== undefined) c.on = !!b.on;
    if (b.trialDays !== undefined) { const n = Number(b.trialDays); if (!Number.isInteger(n) || n < 0 || n > 90) throw new Error('Số ngày dùng thử từ 0 đến 90'); c.trialDays = n; }
    if (b.plans !== undefined) {
      if (!Array.isArray(b.plans) || !b.plans.length || b.plans.length > 6) throw new Error('Cần 1–6 gói');
      const keys = new Set();
      c.plans = b.plans.map((p, i) => {
        const name = String(p.name || '').trim().slice(0, 40), price = Math.round(Number(p.price));
        if (!name) throw new Error(`Gói ${i + 1}: nhập tên`);
        if (!Number.isFinite(price) || price < 10000 || price > 1e9) throw new Error(`Gói "${name}": giá từ 10.000 ₫`);
        let key = String(p.key || plain(name, 20).toLowerCase().replace(/[^a-z0-9]+/g, '-')).slice(0, 20) || `goi-${i + 1}`;
        while (keys.has(key)) key += '-2';
        keys.add(key);
        return { key, name, price, desc: String(p.desc || '').trim().slice(0, 200) };
      });
    }
    if (b.defaultPlan !== undefined) c.defaultPlan = String(b.defaultPlan).slice(0, 20);
    if (b.vnpay) { c.vnpay = { tmn: String(b.vnpay.tmn ?? c.vnpay?.tmn ?? '').trim().slice(0, 20), sandbox: b.vnpay.sandbox !== false };
      if (b.vnpay.secret) rootSettings.set({ 'saas.vnpaySecret': String(b.vnpay.secret).trim() }); }
    if (b.momo) { c.momo = { partner: String(b.momo.partner ?? c.momo?.partner ?? '').trim().slice(0, 40), access: String(b.momo.access ?? c.momo?.access ?? '').trim().slice(0, 60), sandbox: b.momo.sandbox !== false };
      if (b.momo.secret) rootSettings.set({ 'saas.momoSecret': String(b.momo.secret).trim() }); }
    if (b.terms !== undefined) c.terms = String(b.terms).slice(0, 2000);
    rootSettings.set({ 'saas.config': JSON.stringify(c) });
    return cfg();
  }
  const planOf = (key) => cfg().plans.find((p) => p.key === key);

  // ---------- Đăng ký ----------
  const subOf = (clientId) => rootDb.prepare('SELECT * FROM saas_subs WHERE client_id = ?').get(Number(clientId));
  function signup(b, { ip = '', now = Date.now() } = {}) {
    const c = cfg();
    if (!c.on) throw new Error('Hiện chưa mở đăng ký dùng thử.');
    const s = (v, n) => String(v ?? '').trim().slice(0, n);
    const company = s(b.company, 100), contact = s(b.name, 80), email = s(b.email, 120).toLowerCase(), phone = s(b.phone, 20).replace(/[\s.()-]/g, '').replace(/^\+84/, '0');
    if (!company) throw new Error('Nhập tên doanh nghiệp');
    if (!contact) throw new Error('Nhập họ tên');
    if (!/^0\d{9,10}$/.test(phone)) throw new Error('Số điện thoại không đúng (10–11 số, bắt đầu bằng 0)');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new Error('Email không đúng');
    if (String(b.password || '').length < 8) throw new Error('Mật khẩu tối thiểu 8 ký tự');
    if (b.agree !== true) throw new Error('Cần đồng ý điều khoản sử dụng');
    if (rootDb.prepare('SELECT 1 FROM saas_subs WHERE phone = ? OR email = ?').get(phone, email)) throw new Error('Số điện thoại hoặc email đã đăng ký. Đăng nhập bằng số điện thoại đã đăng ký.');
    if (ip && rootDb.prepare('SELECT COUNT(*) n FROM saas_subs WHERE signup_ip = ? AND created_at >= ?').get(ip, now - DAY).n >= 3) throw new Error('Đăng ký quá nhiều lần từ mạng này. Thử lại sau.');
    const plan = planOf(b.plan) ? b.plan : (planOf(c.defaultPlan) ? c.defaultPlan : c.plans[0].key);
    const ws = clients.create({ name: company, website: s(b.website, 200) });
    ws.settings.set({ 'ads.mode': 'script' }); // khách tự đăng ký: kết nối Google Ads bằng Script, không dùng tài khoản Google chung của agency
    let user;
    try { user = auth.createUser({ username: phone, name: contact, role: 'subscriber', clients: [ws.id], password: b.password, mustChange: false, note: `Tự đăng ký: ${company}` }); }
    catch (e) { clients.update(ws.id, { archived: true }); throw e; }
    rootDb.prepare('INSERT INTO saas_subs (client_id, user_id, company, contact, email, phone, website, plan, trial_until, paid_until, created_at, signup_ip) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(ws.id, user.id, company, contact, email, phone, s(b.website, 200), plan, now + c.trialDays * DAY, 0, now, ip);
    Promise.resolve().then(() => notify(`🆕 Khách tự đăng ký dùng thử: <b>${esc(company)}</b> (${esc(contact)}) — gói ${esc(planOf(plan).name)}, ${c.trialDays} ngày.`)).catch(() => {});
    return { ws, user };
  }

  // ---------- Trạng thái thuê bao ----------
  function state(clientId, now = Date.now()) {
    const s = subOf(clientId);
    if (!s) return null;
    const until = Math.max(s.trial_until || 0, s.paid_until || 0), paid = (s.paid_until || 0) > now;
    const kind = paid ? 'paid' : (s.trial_until || 0) > now ? 'trial' : 'expired';
    return { kind, active: kind !== 'expired', until, daysLeft: Math.max(0, Math.ceil((until - now) / DAY)), plan: planOf(s.plan) || { key: s.plan, name: s.plan, price: 0 }, company: s.company };
  }
  const active = (clientId, now) => { const st = state(clientId, now); return !st || st.active; };

  // ---------- Đơn hàng & thanh toán ----------
  function createOrder(clientId, { plan, months, method }, { base, ip = '', now = Date.now() } = {}) {
    const c = cfg(), p = planOf(plan);
    if (!subOf(clientId)) throw new Error('Không phải tài khoản tự đăng ký');
    if (!p) throw new Error('Chọn gói');
    months = Number(months); if (!MONTHS.includes(months)) throw new Error('Chọn số tháng');
    if (!['vnpay', 'momo', 'bank'].includes(method)) throw new Error('Chọn cách thanh toán');
    if (method === 'vnpay' && !c.vnpay.ready) throw new Error('Chưa bật thanh toán VNPay');
    if (method === 'momo' && !c.momo.ready) throw new Error('Chưa bật thanh toán MoMo');
    if (method === 'bank' && !c.bank) throw new Error('Chưa cài tài khoản ngân hàng nhận tiền');
    const amount = p.price * months;
    const id = Number(rootDb.prepare('INSERT INTO saas_orders (client_id, plan, months, amount, method, created_at) VALUES (?,?,?,?,?,?)').run(clientId, p.key, months, amount, method, now).lastInsertRowid);
    const ref = `AG${id}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    rootDb.prepare('UPDATE saas_orders SET ref = ? WHERE id = ?').run(ref, id);
    const info = `Ads Guard ${p.name} ${months} thang ${ref}`;
    return { ref, amount, method, info, base, ip, plan: p, months };
  }
  async function payLink(o) {
    const c = cfg();
    if (o.method === 'vnpay') return { url: vnpayUrl({ tmn: c.vnpay.tmn, secret: rootSettings.get('saas.vnpaySecret'), sandbox: c.vnpay.sandbox, amount: o.amount, ref: o.ref, info: o.info, returnUrl: `${o.base}/pay/vnpay/return`, ip: o.ip }) };
    if (o.method === 'momo') {
      const b = { partnerCode: c.momo.partner, requestId: o.ref, amount: o.amount, orderId: o.ref, orderInfo: plain(o.info, 200), redirectUrl: `${o.base}/pay/momo/return`, ipnUrl: `${o.base}/pay/momo/ipn`,
        requestType: 'captureWallet', extraData: '', lang: 'vi', autoCapture: true };
      b.signature = momoCreateSig(b, c.momo.access, rootSettings.get('saas.momoSecret'));
      const r = await fetchImpl(c.momo.sandbox ? MOMO_URL.sandbox : MOMO_URL.live, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b), signal: AbortSignal.timeout(30_000) });
      const j = await r.json().catch(() => ({}));
      if (j.resultCode !== 0 || !j.payUrl) { failOrder(o.ref, `MoMo: ${j.message || r.status}`); throw new Error(`MoMo chưa tạo được thanh toán: ${j.message || 'lỗi ' + r.status}`); }
      return { url: j.payUrl };
    }
    const bk = bankCfg();
    return { bank: { name: BANKS[bk.bin] || bk.bin, account: bk.account, holder: bk.holder, amount: o.amount, content: o.ref,
      qr: (() => { try { return qrSvg(vietqrPayload({ bin: bk.bin, account: bk.account, amount: o.amount, info: o.ref }), { size: 220 }); } catch { return ''; } })() } };
  }
  const failOrder = (ref, note) => rootDb.prepare("UPDATE saas_orders SET status = 'failed', note = ? WHERE ref = ? AND status = 'pending'").run(String(note).slice(0, 300), ref);

  // Ghi nhận đã trả tiền (1 lần, kiểm tra số tiền). Trả 'ok' | 'notfound' | 'done' | 'amount'
  function markPaid(ref, { amount, txn = '', note = '', now = Date.now() } = {}) {
    const o = rootDb.prepare('SELECT * FROM saas_orders WHERE ref = ?').get(String(ref || ''));
    if (!o) return 'notfound';
    if (o.status === 'paid') return 'done';
    if (amount != null && Math.round(Number(amount)) !== o.amount) return 'amount';
    const s = subOf(o.client_id);
    const from = Math.max(now, s?.paid_until || 0, s?.trial_until || 0); // trả tiền khi còn dùng thử → tính tiếp sau ngày hết thử
    const until = from + o.months * 30 * DAY;
    rootDb.exec('BEGIN');
    try {
      rootDb.prepare("UPDATE saas_orders SET status = 'paid', paid_at = ?, gw_txn = ?, note = ? WHERE id = ?").run(now, String(txn).slice(0, 60), String(note).slice(0, 300), o.id);
      rootDb.prepare('UPDATE saas_subs SET paid_until = ?, plan = ? WHERE client_id = ?').run(until, o.plan, o.client_id);
      rootDb.exec('COMMIT');
    } catch (e) { rootDb.exec('ROLLBACK'); throw e; }
    Promise.resolve().then(() => notify(`💰 <b>${esc(s?.company || 'Khách')}</b> đã thanh toán ${money(o.amount)} (${esc(o.method.toUpperCase())}) — gói ${esc(planOf(o.plan)?.name || o.plan)} ${o.months} tháng.`)).catch(() => {});
    return 'ok';
  }

  // VNPay gọi IPN (máy chủ → máy chủ). Trả JSON theo đặc tả VNPay.
  function vnpayIpn(q) {
    const secret = rootSettings.get('saas.vnpaySecret');
    if (!secret || !vnpayVerify(q, secret)) return { RspCode: '97', Message: 'Invalid signature' };
    const o = rootDb.prepare('SELECT * FROM saas_orders WHERE ref = ?').get(String(q.vnp_TxnRef || ''));
    if (!o) return { RspCode: '01', Message: 'Order not found' };
    if (Number(q.vnp_Amount) !== o.amount * 100) return { RspCode: '04', Message: 'Invalid amount' };
    if (o.status !== 'pending') return { RspCode: '02', Message: 'Order already confirmed' };
    if (q.vnp_ResponseCode === '00' && q.vnp_TransactionStatus === '00') markPaid(o.ref, { amount: o.amount, txn: q.vnp_TransactionNo, note: `VNPay ${q.vnp_BankCode || ''}` });
    else failOrder(o.ref, `VNPay mã ${q.vnp_ResponseCode}`);
    return { RspCode: '00', Message: 'Confirm Success' };
  }
  // Khách quay về từ VNPay / MoMo: kiểm chữ ký rồi ghi nhận (IPN có thể tới sau). Trả { ok, clientId, message }
  function vnpayReturn(q) {
    const secret = rootSettings.get('saas.vnpaySecret');
    const o = rootDb.prepare('SELECT * FROM saas_orders WHERE ref = ?').get(String(q.vnp_TxnRef || ''));
    if (!o || !secret || !vnpayVerify(q, secret)) return { ok: false, clientId: o?.client_id, message: 'Không xác minh được giao dịch.' };
    if (q.vnp_ResponseCode === '00' && q.vnp_TransactionStatus === '00' && Number(q.vnp_Amount) === o.amount * 100) {
      markPaid(o.ref, { amount: o.amount, txn: q.vnp_TransactionNo, note: 'VNPay' });
      return { ok: true, clientId: o.client_id, message: 'Thanh toán thành công.' };
    }
    return { ok: false, clientId: o.client_id, message: q.vnp_ResponseCode === '24' ? 'Sếp đã huỷ thanh toán.' : `Thanh toán chưa thành công (mã ${q.vnp_ResponseCode}).` };
  }
  function momoResult(b) {
    const c = cfg(), secret = rootSettings.get('saas.momoSecret');
    const o = rootDb.prepare('SELECT * FROM saas_orders WHERE ref = ?').get(String(b.orderId || ''));
    if (!o || !secret) return { ok: false, clientId: o?.client_id, message: 'Không tìm thấy đơn hàng.' };
    const want = momoResultSig(b, c.momo.access, secret), got = String(b.signature || '');
    if (!safeEqual(want, got)) return { ok: false, clientId: o.client_id, message: 'Chữ ký không hợp lệ.' };
    if (Number(b.resultCode) === 0) {
      const r = markPaid(o.ref, { amount: Number(b.amount), txn: b.transId, note: 'MoMo' });
      return { ok: r === 'ok' || r === 'done', clientId: o.client_id, message: r === 'amount' ? 'Số tiền không khớp.' : 'Thanh toán thành công.' };
    }
    failOrder(o.ref, `MoMo mã ${b.resultCode}: ${b.message || ''}`);
    return { ok: false, clientId: o.client_id, message: `Thanh toán chưa thành công: ${b.message || b.resultCode}` };
  }

  // ---------- Cho trang Gia hạn (khách) ----------
  function mine(clientId) {
    const c = cfg();
    return { state: state(clientId), plans: c.plans, months: MONTHS, methods: { vnpay: c.vnpay.ready, momo: c.momo.ready, bank: c.bank },
      orders: rootDb.prepare('SELECT ref, plan, months, amount, method, status, created_at, paid_at FROM saas_orders WHERE client_id = ? ORDER BY id DESC LIMIT 20').all(clientId) };
  }
  // ---------- Cho trang quản lý (chủ agency) ----------
  function admin(now = Date.now()) {
    const c = cfg(), subs = rootDb.prepare('SELECT * FROM saas_subs ORDER BY created_at DESC').all().map((s) => ({ ...s, state: state(s.client_id, now) }));
    const mrr = subs.filter((s) => s.state.kind === 'paid').reduce((a, s) => a + (s.state.plan.price || 0), 0);
    const paid30 = rootDb.prepare("SELECT COALESCE(SUM(amount),0) v FROM saas_orders WHERE status = 'paid' AND paid_at >= ?").get(now - 30 * DAY).v;
    return { cfg: { ...c, vnpay: { ...c.vnpay, hasSecret: !!rootSettings.get('saas.vnpaySecret') }, momo: { ...c.momo, hasSecret: !!rootSettings.get('saas.momoSecret') } },
      banks: BANKS, kpi: { total: subs.length, trial: subs.filter((s) => s.state.kind === 'trial').length, paid: subs.filter((s) => s.state.kind === 'paid').length,
        expired: subs.filter((s) => s.state.kind === 'expired').length, mrr, paid30 },
      subs: subs.map((s) => ({ clientId: s.client_id, company: s.company, contact: s.contact, email: s.email, phone: s.phone, website: s.website, created: s.created_at, ...s.state, plan: s.state.plan.name })),
      orders: rootDb.prepare(`SELECT o.*, s.company FROM saas_orders o LEFT JOIN saas_subs s ON s.client_id = o.client_id ORDER BY o.id DESC LIMIT 100`).all() };
  }
  function extend(clientId, days, now = Date.now()) {
    const s = subOf(clientId); if (!s) throw new Error('Không tìm thấy');
    days = Number(days); if (!Number.isInteger(days) || days < 1 || days > 400) throw new Error('Số ngày từ 1 đến 400');
    if ((s.paid_until || 0) > now) rootDb.prepare('UPDATE saas_subs SET paid_until = ? WHERE client_id = ?').run(s.paid_until + days * DAY, clientId);
    else rootDb.prepare('UPDATE saas_subs SET trial_until = ? WHERE client_id = ?').run(Math.max(now, s.trial_until || 0) + days * DAY, clientId);
    return state(clientId);
  }

  // Thông tin công khai cho trang đăng ký
  const publicInfo = () => { const c = cfg(); return { on: c.on, trialDays: c.trialDays, plans: c.plans, defaultPlan: c.defaultPlan, terms: c.terms }; };

  return { cfg, saveCfg, signup, state, active, createOrder, payLink, markPaid, vnpayIpn, vnpayReturn, momoResult, mine, admin, extend, publicInfo, subOf };
}
