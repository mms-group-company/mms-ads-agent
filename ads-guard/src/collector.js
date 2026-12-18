// Nhận sự kiện từ t.js, cập nhật session, chấm điểm click ảo.
import { DUP_MS, orderKey, NO_ORDER } from './convdup.js';
import { config } from './config.js';
import { scoreSession, evaluateIp, upsertIpFlag, evaluateRanges, rescorePending, deviceOf, paidClick } from './fraud.js';
import { bump } from './dataquality.js';
import { isProxyIp } from './clientip.js';
import { ghostIps } from './clicklog.js';
import { makeTrail } from './trail.js';

const str = (v, n = 500) => (v == null ? null : String(v).slice(0, n));
export { DUP_MS }; // cùng 1 lần bấm gửi 2 lần: thực tế cách nhau 20–60 ms (quy tắc chung: convdup.js)
export const TWIN_MS = 3000; // 2 bản mã theo dõi trên cùng trang mở phiên cách nhau vài chục mili giây
const num = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.min(n, 1e12) : 0; };

// hooks.onFlag(ip, kind) — gọi khi có IP/dải mới cần duyệt ('new') hoặc được tự duyệt ('auto')
export function makeCollector(db, hooks = {}) {
  const onFlag = hooks.onFlag || (() => {});
  const getSession = db.prepare('SELECT * FROM sessions WHERE id = ?');
  const insertSession = db.prepare(`INSERT INTO sessions
    (id, visitor_id, ip, user_agent, fingerprint, gclid, gbraid, wbraid, utm_source, utm_medium, utm_campaign, utm_term,
     landing_url, referrer, timezone, language, screen, webdriver, device, started_at, last_seen_at, pageviews)
    VALUES (:id,:visitor_id,:ip,:user_agent,:fingerprint,:gclid,:gbraid,:wbraid,:utm_source,:utm_medium,:utm_campaign,:utm_term,
     :landing_url,:referrer,:timezone,:language,:screen,:webdriver,:device,:now,:now,1)`);
  const upsertPage = db.prepare(`INSERT INTO pages VALUES (:sid,:pid,:url,:duration_ms,:mouse_moves,:key_presses,:clicks,:touches,:max_scroll)
    ON CONFLICT(sid,pid) DO UPDATE SET duration_ms=MAX(duration_ms,excluded.duration_ms), mouse_moves=MAX(mouse_moves,excluded.mouse_moves),
      key_presses=MAX(key_presses,excluded.key_presses), clicks=MAX(clicks,excluded.clicks),
      touches=MAX(touches,excluded.touches), max_scroll=MAX(max_scroll,excluded.max_scroll)`);
  const aggregate = db.prepare(`UPDATE sessions SET
      duration_ms = (SELECT SUM(duration_ms) FROM pages WHERE sid = :sid),
      mouse_moves = (SELECT SUM(mouse_moves) FROM pages WHERE sid = :sid),
      key_presses = (SELECT SUM(key_presses) FROM pages WHERE sid = :sid),
      clicks = (SELECT SUM(clicks) FROM pages WHERE sid = :sid),
      touches = (SELECT SUM(touches) FROM pages WHERE sid = :sid),
      max_scroll = (SELECT MAX(max_scroll) FROM pages WHERE sid = :sid),
      pageviews = (SELECT COUNT(*) FROM pages WHERE sid = :sid),
      last_seen_at = :now, ended = MAX(ended, :ended)
    WHERE id = :sid`);
  const setLoad = db.prepare('UPDATE sessions SET load_ms = ? WHERE id = ? AND pageviews <= 1');
  const setScore = db.prepare('UPDATE sessions SET fraud_score = ?, fraud_reasons = ?, finalized = ? WHERE id = ?');
  const trail = makeTrail(db);

  // Mã click (gclid / gbraid / wbraid) có từng xuất hiện ở 1 phiên mở từ quảng cáo không (cookie t.js giữ 90 ngày,
  // phiên cũ hơn hạn lưu trữ đã xoá → chấp nhận thêm nếu Google Ads đã nhận 1 chuyển đổi khác của mã này)
  const seenClick = Object.fromEntries(['gclid', 'gbraid', 'wbraid'].map((c) => [c, db.prepare(
    `SELECT 1 FROM sessions WHERE ${c} = ? UNION ALL SELECT 1 FROM conversions WHERE ${c} = ? AND uploaded_to_ads = 1 LIMIT 1`)]));
  function knownClick(col, v, s) {
    if (!v) return null;
    if (s && s[col] === v) return v;
    return seenClick[col].get(v, v) ? v : null;
  }

  function rescore(sid, now = Date.now(), finalize = false) {
    const s = getSession.get(sid);
    if (!s) return;
    const { score, reasons } = scoreSession(s, now);
    setScore.run(score, JSON.stringify(reasons), finalize ? 1 : s.finalized, sid);
    if (paidClick(s)) { // click quảng cáo mọi kênh (Google, Facebook, TikTok, Microsoft, utm trả tiền)
      const r = upsertIpFlag(db, evaluateIp(db, s.ip, now));
      if (r === 'new' || r === 'auto') onFlag(s.ip, r);
    }
  }

  // ---- Mã theo dõi chạy 2 bản trên 1 trang (gắn bằng 2 tên miền, theme + GTM, t.js cũ trong bộ nhớ đệm…) ----
  // Mỗi bản gửi sự kiện riêng qua kết nối riêng → 1 lần bấm thành 2 chuyển đổi cách nhau vài chục mili giây, có khi khác IP
  // (nhà mạng / iCloud Private Relay cấp IP khác cho từng kết nối). Bản thứ 2 lại có mã phiên riêng khi trình duyệt chặn
  // sessionStorage → thêm 1 phiên "ma" cùng thiết bị, khác IP → bị chấm "đổi IP" / "nhiều phiên" như click ảo.
  // Máy chủ chặn ở đây để cả t.js cũ (chưa có bản sửa) cũng không ghi trùng.
  const aliasOf = db.prepare('SELECT to_sid FROM session_alias WHERE sid = ?');
  const addAlias = db.prepare('INSERT OR IGNORE INTO session_alias (sid, to_sid, at) VALUES (?,?,?)');
  // Phiên sinh đôi: cùng thiết bị (cookie mã người xem), cùng trang vào, mở cách nhau ≤ TWIN_MS
  const twinOf = db.prepare(`SELECT id FROM sessions WHERE visitor_id = ? AND started_at >= ? AND started_at <= ? AND landing_url = ? AND id != ?
    ORDER BY started_at, id LIMIT 1`);
  // Cùng loại chuyển đổi, cùng phiên hoặc cùng thiết bị, cách nhau ≤ DUP_MS → cùng 1 lần bấm bị gửi 2 lần
  const recentConv = db.prepare(`SELECT id FROM conversions WHERE name = ? AND created_at >= ? AND created_at <= ? AND ${NO_ORDER()}
    AND (session_id = ? OR (? IS NOT NULL AND visitor_id = ?)) LIMIT 1`);

  const eidDup = (ev) => { const id = str(ev.eid, 100); return !!id && !!db.prepare('SELECT 1 FROM conversions WHERE event_id = ?').get(id); };
  // Chuyển đổi trùng: cùng mã sự kiện, hoặc (không có mã đơn hàng) cùng loại + cùng phiên / thiết bị trong DUP_MS
  function convDup(ev, sid, now) {
    if (ev.type !== 'conv') return null;
    if (eidDup(ev)) return 'duplicate';
    const eid = str(ev.eid, 100);
    if (orderKey(eid)) return null; // có mã đơn hàng: chỉ trùng khi cùng mã (đã xét ở trên) — mã khác nhau = 2 đơn thật
    const vid = str(ev.vid, 64);
    return recentConv.get(str(ev.name, 64) || 'conversion', now - DUP_MS, now + DUP_MS, sid, vid, vid) ? 'dup_click' : null;
  }

  function handle(ev, { ip, userAgent }, now = Date.now()) {
    let sid = str(ev.sid, 64);
    if (!sid || !ev.type) { bump(db, 'reject', 'no_sid', now); return { ok: false }; }
    // Khách bấm Đồng ý / Từ chối: chỉ ghi nhật ký đồng ý, không mở phiên, không chấm điểm
    if (ev.type === 'consent') { try { hooks.consent?.(ev, ip, now); } catch (e) { console.error('[consent]', e.message); } return { ok: true }; }
    const alias = aliasOf.get(sid);
    if (alias) sid = alias.to_sid;
    let s = getSession.get(sid);

    if (!s && ev.type === 'pv' && ev.vid) {
      const twin = twinOf.get(str(ev.vid, 64), now - TWIN_MS, now + TWIN_MS, str(ev.url, 1000), sid);
      if (twin) { addAlias.run(sid, twin.id, now); bump(db, 'note', 'twin_session', now); sid = twin.id; s = getSession.get(sid); }
    }
    const twinEv = !!alias || (s && sid !== str(ev.sid, 64));
    if (ev.type === 'end' && Number(ev.dt) > 0) bump(db, 'note', 'dup_tag', now);

    if (!s) {
      const utm = ev.utm && typeof ev.utm === 'object' ? ev.utm : {};
      insertSession.run({
        id: sid, visitor_id: str(ev.vid, 64), ip, user_agent: str(userAgent, 400), fingerprint: str(ev.fingerprint, 64),
        // Phiên mở bằng 1 chuyển đổi: không lấy mã click gửi kèm (gclid / gbraid / wbraid như nhau) — tránh mã bịa thành "đã thấy"
        gclid: str(ev.type === 'conv' ? null : ev.gclid, 200), gbraid: str(ev.type === 'conv' ? null : ev.gbraid, 200), wbraid: str(ev.type === 'conv' ? null : ev.wbraid, 200),
        utm_source: str(utm.utm_source, 100), utm_medium: str(utm.utm_medium, 100), utm_campaign: str(utm.utm_campaign, 200), utm_term: str(utm.utm_term, 200),
        landing_url: str(ev.url, 1000), referrer: str(ev.referrer, 1000), timezone: str(ev.timezone, 64), language: str(ev.language, 32),
        screen: str(ev.screen, 20), webdriver: ev.webdriver ? 1 : 0, device: deviceOf(userAgent || ''), now,
      });
      s = getSession.get(sid);
      // Phiên bản cấu trúc sự kiện: thiếu = t.js bản cũ; bản mới hơn máy chủ biết vẫn nhận các trường quen thuộc
      const v = Number(ev.v);
      if (Number.isInteger(v) && v > 0 && v < 1000) db.prepare('UPDATE sessions SET schema_v = ? WHERE id = ?').run(v, sid);
    }

    // Khách vừa đồng ý thu thập → t.js gửi bổ sung dấu vân tay thiết bị
    if (ev.fingerprint && !s.fingerprint) { db.prepare('UPDATE sessions SET fingerprint = ? WHERE id = ?').run(str(ev.fingerprint, 64), sid); s = getSession.get(sid); }
    if (ev.pid && !twinEv) { // bản sinh đôi: trang này đã được bản chính ghi, không thêm lượt xem trang
      upsertPage.run({
        sid, pid: str(ev.pid, 64), url: str(ev.url, 1000), duration_ms: num(ev.duration_ms), mouse_moves: num(ev.mouse_moves),
        key_presses: num(ev.key_presses), clicks: num(ev.clicks), touches: num(ev.touches), max_scroll: Math.min(100, num(ev.max_scroll)),
      });
      aggregate.run({ sid, now, ended: ev.type === 'end' ? 1 : 0 });
      if (ev.load_ms) { const lm = num(ev.load_ms); if (lm > 0 && lm <= 60000) setLoad.run(Math.round(lm), sid); }
    }
    // Chống ghi trùng: cùng mã sự kiện (t.js gửi lại, tải lại trang cảm ơn có mã đơn), hoặc cùng 1 lần bấm bị gửi 2 lần → bỏ qua
    const dupConv = convDup(ev, sid, now);
    if (dupConv) bump(db, 'reject', dupConv, now);
    const eid = ev.type === 'conv' && !dupConv ? str(ev.eid, 100) : null;
    if (hooks.cro && !dupConv && !(twinEv && ev.type !== 'conv')) { try { hooks.cro.ingest(ev, s, now); } catch (e) { console.error('[cro]', e.message); } }
    // Dòng thời gian phiên click quảng cáo (xem lại phiên đáng ngờ)
    if (!dupConv && !(twinEv && ev.type !== 'conv')) { try { trail.record(ev, s, now); } catch (e) { console.error('[trail]', e.message); } }
    if (ev.type === 'conv' && !dupConv) {
      // Chấm điểm phiên + IP với dữ liệu MỚI NHẤT (thời gian ở lại, tương tác của sự kiện này) TRƯỚC khi quyết định
      // chuyển đổi có đáng ngờ không. Trước đây chấm sau khi đã ghi → chuyển đổi dùng điểm cũ (thường = 0) nên bot
      // gửi chuyển đổi ngay trong lần đầu vẫn được coi là hợp lệ và đẩy về Google Ads.
      rescore(sid, now);
      s = getSession.get(sid);
      const utm = ev.utm && typeof ev.utm === 'object' ? ev.utm : {};
      // IP dùng chung (4G / wifi công ty): cờ của IP không làm chuyển đổi của khách khác trên IP thành đáng ngờ — chỉ xét điểm phiên
      // IP máy chủ trung gian (edge hosting / Cloudflare): không phải IP khách → cờ của nó không nói gì về khách
      const flag = isProxyIp(ip) ? null : db.prepare("SELECT status FROM ip_flags WHERE ip = ? AND status IN ('pending','approved','pushed') AND COALESCE(shared, 0) = 0").get(ip);
      const adminPage = /^\/(wp-admin|wp-login\.php|xmlrpc\.php|administrator|admin)(\/|$|\?|\.)/i.test(String(ev.url || '').replace(/^https?:\/\/[^/]+/, ''));
      const suspicious = (s.fraud_score >= config.fraudThreshold || flag || adminPage) ? 1 : 0;
      const why = [];
      if (adminPage) why.push('Gửi từ trang quản trị website (không phải khách)');
      if (s.fraud_score >= config.fraudThreshold) { why.push(`Phiên ${s.fraud_score} điểm click ảo (ngưỡng ${config.fraudThreshold})`); bump(db, 'note', 'susp_score', now); }
      if (flag) { why.push(`IP đang bị gắn cờ (${flag.status})`); bump(db, 'note', 'susp_ip', now); }
      // Mã click: từ cookie của t.js; trình duyệt chặn cookie thì lấy theo phiên (phiên mở từ quảng cáo)
      // Chỉ nhận mã click đã thật sự thấy ở 1 lượt vào từ quảng cáo — chống gửi gclid bịa / gclid của người khác để
      // đẩy chuyển đổi giả về Google Ads (làm sai Smart Bidding). Mã lạ thì bỏ, dùng mã của phiên hiện tại.
      let gclid = knownClick('gclid', str(ev.gclid, 200), s), gbraid = knownClick('gbraid', str(ev.gbraid, 200), s), wbraid = knownClick('wbraid', str(ev.wbraid, 200), s);
      if ((ev.gclid && !gclid) || (ev.gbraid && !gbraid) || (ev.wbraid && !wbraid)) { why.push('Bỏ mã click lạ (không khớp lượt vào từ quảng cáo nào)'); bump(db, 'note', 'gclid_unknown', now); }
      if (!gclid && !gbraid && !wbraid) { gclid = s.gclid || null; gbraid = s.gbraid || null; wbraid = s.wbraid || null; }
      const r = db.prepare(`INSERT INTO conversions (session_id, visitor_id, ip, name, value, currency, gclid, gbraid, wbraid, utm_source, utm_campaign, page_url, meta, created_at, suspicious, event_id, flag_reason)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        sid, str(ev.vid, 64), ip, str(ev.name, 64) || 'conversion', num(ev.value), str(ev.currency, 3) || 'VND',
        gclid, gbraid, wbraid, str(utm.utm_source, 100), str(utm.utm_campaign, 200), str(ev.url, 1000),
        ev.meta ? str(JSON.stringify(ev.meta), 1000) : null, now, suspicious, eid, why.length ? why.join('; ') : null);
      if (hooks.dedupe && sid) { try { hooks.dedupe(sid); } catch (e) { console.error('[dedupe]', e.message); } }
      if (hooks.leads) {
        try { hooks.leads.fromConversion(Number(r.lastInsertRowid), { ...ev, gclid, gbraid, wbraid }, getSession.get(sid), ip, now); }
        catch (e) { console.error('[lead]', e.message); }
      }
    }

    // Bấm gọi: trang có bị ẩn ngay sau khi bấm (đã mở trình gọi) không — xem convcheck.js
    if (ev.type === 'cchk' && hooks.convCheck) { try { hooks.convCheck.callSignal(sid, ev, now); } catch (e) { console.error('[cchk]', e.message); } }

    if (!twinEv || ev.type === 'conv') rescore(sid, now, ev.type === 'end' && !twinEv);
    return dupConv ? { ok: true, duplicate: true } : { ok: true };
  }

  let lastRangeCheck = 0;
  // Quét định kỳ: session quảng cáo đã im lặng > 60s thì chấm điểm lần cuối (bắt các ca thoát ngay)
  function sweep(now = Date.now()) {
    const rows = db.prepare(`SELECT id FROM sessions WHERE finalized = 0 AND last_seen_at < ? AND last_seen_at > ?`)
      .all(now - 60_000, now - 2 * 86400_000);
    for (const r of rows) rescore(r.id, now, true);
    if (now - lastRangeCheck > 5 * 60_000) {
      lastRangeCheck = now;
      try { rescorePending(db, now); } catch (e) { console.error('[rescore-pending]', e.message); }
      // IP chỉ có click không tới trang (không có phiên t.js nào) → không bao giờ được chấm khi nhận sự kiện; chấm ở đây
      try {
        for (const g of ghostIps(db, now)) { const r = upsertIpFlag(db, evaluateIp(db, g.ip, now)); if (r === 'new' || r === 'auto') onFlag(g.ip, r); }
      } catch (e) { console.error('[ghost-clicks]', e.message); }
      for (const range of evaluateRanges(db, now)) onFlag(range, 'new');
    }
    return rows.length;
  }

  return { handle, sweep };
}
