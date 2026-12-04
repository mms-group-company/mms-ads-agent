// Lấy GOOGLE_REFRESH_TOKEN (chạy 1 lần trên máy tính của Sếp, có trình duyệt).
// Cần OAuth Client loại "Desktop app" trong Google Cloud Console.
//   GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... node scripts/get-refresh-token.js
import http from 'node:http';
import { config } from '../src/config.js';

const { clientId, clientSecret } = config.google;
if (!clientId || !clientSecret) { console.error('Thiếu GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET'); process.exit(1); }
const PORT = 53682, redirect = `http://127.0.0.1:${PORT}`;
const scopes = [
  'https://www.googleapis.com/auth/adwords',
  'https://www.googleapis.com/auth/analytics.readonly',
  'https://www.googleapis.com/auth/webmasters.readonly',
];
const url = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
  client_id: clientId, redirect_uri: redirect, response_type: 'code', access_type: 'offline', prompt: 'consent', scope: scopes.join(' '),
});
console.log('\nMở link này trong trình duyệt và đăng nhập tài khoản Google có quyền Ads/GA4/Search Console:\n\n' + url + '\n');

http.createServer(async (req, res) => {
  const code = new URL(req.url, redirect).searchParams.get('code');
  if (!code) { res.end('Không có code'); return; }
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirect, grant_type: 'authorization_code' }),
  });
  const j = await r.json();
  res.end(j.refresh_token ? 'Xong! Quay lại cửa sổ terminal.' : 'Lỗi: ' + JSON.stringify(j));
  console.log(j.refresh_token ? `\nGOOGLE_REFRESH_TOKEN=${j.refresh_token}\n\nDán dòng trên vào file .env` : j);
  process.exit(0);
}).listen(PORT, '127.0.0.1');
