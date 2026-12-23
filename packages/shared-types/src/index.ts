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

export const MediaTypeSchema = z.enum(['VIDEO', 'IMAGE', 'HTML']);
export type MediaType = z.infer<typeof MediaTypeSchema>;

export const TransitionSchema = z.enum(['NONE', 'FADE']);
export type Transition = z.infer<typeof TransitionSchema>;

// 素材のはめ方 (配信用に解決済みの形)
export const FramingOutSchema = z.object({
  fit: z.enum(['contain', 'cover', 'fill', 'none']),
  focal: z.object({ x: z.number(), y: z.number() }),
  crop: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).nullable(),
  // 'black' / 'blur' / '#rrggbb'
  background: z.string(),
});
export type FramingOut = z.infer<typeof FramingOutSchema>;

// 端末の画面の形。未設定の端末には送らない (従来どおり画面いっぱいに出す)。
export const DisplayOutSchema = z.object({
  // "16:9" / "9:16" など。コンテンツ面の比率
  aspect: z.string(),
  rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
  // APP = Android アプリに向きを依頼 / CSS = Web Player が画面ごと回す
  rotateBy: z.enum(['APP', 'CSS']),
  background: z.string(),
});
export type DisplayOut = z.infer<typeof DisplayOutSchema>;

// Player が起動時に取得する設定
export const PlayerConfigSchema = z.object({
  playerId: z.string(),
  mode: PlayerModeSchema,
  playlist: z
    .object({
      id: z.string(),
      // 配信内容の指紋。端末は heartbeat でこれをそのまま返し、管理画面が
      // 「今配信されるはずの指紋」と突き合わせて古い内容で回っていないか判定する。
      // 署名 URL は 1 時間で変わるので指紋には含まれない。
      fingerprint: z.string().optional(),
      items: z.array(
        z.object({
          adId: z.string(),
          mediaUrl: z.string().url(),
          mediaType: MediaTypeSchema,
          durationSec: z.number().int().positive(),
          orderIndex: z.number().int().nonnegative(),
          transition: TransitionSchema,
          // 運営広告として合間に挿入されたアイテムなら true (プレイリスト本体には無い)。
          // 端末の再生処理は区別しない。旧端末との互換のため任意。
          inserted: z.boolean().optional(),
          // 長尺動画の途中に入ったブレイク (ミッドロール) の広告
          midRoll: z.boolean().optional(),
          // ── 長尺動画 (端末が X-MatchUp-Player-Caps: segments,streaming を申告したときだけ付く) ──
          // true: ダウンロード完了を待たずにストリーミング再生し、裏でキャッシュする
          streaming: z.boolean().optional(),
          // 動画の一部区間だけを再生する。endSec が null なら最後まで (ended で終わる)。
          // 同じ adId の区間が広告をはさんで続く。
          segment: z
            .object({
              index: z.number().int().nonnegative(),
              count: z.number().int().positive(),
              startSec: z.number().nonnegative(),
              endSec: z.number().positive().nullable(),
            })
            .nullable()
            .optional(),
          // 再生側で下げる音量 (dB, 0 以下)。長尺動画はファイルを書き換えずにここで揃える。
          gainDb: z.number().nullable().optional(),
          // 画面へのはめ方 (サーバが端末の比率に合わせて解決済み。lib/display.ts の ResolvedFraming)。
          // 無ければ従来どおり全体を収める (contain)。
          framing: FramingOutSchema.optional(),
        }),
      ),
      // 配信意図はあったが署名 URL を発行できず端末に送れなかった素材。
      // 端末側では使わないが、疎通確認とデバッグのために載せる。
      droppedItems: z
        .array(z.object({ adId: z.string(), adTitle: z.string(), reason: z.string() }))
        .optional(),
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
  // WBGT (熱中症指数) オーバーレイ。null なら表示無し。
  wbgt: z
    .object({
      prefecture: z.string(),
      spotName: z.string().optional(),
      // 取得元。'MOE' = 環境省、'JWA_TOKYO' = 東京暑さマップ (日本気象協会)。
      // 旧端末との互換のため任意。未指定なら環境省とみなす。
      source: z.enum(['MOE', 'JWA_TOKYO']).optional(),
      // バッジに出す出典表記。取得元によって変わるのでサーバから文言ごと渡す。
      // 未指定なら端末側が環境省の文言にフォールバックする。
      creditText: z.string().optional(),
      wbgtC: z.number(),
      level: z.number().int().min(1).max(5),
      levelLabel: z.string(),
      measuredAt: z.string().datetime(),
      position: z.enum(['TOP_RIGHT', 'BOTTOM_RIGHT', 'TOP_LEFT', 'BOTTOM_LEFT']),
      size: z.enum(['S', 'M', 'L', 'XL']),
      sizeScale: z.number().min(0.5).max(3).default(1),
      showSpotName: z.boolean().default(true),
      showLevelLabel: z.boolean().default(true),
      showCredit: z.boolean().default(true),
      mode: z.enum(['ALWAYS', 'BETWEEN_ADS', 'INTERVAL', 'ALERT_ONLY']),
      betweenAdsSec: z.number().int().min(1).max(60),
      intervalMinutes: z.number().int().min(1).max(180),
      intervalShowSec: z.number().int().min(1).max(300),
      alertThreshold: z.number().int().min(1).max(5),
    })
    .nullable()
    .optional(),
  display: DisplayOutSchema.nullable().optional(),
  // 緊急のお知らせ (画面いっぱいに文字を重ねる)。endsAt を過ぎたら端末側でも消す
  emergency: z
    .object({
      id: z.string(),
      message: z.string(),
      endsAt: z.string().datetime(),
    })
    .nullable()
    .optional(),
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
//
// 重要: estimatedAgeBucket/Gender はサーバから見ても個人特定できない粒度の集計値のみ。
// 顔画像/特徴量は端末を出ない (端末上で集計→破棄→集計値のみPOST)。
export const AGE_BUCKETS = [
  'UNDER_18',
  'AGE_18_24',
  'AGE_25_34',
  'AGE_35_44',
  'AGE_45_54',
  'AGE_55_64',
  'AGE_65_PLUS',
  'UNKNOWN',
] as const;
export type AgeBucket = (typeof AGE_BUCKETS)[number];
export const AgeBucketSchema = z.enum(AGE_BUCKETS);

export const AudienceEventEntrySchema = z.object({
  observedAt: z.string().datetime(),
  estimatedAgeBucket: AgeBucketSchema.optional(),
  estimatedGender: z.enum(['MALE', 'FEMALE', 'UNKNOWN']).optional(),
  estimatedCount: z.number().int().nonnegative(),
  attentionSeconds: z.number().nonnegative(),
  impressionId: z.string().optional(),
});
export type AudienceEventEntry = z.infer<typeof AudienceEventEntrySchema>;

export const AudienceEventBatchSchema = z.object({
  playerId: z.string(),
  entries: z.array(AudienceEventEntrySchema).max(1000),
});
export type AudienceEventBatch = z.infer<typeof AudienceEventBatchSchema>;
