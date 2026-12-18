// Trang công khai cho Google xác minh thương hiệu (OAuth consent screen → Branding):
// /home (trang chủ ứng dụng), /privacy (chính sách quyền riêng tư), /terms (điều khoản dịch vụ).
// Không cần đăng nhập. Ngôn ngữ: ?lang=vi|en, mặc định theo trình duyệt (người duyệt của Google đọc tiếng Anh).

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const UPDATED = '2026-12-08';
export const LIMITED_USE = "The use and transfer of information received from Google APIs to any other app will adhere to the Google API Services User Data Policy, including the Limited Use requirements.";
const POLICY_URL = 'https://developers.google.com/terms/api-services-user-data-policy';

export function langOf(req, q) {
  // Luôn tiếng Anh trừ khi bấm "Tiếng Việt" (?lang=vi): người duyệt/máy kiểm tra của Google đọc tiếng Anh
  return q === 'vi' ? 'vi' : 'en';
}

// Mỗi quyền Google: quyền, dữ liệu đọc (vi/en), dùng để (vi/en), có lưu không (vi/en)
const SCOPES = [
  { s: 'openid, email', d: ['Địa chỉ email và mã định danh tài khoản Google.', 'Google account email address and account identifier.'],
    u: ['Hiển thị tài khoản Google nào đã kết nối trên trang Cài đặt.', 'Show which Google account is connected on the Settings page.'],
    k: ['Lưu email đến khi ngắt kết nối.', 'Email stored until the user disconnects.'] },
  { s: 'https://www.googleapis.com/auth/adwords', d: ['Danh sách tài khoản quảng cáo; chiến dịch, nhóm quảng cáo, từ khóa, cụm từ tìm kiếm; số liệu chi phí, lượt hiển thị, click, chuyển đổi; danh sách IP loại trừ và từ khóa phủ định hiện có.', 'Accessible Google Ads accounts; campaigns, ad groups, keywords and search terms; cost, impression, click and conversion metrics; existing IP exclusions and negative keywords.'],
    u: ['Báo cáo hiệu quả quảng cáo; đối chiếu click quảng cáo với lượt truy cập website để phát hiện click ảo; thêm IP click ảo vào danh sách loại trừ, thêm từ khóa phủ định, gửi chuyển đổi offline; xem Điểm chất lượng, hiệu quả tiêu đề, gợi ý từ khóa (Keyword Planner); thêm từ khóa / danh sách phủ định chung; xem sức khỏe các tài khoản trong MCC; áp dụng / bỏ qua gợi ý của Google; tạo và kết thúc thử nghiệm chiến dịch — chỉ khi người dùng bật quy tắc hoặc tự bấm duyệt.', 'Advertising performance reports; matching ad clicks with website visits to detect click fraud; adding fraudulent IPs to the campaign IP exclusion list, adding negative keywords (including a shared negative keyword list), adding keywords from Keyword Planner ideas and uploading offline conversions; reading Quality Score and ad asset performance; reviewing the health of accounts under the user’s manager (MCC) account; applying or dismissing Google’s recommendations; creating and ending campaign experiments — only under rules the user enables or actions the user approves.'],
    k: ['Lưu số liệu tổng hợp theo ngày để vẽ báo cáo.', 'Daily aggregated metrics are stored to draw reports.'] },
  { s: 'https://www.googleapis.com/auth/analytics.readonly', d: ['Danh sách thuộc tính GA4; số phiên, người dùng, nguồn truy cập, trang đích, sự kiện chuyển đổi (số liệu tổng hợp, không có thông tin cá nhân).', 'List of GA4 properties; sessions, users, traffic sources, landing pages and conversion events (aggregated, no personal information).'],
    u: ['Chỉ đọc, hiển thị trên bảng điều khiển cạnh số liệu Google Ads.', 'Read-only; displayed on the dashboard alongside Google Ads data.'],
    k: ['Lưu số liệu tổng hợp theo ngày.', 'Daily aggregated metrics are stored.'] },
  { s: 'https://www.googleapis.com/auth/webmasters.readonly', d: ['Danh sách website đã xác minh; truy vấn tìm kiếm, lượt hiển thị, click, vị trí trung bình (số liệu tổng hợp).', 'List of verified sites; search queries, impressions, clicks and average position (aggregated).'],
    u: ['Chỉ đọc, hiển thị số liệu tìm kiếm tự nhiên và so sánh với từ khóa quảng cáo.', 'Read-only; shows organic search performance and compares it with paid keywords.'],
    k: ['Lưu số liệu tổng hợp theo ngày.', 'Daily aggregated metrics are stored.'] },
  { s: 'https://www.googleapis.com/auth/drive.file', d: ['Chỉ các file sao lưu do chính ứng dụng tạo ra. Không đọc, không liệt kê được file nào khác trong Drive.', 'Only backup files created by the app itself. The app cannot read or list any other file in Drive.'],
    u: ['Lưu bản sao lưu dữ liệu tài khoản vào Drive của người dùng và khôi phục khi cần.', "Save backups of the account's data to the user's own Drive and restore them when needed."],
    k: ['File nằm trong Drive của người dùng; ứng dụng chỉ lưu mã file.', "Files live in the user's Drive; the app stores only the file ID."] },
  { s: 'https://www.googleapis.com/auth/datamanager', d: ['Không đọc dữ liệu nào. Chỉ dùng để GỬI sự kiện chuyển đổi (mã click GCLID, thời điểm, giá trị; email / SĐT đã băm SHA-256 chỉ khi chủ tài khoản bật).', 'Reads no data. Only used to SEND conversion events (GCLID click ID, time, value; SHA-256 hashed email / phone only when the account owner enables it).'],
    u: ['Đẩy chuyển đổi đã lọc click ảo về Google Ads để Google tối ưu giá thầu theo khách thật (Google bắt buộc dùng Data Manager API thay cho cách cũ).', 'Upload fraud-filtered conversions to Google Ads so bidding optimizes for real customers (Google requires the Data Manager API instead of the legacy upload).'],
    k: ['Không lưu gì thêm; ứng dụng chỉ ghi trạng thái đã gửi / lỗi.', 'Nothing extra is stored; the app only records sent / failed status.'] },
];

function shell({ lang, title, brand, path, body }) {
  const app = brand.appName || 'Ads Guard', color = /^#[0-9a-f]{6}$/i.test(brand.color || '') ? brand.color : '#1f5fd1';
  const other = lang === 'vi' ? 'en' : 'vi';
  const nav = lang === 'vi' ? ['Trang chủ', 'Quyền riêng tư', 'Điều khoản', 'Đăng nhập'] : ['Home', 'Privacy Policy', 'Terms of Service', 'Sign in'];
  const logo = brand.logo ? '<img src="/brand/logo" alt="" style="height:32px;vertical-align:middle;margin-right:8px">' : '';
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${path === '/home' ? `${esc(app)} — ${lang === 'vi' ? 'Chống click ảo và báo cáo Google Ads' : 'Google Ads click-fraud protection and reporting'}` : `${esc(title)} — ${esc(app)}`}</title>
<meta name="description" content="${esc(app)}: ${lang === 'vi' ? 'phần mềm chống click ảo, đo khách thật và báo cáo Google Ads cho doanh nghiệp.' : 'web app that protects Google Ads campaigns from click fraud, tracks real leads and reports advertising performance.'}">
<style>
:root{--a:${color}}*{box-sizing:border-box}body{margin:0;font:16px/1.65 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#1d2430;background:#f6f8fb}
header{background:#fff;border-bottom:1px solid #e3e8ef}.in{max-width:880px;margin:0 auto;padding:0 20px}
header .in{display:flex;align-items:center;gap:16px;flex-wrap:wrap;padding-top:12px;padding-bottom:12px}
.brand{font-weight:700;font-size:18px;color:#1d2430;text-decoration:none;margin-right:auto}
nav a{color:#4a5568;text-decoration:none;margin-left:14px;font-size:15px}nav a.on,nav a:hover{color:var(--a)}
main .in{background:#fff;border:1px solid #e3e8ef;border-radius:12px;margin:24px auto;padding:28px 32px}
h1{font-size:28px;line-height:1.25;margin:0 0 6px}h2{font-size:19px;margin:28px 0 8px}h3{font-size:16px;margin:18px 0 6px}code{font-size:13px}p,li{color:#2d3748}
.muted{color:#718096;font-size:14px}table{border-collapse:collapse;width:100%;font-size:15px}td,th{border:1px solid #e3e8ef;padding:8px 10px;text-align:left;vertical-align:top}th{background:#f6f8fb}
.box{background:#eef4ff;border-left:4px solid var(--a);padding:12px 16px;border-radius:6px}.btn{display:inline-block;background:var(--a);color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600;margin:6px 8px 0 0}
.btn.o{background:#fff;color:var(--a);border:1px solid var(--a)}footer{text-align:center;color:#718096;font-size:14px;padding:8px 20px 32px}footer a{color:#4a5568}
@media (max-width:640px){main .in{padding:20px 16px;border-radius:0;margin:0}nav a{margin:0 12px 0 0}h1{font-size:24px}}
</style></head><body>
<!--email_off--><!-- Cloudflare không được giấu email: máy kiểm tra của Google không chạy JavaScript -->
<header><div class="in"><a class="brand" href="/home?lang=${lang}">${logo}${esc(app)}</a>
<nav><a href="/home?lang=${lang}"${path === '/home' ? ' class="on"' : ''}>${nav[0]}</a><a href="/privacy?lang=${lang}"${path === '/privacy' ? ' class="on"' : ''}>${nav[1]}</a><a href="/terms?lang=${lang}"${path === '/terms' ? ' class="on"' : ''}>${nav[2]}</a><a href="/login">${nav[3]}</a><a href="${path}?lang=${other}">${other === 'vi' ? 'Tiếng Việt' : 'English'}</a></nav></div></header>
<main><div class="in">${body}</div></main>
<footer>© ${new Date().getFullYear()} ${esc(brand.name || app)}${brand.address ? ' · ' + esc(brand.address) : ''}${brand.email ? ' · <a href="mailto:' + esc(brand.email) + '">' + esc(brand.email) + '</a>' : ''}<br>
<a href="/privacy?lang=${lang}">${nav[1]}</a> · <a href="/terms?lang=${lang}">${nav[2]}</a></footer>
<!--/email_off-->
</body></html>`;
}

function contact(brand, lang) {
  const rows = [
    [lang === 'vi' ? 'Đơn vị vận hành' : 'Operator', esc(brand.name || brand.appName || 'Ads Guard')],
    brand.address && [lang === 'vi' ? 'Địa chỉ' : 'Address', esc(brand.address)],
    brand.email && ['Email', `<a href="mailto:${esc(brand.email)}">${esc(brand.email)}</a>`],
    brand.phone && [lang === 'vi' ? 'Điện thoại' : 'Phone', esc(brand.phone)],
    brand.website && ['Website', `<a href="${esc(/^https?:\/\//i.test(brand.website) ? brand.website : 'https://' + brand.website)}" rel="noopener">${esc(brand.website)}</a>`],
  ].filter(Boolean);
  return '<ul>' + rows.map(([k, v]) => `<li><b>${k}:</b> ${v}</li>`).join('') + '</ul>';
}

const NOT_DO = {
  vi: ['Không tạo, chỉnh sửa hay phân phối hình ảnh, video, âm thanh — kể cả hình ảnh nhạy cảm/khiêu dâm do AI tạo ra không có sự đồng ý (AI NCII) hay deepfake.', 'Không dùng Google API cho bất kỳ mục đích tạo nội dung AI tạo sinh nào; dữ liệu Google chỉ dùng cho báo cáo và quản lý quảng cáo.', 'Không bán, cho thuê hay chuyển dữ liệu Google cho bên quảng cáo, môi giới dữ liệu hay bên thứ ba khác.', 'Không dùng dữ liệu Google để huấn luyện mô hình AI/học máy.', 'Không truy cập Gmail, Lịch, Danh bạ, Ảnh hay các file Drive không do ứng dụng tạo.'],
  en: ['Does not create, edit or distribute images, video or audio — including AI-generated non-consensual intimate imagery (AI NCII) or deepfakes.', 'Does not use any Google API for generative AI content creation; Google data is used only for advertising reporting and account management.', 'Does not sell, rent or transfer Google user data to advertisers, data brokers or other third parties.', 'Does not use Google user data to train AI or machine-learning models.', 'Does not access Gmail, Calendar, Contacts, Photos, or any Drive file the app did not create.'],
};

function home(lang, brand) {
  const app = esc(brand.appName || 'Ads Guard'), org = esc(brand.name || brand.appName || 'Ads Guard');
  const li = (a) => '<ul>' + a.map((x) => `<li>${x}</li>`).join('') + '</ul>';
  if (lang === 'vi') return `<h1>${app}</h1>
<p style="font-size:18px"><b>${app} là công cụ quản lý Google Ads giúp nhà quảng cáo chống click ảo và theo dõi kết quả quảng cáo.</b> Do ${org} phát triển và vận hành.</p>
<img src="/home-shot.jpg" alt="Bảng điều khiển ${app} (dữ liệu mẫu)" style="width:100%;border:1px solid #e3e8ef;border-radius:8px">
<p class="muted" style="margin-top:4px">Bảng điều khiển ${app} (dữ liệu mẫu): chi phí, click, chuyển đổi Google Ads và click hợp lệ / nghi ảo.</p>
<h2>Mục đích của ứng dụng</h2>
<p>${app} là ứng dụng web dành cho chủ doanh nghiệp và agency quảng cáo đang chạy Google Ads. Ứng dụng giúp họ <b>phát hiện và chặn click quảng cáo không hợp lệ (click ảo)</b>, <b>đo khách hàng thật</b> từ website và <b>xem báo cáo quảng cáo tập trung</b> ở một nơi. Người dùng đăng nhập, kết nối tài khoản Google của chính mình, và ứng dụng chỉ làm việc trên tài khoản quảng cáo mà họ quản lý.</p>
<div class="box"><p style="margin:0"><b>Tuân thủ Google API.</b> ${app} chỉ dùng Google API để quản lý chiến dịch Google Ads, báo cáo quảng cáo và số liệu website, và sao lưu dữ liệu của chính người dùng. Ứng dụng không tạo hay chỉnh sửa hình ảnh, video, âm thanh và <b>không bao giờ dùng Google API hay dữ liệu Google cho hình ảnh nhạy cảm do AI tạo ra không có sự đồng ý (AI NCII)</b>, deepfake hay bất kỳ nội dung khiêu dâm, quấy rối, gây hại nào.</p></div>
<h2>Tính năng chính</h2>
<ul><li><b>Chống click ảo:</b> phát hiện lượt click bất thường từ quảng cáo và thêm IP vào danh sách loại trừ của chiến dịch Google Ads.</li>
<li><b>Báo cáo hợp nhất:</b> gom số liệu Google Ads, Google Analytics 4 và Search Console vào một bảng điều khiển.</li>
<li><b>Đo chuyển đổi thật:</b> ghi nhận form, cuộc gọi, Zalo từ website và gửi chuyển đổi offline về Google Ads.</li>
<li><b>Gợi ý tối ưu:</b> chỉ ra từ khóa tốn tiền không ra khách, giải thích vì sao chi phí mỗi khách tăng.</li>
<li><b>Sao lưu:</b> sao lưu dữ liệu vào Google Drive của chính người dùng.</li></ul>
<h2>Cách hoạt động</h2>
<ol><li>Nhà quảng cáo đăng nhập và bấm “Kết nối Google” để cấp quyền cho tài khoản Google Ads, Analytics, Search Console của chính mình.</li>
<li>Gắn một đoạn mã theo dõi nhỏ lên website để ứng dụng biết click quảng cáo nào vào web và khách hành xử thế nào.</li>
<li>Ứng dụng đối chiếu click quảng cáo với lượt truy cập thật, đánh dấu dấu hiệu bất thường (một IP click nhiều lần, thoát ngay, hành vi giống bot) và — theo quy tắc nhà quảng cáo bật — thêm IP đó vào danh sách loại trừ của chiến dịch Google Ads.</li>
<li>Nhà quảng cáo xem báo cáo trên bảng điều khiển và qua email: chi phí, chuyển đổi, chi phí mỗi khách, click bị chặn, tiền tiết kiệm.</li></ol>
<h2>Về AI</h2>
<p>${app} không phải sản phẩm AI tạo sinh. Một tính năng tùy chọn gửi số liệu quảng cáo tổng hợp (chi phí, click, chuyển đổi, từ khóa) tới API phân tích văn bản để viết gợi ý tối ưu ngắn bằng chữ. Ứng dụng không bao giờ tạo hình ảnh, video, âm thanh; không gửi thông tin cá nhân của khách hàng cuối; và không dùng dữ liệu Google để tạo, sửa hay huấn luyện bất kỳ hình ảnh hay mô hình AI nào.</p>
<h2>Ứng dụng dùng dữ liệu Google thế nào?</h2>
<p>Khi người dùng bấm “Kết nối Google”, ứng dụng xin các quyền dưới đây và chỉ dùng chúng cho đúng tính năng tương ứng. Chi tiết ở <a href="/privacy?lang=vi">Chính sách quyền riêng tư</a>.</p>
${scopeTable(lang)}
<h2>Ứng dụng KHÔNG làm gì</h2>${li(NOT_DO.vi)}
<p><a class="btn" href="/login">Đăng nhập</a><a class="btn o" href="/signup">Dùng thử miễn phí</a><a class="btn o" href="/privacy?lang=vi">Chính sách quyền riêng tư</a></p>
<h2>Liên hệ</h2>${contact(brand, lang)}`;
  return `<h1>${app}</h1>
<p style="font-size:18px"><b>${app} is a Google Ads management tool that protects advertisers from click fraud and reports their advertising results.</b> Built and operated by ${org}.</p>
<img src="/home-shot.jpg" alt="${app} dashboard showing Google Ads cost, clicks, conversions and suspected fraudulent clicks (sample data)" style="width:100%;border:1px solid #e3e8ef;border-radius:8px">
<p class="muted" style="margin-top:4px">The ${app} dashboard (sample data): Google Ads cost and clicks, conversions, and valid vs. suspected fraudulent ad clicks.</p>
<h2>Purpose of the application</h2>
<p>${app} is a web application for business owners and advertising agencies that run Google Ads. It helps them <b>detect and block invalid (fraudulent) ad clicks</b>, <b>measure real customer leads</b> from their website, and <b>see their advertising reports in one place</b>. Users sign in, connect their own Google account, and the app works only on the advertising accounts they manage.</p>
<div class="box"><p style="margin:0"><b>Google API compliance.</b> ${app} uses Google APIs only to manage Google Ads campaigns, report advertising and website analytics, and back up the user's own data. The app does not generate or edit images, video or audio, and it <b>never uses Google APIs or Google user data for AI-generated non-consensual intimate imagery (AI NCII)</b>, deepfakes, or any sexual, harassing or harmful content. Use of Google user data complies with the <a href="${POLICY_URL}" rel="noopener">Google API Services User Data Policy</a>, including the Limited Use requirements.</p></div>
<h2>Main features</h2>
<ul><li><b>Click-fraud protection:</b> detect abnormal ad clicks and add the offending IP addresses to the Google Ads campaign IP exclusion list.</li>
<li><b>Unified reporting:</b> bring Google Ads, Google Analytics 4 and Search Console data into one dashboard.</li>
<li><b>Real conversion tracking:</b> record form submissions, calls and chat clicks on the website and upload them to Google Ads as offline conversions.</li>
<li><b>Optimization insights:</b> find search terms that spend without converting and explain why cost per acquisition changed.</li>
<li><b>Backups:</b> back up the account's data to the user's own Google Drive.</li></ul>
<h2>How it works</h2>
<ol><li>The advertiser signs in and clicks “Connect Google” to authorize access to their own Google Ads, Analytics and Search Console accounts.</li>
<li>They add a small tracking script to their website so the app can see which ad clicks reach the site and how those visitors behave.</li>
<li>The app compares ad clicks with real visits, flags suspicious patterns (repeated clicks from one IP, instant bounces, bot-like behavior) and — under rules the advertiser enables — adds those IPs to the campaign's IP exclusion list in Google Ads.</li>
<li>The advertiser reviews reports on the dashboard and by email: spend, conversions, cost per lead, blocked clicks and money saved.</li></ol>
<h2>Use of AI</h2>
<p>${app} is not a generative-AI product. An optional feature sends aggregated advertising numbers (cost, clicks, conversions, search terms) to a text-analysis API to write short plain-text optimization tips. No images, video or audio are ever created, no personal data of end customers is sent, and Google user data is never used to create, edit or train any image or AI model.</p>
<h2>How the app uses Google data</h2>
<p>When a user clicks “Connect Google”, the app requests the permissions below and uses each one only for the feature listed. Full details are in our <a href="/privacy?lang=en">Privacy Policy</a>.</p>
${scopeTable(lang)}
<h2>What the app does NOT do</h2>${li(NOT_DO.en)}
<p><a class="btn" href="/login">Sign in</a><a class="btn o" href="/signup">Free trial</a><a class="btn o" href="/privacy?lang=en">Privacy Policy</a></p>
<h2>Contact</h2>${contact(brand, lang)}`;
}

function scopeTable(lang, full = false) {
  const i = lang === 'vi' ? 0 : 1;
  const h = lang === 'vi' ? ['Quyền Google', 'Dữ liệu được truy cập', 'Dùng để', 'Lưu trữ'] : ['Google permission (scope)', 'Data accessed', 'How it is used', 'Storage'];
  return `<div style="overflow-x:auto"><table><tr><th>${h[0]}</th>${full ? `<th>${h[1]}</th>` : ''}<th>${h[2]}</th>${full ? `<th>${h[3]}</th>` : ''}</tr>${SCOPES.map((x) => `<tr><td><code style="word-break:break-all">${x.s}</code></td>${full ? `<td>${x.d[i]}</td>` : ''}<td>${x.u[i]}</td>${full ? `<td>${x.k[i]}</td>` : ''}</tr>`).join('')}</table></div>`;
}

function privacy(lang, brand) {
  const app = esc(brand.appName || 'Ads Guard'), org = esc(brand.name || brand.appName || 'Ads Guard');
  const mail = brand.email ? `<a href="mailto:${esc(brand.email)}">${esc(brand.email)}</a>` : null;
  if (lang === 'vi') return `<h1>Chính sách quyền riêng tư</h1><p class="muted">Áp dụng cho ứng dụng ${app} tại ads.mmsgroup.vn · Cập nhật: ${UPDATED}</p>
<p>Chính sách này giải thích ${app} (do ${org} vận hành, “chúng tôi”) <b>thu thập, truy cập, sử dụng, lưu trữ, chia sẻ, bảo vệ và xóa</b> dữ liệu thế nào, đặc biệt là dữ liệu người dùng nhận từ Google API. Chính sách áp dụng cho người dùng ứng dụng và cho dữ liệu khách truy cập website mà người dùng thu thập qua mã theo dõi của chúng tôi.</p>
<h2>1. Dữ liệu chúng tôi thu thập</h2>
<h3>1.1. Thông tin bạn cung cấp</h3>
<ul><li><b>Tài khoản:</b> họ tên, số điện thoại, email, tên công ty, website, mật khẩu (chỉ lưu dạng băm một chiều). Tài khoản nhân viên do bạn tạo cũng gồm tên đăng nhập và vai trò.</li>
<li><b>Cấu hình:</b> mã tài khoản quảng cáo, mã thuộc tính GA4, website Search Console, quy tắc tự động, ngưỡng cảnh báo.</li>
<li><b>Thanh toán:</b> gói đã chọn, số tiền, mã đơn, trạng thái. Việc thanh toán do VNPay hoặc MoMo xử lý; chúng tôi không nhận và không lưu số thẻ hay thông tin ngân hàng.</li></ul>
<h3>1.2. Dữ liệu người dùng Google</h3>
<p>Ứng dụng chỉ truy cập dữ liệu Google <b>sau khi bạn bấm “Kết nối Google” và đồng ý</b> trên màn hình cấp quyền của Google (OAuth 2.0). Bảng dưới liệt kê đầy đủ từng quyền, dữ liệu được truy cập, mục đích và việc lưu trữ:</p>
${scopeTable(lang, true)}
<h3>1.3. Dữ liệu từ mã theo dõi website</h3>
<p>Nếu bạn gắn mã theo dõi lên website của mình, chúng tôi thay mặt bạn ghi nhận: địa chỉ IP, loại trình duyệt và thiết bị, ngôn ngữ, trang đã xem, thời gian ở lại, nguồn truy cập (UTM), mã click quảng cáo (gclid, fbclid…), sự kiện bấm nút gọi/Zalo và <b>chỉ những form khách đã bấm gửi</b>. Chúng tôi không ghi lại nội dung form chưa gửi, không ghi lại thao tác gõ phím. Với dữ liệu này, bạn là bên kiểm soát dữ liệu và chúng tôi là bên xử lý.</p>
<h3>1.4. Dữ liệu tự động</h3>
<p>Nhật ký máy chủ (IP, trình duyệt, thời gian, đường dẫn) dùng cho bảo mật và chống lạm dụng; cookie phiên đăng nhập. Chúng tôi không dùng cookie quảng cáo hay theo dõi của bên thứ ba.</p>
<h2>2. Cách chúng tôi sử dụng dữ liệu</h2>
<ul><li>Cung cấp tính năng: báo cáo quảng cáo, phát hiện và chặn click ảo, đo chuyển đổi, gợi ý tối ưu, sao lưu.</li>
<li>Thực hiện thao tác trên tài khoản Google Ads của bạn <b>chỉ khi bạn bật quy tắc hoặc bấm duyệt</b>.</li>
<li>Gửi cảnh báo và báo cáo tới email / Telegram do bạn cài.</li>
<li>Bảo mật, chống gian lận, hỗ trợ kỹ thuật khi bạn yêu cầu, và tuân thủ pháp luật.</li></ul>
<h2>3. Cam kết riêng về dữ liệu người dùng Google</h2>
<div class="box"><p style="margin:0">${app} tuân thủ <a href="${POLICY_URL}" rel="noopener">Chính sách dữ liệu người dùng của Google API Services</a>, bao gồm các yêu cầu Sử dụng giới hạn (Limited Use).</p><p style="margin:8px 0 0" lang="en">${LIMITED_USE}</p></div>
<ul><li>Dữ liệu Google chỉ dùng để cung cấp và cải thiện các tính năng mà bạn thấy và dùng trong ứng dụng.</li>
<li>Không bán dữ liệu; không dùng hay chuyển dữ liệu cho quảng cáo nhắm mục tiêu, cá nhân hóa quảng cáo, đánh giá tín dụng, cho vay hay môi giới dữ liệu.</li>
<li>Không dùng dữ liệu Google để phát triển, cải thiện hay huấn luyện mô hình AI/học máy tổng quát.</li>
<li>Không dùng dữ liệu Google để tạo hình ảnh, video hay nội dung AI tạo sinh nào.</li>
<li>Không ai trong chúng tôi đọc dữ liệu Google của bạn, trừ khi: bạn đồng ý rõ ràng cho từng lần (ví dụ khi nhờ hỗ trợ); cần thiết vì lý do bảo mật (điều tra lạm dụng); pháp luật yêu cầu; hoặc dữ liệu đã được tổng hợp, ẩn danh cho vận hành nội bộ.</li></ul>
<h2>4. Chia sẻ dữ liệu</h2>
<p>Chúng tôi không bán hay cho thuê dữ liệu. Dữ liệu chỉ được chia sẻ với các bên sau, ở mức cần thiết để chạy dịch vụ:</p>
<table><tr><th>Bên nhận</th><th>Mục đích</th><th>Dữ liệu</th></tr>
<tr><td>Railway (máy chủ đám mây)</td><td>Lưu trữ và chạy ứng dụng</td><td>Toàn bộ dữ liệu ứng dụng (được mã hóa khi truyền)</td></tr>
<tr><td>Cloudflare</td><td>Phân phối và bảo vệ chống tấn công</td><td>Lưu lượng truy cập web</td></tr>
<tr><td>VNPay, MoMo</td><td>Xử lý thanh toán</td><td>Mã đơn, số tiền</td></tr>
<tr><td>Anthropic (API phân tích văn bản)</td><td>Chỉ khi bạn bật tính năng gợi ý AI: viết nhận xét, gợi ý tối ưu bằng chữ</td><td>Số liệu quảng cáo tổng hợp (chi phí, click, chuyển đổi, từ khóa) và nội dung quảng cáo (tiêu đề, mô tả) khi bạn nhờ AI viết lại. Không gửi thông tin cá nhân của khách hàng cuối. Bên này không được dùng dữ liệu để huấn luyện mô hình.</td></tr>
<tr><td>Google Ads (tài khoản quảng cáo của bạn)</td><td>Gửi chuyển đổi offline; chỉ khi bạn tự bật: Enhanced Conversions for Leads và Customer Match (danh sách khách đã mua)</td><td>Mã click (gclid), thời gian, giá trị chuyển đổi. Với 2 tính năng tuỳ chọn: email / số điện thoại của khách hàng cuối được <b>mã hóa một chiều SHA-256 trước khi gửi</b> (không gửi dữ liệu gốc). Bạn chịu trách nhiệm thông báo / xin đồng ý của khách hàng mình và tuân thủ Điều khoản dữ liệu khách hàng của Google.</td></tr>
<tr><td>Email / Telegram do bạn cài</td><td>Gửi báo cáo, cảnh báo</td><td>Nội dung báo cáo bạn chọn gửi</td></tr></table>
<p>Ngoài ra chúng tôi chỉ tiết lộ dữ liệu khi pháp luật hoặc cơ quan có thẩm quyền yêu cầu, hoặc khi chuyển giao doanh nghiệp (khi đó bên nhận phải tiếp tục tuân thủ chính sách này).</p>
<h2>5. Lưu trữ và bảo mật</h2>
<ul><li>Mọi kết nối dùng HTTPS (TLS). Dữ liệu lưu trên máy chủ đám mây có kiểm soát truy cập.</li>
<li>Mã truy cập Google (OAuth token) chỉ lưu trên máy chủ, không bao giờ gửi ra trình duyệt.</li>
<li>Mật khẩu băm một chiều; hỗ trợ xác minh 2 bước; phân quyền theo vai trò; nhật ký thao tác.</li>
<li>File sao lưu không chứa mật khẩu, token hay khóa bí mật.</li>
<li>Chỉ người vận hành được giao nhiệm vụ mới truy cập được máy chủ.</li></ul>
<h2>6. Thời gian lưu và xóa dữ liệu</h2>
<ul><li><b>Token Google:</b> giữ đến khi bạn ngắt kết nối. Bấm <b>Cài đặt → Google → Ngắt kết nối</b> sẽ thu hồi token với Google ngay lập tức và xóa khỏi máy chủ. Bạn cũng có thể thu hồi tại <a href="https://myaccount.google.com/permissions" rel="noopener">myaccount.google.com/permissions</a>.</li>
<li><b>Số liệu Google đã lưu:</b> giữ khi tài khoản còn hoạt động; xóa trong vòng 30 ngày sau khi tài khoản bị xóa.</li>
<li><b>Chi tiết lượt truy cập website:</b> tự xóa sau số ngày bạn cài trong mục quyền riêng tư; chỉ giữ số tổng hợp theo ngày.</li>
<li><b>Xóa tài khoản:</b> gửi yêu cầu tới ${mail || 'email liên hệ bên dưới'}; chúng tôi xóa toàn bộ dữ liệu (kể cả dữ liệu Google) trong vòng 30 ngày và xác nhận lại với bạn. File sao lưu trong Google Drive thuộc quyền của bạn và bạn có thể tự xóa.</li></ul>
<h2>7. Quyền của bạn</h2>
<p>Bạn có quyền xem, sửa, tải về, yêu cầu xóa dữ liệu, phản đối hoặc hạn chế xử lý, và rút lại sự đồng ý bất cứ lúc nào, theo Luật Bảo vệ dữ liệu cá nhân số 91/2025/QH15 và Nghị định 356/2025/NĐ-CP. Chúng tôi trả lời yêu cầu trong vòng 30 ngày.</p>
<h2>8. Chuyển dữ liệu ra nước ngoài</h2><p>Máy chủ và một số nhà cung cấp ở trên có thể đặt ngoài Việt Nam. Chúng tôi chỉ dùng nhà cung cấp có biện pháp bảo vệ dữ liệu phù hợp.</p>
<h2>9. Trẻ em</h2><p>Dịch vụ dành cho doanh nghiệp, không dành cho người dưới 18 tuổi và chúng tôi không cố ý thu thập dữ liệu trẻ em.</p>
<h2>10. Thay đổi chính sách</h2><p>Khi có thay đổi quan trọng, chúng tôi cập nhật ngày ở đầu trang và thông báo trong ứng dụng trước khi áp dụng.</p>
<h2>11. Liên hệ</h2><p>Mọi câu hỏi hoặc yêu cầu về quyền riêng tư, xin liên hệ:</p>${contact(brand, lang)}`;
  return `<h1>Privacy Policy</h1><p class="muted">Applies to the ${app} application at ads.mmsgroup.vn · Last updated: ${UPDATED}</p>
<p>This Privacy Policy explains how ${app}, operated by ${org} (“we”, “us”), <b>collects, accesses, uses, stores, shares, protects and deletes</b> data, in particular user data received from Google APIs. It applies to users of the application and to website-visitor data that users collect through our tracking script.</p>
<h2>1. Information we collect</h2>
<h3>1.1. Information you provide</h3>
<ul><li><b>Account data:</b> name, phone number, email address, company name, website and password (stored only as a one-way hash). Staff accounts you create also include a username and role.</li>
<li><b>Configuration:</b> Google Ads customer IDs, GA4 property IDs, Search Console sites, automation rules and alert thresholds.</li>
<li><b>Payment data:</b> selected plan, amount, order ID and status. Payments are processed by VNPay or MoMo; we never receive or store card or bank details.</li></ul>
<h3>1.2. Google user data</h3>
<p>The app accesses Google data <b>only after you click “Connect Google” and grant consent</b> on Google's OAuth 2.0 consent screen. The table below lists every permission (scope) we request, the data accessed, how it is used and how it is stored:</p>
${scopeTable(lang, true)}
<h3>1.3. Website tracking data</h3>
<p>If you install our tracking script on your website, we record on your behalf: IP address, browser and device type, language, pages viewed, time on page, traffic source (UTM), ad click identifiers (gclid, fbclid, etc.), call/chat button clicks and <b>only forms the visitor actually submitted</b>. We do not record unsubmitted form contents or keystrokes. For this data you are the data controller and we act as your data processor.</p>
<h3>1.4. Automatically collected data</h3>
<p>Server logs (IP address, browser, timestamp, requested path) used for security and abuse prevention, and a sign-in session cookie. We do not use advertising or third-party tracking cookies.</p>
<h2>2. How we use information</h2>
<ul><li>To provide the service's features: advertising reports, click-fraud detection and blocking, conversion tracking, optimization suggestions and backups.</li>
<li>To make changes in your Google Ads account <b>only under rules you enable or actions you approve</b>.</li>
<li>To send alerts and reports to the email addresses or Telegram chats you configure.</li>
<li>For security, fraud prevention, support you request, and legal compliance.</li></ul>
<h2>3. Our commitments regarding Google user data</h2>
<div class="box"><p style="margin:0">${LIMITED_USE} See the <a href="${POLICY_URL}" rel="noopener">Google API Services User Data Policy</a>.</p></div>
<ul><li>Google user data is used only to provide and improve the user-facing features that are visible and prominent in the app.</li>
<li>We do not sell Google user data, and we do not use or transfer it for serving ads (including retargeting, personalized or interest-based advertising), for determining credit-worthiness or lending, or to data brokers or information resellers.</li>
<li>We do not use Google user data to develop, improve or train generalized artificial-intelligence or machine-learning models.</li>
<li>We do not use Google user data to generate images, video or any other generative-AI content.</li>
<li>No human at our company reads your Google user data unless: you give explicit consent for specific data (for example, a support request); it is necessary for security purposes such as investigating abuse; it is required to comply with applicable law; or the data is aggregated and anonymized for internal operations.</li></ul>
<h2>4. How we share information</h2>
<p>We do not sell or rent data. Data is shared only with the following parties, to the extent necessary to operate the service:</p>
<table><tr><th>Recipient</th><th>Purpose</th><th>Data</th></tr>
<tr><td>Railway (cloud hosting)</td><td>Hosting and running the application</td><td>All application data (encrypted in transit)</td></tr>
<tr><td>Cloudflare</td><td>Content delivery and attack protection</td><td>Web traffic</td></tr>
<tr><td>VNPay, MoMo</td><td>Payment processing</td><td>Order ID and amount</td></tr>
<tr><td>Anthropic (text-analysis API)</td><td>Only if you enable AI recommendations: writing plain-text performance commentary and optimization suggestions</td><td>Aggregated advertising metrics (cost, clicks, conversions, search terms) and ad text (headlines, descriptions) when you ask the AI to rewrite them. No personal data of your end customers. The provider may not use this data to train its models.</td></tr>
<tr><td>Google Ads (your own ad account)</td><td>Uploading offline conversions; only if you turn them on: Enhanced Conversions for Leads and Customer Match (list of past buyers)</td><td>Click ID (gclid), time and value of the conversion. For the two optional features, your end customers' email addresses / phone numbers are <b>SHA-256 hashed before they leave our servers</b> (raw values are never sent). You are responsible for giving your customers notice / obtaining consent and for complying with Google's Customer Data Policies.</td></tr>
<tr><td>Email / Telegram you configure</td><td>Delivering reports and alerts</td><td>The report content you choose to send</td></tr></table>
<p>We otherwise disclose data only when required by law or a competent authority, or as part of a business transfer, in which case the recipient must continue to honor this policy.</p>
<h2>5. Data storage and security</h2>
<ul><li>All connections use HTTPS (TLS). Data is stored on access-controlled cloud servers.</li>
<li>Google OAuth tokens are stored only on our server and are never sent to the browser.</li>
<li>Passwords are one-way hashed; two-step verification, role-based permissions and an activity log are available.</li>
<li>Backup files never contain passwords, tokens or secret keys.</li>
<li>Only authorized operators can access the servers.</li></ul>
<h2>6. Data retention and deletion</h2>
<ul><li><b>Google OAuth tokens:</b> kept until you disconnect. Clicking <b>Settings → Google → Disconnect</b> immediately revokes the token with Google and deletes it from our server. You can also revoke access at <a href="https://myaccount.google.com/permissions" rel="noopener">myaccount.google.com/permissions</a>.</li>
<li><b>Stored Google data (aggregated metrics):</b> kept while your account is active; deleted within 30 days after your account is deleted.</li>
<li><b>Website visit details:</b> automatically deleted after the number of days you set in the privacy settings; only daily totals are kept.</li>
<li><b>Account deletion:</b> email ${mail || 'the contact address below'}; we delete all your data, including Google user data, within 30 days and confirm with you. Backup files in your Google Drive belong to you and you can delete them yourself.</li></ul>
<h2>7. Your rights</h2>
<p>You may access, correct, export or request deletion of your data, object to or restrict processing, and withdraw consent at any time, in accordance with Vietnam's Law on Personal Data Protection No. 91/2025/QH15 and Decree 356/2025/ND-CP. We respond to requests within 30 days.</p>
<h2>8. International transfers</h2><p>Our servers and some providers listed above may be located outside Vietnam. We only use providers with appropriate data-protection safeguards.</p>
<h2>9. Children</h2><p>The service is intended for businesses, is not directed to anyone under 18, and we do not knowingly collect children's data.</p>
<h2>10. Changes to this policy</h2><p>If we make material changes, we will update the date at the top of this page and notify you in the app before they take effect.</p>
<h2>11. Contact us</h2><p>For any privacy question or request, contact:</p>${contact(brand, lang)}`;
}

function terms(lang, brand) {
  const app = esc(brand.appName || 'Ads Guard'), org = esc(brand.name || brand.appName || 'Ads Guard');
  if (lang === 'vi') return `<h1>Điều khoản dịch vụ</h1><p class="muted">Cập nhật: ${UPDATED}</p>
<p>Khi dùng ${app} (do ${org} cung cấp), bạn đồng ý với các điều khoản sau.</p>
<h2>1. Dịch vụ</h2><p>${app} theo dõi quảng cáo Google, phát hiện và chặn click ảo, báo cáo số liệu và gợi ý tối ưu. Tính năng có thể thay đổi theo thời gian.</p>
<h2>2. Tài khoản</h2><p>bạn chịu trách nhiệm giữ bí mật mật khẩu và mọi hoạt động dưới tài khoản của mình, kể cả của nhân viên được bạn cấp quyền. Thông tin đăng ký phải chính xác.</p>
<h2>3. Kết nối Google</h2><p>bạn chỉ kết nối tài khoản Google, Google Ads, GA4, Search Console mà bạn có quyền quản lý. Các thao tác tự động (chặn IP, thêm từ khóa phủ định, gửi chuyển đổi) chỉ chạy theo quy tắc bạn bật hoặc khi bạn duyệt. bạn vẫn phải tuân thủ chính sách quảng cáo của Google. Việc dùng dữ liệu Google tuân theo <a href="/privacy?lang=vi">Chính sách quyền riêng tư</a>.</p>
<h2>4. Mã theo dõi trên website</h2><p>Nếu gắn mã theo dõi lên website, bạn có trách nhiệm thông báo cho người xem website theo quy định pháp luật về dữ liệu cá nhân.</p>
<h2>5. Sử dụng được phép</h2><p>Không dùng dịch vụ để vi phạm pháp luật, tấn công hệ thống, dò quét dữ liệu của người khác, hay bán lại dịch vụ khi chưa có thỏa thuận. Nghiêm cấm dùng dịch vụ hoặc dữ liệu Google để tạo hình ảnh nhạy cảm bằng AI không có sự đồng ý (AI NCII), deepfake hay nội dung khiêu dâm, quấy rối.</p>
<h2>6. Phí và thanh toán</h2><p>Gói dùng thử miễn phí theo số ngày hiển thị khi đăng ký. Hết hạn, bạn gia hạn qua VNPay hoặc MoMo theo bảng giá trong ứng dụng. Phí đã thanh toán không hoàn lại, trừ khi lỗi do chúng tôi.</p>
<h2>7. Giới hạn trách nhiệm</h2><p>Dịch vụ được cung cấp “như hiện có”. Việc phát hiện click ảo dựa trên dấu hiệu thống kê nên không thể đúng tuyệt đối. Chúng tôi không chịu trách nhiệm cho thiệt hại gián tiếp, mất doanh thu hay chi phí quảng cáo; tổng trách nhiệm không vượt quá số phí bạn đã trả trong 3 tháng gần nhất.</p>
<h2>8. Chấm dứt</h2><p>bạn có thể ngừng dùng bất cứ lúc nào và yêu cầu xóa dữ liệu. Chúng tôi có thể tạm ngưng tài khoản vi phạm điều khoản.</p>
<h2>9. Luật áp dụng</h2><p>Điều khoản theo pháp luật Việt Nam. Tranh chấp ưu tiên thương lượng, sau đó giải quyết tại tòa án có thẩm quyền tại Việt Nam.</p>
<h2>10. Thay đổi</h2><p>Chúng tôi có thể cập nhật điều khoản; ngày cập nhật ghi ở đầu trang. Tiếp tục dùng nghĩa là bạn đồng ý bản mới.</p>
<h2>11. Liên hệ</h2>${contact(brand, lang)}`;
  return `<h1>Terms of Service</h1><p class="muted">Last updated: ${UPDATED}</p>
<p>By using ${app}, provided by ${org}, you agree to these terms.</p>
<h2>1. The service</h2><p>${app} monitors Google advertising, detects and blocks fraudulent clicks, reports performance data and suggests optimizations. Features may change over time.</p>
<h2>2. Accounts</h2><p>You are responsible for keeping your password confidential and for all activity under your account, including by staff you grant access to. Registration information must be accurate.</p>
<h2>3. Google connections</h2><p>Connect only Google, Google Ads, GA4 and Search Console accounts you are authorized to manage. Automated actions (IP exclusions, negative keywords, conversion uploads) run only under rules you enable or actions you approve. You remain responsible for complying with Google's advertising policies. Our use of Google user data is described in the <a href="/privacy?lang=en">Privacy Policy</a>.</p>
<h2>4. Tracking script</h2><p>If you install our tracking script on your website, you are responsible for informing your website visitors as required by applicable data-protection law.</p>
<h2>5. Acceptable use</h2><p>You may not use the service to break the law, attack systems, harvest other people's data, or resell the service without an agreement with us. Using the service or any Google user data to create AI-generated non-consensual intimate imagery (AI NCII), deepfakes, or sexual or harassing content is strictly prohibited.</p>
<h2>6. Fees and payment</h2><p>Free trials last for the number of days shown at sign-up. After that you may renew through VNPay or MoMo at the prices shown in the app. Fees paid are non-refundable unless the failure is our fault.</p>
<h2>7. Limitation of liability</h2><p>The service is provided “as is”. Click-fraud detection relies on statistical signals and cannot be perfect. We are not liable for indirect damages, lost revenue or advertising spend; our total liability is limited to the fees you paid in the preceding 3 months.</p>
<h2>8. Termination</h2><p>You may stop using the service at any time and request deletion of your data. We may suspend accounts that violate these terms.</p>
<h2>9. Governing law</h2><p>These terms are governed by the laws of Vietnam. Disputes will first be resolved by negotiation, then by a competent court in Vietnam.</p>
<h2>10. Changes</h2><p>We may update these terms; the date at the top shows the latest version. Continued use means you accept the updated terms.</p>
<h2>11. Contact</h2>${contact(brand, lang)}`;
}

// Trả về HTML nếu đường dẫn là trang công khai, ngược lại null.
export function legalPage(pathname, lang, brand) {
  const r = { '/home': [home, 'Home', 'Trang chủ'], '/privacy': [privacy, 'Privacy Policy', 'Chính sách quyền riêng tư'], '/terms': [terms, 'Terms of Service', 'Điều khoản dịch vụ'] }[pathname];
  if (!r) return null;
  return shell({ lang, brand, path: pathname, title: lang === 'vi' ? r[2] : r[1], body: r[0](lang, brand) });
}
