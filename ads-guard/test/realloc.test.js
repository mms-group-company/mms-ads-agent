// Gợi ý chia lại ngân sách giữa đơn vị (màn hình Chủ tịch): chỉ đề xuất, theo ROAS hoặc chi phí / khách 30 ngày
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { realloc } = await import('../src/chairman.js');
const U = (name, spend, leads, revenue = 0) => ({ name, trackedLast: spend, last30: { valid: leads, revenue } });

test('ít hơn 2 đơn vị đủ số liệu → không gợi ý', () => {
  const r = realloc([U('A', 5e6, 20), U('B', 500_000, 10), U('C', 5e6, 2)]);
  assert.equal(r.moves.length, 0); assert.match(r.note, /ít nhất 2 đơn vị/);
});

test('theo ROAS khi ≥ 2 đơn vị có doanh thu: kém → tốt, 15% chi 30 ngày, tối đa 2 cặp', () => {
  const r = realloc([U('Tốt', 10e6, 40, 80e6), U('Kém', 20e6, 30, 40e6), U('Vừa', 10e6, 20, 50e6), U('Rất kém', 10e6, 10, 10e6)]);
  assert.equal(r.by, 'roas');
  assert.equal(r.moves[0].from, 'Rất kém'); assert.equal(r.moves[0].to, 'Tốt'); assert.equal(r.moves[0].amount, 1_500_000);
  assert.equal(r.moves[0].revenue, Math.round(1_500_000 * (8 * 0.8 - 1)));
  assert.equal(r.moves[0].gap, 8);
  assert.equal(r.moves[1].from, 'Kém'); assert.equal(r.moves[1].to, 'Vừa', 'ROAS 5 so với 2 → gấp 2,5');
  assert.match(r.moves[0].text, /Cân nhắc chuyển ≈ 1,5 tr\/tháng/);
});

test('theo chi phí / khách khi chưa có doanh thu; chênh < 1,5 lần → không gợi ý', () => {
  let r = realloc([U('A', 6e6, 60), U('B', 6e6, 20)]);
  assert.equal(r.by, 'cpl'); assert.equal(r.moves[0].from, 'B'); assert.equal(r.moves[0].to, 'A');
  assert.equal(r.moves[0].leads, Math.round((900_000 / (100_000 / 0.8) - 900_000 / 300_000) * 10) / 10);
  r = realloc([U('A', 6e6, 60), U('B', 6e6, 50)]);
  assert.equal(r.moves.length, 0); assert.match(r.note, /chưa chênh lệch/);
});
