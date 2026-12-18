# Ads Guard — Theo dõi Google Ads · GA4 · Search Console · Chuyển đổi · Chống click ảo

![Dashboard (dữ liệu mẫu)](docs/dashboard-demo.png)

Hệ thống tự host, **không cần thư viện ngoài** (Node.js ≥ 22.13, dùng SQLite tích hợp sẵn).

| Thành phần | Chức năng |
|---|---|
| `public/t.js` | Script gắn vào website: bắt GCLID/UTM, hành vi (thời gian, cuộn, chạm, chuột), dấu vân tay thiết bị, chuyển đổi tự động (form có SĐT/email, bấm gọi, Zalo, Messenger) |
| `src/fraud.js` | Chấm điểm click ảo theo session và theo IP (0–100) kèm lý do |
| `src/sync.js` | Mỗi giờ kéo dữ liệu Google Ads, GA4, Search Console; đẩy chuyển đổi có GCLID về Google Ads |
| Dashboard `/` | KPI, cảnh báo bất thường campaign, biểu đồ, **duyệt chặn IP** (1 bấm → đẩy vào loại trừ IP của Google Ads) |
| Khách hàng `/clients` | Quản lý nhiều khách (mỗi khách dashboard riêng), báo cáo tuần/tháng gắn logo qua email hoặc link |

## 1. Cài đặt (không cần biết code)

Sau khi deploy (xem mục 5), mở địa chỉ của hệ thống:

1. **Lần đầu** trang yêu cầu tạo tài khoản quản trị. Nếu đã đặt biến `ADMIN_PASSWORD` thì đăng nhập bằng `admin` + mật khẩu đó.
2. Vào **⚙️ Cài đặt** và làm theo 7 bước trên màn hình:
   - **Đăng nhập Google**: trang hướng dẫn tạo OAuth Client (Web application) và hiện sẵn *Redirect URI* để sao chép. Dán Client ID/secret → bấm **Đăng nhập bằng Google**.
   - **Gắn mã theo dõi**: sao chép đoạn `<script>` vào Google Tag Manager → bấm **Kiểm tra**.
   - **GA4 / Search Console / Google Ads**: hệ thống tự liệt kê thuộc tính, website, tài khoản quảng cáo (kể cả tài khoản dưới MCC) để chọn.
   - **Chuyển đổi offline**: chọn hoặc bấm **Tạo tự động** hành động chuyển đổi để đẩy chuyển đổi website về Google Ads.
   - **Chống click ảo**: kéo ngưỡng điểm, thêm IP văn phòng bằng 1 nút.
3. Lỗi từ Google (API chưa bật, developer token mới ở mức Test, thiếu quyền, hết phiên đăng nhập) hiện bằng tiếng Việt kèm nút mở đúng trang để sửa.

Mọi cài đặt lưu trong cơ sở dữ liệu (thư mục `data/`); biến môi trường trong `.env.example` chỉ là giá trị mặc định, không bắt buộc.

Chạy trên máy (dành cho dev):
```bash
npm start          # http://localhost:8080
npm test           # toàn bộ test (giả lập Google) — xem mục 4a. Chạy kiểm thử
DB_PATH=./data/demo.db npm run seed-demo   # dữ liệu mẫu
```

## 2. Gắn vào website

Dán trước `</body>` ở mọi trang (hoặc thẻ Custom HTML trong Google Tag Manager, trigger All Pages) — trang Cài đặt hiện sẵn đoạn mã đúng địa chỉ:

```html
<script src="https://dia-chi-he-thong/t.js" async></script>
```

Chuyển đổi tự bắt: gửi form có ô SĐT/email (`form_submit`), bấm `tel:` (`call_click`), Zalo, Messenger.
Ghi chuyển đổi riêng (ví dụ trang cảm ơn đặt hàng):

```html
<script>adsGuard('conversion', 'dat_hang', { value: 1500000 });</script>
```
(Nếu gọi trước khi t.js tải xong, thêm `window.adsGuard=window.adsGuard||function(){(adsGuard.q=adsGuard.q||[]).push(arguments)};` phía trước.)

Bỏ qua 1 form: thêm thuộc tính `data-ag-ignore`. Đặt tên chuyển đổi cho form: `data-ag-name="dang_ky_tu_van"`.
Tắt tự bắt: `<script src=".../t.js" data-auto="0" async>`.

## 3. Lưu ý về Google

- OAuth Client phải là loại **Web application**, Redirect URI = `https://<địa-chỉ-hệ-thống>/oauth/callback` (trang Cài đặt hiện sẵn).
- Màn hình đồng ý OAuth loại *External* phải **Publish app**, nếu không Google tự thu hồi đăng nhập sau 7 ngày.
- Bật 4 API: Google Ads API, Google Analytics Data API, Google Analytics Admin API, Google Search Console API.
- Developer token Google Ads mức *Test* chỉ dùng với tài khoản test; xin *Basic access* trong Trung tâm API (MCC).
- **Hạn mức Google Ads API:** mọi lệnh tới Google Ads đi qua 1 sổ cái dùng chung (`ads-quota.db` cạnh `DB_PATH`, cùng volume).
  Phải đặt `GOOGLE_ADS_DAILY_LIMIT` = hạn mức đã xác minh trong Trung tâm API (Explorer 2880, Basic 15000 operation / 24 giờ trượt, tính chung cho cả **dự án Google Cloud** của OAuth client) thì app mới gọi Google Ads thật;
  app dùng tới 95% (`GOOGLE_ADS_QUOTA_UTILIZATION`), mọi việc dùng chung hạn mức; khi gần hết thì báo cáo nặng dừng trước, giữ chỗ cho P0 đẩy chuyển đổi / chặn IP (`ADS_QUOTA_MODE=strict` = chia cứng như bản cũ). Theo dõi ở trang `/ads-quota`. Chỉ chạy 1 máy (SQLite).
  Thiết kế + runbook kích hoạt / sao lưu / rollback: [docs/ads-quota-governor.md](docs/ads-quota-governor.md).
- **Chưa có developer token?** Dùng *Google Ads Script* (Cài đặt → mục 5 → Cách 1): dán mã do hệ thống sinh vào Google Ads → Tập lệnh, chạy hàng giờ.
  Script gửi số liệu chiến dịch về dashboard và tự chặn các IP đã duyệt. (Không đẩy được chuyển đổi offline — cần API.)
- Chạy sau proxy (Railway, Nginx…) cần `TRUST_PROXY=true` để Redirect URI là `https://`. Có thể ép bằng biến `PUBLIC_URL`.
- `TRUST_PROXY=true` cũng dùng để lấy **IP thật của khách**: lấy IP do proxy của mình thêm vào **cuối** `X-Forwarded-For`
  (phần đầu trình duyệt có thể tự ghi giả để né giới hạn hoặc "đổ tội" click ảo cho IP người khác). `CF-Connecting-IP` chỉ được tin
  khi yêu cầu đến từ dải IP Cloudflare. Có nhiều hơn 1 proxy của mình xếp chồng → đặt `TRUST_PROXY_HOPS` = số proxy.

## 3a0. Giao diện & menu

Mọi trang làm việc dùng chung một bộ giao diện (`public/ui.css`) và một menu (`public/nav.js`):

- **Máy tính:** menu cố định bên trái, mỗi nhóm 1 mục: **Tổng quan · Khách liên hệ** (Khách liên hệ, Zalo sale) **· Báo cáo** (Chỉ số chính, Số liệu chi tiết, Danh sách chuyển đổi, Lợi nhuận & mục tiêu) **· Tối ưu** (Việc tuần này, Cơ hội tăng trưởng, Tối ưu tự động, Ads nâng cao) **· Chuyển đổi website · Chiến dịch** (Quản lý, Dựng chiến dịch mới) **· Chống click ảo · Kết nối & cài đặt** (Kết nối, Đo lường chuyển đổi, Cài đặt, Tích hợp nâng cao). Agency có thêm **Tất cả khách hàng · Việc cần làm · Điều hành** (Bảng điều hành, Kiểm tra kết nối, Phí dịch vụ, Bán phần mềm, Mọi dự án).
- **Điện thoại:** thanh 5 nút dưới đáy màn hình (Tổng quan, Khách liên hệ, Báo cáo, Tối ưu, Thêm). Trong mỗi nhóm có hàng nút nhỏ ở đầu trang để chuyển qua lại giữa các trang cùng nhóm.
- **Cho người mới:** dưới tiêu đề mỗi trang có dòng **"Trang này để: …"** nói trang dùng làm gì (bấm × để ẩn, nhớ theo từng trang). Người mới nên bắt đầu ở **Kết nối** rồi **Tối ưu → Việc tuần này**.
- **Không trùng tên:** các tab cùng chủ đề ở nhiều trang có tên riêng và dòng **"Cùng chủ đề: …"** dẫn sang trang kia — ví dụ ngân sách (*Giữ ngân sách tháng* ở Tối ưu tự động · *Dồn tiền vào đâu* ở Lợi nhuận & mục tiêu · *Tính ngân sách* khi dựng chiến dịch), trang đích (*Số liệu theo trang đích* · *Khách có đọc trang?* · *AI chấm trang đích*), phễu. Tên cũ vẫn tìm được bằng **Ctrl K**.
- **Kết nối — trình hướng dẫn từng bước** (`/start`): Đăng nhập Google → Gắn mã theo dõi → Google Ads → GA4 & Search Console (không bắt buộc) → Telegram → Chạy thử. Bước xong tự thu gọn và có dấu ✓, nút "Xong bước này, sang bước tiếp" kiểm tra lại rồi mở bước kế. Khi còn bước chưa xong, mọi trang của khách hiện dải **"Còn N bước để có số liệu thật — Tiếp tục kết nối →"**. Trang **Cài đặt** chỉ còn tuỳ chỉnh (chống click ảo, giám sát, dữ liệu cá nhân, sao lưu); cài **Zalo OA** (tin ZNS) nằm ở **Zalo sale → Zalo OA**; đường dẫn cũ `/settings#sec-ads`, `#sec-telegram`… tự chuyển sang Kết nối. API: `GET /api/start` (các bước, đã xong / tổng).
- **Tổng quan — 6 khối**: dòng trạng thái dữ liệu (đồng bộ lúc…, nguồn lỗi, vấn đề mã theo dõi → Đo lường) · 4 số chính · 5 việc đầu · Chiến dịch · **Tiền đang mất** (tab Từ khóa lãng phí / IP nghi click ảo / IP đang chặn) · **Xem thêm số liệu** (thu gọn: biểu đồ, click theo giờ & thiết bị, website & mã theo dõi, GA4, Search Console, chuyển đổi gần đây, đồng bộ). Liên kết `/#flagsCard`, `/#wasteCard`, `/#healthCard`… tự mở đúng tab / phần.
- **Ngày bắt đầu ghi nhận khách** (`src/tracking.js`): ngày đầu tiên có lượt vào trang / chuyển đổi / lead. Google Ads kéo về được cả những ngày trước đó, nhưng khi ấy chưa đo được khách → **chi phí / khách, chi phí / liên hệ, ROAS** chỉ tính chi phí từ ngày này (Tổng quan, Khách liên hệ, Danh sách chuyển đổi, Chiến dịch, MCP `overview` có `tracking_since`, `cost_before_tracking`); kỳ so sánh có ngày trước khi ghi nhận thì không so số khách, chỉ so số Google Ads. Màn hình ghi rõ "Ghi nhận khách từ dd/mm".
- **Việc cần làm — một danh sách** (`/coach`, Tối ưu → Việc cần làm): gom cảnh báo, việc được giao, kiểm tra định kỳ trong tuần, cơ hội tăng trưởng, gợi ý từ số liệu Google Ads và chỗ nên sửa trên website. Mỗi việc có mức (Gấp / Nên làm / Cơ hội), nguồn, ước tính tiền hoặc số khách; nút **Làm ngay · Giao việc · Hoãn 7 ngày · Bỏ qua**; lọc Gấp / Của tôi / Tiền nhiều nhất. Phía trên là **điểm sức khỏe tài khoản 0–100** (bấm từng phần để xem việc của phần đó). Tổng quan chỉ hiện 5 việc đầu. API: `GET /api/actions`, `POST /api/actions/hide {id, days: 7|30|0}`.
- **⚡ Sửa bằng 1 nút** (F3.1): việc có thể sửa ngay hiện nút ⚡. Bấm vào → **xem trước** đúng từng thay đổi (bỏ chọn dòng nào không muốn) → **Áp dụng** → mục **Lịch sử sửa nhanh** ghi ai sửa, lúc nào, đổi gì, kết quả, có nút **Hoàn tác** (trong 30 ngày). Các loại việc có nút:
  - Cụm từ tìm kiếm lãng phí → thêm phủ định chính xác (hoàn tác: gỡ khỏi Google Ads; chạy bằng Script thì chỉ huỷ được khi Script chưa chạy).
  - IP nghi click ảo → chặn (hoàn tác: bỏ chặn).
  - Đề xuất tối ưu chờ duyệt → duyệt (hoàn tác: bật lại / tạm dừng lại chiến dịch, trả ngân sách cũ; thay đổi lớn vẫn cần 2 người duyệt).
  - Ngân sách tháng lệch kế hoạch → chỉnh ngân sách ngày từng chiến dịch (vượt: giảm đều; chậm: chỉ tăng chiến dịch đang ra chuyển đổi, tối đa +30%).
  - Google đếm chuyển đổi gấp nhiều lần khách thật → đổi hành động phụ / đếm Một lần (cần API).
  - **Mới:** từ khóa tốn tiền 30 ngày mà không có chuyển đổi Google lẫn khách thật trên website → tạm dừng (cần API).
  - Link quảng cáo lỗi → tạm dừng các quảng cáo trỏ vào link đó, sửa trang xong thì Hoàn tác để bật lại (cần API).
  - Thử nghiệm mẫu quảng cáo đã có mẫu thắng → tạm dừng mẫu thua (hoàn tác: bật lại; cần API).
  - Chuyển đổi đẩy về Google Ads bị lỗi → gửi lại ở lần đồng bộ tới.
  - Cụm từ Performance Max / AI Max lãng phí → thêm phủ định chính xác ở đúng chiến dịch (hoàn tác như trên).
  Thay đổi trên Google Ads còn ghi ở nhật ký thay đổi (ai, vì sao). API: `GET /api/fix/preview?key=`, `POST /api/fix/apply {key, ids?}`, `POST /api/fix/undo {id}`, `GET /api/fix/history`.
- **Thử nghiệm mẫu quảng cáo** (F3.3, Tối ưu tự động → tab Mẫu quảng cáo, cần Google Ads API): nhóm quảng cáo có từ 2 mẫu đang chạy được so như 1 thử nghiệm, số liệu 60 ngày, tự lấy mỗi 6 giờ.
  - So theo **khách thật / 1.000 lượt hiển thị** (lead hợp lệ gán về đúng mẫu qua mã click Google); chưa đủ 10 lead thì so chuyển đổi Google, chưa đủ chuyển đổi thì so tỉ lệ click.
  - Báo **mẫu thắng** khi chắc chắn từ 95% và đủ lượt hiển thị; chưa đủ thì ước tính còn bao nhiêu ngày.
  - **⚡ Tạm dừng mẫu thua** (hoàn tác được) và **🤖 AI viết mẫu thách đấu** (chọn sẵn nhóm, đưa mẫu đang chạy cho AI viết khác đi).
  - Việc cần làm: nhóm đã có mẫu thắng; nhóm chỉ có 1 mẫu mà tốn ≥ 300.000 ₫.
- **Soi Performance Max & AI Max** (F3.2, Quản lý chiến dịch → mục cuối trang, cần Google Ads API): số liệu 30 ngày, tự lấy mỗi 6 giờ (nút "Lấy số liệu mới" để lấy ngay).
  - **Kênh:** tiền PMax vào Tìm kiếm, Hiển thị, YouTube, Gmail, Discover, Maps… bao nhiêu và ra bao nhiêu chuyển đổi.
  - **Cụm từ tìm kiếm:** cụm PMax không ra chuyển đổi (⚡ phủ định), PMax có đang chạy lượt tìm tên thương hiệu không (nhập tên thương hiệu ở KPI → Mục tiêu).
  - **Nhóm tài sản:** độ mạnh quảng cáo, thiếu tiêu đề / mô tả / ảnh / logo / video, tài sản bị từ chối, tốn tiền mà 0 chuyển đổi.
  - **AI Max:** CPA của từ khóa của bạn so với phần AI Max tự mở rộng; cụm AI Max lãng phí (⚡ phủ định).
  - Mỗi vấn đề thành 1 việc trong Việc cần làm.
- **Chế độ Cơ bản / Chuyên gia** (nút ở cuối menu trái, nhớ theo trình duyệt): Cơ bản ẩn các trang chuyên sâu (Ads nâng cao, Số liệu chi tiết, Tích hợp nâng cao, MCC, Bán phần mềm, Mọi dự án). Mặc định Cơ bản cho tài khoản chỉ xem và khách thuê phần mềm.
- **Đo lường chuyển đổi — 1 trang duy nhất** (`/measure`, trong Kết nối & cài đặt), gộp 3 chỗ cũ: *Dựng chiến dịch → 2. Đo lường*, *Ads nâng cao → Chẩn đoán chuyển đổi*, *Cơ hội → Đối chiếu số chuyển đổi*. Có 3 tab theo thứ tự làm: **① Cài đặt & chạy thử** (danh sách kiểm tra + nút sửa, chạy thử go-live, kiểm tra kỹ thuật website) · **② Số có khớp không** (Google Ads ↔ GA4 ↔ website ↔ khách thật, Google có nhận đủ không, sửa chuyển đổi chính/phụ bằng 1 nút, gắn từ khóa vào link) · **③ Chất lượng dữ liệu** (30 ngày). Bước 2 của Dựng chiến dịch chỉ còn tóm tắt + nút mở trang này; đường dẫn cũ (`/setup#tracking`, `/adsplus#diag`, `/growth#do-luong`) tự chuyển sang.
- **Chọn khách hàng** ở đầu menu: đổi khách mà vẫn ở nguyên trang đang xem.
- Nhân viên chỉ thấy những mục mình có quyền vào.
- Số tiền quá dài trong ô số liệu tự thu nhỏ chữ. Nếu vẫn không vừa thì viết gọn (vd. `51,5 tr ₫`); bấm vào để xem số đầy đủ.
- Các đường dẫn cũ vẫn dùng được như trước.
- **Tìm nhanh:** bấm `Ctrl + K` (hoặc phím `/`, hoặc kính lúp trên điện thoại), gõ không dấu cũng được (vd. `phu dinh`, `click ao`, `ngan sach`). Kết quả gồm trang, tab trong trang, và tên khách hàng để chuyển nhanh.
- **Trên điện thoại**, bảng nhiều cột tự đổi thành dạng thẻ dễ đọc.

**Trang Tổng quan:**
- **Việc cần làm hôm nay** ở trên cùng, việc gấp đứng đầu, mỗi việc có nút bấm làm luôn. Danh sách gom từ:
  - cảnh báo Google Ads (CPA tăng, chuyển đổi giảm, ngừng tiêu tiền…)
  - website không vào được, tracking lỗi
  - quảng cáo bị từ chối, link quảng cáo lỗi
  - khách chưa được gọi (chờ quá 2 giờ thì đánh dấu gấp)
  - đề xuất tối ưu chờ duyệt
  - ngân sách tháng lệch kế hoạch
  - IP nghi click ảo chờ duyệt
  - cụm từ tìm kiếm lãng phí
  - Điểm chất lượng tụt
  - lỗi lấy dữ liệu
  - cài đặt chưa xong

  Mỗi người chỉ thấy việc mình có quyền làm, vd. sale chỉ thấy "khách chưa được gọi".
- **4 số chính:** Chi phí, Khách hợp lệ, Chi phí / khách, Doanh thu. Mỗi số có đường xu hướng theo ngày; các số còn lại nằm trong "Xem thêm chỉ số".
- Phần chi tiết gom thành 3 nhóm bấm để mở: **Google Ads**, **Chống click ảo**, **Website & tracking**. Hệ thống nhớ nhóm nào đang mở.

## 3a1. Danh sách chuyển đổi (menu Khách hàng → Danh sách chuyển đổi)

Xem **từng chuyển đổi** trên website (gửi form, bấm gọi, bấm Zalo, mua hàng…), kể cả chuyển đổi không có lead đi kèm.

- **Ô tổng hợp bấm được để lọc**: tổng chuyển đổi và giá trị, đáng ngờ (click ảo), lỗi đẩy về Google Ads, cùng IP nhiều lần, từ Google Ads, đã đẩy / chờ đẩy, hợp lệ, có lead.
- **Bộ lọc**: loại, nguồn (Google Ads / Google tự nhiên / mạng xã hội / trực tiếp / khác), chiến dịch, trạng thái đẩy về Google Ads, chất lượng, lead (có / không / theo trạng thái), thiết bị; ô tìm kiếm (trang, IP, chiến dịch, từ khóa, mã lead `#12`) gõ không dấu vẫn được; sắp xếp mới / cũ / giá trị.
- **Trạng thái đẩy về Google Ads**: Đã đẩy · Chờ đẩy · Lỗi đẩy (kèm lý do của Google) · Không đẩy (đáng ngờ, lead trùng… kèm lý do) · Không có mã click Google · Đã rút.
- **Bấm một dòng** để xem chi tiết: chiến dịch / nhóm / từ khóa, trang vào đầu, nguồn, hành trình các trang đã xem, điểm và dấu hiệu click ảo, số chuyển đổi cùng IP trong 30 ngày, lead đi kèm (chỉ mã, trạng thái, chất lượng — không hiện tên / SĐT).
- **Tải Excel** theo đúng bộ lọc đang chọn (cần quyền tải danh sách khách vì có IP). Bộ lọc nằm trên đường link (`/conversions?upload=error`) nên gửi link là người nhận thấy đúng danh sách.
- Mục **Việc cần làm hôm nay** tự báo khi có chuyển đổi không đẩy được về Google Ads trong 7 ngày; bảng "Chuyển đổi gần đây" ở Tổng quan có link "Xem tất cả".
- Quyền xem: như trang Tổng quan (`dashboard.view`); tài khoản Sale không thấy trang này.
- **Kiểm tra trùng** (ô "Trùng lặp", bộ lọc Chất lượng → Trùng lặp / Trùng đã lỡ đẩy về Ads):
  - *Cùng phiên*: cùng loại chuyển đổi bắn lại trong cùng lượt truy cập, cách nhau dưới 30 phút (thẻ đo bị lặp).
  - *Cùng IP*: cùng loại, khác lượt truy cập, dưới 24 giờ.
  - *Lead trùng SĐT* với lead cũ.
  - Chi tiết ghi bản gốc (#mã, cách bao lâu) và các bản lặp sau nó; cảnh báo đỏ nếu bản trùng đã lỡ đẩy về Google Ads.
- **Tự bỏ chuyển đổi trùng khi đẩy về Google Ads** (mặc định bật, tắt ở thẻ "Tự động" cuối trang): bản trùng cùng phiên chưa đẩy được đánh dấu "Không đẩy — Trùng: …" (chạy ngay khi có chuyển đổi mới và mỗi 10 phút). Bật lại thì xử lý luôn các bản trùng đang chờ.
- **Chọn cột** (☰ Chọn cột): thêm / bớt Giá trị, Chiến dịch, Nhóm QC, Từ khóa, Kiểu khớp, Trang vào đầu, IP, Điểm click ảo, Mã lead (bấm để mở lead), Trạng thái / Chất lượng lead, Mã chuyển đổi…; lưu trên máy đang dùng. **Tải Excel** xuất đúng các cột đang hiện.
- **Báo cáo hằng tuần qua Telegram** (thứ Hai 9 giờ, tắt được, có nút "Gửi thử"): tổng chuyển đổi tuần trước, số đáng ngờ và chiến dịch bị nhiều nhất, số trùng + số đã lỡ đẩy về Ads, IP lặp lại, lỗi đẩy về Google Ads, link mở danh sách. Cần kết nối Telegram ở Cài đặt.

## 3a. Chọn khoảng thời gian

Nút **📅** trên Dashboard, trang Lead và trang Chuyển đổi chọn khoảng thời gian giống Google Ads:
- **Các mốc có sẵn**: Hôm nay, Hôm qua, 7 / 14 / 30 / 90 ngày qua, Tuần này, Tuần trước (T2–CN), Tháng này, Tháng trước,
  Quý này, Quý trước, Năm nay, Năm trước, Toàn bộ (tối đa 3 năm).
- **Tùy chỉnh**: chọn ngày bắt đầu và ngày kết thúc.
- **So sánh** (Dashboard): với kỳ trước cùng số ngày hoặc cùng kỳ năm trước. Mỗi ô số liệu hiện % tăng/giảm: xanh là tốt hơn, đỏ là kém hơn.

Bảng xếp hạng sale, nhật ký chăm sóc và danh sách cuộc gọi cũng lọc theo khoảng đã chọn. Riêng danh sách "Lead đang chờ gọi" luôn hiện lead đang chờ lúc này.
**Từ khóa lãng phí** theo khoảng ngày cần **Google Ads Script bản 6 trở lên** (hoặc Google Ads API): lần chạy đầu mỗi ngày Script gửi cụm từ tìm kiếm
chia theo ngày của 30 ngày gần nhất, các lần sau gửi 3 ngày gần nhất. Hệ thống tự lưu dần lịch sử (tối đa ~2 năm), nên
xem được khoảng dài hơn 30 ngày kể từ lúc dán Script bản 6. Script cũ vẫn chạy, nhưng bảng này chỉ hiện tổng 30 ngày gần nhất.
"7 ngày qua" không tính hôm nay, giống Google Ads. Mọi ngày tính theo giờ Việt Nam. Khoảng đã chọn được nhớ và dùng chung giữa các trang.

## 3b. Tính năng nâng cao

- **Telegram** (Cài đặt → mục 7): báo cáo mỗi sáng (chi phí, CPA, chuyển đổi, click ảo, từ khóa lãng phí, cảnh báo),
  cảnh báo ngay khi có IP/dải IP nghi ảo hoặc chiến dịch bất thường, **bấm nút Chặn ngay trong Telegram**.
  Nút **🔍 Kiểm tra kết nối** dò từng bước: token bot, nhóm nhận tin, bot còn trong nhóm / có quyền gửi, nút bấm (webhook)
  có trỏ đúng tên miền hiện tại không; nếu lệch thì bấm **Nối lại nút bấm**. Khi Telegram nâng nhóm thành siêu nhóm (đổi mã nhóm),
  Ads Guard tự chuyển sang mã mới và gửi lại tin.
- **Chặn cả dải IP /24** khi ≥3 IP nghi ảo cùng dải trong 7 ngày (đối thủ dùng 4G xoay IP); không đề xuất nếu dải có khách chuyển đổi thật hoặc chứa IP văn phòng.
- **Nhận diện thiết bị quay lại**: thiết bị (dấu vân tay) từng bị chặn mà click lại bằng IP mới → +40 điểm.
- **Tự động chặn** khi điểm ≥ 80/90/100 (mặc định tắt).
- **Biểu đồ click ảo theo khung giờ và thiết bị** trên dashboard.
- **Từ khóa lãng phí**: phân tích cụm từ khách gõ 30 ngày — cụm từ tốn ≥1,5×CPA không ra chuyển đổi, cụm chứa từ "rác"
  (miễn phí, tuyển dụng, là gì…), cụm 2–3 từ lặp lại chưa từng ra đơn → bấm **Phủ định** để thêm vào Google Ads.
- **Đẩy chuyển đổi về Google Ads không cần token**: bật trong Cài đặt → mục 5 → Cách 1; Google Ads Script tải lên theo GCLID mỗi giờ.

- **Quản lý lead** (`/leads`): form khách gửi trên web (tên, SĐT, email, nội dung) tự thành lead, biết đến từ chiến dịch /
  **từ khóa** nào (qua GCLID). Sale chuyển trạng thái Mới → Đã liên hệ → Chốt đơn (nhập giá trị) / Không mua / Rác; thêm lead
  gọi điện/Zalo bằng tay; tải Excel. Báo **lead mới vào Telegram** kèm SĐT, nút "Đã liên hệ" / "Rác".
  Khách **bấm gọi / bấm Zalo** trên website cũng báo Telegram ngay (sau ~30 giây): nguồn (chiến dịch, từ khóa), trang, thiết bị,
  Zalo của sale nào; nút **Thành khách / Không phải khách / Rác** xử lý luôn trong Telegram. Mặc định bỏ click ảo và bấm gọi bị lọc
  (máy tính, không mở trình gọi, huỷ gọi); chọn "chỉ Google Ads", "tất cả" hoặc tắt ở Cài đặt → Telegram.
- **Gửi đơn chốt kèm doanh thu về Google Ads** (Script v3 hoặc API) → Google tối ưu theo khách mua thật.
- **Chống lead ảo**: SĐT sai định dạng / dãy số giả, email tạm, tên vô nghĩa, nội dung chứa link, điền form < 2,5 giây,
  không thao tác, cùng thiết bị gửi liên tục, IP click ảo. Lead ảo và lead trùng SĐT **không** được đẩy về Google Ads.
  Không lấy mật khẩu, số thẻ, OTP, CCCD; thêm `data-ag-nolead` vào `<form>` để không lấy nội dung form đó.
- **Giám sát website & tracking** (mục 8): kiểm tra trang đích mỗi 5 phút, báo Telegram khi sập / chậm / hoạt động lại;
  phát hiện mã theo dõi ngừng gửi dữ liệu, click bị mất GCLID, có khách nhưng 0 chuyển đổi (form hỏng);
  **đối chiếu chuyển đổi Google Ads ↔ GA4 ↔ website** để phát hiện đếm trùng / đếm thiếu.

Google Ads Script có phiên bản; khi hệ thống báo có bản mới, sao chép mã và dán đè vào tập lệnh trong Google Ads.

## 3c. Nhiều khách hàng (agency) & báo cáo gắn logo

Dành cho trường hợp MMS chạy quảng cáo cho nhiều khách. Mở **🏢 Khách hàng** (`/clients`):

- **Thêm khách hàng** (tên + website). Mỗi khách có **dashboard, mã theo dõi, Google Ads Script, cài đặt chống click ảo,
  lead, giám sát website và cơ sở dữ liệu riêng** (`data/clients/<mã-khách>.db`) — số liệu không lẫn giữa các khách.
  Đường dẫn của khách: `/c/<mã-khách>/` (dashboard), `/c/<mã-khách>/settings`, `/c/<mã-khách>/leads`.
- **Dùng chung** — cài ở **👔 Điều hành → 🔑 Kết nối chung** (trang `/settings?agency=1`, chủ agency): đăng nhập Google (OAuth),
  developer token, tài khoản quản trị, sao lưu Google Drive; bot Telegram ở **💬 Telegram Agency**. Cài đặt của từng dự án (kể cả
  dự án gốc) không còn các mục này. Chỉ cần đăng nhập Google 1 lần; tài khoản Google đó phải có quyền xem GA4 / Search Console / Google Ads của khách (khách thêm
  email của MMS vào tài khoản của họ, hoặc liên kết tài khoản Ads vào MCC của MMS).
- Trong **Cài đặt của từng khách**: gắn **mã theo dõi riêng** của khách lên website khách, chọn GA4 / Search Console /
  tài khoản Ads của khách, và dán **Google Ads Script riêng** vào tài khoản Google Ads của khách (mã script đã chứa đúng địa chỉ của khách).
- **Chọn website chính cho agency** (chỉ chủ agency): nút **⭐ Đặt làm website chính** cạnh tên dự án ở trang Khách hàng. Dự án được chọn đứng đầu danh sách và thanh chọn khách, đăng nhập là mở dự án đó; website của nó dùng làm website công ty trên báo cáo / hóa đơn nếu mục Thương hiệu chưa nhập. Chỉ là đánh dấu — dữ liệu mọi dự án giữ nguyên, đổi lại lúc nào cũng được. Dự án chính bị lưu trữ / xóa thì tự quay về dự án gốc.
- **Đổi website** (cả website chính): nút **🌐 Đổi website** cạnh tên dự án ở trang Khách hàng. Tên miền mới (kèm bản có/không `www.`) tự được thêm vào danh sách gửi dữ liệu theo dõi; tên miền cũ vẫn giữ để không mất số liệu trong lúc chuyển — muốn bỏ thì xóa ở **Cài đặt → Mã theo dõi**. Nếu danh sách đang để trống (nhận mọi website) thì giữ nguyên.
- **Xóa / lưu trữ dự án**: nút **🗑 Xóa** cạnh tên khách (chủ tài khoản, gõ đúng tên). Dự án ngừng ngay và vào **🗑 Thùng rác 7 ngày**: bấm **↩ Khôi phục** là chạy lại nguyên vẹn; hết 7 ngày hệ thống tự xóa hẳn (số liệu, lead, IP đã chặn, cài đặt, file CSDL riêng; hóa đơn đã xuất vẫn giữ). Muốn xóa luôn thì bấm **Xóa hẳn ngay** trong thùng rác. Người không phải chủ chỉ **lưu trữ** được (giữ dữ liệu, khôi phục ở mục "Đã lưu trữ"). Website chính không xóa được.
- **Telegram — có nhóm thì gửi nhóm, chưa có nhóm thì bot nhắn chat riêng.** Cài ở **👔 Điều hành → 💬 Telegram Agency** (chủ agency):
  1. **Bot** dùng chung mọi dự án (token từ @BotFather).
  2. **Nhóm chung của Agency**: chỉ nhận tin cấp agency (bản tin điều hành thứ Hai, công nợ, sao lưu, MCC…), không lẫn tin dự án.
     Chưa chọn nhóm chung → tin agency vào chat riêng.
  3. **Chat riêng của Agency**: bấm **Kết nối chat riêng** → mở bot, bấm **Start** 1 lần. Dự án **chưa có nhóm riêng** gửi vào đây
     (mỗi tin ghi tên dự án ở đầu); chưa kết nối chat riêng thì gửi nhóm chung. Gõ `/stop` hoặc bấm **Ngắt** → quay về nhóm chung.
  4. **Nhóm của từng dự án**: chọn trong danh sách các nhóm bot đã vào (thêm bot vào nhóm + gõ `/start@tên_bot`, bấm 🔄); hệ thống gửi tin
     xác nhận vào nhóm, gửi không được thì giữ nguyên nhóm cũ.
  Dự án gốc (website cài đầu tiên, nơi giữ cài đặt chung) giờ là **dự án bình thường**: tin của nó ghi tên dự án, có nhóm riêng hoặc gửi
  theo quy tắc trên. Khi nâng cấp, nhóm dự án gốc đang dùng tự thành nhóm chung của Agency và dự án gốc vẫn gửi vào nhóm đó.
  Mỗi dự án chọn **nhóm chính nhận những loại thông báo nào** (Cài đặt → Telegram): 🚨 click ảo & chặn IP, 🆕 lead & nhắc sale gọi,
  📊 báo cáo ngày/tuần, 🎯 đề xuất tối ưu & bất thường, 🌐 website & đo lường. Loại bị tắt thì bỏ qua, bật lại không bị dồn tin cũ.
  Tin thử, tin kiểm tra hệ thống luôn được gửi.
  Một dự án gửi được vào **nhiều nhóm** (tối đa 10 nhóm khác): thêm bot vào nhóm, gõ `/start@tên_bot`, bấm **➕ Thêm nhóm vừa nhắn**,
  rồi chọn loại cho từng nhóm — ví dụ nhóm sale chỉ nhận lead, nhóm quản lý nhận báo cáo + click ảo. Nút bấm trong mọi nhóm đều dùng được.
  **Khách không có nhóm**: bấm **Tạo link cho khách** → gửi link `t.me/<bot>?start=<mã>` qua Zalo/email → khách bấm **Start** là nhận tin
  của đúng dự án đó ngay trong Telegram cá nhân (chọn loại tin, mặc định lead + báo cáo; chỉ xem, không có nút Chặn / Duyệt).
  Khách gõ `/stop` hoặc chặn bot là ngừng; **Đổi link** để link cũ hết hiệu lực.
- **Báo cáo cho khách** (nút 📑 Báo cáo trên từng khách):
  - **Link báo cáo** `/r/<mã-bí-mật>` gửi cho khách xem không cần đăng nhập (tuần trước, tháng trước, 7/30 ngày qua; in / lưu PDF).
    Bấm **Đổi link** để link cũ hết hiệu lực.
  - **Email tự động**: báo cáo tuần (sáng thứ Hai) và báo cáo tháng (sáng ngày 1), giờ Việt Nam, tối đa 10 email nhận.
    Báo cáo gồm tóm tắt, chi phí, lead, CPA, biểu đồ theo ngày, chiến dịch, từ khóa ra khách và phần "Bảo vệ ngân sách"
    (click ảo phát hiện, IP đã chặn, từ khóa lãng phí đã loại, lead rác đã lọc).
- **Thương hiệu & email gửi** (cuối trang Khách hàng): tên công ty, màu, logo, SĐT, website hiện trên báo cáo.
  Gửi email qua Gmail / Google Workspace: bật **Xác minh 2 bước** cho tài khoản gửi → tạo **Mật khẩu ứng dụng**
  (myaccount.google.com/apppasswords) → dán vào ô "Mật khẩu ứng dụng", máy chủ `smtp.gmail.com`, cổng 465 → bấm **Gửi thử**.

Cài đặt cũ (1 website) vẫn chạy như trước: website chính chính là "khách hàng" đầu tiên.

## 3d. Tối ưu tự động: quy tắc, đối thủ, trợ lý AI

Mở **🎯 Tối ưu** (`/optimize`) trên dashboard. Trang này cần **Google Ads Script bản 8**: nếu đang dùng bản cũ, vào
Cài đặt → mục 5, sao chép mã mới và dán đè vào tập lệnh trong Google Ads (mỗi tài khoản / mỗi khách 1 lần).

**Quy tắc tự động** (tab ⚙️). Mỗi quy tắc có 3 chế độ: *Tắt*, *Đề xuất, chờ duyệt* (mặc định) hoặc *Tự động*. Ở chế độ
Đề xuất, hệ thống gửi Telegram kèm nút **Áp dụng / Bỏ qua**, giống cách chặn IP. Ở chế độ Tự động, hệ thống làm luôn rồi báo lại.
Hệ thống kiểm tra mỗi 10 phút.
1. **CPA cao → tạm dừng chiến dịch**. Ngưỡng là CPA tối đa Sếp nhập; để trống thì lấy 2× CPA trung bình của tài khoản.
   Quy tắc cũng dừng chiến dịch tiêu ≥1,5× ngưỡng mà 0 chuyển đổi. Chiến dịch có lead thật trên web mà Google báo 0
   (thường do lỗi tracking) thì không bị dừng.
2. **Tiêu vượt ngân sách ngày → tạm dừng đến hết ngày** (mặc định khi vượt 150%, có thể đặt trần chi cho cả tài khoản).
   Chiến dịch **tự bật lại lúc 0h05 hôm sau**.
3. **Khung giờ / thiết bị nhiều click ảo → giảm giá thầu** (mặc định giảm 30% khi tỷ lệ click ảo ≥40%, tối thiểu 20 click
   trong 14 ngày). Chiến dịch dùng giá thầu tự động (Tối đa hóa chuyển đổi, CPA/ROAS mục tiêu) sẽ bị Google bỏ qua
   điều chỉnh này. Chiến dịch đã có lịch quảng cáo riêng cũng được bỏ qua.
4. **Chiến dịch có lãi bị giới hạn ngân sách → tăng ngân sách** (mặc định +20% mỗi lần). Điều kiện: chiến dịch mất hiển thị
   do ngân sách ≥10% hoặc tiêu hết ngân sách ≥3 ngày trong tuần, **và** ROAS thật (doanh thu đơn đã chốt ÷ chi phí) ≥ mức Sếp đặt,
   hoặc CPA thấp hơn 30% so với ngưỡng. Có thể đặt **trần ngân sách** để không bao giờ tăng quá mức đó. Ngân sách dùng chung
   giữa nhiều chiến dịch sẽ không bị đổi.
5. **Giờ vàng → tăng giá thầu** (mặc định +20%) cho các khung giờ có tỷ lệ ra lead ≥1,5 lần mức trung bình (cần ≥5 lead mỗi khung).
   Quy tắc này gộp chung với quy tắc 3 thành 1 lịch giá thầu (Google cho tối đa 6 khung/ngày). Hệ thống chỉ thay lịch do chính
   nó đặt, không đụng lịch Sếp tự cài.
6. **Cụm từ đang ra đơn → thêm từ khóa**. Cụm từ khách tìm đã ra ≥2 chuyển đổi trong 30 ngày (CPA không quá 1,5× trung bình) mà
   chưa là từ khóa thì được đề xuất thêm vào đúng nhóm quảng cáo đã ra đơn (mặc định khớp cụm từ). Bỏ qua cụm có số điện thoại / email
   và cụm đã là từ khóa phủ định.
7. **Vị trí đặt quảng cáo rác → loại trừ** (Display, Video, Performance Max): vị trí tốn ≥100.000 ₫ mà 0 chuyển đổi, ứng dụng có tỷ lệ
   click bất thường (thường do bấm nhầm), ứng dụng trò chơi / tiện ích. Loại trừ ở cấp tài khoản. Mỗi vị trí chỉ đề xuất 1 lần.
8. **Vùng ngoài khu vực bán hàng → loại trừ**. Sếp nhập khu vực bán (ví dụ "Hồ Chí Minh, Bình Dương"); để trống thì chỉ chặn nước ngoài.
   Tính theo nơi người xem đang ở. Không bao giờ loại trừ cả nước Việt Nam, và không đề xuất nếu phần lớn chi phí nằm "ngoài vùng"
   (nhiều khả năng nhập sai khu vực).

11. **🚨 Ngắt khẩn cấp: bị click phá / tiêu tiền đột biến → tạm dừng vài giờ** (mặc định **Tự động**). Trong 60 phút gần nhất
   một chiến dịch có ≥15 click ảo, chiếm ≥50% click quảng cáo và gấp ≥3 lần mức click ảo thường ngày (7 ngày trước), hoặc tiêu thêm
   gấp ≥3 lần mức trung bình mỗi giờ (và ≥30% ngân sách ngày) → tạm dừng chiến dịch 2 giờ, báo Telegram, hết giờ tự bật lại.
   Click được gán vào chiến dịch qua tham số `gad_campaignid` Google tự gắn vào trang đích (cần bật tự động gắn thẻ), bảng GCLID
   hoặc `utm_campaign`. Click ảo dồn dập mà chưa rõ chiến dịch thì chỉ cảnh báo, không đoán mà dừng nhầm. Quy tắc này không tính vào
   giới hạn số thao tác tự động mỗi ngày nhưng vẫn tôn trọng "Dừng mọi thao tác tự động" và vùng bảo vệ; ai tự bật/tắt chiến dịch
   trong lúc tạm dừng thì hệ thống không tự bật lại.

Quy tắc 6–8 cần **Script bản 7** (hoặc Google Ads API): Script gửi thêm danh sách từ khóa, vị trí đặt quảng cáo và chi phí theo tỉnh/thành
mỗi ngày 1 lần.

Có Google Ads API thì hành động chạy ngay. Nếu chỉ có Script, hành động chạy ở lần Script chạy tiếp theo (tối đa ~1 giờ).

**Ngân sách** (tab 💰).
- **Kiểm soát ngân sách tháng**: nhập ngân sách tháng → hệ thống dự báo chi cuối tháng (đã tiêu + tốc độ 7 ngày gần nhất × số ngày còn lại),
  vẽ đường đã tiêu / dự báo / kế hoạch, và gợi ý mỗi ngày còn lại nên tiêu bao nhiêu. Lệch quá mức cho phép (mặc định 10%) thì báo
  Telegram 1 lần/ngày sau 10h, từ ngày 3 của tháng.
- **Mô phỏng**: "tăng thêm 5 triệu/tháng thì thêm bao nhiêu lead". Tính từ số liệu 30 ngày: tiền thêm rót vào chỗ rẻ nhất trước —
  chiến dịch mất hiển thị do hết ngân sách (CPA gần như cũ), rồi phần mất do xếp hạng (CPA ~1,6×), sau đó bão hòa (CPA ~2,5×).
  Kết quả là khoảng ước lượng kèm độ tin cậy. Có ≥10 lead thật gắn được với chiến dịch thì tính theo lead, chưa đủ thì theo chuyển đổi Google Ads.
  Cắt bớt ngân sách thì cắt chiến dịch CPA cao trước.

**Sức khỏe quảng cáo** (tab 🩺). Script bản 7 / API gửi mỗi giờ danh sách quảng cáo **bị từ chối / hạn chế** (kèm lý do) và các link đích
đang chạy. Hệ thống tự mở từng link 6 giờ/lần; link lỗi được kiểm tra lại sau 30 phút, **lỗi 2 lần liên tiếp** mới báo Telegram.
Quảng cáo mới bị từ chối được báo ngay. Chỉ mở link công khai (không gọi vào địa chỉ nội bộ).

**Bất thường & thay đổi** (tab 📈). Không cần cài gì, chỉ cần Script bản 8 hoặc Google Ads API.
- *Cảnh báo bất thường*: hệ thống tự học mức bình thường của từng chiến dịch (trung vị 14 ngày gần nhất + cùng thứ trong 4 tuần trước)
  rồi so với hôm qua. Chi phí, click, CPC, tỷ lệ click, chuyển đổi, CPA lệch mạnh thì ~9h sáng báo Telegram **1 tin**, kèm
  *"Có thể do"*: các thay đổi Google Ads trong 3 ngày trước đó. Click bình thường mà 0 chuyển đổi được báo là *nghi lỗi thẻ chuyển đổi*.
  Website vẫn nhận lead từ quảng cáo thì báo rõ lỗi nằm ở thẻ Google Ads. Chiến dịch đang bật mà từ 0h tới 14h chưa có lượt hiển thị
  nào thì báo ngay trong ngày (thường do thanh toán, ngân sách hoặc quảng cáo bị từ chối).
  Chiến dịch cần ít nhất 10 ngày số liệu, và đủ lớn (≥15 click/ngày ở độ nhạy *Vừa*). Độ nhạy có 3 mức: Thấp / Vừa / Cao.
- *Nhật ký thay đổi*: Script / API lấy lịch sử thay đổi của tài khoản. Google chỉ giữ 30 ngày; Ads Guard lưu lâu hơn.
  Mỗi thay đổi được dịch sang tiếng Việt (ví dụ: "Ngân sách 500.000 ₫ → 800.000 ₫/ngày", "CPA mục tiêu 250.000 ₫ → 160.000 ₫",
  "Thêm 4 từ khóa phủ định", "Chặn 6 IP"). Mỗi dòng ghi rõ ai làm: email người sửa, Script/API, hay **🤖 Google tự áp dụng đề xuất**.
  Có thể lọc theo chiến dịch và theo người / Google / công cụ.
- *Tác động*: so 7 ngày trước với tối đa 7 ngày sau ngày thay đổi (cần ít nhất 3 ngày). Đánh giá theo CPA nếu đủ chuyển đổi,
  nếu không thì theo CPC và số click. Kết quả là **Tốt lên / Xấu đi / Không đổi rõ / Chưa đủ dữ liệu**. Có thay đổi khác trong cùng
  khoảng thì hệ thống ghi chú "kết quả có thể do nhiều thay đổi cộng lại". Thay đổi làm **xấu đi** (sau ≥4 ngày) được báo Telegram 1 lần.
  Với ngân sách và bật/tắt chiến dịch còn có nút **↩️ Hoàn tác**: bấm là đưa vào hàng chờ, Script / API thực hiện như các quy tắc đã duyệt.
- Người có vai trò *Chỉ xem* thấy email người sửa ở dạng che bớt và không bấm hoàn tác được.

**AI viết quảng cáo** (tab ✍️). Chọn nhóm quảng cáo → AI đọc các cụm từ khách đã tìm và ra đơn + nội dung công khai của trang đích,
viết 15 tiêu đề (≤30 ký tự) và 4 mô tả (≤90 ký tự). Sếp sửa tùy ý (có bộ đếm ký tự) rồi bấm **Đẩy lên Google Ads**: quảng cáo luôn
được tạo ở trạng thái **TẠM DỪNG**, Sếp xem lại trong Google Ads rồi tự bật. Dùng chung API key với Trợ lý AI, ~1.000–3.000 ₫ mỗi lần viết.
Không gửi cho AI cụm từ có số điện thoại / email của khách.

**Đối thủ** (tab 🥊). Google không cho lấy dữ liệu *Thông tin chi tiết về phiên đấu giá* tự động, nên **mỗi tháng Sếp tải
file lên 1 lần**: Google Ads → Chiến dịch → Thông tin chi tiết và báo cáo → Thông tin chi tiết về phiên đấu giá → chọn
"Tháng trước" → Tải xuống → .csv → tải lên tab Đối thủ. Hệ thống đọc được file tiếng Việt/Anh, gồm cả file chia theo tuần.
Khi tải lên, hệ thống so với kỳ trước và báo Telegram trong các trường hợp sau:
- có **đối thủ mới** (tỷ lệ hiển thị ≥10%);
- đối thủ **tăng ≥10 điểm**;
- đối thủ đứng trên Sếp ≥50% số lần cùng hiển thị;
- tỷ lệ hiển thị của Sếp giảm.

Ngày mùng 2 hằng tháng, hệ thống nhắc tải file lên. Ngoài ra, **mức cạnh tranh** (tỷ lệ hiển thị, mất do xếp hạng, mất do ngân sách)
được lấy tự động qua Script/API mỗi ngày. Sáng thứ Hai hệ thống báo khi mất hiển thị do xếp hạng tăng mạnh (dấu hiệu đối thủ trả giá cao hơn).

**Trợ lý AI** (tab 🤖). Mỗi sáng thứ Hai (9h), Claude đọc số liệu cả tuần và gửi Telegram **3–5 việc nên làm cụ thể**
(lý do, cách làm, kết quả kỳ vọng). Số liệu gồm chi phí, CPA, từ khóa, lead, click ảo, đối thủ và đề xuất quy tắc.
- Cần **API key của Anthropic**. Vào console.anthropic.com → API Keys → Create Key, nạp tiền ở mục Billing (tối thiểu 5 USD),
  rồi dán key vào ô trong tab Trợ lý AI. **Không dán key vào chat hay gửi cho người khác.** Có thể đặt bằng biến `ANTHROPIC_API_KEY`
  trên Railway. Một key dùng chung cho mọi khách hàng.
- Chi phí khoảng **2.000–8.000 ₫ mỗi lần**, tức 10.000–30.000 ₫/tháng mỗi khách. Chi phí thực tế hiển thị trong tab.
- Bảo mật: AI chỉ nhận số liệu quảng cáo tổng hợp, **không** nhận tên, SĐT, email, nội dung form hay IP của khách.
- Bấm **Phân tích ngay** để chạy thử bất kỳ lúc nào. Bỏ chọn "Gửi phân tích mỗi sáng thứ Hai" để tắt.

## 3e. Tối ưu chuyển đổi (trang 📈 Chuyển đổi)

Mở **📈 Chuyển đổi** (`/convert`) trên dashboard. Mã t.js tự cập nhật (trình duyệt giữ tối đa 5 phút), **không cần gắn lại**.
Quy tắc tăng ngân sách cần **Google Ads Script bản 5 trở lên** (xem mục 3d).

| Tab | Làm gì | Sếp cần cài |
|---|---|---|
| ☎️ Sale | Chia lead lần lượt cho từng sale. Lead mới chưa ai gọi sau 5 phút (chỉ tính giờ làm việc) thì Telegram nhắc sale, sau 15 phút thì báo quản lý. Lead đã gọi mà chưa chốt được nhắc gọi lại sau 1/3/7 ngày, kèm gợi ý câu nói. Có bảng xếp hạng sale: tốc độ gọi, tỷ lệ chốt, doanh thu. **Phân công tự động**: chia lần lượt hoặc cho sale đang ít lead mở nhất, giới hạn số lead mở mỗi sale, quy tắc riêng (chiến dịch / từ khóa / trang / nguồn chứa chữ X → sale Y), quá N phút chưa gọi thì tự chuyển cho sale khác (1 lần, báo Telegram). **SLA gọi khách**: cam kết gọi trong N phút làm việc → tỉ lệ đúng hạn theo sale, danh sách lead đang trễ; trang Điều hành của agency có cột "Gọi đúng hạn" cho từng khách. **🎯 Khả năng chốt** (0–100%) cho từng lead: học từ khách đã chốt / không mua của chính doanh nghiệp (nguồn, chiến dịch, từ khóa, form, trang, giờ gửi, thiết bị, độ dài nội dung, có email, chất lượng — Naive Bayes, cần ≥ 30 khách có kết quả, ≥ 5 chốt và ≥ 5 không mua; ít hơn thì chấm theo quy tắc). Hiện ở danh sách Khách liên hệ (sắp xếp "Dễ chốt nhất trước", rê chuột xem lý do), danh sách lead đang chờ gọi (khách dễ chốt lên đầu), tin Telegram lead mới (≥ 50% thêm "🔥 gọi ngay"). Học lại mỗi 6 giờ hoặc khi có khách chốt / không mua. | Nhập tên sale + Telegram. Muốn gửi email cảm ơn khách thì cài email gửi (SMTP) ở **Khách hàng → Thương hiệu & email gửi báo cáo**. Mỗi email có sẵn dòng để khách từ chối nhận. |
| 💰 Giá trị chuyển đổi | Gửi giá trị về Google Ads theo chất lượng lead: lead tốt, lead nghi ngờ, gọi, Zalo. Lead rác hoặc click ảo không gửi. Hệ thống chờ vài giờ để kịp chấm, rồi mới gửi. Google sẽ tối ưu ra lead tốt thay vì ra nhiều lead. **Tự điều chỉnh sau khi gửi:** khi lead đổi trạng thái, Ads Guard gửi điều chỉnh (RESTATEMENT) qua Google Ads API, với chuyển đổi có gclid trong 55 ngày. Cụ thể: lead nghi ngờ được xác nhận tốt thì nâng giá trị; khách Không mua hoặc "không phải khách" thì hạ về mức lead nghi ngờ; chưa có hành động "Chốt đơn" riêng thì lead chốt được nâng lên giá trị đơn thật. Giá trị đơn chốt gửi Google tính theo **doanh thu** hoặc **lãi gộp** (doanh thu × biên lãi ở trang Kinh doanh). Bảng **Giá trị đã gửi → giá trị hiện tại** hiện ROAS lúc gửi và ROAS hiện tại theo chiến dịch. | Chọn "Theo chất lượng lead". Nên chuyển chiến dịch sang **Tối đa hóa giá trị chuyển đổi** sau khi có ≥30 chuyển đổi. |
| 🔻 Phễu & form | Đếm theo từng bước: truy cập → xem kỹ → tương tác → lead → hợp lệ → sale đã gọi → chốt. Chia theo trang, thiết bị, nguồn hoặc từ khóa. Chỉ ra **ô form làm khách bỏ dở**. Chỉ ghi tên ô, **không bao giờ lưu nội dung khách gõ** khi họ chưa gửi. | Không. |
| 🔥 Bản đồ click | Cho biết khách bấm ở đâu, cuộn tới đâu, bấm vào chỗ không phải nút, và bấm liên tục vì bực. | Không. Trang có chặn hiển thị trong khung thì xem danh sách bên cạnh. |
| 🧭 Trang đích AI | Mỗi thứ Ba (9h), hệ thống chấm điểm 3 trang nhận nhiều click quảng cáo nhất. Điểm dựa trên tốc độ (Google PageSpeed), nút gọi/Zalo, độ dài form, độ khớp từ khóa và yếu tố tạo niềm tin. Kết quả gửi Telegram kèm 3–5 việc cần sửa. | Có API key Anthropic (mục 3d) thì AI viết đề xuất, khoảng 2.000–6.000 ₫ mỗi trang. Không có key thì chấm theo luật, miễn phí. |
| 🧪 A/B & tiêu đề | **A/B**: đổi chữ của tiêu đề, nút hoặc ưu đãi cho một nửa số khách để đo bản nào ra nhiều lead hơn. Khi chắc chắn ≥95% (đủ ≥200 lượt mỗi bản, ≥7 ngày), hệ thống tự áp dụng bản thắng. **Tiêu đề theo từ khóa**: khách tìm "seo" thì thấy tiêu đề về SEO. | Google Ads → Tài khoản → Cài đặt → **Hậu tố URL cuối cùng**: `utm_term={keyword}`. |
| 📲 Nút liên hệ | Nút Gọi / Zalo / Form nổi trên điện thoại. Ngoài giờ làm việc, nút gọi được ẩn và khách thấy nút "Để lại SĐT, sáng mai gọi lại". Có bảng thống kê nút nào ra khách. | Nhập số điện thoại, Zalo. |
| 📞 Theo dõi cuộc gọi | Website tự đổi số hiển thị theo nguồn khách (quảng cáo, mạng xã hội...), hoặc mỗi lượt click quảng cáo 1 số để biết cả từ khóa. Cuộc gọi đủ dài thành lead và được đẩy về Google Ads. Cuộc gọi nhỡ được báo để gọi lại. | **Phải thuê số ảo** của nhà cung cấp tổng đài (Stringee, CMC, VNPT, Viettel...), chế độ theo nguồn cần 2–4 số, theo lượt click cần ≥3 số. Sau đó dán **địa chỉ webhook** trong tab vào tổng đài (có hướng dẫn cho Stringee, OMICall, tổng đài IP Asterisk / FreePBX…). **Chất lượng cuộc gọi**: tỉ lệ nghe máy, thời lượng nói chuyện, khách gọi nhỡ đã được gọi lại chưa và sau bao lâu. Tổng đài gửi cả cuộc gọi ra thì tự đánh dấu "đã gọi lại", không thì bấm nút. Khách gọi nhỡ chưa gọi lại hiện ở **Việc cần làm**. Mục "Dữ liệu tổng đài gửi gần nhất" cho biết hệ thống đọc được gì từ cuộc gọi thử. |
| 📍 Google Maps | Quảng cáo trên Google Maps: khách thường bấm **Chỉ đường / Gọi / ghé cửa hàng** thay vì vào website → Google ghi thành "Hành động tại địa phương". Tab này gom từ Google Ads (tính cả chuyển đổi phụ) theo loại và theo chiến dịch, kèm **chi phí / hành động**; cộng thêm khách vào website từ Maps / Hồ sơ doanh nghiệp và lượt bấm **"Chỉ đường"** trên website (mã theo dõi tự ghi link Google Maps, Apple Maps, Waze, `geo:` — đẩy về Google Ads với giá trị riêng ở tab Giá trị chuyển đổi). Danh sách kiểm tra: đã liên kết Google Business Profile chưa (chưa thì quảng cáo không hiện trên Maps), có hành động "Chỉ đường" chưa / đang là chuyển đổi chính hay phụ, store visits, link website trên Hồ sơ doanh nghiệp có gắn nguồn. Khách từ app Maps hiện nguồn "Google Maps" trong danh sách khách. | Liên kết Hồ sơ doanh nghiệp trong Google Ads (Tài sản → Vị trí). Tài khoản dùng Script: dán lại **Google Ads Script bản 17**. Thêm `?utm_source=google&utm_medium=maps&utm_campaign=gbp` vào link website trên Hồ sơ doanh nghiệp. |
| 💵 Nhập doanh thu | Đơn chốt ở Google Sheet / phần mềm bán hàng tự cập nhật vào lead: tìm lead theo **số điện thoại** (hoặc email, mã lead) → **Chốt đơn** + doanh thu = tổng các đơn còn hiệu lực. Đơn **huỷ / hoàn** không tính; đơn có trước ngày khách để lại thông tin không tính cho quảng cáo; đơn chưa khớp được tự ghép khi có lead mới trùng số. Lead có GCLID được đẩy doanh thu về Google Ads như khi sale tự nhập. | Chọn 1 trong 3 cách: **(1) Apps Script** (khuyên dùng, Sheet vẫn riêng tư): bấm Tạo mã → dán vào Google Sheet → Tiện ích mở rộng → Apps Script → chạy hàm `caiDatTuDong`, tự gửi mỗi giờ. **(2) Link Google Sheet** chia sẻ "Bất kỳ ai có đường liên kết – Người xem", hệ thống đọc mỗi giờ. **(3) Webhook** cho CRM / Zapier / Make: POST JSON `{"order_id","phone","value","status","date"}`. Bảng cần cột Số điện thoại (hoặc Email) và Doanh thu; tên cột tự nhận, nhận sai thì tự chọn cột. |
| 🎯 Remarketing | Tải danh sách khách đã chốt, đang tư vấn, không mua dưới dạng email/SĐT **đã mã hóa SHA-256**, đúng chuẩn Google Ads Customer Match. | Google Ads → Công cụ → Trình quản lý đối tượng → Phân khúc → **+** → Danh sách khách hàng → tải file lên. Tài khoản cần chi tiêu đủ điều kiện theo chính sách Google. |

Bảo mật: AI chỉ nhận nội dung công khai của trang và số liệu tổng hợp. Danh sách remarketing chỉ có email/SĐT đã mã hóa.
Dữ liệu từ bot/trình duyệt tự động bị bỏ, không tính vào phễu, bản đồ click hay A/B.

## 3f. Sao lưu dữ liệu lên Google Drive

**Cài đặt → 10. Sao lưu dữ liệu**: tick "Tự sao lưu mỗi đêm" → Lưu. Mỗi đêm (từ 2 giờ sáng giờ VN) hệ thống sao lưu CSDL của website chính và **mọi khách hàng** thành file `.db.gz` trong thư mục **"Ads Guard - Sao lưu"** trên Google Drive, giữ 7–365 ngày (mặc định 30, luôn giữ ít nhất 3 bản gần nhất). Lỗi thì 1 tiếng sau thử lại và báo Telegram.

- **Cần**: bật **Google Drive API** trong Google Cloud (mục 1) và **đăng nhập Google lại 1 lần** để cấp quyền Drive. Quyền dùng là `drive.file`: Ads Guard chỉ thấy file do chính nó tạo, không đọc được file khác trên Drive.
- File sao lưu **không chứa mã bí mật** (Client secret, refresh token, developer token, token Telegram, API key AI, mật khẩu SMTP, mật khẩu quản trị). Có dữ liệu khách (lead) nên đừng chia sẻ thư mục này.
- **Khôi phục**: Xem các bản sao lưu → chọn "Tất cả dữ liệu" hoặc 1 khách hàng → **Khôi phục**. Trước khi khôi phục, hệ thống chụp lại dữ liệu hiện tại vào `data/backups/` trên máy chủ (giữ 10 bản). Đăng nhập Google, Telegram, mật khẩu đang dùng được giữ nguyên.
- **Máy chủ mất sạch dữ liệu** (Railway hỏng volume): cài lại → đăng nhập Google → Cài đặt → 10 → Khôi phục "Tất cả dữ liệu". Danh sách khách hàng, lead, cài đặt quay về; nhập lại token Telegram / API key AI nếu cần (vì không nằm trong bản sao lưu). Mã Google Ads Script cũ vẫn chạy tiếp.
- Có nút **Tải bản sao lưu về máy** (đã bỏ mã bí mật) để tự cất giữ.

## 3g. Nhân viên & phân quyền

Tài khoản tạo lúc cài đặt là **Chủ agency** (toàn quyền). Vào **👥 Nhân viên & phân quyền** (`/team`, nút ở thanh trên cùng hoặc trang Khách hàng) → **+ Thêm nhân viên**: nhập tên, tên đăng nhập, chọn vai trò và khách hàng được giao → Lưu → gửi cho nhân viên địa chỉ đăng nhập + mật khẩu hiện ra (chỉ hiện 1 lần). Mặc định nhân viên phải đổi mật khẩu ở lần đăng nhập đầu.

| Vai trò | Làm được | Không làm được |
|---|---|---|
| Chủ agency | Mọi thứ | – |
| Quản lý | Mọi việc với khách được giao: dashboard, lead, tải danh sách khách, tối ưu, chuyển đổi, cài đặt của khách, thêm khách, gửi báo cáo | Đăng nhập Google, mã dùng chung (Client secret, developer token, bot Telegram, API key AI), sao lưu, thương hiệu & email, nhân viên |
| Nhân viên quảng cáo | Dashboard, lead, duyệt đề xuất, chặn IP, từ khóa phủ định, quy tắc, ngân sách, cài đặt Chuyển đổi | Cài đặt, tải danh sách khách, quản lý khách hàng |
| Sale | Trang Lead: gọi khách, cập nhật trạng thái, giá trị đơn, ghi chú, thêm lead. Ghi **tên sale** (đúng tên ở Chuyển đổi → Sale) thì chỉ thấy lead giao cho mình + lead chưa giao | Mọi trang khác, tải Excel, chia lại lead |
| Chỉ xem | Dashboard, Tối ưu, Chuyển đổi — hợp để cấp cho chủ doanh nghiệp (khách của agency) | Sửa bất cứ gì; không thấy trang Lead; SĐT / tên khách ở trang Chuyển đổi bị che |

- **Khách hàng được giao**: "Tất cả" (kể cả khách thêm sau) hoặc chọn từng khách. Nhân viên chỉ thấy và chuyển được giữa các khách đó. Quản lý tạo khách mới thì tự được giao khách đó.
- **Nghỉ việc**: bấm **Khoá** → người đó bị đăng xuất ngay trên mọi thiết bị. Đặt lại mật khẩu cũng đăng xuất mọi thiết bị.
- **Nhật ký thao tác**: ai làm gì (duyệt đề xuất, chặn IP, sửa lead, đổi cài đặt, khôi phục dữ liệu…), lúc nào, ở khách nào — giữ 1 năm, chỉ chủ xem.
- Đăng nhập sai 5 lần (1 tài khoản) hoặc 20 lần (1 địa chỉ IP) trong 15 phút → tạm khoá 15 phút.
- Duyệt đề xuất qua nút Telegram không gắn với tài khoản web: ai trong nhóm Telegram cũng bấm được — chỉ thêm người được tin tưởng vào nhóm.

### Đăng nhập 2 lớp (Google Authenticator)

- Mỗi người vào **Tài khoản** (`/team`) → **Đăng nhập 2 lớp** → quét mã QR bằng Google Authenticator / Microsoft Authenticator / Authy → nhập mã 6 số để bật → **lưu 10 mã dự phòng** (mỗi mã dùng 1 lần, khi mất điện thoại).
- Từ đó đăng nhập cần mật khẩu + mã 6 số trên điện thoại.
- **Bắt buộc theo vai trò** (chủ chọn ở `/team`, mặc định **tắt**): ví dụ bắt buộc Chủ + Quản lý. Người thuộc vai trò đó chưa bật sẽ chỉ vào được trang Tài khoản cho tới khi cài xong. Muốn bắt buộc cho vai trò Chủ thì chủ phải tự bật 2 lớp trước.
- Nhân viên mất điện thoại và hết mã dự phòng: chủ / quản lý bấm **Tắt 2 lớp của người này** trong phần sửa nhân viên.
- **Chủ mất điện thoại và hết mã dự phòng**: thêm biến `ADMIN_2FA_RESET=1` trong Railway → Variables → khởi động lại → đăng nhập bằng mật khẩu → **xoá biến đó ngay**.
- Khóa bí mật 2 lớp được mã hoá trước khi lưu; mã dự phòng chỉ lưu bản băm.

## 3h. Giao việc cho nhân viên (📋 Việc cần làm)

Trang `/tasks` (nút **📋 Việc cần làm** trên thanh trên cùng, có số việc đang mở).

- **Tự tạo việc** từ dữ liệu từng khách: đề xuất của Trợ lý AI, cảnh báo bất thường mức cao, thay đổi Google Ads làm kết quả xấu đi, quảng cáo bị từ chối, link đích hỏng. Quảng cáo được duyệt lại / link chạy lại → việc **tự đóng**.
- **Người phụ trách mặc định** cho từng khách (chủ cài cuối trang) → việc tự tạo giao luôn cho người đó. Hạn chót mặc định theo mức ưu tiên: cao 1 ngày, trung bình 3, thấp 7 (sửa được).
- Ở trang Tối ưu có nút **📌 Giao việc** cạnh mỗi đề xuất AI và mỗi cảnh báo bất thường.
- **Nhắc Telegram** (gửi vào nhóm Telegram của khách đó): khi có việc mới được giao, và mỗi sáng 8h tóm tắt việc đến hạn / quá hạn. Mỗi người điền **Telegram của tôi** (@tên) ở trang Tài khoản để được gọi đúng tên.
- Chủ & quản lý: giao / đổi người / dời hạn / huỷ việc, xem **năng suất 30 ngày**: số việc xong, % đúng hạn, việc đang mở, quá hạn, thời gian hoàn thành trung bình. Nhân viên khác chỉ thấy và cập nhật việc của mình (Bắt đầu → Xong, ghi chú), tự thêm việc cho chính mình.

## 3i. Phí dịch vụ hàng tháng (💵 Phí dịch vụ — chỉ chủ)

Trang `/billing`.

1. **Mức phí của từng khách**: phí cố định / % chi phí quảng cáo (có mức tối thiểu) / cố định + %; VAT 0–5–8–10%; thông tin bên nhận (tên công ty, MST, địa chỉ); tuỳ chọn **thu luôn chi phí quảng cáo** (khi agency trả Google hộ khách).
2. **Tài khoản nhận tiền**: ngân hàng, số tài khoản, chủ tài khoản → phiếu có **mã QR chuyển khoản VietQR** (khách quét bằng app ngân hàng, tự điền số tiền + nội dung).
3. **Sáng ngày 1** hằng tháng: hệ thống tự lập **đề nghị thanh toán** tháng trước theo chi phí quảng cáo thực tế, gửi kèm báo cáo tháng (email có phần phí + link phiếu; trang báo cáo có thẻ phí). Phiếu in / lưu PDF được.
4. Trên trang: tổng đề nghị, đã thu, còn phải thu; phiếu **Nháp** sửa được (± điều chỉnh có ghi lý do, tính lại); bấm **✓ Đã thu** khi nhận tiền. Phiếu nháp khách không xem được.

## 3j. So sánh với mặt bằng ngành

Ở trang **Khách hàng** chọn **Ngành nghề** cho từng khách (trong phần Báo cáo cho khách). Mỗi khách có mục **📊 So với mặt bằng ngành** (30 ngày): giá mỗi click, CTR, tỉ lệ ra khách, chi phí mỗi khách tiềm năng, tỉ lệ chốt đơn, tỉ lệ click nghi ảo — so với **trung vị** và khoảng phổ biến của các khách cùng ngành.

- Cần **ít nhất 3 khách cùng ngành** có đủ số liệu; chưa đủ thì so với toàn agency (cũng cần ≥ 3 khách).
- Chỉ đưa ra số trung vị — **không hiện tên hay số liệu riêng** của khách nào.
- Phần này cũng có trong báo cáo tuần / tháng gửi khách (tắt được cho từng khách: bỏ chọn "Hiện phần So với mặt bằng ngành").

## 3k. Kiểm tra hệ thống & nhận khách mới (🩺)

Trang `/status` (nút **🩺 Kiểm tra hệ thống** ở trang Khách hàng và trên thanh trên cùng — chủ & quản lý).

- Mỗi khách hàng: **mã theo dõi** (lượt truy cập gần nhất), **Google Ads** (Script chạy lần cuối / bản cũ cần dán lại, hoặc số liệu API đến ngày nào), **Telegram** (nhóm riêng hay đang gửi chung nhóm agency, có nút **Gửi tin thử**), **email báo cáo** (lần gửi gần nhất có lỗi không), lỗi **đồng bộ** 24 giờ qua, website sập / lỗi tracking. Khách có lỗi xếp lên đầu, mỗi mục có nút **sửa ngay** dẫn đúng chỗ.
- Hệ thống chung (chỉ chủ): email gửi báo cáo (SMTP), sao lưu Google Drive, địa chỉ web, đăng nhập 2 lớp.
- **Thêm khách mới** ở trang Khách hàng → tự chuyển sang **các bước nhận khách**: website + email báo cáo, ngành nghề, gắn mã, Google Ads, Telegram, người phụ trách, mức phí, Zalo. Bước nào xong tự đánh dấu ✅, có thanh tiến độ.

## 3l. Nhắc công nợ (💵)

Bật ở trang **Phí dịch vụ** → *Tự nhắc khách khi quá hạn* (mặc định bật). Từ 9h sáng mỗi ngày:

- Phiếu **Đã gửi** quá hạn thanh toán → email nhắc khách (gửi tới email nhận báo cáo) sau **1, 7 và 14 ngày**, mỗi mốc 1 lần, kèm số tiền, số tài khoản, nội dung chuyển khoản và link phiếu có mã QR. Từ 14 ngày lời nhắc mạnh hơn.
- Telegram tóm tắt cho chủ (nhóm của website chính): danh sách phiếu quá hạn, trễ bao nhiêu ngày, đã nhắc mấy lần. Bảng "Chưa thu" ở trang Phí dịch vụ hiện số ngày trễ.
- Bấm **✓ Đã thu** là hết nhắc.

## 3m. Cổng khách hàng (`/portal`)

Ở trang **Nhân viên & phân quyền** thêm người với vai trò **Khách hàng (cổng riêng)**, giao đúng doanh nghiệp của họ. Chủ doanh nghiệp đăng nhập sẽ vào thẳng cổng riêng (logo, màu agency):

- Kết quả 30 ngày (chi phí, lead, chi phí mỗi lead, đơn chốt, doanh thu — so với kỳ trước), 7 ngày qua, **dự báo cả tháng**, link báo cáo tuần / tháng.
- **Duyệt / từ chối đề xuất lớn**: tăng ngân sách, tạm dừng chiến dịch (các đề xuất khác vẫn do agency xử lý). Mỗi lần duyệt có ghi nhật ký và báo Telegram cho agency.
- **Phí dịch vụ**: các phiếu đã gửi, trạng thái, link xem & mã QR.
- **Gửi yêu cầu** (có đánh dấu gấp) → thành việc trong 📋 Việc cần làm, giao người phụ trách khách đó, báo Telegram; khách theo dõi được trạng thái.
- Khách **không** vào được trang làm việc, lead, số điện thoại người mua, cài đặt.

## 3n. Audit tài khoản khách tiềm năng (🔍)

Trang `/audits` (chủ & quản lý) — dùng để chốt khách mới. Xin khách tiềm năng tải báo cáo CSV từ Google Ads của họ: **Chiến dịch** (nên có cột *Tỷ lệ hiển thị bị mất — ngân sách / xếp hạng*), **Từ khóa** (nên có *Điểm chất lượng*), **Cụm từ tìm kiếm**. Nhận file tiếng Việt hoặc tiếng Anh.

Hệ thống chấm **điểm 0–100**, ước tính **tiền lãng phí mỗi tháng** và số chuyển đổi có thể thêm, liệt kê từng vấn đề (cụm từ / từ khóa tốn tiền không ra đơn, điểm chất lượng thấp, chiến dịch chi phí gấp đôi trung bình, mất hiển thị do xếp hạng, CTR thấp, chưa đo chuyển đổi) kèm cách sửa, và **cơ hội** (chiến dịch tốt đang thiếu ngân sách). Kết quả là một trang có logo agency, link riêng gửi khách, bấm **In / lưu PDF**. Chỉ lưu kết quả phân tích, không lưu file gốc.

**Nguồn số liệu**: file CSV như trên, hoặc **khách hàng đã kết nối** trong hệ thống. Nguồn khách hàng đã kết nối lấy chiến dịch, tỉ lệ hiển thị bị mất, từ khóa / điểm chất lượng, cụm từ tìm kiếm đã đồng bộ, và tự điền một số mục trong checklist từ dữ liệu tài khoản: vị trí, mạng, lịch chạy, chiến lược giá thầu, tự động áp dụng, nhập chuyển đổi ngoại tuyến, chuyển đổi chính, PMax, thử nghiệm mẫu quảng cáo, chặn IP.

**Checklist chuyên gia (26 mục, 7 nhóm)**: đo lường chuyển đổi · từ khóa & cụm từ tìm kiếm · mẫu quảng cáo · ngân sách & giá thầu · nhắm mục tiêu & cài đặt · Performance Max · chống click ảo & vị trí rác. Mục nào tự kiểm được từ số liệu thì hệ thống tự chấm. Các mục còn lại chuyên viên chọn *Đạt / Chưa đạt / Không rõ* ở mục "Checklist chuyên gia" khi tạo audit. Mục PMax tự bỏ qua nếu tài khoản không chạy PMax.

**Điểm cuối cùng** = trung bình *điểm số liệu* và *điểm checklist*. Điểm checklist chỉ tính khi đã kiểm từ 6 mục trở lên. Báo cáo có điểm từng nhóm, **kế hoạch việc cần làm** chia Tuần 1 / Tuần 2 / Trong tháng đầu (kèm số tiền ước tính mỗi việc), và bảng checklist ghi rõ Đạt / Chưa đạt / Chưa kiểm cùng cách sửa. Trang in khổ A4, có tên, số điện thoại và website agency ở đầu và cuối báo cáo. PDF tạo bằng chức năng in của trình duyệt (chọn "Lưu dưới dạng PDF").

## 3o. Zalo OA: tin xác nhận cho khách & báo sale

Mỗi khách hàng (doanh nghiệp) dùng Zalo OA riêng: **Cài đặt → Zalo OA**. Cần: Zalo OA đã xác thực, tài khoản ZNS có số dư, **mẫu tin ZNS đã được Zalo duyệt**, và App ID + Secret key + Refresh token lấy ở Zalo for Developers (khóa bí mật, không sao lưu).

- **Tin cho khách vừa để lại thông tin**: chọn mẫu (Template ID) và điền tham số theo dạng `ten_tham_so = {ten}` (các biến: `{ten}`, `{sdt}`, `{nhu_cau}`, `{cong_ty}`, `{ma_lead}`, `{ngay}`, `{sale}`).
- **Báo lead mới cho sale** được chia lead: nhập số Zalo của từng sale ở **📈 Chuyển đổi → Sale**.
- Lead rác / trùng không gửi; mỗi lead mỗi loại tin chỉ gửi 1 lần; có nút gửi thử và danh sách lỗi gần đây.

### 💬 Chia khách Zalo cho nhiều sale (trang Khách liên hệ → Zalo sale, `/zalo`)

Mỗi sale có 1 số Zalo công ty cấp. Zalo cá nhân không có API chính thức để đọc tin nhắn, nên Ads Guard đứng ở giữa lúc khách bấm nút Zalo: chọn số Zalo của 1 sale, ghi lại lượt bấm, rồi chuyển khách sang `zalo.me/<số>`.

- **Số Zalo & cách chia**: tên sale (nên trùng tên ở danh sách sale để lead giao đúng người; có nút *Lấy từ danh sách sale*), số Zalo hoặc link `https://zalo.me/…`, bật/tắt, tỉ lệ 1–10, ca riêng (giờ + thứ).
  Cách chia: **lần lượt** · **theo tỉ lệ** (7 ngày gần nhất) · **ai ít khách Zalo nhất hôm nay** · **ngẫu nhiên theo tỉ lệ** · **ưu tiên sale chốt tốt** (tỉ lệ chốt 30 ngày, có làm mượt để người mới vẫn có khách).
  Ưu tiên trước khi chia: khách cũ quay lại → sale cũ (N ngày) · chỉ chia cho số đang trong ca, ngoài ca dồn về 1 số trực hoặc chia cho tất cả · quy tắc theo chiến dịch / từ khóa / trang / nguồn. Nút **Thử chia 20 lượt** xem trước, không ghi gì.
- **Gắn lên website**: website đã gắn `t.js` thì tự động — mọi link `zalo.me/<số điện thoại>` (kể cả nút Zalo nổi) đi qua `/z`. Giữ nguyên 1 link: thêm `data-ag-nozr`; chỉ chia 1 nút: điền "chỉ đổi link có chứa". Link dán tay cho Facebook / mã QR: `<địa chỉ>/z?s=fb`, `?s=qr`… mỗi lượt mở tạo 1 liên hệ Zalo chờ xử lý (không đẩy về Google Ads). Tắt chia thì link vẫn mở số đầu tiên đang bật.
- **Kiểm tra website có đang chia không** (tab Gắn lên website):
  - **🔍 Kiểm tra**: Ads Guard tải trang (chỉ địa chỉ công khai), báo có mã theo dõi của đúng dự án chưa (hoặc đang gắn mã của dự án khác / qua Google Tag Manager), liệt kê từng link Zalo + nút nổi: *sẽ chia* hay *không chia* và vì sao (link nhóm, link OA, `data-ag-nozr`, không chứa chữ đã đặt), cảnh báo plugin chat Zalo / nút mở Zalo bằng JavaScript.
  - **🧪 Chế độ thử**: mở website kèm `#ag-zalo-test` → mỗi nút Zalo có viền + nhãn ✅ / ⚠️, khung thử ở góc trang. Bấm nút chỉ hiện "Lượt thử → tên sale (lý do)" kèm link mở Zalo; không mở Zalo, không tạo liên hệ, không vào báo cáo, bỏ qua "khách cũ → sale cũ" (nên bấm liên tiếp thấy chia lần lượt). Giữ trong tab đến khi bấm *Tắt chế độ thử* (hoặc `#ag-zalo-test-off`).
- **Báo cáo**: theo sale (lượt bấm, tỉ trọng, nghi click ảo, thành khách, chốt, doanh thu, chưa xử lý, thời gian xử lý trung vị), bản đồ **giờ × thứ khách bấm Zalo** + giờ cao điểm, theo chiến dịch / từ khóa, trang khách bấm, lượt chia gần nhất kèm lý do.
- **Hộp liên hệ chờ xử lý** (trang Khách liên hệ) hiện "→ tên sale" cho lượt Zalo; bấm Thành khách / Chốt đơn thì lead tự giao cho sale có số Zalo khách đã nhắn (không phải người bấm).
- **Zalo OA (tuỳ chọn, cho khách có OA)**: nối webhook ở Danh sách chuyển đổi → Xác nhận liên hệ, bật thêm sự kiện `oa_send_*` → tab Zalo OA có giờ khách nhắn thật, số cuộc trò chuyện, tỉ lệ khớp lượt bấm, thời gian OA trả lời, số chưa trả lời.
- **Quảng cáo nhắn tin Zalo của Google ("Message Ads x Zalo")** (tab **Zalo sale → Quảng cáo nhắn tin**): quảng cáo mở thẳng chat Zalo OA nên khách không qua website. Ads Guard nhận tin đầu tiên qua webhook Zalo OA và tìm nguồn theo 3 cách:
  1. mã click Google trong dữ liệu webhook;
  2. mã click trong hồ sơ người dùng Zalo (`dynamic_param`, cần nối Zalo OA API ở tab Zalo OA, đọc ngay sau tin đầu tiên, không lưu ID Zalo);
  3. mã chiến dịch `QC…` trong tin nhắn mở đầu. Mỗi chiến dịch có 1 mã và 1 tin mẫu để chép vào tài sản tin nhắn.

  Tìm được thì tạo liên hệ Zalo (đã nhắn thật) có chiến dịch / từ khoá trong hộp liên hệ chờ xử lý. Liên hệ có mã click thì được đẩy về Google Ads như các chuyển đổi Zalo khác. Tab này hiện số chat theo chiến dịch, thành khách, chốt đơn, số khách mới chưa rõ nguồn, và nhắc đặt mục tiêu "Khách hàng tiềm năng từ tin nhắn" của Google thành phụ để không tính 2 lần. API: `GET /api/zrot/ads`.
- API: `GET /api/zrot?from=&to=` (convert.view), `POST /api/zrot/config`, `POST /api/zrot/simulate` (convert.edit); công khai: `GET /z?sid=&vid=&p=&s=` (giới hạn lượt theo IP).

## 3p. Dự báo cuối tháng & giới hạn khi tự động

- Trang **Tối ưu → Ngân sách**: **dự báo cuối tháng** số lead, chi phí, chi phí mỗi lead (theo tốc độ 7 ngày), so với tháng trước, kèm 3 kịch bản cho những ngày còn lại: giảm 20%, tăng 20%, tăng 50% ngân sách. Trang Khách hàng có dòng dự báo cho từng khách.
- **Quy tắc 9 — Cụm từ lãng phí**: cụm từ tìm kiếm tốn tiền (≥ mức tối thiểu và ≥ 1,5 lần chi phí mỗi chuyển đổi) mà không ra đơn, hoặc chứa từ rác → đề xuất thêm phủ định (mặc định *Chỉ đề xuất*).
- **Giới hạn cho chế độ Tự làm**: tối đa số việc tự làm mỗi ngày (mặc định 5), tổng tăng ngân sách trong ngày tối đa (mặc định 30%), danh sách **chiến dịch không được tự động đụng tới**, và nút **DỪNG KHẨN CẤP** mọi việc tự làm. Việc bị chặn tự chuyển thành chờ duyệt, ghi rõ lý do.
- **Mô phỏng tác động bằng tiền**: mọi đề xuất tạm dừng / đổi ngân sách kèm dòng "📊 Dự kiến": chi phí, chuyển đổi, doanh thu và lãi gộp thay đổi mỗi ngày (dựa trên 14 ngày gần nhất; tăng ngân sách tính chi phí biên đắt hơn trung bình 25%). Ô **Mô phỏng trước khi thay đổi** cho tự thử "nếu dừng / đổi ngân sách chiến dịch này thì sao" (`GET /api/rules/simulate?kind=pause|budget&campaign_id=…&amount=…`).
- **Duyệt 2 cấp cho thay đổi lớn** (tùy chọn): tạm dừng chiến dịch chiếm ≥ X% chi phí, tăng ngân sách ≥ X% tổng ngân sách ngày (hoặc ≥ số tiền đặt), hoặc mọi thay đổi trên chiến dịch trong **vùng bảo vệ** (thương hiệu…) → cần 2 người khác nhau bấm duyệt (web hoặc Telegram), không bao giờ tự làm. Lịch sử ghi rõ "An + Bình".
- **Tự hoàn tác (quy tắc 10)**: N ngày sau khi tăng ngân sách, nếu CPA tăng quá X% so với 7 ngày trước đó và ROAS không tăng → đề xuất (hoặc tự) trả ngân sách về mức cũ. Không đụng nếu ngân sách đã bị đổi tay; mỗi lần tăng chỉ xét 1 lần, kết quả đánh giá hiện ở Lịch sử.

## 3q. 🔎 Cơ hội tối ưu (Google Ads × Search Console × GA4)

Trang **🔎 Cơ hội** (nút trên Dashboard / Tối ưu / Chuyển đổi / Lead) ghép số liệu Google Ads, Search Console, GA4 và dữ liệu website. Chọn khoảng ngày và kỳ so sánh như Google Ads.

- **💡 Cơ hội tuần này**: gom mọi phát hiện, xếp theo tiền tiết kiệm được / khách có thể thêm; lỗi đo lường luôn đứng đầu. Nút **Làm ngay** (thêm từ khóa, hoặc bắt đầu đo trước/sau khi hạ thầu), **Giao việc** (tạo việc cho nhân viên, có link quay lại), **Bỏ qua** (ẩn 30 ngày). **Thứ Hai 9h** gửi 5 cơ hội lớn nhất qua Telegram.
- **🔻 Phễu & thiết bị**: Hiển thị → Click (quảng cáo + tự nhiên) → Vào trang → Khách tiềm năng → Chốt đơn, chi phí mỗi bước, so với kỳ trước; bảng điện thoại / máy tính và theo chiến dịch.
- **🔍 Quảng cáo × SEO**: ① từ khóa đang trả tiền dù đứng top 1–3 tự nhiên (gợi ý hạ thầu, đo tổng click trước/sau 10–14 ngày); ② từ khóa có nhiều người tìm (vị trí 8–30) mà quảng cáo chưa phủ — gợi ý nhóm quảng cáo, kiểu khớp, bấm thêm; ③ cụm từ quảng cáo ra khách nhưng chưa lên top tự nhiên → nên viết nội dung SEO.
- **📄 Trang đích**: theo trang / chiến dịch / từ khóa — tỉ lệ bỏ ngay, đọc kỹ, thời gian, tỉ lệ ra khách, chi phí mỗi khách, điện thoại, tốc độ, cột GA4.
- **📏 Đo lường chuyển đổi**: đối chiếu Google Ads · GA4 · website · lead thật (đếm trùng, thiếu thẻ, lỗi gửi về Ads) + **kiểm tra cài đặt hành động chuyển đổi** (Chính/Phụ, Một lượt/Mọi lượt, thời gian tính, hành động rác như xem trang) kèm từng bước sửa.
- **🧭 Hành trình khách**: đường đi phổ biến trước khi liên hệ, trang khách rời đi nhiều nhất, theo thiết bị.

Cần: kết nối **Search Console** (cho mục Quảng cáo × SEO) và **GA4** (cột thêm) trong Cài đặt. Chi phí theo thiết bị và cài đặt chuyển đổi lấy qua Google Ads API, hoặc **dán lại Google Ads Script bản 10**.

Thêm trong trang Cơ hội:
- **📡 Đa kênh**: nối Facebook Ads / TikTok Ads (dán token trong giao diện) hoặc tải file CSV; so sánh chi phí, khách, chi phí/khách, doanh thu theo kênh; khách đến từ nhiều kênh được chia công theo cách chọn.
- **⭐ Chất lượng khách**: kênh / chiến dịch / từ khóa nào ra khách chốt được, khách rác, lợi nhuận theo biên lãi.
- **Kiểm tra đo lường** (trong 📏): thẻ trên website, gclid, thẻ chuyển đổi, Consent Mode — chỉ chỗ thiếu và cách sửa.

## 3q2. 🏆 SEO — menu cấp 1 (trang `/seo`): Tổng quan · Từ khóa · Trang & nội dung · Kế hoạch nội dung · Kỹ thuật & index · Chấm 200 yếu tố · Quảng cáo × SEO · Đối thủ & AI · Địa phương

Trang **SEO** nằm ngay trên **Chống click ảo** ở menu trái, gồm 3 tab: **🏆 Chấm 200 yếu tố** (`/seo#200-yeu-to`), **📈 Từ khóa** (`/seo#tu-khoa`) và **Quảng cáo × SEO** (`/seo#quang-cao`,
trước ở Số liệu chi tiết). Đường dẫn cũ `/analytics#seo`, `/analytics#seo200`, `/growth#seo` tự chuyển sang đây. Quyền xem: Tối ưu.
Tab mặc định là **Tổng quan** (`/seo#tong-quan`); các tab mới: `#trang`, `#noi-dung`, `#ky-thuat`, `#doi-thu`, `#dia-phuong`.

### Chấm 200 yếu tố

Nhập địa chỉ trang + từ khóa chính (để trống = từ khóa quảng cáo ra nhiều click nhất vào trang đó) → bấm **Chấm 200 yếu tố** (30–90 giây).

- **Danh mục 200 yếu tố** chia 10 nhóm: tên miền (10), nội dung trên trang (52), kỹ thuật & tốc độ (24), toàn website (19), backlink (30), tương tác người dùng (11),
  thuật toán đặc biệt (17), thương hiệu (12), spam trên trang (15), spam ngoài trang (10). Mỗi yếu tố có trọng số 1–3 và cách tối ưu cụ thể.
- **131 yếu tố tự đo**: title / mô tả / H1–H3 / mật độ & vị trí từ khóa (so khớp không dấu), canonical, noindex, robots.txt, sitemap, alt / kích thước / WebP / lazy-load ảnh,
  dữ liệu có cấu trúc (LocalBusiness, Organization, Breadcrumb, FAQ, Product, Video), Open Graph, HTTPS, http→https 301, HSTS, www / không www, số lần chuyển hướng, mã 404 thật,
  nén, cache, CDN, PageSpeed điện thoại (hiệu năng, SEO, truy cập, LCP / CLS / TBT / FCP), 5 trang mẫu (title / mô tả trùng, trang mỏng, viewport), link nội bộ hỏng,
  so nội dung trả cho Googlebot với người dùng (cloaking), chữ ẩn, chuyển hướng lén, website bị hack chèn cờ bạc, Search Console (CTR, vị trí, xu hướng, từ khóa top 10, tìm thương hiệu),
  GA4 (tương tác, thời gian, số trang), giám sát website (uptime), logo Bộ Công Thương, MST / giấy phép, Fanpage / Zalo / YouTube.
- **69 yếu tố tự đánh giá** (backlink, lịch sử tên miền, ý định tìm kiếm, nội dung hữu ích, spam ngoài trang…): chọn Đạt / Cần cải thiện / Chưa đạt / Không áp dụng ngay trong bảng;
  lưu theo dự án, áp dụng cho mọi lần chấm.
- **Điểm** = tổng trọng số đạt (cần cải thiện tính nửa) / tổng trọng số đã có kết quả; kèm **độ phủ** (bao nhiêu % trọng số đã đánh giá), điểm từng nhóm, điểm riêng phần tự đo.
- **Việc nên làm trước**: 10 yếu tố mất nhiều điểm nhất; lỗi chặn Google (noindex, robots.txt chặn, trang lỗi, bị hack) luôn lên đầu.
- Có API key Claude → AI viết sẵn title, meta description, H1, dàn ý H2, ý còn thiếu, câu hỏi nên trả lời (chỉ gửi nội dung công khai của trang).
- API: `GET /api/growth/seo200[?id=]`, `POST /api/growth/seo200/run { url, keyword }`, `POST /api/growth/seo200/manual { id, status, note }` (quyền xem: Tối ưu; chấm / tự đánh giá: Thao tác Google Ads).
  Chỉ chấm trang công khai (chặn localhost / IP nội bộ). Mã: `src/seo200.js`, `public/parts/seo200.js`.
- **So với lần chấm trước**: điểm tăng / giảm, yếu tố đã sửa được và yếu tố mới bị lỗi (trọng số cao lên đầu), biểu đồ điểm qua các lần chấm.
- **So với đối thủ**: nhập trang đối thủ (tên miền khác) → chấm trang đó (không AI, không vào lịch sử), dùng lại lần chấm của mình trong 24 giờ;
  bảng điểm từng nhóm, số chữ, tốc độ, schema, H2 và danh sách "Đối thủ hơn bạn ở" / "Bạn hơn đối thủ ở".
- **Giao việc**: mỗi việc nên làm có nút giao cho nhân viên (vào 📋 Việc cần làm). Lỗi nặng (trọng số ≥ 3) của lần chấm mới nhất tự hiện ở Cơ hội / Việc cần làm.
- **Theo dõi trang** (tối đa 5): tự chấm lại hằng tuần. API: `POST /api/growth/seo200/compare { url, competitor, keyword }`, `POST /api/growth/seo200/monitor { url, keyword, on }`.

### 📈 Từ khóa (cần kết nối Search Console)

- Tổng click, lượt hiển thị, CTR, vị trí trung bình, số từ khóa top 3 / top 10 — so với kỳ trước cùng độ dài.
- **4 nhóm cơ hội**: sắp lên top (vị trí 3–20, ước tính click/tháng thêm nếu lên top 3 / top 8), CTR thấp so với vị trí (dưới ½ CTR thường gặp → sửa title / mô tả),
  đang tụt hạng (tụt ≥ 3 bậc), từ khóa mới xuất hiện. Mỗi dòng có nút **Theo dõi** và **Giao việc**; các cơ hội lớn tự vào Cơ hội / Việc cần làm.
- **Từ khóa theo dõi** (tối đa 100): vị trí trung bình 7 ngày, thay đổi so với 7 ngày trước, vị trí tốt nhất 90 ngày, biểu đồ nhỏ.
- **Báo cáo SEO hằng tuần qua Telegram** (thứ Năm 9h, bật / tắt trong tab, nút "Gửi báo cáo ngay"): chấm lại các trang theo dõi, từ khóa theo dõi lên / xuống ≥ 3 bậc, cơ hội lớn nhất.
- API: `GET /api/growth/seokw`, `POST /api/growth/seokw/track|untrack { query }`, `POST /api/growth/seo/settings { weekly }`, `POST /api/growth/seo/report`.
  Mã: `src/seokw.js`, `public/parts/seokw.js`.

### 💰 Tổng quan (`/seo#tong-quan`)

- **Giá trị tiền của SEO** = click tự nhiên × giá mỗi click nếu mua bằng quảng cáo: giá thật của đúng cụm từ trong cụm từ tìm kiếm quảng cáo 90 ngày,
  không có thì CPC trung bình chiến dịch Tìm kiếm (hoặc Sếp tự nhập). Không tính từ khóa thương hiệu (tự lấy từ tên miền, sửa được); click Google ẩn từ khóa tính theo giá trung bình.
- Khách liên hệ / đơn chốt / doanh thu đến từ Google tự nhiên (mã theo dõi Ads Guard), phiên GA4 "Organic Search", **khách đến từ công cụ AI** (ChatGPT, Gemini, Perplexity, Copilot, Claude…).
- Ô "Việc SEO nên làm" đếm việc ở các tab khác (bấm để chuyển tab) + cảnh báo gần đây.

### 🔀 Nhiều trang tranh cùng từ khóa (tab Từ khóa)

Từ khóa có ≥ 2 trang cùng hiện trên Google (mỗi trang ≥ 10% lượt hiển thị), lấy từ số liệu trang × từ khóa 28 ngày. Gợi ý: trang thẻ / danh mục tranh chỗ → noindex;
đã có trang chính (≥ 80% click) → đổi trọng tâm trang phụ + đặt link về trang chính; ngang nhau → gộp + chuyển hướng 301. Nút Giao việc / Đã xử lý / Bỏ qua.

### 📄 Trang & nội dung (`/seo#trang`)

- **Trang đang mất lượt truy cập**: so 28 ngày gần nhất với 28 ngày trước và cùng kỳ 3 tháng trước, trang mất ≥ 30% click; lý do (chưa index, biến mất, tụt hạng, ít người tìm, ít người bấm)
  và việc nên làm. **Bài lâu chưa cập nhật** (theo ngày cập nhật trong sitemap > 1 năm) mà vẫn nhiều người thấy.
- **Viết lại title & mô tả**: trang ở top 10 có CTR < 60% mức thường gặp → "Gợi ý" (có API key Claude: AI đọc trang viết 3 title + 3 mô tả; không có: mẫu có sẵn) → chọn / sửa →
  "Đã sửa trên web" ghi mốc → lượt đồng bộ tự đo CTR, click/ngày, vị trí từ ngày thứ 3 sau khi sửa (cần ≥ 14 ngày, tối đa 28) để so trước / sau.
- **Liên kết nội bộ**: trang vị trí 4–15 + trang cùng chủ đề nên đặt link về (chữ gắn link = từ khóa chính); nút Kiểm tra đọc trang nguồn xem đã có link chưa.

### 🗓️ Kế hoạch nội dung (`/seo#noi-dung`)

Ý tưởng bài viết từ số liệu (cụm từ quảng cáo ra khách nhưng chưa lên top tự nhiên, từ khóa mới, từ khóa trang 2) hoặc tự thêm → **xếp lịch** N bài / tuần →
**Lập dàn ý** (title SEO, mô tả, đường dẫn, độ dài, H1, các H2 + ý, câu hỏi thường gặp, link nội bộ tới trang có sẵn, lời kêu gọi; AI nếu có API key) → Sao chép / Giao việc viết →
trạng thái Ý tưởng / Đã lên lịch / Đang viết / Đã đăng + link bài để xem click, vị trí.

### 🗂️ Kỹ thuật & index (`/seo#ky-thuat`)

- Tình trạng index (URL Inspection API, 40 trang / 6 giờ — nay gồm cả trang trong sitemap chưa từng hiện trên Google), kiểm tra 1 trang bất kỳ hoặc 10 trang chưa hiện,
  sitemap đã gửi (lỗi, cảnh báo, lần Google tải), kiểu hiển thị đặc biệt.
- **Cảnh báo tức thì qua Telegram** (bật / tắt ở đây): trang chính (10 trang nhiều click nhất, trang đang theo dõi, bài vừa đăng) bị lỗi ≥ 400 / gắn noindex (kiểm 6 giờ / lần),
  trang mất index, từ khóa top (theo dõi + 20 từ khóa nhiều click) rơi khỏi top 10, click tự nhiên 3 ngày gần nhất < 60% cùng thứ 4 tuần trước. Mỗi vấn đề báo 1 lần.

### 🥊 Đối thủ & AI (`/seo#doi-thu`) — cần tài khoản API [DataForSEO](https://dataforseo.com) (trả theo lượt)

- Vị trí thật trên Google (điện thoại / máy tính, Việt Nam, tiếng Việt) của mình và tối đa 5 đối thủ cho các từ khóa đang theo dõi, top 3 kết quả, đối thủ vừa vượt mình.
- **Google AI Overview**: từ khóa nào có hộp AI, có trích dẫn website mình không, website nào được trích dẫn nhiều nhất; từ khóa top 10 mà AI không trích dẫn.
- **Backlink**: số tên miền trỏ link, backlink mới / mất 30 ngày (dofollow), so với đối thủ.
- Tự chạy thứ Hai 7h + báo Telegram (tắt được). Chi phí theo tháng hiện trong phần cài đặt. Mật khẩu API mã hoá trong CSDL.

### 📍 Địa phương (`/seo#dia-phuong`) — Google Business Profile

Bấm **Cấp quyền Google Business Profile** (thêm quyền `business.manage` vào đăng nhập Google — chỉ xin khi bấm), bật My Business Account Management API,
My Business Business Information API, Business Profile Performance API trong Google Cloud → **Tìm địa điểm** → chọn. Đồng bộ 12 giờ / lần: lượt hiển thị trên Tìm kiếm / Maps,
bấm gọi, vào web, hỏi đường, nhắn tin (60 ngày), từ khóa khách gõ rồi thấy doanh nghiệp, đánh giá (báo Telegram đánh giá mới ≤ 3 sao), trả lời đánh giá ngay trong Ads Guard (có câu mẫu).

API (`/api/growth/seo/…`): GET `overview | cannibal | pages | content | tech | rivals | serp-history?q= | local`; POST `value-settings`, `cannibal/state`, `rewrite/suggest|apply|drop`,
`links/check`, `idea`, `brief`, `brief/update`, `schedule`, `alerts/settings`, `alerts/run`, `inspect`, `serp/settings`, `serp/run`, `backlinks/run`, `local/locations|set|sync|reply`.
Mã: `src/seoplus.js`, `src/seoserp.js`, `src/seolocal.js`, `public/parts/seoplus.js`.

## 3r. 💼 Kinh doanh (theo từng khách)

Nút **💼 Kinh doanh** trên Dashboard / Tối ưu / Chuyển đổi / Cơ hội.

- **🎯 Mục tiêu**: đặt số khách, chi phí/khách, doanh thu, ROAS mỗi tháng → thanh tiến độ, dự báo cuối tháng, cảnh báo khi lệch.
- **💰 Lợi nhuận**: doanh thu – chi phí quảng cáo – giá vốn (theo biên lãi đặt trong Cài đặt của mục này), theo chiến dịch.
- **📊 Chia ngân sách**: gợi ý dời tiền từ chiến dịch đắt sang chiến dịch rẻ; bấm **Áp dụng** sẽ tạo đề xuất chờ duyệt (không đổi thẳng).
- **📅 Mùa vụ**: tháng nào đông khách / vắng khách dựa trên lịch sử, gợi ý tăng/giảm ngân sách trước mùa.
- **🧪 Thí nghiệm**: ghi giả thuyết, thời gian, chỉ số; hệ thống so trước/sau và nhóm đối chứng, kết luận thắng/thua.
- **🗺 Kế hoạch 90 ngày**: tạo theo quy tắc, hoặc bằng AI nếu đã nhập khóa AI; bấm **Tạo việc** để giao cho nhân viên kèm hạn chót.

- **Hành trình theo chiến dịch** (tab Lợi nhuận thật): click → vào web (không tính phiên nghi ảo) → khách tiềm năng → đơn chốt → doanh thu, kèm chi phí/khách, chi phí/đơn, ROAS, lãi gộp − quảng cáo và số ngày chốt trung bình; báo số khách có mã click nhưng chưa gắn được chiến dịch.
- **Cohort hoàn vốn**: khách tiềm năng mỗi tháng (6 tháng) mang về lãi gộp cộng dồn sau 0, 1, 2… tháng và tháng nào thì hoàn vốn chi phí quảng cáo (+ phí agency) của tháng đó. API: `GET /api/biz/attribution`.

## 3r9. 📊 Phân tích chỉ số (menu Chuyển đổi → Phân tích chỉ số, trang `/analytics`)

Một trang gom mọi chỉ số chuyển đổi, chọn khoảng ngày như Google Ads và so với kỳ trước (▲▼ xanh = tốt, đỏ = xấu). Mỗi số ghi rõ nguồn: **Google Ads** hay **Website** (Ads Guard).
- **Thẻ chỉ số:** hiển thị, click, CTR, CPC, CPM, chi phí, lượt chuyển đổi, tỷ lệ chuyển đổi, CPA, ROAS, click không hợp lệ (Google); chuyển đổi web sạch, khách tiềm năng, chi phí / khách (website).
- **Theo ngày:** biểu đồ (chi phí & chuyển đổi / hiển thị & click / CPA & CPC / CTR & tỷ lệ chuyển đổi) + bảng.
- **Chiến dịch · Từ khóa · Cụm từ tìm kiếm · Thiết bị · Khu vực:** đủ cột hiển thị, click, CTR, CPC, CPM, chi phí, chuyển đổi, tỷ lệ, CPA, cộng lượt vào web / chuyển đổi web / khách (từ khóa khách đã bấm, qua gclid). Từ khóa có Điểm chất lượng.
- **Trình duyệt & hệ điều hành (user agent):** Chrome, Safari, Cốc Cốc, trình duyệt trong app Zalo / Facebook / TikTok…, iOS / Android / Windows — lượt vào, chuyển đổi, tỷ lệ, thời gian ở lại, % nghi click ảo.
- **Giờ & thứ:** thứ trong tuần (Google, chính xác); giờ trong ngày (website, chi phí theo giờ là ước tính bằng cách chia chi phí ngày theo lượt vào); bản đồ nhiệt thứ × giờ.
- **Trang đích:** lượt vào, chuyển đổi, tỷ lệ, thời gian ở lại, % nghi click ảo.
- **💡 Ý tưởng tối ưu** tự sinh: CPC / CPA / CPM tăng, CTR giảm, thiết bị tốn tiền không ra chuyển đổi hoặc CPA gấp đôi, khung giờ tốn tiền không chuyển đổi, giờ vàng, thứ có CPA cao, cụm từ cần phủ định, cụm từ nên thêm thành từ khóa, từ khóa tốn ≥ 1 CPA chưa ra chuyển đổi, Điểm chất lượng thấp, trình duyệt nhiều click ảo, nhiều lượt vào trong app, trang đích tỷ lệ thấp, mất đo lường.
- **Chặn cụm từ tìm kiếm (tab Cụm từ tìm kiếm):** nút ⛔ Chặn trên từng dòng, hoặc tích chọn nhiều dòng (có nút "Chọn cụm tốn tiền, 0 chuyển đổi") → chọn dạng khớp **Cụm từ** (PHRASE: chặn tìm kiếm chứa cụm, đúng thứ tự) / **Chính xác** (EXACT: chỉ đúng nguyên cụm) / **Mở rộng** (BROAD: chứa đủ các từ, bất kỳ thứ tự), phạm vi chiến dịch của cụm hoặc tất cả chiến dịch Search. Sửa/rút gọn được từ khóa trước khi chặn; hộp thoại cho xem trước sẽ chặn bao nhiêu cụm, tốn bao nhiêu và cảnh báo nếu chặn nhầm cụm đang ra chuyển đổi. Đẩy qua `POST /api/negatives` (Google Ads API ngay, hoặc Ads Script lần chạy tới); mỗi dòng hiện trạng thái Đã chặn / Chờ đẩy / Đẩy lỗi (đẩy lỗi thì chặn lại để thử lần nữa). Cần quyền `ads.edit`.
- **Thêm cụm từ thành từ khóa (cùng tab):** nút ➕ Thêm trên từng dòng, hoặc tích chọn nhiều dòng (nút "Chọn cụm ra chuyển đổi, chưa là từ khóa") → chọn dạng khớp Cụm từ / Chính xác / Mở rộng; một cụm thì sửa được chữ và chọn nhóm quảng cáo (mặc định nhóm khách đã tìm ra cụm), nhiều cụm thì mỗi cụm vào nhóm của chính nó (tối đa 50 một lần). Đi qua hàng chờ thay đổi (`POST /api/growth/add-keyword`, `rule: 'term'`): Google Ads API thêm ngay, hoặc Ads Script bản 7+ lần chạy tới; cảnh báo nếu cụm đang bị phủ định. Mỗi dòng hiện Đã là từ khóa / Chờ thêm / Đã thêm / Đề xuất chờ duyệt / Thêm lỗi (lỗi thì thêm lại được).
- Tải Excel theo bảng đang xem. API: `GET /api/analytics?from=&to=&cmp=prev|year|none`, `GET /api/analytics.csv?dim=campaigns|keywords|terms|devices|daily|weekdays|geo`.

## 3s0. 🛰️ Superadmin & Tổng quan hệ thống (trang `/platform`)

**Vai trò Superadmin (quản trị hệ thống):** chỉ Chủ agency cấp được (Tài khoản & nhân viên → thêm nhân viên → chọn Superadmin). Superadmin luôn thấy **mọi dự án** (khách thuê phần mềm, khách agency, website chính, cả dự án thêm sau), làm được mọi việc trong từng dự án; không quản lý nhân viên, sao lưu, phí dịch vụ, bán phần mềm. Chủ agency cũng có trang này.

**Trang Tổng quan hệ thống** (menu Agency → Điều hành → Tổng quan hệ thống):
- Thẻ tổng: số dự án / đang chi tiền, thành viên thuê (trả phí / dùng thử / hết hạn), chi hôm nay + ngân sách/ngày, chi 7 ngày (so tuần trước), chi 30 ngày, khách 30 ngày + chi phí/khách, số dự án cần xử lý gấp, khách chờ gọi.
- **Theo thành viên:** mỗi khách thuê phần mềm (công ty, người liên hệ, gói, trạng thái + số ngày còn lại), khách agency gom chung; số dự án, chi 7 / 30 ngày, khách, chi phí/khách, số lỗi.
- **Tất cả dự án:** chi hôm nay / 7 ngày (xu hướng) / 30 ngày, ngân sách/ngày, chuyển đổi Google, khách thật, chi phí/khách, click không hợp lệ; tìm kiếm, lọc theo loại / chỉ dự án cần xử lý / đang chi tiền, sắp xếp; bấm tên để mở dự án tối ưu ngay; tải CSV.
- **Tín hiệu cần tối ưu** (dự án lỗi nặng lên đầu): chi tiền 7 ngày không ra khách, website không ghi nhận click quảng cáo (mất đo lường), chi phí/khách tăng > 40%, hôm nay chi gấp > 2,2 lần trung bình, chi tiêu tụt > 70% (dừng / hết ngân sách / lỗi thẻ), click không hợp lệ > 12%, > 20% lượt vào nghi click ảo, số liệu Google Ads chưa đồng bộ > 2 ngày, ≥ 3 khách chờ gọi quá 2 giờ, gói thuê hết hạn / sắp hết.

API (chỉ đọc): `GET /api/platform?q=&kind=saas|agency|root&only=issues|spend`, `GET /api/platform.csv`.

## 3s. 👔 Điều hành (chủ & quản lý)

Trang **👔 Điều hành** (nút trên trang Khách hàng):

- **📊 Tổng quan**: toàn agency — số khách, chi tiêu, khách tiềm năng, phí tháng, công nợ, khách lệch mục tiêu, việc quá hạn.
- **🧪 Độ tin cậy dữ liệu**: mỗi khách có mức **Tốt / Cũ / Thiếu một phần / Lỗi** theo từng nguồn (Google Ads, Website & lead/cuộc gọi bắt buộc; GA4, Search Console, đẩy chuyển đổi khi đã cài), thời điểm cập nhật theo giờ Việt Nam, lý do và nút mở đúng trang sửa. Bấm **Giao việc** để tạo việc cho người phụ trách (bấm nhiều lần không tạo trùng); hệ thống không tự sửa hay tự bật dữ liệu lead. Các tổng chi phí / khách tiềm năng / chi phí mỗi khách chỉ tính trên khách có dữ liệu đủ điều kiện, kèm số khách bị loại. Quản lý xem được trạng thái dữ liệu nhưng không thấy phí, công nợ, đơn giá giờ.
- **🚨 Khách sắp bỏ**: chấm điểm rủi ro (khách giảm, chi phí/khách tăng, chi tiền mà không ra khách, nợ trễ, khách không đăng nhập cổng, yêu cầu tồn đọng...) kèm việc nên làm.
- **💰 Lãi lỗ theo khách** (chỉ chủ): phí dịch vụ – giờ công × đơn giá; báo khách đang lỗ hoặc lãi mỏng. Đặt đơn giá giờ chung hoặc theo từng người.
- **🧑‍💼 Nhân viên**: tỉ lệ làm đúng hạn, việc quá hạn, mục tiêu của khách mình phụ trách, tốc độ sale gọi lại khách.
- **📚 Bài học ngành**: gom theo ngành — trang đích có gì thì ra khách tốt hơn, mẫu quảng cáo thắng, cụm từ khóa hiệu quả (ẩn tên khách).
- **📨 Bản tin thứ Hai**: tóm tắt tuần gửi email / Telegram cho chủ (bấm **Gửi thử**).
- **🖥 Họp tháng**: mỗi khách có link trang trình chiếu 5 slide (kết quả, so tháng trước, việc đã làm, kế hoạch) — mở trên máy chiếu hoặc in PDF; cũng có trong cổng khách.

Nhân viên **ghi giờ** ở trang 📋 Việc cần làm (nút ⏱ Ghi giờ ở mỗi việc, nhập phút hoặc "1.5h").

## 3t. 🔒 Dữ liệu cá nhân (Cài đặt → Dữ liệu cá nhân)

- Tự xóa dữ liệu cũ sau số tháng chọn (mặc định 13 tháng); tùy chọn ẩn số điện thoại/email của khách tiềm năng cũ.
- Tìm và **xóa toàn bộ dữ liệu của một người** theo số điện thoại/email khi họ yêu cầu (phải gõ `XOA` để xác nhận).
- Nhật ký ai đã xem / xuất danh sách khách.
- Bản sao lưu không chứa mật khẩu và token (Google, Facebook, TikTok, AI...).
- **Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15** (hiệu lực 01/01/2026) yêu cầu có đồng ý trước khi theo dõi khách để quảng cáo. Cách nhanh nhất: chọn **Hiện banner đồng ý có sẵn của Ads Guard**. t.js tự hiện banner tiếng Việt với 2 nút Từ chối / Đồng ý ngang nhau, không chọn sẵn, có link Chính sách bảo mật; website không cần sửa gì. Đổi lời xin đồng ý thì khách cũ được hỏi lại. Thêm link ở chân trang để khách đổi ý: `<a href="#" onclick="adsGuard('consentBanner');return false">Cài đặt cookie</a>`.
- **Nhật ký đồng ý:** mỗi lần khách bấm Đồng ý / Từ chối được lưu kèm thời điểm, nội dung khách đã thấy và IP rút gọn; giữ ít nhất 3 năm, xoá khi khách yêu cầu xoá dữ liệu. Tải CSV ở Cài đặt → Dữ liệu cá nhân để chứng minh khi được hỏi (Nghị định 356/2025). Website chưa xin đồng ý thì Việc cần làm có cảnh báo.
- **Đồng ý theo dõi (consent):** `Tắt` (mặc định) / `Banner có sẵn` / `Theo Google Consent Mode` (đọc `ad_storage`/`analytics_storage` trong `dataLayer`) / `Bắt buộc` (website gọi `adsGuard('consent', true)` khi khách bấm đồng ý). Chưa có đồng ý thì t.js **không lấy dấu vân tay thiết bị và không đọc form**, chỉ đếm lượt xem/click.
- **Danh sách trường form được phép:** chỉ gửi về các trường có tên trong danh sách (tối đa 30, phân cách dấu phẩy); gõ `-` để không gửi trường nào ngoài số điện thoại/email.
- Xóa dữ liệu cũ chạy mỗi giờ, riêng cho từng khách hàng (workspace), gồm cả số điện thoại xoay vòng đã hết hạn.

### 🔐 Bảo mật

- **Mã hóa bí mật trong DB:** token Google/Facebook/TikTok/Zalo, Telegram bot, SMTP, khóa VNPay/MoMo, khóa AI... lưu dạng `enc:v1:` (AES-256-GCM). Khóa lấy từ biến `SECRETS_KEY`; nếu không đặt, tự tạo file `.secrets.key` (quyền 600) cạnh file DB. Dữ liệu cũ dạng chữ thường tự mã hóa khi khởi động; đổi sang `SECRETS_KEY` thì dữ liệu mã hóa bằng file key cũ tự chuyển sang khóa mới. **Mất khóa = phải nhập lại các token.**
- **Header bảo mật:** CSP, `X-Frame-Options`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, HSTS (khi chạy HTTPS). Cookie đăng nhập `HttpOnly; SameSite=Lax` (+ `Secure` qua HTTPS).
- **Đăng xuất mọi nơi:** `POST /api/users/revoke-all` đổi khóa phiên, mọi thiết bị phải đăng nhập lại (người bấm giữ phiên). `POST /api/users/:id/revoke` đăng xuất một nhân viên. Đổi mật khẩu chủ tài khoản cũng hủy các phiên cũ.
- **Ký webhook (tùy chọn):** bật cho webhook cuộc gọi / doanh thu bằng `POST /api/hook-signing {hook:"calls"|"revenue", on:true}` → nhận secret (hiện 1 lần). Bên gửi phải kèm `X-AG-Timestamp` (giây unix, lệch tối đa 5 phút) và `X-AG-Signature: sha256=<hex HMAC-SHA256(secret, "<timestamp>.<body>")>` (GET thì body là query string). Chữ ký sai/cũ/gửi lại → 401.

## 3u. 📐 Chỉ số Digital Marketing (theo từng khách)

Nút **📐 Chỉ số** (80 chỉ số) trên Dashboard / Tối ưu / Chuyển đổi / Cơ hội / Kinh doanh. Chọn khoảng ngày và kỳ so sánh như Google Ads; nút **⬇️ Excel** tải bảng về máy.

- **📊 Bảng chỉ số**: gần 50 chỉ số chia theo phễu — **Tiếp cận** (hiển thị, CPM, tỉ lệ hiển thị, mất do ngân sách / thứ hạng, SEO), **Thu hút** (CTR, CPC, lượt vào web, click về tới web, thoát nhanh, tương tác GA4, click ảo), **Chuyển đổi** (khách, tỉ lệ ra khách, CPL, Google đếm so với khách thật, lead rác, điền form), **Bán hàng** (thời gian gọi lại, % gọi trong 15 phút, tỉ lệ chốt, chi phí/đơn, giá trị đơn, số ngày chốt), **Doanh thu & lợi nhuận** (ROAS, POAS, lãi sau quảng cáo, MER mọi kênh, LTV, LTV ÷ CAC), **Sức khỏe kỹ thuật** (website hoạt động, tốc độ, quảng cáo bị từ chối, link lỗi, lỗi gửi chuyển đổi). Mỗi thẻ có: số kỳ này, ▲▼ so kỳ trước (xanh = tốt hơn), mục tiêu, đường xu hướng 8 tuần, nút ⓘ giải thích. **Điểm sức khỏe marketing** (0–100) và danh sách **Cần chú ý**.
- **🌳 Vì sao tăng / giảm**: tách kết quả thành các chỉ số tạo nên nó (Khách = Hiển thị × CTR × Tỉ lệ ra khách; Chi phí/khách = Giá click ÷ Tỉ lệ ra khách; Doanh thu = Khách × Tỉ lệ chốt × Giá trị đơn) để biết nguyên nhân chính và việc nên làm.
- **🎯 Mục tiêu & cảnh báo**: ghim tối đa 12 chỉ số, tự đặt mức thấp nhất / cao nhất cho từng chỉ số (để trống = mức khuyến nghị hoặc mục tiêu tháng ở 💼 Kinh doanh). Bật **báo Telegram 9h sáng** khi chỉ số ghim / có mục tiêu / lỗi kỹ thuật chưa đạt (7 ngày qua).
- **📖 Giải thích chỉ số**: từ điển — là gì, cách tính, bao nhiêu là tốt, làm sao cải thiện, cần nối dữ liệu gì.

Chỉ số chưa có dữ liệu sẽ ghi rõ cần kết nối gì (Search Console, GA4, tổng đài, sale cập nhật trạng thái lead...). Biên lãi và số lần mua lại lấy từ 💼 Kinh doanh.

Nâng cấp thêm:
- **Chỉ số mới**: tỉ lệ hiện ở vị trí số 1, **thị phần hiển thị so với đối thủ** (từ thông tin đấu giá), **lượt tìm tên thương hiệu** (độ nhận biết), **% chi phí cho từ khóa thương hiệu**, số trang mỗi lượt, **khách quay lại web**, **tỉ lệ nghe máy**, **tỉ lệ chốt của khách kỳ này**, **chi phí mỗi khách mọi kênh**. Nhập tên thương hiệu ở tab 🎯 Mục tiêu.
- **⚡ Biến động bất thường**: tuần gần nhất (đến hết hôm qua) lệch mạnh so với 7 tuần trước (≥ 2 độ lệch chuẩn) → gắn nhãn trên thẻ và liệt kê đầu trang; dao động bình thường thì không báo.
- **🏁 So với ngành**: thẻ CPC, CTR, tỉ lệ ra khách, CPL, tỉ lệ chốt, click ảo hiện trung vị các khách cùng ngành trong agency (cần ≥ 3 khách, không lộ số riêng của ai).
- **🧩 Theo chiến dịch / thiết bị / kênh**: bảng đủ chỉ số cho từng phần, tô xanh/đỏ chỗ lệch ≥ 30% so với trung bình, gợi ý giảm/tăng ngân sách; cảnh báo khi phần lớn khách chưa gắn được nguồn.
- **👔 Điều hành → 📐 Chỉ số mọi khách**: ma trận điểm sức khỏe + 9 chỉ số cốt lõi của mọi khách, khách yếu nhất lên đầu.
- **Cổng khách hàng** hiện các chỉ số ghim (30 ngày, so với 30 ngày trước, có mục tiêu).

**🔬 Tối ưu chuyển đổi** (tab trong 📐 Chỉ số, hoặc nút "🔬 Nên sửa gì trước" ở 📈 Chuyển đổi) — cho phòng Digital Marketing biết sửa gì trước:
- **Danh sách việc nên làm, xếp theo số khách thêm được mỗi tháng** (quy ra tiền theo chi phí/khách hiện tại): khôi phục bước phễu bị rơi so với kỳ trước, nâng tỉ lệ ra khách trên điện thoại, sửa trang đích yếu, loại cụm từ "tìm hiểu / tìm việc" tốn tiền không ra, giảm thầu khung giờ không ra khách.
- **Phễu trên trang**: Vào trang → Xem kỹ → Tương tác → Để lại thông tin, so kỳ trước, đánh dấu bước rơi nhiều nhất.
- **Điện thoại & máy tính**, **trang đích** (xem kỹ, bấm liên hệ, gửi thông tin, chi phí/khách ước tính, điểm yếu, + khách nếu đạt trung bình).
- **Kênh liên hệ** (form / gọi / Zalo): tỉ lệ hợp lệ, thời gian gọi lại, tỉ lệ chốt, giá trị đơn.
- **Ý định tìm kiếm**: gom cụm từ khách gõ thành thương hiệu / cần gấp / hỏi giá / địa điểm / so sánh / tìm hiểu / tìm việc — chi phí, tỉ lệ chuyển đổi, chi phí/chuyển đổi, đánh giá.
- **Giờ & ngày ra khách** và **hành trình** (liên hệ ngay lần đầu bao nhiêu %, ghé mấy lần, sau bao nhiêu ngày) → gợi ý thời gian remarketing và thời gian tính chuyển đổi trên Google Ads.
- Bảng chỉ số có thêm 5 chỉ số: **tỉ lệ xem kỹ trang, tỉ lệ bấm liên hệ / điền form, điện thoại so với máy tính, click bực bội / 100 lượt vào, khách liên hệ ngay lần đầu ghé**.
- **Nâng cấp thêm:**
  - **📞 Gọi lại nhanh → chốt nhiều hơn**: tỉ lệ chốt theo thời gian sale gọi lại (trong 5 phút, 5–15 phút, 15–60 phút, 1–4 giờ, sau 4 giờ, chưa gọi) và ước tính số đơn / tiền mất vì gọi chậm.
  - **📡 Tín hiệu chuyển đổi cho Google** (chấm điểm /100): khách gọi/Zalo có biết nguồn không, chuyển đổi đã lọc rác gửi về Google, đơn chốt kèm giá trị gửi về Google, Google đếm so với khách thật, thời gian tính chuyển đổi có đủ dài, chiến dịch có đủ chuyển đổi để giá thầu tự động học.
  - **🧮 Mô phỏng**: kéo thanh tỉ lệ ra khách / giá click / ngân sách → khách mỗi tháng, chi phí mỗi khách, so với mục tiêu tháng ở 💼 Kinh doanh (cần tỉ lệ ra khách bao nhiêu để đạt).
  - **📏 Khách đọc tới đâu thì liên hệ**: tỉ lệ ra khách theo độ cuộn trang và thời gian ở lại → nên đặt nút liên hệ ở đâu; cảnh báo khi nhiều khách rời trang trong 10 giây.
  - **🎯 Ý định × trang đích**: cùng nhóm từ khóa, trang nào ra khách tốt hơn → đề xuất đổi URL đích (cần `utm_term={keyword}` trong mẫu theo dõi Google Ads).
  - Phễu đánh dấu **"thay đổi thật"** hoặc **"có thể do ngẫu nhiên"** (kiểm định thống kê) để không sửa vội vì số liệu ít.
  - Bảng chỉ số có thêm: **khách gọi / Zalo không rõ nguồn, đơn chốt đã báo về Google, chuyển đổi Google / tháng** (68 chỉ số).
- **Nâng cấp đợt 3:**
  - **⚡ Tốc độ tải thật → tỉ lệ ra khách**: mã theo dõi đo thời gian nội dung chính hiện ra (LCP) ngay trên máy khách; so tỉ lệ ra khách giữa lượt vào tải nhanh và tải chậm, theo điện thoại và máy tính. Nếu tải chậm làm mất khách thì việc tăng tốc trang được đưa vào danh sách "Nên sửa gì trước".
  - **🧲 Trang giúp ra khách**: khách có xem trang nào (bảng giá, ca thực tế…) thì ra khách gấp bao nhiêu lần → đề xuất dẫn khách tới trang đó từ trang đích.
  - **🚦 Nguồn truy cập & khách quay lại**: tỉ lệ ra khách của quảng cáo Google, tìm kiếm tự nhiên, mạng xã hội, website khác, gõ trực tiếp; khách mới so với khách quay lại (gợi ý remarketing).
  - **📝 Nhật ký sửa trang**: ghi lại mỗi lần sửa trang; hệ thống tự so tỉ lệ ra khách 14 ngày trước và tối đa 14 ngày sau, rồi báo "Tốt lên thật / Xấu đi thật / Chưa thấy khác biệt".
  - **Cảnh báo Telegram** khi tỉ lệ ra khách 7 ngày qua giảm thật (kiểm định thống kê) so với 4 tuần trước, kèm bước phễu rơi nhiều nhất (tối đa 1 lần / 3 ngày).
  - Bảng chỉ số có thêm: **tốc độ tải thật trên máy khách, lượt vào tải chậm trên 4 giây** (70 chỉ số).
- **Nâng cấp đợt 4:**
  - **Trang đích** có thêm tỉ lệ khách rác, tỉ lệ chốt và **doanh thu mỗi lượt vào**; đánh dấu trang "nhiều khách rác" / "chưa chốt được" → biết trang nào ra nhiều khách nhưng không ra tiền.
  - **📱 Trang nào kém riêng trên điện thoại**: so tỉ lệ ra khách điện thoại / máy tính cho từng trang; trang kém được đưa vào "Nên sửa gì trước".
  - **📈 Xu hướng 8 tuần**: tỉ lệ ra khách từng tuần + kết luận "đang tăng thật / đang giảm thật / ổn định" (kiểm định thống kê).
  - **🧪 Thử nghiệm A/B cần chạy bao lâu**: số ngày cần để biết chắc phiên bản mới tốt hơn +10% / +20% / +30% / +50%, cho cả website và từng trang đích.
  - **Bản tin Telegram sáng thứ Hai**: 3 việc nên làm trong tuần, kết quả các lần sửa trang, số đơn mất vì gọi chậm, tín hiệu cho Google cần sửa.
  - Bảng chỉ số có thêm: **doanh thu mỗi lượt vào web, chi phí mỗi lượt xem kỹ**.
- **Nâng cấp đợt 5** (mỗi mục là một file riêng trong `src/cro5/` + `public/cro5/`):
  - **📡 Google báo vs khách thật theo chiến dịch**: ghép khách quảng cáo về từng chiến dịch (click cuối + "khách có chạm" 90 ngày), so số Google đếm với khách thật / lead rác / đơn chốt, gộp theo loại (Tìm kiếm, PMax, Hiển thị, YouTube). Kiểm định thống kê và so với phần còn lại của tài khoản → gắn "Google học sai", "Lệch cả tài khoản", "Nhiều lead rác", "Google thiếu tín hiệu", "Thiếu mã click". Có hướng dẫn từng bước đổi mục tiêu chuyển đổi, gợi ý dời ngân sách sang chiến dịch Tìm kiếm tốt nhất, và đưa vào 🔎 Cơ hội (nút Giao việc).
  - **🔤 Kiểu khớp từ khóa**: chính xác / cụm từ / rộng ra khách thật bao nhiêu, chi phí mỗi khách, tỉ lệ rác và thoát ngay (so trong cùng chiến dịch, bỏ từ khóa thương hiệu) → nên thu hẹp hay mở rộng. Danh sách từ khóa rộng tốn tiền + nút **Thêm bản cụm từ** (vào hàng chờ thay đổi).
  - **🌙 Khách liên hệ ngoài giờ**: bao nhiêu khách đến buổi tối / đêm / ngày nghỉ, phải chờ bao lâu mới được gọi, chốt kém hơn bao nhiêu, cuộc gọi nhỡ ngoài giờ → nên bật form "gọi lại sáng mai", xếp người trực hay giảm thầu khung giờ đó.
  - **🎛️ Nút liên hệ nào hiệu quả**: từng nút (gọi, Zalo, Messenger, form, nút nổi) × trang × thiết bị: bao nhiêu lượt bấm / 100 lượt xem, ra khách thật, rác, chốt; bấm gọi có thành cuộc gọi thật không; phát hiện link số điện thoại sai trên trang.
  - **🔁 Bỏ dở form rồi có quay lại không**: trong 7 ngày khách bỏ dở form có liên hệ bằng cách khác, quay lại để lại thông tin, hay không thấy quay lại; dừng ở ô nào, thiết bị nào (có ghi chú về trình duyệt iPhone / Zalo / Facebook xóa cookie sớm).
  - **⏳ Doanh thu khi lead chín**: chu kỳ chốt thật (90% đơn chốt trong N ngày), dự kiến thêm bao nhiêu đơn / doanh thu khi khách của kỳ này chốt xong, ROAS khi chín theo chiến dịch ("Chờ chín" hay "Lỗ thật") → không cắt nhầm chiến dịch mới; danh sách lead "Đã liên hệ" treo quá chu kỳ theo sale / chiến dịch.
  - Bảng chỉ số có thêm 8 chỉ số: chi phí ở chiến dịch Google học sai, chi phí/khách đối sánh rộng, khách ngoài giờ, thời gian chờ ngoài giờ, bấm gọi thành cuộc gọi, khách bỏ dở quay lại, ROAS khi lead chín, lead treo quá chu kỳ (**80 chỉ số**). Bản tin thứ Hai có thêm các dòng tương ứng.

## 3v. 🪄 Dựng chiến dịch chuẩn chuyên gia (trang `/setup`, menu Quảng cáo → Dựng chiến dịch)

Dành cho người mới chạy Google Ads. Làm lần lượt từng bước, mỗi bước tránh 1 lỗi tốn tiền phổ biến. Không có gì được đẩy lên Google Ads nếu chưa bấm nút xác nhận; chiến dịch mới luôn tạo ở trạng thái **Tạm dừng**.

1. **Hồ sơ & ngân sách:** ngành, dịch vụ, khu vực, lợi nhuận mỗi đơn, tỉ lệ chốt → CPA tối đa, CPA mục tiêu, chi phí mỗi khách dự kiến, 3 mức ngân sách/ngày. **Giờ chạy quảng cáo** (giờ + ngày trong tuần); có ≥ 20 khách thì gợi ý khung giờ phủ 90% khách thật.
2. **Đo lường:** mã theo dõi, tự gắn thẻ (GCLID), đẩy chuyển đổi về Ads.
   - **🚦 Chạy thử toàn bộ luồng (go-live)** — làm trước khi nhận khách / bật quảng cáo: bấm "Bắt đầu chạy thử" → mở link thử có `?ag_test=MÃ` → gửi form. Trang tự kiểm từng bước: có lượt vào → chuyển đổi được ghi → không bị chặn nhầm là click ảo / lead rác → thành khách tiềm năng → báo Telegram → giao sale → sẵn sàng đẩy về Google Ads. Đạt thì trang Tất cả khách hàng (mục kiểm tra nhận khách) ghi "Chạy thử: đạt". Nút **Dọn dữ liệu thử** chuyển khách thử sang Rác và không đẩy về Google Ads.
   - **Chất lượng dữ liệu đo lường (30 ngày)**: tỉ lệ click Google Ads về tới web còn mã click; lượt từ quảng cáo bị mất mã (chuyển hướng); tỉ lệ đẩy chuyển đổi thành công (lỗi / kẹt quá 24 giờ, lỗi gần nhất); độ trễ đồng bộ Google Ads; chuyển đổi trùng đã chặn; chênh lệch chuyển đổi Google Ads ↔ website ↔ GA4 (kèm cách hiểu); sự kiện bị từ chối theo lý do (tên miền lạ, quá nhiều sự kiện, dữ liệu hỏng, sai khóa, thiếu phiên, gửi trùng); phiên bản mã t.js (`v` trong mỗi sự kiện — bản cũ vẫn nhận, chỉ cảnh báo khi còn nhiều). Mỗi chuyển đổi đáng ngờ lưu **lý do** (điểm click ảo, IP bị gắn cờ, mã click lạ bị bỏ).
   - **Kiểm tra đo lường hằng ngày** (đầu tab ③, nút "Kiểm tra lại ngay"). Mỗi ngày Ads Guard kiểm 3 việc:
     - Mở trang đích quảng cáo nhiều lượt nhất và xem:
       - còn mã theo dõi t.js **của dự án này** không;
       - có thẻ Google (gtag AW- / GA4 / Tag Manager) không;
       - có khai báo đồng ý cookie khớp chế độ đã chọn ở Dữ liệu cá nhân không: Consent Mode `gtag('consent','default',…)`, công cụ đồng ý cookie, hay `adsGuard('consent', true)`.
     - Đọc tỉ lệ Google Ads nhận chuyển đổi Ads Guard đẩy lên (Google tự báo) kèm lỗi. Mỗi lỗi có giải thích cách sửa.
     - Soát chất lượng dữ liệu 7 ngày.

     Mỗi lỗi thành **1 việc trong Việc cần làm**, kèm cách sửa và nút mở đúng chỗ sửa. API: `GET /api/setup/check`, `POST /api/setup/check`.
3. **Trang đích:** mở trang như khách bấm quảng cáo (kèm mã click thử) → báo trang lỗi, phản hồi chậm, **chuyển hướng làm mất gclid**, thiếu viewport / nút gọi / form / Zalo / H1, tiêu đề không khớp dịch vụ, chưa có mã Ads Guard hoặc thẻ Google. Chỉ mở địa chỉ công khai.
4. **Từ khóa & chiến dịch:** mỗi dịch vụ 1 nhóm, từ khóa theo ý định mua, phủ định theo ngành, mẫu quảng cáo + **chấm điểm Sức mạnh quảng cáo** (ước tính, tự tính lại khi sửa) kèm gợi ý. Lịch chạy được đưa vào chiến dịch / file Google Ads Editor.
5. **Tiện ích:** chú thích, liên kết trang web, đoạn mô tả có cấu trúc, số gọi.
6. **Soát cài đặt:** "bẫy mặc định" (Mạng hiển thị, Đối tác tìm kiếm, vị trí "quan tâm", tự áp dụng đề xuất, đối sánh rộng…) + nút **Sửa giúp**.
7. **Kiểm tra & bật:** chọn chiến dịch đang tạm dừng → soát lần cuối (đo lường, trang đích, mạng, vùng, ngôn ngữ, phủ định, lịch, ngân sách, giá thầu, nhóm có từ khóa + quảng cáo, **quảng cáo bị từ chối / đang chờ duyệt**, tiện ích, thanh toán) → nút **Bật chiến dịch** chỉ mở khi không còn lỗi đỏ. Bật xong, lịch 30 ngày tính từ hôm đó.
8. **Giai đoạn học & giá thầu:** cảnh báo sửa quá nhiều khi đang học; lộ trình chuyển sang CPA / ROAS mục tiêu.
9. **Lịch 30 ngày:** 17 việc theo ngày, tích hoàn thành, nhắc Telegram 9h sáng.
10. **Soát chính sách:** kiểm tra tiêu đề / mô tả trước khi đăng.
11. **Theo dạng chiến dịch:** hướng dẫn dựng & đo chuyển đổi cho Tìm kiếm, Performance Max, Hiển thị, Video/YouTube, Demand Gen, Mua sắm (kèm cài Merchant Center), Thông minh; Ứng dụng và Khách sạn chỉ có hướng dẫn. Mỗi dạng: khi nào dùng / không nên, ngân sách tối thiểu, các bước, chuyển đổi nên đặt CHÍNH / PHỤ, bẫy thường gặp. Dạng đang chạy trong tài khoản xếp lên đầu kèm số liệu (chi phí, chuyển đổi Google, khách thật từ website qua gclid, chi phí / khách thật) và **kiểm tra tự động**: chi tiền mà không có chuyển đổi, tỷ lệ chuyển đổi "nhẹ" (xem trang, tương tác, hành động Maps) — nguy hiểm với PMax / Hiển thị / Demand Gen, Google đếm gấp nhiều lần khách thật, click không hợp lệ cao, tiền vào ứng dụng / game, cụm từ tìm kiếm lãng phí, PMax / Smart chưa liên kết Business Profile, Shopping thiếu giá trị đơn / chưa có chuyển đổi Mua hàng, ROAS. API `GET /api/setup/types?days=30`.

Thuật ngữ (CPA, CTR, CVR, QS, GCLID…) trên mọi trang có dấu **?** nhỏ — rê chuột hoặc chạm để xem giải thích.

Cần Google Ads API: tạo chiến dịch, đẩy tiện ích, đọc cài đặt để soát, "Sửa giúp", kiểm tra & bật chiến dịch. Tài khoản chạy Script dùng file CSV + danh sách tự kiểm tra.

## 3w. 📋 Quản lý chiến dịch + AI tối ưu (trang `/campaigns`, menu Quảng cáo → Quản lý chiến dịch)

- **Danh sách chiến dịch**: ngân sách/ngày (% đã dùng), chi phí, click, chuyển đổi, CPA (so kỳ trước), **lead thật** và **đơn chốt** từ Ads Guard, tỷ lệ hiển thị, đánh giá nhanh (tốt / theo dõi / cần xử lý) theo CPA tối đa ở Dựng chiến dịch → Hồ sơ.
- **Bấm 1 chiến dịch**: chi phí theo ngày, click & lead theo giờ, thiết bị, cụm từ tốn tiền 0 chuyển đổi, cụm từ ra đơn, từ khóa ra lead thật, click nghi ảo, giai đoạn học, việc đang chờ.
- **Thao tác tay**: tạm dừng / bật, đổi ngân sách (có hỏi xác nhận, ghi nhật ký; cần quyền sửa quảng cáo).
- **🤖 AI phân tích & đề xuất**: cần API key Claude (Tối ưu tự động → Trợ lý AI). AI chỉ nhận số liệu tổng hợp, không có tên / SĐT / IP khách. Mỗi đề xuất có nút **Áp dụng** (phủ định cụm từ, đổi ngân sách tối đa ±30%, thêm từ khóa, tạm dừng / bật); không tự phủ định cụm từ đang ra đơn hay từ khóa chính. Đề xuất cần làm tay thì có hướng dẫn. Kết nối bằng Script: thay đổi vào hàng chờ, Script chạy lần tới sẽ thực hiện.

## 3x. 🧠 Kiểm tra kiểu chuyên gia (tự hiện trong "Việc cần làm hôm nay" ở Tổng quan)

Hệ thống tự soi những lỗi người mới hay bỏ sót và ghi rõ cách sửa:
- **Đẩy chuyển đổi về Google thất bại**: Google bắt buộc tài khoản mới dùng **Data Manager API**. Ads Guard tự chuyển sang; chỉ cần vào Kết nối → **Đăng nhập Google lại** để cấp thêm quyền Data Manager (Google hỏi thì bấm **Bật API**). Chuyển đổi lỗi trước đó tự gửi lại (trong 85 ngày).
- **Google đếm chuyển đổi gấp nhiều lần liên hệ thật** (do đặt "xem chỉ đường", "ghé website"… làm chuyển đổi chính) → hiện chi phí thật mỗi liên hệ và cách đặt các hành động đó thành "Phụ".
- **Lợi nhuận nhập có vẻ sai** (CPA tối đa thấp hơn nhiều lần chi phí thật).
- **Chiến dịch bị chặn bởi giới hạn giá thầu CPC tối đa**.
- **Liên hệ từ quảng cáo không được ghi thành khách** → trong Danh sách chuyển đổi, bấm vào lượt gọi / Zalo → nhập tên + SĐT → **Tạo khách** (khách gắn với chiến dịch, từ khóa; chốt đơn thì đẩy được đơn chốt về Google).
- **Trang đích chậm**, **đề xuất chờ duyệt quá lâu**.

Dựng chiến dịch → tính ngân sách giờ dùng **liên hệ thật đo trên website** (nếu có) thay cho chuyển đổi Google. Lịch 30 ngày quá 35 ngày thì việc chưa làm không còn bị tính là "trễ".

## 3y. 🗓 Trợ lý tuần + Điểm sức khỏe tài khoản (trang `/coach`, menu Quảng cáo → Trợ lý tuần)

- **Điểm sức khỏe 0–100**, chia 6 phần: Đo lường 30% · Từ khóa & click ảo 20% · Giá thầu & ngân sách 15% · Quảng cáo 15% · Trang đích 10% · Chăm sóc khách 10%. Mỗi lỗi hệ thống tìm thấy trừ điểm (lỗi gấp −40, cảnh báo −20, gợi ý −10) kèm link sửa. **Còn lỗi gấp thì điểm tối đa 59** (số liệu khác không đáng tin khi đo lường sai). Điểm lưu theo tuần để xem tăng/giảm; Tổng quan hiện chip điểm.
- **Việc tuần này**: danh sách việc chuyên gia làm mỗi thứ Hai (xử lý lỗi gấp, phủ định cụm từ lãng phí, duyệt đề xuất, xem chiến dịch CPA tăng >30%, cập nhật trạng thái khách, kiểm tra quảng cáo, duyệt IP; đầu tháng thêm rà soát tháng + thử mẫu quảng cáo mới). Việc không có gì để làm tự đánh dấu xong. Bật **Nhắc qua Telegram 9 giờ sáng thứ Hai**.
- **Sửa chuyển đổi bằng 1 nút** (Ads nâng cao → Chẩn đoán chuyển đổi): đổi hành động thành "Phụ" hoặc đổi cách đếm sang "Một lần" — có nút **Sửa tất cả**. Cần Google Ads API; không cho hạ hành động chính duy nhất. Google Ads sẽ học lại 1–2 tuần. Hành động Google tự tạo mà API không cho đổi thì hiện cách làm tay.
- **Gợi ý thêm từ khóa chặt hơn**: chỉ gợi ý cụm từ có ≥5 click, CPA không cao hơn trung bình, và bỏ tên công ty/thương hiệu khác. Đề xuất cũ không đạt tự hết hạn.
- MCP có thêm tool `weekly_coach` (điểm + việc tuần).
- **Dùng số liệu khách hàng (lead) để đánh giá** (công tắc ở cuối trang Trợ lý tuần, mặc định **tắt**): khi số lead / trạng thái chốt chưa cập nhật đầy đủ thì để tắt — điểm sức khỏe bỏ phần "Chăm sóc khách", không nhắc cập nhật khách, đánh giá chiến dịch chỉ dựa trên chuyển đổi Google, tính ngân sách không dùng tỷ lệ chốt từ lead, AI không nhận số lead, trang Quản lý chiến dịch ẩn cột lead. Bật lại khi số liệu đã đủ.

## 4. Cách chấm điểm click ảo

Điểm session (cộng dồn): trình duyệt tự động/webdriver (+60), User-Agent bot (+60), IP datacenter/VPN (+40),
click QC rồi thoát < 3s không tương tác (+30) / < 8s (+15), múi giờ ngoài khu vực mục tiêu (+15), thông số thiết bị bất thường (+10).

Điểm IP (24h gần nhất, chỉ xét IP có click quảng cáo) = điểm session tệ nhất +
≥3 / ≥5 / ≥10 click QC (+25 / +45 / +70), click liên tiếp < 2 phút (+15),
cùng thiết bị click từ ≥3 IP — dấu hiệu đổi IP/4G (+30), thời gian ở lại TB < 5s (+15),
**có chuyển đổi hợp lệ (−40)**. IP ≥ `FRAUD_THRESHOLD` (mặc định 60) vào danh sách *Chờ duyệt*.
"Click liên tiếp" tính cả click chỉ có `gbraid` / `wbraid` (iPhone, ứng dụng Google). Mức −40 chỉ áp dụng cho chuyển đổi từ phiên
ở lại ≥ 5 giây và không phải trình duyệt tự động — script gửi sự kiện chuyển đổi giả ngay sau click không né được việc bị chặn.

**Click quảng cáo mọi kênh:** phiên được coi là click quảng cáo (tốn tiền) khi có `gclid` / `gbraid` / `wbraid` (Google), `fbclid` (Facebook/Instagram),
`ttclid` (TikTok), `msclkid` (Microsoft), `twclid` (X) hoặc `utm_medium` trả tiền (`cpc`, `ppc`, `paid`, `cpm`, `display`… — Zalo Ads, Cốc Cốc Ads).
Chấm điểm phiên, chấm điểm IP (số click, click liên tiếp, đổi IP) và quét định kỳ dùng chung một hàm `paidClick()` — click ảo từ Facebook / TikTok cũng bị gom theo IP.

**Thứ tự chấm điểm:** khi nhận sự kiện chuyển đổi, phiên và IP được chấm điểm lại với dữ liệu mới nhất **trước** khi quyết định chuyển đổi có đáng ngờ không
(trước đây chấm sau → bot gửi chuyển đổi ngay sự kiện đầu tiên vẫn được coi là hợp lệ và đẩy về Google Ads).

**Kiểm tra IP / dải IP:** IP sai định dạng không được lưu vào đề xuất chặn, không vào danh sách trắng, và bị từ chối ngay trước khi gửi Google Ads
(chặn theo chiến dịch, cấp tài khoản, Google Ads Script). Dải tự đề xuất phải hẹp hơn hoặc bằng /16 (IPv4) và /48 (IPv6).

**Khóa nhận sự kiện (mỗi khách hàng một khóa):** `t.js` của khách nào được chèn sẵn khóa của khách đó và gửi kèm mọi sự kiện. `/collect` từ chối
(403) sự kiện mang khóa của khách khác; sự kiện không có khóa chỉ được nhận trong 24 giờ đầu sau khi khóa được tạo (trang đang mở / `t.js` cũ trong bộ nhớ đệm),
sau đó bắt buộc. Khóa nằm công khai trong `t.js` nên vẫn cần đặt `ALLOWED_ORIGINS`; khóa chặn thêm việc gửi nhầm / gửi thẳng vào `/collect` mà không tải `t.js`,
và đổi được bất cứ lúc nào (`POST /api/ingest-key/rotate`). Website tự chép `t.js` về máy chủ riêng (không tải từ Ads Guard) sẽ bị từ chối sau 24 giờ — phải tải `t.js` từ Ads Guard.

**Chống ghi trùng:**
- Chuyển đổi mang mã sự kiện (`eid`, do `t.js` tạo) — cùng mã chỉ ghi 1 lần. Website truyền mã đơn: `adsGuard('conversion', 'dat_hang', { value, eventId: 'DH123' })`
  → tải lại trang cảm ơn (kể cả hôm sau) không tính thêm chuyển đổi.
- Webhook Zalo OA: cùng `msg_id` chỉ xử lý 1 lần; khi đã nhập OA secret, tin có thời điểm cũ hơn 30 phút (gửi lại tin cũ) bị bỏ.
- Webhook tổng đài: không có mã cuộc gọi thì tự tạo mã từ số gọi + số nhận + giờ bắt đầu + thời lượng → tổng đài gửi lại không tạo 2 lead.
- Lệnh Google Ads đã duyệt (đổi ngân sách, tạm dừng / bật, thêm từ khoá, mẫu quảng cáo…) được "giữ chỗ" trước khi chạy: lượt đồng bộ, nút duyệt và Telegram
  chạy cùng lúc thì chỉ 1 nơi thực hiện; Google Ads Script nhận mỗi lệnh 1 lần (chưa báo kết quả thì 2 giờ sau mới giao lại).
  Đổi ngân sách / trạng thái mà chiến dịch đã đúng giá trị đó thì không gửi lại. Đẩy chuyển đổi: Google tự bỏ trùng theo mã click + hành động + thời điểm.

**Nhật ký thay đổi chiến dịch** (`GET /api/ads-changes`, quyền xem Tối ưu): mỗi lần đổi ngân sách hoặc tạm dừng / bật chiến dịch ghi 1 dòng **trước** khi gửi
(giá trị cũ → mới, ai duyệt / tự động, lý do, qua API hay Script) và cập nhật **sau** khi có kết quả (thành công / lỗi). Dòng còn "đang chờ" = đã gửi
nhưng chưa biết kết quả → kiểm tra tay trên Google Ads.

**Chống chuyển đổi giả đẩy về Google Ads:** chuyển đổi gửi lên `/collect` kèm `gclid` / `gbraid` / `wbraid` chỉ được giữ mã đó khi mã
đã từng xuất hiện ở một lượt vào từ quảng cáo (hoặc Google Ads đã nhận một chuyển đổi khác của mã này). Mã bịa / mã của người khác bị bỏ,
hệ thống dùng mã của phiên hiện tại (nếu có) → không thể "bơm" chuyển đổi giả làm sai Smart Bidding. `/collect` trả `400` khi dữ liệu không phải JSON object.

**Đồng bộ Google Ads ổn định hơn:** mỗi lần gọi Google có giới hạn thời gian chờ (2 phút; lấy token 30 giây) để một kết nối treo không
chặn mãi các lượt đồng bộ sau. Google báo quá tải (`429` / `RESOURCE_EXHAUSTED`) → chờ rồi thử lại tối đa 2 lần (theo `Retry-After` nếu có).
Lỗi máy chủ tạm thời (`5xx`) / mất mạng chỉ thử lại với lệnh đọc số liệu; lệnh ghi (đẩy chuyển đổi, chặn IP…) không gửi lại để tránh ghi 2 lần.

Khi Sếp bấm **Duyệt chặn**: IP được thêm vào loại trừ IP của mọi campaign Search/Display/Video đang bật
(Google giới hạn 500 IP/campaign, hệ thống tự bỏ qua campaign đã đầy). Performance Max không hỗ trợ loại trừ IP cấp campaign.

**🚫 IP đang chặn trên Google Ads — xem & bỏ chặn** (Dashboard, ngay dưới "IP nghi click ảo"): danh sách mọi IP / dải IP đang bị loại trừ trên các chiến dịch,
kể cả IP thêm tay hoặc do công cụ khác thêm (cột "Ai chặn"), số IP / chiến dịch so với giới hạn 500 của Google (đỏ khi ≥ 450), số click quảng cáo 30 ngày từ IP đó.
Bỏ chặn từng IP hoặc chọn nhiều IP (nút **Chọn IP không còn click 30 ngày** để dọn chỗ), ở mọi chiến dịch hoặc chỉ 1 chiến dịch (chọn ở ô "Mọi chiến dịch").
Dùng Google Ads API thì gỡ ngay; dùng Google Ads Script thì cần **dán lại Script bản 11** — lệnh bỏ chặn được làm trong lần Script chạy tới (tối đa 1 giờ), có thể huỷ khi đang chờ.
Tài khoản lớn (vd. 99 chiến dịch × 500 IP ≈ 50.000 dòng): Script gửi lệnh theo lô 2.000, đọc danh sách 1 lần, chỉ gửi danh sách về khi có thay đổi, và tự dừng sau 20 phút (phần còn lại làm ở lần chạy sau) để không vượt giới hạn 30 phút của Google.
IP bỏ chặn ở mọi chiến dịch chuyển sang tab "Bỏ qua" để hệ thống không tự đề xuất chặn lại (bấm "Xem xét lại" nếu muốn). Ai bấm bỏ chặn được ghi trong nhật ký thao tác.

**🗑 Bỏ chặn tất cả:** nút "Bỏ chặn tất cả N IP" trong thẻ "IP đang chặn trên Google Ads" gỡ hết IP đang chặn trên mọi chiến dịch, hoặc chỉ ở chiến dịch đang chọn trong ô lọc. Không cần chọn từng IP và không giới hạn số lượng: 99 chiến dịch × 500 IP vẫn chỉ là 1 lệnh. Với Google Ads API, IP được gỡ ngay. Với Google Ads Script (cần bản 13), IP được gỡ trong lần chạy tới, theo lô 2.000. Nếu lần chạy đó sắp hết giờ, phần còn lại tự làm tiếp ở lần sau. Lệnh bỏ chặn lẻ đang chờ được gộp vào. Chọn hết hơn 2.000 IP rồi bấm "Bỏ chặn IP đã chọn" cũng tự dùng lệnh này.

**🔄 Tự xoay vòng khi chiến dịch đủ 500 IP (mặc định bật, tắt ở thẻ "IP đang chặn trên Google Ads"):** khi có IP click ảo mới mà chiến dịch đã đủ 500 IP, hệ thống tự gỡ IP cũ nhất — đã chặn từ 14 ngày trước và không có click quảng cáo trong 30 ngày — để có chỗ chặn IP mới. Không gỡ dải IP. IP bị gỡ nếu quay lại click ảo sẽ được phát hiện và chặn lại. Google Ads Script bản 12 gỡ và chặn trong cùng một lần chạy (bản 11 cần 2 lần chạy). IP trước đây không chặn được vì chiến dịch đầy sẽ được tự chặn lại khi đã có chỗ. Huỷ một lệnh xoay vòng thì IP đó không bị chọn lại trong 30 ngày.

### 🛡 Bảo vệ nâng cao (trang `/protect`)

- **Chặn theo đối tượng (vượt giới hạn 500 IP, chặn được 4G đổi IP):** thiết bị bị nghi click ảo được `t.js` đánh dấu (trang ảo `/ag-fraud` gửi tới mã thẻ Google Ads `AW-…`, sự kiện `AgFraud` cho Meta/TikTok, biến `ag_bad` cho Google Tag Manager). Ads Guard tự tạo danh sách **"Ads Guard - Click ảo"** và loại trừ khỏi chiến dịch Search/Display/Video. Khách đã để lại lead tốt không bao giờ bị đánh dấu.
- **Tự loại trừ trên Meta / TikTok qua API** (Bảo vệ nâng cao → Chặn theo đối tượng → *Tự loại trừ qua API*). Cần kết nối trước ở Báo cáo → Số liệu chi tiết → Đa kênh. Mã truy cập Facebook cần quyền `ads_management`; mã TikTok cần quyền sửa nhóm quảng cáo và đối tượng.
  - **Meta:** bấm *Tạo đối tượng từ sự kiện AgFraud*, chọn Pixel. Hệ thống tạo đối tượng website "Ads Guard - Click ảo" (180 ngày); cũng chọn được đối tượng có sẵn.
  - **TikTok:** tạo đối tượng 1 lần trong TikTok Ads Manager (Website traffic → sự kiện AgFraud), rồi bấm *Tải danh sách đối tượng* và chọn. Hệ thống chưa tự tạo được vì API TikTok không công bố giá trị lọc cho sự kiện tự đặt tên.
  - Bật *Tự loại trừ ở mọi nhóm quảng cáo*: mỗi giờ, hệ thống thêm đối tượng vào phần **Loại trừ** của mọi nhóm quảng cáo đang chạy hoặc tạm dừng, kể cả nhóm mới tạo. Nhắm chọn và loại trừ cũ được giữ nguyên. Mỗi lần chạy sửa tối đa 100 nhóm.
  - Nhóm nào sửa lỗi, hoặc mã truy cập hết hạn, thì hiện ở Việc cần làm.
- **Performance Max / YouTube / Shopping:** chặn IP ở **cấp tài khoản** (Google cho tối đa 500 IP). Ads Guard giữ 500 IP bị chặn gần nhất và không đụng tới IP Sếp tự thêm tay.
- **Giữ dữ liệu chuyển đổi sạch:** chặn mã chuyển đổi (gtag) khi thiết bị bị nghi. Lead hoá ra rác hoặc phiên có điểm click ảo cao mà đã gửi lên Google thì **tự rút lại chuyển đổi** (chế độ API). Ở chế độ Script, Sếp tải file CSV theo mẫu của Google rồi tải lên tại Google Ads → Chuyển đổi → Tải lên.
- **IP tự hết hạn:** IP đã chặn quá N ngày và không còn click quảng cáo thì tự gỡ, để nhường chỗ trong giới hạn 500 IP.
- **🎯 Điểm click ảo & mức chặn (trang Chống click ảo, đầu trang):** tự chọn ngưỡng nghi ngờ (20–100), ngưỡng tự chặn (tắt hoặc 50–100, ≥ ngưỡng nghi ngờ), chặn cả dải /24 và số IP tối thiểu cùng dải (2–20). Bảng **chi tiết 17 loại điểm** chia 2 nhóm (theo từng lượt click / theo IP trong 24 giờ): bật/tắt từng loại, đổi số điểm (0–100) và tham số (số giây thoát nhanh, số click mỗi mức, khoảng click dồn dập, số IP đổi của một thiết bị, khung giờ nửa đêm…); có loại mới "Click quảng cáo lúc nửa đêm" (mặc định tắt). **Xem trước** chấm lại các IP có click quảng cáo trong 1/7/30 ngày bằng cài đặt mới: số IP bị nghi / tự chặn trước → sau, thêm / bớt, số IP bị nghi mà có chuyển đổi, phân bố điểm, số IP trúng từng loại điểm, và danh sách IP điểm cao kèm lý do. Lưu: `POST /api/protect/scoring` (setting `fraudRules`, `rangeMin`); xem trước: `POST /api/protect/scoring/preview`. Điểm mới áp dụng ngay (điểm IP tính lại từ các lượt trong 24 giờ). Mục "Ngưỡng học từ kết quả thật" có nút **Dùng ngưỡng này**.
- **Mẫu theo ngành:** chọn ngành (y tế/nha khoa, bất động sản, tài chính, làm đẹp, bán hàng online, dịch vụ địa phương) để tự đặt ngưỡng nghi ngờ, ngưỡng tự chặn, chặn dải IP và số ngày hết hạn.
- **Hồ sơ đòi hoàn tiền:** tổng hợp click ảo theo khoảng thời gian, so với số click Google đã tự loại, ước tính chi phí. Trang tạo sẵn file CSV chi tiết và nội dung thư gửi Google (Trợ giúp → Liên hệ với chúng tôi → Click không hợp lệ).
- **Nhóm nghi cùng một người:** gom các lượt click quảng cáo 30 ngày (đổi được 7 / 90) của cùng một thiết bị (dấu vân tay) hoặc cùng trình duyệt (cookie) dù đã đổi IP (4G, VPN) hay quay lại nhiều ngày. Chấm điểm nhóm: nhiều IP, nhiều ngày, giờ giấc đều đặn, chỉ bấm chiến dịch đắt, nhiều lượt bị chấm click ảo, có IP đã bị chặn; có chuyển đổi hợp lệ thì trừ 40 điểm (khách thật quay lại). Hiện nhóm từ 40 điểm kèm tiền ước tính (giá click theo chiến dịch), chiến dịch / từ khóa bị bấm, cách chặn, và nút **Chặn các IP còn lại** của nhóm. Bấm IP để xem lại phiên.
- **Google đã hoàn lại bao nhiêu?:** so số tiền Google thực sự hoàn lại vì click không hợp lệ với tiền click ảo Ads Guard phát hiện, theo từng tháng. Trang hiện tỷ lệ được hoàn và số tiền còn chưa được hoàn. Tài khoản trả bằng **hoá đơn hàng tháng** được đọc tự động từ hoá đơn Google Ads, mỗi ngày 1 lần. Tài khoản trả bằng thẻ thì nhập tay: Google Ads → Thanh toán → Giao dịch → dòng "Hoạt động không hợp lệ". Thẻ **Tiền đã giữ lại** ở Tổng quan cũng hiện thêm số Google đã hoàn trong kỳ.
- **Xem lại phiên đáng ngờ:** nhập 1 IP (hoặc bấm IP trong hồ sơ hoàn tiền, hay "🔍 Xem phiên" ở bảng IP nghi click ảo trên trang chủ) để xem từng lượt click quảng cáo dạng dòng thời gian: vào trang nào, tải trang mất bao lâu, cuộn / chạm / di chuột / bấm / gõ bao nhiêu, bấm vào đâu (cả bấm liên tục vào chỗ trống), đứng yên bao lâu, rời đi lúc nào, kèm lý do bị chấm điểm. Không quay màn hình, không ghi nội dung khách gõ (chỉ đếm số phím). Nút **Sao chép làm bằng chứng** cho ra bản chữ để dán vào hồ sơ gửi Google. Mỗi phiên lưu tối đa 150 dòng, xoá theo hạn lưu trữ dữ liệu như các số liệu khác. Phiên có trước bản này chỉ có số liệu tổng theo trang.
- **Click không tới trang (mẫu theo dõi):** dán `https://<máy chủ>/r?u={lpurl}` (trang Bảo vệ có sẵn để chép) vào Google Ads → Tài khoản → Cài đặt → Tuỳ chọn URL theo dõi → Mẫu theo dõi. Mọi click được ghi trên máy chủ (cả bot không chạy JavaScript) rồi chuyển sang trang thật; Google Search gọi mẫu theo dõi ngầm nên không làm chậm trang. Chỉ chuyển tới tên miền đã có khách vào qua `t.js` hoặc nhập ở ô "Tên miền website" (chống dùng máy chủ để lừa đảo). Click không có lượt xem trang sau 2 phút là "không tới trang"; loại điểm mới **Click không tới trang** (mặc định +25 khi ≥ 3 click / IP / 24 giờ), và click không tới trang được đếm vào số click của IP. Trang hiện tỉ lệ click tới trang và các IP nhiều click không tới trang.
  - **Chính sách trình theo dõi lượt nhấp của Google:** mẫu theo dõi chuyển hướng qua tên miền **khác** trang đích (vd `ads.mmsgroup.vn/r?u=…` → `sanwu.vn`) bị Google coi là trình theo dõi bên thứ ba chưa được chứng nhận → quảng cáo bị từ chối ("Trình theo dõi lượt nhấp – Chưa được chứng nhận"), kháng nghị không qua. Cách đúng: tạo tên miền phụ của website khách (vd `t.sanwu.vn`), trỏ CNAME về máy chủ Ads Guard, cấp https cho nó, nhập vào ô **Tên miền theo dõi** ở trang Bảo vệ — mẫu thành `https://t.sanwu.vn/<tiền tố khách>/r?u={lpurl}`. Trang Bảo vệ báo đỏ khi mẫu sẽ / đang bị chặn; nút tự gán từ chối gán mẫu sai tên miền, và thử mở `https://<tên miền theo dõi>/…/r` trước khi gán (CNAME / https chưa xong thì không gán, tránh làm lỗi click).
  - **Tự gán vào Google Ads** (chế độ Google Ads API): một nút đặt mẫu ở cấp tài khoản, không cần dán tay. Nút chỉ chạy khi máy chủ có địa chỉ https công khai và mọi tên miền trang đích của quảng cáo đều đã được phép chuyển tới (tránh làm hỏng click). Nếu tài khoản đang dùng mẫu theo dõi khác thì hỏi trước khi thay, giữ lại mẫu cũ và có nút **Gỡ** để trả về mẫu cũ. Báo các chiến dịch / nhóm quảng cáo có mẫu riêng, vì mẫu riêng đè lên mẫu tài khoản. Mỗi lần đổi được ghi vào nhật ký thay đổi. Chế độ Script vẫn chép và dán tay.
- **IP chờ duyệt được chấm lại** mỗi 5 phút theo bộ điểm hiện tại, chấm đúng khung 24 giờ đã làm IP bị nghi. Không còn đủ điểm thì IP tự rời danh sách chờ (ví dụ sau khi đổi bộ điểm hoặc thêm vào danh sách không chặn). Click cũ trôi khỏi 24 giờ không làm IP tự hết nghi.
- **IP dùng chung tự gỡ chặn** sau 3 ngày kể từ lần cuối còn bị nghi (chỉnh 0–90, 0 = tắt), kể cả khi tắt tự gỡ IP thường: nhà mạng cấp lại IP 4G cho người khác rất nhanh.
- **Tiền mất (Tổng quan, hồ sơ hoàn tiền, theo kênh):** tính theo giá click của từng chiến dịch trong ngày đó (`gclid_map`), không theo giá trung bình cả tài khoản. Hệ thống trừ đi số click Google đã tự loại (không tính tiền), chỉ tính phần vượt — đó là phần đáng đòi hoàn.
- **Tỉ lệ chặn nhầm:** IP / thiết bị bị đánh dấu click ảo mà sau đó vẫn ra khách tiềm năng tốt hoặc đơn chốt, trong 7 / 30 / 90 ngày, kèm danh sách IP nên xem lại. Vượt mức cho phép (setting `fpAlertPct`, mặc định 10%, cần ≥ 10 IP / thiết bị) thì báo Telegram, tối đa 1 lần / tuần.
- Cần **dán lại Google Ads Script bản 14** để Script tự đồng bộ IP cấp tài khoản và danh sách đối tượng.

### 💰 Tiền đã giữ lại (Tổng quan, báo cáo tuần/tháng, cổng khách)

Ước tính số tiền quảng cáo **không bị tiêu** nhờ Ads Guard trong kỳ đang xem (`src/saved.js`). Bấm **?** cạnh tiêu đề thẻ để xem cách tính.
- **IP click ảo đã chặn:** trung bình số click quảng cáo mỗi ngày trong 14 ngày trước khi chặn (tối đa 5/ngày) × số ngày đã chặn trong kỳ, trừ click vẫn lọt qua, × giá click trung bình.
- **Từ khóa lãng phí đã phủ định:** chi phí trung bình mỗi ngày trong 30 ngày trước khi phủ định × số ngày đã phủ định trong kỳ.
- **Không cộng** click nghi ảo đã bị tính tiền: phần này nằm ở **Hồ sơ đòi hoàn tiền**.

### 🔎 Vì sao CPA tăng? (trang 📐 Chỉ số → tab "Vì sao")

So kỳ đang xem với kỳ trước, tách mức thay đổi chi phí mỗi chuyển đổi (CPA) thành:
- **Do giá click hay do tỉ lệ chuyển đổi**, kèm phần trăm ảnh hưởng của mỗi yếu tố.
- **Chiến dịch, thiết bị, cụm từ tìm kiếm nào** góp bao nhiêu đồng vào mức tăng. Các con số cộng lại đúng bằng mức tăng CPA, kèm lý do dễ hiểu (ví dụ "giá click +50%", "hết ra chuyển đổi", "mới chạy").

### ✍️ Viết quy tắc bằng lời (trang 🎯 Tối ưu → Quy tắc)

Sếp gõ yêu cầu, ví dụ *"Chiến dịch nào CPA trên 300k trong 7 ngày thì tự tạm dừng, không đụng chiến dịch Thương hiệu"*. AI đổi yêu cầu thành cài đặt quy tắc và hiện bảng **trước → sau**. **Chưa có gì thay đổi** cho tới khi Sếp bấm **Áp dụng**; giá trị ngoài ngưỡng cho phép sẽ bị chặn. Tính năng cần API key Claude. Chỉ câu Sếp gõ và cài đặt quy tắc được gửi cho AI, không gửi dữ liệu khách.

### 🔌 Tích hợp nâng cao (trang `/connect`, cần quyền Cài đặt)

- **Gắn mã 1 lần bấm:** tải **plugin WordPress** (.zip, địa chỉ điền sẵn: Plugin → Cài mới → Tải plugin lên → Kích hoạt) hoặc **mẫu thẻ Google Tag Manager** (.tpl: Mẫu → Mẫu thẻ → Mới → Nhập → tạo thẻ, kích hoạt All Pages).
- **Khoá dữ liệu:** dùng chung cho 2 mục dưới. Khoá chỉ cho xem số tổng hợp: không có SĐT, tên hay email khách, IP bị che số cuối. Bấm **Đổi khoá** thì link cũ hết hiệu lực ngay.
- **Trợ lý AI (MCP):** dán đường dẫn `…/mcp/<khoá>` vào Claude (Connectors → Thêm connector tuỳ chỉnh), ChatGPT, Cursor hoặc Claude Code, rồi hỏi bằng tiếng Việt. Máy chủ chỉ cho đọc, gồm 11 công cụ: tổng quan, theo ngày, chiến dịch, vì sao CPA tăng, IP click ảo, từ khóa lãng phí, khách tiềm năng (chỉ số đếm), tổng hợp chuyển đổi (loại, nguồn, hợp lệ / đáng ngờ / trùng, trạng thái đẩy về Ads + lý do lỗi), danh sách chuyển đổi từng dòng (lọc được, có mã lead; không tên / SĐT, IP che số cuối, trang bỏ ?tham số), tình trạng dựng chiến dịch (CPA tối đa / mục tiêu, ngân sách đề xuất, đo lường, trang đích, lịch chạy, giai đoạn học, lộ trình giá thầu, lịch 30 ngày), việc chờ duyệt.
- **Trợ lý AI sửa Google Ads (MCP, mặc định tắt):** Kết nối → *Cho trợ lý AI sửa Google Ads* → **Bật quyền sửa cho AI** tạo đường dẫn `…/mcp/<khoá sửa>` **riêng** (khoá dữ liệu vẫn chỉ xem; khoá sửa không dùng được cho CSV). Đường dẫn này có thêm 5 công cụ: `list_fixes` (việc Ads Guard tự tìm ra + việc theo yêu cầu), `preview_fix`, `apply_fix`, `undo_fix`, `fix_history`.
  Việc theo yêu cầu: `campaign_status` (tạm dừng / bật chiến dịch), `campaign_budget` (ngân sách ngày, tối đa gấp 3 mỗi lần), `negatives` (từ khóa phủ định chính xác / cụm từ, bỏ cụm có SĐT / email). Việc tự tìm ra dùng chung bộ *Sửa nhanh* (`src/fixes.js`): cụm từ lãng phí, PMax / AI Max, IP click ảo, đề xuất chờ duyệt, ngân sách lệch kế hoạch, từ khóa đắt, link lỗi, chuyển đổi lỗi.
  An toàn: luôn 2 bước — `apply_fix` chỉ nhận mã dòng (băm) từ bản xem trước vừa tạo và cần `user_confirmed: true`; IP che số cuối; mọi lần sửa ghi `fix_log` + nhật ký thay đổi với người sửa *Trợ lý AI (MCP)*, hoàn tác được 30 ngày; thay đổi lớn (vùng bảo vệ, chiến dịch chiếm nhiều chi phí, tăng ngân sách nhiều — khi bật duyệt 2 bước) không làm ngay mà vào **Đề xuất chờ duyệt**. **Đổi đường dẫn** / **Tắt quyền sửa** làm đường dẫn cũ hết hiệu lực ngay; tắt khoá dữ liệu cũng tắt khoá sửa.
- **Google Sheets / Looker Studio:** dán `=IMPORTDATA("…/x/<khoá>/daily.csv?days=90")` vào ô A1. Có 5 bảng: theo ngày, chiến dịch, thiết bị, cụm từ tìm kiếm, click ảo. Looker Studio đọc dữ liệu qua Google Sheets.

### 🎓 Ngưỡng click ảo học từ kết quả thật (trang 🛡 Bảo vệ)

Chia phiên quảng cáo 90 ngày theo mức điểm (0–19, 20–39, 40–49 … 80–100) và đo tỉ lệ ra khách tiềm năng / đơn chốt ở mỗi mức. Mức điểm mà tỉ lệ ra khách < 25% mức "sạch" (0–19) được coi là click ảo thật → gợi ý **hạ ngưỡng** nếu phiên dưới ngưỡng cũng không ra khách, **nâng ngưỡng** nếu phiên trên ngưỡng vẫn ra khách bình thường (đang bắt nhầm khách thật). Cần ≥ 30 phiên mỗi mức. Chỉ gợi ý — đổi ngưỡng ở Cài đặt → Chống click ảo. API: `GET /api/protect/learn?days=90`.

### 🌐 Click ảo trên các kênh khác (trang 🛡 Bảo vệ)

- Ads Guard chấm điểm cả lượt click quảng cáo từ **Facebook/Instagram, TikTok, Zalo Ads, Cốc Cốc Ads**. Facebook và TikTok tự thêm mã click vào link. Với Zalo Ads và Cốc Cốc Ads, gắn `utm_source=zalo` hoặc `utm_source=coccoc` cùng `utm_medium=cpc` vào link quảng cáo.
- Bảng theo từng kênh gồm: số click, số click nghi ảo, tỉ lệ, số IP, tiền lãng phí ước tính (lấy giá click trung bình từ chi phí kênh đã nhập ở 📈 Tăng trưởng) và cách chặn cho từng kênh.
- Cách chặn theo kênh:
  - **Meta / TikTok:** dùng đối tượng từ sự kiện `AgFraud` để loại trừ.
  - **Zalo Ads / Cốc Cốc Ads:** tải danh sách IP để khiếu nại hoặc dán vào mục loại trừ IP (nếu nền tảng có).
- Cốc Cốc Ads có thể nhập chi phí bằng file CSV như các kênh khác.

### 🏪 Bán phần mềm: khách tự đăng ký, dùng thử, gói cước, thanh toán (trang `/saas`, chỉ chủ agency)

1. **Cài đặt:**
   - Bật "Mở đăng ký dùng thử" và đặt số ngày dùng thử (mặc định 14).
   - Đặt các gói và giá mỗi tháng.
   - Nhập thông tin **VNPay** (TmnCode, HashSecret) và/hoặc **MoMo** (Partner code, Access key, Secret key). Khoá bí mật chỉ lưu trên máy chủ.
   - **Chuyển khoản VietQR** dùng tài khoản ngân hàng đã cài ở 💵 Phí dịch vụ.
2. **Gửi link `/signup`** cho khách (trang đăng nhập cũng có nút "Dùng thử miễn phí"). Khách điền thông tin là có ngay website riêng và đăng nhập bằng **số điện thoại**. Tài khoản này chỉ thấy website của mình, không thấy khách khác và không vào được phần quản lý agency.
3. **Trong thời gian dùng thử**, thanh trên cùng báo số ngày còn lại. **Hết hạn** thì khách chỉ vào được trang **Gói dịch vụ**; mã theo dõi trên website vẫn tiếp tục thu số liệu.
4. **Thanh toán:**
   - VNPay / MoMo kích hoạt gói **tự động** khi cổng thanh toán báo về. Ads Guard kiểm tra chữ ký và số tiền, và không cộng ngày 2 lần cho cùng một đơn.
   - Chuyển khoản: khách quét mã VietQR (đã điền sẵn số tiền và nội dung), sau đó Sếp bấm **Đã nhận tiền** ở trang `/saas`.
   - Trả tiền khi còn dùng thử thì gói được cộng tiếp sau ngày hết dùng thử.
5. **Đăng ký đường dẫn IPN** với VNPay: `https://<địa chỉ>/pay/vnpay/ipn`. MoMo tự nhận đường dẫn IPN gửi kèm mỗi giao dịch. **Chạy thử ở chế độ sandbox trước** rồi mới tắt sandbox.

**Lưu ý thực tế ở Việt Nam:** mạng 4G (Viettel/Vina/Mobi) dùng chung IP cho nhiều người (CGNAT) và đổi IP liên tục,
nên chặn IP chỉ hiệu quả với click ảo dùng wifi/IP cố định/datacenter. Vì vậy hệ thống để **Sếp duyệt** chứ không tự chặn.
Thêm IP văn phòng/nhân viên vào `WHITELIST_IPS`. Google vẫn tự lọc và hoàn tiền click không hợp lệ (cột *Click không hợp lệ*).

## 4a. Chạy kiểm thử

```bash
cd ads-guard
npm test                                   # toàn bộ test (khoảng 360), không cần mạng, không cần tài khoản Google
node --no-warnings --test test/exec.test.js   # chạy 1 file
```

- Test chạy trên cơ sở dữ liệu tạm trong bộ nhớ và giả lập Google / Telegram — không đụng dữ liệu thật, không cần biến môi trường.
- **Test giao diện** (tên bắt đầu bằng `[UI]`) mở trang thật bằng trình duyệt Chromium qua Playwright. Máy chưa cài Playwright thì các test này
  được **bỏ qua kèm lý do** ("Máy này chưa cài Playwright…"), các test khác vẫn chạy. Để chạy cả test giao diện trên máy:
  ```bash
  cd ads-guard
  npm install --no-save --no-package-lock playwright@1.63.0
  npx playwright install --with-deps chromium
  REQUIRE_UI=1 npm test                    # REQUIRE_UI=1: thiếu trình duyệt là lỗi, không bỏ qua
  ```
  Thêm `UI_ARTIFACTS=./ui-artifacts` để lưu ảnh chụp màn hình khi test giao diện lỗi.

**Kiểm thử tự động trên GitHub** (`.github/workflows/test.yml`): mỗi PR và mỗi lần push vào `main` chạy 2 job —
**API & logic** (mọi test trừ `[UI]`) và **Giao diện (Playwright)** (test `[UI]`, bắt buộc có trình duyệt, không được bỏ qua).
Bảng tổng kết đạt / lỗi / bỏ qua nằm ở tab *Summary* của lần chạy; khi lỗi có file log và ảnh chụp ở mục *Artifacts*.
Workflow chỉ có quyền đọc mã nguồn và không dùng secret nào.

**Bắt buộc CI xanh trước khi merge** (chủ repository làm 1 lần): GitHub → repository → *Settings* → *Branches* (hoặc *Rules → Rulesets*) →
thêm quy tắc cho nhánh `main`: bật *Require a pull request before merging* và *Require status checks to pass* →
chọn 2 check **API & logic** và **Giao diện (Playwright)** (2 check chỉ hiện trong danh sách sau khi workflow đã chạy ít nhất 1 lần).

## 5. Triển khai

**Railway (không cần code):** New Project → Deploy from GitHub repo → chọn repo (để *Root Directory* trống) →
Settings → Networking → *Generate Domain* → thêm **Volume** mount `/app/data` → Variables: `TRUST_PROXY=true`, `DB_PATH=/app/data/ads-guard.db`, `SECRETS_KEY=<chuỗi ngẫu nhiên dài ≥32 ký tự>` (giữ kỹ, mất là phải nhập lại token).
Mở domain → tạo tài khoản → làm tiếp trong trang Cài đặt.
Mỗi lần deploy Railway gửi SIGTERM cho bản cũ: máy chủ đóng cơ sở dữ liệu rồi thoát mã 0. Lệnh `start` ở `package.json` gốc
chạy `node` qua đúng 1 lớp `npm` (có `exec`) để tín hiệu tới được `node`. Đừng đổi lại thành `npm --prefix ads-guard start`:
2 lớp `npm` làm tín hiệu không tới `node` và Railway gửi thư "Deployment crashed" sau mỗi lần deploy.

**VPS:**

```bash
# Ubuntu, Node 22+
git clone <repo> /opt/ads-guard && cd /opt/ads-guard && cp .env.example .env && nano .env
npm i -g pm2 && pm2 start "npm start" --name ads-guard && pm2 save && pm2 startup
```

Nginx (HTTPS bắt buộc vì website chạy HTTPS), đặt `TRUST_PROXY=true`:
```nginx
server {
  server_name track.ten-mien-cua-sep.vn;
  location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Host $host;
  }
}
```
Rồi `certbot --nginx -d track.ten-mien-cua-sep.vn`. Sao lưu định kỳ thư mục `data/`.

## 6. API (dành cho dev)

| Method | Đường dẫn | Mô tả |
|---|---|---|
| GET | `/t.js` | Script tracker (công khai) |
| POST | `/collect` | Nhận sự kiện (công khai, giới hạn 120 req/phút cho mỗi khách hàng + IP và 6.000 req/phút mỗi khách — đổi bằng `INGEST_TENANT_PER_MIN`; kiểm tra `ALLOWED_ORIGINS` và khóa nhận sự kiện) |
| GET | `/api/ads-changes?campaign=&limit=` | Nhật ký đổi ngân sách / trạng thái chiến dịch (trước + sau, ai, vì sao) |
| GET / POST | `/api/ingest-key`, `/api/ingest-key/rotate` | Trạng thái / đổi khóa nhận sự kiện của khách hàng (quyền Cài đặt; khóa cũ còn dùng 1 giờ) |
| POST | `/api/users/revoke-all`, `/api/users/:id/revoke` | Đăng xuất mọi thiết bị / một nhân viên |
| GET / POST | `/api/hook-signing` | Trạng thái / bật-tắt ký HMAC cho webhook `calls`, `revenue` (quyền Cài đặt; secret chỉ hiện 1 lần) |
| GET | `/api/summary?from=YYYY-MM-DD&to=YYYY-MM-DD&cmp=prev\|year` | Toàn bộ số liệu dashboard theo khoảng ngày (giờ VN, tính cả 2 đầu), kèm kỳ so sánh. Vẫn nhận `?days=30` kiểu cũ. Áp dụng cho `/api/leads`, `/api/leads.csv`, `/api/cv/*` |
| GET/POST | `/api/settings` | Đọc / lưu cài đặt (không bao giờ trả về mã bí mật) |
| GET | `/oauth/start`, `/oauth/callback` | Đăng nhập Google |
| GET | `/api/discover/ga4` \| `gsc` \| `ads` \| `conversions` | Tự liệt kê tài khoản |
| POST | `/api/flags/:ip/approve` \| `reject` \| `reset` | Duyệt chặn / bỏ qua / xem lại IP |
| POST | `/api/sync` | Đồng bộ Google ngay (bỏ qua nhịp giãn, vẫn qua cổng hạn mức) |
| GET | `/api/ads-quota` | Hạn mức Google Ads do MMS ghi nhận (chỉ Chủ agency; không gọi Google) |
| POST | `/api/ads-quota/baseline` | Nhập số operation đã dùng đã xác minh `{usedOps, note}` (chỉ Chủ agency, có nhật ký) |
| GET/POST | `/api/clients`, `/api/clients/:id` | Danh sách / thêm / sửa khách hàng (cần đăng nhập) |
| POST | `/api/clients/:id/send-report` | Gửi báo cáo ngay (`{"period":"week"\|"month"}`) |
| GET | `/r/:token?p=week\|month\|last7\|last30` | Trang báo cáo cho khách (công khai theo link bí mật) |
| GET | `/api/rules` | Đề xuất chờ duyệt, lịch sử, cài đặt quy tắc |
| POST | `/api/rules/config` \| `/api/rules/check` | Lưu cài đặt quy tắc / kiểm tra ngay |
| POST | `/api/rules/:id/approve` \| `reject` | Áp dụng / bỏ qua đề xuất |
| GET/POST | `/api/opt/budget` | Tiến độ ngân sách tháng + mô phỏng / lưu ngân sách tháng |
| GET | `/api/opt/simulate?extra=5000000` | Mô phỏng thêm (số âm: bớt) ngân sách tháng |
| GET | `/api/opt/health` · POST `/api/opt/health/check` | Quảng cáo bị từ chối, link đích / kiểm tra link ngay |
| GET | `/api/opt/rsa` · POST `/api/opt/rsa/generate` | Nhóm quảng cáo & bản nháp / AI viết mẫu |
| POST | `/api/opt/rsa/:id/save` \| `push` \| `delete` | Lưu nháp / đẩy lên Google Ads (tạm dừng) / xóa |
| GET | `/api/opt/exclusions` | Xem trước vị trí rác & vùng ngoài khu vực |
| GET/POST | `/api/opt/watch?campaign=&who=people\|google\|tools&days=28` | Bất thường 30 ngày + nhật ký thay đổi kèm tác động / lưu cài đặt cảnh báo |
| POST | `/api/opt/watch/check` | Kiểm tra bất thường của hôm qua ngay |
| POST | `/api/opt/changes/:id/revert` | Hoàn tác thay đổi ngân sách / bật-tắt chiến dịch (vào hàng chờ thực hiện) |
| POST | `/api/ads-script/changes` | (Script bản 8) gửi lịch sử thay đổi trong tài khoản |
| GET | `/api/ads-script/actions?key=` · POST `/api/ads-script/action-result` | Script v5+ lấy hành động đã duyệt & báo kết quả |
| GET | `/api/competitors?scope=` | Phân tích đối thủ + mức cạnh tranh |
| POST | `/api/competitors/upload` \| `delete` | Tải file phiên đấu giá (`{file: base64, from?, to?}`) / xóa 1 kỳ |
| GET | `/api/ai` · POST `/api/ai/settings` \| `/api/ai/run` | Trạng thái / lưu key & bật tắt / phân tích ngay |
| GET/POST | `/api/cv/revenue` · POST `revenue/preview` \| `revenue/sync` \| `revenue/rotate` | Nhập doanh thu: trạng thái / lưu link Sheet, cột / đọc thử / đọc ngay / đổi khóa webhook |
| POST | `/hook/revenue/:key` | Apps Script (`{"rows":[[…]]}`) hoặc CRM (1 đơn, mảng, `{"orders":[…]}`) gửi doanh thu |
| GET | `/api/me?ws=` · POST `/api/me/password` | Người đang đăng nhập, quyền, khách được giao / tự đổi mật khẩu |
| GET/POST | `/api/users` · POST `/api/users/:id` \| `/api/users/:id/delete` | (Chủ) danh sách, thêm, sửa / khoá / đặt lại mật khẩu, xoá nhân viên |
| GET | `/api/audit?user=` | (Chủ) nhật ký thao tác |
| GET/POST | `/api/backup` · GET `/api/backup/list` \| `/api/backup/download?db=` | Trạng thái / bật-tắt, số ngày giữ / bản sao lưu trên Drive / tải về máy |
| POST | `/api/backup/run` \| `/api/backup/restore` (`{at, db, confirm: true}`) | Sao lưu ngay / khôi phục |
| GET/POST | `/api/cv/sales` \| `values` \| `widget` \| `calls` \| `dki` | Đọc / lưu cài đặt sale, giá trị chuyển đổi, nút liên hệ, cuộc gọi, tiêu đề theo từ khóa |
| GET | `/api/cv/funnel?days=&dim=` · `/api/cv/heat?page=&dev=&days=` | Phễu + form bỏ dở · bản đồ click |
| GET/POST | `/api/cv/ab` · POST `/api/cv/ab/:id/pause\|resume\|stop\|winner\|delete` | Thử nghiệm A/B |
| GET | `/api/cv/lp` · POST `/api/cv/lp/run` \| `/api/cv/lp/settings` | Chấm điểm trang đích |
| GET | `/api/cv/audience` · `/api/cv/audience.csv?list=won\|open\|lost` | Danh sách remarketing (SHA-256) |
| GET | `/num?sid=&g=` | (công khai) số điện thoại riêng cho lượt click quảng cáo |
| POST | `/api/cv/calls/callback` | `{caller}` đánh dấu đã gọi lại khách gọi nhỡ |
| GET/POST | `/hook/call/<khóa>` | (công khai, có khóa bí mật) tổng đài báo cuộc gọi |
| * | `/c/<mã-khách>/...` | Mọi đường dẫn ở trên, cho từng khách (`/c/<mã>/t.js`, `/c/<mã>/collect`, `/c/<mã>/api/...`) |

## 🔐 Trang công khai cho Google xác minh thương hiệu

`/home` (trang chủ ứng dụng), `/privacy` (Chính sách quyền riêng tư), `/terms` (Điều khoản dịch vụ). Không cần đăng nhập, có tiếng Việt và tiếng Anh (`?lang=vi|en`, mặc định theo trình duyệt).
Tên ứng dụng, tên công ty, địa chỉ, email liên hệ lấy từ **Khách hàng → 🎨 Thương hiệu**. Dán 3 link này vào Google Cloud Console → OAuth consent screen → Branding.

## 🧩 1 tài khoản Google Ads chạy nhiều website → tách dự án theo chiến dịch

Tạo mỗi website 1 dự án (trang Khách hàng), cả các dự án dùng **cùng mã tài khoản Google Ads**. Trong **Cài đặt → Google Ads → 🧩 Chiến dịch thuộc dự án này**, tick chiến dịch của website đó (nút **✨ Chọn theo tên miền website** tự tick theo link đích của quảng cáo).

- Mỗi lần nhận dữ liệu (API hoặc Script), Ads Guard ghi danh mục chiến dịch cả tài khoản rồi **chỉ giữ số liệu chiến dịch đã tick** → báo cáo, CPA, chi phí/lead, quy tắc tự động, tổng agency không đếm trùng.
- Chặn IP: chỉ trên chiến dịch của dự án (mặc định) hoặc toàn tài khoản. Khi chỉ chặn trong dự án, IP cấp tài khoản tự tắt (vì ảnh hưởng mọi website). Giá thầu theo thiết bị / khung giờ chỉ áp vào chiến dịch của dự án.
- Google Ads Script bản 15 nhận phạm vi từ `/api/ads-script/scope`. Mỗi dự án dán script riêng thành 1 tập lệnh trong cùng tài khoản.
- Không tick gì = cả tài khoản (như trước).

## 🔑 Ưu tiên Google Ads API · Script cho khách dùng thử

- Dự án của agency: mặc định kết nối bằng **Google Ads API** (tab "Cách 1" trong Cài đặt) — dùng đăng nhập Google + developer token chung của agency.
- Khách tự đăng ký (dùng thử / thuê phần mềm): dự án được đặt `ads.mode = script` → chỉ thấy hướng dẫn **Google Ads Script**; không thấy email Google / token của agency, không gọi được các API dò tài khoản, không chọn được tài khoản Ads / GA4 / Search Console qua đăng nhập chung (chặn cả ở máy chủ), và đồng bộ API không chạy cho dự án đó.

## 🚀 Google Ads nâng cao (trang `/adsplus`, chỉ khi kết nối bằng Google Ads API)

Nhóm 1 — tối ưu tài khoản:
- **⭐ Điểm chất lượng**: mỗi ngày lưu điểm 1–10 của từng từ khóa + 3 phần (tỷ lệ click dự kiến, mức liên quan quảng cáo, trải nghiệm trang đích). Cho biết phần yếu nhất của cả tài khoản, chi phí đang đổ vào từ khóa điểm thấp, và **báo Telegram khi điểm tụt** (mặc định tụt ≥ 2 điểm so với 7 ngày trước).
- **✍️ Tiêu đề & mô tả**: Google chấm từng câu của quảng cáo thích ứng (Tốt nhất / Tốt / Thấp). Bấm **AI viết lại** → AI viết bộ mới tránh câu yếu, giữ tinh thần câu tốt nhất; bộ mới nằm ở Tối ưu → Mẫu quảng cáo AI, đẩy lên ở trạng thái TẠM DỪNG.
- **🚫 Phủ định chung**: 1 danh sách "Ads Guard - Phủ định chung" trên Google Ads, tự gắn vào mọi chiến dịch Tìm kiếm của dự án. Có sẵn bộ từ rác (tìm việc, miễn phí/lậu, tự học, chỉ tìm thông tin, đồ cũ).
- **💡 Gợi ý từ khóa**: Keyword Planner (Việt Nam, tiếng Việt) — lượt tìm/tháng, cạnh tranh, giá thầu đầu trang; đánh dấu từ đã có / từ rác; tích chọn → thêm vào nhóm quảng cáo.

Nhóm 2 — đo lường:
- **🩺 Chẩn đoán chuyển đổi**: so số chuyển đổi Google Ads báo với số khách thật; chỉ ra hành động "xem trang / bấm nút" đang làm chuyển đổi chính, hành động đếm "Mọi lần", nhiều nguồn đếm trùng, tắt auto-tagging, lead thiếu gclid; xem Google nhận chuyển đổi offline thế nào (tỷ lệ nhận + lỗi).
- **📨 Enhanced Conversions for Leads** (mặc định tắt): khi đẩy chuyển đổi offline / đơn chốt, gửi kèm email + SĐT **đã băm SHA-256** (SĐT chuẩn hoá +84). Google khớp được cả lead không có gclid. Cần bật thêm trong Google Ads: Mục tiêu → Chuyển đổi → Cài đặt.
- **👥 Customer Match** (mặc định tắt): mỗi ngày gửi khách Chốt đơn mới (đã băm) vào danh sách "Ads Guard - Khách đã mua"; tuỳ chọn loại trừ danh sách khỏi chiến dịch của dự án.

Chỉ áp dụng cho chiến dịch thuộc dự án (xem phần tách dự án). Dự án chạy Script (khách dùng thử) không dùng được trang này. Chính sách bảo mật (`/privacy`) đã ghi rõ việc gửi dữ liệu đã băm cho Google.

### Nhóm 3 — cho agency
- **🏢 Tài khoản MCC** (trang `/mcc`, nút trên trang Khách hàng; chỉ chủ agency / quản lý toàn bộ khách): tự nhận mọi tài khoản Google Ads mà đăng nhập Google của agency quản lý. Mỗi tài khoản có chi 7 ngày, ngân sách ngày, chuyển đổi, dự án đang gắn. Phát hiện: tài khoản bị tạm ngưng, quảng cáo bị từ chối, có chiến dịch bật mà 2 ngày không tiêu tiền (thường do thẻ lỗi / hết tiền), tiêu vượt hoặc dưới 50% ngân sách, tiêu tiền mà không có chuyển đổi, hạn mức tài khoản sắp hết. Quét 6 giờ / lần, vấn đề đỏ báo Telegram (1 lần / ngày). Nút **➕ Tạo dự án** tạo ngay dự án gắn sẵn mã tài khoản. (Google Ads API không cho xem thẻ thanh toán.)
- **🧠 Gợi ý của Google, đã lọc** (tab trong 🚀 Ads nâng cao): đọc các gợi ý Google đề xuất rồi chấm *Nên làm / Cân nhắc / Không nên*: tăng ngân sách chỉ "cân nhắc" khi CPA chiến dịch ≤ trung bình; đối sánh rộng, mở rộng hiển thị, đối tác tìm kiếm = "không nên"; giá thầu tự động cần ≥ 15 chuyển đổi/30 ngày; đo chuyển đổi đang lệch (Ads gấp > 2 lần khách thật) thì mọi gợi ý tăng tiền / giá thầu tự động đều "không nên". Bấm áp dụng hoặc bỏ qua ngay trong app.
- **🧪 Thử nghiệm chiến dịch** (tab trong 🚀 Ads nâng cao): dùng Experiments của Google — tạo bản thử của chiến dịch Tìm kiếm, đổi cách đặt giá thầu (CPA / ROAS mục tiêu, tối đa click) hoặc trang đích, chia 50/30/20% lượt hiển thị. Hệ thống so tỷ lệ chuyển đổi 2 bên (kiểm định 2 tỷ lệ, cần ≥ 14 ngày, ≥ 100 click mỗi bên, độ tin cậy ≥ 95%), báo Telegram khi có bên thắng; bấm **Áp dụng bản thử** hoặc **Kết thúc**. Chiến dịch bản thử tự được thêm vào phạm vi dự án.

### 🔑 Khách đến từ từ khóa nào
- Mỗi giờ hỏi Google "mã click (gclid) này thuộc từ khóa nào" cho click hôm nay + hôm qua. **Tra lại click cũ**: khách gửi form vài ngày sau khi bấm quảng cáo → hệ thống tìm ngày click (lượt vào web đầu tiên mang gclid đó, hoặc ngày gửi form) rồi hỏi lại Google ngày đó và ngày liền trước, tối đa 90 ngày, mỗi giờ 10 ngày (Script bản 16: 5 ngày mỗi lần chạy).
- **Gắn từ khóa vào link quảng cáo** (🚀 Ads nâng cao → 🩺 Chẩn đoán chuyển đổi): thêm `ag_kw={keyword}&ag_mt={matchtype}` vào hậu tố URL cuối cùng — cấp tài khoản, hoặc chỉ các chiến dịch của dự án nếu dự án tách theo chiến dịch; giữ nguyên tham số sẵn có, gỡ được. Mã theo dõi t.js đọc `ag_kw` làm từ khóa khi mã click bị mất.
- Xem ở trang Lead (🔑 dưới mỗi khách), bảng "Chất lượng lead theo chiến dịch / từ khóa", file CSV.
