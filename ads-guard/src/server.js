import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, enabled } from './config.js';
import { openDb } from './db.js';
import { normalizeIp, validIpOrCidr } from './fraud.js';
import { pickClientIp } from './clientip.js';
import { makeIngestKey } from './ingest.js';
import { allowedHosts, redirectTarget, recordClick, landingStats, _resetHostCache, templatePlan, finalUrlHosts, isOurTemplate, trackingTemplate, foreignHosts, policyError, validHost } from './clicklog.js';
import { verifyHook, hookSigStatus, setHookSig } from './hooksig.js';
import { fraudLearn } from './fraudlearn.js';
import { bump, dataQuality } from './dataquality.js';
import { makeMaps } from './maps.js';
import { makeCampaignTypes } from './campaigntypes.js';
import { makePlatform } from './platform.js';
import { makeWebDeep, inspectBatch } from './webdeep.js';
import { makeDeepAds } from './deepads.js';
import { makeAdsMore } from './adsmore.js';
import { makeAnalytics } from './analytics.js';
import { makeTodo } from './todo.js';
import { summary } from './api.js';
import { onAdsVersionDetected, adsQuotaStatus, adsQuotaKey, adsGovernor, setAdsGovernor, onAdsQuota, gateError, fetchTrackingTemplates, setAccountTrackingTemplate, inspectUrl, fetchGa4Realtime, fetchBiddingReport,
  fetchCampaignManage, updateCampaignSettings, removeCampaign, setKeywordBid, removeKeyword, addAdGroupToCampaign, listAccountCallouts, addAccountCallouts, removeAccountCallout,
  listWebConversions, createWebConversion, CONV_CATEGORIES, setCampaignBidding, updateResponsiveSearchAd } from './google.js';
import { adsCtx, isGateError, gateHttpStatus, openGovernor } from './adsquota.js';
import { runSync } from './sync.js';
import { makeSettings } from './settings.js';
import { makeAuth } from './auth.js';
import { makeAdmin } from './admin.js';
import { healthSummary } from './monitor.js';
import { makeWorkspace } from './workspace.js';
import { makeClients } from './clients.js';
import { makeAgency } from './agency.js';
import { collectAudit, renderAuditReport } from './auditpdf.js';
import { makeTasks } from './tasks.js';
import { makeBilling } from './billing.js';
import { makeBenchmark } from './benchmark.js';
import { makeCheckup } from './checkup.js';
import { makeUsage, usageReport } from './usage.js';
import { makePortal } from './portal.js';
import { makeAudits } from './audit.js';
import { makeBackup } from './backup.js';
import { makeTeam } from './team.js';
import { makeExec } from './exec.js';
import { makeChairman } from './chairman.js';
import { makeAssets } from './assets.js';
import { setGroupProvider } from './open.js';
import { setTelegramActorResolver } from './telegram.js';
import { setZaloUserLookup } from './zaloapprove.js';
import { readMatrix, saveMatrix } from './approvals.js';
import { makeMcc } from './mcc.js';
import { clickDaysStatus } from './clickdays.js';
import { sendMail } from './mailer.js';
import { can, ROLES } from './roles.js';
import { trackingSince, fullyTracked, trackedCostBy } from './tracking.js';
import { METRIC_DEFS, realByCampaign } from './metrics.js';
import { publicBaseUrl, isHttps } from './auth.js';
import crypto from 'node:crypto';
import { readValues, validateValues, suggestValues, valueReport, marginOf } from './values.js';
import { rangeFromQuery, compareRange } from './range.js';
import { wpPlugin, gtmTemplate, claudeSkillZip } from './open.js';
import { makeSaas } from './saas.js';
import { legalPage, langOf } from './legal.js';
import { catalogView, applyScope } from './scope.js';
import { maskEmail } from './revenue.js';
import { savedMoney } from './saved.js';
import { makeTrail } from './trail.js';
import { ipList, ipListCsv, ipDetail } from './iplist.js';
import { makeIpGeo } from './ipgeo.js';
import { suspectGroups } from './groups.js';
import { makeRefunds } from './refunds.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readPublic = (f) => fs.readFileSync(path.join(ROOT, 'public', f));
// Gắn số phiên bản (theo nội dung) vào /range.js, /cro5/*.js trong trang HTML: Cloudflare / Safari giữ file .js tới 4 giờ,
// sửa xong đường dẫn đổi → trình duyệt tải bản mới ngay
const assetV = new Map();
const verOf = (f) => { const st = fs.statSync(path.join(ROOT, 'public', f)), k = `${f}|${st.mtimeMs}|${st.size}`; if (!assetV.has(k)) assetV.set(k, crypto.createHash('sha1').update(readPublic(f)).digest('hex').slice(0, 10)); return assetV.get(k); };
const file = (f) => {
  const b = readPublic(f);
  if (!f.endsWith('.html')) return b;
  return String(b).replace(/src="\/(range\.js|core\.js|(?:cro5|parts)\/[a-z0-9-]+\.js)"/g, (m, a) => { try { return `src="/${a}?v=${verOf(a)}"`; } catch { return m; } });
};
// Trang Cơ hội tăng trưởng cũ đã chia về đúng chủ đề (giai đoạn 4): tab cũ → chỗ mới
const GROWTH_HOME = { pheu: '/kpi#pheu', seo: '/seo#quang-cao', seo200: '/seo#200-yeu-to', seokw: '/seo#tu-khoa', 'seo-trang': '/seo#trang', 'seo-noidung': '/seo#noi-dung', 'seo-tech': '/seo#ky-thuat', 'da-kenh': '/analytics#da-kenh', 'trang-dich': '/convert#trang-dich', 'hanh-trinh': '/convert#trang-dich', 'chat-luong': '/leads#chat-luong', 'do-luong': '/measure#doi-chieu', 'co-hoi': '/coach' };
const TRACKER = file('t.js');
const CHARTJS = file('chart.umd.js');
// Đọc lại HTML mỗi lần để sửa giao diện không cần khởi động lại
const rawPages = { coach: () => file('coach.html'), campaigns: () => file('campaigns.html'), dashboard: () => file('dashboard.html'), settings: () => file('settings.html'), login: () => file('login.html'), leads: () => file('leads.html'), conversions: () => file('conversions.html'), clients: () => file('clients.html'), optimize: () => file('optimize.html'), convert: () => file('convert.html'), team: () => file('team.html'), tasks: () => file('tasks.html'), status: () => file('status.html'), portal: () => file('portal.html'), audits: () => file('audits.html'), billing: () => file('billing.html'), growth: () => file('growth.html'), business: () => file('business.html'), kpi: () => file('kpi.html'), protect: () => file('protect.html'), seo: () => file('seo.html'), adsplus: () => file('adsplus.html'), setup: () => file('setup.html'), connect: () => file('connect.html'), signup: () => file('signup.html'), subscribe: () => file('subscribe.html'), saas: () => file('saas.html'), exec: () => file('exec.html'), chairman: () => file('chairman.html'), assets: () => file('assets.html'), mcc: () => file('mcc.html'), platform: () => file('platform.html'), analytics: () => file('analytics.html'), zalo: () => file('zalo.html'), measure: () => file('measure.html'), webaudit: () => file('webaudit.html'), adsquota: () => file('adsquota.html') };
// Trang cấp agency: gắn khung app (menu trái / thanh dưới) — trang khách hàng gắn trong withBar
const SHELL_ROOT = new Set(['clients', 'team', 'tasks', 'status', 'billing', 'exec', 'chairman', 'assets', 'mcc', 'audits', 'saas', 'platform', 'adsquota']);
// Tên ứng dụng của agency (đặt ở Khách hàng → Thương hiệu) — trang agency hiện cùng tên với trang khách, không lúc hoa lúc thường
let appNameOf = () => '';
const pages = Object.fromEntries(Object.entries(rawPages).map(([k, f]) => [k, SHELL_ROOT.has(k) ? () => shell(f(), { agency: true, app: appNameOf() }) : f]));
// Khung app dùng chung: ui.css (bộ giao diện) + nav.js (menu). Không có JS vẫn xem được trang như cũ.
function shell(html, ag) {
  const cfg = JSON.stringify({ ...ag, metrics: METRIC_DEFS }).replace(/</g, '\\u003c');
  // Gửi /api/me (+ /api/start) ngay từ <head>, trước lệnh tính nặng của trang (vd. /api/kpi): máy chủ xử lý lần lượt,
  // để nav.js gửi ở cuối trang thì menu phải chờ trang tính xong → trang hiện ra không có menu
  const pre = `(function(){var B=window.BASE||'',P=window.AGP={};try{P.me=fetch('/api/me?ws='+encodeURIComponent(B.replace(/^\\/c\\//,'')));` +
    (ag.agency ? '' : `var s=false;try{s=sessionStorage.getItem('agStartOff:'+B)==='1'}catch(x){}if(!s&&!/\\/start$/.test(location.pathname))P.start=fetch(B+'/api/start');`) +
    `}catch(x){window.AGP={}}})();`;
  const head = `<link rel="stylesheet" href="/ui.css?v=${verOf('ui.css')}"><script src="/core.js?v=${verOf('core.js')}"></script><script>window.AG=${cfg};${pre}(function(h){h.classList.add('ag-wait');setTimeout(function(){h.classList.remove('ag-wait')},4000)})(document.documentElement)</script>`;
  // Tiêu đề tab thống nhất: "Tên trang — <tên ứng dụng>" (trang nào chưa có tên sản phẩm thì thêm).
  // G6.2 White-label: agency đặt Tên ứng dụng (Khách hàng → Thương hiệu) thì dùng tên đó, không hiện "MMS Ads Guard"
  const app = String(ag.app || appNameOf() || '').trim() || 'MMS Ads Guard';
  return String(html).replace(/<title>([^<]*)<\/title>/, (m, t) => (/mms ads guard/i.test(t) && app === 'MMS Ads Guard' ? m
    : `<title>${t.replace(/\s*[—-]\s*MMS Ads Guard\s*$/i, '').replace(/MMS Ads Guard/gi, () => esc(app))} — ${esc(app)}</title>`))
    .replace('</head>', () => head + '</head>')
    .replace('<body>', () => '<body><div id="agShell">' + (ag.wsName ? `<div class="ag-pre">Khách hàng: <b>${esc(ag.wsName)}</b></div>` : '') + '<span id="agMe"></span></div>')
    .replace('</body>', () => `<script src="/nav.js?v=${verOf('nav.js')}"></script></body>`);
}

const RT_CACHE = new WeakMap();
// G5 Trang duyệt đề xuất mở từ tin Zalo OA (không cần đăng nhập: link 1 lần là chìa khoá)
function zaloApprovePage(v, done) {
  const e = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const box = (t, cls = '') => `<p class="msg ${cls}">${e(t)}</p>`;
  let body;
  if (!v.ok) body = box(v.message, 'bad');
  else {
    body = `<h1>${e(v.kind)}</h1><p class="camp">${e(v.campaign)}</p><p>${e(v.reason)}</p>${v.level ? `<p class="note">${e(v.level)}</p>` : ''}${v.need2 ? `<p class="note">Thay đổi lớn: cần 2 người khác nhau duyệt${v.step1 ? ` — ${e(v.step1)} đã duyệt bước 1` : ''}.</p>` : ''}`;
    if (done) body += box(done.message, done.ok ? 'ok' : 'bad');
    else if (v.used) body += box(`Link đã dùng. ${v.result}`);
    else if (v.expired) body += box('Link đã hết hạn — duyệt trên web.', 'bad');
    else if (v.status !== 'pending') body += box('Đề xuất này đã được xử lý.');
    else body += `<form method="post"><p class="who">Duyệt với tư cách: <b>${e(v.who)}</b></p><button name="action" value="approve" class="ap">✅ Duyệt</button> <button name="action" value="reject" class="rj">Bỏ qua</button></form>`;
  }
  return `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Duyệt đề xuất</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:520px;margin:24px auto;padding:0 16px;color:#1d2433}h1{font-size:20px;margin:0 0 4px}.camp{color:#5b6475;margin:0 0 12px}.note{color:#8a5a00}.msg{padding:10px 12px;border-radius:8px;background:#f1f3f7}.ok{background:#e6f6ec}.bad{background:#fdecec}button{font-size:16px;padding:10px 18px;border-radius:8px;border:1px solid #c9ced8;background:#fff;cursor:pointer}.ap{background:#1a7f45;color:#fff;border-color:#1a7f45}</style>
</head><body>${body}</body></html>`;
}

export function createServer(db = openDb(), { sync = runSync, monitorFetch, aiFetch, webFetch, adsApi, drive, autoSync = false, background = true } = {}) {
  const rootSettings = makeSettings(db);
  const ipGeo = makeIpGeo({ db, settings: rootSettings }); // tra vị trí / nhà mạng / VPN của IP — đệm dùng chung mọi khách
  const auth = makeAuth(rootSettings, db);
  onAdsVersionDetected((v) => rootSettings.set({ 'ads.apiVersion': v }));
  const opts = { monitorFetch: monitorFetch || null, aiFetch: aiFetch || null, webFetch: webFetch || null, adsApi: adsApi || null, background: background && !monitorFetch }; // adsApi: Google Ads giả lập (chỉ cho test / bản demo)
  // Tách Telegram của Agency khỏi dự án gốc (1 lần): nhóm dự án gốc đang dùng → thành nhóm chung của Agency; dự án gốc vẫn gửi vào nhóm đó
  if (!rootSettings.get('_tgAgencySplit')) {
    const c = rootSettings.get('telegram.chatId') || process.env.TELEGRAM_CHAT_ID || '';
    rootSettings.set({ _tgAgencySplit: '1', ...(c ? { _tgAgencyChat: String(c), _tgAgencyTitle: rootSettings.get('_tgChatTitle') || null, 'telegram.chatId': String(c) } : {}) });
  }
  const rootName = () => { try { return db.prepare("SELECT name FROM clients WHERE slug = ''").get()?.name || ''; } catch { return ''; } };
  const root = makeWorkspace({ id: 0, slug: '', db, settings: rootSettings, name: rootName, ...opts });
  const clients = makeClients({ rootDb: db, rootDbPath: db.path || ':memory:', root, rootSettings, ...opts, onCreate: (ws) => { if (autoSync) ws.startSync(); } });
  if (autoSync) root.startSync();
  const team = makeTeam({ rootDb: db, auth, clients, pages });
  const brandOf = () => ({ name: rootSettings.get('agency.name') || '', color: rootSettings.get('agency.color') || '#1f5fd1', phone: rootSettings.get('agency.phone') || '', website: rootSettings.get('agency.website') || db.prepare('SELECT website FROM clients WHERE id = ?').get(clients.mainId())?.website || '', logo: rootSettings.get('agency.logo') || '' });
  const billing = makeBilling({ rootDb: db, rootSettings, clients, brand: brandOf });
  const benchmark = makeBenchmark({ clients, canSee: team.canSee, brand: () => brandOf().name });
  const agency = makeAgency({ rootDb: db, rootSettings, clients, auth, pages, canSee: team.canSee, billing, benchmark, grant: (req, ws) => { if (req.user?.id) auth.grant(req.user.id, ws.id); } });
  appNameOf = () => { try { return agency.brand().appName || ''; } catch { return ''; } };
  if (background && !monitorFetch) agency.start();
  const tasks = makeTasks({ rootDb: db, rootSettings, clients, auth });
  team.extra.tasksOpen = (u) => { try { return tasks.openCount(u); } catch { return 0; } };
  if (background && !monitorFetch) tasks.start();
  const backup = makeBackup({ rootDb: db, rootSettings, clients, auth, ...(drive ? { drive } : {}),
    dataDir: db.path && db.path !== ':memory:' ? path.dirname(path.resolve(db.path)) : null,
    send: (t) => root.run(() => (root.telegram.agencyEnabled() ? root.telegram.sendAgency(t) : null)) });
  if (background && !monitorFetch) backup.start();
  const portal = makePortal({ rootDb: db, clients, auth, tasks, billing, brand: brandOf,
    notify: (t) => (root.telegram.agencyEnabled() ? root.run(() => root.telegram.sendAgency(t)) : Promise.resolve()) });
  const audits = makeAudits({ rootDb: db, auth, brand: brandOf, clients: () => clients.all().map((e) => ({ id: e.row.id ?? 'root', name: e.row.name || 'Dự án gốc', ws: e.ws })) });
  const checkup = makeCheckup({ rootDb: db, rootSettings, clients, auth, backup, billing, tasks, canSee: team.canSee });
  const smtpOf = () => ({ host: rootSettings.get('agency.smtpHost'), port: Number(rootSettings.get('agency.smtpPort')) || 465, user: rootSettings.get('agency.smtpUser'), pass: rootSettings.get('agency.smtpPass'), from: rootSettings.get('agency.smtpFrom') || rootSettings.get('agency.smtpUser'), fromName: rootSettings.get('agency.name') });
  const exec = makeExec({ rootDb: db, rootSettings, clients, auth, billing, tasks, checkup, brand: brandOf, canSee: team.canSee,
    sendMail: (c, m) => (c.user && c.pass ? sendMail(c, m) : Promise.reject(new Error('Chưa cài email gửi (SMTP)'))), smtp: smtpOf,
    notify: (t) => root.run(() => root.telegram.sendAgency(t)) });
  if (background && !monitorFetch) exec.start();
  // Duyệt qua Telegram: khớp người bấm với nhân viên (ô Telegram ở trang Nhân viên: @username hoặc id số)
  setTelegramActorResolver((from) => {
    if (!from) return null;
    const keys = [String(from.username || '').toLowerCase(), from.id ? String(from.id) : ''].filter(Boolean);
    const norm = (t) => String(t || '').trim().replace(/^@/, '').toLowerCase();
    const u = [auth.getUser(0), ...auth.listUsers()].find((x) => x && x.active !== false && norm(x.tg) && keys.includes(norm(x.tg)));
    return u ? { role: u.role, name: u.name } : null;
  });
  setZaloUserLookup((uid) => auth.getUser(uid)); // duyệt qua Zalo theo trạng thái / vai trò hiện tại của nhân viên
  // Phòng điều hành tập đoàn (Chủ tịch): gộp mọi dự án theo đơn vị, bản tin sáng qua Telegram agency
  const assets = makeAssets({ rootDb: db, rootSettings, clients, auth }); // kiểm kê tài sản số tập đoàn
  const chairman = makeChairman({ rootDb: db, rootSettings, clients, exec, assets, canSee: team.canSee, notify: (t) => root.run(() => root.telegram.sendAgency(t)) });
  if (background && !monitorFetch) chairman.start();
  // MCP của dự án gốc: thêm group_overview / group_approvals / group_assets (trợ lý AI hỏi số cấp tập đoàn)
  setGroupProvider({ overview: () => chairman.overview(null), approvals: () => chairman.approvals(null), assets: () => assets.overview() });
  // 🏢 Quản lý cả MCC
  const mcc = makeMcc({ rootDb: db, rootSettings, clients, root, auth,
    notify: (t) => (root.telegram.agencyEnabled() ? root.run(() => root.telegram.sendAgency(t)) : null) });
  if (background && !monitorFetch) mcc.start();

  // ---- Hạn mức Google Ads: danh sách tài khoản (chia hạn mức theo ngày PT), dọn sổ cái, cảnh báo 1 lần / lần chuyển trạng thái ----
  const adsCids = () => {
    const out = [];
    for (const e of clients.all()) { const w = e.ws; if (!w) continue; try { w.run(() => { if (enabled.ads) out.push(config.ads.customerId); }); } catch { /* */ } }
    return out;
  };
  // Mã tài khoản Google Ads → tên dự án đang dùng (trang hạn mức hiển thị tên thay vì chỉ mã số)
  const adsAccountNames = () => {
    const out = {};
    for (const e of clients.all()) {
      const w = e.ws; if (!w) continue;
      try { w.run(() => { if (enabled.ads && config.ads.customerId) (out[String(config.ads.customerId)] ||= []).push(e.row.name || 'Dự án gốc'); }); } catch { /* */ }
    }
    return out;
  };
  const refreshCids = () => { try { adsGovernor().registerCids(adsCids()); } catch (e) { console.error('[ads-quota] cids', e.message); } };
  refreshCids();
  const agencyNotify = (t) => (root.telegram.agencyEnabled() ? root.run(() => root.telegram.sendAgency(t)) : null);
  onAdsQuota((st) => { Promise.resolve(agencyNotify(`⛔ <b>Google Ads API tạm ngừng</b> (${st.kind === 'daily_quota' ? 'hết hạn mức 24 giờ của dự án Google Cloud' : 'Google báo hết hạn mức'}). Tự thử lại lúc ${st.retryAtVn || st.untilVn || '?'}. Số liệu đã lưu vẫn xem được.`)).catch(() => {}); });
  let lastQuotaBlocked = null;
  const quotaWatch = () => {
    try {
      // Khoá hạn mức = dự án Google Cloud (cùng cách tính với lệnh gửi và trang /api/ads-quota); khách dùng OAuth client riêng có khoá riêng
      const gov = adsGovernor(), tk = adsQuotaKey();
      if (!gov.available) return;
      gov.sweep();
      refreshCids();
      for (const k of new Set([tk, ...gov.knownKeys().filter((x) => !x.startsWith('tk_'))])) {
        const hit = gov.crossedThreshold(k);
        if (hit) Promise.resolve(agencyNotify(`⚠️ Hạn mức Google Ads (do MMS ghi nhận) đã dùng ${hit.pct}% ngân sách nội bộ trong 24 giờ gần nhất (${hit.used}/${hit.cap} operation, ngưỡng ${hit.threshold}%). Việc nền ít quan trọng sẽ được hoãn trước.`)).catch(() => {});
      }
      const st = gov.status(tk);
      if (lastQuotaBlocked && !st.blocked) Promise.resolve(agencyNotify('✅ Google Ads API đã gọi lại được bình thường.')).catch(() => {});
      lastQuotaBlocked = st.blocked;
    } catch (e) { console.error('[ads-quota] watch', e.message); }
  };
  if (background && !monitorFetch) { const h = setInterval(quotaWatch, 5 * 60_000); h.unref(); }

  // 12. Bán phần mềm: tự đăng ký, dùng thử, gói, thanh toán VNPay / MoMo / chuyển khoản
  const saas = makeSaas({ rootDb: db, rootSettings, clients, auth, notify: (t) => (root.telegram.agencyEnabled() ? root.run(() => root.telegram.sendAgency(t)) : null) });
  const platform = makePlatform({ clients, saas });
  // Số bước Kết nối bắt buộc còn thiếu của 1 dự án — khách tự đăng ký vào thẳng Kết nối tới khi xong
  team.extra.startLeft = (wsId) => { const e = clients.all().find((x) => x.ws && x.ws.id === wsId); return e ? e.ws.run(() => adminOf(e.ws).startProgress({ user: { role: 'subscriber' } }).left) : 0; };
  team.extra.saas = (u) => (u.role === 'subscriber' && Array.isArray(u.clients) ? saas.state(u.clients[0]) : null);
  const rate = new Map(); // giới hạn sự kiện mỗi phút để chống spam DB (xoá mỗi phút)
  setInterval(() => rate.clear(), 60_000).unref();
  // Giới hạn theo KHÁCH HÀNG + IP (khách này bị spam không làm khách khác hết lượt), và tổng mỗi khách / phút
  // (nhiều IP cùng dồn vào 1 khách vẫn không làm đầy DB). Trả true nếu vượt.
  const PER_IP = 120, PER_TENANT = Math.max(600, Number(process.env.INGEST_TENANT_PER_MIN) || 6000);
  function overLimit(ws, ip, kind = '') {
    if (rate.size > 200_000) rate.clear(); // bị dội từ quá nhiều IP → không để Map phình bộ nhớ
    const t = ws.id || 'root', k1 = `${kind}${t}|${ip}`, k2 = `${kind}T|${t}`;
    const a = (rate.get(k1) || 0) + 1, b = (rate.get(k2) || 0) + 1;
    rate.set(k1, a); rate.set(k2, b);
    return a > PER_IP || b > PER_TENANT;
  }
  const ingestKeys = new WeakMap();
  const ingestOf = (ws) => { if (!ingestKeys.has(ws)) ingestKeys.set(ws, makeIngestKey(ws.settings)); return ingestKeys.get(ws); };

  // IP thật của khách (không tin phần X-Forwarded-For do trình duyệt tự ghi) — xem clientip.js
  function clientIp(req) {
    return pickClientIp(req.headers, req.socket.remoteAddress, { trustProxy: config.trustProxy, hops: config.trustProxyHops });
  }
  // Trang của 1 dự án (menu chính) — trang nào không ai mở trong 30 ngày thì báo cáo liệt kê ra
  const USAGE_PAGES = ['/', '/leads', '/zalo', '/kpi', '/analytics', '/conversions', '/business', '/coach', '/optimize', '/campaigns', '/adsplus', '/convert', '/web-audit', '/seo', '/protect', '/start', '/measure', '/settings', '/setup', '/connect'];
  // Sự kiện dùng app ẩn danh (giai đoạn 5): mỗi dự án tự lưu; muối băm người dùng tạo 1 lần cho cả hệ thống
  const usages = new WeakMap();
  const usageSalt = () => rootSettings.get('_usageSalt') || (rootSettings.set({ _usageSalt: crypto.randomBytes(16).toString('hex') }), rootSettings.get('_usageSalt'));
  const usageOf = (ws) => { if (!usages.has(ws)) usages.set(ws, makeUsage(ws.db, { salt: usageSalt() })); return usages.get(ws); };
  const admins = new WeakMap();
  const adminOf = (ws) => {
    if (!admins.has(ws)) admins.set(ws, makeAdmin({ db: ws.db, settings: ws.settings, auth, runSync: sync, clientIp, adsScript: ws.adsScript, telegram: ws.telegram, monitor: ws.monitor, ws }));
    return admins.get(ws);
  };

  function cors(req, res) {
    const origin = req.headers.origin;
    if (!origin) return true;
    const ok = !config.allowedOrigins.length || config.allowedOrigins.includes(origin);
    if (ok) { res.setHeader('access-control-allow-origin', origin); res.setHeader('vary', 'origin'); }
    return ok;
  }

  // Sale được giới hạn "chỉ lead giao cho mình" → tên sale; còn lại → ''
  const saleOnly = (req) => (req.user?.role === 'sale' && req.user.saleName ? req.user.saleName : '');

  // Vai trò không được xem lead (Chỉ xem) → che SĐT / email / tên khách trong số liệu trang Chuyển đổi
  const maskStr = (v) => (typeof v === 'string' && v ? v.slice(0, 3) + '•••' + (v.length > 6 ? v.slice(-2) : '') : v);
  function maskPii(o) {
    if (Array.isArray(o)) return o.map(maskPii);
    if (!o || typeof o !== 'object') return o;
    const person = 'phone' in o || 'caller' in o || 'lead_id' in o;
    const out = {};
    for (const [k, v] of Object.entries(o)) {
      if (['phone', 'caller', 'email'].includes(k)) out[k] = maskStr(v);
      else if (person && k === 'name') out[k] = typeof v === 'string' && v ? v.slice(0, 1) + '•••' : v;
      else if (['message', 'note'].includes(k) && person) out[k] = v ? '•••' : v;
      else out[k] = maskPii(v);
    }
    return out;
  }
  const cvJson = (req, res, code, obj) => json(res, code, req.user && !can(req.user, 'leads.view') ? maskPii(obj) : obj);
  const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
  const quotaBody = (e) => ({ error: e.message, message: e.message, code: e.code, reason: e.reasonCode || null, scope: e.scope || null, retryAt: e.retryAtIso || null, retryAtVn: e.retryAtVn || null });

  async function readBody(req, limit = 16_384) {
    let size = 0; const chunks = [];
    for await (const c of req) { size += c.length; if (size > limit) throw new Error('too large'); chunks.push(c); }
    return Buffer.concat(chunks).toString();
  }

  // Trang HTML của 1 khách hàng: thêm thanh chọn khách + tự thêm tiền tố /c/<tên> vào đường dẫn
  const NO_SHELL = new Set(['login', 'signup', 'portal']);
  const wsPages = (ws) => Object.fromEntries(Object.entries(rawPages).map(([k, f]) => [k, NO_SHELL.has(k) ? f : () => withBar(f(), ws)]));
  function withBar(html, ws) {
    const B = JSON.stringify(ws.prefix);
    const ab = agency.brand();
    const script = `<script>(function(){var B=window.BASE=${B};if(!B)return;var f=window.fetch;
      var fix=function(u){return typeof u==='string'&&/^\\/(api|leads|settings|t\\.js)(\\/|\\?|\\.|$)/.test(u)&&!/^\\/api\\/(auth|clients|agency|backup|me|users|audit|tasks|billing|status|portal|audits|exec|time|mcc)(\\/|\\?|$)/.test(u)?B+u:u};
      window.fetch=function(u,o){return f.call(this,fix(u),o)};
      document.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a[href^="/"]');if(!a||a.closest('#agShell'))return;var h=a.getAttribute('href');
        if(h.indexOf(B+'/')===0||/^\\/(login|clients|oauth|team|tasks|billing|status|portal|audits?|exec|mcc|saas|r\\/)/.test(h))return;a.setAttribute('href',B+(h==='/'?'/':h))},true);})();</script>`;
    // Dự án gốc: hiện đúng tên dự án (giống ô chọn khách hàng) — không lấy tên agency, để không tưởng nhầm đang xem khách khác
    const out = shell(html, { wsName: ws.id ? ws.name : (clients.rootRow()?.name || rootSettings.get('agency.name') || (clients.mainId() === clients.rootRow().id ? 'Website chính' : 'Dự án gốc')), app: ab.appName || '' });
    return out.replace('<head>', () => '<head>' + script);
  }

  // Header bảo mật cho mọi trả lời. CSP: chỉ chạy mã / gọi API của chính Ads Guard (trang hiện còn dùng mã inline nên cho phép
  // 'unsafe-inline'), không cho trang khác nhúng trang quản trị (chống clickjacking), khung xem trang khách hàng (bản đồ nhiệt) chỉ https.
  const CSP = ["default-src 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob: https:",
    "font-src 'self' data:", "connect-src 'self'", "frame-src https:", "frame-ancestors 'self'", "base-uri 'self'", "form-action 'self'", "object-src 'none'"].join('; ');
  function securityHeaders(req, res) {
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'strict-origin-when-cross-origin');
    res.setHeader('x-frame-options', 'SAMEORIGIN');
    res.setHeader('content-security-policy', CSP);
    res.setHeader('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    if (isHttps(req)) res.setHeader('strict-transport-security', 'max-age=31536000');
  }

  return Object.assign(http.createServer(async (req, res) => {
    // Đường dẫn lạ (vd "//[::") qua được bộ đọc HTTP nhưng new URL ném lỗi → trả 400, không để lỗi làm sập cả máy chủ
    let raw; try { raw = new URL(req.url, 'http://x'); } catch { res.writeHead(400); return res.end(); }
    securityHeaders(req, res);
    try {
      // ----- Dùng chung: Telegram, báo cáo khách hàng, quản lý agency -----
      // Máy chủ sống = 200 (để nền tảng không khởi động lại vòng lặp); sổ cái hạn mức hỏng → báo rõ, Google Ads tự chặn (fail closed)
      if (raw.pathname === '/healthz') return json(res, 200, { ok: true, adsQuota: adsGovernor().available ? 'ok' : 'unavailable' });
      if (raw.pathname === '/tg/webhook' && req.method === 'POST') {
        // people: khách tự nhận tin qua link (t.me/<bot>?start=<mã>) — mã → dự án; /stop → bỏ khỏi mọi dự án
        const people = {
          join: async (code, chat) => {
            if (await root.run(() => root.telegram.joinDm(code, chat))) return; // chat riêng của Agency
            const id = root.telegram.inviteMap()[code];
            const w = id === 0 ? root : id ? clients.byId(id) : null;
            if (w && (await w.run(() => w.telegram.joinByInvite(code, chat)))) return;
            await root.run(() => root.telegram.reply(chat.id, 'Link nhận thông báo này không còn hiệu lực. Xin link mới từ đơn vị quản lý quảng cáo.')).catch(() => {});
          },
          leave: async (chatId) => {
            let n = root.run(() => root.telegram.leaveDm(chatId));
            for (const w of [root, ...clients.all().map((e) => e.ws).filter((x) => x && x !== root)]) {
              n += w.run(() => { const before = w.telegram.status().routes.length; w.telegram.removeRoute(chatId); return before - w.telegram.status().routes.length; });
            }
            return n;
          },
        };
        return root.telegram.handleWebhook(req, res, (id) => { const w = clients.byId(id); return w && w.id ? (q, data) => w.run(() => w.telegram.handleCallback(q, data)) : null; }, people);
      }
      // Zalo for Developers bắt xác minh tên miền trước khi cho nối webhook OA: file zalo_verifier<mã>.html (mã nhập ở Danh sách chuyển đổi → Xác nhận liên hệ)
      const zv = /^\/zalo_verifier([A-Za-z0-9_-]{6,64})\.html$/.exec(raw.pathname);
      if (zv && (req.method === 'GET' || req.method === 'HEAD') && String(rootSettings.get('zalo.verifier') || '').split(',').includes(zv[1])) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return res.end(`<!DOCTYPE html><html><head><meta name="zalo-platform-site-verification" content="${zv[1]}" /></head><body>There Is No Limit To What You Can Accomplish Using Zalo!</body></html>`);
      }
      if (req.method === 'GET' && raw.pathname === '/chart.umd.js') {
        res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': 'public, max-age=86400' }); return res.end(CHARTJS);
      }
      if (req.method === 'GET' && (raw.pathname === '/ui.css' || raw.pathname === '/nav.js' || raw.pathname === '/core.js')) {
        const css = raw.pathname === '/ui.css';
        res.writeHead(200, { 'content-type': (css ? 'text/css' : 'application/javascript') + '; charset=utf-8', 'cache-control': raw.searchParams.get('v') ? 'public, max-age=31536000, immutable' : 'no-cache' });
        return res.end(readPublic(raw.pathname.slice(1)));
      }
      if (req.method === 'GET' && raw.pathname === '/range.js') {
        res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': 'no-cache' }); return res.end(file('range.js'));
      }
      // Giao diện từng mục 🔬 đợt 5 (public/cro5/<tên>.js) — chỉ tên chữ thường/số/gạch ngang
      // Phần giao diện dùng chung giữa nhiều trang (public/parts/<tên>.js)
      if (req.method === 'GET' && /^\/(cro5|parts)\/[a-z0-9-]+\.js$/.test(raw.pathname)) {
        let js; try { js = file(raw.pathname.slice(1)); } catch { return json(res, 404, { error: 'Không có' }); }
        res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': 'no-cache' }); return res.end(js);
      }
      // ----- Trang công khai cho Google xác minh thương hiệu: /home, /privacy, /terms -----
      if ((req.method === 'GET' || req.method === 'HEAD') && raw.pathname === '/home-shot.jpg') {
        res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=86400' }); return res.end(readPublic('home-shot.jpg'));
      }
      // Khách chưa đăng nhập mở "/" → thấy trang giới thiệu (Google yêu cầu trang chủ không nằm sau đăng nhập)
      if ((req.method === 'GET' || req.method === 'HEAD') && (/^\/(home|privacy|terms)$/.test(raw.pathname) || (raw.pathname === '/' && !auth.isAuthed(req)))) {
        const ab = agency.brand(), page = legalPage(raw.pathname === '/' ? '/home' : raw.pathname, langOf(req, raw.searchParams.get('lang')), { ...ab, appName: ab.appName || 'MMS ADS GUARD' });
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', vary: 'Accept-Language' }); return res.end(page);
      }
      // ----- 12. Đăng ký dùng thử + cổng thanh toán (công khai) -----
      if (await handleSaasPublic(req, res, raw)) return;
      // Phân quyền nhân viên cho các trang cấp agency (khách hàng, sao lưu, nhân viên…)
      if (team.gateRoot(req, res, raw.pathname)) return;
      if (await team.handle(req, res, raw)) return;
      if (await tasks.handle(req, res, raw, pages)) return;
      if (await billing.handle(req, res, raw, { pages, auth })) return;
      if (await benchmark.handle(req, res, raw)) return;
      // Báo cáo cách dùng app (kế hoạch UX mục 9) — chỉ chủ agency, gộp mọi dự án
      if (req.method === 'GET' && raw.pathname === '/api/status/usage') {
        const u = req.user || auth.user(req);
        if (!u) return json(res, 401, { error: 'Cần đăng nhập', code: 'LOGIN' });
        if (u.role !== 'owner') return json(res, 403, { error: 'Chỉ chủ agency xem được' });
        const days = Math.max(1, Math.min(90, Number(raw.searchParams.get('days')) || 30));
        const list = clients.all().filter((e) => e.ws).map((e) => {
          const one = (f, d) => { try { return e.ws.run(f); } catch { return d; } };
          return { name: e.row.name || 'Dự án gốc', created: e.row.created_at || null, rows: usageOf(e.ws).rows(days),
            firstData: one(() => e.ws.db.prepare("SELECT MIN(at) t FROM sync_log WHERE ok = 1 AND source IN ('google_ads', 'google_ads_script')").get().t, null),
            start: one(() => adminOf(e.ws).startProgress({ user: { role: 'owner' } }), null) };
        });
        return json(res, 200, usageReport(list, { days, pages: USAGE_PAGES }));
      }
      if (await checkup.handle(req, res, raw, pages)) return;
      // Trang theo dõi hạn mức Google Ads API (quyền Hệ thống — gateRoot đã kiểm); số liệu lấy từ /api/ads-quota
      if (raw.pathname === '/ads-quota' || raw.pathname === '/api/ads-quota/accounts') {
        const u = req.user || auth.user(req);
        if (!u) { if (raw.pathname === '/ads-quota') { res.writeHead(302, { location: '/login?next=/ads-quota' }); return res.end(); } return json(res, 401, { error: 'Cần đăng nhập', code: 'LOGIN' }); }
        if (req.method !== 'GET') return json(res, 405, { error: 'method' });
        if (raw.pathname === '/ads-quota') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); return res.end(pages.adsquota()); }
        res.setHeader('cache-control', 'no-store');
        return json(res, 200, { names: adsAccountNames() });
      }
      if (await exec.handle(req, res, raw, pages)) return;
      // Kiểm kê tài sản số: Chủ tịch xem; chủ tài khoản / người quản lý khách sửa
      if (raw.pathname === '/assets' || raw.pathname.startsWith('/api/assets')) {
        const u = req.user || auth.user(req);
        if (!u) { if (raw.pathname === '/assets') { res.writeHead(302, { location: '/login?next=/assets' }); return res.end(); } return json(res, 401, { error: 'Cần đăng nhập', code: 'LOGIN' }); }
        req.user = u;
        const see = (id) => team.canSee(req, id), canEdit = can(u, 'clients.manage');
        try {
          if (raw.pathname === '/assets' && req.method === 'GET') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(pages.assets()); }
          if (raw.pathname === '/api/assets' && req.method === 'GET') return json(res, 200, { ...assets.overview(see), canEdit, projects: clients.all().filter((e) => e.ws && see(e.row.id)).map((e) => ({ id: e.row.id, name: e.row.name || 'Dự án gốc' })) });
          if (req.method === 'POST' && !canEdit) return json(res, 403, { error: 'Chỉ chủ tài khoản hoặc quản lý khách hàng sửa được danh sách tài sản' });
          if (raw.pathname === '/api/assets' && req.method === 'POST') { const b = JSON.parse(await readBody(req, 65536) || '{}'); if (b.clientId && !see(b.clientId)) return json(res, 403, { error: 'Không có quyền với dự án này' }); if (b.id && assets.ownerOf(b.id) !== undefined && !see(assets.ownerOf(b.id))) return json(res, 403, { error: 'Không có quyền với tài sản này' }); assets.save(b); return json(res, 200, assets.overview(see)); }
          const dm = /^\/api\/assets\/(\d+)\/delete$/.exec(raw.pathname);
          if (dm && req.method === 'POST') { if (assets.ownerOf(dm[1]) !== undefined && !see(assets.ownerOf(dm[1]))) return json(res, 403, { error: 'Không có quyền với tài sản này' }); assets.remove(dm[1]); return json(res, 200, assets.overview(see)); }
          if (raw.pathname === '/api/assets/leavers' && req.method === 'POST') { if (!['owner', 'superadmin'].includes(u.role)) return json(res, 403, { error: 'Chỉ chủ agency sửa được danh sách người đã nghỉ' }); const b = JSON.parse(await readBody(req, 65536) || '{}'); assets.setLeavers(b.leavers); return json(res, 200, assets.overview(see)); }
          return json(res, 404, { error: 'not found' });
        } catch (e) { return json(res, 400, { error: e.message }); }
      }
      if (raw.pathname === '/chairman' || raw.pathname.startsWith('/api/chairman')) {
        const u = req.user || auth.user(req);
        if (!u) { if (raw.pathname === '/chairman') { res.writeHead(302, { location: '/login?next=/chairman' }); return res.end(); } return json(res, 401, { error: 'Cần đăng nhập', code: 'LOGIN' }); }
        req.user = u;
        try {
          if (raw.pathname === '/chairman' && req.method === 'GET') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(pages.chairman()); }
          if (raw.pathname === '/api/chairman' && req.method === 'GET') return json(res, 200, { ...chairman.overview(req), canEdit: u.role === 'owner' });
          if (raw.pathname === '/api/chairman/brief' && req.method === 'GET') return json(res, 200, { text: chairman.brief(req).text, config: chairman.cfg().brief });
          if (raw.pathname === '/api/chairman/config' && req.method === 'GET') return json(res, 200, { ...chairman.cfg(), projects: clients.all().filter((e) => e.ws).map((e) => ({ id: e.row.id, name: e.row.name || 'Dự án gốc' })) });
          if (raw.pathname === '/api/chairman/config' && req.method === 'POST') {
            if (u.role !== 'owner') return json(res, 403, { error: 'Chỉ chủ tài khoản đổi đơn vị và kế hoạch' });
            return json(res, 200, chairman.saveCfg(JSON.parse(await readBody(req, 65536) || '{}')));
          }
          // Ma trận duyệt ngân sách + hàng chờ duyệt của lãnh đạo
          if (raw.pathname === '/api/chairman/approvals' && req.method === 'GET') return json(res, 200, { items: chairman.approvals(req), matrix: readMatrix(rootSettings), canEdit: u.role === 'owner' });
          const am = /^\/api\/chairman\/approvals\/(\d+)\/(\d+)\/(approve|reject)$/.exec(raw.pathname);
          if (am && req.method === 'POST') {
            const r = await chairman.decideApproval(req, am[1], am[2], am[3]);
            return json(res, r.ok === false && r.status !== 'pending' ? 400 : 200, { ...r, items: chairman.approvals(req) });
          }
          if (raw.pathname === '/api/chairman/matrix' && req.method === 'POST') {
            if (u.role !== 'owner') return json(res, 403, { error: 'Chỉ chủ tài khoản đổi ngưỡng duyệt' });
            return json(res, 200, saveMatrix(rootSettings, JSON.parse(await readBody(req, 4096) || '{}')));
          }
          if (raw.pathname === '/api/chairman/brief/test' && req.method === 'POST') {
            if (u.role !== 'owner') return json(res, 403, { error: 'Chỉ chủ tài khoản gửi thử' });
            await root.run(() => root.telegram.sendAgency(chairman.brief(req).text));
            return json(res, 200, { ok: true, message: 'Đã gửi bản tin thử qua Telegram' });
          }
          return json(res, 404, { error: 'not found' });
        } catch (e) { return json(res, 400, { error: e.message }); }
      }
      if (await platform.handle(req, res, raw, pages)) return;
      if (await mcc.handle(req, res, raw, pages)) return;
      if (await portal.handle(req, res, raw, pages)) return;
      if (await audits.handle(req, res, raw, pages)) return;
      if (await agency.handle(req, res, raw)) return;
      if (await handleSaasAdmin(req, res, raw)) return;
      if (await backup.handle(req, res, raw)) return;

      // ----- Chọn khách hàng theo đường dẫn /c/<tên>/… (không có = website chính) -----
      let ws = root, url = raw;
      const cm = /^\/c\/([a-z0-9-]+)(\/.*)?$/.exec(raw.pathname);
      if (cm) {
        ws = clients.bySlug(cm[1]);
        if (!ws) return json(res, 404, { error: 'Không tìm thấy khách hàng' });
        if (!cm[2]) { res.writeHead(302, { location: ws.prefix + '/' }); return res.end(); }
        url = new URL(cm[2] + raw.search, 'http://x');
      }
      // Yêu cầu của người dùng = lệnh xem trực tiếp (P1, chờ tối đa 10 giây). Mức ưu tiên do máy chủ đặt, không lấy từ yêu cầu.
      return await adsCtx.run({ bucket: 'P1', interactive: true, tenant: ws.id }, () => ws.run(() => handleWs(ws, req, res, url)));
    } catch (e) {
      // Cổng hạn mức Google Ads chặn → trả 429 / 503 có mã + giờ thử lại, không giả thành công
      if (isGateError(e) && !res.headersSent) return json(res, gateHttpStatus(e.code), quotaBody(e));
      console.error(e);
      if (!res.headersSent) return json(res, 400, { error: 'bad request' });
    }
  }), { clients, root, agency, backup, team, auth, tasks, billing, benchmark, checkup, portal, audits, exec, saas, mcc });

  async function handleSaasPublic(req, res, raw) {
    const p = raw.pathname, q = Object.fromEntries(raw.searchParams);
    const html = (body) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(body); return true; };
    const back = (r) => {
      const w = r.clientId ? clients.byId(r.clientId) : null, prefix = w?.prefix || '';
      res.writeHead(302, { location: `${prefix}/subscribe?paid=${r.ok ? 1 : 0}&msg=${encodeURIComponent(r.message || '')}` }); res.end(); return true;
    };
    if (req.method === 'GET' && p === '/signup') return html(pages.signup());
    if (p === '/api/signup') {
      if (req.method === 'GET') return json(res, 200, saas.publicInfo()), true;
      if (req.method !== 'POST') return json(res, 405, {}), true;
      const ip = clientIp(req), n = (rate.get('su:' + ip) || 0) + 1; rate.set('su:' + ip, n);
      if (n > 10) return json(res, 429, { error: 'Thử lại sau ít phút' }), true;
      try {
        const { ws, user } = saas.signup(JSON.parse(await readBody(req) || '{}'), { ip });
        auth.issue(res, req, user);
        return json(res, 200, { next: ws.prefix + '/settings', username: user.username }), true;
      } catch (e) { return json(res, 400, { error: e.message }), true; }
    }
    if (req.method === 'GET' && p === '/pay/vnpay/ipn') return json(res, 200, saas.vnpayIpn(q)), true;
    if (req.method === 'GET' && p === '/pay/vnpay/return') return back(saas.vnpayReturn(q));
    if (req.method === 'GET' && p === '/pay/momo/return') return back(saas.momoResult(q));
    if (req.method === 'POST' && p === '/pay/momo/ipn') {
      let b = {}; try { b = JSON.parse(await readBody(req, 65_536) || '{}'); } catch { b = {}; }
      saas.momoResult(b); res.writeHead(204); res.end(); return true;
    }
    return false;
  }
  async function handleSaasAdmin(req, res, raw) {
    const p = raw.pathname;
    if (req.method === 'GET' && p === '/saas') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(pages.saas()); return true; }
    if (p !== '/api/saas' && !p.startsWith('/api/saas/')) return false;
    if (!req.user) { json(res, 401, { error: 'login' }); return true; }
    try {
      if (req.method === 'GET' && p === '/api/saas') return json(res, 200, { ...saas.admin(), signupUrl: publicBaseUrl(req) + '/signup', ipn: { vnpay: publicBaseUrl(req) + '/pay/vnpay/ipn', momo: publicBaseUrl(req) + '/pay/momo/ipn' } }), true;
      const b = JSON.parse(await readBody(req) || '{}');
      if (req.method === 'POST' && p === '/api/saas/config') { saas.saveCfg(b); return json(res, 200, saas.admin()), true; }
      const om = /^\/api\/saas\/orders\/([\w-]+)\/paid$/.exec(p);
      if (req.method === 'POST' && om) { const r = saas.markPaid(om[1], { note: `Xác nhận tay: ${req.user.name || 'Chủ'}` }); if (r === 'notfound') throw new Error('Không tìm thấy đơn'); return json(res, 200, saas.admin()), true; }
      if (req.method === 'POST' && p === '/api/saas/extend') { saas.extend(Number(b.clientId), b.days); return json(res, 200, saas.admin()), true; }
      return json(res, 404, { error: 'not found' }), true;
    } catch (e) { return json(res, 400, { error: e.message }), true; }
  }

  async function handleWs(ws, req, res, url) {
    const { collector, adsScript, telegram, actions, leads, monitor, rules, competitors, ai, sales, cro, abtest, calls, lpaudit, audience, budget, adHealth, rsa, revenue, changes, anomaly, zalo, insights } = ws;
    const db = ws.db, admin = adminOf(ws), pages = wsPages(ws);
    {
      // ----- Công khai: script + thu sự kiện -----
      if (req.method === 'GET' && url.pathname === '/t.js') {
        // Chèn cấu hình (A/B, tiêu đề theo từ khóa, nút liên hệ, số điện thoại) vào mã theo dõi; trình duyệt giữ 5 phút
        const pg = ws.protect.trackerConfig();
        const priv = ws.privacy.trackerConfig();
        const zr = ws.zaloRot.trackerConfig();
        const intl = ws.internal?.trackerConfig();
        const cfg = JSON.stringify({ ...cro.trackerConfig(), ...(pg ? { pg } : {}), ...(priv ? { priv } : {}), ...(zr ? { zr } : {}), ...(intl ? { int: intl } : {}), k: ingestOf(ws).current(), b: publicBaseUrl(req) + (ws.prefix || '') }).replace(/</g, '\\u003c');
        res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': 'public, max-age=300', 'access-control-allow-origin': '*' });
        return res.end(String(TRACKER).replace('/*__AG_CFG__*/null', () => cfg));
      }
      // 🛡 Mẫu theo dõi Google Ads: https://<máy chủ>/r?u={lpurl} — ghi click trên máy chủ rồi chuyển sang trang thật (clicklog.js)
      if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname === '/r') {
        const t = redirectTarget(url.searchParams, allowedHosts(db, ws.settings));
        res.setHeader('cache-control', 'no-store'); res.setHeader('referrer-policy', 'no-referrer');
        if (t.error) { res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' }); return res.end(t.error); }
        const ip = clientIp(req);
        // Vượt giới hạn: vẫn chuyển khách sang trang (không làm hỏng quảng cáo), chỉ không ghi
        if (req.method === 'GET' && !overLimit(ws, ip, 'r:')) { try { recordClick(db, { ...t, url: t.dest, ip, userAgent: req.headers['user-agent'] }); } catch (e) { console.error('[click-log]', e.message); } }
        res.writeHead(302, { location: t.dest }); return res.end();
      }
      // 🛡 t.js hỏi: thiết bị này có bị nghi click ảo không? (chỉ trả có / không)
      if (req.method === 'GET' && url.pathname === '/v') {
        const ip = clientIp(req);
        res.setHeader('access-control-allow-origin', '*'); res.setHeader('cache-control', 'no-store');
        if (overLimit(ws, ip, 'v:')) return json(res, 429, {});
        return json(res, 200, ws.protect.verdict({ vid: url.searchParams.get('vid'), fp: url.searchParams.get('fp'), ip, ua: req.headers['user-agent'] }));
      }
      // Số điện thoại riêng cho lượt click quảng cáo (theo dõi cuộc gọi)
      if (req.method === 'GET' && url.pathname === '/num') {
        const ip = clientIp(req);
        res.setHeader('access-control-allow-origin', '*');
        if (overLimit(ws, ip, 'n:')) return json(res, 429, {});
        return json(res, 200, { n: calls.lease(url.searchParams.get('sid'), url.searchParams.get('g')) });
      }
      // 💬 Khách bấm nút Zalo → chọn số Zalo của 1 sale theo cách chia đã cài → mở zalo.me (zalorot.js)
      if (req.method === 'GET' && url.pathname === '/z') {
        const ip = clientIp(req);
        res.setHeader('cache-control', 'no-store'); res.setHeader('referrer-policy', 'no-referrer');
        if (overLimit(ws, ip, 'z:')) return json(res, 429, { error: 'Thử lại sau ít phút' });
        const q = Object.fromEntries(url.searchParams);
        const r = ws.zaloRot.route(q, { ip, userAgent: req.headers['user-agent'] || '' });
        // Chế độ thử trên website (t.js #ag-zalo-test): trả kết quả để hiện lên trang, không chuyển đi
        if (q.t === '1' && q.j === '1') { res.setHeader('access-control-allow-origin', '*'); return json(res, r ? 200 : 404, r ? { line: r.line, url: r.url, why: r.why, on: r.on } : { error: 'Chưa cài số Zalo' }); }
        if (!r) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('Chưa cài số Zalo'); }
        res.writeHead(302, { location: r.url }); return res.end();
      }
      // Zalo OA báo tin nhắn khách gửi tới (khóa bí mật nằm trong đường dẫn) → xác nhận lượt bấm Zalo là liên hệ thật
      const zk = /^\/hook\/zalo\/([\w-]{10,})$/.exec(url.pathname);
      if (zk) {
        const want = Buffer.from(ws.convCheck.zaloKey() || ''), got = Buffer.from(zk[1]);
        if (!want.length || want.length !== got.length || !crypto.timingSafeEqual(want, got)) return json(res, 403, { error: 'Sai khóa' });
        if (req.method !== 'POST') return json(res, 200, { ok: true }); // Zalo thử đường dẫn
        const rawBody = await readBody(req, 65_536);
        let body = {}; try { body = JSON.parse(rawBody || '{}'); } catch { return json(res, 400, { error: 'Không phải JSON' }); }
        try {
          let r;
          try { r = ws.convCheck.zaloWebhook(body, { raw: rawBody, signature: req.headers['x-zevent-signature'] || '' }); }
          catch (e) { ws.zaloApprove.record(body, { ok: false, note: e.message }); throw e; }
          const lk = r._lookup; delete r._lookup;
          ws.zaloApprove.record(body, { ok: true, note: r.ignored || (r.duplicate ? 'trùng' : r.reply ? 'OA trả lời' : r.confirmed ? 'xác nhận liên hệ' : '') });
          json(res, 200, r);
          // G5 Người duyệt nhắn mã gắn Zalo / cập nhật lần tương tác gần nhất
          ws.zaloApprove.onWebhook(body).catch((e) => console.error('[zalo-approve]', e.message));
          // F2.1 Tra hồ sơ Zalo tìm mã click quảng cáo — sau khi đã trả lời Zalo
          if (lk) ws.zaloAds.lookup(lk.userId, lk).catch((e) => console.error('[zalo-ads]', e.message));
          return;
        }
        catch (e) { return json(res, 401, { error: e.message }); }
      }
      // G5 Link duyệt đề xuất gửi qua Zalo OA: GET chỉ xem, POST mới làm (link 1 lần, 24 giờ)
      const zok = /^\/z\/ok\/([A-Za-z0-9_-]{20,64})$/.exec(url.pathname);
      if (zok) {
        res.setHeader('cache-control', 'no-store'); res.setHeader('referrer-policy', 'no-referrer');
        let done = null;
        if (req.method === 'POST') {
          const b = new URLSearchParams(await readBody(req, 2048));
          try { done = await ws.run(() => ws.zaloApprove.decide(zok[1], b.get('action') === 'approve' ? 'approve' : 'reject')); } catch (e) { done = { ok: false, message: e.message }; }
        } else if (req.method !== 'GET') { res.writeHead(405); return res.end(); }
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return res.end(zaloApprovePage(ws.zaloApprove.view(zok[1]), done));
      }
      // Tổng đài báo cuộc gọi về (khóa bí mật nằm trong đường dẫn)
      const hk = /^\/hook\/call\/([\w-]{10,})$/.exec(url.pathname);
      if (hk) {
        const want = Buffer.from(calls.key() || ''), got = Buffer.from(hk[1]);
        if (!want.length || want.length !== got.length || !crypto.timingSafeEqual(want, got)) return json(res, 403, { error: 'Sai khóa' });
        let body = Object.fromEntries(url.searchParams), raw = '';
        if (req.method === 'POST') {
          raw = await readBody(req, 65_536);
          try { body = { ...body, ...JSON.parse(raw) }; } catch { body = { ...body, ...Object.fromEntries(new URLSearchParams(raw)) }; }
        }
        const bad = verifyHook(ws.settings, 'calls', req.headers, req.method === 'POST' ? raw : url.search.slice(1));
        if (bad) return json(res, 401, { error: bad });
        try { return json(res, 200, calls.webhook(body)); } catch (e) { return json(res, 400, { error: e.message }); }
      }
      // Google Sheet (Apps Script) / phần mềm bán hàng gửi doanh thu về (khóa bí mật nằm trong đường dẫn)
      const rk = /^\/hook\/revenue\/([\w-]{10,})$/.exec(url.pathname);
      if (rk) {
        const want = Buffer.from(revenue.key() || ''), got = Buffer.from(rk[1]);
        if (!want.length || want.length !== got.length || !crypto.timingSafeEqual(want, got)) return json(res, 403, { error: 'Sai khóa' });
        if (req.method !== 'POST') return json(res, 405, { error: 'Dùng POST' });
        const raw = await readBody(req, 12_000_000);
        const bad = verifyHook(ws.settings, 'revenue', req.headers, raw);
        if (bad) return json(res, 401, { error: bad });
        let body; try { body = JSON.parse(raw); } catch { body = Object.fromEntries(new URLSearchParams(raw)); }
        try { return json(res, 200, revenue.webhook(body)); } catch (e) { return json(res, 400, { error: e.message }); }
      }
      // 🔌 9. Google Sheets / Looker Studio lấy số liệu (khoá dữ liệu nằm trong đường dẫn, chỉ số tổng hợp)
      const xk = /^\/x\/([\w-]{10,})\/([a-z]+)\.csv$/.exec(url.pathname);
      if (xk && req.method === 'GET') {
        if (!ws.open.check(xk[1])) return json(res, 403, { error: 'Sai khoá dữ liệu' });
        const out = ws.open.csv(xk[2], rangeFromQuery(url.searchParams, { def: 90, maxDays: 730 }));
        if (out == null) return json(res, 404, { error: 'Không có bộ dữ liệu này' });
        res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'cache-control': 'no-store', 'access-control-allow-origin': '*' });
        return res.end(out);
      }
      // 🔌 8. Máy chủ MCP cho trợ lý AI (Streamable HTTP, chỉ đọc). Khoá trong đường dẫn hoặc "Authorization: Bearer <khoá>"
      const mk = /^\/mcp(?:\/([\w-]{10,}))?$/.exec(url.pathname);
      if (mk) {
        res.setHeader('access-control-allow-origin', '*');
        if (req.method === 'OPTIONS') { res.setHeader('access-control-allow-methods', 'POST, GET, DELETE'); res.setHeader('access-control-allow-headers', 'content-type, authorization, mcp-protocol-version, mcp-session-id'); res.writeHead(204); return res.end(); }
        const bearer = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '')?.[1];
        const lvl = ws.open.level(mk[1] || bearer);
        if (!lvl) { res.setHeader('www-authenticate', 'Bearer'); return json(res, 401, { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Sai khoá dữ liệu' } }); }
        if (req.method !== 'POST') { res.setHeader('allow', 'POST'); return json(res, 405, { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Chỉ hỗ trợ POST' } }); }
        const r = await ws.open.mcp(await readBody(req, 262_144), lvl);
        if (!r.body) { res.writeHead(202); return res.end(); }
        return json(res, r.status, r.body);
      }
      if (url.pathname === '/collect') {
        if (req.method === 'OPTIONS') { cors(req, res); res.setHeader('access-control-allow-methods', 'POST'); res.setHeader('access-control-allow-headers', 'content-type'); res.writeHead(204); return res.end(); }
        if (req.method !== 'POST') return json(res, 405, {});
        if (!cors(req, res)) { bump(db, 'reject', 'origin'); return json(res, 403, { error: 'origin' }); }
        const ip = clientIp(req);
        if (overLimit(ws, ip)) { bump(db, 'reject', 'rate_limit'); return json(res, 429, {}); }
        // JSON hỏng / quá lớn / không phải object → 400 (trước đây ném lỗi thành 500 và ghi log rác)
        let ev;
        try { ev = JSON.parse(await readBody(req)); } catch { bump(db, 'reject', 'bad_event'); return json(res, 400, { error: 'bad event' }); }
        if (!ev || typeof ev !== 'object' || Array.isArray(ev)) { bump(db, 'reject', 'bad_event'); return json(res, 400, { error: 'bad event' }); }
        // Khóa nhận sự kiện của đúng khách hàng này (xem ingest.js)
        if (!ingestOf(ws).check(ev.k)) { bump(db, 'reject', 'ingest_key'); return json(res, 403, { error: 'ingest key' }); }
        delete ev.k;
        // IP văn phòng / nhân viên nội bộ: không tính vào số liệu (trừ phiên chạy thử đo lường ?ag_test=)
        if (ws.internal?.drop(ev, ip)) { bump(db, 'reject', 'internal'); res.writeHead(204); return res.end(); }
        collector.handle(ev, { ip, userAgent: req.headers['user-agent'] || '' });
        res.writeHead(204); return res.end();
      }

      // ----- Google Ads Script gửi số liệu / lấy IP cần chặn (xác thực bằng khóa riêng) -----
      if (await adsScript.handle(req, res, url)) return;

      // ----- Phân quyền: vai trò + khách hàng được giao (chưa đăng nhập thì phần dưới tự chuyển tới trang đăng nhập) -----
      if (team.gateWs(req, res, ws, url.pathname)) return;

      // ----- 12. Khách tự đăng ký: hết hạn dùng thử / hết gói → chỉ vào được trang Gia hạn -----
      if (req.user?.role === 'subscriber' && !/^\/(subscribe|api\/subscribe|api\/auth)(\/|$)/.test(url.pathname) && !saas.active(ws.id)) {
        if (url.pathname.startsWith('/api/')) return json(res, 402, { error: 'Hết hạn dùng thử / gói dịch vụ. Vào trang Gia hạn để tiếp tục.', code: 'EXPIRED' });
        res.writeHead(302, { location: ws.prefix + '/subscribe' }); return res.end();
      }
      if (req.method === 'GET' && url.pathname === '/subscribe') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(pages.subscribe()); }
      if (url.pathname === '/api/subscribe' || url.pathname.startsWith('/api/subscribe/')) {
        try {
          // team.check() để trống khi chưa đăng nhập (để phần sau tự chuyển trang) → ở đây phải tự chặn, nếu không
          // người lạ xem được gói, lịch sử đơn và tạo đơn thanh toán giả
          if (!req.user) return json(res, 401, { error: 'Cần đăng nhập', code: 'LOGIN' });
          if (!saas.subOf(ws.id)) return json(res, 404, { error: 'Website này không thuê theo gói' });
          if (req.method === 'GET') return json(res, 200, saas.mine(ws.id));
          if (req.method === 'POST' && url.pathname === '/api/subscribe/order') {
            const o = saas.createOrder(ws.id, JSON.parse(await readBody(req) || '{}'), { base: publicBaseUrl(req), ip: clientIp(req) });
            return json(res, 200, { ref: o.ref, amount: o.amount, ...(await saas.payLink(o)) });
          }
          return json(res, 404, { error: 'not found' });
        } catch (e) { return json(res, 400, { error: e.message }); }
      }
      // ----- Đăng nhập, cài đặt, kết nối Google (tự kiểm tra quyền bên trong) -----
      if (await admin(req, res, url, pages)) return;

      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/dashboard')) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(pages.dashboard());
      }
      if (req.method === 'GET' && url.pathname === '/api/summary') {
        const r = rangeFromQuery(url.searchParams);
        const cr = compareRange(r, url.searchParams.get('cmp'));
        const out = { ...summary(db, r), leadStats: leads.stats(r), health: healthSummary(db), trend: ws.today.trend(r), saved: savedMoney(db, r) };
        // Khách thật theo chiến dịch (cạnh số Google tự đếm) — cùng định nghĩa với src/metrics.js
        const real = realByCampaign({ leadsRows: leads.byCampaign(r), campaigns: out.campaigns, trackedBy: trackedCostBy(db, r.from, r.to) });
        out.campaigns = out.campaigns.map((c) => ({ ...c, real: real.get(c.campaign_name) || null }));
        // Kỳ so sánh có ngày trước khi bắt đầu ghi nhận khách → không so số khách (chỉ so số Google Ads), kèm lý do để giao diện ghi chú
        const since = trackingSince(db);
        out.tracking = { since, note: out.leadStats?.tracking || null };
        if (cr) {
          const p = summary(db, cr), ok = fullyTracked(cr.from, since);
          out.compare = { range: p.range, kpi: p.kpi, leadStats: ok ? leads.stats(cr) : null, leadsSkipped: ok ? null : { since, reason: since ? `Kỳ trước có ngày trước ${since.split('-').reverse().join('/')} — lúc đó chưa ghi nhận khách` : 'Chưa gắn mã theo dõi' } };
        }
        return json(res, 200, out);
      }
      // Sự kiện dùng app ẩn danh (core.js gửi): mở trang, bấm hành động chính, lỗi giao diện
      if (req.method === 'POST' && url.pathname === '/api/ui/ev') {
        try {
          const b = JSON.parse(await readBody(req, 2048) || '{}');
          for (const ev of (Array.isArray(b.e) ? b.e : [b]).slice(0, 20)) usageOf(ws).record(req.user, ev);
          res.writeHead(204); return res.end();
        } catch (e) { return json(res, 400, { error: e.message }); }
      }
      // Việc cần làm: 1 danh sách gom mọi nguồn (src/todo.js), lọc theo quyền người xem
      if (url.pathname === '/api/today' || url.pathname === '/api/actions' || url.pathname.startsWith('/api/actions/')) {
        const td = ws._todo || (ws._todo = makeTodo({ ws, tasks, can }));
        try {
          if (req.method === 'GET' && url.pathname === '/api/today') {
            // Bản nhanh cho Tổng quan & số trên menu (giữ dạng cũ: việc được giao có id = mã việc)
            const d = td.list(req.user, { full: false });
            return json(res, 200, { items: d.items.map((x) => ({ ...x, aid: x.id, id: x.src === 'task' ? x.taskId : x.id })), counts: d.counts });
          }
          if (req.method === 'GET' && url.pathname === '/api/actions') {
            const d = td.list(req.user, { full: true });
            return json(res, 200, { ...d, me: req.user ? req.user.id : null, health: ws.coach.health() });
          }
          const b = JSON.parse(await readBody(req, 4096) || '{}');
          if (req.method === 'POST' && url.pathname === '/api/actions/hide') return json(res, 200, td.hide(b.id, b.days, { reason: b.reason, by: req.user?.name || req.user?.username || '' }));
          if (req.method === 'POST' && url.pathname === '/api/actions/unhide-all') return json(res, 200, td.unhideAll());
        } catch (e) { return json(res, 400, { error: e.message }); }
        return json(res, 404, { error: 'Không có' });
      }
      // F3.1 Sửa bằng 1 nút: xem trước → áp dụng → hoàn tác (src/fixes.js)
      if (url.pathname.startsWith('/api/fix/') && ws.fixes) {
        const who = req.user?.name || req.user?.username || '';
        try {
          if (req.method === 'GET' && url.pathname === '/api/fix/preview') return json(res, 200, ws.fixes.preview(String(url.searchParams.get('key') || '')));
          if (req.method === 'GET' && url.pathname === '/api/fix/history') return json(res, 200, { items: ws.fixes.history(30) });
          if (req.method === 'POST' && url.pathname === '/api/fix/apply') { const b = JSON.parse(await readBody(req, 65_536) || '{}'); return json(res, 200, await ws.fixes.apply(String(b.key || ''), b.ids ?? null, who)); }
          if (req.method === 'POST' && url.pathname === '/api/fix/undo') { const b = JSON.parse(await readBody(req, 4096) || '{}'); return json(res, 200, await ws.fixes.undo(b.id, who)); }
        } catch (e) { return json(res, 400, { error: e.message }); }
        return json(res, 404, { error: 'Không có' });
      }
      // ----- Khách hàng tiềm năng -----
      if (req.method === 'GET' && url.pathname === '/leads') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(pages.leads()); }
      // ----- Danh sách chuyển đổi -----
      if (req.method === 'GET' && url.pathname === '/conversions') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(pages.conversions()); }
      if (req.method === 'GET' && (url.pathname === '/api/conversions' || url.pathname === '/api/conversions.csv')) {
        const q = url.searchParams, f = {};
        for (const k of ['name', 'group', 'campaign', 'upload', 'device', 'quality', 'lead']) f[k] = (q.get(k) || '').slice(0, 200);
        f.q = (q.get('q') || '').slice(0, 100);
        const r = rangeFromQuery(q);
        if (url.pathname.endsWith('.csv')) {
          const out = ws.convList.csv(r, f, (q.get('cols') || '').split(',').filter(Boolean).slice(0, 40));
          try { ws.privacy.access('export', req.user, out.n); } catch { /* bỏ qua */ }
          res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="chuyen-doi-${r.from}-${r.to}.csv"` });
          return res.end(out.text);
        }
        return json(res, 200, ws.convList.list(r, f, { offset: q.get('offset'), limit: q.get('limit'), sort: q.get('sort') || 'new' }));
      }
      if (url.pathname === '/api/conversions/settings') {
        if (req.method === 'GET') return json(res, 200, ws.convList.config());
        if (req.method === 'POST') return json(res, 200, ws.convList.setConfig(JSON.parse(await readBody(req) || '{}')));
      }
      if (req.method === 'POST' && url.pathname === '/api/conversions/weekly-test') {
        const r = await ws.convList.weekly(Date.now(), { force: true }).catch((e) => ({ ok: false, message: e.message }));
        return json(res, r.ok ? 200 : 400, r.ok ? r : { error: r.message || 'Không gửi được' });
      }
      const cdm = /^\/api\/conversions\/(\d+)$/.exec(url.pathname);
      if (req.method === 'GET' && cdm) { const d = ws.convList.detail(cdm[1]); return d ? json(res, 200, d) : json(res, 404, { error: 'Không tìm thấy chuyển đổi' }); }
      if (req.method === 'GET' && url.pathname === '/api/leads') {
        const q = url.searchParams;
        try { ws.privacy.access('view', req.user); } catch { /* không chặn việc xem */ }
        const out = leads.list({ days: rangeFromQuery(q), status: q.get('status') || '', quality: q.get('quality') || '', q: (q.get('q') || '').slice(0, 100), onlySale: saleOnly(req), old: q.get('order') === 'old', sort: q.get('order') === 'score' ? 'score' : '' });
        // Sale (không có quyền xem dashboard) không thấy chi phí quảng cáo — kế hoạch UX mục 7. ROAS cũng suy ra được chi phí nên bỏ luôn.
        if (req.user && !can(req.user, 'dashboard.view')) { const { adsCost, costPerLead, costPerWon, roas, ...rest } = out.stats || {}; out.stats = rest; }
        return json(res, 200, out);
      }
      if (req.method === 'GET' && url.pathname === '/api/leads.csv') {
        res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="leads-${new Date().toISOString().slice(0, 10)}.csv"` });
        const csv = leads.csv(rangeFromQuery(url.searchParams, { def: 90 }));
        try { ws.privacy.access('export', req.user, Math.max(0, String(csv).split('\n').filter(Boolean).length - 1)); } catch { /* bỏ qua */ }
        return res.end(csv);
      }
      if (req.method === 'POST' && url.pathname === '/api/leads') {
        try {
          const r = leads.addManual(JSON.parse(await readBody(req) || '{}'));
          if (saleOnly(req)) leads.update(r.id, { assigned_to: saleOnly(req) }); // sale tự thêm lead → giao cho chính mình
          return json(res, 200, leads.get(r.id));
        }
        catch (e) { return json(res, 400, { error: e.message }); }
      }
      const lm = /^\/api\/leads\/(\d+)$/.exec(url.pathname);
      if (req.method === 'POST' && lm) {
        try {
          const b = JSON.parse(await readBody(req) || '{}');
          const own = saleOnly(req);
          if (own) {
            const l = leads.get(Number(lm[1]));
            if (!l || (l.assigned_to && l.assigned_to !== own)) return json(res, 403, { error: 'Lead này đã giao cho sale khác', code: 'FORBIDDEN' });
            delete b.assigned_to; // sale không tự chia lại lead
          }
          return json(res, 200, leads.update(Number(lm[1]), b));
        }
        catch (e) { return json(res, 400, { error: e.message }); }
      }
      // ----- Xác nhận liên hệ thật + hộp liên hệ chờ xử lý (convcheck.js) -----
      if (url.pathname === '/api/inbox' && req.method === 'GET') return json(res, 200, ws.convCheck.inbox({ days: Math.min(60, Math.max(1, Number(url.searchParams.get('days')) || 14)) }));
      if (url.pathname === '/api/inbox/mode' && req.method === 'POST') { // bật / tạm tắt hộp liên hệ (phòng sales chưa dùng)
        const b = JSON.parse(await readBody(req, 1024) || '{}');
        return json(res, 200, ws.convCheck.setInbox(!!b.on));
      }
      const ib = /^\/api\/inbox\/(\d+)$/.exec(url.pathname);
      if (ib && req.method === 'POST') {
        try { return json(res, 200, ws.convCheck.resolve(Number(ib[1]), JSON.parse(await readBody(req) || '{}'), saleOnly(req) || req.user?.name || req.user?.username || '')); }
        catch (e) { return json(res, 400, { error: e.message }); }
      }
      if (url.pathname === '/api/convcheck' || url.pathname.startsWith('/api/convcheck/')) {
        const p = url.pathname.slice('/api/convcheck'.length), base = publicBaseUrl(req) + ws.prefix;
        try {
          if (req.method === 'GET' && p === '') {
            const st = ws.convCheck.state(base); // link webhook Zalo có khoá → chỉ người có quyền Cài đặt thấy
            if (req.user && !can(req.user, 'settings') && st.zalo) st.zalo = { ...st.zalo, url: st.zalo.url ? '(chỉ người có quyền Cài đặt xem được)' : '' };
            return json(res, 200, { ...st, verifier: String(rootSettings.get('zalo.verifier') || '').split(',').filter(Boolean) });
          }
          if (req.method === 'GET' && p === '/unique') return json(res, 200, ws.convCheck.unique(rangeFromQuery(url.searchParams, { def: 30 })));
          if (req.method === 'GET' && p === '/health') return json(res, 200, ws.convCheck.health());
          if (req.method === 'POST' && p === '') {
            const b = JSON.parse(await readBody(req) || '{}');
            if (b.verifier !== undefined) { // mã xác minh tên miền của Zalo dùng chung cho cả máy chủ → thêm vào danh sách
              const v = String(b.verifier || '').trim().replace(/^zalo_verifier/, '').replace(/\.html$/, '');
              if (v && !/^[A-Za-z0-9_-]{6,64}$/.test(v)) return json(res, 400, { error: 'Mã xác minh Zalo không hợp lệ' });
              if (v) rootSettings.set({ 'zalo.verifier': [...new Set([...String(rootSettings.get('zalo.verifier') || '').split(',').filter(Boolean), v])].slice(-20).join(',') });
            }
            ws.convCheck.save(b);
            return json(res, 200, { ...ws.convCheck.state(base), verifier: String(rootSettings.get('zalo.verifier') || '').split(',').filter(Boolean) });
          }
          if (req.method === 'POST' && p === '/zalo-key') { ws.convCheck.zaloKey({ create: true }); return json(res, 200, ws.convCheck.state(base)); }
        } catch (e) { return json(res, 400, { error: e.message }); }
        return json(res, 404, { error: 'Không có' });
      }
      // ----- 56. Zalo ZNS (quyền "settings") -----
      if (url.pathname === '/api/zalo' || url.pathname.startsWith('/api/zalo/')) {
        try {
          if (req.method === 'GET' && url.pathname === '/api/zalo') return json(res, 200, zalo.state());
          if (req.method === 'POST' && url.pathname === '/api/zalo') return json(res, 200, zalo.save(JSON.parse(await readBody(req) || '{}')));
          if (req.method === 'POST' && url.pathname === '/api/zalo/disconnect') return json(res, 200, zalo.disconnect());
          if (req.method === 'POST' && url.pathname === '/api/zalo/test') { const b = JSON.parse(await readBody(req) || '{}'); return json(res, 200, await zalo.test(b.kind, b.phone)); }
          // G5 Người duyệt qua Zalo + G4.2 chẩn đoán webhook
          if (req.method === 'GET' && url.pathname === '/api/zalo/approvers') return json(res, 200, { ...ws.zaloApprove.state(), diag: ws.zaloApprove.diagnose() });
          if (req.method === 'POST' && url.pathname === '/api/zalo/approvers/code') return json(res, 200, ws.zaloApprove.linkCode(req.user || { name: 'Quản trị', role: 'owner' }));
          if (req.method === 'POST' && url.pathname === '/api/zalo/approvers/remove') { const b = JSON.parse(await readBody(req) || '{}'); return json(res, 200, ws.zaloApprove.removeApprover(b.id)); }
        } catch (e) { return json(res, 400, { error: e.message }); }
        return json(res, 404, { error: 'not found' });
      }
      // ----- Tối ưu: quy tắc tự động, đối thủ, trợ lý AI -----
      if (req.method === 'GET' && url.pathname === '/optimize') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(pages.optimize()); }
      if (req.method === 'GET' && url.pathname === '/api/rules') return json(res, 200, rules.list());
      if (req.method === 'GET' && url.pathname === '/api/rules/simulate') {
        try { return json(res, 200, rules.whatIf({ kind: url.searchParams.get('kind'), campaign_id: url.searchParams.get('campaign_id'), amount: url.searchParams.get('amount') })); }
        catch (e) { return json(res, 400, { error: e.message }); }
      }
      if (req.method === 'POST' && url.pathname === '/api/rules/config') {
        try { rules.saveConfig(JSON.parse(await readBody(req) || '{}')); } catch (e) { return json(res, 400, { error: e.message }); }
        return json(res, 200, rules.list());
      }
      // 7. Quy tắc bằng lời: AI soạn → Sếp xem trước → Áp dụng
      if (req.method === 'POST' && url.pathname === '/api/rules/nl') {
        try { return json(res, 200, await ws.nlRules.draft(JSON.parse(await readBody(req) || '{}').text)); } catch (e) { return json(res, 400, { error: e.message }); }
      }
      if (req.method === 'POST' && url.pathname === '/api/rules/nl/apply') {
        try { const r = ws.nlRules.apply(JSON.parse(await readBody(req) || '{}').changes); return json(res, 200, { ...r, state: rules.list() }); } catch (e) { return json(res, 400, { error: e.message }); }
      }
      if (req.method === 'POST' && url.pathname === '/api/rules/check') {
        const ids = await rules.tick();
        return json(res, 200, { ...rules.list(), created: ids.length });
      }
      const rm = /^\/api\/rules\/(\d+)\/(approve|reject)$/.exec(url.pathname);
      if (req.method === 'POST' && rm) {
        const r = await rules.decide(Number(rm[1]), rm[2], Date.now(), req.user?.name || req.user?.username || '', req.user ? { role: req.user.role } : null);
        return json(res, r.status ? 200 : 404, { ...r, state: rules.list() });
      }
      // ----- Ngân sách tháng + mô phỏng, sức khỏe quảng cáo, mẫu quảng cáo AI, danh sách loại trừ đề xuất -----
      if (url.pathname.startsWith('/api/opt/')) {
        const p = url.pathname.slice(9);
        const body = async () => JSON.parse(await readBody(req, 200_000) || '{}');
        try {
          if (req.method === 'GET') {
            if (p === 'budget') return json(res, 200, { pacing: budget.pacing(), sim: budget.simulate(Number(url.searchParams.get('extra')) || 0), curve: budget.curve(), forecast: budget.forecast() });
            if (p === 'simulate') return json(res, 200, budget.simulate(Number(url.searchParams.get('extra')) || 0));
            if (p === 'health') return json(res, 200, { ...adHealth.status(), scriptVersion: adsScript.status().version, viaApi: rules.viaApi() });
            if (p === 'rsa') return json(res, 200, rsa.status());
            if (p === 'adtest') return json(res, 200, { ...ws.adtest.report(), todo: ws.adtest.todo().map((x) => ws.fixes.decorate(x)), canEdit: !req.user || can(req.user, 'ads.edit') });
            if (p === 'exclusions') return json(res, 200, { placements: rules.placementCandidates().slice(0, 100), geo: rules.geoCandidates(), inventory: rules.list().inventory });
            if (p === 'watch') return json(res, 200, watchState(req, url.searchParams));
          }
          if (req.method === 'POST') {
            if (p === 'budget') { budget.saveConfig(await body()); return json(res, 200, { pacing: budget.pacing(), sim: budget.simulate(0), curve: budget.curve(), forecast: budget.forecast() }); }
            if (p === 'health/check') { await adHealth.checkUrls(Date.now(), { force: true, limit: 50 }); await adHealth.notify(); return json(res, 200, { ...adHealth.status(), scriptVersion: adsScript.status().version, viaApi: rules.viaApi() }); }
            if (p === 'watch') { anomaly.saveConfig(await body()); changes.updateImpacts(); return json(res, 200, watchState(req, url.searchParams)); }
            if (p === 'watch/check') {
              const date = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('date') || '') ? url.searchParams.get('date') : undefined;
              changes.updateImpacts(); const found = anomaly.detect(date);
              return json(res, 200, { ...watchState(req, url.searchParams), found: found.length });
            }
            const rv = /^changes\/([a-f0-9]{8,40})\/revert$/.exec(p);
            if (rv) {
              const c = changes.get(rv[1]);
              const r = c?.revert ? JSON.parse(c.revert) : null;
              if (!c || !r || !c.campaign_id) throw new Error('Thay đổi này không hoàn tác tự động được — hãy sửa trực tiếp trong Google Ads');
              const name = changes.names().get(c.campaign_id) || c.campaign_id;
              const out = await rules.enqueue({ rule: 'revert', kind: r.kind, campaign_id: c.campaign_id, campaign_name: name, params: r.kind === 'budget' ? { amount: r.amount } : {},
                reason: `Hoàn tác thay đổi ngày ${c.date.slice(8, 10)}/${c.date.slice(5, 7)}: ${c.text}`, dedupe: `revert|${c.id}|${Date.now()}` });
              return json(res, 200, { ...out, ...watchState(req, url.searchParams) });
            }
            if (p === 'adtest/refresh') {
              if (!enabled.ads) throw new Error('Cần kết nối Google Ads API (Kết nối → Google Ads) để lấy số liệu từng mẫu quảng cáo');
              return json(res, 200, { message: await ws.adtest.sync(Date.now(), { force: true }) });
            }
            if (p === 'rsa/generate') { const b = await body(); return json(res, 200, { draft: await rsa.generate(b), status: rsa.status() }); }
            const rm2 = /^rsa\/(\d+)\/(save|push|delete)$/.exec(p);
            if (rm2) {
              const id = Number(rm2[1]);
              if (rm2[2] === 'save') return json(res, 200, { draft: rsa.save(id, await body()), status: rsa.status() });
              if (rm2[2] === 'push') { const r = await rsa.push(id, await body()); return json(res, 200, { ...r, status: rsa.status() }); }
              rsa.remove(id); return json(res, 200, { status: rsa.status() });
            }
          }
          return json(res, 404, { error: 'not found' });
        } catch (e) { return json(res, 400, { error: e.message }); }
      }
      function watchState(rq, q) {
        const mask = rq.user && !can(rq.user, 'ads.edit') ? maskEmail : null;
        return { config: anomaly.config(), levels: Object.fromEntries(Object.entries(anomaly.levels).map(([k, v]) => [k, v.label])), anomalies: anomaly.list(30),
          changes: changes.status({ maskUser: mask, days: Math.min(60, Number(q.get('days')) || 28), campaign: q.get('campaign') || '', who: q.get('who') || '' }),
          scriptVersion: adsScript.status().version, scriptConnected: adsScript.status().connected, viaApi: rules.viaApi(), canEdit: !mask };
      }
      if (req.method === 'GET' && url.pathname === '/api/competitors') {
        return json(res, 200, competitors.analysis(url.searchParams.has('scope') ? url.searchParams.get('scope') : null));
      }
      if (req.method === 'POST' && url.pathname === '/api/competitors/upload') {
        try {
          const b = JSON.parse(await readBody(req, 8_000_000) || '{}');
          const buf = Buffer.from(String(b.file || ''), 'base64');
          if (!buf.length) throw new Error('Chưa chọn file');
          const r = competitors.importCsv(buf, { from: b.from || '', to: b.to || '' });
          competitors.notifyImport(r.alerts).catch(() => {});
          return json(res, 200, { ...r, analysis: competitors.analysis(null) });
        } catch (e) { return json(res, 400, { error: e.message }); }
      }
      if (req.method === 'POST' && url.pathname === '/api/competitors/delete') {
        const b = JSON.parse(await readBody(req) || '{}');
        competitors.remove(String(b.period_start || ''), String(b.period_end || ''), String(b.scope || ''));
        return json(res, 200, competitors.analysis(null));
      }
      // ----- 59–68. Cơ hội: Google Ads × Search Console × GA4 × website -----
      if (req.method === 'GET' && url.pathname === '/growth') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(pages.growth()); }
      if (url.pathname.startsWith('/api/growth/')) {
        const p = url.pathname.slice(12), q = url.searchParams, R = rangeFromQuery(q, { def: 28 }), has = (t) => !!ws.db.prepare(`SELECT 1 FROM ${t} LIMIT 1`).get();
        try {
          if (req.method === 'GET') {
            const out = {
              opportunities: () => ({ ...insights.opportunities(R), watch: insights.watchList() }),
              funnel: () => ({ ...insights.funnel(R, q.get('cmp') || 'prev'), devices: insights.breakdown(R, 'device'), campaigns: insights.breakdown(R, 'campaign') }),
              seo: () => ({ overlap: insights.overlap(R), watch: insights.watchList(), gaps: insights.gaps(R), ideas: insights.seoIdeas(R) }),
              seo200: () => ws.seo200.status(q.get('id')),
              seokw: () => ws.seokw.status(R),
              // SEO mở rộng (seoplus.js / seoserp.js / seolocal.js)
              'seo/overview': () => ws.seoplus.overview(R),
              'seo/cannibal': () => ws.seoplus.cannibal(),
              'seo/pages': () => ({ decay: ws.seoplus.decay(), rewrites: { candidates: ws.seoplus.rewriteCandidates(), list: ws.seoplus.rewriteList(), ai: !!config.ai?.apiKey }, links: ws.seoplus.linkSuggestions() }),
              'seo/content': () => ws.seoplus.plan(R),
              'seo/tech': () => ws.seoplus.tech(),
              'seo/rivals': () => ({ cfg: ws.seoserp.cfg(), ranks: ws.seoserp.ranks(), backlinks: ws.seoserp.backlinks() }),
              'seo/serp-history': () => ({ history: ws.seoserp.history(q.get('q') || '') }),
              'seo/local': () => ws.seolocal.report(R),
              landing: () => insights.landing(R, q.get('by') || 'page'),
              measure: () => ({ ...insights.measure(R), conv: insights.convAudit() }),
              journey: () => insights.journey(R),
              channels: () => ({ ...ws.channels.overview(R), attribution: ws.channels.attribution(R), conn: ws.channels.conn() }),
              quality: () => ws.channels.leadQuality(R, { margin: ws.business.cfg().margin }),
              tracking: () => ws.channels.trackingAudit(Date.now(), { force: q.get('force') === '1' }),
            }[p];
            if (!out) return json(res, 404, { error: 'not found' });
            return json(res, 200, { range: { from: R.from, to: R.to, days: R.days }, connected: { ads: enabled.ads || !!adsScript.status().lastAt || has('ads_daily'), ga4: enabled.ga4 || has('ga4_daily') || has('ga4_landing'), gsc: enabled.gsc || has('gsc_query_daily') }, ...(await out()) });
          }
          const b = JSON.parse(await readBody(req) || '{}'), R0 = () => R;
          // 🏆 Chấm SEO 200 yếu tố: chỉ trang công khai (chặn địa chỉ nội bộ)
          if (p === 'seo200/run') {
            const u = new URL(String(b.url || ''));
            if (!/^https?:$/.test(u.protocol) || /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.|\[)/i.test(u.hostname) || !u.hostname.includes('.')) throw new Error('Địa chỉ trang không hợp lệ');
            const audit = await ws.seo200.run({ url: u.href, keyword: String(b.keyword || '').slice(0, 120) });
            return json(res, 200, { ...ws.seo200.status(audit?.id), audit });
          }
          if (p === 'seo200/compare') {
            const chk = (x) => { const u = new URL(String(x || '')); if (!/^https?:$/.test(u.protocol) || /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.|\[)/i.test(u.hostname) || !u.hostname.includes('.')) throw new Error('Địa chỉ trang không hợp lệ'); return u.href; };
            return json(res, 200, { compare: await ws.seo200.compare({ url: chk(b.url), competitor: chk(b.competitor), keyword: String(b.keyword || '').slice(0, 120) }) });
          }
          if (p === 'seo200/monitor') { ws.seo200.setMonitor(String(b.url || '').slice(0, 500), b.keyword, !!b.on, req.user?.name || ''); return json(res, 200, ws.seo200.status(b.audit || null)); }
          if (p === 'seo/settings') { ws.settings.set({ seoWeekly: b.weekly ? '1' : '0' }); return json(res, 200, { weekly: !!b.weekly }); }
          if (p === 'seo/report') return json(res, 200, { report: await ws.seokw.tick(Date.now(), { force: true }) });
          if (p === 'seokw/track') return json(res, 200, { tracked: ws.seokw.track(b.query, req.user?.name || '') });
          // ---- SEO mở rộng ----
          const by = req.user?.name || '';
          if (p === 'seo/value-settings') {
            const v = {};
            if (b.cpc !== undefined) v['seo.cpc'] = String(Math.max(0, Math.round(Number(String(b.cpc).replace(/[^\d]/g, '')) || 0))) === '0' ? null : String(Math.round(Number(String(b.cpc).replace(/[^\d]/g, ''))));
            if (b.brand !== undefined) v['seo.brand'] = String(b.brand || '').slice(0, 300) || null;
            if (b.brandName !== undefined) v['seo.brandName'] = String(b.brandName || '').slice(0, 80) || null;
            ws.settings.set(v); return json(res, 200, ws.seoplus.overview(R0()));
          }
          if (p === 'seo/cannibal/state') { insights.setState(`cannibal|${String(b.query || '').slice(0, 200)}`, b.status === 'skip' ? 'skip' : 'done'); return json(res, 200, ws.seoplus.cannibal()); }
          if (p === 'seo/rewrite/suggest') return json(res, 200, { rewrite: await ws.seoplus.suggestRewrite(String(b.url || '').slice(0, 1000), by) });
          if (p === 'seo/rewrite/apply') return json(res, 200, { rewrite: ws.seoplus.applyRewrite(b.id, { title: b.title, desc: b.desc }, by) });
          if (p === 'seo/rewrite/drop') return json(res, 200, ws.seoplus.dropRewrite(b.id));
          if (p === 'seo/links/check') return json(res, 200, { item: await ws.seoplus.checkLinks(String(b.target || '')) });
          if (p === 'seo/idea') return json(res, 200, { briefs: ws.seoplus.addIdea({ query: b.query, source: b.source, reason: b.reason }, by) });
          if (p === 'seo/brief') return json(res, 200, { brief: await ws.seoplus.makeBrief(b.id) });
          if (p === 'seo/brief/update') return json(res, 200, { briefs: ws.seoplus.updateBrief(b.id, b) });
          if (p === 'seo/schedule') return json(res, 200, { briefs: ws.seoplus.schedule(b.perWeek) });
          if (p === 'seo/alerts/settings') { ws.settings.set({ seoAlerts: b.on ? '1' : '0' }); return json(res, 200, { on: !!b.on }); }
          if (p === 'seo/alerts/run') return json(res, 200, { fresh: await ws.seoplus.tick(Date.now(), { force: true }), tech: ws.seoplus.tech() });
          if (p === 'seo/inspect') {
            if (!enabled.gsc) throw new Error('Cần kết nối Search Console');
            const urls = (Array.isArray(b.urls) ? b.urls : [b.url]).map((u) => String(u || '').trim()).filter((u) => /^https?:\/\/[^/]+\.[^/]+/i.test(u)).slice(0, 10);
            if (!urls.length) throw new Error('Nhập địa chỉ trang đầy đủ, bắt đầu bằng https://');
            await inspectBatch(ws.db, { inspectUrl }, { urls });
            return json(res, 200, ws.seoplus.tech());
          }
          if (p === 'seo/serp/settings') return json(res, 200, { cfg: ws.seoserp.setCfg(b) });
          if (p === 'seo/serp/run') return json(res, 200, await ws.seoserp.checkRanks());
          if (p === 'seo/backlinks/run') return json(res, 200, { backlinks: await ws.seoserp.refreshBacklinks() });
          if (p === 'seo/local/locations') return json(res, 200, { locations: await ws.seolocal.locations() });
          if (p === 'seo/local/set') return json(res, 200, { cfg: ws.seolocal.setLocation(b) });
          if (p === 'seo/local/sync') return json(res, 200, await ws.seolocal.syncNow());
          if (p === 'seo/local/reply') return json(res, 200, await ws.seolocal.reply(b.id, b.comment));
          if (p === 'seokw/untrack') return json(res, 200, { tracked: ws.seokw.untrack(b.query) });
          if (p === 'seo200/manual') { ws.seo200.setManual(b.id, b.status, b.note, req.user?.name || ''); return json(res, 200, ws.seo200.status(b.audit || null)); }
          if (p === 'watch') return json(res, 200, { watch: insights.watch(b.query, req.user?.name || '') });
          if (p === 'unwatch') { insights.unwatch(b.query); return json(res, 200, { ok: true }); }
          if (p === 'add-keyword') return json(res, 200, await insights.addKeyword(b));
          if (p === 'state') { insights.setState(b.key, b.status); return json(res, 200, { ok: true }); }
          if (p === 'task') {
            const u = req.user || auth.user(req);
            if (!u) throw new Error('Cần đăng nhập');
            const t = tasks.create(u, { ws_id: ws.id, title: String(b.title || '').slice(0, 200), detail: String(b.detail || '').slice(0, 2000), priority: b.priority || 'trung bình', link: GROWTH_HOME[b.tab] || '/coach', assignee: b.assignee ?? '' });
            if (b.key) insights.setState(b.key, 'doing', `Đã giao việc #${t.id}`);
            return json(res, 200, { ok: true, task: t });
          }
          return json(res, 404, { error: 'not found' });
        } catch (e) { return json(res, 400, { error: e.message }); }
      }
      // ----- 79. Kênh quảng cáo khác: kết nối Facebook / TikTok, nhập file CSV, đồng bộ -----
      if (url.pathname.startsWith('/api/channels/') && req.method === 'POST') {
        const p = url.pathname.slice(14);
        try {
          if (p === 'connect') return json(res, 200, ws.channels.saveConn(JSON.parse(await readBody(req) || '{}')));
          if (p === 'import') { const b = JSON.parse(await readBody(req, 3_000_000) || '{}'); return json(res, 200, ws.channels.importCsv(b.channel, String(b.text || ''))); }
          if (p === 'sync') return json(res, 200, await ws.channels.sync(35));
          return json(res, 404, { error: 'not found' });
        } catch (e) { return json(res, 400, { error: e.message }); }
      }
      // ----- 73, 74, 76, 82–84, 87. Kinh doanh: mục tiêu, lợi nhuận thật, chia ngân sách, thí nghiệm, mùa vụ, kế hoạch 90 ngày -----
      if (req.method === 'GET' && url.pathname === '/business') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(pages.business()); }
      if (url.pathname.startsWith('/api/biz/')) {
        const p = url.pathname.slice(9), q = url.searchParams, biz = ws.business;
        try {
          if (req.method === 'GET') {
            const out = {
              goals: () => ({ ...biz.goals(), settings: biz.cfg() }),
              profit: () => biz.profit(rangeFromQuery(q, { def: 30 })),
              attribution: () => ({ funnel: biz.funnel(rangeFromQuery(q, { def: 30 })), cohorts: biz.cohorts() }),
              allocation: () => biz.allocation(),
              experiments: () => ({ items: biz.experiments(), campaigns: db.prepare('SELECT DISTINCT campaign_name n FROM ads_daily WHERE date >= ? ORDER BY 1').all(new Date(Date.now() - 90 * 86400_000).toISOString().slice(0, 10)).map((x) => x.n).filter(Boolean) }),
              seasonality: () => biz.seasonality(Date.now(), { refresh: q.get('refresh') === '1' }),
              plan: () => ({ plan: biz.latestPlan(), ai: !!config.ai?.apiKey }),
            }[p];
            if (!out) return json(res, 404, { error: 'not found' });
            return json(res, 200, await out());
          }
          const b = JSON.parse(await readBody(req, 65_536) || '{}'), who = req.user?.name || '';
          if (p === 'settings') return json(res, 200, { settings: biz.saveCfg(b), ...biz.goals() });
          if (p === 'allocation/apply') {
            const al = biz.allocation(), m = al.moves[Number(b.index)];
            if (!m) throw new Error('Đề xuất đã thay đổi — tải lại trang');
            return json(res, 200, { ok: true, actions: biz.applyMove(m), message: 'Đã tạo đề xuất đổi ngân sách — duyệt ở trang Tối ưu → Đề xuất' });
          }
          if (p === 'experiments') return json(res, 200, { id: biz.addExperiment(b, who), items: biz.experiments() });
          const em = /^experiments\/(\d+)\/(close|delete)$/.exec(p);
          if (em) { if (em[2] === 'close') biz.closeExperiment(Number(em[1]), b.learning); else biz.deleteExperiment(Number(em[1])); return json(res, 200, { items: biz.experiments() }); }
          if (p === 'plan') return json(res, 200, await biz.makePlan({ by: who, useAi: b.ai !== false }));
          if (p === 'plan/tasks') {
            const u = req.user || auth.user(req);
            if (!u) throw new Error('Cần đăng nhập');
            const pl = biz.latestPlan(); if (!pl) throw new Error('Chưa có kế hoạch');
            const phase = pl.plan.phases?.[Number(b.phase) || 0]; if (!phase) throw new Error('Không có giai đoạn này');
            const weeks = String(phase.weeks || '').match(/(\d+)\s*[–-]\s*(\d+)/), endWeek = weeks ? Number(weeks[2]) : 4 * ((Number(b.phase) || 0) + 1);
            const due = new Date(pl.created_at + endWeek * 7 * 86400_000 + 7 * 3600_000).toISOString().slice(0, 10);
            const made = phase.items.map((it) => tasks.create(u, { ws_id: ws.id, title: String(it.title).slice(0, 200), detail: `${phase.name}\nNgười làm: ${it.owner}\nĐo bằng: ${it.kpi}`, priority: 'trung bình', link: '/business#ke-hoach', assignee: b.assignee ?? '', due }));
            return json(res, 200, { ok: true, count: made.length, message: `Đã tạo ${made.length} việc` });
          }
          return json(res, 404, { error: 'not found' });
        } catch (e) { return json(res, 400, { error: e.message }); }
      }
      // ----- 💬 Chia khách Zalo cho sale (zalorot.js) -----
      if (req.method === 'GET' && url.pathname === '/zalo') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(pages.zalo()); }
      if (url.pathname === '/api/zrot' || url.pathname.startsWith('/api/zrot/')) {
        const zr = ws.zaloRot, p = url.pathname.slice('/api/zrot'.length);
        try {
          if (req.method === 'GET' && p === '') {
            const r = rangeFromQuery(url.searchParams, { def: 30, maxDays: 400 });
            return json(res, 200, { cfg: zr.config(), report: zr.report(r), recent: zr.recent(40), range: { from: r.from, to: r.to, days: r.days },
              link: publicBaseUrl(req) + ws.prefix + '/z', oa: { ready: !!ws.convCheck.zaloKey(), last: Number(ws.settings.get('_zaloHookAt') || 0) } });
          }
          // F2.1 Chat Zalo từ quảng cáo nhắn tin của Google
          if (req.method === 'GET' && p === '/ads') { const r = rangeFromQuery(url.searchParams, { def: 30, maxDays: 400 }); return json(res, 200, ws.zaloAds.report({ since: r.since, until: r.until + 1 })); }
          if (req.method === 'POST' && p === '/config') return json(res, 200, { ok: true, cfg: zr.save(JSON.parse(await readBody(req, 32_768) || '{}')) });
          if (req.method === 'POST' && p === '/check') {
            const b = JSON.parse(await readBody(req, 4096) || '{}');
            return json(res, 200, await zr.checkSite(b.url, { tjsPath: ws.prefix + '/t.js', widgetZalo: cro.trackerConfig().wg?.zalo || '' }));
          }
          if (req.method === 'POST' && p === '/simulate') { const b = JSON.parse(await readBody(req, 32_768) || '{}'); return json(res, 200, zr.simulate(b.cfg || {}, b.n)); }
          return json(res, 404, { error: 'not found' });
        } catch (e) { return json(res, 400, { error: e.message }); }
      }
      // ----- 📐 Chỉ số Digital Marketing -----
      if (req.method === 'GET' && url.pathname === '/seo') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(pages.seo()); }
      if (req.method === 'GET' && url.pathname === '/protect') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(pages.protect()); }
      // 🛡 Bảo vệ nâng cao
      if (url.pathname.startsWith('/api/protect')) {
        const pr = ws.protect, p = url.pathname.slice('/api/protect'.length), q = url.searchParams;
        try {
          if (req.method === 'GET' && p === '') return json(res, 200, pr.status());
          if (req.method === 'POST' && p === '/settings') return json(res, 200, { ok: true, cfg: pr.save(JSON.parse(await readBody(req, 8192) || '{}')), status: pr.status() });
          if (req.method === 'POST' && p === '/preset') { const r = pr.applyPreset(JSON.parse(await readBody(req, 1024) || '{}').key); return json(res, 200, { ...r, status: pr.status() }); }
          if (req.method === 'GET' && p === '/scoring') return json(res, 200, { ...pr.scoring(), myIp: clientIp(req) });
          if (req.method === 'POST' && p === '/scoring') return json(res, 200, { ok: true, scoring: pr.saveScoring(JSON.parse(await readBody(req, 16_384) || '{}')), status: pr.status() });
          if (req.method === 'POST' && p === '/scoring/preview') return json(res, 200, pr.preview(JSON.parse(await readBody(req, 16_384) || '{}')));
          if (req.method === 'POST' && p === '/sync') { await pr.tick(); return json(res, 200, { ok: true, status: pr.status() }); }
          if (req.method === 'GET' && p === '/retract.csv') { res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="rut-chuyen-doi.csv"' }); return res.end(pr.retractCsv()); }
          if (req.method === 'POST' && p === '/retract-done') return json(res, 200, { ...pr.retractDone(), status: pr.status() });
          // F1.1 Tự loại trừ click ảo trên Meta / TikTok qua API
          if (p.startsWith('/social')) {
            const sx = ws.socialExclude, sp = p.slice('/social'.length);
            if (req.method === 'GET' && sp === '') return json(res, 200, sx.status());
            if (req.method === 'GET' && sp === '/options') return json(res, 200, await sx.options(q.get('p')));
            const b = req.method === 'POST' ? JSON.parse(await readBody(req, 4096) || '{}') : {};
            if (req.method === 'POST' && sp === '/create') { if (b.p !== 'meta') throw new Error('Chỉ tự tạo được đối tượng trên Meta'); pr.save({ meta: true }); return json(res, 200, { ok: true, social: await sx.createMeta(b.pixelId) }); }
            if (req.method === 'POST' && sp === '/save') {
              const one = sx.configure(b.p, b);
              if (one.on) pr.save({ [b.p]: true });           // bật luôn gửi sự kiện AgFraud vào Pixel
              const r = one.on ? (await sx.sync(b.p))[b.p] : null;
              return json(res, 200, { ok: true, sync: r, social: sx.status(), status: pr.status() });
            }
            if (req.method === 'POST' && sp === '/sync') return json(res, 200, { ok: true, sync: await sx.sync(b.p || undefined), social: sx.status() });
          }
          if (req.method === 'GET' && p === '/landing') return json(res, 200, { ...landingStats(db, Math.min(90, Math.max(1, Number(q.get('days')) || 7))),
            ...(() => {
              const template = trackingTemplate(publicBaseUrl(req), ws.prefix || '', ws.settings.get('trackHost') || ''), hs = finalUrlHosts(db);
              const landing = hs.length ? hs : [...allowedHosts(db, ws.settings)], foreign = foreignHosts(template, landing);
              return { template, trackHost: ws.settings.get('trackHost') || '', policyWarning: foreign.length ? policyError(foreign, template, landing) : '' };
            })(),
            hosts: [...allowedHosts(db, ws.settings)].slice(0, 50), clickHosts: ws.settings.get('clickHosts') || '' });
          if (req.method === 'POST' && p === '/landing') {
            const b = JSON.parse(await readBody(req, 4096) || '{}');
            const hs = String(b.clickHosts || '').split(/[\s,]+/).filter(Boolean).map((h) => h.toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, ''));
            const bad = hs.find((h) => !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(h)); if (bad) throw new Error(`Tên miền không hợp lệ: ${bad.slice(0, 60)}`);
            const patch = { clickHosts: hs.join(',') };
            if (b.trackHost !== undefined) {
              // Tên miền theo dõi: tên miền phụ của website khách, CNAME về máy chủ này (chính sách trình theo dõi lượt nhấp của Google)
              const th = String(b.trackHost || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/:].*$/, '');
              if (th && !validHost(th)) throw new Error(`Tên miền theo dõi không hợp lệ: ${th.slice(0, 60)}`);
              patch.trackHost = th;
            }
            ws.settings.set(patch); _resetHostCache(db);
            return json(res, 200, { ok: true });
          }
          // Tự gán mẫu theo dõi cấp tài khoản qua Google Ads API (chế độ Script: dán tay)
          if (p === '/landing/ads') {
            if (!enabled.ads) throw new Error('Cần kết nối Google Ads API để tự gán mẫu theo dõi — chế độ Script: chép mẫu và dán tay trong Google Ads');
            const trackHost = ws.settings.get('trackHost') || '';
            const ours = trackingTemplate(publicBaseUrl(req), ws.prefix || '', trackHost);
            const cur = await fetchTrackingTemplates();
            const overrides = [...cur.campaigns.map((x) => ({ level: 'Chiến dịch', name: x.name, template: x.template })), ...cur.adGroups.map((x) => ({ level: 'Nhóm quảng cáo', name: `${x.campaign} › ${x.name}`, template: x.template }))]
              .filter((x) => !isOurTemplate(x.template)).slice(0, 30);
            // Mẫu của Ads Guard đang chạy trên tên miền khác trang đích → Google đang / sẽ chặn quảng cáo: báo ngay, kèm nút gỡ
            const liveForeign = isOurTemplate(cur.account) ? foreignHosts(cur.account, finalUrlHosts(db)) : [];
            const state = { ours, current: cur.account, active: cur.account === ours, oursLive: isOurTemplate(cur.account), overrides, previous: ws.settings.get('_tplPrev') || '',
              policyWarning: liveForeign.length ? policyError(liveForeign, cur.account, finalUrlHosts(db)) : '' };
            if (req.method === 'GET') return json(res, 200, state);
            const b = JSON.parse(await readBody(req, 1024) || '{}');
            if (b.action === 'undo') {
              if (!isOurTemplate(cur.account)) throw new Error('Mẫu theo dõi hiện tại không phải của Ads Guard — không gỡ');
              const r = await setAccountTrackingTemplate(state.previous, cur.account);
              return json(res, 200, { ...r, ...state, current: state.previous, active: false });
            }
            const plan = templatePlan({ ours, current: cur.account, finalHosts: finalUrlHosts(db), hosts: allowedHosts(db, ws.settings), force: !!b.force });
            if (!plan.ok) return json(res, plan.conflict ? 409 : 400, { error: plan.error, ...state, conflict: !!plan.conflict });
            if (plan.unchanged) return json(res, 200, { ok: true, message: 'Mẫu theo dõi đã đúng từ trước', ...state });
            // Tên miền theo dõi riêng: kiểm tra DNS + https đã trỏ đúng về máy chủ này chưa — sai thì mọi click quảng cáo báo lỗi
            if (trackHost) {
              const probe = `https://${trackHost}${ws.prefix || ''}/r`;
              let okProbe = false;
              try { const r = await fetch(probe, { redirect: 'manual', signal: AbortSignal.timeout(8000) }); okProbe = r.status === 400 && /u=\{lpurl\}/.test(await r.text()); } catch { okProbe = false; }
              if (!okProbe) return json(res, 400, { error: `Chưa mở được ${probe} — trỏ CNAME ${trackHost} về máy chủ Ads Guard và cấp chứng chỉ https cho tên miền này rồi thử lại`, ...state });
            }
            const r = await setAccountTrackingTemplate(plan.set, plan.previous);
            if (plan.previous && !isOurTemplate(plan.previous)) ws.settings.set({ _tplPrev: plan.previous }); // giữ để gỡ lại
            return json(res, 200, { ...r, ...state, current: plan.set, active: true });
          }
          if (req.method === 'GET' && p === '/accuracy') return json(res, 200, pr.accuracy(Math.min(180, Math.max(7, Number(q.get('days')) || 30))));
          if (req.method === 'GET' && p === '/learn') return json(res, 200, fraudLearn(db, Number(config.fraudThreshold) || 60, { days: Math.min(180, Math.max(30, Number(q.get('days')) || 90)) }));
          // F1.3 Xem lại phiên đáng ngờ: dòng thời gian 1 lượt click, các lượt click của 1 IP, bản chữ cho hồ sơ hoàn tiền
          if (req.method === 'GET' && p === '/session') { const t = makeTrail(db).timeline(q.get('id')); return t ? json(res, 200, t) : json(res, 404, { error: 'Không tìm thấy phiên (có thể đã quá hạn lưu trữ)' }); }
          if (req.method === 'GET' && p === '/session.txt') { const t = makeTrail(db).text(q.get('id')); if (!t) return json(res, 404, { error: 'Không tìm thấy phiên' }); res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }); return res.end(t); }
          if (req.method === 'GET' && p === '/ip-sessions') return json(res, 200, { ip: String(q.get('ip') || ''), sessions: makeTrail(db).ofIp(q.get('ip'), Number(q.get('limit')) || 30) });
          // Danh sách toàn bộ IP truy cập: lọc / sắp xếp / tải CSV / chặn 1 IP
          if (req.method === 'GET' && (p === '/ips' || p === '/ips.csv')) {
            let adv = null; try { adv = JSON.parse(q.get('adv') || 'null'); } catch { adv = null; }
            // Khoảng thời gian kiểu Google Ads (?from=&to=), tối đa 366 ngày; link cũ ?days=N vẫn chạy
            const range = q.get('from') ? rangeFromQuery(q, { def: 7, maxDays: 366 }) : null;
            const o = { range, adv, days: q.get('days'), q: q.get('q') || '', filter: q.get('filter') || 'all', sort: q.get('sort') || 'last', dir: q.get('dir') || '', threshold: config.fraudThreshold,
              limit: p === '/ips.csv' ? 5000 : q.get('limit'), offset: p === '/ips.csv' ? 0 : q.get('offset') };
            const d = ipList(db, { ...o, geo: ipGeo, expiry: (() => { try { const c = pr.cfg(); return { days: c.expiryDays || 0, sharedDays: c.sharedExpiryDays || 0 }; } catch { return null; } })() });
            // Vai trò không được xem khách (Chỉ xem, Chủ tịch…) → che tên / SĐT khách tiềm năng gắn với IP
            if (p === '/ips') return cvJson(req, res, 200, d);
            res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="ip-truy-cap-${d.from && d.to ? d.from + "_" + d.to : d.days + "-ngay"}.csv"` });
            return res.end(ipListCsv(req.user && !can(req.user, 'leads.view') ? maskPii(d) : d)), true;
          }
          if (req.method === 'GET' && p === '/ip-detail') return cvJson(req, res, 200, await ipDetail(db, String(q.get('ip') || '').slice(0, 45), { range: q.get('from') ? rangeFromQuery(q, { def: 30, maxDays: 366 }) : null, days: q.get('days'), geo: ipGeo, threshold: config.fraudThreshold }));
          // Dịch vụ tra IP (ipapi.is): key dùng chung cả agency — chỉ Chủ agency / Quản lý đổi được
          if (p === '/ipgeo') {
            if (req.method === 'GET') return json(res, 200, ipGeo.status());
            if (!['owner', 'superadmin', 'manager'].includes(req.user?.role) && req.user) return json(res, 403, { error: 'Chỉ Chủ agency hoặc Quản lý đổi được key tra IP' });
            const b = JSON.parse(await readBody(req, 1024) || '{}');
            const st = ipGeo.saveKey(b.key);
            if (st.configured) { const n = await ipGeo.lookup(['8.8.8.8']); if (!n && ipGeo.status().error) return json(res, 400, { error: `Key chưa dùng được: ${ipGeo.status().error}` }); }
            return json(res, 200, { ok: true, ...ipGeo.status(), message: st.configured ? 'Đã lưu key — vị trí / nhà mạng sẽ hiện dần khi mở danh sách IP' : 'Đã xoá key' });
          }
          if (req.method === 'POST' && p === '/ips/block') {
            const b = JSON.parse(await readBody(req, 512) || '{}'), ip = String(b.ip || '').trim();
            if (!/^[0-9a-f:.]+$/i.test(ip) || ip.length > 45) return json(res, 400, { error: 'IP không hợp lệ' });
            const r0 = ipList(db, { days: 90, q: ip, threshold: config.fraudThreshold }).rows.find((x) => x.ip === ip);
            const why = JSON.stringify([`Chặn tay từ Danh sách IP${r0 ? ` (${r0.adClicks} click quảng cáo, ${r0.suspect} lượt nghi ảo, điểm cao nhất ${r0.maxScore})` : ''}`]);
            db.prepare(`INSERT OR IGNORE INTO ip_flags (ip, score, reasons, ad_clicks, sessions, first_seen, last_seen, status, kind) VALUES (?,?,?,?,?,?,?,'pending','ip')`)
              .run(ip, r0?.maxScore || 0, why, r0?.adClicks || 0, r0?.visits || 0, r0?.firstAt || Date.now(), r0?.lastAt || Date.now());
            const r = await ws.actions.decideFlag(ip, 'approve', req.user?.name || req.user?.username || '');
            return json(res, r.ok ? 200 : 400, r.ok ? { ok: true, message: r.message || `Đã chặn ${ip}` } : { error: r.message || 'Chưa chặn được' });
          }
          // F1.4 Nhóm nghi cùng một người (cùng thiết bị / cookie qua nhiều IP, nhiều ngày)
          if (req.method === 'GET' && p === '/groups') return json(res, 200, suspectGroups(db, { days: Math.min(90, Math.max(7, Number(q.get('days')) || 30)) }));
          if (req.method === 'POST' && p === '/groups/block') {
            const b = JSON.parse(await readBody(req, 1024) || '{}');
            const g = suspectGroups(db, { days: Math.min(90, Math.max(7, Number(b.days) || 30)) }).groups.find((x) => x.key === String(b.key || ''));
            if (!g) return json(res, 404, { error: 'Không còn thấy nhóm này (dữ liệu vừa thay đổi) — tải lại trang' });
            const why = JSON.stringify([`Nhóm nghi cùng một người (${g.score} điểm): ${g.signs.filter((x) => x.pts > 0).map((x) => x.why).join('; ')}`]);
            const ins = db.prepare(`INSERT OR IGNORE INTO ip_flags (ip, score, reasons, ad_clicks, sessions, first_seen, last_seen, status, kind) VALUES (?,?,?,?,?,?,?,'pending','ip')`);
            let ok = 0; const errs = [];
            for (const ip of g.left) {
              ins.run(ip, g.score, why, 0, 0, g.firstAt, g.lastAt);
              const r = await ws.actions.decideFlag(ip, 'approve', `${req.user?.name || req.user?.username || ''} (chặn cả nhóm)`.trim());
              if (r.ok) ok++; else errs.push(`${ip}: ${r.message}`);
            }
            return json(res, 200, { ok: !errs.length, blocked: ok, message: `Đã chặn ${ok}/${g.left.length} IP của nhóm${errs.length ? `. Lỗi: ${errs.slice(0, 3).join('; ')}` : ''}`, errors: errs });
          }
          // F1.5 Tiền Google đã hoàn lại (đọc từ hoá đơn hoặc nhập tay) so với click ảo Ads Guard phát hiện
          if (req.method === 'GET' && p === '/refunds') return json(res, 200, makeRefunds(db).summary({ months: Math.min(24, Math.max(3, Number(q.get('months')) || 12)), threshold: Number(config.fraudThreshold) || 60 }));
          if (req.method === 'POST' && p === '/refunds') { const id = makeRefunds(db).add(JSON.parse(await readBody(req, 2048) || '{}'), req.user?.name || ''); return json(res, 200, { ok: true, id }); }
          if (req.method === 'POST' && p === '/refunds/delete') { makeRefunds(db).remove(JSON.parse(await readBody(req, 256) || '{}').id); return json(res, 200, { ok: true }); }
          if (req.method === 'GET' && p === '/refund') return json(res, 200, pr.refund(rangeFromQuery(q, { def: 30 })));
          if (req.method === 'GET' && p === '/channels') return json(res, 200, pr.channels(rangeFromQuery(q, { def: 30 })));
          if (req.method === 'GET' && p === '/channel-ips.csv') { res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="ip-click-ao-${String(q.get('ch') || '').replace(/[^a-z_]/g, '')}.csv"` }); return res.end(pr.channelIpsCsv(String(q.get('ch') || ''), rangeFromQuery(q, { def: 30 }))); }
          if (req.method === 'GET' && p === '/refund.csv') { res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="click-ao-de-nghi-hoan-tien.csv"' }); return res.end(pr.refundCsv(rangeFromQuery(q, { def: 30 }))); }
        } catch (e) { return json(res, 400, { error: e.message }); }
        return json(res, 404, { error: 'Không có' });
      }
      // 🧭 Trợ lý dựng chiến dịch cho người mới
      if (req.method === 'GET' && url.pathname === '/coach') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(pages.coach()); }
      if (url.pathname === '/api/coach' || url.pathname.startsWith('/api/coach/')) {
        const co = ws.coach, p = url.pathname.slice('/api/coach'.length);
        try {
          if (req.method === 'GET' && p === '') {
            // "Xử lý việc gấp" trong kiểm tra định kỳ đếm đúng như danh sách Việc cần làm (đã lọc quyền, bỏ việc trùng, việc đang ẩn)
            const v = co.view(), td = ws._todo || (ws._todo = makeTodo({ ws, tasks, can }));
            const d = (() => { try { return td.list(req.user, { full: false }); } catch { return null; } })();
            const ci = d && v.routine?.items?.find((x) => x.key === 'critical');
            if (ci) {
              const crit = d.items.filter((x) => x.level === 'critical');
              Object.assign(ci, { n: crit.length, auto: crit.length === 0, detail: crit.length ? crit.map((x) => x.title).slice(0, 3).join(' · ') : 'Không có việc gấp', hiddenCritical: d.counts.hiddenCritical || 0 });
              const need = v.routine.items.filter((x) => !x.auto); v.routine.total = need.length; v.routine.doneCount = need.filter((x) => x.done).length;
            }
            return json(res, 200, v);
          }
          if (req.method === 'GET' && p === '/health') return json(res, 200, co.health());
          const b = JSON.parse(await readBody(req, 8192) || '{}');
          if (req.method === 'POST' && p === '/done') return json(res, 200, co.setDone(String(b.key || ''), !!b.done));
          if (req.method === 'POST' && p === '/remind') return json(res, 200, b.test ? await co.remind({ force: true }) : co.setRemind(!!b.on));
          if (req.method === 'POST' && p === '/leads') return json(res, 200, co.setUseLeads(!!b.on));
        } catch (e) { return json(res, 400, { error: e.message }); }
        return json(res, 404, { error: 'Không có' });
      }
      if (req.method === 'GET' && url.pathname === '/campaigns') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(pages.campaigns()); }
      if (url.pathname === '/api/campaigns' || url.pathname.startsWith('/api/campaigns/')) {
        const cm = ws.campaigns, p = url.pathname.slice('/api/campaigns'.length), q = url.searchParams;
        const b = async () => JSON.parse(await readBody(req, 65_536) || '{}');
        try {
          let m;
          if (req.method === 'GET' && p === '') return json(res, 200, cm.list({ days: q.get('days') }));
          // F3.2 Soi Performance Max & AI Max
          if (req.method === 'GET' && p === '/pmax') return json(res, 200, { ...ws.pmax.report(), todo: ws.pmax.todo().map((x) => ws.fixes.decorate(x)), on: !!enabled.ads, canEdit: !req.user || can(req.user, 'ads.edit') });
          if (req.method === 'POST' && p === '/pmax/refresh') {
            if (!enabled.ads) throw new Error('Cần kết nối Google Ads API (Kết nối → Google Ads) để lấy số liệu Performance Max / AI Max');
            return json(res, 200, { message: await ws.pmax.sync(Date.now(), { force: true }) });
          }
          // RMF R.130 Báo cáo chiến lược giá thầu (đọc Google Ads, nhớ 15 phút / dự án)
          if (req.method === 'GET' && p === '/bidding') {
            if (!enabled.ads) return json(res, 200, { on: false, campaigns: [], portfolios: [] });
            let c = null; try { c = JSON.parse(ws.settings.get('_bidReport') || 'null'); } catch { c = null; }
            if (!c || q.get('refresh') === '1' || Date.now() - c.at > 15 * 60_000) { c = await ws.run(() => fetchBiddingReport()); ws.settings.set({ _bidReport: JSON.stringify(c) }); }
            return json(res, 200, { on: true, ...c, canEdit: !req.user || can(req.user, 'ads.edit') });
          }
          // RMF bổ sung: R.40 mẫu quảng cáo · M.10 sửa tên / ngày · M.110 xoá · M.140 từ khoá · C.190 thêm nhóm · C.75 chú thích tài khoản · C.65 chuyển đổi trang web
          const needAds = () => { if (!enabled.ads) throw new Error('Cần kết nối Google Ads API (Kết nối → Google Ads)'); };
          const done = (r) => { ws.settings.set({ _bidReport: '' }); return r; };
          if (req.method === 'GET' && (m = /^\/(\d+)\/manage$/.exec(p))) { needAds(); return json(res, 200, { ...(await ws.run(() => fetchCampaignManage(m[1]))), canEdit: !req.user || can(req.user, 'ads.edit') }); }
          if (req.method === 'POST' && (m = /^\/(\d+)\/settings$/.exec(p))) { needAds(); const x = await b(); return json(res, 200, done(await ws.run(() => updateCampaignSettings(m[1], { name: x.name, start: x.start, end: x.end })))); }
          if (req.method === 'POST' && (m = /^\/(\d+)\/remove$/.exec(p))) { needAds(); const x = await b(); return json(res, 200, done(await ws.run(() => removeCampaign(m[1], x.confirm)))); }
          if (req.method === 'POST' && (m = /^\/(\d+)\/adgroups$/.exec(p))) { needAds(); const x = await b(); return json(res, 200, await ws.run(() => addAdGroupToCampaign(m[1], x))); }
          if (req.method === 'POST' && (m = /^\/(\d+)\/bidding$/.exec(p))) { needAds(); const x = await b(); return json(res, 200, done(await ws.run(() => setCampaignBidding(m[1], { strategy: x.strategy, target: x.strategy === 'troas' ? Number(x.target) / 100 : x.target })))); }
          if (req.method === 'POST' && p === '/ads/edit') { needAds(); const x = await b(); return json(res, 200, await ws.run(() => updateResponsiveSearchAd(x.ad_group_id, x.ad_id, x))); }
          if (req.method === 'POST' && p === '/keywords/bid') { needAds(); const x = await b(); return json(res, 200, await ws.run(() => setKeywordBid(x.ad_group_id, x.criterion_id, x.bid))); }
          if (req.method === 'POST' && p === '/keywords/remove') { needAds(); const x = await b(); return json(res, 200, await ws.run(() => removeKeyword(x.ad_group_id, x.criterion_id))); }
          if (req.method === 'GET' && p === '/account') {
            if (!enabled.ads) return json(res, 200, { on: false, callouts: [], conversions: [], categories: CONV_CATEGORIES });
            const warn = [], opt = async (f) => { try { return await ws.run(f); } catch (e) { warn.push(e.message); return []; } };
            return json(res, 200, { on: true, callouts: await opt(() => listAccountCallouts()), conversions: await opt(() => listWebConversions()), categories: CONV_CATEGORIES, warnings: warn, canEdit: !req.user || can(req.user, 'ads.edit') });
          }
          if (req.method === 'POST' && p === '/account/callouts') { needAds(); const x = await b(); return json(res, 200, await ws.run(() => addAccountCallouts(Array.isArray(x.texts) ? x.texts : String(x.texts || '').split('\n')))); }
          if (req.method === 'POST' && p === '/account/callouts/remove') { needAds(); const x = await b(); return json(res, 200, await ws.run(() => removeAccountCallout(x.id))); }
          if (req.method === 'POST' && p === '/account/conversions') { needAds(); const x = await b(); return json(res, 200, await ws.run(() => createWebConversion({ name: x.name, category: x.category, value: x.value }))); }
          if (req.method === 'GET' && (m = /^\/(\d+)$/.exec(p))) return json(res, 200, { ...cm.detail(m[1], { days: q.get('days') }), canEdit: !req.user || can(req.user, 'ads.edit') });
          if (req.method === 'POST' && (m = /^\/(\d+)\/act$/.exec(p))) return json(res, 200, await cm.act(m[1], await b(), req.user?.role || 'owner'));
          if (req.method === 'POST' && (m = /^\/(\d+)\/ai$/.exec(p))) return json(res, 200, await cm.optimize(m[1], await b()));
          if (req.method === 'POST' && (m = /^\/ai\/(\d+)\/apply$/.exec(p))) { const x = await b(); return json(res, 200, await cm.apply(m[1], Number(x.index), req.user?.role || 'owner')); }
        } catch (e) { return json(res, 400, { error: e.message }); }
        return json(res, 404, { error: 'Không có' });
      }
      // Audit Website: 1 điểm sức khỏe gộp Đo lường, Tốc độ, Trang đích, SEO kỹ thuật, Tin cậy & pháp lý (src/siteaudit.js)
      if (req.method === 'GET' && url.pathname === '/web-audit') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(pages.webaudit()); }
      // Báo cáo audit tổng thể in / lưu PDF, thương hiệu agency (src/auditpdf.js) — chỉ đọc số đã lưu
      if (req.method === 'GET' && url.pathname === '/web-audit/report') {
        // Trang có số liệu vẽ sẵn ở máy chủ (không qua /api) → tự bắt đăng nhập; quyền vai trò đã kiểm ở team.gateWs
        if (!req.user) { res.writeHead(302, { location: '/login?next=' + encodeURIComponent(ws.prefix + url.pathname) }); return res.end(); }
        const ab = agency.brand(), name = ws.id ? ws.name : (ab.name || 'Website chính');
        const html = renderAuditReport(collectAudit({ db, siteAudit: ws.siteAudit }), { name, brand: { ...ab, name: ab.name || ab.appName || 'Ads Guard' }, autoPrint: url.searchParams.get('print') === '1' });
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); return res.end(html);
      }
      if (url.pathname === '/api/web-audit') {
        try {
          if (req.method === 'GET') return json(res, 200, ws.siteAudit.read());
          if (req.method === 'POST') { const b = JSON.parse(await readBody(req, 4096) || '{}'); return json(res, 200, await ws.siteAudit.run({ url: b.url ? String(b.url).slice(0, 500) : null })); }
        } catch (e) { return json(res, 400, { error: e.message }); }
      }
      if (req.method === 'GET' && url.pathname === '/measure') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(pages.measure()); }
      if (req.method === 'GET' && url.pathname === '/setup') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(pages.setup()); }
      if (url.pathname.startsWith('/api/setup')) {
        const su = ws.setup, p = url.pathname.slice('/api/setup'.length);
        const b = async () => JSON.parse(await readBody(req, 262_144) || '{}');
        // 📝 Bản nháp chiến dịch Search: nháp → gửi duyệt → duyệt → kiểm tra với Google → tạo TẠM DỪNG (quyền kiểm cả ở route lẫn trong module)
        const dm = /^\/drafts(?:\/(\d+))?(?:\/(submit|approve|reject|validate|create|reconcile|review|delete))?$/.exec(p);
        if (dm) {
          const sd = ws.searchDrafts, actor = { name: req.user?.name || req.user?.username || '', can: req.user ? (perm) => can(req.user, perm) : () => true };
          try {
            const id = dm[1] ? Number(dm[1]) : null, act = dm[2] || '';
            if (req.method === 'GET') {
              if (!id) return json(res, 200, sd.list(actor, { all: url.searchParams.get('all') === '1' }));
              if (act === 'review') return json(res, 200, sd.review(id, actor));
              if (!act) return json(res, 200, sd.get(id, actor));
            } else if (req.method === 'POST') {
              const x = await b();
              if (!act) return json(res, 200, sd.save({ ...x, id: id || x.id || null }, actor));
              if (act === 'submit') return json(res, 200, sd.submit(id, actor));
              if (act === 'approve') return json(res, 200, sd.approve(id, actor, { note: x.note || '' }));
              if (act === 'reject') return json(res, 200, sd.reject(id, actor, { note: x.note || '' }));
              if (act === 'validate') return json(res, 200, await sd.validate(id, actor));
              if (act === 'create') return json(res, 200, await sd.create(id, actor));
              if (act === 'reconcile') return json(res, 200, await sd.reconcile(id, actor));
              if (act === 'delete') return json(res, 200, sd.remove(id, actor));
            }
          } catch (e) { return json(res, [403, 404, 409, 202, 503].includes(e.status) ? e.status : 400, { error: e.message, ...(e.fields ? { fields: e.fields } : {}), ...(e.code ? { code: e.code } : {}) }); }
          return json(res, 404, { error: 'Không có' });
        }
        try {
          if (req.method === 'GET') {
            if (p === '') return json(res, 200, su.overview());
            if (p === '/tracking') return json(res, 200, su.tracking());
            if (p === '/internal') {
              const from = new Date(Date.now() + 7 * 3600_000 - 6 * 86400_000).toISOString().slice(0, 10);
              const dropped = db.prepare("SELECT COALESCE(SUM(n),0) n FROM ingest_stats WHERE kind = 'reject' AND key = 'internal' AND date >= ?").get(from)?.n || 0;
              const myIp = clientIp(req);
              return json(res, 200, { ...ws.internal.get(), myIp, myIpInternal: ws.internal.isInternalIp(myIp), dropped7d: dropped, website: su.profile().website || '' });
            }
            if (p === '/check') return json(res, 200, ws.measureCheck.read() || { at: null, issues: [], site: null, google: null });
            if (p === '/quality') return json(res, 200, dataQuality(db, { days: Math.min(90, Math.max(7, Number(url.searchParams.get('days')) || 30)), uploadOn: su.uploadOn() }));
            if (p === '/types') return json(res, 200, makeCampaignTypes(db, ws.settings).report(Math.min(90, Math.max(7, Number(url.searchParams.get('days')) || 30))));
            if (p === '/audit') return json(res, 200, su.audit());
            if (p === '/assets') return json(res, 200, { draft: su.assetDraft(), audit: su.audit() });
            if (p === '/learning') return json(res, 200, su.learning());
            if (p === '/bidding') return json(res, 200, su.bidding());
            if (p === '/plan') return json(res, 200, su.plan());
            if (p === '/landing') return json(res, 200, su.lastLanding() || { pages: [] });
            if (p === '/launch') return json(res, 200, await su.launchList());
            if (p === '/launch/check') return json(res, 200, await su.launchCheck(url.searchParams.get('campaign') || ''));
          } else if (req.method === 'POST') {
            if (p === '/profile') { su.saveProfile(await b()); return json(res, 200, su.overview()); }
            if (p === '/test') return json(res, 200, su.startTest());
            if (p === '/test/clean') return json(res, 200, su.cleanTest());
            if (p === '/check') return json(res, 200, await ws.measureCheck.run({ force: true })); // F2.3 Kiểm tra đo lường ngay
            if (p === '/enable') return json(res, 200, await su.enable(await b()));
            if (p === '/audit/refresh') return json(res, 200, await su.refreshAudit());
            if (p === '/audit/tick') { const x = await b(); return json(res, 200, su.tick(String(x.key || ''), !!x.done)); }
            if (p === '/audit/fix') { const x = await b(); return json(res, 200, await su.fix(String(x.campaign || ''), String(x.kind || ''))); }
            if (p === '/assets') return json(res, 200, await su.pushAssets(await b()));
            if (p === '/structure') return json(res, 200, await su.structure(await b()));
            // Tạo thẳng không qua duyệt đã bỏ: tài khoản API phải đi luồng bản nháp (lưu nháp → gửi duyệt → duyệt → kiểm tra với Google → tạo)
            if (p === '/create') { throw new Error(ws.searchDrafts && enabled.ads ? 'Tạo chiến dịch cần qua luồng duyệt: Lưu bản nháp → Gửi duyệt → Duyệt → Kiểm tra với Google → Tạo (TẠM DỪNG).' : 'Cần Google Ads API để tạo chiến dịch. Tài khoản chạy Script: bấm "Tải file Google Ads Editor".'); }
            if (p === '/editor.csv') { const csv = su.csv(await b()); res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="chien-dich-google-ads-editor.csv"' }); return res.end(csv); }
            if (p === '/policy') return json(res, 200, { issues: su.policyCheck((await b()).texts || []) });
            if (p === '/strength') return json(res, 200, su.strength(await b()));
            if (p === '/ai-ad') return json(res, 200, await su.aiAd(await b()));
            if (p === '/internal') return json(res, 200, ws.internal.save(await b()));
            if (p === '/landing') return json(res, 200, await su.landing(await b()));
            if (p === '/launch') { const x = await b(); return json(res, 200, await su.launch(String(x.campaign || ''), { force: !!x.force, by: req.user?.name || req.user?.username || '' })); }
            if (p === '/plan/done') { const x = await b(); return json(res, 200, su.setDone(String(x.key || ''), !!x.done)); }
            if (p === '/plan/restart') return json(res, 200, su.restart());
            if (p === '/plan/remind') { const x = await b(); return json(res, 200, x.test ? await su.remind({ force: true }) : su.setRemind(!!x.on)); }
          }
        } catch (e) { return json(res, 400, { error: e.message, ...(e.fields ? { fields: e.fields } : {}) }); }
        return json(res, 404, { error: 'Không có' });
      }
      // 🚀 Google Ads nâng cao (Điểm chất lượng, tiêu đề yếu, phủ định chung, Keyword Planner, chẩn đoán chuyển đổi, EC for Leads, Customer Match)
      if (req.method === 'GET' && url.pathname === '/adsplus') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(pages.adsplus()); }
      if (url.pathname === '/api/adsplus' || url.pathname.startsWith('/api/adsplus/')) {
        const ap = ws.adsplus, p = url.pathname.slice('/api/adsplus'.length), q = url.searchParams;
        const b = async () => JSON.parse(await readBody(req, 65_536) || '{}');
        try {
          if (req.method === 'GET') {
            if (p === '') return json(res, 200, ap.status());
            if (p === '/qs') return json(res, 200, ap.qsView());
            if (p === '/qs/history') return json(res, 200, ap.qsHistory(q.get('ag') || '', q.get('k') || ''));
            if (p === '/assets') return json(res, 200, ap.assetsView());
            if (p === '/negatives') return json(res, 200, await ap.negatives());
            if (p === '/adgroups') return json(res, 200, ap.adGroups());
            if (p === '/diagnostics') return json(res, 200, await ap.diagnostics({ refresh: q.get('refresh') === '1' }));
            if (p === '/recs') return json(res, 200, await ap.recommendations({ refresh: q.get('refresh') === '1' }));
            if (p === '/experiments') return json(res, 200, ap.experiments());
            if (p === '/kw-tracking') return json(res, 200, { ...(await ap.kwTracking()), backfill: clickDaysStatus(ws.db) });
          } else if (req.method === 'POST') {
            if (p === '/settings') return json(res, 200, { ok: true, cfg: ap.save(await b()), status: ap.status() });
            if (p === '/sync') { const r = await ap.tick({ force: true }); return json(res, 200, { ok: true, result: r, status: ap.status() }); }
            if (p === '/conv-fix') return json(res, 200, await ap.fixConversion(await b()));
            if (p === '/negatives/add') return json(res, 200, await ap.addNegatives(await b()));
            if (p === '/negatives/remove') return json(res, 200, await ap.removeNegatives((await b()).ids || []));
            if (p === '/negatives/attach') return json(res, 200, await ap.attachNegatives());
            if (p === '/ideas') return json(res, 200, await ap.ideas(await b()));
            if (p === '/ideas/add') return json(res, 200, await ap.addIdeas(await b()));
            if (p === '/cm') return json(res, 200, await ap.customerMatch({ force: true }));
            if (p === '/kw-tracking') { const r = await ap.setKwTracking(!!(await b()).enable); return json(res, 200, { ...r, backfill: clickDaysStatus(ws.db) }); }
            if (p === '/recs/apply' || p === '/recs/dismiss') return json(res, 200, await ap.recAction(String((await b()).rn || ''), p.endsWith('apply') ? 'apply' : 'dismiss'));
            if (p === '/experiments') return json(res, 200, await ap.createExperiment(await b()));
            const em = /^\/experiments\/(\d+)\/(promote|end|refresh)$/.exec(p);
            if (em) return json(res, 200, await ap.expAction(em[1], em[2]));
            const rw = /^\/assets\/(\d+)\/rewrite$/.exec(p);
            if (rw) return json(res, 200, { ok: true, draft: await ap.aiRewrite(rw[1]), message: 'AI đã viết bộ mới — xem và đẩy lên ở Tối ưu → Mẫu quảng cáo AI (tạo ở trạng thái TẠM DỪNG).' });
          }
        } catch (e) { return json(res, 400, { error: e.message }); }
        return json(res, 404, { error: 'Không có' });
      }
      // ----- Tách dự án theo chiến dịch (1 tài khoản Google Ads chạy nhiều website) -----
      if (url.pathname === '/api/settings/campaigns') {
        const view = () => {
          const entries = clients.all(), me = entries.find((e) => (e.ws || null) === ws);
          const cid = config.ads.customerId, others = [];
          for (const e of entries) {
            if (!e.ws || e.ws === ws || !cid) continue;
            if (String(e.ws.settings.get('ads.customerId') || '').replace(/-/g, '') !== cid) continue;
            others.push({ name: e.row.name, ids: String(e.ws.settings.get('ads.campaigns') || '').split(',').filter(Boolean) });
          }
          return { ...catalogView(db, { origins: [...(config.allowedOrigins || []), me?.row.website || ''], others }), customerId: cid, sharedWith: others.map((o) => o.name) };
        };
        try {
          if (req.method === 'GET') return json(res, 200, view());
          if (req.method === 'POST') {
            const b = JSON.parse(await readBody(req, 65_536) || '{}');
            const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(String).filter((x) => /^\d{1,20}$/.test(x)))].slice(0, 500);
            ws.settings.set({ 'ads.campaigns': ids.join(','), 'ads.ipScope': b.ipScope === 'account' ? 'account' : 'own' });
            const removed = applyScope(db);
            return json(res, 200, { ...view(), removed });
          }
        } catch (e) { return json(res, 400, { error: e.message }); }
        return json(res, 405, {});
      }
      // ----- 🔌 Kết nối: MCP, Google Sheets / Looker Studio, plugin WordPress, mẫu thẻ GTM -----
      if (req.method === 'GET' && url.pathname === '/connect') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(pages.connect()); }
      if (url.pathname === '/api/open' || url.pathname.startsWith('/api/open/')) {
        const p = url.pathname.slice(9), base = publicBaseUrl(req) + ws.prefix, op = ws.open;
        // Dự án gốc: khoá MCP có thêm group_overview / group_approvals / group_assets (số liệu MỌI khách hàng, không lọc theo người xem)
        // → chỉ chủ tài khoản / người có quyền Phòng điều hành tập đoàn với mọi khách được xem / quản lý khoá này
        if (!ws.id && req.user && !(req.user.role === 'owner' || (can(req.user, 'group.view') && (ROLES[req.user.role]?.allClients || req.user.clients === 'all'))))
          return json(res, 403, { error: 'Khoá dữ liệu của dự án gốc có số liệu cả tập đoàn — cần quyền Phòng điều hành tập đoàn' });
        try {
          if (req.method === 'GET' && !p) return json(res, 200, op.status(base));
          if (req.method === 'GET' && p === '/wp-plugin.zip') { res.writeHead(200, { 'content-type': 'application/zip', 'content-disposition': 'attachment; filename="mms-ads-guard.zip"' }); return res.end(wpPlugin(base + '/t.js')); }
          if (req.method === 'GET' && p === '/claude-skill.zip') { res.writeHead(200, { 'content-type': 'application/zip', 'content-disposition': 'attachment; filename="mms-ads-guard-skill.zip"' }); return res.end(claudeSkillZip()); }
          if (req.method === 'GET' && p === '/gtm-template.tpl') { res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'content-disposition': 'attachment; filename="mms-ads-guard.tpl"' }); return res.end(gtmTemplate(base + '/t.js')); }
          if (req.method === 'POST' && p === '/enable') { op.ensureKey(); return json(res, 200, op.status(base)); }
          if (req.method === 'POST' && p === '/rotate') { op.rotateKey(); return json(res, 200, op.status(base)); }
          if (req.method === 'POST' && p === '/disable') { op.disable(); return json(res, 200, op.status(base)); }
          // Khoá sửa cho trợ lý AI: bật / đổi = tạo khoá mới (đường dẫn cũ hết hiệu lực), tắt = AI chỉ còn xem
          if (req.method === 'POST' && (p === '/write/enable' || p === '/write/rotate')) { op.enableWrite(); return json(res, 200, op.status(base)); }
          if (req.method === 'POST' && p === '/write/disable') { op.disableWrite(); return json(res, 200, op.status(base)); }
          // Chế độ tuân thủ Google Ads API: yêu cầu của trợ lý AI chờ người thật duyệt (mặc định) / AI sửa trực tiếp (bản tự cài)
          if (req.method === 'POST' && p === '/write/mode') { const b = JSON.parse(await readBody(req) || '{}'); op.setDirect(b.direct === true); return json(res, 200, op.status(base)); }
          if (req.method === 'GET' && p === '/requests') return json(res, 200, { items: op.requests({ all: url.searchParams.get('all') === '1' }), direct: op.direct() });
          const rq = /^\/requests\/(\d+)$/.exec(p);
          if (req.method === 'POST' && rq) {
            if (req.user && !can(req.user, 'ads.edit')) return json(res, 403, { error: 'Cần quyền Thao tác Google Ads' });
            const b = JSON.parse(await readBody(req) || '{}');
            return json(res, 200, await op.decideRequest(Number(rq[1]), b.action === 'approve' ? 'approve' : 'reject', req.user?.name || req.user?.username || 'Quản trị'));
          }
          return json(res, 404, { error: 'not found' });
        } catch (e) { return json(res, 400, { error: e.message }); }
      }
      if (req.method === 'GET' && url.pathname === '/analytics') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(pages.analytics()); }
      // Search Console & GA4 chi tiết + kiểm tra index (webdeep.js)
      if (req.method === 'GET' && url.pathname === '/api/web/deep') return json(res, 200, { deep: makeWebDeep(db).report() });
      // GA4 thời gian thực — gọi Google trực tiếp, nhớ 60 giây / website
      if (req.method === 'GET' && url.pathname === '/api/web/realtime') {
        if (!enabled.ga4) return json(res, 200, { realtime: null });
        const c = RT_CACHE.get(db);
        if (c && Date.now() - c.at < 60_000) return json(res, 200, { realtime: c });
        try { const r = await fetchGa4Realtime(); RT_CACHE.set(db, r); return json(res, 200, { realtime: r }); } catch (e) { return json(res, 400, { error: e.message }); }
      }
      if (req.method === 'POST' && url.pathname === '/api/web/inspect') {
        try {
          const b = JSON.parse(await readBody(req, 4096) || '{}'), u = String(b.url || '').trim();
          if (!/^https?:\/\/[^/]+\.[^/]+/i.test(u)) throw new Error('Nhập địa chỉ trang đầy đủ, bắt đầu bằng https://');
          await inspectBatch(db, { inspectUrl }, { urls: [u] });
          return json(res, 200, { index: makeWebDeep(db).index() });
        } catch (e) { return json(res, 400, { error: e.message }); }
      }
      // Dữ liệu sâu Google Ads (deepads.js): mục tiêu chuyển đổi đặt giá thầu, giả lập ngân sách / CPA
      if (req.method === 'GET' && url.pathname === '/api/ads/deep/goals') return json(res, 200, { goals: makeDeepAds(db).goals() });
      if (req.method === 'GET' && url.pathname === '/api/ads/more') { const M = makeAdsMore(db); return json(res, 200, { at: M.at(), audiences: M.audiences(), landing: M.landing(), paidOrganic: M.paidOrganic(), display: M.display(), leadForms: M.leadForms() }); }
      if (req.method === 'GET' && url.pathname === '/api/ads/deep/sims') return json(res, 200, { sims: makeDeepAds(db).simulations() });
      if (req.method === 'GET' && (url.pathname === '/api/analytics' || url.pathname === '/api/analytics.csv')) {
        const R = rangeFromQuery(url.searchParams, { def: 30, maxDays: 400 }), an = makeAnalytics(db);
        if (url.pathname.endsWith('.csv')) {
          const dim = String(url.searchParams.get('dim') || 'campaigns').replace(/[^a-z]/g, '').slice(0, 20);
          res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="phan-tich-${dim}-${R.from}-${R.to}.csv"` });
          return res.end(an.csv(R, dim));
        }
        const cmp = url.searchParams.get('cmp');
        const out = an.report(R, { cmp: cmp === 'none' ? null : cmp === 'year' ? 'year' : 'prev' });
        // Chặn cụm từ (thêm phủ định) cần quyền sửa quảng cáo; cách đẩy: API trực tiếp hay Ads Script
        out.negatives = { canEdit: !req.user || can(req.user, 'ads.edit'), via: enabled.ads ? 'api' : adsScript.status().connected ? 'script' : 'none',
          kwVia: rules.viaApi() ? 'api' : adsScript.status().connected ? (adsScript.status().version >= 7 ? 'script' : 'old') : 'none' };
        return json(res, 200, out);
      }
      if (req.method === 'GET' && url.pathname === '/kpi') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(pages.kpi()); }
      if (url.pathname === '/api/kpi.csv' && req.method === 'GET') {
        const R = rangeFromQuery(url.searchParams, { def: 30 });
        res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="chi-so-${R.from}-${R.to}.csv"` });
        return res.end(ws.kpi.csv(R, { cmp: url.searchParams.get('cmp') }));
      }
      if (url.pathname.startsWith('/api/kpi')) {
        const p = url.pathname.slice(8), q = url.searchParams;
        try {
          if (req.method === 'GET' && (p === '' || p === '/')) {
            let bench = null;
            try { const entry = clients.all().find((e) => e.ws && e.ws.id === ws.id && ws.id); if (entry) bench = benchmark.compare(entry); } catch { /* chưa đủ khách để so */ }
            return json(res, 200, ws.kpi.board(rangeFromQuery(q, { def: 30 }), { cmp: q.get('cmp'), trend: q.get('trend') !== '0', bench }));
          }
          if (req.method === 'GET' && p === '/changes') return json(res, 200, { changes: ws.kpi.croChanges() });
          if (req.method === 'POST' && p === '/changes') return json(res, 200, { changes: ws.kpi.addCroChange(JSON.parse(await readBody(req, 16_384) || '{}'), req.user?.name || 'Chủ') });
          if (req.method === 'POST' && p === '/changes/delete') return json(res, 200, { changes: ws.kpi.delCroChange(JSON.parse(await readBody(req, 1024) || '{}').id) });
          if (req.method === 'GET' && p === '/cro') return json(res, 200, ws.kpi.cro(rangeFromQuery(q, { def: 30 })));
          if (req.method === 'GET' && p === '/breakdown') return json(res, 200, ws.kpi.breakdown(rangeFromQuery(q, { def: 30 }), q.get('dim') || 'campaign'));
          if (req.method === 'GET' && p === '/why-cpa') { const R = rangeFromQuery(q, { def: 7 }); return json(res, 200, ws.whyCpa.report(R, compareRange(R, q.get('cmp') === 'year' ? 'year' : 'prev'))); }
          if (req.method === 'GET' && p === '/glossary') return json(res, 200, { groups: ws.kpi.glossary() });
          if (req.method === 'POST' && p === '/settings') return json(res, 200, { settings: ws.kpi.saveCfg(JSON.parse(await readBody(req, 65_536) || '{}')) });
          return json(res, 404, { error: 'not found' });
        } catch (e) { return json(res, 400, { error: e.message }); }
      }
      // ----- 78. Dữ liệu cá nhân: thời gian lưu, yêu cầu xoá, nhật ký truy cập -----
      // Chữ ký webhook doanh thu / tổng đài (tuỳ chọn): xem trạng thái / bật (trả khoá 1 lần) / tắt
      if (url.pathname === '/api/hook-signing') {
        if (req.method === 'GET') return json(res, 200, hookSigStatus(ws.settings));
        try { const b = JSON.parse(await readBody(req) || '{}'); return json(res, 200, { ...setHookSig(ws.settings, String(b.hook || ''), !!b.on), status: hookSigStatus(ws.settings) }); }
        catch (e) { return json(res, 400, { error: e.message }); }
      }
      // Nhật ký thay đổi ngân sách / trạng thái chiến dịch (trước + sau, ai, vì sao)
      if (req.method === 'GET' && url.pathname === '/api/ads-changes') return json(res, 200, { items: ws.changeLog.list({ limit: Math.min(500, Number(url.searchParams.get('limit')) || 100), campaignId: url.searchParams.get('campaign') || '' }) });
      // Khóa nhận sự kiện của khách hàng: xem trạng thái / đổi khóa (khóa cũ còn dùng 1 giờ)
      if (url.pathname === '/api/ingest-key') return json(res, 200, ingestOf(ws).status());
      if (req.method === 'POST' && url.pathname === '/api/ingest-key/rotate') { ingestOf(ws).rotate(); return json(res, 200, { ok: true, ...ingestOf(ws).status() }); }
      if (url.pathname === '/api/privacy' || url.pathname.startsWith('/api/privacy/')) {
        const p = url.pathname.slice(12);
        try {
          if (req.method === 'GET' && !p) return json(res, 200, ws.privacy.status());
          if (req.method === 'GET' && p === '/consent.csv') { // nhật ký đồng ý 12 tháng — bằng chứng theo Nghị định 356/2025
            ws.privacy.access('consent_export', req.user);
            res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'cache-control': 'no-store', 'content-disposition': `attachment; filename="nhat-ky-dong-y-${new Date().toISOString().slice(0, 10)}.csv"` });
            return res.end('\ufeff' + ws.privacy.consentCsv());
          }
          const b = JSON.parse(await readBody(req) || '{}');
          if (p === '/config') return json(res, 200, { config: ws.privacy.saveCfg(b) });
          if (p === '/find') return json(res, 200, { ...ws.privacy.find(b.q), email: undefined, phone: undefined });
          if (p === '/erase') { if (b.confirm !== 'XOA') throw new Error('Gõ XOA để xác nhận'); return json(res, 200, ws.privacy.erase(b.q, req.user?.name || 'Chủ')); }
          if (p === '/prune') return json(res, 200, ws.privacy.prune(Date.now(), { force: true }));
          return json(res, 404, { error: 'not found' });
        } catch (e) { return json(res, 400, { error: e.message }); }
      }
      // ----- Chuyển đổi: sale, giá trị, phễu, bản đồ click, trang đích, A/B, nút liên hệ, cuộc gọi, remarketing -----
      if (req.method === 'GET' && url.pathname === '/convert') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(pages.convert()); }
      if (url.pathname.startsWith('/api/cv/')) {
        const p = url.pathname.slice(8), q = url.searchParams;
        const days = rangeFromQuery(q);
        const body = async () => JSON.parse(await readBody(req) || '{}');
        try {
          if (req.method === 'GET') {
            if (p === 'sales') return cvJson(req, res, 200, sales.status(days));
            if (p === 'values') {
              const r = rangeFromQuery(url.searchParams, { def: 30, maxDays: 90 });
              return cvJson(req, res, 200, { config: readValues(ws.settings), suggest: suggestValues(db), sync: { api: !!enabled.offlineConversions, script: ws.settings.get('offlineViaScript') === '1' },
                margin: marginOf(ws.settings), wonAction: !!config.ads.wonConversionAction, report: valueReport(db, { since: r.since, until: r.until + 1 }), range: { from: r.from, to: r.to } });
            }
            if (p === 'funnel') return cvJson(req, res, 200, { funnel: cro.funnel(days, q.get('dim') || 'page'), forms: cro.forms(days) });
            if (p === 'heat') return cvJson(req, res, 200, q.get('page') ? cro.heat(q.get('page'), q.get('dev') === 'desktop' ? 'desktop' : 'mobile', days) : { pages: cro.heatPages(days) });
            if (p === 'lp') return cvJson(req, res, 200, lpaudit.status());
            if (p === 'ab') return cvJson(req, res, 200, { tests: abtest.list(), dki: cro.dki(), keywords: cro.topKeywords() });
            if (p === 'widget') return cvJson(req, res, 200, { config: cro.widget(), stats: cro.widgetStats(days), work: sales.config().work });
            // Đường dẫn webhook chứa khoá bí mật: ai có nó ghi được cuộc gọi / đơn hàng → chỉ người được sửa mới thấy
            if (p === 'calls') { const st = calls.status(days); if (req.user && !can(req.user, 'convert.edit')) { st.webhookPath = null; st.last = null; } return cvJson(req, res, 200, st); }
            if (p === 'maps') return cvJson(req, res, 200, makeMaps(db, ws.settings).report(days));
            if (p === 'audience') return cvJson(req, res, 200, { lists: audience.summary() });
            if (p === 'revenue') { const st = revenue.status(publicBaseUrl(req) + ws.prefix); if (req.user && !can(req.user, 'convert.edit')) { st.hook = null; st.appsScript = null; } return cvJson(req, res, 200, st); }
            if (p === 'audience.csv') {
              const r = audience.csv(q.get('list') || 'won', { hashed: q.get('hashed') !== '0' });
              res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="khach-${q.get('list') || 'won'}-${new Date().toISOString().slice(0, 10)}.csv"` });
              return res.end(r.text);
            }
          }
          if (req.method === 'POST') {
            if (p === 'sales') return cvJson(req, res, 200, sales.saveConfig(await body(), days));
            if (p === 'values') { ws.settings.set({ convValues: JSON.stringify(validateValues(await body(), readValues(ws.settings))) }); return cvJson(req, res, 200, { config: readValues(ws.settings), suggest: suggestValues(db) }); }
            if (p === 'lp/run') {
              const b = await body();
              let urls = null;
              if (b.url) {
                const u = new URL(String(b.url));
                if (!/^https?:$/.test(u.protocol) || /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.|\[)/i.test(u.hostname) || !u.hostname.includes('.')) throw new Error('Địa chỉ trang không hợp lệ');
                urls = [u.href];
              }
              return cvJson(req, res, 200, { audits: await lpaudit.run({ trigger: 'manual', urls }), status: lpaudit.status() });
            }
            if (p === 'lp/settings') { const b = await body(); ws.settings.set({ lpWeekly: b.weekly ? '1' : '0' }); return cvJson(req, res, 200, lpaudit.status()); }
            if (p === 'ab') { abtest.create(await body()); return cvJson(req, res, 200, { tests: abtest.list() }); }
            const am = /^ab\/(\d+)\/(pause|resume|stop|winner|delete)$/.exec(p);
            if (am) { abtest.update(Number(am[1]), am[2], await body()); return cvJson(req, res, 200, { tests: abtest.list() }); }
            if (p === 'dki') return cvJson(req, res, 200, { dki: cro.saveDki(await body()) });
            if (p === 'widget') return cvJson(req, res, 200, { config: cro.saveWidget(await body()), stats: cro.widgetStats(days), work: sales.config().work });
            if (p === 'calls') { calls.saveConfig(await body()); cro.invalidate(); return cvJson(req, res, 200, calls.status(days)); }
            if (p === 'calls/callback') { calls.markCalledBack((await body()).caller); return cvJson(req, res, 200, calls.status(days)); }
            if (p === 'calls/rotate') { calls.rotateKey(); return cvJson(req, res, 200, calls.status(days)); }
            if (p.startsWith('revenue')) {
              const base = publicBaseUrl(req) + ws.prefix;
              if (p === 'revenue') revenue.saveConfig(await body());
              else if (p === 'revenue/preview') return cvJson(req, res, 200, await revenue.preview(await body()));
              else if (p === 'revenue/sync') { const r = await revenue.syncSheet(); return cvJson(req, res, 200, { result: r, ...revenue.status(base) }); }
              else if (p === 'revenue/rotate') revenue.rotateKey();
              else return json(res, 404, { error: 'not found' });
              return cvJson(req, res, 200, revenue.status(base));
            }
          }
          return json(res, 404, { error: 'not found' });
        } catch (e) { return json(res, 400, { error: e.message }); }
      }
      if (req.method === 'GET' && url.pathname === '/api/ai') return json(res, 200, ai.status());
      if (req.method === 'POST' && url.pathname === '/api/ai/settings') {
        const b = JSON.parse(await readBody(req) || '{}');
        const v = {};
        if ('apiKey' in b) {
          const k = String(b.apiKey || '').trim();
          if (k && !/^sk-ant-[\w-]{20,}$/.test(k)) return json(res, 400, { error: 'API key không đúng dạng (bắt đầu bằng sk-ant-…)' });
          v['ai.apiKey'] = k;
        }
        if ('weekly' in b) v.aiWeekly = b.weekly ? '1' : '0';
        ws.settings.set(v);
        return json(res, 200, ai.status());
      }
      if (req.method === 'POST' && url.pathname === '/api/ai/run') {
        const b = JSON.parse(await readBody(req) || '{}');
        const r = await ai.run({ trigger: 'manual' });
        if (b.telegram && !r.error && telegram.enabled()) await telegram.send(ai.telegramText(r)).catch(() => {});
        return json(res, r.error ? 400 : 200, { report: r, error: r.error || null, status: ai.status() });
      }
      if (req.method === 'POST' && url.pathname === '/api/monitor/check') {
        await monitor.tick();
        return json(res, 200, healthSummary(db));
      }
      const m = /^\/api\/flags\/([^/]+)\/(approve|reject|reset)$/.exec(url.pathname);
      if (req.method === 'POST' && m) {
        let fip; try { fip = normalizeIp(decodeURIComponent(m[1])); } catch { fip = ''; }
        if (!validIpOrCidr(fip, { minV4: 0, minV6: 0 })) return json(res, 400, { error: 'IP / dải IP không hợp lệ' });
        const r = await actions.decideFlag(fip, m[2], req.user?.name || req.user?.username || '');
        return json(res, r.status ? 200 : 404, r);
      }
      // 🚫 IP đang chặn trên Google Ads + bỏ chặn
      if (url.pathname === '/api/ip-blocks' && req.method === 'GET') {
        const ib = ws.ipBlocks, at = Number(ws.settings.get('_ipBlocksAt') || 0);
        let warn = null;
        if (ib.mode() === 'api' && (url.searchParams.get('refresh') === '1' || Date.now() - at > 10 * 60_000)) {
          try { await ib.refresh(); } catch (e) { warn = `Chưa đọc được từ Google Ads: ${String(e.message || '').slice(0, 200)}`; }
        }
        return json(res, 200, { ...ib.list(), warn });
      }
      if (url.pathname === '/api/ip-blocks/unblock' && req.method === 'POST') {
        const b = JSON.parse(await readBody(req, 200_000) || '{}');
        const r = await ws.ipBlocks.unblock({ ips: b.ips, campaignId: b.campaign_id || null, by: req.user?.name || '' });
        return json(res, r.ok ? 200 : 400, r);
      }
      if (url.pathname === '/api/ip-blocks/unblock-all' && req.method === 'POST') {
        const b = JSON.parse(await readBody(req, 10_000) || '{}');
        const r = await ws.ipBlocks.unblockAll({ campaignId: b.campaign_id || null, by: req.user?.name || '' });
        return json(res, r.ok ? 200 : 400, r);
      }
      if (url.pathname === '/api/ip-blocks/rotate' && req.method === 'POST') {
        const b = JSON.parse(await readBody(req, 10_000) || '{}');
        return json(res, 200, ws.ipBlocks.setRotate(!!b.on));
      }
      const cm2 = /^\/api\/ip-blocks\/queue\/(\d+)\/cancel$/.exec(url.pathname);
      if (cm2 && req.method === 'POST') { const r = ws.ipBlocks.cancel(cm2[1]); return json(res, r.ok ? 200 : 404, r); }
      if (req.method === 'POST' && url.pathname === '/api/negatives') {
        const b = JSON.parse(await readBody(req, 200_000) || '{}');
        if (!Array.isArray(b.items) || !b.items.length) return json(res, 400, { message: 'Không có từ nào' });
        return json(res, 200, await actions.addNegatives(b.items.slice(0, 200)));
      }
      // Hạn mức Google Ads API: đang bị ngừng tới mấy giờ, đã dùng bao nhiêu trong 24 giờ trượt, loại nào tốn nhất
      // Hạn mức Google Ads API (chỉ Chủ agency / quyền Hệ thống — xem roles.js): usage do MMS ghi nhận, KHÔNG gọi Google
      if (req.method === 'GET' && url.pathname === '/api/ads-quota') { res.setHeader('cache-control', 'no-store'); return json(res, 200, adsQuotaStatus({ admin: true })); }
      // Quản trị nhập số operation đã dùng (đã xác minh trong Trung tâm API) để bật lại token mới / sau mất sổ cái — có ghi nhật ký
      if (req.method === 'POST' && url.pathname === '/api/ads-quota/baseline') {
        res.setHeader('cache-control', 'no-store');
        const b = JSON.parse(await readBody(req, 4_000) || '{}');
        try {
          // Số operation đã dùng trong 24 GIỜ GẦN NHẤT của dự án Google Cloud (đọc trong Cloud Console), cùng khoá với /api/ads-quota
          if (!/^\d{1,7}$/.test(String(b.usedOps ?? '').trim())) return json(res, 400, { error: 'usedOps phải là số nguyên ≥ 0' });
          const r = adsGovernor().seedBaseline({ tokenKey: adsQuotaKey(), usedOps: Number(b.usedOps), actor: req.user?.name || 'owner', note: String(b.note || '') });
          return json(res, 200, { ok: true, ...r });
        } catch (e) { return json(res, 400, { error: e.message }); }
      }
      if (req.method === 'POST' && url.pathname === '/api/sync') {
        if (!enabled.oauth) return json(res, 400, { message: 'Chưa đăng nhập Google — vào Cài đặt để kết nối' });
        await sync(db, { force: true }); // làm mới tay: bỏ qua nhịp giãn, vẫn qua cổng hạn mức
        return json(res, 200, { ok: true, message: 'Đồng bộ xong' });
      }
      return json(res, 404, { error: 'not found' });
    }
  }
}

// Thanh trên cùng: tên người đăng nhập + vai trò, đổi khách hàng được giao, ẩn nút dẫn tới trang không có quyền
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // 1 yêu cầu lỗi lọt khỏi try (promise bị từ chối không ai bắt) không được làm sập máy chủ của mọi khách hàng
  process.on('unhandledRejection', (e) => console.error('[unhandledRejection]', e));
  const db = openDb();
  // Sổ cái hạn mức Google Ads mở + kiểm tra TRƯỚC khi chạy việc nền; lỗi → chặn Google Ads (GA4 / Search Console vẫn chạy)
  const quotaGov = openGovernor({ rootDbPath: db.path });
  setAdsGovernor(quotaGov);
  const server = createServer(db, { autoSync: true });
  server.listen(config.port, () => {
    console.log(`ads-guard chạy tại http://localhost:${config.port}`);
    console.log(`Kết nối: Ads=${enabled.ads} GA4=${enabled.ga4} GSC=${enabled.gsc} · ${server.clients.live.size} khách hàng khác`);
  });
  // Tắt êm: Railway gửi SIGTERM cho bản cũ mỗi lần deploy. Không bắt tín hiệu thì tiến trình thoát với mã lỗi,
  // Railway báo "Deployment crashed" và SQLite bị cắt ngang. Nay ngừng nhận kết nối mới, đóng DB, thoát mã 0.
  let stopping = false;
  const shutdown = (sig) => {
    if (stopping) return;
    stopping = true;
    console.log(`[${sig}] Đang tắt máy chủ…`);
    const finish = () => {
      for (const ws of server.clients.live.values()) { try { ws.close(); } catch { /* đã đóng */ } }
      try { quotaGov.close(); } catch { /* đã đóng */ } // ghi marker sổ cái rồi đóng, trước DB gốc
      try { db.close(); } catch { /* đã đóng */ }
      process.exit(0);
    };
    setTimeout(finish, Math.max(1000, Number(process.env.SHUTDOWN_TIMEOUT_MS) || 8000)).unref();
    server.close(finish);
    server.closeIdleConnections?.();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
