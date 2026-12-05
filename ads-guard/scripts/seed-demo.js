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
import { saveInventory, placementCriterion } from '../src/inventory.js';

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
    const conv = Math.max(0, Math.round(clicks * (0.04 + r() * 0.03) * (id === '111' && d === 1 ? 0.3 : 1) * (id === '333' && d < 10 ? 0.55 : 1)));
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

// Ngân sách tháng, danh mục tài khoản (Script bản 7), đề xuất thêm từ khóa / loại trừ vị trí & vùng, mẫu quảng cáo AI viết
settings.set({ budgetPlan: JSON.stringify({ monthly: 45_000_000, tolerance: 10, alert: true }), _scriptVersion: '8', _scriptLastAt: String(now) });
saveInventory(db, {
  keywords: [{ ad_group_id: '1', campaign_id: '111', text: 'dịch vụ seo', match_type: 'PHRASE' }],
  ad_groups: [{ ad_group_id: '1', ad_group_name: 'SEO', campaign_id: '111', campaign_name: 'Search - Dịch vụ chính', final_url: 'https://example.vn/dich-vu', rsa: 1 },
    { ad_group_id: '2', ad_group_name: 'Thương hiệu', campaign_id: '222', campaign_name: 'Search - Thương hiệu', final_url: 'https://example.vn/', rsa: 2 }],
  placements: [
    { placement: 'mobileapp::2-com.puzzle.block.game', type: 'MOBILE_APPLICATION', name: 'Block Puzzle - Free Game', campaign_id: '333', channel: 'PERFORMANCE_MAX', impressions: 18400, clicks: 0, cost: 0, conversions: 0 },
    { placement: 'mobileapp::1-1234567890', type: 'MOBILE_APPLICATION', name: 'Flashlight LED Pro', campaign_id: '333', channel: 'PERFORMANCE_MAX', impressions: 9300, clicks: 0, cost: 0, conversions: 0 },
    { placement: 'docbao24h-online.xyz', type: 'WEBSITE', name: 'docbao24h-online.xyz', campaign_id: '333', channel: 'PERFORMANCE_MAX', impressions: 5200, clicks: 0, cost: 0, conversions: 0 },
  ],
  geo: [
    { campaign_id: '111', campaign_name: 'Search - Dịch vụ chính', geo_id: 'geoTargetConstants/1028581', geo_name: 'Ho Chi Minh City,Vietnam', geo_type: 'City', country_id: '2704', clicks: 2100, cost: 21_500_000, conversions: 96 },
    { campaign_id: '111', campaign_name: 'Search - Dịch vụ chính', geo_id: 'geoTargetConstants/1028580', geo_name: 'Hanoi,Vietnam', geo_type: 'City', country_id: '2704', clicks: 140, cost: 1_350_000, conversions: 1 },
    { campaign_id: '111', campaign_name: 'Search - Dịch vụ chính', geo_id: 'geoTargetConstants/2840', geo_name: 'United States', geo_type: 'Country', country_id: '2840', clicks: 35, cost: 420_000, conversions: 0 },
  ],
  ads: [{ ad_id: '7001', ad_group_id: '2', ad_group_name: 'Thương hiệu', campaign_id: '222', campaign_name: 'Search - Thương hiệu', type: 'RESPONSIVE_SEARCH_AD', approval: 'DISAPPROVED', review: 'REVIEWED', topics: ['DESTINATION_NOT_WORKING'], final_url: 'https://example.vn/khuyen-mai-cu' },
    { ad_id: '7002', ad_group_id: '1', ad_group_name: 'SEO', campaign_id: '111', campaign_name: 'Search - Dịch vụ chính', type: 'RESPONSIVE_SEARCH_AD', approval: 'APPROVED_LIMITED', review: 'REVIEWED', topics: ['TRADEMARKS_IN_AD_TEXT'], final_url: 'https://example.vn/dich-vu' }],
  urls: [{ url: 'https://example.vn/dich-vu', ads: 6, campaigns: ['Search - Dịch vụ chính'] }, { url: 'https://example.vn/', ads: 3, campaigns: ['Search - Thương hiệu'] },
    { url: 'https://example.vn/khuyen-mai-cu', ads: 1, campaigns: ['Search - Thương hiệu'] }],
}, { now });
db.prepare("UPDATE ads_urls SET ok = 1, status = 200, checked_at = ? WHERE url != 'https://example.vn/khuyen-mai-cu'").run(now - 2 * 3600_000);
db.prepare("UPDATE ads_urls SET ok = 0, status = 404, error = 'Không tìm thấy trang (404)', fails = 2, checked_at = ?, bad_since = ? WHERE url = 'https://example.vn/khuyen-mai-cu'").run(now - 1800_000, now - 3 * 3600_000);
const plItems = [['mobileapp::2-com.puzzle.block.game', 'MOBILE_APPLICATION', 'Block Puzzle - Free Game', 'ứng dụng trò chơi/tiện ích ít khả năng ra khách, 18.400 lượt hiển thị'],
  ['mobileapp::1-1234567890', 'MOBILE_APPLICATION', 'Flashlight LED Pro', 'ứng dụng trò chơi/tiện ích ít khả năng ra khách, 9.300 lượt hiển thị']]
  .map(([placement, type, name, why]) => ({ placement, type, name, why, cost: 0, clicks: 0, imp: 0, crit: placementCriterion(placement, type) }));
ra.run('harvest', 'add_keyword', '111', 'Search - Dịch vụ chính › SEO', JSON.stringify({ ad_group_id: '1', ad_group_name: 'SEO', text: 'dịch vụ seo tổng thể', match_type: 'PHRASE' }),
  'Khách tìm "dịch vụ seo tổng thể" ra 6 chuyển đổi (41 click, CPA 182.000 ₫, trung bình tài khoản 310.000 ₫, 30 ngày) nhưng chưa là từ khóa. Thêm vào nhóm "SEO" (khớp cụm từ) để chủ động đấu giá cụm này.', 'demo-kw', 'pending', 0, now - 1800_000, null, null, null);
ra.run('placement', 'exclude_placement', '', 'Cả tài khoản (Display, Video, Performance Max)', JSON.stringify({ items: plItems }),
  '2 vị trí đặt quảng cáo 30 ngày qua không ra chuyển đổi: "Block Puzzle - Free Game", "Flashlight LED Pro". Loại trừ ở cấp tài khoản để không chạy vào đó nữa.', 'demo-pl', 'pending', 0, now - 2400_000, null, null, null);
ra.run('geo', 'exclude_location', '111', 'Search - Dịch vụ chính', JSON.stringify({ items: [{ geo_id: 'geoTargetConstants/1028580', name: 'Hanoi', full: 'Hanoi,Vietnam', cost: 1350000, clicks: 140, conv: 1 }, { geo_id: 'geoTargetConstants/2840', name: 'United States', full: 'United States', cost: 420000, clicks: 35, conv: 0 }] }),
  '30 ngày qua tiêu 1.770.000 ₫ ở 2 vùng ngoài khu vực bán hàng (Hanoi, United States), có 1 chuyển đổi. Loại trừ các vùng này khỏi chiến dịch.', 'demo-geo', 'pending', 0, now - 3000_000, null, null, null);
settings.set({ rules: JSON.stringify({ geo: { mode: 'suggest', area: 'Hồ Chí Minh, Bình Dương, Đồng Nai', minCost: 100000 } }) });
db.prepare(`INSERT INTO rsa_drafts (ad_group_id, ad_group_name, campaign_id, campaign_name, final_url, headlines, descriptions, path1, path2, keywords, note, status, created_at, input_tokens, output_tokens)
  VALUES ('1','SEO','111','Search - Dịch vụ chính','https://example.vn/dich-vu',?,?,'dich-vu','seo',?,?,'draft',?,3800,900)`).run(
  JSON.stringify(['Dịch Vụ SEO Tổng Thể', 'Lên Top Google Bền Vững', 'Cam Kết Bằng Hợp Đồng', 'Báo Giá Trong 24 Giờ', '10 Năm Kinh Nghiệm SEO', 'Báo Cáo Minh Bạch Hằng Tháng', 'SEO Website Cho Doanh Nghiệp', 'Nhận Tư Vấn Miễn Phí', 'Tăng Khách Từ Google', 'Chuẩn SEO Mới Nhất 2026']),
  JSON.stringify(['Dịch vụ SEO tổng thể, lên top bền vững. Cam kết bằng hợp đồng, báo giá trong 24 giờ.', 'Đội ngũ 10 năm kinh nghiệm, báo cáo từ khóa minh bạch hằng tháng. Gọi ngay để được tư vấn.', 'Tăng khách hàng từ Google mà không phụ thuộc quảng cáo. Nhận phân tích website miễn phí.']),
  JSON.stringify(['dịch vụ seo tổng thể', 'dịch vụ seo', 'công ty seo uy tín', 'báo giá seo']), 'Nhấn mạnh "tổng thể" và cam kết hợp đồng — 2 cụm khách tìm nhiều nhất và ra đơn tốt nhất.', now - 600_000);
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
// Nhập doanh thu (Google Sheet): ghép đơn vào lead chốt + vài đơn chưa khớp; trạng thái sao lưu Google Drive
{
  const { makeRevenue } = await import('../src/revenue.js');
  const rev = makeRevenue({ db, settings });
  const won = db.prepare("SELECT id, phone, created_at FROM leads WHERE phone IS NOT NULL AND status IN ('won','contacted') ORDER BY id DESC LIMIT 12").all();
  const d = (t) => new Date(t + 7 * 3600_000).toISOString().slice(0, 10).split('-').reverse().join('/');
  const rows = [['Mã đơn', 'Ngày chốt', 'Số điện thoại', 'Tổng tiền', 'Trạng thái']];
  won.forEach((l, i) => rows.push([`DH${1200 + i}`, d(l.created_at + (i + 1) * 86400_000 / 2), l.phone, (8 + (i * 7) % 25) * 1_000_000 + '', i === 3 ? 'Đã huỷ' : 'Hoàn thành']));
  rows.push(['DH1290', d(now - 2 * 86400_000), '0938111222', '12.500.000', 'Hoàn thành'], ['DH1291', d(now - 86400_000), '0907333444', '6.000.000', 'Hoàn thành']);
  settings.set({ revenue: JSON.stringify({ sheetUrl: '', auto: true, map: {} }), revenueKey: 'demo-revenue-key-0123456789' });
  rev.importRows(rows, { source: 'sheet' });
}
settings.set({ backup: JSON.stringify({ on: true, keep: 30, folderId: 'demo', lastAt: now - 5 * 3600_000, lastOk: true, lastDay: ymd(now), lastTrigger: 'auto',
  files: [{ db: 'main', name: 'adsguard-main.db.gz', size: 3_400_000 }] }), _googleScopes: 'openid email https://www.googleapis.com/auth/drive.file' });
// Nhật ký thay đổi Google Ads + cảnh báo bất thường
{
  const { makeChanges } = await import('../src/changes.js');
  const { makeAnomaly } = await import('../src/anomaly.js');
  let an = null;
  const ch = makeChanges({ db, settings, config: () => an.config() });
  an = makeAnomaly({ db, settings, changes: ch });
  const at = (d, hm) => `${ymd(now - d * 86400_000)} ${hm}:00.000000`;
  const B = (v) => ({ campaignBudget: { amountMicros: String(v * 1e6) } });
  ch.save([
    { at: at(10, '09:12'), type: 'CAMPAIGN', resource: 'customers/1/campaigns/333', fields: 'target_cpa.target_cpa_micros', op: 'UPDATE', campaign_id: '333',
      old: { campaign: { maximizeConversions: { targetCpaMicros: '250000000000' } } }, new: { campaign: { maximizeConversions: { targetCpaMicros: '160000000000' } } }, user: 'minh@agency-demo.vn', client: 'GOOGLE_ADS_WEB_CLIENT' },
    { at: at(9, '14:40'), type: 'CAMPAIGN_BUDGET', resource: 'customers/1/campaignBudgets/9', fields: 'amount_micros', op: 'UPDATE', campaign_id: '111', old: B(800000), new: B(900000), user: 'minh@agency-demo.vn', client: 'GOOGLE_ADS_WEB_CLIENT' },
    { at: at(5, '03:05'), type: 'AD_GROUP_AD', resource: 'customers/1/adGroupAds/5~61', op: 'CREATE', campaign_id: '222', new: { adGroupAd: { ad: { type: 'RESPONSIVE_SEARCH_AD' } } }, client: 'GOOGLE_ADS_RECOMMENDATIONS' },
    { at: at(3, '10:20'), type: 'CAMPAIGN', resource: 'customers/1/campaigns/111', fields: 'bidding_strategy_type', op: 'UPDATE', campaign_id: '111',
      old: { campaign: { biddingStrategyType: 'TARGET_SPEND' } }, new: { campaign: { biddingStrategyType: 'MAXIMIZE_CONVERSIONS' } }, user: 'lan@agency-demo.vn', client: 'GOOGLE_ADS_WEB_CLIENT' },
    { at: at(2, '16:02'), type: 'CAMPAIGN_CRITERION', resource: 'customers/1/campaignCriteria/111~88', fields: 'bid_modifier', op: 'UPDATE', campaign_id: '111',
      old: { campaignCriterion: { device: { type: 'MOBILE' }, bidModifier: 1 } }, new: { campaignCriterion: { device: { type: 'MOBILE' }, bidModifier: 1.2 } }, user: 'lan@agency-demo.vn', client: 'GOOGLE_ADS_WEB_CLIENT' },
    ...['miễn phí', 'tuyển dụng', 'học seo', 'tự làm'].map((t, i) => ({ at: at(4, `11:0${i}`), type: 'CAMPAIGN_CRITERION', resource: `customers/1/campaignCriteria/111~${200 + i}`, op: 'CREATE', campaign_id: '111',
      new: { campaignCriterion: { negative: true, keyword: { text: t, matchType: 'PHRASE' } } }, user: 'minh@agency-demo.vn', client: 'GOOGLE_ADS_SCRIPTS' })),
    ...[1, 2, 3, 4, 5, 6].map((i) => ({ at: at(1, `0${i}:15`), type: 'CAMPAIGN_CRITERION', resource: `customers/1/campaignCriteria/111~${300 + i}`, op: 'CREATE', campaign_id: '111',
      new: { campaignCriterion: { negative: true, ipBlock: { ipAddress: `113.161.${20 + i}.${7 * i}` } } }, user: 'minh@agency-demo.vn', client: 'GOOGLE_ADS_SCRIPTS' })),
  ], { now });
  ch.updateImpacts(now);
  an.detect(ymd(now - 86400_000), now);
}
console.log('Đã tạo dữ liệu demo:', db.prepare('SELECT COUNT(*) n FROM sessions').get().n, 'sessions,', db.prepare('SELECT COUNT(*) n FROM ip_flags').get().n, 'IP bị đánh dấu');
