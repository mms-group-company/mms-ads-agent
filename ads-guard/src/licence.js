// G6.1 Gói Agency tính theo số khách đang hoạt động: agency dùng Ads Guard (bản cài riêng hoặc thuê) trả phí theo số dự án thật sự chạy trong tháng.
// "Đang hoạt động" trong tháng = dự án chưa lưu trữ và có chi phí quảng cáo > 0, hoặc mã theo dõi thu được ≥ 50 lượt truy cập.
// Giá bậc thang luỹ tiến (giống thuế bậc thang): 10 khách đầu giá A, khách 11–30 giá B, từ khách 31 giá C; có mức tối thiểu / tháng.
// Mặc định theo kế hoạch: 250.000 → 200.000 → 150.000 ₫/khách/tháng, tối thiểu 1.000.000 ₫ (đổi được ở Phí dịch vụ → Gói Agency).
const VN = 7 * 3600_000;
const monthOk = (m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(m || ''));
export const DEFAULT_LICENCE = { tiers: [{ upTo: 10, price: 250_000 }, { upTo: 30, price: 200_000 }, { upTo: 0, price: 150_000 }], minFee: 1_000_000, minSessions: 50 };

// n khách → tổng tiền + chi tiết từng bậc
export function quote(n, c = DEFAULT_LICENCE) {
  n = Math.max(0, Math.floor(Number(n) || 0));
  const lines = [];
  let from = 0, total = 0;
  for (const t of c.tiers) {
    const cap = t.upTo > 0 ? t.upTo : Infinity;
    const k = Math.max(0, Math.min(n, cap) - from);
    if (k) { lines.push({ from: from + 1, to: from + k, count: k, price: t.price, amount: k * t.price }); total += k * t.price; }
    from = cap; if (from >= n) break;
  }
  const due = n ? Math.max(total, c.minFee || 0) : 0;
  return { clients: n, lines, subtotal: total, minFee: c.minFee || 0, total: due, perClient: n ? Math.round(due / n) : 0 };
}

export function makeLicence({ rootSettings, clients }) {
  function config() {
    let c = {}; try { c = JSON.parse(rootSettings.get('licence.config') || '{}'); } catch { /* mặc định */ }
    return { tiers: Array.isArray(c.tiers) && c.tiers.length ? c.tiers : DEFAULT_LICENCE.tiers, minFee: c.minFee ?? DEFAULT_LICENCE.minFee, minSessions: c.minSessions ?? DEFAULT_LICENCE.minSessions };
  }
  function saveConfig(b = {}) {
    const c = config();
    if (b.tiers !== undefined) {
      if (!Array.isArray(b.tiers) || !b.tiers.length || b.tiers.length > 5) throw new Error('Cần 1–5 bậc giá');
      let last = 0;
      c.tiers = b.tiers.map((t, i) => {
        const upTo = Math.floor(Number(t.upTo) || 0), price = Math.round(Number(t.price));
        if (!Number.isFinite(price) || price < 0 || price > 1e8) throw new Error(`Bậc ${i + 1}: giá không hợp lệ`);
        const lastTier = i === b.tiers.length - 1;
        if (!lastTier && upTo <= last) throw new Error(`Bậc ${i + 1}: "đến khách thứ" phải lớn hơn bậc trước`);
        last = upTo;
        return { upTo: lastTier ? 0 : upTo, price };
      });
    }
    if (b.minFee !== undefined) { const v = Math.round(Number(b.minFee)); if (!Number.isFinite(v) || v < 0) throw new Error('Mức tối thiểu không hợp lệ'); c.minFee = v; }
    if (b.minSessions !== undefined) { const v = Math.floor(Number(b.minSessions)); if (!Number.isFinite(v) || v < 1 || v > 100000) throw new Error('Số lượt tối thiểu 1–100.000'); c.minSessions = v; }
    rootSettings.set({ 'licence.config': JSON.stringify(c) });
    return config();
  }

  const range = (mk) => {
    const [y, m] = mk.split('-').map(Number);
    const from = `${mk}-01`, to = new Date(Date.UTC(y, m, 1) - 86400_000).toISOString().slice(0, 10);
    return { from, to, start: Date.parse(from + 'T00:00:00Z') - VN, end: Date.parse(to + 'T00:00:00Z') - VN + 86400_000 };
  };
  function activity(entry, r, c) {
    const db = entry.ws.db, q = (sql, ...a) => { try { return db.prepare(sql).get(...a); } catch { return null; } };
    const cost = q('SELECT COALESCE(SUM(cost), 0) v FROM ads_daily WHERE date BETWEEN ? AND ?', r.from, r.to)?.v || 0;
    const sessions = q('SELECT COUNT(*) v FROM sessions WHERE started_at >= ? AND started_at < ?', r.start, r.end)?.v || 0;
    const active = cost > 0 || sessions >= c.minSessions;
    return { cost: Math.round(cost), sessions, active, why: cost > 0 ? 'Có chi phí quảng cáo' : sessions >= c.minSessions ? `Mã theo dõi: ${sessions} lượt` : 'Không chạy trong tháng' };
  }
  function usage(mk) {
    if (!monthOk(mk)) throw new Error('Tháng không hợp lệ');
    const c = config(), r = range(mk);
    const items = clients.all().filter((e) => e.ws && !e.row.archived).map((e) => ({ id: e.row.id, name: e.row.name || 'Dự án gốc', ...activity(e, r, c) }));
    const n = items.filter((x) => x.active).length;
    return { month: mk, config: c, items, ...quote(n, c) };
  }
  return { config, saveConfig, usage, quote: (n) => quote(n, config()) };
}
