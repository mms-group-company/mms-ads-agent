// AI chấm điểm trang đích hằng tuần: tốc độ trên điện thoại (Google PageSpeed, miễn phí), nút gọi / Zalo / form
// trên màn hình đầu, độ dài form, yếu tố tạo niềm tin, tiêu đề có khớp từ khóa quảng cáo → 3–5 việc sửa cụ thể.
// Chỉ gửi cho AI nội dung công khai của trang + số liệu tổng hợp, không gửi thông tin khách hàng.
import { claudeJson, estimateUsd } from './ai.js';
import { pageKey } from './cro.js';
import { config } from './config.js';
import { safeFetch } from './safefetch.js';

const DAY = 86400_000;
const vnDate = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const PSI = 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed';
const TRUST = ['đánh giá', 'khách hàng', 'cam kết', 'bảo hành', 'chứng nhận', 'kinh nghiệm', 'dự án', 'hoàn tiền', 'đối tác', 'giải thưởng', 'review', 'feedback', 'uy tín', 'giấy phép'];

const decode = (s) => s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(Number(n)));
const textOf = (h) => decode(h.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const all = (re, s) => [...s.matchAll(re)];

// Phân tích HTML (không chạy JavaScript của trang)
export function analyzeHtml(html, url) {
  const h = String(html || '');
  const body = h.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
  const text = textOf(body.replace(/^[\s\S]*?<body[^>]*>/i, ''));
  const forms = all(/<form[\s\S]*?<\/form>/gi, body).map((m) => {
    const inputs = all(/<(input|select|textarea)\b([^>]*)>/gi, m[0]).filter((x) => !/type\s*=\s*["']?(hidden|submit|button|reset|image)/i.test(x[2]));
    return { fields: inputs.length, required: inputs.filter((x) => /\brequired\b/i.test(x[2])).length };
  });
  const tels = [...new Set(all(/href\s*=\s*["']tel:([^"']+)/gi, h).map((m) => m[1].replace(/[^\d+]/g, '')))];
  const imgs = all(/<img\b([^>]*)>/gi, body);
  const buttons = [...all(/<button\b[^>]*>([\s\S]*?)<\/button>/gi, body), ...all(/<a\b[^>]*class\s*=\s*["'][^"']*(btn|button|nut)[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi, body).map((m) => [m[0], m[2]])]
    .map((m) => textOf(m[1])).filter((t) => t && t.length <= 40);
  const lower = text.toLowerCase();
  return {
    url, https: /^https:/i.test(url), bytes: Buffer.byteLength(h),
    title: textOf((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(h) || [])[1] || ''),
    description: decode((/<meta[^>]+name\s*=\s*["']description["'][^>]*content\s*=\s*["']([^"']*)/i.exec(h) || [])[1] || ''),
    viewport: /<meta[^>]+name\s*=\s*["']viewport/i.test(h),
    h1: all(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi, body).map((m) => textOf(m[1])).filter(Boolean).slice(0, 3),
    h2: all(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi, body).map((m) => textOf(m[1])).filter(Boolean).slice(0, 10),
    firstScreen: text.slice(0, 500), text: text.slice(0, 3000), words: text.split(' ').length,
    tel: tels.slice(0, 5), zalo: /zalo\.me|zalo:\/\//i.test(h), messenger: /m\.me\/|messenger\.com/i.test(h),
    forms, buttons: [...new Set(buttons)].slice(0, 15),
    images: imgs.length, imagesNoAlt: imgs.filter((m) => !/\balt\s*=\s*["'][^"']+/i.test(m[1])).length,
    scripts: all(/<script\b/gi, h).length, trust: TRUST.filter((w) => lower.includes(w)),
    telEarly: (() => { const i = h.search(/href\s*=\s*["']tel:/i); return i >= 0 && i < h.length * 0.3; })(),
  };
}

// Chấm điểm theo luật (dùng khi chưa có AI, và để AI tham khảo)
export function heuristics(f, psi, keywords = []) {
  const issues = []; let score = 100;
  const add = (pts, priority, title, how) => { score -= pts; issues.push({ priority, title, how }); };
  if (!f.https) add(10, 'cao', 'Trang chưa dùng https', 'Cài chứng chỉ SSL (miễn phí với Let\'s Encrypt / Cloudflare).');
  if (!f.viewport) add(15, 'cao', 'Trang chưa tối ưu cho điện thoại (thiếu thẻ viewport)', 'Thêm <meta name="viewport" content="width=device-width, initial-scale=1"> và kiểm tra giao diện điện thoại.');
  if (psi && psi.score != null && psi.score < 50) add(psi.score < 30 ? 20 : 12, 'cao', `Tải chậm trên điện thoại (PageSpeed ${psi.score}/100${psi.lcp ? ', nội dung chính hiện sau ' + psi.lcp : ''})`, 'Nén ảnh sang WebP, bỏ bớt plugin/script không cần, bật bộ nhớ đệm (cache) và CDN.');
  if (!f.tel.length) add(10, 'cao', 'Không có nút bấm gọi (link tel:)', 'Thêm nút "Gọi ngay" dạng <a href="tel:..."> ở đầu trang và bật Nút liên hệ nổi.');
  else if (!f.telEarly) add(5, 'trung bình', 'Nút gọi nằm quá xa đầu trang', 'Đưa số điện thoại / nút gọi lên màn hình đầu tiên.');
  if (!f.forms.length && !f.zalo) add(10, 'cao', 'Không có form hay Zalo để khách để lại thông tin', 'Thêm form ngắn (Tên + SĐT) hoặc nút Zalo.');
  const maxFields = Math.max(0, ...f.forms.map((x) => x.fields));
  if (maxFields > 5) add(8, 'trung bình', `Form dài (${maxFields} ô)`, 'Rút gọn còn Tên + SĐT (+ nhu cầu); hỏi thêm khi gọi lại.');
  if (!f.h1.length) add(8, 'trung bình', 'Thiếu tiêu đề chính (H1)', 'Thêm 1 tiêu đề H1 nêu rõ dịch vụ + lợi ích chính.');
  const kwWords = [...new Set(keywords.slice(0, 5).flatMap((k) => k.toLowerCase().split(/\s+/)).filter((w) => w.length >= 3))];
  const head = (f.h1.join(' ') + ' ' + f.title).toLowerCase();
  if (kwWords.length && f.h1.length && !kwWords.some((w) => head.includes(w))) add(10, 'cao', `Tiêu đề không khớp từ khóa khách tìm ("${keywords[0]}")`, 'Đưa từ khóa chính vào H1, hoặc bật "Tiêu đề theo từ khóa" trong tab A/B.');
  if (f.trust.length < 2) add(8, 'trung bình', 'Ít yếu tố tạo niềm tin', 'Thêm đánh giá khách hàng, logo khách đã làm, số năm kinh nghiệm, cam kết / bảo hành.');
  if (f.bytes > 1_500_000) add(5, 'thấp', `HTML nặng (${Math.round(f.bytes / 1024)} KB)`, 'Giảm mã thừa, bỏ bớt slider / hiệu ứng.');
  if (f.images > 5 && f.imagesNoAlt / f.images > 0.5) add(3, 'thấp', 'Nhiều ảnh thiếu mô tả (alt)', 'Thêm mô tả ngắn cho ảnh (tốt cho SEO và người dùng).');
  if (!f.title) add(5, 'trung bình', 'Thiếu tiêu đề trang (title)', 'Thêm thẻ title chứa từ khóa chính.');
  return { score: Math.max(0, Math.min(100, score)), issues };
}

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['score', 'summary', 'keyword_match', 'fixes'],
  properties: {
    score: { type: 'integer', description: 'Điểm chuyển đổi của trang 0-100' },
    summary: { type: 'string', description: '2-3 câu nhận xét chung' },
    keyword_match: { type: 'string', description: 'Tiêu đề/nội dung có khớp từ khóa khách tìm không, nên sửa thế nào' },
    fixes: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['priority', 'title', 'why', 'how'],
      properties: { priority: { type: 'string', enum: ['cao', 'trung bình', 'thấp'] }, title: { type: 'string' }, why: { type: 'string' }, how: { type: 'string' } } } },
  },
};
const SYSTEM = `Bạn là chuyên gia tối ưu tỷ lệ chuyển đổi (CRO) cho trang đích quảng cáo Google tại Việt Nam, khách hàng chủ yếu là doanh nghiệp dịch vụ.
Nhận dữ liệu đã trích từ 1 trang đích (nội dung công khai), số liệu PageSpeed, từ khóa quảng cáo dẫn tới trang, tỷ lệ ra lead và các lỗi đã phát hiện bằng luật.
Trả lời bằng tiếng Việt, xưng hô với chủ doanh nghiệp là "Sếp". Đưa ra 3–5 việc sửa CỤ THỂ nhất, xếp theo tác động tới số lead (ví dụ: viết lại H1 thành "...", chuyển nút gọi lên đầu, bỏ ô "Địa chỉ" khỏi form).
Không bịa số liệu không có trong dữ liệu. Chấm điểm 0-100 phản ánh khả năng biến khách click quảng cáo thành lead.`;

export function makeLpAudit({ db, settings, send = null, dashUrl = () => '', fetchImpl = (...a) => fetch(...a), aiFetch = null, psiUrl = PSI }) {
  const apiKey = () => config.ai.apiKey;

  function pages(n = 3, now = Date.now()) {
    const rows = db.prepare(`SELECT landing_url u FROM sessions WHERE started_at >= ? AND (gclid IS NOT NULL OR gbraid IS NOT NULL OR wbraid IS NOT NULL)
      AND webdriver = 0 AND landing_url LIKE 'http%' ORDER BY started_at DESC LIMIT 20000`).all(now - 30 * DAY);
    const cnt = new Map();
    for (const r of rows) { const k = pageKey(r.u); if (k) cnt.set(k, (cnt.get(k) || 0) + 1); }
    let out = [...cnt.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([url, visits]) => ({ url, visits }));
    if (!out.length) out = String(config.monitorUrls || '').split(/[\s,]+/).filter((u) => /^https?:\/\//.test(u)).slice(0, n).map((url) => ({ url, visits: 0 }));
    return out;
  }

  function pageStats(url, now) {
    const rows = db.prepare(`SELECT s.id, s.landing_url, m.keyword FROM sessions s LEFT JOIN gclid_map m ON m.gclid = s.gclid
      WHERE s.started_at >= ? AND s.gclid IS NOT NULL AND s.landing_url LIKE ? LIMIT 20000`).all(now - 30 * DAY, url + '%').filter((r) => pageKey(r.landing_url) === url);
    const ids = new Set(rows.map((r) => r.id));
    const kw = new Map(); for (const r of rows) if (r.keyword) kw.set(r.keyword, (kw.get(r.keyword) || 0) + 1);
    const leads = rows.length ? db.prepare(`SELECT session_id FROM leads WHERE created_at >= ? AND quality IN ('ok','suspect') AND session_id IS NOT NULL`).all(now - 30 * DAY).filter((l) => ids.has(l.session_id)).length : 0;
    return { ads_visits_30d: rows.length, valid_leads_30d: leads, lead_rate_pct: rows.length ? Math.round(leads / rows.length * 1000) / 10 : null,
      keywords: [...kw.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, n]) => ({ keyword: k, clicks: n })) };
  }

  async function psi(url) {
    try {
      const r = await fetchImpl(`${psiUrl}?url=${encodeURIComponent(url)}&strategy=mobile&category=performance`, { signal: AbortSignal.timeout(90_000) });
      if (!r.ok) return null;
      const j = await r.json();
      const a = j.lighthouseResult?.audits || {};
      const sc = j.lighthouseResult?.categories?.performance?.score;
      return { score: sc == null ? null : Math.round(sc * 100), lcp: a['largest-contentful-paint']?.displayValue || null, cls: a['cumulative-layout-shift']?.displayValue || null, tbt: a['total-blocking-time']?.displayValue || null };
    } catch { return null; }
  }

  async function auditOne(url, trigger, now) {
    const ins = db.prepare('INSERT INTO lp_audits (url, created_at, trigger, score, facts, ai, input_tokens, output_tokens, error) VALUES (?,?,?,?,?,?,?,?,?)');
    let html, ms, status;
    try {
      const t0 = Date.now();
      const r = await safeFetch(url, { signal: AbortSignal.timeout(20_000), headers: { 'user-agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36 AdsGuardAudit' } }, fetchImpl);
      status = r.status; html = (await r.text()).slice(0, 3_000_000); ms = Date.now() - t0;
      if (!r.ok) throw new Error(`Trang trả về lỗi ${r.status}`);
    } catch (e) {
      const id = ins.run(url, now, trigger, null, JSON.stringify({ status }), null, 0, 0, 'Không mở được trang: ' + e.message).lastInsertRowid;
      return get(Number(id));
    }
    const facts = { ...analyzeHtml(html, url), response_ms: ms };
    const stats = pageStats(url, now);
    const speed = await psi(url);
    const h = heuristics(facts, speed, stats.keywords.map((k) => k.keyword));
    let ai = null, usage = {}, error = null;
    if (apiKey()) {
      try {
        const { text, ...shown } = facts;
        const r = await claudeJson({ key: apiKey(), ...(aiFetch ? { fetchImpl: aiFetch } : {}), system: SYSTEM, schema: SCHEMA, maxTokens: 8000,
          user: `Dữ liệu trang đích (JSON):\n${JSON.stringify({ page: { ...shown, visible_text_start: text }, pagespeed_mobile: speed, ads: stats, rule_check: h })}` });
        ai = r.out; usage = r.usage;
      } catch (e) { error = 'AI: ' + e.message; }
    }
    const score = ai && Number.isInteger(ai.score) ? Math.max(0, Math.min(100, ai.score)) : h.score;
    const id = ins.run(url, now, trigger, score, JSON.stringify({ ...facts, text: undefined, psi: speed, stats, rules: h }), ai ? JSON.stringify(ai) : null,
      usage.input_tokens || 0, usage.output_tokens || 0, error).lastInsertRowid;
    return get(Number(id));
  }

  const shape = (r) => r && ({ ...r, facts: JSON.parse(r.facts || '{}'), ai: r.ai ? JSON.parse(r.ai) : null, costUsd: estimateUsd(r.input_tokens || 0, r.output_tokens || 0) });
  const get = (id) => shape(db.prepare('SELECT * FROM lp_audits WHERE id = ?').get(id));

  let running = null;
  function run({ trigger = 'manual', urls = null, now = Date.now() } = {}) {
    if (running) return running;
    running = (async () => {
      const list = urls?.length ? urls.map((url) => ({ url })) : pages(3, now);
      if (!list.length) throw new Error('Chưa có trang đích nào nhận click quảng cáo (cần gắn mã theo dõi t.js lên website).');
      const out = [];
      for (const p of list) out.push(await auditOne(p.url, trigger, now));
      return out;
    })().finally(() => { running = null; });
    return running;
  }

  function telegramText(list) {
    const icon = (s) => (s >= 75 ? '🟢' : s >= 50 ? '🟡' : '🔴');
    return [`🧭 <b>Chấm điểm trang đích tuần này</b>`, ...list.map((a) => {
      const fixes = (a.ai?.fixes || a.facts.rules?.issues || []).slice(0, 3).map((f, i) => `   ${i + 1}. ${esc(f.title)}`).join('\n');
      return `${a.error && a.score == null ? '⚠️' : icon(a.score)} <b>${esc(a.url.replace(/^https?:\/\//, ''))}</b>: ${a.score ?? '—'}/100${a.facts.psi?.score != null ? ` · tốc độ ĐT ${a.facts.psi.score}` : ''}\n${a.score == null ? '   ' + esc(a.error) : fixes}`;
    }), dashUrl() ? `${dashUrl()}/convert#trang-dich` : null].filter(Boolean).join('\n');
  }

  // Thứ Ba 9h (giờ VN) mỗi tuần — tránh trùng giờ với trợ lý AI sáng thứ Hai
  async function tick(now = Date.now()) {
    if (settings.get('lpWeekly') === '0') return null;
    const d = new Date(now + 7 * 3600_000);
    if (d.getUTCDay() !== 2 || d.getUTCHours() < 9) return null;
    const key = `lp|${vnDate(now)}`;
    if (db.prepare('SELECT 1 FROM alerts_sent WHERE key = ?').get(key)) return null;
    if (!pages(1, now).length) return null;
    db.prepare('INSERT INTO alerts_sent (key, at) VALUES (?,?)').run(key, now);
    const list = await run({ trigger: 'weekly', now });
    if (send) await send(telegramText(list)).catch(() => {});
    return list;
  }

  function status() {
    return {
      ai: !!apiKey(), weekly: settings.get('lpWeekly') !== '0', running: !!running, candidates: pages(5),
      latest: db.prepare('SELECT * FROM lp_audits WHERE id IN (SELECT MAX(id) FROM lp_audits GROUP BY url) ORDER BY created_at DESC LIMIT 10').all().map(shape),
      history: db.prepare('SELECT id, url, created_at, score, error FROM lp_audits ORDER BY id DESC LIMIT 30').all(),
    };
  }

  return { run, tick, status, get, pages, telegramText };
}
