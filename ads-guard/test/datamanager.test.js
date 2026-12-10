// Đẩy chuyển đổi: Google khóa cách cũ → tự chuyển sang Data Manager API
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { config } = await import('../src/config.js');
const g = await import('../src/google.js');

const calls = [];
function mock(handler) {
  globalThis.fetch = async (url, opts = {}) => {
    if (String(url).includes('oauth2.googleapis.com/token')) return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }), { headers: { 'content-type': 'application/json' } });
    calls.push({ url: String(url), body: opts.body ? JSON.parse(opts.body) : null });
    const [status, j] = handler(String(url), opts.body ? JSON.parse(opts.body) : null);
    return new Response(JSON.stringify(j), { status, headers: { 'content-type': 'application/json' } });
  };
}
beforeEach(() => {
  calls.length = 0; g._resetDataManager();
  Object.assign(config.google, { clientId: 'c', clientSecret: 's', refreshToken: 'r' });
  Object.assign(config.ads, { customerId: '1234567890', loginCustomerId: '9999999999', developerToken: 'd', conversionAction: 'customers/1234567890/conversionActions/555' });
});
const LEGACY_ERR = { partialFailureError: { details: [{ errors: [{ message: 'New integrations for uploading click conversions should use the Data Manager API. Usage of ConversionUploadService.UploadClickConversions is limited to existing users.', location: { fieldPathElements: [{ fieldName: 'conversions', index: 0 }] } }] }] } };
const convs = [{ id: 7, gclid: 'G1', created_at: Date.parse('2026-12-01T03:00:00Z'), value: 100000 }, { id: 8, gclid: 'G2', created_at: Date.parse('2026-12-01T04:00:00Z'), value: 0, ids: [{ hashedEmail: 'ab' }, { hashedPhoneNumber: 'cd' }] }];

test('Tài khoản cũ: cách cũ chạy được thì giữ nguyên', async () => {
  mock(() => [200, {}]);
  const r = await g.uploadClickConversions(convs);
  assert.equal(calls.length, 1); assert.match(calls[0].url, /uploadClickConversions/); assert.equal(r.via, undefined); assert.equal(g.usesDataManager(), false);
});

test('Google bắt dùng Data Manager → tự chuyển, đúng định dạng, lần sau gửi thẳng', async () => {
  mock((url) => url.includes('googleads') ? [200, LEGACY_ERR] : [200, { requestId: 'x' }]);
  const r = await g.uploadClickConversions(convs);
  assert.equal(r.via, 'datamanager'); assert.equal(r.partialFailureError, undefined);
  const dm = calls[1]; assert.equal(dm.url, 'https://datamanager.googleapis.com/v1/events:ingest');
  assert.deepEqual(dm.body.destinations[0], { operatingAccount: { accountType: 'GOOGLE_ADS', accountId: '1234567890' }, loginAccount: { accountType: 'GOOGLE_ADS', accountId: '9999999999' }, productDestinationId: '555' });
  assert.equal(dm.body.encoding, 'HEX');
  const [e1, e2] = dm.body.events;
  assert.deepEqual(e1.adIdentifiers, { gclid: 'G1' }); assert.equal(e1.eventTimestamp, '2026-12-01T03:00:00.000Z'); assert.equal(e1.transactionId, 'ag-conv-7');
  assert.equal(e1.currency, 'VND'); assert.equal(e1.conversionValue, 100000); assert.equal(e1.eventSource, 'WEB');
  assert.deepEqual(e2.userData.userIdentifiers, [{ emailAddress: 'ab' }, { phoneNumber: 'cd' }]);
  assert.ok(g.usesDataManager());
  calls.length = 0; await g.uploadClickConversions(convs, undefined, { kind: 'won' });
  assert.equal(calls.length, 1); assert.match(calls[0].url, /datamanager/); assert.equal(calls[0].body.events[0].transactionId, 'ag-won-7');
});

test('Data Manager: 1 dòng lỗi → tách ra, gửi lại phần còn lại; thiếu quyền → báo đăng nhập lại', async () => {
  mock((url, body) => url.includes('googleads') ? [200, LEGACY_ERR]
    : body.events.length === 2 ? [400, { error: { code: 400, message: 'Invalid events[1].userData: Email is not hex encoded.', status: 'INVALID_ARGUMENT' } }] : [200, { requestId: 'y' }]);
  const r = await g.uploadClickConversions(convs);
  const errs = r.partialFailureError.details[0].errors;
  assert.equal(errs.length, 1); assert.equal(errs[0].location.fieldPathElements[0].index, 1); assert.match(errs[0].message, /hex/);
  assert.equal(calls.at(-1).body.events.length, 1); assert.equal(calls.at(-1).body.events[0].adIdentifiers.gclid, 'G1');
  mock(() => [403, { error: { code: 403, message: 'Request had insufficient authentication scopes.', status: 'PERMISSION_DENIED', details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }] } }]);
  await assert.rejects(g.uploadClickConversions(convs), /Đăng nhập Google lại/);
  assert.ok(g.OAUTH_SCOPES.includes('https://www.googleapis.com/auth/datamanager'));
});

test('gbraid / wbraid (click từ iPhone): gửi đúng 1 mã click, không kèm thông tin khách ở cách cũ', async () => {
  mock(() => [200, {}]);
  const at = Date.parse('2026-12-01T03:00:00Z');
  await g.uploadClickConversions([{ id: 1, gbraid: 'GB', created_at: at, value: 0, ids: [{ hashedPhoneNumber: 'cd' }] }, { id: 2, wbraid: 'WB', created_at: at, value: 0 }, { id: 3, gclid: 'G', gbraid: 'GB2', created_at: at, value: 0 }]);
  const [a, b, c] = calls[0].body.conversions;
  assert.equal(a.gbraid, 'GB'); assert.equal(a.gclid, undefined); assert.equal(a.userIdentifiers, undefined);
  assert.equal(b.wbraid, 'WB'); assert.equal(c.gclid, 'G'); assert.equal(c.gbraid, undefined);
  mock((url) => url.includes('googleads') ? [200, LEGACY_ERR] : [200, { requestId: 'z' }]);
  calls.length = 0;
  await g.uploadClickConversions([{ id: 1, gbraid: 'GB', created_at: at, value: 0 }, { id: 2, wbraid: 'WB', created_at: at, value: 0 }]);
  assert.deepEqual(calls[1].body.events.map((e) => e.adIdentifiers), [{ gbraid: 'GB' }, { wbraid: 'WB' }]);
});
