// F3.1 Sửa bằng 1 nút trong Việc cần làm: xem trước → áp dụng → hoàn tác.
// Mỗi loại việc (key của today.js / nguồn khác) có 1 "cách sửa": preview() liệt kê chính xác sẽ đổi gì (chọn bỏ từng dòng được),
// apply() làm thật qua các module có sẵn (phủ định, chặn IP, đề xuất, ngân sách, chuyển đổi…), undo() trả lại như cũ.
// Mọi lần sửa ghi vào fix_log (ai, lúc nào, đổi gì, kết quả, dữ liệu để hoàn tác). Thay đổi trên Google Ads còn ghi ở nhật ký thay đổi.
import { enabled } from './config.js';
import * as g from './google.js';
import { withActor } from './adschange.js';
import { wastedTerms } from './terms.js';

const DAY = 86_400_000;
const nf = new Intl.NumberFormat('vi-VN');
const money = (v) => nf.format(Math.round(v || 0)) + ' ₫';
const vnDate = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const NEED_API = 'Cần kết nối Google Ads API (Kết nối → Google Ads). Tài khoản chạy bằng Script: làm theo hướng dẫn ở nút bên cạnh.';

export function makeFixes({ db, settings, rules = null, actions = null, ipBlocks = null, adsplus = null, budget = null, setup = null, pmax = null, adtest = null, api = g, isApi = () => enabled.ads }) {
  db.exec(`CREATE TABLE IF NOT EXISTS fix_log (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT, title TEXT, changes TEXT, result TEXT, undo TEXT,
      status TEXT, by TEXT, at INTEGER, undone_at INTEGER, undone_by TEXT, undo_result TEXT);
    CREATE INDEX IF NOT EXISTS idx_fix_log_at ON fix_log(at);`);
  const safe = (f, d) => { try { return f(); } catch { return d; } };

  // ---------- Từ khóa đắt mà không ra khách (việc mới, chỉ có khi đã lấy được số liệu từ khóa) ----------
  function costlyKeywords(now = Date.now()) {
    const d = safe(() => db.prepare('SELECT MAX(date) d FROM qs_daily').get().d, null);
    if (!d || d < vnDate(now - 3 * DAY)) return { list: [], bar: 0 };
    const C = safe(() => setup?.calc(), null);
    const acc = safe(() => db.prepare('SELECT COALESCE(SUM(cost),0) c, COALESCE(SUM(conversions),0) v FROM qs_daily WHERE date = ?').get(d), { c: 0, v: 0 });
    const avg = acc.v >= 3 ? acc.c / acc.v : 0;
    const bar = Math.max(300_000, C?.maxCpa > 0 ? C.maxCpa * 1.5 : avg ? avg * 2.5 : 1_000_000);
    const realLeads = new Map(safe(() => db.prepare(`SELECT lower(m.keyword) k, COUNT(*) n FROM leads l JOIN gclid_map m ON m.gclid = l.gclid
      WHERE l.created_at > ? AND l.quality != 'spam' AND l.status != 'junk' GROUP BY 1`).all(now - 30 * DAY), []).map((r) => [r.k, r.n]));
    const list = safe(() => db.prepare(`SELECT campaign_id, campaign_name, ad_group_id, ad_group_name, criterion_id, keyword, match_type, clicks, cost, conversions
      FROM qs_daily WHERE date = ? AND cost >= ? AND conversions = 0 AND clicks >= 10 ORDER BY cost DESC LIMIT 30`).all(d, bar), [])
      .filter((k) => !realLeads.get(String(k.keyword).toLowerCase()));
    return { list, bar };
  }

  // ---------- F3.1 Từ khóa tụt Điểm chất lượng xuống thấp (≤ 4) mà không ra khách → tạm dừng ----------
  function realLeadMap(now) {
    return new Map(safe(() => db.prepare(`SELECT lower(m.keyword) k, COUNT(*) n FROM leads l JOIN gclid_map m ON m.gclid = l.gclid
      WHERE l.created_at > ? AND l.quality != 'spam' AND l.status != 'junk' GROUP BY 1`).all(now - 30 * DAY), []).map((r) => [r.k, r.n]));
  }
  function qsLowKeywords(now = Date.now()) {
    const drops = safe(() => adsplus?.qsDrops() || [], []);
    if (!drops.length) return [];
    const leads = realLeadMap(now);
    return drops.filter((k) => k.qs != null && k.qs <= 4 && !(k.conversions > 0) && (k.cost || 0) > 0 && !leads.get(String(k.keyword).toLowerCase())).slice(0, 30);
  }

  // ---------- F3.1 "Tối đa hoá lượt click" bị trần giá click chặn: mất nhiều hiển thị do xếp hạng mà chi phí/khách vẫn tốt → nâng trần 20% ----------
  const CPC_STEP = 1.2;
  function cpcCapped(now = Date.now()) {
    const au = safe(() => JSON.parse(settings.get('setup.audit') || 'null'), null);
    const ts = (au?.campaigns || []).filter((c) => c.bidding === 'TARGET_SPEND');
    if (!ts.length) return [];
    const since14 = vnDate(now - 14 * DAY), since30 = vnDate(now - 30 * DAY);
    const C = safe(() => setup?.calc(), null);
    const acc = safe(() => db.prepare('SELECT COALESCE(SUM(cost),0) c, COALESCE(SUM(conversions),0) v FROM ads_daily WHERE date >= ?').get(since30), { c: 0, v: 0 });
    const bar = C?.maxCpa > 0 ? C.maxCpa : acc.v >= 5 ? acc.c / acc.v : 0;
    if (!bar) return [];
    const out = [];
    for (const c of ts) {
      const is = safe(() => db.prepare(`SELECT SUM(impressions) imp, SUM(rank_lost * impressions) / NULLIF(SUM(impressions), 0) lr, SUM(budget_lost * impressions) / NULLIF(SUM(impressions), 0) lb
        FROM ads_is_daily WHERE campaign_id = ? AND date >= ?`).get(String(c.id), since14), null);
      const a = safe(() => db.prepare('SELECT COALESCE(SUM(cost),0) cost, COALESCE(SUM(conversions),0) conv FROM ads_daily WHERE campaign_id = ? AND date >= ?').get(String(c.id), since30), { cost: 0, conv: 0 });
      if (!is || !(is.imp >= 300) || !(is.lr >= 0.3) || (is.lb || 0) >= 0.1) continue; // thiếu ngân sách thì nâng giá không giúp
      if (a.conv < 3) continue;
      const cpa = a.cost / a.conv;
      if (cpa > bar * 0.8) continue; // chỉ nâng khi chi phí/khách còn dư địa ≥ 20%
      out.push({ id: String(c.id), name: c.name, rankLost: is.lr, budgetLost: is.lb || 0, cpa, bar, conv: a.conv });
    }
    return out.sort((x, y) => y.rankLost - x.rankLost);
  }

  // Phủ định chính xác cho 1 danh sách cụm từ (dùng chung: cụm từ lãng phí, PMax, AI Max)
  function negFix(list, intro) {
    return {
      label: 'Thêm phủ định',
      preview(now, params) {
        const items = list(params).slice(0, 50).map((t) => ({ id: `${t.campaign_id}|${t.term}`, text: t.term, sub: t.sub,
          data: { campaign_id: t.campaign_id, campaign_name: t.campaign_name, text: t.term, match_type: t.match_type || 'EXACT' }, cost: t.cost }));
        return { intro, items, undo: isApi() ? 'yes' : 'partial', undoNote: isApi() ? 'Hoàn tác: gỡ các phủ định vừa thêm khỏi Google Ads.' : 'Hoàn tác được khi Google Ads Script chưa chạy (tối đa 1 giờ); sau đó cần gỡ tay trong Google Ads.' };
      },
      async apply(sel) {
        const r = await actions.addNegatives(sel.map((x) => x.data));
        if (r.added === 0 && r.failed === 0 && !r.pushed) return { message: r.message, ok: false, undo: null };
        return { message: r.message, ok: r.failed < sel.length, undo: { items: sel.map((x) => x.data) } };
      },
      async undo(u) {
        const items = u.items || [];
        const cancel = db.prepare("UPDATE neg_queue SET status = 'rejected', result = 'Hoàn tác', done_at = ? WHERE campaign_id = ? AND text = ? AND match_type = ? AND status = 'approved'");
        let cancelled = 0; for (const it of items) cancelled += cancel.run(Date.now(), String(it.campaign_id), it.text, it.match_type).changes;
        if (!isApi()) return { ok: cancelled > 0, message: cancelled ? `Đã huỷ ${cancelled} phủ định chưa kịp thêm.${cancelled < items.length ? ` ${items.length - cancelled} từ Script đã thêm — gỡ tay trong Google Ads.` : ''}` : 'Script đã thêm các phủ định này — gỡ tay trong Google Ads → Từ khóa → Từ khóa phủ định.' };
        const r = await api.removeCampaignNegatives(items);
        db.prepare(`UPDATE neg_queue SET status = 'rejected', result = 'Hoàn tác', done_at = ? WHERE status = 'pushed' AND (${items.map(() => '(campaign_id = ? AND text = ? AND match_type = ?)').join(' OR ') || '0'})`)
          .run(Date.now(), ...items.flatMap((it) => [String(it.campaign_id), it.text, it.match_type]));
        return { ok: true, message: r.message };
      },
    };
  }

  // ---------- Danh sách cách sửa ----------
  const FIX = {
    // Cụm từ tìm kiếm lãng phí → thêm phủ định chính xác
    waste: negFix(() => (wastedTerms(db, 30).terms || []).map((t) => ({ ...t, sub: `${t.campaign_name} · ${t.reason}` })),
      'Thêm các cụm tìm kiếm dưới đây làm từ khóa phủ định CHÍNH XÁC ở đúng chiến dịch — Google ngừng hiện quảng cáo cho đúng những lượt tìm này. Bỏ chọn cụm nào là khách thật.'),
    // F3.2 Cụm từ PMax / AI Max lãng phí → phủ định chính xác cấp chiến dịch
    pmax_terms: negFix(() => (pmax?.report().terms.waste || []).map((t) => ({ ...t, sub: `${t.campaign_name} (PMax) · ${t.reason}` })),
      'Thêm các cụm tìm kiếm dưới đây làm từ khóa phủ định CHÍNH XÁC ở chiến dịch Performance Max — Google ngừng chạy PMax cho đúng những lượt tìm này (không ảnh hưởng chiến dịch Tìm kiếm). Bỏ chọn cụm nào là khách thật.'),
    aimax_terms: negFix(() => (pmax?.report().aiWaste || []).map((t) => ({ ...t, sub: `${t.campaign_name} · ${t.sourceLabel} · ${t.reason}` })),
      'Thêm các cụm AI Max tự mở rộng dưới đây làm phủ định CHÍNH XÁC ở đúng chiến dịch — AI Max ngừng chạy cho đúng những lượt tìm này, từ khóa của bạn vẫn chạy bình thường. Bỏ chọn cụm nào là khách thật.'),

    // F3.3 Thử nghiệm mẫu quảng cáo đã có mẫu thắng → tạm dừng mẫu thua
    ad_test: {
      label: 'Tạm dừng mẫu thua',
      needApi: true,
      preview() {
        const items = (adtest?.losers() || []).map((a) => ({ id: a.ad_id, text: `${a.group.campaign_name} › ${a.group.name}: "${adtest.label(a)}"`,
          sub: `${nf.format(a.impressions)} lượt hiển thị · ${nf.format(a.clicks)} click · ${nf.format(Math.round(a.conversions * 10) / 10)} chuyển đổi${a.leads ? ` · ${a.leads} khách thật` : ''} — thua mẫu "${adtest.label(a.group.ads.find((x) => x.best))}" (chắc chắn ${Math.min(99, Math.round(a.sure * 100))}%)`,
          data: { ad_group_id: a.ad_group_id, ad_id: a.ad_id, campaign_id: a.campaign_id, campaign_name: a.campaign_name } }));
        return { intro: 'Tạm dừng các mẫu quảng cáo thua trong thử nghiệm — lượt hiển thị dồn sang mẫu thắng. Mỗi nhóm vẫn còn ít nhất mẫu thắng đang chạy. Nên thêm 1 mẫu thách đấu mới sau đó để tiếp tục thử.',
          items, undo: 'yes', undoNote: 'Hoàn tác: bật lại các mẫu vừa tạm dừng.' };
      },
      async apply(sel) {
        const items = sel.map((x) => x.data);
        const r = await api.setAdsStatus(items, 'PAUSED');
        if (r.ok) adtest?.markStatus(items, 'PAUSED');
        return { ok: r.ok, message: r.message, undo: { items } };
      },
      async undo(u) {
        const r = await api.setAdsStatus(u.items || [], 'ENABLED');
        if (r.ok) adtest?.markStatus(u.items || [], 'ENABLED');
        return { ok: r.ok, message: r.message };
      },
    },

    // IP nghi click ảo chờ duyệt → duyệt chặn tất cả
    ip_flags: {
      label: 'Chặn các IP này',
      preview() {
        const rows = db.prepare("SELECT ip, score, reasons, ad_clicks FROM ip_flags WHERE status = 'pending' ORDER BY score DESC LIMIT 100").all();
        return { intro: 'Chặn các IP nghi click ảo dưới đây trên Google Ads (loại trừ IP ở chiến dịch). Bỏ chọn IP nào bạn biết là khách thật / văn phòng mình.',
          items: rows.map((r) => ({ id: r.ip, text: r.ip, sub: `Điểm nghi ngờ ${r.score} · ${r.ad_clicks || 0} click quảng cáo${r.reasons ? ' · ' + String(r.reasons).slice(0, 120) : ''}` })),
          undo: 'yes', undoNote: 'Hoàn tác: bỏ chặn các IP vừa chặn.' };
      },
      async apply(sel) {
        let ok = 0, fail = 0, msg = '';
        for (const x of sel) { const r = await actions.decideFlag(x.id, 'approve'); if (r.ok) ok++; else { fail++; msg = r.message; } }
        return { ok: ok > 0, message: `Đã duyệt chặn ${ok} IP${fail ? `, ${fail} lỗi: ${msg}` : ''}${isApi() ? '' : '. Google Ads Script sẽ chặn trong lần chạy tới (tối đa 1 giờ).'}`, undo: { ips: sel.map((x) => x.id) } };
      },
      async undo(u, by) {
        const ips = u.ips || [];
        // Chưa chặn trên Google (đang chờ Script) → đưa về chờ duyệt; đã chặn → bỏ chặn
        const back = db.prepare("UPDATE ip_flags SET status = 'pending', decided_at = ? WHERE ip = ? AND status IN ('approved','push_failed')");
        let n = 0; for (const ip of ips) n += back.run(Date.now(), ip).changes;
        const pushed = ips.filter((ip) => db.prepare("SELECT 1 FROM ip_flags WHERE ip = ? AND status = 'pushed'").get(ip));
        let r = { ok: true, message: '' };
        if (pushed.length && ipBlocks) {
          r = await ipBlocks.unblock({ ips: pushed, by });
          if (r.ok) for (const ip of pushed) db.prepare("UPDATE ip_flags SET status = 'rejected', decided_at = ? WHERE ip = ?").run(Date.now(), ip);
        }
        return { ok: r.ok !== false, message: [n ? `Đưa ${n} IP về chờ duyệt.` : '', r.message].filter(Boolean).join(' ') || 'Không còn IP nào để bỏ chặn' };
      },
    },

    // Đề xuất tối ưu chờ duyệt → duyệt tất cả (thay đổi lớn vẫn cần người thứ 2)
    rules: {
      label: 'Duyệt các đề xuất',
      preview() {
        const rows = db.prepare("SELECT id, kind, campaign_name, reason, need2 FROM rule_actions WHERE status = 'pending' ORDER BY id LIMIT 30").all();
        return { intro: 'Duyệt các đề xuất dưới đây — Google Ads tự áp dụng. Đọc lý do từng dòng, bỏ chọn cái chưa muốn làm. Thay đổi lớn (🔐) vẫn cần thêm 1 người khác duyệt.',
          items: rows.map((r) => ({ id: String(r.id), text: `${r.need2 ? '🔐 ' : ''}${r.campaign_name || 'Toàn tài khoản'}`, sub: String(r.reason || '').split('\n')[0].slice(0, 200) })),
          undo: 'partial', undoNote: 'Hoàn tác được: tạm dừng / bật chiến dịch, đổi ngân sách. Thêm từ khóa / mẫu quảng cáo / loại trừ: sửa tay trong Google Ads.' };
      },
      async apply(sel, by) {
        const done = [], msgs = [];
        for (const x of sel) { const r = await rules.decide(Number(x.id), 'approve', Date.now(), by || 'Sửa nhanh'); if (r.ok) done.push(Number(x.id)); if (r.message) msgs.push(r.message); }
        return { ok: done.length > 0, message: `Đã duyệt ${done.length}/${sel.length} đề xuất. ${msgs[msgs.length - 1] || ''}`.trim(), undo: { ids: done } };
      },
      async undo(u) {
        const out = []; let skipped = 0;
        for (const id of u.ids || []) {
          const a = db.prepare('SELECT * FROM rule_actions WHERE id = ?').get(id);
          if (!a) continue;
          if (a.status === 'approved') { db.prepare("UPDATE rule_actions SET status = 'rejected', result = 'Hoàn tác trước khi thực hiện' WHERE id = ? AND status = 'approved'").run(id); out.push('huỷ 1 lệnh chưa chạy'); continue; }
          const p = JSON.parse(a.params || '{}');
          const rev = a.kind === 'pause' ? { kind: 'enable' } : a.kind === 'enable' ? { kind: 'pause' } : a.kind === 'budget' && p.from > 0 ? { kind: 'budget', params: { amount: p.from, from: p.amount } } : null;
          if (a.status !== 'done' || !rev) { skipped++; continue; }
          const r = await rules.enqueue({ rule: 'revert', kind: rev.kind, campaign_id: a.campaign_id, campaign_name: a.campaign_name, params: rev.params || {}, reason: `Hoàn tác sửa nhanh: ${String(a.reason || '').split('\n')[0]}`, dedupe: `fixundo|${id}|${Date.now()}` });
          out.push(r.message || `đã gửi hoàn tác ${a.campaign_name}`);
        }
        return { ok: out.length > 0, message: `${out.length ? `Hoàn tác ${out.length} thay đổi.` : ''}${skipped ? ` ${skipped} thay đổi không tự hoàn tác được — sửa tay trong Google Ads.` : ''}`.trim() || 'Không có gì để hoàn tác' };
      },
    },

    // Google đếm chuyển đổi gấp nhiều lần khách thật → đổi hành động phụ / đếm 1 lần
    conv_inflated: {
      label: 'Sửa chuyển đổi',
      needApi: true,
      preview() {
        const d = adsplus.localDiagnostics();
        const items = (d.issues || []).filter((x) => x.fixId).map((x) => ({ id: `${x.fixId}|${x.fixKind}`, text: x.fixKind === 'secondary' ? `"${x.action}" → Hành động phụ` : `"${x.action}" → đếm Một lần`, sub: x.text }));
        return { intro: 'Đổi các hành động chuyển đổi đang làm Google tối ưu sai. Google cần 1–2 tuần học lại — trong lúc đó đừng đổi giá thầu / ngân sách lớn.', items, undo: 'yes', undoNote: 'Hoàn tác: đổi lại như cũ (Chính / đếm Mọi lần).' };
      },
      async apply(sel) {
        const done = [], msgs = [];
        for (const x of sel) {
          const [id, kind] = x.id.split('|');
          try { await adsplus.fixConversion({ id, kind }); done.push({ id, kind }); } catch (e) { msgs.push(e.message); }
        }
        return { ok: done.length > 0, message: `Đã sửa ${done.length}/${sel.length} hành động chuyển đổi.${msgs.length ? ' ' + msgs[0] : ''}`, undo: { items: done } };
      },
      async undo(u) {
        let n = 0;
        for (const { id, kind } of u.items || []) {
          await api.updateConversionAction(id, kind === 'secondary' ? { primary: true } : { counting: 'MANY_PER_CLICK' });
          if (kind === 'secondary') db.prepare('UPDATE ads_conv_actions SET primary_goal = 1, in_conv = 1 WHERE id = ?').run(id);
          else db.prepare("UPDATE ads_conv_actions SET counting = 'MANY_PER_CLICK' WHERE id = ?").run(id);
          n++;
        }
        return { ok: true, message: `Đã đổi lại ${n} hành động chuyển đổi như cũ` };
      },
    },

    // Ngân sách tháng lệch kế hoạch → chỉnh ngân sách ngày các chiến dịch cho khớp
    budget: {
      label: 'Chỉnh ngân sách',
      preview(now) {
        const pc = budget.pacing(now);
        if (!['over', 'under'].includes(pc.status) || !pc.dailyBudgets) return { intro: 'Ngân sách đang đúng kế hoạch.', items: [] };
        const latest = db.prepare('SELECT MAX(date) d FROM ads_daily').get().d;
        const camps = db.prepare("SELECT campaign_id, campaign_name name, budget FROM ads_daily WHERE date = ? AND status = 'ENABLED' AND budget > 0").all(latest);
        const res = new Map(db.prepare(`SELECT campaign_id, SUM(cost) c, SUM(conversions) v FROM ads_daily WHERE date >= ? GROUP BY campaign_id`).all(vnDate(now - 30 * DAY)).map((r) => [r.campaign_id, r]));
        const round = (v) => Math.max(10_000, Math.round(v / 1000) * 1000);
        // Mức tiêu thực tế 7 ngày (trung bình / ngày) và giá click — để biết ngân sách có đang là giới hạn không và đặt sàn hợp lý
        const s7 = new Map(db.prepare('SELECT campaign_id, SUM(cost) c, SUM(clicks) k, COUNT(DISTINCT date) n FROM ads_daily WHERE date >= ? AND date < ? GROUP BY campaign_id').all(vnDate(now - 7 * DAY), vnDate(now)).map((r) => [r.campaign_id, r]));
        const avg = (c) => { const r = s7.get(c.campaign_id); return r?.n ? r.c / r.n : 0; };
        // Sàn mỗi chiến dịch: đủ ~10 click / ngày (tối thiểu 50.000 ₫) — thấp hơn thì Smart Bidding gần như không học được
        const floorOf = (c) => { const r = s7.get(c.campaign_id); const cpc = r?.k ? r.c / r.k : 0; return round(Math.max(50_000, cpc * 10)); };
        let items = [], note = '';
        if (pc.status === 'over') {
          const spendNow = camps.reduce((a, c) => a + avg(c), 0);
          if (!pc.loose || !spendNow) {
            // Ngân sách đang là giới hạn → giảm đều theo tỉ lệ (tối đa một nửa mỗi lần)
            const f = Math.max(0.5, Math.min(0.95, pc.needDaily / pc.dailyBudgets));
            items = camps.map((c) => ({ c, to: round(c.budget * f) }));
          } else {
            // Ngân sách chưa phải giới hạn → chia mức cần tiêu theo tiền đang tiêu thật, nghiêng về chiến dịch CPA tốt
            const cpa = (c) => { const r = res.get(c.campaign_id); return r?.v ? r.c / r.v : null; };
            const known = camps.map(cpa).filter((v) => v != null).sort((a, b) => a - b), med = known.length ? known[Math.floor(known.length / 2)] : null;
            const w = (c) => avg(c) * (cpa(c) == null ? 0.5 : med ? Math.min(1.5, Math.max(0.5, med / cpa(c))) : 1);
            const tw = camps.reduce((a, c) => a + w(c), 0) || 1;
            items = camps.map((c) => ({ c, to: Math.min(c.budget, Math.max(floorOf(c), round(pc.needDaily * w(c) / tw))) }));
            const floors = camps.reduce((a, c) => a + floorOf(c), 0);
            if (floors > pc.needDaily) {
              const worst = camps.filter((c) => cpa(c) != null).sort((a, b) => cpa(b) - cpa(a))[0] || camps.filter((c) => cpa(c) == null)[0];
              note = ` Giữ mỗi chiến dịch ở mức tối thiểu (~10 click/ngày) thì tổng vẫn cao hơn ${money(pc.needDaily)}/ngày${worst ? ` — muốn sát kế hoạch, cân nhắc tạm dừng "${worst.name}"${cpa(worst) != null ? ` (CPA ${money(cpa(worst))})` : ' (chưa ra chuyển đổi)'}` : ''}.`;
            }
          }
        } else {
          // Chỉ tăng chiến dịch đang ra chuyển đổi, chia phần thiếu theo số chuyển đổi, mỗi chiến dịch tăng tối đa 30%
          const good = camps.filter((c) => (res.get(c.campaign_id)?.v || 0) > 0);
          const gap = Math.max(0, pc.needDaily - pc.dailyBudgets), tot = good.reduce((a, c) => a + res.get(c.campaign_id).v, 0) || 1;
          items = good.map((c) => ({ c, to: round(Math.min(c.budget * 1.3, c.budget + gap * res.get(c.campaign_id).v / tot)) }));
        }
        items = items.filter((x) => Math.abs(x.to - x.c.budget) >= 10_000);
        // Tác động dự kiến lên chi tiêu tháng (chi tới hôm qua + mức tiêu mỗi ngày còn lại sau khi đổi)
        let impact = '';
        if (items.length && pc.remaining && pc.toYesterday != null && pc.plan?.monthly) {
          const toMap = new Map(items.map((x) => [x.c.campaign_id, x.to]));
          const daily = camps.reduce((a, c) => { const cur = avg(c) || c.budget; const to = toMap.get(c.campaign_id); return a + (to == null ? cur : pc.status === 'over' ? Math.min(cur, to) : Math.max(cur, Math.min(to, cur * to / c.budget))); }, 0);
          impact = `Chi dự kiến tháng này: ${money(pc.forecast)} → khoảng ${money(pc.toYesterday + daily * pc.remaining)} (kế hoạch ${money(pc.plan.monthly)}).`;
        }
        return { intro: `${pc.advice} Ngân sách ngày từng chiến dịch sẽ đổi như dưới đây${pc.status === 'over' ? (pc.loose ? ' (chia theo mức đang tiêu thật, chiến dịch CPA cao giảm nhiều hơn, không thấp hơn ~10 click/ngày)' : ' (giảm đều theo tỉ lệ)') : ' (chỉ tăng chiến dịch đang ra chuyển đổi, tối đa +30%)'}.${note}`, impact,
          items: items.map((x) => { const r = res.get(x.c.campaign_id); return { id: x.c.campaign_id, text: `${x.c.name}: ${money(x.c.budget)} → ${money(x.to)}/ngày`,
            sub: [avg(x.c) ? `7 ngày: tiêu ~${money(avg(x.c))}/ngày` : '', r ? `30 ngày: chi ${money(r.c)}, ${nf.format(Math.round(r.v * 10) / 10)} chuyển đổi${r.v ? `, CPA ${money(r.c / r.v)}` : ''}` : ''].filter(Boolean).join(' · '), data: { name: x.c.name, from: x.c.budget, amount: x.to } }; }),
          undo: 'yes', undoNote: 'Hoàn tác: trả ngân sách từng chiến dịch về mức cũ.' };
      },
      async apply(sel, by) {
        const done = []; let queued = 0;
        for (const x of sel) {
          // Ma trận duyệt: tăng vượt mức nhân viên tự quyết → gửi vào Đề xuất chờ duyệt, chưa làm ngay
          if (rules.levelOf?.({ kind: 'budget', params: { amount: x.data.amount, from: x.data.from } })) {
            rules.suggest({ rule: 'fix', kind: 'budget', campaign_id: x.id, campaign_name: x.data.name, params: { amount: x.data.amount, from: x.data.from },
              reason: `Sửa nhanh (${by || 'người dùng'}): chỉnh ngân sách theo kế hoạch tháng`, dedupe: `fix|budget|${x.id}|${Date.now()}` });
            queued++; continue;
          }
          const r = await rules.enqueue({ rule: 'fix', kind: 'budget', campaign_id: x.id, campaign_name: x.data.name, params: { amount: x.data.amount, from: x.data.from },
            reason: `Sửa nhanh (${by || 'người dùng'}): chỉnh ngân sách theo kế hoạch tháng`, dedupe: `fix|budget|${x.id}|${Date.now()}` });
          if (r.status !== 'failed') done.push({ id: x.id, name: x.data.name, from: x.data.from, amount: x.data.amount });
        }
        return { ok: done.length + queued > 0, undo: { items: done },
          message: [done.length || !queued ? `Đã gửi đổi ngân sách ${done.length}/${sel.length} chiến dịch.${isApi() ? '' : ' Google Ads Script sẽ thực hiện trong lần chạy tới (tối đa 1 giờ).'}` : '',
            queued ? `${queued} chiến dịch tăng vượt mức nhân viên tự quyết: đã gửi vào Đề xuất chờ duyệt (cấp trên duyệt).` : ''].filter(Boolean).join(' ') };
      },
      async undo(u) {
        for (const x of u.items || []) await rules.enqueue({ rule: 'revert', kind: 'budget', campaign_id: x.id, campaign_name: x.name, params: { amount: x.from, from: x.amount }, reason: 'Hoàn tác sửa nhanh ngân sách', dedupe: `fixundo|budget|${x.id}|${Date.now()}` });
        return { ok: true, message: `Đã gửi trả ngân sách ${(u.items || []).length} chiến dịch về mức cũ` };
      },
    },

    // Từ khóa đắt mà không ra khách → tạm dừng
    kw_costly: {
      label: 'Tạm dừng từ khóa',
      needApi: true,
      preview(now) {
        const { list } = costlyKeywords(now);
        return { intro: 'Tạm dừng các từ khóa tốn nhiều tiền trong 30 ngày mà Google không ghi chuyển đổi nào và website cũng không có khách thật nào từ từ khóa đó.',
          items: list.map((k) => ({ id: `${k.ad_group_id}|${k.criterion_id}`, text: `${k.keyword} (${String(k.match_type || '').toLowerCase()})`, sub: `${k.campaign_name} › ${k.ad_group_name} · ${k.clicks} click, ${money(k.cost)}, 0 chuyển đổi`,
            data: { ad_group_id: k.ad_group_id, criterion_id: k.criterion_id, keyword: k.keyword } })),
          undo: 'yes', undoNote: 'Hoàn tác: bật lại các từ khóa vừa tạm dừng.' };
      },
      async apply(sel) {
        const done = [], errs = [];
        for (const x of sel) { try { const r = await api.setKeywordStatus(x.data.ad_group_id, x.data.criterion_id, 'PAUSED'); if (r.ok) done.push(x.data); else errs.push(r.message); } catch (e) { errs.push(e.message); } }
        // Xoá khỏi số liệu đang có để việc không hiện lại tới lần đồng bộ sau
        for (const k of done) db.prepare('DELETE FROM qs_daily WHERE ad_group_id = ? AND criterion_id = ? AND date = (SELECT MAX(date) FROM qs_daily)').run(String(k.ad_group_id), String(k.criterion_id));
        return { ok: done.length > 0, message: `Đã tạm dừng ${done.length}/${sel.length} từ khóa.${errs.length ? ' Lỗi: ' + errs[0] : ''}`, undo: { items: done } };
      },
      async undo(u) {
        let n = 0; for (const k of u.items || []) { const r = await api.setKeywordStatus(k.ad_group_id, k.criterion_id, 'ENABLED'); if (r.ok) n++; }
        return { ok: n > 0, message: `Đã bật lại ${n} từ khóa` };
      },
    },

    // F3.1 Điểm chất lượng tụt xuống ≤ 4 mà từ khóa không ra chuyển đổi / khách thật → tạm dừng (bật lại khi đã sửa quảng cáo, trang đích)
    qs_drop: {
      label: 'Tạm dừng từ khóa điểm thấp',
      needApi: true,
      preview(now) {
        const list = qsLowKeywords(now);
        return { intro: 'Tạm dừng các từ khóa vừa tụt Điểm chất lượng xuống 4 trở xuống mà chưa ra chuyển đổi hay khách thật nào. Điểm thấp = mỗi click đắt hơn. Từ khóa còn ra khách hoặc điểm từ 5 trở lên không nằm trong danh sách — sửa theo gợi ý ở trang Từ khóa.',
          items: list.map((k) => ({ id: `${k.ad_group_id}|${k.criterion_id}`, text: `${k.keyword} (${String(k.match_type || '').toLowerCase()})`,
            sub: `Điểm ${k.old_qs} → ${k.qs}${k.why?.length ? ' · ' + k.why.join(', ') : ''} · ${k.clicks || 0} click, ${money(k.cost)}`,
            data: { ad_group_id: k.ad_group_id, criterion_id: k.criterion_id, keyword: k.keyword } })),
          undo: 'yes', undoNote: 'Hoàn tác: bật lại các từ khóa vừa tạm dừng.' };
      },
      async apply(sel) {
        const done = [], errs = [];
        for (const x of sel) { try { const r = await api.setKeywordStatus(x.data.ad_group_id, x.data.criterion_id, 'PAUSED'); if (r.ok) done.push(x.data); else errs.push(r.message); } catch (e) { errs.push(e.message); } }
        for (const k of done) safe(() => db.prepare('DELETE FROM qs_daily WHERE ad_group_id = ? AND criterion_id = ? AND date = (SELECT MAX(date) FROM qs_daily)').run(String(k.ad_group_id), String(k.criterion_id)));
        return { ok: done.length > 0, message: `Đã tạm dừng ${done.length}/${sel.length} từ khóa.${errs.length ? ' Lỗi: ' + errs[0] : ''}`, undo: { items: done } };
      },
      async undo(u) {
        let n = 0; for (const k of u.items || []) { const r = await api.setKeywordStatus(k.ad_group_id, k.criterion_id, 'ENABLED'); if (r.ok) n++; }
        return { ok: n > 0, message: `Đã bật lại ${n} từ khóa` };
      },
    },

    // F3.1 Chiến dịch "Tối đa hoá lượt click" mất hiển thị do xếp hạng mà chi phí/khách còn tốt → nâng trần giá click 20%
    cpc_cap: {
      label: 'Nâng trần giá click 20%',
      needApi: true,
      preview(now) {
        const list = cpcCapped(now);
        return { intro: 'Các chiến dịch "Tối đa hoá lượt click" dưới đây mất nhiều lượt hiển thị vì xếp hạng thấp (không phải vì thiếu ngân sách) trong khi chi phí mỗi khách vẫn thấp hơn mức chịu được. Nâng trần giá mỗi click thêm 20% để thắng thêm phiên đấu giá. Chiến dịch chưa đặt trần sẽ được bỏ qua.',
          items: list.map((c) => ({ id: c.id, text: c.name, sub: `Mất ${Math.round(c.rankLost * 100)}% hiển thị do xếp hạng (14 ngày) · chi phí/khách ${money(c.cpa)} / mức chịu được ${money(c.bar)} · ${Math.round(c.conv)} chuyển đổi 30 ngày`, data: { id: c.id } })),
          undo: 'yes', undoNote: 'Hoàn tác: trả trần giá click về đúng mức cũ.' };
      },
      async apply(sel) {
        const done = [], errs = [], skip = [];
        for (const x of sel) {
          try {
            const cur = await api.getCpcCeiling(x.data.id);
            if (!cur || cur.bidding !== 'TARGET_SPEND') { skip.push(x.text); continue; }
            if (!(cur.micros > 0)) { skip.push(`${x.text} (chưa đặt trần)`); continue; }
            const r = await api.setCpcCeiling(x.data.id, cur.micros * CPC_STEP);
            if (r.ok) done.push({ id: x.data.id, micros: cur.micros }); else errs.push(r.message);
          } catch (e) { errs.push(e.message); }
        }
        return { ok: done.length > 0, message: `Đã nâng trần giá click ${done.length}/${sel.length} chiến dịch.${skip.length ? ' Bỏ qua: ' + skip.join(', ') + '.' : ''}${errs.length ? ' Lỗi: ' + errs[0] : ''}`, undo: { items: done } };
      },
      async undo(u) {
        let n = 0; for (const c of u.items || []) { const r = await api.setCpcCeiling(c.id, c.micros); if (r.ok) n++; }
        return { ok: n > 0, message: `Đã trả trần giá click cho ${n} chiến dịch` };
      },
    },

    // Link quảng cáo lỗi → tạm dừng các quảng cáo trỏ vào link đó (bật lại sau khi sửa trang)
    broken_url: {
      label: 'Tạm dừng quảng cáo lỗi link',
      needApi: true,
      preview() {
        const rows = db.prepare('SELECT url, ads, status, error FROM ads_urls WHERE ok = 0 AND fails >= 2 ORDER BY ads DESC LIMIT 30').all();
        return { intro: 'Tạm dừng mọi quảng cáo đang trỏ vào các link lỗi dưới đây để không trả tiền cho click vào trang hỏng. Sửa xong trang thì bấm Hoàn tác để bật lại.',
          items: rows.map((r) => ({ id: r.url, text: r.url, sub: `${r.ads || 0} quảng cáo · ${r.status ? 'lỗi ' + r.status : String(r.error || 'không vào được').slice(0, 100)}` })),
          undo: 'yes', undoNote: 'Hoàn tác: bật lại đúng các quảng cáo vừa tạm dừng.' };
      },
      async apply(sel) {
        const ads = await api.findAdsByUrl(sel.map((x) => x.id));
        if (!ads.length) return { ok: false, message: 'Không còn quảng cáo đang chạy nào trỏ vào các link này', undo: null };
        const r = await api.setAdsStatus(ads, 'PAUSED');
        return { ok: r.ok, message: r.message, undo: { ads } };
      },
      async undo(u) { const r = await api.setAdsStatus(u.ads || [], 'ENABLED'); return { ok: r.ok, message: r.message }; },
    },

    // Chuyển đổi đẩy về Google Ads bị lỗi → gửi lại ở lần đồng bộ tới
    conv_upload: {
      label: 'Gửi lại',
      preview(now) {
        const rows = db.prepare("SELECT upload_error e, COUNT(*) n FROM conversions WHERE uploaded_to_ads = -1 AND created_at > ? GROUP BY upload_error ORDER BY n DESC LIMIT 10").all(now - 7 * DAY);
        return { intro: 'Gửi lại các chuyển đổi bị Google từ chối trong 7 ngày ở lần đồng bộ tới (mỗi giờ). Nên sửa nguyên nhân trước (nút bên cạnh), nếu không Google sẽ từ chối lại.',
          items: rows.map((r, i) => ({ id: String(i), text: `${r.n} chuyển đổi`, sub: String(r.e || 'Không rõ lỗi').slice(0, 200), data: { e: r.e } })), undo: 'no', undoNote: 'Không cần hoàn tác: chỉ gửi lại, không đổi gì trên Google Ads.' };
      },
      async apply(sel, by, now) {
        let n = 0;
        for (const x of sel) n += db.prepare("UPDATE conversions SET uploaded_to_ads = 0, upload_error = NULL WHERE uploaded_to_ads = -1 AND created_at > ? AND upload_error IS ?").run(now - 7 * DAY, x.data.e).changes;
        return { ok: n > 0, message: `Đã xếp ${n} chuyển đổi gửi lại ở lần đồng bộ tới`, undo: null };
      },
    },
  };

  // ---------- Thay đổi theo yêu cầu (trợ lý AI qua MCP): người dùng nói rõ chiến dịch / cụm từ / số tiền ----------
  // Cùng quy trình xem trước → áp dụng → hoàn tác và cùng nhật ký fix_log. Thay đổi lớn (vùng bảo vệ, chiến dịch chiếm nhiều chi phí,
  // tăng ngân sách nhiều) KHÔNG làm ngay mà gửi vào Đề xuất chờ duyệt để người trong nhóm bấm duyệt.
  const latestCamps = () => {
    const d = safe(() => db.prepare('SELECT MAX(date) d FROM ads_daily').get().d, null);
    return d ? db.prepare('SELECT campaign_id, campaign_name, status, budget, channel FROM ads_daily WHERE date = ?').all(d) : [];
  };
  function campaignsOf(refs) {
    const all = latestCamps(), out = [], miss = [];
    for (const ref of (Array.isArray(refs) ? refs : [refs]).map((x) => String(x ?? '').trim()).filter(Boolean).slice(0, 30)) {
      const low = ref.toLowerCase();
      const c = all.find((x) => String(x.campaign_id) === ref) || all.find((x) => String(x.campaign_name).toLowerCase() === low);
      if (c && !out.includes(c)) out.push(c); else if (!c) miss.push(ref);
    }
    return { list: out, miss };
  }
  const missNote = (miss) => miss.length ? ` Không tìm thấy chiến dịch: ${miss.join(', ')} (dùng đúng tên hoặc mã trong công cụ campaigns).` : '';
  const STATUS_VI = { ENABLED: 'Đang chạy', PAUSED: 'Tạm dừng', REMOVED: 'Đã xoá' };
  // big: lý do phải qua Đề xuất chờ duyệt (thay đổi lớn, hoặc vượt mức nhân viên tự quyết theo ma trận duyệt)
  const bigOf = (a) => safe(() => { const w = rules.whatIf({ kind: a.kind, campaign_id: a.campaign_id, amount: a.params?.amount }); return w && !w.big && w.level ? { ...w, big: w.levelText } : w; }, null);

  const CUSTOM = {
    // Tạm dừng / bật chiến dịch. params: { campaigns: [tên hoặc mã], status: 'PAUSED' | 'ENABLED' }
    campaign_status: {
      label: 'Tạm dừng / bật chiến dịch',
      params: { campaigns: 'Danh sách tên hoặc mã chiến dịch', status: 'PAUSED (tạm dừng) hoặc ENABLED (bật lại)' },
      preview(now, p = {}) {
        const to = String(p.status || '').toUpperCase();
        if (!['PAUSED', 'ENABLED'].includes(to)) return { intro: 'Cần status = PAUSED hoặc ENABLED.', items: [] };
        const { list, miss } = campaignsOf(p.campaigns);
        const items = list.filter((c) => c.status !== to && c.status !== 'REMOVED').map((c) => {
          const kind = to === 'PAUSED' ? 'pause' : 'enable', w = kind === 'pause' ? bigOf({ kind, campaign_id: c.campaign_id }) : null;
          return { id: String(c.campaign_id), text: `${c.campaign_name}: ${STATUS_VI[c.status] || c.status} → ${STATUS_VI[to]}`,
            sub: [w?.impact?.text, w?.big ? `🔐 Thay đổi lớn (${w.big}): sẽ gửi vào Đề xuất chờ duyệt, chưa làm ngay.` : ''].filter(Boolean).join(' '),
            data: { kind, name: c.campaign_name, big: w?.big || null } };
        });
        const same = list.length - items.length;
        return { intro: `${to === 'PAUSED' ? 'Tạm dừng' : 'Bật lại'} các chiến dịch dưới đây.${same ? ` ${same} chiến dịch đã ở trạng thái này, bỏ qua.` : ''}${missNote(miss)}`,
          items, undo: 'yes', undoNote: 'Hoàn tác: đưa chiến dịch về trạng thái cũ.' };
      },
      async apply(sel, by) {
        const done = [], queued = [], msgs = [];
        for (const x of sel) {
          const a = { rule: 'mcp', kind: x.data.kind, campaign_id: x.id, campaign_name: x.data.name, params: {}, reason: `Trợ lý AI theo yêu cầu (${by || 'người dùng'}): ${x.data.kind === 'pause' ? 'tạm dừng' : 'bật lại'} chiến dịch`, dedupe: `mcp|${x.data.kind}|${x.id}|${Date.now()}` };
          if (x.data.big) { rules.suggest(a); queued.push(x.data.name); continue; }
          const r = await rules.enqueue(a);
          if (r.status !== 'failed') done.push({ id: x.id, name: x.data.name, kind: x.data.kind }); else msgs.push(r.message);
        }
        return { ok: done.length + queued.length > 0, undo: done.length ? { items: done } : null,
          message: [done.length ? `Đã gửi ${done[0].kind === 'pause' ? 'tạm dừng' : 'bật'} ${done.length} chiến dịch.${isApi() ? '' : ' Google Ads Script sẽ thực hiện trong lần chạy tới (tối đa 1 giờ).'}` : '',
            queued.length ? `${queued.length} chiến dịch là thay đổi lớn (${queued.join(', ')}): đã gửi vào Tối ưu tự động → Đề xuất chờ duyệt.` : '', msgs[0] ? 'Lỗi: ' + msgs[0] : ''].filter(Boolean).join(' ') };
      },
      async undo(u) {
        for (const x of u.items || []) await rules.enqueue({ rule: 'revert', kind: x.kind === 'pause' ? 'enable' : 'pause', campaign_id: x.id, campaign_name: x.name, params: {}, reason: 'Hoàn tác thay đổi của trợ lý AI', dedupe: `fixundo|status|${x.id}|${Date.now()}` });
        return { ok: true, message: `Đã gửi đưa ${(u.items || []).length} chiến dịch về trạng thái cũ` };
      },
    },

    // Đổi ngân sách ngày 1 chiến dịch. params: { campaign: tên hoặc mã, amount: số tiền VND / ngày }
    campaign_budget: {
      label: 'Đổi ngân sách ngày',
      params: { campaign: 'Tên hoặc mã chiến dịch', amount: 'Ngân sách ngày mới (VND)' },
      preview(now, p = {}) {
        const { list, miss } = campaignsOf(p.campaign ? [p.campaign] : []), c = list[0];
        const amount = Math.round(Number(String(p.amount ?? '').replace(/[^\d]/g, '')) / 1000) * 1000;
        if (!c) return { intro: `Cần 1 chiến dịch.${missNote(miss)}`, items: [] };
        if (!(c.budget > 0)) return { intro: `Chưa đọc được ngân sách hiện tại của "${c.campaign_name}" (ngân sách dùng chung?) — đổi trong Google Ads.`, items: [] };
        if (!(amount >= 10_000)) return { intro: 'Ngân sách mới phải từ 10.000 ₫/ngày.', items: [] };
        if (amount > c.budget * 3) return { intro: `Tăng hơn 3 lần một lúc (${money(c.budget)} → ${money(amount)}) dễ làm Google học lại và tiêu lố. Tăng từng bước, tối đa gấp 3 mỗi lần.`, items: [] };
        if (amount === c.budget) return { intro: 'Ngân sách đã đúng mức này.', items: [] };
        const w = bigOf({ kind: 'budget', campaign_id: c.campaign_id, params: { amount } });
        return { intro: `Đổi ngân sách ngày của chiến dịch "${c.campaign_name}".`, undo: 'yes', undoNote: 'Hoàn tác: trả ngân sách về mức cũ.',
          items: [{ id: String(c.campaign_id), text: `${c.campaign_name}: ${money(c.budget)} → ${money(amount)}/ngày`,
            sub: [w?.impact?.text, w?.big ? `🔐 Thay đổi lớn (${w.big}): sẽ gửi vào Đề xuất chờ duyệt, chưa làm ngay.` : ''].filter(Boolean).join(' '),
            data: { name: c.campaign_name, from: c.budget, amount, big: w?.big || null } }] };
      },
      async apply(sel, by, now) {
        const big = sel.filter((x) => x.data.big), rest = sel.filter((x) => !x.data.big);
        for (const x of big) rules.suggest({ rule: 'mcp', kind: 'budget', campaign_id: x.id, campaign_name: x.data.name, params: { amount: x.data.amount, from: x.data.from },
          reason: `Trợ lý AI theo yêu cầu (${by || 'người dùng'}): đổi ngân sách ngày`, dedupe: `mcp|budget|${x.id}|${Date.now()}` });
        const r = rest.length ? await FIX.budget.apply(rest, by, now) : { ok: false, message: '', undo: null };
        return { ok: r.ok || big.length > 0, undo: r.undo, message: [r.message, big.length ? 'Đây là thay đổi lớn: đã gửi vào Tối ưu tự động → Đề xuất chờ duyệt.' : ''].filter(Boolean).join(' ') };
      },
      undo: (u) => FIX.budget.undo(u),
    },

    // Thêm từ khóa phủ định cấp chiến dịch. params: { campaign, terms: [...], match_type: 'EXACT' | 'PHRASE' }
    negatives: negFix((p = {}) => {
      const { list } = campaignsOf(p.campaign ? [p.campaign] : []), c = list[0];
      if (!c) return [];
      const mt = String(p.match_type || 'EXACT').toUpperCase() === 'PHRASE' ? 'PHRASE' : 'EXACT';
      const cost = new Map(safe(() => db.prepare('SELECT lower(term) t, SUM(cost) c, SUM(clicks) k FROM search_terms_daily WHERE campaign_id = ? AND date >= ? GROUP BY 1').all(String(c.campaign_id), vnDate(Date.now() - 29 * DAY)), []).map((r) => [r.t, r])); // 30 ngày tính cả hôm nay
      const seen = new Set();
      return (Array.isArray(p.terms) ? p.terms : []).map((t) => String(t ?? '').toLowerCase().replace(/[\[\]"+]/g, '').replace(/\s+/g, ' ').trim())
        .filter((t) => t && t.length <= 80 && t.split(' ').length <= 10 && !/\d{7,}|@/.test(t.replace(/[\s.-]/g, '')) && !seen.has(t) && seen.add(t))
        .map((t) => { const s = cost.get(t); return { campaign_id: c.campaign_id, campaign_name: c.campaign_name, term: t, match_type: mt, cost: s?.c || 0,
          sub: `${c.campaign_name} · phủ định ${mt === 'PHRASE' ? 'cụm từ' : 'chính xác'}${s ? ` · 30 ngày: ${s.k} click, ${money(s.c)}` : ''}` }; });
    }, 'Thêm các cụm dưới đây làm từ khóa phủ định ở đúng chiến dịch — Google ngừng hiện quảng cáo cho những lượt tìm này. Bỏ chọn cụm nào là khách thật.'),
  };
  for (const [k, v] of Object.entries(CUSTOM)) { if (k === 'negatives') { v.label = 'Thêm từ khóa phủ định'; v.params = { campaign: 'Tên hoặc mã chiến dịch', terms: 'Danh sách cụm từ (tối đa 50)', match_type: 'EXACT (mặc định) hoặc PHRASE' }; } FIX[k] = { ...v, custom: true }; }

  const kinds = () => Object.keys(FIX);
  const has = (key) => !!FIX[key];

  function preview(key, now = Date.now(), params = undefined) {
    const f = FIX[key]; if (!f) throw new Error('Việc này chưa có nút sửa nhanh');
    if (f.needApi && !isApi()) return { key, label: f.label, blocked: NEED_API, items: [] };
    const p = f.preview(now, params || {});
    return { key, label: f.label, ...p, items: (p.items || []).map(({ data, ...x }) => x) };
  }

  async function apply(key, ids = null, by = '', now = Date.now(), params = undefined) {
    const f = FIX[key]; if (!f) throw new Error('Việc này chưa có nút sửa nhanh');
    if (f.needApi && !isApi()) throw new Error(NEED_API);
    const p = f.preview(now, params || {});
    const want = ids == null ? null : new Set((Array.isArray(ids) ? ids : []).map(String));
    const sel = (p.items || []).filter((x) => !want || want.has(String(x.id)));
    if (!sel.length) throw new Error(p.items?.length ? 'Chưa chọn dòng nào' : 'Không còn gì cần sửa — việc này có thể đã được xử lý');
    const who = String(by || '').slice(0, 80);
    let r;
    try { r = await withActor({ by: who || 'Sửa nhanh', reason: `Sửa nhanh: ${f.label}`, ref: `fix:${key}` }, () => f.apply(sel, who, now)); }
    catch (e) { r = { ok: false, message: e.message, undo: null }; }
    const id = Number(db.prepare('INSERT INTO fix_log (key, title, changes, result, undo, status, by, at) VALUES (?,?,?,?,?,?,?,?)')
      .run(key, f.label, JSON.stringify(sel.map((x) => ({ id: String(x.id ?? ''), text: x.text, sub: x.sub || '' })).slice(0, 100)), String(r.message || '').slice(0, 1000),
        r.undo && f.undo && p.undo !== 'no' ? JSON.stringify(r.undo) : null, r.ok === false ? 'failed' : 'applied', who, now).lastInsertRowid);
    return { id, ok: r.ok !== false, message: r.message, canUndo: !!(r.undo && f.undo && p.undo !== 'no' && r.ok !== false) };
  }

  async function undo(id, by = '', now = Date.now()) {
    const row = db.prepare('SELECT * FROM fix_log WHERE id = ?').get(Number(id));
    if (!row) throw new Error('Không tìm thấy lần sửa này');
    if (row.status === 'undone') throw new Error('Lần sửa này đã được hoàn tác');
    if (row.status !== 'applied' || !row.undo || !FIX[row.key]?.undo) throw new Error('Lần sửa này không hoàn tác tự động được');
    if (now - row.at > 30 * DAY) throw new Error('Chỉ hoàn tác được trong 30 ngày');
    const who = String(by || '').slice(0, 80);
    const r = await withActor({ by: who || 'Hoàn tác', reason: `Hoàn tác sửa nhanh #${row.id}: ${row.title}`, ref: `fix:${row.id}` }, () => FIX[row.key].undo(JSON.parse(row.undo), who, now));
    if (r.ok !== false) db.prepare("UPDATE fix_log SET status = 'undone', undone_at = ?, undone_by = ?, undo_result = ? WHERE id = ?").run(now, who, String(r.message || '').slice(0, 1000), row.id);
    else db.prepare('UPDATE fix_log SET undo_result = ? WHERE id = ?').run(String(r.message || '').slice(0, 1000), row.id);
    return { ok: r.ok !== false, message: r.message };
  }

  // Đo hiệu quả sau khi xử lý: so 7 ngày trước với tối đa 7 ngày sau lần sửa (chỉ ngày đã trọn; cấp chiến dịch nếu lần sửa gắn chiến dịch)
  function outcome(r, now = Date.now()) {
    if (r.status !== 'applied') return null;
    const day0 = vnDate(r.at), daysAfter = Math.floor((Date.parse(vnDate(now)) - Date.parse(day0)) / DAY) - 1; // không tính ngày sửa và hôm nay
    const ids = [...new Set((r.changes || []).map((c) => String(c.id || '')).filter(Boolean))];
    const known = ids.length ? db.prepare(`SELECT DISTINCT campaign_id FROM ads_daily WHERE campaign_id IN (${ids.map(() => '?').join(',')})`).all(...ids).map((x) => String(x.campaign_id)) : [];
    const camp = known.length && known.length === ids.length;
    const q = (a, b) => db.prepare(`SELECT COALESCE(SUM(cost),0) cost, COALESCE(SUM(conversions),0) conv, COALESCE(SUM(clicks),0) clicks, COUNT(DISTINCT date) n FROM ads_daily WHERE date BETWEEN ? AND ?${camp ? ` AND campaign_id IN (${known.map(() => '?').join(',')})` : ''}`).get(a, b, ...(camp ? known : []));
    const scope = camp ? (known.length === 1 ? 'chiến dịch' : `${known.length} chiến dịch`) : 'cả tài khoản';
    if (daysAfter < 3) return { pending: true, scope, text: `Đang đo kết quả — cần ít nhất 3 ngày trọn sau khi sửa (còn ${3 - Math.max(0, daysAfter)} ngày)` };
    const n = Math.min(7, daysAfter), add = (d, k) => vnDate(Date.parse(d + 'T00:00:00Z') - 7 * 3600_000 + k * DAY);
    const B = safe(() => q(add(day0, -n), add(day0, -1)), null), A = safe(() => q(add(day0, 1), add(day0, n)), null);
    if (!B?.n || !A?.n) return { pending: false, scope, days: n, text: 'Chưa đủ số liệu Google Ads để so sánh' };
    const per = (x) => ({ cost: x.cost / x.n, conv: x.conv / x.n, cpa: x.conv ? x.cost / x.conv : null });
    const b = per(B), a = per(A);
    const ch = (x, y) => (y ? Math.round((x / y - 1) * 100) : null);
    const dc = ch(a.cost, b.cost), dv = ch(a.conv, b.conv), dp = a.cpa != null && b.cpa != null ? ch(a.cpa, b.cpa) : null;
    // Tốt hơn: CPA giảm ≥ 10% (hoặc chi giảm mà chuyển đổi không giảm); xấu hơn: CPA tăng ≥ 10% / chuyển đổi giảm ≥ 20% mà chi không giảm
    const verdict = dp != null ? (dp <= -10 ? 'better' : dp >= 10 ? 'worse' : 'same') : dc != null && dv != null ? (dc <= -10 && dv >= -5 ? 'better' : dv <= -20 && dc > -10 ? 'worse' : 'same') : 'same';
    const sg = (v) => (v == null ? '—' : `${v > 0 ? '+' : ''}${v}%`);
    return { pending: false, scope, days: n, before: b, after: a, verdict,
      text: `${n} ngày trước → ${n} ngày sau (${scope}, trung bình/ngày): chi ${money(b.cost)} → ${money(a.cost)} (${sg(dc)}), chuyển đổi ${nf.format(Math.round(b.conv * 10) / 10)} → ${nf.format(Math.round(a.conv * 10) / 10)} (${sg(dv)})${dp != null ? `, CPA ${money(b.cpa)} → ${money(a.cpa)} (${sg(dp)})` : ''}` };
  }
  function history(limit = 30, now = Date.now()) {
    return db.prepare('SELECT id, key, title, changes, result, status, by, at, undone_at, undone_by, undo_result, undo IS NOT NULL can FROM fix_log ORDER BY id DESC LIMIT ?').all(limit)
      .map((r) => { const x = { ...r, changes: safe(() => JSON.parse(r.changes), []), canUndo: !!r.can && r.status === 'applied' && now - r.at <= 30 * DAY, can: undefined };
        return { ...x, outcome: safe(() => outcome(x, now), null) }; });
  }

  // Việc mới do bộ sửa nhanh tìm ra (hiện ở Việc cần làm)
  function todo(now = Date.now()) {
    const out = [];
    const cap = cpcCapped(now);
    if (cap.length) out.push({ key: 'cpc_cap', level: 'info', perm: 'optimize.view', n: cap.length, title: `${cap.length} chiến dịch "Tối đa hoá lượt click" đang bị trần giá click giữ lại`,
      detail: `${cap[0].name}: mất ${Math.round(cap[0].rankLost * 100)}% hiển thị do xếp hạng trong khi chi phí mỗi khách ${money(cap[0].cpa)} vẫn dưới mức chịu được. Nâng trần 20% để lấy thêm khách.`,
      href: '/setup#bidding', cta: 'Xem chiến dịch' });
    const { list } = costlyKeywords(now);
    if (!list.length) return out;
    const tot = list.reduce((a, k) => a + k.cost, 0);
    return [...out, { key: 'kw_costly', level: 'warning', perm: 'optimize.view', n: list.length, title: `${list.length} từ khóa tốn ${money(tot)} trong 30 ngày mà không ra khách nào`,
      detail: `Đắt nhất: "${list[0].keyword}" (${money(list[0].cost)}, ${list[0].clicks} click). Không có chuyển đổi Google lẫn khách thật trên website. Tạm dừng để dồn tiền sang từ khóa đang ra khách.`,
      loss: Math.round(tot), lossKind: 'loss', lossNote: 'tiền vào từ khóa không ra khách / 30 ngày', href: '/adsplus#qs', cta: 'Xem từ khóa' }];
  }

  // Gắn thông tin nút sửa nhanh vào việc (giao diện hiện nút "⚡ <label>")
  function decorate(x) {
    const f = FIX[x.key];
    if (!f) return x;
    return { ...x, fix: { key: x.key, label: f.label, needApi: !!f.needApi && !isApi() } };
  }

  const custom = () => Object.entries(FIX).filter(([, f]) => f.custom).map(([key, f]) => ({ key, label: f.label, params: f.params }));
  return { kinds, custom, has, preview, apply, undo, history, todo, decorate, costlyKeywords, qsLowKeywords, cpcCapped };
}
