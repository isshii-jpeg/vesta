// システム全体の設定 (AppSetting テーブル) への型付きアクセス。
//
// 組織にもユーザにも紐づかない「グローバル管理者だけが触るスイッチ」を 1 行 1 キーで持つ。
// 値の形はキーごとに zod スキーマで縛り、読み出し時にパースに失敗したら既定値へフォールバック
// する (壊れた設定行で管理画面ごと落とさないため)。
//
// 追加するときは SETTING_SPECS にキーとスキーマと既定値を足すだけでよい。

import { z } from 'zod';
import { prisma } from './prisma';
import type { AuthedUser } from './auth';
import { AdInsertionRulesSchema, DEFAULT_AD_INSERTION_RULES } from './ad-insertion';
import { DaypartSettingsSchema, DEFAULT_DAYPART_SETTINGS } from './dayparts';

// ── キー定義 ────────────────────────────────────────────────

// 東京都の WBGT をどこから取るか。
//   MOE       … 環境省 熱中症予防情報サイト (既定)
//   JWA_TOKYO … 日本気象協会「東京暑さマップ」
export const WbgtTokyoSourceSchema = z.object({
  source: z.enum(['MOE', 'JWA_TOKYO']).default('MOE'),
});
export type WbgtTokyoSourceSetting = z.infer<typeof WbgtTokyoSourceSchema>;

// 古い Web Player を見つけたら自動で RELOAD を積むか (lib/player-auto-reload.ts)。既定は無効。
export const AutoReloadOutdatedSchema = z.object({
  enabled: z.boolean().default(false),
  // true なら営業時間外 (黒画面中) の端末だけ読み込み直す
  onlyWhileSleeping: z.boolean().default(false),
});

// 営業時間内なのにオフライン / 休止している端末をメールで知らせる (lib/player-down-alert.ts)。既定は無効。
export const PlayerDownAlertSchema = z.object({
  enabled: z.boolean().default(false),
  // 通知先。グローバル管理者が自由に指定する (管理者アカウントのアドレスでなくてもよい)
  emails: z.array(z.string().trim().email()).max(20).default([]),
  // 停止がこの分数続いたら通知する (一時的な回線断・再起動で鳴らさないため)
  graceMinutes: z.number().int().min(5).max(180).default(10),
  // 通知した端末が営業時間内に復旧したら「復旧しました」も送る
  notifyRecovery: z.boolean().default(true),
});
export type PlayerDownAlertSetting = z.infer<typeof PlayerDownAlertSchema>;

const SETTING_SPECS = {
  'wbgt.tokyoSource': {
    schema: WbgtTokyoSourceSchema,
    fallback: { source: 'MOE' } as WbgtTokyoSourceSetting,
  },
  // 運営広告の挿入頻度ルール (lib/ad-insertion.ts)。既定は無効。
  'adInsertion.rules': {
    schema: AdInsertionRulesSchema,
    fallback: DEFAULT_AD_INSERTION_RULES,
  },
  // 流す時間帯 (朝・昼〜夕方・夜) の区切りの時刻 (lib/dayparts.ts)。MatchUp だけが変える
  dayparts: {
    schema: DaypartSettingsSchema,
    fallback: DEFAULT_DAYPART_SETTINGS,
  },
  'players.autoReloadOutdated': {
    schema: AutoReloadOutdatedSchema,
    fallback: { enabled: false, onlyWhileSleeping: false } as z.infer<typeof AutoReloadOutdatedSchema>,
  },
  'alerts.playerDown': {
    schema: PlayerDownAlertSchema,
    fallback: { enabled: false, emails: [], graceMinutes: 10, notifyRecovery: true } as PlayerDownAlertSetting,
  },
} as const;

export type SettingKey = keyof typeof SETTING_SPECS;
type SettingValue<K extends SettingKey> = z.infer<(typeof SETTING_SPECS)[K]['schema']>;

// ── 読み書き ────────────────────────────────────────────────

export type SettingRecord<K extends SettingKey> = {
  value: SettingValue<K>;
  updatedAt: Date | null;
  updatedByEmail: string | null;
};

export async function readSetting<K extends SettingKey>(key: K): Promise<SettingRecord<K>> {
  const spec = SETTING_SPECS[key];
  const row = await prisma.appSetting.findUnique({ where: { key } });
  if (!row) {
    return { value: spec.fallback as SettingValue<K>, updatedAt: null, updatedByEmail: null };
  }
  const parsed = spec.schema.safeParse(row.valueJson);
  return {
    value: (parsed.success ? parsed.data : spec.fallback) as SettingValue<K>,
    updatedAt: row.updatedAt,
    updatedByEmail: row.updatedByEmail,
  };
}

// 値だけ欲しいとき用のショートカット。
export async function getSetting<K extends SettingKey>(key: K): Promise<SettingValue<K>> {
  return (await readSetting(key)).value;
}

export async function writeSetting<K extends SettingKey>(
  key: K,
  value: SettingValue<K>,
  user: AuthedUser | null,
): Promise<void> {
  // 呼び出し側の型が緩くても壊れた値を書かないよう、保存前にもう一度パースする。
  const parsed = SETTING_SPECS[key].schema.parse(value);
  await prisma.appSetting.upsert({
    where: { key },
    create: {
      key,
      valueJson: parsed,
      updatedById: user?.id ?? null,
      updatedByEmail: user?.email ?? null,
    },
    update: {
      valueJson: parsed,
      updatedById: user?.id ?? null,
      updatedByEmail: user?.email ?? null,
    },
  });
}
