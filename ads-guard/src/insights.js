// 59–68. Ghép Google Ads × Search Console × GA4 × dữ liệu website để tìm chỗ tối ưu chuyển đổi:
// 59 trả tiền cho từ khóa đã đứng top tự nhiên (+ đo trước/sau khi giảm thầu), 60 từ khóa tự nhiên quảng cáo chưa phủ,
// 61 cụm từ quảng cáo ra đơn → gợi ý nội dung SEO, 62 chất lượng trang đích theo chiến dịch/từ khóa, 63 đối chiếu chuyển đổi 3 nguồn,
// 64 kiểm tra cài đặt chuyển đổi trong Google Ads, 65 hành trình trước khi ra khách, 66 trang "Cơ hội" gom tất cả,
// 67 phễu một màn hình, 68 so sánh thiết bị từng bước.
import { config, enabled } from './config.js';
import { reconcile } from './monitor.js';
import { pageKey } from './cro.js';
import { normKw } from './inventory.js';
import { makeRange, compareRange, vnDate } from './range.js';

const DAY = 86400_000;
export const DEVICE = { mobile: 'Điện thoại', desktop: 'Máy tính', tablet: 'Máy tính bảng', other: 'Khác' };
const nq = (s) => String(s || '').toLowerCase().normalize('NFC').replace(/\s+/g, ' ').trim();
const pathOf = (u) => { const k = pageKey(u || ''); try { return k ? new URL(k).pathname : ''; } catch { return ''; } };
const money = (v) => `${new Intl.NumberFormat('vi-VN').format(Math.round(v || 0))} ₫`;
const pct = (v) => (v == null ? '–' : `${Math.round(v * 100)}%`);
const div = (a, b) => (b ? a / b : null);
const AD = '(s.gclid IS NOT NULL OR s.gbraid IS NOT NULL OR s.wbraid IS NOT NULL)';
const LEAD_OK = "quality IN ('ok','suspect') AND status != 'junk'";

// Danh mục chuyển đổi kiểu "khách hàng tiềm năng" (nên đếm 1 lần mỗi click)
const LEAD_CATS = new Set(['SUBMIT_LEAD_FORM', 'CONTACT', 'PHONE_CALL_LEAD', 'IMPORTED_LEAD', 'QUALIFIED_LEAD', 'CONVERTED_LEAD', 'BOOK_APPOINTMENT', 'REQUEST_QUOTE', 'SIGNUP', 'GET_DIRECTIONS', 'OUTBOUND_CLICK']);
const WEAK_CATS = new Set(['PAGE_VIEW', 'ENGAGEMENT', 'DEFAULT', 'STORE_VISIT']);
export const CAT_LABEL = { SUBMIT_LEAD_FORM: 'Gửi biểu mẫu', CONTACT: 'Liên hệ', PHONE_CALL_LEAD: 'Cuộc gọi', IMPORTED_LEAD: 'Lead nhập vào', QUALIFIED_LEAD: 'Lead đủ điều kiện',
  CONVERTED_LEAD: 'Lead đã chốt', BOOK_APPOINTMENT: 'Đặt lịch', REQUEST_QUOTE: 'Yêu cầu báo giá', SIGNUP: 'Đăng ký', GET_DIRECTIONS: 'Chỉ đường', OUTBOUND_CLICK: 'Nhấp ra ngoài',
  PAGE_VIEW: 'Xem trang', ENGAGEMENT: 'Tương tác', DEFAULT: 'Khác', PURCHASE: 'Mua hàng', ADD_TO_CART: 'Thêm vào giỏ', BEGIN_CHECKOUT: 'Bắt đầu thanh toán', STORE_VISIT: 'Ghé cửa hàng' };
const CONV_PATH = 'Google Ads → Mục tiêu → Chuyển đổi → Tóm tắt';

export function makeInsights({ db, settings, rules = null, telegram = null, scriptVersion = () => 0 }) {
  const state = (key) => db.prepare('SELECT status, at FROM insight_state WHERE key = ?').get(key);
  const extraSources = []; // các trang khác (chất lượng lead, đa kênh, đo lường nâng cao) góp thêm cơ hội
  const dismissed = (key, now = Date.now()) => { const s = state(key); return s && s.status === 'dismissed' && now - s.at < 30 * DAY; };

  // ---------- 59. Trả tiền cho từ khóa đã đứng top tự nhiên ----------
  function paidTerms(R) {
    return db.prepare(`SELECT term q, SUM(impressions) impr, SUM(clicks) clicks, SUM(cost) cost, SUM(conversions) conv, GROUP_CONCAT(DISTINCT campaign_name) camps
      FROM search_terms_daily WHERE date BETWEEN ? AND ? GROUP BY term`).all(R.from, R.to).reduce((m, r) => {
      const k = nq(r.q), x = m.get(k) || { q: k, impr: 0, clicks: 0, cost: 0, conv: 0, camps: new Set() };
      x.impr += r.impr; x.clicks += r.clicks; x.cost += r.cost; x.conv += r.conv; for (const c of String(r.camps || '').split(',')) if (c) x.camps.add(c);
      m.set(k, x); return m;
    }, new Map());
  }
  function orgTerms(R) {
    return new Map(db.prepare(`SELECT query q, SUM(clicks) clicks, SUM(impressions) impr, SUM(position * impressions) / MAX(1, SUM(impressions)) pos
      FROM gsc_query_daily WHERE date BETWEEN ? AND ? GROUP BY query`).all(R.from, R.to).map((r) => [nq(r.q), r]));
  }
  const hasGsc = () => !!db.prepare('SELECT 1 FROM gsc_query_daily LIMIT 1').get();
  const hasTerms = () => !!db.prepare('SELECT 1 FROM search_terms_daily LIMIT 1').get();

  function overlap(R) {
    const paid = paidTerms(R), org = orgTerms(R), month = 30 / R.days;
    const watching = new Map(db.prepare('SELECT * FROM seo_watch').all().map((w) => [w.query, w]));
    const items = [];
    for (const [q, p] of paid) {
      const o = org.get(q);
      if (!o || p.cost <= 0 || o.impr < 20 || o.pos > 3.5) continue;
      const top1 = o.pos <= 1.5;
      const save = p.cost * (top1 ? 0.6 : 0.35) * month;
      items.push({ query: q, paidClicks: p.clicks, cost: p.cost, conv: p.conv, orgClicks: o.clicks, orgImpr: o.impr, pos: Math.round(o.pos * 10) / 10, campaigns: [...p.camps].slice(0, 3),
        saveMonthly: Math.round(save), advice: top1 ? 'Đang đứng đầu tự nhiên — thử hạ giá thầu 30–50% (hoặc tạm dừng) 14 ngày rồi đo' : 'Đang top 2–3 tự nhiên — thử hạ giá thầu 20–30% rồi đo',
        watching: watching.has(q) });
    }
    items.sort((a, b) => b.saveMonthly - a.saveMonthly);
    return { items: items.slice(0, 60), total: items.reduce((s, x) => s + x.saveMonthly, 0), ready: { gsc: hasGsc(), terms: hasTerms() } };
  }

  // Đo trước / sau: tổng click (quảng cáo + tự nhiên) mỗi ngày trước và sau khi hạ thầu
  function sumDaily(q, from, to) {
    const p = db.prepare('SELECT COALESCE(SUM(clicks),0) c, COALESCE(SUM(cost),0) cost FROM search_terms_daily WHERE lower(term) = ? AND date BETWEEN ? AND ?').get(q, from, to);
    const o = db.prepare('SELECT COALESCE(SUM(clicks),0) c FROM gsc_query_daily WHERE query = ? AND date BETWEEN ? AND ?').get(q, from, to);
    return { paid: p.c, cost: p.cost, org: o.c };
  }
  function watch(query, by = '', now = Date.now()) {
    const q = nq(query); if (!q) throw new Error('Thiếu từ khóa');
    // Search Console trễ ~2–3 ngày → mốc trước cũng bỏ 3 ngày gần nhất (như mốc sau), đủ 14 ngày
    const today = vnDate(now), from = vnDate(now - 16 * DAY), to = vnDate(now - 3 * DAY);
    const b = sumDaily(q, from, to);
    db.prepare('INSERT OR REPLACE INTO seo_watch VALUES (?,?,?,?,?,?,?,?,?)').run(q, 'lower_bid', today, b.paid, b.org, b.cost, 14, now, String(by).slice(0, 60));
    db.prepare('INSERT OR REPLACE INTO insight_state VALUES (?,?,?,?)').run(`overlap|${q}`, 'doing', 'Đang đo sau khi hạ thầu', now);
    return watchList(now).find((w) => w.query === q);
  }
  function unwatch(query) { db.prepare('DELETE FROM seo_watch WHERE query = ?').run(nq(query)); db.prepare('DELETE FROM insight_state WHERE key = ?').run(`overlap|${nq(query)}`); }
  function watchList(now = Date.now()) {
    return db.prepare('SELECT * FROM seo_watch ORDER BY at DESC').all().map((w) => {
      // Search Console trễ ~2–3 ngày → chỉ đo tới 3 ngày trước
      const end = vnDate(now - 3 * DAY), days = Math.max(0, Math.round((Date.parse(end) - Date.parse(w.started)) / DAY) + 1);
      const a = days > 0 ? sumDaily(w.query, w.started, end) : { paid: 0, org: 0, cost: 0 };
      const bd = w.base_days || 14, before = (w.base_paid + w.base_org) / bd, after = days ? (a.paid + a.org) / days : null;
      const saved = days ? (w.base_cost / bd - a.cost / days) * 30 : 0;
      let verdict = 'measuring', text = `Đang đo (${days}/14 ngày)`;
      if (days >= 10 && after != null) {
        if (after >= before * 0.9) { verdict = 'good'; text = `Giữ được ${pct(div(after, before))} lượt click, tiết kiệm ≈ ${money(saved)}/tháng — nên giữ mức thầu mới`; }
        else { verdict = 'bad'; text = `Tổng click giảm còn ${pct(div(after, before))} — nên trả lại giá thầu cũ`; }
      }
      return { query: w.query, started: w.started, by: w.by_name, days, before: { paid: w.base_paid / bd, org: w.base_org / bd, cost: w.base_cost / bd }, after: days ? { paid: a.paid / days, org: a.org / days, cost: a.cost / days } : null, saved: Math.round(saved), verdict, text };
    });
  }

  // ---------- 60. Từ khóa có nhu cầu (tự nhiên) mà quảng cáo chưa phủ ----------
  function adGroupsByToken() {
    const rows = db.prepare('SELECT k.text, g.ad_group_id, g.ad_group_name, g.campaign_id, g.campaign_name FROM ads_keywords k JOIN ads_ad_groups g ON g.ad_group_id = k.ad_group_id').all();
    return rows;
  }
  function gaps(R) {
    const org = orgTerms(R), paid = paidTerms(R);
    const kws = new Set(db.prepare('SELECT text FROM ads_keywords').all().map((r) => normKw(r.text)));
    const negs = new Set(db.prepare("SELECT text FROM neg_queue WHERE status != 'rejected'").all().map((r) => normKw(r.text)));
    const groups = adGroupsByToken();
    const items = [];
    for (const [q, o] of org) {
      if (o.impr < 50 * (R.days / 30) || o.pos < 7.5 || o.pos > 30 || q.length < 4 || q.split(' ').length > 7) continue;
      if (paid.has(q) || kws.has(normKw(q)) || negs.has(normKw(q)) || state(`gap|${q}`)?.status === 'done') continue;
      // Gợi ý nhóm quảng cáo có từ khóa trùng nhiều chữ nhất
      const tok = new Set(q.split(' ').filter((w) => w.length > 1));
      let best = null, bestN = 0;
      for (const g of groups) { const n = nq(g.text).split(' ').filter((w) => tok.has(w)).length; if (n > bestN) { bestN = n; best = g; } }
      items.push({ query: q, impr: o.impr, clicks: o.clicks, pos: Math.round(o.pos * 10) / 10, match: 'PHRASE',
        adGroup: best && bestN >= Math.min(2, tok.size) ? { id: best.ad_group_id, name: best.ad_group_name, campaign: best.campaign_name, campaign_id: best.campaign_id } : null });
    }
    items.sort((a, b) => b.impr - a.impr);
    return { items: items.slice(0, 60), ready: { gsc: hasGsc(), inventory: groups.length > 0 } };
  }
  async function addKeyword(b) {
    if (!rules) throw new Error('Chưa sẵn sàng');
    // Google không nhận ký tự đặc biệt trong từ khóa; tối đa 10 từ / 80 ký tự
    const q = nq(String(b.query || '').replace(/[!@%^*()={}~`<>?\\|,;"[\]+]/g, ' ')).split(' ').slice(0, 10).join(' ').slice(0, 80);
    if (!q || !b.ad_group_id) throw new Error('Chọn nhóm quảng cáo');
    const g = db.prepare('SELECT * FROM ads_ad_groups WHERE ad_group_id = ?').get(String(b.ad_group_id));
    if (!g) throw new Error('Không tìm thấy nhóm quảng cáo — đồng bộ lại danh mục tài khoản');
    const match = ['PHRASE', 'EXACT', 'BROAD'].includes(b.match) ? b.match : 'PHRASE';
    // rule: 'gap' (từ khóa Search Console chưa phủ — mặc định) | 'matchtype' (🔬 thêm bản cụm từ cho từ khóa rộng kém)
    // 'term' = thêm từ tab Cụm từ tìm kiếm (Phân tích chỉ số)
    const rule = b.rule === 'matchtype' ? 'matchtype' : b.rule === 'term' ? 'term' : 'gap';
    const reason = String(b.reason || '').replace(/\s+/g, ' ').trim().slice(0, 300) || `Từ khóa "${q}" có nhiều lượt tìm trên Google (Search Console) nhưng quảng cáo chưa phủ`;
    // bản cụm từ của từ khóa rộng: chống trùng theo cả kiểu khớp (cùng chữ đã thêm bản rộng qua gợi ý Search Console vẫn thêm được bản cụm từ)
    const dedupe = rule === 'matchtype' ? `mt|${g.ad_group_id}|${q}|${match}` : rule === 'term' ? `term|${g.ad_group_id}|${q}|${match}` : `gap|${g.ad_group_id}|${q}`;
    const dup = db.prepare("SELECT id, status FROM rule_actions WHERE dedupe = ?").get(dedupe);
    // Lần trước lỗi / bị từ chối → cho thêm lại
    if (dup && rule === 'term' && ['failed', 'rejected', 'expired'].includes(dup.status)) db.prepare('DELETE FROM rule_actions WHERE id = ?').run(dup.id);
    else if (dup) return { status: dup.status, message: `Từ khóa "${q}" đã có trong hàng chờ thay đổi của nhóm này` };
    // Đề xuất "thêm từ khóa đang ra đơn" cùng chữ đang chờ duyệt → người dùng đã tự thêm, bỏ đề xuất để khỏi thêm trùng
    if (rule === 'term') for (const a of db.prepare("SELECT id, params FROM rule_actions WHERE kind = 'add_keyword' AND status = 'pending'").all()) {
      let t = ''; try { t = nq(JSON.parse(a.params || '{}').text); } catch { /* bỏ qua */ }
      if (t === q) db.prepare("UPDATE rule_actions SET status = 'expired', decided_at = ? WHERE id = ?").run(Date.now(), a.id);
    }
    // Bấm nút chính là duyệt: vào hàng chờ ở trạng thái 'approved'
    const r = await rules.enqueue({ rule, kind: 'add_keyword', campaign_id: g.campaign_id, campaign_name: `${g.campaign_name} › ${g.ad_group_name}`,
      params: { ad_group_id: g.ad_group_id, text: q, match_type: match }, reason, dedupe });
    // Chỉ ẩn gợi ý Search Console khi thêm từ chính gợi ý đó
    if (rule === 'gap') db.prepare('INSERT OR REPLACE INTO insight_state VALUES (?,?,?,?)').run(`gap|${q}`, 'done', r.message, Date.now());
    return r;
  }

  // ---------- 61. Cụm từ quảng cáo ra đơn → gợi ý nội dung SEO ----------
  function seoIdeas(R) {
    const paid = paidTerms(R), org = orgTerms(R), month = 30 / R.days;
    const items = [];
    for (const [q, p] of paid) {
      if (p.conv < 2 || p.cost <= 0) continue;
      const o = org.get(q);
      if (o && o.pos <= 10) continue;
      items.push({ query: q, conv: p.conv, cost: p.cost, cpa: p.cost / p.conv, pos: o ? Math.round(o.pos * 10) / 10 : null, orgImpr: o?.impr || 0, costMonthly: Math.round(p.cost * month),
        idea: o ? `Đang ở vị trí ${Math.round(o.pos)} tự nhiên — viết/tối ưu một trang riêng cho "${q}" để lên trang 1` : `Chưa có mặt trên kết quả tự nhiên — viết bài / trang dịch vụ nhắm đúng "${q}"` });
    }
    items.sort((a, b) => b.costMonthly - a.costMonthly);
    return { items: items.slice(0, 40), ready: { gsc: hasGsc(), terms: hasTerms() } };
  }

  // ---------- 62. Chất lượng trang đích theo chiến dịch / từ khóa ----------
  function adSessions(R) {
    return db.prepare(`SELECT s.id, s.landing_url, s.device, s.duration_ms, s.max_scroll, s.pageviews, s.utm_campaign, s.utm_term, m.campaign_name, m.keyword,
        EXISTS (SELECT 1 FROM leads l WHERE l.session_id = s.id AND l.${LEAD_OK}) lead
      FROM sessions s LEFT JOIN gclid_map m ON m.gclid = s.gclid
      WHERE s.started_at BETWEEN ? AND ? AND ${AD} AND s.webdriver = 0 AND s.fraud_score < ?`).all(R.since, R.until, config.fraudThreshold);
  }
  function landing(R, by = 'page') {
    if (!['page', 'campaign', 'keyword'].includes(by)) by = 'page';
    const rows = adSessions(R);
    // Chi phí theo chiến dịch → chia cho trang đích theo số lượt truy cập
    const campCost = new Map(db.prepare('SELECT campaign_name n, SUM(cost) c FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY campaign_name').all(R.from, R.to).map((r) => [r.n, r.c]));
    const campSess = new Map(); for (const s of rows) { const c = s.campaign_name || s.utm_campaign || ''; campSess.set(c, (campSess.get(c) || 0) + 1); }
    const keyOf = (s) => by === 'campaign' ? (s.campaign_name || s.utm_campaign || '(không rõ chiến dịch)') : by === 'keyword' ? (s.keyword || s.utm_term || '(không rõ từ khóa)') : (pathOf(s.landing_url) || '(không rõ)');
    const m = new Map();
    for (const s of rows) {
      const k = keyOf(s), x = m.get(k) || { key: k, sessions: 0, quick: 0, deep: 0, dur: 0, leads: 0, mobile: 0, mobileQuick: 0, cost: 0, url: s.landing_url };
      const quick = (s.duration_ms || 0) < 10_000 && (s.pageviews || 1) <= 1 && (s.max_scroll || 0) < 50;
      x.sessions++; x.quick += quick ? 1 : 0; x.deep += (s.max_scroll >= 50 || s.duration_ms >= 30_000) ? 1 : 0; x.dur += Math.min(s.duration_ms || 0, 1800_000); x.leads += s.lead ? 1 : 0;
      if (s.device === 'mobile') { x.mobile++; x.mobileQuick += quick ? 1 : 0; }
      const c = s.campaign_name || s.utm_campaign || ''; if (campCost.has(c)) x.cost += campCost.get(c) / (campSess.get(c) || 1);
      m.set(k, x);
    }
    const tot = [...m.values()].reduce((a, x) => ({ sessions: a.sessions + x.sessions, quick: a.quick + x.quick, leads: a.leads + x.leads }), { sessions: 0, quick: 0, leads: 0 });
    const avgQuick = div(tot.quick, tot.sessions), avgLead = div(tot.leads, tot.sessions);
    // GA4 (nếu có): tương tác + sự kiện chính theo trang đích
    const ga = new Map();
    for (const r of db.prepare('SELECT page, campaign, SUM(sessions) s, SUM(engaged) e, SUM(key_events) k, SUM(avg_duration * sessions) d FROM ga4_landing GROUP BY ' + (by === 'campaign' ? 'campaign' : 'page')).all()) {
      ga.set(by === 'campaign' ? r.campaign : (r.page || '').split('?')[0].replace(/\/+$/, '') || '/', r);
    }
    const speed = new Map();
    for (const r of db.prepare('SELECT url, facts FROM lp_audits WHERE id IN (SELECT MAX(id) FROM lp_audits GROUP BY url)').all()) {
      try { const f = JSON.parse(r.facts || '{}'); if (f.psi?.score != null) speed.set(pathOf(r.url), f.psi.score); } catch { /* bỏ */ }
    }
    const items = [...m.values()].filter((x) => x.sessions >= 5).map((x) => {
      const g = by === 'keyword' ? null : ga.get(by === 'campaign' ? x.key : (x.key.replace(/\/+$/, '') || '/'));
      const quickRate = div(x.quick, x.sessions), leadRate = div(x.leads, x.sessions), mq = div(x.mobileQuick, x.mobile), dq = div(x.quick - x.mobileQuick, x.sessions - x.mobile);
      const flags = [];
      if (x.sessions >= 20 && quickRate >= 0.6) flags.push({ level: 'bad', text: `${pct(quickRate)} khách bỏ trang ngay (dưới 10 giây, không cuộn)` });
      if (x.sessions >= 30 && avgLead && leadRate < avgLead * 0.5) flags.push({ level: 'bad', text: `Tỉ lệ ra khách ${pct(leadRate)}, chưa bằng nửa trung bình (${pct(avgLead)})` });
      if (x.mobile >= 15 && mq != null && dq != null && mq > dq + 0.2) flags.push({ level: 'warn', text: `Trên điện thoại bỏ ngay ${pct(mq)} so với ${pct(dq)} trên máy tính — kiểm tra giao diện di động` });
      const sp = by === 'page' ? speed.get(x.key) : null;
      if (sp != null && sp < 50) flags.push({ level: 'warn', text: `Tốc độ di động ${sp}/100 (chậm)` });
      return { key: x.key, url: x.url, sessions: x.sessions, quickRate, deepRate: div(x.deep, x.sessions), avgDuration: x.sessions ? x.dur / x.sessions / 1000 : 0, leads: x.leads, leadRate,
        mobileShare: div(x.mobile, x.sessions), cost: Math.round(x.cost), cpl: x.leads ? Math.round(x.cost / x.leads) : null, speed: sp ?? null,
        ga4: g ? { sessions: g.s, engagedRate: div(g.e, g.s), keyEvents: g.k, avgDuration: div(g.d, g.s) } : null, flags };
    }).sort((a, b) => b.sessions - a.sessions);
    return { by, items: items.slice(0, 60), avg: { quickRate: avgQuick, leadRate: avgLead, sessions: tot.sessions }, hasGa4: ga.size > 0 };
  }

  // ---------- 63. Đối chiếu chuyển đổi 3 nguồn ----------
  function measure(R, now = Date.now()) {
    const ads = db.prepare('SELECT COALESCE(SUM(clicks),0) clicks, COALESCE(SUM(conversions),0) conv FROM ads_daily WHERE date BETWEEN ? AND ?').get(R.from, R.to);
    const ga4 = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(conversions),0) all_conv, COALESCE(SUM(CASE WHEN channel = 'Paid Search' THEN conversions END),0) paid FROM ga4_daily WHERE date BETWEEN ? AND ?").get(R.from, R.to);
    const site = db.prepare(`SELECT COUNT(*) n, SUM(CASE WHEN gclid IS NOT NULL AND gclid != '' THEN 1 ELSE 0 END) ads, SUM(uploaded_to_ads = 1) up, SUM(upload_error IS NOT NULL AND upload_error != '' AND uploaded_to_ads != 1) err
      FROM conversions WHERE created_at BETWEEN ? AND ? AND suspicious = 0`).get(R.since, R.until);
    const leads = db.prepare(`SELECT COUNT(*) n, SUM(CASE WHEN (l.gclid IS NOT NULL AND l.gclid != '') OR ${AD} THEN 1 ELSE 0 END) ads FROM leads l LEFT JOIN sessions s ON s.id = l.session_id
      WHERE l.created_at BETWEEN ? AND ? AND l.${LEAD_OK}`).get(R.since, R.until);
    const rec = reconcile(db, 14, now);
    const sources = [
      { key: 'ads', label: 'Google Ads ghi nhận', value: ads.conv, note: 'Cột "Chuyển đổi" trong Google Ads' },
      { key: 'ga4', label: 'GA4 — sự kiện chính từ quảng cáo', value: ga4.n ? ga4.paid : null, note: ga4.n ? `Tất cả kênh: ${Math.round(ga4.all_conv)}` : 'Chưa kết nối GA4' },
      { key: 'site', label: 'Website ghi nhận từ quảng cáo', value: site.ads || 0, note: `Tất cả nguồn: ${site.n}` },
      { key: 'leads', label: 'Lead hợp lệ từ quảng cáo', value: leads.ads || 0, note: `Tất cả nguồn: ${leads.n || 0}` },
    ];
    const issues = [];
    const base = Math.max(leads.ads || 0, site.ads || 0);
    if (base >= 5 && ads.conv > base * 1.6) issues.push({ level: 'bad', title: `Google Ads đếm nhiều gấp ${(ads.conv / base).toFixed(1)} lần số khách thật`, detail: 'Thường do đếm trùng: nhiều hành động chuyển đổi cùng đặt "Chính", đếm "Mọi lượt" thay vì "Một lượt", hoặc vừa nhập từ GA4 vừa có thẻ Google Ads. Google sẽ tưởng chiến dịch tốt hơn thực tế.', fix: 'Xem mục Kiểm tra cài đặt chuyển đổi bên dưới.' });
    else if (base >= 5 && ads.conv < base * 0.6) issues.push({ level: 'bad', title: `Google Ads chỉ đếm ${pct(ads.conv / base)} số khách thật`, detail: 'Google Ads đang thiếu chuyển đổi → thuật toán tối ưu sai, chiến lược giá thầu thông minh hoạt động kém.', fix: 'Bật "Đẩy chuyển đổi website về Google Ads" trong Cài đặt, hoặc kiểm tra thẻ chuyển đổi trên trang cảm ơn.' });
    if (ga4.n && (site.ads || 0) >= 5) { const r = ga4.paid / site.ads; if (r > 1.8 || r < 0.5) issues.push({ level: 'warn', title: r > 1.8 ? 'GA4 đếm nhiều hơn hẳn website' : 'GA4 đếm ít hơn hẳn website', detail: r > 1.8 ? 'Có thể đang đánh dấu nhầm sự kiện phổ biến (page_view, scroll…) là "Sự kiện chính".' : 'Sự kiện gửi form / gọi điện chưa được đánh dấu là "Sự kiện chính" trong GA4, hoặc thẻ GA4 thiếu trên trang.', fix: 'GA4 → Quản trị → Sự kiện chính.' }); }
    if ((site.err || 0) >= 3) issues.push({ level: 'warn', title: `${site.err} chuyển đổi gửi về Google Ads bị lỗi`, detail: 'Xem chi tiết lỗi ở Kết nối → Google Ads.', fix: 'Thường do hành động chuyển đổi nhập (upload) chưa tạo hoặc bị tắt.' });
    for (const v of rec.verdicts || []) if (v.level === 'warning' && !issues.some((i) => i.detail === v.msg)) issues.push({ level: 'warn', title: 'Kiểm tra 7 ngày gần nhất', detail: v.msg });
    return { sources, uploaded: site.up || 0, uploadErrors: site.err || 0, adClicks: ads.clicks, issues, daily: rec.rows };
  }

  // ---------- 64. Kiểm tra cài đặt chuyển đổi trong Google Ads ----------
  function convAudit() {
    const acts = db.prepare('SELECT * FROM ads_conv_actions ORDER BY primary_goal DESC, conv DESC').all();
    const ready = acts.length > 0, can = enabled.ads || scriptVersion() >= 9;
    const issues = [];
    if (ready) {
      const live = acts.filter((a) => a.status === 'ENABLED');
      const primary = live.filter((a) => a.primary_goal);
      const clicks = db.prepare("SELECT COALESCE(SUM(clicks),0) c FROM ads_daily WHERE date >= ?").get(vnDate(Date.now() - 29 * DAY)).c; // 30 ngày tính cả hôm nay
      if (!primary.length) issues.push({ level: 'bad', title: 'Không có hành động chuyển đổi "Chính" nào', detail: 'Google Ads không biết đâu là kết quả cần tối ưu.', fix: [`${CONV_PATH} → bấm hành động chuyển đổi gửi form/cuộc gọi → Chỉnh sửa cài đặt → Mục tiêu: "Hành động chính".`] });
      for (const a of primary) {
        const cat = CAT_LABEL[a.category] || a.category;
        if (WEAK_CATS.has(a.category)) issues.push({ level: 'bad', action: a.name, title: `"${a.name}" (${cat}) đang được tính là chuyển đổi chính`, detail: `Hành động này xảy ra rất nhiều và không phải khách hàng thật (${Math.round(a.all_conv)} lần/30 ngày) → Google tối ưu ra người xem chứ không ra khách.`, fix: [`${CONV_PATH} → bấm "${a.name}" → Chỉnh sửa cài đặt → Mục tiêu: chọn "Hành động phụ" → Lưu.`] });
        if (LEAD_CATS.has(a.category) && a.counting === 'MANY_PER_CLICK') issues.push({ level: 'warn', action: a.name, title: `"${a.name}" đang đếm "Mọi lượt"`, detail: 'Một khách gửi form 2–3 lần sẽ bị tính 2–3 chuyển đổi. Với khách hàng tiềm năng nên đếm "Một lượt".', fix: [`${CONV_PATH} → bấm "${a.name}" → Chỉnh sửa cài đặt → Số lượt: "Một" → Lưu.`] });
        if (clicks >= 300 && a.all_conv === 0 && !/import|upload|offline/i.test(a.type)) issues.push({ level: 'warn', action: a.name, title: `"${a.name}" không ghi nhận lượt nào trong 30 ngày`, detail: `Tài khoản có ${clicks} click nhưng hành động này = 0 → thẻ có thể đã hỏng hoặc bị gỡ khỏi website.`, fix: ['Mở trang cảm ơn / bấm gọi trên website bằng Google Tag Assistant để xem thẻ có bắn không.', `Hoặc ${CONV_PATH} → xem cột "Trạng thái".`] });
        if (LEAD_CATS.has(a.category) && a.lookback && a.lookback < 30) issues.push({ level: 'info', action: a.name, title: `"${a.name}" chỉ tính chuyển đổi trong ${a.lookback} ngày sau click`, detail: 'Ngành có thời gian cân nhắc dài nên để 30–90 ngày để không bỏ sót.', fix: [`${CONV_PATH} → bấm "${a.name}" → Khoảng thời gian chuyển đổi sau lượt nhấp.`] });
      }
      // Trùng: nhiều hành động chính cùng nhóm, cùng có số liệu
      const byCat = new Map(); for (const a of primary) if (a.conv > 0 && LEAD_CATS.has(a.category)) byCat.set(a.category, [...(byCat.get(a.category) || []), a]);
      for (const [cat, list] of byCat) if (list.length >= 2) {
        const ga = list.some((a) => /GOOGLE_ANALYTICS|FIREBASE/i.test(a.type)), web = list.some((a) => /WEBPAGE|AD_CALL|WEBSITE_CALL|GOOGLE_HOSTED/i.test(a.type) || /web/i.test(a.origin));
        issues.push({ level: 'bad', title: `${list.length} hành động "${CAT_LABEL[cat] || cat}" cùng đặt "Chính" → có thể đếm trùng`, detail: `${list.map((a) => `"${a.name}" (${Math.round(a.conv)})`).join(', ')}.${ga && web ? ' Vừa nhập từ GA4 vừa có thẻ Google Ads cho cùng một hành động.' : ''}`, fix: ['Giữ 1 hành động chính cho mỗi loại khách (ưu tiên thẻ Google Ads hoặc chuyển đổi do Ads Guard gửi), đặt các hành động còn lại là "Phụ".'] });
      }
      const ag = live.filter((a) => /ads guard/i.test(a.name));
      if (enabled.offlineConversions && ag.length && ag.every((a) => !a.primary_goal)) issues.push({ level: 'warn', title: 'Chuyển đổi Ads Guard gửi về đang là "Phụ"', detail: 'Lead đã lọc rác do Ads Guard gửi về chưa được dùng để tối ưu.', fix: [`${CONV_PATH} → bấm "${ag[0].name}" → Mục tiêu: "Hành động chính" (và đặt thẻ web cùng loại thành "Phụ" để không trùng).`] });
      if (!issues.length) issues.push({ level: 'ok', title: 'Cài đặt chuyển đổi hợp lý', detail: 'Không thấy đếm trùng, đếm nhầm hay thẻ hỏng.' });
    }
    return { ready, can, updatedAt: acts[0]?.updated_at || null, issues,
      actions: acts.map((a) => ({ name: a.name, status: a.status, category: CAT_LABEL[a.category] || a.category, type: a.type, primary: !!a.primary_goal, counting: a.counting === 'ONE_PER_CLICK' ? 'Một lượt' : a.counting === 'MANY_PER_CLICK' ? 'Mọi lượt' : a.counting, lookback: a.lookback, conv: a.conv, allConv: a.all_conv })) };
  }

  // ---------- 65. Hành trình trước khi ra khách ----------
  function journey(R) {
    const sess = db.prepare(`SELECT s.id, s.device, s.duration_ms, s.pageviews,
        (SELECT MIN(l.created_at) FROM leads l WHERE l.session_id = s.id AND l.${LEAD_OK}) lead_at
      FROM sessions s WHERE s.started_at BETWEEN ? AND ? AND ${AD} AND s.webdriver = 0 AND s.fraud_score < ?`).all(R.since, R.until, config.fraudThreshold);
    const pagesOf = db.prepare('SELECT url FROM pages WHERE sid = ? ORDER BY rowid');
    const paths = new Map(), exits = new Map(), views = new Map(), dev = new Map();
    let convPages = 0, convDur = 0, conv = 0;
    for (const s of sess) {
      let seq = pagesOf.all(s.id).map((p) => pathOf(p.url)).filter(Boolean);
      seq = seq.filter((p, i) => p !== seq[i - 1]);
      for (const p of new Set(seq)) views.set(p, (views.get(p) || 0) + 1);
      const d = dev.get(s.device || 'other') || { sessions: 0, leads: 0, pages: 0, dur: 0 };
      d.sessions++; d.pages += seq.length || 1; d.dur += Math.min(s.duration_ms || 0, 1800_000);
      if (s.lead_at) {
        d.leads++; conv++; convPages += seq.length || 1; convDur += Math.min(s.duration_ms || 0, 1800_000);
        const k = seq.slice(0, 4).join(' → ') + (seq.length > 4 ? ' → …' : '');
        if (k) paths.set(k, (paths.get(k) || 0) + 1);
      } else if (seq.length) { const last = seq[seq.length - 1]; exits.set(last, (exits.get(last) || 0) + 1); }
      dev.set(s.device || 'other', d);
    }
    const exitList = [...exits.entries()].map(([page, n]) => ({ page, exits: n, views: views.get(page) || n, exitRate: div(n, views.get(page) || n) }))
      .filter((x) => x.views >= 10).sort((a, b) => b.exits - a.exits).slice(0, 12);
    return { sessions: sess.length, converted: conv, avgPagesBefore: conv ? convPages / conv : null, avgSecondsBefore: conv ? convDur / conv / 1000 : null,
      paths: [...paths.entries()].map(([path, n]) => ({ path, n, share: div(n, conv) })).sort((a, b) => b.n - a.n).slice(0, 10),
      exits: exitList,
      devices: [...dev.entries()].map(([k, d]) => ({ device: k, label: DEVICE[k] || 'Khác', sessions: d.sessions, leads: d.leads, rate: div(d.leads, d.sessions), pages: div(d.pages, d.sessions), seconds: d.sessions ? d.dur / d.sessions / 1000 : 0 }))
        .sort((a, b) => b.sessions - a.sessions) };
  }

  // ---------- 67. Phễu một màn hình + 68 theo thiết bị ----------
  function funnelTotals(R) {
    const a = db.prepare('SELECT COALESCE(SUM(impressions),0) impr, COALESCE(SUM(clicks),0) clicks, COALESCE(SUM(cost),0) cost FROM ads_daily WHERE date BETWEEN ? AND ?').get(R.from, R.to);
    const o = db.prepare('SELECT COUNT(*) n, COALESCE(SUM(impressions),0) impr, COALESCE(SUM(clicks),0) clicks FROM gsc_daily WHERE date BETWEEN ? AND ?').get(R.from, R.to);
    const s = db.prepare(`SELECT SUM(CASE WHEN ${AD} THEN 1 ELSE 0 END) ad, SUM(CASE WHEN NOT ${AD} AND (s.referrer LIKE '%google.%' OR s.referrer LIKE '%bing.%' OR s.referrer LIKE '%coccoc%') THEN 1 ELSE 0 END) org
      FROM sessions s WHERE s.started_at BETWEEN ? AND ? AND s.webdriver = 0 AND s.fraud_score < ?`).get(R.since, R.until, config.fraudThreshold);
    const l = db.prepare(`SELECT SUM(CASE WHEN (l.gclid IS NOT NULL AND l.gclid != '') OR ${AD} THEN 1 ELSE 0 END) ad,
        SUM(CASE WHEN NOT ((l.gclid IS NOT NULL AND l.gclid != '') OR COALESCE(${AD}, 0)) AND (s.referrer LIKE '%google.%' OR s.referrer LIKE '%bing.%' OR s.referrer LIKE '%coccoc%') THEN 1 ELSE 0 END) org, COUNT(*) total
      FROM leads l LEFT JOIN sessions s ON s.id = l.session_id WHERE l.created_at BETWEEN ? AND ? AND l.${LEAD_OK}`).get(R.since, R.until);
    const w = db.prepare(`SELECT SUM(CASE WHEN (l.gclid IS NOT NULL AND l.gclid != '') OR ${AD} THEN 1 ELSE 0 END) ad, COUNT(*) total, COALESCE(SUM(l.value),0) revenue
      FROM leads l LEFT JOIN sessions s ON s.id = l.session_id WHERE l.status = 'won' AND l.won_at BETWEEN ? AND ?`).get(R.since, R.until);
    const g = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(CASE WHEN channel = 'Paid Search' THEN sessions END),0) paid, COALESCE(SUM(CASE WHEN channel = 'Organic Search' THEN sessions END),0) org FROM ga4_daily WHERE date BETWEEN ? AND ?").get(R.from, R.to);
    // Ngày cũ đã xoá chi tiết (chính sách dữ liệu cá nhân) → lấy số tổng hợp theo ngày
    const sd = db.prepare('SELECT COALESCE(SUM(ad_visits),0) ad, COALESCE(SUM(org_visits),0) org FROM site_daily WHERE date BETWEEN ? AND ?').get(R.from, R.to);
    return { cost: a.cost, steps: [
      { key: 'impr', label: 'Hiển thị', ads: a.impr, org: o.n ? o.impr : null },
      { key: 'clicks', label: 'Click', ads: a.clicks, org: o.n ? o.clicks : null },
      { key: 'visits', label: 'Vào trang', ads: (s.ad || 0) + sd.ad, org: (s.org || 0) + sd.org, ga4: g.n ? { ads: g.paid, org: g.org } : null },
      { key: 'leads', label: 'Khách tiềm năng', ads: l.ad || 0, org: l.org || 0, total: l.total || 0 },
      { key: 'won', label: 'Chốt đơn', ads: w.ad || 0, org: null, total: w.total || 0, revenue: w.revenue },
    ] };
  }
  function funnel(R, cmpMode = 'prev') {
    const cur = funnelTotals(R), cr = compareRange(R, cmpMode === 'year' ? 'year' : 'prev'), prev = cr ? funnelTotals(cr) : null;
    const steps = cur.steps.map((s, i) => {
      const p = prev?.steps[i], up = i ? cur.steps[i - 1] : null;
      return { ...s, prevAds: p?.ads ?? null, prevOrg: p?.org ?? null, rate: up && up.ads ? s.ads / up.ads : null, prevRate: i && prev?.steps[i - 1].ads ? p.ads / prev.steps[i - 1].ads : null,
        costPer: s.ads ? cur.cost / s.ads * (s.key === 'impr' ? 1000 : 1) : null, prevCostPer: p?.ads && prev ? prev.cost / p.ads * (s.key === 'impr' ? 1000 : 1) : null };
    });
    // Bước rơi nhiều nhất so với kỳ trước
    const notes = [];
    for (const s of steps.slice(1)) if (s.rate != null && s.prevRate && s.rate < s.prevRate * 0.8 && s.ads >= 5) notes.push({ level: 'warn', text: `Tỉ lệ "${steps[steps.indexOf(s) - 1].label} → ${s.label}" giảm từ ${pct(s.prevRate)} xuống ${pct(s.rate)}` });
    const v = steps[2], c = steps[1];
    if (c.ads >= 50 && v.ads / c.ads < 0.5) notes.push({ level: 'warn', text: `Chỉ ${pct(v.ads / c.ads)} click quảng cáo vào tới trang có mã theo dõi — trang chậm, chuyển hướng làm mất mã, hoặc click ảo` });
    return { range: { from: R.from, to: R.to }, compare: cr ? { from: cr.from, to: cr.to } : null, cost: cur.cost, prevCost: prev?.cost ?? null, steps, notes };
  }

  // Phễu chi tiết theo chiến dịch hoặc thiết bị
  function breakdown(R, by = 'device') {
    const out = new Map();
    const row = (k, label) => { if (!out.has(k)) out.set(k, { key: k, label, impr: 0, clicks: 0, cost: 0, visits: 0, quick: 0, leads: 0, won: 0 }); return out.get(k); };
    if (by === 'campaign') {
      for (const r of db.prepare('SELECT campaign_name n, SUM(impressions) i, SUM(clicks) c, SUM(cost) cost FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY campaign_name').all(R.from, R.to)) Object.assign(row(r.n, r.n), { impr: r.i, clicks: r.c, cost: r.cost });
      for (const s of db.prepare(`SELECT COALESCE(m.campaign_name, s.utm_campaign, '(không rõ)') k, COUNT(*) n, SUM(s.duration_ms < 10000 AND COALESCE(s.pageviews,1) <= 1 AND COALESCE(s.max_scroll,0) < 50) q
          FROM sessions s LEFT JOIN gclid_map m ON m.gclid = s.gclid WHERE s.started_at BETWEEN ? AND ? AND ${AD} AND s.webdriver = 0 AND s.fraud_score < ? GROUP BY 1`).all(R.since, R.until, config.fraudThreshold)) { const x = row(s.k, s.k); x.visits = s.n; x.quick = s.q; }
      for (const l of db.prepare(`SELECT COALESCE(m.campaign_name, l.utm_campaign, '(không rõ)') k, SUM(l.${LEAD_OK}) n, SUM(l.status = 'won') w FROM leads l LEFT JOIN gclid_map m ON m.gclid = l.gclid
          LEFT JOIN sessions s ON s.id = l.session_id WHERE l.created_at BETWEEN ? AND ? AND ((l.gclid IS NOT NULL AND l.gclid != '') OR COALESCE(${AD}, 0)) GROUP BY 1`).all(R.since, R.until)) { const x = row(l.k, l.k); x.leads = l.n || 0; x.won = l.w || 0; }
    } else {
      for (const r of db.prepare('SELECT device d, SUM(impressions) i, SUM(clicks) c, SUM(cost) cost FROM ads_device_daily WHERE date BETWEEN ? AND ? GROUP BY device').all(R.from, R.to)) Object.assign(row(r.d, DEVICE[r.d] || r.d), { impr: r.i, clicks: r.c, cost: r.cost });
      for (const s of db.prepare(`SELECT COALESCE(s.device, 'other') k, COUNT(*) n, SUM(s.duration_ms < 10000 AND COALESCE(s.pageviews,1) <= 1 AND COALESCE(s.max_scroll,0) < 50) q
          FROM sessions s WHERE s.started_at BETWEEN ? AND ? AND ${AD} AND s.webdriver = 0 AND s.fraud_score < ? GROUP BY 1`).all(R.since, R.until, config.fraudThreshold)) { const x = row(s.k, DEVICE[s.k] || 'Khác'); x.visits = s.n; x.quick = s.q; }
      for (const l of db.prepare(`SELECT COALESCE(s.device, 'other') k, SUM(l.${LEAD_OK}) n, SUM(l.status = 'won') w FROM leads l JOIN sessions s ON s.id = l.session_id
          WHERE l.created_at BETWEEN ? AND ? AND ((l.gclid IS NOT NULL AND l.gclid != '') OR ${AD}) GROUP BY 1`).all(R.since, R.until)) { const x = row(l.k, DEVICE[l.k] || 'Khác'); x.leads = l.n || 0; x.won = l.w || 0; }
    }
    const items = [...out.values()].map((x) => ({ ...x, ctr: div(x.clicks, x.impr), cpc: div(x.cost, x.clicks), visitRate: div(x.visits, x.clicks), quickRate: div(x.quick, x.visits),
      leadRate: div(x.leads, x.visits), cpl: x.leads ? x.cost / x.leads : null, closeRate: div(x.won, x.leads) })).filter((x) => x.clicks || x.visits || x.leads).sort((a, b) => b.cost - a.cost || b.visits - a.visits);
    const notes = [];
    if (by === 'device') {
      const m = items.find((x) => x.key === 'mobile'), d = items.find((x) => x.key === 'desktop');
      if (m && d && m.cpl && d.cpl && m.leads >= 3 && d.leads >= 3) {
        const r = m.cpl / d.cpl;
        if (r > 1.4) notes.push({ level: 'warn', text: `Chi phí mỗi khách trên điện thoại (${money(m.cpl)}) cao gấp ${r.toFixed(1)} lần máy tính (${money(d.cpl)}) — cân nhắc giảm giá thầu điện thoại ${Math.min(50, Math.round((1 - 1 / r) * 100))}% và kiểm tra trang trên di động.` });
        else if (r < 0.7) notes.push({ level: 'ok', text: `Điện thoại ra khách rẻ hơn máy tính ${Math.round((1 - r) * 100)}% — có thể tăng giá thầu điện thoại.` });
      }
      for (const x of items) {
        if (x.visits >= 30 && x.quickRate >= 0.6) notes.push({ level: 'bad', text: `${x.label}: ${pct(x.quickRate)} khách bỏ trang ngay — xem giao diện trang trên ${x.label.toLowerCase()}.` });
        if (x.clicks >= 50 && x.visitRate != null && x.visitRate < 0.5) notes.push({ level: 'warn', text: `${x.label}: chỉ ${pct(x.visitRate)} click vào tới trang — trang tải chậm trên thiết bị này?` });
      }
      if (!db.prepare('SELECT 1 FROM ads_device_daily LIMIT 1').get()) notes.push({ level: 'info', text: 'Chưa có chi phí theo thiết bị từ Google Ads — cần Google Ads API hoặc dán lại Google Ads Script bản 9.' });
    }
    return { by, items, notes };
  }

  // ---------- 66. Cơ hội: gom mọi phát hiện, xếp theo tiền / khách có thể thêm ----------
  function opportunities(R, now = Date.now()) {
    const list = [];
    const add = (o) => { if (!dismissed(o.key, now)) list.push({ ...o, state: state(o.key)?.status || null }); };
    const m = measure(R, now), ca = convAudit();
    for (const i of m.issues.filter((x) => x.level === 'bad')) add({ key: `measure|${i.title}`, kind: 'measure', tab: 'measure', priority: 1e12, title: i.title, detail: i.detail, impact: 'Ưu tiên: số chuyển đổi sai thì mọi tối ưu khác đều sai', actions: ['task', 'dismiss'] });
    for (const i of ca.issues.filter((x) => x.level === 'bad' || x.level === 'warn')) add({ key: `conv|${i.title}`, kind: 'conv', tab: 'measure', priority: i.level === 'bad' ? 9e11 : 5e11, title: i.title, detail: `${i.detail} Cách sửa: ${(i.fix || []).join(' ')}`, impact: 'Đo lường', actions: ['task', 'dismiss'] });
    const ov = overlap(R);
    for (const x of ov.items.slice(0, 10)) add({ key: `overlap|${x.query}`, kind: 'overlap', tab: 'seo', priority: x.saveMonthly, money: x.saveMonthly, title: `Đang trả tiền cho "${x.query}" dù đứng vị trí ${x.pos} tự nhiên`,
      detail: `${x.paidClicks} click quảng cáo, ${money(x.cost)} trong kỳ; tự nhiên ${x.orgClicks} click. ${x.advice}.`, impact: `Tiết kiệm ≈ ${money(x.saveMonthly)}/tháng`, actions: x.watching ? ['task', 'dismiss'] : ['watch', 'task', 'dismiss'], query: x.query });
    const gp = gaps(R);
    for (const x of gp.items.slice(0, 10)) add({ key: `gap|${x.query}`, kind: 'gap', tab: 'seo', priority: x.impr * 50, title: `Từ khóa "${x.query}" có nhu cầu nhưng quảng cáo chưa phủ`,
      detail: `${x.impr} lượt hiển thị tự nhiên ở vị trí ${x.pos} (trang ${Math.ceil(x.pos / 10)}).${x.adGroup ? ` Gợi ý thêm vào nhóm "${x.adGroup.name}" (${x.adGroup.campaign}), đối sánh cụm từ.` : ''}`, impact: `≈ ${x.impr} lượt tìm/tháng`,
      actions: x.adGroup ? ['add_kw', 'task', 'dismiss'] : ['task', 'dismiss'], query: x.query, adGroup: x.adGroup });
    const lp = landing(R, 'page');
    for (const x of lp.items.filter((i) => i.flags.some((f) => f.level === 'bad')).slice(0, 8)) {
      const extra = lp.avg.leadRate && x.leadRate != null ? Math.max(0, Math.round((lp.avg.leadRate - x.leadRate) * x.sessions * 30 / R.days)) : 0;
      add({ key: `landing|${x.key}`, kind: 'landing', tab: 'landing', priority: extra * (x.cpl || 200000) + x.cost * 0.2, money: Math.round(x.cost * 30 / R.days), title: `Trang đích "${x.key}" đang làm rơi khách`,
        detail: x.flags.map((f) => f.text).join('; ') + '.', impact: extra ? `Có thể thêm ≈ ${extra} khách/tháng nếu bằng trung bình` : `${x.sessions} lượt từ quảng cáo`, actions: ['task', 'dismiss'] });
    }
    const dv = breakdown(R, 'device');
    for (const n of dv.notes.filter((x) => x.level === 'warn' || x.level === 'bad')) add({ key: `device|${n.text.slice(0, 60)}`, kind: 'device', tab: 'funnel', priority: 3e5, title: /máy tính/i.test(n.text.split(':')[0]) ? 'Máy tính: khách rơi ở bước vào trang' : /^Chi phí/.test(n.text) ? 'Điện thoại ra khách đắt hơn máy tính' : 'Điện thoại: khách rơi nhiều', detail: n.text, impact: 'Điện thoại / máy tính', actions: ['task', 'dismiss'] });
    const si = seoIdeas(R);
    for (const x of si.items.slice(0, 5)) add({ key: `seo|${x.query}`, kind: 'seo', tab: 'seo', priority: x.costMonthly * 0.3, money: x.costMonthly, title: `Viết nội dung SEO cho "${x.query}"`,
      detail: `Quảng cáo ra ${Math.round(x.conv)} chuyển đổi (${money(x.cpa)}/chuyển đổi). ${x.idea}.`, impact: `Lâu dài giảm ${money(x.costMonthly)}/tháng tiền quảng cáo`, actions: ['task', 'dismiss'] });
    for (const src of extraSources) { try { for (const o of src(R, now) || []) add(o); } catch (e) { console.error('[insights]', e.message); } }
    list.sort((a, b) => (a.state === 'done') - (b.state === 'done') || b.priority - a.priority);
    const total = list.filter((x) => x.money && x.kind !== 'seo').reduce((s, x) => s + x.money, 0);
    return { items: list.slice(0, 40), total, counts: { measure: list.filter((x) => x.kind === 'measure' || x.kind === 'conv').length, money: list.filter((x) => x.money).length } };
  }
  function setState(key, status, note = '') {
    if (!['dismissed', 'done', 'doing'].includes(status)) throw new Error('Trạng thái không hợp lệ');
    db.prepare('INSERT OR REPLACE INTO insight_state VALUES (?,?,?,?)').run(String(key).slice(0, 300), status, String(note).slice(0, 300), Date.now());
  }

  // Thứ Hai 9h: gửi Telegram 5 cơ hội lớn nhất tuần
  async function weekly(now = Date.now(), link = '') {
    const vn = new Date(now + 7 * 3600_000);
    if (vn.getUTCDay() !== 1 || vn.getUTCHours() < 9 || !telegram?.enabled()) return false;
    const key = `insights|${vnDate(now)}`;
    if (db.prepare('SELECT 1 FROM alerts_sent WHERE key = ?').get(key)) return false;
    db.prepare('INSERT INTO alerts_sent (key, at) VALUES (?,?)').run(key, now);
    const o = opportunities(makeRange(vnDate(now - 28 * DAY), vnDate(now - DAY)), now);
    if (!o.items.length) return false;
    const esc = (s) => String(s).replace(/[<>&]/g, '');
    await telegram.send(`🔎 <b>Cơ hội tối ưu tuần này</b>${o.total ? ` — tiết kiệm ≈ ${money(o.total)}/tháng` : ''}\n${o.items.slice(0, 5).map((x, i) => `${i + 1}. ${esc(x.title)}${x.impact ? ` <i>(${esc(x.impact)})</i>` : ''}`).join('\n')}${link ? `\n<a href="${link}">Mở trang Cơ hội</a>` : ''}`).catch(() => {});
    return true;
  }

  return { overlap, watch, unwatch, watchList, gaps, addKeyword, seoIdeas, landing, measure, convAudit, journey, funnel, breakdown, opportunities, setState, weekly, addSource: (fn) => extraSources.push(fn) };
}
