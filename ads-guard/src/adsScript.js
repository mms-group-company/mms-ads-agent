// Kết nối Google Ads KHÔNG cần developer token: dùng Google Ads Script chạy trong tài khoản quảng cáo.
// Script mỗi giờ: gửi số liệu chiến dịch về đây + lấy danh sách IP đã duyệt để tự chặn.
import crypto from 'node:crypto';

const ONLINE_MS = 3 * 86400_000; // coi là "đang kết nối" nếu script gửi dữ liệu trong 3 ngày

export function makeAdsScript({ db, settings }) {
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
    };
  }

  const keyOk = (k) => {
    const a = Buffer.from(String(k || '')), b = Buffer.from(key());
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  };
  const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
  async function readJson(req, limit = 5_000_000) {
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
      settings.set({ _scriptLastAt: String(Date.now()), _scriptAccount: `${String(b.account?.name || '').slice(0, 200)} (${String(b.account?.id || '').slice(0, 20)})` });
      db.prepare('INSERT INTO sync_log (source, ok, message, at) VALUES (?,?,?,?)').run('google_ads_script', 1, `Nhận ${rows.length} dòng campaign/ngày`, Date.now());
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
    json(res, 404, { error: 'not found' }); return true;
  }

  function code(baseUrl) {
    return SCRIPT.replace('__SERVER__', baseUrl).replace('__KEY__', key());
  }

  return { handle, status, code, rotateKey };
}

// ===== Mã dán vào Google Ads → Công cụ → Hành động hàng loạt → Tập lệnh =====
const SCRIPT = `/**
 * Ads Guard — kết nối Google Ads (không cần developer token)
 * Lịch chạy khuyến nghị: Hàng giờ.
 * - Gửi số liệu 30 ngày của các chiến dịch về Ads Guard
 * - Chặn (loại trừ) các IP click ảo đã được duyệt trên Ads Guard
 * KHÔNG chia sẻ đoạn mã này: nó chứa khóa riêng của hệ thống.
 */
var SERVER = '__SERVER__';
var KEY = '__KEY__';
var IP_CAMPAIGN_TYPES = ['SEARCH', 'DISPLAY', 'VIDEO']; // Google chỉ cho chặn IP ở các loại này

function main() {
  sendReport();
  blockApprovedIps();
}

function call(path, method, body) {
  var opt = { method: method, muteHttpExceptions: true, contentType: 'application/json' };
  if (body) { body.key = KEY; opt.payload = JSON.stringify(body); }
  var url = SERVER + path + (method === 'get' ? '?key=' + encodeURIComponent(KEY) : '');
  var res = UrlFetchApp.fetch(url, opt);
  if (res.getResponseCode() >= 300) throw new Error('Ads Guard trả lỗi ' + res.getResponseCode() + ': ' + res.getContentText());
  return JSON.parse(res.getContentText());
}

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
  var out = call('/api/ads-script/report', 'post', { account: { id: acc.getCustomerId(), name: acc.getName() }, rows: rows });
  Logger.log('Đã gửi ' + out.received + ' dòng số liệu về Ads Guard');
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
`;
