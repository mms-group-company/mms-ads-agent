// Trang công khai cho Google xác minh thương hiệu (OAuth consent screen → Branding):
// /home (trang chủ ứng dụng), /privacy (chính sách quyền riêng tư), /terms (điều khoản dịch vụ).
// Không cần đăng nhập. Ngôn ngữ: ?lang=vi|en, mặc định theo trình duyệt (người duyệt của Google đọc tiếng Anh).

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const UPDATED = '2026-12-08';
export const LIMITED_USE = "The use and transfer of information received from Google APIs to any other app will adhere to the Google API Services User Data Policy, including the Limited Use requirements.";
const POLICY_URL = 'https://developers.google.com/terms/api-services-user-data-policy';

export function langOf(req, q) {
  if (q === 'vi' || q === 'en') return q;
  return /(^|,)\s*vi\b/i.test(req.headers['accept-language'] || '') ? 'vi' : 'en';
}

// Mỗi quyền Google: [quyền, việc dùng (vi), việc dùng (en)]
const SCOPES = [
  ['openid, email', 'Xác định tài khoản Google nào đã kết nối (hiện email trên trang Cài đặt).', 'Identify which Google account was connected (its email is shown on the Settings page).'],
  ['Google Ads (adwords)', 'Đọc số liệu chiến dịch (chi phí, click, chuyển đổi, từ khóa) để làm báo cáo; thêm IP click ảo vào danh sách loại trừ, thêm từ khóa phủ định, gửi chuyển đổi — chỉ khi Sếp bật quy tắc hoặc tự bấm duyệt.', 'Read campaign metrics (cost, clicks, conversions, search terms) to build reports; add fraudulent IPs to IP exclusions, add negative keywords and upload conversions — only when the user enables a rule or approves the action.'],
  ['Google Analytics (analytics.readonly)', 'Chỉ đọc số liệu GA4 (phiên, nguồn truy cập, chuyển đổi) để hiển thị trên bảng điều khiển.', 'Read-only access to GA4 metrics (sessions, traffic sources, conversions) shown on the dashboard.'],
  ['Search Console (webmasters.readonly)', 'Chỉ đọc số liệu tìm kiếm tự nhiên (truy vấn, lượt hiển thị, click) để hiển thị trên bảng điều khiển.', 'Read-only access to organic search data (queries, impressions, clicks) shown on the dashboard.'],
  ['Google Drive (drive.file)', 'Chỉ tạo và đọc file sao lưu do chính ứng dụng tạo ra trong Drive của Sếp. Ứng dụng không thấy được bất kỳ file nào khác.', "Create and read only the backup files the app itself creates in the user's Drive. The app cannot see any other file."],
];

function shell({ lang, title, brand, path, body }) {
  const app = brand.appName || 'Ads Guard', color = /^#[0-9a-f]{6}$/i.test(brand.color || '') ? brand.color : '#1f5fd1';
  const other = lang === 'vi' ? 'en' : 'vi';
  const nav = lang === 'vi' ? ['Trang chủ', 'Quyền riêng tư', 'Điều khoản', 'Đăng nhập'] : ['Home', 'Privacy Policy', 'Terms of Service', 'Sign in'];
  const logo = brand.logo ? '<img src="/brand/logo" alt="" style="height:32px;vertical-align:middle;margin-right:8px">' : '';
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} — ${esc(app)}</title>
<style>
:root{--a:${color}}*{box-sizing:border-box}body{margin:0;font:16px/1.65 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#1d2430;background:#f6f8fb}
header{background:#fff;border-bottom:1px solid #e3e8ef}.in{max-width:880px;margin:0 auto;padding:0 20px}
header .in{display:flex;align-items:center;gap:16px;flex-wrap:wrap;padding-top:12px;padding-bottom:12px}
.brand{font-weight:700;font-size:18px;color:#1d2430;text-decoration:none;margin-right:auto}
nav a{color:#4a5568;text-decoration:none;margin-left:14px;font-size:15px}nav a.on,nav a:hover{color:var(--a)}
main .in{background:#fff;border:1px solid #e3e8ef;border-radius:12px;margin:24px auto;padding:28px 32px}
h1{font-size:28px;line-height:1.25;margin:0 0 6px}h2{font-size:19px;margin:28px 0 8px}p,li{color:#2d3748}
.muted{color:#718096;font-size:14px}table{border-collapse:collapse;width:100%;font-size:15px}td,th{border:1px solid #e3e8ef;padding:8px 10px;text-align:left;vertical-align:top}th{background:#f6f8fb}
.box{background:#eef4ff;border-left:4px solid var(--a);padding:12px 16px;border-radius:6px}.btn{display:inline-block;background:var(--a);color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600;margin:6px 8px 0 0}
.btn.o{background:#fff;color:var(--a);border:1px solid var(--a)}footer{text-align:center;color:#718096;font-size:14px;padding:8px 20px 32px}footer a{color:#4a5568}
@media (max-width:640px){main .in{padding:20px 16px;border-radius:0;margin:0}nav a{margin:0 12px 0 0}h1{font-size:24px}}
</style></head><body>
<header><div class="in"><a class="brand" href="/home?lang=${lang}">${logo}${esc(app)}</a>
<nav><a href="/home?lang=${lang}"${path === '/home' ? ' class="on"' : ''}>${nav[0]}</a><a href="/privacy?lang=${lang}"${path === '/privacy' ? ' class="on"' : ''}>${nav[1]}</a><a href="/terms?lang=${lang}"${path === '/terms' ? ' class="on"' : ''}>${nav[2]}</a><a href="/login">${nav[3]}</a><a href="${path}?lang=${other}">${other === 'vi' ? 'Tiếng Việt' : 'English'}</a></nav></div></header>
<main><div class="in">${body}</div></main>
<footer>© ${new Date().getFullYear()} ${esc(brand.name || app)}${brand.address ? ' · ' + esc(brand.address) : ''}${brand.email ? ' · <a href="mailto:' + esc(brand.email) + '">' + esc(brand.email) + '</a>' : ''}<br>
<a href="/privacy?lang=${lang}">${nav[1]}</a> · <a href="/terms?lang=${lang}">${nav[2]}</a></footer>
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

function home(lang, brand) {
  const app = esc(brand.appName || 'Ads Guard'), org = esc(brand.name || brand.appName || 'Ads Guard');
  if (lang === 'vi') return `<h1>${app}</h1>
<p class="muted">Phần mềm theo dõi Google Ads, chống click ảo và đo khách hàng thật — do ${org} phát triển và vận hành.</p>
<p>${app} giúp doanh nghiệp và agency quảng cáo:</p>
<ul><li><b>Chống click ảo:</b> phát hiện lượt click bất thường từ quảng cáo và tự thêm IP vào danh sách loại trừ của Google Ads.</li>
<li><b>Báo cáo hợp nhất:</b> gom số liệu Google Ads, Google Analytics 4 và Search Console vào một bảng điều khiển.</li>
<li><b>Đo chuyển đổi thật:</b> ghi nhận form, cuộc gọi, Zalo từ website và gửi chuyển đổi về Google Ads.</li>
<li><b>Gợi ý tối ưu:</b> chỉ ra từ khóa tốn tiền không ra khách, giải thích vì sao CPA tăng.</li>
<li><b>Sao lưu:</b> sao lưu dữ liệu vào Google Drive của chính Sếp.</li></ul>
<h2>Ứng dụng dùng dữ liệu Google thế nào?</h2>
<p>Khi Sếp bấm “Kết nối Google”, ứng dụng xin các quyền dưới đây và chỉ dùng chúng cho đúng tính năng tương ứng. Chi tiết ở <a href="/privacy?lang=vi">Chính sách quyền riêng tư</a>.</p>
${scopeTable(lang)}
<p><a class="btn" href="/login">Đăng nhập</a><a class="btn o" href="/signup">Dùng thử miễn phí</a></p>
<h2>Liên hệ</h2>${contact(brand, lang)}`;
  return `<h1>${app}</h1>
<p class="muted">Google Ads monitoring, click-fraud protection and real-lead tracking — built and operated by ${org}.</p>
<p>${app} is a web application that helps businesses and advertising agencies:</p>
<ul><li><b>Block click fraud:</b> detect abnormal ad clicks and automatically add the offending IP addresses to the Google Ads IP exclusion list.</li>
<li><b>Unified reporting:</b> bring Google Ads, Google Analytics 4 and Search Console data into one dashboard.</li>
<li><b>Measure real conversions:</b> record form submissions, calls and chat clicks on the website and upload them as Google Ads conversions.</li>
<li><b>Optimization insights:</b> find search terms that spend without converting and explain why cost per acquisition changed.</li>
<li><b>Backups:</b> back up the account's data to the user's own Google Drive.</li></ul>
<h2>How does the app use Google data?</h2>
<p>When a user clicks “Connect Google”, the app requests the permissions below and uses each one only for the feature listed. See the <a href="/privacy?lang=en">Privacy Policy</a> for details.</p>
${scopeTable(lang)}
<p><a class="btn" href="/login">Sign in</a><a class="btn o" href="/signup">Free trial</a></p>
<h2>Contact</h2>${contact(brand, lang)}`;
}

function scopeTable(lang) {
  const h = lang === 'vi' ? ['Quyền Google', 'Dùng để'] : ['Google permission', 'Used for'];
  return `<table><tr><th>${h[0]}</th><th>${h[1]}</th></tr>${SCOPES.map(([s, vi, en]) => `<tr><td>${s}</td><td>${lang === 'vi' ? vi : en}</td></tr>`).join('')}</table>`;
}

function privacy(lang, brand) {
  const app = esc(brand.appName || 'Ads Guard'), org = esc(brand.name || brand.appName || 'Ads Guard');
  if (lang === 'vi') return `<h1>Chính sách quyền riêng tư</h1><p class="muted">Cập nhật: ${UPDATED}</p>
<p>Chính sách này giải thích ${app} (do ${org} vận hành, “chúng tôi”) thu thập, sử dụng, lưu trữ, chia sẻ và bảo vệ dữ liệu thế nào, kể cả dữ liệu nhận từ Google API.</p>
<h2>1. Dữ liệu chúng tôi thu thập</h2>
<ul><li><b>Thông tin tài khoản:</b> tên, số điện thoại, email, mật khẩu (chỉ lưu dạng băm, không ai đọc được).</li>
<li><b>Dữ liệu Google (khi Sếp kết nối):</b> theo đúng các quyền trong bảng ở mục 2.</li>
<li><b>Dữ liệu truy cập website của khách hàng:</b> nếu Sếp gắn mã theo dõi lên website, chúng tôi ghi nhận địa chỉ IP, trình duyệt, trang đã xem, mã click quảng cáo (gclid…) và sự kiện gửi form — thay mặt và theo chỉ dẫn của Sếp. Chúng tôi không ghi lại nội dung form khi người xem chưa bấm gửi.</li>
<li><b>Thanh toán:</b> do VNPay/MoMo xử lý. Chúng tôi chỉ lưu mã đơn, số tiền, trạng thái; không lưu số thẻ.</li>
<li><b>Cookie:</b> chỉ dùng cookie đăng nhập để giữ phiên làm việc; không dùng cookie quảng cáo.</li></ul>
<h2>2. Cách chúng tôi dùng dữ liệu Google</h2>
${scopeTable(lang)}
<p>Dữ liệu Google chỉ được dùng để cung cấp và cải thiện các tính năng mà Sếp thấy trong ứng dụng. Chúng tôi <b>không</b>: bán dữ liệu; dùng hay chuyển dữ liệu cho quảng cáo, chấm điểm tín dụng hoặc môi giới dữ liệu; dùng dữ liệu Google để huấn luyện mô hình AI/học máy tổng quát. Nhân viên không đọc dữ liệu Google của Sếp, trừ khi Sếp đồng ý (ví dụ khi nhờ hỗ trợ), khi cần cho bảo mật hoặc theo yêu cầu pháp luật.</p>
<div class="box"><p style="margin:0">${app} tuân thủ <a href="${POLICY_URL}" rel="noopener">Chính sách dữ liệu người dùng của Google API Services</a>, bao gồm các yêu cầu Sử dụng giới hạn (Limited Use).</p><p style="margin:8px 0 0" lang="en">${LIMITED_USE}</p></div>
<h2>3. Chia sẻ dữ liệu</h2>
<p>Chúng tôi không bán hay cho thuê dữ liệu. Dữ liệu chỉ đi qua các nhà cung cấp cần thiết để chạy dịch vụ: máy chủ lưu trữ (Railway), mạng phân phối và bảo mật (Cloudflare), cổng thanh toán (VNPay, MoMo). Khi Sếp bật tính năng gợi ý AI, chỉ số liệu quảng cáo tổng hợp (chi phí, click, chuyển đổi, từ khóa) được gửi tới nhà cung cấp AI để tạo gợi ý — không gửi thông tin cá nhân của khách hàng cuối, và nhà cung cấp không được dùng dữ liệu này để huấn luyện mô hình. Email và tin nhắn Telegram chỉ gửi tới địa chỉ do Sếp cài. Ngoài ra chỉ chia sẻ khi pháp luật yêu cầu.</p>
<h2>4. Lưu trữ và bảo mật</h2>
<p>Mọi kết nối dùng HTTPS. Mã truy cập Google lưu trên máy chủ, không bao giờ hiện ra trình duyệt. Có xác minh 2 bước, phân quyền theo vai trò nhân viên và nhật ký thao tác. File sao lưu không chứa mật khẩu hay mã bí mật.</p>
<h2>5. Thời gian lưu và xóa dữ liệu</h2>
<p>Dữ liệu được giữ khi tài khoản còn hoạt động. Sếp có thể ngắt quyền truy cập Google bất cứ lúc nào tại <a href="https://myaccount.google.com/permissions" rel="noopener">myaccount.google.com/permissions</a>; sau đó ứng dụng không đọc thêm được dữ liệu Google. Để xóa tài khoản và toàn bộ dữ liệu (kể cả dữ liệu Google đã lưu), hãy gửi yêu cầu tới email liên hệ bên dưới — chúng tôi xóa trong vòng 30 ngày. File sao lưu trong Google Drive thuộc quyền của Sếp và Sếp có thể tự xóa.</p>
<h2>6. Quyền của Sếp</h2>
<p>Sếp có quyền xem, sửa, tải về hoặc yêu cầu xóa dữ liệu của mình, và rút lại sự đồng ý bất cứ lúc nào, theo Nghị định 13/2023/NĐ-CP về bảo vệ dữ liệu cá nhân.</p>
<h2>7. Trẻ em</h2><p>Dịch vụ dành cho doanh nghiệp, không dành cho người dưới 18 tuổi.</p>
<h2>8. Thay đổi chính sách</h2><p>Khi có thay đổi quan trọng, chúng tôi cập nhật ngày ở đầu trang và thông báo trong ứng dụng.</p>
<h2>9. Liên hệ</h2>${contact(brand, lang)}`;
  return `<h1>Privacy Policy</h1><p class="muted">Last updated: ${UPDATED}</p>
<p>This policy explains how ${app}, operated by ${org} (“we”), collects, uses, stores, shares and protects data, including data received from Google APIs.</p>
<h2>1. Data we collect</h2>
<ul><li><b>Account information:</b> name, phone number, email address and password (stored only as a one-way hash).</li>
<li><b>Google user data (when you connect a Google account):</b> exactly as listed in the table in section 2.</li>
<li><b>Website visit data:</b> if you install our tracking script on your website, we record IP address, browser, pages viewed, ad click identifiers (such as gclid) and form-submission events, on your behalf and under your instructions. We do not record form contents that were not submitted.</li>
<li><b>Payments:</b> processed by VNPay or MoMo. We store only the order ID, amount and status — never card numbers.</li>
<li><b>Cookies:</b> we use a sign-in session cookie only. We do not use advertising cookies.</li></ul>
<h2>2. How we use Google user data</h2>
${scopeTable(lang)}
<p>Google user data is used only to provide and improve the user-facing features shown in the app. We do <b>not</b>: sell it; use or transfer it for advertising, credit-worthiness or data-broker purposes; or use it to develop, improve or train generalized AI or machine-learning models. Our staff do not read your Google user data unless you give explicit consent (for example, for a support request), it is necessary for security purposes, or it is required by law.</p>
<div class="box"><p style="margin:0">${LIMITED_USE} See the <a href="${POLICY_URL}" rel="noopener">Google API Services User Data Policy</a>.</p></div>
<h2>3. Sharing</h2>
<p>We do not sell or rent data. Data passes only through the service providers needed to run the service: hosting (Railway), network delivery and security (Cloudflare), and payment gateways (VNPay, MoMo). If you turn on AI recommendations, only aggregated advertising metrics (cost, clicks, conversions, search terms) are sent to our AI provider to generate suggestions — no personal data of your end customers — and the provider may not use this data to train its models. Email and Telegram notifications are sent only to the addresses you configure. We otherwise disclose data only when required by law.</p>
<h2>4. Storage and security</h2>
<p>All connections use HTTPS. Google access tokens are stored on our server and are never exposed to the browser. We support two-step verification, role-based staff permissions and an activity log. Backup files never contain passwords or secret keys.</p>
<h2>5. Retention and deletion</h2>
<p>We keep data while your account is active. You can revoke the app's access to your Google account at any time at <a href="https://myaccount.google.com/permissions" rel="noopener">myaccount.google.com/permissions</a>; after that the app can no longer read your Google data. To delete your account and all associated data (including stored Google data), email us at the contact address below and we will delete it within 30 days. Backup files in your Google Drive belong to you and you can delete them yourself.</p>
<h2>6. Your rights</h2>
<p>You may access, correct, export or request deletion of your data and withdraw consent at any time, in accordance with Vietnam's Decree 13/2023/ND-CP on personal data protection.</p>
<h2>7. Children</h2><p>The service is intended for businesses and is not directed to anyone under 18.</p>
<h2>8. Changes</h2><p>If we make material changes, we will update the date at the top of this page and notify you in the app.</p>
<h2>9. Contact</h2>${contact(brand, lang)}`;
}

function terms(lang, brand) {
  const app = esc(brand.appName || 'Ads Guard'), org = esc(brand.name || brand.appName || 'Ads Guard');
  if (lang === 'vi') return `<h1>Điều khoản dịch vụ</h1><p class="muted">Cập nhật: ${UPDATED}</p>
<p>Khi dùng ${app} (do ${org} cung cấp), Sếp đồng ý với các điều khoản sau.</p>
<h2>1. Dịch vụ</h2><p>${app} theo dõi quảng cáo Google, phát hiện và chặn click ảo, báo cáo số liệu và gợi ý tối ưu. Tính năng có thể thay đổi theo thời gian.</p>
<h2>2. Tài khoản</h2><p>Sếp chịu trách nhiệm giữ bí mật mật khẩu và mọi hoạt động dưới tài khoản của mình, kể cả của nhân viên được Sếp cấp quyền. Thông tin đăng ký phải chính xác.</p>
<h2>3. Kết nối Google</h2><p>Sếp chỉ kết nối tài khoản Google, Google Ads, GA4, Search Console mà Sếp có quyền quản lý. Các thao tác tự động (chặn IP, thêm từ khóa phủ định, gửi chuyển đổi) chỉ chạy theo quy tắc Sếp bật hoặc khi Sếp duyệt. Sếp vẫn phải tuân thủ chính sách quảng cáo của Google. Việc dùng dữ liệu Google tuân theo <a href="/privacy?lang=vi">Chính sách quyền riêng tư</a>.</p>
<h2>4. Mã theo dõi trên website</h2><p>Nếu gắn mã theo dõi lên website, Sếp có trách nhiệm thông báo cho người xem website theo quy định pháp luật về dữ liệu cá nhân.</p>
<h2>5. Sử dụng được phép</h2><p>Không dùng dịch vụ để vi phạm pháp luật, tấn công hệ thống, dò quét dữ liệu của người khác, hay bán lại dịch vụ khi chưa có thỏa thuận.</p>
<h2>6. Phí và thanh toán</h2><p>Gói dùng thử miễn phí theo số ngày hiển thị khi đăng ký. Hết hạn, Sếp gia hạn qua VNPay hoặc MoMo theo bảng giá trong ứng dụng. Phí đã thanh toán không hoàn lại, trừ khi lỗi do chúng tôi.</p>
<h2>7. Giới hạn trách nhiệm</h2><p>Dịch vụ được cung cấp “như hiện có”. Việc phát hiện click ảo dựa trên dấu hiệu thống kê nên không thể đúng tuyệt đối. Chúng tôi không chịu trách nhiệm cho thiệt hại gián tiếp, mất doanh thu hay chi phí quảng cáo; tổng trách nhiệm không vượt quá số phí Sếp đã trả trong 3 tháng gần nhất.</p>
<h2>8. Chấm dứt</h2><p>Sếp có thể ngừng dùng bất cứ lúc nào và yêu cầu xóa dữ liệu. Chúng tôi có thể tạm ngưng tài khoản vi phạm điều khoản.</p>
<h2>9. Luật áp dụng</h2><p>Điều khoản theo pháp luật Việt Nam. Tranh chấp ưu tiên thương lượng, sau đó giải quyết tại tòa án có thẩm quyền tại Việt Nam.</p>
<h2>10. Thay đổi</h2><p>Chúng tôi có thể cập nhật điều khoản; ngày cập nhật ghi ở đầu trang. Tiếp tục dùng nghĩa là Sếp đồng ý bản mới.</p>
<h2>11. Liên hệ</h2>${contact(brand, lang)}`;
  return `<h1>Terms of Service</h1><p class="muted">Last updated: ${UPDATED}</p>
<p>By using ${app}, provided by ${org}, you agree to these terms.</p>
<h2>1. The service</h2><p>${app} monitors Google advertising, detects and blocks fraudulent clicks, reports performance data and suggests optimizations. Features may change over time.</p>
<h2>2. Accounts</h2><p>You are responsible for keeping your password confidential and for all activity under your account, including by staff you grant access to. Registration information must be accurate.</p>
<h2>3. Google connections</h2><p>Connect only Google, Google Ads, GA4 and Search Console accounts you are authorized to manage. Automated actions (IP exclusions, negative keywords, conversion uploads) run only under rules you enable or actions you approve. You remain responsible for complying with Google's advertising policies. Our use of Google user data is described in the <a href="/privacy?lang=en">Privacy Policy</a>.</p>
<h2>4. Tracking script</h2><p>If you install our tracking script on your website, you are responsible for informing your website visitors as required by applicable data-protection law.</p>
<h2>5. Acceptable use</h2><p>You may not use the service to break the law, attack systems, harvest other people's data, or resell the service without an agreement with us.</p>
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
