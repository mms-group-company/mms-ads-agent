// G5 Duyệt đề xuất qua Zalo OA (song song với nút duyệt trên Telegram) + G4.2 chẩn đoán webhook Zalo OA.
// Cách gắn người duyệt: nhân viên bấm "Lấy mã" ở Kết nối → Zalo OA → nhắn mã "MMS-XXXXXX" vào Zalo OA của doanh nghiệp.
// Webhook Zalo OA (đã kiểm chữ ký ở convcheck.js) thấy mã → ghi ID Zalo của người đó (theo OA) + vai trò lúc lấy mã.
// Có đề xuất mới chờ duyệt → OA gửi "tin tư vấn" kèm nút mở link duyệt 1 lần (hết hạn 24 giờ, chỉ dùng được 1 lần).
// Link mở trang xác nhận (GET chỉ xem, POST mới làm) → rules.decide() với đúng vai trò người duyệt (ma trận phân quyền + duyệt 2 bước giữ nguyên).
// Giới hạn của Zalo: OA chỉ được gửi tin tư vấn miễn phí cho người đã tương tác với OA trong 7 ngày gần nhất
// → người duyệt quá 7 ngày chưa nhắn OA sẽ được bỏ qua và hiện nhắc "nhắn 1 tin bất kỳ vào OA để mở lại".
import crypto from 'node:crypto';
import { canApprove, levelText } from './approvals.js';
import { can } from './roles.js';

// Ai được duyệt qua Zalo: đúng những vai trò duyệt được trên web (thao tác Google Ads, hoặc duyệt đề xuất lớn: Chủ tịch / chủ doanh nghiệp)
export const mayApprove = (role) => can({ role }, 'ads.edit') || ['chairman', 'client'].includes(role);

// Tra tài khoản hiện tại của người duyệt (uid → { active, role }) — máy chủ gắn auth.getUser vào đây.
// Vai trò lưu lúc gắn Zalo có thể đã cũ: nhân viên bị khoá / hạ quyền thì phải mất quyền duyệt qua Zalo ngay.
let userLookup = null;
export const setZaloUserLookup = (fn) => { userLookup = fn || null; };
// Vai trò hiện tại của người duyệt, hoặc null nếu tài khoản đã bị khoá / xoá / không còn quyền duyệt
export function liveRole(ap) {
  if (!ap) return null;
  let role = ap.role;
  if (ap.uid != null && userLookup) {
    let u = null; try { u = userLookup(ap.uid); } catch { u = null; }
    if (!u || u.active === false) return null;
    role = u.role;
  }
  return mayApprove(role) ? role : null;
}

const DAY = 86_400_000, MIN = 60_000;
const CS = 'https://openapi.zalo.me/v3.0/oa/message/cs';
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const KIND = { pause: 'Tạm dừng chiến dịch', enable: 'Bật lại chiến dịch', budget: 'Đổi ngân sách', negative: 'Thêm từ khóa phủ định', device_bid: 'Chỉnh giá theo thiết bị', schedule_bid: 'Chỉnh giá theo giờ' };
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const short = (s) => sha('zalo|' + s).slice(0, 12);

export function makeZaloApprove({ db, settings, zalo = null, rules = null, baseUrl = () => '', fetchImpl = fetch }) {
  db.exec(`CREATE TABLE IF NOT EXISTS zalo_approve_links (hash TEXT PRIMARY KEY, ref INTEGER, zid TEXT, name TEXT, role TEXT, created_at INTEGER, exp INTEGER,
      used_at INTEGER, result TEXT);
    CREATE TABLE IF NOT EXISTS zalo_approve_sent (ref INTEGER, zid TEXT, at INTEGER, ok INTEGER, error TEXT, PRIMARY KEY (ref, zid));
    CREATE TABLE IF NOT EXISTS zalo_hook_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, event TEXT, ok INTEGER, note TEXT, sample TEXT);`);
  const getJ = (k, d) => { try { return JSON.parse(settings.get(k) || '') ?? d; } catch { return d; } };
  const setJ = (k, v) => settings.set({ [k]: JSON.stringify(v) });
  const approvers = () => getJ('zalo.approvers', []);

  // ---------- Gắn người duyệt bằng mã ----------
  function linkCode(user, now = Date.now()) {
    if (!user?.role) throw new Error('Không rõ vai trò người dùng');
    if (!mayApprove(user.role)) throw new Error('Vai trò của bạn không duyệt đề xuất được');
    const codes = Object.fromEntries(Object.entries(getJ('_zaloLinkCodes', {})).filter(([, v]) => v.exp > now));
    const code = 'MMS-' + Array.from(crypto.randomBytes(6), (b) => ALPHA[b % ALPHA.length]).join('');
    codes[code] = { name: String(user.name || user.username || 'Nhân viên').slice(0, 60), role: user.role, uid: user.id ?? null, exp: now + 30 * MIN };
    setJ('_zaloLinkCodes', codes);
    return { code, exp: now + 30 * MIN, howto: `Mở Zalo, nhắn đúng mã ${code} vào Zalo OA của doanh nghiệp trong 30 phút.` };
  }
  function removeApprover(zidShort) {
    const list = approvers().filter((a) => short(a.zid) !== String(zidShort));
    setJ('zalo.approvers', list);
    return state();
  }

  // ---------- Webhook (chữ ký đã được kiểm ở convCheck.zaloWebhook) ----------
  // G4.2 Ghi lại 30 sự kiện gần nhất (đã che ID / cắt nội dung) để chẩn đoán khi thử với tài khoản Zalo OA thật
  function record(body, { ok = true, note = '' } = {}, now = Date.now()) {
    const ev = String(body?.event_name || '').slice(0, 40) || '(không có event_name)';
    const sample = JSON.stringify({ event_name: body?.event_name, app_id: body?.app_id ? '•••' + String(body.app_id).slice(-4) : undefined,
      sender: body?.sender?.id ? short(body.sender.id) : undefined, recipient: body?.recipient?.id ? short(body.recipient.id) : undefined,
      timestamp: body?.timestamp, keys: body && typeof body === 'object' ? Object.keys(body).slice(0, 15) : [],
      message: body?.message ? { keys: Object.keys(body.message).slice(0, 10), text: body.message.text ? String(body.message.text).slice(0, 40) : undefined } : undefined });
    db.prepare('INSERT INTO zalo_hook_log (at, event, ok, note, sample) VALUES (?,?,?,?,?)').run(now, ev, ok ? 1 : 0, String(note).slice(0, 200), sample.slice(0, 1500));
    db.prepare('DELETE FROM zalo_hook_log WHERE id <= (SELECT MAX(id) FROM zalo_hook_log) - 30').run();
  }

  async function onWebhook(body = {}, now = Date.now()) {
    const ev = String(body.event_name || '');
    if (!/^user_send_/.test(ev)) return null;
    const zid = String(body.sender?.id || '');
    if (!zid) return null;
    const list = approvers();
    const me = list.find((a) => a.zid === zid);
    if (me) { me.lastAt = now; setJ('zalo.approvers', list); }
    const m = /\bMMS[\s-]?([A-Z2-9]{6})\b/i.exec(String(body.message?.text || ''));
    if (!m) return me ? { seen: me.name } : null;
    const code = 'MMS-' + m[1].toUpperCase(), codes = getJ('_zaloLinkCodes', {}), c = codes[code];
    if (!c || c.exp < now) { await sendText(zid, 'Mã gắn tài khoản không đúng hoặc đã hết hạn. Lấy mã mới ở Ads Guard → Kết nối → Zalo OA.').catch(() => {}); return { linked: null }; }
    delete codes[code]; setJ('_zaloLinkCodes', codes);
    const next = list.filter((a) => a.zid !== zid && !(c.uid != null && a.uid === c.uid));
    next.push({ zid, name: c.name, role: c.role, uid: c.uid, at: now, lastAt: now });
    setJ('zalo.approvers', next);
    await sendText(zid, `✅ Đã gắn Zalo này với ${c.name}. Từ giờ đề xuất cần duyệt sẽ gửi vào đây. Lưu ý: Zalo chỉ cho OA nhắn người đã tương tác trong 7 ngày — mỗi tuần hãy nhắn OA 1 tin bất kỳ.`).catch(() => {});
    return { linked: c.name };
  }

  // ---------- Gửi tin tư vấn ----------
  async function post(payload) {
    if (!zalo?.connected?.()) throw new Error('Chưa nối Zalo OA API (App ID / Secret key / Refresh token)');
    const call = async (tk) => {
      const r = await fetchImpl(CS, { method: 'POST', headers: { access_token: tk, 'content-type': 'application/json' }, body: JSON.stringify(payload) });
      return r.json().catch(() => ({ error: r.status, message: 'Phản hồi lạ từ Zalo' }));
    };
    let j = await call(await zalo.token());
    if (j.error === -124 || j.error === -216) j = await call(await zalo.token(true));
    if (j.error !== 0) throw new Error(`Zalo báo lỗi ${j.error}: ${j.message || ''}`.trim());
    return j.data?.message_id || j.data?.msg_id || '';
  }
  const sendText = (zid, text) => post({ recipient: { user_id: zid }, message: { text: String(text).slice(0, 2000) } });
  // Tin kèm nút mở link; Zalo từ chối dạng có nút → gửi lại dạng chữ có link
  async function sendLink(zid, text, title, url) {
    try { return await post({ recipient: { user_id: zid }, message: { text, attachment: { type: 'template', payload: { buttons: [{ title, type: 'oa.open.url', payload: { url } }] } } } }); }
    catch { return sendText(zid, `${text}\n\n${title}: ${url}`); }
  }

  function newLink(a, ap, now) {
    const token = crypto.randomBytes(24).toString('base64url');
    db.prepare('INSERT INTO zalo_approve_links (hash, ref, zid, name, role, created_at, exp) VALUES (?,?,?,?,?,?,?)').run(sha(token), a.id, ap.zid, ap.name, ap.role, now, now + DAY);
    return token;
  }

  // Đề xuất mới chờ duyệt → gửi cho từng người duyệt đủ quyền (mỗi người 1 link riêng, mỗi đề xuất gửi 1 lần)
  async function flush(now = Date.now()) {
    const list = approvers();
    const base = String(baseUrl() || '').replace(/\/+$/, '');
    if (!list.length || !base || !zalo?.connected?.()) return { sent: 0 };
    const rows = db.prepare("SELECT * FROM rule_actions WHERE status = 'pending' AND created_at > ? ORDER BY id LIMIT 20").all(now - DAY);
    let sent = 0;
    for (const a of rows) {
      for (const ap of list) {
        const role = liveRole(ap);
        if (!role || (a.level && !canApprove(a.level, role))) continue;
        if (db.prepare('SELECT 1 FROM zalo_approve_sent WHERE ref = ? AND zid = ?').get(a.id, ap.zid)) continue;
        if (!ap.lastAt || ap.lastAt < now - 7 * DAY + 10 * MIN) { // Zalo không cho gửi → ghi lỗi để trang Kết nối nhắc
          db.prepare('INSERT OR IGNORE INTO zalo_approve_sent (ref, zid, at, ok, error) VALUES (?,?,?,0,?)').run(a.id, ap.zid, now, 'Quá 7 ngày chưa nhắn OA');
          continue;
        }
        const url = `${base}/z/ok/${newLink(a, { ...ap, role }, now)}`;
        const text = `🎯 Đề xuất chờ duyệt: ${KIND[a.kind] || a.kind}\n${a.campaign_name || ''}\n${String(a.reason || '').slice(0, 300)}${a.level ? `\n(${levelText(a.level)})` : ''}${a.need2 ? '\nThay đổi lớn: cần 2 người khác nhau duyệt.' : ''}`;
        try { await sendLink(ap.zid, text, 'Xem & duyệt', url); db.prepare('INSERT OR REPLACE INTO zalo_approve_sent (ref, zid, at, ok) VALUES (?,?,?,1)').run(a.id, ap.zid, now); sent++; }
        catch (e) { db.prepare('INSERT OR REPLACE INTO zalo_approve_sent (ref, zid, at, ok, error) VALUES (?,?,?,0,?)').run(a.id, ap.zid, now, e.message.slice(0, 200)); }
      }
    }
    return { sent };
  }

  // ---------- Trang duyệt (link 1 lần) ----------
  function find(token, now = Date.now()) {
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(String(token || ''))) return { error: 'Link không hợp lệ' };
    const l = db.prepare('SELECT * FROM zalo_approve_links WHERE hash = ?').get(sha(token));
    if (!l) return { error: 'Link không hợp lệ' };
    const a = db.prepare('SELECT * FROM rule_actions WHERE id = ?').get(l.ref);
    if (!a) return { error: 'Đề xuất không còn' };
    // Người này đã bị gỡ khỏi danh sách duyệt → link mất hiệu lực
    const ap = approvers().find((x) => x.zid === l.zid);
    if (!ap) return { error: 'Zalo này không còn trong danh sách người duyệt' };
    // Tài khoản bị khoá / hạ quyền sau khi gắn Zalo → link mất hiệu lực; duyệt theo vai trò HIỆN TẠI, không theo vai trò lúc gắn
    const role = liveRole(ap);
    if (!role) return { error: 'Tài khoản của người duyệt đã bị khoá hoặc không còn quyền duyệt' };
    return { l: { ...l, role }, a, used: !!l.used_at, expired: l.exp < now };
  }
  function view(token, now = Date.now()) {
    const f = find(token, now);
    if (f.error) return { ok: false, message: f.error };
    const { l, a } = f;
    return { ok: true, used: f.used, expired: f.expired, result: l.result || '', who: l.name, kind: KIND[a.kind] || a.kind, campaign: a.campaign_name || '',
      reason: a.reason || '', status: a.status, level: a.level ? levelText(a.level) : '', need2: !!a.need2, step1: a.approved1_by || '' };
  }
  async function decide(token, action, now = Date.now()) {
    if (!['approve', 'reject'].includes(action)) throw new Error('Thao tác không hợp lệ');
    const f = find(token, now);
    if (f.error) return { ok: false, message: f.error };
    if (f.used) return { ok: false, message: `Link này đã dùng: ${f.l.result || ''}`.trim() };
    if (f.expired) return { ok: false, message: 'Link đã hết hạn (24 giờ) — duyệt trên web' };
    if (!rules) return { ok: false, message: 'Chưa có' };
    // Đánh dấu đã dùng TRƯỚC khi làm (2 lần bấm cùng lúc chỉ 1 lần chạy)
    const claim = db.prepare('UPDATE zalo_approve_links SET used_at = ? WHERE hash = ? AND used_at IS NULL').run(now, sha(token));
    if (!claim.changes) return { ok: false, message: 'Link này vừa được dùng' };
    const r = await rules.decide(f.a.id, action, now, `Zalo · ${f.l.name}`.slice(0, 80), { role: f.l.role, name: f.l.name });
    db.prepare('UPDATE zalo_approve_links SET result = ? WHERE hash = ?').run(String(r.message || '').slice(0, 300), sha(token));
    return r;
  }

  function state(now = Date.now()) {
    const fails = db.prepare('SELECT zid, error, at FROM zalo_approve_sent WHERE ok = 0 AND at > ? ORDER BY at DESC').all(now - 7 * DAY);
    return {
      approvers: approvers().map((a) => ({ id: short(a.zid), name: a.name, role: a.role, at: a.at, lastAt: a.lastAt || null,
        stale: !a.lastAt || a.lastAt < now - 7 * DAY + 10 * MIN, lastError: fails.find((x) => x.zid === a.zid)?.error || null })),
      sent7: db.prepare('SELECT COUNT(*) n FROM zalo_approve_sent WHERE ok = 1 AND at > ?').get(now - 7 * DAY).n,
      ready: !!(zalo?.connected?.() && String(baseUrl() || '')),
    };
  }

  // G4.2 Chẩn đoán: kết nối OA, webhook, sự kiện gần nhất + danh sách việc cần thử với tài khoản thật
  function diagnose(now = Date.now()) {
    const hookAt = Number(settings.get('_zaloHookAt') || 0) || null;
    const events = db.prepare('SELECT at, event, ok, note, sample FROM zalo_hook_log ORDER BY id DESC LIMIT 10').all()
      .map((e) => ({ ...e, ok: !!e.ok, sample: (() => { try { return JSON.parse(e.sample); } catch { return null; } })() }));
    const lastErr = db.prepare('SELECT at, note FROM zalo_hook_log WHERE ok = 0 ORDER BY id DESC LIMIT 1').get() || null;
    const zs = zalo?.state?.() || {};
    const checks = [
      { key: 'oa_api', ok: !!zs.connected, text: 'Nối Zalo OA API (App ID, Secret key, Refresh token)', fix: 'Kết nối → Zalo OA: dán 3 khóa lấy ở developers.zalo.me → ứng dụng → Official Account API' },
      { key: 'secret', ok: !!settings.get('zaloHook.oaSecret'), text: 'Có OA Secret Key để kiểm chữ ký webhook', fix: 'developers.zalo.me → Webhook → copy "OA Secret Key" → dán ở Danh sách chuyển đổi → Xác nhận liên hệ' },
      { key: 'hook', ok: !!hookAt && hookAt > now - 7 * DAY, text: 'Webhook nhận được sự kiện trong 7 ngày', fix: 'Dán link webhook vào developers.zalo.me → Webhook, bật sự kiện user_send_text, oa_send_text; nhắn thử 1 tin vào OA' },
      { key: 'sig', ok: !lastErr || lastErr.at < (hookAt || 0), text: 'Không có lỗi chữ ký gần đây', fix: 'Sai chữ ký = OA Secret Key không khớp app đang gửi webhook — copy lại đúng app' },
      { key: 'approver', ok: approvers().some((a) => a.lastAt > now - 7 * DAY), text: 'Có ít nhất 1 người duyệt đã nhắn OA trong 7 ngày', fix: 'Lấy mã ở Kết nối → Zalo OA rồi nhắn mã vào OA' },
    ];
    return { hookAt, lastError: lastErr, events, checks, ok: checks.every((c) => c.ok) };
  }

  return { linkCode, removeApprover, record, onWebhook, flush, view, decide, state, diagnose, approvers };
}
