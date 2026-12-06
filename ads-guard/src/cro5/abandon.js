// 🔁 Bỏ dở form rồi có quay lại không: theo dõi nhóm khách bỏ dở form trong 7 ngày sau — liên hệ luôn bằng cách khác,
// quay lại liên hệ, quay lại nhưng chưa liên hệ, hay không thấy quay lại; theo ô dừng, thiết bị, nguồn quay lại.
// Cửa sổ CỐ ĐỊNH 7 ngày: chỉ lấy người bỏ dở trước (hôm nay − 7 ngày) để ai cũng có đủ 7 ngày (không thấp giả do bị cắt).
// Đếm theo KHÁCH (visitor_id, mỗi người 1 lần — lần bỏ dở đầu tiên trong khoảng), khác "lượt bỏ dở" ở 📈 Chuyển đổi.
// Không khớp theo fingerprint (iPhone cùng đời trùng fingerprint → khớp nhầm người khác). Bỏ khách đã là lead trước lúc bỏ dở.
// Giới hạn đo: cookie _ag_vid bị Safari/iOS cắt còn 1–7 ngày, trình duyệt trong Zalo/Facebook có kho cookie riêng, khách đổi máy;
// lead nhập tay không có visitor_id → "quay lại" là mức tối thiểu. Dòng "trình duyệt theo dõi được" bỏ các trình duyệt đó.
// Chỉ dùng số tổng hợp — không đọc tên, số điện thoại, email, nội dung khách gõ; user_agent chỉ dùng để phân loại, không trả ra.
export const KEY = 'abandon';

export const METRICS = [
  { id: 'abandon_back', g: 'convert', label: 'Khách bỏ dở form quay lại liên hệ (7 ngày)', fmt: 'pct', lower: false, src: 'forms',
    what: 'Trong số khách đã bắt đầu điền form rồi bỏ dở, bao nhiêu người trong 7 ngày sau quay lại (lượt khác) để lại thông tin hợp lệ hoặc bấm gọi/Zalo',
    formula: 'Khách bỏ dở quay lại liên hệ trong 7 ngày ÷ Khách bỏ dở (chỉ người bỏ dở đã qua ≥ 7 ngày, chưa từng là lead; không tính người liên hệ ngay trong lượt đó)',
    good: 'Theo dõi xu hướng giữa các tháng; đây là mức tối thiểu (iPhone, Zalo/Facebook, đổi máy có thể không nhận ra)',
    improve: '🔬 → Bỏ dở form rồi có quay lại không' },
];
export const NEED = {}; // 'forms' đã có câu báo thiếu trong kpi.js
export const NO_SIGNAL = ['abandon_back']; // tuần gần nhất luôn rỗng (chưa qua 7 ngày)

const DAY = 86400_000, W = 7 * DAY, LIMIT = 3000;
// Liên hệ không qua form: bấm gọi / Zalo / Messenger / nút nổi (chỉ có dòng conversions, không tạo lead) + cuộc gọi tổng đài
const CONTACT = "'call_click','zalo_click','messenger_click','widget_call','widget_zalo','call_tracked'";
// Trình duyệt cắt cookie (Safari / mọi trình duyệt trên iOS) hoặc có kho cookie riêng (trong app Zalo, Facebook, Instagram, Line)
export const WEAK_TRACK = /iPhone|iPad|iPod|Macintosh.*Version\/[\d.]+.*Safari|Zalo|FBAN|FBAV|FB_IAB|Instagram|Line\//i;
const GROUPS = ['same', 'back_lead', 'back_nolead', 'gone'];
const SRC = { ads: 'Quảng cáo Google', organic: 'Tìm kiếm tự nhiên', social: 'Mạng xã hội', referral: 'Website khác', direct: 'Gõ trực tiếp / không rõ' };
const DEV = { mobile: 'Điện thoại', desktop: 'Máy tính' };
const NOTE = 'Chỉ nhận ra khách quay lại trên cùng máy và cùng trình duyệt. iPhone/Safari (cookie có thể chỉ giữ 1–7 ngày), mở web trong Zalo/Facebook, hay đổi sang máy khác sẽ bị tính là "không thấy quay lại" — tỉ lệ quay lại thật cao hơn số này. Xem dòng "Trình duyệt theo dõi được" để có số chắc hơn.';
const nf = (v, d = 0) => new Intl.NumberFormat('vi-VN', { maximumFractionDigits: d }).format(v);
const pc = (v) => (v == null ? '–' : `${nf(v * 100, v < 0.1 ? 1 : 0)}%`);
const htm = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); // bản tin Telegram dùng HTML
const vnDay = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
// Tên ô dễ hiểu cho chủ doanh nghiệp: t.js ghi nhãn ô hoặc thuộc tính name của ô trên web (vd "phone", "ho_ten", "your-email", "tel-123")
// → chuẩn hóa (chữ thường, bỏ dấu, bỏ ký tự không phải chữ/số, bỏ tiền tố "your" và số cuối) rồi tra bảng; không khớp thì giữ nguyên.
// public/cro5/abandon.js có BẢN SAO của bảng này (trình duyệt không import được) — sửa ở đây thì sửa cả bên đó.
export const FIELD_NAMES = {
  'Số điện thoại': ['phone', 'sdt', 'sodienthoai', 'dienthoai', 'tel', 'mobile', 'phonenumber', 'sodt', 'didong'],
  'Họ tên': ['name', 'hoten', 'fullname', 'ten'],
  Email: ['email', 'mail'],
  'Lời nhắn': ['note', 'message', 'noidung', 'ghichu', 'loinhan', 'textarea'],
  'Địa chỉ': ['address', 'diachi'],
  'Dịch vụ': ['service', 'dichvu'],
};
const FIELD_KEY = new Map(Object.entries(FIELD_NAMES).flatMap(([label, ks]) => ks.map((k) => [k, label])));
const fieldNorm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase()
  .replace(/[^a-z0-9]/g, '').replace(/^your/, '').replace(/\d+$/, '');
export function fieldLabel(s) { return FIELD_KEY.get(fieldNorm(s)) || String(s ?? ''); }
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// Phân loại nguồn của một lượt vào (cùng quy tắc với mục 15 "Nguồn truy cập" trong cvr.js): { ad, um, ref, us }
export function srcKind(x) {
  if (x.ad || /cpc|ppc|paid/i.test(x.um || '')) return 'ads';
  const r = `${x.ref || ''} ${x.us || ''}`;
  if (/facebook|fb\.|instagram|zalo|tiktok|youtube|threads/i.test(r)) return 'social';
  if (/google\.|bing\.|coccoc|yahoo|duckduckgo/i.test(r)) return 'organic';
  return x.ref ? 'referral' : 'direct';
}

// Dùng chung cho run() và values() (KPI trùng định nghĩa nhóm back_lead của báo cáo); ghi nhớ theo (ctx, khoảng ngày, phút)
const memo = new WeakMap();
export function abandonOf(ctx, R) {
  const k = `${R.since}|${R.until}|${Math.floor(ctx.now() / 60000)}`;
  let m = memo.get(ctx);
  if (!m) memo.set(ctx, (m = new Map()));
  if (!m.has(k)) { if (m.size > 16) m.clear(); m.set(k, compute(ctx, R)); }
  return m.get(k);
}

function compute(ctx, R) {
  const { db, config, LEAD_OK, div } = ctx, now = ctx.now();
  const cut = Math.min(R.until + 1, now - W);
  if (cut <= R.since) return { ready: false, reason: 'recent', n: 0, effDays: 0, windowDays: 7 };
  const effDays = Math.max(0, (cut - R.since) / DAY);
  // Nhóm theo dõi: mỗi khách lấy lần bỏ dở đầu tiên trong khoảng (SQLite lấy sid/fld/dev/ua từ đúng dòng có MIN(at)),
  // bỏ bot / click ảo, bỏ khách đã có lead hợp lệ trước lúc bỏ dở; 3.000 khách gần nhất.
  // Một câu SQL, mọi truy vấn con đi theo index (leads/conversions theo visitor_id, leads theo session_id, sessions theo visitor_id).
  // "Liên hệ luôn trong lượt đó" qua conversions: tìm theo (visitor_id, session_id) vì bảng conversions không có index theo session_id
  // (conversions.visitor_id ghi cùng cookie với lượt vào nên trùng với sessions.visitor_id).
  const rows = db.prepare(`SELECT y.*, r.gclid, r.gbraid, r.wbraid, r.referrer ref, r.utm_source us, r.utm_medium um FROM (
      SELECT x.vid, x.dev, x.ua, x.sid, x.fld, x.at,
        (EXISTS (SELECT 1 FROM leads l WHERE l.session_id = x.sid AND l.${LEAD_OK})
          OR EXISTS (SELECT 1 FROM conversions c WHERE c.visitor_id = x.vid AND c.session_id = x.sid AND c.suspicious = 0 AND c.name IN (${CONTACT}))) same,
        (SELECT MIN(l.created_at) FROM leads l WHERE l.visitor_id = x.vid AND COALESCE(l.session_id, '') != x.sid AND l.created_at > x.at AND l.created_at <= x.at + ${W} AND l.${LEAD_OK}) tl,
        (SELECT MIN(c.created_at) FROM conversions c WHERE c.visitor_id = x.vid AND COALESCE(c.session_id, '') != x.sid AND c.created_at > x.at AND c.created_at <= x.at + ${W}
          AND c.suspicious = 0 AND c.name IN (${CONTACT})) tc,
        (SELECT b.id FROM sessions b WHERE b.visitor_id = x.vid AND b.id != x.sid AND b.started_at > x.at AND b.started_at <= x.at + ${W} AND b.webdriver = 0 ORDER BY b.started_at LIMIT 1) rid
      FROM (SELECT s.visitor_id vid, s.device dev, s.user_agent ua, e.sid sid, e.field fld, MIN(e.at) at
          FROM page_events e JOIN sessions s ON s.id = e.sid
          WHERE e.name = 'form_abandon' AND e.at >= ? AND e.at < ? AND s.webdriver = 0 AND s.fraud_score < ? AND s.visitor_id IS NOT NULL
          GROUP BY s.visitor_id) x
      WHERE NOT EXISTS (SELECT 1 FROM leads p WHERE p.visitor_id = x.vid AND p.created_at < x.at AND p.${LEAD_OK})
      ORDER BY x.at DESC LIMIT ${LIMIT}) y
    LEFT JOIN sessions r ON r.id = y.rid`).all(R.since, cut, config.fraudThreshold);

  // Xếp mỗi khách vào đúng 1 nhóm, theo thứ tự: liên hệ luôn → quay lại & liên hệ → quay lại chưa liên hệ → không thấy quay lại
  const xs = rows.map((x) => {
    const t = [x.tl, x.tc].filter((v) => v != null), g = x.same ? 'same' : t.length ? 'back_lead' : x.rid ? 'back_nolead' : 'gone';
    return { g, at: x.at, fld: String(x.fld || '').trim() || '(không rõ)', dev: x.dev, track: !WEAK_TRACK.test(x.ua || ''),
      days: g === 'back_lead' ? (Math.min(...t) - x.at) / DAY : null,
      src: (g === 'back_lead' || g === 'back_nolead') && x.rid ? srcKind({ ad: x.gclid || x.gbraid || x.wbraid, um: x.um, ref: x.ref, us: x.us }) : null };
  });
  const n = xs.length;
  const stat = (ys) => ({ n: ys.length, gone: div(ys.filter((y) => y.g === 'gone').length, ys.length), rescue: div(ys.filter((y) => y.g === 'back_lead').length, ys.length) });
  const groups = Object.fromEntries(GROUPS.map((g) => { const c = xs.filter((y) => y.g === g).length; return [g, { n: c, share: div(c, n) }]; }));
  const rescue = div(groups.back_lead.n, n);
  const md = median(xs.filter((y) => y.g === 'back_lead').map((y) => y.days));
  // Nguồn của lượt quay lại đầu tiên (cả 2 nhóm quay lại)
  const sm = new Map();
  for (const y of xs) if (y.src) sm.set(y.src, (sm.get(y.src) || 0) + 1);
  const back = groups.back_lead.n + groups.back_nolead.n;
  const sources = [...sm].map(([key, c]) => ({ key, name: SRC[key], n: c, share: div(c, back) })).sort((a, b) => b.n - a.n);
  // Theo ô dừng (≥ 5 khách, 8 ô nhiều nhất) và theo thiết bị
  const fm = new Map();
  for (const y of xs) { if (!fm.has(y.fld)) fm.set(y.fld, []); fm.get(y.fld).push(y); }
  const fields = [...fm].filter(([, ys]) => ys.length >= 5).map(([field, ys]) => ({ field, ...stat(ys) })).sort((a, b) => b.n - a.n).slice(0, 8);
  const devices = Object.keys(DEV).map((key) => ({ key, name: DEV[key], ...stat(xs.filter((y) => y.dev === key)) })).filter((d) => d.n);
  // Số chắc hơn: chỉ trình duyệt giữ được cookie (không iPhone/Safari, không trong app Zalo/Facebook)
  const reliable = stat(xs.filter((y) => y.track));
  const basis = reliable.n >= 30 ? { ...reliable, kind: 'reliable' } : { n, gone: groups.gone.share, rescue, kind: 'all' };
  const capped = n >= LIMIT, minAt = n ? Math.min(...xs.map((y) => y.at)) : cut;
  // Số ngày nhóm khách thật sự phủ (khi chạm giới hạn 3.000 khách thì chỉ phủ từ lần bỏ dở cũ nhất được lấy)
  const span = capped ? Math.max(1 / 24, (cut - minAt) / DAY) : effDays;

  const advice = [];
  if (basis.rescue >= 0.2 && sources[0]?.key === 'ads') advice.push('Khách bỏ dở thường quay lại bằng cách bấm quảng cáo lần nữa (trả tiền 2 lần): bật remarketing 7–14 ngày cho người đã vào trang có form và giữ chiến dịch tên thương hiệu');
  else if (basis.rescue >= 0.2 && ['organic', 'direct'].includes(sources[0]?.key)) advice.push('Nhiều khách tự quay lại (tìm tên / gõ địa chỉ) để liên hệ — khách cần thời gian cân nhắc; ưu tiên nội dung tạo tin tưởng (giá, ca thực tế) hơn là cắt bớt form');
  if (basis.gone >= 0.7) advice.push('Đa số khách bỏ dở không quay lại: rút form còn Tên + SĐT, thêm nút Gọi/Zalo ngay cạnh form, xem ô hay bị bỏ ở bảng bên dưới');
  advice.push(NOTE); // luôn là phần tử cuối

  return { ready: n >= 30, n, effDays, span, windowDays: 7, from: R.from || vnDay(R.since), to: vnDay(cut - 1), capped,
    groups, rescue, medianDays: md == null ? null : Math.round(md * 10) / 10, sources, fields, devices, reliable, basis, advice };
}

export function values(ctx, R) {
  // Một câu SQL đi theo index → tính cả trong chuỗi 8 tuần (light); tuần chưa qua 7 ngày tự trả null
  const d = abandonOf(ctx, R);
  return { abandon_back: d.n >= 20 ? d.groups.back_lead.n / d.n : null };
}

export function run(ctx, env) {
  const { R } = env, d = abandonOf(ctx, R), { span, ...data } = d;
  const opportunities = [];
  // Hệ số 10% là giả định thận trọng (cùng kiểu các cơ hội depth / assist); KHÔNG dùng chênh lệch giữa thiết bị hay giữa các ô
  // (máy tính "quay lại" cao hơn phần lớn vì đo được tốt hơn; khách dừng ở ô cuối vốn đã gần xong)
  if (d.ready && d.effDays >= 7 && d.basis.gone >= 0.5) {
    opportunities.push({ kind: 'abandon', title: 'Giữ khách bỏ dở form',
      detail: `${ctx.pc(d.basis.gone)} khách bắt đầu điền form rồi bỏ đi và không thấy quay lại liên hệ trong 7 ngày (dừng nhiều nhất ở ô "${fieldLabel(d.fields[0]?.field || '(không rõ)')}").`,
      // nhóm khách chỉ phủ `span` ngày của kỳ R → quy về cả kỳ (add() sẽ quy tiếp về / tháng)
      extra: d.n * d.basis.gone * 0.1 * ((R.days || d.effDays) / span),
      how: 'Rút form còn Tên + SĐT, thêm nút Gọi/Zalo ngay cạnh form (📈 Chuyển đổi → Nút liên hệ); trong Google Ads tạo đối tượng remarketing "người đã vào trang có form" 7–14 ngày (cần thẻ Google Ads/GA4 trên web).',
      link: '/convert#pheu' });
  }
  return { ...data, opportunities };
}

// Bản tin thứ Hai: 1 dòng khi đủ dữ liệu; chỉ kèm việc nên làm khi cơ hội này chưa nằm trong "3 việc nên làm tuần này"
export function weekly(d, rp) {
  if (!d?.ready || !d.groups) return null;
  let s = `🔁 Khách bỏ dở form: ${pc(d.rescue)} quay lại liên hệ trong 7 ngày, ${pc(d.groups.gone.share)} không thấy quay lại (${nf(d.n)} khách; mức tối thiểu vì iPhone/Zalo/Facebook có thể không nhận ra).`;
  const listed = (rp?.opportunities || []).slice(0, 3).some((o) => o.kind === 'abandon');
  if (d.basis?.gone >= 0.5 && !listed) s += ` Nên rút form còn Tên + SĐT, thêm nút Gọi/Zalo cạnh form${d.fields?.[0] ? ` (hay dừng ở ô "${htm(fieldLabel(d.fields[0].field))}")` : ''}.`;
  return s;
}
