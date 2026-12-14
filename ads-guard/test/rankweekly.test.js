// Thứ hạng SEO theo tuần (toàn bộ từ khóa Search Console): top 3 / 10 / 20 mỗi tuần, lên / xuống hạng, vào / rời top 10
import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
const { openDb } = await import('../src/db.js');
const { rankWeekly, makeSeoKw } = await import('../src/seokw.js');

const add = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * 86400_000).toISOString().slice(0, 10);

test('rankWeekly: 12 tuần, lên / xuống hạng, vào / rời top 10, ghi chú', () => {
  const db = openDb(':memory:');
  assert.equal(rankWeekly(db), null, 'chưa có Search Console');
  const ins = db.prepare('INSERT INTO gsc_query_daily VALUES (?,?,?,?,?)');
  const last = '2026-12-10';
  for (let i = 0; i < 84; i++) {
    const d = add(last, -i), thisWeek = i < 7;
    ins.run(d, 'dây curoa', thisWeek ? 5 : 3, 50, thisWeek ? 2 : 6); // lên hạng, vào top 3
    ins.run(d, 'Băng tải PU', 1, 20, thisWeek ? 14 : 8); // rơi khỏi top 10
    ins.run(d, 'dây đai', 0, 10, 15);
    for (let k = 0; k < 4; k++) ins.run(d, 'từ khóa ' + k, 0, 3, thisWeek ? 12 : 9); // 4 từ rơi khỏi top 10 (ít hiển thị)
  }
  const R = rankWeekly(db);
  assert.equal(R.last, last);
  assert.equal(R.weeks.length, 12);
  const W = R.weeks.at(-1), P = R.weeks.at(-2);
  assert.equal(W.to, last); assert.equal(W.from, add(last, -6)); assert.equal(P.to, add(last, -7));
  assert.equal(W.top3, 1); assert.equal(W.top10, 1); assert.equal(P.top10, 6);
  assert.equal(W.clicks, 7 * 6); assert.equal(P.clicks, 7 * 4);
  assert.deepEqual(R.winners.map((x) => x.query), ['dây curoa']); assert.equal(R.winners[0].change, 4);
  assert.deepEqual(R.losers.map((x) => x.query).slice(0, 1), ['băng tải pu'], 'gộp chữ hoa / thường');
  assert.ok(R.losers.some((x) => x.query === 'từ khóa 0'), 'đủ hiển thị (21/tuần) → tính');
  assert.equal(R.leftTop10.length, 5); assert.equal(R.enteredTop10.length, 0);
  assert.ok(R.notes.some((n) => /top 10 giảm 5 \(6 → 1\)/.test(n.text)));
  assert.ok(R.notes.some((n) => /5 từ khóa rơi khỏi top 10/.test(n.text)));
  assert.equal(rankWeekly(db, { weeks: 4 }).weeks.length, 4);
  // Báo cáo Telegram có dòng thứ hạng cả website
  const K = makeSeoKw({ db, settings: { get: () => null } });
  const t = K.telegramText({ rank: R });
  assert.match(t, /Thứ hạng cả website/); assert.match(t, /top 10: 1 \(-5\)/); assert.match(t, /Rơi khỏi top 10/);
});
