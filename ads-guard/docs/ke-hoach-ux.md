# Kế hoạch chức năng & UI/UX — Ads Guard

> Phiên bản 1 · 11/12/2026 · Dựa trên rà soát mã nguồn `ads-guard/public` (32 trang) sau khi đã gộp *Đo lường chuyển đổi* (PR #45).

## 1. Tóm tắt cho người quyết định

Ads Guard đã có **rất nhiều tính năng tốt**, nhưng người mới khó dùng vì 3 lý do:

1. **Một việc nằm ở nhiều chỗ.** "Nên làm gì" xuất hiện ở 6 nơi, "điểm sức khỏe" có 4 loại, "trang đích" ở 5 nơi, "phễu" ở 3 nơi. Người dùng không biết chỗ nào là chính, và các con số có thể lệch nhau.
2. **Tên trang không khớp nội dung.** Trang **Kết nối** không kết nối Google. 7 bước kết nối (Google, mã theo dõi, GA4, Search Console, Google Ads, Telegram…) lại nằm trong **Cài đặt**, còn mã theo dõi có ở cả 2 trang.
3. **Trang quá dày, giao diện không đồng nhất.** Trang *Chỉ số chính* có 30 khối, *Tổng quan* có 18 khối, *Chuyển đổi website* có 11 tab và 28 khối. 32 trang tự định nghĩa màu riêng, khác màu của khung app. Có 62 hộp thoại `confirm()` mặc định của trình duyệt và hơn 1.000 thuộc tính `style=""` rải rác.

**Hướng giải quyết:** sắp lại theo *việc người dùng cần làm*. Mỗi việc có **một chỗ chính duy nhất**, các chỗ khác chỉ hiện tóm tắt kèm liên kết. Dùng chung một hệ thiết kế, và có lối đi riêng cho người mới.

**Mục tiêu đo được** (mục 9):
- Người mới kết nối xong và thấy số liệu đầu tiên **trong 15 phút**.
- Mọi việc hằng ngày làm được **trong ≤ 3 lần bấm** từ Tổng quan.
- Không còn chức năng nào xuất hiện đầy đủ ở hơn 1 nơi.

---

## 2. Hiện trạng (số liệu rà soát)

| Trang | Tab | Khối (h2) | Ghi chú |
|---|---:|---:|---|
| Tổng quan (`/`) | 0 | 18 | Có cả GA4, Search Console, đối chiếu chuyển đổi, IP chặn… |
| Chỉ số chính (`/kpi`) | 6 | 30 | Lẫn nhiều phần tối ưu website (phễu, trang đích, A/B, tốc độ, hành trình) |
| Chuyển đổi website (`/convert`) | 11 | 28 | Lẫn phần sale/gọi khách (thuộc Khách liên hệ) |
| Tối ưu tự động (`/optimize`) | 7 | 22 | Quy tắc, ngân sách, sức khỏe QC, bất thường, AI viết QC, đối thủ, AI tuần |
| Cài đặt (`/settings`) | 0 | 13 | Chứa 7 bước **kết nối**, Zalo OA, quyền riêng tư, sao lưu |
| Số liệu chi tiết (`/analytics`) | 10 | 1 | Có tab "Gợi ý nhanh" trùng với Việc tuần này |
| Cơ hội tăng trưởng (`/growth`) | 7 | 12 | Có phễu, trang đích, chất lượng lead trùng nơi khác |
| Dựng chiến dịch (`/setup`) | 11 | 12 | Có tính ngân sách (trùng), soát cài đặt |
| Bảng điều hành (`/exec`) | 10 | 10 | Có "Độ tin cậy dữ liệu" trùng ý với Kiểm tra hệ thống |

**Chất lượng mã giao diện:**

| Hạng mục | Hiện tại | Hậu quả |
|---|---|---|
| Bộ màu | 32 trang tự khai báo `--accent: #2f6fdf`, khung app dùng `#2563d9` | Màu xanh lệch nhau giữa menu và nội dung |
| Hàm `api()` / `toast()` | 29 / 25 bản sao | Sửa 1 lỗi phải sửa 29 chỗ; thông báo lỗi không đồng nhất |
| `confirm()` của trình duyệt | 62 chỗ | Xấu, không giải thích hậu quả rõ, không chặn được bấm nhầm |
| `style=""` viết thẳng trong HTML | ~1.070 | Khó giữ khoảng cách và cỡ chữ đồng nhất, khó làm giao diện tối |
| Tiêu đề có emoji | ~30/32 trang, hầu hết h2 | Trông thiếu chuyên nghiệp; trình đọc màn hình đọc cả emoji |
| Xưng hô | "Sếp" 43 lần, "bạn" 21 lần | Giọng văn không thống nhất |

---

## 3. Bản đồ trùng lặp → nơi giữ lại

| # | Chức năng | Đang ở | Giữ đầy đủ ở | Nơi khác còn lại |
|---|---|---|---|---|
| A | **Việc nên làm** | Tổng quan "Việc cần làm", Việc tuần này, Cơ hội "Cơ hội tuần này", Số liệu chi tiết "Gợi ý nhanh", Chỉ số "Nên sửa gì trước", Việc cần làm (agency) | **Tối ưu → Việc cần làm** (một danh sách, mọi nguồn, có ưu tiên & ước tính tiền) | Tổng quan: 5 việc gấp nhất. Agency: gom mọi khách |
| B | **Điểm sức khỏe** | Việc tuần này (tài khoản), Chỉ số (marketing), Tổng quan (website & tracking), Điều hành (theo khách) | **Một điểm 0–100**, 4 thành phần: Đo lường · Quảng cáo · Website · Chăm sóc khách | Điều hành: cột điểm của từng khách |
| C | **Kết nối** | Cài đặt bước 1–7, trang Kết nối, Kiểm tra hệ thống (agency) | **Thiết lập → Kết nối** (trình hướng dẫn từng bước) | Cài đặt chỉ còn tuỳ chỉnh |
| D | **Gắn mã theo dõi** | Cài đặt bước 2, Kết nối "Gắn mã 1 lần bấm" | Kết nối (một bước, 3 cách: plugin · GTM · dán mã) | — |
| E | **Zalo OA** | Cài đặt, Zalo sale → tab Zalo OA | Zalo sale | — |
| F | **Ngân sách** | Tối ưu tự động "Giữ ngân sách tháng", Lợi nhuận "Dồn tiền vào đâu", Dựng chiến dịch "Tính ngân sách" | **Tối ưu → Ngân sách** (giữ tháng + mô phỏng + chia lại) | Dựng chiến dịch: máy tính ban đầu → lưu thành ngân sách tháng |
| G | **Trang đích** | Số liệu chi tiết, Cơ hội, Chuyển đổi website (AI chấm), Chỉ số ×2 | **Website → Trang đích** (số liệu, đọc kỹ/bỏ ngay, điện thoại, tốc độ, AI chấm) | Số liệu chi tiết: bảng tra cứu |
| H | **Phễu** | Cơ hội, Chuyển đổi website, Chỉ số | **Báo cáo → Chỉ số chính** (phễu Ads → chốt đơn) | Website: phễu form (bỏ dở ở ô nào) |
| I | **Sale gọi khách / SLA** | Chuyển đổi website → Gọi khách đúng hạn | **Khách liên hệ → Gọi khách** | — |
| J | **Chất lượng lead theo từ khóa** | Khách liên hệ, Cơ hội | Khách liên hệ → tab Chất lượng | Cơ hội: chỉ gợi ý tăng/giảm thầu |
| K | **Độ tin cậy dữ liệu** | Điều hành, Kiểm tra hệ thống, Đo lường | Đo lường (từng khách), Kiểm tra hệ thống (mọi khách) | Điều hành: cột cảnh báo |
| L | **AI hằng tuần** | Tối ưu tự động "AI phân tích tuần", Việc tuần này | Việc cần làm (mục AI là một nguồn việc) | Cài API key ở Cài đặt → AI |

---

## 4. Kiến trúc thông tin mới

Sắp theo **thứ tự người dùng làm việc**: Hôm nay → Khách → Kết quả → Tối ưu → Thiết lập.

```
Tổng quan            Hôm nay: 4 số chính, 5 việc gấp, cảnh báo
Khách liên hệ        Danh sách · Gọi khách (SLA) · Zalo sale · Chất lượng lead
Báo cáo              Chỉ số chính · Số liệu chi tiết · Danh sách chuyển đổi · Lợi nhuận & mục tiêu
Tối ưu               Việc cần làm · Ngân sách · Quy tắc tự động · Chiến dịch · Ads nâng cao
Website              Trang đích · Nút liên hệ & form · Bản đồ click · A/B · Cuộc gọi · Maps · Remarketing
Chống click ảo       (giữ nguyên)
Thiết lập            Bắt đầu / Kết nối · Đo lường chuyển đổi · Cài đặt · Dựng chiến dịch mới
```

So với hiện tại:
- **Ít nhóm hơn**: 8 nhóm còn 7. *Chiến dịch* vào Tối ưu. *Dựng chiến dịch mới* vào Thiết lập, vì chỉ làm 1 lần.
- **Cơ hội tăng trưởng** được chia ra: cơ hội thành nguồn của *Việc cần làm*, Quảng cáo × SEO và Đa kênh thành tab trong *Báo cáo → Số liệu chi tiết*, Trang đích sang *Website*.
- **Việc tuần này** và **Việc cần làm** gộp thành một.
- Thanh dưới trên điện thoại: **Tổng quan · Khách · Việc cần làm · Báo cáo · Thêm**. Đặt Việc cần làm thay cho "Tối ưu" vì đó là việc làm hằng ngày.

### Chế độ hiển thị: Cơ bản / Chuyên gia
- **Cơ bản** (mặc định cho tài khoản mới và vai trò *Chỉ xem*): ẩn Ads nâng cao, Quy tắc tự động, A/B, Remarketing, các tab chuyên sâu của Số liệu chi tiết.
- **Chuyên gia**: hiện tất cả. Có công tắc ở chân menu, nhớ theo người dùng.
- Không bỏ tính năng nào, chỉ giảm những gì người mới nhìn thấy.

---

## 5. Thiết kế lại các trang chính

### 5.1 Tổng quan — "Hôm nay cần biết gì"
Giảm từ 18 khối xuống còn 6 khối, theo thứ tự:
1. **Thanh trạng thái dữ liệu** (1 dòng): đồng bộ lúc…, nguồn nào đang lỗi. Bấm để sang Đo lường.
2. **4 số chính** so với kỳ trước: Chi phí · Khách thật · Chi phí/khách · Doanh thu.
3. **5 việc gấp nhất** từ Việc cần làm, mỗi việc có nút làm luôn.
4. **Cảnh báo** đang mở (Google Ads, website sập, ngân sách lệch).
5. **Chiến dịch** dạng bảng gọn: chi phí, khách, chi phí/khách, trạng thái.
6. **Click ảo hôm nay**: số click nghi ảo, tiền tiết kiệm, IP chờ duyệt.

Các khối GA4 theo kênh, Search Console, đối chiếu chuyển đổi, click theo giờ/thiết bị chuyển sang Báo cáo hoặc Đo lường. Tổng quan giữ liên kết "Xem thêm".

### 5.2 Việc cần làm (thay Việc tuần này + Cơ hội + Gợi ý nhanh + Nên sửa gì trước)
- **Một danh sách**. Mỗi việc có: mức gấp (Gấp / Nên làm / Cơ hội), **ước tính tiền tiết kiệm hoặc số khách thêm**, nguồn (Cảnh báo · Cơ hội · AI · Kiểm tra định kỳ), người được giao, hạn.
- 4 hành động thống nhất: **Làm ngay** · **Giao việc** · **Hoãn 7 ngày** · **Bỏ qua**.
- Bộ lọc: *Của tôi*, *Gấp*, *Tiền nhiều nhất*.
- Phía trên có **điểm sức khỏe** 0–100 với 4 thành phần (mục 3-B), bấm vào thành phần nào thì lọc việc của phần đó.
- Phía server: gom các nguồn hiện có (`today.js`, `coach.js`, `insights.js`, `analytics ideas`, `kpi/cro`) vào một API `/api/actions`. Mỗi việc có khóa ổn định để không hiện trùng.

### 5.3 Thiết lập → Bắt đầu / Kết nối (trình hướng dẫn)
- 6 bước có thanh tiến độ: **Đăng nhập Google → Gắn mã theo dõi → Google Ads → GA4 & Search Console (không bắt buộc) → Telegram → Chạy thử**.
- Mỗi bước có 3 trạng thái: Chưa làm · Đang chờ dữ liệu · Xong. Bước chưa xong hiện nút làm tiếp, bước đã xong thu gọn lại.
- Phần Khoá dữ liệu, MCP, Google Sheets chuyển sang **Cài đặt → Tích hợp nâng cao**.
- **Cài đặt** chỉ còn các tab: Chung · Thông báo · Chống click ảo · Giám sát website · Dữ liệu cá nhân · Tích hợp nâng cao · Sao lưu.
- Khi chưa kết nối xong, mọi trang hiện **1 dải nhắc** "Còn 2 bước để thấy số liệu thật → Tiếp tục". Không cần mỗi trang tự viết dòng "Chưa kết nối…" riêng.

### 5.4 Chỉ số chính — giữ 4 phần
1. Bảng chỉ số và chỉ số ghim.
2. Vì sao tăng / giảm (cây chỉ số và tách CPA).
3. Mục tiêu & cảnh báo.
4. Giải thích chỉ số.

Phần **tối ưu website** (phễu trên trang, trang đích, điện thoại, A/B cần chạy bao lâu, tốc độ, hành trình, ý định tìm kiếm × trang đích) chuyển sang **Website**. Trang giảm từ 30 khối xuống còn khoảng 10.

### 5.5 Website (đổi tên từ Chuyển đổi website)
Gồm 7 tab:
1. **Trang đích**: gộp mục 3-G.
2. **Nút liên hệ & form**: nút nổi và bỏ dở form.
3. **Bản đồ click**.
4. **A/B & tiêu đề**: kèm "cần chạy bao lâu" lấy từ Chỉ số.
5. **Cuộc gọi**.
6. **Google Maps**.
7. **Remarketing & doanh thu**.

Phần **Sale** chuyển sang Khách liên hệ.

### 5.6 Khách liên hệ
Gồm 4 tab:
1. **Danh sách**: như hiện tại.
2. **Gọi khách**: lead chờ gọi, SLA, xếp hạng sale, cài đặt đội sale (chuyển từ Chuyển đổi website).
3. **Zalo**.
4. **Chất lượng**: theo chiến dịch / từ khóa, gộp từ Cơ hội.

Vai trò *Sale* chỉ thấy tab 1–3.

---

## 6. Hệ thiết kế (design system)

Mục tiêu: mọi trang trông như **một sản phẩm**. Làm dần theo trang, không viết lại hết một lần.

| Thành phần | Quy chuẩn |
|---|---|
| **Màu** | Chỉ khai báo trong `ui.css`, xoá khối `:root` riêng của 32 trang. Có màu chính, 4 màu trạng thái (đỏ/vàng/xanh lá/xanh dương) và nền nhạt tương ứng. Đạt tương phản WCAG AA ở cả nền sáng và tối |
| **Chữ** | 1 họ chữ giao diện. Thang cỡ 12 · 13 · 14 · 16 · 20 · 24. Số liệu dùng `tabular-nums` |
| **Khoảng cách** | Thang 4 · 8 · 12 · 16 · 24 · 32, dùng class tiện ích thay cho `style=""` |
| **Thẻ số (KPI)** | Một mẫu: nhãn · số · so kỳ trước (▲▼ có màu đúng chiều tốt/xấu) · đường xu hướng nhỏ · dấu ? giải thích |
| **Bảng** | Tiêu đề dính khi cuộn, cột số căn phải, bấm tiêu đề để sắp xếp, trên điện thoại thành thẻ (đã có), có trạng thái rỗng |
| **Nút** | 3 cấp: Chính (1 nút/khối) · Phụ · Nguy hiểm (đỏ, luôn có xác nhận). Khi đang chạy hiện vòng quay và khoá nút |
| **Hộp xác nhận** | Thay 62 chỗ `confirm()` bằng hộp thoại chung, ghi rõ **điều gì sẽ thay đổi trên Google Ads** và có thể hoàn tác hay không |
| **Thông báo** | Một `UI.toast()` với 4 loại; lỗi có nút "Thử lại" |
| **Trạng thái rỗng** | Mẫu chung: vì sao chưa có dữ liệu + 1 nút làm tiếp (vd. "Kết nối Google Ads →") |
| **Biểu tượng** | Bỏ emoji ở tiêu đề h1/h2, dùng bộ icon nét mảnh đã có trong `nav.js`. Emoji chỉ giữ trong tin Telegram |
| **JS dùng chung** | Tách `api()`, `toast()`, `busy()`, `money()`, `num()`, `esc()` ra `public/core.js`, bỏ 25–29 bản sao |
| **Giọng văn** | Thống nhất xưng **"bạn"** trong giao diện, giữ "Sếp" ở tin Telegram nếu muốn. Câu ngắn, động từ đứng đầu nút ("Chặn IP", không viết "Thực hiện chặn") |

---

## 7. Theo từng vai trò

| Vai trò | Màn hình đầu tiên | Thấy gì | Ẩn gì |
|---|---|---|---|
| Chủ doanh nghiệp tự dùng (subscriber) | Bắt đầu (đến khi xong) → Tổng quan | Chế độ Cơ bản | Agency, Ads nâng cao, Quy tắc |
| Nhân viên quảng cáo (ads) | Việc cần làm | Chế độ Chuyên gia | Cài đặt, tải danh sách khách |
| Sale | Khách liên hệ → Gọi khách | Lead của mình, SLA, Zalo | Mọi số liệu chi phí |
| Chỉ xem (viewer) | Tổng quan | Báo cáo | Mọi nút thay đổi (ẩn hẳn, thay vì để nút "không có tác dụng") |
| Chủ agency / quản lý | Việc cần làm (mọi khách) | Điều hành, Khách hàng | — |

---

## 8. Điện thoại & khả năng tiếp cận

- Chạm đủ lớn (≥ 44px). Mỗi màn hình có tối đa 1 nút chính.
- Bảng nhiều cột thành thẻ (đã có). Biểu đồ trên điện thoại chỉ hiện 1 chỉ số, có nút chuyển.
- Tab dài (11 tab) trên điện thoại chuyển thành **ô chọn** thay vì thanh cuộn ngang.
- Mọi ô nhập có nhãn thật (`nav.js` hiện tự gán `aria-label` để chữa cháy, nên sửa tận gốc).
- Chỉ 8/32 trang có thuộc tính `aria-`: cần thêm vai trò tab (`role="tablist"`), thông báo động (`aria-live`) cho toast.
- Kiểm tra tự động: thêm `axe-core` vào bộ test Playwright, chạy trên 6 trang chính.

---

## 9. Đo hiệu quả

Đã làm ở giai đoạn 5 (`src/usage.js`). Ghi **sự kiện nội bộ ẩn danh**: mở trang, bấm hành động chính, hoàn tất bước kết nối. Lưu ngay trong SQLite của mỗi dự án, không gửi ra ngoài; người dùng chỉ là mã băm, bỏ số điện thoại / email khỏi chữ, tự xoá sau 90 ngày.

| Chỉ số | Cách đo | Mục tiêu |
|---|---|---|
| Thời gian đến số liệu đầu tiên | Tạo tài khoản → lần đồng bộ Google Ads đầu tiên thành công | ≤ 15 phút (trung vị) |
| Tỉ lệ hoàn tất Bắt đầu | Số dự án xong 5/6 bước ÷ dự án mới | ≥ 80% sau 7 ngày |
| Việc được xử lý | Việc *Làm ngay / Giao / Bỏ qua* ÷ việc hiện ra | ≥ 60%/tuần |
| Số lần bấm tới việc | Từ Tổng quan đến hành động (chặn IP, duyệt đề xuất, gọi khách) | ≤ 3 |
| Trang không ai mở | Trang có < 5% người dùng mở trong 30 ngày | Xem xét chuyển vào chế độ Chuyên gia |
| Lỗi giao diện | Lỗi JS bắt được (đã có `pageerror` trong test) | 0 trong test, theo dõi thật |

---

## 10. Lộ trình

Mỗi giai đoạn là 1–3 PR nhỏ. Mỗi PR có: test chạy qua, ảnh chụp trước/sau, đường dẫn cũ tự chuyển.

### Giai đoạn 0 — Sửa nhanh (1–2 ngày)
- [x] Sửa mô tả sai của trang Kết nối và Cài đặt (làm trong PR này).
- [x] Bỏ emoji ở tiêu đề h1/h2/h3 (108 chỗ), thống nhất xưng "bạn" trên giao diện (tin Telegram giữ nguyên).
- [x] Gộp Zalo OA về trang Zalo sale → tab Zalo OA (mục 3-E); `/settings#sec-zalo` tự chuyển sang.
- [x] Viên ở thanh menu báo số việc gấp ở mục Tối ưu (không tính khách chờ gọi — đã có số ở Khách liên hệ).

### Giai đoạn 1 — Nền móng giao diện (1 tuần)
- [x] `public/core.js` nạp trong `<head>` mọi trang: `api()`, `toast()`, `busy()`, `UI.confirm()`, `UI.empty()`, `UI.kpi()`, định dạng số. Bỏ 29 bản `api()`, 29 bản `toast()`, 16 bản `busy()` riêng của từng trang. Lỗi khi bấm nút hiện thông báo đỏ có nút "Thử lại"; nút đang chạy có vòng quay.
- [x] Hộp xác nhận chung thay 62 chỗ `confirm()`: tiêu đề + giải thích, nhãn "Thay đổi trên Google Ads", "Hoàn tác được / Không hoàn tác được", việc nguy hiểm nút đỏ và con trỏ đứng ở Huỷ, Esc để huỷ.
- [x] Màu chỉ ở `ui.css`: xoá khối `:root` riêng của 31 trang (cả nền tối); trang đứng riêng (đăng nhập, đăng ký, cổng khách, mua gói) cũng nạp `ui.css`. Kiểu thông báo (toast) chỉ còn 1 bản trong `ui.css`.
- [x] Mẫu trạng thái rỗng (vì sao chưa có + 1 nút làm tiếp) cho 9 chỗ "Chưa kết nối / chưa có dữ liệu" hay gặp nhất; thẻ số chung `UI.kpi` dùng ở Khách liên hệ và Website → Maps.
- [x] Thang cỡ chữ (`--fs-*`, `.t-xs … .t-xl`) và khoảng cách 4 · 8 · 12 · 16 · 24px (`--sp-*`, `.mt-* .mb-* .my-* .gap-*`) trong `ui.css`; thay 411 chỗ `style="margin…/font-size…"` rải rác. `.muted`, `.small`, `.empty` (và `td.empty` căn giữa) chỉ còn 1 bản trong `ui.css`, bỏ bản lặp ở 23 trang.
- [x] Thẻ số kiểu cũ (`.kpis > .kpi > .l .v`): 1 bản trong `ui.css` (viết bằng `:where()` để trang cần kiểu riêng vẫn viết đè được), bỏ 16 bản chép ở từng trang. Đã so kiểu hiển thị của 1.345 thẻ trên 124 màn hình trước/sau: giống hệt. Test chặn chép lại.
- [x] Trạng thái rỗng vì thiếu kết nối / mã theo dõi chuyển sang `UI.empty` có nút làm tiếp: Ngân sách (→ Kết nối Google Ads), Tăng trưởng theo trang / từ khoá và Hành trình khách (→ Kiểm tra mã theo dõi). Các chỗ "Chưa có…" còn lại không có bước làm tiếp nên giữ chữ ngắn.
- **Xong khi**: 0 trang tự khai báo màu, 0 `confirm()`, `api()` chỉ còn 1 bản.

### Giai đoạn 2 — Kết nối & người mới (1 tuần)
- [x] Trình hướng dẫn **Kết nối** (`/start`, mục 5.3): 6 bước Google → mã theo dõi → Google Ads → GA4 & Search Console (không bắt buộc) → Telegram → chạy thử. Các bước kết nối đã rời Cài đặt; đường dẫn cũ (`/settings#sec-ads`, `#sec-telegram`…) tự chuyển sang. Trang `/connect` cũ đổi tên **Tích hợp nâng cao**.
- [x] Dải nhắc "Còn N bước" trên mọi trang của khách (ẩn được trong phiên).
- [x] Chế độ Cơ bản / Chuyên gia (nút ở cuối menu trái; Cơ bản ẩn Ads nâng cao, Số liệu chi tiết, Tích hợp nâng cao, MCC, Bán phần mềm, Mọi dự án).
- [x] Cài đặt chia tab: Chống click ảo · Theo dõi website · Dữ liệu cá nhân (dự án). Chế độ agency chỉ còn ít mục nên để một trang, không chia tab. `#sec-…` mở đúng tab.
- **Xong khi**: tài khoản mới đi hết từ đăng ký đến số liệu đầu tiên mà không cần mở Cài đặt (có test Playwright cho cả luồng).

### Giai đoạn 3 — Một danh sách việc (1–2 tuần)
- [x] API `/api/actions` (`src/todo.js`) gom 6 nguồn: cảnh báo, việc được giao, kiểm tra định kỳ, cơ hội tăng trưởng, gợi ý từ số liệu, chỗ nên sửa trên website. Mỗi việc có khoá ổn định, gộp việc trùng chủ đề, lọc theo quyền. Trang **Việc cần làm** (`/coach`): điểm sức khỏe ở trên (bấm từng phần để lọc), lọc Gấp / Của tôi / Tiền nhiều nhất, 4 hành động Làm ngay · Giao việc · Hoãn 7 ngày · Bỏ qua.
- [x] Gỡ "Gợi ý nhanh", "Cơ hội tuần này", danh sách "Nên sửa gì trước", "Việc tuần này" cũ (`/growth#co-hoi`, `/analytics#y-tuong` tự chuyển sang Việc cần làm). Một điểm sức khỏe duy nhất: điểm ở Chỉ số / Điều hành đổi tên thành "Điểm đạt mục tiêu".
- [x] Tổng quan rút gọn còn 6 khối: dòng trạng thái dữ liệu · 4 số chính · 5 việc đầu · Chiến dịch · Tiền đang mất (từ khóa lãng phí / IP nghi click ảo / IP đang chặn) · Xem thêm số liệu (thu gọn). Khối "Cảnh báo Google Ads" bỏ vì đã nằm trong Việc cần làm.
- [x] Cột **Điểm TK** (điểm tài khoản 0–100 của Việc cần làm) cho từng khách ở Điều hành, bấm vào mở Việc cần làm của khách đó.
- [x] Điểm sức khỏe còn 4 phần: Đo lường · Quảng cáo · Website · Chăm sóc khách. "Quảng cáo" là trung bình có trọng số của 3 mảng cũ (từ khóa & click ảo, giá thầu & ngân sách, nội dung quảng cáo) nên tổng điểm và lịch sử các tuần không đổi.
- [x] GA4 / Search Console / click theo giờ chuyển từ "Xem thêm số liệu" ở Tổng quan sang **Báo cáo → Số liệu chi tiết → tab GA4 & Search Console** (`public/parts/web.js`).
- **Xong khi**: cùng một việc không hiện ở 2 nơi; Tổng quan ≤ 6 khối.

### Giai đoạn 4 — Gộp theo chủ đề (2 tuần)
- [x] Trang **Website** (`/convert`): mở ra là tab Trang đích (gộp điểm trang đích + hành trình khách); tab mới "Rơi khách ở đâu" nhận nguyên khối tối ưu website chuyển từ Chỉ số (`/kpi#cro` tự chuyển sang `/convert#phan-tich`).
- [x] **Khách liên hệ**: thêm tab Gọi khách (chuyển từ Website, cần quyền xem chuyển đổi) và Chất lượng (cần quyền tối ưu). `/convert#sale` tự chuyển sang `/leads#goi-khach`.
- [x] **Ngân sách một chỗ**: tab Ngân sách ở Tối ưu tự động gồm cả chia ngân sách theo chiến dịch (chuyển từ Kinh doanh); Dựng chiến dịch mới có nút "Đặt làm ngân sách tháng" điền sẵn số.
- [x] **Chia trang Cơ hội tăng trưởng**: Phễu → Chỉ số, SEO & Đa kênh → Số liệu chi tiết, Trang đích & Hành trình → Website, Chất lượng → Khách liên hệ, Đo lường → Đo lường, Cơ hội → Việc cần làm. Đường dẫn cũ đều tự chuyển. Các khối dùng chung nằm ở `public/parts/` (một bản, gắn vào nhiều trang).
- [x] **Menu 7 nhóm**: Tổng quan · Khách liên hệ · Báo cáo · Việc cần làm · Website · Chống click ảo · Thiết lập.
- [x] Chia Cài đặt thành các tab (từ giai đoạn 2).
- **Xong khi**: bảng ở mục 3 không còn dòng nào có hơn 1 nơi "đầy đủ".

### Giai đoạn 5 — Đo & tinh chỉnh (liên tục)
- [x] Ghi sự kiện nội bộ (mục 9): `src/usage.js`, gửi từ `core.js` (mở trang/tab, nút có `busy()`, hộp xác nhận, lỗi JS) và Việc cần làm (số việc hiện ra, nút xử lý). Báo cáo ở **Kiểm tra kết nối → Cách mọi người dùng app** (chỉ chủ agency). Xem lại sau 30 ngày để quyết trang nào chuyển vào Chuyên gia.
- [x] `axe-core` trong test (`test/a11y.test.js`, 27 trang, nền sáng và tối, WCAG 2.1 AA). Đã sửa: tương phản màu xanh/vàng, chữ trên nút nhấn ở nền tối, dòng mờ bằng `opacity`, bảng cuộn ngang nhận focus bàn phím.
- [ ] Phỏng vấn 3–5 người dùng mới / sale / agency mỗi quý — kịch bản và mẫu ghi chép ở `docs/phong-van-nguoi-dung.md` (người thật làm, không tự động được).

---

### Giai đoạn 6 — Theo vai trò & điện thoại (mục 7, 8)
- [x] 6a. Màn hình đầu tiên theo vai trò: sale → Khách liên hệ · nhân viên quảng cáo → Việc cần làm · khách tự đăng ký → Kết nối (tới khi xong) · chủ agency / quản lý / superadmin có từ 2 khách → Việc cần làm của mọi khách · còn lại → Tổng quan.
- [x] 6a. Tài khoản Chỉ xem: ẩn hẳn nút thay đổi (Lưu, Áp dụng, Bỏ qua, Duyệt…) và khoá ô nhập đi cùng nút Lưu; tab, lọc, xem, tải, sao chép vẫn dùng được. Trang đánh dấu rõ bằng `data-edit` / `data-view` khi chữ trên nút không đủ rõ.
- [x] 6a. Sale không nhận số chi phí quảng cáo (chi phí / lead, chi phí / đơn chốt, ROAS) ngay từ API.
- [x] 6b. Thanh tab từ 4 mục trở lên → trên điện thoại (≤ 560px) thành ô chọn, đổi ô chọn = bấm đúng tab (`core.js` `scanTabs`).
- [x] 6b. Biểu đồ nhiều chỉ số → trên điện thoại chỉ hiện 1 chỉ số, có hàng nút chuyển thay chú giải (plugin Chart.js `agOneMetric` trong `core.js`).
- [x] 6b. Chạm ≥ 44px cho nút, ô nhập, ô chọn, nút ⓘ / ghim trên màn hình < 1024px.
- [x] 6b. Nhãn ô nhập viết thẳng trong HTML từng trang (khoảng 150 ô); bỏ phần `nav.js` tự đoán nhãn (hay đoán sai). `test/a11y.test.js` bấm qua mọi tab của mọi trang, không còn ô nào thiếu nhãn.
- [x] 6b. Test cỡ iPhone 13 (`test/mobile.test.js`): 7 trang chính không tràn ngang, không nút < 44px, ô chọn tab và nút chuyển biểu đồ hoạt động.
- [x] 6b. Mỗi khung (thẻ, mục, hộp thoại) chỉ 1 nút chính — "nút chính" đo bằng màu nền nhấn thật, không theo tên class. Nút lặp ở từng dòng (Thành khách, ✓ Xong, Giao việc, Mở dashboard) thành nút thường; danh sách Việc cần làm chỉ tô màu nút của việc đầu tiên; khung có 2 nút chính giữ nút của việc chính. `test/mobile.test.js` quét 27 trang × mọi tab.

## 11. Rủi ro & cách giảm

| Rủi ro | Cách giảm |
|---|---|
| Người dùng cũ quen chỗ cũ | Đường dẫn cũ tự chuyển (như đã làm với Đo lường). Ô Tìm nhanh (Ctrl K) vẫn tìm được bằng tên cũ. Dải thông báo "Phần này đã chuyển sang…" giữ 30 ngày |
| Link trong tin Telegram / việc đã giao trỏ chỗ cũ | Giữ bảng chuyển hướng ở `nav.js` và trên server, có test cho từng đường dẫn cũ |
| Gộp nhiều nguồn việc làm lệch ưu tiên | Giai đoạn 3 chạy song song 2 tuần: so danh sách mới với nguồn cũ trước khi gỡ |
| Thay đổi lớn làm vỡ test | PR nhỏ theo từng mục; test giao diện (Playwright) kiểm tra menu, chuyển hướng và quyền ở mỗi PR |
| Phân quyền sai khi chuyển trang | Trang mới dùng đúng quyền của trang cũ (`roles.js`, `team.js`); có test cho từng vai trò |
