// 長尺動画の CM 位置 (ミッドロール) まわりの処理本体。
// 管理画面 (素材の詳細ページ) と管理 API の op (./assets.ts) の両方から呼ぶ。

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { Prisma, type Ad } from '@prisma/client';
import type { AuthedUser } from '../auth';
import { prisma } from '../prisma';
import { audit } from '../audit';
import { getSetting } from '../app-settings';
import {
  NATURAL_SCORE,
  parseBreakCandidates,
  parseBreakOverride,
  resolveAdBreaks,
  type BreakKind,
} from '../ad-breaks';
import { formatDuration, isLongVideo } from '../media-limits';
import { MAX_ANALYSIS_ATTEMPTS, requestReanalysis } from '../media-analysis';
import { enqueueConfigRefreshForPlayers } from '../player-refresh';

const KIND_LABEL: Record<BreakKind, string> = { silence: '無音', scene: 'シーン転換', black: '暗転' };

export type AnalysisStatus = 'NOT_NEEDED' | 'WAITING' | 'RUNNING' | 'DONE' | 'FAILED';

export function analysisStatusOf(ad: Ad): AnalysisStatus {
  if (!isLongVideo(ad)) return 'NOT_NEEDED';
  if (ad.mediaAnalyzedAt) return 'DONE';
  if (ad.mediaAnalysisAttempts >= MAX_ANALYSIS_ATTEMPTS) return 'FAILED';
  if (ad.mediaAnalysisStartedAt) return 'RUNNING';
  return 'WAITING';
}

export const ANALYSIS_STATUS_LABEL: Record<AnalysisStatus, string> = {
  NOT_NEEDED: '対象外 (10 分以下)',
  WAITING: '解析待ち (5 分以内に開始)',
  RUNNING: '解析中',
  DONE: '解析済み',
  FAILED: '解析に失敗',
};

// 素材の長尺動画としての状態と、今のルールで実際に入る CM 位置。
export async function describeLongVideo(ad: Ad) {
  const rules = await getSetting('adInsertion.rules');
  const status = analysisStatusOf(ad);
  const candidates = parseBreakCandidates(ad.breakCandidatesJson);
  const manual = parseBreakOverride(ad.adBreaksOverrideJson);
  const breaks = isLongVideo(ad) ? resolveAdBreaks(ad, rules.midRoll) : [];
  return {
    isLongVideo: isLongVideo(ad),
    sizeBytes: ad.sizeBytes,
    durationLabel: formatDuration(ad.durationSec),
    analysis: {
      status,
      label: ANALYSIS_STATUS_LABEL[status],
      analyzedAt: ad.mediaAnalyzedAt?.toISOString() ?? null,
      attempts: ad.mediaAnalysisAttempts,
      error: ad.mediaAnalysisError,
    },
    // 再生側で下げる音量 (dB)。元のラウドネス (LUFS) から計算
    playbackGainDb: ad.playbackGainDb,
    measuredLufs: ad.measuredLufs,
    midRollRules: rules.midRoll,
    breaksMode: manual !== null ? ('MANUAL' as const) : ('AUTO' as const),
    // 実際に入る位置。natural=false は近くに切れ目が無く目安の位置で切ったもの
    breaks: breaks.map((b) => ({
      atSec: b.t,
      at: formatDuration(b.t),
      natural: b.natural,
      reason: b.source === 'manual' ? '手動指定' : b.kinds.map((k) => KIND_LABEL[k]).join('+') || '目安の位置',
    })),
    candidateCount: candidates.length,
    naturalCandidateCount: candidates.filter((c) => c.score >= NATURAL_SCORE).length,
    // 上位の候補 (手で選び直すときの参考)
    topCandidates: [...candidates]
      .sort((a, b) => b.score - a.score)
      .slice(0, 30)
      .sort((a, b) => a.t - b.t)
      .map((c) => ({
        atSec: c.t,
        at: formatDuration(c.t),
        score: c.score,
        kinds: c.kinds.map((k) => KIND_LABEL[k]),
      })),
  };
}

// CM 位置が変わると、その動画を流している端末の配信内容 (区間分け) が変わる。
// 時間帯スロット経由の割当もあるので、挿入設定の変更と同じく全端末に再取得を通知する
// (未処理の通知が積まれている端末は飛ばされる)。
async function allPlayerIds(): Promise<string[]> {
  return (await prisma.player.findMany({ select: { id: true } })).map((p) => p.id);
}

const SetBreaksSchema = z.object({
  adId: z.string().min(1),
  // null = 自動 (解析結果から選ぶ) に戻す / [] = この動画には CM を入れない
  breaksSec: z.array(z.number().nonnegative()).max(50).nullable(),
});

export async function setAdBreaksCore(user: AuthedUser, input: unknown) {
  const parsed = SetBreaksSchema.safeParse(input);
  if (!parsed.success) throw new Error('CM 位置の指定が不正です (秒の配列か null)');
  const ad = await prisma.ad.findUnique({ where: { id: parsed.data.adId } });
  if (!ad) throw new Error('素材が見つかりません');
  if (ad.mediaType !== 'VIDEO') throw new Error('動画ではありません');
  const list = parsed.data.breaksSec;
  if (list) {
    const bad = list.filter((t) => t < 5 || t > ad.durationSec - 5);
    if (bad.length > 0) {
      throw new Error(
        `動画の長さ (${formatDuration(ad.durationSec)}) の範囲外の位置があります: ${bad.map(formatDuration).join(', ')}`,
      );
    }
  }
  const before = parseBreakOverride(ad.adBreaksOverrideJson);
  const sorted = list ? [...new Set(list.map((t) => Math.round(t * 10) / 10))].sort((a, b) => a - b) : null;
  await prisma.ad.update({
    where: { id: ad.id },
    // Prisma の Json? に null を入れるには DbNull を使う
    data: { adBreaksOverrideJson: sorted === null ? Prisma.DbNull : sorted },
  });
  await audit({
    user,
    action: 'AD_BREAKS_CHANGED',
    targetKind: 'ad',
    targetId: ad.id,
    meta: { op: sorted === null ? 'auto' : 'manual', before, after: sorted, title: ad.title },
  });
  const refreshed = await enqueueConfigRefreshForPlayers(await allPlayerIds(), user);
  revalidatePath(`/admin/assets/${ad.id}`);
  const updated = await prisma.ad.findUniqueOrThrow({ where: { id: ad.id } });
  return { ...(await describeLongVideo(updated)), refreshedPlayers: refreshed };
}

export async function reanalyzeCore(user: AuthedUser, adId: string) {
  const ad = await prisma.ad.findUnique({ where: { id: adId } });
  if (!ad) throw new Error('素材が見つかりません');
  if (!isLongVideo(ad)) throw new Error('10 分以下の動画は解析の対象外です');
  await requestReanalysis(ad.id);
  await audit({
    user,
    action: 'AD_BREAKS_CHANGED',
    targetKind: 'ad',
    targetId: ad.id,
    meta: { op: 'reanalyze', title: ad.title },
  });
  revalidatePath(`/admin/assets/${ad.id}`);
  return { ok: true, message: '再解析を予約しました (5 分以内に開始、60 分動画で数分かかります)' };
}
