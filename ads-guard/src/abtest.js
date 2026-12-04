// Thử nghiệm A/B không cần lập trình: đổi chữ tiêu đề / nút / ưu đãi qua t.js, chia đều khách (cố định theo thiết bị),
// đo tỷ lệ chuyển đổi từng phiên bản, báo bản thắng khi đủ chắc chắn (≥95%), có thể tự áp dụng bản thắng cho mọi khách.
import { config } from './config.js';

const DAY = 86400_000;
const str = (v, n) => (v == null ? null : String(v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n) || null);
export const GOALS = { lead: 'Để lại thông tin hợp lệ (lead)', any: 'Mọi chuyển đổi (form, bấm gọi, Zalo)', call: 'Bấm gọi / Zalo' };
export const MIN_VISITORS = 200, MIN_DAYS = 7, CONFIDENCE = 0.95;

// Hàm phân phối chuẩn (xấp xỉ Abramowitz–Stegun)
function phi(z) {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp(-z * z / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}
// Xác suất phiên bản B tốt hơn A (Bayes, xấp xỉ chuẩn của 2 phân phối Beta)
export function probBetter(a, b) {
  const m = (c, n) => (c + 1) / (n + 2), v = (c, n) => { const x = m(c, n); return x * (1 - x) / (n + 3); };
  const s = Math.sqrt(v(a.conv, a.n) + v(b.conv, b.n));
  return s ? phi((m(b.conv, b.n) - m(a.conv, a.n)) / s) : 0.5;
}

export function validateTest(b) {
  const name = str(b.name, 100); if (!name) throw new Error('Đặt tên thử nghiệm');
  const page = str(b.page, 200) || '*';
  if (page !== '*' && !/^\/[^\s<>"']*\*?$/.test(page)) throw new Error('Trang phải bắt đầu bằng / (ví dụ /dich-vu) hoặc * cho mọi trang');
  const sel = str(b.selector, 200); if (!sel || /[<>{}]/.test(sel)) throw new Error('Nhập vị trí cần đổi chữ (CSS selector, ví dụ h1 hoặc .nut-dang-ky)');
  const vs = (Array.isArray(b.variants) ? b.variants : []).map((v) => str(v, 300)).filter(Boolean).slice(0, 3);
  if (!vs.length) throw new Error('Nhập ít nhất 1 phiên bản mới');
  if (!GOALS[b.goal]) throw new Error('Chọn mục tiêu');
  return { name, page, selector: sel, variants: [null, ...vs], goal: b.goal, auto_winner: b.auto_winner === false ? 0 : 1 };
}

export function makeAbTest({ db, send = null, dashUrl = () => '', onChange = () => {} }) {
  const parse = (t) => ({ ...t, variants: JSON.parse(t.variants || '[null]') });
  const get = (id) => { const t = db.prepare('SELECT * FROM ab_tests WHERE id = ?').get(id); return t ? parse(t) : null; };

  function create(b, now = Date.now()) {
    const v = validateTest(b);
    const r = db.prepare('INSERT INTO ab_tests (name, page, selector, variants, goal, status, auto_winner, created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(v.name, v.page, v.selector, JSON.stringify(v.variants), v.goal, 'running', v.auto_winner, now);
    onChange();
    return get(Number(r.lastInsertRowid));
  }

  function expose(ab, s, now = Date.now()) {
    const ins = db.prepare('INSERT OR IGNORE INTO ab_exposures (test_id, variant, vid, sid, at) VALUES (?,?,?,?,?)');
    for (const [id, v] of Object.entries(ab).slice(0, 10)) {
      const t = db.prepare("SELECT variants FROM ab_tests WHERE id = ? AND status = 'running' AND winner IS NULL").get(Number(id));
      if (!t) continue;
      const n = JSON.parse(t.variants).length, vi = Number(v);
      if (Number.isInteger(vi) && vi >= 0 && vi < n) ins.run(Number(id), vi, s.visitor_id || s.id, s.id, now);
    }
  }

  // Chuyển đổi sau khi xem (cùng thiết bị), trong 30 ngày
  function stats(t) {
    const goal = t.goal === 'lead'
      ? `EXISTS (SELECT 1 FROM leads l WHERE l.visitor_id = e.vid AND l.created_at >= e.at AND l.created_at < e.at + ${30 * DAY} AND l.quality IN ('ok','suspect') AND l.status != 'junk')`
      : `EXISTS (SELECT 1 FROM conversions c WHERE c.visitor_id = e.vid AND c.created_at >= e.at AND c.created_at < e.at + ${30 * DAY} AND c.suspicious = 0
          ${t.goal === 'call' ? "AND (c.name LIKE '%call%' OR c.name LIKE '%zalo%')" : ''})`;
    const rows = db.prepare(`SELECT e.variant v, COUNT(*) n, SUM(${goal}) conv FROM ab_exposures e
      LEFT JOIN sessions s ON s.id = e.sid WHERE e.test_id = ? AND COALESCE(s.fraud_score, 0) < ? GROUP BY e.variant`).all(t.id, config.fraudThreshold);
    const vs = t.variants.map((text, i) => { const r = rows.find((x) => x.v === i) || { n: 0, conv: 0 }; return { i, text, n: r.n, conv: r.conv || 0, rate: r.n ? (r.conv || 0) / r.n : 0 }; });
    for (const v of vs.slice(1)) { v.prob = probBetter(vs[0], v); v.lift = vs[0].rate ? v.rate / vs[0].rate - 1 : null; }
    const days = ((t.ended_at || Date.now()) - t.created_at) / DAY;
    const enough = vs.every((v) => v.n >= MIN_VISITORS) && days >= MIN_DAYS && vs.reduce((a, v) => a + v.conv, 0) >= 10;
    let lead = null;
    const best = vs.slice(1).sort((a, b) => b.prob - a.prob)[0];
    if (best && best.prob >= CONFIDENCE) lead = best.i;
    else if (vs.slice(1).every((v) => v.prob <= 1 - CONFIDENCE)) lead = 0;
    return { variants: vs, days: Math.round(days * 10) / 10, enough, leader: lead,
      verdict: lead === null ? (enough ? 'Chưa có phiên bản nào thắng rõ rệt — các bản gần như ngang nhau.' : `Đang thu thập dữ liệu (cần ≥${MIN_VISITORS} lượt/bản, ≥${MIN_DAYS} ngày).`)
        : `${lead === 0 ? 'Bản gốc' : 'Phiên bản ' + String.fromCharCode(65 + lead)} tốt hơn với độ chắc chắn ≥95%${enough ? '' : ' (chưa đủ số lượng tối thiểu, chờ thêm)'}.` };
  }

  function list() {
    return db.prepare('SELECT * FROM ab_tests ORDER BY (status = \'running\') DESC, id DESC LIMIT 50').all().map((t) => { const p = parse(t); return { ...p, stats: stats(p) }; });
  }

  function update(id, action, b = {}, now = Date.now()) {
    const t = get(id);
    if (!t) throw new Error('Không tìm thấy thử nghiệm');
    if (action === 'pause') db.prepare("UPDATE ab_tests SET status = 'paused' WHERE id = ?").run(id);
    else if (action === 'resume') db.prepare("UPDATE ab_tests SET status = 'running', ended_at = NULL WHERE id = ? AND winner IS NULL").run(id);
    else if (action === 'winner') {
      const w = Number(b.variant);
      if (!Number.isInteger(w) || w < 0 || w >= t.variants.length) throw new Error('Phiên bản không hợp lệ');
      db.prepare("UPDATE ab_tests SET status = 'done', winner = ?, ended_at = ?, note = ? WHERE id = ?").run(w, now, 'Sếp chọn', id);
    } else if (action === 'stop') db.prepare("UPDATE ab_tests SET status = 'stopped', ended_at = ? WHERE id = ?").run(now, id);
    else if (action === 'delete') { db.prepare('DELETE FROM ab_exposures WHERE test_id = ?').run(id); db.prepare('DELETE FROM ab_tests WHERE id = ?').run(id); }
    else throw new Error('Thao tác không hợp lệ');
    onChange();
    return action === 'delete' ? null : get(id);
  }

  // Cho t.js: thử nghiệm đang chạy (chia bản) + đã xong có bản thắng ≠ gốc (áp dụng cho mọi khách)
  function trackerTests() {
    return db.prepare("SELECT * FROM ab_tests WHERE status = 'running' OR (status = 'done' AND winner > 0)").all().map(parse)
      .map((t) => ({ id: t.id, p: t.page, s: t.selector, v: t.variants, ...(t.status === 'done' ? { w: t.winner } : {}) }));
  }

  // Mỗi ngày: thử nghiệm đủ dữ liệu và có bản thắng → tự áp dụng (nếu bật) và báo Telegram
  async function tick(now = Date.now()) {
    const done = [];
    for (const t of db.prepare("SELECT * FROM ab_tests WHERE status = 'running'").all().map(parse)) {
      const s = stats(t);
      if (!s.enough || s.leader === null) continue;
      const name = s.leader === 0 ? 'bản gốc' : `phiên bản ${String.fromCharCode(65 + s.leader)}`;
      const v = s.variants[s.leader];
      if (t.auto_winner) {
        db.prepare("UPDATE ab_tests SET status = 'done', winner = ?, ended_at = ?, note = ? WHERE id = ?").run(s.leader, now, 'Tự chọn bản thắng', t.id);
        onChange();
      } else if (db.prepare('SELECT 1 FROM alerts_sent WHERE key = ?').get(`ab|${t.id}`)) continue;
      else db.prepare('INSERT INTO alerts_sent (key, at) VALUES (?,?)').run(`ab|${t.id}`, now);
      done.push(t.id);
      if (send) {
        const pct = (x) => `${(x * 100).toFixed(1)}%`;
        await send([`🧪 <b>Thử nghiệm A/B "${t.name}": ${name} thắng</b>`,
          ...s.variants.map((x) => `${x.i === s.leader ? '🏆' : '▫️'} ${x.i === 0 ? 'Gốc' : String.fromCharCode(65 + x.i)}: ${pct(x.rate)} (${x.conv}/${x.n})${x.text ? ` — "${String(x.text).slice(0, 60)}"` : ''}`),
          t.auto_winner ? (s.leader === 0 ? 'Đã dừng thử nghiệm, giữ nguyên bản gốc.' : `Đã tự áp dụng "${String(v.text).slice(0, 80)}" cho mọi khách. Nên sửa luôn trên website cho chắc chắn.`) : 'Vào trang Chuyển đổi → A/B để chọn áp dụng.',
          dashUrl() ? `${dashUrl()}/convert#ab` : null].filter(Boolean).join('\n')).catch(() => {});
      }
    }
    return done;
  }

  return { create, expose, stats, list, update, trackerTests, tick, get };
}
