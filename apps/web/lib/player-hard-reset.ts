// 端末クライアントを確実に作り直すためのリセットスクリプト。
//
// なぜ新しい command type ではなく EVAL_JS なのか:
//   救いたいのは「古い JS のまま現地で回り続けている端末」なので、新しい type を
//   足しても executeCommand の default に落ちて unknown command type で FAILED に
//   なるだけで届かない。EVAL_JS は既存クライアントが解釈できる唯一の拡張口。
//
// なぜ location.reload() ではダメなのか:
//   RELOAD コマンドの実体は window.location.reload()。Android shell は
//   cacheMode = LOAD_DEFAULT (MainActivity.kt) なので、ドキュメントと JS チャンクが
//   WebView の HTTP キャッシュから返り得る。クエリを変えた location.replace なら
//   別 URL 扱いになり、キャッシュを確実に外して新しいバンドルで起動できる。

// ack より先に遷移すると completedAt が埋まらず、次の heartbeat で同じコマンドが
// 再配信されてリセットループになる。executeCommand は EVAL_JS の戻り値を await して
// から ack を POST するので、遷移は数秒遅らせて ack を先に通す。
const NAV_DELAY_MS = 5_000;

const NAVIGATE = `setTimeout(function () {
  location.replace('/player?v=' + Date.now());
}, ${NAV_DELAY_MS});`;

// 通常のリセット。メディアキャッシュ (adId キー) は内容が変わらない前提なので残す。
// 消すと全素材の再ダウンロードになり、回線が細い店舗では逆に復帰が遅くなる。
export const HARD_RESET_CODE = `
${NAVIGATE}
return 'hard reset: reloading in ${NAV_DELAY_MS / 1000}s (cache-busted)';
`.trim();

// メディアキャッシュごと捨てる版。Cache Storage を消してから遷移すれば、
// media-cache.ts のモジュールレベル memoryIndex もページ破棄で一緒に消えるので、
// CLEAR_CACHE コマンド単体では消せない blob URL まで含めて完全に初期化できる。
export const HARD_RESET_WITH_MEDIA_CODE = `
if ('caches' in window) {
  const names = await caches.keys();
  await Promise.all(names.map(function (n) { return caches.delete(n); }));
}
${NAVIGATE}
return 'hard reset: media cache cleared, reloading in ${NAV_DELAY_MS / 1000}s';
`.trim();

export type HardResetMode = 'reload' | 'reload_with_media';

export function hardResetCodeFor(mode: HardResetMode): string {
  return mode === 'reload_with_media' ? HARD_RESET_WITH_MEDIA_CODE : HARD_RESET_CODE;
}
