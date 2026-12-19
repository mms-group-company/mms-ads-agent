// 📐 Chỉ số Digital Marketing của từng khách hàng.
// Bộ chỉ số đầy đủ theo phễu: Tiếp cận → Thu hút → Chuyển đổi → Bán hàng → Doanh thu & lợi nhuận → Sức khỏe kỹ thuật.
// Mỗi chỉ số có: giá trị kỳ này, kỳ so sánh, xu hướng 8 tuần, mục tiêu (Sếp đặt hoặc mức khuyến nghị), trạng thái,
// giải thích "là gì / tính thế nào / bao nhiêu là tốt / làm sao cải thiện". Thêm cây chỉ số (vì sao tăng/giảm) và cảnh báo Telegram.
// Chỉ dùng số tổng hợp — không đọc tên, số điện thoại hay email của khách.
import { CLICK_KEY, FLAG_JOIN } from './fraud.js';
import { config } from './config.js';
import { makeRange, compareRange, vnDate } from './range.js';
import { makeCvr } from './cvr.js';
import { MODS } from './cro5/index.js';
import { readSales } from './sales.js';
import { readCalls } from './calls.js';
import { DEFAULT_WIDGET } from './cro.js';
import { trackedCost } from './tracking.js';

const DAY = 86400_000;
const AD = '(gclid IS NOT NULL OR gbraid IS NOT NULL OR wbraid IS NOT NULL)';
const LEAD_OK = "quality IN ('ok','suspect') AND status != 'junk'";
const div = (a, b) => (a == null || !b ? null : a / b);
const addDays = (d, n) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().replace(/\s+/g, ' ');
const nf = (v, d = 0) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: d }).format(v);

export const GROUPS = {
  reach: { label: 'Tiếp cận', icon: '📣', hint: 'Có bao nhiêu người nhìn thấy thương hiệu' },
  engage: { label: 'Thu hút', icon: '👆', hint: 'Người xem có bấm vào và ở lại website không' },
  convert: { label: 'Chuyển đổi', icon: '🎯', hint: 'Lượt vào web biến thành khách tiềm năng' },
  sales: { label: 'Bán hàng', icon: '🤝', hint: 'Khách tiềm năng được chăm sóc và chốt đơn' },
  money: { label: 'Doanh thu & lợi nhuận', icon: '💰', hint: 'Quảng cáo có sinh lời thật không' },
  health: { label: 'Sức khỏe kỹ thuật', icon: '🛠️', hint: 'Website, quảng cáo và đo lường có chạy đúng không' },
};

// fmt: int | num1 | money | pct | x (lần) | min (phút) | days | ms
// lower: true = càng thấp càng tốt, false = càng cao càng tốt, null = chỉ để theo dõi
// def: mức khuyến nghị chung khi Sếp chưa đặt mục tiêu ({min} / {max}); hàm nhận (cfg) nếu phụ thuộc biên lãi
// state: 'snap' = số hiện tại (không theo khoảng ngày)
const M = [
  // ---- Tiếp cận ----
  { id: 'impressions', g: 'reach', label: 'Lượt hiển thị quảng cáo', fmt: 'int', lower: false, src: 'ads',
    what: 'Số lần quảng cáo Google xuất hiện trước mắt người dùng.', formula: 'Tổng hiển thị của mọi chiến dịch Google Ads',
    good: 'Không có mức chuẩn — quan trọng là xu hướng và có đi kèm click/khách hay không.', improve: 'Tăng ngân sách chiến dịch bị giới hạn, mở rộng từ khóa/vùng, nâng điểm chất lượng để thắng đấu giá.' },
  { id: 'cpm', g: 'reach', label: 'Chi phí / 1.000 hiển thị (CPM)', fmt: 'money', lower: true, src: 'ads',
    what: 'Tiền phải trả để quảng cáo hiện 1.000 lần.', formula: 'Chi phí ÷ Hiển thị × 1.000',
    good: 'Search thường cao (vì khách đang có nhu cầu), Display/Video thấp hơn. So với chính mình theo thời gian.', improve: 'CPM tăng đột ngột = cạnh tranh tăng hoặc nhắm quá hẹp. Xem 🎯 Tối ưu → Đối thủ.' },
  { id: 'search_is', g: 'reach', label: 'Tỉ lệ hiển thị (Search)', fmt: 'pct', lower: false, src: 'is', def: { min: 0.5 },
    what: 'Trong số lần khách tìm đúng từ khóa của mình, quảng cáo được hiện bao nhiêu phần trăm.', formula: 'Hiển thị ÷ Số lần đủ điều kiện hiển thị (Google tính)',
    good: 'Trên 50% là ổn; từ khóa thương hiệu nên trên 90%.', improve: 'Xem 2 chỉ số "mất do ngân sách" và "mất do thứ hạng" bên dưới để biết nên tăng tiền hay tăng chất lượng.' },
  { id: 'lost_budget', g: 'reach', label: 'Mất hiển thị do ngân sách', fmt: 'pct', lower: true, src: 'is', def: { max: 0.1 },
    what: 'Phần trăm lượt hiển thị bị mất vì hết tiền trong ngày.', formula: 'Search lost IS (budget) — Google tính',
    good: 'Dưới 10%. Cao mà chi phí/khách đang tốt = đang bỏ lỡ khách rẻ.', improve: 'Tăng ngân sách chiến dịch hiệu quả, hoặc chuyển tiền từ chiến dịch kém (💼 Kinh doanh → Chia ngân sách).' },
  { id: 'lost_rank', g: 'reach', label: 'Mất hiển thị do thứ hạng', fmt: 'pct', lower: true, src: 'is', def: { max: 0.3 },
    what: 'Phần trăm hiển thị bị mất vì giá thầu hoặc chất lượng quảng cáo thấp.', formula: 'Search lost IS (rank) — Google tính',
    good: 'Dưới 30%.', improve: 'Viết quảng cáo sát từ khóa hơn, cải thiện trang đích, tách nhóm quảng cáo, tăng thầu cho từ khóa ra khách.' },
  { id: 'top_is', g: 'reach', label: 'Tỉ lệ hiện ở đầu trang', fmt: 'pct', lower: false, src: 'is',
    what: 'Phần trăm lượt hiển thị nằm trên kết quả tự nhiên.', formula: 'Search top IS — Google tính',
    good: 'Trên 60% cho từ khóa chính; vị trí đầu trang thường có tỉ lệ nhấp cao gấp nhiều lần.', improve: 'Nâng điểm chất lượng (liên quan, trang đích) trước khi nâng thầu.' },
  { id: 'abs_top_is', g: 'reach', label: 'Tỉ lệ hiện ở vị trí số 1', fmt: 'pct', lower: false, src: 'is',
    what: 'Phần trăm lượt hiển thị quảng cáo đứng đầu tiên, trên cùng trang.', formula: 'Search absolute top IS — Google tính',
    good: 'Từ khóa thương hiệu nên trên 80%; từ khóa chung 20–40% là hợp lý về chi phí.', improve: 'Chỉ đẩy vị trí số 1 cho từ khóa ra đơn tốt; còn lại vị trí 2–3 thường rẻ hơn mà vẫn đủ khách.' },
  { id: 'sov', g: 'reach', label: 'Thị phần hiển thị so với đối thủ', fmt: 'pct', lower: false, src: 'auction', state: 'snap',
    what: 'Trong tổng tỉ lệ hiển thị của mình và các đối thủ cùng đấu giá, phần của mình chiếm bao nhiêu.', formula: 'Tỉ lệ hiển thị của mình ÷ Tổng tỉ lệ hiển thị (mình + đối thủ) — kỳ thông tin đấu giá mới nhất',
    good: 'Càng cao càng tốt; theo dõi khi có đối thủ mới tăng mạnh.', improve: 'Xem 🎯 Tối ưu → Đối thủ; tăng ngân sách/chất lượng ở từ khóa bị lấn.' },
  { id: 'brand_impr', g: 'reach', label: 'Lượt tìm tên thương hiệu (Google)', fmt: 'int', lower: false, src: 'brand',
    what: 'Số lần website hiện khi người dùng gõ tên thương hiệu trên Google — thước đo độ nhận biết thương hiệu.', formula: 'Hiển thị Search Console của cụm từ chứa tên thương hiệu',
    good: 'Tăng đều = thương hiệu được biết đến nhiều hơn (nhờ quảng cáo, mạng xã hội, truyền miệng).', improve: 'Chạy thêm quảng cáo nhận diện (Video, Facebook), PR, đánh giá Google Maps.' },
  { id: 'org_impressions', g: 'reach', label: 'Hiển thị tự nhiên (SEO)', fmt: 'int', lower: false, src: 'gsc',
    what: 'Số lần website hiện trong kết quả Google không mất tiền.', formula: 'Tổng hiển thị Search Console',
    good: 'Tăng đều theo thời gian = SEO đang tốt lên.', improve: 'Viết thêm nội dung cho cụm từ đang ra khách từ quảng cáo (🔎 Cơ hội → Quảng cáo × SEO).' },
  { id: 'org_position', g: 'reach', label: 'Vị trí trung bình tự nhiên', fmt: 'num1', lower: true, src: 'gsc',
    what: 'Thứ hạng trung bình của website trên Google (1 = đầu tiên).', formula: 'Vị trí bình quân theo hiển thị (Search Console)',
    good: 'Dưới 10 = trang 1. Dưới 3 là rất tốt.', improve: 'Tối ưu tiêu đề, nội dung, tốc độ trang và liên kết nội bộ.' },

  // ---- Thu hút ----
  { id: 'clicks', g: 'engage', label: 'Click quảng cáo', fmt: 'int', lower: false, src: 'ads',
    what: 'Số lần người dùng bấm vào quảng cáo.', formula: 'Tổng click Google Ads', good: 'Theo xu hướng và mục tiêu khách.', improve: 'Tăng hiển thị hoặc tăng CTR.' },
  { id: 'ctr', g: 'engage', label: 'Tỉ lệ nhấp (CTR)', fmt: 'pct', lower: false, src: 'ads',
    what: 'Trong 100 lần quảng cáo hiện, bao nhiêu lần được bấm.', formula: 'Click ÷ Hiển thị',
    good: 'Search: 4–8% là bình thường, trên 10% là tốt. Display/PMax: dưới 1% là bình thường.', improve: 'Đưa từ khóa vào tiêu đề, thêm giá/ưu đãi, thêm tiện ích (sitelink, gọi), loại từ khóa không liên quan.' },
  { id: 'cpc', g: 'engage', label: 'Giá mỗi click (CPC)', fmt: 'money', lower: true, src: 'ads',
    what: 'Trung bình mỗi lần khách bấm vào quảng cáo tốn bao nhiêu tiền.', formula: 'Chi phí ÷ Click',
    good: 'Tùy ngành. Quan trọng hơn: chi phí mỗi khách có đạt không.', improve: 'Nâng điểm chất lượng, thêm từ khóa phủ định, tránh giờ/thiết bị đắt mà không ra khách.' },
  { id: 'org_clicks', g: 'engage', label: 'Click tự nhiên (SEO)', fmt: 'int', lower: false, src: 'gsc',
    what: 'Số lần người dùng bấm vào website từ kết quả Google không mất tiền.', formula: 'Tổng click Search Console', good: 'Tăng đều theo thời gian.', improve: 'Viết lại tiêu đề/mô tả trang cho hấp dẫn, nâng thứ hạng.' },
  { id: 'org_ctr', g: 'engage', label: 'Tỉ lệ nhấp tự nhiên', fmt: 'pct', lower: false, src: 'gsc',
    what: 'Tỉ lệ người thấy website trên Google rồi bấm vào.', formula: 'Click tự nhiên ÷ Hiển thị tự nhiên', good: 'Trên 3% là ổn (phụ thuộc vị trí).', improve: 'Tiêu đề trang có từ khóa + lợi ích rõ ràng.' },
  { id: 'visits', g: 'engage', label: 'Lượt vào website', fmt: 'int', lower: false, src: 'site',
    what: 'Tổng lượt truy cập website (đã bỏ bot và click ảo).', formula: 'Đếm phiên truy cập mã theo dõi ghi nhận', good: 'Theo xu hướng.', improve: 'Tăng quảng cáo, SEO, mạng xã hội.' },
  { id: 'click_match', g: 'engage', label: 'Click về tới website', fmt: 'pct', lower: false, src: 'site', def: { min: 0.7 },
    what: 'Trong số click quảng cáo, bao nhiêu phần trăm thật sự mở được website.', formula: 'Lượt vào web từ quảng cáo ÷ Click quảng cáo',
    good: 'Trên 70%. Thấp = trang tải chậm, khách thoát trước khi trang hiện, mã theo dõi lỗi, hoặc click ảo.', improve: 'Tăng tốc trang (ảnh nhẹ, ít script), kiểm tra mã theo dõi ở 🔎 Cơ hội → Đo lường.' },
  { id: 'bounce', g: 'engage', label: 'Tỉ lệ thoát nhanh', fmt: 'pct', lower: true, src: 'site', def: { max: 0.55 },
    what: 'Phần trăm lượt vào chỉ xem 1 trang, ở lại dưới 10 giây và không cuộn.', formula: 'Lượt thoát nhanh ÷ Lượt vào web',
    good: 'Dưới 40% là tốt, trên 60% là báo động.', improve: 'Nội dung đầu trang phải khớp quảng cáo, có giá/ưu đãi, nút gọi rõ ràng (📈 Chuyển đổi).' },
  { id: 'engaged_rate', g: 'engage', label: 'Tỉ lệ tương tác (GA4)', fmt: 'pct', lower: false, src: 'ga4', def: { min: 0.5 },
    what: 'Phần trăm phiên có tương tác thật theo GA4 (ở lại > 10 giây, xem ≥ 2 trang hoặc có chuyển đổi).', formula: 'Phiên có tương tác ÷ Tổng phiên (GA4)',
    good: 'Trên 60% là tốt.', improve: 'Như tỉ lệ thoát nhanh.' },
  { id: 'avg_time', g: 'engage', label: 'Thời gian trung bình trên web', fmt: 'sec', lower: false, src: 'site',
    what: 'Trung bình một lượt vào ở lại website bao lâu.', formula: 'Tổng thời gian ÷ Lượt vào web', good: 'Trên 45 giây là có đọc nội dung.', improve: 'Nội dung rõ ràng, hình ảnh thật, đánh giá khách hàng.' },
  { id: 'pages_per', g: 'engage', label: 'Số trang xem mỗi lượt', fmt: 'num1', lower: false, src: 'site',
    what: 'Trung bình mỗi lượt vào xem bao nhiêu trang.', formula: 'Tổng lượt xem trang ÷ Lượt vào web', good: 'Trên 2 là khách có tìm hiểu thêm. Trang đích 1 trang thì không cần cao.', improve: 'Liên kết sang trang bảng giá, đánh giá, câu hỏi thường gặp.' },
  { id: 'returning', g: 'engage', label: 'Khách quay lại web', fmt: 'pct', lower: null, src: 'site',
    what: 'Phần trăm người vào website từ 2 lần trở lên trong kỳ.', formula: 'Người vào ≥ 2 lần ÷ Số người vào web', good: 'Dịch vụ cân nhắc lâu (nha khoa, bất động sản) thường 15–30%. Cao = khách đang so sánh, nên có remarketing.', improve: 'Bật danh sách remarketing (📈 Chuyển đổi), ưu đãi cho khách quay lại.' },
  { id: 'lcp_ms', g: 'engage', label: 'Tốc độ tải thật trên máy khách', fmt: 'ms', lower: true, src: 'speed', def: { max: 2500 },
    what: 'Thời gian (trung vị) từ lúc khách bấm vào đến khi phần nội dung chính của trang hiện ra, đo ngay trên điện thoại / máy tính của khách thật.', formula: 'Trung vị LCP của lượt vào trang đầu tiên',
    good: 'Dưới 2,5 giây là tốt (chuẩn Google); trên 4 giây là chậm, khách bỏ đi nhiều.', improve: 'Nén ảnh, bỏ plugin/chat/pixel thừa, hosting gần Việt Nam; xem 🔬 Tối ưu chuyển đổi → Tốc độ tải.' },
  { id: 'slow_load', g: 'engage', label: 'Lượt vào tải chậm (trên 4 giây)', fmt: 'pct', lower: true, src: 'speed', def: { max: 0.2 },
    what: 'Phần trăm lượt vào phải chờ trên 4 giây mới thấy nội dung chính.', formula: 'Lượt vào có LCP > 4 giây ÷ Lượt vào đo được tốc độ',
    good: 'Dưới 10% là tốt.', improve: 'Ưu tiên tăng tốc trang đích nhiều lượt vào nhất, nhất là trên điện thoại.' },
  { id: 'cost_per_read', g: 'engage', label: 'Chi phí mỗi lượt xem kỹ', fmt: 'money', lower: true, src: 'site',
    what: 'Tiền quảng cáo bỏ ra cho mỗi lượt vào từ quảng cáo mà khách thật sự đọc trang (cuộn quá nửa hoặc ở lại ≥ 30 giây).', formula: 'Chi phí Google Ads ÷ Lượt vào từ quảng cáo có xem kỹ',
    good: 'Càng thấp càng tốt; tăng mạnh mà giá click không tăng = từ khóa / vị trí mang về người không quan tâm.', improve: 'Loại từ khóa "tìm hiểu / tìm việc", khớp tiêu đề quảng cáo với nội dung đầu trang.' },
  { id: 'mobile_share', g: 'engage', label: 'Tỉ lệ khách dùng điện thoại', fmt: 'pct', lower: null, src: 'site',
    what: 'Phần trăm lượt vào từ điện thoại.', formula: 'Lượt vào bằng điện thoại ÷ Lượt vào web', good: 'Chỉ để theo dõi — cao thì trang phải đẹp và nhanh trên điện thoại.', improve: 'Kiểm tra trang trên điện thoại, nút gọi/Zalo dễ bấm.' },
  { id: 'invalid_rate', g: 'engage', label: 'Click không hợp lệ (Google trả lại)', fmt: 'pct', lower: true, src: 'ads', def: { max: 0.1 },
    what: 'Phần trăm click Google tự xác định là không hợp lệ (không tính tiền).', formula: 'Click không hợp lệ ÷ (Click + Click không hợp lệ)', good: 'Dưới 10%.', improve: 'Cao = đang bị nhắm click ảo: xem 🛡️ Click ảo trên Dashboard.' },
  { id: 'fraud_rate', g: 'engage', label: 'Lượt vào nghi click ảo', fmt: 'pct', lower: true, src: 'site', def: { max: 0.1 },
    what: 'Phần trăm lượt vào từ quảng cáo bị Ads Guard chấm điểm nghi ảo.', formula: 'Lượt nghi ảo ÷ Lượt vào từ quảng cáo', good: 'Dưới 10%.', improve: 'Duyệt chặn IP ở Dashboard, bật tự chặn.' },

  // ---- Chuyển đổi ----
  { id: 'leads', g: 'convert', label: 'Khách tiềm năng hợp lệ', fmt: 'int', lower: false, src: 'leads', goal: 'leads',
    what: 'Số khách để lại thông tin / gọi / nhắn (đã bỏ rác, trùng).', formula: 'Đếm lead hợp lệ', good: 'Theo mục tiêu tháng (💼 Kinh doanh).', improve: 'Xem cây chỉ số bên dưới để biết nên tăng hiển thị, CTR hay tỉ lệ chuyển đổi.' },
  { id: 'cvr', g: 'convert', label: 'Tỉ lệ click → khách', fmt: 'pct', lower: false, src: 'leads',
    what: 'Trong 100 click quảng cáo có bao nhiêu khách tiềm năng.', formula: 'Khách hợp lệ ÷ Click quảng cáo',
    good: 'Dịch vụ: 3–10% là bình thường, trên 10% là tốt. Thương mại điện tử: 1–3%.', improve: 'Trang đích khớp từ khóa, form ngắn, nút gọi/Zalo nổi bật, bằng chứng tin cậy.' },
  { id: 'site_cvr', g: 'convert', label: 'Tỉ lệ lượt vào → khách', fmt: 'pct', lower: false, src: 'site',
    what: 'Trong 100 lượt vào website (mọi nguồn) có bao nhiêu khách tiềm năng.', formula: 'Khách hợp lệ ÷ Lượt vào web', good: '2–5% là bình thường.', improve: 'Như tỉ lệ click → khách.' },
  { id: 'cpl', g: 'convert', label: 'Chi phí / khách (mọi nguồn)', fmt: 'money', lower: true, src: 'leads', goal: 'cpl',
    what: 'Trung bình mỗi khách tiềm năng hợp lệ (mọi nguồn) tốn bao nhiêu tiền quảng cáo Google. Khác "Chi phí / khách từ Google Ads" ở Tổng quan: số đó chỉ chia cho khách đến qua Google Ads.', formula: 'Chi phí Google Ads (từ ngày ghi nhận khách) ÷ Khách hợp lệ mọi nguồn',
    good: 'Theo mục tiêu tháng. Phải thấp hơn nhiều so với lãi mỗi đơn × tỉ lệ chốt.', improve: 'CPL = Giá click ÷ Tỉ lệ ra khách → giảm giá click hoặc tăng tỉ lệ ra khách.' },
  { id: 'cpa', g: 'convert', label: 'Chi phí / chuyển đổi Google', fmt: 'money', lower: true, src: 'ads',
    what: 'Chi phí cho mỗi chuyển đổi Google Ads ghi nhận.', formula: 'Chi phí ÷ Chuyển đổi Google Ads', good: 'Nên gần bằng CPL thật. Chênh nhiều = đo lường sai.', improve: 'Xem chỉ số "Google đếm / khách thật".' },
  { id: 'conv_gap', g: 'convert', label: 'Google đếm / khách thật', fmt: 'x', lower: null, src: 'leads', def: { min: 0.7, max: 1.4 },
    what: 'Google Ads báo bao nhiêu chuyển đổi so với số khách thật hệ thống ghi nhận.', formula: 'Chuyển đổi Google Ads ÷ Khách hợp lệ',
    good: '0,7–1,4 lần. Lớn hơn = Google đếm trùng/đếm cả lượt xem trang → máy học tối ưu sai. Nhỏ hơn = thiếu thẻ chuyển đổi.', improve: '🔎 Cơ hội → 📏 Đo lường chuyển đổi: kiểm tra hành động chính/phụ, đếm Một lượt.' },
  { id: 'brand_cost', g: 'convert', label: 'Chi phí cho từ khóa thương hiệu', fmt: 'pct', lower: null, src: 'brand', def: { max: 0.3 },
    what: 'Phần trăm chi phí quảng cáo tiêu cho cụm từ có tên thương hiệu (khách đã biết mình).', formula: 'Chi phí cụm từ chứa tên thương hiệu ÷ Tổng chi phí cụm từ tìm kiếm',
    good: 'Dưới 30%. Quá cao = đang trả tiền cho khách lẽ ra tự tìm đến; CPL trông đẹp nhưng không mang khách mới.', improve: 'Tách chiến dịch thương hiệu riêng với ngân sách nhỏ; dồn tiền cho từ khóa tìm khách mới.' },
  { id: 'blended_cpl', g: 'convert', label: 'Chi phí mỗi khách (mọi kênh)', fmt: 'money', lower: true, src: 'leads',
    what: 'Tổng chi phí quảng cáo mọi kênh chia cho tổng khách tiềm năng mọi nguồn.', formula: '(Google + Facebook + TikTok…) ÷ Tổng khách hợp lệ', good: 'Con số thật để so với lãi mỗi đơn.', improve: 'Nối các kênh ở 🔎 Cơ hội → Đa kênh.' },
  { id: 'spam_rate', g: 'convert', label: 'Tỉ lệ lead rác', fmt: 'pct', lower: true, src: 'leads', def: { max: 0.2 },
    what: 'Phần trăm lead bị đánh dấu rác/ảo.', formula: 'Lead rác ÷ Tổng lead', good: 'Dưới 10% là tốt, trên 25% là báo động.', improve: 'Bật lọc lead rác, thêm câu hỏi ở form, loại vị trí Display/PMax ra lead rác.' },
  { id: 'form_rate', g: 'convert', label: 'Tỉ lệ điền xong form', fmt: 'pct', lower: false, src: 'forms', def: { min: 0.4 },
    what: 'Trong số người bắt đầu điền form, bao nhiêu người gửi đi.', formula: 'Lượt gửi form ÷ Lượt bắt đầu điền', good: 'Trên 50% là tốt.', improve: 'Bớt ô bắt buộc, xem ô nào khách bỏ dở ở 📈 Chuyển đổi → Form.' },
  { id: 'read_rate', g: 'convert', label: 'Tỉ lệ xem kỹ trang', fmt: 'pct', lower: false, src: 'site', def: { min: 0.4 },
    what: 'Phần trăm lượt vào cuộn quá nửa trang hoặc ở lại từ 30 giây — khách thật sự đọc.', formula: 'Lượt xem kỹ ÷ Lượt vào web', good: 'Trên 50% là tốt.', improve: 'Phần đầu trang phải trả lời ngay điều khách tìm (đúng từ khóa quảng cáo), ảnh thật, tải nhanh.' },
  { id: 'cta_rate', g: 'convert', label: 'Tỉ lệ bấm liên hệ / điền form', fmt: 'pct', lower: false, src: 'site', def: { min: 0.08 },
    what: 'Phần trăm lượt vào có bấm gọi, Zalo, nút liên hệ hoặc bắt đầu điền form.', formula: 'Lượt có tương tác ÷ Lượt vào web', good: 'Trên 10% là tốt.', improve: 'Nút gọi/Zalo nổi cố định, lời kêu gọi rõ ("Nhận báo giá trong 5 phút"), đặt form ở màn hình đầu.' },
  { id: 'mobile_gap', g: 'convert', label: 'Điện thoại so với máy tính', fmt: 'x', lower: null, src: 'site', def: { min: 0.7 },
    what: 'Tỉ lệ ra khách trên điện thoại bằng bao nhiêu lần trên máy tính.', formula: 'Tỉ lệ ra khách (điện thoại) ÷ Tỉ lệ ra khách (máy tính)',
    good: '0,7 – 1,3 lần. Thấp hơn 0,7 = trang trên điện thoại đang làm mất khách.', improve: 'Xem bản đồ click trên điện thoại (📈 Chuyển đổi → Bản đồ click), tăng tốc trang, nút gọi to.' },
  { id: 'rage_rate', g: 'convert', label: 'Click bực bội / 100 lượt vào', fmt: 'num1', lower: true, src: 'site', def: { max: 3 },
    what: 'Số lần khách bấm liên tục vào cùng một chỗ (thường do nút không chạy, hình tưởng là nút) trên 100 lượt vào.', formula: 'Số click bực bội ÷ Lượt vào × 100',
    good: 'Dưới 1 là tốt; trên 3 là trang có chỗ gây khó chịu.', improve: 'Xem bản đồ click → mục "Chỗ khách bấm liên tục" để sửa đúng phần tử.' },
  { id: 'first_visit', g: 'convert', label: 'Khách liên hệ ngay lần đầu ghé', fmt: 'pct', lower: null, src: 'site',
    what: 'Trong số khách tiềm năng, bao nhiêu người để lại thông tin ngay lần đầu vào web.', formula: 'Khách liên hệ ở lượt vào đầu tiên ÷ Khách hợp lệ có mã theo dõi',
    good: 'Thấp = khách cần cân nhắc nhiều lần → nên chạy remarketing; cao = trang đích đang thuyết phục tốt.', improve: 'Xem 🔬 Tối ưu chuyển đổi → Hành trình để chọn thời gian remarketing.' },
  { id: 'untracked', g: 'convert', label: 'Khách gọi / Zalo không rõ nguồn', fmt: 'pct', lower: true, src: 'leads', def: { max: 0.3 },
    what: 'Trong số khách gọi điện hoặc nhắn Zalo, bao nhiêu người không gắn được với lượt click / lượt vào web nào.', formula: 'Khách gọi + Zalo không có mã theo dõi ÷ Khách gọi + Zalo',
    good: 'Dưới 20% là tốt. Cao = Google không biết quảng cáo nào ra khách → giá thầu tự động tối ưu sai.', improve: 'Bật số điện thoại theo nguồn (📈 Chuyển đổi → 📞 Theo dõi cuộc gọi) và dùng nút Zalo của Ads Guard.' },
  { id: 'calls', g: 'convert', label: 'Cuộc gọi từ website', fmt: 'int', lower: false, src: 'calls',
    what: 'Số cuộc gọi tổng đài ghi nhận từ khách vào website.', formula: 'Đếm cuộc gọi (cần nối tổng đài)', good: 'Theo xu hướng.', improve: 'Nút gọi cố định trên điện thoại.' },

  // ---- Bán hàng ----
  { id: 'call_answer', g: 'convert', label: 'Tỉ lệ nghe máy', fmt: 'pct', lower: false, src: 'calls', def: { min: 0.9 },
    what: 'Phần trăm cuộc gọi của khách được nghe máy.', formula: '(Cuộc gọi − Cuộc gọi nhỡ) ÷ Cuộc gọi', good: 'Trên 90%. Mỗi cuộc gọi nhỡ là một khách đã trả tiền quảng cáo.', improve: 'Chuyển hướng cuộc gọi khi bận, gọi lại cuộc nhỡ trong 5 phút.' },
  { id: 'response_min', g: 'sales', label: 'Thời gian gọi lại khách (trung vị)', fmt: 'min', lower: true, src: 'sales', def: { max: 15 },
    what: 'Từ lúc khách để lại thông tin đến lúc sale liên hệ lần đầu (một nửa số khách được gọi nhanh hơn mức này).', formula: 'Trung vị (thời điểm liên hệ − thời điểm có lead)',
    good: 'Dưới 5 phút là xuất sắc, dưới 15 phút là tốt. Gọi sau 1 giờ tỉ lệ chốt giảm mạnh.', improve: 'Bật báo Telegram/Zalo cho sale, chia lead tự động, nhắc khi quá hạn (trang Lead).' },
  { id: 'fast_rate', g: 'sales', label: 'Khách được gọi trong 15 phút', fmt: 'pct', lower: false, src: 'sales', def: { min: 0.8 },
    what: 'Phần trăm khách tiềm năng được liên hệ trong vòng 15 phút.', formula: 'Khách liên hệ ≤ 15 phút ÷ Khách hợp lệ', good: 'Trên 80%.', improve: 'Như trên. Ngoài giờ làm việc: tin Zalo xác nhận tự động.' },
  { id: 'contact_rate', g: 'sales', label: 'Tỉ lệ khách đã được liên hệ', fmt: 'pct', lower: false, src: 'sales', def: { min: 0.9 },
    what: 'Phần trăm khách tiềm năng đã có người gọi/nhắn.', formula: 'Khách đã liên hệ ÷ Khách hợp lệ', good: 'Trên 95% — bỏ sót khách là mất tiền quảng cáo.', improve: 'Kiểm tra lead "Mới" tồn đọng mỗi ngày.' },
  { id: 'close_rate', g: 'sales', label: 'Tỉ lệ chốt đơn', fmt: 'pct', lower: false, src: 'sales',
    what: 'Trong 100 khách tiềm năng có bao nhiêu đơn chốt.', formula: 'Đơn chốt ÷ Khách hợp lệ', good: 'Dịch vụ: 10–30%. Thấp = khách không đúng nhu cầu hoặc sale chưa tốt.', improve: 'Xem ⭐ Chất lượng khách (từ khóa nào ra khách chốt), kịch bản tư vấn, gọi nhanh hơn.' },
  { id: 'won', g: 'sales', label: 'Đơn chốt', fmt: 'int', lower: false, src: 'sales', goal: 'won',
    what: 'Số đơn chốt trong kỳ (theo ngày chốt).', formula: 'Đếm lead chuyển "Đã chốt"', good: 'Theo mục tiêu tháng.', improve: 'Cập nhật trạng thái lead đầy đủ để số này đúng.' },
  { id: 'cohort_close', g: 'sales', label: 'Tỉ lệ chốt của khách kỳ này', fmt: 'pct', lower: false, src: 'sales',
    what: 'Trong số khách tiềm năng đến TRONG kỳ, bao nhiêu người đã chốt (tính đến hôm nay).', formula: 'Khách đến trong kỳ đã chốt ÷ Khách hợp lệ đến trong kỳ',
    good: 'Chính xác hơn "tỉ lệ chốt" khi so chiến dịch; kỳ gần đây sẽ thấp vì khách chưa kịp chốt.', improve: 'Như tỉ lệ chốt.' },
  { id: 'cost_per_sale', g: 'sales', label: 'Chi phí quảng cáo / đơn (CAC)', fmt: 'money', lower: true, src: 'sales',
    what: 'Chi phí quảng cáo Google để có 1 đơn chốt.', formula: 'Chi phí Google Ads (từ ngày ghi nhận khách) ÷ Đơn chốt', good: 'Phải thấp hơn lãi gộp của 1 khách (xem LTV).', improve: 'Tăng tỉ lệ chốt hoặc giảm CPL.' },
  { id: 'aov', g: 'sales', label: 'Giá trị trung bình 1 đơn', fmt: 'money', lower: false, src: 'sales',
    what: 'Doanh thu trung bình mỗi đơn chốt.', formula: 'Doanh thu ÷ Đơn chốt', good: 'Theo xu hướng.', improve: 'Bán kèm, gói combo, tư vấn dịch vụ cao cấp.' },
  { id: 'cycle_days', g: 'sales', label: 'Số ngày từ lead đến chốt', fmt: 'days', lower: true, src: 'sales',
    what: 'Trung bình bao nhiêu ngày từ lúc có lead đến lúc chốt đơn.', formula: 'Trung bình (ngày chốt − ngày có lead)', good: 'Dùng để biết phải đợi bao lâu mới đánh giá được chiến dịch.', improve: 'Chăm sóc lại theo lịch (trang Lead).' },

  // ---- Doanh thu & lợi nhuận ----
  { id: 'rpv', g: 'money', label: 'Doanh thu mỗi lượt vào web', fmt: 'money', lower: false, src: 'sales',
    what: 'Mỗi lượt vào website mang lại bao nhiêu tiền doanh thu (từ đơn đã chốt) — chỉ số gộp cả tỉ lệ ra khách, tỉ lệ chốt và giá trị đơn.', formula: 'Doanh thu đơn chốt ÷ Lượt vào web',
    good: 'Cao hơn chi phí mỗi click là có lời trước chi phí khác.', improve: 'So doanh thu/lượt vào giữa các trang ở 🔬 Tối ưu chuyển đổi → Trang đích để dồn quảng cáo vào trang mang tiền về.' },
  { id: 'revenue', g: 'money', label: 'Doanh thu từ khách tiềm năng', fmt: 'money', lower: false, src: 'sales', goal: 'revenue',
    what: 'Tổng giá trị các đơn chốt trong kỳ.', formula: 'Tổng giá trị đơn "Đã chốt"', good: 'Theo mục tiêu tháng.', improve: 'Nhập giá trị đơn khi chốt, hoặc nối file đơn hàng (Cài đặt → Doanh thu).' },
  { id: 'spend', g: 'money', label: 'Chi phí quảng cáo Google', fmt: 'money', lower: null, src: 'ads', goal: 'spend',
    what: 'Tổng tiền đã tiêu trên Google Ads.', formula: 'Tổng chi phí', good: 'Bám ngân sách tháng.', improve: 'Xem dự báo cuối tháng ở 🎯 Tối ưu.' },
  { id: 'roas', g: 'money', label: 'ROAS tổng', fmt: 'x', lower: false, src: 'sales', def: (c) => ({ min: 100 / c.margin }),
    what: 'Mỗi 1 đồng quảng cáo Google mang về bao nhiêu đồng doanh thu chốt (mọi nguồn). Khác "ROAS Google Ads" ở Tổng quan: số đó chỉ tính doanh thu từ khách đến qua Google Ads.', formula: 'Doanh thu chốt mọi nguồn ÷ Chi phí Google Ads (từ ngày ghi nhận khách)',
    good: 'Phải cao hơn ROAS hòa vốn (= 1 ÷ biên lãi). Ví dụ biên lãi 40% thì ROAS phải trên 2,5.', improve: 'Dồn tiền cho chiến dịch/từ khóa ra đơn, cắt phần không ra đơn.' },
  { id: 'poas', g: 'money', label: 'Lãi gộp / chi phí (POAS)', fmt: 'x', lower: false, src: 'sales', def: { min: 1 },
    what: 'Mỗi 1 đồng quảng cáo mang về bao nhiêu đồng lãi gộp (đã trừ giá vốn).', formula: 'Doanh thu × Biên lãi ÷ Chi phí', good: 'Trên 1 là có lãi sau quảng cáo; dưới 1 là đang lỗ.', improve: 'Như ROAS; đẩy sản phẩm/dịch vụ biên lãi cao.' },
  { id: 'profit', g: 'money', label: 'Lãi sau quảng cáo', fmt: 'money', lower: false, src: 'sales',
    what: 'Lãi gộp từ đơn chốt trừ đi chi phí quảng cáo.', formula: 'Doanh thu × Biên lãi − Chi phí Google Ads', good: 'Dương.', improve: 'Xem 💼 Kinh doanh → Lợi nhuận thật theo từng chiến dịch.' },
  { id: 'mer', g: 'money', label: 'Hiệu quả marketing tổng (MER)', fmt: 'x', lower: false, src: 'sales',
    what: 'Doanh thu so với TOÀN BỘ chi phí marketing (Google + Facebook + TikTok + phí dịch vụ).', formula: 'Doanh thu ÷ (Chi phí mọi kênh + phí dịch vụ)',
    good: 'Cao hơn ROAS hòa vốn. Đây là con số chủ doanh nghiệp nên nhìn nhất.', improve: 'Nối Facebook/TikTok ở 🔎 Cơ hội → Đa kênh để số này đầy đủ.' },
  { id: 'ltv', g: 'money', label: 'Lãi gộp vòng đời 1 khách (LTV)', fmt: 'money', lower: false, src: 'sales',
    what: 'Một khách mang lại bao nhiêu lãi gộp trong suốt thời gian mua hàng.', formula: 'Giá trị đơn × Số lần mua lại × Biên lãi', good: 'Gấp ≥ 3 lần chi phí có 1 khách.', improve: 'Chăm sóc khách cũ, gói dịch vụ định kỳ. Đặt "số lần mua" ở 💼 Kinh doanh.' },
  { id: 'ltv_cac', g: 'money', label: 'LTV ÷ CAC', fmt: 'x', lower: false, src: 'sales', def: { min: 3 },
    what: 'Lãi vòng đời 1 khách gấp bao nhiêu lần chi phí quảng cáo để có khách đó.', formula: 'LTV ÷ Chi phí quảng cáo / đơn', good: 'Trên 3 là khỏe; dưới 1 là càng bán càng lỗ.', improve: 'Tăng LTV (mua lại) hoặc giảm CAC.' },

  // ---- Sức khỏe kỹ thuật ----
  { id: 'uptime', g: 'health', label: 'Website hoạt động', fmt: 'pct', lower: false, src: 'monitor', def: { min: 0.995 },
    what: 'Phần trăm lần kiểm tra website mở được.', formula: 'Lần kiểm tra OK ÷ Tổng lần kiểm tra', good: 'Trên 99,5%. Web sập = quảng cáo vẫn tốn tiền.', improve: 'Đổi hosting tốt hơn; bật cảnh báo Telegram.' },
  { id: 'load_ms', g: 'health', label: 'Thời gian phản hồi website', fmt: 'ms', lower: true, src: 'monitor', def: { max: 2000 },
    what: 'Trung bình máy chủ trả lời trong bao lâu.', formula: 'Trung bình thời gian phản hồi lúc kiểm tra', good: 'Dưới 1 giây là tốt, trên 3 giây là chậm.', improve: 'Bật cache, CDN, nén ảnh, nâng gói hosting.' },
  { id: 'disapproved', g: 'health', label: 'Quảng cáo bị từ chối', fmt: 'int', lower: true, src: 'adhealth', state: 'snap', def: { max: 0 },
    what: 'Số quảng cáo đang bị Google từ chối (không chạy).', formula: 'Đếm hiện tại', good: '0.', improve: 'Xem 🎯 Tối ưu → Sức khỏe quảng cáo để biết lý do và sửa.' },
  { id: 'broken_urls', g: 'health', label: 'Link quảng cáo bị lỗi', fmt: 'int', lower: true, src: 'adhealth', state: 'snap', def: { max: 0 },
    what: 'Số đường link đích của quảng cáo đang không mở được.', formula: 'Đếm hiện tại', good: '0.', improve: 'Sửa link hoặc tạm dừng quảng cáo trỏ vào trang lỗi.' },
  { id: 'won_upload', g: 'health', label: 'Đơn chốt đã báo về Google', fmt: 'pct', lower: false, src: 'sales', def: { min: 0.8 },
    what: 'Phần trăm đơn chốt (khách đến từ quảng cáo) đã gửi về Google Ads kèm giá trị đơn.', formula: 'Đơn chốt có mã click đã gửi ÷ Đơn chốt có mã click',
    good: 'Trên 80%. Google biết ai MUA thật thì tìm đúng người mua, không chỉ người để lại số.', improve: 'Sale cập nhật "Đã chốt" + giá trị đơn; bật gửi đơn chốt trong Kết nối → Google Ads.' },
  { id: 'conv_volume', g: 'health', label: 'Chuyển đổi Google / tháng', fmt: 'int', lower: false, src: 'ads', def: { min: 30 },
    what: 'Số chuyển đổi Google Ads ghi nhận, quy về 30 ngày — giá thầu tự động cần đủ dữ liệu để học.', formula: 'Chuyển đổi Google Ads × 30 ÷ Số ngày',
    good: 'Từ 30/tháng mỗi chiến dịch dùng giá thầu tự động trở lên.', improve: 'Gộp chiến dịch nhỏ cùng mục tiêu; gửi thêm chuyển đổi gọi điện/Zalo về Google; xem 🔬 Tối ưu chuyển đổi → Tín hiệu cho Google.' },
  { id: 'upload_err', g: 'health', label: 'Lỗi gửi chuyển đổi về Google', fmt: 'pct', lower: true, src: 'upload', def: { max: 0.05 },
    what: 'Phần trăm chuyển đổi (có gclid) gửi về Google Ads bị lỗi.', formula: 'Lần gửi lỗi ÷ Lần gửi', good: 'Dưới 5%.', improve: 'Kiểm tra tên hành động chuyển đổi trong Cài đặt và Google Ads Script.' },
];
for (const mod of MODS) M.push(...mod.METRICS); // chỉ số của các mục 🔬 đợt 5 (src/cro5/*.js)
export const METRICS = Object.fromEntries(M.map((m) => [m.id, m]));
export const DEFAULT_PINNED = ['leads', 'cpl', 'cvr', 'fast_rate', 'close_rate', 'roas'];

const NEED = {
  ads: 'Cần dữ liệu Google Ads (Script hoặc API).', is: 'Cần Google Ads Script bản 10 hoặc Google Ads API (tỉ lệ hiển thị chỉ có ở chiến dịch Search).',
  gsc: 'Cần kết nối Search Console trong Cài đặt.', ga4: 'Cần kết nối GA4 trong Cài đặt.', site: 'Cần gắn mã theo dõi lên website.',
  leads: 'Cần có khách tiềm năng ghi nhận trên hệ thống.', forms: 'Cần mã theo dõi bản mới trên trang có form.', calls: 'Cần nối tổng đài (📈 Chuyển đổi → 📞 Theo dõi cuộc gọi).',
  auction: 'Cần tải thông tin đấu giá (🎯 Tối ưu → Đối thủ) hoặc Google Ads Script.', brand: 'Nhập tên thương hiệu ở tab 🎯 Mục tiêu (và nối Search Console / có cụm từ tìm kiếm).',
  sales: 'Cần sale cập nhật trạng thái lead (đã gọi / đã chốt + giá trị đơn).', monitor: 'Cần bật giám sát website trong Cài đặt.', adhealth: 'Cần danh sách quảng cáo từ Google Ads Script/API.',
  upload: 'Cần có chuyển đổi gửi về Google Ads.', speed: 'Cần mã theo dõi bản mới (đo tốc độ tải trên máy khách).',
};
for (const mod of MODS) for (const [k, t] of Object.entries(mod.NEED || {})) NEED[k] ??= t;

// % thay đổi so với kỳ trước; chia cho |kỳ trước| để kỳ trước âm (vd. lãi âm) vẫn đúng chiều tốt / xấu
export const relChange = (value, before) => (value != null && before != null && before !== 0 ? (value - before) / Math.abs(before) : null);

export function fmtValue(fmt, v) {
  if (v == null || !Number.isFinite(v)) return '–';
  switch (fmt) {
    case 'money': return `${nf(Math.round(v))} ₫`;
    case 'pct': return `${nf(v * 100, Math.abs(v) < 0.1 || (v > 0.99 && v < 1) ? 1 : 0)}%`;
    case 'x': return `${nf(v, 2)} lần`;
    case 'num1': return nf(v, 1);
    case 'min': return v < 60 ? `${nf(v, v < 10 ? 1 : 0)} phút` : `${nf(v / 60, 1)} giờ`;
    case 'sec': return v < 60 ? `${nf(v, 0)} giây` : `${nf(v / 60, 1)} phút`;
    case 'days': return `${nf(v, 1)} ngày`;
    case 'ms': return v < 1000 ? `${nf(v, 0)} ms` : `${nf(v / 1000, 1)} giây`;
    default: return nf(v, v < 10 && v % 1 ? 1 : 0);
  }
}

// Chỉ số trong So sánh ngành (benchmark.js) → chỉ số ở đây
const BENCH_MAP = { cpc: 'cpc', ctr: 'ctr', cvr: 'cvr', cpl: 'cpl', close: 'close_rate', invalid: 'fraud_rate' };
// Chỉ số cần thời gian mới đủ (khách tuần gần nhất chưa kịp chốt) → không báo bất thường
const NO_SIGNAL = new Set(['cohort_close', 'cycle_days', 'ltv', 'ltv_cac', ...MODS.flatMap((m) => m.NO_SIGNAL || [])]);
function signalOf(trend) {
  if (!trend || trend.length < 8) return null;
  const last = trend[trend.length - 1], prev = trend.slice(0, -1).filter((v) => v != null);
  if (last == null || prev.length < 5) return null;
  const mean = prev.reduce((a, v) => a + v, 0) / prev.length, sd = Math.sqrt(prev.reduce((a, v) => a + (v - mean) ** 2, 0) / (prev.length - 1));
  if (!sd || !mean) return sd === 0 && last !== mean && mean ? (last > mean ? 'up' : 'down') : 'normal';
  if (Math.abs(last - mean) / Math.abs(mean) < 0.1) return 'normal'; // lệch dưới 10% thì không đáng báo
  const z = (last - mean) / sd;
  return z >= 2 ? 'up' : z <= -2 ? 'down' : 'normal';
}

export function makeKpi({ db, settings, business = null, channels = null, telegram = null, dashUrl = () => '' }) {
  // Đã từng có tỉ lệ hiển thị (API / Script mới) → thiếu số ở kỳ ngắn là do Google trễ, không phải thiếu kết nối
  const hasIsData = () => { try { return !!db.prepare('SELECT 1 FROM ads_is_daily WHERE search_is IS NOT NULL LIMIT 1').get(); } catch { return false; } };
  const json = (k) => { try { return JSON.parse(settings.get(k) || '{}') || {}; } catch { return {}; } };
  const cvr = makeCvr({ db, brand: () => cfg().brand, goal: () => {
    try { const goals = business?.cfg().goals || {}, ym = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 7), key = goals[ym] ? ym : Object.keys(goals).filter((k) => k <= ym).sort().pop(); return key ? Number(goals[key]?.leads) || null : null; } catch { return null; }
  },
  work: () => readSales(settings).work, workSet: () => !!json('sales').work,
  widget: () => ({ ...DEFAULT_WIDGET, ...json('widget') }), widgetPhone: () => String(json('widget').phone || ''),
  callsCfg: () => readCalls(settings), biz: () => bizCfg() });
  const safe = (name, fn, fb) => { try { return fn(); } catch (e) { console.error(`[kpi] mục ${name} lỗi:`, e?.message || e); return fb; } };
  // Chạy riêng 1 mục 🔬 đợt 5 (không dựng cả báo cáo) — cho nguồn 🔎 Cơ hội; mỗi mục tự nhớ kết quả theo khoảng ngày
  const croModuleOnly = (key, R) => { const m = MODS.find((x) => x.KEY === key); if (!m) return { ready: false };
    const out = safe(m.KEY, () => m.run(cvr.ctx, { R, scale: 30 / Math.max(1, R.days), opportunities: [] }), null) || { ready: false }; const { opportunities, ...d } = out; return d; };
  const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
  const DEF = { targets: {}, pinned: DEFAULT_PINNED, alert: true, brand: [] };
  function cfg() { try { const c = { ...DEF, ...JSON.parse(settings.get('kpi') || '{}') }; c.pinned = c.pinned.filter((id) => METRICS[id]); return c; } catch { return { ...DEF }; } }
  function saveCfg(b) {
    const c = cfg();
    if (b.pinned !== undefined) {
      if (!Array.isArray(b.pinned)) throw new Error('Danh sách ghim không hợp lệ');
      c.pinned = [...new Set(b.pinned.map(String))].filter((id) => METRICS[id]).slice(0, 12);
    }
    if (b.alert !== undefined) c.alert = !!b.alert;
    if (b.brand !== undefined) c.brand = [...new Set(String(b.brand).split(/[,;\n]/).map((x) => norm(x).trim()).filter((x) => x.length >= 2))].slice(0, 10).map((x) => x.slice(0, 60));
    if (b.target) {
      const id = String(b.target.id || ''), m = METRICS[id];
      if (!m) throw new Error('Không có chỉ số này');
      const num = (v) => { if (v === '' || v == null) return undefined; const n = Number(v); if (!Number.isFinite(n) || n < 0) throw new Error('Mục tiêu phải là số không âm'); return m.fmt === 'pct' ? n / 100 : n; };
      const t = { min: num(b.target.min), max: num(b.target.max) };
      if (t.min != null && t.max != null && t.min > t.max) throw new Error('Mức thấp nhất phải nhỏ hơn mức cao nhất');
      const targets = { ...c.targets };
      if (t.min == null && t.max == null) delete targets[id]; else targets[id] = Object.fromEntries(Object.entries(t).filter(([, v]) => v != null));
      c.targets = targets;
    }
    settings.set({ kpi: JSON.stringify(c) });
    return cfg();
  }
  const bizCfg = () => { const d = { margin: 40, repeat: 1, fee: 0, aov: 0 }; try { return { ...d, ...(business?.cfg() || {}) }; } catch { return d; } };

  // ---------- Số liệu thô của 1 khoảng ngày ----------
  function raw(R) {
    const start = R.since, end = R.until + 1;
    const a = db.prepare(`SELECT COALESCE(SUM(cost),0) cost, COALESCE(SUM(clicks),0) clicks, COALESCE(SUM(impressions),0) impressions, COALESCE(SUM(conversions),0) conv,
      COALESCE(SUM(invalid_clicks),0) invalid, COUNT(*) n FROM ads_daily WHERE date BETWEEN ? AND ?`).get(R.from, R.to);
    // Chi phí dùng để chia cho số khách / đơn / doanh thu: chỉ tính từ ngày bắt đầu ghi nhận khách (giống Tổng quan, Khách liên hệ, MCP).
    // Trước ngày đó Google Ads có chi phí nhưng chưa đo được khách → chia vào sẽ làm chi phí / khách cao giả, ROAS thấp giả.
    const tcost = trackedCost(db, R.from, R.to).cost;
    const is = db.prepare(`SELECT SUM(impressions) w, SUM(impressions * search_is) si, SUM(impressions * budget_lost) bl, SUM(impressions * rank_lost) rl,
      SUM(CASE WHEN top_is IS NOT NULL THEN impressions END) tw, SUM(impressions * top_is) ti,
      SUM(CASE WHEN abs_top_is IS NOT NULL THEN impressions END) aw, SUM(impressions * abs_top_is) ai
      FROM ads_is_daily WHERE date BETWEEN ? AND ? AND search_is IS NOT NULL AND impressions > 0`).get(R.from, R.to);
    const gsc = db.prepare('SELECT COUNT(*) n, COALESCE(SUM(clicks),0) clicks, COALESCE(SUM(impressions),0) impressions, SUM(position * impressions) pw FROM gsc_daily WHERE date BETWEEN ? AND ?').get(R.from, R.to);
    const ga = db.prepare('SELECT COUNT(*) n, COALESCE(SUM(sessions),0) s, COALESCE(SUM(engaged_sessions),0) e FROM ga4_daily WHERE date BETWEEN ? AND ?').get(R.from, R.to);
    const s = db.prepare(`SELECT COUNT(*) v, COALESCE(SUM(${AD}),0) ad, COALESCE(SUM(device = 'mobile'),0) mob,
        COALESCE(SUM(COALESCE(duration_ms,0) < 10000 AND COALESCE(pageviews,1) <= 1 AND COALESCE(max_scroll,0) < 50),0) q, COALESCE(SUM(duration_ms),0) dur, COALESCE(SUM(COALESCE(pageviews,1)),0) pv
      FROM sessions WHERE started_at >= ? AND started_at < ? AND webdriver = 0 AND fraud_score < ?`).get(start, end, config.fraudThreshold);
    const sd = has('site_daily') ? db.prepare('SELECT COALESCE(SUM(visits),0) v, COALESCE(SUM(ad_visits),0) ad, COALESCE(SUM(mobile),0) mob, COALESCE(SUM(quick),0) q FROM site_daily WHERE date BETWEEN ? AND ?').get(R.from, R.to) : { v: 0, ad: 0, mob: 0, q: 0 };
    const fr = db.prepare(`SELECT COUNT(DISTINCT ${CLICK_KEY()}) ad, COUNT(DISTINCT CASE WHEN s.fraud_score >= ? OR f.ip IS NOT NULL THEN ${CLICK_KEY()} END) bad
      FROM sessions s ${FLAG_JOIN()} WHERE s.started_at >= ? AND s.started_at < ? AND ${AD.replace(/(\w+) IS/g, 's.$1 IS')}`).get(config.fraudThreshold, start, end);
    const l = db.prepare(`SELECT COUNT(*) total, COALESCE(SUM(${LEAD_OK}),0) valid, COALESCE(SUM(quality = 'spam' OR status = 'junk'),0) spam,
        COALESCE(SUM(${LEAD_OK} AND contacted_at IS NOT NULL),0) contacted, COALESCE(SUM(${LEAD_OK} AND contacted_at IS NOT NULL AND contacted_at - created_at <= 900000),0) fast
      FROM leads WHERE created_at >= ? AND created_at < ?`).get(start, end);
    const resp = db.prepare(`SELECT (contacted_at - created_at) / 60000.0 m FROM leads WHERE created_at >= ? AND created_at < ? AND ${LEAD_OK} AND contacted_at IS NOT NULL AND contacted_at >= created_at ORDER BY 1`).all(start, end).map((x) => x.m);
    const w = db.prepare(`SELECT COUNT(*) won, COALESCE(SUM(value),0) revenue, AVG(CASE WHEN won_at >= created_at THEN (won_at - created_at) / 86400000.0 END) cycle
      FROM leads WHERE status = 'won' AND won_at >= ? AND won_at < ?`).get(start, end);
    const fm = db.prepare("SELECT COALESCE(SUM(name = 'form_start'),0) st, COALESCE(SUM(name = 'form_submit'),0) sub FROM page_events WHERE at >= ? AND at < ?").get(start, end);
    const calls = db.prepare("SELECT COUNT(*) n FROM calls WHERE started_at >= ? AND started_at < ? AND COALESCE(direction, 'in') = 'in'").get(start, end).n;
    const anyCalls = !!db.prepare('SELECT 1 FROM calls LIMIT 1').get();
    const other = has('channel_daily') ? db.prepare('SELECT COALESCE(SUM(spend),0) s FROM channel_daily WHERE date BETWEEN ? AND ?').get(R.from, R.to).s : 0;
    const mon = db.prepare('SELECT COUNT(*) n, AVG(ok) up, AVG(CASE WHEN ok = 1 THEN ms END) ms FROM monitor_checks WHERE at >= ? AND at < ?').get(start, end);
    const up = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(upload_error IS NOT NULL AND upload_error != '' AND uploaded_to_ads != 1),0) err
      FROM conversions WHERE created_at >= ? AND created_at < ? AND gclid IS NOT NULL AND uploaded_to_ads IN (1, 2)`).get(start, end);
    const cr = db.prepare(`SELECT COALESCE(SUM(COALESCE(max_scroll,0) >= 50 OR COALESCE(duration_ms,0) >= 30000),0) eng,
        COALESCE(SUM(EXISTS (SELECT 1 FROM page_events e WHERE e.sid = s.id AND e.name IN ('form_start', 'widget')) OR EXISTS (SELECT 1 FROM conversions c WHERE c.session_id = s.id) OR EXISTS (SELECT 1 FROM leads l WHERE l.session_id = s.id)),0) act,
        COALESCE(SUM((gclid IS NOT NULL OR gbraid IS NOT NULL OR wbraid IS NOT NULL) AND (COALESCE(max_scroll,0) >= 50 OR COALESCE(duration_ms,0) >= 30000)),0) adeng,
        COALESCE(SUM(device = 'mobile'),0) mv, COALESCE(SUM(device = 'desktop'),0) dv,
        COALESCE(SUM(device = 'mobile' AND EXISTS (SELECT 1 FROM leads l WHERE l.session_id = s.id AND l.${LEAD_OK})),0) ml,
        COALESCE(SUM(device = 'desktop' AND EXISTS (SELECT 1 FROM leads l WHERE l.session_id = s.id AND l.${LEAD_OK})),0) dl
      FROM sessions s WHERE started_at >= ? AND started_at < ? AND webdriver = 0 AND fraud_score < ?`).get(start, end, config.fraudThreshold);
    const rage = db.prepare('SELECT COALESCE(SUM(rage > 0),0) n FROM click_points WHERE at >= ? AND at < ?').get(start, end).n;
    const fv = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(NOT EXISTS (SELECT 1 FROM sessions p WHERE p.visitor_id = s.visitor_id AND p.started_at < s.started_at)),0) first
      FROM leads l JOIN sessions s ON s.id = l.session_id WHERE l.created_at >= ? AND l.created_at < ? AND l.${LEAD_OK} AND s.visitor_id IS NOT NULL`).get(start, end);
    const vis = db.prepare('SELECT COUNT(*) n, COALESCE(SUM(c >= 2),0) back FROM (SELECT visitor_id, COUNT(*) c FROM sessions WHERE started_at >= ? AND started_at < ? AND webdriver = 0 AND visitor_id IS NOT NULL GROUP BY visitor_id)').get(start, end);
    const cl = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(status = 'missed'),0) missed FROM calls WHERE started_at >= ? AND started_at < ? AND COALESCE(direction, 'in') = 'in'").get(start, end);
    const cohort = db.prepare(`SELECT COALESCE(SUM(status = 'won'),0) won FROM leads WHERE created_at >= ? AND created_at < ? AND ${LEAD_OK}`).get(start, end).won;
    const brand = brandStats(R);
    const cz = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM((session_id IS NULL OR session_id = '') AND (gclid IS NULL OR gclid = '')),0) un FROM leads WHERE created_at >= ? AND created_at < ? AND ${LEAD_OK} AND source IN ('call','zalo')`).get(start, end);
    const sp = db.prepare('SELECT load_ms m FROM sessions WHERE started_at >= ? AND started_at < ? AND load_ms > 0 AND webdriver = 0 ORDER BY load_ms').all(start, end).map((x) => x.m);
    const wu = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(won_uploaded = 1),0) ok FROM leads WHERE created_at >= ? AND created_at < ? AND status = 'won' AND gclid IS NOT NULL AND gclid != ''").get(start, end);
    const median = resp.length ? (resp.length % 2 ? resp[(resp.length - 1) / 2] : (resp[resp.length / 2 - 1] + resp[resp.length / 2]) / 2) : null;
    return { a, tcost, is, gsc, ga, site: { v: s.v + sd.v, ad: s.ad + sd.ad, mob: s.mob + sd.mob, q: s.q + sd.q, dur: s.dur, pv: s.pv, detail: s.v }, fr, l, median, w, fm, calls, anyCalls, other, mon, up, vis, cl, cohort, brand, cr, rage, fv, cz, wu, sp };
  }

  // Tên thương hiệu: hiển thị tự nhiên (Search Console) và chi phí quảng cáo cho cụm từ chứa tên thương hiệu
  function brandStats(R) {
    const terms = cfg().brand;
    if (!terms.length) return null;
    const hit = (q) => { const n = norm(q).replace(/[^a-z0-9 ]/g, ''), c = n.replace(/ /g, ''); return terms.some((t) => n.includes(t) || c.includes(t.replace(/ /g, ''))); };
    const g = db.prepare('SELECT query q, SUM(impressions) i, SUM(clicks) c FROM gsc_query_daily WHERE date BETWEEN ? AND ? GROUP BY query').all(R.from, R.to);
    const t = db.prepare('SELECT term q, SUM(cost) cost FROM search_terms_daily WHERE date BETWEEN ? AND ? GROUP BY term').all(R.from, R.to);
    let bi = 0, bc = 0, tc = 0;
    for (const r of g) if (hit(r.q)) bi += r.i || 0;
    for (const r of t) { tc += r.cost || 0; if (hit(r.q)) bc += r.cost || 0; }
    return { impr: g.length ? bi : null, costShare: tc > 0 ? bc / tc : null };
  }
  function auctionShare() {
    const last = db.prepare("SELECT period_start ps, period_end pe FROM auction_insights WHERE scope = '' ORDER BY period_end DESC, period_start DESC LIMIT 1").get();
    if (!last) return null;
    const rows = db.prepare("SELECT domain, impression_share s FROM auction_insights WHERE scope = '' AND period_start = ? AND period_end = ? AND impression_share IS NOT NULL").all(last.ps, last.pe);
    const me = rows.find((r) => r.domain === '__me__'), tot = rows.reduce((a, r) => a + r.s, 0);
    return me && tot > 0 ? me.s / tot : null;
  }
  function snapshot() {
    const disapproved = db.prepare("SELECT COUNT(*) n FROM ads_ad_issues WHERE approval = 'DISAPPROVED'").get().n;
    const broken = db.prepare('SELECT COUNT(*) n FROM ads_urls WHERE ok = 0 AND fails >= 2').get().n;
    const inv = !!db.prepare("SELECT 1 FROM inventory_meta WHERE kind IN ('ads', 'ad_issues', 'urls') LIMIT 1").get() || !!db.prepare('SELECT 1 FROM ads_urls LIMIT 1').get();
    const mods = Object.assign({}, ...MODS.map((m) => (m.snapshot ? safe(m.KEY, () => m.snapshot(cvr.ctx), {}) : {})));
    return { disapproved: inv ? disapproved : null, broken_urls: inv ? broken : null, sov: auctionShare(), ...mods };
  }

  // ---------- Tính tất cả chỉ số ----------
  // light = true: chuỗi 8 tuần — các mục đợt 5 bỏ phần tính nặng (trả null)
  function values(R, { snap = null, days = null, light = false } = {}) {
    const mods = Object.assign({}, ...MODS.map((m) => safe(m.KEY, () => m.values(cvr.ctx, R, { light, days, snap }), {}) || {}));
    const r = raw(R), b = bizCfg(), mg = b.margin / 100, { a, l, w, tcost } = r;
    const hasAds = a.n > 0, hasIs = !!r.is.w, hasGsc = r.gsc.n > 0, hasGa = r.ga.n > 0 && r.ga.s > 0, hasSite = r.site.v > 0;
    const anyLeads = l.total > 0 || !!db.prepare('SELECT 1 FROM leads LIMIT 1').get();
    const anySales = !!db.prepare("SELECT 1 FROM leads WHERE contacted_at IS NOT NULL OR status IN ('won','lost') LIMIT 1").get();
    const anyMon = r.mon.n > 0;
    const aov = div(w.revenue, w.won) ?? (b.aov || null), cac = div(tcost, w.won);
    const ltv = aov ? aov * (b.repeat || 1) * mg : null;
    const fee = (b.fee || 0) * ((days ?? R.days) / 30);
    const v = {
      impressions: hasAds ? a.impressions : null, cpm: hasAds ? div(a.cost * 1000, a.impressions) : null,
      search_is: hasIs ? r.is.si / r.is.w : null, lost_budget: hasIs && r.is.bl != null ? r.is.bl / r.is.w : null, lost_rank: hasIs && r.is.rl != null ? r.is.rl / r.is.w : null,
      top_is: r.is.tw ? r.is.ti / r.is.tw : null, abs_top_is: r.is.aw ? r.is.ai / r.is.aw : null,
      brand_impr: r.brand?.impr ?? null, brand_cost: r.brand?.costShare ?? null,
      org_impressions: hasGsc ? r.gsc.impressions : null, org_position: hasGsc && r.gsc.impressions ? r.gsc.pw / r.gsc.impressions : null,
      clicks: hasAds ? a.clicks : null, ctr: hasAds ? div(a.clicks, a.impressions) : null, cpc: hasAds ? div(a.cost, a.clicks) : null,
      org_clicks: hasGsc ? r.gsc.clicks : null, org_ctr: hasGsc ? div(r.gsc.clicks, r.gsc.impressions) : null,
      visits: hasSite ? r.site.v : null, click_match: hasSite && hasAds && a.clicks >= 20 ? Math.min(1.5, r.site.ad / a.clicks) : null,
      bounce: hasSite ? div(r.site.q, r.site.v) : null, engaged_rate: hasGa ? div(r.ga.e, r.ga.s) : null,
      read_rate: r.site.detail >= 20 ? r.cr.eng / r.site.detail : null, cta_rate: r.site.detail >= 20 ? r.cr.act / r.site.detail : null,
      mobile_gap: r.cr.mv >= 30 && r.cr.dv >= 30 && r.cr.dl ? (r.cr.ml / r.cr.mv) / (r.cr.dl / r.cr.dv) : null,
      rage_rate: r.site.detail >= 50 ? (r.rage / r.site.detail) * 100 : null, first_visit: r.fv.n >= 5 ? r.fv.first / r.fv.n : null,
      pages_per: r.site.detail ? r.site.pv / r.site.detail : null, returning: r.vis.n >= 20 ? r.vis.back / r.vis.n : null,
      avg_time: r.site.detail ? r.site.dur / r.site.detail / 1000 : null, mobile_share: hasSite ? div(r.site.mob, r.site.v) : null,
      invalid_rate: hasAds && a.clicks + a.invalid > 0 ? a.invalid / (a.clicks + a.invalid) : null, fraud_rate: r.fr.ad >= 10 ? r.fr.bad / r.fr.ad : null,
      leads: anyLeads ? l.valid : null, cvr: anyLeads && hasAds ? div(l.valid, a.clicks) : null, site_cvr: anyLeads && hasSite ? div(l.valid, r.site.v) : null,
      cpl: anyLeads && hasAds && tcost ? div(tcost, l.valid) : null, cpa: hasAds ? div(a.cost, a.conv) : null,
      conv_gap: anyLeads && hasAds && l.valid >= 5 ? a.conv / l.valid : null, spam_rate: l.total ? l.spam / l.total : null,
      form_rate: r.fm.st >= 10 ? Math.min(1, r.fm.sub / r.fm.st) : null, calls: r.anyCalls ? r.calls : null, call_answer: r.cl.n >= 3 ? (r.cl.n - r.cl.missed) / r.cl.n : null,
      blended_cpl: anyLeads && tcost + r.other > 0 ? div(tcost + r.other, l.valid) : null, cohort_close: anySales && l.valid ? r.cohort / l.valid : null,
      response_min: anySales ? r.median : null, fast_rate: anySales && l.valid ? l.fast / l.valid : null, contact_rate: anySales && l.valid ? l.contacted / l.valid : null,
      close_rate: anySales && l.valid ? w.won / l.valid : null, won: anySales ? w.won : null, cost_per_sale: anySales && hasAds ? cac : null,
      aov: div(w.revenue, w.won), cycle_days: w.cycle ?? null,
      revenue: anySales ? w.revenue : null, spend: hasAds ? a.cost : null,
      roas: w.revenue && tcost ? w.revenue / tcost : null, poas: w.revenue && tcost ? (w.revenue * mg) / tcost : null,
      profit: anySales && hasAds ? w.revenue * mg - a.cost : null,
      mer: w.revenue && tcost + r.other + fee > 0 ? w.revenue / (tcost + r.other + fee) : null,
      ltv, ltv_cac: ltv && cac ? ltv / cac : null,
      uptime: anyMon ? r.mon.up : null, load_ms: anyMon ? r.mon.ms : null,
      upload_err: r.up.n >= 5 ? r.up.err / r.up.n : null,
      untracked: r.cz.n >= 5 ? r.cz.un / r.cz.n : null, won_upload: r.wu.n >= 3 ? r.wu.ok / r.wu.n : null,
      lcp_ms: r.sp.length >= 20 ? r.sp[Math.floor((r.sp.length - 1) / 2)] : null, slow_load: r.sp.length >= 20 ? r.sp.filter((m) => m > 4000).length / r.sp.length : null,
      cost_per_read: hasAds && r.cr.adeng >= 20 ? a.cost / r.cr.adeng : null, rpv: anySales && hasSite ? w.revenue / r.site.v : null,
      conv_volume: hasAds ? (a.conv * 30) / Math.max(1, R.days) : null,
      ...mods,
      ...(snap || {}),
    };
    return { v, raw: { cost: a.cost, clicks: a.clicks, impressions: a.impressions, leads: l.valid, won: w.won, revenue: w.revenue, other: r.other, fee } };
  }

  // Mục tiêu: Sếp đặt > mục tiêu tháng ở 💼 Kinh doanh (quy theo số ngày) > mức khuyến nghị
  function targetOf(m, c, R, b) {
    if (c.targets[m.id]) return { ...c.targets[m.id], source: 'user' };
    if (m.goal && business) {
      try {
        const ym = R.to.slice(0, 7), g = business.goalOf ? business.goalOf(ym) : null;
        const t = g?.[m.goal];
        if (t) {
          const dim = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5)), 0)).getUTCDate();
          const scaled = m.goal === 'cpl' ? t : (t * R.days) / dim;
          // Ngân sách: theo kế hoạch tháng (quy theo số ngày), không cộng thêm biên — cùng con số với Việc cần làm & Kinh doanh
          return m.lower || m.goal === 'cpl' ? { max: scaled, source: 'goal' } : m.goal === 'spend' ? { max: scaled, source: 'goal' } : { min: scaled, source: 'goal' };
        }
      } catch { /* chưa có mục tiêu */ }
    }
    if (m.def) return { ...(typeof m.def === 'function' ? m.def(b) : m.def), source: 'default' };
    return null;
  }
  function statusOf(v, t) {
    if (v == null || !t) return 'none';
    if (t.min != null && v < t.min) return v >= t.min * 0.9 ? 'warn' : 'bad';
    if (t.max != null && v > t.max) return t.max === 0 ? 'bad' : v <= t.max * 1.1 ? 'warn' : 'bad';
    return 'ok';
  }

  // ---------- Cây chỉ số: vì sao kết quả thay đổi ----------
  // Khách = Hiển thị × CTR × Tỉ lệ ra khách; Doanh thu = Khách × Tỉ lệ chốt × Giá trị đơn; CPL = CPC ÷ Tỉ lệ ra khách
  function drivers(cur, prev) {
    const ch = (a, b) => (a != null && b != null && a > 0 && b > 0 ? a / b - 1 : null);
    const lg = (a, b) => (a != null && b != null && a > 0 && b > 0 ? Math.log(a / b) : null);
    const tree = (target, parts) => {
      const total = lg(cur[target], prev[target]);
      const items = parts.map(([id, label, inv]) => { const l = lg(cur[id], prev[id]); return { id, label, cur: cur[id], prev: prev[id], change: ch(cur[id], prev[id]), effect: l == null ? null : inv ? -l : l }; });
      if (total == null || items.some((x) => x.effect == null)) return { target, change: ch(cur[target], prev[target]), items, ok: false };
      const sum = items.reduce((s, x) => s + Math.abs(x.effect), 0) || 1;
      for (const x of items) x.share = x.effect / sum;
      const main = [...items].sort((p, q) => Math.abs(q.effect) - Math.abs(p.effect))[0];
      return { target, change: Math.exp(total) - 1, items, main: main.id, ok: true };
    };
    const out = [
      { ...tree('leads', [['impressions', 'Lượt hiển thị'], ['ctr', 'Tỉ lệ nhấp (CTR)'], ['cvr', 'Tỉ lệ click → khách']]), label: 'Khách tiềm năng' },
      { ...tree('cpl', [['cpc', 'Giá mỗi click'], ['cvr', 'Tỉ lệ click → khách', true]]), label: 'Chi phí mỗi khách' },
      { ...tree('revenue', [['leads', 'Khách tiềm năng'], ['close_rate', 'Tỉ lệ chốt'], ['aov', 'Giá trị đơn']]), label: 'Doanh thu' },
    ];
    const ADV = {
      impressions: { down: 'Hiển thị giảm: kiểm tra ngân sách bị giới hạn, mất hiển thị do thứ hạng, quảng cáo bị từ chối.', up: 'Hiển thị tăng — giữ ngân sách cho phần đang hiệu quả.' },
      ctr: { down: 'CTR giảm: quảng cáo kém hấp dẫn hơn hoặc đang hiện cho từ khóa không liên quan — làm mới tiêu đề, thêm phủ định.', up: 'CTR tăng: mẫu quảng cáo đang tốt.' },
      cvr: { down: 'Tỉ lệ ra khách giảm: xem trang đích (tốc độ, nội dung đầu trang, form) và chất lượng từ khóa.', up: 'Tỉ lệ ra khách tăng: trang đích/từ khóa đang tốt.' },
      cpc: { up: 'Giá click tăng: cạnh tranh tăng hoặc điểm chất lượng giảm — xem 🎯 Tối ưu → Đối thủ.', down: 'Giá click giảm.' },
      leads: { down: 'Ít khách hơn — xem cây "Khách tiềm năng".', up: 'Nhiều khách hơn.' },
      close_rate: { down: 'Tỉ lệ chốt giảm: khách kém chất lượng hơn hoặc gọi lại chậm — xem ⭐ Chất lượng khách và thời gian gọi lại.', up: 'Tỉ lệ chốt tăng.' },
      aov: { down: 'Giá trị đơn giảm: khách mua gói nhỏ hơn.', up: 'Giá trị đơn tăng.' },
    };
    for (const t of out) {
      if (!t.ok) { t.text = t.change == null ? 'Chưa đủ dữ liệu 2 kỳ để phân tích.' : `${t.label} ${t.change >= 0 ? 'tăng' : 'giảm'} ${Math.round(Math.abs(t.change) * 100)}% — thiếu số liệu thành phần để phân tích.`; continue; }
      const big = t.items.filter((x) => Math.abs(x.share) >= 0.2).sort((p, q) => Math.abs(q.effect) - Math.abs(p.effect));
      const pc = (x) => `${x.change >= 0 ? '+' : '−'}${Math.round(Math.abs(x.change) * 100)}%`;
      t.text = `${t.label} ${t.change >= 0 ? 'tăng' : 'giảm'} ${Math.round(Math.abs(t.change) * 100)}%` + (big.length ? `, chủ yếu do ${big.map((x) => `${x.label[0].toLowerCase() + x.label.slice(1)} ${pc(x)}`).join(', ')}.` : '.');
      const m = t.items.find((x) => x.id === t.main);
      const bad = METRICS[m.id]?.lower ? m.change > 0 : m.change < 0;
      t.advice = ADV[m.id]?.[m.change >= 0 ? 'up' : 'down'] || '';
      t.good = t.target === 'cpl' ? t.change <= 0 : t.change >= 0;
      t.mainBad = bad;
    }
    return out;
  }

  // ---------- Bảng chỉ số đầy đủ ----------
  function board(R, { cmp = 'prev', trend = true, now = Date.now(), bench = null } = {}) {
    const c = cfg(), b = bizCfg(), snap = snapshot();
    const cur = values(R, { snap });
    const P = compareRange(R, cmp === 'year' ? 'year' : 'prev');
    const prev = values(P, { snap });
    // xu hướng 8 tuần (7 ngày) kết thúc ở ngày cuối của khoảng đang xem (không vượt quá hôm nay)
    const end = R.to >= vnDate(now) ? vnDate(now - DAY) : R.to; // không tính hôm nay (chưa hết ngày) để tuần cuối không bị thấp giả
    const weeks = trend ? Array.from({ length: 8 }, (_, i) => { const to = addDays(end, -7 * (7 - i)); return { label: to.slice(5).split('-').reverse().join('/'), R: makeRange(addDays(to, -6), to) }; }) : [];
    const series = weeks.map((x) => values(x.R, { days: 7, light: true }).v);
    const items = M.map((m) => {
      const value = cur.v[m.id], before = m.state === 'snap' ? null : prev.v[m.id], t = targetOf(m, c, R, b);
      const change = relChange(value, before);
      const better = change == null || m.lower == null || Math.abs(change) < 0.03 ? null : m.lower ? change < 0 : change > 0;
      const status = statusOf(value, t);
      return {
        id: m.id, group: m.g, label: m.label, fmt: m.fmt, lower: m.lower, snap: m.state === 'snap',
        value, prev: before, change, better, target: t, status, pinned: c.pinned.includes(m.id),
        text: fmtValue(m.fmt, value), prevText: fmtValue(m.fmt, before), targetText: t ? [t.min != null ? `≥ ${fmtValue(m.fmt, t.min)}` : '', t.max != null ? `≤ ${fmtValue(m.fmt, t.max)}` : ''].filter(Boolean).join(' và ') : '',
        trend: m.state === 'snap' ? [] : series.map((s) => s[m.id] ?? null),
        need: value == null ? (m.src === 'is' && hasIsData() ? 'Google chưa trả tỉ lệ hiển thị cho kỳ này (thường trễ 1 ngày) — chọn kỳ 7 ngày trở lên để xem.' : NEED[m.src]) : null,
      };
    });
    // Biến động bất thường: tuần gần nhất lệch ≥ 2 độ lệch chuẩn so với 7 tuần trước đó
    for (const x of items) {
      x.signal = NO_SIGNAL.has(x.id) ? null : signalOf(x.trend);
      if (x.signal && x.signal !== 'normal') x.signalText = `Tuần gần nhất ${x.signal === 'up' ? 'cao' : 'thấp'} bất thường so với 7 tuần trước`;
      x.signalBad = x.signal && x.signal !== 'normal' && x.lower != null ? (x.lower ? x.signal === 'up' : x.signal === 'down') : null;
    }
    // So với mặt bằng ngành (30 ngày, trung vị các khách cùng ngành trong agency — không lộ số riêng của ai)
    if (bench?.metrics) {
      for (const [bk, id] of Object.entries(BENCH_MAP)) {
        const bm = bench.metrics[bk], x = items.find((i) => i.id === id);
        if (!x || !bm || bm.median == null) continue;
        x.bench = { median: bm.median, p25: bm.p25, p75: bm.p75, n: bm.n, scope: bm.scope, verdict: bm.verdict, text: fmtValue(x.fmt, bm.median), label: bm.scope === 'industry' ? `ngành ${bench.industryLabel || ''}`.trim() : 'các khách trong agency' };
      }
    }
    const groups = Object.entries(GROUPS).map(([id, g]) => {
      const xs = items.filter((x) => x.group === id), rated = xs.filter((x) => x.status !== 'none');
      const score = rated.length ? Math.round((rated.reduce((s, x) => s + (x.status === 'ok' ? 1 : x.status === 'warn' ? 0.5 : 0), 0) / rated.length) * 100) : null;
      return { id, ...g, score, bad: xs.filter((x) => x.status === 'bad').length, warn: xs.filter((x) => x.status === 'warn').length, missing: xs.filter((x) => x.value == null).length, count: xs.length };
    });
    const rated = items.filter((x) => x.status !== 'none');
    const score = rated.length ? Math.round((rated.reduce((s, x) => s + (x.status === 'ok' ? 1 : x.status === 'warn' ? 0.5 : 0), 0) / rated.length) * 100) : null;
    const prevFull = { ...prev.v, aov: prev.v.aov }, curFull = { ...cur.v };
    return {
      range: { from: R.from, to: R.to, days: R.days }, compare: { from: P.from, to: P.to, mode: cmp === 'year' ? 'year' : 'prev' },
      score, groups, items, weeks: weeks.map((x) => x.label), drivers: drivers(curFull, prevFull),
      attention: items.filter((x) => x.status === 'bad' || x.status === 'warn').sort((p, q) => (p.status === 'bad' ? 0 : 1) - (q.status === 'bad' ? 0 : 1) || Number(q.pinned) - Number(p.pinned)).slice(0, 8)
        .map((x) => ({ id: x.id, label: x.label, status: x.status, text: x.text, targetText: x.targetText, improve: METRICS[x.id].improve })),
      unusual: items.filter((x) => x.signalBad != null && x.signal !== 'normal' && x.signal).sort((p, q) => Number(q.signalBad) - Number(p.signalBad)).slice(0, 6)
        .map((x) => ({ id: x.id, label: x.label, bad: x.signalBad, text: x.signalText, last: fmtValue(x.fmt, x.trend[x.trend.length - 1]) })),
      settings: { pinned: c.pinned, alert: c.alert, targets: c.targets, margin: b.margin, brand: c.brand },
    };
  }

  // ---------- Chia theo chiến dịch / thiết bị / kênh ----------
  const DEV = { MOBILE: 'Điện thoại', DESKTOP: 'Máy tính', TABLET: 'Máy tính bảng', CONNECTED_TV: 'TV', OTHER: 'Khác', mobile: 'Điện thoại', desktop: 'Máy tính', tablet: 'Máy tính bảng' };
  function finish(rows, mg) {
    for (const x of rows) {
      Object.assign(x, { ctr: div(x.clicks, x.impressions), cpc: div(x.spend, x.clicks), cvr: div(x.leads, x.clicks), cpl: x.leads && x.spend ? x.spend / x.leads : null,
        close: div(x.won, x.leads), roas: x.spend && x.revenue ? x.revenue / x.spend : null, profit: x.revenue * mg - x.spend });
    }
    const T = rows.reduce((a, x) => { for (const k of ['spend', 'impressions', 'clicks', 'leads', 'won', 'revenue']) a[k] += x[k] || 0; return a; }, { name: 'Tổng', spend: 0, impressions: 0, clicks: 0, leads: 0, won: 0, revenue: 0 });
    Object.assign(T, { ctr: div(T.clicks, T.impressions), cpc: div(T.spend, T.clicks), cvr: div(T.leads, T.clicks), cpl: T.leads ? div(T.spend, T.leads) : null, close: div(T.won, T.leads), roas: T.spend && T.revenue ? T.revenue / T.spend : null, profit: T.revenue * mg - T.spend });
    // tô màu ô lệch ≥ 30% so với trung bình (chỉ dòng chiếm ≥ 5% chi phí hoặc ≥ 5 khách)
    const LOW = new Set(['cpc', 'cpl']);
    const unknown = rows.filter((x) => x.other).reduce((a, x) => a + x.leads, 0);
    T.unmatched = T.leads ? unknown / T.leads : 0;
    for (const x of rows) {
      x.flags = {};
      if (x.other || T.unmatched > 0.5) continue; // phần lớn khách chưa gắn được nguồn → so sánh không đáng tin
      if (!(x.spend >= T.spend * 0.05 || x.leads >= 5)) continue;
      for (const k of ['ctr', 'cpc', 'cvr', 'cpl', 'close', 'roas']) {
        if (x[k] == null || T[k] == null || !T[k]) continue;
        const r = x[k] / T[k];
        if (r >= 1.3) x.flags[k] = LOW.has(k) ? 'bad' : 'good'; else if (r <= 0.7) x.flags[k] = LOW.has(k) ? 'good' : 'bad';
      }
      if (x.spend > 0 && x.leads === 0 && x.spend >= T.spend * 0.05) x.flags.cpl = 'bad';
    }
    return T;
  }
  function breakdown(R, dim = 'campaign') {
    const mg = bizCfg().margin / 100, start = R.since, end = R.until + 1;
    let rows = [], note = '', matTotal = null;
    if (dim === 'campaign') {
      const won = new Map(db.prepare(`SELECT COALESCE(m.campaign_name, l.utm_campaign, '') c, COUNT(*) leads, COALESCE(SUM(l.status = 'won'),0) won, COALESCE(SUM(CASE WHEN l.status = 'won' THEN l.value END),0) v
        FROM leads l LEFT JOIN gclid_map m ON m.gclid = l.gclid WHERE l.created_at >= ? AND l.created_at < ? AND l.${LEAD_OK} GROUP BY 1`).all(start, end).map((r) => [r.c, r]));
      const is = new Map(db.prepare(`SELECT campaign_id, SUM(impressions * search_is) / SUM(impressions) si, SUM(impressions * budget_lost) / SUM(impressions) bl
        FROM ads_is_daily WHERE date BETWEEN ? AND ? AND search_is IS NOT NULL AND impressions > 0 GROUP BY campaign_id`).all(R.from, R.to).map((r) => [r.campaign_id, r]));
      for (const a of db.prepare(`SELECT campaign_id id, MAX(campaign_name) name, MAX(channel) ch, SUM(impressions) impressions, SUM(clicks) clicks, SUM(cost) spend
          FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY campaign_id HAVING SUM(cost) > 0 OR SUM(clicks) > 0`).all(R.from, R.to)) {
        const w = won.get(a.name); won.delete(a.name);
        rows.push({ id: a.id, name: a.name, sub: a.ch || '', spend: a.spend, impressions: a.impressions, clicks: a.clicks, leads: w?.leads || 0, won: w?.won || 0, revenue: w?.v || 0, search_is: is.get(a.id)?.si ?? null, lost_budget: is.get(a.id)?.bl ?? null });
      }
      const rest = [...won.values()];
      if (rest.length) {
        const g = rest.reduce((t, r) => ({ leads: t.leads + r.leads, won: t.won + r.won, v: t.v + r.v }), { leads: 0, won: 0, v: 0 });
        rows.push({ name: 'Không qua Google Ads / không rõ chiến dịch', sub: 'tự nhiên, mạng xã hội, nhập tay', spend: 0, impressions: 0, clicks: 0, leads: g.leads, won: g.won, revenue: g.v, other: true });
      }
      note = 'Khách gắn với chiến dịch qua mã click Google (GCLID) hoặc utm_campaign.';
      // ⏳ Lead chín: đơn dự kiến thêm + ROAS khi chín của từng chiến dịch (khách mới chưa kịp chốt)
      const mat = croModuleOnly('maturity', R);
      if (mat.ready) {
        const by = new Map((mat.rows || []).map((x) => [String(x.id), x]));
        for (const r of rows) { const x = r.id != null ? by.get(String(r.id)) : null; if (x) Object.assign(r, { expWon: x.expWon, roasMature: x.roasMature, matLabel: x.label, until: x.until }); }
        matTotal = { expWon: mat.total?.expWon ?? null, roasMature: mat.total?.roasMature ?? null };
      }
    } else if (dim === 'device') {
      const m = new Map();
      const row = (k) => { const key = DEV[k] || k || 'Khác'; if (!m.has(key)) m.set(key, { name: key, spend: 0, impressions: 0, clicks: 0, leads: 0, won: 0, revenue: 0 }); return m.get(key); };
      const hasDev = !!db.prepare('SELECT 1 FROM ads_device_daily WHERE date BETWEEN ? AND ? LIMIT 1').get(R.from, R.to);
      for (const r of db.prepare('SELECT device d, SUM(impressions) i, SUM(clicks) c, SUM(cost) cost FROM ads_device_daily WHERE date BETWEEN ? AND ? GROUP BY device').all(R.from, R.to)) Object.assign(row(r.d), { impressions: r.i, clicks: r.c, spend: r.cost });
      for (const r of db.prepare(`SELECT s.device d, COUNT(*) leads, COALESCE(SUM(l.status = 'won'),0) won, COALESCE(SUM(CASE WHEN l.status = 'won' THEN l.value END),0) v
          FROM leads l JOIN sessions s ON s.id = l.session_id WHERE l.created_at >= ? AND l.created_at < ? AND l.${LEAD_OK} AND (s.gclid IS NOT NULL OR s.gbraid IS NOT NULL OR s.wbraid IS NOT NULL) GROUP BY s.device`).all(start, end)) {
        const x = row(r.d || 'Khác'); x.leads += r.leads; x.won += r.won; x.revenue += r.v;
      }
      rows = [...m.values()];
      note = hasDev ? 'Khách tính theo thiết bị của lượt click quảng cáo dẫn tới khách đó.' : 'Chưa có chi phí theo thiết bị từ Google Ads (cần Google Ads API hoặc Script bản 9 trở lên) — chỉ có số khách.';
    } else if (dim === 'channel') {
      if (!channels) return { dim, rows: [], total: null, note: 'Chưa bật đa kênh.' };
      const o = channels.overview(R);
      rows = o.items.map((x) => ({ name: x.label, sub: x.paid ? 'trả phí' : 'miễn phí', spend: x.spend, impressions: x.impressions, clicks: x.clicks, leads: x.leads, won: x.won, revenue: x.revenue }));
      note = 'Kênh xác định theo nguồn truy cập của khách (utm_source, GCLID, trang giới thiệu). Chi phí Facebook/TikTok cần nối ở 🔎 Cơ hội → Đa kênh.';
    } else throw new Error('Kiểu chia không hợp lệ');
    const total = finish(rows, mg);
    if (total && matTotal) Object.assign(total, matTotal);
    rows.sort((a, b) => b.spend - a.spend || b.leads - a.leads);
    const notes = [];
    if (total.unmatched > 0.5) notes.push({ level: 'warn', text: `${Math.round(total.unmatched * 100)}% khách chưa gắn được với ${dim === 'device' ? 'thiết bị' : 'chiến dịch'} (thiếu mã click Google / utm) — kiểm tra ở 🔎 Cơ hội → Đo lường trước khi so sánh.` });
    for (const x of rows.filter((r) => !r.other)) {
      if (notes.length >= 4) break;
      if (x.flags.cpl === 'bad' && x.leads === 0) notes.push({ level: 'bad', text: `${x.name}: tiêu ${fmtValue('money', x.spend)} chưa ra khách nào.` });
      else if (x.flags.cpl === 'bad') notes.push({ level: 'bad', text: `${x.name}: chi phí/khách ${fmtValue('money', x.cpl)}, cao gấp ${nf(x.cpl / total.cpl, 1)} lần trung bình — cân nhắc giảm ngân sách hoặc sửa từ khóa/trang đích.` });
      else if (x.flags.cpl === 'good' && x.lost_budget > 0.1) notes.push({ level: 'ok', text: `${x.name}: chi phí/khách rẻ (${fmtValue('money', x.cpl)}) nhưng mất ${fmtValue('pct', x.lost_budget)} hiển thị vì hết ngân sách — nên tăng ngân sách.` });
      else if (x.flags.roas === 'good') notes.push({ level: 'ok', text: `${x.name}: ROAS ${fmtValue('x', x.roas)}, tốt hơn hẳn trung bình — ưu tiên giữ ngân sách.` });
    }
    return { dim, rows, total, note, notes };
  }

  const glossary = () => Object.entries(GROUPS).map(([id, g]) => ({ id, ...g, items: M.filter((m) => m.g === id).map((m) => ({ id: m.id, label: m.label, what: m.what, formula: m.formula, good: m.good, improve: m.improve, lower: m.lower, need: NEED[m.src] })) }));

  function csv(R, opts) {
    const d = board(R, { ...opts, trend: false });
    const q = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
    const ST = { ok: 'Đạt', warn: 'Gần đạt', bad: 'Chưa đạt', none: '' };
    const lines = [['Nhóm', 'Chỉ số', 'Kỳ này', 'Kỳ trước', 'Thay đổi', 'Mục tiêu', 'Trạng thái'].map(q).join(',')];
    for (const x of d.items) lines.push([GROUPS[x.group].label, x.label, x.text, x.prevText, x.change == null ? '' : `${x.change >= 0 ? '+' : ''}${Math.round(x.change * 100)}%`, x.targetText, ST[x.status]].map(q).join(','));
    return '﻿' + lines.join('\r\n');
  }

  // Tóm tắt chỉ số ghim (cổng khách hàng): chỉ số tổng hợp, không có thông tin cá nhân
  function pinnedSummary(R, ids = null) {
    const d = board(R, { trend: false });
    const want = ids || d.settings.pinned;
    return { score: d.score, range: d.range, items: d.items.filter((x) => want.includes(x.id) && x.value != null)
      .map((x) => ({ id: x.id, label: x.label, text: x.text, prevText: x.prevText, change: x.change, better: x.better, status: x.status, targetText: x.targetText })) };
  }

  // ---------- Cảnh báo hằng ngày (9h sáng) ----------
  async function tick(now = Date.now()) {
    const c = cfg();
    if (!c.alert || !telegram?.enabled?.()) return null;
    const hour = new Date(now + 7 * 3600_000).getUTCHours();
    if (hour < 9) return null;
    const today = vnDate(now), key = `kpi-alert|${today}`;
    // Tỉ lệ ra khách giảm thật (kiểm định thống kê) → báo riêng, tối đa 1 lần / 3 ngày
    let cro = null;
    if (!db.prepare("SELECT 1 FROM alerts_sent WHERE key LIKE 'cro-alert|%' AND at > ?").get(now - 3 * DAY)) {
      try { cro = cvr.alertCheck(now); } catch { cro = null; }
      db.prepare('INSERT OR REPLACE INTO alerts_sent (key, at) VALUES (?, ?)').run(`cro-alert|${today}`, now);
      if (cro) { const url = dashUrl(); await telegram.send(cro.text + `\nNên xem: phễu, tốc độ tải, trang đích vừa sửa.` + (url ? `\n\nXem: ${url}/convert#phan-tich` : '')); }
    }
    // Bản tin tối ưu chuyển đổi: sáng thứ Hai
    const wkey = `cro-week|${today}`;
    if (new Date(now + 7 * 3600_000).getUTCDay() === 1 && !db.prepare('SELECT 1 FROM alerts_sent WHERE key = ?').get(wkey)) {
      db.prepare('INSERT OR REPLACE INTO alerts_sent (key, at) VALUES (?, ?)').run(wkey, now);
      let w = null; try { w = cvr.weekly(now); } catch { w = null; }
      if (w) { const url = dashUrl(); await telegram.send(w + (url ? `\n\nXem: ${url}/convert#phan-tich` : '')); }
    }
    if (db.prepare('SELECT 1 FROM alerts_sent WHERE key = ?').get(key)) return cro ? { sent: true, cro: true } : null;
    const R = makeRange(vnDate(now - 7 * DAY), vnDate(now - DAY));
    const d = board(R, { trend: false, now });
    // chỉ báo chỉ số được ghim hoặc có mục tiêu Sếp tự đặt, cộng các lỗi kỹ thuật nghiêm trọng
    const bad = d.items.filter((x) => x.status === 'bad' && (x.pinned || x.target?.source === 'user' || x.target?.source === 'goal' || x.group === 'health'));
    db.prepare('INSERT OR REPLACE INTO alerts_sent (key, at) VALUES (?, ?)').run(key, now);
    if (!bad.length) return { sent: false, bad: 0 };
    const url = dashUrl();
    const text = `📐 Chỉ số cần chú ý (7 ngày qua)\n` + bad.slice(0, 8).map((x) => `• ${x.label}: ${x.text} (mục tiêu ${x.targetText})`).join('\n') + (url ? `\n\nXem: ${url}/kpi` : '');
    await telegram.send(text);
    return { sent: true, bad: bad.length };
  }

  return { cfg, saveCfg, board, breakdown, cro: (R) => cvr.report(R), croChanges: cvr.changes, addCroChange: cvr.addChange, delCroChange: cvr.delChange, croAlert: cvr.alertCheck, croWeekly: cvr.weekly, croModule: cvr.runModule, croModuleOnly, campaigns: (R) => croModuleOnly('campaigns', R), glossary, csv, tick, values, drivers, pinnedSummary };
}
