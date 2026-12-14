// Luồng tạo chiến dịch Search — 4 lỗi P1 (rà soát sau PR #111): mỗi test là test hồi quy cho đúng 1 lỗi.
// Chạy trên SQLite tạm trong bộ nhớ + Google Ads giả lập (không gọi Google thật).
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { makeSetup, FieldError } = await import('../src/setup.js');
const { makeCollector } = await import('../src/collector.js');
const { makeLeads } = await import('../src/leads.js');
const { makeSettings } = await import('../src/settings.js');
const { inScope } = await import('../src/scope.js');

const DAY = 86400_000;
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1';
const mkSettings = (init = {}) => { const m = new Map(Object.entries(init)); return { get: (k) => m.get(k), set: (o) => { for (const [k, v] of Object.entries(o)) m.set(k, String(v)); } }; };
const GOOD_AD = { headlines: ['Cầu nâng 1 trụ', 'Báo giá cầu nâng', 'Giao lắp toàn quốc'], descriptions: ['Cầu nâng 1 trụ chính hãng, bảo hành 12 tháng.', 'Nhận báo giá trong ngày, tư vấn miễn phí.'], path1: '', path2: '' };
const PLAN = (o = {}) => ({ name: 'Search – TMTC', budget: '500000', area: 'Hà Nội, Bắc Ninh', negatives: ['rửa xe gần đây'],
  groups: [{ name: 'Cầu nâng 1 trụ', final_url: 'https://tmtc.example/cau-nang-1-tru', keywords: [{ text: 'cầu nâng 1 trụ', match: 'PHRASE' }], ad: GOOD_AD }], ...o });
function geoApi(found) {
  const calls = [];
  return { calls,
    suggestGeo: async (names) => { calls.push(['geo', names]); return names.filter((n) => found[n]).map((n) => ({ rn: found[n], name: n, type: 'Province', q: n })); },
    createSearchCampaign: async (p) => { calls.push(['create', p]); return { ok: true, campaignId: '999', operations: 9 }; },
  };
}

test('P1-1 Địa bàn không khớp → báo lỗi tại trường "area" TRƯỚC khi tạo; chỉ toàn Việt Nam khi chọn rõ', async () => {
  const api = geoApi({ 'Hà Nội': 'geoTargetConstants/1001', 'Bắc Ninh': 'geoTargetConstants/1002' });
  const S = makeSetup({ db: openDb(':memory:'), settings: mkSettings(), isApi: () => true, api });
  // 1 tên không khớp → không gọi tạo, lỗi gắn đúng trường
  const e1 = await S.createCampaign(PLAN({ area: 'Hà Nội, Bắc Ninhh' })).catch((e) => e);
  assert.ok(e1 instanceof FieldError); assert.equal(e1.fields[0].field, 'area'); assert.match(e1.message, /Bắc Ninhh/);
  assert.ok(!api.calls.some((c) => c[0] === 'create'), 'không được tạo khi địa bàn không khớp');
  // để trống, không chọn toàn quốc → lỗi (trước đây tự rơi về toàn Việt Nam)
  const e2 = await S.createCampaign(PLAN({ area: '' })).catch((e) => e);
  assert.equal(e2.fields?.[0]?.field, 'area'); assert.match(e2.message, /Toàn Việt Nam/);
  // Google lỗi khi tra vùng → không tạo (trước đây: "để Việt Nam")
  const bad = { ...api, suggestGeo: async () => { throw new Error('quota'); } };
  const S2 = makeSetup({ db: openDb(':memory:'), settings: mkSettings(), isApi: () => true, api: bad });
  const e3 = await S2.createCampaign(PLAN()).catch((e) => e);
  assert.equal(e3.fields?.[0]?.field, 'area'); assert.ok(!api.calls.some((c) => c[0] === 'create'));
  // vừa chọn toàn quốc vừa nhập tỉnh → mâu thuẫn
  const e4 = await S.createCampaign(PLAN({ nationwide: true })).catch((e) => e);
  assert.equal(e4.fields?.[0]?.field, 'area');
  // khớp đủ → chỉ đúng các vùng đã khớp
  await S.createCampaign(PLAN());
  assert.deepEqual(api.calls.find((c) => c[0] === 'create')[1].geo, ['geoTargetConstants/1001', 'geoTargetConstants/1002']);
  // chọn rõ toàn Việt Nam
  api.calls.length = 0;
  const r = await S.createCampaign(PLAN({ area: '', nationwide: true }));
  assert.deepEqual(api.calls.find((c) => c[0] === 'create')[1].geo, []); assert.match(r.message, /Toàn Việt Nam/);
  // File Google Ads Editor cũng không tự điền "Vietnam"
  assert.throws(() => S.csv(PLAN({ area: '' })), /địa bàn/);
  assert.match(S.csv(PLAN({ area: '', nationwide: true })), /Vietnam/);
});

test('P1-2 Kiểm tra trước khi bật dùng kết quả còn hiệu lực của ĐÚNG từng URL trong chiến dịch', async () => {
  let t = Date.parse('2026-12-14T03:00:00Z');
  const html = '<html><head><meta name="viewport" content="width=device-width"><title>Cầu nâng</title><script src="https://ads.example/t.js"></script></head><body><h1>Cầu nâng 1 trụ</h1><a href="tel:0901234567">Gọi</a><form></form></body></html>';
  const down = new Set();
  const fetchImpl = async (u) => (down.has(new URL(u).pathname) ? new Response('lỗi', { status: 500 }) : new Response(html, { status: 200, headers: { 'content-type': 'text/html' } }));
  let adUrls = ['https://tmtc.example/cau-nang-1-tru', 'https://tmtc.example/phong-son'];
  const api = { fetchLaunchCheck: async () => ({ id: '999', name: 'Search – TMTC', status: 'PAUSED', bidding: 'TARGET_SPEND', budget: 500000, partners: false, display: false, geoType: 'PRESENCE',
    crit: { LOCATION: 1, LANGUAGE: 1, AD_SCHEDULE: 0, NEGATIVE: 3 }, assets: {}, accountAssets: {}, warnings: [],
    groups: adUrls.map((u, i) => ({ id: String(i), name: 'G' + i, status: 'ENABLED', keywords: 3, ads: [{ id: 'a' + i, status: 'ENABLED', approval: 'APPROVED', strength: 'GOOD', topics: [], url: u }] })) }) };
  const S = makeSetup({ db: openDb(':memory:'), settings: mkSettings(), isApi: () => true, api, fetchImpl, now: () => t });
  const lp = async () => (await S.launchCheck('999')).items.find((x) => x.key === 'landing');
  // Chỉ kiểm tra trang chủ / 1 URL → URL còn lại của chiến dịch chưa có kết quả → đỏ, không dùng "lần kiểm tra gần nhất"
  await S.landing({ urls: ['https://tmtc.example/cau-nang-1-tru'] });
  let L = await lp();
  assert.equal(L.level, 'bad'); assert.deepEqual(L.urls, ['https://tmtc.example/phong-son']);
  await S.landing({ urls: ['https://tmtc.example/phong-son/'] }); // khác dấu / cuối vẫn là cùng URL
  L = await lp(); assert.equal(L.level, 'ok', L.detail);
  // Kiểm tra lại 1 URL khác sau đó KHÔNG được ghi đè kết quả của URL trong chiến dịch
  await S.landing({ urls: ['https://tmtc.example/'] });
  assert.equal((await lp()).level, 'ok');
  // Đổi URL quảng cáo → URL mới phải kiểm tra lại
  adUrls = ['https://tmtc.example/cau-nang-1-tru', 'https://tmtc.example/thiet-bi-rua-xe'];
  L = await lp(); assert.equal(L.level, 'bad'); assert.deepEqual(L.urls, ['https://tmtc.example/thiet-bi-rua-xe']);
  // URL lỗi → đỏ, nêu đúng URL
  down.add('/thiet-bi-rua-xe'); await S.landing({ urls: ['https://tmtc.example/thiet-bi-rua-xe'] });
  L = await lp(); assert.equal(L.level, 'bad'); assert.match(L.detail, /thiet-bi-rua-xe/);
  down.clear(); await S.landing({ urls: ['https://tmtc.example/thiet-bi-rua-xe'] });
  assert.equal((await lp()).level, 'ok');
  // Kết quả quá 7 ngày → hết hiệu lực
  t += 8 * DAY;
  L = await lp(); assert.equal(L.level, 'bad'); assert.equal(L.urls.length, 2); assert.match(L.detail, /quá 7 ngày/);
  await assert.rejects(S.launch('999'), /lỗi đỏ/);
});

test('P1-3 Bài kiểm tra đo lường chỉ đạt khi sự kiện thuộc đúng mã phiên thử; lead thật cùng lúc vẫn ghi nhận bình thường', () => {
  const db = openDb(':memory:'), st = mkSettings(); let t = Date.now();
  const S = makeSetup({ db, settings: st, isApi: () => false, telegram: { enabled: () => false }, now: () => t });
  S.saveProfile({ website: 'https://tmtc.example', industry: 'cong-nghiep' });
  const r = S.startTest();
  const leads = makeLeads(db), c = makeCollector(db, { leads });
  // Khách thật vào và gửi form ngay sau khi bấm "Bắt đầu thử"
  t += 20_000;
  c.handle({ v: 2, type: 'pv', sid: 'real', vid: 'r', url: 'https://tmtc.example/cau-nang-1-tru' }, { ip: '2.2.2.2', userAgent: UA }, t);
  db.prepare("UPDATE sessions SET touches = 25, key_presses = 30, clicks = 3, duration_ms = 45000, max_scroll = 70 WHERE id = 'real'").run();
  t += 30_000;
  c.handle({ v: 2, type: 'conv', sid: 'real', name: 'form_submit', eid: 'R1', lead: { name: 'Trần Văn Bình', phone: '0912345678', message: 'Báo giá cầu nâng 1 trụ' } }, { ip: '2.2.2.2', userAgent: UA }, t);
  const real = db.prepare("SELECT * FROM leads WHERE session_id = 'real'").get();
  assert.ok(real, 'lead thật vẫn được ghi nhận'); assert.notEqual(real.status, 'junk');
  let T = S.tracking();
  assert.notEqual(T.items.find((x) => x.key === 'test').status, 'ok', 'lead thật không làm bài thử đạt');
  assert.match(T.items.find((x) => x.key === 'test').detail, /không thuộc phiên thử/);
  assert.equal(T.golive.passed, false); assert.equal(T.golive.steps.find((x) => x.key === 'conv').status, 'wait');
  // Mã khác (ag_test=ABC1234 khi mã thật là ABC123) không được tính
  db.prepare('INSERT INTO sessions (id, landing_url, started_at) VALUES (?, ?, ?)').run('near', `https://tmtc.example/?ag_test=${r.code}9`, t);
  db.prepare("INSERT INTO conversions (session_id, name, created_at) VALUES ('near', 'call_click', ?)").run(t);
  assert.equal(S.tracking().golive.steps.find((x) => x.key === 'conv').status, 'wait');
  // Phiên thử đúng mã → đạt
  t += 10_000;
  c.handle({ v: 2, type: 'pv', sid: 'tst', vid: 't', url: `https://tmtc.example/?ag_test=${r.code}` }, { ip: '3.3.3.3', userAgent: UA }, t);
  db.prepare("UPDATE sessions SET touches = 25, key_presses = 30, clicks = 3, duration_ms = 45000, max_scroll = 70 WHERE id = 'tst'").run();
  t += 30_000;
  c.handle({ v: 2, type: 'conv', sid: 'tst', name: 'form_submit', eid: 'T1', lead: { name: 'Nguyễn Thử', phone: '0901234567', message: 'Thử' } }, { ip: '3.3.3.3', userAgent: UA }, t);
  T = S.tracking();
  assert.equal(T.items.find((x) => x.key === 'test').status, 'ok'); assert.match(T.items.find((x) => x.key === 'test').detail, /phiên thử: form_submit ×1/);
  assert.equal(T.golive.steps.find((x) => x.key === 'conv').status, 'ok');
  // Dọn dữ liệu thử chỉ đụng phiên thử, lead thật giữ nguyên
  S.cleanTest();
  assert.equal(db.prepare('SELECT status FROM leads WHERE id = ?').get(real.id).status, real.status);
  assert.equal(db.prepare("SELECT status FROM leads WHERE session_id = 'tst'").get().status, 'junk');
});

test('P1-4 Sau khi Google xác nhận tạo: gắn mã chiến dịch với đúng dự án + tài khoản, hiện ở bước Kiểm tra & bật', async () => {
  const db = openDb(':memory:'), st = makeSettings(db);
  st.set({ 'ads.customerId': '1234567890', 'ads.campaigns': '111' });
  assert.equal(inScope('999'), false, 'trước khi tạo: 999 ngoài phạm vi dự án');
  const api = { ...geoApi({ 'Hà Nội': 'geoTargetConstants/1001', 'Bắc Ninh': 'geoTargetConstants/1002' }),
    listPausedSearch: async () => [{ id: '999', name: 'Search – TMTC', budget: 500000 }, { id: '555', name: 'Của dự án khác', budget: 1 }].filter((c) => inScope(c.id)) };
  const S = makeSetup({ db, settings: st, isApi: () => true, api });
  await S.createCampaign(PLAN());
  assert.equal(st.get('ads.campaigns'), '111,999'); assert.equal(inScope('999'), true);
  const L = await S.launchList();
  assert.deepEqual(L.campaigns.map((c) => [c.id, c.fromSetup]), [['999', true]]);
  assert.equal(L.created[0].customer_id, '1234567890');
  // Đổi sang tài khoản Ads khác → danh sách "tạo ở đây" không lẫn chiến dịch của tài khoản cũ
  st.set({ 'ads.customerId': '2222222222' });
  assert.equal((await S.launchList()).created.length, 0);
  st.set({ 'ads.customerId': '', 'ads.campaigns': '' });
});
