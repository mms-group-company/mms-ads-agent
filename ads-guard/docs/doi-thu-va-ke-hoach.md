# MMS Ads Guard: so sánh đối thủ và kế hoạch sản phẩm

*Cập nhật 12/2026, đã sửa theo quyết định của anh: chức năng trước, gói và giá sau; có xin quyền Google Ads API mức Standard. Giá đối thủ lấy từ trang của nhà cung cấp và các trang so sánh. Các nguồn này hay lệch nhau, nên mỗi mức giá chỉ để tham khảo; trước khi chốt giá bán cần mở trang giá của từng hãng kiểm lại. Chỗ nào ghi "chưa xác minh" là chưa tìm được nguồn chắc chắn.*

## 1. Tóm tắt

- **Thị trường chia làm 3 nhóm, giá chênh nhau rất xa.**
  - **Plugin chặn click ảo trong nước:** 100.000–500.000 ₫/tháng. Hầu như chỉ chặn IP trên Google Ads, phần lớn chỉ chạy được với WordPress.
  - **Công cụ chống click ảo quốc tế:** khoảng 50–350 USD/tháng (1,3–9 triệu ₫). Chặn trên nhiều nền tảng, kết nối một lần bấm, có ghi lại phiên truy cập. Không có tiếng Việt, không đo Zalo hay cuộc gọi Việt Nam.
  - **Công cụ tối ưu Google Ads quốc tế** (Optmyzr, Opteo, Adalysis): khoảng 100–200+ USD/tháng. Không chống click ảo.
- **Không đối thủ nào làm đủ cả 3 việc** dưới đây, và ở Việt Nam chưa thấy ai làm:
  - chặn click ảo;
  - đo khách thật theo cách người Việt mua hàng (form, bấm gọi, Zalo, số ảo tổng đài, đơn chốt đẩy về Google Ads);
  - nói cho chủ doanh nghiệp biết hôm nay cần làm gì, bằng tiếng Việt.
- **MMS Ads Guard đã có cả 3 việc đó.** Điểm yếu không nằm ở tính năng mà ở mấy chỗ sau:
  - **Bắt đầu dùng còn khó:** chủ agency phải tự tạo OAuth Client và xin developer token một lần. Khách tự đăng ký chỉ dùng được Google Ads Script: phải dán mã vào Google Ads và không đẩy được chuyển đổi offline.
  - **Chưa có bằng chứng hiệu quả công khai:** chưa có con số kiểu "đã tiết kiệm X đồng".
  - **Định vị chưa rõ:** quá nhiều tính năng, người mới không biết sản phẩm này là gì.
  - **Không có gói rẻ hay miễn phí** để cạnh tranh với plugin 100–200 nghìn.
- **Đề xuất (đã chốt với anh):** làm chức năng vượt đối thủ trước (mục 7), gói và giá để sau (mục 9). Song song xin quyền Google Ads API mức Standard (mục 8), để khách tự đăng ký cũng chỉ cần "Đăng nhập Google" là dùng được đủ chức năng.

## 2. Bản đồ đối thủ

### 2.1 Chống click ảo trong nước

| Sản phẩm | Hình thức | Giá công bố | Ghi chú |
|---|---|---|---|
| Soft Việt Ads Guard | Plugin WordPress | Free · Pro ~129.000 ₫ · Max ~199.000 ₫/tháng; có trang ghi gói vĩnh viễn 4.999.000 ₫ | Giá giữa các trang của họ không khớp nhau. **Trùng tên "Ads Guard"**, xem mục 7. |
| GAds Toolkit | Plugin WordPress, mã nguồn trên GitHub | 100.000 ₫/tháng · 800.000 ₫/năm, dùng thử 10 ngày | Chặn IP theo thời gian thực, đồng bộ IP qua Google Ads API |
| NS Ads Xperts (Net Solutions) | Dịch vụ web | Từ 500.000 ₫/tháng, dùng thử 7 ngày; **miễn phí cho khách chạy Ads qua NS** | Đối thủ gần nhất về mô hình: agency tặng công cụ để giữ khách |
| ITGreen | Dịch vụ | 300.000 ₫/web/tháng | Dịch vụ là chính, không phải phần mềm |
| chongclickads.com | Dịch vụ web | chưa xác minh | |

Điểm chung của nhóm này:
- **Rẻ.**
- **Gần như chỉ chặn IP**, mà Google Ads cho tối đa 500 IP mỗi chiến dịch. Mạng 4G đổi IP liên tục nên chặn IP không bền.
- **Phần lớn phụ thuộc WordPress.**
- **Không đo khách thật:** không biết click nào ra cuộc gọi, tin Zalo hay đơn hàng.

### 2.2 Chống click ảo quốc tế

| Sản phẩm | Giá (tham khảo, các nguồn lệch nhau) | Điểm mạnh |
|---|---|---|
| ClickCease (CHEQ Essentials) | Khoảng 63–99 USD/tháng gói đầu; Pro ~149; Advanced ~349. Có nguồn ghi giá theo lượt truy cập (5k / 10k / 50k) | Google, Meta, Microsoft cùng lúc (Meta chặn bằng đối tượng loại trừ); ghi lại phiên truy cập ở gói giữa; chặn form rác (HubSpot); hãng tự nói có hơn 2.000 phép thử hành vi |
| ClickGUARD | ~74–89 USD Lite, ~119–149 Standard, ~159 Pro; tính theo mức chi quảng cáo | Quy tắc chặn rất chi tiết, hợp người làm PPC chuyên |
| Fraud Blocker | ~79 USD/tháng (63 nếu trả năm), 5.000 click / 1 web | Rẻ, đơn giản; có nguồn nói **hết hạn mức click thì ngừng bảo vệ** |
| PPC Shield | ~49 USD/tháng (39 nếu trả năm), chỉ Google Ads | Rẻ |
| CHEQ (bản doanh nghiệp), Lunio | Báo giá riêng; Lunio không hợp nếu chi < 500.000 USD/năm | Thương hiệu lớn, nhiều nền tảng |

Điểm chung: kết nối một lần bấm, chặn trên nhiều nền tảng, có ghi lại phiên. Đổi lại: giá tính bằng USD, giao diện tiếng Anh, không đo Zalo hay số tổng đài Việt Nam, không có quy trình sale gọi lại khách.

### 2.3 Công cụ tối ưu Google Ads (quốc tế)

| Sản phẩm | Giá (tham khảo) | Điểm mạnh |
|---|---|---|
| Optmyzr | Từ ~209 USD/tháng | Nhiều nền tảng (Google, Microsoft, Meta, LinkedIn), quy tắc tự động mạnh, hợp agency lớn |
| Opteo | ~99–129 USD/tháng (10 tài khoản, ≤ 25.000 USD chi) | Đề xuất "việc cần làm" dễ hiểu, chỉ Google Ads |
| Adalysis | ~149 USD/tháng (≤ 50.000 USD chi), dùng thử 30 ngày | Thử nghiệm quảng cáo, thống kê chặt |

Nhóm này không chống click ảo. Với MMS, đây là chuẩn để so phần **Việc cần làm, Tối ưu tự động và Quy tắc**.

### 2.4 Đo lường và kênh Zalo

- **Google "Message Ads x Zalo":** quảng cáo Tìm kiếm hoặc Performance Max dẫn thẳng vào chat Zalo của doanh nghiệp, chỉ có ở Việt Nam. Khách chat Zalo nhiều hơn, nên **đo được Zalo thành chuyển đổi càng có giá trị**.
- **PangoCDP:** phân tích Zalo OA và Mini App ("Google Analytics cho Zalo"). Chưa rõ có đẩy chuyển đổi về Google Ads hay không.
- **Đo cuộc gọi của Google:** cần số chuyển tiếp của Google, mà tính năng này chỉ có ở một số nước. **Chưa xác minh Việt Nam có hay không.** Nếu không có, tính năng đo cuộc gọi bằng số ảo tổng đài Việt (Stringee, CMC, VNPT, Viettel…) của MMS là điểm khác biệt lớn.

### 2.5 "Đối thủ ngầm"

- **Bộ lọc click không hợp lệ có sẵn của Google:** nhiều chủ doanh nghiệp nghĩ "Google lọc rồi, mua thêm làm gì". Cần có số liệu cho thấy phần Google bỏ sót. Trang Hồ sơ đòi hoàn tiền đã tính sẵn con số này.
- **Agency tặng công cụ cho khách** (như NS): chủ doanh nghiệp so giá với số 0 đồng. Lời giải là bán cho chính agency (mục 5).

## 3. So sánh tính năng

✓ có · ~ có một phần · ✗ không · ? chưa xác minh

| Tính năng | MMS Ads Guard | Plugin VN (Soft Việt, GAds Toolkit) | NS Ads Xperts | ClickCease | ClickGUARD | Opteo / Optmyzr |
|---|---|---|---|---|---|---|
| Chấm điểm click ảo theo hành vi + thiết bị | ✓ (17 lý do, ngưỡng học từ kết quả thật) | ~ (chủ yếu IP, số lần click) | ? | ✓ | ✓ | ✗ |
| Chặn IP tự động trên Google Ads | ✓ (API hoặc Script) | ✓ | ✓ | ✓ | ✓ | ✗ |
| Vượt giới hạn 500 IP / chặn được 4G | ✓ (đối tượng loại trừ, `AgFraud`) | ✗ | ? | ✓ | ✓ | ✗ |
| Meta / TikTok | ✓ (chấm điểm + tự loại trừ qua API mỗi giờ; TikTok cần tạo đối tượng 1 lần) | ✗ | ? | ✓ (Meta tự động) | ~ | ~ (Optmyzr có Meta) |
| Zalo Ads, Cốc Cốc Ads | ~ (chấm điểm, xuất IP để khiếu nại) | ✗ | ? | ✗ | ✗ | ✗ |
| Microsoft Ads | ✗ | ✗ | ? | ✓ | ✓ | ~ |
| Ghi lại phiên truy cập (xem lại thao tác) | ~ (điểm chạm, cuộn, chuột; chưa xem lại được như video) | ✗ | ? | ✓ (gói giữa) | ? | ✗ |
| Hồ sơ đòi hoàn tiền Google | ✓ | ✗ | ? | ~ | ✓ | ✗ |
| Đo form, bấm gọi, Zalo, Messenger tự động | ✓ | ✗ | ? | ✗ | ✗ | ✗ |
| Đo cuộc gọi bằng số ảo tổng đài Việt Nam | ✓ | ✗ | ? | ✗ | ✗ | ✗ |
| Đẩy chuyển đổi offline / đơn chốt về Google Ads | ✓ | ✗ | ? | ✗ | ✗ | ✗ |
| Khách liên hệ + chia Zalo cho sale | ✓ | ✗ | ✗ | ✗ | ✗ | ✗ |
| Việc cần làm hôm nay / trợ lý tuần | ✓ | ✗ | ? | ✗ | ✗ | ✓ |
| Quy tắc tự động, viết quy tắc bằng lời (AI) | ✓ | ✗ | ? | ✗ | ~ | ✓ (Optmyzr mạnh nhất) |
| Dựng chiến dịch chuẩn chuyên gia | ✓ | ✗ | ? | ✗ | ✗ | ~ |
| Agency: nhiều khách, báo cáo gắn logo, cổng khách, phí dịch vụ, nhắc công nợ | ✓ | ✗ | ~ | ~ (MCC) | ~ | ✓ |
| Trợ lý AI ngoài (MCP), Google Sheets / Looker | ✓ | ✗ | ✗ | ✗ | ✗ | ~ |
| Kết nối một lần bấm (không phải tự tạo OAuth / token) | ✗ (agency: tự tạo OAuth + token 1 lần ở Kết nối chung; khách tự đăng ký: chỉ Script, phải dán mã) | ✓ (nhập key) | ✓ | ✓ | ✓ | ✓ |
| Không phụ thuộc WordPress | ✓ | ✗ | ✓ | ✓ | ✓ | ✓ |
| Tiếng Việt, giá VND, hoá đơn VN | ✓ | ✓ | ✓ | ✗ | ✗ | ✗ |
| Tự host được (dữ liệu khách nằm ở máy mình) | ✓ | ~ | ✗ | ✗ | ✗ | ✗ |

## 4. So sánh giá

| | Giá/tháng | Quy ra VND (≈ 26.000 ₫/USD) |
|---|---|---|
| Plugin VN | 100.000 – 199.000 ₫ | |
| NS Ads Xperts | từ 500.000 ₫ (miễn phí cho khách của NS) | |
| **MMS: Cơ bản / Chuyên nghiệp / Agency** | **490.000 / 990.000 / 2.490.000 ₫** | |
| PPC Shield · Fraud Blocker · ClickCease (gói đầu) | 49 · 79 · 63–99 USD | 1,3 · 2,1 · 1,6–2,6 triệu |
| ClickGUARD | 74–159 USD | 1,9 – 4,1 triệu |
| Opteo · Adalysis · Optmyzr | ~129 · ~149 · ~209+ USD | 3,4 · 3,9 · 5,4+ triệu |

Nhận xét:
- **Gói Cơ bản 490.000 ₫** đắt gấp 2,5–5 lần plugin VN. Nếu chỉ so "chặn click ảo" thì khó bán. Gói này phải bán bằng **"đếm đúng khách thật + việc cần làm"**, chứ không chỉ chặn.
- **Gói Chuyên nghiệp 990.000 ₫** rẻ hơn ClickCease (1,6–2,6 triệu) mà làm được nhiều việc hơn với thị trường Việt Nam. Đây là gói nên đẩy mạnh nhất.
- **Gói Agency 2.490.000 ₫ giá cố định** quá rẻ cho agency lớn và quá đắt cho agency 2–3 khách. Đối thủ đều tính theo số tài khoản hoặc theo mức chi quảng cáo.

## 5. Điểm mạnh, điểm yếu, cơ hội, rủi ro

**Điểm mạnh**
- Làm đủ cả 3 việc: chặn click ảo, đo khách thật, việc cần làm. Đối thủ chỉ làm 1 trong 3.
- Hiểu cách người Việt mua hàng: Zalo, bấm gọi, số ảo tổng đài, sale gọi lại, đơn chốt đẩy về Google Ads.
- Chặn được cả khi vượt 500 IP (đối tượng loại trừ), thu hồi chuyển đổi rác, có hồ sơ đòi hoàn tiền.
- Phần agency đầy đủ: nhiều khách, cổng khách, phí dịch vụ, công nợ, phân quyền, giao việc.
- Tự host được: dữ liệu khách không ra khỏi máy của agency. Điểm cộng với ngành y tế và tài chính.

**Điểm yếu**
- **Bắt đầu dùng khó nhất thị trường:** chủ agency phải tạo OAuth Client, bật 4 API, publish màn hình đồng ý, xin developer token Basic. Khách tự đăng ký chỉ có Google Ads Script: phải dán mã vào Google Ads, không đẩy được chuyển đổi offline, không thu hồi được chuyển đổi rác tự động. Đối thủ chỉ cần "Đăng nhập Google".
- **Chưa có bằng chứng công khai:** chưa có nghiên cứu điển hình, chưa có con số tiết kiệm trung bình, chưa có trang đánh giá.
- **Quá nhiều tính năng:** khó giải thích trong 1 câu. Kế hoạch UX đã giảm bớt, nhưng phần tiếp thị chưa đi theo.
- **Chưa có:** Microsoft Ads (ở VN ít người dùng), xem lại phiên như video, tự đẩy đối tượng loại trừ sang Meta qua API.
- **Giá:** không có gói miễn phí; gói agency giá cố định.

**Cơ hội**
- Google đẩy Message Ads x Zalo nên số chat Zalo từ quảng cáo tăng, và ai đo được Zalo thì có lợi thế.
- AI Max và Performance Max làm người chạy quảng cáo mất dần quyền chọn từ khoá. Phần "nhìn số thật, biết vì sao CPA tăng" càng có giá trị.
- Chặn IP ngày càng kém hiệu quả (4G, giới hạn 500 IP). Chặn theo đối tượng là hướng đúng, và MMS đã có.
- Agency VN cần công cụ để giữ khách: bán công cụ cho agency để họ tặng lại khách (mô hình white-label).

**Rủi ro**
- **Đối thủ chiến giá:** plugin 100.000 ₫, agency tặng miễn phí.
- **Google thay đổi API hoặc chính sách:** Script, giới hạn IP, đo lường. Mỗi lần đổi cần sửa nhanh, và nhóm test giả lập Google đã có sẵn.
- **Google tự lọc click không hợp lệ tốt hơn:** chặn click ảo đơn thuần mất giá trị. Phần "đếm khách thật" là chỗ dựa lâu dài.
- **Trùng tên "Ads Guard" với Soft Việt Ads Guard:** khách tìm trên Google sẽ nhầm (xem mục 7).

## 6. Định vị đề xuất

> **MMS Ads Guard: trợ lý Google Ads cho doanh nghiệp Việt.**
> Chặn click ảo, đếm đúng khách thật (form, gọi, Zalo, đơn chốt) và mỗi sáng báo việc cần làm. Bằng tiếng Việt.

Quyết định 12/2026: **làm chức năng vượt đối thủ trước, rồi mới tính đến gói và giá** (mục 9). **Có xin quyền Google Ads API mức Standard** (mục 8).

## 7. Kế hoạch chức năng

Mục tiêu: ở mỗi việc khách cần, MMS phải **bằng hoặc hơn đối thủ mạnh nhất về việc đó**:
- chống click ảo: hơn ClickCease;
- tối ưu và việc cần làm: hơn Opteo;
- đo khách thật: hiện chưa có ai làm.

Mỗi mục dưới đây đã đối chiếu với code hiện tại. Những gì app đã có thì không đưa vào lại: chặn IP datacenter/VPN, chấm lead rác (điền form quá nhanh, trùng SĐT), enhanced conversions cho lead, thử A/B trang đích, bản đồ click, danh sách khách rác để loại trừ.

### Giai đoạn F0: nền móng (làm ngay, song song với việc xin quyền Standard)

| # | Chức năng | Vượt ai, vì sao | Xong khi |
|---|---|---|---|
| F0.1 | **Rà RMF** (mục 8): đối chiếu từng chức năng bắt buộc của Google với trang Dựng chiến dịch và Quản lý chiến dịch, rồi làm nốt phần thiếu | Điều kiện để được duyệt Standard | Bảng RMF trong `docs/` có đủ cột: mục, trang trong app, trạng thái. **Đang làm:** bản đầu ở `docs/rmf-google-ads-api.md`, chờ danh sách chính thức (S1) |
| F0.2 | **Khách tự đăng ký cũng dùng Google Ads API**, dùng đăng nhập Google và token chung của MMS, chỉ thấy tài khoản của mình. Script vẫn giữ làm phương án dự phòng. | Ngang ClickCease/Opteo ("Đăng nhập Google" là xong). Đồng thời mở cho khách tự đăng ký các chức năng chỉ có ở chế độ API: đẩy chuyển đổi offline, thu hồi chuyển đổi rác, Ads nâng cao | Bật khi có Standard. Từ lúc đăng ký đến khi thấy số liệu ≤ 5 phút |
| F0.3 ✅ | **Thẻ "Tiền đã giữ lại"**, đặt ở Tổng quan, báo cáo tuần/tháng và cổng khách. Số này gồm: click ảo đã chặn × giá click trung bình, chuyển đổi rác đã thu hồi, và tiền đã đòi lại từ Google (nếu có) | ClickCease bán bằng con số này. MMS tính được sát hơn vì biết click nào thật sự ra khách | Thẻ có ở 3 nơi; mỗi số giải thích được cách tính |

### Giai đoạn F1: chống click ảo mạnh hơn ClickCease

| # | Chức năng | Vượt ai, vì sao | Xong khi |
|---|---|---|---|
| F1.1 ✅ | **Tự đẩy danh sách thiết bị/khách nghi ảo sang Meta và TikTok qua API** (đối tượng tuỳ chỉnh), thay cho việc người dùng tự tạo đối tượng từ sự kiện `AgFraud` | ClickCease làm tự động với Meta; MMS hiện phải làm tay. Làm xong thì MMS có cả TikTok | Nút "Tự loại trừ trên Meta / TikTok" ở trang Chống click ảo, đồng bộ mỗi giờ. Đã làm: Bảo vệ nâng cao → Chặn theo đối tượng → *Tự loại trừ qua API*. Meta: tự tạo đối tượng website từ sự kiện AgFraud (chọn Pixel) hoặc chọn đối tượng có sẵn. TikTok: chọn đối tượng đã tạo. Mỗi giờ thêm đối tượng vào phần Loại trừ của mọi nhóm quảng cáo (kể cả nhóm mới), giữ nguyên nhắm chọn cũ; lỗi hiện ở Việc cần làm. Hạn chế: TikTok chưa tự tạo được đối tượng (API không công bố giá trị lọc cho sự kiện tự đặt tên); tên trường đối chiếu SDK chính thức của Meta và TikTok, chưa thử trên tài khoản thật; mã Facebook cần thêm quyền ads_management |
| F1.2 ✅ | **Ngắt khẩn cấp:** click ảo hoặc chi tiêu tăng đột biến trong 1–2 giờ (đối thủ phá) thì tự tạm dừng chiến dịch, báo Telegram, tự bật lại khi hết | Một số công cụ quốc tế có ("pause hijacked campaigns"); plugin VN thì không. Hiện app chỉ cảnh báo chi tiêu gấp đôi trong ngày | Quy tắc mặc định (bật/tắt được), có test giả lập đợt tấn công |
| F1.3 ✅ | **Xem lại phiên đáng ngờ** dạng dòng thời gian: vào trang nào, cuộn, chạm, gõ, rời đi, kèm lý do bị chấm điểm. Không quay video màn hình. Đính kèm được vào hồ sơ đòi hoàn tiền | ClickCease chỉ có ở gói giữa. Dữ liệu `page_events` / `click_points` đã có, chỉ cần ghép theo từng phiên | Bấm 1 IP/phiên ở trang Chống click ảo là thấy dòng thời gian |
| F1.4 ✅ | **Phát hiện đối thủ click lặp:** cùng thiết bị hay dấu vân tay quay lại qua nhiều IP hoặc nhiều ngày, giờ giấc đều đặn, chỉ click từ khoá đắt. Gom thành "nhóm nghi cùng 1 người" | Plugin chỉ thấy IP rời rạc | Bảng "Nhóm nghi cùng người" kèm số tiền và cách chặn |
| F1.5 ✅ | **Theo dõi tiền Google hoàn lại** (click không hợp lệ được hoàn trên hoá đơn), đối chiếu với hồ sơ đã gửi | Hiện chưa ai cho thấy "đòi được bao nhiêu". Đã làm: tài khoản trả bằng hoá đơn hàng tháng thì đọc tự động từ InvoiceService (mỗi ngày 1 lần). Tài khoản trả bằng thẻ thì nhập tay, vì API không trả số này | Số hoàn lại hiện trong thẻ F0.3 |

### Giai đoạn F2: đo khách thật, phần chưa ai làm

| # | Chức năng | Vượt ai, vì sao | Xong khi |
|---|---|---|---|
| F2.1 ✅ | **Đo chat Zalo từ quảng cáo Google (Message Ads x Zalo)**: khớp lượt bấm quảng cáo với tin Zalo OA đầu tiên, rồi thành lead có nguồn là từ khoá hoặc chiến dịch, và đẩy về Google Ads | Tính năng chỉ có ở VN, Google đang đẩy mạnh; không công cụ nào đo được | Lead Zalo từ Message Ads hiện ở Khách liên hệ với nguồn đúng. Đã làm: nhận ra khách bằng mã click (webhook hoặc hồ sơ Zalo OA) hoặc mã chiến dịch trong tin nhắn mở đầu. Cần thử trên tài khoản thật để biết Zalo có gửi mã click không |
| F2.2 ✅ | **Giá trị chuyển đổi theo chất lượng khách:** lead tốt hoặc đơn chốt mang giá trị thật (doanh thu, biên lãi ở trang Kinh doanh), lead rác giá trị 0. Tự điều chỉnh chuyển đổi đã gửi khi trạng thái lead đổi | Giúp Google tối ưu theo khách ra tiền, không theo số form. Đối thủ chống click ảo không làm; công cụ tối ưu cũng không có dữ liệu sale VN | Bật ở Đo lường chuyển đổi; báo cáo giá trị trước/sau. Đã làm: tự điều chỉnh (RESTATEMENT) khi lead đổi trạng thái, đơn chốt theo doanh thu hoặc lãi gộp, bảng giá trị đã gửi → hiện tại kèm ROAS |
| F2.3 ✅ | **Kiểm tra đo lường hằng ngày:** mã theo dõi, thẻ Google, chuyển đổi gửi lỗi, tỉ lệ khớp enhanced conversions, consent. Hỏng gì thì vào Việc cần làm kèm cách sửa | Đo sai thì mọi tối ưu đều sai. Opteo chỉ kiểm phía Google Ads, không kiểm được website | Mỗi lỗi có 1 việc và 1 nút sửa (hoặc hướng dẫn). Đã làm: kiểm trang đích (t.js, thẻ Google, đồng ý cookie), tỉ lệ Google nhận chuyển đổi kèm lỗi, chất lượng dữ liệu 7 ngày. Tỉ lệ khớp Enhanced Conversions dùng số Google tự báo |
| F2.4 ✅ | **Đo cuộc gọi, thêm nhà cung cấp và ghi chất lượng cuộc gọi** (thời lượng, gọi lại, cuộc gọi nhỡ chưa gọi lại) | Google chưa chắc hỗ trợ số chuyển tiếp ở VN (cần xác minh). Đây là điểm khác biệt lớn | Có thêm ≥ 2 tổng đài phổ biến, kèm hướng dẫn. Đã làm: hướng dẫn cài cho Stringee, OMICall, tổng đài IP (Asterisk / FreePBX / Issabel / Yeastar / Grandstream) và nhà cung cấp khác. Đọc được cuộc gọi ra, bỏ qua sự kiện giữa cuộc gọi. Chất lượng: tỉ lệ nghe máy, thời lượng nói chuyện, gọi lại khách gọi nhỡ (tỉ lệ, thời gian chờ). Khách gọi nhỡ chưa gọi lại hiện ở Việc cần làm, có nút "Đã gọi lại". Tên trường Stringee / OMICall làm theo tài liệu công khai, chưa thử với tài khoản thật: xem mục "Dữ liệu tổng đài gửi gần nhất" khi gọi thử |

### Giai đoạn F3: tối ưu hơn Opteo, sẵn sàng cho AI Max

| # | Chức năng | Vượt ai, vì sao | Xong khi |
|---|---|---|---|
| F3.1 ✅ | **Mọi việc trong Việc cần làm sửa được bằng 1 nút** (xem trước → áp dụng → hoàn tác): thêm từ khoá phủ định, chuyển ngân sách, hạ hay tạm dừng từ khoá đắt mà không ra khách, sửa link lỗi, bật lại quảng cáo bị từ chối sau khi sửa | Thế mạnh của Opteo. MMS hơn ở chỗ quyết định dựa trên khách thật, không chỉ chuyển đổi của Google | ≥ 80% loại việc có nút áp dụng, mỗi thay đổi ghi lịch sử và hoàn tác được. Đã làm: xem trước (bỏ chọn từng dòng) → áp dụng → hoàn tác 30 ngày, lịch sử sửa nhanh. Có nút cho 8 loại việc: phủ định cụm từ lãng phí, chặn IP, duyệt đề xuất, chỉnh ngân sách theo kế hoạch, sửa chuyển đổi thổi phồng, tạm dừng từ khóa đắt không ra khách (việc mới), tạm dừng quảng cáo lỗi link, gửi lại chuyển đổi lỗi. Tỉ lệ: 8/11 loại việc sửa được trên Google Ads (73%), 8/23 trên tổng mọi loại việc. Phần còn lại là việc của người (gọi khách, sửa website, nhập hồ sơ) hoặc Google không cho sửa qua API (gửi duyệt lại quảng cáo bị từ chối). Chưa làm: nâng giới hạn giá thầu CPC tối đa, điểm chất lượng tụt |
| F3.2 ✅ | **Soi Performance Max và AI Max:** chi tiêu theo kênh (Search, YouTube, Display…), cụm từ tìm kiếm, nhóm tài sản và tài sản yếu, từ khoá thương hiệu bị ăn, gợi ý phủ định hoặc loại trừ thương hiệu | AI Max/PMax đang thay chiến dịch Tìm kiếm; người chạy quảng cáo mất quyền nhìn. Optmyzr có một phần, plugin VN không có | Tab PMax/AI Max ở Quản lý chiến dịch, có việc cần làm đi kèm. Đã làm: mục **Performance Max & AI Max** ở Quản lý chiến dịch (4 tab: Kênh, Cụm từ tìm kiếm, Nhóm tài sản, AI Max), lấy số liệu 30 ngày mỗi 6 giờ qua Google Ads API. 6 loại việc mới: cụm từ PMax lãng phí (⚡ phủ định), PMax ăn từ khoá thương hiệu (hướng dẫn bật loại trừ thương hiệu), tiền dồn vào Hiển thị / YouTube mà ít chuyển đổi, nhóm tài sản yếu hoặc thiếu tài sản, AI Max có CPA cao hơn từ khoá, cụm từ AI Max lãng phí (⚡ phủ định). Chưa kiểm trên tài khoản thật (tên trường lấy theo thư viện google-ads-api v26; trang tài liệu Google bị chặn mạng). Phiên bản API chưa trả chi phí theo cụm từ PMax thì đánh giá theo click. Loại trừ thương hiệu chưa bật tự động được (Google cần danh sách thương hiệu đã duyệt) |
| F3.3 ✅ | **Thử nghiệm quảng cáo** (RSA và tiêu đề): so tỉ lệ ra khách thật giữa các mẫu, báo mẫu thắng khi đủ chắc chắn. Nối với chức năng AI viết RSA đã có | Thế mạnh của Adalysis | Báo cáo thử nghiệm theo nhóm quảng cáo, mỗi kết quả có nút áp dụng. Đã làm: Tối ưu tự động → tab **Mẫu quảng cáo** → Thử nghiệm mẫu quảng cáo. Mỗi nhóm có ≥ 2 mẫu đang chạy là 1 thử nghiệm, so theo khách thật / 1.000 lượt hiển thị (≥ 10 lead thật; lead gán về mẫu qua mã click Google), không đủ thì chuyển đổi / 1.000 lượt hiển thị, rồi CTR. Báo mẫu thắng khi chắc chắn ≥ 95% và đủ lượt hiển thị, ước tính số ngày còn cần. Nút ⚡ tạm dừng mẫu thua (hoàn tác được), nút AI viết mẫu thách đấu (chọn sẵn nhóm, ghi chú cho AI mẫu đang chạy). Việc cần làm: nhóm có mẫu thắng, nhóm chỉ 1 mẫu. Hạn chế: mã click → mẫu chỉ có từ ngày cài bản này (ngày cũ không lấy lại); chưa có Google Ads Script; chưa thử trên tài khoản thật |
| F3.4 ✅ | **Kiểm tra chuyên sâu tài khoản mới** (audit) theo checklist chuyên gia, kèm điểm và việc cần làm, xuất PDF gửi khách tiềm năng | Agency dùng để chào khách. Audit đã có; mở rộng theo checklist RMF và PMax | PDF gắn logo agency. Đã làm: trang Audit có 2 nguồn, file CSV hoặc **khách hàng đã kết nối** (lấy số liệu đã đồng bộ và tự chấm một số mục cài đặt / PMax / thử nghiệm mẫu / chặn IP). Checklist chuyên gia 26 mục trong 7 nhóm (có PMax), mục không tự kiểm được thì chuyên viên chọn Đạt / Chưa đạt. Điểm = trung bình điểm số liệu và điểm checklist (khi đã kiểm ≥ 6 mục). Có điểm từng nhóm, kế hoạch Tuần 1 / Tuần 2 / Tháng đầu kèm tiền ước tính, trang in A4 có tên và liên hệ agency. Hạn chế: chưa có checklist RMF chính thức (chờ danh sách); PDF xuất bằng chức năng in của trình duyệt, chưa tạo PDF trên máy chủ; chưa thử trên tài khoản thật |

### Thứ tự và cách kiểm tra

- **F0 làm trước.** F0.2 phải chờ Google duyệt Standard; trong lúc chờ thì làm F0.1, F0.3 và F1.
- **Thứ tự tiếp theo: F1 → F2 → F3.** Lý do: chống click ảo là lý do khách tìm đến, đo khách thật là lý do khách ở lại, tối ưu là lý do khách nâng gói.
- **Mỗi chức năng phải có:**
  - test giả lập Google (như hiện nay);
  - việc tương ứng trong Việc cần làm;
  - test giao diện theo quy tắc của kế hoạch UX (1 nút chính, nhãn ô nhập, cỡ điện thoại).
- **Sau mỗi giai đoạn,** đối chiếu lại bảng so sánh ở mục 3 và đổi ✗/~ thành ✓ khi đã làm thật.

## 8. Xin quyền Google Ads API mức Standard

**Đã quyết: có xin.** Tình trạng (anh xác nhận 12/2026): **đã có Basic**, developer token ở MCC **MMS GROUP**, **đã xác minh thương hiệu**, đăng ký là **công cụ toàn phần**. Thứ tự F1 → F2 → F3: đồng ý.

Những điều đã biết:
- **Phải có Basic trước,** Standard là nâng cấp từ Basic.
- **Cần nộp:** mô tả thiết kế công cụ, đơn xin Standard, và trả lời các câu hỏi thêm của Google.
- **Mức Standard phải tuân thủ RMF** (Required Minimum Functionality). Công cụ "toàn phần" (khách dùng để quản lý hẳn tài khoản Google Ads) phải đủ chức năng ở cả 3 nhóm: Tạo, Quản lý, Báo cáo. Ví dụ các mục bắt buộc trong danh sách của Google:
  - tạo chiến dịch, đặt ngân sách;
  - tạo nhóm quảng cáo, thêm từ khoá và kiểu khớp;
  - từ khoá phủ định cấp chiến dịch;
  - chiến lược giá thầu Tối đa hoá chuyển đổi.
- **Công cụ chỉ báo cáo** thì nghĩa vụ hẹp hơn.
- **Google có thể kiểm tra sau khi duyệt,** sai thì bị phạt phí.
- **Thời gian duyệt** theo các blog khoảng 10 ngày làm việc trở lên, có thể lâu hơn khi xét RMF.
- **Chưa xác minh:** vài blog năm 2026 nói developer token đã chuyển sang gắn với Google Cloud project và phải xác minh thương hiệu từ 9/2026. Chưa có trang chính thức của Google xác nhận.

**Việc cần làm:**

| # | Việc | Ai |
|---|---|---|
| S1 | Mở trang chính thức của Google: [Access levels and RMF](https://developers.google.com/google-ads/api/docs/productionize/access-levels) và [Google Ads API policies](https://support.google.com/adspolicy/answer/6169371). Chép danh sách RMF hiện hành vào `docs/`. (Máy chạy Claude không mở được 2 trang này.) | Anh hoặc người được giao |
| S2 ✅ | Đã có Basic · token ở MCC MMS GROUP · đã xác minh thương hiệu | Anh |
| S3 ✅ | **Đã chọn toàn phần.** Chọn loại công cụ: **toàn phần** (vì có dựng chiến dịch, quy tắc tự động, chặn IP) hay chỉ khai một phần. Đề xuất: toàn phần, vì app đã có trang Dựng chiến dịch và Quản lý chiến dịch | Anh quyết, Claude soạn |
| S4 | Rà RMF (F0.1) và làm nốt phần thiếu. Bản đầu: `docs/rmf-google-ads-api.md` | Claude |
| S5 ✅ | Đã soạn: `docs/s5/design-document.md` (tiếng Anh, nộp Google) + 14 ảnh RMF + kịch bản demo `docs/s5/huong-dan-nop-don-va-demo.md`. Chụp lại ảnh: `node scripts/rmf-screens.mjs` | Claude soạn, anh nộp |
| S6 | Nộp đơn, trả lời câu hỏi của Google, sửa nếu bị từ chối | Anh |

## 9. Gói và giá (làm sau khi xong F0–F1)

Phần này **để sau** theo quyết định ở mục 6. Ghi lại để không quên:
- **Gói Cơ bản 490.000 ₫** đắt gấp 2,5–5 lần plugin VN. Khi chức năng đã vượt rõ (F1, F2), bán bằng giá trị chứ không hạ giá.
- **Các hướng cần cân nhắc:**
  - gói Miễn phí có giới hạn để khách tự tìm đến;
  - gói Agency tính theo số khách thay cho giá cố định;
  - trả năm giảm 2 tháng;
  - bán white-label cho agency.
- **Trước khi chốt giá:** kiểm lại giá đối thủ trên trang của chính họ, vì các nguồn hiện lệch nhau.
- **Việc không thuộc chức năng nhưng vẫn cần làm:**
  - 3 câu chuyện khách hàng thật (cần số liệu từ F0.3);
  - quyết định tên thương hiệu, vì trùng "Ads Guard" với Soft Việt.

## 10. Chỉ số theo dõi chức năng

| Chỉ số | Đo ở đâu | Mục tiêu |
|---|---|---|
| Thời gian từ đăng ký đến khi thấy số liệu Ads | Sự kiện nội bộ | ≤ 5 phút (sau F0.2) |
| Tỉ lệ khách bật chặn tự động | Cài đặt từng khách | Đo số gốc, rồi đặt mục tiêu |
| Tỉ lệ việc cần làm có nút áp dụng | Danh sách loại việc | ≥ 80% (F3.1) |
| Tỉ lệ lead có nguồn đúng (từ khoá hoặc chiến dịch) | Khách liên hệ | Đo số gốc; tăng sau F2.1 |
| "Tiền đã giữ lại" trung bình mỗi khách | Thẻ F0.3 | Dùng làm con số tiếp thị |
| Số ô ✗/~ của MMS trong bảng so sánh mục 3 | Tài liệu này | Giảm sau mỗi giai đoạn |

## 11. Việc cần anh quyết hoặc làm

1. ✅ Đã có Basic, MCC MMS GROUP, đã xác minh thương hiệu.
2. ✅ Công cụ toàn phần.
3. ✅ Thứ tự F1 → F2 → F3.
4. **Còn lại (S1):** mở 2 trang chính sách của Google, chép danh sách RMF hiện hành vào cuối `docs/rmf-google-ads-api.md`.

## Nguồn

- Soft Việt Ads Guard: [softviet.vn/san-pham/phan-mem-chan-click-ao-google-ads](https://softviet.vn/san-pham/phan-mem-chan-click-ao-google-ads), [softviet.vn/soft-viet-ads-guard.html](https://softviet.vn/soft-viet-ads-guard.html)
- GAds Toolkit: [github.com/phudigital/gads-toolkit](https://github.com/phudigital/gads-toolkit)
- NS Ads Xperts: [ads.netsolutions.vn](https://ads.netsolutions.vn/), [netsolutions.vn/ns-ads-xperts-chong-click-ao](https://www.netsolutions.vn/ns-ads-xperts-chong-click-ao/)
- ITGreen: [itgreen.com.vn/dich-vu/chong-click-ao-click-tac-google](https://itgreen.com.vn/dich-vu/chong-click-ao-click-tac-google)
- chongclickads.com: [chongclickads.com](https://chongclickads.com/)
- So sánh công cụ quốc tế: [aboutmartech.com: ClickCease vs CHEQ vs Lunio](https://aboutmartech.com/blog/clickcease-vs-cheq-vs-lunio/), [conversiongems.com: ClickCease](https://www.conversiongems.com/tools/clickcease), [clickpatrol.com: Lunio](https://clickpatrol.com/lunio-review-2026-pricing-features-and-the-7-best-alternatives/), [botblocker.pro](https://botblocker.pro/compare/best-click-fraud-software), [adsafee.com](https://adsafee.com/blog/en/best-click-fraud-protection-software-2026/), [guideflow.com](https://www.guideflow.com/blog/best-click-fraud-software)
- ClickCease, cách hoạt động: [clickcease.com/howitworks.html](https://www.clickcease.com/howitworks.html), [Capterra: CHEQ Essentials](https://www.capterra.com/p/156209/CHEQ-Essentials/)
- Optmyzr, Opteo, Adalysis: [G2: Adalysis vs Optmyzr](https://www.g2.com/compare/adalysis-vs-optmyzr), [Capterra: Opteo vs Optmyzr](https://www.capterra.com/compare/153001-156308/Opteo-vs-Optmyzr), [rework.com: Optmyzr alternatives](https://resources.rework.com/tools/advertising/best-optmyzr-alternatives)
- RMF và quyền Standard: [Google Ads API policies](https://support.google.com/adspolicy/answer/6169371?hl=en-AU), [RMF (bản lưu)](https://developers.google.cn/google-ads/api/docs/rmf?hl=sv-FI), [soku.ai: Basic vs Standard](https://soku.ai/blog/google-ads-api-basic-vs-standard-access), [roition.com: thời gian duyệt](https://roition.com/en/blog/google-ads-api-access-how-long), [gomarble.ai](https://www.gomarble.ai/ai-tools/mcp/google-ads-api/)
- Message Ads x Zalo: [brandsvietnam.com](https://www.brandsvietnam.com/congdong/topic/google-ads-x-zalo-oa-xu-huong-hoi-thoai-va-chia-khoa-chuyen-doi-moi-cho-marketer); PangoCDP: [brandsvietnam.com](https://www.brandsvietnam.com/congdong/topic/pangocdp-ra-mat-google-analytics-cho-kenh-zalo)
- Đo cuộc gọi của Google: [support.google.com/google-ads/answer/6100664](https://support.google.com/google-ads/answer/6100664?hl=en)
- AI Max / Performance Max 2026: [Google: PMax updates 2026](https://business.google.com/us/accelerate/resources/articles/new-performance-max-steering-and-reporting-updates-coming-in-2026), [seroundtable.com](https://www.seroundtable.com/google-ads-ai-max-more-40087.html)
