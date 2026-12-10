// Theo dõi cuộc gọi: mỗi nguồn (hoặc mỗi lượt click quảng cáo) hiện 1 số điện thoại riêng trên website (t.js tự đổi số),
// tổng đài (Stringee, CMC, VNPT, Viettel, FPT…) báo cuộc gọi về webhook → biết cuộc gọi đến từ nguồn / từ khóa nào,
// tạo lead, đẩy chuyển đổi về Google Ads. Cuộc gọi nhỡ → báo ngay để gọi lại. Cần thuê số ảo của nhà cung cấp tổng đài.
import { toRange } from './range.js';
import crypto from 'node:crypto';
import { normalizePhone } from './leads.js';

const MIN = 60_000, DAY = 86400_000;
export const SOURCES = { ads: 'Quảng cáo Google', social: 'Mạng xã hội', organic: 'Tìm kiếm tự nhiên', direct: 'Truy cập trực tiếp / khác' };
export const DEFAULT_CALLS = { mode: 'off', main: '', src: { ads: '', social: '', organic: '', direct: '' }, pool: [], leaseMin: 30, minTalk: 20, key: '' };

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
const FIELDS = {
  id: ['call_id', 'callid', 'callId', 'uuid', 'uniqueid', 'id', 'call_uuid'],
  caller: ['caller', 'from', 'from_number', 'callerNumber', 'caller_number', 'src', 'customer_number', 'phone', 'ani'],
  called: ['called', 'to', 'to_number', 'callee', 'did', 'hotline', 'dst', 'called_number', 'dnis'],
  duration: ['billsec', 'talk_time', 'talkTime', 'answer_duration', 'answered_duration', 'duration', 'call_duration'],
  status: ['status', 'disposition', 'call_status', 'state', 'result'],
  recording: ['recording_url', 'record_url', 'recording', 'record_file', 'recordingUrl'],
  started: ['start_time', 'started_at', 'start', 'time', 'timestamp', 'created_at', 'call_date'],
};
export function parseCallEvent(body) {
  const flat = { ...(body && typeof body.data === 'object' ? body.data : {}), ...(body && typeof body.call === 'object' ? body.call : {}), ...body };
  const pick = (k) => { for (const f of FIELDS[k]) if (flat[f] !== undefined && flat[f] !== null && flat[f] !== '') return flat[f]; return null; };
  const pickPhone = (k) => { const v = pick(k); return typeof v === 'object' && v ? phone(v.number || v.alias || '') : phone(v); };
  const t = pick('started');
  let started = null;
  if (t != null) { const n = Number(t); started = Number.isFinite(n) ? (n < 1e12 ? n * 1000 : n) : Date.parse(String(t).replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(String(t)) ? '' : '+07:00')); }
  const status = String(pick('status') || '').toLowerCase();
  const duration = Math.max(0, Math.round(Number(pick('duration')) || 0));
  return {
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

  function webhook(body, now = Date.now()) {
    const c = cfg();
    const e = parseCallEvent(body || {});
    if (!e.caller && !e.called) throw new Error('Không đọc được số gọi / số nhận');
    // Tổng đài không gửi mã cuộc gọi → tự tạo mã từ số gọi + số nhận + giờ bắt đầu + thời lượng (tổng đài gửi lại không tạo 2 lead)
    if (!e.ext_id && e.started_at) e.ext_id = 'h:' + crypto.createHash('sha256').update([e.caller, e.called, e.started_at, e.duration].join('|')).digest('hex').slice(0, 32);
    if (e.ext_id && db.prepare('SELECT 1 FROM calls WHERE ext_id = ?').get(e.ext_id)) return { ok: true, duplicate: true };
    const started = e.started_at || now;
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
    db.prepare(`INSERT INTO calls (ext_id, caller, called, started_at, duration, status, recording, source, session_id, gclid, lead_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(e.ext_id, e.caller, e.called, started, e.duration, e.missed ? 'missed' : answered ? 'answered' : 'short', e.recording, source, sid, gclid, leadId, now);
    return { ok: true, lead_id: leadId, source, matched_click: !!gclid, missed: e.missed };
  }

  function status(days = 30, now = Date.now()) {
    if (!cfg().key) rotateKey();
    const c = cfg();
    const { since, until } = toRange(days, now);
    const bySource = db.prepare(`SELECT COALESCE(c.source, 'unknown') source, COUNT(*) n, SUM(c.status = 'answered') answered, SUM(c.status = 'missed') missed,
        SUM(c.gclid IS NOT NULL) matched, SUM(l.status = 'won') won, COALESCE(SUM(CASE WHEN l.status = 'won' THEN l.value END), 0) revenue
      FROM calls c LEFT JOIN leads l ON l.id = c.lead_id WHERE c.started_at BETWEEN ? AND ? GROUP BY 1 ORDER BY n DESC`).all(since, until)
      .map((r) => ({ ...r, label: SOURCES[r.source] || (r.source === 'main' ? 'Số chính' : 'Không rõ') }));
    const recent = db.prepare(`SELECT c.*, m.campaign_name, m.keyword, l.status lead_status FROM calls c LEFT JOIN gclid_map m ON m.gclid = c.gclid LEFT JOIN leads l ON l.id = c.lead_id
      WHERE c.started_at BETWEEN ? AND ? ORDER BY c.started_at DESC LIMIT 200`).all(since, until);
    return { config: { ...c, key: undefined }, webhookPath: `/hook/call/${c.key}`, sources: SOURCES, bySource, recent };
  }

  function saveConfig(b) { const v = validateCalls(b, cfg()); settings.set({ calls: JSON.stringify(v) }); return v; }
  const key = () => cfg().key;
  function rotateKey() { const c = cfg(); c.key = crypto.randomBytes(18).toString('base64url'); settings.set({ calls: JSON.stringify(c) }); return c.key; }

  return { trackerNumbers, lease, webhook, status, saveConfig, key, rotateKey, config: cfg };
}
