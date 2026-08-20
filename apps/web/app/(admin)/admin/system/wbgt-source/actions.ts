'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireGlobalAdmin } from '@/lib/auth';
import { audit } from '@/lib/audit';
import { enqueueConfigRefreshForPlayers } from '@/lib/player-refresh';
import { WBGT_SOURCE_META } from '@/lib/wbgt';
import {
  getTokyoWbgtSource,
  setTokyoWbgtSource,
  playerIdsUsingTokyoWbgt,
} from '@/lib/wbgt-source';
import { ingestJwaTokyoSamples, syncJwaTokyoSpots } from '@/lib/wbgt-ingest';

const PAGE = '/admin/system/wbgt-source';

function back(qs: Record<string, string>): never {
  redirect(`${PAGE}?${new URLSearchParams(qs).toString()}`);
}

const SourceSchema = z.enum(['MOE', 'JWA_TOKYO']);

// 東京都の WBGT 取得元を切り替える。
//
// 切替後は端末が次のポーリング (最大 5 分) を待たずに新しい出典表記へ差し替わるよう、
// 影響端末に FORCE_CONFIG_REFRESH を積む。出典表記は取得元と一致していないといけない
// ので、ここは遅延させたくない。
export async function switchTokyoWbgtSource(formData: FormData) {
  const user = await requireGlobalAdmin();
  const parsed = SourceSchema.safeParse(formData.get('source'));
  if (!parsed.success) back({ error: '取得元の指定が不正です' });
  const next = parsed.data;

  const before = await getTokyoWbgtSource();
  if (before === next) back({ info: `すでに ${WBGT_SOURCE_META[next].label} です` });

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
      back({
        error: `東京暑さマップからの取得に失敗したため切り替えを中止しました: ${
          e instanceof Error ? e.message : String(e)
        }`,
      });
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

  revalidatePath(PAGE);
  revalidatePath('/admin/wbgt');
  back({
    info: `${WBGT_SOURCE_META[next].label} に切り替えました (対象端末 ${affected.length} 台 / ${refreshed} 台に即時反映を通知)`,
  });
}

// 東京暑さマップから今すぐ取り込む (cron を待たずに動作確認したいとき用)。
export async function refetchJwaTokyoNow() {
  await requireGlobalAdmin();

  // redirect() は例外で制御を返すので、try の中では呼ばない。
  let result: Awaited<ReturnType<typeof ingestJwaTokyoSamples>>;
  try {
    await syncJwaTokyoSpots();
    result = await ingestJwaTokyoSamples();
  } catch (e) {
    console.error('[wbgt-source] 手動取り込み失敗:', e);
    back({ error: `取り込みに失敗しました: ${e instanceof Error ? e.message : String(e)}` });
  }

  revalidatePath(PAGE);
  back({ info: `取り込み完了: ${result.written} 件 (${result.note ?? '-'})` });
}
