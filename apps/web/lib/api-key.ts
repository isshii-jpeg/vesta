// Player API キー生成ユーティリティ
// プレーン値はDB保存せず、SHA-256ハッシュのみ保存。発行時に1度だけ画面表示する
import { createHash, randomBytes } from 'node:crypto';

export function generateApiKey(): { plaintext: string; hash: string } {
  // vsk_<32 hex bytes>
  const plaintext = `vsk_${randomBytes(32).toString('hex')}`;
  const hash = hashApiKey(plaintext);
  return { plaintext, hash };
}

export function hashApiKey(plaintext: string): string {
  return createHash('sha256').update(plaintext).digest('hex');
}
