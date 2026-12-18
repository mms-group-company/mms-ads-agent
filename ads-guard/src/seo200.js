// 🏆 Chấm điểm SEO theo 200 yếu tố xếp hạng của Google
// Tự đo được phần lớn yếu tố trên trang / kỹ thuật / toàn website (HTML, header, robots.txt, sitemap, PageSpeed,
// Search Console, GA4, giám sát website). Yếu tố không công cụ nào đo được từ ngoài (backlink, lịch sử tên miền,
// spam ngoài trang…) để người dùng tự đánh giá → điểm chỉ tính trên các yếu tố đã có kết quả, kèm độ phủ.
// Ra danh sách việc cần sửa xếp theo trọng số; có API key AI thì gợi ý viết lại title / mô tả / H1 / dàn ý.
import { claudeJson, estimateUsd } from './ai.js';
import { config } from './config.js';
import { safeFetch } from './safefetch.js';
import { publicUrl } from './adHealth.js';

const DAY = 86400_000;
const PSI = 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed';
const UA = 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36 AdsGuardSeo';
const BOT_UA = 'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
const vnDate = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);

export const GROUPS = {
  domain: 'Tên miền', page: 'Nội dung trên trang', tech: 'Kỹ thuật & tốc độ', site: 'Toàn website', links: 'Liên kết trỏ về (backlink)',
  user: 'Tương tác người dùng', algo: 'Thuật toán đặc biệt của Google', brand: 'Tín hiệu thương hiệu', spam: 'Spam trên trang', offspam: 'Spam ngoài trang',
};
export const STATUS = ['pass', 'warn', 'fail', 'na'];

// ---------- Tiện ích đọc HTML (không chạy JavaScript của trang) ----------
const decode = (s) => String(s || '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#(\d+);/g, (m, n) => { try { return String.fromCodePoint(Number(n)); } catch { return ' '; } });
const textOf = (h) => decode(String(h || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const all = (re, s) => [...String(s || '').matchAll(re)];
function attrs(s) {
  const o = {};
  for (const m of String(s || '').matchAll(/([\w:-]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) o[m[1].toLowerCase()] = decode(m[2] ?? m[3] ?? m[4] ?? '');
  return o;
}
const tags = (h, name) => all(new RegExp(`<${name}\\b([^>]*)>`, 'gi'), h).map((m) => attrs(m[1]));
// Bỏ dấu tiếng Việt, chữ thường, chỉ giữ chữ + số
export const nz = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, ' ').trim();
const abs = (href, base) => { try { return new URL(href, base).href; } catch { return null; } };
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

function jsonLd(h) {
  const types = new Set(), out = { types, dateModified: null, author: false, sameAs: [], rating: false, logo: false };
  const walk = (x) => {
    if (!x || typeof x !== 'object') return;
    if (Array.isArray(x)) { x.forEach(walk); return; }
    for (const t of [].concat(x['@type'] || [])) types.add(String(t));
    if (x.dateModified && !out.dateModified) out.dateModified = String(x.dateModified);
    if (x.author) out.author = true;
    if (x.sameAs) out.sameAs.push(...[].concat(x.sameAs).map(String));
    if (x.aggregateRating || x.review) out.rating = true;
    if (x.logo) out.logo = true;
    for (const v of Object.values(x)) if (v && typeof v === 'object') walk(v);
  };
  for (const m of all(/<script[^>]+type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi, h)) { try { walk(JSON.parse(m[1].trim())); } catch { /* JSON-LD lỗi: bỏ qua */ } }
  return out;
}

// Trích các dữ kiện cần cho 200 yếu tố từ 1 trang
export function seoFacts(html, url, headers = {}) {
  const h = String(html || '');
  const head = (/<head[\s\S]*?<\/head>/i.exec(h) || [''])[0];
  const clean = h.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
  const bodyHtml = clean.replace(/^[\s\S]*?<body[^>]*>/i, '');
  const text = textOf(bodyHtml);
  const words = text.split(' ').filter((w) => /\p{L}/u.test(w));
  const metas = tags(h, 'meta');
  const meta = (k) => (metas.find((m) => (m.name || m.property || '').toLowerCase() === k) || {}).content ?? null;
  const linkTags = tags(h, 'link');
  const pageHost = host(url);
  const links = all(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, clean).map((m) => {
    const a = attrs(m[1]), href = a.href ? abs(a.href, url) : null;
    return { href, text: textOf(m[2]), img: /<img\b/i.test(m[2]), rel: (a.rel || '').toLowerCase(), raw: a.href || '' };
  }).filter((l) => l.href);
  const web = links.filter((l) => /^https?:/i.test(l.href));
  const internal = web.filter((l) => host(l.href) === pageHost), external = web.filter((l) => host(l.href) !== pageHost);
  const imgs = tags(bodyHtml, 'img');
  const sentences = text.split(/[.!?…]+\s/).map((s) => s.trim().split(' ').filter(Boolean).length).filter((n) => n >= 3);
  const hx = (n) => all(new RegExp(`<h${n}\\b[^>]*>([\\s\\S]*?)<\\/h${n}>`, 'gi'), clean).map((m) => textOf(m[1])).filter(Boolean);
  const ld = jsonLd(h);
  const hidden = all(/<(div|p|span|section)\b[^>]*style\s*=\s*["'][^"']*(display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0|text-indent\s*:\s*-\d{3,})[^"']*["'][^>]*>([\s\S]*?)<\/\1>/gi, clean)
    .reduce((n, m) => n + textOf(m[3]).length, 0);
  const lower = text.toLowerCase(), hl = h.toLowerCase();
  const all404 = (re) => re.test(hl);
  return {
    url, bytes: Buffer.byteLength(h), doctype: /^\s*(<\?xml[^>]*>\s*)?<!doctype html/i.test(h),
    lang: (/<html\b[^>]*\blang\s*=\s*["']?([\w-]+)/i.exec(h) || [])[1] || null,
    charset: /<meta[^>]+charset\s*=\s*["']?utf-8/i.test(head) || /utf-8/i.test(headers['content-type'] || ''),
    title: textOf((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(h) || [])[1] || ''), titles: all(/<title[^>]*>/gi, head).length,
    description: meta('description'), keywordsMeta: meta('keywords'), robotsMeta: (meta('robots') || '') + ' ' + (meta('googlebot') || ''),
    viewport: !!meta('viewport'), ogTitle: !!meta('og:title'), ogImage: !!meta('og:image'), twitter: !!meta('twitter:card'),
    modifiedMeta: meta('article:modified_time') || meta('og:updated_time') || null,
    canonical: (linkTags.find((l) => (l.rel || '').toLowerCase() === 'canonical') || {}).href || null,
    hreflang: linkTags.filter((l) => (l.rel || '').toLowerCase() === 'alternate' && l.hreflang).length,
    favicon: linkTags.some((l) => /icon/i.test(l.rel || '')),
    stylesheets: tags(head, 'link').filter((l) => /stylesheet/i.test(l.rel || '') && !/print/i.test(l.media || '')).length,
    h1: hx(1), h2: hx(2), h3: hx(3), strong: all(/<(strong|b|em)\b[^>]*>([\s\S]*?)<\/\1>/gi, clean).map((m) => textOf(m[2])).filter(Boolean).slice(0, 50),
    text: text.slice(0, 20000), words: words.length, first100: words.slice(0, 100).join(' '),
    avgSentence: sentences.length ? Math.round(sentences.reduce((a, b) => a + b, 0) / sentences.length) : null,
    lists: all(/<(ul|ol)\b/gi, bodyHtml).length, tables: all(/<table\b/gi, bodyHtml).length,
    images: imgs.length, imagesNoAlt: imgs.filter((i) => !(i.alt || '').trim()).length, imgAlts: imgs.map((i) => i.alt || '').filter(Boolean),
    imagesNoSize: imgs.filter((i) => !i.width || !i.height).length, imagesLazy: imgs.filter((i) => i.loading === 'lazy').length + all(/<img\b[^>]*data-src\s*=/gi, bodyHtml).length,
    imagesModern: imgs.filter((i) => /\.(webp|avif)(\?|$)/i.test(i.src || '') || /webp|avif/i.test(i.srcset || '')).length + all(/<source\b[^>]*type\s*=\s*["']image\/(webp|avif)/gi, bodyHtml).length,
    imgNames: imgs.map((i) => ((i.src || '').split('?')[0].split('/').pop() || '')).filter(Boolean),
    video: /<video\b|youtube\.com\/embed|player\.vimeo|youtu\.be/i.test(h), iframes: tags(bodyHtml, 'iframe').length, plugins: /<(embed|object)\b[^>]*(\.swf|flash)/i.test(h),
    internal: internal.map((l) => ({ href: l.href, text: l.text, rel: l.rel, img: l.img })), external: external.map((l) => ({ href: l.href, text: l.text, rel: l.rel })),
    emptyLinks: web.filter((l) => !l.text && !l.img).length,
    mixed: /^https:/i.test(url) ? all(/<(img|script|iframe|source)\b[^>]*\bsrc\s*=\s*["']http:\/\//gi, h).length + all(/<link\b[^>]*href\s*=\s*["']http:\/\/[^"']+\.css/gi, h).length : 0,
    scripts: all(/<script\b/gi, h).length, ads: all(/adsbygoogle|googlesyndication|doubleclick\.net|<ins\b[^>]*class\s*=\s*["'][^"']*ads/gi, h).length,
    metaRefresh: (/<meta[^>]+http-equiv\s*=\s*["']?refresh["']?[^>]*content\s*=\s*["']([^"']*)/i.exec(h) || [])[1] || null,
    jsRedirect: /(window\.|document\.|top\.)?location(\.href)?\s*=\s*["']https?:\/\//i.test(h) || /location\.replace\(\s*["']https?:\/\//i.test(h),
    hiddenText: hidden, ld: { types: [...ld.types], dateModified: ld.dateModified, author: ld.author, sameAs: ld.sameAs.slice(0, 20), rating: ld.rating, logo: ld.logo },
    tel: /href\s*=\s*["']tel:/i.test(h), address: /(địa chỉ|dia chi|address|phường|quận|huyện|tp\.|thành phố)/i.test(text) || ld.types.has('PostalAddress'),
    authorMeta: !!meta('author') || /rel\s*=\s*["']author/i.test(h) || ld.author || /(tác giả|biên tập viên|người viết|written by)\s*[:：]/i.test(text),
    analytics: /googletagmanager\.com|google-analytics\.com|gtag\(/i.test(h), maps: /google\.[a-z.]+\/maps|maps\.google|goo\.gl\/maps|maps\.app\.goo\.gl/i.test(h),
    nav: /<nav\b/i.test(clean) || /role\s*=\s*["']navigation/i.test(clean),
    breadcrumb: ld.types.has('BreadcrumbList') || /class\s*=\s*["'][^"']*breadcrumb/i.test(clean),
    toc: /class\s*=\s*["'][^"']*(toc|table-of-contents|ez-toc|muc-luc)/i.test(clean) || /(mục lục|table of contents)/i.test(text.slice(0, 3000)),
    faqText: /(câu hỏi thường gặp|hỏi đáp|faq)/i.test(text),
    social: { facebook: all404(/facebook\.com\/(?!sharer|plugins|tr\b|dialog)/), zalo: all404(/zalo\.me|oa\.zalo/), youtube: all404(/youtube\.com\/(channel|c\/|@|user)/), linkedin: all404(/linkedin\.com\/(company|in)\//), tiktok: all404(/tiktok\.com\/@/) },
    bct: /online\.gov\.vn/i.test(h), license: /(mã số thuế|mst\s*[:：]|giấy phép|gpkd|giấy chứng nhận đăng ký)/i.test(lower),
    spamWords: [...new Set((lower.match(/\b(casino|nhà cái|nha cai|cá độ|ca do|cá cược|tài xỉu|tai xiu|viagra|cialis|xổ số lô đề|lô đề|slot game|bắn cá đổi thưởng|game bài đổi thưởng|porn|sex)\b/g) || []))],
    affiliate: external.filter((l) => /[?&](aff|affiliate|ref|utm_source=affiliate|aff_id|clickid)=|\/aff\/|accesstrade|shopee\.vn\/universal-link|s\.shopee|tiki\.vn\/.*\?.*(spid|aff)/i.test(l.href)),
  };
}

// ---------- Khớp từ khóa ----------
// 2 = có nguyên cụm, 1 = đủ các chữ nhưng tách rời, 0 = không có, null = chưa nhập từ khóa
function kwIn(s, kw) {
  if (!kw) return null;
  const t = ' ' + nz(s) + ' ';
  if (t.includes(' ' + kw + ' ')) return 2;
  const ws = kw.split(' ').filter((w) => w.length >= 2);
  return ws.length && ws.every((w) => t.includes(' ' + w + ' ')) ? 1 : 0;
}
const kwSlug = (kw) => (kw || '').replace(/ /g, '');
function density(text, kw) {
  if (!kw) return null;
  const t = ' ' + nz(text) + ' ', n = t.split(' ').filter(Boolean).length;
  if (!n) return 0;
  let c = 0, i = 0; const k = ' ' + kw + ' ';
  while ((i = t.indexOf(k, i)) >= 0) { c++; i += k.length - 1; }
  return c * kw.split(' ').length / n;
}
const P = (v) => ({ s: 'pass', v }), W = (v) => ({ s: 'warn', v }), F = (v) => ({ s: 'fail', v }), NA = (v) => ({ s: 'na', v });
const kwR = (k, where) => (k == null ? NA('Chưa nhập từ khóa chính') : k === 2 ? P(`Có cụm từ khóa trong ${where}`) : k === 1 ? W(`Có đủ các chữ nhưng không liền cụm trong ${where}`) : F(`Không có từ khóa trong ${where}`));
const ms = (v) => (v == null ? null : v >= 1000 ? (v / 1000).toFixed(1) + ' giây' : Math.round(v) + ' ms');
const pct = (x) => Math.round(x * 1000) / 10 + '%';
const range = (v, good, ok, label) => (v == null ? NA('Chưa có số liệu') : v <= good ? P(label) : v <= ok ? W(label) : F(label));
const rangeHi = (v, good, ok, label) => (v == null ? NA('Chưa có số liệu') : v >= good ? P(label) : v >= ok ? W(label) : F(label));
const yes = (c, okText, badText, soft = false) => (c ? P(okText) : soft ? W(badText) : F(badText));

// ---------- 200 yếu tố ----------
// [mã, nhóm, trọng số 1–3, tên, cách sửa, hàm kiểm tra (không có = tự đánh giá)]
const X = (id, g, w, name, fix, check) => ({ id, g, w, name, fix, check: check || null });
export const FACTORS = [
  // ===== Tên miền (10) =====
  X('d1', 'domain', 1, 'Tuổi tên miền', 'Tên miền lâu năm có lợi nhẹ. Giữ tên miền ổn định, không đổi tên miền khi không cần thiết.'),
  X('d2', 'domain', 1, 'Từ khóa trong tên miền', 'Không bắt buộc. Khi mở trang mới, ưu tiên tên thương hiệu dễ nhớ hơn là nhồi từ khóa vào tên miền.',
    (c) => (!c.kw ? NA('Chưa nhập từ khóa chính') : nz(c.u.hostname).replace(/ /g, '').includes(kwSlug(c.kw)) ? P('Tên miền chứa từ khóa') : c.kw.split(' ').some((w) => w.length >= 3 && nz(c.u.hostname).includes(w)) ? W('Tên miền chứa một phần từ khóa') : W('Tên miền không chứa từ khóa (ảnh hưởng nhỏ)'))),
  X('d3', 'domain', 1, 'Tên miền bắt đầu bằng từ khóa', 'Ảnh hưởng nhỏ — không cần đổi tên miền vì yếu tố này.',
    (c) => (!c.kw ? NA('Chưa nhập từ khóa chính') : nz(c.u.hostname.replace(/^www\./, '')).replace(/ /g, '').startsWith(kwSlug(c.kw).slice(0, 6)) ? P('Có') : W('Không (ảnh hưởng nhỏ)'))),
  X('d4', 'domain', 1, 'Thời hạn đăng ký tên miền dài', 'Gia hạn tên miền nhiều năm (2–5 năm) để thể hiện website nghiêm túc, tránh mất tên miền.'),
  X('d5', 'domain', 1, 'Từ khóa trong tên miền phụ (subdomain)', 'Chỉ áp dụng khi dùng subdomain. Đặt subdomain theo chủ đề (vd: dichvu.tenmien.vn).',
    (c) => { const p = c.u.hostname.replace(/^www\./, '').split('.'); if (p.length <= 2 || (p.length === 3 && /^(com|net|org|edu|gov)$/.test(p[1]))) return NA('Không dùng subdomain'); return kwIn(p[0], c.kw) ? P('Subdomain chứa từ khóa') : W('Subdomain không chứa từ khóa'); }),
  X('d6', 'domain', 2, 'Lịch sử tên miền sạch', 'Kiểm tra lịch sử tên miền trên web.archive.org; nếu từng là trang spam, gửi yêu cầu xem xét lại trong Search Console.'),
  X('d7', 'domain', 1, 'Tên miền khớp chính xác (EMD) có nội dung chất lượng', 'Nếu tên miền trùng từ khóa, nội dung phải thật sự chất lượng — Google hạ hạng EMD mỏng nội dung.'),
  X('d8', 'domain', 1, 'Thông tin chủ sở hữu tên miền minh bạch', 'Đăng ký tên miền đúng tên doanh nghiệp (tên miền .vn bắt buộc thông tin thật).'),
  X('d9', 'domain', 2, 'Chủ tên miền không có website bị phạt', 'Tránh dùng chung tài khoản / hosting với các website spam đã bị Google phạt.'),
  X('d10', 'domain', 1, 'Đuôi tên miền hợp thị trường (.vn cho Việt Nam)', 'Nhắm khách Việt Nam: .vn / .com.vn có lợi cho tìm kiếm tại Việt Nam; .com vẫn ổn nếu đặt quốc gia trong Search Console.',
    (c) => (/\.vn$/i.test(c.u.hostname) ? P('Đuôi .vn') : W(`Đuôi .${c.u.hostname.split('.').pop()} — nên đặt quốc gia mục tiêu & nội dung tiếng Việt`))),

  // ===== Nội dung trên trang (52) =====
  X('p1', 'page', 3, 'Từ khóa trong thẻ title', 'Đưa từ khóa chính vào thẻ <title>, càng gần đầu càng tốt.', (c) => kwR(kwIn(c.f.title, c.kw), 'title')),
  X('p2', 'page', 1, 'Title bắt đầu bằng từ khóa', 'Đặt từ khóa ở đầu title, vd: "Từ khóa – Lợi ích | Thương hiệu".',
    (c) => (!c.kw ? NA('Chưa nhập từ khóa chính') : nz(c.f.title).startsWith(c.kw) ? P('Có') : kwIn(nz(c.f.title).split(' ').slice(0, c.kw.split(' ').length + 3).join(' '), c.kw) ? P('Từ khóa nằm ở đầu title') : W('Từ khóa không nằm đầu title'))),
  X('p3', 'page', 2, 'Độ dài title 30–65 ký tự', 'Viết title 50–60 ký tự: đủ ý, không bị Google cắt.',
    (c) => { const n = [...c.f.title].length; return !n ? F('Thiếu thẻ title') : n >= 30 && n <= 65 ? P(`${n} ký tự`) : n < 15 || n > 90 ? F(`${n} ký tự`) : W(`${n} ký tự`); }),
  X('p4', 'page', 2, 'Có meta description', 'Thêm <meta name="description"> tóm tắt lợi ích + lời kêu gọi hành động.', (c) => yes(c.f.description && c.f.description.trim(), 'Có', 'Thiếu meta description')),
  X('p5', 'page', 1, 'Độ dài meta description 70–160 ký tự', 'Viết mô tả 120–155 ký tự.',
    (c) => { const n = [...(c.f.description || '').trim()].length; return !n ? F('Thiếu') : n >= 70 && n <= 160 ? P(`${n} ký tự`) : W(`${n} ký tự`); }),
  X('p6', 'page', 1, 'Từ khóa trong meta description', 'Đưa từ khóa vào mô tả — Google in đậm từ khóa, tăng tỷ lệ click.', (c) => (c.f.description ? kwR(kwIn(c.f.description, c.kw), 'mô tả') : F('Thiếu meta description'))),
  X('p7', 'page', 2, 'Có đúng 1 thẻ H1', 'Mỗi trang 1 thẻ H1 duy nhất nêu chủ đề chính.', (c) => (c.f.h1.length === 1 ? P('1 thẻ H1') : !c.f.h1.length ? F('Không có H1') : W(`${c.f.h1.length} thẻ H1`))),
  X('p8', 'page', 3, 'Từ khóa trong H1', 'Viết H1 chứa từ khóa chính + lợi ích.', (c) => (c.f.h1.length ? kwR(kwIn(c.f.h1.join(' '), c.kw), 'H1') : F('Không có H1'))),
  X('p9', 'page', 1, 'Từ khóa (hoặc biến thể) trong H2/H3', 'Dùng từ khóa / biến thể trong ít nhất 1 tiêu đề phụ H2/H3.', (c) => kwR(kwIn([...c.f.h2, ...c.f.h3].join(' '), c.kw), 'H2/H3')),
  X('p10', 'page', 1, 'Nội dung chia mục bằng H2', 'Chia nội dung thành các mục có tiêu đề H2 (ít nhất 2–3 mục).', (c) => (c.f.h2.length >= 2 ? P(`${c.f.h2.length} thẻ H2`) : c.f.h2.length ? W('1 thẻ H2') : F('Không có H2'))),
  X('p11', 'page', 2, 'Từ khóa trong 100 từ đầu', 'Nhắc từ khóa chính ngay đoạn mở đầu.', (c) => kwR(kwIn(c.f.first100, c.kw), '100 từ đầu')),
  X('p12', 'page', 1, 'Mật độ từ khóa tự nhiên (0,3–3%)', 'Nhắc từ khóa vừa đủ, dùng thêm từ đồng nghĩa; không lặp quá nhiều.',
    (c) => { const d = density(c.f.text, c.kw); return d == null ? NA('Chưa nhập từ khóa chính') : d >= 0.003 && d <= 0.03 ? P(pct(d)) : d > 0.04 ? F(pct(d) + ' — quá dày') : W(pct(d)); }),
  X('p13', 'page', 2, 'Độ dài nội dung đủ sâu (≥ 600 từ)', 'Bổ sung nội dung hữu ích: quy trình, bảng giá, câu hỏi thường gặp, dự án đã làm… (trang dịch vụ nên ≥ 800 từ).',
    (c) => (c.f.words >= 600 ? P(`${c.f.words} từ`) : c.f.words >= 300 ? W(`${c.f.words} từ`) : F(`${c.f.words} từ`))),
  X('p14', 'page', 1, 'Mục lục cho bài dài', 'Bài trên 1.500 từ nên có mục lục liên kết tới các mục (Google có thể hiện link nhảy mục).',
    (c) => (c.f.words < 1500 ? NA('Bài chưa đủ dài để cần mục lục') : yes(c.f.toc, 'Có mục lục', 'Chưa có mục lục', true))),
  X('p15', 'page', 2, 'Dùng từ khóa liên quan (ngữ nghĩa)', 'Dùng các từ khóa liên quan Google gợi ý ("Mọi người cũng hỏi", "Tìm kiếm liên quan") trong nội dung.'),
  X('p16', 'page', 2, 'Nội dung bao quát đủ chủ đề', 'So với 3 trang đứng đầu: bổ sung các ý họ có mà trang mình thiếu.'),
  X('p17', 'page', 3, 'Nội dung độc nhất, không sao chép', 'Viết nội dung riêng; không copy mô tả nhà cung cấp / trang khác. Kiểm tra bằng công cụ chống trùng lặp.'),
  X('p18', 'page', 2, 'Có thẻ canonical', 'Thêm <link rel="canonical" href="địa chỉ chuẩn của trang">.', (c) => yes(c.f.canonical, 'Có canonical', 'Thiếu canonical', true)),
  X('p19', 'page', 2, 'Canonical trỏ đúng trang', 'Canonical nên trỏ về chính trang này (cùng tên miền, cùng đường dẫn).',
    (c) => { if (!c.f.canonical) return NA('Không có canonical'); const a = abs(c.f.canonical, c.finalUrl); if (!a) return F('Canonical sai định dạng'); const same = a.replace(/[#?].*$/, '').replace(/\/$/, '') === c.finalUrl.replace(/[#?].*$/, '').replace(/\/$/, ''); return same ? P('Trỏ về chính trang') : host(a) !== host(c.finalUrl) ? F(`Trỏ sang tên miền khác: ${a}`) : W(`Trỏ sang trang khác: ${a}`); }),
  X('p20', 'page', 1, 'Ảnh có mô tả (alt)', 'Thêm alt mô tả nội dung ảnh cho mọi ảnh.',
    (c) => (!c.f.images ? NA('Không có ảnh') : c.f.imagesNoAlt === 0 ? P(`${c.f.images} ảnh đều có alt`) : c.f.imagesNoAlt / c.f.images <= 0.3 ? W(`${c.f.imagesNoAlt}/${c.f.images} ảnh thiếu alt`) : F(`${c.f.imagesNoAlt}/${c.f.images} ảnh thiếu alt`))),
  X('p21', 'page', 1, 'Từ khóa trong alt ảnh', 'Ảnh chính nên có alt chứa từ khóa (tự nhiên, không nhồi).', (c) => (!c.f.images ? NA('Không có ảnh') : kwR(kwIn(c.f.imgAlts.join(' | '), c.kw), 'alt ảnh'))),
  X('p22', 'page', 1, 'Ảnh khai báo kích thước (width/height)', 'Ghi width & height cho ảnh để trang không bị nhảy khi tải (giảm CLS).',
    (c) => (!c.f.images ? NA('Không có ảnh') : c.f.imagesNoSize / c.f.images <= 0.2 ? P(`${c.f.images - c.f.imagesNoSize}/${c.f.images} ảnh có kích thước`) : W(`${c.f.imagesNoSize}/${c.f.images} ảnh thiếu kích thước`))),
  X('p23', 'page', 1, 'Ảnh tải chậm (lazy-load)', 'Thêm loading="lazy" cho ảnh phía dưới màn hình đầu.',
    (c) => (c.f.images < 4 ? NA('Ít ảnh') : c.f.imagesLazy ? P(`${c.f.imagesLazy} ảnh lazy-load`) : W('Chưa có ảnh nào lazy-load'))),
  X('p24', 'page', 1, 'Ảnh định dạng nhẹ (WebP / AVIF)', 'Chuyển ảnh sang WebP (giảm 25–35% dung lượng).',
    (c) => (c.f.images < 2 ? NA('Ít ảnh') : c.f.imagesModern ? P(`${c.f.imagesModern} ảnh WebP/AVIF`) : W('Chưa dùng WebP/AVIF'))),
  X('p25', 'page', 1, 'Có ngày cập nhật nội dung', 'Ghi dateModified trong dữ liệu cấu trúc / article:modified_time.',
    (c) => (c.modified ? P('Cập nhật: ' + vnDate(c.modified)) : W('Không thấy ngày cập nhật'))),
  X('p26', 'page', 1, 'Nội dung được cập nhật trong 12 tháng', 'Rà soát và cập nhật nội dung (giá, năm, số liệu) ít nhất mỗi năm.',
    (c) => (!c.modified ? NA('Không rõ ngày cập nhật') : c.now - c.modified <= 365 * DAY ? P(vnDate(c.modified)) : c.now - c.modified <= 730 * DAY ? W(vnDate(c.modified)) : F(vnDate(c.modified)))),
  X('p27', 'page', 1, 'Có link ra nguồn uy tín', 'Dẫn link tới nguồn tham khảo uy tín (cơ quan nhà nước, hiệp hội, báo lớn) khi trích số liệu.',
    (c) => (c.f.external.filter((l) => !/facebook|zalo|youtube|tiktok|instagram|twitter|linkedin|google\.(com|vn)\/maps/i.test(l.href)).length ? P('Có link ra ngoài') : W('Không có link tham khảo ra ngoài'))),
  X('p28', 'page', 1, 'Số link ra ngoài hợp lý (≤ 100)', 'Bớt link ra ngoài không cần thiết.', (c) => (c.f.external.length <= 100 ? P(`${c.f.external.length} link`) : W(`${c.f.external.length} link`))),
  X('p29', 'page', 1, 'Chính tả & ngữ pháp chuẩn', 'Soát lỗi chính tả, gõ đủ dấu tiếng Việt.'),
  X('p30', 'page', 1, 'Có hình ảnh / video minh họa', 'Thêm ảnh thật (sản phẩm, đội ngũ, dự án) hoặc video ngắn.',
    (c) => (c.f.video ? P('Có video') : c.f.images >= 3 ? P(`${c.f.images} ảnh`) : c.f.images ? W(`${c.f.images} ảnh`) : F('Không có ảnh / video'))),
  X('p31', 'page', 2, 'Liên kết nội bộ từ trang (≥ 3)', 'Thêm link tới các trang dịch vụ / bài viết liên quan trên website.',
    (c) => { const n = new Set(c.f.internal.map((l) => l.href.replace(/#.*$/, ''))).size; return n >= 10 ? P(`${n} link nội bộ`) : n >= 3 ? W(`${n} link nội bộ`) : F(`${n} link nội bộ`); }),
  X('p32', 'page', 1, 'Chữ của link nội bộ mô tả rõ', 'Thay "xem thêm", "click here", "tại đây" bằng chữ mô tả trang đích (vd: "bảng giá thiết kế web").',
    (c) => { const L = c.f.internal.filter((l) => l.text); if (!L.length) return NA('Không có link nội bộ có chữ'); const g = L.filter((l) => /^(xem thêm|chi tiết|tại đây|click here|read more|xem ngay|bấm vào đây|here|more|link)$/i.test(l.text.trim())).length; return g / L.length <= 0.2 ? P(`${g}/${L.length} link chữ chung chung`) : W(`${g}/${L.length} link chữ chung chung`); }),
  X('p33', 'page', 2, 'Không có link nội bộ hỏng', 'Sửa hoặc bỏ các link trả lỗi 404/5xx.',
    (c) => (!c.broken?.checked ? NA('Chưa kiểm tra được') : !c.broken.bad.length ? P(`Đã thử ${c.broken.checked} link, không lỗi`) : F(`${c.broken.bad.length}/${c.broken.checked} link lỗi: ${c.broken.bad.slice(0, 3).map((b) => `${b.url} (${b.status})`).join(', ')}`))),
  X('p34', 'page', 1, 'Dễ đọc (câu trung bình ≤ 25 từ)', 'Viết câu ngắn, đoạn 2–4 câu, dùng gạch đầu dòng.',
    (c) => (c.f.avgSentence == null ? NA('Không đủ nội dung') : c.f.avgSentence <= 25 ? P(`${c.f.avgSentence} từ/câu`) : c.f.avgSentence <= 35 ? W(`${c.f.avgSentence} từ/câu`) : F(`${c.f.avgSentence} từ/câu`))),
  X('p35', 'page', 1, 'Link tiếp thị liên kết gắn rel="sponsored"', 'Gắn rel="sponsored nofollow" cho link affiliate / quảng cáo.',
    (c) => { const a = c.f.affiliate; if (!a.length) return NA('Không có link tiếp thị'); const bad = a.filter((l) => !/sponsored|nofollow/.test(l.rel)).length; return bad ? W(`${bad}/${a.length} link chưa gắn sponsored`) : P('Đã gắn'); }),
  X('p36', 'page', 1, 'HTML chuẩn (DOCTYPE, UTF-8, 1 thẻ title)', 'Khai báo <!DOCTYPE html>, <meta charset="utf-8">, chỉ 1 thẻ <title>.',
    (c) => { const e = [!c.f.doctype && 'thiếu DOCTYPE', !c.f.charset && 'thiếu khai báo UTF-8', c.f.titles > 1 && `${c.f.titles} thẻ title`].filter(Boolean); return e.length ? W(e.join(', ')) : P('Đạt'); }),
  X('p37', 'page', 1, 'Địa chỉ trang ngắn (≤ 75 ký tự)', 'Rút gọn đường dẫn: bỏ ngày tháng, số ID, từ thừa.',
    (c) => { const n = c.finalUrl.replace(/^https?:\/\/[^/]+/, '').length; return n <= 75 ? P(`${n} ký tự`) : n <= 115 ? W(`${n} ký tự`) : F(`${n} ký tự`); }),
  X('p38', 'page', 1, 'Đường dẫn không quá sâu (≤ 3 cấp)', 'Đưa trang quan trọng lên gần trang chủ: /dich-vu/ten-dich-vu.',
    (c) => { const n = c.u.pathname.split('/').filter(Boolean).length; return n <= 3 ? P(`${n} cấp`) : W(`${n} cấp`); }),
  X('p39', 'page', 2, 'Từ khóa trong địa chỉ trang', 'Đặt đường dẫn chứa từ khóa không dấu, nối bằng gạch ngang (vd: /thiet-ke-website). Đổi URL cũ thì nhớ chuyển hướng 301.',
    (c) => (!c.kw ? NA('Chưa nhập từ khóa chính') : c.u.pathname === '/' ? NA('Trang chủ') : kwR(kwIn(decodeURIComponent(c.u.pathname).replace(/[-_/]/g, ' '), c.kw), 'URL'))),
  X('p40', 'page', 1, 'Địa chỉ trang thân thiện', 'Dùng chữ thường không dấu, gạch ngang; tránh tham số ?id=, gạch dưới, chữ hoa.',
    (c) => { const e = [/[A-Z]/.test(c.u.pathname) && 'có chữ hoa', /_/.test(c.u.pathname) && 'có gạch dưới', /%[0-9A-F]{2}/i.test(c.u.pathname) && 'có ký tự mã hóa (dấu tiếng Việt)', c.u.search && 'có tham số ?'].filter(Boolean); return e.length ? W(e.join(', ')) : P('Đạt'); }),
  X('p41', 'page', 1, 'Trích dẫn nguồn / tài liệu tham khảo', 'Ghi nguồn cho số liệu, quy định, nghiên cứu được nhắc tới.'),
  X('p42', 'page', 1, 'Dùng danh sách gạch đầu dòng', 'Trình bày lợi ích, quy trình, bảng giá bằng danh sách — dễ đọc và dễ lên đoạn trích nổi bật.',
    (c) => (c.f.lists ? P(`${c.f.lists} danh sách`) : W('Không có danh sách'))),
  X('p43', 'page', 1, 'Trang có trong sitemap', 'Thêm trang vào sitemap.xml (plugin SEO thường tự làm).',
    (c) => (!c.sitemap?.ok ? NA('Không đọc được sitemap') : c.sitemap.has ? P('Có trong sitemap') : c.sitemap.partial ? NA(`Sitemap lớn (${c.sitemap.count} URL), không tìm hết được`) : W('Không thấy trang trong sitemap'))),
  X('p44', 'page', 2, 'Có dữ liệu có cấu trúc (schema.org)', 'Thêm JSON-LD phù hợp: Organization / LocalBusiness / Service / Article / Product / FAQPage.',
    (c) => (c.f.ld.types.length ? P(c.f.ld.types.slice(0, 6).join(', ')) : F('Không có JSON-LD'))),
  X('p45', 'page', 1, 'Open Graph (ảnh & tiêu đề khi chia sẻ)', 'Thêm og:title, og:description, og:image (1200×630) để chia sẻ Facebook / Zalo đẹp.',
    (c) => (c.f.ogTitle && c.f.ogImage ? P('Có og:title, og:image') : c.f.ogTitle || c.f.ogImage ? W('Thiếu ' + (c.f.ogTitle ? 'og:image' : 'og:title')) : F('Không có Open Graph'))),
  X('p46', 'page', 1, 'Thẻ ngôn ngữ trang (lang)', 'Thêm <html lang="vi">.', (c) => (!c.f.lang ? W('Thiếu lang') : /^vi/i.test(c.f.lang) || !c.vietnamese ? P(`lang="${c.f.lang}"`) : W(`lang="${c.f.lang}" nhưng nội dung tiếng Việt`))),
  X('p47', 'page', 1, 'hreflang cho website nhiều ngôn ngữ', 'Nếu có bản tiếng Anh / ngôn ngữ khác: khai báo <link rel="alternate" hreflang="...">.',
    (c) => (c.f.hreflang ? P(`${c.f.hreflang} thẻ hreflang`) : NA('Website 1 ngôn ngữ'))),
  X('p48', 'page', 3, 'Trang cho phép Google lập chỉ mục (không noindex)', 'Bỏ "noindex" trong thẻ meta robots / header X-Robots-Tag.',
    (c) => (/noindex/i.test(c.f.robotsMeta + ' ' + (c.headers['x-robots-tag'] || '')) ? F('Đang bị noindex') : P('Cho phép lập chỉ mục'))),
  X('p49', 'page', 3, 'Không bị robots.txt chặn', 'Sửa robots.txt: bỏ dòng Disallow chặn trang này.',
    (c) => (!c.robots?.ok ? NA('Không có robots.txt') : c.robots.blocked ? F(`Bị chặn bởi: Disallow: ${c.robots.blocked}`) : P('Không bị chặn'))),
  X('p50', 'page', 1, 'Thông tin tác giả / chuyên gia (E-E-A-T)', 'Ghi tên, chức danh, kinh nghiệm của người viết / chuyên gia duyệt nội dung.',
    (c) => yes(c.f.authorMeta, 'Có thông tin tác giả', 'Không thấy thông tin tác giả', true)),
  X('p51', 'page', 1, 'Breadcrumb (đường dẫn điều hướng)', 'Thêm breadcrumb + schema BreadcrumbList (Trang chủ › Dịch vụ › …).',
    (c) => (c.u.pathname === '/' ? NA('Trang chủ') : yes(c.f.breadcrumb, 'Có breadcrumb', 'Chưa có breadcrumb', true))),
  X('p52', 'page', 2, 'Nội dung chính có sẵn trong HTML (không chờ JavaScript)', 'Dùng render phía máy chủ (SSR) / trang tĩnh để Google đọc được nội dung ngay.',
    (c) => (c.f.words >= 150 ? P(`${c.f.words} từ trong HTML`) : c.f.scripts > 10 ? F(`Chỉ ${c.f.words} từ trong HTML — nội dung có thể tạo bằng JavaScript`) : W(`Chỉ ${c.f.words} từ`))),

  // ===== Kỹ thuật & tốc độ (24) =====
  X('t1', 'tech', 3, 'Dùng HTTPS', 'Cài SSL (miễn phí Let\'s Encrypt / Cloudflare).', (c) => yes(c.finalUrl.startsWith('https:'), 'HTTPS', 'Chưa dùng HTTPS')),
  X('t2', 'tech', 2, 'http:// tự chuyển sang https://', 'Cài chuyển hướng 301 từ http sang https cho toàn website.',
    (c) => (!c.finalUrl.startsWith('https:') ? F('Chưa có HTTPS') : !c.httpRedirect ? NA('Không kiểm tra được') : [301, 308].includes(c.httpRedirect.status) && /^https:/i.test(c.httpRedirect.location || '') ? P(`${c.httpRedirect.status} → https`) : [302, 307].includes(c.httpRedirect.status) ? W(`Chuyển hướng tạm ${c.httpRedirect.status}, nên dùng 301`) : F(`http:// trả ${c.httpRedirect.status || 'lỗi'}, không chuyển sang https`))),
  X('t3', 'tech', 1, 'Bật HSTS', 'Thêm header Strict-Transport-Security: max-age=31536000.', (c) => (!c.finalUrl.startsWith('https:') ? NA('Chưa có HTTPS') : yes(c.headers['strict-transport-security'], 'Có HSTS', 'Chưa có HSTS', true))),
  X('t4', 'tech', 1, 'Thống nhất có www / không www', 'Chọn 1 dạng và chuyển hướng 301 dạng còn lại về đó.',
    (c) => (!c.wwwAlt ? NA('Không kiểm tra được') : c.wwwAlt.error ? NA('Dạng còn lại không truy cập được') : [301, 308].includes(c.wwwAlt.status) && host(abs(c.wwwAlt.location || '', c.wwwAlt.url) || '') === host(c.finalUrl) ? P('Đã chuyển hướng 301') : [302, 307].includes(c.wwwAlt.status) ? W('Chuyển hướng tạm, nên dùng 301') : c.wwwAlt.status === 200 ? F(`${c.wwwAlt.url} vẫn mở được riêng → trùng nội dung`) : NA(`Trả mã ${c.wwwAlt.status}`))),
  X('t5', 'tech', 3, 'Điểm tốc độ PageSpeed trên điện thoại', 'Nén ảnh WebP, bỏ plugin/script thừa, bật cache & CDN. Mục tiêu ≥ 50, tốt ≥ 90.',
    (c) => rangeHi(c.psi?.performance, 90, 50, c.psi?.performance != null ? `${c.psi.performance}/100` : '')),
  X('t6', 'tech', 2, 'LCP — nội dung chính hiện ≤ 2,5 giây', 'Tối ưu ảnh lớn đầu trang (nén, preload), máy chủ nhanh hơn.', (c) => range(c.psi?.lcp, 2500, 4000, ms(c.psi?.lcp))),
  X('t7', 'tech', 2, 'CLS — trang không nhảy bố cục (≤ 0,1)', 'Khai báo kích thước ảnh / khung quảng cáo, tránh chèn nội dung phía trên khi đang tải.', (c) => range(c.psi?.cls, 0.1, 0.25, c.psi?.cls != null ? String(Math.round(c.psi.cls * 1000) / 1000) : '')),
  X('t8', 'tech', 2, 'Phản hồi thao tác nhanh (TBT ≤ 200 ms)', 'Giảm JavaScript nặng, trì hoãn script bên thứ ba (chat, pixel).', (c) => range(c.psi?.tbt, 200, 600, ms(c.psi?.tbt))),
  X('t9', 'tech', 2, 'Máy chủ phản hồi nhanh (≤ 800 ms)', 'Nâng hosting, bật cache trang (LiteSpeed Cache, WP Rocket…), dùng CDN.', (c) => range(c.ttfb, 800, 1800, ms(c.ttfb))),
  X('t10', 'tech', 1, 'Nén gzip / brotli', 'Bật nén gzip hoặc brotli trên máy chủ / CDN.',
    (c) => (/gzip|br|deflate|zstd/i.test(c.headers['content-encoding'] || '') ? P(c.headers['content-encoding']) : W('Không thấy nén (hoặc máy chủ không báo)'))),
  X('t11', 'tech', 1, 'Có cấu hình bộ nhớ đệm (cache)', 'Đặt Cache-Control cho trang & tài nguyên tĩnh.',
    (c) => (c.headers['cache-control'] && !/no-store/i.test(c.headers['cache-control']) ? P(c.headers['cache-control']) : c.headers['cf-cache-status'] || c.headers['x-cache'] ? P('Có CDN cache') : W(c.headers['cache-control'] || 'Không có Cache-Control'))),
  X('t12', 'tech', 1, 'Dung lượng HTML nhẹ (≤ 500 KB)', 'Bỏ mã thừa, CSS/JS nội tuyến lớn, slider nặng.',
    (c) => (c.f.bytes <= 500_000 ? P(Math.round(c.f.bytes / 1024) + ' KB') : c.f.bytes <= 1_500_000 ? W(Math.round(c.f.bytes / 1024) + ' KB') : F(Math.round(c.f.bytes / 1024) + ' KB'))),
  X('t13', 'tech', 1, 'Không quá nhiều script (≤ 30)', 'Gỡ plugin / mã theo dõi không dùng; gộp & trì hoãn script.', (c) => (c.f.scripts <= 30 ? P(`${c.f.scripts} script`) : c.f.scripts <= 60 ? W(`${c.f.scripts} script`) : F(`${c.f.scripts} script`))),
  X('t14', 'tech', 3, 'Tối ưu cho điện thoại (viewport)', 'Thêm <meta name="viewport" content="width=device-width, initial-scale=1"> và giao diện responsive.', (c) => yes(c.f.viewport, 'Có viewport', 'Thiếu thẻ viewport')),
  X('t15', 'tech', 1, 'Ít file CSS chặn hiển thị (≤ 5)', 'Gộp CSS, nhúng CSS quan trọng, tải phần còn lại sau.', (c) => (c.f.stylesheets <= 5 ? P(`${c.f.stylesheets} file CSS`) : W(`${c.f.stylesheets} file CSS`))),
  X('t16', 'tech', 1, 'Không chuỗi chuyển hướng dài', 'Link thẳng tới địa chỉ cuối cùng; tối đa 1 lần chuyển hướng.',
    (c) => (c.redirects === 0 ? P('Không chuyển hướng') : c.redirects === 1 ? P('1 lần chuyển hướng') : c.redirects <= 3 ? W(`${c.redirects} lần chuyển hướng`) : F(`${c.redirects} lần chuyển hướng`))),
  X('t17', 'tech', 3, 'Trang trả mã 200', 'Trang phải mở được (mã 200).', (c) => (c.status === 200 ? P('200') : F(String(c.status)))),
  X('t18', 'tech', 1, 'Trang không tồn tại trả đúng mã 404', 'Cấu hình máy chủ trả mã 404 cho trang không tồn tại (tránh "soft 404").',
    (c) => (c.notFound == null ? NA('Không kiểm tra được') : [404, 410].includes(c.notFound) ? P(String(c.notFound)) : W(`Trả mã ${c.notFound}`))),
  X('t19', 'tech', 1, 'Không có nội dung hỗn hợp (http trong trang https)', 'Đổi mọi ảnh / script / CSS sang https://.',
    (c) => (!c.finalUrl.startsWith('https:') ? NA('Chưa có HTTPS') : c.f.mixed ? W(`${c.f.mixed} tài nguyên http://`) : P('Không có'))),
  X('t20', 'tech', 1, 'Điểm SEO kỹ thuật Lighthouse ≥ 90', 'Xem chi tiết mục SEO trong PageSpeed Insights và sửa các lỗi được liệt kê.', (c) => rangeHi(c.psi?.seo, 90, 70, c.psi?.seo != null ? `${c.psi.seo}/100` : '')),
  X('t21', 'tech', 1, 'Điểm khả năng truy cập (Accessibility) ≥ 80', 'Độ tương phản chữ, nhãn nút, alt ảnh, cỡ chữ.', (c) => rangeHi(c.psi?.accessibility, 90, 70, c.psi?.accessibility != null ? `${c.psi.accessibility}/100` : '')),
  X('t22', 'tech', 1, 'Điểm thực hành tốt (Best Practices) ≥ 80', 'Sửa lỗi console, thư viện cũ có lỗ hổng, ảnh sai tỉ lệ.', (c) => rangeHi(c.psi?.bestPractices, 90, 70, c.psi?.bestPractices != null ? `${c.psi.bestPractices}/100` : '')),
  X('t23', 'tech', 1, 'FCP — hiện nội dung đầu tiên ≤ 1,8 giây', 'Giảm CSS/JS chặn hiển thị, dùng font hệ thống hoặc font-display: swap.', (c) => range(c.psi?.fcp, 1800, 3000, ms(c.psi?.fcp))),
  X('t24', 'tech', 1, 'Không dùng Flash / plugin lỗi thời', 'Thay Flash / <embed> bằng HTML5.', (c) => (c.f.plugins ? F('Có Flash / plugin') : P('Không có'))),

  // ===== Toàn website (19) =====
  X('s1', 'site', 2, 'Có robots.txt', 'Tạo /robots.txt (cho phép Google, khai báo sitemap).', (c) => (c.robots?.ok ? P('Có') : W('Không có robots.txt'))),
  X('s2', 'site', 2, 'Có sitemap.xml', 'Tạo sitemap.xml (Yoast / Rank Math tự tạo) và gửi trong Search Console.', (c) => (c.sitemap?.ok ? P(`${c.sitemap.url} (${c.sitemap.count} URL)`) : F('Không tìm thấy sitemap'))),
  X('s3', 'site', 1, 'Khai báo sitemap trong robots.txt', 'Thêm dòng "Sitemap: https://tenmien/sitemap.xml" vào robots.txt.', (c) => (!c.robots?.ok ? NA('Không có robots.txt') : c.robots.sitemaps.length ? P('Có') : W('Chưa khai báo'))),
  X('s4', 'site', 1, 'Website đủ nhiều trang nội dung (≥ 10)', 'Viết thêm trang dịch vụ, bài hướng dẫn, dự án để phủ nhiều từ khóa.',
    (c) => (!c.sitemap?.ok ? NA('Không đọc được sitemap') : c.sitemap.count >= 10 ? P(`${c.sitemap.count} URL`) : W(`${c.sitemap.count} URL`))),
  X('s5', 'site', 1, 'Có trang Giới thiệu', 'Tạo trang Giới thiệu: lịch sử, đội ngũ, năng lực, giấy phép.',
    (c) => yes(c.f.internal.some((l) => /gioi-thieu|about|ve-chung-toi/i.test(l.href) || /giới thiệu|về chúng tôi|about/i.test(l.text)), 'Có', 'Không thấy link trang Giới thiệu', true)),
  X('s6', 'site', 2, 'Có trang Liên hệ', 'Tạo trang Liên hệ có địa chỉ, SĐT, bản đồ, form.',
    (c) => yes(c.f.internal.some((l) => /lien-he|contact/i.test(l.href) || /^liên hệ|contact/i.test(l.text)), 'Có', 'Không thấy link trang Liên hệ', true)),
  X('s7', 'site', 1, 'Có Chính sách bảo mật', 'Thêm trang Chính sách bảo mật (bắt buộc theo Luật Bảo vệ dữ liệu cá nhân 91/2025 khi thu thập thông tin khách).',
    (c) => yes(c.f.internal.some((l) => /bao-mat|privacy|chinh-sach/i.test(l.href) || /bảo mật|privacy/i.test(l.text)), 'Có', 'Không thấy', true)),
  X('s8', 'site', 1, 'Có Điều khoản sử dụng', 'Thêm trang Điều khoản / Chính sách đổi trả – bảo hành.',
    (c) => yes(c.f.internal.some((l) => /dieu-khoan|terms|doi-tra|bao-hanh/i.test(l.href) || /điều khoản|terms|đổi trả|bảo hành/i.test(l.text)), 'Có', 'Không thấy', true)),
  X('s9', 'site', 2, 'Có tên – địa chỉ – số điện thoại (NAP)', 'Ghi rõ tên doanh nghiệp, địa chỉ, SĐT bấm gọi được ở chân trang.',
    (c) => (c.f.tel && c.f.address ? P('Có SĐT và địa chỉ') : c.f.tel || c.f.address ? W(c.f.tel ? 'Thiếu địa chỉ' : 'Thiếu SĐT bấm gọi') : F('Không có'))),
  X('s10', 'site', 2, 'Title không trùng giữa các trang', 'Mỗi trang 1 title riêng.',
    (c) => { const S = c.sample.filter((x) => x.title); if (S.length < 2) return NA('Không đủ trang mẫu'); const d = S.length - new Set(S.map((x) => x.title)).size; return !d ? P(`${S.length} trang mẫu, không trùng`) : W(`${d} title trùng trong ${S.length} trang mẫu`); }),
  X('s11', 'site', 1, 'Mô tả (meta description) không trùng', 'Viết mô tả riêng cho từng trang.',
    (c) => { const S = c.sample.filter((x) => x.desc); if (S.length < 2) return NA('Không đủ trang mẫu'); const d = S.length - new Set(S.map((x) => x.desc)).size; return !d ? P(`${S.length} trang mẫu, không trùng`) : W(`${d} mô tả trùng trong ${S.length} trang mẫu`); }),
  X('s12', 'site', 1, 'Có menu điều hướng rõ ràng', 'Dùng thẻ <nav> với menu tới các trang chính.', (c) => yes(c.f.nav, 'Có <nav>', 'Không thấy menu <nav>', true)),
  X('s13', 'site', 1, 'Website cập nhật thường xuyên (90 ngày)', 'Đăng bài / cập nhật trang đều đặn mỗi tháng.',
    (c) => (!c.sitemap?.lastmod ? NA('Sitemap không ghi lastmod') : c.now - c.sitemap.lastmod <= 90 * DAY ? P('Cập nhật gần nhất ' + vnDate(c.sitemap.lastmod)) : W('Cập nhật gần nhất ' + vnDate(c.sitemap.lastmod)))),
  X('s14', 'site', 2, 'Website hoạt động ổn định (uptime)', 'Theo dõi ở Cài đặt → Giám sát website; đổi hosting nếu hay sập.',
    (c) => (!c.uptime ? NA('Chưa bật giám sát website') : c.uptime.ratio >= 0.995 ? P(`${pct(c.uptime.ratio)} trong 7 ngày`) : c.uptime.ratio >= 0.98 ? W(`${pct(c.uptime.ratio)} trong 7 ngày`) : F(`${pct(c.uptime.ratio)} trong 7 ngày`))),
  X('s15', 'site', 1, 'Dùng CDN / máy chủ gần khách', 'Dùng Cloudflare (miễn phí) hoặc hosting đặt tại Việt Nam / Singapore.',
    (c) => (c.headers['cf-ray'] || /cloudflare|cloudfront|fastly|akamai|bunny|vercel|netlify/i.test((c.headers.server || '') + (c.headers.via || '') + (c.headers['x-served-by'] || '') + (c.headers['x-vercel-id'] ? 'vercel' : '')) ? P('Có CDN') : c.ttfb != null && c.ttfb <= 600 ? P('Máy chủ phản hồi nhanh') : W('Không thấy CDN'))),
  X('s16', 'site', 2, 'Đã kết nối Google Search Console', 'Xác minh website trong Search Console và kết nối ở trang Kết nối.', (c) => yes(c.gsc, 'Đã có số liệu Search Console', 'Chưa có số liệu Search Console', true)),
  X('s17', 'site', 1, 'Có Google Analytics / Tag Manager', 'Gắn GA4 (qua Google Tag Manager) để đo hành vi người dùng.', (c) => yes(c.f.analytics, 'Có', 'Không thấy mã GA4 / GTM', true)),
  X('s18', 'site', 1, 'Các trang mẫu đều tối ưu điện thoại', 'Kiểm tra giao diện điện thoại của mọi mẫu trang (trang dịch vụ, bài viết, sản phẩm).',
    (c) => { const S = c.sample; if (!S.length) return NA('Không có trang mẫu'); const bad = S.filter((x) => !x.viewport).length; return !bad ? P(`${S.length} trang mẫu đều có viewport`) : F(`${bad}/${S.length} trang thiếu viewport`); }),
  X('s19', 'site', 1, 'Trang chính có nhiều liên kết nội bộ (cấu trúc phẳng)', 'Trang chủ / trang dịch vụ nên link tới ≥ 10 trang quan trọng để Google thu thập nhanh.',
    (c) => { const n = new Set(c.f.internal.map((l) => l.href.replace(/#.*$/, ''))).size; return n >= 10 ? P(`${n} link`) : W(`${n} link`); }),

  // ===== Liên kết trỏ về (30) — cần công cụ backlink (Ahrefs, Semrush, Search Console → Liên kết) =====
  X('b1', 'links', 3, 'Số tên miền trỏ link về (referring domains)', 'Xây link từ nhiều website khác nhau: báo chí, đối tác, hiệp hội, danh bạ doanh nghiệp.'),
  X('b2', 'links', 2, 'Tổng số trang trỏ link về', 'Tạo nội dung đáng trích dẫn (số liệu, bảng giá, hướng dẫn) để được link tự nhiên.'),
  X('b3', 'links', 2, 'Uy tín (authority) của trang trỏ link', 'Ưu tiên link từ trang có lượng truy cập & uy tín cao hơn là nhiều link yếu.'),
  X('b4', 'links', 2, 'Uy tín tên miền trỏ link', 'Ưu tiên link từ tên miền mạnh trong ngành.'),
  X('b5', 'links', 2, 'Anchor text có từ khóa (tự nhiên)', 'Đa dạng anchor: thương hiệu, URL, từ khóa, câu tự nhiên; từ khóa khớp chính xác chỉ chiếm phần nhỏ.'),
  X('b6', 'links', 1, 'Link từ nhiều dải IP / máy chủ khác nhau', 'Link đến từ các website độc lập, không cùng hosting.'),
  X('b7', 'links', 2, 'Link từ trang cùng chủ đề', 'Xin link từ website cùng ngành / ngành liên quan.'),
  X('b8', 'links', 2, 'Link nằm trong nội dung chính', 'Link trong thân bài có giá trị hơn link ở chân trang / thanh bên.'),
  X('b9', 'links', 1, 'Văn bản quanh link liên quan', 'Link nằm trong đoạn văn nói về chủ đề của trang.'),
  X('b10', 'links', 1, 'Link từ trang .edu.vn / .gov.vn', 'Hợp tác trường học, tài trợ, đăng tin trên cổng hiệp hội / cơ quan.'),
  X('b11', 'links', 2, 'Link từ báo chí (PR)', 'Có bài PR trên báo điện tử uy tín kèm link (gắn rel="sponsored" nếu trả phí).'),
  X('b12', 'links', 1, 'Link từ trang chủ của website khác', 'Đối tác / nhà phân phối đặt link ở trang chủ hoặc trang đối tác.'),
  X('b13', 'links', 1, 'Tỷ lệ link nofollow tự nhiên', 'Hồ sơ link tự nhiên luôn có một phần nofollow (mạng xã hội, bình luận).'),
  X('b14', 'links', 1, 'Đa dạng loại link', 'Kết hợp: báo, blog, danh bạ, diễn đàn, mạng xã hội, đối tác.'),
  X('b15', 'links', 1, 'Link trả phí gắn rel="sponsored"', 'Mọi link mua / tài trợ phải gắn sponsored để tránh bị phạt.'),
  X('b16', 'links', 1, 'Tuổi của backlink (link lâu năm)', 'Giữ quan hệ đối tác để link tồn tại lâu dài.'),
  X('b17', 'links', 2, 'Tốc độ tăng link đều đặn', 'Xây link đều mỗi tháng thay vì dồn một lúc.'),
  X('b18', 'links', 1, 'Link từ trang trung tâm ngành (hub)', 'Có mặt trong các trang tổng hợp, "top nhà cung cấp" của ngành.'),
  X('b19', 'links', 1, 'Link từ nguồn đáng tin (Wikipedia, cơ quan, hiệp hội)', 'Được trích dẫn bởi nguồn tham khảo uy tín.'),
  X('b20', 'links', 1, 'Thương hiệu được nhắc cùng từ khóa (co-occurrence)', 'Bài viết bên ngoài nhắc tên thương hiệu cạnh từ khóa dịch vụ.'),
  X('b21', 'links', 2, 'Website trỏ link là website thật (không PBN)', 'Không dùng mạng blog vệ tinh (PBN).'),
  X('b22', 'links', 1, 'Ít link đổi chéo (reciprocal)', 'Hạn chế "đổi link" qua lại hàng loạt.'),
  X('b23', 'links', 1, 'Link từ nội dung người dùng gắn rel="ugc"', 'Link từ bình luận / diễn đàn nên gắn ugc.'),
  X('b24', 'links', 2, 'Trích dẫn doanh nghiệp địa phương (citation)', 'Đăng ký trên danh bạ: Google Business, Trang Vàng, Foody, Cốc Cốc Map, Bản đồ Apple…, thông tin NAP giống nhau.'),
  X('b25', 'links', 1, 'Trang trỏ link có ít link ra ngoài', 'Link từ trang ít link ra ngoài truyền nhiều giá trị hơn.'),
  X('b26', 'links', 1, 'Nội dung trang trỏ link dài & chất lượng', 'Ưu tiên bài viết chất lượng, không phải trang chỉ toàn link.'),
  X('b27', 'links', 1, 'Không lạm dụng link toàn site (footer / sidebar)', 'Tránh link chân trang trên hàng nghìn trang của website khác ("thiết kế bởi…" nên gắn nofollow).'),
  X('b28', 'links', 1, 'Link từ website Việt Nam (.vn)', 'Ưu tiên link từ website tiếng Việt khi nhắm khách Việt Nam.'),
  X('b29', 'links', 2, 'Link trỏ tới trang trong (deep link)', 'Xin link tới trang dịch vụ / bài viết cụ thể, không chỉ trang chủ.'),
  X('b30', 'links', 1, 'Link được chia sẻ trên mạng xã hội', 'Chia sẻ bài viết có link trên Fanpage, nhóm Zalo / Facebook liên quan.'),

  // ===== Tương tác người dùng (11) =====
  X('u1', 'user', 2, 'CTR tự nhiên (Search Console) ≥ 3%', 'Viết lại title & mô tả hấp dẫn hơn (con số, lợi ích, năm), thêm dữ liệu cấu trúc để có kết quả nổi bật.',
    (c) => (!c.gsc ? NA('Chưa có Search Console') : rangeHi(c.gsc.ctr, 0.03, 0.015, `${pct(c.gsc.ctr)} (${c.gsc.days} ngày)`))),
  X('u2', 'user', 2, 'Vị trí trung bình tự nhiên ≤ 10', 'Tập trung tối ưu các trang đang ở vị trí 8–20 (dễ lên trang 1 nhất).',
    (c) => (!c.gsc ? NA('Chưa có Search Console') : c.gsc.position <= 10 ? P(`Vị trí ${c.gsc.position}`) : c.gsc.position <= 20 ? W(`Vị trí ${c.gsc.position}`) : F(`Vị trí ${c.gsc.position}`))),
  X('u3', 'user', 1, 'Lượt hiển thị tự nhiên tăng', 'Viết thêm nội dung cho từ khóa mới; cập nhật bài cũ.',
    (c) => (!c.gsc?.prevImpr ? NA('Chưa đủ 2 kỳ số liệu') : c.gsc.impr >= c.gsc.prevImpr ? P(`+${pct(c.gsc.impr / c.gsc.prevImpr - 1)} so với ${c.gsc.days} ngày trước`) : c.gsc.impr >= c.gsc.prevImpr * 0.8 ? W(`${pct(c.gsc.impr / c.gsc.prevImpr - 1)}`) : F(`${pct(c.gsc.impr / c.gsc.prevImpr - 1)}`))),
  X('u4', 'user', 2, 'Lượt click tự nhiên tăng', 'Tối ưu CTR và thứ hạng các trang chính.',
    (c) => (!c.gsc?.prevClicks ? NA('Chưa đủ 2 kỳ số liệu') : c.gsc.clicks >= c.gsc.prevClicks ? P(`+${pct(c.gsc.clicks / c.gsc.prevClicks - 1)}`) : c.gsc.clicks >= c.gsc.prevClicks * 0.8 ? W(`${pct(c.gsc.clicks / c.gsc.prevClicks - 1)}`) : F(`${pct(c.gsc.clicks / c.gsc.prevClicks - 1)}`))),
  X('u5', 'user', 2, 'Số từ khóa lên top 10 (≥ 10)', 'Chọn thêm từ khóa ngách và viết trang riêng cho mỗi nhóm từ khóa.',
    (c) => (c.gscTop10 == null ? NA('Chưa có Search Console') : c.gscTop10 >= 10 ? P(`${c.gscTop10} từ khóa`) : c.gscTop10 >= 3 ? W(`${c.gscTop10} từ khóa`) : F(`${c.gscTop10} từ khóa`))),
  X('u6', 'user', 2, 'Tỷ lệ tương tác (GA4) ≥ 50%', 'Màn hình đầu rõ lợi ích, tải nhanh, nội dung khớp từ khóa để khách không thoát ngay.',
    (c) => (c.ga4?.engagement == null ? NA('Chưa có GA4') : rangeHi(c.ga4.engagement, 0.55, 0.4, `${pct(c.ga4.engagement)} (${c.ga4.label})`))),
  X('u7', 'user', 1, 'Thời gian ở lại trang ≥ 40 giây', 'Thêm video, hình ảnh, nội dung chi tiết; liên kết bài liên quan.',
    (c) => (c.ga4?.duration == null ? NA('Chưa có GA4 theo trang đích') : rangeHi(c.ga4.duration, 40, 20, `${Math.round(c.ga4.duration)} giây`))),
  X('u8', 'user', 1, 'Xem nhiều trang mỗi lượt (≥ 1,5)', 'Thêm link nội bộ, mục "bài liên quan", điều hướng rõ.',
    (c) => (c.ga4?.pages == null ? NA('Chưa có GA4 theo trang đích') : rangeHi(c.ga4.pages, 1.5, 1.15, `${Math.round(c.ga4.pages * 10) / 10} trang/lượt`))),
  X('u9', 'user', 1, 'Khách quay lại website', 'Nội dung hữu ích để khách lưu lại; remarketing, Zalo OA, email.'),
  X('u10', 'user', 1, 'Có bình luận / đánh giá trên trang', 'Mở bình luận, hiện đánh giá khách hàng thật.'),
  X('u11', 'user', 2, 'Ít khách quay lại Google ngay (pogo-sticking)', 'Trả lời đúng câu hỏi ngay đầu trang; không làm khách phải tìm.'),

  // ===== Thuật toán đặc biệt (17) =====
  X('a1', 'algo', 3, 'Nội dung đúng ý định tìm kiếm', 'Xem 10 kết quả đầu: Google đang ưu tiên trang dịch vụ, bài hướng dẫn hay so sánh? Làm đúng dạng đó.'),
  X('a2', 'algo', 3, 'Nội dung hữu ích, viết cho người đọc (Helpful Content)', 'Viết từ kinh nghiệm thực tế, trả lời trọn vẹn câu hỏi, không viết chỉ để có từ khóa.'),
  X('a3', 'algo', 1, 'Tin mới cho truy vấn cần cập nhật (QDF)', 'Chủ đề thay đổi nhanh (giá, quy định, năm) cần cập nhật thường xuyên.'),
  X('a4', 'algo', 2, 'SEO địa phương: schema LocalBusiness', 'Thêm JSON-LD LocalBusiness (tên, địa chỉ, SĐT, giờ mở cửa, toạ độ).',
    (c) => (c.f.ld.types.some((t) => /LocalBusiness|Store|Restaurant|Dentist|Clinic|MedicalBusiness|ProfessionalService|HomeAndConstructionBusiness|AutomotiveBusiness|LodgingBusiness|FoodEstablishment|LegalService|RealEstateAgent/i.test(t)) ? P('Có') : W('Chưa có'))),
  X('a5', 'algo', 2, 'Google Business Profile (Google Maps) đã xác minh', 'Tạo & xác minh hồ sơ doanh nghiệp trên Google Maps, cập nhật ảnh, giờ mở cửa, trả lời đánh giá.'),
  X('a6', 'algo', 1, 'Nhắm đúng quốc gia / ngôn ngữ', 'Nội dung tiếng Việt + lang="vi" + (tuỳ chọn) đuôi .vn.',
    (c) => (c.vietnamese && (/^vi/i.test(c.f.lang || '') || /\.vn$/i.test(c.u.hostname)) ? P('Tiếng Việt, nhắm Việt Nam') : c.vietnamese ? W('Nội dung tiếng Việt nhưng thiếu lang="vi"') : NA('Nội dung không phải tiếng Việt'))),
  X('a7', 'algo', 2, 'YMYL: nội dung sức khỏe / tài chính / pháp lý có chuyên gia', 'Ghi rõ chuyên gia, chứng chỉ, nguồn chính thống cho nội dung ảnh hưởng tiền bạc / sức khỏe.'),
  X('a8', 'algo', 1, 'Không vi phạm bản quyền (DMCA)', 'Dùng ảnh / nội dung có bản quyền hoặc tự sản xuất.'),
  X('a9', 'algo', 1, 'Tên file ảnh có nghĩa (Google Hình ảnh)', 'Đặt tên ảnh không dấu theo nội dung: thiet-ke-website-ban-hang.webp thay vì IMG_1234.jpg.',
    (c) => { const n = c.f.imgNames.filter((x) => /\.(jpe?g|png|webp|avif|gif)$/i.test(x)); if (!n.length) return NA('Không có ảnh'); const bad = n.filter((x) => /^(img|dsc|image|screenshot|photo|pic|untitled|z\d|\d)[\w-]*\.\w+$/i.test(x) || /^[a-f0-9]{16,}\./i.test(x)).length; return bad / n.length <= 0.3 ? P(`${n.length - bad}/${n.length} tên ảnh có nghĩa`) : W(`${bad}/${n.length} tên ảnh vô nghĩa`); }),
  X('a10', 'algo', 1, 'Sẵn sàng cho đoạn trích nổi bật (featured snippet)', 'Có đoạn trả lời ngắn 40–60 từ ngay dưới tiêu đề câu hỏi, danh sách các bước, bảng so sánh.',
    (c) => (c.f.lists && (c.f.tables || [...c.f.h2, ...c.f.h3].some((x) => /\?|là gì|bao nhiêu|như thế nào|cách |tại sao|có nên/i.test(x))) ? P('Có danh sách + câu hỏi / bảng') : c.f.lists || c.f.tables ? W('Có danh sách / bảng nhưng thiếu tiêu đề dạng câu hỏi') : W('Chưa có'))),
  X('a11', 'algo', 1, 'Tiêu đề dạng câu hỏi ("Mọi người cũng hỏi")', 'Thêm mục Hỏi – Đáp với các câu hỏi khách hay tìm (là gì, giá bao nhiêu, ở đâu…).',
    (c) => { const q = [...c.f.h2, ...c.f.h3].filter((x) => /\?|là gì|bao nhiêu|như thế nào|cách |tại sao|có nên|ở đâu/i.test(x)).length; return q >= 3 ? P(`${q} tiêu đề dạng câu hỏi`) : q || c.f.faqText ? W(`${q} tiêu đề dạng câu hỏi`) : W('Không có'); }),
  X('a12', 'algo', 2, 'Trải nghiệm trang (HTTPS + điện thoại + tốc độ)', 'Đạt đủ: HTTPS, viewport, LCP ≤ 2,5 giây, CLS ≤ 0,1.',
    (c) => { const e = [!c.finalUrl.startsWith('https:') && 'chưa HTTPS', !c.f.viewport && 'thiếu viewport', c.psi?.lcp > 2500 && 'LCP chậm', c.psi?.cls > 0.1 && 'CLS cao'].filter(Boolean); return !e.length ? (c.psi ? P('Đạt') : W('Đạt HTTPS + điện thoại; chưa có số liệu tốc độ')) : e.length >= 2 ? F(e.join(', ')) : W(e.join(', ')); }),
  X('a13', 'algo', 1, 'Thông tin pháp lý doanh nghiệp (MST, giấy phép)', 'Ghi mã số thuế, số giấy phép kinh doanh ở chân trang — tăng độ tin cậy.', (c) => yes(c.f.license, 'Có', 'Không thấy MST / giấy phép', true)),
  X('a14', 'algo', 1, 'Schema Product / Offer khi bán sản phẩm', 'Trang sản phẩm nên có JSON-LD Product (giá, còn hàng, đánh giá).',
    (c) => (c.f.ld.types.some((t) => /^(Product|Offer|AggregateOffer)$/i.test(t)) ? P('Có') : /(giá|vnđ|₫|đ\s*\/|mua ngay|thêm vào giỏ)/i.test(c.f.text) && /(giỏ hàng|add to cart|mua ngay)/i.test(c.f.text) ? W('Trang bán hàng chưa có schema Product') : NA('Không phải trang sản phẩm'))),
  X('a15', 'algo', 1, 'Schema VideoObject khi có video', 'Khai báo VideoObject (tên, mô tả, ảnh, thời lượng) cho video trên trang.',
    (c) => (!c.f.video ? NA('Không có video') : c.f.ld.types.some((t) => /VideoObject/i.test(t)) ? P('Có') : W('Có video nhưng chưa có VideoObject'))),
  X('a16', 'algo', 1, 'Nội dung AI được con người biên tập', 'Nội dung tạo bằng AI cần được chuyên gia kiểm tra, thêm kinh nghiệm thực tế.'),
  X('a17', 'algo', 1, 'Không có nội dung người lớn (SafeSearch)', 'Tránh hình ảnh / từ ngữ nhạy cảm để không bị lọc SafeSearch.'),

  // ===== Thương hiệu (12) =====
  X('br1', 'brand', 2, 'Có người tìm tên thương hiệu', 'Xây thương hiệu: PR, mạng xã hội, quảng cáo thương hiệu → tăng lượt tìm theo tên.',
    (c) => (c.brandSearch == null ? NA('Chưa có Search Console') : c.brandSearch.clicks >= 30 ? P(`${c.brandSearch.n} từ khóa thương hiệu, ${c.brandSearch.clicks} click`) : c.brandSearch.n ? W(`${c.brandSearch.n} từ khóa thương hiệu, ${c.brandSearch.clicks} click`) : W(`Chưa thấy ai tìm "${c.brand}"`))),
  X('br2', 'brand', 1, 'Tên thương hiệu trong title', 'Thêm " | Tên thương hiệu" vào cuối title.',
    (c) => (!c.brand ? NA('Không xác định được thương hiệu') : nz(c.f.title).replace(/ /g, '').includes(c.brand) ? P('Có') : W('Không có'))),
  X('br3', 'brand', 2, 'Schema Organization (logo, sameAs)', 'Thêm JSON-LD Organization có logo, sameAs (Fanpage, YouTube, Zalo OA…).',
    (c) => (c.f.ld.types.some((t) => /Organization|Corporation|LocalBusiness/i.test(t)) ? (c.f.ld.sameAs.length ? P(`Có, ${c.f.ld.sameAs.length} sameAs`) : W('Có Organization nhưng thiếu sameAs')) : W('Chưa có'))),
  X('br4', 'brand', 1, 'Fanpage Facebook', 'Liên kết Fanpage ở chân trang.', (c) => yes(c.f.social.facebook, 'Có', 'Không thấy', true)),
  X('br5', 'brand', 1, 'Zalo / Zalo OA', 'Thêm Zalo OA / nút Zalo (kênh liên hệ chính của khách Việt).', (c) => yes(c.f.social.zalo, 'Có', 'Không thấy', true)),
  X('br6', 'brand', 1, 'Kênh YouTube', 'Tạo kênh YouTube với video giới thiệu, hướng dẫn và link về website.', (c) => yes(c.f.social.youtube, 'Có', 'Không thấy', true)),
  X('br7', 'brand', 1, 'LinkedIn / TikTok', 'Có mặt trên LinkedIn (B2B) hoặc TikTok (B2C).', (c) => yes(c.f.social.linkedin || c.f.social.tiktok, 'Có', 'Không thấy', true)),
  X('br8', 'brand', 1, 'Đã thông báo website với Bộ Công Thương', 'Website bán hàng: thông báo trên online.gov.vn và gắn logo xác nhận.',
    (c) => (c.f.bct ? P('Có logo Bộ Công Thương') : W('Không thấy (bắt buộc nếu bán hàng online)'))),
  X('br9', 'brand', 1, 'Thương hiệu được nhắc trên web khác', 'Theo dõi lượt nhắc thương hiệu (Google Alerts) và xin thêm link.'),
  X('br10', 'brand', 1, 'Được báo chí đưa tin', 'Có bài viết trên báo chí / đài truyền hình về doanh nghiệp.'),
  X('br11', 'brand', 1, 'Thông tin thương hiệu nhất quán trên mọi nền tảng', 'Tên, địa chỉ, SĐT, logo giống nhau trên website, Google Maps, Facebook, danh bạ.'),
  X('br12', 'brand', 1, 'Có đánh giá / xếp hạng (AggregateRating)', 'Hiện đánh giá khách hàng thật trên trang, khai báo Review / AggregateRating đúng quy định.',
    (c) => (c.f.ld.rating ? P('Có') : W('Chưa có'))),

  // ===== Spam trên trang (15) — đạt = không vi phạm =====
  X('sp1', 'spam', 2, 'Không nhồi nhét từ khóa (mật độ < 4%)', 'Viết tự nhiên, thay bớt từ khóa lặp bằng từ đồng nghĩa.',
    (c) => { const d = density(c.f.text, c.kw); return d == null ? NA('Chưa nhập từ khóa chính') : d < 0.04 ? P(pct(d)) : F(pct(d) + ' — có dấu hiệu nhồi từ khóa'); }),
  X('sp2', 'spam', 2, 'Không có chữ ẩn', 'Xoá đoạn chữ bị ẩn bằng CSS (display:none, font-size:0) dùng để nhồi từ khóa.',
    (c) => (c.f.hiddenText > 300 ? W(`${c.f.hiddenText} ký tự bị ẩn bằng CSS nội tuyến — kiểm tra lại`) : P('Không thấy'))),
  X('sp3', 'spam', 2, 'Không chuyển hướng lén', 'Bỏ meta refresh / JavaScript tự chuyển khách sang trang khác.',
    (c) => (c.f.metaRefresh && /url\s*=/i.test(c.f.metaRefresh) ? F(`meta refresh: ${c.f.metaRefresh}`) : c.f.jsRedirect ? W('Có JavaScript đổi địa chỉ trang — kiểm tra có chuyển hướng lén không') : P('Không có'))),
  X('sp4', 'spam', 2, 'Không có popup che toàn màn hình khi vừa vào', 'Popup nên hiện sau 15–30 giây hoặc khi rời trang, không che nội dung trên điện thoại.'),
  X('sp5', 'spam', 1, 'Không quá nhiều quảng cáo', 'Giới hạn quảng cáo hiển thị (≤ 3 vị trí), không đặt trên màn hình đầu.', (c) => (c.f.ads <= 3 ? P(`${c.f.ads} vị trí quảng cáo`) : W(`${c.f.ads} vị trí quảng cáo`))),
  X('sp6', 'spam', 2, 'Không có nội dung tự sinh / xào nấu', 'Không dùng công cụ spin bài; nội dung AI phải biên tập kỹ.'),
  X('sp7', 'spam', 1, 'Không quá nhiều link tiếp thị', 'Giữ link affiliate ở mức vừa phải, kèm đánh giá thật.', (c) => (c.f.affiliate.length <= 10 ? P(`${c.f.affiliate.length} link`) : W(`${c.f.affiliate.length} link tiếp thị`))),
  X('sp8', 'spam', 1, 'Thẻ meta keywords không nhồi nhét', 'Google bỏ qua meta keywords — xoá thẻ hoặc để ngắn.',
    (c) => (!c.f.keywordsMeta ? P('Không dùng') : c.f.keywordsMeta.split(',').length > 10 ? W(`${c.f.keywordsMeta.split(',').length} từ khóa — nên xoá`) : P('Ngắn'))),
  X('sp9', 'spam', 1, 'Không có trang mỏng nội dung (mẫu)', 'Gộp / bổ sung các trang dưới 300 từ, hoặc gắn noindex cho trang không cần lên Google.',
    (c) => { const S = c.sample.filter((x) => x.status === 200); if (!S.length) return NA('Không có trang mẫu'); const thin = S.filter((x) => x.words < 300).length; return thin / S.length <= 0.3 ? P(`${thin}/${S.length} trang mẫu < 300 từ`) : W(`${thin}/${S.length} trang mẫu < 300 từ`); }),
  X('sp10', 'spam', 1, 'Không có link ẩn (không chữ, không ảnh)', 'Xoá các thẻ <a> rỗng hoặc thêm chữ / aria-label mô tả.', (c) => (c.f.emptyLinks <= 3 ? P(`${c.f.emptyLinks} link rỗng`) : W(`${c.f.emptyLinks} link rỗng`))),
  X('sp11', 'spam', 3, 'Không che giấu (cloaking): Google thấy giống người dùng', 'Trả cùng nội dung cho Googlebot và khách; kiểm tra plugin / máy chủ có đổi nội dung theo bot không.',
    (c) => { if (!c.bot) return NA('Không kiểm tra được'); if (c.bot.status !== 200) return W(`Googlebot nhận mã ${c.bot.status}`); const diffT = nz(c.bot.title) !== nz(c.f.title), r = c.f.words ? c.bot.words / c.f.words : 1; return !diffT && r > 0.6 && r < 1.6 ? P('Giống nhau') : W(`Khác nhau: title ${diffT ? 'khác' : 'giống'}, số từ ${c.bot.words} / ${c.f.words}`); }),
  X('sp12', 'spam', 2, 'Không có trang cửa ngõ (doorway)', 'Không tạo hàng loạt trang na ná chỉ đổi tên tỉnh / từ khóa.'),
  X('sp13', 'spam', 3, 'Không bị hack chèn nội dung cờ bạc / thuốc', 'Quét mã độc, đổi mật khẩu quản trị, cập nhật CMS/plugin, xoá nội dung lạ; gửi yêu cầu xem xét trong Search Console.',
    (c) => (c.f.spamWords.length ? F('Có từ: ' + c.f.spamWords.join(', ')) : P('Không thấy'))),
  X('sp14', 'spam', 2, 'Không bị Google cảnh báo mã độc (Safe Browsing)', 'Kiểm tra Search Console → Vấn đề bảo mật và transparencyreport.google.com/safe-browsing.'),
  X('sp15', 'spam', 1, 'Không lạm dụng nofollow cho link nội bộ', 'Bỏ rel="nofollow" khỏi link nội bộ để Google đi qua toàn website.',
    (c) => { const L = c.f.internal; if (!L.length) return NA('Không có link nội bộ'); const n = L.filter((l) => /nofollow/.test(l.rel)).length; return n / L.length <= 0.1 ? P(`${n}/${L.length} link nofollow`) : W(`${n}/${L.length} link nội bộ nofollow`); }),

  // ===== Spam ngoài trang (10) =====
  X('os1', 'offspam', 2, 'Không bị Google xử lý thủ công (Manual action)', 'Kiểm tra Search Console → Bảo mật & Thao tác thủ công.'),
  X('os2', 'offspam', 2, 'Không có link tăng đột biến bất thường', 'Theo dõi link mới hằng tháng; link xấu tăng đột ngột → disavow.'),
  X('os3', 'offspam', 2, 'Không có nhiều link từ website độc hại / cờ bạc', 'Liệt kê link xấu và gửi tệp disavow trong Search Console.'),
  X('os4', 'offspam', 2, 'Không mua bán link (không gắn sponsored)', 'Ngừng mua link "dofollow"; link trả phí phải gắn sponsored.'),
  X('os5', 'offspam', 2, 'Không dùng mạng blog vệ tinh (PBN)', 'Bỏ link từ PBN, tập trung link thật.'),
  X('os6', 'offspam', 1, 'Không trao đổi link hàng loạt', 'Không tham gia nhóm đổi link, "link wheel".'),
  X('os7', 'offspam', 1, 'Anchor text không tối ưu quá mức (< 10% khớp chính xác)', 'Đa dạng anchor: thương hiệu, URL, câu tự nhiên.'),
  X('os8', 'offspam', 1, 'Không có link từ website khác ngôn ngữ / không liên quan', 'Disavow link từ website nước ngoài không liên quan.'),
  X('os9', 'offspam', 1, 'Không có link spam từ bình luận / diễn đàn', 'Không spam link vào bình luận / chữ ký diễn đàn.'),
  X('os10', 'offspam', 1, 'Theo dõi & chống SEO bẩn (negative SEO)', 'Kiểm tra link mới hằng tháng trong Search Console → Liên kết; disavow khi cần.'),
];

const W8 = { pass: 1, warn: 0.5, fail: 0 };
// Độ dễ làm theo nhóm yếu tố: sửa trên trang (title, H1, nội dung) tự làm được trong ngày; kỹ thuật cần người làm web;
// tên miền / backlink / thương hiệu mất hàng tháng → xếp sau dù trọng số cao
const EASE = { page: { k: 1, label: 'Dễ' }, spam: { k: 1, label: 'Dễ' }, tech: { k: 0.7, label: 'Vừa' }, site: { k: 0.7, label: 'Vừa' }, other: { k: 0.4, label: 'Khó' } };
// Điểm = tổng trọng số đạt / tổng trọng số đã đánh giá (bỏ "không áp dụng" và "chưa đánh giá")
export function score(results, manual = {}) {
  const items = FACTORS.map((x) => {
    const m = manual[x.id], a = results?.[x.id];
    const r = x.check ? a || { s: 'todo', v: 'Chưa chấm' } : m ? { s: m.status, v: m.note || 'Tự đánh giá', by: m.by_name, at: m.at } : { s: 'todo', v: 'Chưa tự đánh giá' };
    return { id: x.id, g: x.g, w: x.w, name: x.name, fix: x.fix, auto: !!x.check, ...r };
  });
  const sum = (L) => { const ev = L.filter((i) => W8[i.s] != null), tw = ev.reduce((s, i) => s + i.w, 0), all = L.filter((i) => i.s !== 'na').reduce((s, i) => s + i.w, 0);
    return { score: tw ? Math.round(ev.reduce((s, i) => s + i.w * W8[i.s], 0) / tw * 100) : null, coverage: all ? Math.round(tw / all * 100) : 0 }; };
  const count = (L) => Object.fromEntries(['pass', 'warn', 'fail', 'na', 'todo'].map((s) => [s, L.filter((i) => i.s === s).length]));
  const groups = Object.entries(GROUPS).map(([key, label]) => { const L = items.filter((i) => i.g === key); return { key, label, total: L.length, auto: L.filter((i) => i.auto).length, ...sum(L), counts: count(L) }; });
  const autoS = sum(items.filter((i) => i.auto));
  // 10 việc tác động lớn nhất: điểm có thể tăng (trọng số × phần chưa đạt) × độ dễ làm; lỗi chặn lập chỉ mục luôn lên đầu
  const tw = items.filter((i) => W8[i.s] != null).reduce((s, i) => s + i.w, 0) || 1;
  const fixes = items.filter((i) => i.s === 'fail' || i.s === 'warn').map((i) => {
    const e = EASE[i.g] || EASE.other, lost = i.w * (1 - W8[i.s]);
    return { ...i, ease: e.label, gain: Math.round(lost / tw * 1000) / 10, impact: lost * e.k + (['p48', 'p49', 't17', 'sp13'].includes(i.id) && i.s === 'fail' ? 10 : 0) };
  }).sort((a, b) => b.impact - a.impact || (a.s === 'fail' ? -1 : 1));
  return { ...sum(items), autoScore: autoS.score, total: items.length, counts: count(items), groups, items, fixes: fixes.slice(0, 15) };
}

// robots.txt: tìm luật cho Googlebot (hoặc *), kiểm tra đường dẫn có bị Disallow
export function robotsBlocked(txt, path) {
  const groups = []; let cur = null, lastUa = false;
  for (const raw of String(txt || '').split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim(); if (!line) continue;
    const m = /^([\w-]+)\s*:\s*(.*)$/.exec(line); if (!m) continue;
    const k = m[1].toLowerCase(), v = m[2].trim();
    if (k === 'user-agent') { if (!lastUa || !cur) { cur = { ua: [], rules: [] }; groups.push(cur); } cur.ua.push(v.toLowerCase()); lastUa = true; continue; }
    lastUa = false;
    if (cur && (k === 'allow' || k === 'disallow')) cur.rules.push({ allow: k === 'allow', p: v });
  }
  const g = groups.find((x) => x.ua.some((u) => u === 'googlebot')) || groups.find((x) => x.ua.includes('*'));
  if (!g) return null;
  const toRe = (p) => new RegExp('^' + p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));
  let best = null;
  for (const r of g.rules) { if (!r.p) continue; if (toRe(r.p).test(path) && (!best || r.p.length > best.p.length || (r.p.length === best.p.length && r.allow))) best = r; }
  return best && !best.allow ? best.p : null;
}

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['summary', 'title', 'description', 'h1', 'outline', 'content_gaps', 'faq'],
  properties: {
    summary: { type: 'string', description: '2-3 câu: trang đang mạnh / yếu gì về SEO, nên ưu tiên gì' },
    title: { type: 'string', description: 'Title đề xuất 50-60 ký tự, có từ khóa chính ở đầu' },
    description: { type: 'string', description: 'Meta description đề xuất 120-155 ký tự, có từ khóa và lời kêu gọi' },
    h1: { type: 'string', description: 'H1 đề xuất' },
    outline: { type: 'array', items: { type: 'string' }, description: '5-8 tiêu đề H2 đề xuất cho nội dung đầy đủ hơn' },
    content_gaps: { type: 'array', items: { type: 'string' }, description: '3-6 ý nội dung còn thiếu so với nhu cầu người tìm' },
    faq: { type: 'array', items: { type: 'string' }, description: '3-5 câu hỏi khách hay tìm nên trả lời trên trang' },
  },
};
const SYSTEM = `Bạn là chuyên gia SEO Google cho website doanh nghiệp Việt Nam. Nhận dữ liệu đã trích từ 1 trang (nội dung công khai), từ khóa chính và các yếu tố SEO chưa đạt.
Trả lời bằng tiếng Việt, cụ thể, viết sẵn để copy dùng ngay. Không bịa số liệu, giải thưởng hay cam kết không có trong dữ liệu trang. Không nhồi từ khóa.`;

export function makeSeo200({ db, settings, fetchImpl = (...a) => fetch(...a), aiFetch = null, psiUrl = PSI, lpaudit = null }) {
  const apiKey = () => config.ai.apiKey;
  const BY_ID = new Map(FACTORS.map((x) => [x.id, x]));

  async function get(url, { ua = UA, redirect = 'manual', timeout = 20_000, method = 'GET', text = true, max = 3_000_000 } = {}) {
    const t0 = Date.now();
    const r = await safeFetch(url, { method, signal: AbortSignal.timeout(timeout), headers: { 'user-agent': ua, accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' } }, fetchImpl, { follow: redirect === 'follow' });
    const ms = Date.now() - t0;
    const headers = {}; r.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
    const body = text && method !== 'HEAD' ? (await r.text()).slice(0, max) : '';
    return { status: r.status, headers, body, ms, location: headers.location || null };
  }
  const tryGet = (u, o) => get(u, o).catch((e) => ({ error: e.message }));

  // Theo chuyển hướng từng bước để đếm số lần chuyển
  async function follow(url) {
    let cur = url, n = 0, first = null;
    for (; n <= 6; n++) {
      const r = await get(cur);
      if (!first) first = r;
      if (r.status >= 300 && r.status < 400 && r.location) { cur = abs(r.location, cur); if (!cur) throw new Error('Chuyển hướng lỗi'); continue; }
      return { ...r, finalUrl: cur, redirects: n, ttfb: first.ms };
    }
    throw new Error('Chuyển hướng quá nhiều lần');
  }

  async function sitemapOf(origin, robots, pageUrl) {
    const cands = [...(robots?.sitemaps || []), origin + '/sitemap.xml', origin + '/sitemap_index.xml', origin + '/wp-sitemap.xml'];
    for (const sm of [...new Set(cands)].slice(0, 5)) {
      const r = await tryGet(sm, { redirect: 'follow', max: 5_000_000 });
      if (r.error || r.status !== 200 || !/<(urlset|sitemapindex)\b/i.test(r.body)) continue;
      let locs = all(/<loc>\s*([\s\S]*?)\s*<\/loc>/gi, r.body).map((m) => decode(m[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim()));
      let lastmods = all(/<lastmod>\s*([^<]+)<\/lastmod>/gi, r.body).map((m) => Date.parse(m[1])).filter((x) => isFinite(x));
      let partial = false, count = locs.length;
      if (/<sitemapindex\b/i.test(r.body)) {
        const children = locs; locs = []; count = 0; partial = children.length > 3;
        for (const c of children.slice(0, 3)) {
          const cr = await tryGet(c, { redirect: 'follow', max: 5_000_000 });
          if (cr.error || cr.status !== 200) { partial = true; continue; }
          const L = all(/<loc>\s*([\s\S]*?)\s*<\/loc>/gi, cr.body).map((m) => decode(m[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim()));
          locs.push(...L); count += L.length;
          lastmods.push(...all(/<lastmod>\s*([^<]+)<\/lastmod>/gi, cr.body).map((m) => Date.parse(m[1])).filter((x) => isFinite(x)));
        }
        if (partial) count = Math.max(count, children.length * 10);
      }
      const norm = (u) => String(u).replace(/^https?:\/\/(www\.)?/i, '').replace(/[#?].*$/, '').replace(/\/$/, '');
      const has = locs.some((l) => norm(l) === norm(pageUrl));
      return { ok: true, url: sm, count, has, partial: partial && !has, lastmod: lastmods.length ? Math.max(...lastmods) : null, locs: locs.slice(0, 200) };
    }
    return { ok: false };
  }

  function gscStats(now) {
    if (!db.prepare('SELECT 1 FROM gsc_daily LIMIT 1').get()) return null;
    const days = 28, to = vnDate(now - DAY), from = vnDate(now - days * DAY), pTo = vnDate(now - (days + 1) * DAY), pFrom = vnDate(now - 2 * days * DAY);
    const q = (a, b) => db.prepare('SELECT COALESCE(SUM(clicks),0) c, COALESCE(SUM(impressions),0) i, SUM(position * impressions) pw FROM gsc_daily WHERE date BETWEEN ? AND ?').get(a, b);
    const cur = q(from, to), prev = q(pFrom, pTo);
    if (!cur.i) return null;
    return { days, clicks: cur.c, impr: cur.i, ctr: cur.c / cur.i, position: Math.round((cur.pw || 0) / cur.i * 10) / 10, prevClicks: prev.c, prevImpr: prev.i };
  }
  function ga4Stats(path) {
    const out = {};
    try {
      const L = db.prepare('SELECT page, SUM(sessions) s, SUM(engaged) e, SUM(avg_duration * sessions) d, SUM(pages_per * sessions) pp FROM ga4_landing GROUP BY page').all();
      const mine = L.filter((r) => String(r.page || '').replace(/[?#].*$/, '').replace(/\/$/, '') === path.replace(/\/$/, ''));
      const pick = mine.length && mine[0].s >= 10 ? mine : L;
      const s = pick.reduce((a, r) => a + (r.s || 0), 0);
      if (s) { out.engagement = pick.reduce((a, r) => a + (r.e || 0), 0) / s; out.duration = pick.reduce((a, r) => a + (r.d || 0), 0) / s; out.pages = pick.reduce((a, r) => a + (r.pp || 0), 0) / s || null; out.label = pick === mine ? 'trang này' : 'toàn website'; }
    } catch { /* chưa có bảng */ }
    if (out.engagement == null) {
      const r = db.prepare(`SELECT SUM(sessions) s, SUM(engaged_sessions) e FROM ga4_daily WHERE date >= ?`).get(vnDate(Date.now() - 28 * DAY));
      if (r?.s) { out.engagement = r.e / r.s; out.label = 'toàn website'; }
    }
    return Object.keys(out).length ? out : null;
  }
  function uptimeOf(h, now) {
    const L = db.prepare('SELECT url, ok FROM monitor_checks WHERE at >= ?').all(now - 7 * DAY).filter((r) => host(r.url) === h);
    return L.length >= 10 ? { ratio: L.filter((r) => r.ok).length / L.length, n: L.length } : null;
  }
  function defaultKeyword(url) {
    const r = db.prepare(`SELECT m.keyword k, COUNT(*) n FROM sessions s JOIN gclid_map m ON m.gclid = s.gclid WHERE s.landing_url LIKE ? AND m.keyword IS NOT NULL AND m.keyword != '' GROUP BY m.keyword ORDER BY n DESC LIMIT 1`).get(url.replace(/[?#].*$/, '') + '%');
    return r?.k ? String(r.k).replace(/^[+"[]+|["\]]+$/g, '').replace(/\+/g, '') : '';
  }

  async function psi(url) {
    try {
      const r = await fetchImpl(`${psiUrl}?url=${encodeURIComponent(url)}&strategy=mobile${['performance', 'seo', 'accessibility', 'best-practices'].map((c) => '&category=' + c).join('')}`, { signal: AbortSignal.timeout(90_000) });
      if (!r.ok) return null;
      const j = await r.json(), L = j.lighthouseResult || {}, a = L.audits || {}, cat = L.categories || {};
      const sc = (k) => (cat[k]?.score == null ? null : Math.round(cat[k].score * 100));
      return { performance: sc('performance'), seo: sc('seo'), accessibility: sc('accessibility'), bestPractices: sc('best-practices'),
        lcp: a['largest-contentful-paint']?.numericValue ?? null, cls: a['cumulative-layout-shift']?.numericValue ?? null, tbt: a['total-blocking-time']?.numericValue ?? null, fcp: a['first-contentful-paint']?.numericValue ?? null };
    } catch { return null; }
  }

  async function audit({ url, keyword = '', now = Date.now(), kind = 'own', trigger = 'manual', ai: wantAi = true }) {
    const u0 = new URL(url);
    const ins0 = db.prepare('INSERT INTO seo_audits (url, keyword, created_at, score, coverage, results, facts, ai, input_tokens, output_tokens, error, kind, trigger) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');
    const ins = { run: (...a) => ins0.run(...a, kind === 'competitor' ? 'competitor' : 'own', String(trigger).slice(0, 20)) };
    let main;
    try { main = await follow(u0.href); if (main.status >= 400) throw new Error(`Trang trả về lỗi ${main.status}`); }
    catch (e) { return getOne(Number(ins.run(u0.href, keyword, now, null, null, null, null, null, 0, 0, 'Không mở được trang: ' + e.message).lastInsertRowid)); }
    const finalUrl = main.finalUrl, u = new URL(finalUrl), origin = u.origin;
    const f = seoFacts(main.body, finalUrl, main.headers);
    const kwRaw = String(keyword || '').trim() || defaultKeyword(u0.href) || defaultKeyword(finalUrl);
    const kw = nz(kwRaw);
    const altHost = u.hostname.startsWith('www.') ? u.hostname.slice(4) : 'www.' + u.hostname;
    // Các phép kiểm tra phụ chạy song song
    const [robotsR, httpR, wwwR, nfR, botR, speed] = await Promise.all([
      tryGet(origin + '/robots.txt', { redirect: 'follow', timeout: 10_000, max: 500_000 }),
      u.protocol === 'https:' ? tryGet('http://' + u.host + u.pathname + u.search, { timeout: 10_000, text: false }) : null,
      tryGet(`${u.protocol}//${altHost}${u.pathname}${u.search}`, { timeout: 10_000, text: false }),
      tryGet(origin + '/ag-seo-kiem-tra-404-' + now.toString(36), { redirect: 'follow', timeout: 10_000, text: false }),
      tryGet(finalUrl, { ua: BOT_UA, redirect: 'follow', timeout: 15_000 }),
      psi(finalUrl),
    ]);
    const robots = !robotsR.error && robotsR.status === 200 && !/<html/i.test(robotsR.body.slice(0, 500))
      ? { ok: true, blocked: robotsBlocked(robotsR.body, u.pathname + u.search), sitemaps: all(/^\s*sitemap\s*:\s*(\S+)/gim, robotsR.body).map((m) => m[1]) } : { ok: false, sitemaps: [] };
    const sitemap = await sitemapOf(origin, robots, finalUrl).catch(() => ({ ok: false }));
    // Mẫu tối đa 5 trang nội bộ khác (title / mô tả trùng, trang mỏng, viewport) + thử 10 link nội bộ khác có hỏng không
    const others = [...new Set([...f.internal.map((l) => l.href.replace(/#.*$/, '')), ...(sitemap.locs || [])])]
      .filter((h) => h !== finalUrl && host(h) === host(finalUrl) && !/\.(jpe?g|png|gif|webp|svg|pdf|zip|docx?|xlsx?|mp4|mp3)(\?|$)/i.test(h) && !/\/(wp-admin|wp-login|cart|gio-hang|checkout|login|dang-nhap)/i.test(h));
    const sample = (await Promise.all(others.slice(0, 5).map(async (h) => {
      const r = await tryGet(h, { redirect: 'follow', timeout: 12_000 });
      if (r.error) return { url: h, status: 0 };
      const x = seoFacts(r.body, h, r.headers);
      return { url: h, status: r.status, title: r.status === 200 ? x.title : '', desc: r.status === 200 ? (x.description || '') : '', viewport: x.viewport, words: x.words };
    }))).filter((x) => x.status);
    const headList = others.slice(5, 15);
    const heads = await Promise.all(headList.map(async (h) => { let r = await tryGet(h, { method: 'HEAD', redirect: 'follow', timeout: 10_000, text: false }); if (!r.error && [403, 405, 501].includes(r.status)) r = await tryGet(h, { redirect: 'follow', timeout: 10_000, text: false }); return { url: h, status: r.error ? 0 : r.status }; }));
    const checked = [...sample.map((x) => ({ url: x.url, status: x.status })), ...heads];
    const broken = { checked: checked.length, bad: checked.filter((x) => x.status >= 400) };
    const modified = [f.ld.dateModified, f.modifiedMeta, main.headers['last-modified']].map((d) => (d ? Date.parse(d) : NaN)).find((x) => isFinite(x) && x <= now + DAY) || null;
    const gsc = gscStats(now);
    const brand = nz(u.hostname.replace(/^www\./, '').split('.')[0]).replace(/ /g, '');
    let gscTop10 = null, brandSearch = null;
    if (db.prepare('SELECT 1 FROM gsc_queries LIMIT 1').get()) {
      gscTop10 = db.prepare('SELECT COUNT(*) n FROM gsc_queries WHERE position <= 10 AND impressions > 0').get().n;
      const Q = db.prepare('SELECT query, clicks FROM gsc_queries').all().filter((r) => brand.length >= 3 && nz(r.query).replace(/ /g, '').includes(brand));
      brandSearch = { n: Q.length, clicks: Q.reduce((s, r) => s + (r.clicks || 0), 0) };
    }
    const ctx = {
      now, u, finalUrl, kw, f, headers: main.headers, status: main.status, redirects: main.redirects, ttfb: main.ttfb,
      httpRedirect: httpR && !httpR.error ? { status: httpR.status, location: httpR.location } : null,
      wwwAlt: wwwR ? (wwwR.error ? { error: wwwR.error } : { status: wwwR.status, location: wwwR.location, url: `${u.protocol}//${altHost}${u.pathname}` }) : null,
      notFound: nfR.error ? null : nfR.status, robots, sitemap, psi: speed, sample, broken, modified, gsc, gscTop10, brand, brandSearch,
      ga4: ga4Stats(u.pathname), uptime: uptimeOf(host(finalUrl), now),
      bot: botR.error ? null : { status: botR.status, ...(botR.status === 200 ? (({ title, words }) => ({ title, words }))(seoFacts(botR.body, finalUrl)) : { title: '', words: 0 }) },
      vietnamese: (f.text.match(/[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/gi) || []).length > f.text.length * 0.02,
    };
    const results = {};
    for (const x of FACTORS) if (x.check) { try { results[x.id] = x.check(ctx); } catch (e) { results[x.id] = NA('Lỗi khi kiểm tra: ' + e.message); } }
    const sc = score(results, manualMap());
    const facts = {
      finalUrl, keyword: kwRaw, title: f.title, description: f.description, h1: f.h1, h2: f.h2.slice(0, 15), words: f.words, status: main.status, ttfb: main.ttfb, redirects: main.redirects,
      psi: speed, robots: { ok: robots.ok, blocked: robots.blocked || null }, sitemap: { ok: sitemap.ok, url: sitemap.url || null, count: sitemap.count || 0, has: !!sitemap.has },
      sample: sample.map(({ url: s, status, title, words }) => ({ url: s, status, title, words })), broken, gsc, ga4: ctx.ga4, schema: f.ld.types,
    };
    let ai = null, usage = {}, error = null;
    if (apiKey() && kw && wantAi) {
      try {
        const bad = sc.fixes.slice(0, 12).map((i) => ({ factor: i.name, status: i.s, measured: i.v }));
        const r = await claudeJson({ key: apiKey(), ...(aiFetch ? { fetchImpl: aiFetch } : {}), system: SYSTEM, schema: SCHEMA, maxTokens: 6000,
          user: `Từ khóa chính: "${kwRaw}"\nDữ liệu trang (JSON):\n${JSON.stringify({ url: finalUrl, title: f.title, description: f.description, h1: f.h1, h2: f.h2.slice(0, 15), h3: f.h3.slice(0, 15), words: f.words, text_start: f.text.slice(0, 4000), failing_factors: bad })}` });
        ai = r.out; usage = r.usage || {};
      } catch (e) { error = 'AI: ' + e.message; }
    }
    const id = ins.run(finalUrl, kwRaw, now, sc.score, sc.coverage, JSON.stringify(results), JSON.stringify(facts), ai ? JSON.stringify(ai) : null, usage.input_tokens || 0, usage.output_tokens || 0, error).lastInsertRowid;
    return getOne(Number(id));
  }

  function manualMap() { return Object.fromEntries(db.prepare('SELECT * FROM seo_manual').all().map((r) => [r.factor, r])); }
  function shape(r) {
    if (!r) return null;
    const results = r.results ? JSON.parse(r.results) : null;
    const out = { id: r.id, url: r.url, keyword: r.keyword, kind: r.kind || 'own', trigger: r.trigger || 'manual', created_at: r.created_at, error: r.error, savedScore: r.score, facts: r.facts ? JSON.parse(r.facts) : null,
      ai: r.ai ? JSON.parse(r.ai) : null, costUsd: estimateUsd(r.input_tokens || 0, r.output_tokens || 0), ...(results ? score(results, manualMap()) : {}) };
    if (results && out.kind === 'own') {
      out.prev = diff(r, results);
      out.trend = db.prepare("SELECT id, created_at, score FROM seo_audits WHERE url = ? AND COALESCE(kind,'own') = 'own' AND score IS NOT NULL AND id <= ? ORDER BY id DESC LIMIT 20").all(r.url, r.id).reverse();
      out.monitored = !!db.prepare('SELECT 1 FROM seo_monitor WHERE url = ?').get(r.url);
    }
    return out;
  }
  // So với lần chấm trước của cùng trang: yếu tố đã sửa (trước chưa đạt → nay đạt) và yếu tố mới lỗi (trước đạt → nay chưa đạt)
  function diff(r, results) {
    const p = db.prepare("SELECT id, created_at, score, results FROM seo_audits WHERE url = ? AND COALESCE(kind,'own') = 'own' AND id < ? AND results IS NOT NULL ORDER BY id DESC LIMIT 1").get(r.url, r.id);
    if (!p) return null;
    const old = JSON.parse(p.results), rank = { pass: 2, warn: 1, fail: 0 }, fixed = [], worse = [];
    for (const x of FACTORS) {
      if (!x.check) continue;
      const a = old[x.id]?.s, b = results[x.id]?.s;
      if (rank[a] == null || rank[b] == null || a === b) continue;
      (rank[b] > rank[a] ? fixed : worse).push({ id: x.id, name: x.name, w: x.w, from: a, to: b, v: results[x.id].v });
    }
    worse.sort((a, b) => b.w - a.w);
    return { id: p.id, created_at: p.created_at, score: p.score, delta: r.score != null && p.score != null ? r.score - p.score : null, fixed, worse };
  }
  const getOne = (id) => shape(db.prepare('SELECT * FROM seo_audits WHERE id = ?').get(id));

  let running = null;
  function run(opts) {
    if (running) throw new Error('Đang chấm một trang khác, chờ xong rồi thử lại.');
    running = audit(opts).finally(() => { running = null; });
    return running;
  }

  // So với đối thủ: chấm trang đối thủ cùng từ khóa (không gọi AI), dùng lần chấm trang mình trong 24 giờ nếu có
  function compare({ url, competitor, keyword = '', now = Date.now() }) {
    if (running) throw new Error('Đang chấm một trang khác, chờ xong rồi thử lại.');
    if (host(url) && host(url) === host(competitor)) throw new Error('Trang đối thủ phải ở tên miền khác');
    running = (async () => {
      const kwN = nz(keyword);
      let mine = db.prepare("SELECT id, keyword FROM seo_audits WHERE url = ? AND COALESCE(kind,'own') = 'own' AND results IS NOT NULL AND created_at >= ? ORDER BY id DESC LIMIT 1").get(url, now - DAY);
      if (mine && kwN && nz(mine.keyword) !== kwN) mine = null;
      const A = mine ? getOne(mine.id) : await audit({ url, keyword, now, trigger: 'compare' });
      if (!A.items) throw new Error(A.error || 'Không chấm được trang của bạn');
      const C = await audit({ url: competitor, keyword: A.keyword || keyword, now, kind: 'competitor', trigger: 'compare', ai: false });
      if (!C.items) throw new Error(C.error || 'Không chấm được trang đối thủ');
      try { settings?.set?.({ _seoCompare: JSON.stringify({ a: A.id, c: C.id }) }); } catch { /* không lưu được: vẫn trả kết quả */ }
      return comparison(A, C);
    })().finally(() => { running = null; });
    return running;
  }
  function comparison(A, C) {
    const rank = { pass: 2, warn: 1, fail: 0 }, theyBetter = [], weBetter = [];
    const cm = new Map(C.items.map((i) => [i.id, i]));
    for (const i of A.items) {
      const c = cm.get(i.id);
      if (!i.auto || !c || rank[i.s] == null || rank[c.s] == null || i.s === c.s) continue;
      const row = { id: i.id, g: i.g, w: i.w, name: i.name, fix: i.fix, mine: { s: i.s, v: i.v }, theirs: { s: c.s, v: c.v } };
      (rank[c.s] > rank[i.s] ? theyBetter : weBetter).push(row);
    }
    const by = (a) => a.sort((x, y) => y.w - x.w);
    const pick = (x) => ({ id: x.id, url: x.url, keyword: x.keyword, score: x.score, autoScore: x.autoScore, words: x.facts?.words ?? null, psi: x.facts?.psi?.performance ?? null,
      lcp: x.facts?.psi?.lcp ?? null, schema: x.facts?.schema || [], h2: (x.facts?.h2 || []).length, title: x.facts?.title || '', groups: x.groups.map((g) => ({ key: g.key, label: g.label, score: g.score })) });
    return { mine: pick(A), theirs: pick(C), theyBetter: by(theyBetter), weBetter: by(weBetter) };
  }
  function lastComparison(url) {
    let k = null; try { k = JSON.parse(settings?.get?.('_seoCompare') || 'null'); } catch { /* hỏng: bỏ qua */ }
    if (!k) return null;
    const A = getOne(k.a), C = getOne(k.c);
    return A?.items && C?.items && A.url === url ? comparison(A, C) : null;
  }

  // Trang theo dõi: chấm lại tự động mỗi tuần (seokw.tick), tối đa 5 trang
  function setMonitor(url, keyword = '', on = true, by = '') {
    if (!on) { db.prepare('DELETE FROM seo_monitor WHERE url = ?').run(url); return; }
    if (!publicUrl(url)) throw new Error('Nhập địa chỉ trang công khai, vd https://tenmien.vn/trang');
    if (db.prepare('SELECT COUNT(*) n FROM seo_monitor').get().n >= 5 && !db.prepare('SELECT 1 FROM seo_monitor WHERE url = ?').get(url)) throw new Error('Theo dõi tối đa 5 trang — bỏ bớt trang cũ trước');
    db.prepare('INSERT OR REPLACE INTO seo_monitor (url, keyword, added_at, by_name) VALUES (?,?,?,?)').run(url, String(keyword || '').slice(0, 120), Date.now(), String(by || '').slice(0, 60));
  }

  // Góp vào Việc cần làm: lỗi nghiêm trọng (trọng số 3) của lần chấm gần nhất mỗi trang
  function insightItems() {
    const out = [];
    for (const r of db.prepare("SELECT id FROM seo_audits WHERE id IN (SELECT MAX(id) FROM seo_audits WHERE COALESCE(kind,'own') = 'own' AND results IS NOT NULL GROUP BY url) ORDER BY id DESC LIMIT 5").all()) {
      const a = getOne(r.id);
      for (const i of (a.fixes || []).filter((x) => x.s === 'fail' && x.w >= 3).slice(0, 3)) {
        out.push({ key: `seo200|${a.url}|${i.id}`, kind: 'seo200', tab: 'seo200', priority: 3e5 + i.impact * 1e4, title: `SEO: ${i.name} — ${a.url.replace(/^https?:\/\//, '')}`,
          detail: `${i.v}. Cách sửa: ${i.fix}`, impact: 'Lỗi SEO nghiêm trọng (trọng số cao)', actions: ['task', 'dismiss'] });
      }
    }
    return out;
  }

  function setManual(id, status, note = '', by = '') {
    const x = BY_ID.get(String(id));
    if (!x) throw new Error('Không có yếu tố này');
    if (x.check) throw new Error('Yếu tố này được đo tự động');
    if (status === '' || status == null || status === 'todo') { db.prepare('DELETE FROM seo_manual WHERE factor = ?').run(x.id); return; }
    if (!STATUS.includes(status)) throw new Error('Trạng thái không hợp lệ');
    db.prepare('INSERT OR REPLACE INTO seo_manual VALUES (?,?,?,?,?)').run(x.id, status, String(note || '').slice(0, 300), Date.now(), String(by || '').slice(0, 60));
  }

  function candidates() {
    const out = [];
    try { for (const p of lpaudit?.pages?.(5) || []) out.push(p.url); } catch { /* chưa có dữ liệu */ }
    for (const r of db.prepare("SELECT url, MAX(id) m FROM seo_audits WHERE COALESCE(kind,'own') = 'own' GROUP BY url ORDER BY m DESC LIMIT 5").all()) out.push(r.url);
    return [...new Set(out)].slice(0, 8);
  }

  function status(id = null) {
    const latest = id ? getOne(Number(id)) : shape(db.prepare("SELECT * FROM seo_audits WHERE COALESCE(kind,'own') = 'own' ORDER BY id DESC LIMIT 1").get());
    return {
      ai: !!apiKey(), running: !!running, total: FACTORS.length, autoTotal: FACTORS.filter((x) => x.check).length, groups: GROUPS, candidates: candidates(),
      latest, manual: latest ? null : score({}, manualMap()),
      history: db.prepare("SELECT id, url, keyword, created_at, score, coverage, error, trigger FROM seo_audits WHERE COALESCE(kind,'own') = 'own' ORDER BY id DESC LIMIT 30").all(),
      weekly: settings?.get?.('seoWeekly') !== '0', monitored: db.prepare('SELECT url, keyword, added_at FROM seo_monitor ORDER BY added_at').all(),
      compare: latest?.url ? lastComparison(latest.url) : null,
    };
  }

  return { run, status, get: getOne, setManual, audit, compare, setMonitor, insightItems };
}
