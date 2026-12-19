// Gửi email qua SMTP (Gmail / Google Workspace dùng "mật khẩu ứng dụng", hoặc SMTP của hosting).
// Chỉ dùng thư viện có sẵn của Node: cổng 465 = TLS ngay; 587/25 = STARTTLS.
import net from 'node:net';
import tls from 'node:tls';
import crypto from 'node:crypto';

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const wrap = (s) => s.replace(/.{1,76}/g, '$&\r\n');
const encWord = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);

export function buildMessage({ from, fromName, to, subject, html, text }) {
  const boundary = 'ag-' + crypto.randomBytes(12).toString('hex');
  const domain = String(from).split('@')[1] || 'localhost';
  return [
    `From: ${fromName ? `${encWord(fromName)} ` : ''}<${from}>`,
    `To: ${to.join(', ')}`,
    `Subject: ${encWord(subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@${domain}>`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', wrap(b64(text || '')),
    `--${boundary}`,
    'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', wrap(b64(html || '')),
    `--${boundary}--`, '',
  ].join('\r\n');
}

// smtp: { host, port, user, pass, from, fromName, secure?: TLS ngay từ đầu (mặc định: cổng 465), timeout?: ms (mặc định 20 giây) }
export async function sendMail(smtp, { to, subject, html, text }) {
  const host = String(smtp.host || '').trim(), port = Number(smtp.port) || 465;
  if (!host || !smtp.user || !smtp.pass) throw new Error('Chưa cài đặt máy chủ gửi email (SMTP)');
  const recipients = (Array.isArray(to) ? to : String(to).split(/[\s,;]+/)).filter(Boolean);
  if (!recipients.length) throw new Error('Chưa có email người nhận');
  const from = smtp.from || smtp.user;
  const local = /^(localhost|127\.0\.0\.1)$/.test(host); // chỉ dùng cho kiểm thử

  const secure = smtp.secure ?? port === 465, wait = Number(smtp.timeout) > 0 ? Number(smtp.timeout) : 20_000;
  let sock = secure ? tls.connect({ host, port, servername: host }) : net.connect({ host, port });
  sock.setTimeout(wait);
  let buf = '', waiter = null, failed = null;
  const onData = (d) => { buf += d; pump(); };
  const onErr = (e) => { failed = e; if (waiter) { const w = waiter; waiter = null; w.reject(e); } };
  function attach(s) {
    s.setEncoding('utf8'); s.on('data', onData); s.on('error', onErr);
    // destroy KÈM lỗi để 'error' phát ra: đang chờ kết nối / bắt tay TLS (chưa có waiter) cũng kết thúc, không treo mãi
    s.on('timeout', () => s.destroy(new Error(`Máy chủ email không phản hồi (quá ${Math.round(wait / 1000)} giây)`)));
  }
  function pump() {
    if (!waiter) return;
    // Trả lời nhiều dòng: "250-..." ... "250 ..."
    const lines = buf.split('\r\n');
    for (let i = 0; i < lines.length - 1; i++) {
      if (/^\d{3} /.test(lines[i])) {
        const reply = lines.slice(0, i + 1).join('\n');
        buf = lines.slice(i + 1).join('\r\n');
        const w = waiter; waiter = null;
        w.resolve({ code: Number(lines[i].slice(0, 3)), text: reply });
        return;
      }
    }
  }
  const read = () => new Promise((resolve, reject) => { if (failed) return reject(failed); waiter = { resolve, reject }; pump(); });
  async function cmd(line, expect) {
    if (line !== null) sock.write(line + '\r\n');
    const r = await read();
    if (!expect.includes(r.code)) {
      if (r.code === 535 || r.code === 534) throw new Error('Sai email hoặc mật khẩu ứng dụng SMTP. Với Gmail cần bật xác minh 2 bước và tạo "Mật khẩu ứng dụng".');
      throw new Error(`Máy chủ email từ chối: ${r.text.split('\n').pop()}`);
    }
    return r;
  }

  attach(sock);
  try {
    const opened = (s, ev) => new Promise((ok, bad) => { s.once(ev, ok); s.once('error', bad); s.once('close', () => bad(failed || new Error('Máy chủ email đóng kết nối'))); });
    await opened(sock, secure ? 'secureConnect' : 'connect');
    await cmd(null, [220]);
    let ehlo = await cmd('EHLO ads-guard', [250]);
    if (!secure) {
      if (/STARTTLS/i.test(ehlo.text)) {
        await cmd('STARTTLS', [220]);
        sock.removeListener('data', onData);
        sock = tls.connect({ socket: sock, servername: host });
        attach(sock);
        await opened(sock, 'secureConnect');
        ehlo = await cmd('EHLO ads-guard', [250]);
      } else if (!local) throw new Error('Máy chủ email không hỗ trợ mã hóa (STARTTLS) — dùng cổng 465');
    }
    await cmd('AUTH LOGIN', [334]);
    await cmd(b64(smtp.user), [334]);
    await cmd(b64(smtp.pass), [235]);
    await cmd(`MAIL FROM:<${from}>`, [250]);
    for (const r of recipients) await cmd(`RCPT TO:<${r}>`, [250, 251]);
    await cmd('DATA', [354]);
    const msg = buildMessage({ from, fromName: smtp.fromName, to: recipients, subject, html, text }).replace(/\r\n\./g, '\r\n..');
    await cmd(msg + '\r\n.', [250]);
    sock.write('QUIT\r\n');
    return { ok: true, to: recipients };
  } catch (e) {
    if (e.code === 'ENOTFOUND') throw new Error(`Không tìm thấy máy chủ email "${host}"`);
    if (e.code === 'ECONNREFUSED' || e.code === 'ETIMEDOUT') throw new Error(`Không kết nối được ${host}:${port}`);
    throw e;
  } finally { setTimeout(() => sock.destroy(), 500).unref(); }
}
