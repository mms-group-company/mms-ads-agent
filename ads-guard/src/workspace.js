// 1 "không gian làm việc" = 1 khách hàng (website + tài khoản quảng cáo) với CSDL & cài đặt riêng.
// Mọi việc của khách chạy trong ngữ cảnh riêng (tenantStore) nên `config` tự trỏ đúng cấu hình của khách đó.
import { tenantStore, enabled } from './config.js';
import { makeAdsChangeLog } from './adschange.js';
import { makeZalo } from './zalo.js';
import { makeZaloApprove } from './zaloapprove.js';
import { makeJobLock } from './joblock.js';
import { makeCollector } from './collector.js';
import { makeActions } from './actions.js';
import { makeIpBlocks } from './ipblocks.js';
import { makeTelegram } from './telegram.js';
import { makeAdsScript } from './adsScript.js';
import { makeLeads } from './leads.js';
import { makeMonitor } from './monitor.js';
import { startSyncLoop, syncHooks } from './sync.js';
import { withAdsPurpose } from './adsquota.js';
import { makeRules } from './rules.js';
import { makeCompetitors } from './competitors.js';
import { makeAi } from './ai.js';
import { makeSales } from './sales.js';
import { makeCro } from './cro.js';
import { makeInsights } from './insights.js';
import { makeAbTest } from './abtest.js';
import { makeCalls } from './calls.js';
import { makeLpAudit } from './lpaudit.js';
import { makeSeo200 } from './seo200.js';
import { makeSeoKw } from './seokw.js';
import { makeSeoPlus } from './seoplus.js';
import { makeSeoSerp } from './seoserp.js';
import { makeSeoLocal } from './seolocal.js';
import { makeAudience } from './audience.js';
import { makeBudget } from './budget.js';
import { makeAdHealth } from './adHealth.js';
import { makeToday } from './today.js';
import { makeConvList } from './convlist.js';
import { makeConvCheck } from './convcheck.js';
import { makeZaloAds } from './zaloads.js';
import { makeZaloRot } from './zalorot.js';
import { makeRsa } from './rsa.js';
import { makeInternal } from './internal.js';
import { makeRevenue } from './revenue.js';
import { makeChanges } from './changes.js';
import { makeAnomaly } from './anomaly.js';
import { makeBusiness } from './business.js';
import { makeChannels } from './channels.js';
import { makePrivacy } from './privacy.js';
import { MODS } from './cro5/index.js';
import { makeKpi } from './kpi.js';
import { makeProtect } from './protect.js';
import { makeAdsPlus } from './adsplus.js';
import { makeWhyCpa } from './whycpa.js';
import { makeNlRules } from './nlrules.js';
import { makeOpen } from './open.js';
import { makeSetup } from './setup.js';
import { makeSearchDrafts } from './searchdrafts.js';
import * as gapi from './google.js';
import { makeCampaigns } from './campaigns.js';
import { makeCoach, PART_OF } from './coach.js';
import { fetchKeywordHistory, fetchOfflineUploadDiagnostics } from './google.js';
import { makeMeasureCheck } from './measurecheck.js';
import { makeSiteAudit } from './siteaudit.js';
import { makeFixes } from './fixes.js';
import { makePmax } from './pmax.js';
import { makeAdTest } from './adtest.js';
import { makeSocialExclude } from './socialexclude.js';
import { importLeadForms } from './adsmore.js';

export function makeWorkspace({ id = 0, slug = '', name = () => '', db, settings, monitorFetch = null, background = true, aiFetch = null, webFetch = null, adsApi = null }) {
  const prefix = slug ? `/c/${slug}` : '';
  const changeLog = makeAdsChangeLog(db);
  const store = { config: settings.target, id, slug, changeLog };
  const run = (fn) => tenantStore.run(store, fn);
  const timers = [];

  return run(() => {
    const adsScript = makeAdsScript({ db, settings });
    const ipBlocks = makeIpBlocks({ db, settings, adsScript });
    const actions = makeActions({ db, adsScript, ipBlocks });
    const protect = makeProtect({ db, settings, ipBlocks, adsScript, notify: (text) => telegram.enabled() ? telegram.sendAs('fraud')(text) : null });
    adsScript.setProtect?.(protect);
    let sales = null;
    let zalo = null;
    const leads = makeLeads(db, { onLead: (lid, q) => { try { sales?.assign(lid, q); } catch (e) { console.error('[sales]', e.message); }
      Promise.resolve().then(() => zalo?.onLead(lid)).catch((e) => console.error('[zalo]', e.message)); } });
    const telegram = makeTelegram({ db, settings, actions, leads, tag: id ? `${id}~` : '', prefix, label: name });
    // Gửi theo loại thông báo (dự án có thể tắt từng loại ở Kết nối → Telegram)
    const tgAs = (kind) => (t, extra) => (telegram.enabled() ? telegram.sendAs(kind)(t, extra) : null);
    const tgObj = (kind) => ({ enabled: () => telegram.enabled(), send: (t, extra, k = kind) => telegram.sendAs(k)(t, extra) });
    const rules = makeRules({ db, settings, adsScript, onNegatives: () => { if (enabled.ads) actions.pushNegatives().catch((e) => console.error('[neg]', e.message)); } });
    adsScript.setRules(rules); telegram.setRules(rules);
    sales = makeSales({ db, settings, send: tgAs('leads'), enabledTg: () => telegram.enabled(), buttons: () => !!settings.get('_tgWebhook'), dashUrl: telegram.dashUrl,
      company: () => name() || settings.get('agency.name') || '', tag: id ? `${id}~` : '' });
    telegram.setSales(sales);
    zalo = makeZalo({ db, settings, company: () => name() || settings.get('agency.name') || '' });
    // G5 Duyệt đề xuất qua Zalo OA (link duyệt 1 lần) + G4.2 chẩn đoán webhook Zalo
    const zaloApprove = makeZaloApprove({ db, settings, zalo, rules, baseUrl: telegram.dashUrl });
    let cro = null;
    const abtest = makeAbTest({ db, send: tgAs('optimize'), dashUrl: telegram.dashUrl, onChange: () => cro?.invalidate() });
    const calls = makeCalls({ db, settings, leads });
    cro = makeCro({ db, settings, workHours: () => sales.config().work, abtest, calls });
    const insights = makeInsights({ db, settings, rules, telegram: tgObj('optimize'), scriptVersion: () => Number(settings.get('_scriptVersion') || 0) });
    const lpaudit = makeLpAudit({ db, settings, send: tgAs('tracking'), dashUrl: telegram.dashUrl, ...(webFetch ? { fetchImpl: webFetch } : {}), aiFetch });
    const seo200 = makeSeo200({ db, settings, lpaudit, ...(webFetch ? { fetchImpl: webFetch } : {}), aiFetch });
    const seokw = makeSeoKw({ db, settings, seo200, send: tgAs('optimize'), dashUrl: telegram.dashUrl });
    const audience = makeAudience({ db });
    const budget = makeBudget({ db, settings, send: tgAs('optimize'), dashUrl: telegram.dashUrl });
    const adHealth = makeAdHealth({ db, send: tgAs('optimize'), dashUrl: telegram.dashUrl, ...(webFetch ? { fetchImpl: webFetch } : {}) });
    const rsa = makeRsa({ db, rules, ...(webFetch ? { fetchImpl: webFetch } : {}), aiFetch });
    const adsplus = makeAdsPlus({ db, settings, rsa, send: tgAs('optimize'), dashUrl: telegram.dashUrl });
    const today = makeToday({ db, budget, adHealth, adsplus, setup: { calc: () => setup.calc(), learning: () => setup.learning(), lastLanding: () => setup.lastLanding() }, useLeads: () => settings.get('leads.use') === '1' }); // setup tạo ở dưới, gọi lúc chạy;
    const convList = makeConvList({ db, settings, telegram: tgObj('reports'), dashUrl: telegram.dashUrl });
    const zaloRot = makeZaloRot({ db, settings, ...(webFetch ? { fetchImpl: webFetch } : {}) });
    const zaloAds = makeZaloAds({ db, settings, zalo });
    const convCheck = makeConvCheck({ db, settings, leads, telegram: tgObj('tracking'), dashUrl: telegram.dashUrl, zaloRot, zaloAds });
    telegram.setContacts(convCheck);
    // Việc cần làm: liên hệ gọi / Zalo chưa xử lý + cảnh báo mất đo lường (convcheck.js)
    today.addSource((now) => {
      const out = [], I = convCheck.inbox({ at: now });
      if (I.total) out.push({ key: 'inbox', level: I.old ? 'warning' : 'info', perm: 'leads.view', n: I.total, title: `${I.total} lượt gọi / Zalo chưa xử lý${I.old ? ` (${I.old} quá 24 giờ)` : ''}`,
        detail: 'Bấm Thành khách / Không phải khách / Rác để Google Ads học đúng khách thật.', href: '/leads#inbox', cta: 'Xử lý' });
      for (const x of convCheck.health(now).issues) out.push({ key: 'trk_' + x.key, level: 'critical', perm: 'dashboard.view', title: x.title, detail: x.detail, href: x.href, cta: 'Kiểm tra' });
      return out;
    });
    const revenue = makeRevenue({ db, settings, ...(webFetch ? { fetchImpl: webFetch } : {}) });
    let anomaly = null;
    const changes = makeChanges({ db, settings, send: tgAs('optimize'), dashUrl: telegram.dashUrl, config: () => anomaly.config() });
    anomaly = makeAnomaly({ db, settings, changes, send: tgAs('optimize'), dashUrl: telegram.dashUrl });
    const saveChanges = (list, o) => { const n = changes.save(list, o); try { changes.updateImpacts(); } catch (e) { console.error('[changes]', e.message); } return n; };
    adsScript.onChanges(saveChanges);
    syncHooks.set(db, { onChanges: saveChanges });
    // Có danh sách quảng cáo mới → kiểm tra link mới + báo quảng cáo bị từ chối ngay
    adsScript.onInventory(() => { adHealth.tick().catch((e) => console.error('[adHealth]', e.message));
        Promise.resolve().then(() => revenue.tick()).catch((e) => console.error('[revenue]', e.message)); });
    const competitors = makeCompetitors({ db, send: tgAs('optimize'), dashUrl: telegram.dashUrl });
    // 69–87: kinh doanh, đa kênh, dữ liệu cá nhân
    const business = makeBusiness({ db, settings, budget, rules, aiFetch, telegram: tgObj('reports'),
      keywordHistory: (k) => (enabled.ads ? fetchKeywordHistory(k) : null) });
    const channels = makeChannels({ db, settings, webFetch: webFetch || ((...a) => fetch(...a)) });
    const socialExclude = makeSocialExclude({ settings, ...(webFetch ? { fetchImpl: webFetch } : {}) });
    today.addSource(() => socialExclude.todo());
    const privacy = makePrivacy({ db, settings });
    const kpi = makeKpi({ db, settings, business, channels, telegram: tgObj('reports'), dashUrl: () => telegram.dashUrl() || '', ...(webFetch ? { fetchImpl: webFetch } : {}) });
    // Chất lượng lead theo từ khóa + đo lường nâng cao → góp vào trang Cơ hội
    // SEO: lỗi nghiêm trọng của lần chấm 200 yếu tố gần nhất + từ khóa sắp lên top / CTR thấp / tụt hạng → Việc cần làm
    insights.addSource((R) => [...seo200.insightItems(), ...seokw.insightItems(R)]);
    // SEO mở rộng: giá trị SEO, trang tranh từ khóa, trang mất lượt truy cập, viết lại title, nội dung, cảnh báo; đối thủ & AI; Google Business Profile
    const seoplus = makeSeoPlus({ db, settings, seokw, insights, ...(webFetch ? { fetchImpl: webFetch } : {}), aiFetch, send: tgAs('optimize'), dashUrl: telegram.dashUrl });
    const seoserp = makeSeoSerp({ db, settings, seokw, send: tgAs('optimize'), dashUrl: telegram.dashUrl, ...(webFetch ? { fetchImpl: webFetch } : {}) });
    const seolocal = makeSeoLocal({ db, settings, google: gapi, send: tgAs('optimize'), dashUrl: telegram.dashUrl });
    insights.addSource(() => seoplus.insightItems());
    insights.addSource((R) => channels.leadQuality(R, { margin: business.cfg().margin }).items.filter((x) => x.action !== 'keep').slice(0, 6).map((x) => ({
      key: `lq|${x.campaign}|${x.keyword}`, kind: 'quality', tab: 'quality', priority: x.action === 'fix' ? 4e5 : x.action === 'down' ? (x.cost || 0) * 0.3 + 2e5 : 2.5e5, money: x.action === 'down' && x.cost ? Math.round(x.cost * 0.2 * 30 / R.days) : undefined,
      title: `${x.action === 'up' ? 'Tăng' : x.action === 'down' ? 'Giảm' : 'Sửa'} từ khóa "${x.keyword}"`, detail: `${x.campaign}: ${x.leads} khách, ${x.won} chốt. ${x.advice}.`, impact: x.action === 'up' ? 'Thêm khách chất lượng' : 'Bớt tiền cho khách không chốt', actions: ['task', 'dismiss'] })));
    // Các mục 🔬 đợt 5 có cơ hội riêng (vd chiến dịch Google học sai) → góp vào trang Cơ hội
    insights.addSource((R) => MODS.filter((m) => m.insights).flatMap((m) => { try { return m.insights(kpi.croModuleOnly(m.KEY, R), R) || []; } catch (e) { console.error('[cro5]', m.KEY, e.message); return []; } }));
    const whyCpa = makeWhyCpa({ db });
    const nlRules = makeNlRules({ settings, rules, fetchImpl: aiFetch || undefined });
    const fakeAds = adsApi ? { api: adsApi, isApi: () => true, ...(webFetch ? { fetchImpl: webFetch } : {}) } : {}; // Google Ads giả lập (test / demo)
    const setup = makeSetup({ db, settings, adsplus, convCheck, telegram: tgObj('optimize'), dashUrl: () => telegram.dashUrl() || '', ...fakeAds, aiFetch });
    // Luồng tạo chiến dịch Search có duyệt (nháp → duyệt → kiểm tra với Google → tạo TẠM DỪNG)
    const internal = makeInternal({ settings });
    const searchDrafts = makeSearchDrafts({ db, setup, settings, api: adsApi || gapi, project: () => ({ id, name: name() || slug || '' }), isApi: () => !!adsApi || enabled.ads });
    // F2.3 Kiểm tra đo lường hằng ngày → mỗi lỗi 1 việc trong Việc cần làm
    const measureCheck = makeMeasureCheck({ db, settings, tjsPath: () => prefix + '/t.js', ...(webFetch ? { fetchImpl: webFetch } : {}),
      adsDiag: () => (enabled.ads && enabled.offlineConversions ? fetchOfflineUploadDiagnostics() : null), uploadOn: () => setup.uploadOn(), consentMode: () => privacy.cfg().consent });
    today.addSource(() => measureCheck.todo());
    today.addSource((now) => calls.todo(now));   // khách gọi nhỡ chưa gọi lại
    // F3.1 Sửa bằng 1 nút: xem trước → áp dụng → hoàn tác (+ việc "từ khóa đắt không ra khách")
    // F3.2 Soi Performance Max & AI Max (kênh, cụm từ, thương hiệu, nhóm tài sản)
    const pmax = makePmax({ db, settings });
    today.addSource(() => pmax.todo());
    today.addSource(() => setup.goalTodo()); // G3.4 đủ dữ liệu cho giá thầu thông minh / mục tiêu chốt đơn
    // F3.3 Thử nghiệm mẫu quảng cáo: mẫu thắng theo khách thật / chuyển đổi / CTR
    const adtest = makeAdTest({ db, settings });
    today.addSource(() => adtest.todo());
    const fixes = makeFixes({ db, settings, rules, actions, ipBlocks, adsplus, budget, setup, pmax, adtest });
    today.addSource((now) => fixes.todo(now));
    let siteAuditRef = null; // tạo sau (cần seo200, lpaudit) — Việc cần làm lấy điểm Audit Website để 2 trang cùng một điểm
    const coach = makeCoach({ db, settings, today, siteAudit: () => siteAuditRef, telegram: tgObj('reports'), dashUrl: () => telegram.dashUrl() || '' });
    const campaigns = makeCampaigns({ db, settings, rules, actions, setup, ...(aiFetch ? { fetchImpl: aiFetch } : {}) });
    const open = makeOpen({ db, settings, whyCpa, convList, convCheck, setup, coach, fixes, isRoot: !id }); // dự án gốc: thêm công cụ cấp tập đoàn
    today.addSource(() => open.requestTodo());
    const ai = makeAi({ db, settings, leads, competitors, rules, send: tgAs('reports'), dashUrl: telegram.dashUrl, ...(aiFetch ? { fetchImpl: aiFetch } : {}) });
    const monitor = makeMonitor({ db, send: tgAs('tracking'), ...(monitorFetch ? { fetchImpl: monitorFetch } : {}) });
    const collector = makeCollector(db, {
      leads, cro, convCheck, dedupe: (sid) => convList.markDups({ sid }),
      consent: (ev, ip, now) => privacy.recordConsent(ev, ip, now), // nhật ký đồng ý (Luật 91/2025)
      // IP điểm rất cao được tự duyệt → đẩy ngay nếu đang dùng Google Ads API (Script sẽ tự lấy trong lần chạy tới)
      onFlag: (ip, kind) => { if (kind === 'auto') actions.pushAutoApproved().catch((e) => console.error('[auto]', e.message)); },
    });

    // G7.2 MULTI_NODE=1: nhiều máy cùng chạy → mỗi việc nền chỉ 1 máy làm trong mỗi chu kỳ (lease theo thứ tự đăng ký, giống nhau trên mọi máy)
    const jobs = process.env.MULTI_NODE === '1' ? makeJobLock(db) : null;
    let jobNo = 0;
    const every = (ms, fn) => {
      const name = `job${++jobNo}`;
      const h = setInterval(jobs ? () => { if (jobs.acquire(name, Math.max(1000, ms - 5000))) fn(); } : fn, ms); h.unref(); timers.push(h);
    };
    if (background) {
      every(30_000, () => collector.sweep());
      every(10 * 60_000, () => { actions.pushAutoApproved().catch(() => {}); actions.pushNegatives().catch(() => {}); });
      every(10 * 60_000, () => withAdsPurpose({ bucket: 'P0', job: 'protect' }, () => protect.tick()).catch((e) => console.error('[protect]', e.message))); // chặn IP đã được phép = P0
      // Dọn dữ liệu lỗi (IP máy chủ trung gian, bản sinh đôi) ngay sau khi khởi động, không chờ vòng 10 phút đầu
      { const h = setTimeout(() => protect.repairNow().catch((e) => console.error('[edge]', e.message)), 30_000); h.unref?.(); }
      every(10 * 60_000, () => rules.tick().catch((e) => console.error('[rules]', e.message)));
      every(10 * 60_000, () => { budget.tick().catch((e) => console.error('[budget]', e.message)); adHealth.tick().catch((e) => console.error('[adHealth]', e.message));
        Promise.resolve().then(() => revenue.tick()).catch((e) => console.error('[revenue]', e.message));
        Promise.resolve().then(() => anomaly.tick()).catch((e) => console.error('[anomaly]', e.message));
        Promise.resolve().then(() => changes.tick()).catch((e) => console.error('[changes]', e.message)); });
      every(30 * 60_000, () => { competitors.tick().catch((e) => console.error('[competitors]', e.message)); ai.tick().catch((e) => console.error('[ai]', e.message));
        lpaudit.tick().catch((e) => console.error('[lpaudit]', e.message));
        seokw.tick().catch((e) => console.error('[seokw]', e.message));
        seoplus.tick().catch((e) => console.error('[seoplus]', e.message));
        seoserp.tick().catch((e) => console.error('[seoserp]', e.message));
        seolocal.tick().catch((e) => console.error('[seolocal]', e.message)); });
      every(60 * 60_000, () => { abtest.tick().catch((e) => console.error('[abtest]', e.message)); insights.weekly(Date.now(), telegram.dashUrl() ? telegram.dashUrl() + '/coach' : '').catch((e) => console.error('[insights]', e.message)); });
      every(60 * 60_000, () => { business.tick().catch((e) => console.error('[business]', e.message)); try { privacy.prune(); } catch (e) { console.error('[privacy]', e.message); }
        Promise.resolve().then(() => kpi.tick()).catch((e) => console.error('[kpi]', e.message)); });
      every(10 * 60_000, () => { try { importLeadForms(db, leads); } catch (e) { console.error('[leadforms]', e.message); } }); // Lead Form Google Ads → Khách hàng
      every(10 * 60_000, () => { try { convList.markDups(); } catch (e) { console.error('[convDup]', e.message); } });
      every(10 * 60_000, () => convCheck.tick().catch((e) => console.error('[convCheck]', e.message)));
      every(2 * 60_000, () => zaloApprove.flush().catch((e) => console.error('[zaloApprove]', e.message)));
      every(60 * 60_000, () => measureCheck.run().catch((e) => console.error('[measureCheck]', e.message)));
      every(30 * 60_000, () => setup.remind().catch((e) => console.error('[setup]', e.message)));
      every(5 * 60_000, () => Promise.resolve(run(() => withAdsPurpose({ bucket: 'P1', job: 'searchDrafts' }, () => searchDrafts.tick()))).catch((e) => console.error('[searchDrafts]', e.message))); // tạo bản nháp đã duyệt (PAUSED) = P1
      every(30 * 60_000, () => coach.remind().catch((e) => console.error('[coach]', e.message)));
      every(60 * 60_000, () => convList.weekly().catch((e) => console.error('[convWeekly]', e.message)));
      every(60 * 60_000, () => run(() => adsplus.tick()).catch((e) => console.error('[adsplus]', e.message)));
      every(60 * 60_000, () => Promise.resolve(run(() => (enabled.ads ? pmax.sync() : null))).catch((e) => console.error('[pmax]', e.message)));
      every(60 * 60_000, () => Promise.resolve(run(() => (enabled.ads ? adtest.sync() : null))).catch((e) => console.error('[adtest]', e.message)));
      every(3 * 60 * 60_000, () => channels.sync().catch((e) => console.error('[channels]', e.message)));
      every(60 * 60_000, () => socialExclude.sync().catch((e) => console.error('[socialExclude]', e.message)));
      timers.push(...telegram.start());
      if (!monitorFetch) timers.push(...monitor.start());
    }

    const siteAudit = makeSiteAudit({ seo200, lpaudit, measureCheck, // Audit Website: 1 điểm gộp 5 trụ
      liveMeasure: () => today.list().filter((x) => PART_OF[x.key] === 'measure') });
    siteAuditRef = siteAudit;
    const ws = {
      id, slug, prefix, db, settings, run, changeLog, get name() { return name(); },
      coach, convCheck, zaloRot, zaloAds, zaloApprove, measureCheck, siteAudit, fixes, pmax, adtest, adsScript, actions, ipBlocks, leads, telegram, monitor, collector, rules, competitors, ai, sales, cro, abtest, calls, lpaudit, seo200, seokw, seoplus, seoserp, seolocal, audience, budget, adHealth, rsa, revenue, changes, anomaly, zalo, insights, business, channels, socialExclude, privacy, kpi, protect, whyCpa, nlRules, open, adsplus, today, convList, setup, searchDrafts, internal, campaigns,
      startSync: () => run(() => timers.push(...startSyncLoop(db))),
      close() { for (const t of timers) { if (t && typeof t.stop === 'function') t.stop(); else clearInterval(t); } if (id) try { db.close(); } catch { /* đã đóng */ } },
    };
    return ws;
  });
}
