// 7. Tạo quy tắc bằng lời: Sếp gõ "Chiến dịch nào CPA trên 300 nghìn trong 7 ngày thì tạm dừng" → AI đổi thành cài đặt quy tắc.
// AI CHỈ đề xuất thay đổi; Sếp xem bảng "trước → sau" rồi bấm Áp dụng mới lưu (luôn kiểm tra lại bằng validateRules).
// Chỉ gửi câu Sếp gõ + cài đặt quy tắc hiện tại cho AI (không có dữ liệu khách hàng).
import { config } from './config.js';
import { claudeJson } from './ai.js';
import { DEFAULT_RULES, MODES, readRules, validateRules } from './rules.js';

// Ý nghĩa từng ô — vừa để hướng dẫn AI, vừa để hiện tên dễ hiểu trên bảng "trước → sau"
export const FIELDS = {
  cpa: { _: 'CPA cao → tạm dừng chiến dịch', days: 'Số ngày xét (3–30)', maxCpa: 'CPA tối đa, VND (0 = tự lấy hệ số × CPA trung bình)', factor: 'Hệ số × CPA trung bình (1.2–10)' },
  overspend: { _: 'Tiêu vượt ngân sách ngày → tạm dừng đến hết ngày', pct: '% ngân sách ngày (105–300)', accountCap: 'Trần chi tiêu cả tài khoản/ngày, VND (0 = tắt)' },
  fraud: { _: 'Khung giờ / thiết bị nhiều click ảo → giảm giá thầu', days: 'Số ngày xét (7–60)', rate: '% click ảo (15–90)', minClicks: 'Số click tối thiểu (5–1000)', cut: '% giảm giá thầu (10–90)' },
  scale: { _: 'Chiến dịch lãi + hết ngân sách → tăng ngân sách', days: 'Số ngày xét (7–90)', minRoas: 'ROAS tối thiểu (1–50)', step: '% tăng mỗi lần (5–50)', maxBudget: 'Ngân sách ngày tối đa, VND (0 = không giới hạn)' },
  golden: { _: 'Giờ ra lead tốt → tăng giá thầu', days: 'Số ngày xét (14–90)', lift: '% so với trung bình (120–500)', minLeads: 'Số lead tối thiểu (3–1000)', boost: '% tăng giá thầu (5–50)' },
  harvest: { _: 'Cụm từ ra đơn chưa là từ khóa → thêm từ khóa', days: 'Số ngày xét (7–90)', minConv: 'Số chuyển đổi tối thiểu (1–100)', match: 'Kiểu khớp: PHRASE hoặc EXACT' },
  placement: { _: 'Vị trí hiển thị rác → loại trừ', minCost: 'Chi phí tối thiểu, VND (≥ 10000)', minClicks: 'Số click tối thiểu (5–10000)', ctr: '% tỉ lệ nhấp bất thường (2–50)' },
  geo: { _: 'Vùng ngoài khu vực bán hàng → loại trừ', area: 'Khu vực bán hàng (tên tỉnh/thành, cách nhau dấu phẩy)', minCost: 'Chi phí tối thiểu, VND (≥ 10000)' },
  waste: { _: 'Cụm từ tìm kiếm tốn tiền, 0 chuyển đổi → phủ định', minCost: 'Chi phí tối thiểu, VND (≥ 10000)', maxItems: 'Số cụm từ mỗi lần (1–50)' },
  surge: { _: 'Ngắt khẩn cấp: click ảo / chi tiêu tăng đột biến → tạm dừng vài giờ rồi tự bật lại', minutes: 'Số phút xét (30–180)', minBad: 'Số click ảo tối thiểu (5–1000)', rate: '% click ảo (20–95)', spike: 'Gấp bao nhiêu lần mức click ảo thường ngày (1.5–20)', spend: 'Gấp bao nhiêu lần mức chi tiêu trung bình mỗi giờ (0 = không xét, 1.5–20)', hours: 'Số giờ tạm dừng (1–24)' },
  guard: { _: 'Giới hạn an toàn cho chế độ Tự động', stop: 'Dừng mọi thao tác tự động (true/false)', maxPerDay: 'Số thao tác tự động mỗi ngày (0–100)', maxBudgetUp: '% tăng ngân sách tự động tối đa mỗi ngày (0–200)', protect: 'Chiến dịch không cho tự động (tên hoặc ID, cách nhau dấu phẩy)' },
};
const MODE_TXT = Object.entries(MODES).map(([k, v]) => `${k} = ${v}`).join(', ');

const SYSTEM = `Bạn chuyển yêu cầu tiếng Việt của chủ doanh nghiệp thành thay đổi cài đặt "quy tắc tự động Google Ads" của phần mềm Ads Guard.
Chỉ dùng các quy tắc và ô có trong danh sách. Mỗi quy tắc (trừ guard) có thêm ô "mode": ${MODE_TXT}.
Nếu người dùng không nói rõ "tự động làm", đặt mode = suggest (đề xuất, chờ duyệt) để an toàn. Nếu họ muốn tắt quy tắc, đặt mode = off.
Tiền là VND: "300k" / "300 nghìn" = 300000, "1 triệu" / "1tr" = 1000000. Giá trị luôn ghi dạng chuỗi (số không có dấu chấm phẩy ngăn cách).
Nếu yêu cầu có phần KHÔNG làm được bằng các quy tắc này (ví dụ đổi mẫu quảng cáo, nhắn tin cho khách), ghi rõ vào "unsupported" và không bịa ô mới.
"explain": 1–3 câu tiếng Việt, xưng "mình", gọi người dùng là "Sếp", nói quy tắc sẽ làm gì.

Danh sách quy tắc và ô:
${Object.entries(FIELDS).map(([k, f]) => `- ${k}: ${f._}. Ô: ${Object.entries(f).filter(([x]) => x !== '_').map(([x, d]) => `${x} (${d})`).join('; ')}${k === 'guard' ? '' : '; mode'}`).join('\n')}`;

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['changes', 'explain', 'unsupported'],
  properties: {
    changes: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['rule', 'field', 'value'],
      properties: { rule: { type: 'string', enum: Object.keys(DEFAULT_RULES) }, field: { type: 'string' }, value: { type: 'string' } } } },
    explain: { type: 'string' }, unsupported: { type: 'string' },
  },
};

// Biến danh sách thay đổi → bản cài đặt mới (đã kiểm tra) + bảng trước/sau
export function applyChanges(cur, changes) {
  const next = JSON.parse(JSON.stringify(cur)), diff = [], touched = new Set();
  for (const c of changes || []) {
    const def = DEFAULT_RULES[c.rule];
    if (!def) throw new Error(`Không có quy tắc "${c.rule}"`);
    const field = String(c.field);
    if (!(field in def)) throw new Error(`Quy tắc "${FIELDS[c.rule]._}" không có ô "${field}"`);
    let v = String(c.value ?? '').trim();
    if (field === 'mode' && !MODES[v]) throw new Error(`Chế độ "${v}" không hợp lệ`);
    let val = v;
    if (typeof def[field] === 'number') { val = Number(v.replace(/[.,\s](?=\d{3}\b)/g, '')); if (!Number.isFinite(val)) throw new Error(`"${v}" không phải số`); }
    if (typeof def[field] === 'boolean') val = v === 'true';
    if (next[c.rule][field] === val) continue;
    diff.push({ rule: c.rule, ruleLabel: FIELDS[c.rule]._, field, label: field === 'mode' ? 'Chế độ' : FIELDS[c.rule][field], before: cur[c.rule][field], after: val,
      beforeTxt: field === 'mode' ? MODES[cur[c.rule][field]] : cur[c.rule][field], afterTxt: field === 'mode' ? MODES[val] : val });
    next[c.rule][field] = val; touched.add(c.rule);
  }
  // Kiểm tra đúng như khi Sếp lưu bằng tay (ngưỡng, kiểu dữ liệu)
  const valid = validateRules(Object.fromEntries([...touched].map((k) => [k, next[k]])));
  return { patch: valid, diff };
}

export function makeNlRules({ settings, rules, fetchImpl }) {
  async function draft(text) {
    text = String(text || '').trim().slice(0, 1000);
    if (text.length < 5) throw new Error('Sếp gõ yêu cầu dài hơn một chút (ví dụ: "CPA trên 300k trong 7 ngày thì tạm dừng chiến dịch").');
    const cur = readRules(settings);
    const { out } = await claudeJson({ key: config.ai?.apiKey || '', ...(fetchImpl ? { fetchImpl } : {}), system: SYSTEM, schema: SCHEMA, maxTokens: 4000,
      user: `Cài đặt hiện tại (JSON):\n${JSON.stringify(cur)}\n\nYêu cầu của Sếp:\n${text}` });
    let res;
    try { res = applyChanges(cur, out.changes); } catch (e) { return { ok: false, explain: out.explain, unsupported: out.unsupported, error: e.message, changes: [] }; }
    return { ok: res.diff.length > 0, explain: out.explain, unsupported: out.unsupported, diff: res.diff, changes: out.changes };
  }
  // Sếp bấm Áp dụng: kiểm tra lại toàn bộ trên cài đặt mới nhất rồi mới lưu
  function apply(changes) {
    const { patch, diff } = applyChanges(readRules(settings), changes);
    if (!diff.length) throw new Error('Không có gì thay đổi.');
    rules.saveConfig(patch);
    return { diff };
  }
  return { draft, apply };
}
