// F3.1 Sửa bằng 1 nút trong Việc cần làm: xem trước → áp dụng → hoàn tác, ghi lịch sử
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { makeFixes } = await import('../src/fixes.js');
const { createServer } = await import('../src/server.js');
const { uiRun } = await import('./ui.js');

const DAY = 86_400_000;
const vn = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);

function setup({ apiOn = true } = {}) {
  const db = openDb(':memory:');
  const now = Date.now();
  const m = new Map(), settings = { get: (k) => m.get(k) ?? null, set: (o) => { for (const [k, v] of Object.entries(o)) m.set(k, String(v)); } };
  const log = [];
  const actions = {
    addNegatives: async (items) => { log.push(['neg', items]); for (const it of items) db.prepare("INSERT OR IGNORE INTO neg_queue (campaign_id, campaign_name, text, match_type, status, created_at) VALUES (?,?,?,?,?,?)").run(it.campaign_id, it.campaign_name, it.text, it.match_type, apiOn ? 'pushed' : 'approved', now); return { added: items.length, failed: 0, message: `Đã thêm ${items.length} từ khóa phủ định` }; },
    decideFlag: async (ip) => { db.prepare("UPDATE ip_flags SET status = 'pushed' WHERE ip = ?").run(ip); return { ok: true, message: 'ok' }; },
  };
  const ipBlocks = { unblock: async ({ ips }) => { log.push(['unblock', ips]); return { ok: true, message: `Đã bỏ chặn ${ips.length} IP` }; } };
  const api = {
    removeCampaignNegatives: async (items) => { log.push(['unneg', items]); return { ok: true, removed: items.length, message: `Đã gỡ ${items.length} từ khóa phủ định` }; },
    setKeywordStatus: async (ag, cr, st) => { log.push(['kw', ag, cr, st]); return { ok: true }; },
    findAdsByUrl: async (urls) => urls.map((u, i) => ({ ad_group_id: '7' + i, ad_id: '9' + i, campaign_id: '1', campaign_name: 'A', url: u })),
    setAdsStatus: async (ads, st) => { log.push(['ads', ads.length, st]); return { ok: true, message: `${st} ${ads.length} quảng cáo` }; },
    updateConversionAction: async (id, o) => { log.push(['conv', id, o]); return {}; },
  };
  const rules = {
    viaApi: () => apiOn,
    decide: async (id) => { db.prepare("UPDATE rule_actions SET status = 'done' WHERE id = ?").run(id); return { ok: true, status: 'done', message: 'Đã thực hiện' }; },
    enqueue: async (a) => { log.push(['enqueue', a.kind, a.campaign_id, a.params]); return { id: 1, status: 'done', message: '' }; },
  };
  const adsplus = {
    localDiagnostics: () => ({ issues: [{ fixId: '55', fixKind: 'secondary', action: 'Xem chỉ đường', text: 'Đang là chuyển đổi chính' }, { action: null, text: 'Không có nút sửa' }] }),
    fixConversion: async ({ id, kind }) => { log.push(['fixconv', id, kind]); return { ok: true }; },
  };
  const budget = { pacing: () => ({ status: 'over', needDaily: 600_000, dailyBudgets: 1_000_000, advice: 'Dự kiến vượt ngân sách tháng.' }) };
  const setup = { calc: () => ({ maxCpa: 200_000 }) };
  const fixes = makeFixes({ db, settings, rules, actions, ipBlocks, adsplus, budget, setup, api, isApi: () => apiOn });
  // dữ liệu mẫu
  const d0 = vn(now - DAY);
  for (const [t, c, k] of [['khóa học niềng răng miễn phí', 300_000, 4], ['niềng răng là gì', 250_000, 5], ['niềng răng giá', 900_000, 30]])
    db.prepare('INSERT INTO search_terms_daily (date, term, campaign_id, campaign_name, ad_group_id, ad_group_name, impressions, clicks, cost, conversions) VALUES (?,?,?,?,?,?,?,?,?,?)').run(d0, t, '1', 'Niềng răng', '11', 'Nhóm', 100, k, c, t === 'niềng răng giá' ? 3 : 0);
  for (const [ip, sc] of [['1.2.3.4', 90], ['5.6.7.8', 75]]) db.prepare("INSERT INTO ip_flags (ip, score, reasons, ad_clicks, status) VALUES (?,?,?,?, 'pending')").run(ip, sc, 'Click nhiều lần', 6);
  db.prepare("INSERT INTO rule_actions (rule, kind, campaign_id, campaign_name, params, reason, dedupe, status, created_at) VALUES ('cpa','pause','1','Niềng răng','{}','CPA cao gấp 3 lần','d1','pending',?)").run(now);
  db.prepare("INSERT INTO rule_actions (rule, kind, campaign_id, campaign_name, params, reason, dedupe, status, created_at) VALUES ('scale','budget','2','Implant','{\"amount\":600000,\"from\":400000}','Ra khách tốt','d2','pending',?)").run(now);
  for (const [cid, name, b] of [['1', 'Niềng răng', 600_000], ['2', 'Implant', 400_000]]) db.prepare("INSERT INTO ads_daily (date, campaign_id, campaign_name, channel, status, impressions, clicks, cost, conversions, conv_value, invalid_clicks, budget) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)").run(d0, cid, name, 'SEARCH', 'ENABLED', 1000, 100, 500_000, 2, 0, 0, b);
  db.exec(`CREATE TABLE IF NOT EXISTS qs_daily (date TEXT, campaign_id TEXT, campaign_name TEXT, ad_group_id TEXT, ad_group_name TEXT, criterion_id TEXT,
      keyword TEXT, match_type TEXT, qs INTEGER, ctr INTEGER, rel INTEGER, lp INTEGER, impressions INTEGER, clicks INTEGER, cost REAL, conversions REAL, PRIMARY KEY (date, ad_group_id, criterion_id))`);
  const qs = db.prepare('INSERT INTO qs_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
  qs.run(vn(now), '1', 'Niềng răng', '11', 'Nhóm 1', '501', 'niềng răng trả góp', 'BROAD', 5, 2, 2, 2, 900, 40, 1_200_000, 0);
  qs.run(vn(now), '1', 'Niềng răng', '11', 'Nhóm 1', '502', 'niềng răng invisalign', 'PHRASE', 6, 2, 2, 2, 500, 25, 800_000, 0);
  qs.run(vn(now), '1', 'Niềng răng', '11', 'Nhóm 1', '503', 'niềng răng giá rẻ', 'PHRASE', 6, 2, 2, 2, 500, 25, 900_000, 2);
  // "invisalign" có khách thật từ website → không đề xuất dừng
  db.prepare("INSERT INTO gclid_map (gclid, date, campaign_id, campaign_name, ad_group_name, keyword, match_type) VALUES ('G1', ?, '1', 'Niềng răng', 'Nhóm 1', 'niềng răng invisalign', 'PHRASE')").run(vn(now));
  db.prepare("INSERT INTO leads (phone, gclid, status, quality, created_at) VALUES ('0912345678', 'G1', 'new', 'ok', ?)").run(now);
  db.prepare("INSERT INTO ads_urls (url, ads, campaigns, status, ok, fails) VALUES ('https://nhakhoa.vn/khuyen-mai', 3, '[]', 404, 0, 3)").run();
  db.prepare("INSERT INTO conversions (name, value, currency, gclid, created_at, uploaded_to_ads, upload_error) VALUES ('form', 0, 'VND', 'GX', ?, -1, 'CLICK_NOT_FOUND')").run(now - DAY);
  return { db, fixes, log, now };
}

test('phủ định cụm từ lãng phí: xem trước, bỏ chọn 1 dòng, áp dụng, hoàn tác gỡ khỏi Google', async () => {
  const { db, fixes, log } = setup();
  const p = fixes.preview('waste');
  assert.equal(p.items.length, 2, 'cụm có chuyển đổi không bị đề xuất');
  assert.equal(p.undo, 'yes'); assert.ok(p.items.every((x) => !('data' in x)), 'không lộ dữ liệu nội bộ');
  const r = await fixes.apply('waste', [p.items[0].id], 'Lan');
  assert.equal(r.ok, true); assert.equal(r.canUndo, true);
  assert.equal(log[0][1].length, 1); assert.equal(log[0][1][0].match_type, 'EXACT');
  const h = fixes.history();
  assert.equal(h[0].by, 'Lan'); assert.equal(h[0].changes.length, 1); assert.equal(h[0].canUndo, true);
  const u = await fixes.undo(r.id, 'Lan');
  assert.match(u.message, /Đã gỡ 1/);
  assert.equal(db.prepare("SELECT status FROM neg_queue").get().status, 'rejected');
  assert.equal(fixes.history()[0].status, 'undone');
  await assert.rejects(fixes.undo(r.id), /đã được hoàn tác/);
});

test('chạy bằng Script: hoàn tác huỷ phủ định chưa kịp thêm', async () => {
  const { db, fixes } = setup({ apiOn: false });
  const p = fixes.preview('waste');
  assert.equal(p.undo, 'partial');
  const r = await fixes.apply('waste', null);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM neg_queue WHERE status = 'approved'").get().n, 2);
  const u = await fixes.undo(r.id);
  assert.match(u.message, /huỷ 2/);
  // việc cần API báo rõ, không áp dụng
  assert.match(fixes.preview('kw_costly').blocked, /Google Ads API/);
  await assert.rejects(fixes.apply('kw_costly', null), /Google Ads API/);
});

test('chặn IP, duyệt đề xuất, sửa chuyển đổi, ngân sách — mỗi cái hoàn tác được', async () => {
  const { db, fixes, log } = setup();
  let r = await fixes.apply('ip_flags', null);
  assert.match(r.message, /Đã duyệt chặn 2 IP/);
  await fixes.undo(r.id);
  assert.deepEqual(log.find((x) => x[0] === 'unblock')[1].sort(), ['1.2.3.4', '5.6.7.8']);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM ip_flags WHERE status = 'rejected'").get().n, 2);

  r = await fixes.apply('rules', null, 'Sếp');
  assert.match(r.message, /Đã duyệt 2\/2/);
  const u = await fixes.undo(r.id);
  assert.match(u.message, /Hoàn tác 2/);
  const en = log.filter((x) => x[0] === 'enqueue');
  assert.deepEqual(en.map((x) => x[1]), ['enable', 'budget']);
  assert.equal(en[1][3].amount, 400_000, 'trả ngân sách về mức cũ');

  r = await fixes.apply('conv_inflated', null);
  assert.deepEqual(log.find((x) => x[0] === 'fixconv').slice(1), ['55', 'secondary']);
  await fixes.undo(r.id);
  assert.deepEqual(log.find((x) => x[0] === 'conv').slice(1), ['55', { primary: true }]);

  const pb = fixes.preview('budget');
  assert.equal(pb.items.length, 2);
  assert.match(pb.items[0].text, /600\.000 ₫ → 360\.000 ₫/);
  r = await fixes.apply('budget', null);
  await fixes.undo(r.id);
  const bud = log.filter((x) => x[0] === 'enqueue' && x[1] === 'budget').slice(-4);
  assert.deepEqual(bud.map((x) => x[3].amount), [360_000, 240_000, 600_000, 400_000]);
});

test('từ khóa đắt không ra khách: việc mới + tạm dừng / bật lại; link lỗi: tạm dừng quảng cáo; gửi lại chuyển đổi', async () => {
  const { db, fixes, log, now } = setup();
  const t = fixes.todo(now);
  assert.equal(t[0].key, 'kw_costly'); assert.match(t[0].title, /1 từ khóa/);
  const p = fixes.preview('kw_costly');
  assert.deepEqual(p.items.map((x) => x.text), ['niềng răng trả góp (broad)'], 'bỏ từ có chuyển đổi và từ có khách thật');
  let r = await fixes.apply('kw_costly', null);
  assert.deepEqual(log.at(-1), ['kw', '11', '501', 'PAUSED']);
  assert.deepEqual(fixes.todo(now), [], 'không hiện lại sau khi dừng');
  await fixes.undo(r.id);
  assert.deepEqual(log.at(-1), ['kw', '11', '501', 'ENABLED']);

  r = await fixes.apply('broken_url', null);
  assert.deepEqual(log.at(-1), ['ads', 1, 'PAUSED']);
  await fixes.undo(r.id);
  assert.deepEqual(log.at(-1), ['ads', 1, 'ENABLED']);

  r = await fixes.apply('conv_upload', null);
  assert.equal(r.canUndo, false); assert.match(r.message, /1 chuyển đổi/);
  assert.equal(db.prepare('SELECT uploaded_to_ads FROM conversions').get().uploaded_to_ads, 0);
  await assert.rejects(fixes.undo(r.id), /không hoàn tác/);
  await assert.rejects(fixes.apply('conv_upload', null), /Không còn gì cần sửa/);
  assert.throws(() => fixes.preview('site_down'), /chưa có nút/);
  assert.equal(fixes.decorate({ key: 'waste' }).fix.label, 'Thêm phủ định');
  assert.equal(fixes.decorate({ key: 'site_down' }).fix, undefined);
});

test('Google Ads: tạm dừng từ khóa, gỡ phủ định, tìm & tạm dừng quảng cáo theo link', async () => {
  const g = await import('../src/google.js');
  const { config } = await import('../src/config.js');
  const real = globalThis.fetch, calls = [], saved = [{ ...config.google }, { ...config.ads }];
  g._setRetryDelays([0, 0]); g.resetTokenCache();
  Object.assign(config.google, { clientId: 'c', clientSecret: 's', refreshToken: 'r' });
  Object.assign(config.ads, { customerId: '1234567890', loginCustomerId: '', developerToken: 'd', apiVersion: 'v21' });
  globalThis.fetch = async (url, opts = {}) => {
    if (String(url).includes('oauth2.googleapis.com/token')) return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }));
    const body = JSON.parse(opts.body || '{}'); calls.push({ url: String(url), body });
    const R = (o) => new Response(JSON.stringify(/searchStream/.test(url) ? [o] : o));
    if (/search/.test(url)) {
      if (/ad_group_criterion/.test(body.query)) return R({ results: [{ campaign: { id: '1', name: 'A' }, adGroupCriterion: { status: 'ENABLED', keyword: { text: 'niềng răng' } } }] });
      if (/campaign_criterion/.test(body.query)) return R({ results: [
        { campaignCriterion: { resourceName: 'customers/1234567890/campaignCriteria/1~77', keyword: { text: 'Miễn phí', matchType: 'EXACT' } } },
        { campaignCriterion: { resourceName: 'customers/1234567890/campaignCriteria/1~78', keyword: { text: 'khác', matchType: 'EXACT' } } }] });
      if (/ad_group_ad/.test(body.query)) return R({ results: [
        { campaign: { id: '1', name: 'A' }, adGroup: { id: '11', name: 'N' }, adGroupAd: { ad: { id: '99', finalUrls: ['https://nhakhoa.vn/km/'] } } },
        { campaign: { id: '1', name: 'A' }, adGroup: { id: '11', name: 'N' }, adGroupAd: { ad: { id: '98', finalUrls: ['https://nhakhoa.vn/khac'] } } }] });
    }
    return new Response(JSON.stringify({ results: [{}] }));
  };
  try {
    const k = await g.setKeywordStatus('11', '501', 'PAUSED');
    assert.equal(k.ok, true);
    assert.deepEqual(calls.at(-1).body.operations[0], { update: { resourceName: 'customers/1234567890/adGroupCriteria/11~501', status: 'PAUSED' }, updateMask: 'status' });
    const n = await g.removeCampaignNegatives([{ campaign_id: '1', text: 'miễn phí', match_type: 'EXACT' }]);
    assert.equal(n.removed, 1); assert.deepEqual(calls.at(-1).body.operations, [{ remove: 'customers/1234567890/campaignCriteria/1~77' }]);
    const ads = await g.findAdsByUrl(['https://nhakhoa.vn/km']);
    assert.deepEqual(ads.map((a) => a.ad_id), ['99']);
    const r = await g.setAdsStatus(ads, 'PAUSED');
    assert.equal(r.done, 1); assert.equal(calls.at(-1).body.operations[0].update.resourceName, 'customers/1234567890/adGroupAds/11~99');
    await assert.rejects(g.setKeywordStatus('11; DROP', '1', 'PAUSED'), /Mã không hợp lệ/);
  } finally { globalThis.fetch = real; Object.assign(config.google, saved[0]); Object.assign(config.ads, saved[1]); g.resetTokenCache(); }
});

let server, base, cookie, sdb;
before(async () => {
  const db = sdb = openDb(':memory:');
  db.prepare("INSERT INTO ip_flags (ip, score, reasons, ad_clicks, status) VALUES ('9.9.9.9', 88, 'Click 5 lần trong 2 phút', 5, 'pending')").run();
  server = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});
after(() => server?.close());

test('[route] việc có nút sửa nhanh, xem trước, áp dụng, lịch sử', async () => {
  const H = { cookie, 'content-type': 'application/json' };
  const A = await (await fetch(base + '/api/actions', { headers: H })).json();
  const it = A.items.find((x) => x.key === 'ip_flags');
  assert.equal(it.fix.label, 'Chặn các IP này');
  const p = await (await fetch(base + '/api/fix/preview?key=ip_flags', { headers: H })).json();
  assert.equal(p.items[0].id, '9.9.9.9');
  const r = await (await fetch(base + '/api/fix/apply', { method: 'POST', headers: H, body: JSON.stringify({ key: 'ip_flags', ids: ['9.9.9.9'] }) })).json();
  assert.equal(r.ok, true);
  const h = await (await fetch(base + '/api/fix/history', { headers: H })).json();
  assert.equal(h.items[0].title, 'Chặn các IP này');
  assert.equal((await fetch(base + '/api/fix/preview?key=khong-co', { headers: H })).status, 400);
});

test('[UI] Việc cần làm: bấm ⚡ → xem trước có ô chọn → áp dụng → lịch sử có Hoàn tác', async (t) => {
  // tự gieo dữ liệu (CI chạy riêng test [UI])
  sdb.prepare("INSERT OR REPLACE INTO ip_flags (ip, score, reasons, ad_clicks, status) VALUES ('8.8.4.4', 91, 'Click 7 lần trong 3 phút', 7, 'pending')").run();
  await uiRun(t, async (newPage) => {
    const page = await newPage({ viewport: { width: 1280, height: 900 } });
    const [name, value] = cookie.split('=');
    await page.context().addCookies([{ name, value, url: base }]);
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(base + '/coach', { waitUntil: 'networkidle' });
    await page.locator('#list [data-a="fix"]').first().click();
    await page.waitForSelector('.ui-dlg .fx-row');
    const dlg = await page.locator('.ui-dlg').innerText();
    assert.match(dlg, /8\.8\.4\.4/); assert.match(dlg, /Hoàn tác được/);
    await page.locator('.ui-dlg #fxGo').click();
    await page.waitForSelector('#fixHist [data-undo]');
    assert.equal(sdb.prepare("SELECT status FROM ip_flags WHERE ip = '8.8.4.4'").get().status, 'approved');
    await page.locator('#fixHist [data-undo]').first().click();
    await page.locator('.ui-dlg button[data-v="1"]').click();
    await page.waitForFunction(() => /đã hoàn tác/.test(document.querySelector('#fixHist')?.innerText || ''));
    assert.equal(sdb.prepare("SELECT status FROM ip_flags WHERE ip = '8.8.4.4'").get().status, 'pending');
    assert.deepEqual(errs, []);
  });
});
