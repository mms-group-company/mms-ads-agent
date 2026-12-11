// So sánh chuỗi bí mật (chữ ký, khoá) không lộ thời gian. So độ dài theo BYTE, không theo số ký tự:
// chuỗi có ký tự ngoài ASCII (vd 'é') dài bằng nhau về ký tự nhưng khác số byte → timingSafeEqual ném lỗi.
import crypto from 'node:crypto';

export function safeEqual(a, b) {
  const x = Buffer.from(String(a ?? '')), y = Buffer.from(String(b ?? ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
