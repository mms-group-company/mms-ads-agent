// 🛰️ Tổng quan hệ thống (Superadmin / Chủ agency): mọi dự án của mọi khách thuê phần mềm + khách agency trên 1 trang.
// Mỗi dự án: chi phí hôm nay / 7 / 30 ngày, click, chuyển đổi Google, khách tiềm năng, chi phí / khách, click ảo, đồng bộ,
// trạng thái gói thuê, và các tín hiệu cần tối ưu ngay (chi tiền không ra khách, chi phí / khách tăng, chi tiêu tăng vọt / tụt,
// mất đo lường, dữ liệu cũ, khách chưa gọi lại, gói sắp hết hạn). Chỉ đọc, không đổi gì trên Google Ads.
import { vnDate } from './range.js';
import { dataHealth } from './datahealth.js';
import { config } from './config.js';

const DAY = 86400_000;
const startOf = (d) => Date.parse(`${d}T00:00:00+07:00`);
// Khoảng ngày theo giờ VN: a..b ngày trước (0 = hôm nay)
const span = (now, a, b) => { const from = vnDate(now - a * DAY), to = vnDate(now - b * DAY); return { from, to, start: startOf(from), end: startOf(to) + DAY }; };
const LV = { bad: 3, warn: 1, info: 0 };
const vnd = (v) => `${Math.round(v || 0).toLocaleString('vi-VN')} ₫`;

function numbers(db, r) {
  const a = db.prepare(`SELECT COALESCE(SUM(cost),0) cost, COALESCE(SUM(clicks),0) clicks, COALESCE(SUM(impressions),0) impressions,
    COALESCE(SUM(conversions),0) conv, COALESCE(SUM(conv_value),0) value, COALESCE(SUM(invalid_clicks),0) invalid FROM ads_daily WHERE date BETWEEN ? AND ?`).get(r.from, r.to);
  const l = db.prepare(`SELECT COALESCE(SUM(CASE WHEN quality IN ('ok','suspect') AND status != 'junk' THEN 1 ELSE 0 END),0) leads,
    COALESCE(SUM(CASE WHEN status = 'won' THEN 1 ELSE 0 END),0) won FROM leads WHERE created_at >= ? AND created_at < ?`).get(r.start, r.end);
  const s = db.prepare(`SELECT COUNT(*) ad, COALESCE(SUM(CASE WHEN fraud_score >= ? THEN 1 ELSE 0 END),0) bad FROM sessions
    WHERE started_at >= ? AND started_at < ? AND (gclid IS NOT NULL OR gbraid IS NOT NULL OR wbraid IS NOT NULL)`).get(config.fraudThreshold, r.start, r.end);
  return { ...a, ...l, adSessions: s.ad, badSessions: s.bad, cpl: l.leads ? a.cost / l.leads : null, cpa: a.conv ? a.cost / a.conv : null,
    invalidRate: a.clicks + a.invalid > 0 ? a.invalid / (a.clicks + a.invalid) : null };
}

export function makePlatform({ clients, saas = null }) {
  function project(entry, now) {
    const { row, ws } = entry;
    return ws.run(() => {
      const db = ws.db;
      const today = numbers(db, span(now, 0, 0)), d7 = numbers(db, span(now, 6, 0)), p7 = numbers(db, span(now, 13, 7)), d30 = numbers(db, span(now, 29, 0));
      const lastDate = db.prepare('SELECT MAX(date) d FROM ads_daily').get().d;
      const budget = lastDate ? db.prepare("SELECT COALESCE(SUM(budget),0) b, COUNT(DISTINCT campaign_id) n FROM ads_daily WHERE date = ? AND (status IS NULL OR status = 'ENABLED')").get(lastDate) : { b: 0, n: 0 };
      const waiting = db.prepare("SELECT COUNT(*) n FROM leads WHERE status = 'new' AND quality IN ('ok','suspect') AND created_at BETWEEN ? AND ?").get(now - 7 * DAY, now - 2 * 3600_000).n;
      let dh = null; try { dh = dataHealth(entry, now); } catch { dh = null; }
      return { today, d7, p7, d30, lastDate, budget: budget.b || 0, campaigns: budget.n || 0, waiting, syncAt: dh?.latestSyncAt || null, confidence: dh?.dataConfidence || 'unknown' };
    });
  }

  function signals(n, sub, now) {
    const out = [], add = (level, text, code) => out.push({ level, text, code });
    const { d7, p7, today } = n;
    if (d7.cost > 0 && d7.leads === 0 && d7.conv === 0) add(d7.cost >= 1_000_000 ? 'bad' : 'warn', `Chi ${vnd(d7.cost)} trong 7 ngày nhưng chưa có khách / chuyển đổi nào`, 'no_result');
    if (d7.cost > 0 && d7.clicks >= 20 && d7.adSessions === 0) add('bad', 'Website không ghi nhận lượt click quảng cáo nào trong 7 ngày → mất đo lường (mã theo dõi / gclid)', 'no_tracking');
    if (d7.cpl && p7.cpl && d7.leads >= 3 && p7.leads >= 3 && d7.cpl > p7.cpl * 1.4) add('warn', `Chi phí / khách tăng ${Math.round((d7.cpl / p7.cpl - 1) * 100)}% so với 7 ngày trước (${vnd(d7.cpl)})`, 'cpl_up');
    const avg = d7.cost / 7;
    if (avg > 0 && today.cost > Math.max(2.2 * avg, 300_000)) add('warn', `Hôm nay đã chi ${vnd(today.cost)} — gấp ${(today.cost / avg).toFixed(1)} lần trung bình 7 ngày`, 'spike');
    if (p7.cost >= 500_000 && d7.cost < p7.cost * 0.3) add('warn', `Chi tiêu tụt ${Math.round((1 - d7.cost / p7.cost) * 100)}% so với tuần trước — chiến dịch bị dừng, hết ngân sách hay lỗi thanh toán?`, 'drop');
    if (d7.invalidRate != null && d7.clicks >= 50 && d7.invalidRate > 0.12) add('warn', `Click không hợp lệ ${Math.round(d7.invalidRate * 100)}% (7 ngày)`, 'invalid');
    if (d7.adSessions >= 30 && d7.badSessions / d7.adSessions > 0.2) add('warn', `${Math.round(d7.badSessions / d7.adSessions * 100)}% lượt vào từ quảng cáo nghi click ảo`, 'fraud');
    if (n.d30.cost > 0 && (!n.syncAt || now - n.syncAt > 2 * DAY)) add('bad', n.syncAt ? `Số liệu Google Ads chưa đồng bộ ${Math.floor((now - n.syncAt) / DAY)} ngày` : 'Chưa đồng bộ được số liệu Google Ads', 'stale');
    if (n.waiting >= 3) add('warn', `${n.waiting} khách tiềm năng chờ gọi lại quá 2 giờ`, 'waiting');
    if (sub) {
      if (sub.kind === 'expired') add(n.d7.cost > 0 ? 'warn' : 'info', 'Gói thuê đã hết hạn (vẫn thu số liệu, khách không vào được phần mềm)', 'expired');
      else if (sub.daysLeft <= 3) add('info', `${sub.kind === 'trial' ? 'Dùng thử' : 'Gói'} còn ${sub.daysLeft} ngày`, 'expiring');
    }
    return out.sort((a, b) => LV[b.level] - LV[a.level]);
  }

  function overview(now = Date.now(), { q = '', kind = '', only = '' } = {}) {
    const items = [];
    for (const entry of clients.all()) {
      if (!entry.ws) continue;
      const { row, ws } = entry, isRoot = !row.slug;
      let sub = null; try { sub = !isRoot && saas ? saas.state(ws.id, now) : null; } catch { sub = null; }
      let rawSub = null; try { rawSub = sub && saas?.subOf ? saas.subOf(ws.id) : null; } catch { rawSub = null; }
      const owner = sub ? { kind: 'saas', key: `saas:${ws.id}`, name: rawSub?.company || sub.company || row.name, contact: rawSub?.contact || '', plan: sub.plan?.name || '', state: sub.kind, daysLeft: sub.daysLeft }
        : isRoot ? { kind: 'root', key: 'root', name: 'Website chính (hệ thống)' } : { kind: 'agency', key: 'agency', name: 'Khách agency (quản lý trực tiếp)' };
      const base = { id: ws.id, name: row.name, slug: row.slug, dashboard: (ws.prefix || '') + '/', industry: row.industry || '', owner };
      try {
        const n = project(entry, now), sig = signals(n, sub, now);
        const T = (x) => ({ cost: x.cost, clicks: x.clicks, conv: Math.round(x.conv * 10) / 10, leads: x.leads, won: x.won, cpl: x.cpl, cpa: x.cpa, value: x.value, invalidRate: x.invalidRate });
        items.push({ ...base, today: T(n.today), d7: T(n.d7), p7: T(n.p7), d30: T(n.d30), trend: n.p7.cost > 0 ? n.d7.cost / n.p7.cost - 1 : null,
          budget: n.budget, campaigns: n.campaigns, waiting: n.waiting, lastDate: n.lastDate, syncAt: n.syncAt, confidence: n.confidence,
          signals: sig, score: sig.reduce((a, s) => a + LV[s.level], 0) });
      } catch (e) {
        items.push({ ...base, error: String(e.message || e).slice(0, 200), signals: [{ level: 'bad', text: 'Không đọc được số liệu dự án', code: 'error' }], score: 3 });
      }
    }
    const ql = String(q || '').trim().toLowerCase();
    let list = items.filter((x) => (!kind || x.owner.kind === kind) && (!ql || `${x.name} ${x.slug} ${x.owner.name} ${x.owner.contact || ''}`.toLowerCase().includes(ql)));
    if (only === 'issues') list = list.filter((x) => x.score > 0);
    if (only === 'spend') list = list.filter((x) => x.d30?.cost > 0);
    list.sort((a, b) => b.score - a.score || (b.d7?.cost || 0) - (a.d7?.cost || 0) || a.name.localeCompare(b.name));
    // Theo thành viên (mỗi khách thuê = 1 thành viên; khách agency gom chung)
    const members = new Map();
    for (const x of items) {
      const m = members.get(x.owner.key) || { ...x.owner, projects: 0, active: 0, cost30: 0, cost7: 0, leads30: 0, conv30: 0, bad: 0, warn: 0 };
      m.projects++; if (x.d30?.cost > 0) m.active++;
      m.cost30 += x.d30?.cost || 0; m.cost7 += x.d7?.cost || 0; m.leads30 += x.d30?.leads || 0; m.conv30 += x.d30?.conv || 0;
      m.bad += x.signals.filter((s) => s.level === 'bad').length; m.warn += x.signals.filter((s) => s.level === 'warn').length;
      members.set(x.owner.key, m);
    }
    const sum = (f) => items.reduce((a, x) => a + (f(x) || 0), 0);
    const totals = {
      projects: items.length, active: items.filter((x) => x.d30?.cost > 0).length, members: [...members.values()].filter((m) => m.kind === 'saas').length,
      trial: [...members.values()].filter((m) => m.state === 'trial').length, paid: [...members.values()].filter((m) => m.state === 'paid').length, expired: [...members.values()].filter((m) => m.state === 'expired').length,
      costToday: sum((x) => x.today?.cost), cost7: sum((x) => x.d7?.cost), costPrev7: sum((x) => x.p7?.cost), cost30: sum((x) => x.d30?.cost), budget: sum((x) => x.budget),
      leads7: sum((x) => x.d7?.leads), leads30: sum((x) => x.d30?.leads), conv30: sum((x) => x.d30?.conv), clicks30: sum((x) => x.d30?.clicks),
      needFix: items.filter((x) => x.signals.some((s) => s.level === 'bad')).length, needLook: items.filter((x) => !x.signals.some((s) => s.level === 'bad') && x.signals.some((s) => s.level === 'warn')).length,
      waiting: sum((x) => x.waiting),
    };
    totals.cpl30 = totals.leads30 ? totals.cost30 / totals.leads30 : null;
    totals.trend = totals.costPrev7 ? totals.cost7 / totals.costPrev7 - 1 : null;
    return { at: now, totals, members: [...members.values()].sort((a, b) => (b.bad - a.bad) || (b.cost30 - a.cost30)), projects: list };
  }

  function csv(now = Date.now()) {
    const R = overview(now), q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const head = ['Dự án', 'Thành viên', 'Loại', 'Gói', 'Trạng thái gói', 'Chi hôm nay', 'Chi 7 ngày', 'Chi 7 ngày trước', 'Chi 30 ngày', 'Ngân sách/ngày', 'Click 30 ngày', 'Chuyển đổi Google 30 ngày', 'Khách 30 ngày', 'Chi phí/khách 30 ngày', 'Click không hợp lệ 7 ngày', 'Khách chờ gọi', 'Cần xử lý'];
    const rows = R.projects.map((x) => [x.name, x.owner.name, x.owner.kind, x.owner.plan || '', x.owner.state || '', x.today?.cost, x.d7?.cost, x.p7?.cost, x.d30?.cost, x.budget, x.d30?.clicks, x.d30?.conv, x.d30?.leads,
      x.d30?.cpl == null ? '' : Math.round(x.d30.cpl), x.d7?.invalidRate == null ? '' : Math.round(x.d7.invalidRate * 1000) / 10 + '%', x.waiting, x.signals.map((s) => s.text).join(' | ')]);
    return '﻿' + [head, ...rows].map((r) => r.map((v) => (typeof v === 'number' ? Math.round(v * 10) / 10 : q(v))).join(',')).join('\n');
  }

  async function handle(req, res, url, pages) {
    const p = url.pathname;
    if (p !== '/platform' && !p.startsWith('/api/platform')) return false;
    const send = (code, body, type = 'application/json; charset=utf-8', extra = {}) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', ...extra }); res.end(type.startsWith('application/json') ? JSON.stringify(body) : body); };
    if (!req.user) { if (p === '/platform') { res.writeHead(302, { location: '/login?next=/platform' }); res.end(); } else send(401, { error: 'Cần đăng nhập', code: 'LOGIN' }); return true; }
    if (req.method !== 'GET') return send(405, { error: 'Chỉ đọc' }), true;
    if (p === '/platform') return send(200, pages.platform(), 'text/html; charset=utf-8'), true;
    const s = url.searchParams;
    if (p === '/api/platform') return send(200, overview(Date.now(), { q: (s.get('q') || '').slice(0, 100), kind: ['saas', 'agency', 'root'].includes(s.get('kind')) ? s.get('kind') : '', only: ['issues', 'spend'].includes(s.get('only')) ? s.get('only') : '' })), true;
    if (p === '/api/platform.csv') return send(200, csv(), 'text/csv; charset=utf-8', { 'content-disposition': `attachment; filename="tong-quan-he-thong-${vnDate(Date.now())}.csv"` }), true;
    return send(404, { error: 'Không có' }), true;
  }

  return { overview, csv, handle, signals };
}
