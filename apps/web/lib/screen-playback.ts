// 管理画面の「画面表示」用: 端末がいま何を再生しているか (heartbeat の自己申告から)。
//
// スクリーンショットは Android アプリが WebView を描き直して撮るため、ハードウェアで
// 描画される動画は写らず黒くなる。動画の番に「真っ黒 = 止まっている」と誤解されないよう、
// 画面表示ではスクリーンショットの代わりに再生中の動画と再生位置を出す。
import { prisma } from './prisma';
import { parseClientState } from './player-client-state';

// これより古い自己申告は「いまの状態」として使わない (heartbeat は 1 分ごと)
const FRESH_MS = 3 * 60_000;

export type ScreenPlayback = {
  title: string;
  mediaType: string;
  // 申告時点の再生位置 (秒)。at からの経過分を足すと今の位置になる
  positionSec: number | null;
  durationSec: number | null;
  at: string;
  sleeping: boolean;
};

export async function getScreenPlayback(playerId: string): Promise<ScreenPlayback | null> {
  const p = await prisma.player.findUnique({
    where: { id: playerId },
    select: { clientStateJson: true, clientStateAt: true },
  });
  if (!p?.clientStateAt || Date.now() - p.clientStateAt.getTime() > FRESH_MS) return null;
  const st = parseClientState(p.clientStateJson);
  const pb = st?.playback;
  if (!pb) return null;
  const ad = await prisma.ad.findUnique({
    where: { id: pb.adId },
    select: { title: true, durationSec: true },
  });
  return {
    title: ad?.title ?? '(不明な素材)',
    mediaType: pb.mediaType,
    positionSec: pb.positionSec,
    durationSec: ad?.durationSec && ad.durationSec > 0 ? ad.durationSec : null,
    at: p.clientStateAt.toISOString(),
    sleeping: st?.sleeping === true,
  };
}
