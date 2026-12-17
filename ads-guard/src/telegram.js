// Cảnh báo & báo cáo qua Telegram, duyệt chặn IP bằng nút bấm ngay trong Telegram.
import { CLICK_KEY, FLAG_JOIN } from './fraud.js';
import crypto from 'node:crypto';
import { safeEqual } from './safeeq.js';
import { config, TG_KINDS } from './config.js';
import { anomalies } from './api.js';
import { wastedTerms } from './terms.js';
import { STATUSES, QUALITY, channelOf } from './leads.js';
import { KIND_LABEL } from './rules.js';

const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const money = (v) => `${Math.round(v || 0).toLocaleString('vi-VN')} ₫`;
const vnDate = (ms = Date.now()) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const vnHour = (ms = Date.now()) => new Date(ms + 7 * 3600_000).getUTCHours();
const KIND_NAMES = { fraud: 'click ảo', leads: 'lead', reports: 'báo cáo', optimize: 'tối ưu', tracking: 'website & đo lường' };
const CHAT_UPDATES = ['message', 'my_chat_member', 'channel_post'];
// Lấy nhóm / chat từ 1 cập nhật Telegram (bỏ qua lúc bot bị xoá khỏi nhóm)
function chatOf(u) {
  const m = u.message || u.channel_post || u.my_chat_member;
  if (!m?.chat?.id) return null;
  if (u.my_chat_member && ['left', 'kicked'].includes(u.my_chat_member.new_chat_member?.status)) return null;
  const c = m.chat;
  return { id: c.id, type: c.type, title: c.title || [c.first_name, c.last_name].filter(Boolean).join(' ') || c.username || String(c.id), at: Date.now() };
}

// tag: tiền tố nút bấm để biết thuộc khách hàng nào ("12~"); prefix: đường dẫn dashboard của khách ("/c/ten-khach")
// Ai bấm nút duyệt trên Telegram → vai trò trong app (server gắn: khớp ô Telegram của nhân viên với @username hoặc id).
// Dùng cho ma trận duyệt ngân sách (src/approvals.js); không khớp được thì đề xuất có cấp duyệt không duyệt được qua Telegram.
let actorOf = () => null;
export const setTelegramActorResolver = (fn) => { actorOf = typeof fn === 'function' ? fn : () => null; };

export function makeTelegram({ db, settings, actions, leads, tag = '', prefix = '', label = '' }) {
  const enabled = () => !!(config.telegram.botToken && config.telegram.chatId);
  let rules = null; // quy tắc tự động (gắn sau)
  let sales = null; // đội sale (gắn sau)
  let contacts = null; // hộp liên hệ bấm gọi / Zalo (convcheck.js, gắn sau)

  async function call(method, body, token = config.telegram.botToken, retry = true) {
    let res;
    try {
      res = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(15_000) });
    } catch (e) { throw new Error('Không kết nối được tới Telegram: ' + (e?.name === 'TimeoutError' ? 'quá 15 giây không trả lời' : e.message)); }
    const j = await res.json().catch(() => ({}));
    if (!j.ok) {
      // Nhóm thường được Telegram nâng cấp thành siêu nhóm (thêm quản trị viên, bật lịch sử chat, quá 200 người…) → đổi mã nhóm.
      // Tự chuyển sang mã mới rồi gửi lại, không để mất cảnh báo.
      const mig = j.parameters?.migrate_to_chat_id;
      if (mig && retry && body?.chat_id != null) {
        const id = String(body.chat_id), rs = routes(), r = rs.find((x) => x.id === id);
        if (migrateChat(id, mig)) return call(method, { ...body, chat_id: mig }, token, false);
        if (r) { r.id = String(mig); saveRoutes(rs); return call(method, { ...body, chat_id: mig }, token, false); }
      }
      if (res.status === 401 || res.status === 404) throw new Error('Bot token không đúng. Kiểm tra lại token từ @BotFather.');
      if (res.status === 403) throw new Error('Bot bị chặn hoặc chưa được thêm vào nhóm. Mở bot và bấm Start (hoặc thêm bot vào nhóm).');
      if (/chat not found/i.test(j.description || '')) throw new Error('Không tìm thấy nhóm / chat nhận tin: bot đã bị xoá khỏi nhóm hoặc nhóm đã bị xoá. Thêm lại bot vào nhóm rồi bấm "Lấy Chat tự động".');
      if (res.status === 429) throw new Error(`Gửi quá nhanh, Telegram yêu cầu chờ ${j.parameters?.retry_after || 30} giây.`);
      throw new Error(`Telegram báo lỗi: ${j.description || res.status}`);
    }
    return j.result;
  }
  // Ghi mã nhóm mới vào đúng nơi: nhóm chung của Agency (mọi dự án dùng chung cùng đổi theo) và/hoặc nhóm riêng của dự án
  function migrateChat(oldId, newId) {
    let hit = false;
    if (String(rootS.get('_tgAgencyChat') || '') === oldId) { rootS.set({ _tgAgencyChat: String(newId) }); hit = true; }
    if (settings.get('_tgChatInherited') !== '1' && String(config.telegram.chatId) === oldId) { settings.set({ 'telegram.chatId': String(newId) }); hit = true; }
    if (hit) { settings.set({ _tgMigratedAt: String(Date.now()) }); console.log('[telegram] nhóm đã nâng cấp thành siêu nhóm → mã mới', newId); }
    return hit;
  }

  // ---- Telegram của Agency (👔 Điều hành): nhóm chung nhận tin cấp agency; chat riêng nhận tin dự án chưa có nhóm ----
  const rootS = settings.parent || settings;
  const agencyChat = () => String(rootS.get('_tgAgencyChat') || rootS.get('_tgDmId') || '');
  const agencyEnabled = () => !!(config.telegram.botToken && agencyChat());
  // Tin cấp agency (bản tin điều hành, công nợ, sao lưu, MCC…): không ghi tên dự án ở đầu
  async function sendAgency(text, extra = {}) {
    if (!agencyEnabled()) throw new Error('Chưa cài Telegram cho Agency (👔 Điều hành → Telegram Agency)');
    return call('sendMessage', { chat_id: agencyChat(), text, parse_mode: 'HTML', disable_web_page_preview: true, ...extra });
  }
  function agencyStatus() {
    const code = rootS.get('_tgDmCode'), bot = rootS.get('_tgBotUsername') || '';
    return {
      hasToken: !!config.telegram.botToken, bot, buttons: !!rootS.get('_tgWebhook'),
      group: rootS.get('_tgAgencyChat') ? { id: String(rootS.get('_tgAgencyChat')), title: rootS.get('_tgAgencyTitle') || String(rootS.get('_tgAgencyChat')) } : null,
      dm: { title: rootS.get('_tgDmId') ? rootS.get('_tgDmTitle') || 'Chat riêng' : '', link: code && bot ? `https://t.me/${bot}?start=${code}` : '' },
    };
  }
  // Chọn nhóm chung của Agency; gửi tin xác nhận, gửi lỗi thì giữ nhóm cũ
  async function setAgencyGroup(chat) {
    const prev = { _tgAgencyChat: rootS.get('_tgAgencyChat') || null, _tgAgencyTitle: rootS.get('_tgAgencyTitle') || null };
    if (!chat) { rootS.set({ _tgAgencyChat: null, _tgAgencyTitle: null }); return; }
    rootS.set({ _tgAgencyChat: String(chat.id), _tgAgencyTitle: chat.title || String(chat.id) });
    try { await sendAgency('✅ Nhóm này là <b>nhóm chung của Agency</b>: nhận bản tin điều hành, công nợ, sao lưu' + (rootS.get('_tgDmId') ? '.' : ' và tin của các dự án chưa có nhóm riêng.')); }
    catch (e) { rootS.set(prev); throw new Error(`Không gửi được vào "${chat.title}": ${e.message}`); }
  }

  // ---- 🔍 Kiểm tra kết nối: hỏi thẳng Telegram, báo đúng nguyên nhân + tự sửa được thì sửa ----
  async function diagnose(now = Date.now()) {
    const checks = [];
    const add = (level, title, detail = '', fix = '') => checks.push({ level, title, detail, ...(fix ? { fix } : {}) });
    const done = () => ({ checks, ok: !checks.some((c) => c.level === 'bad'), status: status() });
    if (!config.telegram.botToken) { add('bad', 'Chưa có bot token', 'Làm bước 1: lấy token từ @BotFather rồi bấm Lưu token.'); return done(); }
    let me;
    try { me = await call('getMe', {}); add('ok', `Bot @${me.username} đang hoạt động`, 'Token còn đúng.'); }
    catch (e) { add('bad', 'Bot token không dùng được', `${e.message} Nếu đã đổi token ở @BotFather (lệnh /revoke) thì dán token mới ở bước 1.`); return done(); }
    if (me.username && me.username !== settings.get('_tgBotUsername')) settings.set({ _tgBotUsername: me.username });
    // Nhóm nhận tin
    const before = String(config.telegram.chatId || '');
    if (!before) add('bad', 'Chưa chọn nhóm / chat nhận tin', `Chat riêng: mở bot, bấm Start. Nhóm: thêm bot vào nhóm rồi gõ /start@${settings.get('_tgBotUsername') || 'tên_bot'} trong nhóm. Sau đó bấm "Lấy Chat tự động".`);
    else {
      let chat = null;
      try { chat = await call('getChat', { chat_id: before }); }
      catch (e) { add('bad', 'Bot không vào được nhóm nhận tin', e.message); }
      if (String(config.telegram.chatId) !== before) add('warn', 'Nhóm đã được Telegram nâng cấp thành siêu nhóm — đã tự chuyển sang mã nhóm mới', `Mã cũ ${before} → mã mới ${config.telegram.chatId}. Tin báo từ giờ gửi bình thường.`);
      if (chat) {
        const title = chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(' ') || chat.username || String(chat.id);
        const own = settings.get('_tgChatInherited') !== '1' && settings.get('_tgChatDm') !== '1';
        if (own && title !== settings.get('_tgChatTitle')) settings.set({ _tgChatTitle: title });
        let member = null;
        if (chat.type !== 'private') { try { member = await call('getChatMember', { chat_id: config.telegram.chatId, user_id: me.id }); } catch { /* bỏ qua */ } }
        if (member && (member.status === 'left' || member.status === 'kicked')) add('bad', `Bot đã bị xoá khỏi nhóm "${title}"`, 'Thêm lại bot vào nhóm, gửi 1 tin trong nhóm rồi bấm "Lấy Chat tự động".');
        else if (member && member.status === 'restricted' && member.can_send_messages === false) add('bad', `Bot bị cấm gửi tin trong nhóm "${title}"`, 'Vào cài đặt nhóm → Quyền thành viên → cho bot quyền gửi tin.');
        else if (chat.type === 'channel' && member && member.status !== 'administrator' && member.status !== 'creator') add('bad', `Bot chưa là quản trị viên kênh "${title}"`, 'Kênh chỉ nhận tin từ quản trị viên — thêm bot làm quản trị viên.');
        else add('ok', `Gửi tin vào ${chat.type === 'private' ? 'chat riêng' : chat.type === 'channel' ? 'kênh' : 'nhóm'} "${title}"`, settings.get('_tgChatDm') === '1' ? (settings.parent ? 'Dự án này chưa có nhóm riêng → gửi vào chat riêng của Agency.' : 'Chưa chọn nhóm → gửi vào chat riêng của Agency.') : settings.get('_tgChatInherited') === '1' ? 'Dự án này dùng nhóm chung của agency.' : '');
      }
    }
    // Nhóm khác của dự án (mỗi nhóm nhận một số loại thông báo)
    for (const r of routes()) {
      const kinds = r.kinds.length ? r.kinds.map((k) => KIND_NAMES[k]).join(', ') : 'chưa chọn loại nào — nhóm này sẽ không nhận tin';
      try {
        const chat = await call('getChat', { chat_id: r.id });
        const member = chat.type !== 'private' ? await call('getChatMember', { chat_id: r.id, user_id: me.id }).catch(() => null) : null;
        if (member && ['left', 'kicked'].includes(member.status)) add('bad', `Bot đã bị xoá khỏi nhóm "${r.title}"`, 'Thêm lại bot vào nhóm, hoặc xoá nhóm này khỏi danh sách.');
        else add(r.kinds.length ? 'ok' : 'warn', `Nhóm khác: "${chat.title || r.title}"`, `Nhận: ${kinds}`);
      } catch (e) { add('bad', `Không gửi được vào nhóm "${r.title}"`, e.message); }
    }
    // Nút bấm (Chặn / Duyệt) trong Telegram: Telegram gọi về Ads Guard qua webhook
    const base = settings.get('_publicUrl') || '', want = base ? `${base}/tg/webhook` : '';
    let wh = null;
    try { wh = await call('getWebhookInfo', {}); } catch (e) { add('warn', 'Không đọc được thông tin nút bấm', e.message); }
    if (wh) {
      const when = (t) => new Date(t * 1000 + 7 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');
      if (!base.startsWith('https://')) add('warn', 'Nút bấm trong Telegram chưa dùng được', 'Ads Guard chưa có địa chỉ https công khai. Mở trang Cài đặt bằng tên miền https một lần để hệ thống ghi nhận.');
      else if (!wh.url) add('warn', 'Nút bấm (Chặn / Duyệt) trong Telegram đang tắt', 'Tin vẫn gửi được nhưng bấm nút không có tác dụng. Bấm "Nối lại nút bấm".', 'webhook');
      else if (wh.url !== want) add('bad', 'Nút bấm trong Telegram đang gửi về địa chỉ khác', `Telegram đang gọi ${wh.url}, đúng ra là ${want}. Thường do đổi tên miền / dịch vụ Railway, hoặc một phần mềm khác đang dùng chung bot này (nên tạo bot riêng cho Ads Guard). Bấm "Nối lại nút bấm".`, 'webhook');
      else if (wh.last_error_date && now / 1000 - wh.last_error_date < 86400) add('warn', 'Telegram báo lỗi khi gọi nút bấm trong 24 giờ qua', `${wh.last_error_message || 'lỗi không rõ'} (lúc ${when(wh.last_error_date)})${wh.pending_update_count ? ` · ${wh.pending_update_count} lượt bấm đang chờ` : ''}. Nếu lỗi vẫn lặp lại sau khi bấm "Nối lại nút bấm", kiểm tra máy chủ Railway có đang chạy không.`, 'webhook');
      else if (Array.isArray(wh.allowed_updates) && !wh.allowed_updates.includes('message')) add('warn', 'Cài đặt nút bấm đã cũ', 'Bot chưa nhận được tin nhắn để tự lấy nhóm. Bấm "Nối lại nút bấm" để cập nhật.', 'webhook');
      else add('ok', 'Nút bấm trong Telegram hoạt động', want);
    }
    return done();
  }
  async function fixWebhook() {
    if (!(settings.get('_publicUrl') || '').startsWith('https://')) throw new Error('Cần địa chỉ https: mở trang Cài đặt bằng tên miền https rồi thử lại.');
    await setupWebhook();
    return diagnose();
  }

  // Nhiều khách hàng dùng chung 1 nhóm Telegram → mỗi tin ghi rõ tên khách
  const lbl = () => (typeof label === 'function' ? label() : label);
  const sendTo = (chatId, text, extra = {}) => call('sendMessage', { chat_id: chatId, text: lbl() ? `🏷 <b>${esc(lbl())}</b>\n${text}` : text, parse_mode: 'HTML', disable_web_page_preview: true, ...extra });
  const send = (text, extra = {}) => sendTo(config.telegram.chatId, text, extra);
  const dashUrl = () => { const u = settings.get('_publicUrl'); return u ? u + prefix : ''; };
  // Chọn loại thông báo theo dự án: loại bị tắt thì bỏ qua (không dồn lại gửi sau)
  const muted = (kind) => !!kind && !!config.telegram.mute?.has(kind);
  // Nhóm chính theo "loại thông báo"; các nhóm khác của dự án nhận đúng loại đã chọn (lỗi ở nhóm phụ không làm hỏng nhóm chính)
  const sendAs = (kind) => async (text, extra) => {
    const main = String(config.telegram.chatId || '');
    const r = muted(kind) || !main ? null : await send(text, extra);
    for (const g of routes()) {
      if (g.id !== main && g.kinds.includes(kind)) {
        const { reply_markup: _rm, ...plain } = extra || {}; // khách nhận tin qua link: chỉ xem, không có nút Chặn / Duyệt
        await sendTo(g.id, text, g.viewer ? plain : extra).catch((e) => console.error('[telegram] nhóm', g.title, e.message));
      }
    }
    return r;
  };

  // ---- Nhiều nhóm cho 1 dự án ----
  function routes() {
    try { const r = JSON.parse(settings.get('_tgRoutes') || '[]'); return Array.isArray(r) ? r.filter((x) => x && x.id).map((x) => ({ id: String(x.id), title: String(x.title || x.id), kinds: (x.kinds || []).filter((k) => TG_KINDS.includes(k)), ...(x.viewer ? { viewer: true } : {}) })) : []; }
    catch { return []; }
  }
  function saveRoutes(rs) { settings.set({ _tgRoutes: rs.length ? JSON.stringify(rs) : null }); }
  const chatAllowed = (id) => id != null && (String(id) === String(config.telegram.chatId) || routes().some((g) => g.id === String(id) && !g.viewer));
  async function addRoute() {
    const chat = await findChat();
    const id = String(chat.id);
    if (id === String(config.telegram.chatId)) throw new Error(`"${chat.title}" đang là nhóm chính của dự án. Gõ /start@${settings.get('_tgBotUsername') || 'tên_bot'} trong nhóm MỚI rồi bấm lại.`);
    const rs = routes();
    if (rs.some((g) => g.id === id)) throw new Error(`Nhóm "${chat.title}" đã có trong danh sách. Muốn thêm nhóm khác: gõ /start@${settings.get('_tgBotUsername') || 'tên_bot'} trong nhóm mới rồi bấm lại.`);
    if (rs.length >= 10) throw new Error('Tối đa 10 nhóm khác cho 1 dự án.');
    rs.push({ id, title: chat.title, kinds: ['leads'] });
    saveRoutes(rs);
    await sendTo(id, '✅ Đã thêm nhóm này vào Ads Guard. Mặc định nhận <b>lead mới</b>; đổi loại thông báo ở Kết nối → Telegram.').catch(() => {});
    return chat.title;
  }
  // ---- Link cho khách tự nhận tin (không cần nhóm): t.me/<bot>?start=<mã> → khách bấm Start là nhận tin của dự án ----
  const wsId = tag ? Number(tag.slice(0, -1)) : 0;
  const inviteKinds = () => { const k = String(settings.get('_tgInviteKinds') || 'leads,reports').split(',').filter((x) => TG_KINDS.includes(x)); return k.length ? k : ['leads', 'reports']; };
  const inviteMap = () => { try { return JSON.parse(settings.get('_tgInvites') || '{}') || {}; } catch { return {}; } };
  function inviteLink() {
    const code = settings.get('_tgInvite'), bot = settings.get('_tgBotUsername');
    return code && bot ? `https://t.me/${bot}?start=${code}` : '';
  }
  function invite({ kinds, renew = false } = {}) {
    if (!config.telegram.botToken || !settings.get('_tgBotUsername')) throw new Error('Chưa kết nối bot Telegram');
    if (kinds !== undefined) {
      if (!Array.isArray(kinds) || !kinds.length || kinds.some((k) => !TG_KINDS.includes(k))) throw new Error('Chọn ít nhất 1 loại thông báo');
      settings.set({ _tgInviteKinds: [...new Set(kinds)].join(',') });
    }
    let code = settings.get('_tgInvite');
    if (!code || renew) {
      const map = inviteMap();
      if (code) delete map[code];
      code = crypto.randomBytes(12).toString('base64url');
      map[code] = wsId;
      settings.set({ _tgInvite: code, _tgInvites: JSON.stringify(map) });
    }
    return { link: inviteLink(), kinds: inviteKinds() };
  }
  // Khách bấm Start với mã đúng → thêm chat của khách vào danh sách nhận tin (chỉ xem)
  async function joinByInvite(code, chat) {
    if (!code || code !== settings.get('_tgInvite')) return false;
    const id = String(chat.id), rs = routes(), kinds = inviteKinds();
    const name = lbl() || 'dự án';
    if (id !== String(config.telegram.chatId) && !rs.some((g) => g.id === id)) {
      if (rs.length >= 20) { await sendTo(id, 'Dự án này đã đủ số người nhận tin. Liên hệ đơn vị quản lý quảng cáo để được thêm.').catch(() => {}); return true; }
      rs.push({ id, title: chat.title, kinds, viewer: true });
      saveRoutes(rs);
    }
    const names = (rs.find((g) => g.id === id)?.kinds || kinds).map((k) => KIND_NAMES[k]).join(', ');
    await call('sendMessage', { chat_id: id, parse_mode: 'HTML', text: `✅ Bạn sẽ nhận thông báo của <b>${esc(name)}</b> tại đây: ${esc(names)}.\nGõ /stop để ngừng nhận.` }).catch(() => {});
    return true;
  }
  // ---- Chat riêng của Agency: người phụ trách bấm Start với bot 1 lần → dự án chưa có nhóm riêng gửi vào đây ----
  function dmLink({ renew = false } = {}) {
    if (!config.telegram.botToken || !settings.get('_tgBotUsername')) throw new Error('Chưa kết nối bot Telegram');
    let code = rootS.get('_tgDmCode');
    if (!code || renew) { code = 'dm' + crypto.randomBytes(12).toString('base64url'); rootS.set({ _tgDmCode: code }); }
    return `https://t.me/${settings.get('_tgBotUsername')}?start=${code}`;
  }
  async function joinDm(code, chat) {
    if (!code || code !== rootS.get('_tgDmCode')) return false;
    if (chat.type && chat.type !== 'private') { await sendTo(chat.id, 'Link này dùng trong chat riêng với bot: mở @' + (settings.get('_tgBotUsername') || 'bot') + ' rồi bấm Start.').catch(() => {}); return true; }
    rootS.set({ _tgDmId: String(chat.id), _tgDmTitle: chat.title || 'Chat riêng' });
    await call('sendMessage', { chat_id: chat.id, parse_mode: 'HTML', text: `✅ Đã kết nối chat riêng của Agency.\nDự án nào <b>chưa có nhóm Telegram riêng</b> sẽ gửi thông báo vào đây (mỗi tin ghi tên dự án ở đầu).${rootS.get('_tgAgencyChat') ? '' : '\nTin chung của Agency cũng gửi vào đây cho tới khi chọn nhóm chung.'}\nGõ /stop để ngừng.` }).catch(() => {});
    return true;
  }
  const dropDm = () => rootS.set({ _tgDmId: null, _tgDmTitle: null });
  // /stop hoặc chặn bot trong chat riêng của agency → ngừng gửi vào đó (dự án quay về nhóm chung)
  function leaveDm(chatId) {
    if (!rootS.get('_tgDmId') || String(rootS.get('_tgDmId')) !== String(chatId)) return 0;
    dropDm();
    return 1;
  }
  async function testDm() {
    const id = rootS.get('_tgDmId');
    if (!id) throw new Error('Chưa kết nối chat riêng');
    await call('sendMessage', { chat_id: id, parse_mode: 'HTML', text: '🧪 <b>Tin thử</b> — dự án chưa có nhóm riêng sẽ gửi thông báo vào chat này.' });
  }

  function setRoute(id, kinds) {
    const rs = routes(), g = rs.find((x) => x.id === String(id));
    if (!g) throw new Error('Không thấy nhóm này');
    if (!Array.isArray(kinds) || kinds.some((k) => !TG_KINDS.includes(k))) throw new Error('Loại thông báo không hợp lệ');
    g.kinds = [...new Set(kinds)];
    saveRoutes(rs);
  }
  function removeRoute(id) { saveRoutes(routes().filter((x) => x.id !== String(id))); }
  async function testRoute(id) {
    const g = routes().find((x) => x.id === String(id));
    if (!g) throw new Error('Không thấy nhóm này');
    await sendTo(g.id, `🧪 <b>Tin thử</b> — nhóm này nhận: ${g.kinds.length ? g.kinds.map((k) => KIND_NAMES[k]).join(', ') : 'chưa chọn loại nào'}.`);
  }

  // ---- Cài đặt ----
  async function connectBot(token) {
    const me = await call('getMe', {}, token);
    const same = me.username && me.username === settings.get('_tgBotUsername'); // lưu lại token của cùng bot → giữ nhóm đã chọn
    settings.set({ 'telegram.botToken': token, _tgBotUsername: me.username, ...(same ? {} : { 'telegram.chatId': '', _tgLastChat: null, _tgDmId: null, _tgDmTitle: null, _tgAgencyChat: null, _tgAgencyTitle: null }) });
    return me.username;
  }

  // Danh sách nhóm / chat bot đã thấy (để chọn nhóm cho từng dự án mà không phải /start lại) — lưu ở website chính
  function knownChats() { try { const r = JSON.parse(settings.get('_tgChats') || '[]'); return Array.isArray(r) ? r : []; } catch { return []; } }
  function rememberChats(list) {
    const cur = knownChats();
    let changed = false;
    for (const c of list) {
      if (!c?.id) continue;
      const i = cur.findIndex((x) => String(x.id) === String(c.id));
      if (i < 0) { cur.unshift({ id: String(c.id), title: c.title || String(c.id) }); changed = true; }
      else if (c.title && cur[i].title !== c.title) { cur[i].title = c.title; changed = true; }
    }
    if (changed) settings.set({ _tgChats: JSON.stringify(cur.slice(0, 50)) });
  }
  function forgetChat(id) {
    const cur = knownChats(), next = cur.filter((x) => String(x.id) !== String(id));
    if (next.length !== cur.length) settings.set({ _tgChats: JSON.stringify(next) });
  }

  // Tin nhắn mới nhất bot nhận qua webhook (khi nút bấm đang bật, getUpdates không đọc được)
  const lastChat = () => { try { const c = JSON.parse(settings.get('_tgLastChat') || 'null'); return c && Date.now() - c.at < 7 * 86400_000 ? c : null; } catch { return null; } };
  async function findChat() {
    const saved = lastChat();
    await call('deleteWebhook', {});
    // allowed_updates phải ghi rõ: nếu bỏ trống, Telegram dùng lại bộ lọc cũ của webhook (chỉ lượt bấm nút) → không thấy tin nhắn
    const ups = await call('getUpdates', { limit: 100, timeout: 0, allowed_updates: CHAT_UPDATES });
    const seen = ups.map(chatOf).filter(Boolean);
    rememberChats(seen);
    const m = seen.reverse()[0];
    const chat = m || saved;
    if (!chat) {
      await setupWebhook().catch(() => {}); // bật lại nút bấm; từ giờ webhook cũng ghi nhận tin nhắn mới
      throw new Error(`Chưa thấy tin nhắn nào gửi tới bot. Chat riêng: mở bot, bấm Start hoặc gửi 1 tin. Nhóm: gõ /start@${settings.get('_tgBotUsername') || 'tên_bot'} trong nhóm (bot không đọc được tin thường trong nhóm), hoặc xoá bot khỏi nhóm rồi thêm lại. Sau đó bấm lại nút này.`);
    }
    await setupWebhook();
    return chat;
  }
  async function detectChat() {
    const chat = await findChat();
    settings.set({ 'telegram.chatId': String(chat.id), _tgChatTitle: chat.title });
    removeRoute(chat.id); // nhóm vừa chọn làm nhóm chính thì không gửi trùng ở danh sách nhóm khác
    return chat.title;
  }

  async function setupWebhook() {
    const base = settings.get('_publicUrl') || '';
    if (!base.startsWith('https://')) return false; // Telegram chỉ gọi được địa chỉ https
    let secret = settings.get('_tgSecret');
    if (!secret) { secret = crypto.randomBytes(24).toString('hex'); settings.set({ _tgSecret: secret }); }
    await call('setWebhook', { url: `${base}/tg/webhook`, secret_token: secret, allowed_updates: ['callback_query', ...CHAT_UPDATES] });
    settings.set({ _tgWebhook: base });
    return true;
  }

  function status() {
    return {
      hasToken: !!config.telegram.botToken, botUsername: settings.get('_tgBotUsername') || '',
      chatId: config.telegram.chatId, chatTitle: settings.get('_tgChatTitle') || '', chatInherited: settings.get('_tgChatInherited') === '1', chatDm: settings.get('_tgChatDm') === '1',
      dailyHour: config.telegram.dailyHour, mute: [...(config.telegram.mute || [])], routes: routes(), invite: inviteLink(), inviteKinds: inviteKinds(),
      buttons: !!settings.get('_tgWebhook'), enabled: enabled(), leadAlerts: config.leadAlerts,
    };
  }

  // ---- Nhận bấm nút từ Telegram ----
  // route(id) → hàm xử lý nút của khách hàng id (nút có tiền tố "id~")
  async function handleWebhook(req, res, route = null, people = null) {
    const ok = () => { res.writeHead(200); res.end('ok'); };
    const secret = settings.get('_tgSecret');
    const got = String(req.headers['x-telegram-bot-api-secret-token'] || '');
    if (!secret || !safeEqual(got, secret)) { res.writeHead(403); return res.end(); }
    let body = ''; for await (const c of req) { body += c; if (body.length > 100_000) break; }
    let u; try { u = JSON.parse(body); } catch { return ok(); }
    const q = u.callback_query;
    // Khách nhận tin qua link: "/start <mã>" → đăng ký; "/stop" hoặc chặn bot → ngừng gửi
    const txt = String(u.message?.text || '').trim(), pchat = u.message?.chat;
    const st = /^\/start(?:@\w+)?\s+([A-Za-z0-9_-]{8,64})$/.exec(txt);
    if (st && pchat && people) { await people.join(st[1], chatOf(u)).catch((e) => console.error('[telegram] link', e.message)); return ok(); }
    if (/^\/stop(?:@\w+)?$/.test(txt) && pchat && people) {
      const n = await people.leave(String(pchat.id)).catch(() => 0);
      await call('sendMessage', { chat_id: pchat.id, text: n ? '🛑 Đã ngừng gửi thông báo vào đây.' : 'Chat này không nhận thông báo nào.' }).catch(() => {});
      return ok();
    }
    if (u.my_chat_member?.chat?.type === 'private' && ['left', 'kicked'].includes(u.my_chat_member.new_chat_member?.status) && people) await people.leave(String(u.my_chat_member.chat.id)).catch(() => {});
    if (!q) { // tin nhắn thường: chỉ ghi nhận nhóm gần nhất cho "Lấy Chat tự động" (nhóm đông tin → ghi tối đa 1 lần/phút)
      const c = chatOf(u), old = lastChat();
      if (c && (!old || old.id !== c.id || c.at - old.at > 60_000)) { settings.set({ _tgLastChat: JSON.stringify(c) }); rememberChats([c]); }
      if (u.my_chat_member && ['left', 'kicked'].includes(u.my_chat_member.new_chat_member?.status)) forgetChat(u.my_chat_member.chat?.id);
      return ok();
    }
    const m = /^(\d+)~(.*)$/s.exec(String(q.data || ''));
    if (m && route) {
      const h = route(Number(m[1]));
      if (h) await h(q, m[2]); else await call('answerCallbackQuery', { callback_query_id: q.id, text: 'Khách hàng này không còn trong hệ thống' }).catch(() => {});
      return ok();
    }
    await handleCallback(q, String(q.data || ''));
    return ok();
  }

  async function handleCallback(q, data) {
    const ok = () => {};
    if (!chatAllowed(q.message?.chat?.id)) {
      await call('answerCallbackQuery', { callback_query_id: q.id, text: 'Không có quyền' }).catch(() => {});
      return ok();
    }
    const [act, ip, arg] = data.split('|');
    const who = q.from?.first_name || q.from?.username || '';
    if (act === 'ld' && leads) {
      if (!['contacted', 'junk', 'won', 'lost'].includes(arg)) return ok();
      let text;
      try { const l = leads.update(Number(ip), { status: arg }); text = `Đã chuyển lead #${l.id} sang "${STATUSES[l.status]}"`; }
      catch (e) { text = e.message; }
      await call('answerCallbackQuery', { callback_query_id: q.id, text }).catch(() => {});
      await call('editMessageText', {
        chat_id: q.message.chat.id, message_id: q.message.message_id, parse_mode: 'HTML', disable_web_page_preview: true,
        text: `${q.message.text ? esc(q.message.text) : ''}\n\n${{ junk: '🚫', won: '🤝', lost: '➖' }[arg] || '📞'} <b>${esc(text)}</b>${who ? ` — ${esc(who)}` : ''}${arg === 'won' && dashUrl() ? `\n💰 <a href="${esc(dashUrl())}/leads">Nhập giá trị đơn</a> để tính doanh thu / ROAS` : ''}`,
      }).catch(() => {});
      return ok();
    }
    if (act === 'ct' && contacts) {
      let text;
      try {
        const r = contacts.resolve(Number(ip), { action: arg }, who);
        text = r.handled === 'lead' ? `Đã chuyển thành khách — lead #${r.lead_id}` : r.handled === 'junk' ? 'Đã đánh dấu rác / click ảo' : 'Đã đánh dấu: không phải khách';
      } catch (e) { text = e.message; }
      await call('answerCallbackQuery', { callback_query_id: q.id, text: text.slice(0, 190) }).catch(() => {});
      await call('editMessageText', {
        chat_id: q.message.chat.id, message_id: q.message.message_id, parse_mode: 'HTML', disable_web_page_preview: true,
        text: `${q.message.text ? esc(q.message.text) : ''}\n\n${arg === 'lead' ? '✅' : arg === 'junk' ? '🚫' : '➖'} <b>${esc(text)}</b>${who ? ` — ${esc(who)}` : ''}`,
      }).catch(() => {});
      return ok();
    }
    if (act === 'fu' && sales) {
      const text = sales.followupDone(Number(ip), who);
      await call('answerCallbackQuery', { callback_query_id: q.id, text }).catch(() => {});
      await call('editMessageText', {
        chat_id: q.message.chat.id, message_id: q.message.message_id, parse_mode: 'HTML', disable_web_page_preview: true,
        text: `${q.message.text ? esc(q.message.text) : ''}\n\n📞 <b>${esc(text)}</b>${who ? ` — ${esc(who)}` : ''}`,
      }).catch(() => {});
      return ok();
    }
    if (act === 'ra' && rules) {
      let actor = null; try { actor = actorOf(q.from); } catch { actor = null; }
      const r = await rules.decide(Number(ip), arg === 'ap' ? 'approve' : 'reject', Date.now(), `Telegram${q.from?.first_name ? ' · ' + String(q.from.first_name).slice(0, 40) : ''}${q.from?.id ? ` [${q.from.id}]` : ''}`, actor);
      await call('answerCallbackQuery', { callback_query_id: q.id, text: r.message.slice(0, 190) }).catch(() => {});
      await call('editMessageText', {
        chat_id: q.message.chat.id, message_id: q.message.message_id, parse_mode: 'HTML', disable_web_page_preview: true,
        text: `${q.message.text ? esc(q.message.text) : ''}\n\n${r.ok ? (arg === 'ap' ? '✅' : '➖') : '⚠️'} <b>${esc(r.message)}</b>${who ? ` — ${esc(who)}` : ''}`,
        // Thay đổi lớn mới duyệt bước 1 → giữ nút để người thứ hai duyệt
        ...(r.status === 'pending' ? { reply_markup: { inline_keyboard: [[{ text: '✅ Duyệt bước 2', callback_data: `${tag}ra|${ip}|ap` }, { text: '❌ Bỏ qua', callback_data: `${tag}ra|${ip}|rj` }]] } } : {}),
      }).catch(() => {});
      return ok();
    }
    const map = { ap: 'approve', rj: 'reject' };
    if (map[act] && ip) {
      const r = await actions.decideFlag(ip, map[act], `Telegram: ${[q.from?.first_name, q.from?.last_name].filter(Boolean).join(' ') || q.from?.username || ''}`);
      await call('answerCallbackQuery', { callback_query_id: q.id, text: r.message.slice(0, 190) }).catch(() => {});
      await call('editMessageText', {
        chat_id: q.message.chat.id, message_id: q.message.message_id, parse_mode: 'HTML', disable_web_page_preview: true,
        text: `${q.message.text ? esc(q.message.text) : ''}\n\n${r.ok ? (act === 'ap' ? '✅' : '➖') : '⚠️'} <b>${esc(r.message)}</b>${who ? ` — ${esc(who)}` : ''}`,
      }).catch(() => {});
    }
    return ok();
  }

  // ---- Cảnh báo IP mới (gom lại gửi mỗi phút) ----
  async function flushFlags() {
    const rows = db.prepare("SELECT * FROM ip_flags WHERE notified = 0 AND status IN ('pending','approved') ORDER BY score DESC LIMIT 10").all();
    for (const f of rows) {
      const reasons = JSON.parse(f.reasons || '[]').slice(0, 6).map((r) => '• ' + esc(r.replace(/^• /, ''))).join('\n');
      const isRange = f.kind === 'range';
      const head = f.auto ? `🤖 <b>Đã tự duyệt chặn ${isRange ? 'dải IP' : 'IP'} ${esc(f.ip)}</b>` : `🚨 <b>${isRange ? 'Dải IP' : 'IP'} nghi click ảo: ${esc(f.ip)}</b>`;
      const text = `${head}\nĐiểm: <b>${f.score}</b>/100 · ${f.ad_clicks} click quảng cáo\n${reasons}${dashUrl() ? `\n\n<a href="${esc(dashUrl())}">Mở dashboard</a>` : ''}`;
      const markup = f.status === 'pending' ? { reply_markup: { inline_keyboard: [[{ text: '✅ Chặn trên Google Ads', callback_data: `${tag}ap|${f.ip}` }, { text: '❌ Bỏ qua', callback_data: `${tag}rj|${f.ip}` }]] } } : {};
      await sendAs('fraud')(text, markup);
      db.prepare('UPDATE ip_flags SET notified = 1 WHERE ip = ?').run(f.ip);
    }
  }

  // ---- Quy tắc tự động: đề xuất mới (có nút duyệt) và việc đã tự làm ----
  async function flushRules() {
    const rows = db.prepare("SELECT * FROM rule_actions WHERE notified = 0 ORDER BY id LIMIT 10").all();
    for (const a of rows) {
      db.prepare('UPDATE rule_actions SET notified = 1 WHERE id = ?').run(a.id);
      if (a.status === 'pending') {
        const text = `🎯 <b>Đề xuất: ${esc(KIND_LABEL[a.kind] || a.kind)}</b>\n${esc(a.campaign_name)}\n${esc(a.reason)}${dashUrl() ? `\n\n<a href="${esc(dashUrl())}/optimize">Xem tất cả đề xuất</a>` : ''}`;
        const markup = settings.get('_tgWebhook') ? { reply_markup: { inline_keyboard: [[
          { text: '✅ Áp dụng', callback_data: `${tag}ra|${a.id}|ap` }, { text: '❌ Bỏ qua', callback_data: `${tag}ra|${a.id}|rj` }]] } } : {};
        await sendAs('optimize')(text, markup);
      } else if (a.kind === 'alert') {
        await sendAs('optimize')(`🚨 <b>${esc(KIND_LABEL.alert)}</b>\n${esc(a.reason)}${dashUrl() ? `\n\n<a href="${esc(dashUrl())}/protect">Mở trang Chống click ảo</a>` : ''}`);
      } else if (a.auto) {
        await sendAs('optimize')(`${a.rule === 'surge' ? '🚨 <b>Ngắt khẩn cấp' : '🤖 <b>Tự động'}: ${esc(KIND_LABEL[a.kind] || a.kind)}</b>\n${esc(a.campaign_name)}\n${esc(a.reason)}`);
      }
    }
  }

  // ---- Lead mới: gửi ngay cho sale gọi ----
  async function flushLeads() {
    if (config.leadAlerts === 'off' || muted('leads')) { db.prepare('UPDATE leads SET notified = 1 WHERE notified = 0').run(); return; }
    db.prepare('UPDATE leads SET notified = 1 WHERE notified = 0 AND created_at < ?').run(Date.now() - 6 * 3600_000); // không gửi dồn lead cũ
    const rows = db.prepare(`SELECT l.*, m.campaign_name ads_campaign, m.keyword ads_keyword FROM leads l LEFT JOIN gclid_map m ON m.gclid = l.gclid
      WHERE l.notified = 0 ORDER BY l.id LIMIT 10`).all();
    for (const l of rows) {
      db.prepare('UPDATE leads SET notified = 1 WHERE id = ?').run(l.id);
      if (config.leadAlerts === 'good' && l.quality === 'spam') continue;
      const reasons = JSON.parse(l.quality_reasons || '[]');
      const icon = { ok: '✅', suspect: '⚠️', spam: '🚫', dup: '🔁' }[l.quality];
      const camp = l.ads_campaign || l.utm_campaign, kw = l.ads_keyword || l.utm_term;
      const extra = l.extra ? Object.entries(JSON.parse(l.extra)).slice(0, 4).map(([k, v]) => `${esc(k)}: ${esc(v)}`).join(' · ') : '';
      const lines = [
        `🆕 <b>Lead mới${l.name ? ': ' + esc(l.name) : ''}</b>`,
        l.phone ? `📞 <b>${esc(l.phone)}</b>` : null,
        l.email ? `✉️ ${esc(l.email)}` : null,
        l.message ? `📝 ${esc(l.message.slice(0, 400))}` : null,
        extra ? `📋 ${extra}` : null,
        l.assigned_to ? `👤 Giao cho: <b>${esc(l.assigned_to)}</b>${sales?.repTag(l.assigned_to) ? ' ' + esc(sales.repTag(l.assigned_to)) : ''}` : null,
        `📍 ${esc(channelOf(l))}${camp ? ` · ${esc(camp)}` : ''}${kw ? ` · từ khóa "${esc(kw)}"` : ''}`,
        l.win_score != null && l.quality !== 'spam' ? `🎯 Khả năng chốt: <b>${l.win_score}%</b>${l.win_score >= 50 ? ' 🔥 gọi ngay' : ''}` : null,
        `${icon} Chất lượng: <b>${QUALITY[l.quality]}</b>${reasons.length ? '\n' + reasons.slice(0, 4).map((r) => '• ' + esc(r)).join('\n') : ''}`,
        dashUrl() ? `<a href="${esc(dashUrl())}/leads">Mở danh sách lead</a>` : null,
      ].filter(Boolean).join('\n');
      const markup = settings.get('_tgWebhook') ? { reply_markup: { inline_keyboard: [[
        { text: '📞 Đã liên hệ', callback_data: `${tag}ld|${l.id}|contacted` }, { text: '🚫 Rác', callback_data: `${tag}ld|${l.id}|junk` }],
        // Sale cập nhật kết quả ngay trên Telegram → có đơn chốt để tính ROAS và đẩy về Google Ads
        [{ text: '🤝 Chốt đơn', callback_data: `${tag}ld|${l.id}|won` }, { text: '➖ Không mua', callback_data: `${tag}ld|${l.id}|lost` }]] } } : {};
      await send(lines, markup);
    }
  }

  // ---- Khách bấm gọi / Zalo: báo ngay để sale gọi lại / nhắn hỏi, bấm nút xử lý luôn trong Telegram ----
  async function flushContacts(at = Date.now()) {
    if (!contacts) return;
    const cur = settings.get('_tgContactLast');
    if (cur == null || config.contactAlerts === 'off') { // lần đầu / đang tắt: bắt đầu từ bây giờ (không báo dồn)
      const m = String(contacts.maxId());
      if (m !== cur) settings.set({ _tgContactLast: m });
      return;
    }
    const rows = contacts.fresh(Number(cur), at);
    if (!rows.length) return;
    settings.set({ _tgContactLast: String(rows[rows.length - 1].id) });
    const mode = config.contactAlerts;
    for (const c of rows) {
      if (c.handled) continue;
      if (mode !== 'all' && (c.suspicious || c.filtered)) continue;
      if (mode === 'ads' && !c.ads) continue;
      const zalo = c.kind === 'zalo';
      const where = c.ads ? `Google Ads${c.campaign ? ` · ${esc(c.campaign)}` : ''}${c.keyword ? ` · từ khóa "${esc(c.keyword)}"` : ''}` : c.source ? esc(c.source) : 'Không qua quảng cáo';
      const lines = [
        zalo ? '💬 <b>Khách vừa bấm Zalo</b>' : '☎️ <b>Khách vừa bấm gọi</b>',
        c.sale ? `👤 Vào Zalo của: <b>${esc(c.sale)}</b>${sales?.repTag(c.sale) ? ' ' + esc(sales.repTag(c.sale)) : ''}` : null,
        `📍 ${where}`,
        `📄 ${esc(c.page || '/')}${c.device ? ` · ${{ mobile: '📱 điện thoại', tablet: '📱 máy tính bảng', desktop: '💻 máy tính' }[c.device] || esc(c.device)}` : ''} · ${new Date(c.at + 7 * 3600_000).toISOString().slice(11, 16)}`,
        c.signal ? `✅ ${c.signal}` : null,
        c.suspicious ? '⚠️ Nghi click ảo' : c.filtered ? `⚠️ ${esc(c.filtered)}` : null,
        zalo ? 'Kiểm tra Zalo xem khách đã nhắn chưa, trả lời ngay rồi bấm:' : 'Xem cuộc gọi đến / gọi nhỡ, gọi lại ngay rồi bấm:',
        dashUrl() ? `<a href="${esc(dashUrl())}/leads#inbox">Mở hộp liên hệ</a>` : null,
      ].filter(Boolean).join('\n');
      const markup = settings.get('_tgWebhook') ? { reply_markup: { inline_keyboard: [[
        { text: '✅ Thành khách', callback_data: `${tag}ct|${c.id}|lead` }, { text: '➖ Không phải khách', callback_data: `${tag}ct|${c.id}|none` }, { text: '🚫 Rác', callback_data: `${tag}ct|${c.id}|junk` }]] } } : {};
      await sendAs('leads')(lines, markup);
    }
  }

  const once = (key) => {
    if (db.prepare('SELECT 1 FROM alerts_sent WHERE key = ?').get(key)) return false;
    db.prepare('INSERT INTO alerts_sent (key, at) VALUES (?,?)').run(key, Date.now());
    return true;
  };

  async function flushAnomalies() {
    for (const a of anomalies(db).filter((x) => x.level === 'critical')) {
      if (!once(`anom|${a.campaign}|${a.date}|${a.msg.replace(/\d+%/g, '')}`)) continue; // số % đổi khi Google cập nhật lại số liệu → không gửi lại
      await sendAs('optimize')(`🔴 <b>${esc(a.campaign)}</b> (${a.date})\n${esc(a.msg)}${dashUrl() ? `\n<a href="${esc(dashUrl())}">Xem dashboard</a>` : ''}`);
    }
  }

  function dailyText(now = Date.now()) {
    const y = vnDate(now - 86400_000);
    const sum = (from, to) => db.prepare(`SELECT COALESCE(SUM(cost),0) cost, COALESCE(SUM(clicks),0) clicks, COALESCE(SUM(conversions),0) conv, COALESCE(SUM(invalid_clicks),0) inv
      FROM ads_daily WHERE date BETWEEN ? AND ?`).get(from, to);
    const d = sum(y, y);
    const w = sum(vnDate(now - 8 * 86400_000), vnDate(now - 2 * 86400_000));
    const avg = (k) => w[k] / 7;
    const delta = (cur, base) => (base ? ` (${cur >= base ? '▲' : '▼'}${Math.abs(Math.round((cur / base - 1) * 100))}% so với TB 7 ngày)` : '');
    const dayStart = Date.parse(y + 'T00:00:00+07:00'), dayEnd = dayStart + 86400_000;
    const site = db.prepare(`SELECT COUNT(*) n, SUM(suspicious) s FROM conversions WHERE created_at >= ? AND created_at < ?`).get(dayStart, dayEnd);
    const ads = db.prepare(`SELECT COUNT(DISTINCT ${CLICK_KEY()}) n, COUNT(DISTINCT CASE WHEN s.fraud_score >= ? OR f.ip IS NOT NULL THEN ${CLICK_KEY()} END) bad
      FROM sessions s ${FLAG_JOIN()}
      WHERE s.started_at >= ? AND s.started_at < ? AND (s.gclid IS NOT NULL OR s.gbraid IS NOT NULL OR s.wbraid IS NOT NULL)`).get(config.fraudThreshold, dayStart, dayEnd);
    const pending = db.prepare("SELECT COUNT(*) n FROM ip_flags WHERE status = 'pending'").get().n;
    const ld = db.prepare(`SELECT COUNT(*) n, SUM(CASE WHEN quality IN ('ok','suspect') THEN 1 ELSE 0 END) ok, SUM(CASE WHEN quality = 'spam' THEN 1 ELSE 0 END) spam
      FROM leads WHERE created_at >= ? AND created_at < ? AND source = 'web'`).get(dayStart, dayEnd);
    const wonY = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(value),0) v FROM leads WHERE status = 'won' AND won_at >= ? AND won_at < ?").get(dayStart, dayEnd);
    const fresh = db.prepare("SELECT COUNT(*) n FROM leads WHERE status = 'new' AND quality != 'spam' AND created_at > ?").get(now - 7 * 86400_000).n;
    const blocked = db.prepare("SELECT COUNT(*) n FROM ip_flags WHERE status = 'pushed' AND decided_at >= ? AND decided_at < ?").get(dayStart, dayEnd).n;
    const wt = wastedTerms(db);
    const alerts = anomalies(db);
    const lines = [
      `📊 <b>Báo cáo Google Ads ngày ${y.split('-').reverse().join('/')}</b>`,
      '',
      `💰 Chi phí: <b>${money(d.cost)}</b>${delta(d.cost, avg('cost'))}`,
      `🖱 Click: ${d.clicks.toLocaleString('vi-VN')} · CPC TB ${money(d.clicks ? d.cost / d.clicks : 0)}`,
      `🎯 Chuyển đổi (Ads): <b>${Math.round(d.conv * 10) / 10}</b>${d.conv ? ` · CPA ${money(d.cost / d.conv)}` : ''}${delta(d.conv, avg('conv'))}`,
      `🌐 Chuyển đổi website: ${(site.n || 0) - (site.s || 0)} hợp lệ${site.s ? `, ${site.s} nghi ảo` : ''}`,
      ld.n ? `📥 Lead form: <b>${ld.ok || 0}</b> hợp lệ${ld.spam ? `, ${ld.spam} rác/ảo` : ''}${d.cost && ld.ok ? ` · ${money(d.cost / ld.ok)}/lead` : ''}` : null,
      wonY.n ? `🏆 Chốt ${wonY.n} đơn: <b>${money(wonY.v)}</b>` : null,
      fresh ? `☎️ ${fresh} lead chưa liên hệ (7 ngày)` : null,
      '',
      `🛡 Click QC về web: ${ads.n || 0}, nghi ảo <b>${ads.bad || 0}</b>${ads.n ? ` (${Math.round((ads.bad || 0) / ads.n * 100)}%)` : ''}`,
      `🚫 IP đã chặn hôm qua: ${blocked} · ⏳ chờ duyệt: <b>${pending}</b>`,
      d.inv ? `♻️ Google tự loại ${d.inv} click không hợp lệ` : null,
      wt.terms.length ? `\n💸 Từ khóa lãng phí 30 ngày: <b>${money(wt.totalWasted)}</b> (${wt.terms.length} cụm từ)\n   Tệ nhất: "${esc(wt.terms[0].term)}" — ${money(wt.terms[0].cost)}` : null,
      alerts.length ? `\n⚠️ <b>Cảnh báo</b>\n${alerts.slice(0, 5).map((a) => `• ${esc(a.campaign)}: ${esc(a.msg)}`).join('\n')}` : '\n🟢 Không có bất thường',
      dashUrl() ? `\n<a href="${esc(dashUrl())}">Mở dashboard</a>` : null,
    ];
    return lines.filter((l) => l !== null).join('\n');
  }

  async function maybeDaily(now = Date.now()) {
    if (vnHour(now) !== config.telegram.dailyHour || muted('reports')) return;
    if (!once(`daily|${vnDate(now)}`)) return;
    await send(dailyText(now));
  }

  async function tick() {
    if (!enabled()) return;
    try { await flushLeads(); await flushContacts(); await flushFlags(); await flushRules(); await flushAnomalies(); await maybeDaily(); if (sales) await sales.tick(); }
    catch (e) { console.error('[telegram]', e.message); }
  }

  function start() {
    const h = setInterval(tick, 60_000); h.unref();
    // Lúc mới bật Telegram: không gửi dồn các IP cũ
    db.prepare('UPDATE ip_flags SET notified = 1 WHERE notified = 0 AND last_seen < ?').run(Date.now() - 86400_000);
    db.prepare('UPDATE leads SET notified = 1 WHERE notified = 0 AND created_at < ?').run(Date.now() - 6 * 3600_000);
    if (contacts && settings.get('_tgContactLast') == null) settings.set({ _tgContactLast: String(contacts.maxId()) });
    db.prepare('UPDATE rule_actions SET notified = 1 WHERE notified = 0 AND created_at < ?').run(Date.now() - 86400_000);
    return [h];
  }

  return { enabled, status, diagnose, fixWebhook, connectBot, detectChat, setupWebhook, handleWebhook, handleCallback, send, sendAs, muted, knownChats, rememberChats, addRoute, setRoute, removeRoute, testRoute, invite, joinByInvite, inviteMap, dmLink, joinDm, dropDm, leaveDm, testDm, sendAgency, agencyEnabled, agencyStatus, setAgencyGroup, findChat, reply: (chatId, text) => call('sendMessage', { chat_id: chatId, text }), dailyText, tick, start, flushFlags, flushLeads, flushRules, flushContacts,
    dashUrl, setRules: (r) => { rules = r; }, setSales: (s) => { sales = s; }, setContacts: (c) => { contacts = c; } };
}
