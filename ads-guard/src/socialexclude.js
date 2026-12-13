// F1.1 Tự loại trừ thiết bị nghi click ảo trên Meta / TikTok qua API.
// t.js đã gửi sự kiện "AgFraud" vào Pixel của website (protect.meta / protect.tiktok).
// Phần này làm thay 2 việc trước đây phải làm tay trong Trình quản lý quảng cáo:
//   1. Meta: tạo đối tượng tuỳ chỉnh "Ads Guard - Click ảo" từ sự kiện AgFraud (hoặc chọn đối tượng có sẵn).
//      TikTok: chọn đối tượng đã tạo (API TikTok không công bố giá trị lọc cho sự kiện tự đặt tên, nên không tự tạo).
//   2. Mỗi giờ: thêm đối tượng đó vào phần LOẠI TRỪ của mọi nhóm quảng cáo (kể cả nhóm mới tạo).
// Tên trường đối chiếu với SDK chính thức: facebook-nodejs-business-sdk (CustomAudience.rule / retention_days,
// Targeting.excluded_custom_audiences) và tiktok-business-api-sdk (adgroup/update excluded_audience_ids,
// dmp/custom_audience/list). Chưa thử trên tài khoản thật.

const FB = 'https://graph.facebook.com/v21.0';
const TT = 'https://business-api.tiktok.com/open_api/v1.3';
export const AUDIENCE_NAME = 'Ads Guard - Click ảo';
const MAX_UPDATES = 100;          // tối đa số nhóm quảng cáo sửa mỗi lần chạy (lần sau làm tiếp)
const RETENTION_DAYS = 180;
const PLATFORMS = ['meta', 'tiktok'];
const LABEL = { meta: 'Meta', tiktok: 'TikTok' };

export function makeSocialExclude({ settings, fetchImpl = (...a) => fetch(...a), now = () => Date.now() }) {
  const st = (p) => { try { return JSON.parse(settings.get(`sx.${p}`) || '{}') || {}; } catch { return {}; } };
  const put = (p, o) => settings.set({ [`sx.${p}`]: JSON.stringify({ ...st(p), ...o }) });
  const creds = (p) => (p === 'meta'
    ? { acc: settings.get('fb.adAccount') || '', token: settings.get('fb.token') || '' }
    : { acc: settings.get('tiktok.advertiser') || '', token: settings.get('tiktok.token') || '' });
  const need = (p) => {
    if (!PLATFORMS.includes(p)) throw new Error('Chọn Meta hoặc TikTok');
    const c = creds(p);
    if (!c.acc || !c.token) throw new Error(`Chưa kết nối ${LABEL[p]} — vào Báo cáo → Số liệu chi tiết → Đa kênh → Kết nối Facebook / TikTok`);
    return c;
  };

  // ---------- Gọi API ----------
  async function fb(path, token, { method = 'GET', body } = {}) {
    const r = await fetchImpl(path.startsWith('http') ? path : FB + path, {
      method, headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60_000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) {
      const e = j.error || {};
      if (e.code === 190) throw new Error('Mã truy cập Facebook hết hạn hoặc bị thu hồi — tạo mã mới và dán lại');
      if (e.code === 200 || e.code === 10 || /permission/i.test(e.message || '')) throw new Error('Mã truy cập Facebook thiếu quyền ads_management (cần để sửa nhóm quảng cáo)');
      throw new Error(`Facebook: ${e.error_user_msg || e.message || 'lỗi ' + r.status}`);
    }
    return j;
  }
  async function tt(path, token, { method = 'GET', query = {}, body } = {}) {
    const qs = new URLSearchParams(Object.entries(query).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)])).toString();
    const r = await fetchImpl(`${TT}${path}${qs ? '?' + qs : ''}`, {
      method, headers: { 'Access-Token': token, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60_000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.code !== 0) {
      if (j.code === 40105 || j.code === 40104) throw new Error('Mã truy cập TikTok hết hạn hoặc không hợp lệ — tạo mã mới và dán lại');
      if (j.code === 40001 || j.code === 40100) throw new Error('Mã truy cập TikTok thiếu quyền quản lý nhóm quảng cáo / đối tượng');
      throw new Error(`TikTok: ${j.message || 'lỗi ' + r.status}`);
    }
    return j.data || {};
  }

  // ---------- Danh sách đối tượng / pixel để chọn ----------
  async function options(p) {
    const c = need(p);
    if (p === 'meta') {
      const [a, px] = await Promise.all([
        fb(`/act_${c.acc}/customaudiences?fields=id,name,approximate_count_lower_bound&limit=200`, c.token),
        fb(`/act_${c.acc}/adspixels?fields=id,name&limit=50`, c.token).catch(() => ({ data: [] })),
      ]);
      return { audiences: (a.data || []).map((x) => ({ id: String(x.id), name: x.name || '', size: x.approximate_count_lower_bound ?? null })),
        pixels: (px.data || []).map((x) => ({ id: String(x.id), name: x.name || '' })) };
    }
    const d = await tt('/dmp/custom_audience/list/', c.token, { query: { advertiser_id: c.acc, page: '1', page_size: '100' } });
    return { audiences: (d.list || []).map((x) => ({ id: String(x.audience_id ?? x.custom_audience_id ?? ''), name: x.name || x.custom_audience_name || '', size: x.cover_num ?? null })).filter((x) => x.id), pixels: [] };
  }

  // Meta: tạo đối tượng tuỳ chỉnh website từ sự kiện AgFraud
  async function createMeta(pixelId) {
    const c = need('meta');
    const px = String(pixelId || '').trim();
    if (!/^\d{5,25}$/.test(px)) throw new Error('Chọn Pixel của website');
    const rule = { inclusions: { operator: 'or', rules: [{ event_sources: [{ id: px, type: 'pixel' }], retention_seconds: RETENTION_DAYS * 86400,
      filter: { operator: 'and', filters: [{ field: 'event', operator: 'eq', value: 'AgFraud' }] } }] } };
    const j = await fb(`/act_${c.acc}/customaudiences`, c.token, { method: 'POST',
      body: { name: AUDIENCE_NAME, description: 'Thiết bị bị Ads Guard nghi click ảo (sự kiện AgFraud). Dùng để LOẠI TRỪ.', rule: JSON.stringify(rule), retention_days: RETENTION_DAYS, prefill: true } });
    if (!j.id) throw new Error('Facebook không trả về ID đối tượng');
    put('meta', { audienceId: String(j.id), audienceName: AUDIENCE_NAME, pixelId: px, createdAt: now() });
    return status().meta;
  }

  function configure(p, b = {}) {
    need(p);
    const cur = st(p), o = {};
    if ('audienceId' in b) {
      const id = String(b.audienceId || '').trim();
      if (id && !/^\d{1,30}$/.test(id)) throw new Error('ID đối tượng là dãy số');
      o.audienceId = id; o.audienceName = String(b.audienceName || '').slice(0, 128);
      if (id !== cur.audienceId) Object.assign(o, { at: null, ok: null, msg: '', total: 0, excluded: 0 });
    }
    if ('on' in b) o.on = !!b.on;
    if ((o.on ?? cur.on) && !(o.audienceId ?? cur.audienceId)) throw new Error('Chọn hoặc tạo đối tượng "Ads Guard - Click ảo" trước');
    put(p, o);
    return status()[p];
  }

  // ---------- Đồng bộ: thêm đối tượng vào phần loại trừ của mọi nhóm quảng cáo ----------
  async function syncMeta(c, aud) {
    const sets = [];
    let next = `/act_${c.acc}/adsets?fields=id,name,effective_status,targeting&limit=100&effective_status=${encodeURIComponent(JSON.stringify(['ACTIVE', 'PAUSED', 'CAMPAIGN_PAUSED']))}`;
    for (let i = 0; next && i < 30; i++) { const j = await fb(next, c.token); sets.push(...(j.data || [])); next = j.paging?.next || null; }
    let excluded = 0, added = 0, failed = 0, firstErr = '';
    for (const s of sets) {
      const t = s.targeting || {}, ex = Array.isArray(t.excluded_custom_audiences) ? t.excluded_custom_audiences : [];
      if (ex.some((x) => String(x.id) === aud)) { excluded++; continue; }
      if (added + failed >= MAX_UPDATES) continue;
      try {
        await fb(`/${s.id}`, c.token, { method: 'POST', body: { targeting: { ...t, excluded_custom_audiences: [...ex.map((x) => ({ id: String(x.id) })), { id: aud }] } } });
        added++; excluded++;
      } catch (e) { failed++; firstErr ||= `${s.name || s.id}: ${e.message}`; }
    }
    return { total: sets.length, excluded, added, failed, firstErr };
  }
  async function syncTiktok(c, aud) {
    const groups = [];
    for (let page = 1, pages = 1; page <= pages && page <= 30; page++) {
      const d = await tt('/adgroup/get/', c.token, { query: { advertiser_id: c.acc, page: String(page), page_size: '100',
        fields: ['adgroup_id', 'adgroup_name', 'operation_status', 'excluded_audience_ids'] } });
      groups.push(...(d.list || []));
      pages = Number(d.page_info?.total_page) || 1;
    }
    const live = groups.filter((g) => g.operation_status !== 'DELETE');
    let excluded = 0, added = 0, failed = 0, firstErr = '';
    for (const g of live) {
      const ex = (g.excluded_audience_ids || []).map(String);
      if (ex.includes(aud)) { excluded++; continue; }
      if (added + failed >= MAX_UPDATES) continue;
      try {
        await tt('/adgroup/update/', c.token, { method: 'POST', body: { advertiser_id: c.acc, adgroup_id: String(g.adgroup_id), excluded_audience_ids: [...ex, aud] } });
        added++; excluded++;
      } catch (e) { failed++; firstErr ||= `${g.adgroup_name || g.adgroup_id}: ${e.message}`; }
    }
    return { total: live.length, excluded, added, failed, firstErr };
  }

  async function syncOne(p) {
    const s = st(p), c = creds(p);
    if (!s.on || !s.audienceId || !c.acc || !c.token) return null;
    try {
      const r = await (p === 'meta' ? syncMeta : syncTiktok)(c, String(s.audienceId));
      const msg = r.failed ? `${r.failed} nhóm chưa sửa được — ${r.firstErr}` : r.added ? `Đã thêm loại trừ vào ${r.added} nhóm quảng cáo` : 'Mọi nhóm quảng cáo đã loại trừ';
      put(p, { at: now(), ok: !r.failed, msg: msg.slice(0, 300), total: r.total, excluded: r.excluded, added: r.added });
      return r;
    } catch (e) { put(p, { at: now(), ok: false, msg: e.message.slice(0, 300) }); return { error: e.message }; }
  }
  async function sync(p) {
    const out = {};
    for (const k of p ? [p] : PLATFORMS) out[k] = await syncOne(k);
    return out;
  }

  function status() {
    return Object.fromEntries(PLATFORMS.map((p) => {
      const s = st(p), c = creds(p);
      return [p, { connected: !!(c.acc && c.token), on: !!s.on, audienceId: s.audienceId || '', audienceName: s.audienceName || '', pixelId: s.pixelId || '',
        at: s.at || null, ok: s.ok ?? null, msg: s.msg || '', total: s.total || 0, excluded: s.excluded || 0 }];
    }));
  }

  function todo() {
    const out = [], S = status();
    for (const p of PLATFORMS) {
      const s = S[p];
      if (!s.connected) continue;
      if (s.on && s.ok === false) out.push({ key: `social_exclude_${p}`, level: 'warning', perm: 'dashboard.view', href: '/protect#sAudience', cta: 'Xem',
        title: `Tự loại trừ click ảo trên ${LABEL[p]} đang lỗi`, detail: s.msg });
      else if (s.on && s.total && s.excluded < s.total) out.push({ key: `social_exclude_${p}`, level: 'info', perm: 'dashboard.view', href: '/protect#sAudience', cta: 'Xem',
        title: `${s.total - s.excluded} nhóm quảng cáo ${LABEL[p]} chưa loại trừ thiết bị click ảo`, detail: 'Sẽ tự làm tiếp ở lần chạy sau (mỗi giờ).' });
    }
    return out;
  }

  return { options, createMeta, configure, sync, status, todo };
}
