# Rà RMF trước khi xin Google Ads API mức Standard (kế hoạch chức năng F0.1)

*12/2026. MMS đã có quyền Basic; developer token nằm ở MCC **MMS GROUP**; đã xác minh thương hiệu. Đăng ký app là **công cụ toàn phần** (khách dùng app để quản lý hẳn tài khoản Google Ads).*

RMF (Required Minimum Functionality) là danh sách chức năng Google bắt buộc công cụ có quyền Standard phải có, chia 3 nhóm: **Tạo · Quản lý · Báo cáo**. Công cụ toàn phần phải đủ cả 3 nhóm. Google có thể kiểm tra sau khi duyệt và phạt phí nếu không tuân thủ.

> **Bảng dưới chưa đầy đủ.** Máy chạy Claude không mở được trang của Google, nên mới đối chiếu được các mục tìm thấy qua công cụ tìm kiếm (từ bản lưu cũ của danh sách RMF). Việc tiếp theo (S1): anh hoặc người được giao mở [Access levels and RMF](https://developers.google.com/google-ads/api/docs/productionize/access-levels) và [Google Ads API policies](https://support.google.com/adspolicy/answer/6169371), chép danh sách hiện hành vào cuối file này. Claude sẽ đối chiếu lại từng dòng.

## Đối chiếu với app (code hiện tại)

| Mục RMF (theo danh sách tìm được) | App đã có | Ở đâu | Còn thiếu |
|---|---|---|---|
| Tạo chiến dịch (C.10) | ✓ chiến dịch Tìm kiếm, luôn tạo ở trạng thái tạm dừng | Dựng chiến dịch `/setup` → `createSearchCampaign` | Chỉ tạo được loại Tìm kiếm. Cần xem RMF hiện hành có bắt tạo thêm loại khác không |
| Đặt ngân sách (C.120) | ✓ khi tạo; ✓ sửa ngân sách | `/setup`, `/campaigns` → `setCampaignBudget` | |
| Tạo nhóm quảng cáo (C.190) | ~ chỉ tạo cùng lúc với chiến dịch mới | `/setup` | **Thêm nhóm quảng cáo vào chiến dịch có sẵn** |
| Thêm từ khoá + kiểu khớp | ✓ khi tạo chiến dịch; ✓ thêm 1 từ khoá vào nhóm có sẵn | `/setup`, `addKeyword` | **Sửa / tạm dừng / xoá từ khoá, đổi kiểu khớp** |
| Từ khoá phủ định cấp chiến dịch | ✓ thêm, kèm danh sách phủ định dùng chung | Tối ưu → từ khoá lãng phí, `addCampaignNegatives`, danh sách dùng chung | Xem và xoá phủ định đã có (cần kiểm tra trên giao diện) |
| Chiến lược giá thầu Tối đa hoá chuyển đổi | ~ đổi được qua thử nghiệm (experiment) theo lộ trình giá thầu | `/setup` → lộ trình giá thầu, `setDraftBidding` | **Chọn chiến lược giá thầu khi tạo chiến dịch** (hiện cố định Tối đa hoá lượt click) và đổi trực tiếp không qua thử nghiệm |
| Tạo mẫu quảng cáo (RSA) | ✓ khi tạo chiến dịch; ✓ AI viết RSA, đẩy lên ở trạng thái tạm dừng | `/setup`, Ads nâng cao → RSA | **Sửa / tạm dừng / bật mẫu quảng cáo** |
| Bật / tạm dừng chiến dịch | ✓ | `/campaigns` → `setCampaignStatus` | |
| Vị trí, ngôn ngữ, lịch chạy, thiết bị | ✓ vị trí, ngôn ngữ khi tạo; ✓ loại trừ vị trí, lịch chạy, điều chỉnh giá thầu thiết bị | `/setup`, Tối ưu | |
| Báo cáo: chiến dịch, nhóm, từ khoá, cụm từ tìm kiếm, chi phí, click, hiển thị, chuyển đổi | ✓ | Tổng quan, Báo cáo, Chiến dịch | Cần đối chiếu từng trường báo cáo bắt buộc với danh sách hiện hành |

## Việc cần làm (sau khi có danh sách RMF hiện hành)

Những việc sau làm được ngay vì có ích cả khi RMF không bắt buộc. Chúng đồng thời phục vụ F3.1 (mọi việc cần làm sửa được bằng 1 nút):
1. Sửa, tạm dừng, xoá từ khoá; đổi kiểu khớp.
2. Sửa, tạm dừng, bật mẫu quảng cáo.
3. Thêm nhóm quảng cáo vào chiến dịch có sẵn.
4. Chọn chiến lược giá thầu khi tạo chiến dịch, và đổi trực tiếp ở Quản lý chiến dịch. Mặc định vẫn theo lộ trình giá thầu: Tối đa hoá lượt click khi chưa đủ chuyển đổi.

Mỗi thay đổi đi theo luật hiện có của app:
- xem trước rồi mới áp dụng, ghi lịch sử, hoàn tác được;
- tài khoản Chỉ xem không thấy nút;
- có test giả lập Google.

## Danh sách RMF hiện hành (dán vào đây ở bước S1)

_(trống)_
