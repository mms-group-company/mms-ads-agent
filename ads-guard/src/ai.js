// Trợ lý AI phân tích hằng tuần: đọc số liệu cả tuần, gửi Telegram 3–5 việc nên làm cụ thể.
// Gọi Claude API trực tiếp bằng fetch có sẵn của Node (hệ thống không dùng thư viện ngoài).
// Không gửi thông tin cá nhân của khách (tên, SĐT, email, nội dung form, IP) cho AI — chỉ số liệu quảng cáo tổng hợp.
import { CLICK_KEY, FLAG_JOIN } from './fraud.js';
import { config } from './config.js';
import { anomalies } from './api.js';
import { wastedTerms } from './terms.js';
import { trackingIssues, reconcile } from './monitor.js';
import { KIND_LABEL } from './rules.js';

const DAY = 86400_000;
const vnDate = (ms = Date.now()) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const r1 = (x) => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * 10) / 10);
const r0 = (x) => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x));
const p0 = (x) => (x === null || x === undefined ? null : Math.round(x * 1000) / 10); // 0–1 → % (1 chữ số)

export const AI_MODEL = 'claude-opus-5-5';
export const API_URL = 'https://api.anthropic.com/v1/messages';
// Giá model (USD / 1 triệu token) để ước tính chi phí hiển thị cho Sếp
const PRICE = { input: 4, output: 20 };
export const estimateUsd = (inp, out) => (inp * PRICE.input + out * PRICE.output) / 1e6;

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['headline', 'summary', 'actions', 'watch'],
  properties: {
    headline: { type: 'string', description: 'Một câu kết luận quan trọng nhất của tuần' },
    summary: { type: 'string', description: '2-4 câu tóm tắt tình hình tuần, có số liệu' },
    actions: {
      type: 'array', description: '3-5 việc nên làm, xếp theo mức ưu tiên',
      items: {
        type: 'object', additionalProperties: false, required: ['priority', 'title', 'why', 'how', 'campaign', 'impact'],
        properties: {
          priority: { type: 'string', enum: ['cao', 'trung bình', 'thấp'] },
          title: { type: 'string', description: 'Việc cần làm, ngắn gọn, bắt đầu bằng động từ' },
          why: { type: 'string', description: 'Lý do dựa trên số liệu cụ thể trong dữ liệu' },
          how: { type: 'string', description: 'Các bước làm cụ thể trong Google Ads / Ads Guard' },
          campaign: { type: 'string', description: 'Tên chiến dịch liên quan, hoặc chuỗi rỗng nếu áp dụng cả tài khoản' },
          impact: { type: 'string', description: 'Tác động dự kiến, ước lượng thận trọng' },
        },
      },
    },
    watch: { type: 'array', items: { type: 'string' }, description: '0-3 điều cần theo dõi thêm tuần tới' },
  },
};

const SYSTEM = `Bạn là chuyên gia tối ưu Google Ads cho doanh nghiệp nhỏ tại Việt Nam, làm việc trong hệ thống Ads Guard của agency MMS.
Mỗi tuần bạn nhận số liệu tổng hợp của 1 tài khoản quảng cáo (7 ngày gần nhất so với 7 ngày trước đó) và viết bản phân tích ngắn gửi chủ doanh nghiệp qua Telegram.

Yêu cầu:
- Viết tiếng Việt tự nhiên, ngắn gọn, gọi người đọc là "Sếp". Không dùng thuật ngữ khó mà không giải thích.
- Đưa ra 3–5 việc nên làm CỤ THỂ, có thể làm ngay, xếp theo mức ưu tiên. Mỗi việc phải dựa trên con số có trong dữ liệu (trích số cụ thể: chi phí, CPA, tỷ lệ…), nêu tên chiến dịch / từ khóa / khung giờ cụ thể.
  Ví dụ đúng tinh thần: "Chiến dịch X: CPA tăng 40% (từ 300.000 ₫ lên 420.000 ₫) do từ khóa Y tốn 1,2 triệu không ra khách — thêm Y làm từ khóa phủ định, giảm giá thầu 20%".
- Không bịa số liệu. Nếu dữ liệu không đủ để kết luận (ít click, ít chuyển đổi, thiếu nguồn), nói rõ và đề xuất việc thu thập thêm thay vì đoán.
- Ưu tiên theo tiền: việc tiết kiệm/thu về nhiều tiền nhất lên trước. Chú ý lead thật (lead hợp lệ, đơn chốt) quan trọng hơn số "chuyển đổi" Google Ads báo.
- Nếu đã có đề xuất trong "rule_proposals" chờ duyệt, có thể khuyên duyệt hoặc bỏ qua kèm lý do thay vì lặp lại.
- Nếu tracking có vấn đề (tracking_issues, conversion_check) thì sửa tracking là ưu tiên cao vì mọi tối ưu khác dựa trên nó.
- Ước lượng tác động thận trọng, dùng "khoảng", "có thể".

Giải thích dữ liệu: tiền là VND; *_pct là phần trăm (0–100); impression_share = tỷ lệ hiển thị; rank_lost = phần hiển thị mất do xếp hạng (đối thủ trả giá/chất lượng tốt hơn); budget_lost = mất do hết ngân sách;
suspicious = click nghi ảo do Ads Guard phát hiện; leads_valid = lead hợp lệ sau khi lọc rác; won = đơn chốt; competitors = dữ liệu "phiên đấu giá" Sếp tải lên (có thể cũ hoặc trống).`;

export async function claudeJson({ key, fetchImpl = (...a) => fetch(...a), apiUrl = API_URL, system, user, schema, maxTokens = 16000 }) {
  if (!key) throw new Error('Chưa nhập API key của Claude (Anthropic) trong mục Trợ lý AI.');
  const body = {
    model: AI_MODEL, max_tokens: maxTokens,
    // Mức "high" cho phân tích kỹ hơn mức mặc định
    output_config: { effort: 'high', format: { type: 'json_schema', schema } },
    // Nếu mô hình chính từ chối (bộ lọc an toàn), tự chạy lại trên mô hình dự phòng Anthropic chọn
    fallbacks: 'default',
    system,
    messages: [{ role: 'user', content: user }],
  };
  let res, j;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      res = await fetchImpl(apiUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2026-10-21', 'anthropic-beta': 'server-side-fallback-2026-07-01' },
        body: JSON.stringify(body), signal: AbortSignal.timeout(600_000),
      });
    } catch (e) { if (attempt < 2) { await sleep(5000 * (attempt + 1)); continue; } throw new Error('Không kết nối được tới Claude API: ' + e.message); }
    j = await res.json().catch(() => ({}));
    if ((res.status === 429 || res.status >= 500) && attempt < 2) { await sleep(Number(res.headers.get('retry-after')) * 1000 || 10_000 * (attempt + 1)); continue; }
    break;
  }
  if (!res.ok) {
    const msg = j?.error?.message || '';
    if (res.status === 401) throw new Error('API key của Claude không đúng hoặc đã bị thu hồi. Tạo key mới tại console.anthropic.com → API Keys.');
    if (res.status === 403) throw new Error('API key không có quyền dùng Claude API (kiểm tra workspace / quyền của key).');
    if (/credit balance|billing/i.test(msg)) throw new Error('Tài khoản Anthropic hết tiền. Nạp thêm tại console.anthropic.com → Billing.');
    if (res.status === 429) throw new Error('Claude API đang giới hạn số lượt gọi, thử lại sau ít phút.');
    if (res.status === 529 || res.status >= 500) throw new Error('Claude API đang quá tải, hệ thống sẽ thử lại lần sau.');
    throw new Error(`Claude API lỗi ${res.status}: ${msg.slice(0, 300)}`);
  }
  if (j.stop_reason === 'refusal') throw new Error('AI từ chối phân tích lần này. Thử lại sau.');
  if (j.stop_reason === 'max_tokens') throw new Error('Bản phân tích quá dài, bị cắt giữa chừng. Thử lại.');
  // Nếu mô hình chính dừng giữa chừng và mô hình dự phòng làm tiếp, chỉ lấy phần sau khối "fallback" cuối cùng
  const blocks = j.content || [];
  const lastFb = blocks.map((b) => b.type).lastIndexOf('fallback');
  const text = blocks.slice(lastFb + 1).filter((b) => b.type === 'text').map((b) => b.text).join('');
  let out; try { out = JSON.parse(text); } catch { throw new Error('AI trả về không đúng định dạng. Thử lại.'); }
  return { out, model: j.model || AI_MODEL, usage: j.usage || {} };
}

export function makeAi({ db, settings, leads, competitors = null, rules = null, send = null, dashUrl = () => '', fetchImpl = (...a) => fetch(...a), apiUrl = API_URL }) {
  const apiKey = () => config.ai?.apiKey || '';
  const weekly = () => settings.get('aiWeekly') !== '0';

  // ---------- Dữ liệu gửi cho AI (không có thông tin cá nhân) ----------
  function buildContext(now = Date.now()) {
    const cur = [vnDate(now - 7 * DAY), vnDate(now - DAY)], prev = [vnDate(now - 14 * DAY), vnDate(now - 8 * DAY)];
    const tot = ([a, b]) => {
      const t = db.prepare(`SELECT COALESCE(SUM(cost),0) cost, COALESCE(SUM(clicks),0) clicks, COALESCE(SUM(impressions),0) imp,
        COALESCE(SUM(conversions),0) conv, COALESCE(SUM(conv_value),0) value, COALESCE(SUM(invalid_clicks),0) invalid FROM ads_daily WHERE date BETWEEN ? AND ?`).get(a, b);
      return { cost: r0(t.cost), clicks: t.clicks, impressions: t.imp, conversions: r1(t.conv), conv_value: r0(t.value), cpa: t.conv ? r0(t.cost / t.conv) : null,
        cpc: t.clicks ? r0(t.cost / t.clicks) : null, ctr_pct: t.imp ? r1(t.clicks / t.imp * 100) : null, google_invalid_clicks: t.invalid };
    };
    const camp = ([a, b]) => db.prepare(`SELECT campaign_id, MAX(campaign_name) name, MAX(channel) channel, MAX(status) status, MAX(budget) budget,
      SUM(cost) cost, SUM(clicks) clicks, SUM(impressions) imp, SUM(conversions) conv, SUM(conv_value) value FROM ads_daily
      WHERE date BETWEEN ? AND ? GROUP BY campaign_id`).all(a, b);
    const old = new Map(camp(prev).map((c) => [c.campaign_id, c]));
    const pressure = new Map((competitors?.pressure(now) || []).map((p) => [p.campaign_id, p]));
    const leadsByCamp = new Map(db.prepare(`SELECT m.campaign_id, SUM(CASE WHEN l.quality IN ('ok','suspect') AND l.status != 'junk' THEN 1 ELSE 0 END) ok,
      SUM(CASE WHEN l.status = 'won' THEN 1 ELSE 0 END) won, COALESCE(SUM(CASE WHEN l.status = 'won' THEN l.value END),0) rev
      FROM leads l JOIN gclid_map m ON m.gclid = l.gclid WHERE l.created_at >= ? GROUP BY m.campaign_id`).all(now - 7 * DAY).map((r) => [r.campaign_id, r]));
    const campaigns = camp(cur).filter((c) => c.cost > 0 || c.status === 'ENABLED').sort((a, b) => b.cost - a.cost).slice(0, 25).map((c) => {
      const o = old.get(c.campaign_id) || {}, p = pressure.get(c.campaign_id), l = leadsByCamp.get(c.campaign_id);
      return {
        name: c.name, type: c.channel, status: c.status, daily_budget: r0(c.budget),
        this_week: { cost: r0(c.cost), clicks: c.clicks, conversions: r1(c.conv), cpa: c.conv ? r0(c.cost / c.conv) : null, ctr_pct: c.imp ? r1(c.clicks / c.imp * 100) : null, cpc: c.clicks ? r0(c.cost / c.clicks) : null },
        last_week: o.cost !== undefined ? { cost: r0(o.cost), clicks: o.clicks, conversions: r1(o.conv), cpa: o.conv ? r0(o.cost / o.conv) : null } : null,
        leads_valid: l?.ok || 0, won: l?.won || 0, won_value: r0(l?.rev || 0),
        ...(p ? { impression_share_pct: p0(p.is), rank_lost_pct: p0(p.rank), budget_lost_pct: p0(p.budget), competition_signals: p.signals } : {}),
      };
    });
    const wt = wastedTerms(db);
    const goodTerms = db.prepare(`SELECT term, MAX(campaign_name) campaign, SUM(clicks) clicks, SUM(cost) cost, SUM(conversions) conv FROM search_terms
      WHERE conversions > 0 GROUP BY term ORDER BY conv DESC LIMIT 10`).all().map((t) => ({ term: t.term, campaign: t.campaign, clicks: t.clicks, cost: r0(t.cost), conversions: r1(t.conv) }));
    const leadWin = ([a, b]) => db.prepare(`SELECT COUNT(*) total, SUM(CASE WHEN quality IN ('ok','suspect') AND status != 'junk' THEN 1 ELSE 0 END) valid,
      SUM(CASE WHEN quality = 'spam' OR status = 'junk' THEN 1 ELSE 0 END) spam, SUM(CASE WHEN gclid IS NOT NULL AND gclid != '' AND quality IN ('ok','suspect') AND status != 'junk' THEN 1 ELSE 0 END) from_ads,
      SUM(CASE WHEN status = 'won' THEN 1 ELSE 0 END) won, COALESCE(SUM(CASE WHEN status = 'won' THEN value END),0) revenue,
      SUM(CASE WHEN status = 'new' AND quality != 'spam' THEN 1 ELSE 0 END) not_contacted FROM leads WHERE created_at >= ? AND created_at < ?`)
      .get(Date.parse(a + 'T00:00:00+07:00'), Date.parse(b + 'T00:00:00+07:00') + DAY);
    const kw = (leads?.byCampaign(30) || []).filter((r) => r.keyword).slice(0, 12).map((r) => ({ campaign: r.campaign, keyword: r.keyword, leads: r.total, valid: r.valid, spam: r.spam, won: r.won, revenue: r0(r.revenue) }));

    const since = now - 7 * DAY;
    const bad = `(s.fraud_score >= ${Number(config.fraudThreshold)} OR f.ip IS NOT NULL)`;
    const fjoin = `FROM sessions s ${FLAG_JOIN()} WHERE s.started_at >= ? AND (s.gclid IS NOT NULL OR s.gbraid IS NOT NULL OR s.wbraid IS NOT NULL)`;
    const fAll = db.prepare(`SELECT COUNT(DISTINCT ${CLICK_KEY()}) n, COUNT(DISTINCT CASE WHEN ${bad} THEN ${CLICK_KEY()} END) bad ${fjoin}`).get(since);
    const fHours = db.prepare(`SELECT CAST(strftime('%H', s.started_at/1000, 'unixepoch', '+7 hours') AS INTEGER) hour, COUNT(DISTINCT ${CLICK_KEY()}) n, COUNT(DISTINCT CASE WHEN ${bad} THEN ${CLICK_KEY()} END) bad ${fjoin} GROUP BY 1`).all(since)
      .filter((h) => h.n >= 5).sort((a, b) => b.bad / b.n - a.bad / a.n).slice(0, 4).map((h) => ({ hour: h.hour, ad_clicks: h.n, suspicious_pct: r1(h.bad / h.n * 100) }));
    const fDev = db.prepare(`SELECT COALESCE(s.device,'unknown') device, COUNT(DISTINCT ${CLICK_KEY()}) n, COUNT(DISTINCT CASE WHEN ${bad} THEN ${CLICK_KEY()} END) bad ${fjoin} GROUP BY 1`).all(since)
      .map((d) => ({ device: d.device, ad_clicks: d.n, suspicious_pct: d.n ? r1(d.bad / d.n * 100) : null }));

    const comp = competitors ? competitors.analysis('') : null;
    const rec = reconcile(db, 14, now);
    return {
      period: { this_week: cur, last_week: prev },
      account: { this_week: tot(cur), last_week: tot(prev) },
      campaigns,
      wasted_search_terms_30d: wt.terms.slice(0, 15).map((t) => ({ term: t.term, campaign: t.campaign_name, clicks: t.clicks, cost: r0(t.cost), reason: t.reason })),
      wasted_total_30d: r0(wt.totalWasted),
      converting_search_terms_30d: goodTerms,
      leads: { this_week: leadWin(cur), last_week: leadWin(prev), by_keyword_30d: kw },
      click_fraud_7d: { ad_clicks_tracked: fAll.n || 0, suspicious: fAll.bad || 0, suspicious_pct: fAll.n ? r1((fAll.bad || 0) / fAll.n * 100) : null, worst_hours: fHours, devices: fDev,
        ips_pending_review: db.prepare("SELECT COUNT(*) n FROM ip_flags WHERE status = 'pending'").get().n,
        ips_blocked_7d: db.prepare("SELECT COUNT(*) n FROM ip_flags WHERE status = 'pushed' AND decided_at >= ?").get(since).n },
      rule_proposals: db.prepare("SELECT kind, campaign_name, reason, status FROM rule_actions WHERE status IN ('pending','approved') ORDER BY id DESC LIMIT 10").all()
        .map((a) => ({ action: KIND_LABEL[a.kind] || a.kind, campaign: a.campaign_name, reason: a.reason, status: a.status === 'pending' ? 'chờ duyệt' : 'đã duyệt, đang chờ thực hiện' })),
      competitors: comp?.latest ? { period: [comp.latest.period_start, comp.latest.period_end], alerts: comp.alerts.map((a) => a.msg),
        top: comp.competitors.slice(0, 8).map((c) => ({ domain: c.domain === '__me__' ? '(Sếp)' : c.domain, impression_share_pct: p0(c.impression_share), change_pts: c.delta === null ? null : r1(c.delta * 100), overlap_pct: p0(c.overlap_rate), above_you_pct: p0(c.position_above), new: c.isNew })) } : null,
      campaign_alerts: anomalies(db).map((a) => `${a.campaign}: ${a.msg}`),
      tracking_issues: trackingIssues(db, now).map((i) => `${i.title}: ${i.msg}`),
      conversion_check: rec.verdicts.map((v) => v.msg),
    };
  }

  // ---------- Gọi Claude ----------
  async function callClaude(context) {
    return claudeJson({ key: apiKey(), fetchImpl, apiUrl, system: SYSTEM, schema: SCHEMA,
      user: `Số liệu tuần của tài khoản (JSON):\n${JSON.stringify(context)}` });
  }

  let running = null;
  function run({ trigger = 'manual', now = Date.now() } = {}) {
    if (!running) running = doRun(trigger, now).finally(() => { running = null; });
    return running;
  }
  async function doRun(trigger, now) {
    const period = `${vnDate(now - 7 * DAY)}|${vnDate(now - DAY)}`;
    const ins = db.prepare('INSERT INTO ai_reports (created_at, period, trigger, headline, summary, actions, watch, model, input_tokens, output_tokens, error) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
    try {
      const { out, model, usage } = await callClaude(buildContext(now));
      const actions = (Array.isArray(out.actions) ? out.actions : []).slice(0, 6);
      const r = ins.run(Date.now(), period, trigger, String(out.headline || ''), String(out.summary || ''), JSON.stringify(actions), JSON.stringify(out.watch || []), model, usage.input_tokens || 0, usage.output_tokens || 0, null);
      return get(Number(r.lastInsertRowid));
    } catch (e) {
      const r = ins.run(Date.now(), period, trigger, '', '', '[]', '[]', AI_MODEL, 0, 0, e.message);
      return get(Number(r.lastInsertRowid));
    }
  }

  const parse = (r) => (r ? { ...r, actions: JSON.parse(r.actions || '[]'), watch: JSON.parse(r.watch || '[]'), costUsd: estimateUsd(r.input_tokens || 0, r.output_tokens || 0) } : null);
  const get = (id) => parse(db.prepare('SELECT * FROM ai_reports WHERE id = ?').get(id));

  function telegramText(r) {
    const [a, b] = String(r.period).split('|').map((d) => d.slice(5).split('-').reverse().join('/'));
    const icon = { cao: '🔴', 'trung bình': '🟡', thấp: '🟢' };
    const lines = [
      `🤖 <b>Trợ lý AI — tuần ${a}–${b}</b>`,
      `<b>${esc(r.headline)}</b>`,
      esc(r.summary),
      '',
      ...r.actions.map((x, i) => `${i + 1}. ${icon[x.priority] || '•'} <b>${esc(x.title)}</b>${x.campaign ? ` <i>(${esc(x.campaign)})</i>` : ''}\n   Vì sao: ${esc(x.why)}\n   Làm gì: ${esc(x.how)}${x.impact ? `\n   Kỳ vọng: ${esc(x.impact)}` : ''}`),
      r.watch.length ? `\n👀 Theo dõi thêm:\n${r.watch.map((w) => '• ' + esc(w)).join('\n')}` : null,
      dashUrl() ? `\n<a href="${esc(dashUrl())}/optimize#ai">Xem trên Ads Guard</a>` : null,
    ];
    return lines.filter((l) => l !== null).join('\n').slice(0, 4000);
  }

  const once = (key) => {
    if (db.prepare('SELECT 1 FROM alerts_sent WHERE key = ?').get(key)) return false;
    db.prepare('INSERT INTO alerts_sent (key, at) VALUES (?,?)').run(key, Date.now());
    return true;
  };

  // Sáng thứ Hai (từ 9h giờ VN, sau báo cáo hằng ngày)
  async function tick(now = Date.now()) {
    if (!apiKey() || !weekly()) return null;
    const d = new Date(now + 7 * 3600_000);
    if (d.getUTCDay() !== 1 || d.getUTCHours() < 9) return null;
    if (!db.prepare('SELECT 1 FROM ads_daily WHERE date >= ? AND cost > 0 LIMIT 1').get(vnDate(now - 7 * DAY))) return null;
    if (!once(`ai|${vnDate(now)}`)) return null;
    const r = await run({ trigger: 'weekly', now });
    if (send) {
      if (r.error) await send(`🤖 Trợ lý AI chưa phân tích được tuần này: ${esc(r.error)}`).catch(() => {});
      else await send(telegramText(r)).catch((e) => console.error('[ai]', e.message));
    }
    return r;
  }

  function status() {
    const rows = db.prepare('SELECT * FROM ai_reports ORDER BY id DESC LIMIT 12').all().map(parse);
    const month = db.prepare('SELECT COALESCE(SUM(input_tokens),0) i, COALESCE(SUM(output_tokens),0) o, COUNT(*) n FROM ai_reports WHERE created_at >= ? AND error IS NULL').get(Date.now() - 30 * DAY);
    return { configured: !!apiKey(), keyMasked: apiKey() ? `••••${apiKey().slice(-4)}` : '', weekly: weekly(), model: AI_MODEL, running: !!running,
      reports: rows, month: { runs: month.n, costUsd: estimateUsd(month.i, month.o) } };
  }

  return { buildContext, run, tick, status, telegramText, get };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
