// Theo dõi cuộc gọi: mỗi nguồn (hoặc mỗi lượt click quảng cáo) hiện 1 số điện thoại riêng trên website (t.js tự đổi số),
// tổng đài (Stringee, CMC, VNPT, Viettel, FPT…) báo cuộc gọi về webhook → biết cuộc gọi đến từ nguồn / từ khóa nào,
// tạo lead, đẩy chuyển đổi về Google Ads. Cuộc gọi nhỡ → báo ngay để gọi lại. Cần thuê số ảo của nhà cung cấp tổng đài.
import { toRange } from './range.js';
import crypto from 'node:crypto';
import { normalizePhone } from './leads.js';

const MIN = 60_000, DAY = 86400_000;
export const SOURCES = { ads: 'Quảng cáo Google', social: 'Mạng xã hội', organic: 'Tìm kiếm tự nhiên', direct: 'Truy cập trực tiếp / khác' };
export const DEFAULT_CALLS = { mode: 'off', provider: 'other', main: '', src: { ads: '', social: '', organic: '', direct: '' }, pool: [], leaseMin: 30, minTalk: 20, key: '' };

// Hướng dẫn cài theo nhà cung cấp tổng đài. Mọi hãng đều dùng chung 1 địa chỉ webhook — hệ thống tự đọc tên trường của từng hãng.
export const PROVIDERS = [
  { key: 'stringee', name: 'Stringee', steps: [
    'Vào Stringee → Dự án → Số điện thoại: mua / gắn số ảo cho từng nguồn (hoặc dải số).',
    'Dự án → Cấu hình → <b>Event URL</b> (địa chỉ nhận sự kiện cuộc gọi): dán địa chỉ webhook bên dưới, phương thức POST.',
    'Stringee gửi nhiều sự kiện cho 1 cuộc gọi (đổ chuông, nghe máy, kết thúc). Hệ thống chỉ ghi sự kiện <b>kết thúc</b> (call_status = ended), các sự kiện khác tự bỏ qua.',
    'Gọi thử 1 cuộc vào số ảo → xem mục "Dữ liệu tổng đài gửi gần nhất" bên dưới.'] },
  { key: 'omicall', name: 'OMICall', steps: [
    'Vào OMICall → Doanh nghiệp → Tích hợp → <b>Webhook</b> → Thêm mới, loại <b>Cuộc gọi</b> (lịch sử cuộc gọi).',
    'Dán địa chỉ webhook bên dưới (OMICall chỉ nhận địa chỉ https).',
    'Bật gửi cả cuộc gọi <b>gọi ra</b>: khi sale gọi lại khách gọi nhỡ, hệ thống tự đánh dấu "đã gọi lại".',
    'Gọi thử 1 cuộc → xem mục "Dữ liệu tổng đài gửi gần nhất" bên dưới.'] },
  { key: 'pbx', name: 'Tổng đài IP (Asterisk, FreePBX, Issabel, Yeastar, Grandstream…)', steps: [
    'Tổng đài IP do CMC, VNPT, Viettel, FPT… lắp đặt thường chạy Asterisk / FreePBX / Issabel. Nhờ kỹ thuật bên lắp đặt bật <b>gửi CDR qua HTTP</b> (webhook / URL callback khi kết thúc cuộc gọi).',
    'Dán địa chỉ webhook bên dưới. Các trường CDR chuẩn được đọc sẵn: uniqueid, src, dst, calldate, billsec, disposition, recordingfile.',
    'Với Yeastar / Grandstream: bật API → Event "Call End" (NewCdr) → địa chỉ bên dưới.',
    'Gọi thử 1 cuộc → xem mục "Dữ liệu tổng đài gửi gần nhất" bên dưới.'] },
  { key: 'other', name: 'Nhà cung cấp khác', steps: [
    'Hỏi nhà cung cấp tổng đài: "Có gửi webhook (URL callback) khi kết thúc cuộc gọi không?" — hầu hết tổng đài đám mây đều có.',
    'Dán địa chỉ webhook bên dưới. Tổng đài có thể gửi JSON, form hoặc GET đều được.',
    'Gọi thử 1 cuộc → xem mục "Dữ liệu tổng đài gửi gần nhất": nếu hệ thống không đọc được số gọi / thời lượng, gửi nội dung đó cho MMS để thêm tên trường.'] },
];
const PROVIDER_KEYS = PROVIDERS.map((x) => x.key);

const phone = (v) => { const p = normalizePhone(String(v || '').trim()); return p && /^(\+?\d{8,13}|1[89]00\d{4,6})$/.test(p) ? p : null; };

export function readCalls(settings) {
  let s = {};
  try { s = JSON.parse(settings.get('calls') || '{}'); } catch { /* mặc định */ }
  return { ...DEFAULT_CALLS, ...s, src: { ...DEFAULT_CALLS.src, ...(s.src || {}) }, pool: Array.isArray(s.pool) ? s.pool : [] };
}

export function validateCalls(b, cur) {
  const o = { ...cur, src: { ...cur.src } };
  const num = (v, name) => { if (!v) return ''; const p = phone(v); if (!p) throw new Error(`${name}: số "${v}" không hợp lệ`); return p; };
  if (b.mode !== undefined) { if (!['off', 'source', 'session'].includes(b.mode)) throw new Error('Chế độ không hợp lệ'); o.mode = b.mode; }
  if (b.provider !== undefined) { if (!PROVIDER_KEYS.includes(b.provider)) throw new Error('Nhà cung cấp không hợp lệ'); o.provider = b.provider; }
  if (b.main !== undefined) o.main = num(b.main, 'Số chính');
  if (b.src) for (const k of Object.keys(SOURCES)) if (b.src[k] !== undefined) o.src[k] = num(b.src[k], SOURCES[k]);
  if (b.pool !== undefined) {
    const list = (Array.isArray(b.pool) ? b.pool : String(b.pool).split(/[\s,;]+/)).map((x) => String(x).trim()).filter(Boolean);
    if (list.length > 100) throw new Error('Tối đa 100 số');
    o.pool = [...new Set(list.map((x) => num(x, 'Dải số')))];
  }
  for (const [k, lo, hi, name] of [['leaseMin', 10, 240, 'Thời gian giữ số'], ['minTalk', 0, 600, 'Thời lượng tối thiểu']]) {
    if (b[k] === undefined) continue;
    const n = Number(b[k]); if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(`${name} phải từ ${lo} đến ${hi}`); o[k] = n;
  }
  if (o.mode !== 'off' && !o.main) throw new Error('Nhập số điện thoại chính đang hiện trên website');
  if (o.mode === 'session' && o.pool.length < 3) throw new Error('Chế độ theo từng lượt click cần ít nhất 3 số trong dải số');
  if (o.mode === 'source' && !Object.values(o.src).some(Boolean)) throw new Error('Nhập ít nhất 1 số cho 1 nguồn');
  if (!o.key) o.key = crypto.randomBytes(18).toString('base64url');
  return o;
}

// Đọc dữ liệu tổng đài gửi về (mỗi hãng đặt tên trường khác nhau)
// (Stringee: from/to là object {number, alias}, answerDuration, call_status; OMICall / tổng đài đám mây: transaction_id, source_number,
//  destination_number, bill_sec, direction; Asterisk / FreePBX CDR: uniqueid, src, dst, billsec, disposition, calldate)
const FIELDS = {
  id: ['call_id', 'callid', 'callId', 'uuid', 'uniqueid', 'transaction_id', 'transactionId', 'tranId', 'id', 'call_uuid', 'linkedid'],
  caller: ['caller', 'from', 'from_number', 'callerNumber', 'caller_number', 'source_number', 'sourceNumber', 'src', 'customer_number', 'customer_phone', 'phone', 'phone_number', 'cid_num', 'callerid', 'ani'],
  called: ['called', 'to', 'to_number', 'callee', 'did', 'hotline', 'hotline_number', 'destination_number', 'destinationNumber', 'dst', 'called_number', 'dnis'],
  duration: ['billsec', 'bill_sec', 'billSec', 'billDuration', 'talk_time', 'talkTime', 'talk_duration', 'answerDuration', 'answer_duration', 'answered_duration', 'duration', 'call_duration'],
  status: ['status', 'disposition', 'call_status', 'callStatus', 'state', 'result'],
  recording: ['recording_url', 'record_url', 'recording', 'record_file', 'recordingUrl', 'recording_file', 'recordingfile'],
  started: ['start_time', 'started_at', 'startTime', 'start', 'start_stamp', 'calldate', 'call_date', 'time_start', 'created_date', 'time', 'timestamp', 'timestamp_ms', 'created_at'],
  direction: ['direction', 'call_direction', 'callDirection', 'call_type', 'calltype', 'type'],
};
// Sự kiện giữa cuộc gọi (đổ chuông, đã nghe máy…) — chờ sự kiện kết thúc mới ghi
const MIDCALL = /^(created|started|start|ringing|ring|calling|dialing|dial|trying|progress|in.?progress|early|bridged?|connected|answered|answer|up|agentanswered|newchannel)$/;
export function parseCallEvent(body) {
  const flat = { ...(body && typeof body.data === 'object' ? body.data : {}), ...(body && typeof body.call === 'object' ? body.call : {}), ...body };
  const pick = (k) => { for (const f of FIELDS[k]) if (flat[f] !== undefined && flat[f] !== null && flat[f] !== '') return flat[f]; return null; };
  const pickPhone = (k) => { const v = pick(k); return typeof v === 'object' && v ? phone(v.number || v.alias || '') : phone(v); };
  const t = pick('started');
  let started = null;
  if (t != null) { const n = Number(t); started = Number.isFinite(n) ? (n < 1e12 ? n * 1000 : n) : Date.parse(String(t).replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(String(t)) ? '' : '+07:00')); }
  const status = String(pick('status') || '').toLowerCase();
  const duration = Math.max(0, Math.round(Number(pick('duration')) || 0));
  const dir = String(pick('direction') || '').toLowerCase();
  return {
    direction: /out|goi.?ra|gọi ra|callout|^ob$/.test(dir) ? 'out' : 'in',
    midcall: MIDCALL.test(status.replace(/[\s_-]+/g, '')) && duration === 0,
    ext_id: pick('id') != null ? String(pick('id')).slice(0, 100) : null, caller: pickPhone('caller'), called: pickPhone('called'),
    duration, status: status.slice(0, 40), recording: /^https?:\/\//.test(String(pick('recording') || '')) ? String(pick('recording')).slice(0, 500) : null,
    started_at: Number.isFinite(started) ? started : null,
    missed: /miss|no.?answer|noanswer|busy|cancel|fail|unanswer|nhỡ|nho/.test(status) || (duration === 0 && !/answer|complete|success/.test(status)),
  };
}

export function makeCalls({ db, settings, leads }) {
  const cfg = () => readCalls(settings);

  function trackerNumbers() {
    const c = cfg();
    if (c.mode === 'off' || !c.main) return null;
    return { main: c.main, src: c.mode === 'source' ? c.src : { ...c.src }, sess: c.mode === 'session' };
  }

  // Giữ 1 số trong dải cho lượt click quảng cáo (số lâu nhất chưa dùng)
  function lease(sid, gclid, now = Date.now()) {
    const c = cfg();
    if (c.mode !== 'session' || !c.pool.length || !sid) return null;
    const mine = db.prepare('SELECT number FROM number_leases WHERE sid = ? AND at > ? ORDER BY at DESC LIMIT 1').get(String(sid).slice(0, 64), now - c.leaseMin * MIN);
    if (mine && c.pool.includes(mine.number)) return mine.number;
    const last = new Map(db.prepare('SELECT number, MAX(at) t FROM number_leases GROUP BY number').all().map((r) => [r.number, r.t]));
    const n = [...c.pool].sort((a, b) => (last.get(a) || 0) - (last.get(b) || 0))[0];
    db.prepare('INSERT INTO number_leases (number, sid, gclid, source, at) VALUES (?,?,?,?,?)').run(n, String(sid).slice(0, 64), gclid ? String(gclid).slice(0, 200) : null, 'ads', now);
    return n;
  }

  // Lưu lần tổng đài gửi gần nhất (để kiểm tra cài đặt): nội dung gốc rút gọn + hệ thống đọc được gì
  function remember(body, e, result) {
    let raw = ''; try { raw = JSON.stringify(body || {}).slice(0, 1500); } catch { /* bỏ qua */ }
    const read = e ? { caller: e.caller, called: e.called, duration: e.duration, status: e.status, direction: e.direction, started_at: e.started_at, ext_id: e.ext_id, recording: !!e.recording } : null;
    try { settings.set({ _callLast: JSON.stringify({ at: Date.now(), raw, read, result }) }); } catch { /* bỏ qua */ }
  }

  function webhook(body, now = Date.now()) {
    let e = null;
    try {
      e = parseCallEvent(body || {});
      const r = record(e, now);
      remember(body, e, r.ignored ? 'Bỏ qua: sự kiện giữa cuộc gọi (chờ sự kiện kết thúc)' : r.duplicate ? 'Bỏ qua: cuộc gọi đã ghi' : r.direction === 'out' ? 'Đã ghi cuộc gọi ra' : r.missed ? 'Đã ghi cuộc gọi nhỡ' : 'Đã ghi cuộc gọi');
      return r;
    } catch (err) { remember(body, e, 'Lỗi: ' + err.message); throw err; }
  }

  // Gọi ra (sale gọi lại) hoặc khách tự gọi lại được → đánh dấu các cuộc gọi nhỡ trước đó của số này là đã xử lý
  function closeMissed(number, at, by) {
    if (!number) return 0;
    return Number(db.prepare(`UPDATE calls SET callback_at = ?, callback_by = ? WHERE caller = ? AND status = 'missed' AND COALESCE(direction, 'in') = 'in'
      AND callback_at IS NULL AND started_at < ? AND started_at > ?`).run(at, by, number, at, at - 7 * DAY).changes);
  }

  function record(e, now) {
    const c = cfg();
    if (e.midcall) return { ok: true, ignored: 'midcall' };
    if (!e.caller && !e.called) throw new Error('Không đọc được số gọi / số nhận');
    // Tổng đài không gửi mã cuộc gọi → tự tạo mã từ số gọi + số nhận + giờ bắt đầu + thời lượng (tổng đài gửi lại không tạo 2 lead)
    if (!e.ext_id && e.started_at) e.ext_id = 'h:' + crypto.createHash('sha256').update([e.caller, e.called, e.started_at, e.duration].join('|')).digest('hex').slice(0, 32);
    if (e.ext_id && db.prepare('SELECT 1 FROM calls WHERE ext_id = ?').get(e.ext_id)) return { ok: true, duplicate: true };
    const started = e.started_at || now;
    if (e.direction === 'out') {
      // Cuộc gọi ra: số khách là số nhận. Không tạo lead / chuyển đổi.
      const st = e.duration > 0 && !e.missed ? 'answered' : 'missed';
      db.prepare(`INSERT INTO calls (ext_id, caller, called, started_at, duration, status, recording, direction, created_at) VALUES (?,?,?,?,?,?,?,?,?)`)
        .run(e.ext_id, e.caller, e.called, started, e.duration, st, e.recording, 'out', now);
      return { ok: true, direction: 'out', closed: closeMissed(e.called, started, 'out') };
    }
    let source = null, sid = null, gclid = null;
    if (e.called && c.pool.includes(e.called)) {
      const l = db.prepare('SELECT * FROM number_leases WHERE number = ? AND at <= ? AND at >= ? ORDER BY at DESC LIMIT 1').get(e.called, started + MIN, started - (c.leaseMin + 60) * MIN);
      if (l) { sid = l.sid; gclid = l.gclid; }
      source = 'ads';
    } else if (e.called) {
      source = Object.keys(c.src).find((k) => c.src[k] && c.src[k] === e.called) || (e.called === c.main ? 'main' : null);
    }
    const s = sid ? db.prepare('SELECT * FROM sessions WHERE id = ?').get(sid) : null;
    const answered = !e.missed && e.duration >= c.minTalk;
    let leadId = null, convId = null;
    if (e.caller && (answered || e.missed)) {
      if (answered && gclid) {
        convId = Number(db.prepare(`INSERT INTO conversions (session_id, visitor_id, ip, name, value, currency, gclid, page_url, meta, created_at, suspicious)
          VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(sid, s?.visitor_id || null, s?.ip || null, 'call_tracked', 0, 'VND', gclid, s?.landing_url || null,
          JSON.stringify({ duration: e.duration }), started, s && s.fraud_score >= 70 ? 1 : 0).lastInsertRowid);
      }
      const r = leads.insert({
        conv_id: convId, session_id: sid, visitor_id: s?.visitor_id, ip: s?.ip, fingerprint: s?.fingerprint, phone: e.caller, source: 'call', form: 'call-tracking',
        message: e.missed ? `📵 Cuộc gọi nhỡ tới ${e.called || 'hotline'} — gọi lại ngay` : `Cuộc gọi ${e.duration} giây tới ${e.called || 'hotline'}${source && SOURCES[source] ? ` (${SOURCES[source]})` : ''}`,
        gclid, utm_source: s?.utm_source || (source && SOURCES[source] ? SOURCES[source] : null), utm_campaign: s?.utm_campaign, utm_term: s?.utm_term, referrer: s?.referrer,
        page_url: s?.landing_url,
      }, s, started);
      leadId = r.id;
    }
    db.prepare(`INSERT INTO calls (ext_id, caller, called, started_at, duration, status, recording, source, session_id, gclid, lead_id, direction, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(e.ext_id, e.caller, e.called, started, e.duration, e.missed ? 'missed' : answered ? 'answered' : 'short', e.recording, source, sid, gclid, leadId, 'in', now);
    if (!e.missed && e.duration > 0) closeMissed(e.caller, started, 'customer');
    return { ok: true, lead_id: leadId, source, matched_click: !!gclid, missed: e.missed };
  }

  function status(days = 30, now = Date.now()) {
    if (!cfg().key) rotateKey();
    const c = cfg();
    const { since, until } = toRange(days, now);
    const bySource = db.prepare(`SELECT COALESCE(c.source, 'unknown') source, COUNT(*) n, SUM(c.status = 'answered') answered, SUM(c.status = 'missed') missed,
        SUM(c.gclid IS NOT NULL) matched, SUM(l.status = 'won') won, COALESCE(SUM(CASE WHEN l.status = 'won' THEN l.value END), 0) revenue
      FROM calls c LEFT JOIN leads l ON l.id = c.lead_id WHERE c.started_at BETWEEN ? AND ? AND COALESCE(c.direction, 'in') = 'in' GROUP BY 1 ORDER BY n DESC`).all(since, until)
      .map((r) => ({ ...r, label: SOURCES[r.source] || (r.source === 'main' ? 'Số chính' : 'Không rõ') }));
    const recent = db.prepare(`SELECT c.*, m.campaign_name, m.keyword, l.status lead_status FROM calls c LEFT JOIN gclid_map m ON m.gclid = c.gclid LEFT JOIN leads l ON l.id = c.lead_id
      WHERE c.started_at BETWEEN ? AND ? ORDER BY c.started_at DESC LIMIT 200`).all(since, until);
    let last = null; try { last = JSON.parse(settings.get('_callLast') || 'null'); } catch { /* chưa có */ }
    return { config: { ...c, key: undefined }, webhookPath: `/hook/call/${c.key}`, sources: SOURCES, providers: PROVIDERS, bySource, recent, quality: quality(since, until, now), last };
  }

  // Cuộc gọi nhỡ đã xử lý: sale gọi lại / khách gọi lại được / bấm "Đã gọi lại" / lead đã chuyển trạng thái khác "Mới"
  const HANDLED = "(c.callback_at IS NOT NULL OR (l.id IS NOT NULL AND l.status != 'new'))";
  const IN = "COALESCE(c.direction, 'in') = 'in'";

  // Chất lượng cuộc gọi đến: tỉ lệ nghe máy, thời lượng nói chuyện, gọi lại khách gọi nhỡ (bao lâu, còn bao nhiêu chưa gọi)
  function quality(since, until, now = Date.now()) {
    const t = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(c.status = 'answered'), 0) answered, COALESCE(SUM(c.status = 'short'), 0) short, COALESCE(SUM(c.status = 'missed'), 0) missed,
        COALESCE(SUM(c.status != 'missed' AND c.duration < 30), 0) b0, COALESCE(SUM(c.status != 'missed' AND c.duration >= 30 AND c.duration < 120), 0) b1,
        COALESCE(SUM(c.status != 'missed' AND c.duration >= 120 AND c.duration < 300), 0) b2, COALESCE(SUM(c.status != 'missed' AND c.duration >= 300), 0) b3,
        COALESCE(SUM(CASE WHEN c.status != 'missed' THEN c.duration END), 0) talk,
        COALESCE(SUM(c.status = 'missed' AND ${HANDLED}), 0) handled
      FROM calls c LEFT JOIN leads l ON l.id = c.lead_id WHERE ${IN} AND c.started_at BETWEEN ? AND ?`).get(since, until);
    const waits = db.prepare(`SELECT c.callback_at - c.started_at w FROM calls c WHERE ${IN} AND c.status = 'missed' AND c.callback_at IS NOT NULL AND c.callback_by != 'manual'
      AND c.started_at BETWEEN ? AND ? ORDER BY w`).all(since, until).map((r) => r.w);
    const picked = t.n - t.missed;
    return {
      total: t.n, answered: t.answered, short: t.short, missed: t.missed, answerRate: t.n ? picked / t.n : null,
      avgTalk: picked ? Math.round(t.talk / picked) : null,
      buckets: [{ label: 'Dưới 30 giây', n: t.b0 }, { label: '30 giây – 2 phút', n: t.b1 }, { label: '2 – 5 phút', n: t.b2 }, { label: 'Trên 5 phút', n: t.b3 }],
      calledBack: t.handled, calledBackRate: t.missed ? t.handled / t.missed : null,
      medianWaitMin: waits.length ? Math.round(waits[Math.floor(waits.length / 2)] / MIN) : null,
      within15: waits.length ? waits.filter((w) => w <= 15 * MIN).length / waits.length : null,
      pending: pending(now),
    };
  }

  // Khách gọi nhỡ chưa ai gọi lại (3 ngày gần nhất, nhỡ quá 10 phút) — gộp theo số khách
  function pending(now = Date.now()) {
    return db.prepare(`SELECT c.caller, COUNT(*) n, MAX(c.started_at) last_at, MIN(c.started_at) first_at, MAX(c.id) id, GROUP_CONCAT(DISTINCT c.called) called
      FROM calls c LEFT JOIN leads l ON l.id = c.lead_id
      WHERE ${IN} AND c.status = 'missed' AND c.caller IS NOT NULL AND NOT ${HANDLED} AND c.started_at BETWEEN ? AND ?
      GROUP BY c.caller ORDER BY first_at`).all(now - 3 * DAY, now - 10 * MIN)
      .map((r) => ({ ...r, waitMin: Math.round((now - r.first_at) / MIN) }));
  }

  // Bấm "Đã gọi lại" (tổng đài không báo cuộc gọi ra): đánh dấu mọi cuộc gọi nhỡ chưa xử lý của số này
  function markCalledBack(caller, now = Date.now()) {
    const p = phone(caller); if (!p) throw new Error('Số điện thoại không hợp lệ');
    const n = closeMissed(p, now + 1, 'manual');
    if (!n) throw new Error('Không có cuộc gọi nhỡ nào chưa xử lý của số này');
    return n;
  }

  // Việc cần làm: khách gọi nhỡ chưa gọi lại
  function todo(now = Date.now()) {
    if (cfg().mode === 'off') return [];
    const p = pending(now); if (!p.length) return [];
    const old = p.filter((x) => x.waitMin >= 60).length;
    const names = p.slice(0, 3).map((x) => x.caller).join(', ') + (p.length > 3 ? '…' : '');
    return [{ key: 'calls_missed', level: old ? 'critical' : 'warning', perm: 'leads.view', n: p.length,
      title: `${p.length} khách gọi nhỡ chưa ai gọi lại${old ? ` (${old} khách chờ quá 1 giờ)` : ''}`,
      detail: `${names}. Khách gọi nhỡ thường gọi sang bên khác trong vài phút — gọi lại ngay. Sau khi gọi, bấm "Đã gọi lại" (tổng đài báo cuộc gọi ra thì hệ thống tự đánh dấu).`,
      href: '/convert#goi', cta: 'Gọi lại' }];
  }

  function saveConfig(b) { const v = validateCalls(b, cfg()); settings.set({ calls: JSON.stringify(v) }); return v; }
  const key = () => cfg().key;
  function rotateKey() { const c = cfg(); c.key = crypto.randomBytes(18).toString('base64url'); settings.set({ calls: JSON.stringify(c) }); return c.key; }

  return { trackerNumbers, lease, webhook, status, quality, pending, markCalledBack, todo, saveConfig, key, rotateKey, config: cfg };
}
