# G7 — Postgres và chạy nhiều máy: thiết kế và việc còn lại

Cập nhật: 19/12/2026. Mục tiêu là bán Ads Guard dạng cloud cho nhiều agency (G6) mà không đổi bản tự cài (1 máy, SQLite).

## Hiện trạng

- CSDL: `node:sqlite`, gọi **đồng bộ** `db.prepare(sql).run/get/all` ở khoảng 1.700 chỗ. Mỗi dự án (workspace) có 1 file SQLite riêng.
- Việc nền: `setInterval` trong `src/workspace.js` (khoảng 30 việc mỗi dự án). Hạn mức Google Ads có sổ cái riêng (`adsquota`).
- Chạy được 1 máy. Muốn thêm máy thì phải giải 3 việc: CSDL dùng chung, mỗi việc nền chỉ 1 máy chạy, hạn mức Google Ads tính chung.

## Đã làm trong bản này (bước 1)

| Phần | File | Trạng thái |
|---|---|---|
| Bộ dịch SQL SQLite → Postgres: tham số `?` → `$n`, `INSERT OR IGNORE`, `INSERT OR REPLACE` (khi biết khoá), `IFNULL`, `GROUP_CONCAT`, `LIKE` → `ILIKE`, kiểu cột | `src/dbdialect.js` | Có test |
| Báo cáo kiểm kê: số câu tự dịch / phải sửa tay theo từng file | `scripts/db-compat-report.js` | Chạy được |
| Lease việc nền: mỗi việc chỉ 1 máy làm trong 1 chu kỳ, máy chết thì máy khác nhận | `src/joblock.js` và `every()` trong `workspace.js` | Bật bằng `MULTI_NODE=1`; mặc định tắt |

Kết quả kiểm kê lần đầu (`node scripts/db-compat-report.js`):

- 1.974 câu SQL. 1.925 câu dịch tự động được về **cú pháp**, 33 câu phải sửa tay, 16 câu PRAGMA được bỏ qua.
- Các câu phải sửa tay gồm: 23 câu `INSERT OR REPLACE` chưa khai báo khoá, 8 câu dùng hàm ngày giờ SQLite, 2 câu dùng `COLLATE NOCASE`.

"Dịch được về cú pháp" **không** có nghĩa là chạy đúng trên Postgres. Còn 3 khác biệt về ngữ nghĩa:

- Kết quả ghi:
  - Có 33 chỗ dùng `lastInsertRowid`. Trên Postgres phải đổi sang `RETURNING id`.
  - Có 48 chỗ dùng `.changes`. Trên Postgres phải đổi sang `rowCount`.
- Kiểu số: Postgres trả `BIGINT` về dạng chuỗi trong driver `pg`, nên phải cài parser cho kiểu số.
- Đồng bộ / bất đồng bộ: driver Postgres là bất đồng bộ. Đây là việc lớn nhất (xem bước 2).

## Lộ trình còn lại

| Bước | Việc | Ước lượng | Điều kiện xong |
|---|---|---|---|
| 2 | Lớp truy cập bất đồng bộ `await db.get/all/run/tx`. Chuyển dần từng module, mỗi lần 1 nhóm file. SQLite vẫn chạy qua lớp này. | 4–6 tuần (1.700 chỗ gọi) | Toàn bộ test xanh trên SQLite sau khi chuyển |
| 3 | Driver Postgres. Mỗi agency 1 schema, mỗi dự án 1 schema con hoặc có cột `ws_id`. Chạy bộ dịch lúc nạp câu SQL. Khai báo khoá cho 23 bảng dùng `OR REPLACE`. | 2 tuần | Test chạy trên cả 2 CSDL (CI có biến `DB_URL`) |
| 4 | Sổ cái hạn mức Google Ads trên Postgres, dùng `SELECT … FOR UPDATE`. Lease việc nền bật mặc định khi có `DB_URL`. | 1 tuần | 2 máy chạy cùng lúc, không vượt hạn mức, không chạy trùng việc |
| 5 | Thử tải 1.000 dự án: đo thời gian tick, kết nối CSDL, bộ nhớ. | 1 tuần | Báo cáo tải |

## Nguyên tắc

- Bản tự cài giữ SQLite. Postgres chỉ dùng cho bản cloud.
- Không đổi hành vi khi chưa bật: `MULTI_NODE` mặc định tắt, nên bộ dịch không ảnh hưởng gì khi chạy SQLite.
- Mỗi bước có test chạy trên cả 2 CSDL trước khi sang bước sau.
