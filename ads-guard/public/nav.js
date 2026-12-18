/* Ads Guard — khung app dùng chung: menu trái (máy tính), thanh 5 nút dưới đáy (điện thoại),
   chọn khách hàng, tài khoản, ẩn nút không có quyền, thu gọn số tiền dài. Không cần thư viện ngoài. */
(function () {
  'use strict';
  var AG = window.AG || {}, B = window.BASE || '', doc = document;
  // Bản nhớ menu trong phiên (/api/me) — vẽ menu ngay khi mở trang, không chờ máy chủ (tránh hiện giao diện cũ rồi nhảy)
  var ME_KEY = 'agMe:';
  function clearMe() { try { Object.keys(sessionStorage).forEach(function (k) { if (k.indexOf(ME_KEY) === 0) sessionStorage.removeItem(k); }); } catch (x) { /* chế độ riêng tư */ } }
  if (/\/login$/.test(location.pathname)) { clearMe(); return; }

  // ---------- Icon nét mảnh (24×24) ----------
  var P = {
    home: 'M3 10.5 12 3l9 7.5M5 9.5V20h5v-6h4v6h5V9.5',
    chat: 'M4 5h16v11H9l-5 4zM8 9.5h8M8 12.5h5',
    ads: 'M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1zM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13',
    users: 'M16 20v-1.5A3.5 3.5 0 0 0 12.5 15h-5A3.5 3.5 0 0 0 4 18.5V20M10 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM20 20v-1.5a3.5 3.5 0 0 0-2.5-3.35M15.5 4.6a3.5 3.5 0 0 1 0 6.8',
    chart: 'M4 20h16M7 16v-5M12 16V6M17 16v-8',
    more: 'M5 12h.01M12 12h.01M19 12h.01',
    target: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 12h.01',
    rocket: 'M5 15c-1.5 1.5-2 5-2 5s3.5-.5 5-2M9 15l-3-3c1-3 3.5-7 9-8 1.5 0 3 0 4 1 1 1 1 2.5 1 4-1 5.5-5 8-8 9zM15 9.5a1 1 0 1 0 0-.01',
    shield: 'M12 3 5 6v5c0 4.5 3 8.2 7 10 4-1.8 7-5.5 7-10V6l-7-3zM9 12l2 2 4-4',
    lead: 'M4 5h16v11H8l-4 4V5zM8 9h8M8 12h5',
    wand: 'M15 4V2M15 16v-2M8 9h2M20 9h2M17.8 11.8 19 13M17.8 6.2 19 5M3 21l9-9M12.2 6.2 11 5',
    list: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01',
    funnel: 'M3 5h18l-7 8v6l-4 2v-8L3 5z',
    gauge: 'M4 19a9 9 0 1 1 16 0M12 14l4-5M12 15a1 1 0 1 0 0-2 1 1 0 0 0 0 2z',
    bulb: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z',
    wallet: 'M4 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a1 1 0 0 1-1-1V7zM4 7l11-3v3M16 13.5h.01',
    plug: 'M9 3v5M15 3v5M7 8h10v3a5 5 0 0 1-10 0V8zM12 16v5',
    gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
    building: 'M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16M16 9h2a2 2 0 0 1 2 2v10M3 21h18M8 7h4M8 11h4M8 15h4',
    briefcase: 'M3 8h18v11H3V8zM8 8V6a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 13h18',
    tree: 'M12 3v6M6 9h12M6 9v4M18 9v4M12 9v4M4 13h4v4H4zM10 13h4v4h-4zM16 13h4v4h-4z',
    check: 'M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9',
    pulse: 'M3 12h4l3-8 4 16 3-8h4',
    search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
    cash: 'M3 6h18v12H3zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 9v.01M18 15v.01',
    store: 'M4 9l1.5-5h13L20 9M4 9h16v2a2.5 2.5 0 0 1-5 0 2.5 2.5 0 0 1-5 0 2.5 2.5 0 0 1-5 0V9zM5 13v8h14v-8M10 21v-5h4v5',
    team: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
    out: 'M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10',
    menu: 'M4 6h16M4 12h16M4 18h16',
    swap: 'M7 7h13l-3-3M17 17H4l3 3',
    trend: 'M3 17l6-6 4 4 8-8M15 7h6v6'
  };
  function ico(n) { return '<svg class="ag-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="' + (P[n] || P.more) + '"/></svg>'; }
  function e(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  // ---------- Sơ đồ trang ----------
  // Menu trái chỉ hiện 1 mục / nhóm; các trang cùng nhóm hiện thành thanh tab ở đầu trang (.ag-sub).
  // m: hiện ở thanh dưới đáy trên điện thoại.
  var GROUPS = [
    // Menu 9 mục: Tổng quan · Việc cần làm · Khách liên hệ · Quảng cáo · Audit Website · SEO · Chống click ảo · Lợi nhuận & mục tiêu · Thiết lập
    { k: 'home', t: 'Tổng quan', i: 'home', m: 1, items: [['/', 'Tổng quan', 'home']] },
    // Việc cần làm: trang trung tâm cho MỌI việc (quảng cáo, đo lường, khách chờ gọi…) → mục riêng, không nằm dưới Quảng cáo
    { k: 'todo', t: 'Việc cần làm', i: 'check', m: 1, badge: 'urgent', items: [['/coach', 'Việc cần làm', 'check']] },
    { k: 'lead', t: 'Khách liên hệ', mt: 'Liên hệ', i: 'lead', m: 1, badge: 'leads', items: [['/leads', 'Khách liên hệ', 'lead'], ['/zalo', 'Zalo sale', 'chat'], ['/conversions', 'Danh sách chuyển đổi', 'list']] },
    { k: 'ads', t: 'Quảng cáo', i: 'target', items: [['/kpi', 'Chỉ số chính', 'gauge'], ['/analytics', 'Số liệu chi tiết', 'chart'], ['/optimize', 'Tối ưu tự động', 'target'], ['/campaigns', 'Chiến dịch', 'list'], ['/adsplus', 'Ads nâng cao', 'rocket'], ['/setup', 'Dựng chiến dịch mới', 'wand']] },
    // Audit Website và SEO là 2 mục chính riêng; trang tối ưu chuyển đổi website (/convert) đi cùng Audit Website
    { k: 'web', t: 'Audit Website', i: 'check', items: [['/web-audit', 'Audit Website', 'check'], ['/convert', 'Website', 'funnel']] },
    { k: 'seo', t: 'SEO', i: 'trend', items: [['/seo', 'SEO', 'trend']] },
    { k: 'prot', t: 'Chống click ảo', mt: 'Click ảo', i: 'shield', m: 1, items: [['/protect', 'Chống click ảo', 'shield']] },
    { k: 'biz', t: 'Lợi nhuận & mục tiêu', i: 'wallet', items: [['/business', 'Lợi nhuận & mục tiêu', 'wallet']] },
    { k: 'setup', t: 'Thiết lập', i: 'gear', items: [['/start', 'Kết nối', 'plug'], ['/measure', 'Đo lường chuyển đổi', 'check'], ['/settings', 'Cài đặt', 'gear'], ['/connect', 'Tích hợp nâng cao', 'swap']] }
  ];
  // Trang cũ không còn trong menu nhưng vẫn mở được (tự chuyển tới chỗ mới) → vẫn tô đúng nhóm
  var MOVED = { '/growth': 'ads' };
  var AGROUPS = [
    { k: 'ag-cli', t: 'Tất cả khách hàng', i: 'building', items: [['/clients', 'Danh sách khách hàng', 'building'], ['/mcc', 'Tài khoản MCC', 'tree'], ['/audits', 'Audit khách mới', 'search']] },
    { k: 'ag-task', t: 'Việc của nhóm', i: 'check', badge: 'tasks', items: [['/tasks', 'Việc của nhóm', 'check']] },
    { k: 'ag-exec', t: 'Điều hành', i: 'briefcase', items: [['/chairman', 'Phòng điều hành', 'gauge'], ['/assets', 'Tài sản số', 'shield'], ['/exec', 'Bảng điều hành agency', 'briefcase'], ['/status', 'Kiểm tra kết nối', 'pulse'], ['/ads-quota', 'Hạn mức Google Ads API', 'gauge'], ['/billing', 'Phí dịch vụ', 'cash'], ['/saas', 'Bán phần mềm', 'store'], ['/platform', 'Mọi dự án (toàn hệ thống)', 'pulse']] }
  ];
  // Mỗi trang 1 câu "để làm gì" — hiện dưới tiêu đề cho người mới, giúp phân biệt các trang gần giống nhau.
  var DESC = {
    '/': 'Xem nhanh hôm nay: tiền đã tiêu, khách mới, việc cần duyệt (IP click ảo, từ khóa lãng phí).',
    '/leads': 'Người đã gọi / nhắn / gửi form: danh sách để gọi lại và đánh dấu chốt / rác, sale gọi đúng hạn, từ khóa nào ra khách thật.',
    '/zalo': 'Chia khách Zalo cho từng sale, báo cáo Zalo, cài Zalo OA (tin ZNS xác nhận cho khách, báo lead cho sale).',
    '/kpi': 'Các chỉ số quan trọng so với kỳ trước và mục tiêu, lý do vì sao tăng / giảm, phễu từ quảng cáo đến chốt đơn. Bắt đầu từ đây khi xem báo cáo.',
    '/analytics': 'Bảng số chi tiết để tra cứu: theo ngày, chiến dịch (đến doanh thu, ROAS), từ khóa, thiết bị, giờ, trang đích, khu vực; đa kênh. Tải Excel được.',
    '/conversions': 'Từng lượt chuyển đổi (form, gọi, Zalo) — nguồn nào, từ khóa nào, đã gửi về Google Ads chưa.',
    '/business': 'Góc chủ doanh nghiệp: mục tiêu tháng và mục tiêu từng chỉ số (cảnh báo Telegram), lợi nhuận thật sau quảng cáo, mùa vụ, kế hoạch 90 ngày.',
    '/coach': 'Bắt đầu từ đây: điểm sức khỏe tài khoản và MỘT danh sách mọi việc nên làm — cảnh báo, việc được giao, kiểm tra định kỳ, cơ hội, gợi ý từ số liệu.',
    '/optimize': 'Hệ thống tự canh tài khoản: quy tắc tự động, ngân sách (giữ tháng, dự báo, chia lại giữa chiến dịch), quảng cáo bị từ chối, biến động bất thường, đối thủ.',
    '/adsplus': 'Công cụ chuyên sâu cho người đã quen Google Ads: điểm chất lượng, phủ định chung, gợi ý từ khóa, thử nghiệm.',
    '/web-audit': 'Một điểm sức khỏe website 0–100 từ 5 phần: đo lường, tốc độ trên điện thoại, trang đích, SEO kỹ thuật, tin cậy & pháp lý — và việc nên sửa trước.',
    '/convert': 'Biến click thành khách trên website: trang đích, website rơi khách ở đâu, phễu & form, nút gọi/Zalo, bản đồ click, A/B, cuộc gọi, nhập doanh thu.',
    '/campaigns': 'Bật / tạm dừng chiến dịch, đổi ngân sách và giá thầu ngay tại đây.',
    '/setup': 'Làm theo từng bước khi tạo chiến dịch mới: tính ngân sách, kiểm tra đo lường, từ khóa, tiện ích, lịch 30 ngày đầu.',
    '/seo': 'SEO mang về bao nhiêu tiền; thứ hạng từ khóa, trang tranh nhau, trang mất lượt truy cập; viết lại title, link nội bộ, kế hoạch nội dung; index & cảnh báo; đối thủ, AI Overview, backlink; Google Maps.',
    '/protect': 'Mọi cài đặt chống click ảo ở một nơi: ngưỡng chặn, IP không bao giờ chặn, điểm từng dấu hiệu, chặn IP trên Google Ads và số tiền đã tiết kiệm.',
    '/start': 'Kết nối từng bước để có số liệu thật: Google, mã theo dõi website, Google Ads, GA4 & Search Console, Telegram, chạy thử.',
    '/connect': 'Cho người đã kết nối xong: cách gắn mã nhanh (WordPress, Google Tag Manager), khoá dữ liệu, hỏi số liệu bằng trợ lý AI, xuất sang Google Sheets / Looker Studio.',
    '/measure': 'Một chỗ duy nhất để chắc chắn đo chuyển đổi đúng: kiểm tra cài đặt & chạy thử, số Google Ads có khớp khách thật không, Google có nhận đủ không.',
    '/settings': 'Tuỳ chỉnh sau khi đã kết nối: giám sát website, dữ liệu cá nhân, tài khoản, sao lưu.',
    '/clients': 'Tất cả khách hàng agency đang quản lý — thêm khách mới, mở nhanh từng khách.',
    '/chairman': 'Màn hình lãnh đạo: tổng chi marketing, doanh thu, kế hoạch tháng và rủi ro theo từng đơn vị — việc cần quyết ở đầu trang.',
    '/assets': 'Kiểm kê tài sản số: tài khoản quảng cáo, Fanpage, GA4, tên miền có đứng tên tập đoàn không, ai đang có quyền quản trị, người đã nghỉ còn quyền không.',
    '/exec': 'Bảng của quản lý agency: khách nào sắp bỏ, lãi lỗ từng khách, hiệu suất nhân viên.',
    '/status': 'Kiểm tra từng khách đã kết nối đủ chưa: mã theo dõi, Google Ads, Telegram, email báo cáo.',
    '/ads-quota': 'Đã dùng bao nhiêu hạn mức Google Ads API trong 24 giờ, nhóm việc / tài khoản nào tốn nhất, khi nào tự chạy lại.',
    '/platform': 'Dành cho superadmin: mọi dự án trên toàn hệ thống, kể cả khách thuê phần mềm.'
  };
  // Tên cũ của trang — vẫn tìm được bằng Ctrl K
  var OLDNAME = { '/seo': 'seo 200 yếu tố chấm điểm onpage kỹ thuật backlink title meta h1 sitemap robots quảng cáo × seo search console tự nhiên hạ thầu đối thủ google maps business profile kế hoạch nội dung index', '/kpi': 'chỉ số digital marketing phễu', '/analytics': 'phân tích chỉ số', '/business': 'kinh doanh', '/optimize': 'dồn tiền vào đâu chia ngân sách', '/coach': 'trợ lý tuần việc tuần này cơ hội tuần này gợi ý nhanh nên sửa gì trước', '/convert': 'tối ưu chuyển đổi website cơ hội tăng trưởng khách có đọc trang hành trình', '/leads': 'gọi khách sale sla chất lượng lead cơ hội tăng trưởng từ khóa ra khách thật', '/campaigns': 'quản lý chiến dịch', '/measure': 'đo lường tracking kiểm tra chuyển đổi', '/web-audit': 'audit website kiểm tra website sức khỏe website điểm website tốc độ pagespeed ssl pháp lý nghị định 13', '/setup': 'dựng chiến dịch chuẩn chuyên gia', '/exec': 'điều hành', '/status': 'kiểm tra hệ thống', '/ads-quota': 'hạn mức quota google ads api operation 15000 basic explorer', '/platform': 'tổng quan hệ thống superadmin', '/start': 'cài đặt google ads mã theo dõi telegram ga4 search console bắt đầu', '/connect': 'kết nối wordpress gtm mcp sheets looker' };
  // Chế độ Cơ bản: ẩn các trang chuyên sâu cho người mới (đổi ở cuối menu trái)
  var EXPERT_ONLY = { '/adsplus': 1, '/analytics': 1, '/connect': 1, '/mcc': 1, '/saas': 1, '/platform': 1 };
  // Phần trùng chủ đề giữa các trang → gắn dòng "Cùng chủ đề" ở đầu tab để người mới biết nên xem ở đâu.
  var RELATED = {
    '/convert#tab-trang-dich': [['/web-audit', 'Điểm tổng thể website (dùng chung kết quả chấm trang đích)'], ['/analytics#trang-dich', 'Bảng tra cứu theo trang đích']],
    '/kpi#tab-pheu': [['/convert#pheu', 'Phễu trên website & form']],
    '/convert#tab-pheu': [['/kpi#pheu', 'Phễu từ quảng cáo đến chốt đơn']],
    '/measure#tab-doi-chieu': [['/conversions', 'Danh sách từng chuyển đổi']],
    '/optimize#tab-ngan-sach': [['/setup#budget', 'Tính ngân sách cho chiến dịch mới'], ['/business#loi-nhuan', 'Quảng cáo có sinh lãi không']],
    '/setup#t-budget': [['/optimize#ngan-sach', 'Ngân sách tháng đang chạy']],
    '/optimize#tab-ai': [['/coach', 'Việc cần làm (xem ngay trên web)']],
    '/convert#tab-phan-tich': [['/coach', 'Từng việc nên sửa trên website']],
    '/leads#pg-goi-khach': [['/zalo', 'Chia khách Zalo cho sale']]
  };
  var WS_PATHS = {}; GROUPS.forEach(function (g) { g.items.forEach(function (it) { WS_PATHS[it[0]] = g.k; }); });
  var ROOT_PATHS = { '/team': 'team' }; AGROUPS.forEach(function (g) { g.items.forEach(function (it) { ROOT_PATHS[it[0]] = g.k; }); });

  // Đường dẫn hiện tại (bỏ tiền tố /c/<tên>)
  var cur = location.pathname;
  if (B && cur.indexOf(B) === 0) cur = cur.slice(B.length) || '/';
  if (cur === '/dashboard') cur = '/';
  var curGroup = (B || !AG.agency ? WS_PATHS[cur] || MOVED[cur] : '') || ROOT_PATHS[cur] || WS_PATHS[cur] || '';

  // Trang agency (không có BASE): menu trái trỏ về khách hàng mở gần nhất
  var wsBase = B;
  try {
    if (B) localStorage.setItem('agLastWs', B);
    // Trang của dự án gốc (không có tiền tố /c/…) cũng là "khách đang xem" → nhớ lại, nếu không trang agency sẽ hiện khách mở trước đó
    else if (!AG.agency && (WS_PATHS[cur] || MOVED[cur])) localStorage.setItem('agLastWs', '');
    else if (AG.agency) wsBase = localStorage.getItem('agLastWs') || '';
  } catch (x) { /* chế độ riêng tư */ }
  if (!/^(\/c\/[a-z0-9-]+)?$/.test(wsBase)) wsBase = '';
  function wsHref(p) { return wsBase + p; }

  var EMOJI = /^[\s←-⇿⌀-➿⬀-⯿️‍]*(?:(?:\p{Extended_Pictographic}|\p{Regional_Indicator})[️‍⃣\s]*)+/u;
  function stripEmoji(el) {
    if (!el) return;
    for (var n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3) { if (!n.nodeValue.trim()) continue; n.nodeValue = n.nodeValue.replace(EMOJI, ''); return; }
      if (n.nodeType === 1) return;
    }
  }

  var drawStart = function () {};
  function render(me, redraw) {
    if (!me || me.role === 'client') return; // cổng khách hàng: giữ giao diện riêng
    // Tài khoản không có quyền sửa gì (Chỉ xem): ẩn nút thay đổi trên mọi trang làm việc (trang Tài khoản vẫn đổi được mật khẩu)
    var EDIT_PERMS = ['ads.edit', 'leads.edit', 'convert.edit', 'settings', 'clients.manage', 'tasks.manage', 'system'];
    if (me.perms && !EDIT_PERMS.some(function (p) { return me.perms.indexOf(p) >= 0; }) && !/\/team$/.test(location.pathname) && window.UI && UI.readOnly) UI.readOnly();
    var pages = me.pages || {};
    var allowed = (me.clients || []).map(function (c) { return c.prefix; });
    if (!B && allowed.length && allowed.indexOf(wsBase) < 0) wsBase = allowed[0]; // khách hàng được giao đầu tiên
    var ok = function (p) { return !Object.prototype.hasOwnProperty.call(pages, p) || pages[p]; };
    var mode = ''; try { mode = localStorage.getItem('agMode') || ''; } catch (x) { /* chế độ riêng tư */ }
    if (mode !== 'basic' && mode !== 'expert') mode = me.role === 'viewer' || me.role === 'subscriber' ? 'basic' : 'expert';
    var inMode = function (p) { return mode === 'expert' || !EXPERT_ONLY[p] || p === cur; };
    var initials = (me.name || '?').trim().split(/\s+/).slice(-1)[0].charAt(0).toUpperCase();

    // --- Ẩn nút chuyển trang cũ ở đầu trang (menu mới đã có) ---
    var header = doc.querySelector('body > header') || doc.querySelector('header');
    var badgeSrc = doc.getElementById('freshBadge');
    if (header) {
      header.querySelectorAll('a[href]').forEach(function (a) {
        var h = a.getAttribute('href') || '';
        if (/[#?]/.test(h)) return; // liên kết sâu (vd. /convert#phan-tich) giữ lại
        if (B && h.indexOf(B + '/') === 0) h = h.slice(B.length) || '/';
        if (h === '/dashboard') h = '/';
        if (!(WS_PATHS[h] || ROOT_PATHS[h])) return;
        // Giữ lại ô số đếm (vd. #freshBadge) trong nút cũ: trang vẫn ghi số vào đó, menu mới đọc lại để hiện huy hiệu
        a.querySelectorAll('[id]').forEach(function (x) { x.hidden = true; doc.body.appendChild(x); });
        a.remove();
      });
      header.querySelectorAll('#logout, #back').forEach(function (x) { x.remove(); });
      stripEmoji(header.querySelector('h1'));
    }
    doc.querySelectorAll('.tabs > button, .tabs > a').forEach(stripEmoji);

    // --- Menu trái ---
    var link = function (href, label, icon, active, badgeId) {
      return '<a class="ag-link" href="' + e(href) + '"' + (active ? ' aria-current="page"' : '') + '>' + ico(icon) + '<span>' + e(label) + '</span>' +
        (badgeId ? '<em class="ag-badge" data-badge="' + badgeId + '"></em>' : '') + '</a>';
    };
    var inWs = !!B || !AG.agency;
    // Trang agency: lọc theo quyền như trước
    var agOk = function (p) {
      if (p === '/tasks') return true;
      if (p === '/chairman' || p === '/assets') return !!pages['/chairman'];
      if (p === '/billing' || p === '/saas') return !!me.billing;
      if (p === '/exec' || p === '/mcc' || p === '/status' || p === '/audits') return !!pages['/clients'] && ok(p);
      return ok(p);
    };
    var agGroups = AGROUPS.map(function (g) { return { k: g.k, t: g.t, i: g.i, badge: g.badge, items: g.items.filter(function (it) { return agOk(it[0]) && inMode(it[0]); }) }; }).filter(function (g) { return g.items.length; });
    var wsGroups = GROUPS.map(function (g) { return { k: g.k, t: g.t, mt: g.mt, i: g.i, m: g.m, badge: g.badge, items: g.items.filter(function (it) { return ok(it[0]) && inMode(it[0]); }) }; }).filter(function (g) { return g.items.length; });
    // Sale: khách liên hệ lên đầu (việc chính hằng ngày)
    if (me.role === 'sale') wsGroups.sort(function (a, b) { return (b.k === 'lead') - (a.k === 'lead'); });
    var isAgency = !!pages['/clients'] && agGroups.length > 1;
    var agencyHtml = agGroups.map(function (g) { return link(g.items[0][0], g.t, g.i, !inWs && curGroup === g.k, g.badge); }).join('');
    var wsHtml = wsGroups.map(function (g) { return link(wsHref(g.items[0][0]), g.t, g.i, inWs && curGroup === g.k, g.badge); }).join('');

    var clients = me.clients || [];
    var curWs = clients.filter(function (c) { return c.prefix === wsBase; })[0];
    var wsName = curWs ? curWs.name : (AG.wsName || 'Website chính');
    var wsBox = clients.length > 1
      ? '<small>Đang xem khách hàng</small><select id="agWs" aria-label="Chọn khách hàng">' + clients.map(function (c) { return '<option value="' + e(c.prefix) + '"' + (c.prefix === wsBase ? ' selected' : '') + '>' + e(c.name) + '</option>'; }).join('') + '</select>'
      : '<small>Khách hàng</small><b>' + e(wsName) + '</b>';
    if (pages['/clients'] && clients.length <= 1) wsBox += '<a href="/clients">+ Thêm khách hàng</a>';

    var brand = AG.logo ? '<img src="' + e(AG.logo) + '" alt="">' : '<span class="ag-logo">' + ico('shield') + '</span>';
    var side = doc.createElement('aside');
    side.className = 'ag-side'; side.id = 'agSide'; side.setAttribute('aria-label', 'Menu chính');
    side.innerHTML = '<a class="ag-brand" href="' + e(wsHref('/')) + '">' + brand + '<span>' + e(AG.app || 'MMS Ads Guard') + '</span></a>' +
      '<button type="button" class="ag-find" data-ag-search>' + ico('search') + '<span>Tìm nhanh…</span><kbd>Ctrl K</kbd></button><nav class="ag-scroll">' +
      (isAgency ? '<div class="ag-gt">Agency</div>' + agencyHtml + '<div class="ag-gt">Khách hàng đang xem</div>' : '') +
      '<div class="ag-ws">' + (isAgency ? wsBox.replace(/^<small>[^<]*<\/small>/, '') : wsBox) + '</div>' + wsHtml + (isAgency ? '' : agencyHtml) + '</nav>' +
      '<div class="ag-foot"><div class="ag-user"><span class="ag-ava">' + e(initials) + '</span><div><b>' + e(me.name) + '</b><small>' + e(me.roleLabel || '') + '</small></div></div>' +
      link('/team', me.role === 'owner' ? 'Tài khoản & nhân viên' : 'Tài khoản của tôi', 'team', cur === '/team') +
      '<a class="ag-link" href="#" id="agOut">' + ico('out') + '<span>Đăng xuất</span></a>' +
      '<button type="button" class="ag-mode" id="agMode" title="Chế độ Cơ bản ẩn các trang chuyên sâu">Chế độ: <b>' + (mode === 'basic' ? 'Cơ bản' : 'Chuyên gia') + '</b> · đổi sang ' + (mode === 'basic' ? 'Chuyên gia' : 'Cơ bản') + '</button></div>';

    var shell = doc.getElementById('agShell') || doc.body.insertBefore(doc.createElement('div'), doc.body.firstChild);
    shell.id = 'agShell'; shell.innerHTML = '';
    var me0 = doc.getElementById('agMe'); if (me0) me0.remove();
    shell.appendChild(side);

    // --- Điện thoại: thanh trên mỏng + thanh 5 nút dưới đáy + nhóm trang con ---
    var mtop = doc.createElement('div'); mtop.className = 'ag-mtop';
    mtop.innerHTML = '<button type="button" id="agMenu" aria-label="Mở menu" aria-controls="agSide" aria-expanded="false">' + ico('menu') + '</button><b>' + e(wsName) + '</b><button type="button" data-ag-search aria-label="Tìm nhanh">' + ico('search') + '</button>';
    shell.appendChild(mtop);
    var scrim = doc.createElement('div'); scrim.className = 'ag-scrim'; shell.appendChild(scrim);

    var bottom = doc.createElement('nav'); bottom.className = 'ag-bottom'; bottom.setAttribute('aria-label', 'Điều hướng nhanh');
    var bhtml = '';
    wsGroups.filter(function (g) { return g.m; }).slice(0, 4).forEach(function (g) {
      bhtml += '<a href="' + e(wsHref(g.items[0][0])) + '"' + (inWs && curGroup === g.k ? ' aria-current="page"' : '') + '>' + ico(g.i) + '<span>' + e(g.mt || g.t) + '</span>' +
        (g.badge ? '<em class="ag-badge" data-badge="' + g.badge + '"></em>' : '') + '</a>';
    });
    var inBottom = wsGroups.some(function (g) { return g.m && inWs && g.k === curGroup; });
    bhtml += '<button type="button" id="agMore"' + (!inBottom ? ' aria-current="page"' : '') + '>' + ico('more') + '<span>Thêm</span><em class="ag-badge" data-badge="tasks"></em></button>';
    bottom.innerHTML = bhtml; shell.appendChild(bottom);

    // Các trang cùng nhóm → thanh tab ở đầu trang (máy tính và điện thoại)
    var g = (inWs ? wsGroups : agGroups).filter(function (x) { return x.k === curGroup; })[0];
    if (g && g.items.length > 1 && header) {
      var sub = doc.createElement('nav'); sub.className = 'ag-sub'; sub.setAttribute('aria-label', g.t);
      sub.innerHTML = g.items.map(function (it) { var h = inWs ? wsHref(it[0]) : it[0]; return '<a href="' + e(h) + '"' + (cur === it[0] ? ' aria-current="page"' : '') + '>' + e(it[1]) + '</a>'; }).join('');
      header.after(sub);
    }
    // Dòng "Trang này để…" (ẩn được, nhớ theo từng trang)
    // Tự ẩn sau 3 lần xem (người dùng đã quen trang), vẫn bấm × để ẩn ngay được
    var desc = DESC[cur], hideKey = 'agDescOff:' + cur, seenKey = 'agDescSeen:' + cur, hidden = false;
    try {
      hidden = localStorage.getItem(hideKey) === '1';
      var seen = Number(localStorage.getItem(seenKey) || 0) + 1;
      if (!hidden && !redraw) { if (seen > 3) { hidden = true; localStorage.setItem(hideKey, '1'); } else localStorage.setItem(seenKey, String(seen)); }
    } catch (x) { /* chế độ riêng tư */ }
    if (desc && header && !hidden) {
      var dd = doc.createElement('div'); dd.className = 'ag-desc';
      dd.innerHTML = '<span><b>Trang này để:</b> ' + e(desc) + '</span><button type="button" aria-label="Ẩn mô tả trang" title="Đã hiểu, ẩn dòng này">×</button>';
      dd.querySelector('button').onclick = function () { try { localStorage.setItem(hideKey, '1'); } catch (x) { /* bỏ qua */ } dd.remove(); };
      var anchor = doc.querySelector('.ag-sub') || header; anchor.after(dd);
    }
    // Phần cùng chủ đề ở trang khác → dòng liên kết đầu tab
    Object.keys(RELATED).forEach(function (key) {
      var parts = key.split('#'); if (parts[0] !== cur) return;
      var box = doc.getElementById(parts[1]); if (!box || box.querySelector('.ag-rel')) return;
      var links = RELATED[key].filter(function (r) { return ok(r[0].split('#')[0]); });
      if (!links.length) return;
      var rel = doc.createElement('div'); rel.className = 'ag-rel';
      rel.innerHTML = 'Cùng chủ đề: ' + links.map(function (r) { return '<a href="' + e(wsHref(r[0])) + '">' + e(r[1]) + ' →</a>'; }).join(' · ');
      var first = box.firstElementChild;
      if (first && first.classList.contains('card')) first.insertBefore(rel, first.firstChild); else box.insertBefore(rel, box.firstChild);
    });
    buildIndex(me, ok, wsHref, agGroups, pages);
    doc.querySelectorAll('[data-ag-search]').forEach(function (b) { b.onclick = function () { openPal(); }; });
    doc.body.classList.add('ag-app');
    var act = side.querySelector('.ag-scroll [aria-current="page"]'), sc = side.querySelector('.ag-scroll');
    if (act && sc && act.offsetTop + act.offsetHeight > sc.clientHeight) sc.scrollTop = act.offsetTop - sc.clientHeight / 2;

    // --- Mở / đóng menu trên điện thoại ---
    var btn = doc.getElementById('agMenu');
    function setOpen(v) { doc.body.classList.toggle('ag-open', v); btn.setAttribute('aria-expanded', v ? 'true' : 'false'); if (v) { var f = side.querySelector('[aria-current="page"], a'); if (f) f.focus(); } }
    btn.onclick = function () { setOpen(true); };
    doc.getElementById('agMore').onclick = function () { setOpen(true); };
    scrim.onclick = function () { setOpen(false); };
    doc.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && doc.body.classList.contains('ag-open')) { setOpen(false); btn.focus(); } });

    var sel = doc.getElementById('agWs');
    if (sel) sel.onchange = function () {
      var p = this.value, keep = WS_PATHS[cur] && inWs ? cur : '/';
      location.href = p + (keep === '/' ? '/' : keep);
    };
    doc.getElementById('agMode').onclick = function () { try { localStorage.setItem('agMode', mode === 'basic' ? 'expert' : 'basic'); } catch (x) { /* bỏ qua */ } location.reload(); };
    doc.getElementById('agOut').onclick = function (ev) { ev.preventDefault(); (clearMe(), fetch('/api/auth/logout', { method: 'POST' })).then(function () { location.href = '/login'; }); };

    // --- Số trên huy hiệu ---
    function setBadge(k, v) { doc.querySelectorAll('[data-badge="' + k + '"]').forEach(function (b) { b.textContent = v && v !== '0' ? v : ''; }); }
    setBadge('tasks', me.tasksOpen ? String(me.tasksOpen) : '');
    // Việc gấp về tài khoản quảng cáo (không tính khách chờ gọi — đã có số riêng ở Khách liên hệ; ghi rõ trong chú thích để không lệch với Tổng quan)
    if (wsGroups.some(function (x) { return x.k === 'todo'; })) {
      fetch(wsBase + '/api/today').then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
        if (!d || !d.items) return;
        var lead = function (x) { return /^leads\./.test(x.perm || '') || x.key === 'fresh_leads' || x.key === 'inbox'; };
        var crit = d.items.filter(function (x) { return x.level === 'critical' && x.src !== 'task'; });
        var n = crit.filter(function (x) { return !lead(x); }).length, nl = crit.length - n;
        setBadge('urgent', (n + nl) ? String(n + nl) : ''); // Việc cần làm gồm mọi việc gấp — cùng số với Tổng quan
        doc.querySelectorAll('[data-badge="urgent"]').forEach(function (b) { b.title = (n + nl) ? (n + nl) + ' việc gấp' : ''; });
      }).catch(function () { /* không chặn trang */ });
    }
    if (badgeSrc) {
      var sync = function () { setBadge('leads', (badgeSrc.textContent || '').replace(/\D/g, '')); };
      sync(); new MutationObserver(sync).observe(badgeSrc, { childList: true, subtree: true, characterData: true });
    }

    // --- Thông báo: gói dùng thử / chỉ xem ---
    var notes = [];
    if (me.saas) {
      var k = me.saas.kind, warn = k === 'trial' || me.saas.daysLeft <= 5;
      if (k !== 'paid' || me.saas.daysLeft <= 7) notes.push(['' + (warn ? 'warn' : 'info'),
        (k === 'trial' ? 'Đang dùng thử, còn <b>' + me.saas.daysLeft + ' ngày</b>.' : k === 'paid' ? 'Gói ' + e(me.saas.plan && me.saas.plan.name) + ', còn ' + me.saas.daysLeft + ' ngày.' : 'Gói đã hết hạn.') +
        ' <a href="' + e(B) + '/subscribe">' + (k === 'paid' ? 'Gia hạn' : 'Chọn gói & thanh toán') + ' →</a>']);
    }
    var perms = me.perms || [];
    // Google Ads API hết hạn mức (Google tính theo dự án Google Cloud, cửa sổ trượt 24 giờ) → app tạm ngừng gọi Google Ads, nói rõ giờ tự chạy lại
    // Phân biệt: Google ngắt (hạn mức 24 giờ / tạm thời), ngân sách nội bộ MMS, chờ đủ 24 giờ, sổ cái lỗi. Không hứa chạy lại sớm hơn giờ được phép.
    if (me.adsQuota && me.adsQuota.blocked) {
      var aq = me.adsQuota, at = aq.retryAtVn ? '<b>' + e(aq.retryAtVn) + '</b>' : (aq.untilVn ? '<b>' + e(aq.untilVn) + '</b> (giờ VN)' : '');
      var qmsg = {
        daily_quota: 'Google Ads API đã hết hạn mức gọi trong 24 giờ gần nhất (Google báo). App tạm ngừng lấy số liệu / đẩy lệnh Google Ads tới ' + at + ' rồi tự chạy lại',
        google_quota: 'Google Ads API báo hết hạn mức gọi (tạm thời). App tạm ngừng gọi Google Ads tới ' + at + ', sau đó thử lại từng bước',
        google_rate: 'Google Ads đang giới hạn tần suất gọi. App tự thử lại sau ' + at,
        local_budget: 'Đã dùng hết phần hạn mức Google Ads API app được phép dùng trong 24 giờ gần nhất (giới hạn an toàn của MMS, không phải Google chặn). Tự chạy lại lúc ' + at,
        onboarding: 'Đang chờ đủ 24 giờ (chưa biết số đã dùng của dự án Google Cloud) để bắt đầu gọi an toàn — tự chạy lúc ' + at,
        ledger_lost: 'Sổ cái hạn mức Google Ads cần kiểm tra — tạm ngừng gọi Google Ads tới ' + at,
        tier_unverified: 'Chưa bật gọi Google Ads thật: quản trị cần xác minh mức truy cập developer token',
        store_unavailable: 'Sổ cái hạn mức Google Ads đang lỗi — tạm ngừng gọi Google Ads, đã báo kỹ thuật'
      }[aq.kind] || ('Google Ads API tạm ngừng gọi' + (at ? ' tới ' + at : ''));
      notes.push(['warn', qmsg + '; số liệu đã lưu vẫn xem được (có thể chưa mới nhất).']);
    }
    if (inWs && perms.indexOf('ads.edit') < 0 && perms.indexOf('convert.edit') < 0 && perms.indexOf('leads.edit') < 0) notes.push(['ro', 'Chế độ chỉ xem: bạn xem được mọi số liệu; các nút thay đổi đã được ẩn.']);
    notes.reverse().forEach(function (n) { var d = doc.createElement('div'); d.className = 'ag-note ' + n[0]; d.setAttribute('role', 'status'); d.innerHTML = n[1]; doc.body.insertBefore(d, shell.nextSibling); });

    // --- Còn bước kết nối chưa xong → dải nhắc trên mọi trang của khách hàng (ẩn được trong phiên) ---
    // Vẽ cùng lúc với menu (st lấy song song với /api/me) — chèn sau sẽ đẩy thanh tab xuống đúng lúc người dùng bấm
    // Chỉ người cài đặt được mới thấy (lãnh đạo / sale / chỉ xem không làm được gì với dải này)
    drawStart = function (st) {
      var old = doc.querySelector('.ag-start'); if (old) old.remove();
      if (!(inWs && pages['/start'] && st && st.left && (perms.indexOf('settings') >= 0 || me.role === 'owner'))) return;
      var d = doc.createElement('div'); d.className = 'ag-note warn ag-start'; d.setAttribute('role', 'status');
      d.innerHTML = '<span>Còn <b>' + st.left + ' bước</b><span class="ag-long"> để có số liệu thật (đã xong ' + st.done + '/' + st.total + ')</span>.</span> <a href="' + e(B) + '/start">Tiếp tục kết nối →</a>' +
        '<button type="button" aria-label="Ẩn nhắc kết nối" title="Ẩn đến lần mở sau">×</button>';
      d.querySelector('button').onclick = function () { try { sessionStorage.setItem(START_SKIP, '1'); } catch (x) { /* bỏ qua */ } d.remove(); };
      doc.body.insertBefore(d, shell.nextSibling);
    };
  }

  function applyPerms(me) {
    var pages = me.pages || {}, perms = me.perms || [];
    doc.querySelectorAll('a[href]').forEach(function (a) {
      if (a.closest('#agShell')) return;
      var h = a.getAttribute('href'); if (B && h.indexOf(B + '/') === 0) h = h.slice(B.length) || '/';
      h = h.split('?')[0].split('#')[0]; if (h === '/dashboard') h = '/';
      if (Object.prototype.hasOwnProperty.call(pages, h) && !pages[h]) a.style.display = 'none';
    });
    if (perms.indexOf('leads.export') < 0) {
      var cv = doc.getElementById('csv'); if (cv) cv.style.display = 'none';
      doc.querySelectorAll('a[href*="audience.csv"]').forEach(function (a) { a.style.display = 'none'; });
    }
  }

  // ---------- Số tiền dài: tự thu nhỏ chữ, vẫn tràn thì viết gọn (51,5 tr ₫) — chạm/rê để xem đủ ----------
  function compact(txt) {
    var m = /^([\d.]+)\s*(₫|đ)?$/.exec(txt.trim()); if (!m) return null;
    var n = Number(m[1].replace(/\./g, '')); if (!isFinite(n) || n < 1e6) return null;
    var u = n >= 1e9 ? [1e9, ' tỷ'] : [1e6, ' tr'];
    return (n / u[0]).toLocaleString('vi-VN', { maximumFractionDigits: n / u[0] >= 100 ? 0 : 1 }) + u[1] + (m[2] ? ' ' + m[2] : '');
  }
  function fit(el) {
    if (!el.isConnected || !el.clientWidth || el.hasAttribute('data-open')) return;
    el.style.fontSize = '';
    var base = parseFloat(getComputedStyle(el).fontSize), s = base;
    while (el.scrollWidth > el.clientWidth + 1 && s > base * 0.72) { s -= 1; el.style.fontSize = s + 'px'; }
    if (el.scrollWidth > el.clientWidth + 1) {
      for (var n = el.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === 3 && n.nodeValue.trim()) {
          var c = compact(n.nodeValue);
          if (c) { el.title = n.nodeValue.trim(); el.dataset.full = n.nodeValue; n.nodeValue = c; el.style.fontSize = base + 'px'; }
          break;
        }
      }
    }
  }
  var fitQ = null;
  function fitAll() { fitQ = null; doc.querySelectorAll('.kpi .val').forEach(fit); }
  function queueFit() { if (!fitQ) fitQ = (window.requestAnimationFrame || setTimeout)(fitAll); }
  new MutationObserver(function (ms) {
    for (var i = 0; i < ms.length; i++) { var t = ms[i].target; t = t.nodeType === 3 ? t.parentNode : t; if (t && t.closest && (t.closest('.kpi') || t.querySelector && t.querySelector('.kpi'))) { queueFit(); return; } }
  }).observe(doc.body, { childList: true, subtree: true, characterData: true });
  window.addEventListener('resize', queueFit);
  doc.addEventListener('click', function (ev) {
    var v = ev.target.closest && ev.target.closest('.kpi .val[data-full]'); if (!v) return;
    var n = v.firstChild; while (n && n.nodeType !== 3) n = n.nextSibling; if (!n) return;
    var other = v.dataset.full; v.dataset.full = n.nodeValue; n.nodeValue = other;
    if (v.hasAttribute('data-open')) { v.removeAttribute('data-open'); } else { v.setAttribute('data-open', ''); v.style.fontSize = ''; }
  });
  queueFit();


  // ---------- Đường dẫn #id: mở nhóm đang thu gọn chứa phần đó rồi cuộn tới ----------
  function reveal() {
    var id = location.hash.slice(1); if (!/^[A-Za-z][\w-]*$/.test(id)) return;
    var el = doc.getElementById(id); if (!el) return;
    for (var d = el.closest('details'); d; d = d.parentElement && d.parentElement.closest('details')) d.open = true;
    setTimeout(function () { el.scrollIntoView({ block: 'start', behavior: 'smooth' }); }, 60);
  }
  window.addEventListener('hashchange', reveal);
  if (doc.readyState === 'complete') reveal(); else window.addEventListener('load', reveal);

  // ---------- Bảng nhiều cột → dạng thẻ trên điện thoại (gắn nhãn cột cho từng ô) ----------
  // Ô có nhiều phần (tên + số điện thoại, huy hiệu + danh sách lý do…) → gom vào 1 khối để
  // không bị dàn hàng ngang dính chữ khi ô thành dòng "nhãn — giá trị" trên điện thoại.
  function wrap(td) {
    if (td.colSpan > 1 || td.cellIndex === 0) return;
    var n = td.childNodes, real = 0;
    if (n.length === 1 && n[0].nodeType === 1 && n[0].classList.contains('ag-v')) return;
    for (var i = 0; i < n.length; i++) if (n[i].nodeType === 1 || n[i].textContent.trim()) real++;
    if (real < 2) return;
    var box = doc.createElement('div'); box.className = 'ag-v';
    while (td.firstChild) box.appendChild(td.firstChild);
    td.appendChild(box);
  }
  function stack(t) {
    var ths = t.tHead ? t.tHead.rows[0] && t.tHead.rows[0].cells : null;
    if (!ths || ths.length < 4) return;
    t.classList.add('ag-stack');
    var labels = []; for (var i = 0; i < ths.length; i++) { var sp = ths[i].colSpan || 1, tx = ths[i].textContent.replace(/\?$/, '').trim(); while (sp--) labels.push(tx); }
    for (var b = 0; b < t.tBodies.length; b++) for (var r = 0; r < t.tBodies[b].rows.length; r++) {
      var cells = t.tBodies[b].rows[r].cells;
      for (var c = 0, col = 0; c < cells.length; c++) { if (!cells[c].hasAttribute('data-label')) cells[c].setAttribute('data-label', labels[col] || ''); wrap(cells[c]); col += cells[c].colSpan || 1; }
    }
  }
  var stackQ = null;
  // ---------- Giải thích thuật ngữ ngay tại chỗ (di chuột / chạm vào dấu ?) ----------
  var GL = [
    ['CPA', /\bCPA\b/, 'Chi phí cho mỗi chuyển đổi (mỗi khách liên hệ / mỗi đơn) = tiền quảng cáo ÷ số chuyển đổi. Càng thấp càng tốt — so với CPA tối đa chịu được = lợi nhuận mỗi đơn × tỉ lệ chốt.'],
    ['CPC', /\bCPC\b|giá (mỗi )?click/i, 'Giá trung bình phải trả cho 1 lần bấm vào quảng cáo. Ngành cạnh tranh (nha khoa, tài chính) thường 8.000–20.000 ₫; bán lẻ 2.000–5.000 ₫.'],
    ['CTR', /\bCTR\b|tỷ lệ click|tỉ lệ click/i, 'Tỉ lệ người thấy quảng cáo rồi bấm vào. Quảng cáo tìm kiếm tốt thường ≥ 5%; dưới 2% là tiêu đề chưa hấp dẫn hoặc từ khóa chưa đúng.'],
    ['CVR', /\bCVR\b|tỉ lệ (ra khách|chuyển đổi)|tỷ lệ chuyển đổi/i, 'Tỉ lệ click thành khách liên hệ / đơn hàng. Trang dịch vụ tốt thường 5–10%; dưới 2% nên xem lại trang đích (tốc độ, form, nút gọi).'],
    ['CPL', /\bCPL\b|chi phí (mỗi|\/) ?(khách|lead)/i, 'Chi phí cho mỗi khách tiềm năng (lead) = tiền quảng cáo ÷ số lead thật.'],
    ['ROAS', /\bROAS\b/, 'Doanh thu ÷ tiền quảng cáo. ROAS 4 = mỗi 1 đồng quảng cáo mang về 4 đồng doanh thu. Hoà vốn khi ROAS = 1 ÷ tỉ lệ lãi gộp.'],
    ['QS', /\bQS\b|điểm chất lượng/i, 'Điểm chất lượng (1–10) Google chấm cho từ khóa: tỉ lệ click dự kiến, mức liên quan của quảng cáo, trải nghiệm trang đích. Điểm ≥ 7 thì giá click rẻ hơn; ≤ 4 là đắt.'],
    ['IS', /tỷ lệ hiển thị|tỉ lệ hiển thị|impression share/i, 'Phần trăm số lần quảng cáo được hiện trên tổng số lần có thể hiện. Mất do ngân sách → thiếu tiền; mất do thứ hạng → giá thầu hoặc điểm chất lượng thấp.'],
    ['MATCH', /kiểu khớp|đối sánh/i, 'Cách Google so từ khóa với cụm khách gõ. Chính xác [ ]: đúng nghĩa; Cụm từ " ": chứa ý đó; Rộng: liên quan rộng — chỉ nên dùng với giá thầu thông minh và nhiều dữ liệu.'],
    ['GCLID', /\bgclid\b|mã click/i, 'Mã Google gắn vào đường link khi khách bấm quảng cáo (cần bật Tự động gắn thẻ). Nhờ mã này Ads Guard mới đẩy được chuyển đổi đúng click về Google Ads.'],
    ['LEARN', /giai đoạn học|đang học/i, 'Khoảng 1–2 tuần sau khi tạo hoặc sửa lớn chiến dịch, Google thử nghiệm để tìm khách phù hợp. Trong thời gian này chi phí dao động — hạn chế sửa.'],
    ['NEG', /phủ định/i, 'Từ khóa phủ định: cụm từ mà nếu khách gõ có chứa thì KHÔNG hiện quảng cáo (vd "tuyển dụng", "miễn phí") — chặn click không phải khách mua.'],
    ['CONV', /^chuyển đổi$|chuyển đổi chính/i, 'Chuyển đổi = hành động có giá trị của khách (gửi form, bấm gọi, nhắn Zalo, mua hàng). Chuyển đổi "chính" là cái Google dùng để tối ưu giá thầu — chỉ nên là khách liên hệ thật.'],
    ['FRAUD', /click ảo/i, 'Click không phải khách thật: đối thủ bấm, bot, công cụ tự động. Ads Guard chấm điểm từng lượt và chặn IP đáng ngờ.'],
  ];
  var glTip = null;
  function glShow(el) {
    if (!glTip) { glTip = doc.createElement('div'); glTip.className = 'ag-gltip'; glTip.setAttribute('role', 'tooltip'); doc.body.appendChild(glTip); }
    var it = GL.filter(function (g) { return g[0] === el.getAttribute('data-gl'); })[0]; if (!it) return;
    glTip.textContent = it[2]; glTip.style.display = 'block';
    var r = el.getBoundingClientRect(), w = Math.min(320, window.innerWidth - 24);
    glTip.style.width = w + 'px'; glTip.style.left = Math.max(12, Math.min(window.innerWidth - w - 12, r.left + r.width / 2 - w / 2)) + 'px';
    var top = r.bottom + 8; glTip.style.top = top + 'px';
    if (top + glTip.offsetHeight > window.innerHeight - 70) glTip.style.top = Math.max(8, r.top - glTip.offsetHeight - 8) + 'px';
  }
  function glHide() { if (glTip) glTip.style.display = 'none'; }
  function gloss() {
    var els = doc.querySelectorAll('th, .kpi .l, .kpi .label, .label, dt, h2, h3, .ag-glossable');
    for (var i = 0; i < els.length; i++) {
      var el = els[i]; if (el.querySelector('.ag-gl, .ui-help') || el.closest('.ag-side, .ag-bottom, nav, #toast, .ui-dlg')) continue;
      var tx = (el.textContent || '').trim(); if (!tx || tx.length > 70) continue;
      for (var j = 0; j < GL.length; j++) if (GL[j][1].test(tx)) {
        var q = doc.createElement('span'); q.className = 'ag-gl'; q.setAttribute('data-gl', GL[j][0]); q.setAttribute('tabindex', '0'); q.setAttribute('aria-label', 'Giải thích'); q.textContent = '?';
        el.appendChild(q); break;
      }
    }
  }
  doc.addEventListener('mouseover', function (e) { var q = e.target.closest && e.target.closest('.ag-gl'); if (q) glShow(q); });
  doc.addEventListener('mouseout', function (e) { if (e.target.closest && e.target.closest('.ag-gl')) glHide(); });
  doc.addEventListener('focusin', function (e) { if (e.target.classList && e.target.classList.contains('ag-gl')) glShow(e.target); });
  doc.addEventListener('focusout', function (e) { if (e.target.classList && e.target.classList.contains('ag-gl')) glHide(); });
  doc.addEventListener('click', function (e) { var q = e.target.closest && e.target.closest('.ag-gl'); if (q) { e.preventDefault(); e.stopPropagation(); glShow(q); } else glHide(); }, true);
  window.addEventListener('scroll', glHide, { passive: true });
  // Nhãn ô nhập viết thẳng trong HTML của từng trang (aria-label / <label>) — test/a11y.test.js kiểm tra mọi trang, mọi tab
  function stackAll() { stackQ = null; doc.querySelectorAll("table").forEach(stack); try { gloss(); } catch (e) { /* bỏ qua */ } }
  function queueStack() { if (!stackQ) stackQ = setTimeout(stackAll, 60); }
  new MutationObserver(function (ms) {
    for (var i = 0; i < ms.length; i++) { var t = ms[i].target; if (t.nodeType === 1 && !(t.classList && (t.classList.contains('ag-gltip') || t.classList.contains('ag-gl')))) { queueStack(); return; } }
  }).observe(doc.body, { childList: true, subtree: true });
  queueStack();

  // ---------- Tìm nhanh (Ctrl + K): trang, tab, phần trong trang, khách hàng ----------
  var TABS = {
    '/': [['flagsCard', 'IP nghi click ảo chờ duyệt', 'click ảo chặn ip'], ['ipbCard', 'IP đang chặn trên Google Ads', 'bỏ chặn ip 500'], ['wasteCard', 'Từ khóa lãng phí tiền', 'phủ định từ khóa rác cụm từ tìm kiếm negative'], ['healthCard', 'Sức khỏe website & tracking', 'web sập gclid đối chiếu']],
    '/optimize': [['quy-tac', 'Quy tắc tự động', 'đề xuất duyệt rule'], ['ngan-sach', 'Ngân sách', 'giữ ngân sách tháng dự báo cuối tháng chi tiêu mô phỏng chia lại dồn tiền vào đâu chi phí biên'], ['suc-khoe', 'Sức khỏe quảng cáo', 'từ chối link lỗi disapproved'], ['bien-dong', 'Bất thường & thay đổi', 'cảnh báo'], ['mau-qc', 'Mẫu quảng cáo: thử nghiệm & AI viết', 'tiêu đề rsa thử nghiệm a/b mẫu thắng mẫu thua ad test thách đấu'], ['doi-thu', 'Đối thủ', 'auction insights'], ['ai', 'AI phân tích tuần', 'trợ lý ai telegram api key claude']],
    '/measure': [['cai-dat', 'Kiểm tra cài đặt đo lường & chạy thử', 'tracking gửi thử go-live gclid tự động gắn thẻ consent mode ecl chuyển đổi nâng cao'], ['doi-chieu', 'Số chuyển đổi có khớp không', 'đối chiếu ga4 google nhận chẩn đoán chuyển đổi chính phụ đếm một lần từ khóa link'], ['chat-luong', 'Chất lượng dữ liệu đo lường', 'mất mã click lỗi gửi trùng']],
    '/coach': [['', 'Việc cần làm', 'trợ lý tuần việc tuần này bắt đầu người mới điểm sức khỏe cơ hội gợi ý nên sửa gì trước checklist hoãn giao việc']],
    '/campaigns': [['', 'Quản lý chiến dịch', 'tạm dừng bật ngân sách AI tối ưu'], ['pmax', 'Performance Max & AI Max', 'pmax ai max kênh youtube hiển thị nhóm tài sản thương hiệu cụm từ tìm kiếm phủ định loại trừ thương hiệu']],
    '/setup': [['budget', 'Tính ngân sách & CPA tối đa', 'người mới hồ sơ'], ['build', 'Dựng từ khóa & chiến dịch', 'cấu trúc nhóm phủ định ban đầu'], ['assets', 'Tiện ích quảng cáo', 'chú thích sitelink'], ['audit', 'Soát cài đặt chiến dịch', 'mạng hiển thị hiện diện'], ['learning', 'Giai đoạn học & lộ trình giá thầu', 'learning'], ['plan', 'Lịch 30 ngày đầu', 'việc cần làm'], ['policy', 'Soát chính sách quảng cáo', 'bị từ chối'], ['types', 'Hướng dẫn theo dạng chiến dịch', 'performance max pmax hiển thị display video youtube demand gen shopping mua sắm merchant center smart thông minh']],
    '/adsplus': [['qs', 'Điểm chất lượng', 'quality score qs'], ['assets', 'Tiêu đề & mô tả', 'asset'], ['neg', 'Phủ định chung', 'danh sách phủ định'], ['ideas', 'Gợi ý từ khóa', 'keyword planner'], ['recs', 'Gợi ý của Google', 'recommendation'], ['exp', 'Thử nghiệm chiến dịch', 'a/b experiment'], ['data', 'Khớp khách hàng', 'customer match ecl']],
    '/leads': [['goi-khach', 'Gọi khách đúng hạn', 'sale sla chia lead nhắc gọi đội sale'], ['chat-luong', 'Chất lượng khách theo từ khóa', 'từ khóa ra khách thật tăng giảm thầu']],
    '/convert': [['phan-tich', 'Website rơi khách ở đâu', 'phễu website tối ưu chuyển đổi cro tốc độ tải độ sâu cuộn hành trình ý định tìm kiếm a/b bao lâu nhật ký sửa trang'], ['gia-tri', 'Giá trị chuyển đổi', ''], ['pheu', 'Phễu web & form', 'bỏ dở form'], ['ban-do', 'Bản đồ click', 'heatmap'], ['trang-dich', 'Trang đích', 'landing page tốc độ ai chấm điểm khách có đọc trang bỏ ngay đọc kỹ hành trình'], ['ab', 'A/B & tiêu đề', 'thử nghiệm'], ['nut', 'Nút liên hệ', 'zalo gọi'], ['goi', 'Cuộc gọi', 'theo dõi cuộc gọi'], ['maps', 'Google Maps', 'chỉ đường hành động tại địa phương bản đồ'], ['remarketing', 'Remarketing', 'tiếp thị lại'], ['doanh-thu', 'Nhập doanh thu', 'đơn chốt']],
    '/business': [['muc-tieu', 'Mục tiêu & cảnh báo', 'mục tiêu tháng mục tiêu từng chỉ số ghim cảnh báo telegram tên thương hiệu ngưỡng'], ['loi-nhuan', 'Lợi nhuận thật', ''], ['mua-vu', 'Mùa vụ', ''], ['thi-nghiem', 'Thí nghiệm', ''], ['ke-hoach', 'Kế hoạch 90 ngày', '']],
    '/seo': [['tong-quan', 'Tổng quan SEO', 'giá trị seo tiền tiết kiệm click tự nhiên khách từ google tự nhiên chatgpt gemini perplexity ai'], ['tu-khoa', 'Thứ hạng từ khóa SEO', 'search console vị trí theo dõi từ khóa sắp lên top ctr thấp tụt hạng báo cáo tuần ăn thịt từ khóa nhiều trang tranh cannibalization'],
      ['trang', 'Trang & nội dung', 'trang mất lượt truy cập tụt traffic content decay viết lại title mô tả meta description ctr liên kết nội bộ internal link'], ['noi-dung', 'Kế hoạch nội dung', 'dàn ý bài viết brief lịch đăng bài content plan ý tưởng'],
      ['ky-thuat', 'Kỹ thuật & index', 'index lập chỉ mục sitemap noindex cảnh báo telegram lỗi 404'], ['200-yeu-to', 'Chấm SEO 200 yếu tố', 'chấm điểm onpage kỹ thuật tốc độ backlink title meta h1 sitemap robots'], ['quang-cao', 'Quảng cáo × SEO', 'search console tự nhiên hạ thầu viết nội dung'],
      ['doi-thu', 'Đối thủ & AI', 'thứ hạng đối thủ serp ai overview backlink dataforseo'], ['dia-phuong', 'SEO địa phương', 'google business profile google maps đánh giá review cửa hàng gọi chỉ đường']],
    '/analytics': [['tong-quan', 'Số liệu theo ngày', 'phân tích chỉ số cpa cpc cpm ctr hiển thị click chuyển đổi'], ['chien-dich', 'Chỉ số theo chiến dịch', ''], ['tu-khoa', 'Chỉ số theo từ khóa', 'keyword quảng cáo tự nhiên seo trả phí organic'], ['cum-tu', 'Cụm từ tìm kiếm', 'search terms'], ['thiet-bi', 'Chỉ số theo thiết bị', 'di động máy tính'], ['trinh-duyet', 'Trình duyệt & hệ điều hành', 'agent user agent zalo facebook ios android'], ['thoi-gian', 'Chỉ số theo giờ & thứ', 'thời gian lịch quảng cáo giờ google ads bản đồ nhiệt'], ['doi-tuong', 'Đối tượng: tệp, tuổi & giới tính', 'độ tuổi giới tính nam nữ nhân khẩu học demographics tệp đối tượng remarketing tiếp thị lại in-market audience'], ['cuoc-goi', 'Cuộc gọi từ quảng cáo', 'gọi nhỡ thời lượng tiện ích gọi call'], ['trang-dich', 'Chỉ số theo trang đích', 'landing tốc độ trang điểm tốc độ di động thân thiện'], ['hien-thi', 'Hiển thị & Video', 'display youtube video lượt xem chủ đề từ khóa hiển thị xem hết'], ['khu-vuc', 'Chỉ số theo khu vực', 'tỉnh thành vị trí thật ngoài vùng nhắm quan tâm'], ['doanh-thu', 'Từ quảng cáo đến doanh thu', 'đơn chốt tỉ lệ chốt doanh thu roas roas khi chín theo chiến dịch thiết bị kênh so với trung bình'], ['da-kenh', 'Đa kênh', 'facebook zalo tiktok điểm chạm'], ['web', 'GA4 & Search Console', 'google analytics ga4 search console từ khóa tự nhiên seo click theo giờ khung giờ']],
    '/kpi': [['bang', 'Bảng chỉ số', ''], ['vi-sao', 'Vì sao tăng / giảm', 'cpa tăng nguyên nhân'], ['pheu', 'Phễu Ads → chốt đơn', 'thiết bị chiến dịch'], ['giai-thich', 'Giải thích chỉ số', '']]
  };
  function norm(x) { return String(x || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd'); }
  var idx = [], pal = null, palSel = 0, palHits = [];
  function buildIndex(me, ok, wsHrefFn, labelOf, pages) {
    pages = pages || {};
    idx = [];
    var add = function (t, sub, href, k) { idx.push({ t: t, sub: sub, href: href, n: norm(t + ' ' + sub + ' ' + (k || '')) }); };
    GROUPS.forEach(function (g) {
      g.items.forEach(function (it) {
        if (!ok(it[0])) return;
        add(it[1], g.t, wsHrefFn(it[0]), (it[0] === '/' ? 'dashboard trang chủ hôm nay ' : '') + (OLDNAME[it[0]] || '') + ' ' + (DESC[it[0]] || ''));
        (TABS[it[0]] || []).forEach(function (tb) { add(tb[1], it[1], wsHrefFn(it[0]) + '#' + tb[0], tb[2]); });
      });
    });
    labelOf.forEach(function (g) { g.items.forEach(function (it) { add(it[1], 'Agency', it[0], (OLDNAME[it[0]] || '') + ' ' + (DESC[it[0]] || '')); }); });
    add(me.role === 'owner' ? 'Tài khoản & nhân viên' : 'Tài khoản của tôi', 'Tài khoản', '/team', 'mật khẩu đăng nhập 2 lớp phân quyền');
    (me.clients || []).forEach(function (c) { add(c.name, 'Chuyển sang khách hàng', (c.prefix || '') + '/', 'khach hang doi'); });
    // Hành động (không chỉ mở trang): bấm là làm luôn hoặc mở đúng ô nhập
    var act = function (t, k, fn) { idx.push({ t: t, sub: 'Hành động', act: fn, n: norm(t + ' hanh dong ' + (k || '')) }); };
    if (pages['/tasks'] !== false) act('Giao việc mới', 'tạo việc giao nhân viên task', function () { location.href = '/tasks?new=1&c=' + encodeURIComponent((wsBase || '').replace(/^\/c\//, '')); });
    if (ok('/leads')) act('Thêm lead thủ công', 'khách gọi điện nhắn zalo nhập tay', function () { location.href = wsHrefFn('/leads') + '#them-lead'; });
    if (ok('/')) act('Đồng bộ Google ngay', 'cập nhật số liệu sync lấy số', function () {
      fetch(wsBase + '/api/sync', { method: 'POST' }).then(function (r) { return r.json(); }).then(function () { if (window.UI && UI.toast) UI.toast('Đã đồng bộ — tải lại trang để xem số mới', { kind: 'ok' }); else alert('Đã đồng bộ'); }).catch(function () { alert('Chưa đồng bộ được, thử lại sau'); });
    });
    act('Đổi chế độ Cơ bản / Chuyên gia', 'ẩn hiện trang chuyên sâu', function () { var b = doc.getElementById('agMode'); if (b) b.click(); });
    act('Đăng xuất', 'thoát logout', function () { (clearMe(), fetch('/api/auth/logout', { method: 'POST' })).then(function () { location.href = '/login'; }); });
    // Chiến dịch: gõ tên để mở thẳng chi tiết chiến dịch (lấy danh sách khi mở Tìm nhanh lần đầu)
    if (ok('/campaigns')) campLoader = function () {
      campLoader = null;
      fetch(wsBase + '/api/campaigns?days=30').then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
        (d && d.items || []).forEach(function (c) { add(c.name, 'Mở chiến dịch', wsHrefFn('/campaigns') + '#' + c.id, 'chien dich campaign ' + (c.type || '')); });
        if (pal && !pal.hidden) drawPal();
      }).catch(function () { /* bỏ qua */ });
    };
  }
  var campLoader = null;
  function search(q) {
    var toks = norm(q).split(/\s+/).filter(Boolean);
    if (!toks.length) return idx.slice(0, 8);
    return idx.filter(function (x) { return toks.every(function (t) { return x.n.indexOf(t) >= 0; }); })
      .sort(function (a, b) { var A = norm(a.t).indexOf(toks[0]), Bb = norm(b.t).indexOf(toks[0]); return (A < 0 ? 99 : A) - (Bb < 0 ? 99 : Bb); }).slice(0, 12);
  }
  function drawPal() {
    var list = pal.querySelector('ul'), q = pal.querySelector('input').value;
    palHits = search(q); palSel = Math.min(palSel, Math.max(0, palHits.length - 1));
    list.innerHTML = palHits.length ? palHits.map(function (h, i) {
      return '<li role="option" id="agP' + i + '" aria-selected="' + (i === palSel) + '" data-i="' + i + '"><b>' + e(h.t) + '</b><small>' + e(h.sub) + '</small></li>';
    }).join('') : '<li class="none">Không tìm thấy. Thử từ khác, vd. "phủ định", "click ảo", "ngân sách".</li>';
    pal.querySelector('input').setAttribute('aria-activedescendant', palHits.length ? 'agP' + palSel : '');
    var cur = list.querySelector('[aria-selected="true"]'); if (cur) cur.scrollIntoView({ block: 'nearest' });
  }
  function go(h) { if (!h) return; closePal(); if (h.act) return h.act(); location.href = h.href; if (h.href.indexOf('#') > 0 && h.href.split('#')[0] === location.pathname) reveal(); }
  function openPal() {
    if (!idx.length) return;
    if (!pal) {
      pal = doc.createElement('div'); pal.className = 'ag-pal'; pal.hidden = true;
      pal.innerHTML = '<div class="ag-pal-box" role="dialog" aria-modal="true" aria-label="Tìm nhanh"><div class="ag-pal-in">' + ico('search') +
        '<input type="search" placeholder="Tìm trang, chức năng, khách hàng…" role="combobox" aria-expanded="true" aria-controls="agPalList" autocomplete="off"><kbd>Esc</kbd></div><ul id="agPalList" role="listbox"></ul></div>';
      doc.body.appendChild(pal);
      var inp = pal.querySelector('input');
      inp.addEventListener('input', function () { palSel = 0; drawPal(); });
      inp.addEventListener('keydown', function (ev) {
        if (ev.key === 'ArrowDown') { palSel = Math.min(palSel + 1, palHits.length - 1); drawPal(); ev.preventDefault(); }
        else if (ev.key === 'ArrowUp') { palSel = Math.max(palSel - 1, 0); drawPal(); ev.preventDefault(); }
        else if (ev.key === 'Enter') { go(palHits[palSel]); ev.preventDefault(); }
        else if (ev.key === 'Escape') closePal();
      });
      pal.addEventListener('mousedown', function (ev) { if (ev.target === pal) closePal(); });
      pal.querySelector('ul').addEventListener('click', function (ev) { var li = ev.target.closest('li[data-i]'); if (li) go(palHits[+li.dataset.i]); });
    }
    pal.hidden = false; doc.body.classList.remove('ag-open');
    if (campLoader) campLoader();
    var inp2 = pal.querySelector('input'); inp2.value = ''; palSel = 0; drawPal(); inp2.focus();
  }
  function closePal() { if (pal) pal.hidden = true; }
  doc.addEventListener('keydown', function (ev) {
    var typing = /^(INPUT|TEXTAREA|SELECT)$/.test((ev.target.tagName || '')) || ev.target.isContentEditable;
    if ((ev.ctrlKey || ev.metaKey) && (ev.key === 'k' || ev.key === 'K')) { ev.preventDefault(); if (pal && !pal.hidden) closePal(); else openPal(); }
    else if (ev.key === '/' && !typing) { ev.preventDefault(); openPal(); }
  });

  // ---------- Tab dài (≥ 6 khối) → dòng "Đi tới" các khối trong tab, bấm là cuộn tới ----------
  function buildToc() {
    doc.querySelectorAll('main section.tab').forEach(function (tab, ti) {
      var cards = Array.prototype.filter.call(tab.querySelectorAll(':scope > .card, :scope > .grid2 > .card, :scope > div > .card'), function (c) {
        return !c.hidden && c.querySelector('h2') && !c.closest('[hidden]:not(section.tab)');
      });
      var old = tab.querySelector(':scope > .ag-toc');
      if (cards.length < 6) { if (old) old.remove(); return; }
      var nav = old || doc.createElement('div');
      nav.className = 'ag-toc';
      nav.innerHTML = '<select aria-label="Đi tới phần trong trang"><option value="">Đi tới phần… (' + cards.length + ' phần)</option>' + cards.map(function (c, i) {
        if (!c.id) c.id = 'p' + ti + '-' + i;
        var t = (c.querySelector('h2').textContent || '').replace(EMOJI, '').replace(/\s+/g, ' ').trim();
        return '<option value="' + e(c.id) + '">' + e(t.length > 60 ? t.slice(0, 58) + '…' : t) + '</option>';
      }).join('') + '</select>';
      if (!old) tab.insertBefore(nav, tab.firstChild);
    });
  }
  doc.addEventListener('click', function (ev) {
    if (ev.target.closest && ev.target.closest('.tabs')) setTimeout(buildToc, 300);
  });
  doc.addEventListener('change', function (ev) {
    if (!ev.target.closest || !ev.target.closest('.ag-toc')) return;
    var t = doc.getElementById(ev.target.value); ev.target.value = '';
    if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  setTimeout(buildToc, 1500);

  // Biểu đồ cột: kỳ 1–2 ngày không vẽ 1 cột to bằng cả khung
  try { if (window.Chart && Chart.defaults.datasets && Chart.defaults.datasets.bar) Chart.defaults.datasets.bar.maxBarThickness = 56; } catch (x) { /* bỏ qua */ }

  // ---------- Đoạn giải thích dài → 2 dòng + "Tìm hiểu thêm"; "Đang tải…" → thanh chờ, quá lâu thì báo ----------
  var LOADING = /^\s*Đang tải…?\s*$/;
  function polish() {
    doc.querySelectorAll('main .card > p.muted, main .card > p.small, main section > p.muted').forEach(function (p) {
      if (p.dataset.agClamp || p.closest('.ag-desc') || p.querySelector('input,select,button,textarea')) return;
      p.dataset.agClamp = '1';
      if ((p.textContent || '').trim().length < 260) return;
      p.classList.add('ag-clamp');
      var b = doc.createElement('button'); b.type = 'button'; b.className = 'ag-more'; b.textContent = 'Tìm hiểu thêm';
      b.onclick = function () { var c = p.classList.toggle('ag-clamp'); b.textContent = c ? 'Tìm hiểu thêm' : 'Thu gọn'; };
      p.after(b);
    });
    doc.querySelectorAll('main p, main div, main td').forEach(function (el) {
      if (el.children.length || !LOADING.test(el.textContent || '')) { if (el.classList.contains('ag-loading') && !LOADING.test(el.textContent || '')) el.classList.remove('ag-loading', 'ag-slow'); return; }
      if (el.dataset.agWait) return;
      el.dataset.agWait = String(Date.now()); el.classList.add('ag-loading');
      setTimeout(function () {
        if (!el.isConnected || !LOADING.test(el.textContent || '')) return;
        el.classList.remove('ag-loading'); el.classList.add('ag-slow');
        el.innerHTML = 'Phần này tải lâu hơn bình thường (có thể do Google đang giới hạn lượt lấy số). <a href="">Tải lại trang</a>';
      }, 25000);
    });
  }
  var polishT = null;
  new MutationObserver(function () { clearTimeout(polishT); polishT = setTimeout(polish, 250); }).observe(doc.body, { childList: true, subtree: true });
  setTimeout(polish, 300);

  window.UI = Object.assign(window.UI || {}, { icon: ico, compact: compact, search: function () { openPal(); } });

  // Còn bước kết nối chưa xong → dải nhắc trên mọi trang của khách hàng (ẩn được trong phiên). Lấy song song với /api/me
  var START_SKIP = 'agStartOff:' + B, startSkip = false;
  try { startSkip = sessionStorage.getItem(START_SKIP) === '1'; } catch (x) { /* bỏ qua */ }
  // /api/me và /api/start được gửi sớm từ <head> (AGP, xem shell() trong server.js) — trước các lệnh tính nặng của trang
  // (vd. /api/kpi). Máy chủ xử lý lần lượt nên gửi sau sẽ phải chờ trang tính xong → menu hiện trễ / không hiện.
  var AGP = window.AGP || {};
  var wantStart = (B || !AG.agency) && cur !== '/start' && !startSkip;
  var startP = wantStart
    ? (AGP.start || fetch(B + '/api/start')).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }) : Promise.resolve(null);
  var html = doc.documentElement;
  function done() { html.classList.remove('ag-wait'); }
  // Phần quyết định menu trông thế nào — khác thì vẽ lại menu tại chỗ, giống thì giữ menu đã vẽ từ bản nhớ
  function shape(me) {
    return me ? JSON.stringify([me.id, me.name, me.role, me.roleLabel, me.perms, me.pages, me.billing, (me.clients || []).map(function (c) { return [c.prefix, c.name]; }),
      me.saas && [me.saas.kind, me.saas.daysLeft], me.adsQuota && me.adsQuota.blocked && me.adsQuota.kind]) : '';
  }
  function draw(me, redraw) {
    try { render(me, redraw); } catch (x) { if (window.console) console.error(x); }
    applyPerms(me);
  }
  var meKey = ME_KEY + B, cached = null, cachedSt;
  try { var c0 = JSON.parse(sessionStorage.getItem(meKey) || 'null'); if (c0 && c0.me) { cached = c0.me; cachedSt = c0.st; } } catch (x) { /* bỏ qua */ }
  if (cached) { draw(cached); if (cachedSt !== undefined && !startSkip && cur !== '/start') drawStart(cachedSt); done(); }
  function meOf(rp) { return rp.then(function (r) { return r.status === 401 || r.status === 403 ? false : r.ok ? r.json() : null; }); }
  function getMe() { return meOf(fetch('/api/me?ws=' + encodeURIComponent(B.replace(/^\/c\//, '')))); }
  // Lỗi mạng / máy chủ bận (5xx) → thử lại, không để trang mất menu; 401/403 (hết phiên) → bỏ bản nhớ
  function meWithRetry(first) {
    var n = 0;
    function attempt(p) {
      return p.catch(function () { return null; }).then(function (me) {
        if (me === null && n++ < 3) return new Promise(function (ok) { setTimeout(ok, 800 * n); }).then(function () { return attempt(getMe()); });
        return me;
      });
    }
    return attempt(first ? meOf(first) : getMe());
  }
  var meP = meWithRetry(AGP.me);
  // Chờ dải nhắc kết nối tối đa 400 ms để vẽ cùng menu (tránh đẩy thanh tab xuống); chậm hơn thì vẽ menu trước, dải nhắc sau
  function soon(p, ms) { return Promise.race([p, new Promise(function (ok) { setTimeout(function () { ok(undefined); }, ms); })]); }
  meP.then(function (me) {
    if (!me) { if (me === false || !cached) clearMe(); done(); return; }
    if (cached && shape(cached) !== shape(me)) {
      // Quyền / khách hàng / gói đổi từ lần trước → vẽ lại menu tại chỗ (không tải lại trang: sẽ chặn mất lần bấm chuyển trang đang chạy)
      doc.querySelectorAll('.ag-sub, .ag-desc, .ag-rel, .ag-note').forEach(function (x) { x.remove(); });
      draw(me, true); cachedSt = undefined;
    }
    if (cached && me.tasksOpen !== cached.tasksOpen) doc.querySelectorAll('[data-badge="tasks"]').forEach(function (b) { b.textContent = me.tasksOpen ? String(me.tasksOpen) : ''; });
    var save = function (st) { try { sessionStorage.setItem(meKey, JSON.stringify({ me: me, st: startSkip || cur === '/start' ? cachedSt : st })); } catch (x) { /* bỏ qua */ } };
    return soon(startP, cached ? 0 : 400).then(function (st) {
      if (!cached) draw(me);
      done();
      if (st !== undefined) { drawStart(st); save(st); return; }
      // /api/start chậm: menu đã hiện, dải nhắc vẽ khi có
      return startP.then(function (st2) { drawStart(st2); save(st2); });
    });
  }).catch(done);
})();
