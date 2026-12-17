// Kiểm kê tài sản số của tập đoàn (Giai đoạn 5): tài khoản quảng cáo, Fanpage, GA4, Search Console, tên miền, Zalo OA…
// Trả lời 3 câu: tài sản có đứng tên tập đoàn không · ai đang có quyền quản trị · quyền nào còn của người đã nghỉ việc.
//
// - Tự tìm: từ cài đặt từng dự án (Google Ads, GA4, Search Console, tài khoản Facebook / TikTok đã kết nối, tên miền website).
//   Tài sản tự tìm chưa có thông tin chủ sở hữu → đèn vàng "chưa xác nhận".
// - Nhập tay: Fanpage, Zalo OA, Google Tag Manager, tên miền khác… kèm chủ sở hữu, người quản trị, ngày hết hạn.
// - Người đã nghỉ: so danh sách quản trị (tên / email / @telegram) với nhân viên đã khóa trong app, và với danh sách
//   "người đã nghỉ" nhập thêm (người không có tài khoản trong app).
// Không gọi API của Meta / Google để đọc danh sách quản trị: người phụ trách dán vào sau mỗi lần rà soát (ngày rà soát được lưu).

const DAY = 86400_000;
export const TYPES = {
  google_ads: 'Tài khoản Google Ads', ga4: 'Google Analytics 4', gsc: 'Search Console', gtm: 'Google Tag Manager', merchant: 'Merchant Center',
  meta_ads: 'Tài khoản quảng cáo Meta', fanpage: 'Fanpage Facebook', instagram: 'Instagram', bm: 'Meta Business Manager',
  tiktok_ads: 'Tài khoản TikTok Ads', tiktok: 'Kênh TikTok', zalo_oa: 'Zalo OA', youtube: 'Kênh YouTube', domain: 'Tên miền', hosting: 'Hosting / máy chủ', other: 'Khác',
};
export const REVIEW_DAYS = 90;   // quá 90 ngày chưa rà soát quyền → vàng
const norm = (s) => String(s || '').trim().toLowerCase().replace(/^@/, '');
const list = (v) => (Array.isArray(v) ? v : String(v || '').split(/[\n,;]+/)).map((x) => String(x).trim()).filter(Boolean).slice(0, 50);

export function makeAssets({ rootDb, rootSettings, clients, auth = null }) {
  rootDb.exec(`CREATE TABLE IF NOT EXISTS digital_assets (
    id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT, name TEXT, ident TEXT, client_id INTEGER, owner TEXT, owned INTEGER,
    admins TEXT, expires TEXT, reviewed_at INTEGER, note TEXT, auto INTEGER DEFAULT 0, created_at INTEGER, updated_at INTEGER,
    UNIQUE (type, ident));`);
  const groupName = () => { try { return JSON.parse(rootSettings.get('chairman.config') || '{}').group || 'MMS GROUP'; } catch { return 'MMS GROUP'; } };
  const leaversExtra = () => list(rootSettings.get('assets.leavers'));

  // Tự tìm tài sản từ cài đặt các dự án (chỉ thêm dòng mới, không ghi đè thông tin người dùng đã nhập)
  function discover(now = Date.now()) {
    const ins = rootDb.prepare('INSERT OR IGNORE INTO digital_assets (type, name, ident, client_id, auto, created_at, updated_at) VALUES (?,?,?,?,1,?,?)');
    let added = 0;
    for (const e of clients.all()) {
      if (!e.ws) continue;
      const s = e.ws.settings, get = (k) => { try { return String(s.get(k) || '').trim(); } catch { return ''; } };
      const pname = e.row.name || 'Dự án gốc';
      const found = [
        ['google_ads', get('ads.customerId').replace(/-/g, ''), `Google Ads · ${pname}`],
        ['ga4', get('ga4PropertyId'), get('ga4PropertyName') || `GA4 · ${pname}`],
        ['gsc', get('gscSiteUrl'), `Search Console · ${pname}`],
        ['meta_ads', get('fb.adAccount'), `Meta Ads · ${pname}`],
        ['tiktok_ads', get('tiktok.advertiser'), `TikTok Ads · ${pname}`],
      ];
      try { const host = new URL(/^https?:/i.test(e.row.website || '') ? e.row.website : 'https://' + e.row.website).hostname.replace(/^www\./, ''); if (e.row.website && host.includes('.')) found.push(['domain', host, host]); } catch { /* website trống */ }
      for (const [type, ident, name] of found) if (ident) added += ins.run(type, name, ident, e.row.id, now, now).changes;
    }
    return added;
  }

  function leavers() {
    const users = auth?.listUsers?.() || [];
    const off = users.filter((u) => u.active === false);
    const keys = new Set([...off.flatMap((u) => [u.name, u.username, u.tg]), ...leaversExtra()].map(norm).filter(Boolean));
    const active = new Set(users.filter((u) => u.active !== false).flatMap((u) => [u.name, u.username, u.tg]).map(norm).filter(Boolean));
    return { keys, active };
  }

  function risksOf(a, L, now) {
    const r = [];
    const admins = list(a.admins);
    if (a.owned === 0) r.push({ level: 'red', code: 'not_owned', text: `Không đứng tên ${groupName()}${a.owner ? ` (đang đứng tên: ${a.owner})` : ''}` });
    else if (a.owned == null) r.push({ level: 'amber', code: 'owner_unknown', text: 'Chưa xác nhận chủ sở hữu' });
    const gone = admins.filter((x) => L.keys.has(norm(x)));
    if (gone.length) r.push({ level: 'red', code: 'leaver', text: `Người đã nghỉ vẫn có quyền: ${gone.join(', ')}` });
    if (a.owned != null && !admins.length) r.push({ level: 'amber', code: 'no_admins', text: 'Chưa ghi ai đang có quyền quản trị' });
    else if (admins.length === 1) r.push({ level: 'amber', code: 'one_admin', text: 'Chỉ 1 người quản trị — mất người này là mất tài sản' });
    if (a.expires) {
      const left = Math.floor((Date.parse(a.expires + 'T00:00:00+07:00') - now) / DAY);
      if (left < 0) r.push({ level: 'red', code: 'expired', text: `Đã hết hạn ${-left} ngày` });
      else if (left <= 30) r.push({ level: 'red', code: 'expiring', text: `Hết hạn sau ${left} ngày (${a.expires})` });
      else if (left <= 60) r.push({ level: 'amber', code: 'expiring', text: `Hết hạn sau ${left} ngày (${a.expires})` });
    }
    if (!a.reviewed_at || now - a.reviewed_at > REVIEW_DAYS * DAY) r.push({ level: 'amber', code: 'review', text: a.reviewed_at ? `${Math.floor((now - a.reviewed_at) / DAY)} ngày chưa rà soát quyền` : 'Chưa rà soát quyền lần nào' });
    return r;
  }

  function overview(canSee = () => true, now = Date.now()) {
    discover(now);
    const L = leavers(), names = new Map(clients.all().map((e) => [e.row.id, e.row.name || 'Dự án gốc']));
    const items = rootDb.prepare('SELECT * FROM digital_assets ORDER BY type, name').all()
      .filter((a) => a.client_id == null || canSee(a.client_id))
      .map((a) => {
        const risks = risksOf(a, L, now);
        return { ...a, admins: list(a.admins), project: a.client_id != null ? names.get(a.client_id) || null : null, typeLabel: TYPES[a.type] || a.type,
          risks, light: risks.some((x) => x.level === 'red') ? 'red' : risks.some((x) => x.level === 'amber') ? 'amber' : 'green' };
      });
    const rank = { red: 0, amber: 1, green: 2 };
    items.sort((a, b) => rank[a.light] - rank[b.light] || a.type.localeCompare(b.type));
    const count = (l) => items.filter((x) => x.light === l).length;
    return { group: groupName(), items, types: TYPES, leavers: leaversExtra(), reviewDays: REVIEW_DAYS,
      summary: { total: items.length, red: count('red'), amber: count('amber'), green: count('green'),
        notOwned: items.filter((x) => x.owned === 0).length, leaverAccess: items.filter((x) => x.risks.some((r) => r.code === 'leaver')).length } };
  }

  function save(b = {}, now = Date.now()) {
    const type = TYPES[b.type] ? b.type : null;
    if (!type) throw new Error('Chọn loại tài sản');
    const ident = String(b.ident || '').trim().slice(0, 200), name = String(b.name || '').trim().slice(0, 120) || ident;
    if (!ident) throw new Error('Nhập mã / địa chỉ tài sản (ID tài khoản, link Fanpage, tên miền…)');
    const expires = b.expires ? String(b.expires).slice(0, 10) : null;
    if (expires && !/^\d{4}-\d{2}-\d{2}$/.test(expires)) throw new Error('Ngày hết hạn dạng YYYY-MM-DD');
    const owned = b.owned === true || b.owned === 1 || b.owned === '1' ? 1 : b.owned === false || b.owned === 0 || b.owned === '0' ? 0 : null;
    const v = [type, name, ident, b.clientId ? Number(b.clientId) : null, String(b.owner || '').slice(0, 120) || null, owned,
      list(b.admins).join('\n') || null, expires, b.reviewed ? now : null, String(b.note || '').slice(0, 500) || null];
    if (b.id) {
      const cur = rootDb.prepare('SELECT * FROM digital_assets WHERE id = ?').get(Number(b.id));
      if (!cur) throw new Error('Không thấy tài sản');
      rootDb.prepare('UPDATE digital_assets SET type=?, name=?, ident=?, client_id=?, owner=?, owned=?, admins=?, expires=?, reviewed_at=COALESCE(?, reviewed_at), note=?, updated_at=? WHERE id = ?').run(...v, now, cur.id);
      return cur.id;
    }
    try { return Number(rootDb.prepare('INSERT INTO digital_assets (type, name, ident, client_id, owner, owned, admins, expires, reviewed_at, note, auto, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,0,?,?)').run(...v, now, now).lastInsertRowid); }
    catch (e) { if (/UNIQUE/.test(e.message)) throw new Error('Tài sản này đã có trong danh sách'); throw e; }
  }
  const remove = (id) => rootDb.prepare('DELETE FROM digital_assets WHERE id = ?').run(Number(id)).changes;
  const setLeavers = (v) => { rootSettings.set({ 'assets.leavers': list(v).join('\n') || null }); return leaversExtra(); };

  // Rủi ro đỏ cho Phòng điều hành / bản tin (tối đa 3 dòng)
  function redLines(canSee = () => true, now = Date.now()) {
    return overview(canSee, now).items.filter((x) => x.light === 'red').flatMap((x) => x.risks.filter((r) => r.level === 'red').map((r) => ({ asset: x.name, type: x.typeLabel, text: r.text }))).slice(0, 3);
  }
  // Dự án đang sở hữu tài sản (undefined = không có tài sản này) — để kiểm quyền trước khi sửa / xóa
  const ownerOf = (id) => { const r = rootDb.prepare('SELECT client_id FROM digital_assets WHERE id = ?').get(Number(id)); return r ? r.client_id : undefined; };
  return { overview, save, remove, setLeavers, discover, redLines, ownerOf };
}
