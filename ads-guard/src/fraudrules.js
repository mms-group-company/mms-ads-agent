// Bộ điểm click ảo chỉnh được (tách riêng, không import gì — config.js và fraud.js cùng dùng).
// ---------- Các loại điểm (chỉnh được ở trang Chống click ảo) ----------
// g: 'session' = chấm trên từng lượt vào; 'ip' = gom mọi lượt từ cùng IP trong 24 giờ.
// pts: điểm cộng mặc định; p: tham số chỉnh được (số click / số giây / số IP / giờ). on: false = mặc định tắt.
export const FRAUD_SIGNALS = [
  { k: 'webdriver', g: 'session', pts: 60, label: 'Trình duyệt tự động', help: 'Trình duyệt báo đang bị điều khiển bởi phần mềm (navigator.webdriver) — tool click, Selenium, Puppeteer.' },
  { k: 'bot_ua', g: 'session', pts: 60, label: 'User-Agent của bot / công cụ', help: 'Chuỗi nhận diện trình duyệt là bot, curl, python, headless…' },
  { k: 'no_ua', g: 'session', pts: 30, label: 'Không có User-Agent', help: 'Trình duyệt thật luôn gửi User-Agent; không có thường là script.' },
  { k: 'timezone', g: 'session', pts: 15, label: 'Múi giờ ngoài khu vực mục tiêu', help: 'Múi giờ thiết bị không thuộc danh sách múi giờ khách hàng (ô "Múi giờ khách hàng mục tiêu" phía trên). Hay gặp ở VPN / máy ảo nước ngoài.' },
  { k: 'odd_screen', g: 'session', pts: 10, label: 'Màn hình / ngôn ngữ bất thường', help: 'Màn hình 0x0 hoặc không có ngôn ngữ trình duyệt — dấu hiệu máy ảo, trình duyệt không giao diện.' },
  { k: 'datacenter', g: 'session', pts: 40, label: 'IP datacenter / VPN / proxy', help: 'IP thuộc máy chủ thuê (AWS, Google Cloud, VPS…) — người thật hiếm khi lướt web từ đây.' },
  { k: 'bounce_fast', g: 'session', pts: 30, p: { sec: 3 }, label: 'Thoát rất nhanh, không tương tác', help: 'Click quảng cáo rồi rời trang trước {sec} giây, không cuộn / chạm / gõ phím.' },
  { k: 'bounce_slow', g: 'session', pts: 15, p: { sec: 8 }, label: 'Ở lại ngắn, không tương tác', help: 'Click quảng cáo, ở lại dưới {sec} giây, không cuộn / chạm / gõ phím.' },
  { k: 'night', g: 'session', pts: 10, on: false, p: { from: 0, to: 5 }, label: 'Click quảng cáo lúc nửa đêm', help: 'Click quảng cáo từ {from}h đến trước {to}h (giờ Việt Nam). Mặc định tắt — bật nếu ngành của anh gần như không có khách giờ này.' },
  { k: 'clicks_high', g: 'ip', pts: 70, p: { n: 10 }, label: 'Rất nhiều click từ một IP', help: 'Từ {n} click quảng cáo trở lên trong 24 giờ từ cùng IP.' },
  { k: 'clicks_mid', g: 'ip', pts: 45, p: { n: 5 }, label: 'Nhiều click từ một IP', help: 'Từ {n} click quảng cáo trong 24 giờ (chỉ tính mức cao nhất đạt được).' },
  { k: 'clicks_low', g: 'ip', pts: 25, p: { n: 3 }, label: 'Click lặp lại từ một IP', help: 'Từ {n} click quảng cáo trong 24 giờ.' },
  { k: 'rapid', g: 'ip', pts: 15, p: { sec: 120 }, label: 'Click dồn dập', help: 'Hai click quảng cáo khác nhau từ cùng IP cách nhau dưới {sec} giây.' },
  { k: 'ip_hop', g: 'ip', pts: 30, p: { n: 3 }, label: 'Một thiết bị đổi nhiều IP', help: 'Cùng một thiết bị click quảng cáo từ {n} IP khác nhau trở lên trong 24 giờ (đổi 4G / VPN để né chặn).' },
  { k: 'returning', g: 'ip', pts: 40, label: 'Thiết bị từng bị chặn quay lại', help: 'Thiết bị đã bị chặn trong 30 ngày quay lại bằng IP mới.' },
  { k: 'no_land', g: 'ip', pts: 25, p: { n: 3 }, label: 'Click không tới trang', help: 'Từ {n} click quảng cáo trong 24 giờ (ghi qua mẫu theo dõi Google Ads) mà trình duyệt không bao giờ mở trang — bot không chạy JavaScript, hoặc click rồi tắt ngay. Cần cài mẫu theo dõi (trang Bảo vệ).' },
  { k: 'low_dwell', g: 'ip', pts: 15, p: { sec: 5 }, label: 'Thời gian ở lại trung bình quá ngắn', help: 'IP có từ 2 click, thời gian ở lại trung bình dưới {sec} giây.' },
  { k: 'conv_bonus', g: 'ip', pts: 40, minus: true, label: 'Trừ điểm khi có chuyển đổi thật', help: 'IP có chuyển đổi hợp lệ (ở lại ≥ 5 giây, không phải tool) → trừ điểm để không chặn nhầm khách thật hoặc mạng dùng chung.' },
];
const PARAM_RANGE = { sec: [1, 3600], n: [2, 100], from: [0, 23], to: [1, 24] };

// Gộp cài đặt người dùng (settings 'fraudRules') với mặc định → { k: { on, pts, ...p } }
export function parseFraudRules(raw) {
  let u = {}; try { u = typeof raw === 'string' ? JSON.parse(raw || '{}') : raw || {}; } catch { u = {}; }
  if (!u || typeof u !== 'object' || Array.isArray(u)) u = {}; // 'null', '[]', '5' → mặc định (trước đây 'null' làm lỗi)
  const out = {};
  for (const d of FRAUD_SIGNALS) {
    const x = u[d.k] || {}, r = { on: x.on === undefined ? d.on !== false : !!x.on, pts: d.pts, ...d.p };
    const pts = Number(x.pts); if (Number.isFinite(pts) && pts >= 0 && pts <= 100) r.pts = Math.round(pts);
    for (const [pk, [lo, hi]] of Object.entries(PARAM_RANGE)) if (d.p && pk in d.p && x[pk] !== undefined) {
      const v = Number(x[pk]); if (Number.isFinite(v) && v >= lo && v <= hi) r[pk] = Math.round(v);
    }
    out[d.k] = r;
  }
  return out;
}
// Kiểm tra và chuẩn hoá trước khi lưu (báo lỗi tiếng Việt thay vì lặng lẽ bỏ qua)
export function validateFraudRules(body) {
  const out = {};
  for (const d of FRAUD_SIGNALS) {
    const x = body?.[d.k]; if (!x) continue;
    const pts = Number(x.pts);
    if (!Number.isFinite(pts) || pts < 0 || pts > 100) throw new Error(`"${d.label}": điểm phải từ 0 đến 100`);
    const r = { on: !!x.on, pts: Math.round(pts) };
    for (const pk of Object.keys(d.p || {})) {
      const v = Number(x[pk]), [lo, hi] = PARAM_RANGE[pk];
      if (!Number.isFinite(v) || v < lo || v > hi) throw new Error(`"${d.label}": giá trị phải từ ${lo} đến ${hi}`);
      r[pk] = Math.round(v);
    }
    out[d.k] = r;
  }
  if (out.night && out.night.from >= out.night.to) throw new Error('"Click quảng cáo lúc nửa đêm": giờ bắt đầu phải nhỏ hơn giờ kết thúc');
  for (const [a, b] of [['clicks_low', 'clicks_mid'], ['clicks_mid', 'clicks_high']]) {
    const A = out[a] || parseFraudRules({})[a], B = out[b] || parseFraudRules({})[b];
    if (A.n >= B.n) throw new Error('Số click các mức phải tăng dần: "Click lặp lại" < "Nhiều click" < "Rất nhiều click"');
  }
  if ((out.bounce_fast?.sec ?? 3) >= (out.bounce_slow?.sec ?? 8)) throw new Error('"Thoát rất nhanh" phải ít giây hơn "Ở lại ngắn"');
  return out;
}
