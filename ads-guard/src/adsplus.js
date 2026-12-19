// 🚀 Google Ads nâng cao — chỉ chạy khi kết nối bằng Google Ads API (không dùng cho khách dùng thử chạy Script).
// Nhóm 1 — tối ưu tài khoản:
//   1. Điểm chất lượng (QS) từng từ khóa + 3 thành phần, lưu lịch sử theo ngày, báo khi tụt điểm.
//   2. Hiệu quả từng tiêu đề / mô tả (Google chấm Tốt nhất / Tốt / Thấp) → AI viết lại phần Thấp (tạo mẫu TẠM DỪNG).
//   3. Danh sách từ khóa phủ định dùng chung "Ads Guard - Phủ định chung" gắn vào mọi chiến dịch Tìm kiếm của dự án.
//   4. Gợi ý từ khóa (Keyword Planner): lượt tìm / tháng, mức cạnh tranh, giá thầu đầu trang → bấm thêm vào nhóm quảng cáo.
// Nhóm 2 — đo lường:
//   5. Chẩn đoán chuyển đổi: Google nhận chuyển đổi offline thế nào + vì sao số chuyển đổi trên Ads lệch với số lead thật.
//   6. Enhanced Conversions for Leads (cài đặt ads.ecl — xử lý trong sync.js): gửi kèm email / SĐT đã băm SHA-256.
//   7. Customer Match: danh sách khách đã mua (đã băm) → loại trừ khỏi quảng cáo tìm khách mới (tuỳ chọn).
// Không gửi thông tin khách cho AI: AI chỉ nhận tiêu đề / mô tả quảng cáo và tên nhóm.
import { config, enabled } from './config.js';
import * as g from './google.js';
import { inScope } from './scope.js';

const DAY = 86400_000;
const vnDate = (ms = Date.now()) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
export const NEG_SET = 'Ads Guard - Phủ định chung';
export const CM_LIST = 'Ads Guard - Khách đã mua';
const DEF = { qsAlert: true, qsDrop: 2, cm: false, cmExclude: false };
export const COMP = { ctr: 'Tỷ lệ click dự kiến', rel: 'Mức liên quan của quảng cáo', lp: 'Trải nghiệm trang đích' };
const LVL = ['–', 'Dưới trung bình', 'Trung bình', 'Trên trung bình'];

// Bộ từ phủ định mẫu: người tìm những cụm này hầu như không phải khách mua
export const NEG_PRESETS = {
  jobs: { label: 'Tìm việc làm', words: ['tuyển dụng', 'việc làm', 'tuyển nhân viên', 'lương', 'cv', 'thực tập', 'part time'] },
  free: { label: 'Đồ miễn phí / lậu', words: ['miễn phí', 'free', 'crack', 'full crack', 'tải lậu', 'hack'] },
  learn: { label: 'Học / tự làm', words: ['tự làm', 'cách tự', 'hướng dẫn tự', 'khoá học', 'giáo trình', 'luận văn', 'tiểu luận', 'đề thi', 'pdf'] },
  info: { label: 'Chỉ tìm thông tin', words: ['là gì', 'wiki', 'định nghĩa', 'ý nghĩa', 'lịch sử'] },
  diy: { label: 'Mua đồ cũ / thanh lý', words: ['cũ', 'thanh lý', 'second hand', 'đồ cũ'] },
};

// Nhóm chuyển đổi "khách liên hệ": nên đếm 1 lần mỗi click
const LEAD_CATS = new Set(['SUBMIT_LEAD_FORM', 'CONTACT', 'PHONE_CALL_LEAD', 'IMPORTED_LEAD', 'QUALIFIED_LEAD', 'CONVERTED_LEAD', 'BOOK_APPOINTMENT', 'REQUEST_QUOTE', 'SIGNUP', 'GET_DIRECTIONS', 'OUTBOUND_CLICK']);
const WEAK_CATS = new Set(['PAGE_VIEW', 'ENGAGEMENT', 'DEFAULT', 'OUTBOUND_CLICK', 'GET_DIRECTIONS', 'STORE_VISIT']);


// Gợi ý của Google: nhóm theo tác động tới chi tiêu
const REC_SPEND = new Set(['CAMPAIGN_BUDGET', 'FORECASTING_CAMPAIGN_BUDGET', 'MARGINAL_ROI_CAMPAIGN_BUDGET', 'RAISE_TARGET_CPA', 'RAISE_TARGET_CPA_BID_TOO_LOW', 'LOWER_TARGET_ROAS', 'SET_TARGET_CPA', 'SET_TARGET_ROAS']);
const REC_REACH = new Set(['USE_BROAD_MATCH_KEYWORD', 'KEYWORD_MATCH_TYPE', 'DISPLAY_EXPANSION_OPT_IN', 'SEARCH_PARTNERS_OPT_IN', 'PERFORMANCE_MAX_OPT_IN', 'MAXIMIZE_CLICKS_OPT_IN',
  'ENHANCED_CPC_OPT_IN', 'OPTIMIZE_AD_ROTATION', 'UPGRADE_SMART_SHOPPING_CAMPAIGN_TO_PERFORMANCE_MAX', 'UPGRADE_LOCAL_CAMPAIGN_TO_PERFORMANCE_MAX', 'DYNAMIC_IMAGE_EXTENSION_OPT_IN', 'PERFORMANCE_MAX_FINAL_URL_OPT_IN']);
const REC_SMART = new Set(['MAXIMIZE_CONVERSIONS_OPT_IN', 'TARGET_CPA_OPT_IN', 'MAXIMIZE_CONVERSION_VALUE_OPT_IN', 'TARGET_ROAS_OPT_IN']);
const REC_DO = new Set(['TEXT_AD', 'RESPONSIVE_SEARCH_AD', 'RESPONSIVE_SEARCH_AD_ASSET', 'RESPONSIVE_SEARCH_AD_IMPROVE_AD_STRENGTH', 'SITELINK_ASSET', 'CALLOUT_ASSET', 'CALL_ASSET',
  'SITELINK_EXTENSION', 'CALLOUT_EXTENSION', 'CALL_EXTENSION', 'LEAD_FORM_ASSET', 'IMPROVE_GOOGLE_TAG_COVERAGE', 'UPGRADE_CONVERSION_TRACKING', 'MOVE_UNUSED_BUDGET']);
export const REC_LABEL = { CAMPAIGN_BUDGET: 'Tăng ngân sách chiến dịch', FORECASTING_CAMPAIGN_BUDGET: 'Tăng ngân sách (dự báo mùa vụ)', MARGINAL_ROI_CAMPAIGN_BUDGET: 'Tăng ngân sách',
  RAISE_TARGET_CPA: 'Nâng CPA mục tiêu', RAISE_TARGET_CPA_BID_TOO_LOW: 'Nâng CPA mục tiêu (đang quá thấp)', LOWER_TARGET_ROAS: 'Hạ ROAS mục tiêu', SET_TARGET_CPA: 'Đặt CPA mục tiêu', SET_TARGET_ROAS: 'Đặt ROAS mục tiêu',
  USE_BROAD_MATCH_KEYWORD: 'Dùng từ khóa đối sánh rộng', KEYWORD_MATCH_TYPE: 'Đổi kiểu khớp từ khóa', DISPLAY_EXPANSION_OPT_IN: 'Mở rộng sang mạng Hiển thị', SEARCH_PARTNERS_OPT_IN: 'Bật đối tác tìm kiếm',
  PERFORMANCE_MAX_OPT_IN: 'Tạo chiến dịch Performance Max', MAXIMIZE_CLICKS_OPT_IN: 'Chuyển sang Tối đa hoá lượt click', ENHANCED_CPC_OPT_IN: 'Bật CPC nâng cao', OPTIMIZE_AD_ROTATION: 'Tối ưu xoay vòng quảng cáo',
  MAXIMIZE_CONVERSIONS_OPT_IN: 'Chuyển sang Tối đa hoá chuyển đổi', TARGET_CPA_OPT_IN: 'Dùng CPA mục tiêu', MAXIMIZE_CONVERSION_VALUE_OPT_IN: 'Tối đa hoá giá trị chuyển đổi', TARGET_ROAS_OPT_IN: 'Dùng ROAS mục tiêu',
  KEYWORD: 'Thêm từ khóa', TEXT_AD: 'Thêm quảng cáo', RESPONSIVE_SEARCH_AD: 'Thêm quảng cáo thích ứng', RESPONSIVE_SEARCH_AD_ASSET: 'Thêm tiêu đề / mô tả', RESPONSIVE_SEARCH_AD_IMPROVE_AD_STRENGTH: 'Cải thiện độ mạnh quảng cáo',
  SITELINK_ASSET: 'Thêm đường liên kết trang web', CALLOUT_ASSET: 'Thêm chú thích', CALL_ASSET: 'Thêm số điện thoại', SITELINK_EXTENSION: 'Thêm đường liên kết trang web', CALLOUT_EXTENSION: 'Thêm chú thích',
  CALL_EXTENSION: 'Thêm số điện thoại', LEAD_FORM_ASSET: 'Thêm biểu mẫu khách hàng tiềm năng', MOVE_UNUSED_BUDGET: 'Chuyển ngân sách chưa dùng', IMPROVE_GOOGLE_TAG_COVERAGE: 'Gắn thẻ Google lên thêm trang' };
// Hàm phân phối chuẩn (cho kiểm định A/B)
export function normCdf(x) {
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2), y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return 0.5 * (1 + Math.sign(x) * y);
}


// 🔑 Tham số từ khóa gắn vào đuôi link quảng cáo (Google tự thay {keyword} bằng từ khóa đã khớp)
export const KW_PARAMS = 'ag_kw={keyword}&ag_mt={matchtype}';
export const hasKw = (s) => /(^|&)ag_kw=/.test(String(s || ''));
export const addKw = (s) => (hasKw(s) ? String(s) : (String(s || '').replace(/&+$/, '') ? `${String(s).replace(/&+$/, '')}&${KW_PARAMS}` : KW_PARAMS));
export const stripKw = (s) => String(s || '').split('&').filter((x) => x && !/^ag_(kw|mt)=/.test(x)).join('&');

export function makeAdsPlus({ db, settings, rsa = null, send = null, dashUrl = () => '', api = g, now = () => Date.now() }) {
  db.exec(`CREATE TABLE IF NOT EXISTS qs_daily (date TEXT, campaign_id TEXT, campaign_name TEXT, ad_group_id TEXT, ad_group_name TEXT, criterion_id TEXT,
      keyword TEXT, match_type TEXT, qs INTEGER, ctr INTEGER, rel INTEGER, lp INTEGER, impressions INTEGER, clicks INTEGER, cost REAL, conversions REAL,
      PRIMARY KEY (date, ad_group_id, criterion_id));
    CREATE INDEX IF NOT EXISTS idx_qs_crit ON qs_daily(ad_group_id, criterion_id);
    CREATE TABLE IF NOT EXISTS kw_bid_estimates (ad_group_id TEXT, criterion_id TEXT, first_page REAL, top_page REAL, first_pos REAL, at TEXT, PRIMARY KEY (ad_group_id, criterion_id));
    CREATE TABLE IF NOT EXISTS asset_perf (ad_id TEXT, field TEXT, text TEXT, campaign_id TEXT, campaign_name TEXT, ad_group_id TEXT, ad_group_name TEXT, final_url TEXT,
      label TEXT, impressions INTEGER, clicks INTEGER, conversions REAL, seen_at INTEGER, PRIMARY KEY (ad_id, field, text));
    CREATE TABLE IF NOT EXISTS cm_sent (lead_id INTEGER PRIMARY KEY, at INTEGER);
    CREATE TABLE IF NOT EXISTS ads_experiments (id INTEGER PRIMARY KEY AUTOINCREMENT, rn TEXT, name TEXT, campaign_id TEXT, campaign_name TEXT, change TEXT,
      status TEXT, created_at INTEGER, checked_at INTEGER, data TEXT, verdict TEXT, notified INTEGER DEFAULT 0, error TEXT);`);
  const getJ = (k, d) => { try { return JSON.parse(settings.get(k) || '') ?? d; } catch { return d; } };
  const setJ = (k, v) => settings.set({ [k]: JSON.stringify(v) });
  const cfg = () => ({ ...DEF, ...getJ('adsplus', {}) });
  const state = () => getJ('_adsplusState', {});
  const setState = (patch) => setJ('_adsplusState', { ...state(), ...patch });
  const on = () => enabled.ads && config.ads.mode !== 'script';
  const need = () => { if (!on()) throw new Error('Tính năng này cần kết nối Google Ads API (Kết nối → Google Ads, Cách 1).'); };

  function save(b = {}) {
    const c = cfg();
    if ('qsAlert' in b) c.qsAlert = !!b.qsAlert;
    if ('qsDrop' in b) c.qsDrop = Math.min(5, Math.max(1, Math.round(Number(b.qsDrop) || 2)));
    if ('cm' in b) c.cm = !!b.cm;
    if ('cmExclude' in b) c.cmExclude = !!b.cmExclude;
    setJ('adsplus', c);
    if ('ecl' in b) settings.set({ 'ads.ecl': b.ecl ? '1' : '0' });
    return { ...c, ecl: !!config.ads.ecl };
  }

  // ---------- 1. Điểm chất lượng ----------
  function saveQs(rows, date = vnDate(now())) {
    const st = db.prepare('INSERT OR REPLACE INTO qs_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
    db.exec('BEGIN');
    try {
      db.prepare('DELETE FROM qs_daily WHERE date = ?').run(date);
      for (const r of rows) st.run(date, r.campaign_id, r.campaign_name || '', r.ad_group_id, r.ad_group_name || '', r.criterion_id, String(r.keyword || '').slice(0, 300),
        r.match_type || '', r.qs ?? null, r.ctr || 0, r.rel || 0, r.lp || 0, r.impressions || 0, r.clicks || 0, r.cost || 0, r.conversions || 0);
      const be = db.prepare('INSERT OR REPLACE INTO kw_bid_estimates (ad_group_id, criterion_id, first_page, top_page, first_pos, at) VALUES (?,?,?,?,?,?)');
      for (const r of rows) if (r.first_page_cpc != null || r.top_of_page_cpc != null || r.first_position_cpc != null) be.run(r.ad_group_id, r.criterion_id, r.first_page_cpc ?? null, r.top_of_page_cpc ?? null, r.first_position_cpc ?? null, date);
      db.prepare('DELETE FROM qs_daily WHERE date < ?').run(vnDate(now() - 400 * DAY));
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return rows.length;
  }
  const dates = () => db.prepare('SELECT DISTINCT date FROM qs_daily ORDER BY date DESC LIMIT 400').all().map((r) => r.date);

  // So với lần chụp gần nhất cách ≥ 6 ngày (hoặc lần trước đó nếu chưa đủ)
  function qsDrops(latest = dates()[0]) {
    const ds = dates(); if (!latest || ds.length < 2) return [];
    const ref = ds.find((d) => d <= vnDate(Date.parse(latest) - 6 * DAY)) || ds[ds.length - 1];
    if (ref === latest) return [];
    const drop = cfg().qsDrop;
    return db.prepare(`SELECT n.*, o.qs AS old_qs, o.ctr AS old_ctr, o.rel AS old_rel, o.lp AS old_lp FROM qs_daily n JOIN qs_daily o
        ON o.ad_group_id = n.ad_group_id AND o.criterion_id = n.criterion_id AND o.date = ?
      WHERE n.date = ? AND n.qs IS NOT NULL AND o.qs IS NOT NULL AND o.qs - n.qs >= ? ORDER BY n.cost DESC LIMIT 50`).all(ref, latest, drop)
      .filter((r) => inScope(r.campaign_id)).map((r) => ({ ...r, ref, why: Object.keys(COMP).filter((k) => r[k] < r['old_' + k]).map((k) => `${COMP[k]}: ${LVL[r['old_' + k]]} → ${LVL[r[k]]}`) }));
  }

  function advice(r) {
    const weak = Object.keys(COMP).filter((k) => r[k] === 1);
    if (!weak.length) return r.qs != null && r.qs >= 7 ? 'Tốt — giữ nguyên' : 'Theo dõi thêm';
    const tip = { ctr: 'viết tiêu đề chứa đúng từ khóa, thêm ưu đãi / lời kêu gọi rõ ràng', rel: 'tách từ khóa này ra nhóm riêng và viết quảng cáo nói đúng từ khóa',
      lp: 'trang đích tải chậm hoặc không nói đúng thứ khách tìm — kiểm tra ở Audit Website' };
    return weak.map((k) => tip[k]).join('; ');
  }

  function qsView() {
    const ds = dates(), latest = ds[0];
    if (!latest) return { latest: null, rows: [], summary: null, trend: [], drops: [] };
    const rows = db.prepare(`SELECT q.*, b.first_page AS first_page_cpc, b.top_page AS top_of_page_cpc, b.first_pos AS first_position_cpc FROM qs_daily q
      LEFT JOIN kw_bid_estimates b ON b.ad_group_id = q.ad_group_id AND b.criterion_id = q.criterion_id WHERE q.date = ? ORDER BY q.cost DESC`).all(latest).filter((r) => inScope(r.campaign_id));
    const rated = rows.filter((r) => r.qs != null);
    const wImp = rated.reduce((s, r) => s + (r.impressions || 1), 0);
    const avg = rated.length ? rated.reduce((s, r) => s + r.qs * (r.impressions || 1), 0) / wImp : null;
    const low = rated.filter((r) => r.qs <= 4);
    const weakCount = Object.fromEntries(Object.keys(COMP).map((k) => [k, rated.filter((r) => r[k] === 1).length]));
    const trend = db.prepare(`SELECT date, SUM(qs * MAX(impressions, 1)) * 1.0 / SUM(MAX(impressions, 1)) AS avg, COUNT(*) AS n FROM qs_daily WHERE qs IS NOT NULL
      ${config.ads.campaigns?.length ? `AND campaign_id IN (${config.ads.campaigns.map(() => '?').join(',')})` : ''} GROUP BY date ORDER BY date DESC LIMIT 90`)
      .all(...(config.ads.campaigns || [])).reverse().map((r) => ({ date: r.date, avg: Math.round(r.avg * 10) / 10, n: r.n }));
    return {
      latest, rows: rows.slice(0, 500).map((r) => ({ ...r, advice: advice(r) })), trend, drops: qsDrops(latest),
      summary: { keywords: rows.length, rated: rated.length, avg: avg == null ? null : Math.round(avg * 10) / 10, low: low.length,
        lowCost: Math.round(low.reduce((s, r) => s + r.cost, 0)), weak: weakCount,
        main: Object.entries(weakCount).sort((a, b) => b[1] - a[1]).find(([, n]) => n > 0)?.[0] || null },
    };
  }
  const qsHistory = (adGroupId, criterionId) => db.prepare('SELECT date, qs, ctr, rel, lp, cost, clicks FROM qs_daily WHERE ad_group_id = ? AND criterion_id = ? ORDER BY date')
    .all(String(adGroupId), String(criterionId));

  // ---------- 2. Hiệu quả tiêu đề / mô tả ----------
  function saveAssets(rows) {
    const st = db.prepare('INSERT OR REPLACE INTO asset_perf VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)'), t = now();
    db.exec('BEGIN');
    try {
      db.exec('DELETE FROM asset_perf');
      for (const r of rows) if (r.ad_id && r.text) st.run(r.ad_id, r.field, String(r.text).slice(0, 200), r.campaign_id, r.campaign_name || '', r.ad_group_id, r.ad_group_name || '',
        r.final_url || '', r.label || '', r.impressions || 0, r.clicks || 0, r.conversions || 0, t);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return rows.length;
  }
  // Nhãn của Google; nếu bản API không còn trả nhãn → tự xếp theo tỷ lệ click so với trung bình của quảng cáo
  function labelOf(r, avgCtr) {
    if (r.label && r.label !== 'UNSPECIFIED' && r.label !== 'UNKNOWN') return r.label;
    if (r.impressions < 200 || !avgCtr) return 'LEARNING';
    const ctr = r.clicks / r.impressions;
    return ctr >= avgCtr * 1.3 ? 'BEST' : ctr <= avgCtr * 0.6 ? 'LOW' : 'GOOD';
  }
  function assetsView() {
    const rows = db.prepare('SELECT * FROM asset_perf ORDER BY ad_group_id, ad_id, field, impressions DESC').all().filter((r) => inScope(r.campaign_id));
    const ads = new Map();
    for (const r of rows) { if (!ads.has(r.ad_id)) ads.set(r.ad_id, []); ads.get(r.ad_id).push(r); }
    const groups = new Map();
    for (const [adId, list] of ads) {
      const imp = list.reduce((s, r) => s + r.impressions, 0), clk = list.reduce((s, r) => s + r.clicks, 0), avg = imp ? clk / imp : 0;
      const items = list.map((r) => ({ field: r.field, text: r.text, label: labelOf(r, avg), impressions: r.impressions, clicks: r.clicks }));
      const f = list[0];
      if (!groups.has(f.ad_group_id)) groups.set(f.ad_group_id, { ad_group_id: f.ad_group_id, ad_group_name: f.ad_group_name, campaign_name: f.campaign_name, final_url: f.final_url, ads: [] });
      groups.get(f.ad_group_id).ads.push({ ad_id: adId, items, low: items.filter((i) => i.label === 'LOW').length, best: items.filter((i) => i.label === 'BEST').length });
    }
    const list = [...groups.values()].map((gr) => ({ ...gr, low: gr.ads.reduce((s, a) => s + a.low, 0) })).sort((a, b) => b.low - a.low);
    return { groups: list, low: list.reduce((s, x) => s + x.low, 0), at: rows[0]?.seen_at || null, labeled: rows.some((r) => r.label && r.label !== 'UNSPECIFIED') };
  }
  async function aiRewrite(adGroupId) {
    if (!rsa) throw new Error('Chưa bật mẫu quảng cáo AI');
    const gr = assetsView().groups.find((x) => x.ad_group_id === String(adGroupId));
    if (!gr) throw new Error('Không tìm thấy nhóm quảng cáo');
    const all = gr.ads.flatMap((a) => a.items);
    const low = all.filter((i) => i.label === 'LOW').map((i) => i.text), best = all.filter((i) => i.label === 'BEST').map((i) => i.text);
    const note = `Google chấm các câu sau là hiệu quả THẤP, KHÔNG dùng lại và viết câu mới khác ý: ${low.slice(0, 12).join(' | ') || '(không có)'}.`
      + (best.length ? ` Các câu Google chấm TỐT NHẤT (giữ tinh thần này): ${best.slice(0, 8).join(' | ')}.` : '');
    return rsa.generate({ ad_group_id: gr.ad_group_id, final_url: gr.final_url, note: note.slice(0, 500) });
  }

  // ---------- 3. Phủ định dùng chung ----------
  async function negSet(create = false) {
    need();
    let s = await api.findSharedNegativeSet(NEG_SET);
    if (!s && create) s = await api.createSharedNegativeSet(NEG_SET);
    if (s) setState({ negSet: s.id });
    return s;
  }
  async function negatives() {
    const s = await negSet(false);
    return { set: s, items: s ? await api.listSharedNegatives(s.id) : [], presets: NEG_PRESETS };
  }
  const cleanWord = (w) => String(w ?? '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}\s'.&+-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  async function addNegatives({ words = [], presets = [], match = 'PHRASE' } = {}) {
    const m = ['EXACT', 'PHRASE', 'BROAD'].includes(match) ? match : 'PHRASE';
    const list = [...new Set([...(Array.isArray(words) ? words : String(words).split(/[\n,;]/)), ...presets.flatMap((p) => NEG_PRESETS[p]?.words || [])].map(cleanWord).filter(Boolean))];
    if (!list.length) throw new Error('Nhập ít nhất 1 từ');
    if (list.length > 500) throw new Error('Tối đa 500 từ mỗi lần');
    const s = await negSet(true);
    const have = new Set((await api.listSharedNegatives(s.id)).map((x) => `${x.text}|${x.match}`));
    const add = list.filter((w) => !have.has(`${w}|${m}`)).map((text) => ({ text, match: m }));
    const n = await api.addSharedNegatives(s.rn, add);
    const at = await api.attachSharedSet(s.rn);
    return { ok: true, added: n, skipped: list.length - add.length, attached: at, message: `Đã thêm ${n} từ phủ định chung, gắn vào ${at.total} chiến dịch Tìm kiếm (${at.added} chiến dịch mới gắn).` };
  }
  async function removeNegatives(ids = []) {
    const s = await negSet(false); if (!s) throw new Error('Chưa có danh sách phủ định chung');
    const clean = ids.map(String).filter((x) => /^\d+$/.test(x)).slice(0, 500);
    return { ok: true, removed: await api.removeSharedNegatives(s.id, clean) };
  }
  async function attachNegatives() {
    const s = await negSet(true);
    const at = await api.attachSharedSet(s.rn);
    return { ok: true, attached: at, message: `Danh sách đang gắn vào ${at.total} chiến dịch Tìm kiếm (${at.added} chiến dịch mới gắn).` };
  }

  // ---------- 4. Gợi ý từ khóa ----------
  function adGroups() {
    return db.prepare('SELECT ad_group_id, ad_group_name, campaign_id, campaign_name, final_url FROM ads_ad_groups ORDER BY campaign_name, ad_group_name').all().filter((r) => inScope(r.campaign_id));
  }
  async function ideas({ keywords = [], url = '' } = {}) {
    need();
    const kw = (Array.isArray(keywords) ? keywords : String(keywords).split(/[\n,;]/)).map((k) => String(k).trim()).filter(Boolean);
    const u = String(url || '').trim();
    if (u && !/^https?:\/\/[^\s]+$/i.test(u)) throw new Error('Link trang web phải bắt đầu bằng http:// hoặc https://');
    const res = await api.fetchKeywordIdeas({ keywords: kw, url: u });
    const have = new Set(db.prepare('SELECT LOWER(text) AS t FROM ads_keywords').all().map((r) => r.t));
    const negWords = Object.values(NEG_PRESETS).flatMap((p) => p.words);
    return { ideas: res.slice(0, 300).map((r) => ({ ...r, have: have.has(String(r.keyword).toLowerCase()),
      junk: negWords.some((w) => ` ${String(r.keyword).toLowerCase()} `.includes(` ${w} `)) })).sort((a, b) => b.searches - a.searches), adGroups: adGroups() };
  }
  async function addIdeas({ ad_group_id, keywords = [], match = 'PHRASE' } = {}) {
    need();
    const gr = adGroups().find((x) => x.ad_group_id === String(ad_group_id));
    if (!gr) throw new Error('Chọn nhóm quảng cáo thuộc dự án này');
    const m = ['EXACT', 'PHRASE', 'BROAD'].includes(match) ? match : 'PHRASE';
    const list = [...new Set((Array.isArray(keywords) ? keywords : []).map(cleanWord).filter(Boolean))].slice(0, 50);
    if (!list.length) throw new Error('Chọn ít nhất 1 từ khóa');
    let ok = 0; const errors = [];
    for (const k of list) {
      try { await api.addKeyword(gr.ad_group_id, k, m); ok++; db.prepare('INSERT OR IGNORE INTO ads_keywords VALUES (?,?,?,?)').run(gr.ad_group_id, gr.campaign_id, k, m); } catch (e) { errors.push(`${k}: ${e.message}`); }
    }
    return { ok: ok > 0, added: ok, errors, message: `Đã thêm ${ok}/${list.length} từ khóa vào nhóm "${gr.ad_group_name}"` };
  }

  // ---------- 5. Chẩn đoán chuyển đổi ----------
  let diagCache = null;
  function localDiagnostics(days = 30) {
    const since = now() - days * DAY, from = vnDate(since);
    const camps = config.ads.campaigns || [];
    const scopeSql = camps.length ? `AND campaign_id IN (${camps.map(() => '?').join(',')})` : '';
    const ads = db.prepare(`SELECT SUM(conversions) AS conv, SUM(clicks) AS clicks, SUM(cost) AS cost FROM ads_daily WHERE date >= ? ${scopeSql}`).get(from, ...camps) || {};
    const L = db.prepare(`SELECT COUNT(*) AS n, SUM(CASE WHEN gclid IS NOT NULL AND gclid != '' THEN 1 ELSE 0 END) AS gclid,
        SUM(CASE WHEN status = 'won' THEN 1 ELSE 0 END) AS won, SUM(CASE WHEN (email IS NOT NULL AND email != '') OR (phone IS NOT NULL AND phone != '') THEN 1 ELSE 0 END) AS contact
      FROM leads WHERE created_at >= ? AND quality NOT IN ('spam', 'dup') AND status != 'junk'`).get(since) || {};
    const up = db.prepare(`SELECT uploaded_to_ads AS s, COUNT(*) AS n FROM conversions WHERE created_at >= ? GROUP BY uploaded_to_ads`).all(since);
    const upBy = Object.fromEntries(up.map((r) => [r.s, r.n]));
    const errors = db.prepare(`SELECT upload_error AS e, COUNT(*) AS n FROM conversions WHERE created_at >= ? AND upload_error IS NOT NULL AND upload_error != '' GROUP BY upload_error ORDER BY n DESC LIMIT 8`).all(since);
    const wonErr = db.prepare(`SELECT won_upload_error AS e, COUNT(*) AS n FROM leads WHERE won_at >= ? AND won_upload_error IS NOT NULL AND won_upload_error != '' GROUP BY won_upload_error ORDER BY n DESC LIMIT 5`).all(since);
    const acts = db.prepare('SELECT * FROM ads_conv_actions ORDER BY conv DESC').all();
    const counted = acts.filter((a) => a.in_conv && a.status === 'ENABLED');
    const issues = [];
    const adsConv = Math.round((ads.conv || 0) * 10) / 10, leads = L.n || 0;
    for (const a of counted) {
      if (WEAK_CATS.has(a.category) && a.conv > 0) issues.push({ level: 'red', action: a.name, conv: a.conv, fixId: a.id, fixKind: 'secondary',
        text: `"${a.name}" (${a.category}) đang được tính là chuyển đổi chính → Google tối ưu cho hành động nhẹ (xem trang, bấm nút), không phải khách liên hệ thật.`,
        fix: 'Google Ads → Mục tiêu → Chuyển đổi → mở hành động này → đổi thành "Hành động phụ" (Secondary).' });
      if (LEAD_CATS.has(a.category) && a.counting === 'MANY_PER_CLICK' && a.conv > 0) issues.push({ level: 'amber', action: a.name, conv: a.conv, fixId: a.id, fixKind: 'once',
        text: `"${a.name}" đếm MỌI lần (mỗi click có thể ra nhiều chuyển đổi) → 1 khách gửi form 2–3 lần bị tính 2–3 chuyển đổi.`,
        fix: 'Đổi cách đếm thành "Một" (One) cho hành động khách liên hệ.' });
      if (/GOOGLE_HOSTED|SMART_CAMPAIGN|STORE_VISITS|GOOGLE_PLAY|FIREBASE/.test(a.type) && a.conv > 0 && !LEAD_CATS.has(a.category)) issues.push({ level: 'amber', action: a.name, conv: a.conv,
        text: `"${a.name}" là chuyển đổi do Google tự tạo (${a.type}) — thường không phải khách thật của website.`, fix: 'Cân nhắc chuyển thành Hành động phụ.', fixId: a.id, fixKind: 'secondary' });
    }
    { const seenFix = new Set(); for (let i = issues.length - 1; i >= 0; i--) { const k = issues[i].fixId && `${issues[i].fixId}|${issues[i].fixKind}`; if (!k) continue; if (seenFix.has(k)) issues.splice(i, 1); else seenFix.add(k); } }
    const cats = new Map();
    for (const a of counted.filter((x) => x.conv > 0)) { const k = a.category; cats.set(k, [...(cats.get(k) || []), a.name]); }
    for (const [k, names] of cats) if (names.length > 1 && LEAD_CATS.has(k)) issues.push({ level: 'amber', action: names.join(', '), conv: null,
      text: `${names.length} hành động cùng loại ${k} đều được tính: ${names.join(', ')} → cùng 1 khách có thể bị đếm 2 lần (vd thẻ trên web + nhập từ GA4 + Ads Guard).`,
      fix: 'Chỉ để 1 nguồn làm chuyển đổi chính, các nguồn còn lại chuyển thành Hành động phụ.' });
    const ratio = leads ? adsConv / leads : null;
    if (ratio != null && ratio > 2 && adsConv >= 10) issues.unshift({ level: 'red', action: null, conv: adsConv,
      text: `Google Ads báo ${adsConv} chuyển đổi nhưng website chỉ ghi nhận ${leads} khách thật trong ${days} ngày (gấp ${Math.round(ratio * 10) / 10} lần). Smart Bidding đang học từ số liệu bị thổi phồng.`,
      fix: 'Xem các mục bên dưới; sau khi sửa, Google cần 1–2 tuần để học lại.' });
    if (!leads && adsConv >= 5) issues.unshift({ level: 'amber', action: null, conv: adsConv, text: `Google Ads báo ${adsConv} chuyển đổi nhưng chưa có lead nào về Ads Guard trong ${days} ngày.`,
      fix: 'Kiểm tra mã theo dõi t.js đã gắn vào form / nút gọi trên website chưa (Kết nối → Mã theo dõi).' });
    if (leads >= 5 && (L.gclid || 0) / leads < 0.3 && !config.ads.ecl) issues.push({ level: 'amber', action: null, conv: null,
      text: `Chỉ ${L.gclid || 0}/${leads} lead có mã click Google (gclid) → phần lớn chuyển đổi offline không gửi được về Google.`,
      fix: 'Bật "Enhanced Conversions for Leads" bên dưới để Google khớp bằng email / SĐT đã mã hoá; kiểm tra tự gắn thẻ (auto-tagging) đang bật.' });
    let tracking = null; try { tracking = JSON.parse(settings.get('_adsTracking') || 'null'); } catch { tracking = null; }
    if (tracking && tracking.autoTagging === false) issues.unshift({ level: 'red', action: null, conv: null, text: 'Tài khoản đang TẮT tự gắn thẻ (auto-tagging) → link quảng cáo không có gclid, không đo được chuyển đổi offline.',
      fix: 'Google Ads → Quản trị → Cài đặt tài khoản → Tự động gắn thẻ → Bật.' });
    return { days, ads: { conv: adsConv, clicks: ads.clicks || 0, cost: Math.round(ads.cost || 0) }, leads: { n: leads, gclid: L.gclid || 0, won: L.won || 0, contact: L.contact || 0 },
      ratio: ratio == null ? null : Math.round(ratio * 10) / 10, upload: { sent: upBy[1] || 0, failed: upBy[-1] || 0, skipped: upBy[2] || 0, waiting: upBy[0] || 0, errors, wonErrors: wonErr },
      actions: acts.map((a) => ({ name: a.name, category: a.category, type: a.type, counting: a.counting, primary: !!a.primary_goal, counted: !!a.in_conv, status: a.status, conv: a.conv, all_conv: a.all_conv })),
      tracking, ecl: !!config.ads.ecl, issues };
  }
  // Sửa hành động chuyển đổi bằng 1 nút (cần Google Ads API): 'secondary' → Hành động phụ; 'once' → đếm Một lần
  async function fixConversion({ id, kind } = {}) {
    if (!enabled.ads) throw new Error('Cần kết nối Google Ads API. Tài khoản chạy bằng Script: sửa tay trong Google Ads → Mục tiêu → Chuyển đổi.');
    const a = db.prepare('SELECT * FROM ads_conv_actions WHERE id = ?').get(String(id || ''));
    if (!a) throw new Error('Không tìm thấy hành động chuyển đổi — bấm "Làm mới" rồi thử lại');
    if (!['secondary', 'once'].includes(kind)) throw new Error('Cách sửa không hợp lệ');
    if (kind === 'secondary' && !a.primary_goal) return { ok: true, message: `"${a.name}" đã là Hành động phụ` };
    if (kind === 'once' && a.counting === 'ONE_PER_CLICK') return { ok: true, message: `"${a.name}" đã đếm Một lần` };
    if (kind === 'secondary') {
      const others = db.prepare("SELECT COUNT(*) n FROM ads_conv_actions WHERE status = 'ENABLED' AND primary_goal = 1 AND id != ?").get(a.id).n;
      if (!others) throw new Error(`"${a.name}" là chuyển đổi chính duy nhất — đổi thành Phụ thì Google không còn gì để tối ưu. Tạo / bật chuyển đổi gọi, form, Zalo (hoặc chuyển đổi Ads Guard) trước.`);
    }
    try { await api.updateConversionAction(a.id, kind === 'secondary' ? { primary: false } : { counting: 'ONE_PER_CLICK' }); } catch (e) {
      if (/MUTATE_NOT_ALLOWED|immutable|cannot be (modified|changed)|NOT_ALLOWED|read.?only/i.test(`${e.message} ${e.raw || ''}`)) throw new Error(`Google không cho đổi "${a.name}" qua API (hành động do Google quản lý). Sửa tay: Google Ads → Mục tiêu → Chuyển đổi → Tóm tắt → mở mục tiêu chứa "${a.name}" → bỏ "Dùng làm mục tiêu tài khoản" / chọn Hành động phụ.`);
      throw e;
    }
    if (kind === 'secondary') db.prepare('UPDATE ads_conv_actions SET primary_goal = 0, in_conv = 0 WHERE id = ?').run(a.id);
    else db.prepare("UPDATE ads_conv_actions SET counting = 'ONE_PER_CLICK' WHERE id = ?").run(a.id);
    return { ok: true, message: kind === 'secondary' ? `Đã đổi "${a.name}" thành Hành động phụ. Google sẽ học lại 1–2 tuần — trong lúc đó đừng đổi giá thầu / ngân sách lớn.` : `Đã đổi "${a.name}" sang đếm Một lần.` };
  }
  async function diagnostics({ refresh = false } = {}) {
    const local = localDiagnostics();
    let google = null, googleError = null;
    if (on()) {
      if (!refresh && diagCache && now() - diagCache.at < 30 * 60_000) google = diagCache.data;
      else try { google = await api.fetchOfflineUploadDiagnostics(); diagCache = { at: now(), data: google }; } catch (e) { googleError = e.message; }
    }
    return { ...local, google, googleError };
  }

  // ---------- 7. Customer Match ----------
  async function customerMatch({ force = false } = {}) {
    need();
    const c = cfg(); if (!c.cm && !force) return { skipped: true };
    let list = await api.findCrmList(CM_LIST);
    if (!list) { const rn = await api.createCustomerMatchList(CM_LIST); list = { rn, search: 0, display: 0, match: 0 }; }
    const people = db.prepare(`SELECT l.id, l.email, l.phone FROM leads l LEFT JOIN cm_sent s ON s.lead_id = l.id WHERE l.status = 'won' AND s.lead_id IS NULL
      AND ((l.email IS NOT NULL AND l.email != '') OR (l.phone IS NOT NULL AND l.phone != '')) ORDER BY l.id LIMIT 5000`).all();
    let sent = 0;
    if (people.length) {
      sent = (await api.uploadCustomerMatch(list.rn, people)).sent;
      const st = db.prepare('INSERT OR REPLACE INTO cm_sent VALUES (?,?)'), t = now();
      for (const p of people) st.run(p.id, t);
    }
    let excluded = null;
    if (c.cmExclude) excluded = await api.excludeUserListInCampaigns(list.rn, { scope: true });
    setState({ cmAt: now(), cmList: list, cmSent: (state().cmSent || 0) + sent });
    return { ok: true, sent, list, excluded, message: `Đã gửi ${sent} khách mới (email / SĐT đã mã hoá) vào danh sách "${CM_LIST}".` + (excluded ? ` Loại trừ khỏi ${excluded.total} chiến dịch.` : '') };
  }


  // ---------- 9. Gợi ý của Google, đã lọc ----------
  function campStats(days = 30) {
    const from = vnDate(now() - days * DAY);
    const rows = db.prepare(`SELECT campaign_id, MAX(campaign_name) AS name, MAX(channel) AS channel, SUM(cost) AS cost, SUM(conversions) AS conv, SUM(clicks) AS clicks
      FROM ads_daily WHERE date >= ? GROUP BY campaign_id`).all(from).filter((r) => inScope(r.campaign_id));
    const tot = rows.reduce((a, r) => ({ cost: a.cost + r.cost, conv: a.conv + r.conv }), { cost: 0, conv: 0 });
    return { by: new Map(rows.map((r) => [String(r.campaign_id), r])), cpa: tot.conv ? tot.cost / tot.conv : null, rows };
  }
  function judge(r, ctx) {
    const t = r.type || '', c = ctx.camps.by.get(r.campaign_id), cpa = c && c.conv ? c.cost / c.conv : null;
    const name = REC_LABEL[t] || t.toLowerCase().replace(/_/g, ' ');
    const trackBad = ctx.ratio != null && ctx.ratio > 2;
    if (REC_SPEND.has(t)) {
      if (trackBad) return { verdict: 'skip', name, why: `Số chuyển đổi Google đang đếm gấp ${ctx.ratio} lần khách thật → Google tưởng chiến dịch hiệu quả hơn thực tế. Sửa đo lường trước (tab Chẩn đoán).` };
      if (!c || !c.conv) return { verdict: 'skip', name, why: 'Chiến dịch chưa ra chuyển đổi trong 30 ngày → thêm tiền chưa chắc thêm khách.' };
      if (ctx.camps.cpa && cpa > ctx.camps.cpa * 1.2) return { verdict: 'skip', name, why: `CPA chiến dịch ${Math.round(cpa).toLocaleString('vi-VN')} ₫ cao hơn trung bình tài khoản (${Math.round(ctx.camps.cpa).toLocaleString('vi-VN')} ₫) → nên dồn tiền cho chiến dịch rẻ hơn.` };
      return { verdict: 'consider', name, why: `Chiến dịch có CPA ${Math.round(cpa).toLocaleString('vi-VN')} ₫ (≤ trung bình). Tăng có thể thêm khách — tăng từng bước 20%, theo dõi 1 tuần.` };
    }
    if (REC_REACH.has(t)) return { verdict: 'skip', name, why: 'Mở rộng nơi / cách hiển thị → thường tốn thêm tiền cho lượt click kém chất lượng. Chỉ làm khi đã có đủ ngân sách dư và đo lường chuẩn.' };
    if (REC_SMART.has(t)) {
      if (trackBad) return { verdict: 'skip', name, why: `Đo chuyển đổi đang lệch (Ads gấp ${ctx.ratio} lần khách thật) → giá thầu tự động sẽ học sai. Sửa đo lường trước.` };
      if (!c || c.conv < 15) return { verdict: 'skip', name, why: `Chiến dịch mới có ${c ? Math.round(c.conv) : 0} chuyển đổi / 30 ngày — cần ≥ 15 để giá thầu tự động học ổn định.` };
      return { verdict: 'consider', name, why: `Chiến dịch đủ ${Math.round(c.conv)} chuyển đổi / 30 ngày. Nên thử bằng tab 🧪 Thử nghiệm (chia 50/50) thay vì đổi thẳng.` };
    }
    if (t === 'KEYWORD' && r.keyword) {
      const kw = ` ${String(r.keyword.text).toLowerCase()} `;
      if (Object.values(NEG_PRESETS).some((p) => p.words.some((w) => kw.includes(` ${w} `)))) return { verdict: 'skip', name, why: 'Từ khóa có chữ hay ra khách rác (việc làm, miễn phí…).' };
      if (r.keyword.match === 'BROAD') return { verdict: 'consider', name, why: 'Từ khóa đối sánh rộng — dễ khớp tìm kiếm không liên quan. Nên thêm ở dạng Cụm từ.' };
      return { verdict: 'do', name, why: 'Từ khóa liên quan, không tự làm tăng ngân sách.' };
    }
    if (REC_DO.has(t) || /ASSET|EXTENSION|AD_STRENGTH|RESPONSIVE_SEARCH_AD|CONVERSION|TAG/.test(t)) return { verdict: 'do', name, why: 'Cải thiện quảng cáo / đo lường, không làm tăng chi tiêu.' };
    return { verdict: 'consider', name, why: 'Loại gợi ý này cần người xem xét — mở Google Ads để xem chi tiết trước khi áp dụng.' };
  }
  let recCache = null;
  async function recommendations({ refresh = false } = {}) {
    need();
    if (refresh || !recCache || now() - recCache.at > 30 * 60_000) recCache = { at: now(), list: await api.fetchRecommendations() };
    const ctx = { camps: campStats(), ratio: localDiagnostics().ratio };
    const manual = manualTypes();
    const items = recCache.list.map((r) => ({ ...r, campaign_name: ctx.camps.by.get(r.campaign_id)?.name || '', ...judge(r, ctx), manual: manual.has(r.type) }));
    const order = { do: 0, consider: 1, skip: 2 };
    items.sort((a, b) => order[a.verdict] - order[b.verdict] || (b.impact?.conv || 0) - (a.impact?.conv || 0));
    return { at: recCache.at, items, counts: { do: items.filter((i) => i.verdict === 'do').length, consider: items.filter((i) => i.verdict === 'consider').length, skip: items.filter((i) => i.verdict === 'skip').length } };
  }
  // Loại gợi ý Google chỉ cho làm trong giao diện Google Ads (cần chọn nội dung / sửa quảng cáo). Thêm dần khi Google báo từ chối.
  const MANUAL_TYPES = ['IMPROVE_PERFORMANCE_MAX_AD_STRENGTH', 'IMPROVE_DEMAND_GEN_AD_STRENGTH', 'RESPONSIVE_SEARCH_AD_IMPROVE_AD_STRENGTH', 'IMPROVE_GOOGLE_TAG_COVERAGE'];
  const manualTypes = () => new Set([...MANUAL_TYPES, ...getJ('_recManual', [])]);
  const GONE = /RECOMMENDATION_(ALREADY_APPLIED|ALREADY_DISMISSED|INVALIDATED)|RESOURCE_NOT_FOUND/;
  const NOT_API = /RECOMMENDATION_TYPE_APPLY_NOT_SUPPORTED|INVALID_APPLY_REQUEST/;
  async function recAction(rn, act) {
    need();
    const it = recCache?.list.find((x) => x.rn === rn);
    if (!it) throw new Error('Gợi ý không còn — bấm "Tải lại từ Google"');
    const drop = () => { recCache.list = recCache.list.filter((x) => x.rn !== rn); };
    try {
      if (act === 'apply') await api.applyRecommendation(rn); else await api.dismissRecommendation(rn);
    } catch (e) {
      const sig = `${e.code || ''} ${e.message || ''}`;
      if (GONE.test(sig)) { drop(); recCache.at = 0; return { ok: true, gone: true, message: 'Gợi ý này đã hết hạn hoặc đã được xử lý trên Google Ads — đã gỡ khỏi danh sách, bấm "Tải lại từ Google" để xem gợi ý mới.' }; }
      if (act === 'apply' && NOT_API.test(sig)) {
        const learned = getJ('_recManual', []); if (it.type && !learned.includes(it.type)) setJ('_recManual', [...learned, it.type].slice(-50));
        const err = new Error(`Google chỉ cho áp dụng loại gợi ý này trong giao diện Google Ads (cần chọn nội dung cụ thể). Mở Google Ads → Đề xuất để làm. (${e.message})`);
        err.code = 'REC_MANUAL'; throw err;
      }
      throw e;
    }
    drop();
    return { ok: true, message: act === 'apply' ? 'Đã áp dụng trên Google Ads' : 'Đã bỏ qua gợi ý' };
  }

  // ---------- 10. Thử nghiệm chiến dịch (Google Experiments) ----------
  const expRow = (r) => r && ({ ...r, change: JSON.parse(r.change || '{}'), data: JSON.parse(r.data || 'null'), verdict: JSON.parse(r.verdict || 'null') });
  function expCampaigns() {
    return campStats().rows.filter((r) => (r.channel || 'SEARCH') === 'SEARCH').map((r) => ({ id: String(r.campaign_id), name: r.name, cost: Math.round(r.cost), conv: r.conv, clicks: r.clicks,
      cpa: r.conv ? Math.round(r.cost / r.conv) : null })).sort((a, b) => b.cost - a.cost);
  }
  async function createExperiment(b = {}) {
    need();
    const camp = expCampaigns().find((c) => c.id === String(b.campaign_id));
    if (!camp) throw new Error('Chọn chiến dịch Tìm kiếm thuộc dự án này');
    if (db.prepare(`SELECT 1 FROM ads_experiments WHERE campaign_id = ? AND status IN ('SETUP', 'INITIATED', 'ENABLED', 'SCHEDULED')`).get(camp.id)) throw new Error('Chiến dịch này đang có thử nghiệm chạy');
    const split = Math.min(80, Math.max(20, Math.round(Number(b.split) || 50)));
    let change;
    if (b.type === 'url') {
      const url = String(b.url || '').trim();
      if (!/^https?:\/\/[^\s]+$/i.test(url)) throw new Error('Nhập link trang đích mới (http:// hoặc https://)');
      change = { type: 'url', url };
    } else if (b.type === 'bidding') {
      const strategy = ['tcpa', 'maxclicks', 'troas'].includes(b.strategy) ? b.strategy : '';
      const value = Number(b.value);
      if (!strategy) throw new Error('Chọn cách đặt giá thầu');
      if (!(value > 0)) throw new Error(strategy === 'troas' ? 'Nhập ROAS mục tiêu (vd 3 = 300%)' : 'Nhập số tiền (₫)');
      change = { type: 'bidding', strategy, value };
    } else throw new Error('Chọn thứ cần thử: giá thầu hoặc trang đích');
    const name = String(b.name || '').trim().slice(0, 80) || `Ads Guard thử ${change.type === 'url' ? 'trang đích' : 'giá thầu'} — ${camp.name}`.slice(0, 120);
    const ex = await api.createCampaignExperiment({ name: `${name} #${now() % 100000}`, campaignId: camp.id, split });
    try {
      if (change.type === 'url') await api.setDraftFinalUrl(ex.draft, change.url); else await api.setDraftBidding(ex.draft, change);
      await api.scheduleExperiment(ex.rn);
    } catch (e) { await api.removeExperiment(ex.rn).catch(() => {}); throw e; }
    const id = Number(db.prepare(`INSERT INTO ads_experiments (rn, name, campaign_id, campaign_name, change, status, created_at) VALUES (?,?,?,?,?,?,?)`)
      .run(ex.rn, name, camp.id, camp.name, JSON.stringify({ ...change, split }), 'SCHEDULED', now()).lastInsertRowid);
    return { ok: true, id, message: `Đã tạo thử nghiệm: ${split}% lượt hiển thị chuyển sang bản thử. Google cần vài giờ để bắt đầu; hệ thống tự báo khi có bên thắng.` };
  }
  // So sánh tỷ lệ chuyển đổi 2 nhánh (kiểm định 2 tỷ lệ). Cần ≥ 14 ngày và ≥ 100 click mỗi bên.
  function judgeExperiment(d, t = now()) {
    if (!d || !d.arms?.length) return { state: 'waiting', text: 'Chưa có số liệu' };
    const A = d.arms.find((a) => a.control), B = d.arms.find((a) => !a.control);
    if (!A || !B) return { state: 'waiting', text: 'Chưa có số liệu' };
    const days = d.start ? Math.max(0, Math.floor((t - Date.parse(d.start + 'T00:00:00+07:00')) / DAY)) : 0;
    const cvr = (x) => (x.clicks ? x.conv / x.clicks : 0), cpa = (x) => (x.conv ? x.cost / x.conv : null);
    const p1 = cvr(A), p2 = cvr(B), n1 = A.clicks, n2 = B.clicks;
    const pp = n1 + n2 ? (A.conv + B.conv) / (n1 + n2) : 0, se = Math.sqrt(pp * (1 - pp) * (1 / (n1 || 1) + 1 / (n2 || 1)));
    const z = se ? (p2 - p1) / se : 0, pval = 2 * (1 - normCdf(Math.abs(z)));
    const base = { days, control: { ...A, cvr: p1, cpa: cpa(A) }, trial: { ...B, cvr: p2, cpa: cpa(B) }, p: Math.round(pval * 1000) / 1000, lift: p1 ? Math.round((p2 / p1 - 1) * 1000) / 10 : null };
    if (days < 14 || Math.min(n1, n2) < 100) return { ...base, state: 'waiting', text: `Đang thu số liệu: ${days}/14 ngày, click ít nhất ${Math.min(n1, n2)}/100 mỗi bên.` };
    if (pval < 0.05 && A.conv + B.conv >= 10) {
      const win = p2 > p1 ? 'trial' : 'control';
      return { ...base, state: 'winner', winner: win, text: win === 'trial' ? `Bản thử thắng: tỷ lệ chuyển đổi ${base.lift > 0 ? '+' : ''}${base.lift}% (độ tin cậy ${Math.round((1 - pval) * 100)}%). Nên áp dụng bản thử.`
        : `Bản gốc tốt hơn (bản thử ${base.lift}% tỷ lệ chuyển đổi). Nên kết thúc thử nghiệm, giữ bản gốc.` };
    }
    if (days >= 42) return { ...base, state: 'nodiff', text: 'Sau 6 tuần chưa thấy khác biệt rõ → kết thúc, giữ bản gốc.' };
    return { ...base, state: 'waiting', text: `Chưa đủ chắc chắn (độ tin cậy ${Math.round((1 - pval) * 100)}%, cần ≥ 95%). Chờ thêm.` };
  }
  async function refreshExperiments({ force = false } = {}) {
    if (!on()) return 0;
    const list = db.prepare(`SELECT * FROM ads_experiments WHERE status NOT IN ('ENDED', 'PROMOTED', 'REMOVED', 'HALTED')`).all();
    let n = 0;
    for (const r of list) {
      if (!force && r.checked_at && now() - r.checked_at < 3 * 3600_000) continue;
      try {
        const d = await api.fetchExperiment(r.rn);
        if (!d) { db.prepare(`UPDATE ads_experiments SET status = 'REMOVED', checked_at = ? WHERE id = ?`).run(now(), r.id); continue; }
        // Dự án chỉ giữ chiến dịch đã chọn → thêm chiến dịch bản thử vào phạm vi để số liệu không bị lọc mất
        const camps = config.ads.campaigns || [];
        if (camps.length && camps.includes(r.campaign_id)) {
          const extra = d.arms.map((a) => a.campaign_id).filter((x) => x && /^\d+$/.test(x) && !camps.includes(x));
          if (extra.length) settings.set({ 'ads.campaigns': [...camps, ...extra].join(',') });
        }
        const v = judgeExperiment(d);
        db.prepare('UPDATE ads_experiments SET status = ?, data = ?, verdict = ?, checked_at = ?, error = NULL WHERE id = ?').run(d.status || r.status, JSON.stringify(d), JSON.stringify(v), now(), r.id);
        if ((v.state === 'winner' || v.state === 'nodiff') && !r.notified && send) {
          await send(`🧪 Thử nghiệm "${r.name}": ${v.text}\nXem / áp dụng: ${dashUrl() ? dashUrl() + '/adsplus#exp' : 'trang 🚀 Ads nâng cao'}`).catch(() => {});
          db.prepare('UPDATE ads_experiments SET notified = 1 WHERE id = ?').run(r.id);
        }
        n++;
      } catch (e) { db.prepare('UPDATE ads_experiments SET error = ?, checked_at = ? WHERE id = ?').run(String(e.message).slice(0, 300), now(), r.id); }
    }
    return n;
  }
  const experiments = () => ({ items: db.prepare('SELECT * FROM ads_experiments ORDER BY id DESC LIMIT 50').all().map(expRow), campaigns: expCampaigns() });
  async function expAction(id, act) {
    need();
    const r = db.prepare('SELECT * FROM ads_experiments WHERE id = ?').get(Number(id));
    if (!r) throw new Error('Không tìm thấy thử nghiệm');
    if (act === 'promote') { await api.promoteExperiment(r.rn); db.prepare(`UPDATE ads_experiments SET status = 'PROMOTED' WHERE id = ?`).run(r.id);
      return { ok: true, message: 'Đã áp dụng bản thử vào chiến dịch gốc. Google cần vài phút để hoàn tất.' }; }
    if (act === 'end') { await api.endExperiment(r.rn); db.prepare(`UPDATE ads_experiments SET status = 'ENDED' WHERE id = ?`).run(r.id);
      return { ok: true, message: 'Đã kết thúc thử nghiệm, chiến dịch gốc nhận lại 100% lượt hiển thị.' }; }
    if (act === 'refresh') { db.prepare('UPDATE ads_experiments SET checked_at = 0 WHERE id = ?').run(r.id); await refreshExperiments({ force: true }); return { ok: true, message: 'Đã cập nhật số liệu' }; }
    throw new Error('Thao tác không hợp lệ');
  }


  // ---------- 🔑 Gắn từ khóa vào link quảng cáo ----------
  // Dự án chọn riêng chiến dịch → chỉ sửa các chiến dịch đó; dự án cả tài khoản → sửa cấp tài khoản + chiến dịch có đuôi riêng.
  async function kwTracking() {
    need();
    const u = await api.fetchUrlSuffixes(), scoped = (config.ads.campaigns || []).length > 0;
    const eff = (c) => c.suffix || u.customer; // chiến dịch không có đuôi riêng thì dùng đuôi của tài khoản
    const camps = u.campaigns.map((c) => ({ id: c.id, name: c.name, channel: c.channel, on: hasKw(eff(c)), own: !!c.suffix }));
    return { scoped, customer: u.customer, customerOn: hasKw(u.customer), campaigns: camps, on: camps.length > 0 && camps.every((c) => c.on), count: camps.filter((c) => c.on).length, params: KW_PARAMS };
  }
  async function setKwTracking(enable) {
    need();
    const u = await api.fetchUrlSuffixes(), scoped = (config.ads.campaigns || []).length > 0;
    const f = enable ? addKw : stripKw;
    const items = [];
    if (scoped) {
      for (const c of u.campaigns) { const cur = c.suffix || (enable ? u.customer : ''); const next = f(cur); if (next !== c.suffix && (c.suffix || enable)) items.push({ rn: c.rn, suffix: next }); }
    } else {
      const next = f(u.customer);
      if (next !== u.customer) await api.setCustomerUrlSuffix(next);
      for (const c of u.campaigns) if (c.suffix) { const n2 = f(c.suffix); if (n2 !== c.suffix) items.push({ rn: c.rn, suffix: n2 }); }
    }
    await api.setCampaignUrlSuffixes(items);
    setState({ kwTracking: enable ? now() : 0 });
    return { ok: true, ...(await kwTracking()), message: enable ? 'Đã gắn từ khóa vào link quảng cáo. Khách bấm quảng cáo từ giờ sẽ mang theo từ khóa — mã theo dõi tự ghi lại.' : 'Đã gỡ tham số từ khóa khỏi link quảng cáo.' };
  }

  // ---------- Đồng bộ hằng ngày ----------
  async function tick({ force = false } = {}) {
    if (!on()) return { skipped: true };
    const day = vnDate(now()), st = state(), out = {};
    try { out.experiments = await refreshExperiments({ force }); } catch (e) { out.expError = e.message; }
    if (force || st.day !== day) {
      try { out.qs = saveQs(await api.fetchKeywordQuality(), day); } catch (e) { out.qsError = e.message; }
      try { out.assets = saveAssets(await api.fetchAssetLabels()); } catch (e) { out.assetsError = e.message; }
      if (cfg().cm) try { out.cm = (await customerMatch()).sent; } catch (e) { out.cmError = e.message; }
      setState({ day, at: now(), errors: [out.qsError, out.assetsError, out.cmError].filter(Boolean) });
      const drops = out.qs ? qsDrops(day) : [];
      if (drops.length && cfg().qsAlert && send && st.alerted !== day) {
        const lines = drops.slice(0, 8).map((d) => `• "${d.keyword}" (${d.campaign_name}): ${d.old_qs} → ${d.qs}/10${d.why.length ? ' — ' + d.why.join('; ') : ''}`);
        try { await send(`📉 Điểm chất lượng tụt ở ${drops.length} từ khóa:\n${lines.join('\n')}\nĐiểm thấp → giá mỗi click cao hơn. Xem cách sửa: ${dashUrl() ? dashUrl() + '/adsplus' : 'trang 🚀 Ads nâng cao'}`); } catch (e) { console.error('[adsplus]', e.message); }
        setState({ alerted: day });
      }
    }
    return out;
  }

  function status() {
    const st = state(), c = cfg();
    let tracking = null; try { tracking = JSON.parse(settings.get('_adsTracking') || 'null'); } catch { tracking = null; }
    return { on: on(), scriptOnly: config.ads.mode === 'script', cfg: { ...c, ecl: !!config.ads.ecl }, state: st, tracking,
      cmSent: db.prepare('SELECT COUNT(*) AS n FROM cm_sent').get().n, wonWithContact: db.prepare(`SELECT COUNT(*) AS n FROM leads WHERE status = 'won' AND ((email IS NOT NULL AND email != '') OR (phone IS NOT NULL AND phone != ''))`).get().n };
  }

  return { fixConversion, cfg, save, status, tick, saveQs, qsView, qsHistory, qsDrops, saveAssets, assetsView, aiRewrite, negatives, addNegatives, removeNegatives, attachNegatives,
    ideas, addIdeas, adGroups, diagnostics, localDiagnostics, customerMatch, recommendations, recAction, judge, experiments, createExperiment, refreshExperiments, judgeExperiment, expAction, kwTracking, setKwTracking };
}
