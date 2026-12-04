// Cảnh báo & báo cáo qua Telegram, duyệt chặn IP bằng nút bấm ngay trong Telegram.
import crypto from 'node:crypto';
import { config } from './config.js';
import { anomalies } from './api.js';
import { wastedTerms } from './terms.js';

const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const money = (v) => `${Math.round(v || 0).toLocaleString('vi-VN')} ₫`;
const vnDate = (ms = Date.now()) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const vnHour = (ms = Date.now()) => new Date(ms + 7 * 3600_000).getUTCHours();

export function makeTelegram({ db, settings, actions }) {
  const enabled = () => !!(config.telegram.botToken && config.telegram.chatId);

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

  const send = (text, extra = {}) => call('sendMessage', { chat_id: config.telegram.chatId, text, parse_mode: 'HTML', disable_web_page_preview: true, ...extra });
  const dashUrl = () => settings.get('_publicUrl') || '';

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
    const base = dashUrl();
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
      chatId: config.telegram.chatId, chatTitle: settings.get('_tgChatTitle') || '', dailyHour: config.telegram.dailyHour,
      buttons: !!settings.get('_tgWebhook'), enabled: enabled(),
    };
  }

  // ---- Nhận bấm nút từ Telegram ----
  async function handleWebhook(req, res) {
    const ok = () => { res.writeHead(200); res.end('ok'); };
    const secret = settings.get('_tgSecret');
    const got = String(req.headers['x-telegram-bot-api-secret-token'] || '');
    if (!secret || got.length !== secret.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(secret))) { res.writeHead(403); return res.end(); }
    let body = ''; for await (const c of req) { body += c; if (body.length > 100_000) break; }
    let u; try { u = JSON.parse(body); } catch { return ok(); }
    const q = u.callback_query;
    if (!q) return ok();
    if (String(q.message?.chat?.id) !== String(config.telegram.chatId)) {
      await call('answerCallbackQuery', { callback_query_id: q.id, text: 'Không có quyền' }).catch(() => {});
      return ok();
    }
    const [act, ip] = String(q.data || '').split('|');
    const map = { ap: 'approve', rj: 'reject' };
    if (map[act] && ip) {
      const r = await actions.decideFlag(ip, map[act]);
      await call('answerCallbackQuery', { callback_query_id: q.id, text: r.message.slice(0, 190) }).catch(() => {});
      const who = q.from?.first_name || q.from?.username || '';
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
      const markup = f.status === 'pending' ? { reply_markup: { inline_keyboard: [[{ text: '✅ Chặn trên Google Ads', callback_data: `ap|${f.ip}` }, { text: '❌ Bỏ qua', callback_data: `rj|${f.ip}` }]] } } : {};
      await send(text, markup);
      db.prepare('UPDATE ip_flags SET notified = 1 WHERE ip = ?').run(f.ip);
    }
  }

  const once = (key) => {
    if (db.prepare('SELECT 1 FROM alerts_sent WHERE key = ?').get(key)) return false;
    db.prepare('INSERT INTO alerts_sent (key, at) VALUES (?,?)').run(key, Date.now());
    return true;
  };

  async function flushAnomalies() {
    for (const a of anomalies(db).filter((x) => x.level === 'critical')) {
      if (!once(`anom|${a.campaign}|${a.date}|${a.msg}`)) continue;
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
    try { await flushFlags(); await flushAnomalies(); await maybeDaily(); }
    catch (e) { console.error('[telegram]', e.message); }
  }

  function start() {
    setInterval(tick, 60_000).unref();
    // Lúc mới bật Telegram: không gửi dồn các IP cũ
    db.prepare('UPDATE ip_flags SET notified = 1 WHERE notified = 0 AND last_seen < ?').run(Date.now() - 86400_000);
  }

  return { enabled, status, connectBot, detectChat, setupWebhook, handleWebhook, send, dailyText, tick, start, flushFlags };
}
