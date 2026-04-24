// 強めのランダムパスワード生成 (URL safe な base64url から 16 文字)
// crypto.randomBytes ベースで予測不能。
import { randomBytes } from 'node:crypto';

export function generateRandomPassword(length = 16): string {
  // 16 文字の base64url (英数+`-`+`_`)
  // 12バイト → base64url で 16 文字
  return randomBytes(12).toString('base64url').slice(0, length);
}
