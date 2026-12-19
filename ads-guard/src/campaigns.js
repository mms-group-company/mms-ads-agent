// 📋 Quản lý chiến dịch + AI tối ưu từng chiến dịch.
//  - Bảng tất cả chiến dịch: chi phí, click, chuyển đổi, CPA, lead thật, đơn chốt, tỷ lệ hiển thị, mức dùng ngân sách, đánh giá (tốt / theo dõi / lỗ)
//  - Chi tiết 1 chiến dịch: theo ngày, thiết bị, cụm từ tìm kiếm tốn tiền / ra đơn, từ khóa ra lead, giờ ra lead
//  - Thao tác: tạm dừng / bật / đổi ngân sách (qua hàng chờ thực hiện chung — Google Ads API hoặc Script, ghi nhật ký)
//  - AI tối ưu: Claude đọc số liệu TỔNG HỢP của chiến dịch (không có tên / SĐT / IP khách) → chẩn đoán + đề xuất cụ thể,
//    mỗi đề xuất có nút "Áp dụng" (chỉ chạy khi người dùng bấm xác nhận; có giới hạn an toàn)
import { FLAG_JOIN } from './fraud.js';
import { config, enabled } from './config.js';
import { claudeJson, estimateUsd, AI_MODEL } from './ai.js';
import { KIND_LABEL } from './rules.js';
import { canApprove, levelText } from './approvals.js';
import { negMatcher } from './analytics.js';
import { trackedCostBy } from './tracking.js';

const DAY = 86400_000;
const vnDate = (ms = Date.now()) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const r0 = (x) => (x == null || !Number.isFinite(Number(x)) ? null : Math.round(Number(x)));
const r1 = (x) => (x == null || !Number.isFinite(Number(x)) ? null : Math.round(Number(x) * 10) / 10);
const p1 = (x) => (x == null || !Number.isFinite(Number(x)) ? null : Math.round(Number(x) * 1000) / 10);
const clean = (s, n = 200) => String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, n);
const money = (v) => `${Math.round(v || 0).toLocaleString('vi')} ₫`;

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['headline', 'diagnosis', 'proposals', 'watch'],
  properties: {
    headline: { type: 'string', description: 'Một câu kết luận quan trọng nhất về chiến dịch' },
    diagnosis: { type: 'array', items: { type: 'string' }, description: '2-5 nhận định có số liệu: chiến dịch đang tốt/xấu ở đâu, vì sao' },
    proposals: {
      type: 'array', description: '2-6 đề xuất, xếp theo tác động tới tiền / số khách',
      items: {
        type: 'object', additionalProperties: false, required: ['type', 'priority', 'title', 'why', 'how', 'impact', 'amount', 'terms', 'keywords'],
        properties: {
          type: { type: 'string', enum: ['budget', 'pause', 'enable', 'negative', 'add_keyword', 'manual'], description: 'budget = đổi ngân sách/ngày; pause/enable = tạm dừng/bật chiến dịch; negative = thêm từ phủ định; add_keyword = thêm từ khóa vào nhóm; manual = việc người dùng tự làm (trang đích, quảng cáo, giá thầu…)' },
          priority: { type: 'string', enum: ['cao', 'trung bình', 'thấp'] },
          title: { type: 'string', description: 'Việc cần làm, bắt đầu bằng động từ' },
          why: { type: 'string', description: 'Lý do dựa trên số liệu cụ thể' },
          how: { type: 'string', description: 'Các bước cụ thể (với manual) hoặc giải thích ngắn' },
          impact: { type: 'string', description: 'Tác động dự kiến, ước lượng thận trọng' },
          amount: { type: 'integer', description: 'Chỉ với budget: ngân sách/ngày mới (VND). Các loại khác: 0' },
          terms: { type: 'array', description: 'Chỉ với negative: danh sách từ phủ định', items: { type: 'object', additionalProperties: false, required: ['text', 'match'],
            properties: { text: { type: 'string' }, match: { type: 'string', enum: ['EXACT', 'PHRASE'] } } } },
          keywords: { type: 'array', description: 'Chỉ với add_keyword: từ khóa thêm vào nhóm (ad_group_id lấy từ dữ liệu ad_groups)', items: { type: 'object', additionalProperties: false, required: ['ad_group_id', 'text', 'match'],
            properties: { ad_group_id: { type: 'string' }, text: { type: 'string' }, match: { type: 'string', enum: ['EXACT', 'PHRASE'] } } } },
        },
      },
    },
    watch: { type: 'array', items: { type: 'string' }, description: '0-3 điều cần theo dõi thêm' },
  },
};
const SYSTEM = `Bạn là chuyên gia tối ưu Google Ads cho doanh nghiệp nhỏ tại Việt Nam, làm việc trong hệ thống Ads Guard.
Bạn nhận số liệu TỔNG HỢP của 1 chiến dịch (kỳ hiện tại so với kỳ trước, theo ngày, thiết bị, cụm từ tìm kiếm, từ khóa, giờ, click nghi ảo, lead thật, mục tiêu CPA) và trả về chẩn đoán + đề xuất.

Yêu cầu:
- Tiếng Việt, ngắn gọn, dễ hiểu cho người không chuyên. Tiền là VND. Mỗi nhận định / đề xuất phải dẫn số cụ thể có trong dữ liệu. Không bịa số.
- CPA = chi phí ÷ chuyển đổi Google (cpa). Chi phí / lead thật (cost_per_lead) = chi phí ÷ lead thật — là chỉ số KHÁC, không gọi nó là CPA. So CPA với target (max_cpa / target_cpa) nếu có, nếu không thì với CPA trung bình tài khoản (account_cpa_30d). Dùng lead thật (leads_valid, won) để kiểm tra chuyển đổi Google có đúng không (chênh nhiều = đo lường sai / trùng).
- Đề xuất có thể THỰC HIỆN NGAY dùng type budget / pause / enable / negative / add_keyword với tham số đầy đủ; còn lại dùng manual và ghi rõ các bước trong how.
- negative: chỉ chọn cụm từ có trong search_terms, tốn tiền mà 0 chuyển đổi và rõ ràng không phải khách mua; KHÔNG phủ định từ đang ra chuyển đổi hoặc trùng từ khóa chính. Tối đa 15 từ.
- add_keyword: chỉ thêm cụm từ đang ra chuyển đổi mà chưa có trong keywords; ad_group_id phải lấy từ ad_groups.
- budget: thay đổi tối đa ±30% so với ngân sách hiện tại; chỉ tăng khi CPA tốt và bị mất hiển thị do ngân sách (budget_lost_pct cao); giảm khi lỗ.
- pause: chỉ khi chiến dịch lỗ rõ ràng và đủ dữ liệu (chi ≥ 2 lần CPA mục tiêu mà 0 lead thật). Nếu chiến dịch đang trong giai đoạn học (learning), hạn chế đổi lớn — nói rõ.
- Dữ liệu ít (ít click / chuyển đổi) thì nói rõ, đề xuất thu thập thêm thay vì kết luận vội.
- Ước lượng tác động thận trọng ("khoảng", "có thể").`;

export function makeCampaigns({ db, settings, rules, actions, setup = null, fetchImpl = (...a) => fetch(...a), apiUrl, now = () => Date.now() }) {
  const useLeads = () => settings?.get?.('leads.use') === '1';
  db.exec(`CREATE TABLE IF NOT EXISTS ai_campaign (
      id INTEGER PRIMARY KEY AUTOINCREMENT, campaign_id TEXT, campaign_name TEXT, created_at INTEGER, days INTEGER, out TEXT, applied TEXT DEFAULT '{}',
      model TEXT, input_tokens INTEGER DEFAULT 0, output_tokens INTEGER DEFAULT 0, error TEXT);
    CREATE INDEX IF NOT EXISTS idx_ai_campaign ON ai_campaign(campaign_id, id);`);
  const apiKey = () => config.ai?.apiKey || '';
  const range = (days, end = now()) => [vnDate(end - days * DAY), vnDate(end - DAY)];
  const tsRange = (days, end = now()) => [Date.parse(vnDate(end - days * DAY) + 'T00:00:00+07:00'), Date.parse(vnDate(end) + 'T00:00:00+07:00')];
  const has = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
  const bad = () => `(s.fraud_score >= ${Number(config.fraudThreshold) || 60} OR f.ip IS NOT NULL)`;

  function targets() {
    let C = null; try { C = setup?.calc(); } catch { /* chưa có hồ sơ */ }
    const t = db.prepare('SELECT SUM(cost) c, SUM(conversions) v FROM ads_daily WHERE date >= ?').get(vnDate(now() - 29 * DAY)); // 30 ngày tính cả hôm nay
    return { max_cpa: C?.profit ? C.maxCpa : null, target_cpa: C?.profit ? C.targetCpa : null, account_cpa_30d: t.v ? r0(t.c / t.v) : null };
  }
  function verdict(c, T) {
    const ref = T.max_cpa || (T.account_cpa_30d ? T.account_cpa_30d * 1.5 : null);
    if (c.status && c.status !== 'ENABLED') return { level: 'muted', text: 'Đang tạm dừng' };
    if (c.cost < 1) return { level: 'muted', text: 'Chưa chi tiêu' };
    // CPA = chi phí ÷ chuyển đổi Google (cùng gốc với mức so sánh). Chỉ khi Google chưa ghi chuyển đổi mới dùng chi phí ÷ lead thật.
    const byConv = c.conversions > 0, res = byConv ? c.conversions : useLeads() ? c.leads_valid : 0;
    if (!res) return ref && c.cost >= ref * 2 ? { level: 'bad', text: `Chi ${money(c.cost)} chưa ra khách` } : { level: 'info', text: 'Chưa đủ dữ liệu' };
    const cpa = c.cost / res, label = byConv ? 'CPA' : 'Chi phí / lead';
    if (ref && cpa > ref) return { level: 'bad', text: `${label} ${money(cpa)} cao hơn mức chịu được (${money(ref)})` };
    if (T.target_cpa && cpa <= T.target_cpa) return { level: 'ok', text: 'Tốt' };
    if (!T.target_cpa && T.account_cpa_30d && cpa <= T.account_cpa_30d) return { level: 'ok', text: 'Tốt hơn trung bình' };
    return { level: 'warn', text: 'Theo dõi' };
  }

  // ---------- Danh sách ----------
  function list({ days = 30 } = {}) {
    days = Math.max(1, Math.min(90, Number(days) || 30));
    const [a, b] = range(days), [pa, pb] = range(days, now() - days * DAY), [t0, t1] = tsRange(days);
    const agg = (x, y) => new Map(db.prepare(`SELECT campaign_id, MAX(campaign_name) name, MAX(channel) channel, SUM(cost) cost, SUM(clicks) clicks, SUM(impressions) imp,
      SUM(conversions) conv, SUM(conv_value) value, COUNT(DISTINCT date) d FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY campaign_id`).all(x, y).map((r) => [r.campaign_id, r]));
    const cur = agg(a, b), prev = agg(pa, pb);
    const tcost = trackedCostBy(db, a, b, 'campaign_id'); // chi phí từ ngày bắt đầu ghi nhận khách → chi phí / lead thật
    const last = new Map(db.prepare('SELECT campaign_id, status, budget, campaign_name, channel, date FROM ads_daily d WHERE date = (SELECT MAX(date) FROM ads_daily x WHERE x.campaign_id = d.campaign_id)').all().map((r) => [r.campaign_id, r]));
    const leads = new Map(db.prepare(`SELECT m.campaign_id, SUM(CASE WHEN l.quality IN ('ok','suspect') AND l.status != 'junk' THEN 1 ELSE 0 END) ok,
      SUM(l.status = 'won') won, COALESCE(SUM(CASE WHEN l.status = 'won' THEN l.value END), 0) rev FROM leads l JOIN gclid_map m ON m.gclid = l.gclid
      WHERE l.created_at >= ? AND l.created_at < ? GROUP BY m.campaign_id`).all(t0, t1).map((r) => [r.campaign_id, r]));
    const is = has('ads_is_daily') ? new Map(db.prepare(`SELECT campaign_id, SUM(search_is * impressions) / NULLIF(SUM(impressions), 0) is_, SUM(budget_lost * impressions) / NULLIF(SUM(impressions), 0) bl,
      SUM(rank_lost * impressions) / NULLIF(SUM(impressions), 0) rl FROM ads_is_daily WHERE date BETWEEN ? AND ? GROUP BY campaign_id`).all(a, b).map((r) => [r.campaign_id, r])) : new Map();
    const pend = new Map(db.prepare("SELECT campaign_id, COUNT(*) n FROM rule_actions WHERE status IN ('pending','approved') GROUP BY campaign_id").all().map((r) => [r.campaign_id, r.n]));
    const lastAi = new Map(db.prepare('SELECT campaign_id, MAX(created_at) at FROM ai_campaign WHERE error IS NULL GROUP BY campaign_id').all().map((r) => [r.campaign_id, r.at]));
    const T = targets(), ids = new Set([...cur.keys(), ...[...last.values()].filter((x) => x.status === 'ENABLED' || (x.status === 'PAUSED' && x.date >= range(90)[0])).map((x) => x.campaign_id)]);
    const items = [...ids].map((id) => {
      const c = cur.get(id) || {}, p = prev.get(id), L = last.get(id) || {}, l = leads.get(id) || {}, s = is.get(id);
      const row = { id, name: c.name || L.campaign_name || id, type: c.channel || L.channel || '', status: L.status || '', budget: r0(L.budget) || 0,
        cost: r0(c.cost) || 0, clicks: c.clicks || 0, impressions: c.imp || 0, conversions: r1(c.conv) || 0, value: r0(c.value) || 0,
        ctr: c.imp ? c.clicks / c.imp : null, cpc: c.clicks ? r0(c.cost / c.clicks) : null, cpa: c.conv ? r0(c.cost / c.conv) : null,
        leads_valid: l.ok || 0, won: l.won || 0, revenue: r0(l.rev) || 0, cost_per_lead: l.ok && tcost.get(id) ? r0(tcost.get(id) / l.ok) : null,
        budget_use: L.budget && c.d ? c.cost / c.d / L.budget : null, search_is: s?.is_ ?? null, budget_lost: s?.bl ?? null, rank_lost: s?.rl ?? null,
        prev: p ? { cost: r0(p.cost), conversions: r1(p.conv), cpa: p.conv ? r0(p.cost / p.conv) : null } : null, pending: pend.get(id) || 0, aiAt: lastAi.get(id) || null };
      return { ...row, verdict: verdict(row, T) };
    }).sort((x, y) => (y.status === 'ENABLED') - (x.status === 'ENABLED') || y.cost - x.cost);
    const tot = items.reduce((o, x) => ({ cost: o.cost + x.cost, clicks: o.clicks + x.clicks, impressions: o.impressions + x.impressions, conversions: o.conversions + x.conversions, leads_valid: o.leads_valid + x.leads_valid, won: o.won + x.won }),
      { cost: 0, clicks: 0, impressions: 0, conversions: 0, leads_valid: 0, won: 0 });
    // RMF R.10 cột mặc định cấp tài khoản: hiển thị, click, CTR, CPC trung bình, chi phí, chuyển đổi
    tot.ctr = tot.impressions ? tot.clicks / tot.impressions : null; tot.cpc = tot.clicks ? r0(tot.cost / tot.clicks) : null;
    return { days, from: a, to: b, items, total: { ...tot, conversions: r1(tot.conversions) }, targets: T, api: !!enabled.ads, ai: !!apiKey(), useLeads: useLeads() };
  }

  // ---------- Chi tiết + dữ liệu cho AI (chỉ số liệu tổng hợp) ----------
  function detail(id, { days = 30 } = {}) {
    id = String(id); if (!/^\d+$/.test(id)) throw new Error('Chiến dịch không hợp lệ');
    days = Math.max(7, Math.min(90, Number(days) || 30));
    const L = list({ days }), c = L.items.find((x) => x.id === id);
    if (!c) throw new Error('Không tìm thấy chiến dịch');
    const [a, b] = range(days), [t0, t1] = tsRange(days);
    const daily = db.prepare('SELECT date, cost, clicks, impressions, conversions FROM ads_daily WHERE campaign_id = ? AND date BETWEEN ? AND ? ORDER BY date').all(id, a, b)
      .map((d) => ({ date: d.date, cost: r0(d.cost), clicks: d.clicks, conv: r1(d.conversions) }));
    const devices = has('ads_device_daily') ? db.prepare(`SELECT device, SUM(cost) cost, SUM(clicks) clicks, SUM(conversions) conv FROM ads_device_daily WHERE campaign_id = ? AND date BETWEEN ? AND ? GROUP BY device ORDER BY cost DESC`).all(id, a, b)
      .map((d) => ({ device: d.device, cost: r0(d.cost), clicks: d.clicks, conv: r1(d.conv), cpa: d.conv ? r0(d.cost / d.conv) : null })) : [];
    const termSrc = has('search_terms_daily') && db.prepare('SELECT 1 FROM search_terms_daily WHERE campaign_id = ? AND date BETWEEN ? AND ? LIMIT 1').get(id, a, b)
      ? ['search_terms_daily', 'AND date BETWEEN ? AND ?', [a, b]] : ['search_terms', '', []];
    const terms = db.prepare(`SELECT term, MAX(ad_group_name) ag, SUM(clicks) clicks, SUM(cost) cost, SUM(conversions) conv FROM ${termSrc[0]} WHERE campaign_id = ? ${termSrc[1]} GROUP BY term`).all(id, ...termSrc[2]);
    // Trạng thái phủ định (neg_queue) của từng cụm → trang Chiến dịch hiện nút ⛔ Chặn hoặc nhãn "Đã chặn"
    const negOf = negMatcher(db);
    const wasted = terms.filter((t) => !t.conv && t.cost > 0).sort((x, y) => y.cost - x.cost).slice(0, 30)
      .map((t) => ({ term: t.term, ad_group: t.ag, clicks: t.clicks, cost: r0(t.cost), neg: negOf(id, t.term) }));
    const converting = terms.filter((t) => t.conv > 0).sort((x, y) => y.conv - x.conv).slice(0, 20).map((t) => ({ term: t.term, ad_group: t.ag, clicks: t.clicks, cost: r0(t.cost), conv: r1(t.conv) }));
    const groups = db.prepare('SELECT ad_group_id, ad_group_name, final_url FROM ads_ad_groups WHERE campaign_id = ? LIMIT 50').all(id);
    const kws = db.prepare('SELECT ad_group_id, text, match_type FROM ads_keywords WHERE campaign_id = ? LIMIT 300').all(id);
    const kwLeads = db.prepare(`SELECT m.keyword, COUNT(*) n, SUM(CASE WHEN l.quality IN ('ok','suspect') AND l.status != 'junk' THEN 1 ELSE 0 END) ok, SUM(l.status = 'won') won
      FROM leads l JOIN gclid_map m ON m.gclid = l.gclid WHERE m.campaign_id = ? AND l.created_at >= ? AND l.created_at < ? AND m.keyword IS NOT NULL GROUP BY m.keyword ORDER BY ok DESC LIMIT 15`).all(id, t0, t1);
    const hours = Array.from({ length: 24 }, (_, h) => ({ hour: h, clicks: 0, leads: 0 }));
    for (const r of db.prepare(`SELECT CAST(strftime('%H', s.started_at / 1000, 'unixepoch', '+7 hours') AS INTEGER) h, COUNT(*) n FROM sessions s JOIN gclid_map m ON m.gclid = s.gclid
      WHERE m.campaign_id = ? AND s.started_at >= ? AND s.started_at < ? GROUP BY 1`).all(id, t0, t1)) hours[r.h].clicks = r.n;
    for (const r of db.prepare(`SELECT CAST(strftime('%H', l.created_at / 1000, 'unixepoch', '+7 hours') AS INTEGER) h, COUNT(*) n FROM leads l JOIN gclid_map m ON m.gclid = l.gclid
      WHERE m.campaign_id = ? AND l.created_at >= ? AND l.created_at < ? AND l.quality IN ('ok','suspect') GROUP BY 1`).all(id, t0, t1)) hours[r.h].leads = r.n;
    const fr = db.prepare(`SELECT COUNT(DISTINCT s.gclid) n, COUNT(DISTINCT CASE WHEN ${bad()} THEN s.gclid END) bad FROM sessions s JOIN gclid_map m ON m.gclid = s.gclid ${FLAG_JOIN()}
      WHERE m.campaign_id = ? AND s.started_at >= ? AND s.started_at < ?`).get(id, t0, t1);
    let learn = null; try { learn = setup?.learning().items.find((x) => x.id === id) || null; } catch { /* bỏ qua */ }
    const pending = db.prepare("SELECT id, kind, reason, status, created_at FROM rule_actions WHERE campaign_id = ? AND status IN ('pending','approved') ORDER BY id DESC LIMIT 10").all(id)
      .map((x) => ({ ...x, label: KIND_LABEL[x.kind] || x.kind }));
    const recent = db.prepare("SELECT kind, reason, status, result, done_at FROM rule_actions WHERE campaign_id = ? AND status IN ('done','failed') ORDER BY id DESC LIMIT 8").all(id)
      .map((x) => ({ ...x, label: KIND_LABEL[x.kind] || x.kind }));
    return { campaign: c, days, from: a, to: b, targets: L.targets, daily, devices, wasted, converting, groups, keywords: kws, kwLeads, hours,
      fraud: { clicks: fr.n || 0, suspicious: fr.bad || 0, pct: fr.n ? (fr.bad || 0) / fr.n : null }, learning: learn, pending, recent, api: L.api, ai: L.ai, history: history(id) };
  }

  function aiContext(D) {
    const c = D.campaign, gname = new Map(D.groups.map((g) => [g.ad_group_id, g.ad_group_name]));
    const ctx = {
      period: { from: D.from, to: D.to, days: D.days },
      campaign: { name: c.name, type: c.type, status: c.status, daily_budget: c.budget, budget_use_pct: p1(c.budget_use),
        totals: { cost: c.cost, clicks: c.clicks, impressions: c.impressions, conversions: c.conversions, cpa: c.cpa, cpc: c.cpc, ctr_pct: p1(c.ctr), leads_valid: c.leads_valid, won: c.won, won_revenue: c.revenue, cost_per_valid_lead: c.cost_per_lead },
        previous_period: c.prev, impression_share_pct: p1(c.search_is), budget_lost_pct: p1(c.budget_lost), rank_lost_pct: p1(c.rank_lost) },
      targets: D.targets,
      learning: D.learning ? { status: D.learning.statusLabel, learning: D.learning.learning, days_running: D.learning.age, big_changes_7d: D.learning.changes7 } : null,
      daily: D.daily, devices: D.devices,
      search_terms_wasted: D.wasted.filter((t) => !t.neg || t.neg.status === 'push_failed').map(({ neg, ...t }) => t), search_terms_converting: D.converting,
      ad_groups: D.groups.map((g) => ({ ad_group_id: g.ad_group_id, name: g.ad_group_name })),
      keywords: D.keywords.slice(0, 200).map((k) => ({ ad_group: gname.get(k.ad_group_id) || k.ad_group_id, text: k.text, match: k.match_type })),
      leads_by_keyword: D.kwLeads.map((k) => ({ keyword: k.keyword, leads: k.n, valid: k.ok, won: k.won })),
      hours: D.hours.filter((h) => h.clicks || h.leads),
      click_fraud: { ad_clicks_tracked: D.fraud.clicks, suspicious: D.fraud.suspicious, suspicious_pct: p1(D.fraud.pct) },
      pending_actions: D.pending.map((x) => `${x.label}: ${x.reason}`),
    };
    // Số liệu lead chưa cập nhật → không gửi cho AI để AI không kết luận sai
    if (!useLeads()) {
      for (const k of ['leads_valid', 'won', 'won_revenue', 'cost_per_valid_lead']) delete ctx.campaign.totals[k];
      delete ctx.leads_by_keyword; ctx.hours = D.hours.filter((h) => h.clicks).map(({ hour, clicks }) => ({ hour, clicks }));
    }
    return ctx;
  }

  // ---------- AI tối ưu ----------
  const running = new Map();
  function optimize(id, { days = 30 } = {}) {
    id = String(id);
    if (running.has(id)) return running.get(id);
    const p = doOptimize(id, days).finally(() => running.delete(id));
    running.set(id, p); return p;
  }
  async function doOptimize(id, days) {
    if (!apiKey()) throw new Error('Chưa nhập API key của Claude — vào Tối ưu tự động → Trợ lý AI để nhập.');
    const D = detail(id, { days });
    if (D.campaign.cost < 1 && D.campaign.clicks < 1) throw new Error('Chiến dịch chưa có chi tiêu trong khoảng này — chưa đủ dữ liệu để phân tích.');
    const ins = db.prepare('INSERT INTO ai_campaign (campaign_id, campaign_name, created_at, days, out, model, input_tokens, output_tokens, error) VALUES (?,?,?,?,?,?,?,?,?)');
    try {
      const { out, model, usage } = await claudeJson({ key: apiKey(), fetchImpl, ...(apiUrl ? { apiUrl } : {}), system: SYSTEM, schema: SCHEMA, maxTokens: 16000,
        user: `Số liệu chiến dịch (JSON):\n${JSON.stringify(aiContext(D))}` });
      const clean_ = sanitize(out, D);
      const r = ins.run(id, D.campaign.name, now(), D.days, JSON.stringify(clean_), model, usage.input_tokens || 0, usage.output_tokens || 0, null);
      return get(Number(r.lastInsertRowid));
    } catch (e) {
      ins.run(id, D.campaign.name, now(), D.days, '{}', AI_MODEL, 0, 0, e.message);
      throw e;
    }
  }
  // Kiểm tra lại đề xuất của AI trước khi cho áp dụng (giới hạn an toàn)
  function sanitize(out, D) {
    const c = D.campaign, groups = new Set(D.groups.map((g) => g.ad_group_id));
    const existing = new Set(D.keywords.map((k) => k.text.toLowerCase()));
    const conv = new Set(D.converting.map((t) => t.term.toLowerCase()));
    const proposals = (Array.isArray(out.proposals) ? out.proposals : []).slice(0, 8).map((x) => {
      const p = { type: x.type, priority: x.priority, title: clean(x.title, 200), why: clean(x.why, 600), how: clean(x.how, 800), impact: clean(x.impact, 300), applicable: false, note: '' };
      if (x.type === 'budget') {
        const amt = Math.round(Number(x.amount) / 1000) * 1000;
        if (!c.budget) p.note = 'Chưa biết ngân sách hiện tại';
        else if (!(amt >= 10_000) || Math.abs(amt - c.budget) / c.budget > 0.3) p.note = `Mức ${money(amt)} thay đổi quá 30% — tự điều chỉnh từng bước`;
        else { p.amount = amt; p.applicable = true; }
      } else if (x.type === 'pause' || x.type === 'enable') {
        p.applicable = x.type === 'pause' ? c.status === 'ENABLED' : c.status === 'PAUSED';
        if (!p.applicable) p.note = x.type === 'pause' ? 'Chiến dịch không đang chạy' : 'Chiến dịch không đang tạm dừng';
      } else if (x.type === 'negative') {
        p.terms = (x.terms || []).map((t) => ({ text: clean(t.text, 80).toLowerCase(), match: t.match === 'PHRASE' ? 'PHRASE' : 'EXACT' }))
          .filter((t) => t.text && !conv.has(t.text) && !existing.has(t.text)).slice(0, 15);
        p.applicable = p.terms.length > 0; if (!p.applicable) p.note = 'Không còn từ phủ định hợp lệ';
      } else if (x.type === 'add_keyword') {
        p.keywords = (x.keywords || []).map((k) => ({ ad_group_id: String(k.ad_group_id), text: clean(k.text, 80).toLowerCase(), match: k.match === 'EXACT' ? 'EXACT' : 'PHRASE' }))
          .filter((k) => groups.has(k.ad_group_id) && k.text && !existing.has(k.text)).slice(0, 10)
          .map((k) => ({ ...k, ad_group: D.groups.find((g) => g.ad_group_id === k.ad_group_id)?.ad_group_name || '' }));
        p.applicable = p.keywords.length > 0; if (!p.applicable) p.note = 'Không có từ khóa / nhóm hợp lệ';
      } else p.type = 'manual';
      return p;
    });
    return { headline: clean(out.headline, 300), diagnosis: (out.diagnosis || []).slice(0, 6).map((s) => clean(s, 500)), proposals, watch: (out.watch || []).slice(0, 4).map((s) => clean(s, 300)) };
  }
  const shape = (r) => r && { id: r.id, campaign_id: r.campaign_id, campaign_name: r.campaign_name, created_at: r.created_at, days: r.days, ...JSON.parse(r.out || '{}'),
    applied: JSON.parse(r.applied || '{}'), model: r.model, error: r.error, costUsd: estimateUsd(r.input_tokens || 0, r.output_tokens || 0) };
  const get = (rid) => shape(db.prepare('SELECT * FROM ai_campaign WHERE id = ?').get(rid));
  function history(id) { return db.prepare('SELECT * FROM ai_campaign WHERE campaign_id = ? ORDER BY id DESC LIMIT 5').all(String(id)).map(shape); }

  // Đổi ngân sách theo ma trận duyệt (như Sửa nhanh / MCP): tăng vượt mức vai trò này được tự quyết → Đề xuất chờ duyệt
  async function budgetChange(base, amount, from, role) {
    const params = { amount, from: from || 0 };
    const level = rules.levelOf?.({ kind: 'budget', params });
    if (level && !canApprove(level, role)) {
      rules.suggest({ ...base, kind: 'budget', params });
      return { status: 'pending', message: `Tăng ngân sách vượt mức được tự quyết: đã gửi vào Đề xuất chờ duyệt (${levelText(level).toLowerCase()}).` };
    }
    return rules.enqueue({ ...base, kind: 'budget', params });
  }

  async function apply(runId, idx, role = 'owner') {
    const r = get(Number(runId)); if (!r || r.error) throw new Error('Không tìm thấy bản phân tích');
    const p = r.proposals?.[Number(idx)]; if (!p) throw new Error('Không tìm thấy đề xuất');
    if (!p.applicable) throw new Error('Đề xuất này cần làm tay: ' + (p.note || p.how));
    if (r.applied[idx]) throw new Error('Đề xuất này đã được áp dụng');
    const c = list({ days: 30 }).items.find((x) => x.id === r.campaign_id) || { name: r.campaign_name };
    const base = { campaign_id: r.campaign_id, campaign_name: c.name, reason: `AI tối ưu: ${p.title}`, rule: 'ai' };
    let res;
    if (p.type === 'budget') res = await budgetChange({ ...base, dedupe: `ai|${r.id}|${idx}` }, p.amount, c.budget, role);
    else if (p.type === 'pause' || p.type === 'enable') res = await rules.enqueue({ ...base, kind: p.type, params: {}, dedupe: `ai|${r.id}|${idx}` });
    else if (p.type === 'negative') res = await actions.addNegatives(p.terms.map((t) => ({ campaign_id: r.campaign_id, campaign_name: c.name, text: t.text, match_type: t.match })));
    else if (p.type === 'add_keyword') {
      const out = [];
      for (const [i, k] of p.keywords.entries()) out.push(await rules.enqueue({ ...base, campaign_name: `${c.name} › ${k.ad_group}`, kind: 'add_keyword', params: { ad_group_id: k.ad_group_id, text: k.text, match_type: k.match }, dedupe: `ai|${r.id}|${idx}|${i}` }));
      res = { message: out.find((x) => x.status === 'failed')?.message || out[0]?.message || '' };
    }
    const msg = res?.status === 'failed' ? 'Lỗi: ' + res.message : (res?.message || (enabled.ads ? 'Đã thực hiện trên Google Ads' : 'Đã đưa vào hàng chờ thực hiện'));
    const applied = { ...r.applied, [idx]: { at: now(), message: msg } };
    db.prepare('UPDATE ai_campaign SET applied = ? WHERE id = ?').run(JSON.stringify(applied), r.id);
    return { ok: res?.status !== 'failed', message: msg, run: get(r.id) };
  }

  // ---------- Thao tác tay ----------
  async function act(id, { kind, amount } = {}, role = 'owner') {
    id = String(id); if (!/^\d+$/.test(id)) throw new Error('Chiến dịch không hợp lệ');
    const c = list({ days: 30 }).items.find((x) => x.id === id); if (!c) throw new Error('Không tìm thấy chiến dịch');
    const base = { campaign_id: id, campaign_name: c.name, rule: 'manual', dedupe: `manual|${id}|${kind}|${now()}` };
    if (kind === 'pause' || kind === 'enable') return rules.enqueue({ ...base, kind, params: {}, reason: kind === 'pause' ? 'Tạm dừng thủ công từ trang Quản lý chiến dịch' : 'Bật lại thủ công từ trang Quản lý chiến dịch' });
    if (kind === 'budget') {
      const amt = Math.round(Number(String(amount).replace(/[^\d]/g, '')) / 1000) * 1000;
      if (!(amt >= 10_000 && amt <= 1e9)) throw new Error('Ngân sách / ngày phải từ 10.000 ₫');
      return budgetChange({ ...base, reason: `Đổi ngân sách ${money(c.budget)} → ${money(amt)}/ngày (thủ công)${c.budget && Math.abs(amt - c.budget) / c.budget > 0.2 ? ' — thay đổi > 20% có thể làm Google học lại' : ''}` }, amt, c.budget, role);
    }
    throw new Error('Thao tác không hợp lệ');
  }

  return { list, detail, aiContext, optimize, apply, act, history, get };
}
