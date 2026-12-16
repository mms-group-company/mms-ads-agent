# Bộ điều phối hạn mức Google Ads API (quota governor) — thiết kế & runbook

Mã: `src/adsquota.js` (sổ cái + chính sách), `src/google.js` (đường vận chuyển duy nhất tới Google Ads API), `src/sync.js` (nhóm ưu tiên, nhịp đồng bộ, hoãn).
Test: `test/quota-governor.test.js`, `test/quota-transport.test.js`, `test/quota-multiprocess.test.js`. Đo tải: `scripts/quota-workload.mjs`.

> Số liệu trên trang hạn mức là **"usage do MMS ghi nhận"** (ước tính theo quy tắc tính operation của Google), **không phải** số chính xác của Google.
> Consumer khác dùng chung developer token (script, công cụ khác) có thể làm cạn hạn mức sớm — 429 của Google luôn có quyền ngắt.

## 1. Cách hoạt động

```
mọi lệnh tới googleads.googleapis.com (đọc, ghi, thử lại, dò phiên bản)
  └─ google.js adsFetch(): chụp danh tính (token, CID, login CID, khách hàng, mục đích) TRƯỚC mọi await
       ├─ gom lệnh đọc giống hệt đang chạy (singleflight, trong 1 tiến trình, không lưu đệm sau khi xong)
       └─ adsSend(): lấy OAuth token → gov.acquire() → BEGIN IMMEDIATE
             kiểm tra: token đã có số liệu nền? cầu dao (token / cid / dịch vụ)? số lệnh đang chạy & giãn cách?
                       hạn mức tổng / nhóm P0–P3 / tài khoản? → ghi nợ operation + vé (lease) → COMMIT
           → fetch (timeout 120 giây gồm cả đọc thân) → gov.complete() (thành công / lỗi / không rõ — KHÔNG hoàn credit)
           → 429 / RESOURCE_EXHAUSTED: ghi ngắt (atomic max, không rút ngắn) → mọi tiến trình cùng ngừng
```

* **Không giữ giao dịch qua await / mạng.** Cấp vé là 1 giao dịch đồng bộ ngắn (`busy_timeout` 200 ms; bận thì chờ bất đồng bộ 20–80 ms rồi thử lại, tối đa ~150 lần → `ADS_QUOTA_STORE_UNAVAILABLE`).
* **Không dự phòng RAM.** Sổ cái không mở / không ghi được / hỏng / sai phiên bản → mọi lệnh Google Ads bị từ chối (`ADS_QUOTA_STORE_UNAVAILABLE`), GA4 / Search Console / Data Manager vẫn chạy (không đi qua cổng). Chỉ khi chạy test (`node --test`) hoặc đặt rõ `ADS_QUOTA_ALLOW_MEMORY=1` mới dùng sổ cái tạm trong bộ nhớ.
* **Ngắt & mở lại:** `CLOSED → OPEN` (Google ngắt dài > 30 giây hoặc hết hạn mức ngày) → hết hạn → **1 lệnh ĐỌC** thăm dò (lease dùng chung mọi tiến trình), lệnh ghi không làm thăm dò → Google trả lời (không phải hạn mức / 401 / 403 / 5xx) thì đóng; 429 thì mở lại; mất mạng / đăng nhập lỗi thì chờ an toàn 60 giây.
* **429 ngắn (≤ 30 giây):** ghi thời gian chờ chung, thử lại qua cổng (đọc tối đa 2 lần; ghi chỉ khi Google từ chối hẳn — 429 — như chính sách cũ; 5xx / mất mạng / không rõ thì KHÔNG gửi lại lệnh ghi). 429 không gợi ý: lùi dần có jitter, có giới hạn, không gắn nhãn "hạn mức ngày".
* **Hết hạn mức ngày (Google nói rõ "daily / per day"):** ngắt token tới `max(0h PT kế tiếp, thời gian Google yêu cầu)`. 429 dài không nói rõ phạm vi → ngắt token theo đúng gợi ý (không gắn nhãn ngày). `rateScope: ACCOUNT` → chỉ ngắt CID đó; keyword planner → chỉ ngắt dịch vụ đó.

## 2. Sổ cái (SQLite sidecar)

* Mặc định: `dirname(resolve(DB_PATH))/ads-quota.db` (Railway: `/app/data/ads-quota.db`). Đổi bằng `ADS_QUOTA_DB_PATH`. **Không** lấy từ cấu hình khách hàng.
* `journal_mode=WAL`, `synchronous=FULL`, `busy_timeout=200`, quyền file `0600`. `PRAGMA quick_check` mỗi lần mở. Nâng cấp lược đồ theo phiên bản (`quota_meta.schema_version`), idempotent; sổ cái phiên bản mới hơn mã → từ chối (không chạy bản cũ trên sổ cái mới).
* Bảng: `quota_token_state` (cầu dao theo phạm vi), `quota_token_known` (onboarding / loss), `quota_usage_daily` (token × ngày PT × nhóm × CID × khách × loại), `quota_usage_agg` (tổng để cấp vé O(1)), `quota_reservation` (vé), `quota_rate_state`, `quota_cids`, `quota_alloc_snapshot`, `quota_job_state`, `quota_audit`.
* Token nhận diện bằng HMAC-SHA256 (`tk_` + 24 hex) — không lưu token thô; trạng thái chỉ hiện 8 ký tự đầu của khoá.
* Thời gian lưu UTC epoch; ngày tính hạn mức = ngày `America/Los_Angeles` (0h PT = 15:00 VN mùa đông / 14:00 VN mùa hè). Lệnh cấp trước 0h PT, xong sau 0h PT vẫn tính ngày cấp.
* Lưu giữ: tổng ngày 90 ngày (`ADS_QUOTA_RETENTION_DAYS`), vé 21 ngày (14–30, `ADS_QUOTA_RESERVATION_RETENTION_DAYS`); không xoá ngày hiện tại, vé đang chạy, ngắt còn hiệu lực. Dọn mỗi 5 phút (máy chủ).
* Không ghi GAQL, nội dung lệnh, GCLID, thông tin khách, token OAuth / developer. Lý do ngắt chỉ giữ mã + tên giới hạn đã lọc ký tự.

### Topology — CHỈ 1 máy
SQLite chỉ đúng khi **mọi tiến trình** (máy chủ, `npm run sync -- --once`, vòng nền) chạy trên **cùng 1 máy, cùng ổ lưu bền (persistent volume)** và dùng **đúng 1 file**. Không hỗ trợ nhiều máy / nhiều bản sao (replica) mỗi bản 1 file — mỗi bản sẽ tự cho mình đủ hạn mức. **Trước khi chạy ngang (scale out)** phải chuyển sổ cái sang kho dùng chung có giao dịch (Postgres): giữ nguyên lược đồ, thay `BEGIN IMMEDIATE` bằng `SERIALIZABLE` hoặc `SELECT … FOR UPDATE` trên dòng `quota_usage_agg (token, ngày, '*', '*')`, vé / cầu dao / giãn cách dùng cùng giao dịch; `quota_job_state` dùng `FOR UPDATE SKIP LOCKED`.

## 3. Chính sách (chỉ quản trị, qua biến môi trường)

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `GOOGLE_ADS_DAILY_LIMIT` | *(trống)* | Hạn mức ngày **đã xác minh** trong Trung tâm API (Explorer 2.880, Basic 15.000…). **Trống = chưa bật gọi Google Ads thật** (`TIER_UNVERIFIED`). |
| `GOOGLE_ADS_QUOTA_UTILIZATION` | `0.80` | Chỉ dùng 80% (chừa cho sai số / consumer khác). 2.880 × 80% = **2.304**; 15.000 × 80% = 12.000. |
| `ADS_QUOTA_BUCKETS` | `P0:25,P1:20,P2:40,P3:15` | Chia cứng (phải đủ 100%). Làm tròn xuống từng nhóm, dư cộng lần lượt P2 → P3 → P0 → P1: 2.304 → **576 / 460 / 922 / 346**. |
| `ADS_QUOTA_AGENCY_PCT` | `6` | Phần MCC / không rõ tài khoản (% hạn mức tổng), **nằm trong P3** (2.304 → 138). |
| `ADS_QUOTA_ACCOUNT_CAPS` | bật | Chia mỗi nhóm cho từng CID (bằng nhau, hoặc `ADS_QUOTA_ACCOUNT_WEIGHTS=1234567890:2,…`). |
| `ADS_QUOTA_MAX_INFLIGHT_TOKEN` / `_CID` | 2 / 1 | Lệnh đang chạy cùng lúc (dùng chung mọi tiến trình). |
| `ADS_QUOTA_SPACING_TOKEN_MS` / `_CID_MS` / `ADS_QUOTA_KP_SPACING_MS` | 1000 | Giãn cách tối thiểu (không phải QPS của Google). |
| `ADS_QUOTA_QUEUE_MAX` | 100 | Hàng chờ / token / tiến trình. |
| `ADS_QUOTA_INTERACTIVE_WAIT_MS` / `_BACKGROUND_WAIT_MS` | 10000 / 120000 | Chờ tối đa (người dùng / việc nền) rồi trả lỗi có `retryAt`. |
| `ADS_QUOTA_ALERT_THRESHOLDS` | `70,85,95` | Ngưỡng cảnh báo (% hạn mức nội bộ), mỗi ngưỡng 1 lần / ngày. |
| `ADS_QUOTA_DB_PATH` | cạnh `DB_PATH` | Đường dẫn sổ cái. |
| `SYNC_CADENCE` | bật | `off` = mọi phần đồng bộ chạy mỗi lượt như cũ. |
| `SYNC_STAGGER_MS` | 600000 | Lệch giờ khởi động đồng bộ theo dự án (0–10 phút, cố định theo CID). |

**Nhóm ưu tiên (do máy chủ quyết, không nhận từ người gọi):**
* **P0** — đẩy chuyển đổi offline, đơn chốt, điều chỉnh giá trị (kể cả lệnh đọc phụ thuộc), chặn IP (`customerNegativeCriteria`, `campaignCriteria` có `ipBlock`).
* **P1** — mọi lệnh ghi khác (người dùng đã duyệt: tạo chiến dịch PAUSED, phủ định, ngân sách…), lệnh đọc khi người dùng mở trang (yêu cầu HTTP).
* **P2** — đồng bộ cốt lõi: chiến dịch/ngày, click → từ khóa, cụm từ tìm kiếm, tỷ lệ hiển thị, thiết bị, chuyển đổi theo hành động, danh mục, lịch sử thay đổi, cài đặt đo lường.
* **P3** — dữ liệu sâu / thêm, tra lại click cũ, hoá đơn hoàn tiền, MCC (phần agency), dò phiên bản, mọi lệnh đọc không rõ mục đích.
Giai đoạn đầu **chia cứng**: P3 không vay P0/P1, không ngoại lệ vượt tổng (kể cả làm mới tay, quản trị, thăm dò).

**Theo tài khoản:** ảnh chụp danh sách CID đang bật + phiên bản cấu hình **theo ngày PT** (lấy ở lệnh đầu tiên của ngày). Mỗi nhóm P0–P2 chia đều cho các CID + 1 phần "agency"; P3 = phần agency (`ADS_QUOTA_AGENCY_PCT`) + phần còn lại chia đều CID. Thêm CID giữa ngày **không tạo thêm hạn mức**: CID mới / không rõ dùng phần agency tới kỳ sau. Nhiều dự án cùng 1 CID dùng chung 1 phần. Giảm cấu hình dưới mức đã dùng → chặn tiếp, không reset số đã dùng.

## 4. Nhịp đồng bộ (đề xuất pilot, `src/sync.js STEP_EVERY`)

| Phần | Nhịp |
|---|---|
| Chiến dịch/ngày (`google_ads`), click → từ khóa hôm nay, lịch sử thay đổi, đẩy chuyển đổi / đơn chốt / điều chỉnh giá trị | mỗi lượt (60 phút, như cũ) |
| Click → từ khóa hôm qua | 6 giờ |
| Danh mục (quảng cáo bị từ chối, link đích; phần nặng từ khóa / vị trí / vùng vẫn 1 lần/ngày) | 2 giờ |
| Cụm từ tìm kiếm, tỷ lệ hiển thị, thiết bị, chuyển đổi theo hành động (giữ khoảng 30 ngày để nhận chuyển đổi về muộn) | 4 giờ |
| Hành động chuyển đổi, cài đặt đo lường | 12 giờ |
| Liên kết vị trí (Business Profile) | 24 giờ |
| Dữ liệu sâu / thêm (6 giờ), tra lại click (tối đa 10 ngày/lượt), hoá đơn (1 lần/ngày) | như cũ |

Mốc thành công lưu trong DB của dự án (`settings._syncAt:<phần>`); bị hoãn / lỗi **không** dời mốc. Làm mới tay (`POST /api/sync`) bỏ qua nhịp, vẫn qua cổng.

**Đo trước / sau** (cùng dữ liệu giả, đồng hồ giả, 24 giờ, 10 CID + 1 CID dùng chung 2 dự án — `node scripts/quota-workload.mjs <thư mục> normal|incident`):

| Kịch bản | `main` 06838d7 | Nhánh này | Giảm |
|---|---|---|---|
| Ngày bình thường | 4.235 lệnh HTTP | 1.870 | −55,8% |
| Sự cố 429 (2703 giây) + khởi động lại giữa sự cố | 4.094 | 1.849 | −54,8% |

Theo loại (bình thường): `campaign` 1.100 → 506, `customer` 792 → 66, `click_view` 528 → 308, `search_term_view` / `conversion_action` / `customer_asset_set` 264 → 66 / 22 / 11; dữ liệu sâu / thêm không đổi (44). Toàn bộ giảm đến từ nhịp đồng bộ; riêng bộ điều phối (không đổi nhịp) không giảm số lệnh trong ngày bình thường (chỉ chặn gọi thừa khi Google đang ngắt / khi khởi động lại). Đây là số **giả lập**, không phải số production.

## 5. Quan sát & phân quyền

* `GET /api/ads-quota` — **chỉ quyền Hệ thống (Chủ agency)**, `cache-control: no-store`, **không gọi Google**. Giữ các trường cũ (`blocked, until, untilVn, since, reason, day, calls, top, blockedCalls`; `calls` = lệnh HTTP đã gửi hôm nay) + `kind` (daily_quota / google_quota / google_rate / local_budget / onboarding / ledger_lost / tier_unverified / store_unavailable), `retryAt` (ISO), `retryAtVn`, `cap, usedOps, remainingOps, usedPct, buckets, requests, estimatedOps, retries, deferred, outcomes, cacheHits, cacheHitRatio, inflight, queued, stage, circuits, byPurpose, byAccount, byKind, history (30 ngày), onboarding`.
* `POST /api/ads-quota/baseline {usedOps, note}` — quyền Hệ thống: nhập số operation đã dùng **đã xác minh** để bật token mới / sau mất sổ cái; chỉ tăng, không giảm; ghi `quota_audit`.
* `GET /api/me` → `adsQuota: { blocked, kind, untilVn, retryAt, retryAtVn }` (không có lý do thô, không số của khách khác).
* Lỗi cổng trả cho API: HTTP 429 (`ADS_QUOTA`, `ADS_RATE_LIMIT`, `ADS_QUOTA_BUDGET`) hoặc 503 (`ADS_QUOTA_DEFERRED`, `ADS_QUOTA_STORE_UNAVAILABLE`) với `{ code, reason, scope, retryAt, retryAtVn }`, không giả thành công. *(Các route tự bắt lỗi và trả 400 như cũ vẫn trả 400 kèm thông báo tiếng Việt — xem mục "Còn mở".)*
* Telegram agency: 1 tin mỗi lần Google ngắt (chuyển trạng thái), 1 tin khi gọi lại được, ngưỡng 70/85/95%.

## 6. Runbook kích hoạt (CHỈ sau khi được duyệt)

1. **Ổ lưu bền:** Railway Volume mount `/app/data` (đã có cho DB gốc) — sổ cái tự nằm ở `/app/data/ads-quota.db`. Không đặt `ADS_QUOTA_DB_PATH` ra ngoài volume.
2. **Xác minh mức truy cập** trong MCC → Công cụ → Trung tâm API (Explorer / Basic / Standard) và **mức dùng ngoài app** (script, công cụ khác dùng chung token). Ghi lại số đã dùng hôm nay nếu Google hiển thị.
3. Đặt `GOOGLE_ADS_DAILY_LIMIT` (và nếu cần `GOOGLE_ADS_QUOTA_UTILIZATION`). Chưa đặt → app chạy bình thường nhưng **không gọi Google Ads** (trang báo "Chưa bật gọi Google Ads thật").
4. **Bật vào kỳ hạn mức mới:** lần đầu thấy token, app hoãn Google Ads tới 0h PT kế tiếp (15:00 VN mùa đông) — an toàn vì không biết đã dùng bao nhiêu. Muốn bật ngay: `POST /api/ads-quota/baseline` với số đã dùng **đã xác minh** (có nhật ký).
5. **Dừng hẳn tiến trình cũ** trước khi bật (bản cũ không đi qua sổ cái). Kiểm tra không còn worker / cron `npm run sync` của bản cũ.
6. **Kiểm tra sau bật:** `GET /api/ads-quota` → `kind=null`, `source=mms_ledger`, `usedOps` tăng dần, `stage=CLOSED`; log không có `[ads-quota] KHÔNG mở được sổ cái`.
7. **Không** reset / xoá / khôi phục bản cũ của `ads-quota.db` để "lấy lại hạn mức". Mất sổ cái (còn `ads-quota.db.marker.json`) hoặc khôi phục bản có số nhỏ hơn trong cùng kỳ → app tự hoãn tới kỳ sau.

### Sao lưu sổ cái (tách khỏi sao lưu dữ liệu doanh nghiệp)
* `backup.js` (Google Drive) **không** sao lưu / khôi phục sổ cái → khôi phục dữ liệu doanh nghiệp cũ không làm giảm số đã dùng.
* Nếu cần bản sao sổ cái (để điều tra): dùng SQLite online backup (`sqlite3 /app/data/ads-quota.db ".backup '/app/data/backups/ads-quota-<ngày>.db'"` hoặc `VACUUM INTO`), **không** copy file `.db` bỏ `-wal`.
* Không bao giờ khôi phục sổ cái cũ trong cùng kỳ rồi chạy tiếp như 0. Nếu buộc phải thay, app sẽ hoãn tới 0h PT; hoặc quản trị nhập số đã dùng đã xác minh.

### Rollback
* Quay về bản mã cũ = **bỏ qua sổ cái** (bản cũ không có giới hạn chia sẻ). Nếu phải rollback: ưu tiên rollback tới 1 bản có sổ cái; nếu không có, **tạm dừng gọi Google Ads** (bỏ `GOOGLE_ADS_DEVELOPER_TOKEN` hoặc chế độ Script) cho tới kỳ reset. Giữ nguyên file `ads-quota.db` (bản mới sau đó đọc lại được).
* Dấu hiệu phải rollback / tạm dừng: sổ cái không dùng được / số đếm sai; lộ dữ liệu giữa khách; lệnh ghi bị gửi 2 lần; chuyển đổi chờ trễ quá SLA; mất dữ liệu đã lưu; vẫn bị 429 liên tục dù đã giới hạn.

### Lộ trình đề xuất (chỉ khi được duyệt)
CI offline → staging dữ liệu giả → canary 1–2 khách thật (đã duyệt) → mở rộng dần theo số liệu 24–72 giờ: tuổi dữ liệu, số lệnh / operation, số lần 429, hàng chờ chuyển đổi, không mất dữ liệu / không ghi đôi.

## 7. Còn mở (chưa làm trong PR này)

* Hàng chờ ưu tiên P0 > P3 / xoay vòng CID chỉ **trong 1 tiến trình**; giữa các tiến trình chỉ đảm bảo giới hạn (vé, giãn cách, hạn mức), không đảm bảo thứ tự.
* Gom lệnh đọc (singleflight) chỉ trong 1 tiến trình; **chưa có** bộ đệm TTL cho lệnh đọc (danh sách tài khoản MCC, hằng số vùng…).
* Đồng bộ: chưa có mốc thành công **từng phần** trong `syncDeep` / `syncMore` (bị hoãn thì lần sau làm lại cả cụm, giữ dữ liệu cũ); chưa có hàng chờ "lead upload" tách khỏi vòng đồng bộ giờ.
* Quét MCC: chưa chia lô 10 tài khoản / lượt có con trỏ; khi bị hoãn giữa chừng thì giữ số liệu cũ của tài khoản chưa quét, không đánh dấu đã quét xong.
* Nhiều route tự bắt lỗi và trả 400 (như trước) thay vì 429 / 503 — thông báo tiếng Việt vẫn nêu rõ lý do và giờ thử lại, nhưng chưa có `code` / `retryAt` dạng trường; chưa đổi từng route.
* Chưa có trang biểu đồ 7/30 ngày (số liệu có trong `history` của `/api/ads-quota`).
* Hạn mức Test account / production chưa tách riêng (dùng chung hạn mức bảo thủ).
