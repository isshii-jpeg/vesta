// WBGT 取得元の切替・手動取り込み・日次レポート設定の処理本体。
//
// 管理画面のサーバアクション (system/wbgt-source/actions.ts, settings-actions.ts) と
// 管理 API の op (./system.ts) が共有する。ここでは require*() / redirect() を呼ばない。
// 失敗は SystemOpError を投げる。呼び出し側はグローバル管理者であることを確認済みとする。

import { z } from 'zod';
import type { AuthedUser } from '../auth';
import { prisma } from '../prisma';
import { audit } from '../audit';
import { enqueueConfigRefreshForPlayers } from '../player-refresh';
import { WBGT_SOURCE_META, type WbgtSourceId } from '../wbgt';
import { getTokyoWbgtSource, setTokyoWbgtSource, playerIdsUsingTokyoWbgt } from '../wbgt-source';
import { ingestJwaTokyoSamples, syncJwaTokyoSpots, type IngestResult } from '../wbgt-ingest';

export class SystemOpError extends Error {}

export const TokyoSourceSchema = z.enum(['MOE', 'JWA_TOKYO']);

// 東京都の WBGT 取得元を切り替える。
//
// 切替後は端末が次のポーリング (最大 5 分) を待たずに新しい出典表記へ差し替わるよう、
// 影響端末に FORCE_CONFIG_REFRESH を積む。出典表記は取得元と一致していないといけない
// ので、ここは遅延させたくない。
//
// changed=false (すでにその取得元) のときは何もしない。
export async function switchTokyoWbgtSourceCore(
  user: AuthedUser,
  sourceRaw: unknown,
): Promise<
  | { changed: false; source: WbgtSourceId; message: string }
  | {
      changed: true;
      before: WbgtSourceId;
      source: WbgtSourceId;
      affectedPlayers: number;
      refreshed: number;
      ingested: number;
      message: string;
    }
> {
  const parsed = TokyoSourceSchema.safeParse(sourceRaw);
  if (!parsed.success) throw new SystemOpError('取得元の指定が不正です');
  const next = parsed.data;

  const before = await getTokyoWbgtSource();
  if (before === next) {
    return { changed: false, source: next, message: `すでに ${WBGT_SOURCE_META[next].label} です` };
  }

  // 東京暑さマップに切り替えるときは、切り替えた瞬間から値が出るように
  // マスタ同期と初回取り込みを先に済ませる。ここで失敗したら切り替えない
  // (取得元だけ変わって値が空、という状態を作らないため)。
  let ingested = 0;
  if (next === 'JWA_TOKYO') {
    try {
      await syncJwaTokyoSpots();
      ingested = (await ingestJwaTokyoSamples()).written;
    } catch (e) {
      console.error('[wbgt-source] JWA_TOKYO の初回取り込みに失敗:', e);
      throw new SystemOpError(
        `東京暑さマップからの取得に失敗したため切り替えを中止しました: ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
    }
  }

  await setTokyoWbgtSource(next, user);

  const affected = await playerIdsUsingTokyoWbgt();
  const refreshed = await enqueueConfigRefreshForPlayers(affected, user);

  await audit({
    user,
    action: 'WBGT_SOURCE_CHANGED',
    targetKind: 'appSetting',
    targetId: 'wbgt.tokyoSource',
    meta: { before, after: next, affectedPlayers: affected.length, ingested },
  });

  return {
    changed: true,
    before,
    source: next,
    affectedPlayers: affected.length,
    refreshed,
    ingested,
    message: `${WBGT_SOURCE_META[next].label} に切り替えました (対象端末 ${affected.length} 台 / ${refreshed} 台に即時反映を通知)`,
  };
}

// 東京暑さマップから今すぐ取り込む (cron を待たずに動作確認したいとき用)。
export async function refetchJwaTokyoNowCore(): Promise<IngestResult & { message: string }> {
  let result: IngestResult;
  try {
    await syncJwaTokyoSpots();
    result = await ingestJwaTokyoSamples();
  } catch (e) {
    console.error('[wbgt-source] 手動取り込み失敗:', e);
    throw new SystemOpError(`取り込みに失敗しました: ${e instanceof Error ? e.message : String(e)}`);
  }
  return { ...result, message: `取り込み完了: ${result.written} 件 (${result.note ?? '-'})` };
}

// 「今日のレポート」メールの受信オン/オフ (実行者自身のユーザーレコード)。
export async function setDailyReportEnabledCore(user: AuthedUser, enabled: boolean): Promise<void> {
  await prisma.user.update({
    where: { id: user.id },
    data: { dailyReportEnabled: enabled },
  });
}

export async function getDailyReportEnabled(user: AuthedUser): Promise<boolean> {
  const row = await prisma.user.findUnique({
    where: { id: user.id },
    select: { dailyReportEnabled: true },
  });
  return row?.dailyReportEnabled ?? false;
}
