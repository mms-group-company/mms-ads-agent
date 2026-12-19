# S5: Hồ sơ thiết kế, ảnh chụp RMF, kịch bản demo

Thư mục này là bộ hồ sơ cho đơn Google Ads API mức Standard (mục S5 trong `docs/doi-thu-va-ke-hoach.md`).

| File | Dùng để |
|---|---|
| `design-document.md` | **Tài liệu thiết kế bằng tiếng Anh, để nộp cho Google.** Gồm luồng đăng nhập, dữ liệu đọc / ghi, bảng RMF, cách xử lý MCP, hạn mức, dữ liệu cá nhân |
| `01-…png` → `14-…png` | Ảnh chụp từng màn hình RMF. Chụp trên dữ liệu demo, Google Ads giả lập, không có dữ liệu khách thật |
| `README.md` | Danh sách ảnh (tự sinh) |
| `scripts/rmf-screens.mjs` | Chụp lại toàn bộ ảnh bằng lệnh `node scripts/rmf-screens.mjs` (cần Playwright) |

## 1. Chuẩn bị file nộp (anh làm, khoảng 30 phút)

1. Mở `design-document.md` và thay 2 chỗ:
   - `MMS GROUP (Vietnam)`: ghi đúng tên pháp nhân như trên giấy đăng ký kinh doanh.
   - Thêm địa chỉ trang công khai: `https://<tên-miền-app>/home`, `/privacy`, `/terms`.
2. Xuất `design-document.md` ra PDF kèm 14 ảnh. Cách nhanh: mở file trên GitHub → in ra PDF, hoặc dán vào Google Docs rồi chèn ảnh theo bảng ở mục 9. Google nhận file PDF, DOC hoặc RTF.
3. Đặt tên file kiểu `AdsGuard_Design_Document.pdf`.

## 2. Tài khoản demo (anh làm 1 lần)

Google có thể hẹn demo trực tiếp trong vòng 7 ngày sau khi nộp. Cần sẵn:

1. **Tài khoản Google Ads test.** Tạo trong MCC test: ads.google.com → tạo tài khoản người quản lý mới, đánh dấu *Test account*. Tài khoản test không chạy quảng cáo thật, không tốn tiền.
2. **Một dự án "Demo" riêng trong Ads Guard.** Vào Tất cả khách hàng → Thêm khách hàng → kết nối Google Ads → chọn tài khoản `[TEST]`.
   - Developer token mức Basic dùng được với tài khoản test.
   - Không dùng tài khoản của khách thật để demo.
3. **Dữ liệu trong tài khoản test.** Dùng chính Ads Guard để tạo (đây cũng là một phần của demo):
   - 1 chiến dịch Search: Dựng chiến dịch → Tạo chiến dịch Search → mẫu B2B → gửi duyệt → duyệt → tạo (TẠM DỪNG).
   - Thêm 1 nhóm quảng cáo vào chiến dịch đó (C.190).
   - Thêm 2–3 chú thích cấp tài khoản (C.75) và 1 chuyển đổi trang web (C.65).
   - Tài khoản test không có số liệu hiển thị / click. Các bảng báo cáo hiện số 0 là bình thường; ghi rõ điều này khi demo.
4. **Tài khoản nhân viên cho người duyệt** (nếu Google xin quyền vào xem): Tài khoản & nhân viên → tạo user vai trò *Nhân viên quảng cáo*, chỉ giao dự án Demo. Bật đăng nhập 2 lớp cho tài khoản chủ.
5. Kiểm tra **Kết nối → Hỏi số liệu bằng trợ lý AI (MCP)**: ô "Cho AI sửa trực tiếp" phải **tắt**.

## 3. Kịch bản demo (khoảng 15 phút, chia sẻ màn hình)

Nói bằng tiếng Anh. Mỗi bước kèm câu nói gợi ý.

| # | Làm | Nói (gợi ý) | RMF |
|---|---|---|---|
| 1 | Mở `/home`, `/privacy` | "This is our public site and privacy policy, including the Limited Use statement." | — |
| 2 | Đăng nhập (`/login`), chỉ đăng nhập 2 lớp | "Each staff member has their own login and role; viewers cannot change campaigns." | — |
| 3 | Thiết lập → Google Ads: chọn tài khoản `[TEST]` | "The owner connects Google with OAuth; the refresh token is encrypted at rest. Disconnect revokes it." | — |
| 4 | Dựng chiến dịch → Tạo chiến dịch Search → mẫu → chọn **CPA mục tiêu** + **Tiếng Việt + Tiếng Anh** → gửi duyệt → duyệt → kiểm tra với Google → tạo | "Bidding strategy and language are chosen at creation. The campaign is validated, then created paused in one atomic request." | C.10, C.30, C.96–98 |
| 5 | Quản lý chiến dịch → bảng tổng + bảng chiến dịch | "Account totals with the default columns." | R.10, R.20 |
| 6 | Bấm chiến dịch → *Từ khoá, mẫu quảng cáo & cài đặt* → sửa tên / ngày kết thúc → Lưu | | M.10 |
| 7 | Bảng từ khoá: đổi giá thầu 1 từ khoá, xoá 1 từ khoá | | M.140 |
| 8 | Bảng mẫu quảng cáo → Sửa → đổi 1 tiêu đề → Lưu; tải CSV | | R.40, M.130 |
| 9 | Thêm nhóm quảng cáo vào chiến dịch này | | C.190 |
| 10 | Thẻ Chiến lược giá thầu → Sửa → đổi CPA mục tiêu | "Portfolio strategies are refused so other campaigns are not affected." | R.130, M.96–98 |
| 11 | Thẻ Tài khoản: thêm chú thích; tạo chuyển đổi trang web → Lấy mã | | C.75, C.65 |
| 12 | Google Ads nâng cao → Điểm chất lượng (cột giá trang đầu); tab *Gợi ý của Google (Google Ads Recommendations)* | | R.50 |
| 13 | Tối ưu → Quy tắc: thẻ *Yêu cầu sửa từ trợ lý AI* → Duyệt / Bỏ qua | "The AI assistant can only request changes. A person approves each one; nothing is forwarded to the API." | Chính sách MCP |
| 14 | Kết nối → MCP: ô ghi trực tiếp đang tắt | "Direct write is off and will stay off on this project." | Chính sách MCP |
| 15 | Quản lý chiến dịch → Tạm dừng / Xoá chiến dịch (gõ đúng tên) | | M.110 |

**Câu hỏi hay gặp và cách trả lời:**
- *"Do you resell or expose API access?"* → "No. The MCP connector returns only aggregated numbers already stored by Ads Guard. Write requests wait for human approval in our UI."
- *"How do you handle quota?"* → "A persistent quota ledger per developer token, with budgets for sync, reports and user actions. Calls stop if the ledger is unavailable."
- *"How do customers stop data processing?"* → "Disconnect revokes the token immediately. Written requests are handled within 3 business days, and a per-person deletion tool is built in."

## 4. Điền đơn (S6)

Trong Google Ads API Center (MCC MMS GROUP) → *Apply for Standard Access*:
- **Tool type:** Full-service (creation, management, reporting).
- **Design documentation:** tải PDF ở mục 1.
- **Website:** trang `/home`.
- **Mô tả ngắn** (dán, sửa nếu cần): *"Ads Guard is a web app used by Vietnamese agencies and SMBs to report on, create and manage their own Google Ads campaigns, with invalid-click protection and offline conversion import. All changes are made by signed-in users with the right role, confirmed in a dialog and logged. An optional AI assistant only reads aggregated data; its change requests require human approval."*
- **Chính sách MCP / proxy:** dán mục 6 của `design-document.md` nếu Google hỏi.

Sau khi nộp: theo dõi email từ Google (thường khoảng 10 ngày làm việc). Nếu Google hẹn demo thì dùng kịch bản ở mục 3. Nếu bị từ chối thì gửi lý do cho Claude để sửa.
