// Tra IP → tỉnh/thành, nhà mạng, VPN / proxy / máy chủ (dịch vụ ipapi.is).
// Lưu đệm trong DB gốc (dùng chung mọi khách hàng, 30 ngày) để tiết kiệm lượt tra.
// Có API key (tài khoản miễn phí: 1.000 lượt/ngày, có cờ VPN/proxy) → tra theo lô 100 IP.
// Không có key → không tự tra (bản không key chỉ ~30 lượt/ngày, không có cờ VPN).
const TTL = 30 * 86_400_000;
const PRIVATE = /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|::1$|f[cd][0-9a-f]{2}:|fe80:)/i;

export function makeIpGeo({ db, settings, fetchImpl = (...a) => fetch(...a), now = () => Date.now() }) {
  db.exec(`CREATE TABLE IF NOT EXISTS ip_geo (ip TEXT PRIMARY KEY, country TEXT, region TEXT, city TEXT, isp TEXT, asn TEXT,
    is_vpn INTEGER DEFAULT 0, is_proxy INTEGER DEFAULT 0, is_datacenter INTEGER DEFAULT 0, is_tor INTEGER DEFAULT 0, checked_at INTEGER)`);
  // Mạng di động (4G, nhiều người dùng chung IP) và IP có tiền sử lạm dụng — NULL = bản tra cũ chưa có
  for (const c of ['is_mobile', 'is_abuser']) { try { db.exec(`ALTER TABLE ip_geo ADD COLUMN ${c} INTEGER`); } catch { /* đã có */ } }
  const key = () => String(settings.get('ipapi.key') || '').trim();
  const usage = () => { try { const u = JSON.parse(settings.get('ipapi.usage') || '{}'); return u.day === day() ? u : { day: day(), n: 0 }; } catch { return { day: day(), n: 0 }; } };
  const day = () => new Date(now()).toISOString().slice(0, 10); // ipapi.is tính hạn mức theo ngày UTC
  const LIMIT = () => Math.max(0, Number(settings.get('ipapi.daily')) || 1000);
  let busy = null, lastErr = '';

  function get(ips) {
    const out = new Map(); if (!ips.length) return out;
    const u = [...new Set(ips)];
    for (let i = 0; i < u.length; i += 500) { const part = u.slice(i, i + 500); for (const r of db.prepare(`SELECT * FROM ip_geo WHERE ip IN (${part.map(() => '?').join(',')})`).all(...part)) out.set(r.ip, r); }
    return out;
  }
  const toRow = (ip, d) => ({
    ip, country: d?.location?.country || d?.country || '', region: d?.location?.state || d?.region || '', city: d?.location?.city || d?.city || '',
    isp: (typeof d?.company === 'object' ? d?.company?.name : d?.company) || (typeof d?.asn === 'object' ? d?.asn?.org : d?.asn) || '',
    asn: typeof d?.asn === 'object' && d?.asn?.asn ? `AS${d.asn.asn}` : '',
    is_vpn: d?.is_vpn ? 1 : 0, is_proxy: d?.is_proxy ? 1 : 0, is_datacenter: d?.is_datacenter ? 1 : 0, is_tor: d?.is_tor ? 1 : 0,
    is_mobile: d?.is_mobile ? 1 : 0, is_abuser: d?.is_abuser ? 1 : 0, checked_at: now(),
  });
  const save = db.prepare(`INSERT OR REPLACE INTO ip_geo (ip, country, region, city, isp, asn, is_vpn, is_proxy, is_datacenter, is_tor, is_mobile, is_abuser, checked_at)
    VALUES (@ip, @country, @region, @city, @isp, @asn, @is_vpn, @is_proxy, @is_datacenter, @is_tor, @is_mobile, @is_abuser, @checked_at)`);

  // Tra các IP chưa có / đã cũ (chạy nền, không chặn trang). Trả về số IP đã tra.
  async function lookup(ips) {
    const k = key(); if (!k) return 0;
    const fresh = get(ips), need = [...new Set(ips)].filter((ip) => ip && !PRIVATE.test(ip) && !(fresh.get(ip)?.checked_at > now() - TTL && fresh.get(ip)?.is_mobile != null));
    const u = usage(), room = LIMIT() - u.n; if (!need.length || room <= 0) return 0;
    const batch = need.slice(0, Math.min(100, room));
    try {
      const r = await fetchImpl('https://api.ipapi.is', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${k}` }, body: JSON.stringify({ ips: batch }), signal: AbortSignal.timeout(15000) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j?.error || j?.message || `HTTP ${r.status}`);
      let n = 0;
      for (const ip of batch) if (j[ip] && typeof j[ip] === 'object' && !j[ip].error) { save.run(toRow(ip, j[ip])); n++; }
      settings.set({ 'ipapi.usage': JSON.stringify({ day: u.day, n: u.n + batch.length }) });
      lastErr = ''; return n;
    } catch (e) { lastErr = String(e.message || e).slice(0, 200); return 0; }
  }
  // Gọi từ trang danh sách: tra nền các IP đang hiện, không đợi
  function warm(ips) { if (!key() || busy) return; busy = lookup(ips).finally(() => { busy = null; }); }
  function status() { const u = usage(); return { configured: !!key(), used: u.n, limit: LIMIT(), error: lastErr }; }
  function saveKey(k) { settings.set({ 'ipapi.key': String(k || '').trim().slice(0, 200) }); lastErr = ''; return status(); }
  return { get, lookup, warm, status, saveKey, _toRow: toRow };
}
