// 🔬 Chỉ số tối ưu chuyển đổi — đợt 5: mỗi mục là một mô-đun riêng.
//
// HỢP ĐỒNG MÔ-ĐUN (src/cro5/<tên>.js):
//   export const KEY        — tên trường trong kết quả cvr.report(R) (vd 'campaigns')
//   export const METRICS    — mảng định nghĩa chỉ số KPI thêm vào bảng 📐 (cùng dạng với M trong kpi.js:
//                             { id, g, label, fmt, lower, src, def?, what, formula, good, improve }), có thể rỗng
//   export const NEED       — { src: 'câu báo thiếu dữ liệu' } cho src mới dùng trong METRICS
//   export const NO_SIGNAL  — id chỉ số không báo bất thường theo tuần (nhiễu / cần thời gian chín)
//   export function run(ctx, env) → object dữ liệu của mục, có thể kèm opportunities: [{ kind, title, detail, extra, how, link, sure? }]
//        extra = số khách thêm được TRONG KỲ R (report tự quy về / tháng và bỏ cơ hội có extra ≤ 0,5)
//   export function values(ctx, R, { light }) → { id: giá trị | null } cho METRICS (light = true: chuỗi 8 tuần, bỏ phần tính nặng → null)
//   export function weekly(data, report) → 1 dòng (hoặc mảng dòng) cho bản tin Telegram thứ Hai, hoặc null
//   (tùy chọn) export function snapshot(ctx) → { id: giá trị } cho chỉ số state: 'snap' (số hiện tại, không theo khoảng ngày)
//   (tùy chọn) export function insights(data, R) → mục cho 🔎 Cơ hội: [{ key, kind, tab, priority, money?, title, detail, impact, actions: ['task','dismiss'] }]
//   Mọi hàm được bọc try/catch ở nơi gọi: lỗi chỉ làm mục đó trống, không làm hỏng báo cáo.
//
// ctx (dùng chung, tạo trong makeCvr): { db, config, LEAD_OK, DAY, div, pc, nf, money, norm, pathOf, zTest, intentOf, INTENTS, DEVICE,
//        STEPS, sureOf, sessions(R), count(rows), rates(c), adCost(R),
//        brand(), goal(), work() (giờ làm việc {start,end,days}), workSet() (Sếp đã tự đặt giờ chưa), widgetCfg() (nút liên hệ nổi),
//        callsCfg() (cài đặt tổng đài: mode, pool…), widgetPhone(), biz() ({ margin, repeat, fee, aov }), now() }
// env (mỗi lần report): { R, scale, pool, rows, costPerVisit, cost: { c, k }, cpl, avg, leadsAll, journey, speed, intents, blocks,
//        label, anySales, totals, rates, opportunities (các cơ hội đã có, chỉ đọc) }
//   pool/rows: mỗi lượt vào có id, visitor_id, landing_url, device, started_at, sc, dur, term, lm, ref, us, um, ret, ad, eng, act, lead, junk, won, rev
//
// GIAO DIỆN (public/cro5/<tên>.js): đẩy { key, slot, render(d, H, all) → HTML, bind(el, d, H, all) } vào window.CRO5.
//   Trang kpi.html vẽ vào <div id="slot-<slot>"> trong tab 🔬; H = { esc, pc, money, nf, api, toast, reload }; all = toàn bộ kết quả report.
import * as campaigns from './campaigns.js';
import * as matchtypes from './matchtypes.js';
import * as offhours from './offhours.js';
import * as points from './points.js';
import * as abandon from './abandon.js';
import * as maturity from './maturity.js';

export const MODS = [campaigns, matchtypes, offhours, points, abandon, maturity];
