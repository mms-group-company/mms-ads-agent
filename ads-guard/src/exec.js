// 69–72, 75, 77, 85. Điều hành cấp agency (cho CEO / Founder):
// 69. Bảng điều hành 1 trang: mọi khách — chi phí, khách tiềm năng, CPL, dự báo, mục tiêu, sức khỏe, phí, công nợ, việc trễ.
// 70. Cảnh báo khách sắp bỏ: chấm điểm rủi ro từ kết quả, mục tiêu, công nợ, mức độ khách xem cổng, yêu cầu tồn đọng, lỗi kỹ thuật.
// 71. Lãi / lỗ theo khách: phí dịch vụ − giờ công nhân viên đã ghi × đơn giá giờ.
// 72. Bảng điểm nhân viên: việc đúng hạn, giờ công, kết quả các khách phụ trách, tốc độ sale gọi lại.
// 75. Báo cáo họp tháng tự động: trang trình chiếu 16:9 in được, link công khai /r/<token>/review?m=YYYY-MM.
// 77. Bản tin CEO sáng thứ Hai (Telegram + email).
// 85. Bài học chung theo ngành (ẩn tên khách): đặc điểm trang đích, A/B thắng, nhóm từ tìm kiếm ra khách / tốn tiền.
import { totals } from './report.js';
import { calcFee } from './billing.js';
import { canWs, can } from './roles.js';
import { vnDate } from './range.js';
import { INDUSTRIES } from './benchmark.js';
import { KIND_LABEL } from './rules.js';
import { makeRange } from './range.js';
import { METRICS as KPI } from './kpi.js';
import { dataHealth, errorHealth, safeError, timeText, CONFIDENCE } from './datahealth.js';

const H = 3600_000, DAY = 24 * H, VN = 7 * H;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (v) => (v == null || !Number.isFinite(v) ? '—' : `${Math.round(v).toLocaleString('vi-VN')}đ`);
const short = (v) => (v == null ? '—' : v >= 1e9 ? `${(v / 1e9).toFixed(1)} tỷ` : v >= 1e6 ? `${(v / 1e6).toFixed(1)} tr` : v >= 1e3 ? `${Math.round(v / 1e3)}k` : String(Math.round(v)));
const pct = (v) => (v == null || !Number.isFinite(v) ? '—' : `${v > 0 ? '+' : ''}${Math.round(v * 100)}%`);
const monthKey = (now = Date.now()) => vnDate(now).slice(0, 7);
const addMonth = (mk, n) => { const [y, m] = mk.split('-').map(Number), d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.toISOString().slice(0, 7); };
const daysIn = (mk) => { const [y, m] = mk.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
const startOfDay = (d) => Date.parse(`${d}T00:00:00Z`) - VN;
function monthRange(mk, now = Date.now()) {
  const from = `${mk}-01`, endFull = `${mk}-${String(daysIn(mk)).padStart(2, '0')}`, today = vnDate(now);
  const to = endFull < today ? endFull : today;
  return { from, to, start: startOfDay(from), end: startOfDay(to) + DAY, full: to === endFull };
}
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
const CONF_RANK = { error: 3, partial: 2, stale: 1, good: 0 };
const RISK_RANK = { high: 3, unknown: 2, medium: 1, low: 0 };
const STOP = new Set(['va', 'cua', 'cho', 'tai', 'o', 'la', 'co', 'khong', 'nhung', 'cac', 'mot', 'gia', 'bao', 'nhieu', 'the', 'nao', 'gi', 'o dau', 'and', 'the', 'for', 'with']);

export function makeExec({ rootDb, rootSettings, clients, auth, billing, tasks, checkup, brand = () => ({}), sendMail = null, smtp = () => ({}), notify = null, canSee = () => true }) {
  rootDb.exec(`CREATE TABLE IF NOT EXISTS time_log (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, user_name TEXT, ws_id INTEGER, task_id INTEGER,
      minutes INTEGER, note TEXT, date TEXT, at INTEGER);
    CREATE INDEX IF NOT EXISTS idx_time_log ON time_log(date, ws_id);`);

  // ---------- Cài đặt: đơn giá giờ công, bản tin ----------
  const DEF = { rate: 150000, rates: {}, digest: { on: true, email: '', telegram: true } };
  function cfg() { try { const c = JSON.parse(rootSettings.get('exec.config') || '{}'); return { ...DEF, ...c, rates: { ...(c.rates || {}) }, digest: { ...DEF.digest, ...(c.digest || {}) } }; } catch { return { ...DEF, rates: {}, digest: { ...DEF.digest } }; } }
  function saveCfg(b) {
    const c = cfg(), num = (v, label) => { const n = Number(String(v ?? '').replace(/[^\d.]/g, '')); if (!Number.isFinite(n) || n < 0 || n > 1e8) throw new Error(`${label} không hợp lệ`); return Math.round(n); };
    if (b.rate !== undefined) c.rate = num(b.rate, 'Đơn giá giờ');
    if (b.rates && typeof b.rates === 'object') for (const [k, v] of Object.entries(b.rates)) { if (v === '' || v == null) delete c.rates[k]; else c.rates[String(Number(k))] = num(v, 'Đơn giá giờ'); }
    if (b.digest) {
      if (b.digest.on !== undefined) c.digest.on = !!b.digest.on;
      if (b.digest.telegram !== undefined) c.digest.telegram = !!b.digest.telegram;
      if (b.digest.email !== undefined) {
        const list = String(b.digest.email || '').split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
        if (list.some((x) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x))) throw new Error('Email nhận bản tin không hợp lệ');
        c.digest.email = list.slice(0, 5).join(', ');
      }
    }
    rootSettings.set({ 'exec.config': JSON.stringify(c) });
    return cfg();
  }
  const rateOf = (userId, c = cfg()) => c.rates[String(userId)] ?? c.rate;

  const visibleEntries = (req) => clients.all().filter((e) => e.ws && (!req || canSee(req, e.row.id)));
  const userName = (id) => { try { return auth.getUser(Number(id))?.name || `#${id}`; } catch { return `#${id}`; } };

  // ---------- 71. Ghi giờ công ----------
  function logTime(u, b, now = Date.now()) {
    const wsId = Number(b.ws_id), minutes = Math.round(Number(b.minutes));
    if (!clients.all().some((e) => e.ws && e.ws.id === wsId) || !canWs(u, wsId)) throw new Error('Tài khoản của bạn không làm khách hàng này');
    if (!(minutes >= 5 && minutes <= 16 * 60)) throw new Error('Thời gian từ 5 phút đến 16 giờ');
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(b.date || '')) ? b.date : vnDate(now);
    if (date > vnDate(now) || date < vnDate(now - 62 * DAY)) throw new Error('Chỉ ghi giờ trong 2 tháng gần đây');
    const taskId = b.task_id ? Number(b.task_id) : null;
    const r = rootDb.prepare('INSERT INTO time_log (user_id, user_name, ws_id, task_id, minutes, note, date, at) VALUES (?,?,?,?,?,?,?,?)')
      .run(u.id, u.name || '', wsId, taskId, minutes, String(b.note || '').slice(0, 200), date, now);
    return { id: Number(r.lastInsertRowid), minutes, date };
  }
  function timeList(u, { month = monthKey(), all = false } = {}) {
    const mine = !all || !can(u, 'tasks.manage');
    const rows = rootDb.prepare(`SELECT * FROM time_log WHERE date LIKE ? ${mine ? 'AND user_id = ?' : ''} ORDER BY date DESC, id DESC LIMIT 500`).all(`${month}-%`, ...(mine ? [u.id] : []));
    const names = new Map(clients.all().filter((e) => e.ws).map((e) => [e.ws.id, e.row.name]));
    return rows.filter((r) => canWs(u, r.ws_id)).map((r) => ({ ...r, client: names.get(r.ws_id) || '—' }));
  }
  function deleteTime(u, id) {
    const r = rootDb.prepare('SELECT * FROM time_log WHERE id = ?').get(Number(id));
    if (!r) throw new Error('Không tìm thấy');
    if (r.user_id !== u.id && u.role !== 'owner') throw new Error('Chỉ xoá được giờ của chính mình');
    rootDb.prepare('DELETE FROM time_log WHERE id = ?').run(r.id);
    return { ok: true };
  }

  // ---------- Số liệu 1 khách ----------
  function clientNumbers(entry, now = Date.now()) {
    const { ws } = entry;
    return ws.run(() => {
      const mk = monthKey(now), R = monthRange(mk, now), cur = totals(ws.db, R);
      const t30 = vnDate(now - DAY), f30 = vnDate(now - 30 * DAY), f60 = vnDate(now - 60 * DAY), t60 = vnDate(now - 31 * DAY);
      const last = totals(ws.db, { from: f30, to: t30, start: startOfDay(f30), end: startOfDay(t30) + DAY });
      const prev = totals(ws.db, { from: f60, to: t60, start: startOfDay(f60), end: startOfDay(t60) + DAY });
      let g = null; try { g = ws.business?.goals(now); } catch { /* chưa đủ dữ liệu */ }
      let fc = null; try { fc = ws.budget?.forecast(now); } catch { /* chưa đủ dữ liệu */ }
      const lastLead = ws.db.prepare("SELECT MAX(created_at) t FROM leads WHERE quality IN ('ok','suspect') AND status != 'junk'").get().t;
      const firstSpend = ws.db.prepare('SELECT MIN(date) d FROM ads_daily WHERE cost > 0').get().d || null;
      const useLeads = ws.settings?.get?.('leads.use') === '1';
      const goalStatus = !g?.rows?.length ? null : g.rows.some((r) => r.status === 'bad') ? 'bad' : g.rows.some((r) => r.status === 'warn') ? 'warn' : 'ok';
      let sla = null; try { const x = ws.sales?.sla(30, now); if (x) sla = { onTime: x.rate, slaMin: x.slaMin, open: x.breaches.length, missed: x.missed, met: x.met }; } catch { /* chưa có */ }
      // Điểm tài khoản quảng cáo 0–100 (trang Trợ lý tuần) — khác "Sức khỏe" (kiểm tra kết nối hệ thống)
      let acct = null; try { acct = ws.coach?.health(now)?.score ?? null; } catch { /* chưa đủ dữ liệu */ }
      return { sla, acct, cur, last, prev, goals: g, goalStatus, forecast: fc ? { spend: fc.spend?.forecast ?? null, leads: fc.cur?.leads ?? null, cpl: fc.cur?.cpl ?? null } : null, lastLead, firstSpend, useLeads };
    });
  }

  // ---------- 70. Rủi ro khách bỏ ----------
  function churnRisk(entry, ctx = {}, now = Date.now()) {
    const n = ctx.numbers || clientNumbers(entry, now), reasons = [], actions = [], codes = [], missing = [];
    let score = 0;
    const add = (pts, reason, action, code) => { score += pts; reasons.push(reason); if (action) actions.push(action); if (code) codes.push(code); };
    const { last, prev } = n;
    // Tín hiệu dựa trên khách tiềm năng chỉ dùng khi đã bật "dùng dữ liệu lead" VÀ website có ghi nhận lượt click quảng cáo (đo lường chạy).
    // Thiếu một trong hai → ghi "thiếu dữ liệu", không coi là an toàn.
    const tracked = !(last.cost > 0) || (last.adSessions || 0) > 0;
    if (!n.useLeads) missing.push({ code: 'leads_off', text: 'Đang tắt "dùng dữ liệu khách tiềm năng" → chưa chấm được phần kết quả (giảm khách, chi phí/khách, chi tiền không ra khách)', action: 'Bật "dùng dữ liệu khách tiềm năng" ở trang Huấn luyện của khách khi dữ liệu lead đã đúng' });
    else if (!tracked) missing.push({ code: 'no_tracking', text: 'Đang chi quảng cáo nhưng website chưa ghi nhận lượt click quảng cáo nào trong 30 ngày → chưa đo được khách tiềm năng', action: 'Kiểm tra mã theo dõi trên website (trang Kiểm tra hệ thống)' });
    if (!missing.length) {
      if (prev.valid >= 5 && last.valid < prev.valid * 0.7) add(20, `Khách tiềm năng 30 ngày giảm ${Math.round((1 - last.valid / prev.valid) * 100)}% (${last.valid} so với ${prev.valid})`, 'Rà lại từ khóa / ngân sách, xem trang 🔎 Cơ hội', 'leads_drop');
      if (last.cpl && prev.cpl && last.cpl > prev.cpl * 1.3) add(15, `Chi phí mỗi khách tăng ${pct(last.cpl / prev.cpl - 1)} (${money(last.cpl)})`, 'Cắt từ khóa lãng phí, kiểm tra trang đích', 'cpl_up');
      if (last.cost > 0 && n.lastLead && now - n.lastLead > 10 * DAY) add(20, `Đang tiêu tiền nhưng ${Math.round((now - n.lastLead) / DAY)} ngày chưa có khách tiềm năng`, 'Kiểm tra form / số điện thoại / mã theo dõi ngay', 'no_lead_recent');
      else if (last.cost > 0 && !n.lastLead && n.firstSpend && n.firstSpend <= vnDate(now - 10 * DAY)) add(25, `Đang tiêu tiền (${money(last.cost)} trong 30 ngày) nhưng chưa từng ghi nhận khách tiềm năng nào`, 'Kiểm tra form / số điện thoại / mã theo dõi ngay', 'no_lead_ever');
    }
    if (n.goalStatus === 'bad') add(15, 'Dự kiến trượt mục tiêu tháng', 'Gọi khách thống nhất lại mục tiêu hoặc tăng ngân sách', 'goal');
    const late = (ctx.debts || []).filter((d) => d.late > 7);
    if (late.length) {
      const max = Math.max(...late.map((d) => d.late));
      // Người không phải chủ agency không thấy số tiền / số ngày nợ (issue #3), chỉ biết có vấn đề thanh toán
      add(max > 30 ? 25 : 15, ctx.finance === false ? 'Có vấn đề thanh toán phí dịch vụ (chủ agency xem chi tiết)' : `Phí dịch vụ quá hạn ${max} ngày (${money(late.reduce((a, d) => a + d.total, 0))})`, ctx.finance === false ? 'Báo chủ agency, hỏi thăm mức độ hài lòng' : 'Nhắc thanh toán, hỏi thăm mức độ hài lòng', 'debt');
    }
    const portal = (ctx.portalUsers || []);
    if (portal.length) {
      const lastLogin = Math.max(0, ...portal.map((x) => x.lastLogin || 0));
      if (!lastLogin || now - lastLogin > 30 * DAY) add(10, lastLogin ? `Khách ${Math.round((now - lastLogin) / DAY)} ngày chưa mở cổng khách hàng` : 'Khách chưa từng mở cổng khách hàng', 'Gửi báo cáo kèm 1 cuộc gọi ngắn giải thích kết quả');
    }
    if (ctx.openRequests) add(15, `${ctx.openRequests} yêu cầu của khách tồn quá 3 ngày`, 'Xử lý ngay yêu cầu của khách', 'requests');
    if (ctx.health === 'bad') add(10, 'Có lỗi kỹ thuật (mã theo dõi / Google Ads / báo cáo)', 'Mở trang Kiểm tra hệ thống để sửa', 'health');
    score = Math.min(100, score);
    const level = score >= 50 ? 'high' : score >= 25 ? 'medium' : 'low';
    const gapText = missing.map((m) => `Thiếu dữ liệu: ${m.text}`), gapAct = missing.map((m) => m.action);
    // Thiếu dữ liệu mà các tín hiệu còn lại chưa tới mức trung bình → "chưa đánh giá được", không phải "thấp"
    if (missing.length && level === 'low') return { score: null, partialScore: score, level: 'unknown', reasons: [...gapText, ...reasons], actions: [...new Set([...gapAct, ...actions])], codes, missing: missing.map((m) => m.code) };
    return { score, level, reasons: [...reasons, ...gapText], actions: [...new Set([...actions, ...gapAct])], codes, missing: missing.map((m) => m.code) };
  }

  // Chỉ chủ agency thấy phí dịch vụ / công nợ / đơn giá giờ (cùng chính sách với /api/exec/pnl)
  const FIN_KEYS = ['fee', 'debt', 'debtLate'];
  const stripFinance = (x) => { const y = { ...x }; for (const k of FIN_KEYS) delete y[k]; return y; };

  function context(req, now = Date.now()) {
    const mk = monthKey(now);
    const bl = billing ? billing.list(mk) : { rows: [], unpaid: [] };
    const users = auth.listUsers();
    const openReq = rootDb.prepare("SELECT ws_id, COUNT(*) n FROM tasks WHERE source = 'client' AND status IN ('todo','doing') AND created_at < ? GROUP BY ws_id").all(now - 3 * DAY);
    const overdue = rootDb.prepare("SELECT ws_id, COUNT(*) n FROM tasks WHERE status IN ('todo','doing') AND due_at < ? GROUP BY ws_id").all(now);
    const dataTasks = new Map();
    for (const t of rootDb.prepare("SELECT id, ws_id, ref, assignee, due_at, status FROM tasks WHERE source = 'data' AND status IN ('todo','doing') ORDER BY id").all()) {
      const key = String(t.ref).split('|')[1];
      dataTasks.set(`${t.ws_id}|${key}`, t);
    }
    return { mk, bl, users, openReq: new Map(openReq.map((r) => [r.ws_id, r.n])), overdue: new Map(overdue.map((r) => [r.ws_id, r.n])), dataTasks, assign: tasks?.config?.().assign || {} };
  }

  // ---------- 69. Bảng điều hành ----------
  function overview(req, now = Date.now(), { finance = true } = {}) {
    const ctx = context(req, now), out = [];
    const taskInfo = (t) => (t ? { id: t.id, assignee: t.assignee, assigneeName: t.assignee == null ? 'Chưa giao người' : userName(t.assignee), dueAt: t.due_at, dueText: t.due_at ? vnDate(t.due_at).split('-').reverse().join('/') : null, status: t.status } : null);
    const withData = (o, dh, ws) => {
      const who = ctx.assign[ws.id];
      Object.assign(o, dh, { responsible: who != null ? { id: Number(who), name: userName(who) } : null,
        issues: dh.issues.map((i) => ({ ...i, task: taskInfo(ctx.dataTasks.get(`${ws.id}|${i.key}`)) })) });
      o.issues.forEach((i) => { i.assigned = !!i.task; });
      return o;
    };
    for (const entry of visibleEntries(req)) {
      const { row, ws } = entry;
      try {
        const nb = clientNumbers(entry, now);
        let dh; try { dh = dataHealth(entry, now); } catch (e) { dh = errorHealth(safeError(e, `datahealth ${row.name}`)); }
        let health = null; try { health = checkup?.checkClient(entry, now).level; } catch { health = 'bad'; }
        const plan = billing?.planOf(row.id) || null;
        const spendBase = nb.forecast?.spend ?? nb.cur.cost;
        const fee = plan ? calcFee(plan, spendBase) : 0;
        const debts = ctx.bl.unpaid.filter((d) => d.client_id === row.id);
        const portalUsers = ctx.users.filter((x) => x.role === 'client' && x.active !== false && canWs(x, ws.id));
        const risk = churnRisk(entry, { numbers: nb, debts, portalUsers, openRequests: ctx.openReq.get(ws.id) || 0, health, finance }, now);
        out.push({ id: row.id, wsId: ws.id, name: row.name, slug: row.slug, dashboard: ws.prefix + '/', token: row.report_token, industry: INDUSTRIES[row.industry] || row.industry || '',
          spend: nb.cur.cost, leads: nb.cur.valid, cpl: nb.cur.cpl, won: nb.cur.won, revenue: nb.cur.revenue, roas: nb.cur.roas,
          forecast: nb.forecast, goalStatus: nb.goalStatus, goalRows: (nb.goals?.rows || []).map((r) => ({ key: r.key, label: r.label, target: r.target, projected: r.projected, status: r.status })),
          health, acct: nb.acct ?? null, sla: nb.sla, fee, debt: debts.reduce((a, d) => a + (d.total || 0), 0), debtLate: Math.max(0, ...debts.map((d) => d.late || 0)), overdueTasks: ctx.overdue.get(ws.id) || 0, risk });
        withData(out[out.length - 1], dh, ws);
      } catch (e) {
        // Không đọc được số liệu → KHÔNG được coi là rủi ro thấp: đánh dấu "chưa đánh giá được" để người xem biết phải kiểm tra
        const msg = safeError(e, `overview ${row.name}`);
        out.push({ id: row.id, wsId: ws.id, slug: row.slug, dashboard: ws.prefix + '/', name: row.name, error: msg,
          risk: { score: null, level: 'unknown', reasons: [`Chưa đánh giá được: ${msg}`], actions: ['Mở trang Kiểm tra hệ thống / dữ liệu của khách để sửa lỗi'], codes: [], missing: ['error'] } });
        withData(out[out.length - 1], errorHealth(msg), ws);
      }
    }
    const sum = (f) => out.reduce((a, x) => a + (f(x) || 0), 0);
    const R = monthRange(ctx.mk, now);
    // withData: số khách đọc được số liệu — các tổng chi phí / khách / phí chỉ tính trên những khách này
    const elig = (k) => out.filter((x) => x.eligible?.[k]), both = out.filter((x) => x.eligible?.spend && x.eligible?.leads);
    const sumOf = (list, f) => list.reduce((a, x) => a + (f(x) || 0), 0);
    const conf = Object.fromEntries(Object.keys(CONFIDENCE).map((k) => [k, out.filter((x) => x.dataConfidence === k).length]));
    const lastSyncAt = Math.max(0, ...out.map((x) => x.latestSyncAt || 0)) || null;
    const data = { ...conf, total: out.length, lastSyncAt, lastSyncText: timeText(lastSyncAt, now),
      // Số khách bị loại khỏi từng tổng KPI vì thiếu dữ liệu
      included: { spend: elig('spend').length, leads: elig('leads').length, cpl: both.length },
      excluded: { spend: out.length - elig('spend').length, leads: out.length - elig('leads').length, cpl: out.length - both.length },
      untrusted: out.filter((x) => x.dataConfidence !== 'good').sort((a, b) => CONF_RANK[b.dataConfidence] - CONF_RANK[a.dataConfidence]).map((x) => ({ id: x.id, name: x.name, dataConfidence: x.dataConfidence })) };
    // Tổng chi phí / khách tiềm năng / chi phí mỗi khách chỉ tính trên khách đủ điều kiện (xem data.included / data.excluded)
    const agency = { clients: out.length, withData: out.filter((x) => !x.error).length, dataErrors: out.filter((x) => x.error).length, data,
      spend: sumOf(elig('spend'), (x) => x.spend), leads: sumOf(elig('leads'), (x) => x.leads),
      cplBase: { spend: sumOf(both, (x) => x.spend), leads: sumOf(both, (x) => x.leads) }, mrr: sum((x) => x.fee), debt: sum((x) => x.debt),
      atRisk: out.filter((x) => x.risk.level === 'high').length, unassessed: out.filter((x) => x.risk.level === 'unknown').length, goalsBad: out.filter((x) => x.goalStatus === 'bad').length, overdue: sum((x) => x.overdueTasks),
      day: Number(vnDate(now).slice(8)), daysInMonth: daysIn(ctx.mk), month: ctx.mk, partial: !R.full };
    agency.cpl = agency.cplBase.leads ? agency.cplBase.spend / agency.cplBase.leads : null;
    if (!finance) { delete agency.mrr; delete agency.debt; }
    return { month: ctx.mk, agency, clients: (finance ? out : out.map(stripFinance)).sort((a, b) => RISK_RANK[b.risk.level] - RISK_RANK[a.risk.level] || (b.risk.score ?? 0) - (a.risk.score ?? 0) || (b.spend || 0) - (a.spend || 0)) };
  }

  // ---------- 71. Lãi / lỗ theo khách ----------
  function pnl(req, month = monthKey(), now = Date.now()) {
    if (!/^\d{4}-\d{2}$/.test(month)) throw new Error('Tháng không hợp lệ');
    const c = cfg(), invs = new Map(rootDb.prepare('SELECT * FROM invoices WHERE month = ?').all(month).map((i) => [i.client_id, i]));
    const logs = rootDb.prepare('SELECT ws_id, user_id, SUM(minutes) m FROM time_log WHERE date LIKE ? GROUP BY ws_id, user_id').all(`${month}-%`);
    const rows = visibleEntries(req).map((entry) => {
      const { row, ws } = entry, inv = invs.get(row.id), plan = billing?.planOf(row.id);
      const spend = ws.run(() => ws.db.prepare('SELECT COALESCE(SUM(cost),0) s FROM ads_daily WHERE date LIKE ?').get(`${month}-%`).s);
      const fee = inv ? (inv.fee || 0) + (inv.adjust || 0) : plan ? calcFee(plan, spend) : 0;
      const people = logs.filter((l) => l.ws_id === ws.id).map((l) => ({ id: l.user_id, name: userName(l.user_id), hours: l.m / 60, rate: rateOf(l.user_id, c), cost: (l.m / 60) * rateOf(l.user_id, c) }));
      const hours = people.reduce((a, p) => a + p.hours, 0), cost = people.reduce((a, p) => a + p.cost, 0);
      const doneTasks = rootDb.prepare("SELECT COUNT(*) n FROM tasks WHERE ws_id = ? AND status = 'done' AND done_at >= ? AND done_at < ?").get(ws.id, startOfDay(`${month}-01`), startOfDay(`${addMonth(month, 1)}-01`)).n;
      return { id: row.id, wsId: ws.id, name: row.name, spend, fee, invoiced: !!inv, paid: inv?.status === 'paid', hours, cost, profit: fee - cost, margin: fee ? (fee - cost) / fee : null, effectiveRate: hours ? fee / hours : null, people, doneTasks,
        flag: fee && cost > fee ? 'loss' : fee && (fee - cost) / fee < 0.3 ? 'thin' : !hours && doneTasks ? 'nolog' : null };
    });
    const sum = (f) => rows.reduce((a, x) => a + (f(x) || 0), 0);
    const tot = { fee: sum((x) => x.fee), cost: sum((x) => x.cost), hours: sum((x) => x.hours), spend: sum((x) => x.spend) };
    tot.profit = tot.fee - tot.cost; tot.margin = tot.fee ? tot.profit / tot.fee : null;
    const notes = [];
    const loss = rows.filter((r) => r.flag === 'loss');
    if (loss.length) notes.push(`${loss.length} khách đang lỗ (giờ công vượt phí): ${loss.map((r) => r.name).join(', ')} — cân nhắc tăng phí hoặc giảm việc thủ công.`);
    const nolog = rows.filter((r) => r.flag === 'nolog');
    if (nolog.length) notes.push(`${nolog.length} khách có việc đã làm nhưng chưa ai ghi giờ — số lãi đang cao hơn thực tế.`);
    if (!tot.hours) notes.push('Chưa có giờ công nào trong tháng. Nhân viên ghi giờ ở trang Việc cần làm (nút ⏱) hoặc tab Lãi lỗ.');
    return { month, rows: rows.sort((a, b) => a.profit - b.profit), totals: tot, notes, rate: c.rate, rates: c.rates };
  }

  // ---------- 72. Bảng điểm nhân viên ----------
  function staff(req, now = Date.now(), { finance = true } = {}) {
    const u = req.user || auth.user(req), mk = monthKey(now), c = cfg();
    const ts = new Map(tasks.stats(u, now).map((s) => [s.id, s]));
    const entries = visibleEntries(req);
    const ov = overview(req, now), byWs = new Map(ov.clients.map((x) => [x.wsId, x]));
    const hours = new Map(rootDb.prepare('SELECT user_id, SUM(minutes) m FROM time_log WHERE date LIKE ? GROUP BY user_id').all(`${mk}-%`).map((r) => [r.user_id, r.m / 60]));
    const owner = tasks.config().assign || {};
    const people = auth.listUsers().filter((x) => x.active !== false && x.role !== 'client');
    const rows = people.map((p) => {
      const mine = entries.filter((e) => String(owner[e.ws.id]) === String(p.id));
      const s = ts.get(p.id) || { open: 0, overdue: 0, done: 0, onTimeRate: null, avgHours: null };
      const cl = mine.map((e) => byWs.get(e.ws.id)).filter(Boolean);
      let sale = null;
      if (p.saleName) {
        let n = 0, contacted = 0, won = 0; const waits = [];
        for (const e of entries) e.ws.run(() => {
          for (const l of e.ws.db.prepare("SELECT created_at, contacted_at, status FROM leads WHERE assigned_to = ? AND created_at >= ? AND quality IN ('ok','suspect')").all(p.saleName, now - 30 * DAY)) {
            n++; if (l.contacted_at) { contacted++; waits.push((l.contacted_at - l.created_at) / 60_000); } if (l.status === 'won') won++;
          }
        });
        waits.sort((a, b) => a - b);
        sale = { leads: n, contactRate: n ? contacted / n : null, medianMinutes: waits.length ? Math.round(waits[Math.floor(waits.length / 2)]) : null, closeRate: n ? won / n : null };
      }
      const goalOk = cl.filter((x) => x.goalStatus === 'ok').length, goalSet = cl.filter((x) => x.goalStatus).length;
      // Điểm tổng 0–100: đúng hạn 40, không trễ 20, mục tiêu khách 25, khách không rủi ro 15
      const parts = [s.onTimeRate != null ? s.onTimeRate * 40 : 28, s.open ? 20 * (1 - Math.min(1, s.overdue / Math.max(1, s.open))) : 20, goalSet ? (goalOk / goalSet) * 25 : 18, (() => { const k = cl.filter((x) => x.risk.level !== 'unknown'); return k.length ? (k.filter((x) => x.risk.level !== 'high').length / k.length) * 15 : 11; })()];
      return { id: p.id, name: p.name, role: p.role, lastLogin: p.lastLogin || null, ...s, hours: hours.get(p.id) || 0, ...(finance ? { rate: rateOf(p.id, c) } : {}), clients: cl.map((x) => ({ name: x.name, goalStatus: x.goalStatus, risk: x.risk.level, cpl: x.cpl })),
        sale, score: Math.round(parts.reduce((a, b) => a + b, 0)) };
    }).filter((r) => r.open || r.done || r.hours || r.clients.length || r.sale?.leads);
    return { month: mk, rows: rows.sort((a, b) => b.score - a.score) };
  }

  // ---------- 75. Báo cáo họp tháng (trang trình chiếu) ----------
  function reviewData(entry, month, now = Date.now()) {
    const { row, ws } = entry;
    if (!/^\d{4}-\d{2}$/.test(month)) month = addMonth(monthKey(now), -1);
    return ws.run(() => {
      const R = monthRange(month, now), pm = addMonth(month, -1), PR = monthRange(pm, now);
      const cur = totals(ws.db, R), prev = totals(ws.db, PR);
      let goal = null; try { goal = ws.business?.cfg().goals?.[month] || null; } catch { /* không có */ }
      let nextGoal = null; try { nextGoal = ws.business?.cfg().goals?.[addMonth(month, 1)] || null; } catch { /* không có */ }
      const campaigns = ws.db.prepare(`SELECT campaign_name name, SUM(cost) cost, SUM(clicks) clicks, SUM(conversions) conv FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY campaign_id HAVING SUM(cost) > 0 ORDER BY cost DESC LIMIT 6`).all(R.from, R.to);
      const leadsBy = new Map(ws.db.prepare(`SELECT COALESCE(utm_campaign, '') c, COUNT(*) n FROM leads WHERE created_at >= ? AND created_at < ? AND quality IN ('ok','suspect') AND status != 'junk' GROUP BY 1`).all(R.start, R.end).map((x) => [x.c, x.n]));
      const daily = ws.db.prepare(`SELECT date, SUM(cost) cost FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY date ORDER BY date`).all(R.from, R.to);
      const ld = new Map(ws.db.prepare(`SELECT date(created_at/1000, 'unixepoch', '+7 hours') d, COUNT(*) n FROM leads WHERE created_at >= ? AND created_at < ? AND quality IN ('ok','suspect') AND status != 'junk' GROUP BY 1`).all(R.start, R.end).map((x) => [x.d, x.n]));
      const done = rootDb.prepare("SELECT title FROM tasks WHERE ws_id = ? AND status = 'done' AND done_at >= ? AND done_at < ? AND source != 'client' ORDER BY done_at DESC LIMIT 8").all(ws.id, R.start, startOfDay(`${addMonth(month, 1)}-01`)).map((t) => t.title);
      let acts = [];
      try { acts = ws.db.prepare("SELECT kind, campaign_name, reason FROM rule_actions WHERE status IN ('done','approved') AND COALESCE(decided_at, created_at) >= ? AND COALESCE(decided_at, created_at) < ? ORDER BY id DESC LIMIT 30").all(R.start, startOfDay(`${addMonth(month, 1)}-01`)); } catch { /* chưa có */ }
      const actCount = {}; for (const a of acts) actCount[a.kind] = (actCount[a.kind] || 0) + 1;
      const blocked = (() => { try { return ws.db.prepare("SELECT COUNT(*) n FROM ip_flags WHERE status = 'pushed' AND decided_at >= ? AND decided_at < ?").get(R.start, R.end).n; } catch { return 0; } })();
      const negs = (() => { try { return ws.db.prepare("SELECT COUNT(*) n FROM neg_queue WHERE status = 'pushed' AND done_at >= ? AND done_at < ?").get(R.start, R.end).n; } catch { return 0; } })();
      let opps = [];
      try { opps = (ws.insights?.opportunities({ from: R.from, to: R.to, start: R.start, end: R.end, days: daysIn(month) }).items || []).slice(0, 5).map((o) => ({ title: o.title, impact: o.impact || '' })); } catch { /* chưa đủ dữ liệu */ }
      let plan = null; try { plan = ws.business?.latestPlan(); } catch { /* chưa có */ }
      const next = (plan?.plan?.phases?.[0]?.items || []).slice(0, 5).map((x) => (typeof x === 'string' ? x : x.title || ''));
      const highlights = [];
      if (prev.valid) highlights.push(`Khách tiềm năng ${cur.valid} (${pct(cur.valid / prev.valid - 1)} so với tháng trước).`); else if (cur.valid) highlights.push(`Có ${cur.valid} khách tiềm năng trong tháng.`);
      if (cur.cpl && prev.cpl) highlights.push(`Chi phí mỗi khách ${money(cur.cpl)} (${pct(cur.cpl / prev.cpl - 1)}).`);
      if (cur.won) highlights.push(`${cur.won} đơn chốt, doanh thu ${money(cur.revenue)}${cur.roas ? ` — mỗi 1đ quảng cáo mang về ${cur.roas.toLocaleString('vi-VN', { maximumFractionDigits: 1 })}đ` : ''}.`);
      if (blocked || negs || cur.badSessions) highlights.push(`Chặn ${blocked} IP click ảo, thêm ${negs} từ khóa phủ định, phát hiện ${cur.badSessions} lượt truy cập đáng ngờ.`);
      return { client: row.name, month, label: `Tháng ${Number(month.slice(5))}/${month.slice(0, 4)}`, partial: !R.full, cur, prev, goal, nextGoal,
        campaigns: campaigns.map((c) => ({ ...c, leads: leadsBy.get(c.name) || null })), daily: daily.map((d) => ({ date: d.date, cost: d.cost, leads: ld.get(d.date) || 0 })),
        done, actions: Object.entries(actCount).map(([k, n]) => `${KIND_LABEL[k] || k}: ${n} lần`), protect: { blocked, negatives: negs, suspicious: cur.badSessions },
        highlights, opportunities: opps, next };
    });
  }

  function renderReview(d, { brand: b = brand(), token = '' } = {}) {
    const color = /^#[0-9a-f]{3,8}$/i.test(b.color || '') ? b.color : '#1f5fd1';
    const kpi = (label, v, p, fmt, lowerBetter = false, goal = null) => {
      const ch = v != null && p ? v / p - 1 : null, good = ch == null ? null : lowerBetter ? ch < 0 : ch > 0;
      return `<div class="k"><div class="kl">${esc(label)}</div><div class="kv">${fmt(v)}</div>
        <div class="kc ${good == null ? '' : good ? 'up' : 'down'}">${ch == null ? '&nbsp;' : `${pct(ch)} so với tháng trước`}</div>${goal ? `<div class="kg">Mục tiêu: ${fmt(goal)}</div>` : ''}</div>`;
    };
    const g = d.goal || {}, maxC = Math.max(1, ...d.daily.map((x) => x.cost)), maxL = Math.max(1, ...d.daily.map((x) => x.leads));
    const bars = d.daily.map((x) => `<div class="bar" title="${esc(x.date)}"><i style="height:${(x.cost / maxC) * 100}%"></i><b style="bottom:${(x.leads / maxL) * 100}%"></b></div>`).join('');
    const li = (arr, empty) => (arr.length ? `<ul>${arr.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : `<p class="muted">${esc(empty)}</p>`);
    const slide = (title, body, n) => `<section class="s"><header><span>${esc(title)}</span><span class="muted">${esc(d.client)} · ${esc(d.label)}</span></header><div class="b">${body}</div><footer>${esc(b.name || '')}<span>${n}</span></footer></section>`;
    const slides = [
      `<section class="s cover"><div>${b.logo ? `<img src="${esc(b.logo)}" alt="" class="logo">` : ''}<h1>Báo cáo kết quả quảng cáo</h1><h2>${esc(d.client)}</h2><p>${esc(d.label)}${d.partial ? ' (tạm tính đến hôm nay)' : ''}</p></div><footer>${esc(b.name || '')}${b.phone ? ` · ${esc(b.phone)}` : ''}</footer></section>`,
      slide('Kết quả chính', `<div class="ks">${kpi('Chi phí quảng cáo', d.cur.cost, d.prev.cost, money, false, g.spend)}${kpi('Khách tiềm năng', d.cur.valid, d.prev.valid, (v) => String(v ?? 0), false, g.leads)}
        ${kpi('Chi phí / khách', d.cur.cpl, d.prev.cpl, money, true, g.cpl)}${kpi('Đơn chốt', d.cur.won, d.prev.won, (v) => String(v ?? 0), false, g.won)}${kpi('Doanh thu', d.cur.revenue, d.prev.revenue, money, false, g.revenue)}
        ${kpi('Click', d.cur.clicks, d.prev.clicks, (v) => (v || 0).toLocaleString('vi-VN'))}</div>${li(d.highlights, '')}`, 2),
      slide('Diễn biến trong tháng', `<div class="chart">${bars}</div><p class="muted">Cột: chi phí mỗi ngày · Chấm: số khách tiềm năng</p>
        <table><tr><th>Chiến dịch</th><th>Chi phí</th><th>Click</th><th>Chuyển đổi</th></tr>${d.campaigns.map((c) => `<tr><td>${esc(c.name)}</td><td>${money(c.cost)}</td><td>${(c.clicks || 0).toLocaleString('vi-VN')}</td><td>${Math.round(c.conv || 0)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Chưa có số liệu</td></tr>'}</table>`, 3),
      slide('Việc đã làm cho anh/chị', `<div class="cols"><div><h3>Tối ưu tài khoản</h3>${li([...d.actions, d.protect.blocked ? `Chặn ${d.protect.blocked} IP click ảo` : '', d.protect.negatives ? `Thêm ${d.protect.negatives} từ khóa phủ định` : ''].filter(Boolean), 'Theo dõi, giữ ổn định tài khoản')}</div>
        <div><h3>Công việc hoàn thành</h3>${li(d.done, 'Không có việc lớn trong tháng')}</div></div>`, 4),
      slide('Cơ hội & kế hoạch tháng tới', `<div class="cols"><div><h3>Cơ hội tìm thấy</h3>${li(d.opportunities.map((o) => o.title + (o.impact ? ` — ${o.impact}` : '')), 'Chưa phát hiện cơ hội mới')}</div>
        <div><h3>Kế hoạch</h3>${li(d.next, 'Tiếp tục tối ưu chi phí mỗi khách và mở rộng từ khóa hiệu quả')}${d.nextGoal ? `<p><b>Mục tiêu tháng tới:</b> ${[d.nextGoal.leads ? `${d.nextGoal.leads} khách` : '', d.nextGoal.cpl ? `≤ ${money(d.nextGoal.cpl)}/khách` : '', d.nextGoal.spend ? `ngân sách ${money(d.nextGoal.spend)}` : ''].filter(Boolean).join(' · ')}</p>` : ''}</div></div>`, 5),
    ];
    return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Báo cáo ${esc(d.label)} — ${esc(d.client)}</title><style>
@page{size:1280px 720px;margin:0}*{box-sizing:border-box}body{margin:0;background:#e9edf2;font:16px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#1b1f24}
.tool{position:sticky;top:0;background:#1b1f24;color:#fff;padding:8px 16px;display:flex;gap:12px;align-items:center;z-index:2;flex-wrap:wrap}.tool a,.tool button{color:#fff;background:${color};border:0;border-radius:6px;padding:6px 12px;font:inherit;cursor:pointer;text-decoration:none}
.s{width:min(1280px,96vw);aspect-ratio:16/9;margin:18px auto;background:#fff;border-radius:10px;box-shadow:0 2px 12px #0002;display:flex;flex-direction:column;overflow:hidden;position:relative}
.s header{display:flex;justify-content:space-between;gap:12px;padding:3.2% 4% 1.5%;font-size:clamp(16px,2.4vw,30px);font-weight:700;border-bottom:4px solid ${color}}.s header .muted{font-size:.5em;font-weight:400}
.b{flex:1;padding:2% 4%;overflow:hidden;font-size:clamp(11px,1.45vw,19px)}.s footer{display:flex;justify-content:space-between;padding:1% 4%;color:#6b7480;font-size:clamp(10px,1vw,13px)}
.cover{background:linear-gradient(135deg,${color},#0e2a5c);color:#fff;justify-content:center;padding:6%}.cover h1{font-size:clamp(22px,4vw,52px);margin:0 0 .3em}.cover h2{font-size:clamp(18px,3vw,38px);margin:0;font-weight:500}.cover footer{position:absolute;bottom:4%;left:6%;color:#fffc;padding:0}.logo{max-height:70px;margin-bottom:20px;background:#fff;border-radius:8px;padding:6px}
.ks{display:grid;grid-template-columns:repeat(3,1fr);gap:1.2vw;margin-bottom:1.2vw}.k{background:#f4f6f9;border-radius:8px;padding:1vw 1.2vw}.kl{color:#6b7480;font-size:.85em}.kv{font-size:1.9em;font-weight:700}.kc{font-size:.8em;color:#6b7480}.kc.up{color:#16884a}.kc.down{color:#c62828}.kg{font-size:.8em;color:${color}}
.chart{display:flex;gap:2px;align-items:flex-end;height:clamp(110px,20vw,250px);border-bottom:1px solid #ccd}.bar{flex:1;height:100%;position:relative;display:flex;align-items:flex-end}.bar i{display:block;width:100%;background:${color}55;border-radius:2px 2px 0 0}.bar b{position:absolute;left:50%;width:7px;height:7px;margin:0 0 -3px -3px;border-radius:50%;background:#e8590c}
table{width:100%;border-collapse:collapse;margin-top:1vw;font-size:.9em}th,td{text-align:left;padding:.35vw .5vw;border-bottom:1px solid #e3e7ec}th{color:#6b7480;font-weight:500}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:3vw}h3{margin:.2em 0 .4em;color:${color}}ul{margin:0;padding-left:1.2em}li{margin:.25em 0}.muted{color:#6b7480}
@media (max-width:700px){.s{aspect-ratio:auto;min-height:56vw}.ks{grid-template-columns:repeat(2,1fr)}.cols{grid-template-columns:1fr}.b{font-size:13px}}
@media print{body{background:#fff}.tool{display:none}.s{width:1280px;height:720px;margin:0;border-radius:0;box-shadow:none;page-break-after:always;aspect-ratio:auto}.b{font-size:19px}.s header{font-size:30px}}
</style></head><body><div class="tool"><b>${esc(d.client)} · ${esc(d.label)}</b><span style="flex:1"></span>${token ? `<a href="/r/${esc(token)}">Báo cáo chi tiết</a>` : ''}<button onclick="print()">🖨 In / lưu PDF</button></div>${slides.join('')}</body></html>`;
  }

  // ---------- 85. Bài học chung theo ngành (ẩn tên) ----------
  function learnings(req, now = Date.now()) {
    const groups = new Map();
    for (const e of visibleEntries(req)) { const k = e.row.industry || ''; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(e); }
    const from30 = now - 30 * DAY, from90 = vnDate(now - 90 * DAY);
    const out = [];
    for (const [ind, entries] of groups) {
      const sites = [], abWins = [], terms = new Map(), tt = { clicks: 0, conv: 0 };
      const brandWords = new Set(entries.flatMap((e) => [...norm(e.row.name).split(/[^a-z0-9]+/), ...norm(String(e.row.website || '').replace(/^https?:\/\/(www\.)?/, '').split('.')[0]).split(/[^a-z0-9]+/)]).filter((w) => w.length >= 3));
      for (const e of entries) e.ws.run(() => {
        const db = e.ws.db;
        // trang đích: đặc điểm (bản chấm gần nhất) ↔ tỉ lệ ra khách của lượt quảng cáo 30 ngày
        const a = db.prepare('SELECT facts FROM lp_audits WHERE facts IS NOT NULL AND error IS NULL ORDER BY id DESC LIMIT 1').get();
        const visits = db.prepare('SELECT COUNT(*) n FROM sessions WHERE started_at >= ? AND (gclid IS NOT NULL OR gbraid IS NOT NULL OR wbraid IS NOT NULL)').get(from30).n;
        const leads = db.prepare("SELECT COUNT(*) n FROM leads l LEFT JOIN sessions x ON x.id = l.session_id WHERE l.created_at >= ? AND l.quality IN ('ok','suspect') AND l.status != 'junk' AND ((l.gclid IS NOT NULL AND l.gclid != '') OR x.gclid IS NOT NULL OR x.gbraid IS NOT NULL OR x.wbraid IS NOT NULL)").get(from30).n;
        if (a && visits >= 50) {
          let f = {}; try { f = JSON.parse(a.facts); } catch { /* hỏng */ }
          const fields = Math.min(...(f.forms || []).map((x) => (Array.isArray(x.fields) ? x.fields.length : Number(x.fields) || 0)).filter((n) => n > 0), 99);
          sites.push({ rate: leads / visits, tel: !!(f.tel && (f.tel.length ?? f.tel)), zalo: !!(f.zalo && (f.zalo.length ?? f.zalo)), shortForm: fields <= 3, trust: !!(f.trust && (Array.isArray(f.trust) ? f.trust.length : Object.values(f.trust).some(Boolean))), fast: (f.psi?.score ?? 0) >= 50, firstCta: !!(f.firstScreen?.cta || f.firstScreen?.tel || f.firstScreen?.form) });
        }
        // A/B thắng
        try {
          for (const t of db.prepare("SELECT name, variants, winner, goal FROM ab_tests WHERE winner IS NOT NULL AND winner > 0 AND created_at >= ?").all(now - 365 * DAY)) {
            let v = []; try { v = JSON.parse(t.variants); } catch { /* hỏng */ }
            if (v[t.winner] != null) abWins.push({ test: String(t.name || '').slice(0, 80), control: String(v[0] ?? '').slice(0, 120), winner: String(v[t.winner]).slice(0, 120), goal: t.goal });
          }
        } catch { /* chưa có */ }
        // nhóm từ tìm kiếm
        for (const r of db.prepare('SELECT term, SUM(clicks) c, SUM(cost) cost, SUM(conversions) conv FROM search_terms_daily WHERE date >= ? GROUP BY term').all(from90)) {
          tt.clicks += r.c || 0; tt.conv += r.conv || 0;
          const words = new Set(norm(r.term).split(/[^a-z0-9]+/).filter((w) => w.length >= 2 && !STOP.has(w) && !brandWords.has(w) && !/^\d+$/.test(w)));
          for (const w of words) { const x = terms.get(w) || { word: w, clicks: 0, cost: 0, conv: 0, clients: new Set() }; x.clicks += r.c || 0; x.cost += r.cost || 0; x.conv += r.conv || 0; x.clients.add(e.ws.id); terms.set(w, x); }
        }
      });
      const features = [];
      const FL = { tel: 'Có số điện thoại bấm gọi', zalo: 'Có nút Zalo', shortForm: 'Form ngắn (≤ 3 ô)', trust: 'Có yếu tố tin cậy (đánh giá, chứng nhận…)', fast: 'Tốc độ tải đạt (PSI ≥ 50)', firstCta: 'Nút liên hệ ngay màn hình đầu' };
      if (sites.length >= 2) for (const k of Object.keys(FL)) {
        const yes = sites.filter((s) => s[k]), no = sites.filter((s) => !s[k]);
        if (!yes.length || !no.length) continue;
        const ry = yes.reduce((a, s) => a + s.rate, 0) / yes.length, rn = no.reduce((a, s) => a + s.rate, 0) / no.length;
        features.push({ key: k, label: FL[k], withRate: ry, withoutRate: rn, lift: rn ? ry / rn - 1 : null, n: [yes.length, no.length] });
      }
      features.sort((a, b) => (b.lift ?? 0) - (a.lift ?? 0));
      const all = [...terms.values()].filter((t) => t.clients.size >= Math.min(2, entries.length));
      const avg = tt.clicks ? tt.conv / tt.clicks : 0; // tỉ lệ chuyển đổi trung bình của mọi cụm từ trong ngành
      const shape = (t) => ({ word: t.word, clicks: t.clicks, conv: Math.round(t.conv * 10) / 10, rate: t.clicks ? t.conv / t.clicks : 0, cost: t.cost, clients: t.clients.size });
      const good = all.filter((t) => t.clicks >= 30 && avg && t.conv / t.clicks >= avg * 1.5).sort((a, b) => b.conv - a.conv).slice(0, 12).map(shape);
      const bad = all.filter((t) => t.clicks >= 30 && t.conv / t.clicks <= avg * 0.3).sort((a, b) => b.cost - a.cost).slice(0, 12).map(shape);
      if (!sites.length && !abWins.length && !good.length && !bad.length) continue;
      out.push({ industry: ind, label: INDUSTRIES[ind] || ind || 'Chưa chọn ngành', clients: entries.length, sites: sites.length, avgRate: sites.length ? sites.reduce((a, s) => a + s.rate, 0) / sites.length : null,
        features, abWins: abWins.slice(0, 10), terms: { avgRate: avg, good, bad } });
    }
    return { groups: out.sort((a, b) => b.clients - a.clients), note: 'Số liệu gộp từ các khách cùng ngành, không hiện tên khách. Cần ≥ 2 khách có chấm trang đích để so sánh đặc điểm trang.' };
  }

  // ---------- Độ tin cậy dữ liệu: giao việc sửa (issue #6) ----------
  // Bấm nhiều lần không tạo trùng: còn việc mở cho cùng vấn đề → trả lại việc đó. Không tự sửa / tự bật gì.
  function dataTask(req, u, b, now = Date.now()) {
    const entry = visibleEntries(req).find((e) => e.ws.id === Number(b.wsId));
    if (!entry) throw new Error('Không tìm thấy khách hàng');
    if (!can(u, 'tasks.manage')) throw new Error('Tài khoản của bạn không giao việc được');
    const key = String(b.key || '');
    if (!/^[a-z]+:[a-z]+$/.test(key)) throw new Error('Vấn đề không hợp lệ');
    let dh; try { dh = dataHealth(entry, now); } catch (e) { dh = errorHealth(safeError(e, `datahealth ${entry.row.name}`)); }
    const issue = dh.issues.find((i) => i.key === key);
    if (!issue) throw new Error('Vấn đề này đã hết — tải lại trang');
    const open = rootDb.prepare("SELECT id FROM tasks WHERE ws_id = ? AND source = 'data' AND ref LIKE ? AND status IN ('todo','doing') ORDER BY id LIMIT 1").get(entry.ws.id, `data|${key}|%`);
    if (open) return { created: false, task: tasks.get(open.id, now) };
    const id = tasks.addSystem({ ws_id: entry.ws.id, source: 'data', ref: `data|${key}|${now}`, priority: issue.severity,
      title: `Sửa dữ liệu ${issue.sourceLabel} — ${entry.row.name}`.slice(0, 200),
      detail: [`Vấn đề: ${issue.text}`, `Nguồn: ${issue.sourceLabel}${issue.required ? ' (bắt buộc)' : ''}`, `Mức tin cậy hiện tại: ${CONFIDENCE[dh.dataConfidence]}`, issue.action ? `Cách sửa: ${issue.action.text}${issue.action.path ? '' : ` (${issue.action.href})`}` : ''].filter(Boolean).join('\n'),
      link: issue.action?.path || '', created_by: u.id, created_by_name: u.name }, now);
    return { created: true, task: tasks.get(id, now) };
  }

  // ---------- 77. Bản tin CEO ----------
  function digest(req = null, now = Date.now(), { finance = true } = {}) {
    const ov = overview(req, now, { finance }), a = ov.agency, b = brand();
    const risk = ov.clients.filter((x) => x.risk.level === 'high').slice(0, 5);
    const offGoal = ov.clients.filter((x) => x.goalStatus === 'bad').slice(0, 5);
    const debts = !finance ? [] : ov.clients.filter((x) => x.debtLate > 7).sort((x, y) => y.debt - x.debt).slice(0, 5);
    const best = ov.clients.filter((x) => x.leads).sort((x, y) => (x.cpl ?? 1e15) - (y.cpl ?? 1e15)).slice(0, 3);
    const openTasks = rootDb.prepare("SELECT COUNT(*) n FROM tasks WHERE status IN ('todo','doing')").get().n;
    const wk = (() => { const s = now - 7 * DAY; return { done: rootDb.prepare("SELECT COUNT(*) n FROM tasks WHERE status = 'done' AND done_at >= ?").get(s).n, created: rootDb.prepare('SELECT COUNT(*) n FROM tasks WHERE created_at >= ?').get(s).n }; })();
    const lines = [
      `👔 <b>Bản tin điều hành${b.name ? ` — ${esc(b.name)}` : ''}</b>`,
      `Tháng ${Number(a.month.slice(5))}: ngày ${a.day}/${a.daysInMonth}`,
      '',
      `💰 Chi phí quảng cáo đang quản lý: <b>${short(a.spend)}</b> · ${a.leads} khách tiềm năng · ${money(a.cpl)}/khách${a.dataErrors ? ` <i>(chỉ tính ${a.withData}/${a.clients} khách đọc được dữ liệu)</i>` : ''}`,
      `🧪 Dữ liệu đủ tin cậy: <b>${a.data.good}/${a.data.total}</b> khách${a.data.good < a.data.total ? ` (cũ ${a.data.stale} · thiếu ${a.data.partial} · lỗi ${a.data.error})` : ''} · đồng bộ gần nhất ${a.data.lastSyncText}`,
      ...(a.data.excluded.spend || a.data.excluded.leads ? [`<i>Tổng chi phí tính trên ${a.data.included.spend}/${a.clients} khách, khách tiềm năng trên ${a.data.included.leads}/${a.clients}, chi phí/khách trên ${a.data.included.cpl}/${a.clients} — số còn lại thiếu dữ liệu.</i>`] : []),
      ...(finance ? [`🧾 Phí dịch vụ dự kiến tháng: <b>${short(a.mrr)}</b>${a.debt ? ` · Công nợ: <b>${short(a.debt)}</b>` : ''}`] : []),
      `✅ Việc tuần qua: hoàn thành ${wk.done}, mới ${wk.created} · còn mở ${openTasks}${a.overdue ? ` (trễ hạn ${a.overdue})` : ''}`,
    ];
    if (risk.length) lines.push('', `🚨 <b>Khách có nguy cơ bỏ (${a.atRisk})</b>`, ...risk.map((x) => `• ${esc(x.name)} — ${x.risk.score}/100: ${esc(x.risk.reasons[0] || '')}`));
    if (offGoal.length) lines.push('', '🎯 <b>Dự kiến trượt mục tiêu</b>', ...offGoal.map((x) => { const r = x.goalRows.find((g) => g.status === 'bad'); return `• ${esc(x.name)}${r ? ` — ${esc(r.label)}: dự kiến ${r.key === 'cpl' || r.key === 'spend' || r.key === 'revenue' ? short(r.projected) : Math.round(r.projected || 0)} / mục tiêu ${r.key === 'cpl' || r.key === 'spend' || r.key === 'revenue' ? short(r.target) : r.target}` : ''}`; }));
    if (debts.length) lines.push('', '⏰ <b>Nợ phí quá hạn</b>', ...debts.map((x) => `• ${esc(x.name)} — ${short(x.debt)} (trễ ${x.debtLate} ngày)`));
    const noLead = ov.clients.filter((x) => x.risk.codes?.some((c) => c === 'no_lead_ever' || c === 'no_lead_recent'));
    if (noLead.length) lines.push('', '📵 <b>Đang chi quảng cáo nhưng không ra khách</b>', ...noLead.slice(0, 5).map((x) => `• ${esc(x.name)} — ${esc(x.risk.reasons.find((r) => /chưa (từng ghi nhận|có) khách tiềm năng/.test(r)) || '')}`));
    if (best.length) lines.push('', '🏆 <b>Hiệu quả nhất</b>', ...best.map((x) => `• ${esc(x.name)} — ${x.leads} khách, ${money(x.cpl)}/khách`));
    const unknown = ov.clients.filter((x) => x.risk.level === 'unknown');
    if (unknown.length) lines.push('', `❔ <b>Chưa đánh giá được rủi ro (${unknown.length})</b> — thiếu hoặc không đọc được dữ liệu`, ...unknown.slice(0, 5).map((x) => `• ${esc(x.name)}: ${esc(x.error || (x.risk.reasons[0] || '').replace(/^Thiếu dữ liệu: /, ''))}`), ...(unknown.length > 5 ? [`• … và ${unknown.length - 5} khách khác`] : []));
    if (!risk.length && !offGoal.length && !debts.length && !unknown.length && !noLead.length) lines.push('', '👍 Không có khách nào cần chú ý đặc biệt.');
    const text = lines.join('\n');
    const html = `<div style="font:15px/1.6 system-ui,sans-serif;color:#1b1f24;max-width:640px">${text.split('\n').map((l) => (l ? `<div>${l}</div>` : '<br>')).join('')}</div>`;
    return { text, html, subject: `Bản tin điều hành tuần ${vnDate(now)}`, overview: ov };
  }
  async function sendDigest(now = Date.now(), { test = false } = {}) {
    const c = cfg(), d = digest(null, now), out = { telegram: null, email: null };
    if ((c.digest.telegram || test) && notify) { try { await notify(d.text); out.telegram = true; } catch (e) { out.telegram = e.message; } }
    if (c.digest.email && sendMail) {
      try { await sendMail(smtp(), { to: c.digest.email, subject: d.subject, html: d.html, text: d.text.replace(/<[^>]+>/g, '') }); out.email = true; } catch (e) { out.email = e.message; }
    }
    return out;
  }
  // Sáng thứ Hai từ 8h (giờ VN), mỗi tuần 1 lần
  async function tick(now = Date.now()) {
    const c = cfg(), vn = new Date(now + VN);
    if (!c.digest.on || vn.getUTCDay() !== 1 || vn.getUTCHours() < 8) return null;
    const key = `exec-digest|${vnDate(now)}`;
    if (rootDb.prepare('SELECT 1 FROM alerts_sent WHERE key = ?').get(key)) return null;
    rootDb.prepare('INSERT INTO alerts_sent (key, at) VALUES (?,?)').run(key, now);
    if (!clients.all().length) return null;
    return sendDigest(now);
  }
  function start() { const h = setInterval(() => tick().catch((e) => console.error('[exec]', e.message)), 15 * 60_000); h.unref(); return h; }

  // ---------- HTTP ----------
  const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
  async function readJson(req) { let s = ''; for await (const ch of req) { s += ch; if (s.length > 20_000) throw new Error('Dữ liệu quá lớn'); } return s ? JSON.parse(s) : {}; }

  // Bảng chỉ số mọi khách: điểm sức khỏe + chỉ số cốt lõi (30 ngày đến hôm qua), xếp khách yếu nhất lên đầu
  const CORE = ['leads', 'cpl', 'cvr', 'ctr', 'close_rate', 'fast_rate', 'roas', 'lost_budget', 'bounce'];
  function kpiMatrix(req, now = Date.now()) {
    const R = makeRange(vnDate(now - 30 * DAY), vnDate(now - DAY));
    const rows = [];
    for (const entry of visibleEntries(req)) {
      if (!entry.ws.kpi) continue;
      try {
        const d = entry.ws.run(() => entry.ws.kpi.board(R, { trend: false, now }));
        const by = Object.fromEntries(d.items.map((x) => [x.id, x]));
        rows.push({ id: entry.row.id, name: entry.row.name, prefix: entry.ws.prefix, score: d.score,
          bad: d.items.filter((x) => x.status === 'bad').map((x) => x.label).slice(0, 5),
          cells: Object.fromEntries(CORE.map((k) => [k, by[k] ? { text: by[k].text, status: by[k].status, change: by[k].change, better: by[k].better } : null])) });
      } catch (e) { rows.push({ id: entry.row.id, name: entry.row.name, prefix: entry.ws.prefix, score: null, bad: [], cells: {}, error: safeError(e, `kpi ${entry.row.name}`) }); }
    }
    rows.sort((a, b) => (a.score ?? 101) - (b.score ?? 101));
    return { range: { from: R.from, to: R.to }, metrics: CORE.map((k) => ({ id: k, label: KPI[k].label })), rows };
  }

  // /r/<token>/review (công khai qua token), /exec + /api/exec/* (đã qua gateRoot), /api/time* (mọi nhân viên đăng nhập)
  async function handle(req, res, url, pages) {
    const p = url.pathname;
    const rm = /^\/r\/([\w-]{16,})\/review$/.exec(p);
    if (rm && req.method === 'GET') {
      const entry = clients.byToken(rm[1]);
      if (!entry?.ws) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('Không tìm thấy báo cáo'); return true; }
      const d = reviewData(entry, url.searchParams.get('m') || '');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'x-robots-tag': 'noindex', 'cache-control': 'no-store' });
      res.end(renderReview(d, { token: rm[1] }));
      return true;
    }
    if (!(p === '/exec' || p.startsWith('/api/exec') || p.startsWith('/api/time'))) return false;
    const u = req.user || auth.user(req);
    if (!u) { if (p === '/exec') { res.writeHead(302, { location: '/login?next=/exec' }); res.end(); } else json(res, 401, { error: 'Cần đăng nhập', code: 'LOGIN' }); return true; }
    req.user = u;
    try {
      if (p === '/exec' && req.method === 'GET') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(pages.exec()); return true; }
      const q = url.searchParams;
      // Ghi giờ công (mọi nhân viên)
      if (p === '/api/time' && req.method === 'GET') {
        const list = timeList(u, { month: /^\d{4}-\d{2}$/.test(q.get('m') || '') ? q.get('m') : monthKey(), all: q.get('all') === '1' });
        const cl = clients.all().filter((e) => e.ws && canWs(u, e.ws.id)).map((e) => ({ id: e.ws.id, name: e.row.name }));
        return json(res, 200, { rows: list, clients: cl, total: list.reduce((a, r) => a + r.minutes, 0) }), true;
      }
      if (p === '/api/time' && req.method === 'POST') return json(res, 200, logTime(u, await readJson(req))), true;
      const td = /^\/api\/time\/(\d+)\/delete$/.exec(p);
      if (td && req.method === 'POST') return json(res, 200, deleteTime(u, td[1])), true;
      // Từ đây: chủ / quản lý (gateRoot đã kiểm tra quyền clients.manage)
      if (req.method === 'GET') {
        const m = /^\d{4}-\d{2}$/.test(q.get('m') || '') ? q.get('m') : monthKey();
        const fin = u.role === 'owner';
        const fn = {
          '/api/exec/overview': () => overview(req, Date.now(), { finance: fin }),
          '/api/exec/pnl': () => (u.role === 'owner' ? pnl(req, m) : (() => { throw new Error('Chỉ chủ agency xem lãi lỗ'); })()),
          '/api/exec/staff': () => staff(req, Date.now(), { finance: fin }),
          '/api/exec/learnings': () => learnings(req),
          '/api/exec/kpi': () => kpiMatrix(req),
          '/api/exec/digest': () => { const d = digest(req, Date.now(), { finance: fin }); return { text: d.text, html: d.html, config: cfg().digest }; },
          '/api/exec/config': () => (!fin ? { digest: cfg().digest } : { ...cfg(), people: auth.listUsers().filter((x) => x.role !== 'client').map((x) => ({ id: x.id, name: x.name, role: x.role })) }),
        }[p];
        if (!fn) return json(res, 404, { error: 'not found' }), true;
        return json(res, 200, { owner: u.role === 'owner', ...fn() }), true;
      }
      const b = await readJson(req);
      if (p === '/api/exec/config') { if (u.role !== 'owner') throw new Error('Chỉ chủ agency sửa'); return json(res, 200, saveCfg(b)), true; }
      if (p === '/api/exec/data-task') return json(res, 200, dataTask(req, u, b)), true;
      if (p === '/api/exec/digest/test') {
        if (u.role !== 'owner') throw new Error('Chỉ chủ agency gửi thử');
        const r = await sendDigest(Date.now(), { test: true });
        if (r.telegram !== true && r.email !== true) throw new Error(typeof r.telegram === 'string' ? r.telegram : typeof r.email === 'string' ? r.email : 'Chưa cài Telegram cho agency hoặc email nhận bản tin');
        return json(res, 200, { ok: true, ...r, message: `Đã gửi${r.telegram === true ? ' Telegram' : ''}${r.email === true ? ' email' : ''}` }), true;
      }
      return json(res, 404, { error: 'not found' }), true;
    } catch (e) { return json(res, 400, { error: e.message }), true; }
  }

  return { handle, tick, start, cfg, saveCfg, logTime, timeList, deleteTime, overview, churnRisk, clientNumbers, pnl, staff, reviewData, renderReview, learnings, digest, sendDigest, kpiMatrix };
}
