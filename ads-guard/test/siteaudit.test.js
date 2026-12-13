// Giai đoạn 4: Audit Website — 1 điểm gộp 5 trụ từ kết quả đã lưu của Đo lường, Chấm trang đích, SEO 200 yếu tố
import { test } from 'node:test';
import assert from 'node:assert/strict';
const { siteAudit } = await import('../src/siteaudit.js');

const it = (id, g, s, w = 1) => ({ id, g, s, w, auto: true, name: 'Yếu tố ' + id, v: 'đo được', fix: 'sửa ' + id });

test('chưa chấm gì: không có điểm, 0/5 phần', () => {
  const r = siteAudit({});
  assert.equal(r.score, null); assert.equal(r.checked, 0); assert.equal(r.pillars.length, 5); assert.deepEqual(r.todo, []);
});

test('gộp 5 trụ, việc nghiêm trọng ở trụ điểm thấp lên đầu', () => {
  const seo = { url: 'https://a.vn/', created_at: 1, facts: { psi: { performance: 40 } }, items: [
    it('t5', 'tech', 'fail', 3), it('t6', 'tech', 'pass', 2),            // tốc độ: 2/5 → 40
    it('t1', 'tech', 'pass', 3), it('s7', 'site', 'fail', 1),            // tin cậy (+ banner đồng ý)
    it('t9', 'tech', 'pass', 1), it('s1', 'site', 'warn', 1),            // SEO kỹ thuật: 1,5/2 → 75
    it('p1', 'page', 'fail', 5),                                         // nhóm khác: không tính vào 5 trụ
    { ...it('b1', 'links', 'fail'), auto: false },
  ] };
  const lp = [{ url: 'https://a.vn/', score: 70, created_at: 2, facts: { rules: { issues: [{ priority: 'cao', title: 'Không có nút gọi', how: 'Thêm nút gọi' }] } } }];
  const measure = { at: 3, site: { url: 'https://a.vn/', tjs: 'ok', aw: ['AW-1'], gcm: false, cmp: false, agConsent: false }, issues: [{ level: 'critical', title: 'Google chỉ nhận 60%', detail: 'x', fix: 'y', href: '/measure' }], google: { rate: 0.6 } };
  const r = siteAudit({ seo, lp, measure });
  const P = Object.fromEntries(r.pillars.map((p) => [p.key, p]));
  assert.equal(P.measure.score, 65);
  assert.equal(P.speed.score, 40);
  assert.equal(P.landing.score, 70);
  assert.equal(P.seo.score, 75);
  assert.equal(P.trust.score, 50, 'HTTPS đạt (3) · chính sách bảo mật thiếu (1) · chưa có banner đồng ý (2)');
  assert.ok(P.trust.issues.some((i) => /đồng ý/.test(i.title)));
  assert.equal(r.checked, 5); assert.equal(r.score, Math.round((65 + 40 + 70 + 75 + 50) / 5));
  assert.equal(r.todo[0].pillar, 'Tốc độ trên điện thoại', 'lỗi nghiêm trọng ở trụ điểm thấp nhất lên đầu');
  assert.ok(r.todo.every((t) => t.href));
});

test('thiếu PageSpeed trong SEO: lấy tốc độ từ chấm trang đích', () => {
  const r = siteAudit({ lp: [{ url: 'https://b.vn/', score: 80, created_at: 1, facts: { psi: { score: 55 } } }] });
  assert.equal(r.pillars.find((p) => p.key === 'speed').score, 55);
  assert.equal(r.checked, 2);
});

test('trang /web-audit và API đọc được (chưa chấm: điểm trống)', async () => {
  process.env.ENV_FILE = '/nonexistent'; process.env.ADMIN_PASSWORD = 'matkhau-test-1';
  const { openDb } = await import('../src/db.js');
  const { createServer } = await import('../src/server.js');
  const server = createServer(openDb(':memory:'), { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const cookie = (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user: 'admin', password: 'matkhau-test-1' }) })).headers.get('set-cookie').split(';')[0];
    const page = await fetch(base + '/web-audit', { headers: { cookie } });
    assert.equal(page.status, 200); assert.match(await page.text(), /Audit Website/);
    const d = await fetch(base + '/api/web-audit', { headers: { cookie } }).then((r) => r.json());
    assert.equal(d.total, 5); assert.equal(d.score, null);
    assert.equal((await fetch(base + '/api/web-audit')).status, 401);
  } finally { server.close(); }
});
