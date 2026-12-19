// Phân quyền: vai trò cố định → danh sách quyền; mỗi đường dẫn của hệ thống → 1 quyền cần có.
export const PERMS = {
  'dashboard.view': 'Xem dashboard: chi phí, click ảo, chuyển đổi',
  'leads.view': 'Xem lead (tên, số điện thoại khách)',
  'leads.edit': 'Cập nhật lead: trạng thái, giá trị đơn, ghi chú, thêm lead',
  'leads.export': 'Tải danh sách khách (file CSV, danh sách remarketing)',
  'optimize.view': 'Xem trang Tối ưu: đề xuất, ngân sách, đối thủ, báo cáo AI',
  'ads.edit': 'Thao tác Google Ads: duyệt đề xuất, chặn IP, từ khóa phủ định, quy tắc, ngân sách',
  'ads.approve': 'Duyệt chiến dịch mới (bản nháp Search) trước khi tạo trên Google Ads',
  'convert.view': 'Xem trang Chuyển đổi: sale, phễu, bản đồ click, A/B…',
  'convert.edit': 'Cài đặt Chuyển đổi: chia lead, A/B, nút liên hệ, cuộc gọi, nhập doanh thu',
  settings: 'Cài đặt của khách hàng: mã theo dõi, tài khoản Ads, Telegram, giám sát website, sao lưu',
  'clients.manage': 'Thêm / sửa khách hàng, gửi báo cáo cho khách',
  'tasks.manage': 'Giao việc cho người khác, xem năng suất nhân viên',
  portal: 'Cổng khách hàng: xem kết quả, phí dịch vụ, duyệt đề xuất lớn, gửi yêu cầu',
  system: 'Hệ thống: đăng nhập Google, API key AI, sao lưu, thương hiệu, nhân viên',
  'platform.view': 'Tổng quan hệ thống: chi phí & chỉ số mọi dự án của mọi khách thuê phần mềm và khách agency',
  'group.view': 'Phòng điều hành tập đoàn: tổng chi, doanh thu, kế hoạch, rủi ro theo từng đơn vị',
};
const ALL = Object.keys(PERMS).filter((p) => p !== 'portal' && p !== 'platform.view');

export const ROLES = {
  owner: { label: 'Chủ agency', desc: 'Toàn quyền, gồm quản lý nhân viên và sao lưu.', perms: [...ALL, 'platform.view'] },
  superadmin: { label: 'Superadmin (quản trị hệ thống)', desc: 'Thấy MỌI dự án của mọi khách thuê phần mềm và khách agency, có trang Tổng quan hệ thống để theo dõi chi phí, chỉ số và tối ưu kịp thời. Làm được mọi việc trong từng dự án; không quản lý nhân viên, sao lưu, thanh toán. Chỉ Chủ agency cấp được vai trò này.',
    perms: [...ALL.filter((p) => p !== 'system'), 'platform.view'], allClients: true },
  manager: { label: 'Quản lý', desc: 'Làm mọi việc với các khách hàng được giao, trừ phần hệ thống.', perms: ALL.filter((p) => p !== 'system') },
  ads: { label: 'Nhân viên quảng cáo', desc: 'Xem số liệu, duyệt đề xuất, chặn click ảo, tối ưu chuyển đổi. Không vào Cài đặt, không tải danh sách khách.',
    perms: ['dashboard.view', 'leads.view', 'leads.edit', 'optimize.view', 'ads.edit', 'convert.view', 'convert.edit'] },
  sale: { label: 'Sale', desc: 'Chỉ trang Lead: gọi khách, cập nhật trạng thái, giá trị đơn. Có thể giới hạn chỉ thấy lead được giao cho mình.', perms: ['leads.view', 'leads.edit'] },
  viewer: { label: 'Chỉ xem', desc: 'Xem dashboard, Tối ưu, Chuyển đổi; không sửa gì, không thấy thông tin khách. Hợp để cấp cho chủ doanh nghiệp (khách của agency).',
    perms: ['dashboard.view', 'optimize.view', 'convert.view'] },
  subscriber: { label: 'Khách tự đăng ký (thuê phần mềm)', desc: 'Doanh nghiệp tự đăng ký dùng thử / trả phí: toàn quyền với website của mình, không thấy khách hàng khác, không quản lý agency.',
    perms: ALL.filter((p) => !['system', 'clients.manage', 'tasks.manage', 'group.view'].includes(p)) },
  chairman: { label: 'Chủ tịch / Ban lãnh đạo', desc: 'Xem Phòng điều hành tập đoàn và số liệu mọi đơn vị, duyệt đề xuất lớn. Không vào Cài đặt, không thấy thông tin liên hệ của khách.',
    perms: ['group.view', 'dashboard.view', 'optimize.view', 'convert.view', 'ads.approve'], allClients: true },
  client: { label: 'Khách hàng (cổng riêng)', desc: 'Chủ doanh nghiệp đăng nhập cổng riêng: xem kết quả, báo cáo, phí dịch vụ, duyệt đề xuất tăng ngân sách / tạm dừng, gửi yêu cầu. Không thấy số điện thoại khách, không vào trang làm việc.',
    perms: ['portal'], only: ['/portal', '/api/portal', '/team', '/api/me'] },
};

export const can = (u, perm) => !!u && (perm === 'login' || perm === 'public' || ROLES[u.role]?.perms.includes(perm));
export const canWs = (u, wsId) => !!u && (u.role === 'owner' || ROLES[u.role]?.allClients || u.clients === 'all' || (Array.isArray(u.clients) && u.clients.includes(Number(wsId))));

// Đường dẫn trong 1 khách hàng (đã bỏ tiền tố /c/<tên>) → quyền cần có.
// 'public' = không cần đăng nhập (hoặc tự xác thực bằng khóa riêng); 'login' = chỉ cần đăng nhập.
// Đường dẫn /api lạ → 'system' (mặc định chặn, chỉ chủ dùng được).
export function permFor(method, p, wsId = 0) {
  const GET = method === 'GET' || method === 'HEAD';
  if (p === '/login' || p.startsWith('/api/auth/') || p === '/chart.umd.js') return 'public';
  if (p === '/subscribe' || p === '/api/subscribe' || p.startsWith('/api/subscribe/')) return 'login';
  const page = { '/coach': 'optimize.view', '/': 'dashboard.view', '/dashboard': 'dashboard.view', '/leads': 'leads.view', '/conversions': 'dashboard.view', '/optimize': 'optimize.view', '/convert': 'convert.view', '/growth': 'optimize.view', '/business': 'optimize.view', '/kpi': 'dashboard.view', '/analytics': 'dashboard.view', '/protect': 'dashboard.view', '/seo': 'optimize.view', '/web-audit': 'optimize.view', '/web-audit/report': 'optimize.view', '/zalo': 'convert.view', '/adsplus': 'optimize.view', '/setup': 'optimize.view', '/measure': 'optimize.view', '/start': 'settings', '/campaigns': 'optimize.view', '/connect': 'settings', '/settings': 'settings' };
  if (page[p]) return page[p];
  if (p === '/oauth/start' || p === '/oauth/callback') return 'system';
  if (!p.startsWith('/api/')) return 'public';
  if (p.startsWith('/api/ads-script/')) return 'public';
  if (p === '/api/web-audit') return GET ? 'optimize.view' : 'ads.edit';
  if (p === '/api/summary' || p === '/api/analytics' || p === '/api/analytics.csv') return 'dashboard.view';
  if (p === '/api/web/deep' || p === '/api/web/realtime') return 'dashboard.view';
  if (p === '/api/web/inspect') return 'optimize.view'; // gọi Google kiểm tra 1 URL (tính vào hạn mức Search Console)
  if (p === '/api/ads/deep/goals' || p === '/api/ads/deep/sims' || p === '/api/ads/more') return 'dashboard.view';
  if (p === '/api/ui/ev') return 'login'; // sự kiện dùng app ẩn danh (giai đoạn 5) — ai đăng nhập cũng ghi
  if (p === '/api/today') return 'login'; // tự lọc theo quyền từng việc
  if (p === '/api/actions') return 'login'; // tự lọc theo quyền từng việc
  if (p.startsWith('/api/actions/')) return 'ads.edit'; // hoãn / bỏ qua việc (dùng chung cho cả nhóm)
  if (p.startsWith('/api/fix/')) return GET ? 'optimize.view' : 'ads.edit'; // sửa nhanh: xem trước / áp dụng / hoàn tác
  if (p === '/api/conversions.csv') return 'leads.export'; // có IP → cùng quyền tải danh sách khách
  if (p === '/api/conversions/settings' || p === '/api/conversions/weekly-test') return GET ? 'dashboard.view' : 'ads.edit';
  if (p === '/api/conversions' || /^\/api\/conversions\/\d+$/.test(p)) return GET ? 'dashboard.view' : 'system';
  if (p === '/api/inbox') return 'leads.view';
  if (p === '/api/inbox/mode') return 'settings'; // bật / tạm tắt hộp liên hệ
  if (/^\/api\/inbox\/\d+$/.test(p)) return 'leads.edit';
  if (p === '/api/convcheck/unique' || p === '/api/convcheck/health') return 'dashboard.view';
  if (p === '/api/convcheck' || p.startsWith('/api/convcheck/')) return GET ? 'dashboard.view' : 'settings';
  if (p === '/api/leads.csv' || p === '/api/cv/audience.csv') return 'leads.export';
  if (p === '/api/leads') return GET ? 'leads.view' : 'leads.edit';
  if (/^\/api\/leads\/\d+$/.test(p)) return 'leads.edit';
  if (p === '/api/ai/settings') return 'system';
  if (p === '/api/ai/run') return 'ads.edit';
  if (p.startsWith('/api/rules') || p.startsWith('/api/opt/') || p.startsWith('/api/competitors') || p === '/api/ai') return GET ? 'optimize.view' : 'ads.edit';
  if (p === '/api/ip-blocks') return GET ? 'dashboard.view' : 'ads.edit';
  if (p.startsWith('/api/ip-blocks/')) return 'ads.edit';
  if (p.startsWith('/api/flags/') || p === '/api/negatives' || p === '/api/sync' || p === '/api/monitor/check') return 'ads.edit';
  if (p.startsWith('/api/cv/')) return GET ? 'convert.view' : 'convert.edit';
  if (p.startsWith('/api/growth/')) return GET ? 'optimize.view' : 'ads.edit';
  if (p.startsWith('/api/biz/')) return GET ? 'optimize.view' : 'ads.edit';
  if (p === '/api/protect/scoring/preview') return 'dashboard.view'; // chỉ mô phỏng, không đổi gì
  if (p === '/api/protect' || p.startsWith('/api/protect/')) return GET ? (p === '/api/protect/refund.csv' || p === '/api/protect/retract.csv' || p === '/api/protect/channel-ips.csv' || p === '/api/protect/ips.csv' ? 'ads.edit' : 'dashboard.view') : 'ads.edit';
  if (p === '/api/kpi' || p === '/api/kpi.csv' || p.startsWith('/api/kpi/')) return GET ? 'dashboard.view' : 'ads.edit';
  if (p === '/api/setup/policy' || p === '/api/setup/editor.csv' || p === '/api/setup/structure' || p === '/api/setup/strength' || p === '/api/setup/landing') return 'optimize.view';
  if (/^\/api\/setup\/drafts\/\d+\/(approve|reject)$/.test(p)) return 'ads.approve'; // duyệt / trả lại bản nháp chiến dịch: quyền riêng, kiểm ở máy chủ
  if (p === '/api/setup' || p.startsWith('/api/setup/')) return GET ? 'optimize.view' : 'ads.edit';
  if (p === '/api/coach' || p.startsWith('/api/coach/')) return GET ? 'optimize.view' : (p === '/api/coach/remind' || p === '/api/coach/leads') ? 'settings' : 'ads.edit';
  if (p === '/api/campaigns' || p.startsWith('/api/campaigns/')) return GET ? 'optimize.view' : 'ads.edit';
  if (p === '/api/adsplus/settings') return 'settings';
  if (p === '/api/adsplus' || p.startsWith('/api/adsplus/')) return GET ? 'optimize.view' : 'ads.edit';
  if (p === '/api/open/requests' || p.startsWith('/api/open/requests/')) return GET ? 'optimize.view' : 'ads.edit'; // yêu cầu sửa của trợ lý AI chờ người duyệt
  if (p === '/api/open' || p.startsWith('/api/open/')) return 'settings';
  if (p.startsWith('/api/channels/')) return 'settings';
  if (p === '/api/privacy' || p.startsWith('/api/privacy/')) return 'settings';
  if (p === '/api/ingest-key' || p === '/api/ingest-key/rotate') return 'settings';
  if (p === '/api/ads-changes') return 'optimize.view';
  if (p === '/api/hook-signing') return 'settings';
  if (p === '/api/telegram/token' || p === '/api/google/disconnect' || p === '/api/account') return 'system';
  if (p === '/api/telegram/disconnect' && !wsId) return 'system';
  if (p === '/api/zrot/check' || p === '/api/zrot/simulate') return 'convert.view'; // chỉ kiểm tra / mô phỏng, không đổi gì
  if (p === '/api/zrot' || p.startsWith('/api/zrot/')) return GET ? 'convert.view' : 'convert.edit';
  if (p.startsWith('/api/zalo')) return 'settings';
  if (p === '/api/start') return 'dashboard.view';
  if (p === '/api/ads-quota' || p.startsWith('/api/ads-quota/')) return 'system'; // hạn mức toàn dự án Google Cloud: chỉ Chủ agency / Hệ thống
  if (p.startsWith('/api/settings') || p.startsWith('/api/discover/') || p.startsWith('/api/ads/') || p.startsWith('/api/telegram/') || p === '/api/script-key/rotate') return 'settings';
  return 'system';
}

// Đường dẫn cấp agency (không thuộc khách hàng nào)
export function rootPermFor(method, p) {
  if (p === '/team' || p === '/api/me' || p.startsWith('/api/me/')) return 'login';
  if (p === '/portal' || p.startsWith('/api/portal')) return 'portal';
  if (p === '/tasks' || p === '/api/tasks' || p.startsWith('/api/tasks/')) return 'login'; // tự lọc theo người
  if (p === '/api/time' || p.startsWith('/api/time/')) return 'login'; // ghi giờ công của chính mình
  if (p === '/chairman' || p.startsWith('/api/chairman')) return 'group.view';
  if (p === '/assets' || p.startsWith('/api/assets')) return 'group.view'; // sửa: server kiểm tra thêm chủ tài khoản / quản lý khách
  if (p === '/exec' || p.startsWith('/api/exec')) return 'clients.manage';
  if (p === '/mcc' || p.startsWith('/api/mcc')) return 'clients.manage'; // mcc.js kiểm tra thêm: chủ / quản lý toàn bộ khách
  if (p === '/saas' || p.startsWith('/api/saas')) return 'system';
  if (p === '/platform' || p.startsWith('/api/platform')) return 'platform.view';
  if (p === '/billing' || p.startsWith('/api/billing')) return 'system';
  if (p === '/ads-quota' || p === '/api/ads-quota/accounts') return 'system'; // trang hạn mức Google Ads API (cả dự án Google Cloud)
  if (p === '/clients' || p.startsWith('/api/clients') || p === '/status' || p.startsWith('/api/status') || p === '/audits' || p.startsWith('/api/audits')) return 'clients.manage';
  if (p.startsWith('/api/agency') || p.startsWith('/api/backup') || p.startsWith('/api/users') || p === '/api/audit') return 'system';
  return null; // không phải đường dẫn cấp agency
}

// Trang đầu tiên được phép vào
export function homePage(u) {
  if (u?.role === 'client') return '/portal';
  if (u?.role === 'chairman') return '/chairman';
  for (const [perm, path] of [['dashboard.view', '/'], ['leads.view', '/leads'], ['optimize.view', '/optimize'], ['convert.view', '/convert']]) if (can(u, perm)) return path;
  return null;
}

// Nhật ký: đường dẫn → việc đã làm
const ACTIONS = [
  [/^\/api\/leads\/\d+$/, 'Cập nhật lead'], [/^\/api\/leads$/, 'Thêm lead'],
  [/^\/api\/rules\/\d+\/approve$/, 'Duyệt đề xuất Google Ads'], [/^\/api\/rules\/\d+\/reject$/, 'Bỏ qua đề xuất'],
  [/^\/api\/coach\/done$/, 'Đánh dấu việc trong tuần'], [/^\/api\/coach\/remind$/, 'Nhắc trợ lý tuần qua Telegram'], [/^\/api\/coach\/leads$/, 'Bật / tắt dùng số liệu lead'], [/^\/api\/campaigns\/\d+\/act$/, 'Tạm dừng / bật / đổi ngân sách chiến dịch'], [/^\/api\/campaigns\/\d+\/settings$/, 'Sửa tên / ngày chiến dịch'], [/^\/api\/campaigns\/\d+\/remove$/, 'Xoá chiến dịch trên Google Ads'], [/^\/api\/campaigns\/\d+\/adgroups$/, 'Thêm nhóm quảng cáo vào chiến dịch'], [/^\/api\/campaigns\/keywords\/bid$/, 'Đổi giá thầu từ khoá'], [/^\/api\/campaigns\/\d+\/bidding$/, 'Đổi chiến lược giá thầu chiến dịch'], [/^\/api\/campaigns\/ads\/edit$/, 'Sửa mẫu quảng cáo'], [/^\/api\/campaigns\/keywords\/remove$/, 'Xoá từ khoá'], [/^\/api\/campaigns\/account\/callouts/, 'Sửa chú thích cấp tài khoản'], [/^\/api\/campaigns\/account\/conversions$/, 'Tạo chuyển đổi trang web'], [/^\/api\/campaigns\/\d+\/ai$/, 'AI phân tích chiến dịch'], [/^\/api\/campaigns\/ai\/\d+\/apply$/, 'Áp dụng đề xuất AI cho chiến dịch'],
  [/^\/api\/setup\/create$/, 'Tạo chiến dịch mới (tạm dừng)'], [/^\/api\/setup\/drafts\/\d+\/approve$/, 'Duyệt bản nháp chiến dịch Search'], [/^\/api\/setup\/drafts\/\d+\/reject$/, 'Trả lại bản nháp chiến dịch Search'], [/^\/api\/setup\/drafts\/\d+\/create$/, 'Tạo chiến dịch Search (TẠM DỪNG) từ bản nháp đã duyệt'], [/^\/api\/setup\/drafts\/\d+\/validate$/, 'Kiểm tra bản nháp với Google Ads'], [/^\/api\/setup\/drafts(\/\d+)?(\/submit)?$/, 'Lưu / gửi duyệt bản nháp chiến dịch Search'], [/^\/api\/setup\/launch$/, 'Bật chiến dịch mới'], [/^\/api\/setup\/assets$/, 'Thêm tiện ích quảng cáo'], [/^\/api\/setup\/audit\/fix$/, 'Sửa cài đặt chiến dịch'], [/^\/api\/setup\/profile$/, 'Sửa hồ sơ dựng chiến dịch'],
  [/^\/api\/adsplus\/conv-fix$/, 'Đổi hành động chuyển đổi (Phụ / đếm Một lần) trên Google Ads'], [/^\/api\/adsplus\/settings$/, 'Cài đặt Ads nâng cao (EC for Leads, Customer Match)'], [/^\/api\/adsplus\/negatives/, 'Sửa danh sách phủ định chung'], [/^\/api\/adsplus\/ideas\/add$/, 'Thêm từ khóa từ Keyword Planner'],
  [/^\/api\/adsplus\/assets\/\d+\/rewrite$/, 'AI viết lại tiêu đề / mô tả yếu'], [/^\/api\/adsplus\/cm$/, 'Gửi danh sách khách đã mua (Customer Match)'], [/^\/api\/adsplus\/kw-tracking$/, 'Gắn / gỡ từ khóa trong link quảng cáo'], [/^\/api\/adsplus\/recs\/apply$/, 'Áp dụng gợi ý của Google'], [/^\/api\/adsplus\/recs\/dismiss$/, 'Bỏ qua gợi ý của Google'], [/^\/api\/adsplus\/experiments\/\d+\/promote$/, 'Áp dụng bản thử nghiệm vào chiến dịch'], [/^\/api\/adsplus\/experiments\/\d+\/end$/, 'Kết thúc thử nghiệm chiến dịch'], [/^\/api\/adsplus\/experiments$/, 'Tạo thử nghiệm chiến dịch'], [/^\/api\/adsplus\//, 'Ads nâng cao'],
  [/^\/api\/settings\/campaigns$/, 'Chọn chiến dịch thuộc dự án'], [/^\/api\/rules\/config$/, 'Sửa quy tắc tự động'], [/^\/api\/rules\/check$/, 'Kiểm tra quy tắc'],
  [/^\/api\/flags\/.+\/approve$/, 'Chặn IP'], [/^\/api\/flags\/.+\/(reject|reset)$/, 'Bỏ chặn / bỏ qua IP'],
  [/^\/api\/ip-blocks\/unblock$/, 'Bỏ chặn IP trên Google Ads'], [/^\/api\/ip-blocks\/queue\/\d+\/cancel$/, 'Huỷ bỏ chặn IP'], [/^\/api\/ip-blocks\/rotate$/, 'Bật/tắt tự xoay vòng IP'], [/^\/api\/ip-blocks\/unblock-all$/, 'Bỏ chặn TẤT CẢ IP trên Google Ads'], [/^\/api\/saas\/config$/, 'Sửa cài đặt bán phần mềm (gói, thanh toán)'], [/^\/api\/saas\/orders\/[\w-]+\/paid$/, 'Xác nhận đã nhận tiền thuê phần mềm'], [/^\/api\/saas\/extend$/, 'Gia hạn thêm ngày cho khách thuê'], [/^\/api\/rules\/nl\/apply$/, 'Áp dụng quy tắc viết bằng lời'], [/^\/api\/open\/(enable|rotate|disable)$/, 'Bật / đổi / tắt khoá dữ liệu (MCP, Google Sheets)'], [/^\/api\/protect\/settings$/, 'Đổi cài đặt Bảo vệ nâng cao'], [/^\/api\/protect\/preset$/, 'Áp dụng mẫu bảo vệ theo ngành'], [/^\/api\/protect\/scoring$/, 'Đổi ngưỡng & bộ điểm click ảo'], [/^\/api\/protect\/retract-done$/, 'Đánh dấu đã rút chuyển đổi'], [/^\/api\/protect\/social\/(save|create)$/, 'Đổi tự loại trừ click ảo trên Meta / TikTok'], [/^\/api\/negatives$/, 'Thêm từ khóa phủ định'], [/^\/api\/sync$/, 'Đồng bộ Google'],
  [/^\/api\/opt\/budget$/, 'Sửa ngân sách tháng'], [/^\/api\/opt\/rsa\/\d+\/push$/, 'Đẩy mẫu quảng cáo lên Google Ads'], [/^\/api\/opt\/rsa/, 'Mẫu quảng cáo AI'],
  [/^\/api\/opt\/health/, 'Kiểm tra link quảng cáo'], [/^\/api\/opt\/changes\/.+\/revert$/, 'Hoàn tác thay đổi Google Ads'], [/^\/api\/opt\/watch\/check$/, 'Kiểm tra bất thường'], [/^\/api\/opt\/watch$/, 'Cài đặt cảnh báo bất thường'], [/^\/api\/competitors/, 'Dữ liệu đối thủ'], [/^\/api\/ai\/run$/, 'Chạy phân tích AI'],
  [/^\/api\/biz\/settings$/, 'Sửa mục tiêu / biên lợi nhuận'], [/^\/api\/biz\/allocation\/apply$/, 'Đề xuất chia lại ngân sách'], [/^\/api\/biz\/experiments/, 'Sổ thí nghiệm'],
  [/^\/api\/biz\/plan\/tasks$/, 'Giao việc từ kế hoạch 90 ngày'], [/^\/api\/biz\/plan$/, 'Lập kế hoạch 90 ngày'], [/^\/api\/biz\//, 'Cập nhật Kinh doanh'],
  [/^\/api\/channels\/connect$/, 'Kết nối Facebook / TikTok Ads'], [/^\/api\/channels\/import$/, 'Nhập số liệu kênh khác'], [/^\/api\/channels\/sync$/, 'Đồng bộ kênh khác'],
  [/^\/api\/privacy\/erase$/, 'XOÁ dữ liệu cá nhân theo yêu cầu'], [/^\/api\/privacy\/find$/, 'Tìm dữ liệu cá nhân'], [/^\/api\/privacy\//, 'Cài đặt dữ liệu cá nhân'],
  [/^\/api\/exec\/config$/, 'Cài đặt điều hành (đơn giá giờ, bản tin)'], [/^\/api\/exec\/digest\/test$/, 'Gửi thử bản tin CEO'], [/^\/api\/time\/\d+\/delete$/, 'Xoá giờ công'], [/^\/api\/time$/, 'Ghi giờ công'],
  [/^\/api\/growth\/add-keyword$/, 'Thêm từ khóa (Cơ hội)'], [/^\/api\/growth\/watch$/, 'Theo dõi giảm thầu từ khóa'], [/^\/api\/growth\/task$/, 'Giao việc từ Cơ hội'], [/^\/api\/growth\//, 'Cập nhật Cơ hội'],
  [/^\/api\/cv\/sales/, 'Cài đặt sale'], [/^\/api\/cv\/values/, 'Giá trị chuyển đổi'], [/^\/api\/cv\/ab/, 'Thử nghiệm A/B'], [/^\/api\/cv\/widget/, 'Nút liên hệ'],
  [/^\/api\/cv\/calls/, 'Theo dõi cuộc gọi'], [/^\/api\/cv\/revenue/, 'Nhập doanh thu'], [/^\/api\/cv\//, 'Cài đặt Chuyển đổi'],
  [/^\/api\/zrot\/config$/, 'Sửa cách chia khách Zalo cho sale'], [/^\/api\/zalo/, 'Cài đặt Zalo'], [/^\/api\/actions\/hide$/, 'Hoãn / bỏ qua việc cần làm'], [/^\/api\/actions\/unhide-all$/, 'Hiện lại việc đã hoãn'], [/^\/api\/settings/, 'Sửa cài đặt'], [/^\/api\/telegram\/diagnose$/, 'Kiểm tra kết nối Telegram'], [/^\/api\/telegram\/webhook$/, 'Nối lại nút bấm Telegram'], [/^\/api\/status\/\d+\/tg-chat$/, 'Đổi nhóm Telegram của dự án'], [/^\/api\/telegram\/route\/add$/, 'Thêm nhóm Telegram'], [/^\/api\/telegram\/invite$/, 'Tạo link nhận tin Telegram cho khách'], [/^\/api\/telegram\/route\/save$/, 'Sửa loại thông báo nhóm Telegram'], [/^\/api\/telegram\/route\/remove$/, 'Xoá nhóm Telegram'], [/^\/api\/telegram\/route\/test$/, 'Gửi thử nhóm Telegram'], [/^\/api\/telegram\//, 'Cài đặt Telegram'], [/^\/api\/script-key/, 'Đổi khóa Ads Script'], [/^\/api\/ads\//, 'Tạo hành động chuyển đổi'],
  [/^\/api\/status\/\d+\/tg-test$/, 'Gửi Telegram thử'], [/^\/api\/status\/\d+\/owner$/, 'Chọn người phụ trách khách'], [/^\/api\/clients\/\d+\/send-report$/, 'Gửi báo cáo cho khách'], [/^\/api\/clients\/\d+$/, 'Sửa khách hàng'], [/^\/api\/clients$/, 'Thêm khách hàng'],
  [/^\/api\/mcc\/\d+\/project$/, 'Tạo dự án từ tài khoản MCC'], [/^\/api\/mcc\/refresh$/, 'Quét tài khoản MCC'], [/^\/api\/agency/, 'Sửa thương hiệu / email'], [/^\/api\/backup\/restore$/, 'KHÔI PHỤC dữ liệu'], [/^\/api\/backup\/run$/, 'Sao lưu'], [/^\/api\/backup/, 'Cài đặt sao lưu'],
  [/^\/api\/portal\/\d+\/approve\/\d+$/, 'Khách duyệt đề xuất'], [/^\/api\/portal\/\d+\/reject\/\d+$/, 'Khách từ chối đề xuất'], [/^\/api\/portal\/\d+\/request$/, 'Khách gửi yêu cầu'],
  [/^\/api\/audits\/\d+\/delete$/, 'Xoá báo cáo audit'], [/^\/api\/audits$/, 'Tạo báo cáo audit khách tiềm năng'],
  [/^\/api\/tasks\/config$/, 'Cài đặt giao việc'], [/^\/api\/tasks\/\d+\/delete$/, 'Xoá / huỷ việc'], [/^\/api\/tasks\/\d+$/, 'Cập nhật việc'], [/^\/api\/tasks$/, 'Giao việc'],
  [/^\/api\/billing\/.*paid/, 'Đánh dấu đã thu phí'], [/^\/api\/billing/, 'Cài đặt phí dịch vụ'],
  [/^\/api\/users\/\d+\/delete$/, 'Xoá nhân viên'], [/^\/api\/users/, 'Thêm / sửa nhân viên'], [/^\/api\/me\/password$/, 'Đổi mật khẩu'],
  [/^\/api\/ai\/settings$/, 'Cài đặt AI'], [/^\/api\/google\/disconnect$/, 'Ngắt kết nối Google'], [/^\/api\/account$/, 'Đổi tài khoản chủ'],
];
// Đường dẫn chưa có tên → "Thao tác khác" kèm nhóm trang, không hiện nguyên đường dẫn API
export const actionLabel = (p) => { const f = ACTIONS.find(([re]) => re.test(p)); if (f) return f[1]; const g = String(p).replace(/^\/c\/[a-z0-9-]+/, '').split('/')[2] || ''; return `Thao tác khác${g ? ` (${g})` : ''}`; };
