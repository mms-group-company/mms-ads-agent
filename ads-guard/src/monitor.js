// Giám sát website & tracking: website sập / chậm, mã theo dõi ngừng gửi dữ liệu,
// mất GCLID, form hỏng (0 chuyển đổi), và đối chiếu số chuyển đổi Ads ↔ GA4 ↔ website.
import { config } from './config.js';
import { integrityIssues } from './integrity.js';
import { publicUrl } from './adHealth.js';
import { safeFetch } from './safefetch.js';

const DAY = 86400_000, HOUR = 3600_000;
const vnDate = (ms = Date.now()) => new Date(ms + 7 * HOUR).toISOString().slice(0, 10);
const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const mins = (ms) => (ms < HOUR ? `${Math.max(1, Math.round(ms / 60000))} phút` : `${Math.round(ms / HOUR * 10) / 10} giờ`);
const SLOW_MS = 8000;

// Trang cần kiểm tra: Sếp tự nhập + các trang đích quảng cáo nhiều lượt nhất (tự phát hiện)
export function monitorTargets(db, now = Date.now()) {
  const set = new Set(config.monitorUrls);
  const rows = db.prepare(`SELECT landing_url FROM sessions WHERE started_at > ? AND (gclid IS NOT NULL OR gbraid IS NOT NULL OR wbraid IS NOT NULL)
    ORDER BY started_at DESC LIMIT 3000`).all(now - 7 * DAY);
  let src = rows;
  if (!rows.length) src = db.prepare('SELECT landing_url FROM sessions WHERE started_at > ? ORDER BY started_at DESC LIMIT 3000').all(now - 7 * DAY);
  const count = new Map();
  for (const r of src) {
    try {
      const u = new URL(r.landing_url);
      if (!publicUrl(u.href)) continue; // landing_url do khách gửi: bỏ localhost / IP nội bộ / link-local
      const k = rows.length ? u.origin + u.pathname : u.origin + '/';
      count.set(k, (count.get(k) || 0) + 1);
    } catch { /* bỏ qua URL lỗi */ }
  }
  [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).forEach(([u]) => set.add(u));
  return [...set].slice(0, 15);
}

export function makeMonitor({ db, send = null, fetchImpl = (...a) => fetch(...a) }) {
  const once = (key) => {
    if (db.prepare('SELECT 1 FROM alerts_sent WHERE key = ?').get(key)) return false;
    db.prepare('INSERT INTO alerts_sent (key, at) VALUES (?,?)').run(key, Date.now());
    return true;
  };
  const notify = async (text) => { if (send) { try { await send(text); } catch (e) { console.error('[monitor]', e.message); } } };

  async function checkOne(url) {
    const t0 = Date.now();
    try {
      // địa chỉ đến từ cài đặt / landing_url của khách truy cập → chỉ gọi địa chỉ công khai, kiểm tra lại mỗi bước chuyển hướng
      const res = await safeFetch(url, {
        signal: AbortSignal.timeout(20_000),
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; AdsGuardMonitor/1.0)', accept: 'text/html' },
      }, fetchImpl);
      await res.arrayBuffer().catch(() => {});
      const ms = Date.now() - t0;
      // 404/410 = trang đích mất; 5xx = máy chủ lỗi; 401/403/429 thường là tường lửa chặn bot → coi là vẫn chạy
      const ok = res.status < 500 && res.status !== 404 && res.status !== 410;
      return { ok, status: res.status, ms, error: ok ? null : res.status === 404 || res.status === 410 ? 'Trang không tồn tại (404)' : `Máy chủ lỗi ${res.status}` };
    } catch (e) {
      const ms = Date.now() - t0;
      const msg = e.name === 'TimeoutError' ? 'Quá 20 giây không phản hồi' : /không công khai|Chuyển hướng quá/.test(e.message) ? e.message : /ENOTFOUND|EAI_AGAIN/.test(String(e.cause?.code || e.message)) ? 'Không tìm thấy tên miền (DNS)'
        : /CERT|SSL|TLS/i.test(String(e.cause?.code || e.message)) ? 'Lỗi chứng chỉ SSL (https)' : 'Không kết nối được';
      return { ok: false, status: 0, ms, error: msg };
    }
  }

  async function checkSites(now = Date.now()) {
    const targets = monitorTargets(db, now);
    const results = [];
    for (const url of targets) {
      const r = await checkOne(url);
      db.prepare('INSERT INTO monitor_checks (url, at, ok, status, ms, error) VALUES (?,?,?,?,?,?)').run(url, now, r.ok ? 1 : 0, r.status, r.ms, r.error);
      const st = db.prepare('SELECT * FROM monitor_state WHERE url = ?').get(url) || { up: 1, fails: 0, slow: 0, since: now };
      let { up, fails, slow, since } = st;
      if (r.ok) {
        if (!up) { await notify(`🟢 <b>Website hoạt động lại</b>\n${esc(url)}\nĐã lỗi trong ${mins(now - since)}.`); up = 1; since = now; }
        fails = 0;
        slow = r.ms > SLOW_MS ? slow + 1 : 0;
        if (slow === 3 && once(`slow|${url}|${vnDate(now)}`)) {
          await notify(`🐢 <b>Trang đích tải chậm</b>: ${(r.ms / 1000).toFixed(1)} giây (3 lần liên tiếp)\n${esc(url)}\nTrang chậm làm khách thoát trước khi tải xong → mất tiền click và giảm Điểm chất lượng.`);
        }
      } else {
        fails += 1;
        if (up && fails >= 2) {
          up = 0; since = now;
          await notify(`🔴 <b>Website lỗi: ${esc(r.error)}</b>\n${esc(url)}\nQuảng cáo vẫn đang chạy và tốn tiền — kiểm tra hosting ngay, hoặc tạm dừng chiến dịch nếu lỗi kéo dài.`);
        }
      }
      db.prepare(`INSERT INTO monitor_state (url, up, fails, slow, since, last_at, last_status, last_ms, last_error) VALUES (?,?,?,?,?,?,?,?,?)
        ON CONFLICT(url) DO UPDATE SET up=excluded.up, fails=excluded.fails, slow=excluded.slow, since=excluded.since, last_at=excluded.last_at,
          last_status=excluded.last_status, last_ms=excluded.last_ms, last_error=excluded.last_error`)
        .run(url, up, fails, slow, since, now, r.status, r.ms, r.error);
      results.push({ url, ...r });
    }
    db.prepare('DELETE FROM monitor_checks WHERE at < ?').run(now - 7 * DAY);
    db.prepare('DELETE FROM monitor_state WHERE last_at < ?').run(now - 2 * DAY); // trang không còn theo dõi
    return results;
  }

  async function checkTracking(now = Date.now()) {
    const issues = trackingIssues(db, now);
    for (const i of issues.filter((x) => x.level === 'critical' || x.notify)) {
      if (once(`trk|${i.key}|${vnDate(now)}`)) await notify(`${i.level === 'critical' ? '🔴' : '⚠️'} <b>${esc(i.title)}</b>\n${esc(i.msg)}`);
    }
    return issues;
  }

  let running = false;
  async function tick(now = Date.now()) {
    if (!config.monitorOn || running) return;
    running = true;
    try { await checkSites(now); await checkTracking(now); }
    catch (e) { console.error('[monitor]', e.message); }
    finally { running = false; }
  }

  function start() {
    const a = setTimeout(() => tick(), 30_000), b = setInterval(() => tick(), 5 * 60_000);
    a.unref(); b.unref();
    return [a, b];
  }

  return { tick, start, checkSites, checkTracking, checkOne };
}

// Phát hiện tracking hỏng từ dữ liệu đã thu
export function trackingIssues(db, now = Date.now()) {
  const issues = [];
  const anySessions = db.prepare('SELECT 1 FROM sessions WHERE started_at > ? LIMIT 1').get(now - 14 * DAY);
  if (!anySessions) return issues; // chưa gắn mã theo dõi

  // 1) Mã theo dõi ngừng gửi dữ liệu: 3 giờ qua 0 lượt, trong khi cùng khung giờ 7 ngày trước trung bình ≥ 5
  const win = 3 * HOUR;
  const recent = db.prepare('SELECT COUNT(*) n FROM sessions WHERE started_at > ?').get(now - win).n;
  let past = 0;
  for (let k = 1; k <= 7; k++) past += db.prepare('SELECT COUNT(*) n FROM sessions WHERE started_at > ? AND started_at <= ?').get(now - k * DAY - win, now - k * DAY).n;
  const expected = past / 7;
  if (recent === 0 && expected >= 5) {
    issues.push({ level: 'critical', key: 'silent', title: 'Mã theo dõi ngừng gửi dữ liệu',
      msg: `3 giờ qua không nhận được lượt truy cập nào (cùng khung giờ các ngày trước trung bình ~${Math.round(expected)} lượt). Website có thể đang sập, hoặc mã theo dõi Ads Guard bị gỡ khi sửa web / cập nhật theme / GTM.` });
  }

  // 2) Có khách nhưng 0 chuyển đổi trong 24h → form / nút gọi có thể hỏng
  const s24 = db.prepare('SELECT COUNT(*) n FROM sessions WHERE started_at > ?').get(now - DAY).n;
  const sAvg = db.prepare('SELECT COUNT(*) n FROM sessions WHERE started_at > ? AND started_at <= ?').get(now - 15 * DAY, now - DAY).n / 14;
  const cAvg = db.prepare('SELECT COUNT(*) n FROM conversions WHERE suspicious = 0 AND created_at > ? AND created_at <= ?').get(now - 15 * DAY, now - DAY).n / 14;
  const c24 = db.prepare('SELECT COUNT(*) n FROM conversions WHERE created_at > ?').get(now - DAY).n;
  if (cAvg >= 3 && c24 === 0 && s24 >= sAvg * 0.5) {
    issues.push({ level: 'critical', key: 'noconv', title: 'Có khách vào web nhưng 0 chuyển đổi trong 24 giờ',
      msg: `${s24} lượt truy cập nhưng không có form/cuộc gọi/Zalo nào (bình thường ~${Math.round(cAvg)}/ngày). Hãy tự gửi thử form và bấm nút gọi trên website để kiểm tra.` });
  }

  // 3) Click quảng cáo hôm qua về tới web có GCLID quá ít → mất gclid / auto-tagging tắt / trang chậm
  const y = vnDate(now - DAY);
  const clicks = db.prepare('SELECT COALESCE(SUM(clicks),0) c FROM ads_daily WHERE date = ?').get(y).c;
  if (clicks >= 20) {
    const dayStart = Date.parse(y + 'T00:00:00+07:00');
    const adSess = db.prepare(`SELECT COUNT(*) n FROM sessions WHERE started_at >= ? AND started_at < ?
      AND (gclid IS NOT NULL OR gbraid IS NOT NULL OR wbraid IS NOT NULL)`).get(dayStart, dayStart + DAY).n;
    const allSess = db.prepare('SELECT COUNT(*) n FROM sessions WHERE started_at >= ? AND started_at < ?').get(dayStart, dayStart + DAY).n;
    const rate = adSess / clicks;
    if (allSess > 0 && rate < 0.3) {
      issues.push({ level: 'warning', notify: true, key: 'gclid', title: 'Click quảng cáo bị mất dấu',
        msg: `Hôm qua Google Ads tính ${clicks} click nhưng web chỉ ghi nhận ${adSess} lượt có mã GCLID (${Math.round(rate * 100)}%). Nguyên nhân thường gặp: tắt "Tự động gắn thẻ" trong Google Ads, trang đích chuyển hướng làm mất tham số ?gclid=, trang tải quá chậm, hoặc quảng cáo trỏ tới trang chưa gắn mã theo dõi.` });
    }
  }
  // 4) Bất biến dữ liệu thật: IP khách là IP khách, 1 lần bấm = 1 chuyển đổi, chuyển đổi thật tới được Google Ads
  try { issues.push(...integrityIssues(db, now)); } catch (e) { console.error('[integrity]', e.message); }
  return issues;
}

// Đối chiếu chuyển đổi Google Ads ↔ GA4 ↔ website theo ngày (14 ngày)
export function reconcile(db, days = 14, now = Date.now()) {
  const from = vnDate(now - (days - 1) * DAY);
  const map = new Map();
  const row = (d) => { if (!map.has(d)) map.set(d, { date: d, ads_clicks: 0, ad_sessions: 0, ads_conv: 0, ga4_conv: null, site_conv: 0, site_ads_conv: 0, leads: 0, spam_leads: 0 }); return map.get(d); };
  for (let i = 0; i < days; i++) row(vnDate(now - i * DAY));
  for (const r of db.prepare('SELECT date, SUM(clicks) c, SUM(conversions) v FROM ads_daily WHERE date >= ? GROUP BY date').all(from)) { if (map.has(r.date)) { row(r.date).ads_clicks = r.c; row(r.date).ads_conv = r.v; } }
  for (const r of db.prepare('SELECT date, SUM(conversions) v FROM ga4_daily WHERE date >= ? GROUP BY date').all(from)) if (map.has(r.date)) row(r.date).ga4_conv = r.v;
  const since = Date.parse(from + 'T00:00:00+07:00');
  const day = (c) => `date(${c}/1000, 'unixepoch', '+7 hours')`;
  for (const r of db.prepare(`SELECT ${day('created_at')} d, COUNT(*) n, SUM(CASE WHEN gclid IS NOT NULL AND gclid != '' THEN 1 ELSE 0 END) a
      FROM conversions WHERE created_at >= ? AND suspicious = 0 GROUP BY 1`).all(since)) if (map.has(r.d)) { row(r.d).site_conv = r.n; row(r.d).site_ads_conv = r.a; }
  for (const r of db.prepare(`SELECT ${day('started_at')} d, COUNT(*) n FROM sessions WHERE started_at >= ? AND (gclid IS NOT NULL OR gbraid IS NOT NULL OR wbraid IS NOT NULL) GROUP BY 1`).all(since)) if (map.has(r.d)) row(r.d).ad_sessions = r.n;
  for (const r of db.prepare(`SELECT ${day('created_at')} d, SUM(CASE WHEN quality IN ('ok','suspect') AND status != 'junk' THEN 1 ELSE 0 END) ok,
      SUM(CASE WHEN quality = 'spam' OR status = 'junk' THEN 1 ELSE 0 END) bad FROM leads WHERE created_at >= ? GROUP BY 1`).all(since)) if (map.has(r.d)) { row(r.d).leads = r.ok; row(r.d).spam_leads = r.bad; }
  const rows = [...map.values()].sort((a, b) => b.date.localeCompare(a.date));

  // Kết luận dựa trên 7 ngày đã trọn (bỏ hôm nay)
  const today = vnDate(now);
  const full = rows.filter((r) => r.date !== today).slice(0, 7);
  const sum = (k) => full.reduce((a, r) => a + (r[k] || 0), 0);
  const t = { ads_clicks: sum('ads_clicks'), ad_sessions: sum('ad_sessions'), ads_conv: sum('ads_conv'), site_conv: sum('site_conv'), site_ads_conv: sum('site_ads_conv'),
    ga4_conv: full.some((r) => r.ga4_conv !== null) ? sum('ga4_conv') : null, spam_leads: sum('spam_leads'), leads: sum('leads') };
  const verdicts = [];
  const pct = (x) => `${Math.round(x * 100)}%`;
  const hasSite = db.prepare('SELECT 1 FROM sessions LIMIT 1').get();
  if (hasSite && t.ads_conv + t.site_ads_conv >= 5) {
    const r = t.site_ads_conv ? t.ads_conv / t.site_ads_conv : Infinity;
    if (r > 1.6) verdicts.push({ level: 'warning', msg: `Google Ads đếm ${Math.round(t.ads_conv)} chuyển đổi, web chỉ ghi nhận ${t.site_ads_conv} từ quảng cáo (gấp ${r === Infinity ? 'nhiều' : r.toFixed(1)} lần). Có thể đang ĐẾM TRÙNG: nhiều hành động chuyển đổi cùng đặt "Chính", thẻ bắn lại khi tải lại trang cảm ơn, hoặc đếm cả chuyển đổi xem (view-through). Vào Google Ads → Mục tiêu → Chuyển đổi để rà soát.` });
    else if (r < 0.6) verdicts.push({ level: 'warning', msg: `Web ghi nhận ${t.site_ads_conv} chuyển đổi từ quảng cáo nhưng Google Ads chỉ đếm ${Math.round(t.ads_conv)} (${pct(r)}). Google Ads đang ĐẾM THIẾU → thuật toán tối ưu sai. Kiểm tra thẻ chuyển đổi Google Ads, hoặc bật "Đẩy chuyển đổi website về Google Ads" trong Cài đặt.` });
    else verdicts.push({ level: 'ok', msg: `7 ngày qua Google Ads (${Math.round(t.ads_conv)}) và website (${t.site_ads_conv}) khớp nhau (chênh ${pct(Math.abs(r - 1))}) — thẻ chuyển đổi bắn đúng.` });
    // Khớp lượt bấm chưa đủ: Google có thể đang học từ lượt bấm Zalo / gọi thay vì khách thật
    const L = t.leads || 0, rl = L ? t.ads_conv / L : Infinity;
    if (t.ads_conv >= 10 && rl > 3) verdicts.push({ level: 'warning', msg: `Nhưng Google Ads đếm ${Math.round(t.ads_conv)} chuyển đổi trong khi chỉ có ${L} khách tiềm năng hợp lệ (gấp ${L ? rl.toFixed(1) : 'nhiều'} lần). Smart Bidding đang tối ưu theo lượt bấm Zalo / gọi chứ không theo khách thật. Đặt lượt bấm làm chuyển đổi PHỤ, chỉ để lead đã xác nhận / đơn chốt làm chuyển đổi CHÍNH.` });
  }
  if (t.ga4_conv !== null && t.site_conv >= 5) {
    const r = t.ga4_conv / t.site_conv;
    if (r > 1.8) verdicts.push({ level: 'warning', msg: `GA4 đếm ${Math.round(t.ga4_conv)} sự kiện chính, web ghi nhận ${t.site_conv} chuyển đổi. GA4 có thể đánh dấu nhầm sự kiện phổ biến (page_view, scroll…) là "Sự kiện chính".` });
    else if (r < 0.5) verdicts.push({ level: 'warning', msg: `GA4 chỉ đếm ${Math.round(t.ga4_conv)} sự kiện chính trong khi web có ${t.site_conv} chuyển đổi. Sự kiện gửi form/gọi điện chưa được đánh dấu là "Sự kiện chính" trong GA4.` });
  }
  if (t.ads_clicks >= 50 && t.ad_sessions / t.ads_clicks < 0.5) verdicts.push({ level: 'warning', msg: `Chỉ ${pct(t.ad_sessions / t.ads_clicks)} click quảng cáo về tới web có mã GCLID (${t.ad_sessions}/${t.ads_clicks}). Một phần do click ảo/thoát ngay, nhưng nếu quá thấp hãy kiểm tra tốc độ trang và "Tự động gắn thẻ".` });
  if (t.spam_leads >= 3) verdicts.push({ level: 'warning', msg: `${t.spam_leads} lead rác/ảo trong 7 ngày — đã tự loại khỏi số chuyển đổi đẩy về Google Ads.` });
  return { rows, totals: t, verdicts };
}

export function healthSummary(db, now = Date.now()) {
  const sites = db.prepare('SELECT * FROM monitor_state ORDER BY up, url').all().map((s) => {
    const day = db.prepare('SELECT COUNT(*) n, SUM(ok) ok, AVG(CASE WHEN ok = 1 THEN ms END) ms FROM monitor_checks WHERE url = ? AND at > ?').get(s.url, now - DAY);
    return { ...s, uptime24h: day.n ? day.ok / day.n : null, avgMs: day.ms ? Math.round(day.ms) : null };
  });
  return { on: config.monitorOn, sites, issues: trackingIssues(db, now), reconcile: reconcile(db, 14, now) };
}
