// 🥊 SEO › Đối thủ & AI: thứ hạng thật trên Google của mình và đối thủ cho từ khóa đang theo dõi, Google có hiện
// hộp trả lời AI (AI Overview) không và có trích dẫn website mình không; backlink mới / mất (của mình) và so sánh với đối thủ.
// Dữ liệu từ dịch vụ DataForSEO (trả phí theo lượt, Sếp tự đăng ký và nhập tài khoản API) — Google không có API chính thức cho các số này.
// Chỉ gửi từ khóa và tên miền cho dịch vụ, không gửi dữ liệu khách hàng.
import { nq } from './seokw.js';

const DAY = 86400_000;
const API = 'https://api.dataforseo.com/v3';
const vnDate = (ms = Date.now()) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const safe = (fn, d) => { try { return fn(); } catch { return d; } };
const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const getJ = (db, k) => safe(() => JSON.parse(db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value || 'null'), null);
const setJ = (db, k, v) => db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').run(k, JSON.stringify(v), Date.now());
export const cleanDomain = (d) => String(d || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[/?#].*$/, '').replace(/[^a-z0-9.-]/g, '');
const sameSite = (domain, d) => { const a = cleanDomain(domain), b = cleanDomain(d); return !!a && !!b && (a === b || a.endsWith('.' + b)); };

// Tìm mọi { domain | url } trong khối AI Overview (cấu trúc lồng nhau, đọc phòng thủ)
function aiRefs(node, out = [], depth = 0) {
  if (!node || depth > 6) return out;
  if (Array.isArray(node)) { for (const x of node) aiRefs(x, out, depth + 1); return out; }
  if (typeof node === 'object') {
    if ((node.type === 'ai_overview_reference' || node.domain) && (node.domain || node.url)) out.push({ domain: cleanDomain(node.domain || node.url), url: node.url || '', title: node.title || node.source || '' });
    for (const k of ['references', 'items', 'sources']) if (node[k]) aiRefs(node[k], out, depth + 1);
  }
  return out;
}
// Kết quả 1 từ khóa → vị trí của mình, đối thủ, top 10, AI Overview
export function parseSerp(result, { me, rivals = [] }) {
  const items = result?.items || [];
  const organic = items.filter((x) => x.type === 'organic').sort((a, b) => (a.rank_group || 99) - (b.rank_group || 99));
  const posOf = (d) => organic.find((x) => sameSite(x.domain, d));
  const mine = posOf(me);
  const aio = items.find((x) => x.type === 'ai_overview');
  const refs = aio ? [...new Map(aiRefs(aio).filter((r) => r.domain).map((r) => [r.domain, r])).values()] : [];
  return {
    our_pos: mine?.rank_group ?? null, our_url: mine?.url || null,
    rivals: Object.fromEntries(rivals.map((d) => { const x = posOf(d); return [cleanDomain(d), x ? x.rank_group : null]; })),
    top: organic.slice(0, 10).map((x) => ({ pos: x.rank_group, domain: cleanDomain(x.domain), url: x.url, title: x.title || '' })),
    ai_overview: aio ? 1 : 0, ai_cited: refs.some((r) => sameSite(r.domain, me)) ? 1 : 0, ai_sources: refs.slice(0, 12),
    features: [...new Set(items.map((x) => x.type).filter((t) => t && t !== 'organic'))],
  };
}

export function makeSeoSerp({ db, settings, seokw = null, send = null, dashUrl = () => '', fetchImpl = (...a) => fetch(...a), now: nowFn = () => Date.now() }) {
  const host = () => { const s = String(settings.get('gscSiteUrl') || ''); if (s.startsWith('sc-domain:')) return s.slice(10); try { return new URL(s).hostname.replace(/^www\./, ''); } catch { return ''; } };
  function cfg() {
    return { login: settings.get('seo.serpLogin') || '', hasPassword: !!settings.get('seo.serpPassword'), rivals: String(settings.get('seo.rivals') || '').split(',').map(cleanDomain).filter(Boolean).slice(0, 5),
      domain: cleanDomain(settings.get('seo.domain') || host()), auto: settings.get('seo.serpAuto') !== '0', device: settings.get('seo.serpDevice') === 'desktop' ? 'desktop' : 'mobile',
      location: Number(settings.get('seo.serpLocation') || 2704) || 2704, max: Math.min(100, Math.max(5, Number(settings.get('seo.serpMax') || 30) || 30)),
      cost: getJ(db, '_serpCost') || {} };
  }
  const ready = () => !!(settings.get('seo.serpLogin') && settings.get('seo.serpPassword'));
  function setCfg(b = {}) {
    const v = {};
    if (b.login !== undefined) v['seo.serpLogin'] = String(b.login || '').trim().slice(0, 120) || null;
    if (b.password) v['seo.serpPassword'] = String(b.password).trim().slice(0, 200);
    if (b.clear) { v['seo.serpLogin'] = null; v['seo.serpPassword'] = null; }
    if (b.rivals !== undefined) v['seo.rivals'] = (Array.isArray(b.rivals) ? b.rivals : String(b.rivals || '').split(/[,\s]+/)).map(cleanDomain).filter((x) => x.includes('.')).slice(0, 5).join(',');
    if (b.domain !== undefined) v['seo.domain'] = cleanDomain(b.domain) || null;
    if (b.auto !== undefined) v['seo.serpAuto'] = b.auto ? '1' : '0';
    if (b.device !== undefined) v['seo.serpDevice'] = b.device === 'desktop' ? 'desktop' : 'mobile';
    if (b.max !== undefined) v['seo.serpMax'] = String(Math.min(100, Math.max(5, Number(b.max) || 30)));
    settings.set(v);
    return cfg();
  }
  async function call(path, task) {
    if (!ready()) throw new Error('Chưa nhập tài khoản API DataForSEO');
    const auth = Buffer.from(`${settings.get('seo.serpLogin')}:${settings.get('seo.serpPassword')}`).toString('base64');
    let r, j;
    try { r = await fetchImpl(`${API}${path}`, { method: 'POST', headers: { authorization: `Basic ${auth}`, 'content-type': 'application/json' }, body: JSON.stringify([task]), signal: AbortSignal.timeout(90_000) }); }
    catch (e) { throw new Error('Không kết nối được DataForSEO: ' + e.message); }
    j = await r.json().catch(() => ({}));
    if (r.status === 401 || j.status_code === 40100) throw new Error('Tài khoản API DataForSEO không đúng (kiểm tra login / password API, không phải mật khẩu đăng nhập web)');
    if (r.status === 402 || j.status_code === 40200) throw new Error('Tài khoản DataForSEO hết tiền — nạp thêm tại app.dataforseo.com');
    if (!r.ok || (j.status_code && j.status_code >= 40000)) throw new Error(`DataForSEO lỗi: ${j.status_message || r.status}`);
    const t = j.tasks?.[0];
    if (t?.status_code && t.status_code >= 40000) throw new Error(`DataForSEO: ${t.status_message}`);
    // Cộng chi phí theo tháng (USD)
    const c = getJ(db, '_serpCost') || {}, m = vnDate(nowFn()).slice(0, 7); c[m] = Math.round(((c[m] || 0) + Number(t?.cost || j.cost || 0)) * 10000) / 10000;
    setJ(db, '_serpCost', Object.fromEntries(Object.entries(c).sort().slice(-12)));
    return t?.result?.[0] || null;
  }

  // ---------- Thứ hạng + đối thủ + AI Overview ----------
  async function checkRanks({ queries = null } = {}) {
    if (!ready()) throw new Error('Chưa nhập tài khoản API DataForSEO');
    const C = cfg();
    if (!C.domain) throw new Error('Chưa biết tên miền website — kết nối Search Console hoặc nhập tên miền');
    let list = queries ? queries.map(nq).filter(Boolean) : safe(() => db.prepare('SELECT query FROM seo_track ORDER BY added_at').all(), []).map((r) => r.query);
    if (!list.length) throw new Error('Chưa có từ khóa nào đang theo dõi — thêm ở tab Từ khóa');
    list = [...new Set(list)].slice(0, C.max);
    const day = vnDate(nowFn()), st = db.prepare('INSERT OR REPLACE INTO seo_serp (query, date, our_pos, our_url, rivals, top, ai_overview, ai_cited, ai_sources, features) VALUES (?,?,?,?,?,?,?,?,?,?)');
    let ok = 0; const errors = [];
    // 3 từ khóa song song
    for (let i = 0; i < list.length; i += 3) {
      await Promise.all(list.slice(i, i + 3).map(async (q) => {
        try {
          const res = await call('/serp/google/organic/live/advanced', { keyword: q, location_code: C.location, language_code: 'vi', device: C.device, depth: 30 });
          const p = parseSerp(res, { me: C.domain, rivals: C.rivals });
          st.run(q, day, p.our_pos, p.our_url, JSON.stringify(p.rivals), JSON.stringify(p.top), p.ai_overview, p.ai_cited, JSON.stringify(p.ai_sources), JSON.stringify(p.features)); ok++;
        } catch (e) { errors.push(`${q}: ${e.message}`); if (/không đúng|hết tiền/.test(e.message)) throw e; }
      }));
    }
    db.prepare('DELETE FROM seo_serp WHERE date < ?').run(vnDate(nowFn() - 400 * DAY));
    settings.set({ _serpAt: String(nowFn()) });
    return { ok, errors: errors.slice(0, 5), ranks: ranks() };
  }
  function ranks() {
    const C = cfg();
    const dates = safe(() => db.prepare('SELECT DISTINCT date FROM seo_serp ORDER BY date DESC LIMIT 2').all(), []).map((r) => r.date);
    if (!dates.length) return { date: null, items: [], rivals: C.rivals, ai: null, history: [] };
    const parse = (r) => ({ ...r, rivals: safe(() => JSON.parse(r.rivals || '{}'), {}), top: safe(() => JSON.parse(r.top || '[]'), []), ai_sources: safe(() => JSON.parse(r.ai_sources || '[]'), []), features: safe(() => JSON.parse(r.features || '[]'), []) });
    // Mỗi từ khóa: lần kiểm gần nhất + lần trước đó
    const latest = safe(() => db.prepare('SELECT s.* FROM seo_serp s JOIN (SELECT query, MAX(date) d FROM seo_serp GROUP BY query) m ON m.query = s.query AND m.d = s.date').all(), []).map(parse);
    const prevQ = db.prepare('SELECT our_pos, rivals, date FROM seo_serp WHERE query = ? AND date < ? ORDER BY date DESC LIMIT 1');
    const items = latest.map((r) => {
      const p = prevQ.get(r.query, r.date), pr = p ? safe(() => JSON.parse(p.rivals || '{}'), {}) : {};
      const beat = Object.entries(r.rivals).filter(([, v]) => v != null && (r.our_pos == null || v < r.our_pos)).map(([d]) => d);
      // Đối thủ vừa vượt mình kể từ lần trước
      const overtook = beat.filter((d) => p && pr[d] != null && (p.our_pos == null ? false : pr[d] > p.our_pos));
      return { ...r, prevPos: p ? p.our_pos : null, prevDate: p?.date || null, change: p && p.our_pos != null && r.our_pos != null ? p.our_pos - r.our_pos : null, beat, overtook, rivalsPrev: pr };
    }).sort((a, b) => (a.our_pos ?? 999) - (b.our_pos ?? 999));
    const withAio = items.filter((x) => x.ai_overview);
    const rivalCites = {}; for (const x of withAio) for (const s of x.ai_sources) if (C.rivals.some((d) => sameSite(s.domain, d))) rivalCites[C.rivals.find((d) => sameSite(s.domain, d))] = (rivalCites[C.rivals.find((d) => sameSite(s.domain, d))] || 0) + 1;
    const srcCount = new Map(); for (const x of withAio) for (const s of x.ai_sources) srcCount.set(s.domain, (srcCount.get(s.domain) || 0) + 1);
    const share = (d) => { const v = items.filter((x) => (d ? x.rivals[d] : x.our_pos) != null && (d ? x.rivals[d] : x.our_pos) <= 10).length; return v; };
    return {
      date: dates[0], items, rivals: C.rivals, domain: C.domain,
      summary: { total: items.length, top3: items.filter((x) => x.our_pos && x.our_pos <= 3).length, top10: share(null), rivalsTop10: Object.fromEntries(C.rivals.map((d) => [d, share(d)])) },
      ai: { withOverview: withAio.length, cited: withAio.filter((x) => x.ai_cited).length, rivalCites, topSources: [...srcCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([domain, n]) => ({ domain, n, me: sameSite(domain, C.domain) })),
        missed: withAio.filter((x) => !x.ai_cited && x.our_pos && x.our_pos <= 10).map((x) => x.query).slice(0, 10) },
    };
  }
  function history(query) {
    return safe(() => db.prepare('SELECT date, our_pos, rivals, ai_overview, ai_cited FROM seo_serp WHERE query = ? ORDER BY date').all(nq(query)), []).map((r) => ({ ...r, rivals: safe(() => JSON.parse(r.rivals || '{}'), {}) }));
  }

  // ---------- Backlink ----------
  async function refreshBacklinks() {
    const C = cfg();
    if (!C.domain) throw new Error('Chưa biết tên miền website');
    const since = new Date(nowFn() - 30 * DAY).toISOString().slice(0, 19).replace('T', ' ') + ' +00:00';
    const sum = (r) => r ? { backlinks: r.backlinks ?? null, domains: r.referring_domains ?? null, rank: r.rank ?? null, broken: r.broken_backlinks ?? null, nofollowDomains: r.referring_domains_nofollow ?? null } : null;
    const link = (x) => ({ from: x.url_from || '', domain: cleanDomain(x.domain_from || x.url_from), to: x.url_to || '', anchor: String(x.anchor || '').slice(0, 120), dofollow: !!x.dofollow,
      rank: x.domain_from_rank ?? x.rank ?? null, first: x.first_seen || null, lost: x.lost_date || x.last_seen || null });
    const me = { summary: sum(await call('/backlinks/summary/live', { target: C.domain, include_subdomains: true })) };
    me.new = ((await call('/backlinks/backlinks/live', { target: C.domain, mode: 'as_is', filters: ['first_seen', '>', since], order_by: ['domain_from_rank,desc'], limit: 50 }))?.items || []).map(link);
    me.lost = ((await call('/backlinks/backlinks/live', { target: C.domain, mode: 'as_is', backlinks_status_type: 'lost', filters: ['lost_date', '>', since], order_by: ['domain_from_rank,desc'], limit: 50 }).catch(() => null))?.items || []).map(link);
    const rivals = [];
    for (const d of C.rivals) { try { rivals.push({ domain: d, summary: sum(await call('/backlinks/summary/live', { target: d, include_subdomains: true })) }); } catch (e) { rivals.push({ domain: d, error: e.message }); } }
    const prev = getJ(db, '_seoBacklinks');
    const snap = { at: nowFn(), domain: C.domain, me, rivals, prev: prev?.me?.summary ? { at: prev.at, summary: prev.me.summary } : null };
    setJ(db, '_seoBacklinks', snap);
    return backlinks();
  }
  function backlinks() {
    const S = getJ(db, '_seoBacklinks'); if (!S) return null;
    const notes = [];
    const lostDo = (S.me.lost || []).filter((x) => x.dofollow);
    if (lostDo.length) notes.push({ level: 'warn', text: `Mất ${lostDo.length} backlink dofollow trong 30 ngày (${lostDo.slice(0, 3).map((x) => x.domain).join(', ')}) — liên hệ website đó xin đặt lại link, hoặc kiểm tra trang đích có bị đổi đường dẫn không.` });
    const md = S.me.summary?.domains;
    for (const r of S.rivals || []) if (md != null && r.summary?.domains > md * 2) notes.push({ level: 'info', text: `${r.domain} có ${r.summary.domains} tên miền trỏ link, gấp ${Math.round(r.summary.domains / Math.max(1, md))} lần website mình (${md}).` });
    return { ...S, notes };
  }

  // ---------- Tự chạy hằng tuần (thứ Hai 7h) + báo Telegram ----------
  async function tick(now = nowFn(), { force = false } = {}) {
    if (!ready()) return null;
    const C = cfg();
    if (!force) {
      if (!C.auto) return null;
      const d = new Date(now + 7 * 3600_000);
      if (d.getUTCDay() !== 1 || d.getUTCHours() < 7) return null;
      if (now - Number(settings.get('_serpAt') || 0) < 3 * DAY) return null;
    }
    const L = ['🥊 <b>SEO: thứ hạng & đối thủ tuần này</b>'];
    try {
      const r = await checkRanks();
      const R = r.ranks;
      L.push('', `Từ khóa theo dõi: top 3: ${R.summary.top3}, top 10: ${R.summary.top10}/${R.summary.total}`);
      for (const [d, n] of Object.entries(R.summary.rivalsTop10)) L.push(`   ${esc(d)}: ${n} từ khóa top 10`);
      for (const x of R.items.filter((i) => i.overtook.length).slice(0, 5)) L.push(`⚠️ "${esc(x.query)}": ${esc(x.overtook.join(', '))} vừa vượt mình (mình ở vị trí ${x.our_pos ?? '>30'})`);
      if (R.ai.withOverview) L.push('', `🤖 Google hiện hộp AI ở ${R.ai.withOverview} từ khóa, trích dẫn website mình ${R.ai.cited} lần${R.ai.missed.length ? ` — chưa được trích dẫn: ${R.ai.missed.slice(0, 3).map((q) => `"${esc(q)}"`).join(', ')}` : ''}`);
    } catch (e) { L.push('', `Lỗi kiểm tra thứ hạng: ${esc(e.message)}`); }
    try {
      const B = await refreshBacklinks();
      if (B?.me?.summary) L.push('', `🔗 Backlink: ${B.me.summary.domains ?? '–'} tên miền trỏ link · mới 30 ngày: ${B.me.new.length} · mất: ${B.me.lost.length}`);
      for (const n of B?.notes || []) L.push(`• ${esc(n.text)}`);
    } catch (e) { L.push('', `Lỗi lấy backlink: ${esc(e.message)}`); }
    if (dashUrl()) L.push('', `${dashUrl()}/seo#doi-thu`);
    const text = L.join('\n');
    if (send) await Promise.resolve().then(() => send(text)).catch(() => {});
    return text;
  }

  return { cfg, setCfg, ready, checkRanks, ranks, history, refreshBacklinks, backlinks, tick };
}
