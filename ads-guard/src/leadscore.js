// 🎯 Chấm điểm KHẢ NĂNG CHỐT của khách tiềm năng (0–100%) để sale gọi khách "nóng" trước.
// Học từ khách đã có kết quả (chốt / không mua) của chính doanh nghiệp: Naive Bayes trên các đặc điểm
// (nguồn, chiến dịch, từ khóa, form, trang, giờ gửi, thiết bị, độ dài nội dung, có email, chất lượng),
// làm trơn Laplace để giá trị ít gặp không nhảy 0 / 100%. Chưa đủ dữ liệu → quy tắc kinh nghiệm.
const DAY = 86400_000, VN = 7 * 3600_000;
export const MIN_WON = 5, MIN_LOST = 5, MIN_TOTAL = 30;

const LABEL = { source: 'Nguồn', campaign: 'Chiến dịch', keyword: 'Từ khóa', form: 'Form', page: 'Trang', hour: 'Giờ gửi', day: 'Ngày', device: 'Thiết bị', msg: 'Nội dung', email: 'Email', quality: 'Chất lượng' };
const HOUR = (h) => (h < 7 ? 'đêm (0–7h)' : h < 12 ? 'sáng' : h < 18 ? 'chiều' : 'tối');

export function features(l) {
  const d = new Date(Number(l.created_at || 0) + VN), h = d.getUTCHours(), wd = d.getUTCDay();
  const msg = String(l.message || '').trim().length;
  let page = null;
  if (l.page_url) { try { page = new URL(l.page_url).pathname.replace(/\/+$/, '') || '/'; } catch { page = null; } }
  const lc = (x) => (x ? String(x).trim().toLowerCase().slice(0, 120) : null);
  return {
    source: l.source || 'web', campaign: lc(l.ads_campaign || l.campaign_name || l.utm_campaign), keyword: lc(l.ads_keyword || l.keyword || l.utm_term),
    form: lc(l.form), page, hour: HOUR(h), day: wd === 0 || wd === 6 ? 'cuối tuần' : 'ngày thường', device: l.device || null,
    msg: msg === 0 ? 'không ghi' : msg < 30 ? 'ngắn' : 'chi tiết', email: l.email ? 'có' : 'không', quality: l.quality || 'ok',
  };
}

// Quy tắc khi chưa đủ dữ liệu học (điểm tương đối, không phải tỉ lệ thật)
export function ruleScore(l) {
  const f = features(l), why = [];
  if (l.quality === 'spam') return { score: 2, reasons: ['Lead rác / ảo'] };
  if (l.quality === 'dup') return { score: 5, reasons: ['Trùng SĐT với khách đã có'] };
  let s = 25;
  if (l.phone) { s += 15; why.push('Có SĐT'); }
  if (l.source === 'call') { s += 15; why.push('Khách gọi điện (nhu cầu gấp)'); } else if (l.source === 'zalo') { s += 8; why.push('Khách nhắn Zalo'); }
  if (f.msg === 'chi tiết') { s += 10; why.push('Ghi rõ nhu cầu'); }
  if (l.email) s += 4;
  if (l.gclid) { s += 5; why.push('Từ quảng cáo tìm kiếm'); }
  if (l.quality === 'suspect') { s -= 15; why.push('Bị nghi ngờ (xem chất lượng)'); }
  if (f.hour === 'đêm (0–7h)') s -= 5;
  return { score: Math.max(1, Math.min(90, s)), reasons: why.slice(0, 3) };
}

export function train(rows) {
  const won = rows.filter((r) => r.status === 'won'), lost = rows.filter((r) => r.status === 'lost');
  if (won.length < MIN_WON || lost.length < MIN_LOST || won.length + lost.length < MIN_TOTAL) return { kind: 'rule', won: won.length, lost: lost.length };
  const cnt = {}; // cnt[feat][value] = [won, lost]
  for (const r of rows) {
    if (r.status !== 'won' && r.status !== 'lost') continue;
    const i = r.status === 'won' ? 0 : 1;
    for (const [k, v] of Object.entries(features(r))) {
      if (v == null) continue;
      ((cnt[k] ||= {})[v] ||= [0, 0])[i]++;
    }
  }
  return { kind: 'nb', won: won.length, lost: lost.length, cnt, prior: Math.log((won.length + 1) / (lost.length + 1)) };
}

export function predict(m, l) {
  if (!m || m.kind !== 'nb') return { ...ruleScore(l), model: 'rule' };
  if (l.quality === 'spam') return { score: 2, reasons: ['Lead rác / ảo'], model: 'nb' };
  let lo = m.prior; const parts = [];
  for (const [k, v] of Object.entries(features(l))) {
    const t = m.cnt[k]; if (!t || v == null) continue;
    const c = t[v]; if (!c) continue; // giá trị chưa từng gặp (chiến dịch mới…) → không kéo điểm lên / xuống
    const K = Object.keys(t).length + 1;
    // log P(v|chốt) − log P(v|không mua), làm trơn Laplace
    const d = Math.log((c[0] + 1) / (m.won + K)) - Math.log((c[1] + 1) / (m.lost + K));
    lo += d;
    if (c[0] + c[1] >= 3) parts.push({ k, v, d, n: c[0] + c[1], rate: c[0] / (c[0] + c[1]) });
  }
  const p = 1 / (1 + Math.exp(-lo));
  const reasons = parts.filter((x) => Math.abs(x.d) >= 0.3).sort((a, b) => Math.abs(b.d) - Math.abs(a.d)).slice(0, 3)
    .map((x) => `${x.d > 0 ? '▲' : '▼'} ${LABEL[x.k]} "${x.v}": chốt ${Math.round(x.rate * 100)}% (${x.n} khách)`);
  return { score: Math.max(1, Math.min(99, Math.round(p * 100))), reasons, model: 'nb' };
}

export function makeLeadScore(db, { now = () => Date.now(), ttl = 6 * 3600_000 } = {}) {
  let model = null, at = 0;
  const ROW = `SELECT l.*, m.campaign_name ads_campaign, m.keyword ads_keyword, s.device FROM leads l
    LEFT JOIN gclid_map m ON m.gclid = l.gclid LEFT JOIN sessions s ON s.id = l.session_id`;
  const upd = db.prepare('UPDATE leads SET win_score = ?, win_reasons = ? WHERE id = ?');
  function getModel(force = false) {
    if (!force && model && now() - at < ttl) return model;
    model = train(db.prepare(`${ROW} WHERE l.status IN ('won','lost') AND l.created_at >= ?`).all(now() - 365 * DAY));
    at = now();
    return model;
  }
  function scoreOne(id) {
    const l = db.prepare(`${ROW} WHERE l.id = ?`).get(id); if (!l) return null;
    const r = predict(getModel(), l);
    upd.run(r.score, JSON.stringify(r.reasons), id);
    return r;
  }
  // Học lại + chấm lại khách đang mở (mới / đã liên hệ, 60 ngày) — chạy định kỳ & khi có khách chốt / không mua
  function refresh(force = false) {
    const stale = !model || now() - at >= ttl;
    const m = getModel(force);
    if (!stale && !force) return m;
    const rows = db.prepare(`${ROW} WHERE l.status IN ('new','contacted') AND l.created_at >= ?`).all(now() - 60 * DAY);
    db.exec('BEGIN');
    try { for (const l of rows) { const r = predict(m, l); upd.run(r.score, JSON.stringify(r.reasons), l.id); } db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
    return m;
  }
  function info() { const m = getModel(); return { model: m.kind, won: m.won, lost: m.lost, need: m.kind === 'rule' ? { won: MIN_WON, lost: MIN_LOST, total: MIN_TOTAL } : null }; }
  return { scoreOne, refresh, info, invalidate: () => { at = 0; } };
}
