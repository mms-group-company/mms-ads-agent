// 🔬 Đợt 5 — phần ghép chung: mô-đun lỗi không làm hỏng báo cáo, bảng 🧩 có cột lead chín, nguồn Cơ hội chỉ chạy đúng mục, bản tin không vỡ HTML, route giao diện
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { makeSettings } = await import('../src/settings.js');
const { makeKpi, METRICS } = await import('../src/kpi.js');
const { MODS } = await import('../src/cro5/index.js');
const { makeRange, vnDate } = await import('../src/range.js');

const D = 86400_000, NOW = Date.now();
const day = (n) => vnDate(NOW - n * D);
const startOf = (d) => Date.parse(d + 'T00:00:00+07:00');

// 150 ngày: chiến dịch "A <b>&" (tên có ký tự HTML), mỗi ngày 2 khách qua quảng cáo; 1/4 chốt sau 5 ngày, phần còn lại "Đã liên hệ"
function seed(db) {
  const ad = db.prepare('INSERT INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  const gm = db.prepare('INSERT INTO gclid_map (gclid, date, campaign_id, campaign_name) VALUES (?,?,?,?)');
  const ld = db.prepare("INSERT INTO leads (gclid, created_at, quality, status, value, won_at, updated_at, assigned_to) VALUES (?,?,'ok',?,?,?,?,'Lan')");
  let n = 0;
  for (let i = 1; i <= 150; i++) {
    ad.run(day(i), '111', 'A <b>&', 'SEARCH', 'ENABLED', 1000, 30, 400000, 2, 0, 0, 0);
    for (let k = 0; k < 2; k++) {
      const g = 'g' + n, t = startOf(day(i)) + (9 + k) * 3600_000, won = n % 4 === 0;
      gm.run(g, day(i), '111', 'A <b>&');
      ld.run(g, t, won ? 'won' : 'contacted', won ? 5_000_000 : 0, won ? t + 5 * D : null, won ? t + 5 * D : t + 3600_000);
      n++;
    }
  }
}
const mk = () => { const db = openDb(':memory:'); const settings = makeSettings(db); return { db, settings, kpi: makeKpi({ db, settings }) }; };

test('mọi mục đợt 5 có trong báo cáo, chỉ số mới có trong bảng 📐 (80 chỉ số)', () => {
  const { kpi } = mk();
  const rp = kpi.cro(makeRange(day(30), day(1)));
  for (const m of MODS) assert.ok(rp[m.KEY] && typeof rp[m.KEY] === 'object', `thiếu ${m.KEY}`);
  assert.equal(Object.keys(METRICS).length, 80);
  for (const id of ['misled_spend', 'broad_cpl', 'off_hours', 'off_wait', 'call_connect', 'abandon_back', 'mature_roas', 'stuck_leads']) assert.ok(METRICS[id], id);
});

test('🧩 theo chiến dịch: có đơn dự kiến thêm + ROAS khi chín; nguồn Cơ hội chạy riêng từng mục', () => {
  const { db, kpi } = mk(); seed(db);
  const R = makeRange(day(20), day(1));
  const mat = kpi.croModuleOnly('maturity', R);
  assert.equal(mat.ready, true, 'đủ đơn để tính chu kỳ chốt');
  const c = kpi.breakdown(R, 'campaign');
  const row = c.rows.find((r) => r.id === '111');
  assert.ok(row, 'có dòng chiến dịch');
  assert.ok(row.expWon > 0, 'lead "Đã liên hệ" gần đây có đơn dự kiến thêm');
  assert.ok(row.roasMature >= row.roas || row.roas == null, 'ROAS khi chín ≥ ROAS hiện tại');
  assert.ok(['wait', 'ok', 'loss', 'few', 'noval'].includes(row.matLabel));
  assert.ok(c.total.expWon > 0);
  // thiết bị / kênh không có cột lead chín
  assert.equal(kpi.breakdown(R, 'device').rows.some((r) => r.matLabel), false);
  // nguồn Cơ hội: mục không có trong danh sách → chưa sẵn sàng, không lỗi
  assert.deepEqual(kpi.croModuleOnly('khong-co', R), { ready: false });
  assert.equal(typeof kpi.campaigns(R).ready, 'boolean');
});

test('bản tin thứ Hai: ghi chú / trang do người dùng nhập có ký tự HTML được thoát', () => {
  const { db, settings, kpi } = mk();
  const ad = db.prepare('INSERT INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  const ses = db.prepare("INSERT INTO sessions (id, visitor_id, gclid, landing_url, device, started_at, max_scroll, duration_ms, webdriver, fraud_score) VALUES (?,?,?,'https://x.vn/a','mobile',?,80,40000,0,0)");
  const ld = db.prepare("INSERT INTO leads (session_id, created_at, quality, status) VALUES (?,?,'ok','new')");
  let n = 0;
  for (let i = 1; i <= 40; i++) {
    ad.run(day(i), '1', 'A', 'SEARCH', 'ENABLED', 1000, 30, 400000, 2, 0, 0, 0);
    for (let k = 0; k < 40; k++) { const id = 's' + n++, t = startOf(day(i)) + 10 * 3600_000 + k * 60000; ses.run(id, 'v' + n, 'g' + n, t); if (k < (i > 20 ? 6 : 1)) ld.run(id, t + 1000); }
  }
  settings.set({ cro_changes: JSON.stringify([{ id: 1, date: day(20), page: '*', note: 'Sửa <nút> & form', by: 'x', at: 0 }]) });
  const w = kpi.croWeekly(NOW);
  assert.ok(w.includes('Sửa &lt;nút&gt; &amp; form'), 'ghi chú được thoát HTML');
  assert.ok(!w.includes('<nút>'));
});

test('route /cro5/<tên>.js: phục vụ đúng file, chặn đường dẫn lạ', async () => {
  process.env.ADMIN_PASSWORD = 'matkhau-test-1';
  const { createServer } = await import('../src/server.js');
  const db = openDb(':memory:');
  const s = createServer(db, { sync: async () => {}, background: false });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${s.address().port}`;
  try {
    for (const m of ['campaigns', 'matchtypes', 'offhours', 'points', 'abandon', 'maturity']) {
      const r = await fetch(`${base}/cro5/${m}.js`);
      assert.equal(r.status, 200, m);
      assert.match(r.headers.get('content-type'), /javascript/);
      assert.match(await r.text(), /window\.CRO5/);
    }
    assert.equal((await fetch(`${base}/cro5/khong-co.js`)).status, 404);
    for (const bad of ['/cro5/..%2Fkpi.html', '/cro5/../server.js', '/cro5/A.js', '/cro5/x.json']) assert.notEqual((await fetch(base + bad)).status, 200, bad);
    // trang Website (tab Rơi khách ở đâu) có đủ ô cho 6 mục
    const html = (await import('node:fs')).readFileSync(new URL('../public/convert.html', import.meta.url), 'utf8');
    for (const m of ['campaigns', 'matchtypes', 'offhours', 'points', 'abandon', 'maturity']) { assert.ok(html.includes(`id="slot-${m}"`), m); assert.ok(html.includes(`/cro5/${m}.js`), m); }
  } finally { s.close(); }
});

test('danh sách khách: ?order=old đưa lead cũ nhất lên đầu (link lead treo từ ⏳)', async () => {
  const { makeLeads } = await import('../src/leads.js');
  const db = openDb(':memory:'), leads = makeLeads(db);
  const ins = db.prepare("INSERT INTO leads (created_at, quality, status) VALUES (?, 'ok', 'contacted')");
  for (const n of [100, 5, 40]) ins.run(NOW - n * D);
  const days = 365;
  const newest = leads.list({ days, status: 'contacted' }).items.map((x) => Math.round((NOW - x.created_at) / D));
  const oldest = leads.list({ days, status: 'contacted', old: true }).items.map((x) => Math.round((NOW - x.created_at) / D));
  assert.deepEqual(newest, [5, 40, 100]);
  assert.deepEqual(oldest, [100, 40, 5]);
});
