// Tạo dữ liệu mẫu để xem thử dashboard khi chưa kết nối Google. KHÔNG chạy trên DB thật.
import { openDb } from '../src/db.js';
import { makeCollector } from '../src/collector.js';
import { makeLeads } from '../src/leads.js';
import { config } from '../src/config.js';

if (!process.argv.includes('--yes') && !config.dbPath.includes('demo')) {
  console.error('Để an toàn, chỉ seed vào DB có tên chứa "demo": DB_PATH=./data/demo.db npm run seed-demo');
  process.exit(1);
}
const db = openDb();
const leads = makeLeads(db);
const c = makeCollector(db, { leads });
const NAMES = ['Nguyễn Minh Anh', 'Trần Thu Hà', 'Lê Quốc Bảo', 'Phạm Hoàng Nam', 'Võ Thị Lan', 'Đặng Tuấn Kiệt', 'Bùi Ngọc Mai', 'Hồ Gia Huy'];
const NEEDS = ['Báo giá gói SEO tổng thể giúp em', 'Tư vấn chạy Google Ads cho shop nội thất', 'Cần thiết kế website bán hàng', 'Gọi lại sau 5h chiều nhé', ''];
const KW = ['dịch vụ seo', 'chạy quảng cáo google', 'thiết kế website trọn gói'];
let seed = 7; const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const ymd = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const now = Date.now();
const camps = [['111', 'Search - Dịch vụ chính', 'SEARCH', 900000], ['222', 'Search - Thương hiệu', 'SEARCH', 200000], ['333', 'PMax - Toàn bộ', 'PERFORMANCE_MAX', 600000]];

for (let d = 30; d >= 1; d--) {
  const date = ymd(now - d * 86400_000);
  for (const [id, name, ch, budget] of camps) {
    const clicks = Math.round(budget / 6000 * (0.7 + r() * 0.5) * (id === '111' && d === 1 ? 1.4 : 1));
    const cost = clicks * (4500 + r() * 3000) * (id === '111' && d === 1 ? 1.6 : 1);
    const conv = Math.max(0, Math.round(clicks * (0.04 + r() * 0.03) * (id === '111' && d === 1 ? 0.3 : 1)));
    db.prepare('INSERT OR REPLACE INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(date, id, name, ch, 'ENABLED', clicks * 18, clicks, cost, conv, conv * 2500000, Math.round(clicks * r() * 0.08), budget);
  }
  for (const [ch, s] of [['Paid Search', 300], ['Organic Search', 420], ['Direct', 150], ['Organic Social', 90], ['Referral', 25]]) {
    const sessions = Math.round(s * (0.8 + r() * 0.4));
    db.prepare('INSERT OR REPLACE INTO ga4_daily VALUES (?,?,?,?,?,?,?)').run(date, ch, sessions, Math.round(sessions * 0.85), Math.round(sessions * 0.6), Math.round(sessions * 0.03), 0);
  }
  const imp = Math.round(9000 + r() * 3000 + (30 - d) * 60);
  db.prepare('INSERT OR REPLACE INTO gsc_daily VALUES (?,?,?,?,?)').run(date, Math.round(imp * 0.045), imp, 0.045, 11 - (30 - d) * 0.05);
}
const qs = ['dịch vụ seo', 'thiết kế website', 'quảng cáo google', 'chạy quảng cáo google ads', 'công ty marketing', 'bảng giá quảng cáo google', 'seo tổng thể', 'thiết kế web giá rẻ'];
qs.forEach((q, i) => { const im = Math.round(5000 / (i + 1)); db.prepare('INSERT OR REPLACE INTO gsc_queries VALUES (?,?,?,?,?,?)').run(q, Math.round(im * (0.08 - i * 0.006)), im, 0.08 - i * 0.006, 3 + i * 1.7, now); });

// Cụm từ tìm kiếm mẫu
const terms = [['dịch vụ seo', 220, 1450000, 18], ['dịch vụ seo tổng thể', 90, 640000, 7], ['công ty seo uy tín', 60, 420000, 5],
  ['seo website giá rẻ', 48, 380000, 0], ['học seo miễn phí', 12, 70000, 0], ['tuyển dụng nhân viên seo', 15, 95000, 0],
  ['khóa học seo online', 22, 150000, 0], ['khóa học seo cơ bản', 18, 130000, 0], ['khóa học seo cho người mới', 14, 98000, 0],
  ['seo là gì', 30, 160000, 0], ['dịch vụ seo hà nội', 70, 500000, 6]];
for (const [t, c, cost, conv] of terms) db.prepare('INSERT OR REPLACE INTO search_terms VALUES (?,?,?,?,?,?,?,?,?,?)').run(t, '111', 'Search - Dịch vụ chính', '1', 'SEO', c * 12, c, cost * 10, conv, now);

const UA_M = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1';
const UA_D = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36';
let k = 0;
for (let d = 14; d >= 0; d--) {
  const base = now - d * 86400_000 - 2 * 3600_000;
  // khách thật
  for (let i = 0; i < 25; i++) {
    const sid = `real${k++}`, t = base + r() * 3600_000, ip = `113.161.${Math.floor(r() * 255)}.${Math.floor(r() * 255)}`;
    const ad = r() < 0.6;
    c.handle({ type: 'pv', sid, pid: sid, vid: sid, url: 'https://example.vn/dich-vu', gclid: ad ? 'Cj' + sid : null, utm: ad ? {} : { utm_source: 'facebook' }, timezone: 'Asia/Ho_Chi_Minh', language: 'vi-VN', screen: '390x844', fingerprint: 'fp' + sid }, { ip, userAgent: r() < 0.7 ? UA_M : UA_D }, t);
    c.handle({ type: 'end', sid, pid: sid, duration_ms: 20000 + r() * 120000, touches: 5 + Math.floor(r() * 30), max_scroll: 40 + Math.floor(r() * 60) }, { ip, userAgent: UA_M }, t + 60000);
    if (r() < 0.12) {
      const name = ['form_submit', 'call_click', 'zalo_click'][Math.floor(r() * 3)];
      const lead = name === 'form_submit' ? { name: NAMES[Math.floor(r() * NAMES.length)], phone: '09' + String(10000000 + Math.floor(r() * 89999999)), message: NEEDS[Math.floor(r() * NEEDS.length)], fill_ms: 15000 + r() * 60000 } : null;
      c.handle({ type: 'conv', sid, pid: sid, vid: sid, name, gclid: ad ? 'Cj' + sid : null, url: 'https://example.vn/lien-he', key_presses: 40, touches: 12, lead }, { ip, userAgent: UA_M }, t + 90000);
      if (ad) db.prepare('INSERT OR REPLACE INTO gclid_map VALUES (?,?,?,?,?,?,?)').run('Cj' + sid, '', '1', ['Search - SEO', 'Search - Google Ads', 'Search - Website'][k % 3], 'Nhóm 1', KW[k % 3], 'PHRASE');
    }
  }
  // đối thủ click ảo: vài IP click liên tục, thoát nhanh, đổi IP 4G
  if (d <= 6) {
    for (const ip of ['27.72.104.33', '171.244.15.201', '14.231.' + (100 + d) + '.9']) {
      const n = 3 + Math.floor(r() * 4);
      for (let i = 0; i < n; i++) {
        const sid = `bad${k++}`, t = base + i * 70_000;
        c.handle({ type: 'pv', sid, pid: sid, vid: 'bad', url: 'https://example.vn/dich-vu', gclid: 'Bad' + sid, timezone: 'Asia/Ho_Chi_Minh', language: 'vi-VN', screen: '412x915', fingerprint: 'doi-thu-01' }, { ip, userAgent: UA_M }, t);
        c.handle({ type: 'end', sid, pid: sid, duration_ms: 800 + r() * 2000 }, { ip, userAgent: UA_M }, t + 2500);
      }
    }
    // đối thủ gửi form số giả
    { const sid = `spam${k++}`; const t = base + 1800_000;
      c.handle({ type: 'pv', sid, pid: sid, vid: sid, url: 'https://example.vn/dich-vu', gclid: 'Sp' + sid, timezone: 'Asia/Ho_Chi_Minh', language: 'vi-VN', screen: '412x915', fingerprint: 'doi-thu-01' }, { ip: '27.72.104.33', userAgent: UA_M }, t);
      c.handle({ type: 'conv', sid, pid: sid, vid: sid, name: 'form_submit', gclid: 'Sp' + sid, url: 'https://example.vn/lien-he', lead: { name: 'test', phone: '0999999999', fill_ms: 900 } }, { ip: '27.72.104.33', userAgent: UA_M }, t + 3000); }
    const sid = `bot${k++}`;
    c.handle({ type: 'pv', sid, pid: sid, vid: sid, url: 'https://example.vn/', gclid: 'Bot' + sid, webdriver: true, timezone: 'America/Los_Angeles', language: 'en-US', screen: '800x600', fingerprint: 'bot' }, { ip: '35.247.10.' + d, userAgent: 'Mozilla/5.0 HeadlessChrome/131.0' }, base);
  }
}
c.sweep(now);
// Sale đã xử lý một phần lead
const ls = db.prepare("SELECT id FROM leads WHERE quality != 'spam' ORDER BY created_at").all();
ls.forEach((l, i) => {
  if (i % 4 === 0) leads.update(l.id, { status: 'won', value: [8_000_000, 15_000_000, 25_000_000][i % 3] });
  else if (i % 4 === 1) leads.update(l.id, { status: 'contacted', note: 'Đã gửi báo giá qua Zalo' });
  else if (i % 7 === 2) leads.update(l.id, { status: 'lost', note: 'Chê giá cao' });
});
db.prepare("UPDATE leads SET won_uploaded = 1 WHERE status = 'won' AND id % 2 = 0").run();
db.prepare(`INSERT OR REPLACE INTO monitor_state VALUES ('https://example.vn/dich-vu', 1, 0, 0, ?, ?, 200, 1240, NULL), ('https://example.vn/', 1, 0, 0, ?, ?, 200, 980, NULL)`).run(now, now, now, now);
for (let i = 0; i < 288; i++) db.prepare('INSERT INTO monitor_checks VALUES (?,?,?,?,?,?)').run('https://example.vn/dich-vu', now - i * 300_000, i === 40 ? 0 : 1, 200, 900 + Math.floor(r() * 800), null);
db.prepare("UPDATE ip_flags SET status='pushed', push_result='Đã chặn 27.72.104.33 trên 2 campaign', decided_at=? WHERE ip='27.72.104.33'").run(now);
db.prepare("INSERT INTO sync_log (source, ok, message, at) VALUES ('google_ads',1,'90 dòng campaign/ngày (DEMO)',?),('ga4',1,'150 dòng (DEMO)',?),('search_console',1,'30 ngày, 8 từ khóa (DEMO)',?)").run(now, now, now);
console.log('Đã tạo dữ liệu demo:', db.prepare('SELECT COUNT(*) n FROM sessions').get().n, 'sessions,', db.prepare('SELECT COUNT(*) n FROM ip_flags').get().n, 'IP bị đánh dấu');
