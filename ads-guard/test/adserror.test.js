// Lỗi 400 của Google Ads: hiện lý do thật (mã lỗi, trường sai, gợi ý tiếng Việt) thay vì câu chung chung
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { adsFailure } = await import('../src/google.js');

test('đọc GoogleAdsFailure: mã lỗi + trường + gợi ý', () => {
  const err = { code: 400, message: 'Request contains an invalid argument.', status: 'INVALID_ARGUMENT', details: [{
    '@type': 'type.googleapis.com/google.ads.googleads.v21.errors.GoogleAdsFailure',
    errors: [{ errorCode: { queryError: 'DATE_RANGE_TOO_OLD' }, message: 'The date range is too old.',
      location: { fieldPathElements: [{ fieldName: 'query' }] } }] }] };
  const f = adsFailure(err);
  assert.equal(f.code, 'DATE_RANGE_TOO_OLD');
  assert.match(f.text, /quá cũ/);
  assert.match(f.text, /The date range is too old\./);
  assert.match(f.text, /\(trường: query\)/);
});

test('nhiều lỗi: gộp tối đa 3, có chỉ số dòng', () => {
  const errors = Array.from({ length: 5 }, (_, i) => ({ errorCode: { urlFieldError: 'INVALID_TAG_IN_FINAL_URL_SUFFIX' }, message: 'bad tag',
    trigger: { stringValue: 'ag_kw={kw}' }, location: { fieldPathElements: [{ fieldName: 'operations', index: i }, { fieldName: 'update' }, { fieldName: 'final_url_suffix' }] } }));
  const f = adsFailure({ details: [{ '@type': 'x.GoogleAdsFailure', errors }] });
  assert.match(f.text, /operations\[0\]\.update\.final_url_suffix/);
  assert.match(f.text, /giá trị: ag_kw=\{kw\}/);
  assert.match(f.text, /và 2 lỗi khác/);
});

test('không có chi tiết → null (giữ câu gốc của Google)', () => {
  assert.equal(adsFailure({ message: 'x' }), null);
  assert.equal(adsFailure(null), null);
});
