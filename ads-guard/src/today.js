// "Việc cần làm hôm nay": gom mọi thứ cần người xử lý thành 1 danh sách, việc gấp nhất lên đầu.
// Mỗi việc: { key, level: critical|warning|info, title, detail, href, cta, perm, n }
// Chỉ đọc dữ liệu đã có — không gọi Google, không gửi gì ra ngoài.
import { anomalies } from './api.js';
import { healthSummary } from './monitor.js';
import { wastedTerms } from './terms.js';
import { toRange } from './range.js';

const LEVEL = { critical: 0, warning: 1, info: 2 };
const nf = new Intl.NumberFormat('vi-VN');
const money = (v) => nf.format(Math.round(v || 0)) + ' ₫';
const ago = (ms, now) => {
  const m = Math.max(0, Math.round((now - ms) / 60_000));
  return m < 60 ? `${m} phút` : m < 48 * 60 ? `${Math.round(m / 60)} giờ` : `${Math.round(m / 1440)} ngày`;
};
const SYNC_NAME = { google_ads: 'Google Ads', google_ads_script: 'Google Ads Script', click_view: 'Từ khóa từng click', ga4: 'Google Analytics 4', search_console: 'Search Console', offline_conversions: 'Đẩy chuyển đổi về Ads', won_leads: 'Đẩy đơn chốt về Ads' };

export function makeToday({ db, budget = null, adHealth = null, adsplus = null }) {
  const safe = (f, d) => { try { return f(); } catch { return d; } };

  function list(now = Date.now()) {
    const out = [];
    const add = (x) => out.push({ n: 1, ...x });

    // 1. Quảng cáo bất thường hôm qua (Google Ads)
    for (const a of safe(() => anomalies(db), [])) {
      add({ key: 'anomaly', level: a.level, perm: 'optimize.view', title: `${a.campaign}: ${a.msg}`, detail: `Số liệu ngày ${a.date.split('-').reverse().join('/')}`,
        href: /CPA|Chuyển đổi giảm/.test(a.msg) ? '/kpi#vi-sao' : '/optimize#bien-dong', cta: /CPA|Chuyển đổi giảm/.test(a.msg) ? 'Xem nguyên nhân' : 'Xem chi tiết' });
    }

    // 2. Website / tracking hỏng
    const h = safe(() => healthSummary(db, now), null);
    if (h) {
      const down = h.sites.filter((s) => !s.up);
      if (h.on && down.length) add({ key: 'site_down', level: 'critical', perm: 'dashboard.view', n: down.length, title: down.length === 1 ? `Website không truy cập được: ${down[0].url}` : `${down.length} trang website không truy cập được`,
        detail: `Lỗi từ ${ago(Math.min(...down.map((s) => s.since || now)), now)} trước. Quảng cáo vẫn tiêu tiền vào trang lỗi.`, href: '/#healthCard', cta: 'Kiểm tra' });
      for (const i of h.issues) add({ key: 'tracking', level: i.level === 'critical' ? 'critical' : 'warning', perm: 'dashboard.view', title: i.title, detail: i.msg, href: '/#healthCard', cta: 'Xem cách sửa' });
    }

    // 3. Quảng cáo bị từ chối / link quảng cáo lỗi
    const ah = safe(() => adHealth?.status().counts, null);
    if (ah?.disapproved) add({ key: 'disapproved', level: 'critical', perm: 'optimize.view', n: ah.disapproved, title: `${ah.disapproved} quảng cáo bị Google từ chối`, detail: 'Quảng cáo bị từ chối không chạy. Sửa nội dung rồi gửi duyệt lại.', href: '/optimize#suc-khoe', cta: 'Xem quảng cáo' });
    if (ah?.broken) add({ key: 'broken_url', level: 'critical', perm: 'optimize.view', n: ah.broken, title: `${ah.broken} link quảng cáo đang lỗi`, detail: 'Khách bấm quảng cáo nhưng không vào được trang.', href: '/optimize#suc-khoe', cta: 'Xem link lỗi' });

    // 4. Khách chưa được gọi (30 ngày gần nhất)
    const fresh = safe(() => db.prepare("SELECT COUNT(*) n, MIN(created_at) oldest FROM leads WHERE status = 'new' AND quality != 'spam' AND created_at > ?").get(now - 30 * 86_400_000), { n: 0 });
    if (fresh.n) {
      const late = now - fresh.oldest > 2 * 3_600_000;
      add({ key: 'fresh_leads', level: late ? 'critical' : 'warning', perm: 'leads.view', n: fresh.n, title: `${fresh.n} khách chưa được liên hệ`,
        detail: `Khách chờ lâu nhất: ${ago(fresh.oldest, now)}. Gọi trong 15 phút đầu dễ chốt hơn nhiều lần.`, href: '/leads', cta: 'Gọi khách' });
    }

    // 5. Đề xuất tối ưu chờ duyệt
    const rules = safe(() => db.prepare("SELECT COUNT(*) n FROM rule_actions WHERE status = 'pending'").get().n, 0);
    if (rules) add({ key: 'rules', level: 'warning', perm: 'optimize.view', n: rules, title: `${rules} đề xuất tối ưu chờ duyệt`, detail: 'Hệ thống đã phân tích và đề xuất. Duyệt thì Google Ads tự áp dụng.', href: '/optimize#quy-tac', cta: 'Duyệt' });

    // 6. Ngân sách tháng lệch kế hoạch
    const pace = safe(() => budget?.pacing(now), null);
    if (pace && (pace.status === 'over' || pace.status === 'under')) add({ key: 'budget', level: pace.status === 'over' ? 'warning' : 'info', perm: 'optimize.view',
      title: pace.status === 'over' ? `Dự kiến vượt ngân sách tháng ${money(pace.diff)}` : `Đang tiêu chậm hơn kế hoạch ${money(-pace.diff)}`, detail: pace.advice, href: '/optimize#ngan-sach', cta: 'Chỉnh ngân sách' });

    // 7. IP nghi click ảo chờ duyệt
    const flags = safe(() => db.prepare("SELECT COUNT(*) n FROM ip_flags WHERE status = 'pending'").get().n, 0);
    if (flags) add({ key: 'ip_flags', level: 'warning', perm: 'dashboard.view', n: flags, title: `${flags} IP nghi click ảo chờ duyệt`, detail: 'Duyệt để chặn trên Google Ads, hoặc bỏ qua nếu là khách thật.', href: '/#flagsCard', cta: 'Duyệt IP' });

    // 8. Cụm từ tìm kiếm lãng phí
    const w = safe(() => wastedTerms(db, 30), null);
    if (w?.terms?.length && w.totalWasted > 0) add({ key: 'waste', level: 'info', perm: 'dashboard.view', n: w.terms.length, title: `${w.terms.length} cụm từ tìm kiếm tốn ${money(w.totalWasted)} mà không ra khách`,
      detail: 'Thêm làm từ khóa phủ định để ngừng trả tiền cho các lượt tìm này.', href: '/#wasteCard', cta: 'Phủ định' });

    // 9. Điểm chất lượng tụt
    const qs = safe(() => adsplus?.qsDrops() || [], []);
    if (qs.length) add({ key: 'qs_drop', level: 'info', perm: 'optimize.view', n: qs.length, title: `${qs.length} từ khóa bị tụt Điểm chất lượng`, detail: 'Điểm thấp làm giá mỗi click cao hơn. Xem gợi ý sửa từng từ khóa.', href: '/adsplus#qs', cta: 'Xem từ khóa' });

    // 10. Đồng bộ dữ liệu lỗi (lần chạy gần nhất của mỗi nguồn, trong 3 ngày)
    const syncs = safe(() => db.prepare(`SELECT s.source, s.message, s.at FROM sync_log s JOIN (SELECT source, MAX(id) id FROM sync_log GROUP BY source) m ON m.id = s.id
      WHERE s.ok = 0 AND s.at > ?`).all(now - 3 * 86_400_000), []);
    if (syncs.length) add({ key: 'sync', level: 'warning', perm: 'settings', n: syncs.length, title: `Không lấy được dữ liệu: ${syncs.map((s) => SYNC_NAME[s.source] || s.source).join(', ')}`,
      detail: String(syncs[0].message || '').slice(0, 200), href: '/settings', cta: 'Mở Cài đặt' });

    // 11. Chuyển đổi không đẩy được về Google Ads (7 ngày) → Google tối ưu sai vì thiếu số
    const upErr = safe(() => db.prepare("SELECT COUNT(*) n, MAX(upload_error) e FROM conversions WHERE uploaded_to_ads = -1 AND created_at > ?").get(now - 7 * 86_400_000), null);
    if (upErr?.n) add({ key: 'conv_upload', level: 'warning', perm: 'dashboard.view', n: upErr.n, title: `${upErr.n} chuyển đổi không đẩy được về Google Ads`,
      detail: `Google Ads thiếu số này nên tối ưu sai. Lỗi: ${String(upErr.e || '').slice(0, 160)}`, href: '/conversions?upload=error', cta: 'Xem danh sách' });

    return out.sort((a, b) => LEVEL[a.level] - LEVEL[b.level]);
  }

  // Số liệu theo ngày cho đường xu hướng nhỏ ở 4 ô chính
  function trend(range) {
    const R = toRange(range);
    const cost = new Map(db.prepare('SELECT date, SUM(cost) c FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY date').all(R.from, R.to).map((r) => [r.date, r.c]));
    const lead = new Map(db.prepare(`SELECT date(created_at/1000, 'unixepoch', '+7 hours') d,
        SUM(CASE WHEN quality IN ('ok','suspect') AND status != 'junk' THEN 1 ELSE 0 END) valid,
        SUM(CASE WHEN gclid IS NOT NULL AND quality IN ('ok','suspect') AND status != 'junk' THEN 1 ELSE 0 END) ads,
        COALESCE(SUM(CASE WHEN status = 'won' THEN value ELSE 0 END), 0) revenue
      FROM leads WHERE created_at BETWEEN ? AND ? GROUP BY d`).all(R.since, R.until).map((r) => [r.d, r]));
    const days = [];
    for (let t = Date.parse(R.from + 'T00:00:00Z'); t <= Date.parse(R.to + 'T00:00:00Z') && days.length < 400; t += 86_400_000) {
      const d = new Date(t).toISOString().slice(0, 10), l = lead.get(d) || {};
      days.push({ date: d, cost: Math.round(cost.get(d) || 0), leads: l.valid || 0, adsLeads: l.ads || 0, revenue: l.revenue || 0 });
    }
    return days;
  }

  return { list, trend };
}
