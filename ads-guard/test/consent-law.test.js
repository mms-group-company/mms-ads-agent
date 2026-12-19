// Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15 + Nghị định 356/2025: banner đồng ý có sẵn trong t.js (2 nút ngang nhau,
// không chọn sẵn), nhật ký đồng ý lưu thời điểm + nội dung đã đồng ý, rút lại đồng ý, cảnh báo khi chưa xin đồng ý
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { makeSettings } = await import('../src/settings.js');
const { makePrivacy, maskIp, CONSENT_TEXT } = await import('../src/privacy.js');
const { makeCollector } = await import('../src/collector.js');
const { makeMeasureCheck } = await import('../src/measurecheck.js');
const { createServer } = await import('../src/server.js');
const { uiRun } = await import('./ui.js');

const fresh = () => { const db = openDb(':memory:'); return { db, settings: makeSettings(db) }; };

test('Chế độ banner: cấu hình gửi cho t.js gồm phiên bản lời xin đồng ý; đổi lời → phiên bản mới', () => {
  const { db, settings } = fresh();
  const pv = makePrivacy({ db, settings });
  assert.equal(pv.trackerConfig(), null, 'mặc định không gửi gì');
  assert.throws(() => pv.saveCfg({ consent: 'banner', policyUrl: 'javascript:alert(1)' }), /https/);
  assert.throws(() => pv.saveCfg({ bannerText: 'x'.repeat(401) }), /400/);
  pv.saveCfg({ consent: 'banner', policyUrl: 'https://nhakhoa.vn/chinh-sach' });
  const t1 = pv.trackerConfig();
  assert.equal(t1.c, 'banner'); assert.equal(t1.bt, CONSENT_TEXT); assert.equal(t1.pu, 'https://nhakhoa.vn/chinh-sach');
  assert.match(t1.cv, /^[0-9a-f]{10}$/);
  pv.saveCfg({ bannerText: '  Chúng tôi dùng   cookie. Đồng ý không? ' });
  const t2 = pv.trackerConfig();
  assert.equal(t2.bt, 'Chúng tôi dùng cookie. Đồng ý không?');
  assert.notEqual(t2.cv, t1.cv, 'đổi lời → hỏi lại khách');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM consent_texts').get().n, 2, 'lưu mọi lời đã dùng');
  pv.saveCfg({ consent: 'required' });
  assert.equal(pv.trackerConfig().cv, undefined, 'chế độ khác không có banner');
});

test('Nhật ký đồng ý: IP rút gọn, đếm 30 ngày, CSV có nội dung đã đồng ý, xoá theo yêu cầu thì xoá cả nhật ký', () => {
  const { db, settings } = fresh();
  const pv = makePrivacy({ db, settings });
  pv.saveCfg({ consent: 'banner' });
  const cv = pv.trackerConfig().cv;
  assert.equal(maskIp('113.161.5.77'), '113.161.5.0');
  assert.equal(maskIp('2405:4802:1:2:3::9'), '2405:4802:1::');
  assert.equal(pv.recordConsent({ choice: 1 }, '1.2.3.4'), false, 'thiếu mã khách → bỏ');
  pv.recordConsent({ vid: 'v1', sid: 's1', choice: 1, src: 'banner', cv, url: 'https://nhakhoa.vn/' }, '113.161.5.77');
  pv.recordConsent({ vid: 'v2', sid: 's2', choice: 0, src: 'banner', cv, url: 'https://nhakhoa.vn/' }, '14.1.2.3');
  pv.recordConsent({ vid: 'v3', choice: 1, src: 'hack' }, '14.1.2.4');
  const rows = db.prepare('SELECT * FROM consent_log ORDER BY id').all();
  assert.equal(rows.length, 3);
  assert.equal(rows[0].ip, '113.161.5.0', 'không lưu IP đầy đủ');
  assert.equal(rows[2].source, 'api', 'nguồn lạ → api');
  const st = pv.status().consent;
  assert.deepEqual(st.d30, { yes: 2, no: 1 });
  const csv = pv.consentCsv();
  assert.match(csv, /dong_y/); assert.match(csv, /tu_choi/);
  assert.ok(csv.includes(CONSENT_TEXT), 'CSV ghi đúng lời khách đã thấy');
  // Khách v1 yêu cầu xoá dữ liệu
  db.prepare("INSERT INTO leads (visitor_id, name, phone, created_at, quality, status) VALUES ('v1', 'Chị Hoa', '0912345678', ?, 'ok', 'new')").run(Date.now());
  const r = pv.erase('0912345678', 'Chủ');
  assert.ok(r.deleted >= 1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM consent_log WHERE visitor_id = 'v1'").get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM consent_log').get().n, 2);
  // Tự xoá: nhật ký đồng ý giữ ít nhất 3 năm
  db.prepare("UPDATE consent_log SET at = ? WHERE visitor_id = 'v2'").run(Date.now() - 1200 * 86400_000);
  db.prepare("UPDATE consent_log SET at = ? WHERE visitor_id = 'v3'").run(Date.now() - 800 * 86400_000);
  pv.prune(Date.now(), { force: true });
  assert.deepEqual(db.prepare('SELECT visitor_id FROM consent_log').all().map((x) => x.visitor_id), ['v3']);
});

test('Collector: sự kiện consent chỉ ghi nhật ký, không mở phiên', () => {
  const { db } = fresh();
  const got = [];
  const col = makeCollector(db, { consent: (ev, ip) => got.push([ev.choice, ip]) });
  assert.deepEqual(col.handle({ type: 'consent', sid: 's9', vid: 'v9', choice: 1 }, { ip: '1.2.3.4', userAgent: 'x' }), { ok: true });
  assert.deepEqual(got, [[1, '1.2.3.4']]);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sessions').get().n, 0);
});

test('Kiểm tra đo lường: chưa xin đồng ý → việc cần làm; bật banner → không báo', async () => {
  const run = async (consent, html) => {
    const db = openDb(':memory:');
    db.prepare("INSERT INTO sessions (id, gclid, landing_url, started_at, last_seen_at, finalized) VALUES ('s1','G1','https://nhakhoa.vn/?gclid=G1',?,?,1)").run(Date.now(), Date.now());
    const m = new Map(), settings = { get: (k) => m.get(k) ?? null, set: (o) => { for (const [k, v] of Object.entries(o)) m.set(k, String(v)); } };
    const mc = makeMeasureCheck({ db, settings, fetchImpl: async () => new Response(html, { status: 200 }), consentMode: () => consent });
    return mc.run({ force: true });
  };
  const PAGE = '<html><head><script src="https://guard.example/t.js"></script></head><body>x</body></html>';
  const off = await run('off', PAGE);
  const iss = off.issues.find((i) => i.key === 'mc_consent');
  assert.ok(iss, 'báo chưa xin đồng ý');
  assert.match(iss.title, /91\/2025/);
  const on = await run('banner', PAGE);
  assert.ok(!on.issues.some((i) => i.key === 'mc_consent'));
  assert.equal(on.site.agBanner, true, 'kiểm tra website coi banner của Ads Guard là đã có đồng ý');
});

let server, base, owner, A, rootDb;
before(async () => {
  rootDb = openDb(':memory:');
  server = createServer(rootDb, { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  owner = (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) })).headers.get('set-cookie').split(';')[0];
  A = server.clients.create({ name: 'Khách Đồng Ý', website: 'dy.vn' });
});
after(() => server.close());
const api = (p, body) => fetch(base + p, body === undefined ? { headers: { cookie: owner } } : { method: 'POST', headers: { cookie: owner, 'content-type': 'application/json', origin: base }, body: JSON.stringify(body) });

test('API: lưu chế độ banner, t.js nhận cấu hình, tải CSV nhật ký đồng ý', async () => {
  const pre = `/c/${A.slug}`;
  const r = await (await api(pre + '/api/privacy/config', { consent: 'banner', policyUrl: 'https://dy.vn/bao-mat' })).json();
  assert.equal(r.config.consent, 'banner');
  const js = await (await fetch(base + pre + '/t.js')).text();
  const cfg = JSON.parse(/var CFG = (.*?) \|\| \{\};/.exec(js)[1]);
  assert.equal(cfg.priv.c, 'banner'); assert.equal(cfg.priv.pu, 'https://dy.vn/bao-mat'); assert.ok(cfg.priv.cv);
  const st = await (await api(pre + '/api/privacy')).json();
  assert.deepEqual(st.consent.d30, { yes: 0, no: 0 });
  const csv = await api(pre + '/api/privacy/consent.csv');
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-disposition'), /nhat-ky-dong-y/);
  assert.match(await csv.text(), /thoi_gian,ma_khach,lua_chon/);
  assert.equal((await fetch(base + pre + '/api/privacy/consent.csv')).status === 200, false, 'chưa đăng nhập không tải được');
});

test('[UI] Banner đồng ý: chưa bấm thì không dấu vân tay; Đồng ý → ghi nhật ký + gửi dấu vân tay; tải lại không hỏi lại; rút lại đồng ý', async (t) => {
  await uiRun(t, async (newPage) => {
    const pre = ''; // dự án gốc: nhận sự kiện từ mọi tên miền (khách hàng con chỉ nhận từ website của khách)
    await api(pre + '/api/privacy/config', { consent: 'banner', policyUrl: 'https://dy.vn/bao-mat', bannerText: 'Cho phép đo lường quảng cáo?' });
    const page = await newPage();
    const events = [];
    await page.route(base + '/__site', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><html><head><meta charset="utf-8"></head><body><p>Trang</p>
      <script src="${base}${pre}/t.js"></script></body></html>` }));
    page.on('request', (r) => { if (r.url().endsWith('/collect') && r.method() === 'POST') { try { events.push(JSON.parse(r.postData())); } catch { /* bỏ */ } } });
    await page.goto(base + '/__site');
    await page.waitForSelector('#ag-consent', { timeout: 5000 });
    assert.equal(await page.textContent('#ag-consent div'), 'Cho phép đo lường quảng cáo?');
    assert.equal(await page.getAttribute('#ag-consent a', 'href'), 'https://dy.vn/bao-mat');
    const labels = await page.$$eval('#ag-consent button', (b) => b.map((x) => x.textContent));
    assert.deepEqual(labels, ['Từ chối', 'Đồng ý'], '2 nút, không chọn sẵn');
    await page.waitForTimeout(300);
    assert.equal(events.find((e) => e.type === 'pv').fingerprint, '', 'chưa đồng ý → không dấu vân tay');
    await page.click('#ag-consent button:nth-of-type(2)');
    await page.waitForTimeout(500);
    assert.equal(await page.$('#ag-consent'), null, 'banner đóng');
    const c = events.find((e) => e.type === 'consent');
    assert.equal(c.choice, 1); assert.equal(c.src, 'banner'); assert.ok(c.cv);
    assert.ok(events.some((e) => e.type === 'hb' && e.fingerprint), 'đồng ý → gửi bổ sung dấu vân tay');
    assert.equal(rootDb.prepare('SELECT COUNT(*) n FROM consent_log WHERE choice = 1').get().n, 1, 'máy chủ ghi nhật ký');
    assert.ok(await page.evaluate(() => document.cookie.includes('_ag_vid=')), 'đồng ý → có cookie lâu dài');
    await page.reload();
    await page.waitForTimeout(500);
    assert.equal(await page.$('#ag-consent'), null, 'đã chọn → không hỏi lại');
    // Rút lại đồng ý qua link "Cài đặt cookie"
    await page.evaluate(() => window.adsGuard('consentBanner'));
    await page.click('#ag-consent button:nth-of-type(1)');
    await page.waitForTimeout(400);
    assert.ok(!(await page.evaluate(() => document.cookie.includes('_ag_vid='))), 'từ chối → xoá cookie lâu dài');
    assert.equal(rootDb.prepare('SELECT COUNT(*) n FROM consent_log WHERE choice = 0').get().n, 1);
  });
});
