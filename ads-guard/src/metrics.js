// Từ điển chỉ số dùng chung: MỘT tên, MỘT công thức cho mỗi chỉ số trên mọi trang (Tổng quan, Khách liên hệ,
// Chỉ số chính, Điều hành, MCP). Trước đây cùng "chi phí / khách" có 4 tên và 4 cách tính khác nhau → người xem
// không biết số nào đúng. Server gửi bảng này vào window.AG.metrics; giao diện lấy tên + giải thích từ đây.
//
// Quy ước chung (áp dụng cho mọi chỉ số chia theo khách / đơn / doanh thu):
//   - Chi phí chỉ tính từ ngày bắt đầu ghi nhận khách (src/tracking.js): trước ngày đó chưa đo được khách.
//   - "Khách hợp lệ" = lead chất lượng Tốt hoặc Nghi ngờ, chưa bị đánh Rác.
//   - Số Google Ads tự đếm (Chuyển đổi, CPA Google) KHÔNG phải khách thật: luôn ghi rõ "theo Google".

const TRACK = 'Chi phí chỉ tính từ ngày bắt đầu ghi nhận khách.';

export const METRIC_DEFS = {
  cpl_ads: {
    label: 'Chi phí / khách từ Google Ads',
    formula: 'Chi phí Google Ads ÷ Khách hợp lệ đến từ Google Ads (có GCLID)',
    note: TRACK,
  },
  cpl_all: {
    label: 'Chi phí / khách (mọi nguồn)',
    formula: 'Chi phí Google Ads ÷ Khách hợp lệ từ mọi nguồn (gồm cả SEO, gọi thẳng, Zalo…)',
    note: `${TRACK} Luôn thấp hơn hoặc bằng chi phí / khách từ Google Ads vì mẫu số gồm cả khách không qua quảng cáo.`,
  },
  roas_ads: {
    label: 'ROAS Google Ads',
    formula: 'Doanh thu chốt từ khách đến qua Google Ads ÷ Chi phí Google Ads',
    note: TRACK,
  },
  roas_all: {
    label: 'ROAS tổng',
    formula: 'Doanh thu chốt mọi nguồn ÷ Chi phí Google Ads',
    note: TRACK,
  },
  roas_mix: {
    label: 'ROAS toàn kênh',
    formula: 'Doanh thu chốt mọi nguồn ÷ Chi quảng cáo mọi kênh (Google + Facebook + TikTok + kênh nhập file)',
    note: 'Chỉ hiện khi có chi phí kênh ngoài Google (kết nối Facebook / TikTok ở trang Website → Đa kênh, hoặc nhập file CSV). Kỳ: từ đầu tháng đến hôm nay.',
  },
  conv_google: {
    label: 'Chuyển đổi (theo Google)',
    formula: 'Số chuyển đổi Google Ads tự đếm — có thể đếm trùng, gồm cả hành động phụ',
    note: 'Không phải số khách thật. So với cột Khách thật để biết Google đếm lệch bao nhiêu.',
  },
  cpa_google: {
    label: 'CPA (theo Google)',
    formula: 'Chi phí Google Ads ÷ Chuyển đổi Google Ads tự đếm',
    note: 'Thường thấp hơn chi phí / khách thật khi Google đếm cả hành động phụ.',
  },
  leads_real: {
    label: 'Khách thật',
    formula: 'Khách hợp lệ ghi nhận trên website / tổng đài / Zalo, gắn về chiến dịch qua GCLID hoặc UTM',
    note: 'Khách chưa gắn được chiến dịch không nằm trong cột này.',
  },
};

// Google đếm gấp bao nhiêu lần khách thật thì coi là lệch (giống ngưỡng "Google đếm / khách thật" ở Chỉ số chính)
export const CONV_GAP_MAX = 1.4;

// Chuỗi giải thích đầy đủ (dùng cho title của dấu ?)
export const metricHelp = (key) => {
  const d = METRIC_DEFS[key];
  return d ? `${d.label} = ${d.formula}.${d.note ? ' ' + d.note : ''}` : '';
};

// Khách thật theo chiến dịch Google Ads trong khoảng r (đối tượng range có from/to/since/until như leads.stats nhận).
// Trả Map tên chiến dịch → { leads, won, revenue, trackedCost, cpl, roas, gap }.
// - Khách gắn chiến dịch qua gclid_map (tên chiến dịch thật) hoặc utm_campaign.
// - Chi phí dùng để chia: từ ngày bắt đầu ghi nhận khách (trackedCostBy).
// - gap = chuyển đổi Google ÷ khách thật (null khi chưa đủ 3 khách để so).
export function realByCampaign({ leadsRows = [], campaigns = [], trackedBy = new Map() }) {
  const by = new Map();
  for (const r of leadsRows) {
    const name = r.campaign;
    if (!name) continue;
    const x = by.get(name) || { leads: 0, won: 0, revenue: 0 };
    x.leads += r.valid || 0; x.won += r.won || 0; x.revenue += r.revenue || 0;
    by.set(name, x);
  }
  const out = new Map();
  for (const c of campaigns) {
    const name = c.campaign_name;
    const x = by.get(name) || { leads: 0, won: 0, revenue: 0 };
    const tc = trackedBy.get(name) || 0;
    out.set(name, {
      ...x, trackedCost: tc,
      cpl: x.leads && tc ? tc / x.leads : null,
      roas: tc && x.revenue ? x.revenue / tc : null,
      gap: x.leads >= 3 && c.conversions ? c.conversions / x.leads : null,
    });
  }
  return out;
}
