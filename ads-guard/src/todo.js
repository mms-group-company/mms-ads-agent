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
export const SRC = { alert: 'Cảnh báo', task: 'Việc được giao', week: 'Kiểm tra định kỳ', opp: 'Cơ hội', idea: 'Gợi ý từ số liệu', cro: 'Website' };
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
  const hidden = () => { try { return JSON.parse(settings.get('actions.hide') || '{}') || {}; } catch { return {}; } };
  // Nguồn chậm (phân tích 28–30 ngày) → giữ 10 phút
  let slow = null;

  function slowItems(t) {
    if (slow && t - slow.at < 10 * 60_000) return slow.items;
    const out = [];
    const R28 = rangeFromQuery(new URLSearchParams(), { def: 28, now: t }), R30 = rangeFromQuery(new URLSearchParams(), { def: 30, now: t });
    for (const o of safe(() => ws.insights.opportunities(R28, t).items, [])) {
      if (o.state === 'done') continue;
      out.push({ id: 'opp:' + o.key, src: 'opp', level: o.kind === 'measure' || o.kind === 'conv' ? 'warning' : 'info', perm: 'optimize.view',
        title: o.title, detail: o.detail, impact: o.impact || '', money: o.money || 0, part: OPP_PART[o.kind] || null,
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
        money: o.value || 0, part: 'landing', href: o.link || '/convert#phan-tich', cta: o.link ? 'Mở' : 'Xem phễu' });
    }
    slow = { at: t, items: out };
    return out;
  }

  // full = false: chỉ nguồn nhanh (Tổng quan, số trên menu); true: mọi nguồn (trang Việc cần làm)
  function list(u, { full = false } = {}) {
    const t = now(), hide = hidden(), items = [];
    for (const x of safe(() => ws.today.list(t), [])) {
      items.push({ ...x, id: 'alert:' + x.key + (x.key === 'anomaly' || x.key === 'tracking' ? ':' + norm(x.title).replace(/[\d.,%₫]+/g, '#').slice(0, 60) : ''), src: 'alert', part: PART_OF[x.key] || (x.key === 'inbox' ? 'sales' : null), money: 0, impact: '' });
    }
    if (u && ws.id) {
      for (const k of safe(() => tasks.list(u, { scope: 'all', ws: ws.id, status: 'open' }), []).slice(0, 20)) {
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
    const seen = new Set(), out = [];
    for (const x of items) {
      if (u && !can(u, x.perm || 'login')) continue;
      if (hide[x.id] && hide[x.id] > t) continue;
      const k = norm(x.title), tp = topic(x); if (seen.has(k) || seen.has(x.id) || (tp && seen.has('#' + tp))) continue;
      seen.add(k); seen.add(x.id); if (tp) seen.add('#' + tp);
      out.push({ ...(x.src === 'alert' && ws.fixes ? ws.fixes.decorate(x) : x), srcLabel: SRC[x.src] || '' });
    }
    out.sort((a, b) => L[a.level] - L[b.level] || (b.money || 0) - (a.money || 0));
    const hiddenN = Object.values(hide).filter((v) => v > t).length;
    return { wsId: ws.id || 0, items: out, hidden: hiddenN, week: R.week, counts: { all: out.length, critical: out.filter((x) => x.level === 'critical').length } };
  }

  // Hoãn 7 ngày / bỏ qua 30 ngày (days = 0: hiện lại)
  function hide(id, days) {
    id = String(id || '').slice(0, 300); if (!id) throw new Error('Thiếu việc');
    const d = Number(days); if (![0, 7, 30].includes(d)) throw new Error('Số ngày không hợp lệ');
    const h = hidden(), t = now();
    for (const [k, v] of Object.entries(h)) if (v <= t) delete h[k];
    if (d) h[id] = t + d * DAY; else delete h[id];
    settings.set({ 'actions.hide': JSON.stringify(h) });
    return { ok: true };
  }
  function unhideAll() { settings.set({ 'actions.hide': '{}' }); return { ok: true }; }
  return { list, hide, unhideAll };
}
