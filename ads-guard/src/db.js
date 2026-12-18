import { DatabaseSync } from 'node:sqlite';
import { ensureClickLog } from './clicklog.js';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

export function openDb(file = config.dbPath) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  db.path = file;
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
    -- Khách hàng tiềm năng (lead) từ form website hoặc nhập tay
    CREATE TABLE IF NOT EXISTS leads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conv_id INTEGER, session_id TEXT, visitor_id TEXT, ip TEXT, fingerprint TEXT,
      name TEXT, phone TEXT, email TEXT, message TEXT, extra TEXT, form TEXT, page_url TEXT,
      source TEXT,                       -- web | call | zalo | other (nhập tay)
      gclid TEXT, utm_source TEXT, utm_campaign TEXT, utm_term TEXT, referrer TEXT,
      created_at INTEGER,
      quality TEXT DEFAULT 'ok',         -- ok | suspect | spam | dup
      quality_score INTEGER DEFAULT 0, quality_reasons TEXT DEFAULT '[]',
      status TEXT DEFAULT 'new',         -- new | contacted | won | lost | junk
      value REAL DEFAULT 0, note TEXT, updated_at INTEGER, won_at INTEGER,
      won_uploaded INTEGER DEFAULT 0, won_upload_error TEXT,
      notified INTEGER DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_leads_time ON leads(created_at);
    CREATE INDEX IF NOT EXISTS idx_leads_phone ON leads(phone);
    CREATE INDEX IF NOT EXISTS idx_leads_session ON leads(session_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_started ON sessions(started_at);
    CREATE INDEX IF NOT EXISTS idx_sessions_vid ON sessions(visitor_id, started_at);
    -- Số tổng hợp lượt truy cập theo ngày (giữ lại khi chi tiết cũ bị xoá theo chính sách dữ liệu cá nhân)
    CREATE TABLE IF NOT EXISTS site_daily (date TEXT PRIMARY KEY, visits INTEGER, ad_visits INTEGER, org_visits INTEGER, mobile INTEGER, desktop INTEGER, quick INTEGER);
    -- GCLID → chiến dịch / từ khóa (lấy từ click_view của Google Ads)
    CREATE TABLE IF NOT EXISTS gclid_map (
      gclid TEXT PRIMARY KEY, date TEXT, campaign_id TEXT, campaign_name TEXT, ad_group_name TEXT, keyword TEXT, match_type TEXT
    );
    -- GCLID → mẫu quảng cáo (F3.3 thử nghiệm mẫu quảng cáo: lead thật theo từng mẫu)
    CREATE TABLE IF NOT EXISTS gclid_ad (gclid TEXT PRIMARY KEY, date TEXT, ad_group_id TEXT, ad_id TEXT);
    CREATE INDEX IF NOT EXISTS idx_gclid_ad_ad ON gclid_ad(ad_id);
    -- Giám sát website
    CREATE TABLE IF NOT EXISTS monitor_checks (
      url TEXT, at INTEGER, ok INTEGER, status INTEGER, ms INTEGER, error TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_mon ON monitor_checks(url, at);
    CREATE TABLE IF NOT EXISTS monitor_state (
      url TEXT PRIMARY KEY, up INTEGER DEFAULT 1, fails INTEGER DEFAULT 0, slow INTEGER DEFAULT 0,
      since INTEGER, last_at INTEGER, last_status INTEGER, last_ms INTEGER, last_error TEXT
    );
    -- Tỷ lệ hiển thị (chiến dịch Search) theo ngày: mức cạnh tranh
    CREATE TABLE IF NOT EXISTS ads_is_daily (
      date TEXT, campaign_id TEXT, impressions INTEGER, search_is REAL, rank_lost REAL, budget_lost REAL, top_is REAL, abs_top_is REAL,
      PRIMARY KEY (date, campaign_id)
    );
    -- Quy tắc tự động: đề xuất / đã làm trên Google Ads
    CREATE TABLE IF NOT EXISTS rule_actions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      rule TEXT, kind TEXT,              -- kind: pause | enable | device_bid | schedule_bid
      campaign_id TEXT, campaign_name TEXT, params TEXT DEFAULT '{}', reason TEXT, dedupe TEXT UNIQUE,
      status TEXT DEFAULT 'pending',     -- pending | approved | done | failed | rejected | expired
      auto INTEGER DEFAULT 0, notified INTEGER DEFAULT 0,
      created_at INTEGER, decided_at INTEGER, done_at INTEGER, result TEXT,
      resume_at INTEGER                  -- tạm dừng đến hết ngày: lúc tự bật lại
    );
    -- Thông tin phiên đấu giá (đối thủ) tải lên từ Google Ads
    CREATE TABLE IF NOT EXISTS auction_insights (
      period_start TEXT, period_end TEXT, scope TEXT DEFAULT '', domain TEXT,
      impression_share REAL, overlap_rate REAL, position_above REAL, top_of_page REAL, abs_top REAL, outranking REAL,
      uploaded_at INTEGER,
      PRIMARY KEY (period_start, period_end, scope, domain)
    );
    -- Phân tích hằng tuần của trợ lý AI
    CREATE TABLE IF NOT EXISTS ai_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT, created_at INTEGER, period TEXT, trigger TEXT,
      headline TEXT, summary TEXT, actions TEXT DEFAULT '[]', watch TEXT DEFAULT '[]',
      model TEXT, input_tokens INTEGER, output_tokens INTEGER, error TEXT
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
  add('ip_flags', 'shared', 'INTEGER DEFAULT 0');
  add('ip_flags', 'decided_by', 'TEXT');              // ai duyệt chặn / bỏ qua (tên người, "Telegram: …"); trống + auto=1 = hệ thống     // > 0 = IP dùng chung (4G CGNAT / wifi công ty): số thiết bị khác nhau
  add('sessions', 'device', 'TEXT');                  // mobile | desktop | tablet
  add('sessions', 'load_ms', 'INTEGER');              // tốc độ tải trang đầu tiên (LCP) đo trên máy khách
  // Sale: giao lead, thời gian gọi lần đầu, nhắc việc, chăm sóc lại
  add('leads', 'assigned_to', 'TEXT');
  add('leads', 'contacted_at', 'INTEGER');
  add('leads', 'remind_level', 'INTEGER DEFAULT 0');  // 1 = đã nhắc sale, 2 = đã báo quản lý
  add('leads', 'fu_step', 'INTEGER DEFAULT 0');       // số lần đã nhắc chăm sóc lại
  // Xác nhận liên hệ thật (convcheck.js)
  add('conversions', 'gbraid', 'TEXT');               // mã click Google trên iPhone / ứng dụng (không có gclid)
  add('conversions', 'wbraid', 'TEXT');
  add('conversions', 'chk_left', 'INTEGER');          // bấm gọi: 1 = trang bị ẩn ngay sau khi bấm (đã mở trình gọi), 0 = không rời trang
  add('conversions', 'chk_away', 'INTEGER');          // số ms rời trang trước khi quay lại (null = chưa quay lại)
  add('conversions', 'confirmed_at', 'INTEGER');      // lúc xác nhận là liên hệ thật (Zalo OA nhận tin / sale xác nhận)
  add('conversions', 'confirm_src', 'TEXT');          // zalo_oa | sale
  add('conversions', 'handled', 'TEXT');              // hộp liên hệ chờ xử lý: lead | junk | none
  add('conversions', 'handled_at', 'INTEGER');
  add('conversions', 'handled_by', 'TEXT');
  db.exec(`
    CREATE TABLE IF NOT EXISTS lead_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, lead_id INTEGER, at INTEGER, kind TEXT, who TEXT, note TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_lead_log ON lead_log(lead_id);
    -- Sự kiện form (bắt đầu điền / gửi / bỏ dở) — chỉ tên ô, không bao giờ lưu nội dung khách gõ
    CREATE TABLE IF NOT EXISTS page_events (
      sid TEXT, page TEXT, name TEXT, form TEXT, field TEXT, filled INTEGER, at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_page_events ON page_events(at);
    CREATE INDEX IF NOT EXISTS idx_page_events_sid ON page_events(sid);
    -- Điểm bấm (bản đồ click): x theo phần nghìn chiều rộng, y theo phần nghìn chiều cao trang
    CREATE TABLE IF NOT EXISTS click_points (
      page TEXT, dev TEXT, x INTEGER, y INTEGER, doc_h INTEGER, label TEXT, interactive INTEGER, rage INTEGER, at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_click_points ON click_points(page, at);
    -- Thử nghiệm A/B
    CREATE TABLE IF NOT EXISTS ab_tests (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, page TEXT, selector TEXT, variants TEXT, goal TEXT,
      status TEXT DEFAULT 'running', auto_winner INTEGER DEFAULT 1, winner INTEGER, created_at INTEGER, ended_at INTEGER, note TEXT
    );
    CREATE TABLE IF NOT EXISTS ab_exposures (
      test_id INTEGER, variant INTEGER, vid TEXT, sid TEXT, at INTEGER, PRIMARY KEY (test_id, vid)
    );
    -- AI chấm điểm trang đích
    CREATE TABLE IF NOT EXISTS lp_audits (
      id INTEGER PRIMARY KEY AUTOINCREMENT, url TEXT, created_at INTEGER, trigger TEXT, score INTEGER, facts TEXT, ai TEXT,
      input_tokens INTEGER DEFAULT 0, output_tokens INTEGER DEFAULT 0, error TEXT
    );
    -- Chấm SEO 200 yếu tố (seo200.js): kết quả đo tự động + yếu tố tự đánh giá (backlink, lịch sử tên miền…)
    CREATE TABLE IF NOT EXISTS seo_audits (
      id INTEGER PRIMARY KEY AUTOINCREMENT, url TEXT, keyword TEXT, created_at INTEGER, score INTEGER, coverage INTEGER, results TEXT, facts TEXT, ai TEXT,
      input_tokens INTEGER DEFAULT 0, output_tokens INTEGER DEFAULT 0, error TEXT
    );
    CREATE TABLE IF NOT EXISTS seo_manual (factor TEXT PRIMARY KEY, status TEXT, note TEXT, at INTEGER, by_name TEXT);
    -- SEO nâng cao (seokw.js): từ khóa theo dõi thứ hạng, trang chấm lại hằng tuần
    CREATE TABLE IF NOT EXISTS seo_track (query TEXT PRIMARY KEY, added_at INTEGER, by_name TEXT);
    CREATE TABLE IF NOT EXISTS seo_monitor (url TEXT PRIMARY KEY, keyword TEXT, added_at INTEGER, by_name TEXT);
    -- Theo dõi cuộc gọi: số ảo gán cho lượt truy cập + cuộc gọi tổng đài báo về
    CREATE TABLE IF NOT EXISTS number_leases (
      number TEXT, sid TEXT, gclid TEXT, source TEXT, at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_number_leases ON number_leases(number, at);
    CREATE TABLE IF NOT EXISTS calls (
      id INTEGER PRIMARY KEY AUTOINCREMENT, ext_id TEXT UNIQUE, caller TEXT, called TEXT, started_at INTEGER, duration INTEGER,
      status TEXT, recording TEXT, source TEXT, session_id TEXT, gclid TEXT, lead_id INTEGER, created_at INTEGER
    );
    -- Cụm từ tìm kiếm theo từng ngày (để xem từ khóa lãng phí theo khoảng ngày bất kỳ)
    CREATE TABLE IF NOT EXISTS search_terms_daily (
      date TEXT, term TEXT, campaign_id TEXT, campaign_name TEXT, ad_group_id TEXT, ad_group_name TEXT,
      impressions INTEGER, clicks INTEGER, cost REAL, conversions REAL,
      PRIMARY KEY (date, term, campaign_id, ad_group_id)
    );
    CREATE INDEX IF NOT EXISTS idx_search_terms_daily ON search_terms_daily(date);
    -- Chiến dịch mà Ads Guard đã đặt lịch giá thầu (được phép thay lịch đó, không đụng lịch Sếp tự đặt)
    CREATE TABLE IF NOT EXISTS ads_schedule_owned (campaign_id TEXT PRIMARY KEY, at INTEGER);
    -- Danh mục tài khoản quảng cáo (Script bản 7 / Google Ads API): từ khóa đang có, nhóm quảng cáo,
    -- vị trí đặt quảng cáo (Display / Video / PMax), vùng địa lý, quảng cáo bị từ chối, đường link đích
    CREATE TABLE IF NOT EXISTS ads_keywords (ad_group_id TEXT, campaign_id TEXT, text TEXT, match_type TEXT, PRIMARY KEY (ad_group_id, text, match_type));
    CREATE INDEX IF NOT EXISTS idx_ads_keywords_text ON ads_keywords(text);
    CREATE TABLE IF NOT EXISTS ads_ad_groups (
      ad_group_id TEXT PRIMARY KEY, ad_group_name TEXT, campaign_id TEXT, campaign_name TEXT, final_url TEXT, rsa INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS ads_placements (
      placement TEXT, type TEXT, name TEXT, target_url TEXT, campaign_id TEXT, campaign_name TEXT, channel TEXT,
      impressions INTEGER, clicks INTEGER, cost REAL, conversions REAL, PRIMARY KEY (placement, campaign_id)
    );
    CREATE TABLE IF NOT EXISTS ads_geo (
      campaign_id TEXT, campaign_name TEXT, geo_id TEXT, geo_name TEXT, geo_type TEXT, country_id TEXT,
      impressions INTEGER, clicks INTEGER, cost REAL, conversions REAL, PRIMARY KEY (campaign_id, geo_id)
    );
    CREATE TABLE IF NOT EXISTS ads_ad_issues (
      ad_id TEXT PRIMARY KEY, ad_group_id TEXT, ad_group_name TEXT, campaign_id TEXT, campaign_name TEXT, type TEXT,
      approval TEXT, review TEXT, topics TEXT DEFAULT '[]', final_url TEXT, first_seen INTEGER, notified INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS ads_urls (
      url TEXT PRIMARY KEY, ads INTEGER, campaigns TEXT DEFAULT '[]', status INTEGER, ok INTEGER, error TEXT,
      checked_at INTEGER, fails INTEGER DEFAULT 0, bad_since INTEGER, notified INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS inventory_meta (kind TEXT PRIMARY KEY, at INTEGER, source TEXT);
    -- Mẫu quảng cáo AI viết (chờ Sếp xem, sửa rồi đẩy lên Google Ads ở trạng thái tạm dừng)
    CREATE TABLE IF NOT EXISTS rsa_drafts (
      id INTEGER PRIMARY KEY AUTOINCREMENT, ad_group_id TEXT, ad_group_name TEXT, campaign_id TEXT, campaign_name TEXT,
      final_url TEXT, headlines TEXT, descriptions TEXT, path1 TEXT, path2 TEXT, keywords TEXT, note TEXT,
      status TEXT DEFAULT 'draft', action_id INTEGER, created_at INTEGER, input_tokens INTEGER DEFAULT 0, output_tokens INTEGER DEFAULT 0
    );
    -- 59–68: dữ liệu ghép Google Ads × Search Console × GA4
    CREATE TABLE IF NOT EXISTS gsc_query_daily (date TEXT, query TEXT, clicks INTEGER, impressions INTEGER, position REAL, PRIMARY KEY (date, query));
    CREATE INDEX IF NOT EXISTS idx_gsc_qd_query ON gsc_query_daily(query);
    -- Lead Form của Google Ads (adsmore.js): bài gửi chờ chuyển vào Khách hàng; xong thì xoá dữ liệu, chỉ giữ mã lead
    CREATE TABLE IF NOT EXISTS ads_leadforms (id TEXT PRIMARY KEY, at INTEGER, submitted TEXT, campaign_id TEXT, gclid TEXT, data TEXT, lead_id INTEGER);
    -- Kiểm tra lập chỉ mục từng URL (Search Console URL Inspection API, webdeep.js)
    CREATE TABLE IF NOT EXISTS gsc_index (url TEXT PRIMARY KEY, at INTEGER, verdict TEXT, coverage TEXT, indexing TEXT, robots TEXT, fetch TEXT, last_crawl TEXT,
      google_canonical TEXT, user_canonical TEXT, mobile TEXT, link TEXT, error TEXT);
    -- Dữ liệu sâu Google Ads (deepads.js): theo giờ, tuổi, giới tính, vị trí thật trong / ngoài vùng nhắm
    CREATE TABLE IF NOT EXISTS ads_seg_daily (date TEXT, campaign_id TEXT, campaign_name TEXT, dim TEXT, key TEXT, impressions INTEGER, clicks INTEGER, cost REAL, conversions REAL, conv_value REAL,
      PRIMARY KEY (date, campaign_id, dim, key));
    CREATE INDEX IF NOT EXISTS idx_ads_seg_dim ON ads_seg_daily(dim, date);
    -- Cuộc gọi từ quảng cáo / tiện ích gọi do Google ghi nhận (call_view; không có số khách, chỉ mã vùng)
    CREATE TABLE IF NOT EXISTS ads_calls (id TEXT PRIMARY KEY, started TEXT, ended TEXT, duration INTEGER, status TEXT, type TEXT, area TEXT, country TEXT, display TEXT,
      campaign_id TEXT, campaign_name TEXT);
    CREATE TABLE IF NOT EXISTS ads_device_daily (date TEXT, campaign_id TEXT, campaign_name TEXT, device TEXT, impressions INTEGER, clicks INTEGER, cost REAL, conversions REAL,
      PRIMARY KEY (date, campaign_id, device));
    CREATE TABLE IF NOT EXISTS ads_conv_actions (id TEXT PRIMARY KEY, name TEXT, status TEXT, type TEXT, category TEXT, primary_goal INTEGER, counting TEXT,
      lookback INTEGER, in_conv INTEGER, origin TEXT, all_conv REAL, conv REAL, updated_at INTEGER);
    CREATE TABLE IF NOT EXISTS ga4_landing (campaign TEXT, page TEXT, device TEXT, sessions INTEGER, engaged INTEGER, avg_duration REAL, key_events REAL, pages_per REAL,
      from_date TEXT, to_date TEXT, PRIMARY KEY (campaign, page, device));
    -- Cơ hội đã bỏ qua / đã làm, và từ khóa đang theo dõi sau khi giảm thầu
    CREATE TABLE IF NOT EXISTS insight_state (key TEXT PRIMARY KEY, status TEXT, note TEXT, at INTEGER);
    -- SEO mở rộng (seoplus.js): viết lại title/mô tả + đo trước/sau, kế hoạch nội dung, cảnh báo tức thì
    CREATE TABLE IF NOT EXISTS seo_rewrites (
      id INTEGER PRIMARY KEY AUTOINCREMENT, url TEXT, query TEXT, created_at INTEGER, cur_title TEXT, cur_desc TEXT, suggestions TEXT, ai INTEGER DEFAULT 0,
      status TEXT DEFAULT 'draft', applied_at INTEGER, new_title TEXT, new_desc TEXT, by_name TEXT,
      base_clicks REAL, base_impr REAL, base_ctr REAL, base_pos REAL,
      after_from TEXT, after_to TEXT, after_clicks REAL, after_impr REAL, after_ctr REAL, after_pos REAL, measured_at INTEGER,
      input_tokens INTEGER DEFAULT 0, output_tokens INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS seo_briefs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, query TEXT UNIQUE, source TEXT, reason TEXT, status TEXT DEFAULT 'idea', week TEXT, brief TEXT, ai INTEGER DEFAULT 0,
      url TEXT, task_id INTEGER, created_at INTEGER, updated_at INTEGER, by_name TEXT, input_tokens INTEGER DEFAULT 0, output_tokens INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS seo_alerts (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, kind TEXT, key TEXT UNIQUE, level TEXT, text TEXT, url TEXT);
    -- Thứ hạng trên Google của mình + đối thủ + AI Overview cho từ khóa đang theo dõi (dịch vụ SERP, seoserp.js)
    CREATE TABLE IF NOT EXISTS seo_serp (query TEXT, date TEXT, our_pos INTEGER, our_url TEXT, rivals TEXT, top TEXT, ai_overview INTEGER, ai_cited INTEGER, ai_sources TEXT, features TEXT,
      PRIMARY KEY (query, date));
    -- Google Business Profile (seolocal.js)
    CREATE TABLE IF NOT EXISTS gbp_daily (date TEXT, location TEXT, metric TEXT, value REAL, PRIMARY KEY (date, location, metric));
    CREATE TABLE IF NOT EXISTS gbp_reviews (id TEXT PRIMARY KEY, location TEXT, rating INTEGER, comment TEXT, created TEXT, replied INTEGER, reply TEXT, author TEXT, seen_at INTEGER, notified INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS gbp_keywords (month TEXT, location TEXT, keyword TEXT, value INTEGER, threshold INTEGER, PRIMARY KEY (month, location, keyword));
    CREATE TABLE IF NOT EXISTS seo_watch (query TEXT PRIMARY KEY, action TEXT, started TEXT, base_paid REAL, base_org REAL, base_cost REAL, base_days INTEGER, at INTEGER, by_name TEXT);
    -- 🔬 đợt 5: ghép lead ↔ click quảng cáo / lượt bấm / cuộc gọi / khách quay lại
    CREATE INDEX IF NOT EXISTS idx_leads_gclid ON leads(gclid);
    CREATE INDEX IF NOT EXISTS idx_leads_conv ON leads(conv_id);
    CREATE INDEX IF NOT EXISTS idx_leads_vid ON leads(visitor_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_conv_vid ON conversions(visitor_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_conv_sid ON conversions(session_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_gbraid ON sessions(gbraid) WHERE gbraid IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_sessions_wbraid ON sessions(wbraid) WHERE wbraid IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_conv_gclid ON conversions(gclid) WHERE gclid IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_conv_gbraid ON conversions(gbraid) WHERE gbraid IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_conv_wbraid ON conversions(wbraid) WHERE wbraid IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_calls_session ON calls(session_id, started_at);
    CREATE INDEX IF NOT EXISTS idx_calls_lead ON calls(lead_id, status);
    CREATE INDEX IF NOT EXISTS idx_number_leases_sid ON number_leases(sid);
    -- IP đang bị loại trừ trên Google Ads (ảnh chụp mới nhất từ API / Script) + hàng chờ bỏ chặn qua Script
    CREATE TABLE IF NOT EXISTS ads_ip_blocks (
      campaign_id TEXT, campaign_name TEXT, channel TEXT, status TEXT, ip TEXT, criterion_id TEXT, seen_at INTEGER,
      PRIMARY KEY (campaign_id, ip)
    );
    CREATE INDEX IF NOT EXISTS idx_ads_ip_blocks_ip ON ads_ip_blocks(ip);
    CREATE TABLE IF NOT EXISTS ip_unblock_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT, ip TEXT, campaign_id TEXT, status TEXT DEFAULT 'queued', result TEXT, by TEXT, prev TEXT, created_at INTEGER, done_at INTEGER
    );
  `);
  add('ads_ip_blocks', 'first_seen', 'INTEGER');
  // Lệnh bỏ chặn: thử lại khi lỗi tạm thời (không mất việc khi khởi động lại), lệnh "gỡ hết trong phạm vi dự án" tách theo chiến dịch
  add('ip_unblock_queue', 'attempts', 'INTEGER DEFAULT 0');
  add('ip_unblock_queue', 'next_at', 'INTEGER');
  add('ip_unblock_queue', 'scope_all', 'INTEGER DEFAULT 0'); // 1 = phần của lệnh gỡ khỏi MỌI chiến dịch trong phạm vi dự án
  add('ip_unblock_queue', 'durable', 'INTEGER DEFAULT 0');   // 1 = lệnh tự động: cờ IP giữ "đã chặn" tới khi Google Ads xác nhận gỡ
  // Kết quả chấm lại (tách khỏi trạng thái chặn trên Google Ads): điểm mới, lúc chấm, ghi chú
  add('ip_flags', 'rescore_score', 'INTEGER');
  add('ip_flags', 'rescore_at', 'INTEGER');
  add('ip_flags', 'rescore_note', 'TEXT');      // ngày IP xuất hiện lần đầu (tự xoay vòng gỡ IP cũ nhất)
  // Chống ghi trùng: mã sự kiện do trình duyệt tạo (t.js gửi lại / gửi 2 lần không tạo 2 chuyển đổi)
  add('conversions', 'event_id', 'TEXT');
  // Lệnh Google Ads đang được thực hiện (API) / đã giao cho Script — không chạy 2 lần cùng lúc
  add('rule_actions', 'claimed_at', 'INTEGER');
  add('rule_actions', 'claimed_by', 'TEXT');          // nơi đang giữ lệnh: api / script (thời hạn giữ khác nhau)
  add('rule_actions', 'decided_by', 'TEXT');         // ai duyệt (người / Telegram / tự động)
  add('conversions', 'flag_reason', 'TEXT');
  // 📍 Chuyển đổi theo từng hành động chuyển đổi / chiến dịch / ngày (để tách "Hành động tại địa phương" của Google Maps: chỉ đường, gọi, ghé cửa hàng…)
  db.exec(`CREATE TABLE IF NOT EXISTS ads_conv_daily (date TEXT, campaign_id TEXT, campaign_name TEXT, action_id TEXT, action_name TEXT, category TEXT,
    conversions REAL, all_conv REAL, PRIMARY KEY (date, campaign_id, action_id));`);
  add('calls', 'direction', "TEXT DEFAULT 'in'");     // in | out (sale gọi ra)
  add('calls', 'callback_at', 'INTEGER');            // cuộc gọi nhỡ đã được gọi lại lúc
  add('calls', 'callback_by', 'TEXT');               // out (tổng đài báo gọi ra) | customer (khách gọi lại được) | manual
  add('leads', 'win_score', 'INTEGER');               // 🎯 khả năng chốt 0–100 (leadscore.js)
  add('leads', 'win_reasons', 'TEXT');          // vì sao chuyển đổi bị coi là đáng ngờ / bỏ mã click lạ
  add('sessions', 'schema_v', 'INTEGER');             // phiên bản cấu trúc sự kiện t.js (thiếu = bản cũ trước khi có số phiên bản)
  db.exec(`CREATE TABLE IF NOT EXISTS ingest_stats (date TEXT, kind TEXT, key TEXT, n INTEGER DEFAULT 0, PRIMARY KEY (date, kind, key));`);
  add('rule_actions', 'impact', 'TEXT');
  // F2.2 Giá trị theo chất lượng khách: giá trị đã gửi Google và lần điều chỉnh (RESTATEMENT) gần nhất
  add('conversions', 'retract', 'INTEGER DEFAULT 0');  // rút lại chuyển đổi (protect.js): 1 chờ · 2 đã rút · -1 lỗi
  add('conversions', 'retract_error', 'TEXT');
  add('conversions', 'retract_at', 'INTEGER');
  add('conversions', 'sent_value', 'REAL');
  add('conversions', 'adj_value', 'REAL');
  add('conversions', 'adj_at', 'INTEGER');
  add('conversions', 'adj_error', 'TEXT');             // mô phỏng tác động (JSON): chi phí / chuyển đổi / doanh thu dự kiến
  add('rule_actions', 'need2', 'INTEGER DEFAULT 0');  // thay đổi lớn: cần 2 người khác nhau duyệt
  add('rule_actions', 'level', 'TEXT');               // ma trận duyệt: lead (trưởng nhóm) | exec (Chủ tịch) — src/approvals.js
  add('rule_actions', 'approved1_by', 'TEXT');
  add('rule_actions', 'approved1_at', 'INTEGER');
  add('rule_actions', 'review', 'TEXT');             // đánh giá sau thay đổi (JSON) — dùng để tự hoàn tác
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_conv_event ON conversions(event_id) WHERE event_id IS NOT NULL;
    -- Nhật ký thay đổi ngân sách / trạng thái chiến dịch: ghi TRƯỚC khi gửi Google (giá trị cũ, giá trị mới, ai, vì sao)
    -- và cập nhật SAU khi xong (thành công / lỗi). Dòng còn 'pending' = lệnh đã gửi nhưng không biết kết quả → cần kiểm tra tay.
    CREATE TABLE IF NOT EXISTS ads_change_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, campaign_id TEXT, campaign_name TEXT,
      before TEXT, after TEXT, via TEXT, by TEXT, reason TEXT, ref TEXT,
      status TEXT DEFAULT 'pending', result TEXT, created_at INTEGER, done_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_ads_change_log ON ads_change_log(created_at);
  `);
  ensureClickLog(db); // click ghi qua mẫu theo dõi Google Ads (clicklog.js)
  // Phiên "sinh đôi" do trang gắn mã theo dõi 2 lần → gộp về phiên chính (collector.js)
  db.exec('CREATE TABLE IF NOT EXISTS session_alias (sid TEXT PRIMARY KEY, to_sid TEXT, at INTEGER)');
  add('seo_audits', 'kind', "TEXT DEFAULT 'own'");       // own | competitor (trang đối thủ để so sánh)
  add('seo_audits', 'trigger', "TEXT DEFAULT 'manual'");  // manual | weekly | compare
  return db;
}
