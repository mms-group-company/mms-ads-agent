// Kết nối Google Ads KHÔNG cần developer token: dùng Google Ads Script chạy trong tài khoản quảng cáo.
// Script mỗi giờ: gửi số liệu chiến dịch về đây + lấy danh sách IP đã duyệt để tự chặn.
import crypto from 'node:crypto';
import { readValues, valueFor } from './values.js';
import { config } from './config.js';
import { saveSearchTerms, saveSearchTermsDaily, saveGclidMap, saveImpressionShare } from './sync.js';

export const SCRIPT_VERSION = 6;

const ONLINE_MS = 3 * 86400_000; // coi là "đang kết nối" nếu script gửi dữ liệu trong 3 ngày

export function makeAdsScript({ db, settings }) {
  let rules = null; // gắn sau (quy tắc tự động cần trạng thái script)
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
      if (Array.isArray(b.is_rows)) saveImpressionShare(db, b.is_rows.slice(0, 50000));
      settings.set({ _scriptVersion: String(Number(b.version) || 1), _scriptLastAt: String(Date.now()), _scriptAccount: `${String(b.account?.name || '').slice(0, 200)} (${String(b.account?.id || '').slice(0, 20)})` });
      db.prepare('INSERT INTO sync_log (source, ok, message, at) VALUES (?,?,?,?)').run('google_ads_script', 1, `Nhận ${rows.length} dòng chiến dịch/ngày${Array.isArray(b.terms_daily) ? `, ${b.terms_daily.length} dòng cụm từ tìm kiếm/ngày` : Array.isArray(b.terms) ? `, ${b.terms.length} cụm từ tìm kiếm` : ''}`, Date.now());
      json(res, 200, { ok: true, received: rows.length }); return true;
    }
    if (url.pathname === '/api/ads-script/ips' && req.method === 'GET') {
      const ips = db.prepare("SELECT ip FROM ip_flags WHERE status = 'approved' ORDER BY decided_at LIMIT 200").all().map((r) => r.ip);
      json(res, 200, { ips }); return true;
    }
    if (url.pathname === '/api/ads-script/ip-result' && req.method === 'POST') {
      const up = db.prepare("UPDATE ip_flags SET status = ?, push_result = ?, decided_at = ? WHERE ip = ? AND status = 'approved'");
      for (const r of Array.isArray(b.results) ? b.results : []) {
        up.run(r.ok ? 'pushed' : 'push_failed', String(r.message || '').slice(0, 500), Date.now(), String(r.ip));
      }
      json(res, 200, { ok: true }); return true;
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
        const vc = readValues(settings);
        const rows = db.prepare(`SELECT id, name, gclid, value, currency, created_at FROM conversions
          WHERE gclid IS NOT NULL AND gclid != '' AND suspicious = 0 AND uploaded_to_ads = 0 AND created_at < ? AND created_at > ? ORDER BY created_at LIMIT 2000`)
          .all(Date.now() - vc.holdHours * 3600_000, Date.now() - 85 * 86400_000);
        const skip = db.prepare('UPDATE conversions SET uploaded_to_ads = 2, upload_error = ? WHERE id = ?');
        for (const r of rows) {
          const v = valueFor(db, r, vc);
          if (v.value === null) { skip.run(v.reason, r.id); continue; }
          items.push({ id: r.id, gclid: r.gclid, name: config.offlineConvName, time: fmt(r.created_at), value: v.value, currency: r.currency || 'VND' });
        }
      }
      if (won) {
        const rows = db.prepare(`SELECT id, gclid, value, won_at, created_at FROM leads WHERE status = 'won' AND won_uploaded = 0 AND gclid IS NOT NULL AND gclid != ''
          AND won_at < ? AND created_at > ? ORDER BY won_at LIMIT 1000`).all(Date.now() - 3 * 3600_000, Date.now() - 85 * 86400_000);
        for (const r of rows) items.push({ id: 'L' + r.id, gclid: r.gclid, name: config.wonConvName, time: fmt(Math.max(r.won_at, r.created_at + 60_000)), value: r.value || 0, currency: 'VND' });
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
      const items = (rules ? rules.scriptQueue() : []).filter((a) => v >= 5 || (a.kind !== 'budget' && !(a.kind === 'schedule_bid' && a.params.replaceOwned)));
      json(res, 200, { items }); return true;
    }
    if (url.pathname === '/api/ads-script/action-result' && req.method === 'POST') {
      for (const r of Array.isArray(b.results) ? b.results.slice(0, 200) : []) {
        const row = db.prepare("SELECT status FROM rule_actions WHERE id = ?").get(Number(r.id));
        if (row?.status === 'approved') rules?.markResult(Number(r.id), !!r.ok, String(r.message || '').slice(0, 500), Date.now(), Array.isArray(r.campaigns) ? r.campaigns.map(String) : null);
      }
      json(res, 200, { ok: true }); return true;
    }
    json(res, 404, { error: 'not found' }); return true;
  }

  function code(baseUrl) {
    return SCRIPT.replace('__SERVER__', baseUrl).replace('__KEY__', key());
  }

  return { handle, status, code, rotateKey, setRules: (r) => { rules = r; } };
}

// ===== Mã dán vào Google Ads → Công cụ → Hành động hàng loạt → Tập lệnh =====
const SCRIPT = `/**
 * Ads Guard — kết nối Google Ads (không cần developer token)   Phiên bản ${SCRIPT_VERSION}
 * Lịch chạy khuyến nghị: Hàng giờ.
 * - Gửi số liệu 30 ngày của các chiến dịch + cụm từ tìm kiếm về Ads Guard
 * - Chặn (loại trừ) các IP / dải IP click ảo đã được duyệt
 * - Thêm từ khóa phủ định đã được duyệt
 * - Tải chuyển đổi website và đơn chốt kèm doanh thu (theo GCLID) về Google Ads nếu đã bật trong Ads Guard
 * - Gửi GCLID → chiến dịch / từ khóa để biết lead đến từ từ khóa nào
 * - Gửi tỷ lệ hiển thị (mức cạnh tranh) của chiến dịch Search
 * - Thực hiện quy tắc tự động đã duyệt: tạm dừng / bật chiến dịch, giảm giá thầu theo thiết bị / khung giờ
 * KHÔNG chia sẻ đoạn mã này: nó chứa khóa riêng của hệ thống.
 */
var SERVER = '__SERVER__';
var KEY = '__KEY__';
var VERSION = ${SCRIPT_VERSION};
var IP_CAMPAIGN_TYPES = ['SEARCH', 'DISPLAY', 'VIDEO']; // Google chỉ cho chặn IP ở các loại này

function main() {
  var steps = [sendReport, blockApprovedIps, addNegatives, uploadConversions, runRuleActions];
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
    for (var d = 0; d < 2; d++) {
      var day = Utilities.formatDate(new Date(Date.now() - d * 86400000), tz, 'yyyy-MM-dd');
      var cv = AdsApp.search(
        "SELECT click_view.gclid, click_view.keyword_info.text, click_view.keyword_info.match_type, campaign.id, campaign.name, ad_group.name, segments.date " +
        "FROM click_view WHERE segments.date = '" + day + "'");
      while (cv.hasNext() && clicks.length < 20000) {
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
  var out = call('/api/ads-script/report', 'post', { version: VERSION, account: { id: acc.getCustomerId(), name: acc.getName() }, rows: rows, terms_daily: terms, clicks: clicks, is_rows: isRows });
  if (props && full) { try { props.setProperty(fullKey, to); } catch (e) { /* bỏ qua */ } }
  Logger.log('Đã gửi ' + out.received + ' dòng số liệu, ' + terms.length + ' cụm từ tìm kiếm, ' + clicks.length + ' click về Ads Guard');
}

function blockApprovedIps() {
  var ips = call('/api/ads-script/ips', 'get').ips;
  if (!ips.length) { Logger.log('Không có IP mới cần chặn'); return; }

  var camps = [];
  var it = AdsApp.search("SELECT campaign.resource_name, campaign.name, campaign.advertising_channel_type FROM campaign WHERE campaign.status = 'ENABLED'");
  while (it.hasNext()) {
    var c = it.next().campaign;
    if (IP_CAMPAIGN_TYPES.indexOf(c.advertisingChannelType) >= 0) camps.push(c);
  }
  var existing = {}, count = {};
  var ex = AdsApp.search("SELECT campaign.resource_name, campaign_criterion.ip_block.ip_address FROM campaign_criterion WHERE campaign_criterion.type = 'IP_BLOCK'");
  while (ex.hasNext()) {
    var e = ex.next();
    existing[e.campaign.resourceName + '|' + e.campaignCriterion.ipBlock.ipAddress] = true;
    count[e.campaign.resourceName] = (count[e.campaign.resourceName] || 0) + 1;
  }

  var results = [];
  for (var i = 0; i < ips.length; i++) {
    var ip = ips[i], done = 0, errors = [];
    if (!camps.length) { results.push({ ip: ip, ok: false, message: 'Không có chiến dịch Search/Display/Video đang chạy' }); continue; }
    for (var j = 0; j < camps.length; j++) {
      var rn = camps[j].resourceName;
      if (existing[rn + '|' + ip]) { done++; continue; }
      if ((count[rn] || 0) >= 500) { errors.push(camps[j].name + ': đã đủ 500 IP'); continue; }
      var m = AdsApp.mutate({ campaignCriterionOperation: { create: { campaign: rn, negative: true, ipBlock: { ipAddress: ip } } } });
      if (m.isSuccessful()) { done++; count[rn] = (count[rn] || 0) + 1; }
      else errors.push(camps[j].name + ': ' + m.getErrorMessages().join('; '));
    }
    results.push({ ip: ip, ok: done > 0, message: 'Đã chặn trên ' + done + '/' + camps.length + ' chiến dịch (Google Ads Script)' + (errors.length ? '. Lỗi: ' + errors.join(' | ') : '') });
  }
  call('/api/ads-script/ip-result', 'post', { results: results });
  Logger.log('Đã xử lý ' + results.length + ' IP');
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
      var cp = it.next(), pl = cp.targeting().platforms();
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
      var sc = it.next(), cur = sc.targeting().adSchedules().get(), cid = String(sc.getId());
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
