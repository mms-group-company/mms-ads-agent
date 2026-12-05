// 45. Cảnh báo bất thường: hệ thống tự học "mức bình thường" của từng chiến dịch (trung vị 14 ngày gần nhất + cùng thứ trong 4 tuần trước)
// rồi so với ngày hôm qua: chi phí, click, CPC, tỷ lệ click, chuyển đổi, CPA. Lệch mạnh → báo Telegram 1 lần mỗi sáng, kèm "có thể do"
// các thay đổi Google Ads 3 ngày trước đó. Trong ngày: chiến dịch đang bật mà từ sáng tới chiều không có lượt hiển thị nào → báo ngay.
const DAY = 86400_000;
const vnDate = (ms = Date.now()) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
const money = (v) => `${Math.round(v || 0).toLocaleString('vi-VN')} ₫`;
const nf = (v) => Math.round(v || 0).toLocaleString('vi-VN');
const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const dm = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const r1 = (v) => (Math.round(v * 10) / 10).toLocaleString('vi-VN');
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export const DEFAULT_WATCH = { anomaly: true, sensitivity: 'vua', changeAlert: true, intraday: true };
// z = số lần độ lệch thường ngày; rel = mức lệch tối thiểu; alpha = xác suất ngẫu nhiên tối đa (chuyển đổi); minClicks = chiến dịch đủ lớn mới xét
export const LEVELS = {
  thap: { label: 'Thấp — chỉ báo khi rất bất thường', z: 4, rel: 0.6, alpha: 0.005, minClicks: 30, minImpr: 1000 },
  vua: { label: 'Vừa (khuyên dùng)', z: 3, rel: 0.4, alpha: 0.02, minClicks: 15, minImpr: 500 },
  cao: { label: 'Cao — báo cả lệch nhỏ', z: 2.5, rel: 0.3, alpha: 0.05, minClicks: 8, minImpr: 300 },
};

// P(X ≤ k) với X ~ Poisson(λ)
export function poissonCdf(k, lambda) {
  let term = Math.exp(-lambda), sum = term;
  for (let i = 1; i <= k; i++) { term *= lambda / i; sum += term; }
  return Math.min(1, sum);
}

// So 1 giá trị với lịch sử: hist = 14 ngày gần nhất, wk = cùng thứ các tuần trước
export function judge(x, hist, wk, { z, rel, count = false }) {
  if (hist.length < 7) return null;
  const m14 = median(hist), mw = wk.length >= 3 ? median(wk) : m14;
  const base = wk.length >= 3 ? (m14 + mw) / 2 : m14;
  const mad = median(hist.map((h) => Math.abs(h - m14))) * 1.4826;
  const sigma = Math.max(mad, base * 0.08, count ? Math.sqrt(Math.max(base, 1)) : 0);
  const dev = x - base, change = base ? dev / base : (x ? Infinity : 0);
  return { value: x, base, change, z: sigma ? dev / sigma : 0, flagged: Math.abs(dev) > z * sigma && Math.abs(change) >= rel };
}

export function makeAnomaly({ db, settings, changes = null, send = null, dashUrl = () => '' }) {
  db.exec(`CREATE TABLE IF NOT EXISTS anomalies (
    date TEXT, campaign_id TEXT, metric TEXT, campaign_name TEXT, direction TEXT, value REAL, expected REAL, change REAL, severity TEXT, text TEXT,
    suspects TEXT DEFAULT '[]', created_at INTEGER, PRIMARY KEY (date, campaign_id, metric))`);

  function config() {
    let c = {}; try { c = JSON.parse(settings.get('watch') || '{}'); } catch { /* mặc định */ }
    return { ...DEFAULT_WATCH, ...c };
  }
  function saveConfig(b) {
    const sensitivity = LEVELS[b.sensitivity] ? b.sensitivity : 'vua';
    settings.set({ watch: JSON.stringify({ anomaly: b.anomaly !== false, sensitivity, changeAlert: b.changeAlert !== false, intraday: b.intraday !== false }) });
    return config();
  }

  // Số liệu Google Ads đã cập nhật sau nửa đêm hôm nay chưa (để chắc số liệu hôm qua đã đầy đủ)
  function freshSince(ms) {
    const r = db.prepare("SELECT MAX(at) at FROM sync_log WHERE ok = 1 AND source IN ('google_ads_script', 'google_ads')").get();
    return !!r.at && r.at >= ms;
  }
  const dayStart = (date) => Date.parse(date + 'T00:00:00Z') - 7 * 3600_000;

  // Chuỗi số liệu theo ngày của từng chiến dịch + cả tài khoản
  function series(from, to) {
    const rows = db.prepare('SELECT date, campaign_id, campaign_name, status, impressions, clicks, cost, conversions FROM ads_daily WHERE date BETWEEN ? AND ? ORDER BY date').all(from, to);
    const camps = new Map(), acc = { id: '', name: 'Cả tài khoản', status: 'ENABLED', first: null, days: new Map() };
    for (const r of rows) {
      let c = camps.get(r.campaign_id);
      if (!c) camps.set(r.campaign_id, c = { id: r.campaign_id, name: r.campaign_name, status: r.status, first: r.date, days: new Map() });
      c.name = r.campaign_name; c.status = r.status;
      c.days.set(r.date, r);
      if (!acc.first) acc.first = r.date;
      const a = acc.days.get(r.date) || { impressions: 0, clicks: 0, cost: 0, conversions: 0 };
      a.impressions += r.impressions; a.clicks += r.clicks; a.cost += r.cost; a.conversions += r.conversions;
      acc.days.set(r.date, a);
    }
    return { camps: [...camps.values()], acc };
  }

  // Kiểm tra 1 ngày (mặc định hôm qua) → danh sách bất thường, lưu vào bảng
  function detect(date = vnDate(Date.now() - DAY), now = Date.now()) {
    const L = LEVELS[config().sensitivity] || LEVELS.vua;
    const { camps, acc } = series(addDays(date, -35), date);
    const out = [];
    const leadsYesterday = db.prepare("SELECT COUNT(*) n FROM leads WHERE gclid IS NOT NULL AND gclid != '' AND created_at BETWEEN ? AND ? AND quality IN ('ok','suspect')")
      .get(dayStart(date), dayStart(date) + DAY - 1).n;
    for (const s of [acc, ...camps]) {
      if (s.id && s.status !== 'ENABLED') continue; // chiến dịch hiện đang tạm dừng → không xét
      const histDays = [], wkDays = [];
      for (let i = 1; i <= 14; i++) { const d = addDays(date, -i); if (s.first && d >= s.first) histDays.push(d); }
      for (let i = 1; i <= 4; i++) { const d = addDays(date, -7 * i); if (s.first && d >= s.first) wkDays.push(d); }
      if (histDays.length < 10) continue; // chưa đủ lịch sử
      const v = (d) => s.days.get(d) || { impressions: 0, clicks: 0, cost: 0, conversions: 0 };
      const today = v(date);
      const cnt = (k) => (d) => v(d)[k];
      const hist = (f, ok = () => true) => histDays.filter(ok).map(f), wk = (f, ok = () => true) => wkDays.filter(ok).map(f);
      const clicksJ = judge(today.clicks, hist(cnt('clicks')), wk(cnt('clicks')), { ...L, count: true });
      if (!clicksJ || clicksJ.base < L.minClicks) {
        // Chiến dịch nhỏ: chỉ xét trường hợp ngừng hẳn
        continue;
      }
      const found = [];
      const add = (metric, direction, j, severity, text) => found.push({ metric, direction, value: j.value, expected: j.base, change: j.change, severity, text });
      const imprBase = median(hist(cnt('impressions')));
      // Ngừng hiển thị hoàn toàn
      if (today.impressions === 0 && imprBase >= 50) {
        add('stopped', 'down', { value: 0, base: imprBase, change: -1 }, 'high',
          `Không có lượt hiển thị nào cả ngày (bình thường ~${nf(imprBase)}/ngày) — kiểm tra thanh toán, ngân sách, quảng cáo bị từ chối`);
      } else {
        const costJ = judge(today.cost, hist(cnt('cost')), wk(cnt('cost')), L);
        if (costJ?.flagged) {
          if (costJ.change > 0) add('cost', 'up', costJ, costJ.change >= 1 ? 'high' : 'medium', `Chi phí ${money(today.cost)} — ${costJ.change >= 1 ? `gấp ${r1(1 + costJ.change)} lần` : `cao hơn ${Math.round(costJ.change * 100)}% so với`} bình thường (~${money(costJ.base)}/ngày)`);
          else add('cost', 'down', costJ, costJ.change <= -0.7 ? 'high' : 'medium', `Chi phí ${money(today.cost)} — giảm ${Math.round(-costJ.change * 100)}% so với bình thường (~${money(costJ.base)}/ngày): có thể hết ngân sách sớm, giá thầu thấp hoặc quảng cáo bị hạn chế`);
        }
        if (clicksJ.flagged) {
          if (clicksJ.change > 0) add('clicks', 'up', clicksJ, 'medium', `Click ${nf(today.clicks)} — ${clicksJ.change >= 1 ? `gấp ${r1(1 + clicksJ.change)} lần` : `cao hơn ${Math.round(clicksJ.change * 100)}% so với`} bình thường (~${nf(clicksJ.base)}/ngày). Nếu không tăng ngân sách, xem thêm tab click ảo`);
          else if (!costJ?.flagged || costJ.change > 0) add('clicks', 'down', clicksJ, 'medium', `Click ${nf(today.clicks)} — giảm ${Math.round(-clicksJ.change * 100)}% so với bình thường (~${nf(clicksJ.base)}/ngày)`);
        }
        // CPC (chỉ báo khi tăng)
        const cpc = (d) => v(d).cost / v(d).clicks, okC = (d) => v(d).clicks >= 5;
        if (today.clicks >= 5) {
          const j = judge(cpc(date), hist(cpc, okC), wk(cpc, okC), L);
          if (j?.flagged && j.change > 0) add('cpc', 'up', j, j.change >= 1 ? 'high' : 'medium', `CPC ${money(j.value)} — cao hơn ${Math.round(j.change * 100)}% so với bình thường (~${money(j.base)}): đối thủ tăng giá, đổi giá thầu hoặc điểm chất lượng giảm`);
        }
        // Tỷ lệ click (chỉ báo khi giảm)
        const ctr = (d) => (v(d).clicks / v(d).impressions) * 100, okI = (d) => v(d).impressions >= 100;
        if (today.impressions >= L.minImpr / 2 && median(hist(cnt('impressions'))) >= L.minImpr) {
          const j = judge(ctr(date), hist(ctr, okI), wk(ctr, okI), L);
          if (j?.flagged && j.change < 0) add('ctr', 'down', j, 'medium', `Tỷ lệ click ${r1(j.value)}% — giảm ${Math.round(-j.change * 100)}% so với bình thường (~${r1(j.base)}%): quảng cáo hiển thị sai đối tượng hoặc mẫu quảng cáo kém hấp dẫn`);
        }
        // Chuyển đổi: dùng phân phối Poisson (ít chuyển đổi thì dao động tự nhiên lớn)
        const convBase = (median(hist(cnt('conversions'))) + (wkDays.length >= 3 ? median(wk(cnt('conversions'))) : median(hist(cnt('conversions'))))) / 2;
        if (convBase >= 2) {
          const p = poissonCdf(Math.floor(today.conversions), convBase);
          if (p < L.alpha && today.conversions < convBase * (1 - L.rel)) {
            const clicksNormal = today.clicks >= clicksJ.base * 0.7;
            if (today.conversions === 0 && clicksNormal) {
              add('tracking', 'down', { value: 0, base: convBase, change: -1 }, 'high',
                `Click bình thường (${nf(today.clicks)}) nhưng 0 chuyển đổi (bình thường ~${r1(convBase)}/ngày) — có thể thẻ chuyển đổi bị lỗi hoặc trang đích / form hỏng${!s.id && leadsYesterday ? `. Website vẫn nhận ${leadsYesterday} lead từ Google Ads → nhiều khả năng lỗi thẻ chuyển đổi Google Ads` : ''}`);
            } else {
              add('conversions', 'down', { value: today.conversions, base: convBase, change: today.conversions / convBase - 1 }, today.conversions === 0 ? 'high' : 'medium',
                `Chuyển đổi ${r1(today.conversions)} — bình thường ~${r1(convBase)}/ngày`);
            }
          }
          // CPA (chỉ báo khi tăng, cần có chuyển đổi)
          if (today.conversions >= 1) {
            const cpa = (d) => v(d).cost / v(d).conversions, okV = (d) => v(d).conversions >= 1;
            const j = judge(cpa(date), hist(cpa, okV), wk(cpa, okV), { ...L, rel: Math.max(L.rel, 0.5) });
            if (j?.flagged && j.change > 0 && !found.some((f) => f.metric === 'conversions')) add('cpa', 'up', j, 'medium', `CPA ${money(j.value)} — cao hơn ${Math.round(j.change * 100)}% so với bình thường (~${money(j.base)})`);
          }
        }
      }
      for (const f of found) out.push({ ...f, date, campaign_id: s.id, campaign_name: s.name });
    }
    // Lưu (ghi đè kết quả cũ của ngày này) + đính kèm thay đổi nghi ngờ
    db.prepare("DELETE FROM anomalies WHERE date = ? AND metric != 'stopped_today'").run(date);
    const ins = db.prepare('INSERT OR REPLACE INTO anomalies (date, campaign_id, metric, campaign_name, direction, value, expected, change, severity, text, suspects, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
    for (const a of out) {
      a.suspects = changes ? changes.near(a.campaign_id, date, 3).slice(0, 3) : [];
      ins.run(a.date, a.campaign_id, a.metric, a.campaign_name, a.direction, a.value, a.expected, Number.isFinite(a.change) ? a.change : null, a.severity, a.text, JSON.stringify(a.suspects), now);
    }
    db.prepare('DELETE FROM anomalies WHERE date < ?').run(addDays(date, -120));
    return out;
  }

  function message(list, date) {
    const by = new Map();
    for (const a of list) { if (!by.has(a.campaign_id)) by.set(a.campaign_id, []); by.get(a.campaign_id).push(a); }
    const high = list.some((a) => a.severity === 'high');
    const lines = [`${high ? '🚨' : '⚠️'} <b>Bất thường ngày ${dm(date)}</b> — so với mức bình thường của từng chiến dịch`];
    let n = 0;
    for (const [, items] of by) {
      if (n++ >= 8) { lines.push(`… và ${by.size - 8} chiến dịch khác`); break; }
      lines.push(`• <b>${esc(items[0].campaign_name)}</b>`);
      for (const a of items.slice(0, 3)) lines.push(`  ${a.severity === 'high' ? '🔴' : '🟠'} ${esc(a.text)}`);
      const sus = items[0].suspects || [];
      if (sus.length) lines.push(`  ↳ Có thể do: ${sus.slice(0, 2).map((c) => `${dm(c.date)} ${esc(c.text)}${c.who ? ` (${esc(c.who)})` : ''}`).join('; ')}`);
    }
    if (dashUrl()) lines.push(`<a href="${esc(dashUrl())}/optimize#bien-dong">Xem chi tiết</a>`);
    return lines.join('\n');
  }

  // Trong ngày: chiến dịch đang bật, mấy ngày trước đều có hiển thị, mà từ 0h tới giờ (sau 14h) chưa có lượt hiển thị nào
  function intraday(now = Date.now()) {
    const today = vnDate(now);
    if (!freshSince(now - 2 * 3600_000)) return [];
    const L = LEVELS[config().sensitivity] || LEVELS.vua;
    const { camps } = series(addDays(today, -8), today);
    const out = [];
    for (const c of camps) {
      if (c.status !== 'ENABLED') continue;
      const prev = [1, 2, 3, 4, 5, 6, 7].map((i) => c.days.get(addDays(today, -i))?.impressions || 0);
      if (prev.slice(0, 3).some((x) => x === 0) || median(prev) < Math.max(100, L.minImpr / 2)) continue;
      if ((c.days.get(today)?.impressions || 0) > 0) continue;
      out.push({ date: today, campaign_id: c.id, campaign_name: c.name, metric: 'stopped_today', direction: 'down', value: 0, expected: median(prev), change: -1, severity: 'high',
        text: `Từ 0h đến giờ chưa có lượt hiển thị nào (bình thường ~${nf(median(prev))}/ngày) — kiểm tra thanh toán, ngân sách, quảng cáo bị từ chối. Nếu chiến dịch có lịch chạy buổi tối thì bỏ qua cảnh báo này`,
        suspects: changes ? changes.near(c.id, today, 2).slice(0, 3) : [] });
    }
    return out;
  }

  async function tick(now = Date.now()) {
    const cfg = config();
    if (!cfg.anomaly) return null;
    const hour = new Date(now + 7 * 3600_000).getUTCHours();
    const res = {};
    const yesterday = vnDate(now - DAY), today = vnDate(now);
    // Mỗi sáng (sau 9h, khi số liệu hôm qua đã đủ): kiểm tra hôm qua, báo 1 lần
    if (hour >= 9 && freshSince(dayStart(today) + 3600_000) && !db.prepare('SELECT 1 FROM alerts_sent WHERE key = ?').get(`anom|${yesterday}`)) {
      db.prepare('INSERT OR IGNORE INTO alerts_sent (key, at) VALUES (?,?)').run(`anom|${yesterday}`, now);
      const list = detect(yesterday, now);
      res.daily = list.length;
      if (list.length && send) await Promise.resolve(send(message(list, yesterday))).catch(() => {});
    }
    if (cfg.intraday && hour >= 14 && hour < 23) {
      const found = intraday(now).filter((a) => !db.prepare('SELECT 1 FROM alerts_sent WHERE key = ?').get(`anomt|${today}|${a.campaign_id}`));
      if (found.length) {
        const ins = db.prepare('INSERT OR REPLACE INTO anomalies (date, campaign_id, metric, campaign_name, direction, value, expected, change, severity, text, suspects, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
        for (const a of found) {
          db.prepare('INSERT OR IGNORE INTO alerts_sent (key, at) VALUES (?,?)').run(`anomt|${today}|${a.campaign_id}`, now);
          ins.run(a.date, a.campaign_id, a.metric, a.campaign_name, a.direction, a.value, a.expected, a.change, a.severity, a.text, JSON.stringify(a.suspects), now);
        }
        res.intraday = found.length;
        if (send) {
          const text = [`⛔ <b>${found.length > 1 ? `${found.length} chiến dịch` : 'Chiến dịch'} ngừng hiển thị hôm nay</b>`,
            ...found.slice(0, 8).map((a) => `• <b>${esc(a.campaign_name)}</b>: ${esc(a.text)}`),
            dashUrl() ? `<a href="${esc(dashUrl())}/optimize#bien-dong">Xem chi tiết</a>` : null].filter(Boolean).join('\n');
          await Promise.resolve(send(text)).catch(() => {});
        }
      }
    }
    return res;
  }

  function list(days = 30, now = Date.now()) {
    return db.prepare('SELECT * FROM anomalies WHERE date >= ? ORDER BY date DESC, CASE severity WHEN \'high\' THEN 0 ELSE 1 END, campaign_id').all(vnDate(now - days * DAY))
      .map((a) => ({ ...a, suspects: JSON.parse(a.suspects || '[]') }));
  }

  return { config, saveConfig, detect, intraday, tick, list, levels: LEVELS };
}
