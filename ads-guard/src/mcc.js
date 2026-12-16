// 🏢 Quản lý cả MCC (cho agency): tự nhận mọi tài khoản Google Ads mà đăng nhập Google của agency quản lý,
// xem sức khỏe toàn bộ trên 1 màn hình (tạm ngưng, quảng cáo bị từ chối, tiêu quá / thiếu ngân sách, không tiêu tiền,
// hạn mức tài khoản sắp hết) và tạo dự án cho tài khoản chưa có dự án bằng 1 nút.
// Chỉ chủ agency / quản lý được giao toàn bộ khách mới xem được. Khách dùng thử (Script) không bao giờ thấy.
import { config, enabled } from './config.js';
import * as g from './google.js';
import { isHardAdsError } from './google.js';
import { withAdsPurpose } from './adsquota.js';

const DAY = 86400_000;
const vnDate = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const fmt = (n) => Math.round(n || 0).toLocaleString('vi-VN');

// Các ngày lịch trước hôm nay (n ngày). Google KHÔNG trả dòng cho ngày không tiêu → ngày thiếu = 0 ₫.
// (Trước đây bỏ qua ngày thiếu → tài khoản tiêu 0 ₫ cả tuần như Agrita không bị cảnh báo gì.)
export function calDays(days, t, n) {
  const m = new Map((days || []).map((d) => [d.date, d])), out = [];
  for (let i = n; i >= 1; i--) { const date = vnDate(t - i * DAY); out.push(m.get(date) || { date, cost: 0, conv: 0, clicks: 0 }); }
  return out;
}
const parseVn = (s) => (s ? Date.parse(String(s).replace(' ', 'T') + '+07:00') : NaN);
export const clock = (ms) => { const d = new Date(ms + 7 * 3600_000); const p = (n) => String(n).padStart(2, '0'); return `${p(d.getUTCHours())}:${p(d.getUTCMinutes())} ${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}`; };
export const runwayText = (days) => (days < 1 ? `${Math.max(1, Math.round(days * 24))} giờ` : days < 10 ? `${(Math.floor(days * 10) / 10).toLocaleString('vi-VN')} ngày` : `${Math.floor(days)} ngày`);

// Hạn mức tài khoản: còn bao nhiêu, tiêu bao nhiêu / ngày, còn chạy được bao lâu, dự kiến hết lúc nào
export function budgetRunway(h, t = Date.now()) {
  if (!h) return null;
  const b = h.accountBudget;
  if (!b) return { kind: 'none' }; // không có ngân sách tài khoản → thanh toán tự động, không có hạn mức
  const cal = calDays(h.days, t, 7), avgN = (n) => cal.slice(-n).reduce((s, d) => s + d.cost, 0) / n;
  // Lấy mức cao hơn giữa TB 3 ngày và TB 7 ngày → ước tính thận trọng
  let rate = Math.max(avgN(3), avgN(7)), basis = 'spend';
  if (rate <= 0 && h.campaigns > 0 && h.dailyBudget > 0) { rate = h.dailyBudget; basis = 'budget'; }
  const endMs = b.end ? parseVn(b.end) : null, base = { start: b.start || null, end: b.end || null, endMs: Number.isFinite(endMs) ? endMs : null, rate: Math.round(rate), basis };
  if (b.expired) return { kind: 'expired', ...base, served: b.served };
  if (b.upcoming) return { kind: 'upcoming', ...base, limit: b.limit, served: b.served };
  if (b.limit == null) return { kind: b.unknown ? 'unknown' : 'unlimited', ...base, served: b.served };
  const remain = b.limit - b.served, days = rate > 0 ? Math.max(0, remain) / rate : null;
  return { kind: 'limit', ...base, limit: b.limit, served: b.served, remain, days, runOutMs: days != null ? t + days * DAY : null };
}

// Đánh giá 1 tài khoản → danh sách vấn đề { level: red | amber, key, text, fix }
export function assessAccount(acc, h, t = Date.now()) {
  const out = [];
  if (acc.status === 'SUSPENDED') return [{ level: 'red', key: 'suspended', text: 'Tài khoản bị Google TẠM NGƯNG', fix: 'Mở Google Ads xem thông báo chính sách / thanh toán và gửi khiếu nại.' }];
  if (acc.status === 'CANCELED' || acc.status === 'CLOSED') return [];
  if (!h) return out;
  if (h.disapproved) out.push({ level: 'red', key: 'disapproved', text: `${h.disapproved} quảng cáo đang bật bị Google TỪ CHỐI`, fix: 'Mở dự án → Tối ưu → Sức khỏe quảng cáo, sửa nội dung / trang đích rồi gửi xét lại.' });
  const days = h.days || [], today = vnDate(t);
  const past = days.filter((d) => d.date < today); // bỏ hôm nay (chưa hết ngày)
  const cal = (n) => calDays(days, t, n), sumC = (arr) => arr.reduce((s, d) => s + d.cost, 0);
  const rw = budgetRunway(h, t);
  const budgetStopped = (rw?.kind === 'limit' && rw.remain <= 0) || rw?.kind === 'expired';
  if (!budgetStopped && h.campaigns > 0 && h.dailyBudget > 0 && sumC(cal(2)) === 0) {
    out.push({ level: 'red', key: 'nospend', text: `Có ${h.campaigns} chiến dịch đang bật nhưng 2 ngày qua không tiêu đồng nào`, fix: 'Kiểm tra thanh toán (thẻ lỗi / hết tiền trả trước), quảng cáo bị từ chối hoặc lịch chạy.' });
  } else if (!budgetStopped && h.dailyBudget > 0 && past.length >= 3) { // hết hạn mức thì tiêu thiếu là đương nhiên
    const a3 = sumC(cal(3)) / 3, r = a3 / h.dailyBudget;
    if (r > 1.3) out.push({ level: 'amber', key: 'over', text: `Tiêu TB 3 ngày gần nhất ${fmt(a3)} ₫/ngày — vượt ${Math.round((r - 1) * 100)}% tổng ngân sách ngày (${fmt(h.dailyBudget)} ₫)`, fix: 'Google được phép tiêu tới 2× ngân sách ngày; nếu cả tháng vượt, giảm ngân sách hoặc đặt giới hạn.' });
    else if (r < 0.5) out.push({ level: 'amber', key: 'under', text: `Chỉ tiêu ${Math.round(r * 100)}% ngân sách ngày (TB 3 ngày gần nhất ${fmt(a3)} / ${fmt(h.dailyBudget)} ₫)`, fix: 'Giá thầu thấp, Điểm chất lượng thấp hoặc ít người tìm → xem trang 🚀 Ads nâng cao của dự án.' });
  }
  const cost7 = sumC(past), conv7 = past.reduce((s, d) => s + d.conv, 0);
  if (cost7 > 0 && conv7 === 0 && past.length >= 5) out.push({ level: 'amber', key: 'noconv', text: `Tiêu ${fmt(cost7)} ₫ trong ${past.length} ngày mà không có chuyển đổi nào`, fix: 'Kiểm tra mã chuyển đổi trên website còn chạy không (dự án → Ads nâng cao → Chẩn đoán chuyển đổi).' });
  if (rw?.kind === 'expired' && (h.campaigns > 0 || cost7 > 0)) {
    out.push({ level: 'red', key: 'budget_expired', text: `Ngân sách tài khoản đã HẾT HẠN${rw.end ? ` (${String(rw.end).slice(0, 10)})` : ''} — quảng cáo không chạy được`, fix: 'Google Ads → Thanh toán → Ngân sách tài khoản → tạo ngân sách mới.' });
  } else if (rw?.kind === 'limit') {
    if (rw.remain <= 0) out.push({ level: 'red', key: 'budget_out', text: 'Hạn mức chi tiêu của tài khoản (account budget) đã HẾT — quảng cáo đã dừng', fix: 'Google Ads → Thanh toán → Ngân sách tài khoản → tăng hạn mức / nạp thêm.' });
    else if (rw.days != null && rw.days < 7) {
      const note = rw.basis === 'budget' ? ' (ước theo ngân sách ngày vì gần đây không tiêu)' : '';
      out.push({ level: rw.days < 3 ? 'red' : 'amber', key: 'budget_low', text: `Hạn mức tài khoản còn ${fmt(rw.remain)} ₫ ≈ ${runwayText(rw.days)} chạy — dự kiến hết khoảng ${clock(rw.runOutMs)}${note}`, fix: 'Nạp thêm / tăng hạn mức trước khi quảng cáo tự dừng.' });
    }
  }
  if (rw && rw.kind !== 'expired' && rw.endMs) {
    const dl = (rw.endMs - t) / DAY;
    if (Number.isFinite(dl) && dl >= 0 && dl < 5) out.push({ level: 'amber', key: 'budget_end', text: `Ngân sách tài khoản hết hạn sau ${runwayText(dl)} (${String(rw.end).slice(0, 10)})`, fix: 'Tạo ngân sách tài khoản mới để quảng cáo không bị dừng.' });
  }
  return out;
}
const BUDGET_KEYS = new Set(['budget_out', 'budget_low', 'budget_expired', 'budget_end']);

export function makeMcc({ rootDb, rootSettings, clients, root, auth, api = g, notify = null, now = () => Date.now() }) {
  rootDb.exec(`CREATE TABLE IF NOT EXISTS mcc_accounts (id TEXT PRIMARY KEY, name TEXT, login TEXT, via TEXT, status TEXT, currency TEXT, health TEXT, issues TEXT, error TEXT, checked_at INTEGER)`);
  const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
  const getJ = (k, d) => { try { return JSON.parse(rootSettings.get(k) || '') ?? d; } catch { return d; } };
  const ready = () => root.run(() => enabled.oauth && !!config.ads.developerToken);
  let running = null;

  // Dự án đang gắn với từng tài khoản Ads (1 tài khoản có thể tách nhiều dự án theo chiến dịch)
  function projectsByAccount() {
    const m = new Map();
    const add = (cid, e) => { cid = String(cid || '').replace(/-/g, ''); if (!cid) return; if (!m.has(cid)) m.set(cid, []); m.get(cid).push(e); };
    add(rootSettings.get('ads.customerId'), { id: 0, name: rootSettings.get('agency.name') || 'Website chính', href: '/' });
    for (const e of clients.all()) if (e.ws && e.row.id) add(e.ws.settings.get('ads.customerId'), { id: e.row.id, name: e.row.name, href: e.ws.prefix + '/' });
    return m;
  }

  async function refresh() {
    if (running) return running;
    running = (async () => {
      if (!ready()) throw new Error('Cần đăng nhập Google + Developer token ở 👔 Điều hành → 🔑 Kết nối chung trước.');
      // Quét MCC = P3, tính vào phần riêng của agency (nằm trong P3), không ăn vào phần của từng tài khoản khách
      const P3 = (fn) => withAdsPurpose({ bucket: 'P3', acct: 'agency', job: 'mcc' }, fn);
      const accs = await P3(() => root.run(() => api.listMccClients()));
      const st = rootDb.prepare('INSERT OR REPLACE INTO mcc_accounts VALUES (?,?,?,?,?,?,?,?,?,?)');
      const fresh = [];
      let deferred = null; // hạn mức / mạng / đăng nhập: dừng quét, GIỮ số liệu cũ của tài khoản chưa quét được
      for (const a of accs.slice(0, 150)) {
        let h = null, err = null;
        if (a.status === 'ENABLED' && !deferred) { try { h = await P3(() => root.run(() => api.fetchAccountHealth(a))); } catch (e) { if (isHardAdsError(e)) deferred = e; else err = String(e.message).slice(0, 300); } }
        if (deferred && a.status === 'ENABLED') {
          const old = rootDb.prepare('SELECT issues FROM mcc_accounts WHERE id = ?').get(a.id);
          if (!old) st.run(a.id, a.name, a.login, a.via || '', a.status, a.currency || '', 'null', '[]', 'Chưa quét được: tạm hoãn vì hạn mức Google Ads', now());
          fresh.push({ ...a, issues: [] }); // không báo lại vấn đề cũ, không xoá
          continue;
        }
        const issues = assessAccount(a, h, now());
        st.run(a.id, a.name, a.login, a.via || '', a.status, a.currency || '', JSON.stringify(h), JSON.stringify(issues), err, now());
        fresh.push({ ...a, issues });
      }
      const ids = new Set(accs.map((a) => a.id));
      for (const r of rootDb.prepare('SELECT id FROM mcc_accounts').all()) if (!ids.has(r.id)) rootDb.prepare('DELETE FROM mcc_accounts WHERE id = ?').run(r.id);
      // Báo Telegram vấn đề ĐỎ mới (mỗi vấn đề 1 lần / ngày)
      const day = vnDate(now()), sent = getJ('_mccAlerted', {});
      const news = [];
      for (const a of fresh) for (const i of a.issues) if (i.level === 'red') { const k = `${a.id}|${i.key}`; if (sent[k] !== day) { news.push(`• <b>${String(a.name).replace(/[<>&]/g, '')}</b>: ${i.text}`); sent[k] = day; } }
      for (const k of Object.keys(sent)) if (sent[k] < vnDate(now() - 7 * DAY)) delete sent[k];
      // Có tài khoản sắp cạn / đã cạn hạn mức → quét lại mỗi giờ thay vì 6 giờ
      const urgent = fresh.some((a) => a.issues.some((i) => i.level === 'red' && BUDGET_KEYS.has(i.key)));
      // Quét dở (bị hoãn) → không ghi mốc "đã quét xong", lần sau quét tiếp
      rootSettings.set({ _mccAlerted: JSON.stringify(sent), ...(deferred ? { _mccError: `Quét dở: ${String(deferred.message).slice(0, 250)}` } : { _mccAt: String(now()), _mccError: '' }), _mccUrgent: urgent ? '1' : '' });
      if (news.length && notify) await Promise.resolve(notify(`🏢 <b>Tài khoản Google Ads cần xử lý</b>\n${news.slice(0, 15).join('\n')}${news.length > 15 ? `\n… và ${news.length - 15} vấn đề khác` : ''}\nXem: /mcc`)).catch(() => {});
      return fresh.length;
    })().catch((e) => { rootSettings.set({ _mccError: String(e.message).slice(0, 300) }); throw e; }).finally(() => { running = null; });
    return running;
  }

  function view() {
    const proj = projectsByAccount();
    const rows = rootDb.prepare('SELECT * FROM mcc_accounts').all().map((r) => {
      const h = JSON.parse(r.health || 'null'), issues = JSON.parse(r.issues || '[]');
      const past = (h?.days || []).filter((d) => d.date < vnDate(now()));
      const cost7 = past.reduce((s, d) => s + d.cost, 0), conv7 = past.reduce((s, d) => s + d.conv, 0);
      return { id: r.id, name: r.name, login: r.login, via: r.via, status: r.status, currency: r.currency, error: r.error, checked_at: r.checked_at, issues,
        cost7: Math.round(cost7), conv7: Math.round(conv7 * 10) / 10, yesterday: Math.round(past.at(-1)?.cost || 0), dailyBudget: Math.round(h?.dailyBudget || 0), campaigns: h?.campaigns || 0,
        disapproved: h?.disapproved || 0, accountBudget: h?.accountBudget || null, budget: budgetRunway(h, now()), projects: proj.get(r.id) || [] };
    });
    const rank = (r) => (r.issues.some((i) => i.level === 'red') ? 0 : r.issues.length ? 1 : r.status !== 'ENABLED' ? 3 : 2);
    rows.sort((a, b) => rank(a) - rank(b) || b.cost7 - a.cost7);
    return { ready: ready(), urgent: rootSettings.get('_mccUrgent') === '1', at: Number(rootSettings.get('_mccAt') || 0) || null, error: rootSettings.get('_mccError') || '', rows,
      summary: { accounts: rows.filter((r) => r.status === 'ENABLED' || r.status === 'SUSPENDED').length, closed: rows.filter((r) => r.status === 'CANCELED' || r.status === 'CLOSED').length,
        budgetLow: rows.filter((r) => r.issues.some((i) => BUDGET_KEYS.has(i.key))).length, red: rows.filter((r) => rank(r) === 0).length, amber: rows.filter((r) => rank(r) === 1).length,
        noProject: rows.filter((r) => r.status === 'ENABLED' && !r.projects.length).length, cost7: rows.reduce((s, r) => s + r.cost7, 0) } };
  }

  function createProject(id, { name, website } = {}) {
    const r = rootDb.prepare('SELECT * FROM mcc_accounts WHERE id = ?').get(String(id));
    if (!r) throw new Error('Không thấy tài khoản — bấm Quét lại');
    if (projectsByAccount().has(r.id)) throw new Error('Tài khoản này đã có dự án');
    const ws = clients.create({ name: String(name || r.name).trim() || r.name, website: website || '' });
    ws.run(() => ws.settings.set({ 'ads.customerId': r.id, 'ads.loginCustomerId': r.login && r.login !== r.id ? r.login : '', 'ads.customerName': r.name }));
    return { ok: true, id: ws.id, href: ws.prefix + '/', settings: ws.prefix + '/settings', message: `Đã tạo dự án "${ws.name}" gắn tài khoản ${r.id}. Dữ liệu sẽ về trong lần đồng bộ tới (~1 giờ) hoặc bấm Đồng bộ ở dự án.` };
  }

  let timer = null;
  function start() {
    const gap = () => (rootSettings.get('_mccUrgent') === '1' ? 55 * 60_000 : 5.5 * 3600_000);
    const tick = () => { if (ready() && Date.now() - Number(rootSettings.get('_mccAt') || 0) > gap()) refresh().catch((e) => console.error('[mcc]', e.message)); };
    timer = setInterval(tick, 30 * 60_000); timer.unref();
    setTimeout(tick, 60_000).unref();
  }

  // Quyền: chủ agency, hoặc nhân viên quản lý mọi khách hàng
  const allowed = (u) => !!u && (u.role === 'owner' || (u.role === 'manager' && u.clients === 'all'));
  async function handle(req, res, url, pages) {
    const p = url.pathname;
    if (!(p === '/mcc' || p.startsWith('/api/mcc'))) return false;
    const u = req.user || auth.user(req);
    if (!u) { if (p === '/mcc') { res.writeHead(302, { location: '/login?next=/mcc' }); res.end(); } else json(res, 401, { error: 'Cần đăng nhập', code: 'LOGIN' }); return true; }
    if (!allowed(u)) { json(res, 403, { error: 'Chỉ chủ agency hoặc quản lý toàn bộ khách mới xem được tài khoản MCC' }); return true; }
    try {
      if (p === '/mcc' && req.method === 'GET') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(pages.mcc()); return true; }
      if (p === '/api/mcc' && req.method === 'GET') return json(res, 200, view()), true;
      if (p === '/api/mcc/refresh' && req.method === 'POST') { await refresh(); return json(res, 200, view()), true; }
      const m = /^\/api\/mcc\/(\d+)\/project$/.exec(p);
      if (m && req.method === 'POST') {
        let s = ''; for await (const ch of req) { s += ch; if (s.length > 4096) throw new Error('Dữ liệu quá lớn'); }
        return json(res, 200, { ...createProject(m[1], s ? JSON.parse(s) : {}), view: view() }), true;
      }
      return json(res, 404, { error: 'Không có' }), true;
    } catch (e) { return json(res, 400, { error: e.message }), true; }
  }

  return { refresh, view, createProject, handle, start, stop: () => clearInterval(timer), assessAccount, budgetRunway };
}
