// RMF C.96/97/98 + C.30: chọn chiến lược giá thầu và ngôn ngữ khi tạo chiến dịch Tìm kiếm
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { buildSearchOps } = await import('../src/google.js');

const plan = (o = {}) => ({ name: 'Test', budget: 500000, maxCpc: 15000, geo: ['geoTargetConstants/1'], schedule: [], negatives: [],
  groups: [{ name: 'G', final_url: 'https://a.vn', keywords: [{ text: 'a', match: 'PHRASE' }], ad: null }], ...o });
const campOf = (p) => buildSearchOps(p, '1').ops.find((o) => o.campaignOperation).campaignOperation.create;
const langs = (p) => buildSearchOps(p, '1').ops.map((o) => o.campaignCriterionOperation?.create?.language?.languageConstant).filter(Boolean);

test('mặc định: Tối đa hoá lượt click có trần giá click, tiếng Việt', () => {
  assert.deepEqual(campOf(plan()).targetSpend, { cpcBidCeilingMicros: '15000000000' });
  assert.deepEqual(langs(plan()), ['languageConstants/1040']);
});

test('Tối đa hoá chuyển đổi / CPA mục tiêu / ROAS mục tiêu', () => {
  let c = campOf(plan({ bidding: { strategy: 'maxconv' } }));
  assert.deepEqual(c.maximizeConversions, {}); assert.equal(c.targetSpend, undefined);
  c = campOf(plan({ bidding: { strategy: 'tcpa', target: 200000 } }));
  assert.deepEqual(c.maximizeConversions, { targetCpaMicros: '200000000000' });
  c = campOf(plan({ bidding: { strategy: 'troas', target: 4 } }));
  assert.deepEqual(c.maximizeConversionValue, { targetRoas: 4 });
  assert.throws(() => campOf(plan({ bidding: { strategy: 'tcpa', target: 0 } })), /mục tiêu giá thầu/);
  assert.deepEqual(langs(plan({ languages: ['languageConstants/1040', 'languageConstants/1000'] })), ['languageConstants/1040', 'languageConstants/1000']);
});

test('sanitizePlan: kiểm tra mục tiêu giá thầu và ngôn ngữ', async () => {
  const { openDb } = await import('../src/db.js');
  const { makeSetup } = await import('../src/setup.js');
  const m = new Map(), settings = { get: (k) => m.get(k) ?? null, set: (o) => { for (const [k, v] of Object.entries(o)) m.set(k, String(v)); } };
  const S = makeSetup({ db: openDb(':memory:'), settings, isApi: () => false });
  const base = { name: 'X', budget: '500000', area: 'Hà Nội', groups: [{ name: 'G', final_url: 'https://a.vn/x', keywords: [{ text: 'niềng răng', match: 'PHRASE' }],
    ad: { headlines: ['Niềng răng uy tín', 'Bác sĩ giỏi', 'Trả góp 0%', 'Tư vấn miễn phí'], descriptions: ['Niềng răng an toàn, bác sĩ giàu kinh nghiệm.', 'Đặt lịch hôm nay, tư vấn miễn phí.'] } }] };
  assert.deepEqual(S.sanitizePlan(base).bidding, { strategy: 'maxclicks', target: null });
  assert.deepEqual(S.sanitizePlan(base).languages, ['languageConstants/1040']);
  assert.deepEqual(S.sanitizePlan({ ...base, bidding: 'tcpa', bidTarget: '200.000' }).bidding, { strategy: 'tcpa', target: 200000 });
  assert.deepEqual(S.sanitizePlan({ ...base, bidding: 'troas', bidTarget: '400%' }).bidding, { strategy: 'troas', target: 4 });
  assert.deepEqual(S.sanitizePlan({ ...base, language: 'vi+en' }).languages.length, 2);
  assert.throws(() => S.sanitizePlan({ ...base, bidding: 'tcpa' }), (e) => e.fields?.some((f) => f.field === 'bidTarget'));
  assert.throws(() => S.sanitizePlan({ ...base, bidding: 'xyz' }), (e) => e.fields?.some((f) => f.field === 'bidding'));
});
