// Danh mục tài khoản quảng cáo do Google Ads Script (bản 7) hoặc Google Ads API gửi về:
// từ khóa đang có, nhóm quảng cáo + link đích, vị trí đặt quảng cáo, vùng địa lý, quảng cáo bị từ chối, đường link đích.
// Mỗi loại gửi về là danh sách ĐẦY ĐỦ → thay toàn bộ bảng tương ứng.

const str = (v, n = 300) => String(v ?? '').slice(0, n);
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const isUrl = (u) => /^https?:\/\/[^\s]{3,}$/i.test(String(u || ''));

function stamp(db, kind, source, now) {
  db.prepare('INSERT OR REPLACE INTO inventory_meta (kind, at, source) VALUES (?,?,?)').run(kind, now, source);
}
export function inventoryAt(db, kind) {
  return db.prepare('SELECT at FROM inventory_meta WHERE kind = ?').get(kind)?.at || null;
}

function tx(db, fn) {
  db.exec('BEGIN');
  try { fn(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// Chuẩn hóa từ khóa để so trùng: chữ thường, bỏ ký hiệu khớp [ ] " +
export const normKw = (s) => String(s || '').normalize('NFC').toLowerCase().replace(/[[\]"+]/g, ' ').replace(/\s+/g, ' ').trim();

// Vị trí đặt quảng cáo → tiêu chí loại trừ cấp tài khoản của Google Ads
export function placementCriterion(placement, type) {
  const p = String(placement || '').trim();
  if (!p) return null;
  if (type === 'MOBILE_APPLICATION' || /^mobileapp::/i.test(p)) {
    const appId = p.replace(/^mobileapp::/i, '');
    return /^[12]-[\w.-]+$/.test(appId) ? { mobileApplication: { appId } } : null;
  }
  if (type === 'YOUTUBE_CHANNEL' || /youtube\.com\/channel\//i.test(p)) {
    const id = (/(UC[\w-]{20,})/.exec(p) || [])[1];
    return id ? { youtubeChannel: { channelId: id } } : null;
  }
  if (type === 'YOUTUBE_VIDEO' || /youtube\.com\/video\//i.test(p)) {
    const id = (/video\/([\w-]{11})/.exec(p) || [])[1];
    return id ? { youtubeVideo: { videoId: id } } : null;
  }
  if (type === 'WEBSITE' || /^[\w.-]+\.[a-z]{2,}(\/.*)?$/i.test(p)) return { placement: { url: p.replace(/^https?:\/\//i, '') } };
  return null; // danh mục ứng dụng, Google tự chọn… → không loại trừ được theo cách này
}

export function saveInventory(db, b, { source = 'script', now = Date.now() } = {}) {
  const out = {};
  if (Array.isArray(b.keywords)) {
    const ins = db.prepare('INSERT OR IGNORE INTO ads_keywords VALUES (?,?,?,?)');
    tx(db, () => {
      db.exec('DELETE FROM ads_keywords');
      for (const k of b.keywords.slice(0, 100_000)) if (k && k.text) ins.run(str(k.ad_group_id, 30), str(k.campaign_id, 30), normKw(k.text).slice(0, 100), str(k.match_type, 20));
    });
    stamp(db, 'keywords', source, now); out.keywords = b.keywords.length;
  }
  if (Array.isArray(b.ad_groups)) {
    const ins = db.prepare('INSERT OR REPLACE INTO ads_ad_groups VALUES (?,?,?,?,?,?)');
    tx(db, () => {
      db.exec('DELETE FROM ads_ad_groups');
      for (const g of b.ad_groups.slice(0, 20_000)) if (g && g.ad_group_id) ins.run(str(g.ad_group_id, 30), str(g.ad_group_name), str(g.campaign_id, 30), str(g.campaign_name), isUrl(g.final_url) ? str(g.final_url, 1000) : '', num(g.rsa));
    });
    stamp(db, 'ad_groups', source, now); out.ad_groups = b.ad_groups.length;
  }
  if (Array.isArray(b.placements)) {
    const ins = db.prepare(`INSERT INTO ads_placements VALUES (?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(placement, campaign_id) DO UPDATE SET impressions = impressions + excluded.impressions, clicks = clicks + excluded.clicks, cost = cost + excluded.cost, conversions = conversions + excluded.conversions`);
    tx(db, () => {
      db.exec('DELETE FROM ads_placements');
      for (const p of b.placements.slice(0, 20_000)) {
        if (!p || !p.placement) continue;
        ins.run(str(p.placement, 500), str(p.type, 40), str(p.name, 300), str(p.target_url, 1000), str(p.campaign_id, 30), str(p.campaign_name), str(p.channel, 40),
          num(p.impressions), num(p.clicks), num(p.cost), num(p.conversions));
      }
    });
    stamp(db, 'placements', source, now); out.placements = b.placements.length;
  }
  if (Array.isArray(b.geo)) {
    const ins = db.prepare(`INSERT INTO ads_geo VALUES (?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(campaign_id, geo_id) DO UPDATE SET impressions = impressions + excluded.impressions, clicks = clicks + excluded.clicks, cost = cost + excluded.cost, conversions = conversions + excluded.conversions`);
    tx(db, () => {
      db.exec('DELETE FROM ads_geo');
      for (const g of b.geo.slice(0, 50_000)) {
        if (!g || !g.geo_id || !g.campaign_id) continue;
        ins.run(str(g.campaign_id, 30), str(g.campaign_name), str(g.geo_id, 60), str(g.geo_name, 200), str(g.geo_type, 40), str(g.country_id, 20),
          num(g.impressions), num(g.clicks), num(g.cost), num(g.conversions));
      }
    });
    stamp(db, 'geo', source, now); out.geo = b.geo.length;
  }
  if (Array.isArray(b.ads)) {
    // Quảng cáo đang chạy mà chưa được duyệt đầy đủ; giữ lại thời điểm phát hiện + trạng thái đã báo Telegram
    const up = db.prepare(`INSERT INTO ads_ad_issues (ad_id, ad_group_id, ad_group_name, campaign_id, campaign_name, type, approval, review, topics, final_url, first_seen, notified)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,0)
      ON CONFLICT(ad_id) DO UPDATE SET ad_group_name = excluded.ad_group_name, campaign_name = excluded.campaign_name, review = excluded.review, topics = excluded.topics,
        final_url = excluded.final_url, notified = CASE WHEN approval = excluded.approval THEN notified ELSE 0 END, approval = excluded.approval`);
    tx(db, () => {
      const seen = [];
      for (const a of b.ads.slice(0, 5000)) {
        if (!a || !a.ad_id) continue;
        const topics = (Array.isArray(a.topics) ? a.topics : []).slice(0, 8).map((t) => str(t, 80));
        up.run(str(a.ad_id, 30), str(a.ad_group_id, 30), str(a.ad_group_name), str(a.campaign_id, 30), str(a.campaign_name), str(a.type, 60),
          str(a.approval, 40), str(a.review, 40), JSON.stringify(topics), isUrl(a.final_url) ? str(a.final_url, 1000) : '', now);
        seen.push(str(a.ad_id, 30));
      }
      db.exec('CREATE TEMP TABLE IF NOT EXISTS _seen (id TEXT PRIMARY KEY)'); db.exec('DELETE FROM _seen');
      const s = db.prepare('INSERT OR IGNORE INTO _seen VALUES (?)'); for (const id of seen) s.run(id);
      db.exec('DELETE FROM ads_ad_issues WHERE ad_id NOT IN (SELECT id FROM _seen)');
    });
    stamp(db, 'ads', source, now); out.ads = b.ads.length;
  }
  if (Array.isArray(b.urls)) {
    const up = db.prepare(`INSERT INTO ads_urls (url, ads, campaigns) VALUES (?,?,?)
      ON CONFLICT(url) DO UPDATE SET ads = excluded.ads, campaigns = excluded.campaigns`);
    tx(db, () => {
      const keep = [];
      for (const u of b.urls.slice(0, 500)) {
        if (!u || !isUrl(u.url)) continue;
        up.run(str(u.url, 1000), num(u.ads), JSON.stringify((Array.isArray(u.campaigns) ? u.campaigns : []).slice(0, 10).map((c) => str(c, 200))));
        keep.push(str(u.url, 1000));
      }
      db.exec('CREATE TEMP TABLE IF NOT EXISTS _urls (u TEXT PRIMARY KEY)'); db.exec('DELETE FROM _urls');
      const s = db.prepare('INSERT OR IGNORE INTO _urls VALUES (?)'); for (const u of keep) s.run(u);
      db.exec('DELETE FROM ads_urls WHERE url NOT IN (SELECT u FROM _urls)');
    });
    stamp(db, 'urls', source, now); out.urls = b.urls.length;
  }
  return out;
}
