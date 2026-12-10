// 📍 Theo dõi chuyển đổi quảng cáo Google Maps.
// Quảng cáo hiện trên Google Maps khi tài khoản Ads liên kết Google Business Profile (tiện ích vị trí). Khách trên Maps
// thường KHÔNG vào website mà bấm Chỉ đường / Gọi / ghé cửa hàng → Google ghi thành "Hành động tại địa phương".
// Module này gom: (1) hành động tại địa phương từ Google Ads (theo hành động chuyển đổi × chiến dịch), (2) trên website:
// khách đến từ Maps / Business Profile và lượt bấm "Chỉ đường" (t.js), (3) danh sách kiểm tra cài đặt.
import { toRange, vnDate } from './range.js';

export const KINDS = {
  directions: 'Chỉ đường', call: 'Gọi điện', store: 'Ghé cửa hàng', website: 'Vào website (từ Maps)', menu: 'Xem menu / sản phẩm', other: 'Tương tác khác trên Maps',
};
const LOCAL = /local actions?|hành động (tại|ở) địa phương|google ?maps|business profile/i;

// Phân loại 1 hành động chuyển đổi; null = không phải hành động trên Maps
export function localKind({ name = '', category = '', type = '' } = {}) {
  const n = String(name), c = String(category).toUpperCase(), t = String(type).toUpperCase();
  if (c === 'GET_DIRECTIONS' || /SMART_CAMPAIGN_MAP_DIRECTIONS/.test(t) || /direction|chỉ đường/i.test(n)) return 'directions';
  if (c === 'STORE_VISIT' || t === 'STORE_VISITS' || /store visit|lượt ghé|ghé (thăm )?cửa hàng/i.test(n)) return 'store';
  if (/SMART_CAMPAIGN_MAP_CLICKS_TO_CALL/.test(t) || (LOCAL.test(n) && /call|gọi/i.test(n))) return 'call';
  if (LOCAL.test(n) && /website|trang web/i.test(n)) return 'website';
  if (LOCAL.test(n) && /menu/i.test(n)) return 'menu';
  if (LOCAL.test(n) || /^GOOGLE_HOSTED$|SMART_CAMPAIGN_MAP/.test(t)) return 'other';
  return null;
}

// Lượt vào website từ Google Maps / Business Profile (app Maps, maps.google…, hoặc link có utm Maps / GBP)
export const MAPS_REF = /maps\.google\.|google\.[a-z.]+\/maps|com\.google\.android\.apps\.maps|maps\.app\.goo\.gl|g\.page\//i;
export const MAPS_UTM = /^(maps|google_?maps|gbp|gmb|google_?my_?business|business_?profile|local)$/i;
export const UTM_SUFFIX = 'utm_source=google&utm_medium=maps&utm_campaign=gbp';
const mapsSql = (a = 's') => `(${a}.referrer LIKE '%maps.google.%' OR ${a}.referrer LIKE '%google.%/maps%' OR ${a}.referrer LIKE '%com.google.android.apps.maps%' OR ${a}.referrer LIKE '%maps.app.goo.gl%'
  OR ${a}.referrer LIKE '%g.page/%' OR LOWER(COALESCE(${a}.utm_medium,'')) IN ('maps','googlemaps','google_maps','gbp','gmb','local','business_profile')
  OR LOWER(COALESCE(${a}.utm_campaign,'')) IN ('gbp','gmb','google_my_business','business_profile'))`;

export function makeMaps(db, settings) {
  function actions() {
    let acts = [];
    try { acts = db.prepare("SELECT * FROM ads_conv_actions WHERE status != 'REMOVED'").all(); } catch { acts = []; }
    return acts.map((a) => ({ ...a, kind: localKind(a) })).filter((a) => a.kind);
  }

  function report(range = 30, now = Date.now()) {
    const R = toRange(range, now), from = vnDate(R.since), to = vnDate(R.until);
    const acts = actions(), byId = new Map(acts.map((a) => [String(a.id), a]));
    // Hành động tại địa phương từ Google Ads (dùng "Tất cả chuyển đổi": hành động trên Maps thường là chuyển đổi phụ)
    const rows = db.prepare('SELECT campaign_id, MAX(campaign_name) campaign_name, action_id, MAX(action_name) action_name, MAX(category) category, SUM(conversions) conv, SUM(all_conv) all_conv FROM ads_conv_daily WHERE date BETWEEN ? AND ? GROUP BY campaign_id, action_id').all(from, to);
    const kinds = Object.fromEntries(Object.keys(KINDS).map((k) => [k, 0])), camps = new Map(), seen = new Map();
    for (const r of rows) {
      const a = byId.get(String(r.action_id)), kind = localKind({ name: r.action_name || a?.name, category: r.category || a?.category, type: a?.type });
      if (!kind) continue;
      kinds[kind] += r.all_conv;
      const c = camps.get(r.campaign_id) || { campaign_id: r.campaign_id, campaign_name: r.campaign_name, total: 0, ...Object.fromEntries(Object.keys(KINDS).map((k) => [k, 0])) };
      c[kind] += r.all_conv; c.total += r.all_conv; camps.set(r.campaign_id, c);
      const s = seen.get(r.action_id) || { id: r.action_id, name: r.action_name || a?.name, kind, all_conv: 0, primary: a ? !!a.primary_goal : null };
      s.all_conv += r.all_conv; seen.set(r.action_id, s);
    }
    const cost = new Map(db.prepare('SELECT campaign_id, SUM(cost) cost, SUM(clicks) clicks FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY campaign_id').all(from, to).map((r) => [r.campaign_id, r]));
    const campaigns = [...camps.values()].map((c) => ({ ...c, cost: cost.get(c.campaign_id)?.cost || 0, perAction: c.total ? (cost.get(c.campaign_id)?.cost || 0) / c.total : null }))
      .sort((a, b) => b.total - a.total);
    const total = Object.values(kinds).reduce((a, b) => a + b, 0);
    const round = (v) => Math.round(v * 10) / 10;

    // Trên website
    const web = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(gclid IS NOT NULL OR gbraid IS NOT NULL OR wbraid IS NOT NULL),0) ads FROM sessions s WHERE s.started_at BETWEEN ? AND ? AND ${mapsSql('s')}`).get(R.since, R.until);
    const dir = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(gclid IS NOT NULL OR gbraid IS NOT NULL OR wbraid IS NOT NULL),0) ads, COALESCE(SUM(suspicious),0) susp FROM conversions WHERE name = 'directions_click' AND created_at BETWEEN ? AND ?").get(R.since, R.until);
    const leads = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(l.status = 'won'),0) won FROM leads l JOIN sessions s ON s.id = l.session_id WHERE l.created_at BETWEEN ? AND ? AND ${mapsSql('s')}`).get(R.since, R.until);

    return { range: { from, to }, total: round(total), kinds: Object.fromEntries(Object.entries(kinds).map(([k, v]) => [k, round(v)])), labels: KINDS,
      campaigns: campaigns.slice(0, 50).map((c) => ({ ...c, total: round(c.total), ...Object.fromEntries(Object.keys(KINDS).map((k) => [k, round(c[k])])) })),
      actions: [...seen.values()].map((s) => ({ ...s, all_conv: round(s.all_conv) })).sort((a, b) => b.all_conv - a.all_conv),
      website: { sessions: web.n, fromAds: web.ads, directionsClicks: dir.n, directionsFromAds: dir.ads, leads: leads.n, won: leads.won },
      checks: checks(acts, { hasAdsData: rows.length > 0, dir: dir.n }), utm: UTM_SUFFIX };
  }

  function checks(acts, { hasAdsData, dir }) {
    const out = [], add = (key, label, status, detail) => out.push({ key, label, status, detail });
    let loc = null; try { loc = JSON.parse(settings.get('_adsLocation') || 'null'); } catch { loc = null; }
    add('location', 'Liên kết Google Business Profile (tiện ích vị trí)', loc == null ? 'todo' : loc.linked ? 'ok' : 'bad',
      loc == null ? 'Chưa đọc được — cần kết nối Google Ads API, hoặc dán lại Google Ads Script bản mới nhất (bản 17)'
        : loc.linked ? 'Đã liên kết — quảng cáo có thể hiện trên Google Maps và kèm địa chỉ' : 'Chưa liên kết → quảng cáo KHÔNG hiện trên Google Maps. Google Ads → Tài sản → Vị trí → liên kết Hồ sơ doanh nghiệp');
    const dirAct = acts.find((a) => a.kind === 'directions'), store = acts.find((a) => a.kind === 'store');
    add('local_actions', 'Hành động chuyển đổi "Hành động tại địa phương"', !acts.length ? (loc?.linked ? 'warn' : 'todo') : 'ok',
      acts.length ? `${acts.length} hành động: ${acts.slice(0, 4).map((a) => a.name).join(', ')}` : 'Chưa thấy. Sau khi liên kết Business Profile, Google tự tạo "Hành động tại địa phương – Chỉ đường / Lượt truy cập trang web / …" (có thể mất vài ngày)');
    if (dirAct) add('directions_goal', 'Chỉ đường: chuyển đổi chính hay phụ', dirAct.primary_goal ? 'ok' : 'info',
      dirAct.primary_goal ? `"${dirAct.name}" đang là chuyển đổi CHÍNH — Google tối ưu cả theo lượt chỉ đường` : `"${dirAct.name}" đang là chuyển đổi PHỤ (mặc định) — chỉ để xem số. Nếu khách chủ yếu tới cửa hàng (phòng khám, spa, nhà hàng…), cân nhắc đặt thành Chính ở Ads nâng cao → Chuyển đổi`);
    add('store_visits', 'Lượt ghé cửa hàng (store visits)', store ? 'ok' : 'info', store ? `Có: "${store.name}"` : 'Chưa có — Google chỉ bật cho tài khoản đủ điều kiện (nhiều lượt click + nhiều điểm bán). Không bắt buộc');
    add('ads_data', 'Số liệu hành động theo chiến dịch', hasAdsData ? 'ok' : 'todo', hasAdsData ? 'Đã đồng bộ' : 'Chưa có — chờ lần đồng bộ Google Ads tới (API), hoặc dán lại Google Ads Script bản 17');
    add('website_dir', 'Nút "Chỉ đường" trên website được theo dõi', dir ? 'ok' : 'info', dir ? `${dir} lượt bấm trong kỳ` : 'Chưa thấy lượt bấm nào. Mã theo dõi tự ghi khi khách bấm link Google Maps / Apple Maps / Waze trên website (bản đồ nhúng dạng khung thì không ghi được — nên thêm nút "Chỉ đường" dạng link)');
    add('utm', 'Link website trong Google Business Profile có gắn nguồn', 'info', `Thêm vào cuối link website trên Hồ sơ doanh nghiệp: ?${UTM_SUFFIX} — để biết khách vào web từ Maps (miễn phí) khác khách từ quảng cáo`);
    return out;
  }

  return { report, actions };
}
