import { test } from 'node:test';
import assert from 'node:assert/strict';
process.env.ENV_FILE = '/nonexistent';
process.env.EXPECTED_TIMEZONES = 'Asia/Ho_Chi_Minh';
process.env.FRAUD_THRESHOLD = '60';
const { openDb } = await import('../src/db.js');
const { makeCollector } = await import('../src/collector.js');
const { scoreSession, makeCidrMatcher, _setDatacenterCidrs } = await import('../src/fraud.js');

const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1';
const pv = (sid, extra = {}) => ({ type: 'pv', sid, pid: sid + 'p', vid: 'v' + sid, url: 'https://x.vn/', timezone: 'Asia/Ho_Chi_Minh', language: 'vi', screen: '390x844', fingerprint: 'fp-' + sid, ...extra });

test('CIDR matcher IPv4 + IPv6', () => {
  const m = makeCidrMatcher(['34.64.0.0/10', '2600:1900::/28']);
  assert.ok(m('34.100.1.2'));
  assert.ok(!m('113.161.1.1'));
  assert.ok(m('2600:1900:4000::1'));
});

test('khách thật không bị chấm điểm', () => {
  const { score } = scoreSession({ user_agent: UA, gclid: 'g1', timezone: 'Asia/Ho_Chi_Minh', language: 'vi', duration_ms: 45000, mouse_moves: 0, touches: 12, max_scroll: 80, ended: 1 });
  assert.equal(score, 0);
});

test('bot headless bị chấm cao', () => {
  const { score } = scoreSession({ user_agent: 'Mozilla/5.0 HeadlessChrome/120', webdriver: 1, gclid: 'g', language: 'en', timezone: 'America/New_York', ended: 1 });
  assert.ok(score >= 90);
});

test('1 IP click quảng cáo 5 lần, thoát ngay → bị đề xuất chặn', () => {
  const db = openDb(':memory:');
  const c = makeCollector(db);
  const t0 = Date.now() - 3600_000;
  for (let i = 0; i < 5; i++) {
    c.handle(pv('s' + i, { gclid: 'G' + i, fingerprint: 'same' }), { ip: '1.2.3.4', userAgent: UA }, t0 + i * 60_000);
    c.handle({ type: 'end', sid: 's' + i, pid: 's' + i + 'p', duration_ms: 1500 }, { ip: '1.2.3.4', userAgent: UA }, t0 + i * 60_000 + 1500);
  }
  const f = db.prepare('SELECT * FROM ip_flags WHERE ip = ?').get('1.2.3.4');
  assert.ok(f, 'phải có đề xuất');
  assert.equal(f.status, 'pending');
  assert.ok(f.score >= 60);
});

test('IP có chuyển đổi thật được giảm điểm', () => {
  const db = openDb(':memory:');
  const c = makeCollector(db);
  const t0 = Date.now() - 3600_000;
  for (let i = 0; i < 3; i++) {
    c.handle(pv('k' + i, { gclid: 'K' + i }), { ip: '5.5.5.5', userAgent: UA }, t0 + i * 600_000);
    c.handle({ type: 'hb', sid: 'k' + i, pid: 'k' + i + 'p', duration_ms: 60000, touches: 10, max_scroll: 70 }, { ip: '5.5.5.5', userAgent: UA }, t0 + i * 600_000 + 60000);
  }
  c.handle({ type: 'conv', sid: 'k2', name: 'form_submit', gclid: 'K2' }, { ip: '5.5.5.5', userAgent: UA }, t0 + 1_300_000);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ip_flags').get().n, 0);
  assert.equal(db.prepare('SELECT suspicious FROM conversions').get().suspicious, 0);
});

test('datacenter IP + thoát ngay bị đánh dấu, sweep chấm session im lặng', () => {
  _setDatacenterCidrs(['34.64.0.0/10']);
  const db = openDb(':memory:');
  const c = makeCollector(db);
  const t0 = Date.now() - 10 * 60_000;
  c.handle(pv('d1', { gclid: 'D1', timezone: 'Europe/Berlin' }), { ip: '34.80.0.9', userAgent: UA }, t0);
  c.sweep();
  const s = db.prepare('SELECT fraud_score, finalized FROM sessions WHERE id = ?').get('d1');
  assert.equal(s.finalized, 1);
  assert.ok(s.fraud_score >= 60, 'score ' + s.fraud_score);
  assert.ok(db.prepare('SELECT 1 FROM ip_flags WHERE ip = ?').get('34.80.0.9'));
});
