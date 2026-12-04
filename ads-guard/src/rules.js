// Quy tắc tự động trên Google Ads: CPA cao → tạm dừng, tiêu vượt ngân sách ngày → tạm dừng đến hết ngày rồi tự bật lại,
// khung giờ / thiết bị nhiều click ảo → giảm giá thầu. Mặc định chỉ ĐỀ XUẤT, Sếp duyệt mới làm (giống chặn IP).
import { config, enabled } from './config.js';
import * as g from './google.js';

const DAY = 86400_000;
const vnDate = (ms = Date.now()) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const money = (v) => `${Math.round(v || 0).toLocaleString('vi-VN')} ₫`;
const pct = (x) => `${Math.round(x * 100)}%`;
// Đầu ngày hôm sau (giờ VN) + 5 phút
const nextVnMidnight = (now) => Date.parse(vnDate(now + DAY) + 'T00:05:00+07:00');
const weekKey = (now) => { const d = new Date(now + 7 * 3600_000); const day = (d.getUTCDay() + 6) % 7; return vnDate(now - day * DAY); };

export const MODES = { off: 'Tắt', suggest: 'Đề xuất, chờ duyệt', auto: 'Tự động làm' };
export const KIND_LABEL = { pause: 'Tạm dừng chiến dịch', enable: 'Bật lại chiến dịch', device_bid: 'Giảm giá thầu theo thiết bị', schedule_bid: 'Giảm giá thầu theo khung giờ' };
export const DEVICE_LABEL = { MOBILE: 'Điện thoại', DESKTOP: 'Máy tính', TABLET: 'Máy tính bảng' };
const DEVICE_OF = { mobile: 'MOBILE', desktop: 'DESKTOP', tablet: 'TABLET' };

export const DEFAULT_RULES = {
  cpa: { mode: 'suggest', days: 7, maxCpa: 0, factor: 2 },          // maxCpa = 0: tự lấy factor × CPA trung bình tài khoản
  overspend: { mode: 'suggest', pct: 150, accountCap: 0 },          // % ngân sách ngày; accountCap: trần chi tiêu cả tài khoản/ngày (0 = tắt)
  fraud: { mode: 'suggest', days: 14, rate: 40, minClicks: 20, cut: 30 },
};

export function readRules(settings) {
  let saved = {};
  try { saved = JSON.parse(settings.get('rules') || '{}'); } catch { /* hỏng thì dùng mặc định */ }
  const out = {};
  for (const [k, def] of Object.entries(DEFAULT_RULES)) out[k] = { ...def, ...(saved[k] || {}) };
  return out;
}

export function validateRules(body) {
  const r = {};
  const num = (v, lo, hi, name) => { const n = Number(v); if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(`${name} phải từ ${lo} đến ${hi}`); return n; };
  const mode = (m) => { if (!MODES[m]) throw new Error('Chế độ không hợp lệ'); return m; };
  if (body.cpa) r.cpa = { mode: mode(body.cpa.mode), days: num(body.cpa.days, 3, 30, 'Số ngày'), maxCpa: num(body.cpa.maxCpa || 0, 0, 1e10, 'CPA tối đa'), factor: num(body.cpa.factor, 1.2, 10, 'Hệ số') };
  if (body.overspend) r.overspend = { mode: mode(body.overspend.mode), pct: num(body.overspend.pct, 105, 300, '% ngân sách'), accountCap: num(body.overspend.accountCap || 0, 0, 1e11, 'Trần chi tiêu') };
  if (body.fraud) r.fraud = { mode: mode(body.fraud.mode), days: num(body.fraud.days, 7, 60, 'Số ngày'), rate: num(body.fraud.rate, 15, 90, 'Tỷ lệ click ảo'),
    minClicks: num(body.fraud.minClicks, 5, 1000, 'Số click tối thiểu'), cut: num(body.fraud.cut, 10, 90, 'Mức giảm') };
  return r;
}

// Gộp các giờ liên tiếp thành khoảng [bắt đầu, kết thúc); giữ tối đa 2 khoảng tệ nhất (Google cho tối đa 6 lịch/ngày)
export function hourRanges(hours, score = () => 0) {
  const sorted = [...new Set(hours)].sort((a, b) => a - b);
  const ranges = [];
  for (const h of sorted) {
    const last = ranges[ranges.length - 1];
    if (last && last[1] === h) last[1] = h + 1; else ranges.push([h, h + 1]);
  }
  return ranges.map((r) => ({ r, s: Array.from({ length: r[1] - r[0] }, (_, i) => score(r[0] + i)).reduce((a, b) => a + b, 0) }))
    .sort((a, b) => b.s - a.s).slice(0, 2).map((x) => x.r).sort((a, b) => a[0] - b[0]);
}
const fmtRanges = (ranges) => ranges.map(([s, e]) => `${s}h–${e}h`).join(', ');

export function makeRules({ db, settings, adsScript }) {
  const getCfg = () => readRules(settings);
  const insert = db.prepare(`INSERT OR IGNORE INTO rule_actions (rule, kind, campaign_id, campaign_name, params, reason, dedupe, status, auto, created_at, decided_at, resume_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);

  function propose(mode, a, now) {
    const auto = mode === 'auto';
    const r = insert.run(a.rule, a.kind, a.campaign_id || '', a.campaign_name || '', JSON.stringify(a.params || {}), a.reason, a.dedupe,
      auto ? 'approved' : 'pending', auto ? 1 : 0, now, auto ? now : null, a.resume_at || null);
    return r.changes ? Number(r.lastInsertRowid) : null;
  }
  const openFor = (campaignId, kind) => db.prepare("SELECT 1 FROM rule_actions WHERE campaign_id = ? AND kind = ? AND status IN ('pending','approved')").get(campaignId, kind);

  // Chiến dịch đang chạy (theo ngày có số liệu gần nhất)
  function activeCampaigns() {
    const latest = db.prepare('SELECT MAX(date) d FROM ads_daily').get().d;
    if (!latest) return { latest: null, list: [] };
    return { latest, list: db.prepare("SELECT campaign_id, campaign_name, channel, budget, cost FROM ads_daily WHERE date = ? AND status = 'ENABLED'").all(latest) };
  }

  // ---------- 1. CPA cao ----------
  function checkCpa(rc, now) {
    if (rc.mode === 'off') return [];
    const to = vnDate(now - DAY), from = vnDate(now - rc.days * DAY);
    const rows = db.prepare(`SELECT campaign_id, MAX(campaign_name) name, SUM(cost) cost, SUM(conversions) conv FROM ads_daily
      WHERE date BETWEEN ? AND ? GROUP BY campaign_id`).all(from, to);
    const tc = rows.reduce((a, r) => a + r.cost, 0), tv = rows.reduce((a, r) => a + r.conv, 0);
    const avg = tv ? tc / tv : null;
    const limit = rc.maxCpa > 0 ? rc.maxCpa : avg ? avg * rc.factor : null;
    if (!limit) return [];
    const active = new Set(activeCampaigns().list.map((c) => c.campaign_id));
    const leadsBy = db.prepare(`SELECT m.campaign_id, COUNT(*) n FROM leads l JOIN gclid_map m ON m.gclid = l.gclid
      WHERE l.created_at >= ? AND l.quality IN ('ok','suspect') AND l.status != 'junk' GROUP BY m.campaign_id`).all(now - rc.days * DAY);
    const leadMap = new Map(leadsBy.map((r) => [r.campaign_id, r.n]));
    const basis = rc.maxCpa > 0 ? `ngưỡng ${money(limit)}` : `ngưỡng ${money(limit)} = ${rc.factor}× CPA trung bình tài khoản (${money(avg)})`;
    const ids = [];
    for (const r of rows) {
      if (!active.has(r.campaign_id) || openFor(r.campaign_id, 'pause')) continue;
      let reason = null;
      if (r.conv > 0 && r.cost / r.conv > limit && r.cost >= limit) reason = `CPA ${rc.days} ngày ${money(r.cost / r.conv)} (${money(r.cost)} / ${Math.round(r.conv * 10) / 10} chuyển đổi) vượt ${basis}`;
      else if (r.conv === 0 && r.cost >= limit * 1.5) {
        if (leadMap.get(r.campaign_id)) continue; // có lead thật mà Ads báo 0 chuyển đổi → nghi lỗi tracking, không dừng
        reason = `Tiêu ${money(r.cost)} trong ${rc.days} ngày nhưng 0 chuyển đổi (≥ 1,5× ${basis})`;
      }
      if (!reason) continue;
      const id = propose(rc.mode, { rule: 'cpa', kind: 'pause', campaign_id: r.campaign_id, campaign_name: r.name, reason, dedupe: `cpa|${r.campaign_id}|${weekKey(now)}` }, now);
      if (id) ids.push(id);
    }
    return ids;
  }

  // ---------- 2. Tiêu vượt ngân sách ngày ----------
  function checkOverspend(rc, now) {
    if (rc.mode === 'off') return [];
    const today = vnDate(now);
    const rows = db.prepare("SELECT campaign_id, campaign_name, budget, cost FROM ads_daily WHERE date = ? AND status = 'ENABLED'").all(today);
    const ids = [];
    const pause = (r, rule, reason) => {
      if (openFor(r.campaign_id, 'pause')) return;
      const id = propose(rc.mode, { rule, kind: 'pause', campaign_id: r.campaign_id, campaign_name: r.campaign_name, params: { untilTomorrow: true },
        reason: reason + '. Tạm dừng đến hết hôm nay, 0h05 sáng mai tự bật lại.', dedupe: `${rule}|${r.campaign_id}|${today}`, resume_at: nextVnMidnight(now) }, now);
      if (id) ids.push(id);
    };
    for (const r of rows) {
      if (r.budget > 0 && r.cost > r.budget * rc.pct / 100) pause(r, 'overspend', `Hôm nay đã tiêu ${money(r.cost)} = ${pct(r.cost / r.budget)} ngân sách ngày (${money(r.budget)})`);
    }
    const total = rows.reduce((a, r) => a + r.cost, 0);
    if (rc.accountCap > 0 && total > rc.accountCap) {
      for (const r of rows.filter((x) => x.cost > 0)) pause(r, 'account_cap', `Cả tài khoản hôm nay đã tiêu ${money(total)}, vượt trần ${money(rc.accountCap)}/ngày`);
    }
    return ids;
  }

  // ---------- 3. Khung giờ / thiết bị nhiều click ảo ----------
  function fraudStats(days, now) {
    const since = now - days * DAY;
    const bad = `(s.fraud_score >= ${Number(config.fraudThreshold)} OR f.ip IS NOT NULL)`;
    const base = `FROM sessions s LEFT JOIN ip_flags f ON f.ip = s.ip AND f.status != 'rejected'
      WHERE s.started_at >= ? AND (s.gclid IS NOT NULL OR s.gbraid IS NOT NULL OR s.wbraid IS NOT NULL)`;
    const all = db.prepare(`SELECT COUNT(*) n, SUM(CASE WHEN ${bad} THEN 1 ELSE 0 END) bad ${base}`).get(since);
    const hours = db.prepare(`SELECT CAST(strftime('%H', s.started_at/1000, 'unixepoch', '+7 hours') AS INTEGER) h, COUNT(*) n,
      SUM(CASE WHEN ${bad} THEN 1 ELSE 0 END) bad ${base} GROUP BY h`).all(since);
    const devices = db.prepare(`SELECT s.device, COUNT(*) n, SUM(CASE WHEN ${bad} THEN 1 ELSE 0 END) bad ${base} GROUP BY s.device`).all(since);
    return { n: all.n || 0, bad: all.bad || 0, rate: all.n ? (all.bad || 0) / all.n : 0, hours, devices };
  }

  function checkFraud(rc, now) {
    if (rc.mode === 'off') return [];
    const st = fraudStats(rc.days, now);
    if (st.n < rc.minClicks) return [];
    const hot = (x) => x.n >= rc.minClicks && x.bad / x.n >= rc.rate / 100 && x.bad / x.n >= st.rate * 1.5;
    const modifier = Math.round((1 - rc.cut / 100) * 100) / 100;
    const ids = [];
    const hotHours = st.hours.filter(hot);
    if (hotHours.length && hotHours.length < 20) {
      const rate = new Map(hotHours.map((x) => [x.h, x.bad]));
      const ranges = hourRanges(hotHours.map((x) => x.h), (h) => rate.get(h) || 0);
      const inR = hotHours.filter((x) => ranges.some(([s, e]) => x.h >= s && x.h < e));
      const n = inR.reduce((a, x) => a + x.n, 0), b = inR.reduce((a, x) => a + x.bad, 0);
      if (!db.prepare("SELECT 1 FROM rule_actions WHERE kind = 'schedule_bid' AND status IN ('pending','approved','done')").get()) {
        const id = propose(rc.mode, { rule: 'fraud', kind: 'schedule_bid', campaign_name: 'Tất cả chiến dịch Search', params: { ranges, modifier },
          reason: `Khung giờ ${fmtRanges(ranges)}: ${pct(b / n)} click quảng cáo nghi ảo (${b}/${n} click, ${rc.days} ngày), trung bình chỉ ${pct(st.rate)}. Giảm giá thầu ${rc.cut}% ở các giờ này.`,
          dedupe: `sched|${JSON.stringify(ranges)}|${weekKey(now)}` }, now);
        if (id) ids.push(id);
      }
    }
    for (const d of st.devices) {
      const dev = DEVICE_OF[d.device];
      if (!dev || !hot(d)) continue;
      if (db.prepare("SELECT 1 FROM rule_actions WHERE kind = 'device_bid' AND params LIKE ? AND status IN ('pending','approved','done')").get(`%"${dev}"%`)) continue;
      const id = propose(rc.mode, { rule: 'fraud', kind: 'device_bid', campaign_name: 'Tất cả chiến dịch Search/Display', params: { device: dev, modifier },
        reason: `${DEVICE_LABEL[dev]}: ${pct(d.bad / d.n)} click quảng cáo nghi ảo (${d.bad}/${d.n} click, ${rc.days} ngày), trung bình chỉ ${pct(st.rate)}. Giảm giá thầu ${rc.cut}% trên ${DEVICE_LABEL[dev].toLowerCase()}.`,
        dedupe: `dev|${dev}|${weekKey(now)}` }, now);
      if (id) ids.push(id);
    }
    return ids;
  }

  // ---------- Thực hiện ----------
  const viaApi = () => enabled.ads;
  const scriptReady = () => adsScript.status().connected && adsScript.status().version >= 4;

  async function execute(a) {
    const p = JSON.parse(a.params || '{}');
    if (a.kind === 'pause') return g.setCampaignStatus(a.campaign_id, 'PAUSED');
    if (a.kind === 'enable') return g.setCampaignStatus(a.campaign_id, 'ENABLED');
    if (a.kind === 'device_bid') return g.setDeviceBidModifier(p.device, p.modifier);
    if (a.kind === 'schedule_bid') return g.setAdScheduleBids(p.ranges, p.modifier);
    return { ok: false, message: 'Không rõ hành động' };
  }

  const finish = db.prepare('UPDATE rule_actions SET status = ?, result = ?, done_at = ? WHERE id = ?');
  function markResult(id, ok, message, now = Date.now()) {
    finish.run(ok ? 'done' : 'failed', String(message || '').slice(0, 500), now, id);
  }

  async function runApproved() {
    if (!viaApi()) return;
    const rows = db.prepare("SELECT * FROM rule_actions WHERE status = 'approved' ORDER BY id LIMIT 20").all();
    for (const a of rows) {
      try { const r = await execute(a); markResult(a.id, r.ok, r.message); } catch (e) { markResult(a.id, false, e.message); }
    }
  }

  function waitingNote() {
    if (viaApi()) return '';
    if (scriptReady()) return 'Google Ads Script sẽ thực hiện trong lần chạy tới (tối đa 1 giờ).';
    if (adsScript.status().connected) return 'Cần dán lại Google Ads Script bản mới (phiên bản 4) để tự thực hiện.';
    return 'Chưa kết nối Google Ads để tự thực hiện.';
  }

  async function decide(id, action, now = Date.now()) {
    const a = db.prepare('SELECT * FROM rule_actions WHERE id = ?').get(id);
    if (!a) return { ok: false, message: 'Không tìm thấy đề xuất' };
    if (a.status !== 'pending') return { ok: true, status: a.status, message: 'Đề xuất này đã được xử lý trước đó' };
    if (action === 'reject') {
      db.prepare("UPDATE rule_actions SET status = 'rejected', decided_at = ? WHERE id = ?").run(now, id);
      return { ok: true, status: 'rejected', message: 'Đã bỏ qua đề xuất' };
    }
    if (a.resume_at && a.resume_at <= now) {
      db.prepare("UPDATE rule_actions SET status = 'expired', decided_at = ? WHERE id = ?").run(now, id);
      return { ok: false, status: 'expired', message: 'Đề xuất đã hết hạn (sang ngày mới)' };
    }
    db.prepare("UPDATE rule_actions SET status = 'approved', decided_at = ? WHERE id = ?").run(now, id);
    if (viaApi()) {
      await runApproved();
      const r = db.prepare('SELECT status, result FROM rule_actions WHERE id = ?').get(id);
      return { ok: r.status === 'done', status: r.status, message: r.result || '' };
    }
    return { ok: true, status: 'approved', message: `Đã duyệt. ${waitingNote()}` };
  }

  // Hết ngày: đề xuất "tạm dừng đến hết ngày" chưa duyệt thì hết hạn; chiến dịch đã tạm dừng thì tự bật lại
  function housekeeping(now) {
    db.prepare("UPDATE rule_actions SET status = 'expired' WHERE status IN ('pending','approved') AND kind = 'pause' AND resume_at IS NOT NULL AND resume_at <= ?").run(now);
    db.prepare("UPDATE rule_actions SET status = 'expired' WHERE status = 'pending' AND created_at < ?").run(now - 7 * DAY);
    const due = db.prepare("SELECT * FROM rule_actions WHERE kind = 'pause' AND status = 'done' AND resume_at IS NOT NULL AND resume_at <= ?").all(now);
    for (const a of due) {
      db.prepare('UPDATE rule_actions SET resume_at = NULL WHERE id = ?').run(a.id);
      insert.run('resume', 'enable', a.campaign_id, a.campaign_name, '{}', `Bật lại sau khi tạm dừng vì tiêu vượt ngân sách hôm ${vnDate(a.created_at).split('-').reverse().join('/')}`,
        `resume|${a.id}`, 'approved', 1, now, now, null);
    }
  }

  async function tick(now = Date.now()) {
    housekeeping(now);
    const rc = getCfg();
    const ids = [...checkCpa(rc.cpa, now), ...checkOverspend(rc.overspend, now), ...checkFraud(rc.fraud, now)];
    await runApproved();
    return ids;
  }

  // ---------- Cho Google Ads Script ----------
  function scriptQueue() {
    return db.prepare("SELECT id, kind, campaign_id, params FROM rule_actions WHERE status = 'approved' ORDER BY id LIMIT 50").all()
      .map((a) => ({ ...a, params: JSON.parse(a.params || '{}') }));
  }

  function list() {
    const parse = (a) => ({ ...a, params: JSON.parse(a.params || '{}') });
    return {
      config: getCfg(), modes: MODES, note: waitingNote(), viaApi: viaApi(), scriptReady: scriptReady(),
      pending: db.prepare("SELECT * FROM rule_actions WHERE status IN ('pending','approved') ORDER BY id DESC").all().map(parse),
      history: db.prepare("SELECT * FROM rule_actions WHERE status NOT IN ('pending','approved') ORDER BY COALESCE(done_at, decided_at, created_at) DESC LIMIT 50").all().map(parse),
      fraud: (() => { const s = fraudStats(getCfg().fraud.days, Date.now()); return { n: s.n, bad: s.bad, rate: s.rate }; })(),
    };
  }

  function saveConfig(body) {
    const cur = getCfg();
    settings.set({ rules: JSON.stringify({ ...cur, ...validateRules(body) }) });
    return getCfg();
  }

  return { tick, decide, list, saveConfig, scriptQueue, markResult, runApproved, config: getCfg };
}
