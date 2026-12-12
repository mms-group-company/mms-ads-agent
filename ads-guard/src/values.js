// Giá trị chuyển đổi theo chất lượng: lead tốt / lead nghi ngờ / bấm gọi / Zalo mỗi loại 1 giá trị riêng
// → Google tối ưu tìm khách giống người mua thật, không chỉ người điền form. Lead rác / trùng không đẩy.
const DAY = 86400_000;

export const DEFAULT_VALUES = { mode: 'off', form_ok: 500000, form_suspect: 100000, call: 300000, zalo: 200000, directions: 150000, other: 50000, holdHours: 3,
  restate: true,        // F2.2 tự điều chỉnh giá trị đã gửi khi trạng thái lead đổi (Google: RESTATEMENT)
  wonBasis: 'revenue',  // giá trị đơn chốt: revenue = doanh thu · profit = lãi gộp (doanh thu × biên lãi ở trang Kinh doanh)
};

export function readValues(settings) {
  let s = {};
  try { s = JSON.parse(settings.get('convValues') || '{}'); } catch { /* mặc định */ }
  return { ...DEFAULT_VALUES, ...s };
}

export function validateValues(b, cur) {
  const out = { ...cur };
  if (b.mode !== undefined) out.mode = b.mode === 'quality' ? 'quality' : 'off';
  for (const k of ['form_ok', 'form_suspect', 'call', 'zalo', 'directions', 'other']) {
    if (b[k] === undefined) continue;
    const n = typeof b[k] === 'number' ? b[k] : Number(String(b[k]).replace(/[^\d]/g, '') || 0);
    if (!Number.isFinite(n) || n < 0 || n > 1e10) throw new Error('Giá trị không hợp lệ');
    out[k] = Math.round(n);
  }
  if (b.restate !== undefined) out.restate = !!b.restate;
  if (b.wonBasis !== undefined) out.wonBasis = b.wonBasis === 'profit' ? 'profit' : 'revenue';
  if (b.holdHours !== undefined) {
    const h = Number(b.holdHours);
    if (!Number.isInteger(h) || h < 3 || h > 72) throw new Error('Thời gian chờ phải từ 3 đến 72 giờ');
    out.holdHours = h;
  }
  return out;
}

// Trả về giá trị để đẩy, hoặc null kèm lý do nếu không nên đẩy
export function valueFor(db, conv, cfg) {
  if (cfg.mode !== 'quality') return { value: conv.value || 0 };
  if (conv.value > 0) return { value: conv.value }; // website tự gửi giá trị (đơn hàng) → giữ nguyên
  const l = db.prepare('SELECT quality, status FROM leads WHERE conv_id = ?').get(conv.id);
  let v;
  if (l) {
    if (l.status === 'junk' || l.quality === 'spam') return { value: null, reason: 'Lead rác — không đẩy' };
    if (l.quality === 'dup') return { value: null, reason: 'Lead trùng SĐT — không đẩy' };
    v = l.quality === 'ok' ? cfg.form_ok : cfg.form_suspect;
  } else {
    const n = String(conv.name || '');
    v = /call/.test(n) ? cfg.call : /zalo|messenger/.test(n) ? cfg.zalo : /direction/.test(n) ? cfg.directions : /form|lead|callback/.test(n) ? cfg.form_suspect : cfg.other;
  }
  return v > 0 ? { value: v } : { value: null, reason: 'Giá trị 0 — không đẩy' };
}

// Gợi ý giá trị từ doanh thu thật: doanh thu đơn chốt / số lead hợp lệ (90 ngày)
export function suggestValues(db, now = Date.now()) {
  const r = db.prepare(`SELECT SUM(CASE WHEN quality = 'ok' AND status != 'junk' THEN 1 ELSE 0 END) ok,
      SUM(CASE WHEN quality = 'suspect' AND status != 'junk' THEN 1 ELSE 0 END) sus,
      SUM(CASE WHEN quality = 'ok' AND status = 'won' THEN 1 ELSE 0 END) ok_won, SUM(CASE WHEN quality = 'suspect' AND status = 'won' THEN 1 ELSE 0 END) sus_won,
      COALESCE(SUM(CASE WHEN status = 'won' THEN value ELSE 0 END), 0) revenue, SUM(CASE WHEN status = 'won' THEN 1 ELSE 0 END) won
    FROM leads WHERE created_at >= ?`).get(now - 90 * DAY);
  if (!r.won || !r.revenue || (r.ok || 0) + (r.sus || 0) < 10) return { ready: false, note: 'Cần ít nhất 10 lead hợp lệ và có đơn chốt kèm doanh thu (90 ngày) để gợi ý.' };
  const avgOrder = r.revenue / r.won;
  const round = (v) => Math.max(1000, Math.round(v / 1000) * 1000);
  const okRate = r.ok ? r.ok_won / r.ok : 0, susRate = r.sus ? r.sus_won / r.sus : okRate * 0.3;
  return {
    ready: true, avgOrder: Math.round(avgOrder), okRate, susRate,
    form_ok: round(avgOrder * okRate), form_suspect: round(avgOrder * Math.min(susRate, okRate)),
    note: `Đơn trung bình ${Math.round(avgOrder).toLocaleString('vi-VN')} ₫; ${Math.round(okRate * 100)}% lead tốt chốt đơn → mỗi lead tốt đáng giá khoảng ${round(avgOrder * okRate).toLocaleString('vi-VN')} ₫.`,
  };
}

// ---------- F2.2 Giá trị theo chất lượng khách sau khi đã gửi ----------
// Biên lãi (%) ở trang Kinh doanh
export function marginOf(settings) {
  try { const m = Number(JSON.parse(settings.get('biz') || '{}').margin); return Number.isFinite(m) && m > 0 && m <= 100 ? m : 40; } catch { return 40; }
}
// Giá trị 1 đơn chốt theo cách tính đã chọn
export function wonValue(revenue, cfg, margin = 40) {
  const v = Number(revenue) || 0;
  return Math.round(cfg.wonBasis === 'profit' ? v * margin / 100 : v);
}
// Giá trị NÊN có bây giờ của 1 chuyển đổi đã gửi (theo trạng thái lead hiện tại). null = không điều chỉnh
// (lead rác / trùng: đã có rút lại chuyển đổi — protect.js).
export function wantValue(db, c, cfg, { wonAction = false, margin = 40 } = {}) {
  if (cfg.mode !== 'quality' || !(c.sent_value > 0)) return null;
  const l = db.prepare('SELECT quality, status, value FROM leads WHERE conv_id = ? ORDER BY id LIMIT 1').get(c.id);
  if (l && (l.status === 'junk' || l.quality === 'spam' || l.quality === 'dup')) return null;
  if (c.handled === 'junk') return null;
  // Đơn chốt: nếu chưa có hành động "Chốt đơn" riêng thì nâng giá trị chuyển đổi này lên giá trị đơn thật
  if (l?.status === 'won' && !wonAction && l.value > 0) return wonValue(l.value, cfg, margin);
  const base = valueFor(db, { ...c, value: c.value || 0 }, cfg);
  if (base.value == null) return null;
  // Không mua / sale báo không phải khách → hạ về mức lead nghi ngờ (không tăng)
  if (l?.status === 'lost' || c.handled === 'none') return Math.min(base.value, cfg.form_suspect || base.value);
  return base.value;
}

// Báo cáo giá trị đã gửi → giá trị hiện tại (sau điều chỉnh / rút lại) theo chiến dịch
export function valueReport(db, { since, until }) {
  const rows = db.prepare(`SELECT c.id, c.sent_value, c.adj_value, c.retract, c.gclid, c.utm_campaign, m.campaign_id, m.campaign_name
    FROM conversions c LEFT JOIN gclid_map m ON m.gclid = c.gclid
    WHERE c.uploaded_to_ads = 1 AND c.sent_value IS NOT NULL AND c.created_at >= ? AND c.created_at < ?`).all(since, until);
  const camp = new Map();
  let sent = 0, now = 0, up = 0, down = 0, retracted = 0;
  for (const r of rows) {
    const cur = r.retract === 2 ? 0 : (r.adj_value ?? r.sent_value);
    sent += r.sent_value; now += cur;
    if (r.retract === 2) retracted++; else if (r.adj_value != null && r.adj_value > r.sent_value) up++; else if (r.adj_value != null && r.adj_value < r.sent_value) down++;
    const k = r.campaign_id || r.utm_campaign || '';
    const v = camp.get(k) || { id: r.campaign_id || '', name: r.campaign_name || r.utm_campaign || '(chưa rõ chiến dịch)', conv: 0, sent: 0, now: 0 };
    v.conv++; v.sent += r.sent_value; v.now += cur; camp.set(k, v);
  }
  const d = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
  const cost = new Map(db.prepare('SELECT campaign_id, SUM(cost) c FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY campaign_id').all(d(since), d(until - 1)).map((x) => [String(x.campaign_id), x.c]));
  const campaigns = [...camp.values()].map((v) => {
    const c = v.id ? cost.get(String(v.id)) || 0 : 0;
    return { ...v, sent: Math.round(v.sent), now: Math.round(v.now), cost: Math.round(c), roasSent: c ? v.sent / c : null, roasNow: c ? v.now / c : null };
  }).sort((a, b) => b.now - a.now);
  const pending = db.prepare("SELECT COUNT(*) n FROM conversions WHERE adj_error IS NOT NULL AND uploaded_to_ads = 1").get().n;
  return { conv: rows.length, sent: Math.round(sent), now: Math.round(now), up, down, retracted, errors: pending, campaigns };
}
