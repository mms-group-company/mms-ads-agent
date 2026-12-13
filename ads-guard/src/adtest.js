// F3.3 Thử nghiệm mẫu quảng cáo: trong mỗi nhóm quảng cáo Tìm kiếm có ≥ 2 mẫu đang chạy, so mẫu nào ra khách tốt hơn
// và báo mẫu thắng khi đủ chắc chắn (≥ 95%). Thước đo theo thứ tự ưu tiên:
//   1. khách thật / lượt hiển thị (lead hợp lệ từ website, gán theo mã click → mẫu quảng cáo) — khi nhóm có ≥ 10 lead thật
//   2. chuyển đổi Google / lượt hiển thị — khi có ≥ 10 chuyển đổi
//   3. tỉ lệ click (CTR) — khi chưa đủ chuyển đổi
// Tính trên lượt hiển thị (không phải trên click) để gộp cả "có bấm không" lẫn "bấm rồi có thành khách không", như Adalysis.
// Mẫu thua → nút ⚡ tạm dừng (hoàn tác được); nhóm chỉ có 1 mẫu → gợi ý AI viết mẫu thách đấu (rsa.js).
import * as g from './google.js';
import { zTest } from './cvr.js';
import { enabled } from './config.js';

const DAY = 86_400_000;
const nf = new Intl.NumberFormat('vi-VN');
const money = (v) => nf.format(Math.round(v || 0)) + ' ₫';
const vnDate = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
export const WINDOW_DAYS = 60;
export const MIN = { leads: 10, conv: 10, impressionsCtr: 1000, impressionsConv: 300 };
export const METRIC = { leads: 'Khách thật / 1.000 lượt hiển thị', conv: 'Chuyển đổi / 1.000 lượt hiển thị', ctr: 'Tỉ lệ click (CTR)' };
// z ≥ 1,645 (1 phía) ≈ chắc chắn 95% mẫu tốt nhất hơn mẫu kia
const Z95 = 1.645;
export const pctSure = (p) => `${Math.min(99, Math.round(p * 100))}%`; // không bao giờ ghi 100%
const sureOf = (z) => (z == null ? 0 : 0.5 * (1 + erf(z / Math.SQRT2)));
function erf(x) { // xấp xỉ Abramowitz–Stegun 7.1.26
  const s = Math.sign(x), a = Math.abs(x), t = 1 / (1 + 0.3275911 * a);
  return s * (1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a));
}

export function makeAdTest({ db, settings, api = g, isApi = () => enabled.ads }) {
  db.exec(`CREATE TABLE IF NOT EXISTS ad_perf (ad_id TEXT PRIMARY KEY, ad_group_id TEXT, ad_group_name TEXT, campaign_id TEXT, campaign_name TEXT, type TEXT, status TEXT,
    strength TEXT, final_url TEXT, headlines TEXT, descriptions TEXT, impressions INTEGER, clicks INTEGER, cost REAL, conversions REAL)`);
  const safe = (f, d) => { try { return f(); } catch { return d; } };
  const meta = () => safe(() => JSON.parse(settings.get('_adTestSync') || 'null'), null);
  const due = (now = Date.now()) => { const m = meta(); return !m || now - m.at > 6 * 3600_000; };

  async function sync(now = Date.now(), { force = false } = {}) {
    if (!force && !due(now)) return null;
    const from = vnDate(now - WINDOW_DAYS * DAY), to = vnDate(now - DAY);
    const rows = await api.fetchAdTests(from, to);
    db.exec('BEGIN');
    try {
      db.exec('DELETE FROM ad_perf');
      const st = db.prepare('INSERT OR REPLACE INTO ad_perf VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
      for (const r of rows) st.run(r.ad_id, r.ad_group_id, r.ad_group_name, r.campaign_id, r.campaign_name, r.type, r.status, r.strength, r.final_url,
        JSON.stringify(r.headlines.slice(0, 15)), JSON.stringify(r.descriptions.slice(0, 4)), r.impressions, r.clicks, r.cost, r.conversions);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    settings.set({ _adTestSync: JSON.stringify({ at: now, from, to }) });
    return `Mẫu quảng cáo: ${rows.length} mẫu, ${new Set(rows.map((r) => r.ad_group_id)).size} nhóm`;
  }

  // Lead thật theo mẫu quảng cáo (mã click Google → mẫu), trong khoảng ngày số liệu
  function leadsByAd(from) {
    return new Map(safe(() => db.prepare(`SELECT a.ad_id, COUNT(*) n FROM leads l JOIN gclid_ad a ON a.gclid = l.gclid
      WHERE a.date >= ? AND l.quality != 'spam' AND l.status != 'junk' GROUP BY a.ad_id`).all(from), []).map((r) => [r.ad_id, r.n]));
  }

  function report() {
    const m = meta();
    const leads = leadsByAd(m?.from || vnDate(Date.now() - WINDOW_DAYS * DAY));
    const ads = db.prepare('SELECT * FROM ad_perf ORDER BY ad_group_id, impressions DESC').all().map((a) => ({
      ...a, headlines: safe(() => JSON.parse(a.headlines), []), descriptions: safe(() => JSON.parse(a.descriptions), []), leads: leads.get(a.ad_id) || 0,
      ctr: a.impressions ? a.clicks / a.impressions : 0 }));
    const byGroup = new Map();
    for (const a of ads) { const x = byGroup.get(a.ad_group_id) || { id: a.ad_group_id, name: a.ad_group_name, campaign_id: a.campaign_id, campaign_name: a.campaign_name, ads: [] }; x.ads.push(a); byGroup.set(a.ad_group_id, x); }
    const groups = [...byGroup.values()].map((G) => analyze(G)).sort((a, b) => ({ winner: 0, running: 1, single: 2, idle: 3 }[a.status] - { winner: 0, running: 1, single: 2, idle: 3 }[b.status]) || b.cost - a.cost);
    return { sync: m, on: isApi(), hasData: ads.length > 0, groups, metrics: METRIC, min: MIN,
      counts: { winner: groups.filter((x) => x.status === 'winner').length, running: groups.filter((x) => x.status === 'running').length, single: groups.filter((x) => x.status === 'single').length } };
  }

  function analyze(G) {
    const live = G.ads.filter((a) => a.status === 'ENABLED' && a.impressions > 0);
    const cost = G.ads.reduce((s, a) => s + a.cost, 0);
    const base = { ...G, cost, live: live.length };
    if (live.length === 0) return { ...base, status: 'idle', text: 'Không có mẫu nào đang chạy có lượt hiển thị' };
    if (live.length === 1) return { ...base, status: 'single', text: 'Chỉ có 1 mẫu đang chạy — chưa có gì để so. Thêm 1 mẫu thách đấu để biết cách viết nào ra khách hơn.' };
    const sum = (k) => live.reduce((s, a) => s + a[k], 0);
    const metric = sum('leads') >= MIN.leads ? 'leads' : sum('conversions') >= MIN.conv ? 'conv' : 'ctr';
    const xOf = (a) => (metric === 'leads' ? a.leads : metric === 'conv' ? a.conversions : a.clicks);
    const minN = metric === 'ctr' ? MIN.impressionsCtr : MIN.impressionsConv;
    const rate = (a) => (a.impressions ? xOf(a) / a.impressions : 0);
    const sorted = [...live].sort((a, b) => rate(b) - rate(a));
    const best = sorted[0];
    const rows = sorted.map((a) => {
      const z = a === best ? null : zTest(xOf(best), best.impressions, xOf(a), a.impressions);
      const sure = a === best ? null : sureOf(z);
      const enough = a.impressions >= minN && best.impressions >= minN;
      const lift = rate(a) ? rate(best) / rate(a) - 1 : null;
      return { ...a, x: xOf(a), rate: rate(a), sure, lift, loser: a !== best && enough && z != null && z >= Z95, best: a === best };
    });
    const losers = rows.filter((r) => r.loser);
    const out = { ...base, metric, metricLabel: METRIC[metric], ads: [...rows, ...G.ads.filter((a) => !live.includes(a)).map((a) => ({ ...a, x: xOf(a), rate: rate(a), off: true }))], best: best.ad_id, losers: losers.map((r) => r.ad_id) };
    const fmtRate = (r) => (metric === 'ctr' ? `${(r * 100).toLocaleString('vi-VN', { maximumFractionDigits: 2 })}%` : nf.format(Math.round(r * 1000 * 100) / 100));
    if (losers.length) {
      const l = losers[0];
      return { ...out, status: 'winner', text: `Mẫu "${label(best)}" thắng: ${METRIC[metric].toLowerCase()} ${fmtRate(rate(best))} so với ${fmtRate(l.rate)}${l.lift != null ? ` (hơn ${Math.round(l.lift * 100)}%)` : ''}, chắc chắn ${pctSure(l.sure)}. Tạm dừng ${losers.length} mẫu thua để dồn lượt hiển thị cho mẫu thắng.` };
    }
    // Chưa đủ chắc chắn: ước lượng còn bao nhiêu ngày (cần thêm lượt hiển thị tỉ lệ 1/z²)
    const second = rows[1], days = Math.max(1, safe(() => Math.round((new Date(meta().to) - new Date(meta().from)) / DAY) + 1, WINDOW_DAYS));
    const z = zTest(xOf(best), best.impressions, second.x, second.impressions);
    const needImpr = Math.max(minN - Math.min(best.impressions, second.impressions), z && z > 0 ? Math.min(best.impressions, second.impressions) * ((Z95 / z) ** 2 - 1) : Infinity);
    const perDay = Math.min(best.impressions, second.impressions) / days;
    const eta = Number.isFinite(needImpr) && perDay > 0 ? Math.ceil(needImpr / perDay) : null;
    return { ...out, status: 'running', eta: eta != null && eta <= 120 ? eta : null,
      text: `Chưa đủ chắc chắn (${second.sure != null ? pctSure(second.sure) : 'chưa đủ số liệu'}, cần 95%). ${eta != null && eta <= 120 ? `Ước tính cần thêm khoảng ${eta} ngày.` : 'Hai mẫu đang gần như ngang nhau — có thể thử 1 mẫu khác biệt hơn.'}${metric === 'ctr' ? ' Đang so theo tỉ lệ click vì chưa đủ chuyển đổi.' : ''}` };
  }
  const label = (a) => (a.headlines || []).slice(0, 2).join(' | ') || `Mẫu #${a.ad_id}`;

  // Mẫu thua của các nhóm đã có kết quả (dùng cho ⚡ tạm dừng)
  function losers() {
    const R = report();
    return R.groups.filter((x) => x.status === 'winner').flatMap((x) => x.ads.filter((a) => a.loser).map((a) => ({ ...a, group: x })));
  }
  function markStatus(items, status) { const st = db.prepare('UPDATE ad_perf SET status = ? WHERE ad_id = ?'); for (const a of items) st.run(status, String(a.ad_id)); }

  function todo() {
    const R = safe(() => report(), null);
    if (!R || !R.hasData) return [];
    const out = [], href = '/optimize#mau-qc';
    const win = R.groups.filter((x) => x.status === 'winner');
    if (win.length) out.push({ key: 'ad_test', level: 'warning', perm: 'optimize.view', n: win.length,
      title: `${win.length} nhóm quảng cáo đã có mẫu quảng cáo thắng — tạm dừng ${win.reduce((s, x) => s + x.losers.length, 0)} mẫu thua`,
      detail: `${win[0].campaign_name} › ${win[0].name}: ${win[0].text}`, href, cta: 'Xem thử nghiệm' });
    const single = R.groups.filter((x) => x.status === 'single' && x.cost >= 300_000);
    if (single.length) out.push({ key: 'ad_test_single', level: 'info', perm: 'optimize.view', n: single.length,
      title: `${single.length} nhóm quảng cáo chỉ có 1 mẫu — chưa thử nghiệm được`,
      detail: `Ví dụ: ${single[0].campaign_name} › ${single[0].name} (${money(single[0].cost)} trong ${WINDOW_DAYS} ngày). Thêm 1 mẫu thách đấu (AI viết được) để biết cách viết nào ra khách hơn.`, href, cta: 'Viết mẫu thách đấu' });
    return out;
  }

  return { sync, due, report, losers, markStatus, todo, label };
}
