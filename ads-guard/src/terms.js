// Phân tích cụm từ tìm kiếm: tìm từ tốn tiền không ra chuyển đổi, đề xuất từ khóa phủ định.
import { toRange } from './range.js';

// Từ ngữ thường cho thấy người tìm KHÔNG có ý định mua (thị trường Việt Nam)
export const JUNK_WORDS = [
  'miễn phí', 'free', 'tuyển dụng', 'việc làm', 'tuyển', 'lương', 'là gì', 'la gi', 'định nghĩa', 'khái niệm',
  'tự học', 'tự làm', 'hướng dẫn', 'cách làm', 'crack', 'download', 'tải về', 'tải miễn phí', 'pdf', 'luận văn',
  'tiểu luận', 'giáo trình', 'bài giảng', 'đề thi', 'wiki', 'cũ', 'thanh lý', 'hình ảnh', 'ảnh đẹp', 'meme',
];

export const norm = (s) => String(s || '').toLowerCase().normalize('NFC').replace(/\s+/g, ' ').trim();
export const junkOf = (term) => JUNK_WORDS.find((w) => new RegExp(`(^|\\s)${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`).test(term));

// range: khoảng ngày (mặc định 30 ngày). Có dữ liệu theo ngày thì lọc đúng khoảng; chưa có (Script cũ) thì dùng bảng tổng 30 ngày.
export function wastedTerms(db, range = 30) {
  const R = toRange(range);
  const daily = !!db.prepare('SELECT 1 FROM search_terms_daily LIMIT 1').get();
  const rows = daily
    ? db.prepare(`SELECT term, campaign_id, MAX(campaign_name) campaign_name, SUM(impressions) impressions, SUM(clicks) clicks,
        SUM(cost) cost, SUM(conversions) conversions FROM search_terms_daily WHERE date BETWEEN ? AND ? GROUP BY term, campaign_id`).all(R.from, R.to)
    : db.prepare(`SELECT term, campaign_id, MAX(campaign_name) campaign_name, SUM(impressions) impressions, SUM(clicks) clicks,
        SUM(cost) cost, SUM(conversions) conversions FROM search_terms GROUP BY term, campaign_id`).all();
  const period = daily ? { from: R.from, to: R.to, days: R.days, daily: true, since: db.prepare('SELECT MIN(date) d FROM search_terms_daily').get().d } : { daily: false, days: 30 };
  const updatedAt = db.prepare('SELECT MAX(updated_at) t FROM search_terms').get().t;
  if (!rows.length) return { cpa: null, terms: [], ngrams: [], queue: queue(db), totalWasted: 0, updatedAt, period };

  const totalCost = rows.reduce((a, r) => a + r.cost, 0);
  const totalConv = rows.reduce((a, r) => a + r.conversions, 0);
  const cpa = totalConv ? totalCost / totalConv : null;
  const avgCpc = rows.reduce((a, r) => a + r.clicks, 0) ? totalCost / rows.reduce((a, r) => a + r.clicks, 0) : 0;
  // Ngưỡng "tốn đủ nhiều": 1.5 × CPA, nếu chưa có chuyển đổi nào thì 10 click
  const costBar = cpa ? cpa * 1.5 : avgCpc * 10;

  const already = new Set(db.prepare('SELECT campaign_id, text, match_type FROM neg_queue').all().map((n) => `${n.campaign_id}|${norm(n.text)}|${n.match_type}`));
  const phraseNegs = db.prepare("SELECT campaign_id, text FROM neg_queue WHERE match_type IN ('PHRASE','BROAD') AND status != 'push_failed'").all();
  const alreadyAny = (campaignId, text) => ['EXACT', 'PHRASE'].some((m) => already.has(`${campaignId}|${norm(text)}|${m}`))
    || phraseNegs.some((n) => n.campaign_id === campaignId && ` ${norm(text)} `.includes(` ${norm(n.text)} `));

  const terms = [];
  for (const r of rows) {
    if (r.conversions > 0) continue;
    const t = norm(r.term);
    const junk = junkOf(t);
    const expensive = r.cost >= costBar && r.clicks >= 3;
    if (!junk && !expensive) continue;
    if (alreadyAny(r.campaign_id, t)) continue;
    terms.push({ ...r, term: t, reason: junk ? `Chứa "${junk}" — thường không có ý định mua` : `${r.clicks} click, tốn ${Math.round(r.cost).toLocaleString('vi-VN')} ₫, 0 chuyển đổi`, junk: !!junk });
  }
  terms.sort((a, b) => b.cost - a.cost);

  // Từ/cụm 2 từ xuất hiện ở nhiều cụm tìm kiếm không ra đơn (và chưa từng ra đơn)
  const grams = new Map();
  for (const r of rows) {
    // Chỉ dùng cụm 2–3 từ: từ đơn tiếng Việt (1 âm tiết) quá mơ hồ, phủ định dễ chặn nhầm khách thật
    const words = norm(r.term).split(' ');
    const set = new Set();
    for (let i = 0; i < words.length - 1; i++) set.add(words[i] + ' ' + words[i + 1]);
    for (let i = 0; i < words.length - 2; i++) set.add(words.slice(i, i + 3).join(' '));
    for (const g of set) {
      const cur = grams.get(g) || { text: g, terms: 0, clicks: 0, cost: 0, conversions: 0, campaigns: new Map() };
      cur.terms++; cur.clicks += r.clicks; cur.cost += r.cost; cur.conversions += r.conversions;
      cur.campaigns.set(r.campaign_id, r.campaign_name);
      grams.set(g, cur);
    }
  }
  // Bỏ các từ xuất hiện ở quá nhiều cụm (thường là từ lõi của ngành, ví dụ "dịch vụ")
  const coreLimit = Math.max(5, rows.length * 0.25);
  const ngrams = [...grams.values()]
    .filter((g) => g.conversions === 0 && g.terms >= 3 && g.terms <= coreLimit && g.cost >= costBar * 0.5)
    .map((g) => ({ ...g, campaigns: [...g.campaigns].map(([id, name]) => ({ id, name })).filter((c) => !alreadyAny(c.id, g.text)) }))
    .filter((g) => g.campaigns.length)
    .sort((a, b) => a.text.split(' ').length - b.text.split(' ').length || b.cost - a.cost);
  // Bỏ cụm dài nếu đã có cụm ngắn hơn nằm trong nó che phủ cùng số lượng tìm kiếm
  const picked = [];
  for (const g of ngrams) {
    if (picked.some((p) => ` ${g.text} `.includes(` ${p.text} `) && p.terms >= g.terms)) continue;
    picked.push(g);
  }
  const topGrams = picked.sort((a, b) => b.cost - a.cost).slice(0, 20);

  return {
    cpa, costBar, updatedAt, period,
    totalWasted: terms.reduce((a, t) => a + t.cost, 0),
    terms: terms.slice(0, 100), ngrams: topGrams, queue: queue(db),
  };
}

function queue(db) {
  return db.prepare('SELECT * FROM neg_queue ORDER BY created_at DESC LIMIT 100').all();
}

export function queueNegatives(db, items) {
  const st = db.prepare(`INSERT OR IGNORE INTO neg_queue (campaign_id, campaign_name, text, match_type, status, created_at) VALUES (?,?,?,?, 'approved', ?)`);
  const retry = db.prepare(`UPDATE neg_queue SET status = 'approved', result = NULL, done_at = NULL, created_at = ? WHERE campaign_id = ? AND text = ? AND match_type = ? AND status IN ('push_failed','rejected')`);
  let n = 0;
  for (const it of items) {
    // Google không nhận ký tự đặc biệt trong từ khóa và tối đa 10 từ / 80 ký tự
    const text = norm(String(it.text || '').replace(/[!@%^*()={}~`<>?\\|,;"[\]+]/g, ' ')).split(' ').slice(0, 10).join(' ').slice(0, 80);
    const mt = ['EXACT', 'PHRASE', 'BROAD'].includes(it.match_type) ? it.match_type : 'EXACT';
    if (!text || !/^\d+$/.test(String(it.campaign_id))) continue;
    const c = st.run(String(it.campaign_id), String(it.campaign_name || '').slice(0, 300), text, mt, Date.now()).changes;
    // Lần trước đẩy lỗi (hoặc đã bỏ qua) → cho duyệt lại để thử đẩy lần nữa
    n += c || retry.run(Date.now(), String(it.campaign_id), text, mt).changes;
  }
  return n;
}
