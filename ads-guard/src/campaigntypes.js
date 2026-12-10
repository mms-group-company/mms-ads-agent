// 🧩 Hướng dẫn cài đặt & theo dõi chuyển đổi theo từng dạng chiến dịch Google Ads.
// Mỗi dạng: khi nào nên dùng, ngân sách tối thiểu, các bước dựng, nên tính chuyển đổi nào (chính / phụ), bẫy thường gặp,
// cộng phần TỰ KIỂM TRA từ số liệu thật 30 ngày (ads_daily theo campaign.advertising_channel_type, ads_conv_daily,
// ads_placements, search_terms, khách tiềm năng từ website qua gclid).
import { toRange, vnDate } from './range.js';
import { localKind } from './maps.js';

// Dạng chiến dịch Google Ads → mã advertising_channel_type
export const TYPES = ['SEARCH', 'PERFORMANCE_MAX', 'DISPLAY', 'VIDEO', 'DEMAND_GEN', 'SHOPPING', 'SMART', 'MULTI_CHANNEL', 'HOTEL'];
const ALIAS = { DISCOVERY: 'DEMAND_GEN', LOCAL: 'SMART', LOCAL_SERVICES: 'SMART', APP: 'MULTI_CHANNEL' };
export const typeOf = (ch) => { const c = String(ch || '').toUpperCase(); return ALIAS[c] || (TYPES.includes(c) ? c : null); };

// Hạng mục chuyển đổi "nhẹ" — không phải khách thật; để làm mục tiêu chính thì PMax / Hiển thị / Demand Gen sẽ đi săn lượt xem trang
export const WEAK = new Set(['PAGE_VIEW', 'ENGAGEMENT', 'DEFAULT', 'OUTBOUND_CLICK', 'ADD_TO_CART', 'BEGIN_CHECKOUT', 'GET_DIRECTIONS', 'STORE_VISIT']);
const isWeak = (cat, name, type) => WEAK.has(String(cat || '').toUpperCase()) || !!localKind({ name, category: cat, type }) || /page ?view|xem trang|scroll|cuộn|thời gian|engag/i.test(String(name || ''));

export const GUIDES = {
  SEARCH: {
    name: 'Tìm kiếm (Search)', icon: '🔎', batch: 1, track: true,
    when: 'Khách đang chủ động tìm dịch vụ trên Google ("niềng răng gần đây", "sửa máy lạnh quận 7"). Nên là chiến dịch đầu tiên của mọi tài khoản dịch vụ.',
    not: 'Sản phẩm mới chưa ai biết để tìm — khi đó cần Video / Demand Gen để tạo nhu cầu trước.',
    budget: 'Tối thiểu ≈ 10 lượt click/ngày × CPC ngành. Dưới mức này chiến dịch không đủ dữ liệu để học.',
    steps: [
      'Tách chiến dịch theo nhóm dịch vụ, mỗi nhóm quảng cáo 5–15 từ khóa cùng ý định (dùng bước 4 "Từ khóa & chiến dịch").',
      'Mạng: TẮT "Mạng hiển thị", cân nhắc tắt "Đối tác tìm kiếm" lúc mới chạy.',
      'Vị trí: chọn "Hiện diện" (người đang ở khu vực), không phải "Hiện diện hoặc quan tâm".',
      'Đối sánh: bắt đầu bằng cụm từ / chính xác; chỉ mở rộng khi đã có ≥ 30 chuyển đổi/tháng.',
      'Thêm danh sách từ khóa phủ định ngay từ đầu (miễn phí, học nghề, tuyển dụng, là gì…).',
      'Mỗi nhóm 1 quảng cáo đáp ứng (RSA) với ≥ 10 tiêu đề, 4 mô tả; đủ tiện ích: chú thích, sitelink, cuộc gọi, vị trí.',
      'Giá thầu: bắt đầu "Tối đa hoá lượt click" có trần CPC, chuyển "Tối đa hoá chuyển đổi" khi có ≥ 15 chuyển đổi/30 ngày.',
    ],
    conv: {
      primary: ['Gửi form (lead) — gắn gclid, đẩy về Google qua Ads Guard', 'Cuộc gọi từ quảng cáo ≥ 60 giây', 'Bấm gọi / Zalo trên website (đã lọc click ảo)', 'Khách chốt đơn (tải lên ngoại tuyến từ trang Khách tiềm năng)'],
      secondary: ['Xem trang, cuộn trang, thời gian trên trang — chỉ để quan sát'],
    },
    traps: ['Bật Mạng hiển thị trong chiến dịch Tìm kiếm → tiền chảy sang web rác.', 'Đối sánh rộng + Tối đa hoá chuyển đổi khi chưa có dữ liệu → từ khóa lạc đề.', 'Không xem "Cụm từ tìm kiếm" hằng tuần.'],
  },
  PERFORMANCE_MAX: {
    name: 'Performance Max (PMax)', icon: '⚡', batch: 1, track: true,
    when: 'Đã có Tìm kiếm chạy ổn và ≥ 30 chuyển đổi THẬT/tháng; muốn mở rộng sang YouTube, Hiển thị, Gmail, Maps, Khám phá trong 1 chiến dịch.',
    not: 'Tài khoản mới, chưa đo chuyển đổi chuẩn — PMax sẽ tối ưu theo bất cứ thứ gì được tính là chuyển đổi (kể cả lượt xem trang, click ảo).',
    budget: 'Tối thiểu ≈ 3 × CPA mục tiêu mỗi ngày; chạy ít nhất 4–6 tuần trước khi đánh giá.',
    steps: [
      'Mục tiêu chuyển đổi của chiến dịch: CHỈ chọn form / cuộc gọi / đơn hàng — bỏ hết lượt xem trang, tương tác.',
      'Nhóm thành phần (asset group) theo từng dịch vụ: ≥ 5 tiêu đề, 5 mô tả, 15 ảnh (ngang, vuông, dọc), logo, ≥ 1 video thật (không để Google tự ghép).',
      'Tín hiệu đối tượng: danh sách khách hàng (số điện thoại đã đồng ý), người đã vào website, cụm từ tìm kiếm của khách thật.',
      'Tắt "Mở rộng URL cuối cùng" hoặc loại trừ trang tuyển dụng, blog, chính sách.',
      'Loại trừ từ khóa thương hiệu (cấp tài khoản) để PMax không "ăn" khách đã tìm tên công ty.',
      'Liên kết Google Business Profile nếu có cửa hàng — PMax sẽ hiện trên Google Maps (xem tab Google Maps ở trang Chuyển đổi).',
      'Loại trừ vị trí đặt: ứng dụng di động / game ở cấp tài khoản (danh sách loại trừ nội dung).',
    ],
    conv: {
      primary: ['Form / cuộc gọi / Zalo đã lọc click ảo (Ads Guard)', 'Khách chốt đơn tải lên ngoại tuyến (tốt nhất cho PMax)'],
      secondary: ['Hành động trên Maps (chỉ đường, gọi từ Maps) — để quan sát, chỉ đặt làm chính khi kinh doanh tại cửa hàng', 'Xem trang / tương tác'],
    },
    traps: ['Để "Lượt xem trang" là chuyển đổi chính → báo cáo đẹp, không ra khách.', 'Không có video → Google tự làm video chất lượng thấp.', 'PMax chạy chung từ khóa thương hiệu → tưởng hiệu quả nhưng là khách cũ.'],
  },
  DISPLAY: {
    name: 'Hiển thị (Display)', icon: '🖼️', batch: 1, track: true,
    when: 'Tiếp thị lại người đã vào website; nhắc thương hiệu với chi phí thấp.',
    not: 'Tìm khách mới cho dịch vụ cần gấp — click Hiển thị chất lượng thấp, nhiều click nhầm trong ứng dụng.',
    budget: 'Tiếp thị lại: 50.000–150.000 ₫/ngày là đủ với website nhỏ.',
    steps: [
      'Ưu tiên tiếp thị lại: danh sách người vào website 30 ngày (trừ người đã gửi form).',
      'Loại trừ vị trí: ứng dụng di động (mobileapp::), game, trang dành cho trẻ em; loại trừ "Nội dung chưa gắn nhãn".',
      'Giới hạn tần suất 3–5 lần/người/ngày.',
      'Quảng cáo hiển thị đáp ứng: ảnh thật, logo, tiêu đề ngắn có lời kêu gọi.',
      'Giá thầu: CPC thủ công hoặc Tối đa hoá chuyển đổi với CPA mục tiêu thấp — tránh Tối đa hoá lượt click.',
    ],
    conv: {
      primary: ['Form / cuộc gọi (click qua)'],
      secondary: ['Chuyển đổi xem qua (view-through) — KHÔNG tính vào cột chuyển đổi khi đánh giá', 'Lượt xem trang'],
    },
    traps: ['Không loại trừ ứng dụng → 50–80% ngân sách vào game, click nhầm.', 'Đọc số "Tất cả chuyển đổi" có view-through → tưởng hiệu quả.'],
  },
  VIDEO: {
    name: 'Video / YouTube', icon: '▶️', batch: 1, track: true,
    when: 'Xây nhận biết, giải thích dịch vụ phức tạp; tiếp thị lại người xem video.',
    not: 'Muốn ra form ngay với ngân sách nhỏ — Video ra chuyển đổi trực tiếp rất ít, đánh giá bằng lượt xem và lượt tìm thương hiệu tăng.',
    budget: '≥ 100.000 ₫/ngày; CPV (giá/lượt xem) thường 200–800 ₫.',
    steps: [
      'Video 15–30 giây, nêu vấn đề trong 5 giây đầu (trước nút Bỏ qua), có logo và lời kêu gọi.',
      'Liên kết kênh YouTube với tài khoản Google Ads để tạo danh sách người xem.',
      'Loại trừ: kênh trẻ em, game, nội dung chưa gắn nhãn; loại trừ ứng dụng di động.',
      'Muốn ra khách: dạng "Video hành động" (nay nằm trong Demand Gen) + nút kêu gọi + form/landing có Ads Guard.',
      'Theo dõi: lượt xem ≥ 30 giây, lượt tìm tên thương hiệu trên Tìm kiếm tăng sau khi chạy.',
    ],
    conv: {
      primary: ['Form / cuộc gọi từ click (nếu chạy video hành động)'],
      secondary: ['Lượt xem có tương tác (engaged-view)', 'Người đăng ký kênh / xem tiếp video'],
    },
    traps: ['Đánh giá Video bằng CPA như Tìm kiếm → tắt nhầm chiến dịch đang nuôi thương hiệu.', 'Không loại trừ kênh trẻ em / game → lượt xem rẻ nhưng vô ích.'],
  },
  DEMAND_GEN: {
    name: 'Demand Gen (Tạo nhu cầu)', icon: '✨', batch: 1, track: true,
    when: 'Tạo nhu cầu trên YouTube (kể cả Shorts), Khám phá, Gmail bằng hình ảnh / video đẹp; tìm khách giống khách hiện tại.',
    not: 'Ngân sách nhỏ, chưa có danh sách khách hàng hoặc chưa có chuyển đổi thật để Google học.',
    budget: 'Google khuyên ≥ 15 × CPA mục tiêu mỗi ngày trong giai đoạn học; tối thiểu ≈ 200.000 ₫/ngày.',
    steps: [
      'Đối tượng: phân khúc tương tự (lookalike) từ danh sách khách hàng / người chuyển đổi.',
      'Thành phần: ảnh ngang + vuông + dọc, video dọc cho Shorts, tiêu đề ngắn.',
      'Mục tiêu chuyển đổi: chỉ form / cuộc gọi / đơn — bỏ lượt xem trang.',
      'Kênh: bắt đầu "Tất cả kênh Google", sau 2–3 tuần xem báo cáo kênh và tắt kênh kém.',
      'Kiên nhẫn 2–3 tuần học; không sửa ngân sách quá 20%/lần.',
    ],
    conv: {
      primary: ['Form / cuộc gọi đã lọc click ảo', 'Khách chốt đơn tải lên ngoại tuyến'],
      secondary: ['Chuyển đổi xem qua / tương tác (Demand Gen tính cả view-through) — xem riêng'],
    },
    traps: ['Lấy số chuyển đổi Demand Gen (có view-through) so với Tìm kiếm.', 'Mục tiêu là lượt xem trang → ra rất nhiều "chuyển đổi" rẻ nhưng 0 khách.'],
  },
  SHOPPING: {
    name: 'Mua sắm (Shopping)', icon: '🛒', batch: 2, track: true,
    when: 'Bán sản phẩm có giá trên website thương mại điện tử (có giỏ hàng, giá rõ ràng).',
    not: 'Dịch vụ (spa, nha khoa, sửa chữa) — Shopping không dùng được; dùng Tìm kiếm / PMax.',
    budget: 'Tối thiểu ≈ 10 click/ngày × CPC; đặt mục tiêu ROAS khi có ≥ 30 đơn/tháng.',
    steps: [
      'Tạo tài khoản Google Merchant Center (merchants.google.com), xác minh và xác nhận quyền sở hữu website.',
      'Thêm nguồn cấp sản phẩm: plugin WooCommerce / Haravan / Sapo, hoặc Google Sheets (id, tiêu đề, mô tả, link, ảnh, giá, tình trạng còn hàng, thương hiệu).',
      'Khai báo chính sách giao hàng & đổi trả trong Merchant Center; giá trên nguồn cấp phải khớp giá trên website.',
      'Liên kết Merchant Center với Google Ads (Công cụ → Tài khoản được liên kết).',
      'Xử lý sản phẩm bị từ chối trong mục Chẩn đoán trước khi chạy.',
      'Tạo chiến dịch Mua sắm (hoặc PMax có nguồn cấp); chia nhóm sản phẩm theo biên lợi nhuận.',
      'Đo chuyển đổi "Mua hàng" CÓ GIÁ TRỊ ĐƠN (value) để đặt giá thầu theo ROAS.',
    ],
    conv: {
      primary: ['Mua hàng (purchase) có giá trị đơn hàng thật'],
      secondary: ['Thêm vào giỏ, bắt đầu thanh toán — chỉ quan sát'],
    },
    traps: ['Đo "Mua hàng" không có giá trị → không dùng được ROAS mục tiêu.', 'Giá nguồn cấp khác giá website → sản phẩm bị từ chối, tài khoản có thể bị tạm ngưng.', 'Đặt "Thêm vào giỏ" làm chuyển đổi chính.'],
  },
  SMART: {
    name: 'Thông minh (Smart)', icon: '🪄', batch: 2, track: true,
    when: 'Cửa hàng nhỏ, không có người chạy quảng cáo; muốn bật nhanh quảng cáo trên Tìm kiếm + Maps.',
    not: 'Muốn kiểm soát từ khóa, phủ định, giá thầu — nên nâng cấp sang Tìm kiếm thường (chế độ Chuyên gia).',
    budget: '50.000–200.000 ₫/ngày.',
    steps: [
      'Liên kết Google Business Profile (bắt buộc để hiện trên Maps và đo hành động tại địa phương).',
      'Chọn "chủ đề từ khóa" sát dịch vụ; xoá chủ đề rộng Google tự thêm.',
      'Trang đích: dùng website có Ads Guard (đừng dùng trang tự tạo của Google) để đo form, gọi, Zalo.',
      'Xem báo cáo cụm từ tìm kiếm hằng tuần, loại chủ đề kém.',
      'Khi chi > 5 triệu/tháng hoặc cần phủ định chi tiết: chuyển sang chiến dịch Tìm kiếm.',
    ],
    conv: {
      primary: ['Cuộc gọi, form trên website (Ads Guard)'],
      secondary: ['Chỉ đường / gọi từ Maps (hành động tại địa phương) — Smart tự tính, xem tab Google Maps'],
    },
    traps: ['Không thêm được phủ định chi tiết → tốn tiền vào từ khóa lạc đề.', 'Smart đếm lượt bấm chỉ đường là chuyển đổi — không phải khách đã đến.'],
  },
  MULTI_CHANNEL: {
    name: 'Ứng dụng (App)', icon: '📱', batch: 3, track: false,
    when: 'Quảng bá lượt cài đặt / hành động trong ứng dụng di động.',
    not: 'Doanh nghiệp không có ứng dụng — không dùng.',
    budget: '≥ 50 × giá mỗi lượt cài đặt mục tiêu mỗi ngày.',
    steps: ['Liên kết Firebase / Google Play Console hoặc công cụ đo (AppsFlyer, Adjust).', 'Đo sự kiện trong ứng dụng (đăng ký, mua), không chỉ lượt cài.', 'Cung cấp video dọc + ảnh + văn bản.'],
    conv: { primary: ['Sự kiện trong ứng dụng (đăng ký, mua)'], secondary: ['Lượt cài đặt'] },
    traps: ['Ads Guard đo website, chưa đo được sự kiện trong ứng dụng — chỉ hiển thị chi phí.'],
  },
  HOTEL: {
    name: 'Khách sạn (Hotel)', icon: '🏨', batch: 3, track: false,
    when: 'Khách sạn / homestay muốn hiện giá phòng trên Google Hotels & Maps.',
    not: 'Không có hệ thống đặt phòng kết nối Google (Hotel Center).',
    budget: 'Theo hoa hồng / CPC trên mỗi lượt đặt.',
    steps: ['Đăng ký Hotel Center và kết nối đối tác giá phòng (channel manager / booking engine).', 'Liên kết Hotel Center với Google Ads.', 'Đo đặt phòng bằng thẻ đo của booking engine.'],
    conv: { primary: ['Đặt phòng (có giá trị)'], secondary: ['Bấm "Xem giá"'] },
    traps: ['Ads Guard chưa đọc dữ liệu đặt phòng của booking engine — chỉ hiển thị chi phí.'],
  },
};

const round1 = (v) => Math.round(v * 10) / 10;
const safe = (fn, d) => { try { return fn(); } catch { return d; } };

export function makeCampaignTypes(db, settings) {
  function report(range = 30, now = Date.now()) {
    const R = toRange(range, now), from = vnDate(R.since), to = vnDate(R.until);
    // 1) Số liệu theo chiến dịch → gom theo dạng
    const camps = safe(() => db.prepare(`SELECT campaign_id, MAX(campaign_name) name, MAX(channel) channel, SUM(impressions) impressions, SUM(clicks) clicks, SUM(cost) cost,
      SUM(conversions) conv, SUM(conv_value) conv_value, SUM(COALESCE(invalid_clicks,0)) invalid FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY campaign_id`).all(from, to), []);
    const cat = new Map(safe(() => db.prepare('SELECT campaign_id, channel, name FROM ads_campaign_catalog').all(), []).map((r) => [String(r.campaign_id), r]));
    const typeOfCamp = new Map();
    for (const c of camps) typeOfCamp.set(String(c.campaign_id), typeOf(c.channel || cat.get(String(c.campaign_id))?.channel));
    for (const [id, r] of cat) if (!typeOfCamp.get(id)) typeOfCamp.set(id, typeOf(r.channel));

    const blank = () => ({ campaigns: 0, active: 0, impressions: 0, clicks: 0, cost: 0, conv: 0, conv_value: 0, invalid: 0, leads: 0, leadsOk: 0, weakConv: 0, allConvRows: 0, appCost: 0, placeCost: 0, names: [] });
    const by = Object.fromEntries(TYPES.map((t) => [t, blank()]));
    for (const c of camps) {
      const t = typeOfCamp.get(String(c.campaign_id)); if (!t) continue;
      const s = by[t]; s.campaigns++; if (c.cost > 0) s.active++;
      for (const k of ['impressions', 'clicks', 'cost', 'conv', 'conv_value', 'invalid']) s[k] += Number(c[k]) || 0;
      if (s.names.length < 5) s.names.push(c.name);
    }
    // 2) Khách tiềm năng thật từ website theo dạng (gclid → chiến dịch)
    const leadRows = safe(() => db.prepare(`SELECT g.campaign_id, COUNT(*) n, SUM(CASE WHEN l.quality = 'ok' THEN 1 ELSE 0 END) ok FROM leads l JOIN gclid_map g ON g.gclid = l.gclid
      WHERE l.created_at BETWEEN ? AND ? AND l.gclid IS NOT NULL AND l.gclid != '' GROUP BY g.campaign_id`).all(R.since, R.until), []);
    for (const r of leadRows) { const t = typeOfCamp.get(String(r.campaign_id)); if (t) { by[t].leads += r.n; by[t].leadsOk += r.ok || 0; } }
    // 3) Chuyển đổi Google theo hành động: tỷ lệ đến từ hành động "nhẹ"
    const acts = new Map(safe(() => db.prepare('SELECT id, name, category, type, primary_goal FROM ads_conv_actions').all(), []).map((a) => [String(a.id), a]));
    const cRows = safe(() => db.prepare('SELECT campaign_id, action_id, MAX(action_name) action_name, MAX(category) category, SUM(conversions) conv FROM ads_conv_daily WHERE date BETWEEN ? AND ? GROUP BY campaign_id, action_id').all(from, to), []);
    const weakActs = Object.fromEntries(TYPES.map((t) => [t, new Map()]));
    for (const r of cRows) {
      const t = typeOfCamp.get(String(r.campaign_id)); if (!t || !(r.conv > 0)) continue;
      const a = acts.get(String(r.action_id)), name = r.action_name || a?.name, catg = r.category || a?.category;
      by[t].allConvRows += r.conv;
      if (isWeak(catg, name, a?.type)) { by[t].weakConv += r.conv; weakActs[t].set(name, (weakActs[t].get(name) || 0) + r.conv); }
    }
    // 4) Vị trí đặt ứng dụng / game (Hiển thị, Video, PMax, Demand Gen)
    for (const p of safe(() => db.prepare('SELECT placement, type, campaign_id, channel, cost FROM ads_placements').all(), [])) {
      const t = typeOfCamp.get(String(p.campaign_id)) || typeOf(p.channel); if (!t) continue;
      by[t].placeCost += Number(p.cost) || 0;
      if (/MOBILE_APP|mobileapp::|YOUTUBE_CHANNEL.*KIDS/i.test(`${p.type} ${p.placement}`)) by[t].appCost += Number(p.cost) || 0;
    }
    // 5) Tín hiệu chung
    const primary = [...acts.values()].filter((a) => a.primary_goal);
    const weakPrimary = primary.filter((a) => isWeak(a.category, a.name, a.type));
    const hasPurchase = primary.some((a) => /PURCHASE/i.test(a.category || '') || /mua hàng|purchase|đơn hàng/i.test(a.name || ''));
    const loc = safe(() => JSON.parse(settings?.get?.('_adsLocation') || 'null'), null);
    const terms = safe(() => db.prepare(`SELECT SUM(cost) cost, SUM(CASE WHEN conversions = 0 THEN cost ELSE 0 END) waste FROM search_terms`).get(), null);

    const types = TYPES.map((t) => {
      const g = GUIDES[t], s = by[t], checks = [];
      const add = (level, title, detail, fix) => checks.push({ level, title, detail, fix: fix || null });
      const cpa = s.conv > 0 ? s.cost / s.conv : null, weakShare = s.allConvRows > 0 ? s.weakConv / s.allConvRows : null;
      if (g.track && s.cost > 0) {
        if (s.conv === 0 && s.leads === 0) add(s.cost > 2_000_000 ? 'bad' : 'warn', 'Chi tiền nhưng chưa có chuyển đổi nào', `Đã chi ${Math.round(s.cost).toLocaleString('vi-VN')} ₫ trong ${R.days} ngày, Google và website đều chưa ghi chuyển đổi.`, 'tracking');
        if (weakShare != null && weakShare >= 0.3) {
          const top = [...weakActs[t].entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n, v]) => `${n} (${round1(v)})`).join(', ');
          add(['PERFORMANCE_MAX', 'DISPLAY', 'DEMAND_GEN', 'VIDEO'].includes(t) ? 'bad' : 'warn', `${Math.round(weakShare * 100)}% chuyển đổi là hành động "nhẹ"`,
            `Không phải khách thật: ${top}. Chiến dịch tự động sẽ đi săn các hành động này. Đặt chúng thành chuyển đổi PHỤ.`, 'tracking');
        }
        if (s.conv >= 5 && s.leads === 0 && t !== 'VIDEO' && t !== 'SMART') add('warn', 'Google báo chuyển đổi nhưng website không ghi khách nào',
          `Google: ${round1(s.conv)} chuyển đổi; website: 0 khách tiềm năng có mã click từ dạng này. Kiểm tra: mã gclid có được giữ khi vào trang? chuyển đổi có bị đếm trùng / view-through?`, 'tracking');
        else if (s.conv > 0 && s.leads > 0 && s.conv / s.leads >= 3 && t !== 'SMART') add('warn', `Google đếm gấp ${round1(s.conv / s.leads)} lần số khách thật`,
          `Google: ${round1(s.conv)} chuyển đổi; website: ${s.leads} khách. Thường do đếm "Mọi lượt" thay vì "Một lượt", hoặc tính cả xem qua / hành động nhẹ.`, 'tracking');
        if (s.clicks > 50 && s.invalid / (s.clicks + s.invalid) > 0.1) add('warn', `Click không hợp lệ ${Math.round(s.invalid / (s.clicks + s.invalid) * 100)}%`, 'Cao hơn mức thường (≤ 10%). Xem trang Click ảo để chặn IP / vị trí đặt.');
        if (s.placeCost > 0 && s.appCost / s.placeCost > 0.15) add('bad', `${Math.round(s.appCost / s.placeCost * 100)}% chi phí vị trí đặt vào ứng dụng / game`, 'Thêm "mobileapp::" và game vào danh sách loại trừ vị trí đặt cấp tài khoản.', 'audit');
      }
      if (t === 'SEARCH' && s.cost > 0 && terms?.cost > 0 && terms.waste / terms.cost > 0.4) add('warn', `${Math.round(terms.waste / terms.cost * 100)}% chi phí cụm từ tìm kiếm không ra chuyển đổi`, 'Xem trang Từ khóa / cụm từ tìm kiếm và thêm phủ định.', 'build');
      if ((t === 'PERFORMANCE_MAX' || t === 'SMART') && s.campaigns > 0) {
        if (loc?.linked) add('ok', 'Đã liên kết Google Business Profile', 'Quảng cáo có thể hiện trên Google Maps — xem tab Google Maps ở trang Chuyển đổi.');
        else add(t === 'SMART' ? 'bad' : 'info', 'Chưa thấy liên kết Google Business Profile', loc ? 'Liên kết hồ sơ doanh nghiệp (Công cụ → Tài khoản được liên kết) để hiện trên Maps.' : 'Chưa đồng bộ được thông tin vị trí — cập nhật Ads Script hoặc đồng bộ lại.');
      }
      if (t === 'PERFORMANCE_MAX' && s.campaigns > 0 && by.SEARCH.campaigns === 0) add('warn', 'Chạy PMax mà không có chiến dịch Tìm kiếm', 'PMax học nhanh hơn và rẻ hơn khi đã có dữ liệu từ Tìm kiếm; nên có Tìm kiếm cho từ khóa chính.');
      if (t === 'PERFORMANCE_MAX' && s.cost > 0 && s.conv > 0 && s.conv < 30 / 30 * R.days) add('info', `Mới ${round1(s.conv)} chuyển đổi / ${R.days} ngày`, 'PMax cần khoảng ≥ 30 chuyển đổi/tháng để tối ưu ổn định.');
      if (t === 'SHOPPING' && s.campaigns > 0) {
        if (s.cost > 0 && s.conv > 0 && !(s.conv_value > 0)) add('bad', 'Chuyển đổi chưa có giá trị đơn hàng', 'Truyền giá trị (value) khi ghi "Mua hàng" để dùng ROAS mục tiêu.', 'tracking');
        else if (s.conv_value > 0 && s.cost > 0) add(s.conv_value / s.cost >= 3 ? 'ok' : 'warn', `ROAS ${round1(s.conv_value / s.cost)}`, 'Doanh thu / chi phí theo Google. Thường cần ≥ 3–4 để có lãi sau giá vốn.');
        if (!hasPurchase) add('bad', 'Chưa có chuyển đổi chính "Mua hàng"', 'Tạo hành động chuyển đổi danh mục Mua hàng (purchase) và đặt làm chính.', 'tracking');
      }
      if (t === 'VIDEO' && s.cost > 0) add('info', 'Đánh giá Video bằng lượt xem & lượt tìm thương hiệu', 'Chuyển đổi trực tiếp từ Video thường ít; đừng tắt chỉ vì CPA cao.');
      if (g.track && s.cost > 0 && weakPrimary.length && !checks.some((c) => c.title.includes('nhẹ'))) add('warn', `Có ${weakPrimary.length} chuyển đổi "nhẹ" đang đặt làm CHÍNH`, weakPrimary.slice(0, 4).map((a) => a.name).join(', '), 'tracking');
      if (g.track && s.cost > 0 && !checks.some((c) => c.level === 'bad' || c.level === 'warn')) add('ok', 'Chưa thấy lỗi đo lường', cpa ? `CPA theo Google ≈ ${Math.round(cpa).toLocaleString('vi-VN')} ₫; khách thật từ website: ${s.leads}.` : `Khách thật từ website: ${s.leads}.`);
      if (!g.track && s.cost > 0) add('info', 'Ads Guard chỉ hiển thị chi phí cho dạng này', 'Chưa đọc được chuyển đổi trong ứng dụng / đặt phòng.');
      const bad = checks.filter((c) => c.level === 'bad').length, warn = checks.filter((c) => c.level === 'warn').length;
      return {
        type: t, ...g, used: s.campaigns > 0,
        stats: { campaigns: s.campaigns, active: s.active, impressions: s.impressions, clicks: s.clicks, cost: s.cost, conv: round1(s.conv), conv_value: s.conv_value, cpa, leads: s.leads, leadsOk: s.leadsOk, cpl: s.leads ? s.cost / s.leads : null, weakShare, names: s.names },
        checks, bad, warn,
      };
    });
    // Dạng đang chạy lên đầu (theo chi phí), rồi theo thứ tự đợt
    types.sort((a, b) => (b.used - a.used) || (b.stats.cost - a.stats.cost) || (a.batch - b.batch));
    const totalCost = types.reduce((a, x) => a + x.stats.cost, 0);
    return { days: R.days, from, to, totalCost, used: types.filter((x) => x.used).length, location: loc, types };
  }
  return { report };
}
