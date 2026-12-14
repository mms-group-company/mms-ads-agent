// Luồng tạo chiến dịch Search — 2 lỗi P2: (1) ngân sách / mẫu quảng cáo phải báo lỗi tại đúng trường TRƯỚC khi gửi Google,
// (2) Google Ads Script gỡ IP thành công 1 phần phải giữ phần lỗi để thử lại, chỉ báo hoàn tất khi mọi lượt đã xác nhận / đối soát.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { makeSetup, FieldError } = await import('../src/setup.js');
const { makeAdsScript } = await import('../src/adsScript.js');
const { applyUnblockResults, UNBLOCK_MAX_TRIES } = await import('../src/ipblocks.js');

const mkSettings = (init = {}) => { const m = new Map(Object.entries(init)); return { get: (k) => m.get(k), set: (o) => { for (const [k, v] of Object.entries(o)) m.set(k, String(v)); } }; };
const AD = { headlines: ['Cầu nâng 1 trụ', 'Báo giá cầu nâng', 'Giao lắp toàn quốc'], descriptions: ['Cầu nâng 1 trụ chính hãng, bảo hành 12 tháng.', 'Nhận báo giá trong ngày, tư vấn miễn phí.'] };
const GROUP = (o = {}) => ({ name: 'Cầu nâng 1 trụ', final_url: 'https://tmtc.example/cau-nang-1-tru', keywords: [{ text: 'cầu nâng 1 trụ', match: 'PHRASE' }], ad: AD, ...o });
const PLAN = (o = {}) => ({ name: 'Search – TMTC', budget: '500000', area: 'Hà Nội', groups: [GROUP()], ...o });

test('P2-1 Ngân sách thiếu / không hợp lệ và nhóm thiếu mẫu quảng cáo → lỗi tại đúng trường, không gửi sang Google', async () => {
  const calls = [];
  const api = { suggestGeo: async (n) => n.map((x) => ({ rn: 'geoTargetConstants/1', name: x, q: x })), createSearchCampaign: async (p) => { calls.push(p); return { ok: true, campaignId: '1' }; } };
  const S = makeSetup({ db: openDb(':memory:'), settings: mkSettings(), isApi: () => true, api });
  const fieldsOf = async (plan) => { const e = await S.createCampaign(plan).catch((x) => x); assert.ok(e instanceof FieldError, String(e)); return e.fields; };
  // Trước đây: ngân sách trống / chữ → âm thầm thành 10.000 ₫; nhóm không có mẫu quảng cáo vẫn được tạo
  assert.deepEqual((await fieldsOf(PLAN({ budget: '' }))).map((x) => x.field), ['budget']);
  assert.match((await fieldsOf(PLAN({ budget: 'năm trăm' })))[0].message, /không hợp lệ/);
  assert.match((await fieldsOf(PLAN({ budget: '5000' })))[0].message, /tối thiểu 10\.000/);
  assert.match((await fieldsOf(PLAN({ budget: '-200000' })))[0].message, /không hợp lệ/);
  assert.deepEqual((await fieldsOf(PLAN({ groups: [GROUP(), GROUP({ name: 'Phòng sơn', ad: null })] }))).map((x) => x.field), ['groups.1.ad']);
  assert.deepEqual((await fieldsOf(PLAN({ groups: [GROUP({ ad: { headlines: ['Một tiêu đề'], descriptions: [] } })] }))).map((x) => x.field), ['groups.0.ad']);
  // Tiêu đề quá 30 ký tự: trước đây bị bỏ âm thầm → giờ báo đúng dòng
  const long = await fieldsOf(PLAN({ groups: [GROUP({ ad: { ...AD, headlines: [...AD.headlines, 'Tiêu đề này dài hơn ba mươi ký tự nhiều'] } })] }));
  assert.deepEqual(long.map((x) => x.field), ['groups.0.ad.headlines.3']);
  // Gom mọi lỗi 1 lần (không bắt sửa từng lỗi)
  const many = await fieldsOf(PLAN({ budget: '', groups: [GROUP({ final_url: 'tmtc', ad: null }), GROUP({ keywords: [] })] }));
  assert.deepEqual(many.map((x) => x.field).sort(), ['budget', 'groups.0.ad', 'groups.0.final_url', 'groups.1.keywords']);
  assert.equal(calls.length, 0, 'không gửi gì sang Google khi còn lỗi');
  // File Google Ads Editor cũng soát như vậy
  assert.throws(() => S.csv(PLAN({ budget: '' })), (e) => e.fields?.[0]?.field === 'budget');
  await S.createCampaign(PLAN({ budget: '500.000 ₫' }));
  assert.equal(calls[0].budget, 500000);
});

// Chạy đúng hàm unblockIps() của Google Ads Script trong môi trường giả lập
function runScriptUnblock({ blocks, items, fail = () => false, timeLeft = () => true }) {
  const code = makeAdsScript({ db: openDb(':memory:'), settings: mkSettings({ adsScriptKey: 'k' }) }).code('https://ads.example');
  const posted = [], removedOps = [];
  const ctx = { Logger: { log: () => {} }, AdsApp: {}, UrlFetchApp: {}, Utilities: {} };
  vm.createContext(ctx); vm.runInContext(code, ctx);
  Object.assign(ctx, {
    customerId: () => '1', loadIpBlocks: () => blocks.slice(), timeOk: timeLeft,
    call: (path, method, body) => { if (method === 'get') return { items, sig: '', scope: null }; posted.push(body); return { ok: true }; },
    runOps: (ops) => ops.map((o) => { const rn = o.campaignCriterionOperation.remove; removedOps.push(rn); return fail(rn) ? { ok: false, err: 'INTERNAL_ERROR' } : { ok: true }; }),
  });
  ctx.unblockIps();
  return { results: posted.flatMap((b) => b.results), removedOps };
}

test('P2-2 Script gỡ IP thành công 1 phần → giữ phần lỗi để thử lại; chỉ báo hoàn tất khi mọi lượt đã xác nhận hoặc đối soát', () => {
  const db = openDb(':memory:'), now = Date.now();
  const B = (c, ip, k) => ({ campaign_id: c, campaign_name: 'C' + c, ip, criterion_id: k });
  const blocks = [B('11', '1.1.1.1', '1'), B('22', '1.1.1.1', '2'), B('11', '2.2.2.2', '3'), B('22', '2.2.2.2', '4')];
  const ins = db.prepare("INSERT INTO ads_ip_blocks (campaign_id, campaign_name, channel, status, ip, criterion_id, seen_at, first_seen) VALUES (?,?,'SEARCH','ENABLED',?,?,?,0)");
  for (const b of blocks) ins.run(b.campaign_id, b.campaign_name, b.ip, b.criterion_id, now);
  db.prepare("INSERT INTO ip_flags (ip, score, reasons, ad_clicks, sessions, first_seen, last_seen, status, decided_at) VALUES ('1.1.1.1', 80, '[]', 1, 1, ?, ?, 'pushed', ?)").run(now, now, now);
  const q = (ip, c = null) => Number(db.prepare("INSERT INTO ip_unblock_queue (ip, campaign_id, status, created_at, by) VALUES (?, ?, 'queued', ?, 'Sếp')").run(ip, c, now).lastInsertRowid);
  const row = (id) => db.prepare('SELECT * FROM ip_unblock_queue WHERE id = ?').get(id);

  // (a) Gỡ TẤT CẢ: 1 lượt lỗi (chiến dịch 22 của 2.2.2.2) — trước đây báo "done" vì đã gỡ được > 0 lượt
  const all = q('*');
  let S = runScriptUnblock({ blocks, items: [{ id: all, ip: '*', campaign_id: null }], fail: (rn) => rn.endsWith('/22~4') });
  assert.equal(S.results[0].failed, 1); assert.equal(S.results[0].ok, false);
  applyUnblockResults(db, S.results, now);
  assert.equal(row(all).status, 'queued', 'còn lượt lỗi → giữ lệnh'); assert.equal(row(all).attempts, 1); assert.ok(row(all).next_at > now);
  assert.match(row(all).result, /Gỡ được 3 lượt, còn 1 lượt lỗi/);
  assert.deepEqual(db.prepare('SELECT campaign_id, ip FROM ads_ip_blocks').all().map((r) => `${r.campaign_id}|${r.ip}`), ['22|2.2.2.2'], 'phần đã gỡ được ghi nhận');
  // Lần chạy sau: Script chỉ còn thấy phần lỗi trên Google Ads → gỡ nốt → hoàn tất
  S = runScriptUnblock({ blocks: [B('22', '2.2.2.2', '4')], items: [{ id: all, ip: '*', campaign_id: null }] });
  assert.equal(JSON.stringify(S.removedOps), JSON.stringify(['customers/1/campaignCriteria/22~4']));
  applyUnblockResults(db, S.results, now + 120_000);
  assert.equal(row(all).status, 'done');
  // Script cũ (≤ 18, không gửi "failed") vẫn được nhận ra qua chữ "Lỗi:"
  const old = q('*');
  applyUnblockResults(db, [{ id: old, ok: true, removedBy: {}, message: 'Đã bỏ chặn 3/4 lượt IP (Google Ads Script). Lỗi: 2.2.2.2 / C22: INTERNAL_ERROR' }], now);
  assert.equal(row(old).status, 'queued');

  // (b) Gỡ 1 IP: Script báo ok nhưng Ads Guard còn thấy IP ở chiến dịch khác → chưa báo hoàn tất, chờ đối soát
  for (const b of blocks.filter((x) => x.ip === '1.1.1.1')) ins.run(b.campaign_id, b.campaign_name, b.ip, b.criterion_id, now);
  db.prepare("UPDATE ip_flags SET status = 'pushed', push_result = NULL WHERE ip = '1.1.1.1'").run();
  const one = q('1.1.1.1');
  applyUnblockResults(db, [{ id: one, ok: true, removed: ['11'], failed: 0, message: 'Đã bỏ chặn trên 1/1 chiến dịch' }], now);
  assert.equal(row(one).status, 'queued'); assert.match(row(one).result, /chờ đối soát/);
  assert.equal(db.prepare("SELECT status FROM ip_flags WHERE ip = '1.1.1.1'").get().status, 'pushed', 'chưa báo đã bỏ chặn');
  // Lần sau Script đọc danh sách thật: IP không còn bị chặn ở đâu → đối soát xong
  S = runScriptUnblock({ blocks: [], items: [{ id: one, ip: '1.1.1.1', campaign_id: null }] });
  assert.equal(S.results[0].none, true);
  applyUnblockResults(db, S.results, now + 120_000);
  assert.equal(row(one).status, 'done');
  assert.equal(db.prepare("SELECT status FROM ip_flags WHERE ip = '1.1.1.1'").get().status, 'rejected');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM ads_ip_blocks WHERE ip = '1.1.1.1'").get().n, 0);

  // (c) Gỡ 1 IP thành công 1 phần trong Script → giữ lệnh, đủ lần thì dừng (không báo xong)
  ins.run('11', 'C11', '3.3.3.3', '5', now); ins.run('22', 'C22', '3.3.3.3', '6', now);
  const p = q('3.3.3.3');
  S = runScriptUnblock({ blocks: [B('11', '3.3.3.3', '5'), B('22', '3.3.3.3', '6')], items: [{ id: p, ip: '3.3.3.3', campaign_id: null }], fail: (rn) => rn.endsWith('/22~6') });
  assert.equal(JSON.stringify([S.results[0].ok, S.results[0].failed, S.results[0].removed]), JSON.stringify([false, 1, ['11']]));
  applyUnblockResults(db, S.results, now);
  assert.equal(row(p).status, 'queued'); assert.match(row(p).result, /Gỡ được 1 chiến dịch/);
  for (let i = 1; i < UNBLOCK_MAX_TRIES; i++) applyUnblockResults(db, [{ id: p, ok: false, removed: [], failed: 1, message: 'Lỗi: C22' }], now);
  assert.equal(row(p).status, 'failed');
});
