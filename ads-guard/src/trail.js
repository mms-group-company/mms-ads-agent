// F1.3 Xem lại phiên đáng ngờ: dòng thời gian từng lượt click quảng cáo (vào trang nào, cuộn, chạm, gõ, bấm, rời đi)
// kèm lý do bị chấm điểm. Không quay màn hình, không ghi nội dung khách gõ — chỉ đếm số lần và nhãn nút đã bấm.
import { config } from './config.js';
import { paidClick, PAID_SQL } from './fraud.js';

export const DEVICE_VI = { mobile: 'Điện thoại', desktop: 'Máy tính', tablet: 'Máy tính bảng' };
const MAX_ROWS = 150; // mỗi phiên tối đa bấy nhiêu dòng (bot spam sự kiện không làm phình CSDL)
const str = (v, n) => (v == null ? '' : String(v).slice(0, n));
const n0 = (v) => { const x = Number(v); return Number.isFinite(x) && x >= 0 ? Math.min(Math.round(x), 1e9) : 0; };
// Bỏ mã click / tham số theo dõi khỏi link (không cần cho người xem, gclid đã có ở đầu phiên)
const TRACK = /^(gclid|gbraid|wbraid|gad_[a-z_]+|utm_[a-z_]+|fbclid|ttclid|msclkid|_ag[a-z_]*)$/i;
export function cleanUrl(u) {
  try {
    const x = new URL(String(u || ''));
    for (const k of [...x.searchParams.keys()]) if (TRACK.test(k)) x.searchParams.delete(k);
    const q = x.searchParams.toString();
    return (x.pathname + (q ? `?${q}` : '')).slice(0, 200);
  } catch { return str(u, 200); }
}

export function makeTrail(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS session_trail (sid TEXT, at INTEGER, kind TEXT, pid TEXT, data TEXT);
    CREATE INDEX IF NOT EXISTS idx_trail_sid ON session_trail(sid, at)`);
  const ins = db.prepare('INSERT INTO session_trail (sid, at, kind, pid, data) VALUES (?,?,?,?,?)');
  const count = db.prepare('SELECT COUNT(*) n FROM session_trail WHERE sid = ?');
  const lastAct = db.prepare("SELECT data FROM session_trail WHERE sid = ? AND pid = ? AND kind IN ('act','page') ORDER BY rowid DESC LIMIT 1");

  // Gọi từ collector cho mỗi sự kiện của phiên click quảng cáo
  function record(ev, s, now = Date.now()) {
    if (!s || !paidClick(s)) return;
    let left = MAX_ROWS - count.get(s.id).n;
    if (left <= 0) return;
    const pid = str(ev.pid, 64);
    const put = (kind, data) => { if (left-- > 0) ins.run(s.id, now, kind, pid, JSON.stringify(data)); };
    const act = { d: n0(ev.duration_ms), sc: Math.min(100, n0(ev.max_scroll)), mm: n0(ev.mouse_moves), kp: n0(ev.key_presses), cl: n0(ev.clicks), to: n0(ev.touches) };
    if (ev.type === 'pv') put('page', { u: cleanUrl(ev.url), ...act, ...(ev.load_ms ? { load: n0(ev.load_ms) } : {}) });
    for (const c of Array.isArray(ev.clk) ? ev.clk.slice(0, 5) : []) put('tap', { l: str(c?.l, 60), i: c?.i ? 1 : 0, r: c?.r ? 1 : 0 });
    for (const e of Array.isArray(ev.fev) ? ev.fev.slice(0, 5) : []) {
      if (['form_start', 'form_submit', 'form_abandon', 'widget'].includes(e?.n)) put('form', { n: e.n, f: str(e.f, 80), fld: str(e.fld, 40) });
    }
    if (ev.type === 'conv') put('conv', { n: str(ev.name, 64), v: n0(ev.value) });
    if (ev.type === 'cchk') put('call', {});
    if (pid && ev.type !== 'pv' && ev.type !== 'conv') {
      // Nhịp 15 giây: chỉ ghi khi có gì khác (đứng yên thì dòng thời gian tự thấy khoảng trống)
      const prev = lastAct.get(s.id, pid)?.data;
      const p = prev ? JSON.parse(prev) : null;
      const moved = !p || ['sc', 'mm', 'kp', 'cl', 'to'].some((k) => act[k] !== p[k]);
      if (ev.type === 'end') put('end', act);
      else if (moved) put('act', act);
    }
  }

  const secs = (ms) => { const s = Math.round(ms / 1000); return s < 60 ? `${s} giây` : `${Math.floor(s / 60)} phút ${s % 60 ? `${s % 60} giây` : ''}`.trim(); };
  const FORM = { form_start: 'Bắt đầu điền form', form_submit: 'Gửi form', form_abandon: 'Bỏ dở form', widget: 'Bấm nút liên hệ' };

  // Dòng thời gian 1 phiên. steps: [{ at, t (giây từ lúc vào), icon, text }]
  function timeline(sid) {
    const s = db.prepare('SELECT * FROM sessions WHERE id = ?').get(String(sid || ''));
    if (!s) return null;
    const m = s.gclid ? db.prepare('SELECT campaign_name, ad_group_name, keyword, match_type FROM gclid_map WHERE gclid = ?').get(s.gclid) : null;
    const flag = db.prepare('SELECT status, score FROM ip_flags WHERE ip = ?').get(s.ip);
    let reasons = []; try { reasons = JSON.parse(s.fraud_reasons || '[]'); } catch { /* bỏ qua */ }
    const rows = db.prepare('SELECT at, kind, pid, data FROM session_trail WHERE sid = ? ORDER BY at, rowid').all(s.id);
    const steps = [], add = (at, icon, text) => steps.push({ at, t: Math.max(0, Math.round((at - s.started_at) / 1000)), icon, text });
    add(s.started_at, '🔗', `Bấm quảng cáo${m?.keyword ? ` (từ khóa "${m.keyword}")` : s.utm_term ? ` (từ khóa "${s.utm_term}")` : ''} → vào ${cleanUrl(s.landing_url) || 'trang đích'}`);
    if (rows.length) {
      const last = new Map(); let prevAt = s.started_at, pageNo = 0;
      for (const r of rows) {
        const d = JSON.parse(r.data || '{}');
        if (r.at - prevAt >= 45_000) add(prevAt + 1000, '⏸', `Không có thao tác nào trong ${secs(r.at - prevAt)}`);
        prevAt = r.at;
        if (r.kind === 'page') {
          if (pageNo++ > 0) add(r.at, '📄', `Sang trang ${d.u}`);
          if (d.load) add(r.at, '⏱', `Trang tải xong sau ${(d.load / 1000).toFixed(1)} giây`);
          last.set(r.pid, d);
        } else if (r.kind === 'act' || r.kind === 'end') {
          const p = last.get(r.pid) || { sc: 0, mm: 0, kp: 0, cl: 0, to: 0 };
          const bits = [];
          if (d.sc > p.sc) bits.push(`cuộn tới ${d.sc}% trang`);
          if (d.to > p.to) bits.push(`chạm ${d.to - p.to} lần`);
          if (d.mm > p.mm) bits.push(`di chuột ${d.mm - p.mm} lần`);
          if (d.cl > p.cl) bits.push(`bấm ${d.cl - p.cl} lần`);
          if (d.kp > p.kp) bits.push(`gõ ${d.kp - p.kp} phím`);
          last.set(r.pid, d);
          if (bits.length) add(r.at, '👆', bits.join(', ').replace(/^./, (c) => c.toUpperCase()));
          if (r.kind === 'end') add(r.at, '🚪', `Rời trang sau ${secs(d.d)}`);
        } else if (r.kind === 'tap') add(r.at, d.r ? '😠' : '🖱', `${d.r ? 'Bấm liên tục (bực bội) vào' : 'Bấm vào'} ${d.l ? `"${d.l}"` : 'vùng trống'}${d.i ? '' : ' (không phải nút)'}`);
        else if (r.kind === 'form') add(r.at, '📝', `${FORM[d.n] || d.n}${d.f ? ` "${d.f}"` : ''}${d.n === 'form_abandon' && d.fld ? ` ở ô "${d.fld}"` : ''}`);
        else if (r.kind === 'conv') add(r.at, '✅', `Ghi nhận chuyển đổi "${d.n}"${d.v ? ` (${d.v.toLocaleString('vi-VN')} ₫)` : ''}`);
        else if (r.kind === 'call') add(r.at, '📞', 'Bấm gọi điện');
      }
      if (!rows.some((r) => r.kind === 'end') && s.finalized) add(s.last_seen_at, '🚪', `Không còn tín hiệu sau ${secs(s.last_seen_at - s.started_at)} (đóng trang / mất mạng)`);
    } else {
      // Phiên trước khi có nhật ký chi tiết: ghép từ số liệu tổng theo trang
      for (const p of db.prepare('SELECT * FROM pages WHERE sid = ? ORDER BY rowid').all(s.id)) {
        const bits = [p.max_scroll ? `cuộn tới ${p.max_scroll}%` : 'không cuộn', p.touches ? `chạm ${p.touches} lần` : '', p.mouse_moves ? `di chuột ${p.mouse_moves} lần` : '',
          p.clicks ? `bấm ${p.clicks} lần` : '', p.key_presses ? `gõ ${p.key_presses} phím` : ''].filter(Boolean);
        add(s.started_at, '📄', `${cleanUrl(p.url)}: ở lại ${secs(p.duration_ms || 0)}, ${bits.join(', ')}`);
      }
      for (const e of db.prepare('SELECT * FROM page_events WHERE sid = ? ORDER BY at').all(s.id)) add(e.at, '📝', `${FORM[e.name] || e.name}${e.form ? ` "${e.form}"` : ''}`);
      for (const c of db.prepare('SELECT name, value, created_at FROM conversions WHERE session_id = ?').all(s.id)) add(c.created_at, '✅', `Ghi nhận chuyển đổi "${c.name}"`);
      add(s.last_seen_at, '🚪', `Rời đi sau ${secs(s.duration_ms || s.last_seen_at - s.started_at)}`);
      steps.sort((a, b) => a.at - b.at);
    }
    const ua = String(s.user_agent || '');
    const browser = /Edg\//.test(ua) ? 'Edge' : /CocCoc|coc_coc/i.test(ua) ? 'Cốc Cốc' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /Firefox\//.test(ua) ? 'Firefox' : 'Khác';
    return {
      id: s.id, ip: s.ip, device: s.device || '', browser, screen: s.screen || '', timezone: s.timezone || '', language: s.language || '', webdriver: !!s.webdriver,
      started_at: s.started_at, duration: Math.round((s.duration_ms || Math.max(0, s.last_seen_at - s.started_at)) / 1000), gclid: s.gclid || s.gbraid || s.wbraid || '',
      campaign: m?.campaign_name || s.utm_campaign || '', keyword: m?.keyword || s.utm_term || '', score: s.fraud_score, fraud: s.fraud_score >= Number(config.fraudThreshold),
      reasons, ipStatus: flag?.status || '', detailed: rows.length > 0, steps,
    };
  }

  // Các lượt click quảng cáo gần nhất của 1 IP (mới nhất trước)
  function ofIp(ip, limit = 30) {
    return db.prepare(`SELECT id, started_at, device, fraud_score, duration_ms, pageviews, landing_url FROM sessions
      WHERE ip = ? AND ${PAID_SQL()}
      ORDER BY started_at DESC LIMIT ?`).all(String(ip || ''), Math.min(100, Math.max(1, limit)))
      .map((r) => ({ id: r.id, at: r.started_at, device: r.device || '', score: r.fraud_score, fraud: r.fraud_score >= Number(config.fraudThreshold),
        duration: Math.round((r.duration_ms || 0) / 1000), pages: r.pageviews || 0, page: cleanUrl(r.landing_url) }));
  }

  // Bản chữ để dán vào hồ sơ gửi Google (đòi hoàn tiền click không hợp lệ)
  function text(sid) {
    const t = timeline(sid);
    if (!t) return '';
    const vn = (ms) => new Date(ms + 7 * 3600_000).toISOString().replace('T', ' ').slice(0, 19);
    const head = [`Lượt click lúc ${vn(t.started_at)} (giờ VN) — IP ${t.ip}`, t.gclid ? `GCLID: ${t.gclid}` : '', t.campaign ? `Chiến dịch: ${t.campaign}${t.keyword ? ` · Từ khóa: ${t.keyword}` : ''}` : '',
      `Thiết bị: ${DEVICE_VI[t.device] || t.device || 'không rõ'} · ${t.browser}${t.screen ? ` · màn hình ${t.screen}` : ''}${t.timezone ? ` · múi giờ ${t.timezone}` : ''}${t.webdriver ? ' · TRÌNH DUYỆT TỰ ĐỘNG' : ''}`,
      `Điểm nghi ngờ: ${t.score}${t.reasons.length ? ` (${t.reasons.join('; ')})` : ''}`].filter(Boolean);
    return [...head, '', ...t.steps.map((x) => `+${String(x.t).padStart(4)}s  ${x.text}`)].join('\n');
  }

  return { record, timeline, ofIp, text };
}
