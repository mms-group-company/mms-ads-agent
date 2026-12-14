// Đồng bộ Google Ads: Google quá tải (429) / lỗi tạm (5xx) → chờ rồi thử lại; lệnh ghi không gửi 2 lần; không treo mãi
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { config } = await import('../src/config.js');
const g = await import('../src/google.js');

const calls = [];
function mock(seq) {
  globalThis.fetch = async (url, opts = {}) => {
    if (String(url).includes('oauth2.googleapis.com/token')) return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }));
    calls.push({ url: String(url), signal: opts.signal });
    const next = seq.shift();
    if (next === 'net') throw new TypeError('fetch failed');
    const [status, j, headers] = next;
    return new Response(JSON.stringify(j), { status, headers: { 'content-type': 'application/json', ...(headers || {}) } });
  };
}
beforeEach(() => {
  calls.length = 0; g._setRetryDelays([0, 0]); g.resetTokenCache(); g._resetAdsQuota();
  Object.assign(config.google, { clientId: 'c', clientSecret: 's', refreshToken: 'r' });
  Object.assign(config.ads, { customerId: '1234567890', loginCustomerId: '9999999999', developerToken: 'd', apiVersion: 'v21' });
});
const BUSY = { error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Too many requests' } };

test('Đọc số liệu: 429 rồi 503 rồi thành công → tự thử lại, có giới hạn thời gian chờ', async () => {
  mock([[429, BUSY], [503, { error: { code: 503, message: 'unavailable' } }], [200, [{ results: [{ x: 1 }] }]]]);
  const rows = await g.adsQuery('SELECT campaign.id FROM campaign');
  assert.deepEqual(rows, [{ x: 1 }]);
  assert.equal(calls.length, 3);
  assert.ok(calls.every((c) => c.signal), 'mỗi lần gọi đều có timeout');
});

test('Đọc số liệu: mất mạng thoáng qua → thử lại; vẫn lỗi sau 3 lần → báo lỗi', async () => {
  mock(['net', [200, [{ results: [] }]]]);
  assert.deepEqual(await g.adsQuery('SELECT campaign.id FROM campaign'), []);
  mock(['net', 'net', 'net', [200, []]]);
  calls.length = 0;
  await assert.rejects(g.adsQuery('SELECT campaign.id FROM campaign'), /Không kết nối được/);
  assert.equal(calls.length, 3);
});

test('Lệnh ghi (đẩy chuyển đổi): 429 thì thử lại, 500 thì KHÔNG gửi lại (tránh ghi 2 lần)', async () => {
  config.ads.conversionAction = 'customers/1234567890/conversionActions/555';
  mock([[429, BUSY], [200, {}]]);
  await g.uploadClickConversions([{ id: 1, gclid: 'G', created_at: Date.now(), value: 0 }]);
  assert.equal(calls.length, 2);
  calls.length = 0;
  mock([[500, { error: { code: 500, message: 'internal' } }], [200, {}]]);
  await assert.rejects(g.uploadClickConversions([{ id: 1, gclid: 'G', created_at: Date.now(), value: 0 }]));
  assert.equal(calls.length, 1);
});

test('Hết hạn mức trong ngày (RESOURCE_EXHAUSTED theo ngày) không thử lại vô ích', async () => {
  mock([[400, { error: { code: 400, status: 'RESOURCE_EXHAUSTED', message: 'Daily quota exhausted' } }], [200, []]]);
  await assert.rejects(g.adsQuery('SELECT campaign.id FROM campaign'));
  assert.equal(calls.length, 1);
});

test('Google treo kết nối → hết thời gian chờ thì báo lỗi rõ ràng thay vì treo cả lượt đồng bộ', async () => {
  globalThis.fetch = async (url, opts = {}) => {
    if (String(url).includes('oauth2')) return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }));
    return new Promise((_, rej) => opts.signal.addEventListener('abort', () => rej(opts.signal.reason)));
  };
  g._setRetryDelays([]);
  const orig = AbortSignal.timeout;
  AbortSignal.timeout = () => orig.call(AbortSignal, 20);
  const keep = setInterval(() => {}, 1000); // giữ vòng lặp sự kiện chạy (bộ đếm timeout của fetch không giữ)
  try { await assert.rejects(g.adsQuery('SELECT campaign.id FROM campaign'), /không phản hồi/); }
  finally { AbortSignal.timeout = orig; clearInterval(keep); }
});
