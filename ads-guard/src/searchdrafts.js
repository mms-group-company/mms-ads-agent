// 📝 Luồng tạo chiến dịch Search có duyệt: Lưu bản nháp → Gửi duyệt → Duyệt → Kiểm tra với Google (validateOnly) → Tạo ở trạng thái TẠM DỪNG.
// - Bản nháp lưu trong CSDL của dự án, gắn với tài khoản Google Ads; mở lại và sửa được.
// - Quyền kiểm ở máy chủ (route + trong module): sửa / gửi duyệt / kiểm tra / tạo = ads.edit; duyệt / từ chối = ads.approve.
// - Sửa tài khoản, ngân sách, tiền tệ, địa bàn, URL hoặc mục tiêu chuyển đổi sau khi duyệt → tự quay về "Chờ duyệt" (duyệt lại).
// - Chống tạo trùng: giành quyền tạo bằng 1 lệnh UPDATE nguyên tử (bấm 2 lần / gửi đồng thời chỉ 1 lượt chạy); hết giờ chờ mà chưa rõ
//   kết quả → "Chưa rõ kết quả", đối soát với Google bằng tên ngân sách duy nhất trước khi cho tạo lại.
// - Chỉ tạo ở trạng thái PAUSED; bật chiến dịch vẫn qua bước "Kiểm tra & bật".
import crypto from 'node:crypto';
import { FieldError, geoKey, splitArea, urlKey, scheduleText, normHours, policyCheck, BID_CHOICES } from './setup.js';

export const STATUS = { draft: 'Nháp', submitted: 'Chờ duyệt', approved: 'Đã duyệt', creating: 'Đang tạo', unknown: 'Chưa rõ kết quả — đang đối soát', created: 'Đã tạo (TẠM DỪNG)' };
const CURRENCIES = ['VND', 'USD'];
const LOCKED = new Set(['creating', 'unknown', 'created']);
const CRIT_LABEL = { customerId: 'tài khoản Ads', budget: 'ngân sách', currency: 'tiền tệ', area: 'địa bàn', urls: 'URL trang đích', goals: 'mục tiêu chuyển đổi' };
const STALE_MS = 5 * 60_000, RECHECK_MS = 2 * 60_000;
const sha = (o) => crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex').slice(0, 24);
const clean = (s, n = 200) => String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, n);
const money = (v) => (typeof v === 'number' ? Math.round(v) : Number(String(v ?? '').replace(/(₫|đ|vnd|usd|\$)\s*$/i, '').replace(/[.,\s]/g, '')) || 0);
const isNet = (e) => e?.code === 'NETWORK' || (Number(e?.status) >= 500) || /timeout|abort/i.test(String(e?.name || ''));

// Mẫu B2B: TMTC — thiết bị garage / tiệm rửa xe. Ngân sách, URL, địa bàn là DỮ LIỆU MẪU, sửa trước khi gửi duyệt.
export const TMTC_BRANDS = ['Ritian', 'Peak', 'Guangli', 'Heshbon'];
export function tmtcTemplate() {
  const g = (name, url, path1, kws, headlines, descriptions) => ({ name, final_url: url, keywords: kws.map(([text, match = 'PHRASE']) => ({ text, match, on: true })), ad: { headlines, descriptions, path1, path2: '' } });
  return {
    name: 'Search – TMTC – Thiết bị garage (mẫu)', template: 'tmtc', sample: true, brands: TMTC_BRANDS, budget: 500000, currency: 'VND', maxCpc: 15000, area: 'Hà Nội, Hồ Chí Minh', nationwide: false,
    hours: { from: 7, to: 19, days: [0, 1, 2, 3, 4, 5] }, goals: [],
    groups: [
      g('Cầu nâng 1 trụ', 'https://tmtc.example/cau-nang-1-tru', 'cau-nang-1-tru', [
        ['cầu nâng 1 trụ'], ['cầu nâng 1 trụ', 'EXACT'], ['giá cầu nâng 1 trụ'], ['cầu nâng 1 trụ rửa xe'], ['cầu nâng rửa xe 1 trụ'],
        ['cầu nâng 1 trụ cũ'], ['thanh lý cầu nâng 1 trụ'], ['cầu nâng cũ thanh lý'], ['cầu nâng heshbon'], ['cầu nâng peak']],
      ['Cầu nâng 1 trụ rửa xe', 'Báo giá cầu nâng 1 trụ', 'Cầu nâng 1 trụ chính hãng', 'Cầu nâng Heshbon, Peak', 'Có cầu nâng cũ, thanh lý', 'Giao lắp tận xưởng',
        'Bảo hành, bảo trì tận nơi', 'Tư vấn chọn cầu nâng', 'Nhận báo giá trong ngày', 'Hỗ trợ lắp đặt, hướng dẫn', 'Cầu nâng cho gara, tiệm rửa', 'Gọi ngay để được tư vấn',
        'Xem máy thực tế tại kho', 'Giá cầu nâng 1 trụ cũ', 'Có xuất hóa đơn VAT'],
      ['Cầu nâng 1 trụ cho tiệm rửa xe, gara. Hàng mới và hàng cũ thanh lý, có bảo hành.', 'Thương hiệu Heshbon, Peak. Tư vấn chọn tải trọng, giao lắp tận xưởng.',
        'Nhận báo giá trong ngày, có xuất hóa đơn VAT. Gọi hoặc nhắn Zalo để được tư vấn.', 'Xem máy thực tế tại kho, hướng dẫn vận hành và bảo trì định kỳ sau lắp đặt.']),
      g('Phòng sơn', 'https://tmtc.example/phong-son', 'phong-son', [
        ['phòng sơn ô tô'], ['phòng sơn ô tô', 'EXACT'], ['giá phòng sơn ô tô'], ['phòng sơn sấy ô tô'], ['buồng sơn ô tô'],
        ['phòng sơn cũ'], ['thanh lý phòng sơn'], ['phòng sơn guangli']],
      ['Phòng sơn ô tô', 'Báo giá phòng sơn ô tô', 'Phòng sơn sấy cho gara', 'Phòng sơn Guangli', 'Có phòng sơn cũ, thanh lý', 'Thiết kế theo mặt bằng xưởng',
        'Lắp đặt, chạy thử tận nơi', 'Tư vấn chọn phòng sơn', 'Nhận báo giá trong ngày', 'Bảo hành, bảo trì định kỳ', 'Buồng sơn sấy cho xưởng', 'Gọi ngay để được tư vấn',
        'Xem phòng sơn đã lắp đặt', 'Giá phòng sơn ô tô cũ', 'Có xuất hóa đơn VAT'],
      ['Phòng sơn sấy ô tô cho gara, xưởng dịch vụ. Hàng mới và hàng cũ thanh lý, có bảo hành.', 'Thương hiệu Guangli. Thiết kế theo mặt bằng xưởng, lắp đặt và chạy thử tận nơi.',
        'Nhận báo giá trong ngày, có xuất hóa đơn VAT. Gọi hoặc nhắn Zalo để được tư vấn.', 'Xem phòng sơn đã lắp đặt thực tế, hướng dẫn vận hành và bảo trì định kỳ.']),
      g('Thiết bị rửa xe', 'https://tmtc.example/thiet-bi-rua-xe', 'thiet-bi-rua-xe', [
        ['thiết bị rửa xe ô tô'], ['thiết bị rửa xe'], ['giá thiết bị rửa xe'], ['máy rửa xe áp lực cao'], ['máy rửa xe công nghiệp'], ['thiết bị mở tiệm rửa xe'],
        ['thiết bị rửa xe cũ'], ['thanh lý thiết bị rửa xe'], ['máy rửa xe ritian']],
      ['Thiết bị rửa xe ô tô', 'Báo giá thiết bị rửa xe', 'Máy rửa xe áp lực cao', 'Máy rửa xe Ritian', 'Trọn bộ mở tiệm rửa xe', 'Có máy cũ, hàng thanh lý',
        'Giao lắp tận nơi', 'Tư vấn setup tiệm rửa xe', 'Nhận báo giá trong ngày', 'Bảo hành, bảo trì tận nơi', 'Máy rửa xe công nghiệp', 'Gọi ngay để được tư vấn',
        'Xem máy thực tế tại kho', 'Thiết bị rửa xe cũ giá tốt', 'Có xuất hóa đơn VAT'],
      ['Thiết bị rửa xe ô tô cho tiệm mới mở và gara. Hàng mới, hàng cũ thanh lý, có bảo hành.', 'Máy rửa xe áp lực cao Ritian. Tư vấn trọn bộ thiết bị theo mặt bằng và ngân sách.',
        'Nhận báo giá trong ngày, có xuất hóa đơn VAT. Gọi hoặc nhắn Zalo để được tư vấn.', 'Xem máy thực tế tại kho, hướng dẫn vận hành và bảo trì định kỳ sau lắp đặt.']),
    ],
    // Gợi ý phủ định: người tìm DỊCH VỤ rửa / sửa / sơn xe (khách lẻ), không phải chủ xưởng mua thiết bị
    negatives: ['rửa xe gần đây', 'tiệm rửa xe gần đây', 'dịch vụ rửa xe', 'giá rửa xe', 'rửa xe giá rẻ', 'rửa xe ô tô gần đây', 'sửa xe', 'sửa xe gần đây', 'gara gần đây',
      'garage gần đây', 'sơn xe gần đây', 'dịch vụ sơn xe', 'giá sơn xe', 'học nghề', 'tuyển dụng', 'việc làm'],
  };
}

// Từ phủ định (cụm từ) chặn mất từ khóa của chính chiến dịch: mọi từ của phủ định xuất hiện liền nhau trong từ khóa
export function negConflicts(groups = [], negatives = []) {
  const toks = (s) => clean(s).toLowerCase().split(/\s+/).filter(Boolean);
  const has = (k, n) => { for (let i = 0; i + n.length <= k.length; i++) if (n.every((w, j) => k[i + j] === w)) return true; return false; };
  const out = [];
  for (const n of negatives) { const N = toks(n); if (!N.length) continue;
    for (const gp of groups) for (const k of gp.keywords || []) if (k.on !== false && has(toks(k.text), N)) out.push({ negative: n, keyword: k.text, group: gp.name }); }
  return out;
}

export function makeSearchDrafts({ db, setup, settings, api, now = () => Date.now(), project = () => ({ id: 0, name: '' }), isApi = () => true }) {
  db.exec(`CREATE TABLE IF NOT EXISTS campaign_drafts (
    id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id TEXT, name TEXT, status TEXT DEFAULT 'draft', data TEXT, version INTEGER DEFAULT 1,
    approval_hash TEXT, approved_by TEXT, approved_at INTEGER, submitted_by TEXT, submitted_at INTEGER, review_note TEXT,
    validated_hash TEXT, validated_at INTEGER, validate_errors TEXT, create_token TEXT, create_started_at INTEGER, create_by TEXT,
    campaign_id TEXT, ads_url TEXT, created_campaign_at INTEGER, last_error TEXT, history TEXT DEFAULT '[]',
    owner_project INTEGER, owner_name TEXT, created_by TEXT, created_at INTEGER, updated_at INTEGER)`);
  const account = () => setup.account();

  // ---------- Chuẩn hoá nội dung nháp (cho phép dở dang) ----------
  function normalize(d = {}) {
    const groups = (Array.isArray(d.groups) ? d.groups : []).slice(0, 20).map((gp) => ({
      name: clean(gp?.name, 80), final_url: clean(gp?.final_url, 1000),
      keywords: (Array.isArray(gp?.keywords) ? gp.keywords : []).slice(0, 80).map((k) => ({ text: clean(k?.text, 80).toLowerCase(), match: ['EXACT', 'PHRASE', 'BROAD'].includes(k?.match) ? k.match : 'PHRASE', on: k?.on !== false, ...(k?.searches != null ? { searches: Number(k.searches) || 0 } : {}) })).filter((k) => k.text),
      ad: gp?.ad ? { headlines: (gp.ad.headlines || []).slice(0, 15).map((x) => clean(x, 60)), descriptions: (gp.ad.descriptions || []).slice(0, 4).map((x) => clean(x, 150)), path1: clean(gp.ad.path1, 15), path2: clean(gp.ad.path2, 15) } : null,
    }));
    let hours = null; try { hours = normHours(d.hours); } catch { hours = d.hours && typeof d.hours === 'object' ? { from: Number(d.hours.from), to: Number(d.hours.to), days: Array.isArray(d.hours.days) ? d.hours.days.map(Number) : [] } : null; }
    return { name: clean(d.name, 120), customerId: String(d.customerId ?? account()).replace(/\D/g, ''), currency: CURRENCIES.includes(String(d.currency || '').toUpperCase()) ? String(d.currency).toUpperCase() : clean(d.currency, 5).toUpperCase() || 'VND',
      budget: d.budget === '' || d.budget == null ? '' : typeof d.budget === 'number' ? d.budget : clean(d.budget, 30), maxCpc: d.maxCpc === '' || d.maxCpc == null ? '' : typeof d.maxCpc === 'number' ? d.maxCpc : clean(d.maxCpc, 30),
      bidding: ['maxclicks', 'maxconv', 'tcpa', 'troas'].includes(d.bidding) ? d.bidding : 'maxclicks', bidTarget: d.bidTarget === '' || d.bidTarget == null ? '' : clean(d.bidTarget, 30),
      language: ['vi', 'en', 'vi+en'].includes(d.language) ? d.language : 'vi',
      area: clean(d.area, 200), nationwide: !!d.nationwide, hours, goals: [...new Set((Array.isArray(d.goals) ? d.goals : []).map((x) => String(x).replace(/[^\w-]/g, '')).filter(Boolean))].slice(0, 10),
      groups, negatives: [...new Set((Array.isArray(d.negatives) ? d.negatives : String(d.negatives || '').split(/[,\n]/)).map((w) => clean(w, 80).toLowerCase()).filter(Boolean))].slice(0, 200),
      brands: [...new Set((Array.isArray(d.brands) ? d.brands : String(d.brands || '').split(/[,;\n]/)).map((b) => clean(b, 30)).filter(Boolean))].slice(0, 12),
      ...(d.template ? { template: clean(d.template, 20) } : {}), ...(d.sample ? { sample: true } : {}) };
  }
  // Các trường "quan trọng": sửa sau khi duyệt → phải duyệt lại
  function critOf(d) {
    return { customerId: d.customerId, budget: money(d.budget), currency: d.currency, bidding: `${d.bidding || 'maxclicks'}:${d.bidTarget || ''}`, area: d.nationwide ? ['*VN*'] : splitArea(d.area).map(geoKey).sort(),
      urls: [...new Set(d.groups.map((g) => urlKey(g.final_url)).filter(Boolean))].sort(), goals: [...d.goals].sort() };
  }
  const critHash = (d) => sha(critOf(d));
  const fullHash = (d) => sha(d);
  const changedCrit = (a, b) => { const A = critOf(a), B = critOf(b); return Object.keys(A).filter((k) => JSON.stringify(A[k]) !== JSON.stringify(B[k])); };

  const row = (id) => db.prepare('SELECT * FROM campaign_drafts WHERE id = ?').get(Number(id));
  function must(id) { const r = row(id); if (!r) throw Object.assign(new Error('Không tìm thấy bản nháp'), { status: 404 }); return r; }
  const dataOf = (r) => { try { return normalize(JSON.parse(r.data || '{}')); } catch { return normalize({}); } };
  const hist = (r, by, what) => JSON.stringify([...(JSON.parse(r.history || '[]')), { at: now(), by: by || '', what }].slice(-40));
  const who = (actor) => clean(actor?.name || actor?.username || actor || '', 80);
  const canDo = (actor, perm) => !actor?.can || actor.can(perm);
  function need(actor, perm) { if (!canDo(actor, perm)) throw Object.assign(new Error(perm === 'ads.approve' ? 'Tài khoản của bạn không có quyền duyệt chiến dịch' : 'Tài khoản của bạn không có quyền sửa chiến dịch'), { status: 403 }); }
  // Bản nháp phải thuộc tài khoản Ads đang gắn với dự án (đổi tài khoản thì nháp cũ không tạo nhầm sang tài khoản mới)
  function sameAccount(d) { const acc = account(); if (acc && d.customerId && d.customerId !== acc) throw new FieldError([{ field: 'customerId', message: `Bản nháp gắn với tài khoản ${d.customerId}, dự án đang dùng tài khoản ${acc}. Đổi tài khoản trong bản nháp (sẽ cần duyệt lại).` }]); }

  function view(r, actor) {
    const d = dataOf(r), C = critHash(d) === r.approval_hash, V = r.validated_hash === fullHash(d);
    return { id: r.id, name: d.name || r.name, status: r.status, statusLabel: STATUS[r.status] || r.status, version: r.version, data: d,
      customerId: d.customerId, approvedBy: r.approved_by, approvedAt: r.approved_at, submittedBy: r.submitted_by, submittedAt: r.submitted_at, reviewNote: r.review_note || '',
      validated: r.status === 'approved' && C && V ? r.validated_at : null, validateErrors: (() => { try { return JSON.parse(r.validate_errors || '[]'); } catch { return []; } })(),
      campaignId: r.campaign_id, adsUrl: r.ads_url, createdCampaignAt: r.created_campaign_at, lastError: r.last_error || '', ownerProject: r.owner_project, ownerName: r.owner_name,
      createdBy: r.created_by, createdAt: r.created_at, updatedAt: r.updated_at, history: JSON.parse(r.history || '[]'),
      otherAccount: !!(account() && d.customerId && d.customerId !== account()),
      can: { edit: canDo(actor, 'ads.edit') && !LOCKED.has(r.status), approve: canDo(actor, 'ads.approve') && r.status === 'submitted',
        validate: canDo(actor, 'ads.edit') && r.status === 'approved', create: canDo(actor, 'ads.edit') && r.status === 'approved' && C && V, reconcile: canDo(actor, 'ads.edit') && (r.status === 'unknown' || r.status === 'creating') } };
  }

  function list(actor, { all = false } = {}) {
    const acc = account();
    const rows = db.prepare('SELECT * FROM campaign_drafts ORDER BY updated_at DESC LIMIT 100').all().filter((r) => all || !acc || !r.customer_id || r.customer_id === acc);
    return { account: acc, api: isApi(), items: rows.map((r) => { const v = view(r, actor); return { id: v.id, name: v.name, status: v.status, statusLabel: v.statusLabel, customerId: v.customerId, campaignId: v.campaignId, updatedAt: v.updatedAt, sample: !!v.data.sample, otherAccount: v.otherAccount }; }),
      can: { edit: canDo(actor, 'ads.edit'), approve: canDo(actor, 'ads.approve') }, goals: goalOptions() };
  }
  const goalOptions = () => db.prepare("SELECT id, name, category, primary_goal FROM ads_conv_actions WHERE status = 'ENABLED' ORDER BY primary_goal DESC, name").all()
    .map((x) => ({ id: String(x.id), name: x.name, category: x.category || '', primary: !!x.primary_goal }));

  // ---------- Lưu nháp: KHÔNG soát lỗi (nháp được dở dang) ----------
  function save(input = {}, actor) {
    need(actor, 'ads.edit');
    const by = who(actor), t = now();
    if (!input.id) {
      const d = normalize(input.template === 'tmtc' ? { ...tmtcTemplate(), ...(input.data || {}) } : input.data || {});
      const p = project();
      const id = Number(db.prepare(`INSERT INTO campaign_drafts (customer_id, name, status, data, owner_project, owner_name, created_by, created_at, updated_at, history)
        VALUES (?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?)`).run(d.customerId, d.name, JSON.stringify(d), p.id || 0, p.name || '', by, t, t, JSON.stringify([{ at: t, by, what: input.template ? `Tạo từ mẫu ${input.template.toUpperCase()}` : 'Tạo bản nháp' }])).lastInsertRowid);
      return view(row(id), actor);
    }
    const r = must(input.id);
    if (LOCKED.has(r.status)) throw Object.assign(new Error(`Bản nháp đang ở trạng thái "${STATUS[r.status]}" — không sửa được`), { status: 409 });
    if (input.version != null && Number(input.version) !== r.version) throw Object.assign(new Error('Bản nháp vừa được người khác sửa — tải lại để xem bản mới nhất trước khi lưu'), { status: 409, code: 'STALE' });
    const before = dataOf(r), d = normalize({ ...input.data, customerId: input.data?.customerId ?? before.customerId });
    let status = r.status, note = r.review_note, what = 'Sửa bản nháp';
    let approved = { by: r.approved_by, at: r.approved_at, hash: r.approval_hash };
    if (r.status === 'approved' || r.status === 'submitted' && r.approval_hash) {
      const ch = changedCrit(before, d);
      if (ch.length && r.status === 'approved') {
        status = 'submitted'; approved = { by: null, at: null, hash: null };
        note = `Đã sửa ${ch.map((k) => CRIT_LABEL[k]).join(', ')} sau khi duyệt — cần duyệt lại`; what = note;
      }
    }
    db.prepare(`UPDATE campaign_drafts SET data = ?, name = ?, customer_id = ?, status = ?, review_note = ?, approved_by = ?, approved_at = ?, approval_hash = ?, version = version + 1, updated_at = ?, history = ? WHERE id = ? AND version = ?`)
      .run(JSON.stringify(d), d.name, d.customerId, status, note, approved.by, approved.at, approved.hash, t, hist(r, by, what), r.id, r.version);
    return view(row(r.id), actor);
  }

  // Soát đầy đủ (dùng khi gửi duyệt / kiểm tra với Google / tạo): lỗi gắn đúng trường
  function check(d) {
    const errs = [];
    try { setup.sanitizePlan({ ...d, budget: d.budget === '' ? '' : String(d.budget), maxCpc: d.maxCpc === '' ? '' : String(d.maxCpc) }); } catch (e) { if (e.fields) errs.push(...e.fields); else errs.push({ field: 'google', message: e.message }); }
    if (!d.customerId) errs.push({ field: 'customerId', message: 'Chưa có tài khoản Google Ads cho dự án — kết nối ở trang Kết nối.' });
    if (!CURRENCIES.includes(d.currency)) errs.push({ field: 'currency', message: `Tiền tệ "${d.currency}" không hợp lệ.` });
    const names = splitArea(d.area);
    if (!names.length && !d.nationwide) errs.push({ field: 'area', message: 'Chưa chọn địa bàn. Nhập tỉnh / thành phục vụ, hoặc chọn rõ "Toàn Việt Nam".' });
    if (names.length && d.nationwide) errs.push({ field: 'area', message: 'Đã chọn "Toàn Việt Nam" nhưng vẫn nhập tỉnh / thành — bỏ một trong hai.' });
    if (!d.name) errs.push({ field: 'name', message: 'Chưa đặt tên chiến dịch.' });
    const opts = new Map(goalOptions().map((x) => [x.id, x]));
    for (const gid of d.goals) if (!opts.has(gid)) errs.push({ field: 'goals', message: `Mục tiêu chuyển đổi ${gid} không còn bật trong tài khoản — đồng bộ lại hoặc chọn mục tiêu khác.` });
    const seen = new Set(); const uniq = []; for (const e of errs) { const k = e.field + '|' + e.message; if (!seen.has(k)) { seen.add(k); uniq.push(e); } }
    return uniq;
  }

  function submit(id, actor) {
    need(actor, 'ads.edit');
    const r = must(id); if (r.status !== 'draft' && r.status !== 'submitted') throw Object.assign(new Error(`Không gửi duyệt được: bản nháp đang "${STATUS[r.status]}"`), { status: 409 });
    const d = dataOf(r), errs = check(d);
    if (errs.length) throw new FieldError(errs);
    db.prepare(`UPDATE campaign_drafts SET status = 'submitted', submitted_by = ?, submitted_at = ?, version = version + 1, updated_at = ?, history = ? WHERE id = ?`).run(who(actor), now(), now(), hist(r, who(actor), 'Gửi duyệt'), r.id);
    return view(row(r.id), actor);
  }
  function approve(id, actor, { note = '' } = {}) {
    need(actor, 'ads.approve');
    const r = must(id); if (r.status !== 'submitted') throw Object.assign(new Error(`Chỉ duyệt được bản đang "Chờ duyệt" (hiện: ${STATUS[r.status]})`), { status: 409 });
    const d = dataOf(r), errs = check(d);
    if (errs.length) throw new FieldError(errs);
    db.prepare(`UPDATE campaign_drafts SET status = 'approved', approval_hash = ?, approved_by = ?, approved_at = ?, review_note = ?, version = version + 1, updated_at = ?, history = ? WHERE id = ? AND status = 'submitted'`)
      .run(critHash(d), who(actor), now(), clean(note, 300), now(), hist(r, who(actor), `Duyệt${note ? `: ${clean(note, 200)}` : ''}`), r.id);
    return view(row(r.id), actor);
  }
  function reject(id, actor, { note = '' } = {}) {
    need(actor, 'ads.approve');
    const r = must(id); if (r.status !== 'submitted') throw Object.assign(new Error('Chỉ trả lại được bản đang "Chờ duyệt"'), { status: 409 });
    if (!clean(note)) throw new FieldError([{ field: 'note', message: 'Ghi lý do trả lại để người soạn sửa đúng chỗ.' }]);
    db.prepare(`UPDATE campaign_drafts SET status = 'draft', review_note = ?, version = version + 1, updated_at = ?, history = ? WHERE id = ?`).run(`Trả lại: ${clean(note, 300)}`, now(), hist(r, who(actor), `Trả lại: ${clean(note, 200)}`), r.id);
    return view(row(r.id), actor);
  }
  function remove(id, actor) {
    need(actor, 'ads.edit');
    const r = must(id); if (r.status !== 'draft') throw Object.assign(new Error('Chỉ xoá được bản đang là Nháp'), { status: 409 });
    db.prepare('DELETE FROM campaign_drafts WHERE id = ?').run(r.id);
    return { ok: true };
  }

  // Màn duyệt: đủ thông tin để người duyệt quyết định mà không phải mở từng ô
  function review(id, actor) {
    const r = must(id), d = dataOf(r), v = view(r, actor), goals = new Map(goalOptions().map((x) => [x.id, x]));
    const groups = d.groups.map((g) => ({ name: g.name, url: g.final_url, keywords: g.keywords.filter((k) => k.on).map((k) => ({ text: k.text, match: k.match })),
      headlines: g.ad?.headlines.filter(Boolean) || [], descriptions: g.ad?.descriptions.filter(Boolean) || [], path: [g.ad?.path1, g.ad?.path2].filter(Boolean).join('/') }));
    return { ...v, summary: {
      account: d.customerId, accountName: settings.get('_adsAccountName') || '', currency: d.currency, budget: money(d.budget) || null, maxCpc: money(d.maxCpc) || null, bidding: BID_CHOICES[d.bidding || 'maxclicks'] + (d.bidding === 'tcpa' ? ` ${money(d.bidTarget).toLocaleString('vi')} ₫` : d.bidding === 'troas' ? ` ${d.bidTarget}%` : ''),
      area: d.nationwide ? 'Toàn Việt Nam (đã chọn rõ)' : splitArea(d.area).join(', ') || '—', schedule: scheduleText(d.hours),
      goals: d.goals.length ? d.goals.map((x) => goals.get(x)?.name || `#${x}`) : ['Mục tiêu mặc định của tài khoản (chưa chọn riêng)'],
      groups, negatives: d.negatives, negConflicts: negConflicts(d.groups, d.negatives),
      policy: policyCheck(d.groups.flatMap((g) => [...(g.ad?.headlines || []).filter(Boolean).map((text) => ({ text, kind: 'headline' })), ...(g.ad?.descriptions || []).filter(Boolean).map((text) => ({ text, kind: 'description' }))])).filter((x) => x.level === 'warn').slice(0, 20),
      sample: !!d.sample, errors: check(d) } };
  }

  // ---------- Kiểm tra với Google (validateOnly: Google soát toàn bộ, không tạo gì) ----------
  async function prepare(r) {
    const d = dataOf(r), errs = check(d);
    sameAccount(d);
    if (errs.length) throw new FieldError(errs);
    const plan = setup.sanitizePlan({ ...d, budget: String(d.budget), maxCpc: d.maxCpc === '' ? '' : String(d.maxCpc) });
    const G = await setup.resolveGeo(plan.area, d.nationwide);
    if (api.fetchAccountCurrency) {
      let cur = null; try { cur = await api.fetchAccountCurrency(); } catch { cur = null; }
      if (cur?.currency && cur.currency !== d.currency) throw new FieldError([{ field: 'currency', message: `Tài khoản Google Ads dùng ${cur.currency}, bản nháp ghi ${d.currency} — ngân sách sẽ bị hiểu sai. Sửa tiền tệ / ngân sách (cần duyệt lại).` }]);
      if (cur?.name) settings.set({ _adsAccountName: cur.name });
    }
    const sched = (h) => (h ? h.days.map((x) => ({ day: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'][x], from: h.from, to: h.to })) : []);
    return { d, plan, G, payload: { ...plan, geo: G.geo, nationwide: G.nationwide, schedule: sched(plan.hours) } };
  }
  async function validate(id, actor) {
    need(actor, 'ads.edit');
    if (!isApi()) throw new Error('Cần Google Ads API để kiểm tra với Google. Tài khoản chạy Script: tải file Google Ads Editor.');
    const r = must(id); if (r.status !== 'approved') throw Object.assign(new Error('Cần được duyệt trước khi kiểm tra với Google'), { status: 409 });
    const { d, payload } = await prepare(r);
    if (critHash(d) !== r.approval_hash) throw Object.assign(new Error('Nội dung quan trọng đã đổi sau khi duyệt — cần duyệt lại'), { status: 409 });
    try {
      await api.createSearchCampaign({ ...payload, validateOnly: true });
    } catch (e) {
      const fields = e.fields?.length ? e.fields : [{ field: 'google', message: String(e.message).slice(0, 300) }];
      db.prepare('UPDATE campaign_drafts SET validated_hash = NULL, validated_at = NULL, validate_errors = ?, updated_at = ?, history = ? WHERE id = ?').run(JSON.stringify(fields), now(), hist(r, who(actor), `Google báo ${fields.length} lỗi khi kiểm tra`), r.id);
      throw new FieldError(fields);
    }
    db.prepare("UPDATE campaign_drafts SET validated_hash = ?, validated_at = ?, validate_errors = '[]', updated_at = ?, history = ? WHERE id = ?").run(fullHash(d), now(), now(), hist(r, who(actor), 'Google kiểm tra: hợp lệ'), r.id);
    return view(row(r.id), actor);
  }

  // ---------- Tạo ở trạng thái TẠM DỪNG — chống tạo trùng ----------
  const budgetName = (r, d) => `${d.name} – ngân sách #ag${r.id}-${r.create_token}`;
  // Bản nháp đang có lệnh tạo chạy dở trong tiến trình này (đọc Google + lệnh tạo có thể quá 2 phút)
  // → đối soát KHÔNG được trả về "Đã duyệt" lúc này: người dùng bấm tạo lại sẽ ra chiến dịch trùng
  const inFlight = new Set();
  function markCreated(r, d, campaignId, actor, how) {
    const cid = String(campaignId).replace(/\D/g, ''), acc = d.customerId;
    const url = `https://ads.google.com/aw/adgroups?campaignId=${cid}${acc ? `&__e=${acc}` : ''}`;
    db.prepare(`UPDATE campaign_drafts SET status = 'created', campaign_id = ?, ads_url = ?, created_campaign_at = ?, last_error = NULL, version = version + 1, updated_at = ?, history = ? WHERE id = ?`)
      .run(cid, url, now(), now(), hist(r, who(actor), `${how}: chiến dịch #${cid} (TẠM DỪNG)`), r.id);
    setup.attachCreated(cid, d.name, { draft: r.id, project: project().id || 0 });
    return view(row(r.id), actor);
  }
  async function reconcile(id, actor) {
    need(actor, 'ads.edit');
    const r = must(id);
    if (r.status === 'created') return { ...view(r, actor), already: true };
    if (r.status !== 'unknown' && r.status !== 'creating') throw Object.assign(new Error('Không có lượt tạo nào cần đối soát'), { status: 409 });
    const d = dataOf(r);
    let found = [];
    try { found = await api.findCampaignByBudgetName(budgetName(r, d)); } catch (e) { throw Object.assign(new Error(`Chưa đối soát được với Google (${String(e.message).slice(0, 150)}) — thử lại sau, KHÔNG tạo lại`), { status: 503 }); }
    if (found.length) return markCreated(r, d, found[0].id, actor, 'Đối soát: Google đã tạo');
    if (now() - (r.create_started_at || 0) < RECHECK_MS) throw Object.assign(new Error('Google chưa trả kết quả — chờ 2 phút rồi đối soát lại, KHÔNG tạo lại'), { status: 409 });
    // Lượt tạo còn đang chạy (ở đây, hoặc ở máy khác / trước khi khởi động lại mà chưa quá STALE_MS) → chưa kết luận "chưa tạo"
    if (inFlight.has(r.id) || (r.status === 'creating' && now() - (r.create_started_at || 0) < STALE_MS))
      throw Object.assign(new Error('Đang tạo chiến dịch (lệnh trước chưa xong) — chờ kết quả, KHÔNG tạo lại'), { status: 409, code: 'IN_PROGRESS' });
    // Chắc chắn Google không tạo → trả về "Đã duyệt" để tạo lại (lượt mới dùng mã ngân sách mới)
    db.prepare(`UPDATE campaign_drafts SET status = 'approved', create_token = NULL, last_error = ?, version = version + 1, updated_at = ?, history = ? WHERE id = ?`)
      .run('Đối soát: Google chưa tạo chiến dịch — có thể tạo lại', now(), hist(r, who(actor), 'Đối soát: Google chưa tạo'), r.id);
    return view(row(r.id), actor);
  }
  async function create(id, actor) {
    need(actor, 'ads.edit');
    if (!isApi()) throw new Error('Cần Google Ads API để tạo chiến dịch. Tài khoản chạy Script: tải file Google Ads Editor.');
    let r = must(id);
    if (r.status === 'created') return { ...view(r, actor), already: true, message: `Chiến dịch đã được tạo trước đó (#${r.campaign_id}) — không tạo lại` };
    if (r.status === 'creating' && now() - (r.create_started_at || 0) < STALE_MS) throw Object.assign(new Error('Đang tạo chiến dịch (lượt bấm trước chưa xong) — chờ kết quả, không bấm lại'), { status: 409, code: 'IN_PROGRESS' });
    if (r.status === 'unknown' || r.status === 'creating') return reconcile(id, actor);
    if (r.status !== 'approved') throw Object.assign(new Error('Cần được duyệt và kiểm tra với Google trước khi tạo'), { status: 409 });
    const d0 = dataOf(r);
    if (critHash(d0) !== r.approval_hash) throw Object.assign(new Error('Nội dung quan trọng đã đổi sau khi duyệt — cần duyệt lại'), { status: 409 });
    if (r.validated_hash !== fullHash(d0)) throw Object.assign(new Error('Bấm "Kiểm tra với Google" cho nội dung hiện tại trước khi tạo'), { status: 409 });
    // Giành quyền tạo: chỉ 1 lượt đổi được approved → creating (SQLite chạy tuần tự, lệnh này nguyên tử)
    const token = crypto.randomBytes(4).toString('hex');
    const won = db.prepare(`UPDATE campaign_drafts SET status = 'creating', create_token = ?, create_started_at = ?, create_by = ?, version = version + 1, updated_at = ? WHERE id = ? AND status = 'approved' AND version = ?`)
      .run(token, now(), who(actor), now(), r.id, r.version).changes;
    if (!won) throw Object.assign(new Error('Một lượt tạo khác vừa bắt đầu — chờ kết quả, không bấm lại'), { status: 409, code: 'IN_PROGRESS' });
    inFlight.add(r.id);
    try { return await createClaimed(row(r.id), actor); } finally { inFlight.delete(r.id); }
  }
  async function createClaimed(r, actor) {
    let prep;
    try { prep = await prepare(r); } catch (e) {
      db.prepare("UPDATE campaign_drafts SET status = 'approved', create_token = NULL, last_error = ?, updated_at = ? WHERE id = ?").run(String(e.message).slice(0, 300), now(), r.id);
      throw e;
    }
    const { d, payload } = prep;
    try {
      const res = await api.createSearchCampaign({ ...payload, budgetName: budgetName(r, d) });
      if (!res?.campaignId) throw Object.assign(new Error('Google không trả mã chiến dịch'), { code: 'NETWORK' });
      const out = markCreated(r, d, res.campaignId, actor, 'Tạo trên Google Ads');
      return { ...out, message: `Đã tạo chiến dịch "${d.name}" (#${res.campaignId}) ở trạng thái TẠM DỪNG. Sang bước "Kiểm tra & bật" để soát lần cuối rồi bật.` };
    } catch (e) {
      if (isNet(e)) { // Không biết Google đã tạo hay chưa → không cho tạo lại tới khi đối soát
        db.prepare("UPDATE campaign_drafts SET status = 'unknown', last_error = ?, version = version + 1, updated_at = ?, history = ? WHERE id = ?").run(String(e.message).slice(0, 300), now(), hist(r, who(actor), 'Chưa rõ kết quả (hết giờ chờ / mất kết nối)'), r.id);
        throw Object.assign(new Error('Chưa rõ Google đã tạo hay chưa (hết giờ chờ). Hệ thống sẽ đối soát — KHÔNG bấm tạo lại. Bấm "Đối soát" sau 2 phút.'), { status: 202, code: 'UNKNOWN' });
      }
      if (/DUPLICATE_CAMPAIGN_NAME|DUPLICATE_NAME/.test(JSON.stringify(e.details || '') + e.message)) {
        let found = []; try { found = await api.findCampaignByBudgetName(budgetName(r, d)); } catch { found = []; }
        if (found.length) return markCreated(r, d, found[0].id, actor, 'Đối soát: Google đã tạo');
      }
      const fields = e.fields?.length ? e.fields : null;
      db.prepare("UPDATE campaign_drafts SET status = 'approved', create_token = NULL, validated_hash = NULL, last_error = ?, validate_errors = ?, version = version + 1, updated_at = ?, history = ? WHERE id = ?")
        .run(String(e.message).slice(0, 300), JSON.stringify(fields || []), now(), hist(r, who(actor), `Google từ chối: ${String(e.message).slice(0, 150)}`), r.id);
      if (fields) throw new FieldError(fields);
      throw e;
    }
  }
  // Tự đối soát các lượt "Chưa rõ kết quả" (gọi định kỳ)
  async function tick() {
    let n = 0;
    for (const r of db.prepare("SELECT id FROM campaign_drafts WHERE status IN ('unknown', 'creating') AND COALESCE(create_started_at, 0) <= ?").all(now() - RECHECK_MS)) {
      try { const v = await reconcile(r.id, { name: 'Tự đối soát' }); if (v.status === 'created') n++; } catch { /* thử lại lần sau */ }
    }
    return n;
  }
  function get(id, actor) { return view(must(id), actor); }

  return { list, get, save, submit, approve, reject, remove, review, validate, create, reconcile, tick, critHash, fullHash };
}
