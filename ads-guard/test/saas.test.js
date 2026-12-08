// Đợt 6 nhóm C: 11. bảo vệ đa kênh (Meta, TikTok, Zalo Ads, Cốc Cốc Ads) · 12. bán phần mềm: tự đăng ký, dùng thử, gói, VNPay / MoMo / chuyển khoản
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { vnpaySignData, hmac, momoResultSig, vnpayVerify } = await import('../src/saas.js');
const { channelOf } = await import('../src/channels.js');
const { scoreSession } = await import('../src/fraud.js');

const realFetch = globalThis.fetch;
let momoReq = null;
globalThis.fetch = async (url, opts = {}) => {
  url = String(url);
  if (url.startsWith('https://test-payment.momo.vn/')) { momoReq = JSON.parse(opts.body); return new Response(JSON.stringify({ resultCode: 0, payUrl: 'https://test-payment.momo.vn/pay/xyz' }), { status: 200 }); }
  return realFetch(url, opts);
};
let server, base, db, owner = '', sub = '', rootS;
const req = async (path, { method = 'GET', body, cookie = owner, redirect = 'manual' } = {}) => {
  const r = await realFetch(base + path, { method, redirect, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch { j = null; }
  return { r, j, t };
};
const DAY = 86400_000;
const SIGN = { company: 'Nha khoa An Bình', name: 'Trần B', phone: '0987 654 321', email: 'b@anbinh.vn', website: 'anbinh.vn', password: 'matkhau-khach-1', agree: true, plan: 'basic' };

before(async () => {
  db = openDb(':memory:');
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  rootS = server.root.settings;
  const r = await realFetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  owner = r.headers.get('set-cookie').split(';')[0];
});
after(() => server.close());

test('11. Nhận kênh Cốc Cốc / Zalo Ads; chấm điểm click quảng cáo Facebook/TikTok thoát nhanh; báo cáo click ảo theo kênh + tải IP', async () => {
  assert.equal(channelOf({ utm_source: 'coccoc', utm_medium: 'cpc' }), 'coccoc_ads');
  assert.equal(channelOf({ utm_source: 'zalo', utm_medium: 'cpc' }), 'zalo_ads');
  assert.equal(channelOf({ landing_url: 'https://x.vn/?ttclid=1' }), 'tiktok_ads');
  const quick = { landing_url: 'https://x.vn/?fbclid=abc', user_agent: 'Mozilla', language: 'vi', duration_ms: 1000, ended: 1, started_at: 0, last_seen_at: 0 };
  assert.match(scoreSession(quick).reasons.join(), /Click quảng cáo rồi thoát/);
  assert.equal(scoreSession({ ...quick, landing_url: 'https://x.vn/' }).score, 0, 'truy cập thường không bị tính');
  const now = Date.now(), ins = db.prepare('INSERT INTO sessions (id, ip, landing_url, utm_source, utm_medium, gclid, started_at, last_seen_at, fraud_score) VALUES (?,?,?,?,?,?,?,?,?)');
  ins.run('f1', '5.5.5.1', 'https://x.vn/?fbclid=a', null, null, null, now - DAY, now - DAY, 90);
  ins.run('f2', '5.5.5.2', 'https://x.vn/?fbclid=b', null, null, null, now - DAY, now - DAY, 10);
  ins.run('z1', '6.6.6.1', 'https://x.vn/', 'zalo', 'cpc', null, now - DAY, now - DAY, 85);
  ins.run('z2', '6.6.6.1', 'https://x.vn/', 'zalo', 'cpc', null, now - DAY, now - DAY, 88);
  ins.run('c1', '7.7.7.1', 'https://x.vn/', 'coccoc', 'cpc', null, now - DAY, now - DAY, 20);
  ins.run('g1', '8.8.8.1', 'https://x.vn/', null, null, 'G1', now - DAY, now - DAY, 95);
  ins.run('o1', '9.9.9.1', 'https://x.vn/', 'google', 'organic', null, now - DAY, now - DAY, 95); // không phải quảng cáo
  db.exec("CREATE TABLE IF NOT EXISTS channel_daily (date TEXT, channel TEXT, campaign TEXT, spend REAL, impressions INTEGER, clicks INTEGER, leads REAL, source TEXT, PRIMARY KEY (date, channel, campaign))");
  db.prepare("INSERT INTO channel_daily VALUES (?, 'zalo_ads', 'Zalo 1', 300000, 1000, 100, 2, 'csv')").run(new Date(now - DAY + 7 * 3600_000).toISOString().slice(0, 10));
  const { j } = await req('/api/protect/channels?days=7');
  const by = Object.fromEntries(j.items.map((x) => [x.channel, x]));
  assert.deepEqual(Object.keys(by).sort(), ['coccoc_ads', 'facebook_ads', 'google_ads', 'zalo_ads']);
  assert.equal(by.zalo_ads.fraud, 2); assert.equal(by.zalo_ads.ips, 1); assert.equal(by.zalo_ads.cpc, 3000); assert.equal(by.zalo_ads.waste, 6000);
  assert.equal(by.facebook_ads.visits, 2); assert.equal(by.facebook_ads.pct, 50); assert.match(by.facebook_ads.how, /AgFraud/);
  assert.equal(by.coccoc_ads.label, 'Cốc Cốc Ads');
  const csv = (await req('/api/protect/channel-ips.csv?ch=zalo_ads&days=7')).t;
  assert.match(csv, /"6\.6\.6\.1","2","88"/);
  // thiết bị click ảo từ Facebook → t.js đánh dấu để loại trừ trên Meta
  db.prepare("UPDATE sessions SET visitor_id = 'VFB' WHERE id = 'f1'").run();
  assert.deepEqual(server.root.protect.verdict({ vid: 'VFB', ip: '1.0.0.1' }), { b: 1 });
});

test('12a. Chưa mở đăng ký → từ chối; chủ agency mở + đặt gói/giá; khoá bí mật không trả về trình duyệt', async () => {
  assert.equal((await req('/api/signup', { cookie: '' })).j.on, false);
  assert.equal((await req('/api/signup', { method: 'POST', body: SIGN, cookie: '' })).r.status, 400);
  const r = await req('/api/saas/config', { method: 'POST', body: { on: true, trialDays: 14, defaultPlan: 'pro',
    plans: [{ key: 'basic', name: 'Cơ bản', price: 490000, desc: '1 website' }, { key: 'pro', name: 'Chuyên nghiệp', price: 990000, desc: '' }],
    vnpay: { tmn: 'TESTTMN1', secret: 'VNPAYSECRET123', sandbox: true }, momo: { partner: 'MOMOTEST', access: 'ACC123', secret: 'MOMOSECRET', sandbox: true } } });
  assert.equal(r.r.status, 200);
  assert.equal(r.j.cfg.vnpay.ready, true); assert.equal(r.j.cfg.momo.ready, true); assert.equal(r.j.cfg.vnpay.hasSecret, true);
  assert.ok(!r.t.includes('VNPAYSECRET123') && !r.t.includes('MOMOSECRET'));
  assert.equal((await req('/api/saas/config', { method: 'POST', body: { plans: [{ name: 'Rẻ', price: 5 }] } })).r.status, 400);
  const pub = (await req('/api/signup', { cookie: '' })).j;
  assert.equal(pub.on, true); assert.equal(pub.trialDays, 14); assert.equal(pub.plans.length, 2);
  assert.ok(!JSON.stringify(pub).includes('TESTTMN1'));
  assert.equal((await req('/signup', { cookie: '' })).r.status, 200);
  assert.ok((await req('/login', { cookie: '' })).t.includes('/api/signup'));
});

test('12b. Tự đăng ký → website riêng + tài khoản đăng nhập bằng SĐT; chỉ thấy website của mình; thanh trên cùng báo còn 14 ngày dùng thử', async () => {
  const bad = await req('/api/signup', { method: 'POST', body: { ...SIGN, agree: false }, cookie: '' });
  assert.match(bad.j.error, /điều khoản/);
  const r = await req('/api/signup', { method: 'POST', body: SIGN, cookie: '' });
  assert.equal(r.r.status, 200, r.t);
  assert.equal(r.j.username, '0987654321'); assert.match(r.j.next, /^\/c\/nha-khoa-an-binh\/settings$/);
  sub = r.r.headers.get('set-cookie').split(';')[0];
  assert.equal((await req('/api/signup', { method: 'POST', body: { ...SIGN, email: 'khac@x.vn' }, cookie: '' })).r.status, 400, 'trùng SĐT');
  // đăng nhập lại bằng SĐT
  const li = await realFetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: '0987654321', password: SIGN.password }) });
  assert.equal(li.status, 200);
  assert.equal((await req('/c/nha-khoa-an-binh/api/settings', { cookie: sub })).r.status, 200);
  assert.equal((await req('/api/settings', { cookie: sub })).r.status, 403, 'không vào website chính của agency');
  assert.equal((await req('/api/clients', { cookie: sub })).r.status, 403);
  assert.equal((await req('/api/saas', { cookie: sub })).r.status, 403);
  const me = (await req('/api/me?ws=nha-khoa-an-binh', { cookie: sub })).j;
  assert.equal(me.role, 'subscriber'); assert.equal(me.saas.kind, 'trial'); assert.equal(me.saas.daysLeft, 14); assert.equal(me.clients.length, 1);
  const st = (await req('/c/nha-khoa-an-binh/api/subscribe', { cookie: sub })).j;
  assert.equal(st.state.plan.key, 'basic'); assert.deepEqual(st.methods, { vnpay: true, momo: true, bank: false });
  const adm = (await req('/api/saas')).j;
  assert.equal(adm.kpi.trial, 1); assert.equal(adm.subs[0].phone, '0987654321');
});

test('12c. Hết hạn dùng thử → chỉ vào được trang Gia hạn; chuyển khoản VietQR → chủ xác nhận → mở lại', async () => {
  const cid = db.prepare("SELECT id FROM clients WHERE slug = 'nha-khoa-an-binh'").get().id;
  db.prepare('UPDATE saas_subs SET trial_until = ? WHERE client_id = ?').run(Date.now() - 1000, cid);
  const page = await req('/c/nha-khoa-an-binh/', { cookie: sub });
  assert.equal(page.r.status, 302); assert.equal(page.r.headers.get('location'), '/c/nha-khoa-an-binh/subscribe');
  assert.equal((await req('/c/nha-khoa-an-binh/api/settings', { cookie: sub })).r.status, 402);
  assert.equal((await req('/c/nha-khoa-an-binh/subscribe', { cookie: sub })).r.status, 200);
  assert.equal((await req('/c/nha-khoa-an-binh/api/subscribe', { cookie: sub })).j.state.kind, 'expired');
  assert.equal((await req('/c/nha-khoa-an-binh/')).r.status, 200, 'chủ agency vẫn vào được');
  // bật chuyển khoản (tài khoản ở Phí dịch vụ)
  rootS.set({ 'billing.config': JSON.stringify({ bin: '970436', account: '0011001234567', holder: 'CONG TY MMS' }) });
  const o = await req('/c/nha-khoa-an-binh/api/subscribe/order', { method: 'POST', body: { plan: 'pro', months: 3, method: 'bank' }, cookie: sub });
  assert.equal(o.r.status, 200, o.t);
  assert.equal(o.j.amount, 2970000); assert.match(o.j.bank.content, /^AG\d+[0-9A-F]{4}$/); assert.match(o.j.bank.qr, /^<svg/);
  assert.equal((await req('/c/nha-khoa-an-binh/api/subscribe/order', { method: 'POST', body: { plan: 'pro', months: 2, method: 'bank' }, cookie: sub })).r.status, 400, 'chỉ 1/3/6/12 tháng');
  const p = await req(`/api/saas/orders/${o.j.ref}/paid`, { method: 'POST', body: {} });
  assert.equal(p.r.status, 200);
  const s = p.j.subs.find((x) => x.clientId === cid);
  assert.equal(s.kind, 'paid'); assert.equal(s.plan, 'Chuyên nghiệp'); assert.ok(Math.abs(s.until - (Date.now() + 90 * DAY)) < 60_000);
  assert.equal((await req('/c/nha-khoa-an-binh/api/settings', { cookie: sub })).r.status, 200, 'mở lại sau khi trả tiền');
  assert.equal(p.j.kpi.mrr, 990000);
});

test('12d. VNPay: link thanh toán có chữ ký đúng; IPN kiểm chữ ký / số tiền / trùng; khách quay về → trang Gia hạn', async () => {
  const o = await req('/c/nha-khoa-an-binh/api/subscribe/order', { method: 'POST', body: { plan: 'basic', months: 1, method: 'vnpay' }, cookie: sub });
  const u = new URL(o.j.url);
  assert.equal(u.origin + u.pathname, 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html');
  const q = Object.fromEntries(u.searchParams);
  assert.equal(q.vnp_TmnCode, 'TESTTMN1'); assert.equal(q.vnp_Amount, '49000000'); assert.equal(q.vnp_TxnRef, o.j.ref); assert.equal(q.vnp_ReturnUrl, base + '/pay/vnpay/return');
  assert.equal(q.vnp_OrderInfo, `Ads Guard Co ban 1 thang ${o.j.ref}`, 'không dấu');
  assert.ok(vnpayVerify(q, 'VNPAYSECRET123'), 'chữ ký hợp lệ');
  // VNPay gọi IPN
  const sign = (p) => { const x = { ...p }; delete x.vnp_SecureHash; return { ...x, vnp_SecureHash: hmac('sha512', 'VNPAYSECRET123', vnpaySignData(x)) }; };
  const ipn = (p) => req('/pay/vnpay/ipn?' + new URLSearchParams(p), { cookie: '' }).then((r) => r.j);
  const ok = sign({ vnp_TmnCode: 'TESTTMN1', vnp_Amount: '49000000', vnp_TxnRef: o.j.ref, vnp_ResponseCode: '00', vnp_TransactionStatus: '00', vnp_TransactionNo: '1400', vnp_BankCode: 'NCB', vnp_OrderInfo: 'Ads Guard Co ban' });
  assert.deepEqual(await ipn({ ...ok, vnp_SecureHash: 'x'.repeat(128) }), { RspCode: '97', Message: 'Invalid signature' });
  assert.equal((await ipn(sign({ ...ok, vnp_Amount: '100' }))).RspCode, '04');
  assert.equal((await ipn(sign({ ...ok, vnp_TxnRef: 'AG999ZZZZ' }))).RspCode, '01');
  assert.deepEqual(await ipn(ok), { RspCode: '00', Message: 'Confirm Success' });
  assert.equal((await ipn(ok)).RspCode, '02', 'không cộng 2 lần');
  const order = db.prepare('SELECT * FROM saas_orders WHERE ref = ?').get(o.j.ref);
  assert.equal(order.status, 'paid'); assert.equal(order.gw_txn, '1400');
  const back = await req('/pay/vnpay/return?' + new URLSearchParams(ok), { cookie: '' });
  assert.equal(back.r.status, 302); assert.match(back.r.headers.get('location'), /^\/c\/nha-khoa-an-binh\/subscribe\?paid=1/);
  const cancel = await req('/c/nha-khoa-an-binh/api/subscribe/order', { method: 'POST', body: { plan: 'basic', months: 1, method: 'vnpay' }, cookie: sub });
  const c = sign({ vnp_TmnCode: 'TESTTMN1', vnp_Amount: '49000000', vnp_TxnRef: cancel.j.ref, vnp_ResponseCode: '24', vnp_TransactionStatus: '02' });
  const cb = await req('/pay/vnpay/return?' + new URLSearchParams(c), { cookie: '' });
  assert.match(decodeURIComponent(cb.r.headers.get('location')), /paid=0&msg=Sếp đã huỷ/);
});

test('12e. MoMo: tạo thanh toán đúng chữ ký; IPN chữ ký sai bị bỏ qua, đúng → kích hoạt gói', async () => {
  const before = db.prepare("SELECT paid_until FROM saas_subs").get().paid_until;
  const o = await req('/c/nha-khoa-an-binh/api/subscribe/order', { method: 'POST', body: { plan: 'pro', months: 12, method: 'momo' }, cookie: sub });
  assert.equal(o.j.url, 'https://test-payment.momo.vn/pay/xyz');
  assert.equal(momoReq.amount, 11880000); assert.equal(momoReq.orderId, o.j.ref); assert.equal(momoReq.ipnUrl, base + '/pay/momo/ipn'); assert.match(momoReq.signature, /^[0-9a-f]{64}$/);
  const res = { partnerCode: 'MOMOTEST', orderId: o.j.ref, requestId: o.j.ref, amount: 11880000, orderInfo: momoReq.orderInfo, orderType: 'momo_wallet', transId: 99, resultCode: 0, message: 'Thành công.', payType: 'qr', responseTime: 1, extraData: '' };
  const post = (b) => realFetch(base + '/pay/momo/ipn', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  assert.equal((await post({ ...res, signature: 'f'.repeat(64) })).status, 204);
  assert.equal(db.prepare('SELECT status FROM saas_orders WHERE ref = ?').get(o.j.ref).status, 'pending', 'chữ ký sai → không kích hoạt');
  assert.equal((await post({ ...res, signature: momoResultSig(res, 'ACC123', 'MOMOSECRET') })).status, 204);
  assert.equal(db.prepare('SELECT status FROM saas_orders WHERE ref = ?').get(o.j.ref).status, 'paid');
  assert.ok(db.prepare('SELECT paid_until FROM saas_subs').get().paid_until - before >= 359 * DAY, 'cộng tiếp 12 tháng');
  const { permFor, rootPermFor, ROLES } = await import('../src/roles.js');
  assert.equal(rootPermFor('GET', '/saas'), 'system'); assert.equal(permFor('POST', '/api/subscribe/order'), 'login');
  assert.ok(!ROLES.subscriber.perms.includes('clients.manage') && ROLES.subscriber.perms.includes('ads.edit'));
});

test('khách dùng thử chỉ kết nối bằng Script: không thấy / không dùng đăng nhập Google chung của agency', async () => {
  rootS.set({ 'google.clientId': 'x.apps.googleusercontent.com', 'google.clientSecret': 's', 'google.refreshToken': 'rt', 'google.email': 'agency@mmsgroup.vn', 'ads.developerToken': 'dev-token-xyz' });
  const ws = server.clients.all().find((e) => e.ws && e.ws.settings.get('ads.mode') === 'script');
  assert.ok(ws, 'workspace tự đăng ký được đặt chế độ Script');
  const pre = ws.ws.prefix;
  const st = (await req(pre + '/api/settings', { cookie: sub })).j;
  assert.equal(st.scriptOnly, true); assert.equal(st.google.email, ''); assert.equal(st.ads.hasDevToken, false);
  assert.ok(!st.checklist.some((c) => c.key === 'google'));
  assert.equal((await req(pre + '/api/discover/ads', { cookie: sub })).r.status, 403);
  assert.equal((await req(pre + '/api/settings', { method: 'POST', body: { adsAccount: { id: '1234567890' } }, cookie: sub })).r.status, 403);
  // chủ agency vào workspace đó cũng thấy chế độ Script (không lỡ tay dùng tài khoản Google chung)
  assert.equal((await req(pre + '/api/settings')).j.scriptOnly, true);
  // dự án của agency vẫn dùng API
  const own = (await req('/api/settings')).j;
  assert.equal(own.scriptOnly, false); assert.equal(own.ads.hasDevToken, true);
});
