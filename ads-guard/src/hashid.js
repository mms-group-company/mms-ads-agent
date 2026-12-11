// Mã hoá thông tin liên hệ theo chuẩn Google (Enhanced Conversions for Leads, Customer Match):
// chuẩn hoá rồi băm SHA-256 một chiều. Google chỉ nhận chuỗi băm, không nhận email / số điện thoại gốc.
import { createHash } from 'node:crypto';

const sha = (s) => createHash('sha256').update(s, 'utf8').digest('hex');

export function normEmail(e) {
  let s = String(e ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return '';
  const [u, d] = s.split('@');
  if (d === 'gmail.com' || d === 'googlemail.com') s = `${u.split('+')[0].replace(/\./g, '')}@${d}`;
  return s;
}

// Số Việt Nam: 0912345678 / 84912345678 / +84 912 345 678 → +84912345678 (chuẩn E.164)
export function normPhone(p) {
  const raw = String(p ?? '').trim();
  let d = raw.replace(/[^\d]/g, '');
  if (!d) return '';
  if (raw.startsWith('+')) {
    if (d.startsWith('840') && d.length >= 12) d = `84${d.slice(3)}`; // "+84 0912 345 678" → +84912345678
    return d.length >= 8 && d.length <= 15 ? `+${d}` : '';
  }
  if (d.startsWith('840') && d.length >= 12) d = `84${d.slice(3)}`;
  else if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0')) d = `84${d.slice(1)}`;
  else if (d.length === 9) d = `84${d}`; // mất số 0 đầu (kể cả 084…: "849123456")
  return d.length >= 10 && d.length <= 15 ? `+${d}` : '';
}

// → danh sách userIdentifiers của Google Ads API (tối đa 1 email + 1 số điện thoại)
export function userIdentifiers({ email, phone } = {}) {
  const out = [], e = normEmail(email), p = normPhone(phone);
  if (e) out.push({ hashedEmail: sha(e) });
  if (p) out.push({ hashedPhoneNumber: sha(p) });
  return out;
}
