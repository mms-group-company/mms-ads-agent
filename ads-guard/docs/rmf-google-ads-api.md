# Rà RMF trước khi xin Google Ads API mức Standard (kế hoạch chức năng F0.1)

*12/2026. MMS đã có quyền Basic; developer token nằm ở MCC **MMS GROUP**; đã xác minh thương hiệu. Đăng ký app là **công cụ toàn phần** (khách dùng app để quản lý hẳn tài khoản Google Ads).*

RMF (Required Minimum Functionality) là danh sách chức năng Google bắt buộc công cụ có quyền Standard phải có, chia 3 nhóm: **Tạo · Quản lý · Báo cáo**. Công cụ toàn phần phải đủ cả 3 nhóm. Google có thể kiểm tra sau khi duyệt và phạt phí nếu không tuân thủ.

> **Bảng dưới chưa đầy đủ.** Máy chạy Claude không mở được trang của Google, nên mới đối chiếu được các mục tìm thấy qua công cụ tìm kiếm (từ bản lưu cũ của danh sách RMF). Việc tiếp theo (S1): anh hoặc người được giao mở [Access levels and RMF](https://developers.google.com/google-ads/api/docs/productionize/access-levels) và [Google Ads API policies](https://support.google.com/adspolicy/answer/6169371), chép danh sách hiện hành vào cuối file này. Claude sẽ đối chiếu lại từng dòng.

## Đối chiếu với app (code hiện tại)

| Mục RMF (theo danh sách tìm được) | App đã có | Ở đâu | Còn thiếu |
|---|---|---|---|
| Tạo chiến dịch (C.10) | ✓ chiến dịch Tìm kiếm, luôn tạo ở trạng thái tạm dừng | Dựng chiến dịch `/setup` → `createSearchCampaign` | Chỉ tạo được loại Tìm kiếm. Cần xem RMF hiện hành có bắt tạo thêm loại khác không |
| Đặt ngân sách (C.120) | ✓ khi tạo; ✓ sửa ngân sách | `/setup`, `/campaigns` → `setCampaignBudget` | |
| Tạo nhóm quảng cáo (C.190) | ✓ cùng chiến dịch mới, hoặc thêm vào chiến dịch có sẵn | `/setup`, `/campaigns` → Từ khoá, mẫu quảng cáo & cài đặt | |
| Thêm từ khoá + kiểu khớp | ✓ khi tạo chiến dịch; ✓ thêm 1 từ khoá vào nhóm có sẵn | `/setup`, `addKeyword` | **Sửa / tạm dừng / xoá từ khoá, đổi kiểu khớp** |
| Từ khoá phủ định cấp chiến dịch | ✓ thêm, kèm danh sách phủ định dùng chung | Tối ưu → từ khoá lãng phí, `addCampaignNegatives`, danh sách dùng chung | Xem và xoá phủ định đã có (cần kiểm tra trên giao diện) |
| Chiến lược giá thầu Tối đa hoá chuyển đổi | ✓ chọn khi tạo, đổi trực tiếp, hoặc qua thử nghiệm | `/setup`, `/campaigns` → Chiến lược giá thầu → Sửa, `setDraftBidding` | |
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

## Danh sách RMF hiện hành (S1, đối chiếu 19/12/2026)

Nguồn đã đọc:

- RMF: https://developers.google.com/google-ads/api/docs/rmf (bản ngày 06/10/2022, vẫn là bản đang áp dụng).
- Chính sách nhà phát triển: https://support.google.com/adspolicy/answer/6169371.
- Cấp quyền truy cập: https://developers.google.com/google-ads/api/docs/api-policy/access-levels.

Từ 09/09/2026 Google bỏ developer token. Cấp quyền giờ tính theo **dự án Google Cloud**:

| Cấp | Hạn mức | Điều kiện |
|---|---|---|
| Test | 15.000 thao tác/ngày | Chỉ tài khoản thử |
| Explorer | 2.880 thao tác/ngày | Tài khoản thật |
| Basic | 15.000 thao tác/ngày | Phải xác minh thương hiệu |
| Standard | Không giới hạn | Google duyệt tay khoảng 10 ngày làm việc |

RMF chỉ áp dụng cho dự án Standard. Công cụ toàn phần (full-service) phải có đủ 3 nhóm. Công cụ chỉ báo cáo, hoặc công cụ nội bộ, thì nghĩa vụ hẹp hơn.

Ký hiệu: ✓ có, ~ có một phần, ✗ chưa có, — không áp dụng.

### Tạo (Creation)

| Mã | Yêu cầu | App | Ở đâu | Còn thiếu |
|---|---|---|---|---|
| C.10 | Tạo chiến dịch | ✓ | `/setup` → `createSearchCampaign` (Tìm kiếm, tạo ở trạng thái tạm dừng) | |
| C.20 | Nhắm vị trí | ✓ | `/setup` (gợi ý địa bàn `suggestGeo`) | |
| C.30 | Nhắm ngôn ngữ | ✓ | Chọn Tiếng Việt / Tiếng Anh / cả hai khi tạo (`LANGS` trong `src/setup.js`) | |
| C.65 | Tạo hành động chuyển đổi + lấy mã đo | ✓ | Chiến dịch → thẻ Tài khoản: tạo chuyển đổi trang web, hiện thẻ toàn trang + đoạn mã sự kiện (`createWebConversion`, `listWebConversions`) | |
| C.75 | Tiện ích chú thích (callout) cấp tài khoản | ✓ | Chiến dịch → thẻ Tài khoản: thêm / gỡ chú thích cấp tài khoản (`addAccountCallouts`, `removeAccountCallout`) | |
| C.96 | Chọn CPA mục tiêu khi tạo | ✓ | Bước tạo chiến dịch có ô "Chiến lược giá thầu" + CPA mục tiêu (`buildSearchOps`) | |
| C.97 | Chọn ROAS mục tiêu khi tạo | ✓ | Như C.96, ROAS mục tiêu tính bằng % | |
| C.98 | Chọn Tối đa hoá chuyển đổi khi tạo | ✓ | Như C.96 | |
| C.120 | Ngân sách | ✓ | `/setup`, `setCampaignBudget` | |
| C.190 | Nhóm quảng cáo | ✓ | Tạo cùng chiến dịch mới, hoặc thêm vào chiến dịch Tìm kiếm có sẵn kèm từ khoá + mẫu quảng cáo tạm dừng (`addAdGroupToCampaign`) | |
| C.260 | Từ khoá | ✓ | `/setup`, `addKeyword` | |
| C.270 | Từ khoá phủ định cấp chiến dịch | ✓ | `addCampaignNegatives`, danh sách phủ định dùng chung | |
| C.300 | Kiểu khớp | ✓ | Chọn được khi thêm | |

### Quản lý (Management)

| Mã | Yêu cầu | App | Ở đâu | Còn thiếu |
|---|---|---|---|---|
| M.10 | Sửa cài đặt chiến dịch | ✓ | `fixCampaignSetting` (mạng, kiểu vị trí), ngân sách, hậu tố URL, tên + ngày bắt đầu / kết thúc (`updateCampaignSettings`) | |
| M.96/97/98 | Sửa chiến lược giá thầu và mục tiêu | ✓ | Bảng chiến lược giá thầu → Sửa: đổi chiến lược, CPA / ROAS mục tiêu, trần click trực tiếp (`setCampaignBidding`); vẫn có cách qua thử nghiệm | |
| M.110 | Tạm dừng, bật, xoá chiến dịch | ✓ | `setCampaignStatus`; xoá phải gõ đúng tên chiến dịch (`removeCampaign`) | |
| M.130 | Sửa mẫu quảng cáo | ✓ | Tạm dừng / bật (`setAdsStatus`); tạo RSA mới; sửa tiêu đề / mô tả / link RSA (`updateResponsiveSearchAd`) | |
| M.140 | Sửa từ khoá | ✓ | Tạm dừng / bật (`setKeywordStatus`), đổi giá thầu (`setKeywordBid`), xoá (`removeKeyword`) | |

### Báo cáo (Reporting)

| Mã | Yêu cầu | App | Ở đâu | Còn thiếu |
|---|---|---|---|---|
| R.10 | Báo cáo cấp tài khoản | ✓ | Trang Chiến dịch: tổng tài khoản đủ cột mặc định hiển thị, click, CTR, CPC trung bình, chi phí, chuyển đổi, CPA | |
| R.20 | Báo cáo chiến dịch | ✓ | `/campaigns` | |
| R.40 | Báo cáo mẫu quảng cáo | ✓ | Bảng mọi mẫu quảng cáo của chiến dịch: trạng thái, duyệt, sức mạnh, hiển thị, click, CTR, chi phí, chuyển đổi, CPA; tải CSV (`fetchCampaignManage`) | |
| R.50 | Báo cáo từ khoá, gồm giá đầu trang / vị trí đầu | ✓ | Bảng điểm chất lượng có cột giá trang đầu · đầu trang · vị trí 1 (bảng `kw_bid_estimates`) | |
| R.70 | Báo cáo cụm từ tìm kiếm | ✓ | Tối ưu → cụm từ lãng phí | |
| R.100 | Báo cáo Quảng cáo tìm kiếm động (DSA) | — | App không tạo DSA | |
| R.130 | Báo cáo chiến lược giá thầu | ✓ | Thẻ "Chiến lược giá thầu" ở trang Chiến dịch: loại, mục tiêu, trạng thái học, CPA / ROAS 30 ngày, danh mục chung, tải CSV (`fetchBiddingReport`) | |

### Yêu cầu chung của RMF

| Yêu cầu | App |
|---|---|
| Có cột mặc định | ✓ R.10 / R.40 / R.50 đều có hiển thị, click, chi phí, chuyển đổi |
| Tải báo cáo về máy | ✓ (CSV chuyển đổi, lead; link xuất `/x/…csv`) |
| Chọn khoảng ngày tuỳ ý, hoặc tối thiểu 30 ngày gần nhất | ✓ (bộ chọn ngày) |
| Gắn nhãn đề xuất "Google Ads Recommendations" | ✓ Tab và tiêu đề ghi "Gợi ý của Google (Google Ads Recommendations)" |
| Gửi biểu mẫu Tool Change 2 tuần trước khi thay đổi lớn | Quy trình (S6) |

### Chính sách nhà phát triển: điểm cần xử lý trước khi nộp

1. **Máy chủ MCP — đã giảm rủi ro (chế độ tuân thủ, mặc định bật).** `apply_fix` / `undo_fix` qua MCP không gọi Google Ads API nữa mà chỉ tạo *yêu cầu* (bảng `mcp_requests`, hết hạn sau 7 ngày). Người có quyền `ads.edit` duyệt từng yêu cầu ở Tối ưu → Quy tắc; app mới thực hiện, lịch sử ghi "duyệt yêu cầu của Trợ lý AI". Chế độ ghi thẳng chỉ bật được thủ công ở Kết nối (dành cho bản tự cài, không dùng trên dự án Cloud xin Standard). Ghi chú gốc:
   **⚠️** Chính sách hiện hành cấm "MCP server hoặc lớp bọc mở lại khả năng của Google Ads cho chương trình khác (proxy lập trình)". App có MCP (`src/open.js`). Phần đọc số liệu đã tính xong của app nhiều khả năng ổn hơn phần ghi. Còn các công cụ ghi lên Google Ads qua MCP thì rủi ro cao. Trước khi nộp:
   - (a) Tắt các công cụ ghi qua MCP trên bản dùng quyền Standard, hoặc giới hạn để công cụ chỉ tạo đề xuất chờ người duyệt trong app.
   - (b) Ghi rõ trong đơn: MCP chỉ đọc số liệu tổng hợp của chính khách, không chuyển tiếp lệnh Google Ads API.
   - (c) Nếu Google vẫn coi đây là proxy thì tách MCP ra khỏi dự án Cloud xin Standard.
2. Công khai cách dùng dữ liệu, xin đồng ý bằng văn bản trước khi chia sẻ dữ liệu khách. Đã có trang pháp lý, đồng ý theo Luật 91/2025 (G1) và điều khoản.
3. Mã hoá token khi lưu: ✓ đã đạt. Refresh token, client secret, token Zalo… được mã hoá AES-256-GCM trước khi ghi vào cơ sở dữ liệu (`src/secrets.js`). Khoá giải mã không nằm trong cơ sở dữ liệu.
4. Khách yêu cầu ngừng thì xử lý trong 3 ngày làm việc. Có nút ngắt kết nối và thu hồi token (`revokeToken`). Cần ghi quy trình vào điều khoản.
5. Google có thể yêu cầu demo trực tiếp trong 7 ngày. Chuẩn bị tài khoản demo (S5) và kịch bản demo.

### Việc còn lại theo thứ tự ưu tiên

Đã xong toàn bộ các mục RMF trong bảng trên: rủi ro MCP (chế độ tuân thủ), C.30, C.65, C.75, C.96/97/98, C.190, M.10, M.96/97/98, M.110, M.130, M.140, R.10, R.40, R.50, R.130, nhãn Recommendations.

S5 đã có: tài liệu thiết kế, ảnh chụp, kịch bản demo trong `docs/s5/`. Còn lại: đối chiếu lại với danh sách RMF hiện hành của Google ngay trước khi nộp, tạo tài khoản test + dự án Demo theo `docs/s5/huong-dan-nop-don-va-demo.md` mục 2.
