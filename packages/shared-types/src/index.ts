// MatchUp - 共有型定義
//
// API request/response の型と、Player ↔ Server で共有する Context / Selector 抽象を
// Zod schema で定義する。Web/API/Player から import して使う。
//
// 現状は Phase 1 で必要になる最小セットのみ。Sprint ごとに追加していく。

import { z } from 'zod';

// ─────────────────────────────────────────────────────────────
// Player 抽象 (Phase 1 から導入: ContextProvider / AdSelector)
// ─────────────────────────────────────────────────────────────

export const PlayerModeSchema = z.enum(['PLAYLIST', 'DYNAMIC']);
export type PlayerMode = z.infer<typeof PlayerModeSchema>;

// ContextSnapshot: Player 上の各 Provider が出力する1回分のスナップショット
// Phase 1 では time/location のみ。Phase 4 で audience が加わる
export const ContextSnapshotSchema = z.object({
  type: z.string(), // "time" | "location" | "audience" | ...
  observedAt: z.string().datetime(),
  payload: z.record(z.unknown()),
});
export type ContextSnapshot = z.infer<typeof ContextSnapshotSchema>;

// AggregatedContext: Selector が次の広告を決めるときに見る統合コンテキスト
export const AggregatedContextSchema = z.object({
  time: z
    .object({
      hour: z.number().int().min(0).max(23),
      dayOfWeek: z.number().int().min(0).max(6),
    })
    .optional(),
  location: z
    .object({
      label: z.string().optional(),
    })
    .optional(),
  // Phase 4 で書き込み開始 (Edge AI モジュール)
  audience: z
    .object({
      estimatedAgeBucket: z.string().optional(),
      estimatedGender: z.enum(['MALE', 'FEMALE', 'UNKNOWN']).optional(),
      estimatedCount: z.number().int().nonnegative().optional(),
      attentionSeconds: z.number().nonnegative().optional(),
    })
    .optional(),
});
export type AggregatedContext = z.infer<typeof AggregatedContextSchema>;

// ─────────────────────────────────────────────────────────────
// Player ↔ Server API
// ─────────────────────────────────────────────────────────────

// Player が起動時に取得する設定
export const PlayerConfigSchema = z.object({
  playerId: z.string(),
  mode: PlayerModeSchema,
  playlist: z
    .object({
      id: z.string(),
      items: z.array(
        z.object({
          adId: z.string(),
          mediaUrl: z.string().url(),
          durationSec: z.number().int().positive(),
          orderIndex: z.number().int().nonnegative(),
        }),
      ),
    })
    .nullable(),
  ruleset: z
    .object({
      id: z.string(),
      dsl: z.record(z.unknown()),
      ads: z.array(
        z.object({
          adId: z.string(),
          mediaUrl: z.string().url(),
          durationSec: z.number().int().positive(),
          targetingRules: z.record(z.unknown()),
          priority: z.number().int(),
        }),
      ),
    })
    .nullable(),
});
export type PlayerConfig = z.infer<typeof PlayerConfigSchema>;

// 再生ログ (Player → Server バッチ送信)
export const PlayLogEntrySchema = z.object({
  adId: z.string(),
  playedAt: z.string().datetime(),
  durationSec: z.number().int().nonnegative(),
  completed: z.boolean(),
  impressionId: z.string(),
});
export type PlayLogEntry = z.infer<typeof PlayLogEntrySchema>;

export const PlayLogBatchSchema = z.object({
  playerId: z.string(),
  entries: z.array(PlayLogEntrySchema).max(1000),
});
export type PlayLogBatch = z.infer<typeof PlayLogBatchSchema>;

// 匿名視聴ログ (Phase 4 から)
export const AudienceEventEntrySchema = z.object({
  observedAt: z.string().datetime(),
  estimatedAgeBucket: z.string().optional(),
  estimatedGender: z.enum(['MALE', 'FEMALE', 'UNKNOWN']).optional(),
  estimatedCount: z.number().int().nonnegative(),
  attentionSeconds: z.number().nonnegative(),
  impressionId: z.string().optional(),
});
export type AudienceEventEntry = z.infer<typeof AudienceEventEntrySchema>;
