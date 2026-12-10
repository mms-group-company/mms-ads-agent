// Học ngưỡng click ảo từ kết quả thật: phiên quảng cáo ở mỗi mức điểm có ra khách tiềm năng / đơn chốt không?
// Nếu các phiên điểm cao vẫn ra đơn thật → ngưỡng đang bắt nhầm khách thật (nên nâng ngưỡng).
// Nếu các phiên điểm thấp hơn ngưỡng gần như không bao giờ ra khách → có thể hạ ngưỡng để bắt thêm click ảo.
const DAY = 86400_000;
export const BUCKETS = [[0, 20], [20, 40], [40, 50], [50, 60], [60, 70], [70, 80], [80, 101]];
const MIN_N = 30;      // số phiên tối thiểu mỗi mức điểm để kết luận
const LOW = 0.25;      // tỉ lệ ra khách < 25% mức "sạch" → coi như click ảo

export function fraudLearn(db, threshold, { days = 90, now = Date.now() } = {}) {
  const rows = db.prepare(`SELECT s.fraud_score sc,
      EXISTS (SELECT 1 FROM leads l WHERE l.session_id = s.id AND l.quality IN ('ok','suspect') AND l.status != 'junk') lead,
      EXISTS (SELECT 1 FROM leads l WHERE l.session_id = s.id AND l.status = 'won') won
    FROM sessions s WHERE s.started_at >= ? AND (s.gclid IS NOT NULL OR s.gbraid IS NOT NULL OR s.wbraid IS NOT NULL)`).all(now - days * DAY);
  const buckets = BUCKETS.map(([lo, hi]) => ({ lo, hi: Math.min(hi, 100), n: 0, leads: 0, won: 0 }));
  for (const r of rows) {
    const b = buckets.find((x, i) => r.sc >= x.lo && (r.sc < BUCKETS[i][1]));
    if (!b) continue;
    b.n++; b.leads += r.lead; b.won += r.won;
  }
  for (const b of buckets) b.rate = b.n ? b.leads / b.n : null;
  const clean = buckets[0];
  const base = clean.n >= MIN_N && clean.rate > 0 ? clean.rate : null;
  const out = { days, threshold, sessions: rows.length, buckets, baseRate: base, suggested: null, verdict: 'insufficient', notes: [] };
  // Phiên bị coi là ảo (điểm ≥ ngưỡng) nhưng lại thành đơn chốt
  out.falsePositiveWon = buckets.filter((b) => b.lo >= threshold).reduce((a, b) => a + b.won, 0);
  out.flagged = buckets.filter((b) => b.lo >= threshold).reduce((a, b) => a + b.n, 0);
  if (!base) { out.notes.push(`Chưa đủ dữ liệu: cần ít nhất ${MIN_N} phiên quảng cáo điểm thấp và có khách tiềm năng trong ${days} ngày.`); return out; }
  for (const b of buckets) b.lift = b.rate == null ? null : b.rate / base;
  // Ngưỡng đề xuất: mức điểm thấp nhất mà từ đó trở lên, mọi mức có đủ dữ liệu đều ra khách < 25% mức sạch
  const enough = buckets.filter((b) => b.n >= MIN_N && b.lo >= 40);
  let sug = null;
  for (let i = enough.length - 1; i >= 0; i--) { if (enough[i].rate <= base * LOW) sug = enough[i].lo; else break; }
  if (sug == null) {
    out.verdict = enough.length ? 'no_signal' : 'insufficient';
    out.notes.push(enough.length ? 'Phiên điểm cao vẫn ra khách gần như bình thường — điểm click ảo chưa phân biệt được khách thật ở tài khoản này, giữ ngưỡng và xem lại danh sách IP trước khi chặn.'
      : `Chưa đủ dữ liệu: cần ít nhất ${MIN_N} phiên ở mỗi mức điểm từ 40 trở lên.`);
    return out;
  }
  sug = Math.max(40, Math.min(90, sug));
  out.suggested = sug;
  out.verdict = sug < threshold ? 'can_lower' : sug > threshold ? 'too_strict' : 'ok';
  const pctTxt = (v) => `${Math.round(v * 1000) / 10}%`;
  if (out.verdict === 'ok') out.notes.push(`Ngưỡng ${threshold} khớp với kết quả thật: phiên từ ${threshold} điểm trở lên gần như không ra khách.`);
  if (out.verdict === 'can_lower') {
    const extra = buckets.filter((b) => b.lo >= sug && b.lo < threshold).reduce((a, b) => a + b.n, 0);
    out.notes.push(`Phiên ${sug}–${threshold - 1} điểm cũng gần như không ra khách → hạ ngưỡng xuống ${sug} bắt thêm ~${extra} phiên click ảo.`);
  }
  if (out.verdict === 'too_strict') {
    const fp = buckets.filter((b) => b.lo >= threshold && b.lo < sug);
    out.notes.push(`Phiên ${threshold}–${sug - 1} điểm vẫn ra khách ${pctTxt(fp.reduce((a, b) => a + b.leads, 0) / Math.max(1, fp.reduce((a, b) => a + b.n, 0)))} (mức sạch ${pctTxt(base)}) → đang bắt nhầm khách thật, nên nâng ngưỡng lên ${sug}.`);
  }
  if (out.falsePositiveWon) out.notes.push(`${out.falsePositiveWon} đơn chốt đến từ phiên bị chấm là click ảo — kiểm tra lại các IP đó trước khi chặn.`);
  return out;
}
