// F3.4 Checklist chuyên gia cho báo cáo audit: ~25 điểm kiểm tra theo 7 nhóm, mỗi điểm Đạt / Chưa đạt / Không rõ.
// Điểm nào tính được từ số liệu thì tự chấm (auto); còn lại chuyên viên trả lời (hoặc lấy từ dữ liệu khách đã kết nối: soát cài đặt,
// PMax, thử nghiệm mẫu quảng cáo…). Ra: điểm từng nhóm, điểm checklist, và kế hoạch việc cần làm theo tuần.

export const AREAS = [
  ['measure', 'Đo lường chuyển đổi', 3],
  ['keywords', 'Từ khóa & cụm từ tìm kiếm', 2],
  ['ads', 'Mẫu quảng cáo', 1],
  ['budget', 'Ngân sách & giá thầu', 2],
  ['targeting', 'Nhắm mục tiêu & cài đặt', 2],
  ['pmax', 'Performance Max', 1],
  ['protect', 'Chống click ảo & vị trí rác', 1],
];
// [key, nhóm, nội dung kiểm tra, vì sao quan trọng, cách sửa, mức (3 = nghiêm trọng, 2 = quan trọng, 1 = nên làm)]
export const CHECKS = [
  ['conv_tracking', 'measure', 'Có ghi nhận chuyển đổi', 'Không có chuyển đổi thì Google không biết khách nào là khách thật để tối ưu.', 'Cài theo dõi form, cuộc gọi, Zalo; kiểm tra bằng chế độ xem trước của Google Tag.', 3],
  ['conv_primary', 'measure', 'Chỉ hành động ra khách là "chuyển đổi chính"', 'Đếm cả xem trang / bấm nút làm Google tối ưu sai, số chuyển đổi đẹp mà không ra khách.', 'Mục tiêu → Chuyển đổi: đổi các hành động phụ (xem trang, cuộn) sang "Hành động phụ"; form / cuộc gọi đếm "Một lần".', 3],
  ['auto_tagging', 'measure', 'Bật tự động gắn thẻ (GCLID)', 'Không có mã click thì không nối được khách thật về từ khóa, không nhập được lead chất lượng.', 'Cài đặt tài khoản → Tự động gắn thẻ → bật.', 2],
  ['enhanced_conv', 'measure', 'Bật chuyển đổi nâng cao cho khách tiềm năng', 'Giữ lại 5–15% chuyển đổi bị mất do trình duyệt chặn cookie.', 'Chuyển đổi → Cài đặt → Chuyển đổi nâng cao cho khách hàng tiềm năng.', 1],
  ['offline_import', 'measure', 'Nhập lead chất lượng / đơn chốt về Google Ads', 'Google học từ khách thật thay vì mọi lượt điền form, CPA thật giảm rõ.', 'Nhập chuyển đổi ngoại tuyến (theo GCLID) hằng ngày cho lead hợp lệ và đơn chốt.', 2],
  ['neg_terms', 'keywords', 'Cụm từ tìm kiếm lãng phí dưới 5% chi phí', 'Tiền chảy vào lượt tìm không có ý định mua là phần lãng phí dễ cắt nhất.', 'Rà cụm từ tìm kiếm hằng tuần, thêm phủ định chính xác.', 3],
  ['kw_waste', 'keywords', 'Không có từ khóa tiêu nhiều tiền mà 0 chuyển đổi', 'Một vài từ khóa đắt có thể ăn hết ngân sách của cả chiến dịch.', 'Tạm dừng / hạ giá thầu từ khóa vượt 1,5 lần CPA mà chưa ra chuyển đổi.', 2],
  ['broad', 'keywords', 'Không chạy đối sánh rộng khi chưa đủ chuyển đổi', 'Đối sánh rộng không có dữ liệu chuyển đổi chuẩn sẽ mở ra rất nhiều tìm kiếm không liên quan.', 'Dùng cụm từ / chính xác cho từ khóa chủ lực; chỉ dùng rộng với giá thầu thông minh và ≥ 30 chuyển đổi/tháng.', 2],
  ['qs', 'keywords', 'Điểm chất lượng: dưới 15% chi phí vào từ khóa ≤ 4/10', 'Điểm thấp làm giá mỗi click cao hơn 25–60% so với đối thủ cùng vị trí.', 'Tách nhóm theo ý định, tiêu đề chứa từ khóa, trang đích nhanh và đúng nội dung.', 2],
  ['neg_lists', 'keywords', 'Có danh sách từ phủ định chung (việc làm, miễn phí, tự làm…)', 'Chặn sẵn các nhóm tìm kiếm không bao giờ ra khách cho mọi chiến dịch.', 'Công cụ → Danh sách từ khóa phủ định → tạo và gắn cho mọi chiến dịch Tìm kiếm.', 1],
  ['ctr', 'ads', 'Tỉ lệ click mạng tìm kiếm từ 3%', 'CTR thấp kéo điểm chất lượng xuống và đẩy giá click lên.', 'Viết lại quảng cáo: tiêu đề chứa từ khóa, ưu đãi rõ, lời kêu gọi hành động.', 2],
  ['rsa_test', 'ads', 'Mỗi nhóm quảng cáo có từ 2 mẫu để so sánh', 'Có 2 mẫu mới biết cách viết nào ra khách hơn; 1 mẫu thì không bao giờ cải thiện được.', 'Thêm 1 mẫu thách đấu khác hẳn (ưu đãi, góc tiếp cận) cho các nhóm tốn tiền nhất.', 1],
  ['assets', 'ads', 'Có đủ tiện ích: đường dẫn trang web, chú thích, cuộc gọi, hình ảnh', 'Tiện ích làm quảng cáo to hơn, CTR tăng 10–15% mà không tốn thêm.', 'Tài sản → thêm ít nhất 4 đường dẫn, 4 chú thích, số điện thoại, hình ảnh.', 1],
  ['budget_lost', 'budget', 'Chiến dịch hiệu quả không bị hết ngân sách', 'Chiến dịch đang ra khách rẻ mà mất lượt hiển thị vì hết tiền là cơ hội bỏ lỡ.', 'Dời ngân sách từ chiến dịch kém sang, tăng dần 20–30%/lần.', 2],
  ['rank_lost', 'budget', 'Không mất quá nửa lượt hiển thị do xếp hạng', 'Mất do xếp hạng = đối thủ đang thắng đấu giá.', 'Cải thiện quảng cáo & trang đích trước khi tăng giá thầu.', 1],
  ['poor_campaigns', 'budget', 'Không có chiến dịch lớn có CPA gấp đôi trung bình', 'Chiến dịch kém kéo CPA cả tài khoản lên.', 'Thu hẹp từ khóa, thêm phủ định, chỉnh giờ / thiết bị / khu vực, hoặc gộp vào chiến dịch tốt.', 2],
  ['bidding', 'budget', 'Chiến lược giá thầu hợp với lượng chuyển đổi', 'CPA / ROAS mục tiêu khi chưa đủ ~15 chuyển đổi/30 ngày làm chiến dịch "học" mãi, giá thất thường.', 'Ít chuyển đổi: Tối đa hoá lượt click có giới hạn CPC hoặc Tối đa hoá chuyển đổi không đặt mục tiêu.', 2],
  ['autoapply', 'budget', 'Tắt "Tự động áp dụng đề xuất"', 'Google có thể tự thêm từ khóa rộng, tăng ngân sách mà chủ tài khoản không biết.', 'Đề xuất → Tự động áp dụng → bỏ tích tất cả.', 2],
  ['location', 'targeting', 'Vị trí: chỉ "Hiện diện", đúng tỉnh / thành phục vụ', '"Hiện diện hoặc quan tâm" cho người ở nơi khác thấy quảng cáo — click không thể thành khách.', 'Cài đặt chiến dịch → Vị trí → Tùy chọn vị trí → Hiện diện.', 3],
  ['networks', 'targeting', 'Chiến dịch Tìm kiếm tắt Mạng hiển thị (và Đối tác tìm kiếm)', 'Tiền bị chia sang banner kém chất lượng, CPA cao hơn nhiều lần.', 'Cài đặt chiến dịch → Mạng → bỏ tích Mạng hiển thị, Đối tác tìm kiếm.', 3],
  ['schedule', 'targeting', 'Lịch chạy theo giờ có người nghe máy / trả lời', 'Khách gọi ngoài giờ không ai nghe là mất khách đã trả tiền click.', 'Cài đặt chiến dịch → Lịch quảng cáo, hoặc giảm giá thầu ngoài giờ.', 1],
  ['pmax_brand', 'pmax', 'PMax loại trừ tên thương hiệu', 'PMax nhận công các lượt tìm tên công ty — trông hiệu quả hơn thực tế.', 'Chiến dịch PMax → Cài đặt → Loại trừ thương hiệu.', 2],
  ['pmax_assets', 'pmax', 'Nhóm tài sản PMax đủ tài sản, có video thật', 'Thiếu tài sản / video thì Google tự ghép, phân phối kém, CPA cao.', 'Mỗi nhóm: ≥ 5 tiêu đề, 3 mô tả, 3 ảnh ngang, 3 ảnh vuông, logo, 1 video.', 1],
  ['pmax_terms', 'pmax', 'Đã rà cụm từ tìm kiếm & kênh của PMax', 'PMax có thể dồn tiền vào Hiển thị / YouTube ít ra khách.', 'Xem báo cáo kênh và cụm từ tìm kiếm PMax, thêm phủ định cấp chiến dịch.', 1],
  ['ip_block', 'protect', 'Có theo dõi & chặn click ảo', 'Ngành cạnh tranh có thể mất 10–20% ngân sách vì click ảo từ đối thủ / công cụ.', 'Theo dõi IP click quảng cáo, chặn IP click lặp lại (tối đa 500 IP/chiến dịch).', 2],
  ['placements', 'protect', 'Loại trừ ứng dụng / game / vị trí rác', 'Quảng cáo Hiển thị / PMax trong game di động gần như không ra khách.', 'Loại trừ vị trí cấp tài khoản: danh mục ứng dụng di động, game.', 1],
].map(([key, area, label, why, fix, weight]) => ({ key, area, label, why, fix, weight }));
export const CHECK_KEYS = new Set(CHECKS.map((c) => c.key));
const STATUS = new Set(['pass', 'fail', 'na']);

// Tự chấm từ số liệu CSV / khách đã kết nối (dùng chung số liệu với analyze() trong audit.js)
export function autoChecks({ campaigns = [], keywords = [], terms = [] }, R) {
  const out = {}, T = R.totals, F = (area) => R.findings.find((f) => f.area === area);
  const set = (k, ok, note) => { out[k] = { status: ok ? 'pass' : 'fail', note, auto: true }; };
  if (T.cost > 0) set('conv_tracking', T.conv > 0, T.conv > 0 ? `${Math.round(T.conv * 10) / 10} chuyển đổi` : 'Không có chuyển đổi nào');
  if (terms.length) { const w = F('Cụm từ tìm kiếm')?.waste || 0; set('neg_terms', !T.cost || w / T.cost < 0.05, `Lãng phí ${Math.round((T.cost ? w / T.cost : 0) * 100)}% chi phí`); }
  if (keywords.length) {
    set('kw_waste', !F('Từ khóa'), F('Từ khóa')?.title || 'Không có từ khóa đắt mà 0 chuyển đổi');
    const withQs = keywords.filter((k) => k.qs != null && k.cost > 0);
    if (withQs.length >= 3) set('qs', !F('Điểm chất lượng'), F('Điểm chất lượng')?.title || 'Đạt');
    const m = (k) => String(k.match || '').toLowerCase(), mc = keywords.reduce((s, k) => s + (m(k) ? k.cost : 0), 0);
    const broad = keywords.filter((k) => /broad|rộng/.test(m(k))).reduce((s, k) => s + k.cost, 0);
    if (mc > 0) set('broad', broad / mc <= 0.6 || T.conv >= 30 * (R.days / 30), `Đối sánh rộng ${Math.round(broad / mc * 100)}% chi phí, ${Math.round(T.conv)} chuyển đổi`);
  }
  if (T.ctr != null && T.impr > 1000) set('ctr', T.ctr >= 0.03, `CTR ${(T.ctr * 100).toFixed(1).replace('.', ',')}%`);
  if (campaigns.length) {
    if (campaigns.some((c) => c.lost_budget != null)) set('budget_lost', !F('Ngân sách'), F('Ngân sách')?.title || 'Không chiến dịch hiệu quả nào hết ngân sách');
    if (campaigns.some((c) => c.lost_rank != null)) set('rank_lost', !F('Xếp hạng'), F('Xếp hạng')?.title || 'Đạt');
    if (T.cpa) set('poor_campaigns', !F('Chiến dịch'), F('Chiến dịch')?.title || 'Đạt');
  }
  return out;
}

// Ghép: câu trả lời của chuyên viên < số liệu khách đã kết nối < tự chấm từ số liệu (số liệu thắng)
export function scoreChecks({ answers = {}, auto = {}, hasPmax = null }) {
  const items = CHECKS.map((c) => {
    const a = auto[c.key] || (STATUS.has(answers[c.key]) ? { status: answers[c.key], note: '', auto: false } : { status: 'unknown', note: '', auto: false });
    const skip = c.area === 'pmax' && hasPmax === false;
    return { ...c, ...(skip ? { status: 'na', note: 'Không chạy Performance Max', auto: true } : a) };
  });
  const areas = AREAS.map(([key, label, w]) => {
    const its = items.filter((i) => i.area === key && ['pass', 'fail'].includes(i.status));
    const tot = its.reduce((s, i) => s + i.weight, 0), ok = its.filter((i) => i.status === 'pass').reduce((s, i) => s + i.weight, 0);
    return { key, label, weight: w, answered: its.length, total: items.filter((i) => i.area === key && i.status !== 'na').length, score: tot ? Math.round(ok / tot * 100) : null };
  });
  const sc = areas.filter((a) => a.score != null), wt = sc.reduce((s, a) => s + a.weight, 0);
  const answered = items.filter((i) => ['pass', 'fail'].includes(i.status)).length;
  return { items, areas, answered, total: items.filter((i) => i.status !== 'na').length,
    score: wt && answered >= 6 ? Math.round(sc.reduce((s, a) => s + a.score * a.weight, 0) / wt) : null };
}

// Kế hoạch việc cần làm: chưa đạt + phát hiện từ số liệu, xếp theo mức nghiêm trọng & tiền ảnh hưởng → tuần 1 / tuần 2 / tháng đầu
export function actionPlan(checks, findings = []) {
  const byArea = { 'Cụm từ tìm kiếm': 'neg_terms', 'Từ khóa': 'kw_waste', 'Điểm chất lượng': 'qs', 'Ngân sách': 'budget_lost', 'Xếp hạng': 'rank_lost', 'Chiến dịch': 'poor_campaigns', 'Quảng cáo': 'ctr', 'Đo lường': 'conv_tracking', 'Loại đối sánh': 'broad' };
  const money = new Map(findings.map((f) => [byArea[f.area], f.monthly || 0]));
  const tasks = checks.items.filter((i) => i.status === 'fail').map((i) => ({ key: i.key, area: AREAS.find((a) => a[0] === i.area)[1], title: i.label, why: i.why, how: i.fix, weight: i.weight, monthly: money.get(i.key) || 0 }))
    .sort((a, b) => b.weight - a.weight || b.monthly - a.monthly);
  const when = (t, i) => (t.weight >= 3 || (i < 3 && t.weight >= 2) ? 'Tuần 1' : t.weight >= 2 ? 'Tuần 2' : 'Trong tháng đầu');
  return tasks.map((t, i) => ({ ...t, when: when(t, i) }));
}

// Lấy câu trả lời hợp lệ từ form
export function cleanAnswers(a) {
  const out = {};
  for (const [k, v] of Object.entries(a || {})) if (CHECK_KEYS.has(k) && STATUS.has(v)) out[k] = v;
  return out;
}
