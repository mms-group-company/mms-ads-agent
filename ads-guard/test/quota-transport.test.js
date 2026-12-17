// Đường vận chuyển DUY NHẤT tới Google Ads API (google.js → adsquota.js): đếm operation, thử lại qua cổng, dò phiên bản có giới hạn,
// gom lệnh đọc giống nhau, lỗi hạn mức không biến thành dữ liệu rỗng, đồng bộ hoãn đúng, trang hạn mức chỉ chủ xem.
// Không gọi mạng thật: fetch giả lập; sổ cái tạm trong bộ nhớ (chỉ khi chạy test).
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
process.env.ENV_FILE = '/nonexistent';
delete process.env.ADMIN_PASSWORD;
const { config } = await import('../src/config.js');
const g = await import('../src/google.js');
const Q = await import('../src/adsquota.js');
const { openDb } = await import('../src/db.js');
const { runSync } = await import('../src/sync.js');
const { syncDeep, deepDue } = await import('../src/deepads.js');
const { permFor, can } = await import('../src/roles.js');

const realFetch = globalThis.fetch;
after(() => { globalThis.fetch = realFetch; });
let calls = [];
const J = (status, j, headers = {}) => new Response(JSON.stringify(j), { status, headers: { 'content-type': 'application/json', ...headers } });
function mock(fn) {
  globalThis.fetch = async (url, opts = {}) => {
    url = String(url);
    if (url.startsWith('http://127.0.0.1')) return realFetch(url, opts);
    if (url.includes('oauth2.googleapis.com/token')) return J(200, { access_token: 't', expires_in: 3600 });
    const c = { url, body: opts.body ? JSON.parse(opts.body) : undefined, ads: new URL(url).hostname === 'googleads.googleapis.com' };
    calls.push(c);
    return fn(c);
  };
}
const status = () => g.adsQuotaStatus({ admin: true });
beforeEach(() => {
  calls = []; g._setRetryDelays([0, 0]); g.resetTokenCache(); g._resetAdsQuota();
  Object.assign(config.google, { clientId: 'c', clientSecret: 's', refreshToken: 'r' });
  Object.assign(config.ads, { customerId: '1234567890', loginCustomerId: '', developerToken: 'DEV', apiVersion: 'v21', conversionAction: 'customers/1234567890/conversionActions/5', mode: '', campaigns: [] });
});

test('T08 — SearchStream nhiều khúc = 1 operation; mutate 50 = 50 (P1); chặn IP tài khoản = P0; đẩy 200 chuyển đổi = 1 lệnh 1 operation (P0)', async () => {
  mock((c) => (c.url.includes('searchStream') ? J(200, [{ results: [{ a: 1 }] }, { results: [{ a: 2 }] }, { results: [{ a: 3 }] }]) : J(200, { results: [] })));
  assert.equal((await g.adsQuery('SELECT campaign.id FROM campaign')).length, 3);
  let s = status();
  assert.deepEqual([s.requests, s.estimatedOps, s.calls], [1, 1, 1]);
  await g.addCampaignNegatives(Array.from({ length: 50 }, (_, i) => ({ campaign_id: '9', text: 'kw' + i, match_type: 'PHRASE' })));
  s = status();
  assert.equal(s.estimatedOps, 51);
  assert.equal(s.byPurpose.find((x) => x.bucket === 'P1').ops, 50, 'lệnh ghi do người dùng = P1');
  await g.mutateAccountIpBlocks({ add: ['1.2.3.4', '5.6.7.8'] });
  assert.equal(status().byPurpose.find((x) => x.bucket === 'P0').ops, 2, 'chặn IP = P0');
  await g.uploadClickConversions(Array.from({ length: 200 }, (_, i) => ({ id: i, gclid: 'G' + i, created_at: Date.now() - 3600_000, value: 0 })));
  s = status();
  assert.equal(calls.filter((c) => c.url.includes('uploadClickConversions')).length, 1);
  assert.equal(s.byPurpose.find((x) => x.bucket === 'P0').ops, 3, '200 chuyển đổi = 1 operation');
  assert.equal(s.requests, 4);
  assert.equal(s.outcomes.ok, 4);
});

test('T08 — thử lại cũng tính; lỗi Google không làm giảm số; mất mạng sau khi có thể đã gửi → tính bảo thủ; bị chặn cục bộ không tính đã dùng', async () => {
  let n = 0;
  mock(() => (n++ === 0 ? J(429, { error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Too many requests' } }) : J(200, [{ results: [] }])));
  await g.adsQuery('SELECT campaign.id FROM campaign');
  let s = status();
  assert.deepEqual([s.requests, s.estimatedOps, s.retries], [2, 2, 1]);
  mock(() => J(400, { error: { code: 400, message: 'bad', details: [{ '@type': 'type.googleapis.com/google.ads.googleads.v21.errors.GoogleAdsFailure', errors: [{ errorCode: { queryError: 'BAD_FIELD' }, message: 'x' }] }] } }));
  await assert.rejects(g.adsQuery('SELECT bad FROM campaign'));
  s = status();
  assert.equal(s.estimatedOps, 3); assert.equal(s.outcomes.failed, 2, '429 + 400');
  globalThis.fetch = async (url) => { if (String(url).includes('oauth2')) return J(200, { access_token: 't', expires_in: 3600 }); throw new TypeError('fetch failed'); };
  await assert.rejects(g.uploadClickConversions([{ id: 1, gclid: 'G', created_at: Date.now(), value: 0 }]), (e) => e.code === 'NETWORK');
  s = status();
  assert.equal(s.estimatedOps, 4, 'lệnh ghi mất mạng: vẫn ghi nợ'); assert.equal(s.outcomes.unknown, 1);
  g.adsGovernor().recordBlock({ tokenKey: g.adsQuotaKey(), untilMs: Date.now() + 3600_000, reasonCode: 'DAILY_QUOTA', daily: true });
  calls = [];
  await assert.rejects(g.adsQuery('SELECT campaign.id FROM campaign'), (e) => e.code === 'ADS_QUOTA' && e.retryAtIso && e.scope === 'token');
  s = status();
  assert.equal(calls.length, 0); assert.equal(s.estimatedOps, 4, 'bị chặn cục bộ không tính'); assert.equal(s.blockedCalls, 1);
  assert.equal(s.kind, 'daily_quota');
  calls = [];
  g.adsQuotaStatus(); g.adsQuotaStatus({ admin: true });
  assert.equal(calls.length, 0, 'xem trạng thái hạn mức không gọi Google');
});

test('T05 — lệnh A đang chờ thử lại ngắn, lệnh B ghi ngắt dài → A thức dậy không gọi thêm lệnh nào', async () => {
  // A và B cùng đang chạy; A về trước với 429 ngắn (1 giây) rồi ngủ chờ; B về sau với ngắt dài 2703 giây
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  mock(async (c) => {
    if (c.body?.query?.includes('FROM campaign')) { await wait(30); return J(429, { error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Too many requests. Retry in 1 seconds.' } }); }
    await wait(200);
    return J(429, { error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Too many requests. Retry in 2703 seconds.' } });
  });
  const A = g.adsQuery('SELECT campaign.id FROM campaign');
  await assert.rejects(g.adsQuery('SELECT ad_group.id FROM ad_group'), (e) => e.code === 'ADS_QUOTA');
  await assert.rejects(A, (e) => e.code === 'ADS_QUOTA');
  assert.equal(calls.filter((c) => c.body?.query?.includes('FROM campaign')).length, 1, 'A chỉ gửi đúng 1 lần');
  assert.equal(calls.length, 2);
});

test('T06 — dò phiên bản: tối đa 3 bản, lần lượt, qua cổng & đếm; 429 / 401 / 5xx không phải thành công; đang bị ngắt thì không dò', async () => {
  mock((c) => new Response('<html>404</html>', { status: 404 }));
  config.ads.apiVersion = 'v22';
  await assert.rejects(g.adsQuery('SELECT campaign.id FROM campaign'), (e) => e.code === 'ADS_VERSION');
  const probes = calls.filter((c) => c.url.includes('listAccessibleCustomers'));
  assert.equal(probes.length, 3, 'tối đa 3 bản ứng viên');
  assert.deepEqual(probes.map((c) => /\/(v\d+)\//.exec(c.url)[1]), ['v26', 'v23', 'v24']);
  assert.equal(status().byKind.find((k) => k.kind === 'version_probe').requests, 3, 'lệnh dò được tính');
  assert.equal(config.ads.apiVersion, 'v22', 'không đổi cấu hình khi không dò được');
  // Dò lại ngay → không dò (1 lần / 10 phút, dùng chung mọi tiến trình)
  calls = [];
  assert.equal(await g.detectAdsVersion(), null);
  assert.equal(calls.length, 0);
  for (const code of [429, 401, 503]) {
    g._resetAdsQuota(); calls = [];
    mock((c) => (c.url.includes('listAccessibleCustomers') ? J(code, { error: { code, status: code === 429 ? 'RESOURCE_EXHAUSTED' : 'X', message: code === 429 ? 'Retry in 3 seconds' : 'x' } }) : new Response('nf', { status: 404 })));
    assert.equal(await g.detectAdsVersion(), null, `${code} không phải phiên bản dùng được`);
    assert.equal(calls.length, 1, `${code}: dừng ngay, không thử bản khác`);
    assert.equal(config.ads.apiVersion, 'v22');
  }
  g._resetAdsQuota(); calls = [];
  g.adsGovernor().recordBlock({ tokenKey: g.adsQuotaKey(), untilMs: Date.now() + 60_000, reasonCode: 'LONG_RETRY', needsProbe: true });
  assert.equal(await g.detectAdsVersion(), null);
  assert.equal(calls.length, 0, 'đang bị ngắt → không dò');
});

test('T12 — 50 lệnh đọc giống hệt cùng lúc → 1 lệnh tới Google; khác CID / truy vấn / token → riêng; lỗi không lưu; dữ liệu có GCLID không gom', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  mock(async () => { await gate; return J(200, [{ results: [{ campaign: { id: '1' } }] }]); });
  const ps = Array.from({ length: 50 }, () => g.adsQuery('SELECT campaign.id FROM campaign'));
  await new Promise((r) => setTimeout(r, 30));
  release();
  const rs = await Promise.all(ps);
  assert.equal(calls.length, 1);
  assert.ok(rs.every((r) => r.length === 1));
  rs[0][0].campaign.id = 'đã sửa';
  assert.equal(rs[1][0].campaign.id, '1', 'mỗi người nhận bản sao riêng');
  const s = status();
  assert.equal(s.cacheHits, 49); assert.ok(s.cacheHitRatio > 0.9);
  calls = [];
  await Promise.all([g.adsQuery('SELECT campaign.id FROM campaign', { customerId: '111', loginCustomerId: '' }), g.adsQuery('SELECT campaign.id FROM campaign', { customerId: '222', loginCustomerId: '' }),
    g.adsQuery('SELECT campaign.name FROM campaign'), g.adsQuery('SELECT campaign.id FROM campaign', { customerId: '111', loginCustomerId: '999' })]);
  assert.equal(calls.length, 4, 'khác CID / login CID / truy vấn → không gom');
  calls = [];
  await g.adsQuery('SELECT campaign.id FROM campaign');
  assert.equal(calls.length, 1, 'xong rồi thì không giữ đệm — lần sau lấy mới');
  // Lỗi không được giữ
  let n = 0;
  mock(() => (n++ === 0 ? J(400, { error: { code: 400, message: 'bad' } }) : J(200, [{ results: [] }])));
  calls = [];
  const two = await Promise.allSettled([g.adsQuery('SELECT x FROM campaign'), g.adsQuery('SELECT x FROM campaign')]);
  assert.deepEqual(two.map((x) => x.status), ['rejected', 'rejected']);
  assert.deepEqual(await g.adsQuery('SELECT x FROM campaign'), []);
  // click_view (GCLID) không gom
  mock(() => J(200, [{ results: [] }]));
  calls = [];
  await Promise.all([g.adsQuery('SELECT click_view.gclid FROM click_view'), g.adsQuery('SELECT click_view.gclid FROM click_view')]);
  assert.equal(calls.length, 2);
  // Token khác → không gom
  calls = [];
  const a = g.adsQuery('SELECT campaign.id FROM campaign');
  config.ads.developerToken = 'DEV2';
  const b = g.adsQuery('SELECT campaign.id FROM campaign');
  await Promise.all([a, b]);
  assert.equal(calls.length, 2);
});

test('T11 — lỗi hạn mức / mạng ở truy vấn phụ KHÔNG biến thành rỗng: hoá đơn, Display, dữ liệu sâu không đánh dấu đã đồng bộ', async () => {
  g.adsGovernor().recordBlock({ tokenKey: g.adsQuotaKey(), untilMs: Date.now() + 3600_000, reasonCode: 'LONG_RETRY', needsProbe: true });
  mock(() => J(200, [{ results: [] }]));
  await assert.rejects(g.fetchInvoiceCredits(3), (e) => e.code === 'ADS_QUOTA', 'trước đây trả null = "không có hoá đơn" rồi đánh dấu đã đồng bộ');
  await assert.rejects(g.fetchDisplayTargets('2026-12-01', '2026-12-10'), (e) => e.code === 'ADS_QUOTA');
  await assert.rejects(g.fetchLocationLink(), (e) => e.code === 'ADS_QUOTA');
  const db = openDb(':memory:');
  assert.equal(deepDue(db), true);
  await assert.rejects(syncDeep(db, g, '2026-12-01', '2026-12-10'), (e) => e.code === 'ADS_QUOTA');
  assert.equal(deepDue(db), true, 'không đánh dấu đã đồng bộ → lần sau làm lại');
  assert.equal(calls.length, 0);
  // Lỗi "phụ" thật (cột không có ở tài khoản) vẫn được bỏ qua như cũ
  g._resetAdsQuota(); calls = [];
  mock((c) => (c.body?.query?.includes('billing_setup') ? J(400, { error: { code: 400, message: 'not invoice' } }) : J(200, [{ results: [] }])));
  assert.equal(await g.fetchInvoiceCredits(3), null);
});

test('T10/T11 — đồng bộ khi Google Ads đang bị ngắt: 0 lệnh tới Google Ads, chuyển đổi chờ vẫn chờ (không gửi, không lỗi vĩnh viễn), GA4 vẫn chạy, nhật ký "Tạm hoãn"', async () => {
  const db = openDb(':memory:');
  config.ga4PropertyId = '123';
  const id = Number(db.prepare("INSERT INTO conversions (session_id, name, gclid, created_at, uploaded_to_ads, suspicious) VALUES ('s', 'form', 'GCLID-1', ?, 0, 0)").run(Date.now() - 86400_000).lastInsertRowid);
  g.adsGovernor().recordBlock({ tokenKey: g.adsQuotaKey(), untilMs: Date.now() + 3 * 3600_000, reasonCode: 'DAILY_QUOTA', daily: true });
  mock((c) => J(200, c.ads ? [{ results: [] }] : { rows: [] }));
  const log = console.log; console.log = () => {};
  try { await runSync(db); } finally { console.log = log; config.ga4PropertyId = ''; }
  assert.equal(calls.filter((c) => c.ads).length, 0, 'không lệnh nào tới Google Ads');
  assert.ok(calls.some((c) => c.url.includes('analyticsdata')), 'GA4 vẫn đồng bộ');
  assert.deepEqual({ ...db.prepare('SELECT uploaded_to_ads u, upload_error e FROM conversions WHERE id = ?').get(id) }, { u: 0, e: null });
  const logs = db.prepare('SELECT source, ok, message FROM sync_log').all();
  assert.match(logs.find((l) => l.source === 'google_ads').message, /^Tạm hoãn: Google Ads API đã hết hạn mức operation trong 24 giờ gần nhất/);
  assert.ok(logs.filter((l) => /Tạm hoãn/.test(l.message)).length >= 5);
  assert.ok(logs.filter((l) => /Tạm hoãn/.test(l.message)).every((l) => l.ok === 2), 'tạm hoãn ghi ok = 2 (không phải lỗi, không phải thành công)');
  assert.equal(logs.find((l) => l.source === 'ga4').ok, 1);
  assert.ok(!logs.some((l) => l.source === 'offline_conversions' && l.ok === 1));
});

test('T14 — chỉ đường google.js gọi Google Ads (không fetch thô), trang hạn mức = quyền Hệ thống, lỗi cổng không lộ nội dung thô', () => {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const files = [];
  const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { if (!['node_modules', 'data'].includes(f.name)) walk(p); } else if (/\.(m?js)$/.test(f.name)) files.push(p); } };
  for (const d of ['src', 'scripts', 'public']) walk(path.join(root, d));
  const hits = files.filter((f) => fs.readFileSync(f, 'utf8').includes('googleads.googleapis.com')).map((f) => path.relative(root, f));
  // scripts/quota-workload.mjs chỉ GIẢ LẬP fetch để đếm (không gửi gì ra mạng)
  assert.deepEqual(hits.filter((f) => f !== 'scripts/quota-workload.mjs'), ['src/google.js'], 'chỉ google.js biết địa chỉ Google Ads API');
  assert.ok(!/[^.\w]fetch\(/.test(fs.readFileSync(path.join(root, 'scripts/quota-workload.mjs'), 'utf8').replace(/globalThis\.fetch = async/g, '')), 'script đo không tự gọi mạng');
  const src = fs.readFileSync(path.join(root, 'src/google.js'), 'utf8');
  assert.ok(!/[^.\w]fetch\(\s*`https:\/\/googleads/.test(src), 'không fetch thô tới Google Ads');
  assert.equal((src.match(/netFetch\(url, \{ method: m0, headers: \{ authorization: `Bearer \$\{bearer\}`/g) || []).length, 1, 'đúng 1 chỗ gửi lệnh Google Ads (sau cổng)');
  assert.equal(permFor('GET', '/api/ads-quota'), 'system');
  assert.equal(permFor('POST', '/api/ads-quota/baseline'), 'system');
  for (const r of ['manager', 'ads', 'viewer', 'sale', 'subscriber', 'superadmin', 'chairman']) assert.equal(can({ role: r }, 'system'), false, r);
  assert.equal(can({ role: 'owner' }, 'system'), true);
  const e = g.gateError({ code: 'ADS_QUOTA', reasonCode: 'LONG_RETRY', scope: 'cid:123', retryAt: Date.parse('2026-12-16T10:00:00Z'), reason: 'gclid=ABC <x>' });
  assert.match(e.message, /tài khoản 123/); assert.match(e.message, /17:00 \(giờ VN\)/);
  assert.ok(!e.message.includes('gclid'));
  assert.equal(e.retryAtIso, '2026-12-16T10:00:00.000Z');
  assert.equal(Q.gateHttpStatus('ADS_QUOTA'), 429); assert.equal(Q.gateHttpStatus('ADS_QUOTA_STORE_UNAVAILABLE'), 503);
  assert.match(g.gateError({ code: 'ADS_QUOTA_BUDGET', reasonCode: 'GLOBAL_CAP', scope: 'global', retryAt: Date.now() + 1000 }).message, /không phải Google/);
});

test('T14 — /api/ads-quota: cần đăng nhập, không lưu đệm, trả số do MMS ghi nhận; /api/me chỉ báo tối thiểu', async () => {
  const { createServer } = await import('../src/server.js');
  mock(() => J(200, [{ results: [] }]));
  const server = createServer(openDb(':memory:'), { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const req = async (p, { method = 'GET', body } = {}) => {
    const r = await realFetch(base + p, { method, redirect: 'manual', headers: { ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { r, j: r.headers.get('content-type')?.includes('json') ? await r.json() : null, sc: r.headers.get('set-cookie') };
  };
  try {
    const no = await req('/api/ads-quota');
    assert.ok([302, 401, 403].includes(no.r.status));
    const noPage = await req('/ads-quota');
    assert.equal(noPage.r.status, 302); assert.match(noPage.r.headers.get('location'), /login\?next=\/ads-quota/);
    assert.equal((await req('/api/ads-quota/accounts')).r.status, 401);
    const ok = await req('/api/auth/login', { method: 'POST', body: { user: 'admin', password: 'matkhau-manh-123' } });
    cookie = ok.sc.split(';')[0];
    calls = [];
    const q = await req('/api/ads-quota');
    assert.equal(q.r.status, 200);
    assert.equal(q.r.headers.get('cache-control'), 'no-store');
    for (const k of ['blocked', 'until', 'untilVn', 'day', 'calls', 'top', 'blockedCalls', 'cap', 'usedOps', 'remainingOps', 'source', 'buckets', 'byPurpose', 'history']) assert.ok(k in q.j, k);
    assert.equal(q.j.source, 'mms_ledger');
    // Trang theo dõi hạn mức + tên tài khoản (không gọi Google)
    const page = await realFetch(base + '/ads-quota', { headers: { cookie } });
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /<title>Hạn mức Google Ads API/); assert.match(html, /\/api\/ads-quota/); assert.match(html, /nav\.js/);
    const names = await req('/api/ads-quota/accounts');
    assert.equal(names.r.status, 200); assert.equal(typeof names.j.names, 'object');
    assert.equal((await req('/api/me')).j.pages['/ads-quota'], true, 'menu: chủ agency thấy trang');
    assert.equal(calls.length, 0, 'không gọi Google');
    g.adsGovernor().recordBlock({ tokenKey: g.adsQuotaKey(), untilMs: Date.now() + 600_000, reasonCode: 'LONG_RETRY', reason: 'secret detail', needsProbe: true });
    const me = await req('/api/me');
    assert.deepEqual(Object.keys(me.j.adsQuota).sort(), ['blocked', 'kind', 'retryAt', 'retryAtVn', 'untilVn']);
    assert.ok(!JSON.stringify(me.j).includes('secret detail'), '/api/me không lộ lý do thô');
  } finally { server.close(); }
});

test('T13 — cùng 1 ngày giả lập 24 giờ (10 CID + 1 CID dùng chung): nhịp đồng bộ mới giảm ≥ 30% lệnh Google Ads so với chạy mọi phần mỗi giờ; phần quan trọng vẫn mỗi giờ', async () => {
  const { spawnSync } = await import('node:child_process');
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'quota-workload.mjs');
  const runW = (extra) => {
    const env = { ...process.env, ...extra }; delete env.NODE_TEST_CONTEXT;
    // Không giới hạn hạn mức, 24 giờ: chỉ đo tác dụng của nhịp đồng bộ (đo với hạn mức thật: test/quota-hotfix "H9" và docs)
    const r = spawnSync(process.execPath, ['--no-warnings', script, path.join(path.dirname(script), '..'), 'normal', 'none', '24'], { env, encoding: 'utf8', timeout: 240_000 });
    return JSON.parse(r.stdout.trim().split('\n').pop());
  };
  const before = runW({ SYNC_CADENCE: 'off' }), afterR = runW({});
  assert.ok(afterR.adsHttpRequests <= before.adsHttpRequests * 0.7, `${afterR.adsHttpRequests} / ${before.adsHttpRequests}`);
  // Số liệu chiến dịch theo ngày (FROM campaign — bước google_ads) & click hôm nay vẫn đủ 24 lượt × 11 dự án
  assert.ok(afterR.byKind.click_view >= 24 * 11, 'click → từ khóa hôm nay mỗi giờ');
  assert.ok(afterR.byKind.campaign >= 24 * 11);
});
