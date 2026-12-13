// Giai đoạn 5: kiểm kê tài sản số + công cụ MCP cấp tập đoàn
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');

const DAY = 86400_000;
const vnDate = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
let server, base, owner, boss, A, B;
const call = (cookie, p, body) => fetch(base + p, { method: body === undefined ? 'GET' : 'POST', redirect: 'manual', headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const json = async (cookie, p, body) => { const r = await call(cookie, p, body); return { ...(await r.json().catch(() => ({}))), code: r.status }; };
const login = async (user, password) => (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user, password }) })).headers.get('set-cookie')?.split(';')[0];

before(async () => {
  server = createServer(openDb(':memory:'), { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  owner = await login('admin', 'matkhau-test-1');
  const mk = async (name, website) => { const c = await json(owner, '/api/clients', { name, website }); return server.clients.all().find((x) => x.row.id === c.id); };
  A = await mk('MMS Land', 'mmsland.vn'); B = await mk('MMS Edu', 'https://www.mmsedu.vn/');
  A.ws.settings.set({ 'fb.adAccount': '1234567890' });
  await json(owner, '/api/users', { name: 'Chủ tịch', username: 'chutich', role: 'chairman', password: 'matkhau-ct-123', mustChange: false });
  const ex = await json(owner, '/api/users', { name: 'Nam Nghỉ', username: 'namnghi', role: 'ads', clients: 'all', password: 'matkhau-nam-123', mustChange: false });
  assert.ok(ex.user, JSON.stringify(ex));
  await json(owner, `/api/users/${ex.user.id}`, { active: false });
  boss = await login('chutich', 'matkhau-ct-123');
});
after(() => server.close());

test('tự tìm tài sản từ các website, đèn theo chủ sở hữu / người đã nghỉ / hết hạn', async () => {
  let o = await json(boss, '/api/assets');
  assert.equal(o.code, 200); assert.equal(o.canEdit, false, 'Chủ tịch xem, không sửa');
  const idents = o.items.map((x) => x.type + ':' + x.ident);
  assert.ok(idents.includes('domain:mmsland.vn') && idents.includes('domain:mmsedu.vn'), 'tên miền từ website');
  assert.ok(idents.includes('meta_ads:1234567890'), 'tài khoản Meta đã kết nối');
  assert.ok(o.items.every((x) => x.auto && x.light === 'amber'), 'tự tìm: chưa xác nhận chủ sở hữu → vàng');
  assert.equal((await json(boss, '/api/assets', { type: 'fanpage', ident: 'x' })).code, 403);

  const soon = vnDate(Date.now() + 20 * DAY);
  o = await json(owner, '/api/assets', { type: 'fanpage', name: 'Fanpage MMS Land', ident: 'facebook.com/mmsland', clientId: A.row.id, owned: '0', owner: 'Agency cũ', admins: 'Lan\nNam Nghỉ', reviewed: true });
  const fp = o.items.find((x) => x.ident === 'facebook.com/mmsland');
  assert.equal(fp.light, 'red');
  assert.ok(fp.risks.some((r) => r.code === 'not_owned') && fp.risks.some((r) => r.code === 'leaver' && /Nam Nghỉ/.test(r.text)));
  assert.equal(o.summary.leaverAccess, 1); assert.equal(o.summary.notOwned, 1);
  const dom = o.items.find((x) => x.ident === 'mmsland.vn');
  o = await json(owner, '/api/assets', { id: dom.id, type: 'domain', name: dom.name, ident: dom.ident, owned: '1', admins: 'Lan\nHùng', expires: soon, reviewed: true });
  assert.ok(o.items.find((x) => x.id === dom.id).risks.some((r) => r.code === 'expiring' && r.level === 'red'));
  // Người ngoài app đã nghỉ
  o = await json(owner, '/api/assets/leavers', { leavers: 'Hùng' });
  assert.ok(o.items.find((x) => x.id === dom.id).risks.some((r) => r.code === 'leaver'));
  assert.equal((await json(owner, '/api/assets', { type: 'fanpage', ident: 'facebook.com/mmsland' })).code, 400, 'trùng');
  // Phòng điều hành: rủi ro tài sản lên "Cần quyết hôm nay"
  const c = await json(boss, '/api/chairman');
  assert.ok(c.decisions.some((d) => d.unit === 'Tài sản số' && d.href === '/assets'));
});

test('MCP dự án gốc có công cụ cấp tập đoàn; khoá của từng khách thì không', async () => {
  const day0 = vnDate(Date.now() - DAY);
  A.ws.db.prepare('INSERT INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(day0, '1', 'Search', 'SEARCH', 'ENABLED', 1000, 40, 1_000_000, 1, 0, 0, 0);
  A.ws.db.prepare('INSERT OR REPLACE INTO channel_daily VALUES (?,?,?,?,?,?,?,?)').run(vnDate(Date.now()), 'facebook_ads', 'FB', 300_000, 0, 0, 0, 'api');
  const key = (await json(owner, '/api/open/enable', {})).mcpUrl.split('/').pop();
  const mcp = async (p, body) => (await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) })).json();
  const list = await mcp('/mcp/' + key, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.ok(['group_overview', 'group_approvals', 'group_assets'].every((n) => list.result.tools.some((t) => t.name === n)));
  const g = await mcp('/mcp/' + key, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'group_overview', arguments: {} } });
  const out = g.result.structuredContent;
  assert.equal(g.result.isError, false);
  assert.ok(out.units.length >= 2);
  assert.ok(out.budget_shift_suggestions && Array.isArray(out.budget_shift_suggestions.moves), 'có mục gợi ý chuyển ngân sách giữa đơn vị');
  const land = out.units.find((u) => u.name === 'MMS Land');
  assert.equal(land.month.spend_by_channel.facebook_ads, 300_000);
  assert.ok(land.month.spend_all_channels >= 300_000);
  const one = await mcp('/mcp/' + key, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'group_overview', arguments: { unit: 'edu' } } });
  assert.deepEqual(one.result.structuredContent.units.map((u) => u.name), ['MMS Edu']);
  const as = await mcp('/mcp/' + key, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'group_assets', arguments: {} } });
  assert.ok(as.result.structuredContent.items.some((x) => x.name === 'Fanpage MMS Land'));
  // Khoá MCP của 1 khách: không thấy số cả tập đoàn
  const ck = (await json(owner, A.ws.prefix + '/api/open/enable', {})).mcpUrl.split('/').pop();
  const cl = await mcp(A.ws.prefix + '/mcp/' + ck, { jsonrpc: '2.0', id: 5, method: 'tools/list' });
  assert.ok(cl.result.tools.length > 5 && !cl.result.tools.some((t) => t.name.startsWith('group_')));
});
