// Tạo dữ liệu mẫu để xem thử dashboard khi chưa kết nối Google. KHÔNG chạy trên DB thật.
import { openDb } from '../src/db.js';
import { makeCollector } from '../src/collector.js';
import { makeLeads } from '../src/leads.js';
import { config } from '../src/config.js';
import { AI_MODEL } from '../src/ai.js';
import { makeSettings } from '../src/settings.js';
import { makeSales } from '../src/sales.js';
import { makeAbTest } from '../src/abtest.js';
import { makeCalls } from '../src/calls.js';
import { makeCro } from '../src/cro.js';
import { saveSearchTermsDaily } from '../src/sync.js';

if (!process.argv.includes('--yes') && !config.dbPath.includes('demo')) {
  console.error('Để an toàn, chỉ seed vào DB có tên chứa "demo": DB_PATH=./data/demo.db npm run seed-demo');
  process.exit(1);
}
const db = openDb();
const settings = makeSettings(db);
settings.set({ sales: JSON.stringify({ reps: [{ name: 'Lan', tg: '@lan_sale', active: true }, { name: 'Hùng', tg: '@hung_sale', active: true }, { name: 'Mai', tg: '@mai_sale', active: true }], manager: '@truongphong' }),
  convValues: JSON.stringify({ mode: 'quality' }), widget: JSON.stringify({ on: true, phone: '0909123456', zalo: '0909123456', form: '#lien-he' }) });
const sales = makeSales({ db, settings });
const leads = makeLeads(db, { onLead: (id, q) => sales.assign(id, q) });
const abtest = makeAbTest({ db });
const calls = makeCalls({ db, settings, leads });
const cro = makeCro({ db, settings, abtest, calls });
const AB = abtest.create({ name: 'Tiêu đề trang dịch vụ', page: '/dich-vu', selector: 'h1', variants: [null, 'Lên top Google trong 90 ngày — không lên không lấy tiền'], goal: 'lead' });
const c = makeCollector(db, { leads, cro });
// Điểm bấm mẫu: [x, y (phần nghìn), nhãn, là nút thật?]
const SPOTS = [[500, 120, 'Nhận báo giá', 1], [820, 60, 'Gọi ngay', 1], [300, 420, 'Ảnh dự án', 0], [500, 640, 'Bảng giá', 1], [200, 880, 'Gửi', 1], [700, 300, 'Logo khách hàng', 0]];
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
// chia đều 30 ngày (dạng Script bản 6 gửi về)
const tdaily = [];
for (const [t, c, cost, conv] of terms) for (let d = 1; d <= 30; d++) {
  const share = (d % 3 === 0 ? 2 : 1) / 40, cl = Math.round(c * share), cv = Math.round(conv * share * 10) / 10;
  if (cl) tdaily.push({ date: ymd(now - d * 86400_000), term: t, campaign_id: '111', campaign_name: 'Search - Dịch vụ chính', ad_group_id: '1', ad_group_name: 'SEO', impressions: cl * 12, clicks: cl, cost: cost * 10 * share, conversions: cv });
}
saveSearchTermsDaily(db, tdaily);

const UA_M = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1';
const UA_D = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36';
let k = 0;
for (let d = 14; d >= 0; d--) {
  const base = now - d * 86400_000 - 2 * 3600_000;
  // khách thật
  for (let i = 0; i < 25; i++) {
    const sid = `real${k++}`, t = base + r() * 3600_000, ip = `113.161.${Math.floor(r() * 255)}.${Math.floor(r() * 255)}`;
    const ad = r() < 0.6;
    const ua = r() < 0.7 ? UA_M : UA_D, v = r() < 0.5 ? 1 : 0;
    c.handle({ type: 'pv', sid, pid: sid, vid: sid, url: 'https://example.vn/dich-vu', gclid: ad ? 'Cj' + sid : null, utm: ad ? { utm_term: KW[k % 3] } : { utm_source: 'facebook' }, timezone: 'Asia/Ho_Chi_Minh', language: 'vi-VN', screen: '390x844', fingerprint: 'fp' + sid, ab: { [AB.id]: v } }, { ip, userAgent: ua }, t);
    const clk = SPOTS.filter(() => r() < 0.35).map(([x, y, l, i2]) => ({ x: x + Math.round((r() - 0.5) * 80), y: y + Math.round((r() - 0.5) * 30), h: 3200, l, i: i2, r: !i2 && r() < 0.15 ? 1 : 0 }));
    const fev = r() < 0.3 ? [{ n: 'form_start', f: 'lien-he' }, r() < 0.55 ? { n: 'form_abandon', f: 'lien-he', fld: ['phone', 'company', 'budget'][Math.floor(r() * 3)], c: 1 + Math.floor(r() * 3) } : { n: 'form_submit', f: 'lien-he' }] : [];
    c.handle({ type: 'end', sid, pid: sid, url: 'https://example.vn/dich-vu', duration_ms: 20000 + r() * 120000, touches: 5 + Math.floor(r() * 30), max_scroll: 40 + Math.floor(r() * 60), clk, fev }, { ip, userAgent: ua }, t + 60000);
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
// Trang Tối ưu: tỷ lệ hiển thị, đề xuất quy tắc, phiên đấu giá, 1 báo cáo AI mẫu
for (let d = 14; d >= 1; d--) for (const [id] of camps) {
  const late = d <= 7 && id === '111';
  db.prepare('INSERT OR REPLACE INTO ads_is_daily VALUES (?,?,?,?,?,?,?,?)').run(ymd(now - d * 86400_000), id, 3000, late ? 0.38 : 0.55, late ? 0.42 : 0.25, 0.2, 0.6, 0.25);
}
const ra = db.prepare('INSERT OR IGNORE INTO rule_actions (rule, kind, campaign_id, campaign_name, params, reason, dedupe, status, auto, notified, created_at, decided_at, done_at, result) VALUES (?,?,?,?,?,?,?,?,?,1,?,?,?,?)');
ra.run('cpa', 'pause', '333', 'PMax - Toàn bộ', '{}', 'CPA 7 ngày 480.000 ₫ > ngưỡng 300.000 ₫ (tiêu 4,2 triệu, 9 chuyển đổi)', 'demo-cpa', 'pending', 0, now - 3600_000, null, null, null);
ra.run('fraud', 'schedule_bid', '', 'Tất cả chiến dịch Search', JSON.stringify({ ranges: [[1, 5]], modifier: 0.7 }), '1h–5h: 46% click nghi ảo (38/83 click, 14 ngày)', 'demo-sched', 'pending', 0, now - 7200_000, null, null, null);
ra.run('overspend', 'pause', '111', 'Search - Dịch vụ chính', '{}', 'Tiêu 1,45 triệu = 161% ngân sách ngày', 'demo-over', 'done', 1, now - 2 * 86400_000, now - 2 * 86400_000, now - 2 * 86400_000, 'Đã tạm dừng chiến dịch (Google Ads Script)');
ra.run('resume', 'enable', '111', 'Search - Dịch vụ chính', '{}', 'Bật lại sau khi tạm dừng vì vượt ngân sách', 'demo-resume', 'done', 1, now - 86400_000, now - 86400_000, now - 86400_000, 'Đã bật lại chiến dịch (Google Ads Script)');
// Trang Chuyển đổi: sale đã gọi, cuộc gọi, chấm điểm trang đích
db.prepare("UPDATE leads SET contacted_at = created_at + (id % 7) * 240000 WHERE status != 'new'").run();
db.prepare("UPDATE leads SET created_at = ? WHERE id IN (SELECT id FROM leads WHERE status = 'new' ORDER BY id DESC LIMIT 2)").run(now - 22 * 60_000);
settings.set({ calls: JSON.stringify({ mode: 'source', main: '0909123456', src: { ads: '02873001111', social: '02873002222', organic: '', direct: '' }, pool: [], leaseMin: 30, minTalk: 20, key: 'demo-key-0123456789abcdef' }) });
for (let i = 0; i < 14; i++) calls.webhook({ call_id: 'demo' + i, caller: '09' + String(30000000 + i * 1234567).slice(0, 8), called: i % 3 ? '02873001111' : '02873002222', start: new Date(now - i * 5 * 3600_000).toISOString(), duration: i % 4 === 0 ? 0 : 40 + i * 17, status: i % 4 === 0 ? 'missed' : 'answered' });
db.prepare('INSERT INTO lp_audits (url, created_at, trigger, score, facts, ai, input_tokens, output_tokens, error) VALUES (?,?,?,?,?,?,?,?,?)').run('https://example.vn/dich-vu', now - 86400_000, 'weekly', 62,
  JSON.stringify({ title: 'Dịch vụ SEO', h1: ['Dịch vụ SEO tổng thể'], tel: ['0909123456'], zalo: true, forms: [{ fields: 6 }], trust: ['đánh giá', 'logo khách hàng'], response_ms: 820, psi: { score: 48, lcp: '4,6 giây' }, stats: { ads_visits_30d: 540, lead_rate_pct: 3.1 } }),
  JSON.stringify({ score: 62, summary: 'Trang đúng chủ đề nhưng tải chậm trên điện thoại và form quá dài, khách từ từ khóa "báo giá" không thấy giá.', keyword_match: 'Khớp "dịch vụ seo"; thiếu nội dung cho "bảng giá seo".',
    fixes: [{ priority: 'cao', title: 'Rút form còn 3 ô: tên, số điện thoại, nhu cầu', why: '58% khách bỏ dở ở ô "Ngân sách"', how: 'Bỏ ô Công ty và Ngân sách, hỏi khi gọi lại' },
      { priority: 'cao', title: 'Nén ảnh đầu trang', why: 'Nội dung chính hiện sau 4,6 giây trên 4G', how: 'Đổi ảnh banner sang WebP dưới 150 KB' },
      { priority: 'trung bình', title: 'Thêm bảng giá tham khảo', why: 'Nhiều click từ từ khóa "giá"', how: 'Thêm 3 gói giá ngay dưới phần giới thiệu' }] }), 9000, 1400, null);
const ai = db.prepare('INSERT INTO auction_insights VALUES (?,?,?,?,?,?,?,?,?,?,?)');
for (const [ps, pe, rows] of [[ymd(now - 61 * 86400_000), ymd(now - 31 * 86400_000), [['__me__', 0.52], ['seoviet.vn', 0.41, 0.55, 0.38], ['agency-x.com', 0.22, 0.3, 0.45]]],
  [ymd(now - 30 * 86400_000), ymd(now - 86400_000), [['__me__', 0.41], ['seoviet.vn', 0.53, 0.68, 0.57], ['agency-x.com', 0.2, 0.28, 0.4], ['quangcao247.vn', 0.18, 0.24, 0.33]]]])
  for (const [dom, is, ov = null, pa = null] of rows) ai.run(ps, pe, '', dom, is, ov, pa, 0.7 + r() * 0.2, 0.2 + r() * 0.2, dom === '__me__' ? null : 0.3 + r() * 0.2, now);
db.prepare('INSERT INTO ai_reports (created_at, period, trigger, headline, summary, actions, watch, model, input_tokens, output_tokens, error) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(now - 3600_000, `${ymd(now - 7 * 86400_000)}|${ymd(now - 86400_000)}`, 'weekly',
  'Đối thủ seoviet.vn đang lấn át, PMax đốt tiền', 'Tuần qua chi 13,8 triệu, 41 lead hợp lệ (CPL 336.000 ₫). Tỷ lệ hiển thị Search - Dịch vụ chính giảm từ 55% xuống 38% vì mất do xếp hạng.',
  JSON.stringify([
    { priority: 'cao', title: 'Duyệt đề xuất tạm dừng PMax - Toàn bộ', why: 'CPA 480.000 ₫, gấp 1,6 lần ngưỡng', how: 'Vào Tối ưu → Quy tắc tự động → Áp dụng', campaign: 'PMax - Toàn bộ', impact: 'Tiết kiệm ~4 triệu/tuần' },
    { priority: 'cao', title: 'Tăng giá thầu từ khóa "dịch vụ seo" 15%', why: 'Mất 42% hiển thị do xếp hạng; seoviet.vn đứng trên 57% lượt', how: 'Google Ads → Từ khóa → sửa CPC tối đa', campaign: 'Search - Dịch vụ chính', impact: '+5–8 lead/tuần' },
    { priority: 'trung bình', title: 'Gọi lại 6 lead chưa liên hệ', why: 'Lead để quá 24h tỷ lệ chốt giảm mạnh', how: 'Mở trang Lead, lọc "Mới"', campaign: '', impact: '1–2 đơn' }]),
  JSON.stringify(['CPC Search - Dịch vụ chính', 'Tỷ lệ click ảo khung 1h–5h']), AI_MODEL, 14200, 2900, null);
console.log('Đã tạo dữ liệu demo:', db.prepare('SELECT COUNT(*) n FROM sessions').get().n, 'sessions,', db.prepare('SELECT COUNT(*) n FROM ip_flags').get().n, 'IP bị đánh dấu');
