// 🔎 SEO mở rộng (menu SEO): giá trị tiền của SEO, nhiều trang tranh cùng từ khóa, trang mất dần lượt truy cập,
// viết lại title / mô tả (AI) + đo CTR trước / sau, gợi ý liên kết nội bộ, kế hoạch nội dung (dàn ý AI + lịch đăng),
// tình trạng index / sitemap, cảnh báo tức thì qua Telegram (trang lỗi / noindex, mất index, rơi khỏi top 10, click tụt bất thường).
// Dữ liệu: gsc_query_daily, gsc_daily, ảnh chụp Search Console 28 ngày (_webDeep, webdeep.js), gsc_index, search_terms_daily, leads × sessions.
// Không gửi thông tin cá nhân của khách cho AI — chỉ từ khóa, địa chỉ trang và nội dung công khai của trang.
import { config } from './config.js';
import { claudeJson, estimateUsd } from './ai.js';
import { safeFetch } from './safefetch.js';
import { seoFacts, nz } from './seo200.js';
import { expectedCtr, nq } from './seokw.js';
import { channelOf } from './channels.js';
import { makeWebDeep } from './webdeep.js';

const DAY = 86400_000;
const vnDate = (ms = Date.now()) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const addDays = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY) + 1;
const safe = (fn, d) => { try { return fn(); } catch { return d; } };
const r1 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10) / 10);
const div = (a, b) => (b ? a / b : null);
const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const money = (v) => `${new Intl.NumberFormat('vi-VN').format(Math.round(v || 0))} ₫`;
const short = (u) => { try { const x = new URL(u); return (x.pathname + x.search) || '/'; } catch { return String(u || ''); } };
// So khớp URL: bỏ #, ?, dấu / cuối, www, http/https
export const normUrl = (u) => { try { const x = new URL(u); return (x.hostname.replace(/^www\./, '') + x.pathname.replace(/\/+$/, '')).toLowerCase(); } catch { return String(u || '').toLowerCase(); } };
const getJ = (db, k) => safe(() => JSON.parse(db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value || 'null'), null);
const setJ = (db, k, v) => db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').run(k, JSON.stringify(v), Date.now());
const LEAD_OK = "l.quality IN ('ok','suspect') AND l.status != 'junk'";
// Khách đến từ công cụ AI (ChatGPT, Gemini, Perplexity, Copilot, Claude…)
export const AI_REF = /(chatgpt\.com|chat\.openai\.com|openai\.com|perplexity\.ai|gemini\.google\.com|bard\.google\.com|copilot\.microsoft\.com|claude\.ai|you\.com|deepseek\.com|meta\.ai|grok\.com|phind\.com)/i;
export function aiSource(s = {}) {
  const t = `${s.referrer || ''} ${s.utm_source || ''}`.toLowerCase();
  const m = AI_REF.exec(t); if (!m) return null;
  const h = m[1];
  return /chatgpt|openai/.test(h) ? 'ChatGPT' : /perplexity/.test(h) ? 'Perplexity' : /gemini|bard/.test(h) ? 'Gemini' : /copilot/.test(h) ? 'Copilot' : /claude/.test(h) ? 'Claude'
    : /deepseek/.test(h) ? 'DeepSeek' : /grok/.test(h) ? 'Grok' : /meta\.ai/.test(h) ? 'Meta AI' : h;
}
// Từ nối tiếng Việt (đã bỏ dấu) không dùng để so khớp chủ đề
const STOP = new Set(['va', 'cho', 'cua', 'la', 'o', 'tai', 'gi', 'nao', 'co', 'khong', 'the', 'nhu', 'mot', 'nhung', 'cac', 'voi', 'den', 'tu', 'trong', 've', 'de', 'thi', 'bao', 'nhieu', 'o', 'nhat', 'tot', 'hay', 'the', 'nay', 'kia', 'and', 'the', 'for', 'of']);
export const tokens = (q) => nz(q).split(' ').filter((w) => w.length > 1 && !STOP.has(w));

const AI_SYS = `Bạn là chuyên gia SEO Google cho website doanh nghiệp Việt Nam. Viết tiếng Việt tự nhiên, có dấu, sẵn để copy dùng ngay.
Không bịa số liệu, giải thưởng, cam kết hay giá không có trong dữ liệu. Không nhồi từ khóa. Không viết hoa toàn bộ, không dùng quá 1 ký tự đặc biệt.`;
const REWRITE_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['titles', 'descriptions'],
  properties: {
    titles: { type: 'array', description: '3 tiêu đề (title) đề xuất, mỗi cái 45–60 ký tự, chứa từ khóa chính tự nhiên, nêu lợi ích rõ', items: { type: 'object', additionalProperties: false, required: ['text', 'why'], properties: { text: { type: 'string' }, why: { type: 'string', description: 'Vì sao hấp dẫn hơn, 1 câu' } } } },
    descriptions: { type: 'array', description: '3 mô tả (meta description), mỗi cái 120–155 ký tự, có lời kêu gọi hành động', items: { type: 'object', additionalProperties: false, required: ['text', 'why'], properties: { text: { type: 'string' }, why: { type: 'string' } } } },
  },
};
const BRIEF_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['title', 'meta_title', 'meta_description', 'slug', 'intent', 'words', 'h1', 'outline', 'faq', 'internal_links', 'cta'],
  properties: {
    title: { type: 'string', description: 'Tên bài viết' },
    meta_title: { type: 'string', description: 'Title SEO 45–60 ký tự' },
    meta_description: { type: 'string', description: 'Mô tả 120–155 ký tự' },
    slug: { type: 'string', description: 'Đường dẫn không dấu, nối bằng gạch ngang' },
    intent: { type: 'string', description: 'Người tìm muốn gì (thông tin / so sánh / mua / tìm địa chỉ), 1 câu' },
    words: { type: 'integer', description: 'Độ dài nên viết (số chữ)' },
    h1: { type: 'string' },
    outline: { type: 'array', description: '5–9 mục H2', items: { type: 'object', additionalProperties: false, required: ['h2', 'points'], properties: { h2: { type: 'string' }, points: { type: 'array', items: { type: 'string' }, description: '2–4 ý cần viết trong mục' } } } },
    faq: { type: 'array', description: '3–6 câu hỏi khách hay hỏi kèm gợi ý trả lời ngắn', items: { type: 'object', additionalProperties: false, required: ['q', 'a'], properties: { q: { type: 'string' }, a: { type: 'string' } } } },
    internal_links: { type: 'array', description: 'Chọn trong danh sách trang có sẵn: trang nên đặt link tới, kèm chữ gắn link', items: { type: 'object', additionalProperties: false, required: ['url', 'anchor'], properties: { url: { type: 'string' }, anchor: { type: 'string' } } } },
    cta: { type: 'string', description: 'Lời kêu gọi hành động cuối bài' },
  },
};

const cap = (s) => { const t = String(s || '').trim(); return t ? t[0].toUpperCase() + t.slice(1) : t; };
const clip = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); if (t.length <= n) return t; const c = t.slice(0, n - 1); return c.slice(0, Math.max(c.lastIndexOf(' '), n - 12)).replace(/[\s,;:–-]+$/, '') + '…'; };

export function makeSeoPlus({ db, settings, seokw = null, insights = null, fetchImpl = (...a) => fetch(...a), aiFetch = null, send = null, dashUrl = () => '', now: nowFn = () => Date.now() }) {
  const apiKey = () => config.ai?.apiKey || '';
  const snap = () => getJ(db, '_webDeep');
  const hasGsc = () => !!safe(() => db.prepare('SELECT 1 FROM gsc_query_daily LIMIT 1').get(), null);
  const siteUrl = () => String(settings.get('gscSiteUrl') || config.gscSiteUrl || '');
  const siteHost = () => { const s = siteUrl(); if (s.startsWith('sc-domain:')) return s.slice(10); try { return new URL(s).hostname.replace(/^www\./, ''); } catch { return ''; } };
  const brandName = () => String(settings.get('seo.brandName') || '').trim() || cap(siteHost().split('.')[0] || '');
  // Từ khóa thương hiệu: Sếp tự khai (seo.brand, cách nhau dấu phẩy) hoặc lấy từ tên miền
  const brandTokens = () => {
    const own = String(settings.get('seo.brand') || '').split(',').map((x) => nz(x).replace(/ /g, '')).filter((x) => x.length >= 3);
    const d = nz(siteHost().split('.')[0] || '').replace(/ /g, '');
    return own.length ? own : d.length >= 3 ? [d] : [];
  };
  const isBrand = (q, B = brandTokens()) => { const t = nz(q).replace(/ /g, ''); return B.some((b) => t.includes(b)); };
  const R2 = (R) => ({ from: addDays(R.from, -R.days), to: addDays(R.from, -1), days: R.days, since: R.since - R.days * DAY, until: R.since - 1 });

  // ---------- 1. Giá trị tiền của SEO ----------
  // CPC từng cụm từ: cụm từ tìm kiếm quảng cáo 90 ngày gần nhất; không có thì CPC trung bình quảng cáo Tìm kiếm; Sếp có thể tự nhập
  function cpcInfo(now = nowFn()) {
    const from = vnDate(now - 90 * DAY), map = new Map();
    for (const r of safe(() => db.prepare('SELECT lower(term) t, SUM(cost) c, SUM(clicks) k FROM search_terms_daily WHERE date >= ? GROUP BY lower(term) HAVING SUM(clicks) > 0').all(from), [])) map.set(nq(r.t), { cost: r.c, clicks: r.k });
    if (!map.size) for (const r of safe(() => db.prepare('SELECT lower(term) t, SUM(cost) c, SUM(clicks) k FROM search_terms GROUP BY lower(term) HAVING SUM(clicks) > 0').all(), [])) map.set(nq(r.t), { cost: r.c, clicks: r.k });
    const manual = Number(String(settings.get('seo.cpc') || '').replace(/[^\d]/g, '')) || 0;
    let a = safe(() => db.prepare("SELECT SUM(cost) c, SUM(clicks) k FROM ads_daily WHERE date >= ? AND (channel = 'SEARCH' OR channel LIKE 'SEARCH%')").get(from), null);
    if (!a?.k) a = safe(() => db.prepare('SELECT SUM(cost) c, SUM(clicks) k FROM ads_daily WHERE date >= ?').get(from), null);
    const avg = manual || (a?.k ? a.c / a.k : 0);
    return { map, avg, source: manual ? 'manual' : a?.k ? 'ads' : 'none' };
  }
  function valueOf(R, C = cpcInfo()) {
    const B = brandTokens();
    const rows = safe(() => db.prepare('SELECT lower(query) q, SUM(clicks) c, SUM(impressions) i FROM gsc_query_daily WHERE date BETWEEN ? AND ? GROUP BY lower(query)').all(R.from, R.to), []);
    const total = safe(() => db.prepare('SELECT SUM(clicks) c FROM gsc_daily WHERE date BETWEEN ? AND ?').get(R.from, R.to)?.c, 0) || 0;
    let clicks = 0, brandClicks = 0, valueBrand = 0, valueNonBrand = 0, exactClicks = 0;
    const top = [];
    for (const r of rows) {
      if (!r.c) continue;
      const q = nq(r.q), brand = isBrand(q, B), m = C.map.get(q), cpc = m ? m.cost / m.clicks : C.avg, v = r.c * cpc;
      clicks += r.c;
      if (brand) { brandClicks += r.c; valueBrand += v; } else { valueNonBrand += v; if (m) exactClicks += r.c; }
      top.push({ query: q, clicks: r.c, impr: r.i, cpc: Math.round(cpc), value: Math.round(v), brand, exact: !!m });
    }
    // Click Google ẩn từ khóa (từ khóa hiếm / riêng tư): tính theo CPC trung bình
    const hidden = Math.max(0, total - clicks), valueHidden = hidden * C.avg;
    const nonBrandClicks = clicks - brandClicks;
    return { clicks: Math.max(total, clicks), queryClicks: clicks, brandClicks, nonBrandClicks, hiddenClicks: hidden, value: Math.round(valueNonBrand + valueHidden), valueBrand: Math.round(valueBrand),
      valueHidden: Math.round(valueHidden), exactShare: div(exactClicks, nonBrandClicks), top: top.filter((x) => !x.brand).sort((a, b) => b.value - a.value).slice(0, 20) };
  }
  function leadRows(R) {
    return safe(() => db.prepare(`SELECT l.status, l.value, l.page_url, s.gclid, s.gbraid, s.wbraid, s.utm_source, s.utm_medium, s.referrer, s.landing_url
      FROM leads l LEFT JOIN sessions s ON s.id = l.session_id WHERE l.created_at BETWEEN ? AND ? AND ${LEAD_OK}`).all(R.since, R.until), []);
  }
  function organicLeads(R) {
    const L = leadRows(R), org = L.filter((l) => channelOf(l) === 'google_org');
    const byPage = new Map();
    for (const l of org) { const p = short(l.landing_url || l.page_url || ''); const x = byPage.get(p) || { page: p, leads: 0, won: 0 }; x.leads++; if (l.status === 'won') x.won++; byPage.set(p, x); }
    return { leads: org.length, won: org.filter((l) => l.status === 'won').length, revenue: org.filter((l) => l.status === 'won').reduce((s, l) => s + (l.value || 0), 0), all: L.length,
      pages: [...byPage.values()].sort((a, b) => b.leads - a.leads).slice(0, 10) };
  }
  // Khách đến từ ChatGPT / Gemini / Perplexity…: lượt truy cập + khách liên hệ (dữ liệu mã theo dõi) + GA4 (28 ngày)
  function aiTraffic(R) {
    const by = new Map(), row = (k) => { if (!by.has(k)) by.set(k, { source: k, sessions: 0, leads: 0, ga4Sessions: 0, ga4KeyEvents: 0 }); return by.get(k); };
    for (const s of safe(() => db.prepare(`SELECT referrer, utm_source FROM sessions WHERE started_at BETWEEN ? AND ? AND (referrer IS NOT NULL OR utm_source IS NOT NULL)`).all(R.since, R.until), [])) {
      const k = aiSource(s); if (k) row(k).sessions++;
    }
    for (const l of leadRows(R)) { const k = aiSource(l); if (k) row(k).leads++; }
    const S = snap();
    for (const x of S?.ga4?.sources || []) { const k = aiSource({ referrer: x.sessionSource }); if (k) { row(k).ga4Sessions += x.sessions || 0; row(k).ga4KeyEvents += x.keyEvents || 0; } }
    const items = [...by.values()].sort((a, b) => (b.sessions + b.ga4Sessions) - (a.sessions + a.ga4Sessions));
    return { items, sessions: items.reduce((s, x) => s + x.sessions, 0), leads: items.reduce((s, x) => s + x.leads, 0), ga4Sessions: items.reduce((s, x) => s + x.ga4Sessions, 0) };
  }
  function overview(R) {
    const C = cpcInfo(), P = R2(R), v = valueOf(R, C), pv = valueOf(P, C), month = 30 / R.days;
    const ga = safe(() => db.prepare("SELECT SUM(sessions) s, SUM(conversions) c, SUM(revenue) r FROM ga4_daily WHERE date BETWEEN ? AND ? AND channel = 'Organic Search'").get(R.from, R.to), null);
    const gaP = safe(() => db.prepare("SELECT SUM(sessions) s, SUM(conversions) c FROM ga4_daily WHERE date BETWEEN ? AND ? AND channel = 'Organic Search'").get(P.from, P.to), null);
    const daily = safe(() => db.prepare('SELECT date, clicks, impressions, position FROM gsc_daily WHERE date BETWEEN ? AND ? ORDER BY date').all(R.from, R.to), []);
    const S = snap(), idx = safe(() => makeWebDeep(db).index(), null);
    const todo = {
      cannibal: cannibal().items.length, decay: decay().items.length, rewrite: rewriteCandidates().length,
      index: idx ? idx.items.filter((x) => !x.error && x.verdict && x.verdict !== 'PASS').length : 0,
      links: linkSuggestions().items.filter((x) => x.sources.some((s) => s.has !== true)).length,
      ideas: safe(() => db.prepare("SELECT COUNT(*) n FROM seo_briefs WHERE status IN ('idea','planned')").get().n, 0),
    };
    const notes = [];
    if (C.source === 'none') notes.push({ level: 'info', text: 'Chưa có số liệu giá click (CPC) từ Google Ads → nhập "giá click trung bình" của ngành để ước tính SEO tiết kiệm bao nhiêu tiền quảng cáo.' });
    if (v.value && pv.value && v.value < pv.value * 0.8) notes.push({ level: 'warn', text: `Giá trị SEO giảm ${Math.round((1 - v.value / pv.value) * 100)}% so với kỳ trước (${money(pv.value)} → ${money(v.value)}). Xem tab Trang & nội dung › Trang đang mất lượt truy cập.` });
    if (todo.index) notes.push({ level: 'bad', text: `${todo.index} trang chưa được Google index — xem tab Kỹ thuật & index.` });
    if (todo.cannibal) notes.push({ level: 'warn', text: `${todo.cannibal} từ khóa có từ 2 trang trở lên tranh nhau — xem tab Từ khóa › Nhiều trang tranh cùng từ khóa.` });
    return {
      ready: { gsc: hasGsc(), ads: C.source === 'ads', snapshot: !!S?.gsc },
      value: { ...v, monthly: Math.round(v.value * month), prev: { value: pv.value, clicks: pv.clicks, nonBrandClicks: pv.nonBrandClicks }, avgCpc: Math.round(C.avg), cpcSource: C.source,
        brandTokens: brandTokens(), brandName: brandName(), manualCpc: Number(settings.get('seo.cpc') || 0) || null },
      leads: { ...organicLeads(R), prev: organicLeads(P) },
      ga4: ga?.s ? { sessions: ga.s, conversions: ga.c, revenue: ga.r, prevSessions: gaP?.s || 0, prevConversions: gaP?.c || 0 } : null,
      ai: aiTraffic(R), daily, todo, notes, alerts: alertsList(8),
    };
  }

  // ---------- 2. Nhiều trang tranh cùng từ khóa ----------
  const thin = (u) => /\/(tag|tags|the|category|danh-muc|chuyen-muc|author|tac-gia|page)\/|[?&](s|page|p)=/i.test(u);
  function cannibal() {
    const S = snap();
    let list = S?.gsc?.cannibal;
    if (!list && S?.gsc?.pages) { // ảnh chụp cũ: dựng lại từ 10 từ khóa / trang
      const m = new Map();
      for (const p of S.gsc.pages) for (const q of p.queries || []) { const k = nq(q.query); const x = m.get(k) || []; x.push({ page: p.page, ...q }); m.set(k, x); }
      list = [];
      for (const [q, rows] of m) {
        const impr = rows.reduce((s, r) => s + r.impressions, 0), clicks = rows.reduce((s, r) => s + r.clicks, 0);
        const big = rows.filter((r) => r.impressions >= Math.max(10, impr * 0.1)).sort((a, b) => b.impressions - a.impressions);
        if (impr >= 30 && big.length >= 2) list.push({ query: q, impressions: impr, clicks, pages: big.slice(0, 5).map((r) => ({ page: r.page, clicks: r.clicks, impressions: r.impressions, position: r.position, share: r.impressions / impr, clickShare: clicks ? r.clicks / clicks : null })) });
      }
      list.sort((a, b) => b.impressions - a.impressions);
    }
    const done = new Set(safe(() => db.prepare("SELECT key FROM insight_state WHERE key LIKE 'cannibal|%' AND status IN ('done','skip')").all(), []).map((r) => r.key.slice(9)));
    const B = brandTokens();
    const items = (list || []).filter((x) => !done.has(x.query) && !(isBrand(x.query, B) && x.pages.some((p) => /^\/?$/.test(short(p.page))))).map((x) => {
      const main = [...x.pages].sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)[0], others = x.pages.filter((p) => p !== main);
      const pos = x.pages.map((p) => p.position).filter(Boolean), spread = pos.length ? Math.max(...pos) - Math.min(...pos) : 0;
      let fix, how;
      if (others.some((p) => thin(p.page))) { fix = 'noindex'; how = `Trang danh mục / thẻ đang tranh chỗ với bài chính: đặt "noindex" cho trang thẻ / danh mục (hoặc canonical về ${short(main.page)}).`; }
      else if ((main.clickShare ?? 0) >= 0.8 || (main.share >= 0.7)) { fix = 'focus'; how = `Giữ ${short(main.page)} làm trang chính cho "${x.query}". Trang còn lại: bỏ cụm từ này khỏi title / H1, đổi sang chủ đề khác và đặt 1 link trỏ về trang chính với chữ "${x.query}".`; }
      else { fix = 'merge'; how = `Các trang ngang nhau, Google không biết chọn trang nào: gộp nội dung vào ${short(main.page)} rồi chuyển hướng 301 trang còn lại về đó (hoặc đặt canonical).`; }
      return { ...x, main: main.page, others: others.map((p) => p.page), spread: r1(spread), fix, how };
    });
    return { at: S?.at || null, from: S?.from, to: S?.to, items, total: (list || []).length };
  }

  // ---------- 3. Trang đang mất dần lượt truy cập ----------
  function decay() {
    const S = snap(), G = S?.gsc;
    if (!G?.pages) return { at: null, items: [], refresh: [] };
    const cur = new Map(G.pages.map((p) => [p.page, p])), prev = new Map((G.pagesPrev || []).map((p) => [p.page, p])), old = new Map((G.pagesOld || []).map((p) => [p.page, p]));
    const lastmod = new Map((G.sitemapUrls || []).map(([u, m]) => [normUrl(u), m]));
    const idx = new Map(safe(() => db.prepare('SELECT url, verdict, coverage, error FROM gsc_index').all(), []).map((r) => [normUrl(r.url), r]));
    const now = nowFn(), items = [];
    for (const page of new Set([...cur.keys(), ...prev.keys(), ...old.keys()])) {
      const c = cur.get(page) || { clicks: 0, impressions: 0, position: null, queries: [] }, p = prev.get(page), o = old.get(page);
      const base = [p && { ...p, when: 'prev' }, o && { ...o, when: 'old' }].filter(Boolean).sort((a, b) => b.clicks - a.clicks)[0];
      if (!base || base.clicks < 10) continue;
      const lost = base.clicks - c.clicks;
      if (lost < Math.max(8, base.clicks * 0.3)) continue;
      const ix = idx.get(normUrl(page)), lm = lastmod.get(normUrl(page)), lmAge = lm && Date.parse(lm) ? Math.round((now - Date.parse(lm)) / DAY) : null;
      const dPos = c.position != null && base.position != null ? c.position - base.position : null, imprRatio = div(c.impressions, base.impressions);
      let reason, how;
      if (ix && !ix.error && ix.verdict && ix.verdict !== 'PASS') { reason = 'index'; how = `Google báo trang chưa được index (${ix.coverage || ix.verdict}). Sửa lỗi rồi bấm "Yêu cầu lập chỉ mục" trong Search Console.`; }
      else if (!c.impressions) { reason = 'gone'; how = 'Trang biến mất khỏi Google: kiểm tra trang còn mở được không (lỗi 404 / chuyển hướng / gắn noindex / đổi đường dẫn).'; }
      else if (dPos != null && dPos >= 2) { reason = 'rank'; how = `Tụt từ vị trí ${r1(base.position)} xuống ${r1(c.position)}: cập nhật nội dung (số liệu, năm, ví dụ mới), bổ sung phần đối thủ có mà mình thiếu, thêm link nội bộ trỏ về.`; }
      else if (imprRatio != null && imprRatio < 0.7) { reason = 'demand'; how = 'Thứ hạng giữ nguyên nhưng ít người tìm hơn (mùa vụ / nhu cầu giảm). Xem lại cùng kỳ năm trước; mở rộng bài sang từ khóa liên quan đang có người tìm.'; }
      else { reason = 'ctr'; how = 'Thứ hạng & lượt hiển thị giữ nguyên nhưng ít người bấm hơn (đối thủ có tiêu đề hấp dẫn hơn, Google hiện thêm hộp AI / quảng cáo). Viết lại title & mô tả.'; }
      items.push({ page, clicks: c.clicks, impressions: c.impressions, position: r1(c.position), base: { when: base.when, clicks: base.clicks, impressions: base.impressions, position: r1(base.position) },
        lost, lostPct: lost / base.clicks, reason, how, lastmod: lm || null, lastmodDays: lmAge, queries: (c.queries || []).slice(0, 5), index: ix ? (ix.error ? 'Không kiểm được' : ix.verdict) : null });
    }
    items.sort((a, b) => b.lost - a.lost);
    // Bài lâu chưa cập nhật (theo sitemap) mà vẫn có nhiều người thấy → nên làm mới trước khi tụt
    const inDecay = new Set(items.map((x) => x.page));
    const refresh = G.pages.filter((p) => !inDecay.has(p.page) && p.impressions >= 100).map((p) => { const lm = lastmod.get(normUrl(p.page)); return { page: p.page, clicks: p.clicks, impressions: p.impressions, position: r1(p.position), lastmod: lm, days: lm && Date.parse(lm) ? Math.round((now - Date.parse(lm)) / DAY) : null }; })
      .filter((p) => p.days != null && p.days >= 365).sort((a, b) => b.impressions - a.impressions).slice(0, 20);
    return { at: S.at, from: S.from, to: S.to, prevRange: S.from && S.to ? { from: addDays(S.from, -daysBetween(S.from, S.to)), to: addDays(S.from, -1) } : null, oldRange: G.oldRange || null,
      items: items.slice(0, 50), refresh, sitemap: !!G.sitemapUrls?.length };
  }

  // ---------- 4. Viết lại title / mô tả + đo CTR trước / sau ----------
  function rewriteCandidates() {
    const S = snap(); if (!S?.gsc?.pages) return [];
    const days = S.from && S.to ? daysBetween(S.from, S.to) : 28;
    const recent = new Set(safe(() => db.prepare("SELECT url FROM seo_rewrites WHERE status != 'dropped' AND created_at > ?").all(nowFn() - 60 * DAY), []).map((r) => normUrl(r.url)));
    return S.gsc.pages.filter((p) => p.position && p.position <= 10 && p.impressions >= 100 * days / 28 && p.ctr != null && p.ctr < expectedCtr(p.position) * 0.6 && !recent.has(normUrl(p.page)))
      .map((p) => { const exp = expectedCtr(p.position); return { page: p.page, clicks: p.clicks, impressions: p.impressions, ctr: p.ctr, position: r1(p.position), expected: exp, query: p.queries?.[0]?.query || '',
        gain: Math.round(p.impressions * Math.max(0, exp * 0.8 - p.ctr) * 30 / days) }; })
      .filter((x) => x.gain >= 2).sort((a, b) => b.gain - a.gain).slice(0, 30);
  }
  const parseRow = (r) => {
    const sug = safe(() => JSON.parse(r.suggestions || '{}'), {});
    const res = r.after_ctr != null && r.base_ctr != null ? { ctr: r.after_ctr - r.base_ctr, clicksPerDay: r.after_clicks - r.base_clicks, pos: r.after_pos != null && r.base_pos != null ? r1(r.base_pos - r.after_pos) : null } : null;
    return { ...r, suggestions: sug, result: res };
  };
  function rewriteList() { return safe(() => db.prepare("SELECT * FROM seo_rewrites WHERE status != 'dropped' ORDER BY id DESC LIMIT 60").all(), []).map(parseRow); }
  async function getPage(url) {
    const r = await safeFetch(url, { signal: AbortSignal.timeout(20_000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; AdsGuardSEO/1.0)', accept: 'text/html,*/*;q=0.5' } }, fetchImpl);
    const headers = {}; r.headers?.forEach?.((v, k) => { headers[k.toLowerCase()] = v; });
    let body = '';
    if (r.status === 200) body = (await r.text()).slice(0, 3_000_000);
    else { try { await r.body?.cancel(); } catch { /* bỏ qua */ } }
    return { status: r.status, headers, body };
  }
  function templateRewrite(query, facts) {
    const Q = cap(query || facts.h1?.[0] || facts.title || ''), b = brandName(), y = new Date(nowFn() + 7 * 3600_000).getUTCFullYear();
    return {
      titles: [
        { text: clip(`${Q} – Báo giá ${y}, tư vấn miễn phí${b ? ' | ' + b : ''}`, 60), why: 'Có năm + lợi ích (báo giá, miễn phí) → nổi bật giữa kết quả tìm kiếm' },
        { text: clip(`${Q}: kinh nghiệm chọn đúng & bảng giá${b ? ' | ' + b : ''}`, 60), why: 'Trả lời đúng điều người tìm muốn biết trước khi mua' },
        { text: clip(`${Q} uy tín, giá rõ ràng${b ? ' – ' + b : ''}`, 60), why: 'Nhấn vào niềm tin và minh bạch giá' },
      ],
      descriptions: [
        { text: clip(`${Q} giá rõ ràng, tư vấn tận tình. Xem bảng giá ${y}, quy trình và kinh nghiệm lựa chọn. Liên hệ ${b || 'ngay'} để được báo giá miễn phí.`, 155), why: 'Có lợi ích + lời kêu gọi hành động' },
        { text: clip(`Bạn đang tìm ${String(query || Q).toLowerCase()}? Tổng hợp những điều cần biết, chi phí tham khảo ${y} và cách chọn đơn vị phù hợp. Gọi ${b || 'chúng tôi'} để được tư vấn.`, 155), why: 'Mở đầu bằng câu hỏi đúng nhu cầu' },
        { text: clip(`${Q}: giải pháp trọn gói, hỗ trợ nhanh, cam kết rõ ràng trong hợp đồng. Nhận tư vấn và báo giá miễn phí trong hôm nay.`, 155), why: 'Ngắn, rõ, thúc giục hành động' },
      ],
    };
  }
  async function suggestRewrite(url, by = '') {
    if (!/^https?:\/\//i.test(String(url || ''))) throw new Error('Địa chỉ trang không hợp lệ');
    const S = snap(), page = (S?.gsc?.pages || []).find((p) => normUrl(p.page) === normUrl(url));
    const r = await getPage(url);
    if (r.status !== 200) throw new Error(`Không mở được trang (mã ${r.status})`);
    const f = seoFacts(r.body, url, r.headers);
    const queries = (page?.queries || []).slice(0, 8);
    const query = queries[0]?.query || '';
    let out, ai = 0, inT = 0, outT = 0;
    if (apiKey()) {
      const user = JSON.stringify({ url, brand: brandName(), current: { title: f.title, description: f.description, h1: f.h1?.[0] || '' },
        search_console: { position: r1(page?.position), ctr_pct: page?.ctr != null ? r1(page.ctr * 100) : null, impressions_28d: page?.impressions ?? null, expected_ctr_pct: page?.position ? r1(expectedCtr(page.position) * 100) : null,
          queries: queries.map((q) => ({ query: q.query, impressions: q.impressions, position: r1(q.position) })) },
        page_text_start: String(f.text || '').slice(0, 1500) });
      const res = await claudeJson({ key: apiKey(), ...(aiFetch ? { fetchImpl: aiFetch } : {}), system: AI_SYS, schema: REWRITE_SCHEMA, maxTokens: 3000,
        user: `Trang này đã ở trang 1 Google nhưng tỉ lệ bấm (CTR) thấp hơn mức thường gặp ở vị trí đó. Viết lại title và mô tả để nhiều người bấm hơn, giữ đúng nội dung trang.\n${user}` });
      out = res.out; ai = 1; inT = res.usage?.input_tokens || 0; outT = res.usage?.output_tokens || 0;
    } else out = templateRewrite(query, f);
    const base = page ? { clicks: page.clicks / daysBetween(S.from, S.to), impr: page.impressions / daysBetween(S.from, S.to), ctr: page.ctr, pos: page.position } : {};
    const info = db.prepare(`INSERT INTO seo_rewrites (url, query, created_at, cur_title, cur_desc, suggestions, ai, status, by_name, base_clicks, base_impr, base_ctr, base_pos, input_tokens, output_tokens)
      VALUES (?,?,?,?,?,?,?,'draft',?,?,?,?,?,?,?)`).run(url, query, nowFn(), f.title || '', f.description || '', JSON.stringify(out), ai, String(by || '').slice(0, 60), base.clicks ?? null, base.impr ?? null, base.ctr ?? null, base.pos ?? null, inT, outT);
    const row = parseRow(db.prepare('SELECT * FROM seo_rewrites WHERE id = ?').get(info.lastInsertRowid));
    return { ...row, usd: ai ? estimateUsd(inT, outT) : 0 };
  }
  // Đã sửa title / mô tả trên website → ghi mốc để đo trước / sau (Search Console chậm 2–3 ngày → đo từ ngày thứ 3)
  function applyRewrite(id, { title = '', desc = '' } = {}, by = '') {
    const r = db.prepare('SELECT * FROM seo_rewrites WHERE id = ?').get(Number(id));
    if (!r) throw new Error('Không tìm thấy');
    const S = snap(), page = (S?.gsc?.pages || []).find((p) => normUrl(p.page) === normUrl(r.url)), d = S?.from && S?.to ? daysBetween(S.from, S.to) : 28;
    db.prepare(`UPDATE seo_rewrites SET status = 'applied', applied_at = ?, new_title = ?, new_desc = ?, by_name = ?, base_clicks = ?, base_impr = ?, base_ctr = ?, base_pos = ?,
      after_from = NULL, after_to = NULL, after_clicks = NULL, after_impr = NULL, after_ctr = NULL, after_pos = NULL, measured_at = NULL WHERE id = ?`)
      .run(nowFn(), String(title).slice(0, 200), String(desc).slice(0, 400), String(by || r.by_name || '').slice(0, 60),
        page ? page.clicks / d : r.base_clicks, page ? page.impressions / d : r.base_impr, page ? page.ctr : r.base_ctr, page ? page.position : r.base_pos, r.id);
    return parseRow(db.prepare('SELECT * FROM seo_rewrites WHERE id = ?').get(r.id));
  }
  function dropRewrite(id) { db.prepare("UPDATE seo_rewrites SET status = 'dropped' WHERE id = ?").run(Number(id)); return { ok: true }; }

  // ---------- 5. Gợi ý liên kết nội bộ ----------
  function linkSuggestions() {
    const S = snap(), pages = S?.gsc?.pages || [];
    const checks = getJ(db, '_seoLinkCheck') || {};
    const qtok = pages.map((p) => ({ p, toks: new Set((p.queries || []).flatMap((q) => tokens(q.query))) }));
    const targets = pages.filter((p) => p.position >= 4 && p.position <= 15 && p.impressions >= 80 && p.queries?.length).sort((a, b) => b.impressions - a.impressions).slice(0, 15);
    const items = targets.map((t) => {
      const main = t.queries[0].query, tk = tokens(main);
      if (!tk.length) return null;
      const sources = qtok.filter((x) => normUrl(x.p.page) !== normUrl(t.page)).map((x) => ({ page: x.p.page, clicks: x.p.clicks, impressions: x.p.impressions, score: tk.filter((w) => x.toks.has(w)).length / tk.length }))
        .filter((x) => x.score >= 0.5).sort((a, b) => b.score * Math.log2(2 + b.clicks) - a.score * Math.log2(2 + a.clicks)).slice(0, 4)
        .map((x) => { const c = checks[`${normUrl(x.page)}>${normUrl(t.page)}`]; return { ...x, score: Math.round(x.score * 100) / 100, has: c ? c.has : null, checkedAt: c?.at || null, err: c?.err || null }; });
      return { target: t.page, query: main, position: r1(t.position), impressions: t.impressions, clicks: t.clicks, anchor: main, sources };
    }).filter((x) => x && x.sources.length);
    return { at: S?.at || null, items };
  }
  async function checkLinks(target) {
    const L = linkSuggestions().items.find((x) => normUrl(x.target) === normUrl(target));
    if (!L) throw new Error('Không có gợi ý cho trang này');
    const checks = getJ(db, '_seoLinkCheck') || {}, tn = normUrl(L.target);
    for (const s of L.sources) {
      const k = `${normUrl(s.page)}>${tn}`;
      try {
        const r = await getPage(s.page);
        if (r.status !== 200) { checks[k] = { at: nowFn(), has: null, err: `Mã ${r.status}` }; continue; }
        const f = seoFacts(r.body, s.page, r.headers);
        checks[k] = { at: nowFn(), has: (f.internal || []).some((l) => normUrl(l.href) === tn) };
      } catch (e) { checks[k] = { at: nowFn(), has: null, err: e.message.slice(0, 120) }; }
    }
    // Giữ tối đa 500 kết quả gần nhất
    const keep = Object.entries(checks).sort((a, b) => (b[1].at || 0) - (a[1].at || 0)).slice(0, 500);
    setJ(db, '_seoLinkCheck', Object.fromEntries(keep));
    return linkSuggestions().items.find((x) => normUrl(x.target) === tn);
  }

  // ---------- 6. Kế hoạch nội dung ----------
  function contentIdeas(R) {
    const have = new Set(safe(() => db.prepare('SELECT query FROM seo_briefs').all(), []).map((r) => nq(r.query)));
    const out = [], add = (x) => { const q = nq(x.query); if (!q || have.has(q) || out.some((o) => o.query === q)) return; out.push({ ...x, query: q }); };
    const month = 30 / R.days;
    for (const x of safe(() => insights?.seoIdeas(R).items, []) || []) add({ query: x.query, source: 'ads', score: (x.costMonthly || 0) / 1000 + x.conv * 50, reason: `Quảng cáo ra ${Math.round(x.conv * 10) / 10} chuyển đổi, tốn ≈ ${money(x.costMonthly)}/tháng; ${x.pos ? `tự nhiên đang ở vị trí ${x.pos}` : 'chưa có thứ hạng tự nhiên'}` });
    if (seokw && hasGsc()) {
      const O = safe(() => seokw.opportunities(R), null);
      for (const x of O?.fresh || []) add({ query: x.query, source: 'fresh', score: x.impr * month / 10, reason: `Từ khóa mới có ${x.impr} lượt hiển thị, vị trí ${x.pos} — chưa có bài nhắm đúng` });
      for (const x of (O?.near || []).filter((k) => k.pos > 10)) add({ query: x.query, source: 'page2', score: x.gain, reason: `Đang ở trang 2 (vị trí ${x.pos}), ${x.impr} lượt hiển thị — viết bài riêng / mở rộng để lên trang 1 (+≈ ${x.gain} click/tháng)` });
    }
    return out.sort((a, b) => b.score - a.score).slice(0, 40);
  }
  const parseBrief = (r) => ({ ...r, brief: safe(() => JSON.parse(r.brief || 'null'), null) });
  function briefList() {
    const S = snap(), pages = new Map((S?.gsc?.pages || []).map((p) => [normUrl(p.page), p]));
    return safe(() => db.prepare("SELECT * FROM seo_briefs WHERE status != 'dropped' ORDER BY CASE WHEN week IS NULL THEN 1 ELSE 0 END, week, id").all(), []).map((r) => {
      const b = parseBrief(r), p = r.url ? pages.get(normUrl(r.url)) : null;
      return { ...b, perf: p ? { clicks: p.clicks, impressions: p.impressions, position: r1(p.position) } : null };
    });
  }
  function addIdea({ query, source = 'manual', reason = '' } = {}, by = '') {
    const q = nq(query).slice(0, 150);
    if (!q) throw new Error('Nhập chủ đề / từ khóa');
    if (safe(() => db.prepare("SELECT COUNT(*) n FROM seo_briefs WHERE status != 'dropped'").get().n, 0) >= 300) throw new Error('Kế hoạch đã có 300 bài — dọn bớt bài cũ');
    db.prepare(`INSERT INTO seo_briefs (query, source, reason, status, created_at, updated_at, by_name) VALUES (?,?,?,'idea',?,?,?)
      ON CONFLICT(query) DO UPDATE SET status = CASE WHEN status = 'dropped' THEN 'idea' ELSE status END, updated_at = excluded.updated_at`)
      .run(q, String(source).slice(0, 20), String(reason).slice(0, 400), nowFn(), nowFn(), String(by || '').slice(0, 60));
    return briefList();
  }
  const STATUSES = ['idea', 'planned', 'writing', 'published', 'dropped'];
  function updateBrief(id, b = {}) {
    const r = db.prepare('SELECT * FROM seo_briefs WHERE id = ?').get(Number(id)); if (!r) throw new Error('Không tìm thấy');
    const status = STATUSES.includes(b.status) ? b.status : r.status;
    const week = b.week === '' || b.week === null ? null : /^\d{4}-\d{2}-\d{2}$/.test(String(b.week || '')) ? mondayOf(b.week) : r.week;
    const url = b.url !== undefined ? String(b.url || '').trim().slice(0, 500) || null : r.url;
    if (url && !/^https?:\/\//i.test(url)) throw new Error('Địa chỉ bài viết phải bắt đầu bằng https://');
    db.prepare('UPDATE seo_briefs SET status = ?, week = ?, url = ?, task_id = COALESCE(?, task_id), updated_at = ? WHERE id = ?').run(status, week, url, b.task_id ?? null, nowFn(), r.id);
    return briefList();
  }
  function mondayOf(ymd) { const d = new Date(Date.parse(ymd + 'T00:00:00Z')); const w = (d.getUTCDay() + 6) % 7; return addDays(ymd, -w); }
  // Xếp lịch: bài chưa có tuần → lần lượt vào các tuần tới (mỗi tuần tối đa perWeek bài)
  function schedule(perWeek = 2) {
    const n = Math.min(10, Math.max(1, Number(perWeek) || 2));
    settings.set({ 'seo.perWeek': String(n) });
    const count = new Map(safe(() => db.prepare("SELECT week, COUNT(*) n FROM seo_briefs WHERE week IS NOT NULL AND status NOT IN ('dropped') GROUP BY week").all(), []).map((r) => [r.week, r.n]));
    let wk = addDays(mondayOf(vnDate(nowFn())), 7);
    const up = db.prepare("UPDATE seo_briefs SET week = ?, status = CASE WHEN status = 'idea' THEN 'planned' ELSE status END, updated_at = ? WHERE id = ?");
    for (const r of db.prepare("SELECT id FROM seo_briefs WHERE week IS NULL AND status IN ('idea','planned') ORDER BY id").all()) {
      while ((count.get(wk) || 0) >= n) wk = addDays(wk, 7);
      up.run(wk, nowFn(), r.id); count.set(wk, (count.get(wk) || 0) + 1);
    }
    return briefList();
  }
  function relatedQueries(q, now = nowFn()) {
    const tk = tokens(q); if (!tk.length) return [];
    const rows = safe(() => db.prepare('SELECT lower(query) q, SUM(impressions) i, SUM(clicks) c, SUM(position * impressions) / MAX(1, SUM(impressions)) pos FROM gsc_query_daily WHERE date >= ? GROUP BY lower(query) ORDER BY i DESC LIMIT 3000').all(vnDate(now - 90 * DAY)), []);
    return rows.filter((r) => { const t = new Set(tokens(r.q)); return tk.filter((w) => t.has(w)).length >= Math.max(1, Math.ceil(tk.length * 0.6)); }).slice(0, 15).map((r) => ({ query: r.q, impressions: r.i, clicks: r.c, position: r1(r.pos) }));
  }
  function linkablePages(q) {
    const tk = tokens(q), S = snap();
    return (S?.gsc?.pages || []).map((p) => ({ url: p.page, clicks: p.clicks, top: p.queries?.[0]?.query || '', score: tk.filter((w) => new Set((p.queries || []).flatMap((x) => tokens(x.query))).has(w)).length }))
      .filter((x) => x.score > 0).sort((a, b) => b.score - a.score || b.clicks - a.clicks).slice(0, 8);
  }
  function templateBrief(q) {
    const Q = cap(q), y = new Date(nowFn() + 7 * 3600_000).getUTCFullYear(), b = brandName();
    const slug = nz(q).replace(/ /g, '-');
    return { title: `${Q}: những điều cần biết trước khi chọn (${y})`, meta_title: clip(`${Q} – Bảng giá ${y} & kinh nghiệm chọn${b ? ' | ' + b : ''}`, 60),
      meta_description: clip(`Tìm hiểu ${q}: chi phí tham khảo ${y}, quy trình, kinh nghiệm chọn đúng và câu hỏi thường gặp. Liên hệ ${b || 'chúng tôi'} để được tư vấn miễn phí.`, 155),
      slug, intent: 'Người tìm muốn hiểu dịch vụ / sản phẩm, so sánh chi phí và chọn nơi uy tín', words: 1500, h1: `${Q}`,
      outline: [
        { h2: `${Q} là gì? Phù hợp với ai?`, points: ['Định nghĩa ngắn gọn', 'Ai nên dùng, khi nào cần'] },
        { h2: `Bảng giá ${q} ${y}`, points: ['Các mức giá / gói', 'Yếu tố làm thay đổi chi phí'] },
        { h2: 'Quy trình thực hiện', points: ['Các bước từ tư vấn đến bàn giao', 'Thời gian mỗi bước'] },
        { h2: `Kinh nghiệm chọn ${q} uy tín`, points: ['Tiêu chí đánh giá', 'Sai lầm thường gặp'] },
        { h2: `Vì sao chọn ${b || 'chúng tôi'}`, points: ['Điểm khác biệt', 'Dự án / khách hàng tiêu biểu (dùng số liệu thật)'] },
        { h2: 'Câu hỏi thường gặp', points: ['Trả lời 3–6 câu khách hay hỏi'] },
      ],
      faq: [{ q: `${Q} giá bao nhiêu?`, a: 'Nêu khoảng giá thật và yếu tố ảnh hưởng.' }, { q: `Mất bao lâu để hoàn thành?`, a: 'Nêu thời gian thực tế.' }, { q: 'Có bảo hành / hỗ trợ sau không?', a: 'Nêu chính sách thật.' }],
      internal_links: linkablePages(q).slice(0, 3).map((p) => ({ url: p.url, anchor: p.top || q })), cta: `Liên hệ ${b || 'ngay'} để được tư vấn và báo giá miễn phí.` };
  }
  async function makeBrief(id) {
    const r = db.prepare('SELECT * FROM seo_briefs WHERE id = ?').get(Number(id)); if (!r) throw new Error('Không tìm thấy');
    let out, ai = 0, inT = 0, outT = 0;
    if (apiKey()) {
      const user = JSON.stringify({ topic: r.query, why: r.reason, brand: brandName(), website: siteHost(), related_queries_from_search_console: relatedQueries(r.query),
        existing_pages_for_internal_links: linkablePages(r.query).map((p) => ({ url: p.url, main_query: p.top })) });
      const res = await claudeJson({ key: apiKey(), ...(aiFetch ? { fetchImpl: aiFetch } : {}), system: AI_SYS, schema: BRIEF_SCHEMA, maxTokens: 6000,
        user: `Lập dàn ý bài viết chuẩn SEO cho chủ đề dưới đây, nhắm đúng nhu cầu người tìm trên Google Việt Nam. Dùng các từ khóa liên quan có trong dữ liệu. Link nội bộ chỉ chọn trong danh sách trang có sẵn.\n${user}` });
      out = res.out; ai = 1; inT = res.usage?.input_tokens || 0; outT = res.usage?.output_tokens || 0;
    } else out = templateBrief(r.query);
    db.prepare('UPDATE seo_briefs SET brief = ?, ai = ?, input_tokens = input_tokens + ?, output_tokens = output_tokens + ?, updated_at = ? WHERE id = ?').run(JSON.stringify(out), ai, inT, outT, nowFn(), r.id);
    return { ...parseBrief(db.prepare('SELECT * FROM seo_briefs WHERE id = ?').get(r.id)), related: relatedQueries(r.query), usd: ai ? estimateUsd(inT, outT) : 0 };
  }
  function plan(R) { return { ideas: contentIdeas(R), briefs: briefList(), perWeek: Number(settings.get('seo.perWeek') || 2), ai: !!apiKey() }; }

  // ---------- 7. Kỹ thuật & index ----------
  function tech() {
    const S = snap(), W = makeWebDeep(db), idx = safe(() => W.index(), null), G = S?.gsc || {};
    const shown = new Set((G.pages || []).map((p) => normUrl(p.page)));
    const inIdx = new Map((idx?.items || []).map((x) => [normUrl(x.url), x]));
    const smUrls = G.sitemapUrls || [];
    const notShown = smUrls.filter(([u]) => !shown.has(normUrl(u))).map(([u, lm]) => ({ url: u, lastmod: lm || null, index: inIdx.get(normUrl(u))?.label || null, verdict: inIdx.get(normUrl(u))?.verdict || null }));
    const notes = [...(idx?.notes || [])];
    if (smUrls.length && notShown.length) notes.push({ level: notShown.length > smUrls.length * 0.3 ? 'warn' : 'info', text: `${notShown.length}/${smUrls.length} trang trong sitemap chưa có lượt hiển thị nào trên Google trong 28 ngày — có thể chưa được index hoặc nội dung quá mỏng.` });
    const sm = G.sitemaps || [];
    if (S?.gsc && Array.isArray(G.sitemaps) && !sm.length) notes.push({ level: 'warn', text: 'Chưa gửi sitemap nào lên Search Console — gửi /sitemap.xml để Google tìm trang mới nhanh hơn.' });
    for (const x of sm.filter((x) => x.errors)) notes.push({ level: 'bad', text: `Sitemap ${x.path} có ${x.errors} lỗi — mở Search Console › Sơ đồ trang web.` });
    const verdicts = {}; for (const x of idx?.items || []) { const k = x.error ? 'Không kiểm được' : x.label; verdicts[k] = (verdicts[k] || 0) + 1; }
    return { at: S?.at || null, index: idx, sitemaps: sm, sitemapCount: smUrls.length, notShown: notShown.slice(0, 200), notShownCount: notShown.length, verdicts, notes,
      appearance: G.appearance || [], device: G.device || [], alerts: alertsList(30), alertsOn: settings.get('seoAlerts') !== '0' };
  }

  // ---------- 8. Cảnh báo tức thì ----------
  function alertsList(n = 20) { return safe(() => db.prepare('SELECT * FROM seo_alerts ORDER BY at DESC LIMIT ?').all(n), []); }
  const record = (now, kind, key, level, text, url = '') => db.prepare('INSERT OR IGNORE INTO seo_alerts (at, kind, key, level, text, url) VALUES (?,?,?,?,?,?)').run(now, kind, key, level, text, url).changes > 0;
  async function pageHealth(now) {
    const S = snap(), list = [];
    for (const p of [...(S?.gsc?.pages || [])].sort((a, b) => b.clicks - a.clicks).slice(0, 8)) list.push(p.page);
    for (const r of safe(() => db.prepare('SELECT url FROM seo_monitor').all(), [])) list.push(r.url);
    for (const r of safe(() => db.prepare("SELECT url FROM seo_briefs WHERE status = 'published' AND url IS NOT NULL ORDER BY updated_at DESC LIMIT 5").all(), [])) list.push(r.url);
    const urls = [...new Map(list.filter(Boolean).map((u) => [normUrl(u), u])).values()].slice(0, 15);
    const H = getJ(db, '_seoHealth') || {}, out = [];
    for (const u of urls) {
      let issue = null;
      try {
        const r = await getPage(u);
        if (r.status >= 400) issue = `lỗi ${r.status}`;
        else if (r.status === 200) {
          const f = seoFacts(r.body, u, r.headers);
          if (/noindex/i.test(`${f.robotsMeta || ''} ${r.headers['x-robots-tag'] || ''}`)) issue = 'bị gắn noindex (Google sẽ gỡ trang khỏi kết quả)';
        }
      } catch (e) { issue = /timeout|aborted/i.test(e.message) ? 'không phản hồi (quá 20 giây)' : null; }
      const k = normUrl(u), prev = H[k];
      if (issue && (!prev || prev.issue !== issue)) { H[k] = { issue, since: now }; out.push({ url: u, issue }); }
      else if (!issue && prev) delete H[k];
    }
    setJ(db, '_seoHealth', H);
    return out;
  }
  function indexLost() {
    const seen = getJ(db, '_seoIdxSeen') || {}, out = [];
    for (const r of safe(() => db.prepare('SELECT url, at, verdict, coverage, error FROM gsc_index').all(), [])) {
      if (r.error || !r.verdict) continue;
      const p = seen[r.url];
      if (p && p.v === 'PASS' && r.verdict !== 'PASS' && r.at > (p.at || 0)) out.push({ url: r.url, coverage: r.coverage || r.verdict, at: r.at });
      if (!p || r.at > (p.at || 0)) seen[r.url] = { v: r.verdict, at: r.at };
    }
    setJ(db, '_seoIdxSeen', seen);
    return out;
  }
  function top10Lost() {
    const last = safe(() => db.prepare('SELECT MAX(date) d FROM gsc_query_daily').get()?.d, null); if (!last) return [];
    const q = new Set(safe(() => db.prepare('SELECT query FROM seo_track').all(), []).map((r) => nq(r.query)));
    for (const r of safe(() => db.prepare('SELECT lower(query) q FROM gsc_query_daily WHERE date >= ? GROUP BY lower(query) ORDER BY SUM(clicks) DESC LIMIT 20').all(addDays(last, -27)), [])) q.add(nq(r.q));
    const st = db.prepare('SELECT SUM(position * impressions) pw, SUM(impressions) i FROM gsc_query_daily WHERE lower(query) = ? AND date BETWEEN ? AND ?');
    const out = [];
    for (const k of q) {
      const a = st.get(k, addDays(last, -2), last), b = st.get(k, addDays(last, -16), addDays(last, -3));
      if (!a?.i || !b?.i || b.i < 10 || a.i < 3) continue;
      const pa = a.pw / a.i, pb = b.pw / b.i;
      if (pb <= 10 && pa > 10.5) out.push({ query: k, pos: r1(pa), prevPos: r1(pb), last });
    }
    return out;
  }
  function clickDrop() {
    const rows = safe(() => db.prepare('SELECT date, clicks FROM gsc_daily ORDER BY date DESC LIMIT 31').all(), []);
    if (rows.length < 31) return null;
    const by = new Map(rows.map((r) => [r.date, r.clicks || 0])), last = rows[0].date;
    let cur = 0, base = 0;
    for (let i = 0; i < 3; i++) { const d = addDays(last, -i); cur += by.get(d) || 0; let s = 0; for (let w = 1; w <= 4; w++) s += by.get(addDays(d, -7 * w)) || 0; base += s / 4; }
    return base >= 30 && cur < base * 0.6 ? { last, cur, base: Math.round(base), pct: Math.round((1 - cur / base) * 100) } : null;
  }
  async function tick(now = nowFn(), { force = false } = {}) {
    if (settings.get('seoAlerts') === '0' && !force) return [];
    const fresh = [], day = vnDate(now);
    const lastHealth = Number(settings.get('_seoHealthAt') || 0);
    if (force || now - lastHealth >= 6 * 3600_000) {
      settings.set({ _seoHealthAt: String(now) });
      for (const x of await pageHealth(now)) if (record(now, 'health', `health|${normUrl(x.url)}|${x.issue}|${day}`, 'bad', `Trang ${short(x.url)} ${x.issue}`, x.url)) fresh.push(`🔴 Trang <b>${esc(short(x.url))}</b> ${esc(x.issue)}`);
    }
    for (const x of indexLost()) if (record(now, 'index', `index|${x.url}|${x.at}`, 'bad', `Trang ${short(x.url)} không còn được Google index (${x.coverage})`, x.url)) fresh.push(`🔴 Mất index: <b>${esc(short(x.url))}</b> (${esc(x.coverage)})`);
    for (const x of top10Lost()) {
      const wk = mondayOf(x.last);
      if (record(now, 'top10', `top10|${x.query}|${wk}`, 'warn', `"${x.query}" rơi khỏi top 10: vị trí ${x.prevPos} → ${x.pos}`)) fresh.push(`⚠️ "<b>${esc(x.query)}</b>" rơi khỏi top 10: ${x.prevPos} → ${x.pos}`);
    }
    const d = clickDrop();
    if (d && record(now, 'drop', `drop|${d.last}`, 'warn', `Click tự nhiên 3 ngày gần nhất giảm ${d.pct}% so với cùng thứ 4 tuần trước (${d.base} → ${d.cur})`)) fresh.push(`📉 Click tự nhiên 3 ngày gần nhất giảm <b>${d.pct}%</b> (${d.base} → ${d.cur}) so với cùng thứ 4 tuần trước`);
    if (fresh.length && send) {
      const text = ['🚨 <b>Cảnh báo SEO</b>', '', ...fresh.slice(0, 10), ...(dashUrl() ? ['', `${dashUrl()}/seo#ky-thuat`] : [])].join('\n');
      await Promise.resolve().then(() => send(text)).catch(() => {});
    }
    return fresh;
  }

  // Góp vào Việc cần làm / Cơ hội
  function insightItems() {
    const out = [];
    for (const x of cannibal().items.slice(0, 2)) out.push({ key: `seoplus|cannibal|${x.query}`, kind: 'seokw', tab: 'seokw', priority: x.impressions * 20, title: `${x.pages.length} trang cùng tranh từ khóa "${x.query}"`, detail: x.how, impact: 'Dồn sức cho 1 trang → dễ lên hạng hơn', action: 'Xem' });
    for (const x of decay().items.slice(0, 2)) out.push({ key: `seoplus|decay|${x.page}`, kind: 'seokw', tab: 'seokw', priority: x.lost * 3000, title: `Trang ${short(x.page)} mất ${x.lost} click tự nhiên`, detail: x.how, impact: `Lấy lại ≈ ${x.lost} click / 28 ngày`, action: 'Xem' });
    return out;
  }

  return { cpcInfo, valueOf, organicLeads, aiTraffic, overview, cannibal, decay, rewriteCandidates, rewriteList, suggestRewrite, applyRewrite, dropRewrite, linkSuggestions, checkLinks,
    contentIdeas, briefList, addIdea, updateBrief, schedule, makeBrief, plan, tech, alertsList, tick, insightItems, brandTokens, isBrand, mondayOf };
}

// Đo CTR sau khi đổi title / mô tả (chạy trong lượt đồng bộ): cửa sổ từ ngày thứ 3 sau khi sửa, tối đa 28 ngày, cần ≥ 14 ngày
export async function measureRewrites(db, g, now = Date.now()) {
  if (!g?.fetchGscPageTotals) return 0;
  const rows = safe(() => db.prepare("SELECT * FROM seo_rewrites WHERE status IN ('applied','measuring') AND applied_at <= ?").all(now - 17 * DAY), []);
  let n = 0;
  for (const r of rows.slice(0, 20)) {
    const from = vnDate(r.applied_at + 3 * DAY), to = vnDate(Math.min(r.applied_at + 30 * DAY, now - 3 * DAY)), d = daysBetween(from, to);
    if (d < 14 || (r.after_to === to)) continue;
    const t = await g.fetchGscPageTotals(r.url, from, to);
    db.prepare('UPDATE seo_rewrites SET after_from = ?, after_to = ?, after_clicks = ?, after_impr = ?, after_ctr = ?, after_pos = ?, measured_at = ?, status = ? WHERE id = ?')
      .run(from, to, t.clicks / d, t.impressions / d, t.impressions ? t.clicks / t.impressions : null, t.position, now, d >= 28 ? 'measured' : 'measuring', r.id);
    n++;
  }
  return n;
}
