// Tiến trình phụ cho test nhiều tiến trình dùng chung 1 file sổ cái hạn mức (ads-quota.db).
// Không gọi mạng: fetch được giả lập trong tiến trình này. In 1 dòng JSON kết quả ra stdout.
process.env.ENV_FILE = '/nonexistent';
delete process.env.NODE_TEST_CONTEXT;
const a = JSON.parse(process.argv[2]);
const realNow = Date.now.bind(Date);
if (a.offsetMs) Date.now = () => realNow() + a.offsetMs;
const Q = await import('../../src/adsquota.js');
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function barrier() { if (a.startAt) while (realNow() < a.startAt) await sleep(2); }

function gov(over = {}) {
  const store = Q.openQuotaStore({ file: a.file });
  return Q.createGovernor({ store, policy: Q.testPolicy({ ...(a.policy || {}), ...over }), trustNewTokens: a.trust !== false });
}

if (a.mode === 'race') {
  // N người gọi song song (xen kẽ await) tranh vé cost=1 trên cùng file với tiến trình khác
  const g = gov();
  await barrier();
  let ok = 0, denied = 0, other = 0;
  await Promise.all(Array.from({ length: a.n }, async (_, i) => {
    await sleep(i % 3);
    for (let k = 0; k < 400; k++) {
      const d = g.admitSync({ tokenKey: a.token, cid: a.cids[i % a.cids.length], tenant: i % 2, bucket: a.buckets[i % a.buckets.length], kind: `k${i % 3}`, op: 'read', ops: 1 });
      if (d.ok) { ok++; g.complete(d.lease, { outcome: 'success' }); return; }
      if (d.deny) { if (d.code === 'ADS_QUOTA_BUDGET') denied++; else other++; return; }
      await sleep(Math.min(5, d.wait || 1));
    }
    other++;
  }));
  g.close();
  out({ ok, denied, other });
} else if (a.mode === 'crash') {
  // Cấp vé rồi chết ngay (trước khi có kết quả) — số đã ghi nợ phải còn
  const g = gov();
  const d = g.admitSync({ tokenKey: a.token, cid: '111', tenant: 0, bucket: 'P2', kind: 'campaign', op: 'read', ops: 3 });
  out({ ok: !!d.ok });
  process.exit(9);
} else if (a.mode === 'google') {
  // Dùng google.js thật với sổ cái file; fetch giả lập theo kịch bản
  const { config } = await import('../../src/config.js');
  const g = await import('../../src/google.js');
  g.setAdsGovernor(gov());
  g._setRetryDelays([0, 0]);
  Object.assign(config.google, { clientId: 'c', clientSecret: 's', refreshToken: 'r' });
  Object.assign(config.ads, { customerId: '1234567890', loginCustomerId: '', developerToken: a.devToken || 'DEV', apiVersion: 'v21', conversionAction: 'customers/1234567890/conversionActions/5' });
  const calls = [];
  let hold = null;
  globalThis.fetch = async (url, opts = {}) => {
    url = String(url);
    if (url.includes('oauth2.googleapis.com')) return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }));
    const c = { url, start: realNow(), body: opts.body };
    calls.push(c);
    if (a.script === 'quota2703') return new Response(JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Too many requests. Retry in 2703 seconds.' } }), { status: 429 });
    if (a.script === 'slowok') await sleep(a.delay || 200);
    c.end = realNow();
    return new Response(JSON.stringify(url.includes('listAccessibleCustomers') ? { resourceNames: [] } : [{ results: [] }]), { status: 200 });
  };
  await barrier();
  const res = {};
  const tryIt = async (name, fn) => { try { await fn(); res[name] = 'ok'; } catch (e) { res[name] = e.code || e.message; } };
  if (a.steps.includes('read')) await tryIt('read', () => g.adsQuery('SELECT campaign.id FROM campaign'));
  if (a.steps.includes('write')) await tryIt('write', () => g.uploadClickConversions([{ id: 1, gclid: 'G', created_at: Date.now(), value: 0 }]));
  if (a.steps.includes('version')) await tryIt('version', async () => { const v = await g.detectAdsVersion(); if (v) throw new Error('đổi phiên bản ' + v); });
  if (a.steps.includes('many')) {
    // Nhiều lệnh đọc KHÁC nhau cùng lúc (không gom được) — sau khi Google mở lại
    const r = await Promise.allSettled(Array.from({ length: a.n }, (_, i) => g.adsQuery(`SELECT campaign.id FROM campaign WHERE campaign.id = ${a.base + i}`)));
    res.many = r.map((x) => (x.status === 'fulfilled' ? 'ok' : x.reason?.code || 'err'));
  }
  res.status = g.adsQuotaStatus();
  g.adsGovernor().close();
  out({ res, calls: calls.map((c) => ({ start: c.start, end: c.end, write: /uploadClick/.test(c.url), probe: /listAccessible/.test(c.url) })) });
}
