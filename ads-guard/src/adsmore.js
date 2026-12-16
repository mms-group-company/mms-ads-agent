// Google Ads bổ sung: hiệu quả tệp đối tượng, trang đích theo số Google (điểm tốc độ, thân thiện di động),
// từ khóa có cả quảng cáo và kết quả tự nhiên, Display / YouTube (từ khóa, chủ đề, video), Lead Form của Google.
// Ảnh chụp 30 ngày lưu trong settings (_adsMore), 6 giờ / lần. Lead Form lưu bảng ads_leadforms rồi chuyển vào Khách hàng.
import { normalizePhone } from './leads.js';

const safe = (fn, d) => { try { return fn(); } catch { return d; } };
const setJ = (db, k, v) => db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').run(k, JSON.stringify(v), Date.now());
const getJ = (db, k) => safe(() => JSON.parse(db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value || 'null'), null);
const vnd = (v) => Math.round(v || 0).toLocaleString('vi-VN') + ' ₫';
const pathOf = (u) => String(u || '').replace(/^https?:\/\/[^/]+/, '') || '/';

export function moreDue(db, now = Date.now(), every = 6 * 3600_000) {
  return now - (Number(safe(() => db.prepare("SELECT value FROM settings WHERE key = '_adsMoreAt'").get()?.value, 0)) || 0) >= every;
}
const mark = (db, now) => db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('_adsMoreAt', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(String(now), now);

export function saveLeadForms(db, rows, now = Date.now()) {
  const st = db.prepare('INSERT OR IGNORE INTO ads_leadforms (id, at, submitted, campaign_id, gclid, data) VALUES (?,?,?,?,?,?)');
  let n = 0;
  for (const r of rows) if (r?.id) n += st.run(String(r.id), now, r.submitted || '', r.campaign_id || '', r.gclid || '', JSON.stringify({ fields: r.fields || [], custom: r.custom || [] })).changes;
  return n;
}

export async function syncMore(db, g, from, to, now = Date.now()) {
  const snap = getJ(db, '_adsMore') || {}, out = [], err = [];
  let hard = null; // lỗi hạn mức / mạng / đăng nhập: không đánh dấu đã đồng bộ, lần sau làm lại
  const run = async (label, fn) => { try { out.push(`${label}: ${await fn()}`); } catch (e) { if (g.isHardAdsError?.(e)) hard = hard || e; err.push(`${label}: ${e.message}`); } };
  await run('tệp đối tượng', async () => (snap.audiences = await g.fetchAudiencePerf(from, to)).length);
  await run('trang đích', async () => (snap.landing = await g.fetchAdsLandingPages(from, to)).length);
  await run('quảng cáo × tự nhiên', async () => (snap.paidOrganic = await g.fetchPaidOrganic(from, to)).length);
  await run('Display / YouTube', async () => { const d = await g.fetchDisplayTargets(from, to); snap.display = d; return d.keywords.length + d.topics.length + d.videos.length; });
  await run('Lead Form', async () => saveLeadForms(db, await g.fetchLeadForms(from), now));
  // Bị hoãn (hạn mức / mạng): giữ phần đã lấy được nhưng KHÔNG đổi mốc thời gian / khoảng ngày của bản chụp, không đánh dấu đã xong
  if (hard) { snap.errors = err; setJ(db, '_adsMore', snap); throw hard; }
  snap.from = from; snap.to = to; snap.at = now; snap.errors = err;
  setJ(db, '_adsMore', snap);
  mark(db, now);
  if (err.length && !out.length) throw new Error(err.join(' · '));
  return out.join(' · ') + (err.length ? ' · LỖI ' + err.join(' · ') : '');
}

// Lead Form → Khách hàng (1 lần / bài gửi). Xong thì xoá tên / SĐT khỏi bảng tạm, chỉ giữ mã lead.
const NAME = ['FULL_NAME', 'FIRST_NAME', 'LAST_NAME'];
export function importLeadForms(db, leads, now = Date.now()) {
  const rows = safe(() => db.prepare('SELECT * FROM ads_leadforms WHERE lead_id IS NULL ORDER BY submitted LIMIT 200').all(), []);
  const camp = new Map(safe(() => db.prepare('SELECT campaign_id, MAX(campaign_name) n FROM ads_daily GROUP BY campaign_id').all(), []).map((x) => [x.campaign_id, x.n]));
  let n = 0;
  for (const r of rows) {
    const d = safe(() => JSON.parse(r.data), { fields: [], custom: [] }), f = (t) => d.fields.find((x) => x.type === t)?.value || '';
    const name = f('FULL_NAME') || [f('FIRST_NAME'), f('LAST_NAME')].filter(Boolean).join(' ');
    const other = [...d.fields.filter((x) => !NAME.includes(x.type) && !['EMAIL', 'PHONE_NUMBER'].includes(x.type)).map((x) => `${x.type}: ${x.value}`),
      ...d.custom.map((x) => `${x.question}: ${x.value}`)].join('\n');
    const at = Date.parse(String(r.submitted).replace(' ', 'T')) || now;
    const L = leads.insert({ name: name.slice(0, 120) || null, phone: normalizePhone(f('PHONE_NUMBER')) || null, email: f('EMAIL').slice(0, 160) || null, message: other.slice(0, 2000) || null,
      form: 'Form khách hàng tiềm năng (Google Ads)', source: 'web', gclid: r.gclid || null, utm_source: 'google', utm_campaign: camp.get(r.campaign_id) || null }, null, at);
    db.prepare("UPDATE ads_leadforms SET lead_id = ?, data = '' WHERE id = ?").run(L.id, r.id);
    n++;
  }
  return n;
}

export function makeAdsMore(db) {
  const S = () => getJ(db, '_adsMore');
  const derive = (x) => ({ ...x, ctr: x.impressions ? x.clicks / x.impressions : null, cpa: x.conversions ? x.cost / x.conversions : null });
  function audiences() {
    const s = S(); if (!s?.audiences?.length) return null;
    const rows = s.audiences.map(derive).sort((a, b) => b.cost - a.cost), T = rows.reduce((a, x) => ({ cost: a.cost + x.cost, conv: a.conv + x.conversions }), { cost: 0, conv: 0 });
    const avg = T.conv ? T.cost / T.conv : null, notes = [];
    for (const x of rows) {
      if (x.cost < T.cost * 0.05) continue;
      if (!x.conversions) x.flag = 'bad';
      else if (avg && x.cpa > avg * 1.5) x.flag = 'bad';
      else if (avg && x.conversions >= 3 && x.cpa < avg * 0.7) x.flag = 'good';
    }
    const bad = rows.filter((x) => x.flag === 'bad'), good = rows.filter((x) => x.flag === 'good');
    if (bad.length) notes.push({ level: 'warn', text: `${bad.length} tệp đối tượng tốn ${vnd(bad.reduce((a, x) => a + x.cost, 0))} với CPA cao hoặc chưa có chuyển đổi: ${bad.slice(0, 3).map((x) => x.name).join(', ')} — giảm điều chỉnh giá thầu (-20–50%) hoặc loại trừ.` });
    if (good.length) notes.push({ level: 'ok', text: `Tệp tốt (CPA thấp hơn trung bình ≥ 30%): ${good.slice(0, 3).map((x) => x.name).join(', ')} — tăng điều chỉnh giá thầu +10–30%.` });
    return { from: s.from, to: s.to, rows, avgCpa: avg, notes };
  }
  function landing() {
    const s = S(); if (!s?.landing?.length) return null;
    const rows = s.landing.map(derive), T = rows.reduce((a, x) => a + x.cost, 0), notes = [];
    const slow = rows.filter((x) => x.speed != null && x.speed <= 3 && x.cost >= T * 0.05);
    if (slow.length) notes.push({ level: 'warn', text: `${slow.length} trang đích Google chấm tốc độ di động ≤ 3/10 (đang nhận ${vnd(slow.reduce((a, x) => a + x.cost, 0))}): ${slow.slice(0, 3).map((x) => pathOf(x.url)).join(', ')} — trang chậm làm giảm điểm chất lượng và tỉ lệ chuyển đổi.` });
    const mob = rows.filter((x) => x.mobile_friendly != null && x.mobile_friendly < 0.9 && x.clicks >= 20);
    if (mob.length) notes.push({ level: 'warn', text: `${mob.length} trang có dưới 90% click từ di động là "thân thiện di động": ${mob.slice(0, 3).map((x) => pathOf(x.url)).join(', ')}.` });
    const dead = rows.filter((x) => !x.conversions && x.cost >= T * 0.1);
    if (dead.length) notes.push({ level: 'bad', text: `Trang ${dead.map((x) => pathOf(x.url)).join(', ')} tiêu ≥ 10% ngân sách mà Google chưa ghi nhận chuyển đổi — kiểm tra form / nút gọi và mã chuyển đổi trên trang.` });
    return { from: s.from, to: s.to, rows, notes };
  }
  function paidOrganic() {
    const s = S(); if (!s) return null;
    if (!s.paidOrganic?.length) return (s.errors || []).some((e) => /quảng cáo × tự nhiên/.test(e)) ? { rows: [], linked: false, notes: [{ level: 'info', text: 'Chưa có số liệu quảng cáo × tự nhiên. Cần liên kết Search Console với Google Ads (Google Ads › Công cụ › Tài khoản được liên kết › Search Console).' }] } : null;
    const rows = s.paidOrganic.map((x) => ({ ...x, both: x.ad_clicks > 0 && x.organic_clicks > 0 })).sort((a, b) => b.combined_clicks - a.combined_clicks);
    const both = rows.filter((x) => x.organic_clicks >= 10 && x.ad_clicks >= 10), gap = rows.filter((x) => x.ad_clicks >= 10 && !x.organic_impressions);
    const notes = [];
    if (both.length) notes.push({ level: 'info', text: `${both.length} từ khóa đã có nhiều click tự nhiên mà vẫn trả tiền quảng cáo: ${both.slice(0, 4).map((x) => x.term).join(', ')} — thử giảm giá thầu 2 tuần và theo dõi tổng click (quảng cáo + tự nhiên).` });
    if (gap.length) notes.push({ level: 'warn', text: `${gap.length} từ khóa chỉ có khách nhờ quảng cáo, website không xuất hiện tự nhiên: ${gap.slice(0, 4).map((x) => x.term).join(', ')} — nên viết bài / trang SEO cho các từ này.` });
    return { from: s.from, to: s.to, rows, linked: true, notes };
  }
  function display() {
    const s = S(); const d = s?.display; if (!d || (!d.keywords?.length && !d.topics?.length && !d.videos?.length)) return null;
    const notes = [], waste = (list, label) => {
      const T = list.reduce((a, x) => a + x.cost, 0), bad = list.filter((x) => !x.conversions && x.cost >= Math.max(T * 0.05, 100000));
      if (bad.length) notes.push({ level: 'warn', text: `${label}: ${bad.slice(0, 4).map((x) => x.name).join(', ')} tốn ${vnd(bad.reduce((a, x) => a + x.cost, 0))} chưa có chuyển đổi — loại trừ hoặc giảm giá thầu.` });
    };
    waste(d.keywords || [], 'Từ khóa hiển thị'); waste(d.topics || [], 'Chủ đề');
    const vids = (d.videos || []).map((v) => ({ ...v, cpv: v.views ? v.cost / v.views : null }));
    const weak = vids.filter((v) => v.impressions >= 1000 && v.p25 && v.p100 / v.p25 < 0.2);
    if (weak.length) notes.push({ level: 'info', text: `${weak.length} video có dưới 20% người xem đến hết so với người xem 25%: ${weak.slice(0, 3).map((v) => v.name).join(', ')} — đưa thông điệp chính và lời kêu gọi vào 5 giây đầu.` });
    return { from: s.from, to: s.to, keywords: (d.keywords || []).map(derive), topics: (d.topics || []).map(derive), videos: vids.map(derive), notes };
  }
  function leadForms() {
    const r = safe(() => db.prepare("SELECT COUNT(*) n, SUM(lead_id IS NOT NULL) imported, MAX(submitted) last FROM ads_leadforms").get(), null);
    return r?.n ? { total: r.n, imported: r.imported || 0, last: r.last } : null;
  }
  return { audiences, landing, paidOrganic, display, leadForms, at: () => S()?.at || null };
}
