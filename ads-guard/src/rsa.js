// AI viết mẫu quảng cáo tìm kiếm thích ứng (RSA) từ các cụm từ khách đã tìm và ra đơn + nội dung công khai của trang đích.
// Sếp xem, sửa rồi bấm đẩy lên Google Ads: quảng cáo luôn được tạo ở trạng thái TẠM DỪNG, Sếp tự bật sau khi xem lại.
// Không gửi thông tin khách hàng cho AI: chỉ cụm từ tìm kiếm (đã lọc số điện thoại / email), tên nhóm quảng cáo, nội dung trang đích.
import { claudeJson, estimateUsd } from './ai.js';
import { analyzeHtml } from './lpaudit.js';
import { publicUrl } from './adHealth.js';
import { config } from './config.js';
import { safeFetch } from './safefetch.js';

const DAY = 86400_000;
const vnDate = (ms = Date.now()) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
export const LIMITS = { headline: 30, description: 90, path: 15, minH: 3, maxH: 15, minD: 2, maxD: 4 };
const len = (s) => [...String(s).normalize('NFC')].length;
const clean = (s) => String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
const safeTerm = (t) => !/\d[\d\s.-]{6,}\d|@/.test(t) && t.length <= 80;

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['headlines', 'descriptions', 'path1', 'path2', 'note'],
  properties: {
    headlines: { type: 'array', items: { type: 'string' }, description: '15 tiêu đề, mỗi tiêu đề TỐI ĐA 30 ký tự (tính cả dấu cách)' },
    descriptions: { type: 'array', items: { type: 'string' }, description: '4 mô tả, mỗi mô tả TỐI ĐA 90 ký tự' },
    path1: { type: 'string', description: 'Đường dẫn hiển thị 1, tối đa 15 ký tự, không dấu cách, ví dụ "dich-vu"' },
    path2: { type: 'string', description: 'Đường dẫn hiển thị 2, tối đa 15 ký tự, có thể rỗng' },
    note: { type: 'string', description: '1-2 câu giải thích ý tưởng chính của bộ mẫu, cho chủ doanh nghiệp' },
  },
};

const SYSTEM = `Bạn là chuyên gia viết quảng cáo Google Ads (Mẫu quảng cáo tìm kiếm thích ứng - RSA) cho doanh nghiệp nhỏ tại Việt Nam.
Nhiệm vụ: viết 15 tiêu đề và 4 mô tả cho 1 nhóm quảng cáo, dựa trên các cụm từ khách hàng THỰC SỰ đã tìm và ra đơn, cùng nội dung trang đích.

Quy tắc bắt buộc của Google:
- Tiêu đề tối đa 30 ký tự, mô tả tối đa 90 ký tự (tính cả dấu cách, chữ có dấu tính 1 ký tự). Đếm kỹ, KHÔNG vượt.
- Không viết hoa toàn bộ từ (trừ viết tắt như "SEO", "HCM"), không lặp dấu câu (!!), không dùng ký hiệu lạ, không có dấu chấm than trong tiêu đề.
- Không hứa hẹn sai sự thật, không so sánh "số 1" nếu trang đích không chứng minh, không dùng tên thương hiệu của người khác.
- Các tiêu đề phải KHÁC NHAU về ý (Google ghép ngẫu nhiên): 3-5 tiêu đề chứa từ khóa chính, còn lại là lợi ích, ưu đãi, bằng chứng uy tín, lời kêu gọi hành động (Gọi ngay, Nhận báo giá…).
- Chỉ dùng thông tin có trong trang đích (giá, ưu đãi, số năm kinh nghiệm, địa chỉ…). Không bịa số liệu, không bịa khuyến mãi.
- Viết tiếng Việt có dấu, tự nhiên, ngắn gọn, đúng chính tả.`;

export function sanitize(o) {
  const uniq = (arr, max, n) => {
    const out = [], seen = new Set();
    for (const x of Array.isArray(arr) ? arr : []) {
      const t = clean(x).replace(/!+/g, '!');
      if (!t || len(t) > max || seen.has(t.toLowerCase())) continue;
      seen.add(t.toLowerCase()); out.push(t);
      if (out.length >= n) break;
    }
    return out;
  };
  const path = (p) => clean(p).replace(/\s+/g, '-').replace(/^\/+|\/+$/g, '').slice(0, LIMITS.path);
  return { headlines: uniq(o.headlines, LIMITS.headline, LIMITS.maxH), descriptions: uniq(o.descriptions, LIMITS.description, LIMITS.maxD), path1: path(o.path1 || ''), path2: path(o.path2 || '') };
}

export function validateAd(b) {
  const h = (Array.isArray(b.headlines) ? b.headlines : []).map(clean).filter(Boolean);
  const d = (Array.isArray(b.descriptions) ? b.descriptions : []).map(clean).filter(Boolean);
  const badH = h.find((x) => len(x) > LIMITS.headline), badD = d.find((x) => len(x) > LIMITS.description);
  if (badH) throw new Error(`Tiêu đề quá ${LIMITS.headline} ký tự: "${badH}"`);
  if (badD) throw new Error(`Mô tả quá ${LIMITS.description} ký tự: "${badD}"`);
  if (h.length < LIMITS.minH || h.length > LIMITS.maxH) throw new Error(`Cần từ ${LIMITS.minH} đến ${LIMITS.maxH} tiêu đề (đang có ${h.length})`);
  if (d.length < LIMITS.minD || d.length > LIMITS.maxD) throw new Error(`Cần từ ${LIMITS.minD} đến ${LIMITS.maxD} mô tả (đang có ${d.length})`);
  if (new Set(h.map((x) => x.toLowerCase())).size !== h.length) throw new Error('Có tiêu đề bị trùng nhau');
  const url = clean(b.final_url);
  if (!publicUrl(url)) throw new Error('Link trang đích không hợp lệ (cần dạng https://…)');
  const p1 = clean(b.path1).replace(/\s+/g, '-'), p2 = clean(b.path2).replace(/\s+/g, '-');
  if (len(p1) > LIMITS.path || len(p2) > LIMITS.path) throw new Error(`Đường dẫn hiển thị tối đa ${LIMITS.path} ký tự`);
  if (p2 && !p1) throw new Error('Có đường dẫn 2 thì phải có đường dẫn 1');
  return { headlines: h, descriptions: d, final_url: url, path1: p1, path2: p2 };
}

// ---------- AI viết mẫu quảng cáo cho NHÓM MỚI (luồng Dựng chiến dịch, chưa có lịch sử tìm kiếm) ----------
// Dựa trên: tên nhóm, từ khóa chủ doanh nghiệp chọn, nội dung công khai của trang đích, hồ sơ (ngành, dịch vụ, vùng).
// Kết quả chỉ điền vào ô soạn — chủ doanh nghiệp sửa rồi tự Lưu bản nháp; vẫn qua duyệt + Google kiểm tra trước khi tạo (TẠM DỪNG).
const NEW_SYSTEM = SYSTEM.replace('dựa trên các cụm từ khách hàng THỰC SỰ đã tìm và ra đơn, cùng nội dung trang đích.',
  'cho một nhóm quảng cáo MỚI (chưa chạy): dựa trên các từ khóa chủ doanh nghiệp đã chọn, nội dung trang đích và hồ sơ doanh nghiệp.')
  .replace('- Không hứa hẹn sai sự thật, không so sánh "số 1" nếu trang đích không chứng minh, không dùng tên thương hiệu của người khác.',
    '- Không hứa hẹn sai sự thật, không so sánh "số 1" nếu trang đích không chứng minh. Chỉ dùng tên thương hiệu nằm trong "own_brands" (hãng doanh nghiệp này bán / phân phối); không dùng tên thương hiệu khác.')
  + `
- Nếu không đọc được trang đích (landing_page = null) thì chỉ viết điều chung, đúng với từ khóa và hồ sơ; KHÔNG nêu giá, số năm, ưu đãi, địa chỉ cụ thể.
- Nếu khách tìm cả hàng cũ / thanh lý (có trong từ khóa) thì có tiêu đề nói rõ có hàng cũ / thanh lý, đừng chỉ nói hàng mới.
- "note": 1-2 câu cho chủ doanh nghiệp: ý chính của bộ mẫu và thông tin nào nên tự bổ sung (giá, bảo hành…) vì trang đích chưa có.`;

export async function writeNewAd({ group = {}, profile = {}, brands = [], note = '' } = {}, { key = config.ai?.apiKey || '', fetchImpl = (...a) => fetch(...a), aiFetch = null } = {}) {
  if (!key) throw new Error('Chưa nhập API key của Claude — vào Kết nối / Trợ lý AI để nhập.');
  const name = clean(group.name).slice(0, 80);
  const keywords = (Array.isArray(group.keywords) ? group.keywords : []).map((k) => clean(typeof k === 'string' ? k : k?.text)).filter((t) => t && safeTerm(t)).slice(0, 40);
  if (!name && !keywords.length) throw new Error('Nhóm chưa có tên và từ khóa để AI dựa vào.');
  const url = clean(group.final_url);
  let page = null, pageError = '';
  if (url) {
    if (!publicUrl(url)) throw new Error('Link trang đích không hợp lệ (cần dạng https://…)');
    try {
      const r = await safeFetch(url, { signal: AbortSignal.timeout(20_000), headers: { 'user-agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36 AdsGuardRsa' } }, fetchImpl);
      if (!r.ok) throw new Error(`trang trả về lỗi ${r.status}`);
      const f = analyzeHtml((await r.text()).slice(0, 3_000_000), url);
      page = { title: f.title, description: f.description, h1: f.h1, h2: f.h2, buttons: f.buttons, text: f.text.slice(0, 2500) };
    } catch (e) { pageError = String(e.message || e).slice(0, 160); }
  }
  // Thương hiệu được phép: chỉ hãng chủ doanh nghiệp khai báo là mình bán / phân phối
  const own = [...new Set((Array.isArray(brands) ? brands : String(brands || '').split(/[,;\n]/)).map((b) => clean(b).slice(0, 30)).filter(Boolean))].slice(0, 12);
  const input = { ad_group: name, keywords, own_brands: own, business: { industry: clean(profile.industry), services: (profile.services || []).map(clean).slice(0, 10), area: clean(profile.area) },
    landing_page: page, owner_note: clean(note).slice(0, 500) };
  const r = await claudeJson({ key, ...(aiFetch ? { fetchImpl: aiFetch } : {}), system: NEW_SYSTEM, schema: SCHEMA, maxTokens: 8000,
    user: `Viết mẫu quảng cáo cho nhóm mới sau (JSON):\n${JSON.stringify(input)}` });
  const ad = sanitize(r.out);
  if (ad.headlines.length < LIMITS.minH || ad.descriptions.length < LIMITS.minD) throw new Error('AI viết chưa đạt (quá ít tiêu đề / mô tả hợp lệ). Bấm viết lại.');
  return { ad, note: clean(r.out.note).slice(0, 500), page: page ? 'ok' : url ? 'error' : 'none', pageError, brands: own,
    usage: r.usage, costUsd: estimateUsd(r.usage?.input_tokens || 0, r.usage?.output_tokens || 0) };
}

export function makeRsa({ db, rules, fetchImpl = (...a) => fetch(...a), aiFetch = null }) {
  const apiKey = () => config.ai?.apiKey || '';

  // Nhóm quảng cáo nên viết mẫu mới: ưu tiên nhóm có cụm từ ra đơn, ít mẫu RSA
  function candidates(now = Date.now()) {
    const from = vnDate(now - 90 * DAY);
    const terms = db.prepare(`SELECT ad_group_id, MAX(ad_group_name) ag, MAX(campaign_id) cid, MAX(campaign_name) camp, SUM(conversions) conv, SUM(clicks) clicks, SUM(cost) cost
      FROM search_terms_daily WHERE date >= ? AND ad_group_id != '' GROUP BY ad_group_id`).all(from);
    const groups = new Map(db.prepare('SELECT * FROM ads_ad_groups').all().map((g) => [g.ad_group_id, g]));
    const map = new Map();
    for (const g of groups.values()) map.set(g.ad_group_id, { ad_group_id: g.ad_group_id, ad_group_name: g.ad_group_name, campaign_id: g.campaign_id, campaign_name: g.campaign_name, final_url: g.final_url, rsa: g.rsa, conv: 0, clicks: 0, cost: 0 });
    for (const t of terms) {
      if (groups.size && !groups.has(t.ad_group_id)) continue; // nhóm đã tắt
      const x = map.get(t.ad_group_id) || { ad_group_id: t.ad_group_id, ad_group_name: t.ag, campaign_id: t.cid, campaign_name: t.camp, final_url: '', rsa: null, conv: 0, clicks: 0, cost: 0 };
      x.conv += t.conv; x.clicks += t.clicks; x.cost += t.cost; map.set(t.ad_group_id, x);
    }
    const drafts = new Map(db.prepare('SELECT ad_group_id, COUNT(*) n FROM rsa_drafts GROUP BY ad_group_id').all().map((r) => [r.ad_group_id, r.n]));
    return [...map.values()].map((x) => ({ ...x, conv: Math.round(x.conv * 10) / 10, cost: Math.round(x.cost), drafts: drafts.get(x.ad_group_id) || 0 }))
      .sort((a, b) => b.conv - a.conv || b.clicks - a.clicks).slice(0, 100);
  }

  function keywordsFor(adGroupId, now = Date.now()) {
    const rows = db.prepare(`SELECT term, SUM(conversions) conv, SUM(clicks) clicks FROM search_terms_daily WHERE ad_group_id = ? AND date >= ?
      GROUP BY term ORDER BY conv DESC, clicks DESC LIMIT 60`).all(String(adGroupId), vnDate(now - 90 * DAY));
    const kws = db.prepare('SELECT text FROM ads_keywords WHERE ad_group_id = ? LIMIT 30').all(String(adGroupId)).map((r) => r.text);
    return { converting: rows.filter((r) => r.conv > 0 && safeTerm(r.term)).slice(0, 20).map((r) => ({ term: r.term, conversions: Math.round(r.conv * 10) / 10, clicks: r.clicks })),
      popular: rows.filter((r) => !(r.conv > 0) && safeTerm(r.term)).slice(0, 15).map((r) => r.term), keywords: kws.filter(safeTerm) };
  }

  async function pageInfo(url) {
    if (!publicUrl(url)) throw new Error('Link trang đích không hợp lệ (cần dạng https://…)');
    try {
      const r = await safeFetch(url, { signal: AbortSignal.timeout(20_000), headers: { 'user-agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36 AdsGuardRsa' } }, fetchImpl);
      if (!r.ok) throw new Error(`trang trả về lỗi ${r.status}`);
      const f = analyzeHtml((await r.text()).slice(0, 3_000_000), url);
      // Chỉ nội dung công khai: tiêu đề, mô tả, đề mục, đoạn văn đầu trang, nút
      return { title: f.title, description: f.description, h1: f.h1, h2: f.h2, buttons: f.buttons, text: f.text.slice(0, 2500) };
    } catch (e) { throw new Error('Không mở được trang đích: ' + e.message); }
  }

  async function generate({ ad_group_id, final_url, note = '' }, now = Date.now()) {
    if (!apiKey()) throw new Error('Chưa nhập API key của Claude — vào tab Trợ lý AI để nhập.');
    const g = candidates(now).find((x) => x.ad_group_id === String(ad_group_id));
    if (!g) throw new Error('Không tìm thấy nhóm quảng cáo');
    const url = clean(final_url || g.final_url);
    if (!url) throw new Error('Nhập link trang đích cho nhóm quảng cáo này');
    const kw = keywordsFor(g.ad_group_id, now);
    if (!kw.converting.length && !kw.popular.length && !kw.keywords.length) throw new Error('Nhóm này chưa có cụm từ tìm kiếm / từ khóa nào để AI dựa vào');
    const page = await pageInfo(url);
    const input = { campaign: g.campaign_name, ad_group: g.ad_group_name, converting_search_terms: kw.converting, other_search_terms: kw.popular, keywords: kw.keywords,
      landing_page: page, owner_note: clean(note).slice(0, 500) };
    const r = await claudeJson({ key: apiKey(), ...(aiFetch ? { fetchImpl: aiFetch } : {}), system: SYSTEM, schema: SCHEMA, maxTokens: 8000,
      user: `Viết mẫu quảng cáo cho nhóm sau (JSON):\n${JSON.stringify(input)}` });
    const ad = sanitize(r.out);
    if (ad.headlines.length < LIMITS.minH || ad.descriptions.length < LIMITS.minD) throw new Error('AI viết chưa đạt (quá ít tiêu đề/mô tả hợp lệ). Bấm viết lại.');
    const id = db.prepare(`INSERT INTO rsa_drafts (ad_group_id, ad_group_name, campaign_id, campaign_name, final_url, headlines, descriptions, path1, path2, keywords, note, status, created_at, input_tokens, output_tokens)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,'draft',?,?,?)`).run(g.ad_group_id, g.ad_group_name, g.campaign_id, g.campaign_name, url, JSON.stringify(ad.headlines), JSON.stringify(ad.descriptions),
      ad.path1, ad.path2, JSON.stringify(kw.converting.map((k) => k.term).slice(0, 10)), clean(r.out.note).slice(0, 500), now, r.usage.input_tokens || 0, r.usage.output_tokens || 0).lastInsertRowid;
    return get(Number(id));
  }

  const shape = (r) => r && ({ ...r, headlines: JSON.parse(r.headlines || '[]'), descriptions: JSON.parse(r.descriptions || '[]'), keywords: JSON.parse(r.keywords || '[]'),
    costUsd: estimateUsd(r.input_tokens || 0, r.output_tokens || 0),
    action: r.action_id ? db.prepare('SELECT status, result FROM rule_actions WHERE id = ?').get(r.action_id) || null : null });
  const get = (id) => shape(db.prepare('SELECT * FROM rsa_drafts WHERE id = ?').get(id));

  // Sếp sửa xong bấm đẩy lên: tạo quảng cáo TẠM DỪNG qua API / Script
  async function push(id, body) {
    const d = get(id);
    if (!d) throw new Error('Không tìm thấy bản nháp');
    if (d.status === 'queued' || d.status === 'done') throw new Error('Bản này đã được đẩy lên rồi');
    const ad = validateAd({ ...d, ...body });
    db.prepare("UPDATE rsa_drafts SET headlines = ?, descriptions = ?, final_url = ?, path1 = ?, path2 = ?, status = 'queued' WHERE id = ?")
      .run(JSON.stringify(ad.headlines), JSON.stringify(ad.descriptions), ad.final_url, ad.path1, ad.path2, id);
    const r = await rules.enqueue({ rule: 'rsa', kind: 'add_rsa', campaign_id: d.campaign_id, campaign_name: `${d.campaign_name} › ${d.ad_group_name}`,
      params: { ad_group_id: d.ad_group_id, ad_group_name: d.ad_group_name, ...ad }, reason: `Mẫu quảng cáo AI viết (${ad.headlines.length} tiêu đề, ${ad.descriptions.length} mô tả), Sếp đã duyệt. Tạo ở trạng thái tạm dừng.`,
      dedupe: `rsa|${id}` });
    db.prepare('UPDATE rsa_drafts SET action_id = ? WHERE id = ?').run(r.id, id);
    if (r.status === 'done' || r.status === 'failed') db.prepare('UPDATE rsa_drafts SET status = ? WHERE id = ?').run(r.status, id);
    return { draft: get(id), message: r.status === 'failed' ? 'Lỗi: ' + r.message : r.status === 'done' ? r.message : `Đã gửi. ${r.message}` };
  }

  function save(id, body) {
    const d = get(id);
    if (!d || d.status !== 'draft') throw new Error('Chỉ sửa được bản nháp chưa đẩy lên');
    const h = (body.headlines || d.headlines).map(clean).filter(Boolean).slice(0, 15), ds = (body.descriptions || d.descriptions).map(clean).filter(Boolean).slice(0, 4);
    db.prepare('UPDATE rsa_drafts SET headlines = ?, descriptions = ?, final_url = ?, path1 = ?, path2 = ? WHERE id = ?')
      .run(JSON.stringify(h), JSON.stringify(ds), clean(body.final_url ?? d.final_url).slice(0, 1000), clean(body.path1 ?? d.path1).slice(0, 15), clean(body.path2 ?? d.path2).slice(0, 15), id);
    return get(id);
  }

  function remove(id) { db.prepare("DELETE FROM rsa_drafts WHERE id = ? AND status IN ('draft','failed')").run(id); }

  function status(now = Date.now()) {
    return { ai: !!apiKey(), limits: LIMITS, groups: candidates(now), hasGroups: !!db.prepare('SELECT 1 FROM inventory_meta WHERE kind = ?').get('ad_groups'),
      drafts: db.prepare('SELECT * FROM rsa_drafts ORDER BY id DESC LIMIT 30').all().map(shape), note: rules.waitingNote(), viaApi: rules.viaApi() };
  }

  return { status, generate, push, save, remove, get, candidates, keywordsFor };
}
