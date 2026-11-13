// WBGT・システム設定・ダッシュボード/統計・監査ログ。
//
// 変更系の処理本体は ./system-core.ts (管理画面の system/wbgt-source/actions.ts と
// settings-actions.ts と共有)。閲覧系の集計は ./stats-core.ts。

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { AuditAction } from '@prisma/client';
import { prisma } from '../prisma';
import { isEmailConfigured } from '../email';
import { buildDailyReport } from '../daily-report';
import { getAdvertiserStats, getCampaignBreakdown } from '../stats';
import { formatJst } from '../ad-insertion';
import { defineOp, type AdminOp } from './define';
import {
  getDailyReportEnabled,
  refetchJwaTokyoNowCore,
  setDailyReportEnabledCore,
  switchTokyoWbgtSourceCore,
  TokyoSourceSchema,
} from './system-core';
import { migrateMediaToR2 } from '../media-migration';
import { mediaBackend } from '../media-storage';
import { getGlobalDashboard, getPlayStats, getWbgtStatus, listAuditLogs } from './stats-core';

const DAY_MS = 24 * 60 * 60 * 1000;

const isoDate = (what: string) =>
  z
    .string()
    .refine((s) => !Number.isNaN(Date.parse(s)), { message: `${what} が日時として読めません` })
    .describe(`${what}。+09:00 付き ISO 8601 (例: 2026-11-01T00:00:00+09:00)`);

function resolveRange(since: string | undefined, until: string | undefined, defaultDays: number, maxDays: number) {
  const u = until ? new Date(until) : new Date();
  const s = since ? new Date(since) : new Date(u.getTime() - defaultDays * DAY_MS);
  if (s >= u) throw new Error('since は until より前にしてください');
  if (u.getTime() - s.getTime() > maxDays * DAY_MS) throw new Error(`期間は最大 ${maxDays} 日です`);
  return { since: s, until: u };
}

// ─── WBGT ────────────────────────────────────────────────────

const wbgtStatus = defineOp({
  name: 'wbgt_status',
  title: '熱中症指数 (WBGT) の状況',
  description:
    '端末ごとの WBGT 表示の ON/OFF・都道府県・最新値と警戒レベル・計測時刻、警戒以上の端末数、' +
    '東京都の取得元 (MOE=環境省 / JWA_TOKYO=東京暑さマップ) と取り込み状況を返す。',
  scope: 'read',
  input: z.object({
    includeDisabled: z
      .boolean()
      .optional()
      .describe('true なら WBGT 表示 OFF の端末も players に含める (既定は名前だけ disabledPlayers に)'),
  }),
  run: async (input) => getWbgtStatus(input),
});

const wbgtSwitchTokyoSource = defineOp({
  name: 'wbgt_switch_tokyo_source',
  title: '東京都の WBGT 取得元を切り替え',
  description:
    '東京都に設置した端末が参照する WBGT の取得元を切り替える (東京都以外は常に環境省)。' +
    'JWA_TOKYO (東京暑さマップ) は日本気象協会の許諾が前提なので、ユーザーが明示的に指示したときだけ使う。' +
    'JWA_TOKYO への切替時は先に取り込みを行い、失敗したら切り替えない。影響端末には即時反映を通知する。',
  scope: 'write',
  input: z.object({
    source: TokyoSourceSchema.describe('MOE = 環境省 (既定) / JWA_TOKYO = 東京暑さマップ'),
  }),
  run: async (input, user) => {
    const r = await switchTokyoWbgtSourceCore(user, input.source);
    if (r.changed) {
      revalidatePath('/admin/system/wbgt-source');
      revalidatePath('/admin/wbgt');
    }
    return r;
  },
});

const wbgtRefetchJwaTokyo = defineOp({
  name: 'wbgt_refetch_jwa_tokyo',
  title: '東京暑さマップから今すぐ取り込み',
  description:
    'cron を待たずに東京暑さマップ (JWA) の観測点マスタと最新値を取り込む。動作確認用。' +
    'JWA のサーバにアクセスするので、許諾の確認が取れている場合だけ使う。',
  scope: 'write',
  input: z.object({}),
  run: async () => {
    const r = await refetchJwaTokyoNowCore();
    revalidatePath('/admin/system/wbgt-source');
    return r;
  },
});

// ─── システム設定 ────────────────────────────────────────────

const systemGetDailyReport = defineOp({
  name: 'system_get_daily_report',
  title: '日次レポートメールの設定を確認',
  description:
    'トークン所有者 (グローバル管理者) が毎晩「今日のレポート」メールを受け取る設定か、メール送信が構成済みかを返す。',
  scope: 'read',
  input: z.object({}),
  run: async (_input, user) => ({
    email: user.email,
    dailyReportEnabled: await getDailyReportEnabled(user),
    emailConfigured: isEmailConfigured(),
  }),
});

const systemSetDailyReport = defineOp({
  name: 'system_set_daily_report',
  title: '日次レポートメールの受信を切り替え',
  description: 'トークン所有者 (グローバル管理者) 自身の「今日のレポート」メール受信を ON/OFF する。',
  scope: 'write',
  input: z.object({ enabled: z.boolean().describe('true = 受け取る / false = 受け取らない') }),
  run: async (input, user) => {
    await setDailyReportEnabledCore(user, input.enabled);
    revalidatePath('/admin');
    return {
      email: user.email,
      dailyReportEnabled: input.enabled,
      emailConfigured: isEmailConfigured(),
    };
  },
});

// ─── 統計 ────────────────────────────────────────────────────

const statsDashboard = defineOp({
  name: 'stats_dashboard',
  title: '管理ダッシュボードの概要',
  description:
    'グローバル管理者ダッシュボードの内容: 端末数/オンライン数/稼働時間内の数、24h・7日の再生回数、WBGT 警戒以上の端末数、' +
    '広告審査待ち数、24h の再生 TOP5 広告、エラー端末、直近のリモート操作、店舗のプレイリスト更新フィード、日次レポート設定。',
  scope: 'read',
  input: z.object({}),
  run: async (_input, user) => getGlobalDashboard(user.id),
});

const statsPlays = defineOp({
  name: 'stats_plays',
  title: '再生回数の集計',
  description:
    '期間内の再生ログ (PlayLog) を集計し、合計・日別 (JST)・端末別・広告別の再生回数と秒数を返す。端末や広告 (素材) で絞れる。' +
    'logLimit を指定すると新しい順の再生ログも返す。',
  scope: 'read',
  input: z.object({
    since: isoDate('集計開始 (含む)').optional().describe('集計開始 (含む)。省略時は until の 7 日前。+09:00 付き ISO'),
    until: isoDate('集計終了 (含まない)').optional().describe('集計終了 (含まない)。省略時は現在。+09:00 付き ISO'),
    playerIds: z.array(z.string()).optional().describe('端末 id で絞る'),
    adIds: z.array(z.string()).optional().describe('広告/素材 (Ad) id で絞る'),
    top: z.number().int().min(1).max(100).optional().describe('端末別・広告別の上位件数 (既定 20)'),
    logLimit: z.number().int().min(0).max(200).optional().describe('返す再生ログの件数 (既定 0 = 返さない、最大 200)'),
  }),
  run: async (input) => {
    const range = resolveRange(input.since, input.until, 7, 92);
    return getPlayStats({
      ...range,
      playerIds: input.playerIds,
      adIds: input.adIds,
      top: input.top ?? 20,
      logLimit: input.logLimit ?? 0,
    });
  },
});

const statsDailyReport = defineOp({
  name: 'stats_daily_report',
  title: '日次レポート (指定日)',
  description:
    '毎晩メールで送る「今日のレポート」と同じ内容を、指定日 (JST) について返す: 端末の稼働、再生回数、TOP 広告、新規素材、プレイリスト変更、端末別再生数。',
  scope: 'read',
  input: z.object({
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional()
      .describe('対象日 YYYY-MM-DD (JST)。省略時は今日'),
  }),
  run: async (input) => {
    // JST の正午を参照時刻にすればその日の範囲になる
    const ref = input.date ? new Date(`${input.date}T12:00:00+09:00`) : new Date();
    if (Number.isNaN(ref.getTime())) throw new Error('date が日付として読めません');
    return buildDailyReport(ref);
  },
});

const statsAdvertiser = defineOp({
  name: 'stats_advertiser',
  title: '広告主の配信実績と金額',
  description:
    '広告主組織 1 つについて、期間内の日別再生回数・秒数・金額 (税抜/消費税/税込) とキャンペーン別内訳を返す (広告主ダッシュボードと同じ計算)。',
  scope: 'read',
  input: z.object({
    orgId: z.string().min(1).describe('広告主組織 (Organization type=ADVERTISER) の id'),
    since: isoDate('集計開始 (含む)').optional().describe('集計開始。省略時は until の 30 日前。+09:00 付き ISO'),
    until: isoDate('集計終了').optional().describe('集計終了。省略時は現在。+09:00 付き ISO'),
  }),
  run: async (input) => {
    const org = await prisma.organization.findUnique({
      where: { id: input.orgId },
      select: { id: true, name: true, type: true },
    });
    if (!org || org.type !== 'ADVERTISER') throw new Error('広告主組織が見つかりません');
    const range = resolveRange(input.since, input.until, 30, 366);
    const [summary, campaigns] = await Promise.all([
      getAdvertiserStats(org.id, range),
      getCampaignBreakdown(org.id, range),
    ]);
    return {
      org: { id: org.id, name: org.name },
      range: { since: formatJst(range.since), until: formatJst(range.until) },
      ...summary,
      campaigns,
    };
  },
});

// ─── 監査ログ ────────────────────────────────────────────────

const auditList = defineOp({
  name: 'audit_list',
  title: '監査ログの検索',
  description:
    '操作の監査ログを新しい順に返す。action (例: PLAYLIST_ITEM_CHANGED, PLAYER_SETTINGS_CHANGED, AD_INSERTION_CHANGED, WBGT_SOURCE_CHANGED, LOGIN)・' +
    '対象 (targetKind/targetId)・実行者メール・期間で絞れる。「誰がいつ変えたか」を調べるときに使う。',
  scope: 'read',
  input: z.object({
    actions: z.array(z.nativeEnum(AuditAction)).optional().describe('action で絞る (複数可)'),
    targetKind: z.string().optional().describe('対象の種類 (例: player, playlist, ad, user, appSetting)'),
    targetId: z.string().optional().describe('対象 id'),
    userEmail: z.string().optional().describe('実行者のメールアドレス (完全一致)'),
    since: isoDate('この日時以降').optional(),
    until: isoDate('この日時より前').optional(),
    limit: z.number().int().min(1).max(200).optional().describe('件数 (既定 50、最大 200)'),
  }),
  run: async (input) => ({
    logs: await listAuditLogs({
      actions: input.actions,
      targetKind: input.targetKind,
      targetId: input.targetId,
      userEmail: input.userEmail,
      since: input.since ? new Date(input.since) : undefined,
      until: input.until ? new Date(input.until) : undefined,
      limit: input.limit ?? 50,
    }),
  }),
});

// ── 素材ストレージの移行 (Supabase → R2) ──────────────────────────

const storageMigrateToR2 = defineOp({
  name: 'storage_migrate_to_r2',
  title: '素材ファイルを Supabase から R2 へコピー',
  description:
    '既存の素材ファイル (Supabase Storage の bucket "ads") を、同じパスで Cloudflare R2 にコピーする。' +
    'アプリが Supabase を使っている間 (環境変数 MEDIA_STORAGE=supabase) でも実行でき、切り替え前にコピーを済ませられる。' +
    'backend はアプリがいま実際に使っている保存先。DB と Supabase 側のファイルは変更しない。' +
    'R2 に同じサイズのファイルがあればスキップするので何度呼んでもよい。apply=false (既定) は確認だけ。' +
    '1 回の呼び出しは約 45 秒で打ち切るので、remaining が 0 になるまで繰り返し呼ぶ。',
  scope: 'write',
  input: z.object({
    apply: z.boolean().default(false).describe('true で実際にコピーする。false は何をコピーするかの確認だけ'),
  }),
  run: async ({ apply }) => {
    const r = await migrateMediaToR2({ apply, deadlineMs: Date.now() + 45_000 });
    return {
      backend: mediaBackend(),
      ...r,
      copied: r.copied.slice(0, 50),
      copiedCount: r.copied.length,
      copiedMB: Math.round((r.copiedBytes / 1024 / 1024) * 10) / 10,
      done: r.remaining === 0 && r.failed.length === 0,
    };
  },
});

export const systemOps: AdminOp[] = [
  storageMigrateToR2,
  wbgtStatus,
  wbgtSwitchTokyoSource,
  wbgtRefetchJwaTokyo,
  systemGetDailyReport,
  systemSetDailyReport,
  statsDashboard,
  statsPlays,
  statsDailyReport,
  statsAdvertiser,
  auditList,
];
