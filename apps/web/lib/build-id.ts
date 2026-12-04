// いま動いているデプロイの版 (Web Player のバンドルとサーバで同じ値)。
//
// next.config.js がビルド時に NEXT_PUBLIC_PLAYER_BUILD_ID として埋め込むので、
// 同じビルドから出たクライアント (/player) とサーバ (heartbeat) は必ず同じ値になる。
// 端末が heartbeat で自分の版を送り、サーバの版と違えば「古い画面のまま」と判断して
// RELOAD を積む (lib/player-auto-reload.ts)。
// ローカル開発など版が取れない環境では null (この判定はしない)。
export const PLAYER_BUILD_ID: string | null = process.env.NEXT_PUBLIC_PLAYER_BUILD_ID || null;
