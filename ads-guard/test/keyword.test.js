// Biết khách đến từ từ khóa nào: tra lại click cũ (90 ngày) + gắn từ khóa vào đuôi link quảng cáo
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { makeSettings } = await import('../src/settings.js');
const { missingClickDays, markClickDays, clickDaysStatus } = await import('../src/clickdays.js');
const { makeAdsPlus, addKw, stripKw, hasKw } = await import('../src/adsplus.js');
const { saveGclidMap } = await import('../src/sync.js');
const { buildScript } = await import('../src/adsScript.js').catch(() => ({}));

const DAY = 86400_000, T = Date.parse('2026-12-08T05:00:00Z');
const vn = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);

test('ngày cần tra lại: theo lượt vào web đầu tiên của gclid (cả ngày liền trước), bỏ hôm nay/hôm qua, ngày đã tra, quá 89 ngày', () => {
  const db = openDb(':memory:');
  db.prepare(`INSERT INTO sessions (id, gclid, started_at) VALUES ('s1', 'G1', ?)`).run(T - 10 * DAY);
  db.prepare(`INSERT INTO leads (gclid, created_at, utm_term) VALUES ('G1', ?, NULL), ('G2', ?, NULL), ('G3', ?, NULL), (NULL, ?, 'niềng răng')`).run(T - 7 * DAY, T - 30 * DAY, T - 3600_000, T - DAY);
  db.prepare(`INSERT INTO conversions (gclid, created_at) VALUES ('G4', ?)`).run(T - 95 * DAY);
  saveGclidMap(db, [{ gclid: 'G9', date: vn(T), keyword: 'x' }]);
  let d = missingClickDays(db, T);
  assert.deepEqual(d, [vn(T - 10 * DAY), vn(T - 11 * DAY), vn(T - 30 * DAY), vn(T - 31 * DAY)], 'G1 theo phiên (10 ngày), G2 theo lead; G3 hôm nay bỏ; G4 quá 90 ngày bỏ');
  markClickDays(db, [vn(T - 10 * DAY), vn(T - 11 * DAY)], T);
  assert.deepEqual(missingClickDays(db, T), [vn(T - 30 * DAY), vn(T - 31 * DAY)]);
  saveGclidMap(db, [{ gclid: 'G2', date: vn(T - 30 * DAY), campaign_name: 'C', keyword: 'niềng răng giá rẻ' }]);
  assert.deepEqual(missingClickDays(db, T), [], 'đã ghép được G2 → không cần tra');
  const st = clickDaysStatus(db, T);
  assert.equal(st.leads, 4); assert.equal(st.withGclid, 3); assert.equal(st.mapped, 1); assert.equal(st.fromLink, 1);
});

test('đuôi link: thêm / gỡ tham số từ khóa, giữ tham số sẵn có', () => {
  assert.equal(addKw(''), 'ag_kw={keyword}&ag_mt={matchtype}');
  assert.equal(addKw('utm_source=google&utm_medium=cpc'), 'utm_source=google&utm_medium=cpc&ag_kw={keyword}&ag_mt={matchtype}');
  assert.equal(addKw('a=1&ag_kw={keyword}'), 'a=1&ag_kw={keyword}', 'không thêm 2 lần');
  assert.equal(stripKw('utm_source=google&ag_kw={keyword}&ag_mt={matchtype}'), 'utm_source=google');
  assert.equal(hasKw('x=1&ag_kw={keyword}'), true); assert.equal(hasKw('flag_kw=1'), false);
});

function setup(campaigns = '') {
  const db = openDb(':memory:'), settings = makeSettings(db);
  settings.set({ 'google.clientId': 'c', 'google.clientSecret': 's', 'google.refreshToken': 'r', 'ads.developerToken': 'd', 'ads.customerId': '1234567890', 'ads.mode': '', 'ads.campaigns': campaigns });
  const S = { customer: 'utm_source=google', camps: { 1: '', 2: 'x=1', 3: '' } }, calls = [];
  const api = {
    fetchUrlSuffixes: async () => ({ customer: S.customer, campaigns: Object.entries(S.camps).filter(([id]) => !campaigns || campaigns.split(',').includes(id)).map(([id, suffix]) => ({ id, name: 'C' + id, rn: 'customers/1/campaigns/' + id, suffix, channel: 'SEARCH' })) }),
    setCustomerUrlSuffix: async (v) => { calls.push(['cust', v]); S.customer = v; },
    setCampaignUrlSuffixes: async (items) => { calls.push(['camps', items]); for (const i of items) S.camps[i.rn.split('/').pop()] = i.suffix; return items.length; },
  };
  return { ap: makeAdsPlus({ db, settings, api }), S, calls };
}

test('gắn từ khóa cả tài khoản: sửa đuôi tài khoản + chiến dịch có đuôi riêng; gỡ trả lại như cũ', async () => {
  const { ap, S } = setup('');
  assert.equal((await ap.kwTracking()).on, false);
  const r = await ap.setKwTracking(true);
  assert.equal(S.customer, 'utm_source=google&ag_kw={keyword}&ag_mt={matchtype}');
  assert.equal(S.camps[2], 'x=1&ag_kw={keyword}&ag_mt={matchtype}'); assert.equal(S.camps[1], '', 'chiến dịch không có đuôi riêng dùng đuôi tài khoản');
  assert.equal(r.on, true); assert.equal(r.count, 3);
  await ap.setKwTracking(false);
  assert.equal(S.customer, 'utm_source=google'); assert.equal(S.camps[2], 'x=1');
});

test('dự án chỉ vài chiến dịch: chỉ sửa chiến dịch của dự án, không đụng đuôi tài khoản', async () => {
  const { ap, S, calls } = setup('1,2');
  const r = await ap.setKwTracking(true);
  assert.ok(!calls.some((c) => c[0] === 'cust'));
  assert.equal(S.camps[1], 'utm_source=google&ag_kw={keyword}&ag_mt={matchtype}', 'kế thừa đuôi tài khoản rồi thêm từ khóa');
  assert.equal(S.camps[3], '', 'chiến dịch dự án khác giữ nguyên');
  assert.equal(r.scoped, true); assert.equal(r.on, true);
});

test('mã theo dõi t.js đọc ag_kw làm từ khóa khi link không có utm_term', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../public/t.js', import.meta.url), 'utf8');
  assert.match(src, /params\.get\('ag_kw'\)/);
  void buildScript;
});
