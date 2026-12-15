// Việc cần làm: MỘT danh sách gom mọi nguồn việc của 1 khách hàng.
// Nguồn: cảnh báo hệ thống (today.js) · việc được giao (tasks) · kiểm tra định kỳ trong tuần (coach.js)
//        · cơ hội tăng trưởng (insights.opportunities) · gợi ý từ số liệu Google Ads (analytics.ideas)
//        · chỗ nên sửa trên website (kpi.cro).
// Mỗi việc có khoá ổn định (id) để hoãn / bỏ qua và để không hiện trùng.
import { PART_OF } from './coach.js';
import { makeAnalytics } from './analytics.js';
import { rangeFromQuery } from './range.js';

const DAY = 86_400_000;
const L = { critical: 0, warning: 1, info: 2 };
// Loại việc (nguồn) — tách hẳn khỏi Mức độ (Gấp / Nên làm / Cơ hội) để 2 nhãn không trùng chữ
export const SRC = { alert: 'Cảnh báo', task: 'Việc được giao', week: 'Kiểm tra định kỳ', opp: 'Tăng trưởng', idea: 'Gợi ý từ số liệu', cro: 'Website' };
export const LEVEL_LABEL = { critical: 'Gấp', warning: 'Nên làm', info: 'Cơ hội' };
// Nhóm "cùng một nguyên nhân": nhiều cảnh báo có chung gốc → 1 thẻ sự cố, sửa gốc là hết cả nhóm
const CAUSE = {
  conv: { title: (n) => `Sự cố chuyển đổi: ${n} cảnh báo cùng một nguyên nhân`,
    detail: 'Chuyển đổi giảm / CPA tăng ở nhiều nơi cùng lúc gần như luôn do đo lường (thẻ chuyển đổi bị chặn, mục tiêu chuyển đổi bị đổi, đẩy chuyển đổi lỗi) chứ không phải do từng chiến dịch. Kiểm tra đo lường trước — sửa xong, các cảnh báo con tự hết. Đừng chỉnh giá thầu / ngân sách từng chiến dịch lúc này.' },
  'conv-goal': { title: (n) => `Mục tiêu chuyển đổi đặt sai: ${n} cảnh báo`, detail: 'Google đang tối ưu theo hành động phụ (lượt bấm, xem chỉ đường) chứ không theo khách thật. Sửa mục tiêu chuyển đổi trước khi đánh giá CPA.' },
  budget: { title: (n) => `Ngân sách: ${n} cảnh báo`, detail: 'Cùng một gốc: ngân sách ngày các chiến dịch đặt cao hơn kế hoạch tháng.' },
};
const DONE_ST = new Set(['done', 'cancelled']);
// Phần nào của điểm sức khỏe (lọc việc theo phần khi bấm vào điểm)
const OPP_PART = { measure: 'measure', conv: 'measure', overlap: 'ads', gap: 'ads', landing: 'landing', device: 'ads', seo: 'ads' };
const OPP_HREF = { seo: '/seo#quang-cao', seo200: '/seo#200-yeu-to', seokw: '/seo#tu-khoa', landing: '/convert#trang-dich', measure: '/measure#doi-chieu', funnel: '/kpi#pheu', quality: '/leads#chat-luong', channels: '/analytics#da-kenh' };
const IDEA = {
  CPC: ['ads', '/analytics#tong-quan'], CPA: ['ads', '/analytics#chien-dich'], CTR: ['ads', '/analytics#tong-quan'], CPM: ['ads', '/analytics#tong-quan'],
  'Đo lường': ['measure', '/measure#doi-chieu'], Click: ['ads', '/protect'], 'Thiết bị': ['ads', '/analytics#thiet-bi'], 'Thời gian': ['ads', '/analytics#thoi-gian'],
  'Cụm từ tìm kiếm': ['ads', '/analytics#cum-tu'], 'Từ khóa': ['ads', '/analytics#tu-khoa'], 'Trình duyệt': ['ads', '/analytics#trinh-duyet'], 'Trang đích': ['landing', '/analytics#trang-dich'],
};
const WEEK_PART = { cpa: 'ads', leads: 'sales', month: 'ads', newad: 'ads' };
// Cùng một vấn đề nhưng do 2 nguồn khác nhau tìm ra → chỉ giữ việc đầu tiên (nguồn cảnh báo đứng trước)
function topic(x) {
  // Mỗi chiến dịch có cảnh báo CPA riêng — chỉ chặn gợi ý "CPA tăng" chung của tài khoản khi đã có cảnh báo CPA
  const t = x.title || '';
  if (x.key === 'conv_inflated' || x.key === 'conv_vs_leads' || (x.src === 'opp' && /đếm nhiều gấp/.test(t))) return 'conv-inflated';
  if (x.key === 'waste' || (x.src === 'idea' && /cụm từ .*không ra chuyển đổi/i.test(t))) return 'waste-terms';
  if ((x.key === 'tracking' && /mất dấu|gclid/i.test(t)) || (x.src === 'idea' && /lượt click ghi nhận/.test(t))) return 'click-lost';
  if ((x.key === 'anomaly' && /CPA/.test(t)) || (x.src === 'idea' && /^CPA tăng/.test(t))) return 'cpa-up';
  return null;
}
const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();

export function makeTodo({ ws, tasks, can, now = () => Date.now() }) {
  const { db, settings } = ws;
  const safe = (f, d) => { try { return f(); } catch (e) { console.error('[todo]', e.message); return d; } };
  // Việc đang ẩn: { id: hạn (số) } (dạng cũ) hoặc { id: { until, reason, by, title, level, at } }
  const hidden = () => { try { return JSON.parse(settings.get('actions.hide') || '{}') || {}; } catch { return {}; } };
  const until = (v) => (typeof v === 'number' ? v : Number(v?.until) || 0);
  // Việc đã giao từ thẻ (ref = item|<id việc>|<lúc tạo>) → hiện người phụ trách, hạn, trạng thái ngay trên thẻ
  function linkedTasks(u) {
    if (!ws.id || !tasks.byItem) return new Map();
    return safe(() => tasks.byItem(ws.id), new Map());
  }
  // Nguồn chậm (phân tích 28–30 ngày) → giữ 10 phút
  let slow = null;

  function slowItems(t) {
    if (slow && t - slow.at < 10 * 60_000) return slow.items;
    const out = [];
    const R28 = rangeFromQuery(new URLSearchParams(), { def: 28, now: t }), R30 = rangeFromQuery(new URLSearchParams(), { def: 30, now: t });
    for (const o of safe(() => ws.insights.opportunities(R28, t).items, [])) {
      if (o.state === 'done') continue;
      out.push({ id: 'opp:' + o.key, src: 'opp', level: o.kind === 'measure' || o.kind === 'conv' ? 'warning' : 'info', perm: 'optimize.view',
        title: o.title, detail: o.detail, impact: /\d/.test(o.impact || '') ? o.impact : '', money: o.money || 0, moneyKind: o.money ? 'gain' : '', part: OPP_PART[o.kind] || null,
        href: OPP_HREF[o.tab] || '/seo#quang-cao', cta: 'Xem chi tiết' });
    }
    const D = safe(() => makeAnalytics(db).report(R30), null);
    for (const x of D?.ideas || []) {
      if (x.level === 'ok' && !/thêm thành từ khóa/.test(x.title)) continue;
      const [part, href] = IDEA[x.area] || [null, '/analytics'];
      out.push({ id: 'idea:' + x.area + '|' + norm(x.title).replace(/[\d.,%₫]+/g, '#').slice(0, 80), src: 'idea', level: x.level === 'bad' || x.level === 'warn' ? 'warning' : 'info', perm: 'optimize.view',
        title: x.title, detail: x.detail, impact: '', money: 0, part, href, cta: 'Xem số liệu' });
    }
    const C = safe(() => ws.kpi.cro(R30), null);
    for (const o of C?.hasData ? C.opportunities || [] : []) {
      out.push({ id: 'cro:' + norm(o.title).replace(/[\d.,%]+/g, '#').slice(0, 80), src: 'cro', level: 'info', perm: 'convert.view',
        title: o.title, detail: [o.detail, o.how].filter(Boolean).join(' '), impact: o.extra ? `+${Math.round(o.extra * 10) / 10} khách / tháng` : '',
        money: o.value || 0, moneyKind: o.value ? 'gain' : '', moneyNote: o.value ? 'ước tính nếu đạt tỉ lệ ra khách mục tiêu' : '', part: 'landing', href: o.link || '/convert#phan-tich', cta: o.link ? 'Mở trang' : 'Xem phễu' });
    }
    slow = { at: t, items: out };
    return out;
  }

  // full = false: chỉ nguồn nhanh (Tổng quan, số trên menu); true: mọi nguồn (trang Việc cần làm)
  function list(u, { full = false } = {}) {
    const t = now(), hide = hidden(), items = [];
    for (const x of safe(() => ws.today.list(t), [])) {
      const { loss, lossKind, lossNote, ...rest } = x;
      items.push({ ...rest, id: 'alert:' + x.key + (x.key === 'anomaly' || x.key === 'tracking' ? ':' + norm(x.title).replace(/[\d.,%₫]+/g, '#').slice(0, 60) : ''), src: 'alert', part: PART_OF[x.key] || (x.key === 'inbox' ? 'sales' : null),
        money: loss > 0 ? Math.round(loss) : 0, moneyKind: loss > 0 ? lossKind || 'loss' : '', moneyNote: loss > 0 ? lossNote || '' : '', impact: '' });
    }
    const linked = linkedTasks(u);
    if (u && ws.id) {
      for (const k of safe(() => tasks.list(u, { scope: 'all', ws: ws.id, status: 'open' }), []).slice(0, 20)) {
        if (String(k.ref || '').startsWith('item|')) continue; // việc giao từ thẻ → hiện trên chính thẻ đó
        items.push({ key: 'task', id: 'task:' + k.id, src: 'task', taskId: k.id, level: k.overdue ? 'critical' : 'warning', perm: 'login', title: k.title,
          detail: `${k.assigneeName ? 'Giao cho ' + k.assigneeName : 'Chưa giao'} · hạn ${new Date(k.due_at + 7 * 3600_000).toISOString().slice(5, 10).split('-').reverse().join('/')}${k.overdue ? ' (quá hạn)' : ''}`,
          href: k.link || '/tasks', cta: k.link ? 'Làm' : 'Mở việc', canDone: can(u, 'tasks.manage') || k.assignee === u.id, mine: k.assignee === u.id, part: null, money: 0, impact: '' });
      }
    }
    const R = safe(() => ws.coach.routine(t), { items: [], week: '' }), dup = new Set(['critical', 'waste', 'rules', 'ads', 'fraud']);
    for (const x of R.items) {
      if (x.auto || x.done || dup.has(x.key)) continue;
      items.push({ key: 'week_' + x.key, id: 'week:' + x.key, src: 'week', wk: x.key, level: 'warning', perm: 'optimize.view', title: x.title, detail: x.detail,
        why: x.why, href: x.href, cta: x.cta || 'Xem', part: WEEK_PART[x.key] || null, money: 0, impact: '' });
    }
    if (full) items.push(...slowItems(t));
    // Lọc quyền, việc đã hoãn / bỏ qua, việc trùng (cùng tiêu đề)
    const seen = new Set(), out = [], hiddenItems = [];
    for (const x of items) {
      if (u && !can(u, x.perm || 'login')) continue;
      const hv = hide[x.id];
      if (hv && until(hv) > t) {
        // Việc Gấp bị ẩn vẫn được báo ở đầu danh sách (kèm lý do, người ẩn) — không để lỗi gấp biến mất trong im lặng
        if (x.level === 'critical') hiddenItems.push({ id: x.id, title: x.title, level: x.level, until: until(hv), reason: hv.reason || '', by: hv.by || '', at: hv.at || null, href: x.href, cta: x.cta });
        continue;
      }
      const k = norm(x.title), tp = topic(x);
      if (seen.has(k) || seen.has(x.id) || (tp && x.src !== 'alert' && seen.has('#' + tp))) continue;
      seen.add(k); seen.add(x.id); if (tp) seen.add('#' + tp);
      const lt = linked.get(x.id);
      out.push({ ...(x.src === 'alert' && ws.fixes ? ws.fixes.decorate(x) : x), srcLabel: SRC[x.src] || '', levelLabel: LEVEL_LABEL[x.level] || '',
        // Dài hạn: SEO / nội dung — không lẫn vào việc làm trong ngày
        horizon: String(x.href || '').startsWith('/seo') ? 'long' : 'now',
        ...(lt ? { task: lt } : {}) });
    }
    // Gom việc cùng nguyên nhân (≥ 2 việc) thành 1 nhóm
    const groups = [];
    for (const [cause, meta] of Object.entries(CAUSE)) {
      const mem = out.filter((x) => x.cause === cause);
      if (mem.length < 2) continue;
      const gid = 'g:' + cause, lead = mem.find((x) => x.key === 'tracking') || mem.find((x) => x.fix) || mem[0];
      for (const x of mem) x.group = gid;
      groups.push({ id: gid, cause, title: meta.title(mem.length), detail: meta.detail, level: mem.some((x) => x.level === 'critical') ? 'critical' : mem.some((x) => x.level === 'warning') ? 'warning' : 'info',
        // Tiền của nhóm: lấy việc lớn nhất (các việc cùng gốc thường đếm trùng cùng một khoản tiền)
        money: Math.max(0, ...mem.map((x) => x.money || 0)), moneyKind: mem.reduce((a, x) => ((x.money || 0) > (a.money || 0) ? x : a), {}).moneyKind || '',
        lead: lead.id, ids: mem.map((x) => x.id), ...(linked.get(gid) ? { task: linked.get(gid) } : {}) });
    }
    // Điểm ưu tiên cho chế độ "Hôm nay": mức độ trước, rồi tiền (tiền "rủi ro" tính nửa), việc dài hạn xuống cuối
    const W = { critical: 1e12, warning: 1e11, info: 0 }, MK = { loss: 1, risk: 0.5, gain: 0.3 };
    for (const x of out) x.rank = (x.horizon === 'long' ? -1e13 : 0) + (W[x.level] || 0) + (x.money || 0) * (MK[x.moneyKind] ?? 0) + (x.task?.overdue ? 5e11 : 0);
    out.sort((a, b) => L[a.level] - L[b.level] || (b.money || 0) * (MK[b.moneyKind] ?? 0) - (a.money || 0) * (MK[a.moneyKind] ?? 0));
    const hiddenN = Object.values(hide).filter((v) => until(v) > t).length;
    return { wsId: ws.id || 0, items: out, groups, hidden: hiddenN, hiddenItems, week: R.week,
      counts: { all: out.length, critical: out.filter((x) => x.level === 'critical').length, long: out.filter((x) => x.horizon === 'long').length, hiddenCritical: hiddenItems.length } };
  }

  // Hoãn 7 ngày / bỏ qua 30 ngày (days = 0: hiện lại)
  // Việc Gấp: bắt buộc ghi lý do và chỉ ẩn tối đa 7 ngày; vẫn được nhắc ở đầu danh sách
  function hide(id, days, { reason = '', by = '' } = {}) {
    id = String(id || '').slice(0, 300); if (!id) throw new Error('Thiếu việc');
    let d = Number(days); if (![0, 7, 30].includes(d)) throw new Error('Số ngày không hợp lệ');
    const h = hidden(), t = now();
    for (const [k, v] of Object.entries(h)) if (until(v) <= t) delete h[k];
    if (!d) { delete h[id]; settings.set({ 'actions.hide': JSON.stringify(h) }); return { ok: true }; }
    const x = safe(() => list(null, { full: false }).items.find((i) => i.id === id), null);
    const why = String(reason || '').trim().slice(0, 300);
    if (x?.level === 'critical') {
      if (why.length < 3) throw new Error('Việc Gấp: ghi lý do trước khi ẩn (vd. "đã kiểm tra, do khách tắt web bảo trì")');
      d = 7;
    }
    h[id] = { until: t + d * DAY, reason: why, by: String(by || '').slice(0, 80), title: x?.title?.slice(0, 200) || '', level: x?.level || '', at: t };
    settings.set({ 'actions.hide': JSON.stringify(h) });
    return { ok: true, days: d };
  }
  function unhideAll() { settings.set({ 'actions.hide': '{}' }); return { ok: true }; }
  return { list, hide, unhideAll };
}
