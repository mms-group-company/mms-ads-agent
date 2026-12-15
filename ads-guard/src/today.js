// "Việc cần làm hôm nay": gom mọi thứ cần người xử lý thành 1 danh sách, việc gấp nhất lên đầu.
// Mỗi việc: { key, level: critical|warning|info, title, detail, href, cta, perm, n, loss?, lossKind?, lossNote?, cause? }
//   loss: số tiền (₫, quy về 30 ngày) việc này đang làm mất / đặt vào rủi ro — để xếp "Theo tiền" và "Hôm nay"
//   lossKind: 'loss' (đang mất thật) | 'risk' (tiền đang được tối ưu theo tín hiệu sai) · cause: khóa nguyên nhân chung để gom việc
// Chỉ đọc dữ liệu đã có — không gọi Google, không gửi gì ra ngoài.
import { anomalies } from './api.js';
import { healthSummary } from './monitor.js';
import { wastedTerms } from './terms.js';
import { toRange } from './range.js';

const LEVEL = { critical: 0, warning: 1, info: 2 };
// Link sâu giữ đúng khoảng ngày của số liệu (trang có bộ chọn ngày đọc ?from=&to= / ?range=)
const dayLink = (path, date, hash) => `${path}?from=${date}&to=${date}&cmp=prev${hash ? '#' + hash : ''}`;
const last30 = (href) => { const [p, h] = String(href).split('#'); return `${p}${p.includes('?') ? '&' : '?'}range=last30${h ? '#' + h : ''}`; };
const nf = new Intl.NumberFormat('vi-VN');
const money = (v) => nf.format(Math.round(v || 0)) + ' ₫';
const ago = (ms, now) => {
  const m = Math.max(0, Math.round((now - ms) / 60_000));
  return m < 60 ? `${m} phút` : m < 48 * 60 ? `${Math.round(m / 60)} giờ` : `${Math.round(m / 1440)} ngày`;
};
const SYNC_NAME = { ads_more: 'Google Ads (tệp đối tượng, trang đích)', google_ads: 'Google Ads', google_ads_script: 'Google Ads Script', click_view: 'Từ khóa từng click', ga4: 'Google Analytics 4', search_console: 'Search Console', offline_conversions: 'Đẩy chuyển đổi về Ads', won_leads: 'Đẩy đơn chốt về Ads' };

export function makeToday({ db, budget = null, adHealth = null, adsplus = null, setup = null, useLeads = () => true }) {
  const safe = (f, d) => { try { return f(); } catch { return d; } };

  function list(now = Date.now()) {
    const out = [];
    const add = (x) => out.push({ n: 1, ...x });

    // 1. Quảng cáo bất thường hôm qua (Google Ads)
    // Nhiều chiến dịch cùng "Chuyển đổi giảm" → gộp 1 việc (thường cùng 1 nguyên nhân: tracking / mục tiêu chuyển đổi)
    const an = safe(() => anomalies(db), []), drops = an.filter((a) => /Chuyển đổi giảm/.test(a.msg));
    const dd = (d) => d.split('-').reverse().join('/');
    if (drops.length >= 2) {
      add({ key: 'anomaly', level: drops.some((a) => a.level === 'critical') ? 'critical' : drops[0].level, perm: 'optimize.view', cause: 'conv',
        title: `Chuyển đổi giảm ở ${drops.length} chiến dịch: ${drops.map((a) => `${a.campaign} (${(a.msg.match(/giảm\s*(\d+%)/) || [])[1] || 'giảm'})`).join(', ')} — kiểm tra tracking`,
        detail: `Số liệu ngày ${dd(drops[0].date)}. Nhiều chiến dịch giảm cùng lúc thường do một nguyên nhân chung (thẻ chuyển đổi, mục tiêu chuyển đổi bị đổi), không phải do từng chiến dịch.`,
        loss: drops.reduce((s, a) => s + (a.loss || 0), 0) * 30, lossKind: 'loss', lossNote: 'giá trị chuyển đổi mất nếu kéo dài 30 ngày',
        campaigns: drops.map((a) => a.campaign), date: drops[0].date, href: dayLink('/kpi', drops[0].date, 'vi-sao'), cta: 'Xem nguyên nhân' });
    }
    for (const a of (drops.length >= 2 ? an.filter((x) => !drops.includes(x)) : an)) {
      const why = /CPA|Chuyển đổi giảm/.test(a.msg);
      add({ key: 'anomaly', level: a.level, perm: 'optimize.view', title: `${a.campaign}: ${a.msg}`, detail: `Số liệu ngày ${dd(a.date)} (so với trung bình 7 ngày trước đó)`,
        ...(why ? { cause: 'conv' } : {}), ...(a.loss ? { loss: a.loss * 30, lossKind: 'loss', lossNote: /CPA/.test(a.msg) ? 'chi thêm so với CPA thường, nếu kéo dài 30 ngày' : 'giá trị chuyển đổi mất nếu kéo dài 30 ngày' } : {}),
        campaigns: [a.campaign], date: a.date, href: why ? dayLink('/kpi', a.date, 'vi-sao') : dayLink('/optimize', a.date, 'bien-dong'), cta: why ? 'Xem nguyên nhân' : 'Xem chi tiết' });
    }

    // 2. Website / tracking hỏng
    const h = safe(() => healthSummary(db, now), null);
    if (h) {
      const down = h.sites.filter((s) => !s.up);
      if (h.on && down.length) add({ key: 'site_down', level: 'critical', perm: 'dashboard.view', n: down.length, title: down.length === 1 ? `Website không truy cập được: ${down[0].url}` : `${down.length} trang website không truy cập được`,
        detail: `Lỗi từ ${ago(Math.min(...down.map((s) => s.since || now)), now)} trước. Quảng cáo vẫn tiêu tiền vào trang lỗi.`, href: '/#healthCard', cta: 'Kiểm tra' });
      for (const i of h.issues) add({ key: 'tracking', level: i.level === 'critical' ? 'critical' : 'warning', perm: 'dashboard.view', title: i.title, detail: i.msg, href: '/#healthCard', cta: 'Xem cách sửa',
        ...(/chuyển đổi/i.test(i.title) ? { cause: 'conv' } : {}) });
    }

    // 3. Quảng cáo bị từ chối / link quảng cáo lỗi
    const ah = safe(() => adHealth?.status().counts, null);
    if (ah?.disapproved) add({ key: 'disapproved', level: 'critical', perm: 'optimize.view', n: ah.disapproved, title: `${ah.disapproved} quảng cáo bị Google từ chối`, detail: 'Quảng cáo bị từ chối không chạy. Sửa nội dung rồi gửi duyệt lại.', href: '/optimize#suc-khoe', cta: 'Xem quảng cáo' });
    if (ah?.broken) add({ key: 'broken_url', level: 'critical', perm: 'optimize.view', n: ah.broken, title: `${ah.broken} link quảng cáo đang lỗi`, detail: 'Khách bấm quảng cáo nhưng không vào được trang.', href: '/optimize#suc-khoe', cta: 'Xem link lỗi' });

    // 4. Khách chưa được gọi (30 ngày gần nhất)
    const fresh = safe(() => db.prepare("SELECT COUNT(*) n, MIN(created_at) oldest FROM leads WHERE status = 'new' AND quality != 'spam' AND created_at > ?").get(now - 30 * 86_400_000), { n: 0 });
    if (fresh.n) {
      const late = now - fresh.oldest > 2 * 3_600_000;
      add({ key: 'fresh_leads', level: late ? 'critical' : 'warning', perm: 'leads.view', n: fresh.n, title: `${fresh.n} khách chưa được liên hệ`,
        detail: `Khách chờ lâu nhất: ${ago(fresh.oldest, now)}. Gọi trong 15 phút đầu dễ chốt hơn nhiều lần.`, href: '/leads', cta: 'Gọi khách' });
    }

    // 5. Đề xuất tối ưu chờ duyệt
    const rq = safe(() => db.prepare("SELECT COUNT(*) n, MIN(created_at) oldest FROM rule_actions WHERE status = 'pending'").get(), { n: 0 });
    const rules = rq.n, waitD = rules && rq.oldest ? Math.floor((now - rq.oldest) / 86_400_000) : 0;
    if (rules) add({ key: 'rules', level: 'warning', perm: 'optimize.view', n: rules, title: `${rules} đề xuất tối ưu chờ duyệt${waitD >= 3 ? ` (lâu nhất ${waitD} ngày)` : ''}`,
      detail: waitD >= 3 ? 'Đề xuất để lâu sẽ cũ dần, tiền vẫn tiêu vào chỗ lãng phí. Đọc lý do từng cái rồi Duyệt hoặc Bỏ qua — chuyên gia xử lý trong ngày.' : 'Hệ thống đã phân tích và đề xuất. Duyệt thì Google Ads tự áp dụng.', href: '/optimize#quy-tac', cta: 'Duyệt' });

    // 6. Ngân sách tháng lệch kế hoạch
    // 6b. Ngân sách ngày cộng lại vượt xa kế hoạch tháng: không có "trần" — chỉ một ngày tăng đột biến là vượt kế hoạch.
    //     Cùng lúc vượt kế hoạch tháng → gộp thành 1 việc (cùng một nguyên nhân: ngân sách ngày đặt quá cao)
    const pace = safe(() => budget?.pacing(now), null);
    const perDay = pace?.plan?.monthly && pace.daysInMonth ? pace.plan.monthly / pace.daysInMonth : 0;
    const noCap = perDay && pace.dailyBudgets > perDay * 3;
    const capText = noCap ? `Ngân sách ngày các chiến dịch cộng lại ${money(pace.dailyBudgets)} — gấp ${Math.round(pace.dailyBudgets / perDay)} lần mức kế hoạch (${money(perDay)}/ngày), Google được phép tiêu tới mức đó mỗi ngày (có ngày gấp đôi).` : '';
    if (pace && (pace.status === 'over' || pace.status === 'under')) add({ key: 'budget', level: pace.status === 'over' ? 'warning' : 'info', perm: 'optimize.view',
      title: pace.status === 'over' ? `Dự kiến chi ${money(pace.forecast)} tháng này, vượt kế hoạch ${money(pace.plan?.monthly)} khoảng ${money(pace.diff)}` : `Dự kiến chi ${money(pace.forecast)} tháng này, thấp hơn kế hoạch ${money(pace.plan?.monthly)} khoảng ${money(-pace.diff)}`,
      detail: [pace.advice, pace.status === 'over' && noCap ? `${capText} Nên đặt "Trần chi tiêu cả tài khoản/ngày" ở Tối ưu → Quy tắc để chặn ngày tiêu đột biến.` : ''].filter(Boolean).join(' '),
      ...(pace.status === 'over' ? { loss: pace.diff, lossKind: 'loss', lossNote: 'vượt kế hoạch tháng này' } : {}), cause: 'budget',
      href: '/optimize#ngan-sach', cta: 'Chỉnh ngân sách' });
    else if (noCap) add({ key: 'budget_cap', level: 'warning', perm: 'optimize.view', cause: 'budget',
      title: `Ngân sách ngày các chiến dịch cộng lại ${money(pace.dailyBudgets)} — gấp ${Math.round(pace.dailyBudgets / perDay)} lần mức kế hoạch (${money(perDay)}/ngày)`,
      detail: `Google được phép tiêu tới ${money(pace.dailyBudgets)} mỗi ngày (và có ngày gấp đôi). Đặt "Trần chi tiêu cả tài khoản/ngày" ở quy tắc Tiêu vượt ngân sách ngày, hoặc hạ ngân sách ngày các chiến dịch cho sát kế hoạch.`,
      href: '/optimize#quy-tac', cta: 'Đặt trần chi tiêu' });

    // 7. IP nghi click ảo chờ duyệt
    const flags = safe(() => db.prepare("SELECT COUNT(*) n FROM ip_flags WHERE status = 'pending'").get().n, 0);
    if (flags) add({ key: 'ip_flags', level: 'warning', perm: 'dashboard.view', n: flags, title: `${flags} IP nghi click ảo chờ duyệt`, detail: 'Duyệt để chặn trên Google Ads, hoặc bỏ qua nếu là khách thật.', href: '/#flagsCard', cta: 'Duyệt IP' });

    // 8. Cụm từ tìm kiếm lãng phí
    const w = safe(() => wastedTerms(db, 30), null);
    if (w?.terms?.length && w.totalWasted > 0) add({ key: 'waste', level: 'info', perm: 'dashboard.view', n: w.terms.length, title: `${w.terms.length} cụm từ tìm kiếm tốn ${money(w.totalWasted)} mà không ra khách`,
      detail: 'Thêm làm từ khóa phủ định để ngừng trả tiền cho các lượt tìm này.', loss: w.totalWasted, lossKind: 'loss', lossNote: 'tiền vào cụm từ không ra khách / 30 ngày', href: '/#wasteCard', cta: 'Phủ định' });

    // 9. Điểm chất lượng tụt
    const qs = safe(() => adsplus?.qsDrops() || [], []);
    if (qs.length) add({ key: 'qs_drop', level: 'info', perm: 'optimize.view', n: qs.length, title: `${qs.length} từ khóa bị tụt Điểm chất lượng`, detail: 'Điểm thấp làm giá mỗi click cao hơn. Xem gợi ý sửa từng từ khóa.', href: '/adsplus#qs', cta: 'Xem từ khóa' });

    // 10. Đồng bộ dữ liệu lỗi (lần chạy gần nhất của mỗi nguồn, trong 3 ngày)
    const syncs = safe(() => db.prepare(`SELECT s.source, s.message, s.at FROM sync_log s JOIN (SELECT source, MAX(id) id FROM sync_log GROUP BY source) m ON m.id = s.id
      WHERE s.ok = 0 AND s.at > ?`).all(now - 3 * 86_400_000), []);
    if (syncs.length) {
      // Lỗi kỹ thuật → câu dễ hiểu; 429 (hết lượt gọi Google Ads API) tự hết, không cần làm gì
      const plain = (m) => {
        const t = String(m || ''), q = t.match(/429|RESOURCE_EXHAUSTED|Too many requests/i), sec = Number((t.match(/Retry in (\d+) seconds/i) || [])[1]);
        if (q) return { quota: true, text: `Google Ads tạm giới hạn số lần lấy dữ liệu (hết lượt gọi API trong ngày)${sec ? `, tự thử lại sau khoảng ${sec >= 3600 ? Math.round(sec / 3600) + ' giờ' : Math.ceil(sec / 60) + ' phút'}` : ''}. Số liệu chính vẫn cập nhật; không cần làm gì.` };
        if (/invalid_grant|unauthorized|401|403/i.test(t)) return { text: 'Quyền truy cập Google đã hết hạn hoặc bị thu hồi — đăng nhập Google lại ở Kết nối.' };
        return { text: t.slice(0, 200) };
      };
      const p0 = plain(syncs[0].message), allQuota = syncs.every((x) => plain(x.message).quota);
      add({ key: 'sync', level: allQuota ? 'info' : 'warning', perm: 'settings', n: syncs.length,
        title: `${allQuota ? 'Tạm chưa lấy được' : 'Không lấy được'} dữ liệu: ${syncs.map((s) => SYNC_NAME[s.source] || s.source).join(', ')}`,
        detail: p0.text, href: allQuota ? '/status' : '/start', cta: allQuota ? 'Xem trạng thái' : 'Mở Kết nối' });
    }

    // 11. Chuyển đổi không đẩy được về Google Ads (7 ngày) → Google tối ưu sai vì thiếu số
    const upErr = safe(() => db.prepare("SELECT COUNT(*) n, MAX(upload_error) e FROM conversions WHERE uploaded_to_ads = -1 AND created_at > ?").get(now - 7 * 86_400_000), null);
    if (upErr?.n) {
      const okN = safe(() => db.prepare('SELECT COUNT(*) n FROM conversions WHERE uploaded_to_ads = 1 AND created_at > ?').get(now - 7 * 86_400_000).n, 0);
      const dm = /Data Manager|limited to existing users/i.test(upErr.e || '');
      add({ key: 'conv_upload', level: okN ? 'warning' : 'critical', perm: 'dashboard.view', n: upErr.n, title: okN ? `${upErr.n} chuyển đổi không đẩy được về Google Ads` : `Không đẩy được chuyển đổi nào về Google Ads (${upErr.n} lỗi / 7 ngày)`,
        detail: dm ? 'Google bắt buộc dùng Data Manager API cho tài khoản mới. Ads Guard đã tự chuyển sang — chỉ cần vào Kết nối → "Đăng nhập Google lại" để cấp thêm quyền Data Manager (nếu Google báo chưa bật API thì bấm Bật API). Các chuyển đổi lỗi sẽ tự gửi lại.'
          : `Google Ads thiếu số này nên tối ưu sai. Lỗi: ${String(upErr.e || '').slice(0, 160)}`, href: dm ? '/connect' : '/conversions?upload=error', cta: dm ? 'Đăng nhập Google lại' : 'Xem danh sách' });
    }

    // 12–16. Kiểm tra kiểu chuyên gia (người mới hay bỏ sót)
    for (const x of safe(() => expert(now), [])) add(x);
    for (const f of sources) for (const x of safe(() => f(now) || [], [])) add(x);

    return out.sort((a, b) => LEVEL[a.level] - LEVEL[b.level]);
  }

  // Những lỗi chuyên gia nhìn số là thấy, người mới thường không để ý
  function expert(now) {
    const out = [], from30 = new Date(now + 7 * 3_600_000 - 30 * 86_400_000).toISOString().slice(0, 10), t30 = now - 30 * 86_400_000;
    const ads = safe(() => db.prepare('SELECT COALESCE(SUM(cost),0) cost, COALESCE(SUM(conversions),0) conv, COALESCE(SUM(clicks),0) clicks FROM ads_daily WHERE date >= ?').get(from30), null);
    const web = safe(() => db.prepare("SELECT COUNT(*) n FROM conversions WHERE created_at >= ? AND suspicious = 0 AND gclid IS NOT NULL AND gclid != ''").get(t30).n, 0);
    // 12. Google đếm chuyển đổi gấp nhiều lần liên hệ thật → CPA đang nhìn là ảo, Google tối ưu theo hành động phụ
    if (ads && ads.cost > 0 && web >= 5 && ads.conv >= web * 3 && ads.conv - web >= 20) {
      out.push({ key: 'conv_inflated', level: 'critical', perm: 'dashboard.view', title: `Google báo ${nf.format(Math.round(ads.conv))} chuyển đổi nhưng website chỉ có ${web} liên hệ từ quảng cáo`,
        detail: `CPA Google báo ${money(ads.cost / ads.conv)} — chi phí thật mỗi liên hệ ≈ ${money(ads.cost / web)}. Thường do đặt "xem chỉ đường", "ghé website", "tương tác khác" làm chuyển đổi CHÍNH → Google tối ưu để có những hành động đó chứ không phải khách liên hệ. Cách sửa: Ads nâng cao → Chẩn đoán chuyển đổi → bấm "Đổi thành Hành động phụ" cho các hành động đó (hoặc tự làm trong Google Ads → Mục tiêu → Chuyển đổi); chỉ giữ form / gọi / Zalo và chuyển đổi Ads Guard đẩy về là "Chính".`,
        loss: Math.round(ads.cost), lossKind: 'risk', lossNote: 'chi tiêu 30 ngày đang được Google tối ưu theo chuyển đổi phụ', cause: 'conv-goal',
        href: last30('/measure#doi-chieu'), cta: 'Sửa bằng 1 nút' });
    }
    // 12b. Google đếm gấp nhiều lần KHÁCH THẬT (dù khớp lượt bấm trên web): Smart Bidding học từ lượt bấm Zalo / gọi chứ không từ khách
    const leads30 = safe(() => db.prepare("SELECT COUNT(*) n FROM leads WHERE created_at >= ? AND quality IN ('ok','suspect') AND status != 'junk'").get(t30).n, 0);
    // Chỉ khi bật "Dùng số liệu khách hàng (lead)": trạng thái khách chưa đầy đủ thì số khách thật không đáng tin để kết luận
    if (useLeads() && ads && ads.cost > 0 && leads30 >= 1 && ads.conv >= 20 && ads.conv >= leads30 * 5 && !out.some((x) => x.key === 'conv_inflated')) {
      out.push({ key: 'conv_vs_leads', level: 'critical', perm: 'dashboard.view', title: `Google đếm ${nf.format(Math.round(ads.conv))} chuyển đổi nhưng chỉ có ${leads30} khách thật trong 30 ngày (gấp ${Math.round(ads.conv / leads30)} lần)`,
        detail: `CPA Google báo ${money(ads.cost / ads.conv)}, chi phí thật mỗi khách ≈ ${money(ads.cost / leads30)}. Lượt bấm Zalo / gọi đang được tính là chuyển đổi CHÍNH nên Smart Bidding tìm người hay bấm, không tìm người mua. Cách sửa: đặt các lượt bấm làm chuyển đổi PHỤ; bật Giá trị chuyển đổi theo chất lượng lead (Chuyển đổi → Giá trị) và gửi Đơn chốt về Google Ads (Cài đặt) để Google học theo khách thật.`,
        loss: Math.round(ads.cost), lossKind: 'risk', lossNote: 'chi tiêu 30 ngày Smart Bidding đang tối ưu theo lượt bấm, không theo khách', cause: 'conv-goal',
        href: last30('/convert#gia-tri'), cta: 'Bật giá trị theo chất lượng' });
    }
    // 13. Lợi nhuận nhập vào có vẻ sai → mọi đánh giá CPA tối đa đều lệch
    const C = safe(() => setup?.calc(), null);
    const realCpl = web >= 5 ? ads.cost / web : null;
    if (C?.profit && C.maxCpa > 0 && realCpl && realCpl > C.maxCpa * 5) {
      out.push({ key: 'profit_check', level: 'warning', perm: 'optimize.view', title: `CPA tối đa chịu được chỉ ${money(C.maxCpa)} — thấp hơn ${Math.round(realCpl / C.maxCpa)} lần chi phí thật mỗi liên hệ`,
        detail: `Tính từ lợi nhuận ${money(C.profit)}/đơn × tỉ lệ chốt ${Math.round(C.close * 100)}%. Nếu đúng thì mọi chiến dịch đang lỗ nặng; nhiều khả năng nhập nhầm lợi nhuận (vd. thiếu số 0). Kiểm tra lại ở Hồ sơ — mọi đánh giá "tốt / lỗ", lộ trình giá thầu đều dựa trên số này.`,
        href: '/setup#budget', cta: 'Sửa hồ sơ' });
    }
    // 14. Chiến dịch bị chặn bởi giới hạn giá thầu / ngân sách
    const L = safe(() => setup?.learning().items || [], []);
    const ceil = L.filter((x) => x.status === 'LIMITED_BY_CPC_BID_CEILING');
    if (ceil.length) out.push({ key: 'bid_ceiling', level: 'warning', perm: 'optimize.view', n: ceil.length, title: `${ceil.length} chiến dịch bị chặn bởi giới hạn giá thầu CPC tối đa`,
      detail: `${ceil.map((x) => x.name).join(', ')}. Giới hạn này khiến Google không đấu giá được lượt tìm tốt → mất khách. Nếu CPA đang ổn: trong Google Ads → Công cụ → Ngân sách và giá thầu → Chiến lược giá thầu, nâng "Giới hạn giá thầu tối đa" 20–30% hoặc bỏ giới hạn.`, href: '/campaigns', cta: 'Xem chiến dịch' });
    // 15. Có liên hệ từ quảng cáo nhưng không có khách nào gắn với chiến dịch → không biết chiến dịch nào ra đơn
    const adLeads = safe(() => db.prepare("SELECT COUNT(*) n FROM leads WHERE created_at >= ? AND gclid IS NOT NULL AND gclid != ''").get(t30).n, 0);
    if (useLeads() && web >= 15 && adLeads < web * 0.1) out.push({ key: 'lead_link', level: 'info', perm: 'leads.view', title: `${web} liên hệ từ quảng cáo nhưng chỉ ${adLeads} khách được ghi nhận theo chiến dịch`,
      detail: 'Phần lớn khách bấm gọi / Zalo không để lại thông tin → không biết chiến dịch nào ra đơn thật, không đẩy được "đơn chốt" về Google. Nên: sau mỗi cuộc gọi / Zalo, mở Danh sách chuyển đổi, bấm vào lượt đó → nhập tên + SĐT → Tạo khách; khi chốt đơn thì cập nhật trạng thái ở trang Khách hàng.',
      href: '/conversions', cta: 'Mở danh sách' });
    // 16. Trang đích chậm
    const lp = safe(() => setup?.lastLanding?.() || null, null);
    const slow = (lp?.pages || []).filter((x) => (x.issues || []).some((i) => /chậm/i.test(i)));
    if (slow.length) out.push({ key: 'lp_slow', level: 'info', perm: 'optimize.view', n: slow.length, title: `Trang đích phản hồi chậm: ${slow[0].url}`,
      detail: `${slow[0].issues.find((i) => /chậm/i.test(i))}. Mỗi giây chậm thêm làm mất khách và tăng giá click (điểm chất lượng). Nhờ bên làm web bật cache / CDN, nén ảnh.`, href: '/setup#landing', cta: 'Xem trang đích' });
    return out;
  }

  // Số liệu theo ngày cho đường xu hướng nhỏ ở 4 ô chính
  function trend(range) {
    const R = toRange(range);
    const cost = new Map(db.prepare('SELECT date, SUM(cost) c FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY date').all(R.from, R.to).map((r) => [r.date, r.c]));
    const lead = new Map(db.prepare(`SELECT date(created_at/1000, 'unixepoch', '+7 hours') d,
        SUM(CASE WHEN quality IN ('ok','suspect') AND status != 'junk' THEN 1 ELSE 0 END) valid,
        SUM(CASE WHEN gclid IS NOT NULL AND quality IN ('ok','suspect') AND status != 'junk' THEN 1 ELSE 0 END) ads,
        COALESCE(SUM(CASE WHEN status = 'won' THEN value ELSE 0 END), 0) revenue
      FROM leads WHERE created_at BETWEEN ? AND ? GROUP BY d`).all(R.since, R.until).map((r) => [r.d, r]));
    const days = [];
    for (let t = Date.parse(R.from + 'T00:00:00Z'); t <= Date.parse(R.to + 'T00:00:00Z') && days.length < 400; t += 86_400_000) {
      const d = new Date(t).toISOString().slice(0, 10), l = lead.get(d) || {};
      days.push({ date: d, cost: Math.round(cost.get(d) || 0), leads: l.valid || 0, adsLeads: l.ads || 0, revenue: l.revenue || 0 });
    }
    return days;
  }

  // Nguồn việc khác (hộp liên hệ, cảnh báo mất đo lường…) gắn thêm từ workspace
  const sources = [];
  const addSource = (fn) => { sources.push(fn); };
  return { list, trend, addSource };
}
