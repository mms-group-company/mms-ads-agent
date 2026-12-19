# MMS Ads Guard: kế hoạch setup và cập nhật code theo báo cáo thị trường 12/2026

*Lập ngày 18/12/2026 từ báo cáo "Ads Guard & thị trường digital marketing VN — Ý tưởng chiến lược cho Chủ tịch MMS GROUP" (đã kiểm chứng với 22 nguồn gốc). Mỗi đề xuất trong báo cáo được đối chiếu với code hiện tại; việc đã có thì không làm lại.*

## 1. Tóm tắt

Báo cáo kết luận: lợi thế bền của Ads Guard là **dữ liệu Google không có** (click ảo, khách thật, Zalo, doanh thu chốt) và **tuân thủ luật dữ liệu cá nhân 2026**, không phải "AI gợi ý tối ưu", vì Google đang làm phần đó miễn phí.

Đối chiếu với code (khoảng 63.000 dòng):
- **Đã có:** chống click ảo, đo form/gọi/Zalo, đẩy chuyển đổi qua Data Manager API, giá trị theo chất lượng lead, PMax/AI Max, màn hình Chủ tịch, Telegram duyệt việc.
- **Thiếu, rủi ro cao:** tuân thủ **Luật 91/2025/QH15** (có hiệu lực từ 01/01/2026). Code vẫn ghi Nghị định 13/2023 (đã bị thay), mặc định không xin đồng ý, không lưu bằng chứng đồng ý.
- **Thiếu, giá trị cao:** kết nối sẵn với CRM Việt Nam, kiểm tra Google Tag Gateway, Data Manager làm đường chính, gói Agency tính theo số khách, bản cloud nhiều khách.

Thứ tự: **G1 tuân thủ (làm ngay, đã làm trong bản này)**, rồi G2 dùng nội bộ toàn MMS, sau đó G3–G5 về dữ liệu doanh thu thật, cuối cùng G6–G7 để bán rộng.

## 2. Bảng đối chiếu đề xuất của báo cáo với code

| Đề xuất trong báo cáo | Trong code hiện tại | Việc cần làm | Giai đoạn |
| --- | --- | --- | --- |
| Tuân thủ Luật 91/2025, NĐ 356/2025, NĐ 330/2026 | Có tự xoá dữ liệu cũ và xoá theo yêu cầu (`privacy.js`). Chưa có banner, chưa có nhật ký đồng ý, mặc định "luôn thu thập", vẫn ghi NĐ 13/2023 | Banner tiếng Việt, nhật ký đồng ý, cảnh báo khi chưa xin đồng ý, sửa tham chiếu luật | **G1 ✅** |
| MMS là khách hàng số 1, đo 3 con số trong 90 ngày | Thẻ "Tiền đã giữ lại" (F0.3), màn hình Chủ tịch | Setup: gắn cho mọi công ty con và khách dịch vụ | G2 (setup) |
| Đẩy doanh thu thật về Google qua Data Manager | Có Data Manager, nhưng thử cách cũ trước rồi mới chuyển | Đổi Data Manager thành đường chính cho dự án mới | G3 |
| Nối CRM Việt (Getfly, Base, MISA, KiotViet, Sapo, Haravan, Sheets) | Có Google Sheet và webhook chung (`revenue.js`) | Kết nối kéo đơn trực tiếp từ KiotViet, Haravan, Sapo; mẫu webhook cho Getfly, Base, MISA AMIS | G3 |
| PMax lấy lead: tối ưu theo mục tiêu gần chốt sale, ≥ 15 chuyển đổi/30 ngày | Có soi PMax/AI Max (`pmax.js`) | Việc cần làm "mục tiêu chưa đủ 15 chuyển đổi/30 ngày" và "nên chuyển sang Converted Lead" | G3 |
| Tracking phía máy chủ (Google Tag Gateway, +14% chuyển đổi theo Google) | Kiểm tra đo lường chưa nhận diện Tag Gateway | Thêm vào `measurecheck.js` + hướng dẫn bật | G4 |
| Zalo là kênh chốt | Đo Zalo OA, Message Ads x Zalo, chia khách Zalo, ZNS ngoài giờ | Thử trên tài khoản Zalo OA thật; không thêm tính năng mới | G4 (kiểm thử) |
| Agent hành động có kiểm soát qua Zalo/Telegram | Telegram duyệt việc, xem trước → áp dụng → hoàn tác | Duyệt việc qua Zalo OA (tin nhắn có nút) | G5 |
| Dữ liệu chung: chuẩn CPA/CPL theo ngành, IP click ảo dùng chung, "Chỉ số click ảo Việt Nam" | Có `benchmark.js`, danh sách IP dùng chung | Báo cáo quý ẩn danh theo ngành, xuất PDF/trang công khai | G5 |
| 3 sản phẩm: SME, Agency white-label, Phòng điều hành | SME 3 gói, báo cáo gắn logo, màn hình Chủ tịch | Gói Agency tính theo số khách (150.000–250.000 ₫/khách) trong `billing.js`/`saas.js` | G6 |
| Bản cloud nhiều máy, hạn mức Standard | SQLite 1 máy; đơn Standard đang chuẩn bị (S1–S6) | Tách lớp CSDL, thử Postgres; nộp đơn Standard | G7 |

## 3. G1 — Tuân thủ Luật Bảo vệ dữ liệu cá nhân 2025 (đã làm trong bản này)

Căn cứ (theo báo cáo đã kiểm chứng):
- **Điều 28 Luật 91/2025/QH15:** quảng cáo theo hành vi chỉ được thu thập qua theo dõi website khi khách đồng ý, phải cho từ chối, và doanh nghiệp phải chứng minh việc sử dụng là hợp pháp.
- **NĐ 356/2025:** không được chọn sẵn đồng ý; phải lưu đồng ý để chứng minh thời điểm và nội dung.
- **NĐ 330/2026:** xử lý dữ liệu không có đồng ý hợp lệ phạt tới 50 triệu đồng; coi im lặng là đồng ý phạt 50–70 triệu đồng.

Đã làm:

| # | Thay đổi | File |
| --- | --- | --- |
| G1.1 | Chế độ đồng ý mới **"Hiện banner đồng ý có sẵn của Ads Guard"**: t.js tự hiện banner tiếng Việt, 2 nút Từ chối / Đồng ý ngang nhau, không chọn sẵn, có link Chính sách bảo mật. Chỉ đặt `textContent`, không chèn HTML. Website không cần sửa gì | `public/t.js`, `src/privacy.js` |
| G1.2 | **Phiên bản lời xin đồng ý** = mã băm của nội dung + link chính sách. Đổi lời thì khách cũ được hỏi lại | `src/privacy.js` |
| G1.3 | **Nhật ký đồng ý**: thời điểm, mã khách, lựa chọn, cách đồng ý (banner/API), phiên bản và nội dung đã thấy, trang, IP rút gọn (không lưu IP đầy đủ). Giữ ít nhất 3 năm, xoá khi khách yêu cầu xoá dữ liệu. Tải CSV để nộp khi bị yêu cầu chứng minh | `src/privacy.js`, `src/collector.js`, `src/server.js` |
| G1.4 | **Rút lại đồng ý**: `adsGuard('consentBanner')` mở lại banner (gắn vào link "Cài đặt cookie" ở chân trang). Từ chối thì xoá cookie lâu dài | `public/t.js` |
| G1.5 | **Cảnh báo** ở Việc cần làm khi website chưa xin đồng ý, kèm nút bật banner. Kiểm tra website coi banner của Ads Guard là đã có đồng ý | `src/measurecheck.js`, `src/siteaudit.js` |
| G1.6 | Sửa mọi tham chiếu NĐ 13/2023 thành Luật 91/2025/QH15 và NĐ 356/2025 (trang Chính sách bảo mật, SEO, kiểm tra website, Cài đặt) | `src/legal.js`, `src/seo200.js`, `public/*.html` |
| G1.7 | Test: 6 test mới, gồm 1 test giao diện chạy t.js thật trong Chromium | `test/consent-law.test.js` |

Còn lại (không phải code):
- **Mẫu hợp đồng xử lý dữ liệu** giữa MMS (bên xử lý) và từng khách (bên kiểm soát). Luật sư soạn, đưa vào bộ hồ sơ ký với khách.
- **Hồ sơ đánh giá tác động** gửi A05 (Bộ Công an) theo mẫu 09/10 của NĐ 356/2025. Ads Guard theo dõi hành vi nên khó thuộc diện được miễn. Luật sư xác nhận.
- Luật sư đối chiếu số điều khoản trong code và tài liệu với văn bản gốc.

## 4. Kế hoạch setup (vận hành, không cần code)

| # | Việc | Ai | Xong khi |
| --- | --- | --- | --- |
| S-1 | Triển khai bản này lên máy chủ (Railway). Không cần biến môi trường mới; bảng `consent_log` tự tạo khi khởi động | Kỹ thuật | Trang Cài đặt → Dữ liệu cá nhân có lựa chọn "banner" |
| S-2 | Với **mọi dự án** (công ty con và khách dịch vụ): chọn "Hiện banner đồng ý có sẵn", điền link Chính sách bảo mật của website, thêm link "Cài đặt cookie" ở chân trang | Chuyên viên phụ trách từng khách | Không còn việc "Website chưa xin đồng ý" ở Việc cần làm |
| S-3 | Website nào đã có công cụ đồng ý riêng (Cookiebot, OneTrust…): giữ chế độ "Theo Consent Mode" thay vì bật banner, tránh hỏi 2 lần | Chuyên viên | Mỗi website chỉ có 1 banner |
| S-4 | Gắn Ads Guard bắt buộc cho mọi công ty con và khách dịch vụ của MMS (G2). Dùng màn hình Chủ tịch trong họp giao ban marketing tuần | Ban điều hành | 100% đơn vị có số liệu trên màn hình Chủ tịch |
| S-5 | Sau 90 ngày: tổng hợp 3 con số (tiền click ảo đã chặn, tiền lãng phí đã cắt, chi phí/khách thật trước–sau) từ thẻ "Tiền đã giữ lại" | Marketing tập đoàn | Có 3 câu chuyện khách hàng có số liệu |
| S-6 | Kiểm tra Data Manager API đã bật trong Google Cloud project của developer token (OAuth đã xin quyền `datamanager`) | Kỹ thuật | Chuyển đổi offline đẩy thành công cho 1 tài khoản mới |
| S-7 | Hoàn tất đơn Google Ads API mức Standard (mục 8 của `doi-thu-va-ke-hoach.md`: S1, S5, S6) | Anh + Claude soạn | Có Standard |
| S-8 | Luật sư: hợp đồng xử lý dữ liệu mẫu, hồ sơ đánh giá tác động, rà nội dung banner mặc định | Pháp chế | Có bộ hồ sơ ký với khách |

## 5. Kế hoạch code các giai đoạn sau

### G3 — Doanh thu thật về Google (ưu tiên tiếp theo)

| # | Chức năng | Xong khi |
| --- | --- | --- |
| G3.1 | **Data Manager làm đường chính** cho dự án/tài khoản mới (từ 15/06/2026 Google không nhận đơn vị mới dùng offline conversion import). Tài khoản cũ vẫn thử cách cũ, gặp lỗi thì chuyển như hiện nay | Test giả lập: tài khoản mới gửi thẳng Data Manager |
| G3.2 | **Kết nối kéo đơn** từ KiotViet, Haravan, Sapo (có API công khai, xác thực bằng khoá cửa hàng): mỗi giờ lấy đơn đã hoàn tất → khớp lead theo SĐT/email → "Chốt đơn" + giá trị | Mỗi nguồn có test giả lập theo tài liệu API; thử 1 cửa hàng thật |
| G3.3 | **Mẫu webhook** cho Getfly, Base, MISA AMIS CRM: tự nhận tên trường của từng hãng (mở rộng `FIELDS` trong `revenue.js`) và có hướng dẫn cài từng bước | Dán dữ liệu mẫu của từng hãng là khớp được lead |
| G3.4 | **Sẵn sàng tối ưu theo giá trị**: việc cần làm khi mục tiêu PMax/Search lấy lead có < 15 chuyển đổi/30 ngày, hoặc đang tối ưu theo "Gửi form" trong khi đã có dữ liệu "Chốt đơn" | Việc cần làm có hướng dẫn chuyển mục tiêu |

### G4 — Đo lường phía máy chủ và Zalo

| # | Chức năng | Xong khi |
| --- | --- | --- |
| G4.1 | Kiểm tra đo lường nhận diện **Google Tag Gateway**; chưa bật thì có việc cần làm kèm hướng dẫn (Cloudflare / hosting) | Test với HTML mẫu có và không có Tag Gateway |
| G4.2 | Thử Message Ads x Zalo và Zalo OA trên tài khoản thật; sửa tên trường nếu khác tài liệu | Lead Zalo có nguồn đúng trên 1 tài khoản thật |

### G5 — Agent có kiểm soát và dữ liệu dùng chung

| # | Chức năng | Xong khi |
| --- | --- | --- |
| G5.1 | Duyệt việc qua **Zalo OA** như Telegram: tin nhắn có nút Áp dụng / Bỏ qua, có hoàn tác | Chủ doanh nghiệp duyệt được 1 việc trên Zalo |
| G5.2 | **"Chỉ số click ảo Việt Nam"** theo quý: tỉ lệ click ảo, CPL theo ngành, ẩn danh, chỉ dùng ngành có ≥ 5 khách | Trang công khai + PDF, không lộ tên khách |

### G6 — Gói Agency

| # | Chức năng | Xong khi |
| --- | --- | --- |
| G6.1 | Gói Agency tính theo số khách đang hoạt động (gợi ý 150.000–250.000 ₫/khách/tháng), hoá đơn VietQR/VNPay | Thử với 5–10 agency trước khi công bố giá |
| G6.2 | Tách thương hiệu sản phẩm khỏi agency MMS trên báo cáo white-label (giảm xung đột lợi ích) | Báo cáo agency không hiện tên MMS |

### G7 — Nền tảng để bán rộng

| # | Chức năng | Xong khi |
| --- | --- | --- |
| G7.1 | Tách lớp truy cập CSDL để chạy được Postgres bên cạnh SQLite (bản tự host giữ SQLite) | Bộ test chạy được trên cả 2 |
| G7.2 | Chạy nhiều máy: hàng đợi việc nền, khoá phân tán cho hạn mức Google Ads | Thử tải 1.000 dự án |

### Tiến độ (cập nhật 19/12/2026)

| # | Trạng thái | Đã làm | Còn lại |
|---|---|---|---|
| G3.4 | ✅ | Việc cần làm "giá thầu thông minh dưới 15 chuyển đổi/30 ngày" (tính cả PMax). Gợi ý chuyển mục tiêu chính sang "Chốt đơn" khi đã có ≥ 15 đơn | |
| G4.1 | ✅ | Kiểm tra đo lường nhận ra Tag Gateway. Thẻ Google còn tải từ googletagmanager.com thì có gợi ý bật (mức thông tin) | |
| G4.2 | 🟡 Chờ tài khoản thật | Chẩn đoán Zalo OA ở tab Zalo OA: 5 điểm kiểm tra, 10 sự kiện webhook gần nhất (ID đã che) | Làm danh sách thử bên dưới với 1 OA thật |
| F3.1 | ✅ thêm 2 loại | Sửa 1 nút: tạm dừng từ khoá tụt Điểm chất lượng ≤ 4 không ra khách; nâng trần giá click 20% cho chiến dịch "Tối đa hoá lượt click" bị mất hiển thị do xếp hạng. Cả 2 hoàn tác được | |
| G5.1 | ✅ | Đề xuất chờ duyệt được gửi qua Zalo OA kèm link duyệt riêng từng người: dùng 1 lần, hết hạn 24 giờ, theo đúng cấp duyệt và duyệt 2 bước. Gắn Zalo bằng mã `MMS-XXXXXX` | Hoàn tác vẫn làm trên web (như Telegram) |
| G5.2 | ✅ | `/api/clients/fraud-index.html?q=2026-Q4`: trung vị tỉ lệ click ảo và CPL theo ngành, so với quý trước. Chỉ công bố ngành có ≥ 5 doanh nghiệp | Muốn có PDF thì dùng In → Lưu PDF trên trình duyệt |
| G6.1 | ✅ | Phí dịch vụ → Gói Agency: đếm khách đang hoạt động trong tháng, tính giá bậc luỹ tiến (250k → 200k → 150k), mức tối thiểu 1 triệu, báo giá nhanh | Thử với 5–10 agency trước khi công bố giá |
| G6.2 | ✅ | Tiêu đề tab và báo cáo audit dùng Tên ứng dụng của agency, không hiện "MMS" | |
| G7.1 | 🟡 Bước 1/5 | Bộ dịch SQL SQLite → Postgres, báo cáo kiểm kê (1.925/1.974 câu tự dịch được) | Lớp truy cập bất đồng bộ, driver Postgres (xem `g7-postgres-nhieu-may.md`) |
| G7.2 | 🟡 Bước 1 | Lease việc nền nhiều máy, bật bằng `MULTI_NODE=1` | Sổ cái hạn mức trên Postgres, thử tải 1.000 dự án |
| S1 | ✅ | Danh sách RMF hiện hành đã đối chiếu từng mục trong `rmf-google-ads-api.md` | Làm các mục ✗ / ~ và xử lý rủi ro MCP trước khi nộp |

#### G4.2 Danh sách thử với Zalo OA thật (khoảng 30 phút)

1. Tab **Zalo OA** → nối Zalo OA API: App ID, Secret key, Refresh token.
2. Vào **Danh sách chuyển đổi → Xác nhận liên hệ** và làm 3 việc:
   - Tạo link webhook.
   - Dán **OA Secret Key**.
   - Xác minh tên miền (file `zalo_verifier…html`).
3. Vào developers.zalo.me → Webhook và làm 2 việc:
   - Dán link webhook.
   - Bật sự kiện `user_send_text`, `oa_send_text`, `follow`.
4. Dùng 1 điện thoại nhắn "xin chào" vào OA. Ở **Chẩn đoán Zalo OA** phải thấy sự kiện `user_send_text` ✅.
   - Thấy ❌ "Sai chữ ký": OA Secret Key không đúng app.
   - Không thấy gì: link webhook hoặc sự kiện chưa bật.
5. Bấm **Lấy mã gắn Zalo của tôi**, rồi nhắn mã vào OA → OA trả lời "Đã gắn Zalo này với …".
6. Tạo 1 đề xuất chờ duyệt (Tối ưu → quy tắc), chờ 2 phút. Zalo phải nhận tin kèm nút **Xem & duyệt** → bấm Duyệt → đề xuất chuyển trạng thái trên web.
   - Zalo từ chối dạng tin có nút thì app tự gửi lại dạng chữ có link. Ghi lại mã lỗi ở cột Nhắn OA.
7. Quảng cáo nhắn tin Zalo (F2.1): chạy 1 quảng cáo Message Ads x Zalo nhỏ, tự bấm và nhắn tin mở đầu có mã `QC…`. Phải thấy 1 liên hệ Zalo có đúng chiến dịch.
   - Nếu dữ liệu webhook có tên trường khác (xem cột "Dữ liệu (đã che ID)"), gửi lại cho đội code để sửa `zaloads.js`.

## 6. Cách kiểm tra

- Mỗi chức năng có test giả lập (như hiện nay) và việc tương ứng ở Việc cần làm.
- Chạy `npm test` trước khi gộp. Mốc hiện tại (19/12/2026): 853 test, 851 đạt, 2 bỏ qua.
- Sau mỗi giai đoạn, cập nhật bảng ở mục 2 và bảng so sánh trong `doi-thu-va-ke-hoach.md`.
