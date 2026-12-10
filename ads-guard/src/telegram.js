// Cảnh báo & báo cáo qua Telegram, duyệt chặn IP bằng nút bấm ngay trong Telegram.
import crypto from 'node:crypto';
import { config } from './config.js';
import { anomalies } from './api.js';
import { wastedTerms } from './terms.js';
import { STATUSES, QUALITY, channelOf } from './leads.js';
import { KIND_LABEL } from './rules.js';

const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const money = (v) => `${Math.round(v || 0).toLocaleString('vi-VN')} ₫`;
const vnDate = (ms = Date.now()) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const vnHour = (ms = Date.now()) => new Date(ms + 7 * 3600_000).getUTCHours();

// tag: tiền tố nút bấm để biết thuộc khách hàng nào ("12~"); prefix: đường dẫn dashboard của khách ("/c/ten-khach")
export function makeTelegram({ db, settings, actions, leads, tag = '', prefix = '', label = '' }) {
  const enabled = () => !!(config.telegram.botToken && config.telegram.chatId);
  let rules = null; // quy tắc tự động (gắn sau)
  let sales = null; // đội sale (gắn sau)

  async function call(method, body, token = config.telegram.botToken) {
    let res;
    try {
      res = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
    } catch (e) { throw new Error('Không kết nối được tới Telegram: ' + e.message); }
    const j = await res.json().catch(() => ({}));
    if (!j.ok) {
      if (res.status === 401 || res.status === 404) throw new Error('Bot token không đúng. Kiểm tra lại token từ @BotFather.');
      if (res.status === 403) throw new Error('Bot bị chặn hoặc chưa được thêm vào nhóm. Mở bot và bấm Start (hoặc thêm bot vào nhóm).');
      throw new Error(`Telegram báo lỗi: ${j.description || res.status}`);
    }
    return j.result;
  }

  // Nhiều khách hàng dùng chung 1 nhóm Telegram → mỗi tin ghi rõ tên khách
  const lbl = () => (typeof label === 'function' ? label() : label);
  const send = (text, extra = {}) => call('sendMessage', { chat_id: config.telegram.chatId, text: lbl() ? `🏷 <b>${esc(lbl())}</b>\n${text}` : text, parse_mode: 'HTML', disable_web_page_preview: true, ...extra });
  const dashUrl = () => { const u = settings.get('_publicUrl'); return u ? u + prefix : ''; };

  // ---- Cài đặt ----
  async function connectBot(token) {
    const me = await call('getMe', {}, token);
    settings.set({ 'telegram.botToken': token, _tgBotUsername: me.username, 'telegram.chatId': '' });
    return me.username;
  }

  async function detectChat() {
    await call('deleteWebhook', {});
    const ups = await call('getUpdates', { limit: 50, timeout: 0 });
    const msgs = ups.map((u) => u.message || u.my_chat_member || u.channel_post).filter(Boolean).reverse();
    const m = msgs[0];
    if (!m) throw new Error('Chưa thấy tin nhắn nào. Mở bot trên Telegram, bấm Start (hoặc gửi 1 tin bất kỳ), rồi bấm lại.');
    const chat = m.chat;
    const title = chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(' ') || chat.username || String(chat.id);
    settings.set({ 'telegram.chatId': String(chat.id), _tgChatTitle: title });
    await setupWebhook();
    return title;
  }

  async function setupWebhook() {
    const base = settings.get('_publicUrl') || '';
    if (!base.startsWith('https://')) return false; // Telegram chỉ gọi được địa chỉ https
    let secret = settings.get('_tgSecret');
    if (!secret) { secret = crypto.randomBytes(24).toString('hex'); settings.set({ _tgSecret: secret }); }
    await call('setWebhook', { url: `${base}/tg/webhook`, secret_token: secret, allowed_updates: ['callback_query'] });
    settings.set({ _tgWebhook: base });
    return true;
  }

  function status() {
    return {
      hasToken: !!config.telegram.botToken, botUsername: settings.get('_tgBotUsername') || '',
      chatId: config.telegram.chatId, chatTitle: settings.get('_tgChatTitle') || '', chatInherited: settings.get('_tgChatInherited') === '1', dailyHour: config.telegram.dailyHour,
      buttons: !!settings.get('_tgWebhook'), enabled: enabled(), leadAlerts: config.leadAlerts,
    };
  }

  // ---- Nhận bấm nút từ Telegram ----
  // route(id) → hàm xử lý nút của khách hàng id (nút có tiền tố "id~")
  async function handleWebhook(req, res, route = null) {
    const ok = () => { res.writeHead(200); res.end('ok'); };
    const secret = settings.get('_tgSecret');
    const got = String(req.headers['x-telegram-bot-api-secret-token'] || '');
    if (!secret || got.length !== secret.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(secret))) { res.writeHead(403); return res.end(); }
    let body = ''; for await (const c of req) { body += c; if (body.length > 100_000) break; }
    let u; try { u = JSON.parse(body); } catch { return ok(); }
    const q = u.callback_query;
    if (!q) return ok();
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
    if (String(q.message?.chat?.id) !== String(config.telegram.chatId)) {
      await call('answerCallbackQuery', { callback_query_id: q.id, text: 'Không có quyền' }).catch(() => {});
      return ok();
    }
    const [act, ip, arg] = data.split('|');
    const who = q.from?.first_name || q.from?.username || '';
    if (act === 'ld' && leads) {
      let text;
      try { const l = leads.update(Number(ip), { status: arg }); text = `Đã chuyển lead #${l.id} sang "${STATUSES[l.status]}"`; }
      catch (e) { text = e.message; }
      await call('answerCallbackQuery', { callback_query_id: q.id, text }).catch(() => {});
      await call('editMessageText', {
        chat_id: q.message.chat.id, message_id: q.message.message_id, parse_mode: 'HTML', disable_web_page_preview: true,
        text: `${q.message.text ? esc(q.message.text) : ''}\n\n${arg === 'junk' ? '🚫' : '📞'} <b>${esc(text)}</b>${who ? ` — ${esc(who)}` : ''}`,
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
      const r = await rules.decide(Number(ip), arg === 'ap' ? 'approve' : 'reject', Date.now(), `Telegram${q.from?.first_name ? ' · ' + String(q.from.first_name).slice(0, 40) : ''}${q.from?.id ? ` [${q.from.id}]` : ''}`);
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
      const r = await actions.decideFlag(ip, map[act]);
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
      await send(text, markup);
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
        await send(text, markup);
      } else if (a.auto) {
        await send(`🤖 <b>Tự động: ${esc(KIND_LABEL[a.kind] || a.kind)}</b>\n${esc(a.campaign_name)}\n${esc(a.reason)}`);
      }
    }
  }

  // ---- Lead mới: gửi ngay cho sale gọi ----
  async function flushLeads() {
    if (config.leadAlerts === 'off') { db.prepare('UPDATE leads SET notified = 1 WHERE notified = 0').run(); return; }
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
        { text: '📞 Đã liên hệ', callback_data: `${tag}ld|${l.id}|contacted` }, { text: '🚫 Rác', callback_data: `${tag}ld|${l.id}|junk` }]] } } : {};
      await send(lines, markup);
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
      await send(`🔴 <b>${esc(a.campaign)}</b> (${a.date})\n${esc(a.msg)}${dashUrl() ? `\n<a href="${esc(dashUrl())}">Xem dashboard</a>` : ''}`);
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
    const ads = db.prepare(`SELECT COUNT(*) n, SUM(CASE WHEN s.fraud_score >= ? OR f.ip IS NOT NULL THEN 1 ELSE 0 END) bad
      FROM sessions s LEFT JOIN ip_flags f ON f.ip = s.ip AND f.status != 'rejected'
      WHERE s.started_at >= ? AND s.started_at < ? AND (s.gclid IS NOT NULL OR s.gbraid IS NOT NULL OR s.wbraid IS NOT NULL)`).get(config.fraudThreshold, dayStart, dayEnd);
    const pending = db.prepare("SELECT COUNT(*) n FROM ip_flags WHERE status = 'pending'").get().n;
    const ld = db.prepare(`SELECT COUNT(*) n, SUM(CASE WHEN quality IN ('ok','suspect') THEN 1 ELSE 0 END) ok, SUM(CASE WHEN quality = 'spam' THEN 1 ELSE 0 END) spam
      FROM leads WHERE created_at >= ? AND created_at < ? AND source = 'web'`).get(dayStart, dayEnd);
    const wonY = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(value),0) v FROM leads WHERE status = 'won' AND won_at >= ? AND won_at < ?").get(dayStart, dayEnd);
    const fresh = db.prepare("SELECT COUNT(*) n FROM leads WHERE status = 'new' AND quality != 'spam' AND created_at > ?").get(now - 7 * 86400_000).n;
    const blocked = db.prepare("SELECT COUNT(*) n FROM ip_flags WHERE status = 'pushed' AND decided_at >= ?").get(dayStart).n;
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
    if (vnHour(now) !== config.telegram.dailyHour) return;
    if (!once(`daily|${vnDate(now)}`)) return;
    await send(dailyText(now));
  }

  async function tick() {
    if (!enabled()) return;
    try { await flushLeads(); await flushFlags(); await flushRules(); await flushAnomalies(); await maybeDaily(); if (sales) await sales.tick(); }
    catch (e) { console.error('[telegram]', e.message); }
  }

  function start() {
    const h = setInterval(tick, 60_000); h.unref();
    // Lúc mới bật Telegram: không gửi dồn các IP cũ
    db.prepare('UPDATE ip_flags SET notified = 1 WHERE notified = 0 AND last_seen < ?').run(Date.now() - 86400_000);
    db.prepare('UPDATE leads SET notified = 1 WHERE notified = 0 AND created_at < ?').run(Date.now() - 6 * 3600_000);
    db.prepare('UPDATE rule_actions SET notified = 1 WHERE notified = 0 AND created_at < ?').run(Date.now() - 86400_000);
    return [h];
  }

  return { enabled, status, connectBot, detectChat, setupWebhook, handleWebhook, handleCallback, send, dailyText, tick, start, flushFlags, flushLeads, flushRules,
    dashUrl, setRules: (r) => { rules = r; }, setSales: (s) => { sales = s; } };
}
