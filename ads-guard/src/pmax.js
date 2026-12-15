// F3.2 Soi Performance Max & AI Max: Google tiêu tiền PMax vào kênh nào, cụm từ tìm kiếm nào (có ăn từ khóa thương hiệu không),
// nhóm tài sản nào yếu; chiến dịch Tìm kiếm bật AI Max thì phần AI tự mở rộng có ra khách không.
// Lấy số liệu 30 ngày tối đa 6 giờ/lần (Google Ads API), phân tích ra việc cần làm; cụm từ lãng phí có nút ⚡ thêm phủ định (fixes.js).
import * as g from './google.js';
import { junkOf, norm } from './terms.js';
import { intentOf } from './cvr.js';

const DAY = 86_400_000;
const nf = new Intl.NumberFormat('vi-VN');
const money = (v) => nf.format(Math.round(v || 0)) + ' ₫';
const pc = (x) => `${Math.round((x || 0) * 100)}%`;
const vnDate = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
export const NETWORK = { SEARCH: 'Tìm kiếm', SEARCH_PARTNERS: 'Đối tác tìm kiếm', CONTENT: 'Hiển thị (web, ứng dụng)', YOUTUBE: 'YouTube', GMAIL: 'Gmail', DISCOVER: 'Discover',
  MAPS: 'Google Maps', GOOGLE_TV: 'Google TV', GOOGLE_OWNED_CHANNELS: 'Kênh khác của Google', MIXED: 'Kết hợp (Google không tách)', UNKNOWN: 'Không rõ', UNSPECIFIED: 'Không rõ' };
// Kênh "xem" (không phải người đang tìm): tiêu nhiều ở đây mà ít chuyển đổi → PMax đang mua lượt hiển thị rẻ
const VIEW = new Set(['CONTENT', 'YOUTUBE', 'GMAIL', 'DISCOVER', 'GOOGLE_TV']);
export const STRENGTH = { EXCELLENT: 'Xuất sắc', GOOD: 'Tốt', AVERAGE: 'Trung bình', POOR: 'Kém', PENDING: 'Đang xét', NO_ADS: 'Chưa có quảng cáo', UNKNOWN: '–', UNSPECIFIED: '–' };
export const SOURCE = { ADVERTISER_PROVIDED_KEYWORD: 'Từ khóa của bạn', AI_MAX_BROAD_MATCH: 'AI Max mở rộng từ khóa', AI_MAX_KEYWORDLESS: 'AI Max không cần từ khóa', DYNAMIC_SEARCH_ADS: 'Quảng cáo động', PERFORMANCE_MAX: 'Performance Max' };
// Số tài sản tối thiểu Google khuyên cho 1 nhóm tài sản
const NEED = [['HEADLINE', 5, 'tiêu đề ngắn'], ['LONG_HEADLINE', 1, 'tiêu đề dài'], ['DESCRIPTION', 3, 'mô tả'], ['MARKETING_IMAGE', 3, 'ảnh ngang'], ['SQUARE_MARKETING_IMAGE', 3, 'ảnh vuông'], ['LOGO', 1, 'logo'], ['YOUTUBE_VIDEO', 1, 'video']];

export function makePmax({ db, settings, api = g, isApi = () => true }) {
  db.exec(`CREATE TABLE IF NOT EXISTS pmax_channels (campaign_id TEXT, campaign_name TEXT, network TEXT, impressions INTEGER, clicks INTEGER, cost REAL, conversions REAL, value REAL);
    CREATE TABLE IF NOT EXISTS pmax_terms (campaign_id TEXT, campaign_name TEXT, term TEXT, impressions INTEGER, clicks INTEGER, cost REAL, conversions REAL, has_cost INTEGER);
    CREATE TABLE IF NOT EXISTS pmax_groups (id TEXT PRIMARY KEY, campaign_id TEXT, campaign_name TEXT, name TEXT, strength TEXT, status TEXT, impressions INTEGER, clicks INTEGER, cost REAL, conversions REAL, value REAL, assets TEXT);
    CREATE TABLE IF NOT EXISTS aimax_campaigns (campaign_id TEXT PRIMARY KEY, campaign_name TEXT);
    CREATE TABLE IF NOT EXISTS aimax_terms (campaign_id TEXT, campaign_name TEXT, term TEXT, source TEXT, impressions INTEGER, clicks INTEGER, cost REAL, conversions REAL);`);
  const safe = (f, d) => { try { return f(); } catch { return d; } };
  const meta = () => safe(() => JSON.parse(settings.get('_pmaxSync') || 'null'), null);
  const brand = () => safe(() => JSON.parse(settings.get('kpi') || '{}').brand || [], []);
  const due = (now = Date.now()) => { const m = meta(); return !m || now - m.at > 6 * 3600_000; };

  // Gộp các dòng cùng chiến dịch + cụm từ (+ nguồn): Google trả 1 dòng mỗi nhóm quảng cáo
  const merge = (rows, keyOf) => {
    const m = new Map();
    for (const r of rows) {
      const t = norm(r.term); if (!t) continue;
      const k = keyOf({ ...r, term: t }), cur = m.get(k);
      if (!cur) { m.set(k, { ...r, term: t }); continue; }
      for (const f of ['impressions', 'clicks', 'cost', 'conversions']) cur[f] = (cur[f] || 0) + (r[f] || 0);
    }
    return [...m.values()].sort((a, b) => b.clicks - a.clicks);
  };

  // ---------- Lấy số liệu (30 ngày) ----------
  async function sync(now = Date.now(), { force = false } = {}) {
    if (!force && !due(now)) return null;
    const from = vnDate(now - 30 * DAY), to = vnDate(now - DAY);
    const [ch, terms, groups, ai] = [await api.fetchPmaxChannels(from, to), await api.fetchPmaxSearchTerms(from, to), await api.fetchPmaxAssetGroups(from, to), await api.fetchAiMax(from, to)];
    const termRows = terms && merge(terms, (x) => `${x.campaign_id}|${x.term}`);
    const tx = (fn) => { db.exec('BEGIN'); try { fn(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } };
    tx(() => {
      if (ch) { db.exec('DELETE FROM pmax_channels'); const st = db.prepare('INSERT INTO pmax_channels VALUES (?,?,?,?,?,?,?,?)'); for (const r of ch) st.run(r.campaign_id, r.campaign_name, r.network, r.impressions, r.clicks, r.cost, r.conversions, r.value); }
      if (terms) { db.exec('DELETE FROM pmax_terms'); const st = db.prepare('INSERT INTO pmax_terms VALUES (?,?,?,?,?,?,?,?)'); for (const r of termRows.slice(0, 5000)) st.run(r.campaign_id, r.campaign_name, r.term, r.impressions, r.clicks, r.cost, r.conversions, r.hasCost ? 1 : 0); }
      if (groups) { db.exec('DELETE FROM pmax_groups'); const st = db.prepare('INSERT OR REPLACE INTO pmax_groups VALUES (?,?,?,?,?,?,?,?,?,?,?,?)'); for (const r of groups) st.run(r.id, r.campaign_id, r.campaign_name, r.name, r.strength, r.status, r.impressions, r.clicks, r.cost, r.conversions, r.value, JSON.stringify(r.assets.slice(0, 200))); }
      if (ai) {
        db.exec('DELETE FROM aimax_campaigns; DELETE FROM aimax_terms');
        const c = db.prepare('INSERT OR REPLACE INTO aimax_campaigns VALUES (?,?)'); for (const r of ai.campaigns) c.run(r.campaign_id, r.campaign_name);
        const st = db.prepare('INSERT INTO aimax_terms VALUES (?,?,?,?,?,?,?,?)'); for (const r of merge(ai.terms, (x) => `${x.campaign_id}|${x.term}|${x.source}`).slice(0, 8000)) st.run(r.campaign_id, r.campaign_name, r.term, r.source, r.impressions, r.clicks, r.cost, r.conversions);
      }
    });
    const parts = { channels: !!ch, terms: !!terms, groups: !!groups, aimax: !!ai };
    settings.set({ _pmaxSync: JSON.stringify({ at: now, from, to, parts }) });
    return `PMax: ${ch ? new Set(ch.map((r) => r.campaign_id)).size : 0} chiến dịch, ${termRows?.length || 0} cụm từ, ${groups?.length || 0} nhóm tài sản; AI Max: ${ai?.campaigns.length || 0} chiến dịch`;
  }

  // Phủ định đã thêm / đang chờ (để không đề xuất lại)
  const negated = () => new Set(db.prepare("SELECT campaign_id, text FROM neg_queue WHERE status NOT IN ('push_failed','rejected')").all().map((r) => `${r.campaign_id}|${norm(r.text)}`));
  const realLeads = (cid) => safe(() => db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(l.status = 'won'), 0) won FROM leads l JOIN gclid_map m ON m.gclid = l.gclid
    WHERE m.campaign_id = ? AND l.created_at > ? AND l.quality != 'spam' AND l.status != 'junk'`).get(cid, Date.now() - 30 * DAY), { n: 0, won: 0 });

  // Cụm từ lãng phí: tốn ≥ 1,5 × CPA (không có chi phí theo cụm từ thì ≥ 15 click), 0 chuyển đổi; hoặc chứa từ rác
  function wasteOf(rows, cpa) {
    const neg = negated(), bar = cpa ? cpa * 1.5 : 0;
    return rows.filter((r) => r.conversions === 0 && !neg.has(`${r.campaign_id}|${r.term}`))
      .map((r) => { const junk = junkOf(r.term); const exp = r.has_cost === 0 || r.cost == null ? r.clicks >= 15 : bar ? r.cost >= bar && r.clicks >= 3 : r.clicks >= 15;
        return junk || exp ? { ...r, reason: junk ? `Chứa "${junk}" — thường không có ý định mua` : r.has_cost === 0 ? `${r.clicks} click, 0 chuyển đổi` : `${r.clicks} click, tốn ${money(r.cost)}, 0 chuyển đổi` } : null; })
      .filter(Boolean).sort((a, b) => (b.cost || 0) - (a.cost || 0) || b.clicks - a.clicks)
      .filter((r, i, all) => all.findIndex((x) => x.campaign_id === r.campaign_id && x.term === r.term) === i);
  }

  function report() {
    const m = meta();
    const ch = db.prepare('SELECT * FROM pmax_channels').all();
    const camps = new Map();
    for (const r of ch) {
      const c = camps.get(r.campaign_id) || { id: r.campaign_id, name: r.campaign_name, cost: 0, clicks: 0, conversions: 0, value: 0, channels: new Map() };
      c.cost += r.cost; c.clicks += r.clicks; c.conversions += r.conversions; c.value += r.value;
      const n = c.channels.get(r.network) || { network: r.network, label: NETWORK[r.network] || r.network, cost: 0, clicks: 0, conversions: 0, impressions: 0 };
      n.cost += r.cost; n.clicks += r.clicks; n.conversions += r.conversions; n.impressions += r.impressions; c.channels.set(r.network, n);
      camps.set(r.campaign_id, c);
    }
    const campaigns = [...camps.values()].map((c) => {
      const channels = [...c.channels.values()].map((n) => ({ ...n, costShare: c.cost ? n.cost / c.cost : 0, convShare: c.conversions ? n.conversions / c.conversions : 0 })).sort((a, b) => b.cost - a.cost);
      const view = channels.filter((n) => VIEW.has(n.network)), vc = view.reduce((a, n) => a + n.cost, 0), vv = view.reduce((a, n) => a + n.conversions, 0);
      const real = realLeads(c.id);
      return { id: c.id, name: c.name, cost: c.cost, clicks: c.clicks, conversions: c.conversions, value: c.value, cpa: c.conversions ? c.cost / c.conversions : null, channels,
        viewCostShare: c.cost ? vc / c.cost : 0, viewConvShare: c.conversions ? vv / c.conversions : 0, leads: real.n, won: real.won };
    }).sort((a, b) => b.cost - a.cost);
    const tot = campaigns.reduce((a, c) => ({ cost: a.cost + c.cost, conv: a.conv + c.conversions }), { cost: 0, conv: 0 });
    const cpa = tot.conv ? tot.cost / tot.conv : null;

    // Cụm từ tìm kiếm
    const termRows = db.prepare('SELECT * FROM pmax_terms ORDER BY clicks DESC').all();
    const B = brand();
    const brandRows = B.length ? termRows.filter((r) => intentOf(r.term, B) === 'brand') : [];
    const sum = (rs, k) => rs.reduce((a, r) => a + (r[k] || 0), 0);
    const termClicks = sum(termRows, 'clicks'), termConv = sum(termRows, 'conversions');
    const brandInfo = B.length ? { terms: brandRows.length, clicks: sum(brandRows, 'clicks'), conversions: sum(brandRows, 'conversions'), clickShare: termClicks ? sum(brandRows, 'clicks') / termClicks : 0,
      convShare: termConv ? sum(brandRows, 'conversions') / termConv : 0, top: brandRows.slice(0, 10) } : null;
    const waste = wasteOf(termRows.filter((r) => !brandRows.includes(r)), cpa);

    // Nhóm tài sản
    const groups = db.prepare('SELECT * FROM pmax_groups ORDER BY cost DESC').all().map((x) => {
      const assets = safe(() => JSON.parse(x.assets), []);
      const count = (f) => assets.filter((a) => a.field === f).length;
      const missing = NEED.filter(([f, n]) => count(f) < n).map(([f, n, label]) => `${label} ${count(f)}/${n}`);
      const bad = assets.filter((a) => a.approval === 'DISAPPROVED' || /NOT_ELIGIBLE/.test(a.status)).map((a) => a.text || a.field).slice(0, 5);
      const issues = [];
      if (['POOR', 'AVERAGE'].includes(x.strength)) issues.push(`Độ mạnh quảng cáo ${STRENGTH[x.strength]}`);
      if (missing.length) issues.push(`Thiếu: ${missing.join(', ')}`);
      if (bad.length) issues.push(`${bad.length} tài sản bị từ chối / không chạy được`);
      if (cpa && x.cost >= cpa * 2 && x.conversions === 0) issues.push(`Tốn ${money(x.cost)} mà 0 chuyển đổi`);
      return { ...x, assets: undefined, strengthLabel: STRENGTH[x.strength] || x.strength || '–', missing, bad, issues, noVideo: count('YOUTUBE_VIDEO') === 0 };
    });

    // AI Max
    const aiCamps = db.prepare('SELECT * FROM aimax_campaigns').all();
    const aiRows = db.prepare('SELECT * FROM aimax_terms').all();
    const aimax = aiCamps.map((c) => {
      const rows = aiRows.filter((r) => r.campaign_id === c.campaign_id);
      const by = (pred) => { const rs = rows.filter(pred); const cost = sum(rs, 'cost'), conv = sum(rs, 'conversions'); return { terms: rs.length, clicks: sum(rs, 'clicks'), cost, conversions: conv, cpa: conv ? cost / conv : null }; };
      const kw = by((r) => r.source === 'ADVERTISER_PROVIDED_KEYWORD'), ai = by((r) => /^AI_MAX/.test(r.source));
      const all = kw.cost + ai.cost;
      return { id: c.campaign_id, name: c.campaign_name, keyword: kw, ai, broad: by((r) => r.source === 'AI_MAX_BROAD_MATCH'), keywordless: by((r) => r.source === 'AI_MAX_KEYWORDLESS'), aiCostShare: all ? ai.cost / all : 0 };
    });
    const aiCpaAll = (() => { const c = sum(aiRows, 'cost'), v = sum(aiRows, 'conversions'); return v ? c / v : cpa; })();
    const aiWaste = wasteOf(aiRows.filter((r) => /^AI_MAX/.test(r.source)).map((r) => ({ ...r, has_cost: 1, sourceLabel: SOURCE[r.source] || r.source })), aiCpaAll);

    return { sync: m, on: isApi(), hasData: !!(campaigns.length || groups.length || aimax.length), total: { ...tot, cpa }, campaigns, brand: B, brandInfo,
      terms: { count: termRows.length, clicks: termClicks, hasCost: termRows.some((r) => r.has_cost), top: termRows.slice(0, 30), waste: waste.slice(0, 50) },
      groups, aimax, aiWaste: aiWaste.slice(0, 50), networks: NETWORK };
  }

  // Việc cần làm
  function todo() {
    const R = safe(() => report(), null);
    if (!R || !R.hasData) return [];
    const out = [], href = '/campaigns#pmax';
    if (R.terms.waste.length) {
      const c = R.terms.waste.reduce((a, t) => a + (t.cost || 0), 0);
      out.push({ key: 'pmax_terms', level: 'warning', perm: 'optimize.view', n: R.terms.waste.length, title: `PMax: ${R.terms.waste.length} cụm từ tìm kiếm không ra chuyển đổi${c ? ` (tốn ${money(c)})` : ''}`,
        detail: `Ví dụ: "${R.terms.waste.slice(0, 3).map((t) => t.term).join('", "')}". Thêm phủ định cấp chiến dịch PMax để ngừng trả tiền cho các lượt tìm này.`, href, cta: 'Xem cụm từ' });
    }
    if (R.brandInfo && R.brandInfo.clicks >= 10 && R.brandInfo.convShare >= 0.3) out.push({ key: 'pmax_brand', level: 'warning', perm: 'optimize.view',
      title: `PMax đang "ăn" từ khóa thương hiệu: ${pc(R.brandInfo.convShare)} chuyển đổi PMax đến từ người tìm tên bạn`,
      detail: 'Người đã tìm tên công ty thì đằng nào cũng tìm ra bạn — PMax nhận công nên trông hiệu quả hơn thực tế, và có thể đẩy giá click thương hiệu lên. Cách sửa: Google Ads → chiến dịch PMax → Cài đặt → Loại trừ thương hiệu → thêm danh sách thương hiệu của bạn; giữ thương hiệu ở chiến dịch Tìm kiếm riêng.',
      href, cta: 'Xem chi tiết' });
    for (const c of R.campaigns) if (c.cost >= 500_000 && c.viewCostShare >= 0.4 && c.viewConvShare < c.viewCostShare * 0.5) out.push({ key: 'pmax_channel', level: 'warning', perm: 'optimize.view',
      title: `PMax "${c.name}": ${pc(c.viewCostShare)} tiền vào Hiển thị / YouTube / Gmail nhưng chỉ ra ${pc(c.viewConvShare)} chuyển đổi`,
      detail: 'PMax đang mua lượt hiển thị rẻ ít ra khách. Cách sửa: chỉ để form / gọi / Zalo đã lọc click ảo làm chuyển đổi chính (Đo lường → Số chuyển đổi có khớp không), thêm video thật (không có video Google tự làm video kém), loại trừ vị trí ứng dụng / game ở cấp tài khoản, cân nhắc tắt mở rộng URL cuối.',
      href, cta: 'Xem kênh' });
    const weak = R.groups.filter((x) => x.issues.length && x.cost > 0);
    if (weak.length) out.push({ key: 'pmax_assets', level: 'info', perm: 'optimize.view', n: weak.length, title: `${weak.length} nhóm tài sản PMax cần xem lại`,
      detail: `${weak[0].name}: ${weak[0].issues.join('; ')}. Nhóm tài sản đủ tiêu đề, mô tả, ảnh, video thật thì Google phân phối tốt hơn, rẻ hơn.`, href, cta: 'Xem nhóm tài sản' });
    for (const a of R.aimax) if (a.ai.cost >= 300_000 && a.keyword.cpa && (a.ai.cpa == null || a.ai.cpa > a.keyword.cpa * 1.5)) out.push({ key: 'aimax_cpa', level: 'warning', perm: 'optimize.view',
      title: `AI Max "${a.name}": phần AI tự mở rộng ${a.ai.cpa == null ? `tốn ${money(a.ai.cost)} mà chưa ra chuyển đổi` : `có CPA ${money(a.ai.cpa)}, gấp ${Math.round(a.ai.cpa / a.keyword.cpa * 10) / 10} lần từ khóa của bạn`}`,
      detail: `Từ khóa của bạn: CPA ${money(a.keyword.cpa)}. Cách sửa: thêm phủ định cho cụm từ AI Max lãng phí (nút bên cạnh ở mục AI Max), hoặc tắt "khớp cụm từ tìm kiếm" ở nhóm quảng cáo kém, hoặc tắt AI Max cho chiến dịch này.`,
      // Tiền chi thêm so với nếu phần AI có CPA bằng từ khóa của bạn
      loss: Math.round(a.ai.cpa == null ? a.ai.cost : a.ai.cost * (1 - a.keyword.cpa / a.ai.cpa)), lossKind: 'loss', lossNote: 'chi thêm so với CPA từ khóa của bạn (kỳ số liệu AI Max)', href, cta: 'Xem AI Max' });
    if (R.aiWaste.length) out.push({ key: 'aimax_terms', level: 'info', perm: 'optimize.view', n: R.aiWaste.length, title: `AI Max: ${R.aiWaste.length} cụm từ AI tự mở rộng không ra chuyển đổi`,
      detail: `Ví dụ: "${R.aiWaste.slice(0, 3).map((t) => t.term).join('", "')}". Thêm phủ định chính xác để AI Max ngừng chạy các lượt tìm này.`, href, cta: 'Xem cụm từ' });
    return out;
  }

  return { sync, due, report, todo, wasteOf };
}
