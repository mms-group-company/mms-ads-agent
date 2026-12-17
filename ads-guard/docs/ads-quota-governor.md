# Bộ điều phối hạn mức Google Ads API (quota governor) — thiết kế & runbook

Mã: `src/adsquota.js` (sổ cái + chính sách), `src/google.js` (đường vận chuyển duy nhất tới Google Ads API), `src/sync.js` (nhóm ưu tiên, nhịp đồng bộ, hoãn).
Test: `test/quota-governor.test.js`, `test/quota-transport.test.js`, `test/quota-multiprocess.test.js`, `test/quota-hotfix.test.js` (hồi quy hotfix). Đo tải: `scripts/quota-workload.mjs`.

> **Hotfix sau PR #121 (lược đồ sổ cái v2):** hạn mức Google Ads tính theo **dự án Google Cloud** (không theo developer token) trên **cửa sổ trượt 24 giờ** (không reset lúc 0h PT) —
> theo [Quotas](https://developers.google.com/google-ads/api/docs/best-practices/quotas) và [Access levels](https://developers.google.com/google-ads/api/docs/access-levels)
> ("Daily API usage limits are based on the number of API operations made by your Google Cloud project"; "per day" = 24 giờ trượt). Mục 0 tóm tắt thay đổi;
> các mục dưới đã cập nhật theo.

## 0. Hotfix sau PR #121 — thay đổi & lý do

| # | Lỗi (P1) | Sửa | Test |
|---|---|---|---|
| 1 | Khoá sổ cái = developer token → 2 token cùng dự án GCP được tính 2 lần hạn mức; đổi token = "hạn mức mới" | Khoá = dự án GCP lấy từ OAuth client ID (`<số dự án>-xxx.apps.googleusercontent.com`, HMAC `gp_…`); client ID lạ → theo OAuth client (`gc_…`); chưa có OAuth → developer token (`tk_…`, như cũ) | H1 ×2 |
| 2 | Hạn mức theo ngày PT: qua 0h PT app tưởng còn đủ 2.304 trong khi Google còn đếm lệnh của 24 giờ trước → 429 | Bảng `quota_window` (ô 1 phút): ngân sách = tổng operation trong 24 giờ gần nhất (tổng / nhóm / tài khoản). Ô chỉ hết hạn khi **cả phút** đã quá 24 giờ (bảo thủ). `retryAt` = lúc đủ op cũ ra khỏi cửa sổ, không phải 0h PT. Hết hạn mức "daily" không kèm thời gian chờ → ngắt `ADS_QUOTA_DAILY_NO_HINT_MIN` (60) phút rồi thăm dò | H2 ×2, H8, T07, T15 |
| 3 | Baseline (`seedBaseline`) cộng vào ngày PT, khoá theo developer token, trang trạng thái & route nhập dùng khoá khác nhau | Số nhập = op đã dùng **trong 24 giờ gần nhất của dự án GCP**, ghi vào cửa sổ tại thời điểm nhập (hết hạn sau đúng 24 giờ — bảo thủ); từ chối số > `GOOGLE_ADS_DAILY_LIMIT`, số không nguyên; route và trang trạng thái cùng `adsQuotaKey()` | H3 ×2 |
| 4 | Sổ cái: marker so trong cùng ngày PT (khôi phục bản cũ sang ngày khác không bị phát hiện); marker ghi không fsync; file bị xoá / thay khi đang chạy vẫn ghi tiếp vào inode đã mất; WAL không gộp khi tắt | Marker v2 lưu tổng cửa sổ 24 giờ + `at`, so được qua ngày PT; ghi tạm + `fsync` + `rename` + `fsync` thư mục, mỗi 20 vé hoặc 60 giây; kiểm tra inode + `install_id` mỗi 25 vé và mỗi lần dọn → ngừng (`STORE_LOST`); `wal_checkpoint(TRUNCATE)` khi tắt êm. Mất sổ cái → hoãn **24 giờ** (không phải 0h PT) | H5 ×2, T15/T04 |
| 5 | Bước bị cổng hạn mức hoãn ghi `sync_log.ok = 0` → trang Độ tin cậy / Việc hôm nay / Kiểm tra báo "lỗi đồng bộ" | `ok = 2` (`SYNC_DEFERRED`) = tạm hoãn: không phải lỗi, không phải thành công; Độ tin cậy giữ theo độ mới của số liệu, ghi chú "đang tạm hoãn" | H6, T10/T11 |
| 6 | Đẩy chuyển đổi (P0) chạy **cuối** lượt đồng bộ giờ, bị hoãn theo khi P2/P3 hết ngân sách; trễ p95 ~69 phút | Hàng chờ P0 chạy **đầu** lượt + vòng riêng `CONV_PUSH_MINUTES` (15) phút, khoá trong tiến trình + giữa tiến trình; chỉ hoãn khi chặn thật cả dự án (Google ngắt, sổ cái lỗi, chờ số liệu nền, chưa xác minh). Lệnh ghi gặp cầu dao chờ thăm dò → hoãn ngay (`AWAIT_PROBE`, không chờ 120 giây, không dừng lượt — bước đọc sau đó làm thăm dò), cuối lượt đẩy lại | H7 ×2, T05 |
| 7 | Benchmark PR #121 đo với hạn mức 1.000.000 (không thật). Đo lại với Explorer 2.880: tổng chỉ dùng ~67% nhưng số liệu chiến dịch trễ tới 5–6 giờ vì bước phụ ăn hết phần của tài khoản | Bước báo cáo phụ (soft) chỉ dùng tới `ADS_QUOTA_SOFT_PCT` (60)% phần nhóm / tài khoản; bước lõi (`google_ads`, `click_view`, `changes`) dùng hết. Script đo nhận hạn mức thật + 48 giờ + chuyển đổi + độ mới số liệu | H9, T13 |

**Chuyển từ sổ v1:** lần mở đầu tiên tự nâng lên v2 — vé 24 giờ gần nhất và baseline đã nhập được đưa vào cửa sổ. Lệnh đầu tiên theo khoá dự án GCP **kế thừa** sổ theo developer token cũ (số đã dùng trong cửa sổ, cầu dao đang ngắt, trạng thái active / onboarding) → **không** phải chờ 24 giờ sau deploy nếu sổ cũ đang active. `quota_usage_agg` (v1) không còn dùng.

> Số liệu trên trang hạn mức là **"usage do MMS ghi nhận"** (ước tính theo quy tắc tính operation của Google), **không phải** số chính xác của Google.
> Consumer khác dùng chung **dự án Google Cloud** (script, công cụ khác dùng cùng OAuth client / dự án) có thể làm cạn hạn mức sớm — 429 của Google luôn có quyền ngắt.

## 1. Cách hoạt động

```
mọi lệnh tới googleads.googleapis.com (đọc, ghi, thử lại, dò phiên bản)
  └─ google.js adsFetch(): chụp danh tính (token, CID, login CID, khách hàng, mục đích) TRƯỚC mọi await
       ├─ gom lệnh đọc giống hệt đang chạy (singleflight, trong 1 tiến trình, không lưu đệm sau khi xong)
       └─ adsSend(): lấy OAuth token → gov.acquire() → BEGIN IMMEDIATE
             kiểm tra: token đã có số liệu nền? cầu dao (token / cid / dịch vụ)? số lệnh đang chạy & giãn cách?
                       hạn mức tổng / nhóm P0–P3 / tài khoản trong CỬA SỔ 24 GIỜ? → ghi nợ operation (ô phút) + vé (lease) → COMMIT
           → fetch (timeout 120 giây gồm cả đọc thân) → gov.complete() (thành công / lỗi / không rõ — KHÔNG hoàn credit)
           → 429 / RESOURCE_EXHAUSTED: ghi ngắt (atomic max, không rút ngắn) → mọi tiến trình cùng ngừng
```

* **Không giữ giao dịch qua await / mạng.** Cấp vé là 1 giao dịch đồng bộ ngắn (`busy_timeout` 200 ms; bận thì chờ bất đồng bộ 20–80 ms rồi thử lại, tối đa ~150 lần → `ADS_QUOTA_STORE_UNAVAILABLE`).
* **Không dự phòng RAM.** Sổ cái không mở / không ghi được / hỏng / sai phiên bản → mọi lệnh Google Ads bị từ chối (`ADS_QUOTA_STORE_UNAVAILABLE`), GA4 / Search Console / Data Manager vẫn chạy (không đi qua cổng). Chỉ khi chạy test (`node --test`) hoặc đặt rõ `ADS_QUOTA_ALLOW_MEMORY=1` mới dùng sổ cái tạm trong bộ nhớ.
* **Ngắt & mở lại:** `CLOSED → OPEN` (Google ngắt dài > 30 giây hoặc hết hạn mức ngày) → hết hạn → **1 lệnh ĐỌC** thăm dò (lease dùng chung mọi tiến trình), lệnh ghi không làm thăm dò → Google trả lời (không phải hạn mức / 401 / 403 / 5xx) thì đóng; 429 thì mở lại; mất mạng / đăng nhập lỗi thì chờ an toàn 60 giây.
* **429 ngắn (≤ 30 giây):** ghi thời gian chờ chung, thử lại qua cổng (đọc tối đa 2 lần; ghi chỉ khi Google từ chối hẳn — 429 — như chính sách cũ; 5xx / mất mạng / không rõ thì KHÔNG gửi lại lệnh ghi). 429 không gợi ý: lùi dần có jitter, có giới hạn, không gắn nhãn "hạn mức ngày".
* **Hết hạn mức ngày (Google nói rõ "daily / per day"):** ngắt cả dự án GCP đúng thời gian Google yêu cầu; Google không nói → `ADS_QUOTA_DAILY_NO_HINT_MIN` (60) phút rồi 1 lệnh đọc thăm dò (cửa sổ trượt — **không** chờ 0h PT). 429 dài không nói rõ phạm vi → ngắt token theo đúng gợi ý (không gắn nhãn ngày). `rateScope: ACCOUNT` → chỉ ngắt CID đó; keyword planner → chỉ ngắt dịch vụ đó.

## 2. Sổ cái (SQLite sidecar)

* Mặc định: `dirname(resolve(DB_PATH))/ads-quota.db` (Railway: `/app/data/ads-quota.db`). Đổi bằng `ADS_QUOTA_DB_PATH`. **Không** lấy từ cấu hình khách hàng.
* `journal_mode=WAL`, `synchronous=FULL`, `busy_timeout=200`, quyền file `0600`. `PRAGMA quick_check` mỗi lần mở. Nâng cấp lược đồ theo phiên bản (`quota_meta.schema_version`), idempotent; sổ cái phiên bản mới hơn mã → từ chối (không chạy bản cũ trên sổ cái mới).
* Bảng: `quota_window` (v2 — **dùng để quyết định**: khoá × ô 1 phút × nhóm × tài khoản → operation; giữ 48 giờ), `quota_token_state` (cầu dao theo phạm vi), `quota_token_known` (onboarding / loss), `quota_usage_daily` (thống kê báo cáo: khoá × ngày PT × nhóm × CID × khách × loại), `quota_reservation` (vé), `quota_rate_state`, `quota_cids`, `quota_alloc_snapshot`, `quota_job_state`, `quota_audit`. `quota_usage_agg` (v1) giữ lại nhưng không dùng.
* Khoá hạn mức nhận diện bằng HMAC-SHA256: `gp_` (dự án GCP) / `gc_` (OAuth client) / `tk_` (developer token, khi chưa có OAuth) + 24 hex — không lưu số dự án, client ID, token thô; trạng thái chỉ hiện 8 ký tự đầu.
* Thời gian lưu UTC epoch. **Hạn mức = cửa sổ trượt 24 giờ** (`ADS_QUOTA_WINDOW_HOURS`). Ngày PT chỉ còn dùng cho thống kê `history` và ảnh chụp danh sách CID.
* Lưu giữ: tổng ngày 90 ngày (`ADS_QUOTA_RETENTION_DAYS`), vé 21 ngày (14–30, `ADS_QUOTA_RESERVATION_RETENTION_DAYS`); không xoá ngày hiện tại, vé đang chạy, ngắt còn hiệu lực. Dọn mỗi 5 phút (máy chủ).
* Không ghi GAQL, nội dung lệnh, GCLID, thông tin khách, token OAuth / developer. Lý do ngắt chỉ giữ mã + tên giới hạn đã lọc ký tự.

### Topology — CHỈ 1 máy
**Độ bền:** `synchronous=FULL` + WAL (mất điện không mất vé đã COMMIT); marker cạnh sổ cái (`ads-quota.db.marker.json`, ghi bền bằng fsync) phát hiện khôi phục bản cũ / mất file trong 24 giờ; file sổ cái bị xoá / thay khi đang chạy → ngừng gọi Google Ads tới khi khởi động lại (`STORE_LOST`, `/healthz` báo `adsQuota: unavailable`); tắt êm gộp WAL.

SQLite chỉ đúng khi **mọi tiến trình** (máy chủ, `npm run sync -- --once`, vòng nền) chạy trên **cùng 1 máy, cùng ổ lưu bền (persistent volume)** và dùng **đúng 1 file**. Không hỗ trợ nhiều máy / nhiều bản sao (replica) mỗi bản 1 file — mỗi bản sẽ tự cho mình đủ hạn mức. **Trước khi chạy ngang (scale out)** phải chuyển sổ cái sang kho dùng chung có giao dịch (Postgres): giữ nguyên lược đồ, thay `BEGIN IMMEDIATE` bằng `SERIALIZABLE` hoặc khoá tư vấn (`pg_advisory_xact_lock(hash(khoá))`) quanh tổng `quota_window` 24 giờ, vé / cầu dao / giãn cách dùng cùng giao dịch; `quota_job_state` dùng `FOR UPDATE SKIP LOCKED`.

## 3. Chính sách (chỉ quản trị, qua biến môi trường)

### Chế độ `google` (mặc định từ 12/2026) — theo hạn mức của Google

Không chia cứng hạn mức theo nhóm / tài khoản nữa. Mọi việc dùng chung hạn mức của dự án Google Cloud, có 3 lớp an toàn:

1. **Tổng** ≤ `GOOGLE_ADS_DAILY_LIMIT` × `GOOGLE_ADS_QUOTA_UTILIZATION` (mặc định **95%**: Basic 15.000 → **14.250**).
2. **Trần theo nhóm, tính trên TỔNG đã dùng** (`ADS_QUOTA_CEILINGS`, mặc định `P0:100,P1:97,P2:92,P3:85`): báo cáo nặng (P3) dừng khi tổng chạm 85%, báo cáo cốt lõi (P2) 92%, thao tác người dùng (P1) 97%; đẩy chuyển đổi / chặn IP (P0) dùng được tới 100%. Bước báo cáo phụ dừng sớm hơn `ADS_QUOTA_SOFT_GAP` (mặc định 10) điểm %.
3. **1 tài khoản (CID) ≤ `ADS_QUOTA_ACCOUNT_MAX_PCT`%** (mặc định 50%) tổng, tính theo mã tài khoản thật — 1 tài khoản chạy lỗi không ăn hết phần của khách khác. `ADS_QUOTA_ACCOUNT_CAPS=0` tắt lớp này.

Mô phỏng `scripts/quota-workload.mjs` (11 dự án, 24 giờ): Basic 15.000 — chia cứng hoãn 171 bước, chế độ google hoãn **0**; Explorer 2.880 — chia cứng hoãn 1.659 bước, chế độ google hoãn **48** (chỉ báo cáo sâu), chuyển đổi gửi đủ, số liệu chiến dịch vẫn mỗi giờ.

Trang theo dõi: **`/ads-quota`** (menu Điều hành → Hạn mức Google Ads API, chỉ Chủ agency / quyền Hệ thống).

### Chế độ `strict` (`ADS_QUOTA_MODE=strict`) — chia cứng như bản trước

Bảng dưới đây mô tả chế độ chia cứng (và các biến dùng chung cho cả 2 chế độ). Bảng đo ở mục 4 là chế độ này.

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `GOOGLE_ADS_DAILY_LIMIT` | *(trống)* | Hạn mức operation / 24 giờ của **dự án Google Cloud** theo mức truy cập **đã xác minh** trong Trung tâm API (Explorer 2.880 với tài khoản thật, Basic 15.000, Standard không giới hạn). **Trống = chưa bật gọi Google Ads thật** (`TIER_UNVERIFIED`). |
| `GOOGLE_ADS_QUOTA_UTILIZATION` | `0.95` (google) / `0.80` (strict) | Chỉ dùng 80% (chừa cho sai số / consumer khác). 2.880 × 80% = **2.304**; 15.000 × 80% = 12.000. |
| `ADS_QUOTA_BUCKETS` | `P0:25,P1:20,P2:40,P3:15` | Chia cứng (phải đủ 100%). Làm tròn xuống từng nhóm, dư cộng lần lượt P2 → P3 → P0 → P1: 2.304 → **576 / 460 / 922 / 346**. |
| `ADS_QUOTA_AGENCY_PCT` | `6` | Phần MCC / không rõ tài khoản (% hạn mức tổng), **nằm trong P3** (2.304 → 138). |
| `ADS_QUOTA_ACCOUNT_CAPS` | bật | Chia mỗi nhóm cho từng CID (bằng nhau, hoặc `ADS_QUOTA_ACCOUNT_WEIGHTS=1234567890:2,…`). |
| `ADS_QUOTA_MAX_INFLIGHT_TOKEN` / `_CID` | 2 / 1 | Lệnh đang chạy cùng lúc (dùng chung mọi tiến trình). |
| `ADS_QUOTA_SPACING_TOKEN_MS` / `_CID_MS` / `ADS_QUOTA_KP_SPACING_MS` | 1000 | Giãn cách tối thiểu (không phải QPS của Google). |
| `ADS_QUOTA_QUEUE_MAX` | 100 | Hàng chờ / token / tiến trình. |
| `ADS_QUOTA_INTERACTIVE_WAIT_MS` / `_BACKGROUND_WAIT_MS` | 10000 / 120000 | Chờ tối đa (người dùng / việc nền) rồi trả lỗi có `retryAt`. |
| `ADS_QUOTA_ALERT_THRESHOLDS` | `70,85,95` | Ngưỡng cảnh báo (% ngân sách nội bộ trong 24 giờ trượt), mỗi ngưỡng 1 lần; báo lại sau khi đã xuống dưới ngưỡng thấp nhất. |
| `ADS_QUOTA_WINDOW_HOURS` | `24` | Cửa sổ trượt của Google. Không giảm. |
| `ADS_QUOTA_DAILY_NO_HINT_MIN` | `60` | Google báo hết hạn mức ngày mà không nói chờ bao lâu → chờ bấy nhiêu phút rồi thăm dò. |
| `ADS_QUOTA_SOFT_PCT` | `60` | Bước báo cáo phụ chỉ dùng tới % này của phần nhóm / tài khoản (phần còn lại giữ cho bước lõi). |
| `CONV_PUSH_MINUTES` | `15` | Vòng riêng đẩy chuyển đổi / điều chỉnh / đơn chốt (P0). `0` = tắt (chỉ chạy đầu mỗi lượt đồng bộ). |
| `ADS_QUOTA_DB_PATH` | cạnh `DB_PATH` | Đường dẫn sổ cái. |
| `SYNC_CADENCE` | bật | `off` = mọi phần đồng bộ chạy mỗi lượt như cũ. |
| `SYNC_STAGGER_MS` | 600000 | Lệch giờ khởi động đồng bộ theo dự án (0–10 phút, cố định theo CID). |

**Nhóm ưu tiên (do máy chủ quyết, không nhận từ người gọi):**
* **P0** — đẩy chuyển đổi offline, đơn chốt, điều chỉnh giá trị (kể cả lệnh đọc phụ thuộc), chặn IP (`customerNegativeCriteria`, `campaignCriteria` có `ipBlock`).
* **P1** — mọi lệnh ghi khác (người dùng đã duyệt: tạo chiến dịch PAUSED, phủ định, ngân sách…), lệnh đọc khi người dùng mở trang (yêu cầu HTTP).
* **P2** — đồng bộ cốt lõi: chiến dịch/ngày, click → từ khóa, cụm từ tìm kiếm, tỷ lệ hiển thị, thiết bị, chuyển đổi theo hành động, danh mục, lịch sử thay đổi, cài đặt đo lường.
* **P3** — dữ liệu sâu / thêm, tra lại click cũ, hoá đơn hoàn tiền, MCC (phần agency), dò phiên bản, mọi lệnh đọc không rõ mục đích.
Giai đoạn đầu **chia cứng**: P3 không vay P0/P1, không ngoại lệ vượt tổng (kể cả làm mới tay, quản trị, thăm dò).

**Lõi / phụ:** trong P2–P3, bước lõi (`google_ads`, `click_view`, `changes`) dùng hết phần; bước phụ (mọi bước đọc khác) chỉ tới `ADS_QUOTA_SOFT_PCT`%. Lệnh do người dùng mở trang (P1) và P0 không bị giới hạn mềm.

**Theo tài khoản:** ảnh chụp danh sách CID đang bật + phiên bản cấu hình **theo ngày PT** (lấy ở lệnh đầu tiên của ngày); phần của mỗi tài khoản áp trên cửa sổ 24 giờ. Mỗi nhóm P0–P2 chia đều cho các CID + 1 phần "agency"; P3 = phần agency (`ADS_QUOTA_AGENCY_PCT`) + phần còn lại chia đều CID. Thêm CID giữa ngày **không tạo thêm hạn mức**: CID mới / không rõ dùng phần agency tới kỳ sau. Nhiều dự án cùng 1 CID dùng chung 1 phần. Giảm cấu hình dưới mức đã dùng → chặn tiếp, không reset số đã dùng.

## 4. Nhịp đồng bộ (đề xuất pilot, `src/sync.js STEP_EVERY`)

| Phần | Nhịp |
|---|---|
| Đẩy chuyển đổi / đơn chốt / điều chỉnh giá trị (P0) | **đầu** mỗi lượt + vòng riêng 15 phút (`CONV_PUSH_MINUTES`) |
| Chiến dịch/ngày (`google_ads`), click → từ khóa hôm nay, lịch sử thay đổi | mỗi lượt (60 phút, như cũ) |
| Click → từ khóa hôm qua | 6 giờ |
| Danh mục (quảng cáo bị từ chối, link đích; phần nặng từ khóa / vị trí / vùng vẫn 1 lần/ngày) | 2 giờ |
| Cụm từ tìm kiếm, tỷ lệ hiển thị, thiết bị, chuyển đổi theo hành động (giữ khoảng 30 ngày để nhận chuyển đổi về muộn) | 4 giờ |
| Hành động chuyển đổi, cài đặt đo lường | 12 giờ |
| Liên kết vị trí (Business Profile) | 24 giờ |
| Dữ liệu sâu / thêm (6 giờ), tra lại click (tối đa 10 ngày/lượt), hoá đơn (1 lần/ngày) | như cũ |

Mốc thành công lưu trong DB của dự án (`settings._syncAt:<phần>`); bị hoãn / lỗi **không** dời mốc. Làm mới tay (`POST /api/sync`) bỏ qua nhịp, vẫn qua cổng.
Nhật ký `sync_log.ok`: `1` thành công · `0` lỗi thật · `2` tạm hoãn vì cổng hạn mức (không gọi Google, dữ liệu cũ giữ nguyên, tự chạy lại).

**Đo với HẠN MỨC THẬT (hotfix)** — `node scripts/quota-workload.mjs <thư mục> normal|incident 2880|15000|none 48`: 11 dự án (10 CID + 1 CID dùng chung), 1 dự án GCP, 48 giờ, 2 chuyển đổi / giờ / dự án, mỗi lệnh Google làm đồng hồ chạy 1 giây. `main` = 7a8e5a2 (sau PR #121).

| Hạn mức | Kịch bản | Bản | Lệnh / 48h | Đỉnh op / 24h trượt | Ngân sách | Chiến dịch cập nhật | Trễ số liệu tối đa | Chuyển đổi gửi | Trễ đẩy p50 / p95 / max (phút) |
|---|---|---|---|---|---|---|---|---|---|
| Explorer 2.880 | bình thường | main | 2.843 | 1.534 | 2.304 | 459 / 528 | 5 giờ | 1.032 / 1.045 | 40 / 69 / 70 |
| | | **hotfix** | 2.652 | 1.481 | 2.304 | **528 / 528** | **1 giờ** | **1.045 / 1.045** | **16 / 25 / 25** |
| Explorer 2.880 | sự cố 429 45 phút + khởi động lại | main | 2.834 | 1.518 | 2.304 | 456 / 528 | 5 giờ | 1.032 / 1.045 | 40 / 69 / 129 |
| | | **hotfix** | 2.605 | 1.434 | 2.304 | **517 / 528** | **2 giờ** | **1.045 / 1.045** | **16 / 25 / 78** |
| Basic 15.000 | bình thường | main | 3.896 | 2.070 | 12.000 | 528 / 528 | 1 giờ | 1.032 / 1.045 | 39 / 68 / 69 |
| | | hotfix | 4.010 | 2.030 | 12.000 | 528 / 528 | 1 giờ | 1.045 / 1.045 | 16 / 25 / 25 |
| Basic 15.000 | sự cố | main | 3.853 | 2.026 | 12.000 | 517 / 528 | 2 giờ | 1.032 / 1.045 | 40 / 69 / 129 |
| | | hotfix | 3.967 | 2.022 | 12.000 | 517 / 528 | 2 giờ | 1.045 / 1.045 | 16 / 25 / 78 |

Đọc bảng: (1) **Explorer 2.880 không đủ cho mọi báo cáo mỗi giờ của 11 dự án** — bước phụ (dữ liệu sâu, tra lại click, hoá đơn, danh mục…) bị hoãn nhiều (ghi `ok = 2`), bước lõi vẫn đủ mỗi giờ. Nếu cần đủ báo cáo phụ: xin **Basic (15.000)**. (2) Vòng đẩy chuyển đổi 15 phút tốn thêm ~1 operation / lần gửi (gửi lẻ thay vì gom theo giờ): +~260 op/ngày ở tải giả lập này, nằm trong phần P0 (576 với Explorer). (3) "1.032 / 1.045" của `main` = chuyển đổi của giờ cuối chưa tới lượt gửi. (4) Số giả lập, chưa phải số production. Test `H9` khoá các kết quả Explorer này.

**Đo trước / sau** (cùng dữ liệu giả, đồng hồ giả, 24 giờ, 10 CID + 1 CID dùng chung 2 dự án — `node scripts/quota-workload.mjs <thư mục> normal|incident`):

| Kịch bản | `main` 06838d7 | Nhánh này | Giảm |
|---|---|---|---|
| Ngày bình thường | 4.235 lệnh HTTP | 1.870 | −55,8% |
| Sự cố 429 (2703 giây) + khởi động lại giữa sự cố | 4.094 | 1.849 | −54,8% |

Theo loại (bình thường): `campaign` 1.100 → 506, `customer` 792 → 66, `click_view` 528 → 308, `search_term_view` / `conversion_action` / `customer_asset_set` 264 → 66 / 22 / 11; dữ liệu sâu / thêm không đổi (44). Toàn bộ giảm đến từ nhịp đồng bộ; riêng bộ điều phối (không đổi nhịp) không giảm số lệnh trong ngày bình thường (chỉ chặn gọi thừa khi Google đang ngắt / khi khởi động lại). Đây là số **giả lập**, không phải số production.

## 5. Quan sát & phân quyền

* `GET /api/ads-quota` — **chỉ quyền Hệ thống (Chủ agency)**, `cache-control: no-store`, **không gọi Google**. Khoá = dự án GCP của OAuth client hiện tại. Mới: `quotaScope` (gcp_project / oauth_client / developer_token), `window: 'rolling_24h'`, `usedOps` / `remainingOps` / `buckets[].used` = trong **24 giờ gần nhất**, `externalOps` (baseline đã nhập còn trong cửa sổ), `nextReleaseAt(Vn)` + `nextReleaseOps` (lô op cũ nhất sắp ra khỏi cửa sổ; thay `resetAt` — không còn "giờ reset"). Giữ các trường cũ (`blocked, until, untilVn, since, reason, day, calls, top, blockedCalls`; `calls` = lệnh HTTP đã gửi trong ngày PT — thống kê) + `kind` (daily_quota / google_quota / google_rate / local_budget / onboarding / ledger_lost / tier_unverified / store_unavailable), `retryAt` (ISO), `retryAtVn`, `cap, usedOps, remainingOps, usedPct, buckets, requests, estimatedOps, retries, deferred, outcomes, cacheHits, cacheHitRatio, inflight, queued, stage, circuits, byPurpose, byAccount, byKind, history (30 ngày), onboarding`.
* `POST /api/ads-quota/baseline {usedOps, note}` — quyền Hệ thống: nhập số operation dự án GCP đã dùng **trong 24 giờ gần nhất**, đọc ở Google Cloud Console → APIs & Services → Google Ads API → *Metrics* / *Quotas & System Limits* (gồm cả app khác dùng chung dự án). Bật ngay dự án mới / sau mất sổ cái; chỉ tăng, không giảm; số nguyên ≤ `GOOGLE_ADS_DAILY_LIMIT`; hết hạn sau 24 giờ; ghi `quota_audit`.
* `GET /api/me` → `adsQuota: { blocked, kind, untilVn, retryAt, retryAtVn }` (không có lý do thô, không số của khách khác).
* Lỗi cổng trả cho API: HTTP 429 (`ADS_QUOTA`, `ADS_RATE_LIMIT`, `ADS_QUOTA_BUDGET`) hoặc 503 (`ADS_QUOTA_DEFERRED`, `ADS_QUOTA_STORE_UNAVAILABLE`) với `{ code, reason, scope, retryAt, retryAtVn }`, không giả thành công. *(Các route tự bắt lỗi và trả 400 như cũ vẫn trả 400 kèm thông báo tiếng Việt — xem mục "Còn mở".)*
* Telegram agency: 1 tin mỗi lần Google ngắt (chuyển trạng thái), 1 tin khi gọi lại được, ngưỡng 70/85/95% (theo từng dự án GCP đã biết).

## 6. Runbook kích hoạt (CHỈ sau khi được duyệt)

1. **Ổ lưu bền:** Railway Volume mount `/app/data` (đã có cho DB gốc) — sổ cái tự nằm ở `/app/data/ads-quota.db`. Không đặt `ADS_QUOTA_DB_PATH` ra ngoài volume.
2. **Xác minh mức truy cập** trong MCC → Công cụ → Trung tâm API (Explorer / Basic / Standard). **Xác định dự án Google Cloud** chứa OAuth client của app (số đầu của `GOOGLE_CLIENT_ID`) và **mọi consumer khác dùng chung dự án đó** (script, công cụ, app khác) — hạn mức là của **dự án**, không phải của developer token. Khách nào dùng OAuth client riêng (dự án khác) có sổ riêng.
3. Đặt `GOOGLE_ADS_DAILY_LIMIT` (và nếu cần `GOOGLE_ADS_QUOTA_UTILIZATION`). Chưa đặt → app chạy bình thường nhưng **không gọi Google Ads** (trang báo "Chưa bật gọi Google Ads thật"). Explorer 2.880: dự kiến báo cáo phụ bị giãn (xem bảng đo mục 4); muốn đủ → xin Basic.
4. **Bật lần đầu:**
   * **Nâng cấp từ bản PR #121 (sổ v1 đã chạy, đang active):** không cần làm gì — sổ tự nâng v2, khoá dự án GCP kế thừa số đã dùng 24 giờ + cầu dao của sổ cũ. Kiểm tra `/api/ads-quota` → `quotaScope = gcp_project`, `kind = null`, `usedOps` ≈ số trước deploy.
   * **Cài mới / dự án GCP chưa có trong sổ:** app hoãn Google Ads **đủ 24 giờ** (cửa sổ trượt — 0h PT không còn ý nghĩa). Muốn bật ngay: đọc số operation 24 giờ qua trong Cloud Console rồi `POST /api/ads-quota/baseline` (có nhật ký).
5. **Dừng hẳn tiến trình cũ** trước khi bật (bản cũ không đi qua sổ cái). Kiểm tra không còn worker / cron `npm run sync` của bản cũ.
6. **Kiểm tra sau bật:** `GET /api/ads-quota` → `kind=null`, `source=mms_ledger`, `usedOps` tăng dần, `stage=CLOSED`; log không có `[ads-quota] KHÔNG mở được sổ cái`.
7. **Không** reset / xoá / khôi phục bản cũ của `ads-quota.db` để "lấy lại hạn mức". Mất sổ cái (còn `ads-quota.db.marker.json`) hoặc khôi phục bản có số nhỏ hơn trong 24 giờ (kể cả sang ngày PT khác) → app tự hoãn 24 giờ (hoặc tới khi nhập baseline). Xoá / thay file khi app đang chạy → app ngừng gọi Google Ads tới khi khởi động lại.
8. **Theo dõi 24–72 giờ đầu:** `/api/ads-quota` (`usedPct`, `buckets`, `nextReleaseAtVn`), số dòng `sync_log.ok = 2` theo bước (bước phụ bị hoãn là bình thường với Explorer; bước `google_ads` / `offline_conversions` bị hoãn liên tục là bất thường), hàng chờ chuyển đổi (`conversions.uploaded_to_ads = 0` quá 30 phút).

### Sao lưu sổ cái (tách khỏi sao lưu dữ liệu doanh nghiệp)
* `backup.js` (Google Drive) **không** sao lưu / khôi phục sổ cái → khôi phục dữ liệu doanh nghiệp cũ không làm giảm số đã dùng.
* Nếu cần bản sao sổ cái (để điều tra): dùng SQLite online backup (`sqlite3 /app/data/ads-quota.db ".backup '/app/data/backups/ads-quota-<ngày>.db'"` hoặc `VACUUM INTO`), **không** copy file `.db` bỏ `-wal`.
* Không bao giờ khôi phục sổ cái cũ rồi chạy tiếp như 0. Nếu buộc phải thay, app sẽ hoãn 24 giờ; hoặc quản trị nhập số đã dùng đã xác minh. Thay file phải **dừng app trước**.

### Rollback
* Quay về bản mã cũ = **bỏ qua sổ cái** (bản cũ không có giới hạn chia sẻ). Nếu phải rollback: ưu tiên rollback tới 1 bản có sổ cái; nếu không có, **tạm dừng gọi Google Ads** (bỏ `GOOGLE_ADS_DEVELOPER_TOKEN` hoặc chế độ Script) cho tới kỳ reset. Giữ nguyên file `ads-quota.db` (bản mới sau đó đọc lại được).
* **Rollback hotfix → bản PR #121:** sổ đã lên v2 → bản #121 (chỉ hiểu v1) **từ chối mở** ("phiên bản 2 mới hơn mã") → chặn mọi lệnh Google Ads (fail closed, đúng thiết kế). Muốn chạy bản #121: dừng app, chuyển `ads-quota.db` sang chỗ khác (giữ để điều tra), để bản #121 tạo sổ mới — nó sẽ hoãn tới 0h PT (onboarding); **không** sửa tay `schema_version`.
* Dấu hiệu phải rollback / tạm dừng: sổ cái không dùng được / số đếm sai; lộ dữ liệu giữa khách; lệnh ghi bị gửi 2 lần; chuyển đổi chờ trễ quá SLA; mất dữ liệu đã lưu; vẫn bị 429 liên tục dù đã giới hạn.

### Lộ trình đề xuất (chỉ khi được duyệt)
CI offline → staging dữ liệu giả → canary 1–2 khách thật (đã duyệt) → mở rộng dần theo số liệu 24–72 giờ: tuổi dữ liệu, số lệnh / operation, số lần 429, hàng chờ chuyển đổi, không mất dữ liệu / không ghi đôi.

## 7. Còn mở (chưa làm trong PR này)

* Hàng chờ ưu tiên P0 > P3 / xoay vòng CID chỉ **trong 1 tiến trình**; giữa các tiến trình chỉ đảm bảo giới hạn (vé, giãn cách, hạn mức), không đảm bảo thứ tự.
* Gom lệnh đọc (singleflight) chỉ trong 1 tiến trình; **chưa có** bộ đệm TTL cho lệnh đọc (danh sách tài khoản MCC, hằng số vùng…).
* Đồng bộ: chưa có mốc thành công **từng phần** trong `syncDeep` / `syncMore` (bị hoãn thì lần sau làm lại cả cụm, giữ dữ liệu cũ).
* Hotfix: số dự án GCP lấy từ client ID — chưa xác minh trên dự án thật của MMS (Cloud Console). Baseline nhập tay đặt bảo thủ tại thời điểm nhập. Vòng đẩy chuyển đổi 15 phút gửi lẻ (chưa gom theo số lượng / thời gian chờ tối thiểu). Nhiều dự án GCP: trang `/api/ads-quota` chỉ hiện dự án của OAuth client gốc (cảnh báo ngưỡng chạy cho mọi dự án đã biết).
* Quét MCC: chưa chia lô 10 tài khoản / lượt có con trỏ; khi bị hoãn giữa chừng thì giữ số liệu cũ của tài khoản chưa quét, không đánh dấu đã quét xong.
* Nhiều route tự bắt lỗi và trả 400 (như trước) thay vì 429 / 503 — thông báo tiếng Việt vẫn nêu rõ lý do và giờ thử lại, nhưng chưa có `code` / `retryAt` dạng trường; chưa đổi từng route.
* Chưa có trang biểu đồ 7/30 ngày (số liệu có trong `history` của `/api/ads-quota`).
* Hạn mức Test account / production chưa tách riêng (dùng chung hạn mức bảo thủ).
