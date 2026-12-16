// Dữ liệu sâu Google Ads: giờ & thứ do Google báo, tuổi & giới tính, vị trí thật trong / ngoài vùng nhắm,
// cuộc gọi Google ghi nhận (call_view), mục tiêu chuyển đổi dùng để đặt giá thầu, giả lập ngân sách / CPA mục tiêu.
// Lưu: ads_seg_daily (dim = hour | age | gender | loc_in | loc_out), ads_calls, settings _adsGoals / _adsSims.
import { derive } from './analytics.js';

const VN = 7 * 3600_000;
const ok = (r) => r && r.campaign_id && /^\d{4}-\d{2}-\d{2}$/.test(r.date) && r.dim && r.key != null;
const safe = (fn, d) => { try { return fn(); } catch { return d; } };
const setJ = (db, k, v) => db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').run(k, JSON.stringify(v), Date.now());
const getJ = (db, k) => safe(() => JSON.parse(db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value || 'null'), null);

// Thay toàn bộ dữ liệu của các (dim, ngày) vừa nhận — Google tính lại số vài ngày gần nhất
export function saveSegments(db, rows, dims) {
  const list = rows.filter(ok);
  const st = db.prepare(`INSERT INTO ads_seg_daily VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT (date, campaign_id, dim, key) DO UPDATE SET
    impressions = impressions + excluded.impressions, clicks = clicks + excluded.clicks, cost = cost + excluded.cost, conversions = conversions + excluded.conversions, conv_value = conv_value + excluded.conv_value`);
  const del = db.prepare('DELETE FROM ads_seg_daily WHERE dim = ? AND date BETWEEN ? AND ?');
  db.exec('BEGIN');
  try {
    for (const [dim, from, to] of dims) del.run(dim, from, to);
    for (const r of list) st.run(r.date, String(r.campaign_id), String(r.campaign_name || '').slice(0, 300), r.dim, String(r.key).slice(0, 200),
      Number(r.impressions) || 0, Number(r.clicks) || 0, Number(r.cost) || 0, Number(r.conversions) || 0, Number(r.conv_value) || 0);
    db.prepare('DELETE FROM ads_seg_daily WHERE date < ?').run(new Date(Date.now() + VN - 430 * 86400_000).toISOString().slice(0, 10));
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return list.length;
}
export function saveCalls(db, rows) {
  const st = db.prepare('INSERT OR REPLACE INTO ads_calls VALUES (?,?,?,?,?,?,?,?,?,?,?)');
  let n = 0;
  db.exec('BEGIN');
  try {
    for (const r of rows) {
      if (!r?.id) continue;
      st.run(String(r.id), r.started || '', r.ended || '', Number(r.duration) || 0, r.status || '', r.type || '', r.area || '', r.country || '', r.display || '', String(r.campaign_id || ''), String(r.campaign_name || '').slice(0, 300));
      n++;
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return n;
}
export const saveGoals = (db, g) => setJ(db, '_adsGoals', { ...g, at: Date.now() });
export const saveSims = (db, list) => setJ(db, '_adsSims', { list, at: Date.now() });

// Chạy tối đa 1 lần / 6 giờ (báo cáo nặng, số ít thay đổi trong ngày)
export function deepDue(db, now = Date.now(), every = 6 * 3600_000) {
  const last = Number(safe(() => db.prepare("SELECT value FROM settings WHERE key = '_deepAdsAt'").get()?.value, 0)) || 0;
  return now - last >= every;
}
export function markDeep(db, now = Date.now()) {
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('_deepAdsAt', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(String(now), now);
}

// Đồng bộ (gọi từ sync.js). g = google.js. Mỗi phần lỗi riêng không chặn phần khác.
export async function syncDeep(db, g, from, to) {
  const out = [], err = [];
  let hard = null; // lỗi hạn mức / mạng / đăng nhập: không đánh dấu đã đồng bộ, lần sau làm lại
  const run = async (label, fn) => { try { out.push(`${label}: ${await fn()}`); } catch (e) { if (g.isHardAdsError?.(e)) hard = hard || e; err.push(`${label}: ${e.message}`); } };
  await run('giờ', async () => saveSegments(db, await g.fetchAdsHourly(from, to), [['hour', from, to]]));
  await run('tuổi & giới tính', async () => saveSegments(db, await g.fetchAdsDemographics(from, to), [['age', from, to], ['gender', from, to]]));
  await run('vị trí thật', async () => saveSegments(db, await g.fetchAdsUserLocations(from, to), [['loc_in', from, to], ['loc_out', from, to]]));
  await run('cuộc gọi', async () => saveCalls(db, await g.fetchAdsCalls(from)));
  await run('mục tiêu chuyển đổi', async () => { const x = await g.fetchConversionGoals(); saveGoals(db, x); return x.account.length; });
  await run('giả lập', async () => { const x = await g.fetchCampaignSimulations(); saveSims(db, x); return x.length; });
  if (hard) throw hard;
  markDeep(db);
  if (err.length && !out.length) throw new Error(err.join(' · '));
  return out.join(' · ') + (err.length ? ' · LỖI ' + err.join(' · ') : '');
}

// ---------- Báo cáo ----------
const WDS = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
const sumRows = (rows) => rows.reduce((t, r) => { t.impressions += r.impressions || 0; t.clicks += r.clicks || 0; t.cost += r.cost || 0; t.conv += r.conversions || 0; t.value += r.conv_value || 0; return t; },
  { impressions: 0, clicks: 0, cost: 0, conv: 0, value: 0 });
function seg(db, dim, R, campaignId) {
  return safe(() => db.prepare(`SELECT date, campaign_id, campaign_name, key, impressions, clicks, cost, conversions, conv_value FROM ads_seg_daily
    WHERE dim = ? AND date BETWEEN ? AND ?${campaignId ? ' AND campaign_id = ?' : ''}`).all(dim, R.from, R.to, ...(campaignId ? [String(campaignId)] : [])), []);
}
function group(rows, keyOf) {
  const m = new Map();
  for (const r of rows) { const k = keyOf(r); const a = m.get(k) || []; a.push(r); m.set(k, a); }
  return [...m].map(([key, rs]) => derive({ key, ...sumRows(rs) }));
}

export function makeDeepAds(db) {
  const has = (dim) => !!safe(() => db.prepare('SELECT 1 FROM ads_seg_daily WHERE dim = ? LIMIT 1').get(dim), null);
  function hours(R, { campaignId } = {}) {
    const rows = seg(db, 'hour', R, campaignId);
    if (!rows.length) return null;
    const byHour = group(rows, (r) => Number(r.key)).sort((a, b) => a.key - b.key);
    const full = Array.from({ length: 24 }, (_, h) => byHour.find((x) => x.key === h) || derive({ key: h, impressions: 0, clicks: 0, cost: 0, conv: 0, value: 0 }));
    const dowOf = (d) => new Date(d + 'T00:00:00Z').getUTCDay();
    const byDow = group(rows, (r) => dowOf(r.date));
    const weekdays = [1, 2, 3, 4, 5, 6, 0].map((d) => ({ ...(byDow.find((x) => x.key === d) || derive({ key: d, impressions: 0, clicks: 0, cost: 0, conv: 0, value: 0 })), label: WDS[d] }));
    // Lưới thứ × giờ: chi phí và chuyển đổi do Google báo
    const grid = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => ({ cost: 0, conv: 0 })));
    for (const r of rows) { const c = grid[dowOf(r.date)][Number(r.key)]; if (c) { c.cost += r.cost || 0; c.conv += r.conversions || 0; } }
    const T = sumRows(rows), avgCpa = T.conv ? T.cost / T.conv : null;
    const notes = [];
    const dead = full.filter((h) => h.cost > T.cost * 0.03 && !h.conv);
    if (dead.length) notes.push({ level: 'warn', text: `${dead.length} khung giờ tiêu ${Math.round(dead.reduce((a, h) => a + h.cost, 0)).toLocaleString('vi-VN')} ₫ mà Google không ghi nhận chuyển đổi nào: ${dead.map((h) => h.key + 'h').join(', ')}. Cân nhắc giảm giá thầu −30% hoặc tắt các giờ này trong Lịch quảng cáo.` });
    if (avgCpa) {
      const good = full.filter((h) => h.conv >= 3 && h.cpa && h.cpa < avgCpa * 0.7);
      if (good.length) notes.push({ level: 'ok', text: `Giờ có CPA tốt hơn trung bình ≥ 30%: ${good.map((h) => h.key + 'h').join(', ')} — có thể tăng giá thầu +10–20%.` });
      // Thứ trong tuần: CPA cao hơn trung bình ≥ 30% và chiếm ≥ 5% chi phí
      const badDays = weekdays.filter((d) => d.cost >= T.cost * 0.05 && (d.conv ? d.cpa >= avgCpa * 1.3 : d.cost >= avgCpa));
      if (badDays.length) notes.push({ level: 'warn', text: `Ngày có CPA cao hơn trung bình (${Math.round(avgCpa).toLocaleString('vi-VN')} ₫) ≥ 30%: ${badDays.map((d) => `${d.label} (${d.conv ? Math.round(d.cpa).toLocaleString('vi-VN') + ' ₫' : 'chưa có chuyển đổi'})`).join(', ')}. Cân nhắc giảm giá thầu −15–25% các ngày này trong Lịch quảng cáo.` });
      const goodDays = weekdays.filter((d) => d.conv >= 5 && d.cpa <= avgCpa * 0.75);
      if (goodDays.length) notes.push({ level: 'ok', text: `Ngày có CPA tốt hơn trung bình ≥ 25%: ${goodDays.map((d) => `${d.label} (${Math.round(d.cpa).toLocaleString('vi-VN')} ₫)`).join(', ')} — ưu tiên ngân sách các ngày này.` });
    }
    return { hours: full, weekdays, grid, totals: derive(T), notes };
  }
  function demographics(R) {
    const pack = (dim) => {
      const g = group(seg(db, dim, R), (r) => r.key).sort((a, b) => b.cost - a.cost), T = sumRows(seg(db, dim, R)), avg = T.conv ? T.cost / T.conv : null;
      return g.map((x) => ({ ...x, share: T.cost ? x.cost / T.cost : null, flag: !avg || x.cost < T.cost * 0.05 ? '' : !x.conv ? 'bad' : x.cpa > avg * 1.5 ? 'bad' : x.cpa < avg * 0.7 ? 'good' : '' }));
    };
    const age = pack('age'), gender = pack('gender');
    if (!age.length && !gender.length) return null;
    const notes = [...age, ...gender].filter((x) => x.flag === 'bad' && x.key !== 'Chưa xác định').map((x) => ({ level: 'warn',
      text: `${/^\d|65/.test(x.key) ? 'Độ tuổi' : 'Giới tính'} ${x.key}: tiêu ${Math.round(x.cost).toLocaleString('vi-VN')} ₫ (${Math.round((x.share || 0) * 100)}%) ${x.conv ? `CPA ${Math.round(x.cpa).toLocaleString('vi-VN')} ₫ — cao hơn trung bình ≥ 50%` : 'mà chưa có chuyển đổi'}. Cân nhắc điều chỉnh giá thầu −20–50% cho nhóm này.` }));
    return { age, gender, notes };
  }
  function locations(R) {
    const inn = group(seg(db, 'loc_in', R), (r) => r.key).sort((a, b) => b.cost - a.cost);
    const out = group(seg(db, 'loc_out', R), (r) => r.key).sort((a, b) => b.cost - a.cost);
    if (!inn.length && !out.length) return null;
    const ti = inn.reduce((a, x) => a + x.cost, 0), to = out.reduce((a, x) => a + x.cost, 0), share = ti + to ? to / (ti + to) : 0;
    const notes = share >= 0.05 ? [{ level: share >= 0.15 ? 'bad' : 'warn', text: `${Math.round(share * 100)}% chi phí (${Math.round(to).toLocaleString('vi-VN')} ₫) đến từ người ở NGOÀI vùng nhắm — do tuỳ chọn "Hiện diện hoặc quan tâm". Nếu chỉ bán trong vùng: đổi sang "Hiện diện: người ở trong hoặc thường xuyên ở vùng nhắm" trong cài đặt chiến dịch.` }] : [];
    return { inside: inn.slice(0, 100), outside: out.slice(0, 100), outsideCost: to, outsideShare: share, notes };
  }
  function calls(R) {
    const rows = safe(() => db.prepare(`SELECT * FROM ads_calls WHERE substr(started, 1, 10) BETWEEN ? AND ? ORDER BY started DESC`).all(R.from, R.to), []);
    if (!rows.length) return has('hour') ? { total: 0, rows: [], byCampaign: [], byHour: [], notes: [{ level: 'info', text: 'Chưa có cuộc gọi nào Google ghi nhận trong khoảng này. Cần tiện ích gọi / quảng cáo gọi và bật "Báo cáo cuộc gọi" (Call reporting) trong cài đặt tài khoản Google Ads.' }] } : null;
    const received = rows.filter((r) => r.status === 'RECEIVED'), missed = rows.filter((r) => r.status === 'MISSED');
    const long = received.filter((r) => r.duration >= 60);
    const hr = (s) => Number(String(s).slice(11, 13));
    const byHour = Array.from({ length: 24 }, (_, h) => ({ hour: h, total: 0, missed: 0 }));
    for (const r of rows) { const h = byHour[hr(r.started)]; if (h) { h.total++; if (r.status === 'MISSED') h.missed++; } }
    const bc = new Map();
    for (const r of rows) { const c = bc.get(r.campaign_name) || { campaign: r.campaign_name || '(không rõ)', total: 0, received: 0, missed: 0, long: 0, dur: 0 }; c.total++; if (r.status === 'RECEIVED') { c.received++; c.dur += r.duration; if (r.duration >= 60) c.long++; } if (r.status === 'MISSED') c.missed++; bc.set(r.campaign_name, c); }
    const notes = [];
    if (missed.length) {
      const mh = byHour.filter((h) => h.missed).sort((a, b) => b.missed - a.missed).slice(0, 3);
      notes.push({ level: missed.length / rows.length >= 0.2 ? 'bad' : 'warn', text: `${missed.length}/${rows.length} cuộc gọi bị NHỠ (${Math.round(missed.length / rows.length * 100)}%), nhiều nhất lúc ${mh.map((h) => h.hour + 'h').join(', ')}. Xếp người trực máy giờ này hoặc chỉ hiện tiện ích gọi trong giờ có người nghe.` });
    }
    return { total: rows.length, received: received.length, missed: missed.length, long: long.length, avgSec: received.length ? Math.round(received.reduce((a, r) => a + r.duration, 0) / received.length) : null,
      byCampaign: [...bc.values()].map((c) => ({ ...c, avgSec: c.received ? Math.round(c.dur / c.received) : null })).sort((a, b) => b.total - a.total),
      byHour, rows: rows.slice(0, 300).map((r) => ({ started: r.started, duration: r.duration, status: r.status, type: r.type, area: r.area, display: r.display, campaign: r.campaign_name })), notes };
  }
  const CAT = { SUBMIT_LEAD_FORM: 'Gửi form', PHONE_CALL_LEAD: 'Cuộc gọi', CONTACT: 'Liên hệ', PURCHASE: 'Mua hàng', SIGNUP: 'Đăng ký', BOOK_APPOINTMENT: 'Đặt lịch', REQUEST_QUOTE: 'Yêu cầu báo giá',
    GET_DIRECTIONS: 'Chỉ đường', OUTBOUND_CLICK: 'Bấm ra ngoài', PAGE_VIEW: 'Xem trang', ENGAGEMENT: 'Tương tác', STORE_VISIT: 'Ghé cửa hàng', QUALIFIED_LEAD: 'Khách đủ điều kiện',
    CONVERTED_LEAD: 'Khách đã chốt', MESSAGE_LEAD: 'Nhắn tin', DEFAULT: 'Khác', ADD_TO_CART: 'Thêm giỏ hàng', BEGIN_CHECKOUT: 'Bắt đầu thanh toán', SUBSCRIBE_PAID: 'Đăng ký trả phí', IMPORTED_LEAD: 'Khách nhập', DOWNLOAD: 'Tải xuống', STORE_SALE: 'Bán tại cửa hàng' };
  const WEAK = ['PAGE_VIEW', 'ENGAGEMENT', 'GET_DIRECTIONS', 'OUTBOUND_CLICK', 'DEFAULT', 'DOWNLOAD'];
  function goals() {
    const G = getJ(db, '_adsGoals');
    if (!G) return null;
    const lab = (x) => ({ ...x, label: CAT[x.category] || x.category, origin_label: { WEBSITE: 'Website', GOOGLE_HOSTED: 'Google (gọi / Maps)', APP: 'Ứng dụng', CALL_FROM_ADS: 'Gọi từ quảng cáo', STORE: 'Cửa hàng', YOUTUBE_HOSTED: 'YouTube' }[x.origin] || x.origin, weak: WEAK.includes(x.category) });
    const account = (G.account || []).map(lab);
    const notes = account.filter((x) => x.biddable && x.weak).map((x) => ({ level: 'warn', text: `Google đang đặt giá thầu theo "${x.label}" (${x.origin_label}) — đây là tương tác nhẹ, không phải khách. Bỏ "dùng để đặt giá thầu" cho mục tiêu này trong Mục tiêu → Tóm tắt.` }));
    const camp = new Map();
    const key = (x) => `${x.category}|${x.origin}`;
    const accBid = new Map(account.map((x) => [key(x), !!x.biddable]));
    for (const x of (G.campaigns || []).map(lab)) {
      const c = camp.get(x.campaign_id) || { campaign_id: x.campaign_id, campaign: x.campaign_name, goals: [], custom: [] };
      c.goals.push(x);
      // Khác với cấp tài khoản = chiến dịch tự đặt mục tiêu riêng
      if (accBid.get(key(x)) !== !!x.biddable) c.custom.push(x);
      camp.set(x.campaign_id, c);
    }
    // Mục tiêu yếu được bật đặt giá thầu riêng ở cấp chiến dịch (cấp tài khoản không bật)
    const byGoal = new Map();
    for (const c of camp.values()) for (const x of c.custom) if (x.biddable && x.weak) {
      const g = byGoal.get(key(x)) || { x, names: [] }; g.names.push(c.campaign || c.campaign_id); byGoal.set(key(x), g);
    }
    for (const { x, names } of byGoal.values()) notes.push({ level: 'warn', text: `${names.length} chiến dịch tự đặt giá thầu theo "${x.label}" (${x.origin_label}) — tương tác nhẹ, không phải khách: ${names.slice(0, 5).join(', ')}${names.length > 5 ? '…' : ''}. Vào Cài đặt chiến dịch → Mục tiêu, dùng mục tiêu của tài khoản hoặc bỏ mục tiêu này.` });
    return { at: G.at, account, campaigns: [...camp.values()], notes };
  }
  function simulations() {
    const S = getJ(db, '_adsSims');
    if (!S?.list?.length) return null;
    const names = new Map(safe(() => db.prepare('SELECT campaign_id, MAX(campaign_name) n, MAX(date) d FROM ads_daily GROUP BY campaign_id').all(), []).map((x) => [x.campaign_id, x.n]));
    const budget = new Map(safe(() => db.prepare('SELECT a.campaign_id, a.budget FROM ads_daily a JOIN (SELECT campaign_id, MAX(date) d FROM ads_daily GROUP BY campaign_id) b ON a.campaign_id = b.campaign_id AND a.date = b.d').all(), []).map((x) => [x.campaign_id, x.budget]));
    const spent = db.prepare('SELECT SUM(cost) c FROM ads_daily WHERE campaign_id = ? AND date BETWEEN ? AND ?');
    const list = S.list.filter((s) => names.has(s.campaign_id) || !names.size).map((s) => {
      // Loại theo danh sách điểm: điểm có CPA mục tiêu → giả lập CPA mục tiêu, không có → giả lập ngân sách
      const type = s.points.some((p) => p.target_cpa != null) ? 'TARGET_CPA' : s.points.some((p) => p.budget != null) ? 'BUDGET' : s.type;
      const pts = [...s.points].sort((a, b) => (a.budget ?? a.target_cpa ?? 0) - (b.budget ?? b.target_cpa ?? 0)).map((p) => ({ ...p, cpa: p.conversions ? p.cost / p.conversions : null }));
      const cur = type === 'BUDGET' ? budget.get(s.campaign_id) || null : null;
      // Mốc = điểm gần ngân sách hiện tại; nếu không có thì điểm có chi phí gần chi phí THẬT trong cùng kỳ giả lập
      // → mỗi điểm: thêm bao nhiêu tiền được thêm bao nhiêu chuyển đổi
      const real = s.start && s.end ? safe(() => spent.get(s.campaign_id, s.start, s.end)?.c, null) : null;
      const near = (f) => pts.reduce((b, p) => (!b || Math.abs(f(p)) < Math.abs(f(b)) ? p : b), null);
      const base = cur ? near((p) => (p.budget || 0) - cur) : real ? near((p) => p.cost - real) : null;
      return { campaign_id: s.campaign_id, campaign: names.get(s.campaign_id) || s.campaign_id, type, start: s.start, end: s.end, current_budget: cur, real_cost: real,
        points: pts.map((p) => ({ ...p, extra_cost: base ? p.cost - base.cost : null, extra_conv: base ? p.conversions - base.conversions : null,
          marginal_cpa: base && p.conversions - base.conversions > 0.05 ? (p.cost - base.cost) / (p.conversions - base.conversions) : null, base: p === base })) };
    });
    return { at: S.at, list };
  }
  return { hours, demographics, locations, calls, goals, simulations };
}
