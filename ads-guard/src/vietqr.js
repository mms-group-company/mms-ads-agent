// Mã QR chuyển khoản VietQR (chuẩn EMVCo của NAPAS): mọi app ngân hàng Việt Nam quét được, tự điền số tài khoản, số tiền, nội dung.
// Tạo hoàn toàn trên máy chủ, không gọi dịch vụ ngoài.
export const BANKS = {
  '970436': 'Vietcombank', '970415': 'VietinBank', '970418': 'BIDV', '970405': 'Agribank', '970407': 'Techcombank', '970422': 'MB Bank',
  '970416': 'ACB', '970432': 'VPBank', '970423': 'TPBank', '970403': 'Sacombank', '970437': 'HDBank', '970441': 'VIB', '970443': 'SHB',
  '970448': 'OCB', '970426': 'MSB', '970431': 'Eximbank', '970440': 'SeABank', '970429': 'SCB', '970454': 'Viet Capital Bank', '970449': 'LPBank',
  '970425': 'ABBANK', '970409': 'Bac A Bank', '970412': 'PVcomBank', '970428': 'Nam A Bank', '970400': 'Saigonbank', '970427': 'VietABank', '963388': 'Timo', '970458': 'UOB',
};

const tlv = (id, v) => `${id}${String(v.length).padStart(2, '0')}${v}`;
export function crc16(s) {
  let crc = 0xffff;
  for (const b of Buffer.from(s, 'utf8')) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}
// Nội dung chuyển khoản: bỏ dấu, chỉ chữ số + chữ cái + khoảng trắng (ngân hàng hay cắt ký tự lạ)
export const plain = (s, n = 50) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D')
  .replace(/[^A-Za-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

export function vietqrPayload({ bin, account, amount = 0, info = '' }) {
  if (!/^\d{6}$/.test(String(bin))) throw new Error('Chọn ngân hàng');
  if (!/^[0-9A-Za-z]{4,19}$/.test(String(account))) throw new Error('Số tài khoản không hợp lệ');
  const merchant = tlv('00', 'A000000727') + tlv('01', tlv('00', String(bin)) + tlv('01', String(account))) + tlv('02', 'QRIBFTTA');
  let s = tlv('00', '01') + tlv('01', amount > 0 ? '12' : '11') + tlv('38', merchant) + tlv('53', '704');
  if (amount > 0) s += tlv('54', String(Math.round(amount)));
  s += tlv('58', 'VN');
  const msg = plain(info, 50);
  if (msg) s += tlv('62', tlv('08', msg));
  s += '6304';
  return s + crc16(s);
}
