// F2.1 Đo chat Zalo từ quảng cáo Google ("Message Ads x Zalo"): khách bấm quảng cáo → mở thẳng chat Zalo OA, không qua website,
// nên mã theo dõi t.js không thấy. Ads Guard nhận tin đầu tiên qua webhook Zalo OA (convcheck.js) rồi tìm nguồn theo 3 cách:
//  1. Mã click Google (gclid / gbraid / wbraid) có trong dữ liệu webhook (nếu Zalo gửi kèm).
//  2. Mã click trong hồ sơ người dùng Zalo OA (trường dynamic_param: tham số khách mang theo khi vào OA từ đường dẫn có tham số)
//     — cần nối Zalo OA API (App ID / Secret / Refresh token ở tab Zalo OA). Đọc ngay sau tin đầu tiên, không lưu ID Zalo.
//  3. Mã chiến dịch trong tin nhắn mở đầu (starter message) của tài sản tin nhắn, vd "… (mã QC7K2M)": mỗi chiến dịch 1 mã.
// Tìm được thì tạo 1 liên hệ Zalo (đã nhắn thật) trong hộp liên hệ chờ xử lý, có chiến dịch / từ khoá; có mã click thì
// được đẩy về Google Ads như chuyển đổi Zalo khác (sale đánh rác thì rút lại).
import crypto from 'node:crypto';

const DAY = 86400_000, MIN = 60_000;
export const NAME = 'zalo_ads';
const USER_DETAIL = 'https://openapi.zalo.me/v3.0/oa/user/detail';
const CLICK_KEYS = ['gclid', 'gbraid', 'wbraid'];
const ID_RE = /^[A-Za-z0-9_-]{16,200}$/;

// Mã chiến dịch: "QC" + 4 ký tự (chữ hoa / số, bỏ chữ dễ nhầm O 0 I 1)
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function codeOf(campaignId) {
  const h = crypto.createHash('sha1').update('agzalo|' + String(campaignId)).digest();
  return 'QC' + Array.from(h.subarray(0, 4), (b) => ALPHA[b % ALPHA.length]).join('');
}
export const starterOf = (code) => `Chào shop, mình cần tư vấn (mã ${code})`;

// Tìm mã click trong 1 đối tượng bất kỳ (webhook / hồ sơ Zalo): "gclid=…", "gclid:…", khoá gclid, hoặc dynamic_param là mã click trơn
export function findClickIds(obj) {
  const out = {};
  const take = (k, v) => { v = String(v || '').trim(); if (!out[k] && ID_RE.test(v)) out[k] = v; };
  const scanStr = (s) => {
    for (const k of CLICK_KEYS) { const m = new RegExp(`(?:^|[?&#\\s|;,"'])${k}\\s*[=:]\\s*([A-Za-z0-9_-]{16,200})`, 'i').exec(s); if (m) take(k, m[1]); }
  };
  const walk = (x, key, depth) => {
    if (depth > 6 || x == null) return;
    if (typeof x === 'string') {
      let s = x; try { s = decodeURIComponent(x); } catch { /* giữ nguyên */ }
      if (CLICK_KEYS.includes(key)) take(key, s);
      else if (key === 'dynamic_param' && ID_RE.test(s) && /^(Cj|EAIaIQ|0AAAAA)/.test(s)) take('gclid', s); // dynamic_param chỉ chứa mã click
      scanStr(s);
      return;
    }
    if (typeof x !== 'object') return;
    for (const [k, v] of Object.entries(x).slice(0, 80)) walk(v, String(k).toLowerCase(), depth + 1);
  };
  walk(obj, '', 0);
  return out;
}

export function makeZaloAds({ db, settings, zalo = null, fetchImpl = (...a) => fetch(...a), now = () => Date.now() }) {
  // Chiến dịch Google Ads 90 ngày gần nhất (có tên) → mã
  function campaigns() {
    const since = new Date(now() + 7 * 3600_000 - 90 * DAY).toISOString().slice(0, 10);
    return db.prepare(`SELECT campaign_id id, MAX(campaign_name) name, MAX(channel) channel, SUM(clicks) clicks, MAX(date) last FROM ads_daily
      WHERE date >= ? AND campaign_id IS NOT NULL GROUP BY campaign_id ORDER BY SUM(cost) DESC LIMIT 200`).all(since)
      .map((c) => ({ ...c, code: codeOf(c.id), starter: starterOf(codeOf(c.id)) }));
  }
  function campaignByCode(text) {
    const m = String(text || '').toUpperCase().match(/\bQC[A-Z2-9]{4}\b/g);
    if (!m) return null;
    const list = campaigns();
    for (const code of m) { const c = list.find((x) => x.code === code); if (c) return { ...c, code }; }
    return null;
  }
  const campaignOfClick = (ids) => (ids.gclid ? db.prepare('SELECT campaign_id id, campaign_name name, keyword FROM gclid_map WHERE gclid = ?').get(ids.gclid) : null) || null;

  // Gọi từ webhook khi người gửi mới nhắn lần đầu và không khớp lượt bấm Zalo nào trên website.
  // Trả về id liên hệ đã tạo (hoặc null) và có nên tra hồ sơ Zalo không.
  function onFirstMessage({ body = {}, text = '', at = now() } = {}) {
    const ids = findClickIds(body);
    const camp = campaignByCode(text);
    const conv = (ids.gclid || ids.gbraid || ids.wbraid || camp) ? record({ ids, camp, how: Object.keys(ids).length ? 'webhook' : 'code', at }) : null;
    return { conv, lookup: !!(zalo?.connected?.() && !Object.keys(ids).length) };
  }

  function record({ ids = {}, camp = null, how, at = now(), conv = null }) {
    const byClick = campaignOfClick(ids);
    const name = byClick?.name || camp?.name || null;
    const meta = { via: 'message_ads', how, ...(camp ? { code: camp.code } : {}), ...(byClick?.keyword ? { keyword: byClick.keyword } : {}) };
    if (conv) {
      const old = db.prepare('SELECT meta FROM conversions WHERE id = ?').get(conv);
      let m = {}; try { m = JSON.parse(old?.meta || '{}'); } catch { /* bỏ */ }
      db.prepare(`UPDATE conversions SET gclid = COALESCE(gclid, ?), gbraid = COALESCE(gbraid, ?), wbraid = COALESCE(wbraid, ?), utm_campaign = COALESCE(?, utm_campaign), meta = ?,
        uploaded_to_ads = CASE WHEN uploaded_to_ads = 2 THEN 0 ELSE uploaded_to_ads END, upload_error = CASE WHEN uploaded_to_ads = 2 THEN NULL ELSE upload_error END WHERE id = ?`)
        .run(ids.gclid || null, ids.gbraid || null, ids.wbraid || null, name, JSON.stringify({ ...m, ...meta, how: m.how ? `${m.how}+${how}` : how }), conv);
      return conv;
    }
    const r = db.prepare(`INSERT INTO conversions (name, gclid, gbraid, wbraid, utm_source, utm_campaign, page_url, meta, created_at, confirmed_at, confirm_src)
      VALUES (?,?,?,?,'google',?,NULL,?,?,?,'zalo_oa')`).run(NAME, ids.gclid || null, ids.gbraid || null, ids.wbraid || null, name, JSON.stringify(meta), at, at);
    return Number(r.lastInsertRowid);
  }

  // Tra hồ sơ người dùng Zalo OA để lấy mã click (dynamic_param). userId dùng tạm, không lưu.
  async function lookup(userId, { conv = null, senderHash = null, at = now() } = {}) {
    if (!userId || !zalo?.connected?.()) return { ok: false, reason: 'Chưa nối Zalo OA API' };
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 8000);
    let j;
    try {
      const tk = await zalo.token();
      const r = await fetchImpl(`${USER_DETAIL}?data=${encodeURIComponent(JSON.stringify({ user_id: String(userId) }))}`, { headers: { access_token: tk }, signal: ctl.signal });
      j = await r.json().catch(() => ({}));
    } catch (e) { note(`Không đọc được hồ sơ Zalo: ${e.name === 'AbortError' ? 'quá thời gian' : e.message}`, at); return { ok: false, reason: e.message }; }
    finally { clearTimeout(t); }
    if (j.error && j.error !== 0) { note(`Zalo từ chối đọc hồ sơ: ${j.message || j.error}`, at); return { ok: false, reason: j.message || String(j.error) }; }
    const ids = findClickIds(j.data || j);
    if (!Object.keys(ids).length) { note('', at); return { ok: true, found: false }; }
    const id = record({ ids, how: 'profile', at, conv });
    if (senderHash) db.prepare('UPDATE zalo_msgs SET conv_id = ? WHERE sender = ? AND conv_id IS NULL').run(id, senderHash);
    note('', at, true);
    return { ok: true, found: true, conv: id, ids };
  }
  // Ghi trạng thái lần tra gần nhất để hiện trên trang
  function note(err, at, found = false) {
    settings.set({ _zaloAdsLookup: JSON.stringify({ at, err: err || '', found: found ? at : (JSON.parse(settings.get('_zaloAdsLookup') || '{}').found || 0) }) });
  }

  function report({ since, until } = {}) {
    since ??= now() - 30 * DAY; until ??= now() + 1;
    const rows = db.prepare(`SELECT c.id, c.created_at at, c.gclid, c.gbraid, c.wbraid, c.utm_campaign, c.meta, c.uploaded_to_ads, c.upload_error, c.handled,
        m.campaign_name, m.keyword, (SELECT l.status FROM leads l WHERE l.conv_id = c.id LIMIT 1) lead_status
      FROM conversions c LEFT JOIN gclid_map m ON m.gclid = c.gclid WHERE c.name = ? AND c.created_at >= ? AND c.created_at < ? ORDER BY c.created_at DESC`).all(NAME, since, until);
    const items = rows.map((r) => {
      let meta = {}; try { meta = JSON.parse(r.meta || '{}'); } catch { /* bỏ */ }
      const click = !!(r.gclid || r.gbraid || r.wbraid);
      return { id: r.id, at: r.at, campaign: r.campaign_name || r.utm_campaign || '', keyword: r.keyword || meta.keyword || '', code: meta.code || '', click,
        how: click ? 'Mã click Google' : 'Mã chiến dịch trong tin nhắn',
        upload: r.uploaded_to_ads === 1 ? 'Đã đẩy về Google Ads' : r.uploaded_to_ads === -1 ? 'Đẩy lỗi' : r.uploaded_to_ads === 2 ? (r.upload_error || 'Không đẩy') : click ? 'Chờ đẩy' : 'Không có mã click — Google tự đếm',
        status: r.handled === 'junk' ? 'Rác' : r.lead_status === 'won' ? 'Chốt đơn' : r.lead_status ? 'Thành khách' : r.handled === 'none' ? 'Không phải khách' : 'Chờ xử lý' };
    });
    const byCamp = new Map();
    for (const x of items) { const k = x.campaign || '(chưa rõ chiến dịch)'; const v = byCamp.get(k) || { name: k, chats: 0, leads: 0, won: 0 }; v.chats++; if (/Thành khách|Chốt/.test(x.status)) v.leads++; if (x.status === 'Chốt đơn') v.won++; byCamp.set(k, v); }
    // Tin đầu tiên của người gửi mới chưa rõ nguồn (có thể từ quảng cáo nhưng thiếu mã)
    let unknown = 0;
    try { unknown = db.prepare(`SELECT COUNT(DISTINCT sender) n FROM zalo_msgs z WHERE z.event LIKE 'user_send%' AND z.at >= ? AND z.at < ? AND z.conv_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM zalo_msgs p WHERE p.sender = z.sender AND p.event LIKE 'user_send%' AND p.at < z.at - ? AND p.at > z.at - ?)`).get(since, until, 2 * MIN, 7 * DAY).n; } catch { unknown = 0; }
    let lk = {}; try { lk = JSON.parse(settings.get('_zaloAdsLookup') || '{}'); } catch { /* bỏ */ }
    return {
      total: items.length, click: items.filter((x) => x.click).length, code: items.filter((x) => !x.click).length,
      leads: items.filter((x) => /Thành khách|Chốt/.test(x.status)).length, won: items.filter((x) => x.status === 'Chốt đơn').length, unknown,
      items: items.slice(0, 50), campaigns: [...byCamp.values()].sort((a, b) => b.chats - a.chats),
      hook: { ready: !!settings.get('zaloHook.key') && Number(settings.get('_zaloHookAt') || 0) > 0, last: Number(settings.get('_zaloHookAt') || 0) || null },
      api: { connected: !!zalo?.connected?.(), lastAt: lk.at || null, lastErr: lk.err || '', lastFound: lk.found || null },
      codes: campaigns(),
    };
  }
  return { onFirstMessage, lookup, report, campaigns, campaignByCode };
}
