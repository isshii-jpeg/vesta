// 古い Player (Web Player のバンドル) を自動で新しくする。
//
// Web Player はページを読み込み直すまで古い JS のまま動き続ける。デプロイ後に RELOAD を送っても、
// その時オフラインだった端末には 15 分で期限切れになって届かない (heartbeat の EXPIRED 処理)。
// そこで heartbeat の中身から「古い Player か」を判定し、有効なときは RELOAD を積む。
//
// 判定: Player は heartbeat に自分の版 (buildId、lib/build-id.ts) を載せる。
//       今のデプロイの版と違えば古い。デプロイ後、表示中の端末はこれで新しい版に追いつく。
//       版を送ってこない (buildId 導入前の) Player も古い扱い。
//       ローカル開発など版が取れない環境では、以前の判定 (clientState も clientBootedAt も無い) だけ。
// 安全装置:
//   - 既定は無効。グローバル管理者が管理画面 (端末一覧) か op players_set_auto_reload で有効にする
//   - 同じ端末に 30 分以内に RELOAD (誰が積んだものでも) があれば積まない
//   - 自動で積むのは 1 端末あたり 24 時間で 3 回まで (読み込み直しても古いままの端末で無限ループしない)
//   - onlyWhileSleeping なら営業時間外 (黒画面中) の端末だけ

import { prisma } from './prisma';
import { getSetting, readSetting, writeSetting } from './app-settings';
import type { AuthedUser } from './auth';
import { PLAYER_BUILD_ID } from './build-id';

export const AUTO_RELOAD_ACTOR = 'system:auto-reload';
const RECENT_RELOAD_MS = 30 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
export const MAX_AUTO_RELOADS_PER_DAY = 3;

export function isOutdatedHeartbeat(body: {
  clientState?: unknown;
  clientBootedAt?: unknown;
  buildId?: string | null;
}): boolean {
  if (body.clientState === undefined && body.clientBootedAt === undefined) return true;
  return isOutdatedBuild(body.buildId);
}

export function isOutdatedBuild(clientBuildId: string | null | undefined): boolean {
  if (!PLAYER_BUILD_ID) return false;
  return clientBuildId !== PLAYER_BUILD_ID;
}

// heartbeat から呼ぶ。積んだら true
export async function maybeEnqueueAutoReload(playerId: string, sleeping: boolean): Promise<boolean> {
  const setting = await getSetting('players.autoReloadOutdated');
  if (!setting.enabled) return false;
  if (setting.onlyWhileSleeping && !sleeping) return false;

  const now = Date.now();
  const [recent, autoToday] = await Promise.all([
    prisma.playerCommand.count({
      where: { playerId, type: 'RELOAD', issuedAt: { gte: new Date(now - RECENT_RELOAD_MS) } },
    }),
    prisma.playerCommand.count({
      where: {
        playerId,
        type: 'RELOAD',
        issuedByEmail: AUTO_RELOAD_ACTOR,
        issuedAt: { gte: new Date(now - DAY_MS) },
      },
    }),
  ]);
  if (recent > 0 || autoToday >= MAX_AUTO_RELOADS_PER_DAY) return false;

  await prisma.playerCommand.create({
    data: { playerId, type: 'RELOAD', issuedById: null, issuedByEmail: AUTO_RELOAD_ACTOR },
  });
  return true;
}

export type AutoReloadStatus = {
  enabled: boolean;
  onlyWhileSleeping: boolean;
  updatedAt: string | null;
  updatedByEmail: string | null;
  // 直近 10 分に通信があり、今のデプロイより古い版の Player で動いている端末
  outdatedOnline: { id: string; name: string; lastSeenAt: string | null }[];
  // 一度も新しい Player になっていない端末 (オフライン含む)
  neverUpdatedCount: number;
  autoReloadsLast24h: number;
};

export async function getAutoReloadStatus(): Promise<AutoReloadStatus> {
  const rec = await readSetting('players.autoReloadOutdated');
  const now = Date.now();
  const players = await prisma.player.findMany({
    select: { id: true, name: true, lastSeenAt: true, clientStateAt: true, clientBuildId: true },
  });
  const outdatedOnline = players
    .filter(
      (p) =>
        p.lastSeenAt &&
        now - p.lastSeenAt.getTime() < 10 * 60 * 1000 &&
        (!p.clientStateAt ||
          p.lastSeenAt.getTime() - p.clientStateAt.getTime() > 5 * 60 * 1000 ||
          isOutdatedBuild(p.clientBuildId)),
    )
    .map((p) => ({ id: p.id, name: p.name, lastSeenAt: p.lastSeenAt?.toISOString() ?? null }));
  const autoReloadsLast24h = await prisma.playerCommand.count({
    where: { type: 'RELOAD', issuedByEmail: AUTO_RELOAD_ACTOR, issuedAt: { gte: new Date(now - DAY_MS) } },
  });
  return {
    enabled: rec.value.enabled,
    onlyWhileSleeping: rec.value.onlyWhileSleeping,
    updatedAt: rec.updatedAt?.toISOString() ?? null,
    updatedByEmail: rec.updatedByEmail,
    outdatedOnline,
    neverUpdatedCount: players.filter((p) => !p.clientStateAt).length,
    autoReloadsLast24h,
  };
}

// 呼び出し側でグローバル管理者であることを確認してから呼ぶ。誰がいつ変えたかは AppSetting 行に残る
export async function setAutoReloadCore(
  user: AuthedUser,
  value: { enabled: boolean; onlyWhileSleeping?: boolean },
): Promise<void> {
  const before = await getSetting('players.autoReloadOutdated');
  const after = { enabled: value.enabled, onlyWhileSleeping: value.onlyWhileSleeping ?? before.onlyWhileSleeping };
  await writeSetting('players.autoReloadOutdated', after, user);
}
