// Đội sale: chia lead lần lượt, nhắc gọi ngay (tốc độ phản hồi), báo quản lý khi để lâu,
// nhắc chăm sóc lại lead chưa chốt (ngày 1/3/7) kèm gợi ý câu nói, email cảm ơn tự động, bảng xếp hạng sale.
import { toRange } from './range.js';
import { sendMail } from './mailer.js';
import { STATUSES } from './leads.js';

const DAY = 86400_000, MIN = 60_000;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const str = (v, n) => String(v ?? '').trim().slice(0, n);

export const DEFAULT_SALES = {
  reps: [],                 // [{ name, tg: '@username', active: true, max: 0 }] — max: số lead đang chờ xử lý tối đa (0 = không giới hạn)
  assign: 'round',          // round = chia lần lượt | load = ai ít lead đang mở nhất | off = không chia
  routes: [],               // [{ field: 'campaign' | 'keyword' | 'page' | 'source', contains: 'chữ', rep: 'Tên sale' }] — ưu tiên trước khi chia đều
  remindMin: 5, escalateMin: 15, manager: '',
  slaMin: 15,               // cam kết gọi khách trong bao nhiêu phút làm việc
  reassignMin: 0,           // quá chừng ấy phút chưa gọi → chuyển cho sale khác (0 = tắt)
  work: { start: 8, end: 20, days: [1, 2, 3, 4, 5, 6] }, // giờ làm việc (giờ VN), 0 = Chủ nhật
  followup: { on: true, days: [1, 3, 7] },
  email: {
    on: false,
    subject: '{cong_ty} cảm ơn {ten} đã quan tâm',
    body: 'Chào {ten},\n\n{cong_ty} cảm ơn anh/chị đã quan tâm đến {nhu_cau}. Bộ phận tư vấn đã liên hệ và sẽ hỗ trợ anh/chị đến khi hoàn tất.\n\nNếu cần trao đổi thêm, anh/chị chỉ cần trả lời email này.\n\nTrân trọng,\n{sale} — {cong_ty}',
  },
};

export function readSales(settings) {
  let s = {};
  try { s = JSON.parse(settings.get('sales') || '{}'); } catch { /* dùng mặc định */ }
  return { ...DEFAULT_SALES, ...s, routes: Array.isArray(s.routes) ? s.routes : [], work: { ...DEFAULT_SALES.work, ...(s.work || {}) }, followup: { ...DEFAULT_SALES.followup, ...(s.followup || {}) },
    email: { ...DEFAULT_SALES.email, ...(s.email || {}) }, reps: Array.isArray(s.reps) ? s.reps : [] };
}

export function validateSales(b, cur) {
  const num = (v, lo, hi, name) => { const n = Number(v); if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(`${name} phải từ ${lo} đến ${hi}`); return n; };
  const tg = (v) => { const t = str(v, 40).replace(/^@?/, ''); if (t && !/^[A-Za-z0-9_]{4,32}$/.test(t)) throw new Error(`Tên Telegram "${v}" không hợp lệ (dạng @ten_dang_nhap)`); return t ? '@' + t : ''; };
  const out = { ...cur };
  if (b.reps !== undefined) {
    if (!Array.isArray(b.reps) || b.reps.length > 30) throw new Error('Danh sách sale không hợp lệ');
    const names = new Set();
    out.reps = b.reps.filter((r) => str(r?.name, 60)).map((r) => {
      const name = str(r.name, 60);
      if (names.has(name.toLowerCase())) throw new Error(`Trùng tên sale "${name}"`);
      names.add(name.toLowerCase());
      const phone = str(r.phone, 20).replace(/[^\d+]/g, '');
      if (phone && !/^(0|\+?84)\d{9}$/.test(phone)) throw new Error(`Số Zalo của "${name}" không hợp lệ`);
      return { name, tg: tg(r.tg), phone, active: r.active !== false, max: r.max ? num(r.max, 0, 500, `Giới hạn lead của "${name}"`) : 0 };
    });
  }
  if (b.assign !== undefined) out.assign = ['off', 'load'].includes(b.assign) ? b.assign : 'round';
  if (b.routes !== undefined) {
    if (!Array.isArray(b.routes) || b.routes.length > 20) throw new Error('Tối đa 20 quy tắc chia lead');
    const names = new Set(out.reps.map((r) => r.name));
    out.routes = b.routes.filter((r) => str(r?.contains, 80)).map((r) => {
      if (!ROUTE_FIELDS[r.field]) throw new Error('Loại quy tắc chia lead không hợp lệ');
      if (!names.has(str(r.rep, 60))) throw new Error(`Quy tắc "${str(r.contains, 80)}": chưa có sale tên "${str(r.rep, 60)}" trong danh sách`);
      return { field: r.field, contains: str(r.contains, 80), rep: str(r.rep, 60) };
    });
  }
  if (b.slaMin !== undefined) out.slaMin = num(b.slaMin, 1, 1440, 'Cam kết gọi (phút)');
  if (b.reassignMin !== undefined) out.reassignMin = num(b.reassignMin, 0, 1440, 'Phút chuyển sale khác');
  if (b.remindMin !== undefined) out.remindMin = num(b.remindMin, 1, 240, 'Phút nhắc gọi');
  if (b.escalateMin !== undefined) out.escalateMin = num(b.escalateMin, 2, 1440, 'Phút báo quản lý');
  if (out.escalateMin <= out.remindMin) throw new Error('Thời gian báo quản lý phải lâu hơn thời gian nhắc sale');
  if (out.reassignMin && out.reassignMin <= out.remindMin) throw new Error('Thời gian chuyển sale khác phải lâu hơn thời gian nhắc sale');
  if (b.manager !== undefined) out.manager = tg(b.manager);
  if (b.work) {
    const start = num(b.work.start, 0, 23, 'Giờ bắt đầu'), end = num(b.work.end, 1, 24, 'Giờ kết thúc');
    if (end <= start) throw new Error('Giờ kết thúc phải sau giờ bắt đầu');
    const days = [...new Set((b.work.days || []).map(Number).filter((d) => d >= 0 && d <= 6))].sort();
    if (!days.length) throw new Error('Chọn ít nhất 1 ngày làm việc');
    out.work = { start, end, days };
  }
  if (b.followup) {
    const days = [...new Set((b.followup.days || []).map(Number).filter((d) => Number.isInteger(d) && d >= 1 && d <= 60))].sort((a, b2) => a - b2).slice(0, 5);
    out.followup = { on: !!b.followup.on, days: days.length ? days : [1, 3, 7] };
  }
  if (b.email) {
    out.email = { on: !!b.email.on, subject: str(b.email.subject, 150) || DEFAULT_SALES.email.subject, body: str(b.email.body, 3000) || DEFAULT_SALES.email.body };
  }
  return out;
}

export const ROUTE_FIELDS = { campaign: 'Chiến dịch', keyword: 'Từ khóa', page: 'Trang web', source: 'Nguồn (web / call / zalo)' };

// ---- Giờ làm việc (giờ Việt Nam) ----
const vnParts = (ms) => { const d = new Date(ms + 7 * 3600_000); return { day: d.getUTCDay(), hour: d.getUTCHours(), dayStart: ms - ((ms + 7 * 3600_000) % DAY) }; };
export function inWork(now, w) { const p = vnParts(now); return w.days.includes(p.day) && p.hour >= w.start && p.hour < w.end; }
// Số phút làm việc giữa 2 thời điểm (lead đến lúc 22h thì tính từ 8h sáng hôm sau)
export function workMinutes(from, to, w) {
  if (to <= from) return 0;
  let total = 0;
  for (let ds = vnParts(from).dayStart; ds < to && total < 1e7; ds += DAY) {
    if (!w.days.includes(vnParts(ds + 3600_000).day)) continue;
    const a = Math.max(from, ds + w.start * 3600_000), b = Math.min(to, ds + w.end * 3600_000);
    if (b > a) total += b - a;
    if (ds - vnParts(from).dayStart > 400 * DAY) break;
  }
  return total / MIN;
}

const SCRIPTS = [
  'Chào anh/chị {ten}, em là {sale} bên {cong_ty}. Hôm trước anh/chị có quan tâm {nhu_cau}. Em gọi lại xem anh/chị đã xem thông tin/báo giá chưa, còn băn khoăn gì để em hỗ trợ thêm ạ?',
  'Chào anh/chị {ten}, em {sale} bên {cong_ty} đây ạ. Về {nhu_cau}, bên em vừa làm cho một khách tương tự và có kết quả tốt, em gửi anh/chị tham khảo nhé. Anh/chị tiện trao đổi 5 phút không ạ?',
  'Chào anh/chị {ten}, em {sale} bên {cong_ty}. Em gọi lần cuối về {nhu_cau}: nếu anh/chị vẫn quan tâm em giữ ưu đãi cho mình, còn chưa phù hợp thì em xin phép không làm phiền ạ.',
];

export function makeSales({ db, settings, send = null, enabledTg = () => false, buttons = () => false, dashUrl = () => '', company = () => '', tag = '' }) {
  const cfg = () => readSales(settings);
  const log = (leadId, kind, who, note, now = Date.now()) => db.prepare('INSERT INTO lead_log (lead_id, at, kind, who, note) VALUES (?,?,?,?,?)').run(leadId, now, kind, who || null, note || null);
  const repOf = (name) => cfg().reps.find((r) => r.name === name) || null;
  const who = (name) => { const r = repOf(name); return name ? `<b>${esc(name)}</b>${r?.tg ? ' ' + esc(r.tg) : ''}` : 'chưa giao ai'; };
  const fill = (tpl, l, extra = {}) => tpl.replace(/\{(\w+)\}/g, (m, k) => ({
    ten: l.name || 'anh/chị', sale: l.assigned_to || 'tư vấn viên', cong_ty: company() || 'bên em',
    nhu_cau: (l.message || '').replace(/\s+/g, ' ').slice(0, 80) || (l.keyword ? `"${l.keyword}"` : 'dịch vụ bên em'), ...extra,
  })[k] ?? m);

  // Lead đang mở của từng sale (mới / đã liên hệ chưa chốt, 30 ngày)
  const openLoad = (now) => new Map(db.prepare(`SELECT assigned_to n, COUNT(*) c FROM leads WHERE assigned_to IS NOT NULL AND status IN ('new','contacted')
    AND quality != 'spam' AND created_at > ? GROUP BY assigned_to`).all(now - 30 * DAY).map((r) => [r.n, r.c]));
  // Sale nhận lead: quy tắc riêng (chiến dịch / từ khóa / trang / nguồn) → chia đều (lần lượt hoặc ít việc nhất); bỏ qua sale đã đủ giới hạn
  function pick(l, now, exclude = null) {
    const c = cfg();
    const load = openLoad(now);
    const reps = c.reps.filter((r) => r.active && r.name !== exclude);
    if (!reps.length) return null;
    const free = reps.filter((r) => !r.max || (load.get(r.name) || 0) < r.max);
    const val = { campaign: [l.campaign_name, l.utm_campaign], keyword: [l.keyword, l.utm_term], page: [l.page_url], source: [l.source, l.form] };
    for (const rt of c.routes) {
      const rep = free.find((r) => r.name === rt.rep);
      if (rep && (val[rt.field] || []).some((v) => v && String(v).toLowerCase().includes(rt.contains.toLowerCase()))) return { rep, why: `quy tắc ${ROUTE_FIELDS[rt.field].toLowerCase()} chứa "${rt.contains}"` };
    }
    const pool = free.length ? free : reps; // ai cũng đủ giới hạn → vẫn chia cho người ít việc nhất
    if (c.assign === 'load' || !free.length) {
      const rep = pool.map((r, i) => ({ r, i, n: load.get(r.name) || 0 })).sort((a, b) => a.n - b.n || a.i - b.i)[0].r;
      return { rep, why: free.length ? 'ít lead đang mở nhất' : 'mọi sale đã đủ giới hạn — chọn người ít việc nhất' };
    }
    const last = new Map(db.prepare('SELECT assigned_to n, MAX(id) t FROM leads WHERE assigned_to IS NOT NULL GROUP BY assigned_to').all().map((r) => [r.n, r.t]));
    return { rep: pool.map((r, i) => ({ r, i, t: last.get(r.name) ?? -1 })).sort((a, b) => a.t - b.t || a.i - b.i)[0].r, why: 'chia lần lượt' };
  }
  const leadFull = (id) => db.prepare(`SELECT l.*, m.campaign_name, m.keyword FROM leads l LEFT JOIN gclid_map m ON m.gclid = l.gclid WHERE l.id = ?`).get(id);

  function assign(id, quality, now = Date.now()) {
    const c = cfg();
    if (c.assign === 'off' || quality === 'spam') return null;
    const l = leadFull(id);
    if (!l || l.assigned_to) return l?.assigned_to || null;
    const p = pick(l, now);
    if (!p) return null;
    db.prepare('UPDATE leads SET assigned_to = ? WHERE id = ?').run(p.rep.name, id);
    log(id, 'assign', null, `${p.rep.name} (${p.why})`, now);
    return p.rep.name;
  }

  // Quá hạn chưa gọi → chuyển cho sale khác (mỗi lead 1 lần), chạy cả khi chưa nối Telegram
  async function reassignLate(now = Date.now()) {
    const c = cfg();
    if (!c.reassignMin || c.assign === 'off') return 0;
    let n = 0;
    for (const l of waiting()) {
      if (!l.assigned_to || workMinutes(l.created_at, now, c.work) < c.reassignMin) continue;
      if (db.prepare("SELECT 1 FROM lead_log WHERE lead_id = ? AND kind = 'reassign'").get(l.id)) continue;
      const p = pick(leadFull(l.id), now, l.assigned_to);
      if (!p) continue;
      db.prepare('UPDATE leads SET assigned_to = ?, remind_level = 0 WHERE id = ?').run(p.rep.name, l.id);
      log(l.id, 'reassign', null, `${l.assigned_to} → ${p.rep.name} (quá ${c.reassignMin} phút chưa gọi)`, now);
      n++;
      if (send && enabledTg()) await send(`🔀 <b>Lead #${l.id} chuyển cho ${who(p.rep.name)}</b> — ${esc(l.assigned_to)} chưa gọi sau ${c.reassignMin} phút\n${leadLine(l)}`,
        markup([{ text: '📞 Đã liên hệ', callback_data: `${tag}ld|${l.id}|contacted` }]));
    }
    return n;
  }

  const waiting = () => db.prepare(`SELECT l.*, m.keyword FROM leads l LEFT JOIN gclid_map m ON m.gclid = l.gclid
    WHERE l.status = 'new' AND l.quality != 'spam' AND l.contacted_at IS NULL AND (l.source = 'web' OR l.form = 'call-tracking') AND l.created_at > ?
    ORDER BY l.created_at`).all(Date.now() - 3 * DAY);

  const leadLine = (l) => [l.name ? esc(l.name) : null, l.phone ? `📞 <b>${esc(l.phone)}</b>` : null, l.message ? `📝 ${esc(l.message.slice(0, 120))}` : null, l.win_score != null ? `🎯 ${l.win_score}%` : null].filter(Boolean).join(' · ');
  const markup = (rows) => (buttons() ? { reply_markup: { inline_keyboard: [rows] } } : {});

  async function tick(now = Date.now()) {
    const c = cfg();
    const reassigned = await reassignLate(now);
    if (!send || !enabledTg()) return { reminded: 0, followups: 0, reassigned };
    let reminded = 0, followups = 0;
    // 1) Nhắc gọi lead mới / báo quản lý
    for (const l of waiting()) {
      const m = workMinutes(l.created_at, now, c.work);
      if (l.remind_level < 1 && m >= c.remindMin) {
        db.prepare('UPDATE leads SET remind_level = 1 WHERE id = ?').run(l.id);
        log(l.id, 'remind', null, `${Math.round(m)} phút`, now);
        await send(`⏰ <b>Lead #${l.id} chưa được gọi sau ${Math.round(m)} phút</b> — ${who(l.assigned_to)}\n${leadLine(l)}\nGọi trong 5 phút đầu, khả năng chốt cao hơn nhiều so với gọi sau vài giờ.`,
          markup([{ text: '📞 Đã liên hệ', callback_data: `${tag}ld|${l.id}|contacted` }, { text: '🚫 Rác', callback_data: `${tag}ld|${l.id}|junk` }]));
        reminded++;
      } else if (l.remind_level === 1 && m >= c.escalateMin) {
        db.prepare('UPDATE leads SET remind_level = 2 WHERE id = ?').run(l.id);
        log(l.id, 'escalate', null, `${Math.round(m)} phút`, now);
        await send(`🚨 <b>Báo quản lý${c.manager ? ' ' + esc(c.manager) : ''}: lead #${l.id} đã chờ ${Math.round(m)} phút chưa ai gọi</b> (${who(l.assigned_to)})\n${leadLine(l)}`,
          markup([{ text: '📞 Đã liên hệ', callback_data: `${tag}ld|${l.id}|contacted` }]));
        reminded++;
      }
    }
    // 2) Nhắc chăm sóc lại lead đã liên hệ nhưng chưa chốt (chỉ trong giờ làm việc)
    if (c.followup.on && inWork(now, c.work)) {
      const rows = db.prepare(`SELECT l.*, m.keyword FROM leads l LEFT JOIN gclid_map m ON m.gclid = l.gclid
        WHERE l.status = 'contacted' AND l.contacted_at IS NOT NULL AND l.fu_step < ? AND l.contacted_at > ?`).all(c.followup.days.length, now - 90 * DAY);
      for (const l of rows) {
        const dueAt = l.contacted_at + c.followup.days[l.fu_step] * DAY;
        if (now < dueAt) continue;
        const step = l.fu_step + 1;
        db.prepare('UPDATE leads SET fu_step = ? WHERE id = ?').run(step, l.id);
        log(l.id, 'followup_tg', null, `Lần ${step}`, now);
        const script = fill(SCRIPTS[Math.min(step - 1, SCRIPTS.length - 1)], l);
        await send(`🔁 <b>Chăm sóc lại lead #${l.id} (lần ${step}/${c.followup.days.length}, ${c.followup.days[l.fu_step]} ngày sau khi gọi)</b> — ${who(l.assigned_to)}\n${leadLine(l)}\n💬 Gợi ý: <i>${esc(script)}</i>`,
          markup([{ text: '📞 Đã gọi lại', callback_data: `${tag}fu|${l.id}` }, { text: '🏆 Chốt đơn', callback_data: `${tag}ld|${l.id}|won` }, { text: '❌ Không mua', callback_data: `${tag}ld|${l.id}|lost` }]));
        followups++;
        if (step === 1) await emailLead(l, now).catch((e) => log(l.id, 'email_error', null, e.message, now));
      }
    }
    return { reminded, followups, reassigned };
  }

  const smtp = () => ({ host: settings.get('agency.smtpHost'), port: Number(settings.get('agency.smtpPort')) || 465, user: settings.get('agency.smtpUser'),
    pass: settings.get('agency.smtpPass'), from: settings.get('agency.smtpFrom') || settings.get('agency.smtpUser'), fromName: company() || settings.get('agency.name') });

  // Email cảm ơn / chăm sóc (1 lần, sau khi sale đã gọi) — có dòng từ chối nhận theo quy định chống thư rác
  async function emailLead(l, now = Date.now()) {
    const c = cfg(), s = smtp();
    if (!c.email.on || !l.email || !s.host || !s.pass) return false;
    if (db.prepare("SELECT 1 FROM lead_log WHERE lead_id = ? AND kind = 'email'").get(l.id)) return false;
    const subject = fill(c.email.subject, l).replace(/[\r\n]+/g, ' ');
    const text = fill(c.email.body, l) + '\n\n—\nNếu không muốn nhận email từ chúng tôi, vui lòng trả lời "KHÔNG NHẬN".';
    await sendMail(s, { to: l.email, subject, text, html: `<div style="font:15px/1.6 Arial,sans-serif;color:#222">${esc(text).replace(/\n/g, '<br>')}</div>` });
    log(l.id, 'email', null, subject, now);
    return true;
  }

  function followupDone(id, by, now = Date.now()) {
    const l = db.prepare('SELECT id FROM leads WHERE id = ?').get(id);
    if (!l) return 'Không tìm thấy lead';
    log(id, 'followup', by, 'Đã gọi lại', now);
    db.prepare('UPDATE leads SET updated_at = ? WHERE id = ?').run(now, id);
    return `Đã ghi nhận gọi lại lead #${id}`;
  }

  // Bảng xếp hạng sale
  function board(days = 30, now = Date.now()) {
    const c = cfg(), R = toRange(days, now);
    const rows = db.prepare(`SELECT id, assigned_to, created_at, contacted_at, status, value FROM leads
      WHERE created_at BETWEEN ? AND ? AND quality != 'spam' AND (source = 'web' OR form = 'call-tracking')`).all(R.since, R.until);
    const by = new Map();
    for (const l of rows) {
      const k = l.assigned_to || '';
      if (!by.has(k)) by.set(k, { name: k, leads: 0, contacted: 0, fast: 0, mins: [], won: 0, revenue: 0, waiting: 0 });
      const r = by.get(k);
      r.leads++;
      if (l.contacted_at) { r.contacted++; const m = workMinutes(l.created_at, l.contacted_at, c.work); r.mins.push(m); if (m <= c.remindMin) r.fast++; }
      else if (l.status === 'new') r.waiting++;
      if (l.status === 'won') { r.won++; r.revenue += l.value || 0; }
    }
    const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return Math.round(s[Math.floor(s.length / 2)] * 10) / 10; };
    const out = [...by.values()].map((r) => ({ name: r.name, tg: repOf(r.name)?.tg || '', leads: r.leads, contacted: r.contacted, waiting: r.waiting,
      fastRate: r.contacted ? r.fast / r.contacted : null, medianMin: median(r.mins), won: r.won, revenue: r.revenue, closeRate: r.leads ? r.won / r.leads : null }));
    out.sort((a, b) => b.won - a.won || b.revenue - a.revenue || (a.medianMin ?? 1e9) - (b.medianMin ?? 1e9));
    const all = out.reduce((a, r) => ({ leads: a.leads + r.leads, contacted: a.contacted + r.contacted, won: a.won + r.won }), { leads: 0, contacted: 0, won: 0 });
    const fastAll = rows.filter((l) => l.contacted_at && workMinutes(l.created_at, l.contacted_at, c.work) <= c.remindMin).length;
    return { reps: out, total: { ...all, fastRate: all.contacted ? fastAll / all.contacted : null } };
  }

  // ---------- SLA: tỉ lệ khách được gọi trong thời gian cam kết (chỉ tính giờ làm việc) ----------
  function sla(range = 30, now = Date.now()) {
    const c = cfg(), R = toRange(range, now);
    const rows = db.prepare(`SELECT id, name, phone, assigned_to, created_at, contacted_at, status FROM leads
      WHERE created_at BETWEEN ? AND ? AND quality != 'spam' AND (source = 'web' OR form = 'call-tracking')`).all(R.since, R.until);
    const by = new Map(), days = new Map();
    const tot = { met: 0, missed: 0, open: 0 };
    const breaches = [];
    for (const l of rows) {
      const k = l.assigned_to || '';
      if (!by.has(k)) by.set(k, { name: k, met: 0, missed: 0, open: 0 });
      const r = by.get(k), d = new Date(l.created_at + 7 * 3600_000).toISOString().slice(0, 10);
      if (!days.has(d)) days.set(d, { date: d, met: 0, missed: 0 });
      let state;
      if (l.contacted_at) state = workMinutes(l.created_at, l.contacted_at, c.work) <= c.slaMin ? 'met' : 'missed';
      else if (l.status !== 'new') state = 'met'; // đã xử lý (chốt / rác…) mà không bấm "đã liên hệ" → không tính trễ
      else {
        const m = workMinutes(l.created_at, now, c.work);
        state = m > c.slaMin ? 'missed' : 'open';
      }
      r[state]++; tot[state]++;
      if (state !== 'open') days.get(d)[state]++;
    }
    // Lead đang trễ lúc này (không phụ thuộc khoảng ngày đang xem)
    for (const l of waiting()) {
      const m = workMinutes(l.created_at, now, c.work);
      if (m > c.slaMin) breaches.push({ id: l.id, name: l.name, phone: l.phone, assigned_to: l.assigned_to, minutes: Math.round(m), score: l.win_score ?? null });
    }
    const rate = (x) => (x.met + x.missed ? x.met / (x.met + x.missed) : null);
    return { slaMin: c.slaMin, rate: rate(tot), ...tot, reps: [...by.values()].map((r) => ({ ...r, rate: rate(r) })).sort((a, b) => (a.rate ?? 2) - (b.rate ?? 2)),
      days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)).map((x) => ({ ...x, rate: rate(x) })), breaches: breaches.sort((a, b) => b.minutes - a.minutes).slice(0, 50) };
  }

  function status(range = 30, now = Date.now()) {
    const c = cfg(), R = toRange(range, now);
    const smtpOk = !!(settings.get('agency.smtpHost') && settings.get('agency.smtpPass'));
    return {
      config: c, smtpOk, statuses: STATUSES, board: board(R, now), sla: sla(R, now), routeFields: ROUTE_FIELDS, range: { from: R.from, to: R.to, days: R.days },
      waiting: waiting().map((l) => ({ id: l.id, name: l.name, phone: l.phone, assigned_to: l.assigned_to, created_at: l.created_at, minutes: Math.round(workMinutes(l.created_at, now, c.work)), remind_level: l.remind_level, score: l.win_score ?? null }))
        // Khách dễ chốt lên trước (cùng mức thì khách chờ lâu trước)
        .sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.created_at - b.created_at),
      followups: db.prepare(`SELECT g.at, g.kind, g.who, g.note, l.id lead_id, l.name, l.assigned_to FROM lead_log g JOIN leads l ON l.id = g.lead_id
        WHERE g.kind IN ('followup','followup_tg','email','escalate','reassign') AND g.at BETWEEN ? AND ? ORDER BY g.at DESC LIMIT 100`).all(R.since, R.until),
    };
  }

  function saveConfig(b, range) { settings.set({ sales: JSON.stringify(validateSales(b, cfg())) }); return status(range); }

  return { config: cfg, assign, sla, reassignLate, tick, followupDone, emailLead, board, status, saveConfig, repTag: (name) => repOf(name)?.tg || '', log };
}
