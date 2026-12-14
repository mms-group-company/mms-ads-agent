// Chất lượng dữ liệu đo lường (P1): mất mã click, đẩy chuyển đổi về Google Ads, độ trễ đồng bộ, chuyển đổi trùng,
// chênh lệch Google Ads ↔ GA4 ↔ website, sự kiện bị từ chối (và vì sao), phiên bản cấu trúc sự kiện t.js.
import { vnDate } from './range.js';
import { edgeShare } from './edgerepair.js';

const DAY = 86400_000, H = 3600_000;
export const SCHEMA_V = 2; // phiên bản cấu trúc sự kiện t.js hiện tại (t.js gửi `v`)

export const REJECT = {
  origin: 'Gửi từ tên miền không được phép', rate_limit: 'Quá nhiều sự kiện từ 1 IP / khách hàng', bad_event: 'Dữ liệu hỏng / sai định dạng',
  ingest_key: 'Sai khóa nhận sự kiện (t.js bị chép sang máy chủ khác / khóa cũ)', no_sid: 'Thiếu mã phiên', duplicate: 'Chuyển đổi gửi trùng (cùng mã sự kiện)',
  dup_click: '1 lần bấm bị gửi 2 lần (cách nhau dưới 2 giây)',
};
export const NOTE = { gclid_unknown: 'Mã click lạ bị bỏ (không khớp lượt vào từ quảng cáo nào)', susp_score: 'Chuyển đổi đáng ngờ: phiên điểm click ảo cao', susp_ip: 'Chuyển đổi đáng ngờ: IP đang bị gắn cờ',
  dup_tag: 'Trang gắn mã theo dõi nhiều lần (đã tự bỏ bản thừa)', twin_session: 'Phiên sinh đôi do mã theo dõi chạy 2 bản (đã gộp)' };

// Đếm theo ngày (giờ VN). Lỗi ghi thống kê không bao giờ làm hỏng việc nhận sự kiện.
export function bump(db, kind, key, now = Date.now(), n = 1) {
  try { db.prepare('INSERT INTO ingest_stats (date, kind, key, n) VALUES (?,?,?,?) ON CONFLICT(date, kind, key) DO UPDATE SET n = n + excluded.n').run(vnDate(now), kind, String(key).slice(0, 40), n); }
  catch { /* bỏ qua */ }
}

export function dataQuality(db, { days = 30, now = Date.now(), uploadOn = null } = {}) {
  const since = now - days * DAY, from = vnDate(since), to = vnDate(now);
  const pct = (a, b) => (b ? a / b : null);
  const items = [];
  const add = (key, label, status, value, detail) => items.push({ key, label, status, value, detail });

  // 1. Mã click: click quảng cáo (Google Ads) → lượt vào web có gclid / gbraid / wbraid
  const adsClicks = db.prepare('SELECT COALESCE(SUM(clicks),0) c FROM ads_daily WHERE date BETWEEN ? AND ?').get(from, to).c;
  const s = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(gclid IS NOT NULL OR gbraid IS NOT NULL OR wbraid IS NOT NULL),0) ad,
      COALESCE(SUM(gclid IS NULL AND gbraid IS NULL AND wbraid IS NULL AND LOWER(COALESCE(utm_source,'')) LIKE '%google%' AND LOWER(COALESCE(utm_medium,'')) IN ('cpc','ppc','paid','paidsearch')),0) lost
    FROM sessions WHERE started_at >= ?`).get(since);
  const land = pct(s.ad, adsClicks);
  add('gclid_land', 'Click Google Ads về tới web có mã click', !adsClicks ? 'off' : land >= 0.6 ? 'ok' : land >= 0.35 ? 'warn' : 'bad', land,
    !adsClicks ? 'Chưa có click quảng cáo trong khoảng này' : `${s.ad.toLocaleString('vi')} lượt có mã / ${adsClicks.toLocaleString('vi')} click Google Ads. Dưới 60%: trang chậm (khách thoát trước khi mã chạy), trang chuyển hướng làm mất mã, hoặc tự gắn thẻ đang tắt.`);
  add('gclid_lost', 'Lượt từ quảng cáo Google nhưng mất mã click', s.lost ? (s.lost > s.ad * 0.1 ? 'bad' : 'warn') : 'ok', s.lost,
    s.lost ? `${s.lost} lượt có utm google/cpc mà không có gclid — kiểm tra chuyển hướng (http→https, www, trang trung gian) giữ nguyên tham số URL` : 'Không phát hiện');

  // 2. Đẩy chuyển đổi về Google Ads
  const u = db.prepare(`SELECT COUNT(*) n,
      COALESCE(SUM((gclid IS NOT NULL OR gbraid IS NOT NULL OR wbraid IS NOT NULL) AND suspicious = 0),0) eligible,
      COALESCE(SUM(uploaded_to_ads = 1),0) sent, COALESCE(SUM(uploaded_to_ads = -1),0) err, COALESCE(SUM(uploaded_to_ads = 2),0) dup,
      COALESCE(SUM(uploaded_to_ads = 0 AND suspicious = 0 AND (gclid IS NOT NULL OR gbraid IS NOT NULL OR wbraid IS NOT NULL) AND created_at < ?),0) stuck,
      COALESCE(SUM(suspicious = 1),0) susp
    FROM conversions WHERE created_at >= ?`).get(now - DAY, since);
  const upRate = pct(u.sent, u.sent + u.err + u.stuck);
  add('upload', 'Chuyển đổi đẩy về Google Ads thành công', uploadOn === false ? 'off' : u.sent + u.err + u.stuck === 0 ? 'off' : upRate >= 0.95 ? 'ok' : upRate >= 0.8 ? 'warn' : 'bad', upRate,
    uploadOn === false ? 'Chưa bật đẩy chuyển đổi' : `${u.sent} đã đẩy · ${u.err} lỗi · ${u.stuck} chờ quá 24 giờ (trong ${u.eligible} chuyển đổi có mã click, không đáng ngờ)`);
  const lastErr = u.err ? db.prepare('SELECT upload_error e FROM conversions WHERE uploaded_to_ads = -1 AND created_at >= ? ORDER BY id DESC LIMIT 1').get(since)?.e : null;
  if (lastErr) items[items.length - 1].detail += `. Lỗi gần nhất: ${String(lastErr).slice(0, 160)}`;

  // 3. Độ trễ đồng bộ
  const lastOk = db.prepare("SELECT MAX(at) t FROM sync_log WHERE ok = 1 AND source LIKE '%ads%'").get().t || db.prepare('SELECT MAX(at) t FROM sync_log WHERE ok = 1').get().t;
  const latestDay = db.prepare('SELECT MAX(date) d FROM ads_daily').get().d;
  const lagH = lastOk ? (now - lastOk) / H : null;
  const dayLag = latestDay ? Math.round((Date.parse(to) - Date.parse(latestDay)) / DAY) : null;
  add('sync', 'Độ trễ đồng bộ Google Ads', lastOk == null && !latestDay ? 'off' : (lagH ?? 99) <= 3 && (dayLag ?? 9) <= 1 ? 'ok' : (lagH ?? 99) <= 26 ? 'warn' : 'bad', lagH,
    `${lastOk ? `Đồng bộ thành công lần cuối ${Math.round(lagH * 10) / 10} giờ trước` : 'Chưa ghi nhận lần đồng bộ thành công'}${latestDay ? ` · số liệu mới nhất ngày ${latestDay.split('-').reverse().join('/')}` : ''}`);

  // 4. Chuyển đổi trùng
  const rej = db.prepare("SELECT key, SUM(n) n FROM ingest_stats WHERE kind = 'reject' AND date BETWEEN ? AND ? GROUP BY key").all(from, to);
  const rejMap = Object.fromEntries(rej.map((r) => [r.key, r.n]));
  const rejDup = (rejMap.duplicate || 0) + (rejMap.dup_click || 0);
  const dupTotal = rejDup + u.dup;
  const dupRate = pct(dupTotal, u.n + rejDup);
  const tagNotes = db.prepare("SELECT COALESCE(SUM(n),0) n FROM ingest_stats WHERE kind = 'note' AND key IN ('dup_tag','twin_session') AND date BETWEEN ? AND ?").get(from, to).n;
  add('dup', 'Chuyển đổi trùng đã chặn', dupTotal || tagNotes ? (dupRate > 0.2 || tagNotes ? 'warn' : 'ok') : 'ok', dupTotal,
    dupTotal || tagNotes ? `${rejMap.duplicate || 0} gửi trùng mã sự kiện · ${rejMap.dup_click || 0} lần bấm bị gửi 2 lần (không ghi) · ${u.dup} trùng trong cùng phiên (ghi nhưng không đẩy)${tagNotes ? ` — website đang gắn mã theo dõi Ads Guard 2 lần (${tagNotes} lượt thấy): gỡ bớt 1 thẻ (thường là thẻ trong theme + thẻ GTM/plugin, hoặc 2 tên miền khác nhau của Ads Guard)` : dupRate > 0.2 ? ' — tỉ lệ trùng cao: website có thể đang bắn chuyển đổi nhiều lần' : ''}` : 'Không có');

  // 5. Chênh lệch Google Ads ↔ GA4 ↔ website (chuyển đổi có mã click, không đáng ngờ)
  const adsConv = db.prepare('SELECT COALESCE(SUM(conversions),0) c FROM ads_daily WHERE date BETWEEN ? AND ?').get(from, to).c;
  const ga4 = db.prepare("SELECT COALESCE(SUM(conversions),0) c, COUNT(*) r FROM ga4_daily WHERE date BETWEEN ? AND ? AND LOWER(channel) LIKE '%paid%'").get(from, to);
  const web = u.eligible;
  const ratio = adsConv && web ? adsConv / web : null;
  add('gap', 'Chênh lệch chuyển đổi: Google Ads so với website', ratio == null ? 'off' : ratio >= 0.7 && ratio <= 1.3 ? 'ok' : ratio >= 0.5 && ratio <= 1.6 ? 'warn' : 'bad', ratio,
    `Google Ads ${Math.round(adsConv * 10) / 10} · website ${web}${ga4.r ? ` · GA4 (kênh trả phí) ${Math.round(ga4.c * 10) / 10}` : ''}. ${ratio == null ? 'Chưa đủ số liệu để so.' : ratio > 1.3 ? 'Google Ads đếm nhiều hơn website → có thể đang đếm trùng (thẻ Google + Ads Guard cùng đẩy, đếm "Mọi lần") hoặc tính cả chuyển đổi xem trang.' : ratio < 0.7 ? 'Google Ads đếm ít hơn website → đẩy chuyển đổi lỗi / chậm, hoặc chuyển đổi chính trong Ads chưa đúng.' : 'Khớp tốt.'}`);

  // 6. Sự kiện bị từ chối + ghi chú (vì sao)
  const notes = db.prepare("SELECT key, SUM(n) n FROM ingest_stats WHERE kind = 'note' AND date BETWEEN ? AND ? GROUP BY key").all(from, to);
  const rejected = rej.map((r) => ({ key: r.key, label: REJECT[r.key] || r.key, n: r.n })).sort((a, b) => b.n - a.n);
  const flagged = notes.map((r) => ({ key: r.key, label: NOTE[r.key] || r.key, n: r.n })).sort((a, b) => b.n - a.n);
  const badKey = (rejMap.ingest_key || 0) + (rejMap.origin || 0);
  add('rejects', 'Sự kiện bị từ chối', badKey > 50 ? 'warn' : 'ok', rejected.reduce((a, r) => a + r.n, 0),
    rejected.length ? rejected.slice(0, 4).map((r) => `${r.label}: ${r.n}`).join(' · ') : 'Không có');

  // 7. Phiên bản cấu trúc sự kiện t.js
  const sv = db.prepare('SELECT COALESCE(schema_v, 1) v, COUNT(*) n FROM sessions WHERE started_at >= ? GROUP BY 1 ORDER BY 1').all(since);
  const old = sv.filter((x) => x.v < SCHEMA_V).reduce((a, x) => a + x.n, 0), all = sv.reduce((a, x) => a + x.n, 0);
  add('schema', 'Phiên bản mã theo dõi (t.js)', !all ? 'off' : old / all > 0.2 ? 'warn' : 'ok', pct(all - old, all),
    !all ? 'Chưa có lượt truy cập' : old ? `${old} / ${all} lượt từ t.js bản cũ (website / CDN đang lưu bản cũ — xóa cache hoặc gắn lại mã). Bản cũ vẫn được nhận bình thường.` : `Tất cả lượt dùng bản mới (v${SCHEMA_V})`);

  // 8. IP khách thật (không phải IP máy chủ trung gian của hosting / Cloudflare)
  // Trạng thái theo 20 lượt gần nhất (đang lấy được IP thật chưa); 24 giờ chỉ để ghi chú lượt cũ của sự cố đã xử lý
  const es = edgeShare(db, { now, last: 20 }), day = edgeShare(db, { now });
  const histNote = day.cleared + day.edge > es.cleared + es.edge ? ` (24 giờ qua còn ${day.cleared + day.edge - es.cleared - es.edge} lượt cũ mang IP máy chủ trung gian, đã dọn — không ảnh hưởng lượt mới)` : '';
  // Phân biệt: IP khách hợp lệ / IP máy chủ trung gian (đang mang hoặc đã dọn thành trống) / chưa biết IP. Chỉ "ok" khi gần như
  // mọi lượt có IP khách hợp lệ — lượt bị dọn IP trung gian thành trống vẫn là thiếu dữ liệu, không phải "đã thấy IP thật".
  const ipParts = [es.edge && `${es.edge} mang IP máy chủ trung gian`, es.cleared && `${es.cleared} đã dọn IP máy chủ trung gian (để trống)`, es.unknown && `${es.unknown} chưa biết IP`].filter(Boolean);
  add('real_ip', 'Thấy đúng IP thật của khách', !es.total ? 'off' : es.missing > 0.2 ? 'bad' : es.missing > 0.02 ? 'warn' : 'ok', es.total ? es.realShare : null,
    !es.total ? 'Chưa có lượt truy cập 24 giờ qua'
      : ipParts.length ? `${es.real}/${es.total} lượt gần nhất có IP thật của khách; ${ipParts.join(', ')} — chống click ảo theo IP không dùng được cho các lượt này${histNote}`
      : `${es.total} lượt gần nhất đều có IP thật của khách${histNote}`);

  const order = { bad: 0, warn: 1, ok: 2, off: 3 };
  const level = items.some((i) => i.status === 'bad') ? 'bad' : items.some((i) => i.status === 'warn') ? 'warn' : 'ok';
  return { days, level, items: items.sort((a, b) => order[a.status] - order[b.status]), rejected, flagged, schema: sv, suspicious: u.susp };
}
