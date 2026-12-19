// Kết nối Google Ads KHÔNG cần developer token: dùng Google Ads Script chạy trong tài khoản quảng cáo.
// Script mỗi giờ: gửi số liệu chiến dịch về đây + lấy danh sách IP đã duyệt để tự chặn.
import { applyScope, ipScoped } from './scope.js';
import { missingClickDays, markClickDays } from './clickdays.js';
import crypto from 'node:crypto';
import { readValues, valueFor, wonValue, marginOf } from './values.js';
import { readCheck, decide } from './convcheck.js';
import { config } from './config.js';
import { validIpOrCidr } from './fraud.js';
import { saveSearchTerms, saveSearchTermsDaily, saveGclidMap, saveImpressionShare, saveAdsDevice, saveConvActions, saveAdsTracking, saveAdsConvDaily, saveLocationLink } from './sync.js';
import { saveInventory } from './inventory.js';
import { SCRIPT7_KINDS } from './rules.js';
import { saveIpBlocks, applyUnblockResults, queuedUnblocks, queueRotation } from './ipblocks.js';

export const SCRIPT_VERSION = 19; // 19: gỡ IP thành công 1 phần báo rõ số lượt lỗi (failed) để Ads Guard giữ lệnh thử lại

const ONLINE_MS = 3 * 86400_000; // coi là "đang kết nối" nếu script gửi dữ liệu trong 3 ngày

export function makeAdsScript({ db, settings }) {
  let rules = null; // gắn sau (quy tắc tự động cần trạng thái script)
  let protect = null; // 🛡 Bảo vệ nâng cao (bản 14)
  let onInventory = null; // gắn sau: kiểm tra quảng cáo bị từ chối / link hỏng ngay khi có dữ liệu mới
  let onChanges = null; // gắn sau: lưu nhật ký thay đổi Google Ads (bản 8)
  function key() {
    let k = settings.get('_scriptKey');
    if (!k) { k = crypto.randomBytes(24).toString('base64url'); settings.set({ _scriptKey: k }); }
    return k;
  }
  function rotateKey() { settings.set({ _scriptKey: crypto.randomBytes(24).toString('base64url') }); }

  function status() {
    const last = Number(settings.get('_scriptLastAt') || 0);
    return {
      connected: !!last && Date.now() - last < ONLINE_MS,
      lastAt: last || null,
      account: settings.get('_scriptAccount') || '',
      queued: db.prepare("SELECT COUNT(*) n FROM ip_flags WHERE status = 'approved'").get().n,
      version: Number(settings.get('_scriptVersion') || 1),
      latest: SCRIPT_VERSION,
      outdated: !!last && Number(settings.get('_scriptVersion') || 1) < SCRIPT_VERSION,
    };
  }

  const keyOk = (k) => {
    const a = Buffer.from(String(k || '')), b = Buffer.from(key());
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  };
  const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
  async function readJson(req, limit = 15_000_000) {
    let s = ''; for await (const c of req) { s += c; if (s.length > limit) throw new Error('too large'); }
    return s ? JSON.parse(s) : {};
  }
  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

  // Các đường dẫn script gọi — xác thực bằng khóa riêng, không dùng cookie
  async function handle(req, res, url) {
    if (!url.pathname.startsWith('/api/ads-script/')) return false;
    const k = req.method === 'GET' ? url.searchParams.get('key') : (req._body = await readJson(req)).key;
    if (!keyOk(k)) { json(res, 403, { error: 'Sai khóa — hãy sao chép lại script mới nhất trong trang Cài đặt' }); return true; }
    const b = req._body || {};

    if (url.pathname === '/api/ads-script/report' && req.method === 'POST') {
      const rows = Array.isArray(b.rows) ? b.rows.slice(0, 50000) : [];
      const st = db.prepare(`INSERT OR REPLACE INTO ads_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
      db.exec('BEGIN');
      try {
        for (const r of rows) {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date) || !r.campaign_id) continue;
          st.run(r.date, String(r.campaign_id), String(r.campaign_name || '').slice(0, 300), String(r.channel || ''), String(r.status || ''),
            num(r.impressions), num(r.clicks), num(r.cost), num(r.conversions), num(r.conv_value), num(r.invalid_clicks), num(r.budget));
        }
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      if (Array.isArray(b.terms_daily)) saveSearchTermsDaily(db, b.terms_daily.slice(0, 50000));
      else if (Array.isArray(b.terms)) saveSearchTerms(db, b.terms.slice(0, 50000));
      if (Array.isArray(b.clicks)) saveGclidMap(db, b.clicks.slice(0, 50000));
      if (Array.isArray(b.click_days)) markClickDays(db, b.click_days.slice(0, 10));
      if (Array.isArray(b.is_rows)) saveImpressionShare(db, b.is_rows.slice(0, 50000));
      if (Array.isArray(b.device_rows)) saveAdsDevice(db, b.device_rows.slice(0, 50000));
      if (Array.isArray(b.conv_actions)) saveConvActions(db, b.conv_actions.slice(0, 500));
      if (b.tracking && typeof b.tracking === 'object') saveAdsTracking(db, b.tracking);
      if (Array.isArray(b.conv_rows)) saveAdsConvDaily(db, b.conv_rows.slice(0, 50000));
      if (b.location && typeof b.location === 'object') saveLocationLink(db, b.location);
      settings.set({ _scriptVersion: String(Number(b.version) || 1), _scriptLastAt: String(Date.now()), _scriptAccount: `${String(b.account?.name || '').slice(0, 200)} (${String(b.account?.id || '').slice(0, 20)})` });
      db.prepare('INSERT INTO sync_log (source, ok, message, at) VALUES (?,?,?,?)').run('google_ads_script', 1, `Nhận ${rows.length} dòng chiến dịch/ngày${Array.isArray(b.terms_daily) ? `, ${b.terms_daily.length} dòng cụm từ tìm kiếm/ngày` : Array.isArray(b.terms) ? `, ${b.terms.length} cụm từ tìm kiếm` : ''}`, Date.now());
      applyScope(db);
      json(res, 200, { ok: true, received: rows.length }); return true;
    }
    // Bản 7: quảng cáo bị từ chối, link đích, nhóm quảng cáo (mỗi giờ) + từ khóa, vị trí đặt QC, vùng địa lý (mỗi ngày)
    if (url.pathname === '/api/ads-script/inventory' && req.method === 'POST') {
      const r = saveInventory(db, b, { source: 'script' });
      applyScope(db);
      if (onInventory) try { onInventory(r); } catch (e) { console.error('[inventory]', e.message); }
      json(res, 200, { ok: true, saved: r }); return true;
    }
    // Bản 8: lịch sử thay đổi trong tài khoản (ai đổi gì, lúc nào) — để đánh giá tác động
    if (url.pathname === '/api/ads-script/changes' && req.method === 'POST') {
      let saved = 0;
      if (onChanges) saved = onChanges(Array.isArray(b.changes) ? b.changes : [], { tzOffsetMin: b.tz_offset != null && Number.isFinite(Number(b.tz_offset)) ? Number(b.tz_offset) : 420 });
      applyScope(db);
      json(res, 200, { ok: true, saved }); return true;
    }
    // Bản 15: chiến dịch thuộc dự án (1 tài khoản Ads chạy nhiều website)
    if (url.pathname === '/api/ads-script/scope' && req.method === 'GET') {
      const ids = config.ads.campaigns || [];
      json(res, 200, { campaigns: ids, ip: ipScoped() ? ids : [], clickDays: missingClickDays(db, Date.now(), 5) }); return true; // bản 16: ngày cần tra lại click
    }
    if (url.pathname === '/api/ads-script/ips' && req.method === 'GET') {
      const ips = db.prepare("SELECT ip FROM ip_flags WHERE status = 'approved' ORDER BY decided_at LIMIT 200").all().map((r) => r.ip).filter((ip) => validIpOrCidr(ip));
      json(res, 200, { ips }); return true;
    }
    if (url.pathname === '/api/ads-script/ip-result' && req.method === 'POST') {
      const up = db.prepare("UPDATE ip_flags SET status = ?, push_result = ?, decided_at = ? WHERE ip = ? AND status = 'approved'");
      for (const r of Array.isArray(b.results) ? b.results : []) {
        up.run(r.ok ? 'pushed' : 'push_failed', String(r.message || '').slice(0, 500), Date.now(), String(r.ip));
      }
      json(res, 200, { ok: true }); return true;
    }
    // Bản 14: 🛡 loại trừ IP cấp tài khoản (Performance Max / YouTube) + đối tượng "Ads Guard - Click ảo"
    if (url.pathname === '/api/ads-script/account-ips' && req.method === 'GET') {
      const on = !!protect?.cfg().account && !ipScoped(); // IP cấp tài khoản ảnh hưởng mọi website → tắt khi dự án chỉ giữ vài chiến dịch
      json(res, 200, { on, want: on ? protect.accountWant() : [], ours: on ? db.prepare('SELECT ip FROM acct_ip_ours').all().map((r) => r.ip) : [] }); return true;
    }
    if (url.pathname === '/api/ads-script/account-ips-result' && req.method === 'POST') {
      protect?.accountReport({ present: Array.isArray(b.present) ? b.present.slice(0, 1000).map((x) => ({ ip: String(x?.[0] ?? ''), id: String(x?.[1] ?? '') })) : [],
        added: Array.isArray(b.added) ? b.added.slice(0, 1000) : [], removed: Array.isArray(b.removed) ? b.removed.slice(0, 1000) : [], error: b.error || '' });
      json(res, 200, { ok: true }); return true;
    }
    if (url.pathname === '/api/ads-script/audience' && req.method === 'GET') {
      const c = protect?.cfg() || {};
      const { FRAUD_LIST } = await import('./protect.js'); const { fraudListSpec } = await import('./google.js');
      json(res, 200, { on: !!(c.audience && c.aw), name: FRAUD_LIST, spec: fraudListSpec(FRAUD_LIST) }); return true;
    }
    if (url.pathname === '/api/ads-script/audience-result' && req.method === 'POST') { json(res, 200, protect ? protect.audienceReport(b) : { ok: true }); return true; }
    // Bản 11: danh sách IP đang chặn + lệnh bỏ chặn
    if (url.pathname === '/api/ads-script/ip-unblocks' && req.method === 'GET') { try { queueRotation(db, settings); } catch (e) { console.error('[rotate]', e.message); } json(res, 200, { items: queuedUnblocks(db, Number(settings.get('_scriptVersion') || 1)), sig: settings.get('_ipBlocksSig') || '', scope: ipScoped() ? (config.ads.campaigns || []) : null }); return true; } // bản 18: phạm vi gỡ
    if (url.pathname === '/api/ads-script/ip-unblock-result' && req.method === 'POST') { json(res, 200, { ok: true, n: applyUnblockResults(db, b.results) }); return true; }
    if (url.pathname === '/api/ads-script/ip-blocks' && req.method === 'POST') {
      // Script chỉ gửi "same" khi dấu vân tay trùng với bản server đang giữ → chỉ cập nhật giờ
      if (b.same && b.sig && b.sig === settings.get('_ipBlocksSig')) { settings.set({ _ipBlocksAt: String(Date.now()) }); json(res, 200, { ok: true, same: true }); return true; }
      const rows = Array.isArray(b.camps) ? b.camps.flatMap((c) => (Array.isArray(c?.ips) ? c.ips : []).map((x) => ({ campaign_id: c.id, campaign_name: c.name, channel: c.channel, status: c.status, ip: x?.[0], criterion_id: x?.[1] }))) : b.blocks;
      const nb = saveIpBlocks(db, settings, rows, 'script', b.sig); applyScope(db);
      json(res, 200, { ok: true, n: nb }); return true;
    }
    if (url.pathname === '/api/ads-script/negatives' && req.method === 'GET') {
      json(res, 200, { items: db.prepare("SELECT id, campaign_id, text, match_type FROM neg_queue WHERE status = 'approved' LIMIT 200").all() }); return true;
    }
    if (url.pathname === '/api/ads-script/negative-result' && req.method === 'POST') {
      const up = db.prepare("UPDATE neg_queue SET status = ?, result = ?, done_at = ? WHERE id = ? AND status = 'approved'");
      for (const r of Array.isArray(b.results) ? b.results : []) up.run(r.ok ? 'pushed' : 'push_failed', String(r.message || '').slice(0, 500), Date.now(), Number(r.id));
      json(res, 200, { ok: true }); return true;
    }
    // Chuyển đổi website có GCLID (chờ ≥ 3 giờ để Google kịp ghi nhận lượt click) + đơn chốt kèm doanh thu
    if (url.pathname === '/api/ads-script/conversions' && req.method === 'GET') {
      const conv = settings.get('offlineViaScript') === '1';
      const won = settings.get('wonViaScript') === '1' && Number(settings.get('_scriptVersion') || 1) >= 3;
      if (!conv && !won) { json(res, 200, { enabled: false, items: [] }); return true; }
      const fmt = (ms) => `${new Date(ms + 7 * 3600_000).toISOString().replace(/[-:]/g, '').replace('T', ' ').slice(0, 15)} Asia/Ho_Chi_Minh`; // yyyyMMdd HHmmss (giờ VN)
      const items = [];
      if (conv) {
        const vc = readValues(settings), chk = readCheck(settings);
        const rows = db.prepare(`SELECT c.id, c.name, c.gclid, c.value, c.currency, c.created_at, c.meta, c.session_id, c.chk_left, c.chk_away, c.confirmed_at, s.device
          FROM conversions c LEFT JOIN sessions s ON s.id = c.session_id
          WHERE c.gclid IS NOT NULL AND c.gclid != '' AND c.suspicious = 0 AND c.uploaded_to_ads = 0 AND c.created_at < ? AND c.created_at > ? ORDER BY c.created_at LIMIT 2000`)
          .all(Date.now() - vc.holdHours * 3600_000, Date.now() - 85 * 86400_000);
        const skip = db.prepare('UPDATE conversions SET uploaded_to_ads = 2, upload_error = ? WHERE id = ?');
        for (const r of rows) {
          const d = decide(db, r, chk, Date.now(), r.device ?? null); // chỉ đẩy liên hệ thật (convcheck.js)
          if (d.wait) continue;
          if (d.skip) { skip.run(d.reason, r.id); continue; }
          const v = valueFor(db, r, vc);
          if (v.value === null) { skip.run(v.reason, r.id); continue; }
          items.push({ id: r.id, gclid: r.gclid, name: config.offlineConvName, time: fmt(r.created_at), value: v.value, currency: r.currency || 'VND' });
        }
      }
      if (won) {
        const rows = db.prepare(`SELECT id, gclid, value, won_at, created_at FROM leads WHERE status = 'won' AND won_uploaded = 0 AND gclid IS NOT NULL AND gclid != ''
          AND won_at < ? AND created_at > ? ORDER BY won_at LIMIT 1000`).all(Date.now() - 3 * 3600_000, Date.now() - 85 * 86400_000);
        const vcw = readValues(settings), mg = marginOf(settings); // F2.2 doanh thu hoặc lãi gộp — như khi gửi qua API (sync.js)
        for (const r of rows) items.push({ id: 'L' + r.id, gclid: r.gclid, name: config.wonConvName, time: fmt(Math.max(r.won_at, r.created_at + 60_000)), value: wonValue(r.value, vcw, mg), currency: 'VND' });
      }
      json(res, 200, { enabled: true, name: config.offlineConvName, items });
      return true;
    }
    if (url.pathname === '/api/ads-script/conversion-result' && req.method === 'POST') {
      const up = db.prepare('UPDATE conversions SET uploaded_to_ads = ?, upload_error = ? WHERE id = ?');
      const upL = db.prepare('UPDATE leads SET won_uploaded = ?, won_upload_error = ? WHERE id = ?');
      const err = b.ok ? null : String(b.message || '').slice(0, 300);
      for (const id of Array.isArray(b.ids) ? b.ids.slice(0, 5000) : []) {
        if (/^L\d+$/.test(String(id))) upL.run(b.ok ? 1 : -1, err, Number(String(id).slice(1)));
        else up.run(b.ok ? 1 : -1, err, Number(id));
      }
      json(res, 200, { ok: true }); return true;
    }
    // Quy tắc tự động đã duyệt: tạm dừng / bật chiến dịch, giảm giá thầu theo thiết bị / khung giờ
    if (url.pathname === '/api/ads-script/actions' && req.method === 'GET') {
      // Script bản cũ (<5) chưa biết đổi ngân sách / lịch giờ vàng → để lại chờ Sếp dán bản mới
      const v = Number(settings.get('_scriptVersion') || 1);
      const items = rules ? rules.scriptQueue({ filter: (a) => (v >= 5 || (a.kind !== 'budget' && !(a.kind === 'schedule_bid' && a.params.replaceOwned)))
        && (v >= 7 || !SCRIPT7_KINDS.includes(a.kind)) }) : [];
      json(res, 200, { items }); return true;
    }
    if (url.pathname === '/api/ads-script/action-result' && req.method === 'POST') {
      for (const r of Array.isArray(b.results) ? b.results.slice(0, 200) : []) {
        const row = db.prepare("SELECT status, kind, claimed_by FROM rule_actions WHERE id = ?").get(Number(r.id));
        // Lệnh tạm dừng Script đã nhận nhưng báo kết quả sau khi hết hạn: chiến dịch ĐÃ dừng thật → vẫn ghi kết quả để tự bật lại
        const late = row?.status === 'expired' && row.kind === 'pause' && row.claimed_by === 'script';
        if (row?.status === 'approved' || late) rules?.markResult(Number(r.id), !!r.ok, String(r.message || '').slice(0, 500), Date.now(), Array.isArray(r.campaigns) ? r.campaigns.map(String) : null);
      }
      json(res, 200, { ok: true }); return true;
    }
    json(res, 404, { error: 'not found' }); return true;
  }

  function code(baseUrl) {
    return SCRIPT.replace('__SERVER__', baseUrl).replace('__KEY__', key());
  }

  return { handle, status, code, rotateKey, setRules: (r) => { rules = r; }, setProtect: (p) => { protect = p; }, onInventory: (fn) => { onInventory = fn; }, onChanges: (fn) => { onChanges = fn; } };
}

// ===== Mã dán vào Google Ads → Công cụ → Hành động hàng loạt → Tập lệnh =====
const SCRIPT = `/**
 * Ads Guard — kết nối Google Ads (không cần developer token)   Phiên bản ${SCRIPT_VERSION}
 * Lịch chạy khuyến nghị: Hàng giờ.
 * - Gửi số liệu 30 ngày của các chiến dịch + cụm từ tìm kiếm về Ads Guard
 * - Chặn (loại trừ) các IP / dải IP click ảo đã được duyệt; bỏ chặn IP theo lệnh từ Ads Guard và gửi danh sách IP đang chặn
 * - Thêm từ khóa phủ định đã được duyệt
 * - Tải chuyển đổi website và đơn chốt kèm doanh thu (theo GCLID) về Google Ads nếu đã bật trong Ads Guard
 * - Gửi GCLID → chiến dịch / từ khóa để biết lead đến từ từ khóa nào
 * - Gửi tỷ lệ hiển thị (mức cạnh tranh) của chiến dịch Search
 * - Thực hiện quy tắc tự động đã duyệt: tạm dừng / bật chiến dịch, giá thầu theo thiết bị / khung giờ, ngân sách,
 *   thêm từ khóa đang ra đơn, tạo mẫu quảng cáo (ở trạng thái tạm dừng), loại trừ vị trí đặt quảng cáo rác / vùng ngoài khu vực bán
 * - Gửi danh sách quảng cáo bị từ chối, link đích, từ khóa đang có, vị trí đặt quảng cáo, chi phí theo tỉnh/thành
 * - Gửi lịch sử thay đổi trong tài khoản (ai đổi gì, lúc nào) để đánh giá thay đổi nào làm tốt lên / xấu đi
 * - Chỉ chặn IP / đổi giá thầu trên các chiến dịch thuộc dự án (khi 1 tài khoản chạy nhiều website)
 * - Gửi chi phí theo thiết bị, cài đặt các hành động chuyển đổi và cài đặt đo lường (tự gắn thẻ, chuyển đổi nâng cao) để kiểm tra
 * KHÔNG chia sẻ đoạn mã này: nó chứa khóa riêng của hệ thống.
 */
var SERVER = '__SERVER__';
var KEY = '__KEY__';
var VERSION = ${SCRIPT_VERSION};
var IP_CAMPAIGN_TYPES = ['SEARCH', 'DISPLAY', 'VIDEO']; // Google chỉ cho chặn IP ở các loại này

var START = Date.now();
var SCOPE = { campaigns: [], ip: [] }; // rỗng = cả tài khoản
function inS(list, id) { return !list || !list.length || list.indexOf(String(id).split('/').pop()) >= 0; }
var TIME_BUDGET_MS = 20 * 60 * 1000; // dừng việc IP sau 20 phút, chừa thời gian cho các bước khác

function main() {
  START = Date.now();
  try { SCOPE = call('/api/ads-script/scope', 'get'); } catch (e) { Logger.log('Không lấy được danh sách chiến dịch của dự án: ' + e); }
  var steps = [sendReport, sendInventory, sendChanges, unblockIps, blockApprovedIps, sendIpBlocks, syncAccountIps, syncAudience, addNegatives, uploadConversions, runRuleActions];
  for (var i = 0; i < steps.length; i++) {
    try { steps[i](); } catch (e) { Logger.log('LỖI ở bước ' + steps[i].name + ': ' + e); }
  }
}

function call(path, method, body) {
  var opt = { method: method, muteHttpExceptions: true, contentType: 'application/json' };
  if (body) { body.key = KEY; opt.payload = JSON.stringify(body); }
  var url = SERVER + path + (method === 'get' ? '?key=' + encodeURIComponent(KEY) : '');
  var res = UrlFetchApp.fetch(url, opt);
  if (res.getResponseCode() >= 300) throw new Error('Ads Guard trả lỗi ' + res.getResponseCode() + ': ' + res.getContentText());
  return JSON.parse(res.getContentText());
}

function customerId() { return AdsApp.currentAccount().getCustomerId().replace(/-/g, ''); }

function sendReport() {
  var acc = AdsApp.currentAccount();
  var tz = acc.getTimeZone();
  var to = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  var from = Utilities.formatDate(new Date(Date.now() - 30 * 86400000), tz, 'yyyy-MM-dd');
  var it = AdsApp.search(
    "SELECT segments.date, campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, " +
    "campaign_budget.amount_micros, metrics.impressions, metrics.clicks, metrics.cost_micros, " +
    "metrics.conversions, metrics.conversions_value, metrics.invalid_clicks " +
    "FROM campaign WHERE segments.date BETWEEN '" + from + "' AND '" + to + "' AND campaign.status != 'REMOVED'");
  var rows = [];
  while (it.hasNext()) {
    var r = it.next();
    rows.push({
      date: r.segments.date, campaign_id: r.campaign.id, campaign_name: r.campaign.name,
      status: r.campaign.status, channel: r.campaign.advertisingChannelType,
      budget: Number(r.campaignBudget ? r.campaignBudget.amountMicros : 0) / 1e6,
      impressions: Number(r.metrics.impressions || 0), clicks: Number(r.metrics.clicks || 0),
      cost: Number(r.metrics.costMicros || 0) / 1e6, conversions: Number(r.metrics.conversions || 0),
      conv_value: Number(r.metrics.conversionsValue || 0), invalid_clicks: Number(r.metrics.invalidClicks || 0)
    });
  }
  // Cụm từ tìm kiếm theo ngày: lần đầu mỗi ngày lấy 30 ngày, các lần sau chỉ lấy 3 ngày gần nhất (số liệu chuyển đổi còn cập nhật)
  var terms = [], props = null, fullKey = 'ag_terms_full';
  try { props = PropertiesService.getScriptProperties(); } catch (e) { props = null; }
  var full = !props || props.getProperty(fullKey) !== to;
  var tFrom = full ? from : Utilities.formatDate(new Date(Date.now() - 2 * 86400000), tz, 'yyyy-MM-dd');
  var st = AdsApp.search(
    "SELECT segments.date, search_term_view.search_term, campaign.id, campaign.name, ad_group.id, ad_group.name, " +
    "metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions " +
    "FROM search_term_view WHERE segments.date BETWEEN '" + tFrom + "' AND '" + to + "' AND metrics.clicks > 0 ORDER BY metrics.cost_micros DESC");
  while (st.hasNext() && terms.length < 25000) {
    var t = st.next();
    terms.push({
      date: t.segments.date, term: t.searchTermView.searchTerm, campaign_id: t.campaign.id, campaign_name: t.campaign.name,
      ad_group_id: t.adGroup.id, ad_group_name: t.adGroup.name,
      impressions: Number(t.metrics.impressions || 0), clicks: Number(t.metrics.clicks || 0),
      cost: Number(t.metrics.costMicros || 0) / 1e6, conversions: Number(t.metrics.conversions || 0)
    });
  }
  var clicks = [];
  try {
    var cdays = [Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd'), Utilities.formatDate(new Date(Date.now() - 86400000), tz, 'yyyy-MM-dd')].concat(SCOPE.clickDays || []);
    for (var d = 0; d < cdays.length; d++) {
      var day = cdays[d];
      var cv = AdsApp.search(
        "SELECT click_view.gclid, click_view.keyword_info.text, click_view.keyword_info.match_type, campaign.id, campaign.name, ad_group.name, segments.date " +
        "FROM click_view WHERE segments.date = '" + day + "'");
      while (cv.hasNext() && clicks.length < 50000) {
        var c = cv.next(), kw = c.clickView.keywordInfo || {};
        clicks.push({ gclid: c.clickView.gclid, date: c.segments.date, campaign_id: c.campaign.id, campaign_name: c.campaign.name,
          ad_group_name: c.adGroup ? c.adGroup.name : '', keyword: kw.text || '', match_type: kw.matchType || '' });
      }
    }
  } catch (e) { Logger.log('Không lấy được click_view: ' + e); }
  var isRows = [];
  try {
    var is = AdsApp.search(
      "SELECT segments.date, campaign.id, metrics.impressions, metrics.search_impression_share, metrics.search_rank_lost_impression_share, " +
      "metrics.search_budget_lost_impression_share, metrics.search_top_impression_share, metrics.search_absolute_top_impression_share " +
      "FROM campaign WHERE segments.date BETWEEN '" + from + "' AND '" + to + "' AND campaign.advertising_channel_type = 'SEARCH' AND metrics.impressions > 0");
    while (is.hasNext()) {
      var x = is.next(), m = x.metrics;
      isRows.push({ date: x.segments.date, campaign_id: x.campaign.id, impressions: Number(m.impressions || 0),
        search_is: m.searchImpressionShare, rank_lost: m.searchRankLostImpressionShare, budget_lost: m.searchBudgetLostImpressionShare,
        top_is: m.searchTopImpressionShare, abs_top_is: m.searchAbsoluteTopImpressionShare });
    }
  } catch (e) { Logger.log('Không lấy được tỷ lệ hiển thị: ' + e); }
  // Bản 9: chi phí theo thiết bị + các hành động chuyển đổi (kiểm tra cài đặt đo lường)
  var devRows = [], convActs = null, tracking = null;
  try {
    var dv = AdsApp.search(
      "SELECT segments.date, segments.device, campaign.id, campaign.name, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions " +
      "FROM campaign WHERE segments.date BETWEEN '" + from + "' AND '" + to + "' AND campaign.status != 'REMOVED' AND metrics.impressions > 0");
    while (dv.hasNext()) {
      var y = dv.next();
      devRows.push({ date: y.segments.date, device: y.segments.device, campaign_id: y.campaign.id, campaign_name: y.campaign.name,
        impressions: Number(y.metrics.impressions || 0), clicks: Number(y.metrics.clicks || 0), cost: Number(y.metrics.costMicros || 0) / 1e6, conversions: Number(y.metrics.conversions || 0) });
    }
  } catch (e) { Logger.log('Không lấy được số liệu theo thiết bị: ' + e); }
  // Bản 17: chuyển đổi theo từng hành động (tách "Hành động tại địa phương" của Google Maps) + đã liên kết Google Business Profile chưa
  var convRows = [], location = null;
  try {
    var cv = AdsApp.search(
      "SELECT segments.date, campaign.id, campaign.name, segments.conversion_action, segments.conversion_action_name, segments.conversion_action_category, " +
      "metrics.conversions, metrics.all_conversions FROM campaign WHERE segments.date BETWEEN '" + from + "' AND '" + to + "' AND campaign.status != 'REMOVED' AND metrics.all_conversions > 0");
    while (cv.hasNext()) {
      var z = cv.next();
      convRows.push({ date: z.segments.date, campaign_id: z.campaign.id, campaign_name: z.campaign.name, action_id: String(z.segments.conversionAction || '').split('/').pop(),
        action_name: z.segments.conversionActionName || '', category: z.segments.conversionActionCategory || '',
        conversions: Number(z.metrics.conversions || 0), all_conv: Number(z.metrics.allConversions || 0) });
    }
  } catch (e) { Logger.log('Không lấy được chuyển đổi theo hành động: ' + e); }
  if (full) {
    try {
      var ls = AdsApp.search("SELECT asset_set.id, asset_set.type FROM customer_asset_set WHERE asset_set.type IN ('LOCATION_SYNC', 'BUSINESS_PROFILE_DYNAMIC_LOCATION_GROUP') AND customer_asset_set.status = 'ENABLED'");
      var nls = 0; while (ls.hasNext()) { ls.next(); nls++; }
      location = { linked: nls > 0, sets: nls };
    } catch (e) { Logger.log('Không đọc được tiện ích vị trí: ' + e); }
  }
  if (full) {
    try {
      var stat = {};
      var cs = AdsApp.search("SELECT segments.conversion_action, metrics.all_conversions, metrics.conversions FROM customer WHERE segments.date DURING LAST_30_DAYS");
      while (cs.hasNext()) { var q = cs.next(); stat[String(q.segments.conversionAction).split('/').pop()] = q.metrics; }
      var ca = AdsApp.search("SELECT conversion_action.id, conversion_action.name, conversion_action.status, conversion_action.type, conversion_action.category, " +
        "conversion_action.primary_for_goal, conversion_action.counting_type, conversion_action.click_through_lookback_window_days, " +
        "conversion_action.include_in_conversions_metric, conversion_action.origin FROM conversion_action WHERE conversion_action.status != 'REMOVED'");
      convActs = [];
      while (ca.hasNext()) {
        var a = ca.next().conversionAction, mm = stat[String(a.id)] || {};
        convActs.push({ id: a.id, name: a.name, status: a.status, type: a.type, category: a.category, primary: a.primaryForGoal ? 1 : 0, counting: a.countingType,
          lookback: Number(a.clickThroughLookbackWindowDays || 0), in_conv: a.includeInConversionsMetric ? 1 : 0, origin: a.origin || '',
          all_conv: Number(mm.allConversions || 0), conv: Number(mm.conversions || 0) });
      }
    } catch (e) { Logger.log('Không lấy được hành động chuyển đổi: ' + e); convActs = null; }
    try {
      var cu = AdsApp.search("SELECT customer.auto_tagging_enabled, customer.conversion_tracking_setting.accepted_customer_data_terms FROM customer");
      if (cu.hasNext()) { var c0 = cu.next().customer, ct = c0.conversionTrackingSetting || {};
        tracking = { autoTagging: !!c0.autoTaggingEnabled, ecl: null, terms: ct.acceptedCustomerDataTerms == null ? null : !!ct.acceptedCustomerDataTerms };
        try { var ce = AdsApp.search("SELECT customer.conversion_tracking_setting.enhanced_conversions_for_leads_enabled FROM customer");
          if (ce.hasNext()) { var cs = ce.next().customer.conversionTrackingSetting || {}; if (cs.enhancedConversionsForLeadsEnabled != null) tracking.ecl = !!cs.enhancedConversionsForLeadsEnabled; }
        } catch (e2) { /* Google không còn cho đọc cột này */ } }
    } catch (e) { Logger.log('Không lấy được cài đặt đo lường: ' + e); }
  }
  var body = { version: VERSION, account: { id: acc.getCustomerId(), name: acc.getName() }, rows: rows, terms_daily: terms, clicks: clicks, click_days: SCOPE.clickDays || [], is_rows: isRows, device_rows: devRows };
  if (convActs) body.conv_actions = convActs;
  body.conv_rows = convRows;
  if (location) body.location = location;
  if (tracking) body.tracking = tracking;
  var out = call('/api/ads-script/report', 'post', body);
  if (props && full) { try { props.setProperty(fullKey, to); } catch (e) { /* bỏ qua */ } }
  Logger.log('Đã gửi ' + out.received + ' dòng số liệu, ' + terms.length + ' cụm từ tìm kiếm, ' + clicks.length + ' click về Ads Guard');
}

function sendInventory() {
  var tz = AdsApp.currentAccount().getTimeZone();
  var today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  var from = Utilities.formatDate(new Date(Date.now() - 30 * 86400000), tz, 'yyyy-MM-dd');
  var range = "segments.date BETWEEN '" + from + "' AND '" + today + "'";
  var props = null, dayKey = 'ag_inv_day';
  try { props = PropertiesService.getScriptProperties(); } catch (e) { props = null; }
  var daily = !props || props.getProperty(dayKey) !== today;
  var body = { version: VERSION, ads: [], urls: [], ad_groups: [] };
  // Quảng cáo đang chạy: trạng thái duyệt + link đích (mỗi lần chạy, để báo ngay khi bị từ chối / link hỏng)
  var urls = {}, groups = {};
  var it = AdsApp.search("SELECT ad_group_ad.ad.id, ad_group_ad.ad.type, ad_group_ad.ad.final_urls, ad_group_ad.policy_summary.approval_status, " +
    "ad_group_ad.policy_summary.review_status, ad_group_ad.policy_summary.policy_topic_entries, ad_group.id, ad_group.name, campaign.id, campaign.name " +
    "FROM ad_group_ad WHERE ad_group_ad.status = 'ENABLED' AND ad_group.status = 'ENABLED' AND campaign.status = 'ENABLED'");
  while (it.hasNext()) {
    var r = it.next(), a = r.adGroupAd, ps = a.policySummary || {}, fu = (a.ad.finalUrls || [])[0] || '';
    if (fu) { var u = urls[fu] || (urls[fu] = { url: fu, ads: 0, campaigns: [] }); u.ads++; if (u.campaigns.indexOf(r.campaign.name) < 0 && u.campaigns.length < 10) u.campaigns.push(r.campaign.name); }
    var g = groups[r.adGroup.id] || (groups[r.adGroup.id] = { ad_group_id: r.adGroup.id, ad_group_name: r.adGroup.name, campaign_id: r.campaign.id, campaign_name: r.campaign.name, final_url: fu, rsa: 0 });
    if (a.ad.type === 'RESPONSIVE_SEARCH_AD') g.rsa++;
    if (!g.final_url && fu) g.final_url = fu;
    if (ps.approvalStatus && ps.approvalStatus !== 'APPROVED' && body.ads.length < 3000) {
      var topics = [], te = ps.policyTopicEntries || [];
      for (var t = 0; t < te.length; t++) if (te[t].topic) topics.push(te[t].topic);
      body.ads.push({ ad_id: a.ad.id, ad_group_id: r.adGroup.id, ad_group_name: r.adGroup.name, campaign_id: r.campaign.id, campaign_name: r.campaign.name,
        type: a.ad.type, approval: ps.approvalStatus, review: ps.reviewStatus, final_url: fu, topics: topics });
    }
  }
  for (var k in urls) body.urls.push(urls[k]);
  for (var gk in groups) body.ad_groups.push(groups[gk]);
  if (daily) {
    // Từ khóa đang có (để đề xuất thêm từ khóa không bị trùng)
    body.keywords = [];
    var kw = AdsApp.search("SELECT ad_group.id, campaign.id, ad_group_criterion.keyword.text, ad_group_criterion.keyword.match_type FROM ad_group_criterion " +
      "WHERE ad_group_criterion.type = 'KEYWORD' AND ad_group_criterion.status != 'REMOVED' AND ad_group_criterion.negative = FALSE AND campaign.status != 'REMOVED'");
    while (kw.hasNext() && body.keywords.length < 100000) {
      var x = kw.next();
      body.keywords.push({ ad_group_id: x.adGroup.id, campaign_id: x.campaign.id, text: x.adGroupCriterion.keyword.text, match_type: x.adGroupCriterion.keyword.matchType });
    }
    // Vị trí đặt quảng cáo 30 ngày (Display / Video; Performance Max chỉ có lượt hiển thị)
    body.placements = [];
    try {
      var pl = AdsApp.search("SELECT group_placement_view.placement, group_placement_view.placement_type, group_placement_view.display_name, group_placement_view.target_url, " +
        "campaign.id, campaign.name, campaign.advertising_channel_type, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions " +
        "FROM group_placement_view WHERE " + range + " AND metrics.impressions > 0 ORDER BY metrics.cost_micros DESC LIMIT 5000");
      while (pl.hasNext()) {
        var p = pl.next(), v = p.groupPlacementView;
        body.placements.push({ placement: v.placement, type: v.placementType, name: v.displayName, target_url: v.targetUrl, campaign_id: p.campaign.id, campaign_name: p.campaign.name,
          channel: p.campaign.advertisingChannelType, impressions: Number(p.metrics.impressions || 0), clicks: Number(p.metrics.clicks || 0),
          cost: Number(p.metrics.costMicros || 0) / 1e6, conversions: Number(p.metrics.conversions || 0) });
      }
    } catch (e) { Logger.log('Không lấy được vị trí đặt quảng cáo: ' + e); }
    try {
      var pm = AdsApp.search("SELECT performance_max_placement_view.placement, performance_max_placement_view.placement_type, performance_max_placement_view.display_name, " +
        "performance_max_placement_view.target_url, campaign.id, campaign.name, metrics.impressions FROM performance_max_placement_view " +
        "WHERE " + range + " AND metrics.impressions > 0 ORDER BY metrics.impressions DESC LIMIT 3000");
      while (pm.hasNext()) {
        var q = pm.next(), w = q.performanceMaxPlacementView;
        body.placements.push({ placement: w.placement, type: w.placementType, name: w.displayName, target_url: w.targetUrl, campaign_id: q.campaign.id, campaign_name: q.campaign.name,
          channel: 'PERFORMANCE_MAX', impressions: Number(q.metrics.impressions || 0), clicks: 0, cost: 0, conversions: 0 });
      }
    } catch (e) { Logger.log('Không lấy được vị trí Performance Max: ' + e); }
    // Chi phí theo tỉnh/thành nơi người xem đang ở
    body.geo = [];
    try { body.geo = geoRows(range); } catch (e) { Logger.log('Không lấy được số liệu theo vùng: ' + e); delete body.geo; }
  }
  var out = call('/api/ads-script/inventory', 'post', body);
  if (props && daily) { try { props.setProperty(dayKey, today); } catch (e) { /* bỏ qua */ } }
  Logger.log('Đã gửi danh mục: ' + JSON.stringify(out.saved));
}

// Lịch sử thay đổi (Google giữ 30 ngày): lần đầu mỗi ngày lấy 28 ngày, các lần sau chỉ lấy 2 ngày gần nhất
function sendChanges() {
  var tz = AdsApp.currentAccount().getTimeZone();
  var today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  var props = null, dayKey = 'ag_chg_day';
  try { props = PropertiesService.getScriptProperties(); } catch (e) { props = null; }
  var full = !props || props.getProperty(dayKey) !== today;
  var from = Utilities.formatDate(new Date(Date.now() - (full ? 28 : 2) * 86400000), tz, 'yyyy-MM-dd');
  var off = NaN;
  try { var z = Utilities.formatDate(new Date(), tz, 'Z'); off = (z.charAt(0) === '-' ? -1 : 1) * (Number(z.substr(1, 2)) * 60 + Number(z.substr(3, 2))); } catch (e) { off = NaN; }
  // Ngân sách → chiến dịch (thay đổi ngân sách không ghi kèm chiến dịch)
  var budgets = {};
  var bi = AdsApp.search("SELECT campaign.id, campaign.campaign_budget FROM campaign WHERE campaign.status != 'REMOVED'");
  while (bi.hasNext()) { var b = bi.next(); if (b.campaign && b.campaign.campaignBudget && !budgets[b.campaign.campaignBudget]) budgets[b.campaign.campaignBudget] = String(b.campaign.id); }
  var it = AdsApp.search("SELECT change_event.change_date_time, change_event.change_resource_type, change_event.change_resource_name, change_event.changed_fields, " +
    "change_event.old_resource, change_event.new_resource, change_event.user_email, change_event.client_type, change_event.resource_change_operation, " +
    "change_event.campaign, change_event.ad_group FROM change_event WHERE change_event.change_date_time >= '" + from + "' " +
    "AND change_event.change_date_time <= '" + today + " 23:59:59' ORDER BY change_event.change_date_time DESC LIMIT 10000");
  var changes = [];
  var small = function (o) { if (!o) return null; var t = JSON.stringify(o); return t.length > 3500 ? null : o; };
  while (it.hasNext() && changes.length < 8000) {
    var c = it.next().changeEvent;
    if (!c) continue;
    var f = c.changedFields;
    if (f && typeof f === 'object') f = (f.paths || []).join(',');
    var cid = c.campaign ? String(c.campaign).split('/').pop() : '';
    if (!cid && c.changeResourceType === 'CAMPAIGN_BUDGET') cid = budgets[c.changeResourceName] || '';
    changes.push({ at: c.changeDateTime, type: c.changeResourceType, resource: c.changeResourceName, fields: f || '', old: small(c.oldResource), 'new': small(c.newResource),
      user: c.userEmail || '', client: c.clientType || '', op: c.resourceChangeOperation || '', campaign_id: cid, ad_group_id: c.adGroup ? String(c.adGroup).split('/').pop() : '' });
  }
  var out = call('/api/ads-script/changes', 'post', { version: VERSION, tz_offset: off, changes: changes });
  if (props && full) { try { props.setProperty(dayKey, today); } catch (e) { /* bỏ qua */ } }
  Logger.log('Đã gửi ' + changes.length + ' thay đổi trong tài khoản (' + out.saved + ' thay đổi mới)');
}

function geoRows(range) {
  var rows = [], byProvince = true, it;
  var q = function (seg) {
    return AdsApp.search("SELECT campaign.id, campaign.name, geographic_view.country_criterion_id" + (seg ? ", segments.geo_target_province" : "") +
      ", metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM geographic_view WHERE " + range +
      " AND geographic_view.location_type = 'LOCATION_OF_PRESENCE' AND metrics.impressions > 0");
  };
  try { it = q(true); } catch (e) { it = q(false); byProvince = false; }
  var ids = {};
  while (it.hasNext()) {
    var r = it.next(), country = String(r.geographicView.countryCriterionId || '');
    var geo = (byProvince && r.segments && r.segments.geoTargetProvince) || ('geoTargetConstants/' + country);
    ids[geo] = 1;
    rows.push({ campaign_id: r.campaign.id, campaign_name: r.campaign.name, geo_id: geo, country_id: country, impressions: Number(r.metrics.impressions || 0),
      clicks: Number(r.metrics.clicks || 0), cost: Number(r.metrics.costMicros || 0) / 1e6, conversions: Number(r.metrics.conversions || 0) });
  }
  var list = Object.keys(ids).slice(0, 1000), names = {};
  for (var i = 0; i < list.length; i += 200) {
    var part = list.slice(i, i + 200).map(function (x) { return "'" + x.replace(/'/g, '') + "'"; }).join(',');
    var g = AdsApp.search("SELECT geo_target_constant.resource_name, geo_target_constant.canonical_name, geo_target_constant.target_type FROM geo_target_constant " +
      "WHERE geo_target_constant.resource_name IN (" + part + ")");
    while (g.hasNext()) { var c = g.next().geoTargetConstant; names[c.resourceName] = c; }
  }
  for (var j = 0; j < rows.length; j++) {
    var n = names[rows[j].geo_id];
    rows[j].geo_name = n ? n.canonicalName : rows[j].geo_id; rows[j].geo_type = n ? n.targetType : '';
  }
  return rows;
}

// ---- IP: tài khoản lớn (vd. 99 chiến dịch × 500 IP ≈ 50.000 dòng) ----
// Đọc danh sách IP đang chặn 1 lần / lần chạy; gửi lệnh theo LÔ (mutateAll), không gọi từng lệnh;
// gần hết giờ thì dừng — phần còn lại để lần chạy sau (Google cho Script tối đa 30 phút).
var IPB = null;
function loadIpBlocks() {
  if (IPB) return IPB;
  IPB = [];
  var it = AdsApp.search("SELECT campaign.id, campaign.name, campaign.advertising_channel_type, campaign.status, campaign_criterion.criterion_id, campaign_criterion.ip_block.ip_address " +
    "FROM campaign_criterion WHERE campaign_criterion.type = 'IP_BLOCK' AND campaign.status != 'REMOVED'");
  while (it.hasNext()) {
    var r = it.next(), c = r.campaign || {};
    var id = c.id ? String(c.id) : String(c.resourceName || '').split('/').pop();
    IPB.push({ campaign_id: id, campaign_name: c.name || '', channel: c.advertisingChannelType || '', status: c.status || '',
      ip: r.campaignCriterion.ipBlock.ipAddress, criterion_id: String(r.campaignCriterion.criterionId || '') });
  }
  return IPB;
}
function timeOk() { return Date.now() - START < TIME_BUDGET_MS; }
// Chạy danh sách lệnh theo lô 2.000; trả về [{ ok, err, rn }] cùng thứ tự
function runOps(ops) {
  var out = [];
  for (var i = 0; i < ops.length; i += 2000) {
    var part = ops.slice(i, i + 2000);
    if (typeof AdsApp.mutateAll === 'function') {
      var rs = AdsApp.mutateAll(part, { partialFailure: true });
      for (var j = 0; j < part.length; j++) {
        var x = rs[j], ok = !!(x && x.isSuccessful());
        out.push({ ok: ok, err: ok ? '' : (x ? x.getErrorMessages().join('; ') : 'không có kết quả'), rn: ok && x.getResourceName ? x.getResourceName() : '' });
      }
    } else {
      for (var k = 0; k < part.length; k++) {
        var m = AdsApp.mutate(part[k]), ok2 = m.isSuccessful();
        out.push({ ok: ok2, err: ok2 ? '' : m.getErrorMessages().join('; '), rn: ok2 && m.getResourceName ? m.getResourceName() : '' });
      }
    }
  }
  return out;
}

function blockApprovedIps() {
  var ips = call('/api/ads-script/ips', 'get').ips;
  if (!ips.length) { Logger.log('Không có IP mới cần chặn'); return; }
  var camps = [], cid = customerId();
  var it = AdsApp.search("SELECT campaign.id, campaign.resource_name, campaign.name, campaign.advertising_channel_type FROM campaign WHERE campaign.status = 'ENABLED'");
  while (it.hasNext()) {
    var c = it.next().campaign;
    if (IP_CAMPAIGN_TYPES.indexOf(c.advertisingChannelType) >= 0 && inS(SCOPE.ip, c.id || c.resourceName)) camps.push({ id: c.id ? String(c.id) : String(c.resourceName).split('/').pop(), rn: c.resourceName, name: c.name });
  }
  var rows = loadIpBlocks(), existing = {}, count = {};
  for (var e = 0; e < rows.length; e++) { existing[rows[e].campaign_id + '|' + rows[e].ip] = true; count[rows[e].campaign_id] = (count[rows[e].campaign_id] || 0) + 1; }

  var results = [], pend = [], nOps = 0, added = false;
  var flush = function () {
    var ops = [];
    for (var a = 0; a < pend.length; a++) for (var b = 0; b < pend[a].ops.length; b++) ops.push(pend[a].ops[b].op);
    var rs = runOps(ops), idx = 0;
    for (var p = 0; p < pend.length; p++) {
      var q = pend[p];
      for (var o = 0; o < q.ops.length; o++) {
        var r = rs[idx++], t = q.ops[o];
        if (r.ok) { q.done++; added = true; } else { count[t.id] = (count[t.id] || 1) - 1; q.errors.push(t.name + ': ' + r.err); }
      }
      results.push({ ip: q.ip, ok: q.done > 0, message: 'Đã chặn trên ' + q.done + '/' + camps.length + ' chiến dịch (Google Ads Script)' + (q.errors.length ? '. Lỗi: ' + q.errors.slice(0, 5).join(' | ') + (q.errors.length > 5 ? ' … và ' + (q.errors.length - 5) + ' lỗi khác' : '') : '') });
    }
    pend = []; nOps = 0;
  };
  for (var i = 0; i < ips.length; i++) {
    if (!timeOk()) { Logger.log('Sắp hết giờ — còn ' + (ips.length - i) + ' IP để lần chạy sau'); break; }
    var ip = ips[i];
    if (!camps.length) { results.push({ ip: ip, ok: false, message: 'Không có chiến dịch Search/Display/Video đang chạy' }); continue; }
    var job = { ip: ip, ops: [], done: 0, errors: [] }, full = 0;
    for (var j = 0; j < camps.length; j++) {
      var cp = camps[j];
      if (existing[cp.id + '|' + ip]) { job.done++; continue; }
      if ((count[cp.id] || 0) >= 500) { full++; continue; }
      count[cp.id] = (count[cp.id] || 0) + 1;
      job.ops.push({ id: cp.id, name: cp.name, op: { campaignCriterionOperation: { create: { campaign: cp.rn || ('customers/' + cid + '/campaigns/' + cp.id), negative: true, ipBlock: { ipAddress: ip } } } } });
    }
    if (full) job.errors.push(full + ' chiến dịch đã đủ 500 IP');
    if (!job.ops.length) { results.push({ ip: ip, ok: job.done > 0, message: 'Đã chặn trên ' + job.done + '/' + camps.length + ' chiến dịch (Google Ads Script)' + (job.errors.length ? '. ' + job.errors.join(' | ') : '') }); continue; }
    if (pend.length && nOps + job.ops.length > 2000) flush(); // đóng lô trước khi vượt 2.000 lệnh
    pend.push(job); nOps += job.ops.length;
  }
  if (pend.length) flush();
  if (added) IPB = null; // đọc lại danh sách ở bước gửi về
  if (results.length) call('/api/ads-script/ip-result', 'post', { results: results });
  Logger.log('Đã xử lý ' + results.length + ' IP');
}

// Bỏ chặn IP theo lệnh từ Ads Guard, rồi gửi danh sách IP đang chặn (chỉ gửi khi khác lần trước)
function syncIpBlocks() { unblockIps(); sendIpBlocks(); }

// Bỏ chặn trước (kể cả IP cũ do "tự xoay vòng" chọn) → chiến dịch có chỗ cho IP mới ở bước chặn
var IPB_SIG = null;
function unblockIps() {
  var cid = customerId(), blocks = loadIpBlocks(), byIp = {};
  for (var i = 0; i < blocks.length; i++) (byIp[blocks[i].ip] = byIp[blocks[i].ip] || []).push(blocks[i]);
  var got = call('/api/ads-script/ip-unblocks', 'get'), items = got.items || [];
  IPB_SIG = got.sig || '';
  // Bản 18: dự án chỉ chặn IP trên chiến dịch của mình → không bao giờ gỡ IP ở chiến dịch ngoài phạm vi (kể cả lệnh "mọi chiến dịch")
  var inScope = {}, scoped = !!(got.scope && got.scope.length);
  if (scoped) for (var s0 = 0; s0 < got.scope.length; s0++) inScope[String(got.scope[s0])] = true;
  var okCamp = function (id) { return !scoped || inScope[String(id)] === true; };
  if (items.length) {
    var results = [], gone = {}, pend = [], nOps = 0;
    var flush = function () {
      var ops = [];
      for (var a = 0; a < pend.length; a++) for (var b = 0; b < pend[a].list.length; b++)
        ops.push({ campaignCriterionOperation: { remove: 'customers/' + cid + '/campaignCriteria/' + pend[a].list[b].campaign_id + '~' + pend[a].list[b].criterion_id } });
      var rs = runOps(ops), idx = 0;
      for (var p = 0; p < pend.length; p++) {
        var q = pend[p], removed = [], errors = [];
        for (var k = 0; k < q.list.length; k++) {
          var r = rs[idx++], x = q.list[k];
          if (r.ok) { removed.push(x.campaign_id); gone[x.campaign_id + '|' + x.ip] = true; } else errors.push(x.campaign_name + ': ' + r.err);
        }
        results.push({ id: q.id, ok: !errors.length, removed: removed, failed: errors.length, expected: q.list.length, message: 'Đã bỏ chặn trên ' + removed.length + '/' + q.list.length + ' chiến dịch (Google Ads Script)' + (errors.length ? '. Lỗi: ' + errors.slice(0, 5).join(' | ') + (errors.length > 5 ? ' … và ' + (errors.length - 5) + ' lỗi khác' : '') : '') });
      }
      pend = []; nOps = 0;
    };
    for (var j = 0; j < items.length; j++) {
      if (!timeOk()) { Logger.log('Sắp hết giờ — còn ' + (items.length - j) + ' lệnh bỏ chặn để lần chạy sau'); break; }
      var q = items[j];
      if (q.ip === '*') { // bỏ chặn TẤT CẢ (mọi chiến dịch / 1 chiến dịch): gỡ theo lô 2.000, hết giờ thì để lần sau
        if (pend.length) flush();
        var allList = [];
        for (var a2 = 0; a2 < blocks.length; a2++) if ((!q.campaign_id || blocks[a2].campaign_id === String(q.campaign_id)) && okCamp(blocks[a2].campaign_id)) allList.push(blocks[a2]);
        var removedBy = {}, nDone = 0, nFail = 0, errs = [], at = 0;
        while (at < allList.length && timeOk()) {
          var part = allList.slice(at, at + 2000), ops2 = [];
          for (var b2 = 0; b2 < part.length; b2++) ops2.push({ campaignCriterionOperation: { remove: 'customers/' + cid + '/campaignCriteria/' + part[b2].campaign_id + '~' + part[b2].criterion_id } });
          var rs2 = runOps(ops2);
          for (var c2 = 0; c2 < part.length; c2++) {
            var y = part[c2];
            if (rs2[c2].ok) { (removedBy[y.campaign_id] = removedBy[y.campaign_id] || []).push(y.ip); gone[y.campaign_id + '|' + y.ip] = true; nDone++; }
            else { nFail++; if (errs.length < 5) errs.push(y.ip + ' / ' + y.campaign_name + ': ' + rs2[c2].err); }
          }
          at += part.length;
        }
        var left = allList.length - at;
        // Bản 19: chỉ "ok" khi KHÔNG có lượt nào lỗi — gỡ được 1 phần thì báo failed để Ads Guard giữ lệnh, lần sau gỡ tiếp phần còn lại
        results.push({ id: q.id, ok: nFail === 0, partial: left > 0, removedBy: removedBy, failed: nFail, expected: allList.length,
          message: 'Đã bỏ chặn ' + nDone + '/' + allList.length + ' lượt IP (Google Ads Script)' + (left ? ' — còn ' + left + ' lượt, sẽ làm tiếp ở lần chạy sau' : '') + (nFail ? '. ' + nFail + ' lượt lỗi, sẽ thử lại' : '') + (errs.length ? '. Lỗi: ' + errs.join(' | ') : '') });
        if (left) { Logger.log('Sắp hết giờ — còn ' + left + ' lượt IP để lần chạy sau'); break; }
        continue;
      }
      var all = byIp[q.ip] || [], list = [];
      for (var n = 0; n < all.length; n++) if ((!q.campaign_id || all[n].campaign_id === String(q.campaign_id)) && okCamp(all[n].campaign_id)) list.push(all[n]);
      if (!list.length) { results.push({ id: q.id, ok: true, removed: [], none: true, message: 'IP không còn bị chặn trên Google Ads' }); continue; }
      if (pend.length && nOps + list.length > 2000) flush();
      pend.push({ id: q.id, list: list }); nOps += list.length;
    }
    if (pend.length) flush();
    if (results.length) call('/api/ads-script/ip-unblock-result', 'post', { results: results });
    var keep = [];
    for (var m = 0; m < blocks.length; m++) if (!gone[blocks[m].campaign_id + '|' + blocks[m].ip]) keep.push(blocks[m]);
    blocks = IPB = keep;
    Logger.log('Đã xử lý ' + results.length + ' lệnh bỏ chặn IP');
  }
}

function sendIpBlocks() {
  var blocks = loadIpBlocks(), got = { sig: IPB_SIG };
  if (IPB_SIG === null) got = call('/api/ads-script/ip-unblocks', 'get');
  // Gọn: gom theo chiến dịch; dấu vân tay để bỏ qua khi không có gì thay đổi
  var camps = {}, order = [], keys = [];
  for (var t = 0; t < blocks.length; t++) {
    var x2 = blocks[t], c = camps[x2.campaign_id];
    if (!c) { c = camps[x2.campaign_id] = { id: x2.campaign_id, name: x2.campaign_name, channel: x2.channel, status: x2.status, ips: [] }; order.push(c); }
    c.ips.push([x2.ip, x2.criterion_id]); keys.push(x2.campaign_id + '~' + x2.criterion_id + '~' + x2.ip + '~' + x2.status + '~' + x2.campaign_name);
  }
  keys.sort();
  var h = 5381, str = keys.join('|');
  for (var u = 0; u < str.length; u++) h = ((h * 33) ^ str.charCodeAt(u)) >>> 0;
  var sig = keys.length + '-' + h.toString(16);
  if (got.sig && got.sig === sig) { call('/api/ads-script/ip-blocks', 'post', { same: true, sig: sig }); return; }
  call('/api/ads-script/ip-blocks', 'post', { camps: order, sig: sig });
}

// 🛡 Loại trừ IP CẤP TÀI KHOẢN (áp cho mọi chiến dịch, kể cả Performance Max / YouTube; tối đa 500 IP).
// Chỉ gỡ IP do Ads Guard thêm; IP Sếp thêm tay được giữ nguyên.
function syncAccountIps() {
  var got = call('/api/ads-script/account-ips', 'get');
  if (!got.on) return;
  var cid = customerId(), existing = [], have = {}, it = AdsApp.search("SELECT customer_negative_criterion.id, customer_negative_criterion.ip_block.ip_address FROM customer_negative_criterion WHERE customer_negative_criterion.type = 'IP_BLOCK'");
  while (it.hasNext()) { var r = it.next().customerNegativeCriterion; if (r && r.ipBlock) { existing.push([r.ipBlock.ipAddress, String(r.id)]); have[r.ipBlock.ipAddress] = String(r.id); } }
  var want = {}, ours = {}, i;
  for (i = 0; i < got.want.length; i++) want[got.want[i]] = true;
  for (i = 0; i < got.ours.length; i++) ours[got.ours[i]] = true;
  var ops = [], rmIps = [], addIps = [];
  for (i = 0; i < existing.length; i++) if (ours[existing[i][0]] && !want[existing[i][0]]) { ops.push({ customerNegativeCriterionOperation: { remove: 'customers/' + cid + '/customerNegativeCriteria/' + existing[i][1] } }); rmIps.push(existing[i][0]); }
  var room = 500 - existing.length + rmIps.length;
  for (i = 0; i < got.want.length && room > 0; i++) if (!have[got.want[i]]) { ops.push({ customerNegativeCriterionOperation: { create: { ipBlock: { ipAddress: got.want[i] } } } }); addIps.push(got.want[i]); room--; }
  var errors = [], added = [], removed = [];
  if (ops.length) {
    var rs = runOps(ops);
    for (i = 0; i < rmIps.length; i++) { if (rs[i].ok) removed.push(rmIps[i]); else errors.push(rmIps[i] + ': ' + rs[i].err); }
    for (var j = 0; j < addIps.length; j++) { var x = rs[rmIps.length + j]; if (x.ok) added.push(addIps[j]); else if (errors.length < 5) errors.push(addIps[j] + ': ' + x.err); }
  }
  var present = [], it2 = AdsApp.search("SELECT customer_negative_criterion.id, customer_negative_criterion.ip_block.ip_address FROM customer_negative_criterion WHERE customer_negative_criterion.type = 'IP_BLOCK'");
  while (it2.hasNext()) { var p = it2.next().customerNegativeCriterion; if (p && p.ipBlock) present.push([p.ipBlock.ipAddress, String(p.id)]); }
  call('/api/ads-script/account-ips-result', 'post', { present: present, added: added, removed: removed, error: errors.slice(0, 5).join(' | ') });
  Logger.log('IP cấp tài khoản: thêm ' + added.length + ', gỡ ' + removed.length + ', hiện có ' + present.length + '/500');
}

// 🛡 Đối tượng "Ads Guard - Click ảo" (thiết bị bị nghi click ảo) → LOẠI TRỪ khỏi các chiến dịch Search / Display / Video
function syncAudience() {
  var got = call('/api/ads-script/audience', 'get');
  if (!got.on) return;
  var esc = String(got.name).split("'").join(''); // tên cố định, không có dấu nháy
  var find = function () { var it = AdsApp.search("SELECT user_list.resource_name, user_list.size_for_search, user_list.size_for_display FROM user_list WHERE user_list.name = '" + esc + "'"); return it.hasNext() ? it.next().userList : null; };
  var u = find();
  if (!u) {
    var m = AdsApp.mutate({ userListOperation: { create: got.spec } });
    if (!m.isSuccessful()) { call('/api/ads-script/audience-result', 'post', { error: 'Không tạo được danh sách: ' + m.getErrorMessages().join('; ') }); return; }
    u = find();
    if (!u) return;
  }
  var cid = customerId(), targets = [], it = AdsApp.search("SELECT campaign.resource_name, campaign.advertising_channel_type FROM campaign WHERE campaign.status = 'ENABLED'");
  while (it.hasNext()) { var c = it.next().campaign; if (IP_CAMPAIGN_TYPES.indexOf(c.advertisingChannelType) >= 0 && inS(SCOPE.ip, c.resourceName)) targets.push(c.resourceName); }
  var has = {}, ex = AdsApp.search("SELECT campaign.resource_name, campaign_criterion.user_list.user_list FROM campaign_criterion WHERE campaign_criterion.type = 'USER_LIST' AND campaign_criterion.negative = TRUE");
  while (ex.hasNext()) { var e = ex.next(); if (e.campaignCriterion.userList && e.campaignCriterion.userList.userList === u.resourceName) has[e.campaign.resourceName] = true; }
  var ops = [];
  for (var i = 0; i < targets.length; i++) if (!has[targets[i]]) ops.push({ campaignCriterionOperation: { create: { campaign: targets[i], negative: true, userList: { userList: u.resourceName } } } });
  var added = 0, err = '';
  if (ops.length) { var rs = runOps(ops); for (var k = 0; k < rs.length; k++) { if (rs[k].ok) added++; else if (!err) err = rs[k].err; } }
  call('/api/ads-script/audience-result', 'post', { rn: u.resourceName, search: Number(u.sizeForSearch || 0), display: Number(u.sizeForDisplay || 0), total: targets.length, added: added, error: err });
  Logger.log('Đối tượng click ảo: loại trừ thêm ở ' + added + ' chiến dịch');
}

function addNegatives() {
  var items = call('/api/ads-script/negatives', 'get').items;
  if (!items.length) return;
  var cid = customerId(), results = [];
  for (var i = 0; i < items.length; i++) {
    var n = items[i];
    var m = AdsApp.mutate({ campaignCriterionOperation: { create: {
      campaign: 'customers/' + cid + '/campaigns/' + n.campaign_id, negative: true,
      keyword: { text: n.text, matchType: n.match_type } } } });
    results.push({ id: n.id, ok: m.isSuccessful(), message: m.isSuccessful() ? 'Đã thêm phủ định (Google Ads Script)' : m.getErrorMessages().join('; ') });
  }
  call('/api/ads-script/negative-result', 'post', { results: results });
  Logger.log('Đã thêm ' + results.length + ' từ khóa phủ định');
}

var DAY_NAMES = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];

function findCampaign(id) {
  var sels = [AdsApp.campaigns(), AdsApp.shoppingCampaigns(), AdsApp.performanceMaxCampaigns()];
  if (AdsApp.videoCampaigns) sels.push(AdsApp.videoCampaigns());
  for (var i = 0; i < sels.length; i++) {
    var it = sels[i].withIds([Number(id)]).get();
    if (it.hasNext()) return it.next();
  }
  return null;
}

function runRuleActions() {
  var items = call('/api/ads-script/actions', 'get').items;
  if (!items.length) return;
  var results = [];
  for (var i = 0; i < items.length; i++) {
    var a = items[i];
    try { var out = doRuleAction(a); results.push(typeof out === 'string' ? { id: a.id, ok: true, message: out } : { id: a.id, ok: true, message: out.message, campaigns: out.campaigns }); }
    catch (e) { results.push({ id: a.id, ok: false, message: String(e.message || e) }); }
  }
  call('/api/ads-script/action-result', 'post', { results: results });
  Logger.log('Đã thực hiện ' + results.length + ' quy tắc tự động');
}

function doRuleAction(a) {
  var p = a.params || {};
  if (a.kind === 'pause' || a.kind === 'enable') {
    var c = findCampaign(a.campaign_id);
    if (!c) throw new Error('Không tìm thấy chiến dịch ' + a.campaign_id);
    if (a.kind === 'pause') c.pause(); else c.enable();
    return (a.kind === 'pause' ? 'Đã tạm dừng' : 'Đã bật lại') + ' chiến dịch "' + c.getName() + '" (Google Ads Script)';
  }
  var it, done = 0, skipped = [];
  if (a.kind === 'device_bid') {
    it = AdsApp.campaigns().withCondition('campaign.status = ENABLED').get();
    while (it.hasNext()) {
      var cp = it.next();
      if (!inS(SCOPE.campaigns, cp.getId())) continue;
      var pl = cp.targeting().platforms();
      var t = p.device === 'MOBILE' ? pl.mobile() : p.device === 'TABLET' ? pl.tablet() : pl.desktop();
      var ti = t.get();
      if (ti.hasNext()) { ti.next().setBidModifier(p.modifier); done++; }
    }
    if (!done) throw new Error('Không có chiến dịch Search/Display đang chạy');
    return 'Đã đặt giá thầu ' + p.device + ' ' + Math.round((p.modifier - 1) * 100) + '% trên ' + done + ' chiến dịch (Google Ads Script)';
  }
  if (a.kind === 'budget') {
    var bc = findCampaign(a.campaign_id);
    if (!bc) throw new Error('Không tìm thấy chiến dịch ' + a.campaign_id);
    var bg = bc.getBudget();
    if (bg.isExplicitlyShared()) throw new Error('Chiến dịch dùng ngân sách chung — Sếp đổi tay trong Google Ads');
    var old = bg.getAmount();
    bg.setAmount(p.amount);
    return 'Đã đổi ngân sách "' + bc.getName() + '" ' + Math.round(old) + ' → ' + p.amount + ' ₫/ngày (Google Ads Script)';
  }
  if (a.kind === 'schedule_bid') {
    var segs = [], h = 0, ranges = p.ranges.slice().sort(function (x, y) { return x[0] - y[0]; }), owned = p.owned || [], touched = [];
    for (var r = 0; r < ranges.length; r++) {
      if (ranges[r][0] > h) segs.push([h, ranges[r][0], 1]);
      segs.push([ranges[r][0], ranges[r][1], ranges[r].length > 2 ? ranges[r][2] : p.modifier]); h = ranges[r][1];
    }
    if (h < 24) segs.push([h, 24, 1]);
    it = AdsApp.campaigns().withCondition('campaign.status = ENABLED').withCondition('campaign.advertising_channel_type = SEARCH').get();
    while (it.hasNext()) {
      var sc = it.next();
      if (!inS(SCOPE.campaigns, sc.getId())) continue;
      var cur = sc.targeting().adSchedules().get(), cid = String(sc.getId());
      if (cur.totalNumEntities() > 0) {
        if (owned.indexOf(cid) < 0) { skipped.push(sc.getName()); continue; }
        while (cur.hasNext()) cur.next().remove(); // lịch do Ads Guard đặt trước đó → thay mới
      }
      for (var d = 0; d < DAY_NAMES.length; d++) for (var s = 0; s < segs.length; s++) {
        sc.addAdSchedule({ dayOfWeek: DAY_NAMES[d], startHour: segs[s][0], startMinute: 0, endHour: segs[s][1], endMinute: 0, bidModifier: segs[s][2] });
      }
      touched.push(cid); done++;
    }
    if (!done) throw new Error('Không có chiến dịch Search nào đặt được lịch' + (skipped.length ? ' (đã có lịch quảng cáo riêng: ' + skipped.join(', ') + ')' : ''));
    return { campaigns: touched, message: 'Đã đặt lịch giá thầu theo giờ trên ' + done + ' chiến dịch (Google Ads Script)' + (skipped.length ? '; bỏ qua vì đã có lịch riêng: ' + skipped.join(', ') : '') };
  }
  if (a.kind === 'add_keyword') {
    var m = AdsApp.mutate({ adGroupCriterionOperation: { create: { adGroup: 'customers/' + customerId() + '/adGroups/' + p.ad_group_id, status: 'ENABLED',
      keyword: { text: p.text, matchType: p.match_type } } } });
    if (!m.isSuccessful()) throw new Error(m.getErrorMessages().join('; '));
    return 'Đã thêm từ khóa "' + p.text + '" vào nhóm "' + p.ad_group_name + '" (Google Ads Script)';
  }
  if (a.kind === 'add_rsa') {
    var hs = [], ds = [];
    for (var hi = 0; hi < p.headlines.length; hi++) hs.push({ text: p.headlines[hi] });
    for (var di = 0; di < p.descriptions.length; di++) ds.push({ text: p.descriptions[di] });
    var rsa = { headlines: hs, descriptions: ds };
    if (p.path1) { rsa.path1 = p.path1; if (p.path2) rsa.path2 = p.path2; }
    var ma = AdsApp.mutate({ adGroupAdOperation: { create: { adGroup: 'customers/' + customerId() + '/adGroups/' + p.ad_group_id, status: 'PAUSED',
      ad: { finalUrls: [p.final_url], responsiveSearchAd: rsa } } } });
    if (!ma.isSuccessful()) throw new Error(ma.getErrorMessages().join('; '));
    return 'Đã tạo mẫu quảng cáo ở trạng thái TẠM DỪNG trong nhóm "' + p.ad_group_name + '" (Google Ads Script) — Sếp xem lại rồi bật trong Google Ads';
  }
  if (a.kind === 'exclude_placement') {
    var okP = 0, errP = [];
    for (var pi = 0; pi < p.items.length; pi++) {
      var mp = AdsApp.mutate({ customerNegativeCriterionOperation: { create: p.items[pi].crit } });
      if (mp.isSuccessful()) okP++; else errP.push(p.items[pi].name + ': ' + mp.getErrorMessages().join('; '));
    }
    if (!okP) throw new Error('Không loại trừ được vị trí nào. ' + errP.slice(0, 3).join(' | '));
    return 'Đã loại trừ ' + okP + '/' + p.items.length + ' vị trí đặt quảng cáo ở cấp tài khoản (Google Ads Script)' + (errP.length ? '. Lỗi: ' + errP.slice(0, 3).join(' | ') : '');
  }
  if (a.kind === 'exclude_location') {
    var okL = 0, errL = [];
    for (var li = 0; li < p.items.length; li++) {
      var ml = AdsApp.mutate({ campaignCriterionOperation: { create: { campaign: 'customers/' + customerId() + '/campaigns/' + a.campaign_id, negative: true,
        location: { geoTargetConstant: p.items[li].geo_id } } } });
      if (ml.isSuccessful()) okL++; else errL.push(p.items[li].name + ': ' + ml.getErrorMessages().join('; '));
    }
    if (!okL) throw new Error('Không loại trừ được vùng nào. ' + errL.slice(0, 3).join(' | '));
    return 'Đã loại trừ ' + okL + '/' + p.items.length + ' vùng khỏi chiến dịch (Google Ads Script)' + (errL.length ? '. Lỗi: ' + errL.slice(0, 3).join(' | ') : '');
  }
  throw new Error('Không rõ hành động ' + a.kind);
}

function uploadConversions() {
  var data = call('/api/ads-script/conversions', 'get');
  if (!data.enabled || !data.items.length) return;
  var ids = [];
  try {
    var upload = AdsApp.bulkUploads().newCsvUpload(
      ['Google Click ID', 'Conversion Name', 'Conversion Time', 'Conversion Value', 'Conversion Currency'], { moneyInMicros: false });
    upload.forOfflineConversions();
    for (var i = 0; i < data.items.length; i++) {
      var c = data.items[i];
      upload.append({ 'Google Click ID': c.gclid, 'Conversion Name': c.name || data.name, 'Conversion Time': c.time,
        'Conversion Value': c.value, 'Conversion Currency': c.currency });
      ids.push(c.id);
    }
    upload.apply();
    call('/api/ads-script/conversion-result', 'post', { ok: true, ids: ids });
    Logger.log('Đã tải ' + ids.length + ' chuyển đổi lên Google Ads (xem kết quả ở Mục tiêu → Chuyển đổi → Tải lên)');
  } catch (e) {
    call('/api/ads-script/conversion-result', 'post', { ok: false, ids: ids, message: String(e) });
    throw e;
  }
}
`;
