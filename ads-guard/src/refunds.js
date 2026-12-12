// F1.5 Theo dõi tiền Google hoàn lại vì click không hợp lệ: tự đọc từ hoá đơn Google Ads (tài khoản trả bằng hoá đơn hàng tháng)
// hoặc nhập tay (xem ở Google Ads → Thanh toán → Giao dịch, dòng "Hoạt động không hợp lệ"). So với tiền click ảo Ads Guard phát hiện.
const DAY = 86400_000;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const vnMonth = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 7);

export function makeRefunds(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS google_refunds (
      id INTEGER PRIMARY KEY AUTOINCREMENT, month TEXT, amount REAL, source TEXT, invoice_id TEXT, note TEXT, by TEXT, created_at INTEGER,
      UNIQUE (source, invoice_id, month));`);

  function add({ month, amount, note = '' } = {}, by = '', now = Date.now()) {
    month = String(month || '').trim();
    if (!MONTH.test(month)) throw new Error('Chọn tháng (dạng 2026-11)');
    if (month > vnMonth(now)) throw new Error('Không nhập được tháng trong tương lai');
    const a = Math.round(Number(String(amount ?? '').replace(/[^\d]/g, '')));
    if (!(a > 0) || a > 1e12) throw new Error('Nhập số tiền Google đã hoàn (VND)');
    // Nhập tay không có mã hoá đơn → dùng thời điểm nhập để không trùng khoá
    const r = db.prepare('INSERT INTO google_refunds (month, amount, source, invoice_id, note, by, created_at) VALUES (?,?,?,?,?,?,?)')
      .run(month, a, 'manual', `m${now}${Math.random().toString(36).slice(2, 6)}`, String(note || '').slice(0, 200), String(by || '').slice(0, 80), now);
    return Number(r.lastInsertRowid);
  }
  function remove(id) {
    const r = db.prepare("DELETE FROM google_refunds WHERE id = ? AND source = 'manual'").run(Number(id));
    if (!r.changes) throw new Error('Chỉ xoá được dòng nhập tay');
  }
  // Ghi các khoản đọc được từ hoá đơn (lặp lại không tạo trùng)
  function saveApi(items, now = Date.now()) {
    const st = db.prepare(`INSERT INTO google_refunds (month, amount, source, invoice_id, note, created_at) VALUES (?,?,'api',?,?,?)
      ON CONFLICT(source, invoice_id, month) DO UPDATE SET amount = excluded.amount`);
    let n = 0;
    for (const x of items || []) if (MONTH.test(x.month) && x.amount > 0) n += st.run(x.month, Math.round(x.amount), String(x.invoiceId || x.issued || ''), `Hoá đơn ${x.issued || ''}`.trim(), now).changes;
    return n;
  }

  // Tổng hợp theo tháng, so với tiền click ảo Ads Guard phát hiện cùng tháng (CPC trung bình tháng × số click ảo)
  function summary({ months = 12, now = Date.now(), threshold = 60 } = {}) {
    const list = [];
    for (let k = months - 1; k >= 0; k--) { const d = new Date(now + 7 * 3600_000); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - k); list.push(d.toISOString().slice(0, 7)); }
    const from = list[0];
    const got = new Map(db.prepare('SELECT month, SUM(amount) a FROM google_refunds WHERE month >= ? GROUP BY month').all(from).map((r) => [r.month, r.a]));
    const rows = list.map((m) => {
      const t0 = Date.parse(m + '-01T00:00:00+07:00'), nx = new Date(t0 + 7 * 3600_000); nx.setUTCMonth(nx.getUTCMonth() + 1);
      const t1 = Date.parse(nx.toISOString().slice(0, 7) + '-01T00:00:00+07:00');
      const ads = db.prepare("SELECT COALESCE(SUM(cost),0) c, COALESCE(SUM(clicks),0) k, COALESCE(SUM(invalid_clicks),0) inv FROM ads_daily WHERE substr(date,1,7) = ?").get(m);
      const fraud = db.prepare(`SELECT COUNT(*) n FROM sessions WHERE started_at >= ? AND started_at < ? AND (gclid IS NOT NULL OR gbraid IS NOT NULL OR wbraid IS NOT NULL) AND fraud_score >= ?`).get(t0, t1, threshold).n;
      const cpc = ads.k ? ads.c / ads.k : 0;
      return { month: m, refunded: Math.round(got.get(m) || 0), fraudClicks: fraud, fraudCost: Math.round(fraud * cpc), googleInvalid: ads.inv, cost: Math.round(ads.c) };
    });
    const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
    const refunded = sum('refunded'), fraudCost = sum('fraudCost');
    return {
      months: rows, refunded, fraudCost, rate: fraudCost ? Math.round(refunded / fraudCost * 100) : null,
      entries: db.prepare('SELECT id, month, amount, source, note, by, created_at FROM google_refunds ORDER BY month DESC, id DESC LIMIT 100').all(),
      apiAt: Number(db.prepare("SELECT at FROM alerts_sent WHERE key = 'refunds-api'").get()?.at || 0) || null,
    };
  }
  // Tổng đã hoàn trong khoảng [from, to] (YYYY-MM-DD) — tính theo tháng chạm khoảng
  function between(from, to) {
    return db.prepare('SELECT COALESCE(SUM(amount),0) a FROM google_refunds WHERE month >= ? AND month <= ?').get(String(from).slice(0, 7), String(to).slice(0, 7)).a;
  }
  // Đồng bộ hoá đơn tối đa 1 lần/ngày
  const due = (now = Date.now()) => now - Number(db.prepare("SELECT at FROM alerts_sent WHERE key = 'refunds-api'").get()?.at || 0) >= DAY;
  function markSynced(now = Date.now()) { db.prepare("INSERT OR REPLACE INTO alerts_sent (key, at) VALUES ('refunds-api', ?)").run(now); }
  return { add, remove, saveApi, summary, between, due, markSynced };
}
