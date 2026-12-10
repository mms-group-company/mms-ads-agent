// Giá trị chuyển đổi theo chất lượng: lead tốt / lead nghi ngờ / bấm gọi / Zalo mỗi loại 1 giá trị riêng
// → Google tối ưu tìm khách giống người mua thật, không chỉ người điền form. Lead rác / trùng không đẩy.
const DAY = 86400_000;

export const DEFAULT_VALUES = { mode: 'off', form_ok: 500000, form_suspect: 100000, call: 300000, zalo: 200000, directions: 150000, other: 50000, holdHours: 3 };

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
