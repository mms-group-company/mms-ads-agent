// 55. Audit tài khoản Google Ads của khách tiềm năng từ file CSV
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.ADMIN_PASSWORD = 'matkhau-test-1';
const { openDb } = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const { parseNum, parseReport, analyze } = await import('../src/audit.js');

let server, base, owner;
before(async () => {
  server = createServer(openDb(':memory:'), { sync: async () => {}, background: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
  owner = (await post('/api/auth/login', { user: 'admin', password: 'matkhau-test-1' })).cookie;
});
after(() => server.close());
const post = (p, body, cookie) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body || {}) })
  .then(async (r) => ({ ...(await r.clone().json().catch(() => ({}))), code: r.status, cookie: r.headers.get('set-cookie')?.split(';')[0] }));

const CAMP_VI = `Báo cáo chiến dịch
1 tháng 11, 2026 - 30 tháng 11, 2026
Chiến dịch,Ngân sách,Lượt nhấp,Lượt hiển thị,Chi phí,Chuyển đổi,Tỷ lệ hiển thị bị mất trên Mạng Tìm kiếm (ngân sách),Tỷ lệ hiển thị bị mất trên Mạng Tìm kiếm (xếp hạng)
Niềng răng,"500.000",800,20000,"12.000.000",40,"35,2%","10%"
Implant,"300.000",500,15000,"9.000.000",3,"0%","62%"
Tẩy trắng,"100.000",100,9000,"3.000.000",7,"5%","20%"
Tổng: tài khoản,,1400,44000,"24.000.000",50,,`;
const KW_EN = `Keyword report
Keyword,Match type,Campaign,Clicks,Impr.,Cost,Conversions,Quality Score
niềng răng,Phrase match,Niềng răng,500,10000,"7,000,000.00",35,7
implant giá rẻ,Broad match,Implant,300,8000,"5,000,000.00",0,3
răng sứ,Broad match,Implant,100,4000,"2,500,000.00",1,4
tẩy trắng răng,Exact match,Tẩy trắng,100,9000,"3,000,000.00",7,8`;
const TERMS_VI = `Cụm từ tìm kiếm\tLoại so khớp\tChiến dịch\tLượt nhấp\tChi phí\tChuyển đổi
implant giá rẻ nhất\tRộng\tImplant\t150\t2.400.000\t0
cách tự niềng răng tại nhà\tRộng\tNiềng răng\t60\t900.000\t0
tự học nha khoa\tRộng\tImplant\t20\t300.000\t0
niềng răng mắc cài\tCụm từ\tNiềng răng\t200\t3.000.000\t20`;

test('đọc số & file tiếng Việt / tiếng Anh / UTF-16 tab', () => {
  assert.equal(parseNum('1.234.567'), 1234567);
  assert.equal(parseNum('1,234,567'), 1234567);
  assert.equal(parseNum('7,000,000.00'), 7000000);
  assert.equal(parseNum('12,5'), 12.5);
  assert.equal(parseNum('1.234,5'), 1234.5);
  assert.equal(parseNum('--'), null);
  assert.equal(parseNum('₫2,500'), 2500);
  const c = parseReport(CAMP_VI);
  assert.equal(c.kind, 'campaigns'); assert.equal(c.rows.length, 3);
  assert.equal(c.rows[0].cost, 12e6); assert.equal(c.rows[0].lost_budget, 0.352); assert.equal(c.rows[1].lost_rank, 0.62);
  const k = parseReport(KW_EN);
  assert.equal(k.kind, 'keywords'); assert.equal(k.rows[1].cost, 5e6); assert.equal(k.rows[1].qs, 3);
  const t = parseReport(TERMS_VI);
  assert.equal(t.kind, 'terms'); assert.equal(t.rows[0].cost, 2.4e6);
  assert.throws(() => parseReport('a,b\n1,2'), /Không nhận ra file/);
});

test('phân tích: lãng phí, điểm chất lượng, ngân sách, điểm số', () => {
  const R = analyze({ campaigns: parseReport(CAMP_VI).rows, keywords: parseReport(KW_EN).rows, terms: parseReport(TERMS_VI).rows }, { days: 30 });
  assert.equal(R.totals.cost, 24e6); assert.equal(R.totals.conv, 50); assert.equal(R.totals.cpa, 480000);
  const by = Object.fromEntries(R.findings.map((f) => [f.area, f]));
  // Cụm từ: "implant giá rẻ nhất" (2,4tr > 1,5×CPA), "cách tự…" + "học…" (từ rác)
  assert.equal(by['Cụm từ tìm kiếm'].items.length, 3);
  assert.equal(by['Cụm từ tìm kiếm'].waste, 3.6e6);
  assert.ok(by['Từ khóa'].items.some((i) => i.name === 'implant giá rẻ'));
  assert.ok(by['Điểm chất lượng']);
  assert.equal(by['Ngân sách'].sev, 'opp');
  assert.equal(by['Ngân sách'].items[0].name, 'Niềng răng');
  assert.ok(by['Xếp hạng'].items.some((i) => i.name === 'Implant'));
  assert.ok(by['Chiến dịch'].items.some((i) => i.name === 'Implant'));
  assert.ok(R.score < 40 && R.score > 10, `điểm ${R.score}`);
  assert.ok(R.wasteMonthly > 3e6 && R.wasteMonthly <= 24e6 * 0.6);
  assert.ok(R.extraConv > 0);
  assert.equal(R.findings[R.findings.length - 1].sev, 'opp', 'cơ hội xếp cuối');
  // Không có chuyển đổi → cảnh báo đo lường
  const N = analyze({ campaigns: [{ campaign: 'A', cost: 5e6, clicks: 100, impr: 1000, conv: 0 }] });
  assert.equal(N.findings[0].area, 'Đo lường');
});

test('API: tạo audit, trang báo cáo công khai có thương hiệu, phân quyền', async () => {
  await post('/api/agency', { name: 'MMS Agency', phone: '0909 000 111', color: '#0a7c66' }, owner);
  const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(TERMS_VI, 'utf16le')]);
  let r = await post('/api/audits', { name: 'Nha khoa Ánh Dương', website: 'nhakhoaanhduong.vn', days: 30, note: 'Nên tách chiến dịch Implant.',
    files: [{ name: 'chiendich.csv', data: Buffer.from(CAMP_VI).toString('base64') }, { name: 'tukhoa.csv', data: Buffer.from(KW_EN).toString('base64') }, { name: 'cumtu.csv', data: utf16.toString('base64') }] }, owner);
  assert.equal(r.code, 200);
  const a = r.audit;
  assert.deepEqual(a.files.map((f) => f.kind), ['campaigns', 'keywords', 'terms']);
  assert.match(a.link, /^\/audit\/[\w-]{10,}$/);
  // File sai → báo rõ tên file
  r = await post('/api/audits', { name: 'X', files: [{ name: 'sai.csv', data: Buffer.from('a,b\n1,2').toString('base64') }] }, owner);
  assert.equal(r.code, 400); assert.match(r.error, /sai\.csv/);
  assert.equal((await post('/api/audits', { name: '', files: [] }, owner)).code, 400);

  const page = await fetch(base + a.link); // không cần đăng nhập
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Nha khoa Ánh Dương/);
  assert.match(html, /MMS Agency/);
  assert.match(html, /#0a7c66/);
  assert.match(html, /implant giá rẻ nhất/);
  assert.match(html, /Nên tách chiến dịch Implant/);
  assert.match(html, /In \/ lưu PDF/);
  assert.equal((await fetch(base + '/audit/khongtontai1234')).status, 404);

  const list = await fetch(base + '/api/audits', { headers: { cookie: owner } }).then((x) => x.json());
  assert.equal(list.items.length, 1); assert.equal(list.items[0].score, a.result.score);
  // Nhân viên không có quyền quản lý khách → không tạo được
  await post('/api/users', { name: 'Sale A', username: 'salea', role: 'sale', clients: 'all', password: 'matkhau-sale-1', mustChange: false }, owner);
  const s = (await post('/api/auth/login', { user: 'salea', password: 'matkhau-sale-1' })).cookie;
  assert.equal((await post('/api/audits', { name: 'Y', files: [] }, s)).code, 403);
  // Xoá
  assert.equal((await post(`/api/audits/${a.id}/delete`, {}, owner)).code, 200);
  assert.equal((await fetch(base + a.link)).status, 404);
});
