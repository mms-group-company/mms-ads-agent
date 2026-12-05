// Cảnh báo quảng cáo bị từ chối hoặc link đích hỏng: Script bản 7 / Google Ads API gửi danh sách quảng cáo chưa được duyệt
// + các link đích đang chạy; hệ thống tự mở từng link (6 giờ/lần, link lỗi kiểm tra lại sau 30 phút) và báo Telegram ngay.
const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const MIN = 60_000;
const UA = 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36 AdsGuardLinkCheck';

export const APPROVAL = {
  DISAPPROVED: ['Bị từ chối', 'b-red'], APPROVED_LIMITED: ['Hạn chế', 'b-amber'], AREA_OF_INTEREST_ONLY: ['Chỉ hiện ở vùng quan tâm', 'b-amber'],
  UNDER_REVIEW: ['Đang xét duyệt', 'b-blue'], UNKNOWN: ['Chưa rõ', 'b-muted'],
};
const TOPIC_VI = {
  DESTINATION_NOT_WORKING: 'Trang đích không hoạt động', DESTINATION_MISMATCH: 'Link hiển thị không khớp trang đích', MALICIOUS_SOFTWARE: 'Phần mềm độc hại',
  TRADEMARKS_IN_AD_TEXT: 'Dùng thương hiệu người khác', MISREPRESENTATION: 'Thông tin gây hiểu lầm', HEALTHCARE_AND_MEDICINES: 'Y tế / thuốc',
  UNAVAILABLE_VIDEO: 'Video không xem được', PUNCTUATION: 'Dấu câu / ký hiệu sai quy định', CAPITALIZATION: 'Viết hoa sai quy định', GAMBLING_AND_GAMES: 'Cờ bạc',
  FINANCIAL_SERVICES: 'Dịch vụ tài chính', ALCOHOL: 'Đồ uống có cồn', DESTINATION_REQUIREMENTS: 'Trang đích chưa đạt yêu cầu', UNACCEPTABLE_SPACING: 'Khoảng trắng sai quy định',
};
export const topicVi = (t) => TOPIC_VI[String(t).toUpperCase().replace(/\s+/g, '_')] || String(t).replace(/_/g, ' ').toLowerCase();

// Chỉ kiểm tra link công khai (không gọi vào mạng nội bộ)
export function publicUrl(u) {
  let x; try { x = new URL(u); } catch { return false; }
  if (!/^https?:$/.test(x.protocol)) return false;
  const h = x.hostname.toLowerCase();
  if (!h.includes('.') || h.endsWith('.local') || h.endsWith('.internal') || h === 'localhost' || h.startsWith('[')) return false;
  if (/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(h)) return false;
  return true;
}

export function makeAdHealth({ db, send = null, dashUrl = () => '', fetchImpl = (...a) => fetch(...a) }) {
  async function checkOne(url) {
    if (!publicUrl(url)) return { status: 0, ok: false, error: 'Link không hợp lệ (không phải địa chỉ công khai)' };
    let cur = url;
    try {
      for (let hop = 0; hop < 6; hop++) {
        const r = await fetchImpl(cur, { redirect: 'manual', signal: AbortSignal.timeout(20_000), headers: { 'user-agent': UA, accept: 'text/html,*/*' } });
        try { await r.body?.cancel(); } catch { /* bỏ qua */ }
        if (r.status >= 300 && r.status < 400 && r.headers.get('location')) {
          const next = new URL(r.headers.get('location'), cur).href;
          if (!publicUrl(next)) return { status: r.status, ok: false, error: 'Chuyển hướng tới địa chỉ không hợp lệ' };
          cur = next; continue;
        }
        if (r.status >= 400) return { status: r.status, ok: false, error: r.status === 404 ? 'Không tìm thấy trang (404)' : r.status >= 500 ? `Máy chủ website lỗi (${r.status})` : `Trang trả về lỗi ${r.status}` };
        return { status: r.status, ok: true, error: null };
      }
      return { status: 0, ok: false, error: 'Chuyển hướng quá nhiều lần' };
    } catch (e) {
      const m = String(e?.cause?.code || e?.name || e?.message || e);
      return { status: 0, ok: false, error: /ENOTFOUND|EAI_AGAIN/.test(m) ? 'Tên miền không truy cập được (hết hạn / sai DNS?)' : /Timeout|abort/i.test(m) ? 'Trang tải quá chậm (quá 20 giây)' : 'Không mở được trang: ' + m.slice(0, 120) };
    }
  }

  // Link chưa kiểm tra / quá 6 giờ; link đang lỗi kiểm tra lại sau 30 phút để chắc chắn
  async function checkUrls(now = Date.now(), { force = false, limit = 20 } = {}) {
    const due = force ? db.prepare('SELECT url, fails FROM ads_urls ORDER BY checked_at LIMIT ?').all(limit)
      : db.prepare('SELECT url, fails FROM ads_urls WHERE checked_at IS NULL OR checked_at < ? OR (fails > 0 AND checked_at < ?) ORDER BY checked_at LIMIT ?').all(now - 6 * 60 * MIN, now - 30 * MIN, limit);
    const up = db.prepare(`UPDATE ads_urls SET status = ?, ok = ?, error = ?, checked_at = ?, fails = CASE WHEN ? THEN 0 ELSE fails + 1 END,
      bad_since = CASE WHEN ? THEN NULL ELSE COALESCE(bad_since, ?) END, notified = CASE WHEN ? THEN 0 ELSE notified END WHERE url = ?`);
    for (const u of due) {
      const r = await checkOne(u.url);
      up.run(r.status, r.ok ? 1 : 0, r.error, now, r.ok ? 1 : 0, r.ok ? 1 : 0, now, r.ok ? 1 : 0, u.url);
    }
    return due.length;
  }

  function status() {
    const parse = (r) => ({ ...r, topics: JSON.parse(r.topics || '[]').map(topicVi) });
    return {
      ads: db.prepare("SELECT * FROM ads_ad_issues ORDER BY CASE approval WHEN 'DISAPPROVED' THEN 0 WHEN 'APPROVED_LIMITED' THEN 1 ELSE 2 END, first_seen DESC LIMIT 300").all().map(parse),
      urls: db.prepare('SELECT * FROM ads_urls ORDER BY ok ASC, ads DESC LIMIT 300').all().map((r) => ({ ...r, campaigns: JSON.parse(r.campaigns || '[]') })),
      counts: {
        disapproved: db.prepare("SELECT COUNT(*) n FROM ads_ad_issues WHERE approval = 'DISAPPROVED'").get().n,
        limited: db.prepare("SELECT COUNT(*) n FROM ads_ad_issues WHERE approval != 'DISAPPROVED'").get().n,
        broken: db.prepare('SELECT COUNT(*) n FROM ads_urls WHERE ok = 0 AND fails >= 2').get().n,
        urls: db.prepare('SELECT COUNT(*) n FROM ads_urls').get().n,
      },
      updatedAt: db.prepare("SELECT at FROM inventory_meta WHERE kind = 'ads'").get()?.at || null,
    };
  }

  // Gửi Telegram: quảng cáo mới bị từ chối + link lỗi 2 lần liên tiếp
  async function notify(now = Date.now()) {
    const out = [];
    const ads = db.prepare("SELECT * FROM ads_ad_issues WHERE approval = 'DISAPPROVED' AND notified = 0 ORDER BY campaign_name LIMIT 30").all();
    if (ads.length) {
      db.prepare("UPDATE ads_ad_issues SET notified = 1 WHERE approval = 'DISAPPROVED' AND notified = 0").run();
      out.push([`⛔ <b>${ads.length} quảng cáo bị Google TỪ CHỐI — đang không chạy</b>`,
        ...ads.slice(0, 10).map((a) => `• ${esc(a.campaign_name)} › ${esc(a.ad_group_name)}${JSON.parse(a.topics || '[]').length ? `: ${esc(JSON.parse(a.topics).map(topicVi).join(', '))}` : ''}`),
        ads.length > 10 ? `… và ${ads.length - 10} quảng cáo khác` : null,
        'Sửa trong Google Ads → Quảng cáo → cột Trạng thái → xem lý do → sửa và gửi xét duyệt lại.'].filter(Boolean).join('\n'));
    }
    const bad = db.prepare('SELECT * FROM ads_urls WHERE ok = 0 AND fails >= 2 AND notified = 0 ORDER BY ads DESC LIMIT 20').all();
    if (bad.length) {
      db.prepare('UPDATE ads_urls SET notified = 1 WHERE ok = 0 AND fails >= 2 AND notified = 0').run();
      out.push([`🔗 <b>${bad.length} link quảng cáo đang HỎNG — tiền click đang mất trắng</b>`,
        ...bad.slice(0, 8).map((u) => `• ${esc(u.url.slice(0, 120))}\n   ${esc(u.error)} · ${u.ads} quảng cáo (${esc(JSON.parse(u.campaigns || '[]').slice(0, 2).join(', '))})`),
        'Sửa website hoặc tạm dừng các quảng cáo này ngay.'].join('\n'));
    }
    if (send) for (const t of out) await Promise.resolve(send(t + (dashUrl() ? `\n<a href="${esc(dashUrl())}/optimize#suc-khoe">Xem chi tiết</a>` : ''))).catch(() => {});
    return out;
  }

  let busy = null;
  function tick(now = Date.now()) {
    if (busy) return busy;
    busy = (async () => { await checkUrls(now); return notify(now); })().finally(() => { busy = null; });
    return busy;
  }

  return { status, checkUrls, checkOne, notify, tick };
}
