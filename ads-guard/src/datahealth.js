// Độ tin cậy dữ liệu của từng khách (trang Điều hành, issue #6).
// Mỗi nguồn: Google Ads, Website & khách tiềm năng (lead / cuộc gọi), GA4, Search Console, đẩy chuyển đổi về Google Ads.
// Nguyên tắc: không suy ra "tốt" chỉ vì đọc được — chưa từng đồng bộ, đồng bộ lỗi, số liệu cũ, thiếu nguồn bắt buộc đều phải ghi rõ.
import { enabled } from './config.js';
import { vnDate } from './range.js';

const H = 3600_000, DAY = 24 * H, VN = 7 * H;

// Lỗi trả ra ngoài chỉ nêu loại lỗi — không SQL, đường dẫn máy chủ, token, email… (lỗi gốc ghi log máy chủ)
export function safeError(e, where = '') {
  const m = String(e?.message ?? e ?? '');
  if (where) console.error('[datahealth]', where, m);
  if (/invalid_grant|unauthenticated|unauthori[sz]ed|\b401\b|refresh.?token|expired/i.test(m)) return 'Mất quyền truy cập Google — cần đăng nhập Google lại';
  if (/PERMISSION_DENIED|\b403\b|forbidden|not have access|USER_PERMISSION/i.test(m)) return 'Tài khoản Google không có quyền với tài khoản / thuộc tính này';
  if (/RESOURCE_EXHAUSTED|quota|rate.?limit|\b429\b/i.test(m)) return 'Google tạm giới hạn số lần gọi — hệ thống sẽ tự thử lại';
  if (/ENOTFOUND|ETIMEDOUT|ECONNRESET|ECONNREFUSED|fetch failed|network|socket|timeout/i.test(m)) return 'Lỗi mạng khi gọi Google — hệ thống sẽ tự thử lại';
  if (/SQLITE|database|no such (table|column)|disk image|malformed|locked/i.test(m)) return 'Lỗi đọc cơ sở dữ liệu của khách';
  if (/ENOENT|EACCES|EPERM|\bfile\b|director/i.test(m)) return 'Không mở được tệp dữ liệu của khách';
  if (/developer.?token|customer.?id|CUSTOMER_NOT|property|site.?url|INVALID_ARGUMENT/i.test(m)) return 'Cấu hình kết nối Google chưa đúng (mã tài khoản / thuộc tính)';
  return 'Đồng bộ lỗi (chi tiết trong nhật ký máy chủ)';
}

// Giờ Việt Nam: "14:05 09/12/2026 (2 giờ trước)"
export function vnTime(t, now = Date.now()) {
  if (!t) return null;
  const s = new Date(t + VN).toISOString();
  return `${s.slice(11, 16)} ${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`;
}
export function ago(t, now = Date.now()) {
  if (!t) return '';
  const d = Math.max(0, now - t);
  return d < H ? `${Math.max(1, Math.round(d / 60_000))} phút trước` : d < DAY ? `${Math.round(d / H)} giờ trước` : `${Math.round(d / DAY)} ngày trước`;
}
export const timeText = (t, now = Date.now()) => (t ? `${vnTime(t, now)} (${ago(t, now)})` : 'Chưa từng đồng bộ');

export const CONFIDENCE = { good: 'Tốt', stale: 'Cũ', partial: 'Thiếu một phần', error: 'Lỗi' };
const RANK = { good: 0, stale: 1, partial: 2, error: 3 };
export const worse = (a, b) => (RANK[b] > RANK[a] ? b : a);

// Trang sửa cho từng loại vấn đề
const pageOf = (ws) => ({
  // href: mở từ trang Điều hành; path: đường dẫn trong khách (trang Việc cần làm tự thêm /c/<khách>) — trang cấp agency không có path
  connect: { page: 'connect', text: 'Mở trang Kết nối', href: `${ws.prefix}/connect`, path: '/connect' },
  status: { page: 'status', text: 'Mở Kiểm tra hệ thống', href: '/status', path: null },
  coach: { page: 'coach', text: 'Mở Việc cần làm (bật dữ liệu lead)', href: `${ws.prefix}/coach`, path: '/coach' },
  conversions: { page: 'conversions', text: 'Mở trang Chuyển đổi', href: `${ws.prefix}/conversions`, path: '/conversions' },
});

/**
 * Đọc độ tin cậy dữ liệu của 1 khách. Phải gọi trong ws.run (hàm tự bọc).
 * @returns {{ dataConfidence, lastUpdatedAt, lastUpdatedText, sources, missingReasons, nextActions, issues, eligible: { spend, leads } }}
 */
export function dataHealth(entry, now = Date.now()) {
  const { ws } = entry;
  return ws.run(() => {
    const db = ws.db, P = pageOf(ws), sources = [];
    const one = (sql, ...a) => { try { return db.prepare(sql).get(...a); } catch { return null; } };
    const lastLog = (src) => ({
      ok: one('SELECT message, at FROM sync_log WHERE source = ? AND ok = 1 ORDER BY id DESC LIMIT 1', src),
      last: one('SELECT ok, message, at FROM sync_log WHERE source = ? ORDER BY id DESC LIMIT 1', src),
    });
    const twoDaysAgo = vnDate(now - 2 * DAY);

    // 1. Google Ads (bắt buộc): API hoặc Google Ads Script, và số liệu ads_daily phải tới gần hôm qua
    {
      const latest = one('SELECT MAX(date) d FROM ads_daily')?.d || null;
      const src = { key: 'ads', label: 'Google Ads', required: true, status: 'ok', lastSyncAt: null, error: null, detail: '', fix: null };
      if (enabled.ads) {
        const L = lastLog('google_ads');
        src.lastSyncAt = L.ok?.at || null;
        src.mode = 'api';
        if (L.last && !L.last.ok) { src.status = 'error'; src.error = safeError(L.last.message); src.fix = P.status; }
        else if (!L.ok) { src.status = 'missing'; src.detail = 'Đã cài Google Ads API nhưng chưa đồng bộ lần nào'; src.fix = P.status; }
        // sync_log.ok = 2: tạm hoãn vì cổng hạn mức (không phải lỗi) — giữ trạng thái theo độ mới của số liệu, chỉ ghi chú
        if (L.last?.ok === 2) { src.deferred = true; src.deferredReason = safeError(L.last.message); }
      } else {
        const sc = ws.adsScript?.status?.() || {};
        src.mode = 'script';
        src.lastSyncAt = sc.lastAt || null;
        if (!sc.lastAt) { src.status = 'missing'; src.detail = 'Chưa kết nối Google Ads (Script hoặc API)'; src.fix = P.connect; }
        else if (!sc.connected) { src.status = 'stale'; src.detail = `Google Ads Script ngừng gửi dữ liệu từ ${vnTime(sc.lastAt)}`; src.fix = P.connect; }
      }
      if (src.status === 'ok') {
        if (!latest) { src.status = 'missing'; src.detail = 'Đã kết nối nhưng chưa có số liệu chiến dịch nào'; src.fix = P.status; }
        else if (latest < twoDaysAgo) { src.status = 'stale'; src.detail = `Số liệu chỉ có đến ngày ${latest.split('-').reverse().join('/')}`; src.fix = P.status; }
        else src.detail = `Số liệu đến ngày ${latest.split('-').reverse().join('/')}`;
      } else if (!src.detail && latest) src.detail = `Số liệu cũ đến ngày ${latest.split('-').reverse().join('/')}`;
      if (src.deferred && src.status !== 'error') src.detail = `${src.detail ? src.detail + ' · ' : ''}Đang tạm hoãn lấy số liệu mới vì hạn mức Google Ads API — tự chạy lại, số liệu đã lưu vẫn dùng được`;
      src.dataUntil = latest;
      sources.push(src);
    }

    // 2. Website & khách tiềm năng (bắt buộc): bật "dùng dữ liệu lead" + mã theo dõi đang ghi nhận lượt truy cập
    {
      const useLeads = ws.settings?.get?.('leads.use') === '1';
      const lastSeen = one('SELECT MAX(started_at) t FROM sessions')?.t || null;
      const lastLead = one('SELECT MAX(created_at) t FROM leads')?.t || null;
      const lastCall = one('SELECT MAX(COALESCE(started_at, created_at)) t FROM calls')?.t || null;
      const src = { key: 'leads', label: 'Website & khách tiềm năng (lead / cuộc gọi)', required: true, status: 'ok', lastSyncAt: Math.max(lastSeen || 0, lastLead || 0, lastCall || 0) || null, error: null, detail: '', fix: null };
      if (!lastSeen) { src.status = 'missing'; src.detail = 'Mã theo dõi chưa ghi nhận lượt truy cập nào'; src.fix = P.status; }
      else if (now - lastSeen > 3 * DAY) { src.status = 'stale'; src.detail = `Website không gửi lượt truy cập từ ${vnTime(lastSeen)} — có thể mất mã theo dõi`; src.fix = P.status; }
      else if (!useLeads) { src.status = 'off'; src.detail = 'Đang tắt "dùng số liệu khách hàng (lead)" — số khách tiềm năng không được tính'; src.fix = P.coach; }
      else src.detail = `Lượt truy cập gần nhất ${ago(lastSeen, now)}${lastLead ? ` · lead gần nhất ${ago(lastLead, now)}` : ' · chưa có lead nào'}`;
      src.useLeads = useLeads;
      sources.push(src);
    }

    // 3–4. GA4, Search Console (không bắt buộc — chỉ xét khi đã cài)
    for (const [key, label, on, log, staleDays] of [['ga4', 'Google Analytics 4', enabled.ga4, 'ga4', 2], ['gsc', 'Search Console', enabled.gsc, 'search_console', 4]]) {
      const src = { key, label, required: false, status: 'off', lastSyncAt: null, error: null, detail: 'Chưa cài (không bắt buộc)', fix: null };
      if (on) {
        const L = lastLog(log);
        src.lastSyncAt = L.ok?.at || null;
        if (L.last && !L.last.ok) { src.status = 'error'; src.error = safeError(L.last.message); src.detail = 'Lần đồng bộ gần nhất bị lỗi'; src.fix = P.connect; }
        else if (!L.ok) { src.status = 'missing'; src.detail = 'Đã cài nhưng chưa đồng bộ lần nào'; src.fix = P.connect; }
        else if (now - L.ok.at > staleDays * DAY) { src.status = 'stale'; src.detail = `Đồng bộ thành công lần cuối ${ago(L.ok.at, now)}`; src.fix = P.connect; }
        else { src.status = 'ok'; src.detail = `Đồng bộ ${ago(L.ok.at, now)}`; }
      }
      sources.push(src);
    }

    // 5. Đẩy chuyển đổi về Google Ads (không bắt buộc — chỉ xét khi đã cài)
    {
      const src = { key: 'upload', label: 'Đẩy chuyển đổi về Google Ads', required: false, status: 'off', lastSyncAt: null, error: null, detail: 'Chưa cài (không bắt buộc)', fix: null };
      if (enabled.offlineConversions) {
        const L = lastLog('offline_conversions');
        const rejected = one('SELECT COUNT(*) n FROM conversions WHERE uploaded_to_ads = -1 AND created_at > ?', now - 7 * DAY)?.n || 0;
        src.lastSyncAt = L.ok?.at || null;
        if (L.last && !L.last.ok) { src.status = 'error'; src.error = safeError(L.last.message); src.detail = 'Lần đẩy gần nhất bị lỗi'; src.fix = P.conversions; }
        else if (L.last?.ok === 2 && (!L.ok || now - L.ok.at > 2 * DAY)) { src.status = 'stale'; src.deferred = true; src.detail = 'Đẩy chuyển đổi đang tạm hoãn vì hạn mức Google Ads API — chuyển đổi vẫn trong hàng chờ, tự gửi lại'; src.fix = P.conversions; }
        else if (rejected) { src.status = 'error'; src.error = `${rejected} chuyển đổi bị Google từ chối trong 7 ngày`; src.detail = 'Google từ chối một phần chuyển đổi'; src.fix = P.conversions; }
        else if (!L.ok) { src.status = 'missing'; src.detail = 'Đã cài nhưng chưa đẩy lần nào'; src.fix = P.conversions; }
        else if (now - L.ok.at > 2 * DAY) { src.status = 'stale'; src.detail = `Đẩy thành công lần cuối ${ago(L.ok.at, now)}`; src.fix = P.conversions; }
        else { src.status = 'ok'; src.detail = `Đẩy ${ago(L.ok.at, now)}`; }
      }
      sources.push(src);
    }

    for (const s of sources) s.lastSyncText = timeText(s.lastSyncAt, now);

    // Mức tin cậy: lỗi nguồn bắt buộc → error; thiếu / tắt nguồn bắt buộc hoặc nguồn phụ lỗi / chưa đồng bộ → partial; số liệu cũ → stale
    let dataConfidence = 'good';
    for (const s of sources) {
      if (s.status === 'error') dataConfidence = worse(dataConfidence, s.required ? 'error' : 'partial');
      else if (s.status === 'missing' || (s.required && s.status === 'off')) dataConfidence = worse(dataConfidence, 'partial');
      else if (s.status === 'stale') dataConfidence = worse(dataConfidence, 'stale');
    }

    const bad = sources.filter((s) => s.status !== 'ok' && !(s.status === 'off' && !s.required));
    const issues = bad.map((s) => ({
      key: `${s.key}:${s.status}`, source: s.key, sourceLabel: s.label, status: s.status, required: s.required,
      severity: s.status === 'error' && s.required ? 'cao' : s.required ? 'trung bình' : 'thấp',
      text: `${s.label}: ${s.error || s.detail}`, action: s.fix,
    }));
    // "Cập nhật" của khách = nguồn bắt buộc cũ nhất (dữ liệu chỉ mới bằng mắt xích yếu nhất); chưa từng đồng bộ 1 nguồn bắt buộc → null
    const req = sources.filter((s) => s.required);
    const lastUpdatedAt = req.every((s) => s.lastSyncAt) ? Math.min(...req.map((s) => s.lastSyncAt)) : null;
    const latestSyncAt = Math.max(0, ...sources.map((s) => s.lastSyncAt || 0)) || null;
    const ads = sources[0], leads = sources[1];
    return {
      dataConfidence, lastUpdatedAt, lastUpdatedText: timeText(lastUpdatedAt, now), latestSyncAt, sources,
      missingReasons: issues.map((i) => i.text),
      nextActions: [...new Map(issues.filter((i) => i.action).map((i) => [i.action.href, i.action])).values()],
      issues,
      // Khách có được tính vào từng tổng KPI không: chi phí cũ vẫn là tiền thật (tính, có đánh dấu); lead chỉ tính khi bật dữ liệu lead và website đang ghi nhận
      eligible: { spend: ads.status === 'ok' || ads.status === 'stale', leads: leads.status === 'ok' },
    };
  });
}

// Khách không đọc được dữ liệu
export function errorHealth(msg) {
  return { dataConfidence: 'error', lastUpdatedAt: null, lastUpdatedText: 'Không đọc được', latestSyncAt: null, sources: [],
    missingReasons: [msg], nextActions: [{ page: 'status', text: 'Mở Kiểm tra hệ thống', href: '/status' }],
    issues: [{ key: 'read:error', source: 'read', sourceLabel: 'Dữ liệu của khách', status: 'error', required: true, severity: 'cao', text: msg, action: { page: 'status', text: 'Mở Kiểm tra hệ thống', href: '/status' } }],
    eligible: { spend: false, leads: false } };
}
