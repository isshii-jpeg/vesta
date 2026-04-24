// Web Player — ブラウザでサイネージを動かす実装。
// PC をディスプレイに直結したキオスク運用想定。Android 版の参考実装にもなる。
//
// 流れ: APIキーを localStorage に保存 → /api/player/config で割当取得 →
// 順番に再生 → play_log をバッファ → 一定間隔で POST /api/player/logs →
// 5 分ごとに config を refetch。
import type { Metadata } from 'next';
import { PlayerRuntime } from './runtime';

export const metadata: Metadata = {
  title: 'MatchUp Player',
  robots: 'noindex, nofollow',
};

export default function PlayerPage() {
  return <PlayerRuntime />;
}
