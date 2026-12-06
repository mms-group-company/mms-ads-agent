// 📐 Chỉ số Digital Marketing của từng khách hàng.
// Bộ chỉ số đầy đủ theo phễu: Tiếp cận → Thu hút → Chuyển đổi → Bán hàng → Doanh thu & lợi nhuận → Sức khỏe kỹ thuật.
// Mỗi chỉ số có: giá trị kỳ này, kỳ so sánh, xu hướng 8 tuần, mục tiêu (Sếp đặt hoặc mức khuyến nghị), trạng thái,
// giải thích "là gì / tính thế nào / bao nhiêu là tốt / làm sao cải thiện". Thêm cây chỉ số (vì sao tăng/giảm) và cảnh báo Telegram.
// Chỉ dùng số tổng hợp — không đọc tên, số điện thoại hay email của khách.
import { config } from './config.js';
import { makeRange, compareRange, vnDate } from './range.js';

const DAY = 86400_000;
const AD = '(gclid IS NOT NULL OR gbraid IS NOT NULL OR wbraid IS NOT NULL)';
const LEAD_OK = "quality IN ('ok','suspect') AND status != 'junk'";
const div = (a, b) => (a == null || !b ? null : a / b);
const addDays = (d, n) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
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
  { id: 'cpl', g: 'convert', label: 'Chi phí mỗi khách (CPL)', fmt: 'money', lower: true, src: 'leads', goal: 'cpl',
    what: 'Trung bình mỗi khách tiềm năng hợp lệ tốn bao nhiêu tiền quảng cáo Google.', formula: 'Chi phí Google Ads ÷ Khách hợp lệ',
    good: 'Theo mục tiêu tháng. Phải thấp hơn nhiều so với lãi mỗi đơn × tỉ lệ chốt.', improve: 'CPL = Giá click ÷ Tỉ lệ ra khách → giảm giá click hoặc tăng tỉ lệ ra khách.' },
  { id: 'cpa', g: 'convert', label: 'Chi phí / chuyển đổi Google', fmt: 'money', lower: true, src: 'ads',
    what: 'Chi phí cho mỗi chuyển đổi Google Ads ghi nhận.', formula: 'Chi phí ÷ Chuyển đổi Google Ads', good: 'Nên gần bằng CPL thật. Chênh nhiều = đo lường sai.', improve: 'Xem chỉ số "Google đếm / khách thật".' },
  { id: 'conv_gap', g: 'convert', label: 'Google đếm / khách thật', fmt: 'x', lower: null, src: 'leads', def: { min: 0.7, max: 1.4 },
    what: 'Google Ads báo bao nhiêu chuyển đổi so với số khách thật hệ thống ghi nhận.', formula: 'Chuyển đổi Google Ads ÷ Khách hợp lệ',
    good: '0,7–1,4 lần. Lớn hơn = Google đếm trùng/đếm cả lượt xem trang → máy học tối ưu sai. Nhỏ hơn = thiếu thẻ chuyển đổi.', improve: '🔎 Cơ hội → 📏 Đo lường chuyển đổi: kiểm tra hành động chính/phụ, đếm Một lượt.' },
  { id: 'spam_rate', g: 'convert', label: 'Tỉ lệ lead rác', fmt: 'pct', lower: true, src: 'leads', def: { max: 0.2 },
    what: 'Phần trăm lead bị đánh dấu rác/ảo.', formula: 'Lead rác ÷ Tổng lead', good: 'Dưới 10% là tốt, trên 25% là báo động.', improve: 'Bật lọc lead rác, thêm câu hỏi ở form, loại vị trí Display/PMax ra lead rác.' },
  { id: 'form_rate', g: 'convert', label: 'Tỉ lệ điền xong form', fmt: 'pct', lower: false, src: 'forms', def: { min: 0.4 },
    what: 'Trong số người bắt đầu điền form, bao nhiêu người gửi đi.', formula: 'Lượt gửi form ÷ Lượt bắt đầu điền', good: 'Trên 50% là tốt.', improve: 'Bớt ô bắt buộc, xem ô nào khách bỏ dở ở 📈 Chuyển đổi → Form.' },
  { id: 'calls', g: 'convert', label: 'Cuộc gọi từ website', fmt: 'int', lower: false, src: 'calls',
    what: 'Số cuộc gọi tổng đài ghi nhận từ khách vào website.', formula: 'Đếm cuộc gọi (cần nối tổng đài)', good: 'Theo xu hướng.', improve: 'Nút gọi cố định trên điện thoại.' },

  // ---- Bán hàng ----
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
  { id: 'cost_per_sale', g: 'sales', label: 'Chi phí quảng cáo / đơn (CAC)', fmt: 'money', lower: true, src: 'sales',
    what: 'Chi phí quảng cáo Google để có 1 đơn chốt.', formula: 'Chi phí Google Ads ÷ Đơn chốt', good: 'Phải thấp hơn lãi gộp của 1 khách (xem LTV).', improve: 'Tăng tỉ lệ chốt hoặc giảm CPL.' },
  { id: 'aov', g: 'sales', label: 'Giá trị trung bình 1 đơn', fmt: 'money', lower: false, src: 'sales',
    what: 'Doanh thu trung bình mỗi đơn chốt.', formula: 'Doanh thu ÷ Đơn chốt', good: 'Theo xu hướng.', improve: 'Bán kèm, gói combo, tư vấn dịch vụ cao cấp.' },
  { id: 'cycle_days', g: 'sales', label: 'Số ngày từ lead đến chốt', fmt: 'days', lower: true, src: 'sales',
    what: 'Trung bình bao nhiêu ngày từ lúc có lead đến lúc chốt đơn.', formula: 'Trung bình (ngày chốt − ngày có lead)', good: 'Dùng để biết phải đợi bao lâu mới đánh giá được chiến dịch.', improve: 'Chăm sóc lại theo lịch (trang Lead).' },

  // ---- Doanh thu & lợi nhuận ----
  { id: 'revenue', g: 'money', label: 'Doanh thu từ khách tiềm năng', fmt: 'money', lower: false, src: 'sales', goal: 'revenue',
    what: 'Tổng giá trị các đơn chốt trong kỳ.', formula: 'Tổng giá trị đơn "Đã chốt"', good: 'Theo mục tiêu tháng.', improve: 'Nhập giá trị đơn khi chốt, hoặc nối file đơn hàng (Cài đặt → Doanh thu).' },
  { id: 'spend', g: 'money', label: 'Chi phí quảng cáo Google', fmt: 'money', lower: null, src: 'ads', goal: 'spend',
    what: 'Tổng tiền đã tiêu trên Google Ads.', formula: 'Tổng chi phí', good: 'Bám ngân sách tháng.', improve: 'Xem dự báo cuối tháng ở 🎯 Tối ưu.' },
  { id: 'roas', g: 'money', label: 'ROAS (doanh thu / chi phí)', fmt: 'x', lower: false, src: 'sales', def: (c) => ({ min: 100 / c.margin }),
    what: 'Mỗi 1 đồng quảng cáo mang về bao nhiêu đồng doanh thu.', formula: 'Doanh thu ÷ Chi phí Google Ads',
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
  { id: 'upload_err', g: 'health', label: 'Lỗi gửi chuyển đổi về Google', fmt: 'pct', lower: true, src: 'upload', def: { max: 0.05 },
    what: 'Phần trăm chuyển đổi (có gclid) gửi về Google Ads bị lỗi.', formula: 'Lần gửi lỗi ÷ Lần gửi', good: 'Dưới 5%.', improve: 'Kiểm tra tên hành động chuyển đổi trong Cài đặt và Google Ads Script.' },
];
export const METRICS = Object.fromEntries(M.map((m) => [m.id, m]));
export const DEFAULT_PINNED = ['leads', 'cpl', 'cvr', 'fast_rate', 'close_rate', 'roas'];

const NEED = {
  ads: 'Cần dữ liệu Google Ads (Script hoặc API).', is: 'Cần Google Ads Script bản 10 hoặc Google Ads API (tỉ lệ hiển thị chỉ có ở chiến dịch Search).',
  gsc: 'Cần kết nối Search Console trong Cài đặt.', ga4: 'Cần kết nối GA4 trong Cài đặt.', site: 'Cần gắn mã theo dõi lên website.',
  leads: 'Cần có khách tiềm năng ghi nhận trên hệ thống.', forms: 'Cần mã theo dõi bản mới trên trang có form.', calls: 'Cần nối tổng đài (Cài đặt → Cuộc gọi).',
  sales: 'Cần sale cập nhật trạng thái lead (đã gọi / đã chốt + giá trị đơn).', monitor: 'Cần bật giám sát website trong Cài đặt.', adhealth: 'Cần danh sách quảng cáo từ Google Ads Script/API.',
  upload: 'Cần có chuyển đổi gửi về Google Ads.',
};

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

export function makeKpi({ db, settings, business = null, telegram = null, dashUrl = () => '' }) {
  const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
  const DEF = { targets: {}, pinned: DEFAULT_PINNED, alert: true };
  function cfg() { try { const c = { ...DEF, ...JSON.parse(settings.get('kpi') || '{}') }; c.pinned = c.pinned.filter((id) => METRICS[id]); return c; } catch { return { ...DEF }; } }
  function saveCfg(b) {
    const c = cfg();
    if (b.pinned !== undefined) {
      if (!Array.isArray(b.pinned)) throw new Error('Danh sách ghim không hợp lệ');
      c.pinned = [...new Set(b.pinned.map(String))].filter((id) => METRICS[id]).slice(0, 12);
    }
    if (b.alert !== undefined) c.alert = !!b.alert;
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
    const is = db.prepare(`SELECT SUM(impressions) w, SUM(impressions * search_is) si, SUM(impressions * budget_lost) bl, SUM(impressions * rank_lost) rl,
      SUM(CASE WHEN top_is IS NOT NULL THEN impressions END) tw, SUM(impressions * top_is) ti
      FROM ads_is_daily WHERE date BETWEEN ? AND ? AND search_is IS NOT NULL AND impressions > 0`).get(R.from, R.to);
    const gsc = db.prepare('SELECT COUNT(*) n, COALESCE(SUM(clicks),0) clicks, COALESCE(SUM(impressions),0) impressions, SUM(position * impressions) pw FROM gsc_daily WHERE date BETWEEN ? AND ?').get(R.from, R.to);
    const ga = db.prepare('SELECT COUNT(*) n, COALESCE(SUM(sessions),0) s, COALESCE(SUM(engaged_sessions),0) e FROM ga4_daily WHERE date BETWEEN ? AND ?').get(R.from, R.to);
    const s = db.prepare(`SELECT COUNT(*) v, COALESCE(SUM(${AD}),0) ad, COALESCE(SUM(device = 'mobile'),0) mob,
        COALESCE(SUM(COALESCE(duration_ms,0) < 10000 AND COALESCE(pageviews,1) <= 1 AND COALESCE(max_scroll,0) < 50),0) q, COALESCE(SUM(duration_ms),0) dur
      FROM sessions WHERE started_at >= ? AND started_at < ? AND webdriver = 0 AND fraud_score < ?`).get(start, end, config.fraudThreshold);
    const sd = has('site_daily') ? db.prepare('SELECT COALESCE(SUM(visits),0) v, COALESCE(SUM(ad_visits),0) ad, COALESCE(SUM(mobile),0) mob, COALESCE(SUM(quick),0) q FROM site_daily WHERE date BETWEEN ? AND ?').get(R.from, R.to) : { v: 0, ad: 0, mob: 0, q: 0 };
    const fr = db.prepare(`SELECT COUNT(*) ad, COALESCE(SUM(CASE WHEN s.fraud_score >= ? OR f.ip IS NOT NULL THEN 1 ELSE 0 END),0) bad
      FROM sessions s LEFT JOIN ip_flags f ON f.ip = s.ip AND f.status != 'rejected' WHERE s.started_at >= ? AND s.started_at < ? AND ${AD.replace(/(\w+) IS/g, 's.$1 IS')}`).get(config.fraudThreshold, start, end);
    const l = db.prepare(`SELECT COUNT(*) total, COALESCE(SUM(${LEAD_OK}),0) valid, COALESCE(SUM(quality = 'spam' OR status = 'junk'),0) spam,
        COALESCE(SUM(${LEAD_OK} AND contacted_at IS NOT NULL),0) contacted, COALESCE(SUM(${LEAD_OK} AND contacted_at IS NOT NULL AND contacted_at - created_at <= 900000),0) fast
      FROM leads WHERE created_at >= ? AND created_at < ?`).get(start, end);
    const resp = db.prepare(`SELECT (contacted_at - created_at) / 60000.0 m FROM leads WHERE created_at >= ? AND created_at < ? AND ${LEAD_OK} AND contacted_at IS NOT NULL AND contacted_at >= created_at ORDER BY 1`).all(start, end).map((x) => x.m);
    const w = db.prepare(`SELECT COUNT(*) won, COALESCE(SUM(value),0) revenue, AVG(CASE WHEN won_at >= created_at THEN (won_at - created_at) / 86400000.0 END) cycle
      FROM leads WHERE status = 'won' AND won_at >= ? AND won_at < ?`).get(start, end);
    const fm = db.prepare("SELECT COALESCE(SUM(name = 'form_start'),0) st, COALESCE(SUM(name = 'form_submit'),0) sub FROM page_events WHERE at >= ? AND at < ?").get(start, end);
    const calls = db.prepare('SELECT COUNT(*) n FROM calls WHERE started_at >= ? AND started_at < ?').get(start, end).n;
    const anyCalls = !!db.prepare('SELECT 1 FROM calls LIMIT 1').get();
    const other = has('channel_daily') ? db.prepare('SELECT COALESCE(SUM(spend),0) s FROM channel_daily WHERE date BETWEEN ? AND ?').get(R.from, R.to).s : 0;
    const mon = db.prepare('SELECT COUNT(*) n, AVG(ok) up, AVG(CASE WHEN ok = 1 THEN ms END) ms FROM monitor_checks WHERE at >= ? AND at < ?').get(start, end);
    const up = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(upload_error IS NOT NULL AND upload_error != '' AND uploaded_to_ads != 1),0) err
      FROM conversions WHERE created_at >= ? AND created_at < ? AND gclid IS NOT NULL AND uploaded_to_ads IN (1, 2)`).get(start, end);
    const median = resp.length ? (resp.length % 2 ? resp[(resp.length - 1) / 2] : (resp[resp.length / 2 - 1] + resp[resp.length / 2]) / 2) : null;
    return { a, is, gsc, ga, site: { v: s.v + sd.v, ad: s.ad + sd.ad, mob: s.mob + sd.mob, q: s.q + sd.q, dur: s.dur, detail: s.v }, fr, l, median, w, fm, calls, anyCalls, other, mon, up };
  }

  function snapshot() {
    const disapproved = db.prepare("SELECT COUNT(*) n FROM ads_ad_issues WHERE approval = 'DISAPPROVED'").get().n;
    const broken = db.prepare('SELECT COUNT(*) n FROM ads_urls WHERE ok = 0 AND fails >= 2').get().n;
    const inv = !!db.prepare("SELECT 1 FROM inventory_meta WHERE kind IN ('ads', 'ad_issues', 'urls') LIMIT 1").get() || !!db.prepare('SELECT 1 FROM ads_urls LIMIT 1').get();
    return { disapproved: inv ? disapproved : null, broken_urls: inv ? broken : null };
  }

  // ---------- Tính tất cả chỉ số ----------
  function values(R, { snap = null, days = null } = {}) {
    const r = raw(R), b = bizCfg(), mg = b.margin / 100, { a, l, w } = r;
    const hasAds = a.n > 0, hasIs = !!r.is.w, hasGsc = r.gsc.n > 0, hasGa = r.ga.n > 0 && r.ga.s > 0, hasSite = r.site.v > 0;
    const anyLeads = l.total > 0 || !!db.prepare('SELECT 1 FROM leads LIMIT 1').get();
    const anySales = !!db.prepare("SELECT 1 FROM leads WHERE contacted_at IS NOT NULL OR status IN ('won','lost') LIMIT 1").get();
    const anyMon = r.mon.n > 0;
    const aov = div(w.revenue, w.won) ?? (b.aov || null), cac = div(a.cost, w.won);
    const ltv = aov ? aov * (b.repeat || 1) * mg : null;
    const fee = (b.fee || 0) * ((days ?? R.days) / 30);
    const v = {
      impressions: hasAds ? a.impressions : null, cpm: hasAds ? div(a.cost * 1000, a.impressions) : null,
      search_is: hasIs ? r.is.si / r.is.w : null, lost_budget: hasIs && r.is.bl != null ? r.is.bl / r.is.w : null, lost_rank: hasIs && r.is.rl != null ? r.is.rl / r.is.w : null,
      top_is: r.is.tw ? r.is.ti / r.is.tw : null,
      org_impressions: hasGsc ? r.gsc.impressions : null, org_position: hasGsc && r.gsc.impressions ? r.gsc.pw / r.gsc.impressions : null,
      clicks: hasAds ? a.clicks : null, ctr: hasAds ? div(a.clicks, a.impressions) : null, cpc: hasAds ? div(a.cost, a.clicks) : null,
      org_clicks: hasGsc ? r.gsc.clicks : null, org_ctr: hasGsc ? div(r.gsc.clicks, r.gsc.impressions) : null,
      visits: hasSite ? r.site.v : null, click_match: hasSite && hasAds && a.clicks >= 20 ? Math.min(1.5, r.site.ad / a.clicks) : null,
      bounce: hasSite ? div(r.site.q, r.site.v) : null, engaged_rate: hasGa ? div(r.ga.e, r.ga.s) : null,
      avg_time: r.site.detail ? r.site.dur / r.site.detail / 1000 : null, mobile_share: hasSite ? div(r.site.mob, r.site.v) : null,
      invalid_rate: hasAds && a.clicks + a.invalid > 0 ? a.invalid / (a.clicks + a.invalid) : null, fraud_rate: r.fr.ad >= 10 ? r.fr.bad / r.fr.ad : null,
      leads: anyLeads ? l.valid : null, cvr: anyLeads && hasAds ? div(l.valid, a.clicks) : null, site_cvr: anyLeads && hasSite ? div(l.valid, r.site.v) : null,
      cpl: anyLeads && hasAds ? div(a.cost, l.valid) : null, cpa: hasAds ? div(a.cost, a.conv) : null,
      conv_gap: anyLeads && hasAds && l.valid >= 5 ? a.conv / l.valid : null, spam_rate: l.total ? l.spam / l.total : null,
      form_rate: r.fm.st >= 10 ? Math.min(1, r.fm.sub / r.fm.st) : null, calls: r.anyCalls ? r.calls : null,
      response_min: anySales ? r.median : null, fast_rate: anySales && l.valid ? l.fast / l.valid : null, contact_rate: anySales && l.valid ? l.contacted / l.valid : null,
      close_rate: anySales && l.valid ? w.won / l.valid : null, won: anySales ? w.won : null, cost_per_sale: anySales && hasAds ? cac : null,
      aov: div(w.revenue, w.won), cycle_days: w.cycle ?? null,
      revenue: anySales ? w.revenue : null, spend: hasAds ? a.cost : null,
      roas: w.revenue && a.cost ? w.revenue / a.cost : null, poas: w.revenue && a.cost ? (w.revenue * mg) / a.cost : null,
      profit: anySales && hasAds ? w.revenue * mg - a.cost : null,
      mer: w.revenue && a.cost + r.other + fee > 0 ? w.revenue / (a.cost + r.other + fee) : null,
      ltv, ltv_cac: ltv && cac ? ltv / cac : null,
      uptime: anyMon ? r.mon.up : null, load_ms: anyMon ? r.mon.ms : null,
      upload_err: r.up.n >= 5 ? r.up.err / r.up.n : null,
      ...(snap || {}),
    };
    return { v, raw: { cost: a.cost, clicks: a.clicks, impressions: a.impressions, leads: l.valid, won: w.won, revenue: w.revenue, other: r.other, fee } };
  }

  // Mục tiêu: Sếp đặt > mục tiêu tháng ở 💼 Kinh doanh (quy theo số ngày) > mức khuyến nghị
  function targetOf(m, c, R, b) {
    if (c.targets[m.id]) return { ...c.targets[m.id], source: 'user' };
    if (m.goal && business) {
      try {
        const goals = business.cfg().goals || {}, ym = R.to.slice(0, 7), key = goals[ym] ? ym : Object.keys(goals).filter((k) => k <= ym).sort().pop();
        const t = key ? goals[key]?.[m.goal] : null;
        if (t) {
          const dim = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5)), 0)).getUTCDate();
          const scaled = m.goal === 'cpl' ? t : (t * R.days) / dim;
          return m.lower || m.goal === 'cpl' ? { max: scaled, source: 'goal' } : m.goal === 'spend' ? { max: scaled * 1.1, source: 'goal' } : { min: scaled, source: 'goal' };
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
  function board(R, { cmp = 'prev', trend = true, now = Date.now() } = {}) {
    const c = cfg(), b = bizCfg(), snap = snapshot();
    const cur = values(R, { snap });
    const P = compareRange(R, cmp === 'year' ? 'year' : 'prev');
    const prev = values(P, { snap });
    // xu hướng 8 tuần (7 ngày) kết thúc ở ngày cuối của khoảng đang xem (không vượt quá hôm nay)
    const end = R.to > vnDate(now) ? vnDate(now) : R.to;
    const weeks = trend ? Array.from({ length: 8 }, (_, i) => { const to = addDays(end, -7 * (7 - i)); return { label: to.slice(5).split('-').reverse().join('/'), R: makeRange(addDays(to, -6), to) }; }) : [];
    const series = weeks.map((x) => values(x.R, { days: 7 }).v);
    const items = M.map((m) => {
      const value = cur.v[m.id], before = m.state === 'snap' ? null : prev.v[m.id], t = targetOf(m, c, R, b);
      const change = value != null && before != null && before !== 0 ? value / before - 1 : null;
      const better = change == null || m.lower == null || Math.abs(change) < 0.03 ? null : m.lower ? change < 0 : change > 0;
      const status = statusOf(value, t);
      return {
        id: m.id, group: m.g, label: m.label, fmt: m.fmt, lower: m.lower, snap: m.state === 'snap',
        value, prev: before, change, better, target: t, status, pinned: c.pinned.includes(m.id),
        text: fmtValue(m.fmt, value), prevText: fmtValue(m.fmt, before), targetText: t ? [t.min != null ? `≥ ${fmtValue(m.fmt, t.min)}` : '', t.max != null ? `≤ ${fmtValue(m.fmt, t.max)}` : ''].filter(Boolean).join(' và ') : '',
        trend: m.state === 'snap' ? [] : series.map((s) => s[m.id] ?? null),
        need: value == null ? NEED[m.src] : null,
      };
    });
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
      settings: { pinned: c.pinned, alert: c.alert, targets: c.targets, margin: b.margin },
    };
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

  // ---------- Cảnh báo hằng ngày (9h sáng) ----------
  async function tick(now = Date.now()) {
    const c = cfg();
    if (!c.alert || !telegram?.enabled?.()) return null;
    const hour = new Date(now + 7 * 3600_000).getUTCHours();
    if (hour < 9) return null;
    const today = vnDate(now), key = `kpi-alert|${today}`;
    if (db.prepare('SELECT 1 FROM alerts_sent WHERE key = ?').get(key)) return null;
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

  return { cfg, saveCfg, board, glossary, csv, tick, values, drivers };
}
