// Chặn SSRF ở các chỗ tải trang theo địa chỉ do người dùng / khách truy cập đưa vào (rà soát 12/2026):
// quét mã theo dõi (landing_url từ /collect), giám sát website, kiểm tra trang đích, kiểm tra website Zalo,
// và safeFetch không cho qua khi tra DNS lỗi / quá giờ.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { makeSettings } = await import('../src/settings.js');
const { makeChannels } = await import('../src/channels.js');
const { makeMonitor, monitorTargets } = await import('../src/monitor.js');
const { makeSetup } = await import('../src/setup.js');
const { makeZaloRot } = await import('../src/zalorot.js');
const { resolvesPublic, _setLookup } = await import('../src/safefetch.js');
const { config } = await import('../src/config.js');

// evil.example trỏ về địa chỉ metadata của máy chủ đám mây; tên khác → IP công khai
const lookup = async (h) => [{ address: h.endsWith('evil.example') ? '169.254.169.254' : '198.51.100.10', family: 4 }];
afterEach(() => _setLookup(async () => [{ address: '198.51.100.10', family: 4 }]));
const spy = () => { const seen = []; const f = async (u) => { seen.push(String(u)); return { status: 200, headers: { get: () => null }, body: null, text: async () => '<html></html>', arrayBuffer: async () => new ArrayBuffer(0) }; }; return { seen, f }; };

test('Quét mã theo dõi: landing_url do khách gửi trỏ vào mạng nội bộ → không tải', async () => {
  const db = openDb(':memory:'), settings = makeSettings(db);
  db.prepare("INSERT INTO sessions (id, started_at, last_seen_at, landing_url) VALUES ('x', ?, ?, 'http://169.254.169.254/latest/')").run(Date.now(), Date.now());
  const { seen, f } = spy();
  const ch = makeChannels({ db, settings, webFetch: f });
  const r = await ch.scanSite(Date.now(), true);
  assert.deepEqual(seen, []);
  assert.ok(r?.error, 'báo lỗi địa chỉ không công khai');
});

test('Giám sát website: không gọi địa chỉ nội bộ (kể cả tên miền trỏ về IP nội bộ)', async () => {
  _setLookup(lookup);
  const db = openDb(':memory:');
  const { seen, f } = spy();
  const mon = makeMonitor({ db, fetchImpl: f });
  for (const u of ['http://169.254.169.254/latest/meta-data/', 'http://a.evil.example/']) {
    const r = await mon.checkOne(u);
    assert.equal(r.ok, false, u);
  }
  assert.deepEqual(seen, []);
  // landing_url từ /collect: 172.16/12, [::1], 169.254 không được đưa vào danh sách giám sát
  const now = Date.now();
  for (const [i, u] of ['http://172.16.0.5/', 'http://[::1]:8080/', 'http://169.254.169.254/', 'https://shop.vn/'].entries())
    db.prepare('INSERT INTO sessions (id, started_at, last_seen_at, landing_url) VALUES (?,?,?,?)').run('s' + i, now, now, u);
  const saved = config.monitorUrls; config.monitorUrls = [];
  try { assert.deepEqual(monitorTargets(db, now), ['https://shop.vn/']); } finally { config.monitorUrls = saved; }
});

test('Kiểm tra trang đích: tên miền trỏ về IP nội bộ → chặn, không tải', async () => {
  _setLookup(lookup);
  const db = openDb(':memory:'), settings = makeSettings(db);
  const { seen, f } = spy();
  const S = makeSetup({ db, settings, fetchImpl: f, isApi: () => false });
  const r = await S.landing({ urls: ['http://a.evil.example/'] });
  assert.deepEqual(seen, []);
  assert.equal(r.pages[0].ok, false);
});

test('Kiểm tra website Zalo: tên miền trỏ về IP nội bộ → chặn, không tải', async () => {
  _setLookup(lookup);
  const db = openDb(':memory:'), settings = makeSettings(db);
  const { seen, f } = spy();
  const zr = makeZaloRot({ db, settings, fetchImpl: f });
  await assert.rejects(() => zr.checkSite('http://a.evil.example/'));
  assert.deepEqual(seen, []);
});

test('safeFetch: tra DNS lỗi / quá giờ → coi là không an toàn (không cho qua)', async () => {
  assert.equal(await resolvesPublic('http://x.example/', async () => { throw new Error('SERVFAIL'); }), false);
});
