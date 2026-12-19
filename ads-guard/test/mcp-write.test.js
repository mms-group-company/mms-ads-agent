// MCP có quyền sửa: đường dẫn khoá sửa riêng, xem trước → người dùng đồng ý → áp dụng → hoàn tác; thay đổi lớn vào Đề xuất chờ duyệt
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');

let server, base, db, root, cookie = '';
const req = async (path, { method = 'GET', body } = {}) => {
  const r = await fetch(base + path, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch { j = null; }
  return { r, j, t };
};
let n = 0;
const rpc = async (url, method, params) => {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }) });
  return { status: r.status, j: r.status === 200 ? await r.json() : null };
};
const call = async (url, name, args = {}) => {
  const { status, j } = await rpc(url, 'tools/call', { name, arguments: args });
  assert.equal(status, 200);
  if (j.error) return { rpcError: j.error };
  return j.result.structuredContent ?? { text: j.result.content[0].text, isError: j.result.isError };
};
const vn = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
let readUrl, writeUrl;

before(async () => {
  db = openDb(':memory:');
  server = createServer(db, { sync: async () => {} });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  root = server.root;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
  const now = Date.now(), ins = db.prepare('INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, status, impressions, clicks, cost, conversions, conv_value, invalid_clicks, budget) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  for (let i = 0; i < 7; i++) {
    ins.run(vn(now - i * 86400_000), '101', 'Search Dịch vụ', 'SEARCH', 'ENABLED', 1000, 100, 1_000_000, 5, 0, 0, 1_000_000);
    ins.run(vn(now - i * 86400_000), '102', 'Thương hiệu MMS', 'SEARCH', 'ENABLED', 500, 50, 200_000, 4, 0, 0, 300_000);
  }
  db.prepare('INSERT INTO search_terms_daily (date, term, campaign_id, campaign_name, ad_group_id, ad_group_name, impressions, clicks, cost, conversions) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(vn(now), 'mien phi', '101', 'Search Dịch vụ', 'g', 'G', 50, 12, 240_000, 0);
  db.prepare("INSERT INTO ip_flags (ip, score, reasons, ad_clicks, sessions, first_seen, last_seen, status, kind) VALUES ('113.22.33.44', 92, '[\"Click rồi thoát < 3 giây\"]', 5, 5, ?, ?, 'pending', 'ip')").run(now, now);
  const s = (await req('/api/open/enable', { method: 'POST', body: {} })).j;
  readUrl = s.mcpUrl;
});
after(() => server.close());

test('Khoá dữ liệu (chỉ xem) không có công cụ sửa; bật quyền sửa → đường dẫn riêng có thêm 5 công cụ', async () => {
  let s = (await req('/api/open')).j;
  assert.equal(s.write.on, false); assert.equal(s.write.available, true); assert.equal(s.write.mcpUrl, '');
  let l = (await rpc(readUrl, 'tools/list')).j.result.tools.map((t) => t.name);
  assert.ok(!l.includes('apply_fix') && !l.includes('preview_fix'));
  assert.equal((await call(readUrl, 'apply_fix', { key: 'waste', ids: ['x'], user_confirmed: true })).rpcError.code, -32602);

  s = (await req('/api/open/write/enable', { method: 'POST', body: {} })).j;
  writeUrl = s.write.mcpUrl;
  assert.ok(writeUrl && writeUrl !== s.mcpUrl);
  const tools = (await rpc(writeUrl, 'tools/list')).j.result.tools;
  for (const name of ['list_fixes', 'preview_fix', 'apply_fix', 'undo_fix', 'fix_history', 'overview']) assert.ok(tools.some((t) => t.name === name), name);
  assert.equal(tools.find((t) => t.name === 'apply_fix').annotations.destructiveHint, true);
  assert.equal(tools.find((t) => t.name === 'overview').annotations.readOnlyHint, true);
  const init = (await rpc(writeUrl, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } })).j.result;
  assert.match(init.instructions, /preview_fix.*apply_fix/);
  // khoá sửa không dùng được cho CSV Google Sheets
  const wk = writeUrl.split('/').pop();
  assert.equal((await fetch(`${base}/x/${wk}/daily.csv`)).status, 403);
  const { permFor } = await import('../src/roles.js');
  assert.equal(permFor('POST', '/api/open/write/enable'), 'settings');
});

test('Chế độ tuân thủ (mặc định): apply_fix / undo_fix qua MCP chỉ tạo yêu cầu; người thật duyệt mới thực hiện', async () => {
  assert.equal((await req('/api/open')).j.write.direct, false, 'mặc định không cho AI sửa trực tiếp');
  const init = await rpc(writeUrl, 'initialize', {});
  assert.match(init.j.result.instructions, /chỉ gửi YÊU CẦU/);
  const params = { campaign: 'search dịch vụ', terms: ['khoá học online'], match_type: 'PHRASE' };
  const P = await call(writeUrl, 'preview_fix', { key: 'negatives', params });
  const A = await call(writeUrl, 'apply_fix', { key: 'negatives', params, ids: [P.items[0].id], user_confirmed: true });
  assert.equal(A.pending, true); assert.equal(A.applied, 0); assert.match(A.message, /Chưa đổi gì trên Google Ads/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM neg_queue').get().n, 0, 'chưa có thay đổi nào');
  const { permFor } = await import('../src/roles.js');
  assert.equal(permFor('POST', '/api/open/requests/1'), 'ads.edit'); assert.equal(permFor('GET', '/api/open/requests'), 'optimize.view');
  const R = (await req('/api/open/requests')).j;
  assert.equal(R.items.length, 1); assert.match(R.items[0].summary, /khoá học online/);
  const t = (await req('/api/today')).j;
  assert.ok(JSON.stringify(t).includes('yêu cầu sửa Google Ads từ trợ lý AI'));
  const D = (await req(`/api/open/requests/${A.request_id}`, { method: 'POST', body: { action: 'approve' } })).j;
  assert.equal(D.ok, true);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM neg_queue WHERE status = 'approved' AND text = 'khoá học online'").get().n, 1);
  assert.equal((await req(`/api/open/requests/${A.request_id}`, { method: 'POST', body: { action: 'approve' } })).j.ok, false, 'không chạy 2 lần');
  const H = await call(writeUrl, 'fix_history', {});
  assert.match(H.rows[0].by, /duyệt yêu cầu của Trợ lý AI/);
  // Hoàn tác qua MCP cũng chỉ là yêu cầu
  const U = await call(writeUrl, 'undo_fix', { fix_id: D.fix_id });
  assert.equal(U.pending, true);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM neg_queue WHERE status = 'approved' AND text = 'khoá học online'").get().n, 1);
  const rj = (await req(`/api/open/requests/${U.request_id}`, { method: 'POST', body: { action: 'reject' } })).j;
  assert.equal(rj.status, 'rejected');
  // Bản tự cài: bật sửa trực tiếp cho các test bên dưới
  await req('/api/open/write/mode', { method: 'POST', body: { direct: true } });
  db.prepare("DELETE FROM neg_queue").run();
});

test('list_fixes: việc Ads Guard tìm ra + việc theo yêu cầu kèm tham số', async () => {
  const L = await call(writeUrl, 'list_fixes');
  assert.ok(L.found_by_ads_guard.some((x) => x.key === 'ip_flags' && x.items === 1));
  assert.deepEqual(L.on_request.map((x) => x.key).sort(), ['campaign_budget', 'campaign_status', 'negatives']);
  assert.ok(L.on_request.every((x) => x.params && x.label));
});

test('Phủ định theo yêu cầu: xem trước → thiếu đồng ý bị chặn → áp dụng → nhật ký → hoàn tác', async () => {
  const params = { campaign: 'search dịch vụ', terms: ['Miễn phí', 'mien phi', 'gọi 0912345678', 'tự học'], match_type: 'PHRASE' };
  const P = await call(writeUrl, 'preview_fix', { key: 'negatives', params });
  assert.deepEqual(P.items.map((x) => x.text), ['miễn phí', 'mien phi', 'tự học'], 'bỏ cụm có SĐT, giữ nguyên dấu');
  assert.match(P.items[1].detail, /phủ định cụm từ · 30 ngày: 12 click/);
  assert.ok(P.items.every((x) => /^[\w-]{12}$/.test(x.id)));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM neg_queue').get().n, 0, 'xem trước không đổi gì');

  const no = await call(writeUrl, 'apply_fix', { key: 'negatives', params, ids: [P.items[1].id] });
  assert.match(no.error, /người dùng đồng ý/);
  const fake = await call(writeUrl, 'apply_fix', { key: 'negatives', params, ids: ['bia-dat-ra-1'], user_confirmed: true });
  assert.match(fake.error, /không còn trong bản xem trước/);

  const A = await call(writeUrl, 'apply_fix', { key: 'negatives', params, ids: [P.items[1].id, P.items[2].id], user_confirmed: true });
  assert.equal(A.ok, true); assert.equal(A.applied, 2); assert.equal(A.can_undo, true);
  assert.deepEqual(db.prepare("SELECT campaign_id, text, match_type, status FROM neg_queue ORDER BY text").all().map((x) => ({ ...x })),
    [{ campaign_id: '101', text: 'mien phi', match_type: 'PHRASE', status: 'approved' }, { campaign_id: '101', text: 'tự học', match_type: 'PHRASE', status: 'approved' }]);
  const H = await call(writeUrl, 'fix_history', {});
  assert.equal(H.rows[0].fix_id, A.fix_id); assert.equal(H.rows[0].by, 'Trợ lý AI (MCP)'); assert.equal(H.rows[0].can_undo, true);

  const U = await call(writeUrl, 'undo_fix', { fix_id: A.fix_id });
  assert.equal(U.ok, true);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM neg_queue WHERE status = 'approved'").get().n, 0);
  assert.match((await call(writeUrl, 'undo_fix', { fix_id: A.fix_id })).text, /đã được hoàn tác/);
});

test('Chặn IP click ảo: IP bị che trong bản xem trước, áp dụng bằng mã băm', async () => {
  const P = await call(writeUrl, 'preview_fix', { key: 'ip_flags' });
  assert.equal(P.items[0].text, '113.22.33.x');
  assert.ok(!JSON.stringify(P).includes('113.22.33.44'));
  const A = await call(writeUrl, 'apply_fix', { key: 'ip_flags', ids: [P.items[0].id], user_confirmed: true });
  assert.equal(A.ok, true); assert.ok(!JSON.stringify(A).includes('113.22.33.44'));
  assert.equal(db.prepare("SELECT status FROM ip_flags WHERE ip = '113.22.33.44'").get().status, 'approved');
  const H = await call(writeUrl, 'fix_history', { limit: 1 });
  assert.equal(H.rows[0].changes[0].text, '113.22.33.x');
});

test('Tạm dừng / ngân sách: lệnh vào hàng đợi, hoàn tác đảo lại; tăng quá 3 lần bị từ chối; chiến dịch bảo vệ → Đề xuất chờ duyệt', async () => {
  const P = await call(writeUrl, 'preview_fix', { key: 'campaign_status', params: { campaigns: ['101', 'Không có'], status: 'PAUSED' } });
  assert.equal(P.items.length, 1); assert.match(P.items[0].text, /Search Dịch vụ: Đang chạy → Tạm dừng/); assert.match(P.intro, /Không tìm thấy chiến dịch: Không có/);
  const A = await call(writeUrl, 'apply_fix', { key: 'campaign_status', params: { campaigns: ['101', 'Không có'], status: 'PAUSED' }, ids: [P.items[0].id], user_confirmed: true });
  assert.equal(A.ok, true);
  assert.deepEqual({ ...db.prepare("SELECT kind, campaign_id, status FROM rule_actions WHERE rule = 'mcp'").get() }, { kind: 'pause', campaign_id: '101', status: 'approved' });
  await call(writeUrl, 'undo_fix', { fix_id: A.fix_id });
  assert.equal(db.prepare("SELECT kind FROM rule_actions WHERE rule = 'revert' ORDER BY id DESC").get().kind, 'enable');

  const big = await call(writeUrl, 'preview_fix', { key: 'campaign_budget', params: { campaign: '101', amount: 5_000_000 } });
  assert.equal(big.items.length, 0); assert.match(big.intro, /tối đa gấp 3/);
  const B = await call(writeUrl, 'preview_fix', { key: 'campaign_budget', params: { campaign: 'Search Dịch vụ', amount: '1.200.000' } });
  assert.match(B.items[0].text, /1\.000\.000 ₫ → 1\.200\.000 ₫\/ngày/);
  const BA = await call(writeUrl, 'apply_fix', { key: 'campaign_budget', params: { campaign: 'Search Dịch vụ', amount: '1.200.000' }, ids: [B.items[0].id], user_confirmed: true });
  assert.equal(BA.ok, true);
  assert.deepEqual(JSON.parse(db.prepare("SELECT params FROM rule_actions WHERE kind = 'budget' ORDER BY id DESC").get().params), { amount: 1_200_000, from: 1_000_000 });

  // Chiến dịch trong vùng bảo vệ + bật duyệt 2 bước → không làm ngay, vào Đề xuất chờ duyệt
  root.rules.saveConfig({ ...root.rules.config(), guard: { ...root.rules.config().guard, protect: 'Thương hiệu', twoStep: true } });
  const T = await call(writeUrl, 'preview_fix', { key: 'campaign_status', params: { campaigns: ['Thương hiệu MMS'], status: 'PAUSED' } });
  assert.match(T.items[0].detail, /Thay đổi lớn/);
  const TA = await call(writeUrl, 'apply_fix', { key: 'campaign_status', params: { campaigns: ['Thương hiệu MMS'], status: 'PAUSED' }, ids: [T.items[0].id], user_confirmed: true });
  assert.match(TA.message, /Đề xuất chờ duyệt/); assert.equal(TA.can_undo, false);
  assert.equal(db.prepare("SELECT status FROM rule_actions WHERE campaign_id = '102' AND kind = 'pause'").get().status, 'pending');
});

test('Tắt quyền sửa / tắt khoá dữ liệu → đường dẫn sửa hết hiệu lực', async () => {
  const old = writeUrl;
  let s = (await req('/api/open/write/rotate', { method: 'POST', body: {} })).j;
  assert.notEqual(s.write.mcpUrl, old);
  assert.equal((await rpc(old, 'ping')).status, 401);
  writeUrl = s.write.mcpUrl;
  s = (await req('/api/open/write/disable', { method: 'POST', body: {} })).j;
  assert.equal(s.write.on, false); assert.equal(s.on, true, 'khoá chỉ xem vẫn bật');
  assert.equal((await rpc(writeUrl, 'ping')).status, 401);
  assert.equal((await rpc(readUrl, 'ping')).status, 200);
  s = (await req('/api/open/write/enable', { method: 'POST', body: {} })).j;
  await req('/api/open/disable', { method: 'POST', body: {} });
  assert.equal((await rpc(s.write.mcpUrl, 'ping')).status, 401);
  assert.equal((await req('/api/open')).j.write.on, false);
  // trang Kết nối có khối bật quyền sửa
  assert.ok((await req('/connect')).t.includes('id="aiWrite"'));
});
