import fs from 'node:fs';
// Đợt 6 nhóm B: vì sao CPA tăng, quy tắc bằng lời, MCP, xuất Google Sheets / Looker, plugin WordPress + mẫu GTM
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');

let aiOut = null, aiReq = null;
const aiFetch = async (url, opts) => {
  aiReq = JSON.parse(opts.body);
  return new Response(JSON.stringify({ model: 'x', stop_reason: 'end_turn', usage: {}, content: [{ type: 'text', text: JSON.stringify(aiOut) }] }), { status: 200, headers: { 'content-type': 'application/json' } });
};
let server, base, db, settings, cookie = '', root;
const req = async (path, { method = 'GET', body, headers = {} } = {}) => {
  const r = await fetch(base + path, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined });
  const buf = Buffer.from(await r.arrayBuffer()), t = buf.toString(); let j = null; try { j = JSON.parse(t); } catch { j = null; }
  return { r, j, t, buf };
};
const DAY = 86400_000;
const vn = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);

before(async () => {
  db = openDb(':memory:');
  server = createServer(db, { sync: async () => {}, aiFetch });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  root = server.root; settings = root.settings;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
  // 2 kỳ × 7 ngày. Kỳ trước: 2 chiến dịch CPA 100k. Kỳ này: chiến dịch B tăng giá click + hết chuyển đổi trên điện thoại
  const now = Date.now(), ins = db.prepare('INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, status, impressions, clicks, cost, conversions, conv_value, invalid_clicks, budget) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  const dev = db.prepare('INSERT INTO ads_device_daily (date, campaign_id, campaign_name, device, impressions, clicks, cost, conversions) VALUES (?,?,?,?,?,?,?,?)');
  const term = db.prepare('INSERT INTO search_terms_daily (date, term, campaign_id, campaign_name, ad_group_id, ad_group_name, impressions, clicks, cost, conversions) VALUES (?,?,?,?,?,?,?,?,?,?)');
  // "7 ngày gần nhất" = hôm nay + 6 ngày trước (giờ VN) → kỳ này i = 0..6, kỳ trước i = 7..13
  for (let i = 0; i <= 13; i++) {
    const d = vn(now - i * DAY), cur = i <= 6;
    ins.run(d, '1', 'Search A', 'SEARCH', 'ENABLED', 1000, 100, 1_000_000, 10, 0, 1, 2e6);
    ins.run(d, '2', 'Search B', 'SEARCH', 'ENABLED', 1000, 100, cur ? 2_000_000 : 1_000_000, cur ? 5 : 10, 0, 0, 2e6);
    dev.run(d, '2', 'Search B', 'MOBILE', 500, 50, cur ? 1_500_000 : 500_000, cur ? 0 : 5);
    dev.run(d, '2', 'Search B', 'DESKTOP', 500, 50, 500_000, 5);
    term.run(d, 'giá rẻ nhất', '2', 'Search B', 'g', 'G', 100, 20, cur ? 800_000 : 100_000, 0);
    term.run(d, 'gọi 0912345678', '2', 'Search B', 'g', 'G', 5, 1, 1000, 0);
  }
  db.prepare("INSERT INTO leads (name, phone, email, source, utm_campaign, quality, status, value, created_at) VALUES ('Nguyễn A', '0912345678', 'a@x.vn', 'web', 'search-b', 'ok', 'won', 5000000, ?)").run(now - 2 * DAY);
  db.prepare("INSERT INTO ip_flags (ip, score, reasons, ad_clicks, sessions, first_seen, last_seen, status, kind) VALUES ('113.22.33.44', 90, '[\"Click quảng cáo rồi thoát < 3 giây\"]', 4, 4, ?, ?, 'pending', 'ip')").run(now - DAY, now - DAY);
});
after(() => server.close());

test('6. Vì sao CPA tăng: tách CPC / CVR; chiến dịch, thiết bị, cụm từ góp bao nhiêu (cộng lại đúng bằng mức tăng)', async () => {
  const { j } = await req('/api/kpi/why-cpa?days=7');
  assert.equal(j.prev.cpa, 100000); assert.equal(j.cur.cpa, Math.round(21e6 / 105));
  assert.equal(j.change.abs, j.cur.cpa - j.prev.cpa);
  const sum = [...j.campaigns.worse, ...j.campaigns.better].reduce((a, x) => a + x.impact, 0);
  assert.ok(Math.abs(sum - j.change.abs) <= 2, `tổng góp ${sum} = mức tăng ${j.change.abs}`);
  assert.equal(j.campaigns.worse[0].name, 'Search B'); assert.match(j.campaigns.worse[0].why, /giá click \+\d+%.*tỉ lệ chuyển đổi -50%/);
  assert.equal(j.devices.worse[0].name, 'Điện thoại'); assert.match(j.devices.worse[0].why, /Hết ra chuyển đổi/);
  assert.equal(j.terms.worse[0].name, 'giá rẻ nhất');
  const cvr = j.factors.find((f) => f.key === 'cvr'); assert.ok(cvr.share > 0 && cvr.pct < 0);
  assert.match(j.summary, /CPA tăng \d+%.*Search B/);
  // trang Chỉ số có khối này
  const p = await req('/kpi'); assert.ok(p.t.includes('id="whyCpa"'));
});

test('7. Quy tắc bằng lời: AI soạn → bảng trước/sau, CHƯA lưu; Áp dụng mới lưu; giá trị sai bị chặn', async () => {
  settings.set({ 'ai.apiKey': 'test-key' });
  aiOut = { explain: 'Mình sẽ tự tạm dừng chiến dịch có CPA trên 300 nghìn trong 7 ngày.', unsupported: '',
    changes: [{ rule: 'cpa', field: 'mode', value: 'auto' }, { rule: 'cpa', field: 'maxCpa', value: '300.000' }, { rule: 'cpa', field: 'days', value: '7' }, { rule: 'guard', field: 'protect', value: 'Thương hiệu' }] };
  const d = await req('/api/rules/nl', { method: 'POST', body: { text: 'CPA trên 300k trong 7 ngày thì tự tạm dừng, đừng đụng chiến dịch Thương hiệu' } });
  assert.equal(d.r.status, 200); assert.equal(d.j.ok, true);
  assert.ok(aiReq.system.includes('maxCpa') && aiReq.messages[0].content.includes('300k'));
  assert.ok(!JSON.stringify(aiReq).includes('0912345678'), 'không gửi dữ liệu khách cho AI');
  assert.deepEqual(d.j.diff.map((x) => [x.rule, x.field, x.after]), [['cpa', 'mode', 'auto'], ['cpa', 'maxCpa', 300000], ['guard', 'protect', 'Thương hiệu']]);
  assert.equal(root.rules.config().cpa.maxCpa, 0, 'chưa lưu khi chưa bấm Áp dụng');
  const a = await req('/api/rules/nl/apply', { method: 'POST', body: { changes: d.j.changes } });
  assert.equal(a.r.status, 200);
  assert.equal(root.rules.config().cpa.maxCpa, 300000); assert.equal(root.rules.config().cpa.mode, 'auto'); assert.equal(root.rules.config().guard.protect, 'Thương hiệu');
  // ngoài ngưỡng / ô không có → báo lỗi, không lưu
  aiOut = { explain: '', unsupported: '', changes: [{ rule: 'cpa', field: 'days', value: '400' }] };
  const bad = await req('/api/rules/nl', { method: 'POST', body: { text: 'xét 400 ngày' } });
  assert.equal(bad.j.ok, false); assert.match(bad.j.error, /Số ngày phải từ 3 đến 30/);
  const bad2 = await req('/api/rules/nl/apply', { method: 'POST', body: { changes: [{ rule: 'cpa', field: 'hack', value: '1' }] } });
  assert.equal(bad2.r.status, 400);
  aiOut = { explain: 'x', unsupported: 'Nhắn tin Zalo cho khách', changes: [] };
  const un = await req('/api/rules/nl', { method: 'POST', body: { text: 'nhắn zalo cho khách khi CPA cao' } });
  assert.equal(un.j.unsupported, 'Nhắn tin Zalo cho khách');
  const { permFor } = await import('../src/roles.js');
  assert.equal(permFor('POST', '/api/rules/nl/apply'), 'ads.edit');
});

test('9. Google Sheets / Looker: cần bật khoá; CSV tổng hợp, không có SĐT/tên; cụm từ chứa SĐT bị loại; đổi khoá → link cũ hỏng', async () => {
  let s = (await req('/api/open')).j;
  assert.equal(s.on, false);
  assert.equal((await req('/x/abcdefghijkl/daily.csv')).r.status, 403);
  s = (await req('/api/open/enable', { method: 'POST', body: {} })).j;
  assert.equal(s.on, true);
  const daily = s.datasets.find((d) => d.id === 'daily');
  const path = daily.url.replace(base, '');
  const c = await fetch(base + path, { headers: {} }); // không cần đăng nhập (Google Sheets gọi)
  const csv = await c.text();
  assert.equal(c.status, 200); assert.match(c.headers.get('content-type'), /text\/csv/);
  assert.match(csv, /^date,cost,clicks,impressions,conversions,conv_value,cpc,cpa,google_invalid_clicks,fraud_clicks,leads,leads_ok,won,revenue\n/);
  assert.match(csv, new RegExp(`${vn(Date.now() - DAY)},3000000,200,2000,15,0,15000,200000,1,0,0,0,0,0`));
  assert.ok(csv.includes(',1,1,1,5000000'), 'lead + doanh thu theo ngày');
  assert.ok(!/0912345678|Nguyễn|a@x\.vn/.test(csv));
  const terms = await (await fetch(base + path.replace('daily.csv', 'terms.csv').replace('days=90', 'days=30'))).text();
  assert.ok(terms.includes('giá rẻ nhất') && !terms.includes('0912345678'));
  assert.equal((await fetch(base + path.replace('daily.csv', 'nope.csv'))).status, 404);
  // công thức cho Google Sheets
  assert.ok((await req('/connect')).t.includes('IMPORTDATA'));
  await req('/api/open/rotate', { method: 'POST', body: {} });
  assert.equal((await fetch(base + path)).status, 403, 'link cũ hết hiệu lực');
});

test('8. MCP: initialize / tools/list / tools/call (chỉ đọc), khoá đường dẫn hoặc Bearer, che IP & không có thông tin khách', async () => {
  const s = (await req('/api/open')).j, key = s.mcpUrl.split('/').pop();
  const mcp = (body, h = {}, p = '/mcp/' + key) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...h }, body: JSON.stringify(body) });
  let r = await mcp({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
  let j = await r.json();
  assert.equal(j.result.protocolVersion, '2025-06-18'); assert.equal(j.result.serverInfo.name, 'mms-ads-guard'); assert.ok(j.result.capabilities.tools);
  r = await mcp({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(r.status, 202);
  j = await (await mcp({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).json();
  const names = j.result.tools.map((t) => t.name);
  assert.deepEqual(names, ['overview', 'daily', 'campaigns', 'why_cpa', 'fraud_ips', 'wasted_terms', 'leads_summary', 'conversions_summary', 'conversions', 'weekly_coach', 'setup_status', 'pending_actions', 'keyword_performance', 'click_quality', 'ads_hours', 'ads_audience', 'ads_calls', 'conversion_goals', 'budget_simulations', 'search_console_pages', 'index_status', 'ga4_breakdown', 'audience_performance', 'landing_pages_google', 'paid_vs_organic', 'display_video', 'lead_forms', 'sitemaps', 'ga4_funnel', 'seo_rank_weekly', 'ga4_realtime', 'group_overview', 'group_approvals', 'group_assets'], 'dự án gốc có thêm 3 công cụ cấp tập đoàn');
  assert.ok(j.result.tools.every((t) => t.annotations.readOnlyHint && t.inputSchema.type === 'object'));
  j = await (await mcp({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'overview', arguments: { days: 7 } } }, { authorization: 'Bearer ' + key }, '/mcp')).json();
  assert.equal(j.result.isError, false); assert.equal(j.result.structuredContent.cost, 21e6); assert.equal(j.result.structuredContent.ips_waiting_approval, 1);
  j = await (await mcp({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'fraud_ips', arguments: {} } })).json();
  assert.equal(j.result.structuredContent.rows[0].ip, '113.22.33.x');
  j = await (await mcp({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'why_cpa', arguments: { days: 7 } } })).json();
  assert.equal(j.result.structuredContent.campaigns.worse[0].name, 'Search B');
  j = await (await mcp({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'leads_summary', arguments: { days: 30 } } })).json();
  assert.equal(j.result.structuredContent.by_status.won, 1);
  assert.ok(!/0912345678|Nguyễn|a@x/.test(JSON.stringify(j)));
  j = await (await mcp({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'wasted_terms', arguments: {} } })).json();
  assert.equal(j.result.structuredContent.rows[0].term, 'giá rẻ nhất');
  // lỗi
  j = await (await mcp({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'xoa_het' } })).json(); assert.equal(j.error.code, -32602);
  j = await (await mcp({ jsonrpc: '2.0', id: 9, method: 'resources/list' })).json(); assert.equal(j.error.code, -32601);
  assert.equal((await mcp({ jsonrpc: '2.0', id: 1, method: 'ping' }, {}, '/mcp/saikhoa12345')).status, 401);
  assert.equal((await mcp({ jsonrpc: '2.0', id: 1, method: 'ping' }, {}, '/mcp')).status, 401);
  assert.equal((await fetch(base + '/mcp/' + key)).status, 405);
  const batch = await (await mcp([{ jsonrpc: '2.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/initialized' }])).json();
  assert.equal(batch.length, 1);
});

test('10. Plugin WordPress (.zip hợp lệ, địa chỉ điền sẵn) + mẫu thẻ GTM (.tpl, quyền chèn script đúng tên miền); chỉ người có quyền Cài đặt', async () => {
  const z = await req('/api/open/wp-plugin.zip');
  assert.equal(z.r.status, 200); assert.equal(z.r.headers.get('content-type'), 'application/zip');
  const b = z.buf;
  assert.equal(b.readUInt32LE(0), 0x04034b50); assert.equal(b.readUInt32LE(b.length - 22), 0x06054b50);
  assert.equal(b.readUInt16LE(b.length - 12), 3, '3 mục: thư mục, php, readme');
  // đọc lại từng file theo bảng mục lục, kiểm tra CRC
  let off = b.readUInt32LE(b.length - 6); const files = {};
  for (let i = 0; i < 3; i++) {
    const crc = b.readUInt32LE(off + 16), size = b.readUInt32LE(off + 20), nl = b.readUInt16LE(off + 28), lo = b.readUInt32LE(off + 42);
    const name = b.subarray(off + 46, off + 46 + nl).toString();
    const data = b.subarray(lo + 30 + b.readUInt16LE(lo + 26), lo + 30 + b.readUInt16LE(lo + 26) + size);
    assert.equal(zlib.crc32(data), crc, name); files[name] = data.toString(); off += 46 + nl;
  }
  const php = files['mms-ads-guard/mms-ads-guard.php'];
  assert.match(php, /Plugin Name: MMS Ads Guard/); assert.ok(php.includes(`define('MMS_AG_DEFAULT_URL', '${base}/t.js');`));
  assert.match(php, /add_action\('wp_head'/); assert.match(php, /esc_url\(mms_ag_url\(\)\)/);
  const g = await req('/api/open/gtm-template.tpl');
  assert.match(g.t, /___INFO___[\s\S]*"type": "TAG"[\s\S]*___SANDBOXED_JS_FOR_WEB_TEMPLATE___\s+const injectScript = require\('injectScript'\);/);
  assert.ok(g.t.includes(`"string": "${base}/*"`)); assert.ok(g.t.includes(`"defaultValue": "${base}/t.js"`));
  const { permFor } = await import('../src/roles.js');
  assert.equal(permFor('GET', '/api/open/wp-plugin.zip'), 'settings'); assert.equal(permFor('POST', '/api/open/rotate'), 'settings');
  assert.ok((await req('/')).t.includes('src="/nav.js') && fs.readFileSync(new URL('../public/nav.js', import.meta.url), 'utf8').includes("['/connect', 'Tích hợp nâng cao'"));
});

test('8b. MCP: danh sách chuyển đổi (tổng hợp + từng dòng) — có mã lead, không tên/SĐT, che IP, bỏ ?tham số trang', async () => {
  const now = Date.now(), H = 3600_000;
  const ins = db.prepare('INSERT INTO conversions (session_id, ip, name, value, gclid, page_url, created_at, suspicious, uploaded_to_ads, upload_error) VALUES (?,?,?,?,?,?,?,?,?,?)');
  const c1 = Number(ins.run('m1', '9.8.7.6', 'form_submit', 0, 'GX', 'https://a.vn/lien-he?email=khach@x.vn&phone=0987654321', now - 5 * H, 0, -1, 'Mã click quá hạn').lastInsertRowid);
  ins.run('m1', '9.8.7.6', 'form_submit', 0, 'GX', 'https://a.vn/lien-he', now - 5 * H + 60_000, 0, 0, null);
  ins.run('m2', '5.5.5.5', 'call_click', 0, null, 'https://a.vn/', now - 3 * H, 1, 0, null);
  const lid = Number(db.prepare("INSERT INTO leads (conv_id, name, phone, created_at, status, quality) VALUES (?, 'Bình', '0987654321', ?, 'contacted', 'ok')").run(c1, now - 5 * H).lastInsertRowid);
  const key = (await req('/api/open')).j.mcpUrl.split('/').pop();
  const call = async (name, args) => (await (await fetch(base + '/mcp/' + key, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result;
  let r = await call('conversions_summary', { days: 7 });
  const S = r.structuredContent;
  assert.equal(r.isError, false); assert.equal(S.total, 3); assert.equal(S.suspicious, 1); assert.equal(S.duplicates, 1); assert.equal(S.with_lead, 1);
  assert.equal(S.upload_status.error, 1); assert.match(S.upload_problems[0].reason, /quá hạn/);
  assert.equal(S.by_type.find((x) => x.type === 'form_submit').label, 'Gửi form');
  assert.ok(S.real_contacts.unique_people >= 1 && 'cpa_unique' in S.real_contacts.ads, 'chi phí cho mỗi khách thật');
  assert.equal(typeof S.verification.call_clicks, 'number'); assert.equal(typeof S.inbox_pending, 'number');
  r = await call('conversions', { days: 7, lead_id: lid });
  assert.equal(r.structuredContent.rows.length, 1);
  const row = r.structuredContent.rows[0];
  assert.deepEqual(row.lead, { id: lid, status: 'contacted', quality: 'ok' });
  assert.equal(row.ip, '9.8.7.x'); assert.equal(row.page, '/lien-he'); assert.equal(row.upload, 'error');
  r = await call('conversions', { days: 7, quality: 'dup' });
  assert.equal(r.structuredContent.rows.length, 1); assert.equal(r.structuredContent.rows[0].duplicate.kind, 'session');
  r = await call('conversions', { days: 7, quality: 'suspicious' });
  assert.equal(r.structuredContent.rows[0].type_label, 'Bấm gọi');
  const all = JSON.stringify(await call('conversions', { days: 7 }));
  assert.ok(!/0987654321|Bình|khach@x|9\.8\.7\.6/.test(all), 'không lộ tên / SĐT / email / IP đầy đủ');
});

test('Skill cho Claude: file zip có SKILL.md đúng định dạng (name, description) và nhắc đủ công cụ MCP', async () => {
  const { SKILL_MD, claudeSkillZip } = await import('../src/open.js');
  const fm = /^---\nname: ([a-z0-9-]+)\ndescription: (.+)\n---\n/.exec(SKILL_MD);
  assert.ok(fm, 'thiếu phần đầu name / description'); assert.equal(fm[1], 'mms-ads-guard'); assert.ok(fm[2].length <= 1024);
  for (const t of ['overview', 'daily', 'campaigns', 'why_cpa', 'fraud_ips', 'wasted_terms', 'leads_summary', 'conversions_summary', 'conversions', 'weekly_coach', 'setup_status', 'pending_actions']) assert.ok(SKILL_MD.includes('`' + t + '`'), 'thiếu ' + t);
  const z = claudeSkillZip();
  assert.equal(z.readUInt32LE(0), 0x04034b50); assert.ok(z.includes(Buffer.from('mms-ads-guard/SKILL.md')));
});

test('Rà soát 10/12: MCP daily không có dòng ngày mai; leads_summary gán chiến dịch theo mã click Google như trang Khách tiềm năng', async () => {
  const key = (await req('/api/open')).j.mcpUrl.split('/').pop();
  const call = async (name, args) => (await (await fetch(base + '/mcp/' + key, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json()).result.structuredContent;
  const now = Date.now(), today = vn(now);
  const rows = (await call('daily', { days: 7 })).rows;
  assert.equal(rows.at(-1).date, today, 'dòng cuối là hôm nay, không phải ngày mai');
  assert.ok(rows.every((x) => x.date <= today));
  assert.equal(new Set(rows.map((x) => x.date)).size, rows.length);
  db.prepare("INSERT INTO gclid_map (gclid, date, campaign_id, campaign_name) VALUES ('GCL-REVIEW', ?, '1', 'Search A')").run(today);
  db.prepare("INSERT INTO leads (name, phone, source, gclid, quality, status, created_at) VALUES ('Ẩn', '0900000001', 'web', 'GCL-REVIEW', 'ok', 'contacted', ?)").run(now - 3600_000);
  db.prepare("INSERT INTO leads (name, phone, source, gclid, quality, status, created_at) VALUES ('Ẩn', '0900000002', 'web', 'GCL-KHONG-MAP', 'ok', 'new', ?)").run(now - 3600_000);
  const by = Object.fromEntries((await call('leads_summary', { days: 7 })).by_campaign.map((x) => [x.campaign, x.leads]));
  assert.equal(by['Search A'], 1, 'lead có gclid → tên chiến dịch từ gclid_map');
  assert.equal(by['(Google Ads)'], 1, 'gclid chưa khớp chiến dịch vẫn biết là từ Google Ads');
  assert.equal(by['search-b'], 1, 'lead chỉ có UTM giữ nguyên');
});
