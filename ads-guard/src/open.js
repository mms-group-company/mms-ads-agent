// 🔌 Kết nối mở:
//  8. Máy chủ MCP (Claude, ChatGPT, Cursor… hỏi số liệu Ads Guard) — Streamable HTTP, JSON-RPC, CHỈ ĐỌC
//  9. Xuất CSV cho Google Sheets (=IMPORTDATA) / Looker Studio (qua Google Sheets) — số tổng hợp, không có thông tin khách
// 10. Plugin WordPress (.zip) + mẫu thẻ Google Tag Manager (.tpl) gắn mã theo dõi 1 lần bấm
// Cả 8 và 9 dùng chung 1 "khoá dữ liệu" nằm trong đường dẫn; đổi khoá là link cũ hết hiệu lực.
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { config, enabled } from './config.js';
import { fetchGa4Realtime } from './google.js';
import { rangeFromQuery, compareRange } from './range.js';
import { nameLabel } from './convlist.js';
import { trackedCost } from './tracking.js';
import { makeDeepAds } from './deepads.js';
import { makeWebDeep } from './webdeep.js';
import { makeAdsMore } from './adsmore.js';
import { rankWeekly, makeSeoKw } from './seokw.js';

const DAY = 86400_000;
const VN = "date(started_at / 1000 + 25200, 'unixepoch')";
const r0 = (x) => Math.round(x || 0);
const r1 = (x) => Math.round((x || 0) * 10) / 10;
// Chỉ giữ đường dẫn trang (bỏ tên miền + ?tham số có thể chứa thông tin khách)
const pathOnly = (u) => { const s = String(u || ''); if (!s) return ''; try { return new URL(s).pathname; } catch { return s.split(/[?#]/)[0]; } };
const maskIp = (ip) => String(ip || '').replace(/\.\d+$/, '.x').replace(/(:[0-9a-f]*){1,4}$/i, ':…');
const safe = (fn, d) => { try { return fn(); } catch { return d; } };
const safeTerm = (t) => !/\d{7,}|@/.test(String(t).replace(/[\s.-]/g, ''));
export const MCP_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

// ---------- CSV ----------
const cell = (v) => { if (v == null) return ''; const s = String(v); return /[",\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"` : s; };
export const toCsv = (cols, rows) => [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n') + '\n';

// ---------- ZIP (không nén, đủ cho WordPress) ----------
export function zip(files) {
  const parts = [], central = []; let off = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content), nm = Buffer.from(name), crc = zlib.crc32(data);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(0, 8);
    h.writeUInt32LE(0, 10); h.writeUInt32LE(crc, 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(nm.length, 26); h.writeUInt16LE(0, 28);
    parts.push(h, nm, data);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(0, 10);
    c.writeUInt32LE(0, 12); c.writeUInt32LE(crc, 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(nm.length, 28);
    c.writeUInt32LE(name.endsWith('/') ? 0x10 : 0, 38); c.writeUInt32LE(off, 42);
    central.push(c, nm);
    off += h.length + nm.length + data.length;
  }
  const cd = Buffer.concat(central), n = Object.keys(files).length;
  const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(n, 8); e.writeUInt16LE(n, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, e]);
}


// ---------- Skill cho Claude: hướng dẫn Claude dùng connector MCP của Ads Guard ----------
export const SKILL_MD = `---
name: mms-ads-guard
description: Phân tích và giao việc quảng cáo Google Ads bằng dữ liệu của MMS Ads Guard (connector MCP "MMS ADS GUARD"). Dùng khi người dùng hỏi về chi phí, CPA, chiến dịch, từ khóa lãng phí, click ảo / IP đáng ngờ, khách tiềm năng (lead), chuyển đổi, dựng chiến dịch mới, việc cần làm hôm nay, báo cáo sáng / tuần, hoặc muốn chia việc tối ưu quảng cáo cho nhân viên.
---

# MMS Ads Guard — trợ lý phân tích & giao việc Google Ads

Dữ liệu lấy từ connector MCP **MMS ADS GUARD**. Đường dẫn thường chỉ cho xem; nếu chủ tài khoản bật **Cho trợ lý AI sửa Google Ads** (trang Kết nối) thì connector có thêm công cụ sửa (xem mục *Sửa Google Ads*). Nếu không thấy các công cụ bên dưới, nhắc người dùng bật connector trong ô chat (nút + hoặc biểu tượng công cụ → bật MMS ADS GUARD) hoặc thêm connector ở Cài đặt → Connectors với đường dẫn MCP lấy ở trang Kết nối của Ads Guard.

## Quy tắc
- Trả lời bằng **tiếng Việt**, ngắn gọn, dễ hiểu cho người không chuyên. Tiền là **VND** (viết 1.250.000 ₫).
- Luôn gọi công cụ để lấy số thật trước khi kết luận; không đoán số. Ghi rõ khoảng thời gian của số liệu.
- Không có công cụ \`apply_fix\` = connector chỉ xem: không hứa đã sửa Google Ads. Mỗi đề xuất phải nói rõ *làm ở đâu* (trang của Ads Guard hoặc Google Ads) và *ai làm*.
- Không hỏi / không ghi tên, số điện thoại, email khách hàng. Dữ liệu đã ẩn những thông tin này; IP đã che số cuối.
- Thay đổi trên Google Ads chỉ thực hiện sau khi người dùng đồng ý rõ ràng (trong Ads Guard hoặc trong cuộc trò chuyện sau khi xem bảng xem trước).

## Công cụ & khi nào dùng
| Câu hỏi | Công cụ |
|---|---|
| Tình hình chung, chi tiêu, CPA, so với kỳ trước | \`overview\` (có thể kèm \`daily\` để xem xu hướng từng ngày) |
| Chiến dịch nào tốt / tệ | \`campaigns\` |
| Vì sao CPA tăng | \`why_cpa\` |
| Click ảo, IP đáng ngờ, đã chặn chưa | \`fraud_ips\` |
| Từ khóa / cụm tìm kiếm tốn tiền không ra khách | \`wasted_terms\` |
| Từng từ khóa: chi phí, CPA, điểm chất lượng 1–10 và 3 thành phần, khách từ website | \`keyword_performance\` (sort: cost / waste / low_qs / best) |
| Click ảo theo giờ trong ngày và theo thiết bị, giờ nào nên giảm giá thầu | \`click_quality\` |
| Giờ / thứ nào ra chuyển đổi, nên chạy lịch nào (số Google báo) | \`ads_hours\` |
| Độ tuổi, giới tính, tỉnh thành; tiền rơi vào người ngoài vùng nhắm | \`ads_audience\` |
| Cuộc gọi từ quảng cáo, gọi nhỡ | \`ads_calls\` |
| Google đang tối ưu theo mục tiêu nào, có đúng là khách thật không | \`conversion_goals\` |
| Tăng / giảm ngân sách hoặc CPA mục tiêu thì được thêm bao nhiêu chuyển đổi | \`budget_simulations\` |
| SEO: từ khóa tự nhiên theo từng trang, thiết bị, quốc gia | \`search_console_pages\` |
| Google đã index trang nào, trang đích quảng cáo có bị lỗi index không | \`index_status\` |
| GA4: nguồn / phương tiện, sự kiện, trang đích mọi kênh, tỉnh thành, khách mới / quay lại | \`ga4_breakdown\` |
| Tệp đối tượng nào ra khách, tệp nào lãng phí | \`audience_performance\` |
| Trang đích nào chậm / tốn tiền không ra chuyển đổi (số Google) | \`landing_pages_google\` |
| Từ khóa đã lên top SEO mà vẫn trả tiền / chỉ có khách nhờ quảng cáo | \`paid_vs_organic\` |
| Chiến dịch Hiển thị / YouTube: chủ đề, từ khóa, video | \`display_video\` |
| Lead Form của Google | \`lead_forms\` |
| Sitemap đã gửi có lỗi không, Google tải lần cuối khi nào | \`sitemaps\` |
| Khách rơi ở bước nào trên web (phễu GA4) | \`ga4_funnel\` |
| Đang có bao nhiêu người trên web ngay lúc này | \`ga4_realtime\` |
| Thứ hạng SEO tuần này so với tuần trước, từ khóa lên / xuống / rơi khỏi top 10 | \`seo_rank_weekly\` |
| Số khách tiềm năng, chất lượng, nguồn | \`leads_summary\` |
| Chuyển đổi: loại, hợp lệ / đáng ngờ / trùng, đã đẩy về Ads chưa | \`conversions_summary\`, chi tiết từng dòng \`conversions\` |
| Tài khoản đang khỏe không, điểm sức khỏe, tuần này cần làm gì | \`weekly_coach\` |
| Dựng chiến dịch mới, ngân sách, đo lường, trang đích, giai đoạn học, lộ trình giá thầu, việc hôm nay | \`setup_status\` |
| Các thay đổi đang chờ duyệt | \`pending_actions\` |

## Sửa Google Ads (chỉ khi có công cụ \`apply_fix\`)
1. \`list_fixes\` để xem việc sửa được ngay (Ads Guard tự tìm) và việc theo yêu cầu: \`campaign_status\` (tạm dừng / bật), \`campaign_budget\` (ngân sách ngày), \`negatives\` (từ khóa phủ định). Chặn IP click ảo: \`ip_flags\`. Cụm từ lãng phí: \`waste\`.
2. \`preview_fix\` → trình bày bảng thay đổi (mỗi dòng: đổi gì, vì sao, hoàn tác được không) và **hỏi người dùng đồng ý**.
3. Chỉ khi người dùng đồng ý rõ ràng ("ok", "làm đi") mới gọi \`apply_fix\` với \`user_confirmed: true\` và đúng các \`ids\` họ chọn. Không tự gộp thêm dòng.
4. Báo kết quả kèm \`fix_id\`, nói rõ cách hoàn tác (\`undo_fix\`). Thay đổi lớn được chuyển vào **Đề xuất chờ duyệt**: nói người dùng vào Tối ưu tự động để duyệt.
5. Không bao giờ sửa khi người dùng chỉ hỏi số liệu; không gọi \`undo_fix\` nếu người dùng không yêu cầu.

## Ngày bắt đầu ghi nhận khách
\`overview\` có \`tracking_since\`: ngày Ads Guard bắt đầu ghi nhận khách (gắn mã theo dõi). Chi phí Google Ads trước ngày đó có, nhưng khách / liên hệ / doanh thu thì chưa đo được.
Vì vậy \`cost_per_lead\`, \`roas\` chỉ tính chi phí từ \`tracking_since\` (phần trước là \`cost_before_tracking\`). Khi so với khách liên hệ hoặc kỳ trước, chỉ so các ngày từ \`tracking_since\` — không kết luận "Google đếm nhiều hơn website" khi khoảng thời gian có ngày chưa gắn mã.

## Quy trình mẫu

### Báo cáo sáng (khi được hỏi "hôm nay thế nào", "báo cáo sáng")
1. \`overview\` (hôm qua + 7 ngày) → \`campaigns\` → \`fraud_ips\` → \`pending_actions\`.
2. Trả lời theo khung: **Tóm tắt 3 dòng** → **Bất thường** (CPA, chi tiêu, click ảo) → **Việc cần làm hôm nay** (tối đa 5, xếp theo tiền tiết kiệm / khách tăng thêm).

### Giao việc cho nhân viên
Khi người dùng muốn chia việc: lấy số liệu cần thiết rồi lập bảng
| # | Việc | Vì sao (số liệu) | Làm ở đâu | Người làm | Hạn | Mức ưu tiên |
Mỗi việc phải cụ thể, kiểm tra được (vd. "Phủ định 6 cụm từ: …" thay vì "tối ưu từ khóa"). Nếu người dùng chưa nêu tên nhân viên thì để cột Người làm trống. Gợi ý tạo việc ở mục **Việc cần làm** của Ads Guard để theo dõi.

### CPA tăng / lãng phí
\`why_cpa\` → \`wasted_terms\` → \`campaigns\`. Nêu nguyên nhân chính bằng số (giá click, tỉ lệ ra khách, click ảo, từ khóa lạ), rồi 3 việc sửa.

### Người mới dựng chiến dịch
\`setup_status\`: nhắc CPA tối đa chịu được, mức ngân sách "Đủ để Google học", lỗi đo lường / trang đích còn đỏ, chiến dịch đang học (khuyên hạn chế sửa), việc trễ trong lịch 30 ngày. Hướng dẫn làm tiếp ở trang **Dựng chiến dịch** của Ads Guard.

## Trang trong Ads Guard để dẫn người dùng tới
Dựng chiến dịch (/setup) · Tối ưu tự động (/optimize) · Ads nâng cao (/adsplus) · Chống click ảo (/protect) · Khách hàng (/leads) · Danh sách chuyển đổi (/conversions) · Chỉ số (/kpi) · Việc cần làm (/tasks).
`;
export const claudeSkillZip = () => zip({ 'mms-ads-guard/': '', 'mms-ads-guard/SKILL.md': SKILL_MD });

const cleanUrl = (u) => String(u).replace(/['"\\<>\s]/g, '');

export function wpPlugin(scriptUrl) {
  const u = cleanUrl(scriptUrl);
  const php = `<?php
/**
 * Plugin Name: MMS Ads Guard
 * Description: Gắn mã theo dõi MMS Ads Guard (chống click ảo, đo chuyển đổi, bảo vệ quảng cáo) lên mọi trang của website.
 * Version: 1.0.0
 * Author: MMS Group
 * License: GPLv2 or later
 */
if (!defined('ABSPATH')) { exit; }
define('MMS_AG_DEFAULT_URL', '${u}');

function mms_ag_url() {
  $u = get_option('mms_ag_url');
  return $u ? $u : MMS_AG_DEFAULT_URL;
}

add_action('wp_head', function () {
  if (is_admin()) { return; }
  echo '<script>window.adsGuard=window.adsGuard||function(){(adsGuard.q=adsGuard.q||[]).push(arguments)};</script>' . "\\n";
  echo '<script src="' . esc_url(mms_ag_url()) . '" async></script>' . "\\n";
}, 1);

add_action('admin_init', function () {
  register_setting('mms_ag', 'mms_ag_url', array('sanitize_callback' => 'esc_url_raw'));
});

add_action('admin_menu', function () {
  add_options_page('MMS Ads Guard', 'MMS Ads Guard', 'manage_options', 'mms-ads-guard', 'mms_ag_settings_page');
});

add_filter('plugin_action_links_' . plugin_basename(__FILE__), function ($links) {
  array_unshift($links, '<a href="' . esc_url(admin_url('options-general.php?page=mms-ads-guard')) . '">Cài đặt</a>');
  return $links;
});

function mms_ag_settings_page() {
  if (!current_user_can('manage_options')) { return; } ?>
  <div class="wrap">
    <h1>MMS Ads Guard</h1>
    <p>Mã theo dõi đã tự gắn vào mọi trang. Không cần làm gì thêm.</p>
    <form method="post" action="options.php">
      <?php settings_fields('mms_ag'); ?>
      <p><label for="mms_ag_url"><b>Địa chỉ mã theo dõi</b> (chỉ đổi khi Ads Guard đổi địa chỉ):</label><br>
      <input type="url" id="mms_ag_url" name="mms_ag_url" class="regular-text" style="width:100%;max-width:640px" value="<?php echo esc_attr(mms_ag_url()); ?>"></p>
      <?php submit_button('Lưu'); ?>
    </form>
    <p>Kiểm tra: mở Ads Guard → Kết nối → bước "Gắn mã theo dõi" sẽ báo website đã gửi dữ liệu.</p>
  </div>
<?php }
`;
  const readme = `=== MMS Ads Guard ===
Stable tag: 1.0.0
License: GPLv2 or later

Gắn mã theo dõi MMS Ads Guard lên mọi trang (chống click ảo Google Ads, đo chuyển đổi).

== Cài đặt ==
1. WordPress → Plugin → Cài mới → Tải plugin lên → chọn file .zip này → Cài đặt → Kích hoạt.
2. Xong. Mã theo dõi tự gắn vào mọi trang.
`;
  return zip({ 'mms-ads-guard/': '', 'mms-ads-guard/mms-ads-guard.php': php, 'mms-ads-guard/readme.txt': readme });
}

export function gtmTemplate(scriptUrl) {
  const u = cleanUrl(scriptUrl);
  const origin = (() => { try { const x = new URL(u); return `${x.protocol}//${x.host}/*`; } catch { return u; } })();
  const info = { type: 'TAG', id: 'cvt_temp_public_id', version: 1, securityGroups: [], displayName: 'MMS Ads Guard', brand: { id: 'brand_dummy', displayName: 'MMS Group' },
    description: 'Gắn mã theo dõi MMS Ads Guard (chống click ảo, đo chuyển đổi). Kích hoạt: All Pages.', containerContexts: ['WEB'] };
  const params = [{ type: 'TEXT', name: 'scriptUrl', displayName: 'Địa chỉ mã theo dõi', simpleValueType: true, defaultValue: u, valueValidators: [{ type: 'NON_EMPTY' }] }];
  const perms = [{ instance: { key: { publicId: 'inject_script', versionId: '1' }, param: [{ key: 'urls', value: { type: 2, listItem: [{ type: 1, string: origin }] } }] },
    clientAnnotations: { isEditedByUser: true }, isRequired: true }];
  return `___TERMS_OF_SERVICE___

By creating or modifying this file you agree to Google Tag Manager's Community
Template Gallery Developer Terms of Service available at
https://developers.google.com/tag-manager/gallery-tos (or such other URL as
Google may provide), as modified from time to time.


___INFO___

${JSON.stringify(info, null, 2)}


___TEMPLATE_PARAMETERS___

${JSON.stringify(params, null, 2)}


___SANDBOXED_JS_FOR_WEB_TEMPLATE___

const injectScript = require('injectScript');
injectScript(data.scriptUrl, data.gtmOnSuccess, data.gtmOnFailure, 'mmsAdsGuard');


___WEB_PERMISSIONS___

${JSON.stringify(perms, null, 2)}


___TESTS___

scenarios: []


___NOTES___

MMS Ads Guard
`;
}

// Công cụ cấp tập đoàn (Giai đoạn 5): chỉ có trong MCP của dự án gốc (khoá của chủ tài khoản), không có ở khoá của từng khách.
// server.js gắn nguồn số liệu: { overview(), approvals(), assets() } — số đã gộp ở Phòng điều hành (src/chairman.js).
let groupProvider = null;
export const setGroupProvider = (p) => { groupProvider = p && typeof p.overview === 'function' ? p : null; };

export function makeOpen({ db, settings, whyCpa, convList, convCheck = null, setup, coach = null, fixes = null, isRoot = false }) {
  const key = () => settings.get('openKey') || '';
  const ensureKey = () => { let k = key(); if (!k) { k = crypto.randomBytes(18).toString('base64url'); settings.set({ openKey: k }); } return k; };
  const rotateKey = () => { settings.set({ openKey: crypto.randomBytes(18).toString('base64url') }); return key(); };
  // Tắt khoá dữ liệu = tắt luôn khoá sửa của trợ lý AI
  const disable = () => settings.set({ openKey: '', openWriteKey: '' });
  const same = (want, k) => { const a = Buffer.from(want), b = Buffer.from(String(k || '')); return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b); };
  const check = (k) => same(key(), k);
  // Khoá sửa: đường dẫn MCP RIÊNG cho phép trợ lý AI sửa Google Ads (xem trước → áp dụng → hoàn tác). Mặc định tắt.
  // Tách khỏi khoá dữ liệu vì khoá dữ liệu còn nằm trong công thức Google Sheets, ai xem bảng tính cũng thấy.
  const writeKey = () => settings.get('openWriteKey') || '';
  const enableWrite = () => { ensureKey(); settings.set({ openWriteKey: crypto.randomBytes(24).toString('base64url') }); return writeKey(); };
  const disableWrite = () => settings.set({ openWriteKey: '' });
  // Chế độ tuân thủ chính sách Google Ads API (mặc định BẬT): chính sách cấm MCP làm "proxy lập trình" ghi vào Google Ads.
  // Khi bật, apply_fix / undo_fix qua MCP KHÔNG đổi gì trên Google Ads — chỉ tạo YÊU CẦU; người có quyền "Thao tác Google Ads"
  // xem và bấm duyệt trong Ads Guard (Kết nối → Trợ lý AI) thì app mới thực hiện, ghi người duyệt là người thật.
  // Bản tự cài dùng dự án Google Cloud riêng có thể tắt (mcp.direct = 1) để AI sửa trực tiếp như trước.
  const direct = () => settings.get('mcp.direct') === '1';
  const setDirect = (on) => settings.set({ 'mcp.direct': on ? '1' : '0' });
  db.exec(`CREATE TABLE IF NOT EXISTS mcp_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, key TEXT, ids TEXT, params TEXT, fix_id INTEGER,
    summary TEXT, status TEXT DEFAULT 'pending', created_at INTEGER, decided_at INTEGER, decided_by TEXT, result TEXT)`);
  const REQ_TTL = 7 * 86400_000;
  function request(kind, o, now = Date.now()) {
    db.prepare("UPDATE mcp_requests SET status = 'expired' WHERE status = 'pending' AND created_at < ?").run(now - REQ_TTL);
    const id = Number(db.prepare('INSERT INTO mcp_requests (kind, key, ids, params, fix_id, summary, created_at) VALUES (?,?,?,?,?,?,?)')
      .run(kind, o.key || null, JSON.stringify(o.ids || []), JSON.stringify(o.params || {}), o.fix_id ?? null, String(o.summary || '').slice(0, 1000), now).lastInsertRowid);
    return id;
  }
  function requests({ all = false } = {}, now = Date.now()) {
    db.prepare("UPDATE mcp_requests SET status = 'expired' WHERE status = 'pending' AND created_at < ?").run(now - REQ_TTL);
    return db.prepare(`SELECT * FROM mcp_requests ${all ? '' : "WHERE status = 'pending'"} ORDER BY id DESC LIMIT 50`).all()
      .map((r) => ({ ...r, ids: JSON.parse(r.ids || '[]'), params: JSON.parse(r.params || '{}') }));
  }
  // Người thật duyệt / bỏ qua yêu cầu của trợ lý AI (who = tên người duyệt, đã kiểm quyền ở máy chủ)
  async function decideRequest(id, action, who, now = Date.now()) {
    const r = requests({ all: true }, now).find((x) => x.id === Number(id));
    if (!r) throw new Error('Không tìm thấy yêu cầu');
    if (r.status !== 'pending') return { ok: false, status: r.status, message: 'Yêu cầu này đã được xử lý hoặc hết hạn' };
    const claim = db.prepare("UPDATE mcp_requests SET status = 'running', decided_at = ?, decided_by = ? WHERE id = ? AND status = 'pending'").run(now, String(who || '').slice(0, 80), r.id);
    if (!claim.changes) return { ok: false, message: 'Yêu cầu vừa được người khác xử lý' };
    if (action !== 'approve') { db.prepare("UPDATE mcp_requests SET status = 'rejected', result = 'Đã bỏ qua' WHERE id = ?").run(r.id); return { ok: true, status: 'rejected', message: 'Đã bỏ qua yêu cầu của trợ lý AI' }; }
    let out;
    try {
      const by = `${String(who || 'Người duyệt').slice(0, 60)} (duyệt yêu cầu của Trợ lý AI)`;
      out = r.kind === 'undo' ? await fixes.undo(r.fix_id, by) : await fixes.apply(r.key, r.ids, by, now, r.params);
    } catch (e) { out = { ok: false, message: e.message }; }
    db.prepare('UPDATE mcp_requests SET status = ?, result = ?, fix_id = COALESCE(?, fix_id) WHERE id = ?').run(out.ok === false ? 'failed' : 'done', String(out.message || '').slice(0, 500), out.id ?? null, r.id);
    return { ok: out.ok !== false, status: out.ok === false ? 'failed' : 'done', message: out.message, fix_id: out.id ?? r.fix_id };
  }
  function requestTodo() {
    const n = requests().length;
    return n ? [{ key: 'mcp_req', level: 'warning', perm: 'ads.edit', n, title: `${n} yêu cầu sửa Google Ads từ trợ lý AI đang chờ duyệt`,
      detail: 'Trợ lý AI (MCP) không tự sửa Google Ads. Xem bảng thay đổi và bấm Duyệt nếu đồng ý.', href: '/optimize#quy-tac', cta: 'Xem & duyệt' }] : [];
  }

  // 'write' | 'read' | null — MCP nhận cả 2 khoá; CSV chỉ nhận khoá dữ liệu
  const level = (k) => (writeKey() && same(writeKey(), k) ? 'write' : check(k) ? 'read' : null);
  const thr = () => config.fraudThreshold;

  // ---------- Bộ dữ liệu (tổng hợp, không có SĐT / tên / email / IP đầy đủ) ----------
  const DATASETS = {
    daily: { label: 'Tổng hợp theo ngày', cols: ['date', 'cost', 'clicks', 'impressions', 'conversions', 'conv_value', 'cpc', 'cpa', 'google_invalid_clicks', 'fraud_clicks', 'leads', 'leads_ok', 'won', 'revenue'],
      rows(R) {
        const ads = new Map(db.prepare(`SELECT date, SUM(cost) cost, SUM(clicks) clicks, SUM(impressions) imp, SUM(conversions) conv, SUM(conv_value) val, SUM(invalid_clicks) inv
          FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY date`).all(R.from, R.to).map((x) => [x.date, x]));
        const fr = new Map(db.prepare(`SELECT ${VN} d, COUNT(*) n FROM sessions WHERE started_at >= ? AND started_at < ? AND gclid IS NOT NULL AND fraud_score >= ? GROUP BY d`)
          .all(R.since, R.until + DAY, thr()).map((x) => [x.d, x.n]));
        const ld = new Map(db.prepare(`SELECT date(created_at / 1000 + 25200, 'unixepoch') d, COUNT(*) n, SUM(quality IN ('ok','suspect') AND status != 'junk') ok,
          SUM(status = 'won') won, COALESCE(SUM(CASE WHEN status = 'won' THEN value END), 0) rev FROM leads WHERE created_at >= ? AND created_at < ? GROUP BY d`)
          .all(R.since, R.until + DAY).map((x) => [x.d, x]));
        const out = [];
        for (let t = R.since; t <= R.until; t += DAY) {
          const d = new Date(t + 7 * 3600_000).toISOString().slice(0, 10), a = ads.get(d) || {}, l = ld.get(d) || {};
          if (d > R.to) break; // "N ngày gần nhất" kết thúc ở hôm nay — không thêm dòng ngày mai toàn số 0
          out.push({ date: d, cost: r0(a.cost), clicks: a.clicks || 0, impressions: a.imp || 0, conversions: r1(a.conv), conv_value: r0(a.val),
            cpc: a.clicks ? r0(a.cost / a.clicks) : '', cpa: a.conv ? r0(a.cost / a.conv) : '', google_invalid_clicks: a.inv || 0, fraud_clicks: fr.get(d) || 0,
            leads: l.n || 0, leads_ok: l.ok || 0, won: l.won || 0, revenue: r0(l.rev) });
        }
        return out;
      } },
    campaigns: { label: 'Theo chiến dịch, theo ngày', cols: ['date', 'campaign', 'type', 'status', 'cost', 'clicks', 'impressions', 'conversions', 'conv_value', 'budget'],
      rows: (R) => db.prepare(`SELECT date, campaign_name campaign, channel type, status, ROUND(cost) cost, clicks, impressions, ROUND(conversions, 1) conversions, ROUND(conv_value) conv_value, ROUND(budget) budget
        FROM ads_daily WHERE date BETWEEN ? AND ? ORDER BY date, cost DESC`).all(R.from, R.to) },
    devices: { label: 'Theo thiết bị, theo ngày', cols: ['date', 'campaign', 'device', 'cost', 'clicks', 'impressions', 'conversions'],
      rows: (R) => db.prepare(`SELECT date, campaign_name campaign, device, ROUND(cost) cost, clicks, impressions, ROUND(conversions, 1) conversions FROM ads_device_daily WHERE date BETWEEN ? AND ? ORDER BY date`).all(R.from, R.to) },
    terms: { label: 'Cụm từ tìm kiếm (cộng cả kỳ)', cols: ['term', 'campaign', 'cost', 'clicks', 'impressions', 'conversions', 'cpa'],
      rows: (R) => db.prepare(`SELECT term, MAX(campaign_name) campaign, ROUND(SUM(cost)) cost, SUM(clicks) clicks, SUM(impressions) impressions, ROUND(SUM(conversions), 1) conversions
        FROM search_terms_daily WHERE date BETWEEN ? AND ? GROUP BY term ORDER BY SUM(cost) DESC LIMIT 5000`).all(R.from, R.to)
        .filter((x) => safeTerm(x.term)).map((x) => ({ ...x, cpa: x.conversions ? r0(x.cost / x.conversions) : '' })) },
    fraud: { label: 'Click ảo theo ngày', cols: ['date', 'ad_clicks', 'fraud_clicks', 'fraud_pct', 'ips_flagged', 'ips_blocked'],
      rows(R) {
        const s = new Map(db.prepare(`SELECT ${VN} d, COUNT(*) n, SUM(fraud_score >= ?) f FROM sessions WHERE started_at >= ? AND started_at < ? AND gclid IS NOT NULL GROUP BY d`)
          .all(thr(), R.since, R.until + DAY).map((x) => [x.d, x]));
        const fl = new Map(db.prepare(`SELECT date(first_seen / 1000 + 25200, 'unixepoch') d, COUNT(*) n, SUM(status = 'pushed') b FROM ip_flags WHERE first_seen >= ? AND first_seen < ? GROUP BY d`)
          .all(R.since, R.until + DAY).map((x) => [x.d, x]));
        const out = [];
        for (let t = R.since; t <= R.until; t += DAY) {
          const d = new Date(t + 7 * 3600_000).toISOString().slice(0, 10), a = s.get(d) || {}, f = fl.get(d) || {};
          out.push({ date: d, ad_clicks: a.n || 0, fraud_clicks: a.f || 0, fraud_pct: a.n ? r1(a.f / a.n * 100) : 0, ips_flagged: f.n || 0, ips_blocked: f.b || 0 });
        }
        return out;
      } },
  };
  const csv = (name, R) => { const d = DATASETS[name]; if (!d) return null; return toCsv(d.cols, d.rows(R)); };

  function status(base) {
    const k = key();
    const w = writeKey();
    return { on: !!k, mcpUrl: k ? `${base}/mcp/${k}` : '', write: { on: !!w, mcpUrl: w ? `${base}/mcp/${w}` : '', available: !!fixes, direct: direct(), pending: fixes ? requests().length : 0 }, datasets: Object.entries(DATASETS).map(([id, d]) => ({ id, label: d.label, url: k ? `${base}/x/${k}/${id}.csv?days=90` : '' })),
      scriptUrl: `${base}/t.js` };
  }

  // ---------- MCP: công cụ chỉ đọc ----------
  const rangeOf = (a) => rangeFromQuery(new URLSearchParams({ days: String(Math.min(365, Math.max(1, Number(a?.days) || 30))) }));
  const TOOLS = [
    { name: 'overview', description: 'Tổng quan quảng cáo Google Ads + click ảo + khách tiềm năng trong N ngày gần nhất (mặc định 30). Tiền là VND.',
      input: { days: { type: 'integer', description: 'Số ngày gần nhất (1–365)' } },
      run(a) {
        const R = rangeOf(a), rows = DATASETS.daily.rows(R);
        const s = rows.reduce((t, x) => { for (const k of ['cost', 'clicks', 'impressions', 'conversions', 'conv_value', 'google_invalid_clicks', 'fraud_clicks', 'leads', 'leads_ok', 'won', 'revenue']) t[k] = (t[k] || 0) + (Number(x[k]) || 0); return t; }, {});
        // Chi phí / khách, ROAS: chỉ chi phí từ ngày bắt đầu ghi nhận khách (tracking_since); ngày trước đó chưa đo được khách
        const tc = trackedCost(db, R.from, R.to), tcost = tc.cost;
        return { from: R.from, to: R.to, ...s, conversions: r1(s.conversions), cpc: s.clicks ? r0(s.cost / s.clicks) : null, cpa: s.conversions ? r0(s.cost / s.conversions) : null,
          tracking_since: tc.since, cost_before_tracking: tc.partial ? r0(tc.costBefore) : 0,
          cost_per_lead: s.leads_ok && tcost ? r0(tcost / s.leads_ok) : null, roas: tcost ? r1(s.revenue / tcost) : null,
          ips_blocked_total: db.prepare("SELECT COUNT(*) n FROM ip_flags WHERE status = 'pushed'").get().n,
          ips_waiting_approval: db.prepare("SELECT COUNT(*) n FROM ip_flags WHERE status = 'pending'").get().n };
      } },
    { name: 'daily', description: 'Số liệu theo từng ngày: chi phí, click, chuyển đổi, click ảo, khách tiềm năng, doanh thu.',
      input: { days: { type: 'integer', description: 'Số ngày gần nhất (1–365)' } }, run: (a) => ({ rows: DATASETS.daily.rows(rangeOf(a)) }) },
    { name: 'campaigns', description: 'Kết quả từng chiến dịch Google Ads (cộng cả kỳ): chi phí, click, chuyển đổi, CPA.',
      input: { days: { type: 'integer', description: 'Số ngày gần nhất (1–365)' } },
      run(a) {
        const R = rangeOf(a);
        return { rows: db.prepare(`SELECT campaign_name campaign, MAX(channel) type, MAX(status) status, ROUND(SUM(cost)) cost, SUM(clicks) clicks, ROUND(SUM(conversions), 1) conversions,
          ROUND(SUM(conv_value)) conv_value FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY campaign_id ORDER BY SUM(cost) DESC LIMIT 100`).all(R.from, R.to)
          .map((x) => ({ ...x, cpa: x.conversions ? r0(x.cost / x.conversions) : null })) };
      } },
    { name: 'why_cpa', description: 'Vì sao chi phí/chuyển đổi (CPA) tăng hoặc giảm so với kỳ trước: do giá click hay tỉ lệ chuyển đổi, chiến dịch / thiết bị / cụm từ nào góp nhiều nhất.',
      input: { days: { type: 'integer', description: 'Độ dài mỗi kỳ, ngày (1–180)' } },
      run(a) { const R = rangeOf({ days: Math.min(180, Number(a?.days) || 7) }); return whyCpa.report(R, compareRange(R, 'prev')); } },
    { name: 'fraud_ips', description: 'IP nghi click ảo gần đây (đã che số cuối), điểm nghi ngờ, lý do và trạng thái chặn.',
      input: { limit: { type: 'integer', description: 'Tối đa (1–200)' }, status: { type: 'string', enum: ['pending', 'pushed', 'approved', 'rejected', 'all'], description: 'Lọc theo trạng thái' } },
      run(a) {
        const lim = Math.min(200, Math.max(1, Number(a?.limit) || 50)), st = a?.status && a.status !== 'all' ? a.status : null;
        return { rows: db.prepare(`SELECT ip, score, reasons, ad_clicks, sessions, status, last_seen FROM ip_flags ${st ? 'WHERE status = ?' : ''} ORDER BY last_seen DESC LIMIT ?`)
          .all(...(st ? [st, lim] : [lim])).map((x) => ({ ip: maskIp(x.ip), score: x.score, reasons: (() => { try { return JSON.parse(x.reasons); } catch { return []; } })(),
            ad_clicks: x.ad_clicks, sessions: x.sessions, status: x.status, last_seen: new Date(x.last_seen).toISOString() })) };
      } },
    { name: 'wasted_terms', description: 'Cụm từ tìm kiếm tốn tiền nhưng không ra chuyển đổi (gợi ý từ khóa phủ định).',
      input: { days: { type: 'integer', description: 'Số ngày gần nhất (1–365)' }, limit: { type: 'integer', description: 'Tối đa (1–100)' } },
      run(a) {
        const R = rangeOf(a), lim = Math.min(100, Math.max(1, Number(a?.limit) || 30));
        return { rows: DATASETS.terms.rows(R).filter((x) => !x.conversions && x.cost > 0).slice(0, lim) };
      } },
    { name: 'leads_summary', description: 'Khách tiềm năng theo nguồn, chất lượng và trạng thái (chỉ số đếm, không có thông tin cá nhân).',
      input: { days: { type: 'integer', description: 'Số ngày gần nhất (1–365)' } },
      run(a) {
        const R = rangeOf(a), w = [R.since, R.until + DAY];
        const by = (col) => Object.fromEntries(db.prepare(`SELECT COALESCE(${col}, 'khác') k, COUNT(*) n FROM leads WHERE created_at >= ? AND created_at < ? GROUP BY k`).all(...w).map((x) => [x.k, x.n]));
        return { from: R.from, to: R.to, by_source: by('source'), by_quality: by('quality'), by_status: by('status'),
          // Cùng cách gán chiến dịch như trang Khách tiềm năng: mã click Google (gclid_map) trước, rồi UTM
          by_campaign: db.prepare(`SELECT COALESCE(m.campaign_name, l.utm_campaign, CASE WHEN l.gclid IS NOT NULL THEN '(Google Ads)' END, '(không rõ)') campaign,
              COUNT(*) leads, SUM(l.status = 'won') won FROM leads l LEFT JOIN gclid_map m ON m.gclid = l.gclid
            WHERE l.created_at >= ? AND l.created_at < ? GROUP BY campaign ORDER BY leads DESC LIMIT 30`).all(...w) };
      } },
    { name: 'conversions_summary', description: 'Tổng hợp Danh sách chuyển đổi: số chuyển đổi theo loại (gửi form, bấm gọi, Zalo…), nguồn, chiến dịch, thiết bị; số hợp lệ / đáng ngờ click ảo / trùng lặp / cùng IP nhiều lần; trạng thái đẩy về Google Ads (đã đẩy, chờ, lỗi, không đẩy) kèm lý do lỗi.',
      input: { days: { type: 'integer', description: 'Số ngày gần nhất (1–365)' } },
      run(a) {
        if (!convList) return { error: 'Chưa bật Danh sách chuyển đổi' };
        const R = rangeOf(a), all = convList.rows(R), S = convList.list(R, {}, { limit: 1 }).summary;
        const errs = new Map(); for (const r of all) if (r.upload === 'error' || r.upload === 'skipped') { const k = r.upload + ': ' + (r.upload_error || '(không rõ)'); errs.set(k, (errs.get(k) || 0) + 1); }
        const lbl = (x) => ({ type: x.key, label: nameLabel(x.key), n: x.n });
        return { from: R.from, to: R.to, total: S.total, value: r0(S.value), valid: S.valid, suspicious: S.suspicious, same_ip_repeat: S.repeat, from_google_ads: S.ads, with_lead: S.withLead,
          duplicates: S.dup, duplicates_already_pushed: S.dupPushed, duplicates_by_kind: S.dupKind, upload_status: S.upload,
          upload_problems: [...errs].sort((x, y) => y[1] - x[1]).slice(0, 20).map(([reason, n]) => ({ reason, n })),
          by_type: S.byName.map(lbl), by_source: S.byGroup.map((x) => ({ source: x.key, n: x.n })), by_campaign: S.byCampaign.map((x) => ({ campaign: x.key, n: x.n })), by_device: S.byDevice.map((x) => ({ device: x.key, n: x.n })),
          // Liên hệ thật: gộp cùng 1 người (SĐT / thiết bị); chi phí cho mỗi khách thật theo chiến dịch
          ...(convCheck ? (() => { const U = convCheck.unique(R), C = convCheck.stats(Date.now(), Math.min(365, Number(a?.days) || 30)), I = convCheck.inbox({});
            return { real_contacts: { contacts: U.contacts, unique_people: U.unique, ads: U.ads, by_campaign: U.byCampaign.slice(0, 15) },
              verification: { call_clicks: C.call.total, call_real: C.call.real, call_not_pushed: { desktop: C.call.desktop, no_dialer: C.call.noLeave, cancelled: C.call.back },
                zalo_clicks: C.zalo.total, zalo_confirmed: C.zalo.confirmed, zalo_oa_messages: C.zalo.oa, iphone_click_ids: C.braid },
              inbox_on: I.on !== false, inbox_pending: I.total, inbox_older_24h: I.old }; })() : {}) };
      } },
    { name: 'conversions', description: 'Danh sách từng chuyển đổi (mới nhất trước), có lọc: loại, nguồn, chiến dịch, thiết bị, chất lượng (hợp lệ / đáng ngờ / trùng), trạng thái đẩy về Ads, lead đi kèm. Có mã lead + trạng thái lead; không có tên / số điện thoại khách, IP đã che số cuối.',
      input: { days: { type: 'integer', description: 'Số ngày gần nhất (1–365)' }, limit: { type: 'integer', description: 'Tối đa (1–100), mặc định 30' },
        type: { type: 'string', description: 'Loại chuyển đổi, vd. form_submit, call_click, zalo_click (xem conversions_summary.by_type)' },
        source: { type: 'string', description: 'Nguồn: Google Ads, Mạng xã hội, Tự nhiên, Trực tiếp…' }, campaign: { type: 'string', description: 'Tên chiến dịch' },
        device: { type: 'string', description: 'Thiết bị: Điện thoại, Máy tính, Máy tính bảng' },
        quality: { type: 'string', enum: ['valid', 'suspicious', 'repeat', 'dup', 'dup_pushed'], description: 'valid = hợp lệ; suspicious = đáng ngờ click ảo; repeat = cùng IP ≥ 2 lần; dup = trùng lặp; dup_pushed = trùng nhưng đã lỡ đẩy về Ads' },
        upload: { type: 'string', enum: ['sent', 'pending', 'error', 'skipped', 'none', 'retracted'], description: 'Trạng thái đẩy về Google Ads' },
        lead: { type: 'string', enum: ['yes', 'no', 'new', 'contacted', 'won', 'lost', 'junk'], description: 'Có lead / không / theo trạng thái lead' },
        lead_id: { type: 'integer', description: 'Tìm chuyển đổi của 1 mã lead' } },
      run(a) {
        if (!convList) return { error: 'Chưa bật Danh sách chuyển đổi' };
        const R = rangeOf(a), lim = Math.min(100, Math.max(1, Number(a?.limit) || 30));
        const f = { name: a?.type || '', group: a?.source || '', campaign: a?.campaign || '', device: a?.device || '', quality: a?.quality || '', upload: a?.upload || '', lead: a?.lead || '', q: a?.lead_id ? '#' + Number(a.lead_id) : '' };
        let out = convList.list(R, f, { limit: 200 });
        let items = out.items;
        if (a?.lead_id) items = items.filter((r) => r.lead?.id === Number(a.lead_id));
        return { from: R.from, to: R.to, total: a?.lead_id ? items.length : out.total, rows: items.slice(0, lim).map((r) => ({
          id: r.id, at: new Date(r.at).toISOString(), type: r.name, type_label: r.label, value: r0(r.value), source: r.group, channel: r.channel, campaign: r.campaign, ad_group: r.ad_group,
          keyword: safeTerm(r.keyword) ? r.keyword : '', match: r.match, device: r.device, page: pathOnly(r.page), landing: pathOnly(r.landing), ip: maskIp(r.ip), fraud_score: r.fraud,
          suspicious: r.suspicious, same_ip_count: r.repeat_ip, upload: r.upload, upload_note: r.upload_error || '',
          lead: r.lead, duplicate: r.dup ? { kind: r.dup.kind, of: r.dup.of ?? null, label: r.dup.label, pushed: r.dup.pushed } : null })) };
      } },
    { name: 'weekly_coach', description: 'Trợ lý tuần: điểm sức khỏe tài khoản 0–100 (đo lường, từ khóa & click ảo, giá thầu & ngân sách, quảng cáo, trang đích, chăm sóc khách) kèm lý do trừ điểm, so với tuần trước, và danh sách việc cần làm tuần này (đã xong / chưa).',
      input: {},
      run() {
        if (!coach) return { error: 'Chưa bật trợ lý tuần' };
        const H = coach.health(), R = coach.routine();
        return { score: H.score, grade: H.grade, change_vs_last_week: H.delta, summary: H.text,
          parts: H.parts.map((p) => ({ part: p.label, score: p.score, weight_pct: p.weight, deductions: p.minus.map((m) => `-${m.points}: ${m.title}`) })),
          week: R.week, todo: R.items.filter((x) => !x.auto).map((x) => ({ task: x.title, why: x.why, detail: x.detail, done: x.done })),
          nothing_to_do: R.items.filter((x) => x.auto).map((x) => x.title) };
      } },
    { name: 'setup_status', description: 'Trợ lý dựng chiến dịch cho người mới: CPA tối đa chịu được, ngân sách gợi ý (thử nghiệm / đủ để Google học / tăng tốc), kiểm tra đo lường, kết quả kiểm tra trang đích, lịch chạy, chiến dịch đang trong giai đoạn học (có nên sửa không), lộ trình nâng cấp giá thầu và việc cần làm hôm nay trong lịch 30 ngày.',
      input: {},
      run() {
        if (!setup) return { error: 'Chưa bật trợ lý dựng chiến dịch' };
        const C = setup.calc(), T = setup.tracking(), P = setup.plan();
        return { max_cpa: C.maxCpa, target_cpa: C.targetCpa, expected_cost_per_lead: C.cpl, assumptions: { cpc: C.cpc, click_to_lead: C.cvr, close_rate: C.close, source: C.src }, verdict: C.verdict,
          budgets: C.tiers.map((t) => ({ tier: t.label, daily: t.daily, monthly: t.monthly, leads_per_month: t.leads, orders_per_month: t.orders })),
          tracking: T.items.map((x) => ({ check: x.label, status: x.status, detail: x.detail })),
          landing: (() => { const L = setup.lastLanding(); return L ? { checked_at: new Date(L.at).toISOString(), pages: L.pages.map((x) => ({ url: x.url.split('?')[0], ok: x.ok, score: x.score, issues: x.items.filter((i) => i.level === 'bad' || i.level === 'warn').map((i) => i.title) })) } : null; })(),
          schedule: setup.overview().schedule,
          learning: setup.learning().items.map((x) => ({ campaign: x.name, days_running: x.age, learning: x.learning, status: x.statusLabel, changes_7d: x.changes7, warnings: x.warn, advice: x.advice })),
          bidding: setup.bidding().items.map((x) => ({ campaign: x.name, current: x.current, next: x.next, ready: x.ready, condition: x.cond })),
          plan: { start: P.start, day: P.day + 1, done: P.doneCount, total: P.total, due: P.items.filter((x) => x.state === 'today' || x.state === 'late').map((x) => ({ task: x.title, why: x.why, late: x.state === 'late' })) } };
      } },
    { name: 'pending_actions', description: 'Việc đang chờ Sếp duyệt: đề xuất quy tắc tự động và số IP chờ chặn.',
      input: {},
      run: () => ({ rules: db.prepare("SELECT id, kind, campaign_name, reason, created_at FROM rule_actions WHERE status = 'pending' ORDER BY created_at DESC LIMIT 50").all()
        .map((x) => ({ ...x, created_at: new Date(x.created_at).toISOString() })), ips_waiting_approval: db.prepare("SELECT COUNT(*) n FROM ip_flags WHERE status = 'pending'").get().n }) },
    { name: 'keyword_performance', description: 'Hiệu quả TỪNG TỪ KHÓA Google Ads (30 ngày Google báo, ảnh chụp mới nhất): chi phí, click, chuyển đổi, CPA, điểm chất lượng 1–10 kèm 3 thành phần (tỉ lệ click dự kiến, mức liên quan quảng cáo, trải nghiệm trang đích), cùng số khách tiềm năng và click nghi ảo mà website ghi nhận cho từ khóa đó. Sắp xếp: cost (tốn nhiều nhất), waste (tốn tiền không ra chuyển đổi), low_qs (điểm chất lượng thấp), best (CPA tốt nhất).',
      input: { sort: { type: 'string', enum: ['cost', 'waste', 'low_qs', 'best'], description: 'Cách sắp xếp (mặc định cost)' }, limit: { type: 'integer', description: 'Tối đa (1–200)' },
        campaign: { type: 'string', description: 'Lọc theo tên chiến dịch (chứa chuỗi này)' } },
      run(a) { return keywordPerf(a); } },
    { name: 'click_quality', description: 'Chất lượng click quảng cáo về website theo GIỜ trong ngày (0–23h, giờ Việt Nam) và theo THIẾT BỊ: số click quảng cáo, click nghi ảo và %, thời gian ở lại TB, tỉ lệ có tương tác, số khách tiềm năng; kèm chi phí / click / chuyển đổi Google Ads theo thiết bị và click không hợp lệ Google đã tự loại. Dùng để quyết định giảm giá thầu / tắt quảng cáo theo khung giờ hoặc thiết bị.',
      input: { days: { type: 'integer', description: 'Số ngày gần nhất (1–365)' } },
      run(a) { return clickQuality(rangeOf(a)); } },
    { name: 'ads_hours', description: 'Google Ads theo GIỜ trong ngày (0–23h) và THỨ trong tuần do chính Google báo (không ước tính): hiển thị, click, chi phí, chuyển đổi, CPA từng giờ / thứ, kèm nhận xét giờ tiêu tiền không ra chuyển đổi và giờ CPA tốt. Dùng để lập lịch quảng cáo / điều chỉnh giá thầu theo giờ.',
      input: { days: { type: 'integer', description: 'Số ngày gần nhất (1–365)' } },
      run(a) { const R = rangeOf(a), H = deep.hours(R); return H ? { from: R.from, to: R.to, totals: rnd(H.totals), hours: H.hours.map(rnd), weekdays: H.weekdays.map(rnd), notes: H.notes } : noDeep(R); } },
    { name: 'ads_audience', description: 'Google Ads theo ĐỘ TUỔI, GIỚI TÍNH và VỊ TRÍ THẬT của người click (trong / ngoài vùng nhắm, theo tỉnh thành): chi phí, chuyển đổi, CPA, tỉ trọng, nhóm kém / tốt, % chi phí đến từ người ở ngoài vùng nhắm.',
      input: { days: { type: 'integer', description: 'Số ngày gần nhất (1–365)' } },
      run(a) {
        const R = rangeOf(a), D = deep.demographics(R), L = deep.locations(R);
        if (!D && !L) return noDeep(R);
        return { from: R.from, to: R.to, age: (D?.age || []).map(rnd), gender: (D?.gender || []).map(rnd), inside_area: (L?.inside || []).slice(0, 30).map(rnd), outside_area: (L?.outside || []).slice(0, 30).map(rnd),
          outside_cost: r0(L?.outsideCost), outside_share_pct: L ? r1(L.outsideShare * 100) : null, notes: [...(D?.notes || []), ...(L?.notes || [])] };
      } },
    { name: 'ads_calls', description: 'Cuộc gọi từ quảng cáo Google Ads (tiện ích gọi / quảng cáo gọi / số trên trang đích do Google ghi nhận): tổng, nghe máy, NHỠ, gọi ≥ 60 giây, thời lượng TB, theo chiến dịch và theo giờ, 50 cuộc gần nhất (chỉ mã vùng, không có số khách).',
      input: { days: { type: 'integer', description: 'Số ngày gần nhất (1–365)' } },
      run(a) { const R = rangeOf(a), C = deep.calls(R); return C ? { from: R.from, to: R.to, ...C, rows: (C.rows || []).slice(0, 50) } : noDeep(R); } },
    { name: 'conversion_goals', description: 'Mục tiêu chuyển đổi Google Ads đang dùng để ĐẶT GIÁ THẦU (cấp tài khoản và từng chiến dịch): loại (gửi form, cuộc gọi, chỉ đường…), nguồn, có dùng đặt giá thầu không, và cảnh báo khi Google đang tối ưu theo tương tác nhẹ (xem trang, chỉ đường…) thay vì khách thật.',
      input: {}, run() {
        const G = deep.goals(); if (!G) return { note: 'Chưa có dữ liệu. Ads Guard lấy mục tiêu chuyển đổi khi đồng bộ Google Ads (6 giờ / lần).' };
        // Gọn: chiến dịch theo đúng mục tiêu tài khoản chỉ liệt kê tên; chiến dịch tự đặt mục tiêu riêng liệt kê phần khác
        const same = G.campaigns.filter((c) => !c.custom.length).map((c) => c.campaign);
        return { at: G.at, account: G.account, campaignsFollowAccount: same,
          campaignsCustom: G.campaigns.filter((c) => c.custom.length).map((c) => ({ campaign: c.campaign, differs: c.custom.map((x) => ({ label: x.label, origin: x.origin_label, biddable: x.biddable, weak: x.weak })) })), notes: G.notes };
      } },
    { name: 'budget_simulations', description: 'Giả lập của Google Ads cho từng chiến dịch: nếu đổi NGÂN SÁCH ngày hoặc CPA MỤC TIÊU thì chi phí, click, chuyển đổi dự kiến bao nhiêu; so với mức hiện tại: thêm bao nhiêu tiền được thêm bao nhiêu chuyển đổi (CPA biên). Dùng để quyết định tăng / giảm ngân sách.',
      input: { campaign: { type: 'string', description: 'Lọc theo tên chiến dịch (chứa chuỗi này)' } },
      run(a) {
        const S = deep.simulations(); if (!S) return { list: [], note: 'Google chưa có giả lập (chiến dịch cần chạy đủ lâu, đủ dữ liệu) hoặc chưa đồng bộ.' };
        const c = String(a?.campaign || '').trim().toLowerCase();
        return { at: new Date(S.at).toISOString(), list: S.list.filter((x) => !c || String(x.campaign).toLowerCase().includes(c)).map((x) => ({ ...x, points: x.points.map(rnd) })) };
      } },
    { name: 'search_console_pages', description: 'Google Search Console 28 ngày (cập nhật 6 giờ / lần): từ khóa tự nhiên theo TỪNG TRANG (click, hiển thị, CTR, vị trí TB, click 28 ngày trước — prevClicks, 10 từ khóa chính mỗi trang), theo thiết bị, quốc gia, kiểu hiển thị đặc biệt; nhận xét trang gần top (vị trí 4–15) và trang top 5 nhưng CTR thấp.',
      input: { page: { type: 'string', description: 'Lọc trang có đường dẫn chứa chuỗi này' }, limit: { type: 'integer', description: 'Số trang tối đa (1–100)' } },
      run(a) {
        const D = web().report(); if (!D?.gsc) return { note: 'Chưa có số liệu Search Console. Kết nối Search Console ở trang Thiết lập; Ads Guard lấy 6 giờ / lần.' };
        const f = String(a?.page || '').trim().toLowerCase(), lim = Math.min(100, Math.max(1, Number(a?.limit) || 20));
        const pages = (D.gsc.pages || []).filter((p) => !f || p.page.toLowerCase().includes(f)).slice(0, lim).map((p) => ({ ...rnd(p), queries: p.queries.map(rnd) }));
        return { from: D.from, to: D.to, pages, device: (D.gsc.device || []).map(rnd), country: (D.gsc.country || []).slice(0, 15).map(rnd), appearance: (D.gsc.appearance || []).map(rnd),
          notes: D.notes.filter((n) => !/quay lại/.test(n.text)) };
      } },
    { name: 'index_status', description: 'Google đã INDEX trang nào chưa (Search Console URL Inspection): từng URL đã kiểm tra — trạng thái, lý do, lần Google ghé gần nhất, canonical Google chọn có khác không, có phải trang đích quảng cáo không; nhận xét trang đích quảng cáo chưa được index.',
      input: { only_problems: { type: 'boolean', description: 'Chỉ trả trang chưa index / lỗi / canonical khác' } },
      run(a) {
        const I = web().index(); if (!I) return { note: 'Chưa kiểm tra trang nào. Ads Guard tự kiểm tra trang có hiển thị và trang đích quảng cáo khi đã kết nối Search Console; hoặc dùng ô "Kiểm tra ngay" ở Số liệu chi tiết › GA4 & Search Console.' };
        const items = I.items.filter((x) => !a?.only_problems || x.error || x.verdict !== 'PASS' || x.canonicalDiff)
          .map((x) => ({ url: x.url, status: x.label, coverage: x.coverage, last_crawl: x.lastCrawl, canonical_differs: x.canonicalDiff, google_canonical: x.canonicalDiff ? x.googleCanonical : undefined, ad_landing_page: x.ads, error: x.error || undefined, checked_at: new Date(x.at).toISOString() }));
        return { total: I.total, indexed: I.indexed, items: items.slice(0, 200), notes: I.notes };
      } },
    { name: 'ga4_breakdown', description: 'Google Analytics 4, 28 ngày (cập nhật 6 giờ / lần): nguồn / phương tiện (kèm phiên & sự kiện chính 28 ngày trước — prevSessions, prevKeyEvents), sự kiện (sự kiện chính = chuyển đổi), trang đích mọi kênh, tỉnh thành, khách mới / quay lại; nhận xét khi khách quay lại chuyển đổi tốt hơn hẳn (nên remarketing).',
      input: { part: { type: 'string', enum: ['all', 'sources', 'events', 'landing', 'geo', 'new_vs_returning'], description: 'Phần cần lấy (mặc định all)' } },
      run(a) {
        const D = web().report(); if (!D?.ga4) return { note: 'Chưa có số liệu GA4. Kết nối Google Analytics 4 ở trang Thiết lập; Ads Guard lấy 6 giờ / lần.' };
        const G = D.ga4, want = (k) => !a?.part || a.part === 'all' || a.part === k;
        return { from: D.from, to: D.to, sources: want('sources') ? (G.sources || []).slice(0, 50).map(rnd) : undefined, events: want('events') ? (G.events || []).slice(0, 60).map(rnd) : undefined,
          landing: want('landing') ? (G.landing || []).slice(0, 80).map(rnd) : undefined, geo: want('geo') ? (G.geo || []).slice(0, 40).map(rnd) : undefined,
          new_vs_returning: want('new_vs_returning') ? (G.nvr || []).map(rnd) : undefined, notes: D.notes.filter((n) => /quay lại/.test(n.text)) };
      } },
    { name: 'audience_performance', description: 'Hiệu quả TỪNG TỆP ĐỐI TƯỢNG Google Ads (30 ngày): tiếp thị lại, đang tìm mua, sở thích, tệp tùy chỉnh… — chi phí, click, chuyển đổi, CPA, điều chỉnh giá thầu hiện tại, chấm tệp kém / tốt so với CPA trung bình kèm gợi ý tăng / giảm giá thầu.',
      input: { limit: { type: 'integer', description: 'Tối đa (1–200)' } },
      run(a) { const A = more().audiences(); if (!A) return noMore(); return { from: A.from, to: A.to, avg_cpa: r0(A.avgCpa), rows: A.rows.slice(0, Math.min(200, Number(a?.limit) || 50)).map(rnd), notes: A.notes }; } },
    { name: 'landing_pages_google', description: 'Trang đích theo SỐ GOOGLE ADS (30 ngày): chi phí, click, chuyển đổi, CPA, điểm tốc độ trang trên di động (1–10) và % click thân thiện di động; nhận xét trang chậm, trang tiêu nhiều mà không ra chuyển đổi.',
      input: {}, run() { const L = more().landing(); return L ? { from: L.from, to: L.to, rows: L.rows.slice(0, 100).map(rnd), notes: L.notes } : noMore(); } },
    { name: 'paid_vs_organic', description: 'Cùng một từ khóa: click từ QUẢNG CÁO và click TỰ NHIÊN (SEO) của website (30 ngày, cần liên kết Search Console với Google Ads). Chỉ ra từ khóa đã lên top tự nhiên mà vẫn trả tiền, và từ khóa chỉ có khách nhờ quảng cáo (nên làm SEO).',
      input: { limit: { type: 'integer', description: 'Tối đa (1–200)' } },
      run(a) { const P = more().paidOrganic(); return P ? { from: P.from, to: P.to, linked: P.linked, rows: P.rows.slice(0, Math.min(200, Number(a?.limit) || 50)), notes: P.notes } : noMore(); } },
    { name: 'display_video', description: 'Chiến dịch Hiển thị / YouTube (30 ngày): từ khóa hiển thị, chủ đề, từng video (lượt xem, tỷ lệ xem, xem 25/50/75/100%, giá mỗi lượt xem, chuyển đổi); nhận xét mục tốn tiền không ra chuyển đổi, video ít người xem hết.',
      input: {}, run() { const X = more().display(); return X ? { from: X.from, to: X.to, videos: X.videos.slice(0, 50).map(rnd), topics: X.topics.slice(0, 50).map(rnd), keywords: X.keywords.slice(0, 50).map(rnd), notes: X.notes } : noMore(); } },
    { name: 'lead_forms', description: 'Form khách hàng tiềm năng (Lead Form) gửi ngay trên quảng cáo Google: tổng số bài gửi đã nhận, đã chuyển vào Khách hàng, lần gửi gần nhất (không có tên / SĐT — xem ở trang Khách hàng).',
      input: {}, run: () => more().leadForms() || { total: 0, note: 'Chưa có bài gửi Lead Form nào (hoặc tài khoản không dùng Lead Form).' } },
    { name: 'sitemaps', description: 'Sitemap đã gửi lên Google Search Console: số URL đã gửi, lỗi, cảnh báo, lần Google tải gần nhất, đang xử lý không; nhận xét khi chưa gửi sitemap, sitemap có lỗi hoặc Google lâu chưa tải lại.',
      input: {}, run() { const D = web().report(); if (!D?.gsc) return { note: 'Chưa có số liệu Search Console. Kết nối Search Console ở trang Thiết lập; Ads Guard lấy 6 giờ / lần.' };
        return { sitemaps: D.gsc.sitemaps || [], notes: D.notes.filter((n) => /sitemap/i.test(n.text)) }; } },
    { name: 'ga4_funnel', description: 'Phễu chuyển đổi GA4 (28 ngày): số người dùng ở từng bước (vào web → xem trang → cuộn → xem sản phẩm → bắt đầu form → gửi form → thành khách → thanh toán → mua, chỉ các bước có sự kiện), % so với bước đầu và bước trước, bước rơi khách lớn nhất.',
      input: {}, run() { const D = web().report(); if (!D?.funnel) return { note: 'Chưa đủ sự kiện GA4 để dựng phễu (cần ít nhất 2 bước, ví dụ page_view và generate_lead).' };
        return { from: D.from, to: D.to, steps: D.funnel.map(rnd), notes: D.notes.filter((n) => /Phễu/.test(n.text)) }; } },
    { name: 'seo_rank_weekly', description: 'Thứ hạng SEO THEO TUẦN (Search Console, tất cả từ khóa): mỗi tuần số từ khóa ở top 3 / top 10 / top 20, click, hiển thị, vị trí TB; tuần gần nhất so với tuần trước: từ khóa lên / xuống hạng, vào / rời top 10; kèm từ khóa đang theo dõi (vị trí 7 ngày, thay đổi, tốt nhất 90 ngày).',
      input: { weeks: { type: 'integer', description: 'Số tuần (2–52), mặc định 12' } },
      run(a) {
        const R = rankWeekly(db, { weeks: a?.weeks }); if (!R) return { note: 'Chưa có số liệu Search Console theo ngày. Kết nối Search Console ở trang Thiết lập.' };
        const tracked = makeSeoKw({ db, settings: { get: () => null } }).trackList().map(({ series, ...t }) => t);
        return { ...R, weeks: R.weeks.map(rnd), tracked };
      } },
    { name: 'ga4_realtime', description: 'GA4 THỜI GIAN THỰC: số người đang trên website trong 5 phút và 30 phút gần nhất, trang họ đang xem, thành phố, thiết bị. Gọi Google trực tiếp (không lưu).',
      input: {}, async run() { if (!enabled.ga4) return { note: 'Chưa kết nối Google Analytics 4.' }; return await fetchGa4Realtime(); } },
  ];
  const more = () => makeAdsMore(db);
  const noMore = () => ({ note: 'Chưa có số liệu. Ads Guard lấy dữ liệu này từ Google Ads mỗi 6 giờ khi đã kết nối Google Ads.' });
  const deep = makeDeepAds(db);
  const web = () => makeWebDeep(db);
  // Làm tròn số cho gọn (tiền: đồng, còn lại 1 chữ số thập phân)
  const rnd = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v !== 'number' ? v : /cost|cpa|value|budget|cpc/i.test(k) ? r0(v) : /^of[A-Z]/.test(k) || /share|ctr|rate|cvr/i.test(k) ? Math.round(v * 1000) / 1000 : r1(v)]));
  const noDeep = (R) => ({ from: R.from, to: R.to, note: 'Chưa có số liệu trong khoảng này. Ads Guard lấy dữ liệu này từ Google Ads mỗi 6 giờ khi đã kết nối Google Ads.' });

  // ---------- Báo cáo sâu cho MCP ----------
  const QS_LABEL = { 0: null, 1: 'Dưới trung bình', 2: 'Trung bình', 3: 'Trên trung bình' };
  function keywordPerf(a) {
    const lim = Math.min(200, Math.max(1, Number(a?.limit) || 50)), sort = ['cost', 'waste', 'low_qs', 'best'].includes(a?.sort) ? a.sort : 'cost';
    const date = safe(() => db.prepare('SELECT MAX(date) d FROM qs_daily').get().d, null);
    if (!date) return { snapshot: null, rows: [], note: 'Chưa có số liệu từ khóa. Bật "Ads nâng cao" (trang /adsplus) để Ads Guard lấy điểm chất lượng và hiệu quả từng từ khóa mỗi ngày.' };
    const camp = String(a?.campaign || '').trim().toLowerCase();
    let rows = db.prepare(`SELECT keyword, match_type, campaign_name campaign, ad_group_name ad_group, qs, ctr, rel, lp, impressions, clicks, cost, conversions FROM qs_daily WHERE date = ?`).all(date)
      .filter((x) => !camp || String(x.campaign).toLowerCase().includes(camp));
    // Khách tiềm năng + click nghi ảo website ghi nhận theo từ khóa (qua gclid) — 30 ngày gần nhất
    const since = Date.now() - 30 * DAY, k = (kw, mt) => `${String(kw || '').toLowerCase()}|${String(mt || '').toUpperCase()}`;
    const leads = new Map(safe(() => db.prepare(`SELECT m.keyword kw, m.match_type mt, COUNT(*) n, SUM(l.quality IN ('ok','suspect') AND l.status != 'junk') ok FROM leads l JOIN gclid_map m ON m.gclid = l.gclid
      WHERE l.created_at >= ? GROUP BY kw, mt`).all(since), []).map((x) => [k(x.kw, x.mt), x]));
    const fraud = new Map(safe(() => db.prepare(`SELECT m.keyword kw, m.match_type mt, COUNT(*) n, SUM(s.fraud_score >= ?) f FROM sessions s JOIN gclid_map m ON m.gclid = s.gclid
      WHERE s.started_at >= ? GROUP BY kw, mt`).all(thr(), since), []).map((x) => [k(x.kw, x.mt), x]));
    rows = rows.map((x) => {
      const l = leads.get(k(x.keyword, x.match_type)), f = fraud.get(k(x.keyword, x.match_type));
      return { keyword: x.keyword, match_type: x.match_type, campaign: x.campaign, ad_group: x.ad_group, cost: r0(x.cost), clicks: x.clicks, impressions: x.impressions, conversions: r1(x.conversions),
        cpa: x.conversions ? r0(x.cost / x.conversions) : null, ctr_pct: x.impressions ? r1(x.clicks / x.impressions * 100) : null,
        quality_score: x.qs, expected_ctr: QS_LABEL[x.ctr], ad_relevance: QS_LABEL[x.rel], landing_page: QS_LABEL[x.lp],
        site_leads: l?.ok || 0, site_ad_clicks: f?.n || 0, site_fraud_clicks: f?.f || 0 };
    });
    const all = rows;
    if (sort === 'waste') rows = rows.filter((x) => x.cost > 0 && !x.conversions).sort((p, q) => q.cost - p.cost);
    else if (sort === 'low_qs') rows = rows.filter((x) => x.quality_score != null && x.quality_score <= 4).sort((p, q) => p.quality_score - q.quality_score || q.cost - p.cost);
    else if (sort === 'best') rows = rows.filter((x) => x.cpa != null).sort((p, q) => p.cpa - q.cpa);
    else rows = rows.sort((p, q) => q.cost - p.cost);
    const tc = all.reduce((s, x) => s + x.cost, 0), waste = all.filter((x) => x.cost > 0 && !x.conversions).reduce((s, x) => s + x.cost, 0);
    const withQs = all.filter((x) => x.quality_score != null);
    return { snapshot: date, window: '30 ngày Google Ads tính đến ngày chụp', keywords: all.length, cost: r0(tc), cost_no_conversion: r0(waste), cost_no_conversion_pct: tc ? r1(waste / tc * 100) : 0,
      avg_quality_score: withQs.length ? r1(withQs.reduce((s, x) => s + x.quality_score * (x.impressions || 1), 0) / withQs.reduce((s, x) => s + (x.impressions || 1), 0)) : null,
      low_qs_keywords: withQs.filter((x) => x.quality_score <= 4).length, sort, rows: rows.slice(0, lim) };
  }
  function clickQuality(R) {
    const T = thr(), args = [R.since, R.until + DAY];
    const hourExpr = "CAST(strftime('%H', started_at / 1000 + 25200, 'unixepoch') AS INTEGER)";
    // Đếm theo CLICK (mã gclid), không theo phiên: tải lại trang / mã theo dõi chạy 2 bản làm 1 click thành 2–3 phiên
    // (dữ liệu thật 12/2026: 1.451 "click" trên web so với 948 click Google tính tiền)
    const agg = (by) => db.prepare(`SELECT ${by} k, COUNT(DISTINCT gclid) n, COUNT(DISTINCT CASE WHEN fraud_score >= ${Number(T)} THEN gclid END) f, AVG(duration_ms) dur,
      COUNT(DISTINCT CASE WHEN pageviews > 1 OR duration_ms >= 10000 OR clicks > 0 THEN gclid END) eng
      FROM sessions WHERE started_at >= ? AND started_at < ? AND gclid IS NOT NULL GROUP BY k`).all(...args);
    // Khách tiềm năng đến từ click quảng cáo (có gclid): theo giờ gửi, theo thiết bị của lượt vào (1 lead đếm 1 lần)
    const leadsBy = (by) => new Map(safe(() => db.prepare(`SELECT ${by} k, COUNT(*) n FROM leads l WHERE l.gclid IS NOT NULL AND l.created_at >= ? AND l.created_at < ? GROUP BY k`).all(...args), []).map((x) => [x.k, x.n]));
    const fmt = (x, lm) => ({ ad_clicks: x.n, fraud_clicks: x.f || 0, fraud_pct: x.n ? r1((x.f || 0) / x.n * 100) : 0, avg_time_s: r0((x.dur || 0) / 1000), engaged_pct: x.n ? r1((x.eng || 0) / x.n * 100) : 0, leads: lm.get(x.k) || 0 });
    const lh = leadsBy(hourExpr.replace(/started_at/g, 'l.created_at')), hm = new Map(agg(hourExpr).map((x) => [x.k, x]));
    const hours = Array.from({ length: 24 }, (_, h) => ({ hour: h, ...fmt(hm.get(h) || { k: h, n: 0 }, lh) }));
    const ld = leadsBy("COALESCE((SELECT s.device FROM sessions s WHERE s.gclid = l.gclid ORDER BY s.started_at LIMIT 1), 'khác')");
    const gdev = new Map(db.prepare(`SELECT device, SUM(cost) cost, SUM(clicks) clicks, SUM(conversions) conv FROM ads_device_daily WHERE date BETWEEN ? AND ? GROUP BY device`).all(R.from, R.to)
      .map((x) => [String(x.device).toLowerCase(), x]));
    const devices = agg("COALESCE(device, 'khác')").map((x) => { const g = gdev.get(String(x.k).toLowerCase()); return { device: x.k, ...fmt(x, ld),
      google_cost: g ? r0(g.cost) : null, google_clicks: g?.clicks ?? null, google_conversions: g ? r1(g.conv) : null, google_cpa: g?.conv ? r0(g.cost / g.conv) : null }; }).sort((p, q) => q.ad_clicks - p.ad_clicks);
    const tot = hours.reduce((s, x) => ({ n: s.n + x.ad_clicks, f: s.f + x.fraud_clicks }), { n: 0, f: 0 });
    const avg = tot.n ? tot.f / tot.n : 0;
    const worst = hours.filter((x) => x.ad_clicks >= 10 && x.fraud_pct / 100 >= Math.max(0.2, avg * 1.5)).sort((p, q) => q.fraud_pct - p.fraud_pct).slice(0, 5).map((x) => x.hour);
    const inv = db.prepare('SELECT SUM(invalid_clicks) i, SUM(clicks) c FROM ads_daily WHERE date BETWEEN ? AND ?').get(R.from, R.to);
    return { from: R.from, to: R.to, fraud_threshold: T, ad_clicks: tot.n, fraud_clicks: tot.f, fraud_pct: r1(avg * 100),
      google_invalid_clicks: inv?.i || 0, google_clicks: inv?.c || 0, suspicious_hours: worst, hours, devices };
  }

  // ---------- MCP: công cụ SỬA (chỉ có ở đường dẫn khoá sửa) ----------
  // Luôn 2 bước: preview_fix trả danh sách thay đổi kèm mã từng dòng → người dùng đồng ý → apply_fix với đúng các mã đó.
  // Mã dòng là mã băm (không phải IP / mã nội bộ) nên AI không tự bịa được thay đổi chưa xem trước. Mỗi lần sửa ghi nhật ký và hoàn tác được.
  const AI_BY = 'Trợ lý AI (MCP)';
  const hid = (k, id) => crypto.createHash('sha256').update(`${k}|${id}`).digest('base64url').slice(0, 12);
  const isIp = (t) => /^[\d.]+$|^[0-9a-f:]+$/i.test(String(t || '')) && /[.:]/.test(String(t || ''));
  const maskText = (t) => String(t ?? '').replace(/\b(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}\b/g, '$1.x');
  const outItem = (k, x) => ({ id: hid(k, x.id), text: isIp(x.text) ? maskIp(x.text) : x.text, detail: x.sub || '' });
  const keyOf = (a) => String(a?.key || '').trim();
  const paramsOf = (a) => (a?.params && typeof a.params === 'object' && !Array.isArray(a.params) ? a.params : {});
  const WRITE_TOOLS = !fixes ? [] : [
    { name: 'list_fixes', description: 'Danh sách việc sửa được ngay trên Google Ads: việc Ads Guard tự tìm ra (cụm từ lãng phí, IP click ảo chờ chặn, đề xuất chờ duyệt, ngân sách lệch kế hoạch, từ khóa đắt không ra khách, link quảng cáo lỗi, chuyển đổi lỗi…) kèm số dòng; và các thay đổi theo yêu cầu (tạm dừng / bật chiến dịch, đổi ngân sách, thêm từ khóa phủ định) kèm tham số cần truyền.',
      input: {},
      async run() {
        const auto = fixes.kinds().filter((k) => !fixes.custom().some((c) => c.key === k)).map((k) => {
          try { const p = fixes.preview(k); return { key: k, label: p.label, items: p.items.length, blocked: p.blocked || undefined, summary: p.items.length ? p.intro : undefined }; }
          catch (e) { return { key: k, items: 0, error: e.message }; }
        }).filter((x) => x.items > 0 || x.blocked);
        return { found_by_ads_guard: auto, on_request: fixes.custom(), how: 'Gọi preview_fix {key, params?} → cho người dùng xem bảng thay đổi → khi người dùng đồng ý gọi apply_fix {key, ids, params?, user_confirmed: true}. Hoàn tác bằng undo_fix {fix_id}.' };
      } },
    { name: 'preview_fix', description: 'Xem trước chính xác sẽ đổi gì trên Google Ads, CHƯA đổi gì. Trả mỗi dòng 1 mã (id), lời giải thích và khả năng hoàn tác. Bắt buộc gọi trước apply_fix và đưa bảng này cho người dùng xem.',
      input: { key: { type: 'string', description: 'Mã việc từ list_fixes, vd. waste, ip_flags, budget, campaign_status, campaign_budget, negatives' },
        params: { type: 'object', description: 'Chỉ cho việc theo yêu cầu. campaign_status: {campaigns:[tên/mã], status:"PAUSED"|"ENABLED"}; campaign_budget: {campaign, amount}; negatives: {campaign, terms:[...], match_type:"EXACT"|"PHRASE"}' } },
      async run(a) {
        const k = keyOf(a), p = fixes.preview(k, Date.now(), paramsOf(a));
        return { key: k, label: p.label, intro: p.intro, blocked: p.blocked || undefined, undo: p.undo, undo_note: p.undoNote, items: (p.items || []).map((x) => outItem(k, x)),
          next: p.items?.length ? 'Đưa bảng trên cho người dùng. Chỉ gọi apply_fix khi người dùng đồng ý rõ ràng; có thể bỏ bớt dòng người dùng không muốn.' : undefined };
      } },
    { name: 'apply_fix', description: 'Áp dụng thay đổi đã xem trước bằng preview_fix lên Google Ads. CHỈ gọi sau khi người dùng đã xem bảng xem trước và đồng ý rõ ràng trong cuộc trò chuyện. Thay đổi lớn (chiến dịch thương hiệu / chiếm nhiều chi phí / tăng ngân sách nhiều) không làm ngay mà vào Đề xuất chờ duyệt.',
      input: { key: { type: 'string', description: 'Mã việc, giống preview_fix' }, ids: { type: 'array', items: { type: 'string' }, description: 'Mã các dòng (từ preview_fix) người dùng đồng ý' },
        params: { type: 'object', description: 'Giống hệt params đã dùng ở preview_fix' }, user_confirmed: { type: 'boolean', description: 'true = người dùng đã đồng ý bảng xem trước' } },
      write: true,
      async run(a) {
        if (a?.user_confirmed !== true) return { error: 'Cần người dùng đồng ý: đưa bảng xem trước cho người dùng, khi họ đồng ý thì gọi lại với user_confirmed: true.' };
        const k = keyOf(a), params = paramsOf(a), want = new Set((Array.isArray(a?.ids) ? a.ids : []).map(String).slice(0, 100));
        if (!want.size) return { error: 'Chưa chọn dòng nào (ids lấy từ preview_fix)' };
        const items = fixes.preview(k, Date.now(), params).items || [];
        const ids = items.filter((x) => want.has(hid(k, x.id))).map((x) => x.id);
        if (!ids.length) return { error: 'Các dòng này không còn trong bản xem trước (đã được xử lý hoặc số liệu đã đổi). Gọi lại preview_fix.' };
        if (!direct()) {
          const summary = items.filter((x) => ids.includes(x.id)).map((x) => (isIp(x.text) ? maskIp(x.text) : x.text)).slice(0, 20).join(' · ');
          const rid = request('apply', { key: k, ids, params, summary: `${fixes.preview(k, Date.now(), params).label}: ${summary}` });
          return { pending: true, request_id: rid, applied: 0, queued: ids.length, skipped: want.size - ids.length,
            message: 'Chưa đổi gì trên Google Ads. Đã gửi yêu cầu vào Ads Guard (Kết nối → Trợ lý AI → Yêu cầu chờ duyệt); người có quyền bấm Duyệt thì thay đổi mới được thực hiện. Báo người dùng mở Ads Guard để duyệt.' };
        }
        const r = await fixes.apply(k, ids, AI_BY, Date.now(), params);
        return { fix_id: r.id, ok: r.ok, message: maskText(r.message), applied: ids.length, skipped: want.size - ids.length, can_undo: r.canUndo };
      } },
    { name: 'undo_fix', description: 'Hoàn tác 1 lần sửa (trong 30 ngày) theo fix_id từ apply_fix hoặc fix_history. Chỉ gọi khi người dùng yêu cầu.',
      input: { fix_id: { type: 'integer', description: 'Mã lần sửa' } }, write: true,
      async run(a) {
        if (!direct()) {
          const h = fixes.history(100).find((x) => x.id === Number(a?.fix_id));
          if (!h) return { error: 'Không tìm thấy lần sửa này' };
          if (!h.canUndo) return { error: 'Lần sửa này không còn hoàn tác được' };
          const rid = request('undo', { fix_id: h.id, summary: `Hoàn tác: ${h.title}` });
          return { pending: true, request_id: rid, message: 'Chưa hoàn tác. Đã gửi yêu cầu hoàn tác vào Ads Guard để người có quyền duyệt.' };
        }
        const r = await fixes.undo(Number(a?.fix_id), AI_BY); return { ...r, message: maskText(r.message) };
      } },
    { name: 'fix_history', description: 'Nhật ký các lần sửa nhanh gần đây (cả trong Ads Guard lẫn qua trợ lý AI): ai sửa, lúc nào, đổi gì, kết quả, đã hoàn tác chưa, còn hoàn tác được không.',
      input: { limit: { type: 'integer', description: 'Tối đa (1–100)' } },
      async run(a) {
        return { rows: fixes.history(Math.min(100, Math.max(1, Number(a?.limit) || 20))).map((r) => ({ fix_id: r.id, key: r.key, title: r.title, by: r.by, at: new Date(r.at).toISOString(),
          status: r.status, result: maskText(r.result), changes: (r.changes || []).map((c) => ({ text: isIp(c.text) ? maskIp(c.text) : c.text, detail: c.sub })), can_undo: r.canUndo,
          undone_at: r.undone_at ? new Date(r.undone_at).toISOString() : null, undo_result: r.undo_result ? maskText(r.undo_result) : null })) };
      } },
  ];

  const r0g = (v) => (v == null || !Number.isFinite(v) ? null : Math.round(v));
  const r2 = (v) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);
  const unitOut = (u) => ({ name: u.name, light: u.light, plan: u.plan || null,
    month: { spend_all_channels: r0g(u.kpi.spend), spend_google: r0g(u.kpi.spendGoogle), spend_by_channel: Object.fromEntries(Object.entries(u.kpi.channels || {}).map(([k, v]) => [k, r0g(v)])),
      revenue: r0g(u.kpi.revenue), leads: u.kpi.leads, won: u.kpi.won, cost_per_lead: r0g(u.kpi.cpl), roas: r2(u.kpi.roas), roas_all_channels: r2(u.kpi.roasMix),
      forecast_spend: r0g(u.kpi.fcSpend), forecast_revenue: r0g(u.kpi.fcRevenue), spend_vs_plan_pace: r2(u.kpi.spendPace), revenue_vs_plan_pace: r2(u.kpi.revPace) },
    last30_vs_prev30: { cost_per_lead: r0g(u.kpi.cpl30), cost_per_lead_prev: r0g(u.kpi.cplPrev30), revenue: r0g(u.kpi.rev30), revenue_prev: r0g(u.kpi.revPrev30) },
    risks: (u.risks || []).map((r) => ({ level: r.level, text: r.text })), pending_approvals: u.pending,
    websites: (u.projects || []).map((p) => ({ name: p.name, spend_month: r0g(p.spend), leads_month: p.leads ?? null, revenue_month: r0g(p.revenue), error: p.error || undefined })) });
  const GROUP_TOOLS = [
    { name: 'group_overview', description: 'Cấp tập đoàn: tổng chi marketing mọi kênh (Google, Facebook, TikTok…), doanh thu, khách, ROAS, so kế hoạch tháng và dự báo cuối tháng, đèn xanh / vàng / đỏ và rủi ro của TỪNG ĐƠN VỊ (gộp nhiều website), việc lãnh đạo cần quyết hôm nay, gợi ý chuyển ngân sách Google Ads giữa đơn vị (chỉ đề xuất). Dùng để trả lời "đơn vị nào lãng phí nhất", "tháng này có vượt kế hoạch không". Tiền là VND, kỳ là từ đầu tháng đến hôm nay.',
      input: { unit: { type: 'string', description: 'Tên đơn vị để chỉ xem 1 đơn vị (bỏ trống = tất cả)' } },
      run(a) {
        const o = groupProvider.overview(), want = String(a?.unit || '').trim().toLowerCase();
        const units = o.units.filter((u) => !want || u.name.toLowerCase().includes(want));
        if (want && !units.length) throw new Error(`Không có đơn vị "${a.unit}". Các đơn vị: ${o.units.map((u) => u.name).join(', ')}`);
        return { group: o.group, month: o.month, day: o.day, days_in_month: o.daysInMonth, total: want ? undefined : unitOut({ ...o.total, name: o.group }),
          units: units.map(unitOut), decisions_today: o.decisions.map((d) => ({ unit: d.unit, text: d.text })),
          budget_shift_suggestions: want ? undefined : o.realloc,
          definitions: 'cost_per_lead, roas: chỉ tính chi phí Google Ads từ ngày bắt đầu ghi nhận khách. roas_all_channels: doanh thu ÷ chi mọi kênh (chỉ có khi có chi ngoài Google).' };
      } },
    { name: 'group_approvals', description: 'Cấp tập đoàn: các thay đổi ngân sách đang chờ lãnh đạo duyệt theo ma trận duyệt (tăng > 10% cần Trưởng nhóm, > 30% cần Chủ tịch), ở mọi website: đơn vị, chiến dịch, ngân sách cũ → mới, % tăng, cấp cần duyệt, lý do. Chỉ đọc — duyệt trên app hoặc Telegram.',
      input: {}, run: () => ({ items: groupProvider.approvals().map((x) => ({ unit: x.unit, website: x.project, campaign: x.campaign, from: x.from, to: x.amount, increase_pct: x.upPct, needs: x.levelText, two_people: x.need2, reason: x.reason, created_at: new Date(x.createdAt).toISOString() })) }) },
    { name: 'group_assets', description: 'Cấp tập đoàn: kiểm kê tài sản số (tài khoản quảng cáo, Fanpage, GA4, tên miền…) — cái nào không đứng tên tập đoàn, người đã nghỉ còn quyền, tên miền sắp hết hạn, chưa rà soát quyền.',
      input: {}, run: () => { const a = groupProvider.assets(); return { summary: a.summary, items: a.items.filter((x) => x.light !== 'green').map((x) => ({ type: x.typeLabel, name: x.name, ident: x.ident, website: x.project, light: x.light, risks: x.risks.map((r) => r.text) })) }; } },
  ];

  const rpcErr = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
  async function rpc(m, lvl = 'read') {
    const tools = [...TOOLS, ...(lvl === 'write' ? WRITE_TOOLS : []), ...(isRoot && groupProvider ? GROUP_TOOLS : [])];
    if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return rpcErr(m?.id, -32600, 'Invalid Request');
    const isNote = !('id' in m);
    if (isNote) return null; // notifications/initialized, cancelled…
    const p = m.params || {};
    switch (m.method) {
      case 'initialize':
        return { jsonrpc: '2.0', id: m.id, result: { protocolVersion: MCP_VERSIONS.includes(p.protocolVersion) ? p.protocolVersion : MCP_VERSIONS[0],
          capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'mms-ads-guard', title: 'MMS Ads Guard', version: '1.2.0' },
          instructions: lvl === 'write'
            ? 'Số liệu quảng cáo Google Ads, click ảo, danh sách chuyển đổi và khách tiềm năng của Ads Guard, và sửa Google Ads. Mọi thay đổi: preview_fix → đưa bảng cho người dùng → chỉ apply_fix khi người dùng đồng ý rõ ràng.' + (direct() ? '' : ' apply_fix / undo_fix chỉ gửi YÊU CẦU vào Ads Guard, chưa đổi gì trên Google Ads: báo người dùng mở Ads Guard (Kết nối → Trợ lý AI) để bấm Duyệt.') + ' Tiền là VND. Trả lời người dùng bằng tiếng Việt.'
            : 'Số liệu quảng cáo Google Ads, click ảo, danh sách chuyển đổi và khách tiềm năng của Ads Guard. Chỉ đọc. Tiền là VND. Trả lời người dùng bằng tiếng Việt.' } };
      case 'ping': return { jsonrpc: '2.0', id: m.id, result: {} };
      case 'tools/list':
        return { jsonrpc: '2.0', id: m.id, result: { tools: tools.map((t) => ({ name: t.name, description: t.description,
          inputSchema: { type: 'object', properties: t.input, additionalProperties: false },
          annotations: t.write ? { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true } : { readOnlyHint: true, openWorldHint: false } })) } };
      case 'tools/call': {
        const t = tools.find((x) => x.name === p.name);
        if (!t) return rpcErr(m.id, -32602, `Không có công cụ "${p.name}"`);
        try {
          const out = await t.run(p.arguments || {});
          return { jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: out, isError: false } };
        } catch (e) { return { jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'Lỗi: ' + e.message }], isError: true } }; }
      }
      default: return rpcErr(m.id, -32601, `Không hỗ trợ "${m.method}"`);
    }
  }
  // Trả { status, body } — body null = 202 Accepted (chỉ có thông báo). lvl: 'read' (khoá dữ liệu) | 'write' (khoá sửa)
  async function mcp(raw, lvl = 'read') {
    let msg; try { msg = JSON.parse(raw); } catch { return { status: 400, body: rpcErr(null, -32700, 'Parse error') }; }
    if (Array.isArray(msg)) { const out = []; for (const x of msg.slice(0, 20)) { const r = await rpc(x, lvl); if (r) out.push(r); } return { status: out.length ? 200 : 202, body: out.length ? out : null }; }
    const out = await rpc(msg, lvl);
    return { status: out ? 200 : 202, body: out };
  }

  return { key, ensureKey, rotateKey, disable, check, level, enableWrite, disableWrite, status, csv, DATASETS, mcp, tools: TOOLS, writeTools: WRITE_TOOLS,
    direct, setDirect, requests, decideRequest, requestTodo };
}
