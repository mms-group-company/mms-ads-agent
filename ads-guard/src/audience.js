// Danh sách khách cho Google Ads (Customer Match): khách đã mua / đang chăm sóc / không mua.
// Mặc định xuất dạng MÃ HÓA SHA-256 theo chuẩn Google → file không chứa SĐT/email đọc được.
import crypto from 'node:crypto';

const DAY = 86400_000;
export const LISTS = {
  won: { label: 'Khách đã mua', where: "status = 'won'", use: 'Loại trừ khỏi quảng cáo tìm khách mới, hoặc làm "khách tương tự" để Google tìm người giống khách mua thật.' },
  open: { label: 'Lead đang chăm sóc (chưa chốt)', where: "status IN ('new','contacted') AND quality IN ('ok','suspect')", use: 'Bám đuổi (remarketing) với ưu đãi để chốt đơn.' },
  spam: { label: 'Người gửi lead rác / click ảo', where: "(quality = 'spam' OR status = 'junk')", use: 'LOẠI TRỪ khỏi mọi chiến dịch (Google Ads → Trình quản lý đối tượng → Danh sách khách hàng) để không trả tiền cho họ nữa.' },
  lost: { label: 'Khách không mua', where: "status = 'lost'", use: 'Loại trừ để không tốn tiền, hoặc chạy ưu đãi khác sau 1–3 tháng.' },
};

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
export function normEmail(e) {
  let v = String(e || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(v)) return null;
  const [u, d] = v.split('@');
  if (d === 'gmail.com' || d === 'googlemail.com') v = u.replace(/\./g, '').replace(/\+.*$/, '') + '@' + d;
  return v;
}
export function e164(p) {
  const d = String(p || '').replace(/[^\d+]/g, '');
  if (/^0\d{9,10}$/.test(d)) return '+84' + d.slice(1);
  if (/^\+\d{8,15}$/.test(d)) return d;
  if (/^84\d{9,10}$/.test(d)) return '+' + d;
  return null;
}
export function makeAudience({ db }) {
  function rows(kind, days) {
    const l = LISTS[kind]; if (!l) throw new Error('Danh sách không hợp lệ');
    return db.prepare(`SELECT phone, email FROM leads WHERE ${l.where} AND created_at >= ? AND (phone IS NOT NULL OR email IS NOT NULL)`).all(Date.now() - days * DAY);
  }

  function csv(kind, { hashed = true, days = 540 } = {}) {
    const seen = new Set(); const out = [['Email', 'Phone']]; // chỉ email + SĐT (tên cần kèm mã bưu chính mới khớp được → không xuất)
    for (const r of rows(kind, days)) {
      const em = normEmail(r.email), ph = e164(r.phone);
      if (!em && !ph) continue;
      const k = (em || '') + '|' + (ph || ''); if (seen.has(k)) continue; seen.add(k);
      const h = (v) => (v ? (hashed ? sha(v.toLowerCase()) : v) : '');
      out.push([h(em), h(ph)]);
    }
    return { count: out.length - 1, text: out.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n') };
  }

  function summary(days = 540) {
    return Object.entries(LISTS).map(([k, l]) => {
      const r = rows(k, days);
      return { key: k, label: l.label, use: l.use, count: r.length, phones: r.filter((x) => e164(x.phone)).length, emails: r.filter((x) => normEmail(x.email)).length };
    });
  }

  return { csv, summary };
}
