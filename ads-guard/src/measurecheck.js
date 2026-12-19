// F2.3 Kiểm tra đo lường hằng ngày: hỏng gì thì thành 1 việc trong "Việc cần làm", kèm cách sửa / nút sửa.
// Gom 3 nguồn:
//  1. Trang đích quảng cáo nhiều lượt nhất: còn mã theo dõi t.js của dự án không, có thẻ Google (gtag / GTM) không,
//     có cơ chế đồng ý cookie khớp chế độ đã chọn không (Consent Mode của Google / adsGuard('consent')).
//  2. Google Ads báo tỉ lệ nhận chuyển đổi đẩy lên (offline conversion upload summary) và lỗi kèm theo.
//  3. Chất lượng dữ liệu (dataquality.js): mất mã click, đẩy lỗi, đồng bộ chậm, chênh lệch Google Ads ↔ website.
// Chạy tối đa 1 lần / ngày (hoặc khi bấm "Kiểm tra lại"), lưu kết quả để trang và Việc cần làm đọc nhanh.
import { publicUrl } from './adHealth.js';
import { monitorTargets } from './monitor.js';
import { dataQuality } from './dataquality.js';

const DAY = 86400_000;
const UA = 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36 AdsGuardCheck';

// Lỗi Google trả về khi nhận chuyển đổi → cách sửa
const UPLOAD_FIX = {
  CLICK_NOT_FOUND: 'Google không tìm thấy lượt click: thường do mã click bị sửa / thuộc tài khoản Google Ads khác. Kiểm tra website chỉ dùng cho 1 tài khoản Ads.',
  EXPIRED_CLICK: 'Chuyển đổi gửi lên quá 90 ngày sau lượt click.',
  CLICK_CONVERSION_ALREADY_EXISTS: 'Gửi trùng chuyển đổi: website và Ads Guard có thể đang cùng đẩy 1 hành động chuyển đổi.',
  CONVERSION_PRECEDES_CLICK: 'Giờ chuyển đổi trước giờ click: kiểm tra múi giờ tài khoản Google Ads (nên là GMT+7).',
  TOO_RECENT_CLICK: 'Gửi quá sớm sau lượt click — hệ thống sẽ tự gửi lại.',
  INVALID_CONVERSION_ACTION_TYPE: 'Hành động chuyển đổi nhận dữ liệu phải là loại "Nhập (Import) → Lượt click".',
  CUSTOMER_NOT_ACCEPTED_CUSTOMER_DATA_TERMS: 'Chưa đồng ý Điều khoản dữ liệu khách hàng: Google Ads → Mục tiêu → Chuyển đổi → Cài đặt.',
  UNPARSEABLE_GCLID: 'Mã click không hợp lệ: website đang sửa / cắt tham số gclid.',
};

// Đường dẫn bản sao do plugin tăng tốc (WP Rocket, LiteSpeed, Autoptimize…) tạo trên chính website
const COPY_PATH = /\/(wp-content|cache|litespeed|autoptimize)\//i;
const DELAY_TAG = /type\s*=\s*["']?(?:text\/)?(?:rocketlazyloadscript|litespeed\/javascript|pmdelayedscript|flying-scripts?)|data-(?:rocket-src|litespeed-src|wpmeteor)/i;

export function scanHtml(html, { tjsPath = '/t.js', base = 'https://x/' } = {}) {
  const tags = [...String(html).matchAll(/<script\b[^>]*\bsrc\s*=\s*["']?([^"'\s>]+)[^>]*>/gi)]
    .map((m) => { try { return { url: new URL(m[1].replace(/&amp;/g, '&'), base), tag: m[0] }; } catch { return null; } }).filter(Boolean);
  const tj = tags.filter((t) => /\/t\.js$/.test(t.url.pathname));
  const mine = tj.find((t) => t.url.pathname === tjsPath);
  // Bản sao của plugin: …/wp-content/cache/min/1/c/<dự án>/t.js — vẫn là mã của dự án này, chỉ bị chép về website
  const copied = !mine && tj.find((t) => COPY_PATH.test(t.url.pathname) && t.url.pathname.endsWith(tjsPath));
  const hit = mine || copied;
  const aw = [...new Set([...String(html).matchAll(/\b(AW-\d{6,12})\b/g)].map((m) => m[1]))];
  const ga = /googletagmanager\.com\/gtag\/js\?id=G-|\bG-[A-Z0-9]{6,12}\b/.test(html);
  const gtmIds = [...new Set([...String(html).matchAll(/\b(GTM-[A-Z0-9]{4,10})\b/g)].map((m) => m[1]))];
  const gtm = /googletagmanager\.com\/gtm\.js/.test(html) || gtmIds.length > 0;
  const gcm = /gtag\(\s*['"]consent['"]\s*,\s*['"]default['"]/.test(html) || /['"]consent['"]\s*,\s*['"]default['"]/.test(html);
  const cmp = /cookiebot|onetrust|cookieyes|iubenda|usercentrics|cookie-?law-?info|complianz|termly/i.test(html);
  const agConsent = /adsGuard\(\s*['"]consent['"]/.test(html);
  // Google Tag Gateway: thẻ Google tải từ chính tên miền website (…/đường-dẫn/?id=G-…) thay vì googletagmanager.com
  // → trình chặn quảng cáo / Safari ít chặn hơn. Google báo trung bình +14% chuyển đổi khi bật (GML On Air SEA 2026).
  let site = ''; try { site = new URL(base).hostname.replace(/^www\./, ''); } catch { /* bỏ */ }
  const tagId = (u) => /^(G|AW|GT|GTM|DC)-[A-Z0-9]{4,14}$/.test(u.searchParams.get('id') || '');
  const firstParty = (u) => !!site && (u.hostname.replace(/^www\./, '') === site || u.hostname.endsWith('.' + site)) && !/googletagmanager\.com$/.test(u.hostname);
  const tagGateway = tags.some((t) => firstParty(t.url) && tagId(t.url) && /gtag|gtm|\/$/.test(t.url.pathname));
  const googleCdn = tags.some((t) => /(^|\.)googletagmanager\.com$/.test(t.url.hostname));
  return { tjs: mine ? 'ok' : copied ? 'copied' : tj.length ? 'other' : 'missing', delayed: !!hit && DELAY_TAG.test(hit.tag), aw, ga, gtm, gtmIds, gcm, cmp, agConsent, tagGateway, googleCdn };
}

// Mã theo dõi gắn qua Google Tag Manager không có trong HTML trang → đọc container GTM (công khai) tìm …/t.js
export async function gtmTrackers(ids, fetchImpl = (...a) => fetch(...a)) {
  const out = [];
  for (const id of (ids || []).slice(0, 3)) {
    try {
      const r = await fetchImpl(`https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(15_000) });
      if (!r.ok) continue;
      const js = String(await r.text()).replace(/\\\//g, '/');
      for (const m of js.matchAll(/https?:\/\/[\w.-]+(?::\d+)?\/[^"'\s\\]*?t\.js\b/g)) { try { out.push(new URL(m[0])); } catch { /* bỏ */ } }
    } catch { /* không đọc được container: không kết luận */ }
  }
  return out.filter((u) => /\/t\.js$/.test(u.pathname));
}

export function makeMeasureCheck({ db, settings, tjsPath = () => '/t.js', fetchImpl = (...a) => fetch(...a), adsDiag = null, uploadOn = () => null, consentMode = () => 'off', now = () => Date.now() }) {
  const read = () => { try { return JSON.parse(settings.get('_measureCheck') || 'null'); } catch { return null; } };

  async function fetchPage(url) {
    let cur = url;
    for (let hop = 0; hop < 6; hop++) {
      if (!publicUrl(cur)) throw new Error('Địa chỉ không hợp lệ');
      const r = await fetchImpl(cur, { redirect: 'manual', signal: AbortSignal.timeout(20_000), headers: { 'user-agent': UA, accept: 'text/html,*/*' } });
      if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { try { await r.body?.cancel(); } catch { /* bỏ */ } cur = new URL(r.headers.get('location'), cur).href; continue; }
      if (r.status >= 400) throw new Error(`Trang trả về lỗi ${r.status}`);
      return { url: cur, html: String(await r.text()).slice(0, 3_000_000) };
    }
    throw new Error('Trang chuyển hướng quá nhiều lần');
  }

  async function run({ force = false, at = now() } = {}) {
    const last = read();
    if (!force && last && at - last.at < DAY) return last;
    const issues = [];
    const add = (x) => issues.push({ level: 'warning', ...x });

    // 1. Trang đích
    let site = null;
    const url = monitorTargets(db, at)[0] || null;
    if (url) {
      try {
        const p = await fetchPage(url);
        const s = scanHtml(p.html, { tjsPath: tjsPath(), base: p.url });
        if (s.tjs === 'missing' && s.gtmIds.length) {
          const g = await gtmTrackers(s.gtmIds, fetchImpl);
          if (g.some((u) => u.pathname === tjsPath())) s.tjs = 'gtm'; else if (g.length) s.tjs = 'other';
        }
        site = { url, ...s };
        if (s.tjs === 'missing') add({ key: 'mc_tjs', level: 'critical', title: 'Trang đích quảng cáo không còn mã theo dõi Ads Guard', detail: `${url} — không thấy t.js. Không có mã thì không đo được khách, không chống được click ảo. Thường do sửa giao diện / đổi plugin.`, fix: 'Gắn lại mã theo dõi (Kết nối → Gắn mã theo dõi). Nếu dùng plugin cache, xoá cache sau khi gắn.', href: '/connect', cta: 'Gắn lại mã' });
        else if (s.tjs === 'copied') add({ key: 'mc_tjs', level: 'critical', title: 'Mã theo dõi bị plugin tăng tốc sao chép về website', detail: `${url} — t.js bị lưu thành bản sao trên website${s.delayed ? ' và chỉ chạy khi khách chạm/cuộn' : ''}. Bản sao là bản cũ, có thể gửi số liệu sai chỗ; khách/bot vào rồi thoát không được ghi nhận.`, fix: 'WP Rocket → File Optimization và Delay JavaScript execution → Excluded JavaScript Files: thêm tên máy chủ Ads Guard (và adsGuard). LiteSpeed / Perfmatters / Autoptimize: thêm vào danh sách loại trừ tương tự. Sau đó xoá cache.', href: '/connect', cta: 'Xem mã theo dõi' });
        else if (s.tjs === 'ok' && s.delayed) add({ key: 'mc_tjs', level: 'warning', title: 'Mã theo dõi bị trì hoãn tới khi khách chạm trang', detail: `${url} — plugin tăng tốc chỉ chạy t.js khi khách chạm/cuộn → khách và bot vào rồi thoát ngay không được ghi nhận, chống click ảo bỏ sót.`, fix: 'Loại trừ tên máy chủ Ads Guard và adsGuard khỏi mục trì hoãn JavaScript (WP Rocket: Delay JavaScript execution; LiteSpeed: JS Delayed), rồi xoá cache.', href: '/connect', cta: 'Xem mã theo dõi' });
        else if (s.tjs === 'other') add({ key: 'mc_tjs', level: 'critical', title: 'Trang đích đang gắn mã theo dõi của dự án khác', detail: `${url} có t.js nhưng không phải của dự án này — dữ liệu đang chảy sang nơi khác.`, fix: 'Thay bằng mã theo dõi của dự án này (Kết nối → Gắn mã theo dõi).', href: '/connect', cta: 'Lấy đúng mã' });
        if (!s.aw.length && !s.gtm && !s.ga) add({ key: 'mc_gtag', level: 'warning', title: 'Trang đích không có thẻ Google (gtag / Tag Manager)', detail: `${url} — thiếu thẻ Google thì không có danh sách remarketing, Enhanced Conversions trên web và chuyển đổi do Google tự đo.`, fix: 'Thêm thẻ Google (Google Ads → Công cụ → Trình quản lý thẻ Google) hoặc dùng Google Tag Manager. Chuyển đổi do Ads Guard đẩy vẫn hoạt động.', href: '/measure#cai-dat', cta: 'Xem hướng dẫn' });
        // G4.1 Có thẻ Google nhưng tải từ googletagmanager.com → gợi ý bật Google Tag Gateway (miễn phí)
        if ((s.aw.length || s.gtm || s.ga) && s.googleCdn && !s.tagGateway) add({ key: 'mc_gateway', level: 'info', title: 'Chưa bật Google Tag Gateway: thẻ Google dễ bị trình duyệt / chặn quảng cáo chặn', detail: `${url} — thẻ Google đang tải từ googletagmanager.com. Google Tag Gateway phục vụ thẻ từ chính tên miền website, đỡ mất tín hiệu ở Safari và trình chặn quảng cáo; Google báo nhà quảng cáo bật tính năng này có thêm trung bình 14% chuyển đổi (số nội bộ của Google).`, fix: 'Nếu website chạy qua Cloudflare: Google Tag Manager hoặc Google Ads → Quản trị → Google tag → Quản lý → Cài đặt Google Tag Gateway → chọn Cloudflare, bấm bật (miễn phí). Hosting khác: làm theo hướng dẫn "Google tag gateway for advertisers" của Google (cấu hình đường dẫn chuyển tiếp trên máy chủ / CDN). Sau khi bật, bấm Kiểm tra lại.', href: '/measure#cai-dat', cta: 'Xem cách bật' });
        const cm = consentMode();
        if (cm === 'banner' && ['ok', 'gtm'].includes(s.tjs)) site.agBanner = true; // banner nằm trong t.js, không thấy trong HTML
        if (cm === 'off' && !s.gcm && !s.cmp && !s.agConsent) add({ key: 'mc_consent', level: 'warning', title: 'Website chưa xin đồng ý trước khi theo dõi khách (Luật 91/2025)', detail: `${url} — không thấy banner đồng ý cookie hay Consent Mode. Từ 01/01/2026, Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15 yêu cầu có đồng ý trước khi thu thập dữ liệu qua theo dõi website để quảng cáo; Nghị định 330/2026 phạt tới 50 triệu đồng mỗi hành vi.`, fix: 'Bật banner đồng ý có sẵn: Cài đặt → Dữ liệu cá nhân → "Hiện banner đồng ý có sẵn của Ads Guard". Không cần sửa website.', href: '/settings#sec-privacy', cta: 'Bật banner đồng ý' });
        if (cm === 'gcm' && !s.gcm && !s.cmp) add({ key: 'mc_consent', level: 'warning', title: 'Đã chọn "theo Consent Mode của Google" nhưng trang không khai báo đồng ý', detail: `${url} — không thấy gtag('consent','default', …) hay công cụ đồng ý cookie. Ads Guard sẽ coi như khách chưa đồng ý (không lấy dấu vân tay thiết bị).`, fix: 'Thêm Consent Mode / banner đồng ý cookie, hoặc đổi chế độ đồng ý ở Cài đặt → Dữ liệu cá nhân.', href: '/settings#sec-privacy', cta: 'Đổi chế độ' });
        if (cm === 'required' && !s.agConsent && !s.cmp) add({ key: 'mc_consent', level: 'warning', title: 'Bắt buộc đồng ý nhưng website chưa gọi adsGuard(\'consent\', true)', detail: `${url} — không thấy lệnh báo khách đã đồng ý. Ads Guard sẽ không lấy dấu vân tay thiết bị → chống click ảo theo thiết bị kém chính xác.`, fix: 'Gọi adsGuard(\'consent\', true) khi khách bấm "Đồng ý" trên banner cookie.', href: '/settings#sec-privacy', cta: 'Xem hướng dẫn' });
      } catch (e) {
        site = { url, error: e.message };
        add({ key: 'mc_site', level: 'critical', title: 'Không mở được trang đích quảng cáo để kiểm tra', detail: `${url} — ${e.message}.`, fix: 'Mở thử trang trên điện thoại. Nếu trang lỗi, khách bấm quảng cáo cũng không vào được.', href: '/optimize#suc-khoe', cta: 'Kiểm tra link' });
      }
    }

    // 2. Google Ads báo tỉ lệ nhận chuyển đổi
    let google = null;
    if (adsDiag) {
      try {
        const d = await adsDiag();
        const cs = (d?.clients || []).filter((c) => c.total > 0);
        if (cs.length) {
          const total = cs.reduce((a, c) => a + c.total, 0), ok = cs.reduce((a, c) => a + c.ok, 0);
          const alerts = cs.flatMap((c) => c.alerts).filter((x) => x.pct > 0).sort((a, b) => b.pct - a.pct);
          google = { total, ok, rate: total ? ok / total : null, alerts: alerts.slice(0, 5) };
          if (total >= 10 && ok / total < 0.9) {
            const top = alerts[0];
            add({ key: 'mc_upload', level: ok / total < 0.7 ? 'critical' : 'warning', title: `Google chỉ nhận ${Math.round(ok / total * 100)}% chuyển đổi Ads Guard đẩy lên`,
              detail: `${ok}/${total} chuyển đổi được nhận (Google Ads tự báo).${top ? ` Lỗi nhiều nhất: ${top.error} (${Math.round(top.pct * 100)}%).` : ''}`,
              fix: (top && UPLOAD_FIX[top.error]) || 'Xem chi tiết lỗi ở Đo lường → Số có khớp không → Chẩn đoán.', href: '/measure#doi-chieu', cta: 'Xem chẩn đoán' });
          }
        }
      } catch (e) { google = { error: e.message }; }
    }

    // 3. Chất lượng dữ liệu
    const dq = dataQuality(db, { days: 7, now: at, uploadOn: uploadOn() });
    const DQ = {
      gclid_land: ['Bật tự gắn thẻ (auto-tagging) trong Google Ads; tăng tốc trang đích; bỏ chuyển hướng làm mất tham số URL.', '/measure#chat-luong'],
      gclid_lost: ['Sửa chuyển hướng (http→https, www, trang trung gian) để giữ nguyên tham số ?gclid=…', '/measure#chat-luong'],
      upload: ['Xem lỗi gần nhất; thường do hết hạn đăng nhập Google hoặc sai hành động chuyển đổi.', '/measure#cai-dat'],
      sync: ['Vào Kết nối kiểm tra đăng nhập Google còn hạn.', '/connect'],
      gap: ['Đặt đúng 1 hành động chuyển đổi chính, đếm "Một lần"; không để thẻ Google và Ads Guard cùng đẩy 1 hành động.', '/measure#doi-chieu'],
      schema: ['Xoá cache website / CDN để tải mã theo dõi bản mới.', '/measure#chat-luong'],
      real_ip: ['Ứng dụng đang thấy IP máy chủ trung gian thay vì IP khách: kiểm tra TRUST_PROXY, thêm dải proxy vào TRUSTED_PROXIES.', '/measure#chat-luong'],
    };
    for (const i of dq.items) {
      if (i.status !== 'bad' && !(i.status === 'warn' && ['gclid_land', 'upload', 'sync', 'gap'].includes(i.key))) continue;
      const [fix, href] = DQ[i.key] || ['Xem chi tiết ở Chất lượng dữ liệu.', '/measure#chat-luong'];
      add({ key: 'mc_dq_' + i.key, level: i.status === 'bad' ? 'critical' : 'warning', title: i.label + (i.status === 'bad' ? ': có vấn đề' : ': cần xem'), detail: i.detail, fix, href, cta: 'Xem cách sửa' });
    }

    const out = { at, site, google, issues, ok: !issues.some((i) => i.level !== 'info') }; // gợi ý (info) không làm "có lỗi"
    settings.set({ _measureCheck: JSON.stringify(out) });
    return out;
  }

  // Việc cần làm: mỗi lỗi 1 việc (đọc kết quả đã lưu, không gọi mạng)
  function todo() {
    const r = read(); if (!r) return [];
    return r.issues.map((x) => ({ key: x.key, level: x.level, perm: 'dashboard.view', title: x.title, detail: `${x.detail} Cách sửa: ${x.fix}`, href: x.href, cta: x.cta || 'Sửa' }));
  }
  return { run, read, todo };
}
