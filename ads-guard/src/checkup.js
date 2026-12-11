// 50. Kiểm tra hệ thống: mỗi khách hàng có đang "sống" không — mã theo dõi, Google Ads (Script/API), Telegram, email báo cáo,
//     đồng bộ, website; cấp agency: email gửi báo cáo, sao lưu.
// 51. Thêm khách theo từng bước: cùng các mục kiểm tra đó + ngành, mức phí, người phụ trách → danh sách việc cần làm khi nhận khách mới.
import { quickStats } from './report.js';
import { enabled } from './config.js';
import { publicBaseUrl } from './auth.js';
import { canWs } from './roles.js';
import { INDUSTRIES } from './benchmark.js';

const readBody = (req) => new Promise((ok, no) => { let d = ''; req.on('data', (c) => { d += c; if (d.length > 1e5) no(new Error('Quá lớn')); }); req.on('end', () => { try { ok(d ? JSON.parse(d) : {}); } catch { no(new Error('Dữ liệu không hợp lệ')); } }); req.on('error', no); });

const H = 3600_000, DAY = 24 * H;
const ago = (ms, now = Date.now()) => { if (!ms) return 'chưa có'; const m = (now - ms) / 60_000; return m < 60 ? `${Math.max(1, Math.round(m))} phút trước` : m < 1440 ? `${Math.round(m / 60)} giờ trước` : `${Math.round(m / 1440)} ngày trước`; };

export function makeCheckup({ rootDb, rootSettings, clients, auth, backup, billing, tasks, canSee = () => true }) {
  const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };

  // Mỗi mục: { key, label, status: ok | warn | bad | todo | off, detail, fix: { text, href } }
  function checkClient(entry, now = Date.now()) {
    const { row, ws } = entry;
    const set = (p) => `${ws.prefix}/settings${p ? '#' + p : ''}`;
    return ws.run(() => {
      const st = quickStats(ws.db, 7, now), items = [];
      // 1. Mã theo dõi
      const seen = st.lastSeen;
      items.push({ key: 'tracking', label: 'Mã theo dõi trên website', status: !seen ? 'todo' : now - seen < DAY ? 'ok' : now - seen < 3 * DAY ? 'warn' : 'bad',
        detail: seen ? `Lượt truy cập gần nhất ${ago(seen, now)}` : 'Chưa nhận được lượt truy cập nào', fix: { text: 'Lấy mã gắn website', href: set('sec-tracking') } });
      // 2. Google Ads
      const sc = ws.adsScript.status();
      const latest = ws.db.prepare('SELECT MAX(date) d FROM ads_daily').get().d;
      const yday = new Date(now + 7 * H - DAY).toISOString().slice(0, 10);
      let ads;
      if (enabled.ads) ads = { status: latest && latest >= yday ? 'ok' : latest ? 'warn' : 'bad', detail: `Google Ads API · số liệu đến ${latest || '—'}` };
      else if (sc.lastAt) ads = { status: sc.connected ? (sc.outdated ? 'warn' : 'ok') : 'bad', detail: `Google Ads Script bản ${sc.version}${sc.outdated ? ` (cần dán lại bản ${sc.latest})` : ''} · chạy lần cuối ${ago(sc.lastAt, now)}` };
      else ads = { status: 'todo', detail: 'Chưa kết nối Google Ads (Script hoặc API)' };
      items.push({ key: 'ads', label: 'Google Ads', ...ads, fix: { text: 'Cài Google Ads Script', href: set('sec-ads') } });
      // 3. Telegram
      const tg = ws.telegram.enabled(), own = ws.settings.get('_tgChatInherited') !== '1', dm = ws.settings.get('_tgChatDm') === '1';
      items.push({ key: 'telegram', label: 'Cảnh báo Telegram', status: tg ? (own ? 'ok' : 'warn') : 'todo',
        detail: tg ? (own ? `Gửi vào ${ws.settings.get('_tgChatTitle') || 'nhóm đã chọn'}` : dm ? 'Đang gửi vào chat riêng của Agency — nên tạo nhóm riêng cho khách này' : 'Đang gửi chung vào nhóm của agency — nên tạo nhóm riêng cho khách này') : 'Chưa kết nối',
        fix: { text: 'Cài Telegram', href: set('sec-telegram') }, test: tg });
      // 4. Báo cáo cho khách
      const err = rootDb.prepare('SELECT message, at FROM sync_log WHERE source = ? ORDER BY id DESC LIMIT 1').get(`report_${row.id}`);
      items.push({ key: 'report', label: 'Email báo cáo cho khách', status: !row.report_emails ? 'todo' : err && now - err.at < 8 * DAY ? 'bad' : 'ok',
        detail: row.report_emails ? (err && now - err.at < 8 * DAY ? `Lần gửi gần nhất lỗi: ${err.message}` : `Gửi tới ${row.report_emails}`) : 'Chưa có email nhận báo cáo', fix: { text: 'Nhập email', href: '/clients' } });
      // 5. Đồng bộ dữ liệu Google (lỗi trong 24 giờ)
      const syncErr = ws.db.prepare("SELECT source, message, at FROM sync_log WHERE ok = 0 AND at > ? AND source NOT LIKE 'report_%' ORDER BY id DESC LIMIT 1").get(now - DAY);
      if (syncErr) items.push({ key: 'sync', label: 'Đồng bộ dữ liệu', status: 'warn', detail: `${syncErr.source}: ${syncErr.message.slice(0, 160)} (${ago(syncErr.at, now)})`, fix: { text: 'Xem cài đặt', href: set('') } });
      // 6. Website / tracking
      if (st.siteDown || st.issues) items.push({ key: 'site', label: 'Website & tracking', status: st.siteDown ? 'bad' : 'warn', detail: st.siteDown ? 'Website đang không truy cập được' : `${st.issues} cảnh báo tracking`, fix: { text: 'Xem dashboard', href: `${ws.prefix}/` } });
      // 7. Thông tin quản lý (cho bước nhận khách mới)
      items.push({ key: 'industry', label: 'Ngành nghề (so sánh mặt bằng)', status: row.industry ? 'ok' : 'todo', detail: INDUSTRIES[row.industry] || row.industry || 'Chưa chọn', setup: true });
      const plan = billing?.planOf(row.id);
      items.push({ key: 'fee', label: 'Mức phí dịch vụ', status: plan ? 'ok' : 'todo', detail: plan ? 'Đã cài' : 'Chưa cài (bỏ qua nếu không thu phí)', setup: true, optional: true });
      const who = tasks?.config().assign?.[ws.id];
      items.push({ key: 'owner', label: 'Người phụ trách', status: who != null ? 'ok' : 'todo', detail: who != null ? auth.getUser(Number(who))?.name || '' : 'Chưa chọn', setup: true, optional: true });
      items.push({ key: 'zalo', label: 'Zalo OA (không bắt buộc)', status: ws.zalo.connected() ? 'ok' : 'off', detail: ws.zalo.connected() ? 'Đã kết nối' : 'Chưa dùng', fix: { text: 'Cài Zalo', href: set('sec-zalo') }, optional: true });
      // 8. Đã chạy thử toàn bộ luồng (website → chuyển đổi → khách → Telegram → sale) — xem Kết nối & cài đặt → Đo lường chuyển đổi
      let gl = null; try { gl = JSON.parse(ws.settings.get('setup.test') || 'null'); } catch { gl = null; }
      items.push({ key: 'golive', label: 'Chạy thử toàn bộ luồng (go-live)', status: gl?.passedAt ? 'ok' : 'todo', setup: true,
        detail: gl?.passedAt ? `Đạt ${ago(gl.passedAt, now)}${gl.cleaned ? ' · đã dọn dữ liệu thử' : ''}` : gl?.at ? 'Đã bắt đầu nhưng chưa đạt hết các bước' : 'Chưa chạy thử', fix: { text: 'Chạy thử', href: `${ws.prefix}/measure#cai-dat` } });
      const live = items.filter((x) => !x.setup && !x.optional);
      const level = live.some((x) => x.status === 'bad') ? 'bad' : live.some((x) => x.status === 'warn' || x.status === 'todo') ? 'warn' : 'ok';
      const required = items.filter((x) => !x.optional), done = required.filter((x) => x.status === 'ok').length;
      return { id: row.id, wsId: ws.id, slug: row.slug, name: row.name, isRoot: !row.slug, dashboard: ws.prefix + '/', level, items, progress: { done, total: required.length },
        website: row.website, emails: row.report_emails, industry: row.industry || '', created: row.created_at };
    });
  }

  function agencyChecks(req, now = Date.now()) {
    const out = [];
    const smtp = rootSettings.get('agency.smtpUser') && rootSettings.get('agency.smtpPass');
    out.push({ key: 'smtp', label: 'Email gửi báo cáo (SMTP)', status: smtp ? 'ok' : 'todo', detail: smtp ? `Gửi từ ${rootSettings.get('agency.smtpFrom') || rootSettings.get('agency.smtpUser')}` : 'Chưa cài — báo cáo & đề nghị thanh toán không gửi email được', fix: { text: 'Cài email', href: '/clients' } });
    if (backup) {
      const b = backup.status();
      out.push({ key: 'backup', label: 'Sao lưu Google Drive', status: !b.on ? 'todo' : b.lastOk === false ? 'bad' : b.lastAt && now - b.lastAt < 2 * DAY ? 'ok' : 'warn',
        detail: !b.on ? 'Chưa bật' : b.lastOk === false ? `Lần gần nhất lỗi: ${b.lastError}` : `Lần gần nhất ${ago(b.lastAt, now)}`, fix: { text: 'Cài sao lưu', href: '/settings?agency=1#sec-backup' } });
    }
    const tgg = rootSettings.get('_tgAgencyChat'), tgd = rootSettings.get('_tgDmId'), tgt = rootSettings.get('telegram.botToken');
    out.push({ key: 'tg', label: 'Telegram Agency', status: tgt && (tgg || tgd) ? 'ok' : 'todo',
      detail: !tgt ? 'Chưa kết nối bot' : [tgg ? `Nhóm chung: ${rootSettings.get('_tgAgencyTitle') || tgg}` : '', tgd ? `Chat riêng: ${rootSettings.get('_tgDmTitle') || ''}` : ''].filter(Boolean).join(' · ') || 'Chưa chọn nhóm chung / chat riêng',
      fix: { text: 'Cài Telegram Agency', href: '/exec#telegram' } });
    const url = rootSettings.get('_publicUrl');
    out.push({ key: 'url', label: 'Địa chỉ web của hệ thống', status: url ? 'ok' : 'warn', detail: url || (req ? publicBaseUrl(req) : '') || 'Chưa ghi nhận — mở trang quản trị 1 lần', fix: null });
    const tfa = auth.twofaRoles ? auth.twofaRoles() : [];
    out.push({ key: '2fa', label: 'Đăng nhập 2 lớp', status: tfa.length ? 'ok' : 'warn', detail: tfa.length ? `Bắt buộc cho: ${tfa.join(', ')}` : 'Chưa bắt buộc cho ai — nên bật cho Chủ & Quản lý', fix: { text: 'Cài đặt', href: '/team#twofa' } });
    return out;
  }

  // Thay đổi trong bước nhận khách mới (dùng lại các API sẵn có)
  async function handle(req, res, url, pages) {
    const p = url.pathname;
    if (p !== '/status' && !p.startsWith('/api/status')) return false;
    const u = req.user || auth.user(req);
    if (!u) { if (p === '/status') { res.writeHead(302, { location: '/login?next=/status' }); res.end(); } else json(res, 401, { error: 'Cần đăng nhập', code: 'LOGIN' }); return true; }
    try {
      if (p === '/status' && req.method === 'GET') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(pages.status()); return true; }
      const list = clients.all().filter((e) => e.ws && canSee(req, e.row.id));
      if (p === '/api/status' && req.method === 'GET') {
        const id = Number(url.searchParams.get('c') || 0);
        const pick = id ? list.filter((e) => e.row.id === id) : list;
        if (id && !pick.length) return json(res, 404, { error: 'Không tìm thấy khách hàng' }), true;
        const cl = pick.map((e) => { try { return checkClient(e); } catch (err) { return { id: e.row.id, name: e.row.name, level: 'bad', items: [{ key: 'err', label: 'Lỗi kiểm tra', status: 'bad', detail: err.message }] }; } });
        const people = id && pick[0] ? [{ id: 0, name: auth.getUser(0).name }, ...auth.listUsers().filter((x) => x.active && canWs(x, pick[0].ws.id)).map((x) => ({ id: x.id, name: x.name }))] : [];
        const fee = id && pick[0] && u.role === 'owner' && billing ? billing.planOf(pick[0].row.id) || null : null;
        return json(res, 200, { clients: cl, agency: u.role === 'owner' ? agencyChecks(req) : [], owner: u.role === 'owner', people, industries: INDUSTRIES, fee,
          summary: { ok: cl.filter((c) => c.level === 'ok').length, warn: cl.filter((c) => c.level === 'warn').length, bad: cl.filter((c) => c.level === 'bad').length } }), true;
      }
      // Chọn người phụ trách mặc định (giao việc tự động) cho 1 khách
      const mo = /^\/api\/status\/(\d+)\/owner$/.exec(p);
      if (mo && req.method === 'POST') {
        if (u.role !== 'owner') throw new Error('Chỉ chủ agency chọn người phụ trách');
        const e = list.find((x) => x.row.id === Number(mo[1]));
        if (!e) throw new Error('Không tìm thấy khách hàng');
        const b = await readBody(req), assign = { ...tasks.config().assign };
        if (b.user === '' || b.user == null) delete assign[e.ws.id]; else assign[e.ws.id] = Number(b.user);
        tasks.saveConfig({ assign });
        return json(res, 200, { ok: true }), true;
      }
      // Nhóm Telegram theo dự án: xem dự án nào đang gửi chung, chuyển sang nhóm riêng bằng 1 lần chọn
      if (p === '/api/status/tg' && req.method === 'GET') return json(res, 200, { ...tgMap(list), owner: u.role === 'owner' }), true;
      const ma = /^\/api\/status\/tg\/(token|scan|group|dm|dm-test|dm-remove|test)$/.exec(p);
      if (ma && req.method === 'POST') {
        if (u.role !== 'owner') throw new Error('Chỉ chủ agency cài Telegram của Agency');
        const message = await agencyTg(ma[1], await readBody(req), list);
        return json(res, 200, { ok: true, message, ...tgMap(list), owner: true }), true;
      }
      const mc = /^\/api\/status\/(\d+)\/tg-chat$/.exec(p);
      if (mc && req.method === 'POST') {
        const e = list.find((x) => x.row.id === Number(mc[1]));
        if (!e) throw new Error('Không tìm thấy khách hàng');
        const b = await readBody(req);
        const r = await assignChat(e, String(b.chatId || ''), list);
        return json(res, 200, { ok: true, message: r, ...tgMap(list), owner: u.role === 'owner' }), true;
      }
      const m = /^\/api\/status\/(\d+)\/tg-test$/.exec(p);
      if (m && req.method === 'POST') {
        const e = list.find((x) => x.row.id === Number(m[1]));
        if (!e) throw new Error('Không tìm thấy khách hàng');
        if (!e.ws.telegram.enabled()) throw new Error('Khách này chưa kết nối Telegram');
        await e.ws.run(() => e.ws.telegram.send(`✅ <b>Kiểm tra hệ thống</b>\nTin thử từ Ads Guard cho <b>${String(e.row.name).replace(/[<>&]/g, '')}</b> — Telegram hoạt động bình thường.`));
        return json(res, 200, { ok: true, message: 'Đã gửi tin thử — xem trong nhóm Telegram' }), true;
      }
    } catch (e) { return json(res, 400, { error: e.message }), true; }
    return json(res, 404, { error: 'not found' }), true;
  }

  function tgStatus(e) { return e.ws.run(() => e.ws.telegram.status()); }
  const rootOf = (list) => list.find((e) => !e.row.slug) || clients.all().find((e) => !e.row.slug && e.ws);
  function tgMap(list) {
    const root = rootOf(list), A = root ? root.ws.run(() => root.ws.telegram.agencyStatus()) : { hasToken: false, bot: '', group: null, dm: { title: '', link: '' } };
    const chats = new Map();
    const add = (id, title) => { if (id && !chats.has(String(id))) chats.set(String(id), { id: String(id), title: title || String(id) }); };
    if (A.group) add(A.group.id, A.group.title);
    const projects = list.map((e) => {
      const s = tgStatus(e), own = !s.chatInherited;
      if (own) add(s.chatId, s.chatTitle);
      for (const g of s.routes || []) if (!g.viewer) add(g.id, g.title);
      return { id: e.row.id, name: e.row.name, main: e.row.id === clients.mainId?.(), chatId: own ? String(s.chatId || '') : '', title: s.chatTitle || '', inherited: !own, dm: !!s.chatDm, extra: (s.routes || []).length, settings: `${e.ws.prefix}/settings#sec-telegram` };
    });
    root?.ws.telegram.rememberChats([...chats.values()]); // nhóm đang dùng → nhớ lại, bỏ chọn rồi vẫn chọn lại được
    for (const c of root?.ws.telegram.knownChats() || []) add(c.id, c.title);
    const dmId = root?.ws.settings.get('_tgDmId');
    return { bot: A.bot, hasToken: A.hasToken, buttons: A.buttons, agency: A.group, dm: A.dm.title, dmLink: A.dm.link, common: A.group, chats: [...chats.values()].filter((c) => c.id !== String(dmId || '')), projects };
  }
  async function assignChat(e, chatId, list) {
    const ws = e.ws, s = tgStatus(e);
    if (!s.hasToken) throw new Error('Chưa kết nối bot Telegram — vào 👔 Điều hành → Telegram Agency');
    if (!chatId) {
      ws.settings.set({ 'telegram.chatId': '', _tgChatTitle: null });
      const n = tgStatus(e);
      return `${e.row.name}: ${n.chatDm ? 'gửi vào chat riêng của Agency' : n.chatId ? 'dùng nhóm chung của Agency' : 'chưa có nơi nhận tin (chọn nhóm chung hoặc chat riêng cho Agency)'}`;
    }
    const chat = tgMap(list).chats.find((c) => c.id === chatId);
    if (!chat) throw new Error('Không thấy nhóm này — thêm bot vào nhóm và gõ /start@tên_bot trong nhóm trước');
    const prev = s.chatInherited ? null : { id: String(s.chatId || ''), title: s.chatTitle || '' };
    ws.settings.set({ 'telegram.chatId': chat.id, _tgChatTitle: chat.title });
    try {
      await ws.run(() => ws.telegram.send(`✅ Nhóm này sẽ nhận thông báo của <b>${String(e.row.name).replace(/[<>&]/g, '')}</b>.`));
    } catch (err) {
      ws.settings.set(prev ? { 'telegram.chatId': prev.id, _tgChatTitle: prev.title } : { 'telegram.chatId': '', _tgChatTitle: null });
      throw new Error(`Không gửi được vào "${chat.title}": ${err.message}`);
    }
    ws.telegram.removeRoute(chat.id);
    return `${e.row.name} → "${chat.title}" (đã gửi tin xác nhận vào nhóm)`;
  }
  // 📨 Telegram Agency (trang Điều hành, chỉ chủ agency): bot, nhóm chung, chat riêng
  async function agencyTg(act, b, list) {
    const root = rootOf(list);
    if (!root) throw new Error('Không thấy hệ thống gốc');
    const T = root.ws.telegram, run = (fn) => root.ws.run(fn);
    if (act === 'token') {
      const t = String(b.token || '').trim();
      if (!t) { root.ws.settings.set({ 'telegram.botToken': '', _tgBotUsername: '', _tgWebhook: '', _tgDmId: null, _tgDmTitle: null }); return 'Đã ngắt bot Telegram'; }
      if (!/^\d+:[\w-]{30,}$/.test(t)) throw new Error('Token không đúng dạng. Token từ @BotFather có dạng 123456789:ABC…');
      const u = await run(() => T.connectBot(t));
      await run(() => T.setupWebhook()).catch(() => {});
      return `Đã kết nối bot @${u}`;
    }
    if (!T.agencyStatus().hasToken) throw new Error('Chưa kết nối bot — dán token ở bước 1');
    if (act === 'scan') { const c = await run(() => T.findChat()); return `Đã thấy "${c.title}" — chọn ở danh sách`; }
    if (act === 'group') {
      const id = String(b.chatId || '');
      const chat = id ? tgMap(list).chats.find((c) => c.id === id) : null;
      if (id && !chat) throw new Error('Không thấy nhóm này — thêm bot vào nhóm, gõ /start@tên_bot trong nhóm rồi bấm "Tìm nhóm vừa nhắn"');
      await run(() => T.setAgencyGroup(chat));
      return chat ? `Nhóm chung của Agency: "${chat.title}" (đã gửi tin xác nhận)` : 'Đã bỏ nhóm chung của Agency';
    }
    if (act === 'dm') { run(() => T.dmLink({ renew: !!b.renew })); return 'Bấm "Mở bot và bấm Start"'; }
    if (act === 'dm-test') { await run(() => T.testDm()); return 'Đã gửi tin thử vào chat riêng'; }
    if (act === 'dm-remove') { T.dropDm(); return 'Đã ngắt chat riêng — dự án chưa có nhóm quay về nhóm chung'; }
    if (act === 'test') { await run(() => T.sendAgency('🧪 <b>Tin thử</b> — tin chung của Agency gửi vào đây.')); return 'Đã gửi tin thử'; }
    throw new Error('Không rõ thao tác');
  }

  return { handle, checkClient, agencyChecks };
}
