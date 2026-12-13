// Ma trận duyệt thay đổi ngân sách theo cấp (Giai đoạn 3):
//   tăng ngân sách ngày ≤ staffPct%  → nhân viên quảng cáo tự làm (như cũ)
//   tăng > staffPct% và ≤ leadPct%   → cần Trưởng nhóm / Quản lý (hoặc cao hơn) duyệt
//   tăng > leadPct%                  → cần Chủ tịch / chủ tài khoản duyệt
//   (tạm dừng chiến dịch lớn vẫn theo luật cũ: thay đổi lớn cần 2 người khác nhau duyệt — rules.bigReason)
// Lưu ở khóa 'agency.*' → dùng chung cho mọi dự án (cài đặt gốc), đổi 1 chỗ ở Phòng điều hành.
// Duyệt qua web (biết vai trò người bấm) hoặc Telegram (khớp tài khoản Telegram của nhân viên ở trang Nhân viên).
export const MATRIX_DEFAULT = { on: true, staffPct: 10, leadPct: 30 };
export const LEVEL = {
  // client, subscriber: chủ doanh nghiệp (cổng khách hàng, khách tự thuê phần mềm) — tiền của chính họ nên duyệt được mọi cấp
  lead: { label: 'Trưởng nhóm duyệt', roles: ['owner', 'superadmin', 'manager', 'chairman', 'client', 'subscriber'] },
  exec: { label: 'Chủ tịch duyệt', roles: ['owner', 'chairman', 'client', 'subscriber'] },
};

export function readMatrix(settings) {
  try { return { ...MATRIX_DEFAULT, ...JSON.parse(settings?.get?.('agency.approvalMatrix') || '{}') }; } catch { return { ...MATRIX_DEFAULT }; }
}
export function saveMatrix(settings, b = {}) {
  const pct = (v, d) => { const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= 500 ? n : d; };
  const cur = readMatrix(settings);
  const m = { on: b.on === undefined ? cur.on : !!b.on, staffPct: pct(b.staffPct, cur.staffPct), leadPct: pct(b.leadPct, cur.leadPct) };
  if (m.leadPct < m.staffPct) throw new Error('Ngưỡng Chủ tịch duyệt phải lớn hơn hoặc bằng ngưỡng Trưởng nhóm duyệt');
  settings.set({ 'agency.approvalMatrix': JSON.stringify(m) });
  return m;
}

// Cấp duyệt cần cho 1 thay đổi. a: { kind, params: { amount, from } }
export function levelFor(a, m = MATRIX_DEFAULT) {
  if (!m.on) return null;
  if (a.kind === 'budget') {
    const from = Number(a.params?.from) || 0, to = Number(a.params?.amount) || 0;
    if (!(to > from)) return null;
    if (!from) return 'exec'; // chưa biết ngân sách cũ → coi là tăng lớn
    const up = ((to - from) / from) * 100;
    return up > m.leadPct ? 'exec' : up > m.staffPct ? 'lead' : null;
  }
  return null;
}

export const canApprove = (level, role) => !level || !!LEVEL[level]?.roles.includes(role);
export const levelText = (level) => LEVEL[level]?.label || '';
