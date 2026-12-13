// F1.1 Tự loại trừ thiết bị nghi click ảo trên Meta / TikTok qua API (giả lập API Meta & TikTok)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { makeSocialExclude, AUDIENCE_NAME } = await import('../src/socialexclude.js');
const { createServer } = await import('../src/server.js');
const { uiRun } = await import('./ui.js');

const res = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

// Meta giả: 3 nhóm quảng cáo (1 đã loại trừ, 1 có loại trừ khác, 1 chưa có), phân 2 trang
function fakeMeta({ failId = null, tokenBad = false } = {}) {
  const calls = [];
  const sets = {
    1: { id: '1', name: 'Nhóm A', effective_status: 'ACTIVE', targeting: { geo_locations: { countries: ['VN'] }, excluded_custom_audiences: [{ id: '999', name: 'Ads Guard - Click ảo' }] } },
    2: { id: '2', name: 'Nhóm B', effective_status: 'ACTIVE', targeting: { geo_locations: { countries: ['VN'] }, age_min: 25, excluded_custom_audiences: [{ id: '555', name: 'Khách cũ' }] } },
    3: { id: '3', name: 'Nhóm C', effective_status: 'PAUSED', targeting: { geo_locations: { countries: ['VN'] } } },
  };
  const fn = async (url, o = {}) => {
    const u = new URL(url), body = o.body ? JSON.parse(o.body) : null;
    calls.push({ method: o.method || 'GET', path: u.pathname, search: u.search, body, auth: o.headers?.authorization });
    if (tokenBad) return res({ error: { code: 190, message: 'expired' } }, 400);
    if (u.pathname.endsWith('/act_123456/customaudiences') && (o.method || 'GET') === 'GET') return res({ data: [{ id: '999', name: 'Ads Guard - Click ảo', approximate_count_lower_bound: 1200 }, { id: '555', name: 'Khách cũ' }] });
    if (u.pathname.endsWith('/act_123456/adspixels')) return res({ data: [{ id: '777000111', name: 'Pixel web' }] });
    if (u.pathname.endsWith('/act_123456/customaudiences') && o.method === 'POST') return res({ id: '888' });
    if (u.pathname.endsWith('/act_123456/adsets')) {
      return u.searchParams.get('after') ? res({ data: [sets[3]] }) : res({ data: [sets[1], sets[2]], paging: { next: url + '&after=x' } });
    }
    const m = u.pathname.match(/\/(\d)$/);
    if (m && o.method === 'POST') {
      if (m[1] === failId) return res({ error: { code: 100, message: 'Invalid parameter', error_user_msg: 'Nhóm đang chạy Advantage+' } }, 400);
      sets[m[1]].targeting = body.targeting; return res({ success: true });
    }
    return res({ error: { message: 'không giả lập ' + u.pathname } }, 404);
  };
  return { fn, calls, sets };
}

// TikTok giả: 2 trang nhóm quảng cáo, 1 nhóm đã xoá
function fakeTiktok() {
  const calls = [];
  const groups = [
    { adgroup_id: 11, adgroup_name: 'TT 1', operation_status: 'ENABLE', excluded_audience_ids: ['42'] },
    { adgroup_id: 12, adgroup_name: 'TT 2', operation_status: 'DISABLE', excluded_audience_ids: [] },
    { adgroup_id: 13, adgroup_name: 'TT 3', operation_status: 'DELETE', excluded_audience_ids: [] },
    { adgroup_id: 14, adgroup_name: 'TT 4', operation_status: 'ENABLE', excluded_audience_ids: ['7'] },
  ];
  const fn = async (url, o = {}) => {
    const u = new URL(url), body = o.body ? JSON.parse(o.body) : null;
    calls.push({ method: o.method || 'GET', path: u.pathname, q: Object.fromEntries(u.searchParams), body, token: o.headers?.['Access-Token'] });
    if (u.pathname.endsWith('/dmp/custom_audience/list/')) return res({ code: 0, data: { list: [{ audience_id: '42', name: 'Ads Guard - Click ảo', cover_num: 300 }], page_info: { total_page: 1 } } });
    if (u.pathname.endsWith('/adgroup/get/')) {
      const page = Number(u.searchParams.get('page'));
      return res({ code: 0, data: { list: page === 1 ? groups.slice(0, 2) : groups.slice(2), page_info: { page, total_page: 2 } } });
    }
    if (u.pathname.endsWith('/adgroup/update/')) { const g = groups.find((x) => String(x.adgroup_id) === body.adgroup_id); g.excluded_audience_ids = body.excluded_audience_ids; return res({ code: 0, data: {} }); }
    return res({ code: 40002, message: 'không giả lập' });
  };
  return { fn, calls, groups };
}

const mkSettings = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (o) => { for (const [k, v] of Object.entries(o)) (v === null ? m.delete(k) : m.set(k, String(v))); } }; };

test('Meta: tải đối tượng & pixel, tạo đối tượng từ AgFraud, thêm loại trừ vào mọi nhóm quảng cáo, giữ nguyên nhắm chọn cũ', async () => {
  const settings = mkSettings(), F = fakeMeta();
  const sx = makeSocialExclude({ settings, fetchImpl: F.fn, now: () => 1_700_000_000_000 });
  // chưa kết nối → báo rõ chỗ kết nối
  await assert.rejects(() => sx.options('meta'), /Chưa kết nối Meta.*Đa kênh/);
  assert.throws(() => sx.configure('x', {}), /Meta hoặc TikTok/);
  settings.set({ 'fb.adAccount': '123456', 'fb.token': 'tok-fb' });
  const o = await sx.options('meta');
  assert.deepEqual(o.audiences[0], { id: '999', name: 'Ads Guard - Click ảo', size: 1200 });
  assert.deepEqual(o.pixels, [{ id: '777000111', name: 'Pixel web' }]);
  assert.equal(F.calls[0].auth, 'Bearer tok-fb');
  // bật mà chưa chọn đối tượng → lỗi
  assert.throws(() => sx.configure('meta', { on: true }), /Chọn hoặc tạo đối tượng/);
  // tạo đối tượng: luật theo sự kiện AgFraud của pixel đã chọn, 180 ngày
  await assert.rejects(() => sx.createMeta('abc'), /Pixel/);
  const made = await sx.createMeta('777000111');
  const post = F.calls.find((c) => c.method === 'POST' && c.path.endsWith('/customaudiences'));
  assert.equal(post.body.name, AUDIENCE_NAME); assert.equal(post.body.retention_days, 180);
  const rule = JSON.parse(post.body.rule).inclusions.rules[0];
  assert.deepEqual(rule.event_sources, [{ id: '777000111', type: 'pixel' }]);
  assert.deepEqual(rule.filter.filters[0], { field: 'event', operator: 'eq', value: 'AgFraud' });
  assert.equal(made.audienceId, '888'); assert.equal(made.pixelId, '777000111');
  // chọn đối tượng có sẵn 999 rồi bật
  const s1 = sx.configure('meta', { on: true, audienceId: '999', audienceName: 'Ads Guard - Click ảo' });
  assert.equal(s1.on, true); assert.equal(s1.audienceId, '999');
  const r = await sx.sync('meta');
  assert.deepEqual({ total: r.meta.total, excluded: r.meta.excluded, added: r.meta.added, failed: r.meta.failed }, { total: 3, excluded: 3, added: 2, failed: 0 });
  // nhóm B: giữ tuổi + loại trừ cũ, thêm 999; nhóm A không bị sửa
  assert.deepEqual(F.sets[2].targeting, { geo_locations: { countries: ['VN'] }, age_min: 25, excluded_custom_audiences: [{ id: '555' }, { id: '999' }] });
  assert.deepEqual(F.sets[3].targeting.excluded_custom_audiences, [{ id: '999' }]);
  assert.equal(F.calls.filter((c) => c.method === 'POST' && /\/[0-9]$/.test(c.path)).length, 2);
  assert.match(F.calls.find((c) => c.path.endsWith('/adsets')).search, /effective_status=.*ACTIVE/);
  const st = sx.status().meta;
  assert.deepEqual({ ok: st.ok, total: st.total, excluded: st.excluded, at: st.at }, { ok: true, total: 3, excluded: 3, at: 1_700_000_000_000 });
  assert.match(st.msg, /2 nhóm/);
  assert.deepEqual(sx.todo(), []);
  // chạy lại: không sửa gì nữa
  const n = F.calls.length; await sx.sync('meta');
  assert.equal(F.calls.slice(n).filter((c) => c.method === 'POST').length, 0);
  assert.match(sx.status().meta.msg, /đã loại trừ/);
  // đổi đối tượng → xoá trạng thái cũ
  const s2 = sx.configure('meta', { audienceId: '555', audienceName: 'Khách cũ' });
  assert.equal(s2.at, null); assert.equal(s2.total, 0);
});

test('Meta: nhóm sửa lỗi → báo lỗi + việc cần làm; mã hết hạn → báo dán lại', async () => {
  const settings = mkSettings(); settings.set({ 'fb.adAccount': '123456', 'fb.token': 't' });
  const F = fakeMeta({ failId: '3' });
  const sx = makeSocialExclude({ settings, fetchImpl: F.fn });
  sx.configure('meta', { on: true, audienceId: '999' });
  const r = await sx.sync();
  assert.equal(r.meta.failed, 1); assert.equal(r.tiktok, null);
  const st = sx.status().meta;
  assert.equal(st.ok, false); assert.match(st.msg, /Nhóm C: Facebook: Nhóm đang chạy Advantage\+/);
  const td = sx.todo();
  assert.equal(td.length, 1); assert.equal(td[0].key, 'social_exclude_meta'); assert.equal(td[0].level, 'warning'); assert.equal(td[0].href, '/protect#sAudience');
  const bad = makeSocialExclude({ settings, fetchImpl: fakeMeta({ tokenBad: true }).fn });
  const r2 = await bad.sync('meta');
  assert.match(r2.meta.error, /hết hạn/);
  assert.match(bad.status().meta.msg, /hết hạn/);
  // tắt thì không chạy
  sx.configure('meta', { on: false });
  assert.deepEqual(await sx.sync('meta'), { meta: null });
});

test('TikTok: tải đối tượng, thêm loại trừ vào mọi nhóm (2 trang), bỏ qua nhóm đã xoá, giữ loại trừ cũ', async () => {
  const settings = mkSettings(); settings.set({ 'tiktok.advertiser': '7000000001', 'tiktok.token': 'tok-tt' });
  const F = fakeTiktok();
  const sx = makeSocialExclude({ settings, fetchImpl: F.fn });
  const o = await sx.options('tiktok');
  assert.deepEqual(o, { audiences: [{ id: '42', name: 'Ads Guard - Click ảo', size: 300 }], pixels: [] });
  assert.equal(F.calls[0].token, 'tok-tt'); assert.equal(F.calls[0].q.advertiser_id, '7000000001');
  sx.configure('tiktok', { on: true, audienceId: '42', audienceName: 'Ads Guard - Click ảo' });
  const r = await sx.sync('tiktok');
  assert.deepEqual({ total: r.tiktok.total, excluded: r.tiktok.excluded, added: r.tiktok.added }, { total: 3, excluded: 3, added: 2 });
  const get = F.calls.find((c) => c.path.endsWith('/adgroup/get/'));
  assert.deepEqual(JSON.parse(get.q.fields), ['adgroup_id', 'adgroup_name', 'operation_status', 'excluded_audience_ids']);
  const ups = F.calls.filter((c) => c.path.endsWith('/adgroup/update/'));
  assert.deepEqual(ups.map((c) => c.body), [{ advertiser_id: '7000000001', adgroup_id: '12', excluded_audience_ids: ['42'] }, { advertiser_id: '7000000001', adgroup_id: '14', excluded_audience_ids: ['7', '42'] }]);
  assert.deepEqual(F.groups[2].excluded_audience_ids, []); // nhóm đã xoá không đụng
  assert.equal(sx.status().tiktok.ok, true);
});

let server, base, cookie, F;
before(async () => {
  const db = openDb(':memory:');
  F = fakeMeta();
  server = createServer(db, { sync: async () => {}, background: false, webFetch: F.fn });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => server?.close());

test('route: /api/protect/social — trạng thái, tải đối tượng, lưu & chạy ngay bật luôn gửi sự kiện AgFraud', async () => {
  const H = { cookie, 'content-type': 'application/json' };
  const s0 = await (await fetch(base + '/api/protect/social', { headers: H })).json();
  assert.equal(s0.meta.connected, false); assert.equal(s0.tiktok.connected, false);
  const e = await fetch(base + '/api/protect/social/options?p=meta', { headers: H });
  assert.equal(e.status, 400); assert.match((await e.json()).error, /Chưa kết nối Meta/);
  await fetch(base + '/api/channels/connect', { method: 'POST', headers: H, body: JSON.stringify({ fbAccount: 'act_123456', fbToken: 'tok-fb' }) });
  const o = await (await fetch(base + '/api/protect/social/options?p=meta', { headers: H })).json();
  assert.equal(o.audiences.length, 2);
  const tt = await fetch(base + '/api/protect/social/create', { method: 'POST', headers: H, body: JSON.stringify({ p: 'tiktok' }) });
  assert.equal(tt.status, 400);
  const r = await (await fetch(base + '/api/protect/social/save', { method: 'POST', headers: H, body: JSON.stringify({ p: 'meta', on: true, audienceId: '999', audienceName: 'Ads Guard - Click ảo' }) })).json();
  assert.equal(r.ok, true); assert.equal(r.sync.added, 2); assert.equal(r.social.meta.excluded, 3);
  assert.equal(r.status.cfg.meta, true); // bật gửi sự kiện AgFraud vào Pixel
  const td = await (await fetch(base + '/api/today', { headers: H })).json().catch(() => null);
  if (td && Array.isArray(td.items)) assert.equal(td.items.some((x) => String(x.key).startsWith('social_exclude')), false);
});

test('[UI] Bảo vệ nâng cao: tải đối tượng Meta, chọn, bật tự loại trừ, thấy trạng thái', async (t) => {
  const H = { cookie, 'content-type': 'application/json' };
  await fetch(base + '/api/channels/connect', { method: 'POST', headers: H, body: JSON.stringify({ fbAccount: 'act_123456', fbToken: 'tok-fb' }) });
  await fetch(base + '/api/protect/social/save', { method: 'POST', headers: H, body: JSON.stringify({ p: 'meta', on: false, audienceId: '' }) });
  await uiRun(t, async (newPage) => {
    const page = await newPage({ viewport: { width: 1280, height: 900 } });
    const [name, value] = cookie.split('=');
    await page.context().addCookies([{ name, value, url: base }]);
    const errs = []; page.on('pageerror', (er) => errs.push(er.message));
    await page.goto(base + '/protect#mo-rong', { waitUntil: 'networkidle' });
    const meta = page.locator('.sxp[data-p="meta"]');
    await meta.locator('[data-sx="list"]').click();
    await meta.locator('[data-sx="aud"] option[value="999"]').waitFor({ state: 'attached' });
    await meta.locator('[data-sx="aud"]').selectOption('999');
    await meta.locator('[data-sx="on"]').check();
    await meta.locator('[data-sx="save"]').click();
    await page.locator('.sxp[data-p="meta"]', { hasText: /Đang loại trừ ở/ }).waitFor();
    assert.match(await page.locator('.sxp[data-p="meta"]').innerText(), /3\/3/);
    assert.match(await page.locator('.sxp[data-p="tiktok"]').innerText(), /chưa kết nối/);
    assert.equal(await page.locator('#cMeta').isChecked(), true);
    assert.deepEqual(errs, []);
  });
});
