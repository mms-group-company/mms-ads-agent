// Chuyển đổi đẩy lỗi vì cấu hình (đăng nhập Google hết hạn, chưa bật API…) phải tự gửi lại sau khi sửa;
// trang Thiết lập không được báo "ok" khi mọi lần đẩy đều lỗi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { requeueFixableUploads } = await import('../src/sync.js');
const { makeSetup } = await import('../src/setup.js');

const H = 3600_000, DAY = 24 * H;
const REAUTH = 'Phiên đăng nhập Google đã hết hạn hoặc bị thu hồi. Bấm "Đăng nhập Google" lại.';
const DISABLED = 'Data Manager API chưa được bật trong Google Cloud. Bấm "Bật API", chờ 1–2 phút rồi thử lại.';
const NO_SCOPE = 'Google bắt buộc đẩy chuyển đổi qua Data Manager API: vào Kết nối → bấm "Đăng nhập Google lại" để cấp thêm quyền Data Manager (và bật Data Manager API trong Google Cloud nếu được hỏi).';
const LIMITED = 'Google Ads API lỗi 400: ... limited to existing users ...';
const ROW = 'Google từ chối dòng này: Data Manager API từ chối dữ liệu: gclid không hợp lệ';

test('chuyển đổi lỗi vì cấu hình được đưa lại hàng chờ (tối đa 1 lần / giờ); lỗi của chính dòng dữ liệu thì không', () => {
  const db = openDb(':memory:'), now = Date.now();
  const ins = db.prepare('INSERT INTO conversions (session_id, name, gclid, created_at, uploaded_to_ads, upload_error) VALUES (?, ?, ?, ?, ?, ?)');
  const rows = { reauth: [now - 3 * DAY, -1, REAUTH], disabled: [now - H, -1, DISABLED], scope: [now - H, -1, NO_SCOPE], limited: [now - H, -1, LIMITED],
    row: [now - H, -1, ROW], old: [now - 89 * DAY, -1, REAUTH], sent: [now - H, 1, null] };
  const id = {};
  for (const [k, [at, st, err]] of Object.entries(rows)) id[k] = Number(ins.run(k, 'zalo_click', 'g' + k, at, st, err).lastInsertRowid);
  const lead = db.prepare("INSERT INTO leads (session_id, name, phone, created_at, quality, status, won_uploaded, won_upload_error) VALUES ('l', 'K', '0900000001', ?, 'ok', 'won', -1, ?)").run(now - 2 * DAY, REAUTH).lastInsertRowid;
  const st = (k) => ({ ...db.prepare('SELECT uploaded_to_ads s, upload_error e FROM conversions WHERE id = ?').get(id[k]) });

  const r = requeueFixableUploads(db, now);
  assert.deepEqual(r, { conversions: 4, won: 1 });
  for (const k of ['reauth', 'disabled', 'scope', 'limited']) assert.deepEqual(st(k), { s: 0, e: null }, k);
  assert.equal(st('row').s, -1, 'Google từ chối chính dòng này → không gửi lại');
  assert.equal(st('old').s, -1, 'quá 85 ngày → Google không nhận nữa');
  assert.equal(st('sent').s, 1);
  assert.equal(db.prepare('SELECT won_uploaded s FROM leads WHERE id = ?').get(lead).s, 0, 'đơn chốt lỗi đăng nhập cũng gửi lại');

  // Lần gửi lại vẫn lỗi (chưa sửa) → trong vòng 1 giờ không thử lại, trừ "limited to existing users" (giữ như cũ)
  for (const k of ['reauth', 'disabled', 'limited']) db.prepare('UPDATE conversions SET uploaded_to_ads = -1, upload_error = ? WHERE id = ?').run(rows[k][2], id[k]);
  assert.deepEqual(requeueFixableUploads(db, now + 10 * 60_000), { conversions: 1, won: 0 });
  assert.equal(st('reauth').s, -1); assert.equal(st('limited').s, 0);
  // Sau 1 giờ thử lại
  assert.equal(requeueFixableUploads(db, now + H + 1).conversions, 2);
  assert.equal(st('reauth').s, 0); assert.equal(st('disabled').s, 0);
});

test('Thiết lập: "Đẩy chuyển đổi" không báo ok khi 7 ngày qua đẩy lỗi hết', () => {
  const db = openDb(':memory:'), m = new Map(), t = Date.now();
  const settings = { get: (k) => m.get(k), set: (o) => { for (const [k, v] of Object.entries(o)) m.set(k, String(v)); } };
  settings.set({ offlineViaScript: '1' });
  const S = makeSetup({ db, settings, isApi: () => false, now: () => t });
  const up = () => S.tracking().items.find((x) => x.key === 'upload');
  assert.equal(up().status, 'ok'); assert.equal(up().detail, 'Đang bật');

  const ins = db.prepare("INSERT INTO conversions (session_id, name, created_at, uploaded_to_ads, upload_error) VALUES ('s', 'zalo_click', ?, ?, ?)");
  ins.run(t - 2 * DAY, -1, REAUTH); ins.run(t - DAY, -1, DISABLED);
  ins.run(t - 9 * DAY, 1, null); // ngoài 7 ngày
  let u = up();
  assert.equal(u.status, 'bad');
  assert.match(u.detail, /Không đẩy được chuyển đổi nào \(2 lỗi\)/);
  assert.match(u.detail, /Data Manager API chưa được bật/, 'nêu lỗi gần nhất');
  assert.match(u.detail, /tự gửi lại/);

  ins.run(t - H, 1, null);
  u = up();
  assert.equal(u.status, 'warn'); assert.match(u.detail, /Đẩy được 1, lỗi 2/);

  db.prepare('UPDATE conversions SET uploaded_to_ads = 1, upload_error = NULL').run();
  u = up();
  assert.equal(u.status, 'ok'); assert.match(u.detail, /đẩy được 3 trong 7 ngày/);
});
