import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

export function openDb(file = config.dbPath) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;

    -- Mỗi lượt truy cập (session) trên website
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      visitor_id TEXT, ip TEXT, user_agent TEXT, fingerprint TEXT,
      gclid TEXT, gbraid TEXT, wbraid TEXT,
      utm_source TEXT, utm_medium TEXT, utm_campaign TEXT, utm_term TEXT,
      landing_url TEXT, referrer TEXT,
      timezone TEXT, language TEXT, screen TEXT,
      webdriver INTEGER DEFAULT 0,
      started_at INTEGER, last_seen_at INTEGER,
      duration_ms INTEGER DEFAULT 0, max_scroll INTEGER DEFAULT 0,
      mouse_moves INTEGER DEFAULT 0, key_presses INTEGER DEFAULT 0, clicks INTEGER DEFAULT 0,
      touches INTEGER DEFAULT 0, pageviews INTEGER DEFAULT 0,
      ended INTEGER DEFAULT 0, finalized INTEGER DEFAULT 0,
      fraud_score INTEGER DEFAULT 0, fraud_reasons TEXT DEFAULT '[]'
    );
    -- Hành vi theo từng trang trong session (cộng dồn lên session)
    CREATE TABLE IF NOT EXISTS pages (
      sid TEXT, pid TEXT, url TEXT, duration_ms INTEGER, mouse_moves INTEGER, key_presses INTEGER,
      clicks INTEGER, touches INTEGER, max_scroll INTEGER,
      PRIMARY KEY (sid, pid)
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_ip ON sessions(ip, started_at);
    CREATE INDEX IF NOT EXISTS idx_sessions_fp ON sessions(fingerprint, started_at);
    CREATE INDEX IF NOT EXISTS idx_sessions_gclid ON sessions(gclid);
    CREATE INDEX IF NOT EXISTS idx_sessions_last ON sessions(last_seen_at);

    -- Chuyển đổi trên website (form, gọi điện, Zalo, mua hàng...)
    CREATE TABLE IF NOT EXISTS conversions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT, visitor_id TEXT, ip TEXT,
      name TEXT, value REAL DEFAULT 0, currency TEXT DEFAULT 'VND',
      gclid TEXT, utm_source TEXT, utm_campaign TEXT, page_url TEXT, meta TEXT,
      created_at INTEGER,
      uploaded_to_ads INTEGER DEFAULT 0, upload_error TEXT,
      suspicious INTEGER DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_conv_time ON conversions(created_at);

    -- IP bị nghi click ảo, chờ Sếp duyệt
    CREATE TABLE IF NOT EXISTS ip_flags (
      ip TEXT PRIMARY KEY,
      score INTEGER, reasons TEXT, ad_clicks INTEGER, sessions INTEGER,
      first_seen INTEGER, last_seen INTEGER,
      status TEXT DEFAULT 'pending',   -- pending | approved | rejected | pushed | push_failed
      decided_at INTEGER, push_result TEXT
    );

    -- Dữ liệu kéo từ Google
    CREATE TABLE IF NOT EXISTS ads_daily (
      date TEXT, campaign_id TEXT, campaign_name TEXT, channel TEXT, status TEXT,
      impressions INTEGER, clicks INTEGER, cost REAL, conversions REAL, conv_value REAL,
      invalid_clicks INTEGER, budget REAL,
      PRIMARY KEY (date, campaign_id)
    );
    CREATE TABLE IF NOT EXISTS ga4_daily (
      date TEXT, channel TEXT, sessions INTEGER, users INTEGER, engaged_sessions INTEGER,
      conversions REAL, revenue REAL,
      PRIMARY KEY (date, channel)
    );
    CREATE TABLE IF NOT EXISTS gsc_daily (
      date TEXT PRIMARY KEY, clicks INTEGER, impressions INTEGER, ctr REAL, position REAL
    );
    CREATE TABLE IF NOT EXISTS gsc_queries (
      query TEXT PRIMARY KEY, clicks INTEGER, impressions INTEGER, ctr REAL, position REAL, updated_at INTEGER
    );
    -- Cụm từ tìm kiếm khách gõ (30 ngày gần nhất) để tìm từ khóa lãng phí
    CREATE TABLE IF NOT EXISTS search_terms (
      term TEXT, campaign_id TEXT, campaign_name TEXT, ad_group_id TEXT, ad_group_name TEXT,
      impressions INTEGER, clicks INTEGER, cost REAL, conversions REAL, updated_at INTEGER,
      PRIMARY KEY (term, campaign_id, ad_group_id)
    );
    -- Từ khóa phủ định chờ đẩy vào Google Ads
    CREATE TABLE IF NOT EXISTS neg_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT, campaign_id TEXT, campaign_name TEXT, text TEXT, match_type TEXT,
      status TEXT DEFAULT 'approved', result TEXT, created_at INTEGER, done_at INTEGER,
      UNIQUE (campaign_id, text, match_type)
    );
    -- Chống gửi trùng cảnh báo Telegram
    CREATE TABLE IF NOT EXISTS alerts_sent (key TEXT PRIMARY KEY, at INTEGER);
    -- Cài đặt nhập từ trang quản trị
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER);
    CREATE TABLE IF NOT EXISTS sync_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT, ok INTEGER, message TEXT, at INTEGER
    );
  `);
  // Nâng cấp CSDL cũ: thêm cột mới nếu chưa có
  const cols = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  const add = (t, col, def) => { if (!cols(t).includes(col)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${col} ${def}`); };
  add('ip_flags', 'kind', "TEXT DEFAULT 'ip'");      // ip | range (dải /24)
  add('ip_flags', 'auto', 'INTEGER DEFAULT 0');       // 1 = hệ thống tự duyệt
  add('ip_flags', 'notified', 'INTEGER DEFAULT 0');   // đã báo Telegram
  add('sessions', 'device', 'TEXT');                  // mobile | desktop | tablet
  return db;
}
