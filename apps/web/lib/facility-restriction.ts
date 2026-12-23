// 施設 (チェーン) ごとの「制限モード」。
//
// チェーンは LOCAL_ADMIN の User 1 人 (端末は Player.createdById、店舗管理者は
// User.parentAdminId でぶら下がる)。その User.facilityRestricted が true の施設では、
// 施設側 (LOCAL_ADMIN / EDITOR) は自分の枠で流す素材の管理だけができ、端末の設定
// (画面の向き・比率、営業時間、時間帯別・割当・配信モード) と再読込以外のリモート操作は
// MatchUp (ADMIN) だけが行う。画面で隠すだけでなく、各 core でもここで拒否する。
//
// フラグは施設ごとに MatchUp がオンにする。稼働中の施設は、施設へ知らせるまでオフのまま
// (オフの施設はこれまでどおり動く)。

import { prisma } from './prisma';
import type { AuthedUser } from './auth';

export class FacilityRestrictedError extends Error {
  constructor() {
    super('この設定は MatchUp が行います。変更が必要なときは MatchUp サポートにご連絡ください');
  }
}

// 端末が制限モードの施設のものか
export async function isPlayerRestricted(playerId: string): Promise<boolean> {
  const row = await prisma.player.findUnique({
    where: { id: playerId },
    select: { createdBy: { select: { facilityRestricted: true } } },
  });
  return row?.createdBy?.facilityRestricted ?? false;
}

// ユーザーが制限モードの施設に属しているか (ADMIN は常に false)
export async function isUserRestricted(user: AuthedUser): Promise<boolean> {
  if (user.role === 'ADMIN') return false;
  const chainId = user.role === 'EDITOR' ? user.parentAdminId : user.id;
  if (!chainId) return false;
  const row = await prisma.user.findUnique({
    where: { id: chainId },
    select: { facilityRestricted: true },
  });
  return row?.facilityRestricted ?? false;
}

// 端末の設定を施設側が変えようとしたら拒否する。ADMIN は通す。
export async function ensureNotRestrictedForPlayer(user: AuthedUser, playerId: string): Promise<void> {
  if (user.role === 'ADMIN') return;
  if (await isPlayerRestricted(playerId)) throw new FacilityRestrictedError();
}
