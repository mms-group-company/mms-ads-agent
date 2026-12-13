// Tiền mất vì click ảo — tính sát hoá đơn Google hơn:
//  • Giá click theo CHIẾN DỊCH, theo NGÀY (gclid_map cho biết click thuộc chiến dịch nào, ngày nào) thay vì giá trung bình cả tài khoản:
//    click ảo hay rơi vào từ khoá đắt nên lấy trung bình là tính thiếu. Không biết chiến dịch → giá trung bình ngày đó → cả khoảng.
//  • Trừ phần Google ĐÃ tự loại (invalid_clicks, không tính tiền): coi như các click Google loại nằm trong số click mình nghi
//    (ước tính thận trọng), chỉ phần VƯỢT là tiền thật bị mất / đáng đòi hoàn.
const vnDate = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);

// clicks: [{ gclid, t }] — mỗi phần tử 1 click Google nghi ảo (đã gộp phiên trùng). from/to: 'YYYY-MM-DD'.
export function clickMoney(db, clicks, { from, to }) {
  const campDay = new Map(), day = new Map();
  for (const r of db.prepare(`SELECT date, campaign_id, SUM(cost) c, SUM(clicks) k, SUM(COALESCE(invalid_clicks, 0)) inv
      FROM ads_daily WHERE date BETWEEN ? AND ? GROUP BY date, campaign_id`).all(from, to)) {
    campDay.set(`${r.date}|${r.campaign_id}`, r);
    const d = day.get(r.date) || { c: 0, k: 0, inv: 0 }; d.c += r.c || 0; d.k += r.k || 0; d.inv += r.inv || 0; day.set(r.date, d);
  }
  const tot = [...day.values()].reduce((a, d) => ({ c: a.c + d.c, k: a.k + d.k, inv: a.inv + d.inv }), { c: 0, k: 0, inv: 0 });
  const avg = tot.k ? tot.c / tot.k : 0;
  const dayCpc = (d) => { const x = day.get(d); return x && x.k ? x.c / x.k : avg; };
  const map = db.prepare('SELECT date, campaign_id FROM gclid_map WHERE gclid = ?');

  // Gom click theo (ngày, chiến dịch)
  const buckets = new Map();
  for (const c of clicks) {
    const m = c.gclid ? map.get(c.gclid) : null;
    const d = m?.date || vnDate(c.t), camp = m?.campaign_id != null ? String(m.campaign_id) : '';
    const k = `${d}|${camp}`; buckets.set(k, (buckets.get(k) || 0) + 1);
  }
  let raw = 0, extra = 0, extraClicks = 0;
  const usedInv = new Map(); // ngày → số click Google đã loại đã "khớp" với click có chiến dịch
  const unknown = [];
  for (const [k, n] of buckets) {
    const [d, camp] = k.split('|');
    if (!camp) { unknown.push([d, n]); continue; }
    const cd = campDay.get(k), cpc = cd && cd.k ? cd.c / cd.k : dayCpc(d), inv = cd?.inv || 0;
    const used = Math.min(n, inv); usedInv.set(d, (usedInv.get(d) || 0) + used);
    raw += n * cpc; extra += (n - used) * cpc; extraClicks += n - used;
  }
  for (const [d, n] of unknown) { // không rõ chiến dịch: trừ phần click Google đã loại còn lại của ngày đó
    const left = Math.max(0, (day.get(d)?.inv || 0) - (usedInv.get(d) || 0)), used = Math.min(n, left), cpc = dayCpc(d);
    usedInv.set(d, (usedInv.get(d) || 0) + used);
    raw += n * cpc; extra += (n - used) * cpc; extraClicks += n - used;
  }
  let invValue = 0;
  for (const [k, r] of campDay) invValue += (r.inv || 0) * (r.k ? r.c / r.k : dayCpc(k.split('|')[0]));
  return { clicks: clicks.length, raw: Math.round(raw), extraClicks, extra: Math.round(extra), googleInvalid: tot.inv, googleInvalidValue: Math.round(invValue), avgCpc: avg };
}
