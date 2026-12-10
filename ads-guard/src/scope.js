// Tách dự án theo chiến dịch: 1 tài khoản Google Ads chạy cho nhiều website → mỗi dự án chỉ giữ chiến dịch của mình.
// Cách làm: mỗi lần nhận dữ liệu (Google Ads API hoặc Script) ghi danh mục chiến dịch của cả tài khoản, rồi xoá
// các dòng thuộc chiến dịch không được chọn. Mọi báo cáo / KPI / quy tắc phía sau tự đúng, không đếm trùng.
import { config } from './config.js';

// Bảng có cột campaign_id chứa số liệu / danh mục lấy từ Google Ads
export const SCOPED_TABLES = ['ads_daily', 'ads_conv_daily', 'search_terms', 'search_terms_daily', 'ads_is_daily', 'gclid_map', 'ads_keywords', 'ads_ad_groups',
  'ads_placements', 'ads_geo', 'ads_ad_issues', 'ads_device_daily', 'ads_ip_blocks', 'ads_changes', 'change_impact'];

const hostOf = (u) => { try { return new URL(/^https?:\/\//i.test(u) ? u : 'https://' + u).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } };

export function ensureCatalog(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS ads_campaign_catalog (
    campaign_id TEXT PRIMARY KEY, name TEXT, channel TEXT, status TEXT, domains TEXT DEFAULT '[]', cost30 REAL DEFAULT 0, seen_at INTEGER)`);
}
const exists = (db, t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);

// Ghi danh mục chiến dịch của cả tài khoản (trước khi lọc)
export function updateCatalog(db, now = Date.now()) {
  ensureCatalog(db);
  const up = db.prepare(`INSERT INTO ads_campaign_catalog (campaign_id, name, channel, status, cost30, seen_at) VALUES (?,?,?,?,?,?)
    ON CONFLICT(campaign_id) DO UPDATE SET name = excluded.name, channel = excluded.channel, status = excluded.status, cost30 = excluded.cost30, seen_at = excluded.seen_at`);
  const from = new Date(now - 30 * 86400_000 + 7 * 3600_000).toISOString().slice(0, 10);
  for (const r of db.prepare(`SELECT campaign_id, MAX(campaign_name) name, MAX(channel) channel,
      (SELECT status FROM ads_daily d2 WHERE d2.campaign_id = d.campaign_id ORDER BY date DESC LIMIT 1) status,
      SUM(CASE WHEN date >= ? THEN cost ELSE 0 END) cost30 FROM ads_daily d GROUP BY campaign_id`).all(from)) {
    up.run(String(r.campaign_id), r.name || '', r.channel || '', r.status || '', r.cost30 || 0, now);
  }
  // Tên miền đích của từng chiến dịch (từ nhóm quảng cáo / quảng cáo) → gợi ý dự án
  const doms = new Map();
  const add = (cid, url) => { const h = hostOf(url); if (cid && h) { const s = doms.get(String(cid)) || new Set(); s.add(h); doms.set(String(cid), s); } };
  if (exists(db, 'ads_ad_groups')) for (const r of db.prepare("SELECT campaign_id, final_url FROM ads_ad_groups WHERE final_url != ''").all()) add(r.campaign_id, r.final_url);
  if (exists(db, 'ads_ad_issues')) for (const r of db.prepare("SELECT campaign_id, final_url FROM ads_ad_issues WHERE final_url != ''").all()) add(r.campaign_id, r.final_url);
  const ins = db.prepare('INSERT OR IGNORE INTO ads_campaign_catalog (campaign_id, name, seen_at) VALUES (?, ?, ?)');
  const setD = db.prepare('UPDATE ads_campaign_catalog SET domains = ? WHERE campaign_id = ?');
  if (exists(db, 'ads_ad_groups')) for (const r of db.prepare('SELECT campaign_id, MAX(campaign_name) n FROM ads_ad_groups GROUP BY campaign_id').all()) ins.run(String(r.campaign_id), r.n || '', now);
  for (const [cid, s] of doms) setD.run(JSON.stringify([...s].slice(0, 10)), cid);
}

// Xoá dữ liệu của chiến dịch không thuộc dự án. Trả số dòng đã xoá.
export function pruneOutOfScope(db, ids = config.ads.campaigns) {
  if (!ids || !ids.length) return 0;
  const ph = ids.map(() => '?').join(',');
  let n = 0;
  for (const t of SCOPED_TABLES) {
    if (!exists(db, t)) continue;
    // Thay đổi cấp tài khoản (không gắn chiến dịch) vẫn giữ
    n += db.prepare(`DELETE FROM ${t} WHERE campaign_id IS NOT NULL AND campaign_id != '' AND CAST(campaign_id AS TEXT) NOT IN (${ph})`).run(...ids.map(String)).changes;
  }
  // Link đích: lưu theo tên chiến dịch
  if (exists(db, 'ads_urls')) {
    ensureCatalog(db);
    const names = new Set(db.prepare(`SELECT name FROM ads_campaign_catalog WHERE campaign_id IN (${ph})`).all(...ids.map(String)).map((r) => r.name));
    for (const r of db.prepare('SELECT url, campaigns FROM ads_urls').all()) {
      let cs = []; try { cs = JSON.parse(r.campaigns || '[]'); } catch { cs = []; }
      if (cs.length && !cs.some((c) => names.has(c))) n += db.prepare('DELETE FROM ads_urls WHERE url = ?').run(r.url).changes;
    }
  }
  return n;
}

// Gọi sau mỗi lần nhận dữ liệu Google Ads
export function applyScope(db) {
  try { updateCatalog(db); return pruneOutOfScope(db); } catch (e) { console.error('[scope]', e.message); return 0; }
}

// Chiến dịch có được tác động (chặn IP, giá thầu, lịch…) không
export function inScope(id) {
  const ids = config.ads.campaigns;
  if (!ids || !ids.length) return true;
  return ids.includes(String(id).split('/').pop());
}
// Chặn IP: giới hạn trong dự án khi đã chọn chiến dịch và chưa chọn "toàn tài khoản"
export const ipScoped = () => !!(config.ads.campaigns?.length) && config.ads.ipScope !== 'account';

// Danh mục cho trang Cài đặt: chiến dịch, đang thuộc dự án nào, gợi ý theo tên miền website của dự án
export function catalogView(db, { origins = [], others = [] } = {}) {
  ensureCatalog(db);
  const mine = new Set(config.ads.campaigns || []);
  const hosts = new Set(origins.map(hostOf).filter(Boolean));
  const owner = new Map(); for (const o of others) for (const id of o.ids) owner.set(String(id), o.name);
  const rows = db.prepare('SELECT * FROM ads_campaign_catalog ORDER BY (status = \'ENABLED\') DESC, cost30 DESC, name').all();
  return {
    selected: [...mine], ipScope: config.ads.ipScope || 'own',
    items: rows.map((r) => {
      let d = []; try { d = JSON.parse(r.domains || '[]'); } catch { d = []; }
      return { id: r.campaign_id, name: r.name, channel: r.channel, status: r.status, cost30: Math.round(r.cost30 || 0), domains: d,
        selected: mine.has(r.campaign_id), suggested: d.some((h) => hosts.has(h)), otherProject: owner.get(r.campaign_id) || null };
    }),
  };
}
