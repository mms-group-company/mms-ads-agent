# Ads Guard — Theo dõi Google Ads · GA4 · Search Console · Chuyển đổi · Chống click ảo

![Dashboard (dữ liệu mẫu)](docs/dashboard-demo.png)

Hệ thống tự host, **không cần thư viện ngoài** (Node.js ≥ 22.13, dùng SQLite tích hợp sẵn).

| Thành phần | Chức năng |
|---|---|
| `public/t.js` | Script gắn vào website: bắt GCLID/UTM, hành vi (thời gian, cuộn, chạm, chuột), dấu vân tay thiết bị, chuyển đổi tự động (form có SĐT/email, bấm gọi, Zalo, Messenger) |
| `src/fraud.js` | Chấm điểm click ảo theo session và theo IP (0–100) kèm lý do |
| `src/sync.js` | Mỗi giờ kéo dữ liệu Google Ads, GA4, Search Console; đẩy chuyển đổi có GCLID về Google Ads |
| Dashboard `/` | KPI, cảnh báo bất thường campaign, biểu đồ, **duyệt chặn IP** (1 bấm → đẩy vào loại trừ IP của Google Ads) |

## 1. Cài đặt nhanh

```bash
cp .env.example .env          # rồi điền thông tin
npm start                     # http://localhost:8080  (đăng nhập bằng ADMIN_USER / ADMIN_PASSWORD)
npm test                      # chạy test bộ chấm điểm
```

Xem thử với dữ liệu mẫu:
```bash
DB_PATH=./data/demo.db npm run seed-demo
DB_PATH=./data/demo.db ADMIN_PASSWORD=demo npm start
```

## 2. Gắn vào website

Dán trước `</body>` ở mọi trang (hoặc tạo thẻ Custom HTML trong Google Tag Manager, trigger All Pages):

```html
<script src="https://track.ten-mien-cua-sep.vn/t.js" async></script>
```

Chuyển đổi tự bắt: gửi form có ô SĐT/email (`form_submit`), bấm `tel:` (`call_click`), Zalo, Messenger.
Ghi chuyển đổi riêng (ví dụ trang cảm ơn đặt hàng):

```html
<script>adsGuard('conversion', 'dat_hang', { value: 1500000 });</script>
```
(Nếu gọi trước khi t.js tải xong, thêm `window.adsGuard=window.adsGuard||function(){(adsGuard.q=adsGuard.q||[]).push(arguments)};` phía trước.)

Bỏ qua 1 form: thêm thuộc tính `data-ag-ignore`. Đặt tên chuyển đổi cho form: `data-ag-name="dang_ky_tu_van"`.
Tắt tự bắt: `<script src=".../t.js" data-auto="0" async>`.

## 3. Kết nối Google (Ads, GA4, Search Console)

1. **Google Cloud Console** → tạo project → bật *Google Ads API*, *Google Analytics Data API*, *Google Search Console API*.
2. Tạo **OAuth Client ID** loại *Desktop app* → điền `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.
3. Lấy refresh token (chạy trên máy có trình duyệt):
   `node scripts/get-refresh-token.js` → dán `GOOGLE_REFRESH_TOKEN` vào `.env`.
4. **Developer token** Google Ads: tài khoản MCC → *Công cụ → Trung tâm API*. Token mức *Test* chỉ dùng được với tài khoản test; cần xin *Basic access* để chạy tài khoản thật.
5. `GOOGLE_ADS_CUSTOMER_ID` (bỏ dấu gạch), `GOOGLE_ADS_LOGIN_CUSTOMER_ID` nếu đi qua MCC.
6. `GA4_PROPERTY_ID` (Quản trị → Thông tin chi tiết thuộc tính), `GSC_SITE_URL` (vd `sc-domain:example.vn`).
7. (Tùy chọn) Đẩy chuyển đổi web về Ads: tạo Conversion Action loại *Import → Lượt nhấp* trong Google Ads,
   điền `GOOGLE_ADS_CONVERSION_ACTION=customers/<id>/conversionActions/<id>`. Chuyển đổi bị đánh dấu nghi ảo **không** được đẩy.
   Lưu ý: tránh đếm trùng nếu đã có tag chuyển đổi Google Ads cho cùng hành động — chỉ để 1 cái là *Primary*.

Bấm **Đồng bộ Google** trên dashboard để chạy ngay; mục *Trạng thái đồng bộ* hiện lỗi chi tiết nếu sai cấu hình.
Nếu Google báo phiên bản API hết hạn, đổi `GOOGLE_ADS_API_VERSION` sang phiên bản mới nhất.

## 4. Cách chấm điểm click ảo

Điểm session (cộng dồn): trình duyệt tự động/webdriver (+60), User-Agent bot (+60), IP datacenter/VPN (+40),
click QC rồi thoát < 3s không tương tác (+30) / < 8s (+15), múi giờ ngoài khu vực mục tiêu (+15), thông số thiết bị bất thường (+10).

Điểm IP (24h gần nhất, chỉ xét IP có click quảng cáo) = điểm session tệ nhất +
≥3 / ≥5 / ≥10 click QC (+25 / +45 / +70), click liên tiếp < 2 phút (+15),
cùng thiết bị click từ ≥3 IP — dấu hiệu đổi IP/4G (+30), thời gian ở lại TB < 5s (+15),
**có chuyển đổi hợp lệ (−40)**. IP ≥ `FRAUD_THRESHOLD` (mặc định 60) vào danh sách *Chờ duyệt*.

Khi Sếp bấm **Duyệt chặn**: IP được thêm vào loại trừ IP của mọi campaign Search/Display/Video đang bật
(Google giới hạn 500 IP/campaign, hệ thống tự bỏ qua campaign đã đầy). Performance Max không hỗ trợ loại trừ IP cấp campaign.

**Lưu ý thực tế ở Việt Nam:** mạng 4G (Viettel/Vina/Mobi) dùng chung IP cho nhiều người (CGNAT) và đổi IP liên tục,
nên chặn IP chỉ hiệu quả với click ảo dùng wifi/IP cố định/datacenter. Vì vậy hệ thống để **Sếp duyệt** chứ không tự chặn.
Thêm IP văn phòng/nhân viên vào `WHITELIST_IPS`. Google vẫn tự lọc và hoàn tiền click không hợp lệ (cột *Click không hợp lệ*).

## 5. Triển khai lên VPS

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
  }
}
```
Rồi `certbot --nginx -d track.ten-mien-cua-sep.vn`. Sao lưu định kỳ thư mục `data/`.

## 6. API

| Method | Đường dẫn | Mô tả |
|---|---|---|
| GET | `/t.js` | Script tracker (công khai) |
| POST | `/collect` | Nhận sự kiện (công khai, giới hạn 120 req/phút/IP, kiểm tra `ALLOWED_ORIGINS`) |
| GET | `/api/summary?days=30` | Toàn bộ số liệu dashboard (Basic Auth) |
| POST | `/api/flags/:ip/approve` \| `reject` \| `reset` | Duyệt chặn / bỏ qua / xem lại IP |
| POST | `/api/sync` | Đồng bộ Google ngay |
