// Kiểm tra TÍNH ĐÚNG của dữ liệu thật (không phải code): chạy mỗi 5 phút cùng giám sát, có lỗi → Telegram (1 lần / ngày / loại)
// + hiện trong Đo lường → Chất lượng dữ liệu + việc cần làm.
// Sinh ra sau 2 sự cố 12/2026 mà 600+ bài test không bắt được vì chỉ xảy ra với dữ liệu / hạ tầng thật:
//   • website gắn mã theo dõi 2 lần (2 tên miền) → 1 lần bấm = 2 chuyển đổi;
//   • edge Railway ghi IP của nó làm IP khách → hàng trăm khách "cùng 1 IP" → chặn nhầm, không đẩy chuyển đổi thật.
// Mỗi kiểm tra so dữ liệu với 1 bất biến phải luôn đúng, không phụ thuộc cách code tính.
import { DUP_MS, ORDER_MATCH } from './convdup.js';
import { vnDate } from './range.js';
import { isProxyIp } from './clientip.js';
import { edgeShare } from './edgerepair.js';

const H = 3600_000, DAY = 24 * H;
const pct = (x) => `${Math.round(x * 100)}%`;
const CK = '(gclid IS NOT NULL OR gbraid IS NOT NULL OR wbraid IS NOT NULL)';

export function integrityIssues(db, now = Date.now()) {
  const out = [];
  const add = (level, key, title, msg) => out.push({ level, key, title, msg, notify: true });

  // 1. IP khách phải là IP của khách: không phải máy chủ trung gian; 1 IP không thể có hàng chục thiết bị khác nhau trong 1 ngày
  // Đánh giá trên 20 lượt GẦN NHẤT (trong 24 giờ): sau khi sửa, lượt mới có IP thật thì hết cảnh báo ngay, không phải chờ
  // dữ liệu thời gian sự cố (đã dọn IP thành trống) trôi khỏi 24 giờ — site ít khách có thể mất cả ngày.
  const sh = edgeShare(db, { now, last: 20 });
  if (sh.total >= 10 && sh.share > 0.2) {
    add('critical', 'proxy_ip', 'Không lấy được IP thật của khách',
      `${sh.edge + sh.cleared}/${sh.total} lượt truy cập gần nhất mang IP máy chủ trung gian (hosting / Cloudflare)${sh.cleared ? `, gồm ${sh.cleared} lượt đã dọn IP thành trống` : ''}, không phải IP khách. Chống click ảo theo IP đang mù và dễ chặn nhầm. Kiểm tra biến TRUST_PROXY / TRUSTED_PROXIES và header CF-Connecting-IP / X-Real-IP mà hosting gửi tới.`);
  } else if (sh.total >= 10 && sh.missing > 0.2) {
    add('warning', 'unknown_ip', 'Nhiều lượt truy cập không có IP khách',
      `${pct(sh.missing)} lượt truy cập gần nhất không có IP thật của khách (${sh.unknown} chưa biết IP${sh.cleared ? `, ${sh.cleared} đã dọn IP máy chủ trung gian` : ''}). Chống click ảo theo IP không dùng được cho các lượt này.`);
  }
  const crowd = db.prepare(`SELECT ip, COUNT(DISTINCT COALESCE(user_agent,'') || '|' || COALESCE(screen,'') || '|' || COALESCE(language,'')) dev
      FROM sessions WHERE started_at >= ? GROUP BY ip ORDER BY dev DESC LIMIT 5`).all(now - DAY).filter((r) => r.ip && !isProxyIp(r.ip) && r.dev >= 30);
  if (crowd.length) {
    const top = crowd[0];
    add('warning', 'crowded_ip', `1 IP có ${top.dev} thiết bị khác nhau trong 24 giờ`,
      `IP ${String(top.ip).replace(/\.\d+$/, '.x')} gom ${top.dev} thiết bị khác nhau. Hoặc là wifi công cộng / 4G rất đông, hoặc ứng dụng đang thấy IP của một máy chủ trung gian mới (proxy, CDN) thay vì IP khách — nếu vậy thêm dải đó vào biến TRUSTED_PROXIES.`);
  }

  // 2. 1 lần bấm = 1 chuyển đổi; 1 click quảng cáo = 1 lượt vào
  const dupClick = db.prepare("SELECT COALESCE(SUM(n),0) n FROM ingest_stats WHERE kind IN ('reject','note') AND key IN ('dup_click','dup_tag','twin_session') AND date = ?").get(vnDate(now)).n;
  const twinConv = db.prepare(`SELECT COUNT(*) n FROM conversions a JOIN conversions b ON b.name = a.name AND b.id > a.id
      AND b.created_at BETWEEN a.created_at AND a.created_at + ${DUP_MS} AND (b.visitor_id = a.visitor_id OR b.session_id = a.session_id) AND ${ORDER_MATCH('a', 'b')}
    WHERE a.created_at >= ?`).get(now - DAY).n;
  if (dupClick >= 3 || twinConv >= 2) {
    add('warning', 'double_tag', 'Website đang chạy mã theo dõi 2 lần',
      `Hôm nay ${dupClick} lần bấm / lượt vào bị gửi 2 lần${twinConv ? `, ${twinConv} cặp chuyển đổi cách nhau dưới 2 giây` : ''}. Hệ thống đã tự gộp, nhưng hãy gỡ bớt 1 thẻ t.js (theme + GTM / plugin, hoặc 2 tên miền khác nhau) để số liệu sạch.`);
  }
  const y = vnDate(now - DAY), y0 = Date.parse(y + 'T00:00:00+07:00');
  const gClicks = db.prepare('SELECT COALESCE(SUM(clicks),0) c FROM ads_daily WHERE date = ?').get(y).c;
  if (gClicks >= 30) {
    const ids = db.prepare(`SELECT COUNT(DISTINCT COALESCE(gclid, gbraid, wbraid)) n FROM sessions WHERE started_at >= ? AND started_at < ? AND ${CK}`).get(y0, y0 + DAY).n;
    if (ids / gClicks > 1.5) add('warning', 'click_inflated', 'Web ghi nhận nhiều click quảng cáo hơn Google tính tiền',
      `Hôm qua ${ids} mã click khác nhau về web nhưng Google Ads chỉ tính ${gClicks} click (gấp ${(ids / gClicks).toFixed(1)} lần). Có thể đang gộp nhiều tài khoản Ads vào 1 website hoặc số click Google chưa đồng bộ đủ.`);
  }

  // 3. Chuyển đổi của khách thật phải tới được Google Ads
  const c3 = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(suspicious = 1),0) s FROM conversions WHERE created_at >= ? AND ${CK}`).get(now - 3 * DAY);
  const c30 = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(suspicious = 1),0) s FROM conversions WHERE created_at >= ? AND created_at < ? AND ${CK}`).get(now - 33 * DAY, now - 3 * DAY);
  const r3 = c3.n ? c3.s / c3.n : 0, r30 = c30.n ? c30.s / c30.n : 0;
  if (c3.n >= 10 && r3 > 0.4 && r3 > 2 * r30) {
    add('critical', 'susp_spike', `${pct(r3)} chuyển đổi từ quảng cáo bị coi là click ảo`,
      `3 ngày qua ${c3.s}/${c3.n} chuyển đổi có mã click bị đánh dấu đáng ngờ và KHÔNG đẩy về Google Ads (30 ngày trước: ${pct(r30)}). Tăng đột ngột thường là chặn nhầm (IP dùng chung, máy chủ trung gian, quy tắc mới), không phải click ảo thật. Xem Danh sách chuyển đổi → lọc "Đáng ngờ".`);
  }
  // Google Ads đếm chuyển đổi tụt mạnh trong khi click không tụt → thẻ chuyển đổi bị chặn / mục tiêu bị đổi / đẩy chuyển đổi hỏng
  const day = (k) => vnDate(now - k * DAY);
  const sumAds = (a, b) => db.prepare('SELECT COALESCE(SUM(clicks),0) c, COALESCE(SUM(conversions),0) v, COUNT(DISTINCT date) d FROM ads_daily WHERE date BETWEEN ? AND ?').get(day(b), day(a));
  const last = sumAds(1, 3), base = sumAds(4, 17);
  if (last.d === 3 && base.d >= 10) {
    const cvLast = last.v / 3, cvBase = base.v / base.d, ckLast = last.c / 3, ckBase = base.c / base.d;
    if (cvBase >= 3 && cvLast < cvBase * 0.4 && ckLast >= ckBase * 0.7) {
      add('critical', 'ads_conv_drop', 'Google Ads đếm chuyển đổi giảm mạnh dù click không giảm',
        `3 ngày qua Google Ads ghi ${cvLast.toFixed(1)} chuyển đổi/ngày, 2 tuần trước ${cvBase.toFixed(1)}/ngày, trong khi click vẫn ${Math.round(ckLast)}/ngày (trước ${Math.round(ckBase)}). Smart Bidding sẽ hạ giá thầu. Kiểm tra: chuyển đổi bị chặn nhầm không đẩy, thẻ Google bị t.js chặn trên thiết bị "click ảo", hoặc ai đó đổi mục tiêu chuyển đổi.`);
    }
  }
  return out;
}
