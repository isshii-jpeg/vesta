// 端末 (Player) の閲覧・設定・リモート操作。
//
// 処理本体は ./players-core.ts (管理画面のサーバアクションと共有)。ここでは入力の形を
// LLM が扱いやすいように整える (部分更新は現在値とマージしてから core に渡す) だけ。
// 端末での任意 JS 実行 (JS Console / EVAL_JS) はトークン漏洩時の被害が大きいので載せない。

import { z } from 'zod';
import { prisma } from '../prisma';
import { judgePower, parseClientState, POWER_LABEL } from '../player-client-state';
import { deriveStatus, formatLastSeen } from '../player-status';
import { describeSchedule, isEmptySchedule, isWithinSchedule, parseSchedule } from '../schedule';
import { currentSlot, describeSlot, parsePlaylistSlots } from '../playlist-slots';
import { PREFECTURES, parseWbgtConfig } from '../wbgt';
import { buildPlayerPreviews } from '../player-preview';
import { loadPlayerChainIds } from '../player-config';
import { loadPlayerSettingChanges } from '../player-settings-audit';
import {
  INSERTION_OFF_LABEL,
  INSERTION_SOURCE_LABEL,
  describeFrequency,
  formatJst,
  parseInsertionOverride,
} from '../ad-insertion';
import { listChains } from '../insertion-admin';
import { displayLoginName } from '../store-login';
import { listAssignableAdmins } from '../admin-scope';
import type { InsertionSummary } from '../player-config';
import { defineOp, type AdminOp } from './define';
import {
  HardResetSchema,
  SimpleCommandSchema,
  assignPlayerOwnerCore,
  createPlayerCore,
  deletePlayerCore,
  getPlayerCommandStatusCore,
  initDevicePlaylistCore,
  issuePlayerHardResetCore,
  issueSimplePlayerCommandCore,
  rotateApiKeyCore,
  updatePlayerAdInsertionCore,
  updatePlayerAssignmentCore,
  updatePlayerEditorsCore,
  updatePlayerInfoCore,
  updatePlayerModeCore,
  updatePlayerPlaylistSlotsCore,
  updatePlayerScheduleCore,
  updatePlayerWbgtConfigCore,
  updateStoreWbgtEnabledCore,
} from './players-core';
import { getAutoReloadStatus, setAutoReloadCore } from '../player-auto-reload';
import {
  getPlayerDownAlertStatus,
  sendPlayerDownAlertTest,
  setPlayerDownAlertCore,
  setPlayerDownAlertExcludedCore,
} from '../player-down-alert';

// ── 共通 ──

const PLAYER_ID_DESC = '端末 id (players_list の players[].id)';
const playerIdField = z.string().min(1).describe(PLAYER_ID_DESC);

async function loadPlayerOrThrow(playerId: string) {
  const p = await prisma.player.findUnique({ where: { id: playerId } });
  if (!p) throw new Error(`端末が見つかりません: ${playerId}`);
  return p;
}

const jst = (d: Date | null | undefined) => (d ? formatJst(d) : null);

function insertionText(s: InsertionSummary | null | undefined): string | null {
  if (!s) return null;
  if (!s.active) return `挿入なし (${INSERTION_OFF_LABEL[s.reason]})`;
  return `${INSERTION_SOURCE_LABEL[s.source]}: ${describeFrequency(s)} / 1 ループ中 ${s.insertedCount} 本 (候補 ${s.poolSize} 種)`;
}

const TierEnum = z.enum(['TIER_A', 'TIER_B', 'TIER_C']);
const TypeEnum = z.enum(['ANDROID', 'PC']);

// ── 閲覧 ──

const playersList = defineOp({
  name: 'players_list',
  title: '端末の一覧',
  description:
    '端末 (サイネージ) の一覧を返す。id・名前・設置場所・エリア・ティア・種別・モード・割当プレイリスト・今の時間帯で流れるプレイリスト・担当 (owner) とチェーン・オンライン状態。' +
    'ユーザーが端末を名前や場所で指したらここで id に解決する (候補が複数なら確認する)。詳細設定は players_get、異常の洗い出しは players_health。',
  scope: 'read',
  input: z.object({
    query: z
      .string()
      .optional()
      .describe('名前・設置場所・エリアの部分一致 (大文字小文字は区別しない)'),
    area: z.string().optional().describe('エリアの完全一致 (例: 「東京」)'),
    tier: TierEnum.optional().describe('ティアで絞る'),
    type: TypeEnum.optional().describe('端末種別で絞る'),
    status: z.enum(['ONLINE', 'OFFLINE']).optional().describe('接続状態で絞る (最終通信 3 分以内 = ONLINE)'),
    chainAdminIds: z
      .array(z.string())
      .optional()
      .describe('チェーン (ローカル管理者 id、chains_list の chains[].id) で絞る'),
  }),
  run: async (input) => {
    const now = new Date();
    const q = input.query?.trim();
    const [players, chains] = await Promise.all([
      prisma.player.findMany({
        where: {
          ...(input.area ? { area: input.area } : {}),
          ...(input.tier ? { tier: input.tier } : {}),
          ...(input.type ? { type: input.type } : {}),
          ...(q
            ? {
                OR: [
                  { name: { contains: q, mode: 'insensitive' as const } },
                  { location: { contains: q, mode: 'insensitive' as const } },
                  { area: { contains: q, mode: 'insensitive' as const } },
                ],
              }
            : {}),
        },
        orderBy: { name: 'asc' },
        include: {
          assignedPlaylist: { select: { id: true, name: true, deviceLocal: true } },
          createdBy: { select: { id: true, email: true, role: true } },
        },
      }),
      listChains(),
    ]);
    const chainIds = await loadPlayerChainIds(players.map((p) => p.id));
    const chainName = new Map(chains.map((c) => [c.id, c.name]));

    // 時間帯スロットで今選ばれているプレイリスト名
    const slotPlaylistIds = new Set<string>();
    const slotNow = new Map<string, string>();
    for (const p of players) {
      const s = currentSlot(parsePlaylistSlots(p.playlistSlotsJson), now);
      if (s) {
        slotNow.set(p.id, s.playlistId);
        slotPlaylistIds.add(s.playlistId);
      }
    }
    const slotPls = slotPlaylistIds.size
      ? await prisma.playlist.findMany({
          where: { id: { in: [...slotPlaylistIds] } },
          select: { id: true, name: true },
        })
      : [];
    const plName = new Map(slotPls.map((p) => [p.id, p.name]));

    let rows = players.map((p) => {
      const status = deriveStatus(p.lastSeenAt);
      const slotPl = slotNow.get(p.id);
      return {
        id: p.id,
        name: p.name,
        location: p.location,
        area: p.area,
        tier: p.tier,
        type: p.type,
        mode: p.mode,
        assignedPlaylist: p.assignedPlaylist
          ? {
              id: p.assignedPlaylist.id,
              name: p.assignedPlaylist.name,
              deviceLocal: p.assignedPlaylist.deviceLocal,
            }
          : null,
        playlistNow: slotPl
          ? { id: slotPl, name: plName.get(slotPl) ?? '(削除済み)', fromSlot: true }
          : p.assignedPlaylist
            ? { id: p.assignedPlaylist.id, name: p.assignedPlaylist.name, fromSlot: false }
            : null,
        owner: p.createdBy
          ? { id: p.createdBy.id, name: displayLoginName(p.createdBy.email), role: p.createdBy.role }
          : null,
        chains: [...(chainIds.get(p.id) ?? [])].map((id) => ({ id, name: chainName.get(id) ?? id })),
        status,
        lastSeen: jst(p.lastSeenAt),
        lastSeenAgo: formatLastSeen(p.lastSeenAt),
        withinHoursNow: isWithinSchedule(parseSchedule(p.activeScheduleJson), now),
      };
    });
    if (input.status) rows = rows.filter((r) => r.status === input.status);
    if (input.chainAdminIds?.length) {
      const want = new Set(input.chainAdminIds);
      rows = rows.filter((r) => r.chains.some((c) => want.has(c.id)));
    }
    return { nowJst: formatJst(now), count: rows.length, players: rows };
  },
});

const playersGet = defineOp({
  name: 'players_get',
  title: '端末の詳細設定',
  description:
    '1 台の端末の設定を管理画面の端末詳細と同じ粒度で返す: 設置情報・モード・割当 (プレイリスト/ルールセット)・時間帯スロット・営業スケジュール (raw と要約)・WBGT 表示設定・運営広告の挿入 (除外/頻度上書きと今の効き方)・担当 (owner) と担当店舗管理者 (editors)・今流れる予定の内容・直近のコマンドと設定変更履歴。' +
    '設定を変更する前に現在値を確認するのに使う。日時は日本時間。',
  scope: 'read',
  input: z.object({ playerId: playerIdField }),
  run: async ({ playerId }) => {
    const now = new Date();
    const player = await prisma.player.findUnique({
      where: { id: playerId },
      include: {
        assignedPlaylist: {
          select: {
            id: true,
            name: true,
            deviceLocal: true,
            forkedFrom: { select: { id: true, name: true } },
          },
        },
        assignedRuleset: { select: { id: true, name: true } },
        currentAd: { select: { id: true, title: true } },
        createdBy: { select: { id: true, email: true, role: true } },
        editorAssignments: {
          select: { editor: { select: { id: true, email: true, parentAdminId: true } } },
        },
      },
    });
    if (!player) throw new Error(`端末が見つかりません: ${playerId}`);

    const slots = parsePlaylistSlots(player.playlistSlotsJson);
    const [previews, settingChanges, commands, slotPls, chains, rulesets] = await Promise.all([
      buildPlayerPreviews([player], now),
      loadPlayerSettingChanges(player.id, 10),
      prisma.playerCommand.findMany({
        where: { playerId: player.id },
        orderBy: { issuedAt: 'desc' },
        take: 10,
        select: {
          id: true,
          type: true,
          status: true,
          issuedAt: true,
          issuedByEmail: true,
          completedAt: true,
          resultJson: true,
        },
      }),
      slots.length
        ? prisma.playlist.findMany({
            where: { id: { in: slots.map((s) => s.playlistId) } },
            select: { id: true, name: true },
          })
        : Promise.resolve([]),
      loadPlayerChainIds([player.id]),
      prisma.ruleset.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    ]);
    const preview = previews.get(player.id);
    const plName = new Map(slotPls.map((p) => [p.id, p.name]));
    const activeSlot = currentSlot(slots, now);
    const schedule = parseSchedule(player.activeScheduleJson);
    const wbgt = parseWbgtConfig(player.wbgtConfigJson);
    const status = deriveStatus(player.lastSeenAt);
    const chainList = await listChains();
    const chainName = new Map(chainList.map((c) => [c.id, c.name]));

    return {
      nowJst: formatJst(now),
      id: player.id,
      adminUrl: `/admin/players/${player.id}`,
      info: {
        name: player.name,
        location: player.location,
        area: player.area,
        type: player.type,
        tier: player.tier,
        createdAt: formatJst(player.createdAt),
      },
      status: {
        connection: status,
        lastSeen: jst(player.lastSeenAt),
        lastSeenAgo: formatLastSeen(player.lastSeenAt),
        withinHoursNow: isWithinSchedule(schedule, now),
        playingNow: status === 'ONLINE' ? (player.currentAd?.title ?? null) : null,
        lastError: player.lastError,
        configOkAt: jst(player.clientConfigOkAt),
        // 端末が申告した配信内容の指紋とサーバが今配るはずの指紋が一致しているか (null = 判定不能)
        contentInSync:
          player.clientFingerprint && preview?.fingerprint
            ? player.clientFingerprint === preview.fingerprint
            : null,
        lastScreenshotAt: jst(player.lastScreenshotAt),
        // 電源・画面の判定と端末の詳細 (lib/player-client-state.ts)。履歴は players_uptime
        power: (() => {
          const st = parseClientState(player.clientStateJson);
          const code = judgePower({
            online: status === 'ONLINE',
            everConnected: player.lastSeenAt !== null,
            withinHours: isWithinSchedule(schedule, now),
            state: st,
          });
          return {
            code,
            label: POWER_LABEL[code],
            appStartedAt: jst(player.clientBootedAt),
            stateReportedAt: jst(player.clientStateAt),
            deviceState: st?.device ?? null,
            playback: st?.playback ?? null,
            cache: st?.cache ?? null,
          };
        })(),
      },
      mode: player.mode,
      assignment: {
        playlist: player.assignedPlaylist
          ? {
              id: player.assignedPlaylist.id,
              name: player.assignedPlaylist.name,
              deviceLocal: player.assignedPlaylist.deviceLocal,
              forkedFrom: player.assignedPlaylist.forkedFrom,
            }
          : null,
        ruleset: player.assignedRuleset,
        availableRulesets: rulesets,
      },
      playlistSlots: slots.map((s) => ({
        ...s,
        label: describeSlot(s),
        playlistName: plName.get(s.playlistId) ?? '(削除済み)',
        activeNow: activeSlot === s,
      })),
      schedule: {
        raw: schedule,
        alwaysOn: isEmptySchedule(schedule),
        summary: isEmptySchedule(schedule) ? '常時稼働' : describeSchedule(schedule),
      },
      wbgt: { ...wbgt, storeWbgtEnabled: player.storeWbgtEnabled },
      adInsertion: {
        excluded: player.adInsertionExcluded,
        override: parseInsertionOverride(player.adInsertionOverrideJson),
        effectNow: insertionText(preview?.insertion),
      },
      owner: player.createdBy
        ? {
            id: player.createdBy.id,
            name: displayLoginName(player.createdBy.email),
            email: player.createdBy.email,
            role: player.createdBy.role,
          }
        : null,
      chains: [...(chains.get(player.id) ?? [])].map((id) => ({ id, name: chainName.get(id) ?? id })),
      editors: player.editorAssignments.map((e) => ({
        id: e.editor.id,
        name: displayLoginName(e.editor.email),
        email: e.editor.email,
        parentAdminId: e.editor.parentAdminId,
      })),
      contentNow: preview
        ? {
            playlistName: preview.playlistName,
            fromSlot: preview.fromSlot,
            sleeping: preview.sleeping,
            loopSec: preview.loopSec,
            items: preview.items.map((i) => ({
              adId: i.adId,
              title: i.title,
              mediaType: i.mediaType,
              durationSec: i.durationSec,
              inserted: i.inserted,
            })),
            droppedCount: preview.droppedCount,
          }
        : null,
      recentCommands: commands.map((c) => ({
        id: c.id,
        type: c.type,
        status: c.status,
        issuedAt: formatJst(c.issuedAt),
        issuedBy: c.issuedByEmail,
        completedAt: jst(c.completedAt),
        result: c.resultJson,
      })),
      recentSettingChanges: settingChanges.map((c) => ({
        at: formatJst(c.at),
        by: c.by,
        field: c.field,
        summary: c.summary,
      })),
    };
  },
});

const playersCommandStatus = defineOp({
  name: 'players_get_command_status',
  title: 'リモート操作コマンドの結果確認',
  description:
    'players_send_command / players_hard_reset が返した commandId の実行状況を返す。status: PENDING=端末にまだ渡していない, ACKED=配信済み・結果待ち, それ以降=完了/失敗。' +
    '端末は heartbeat (最大 60 秒) ごとにコマンドを取りに来るので、直後は PENDING が普通。',
  scope: 'read',
  input: z.object({
    commandIds: z.array(z.string().min(1)).min(1).max(100).describe('コマンド id の配列'),
  }),
  run: async ({ commandIds }) => {
    const rows = await Promise.all(commandIds.map((id) => getPlayerCommandStatusCore(id)));
    return {
      commands: commandIds.map((id, i) => {
        const c = rows[i];
        if (!c) return { id, found: false };
        return {
          id,
          found: true,
          status: c.status,
          completedAt: jst(c.completedAt),
          result: c.resultJson,
        };
      }),
    };
  },
});

// ── 登録・削除・キー ──

const playersCreate = defineOp({
  name: 'players_create',
  title: '端末を登録',
  description:
    '新しい端末を登録し、端末に設定する API キー (平文) を返す。API キーはこの応答でしか取得できない (保存はハッシュのみ) ので、必ずそのままユーザーに伝える。' +
    'ownerId を渡すとそのチェーン (ローカル管理者) の端末として登録する。',
  scope: 'write',
  input: z.object({
    name: z.string().min(1).max(100).describe('端末名'),
    location: z.string().max(200).optional().describe('設置場所 (例: 「渋谷店 入口」)'),
    type: TypeEnum.describe('端末種別: ANDROID (Android 端末) / PC (ブラウザ)'),
    tier: TierEnum.describe('ティア。運営広告の配信対象の区分に使う。迷ったら TIER_C'),
    ownerId: z
      .string()
      .optional()
      .describe(
        '担当の管理者 id。チェーンの端末にするなら chains_list の chains[].id。省略時はトークンの持ち主 (グローバル管理者) が担当',
      ),
  }),
  run: async (input, user) => {
    const { id, apiKey } = await createPlayerCore(user, {
      name: input.name,
      location: input.location || undefined,
      type: input.type,
      tier: input.tier,
    });
    if (input.ownerId) await assignPlayerOwnerCore(user, id, input.ownerId);
    return {
      id,
      apiKey,
      note: 'API キーはこの応答でしか表示できません。端末の設定画面に入力してもらってください。紛失したら players_rotate_api_key で再発行します。',
      adminUrl: `/admin/players/${id}`,
    };
  },
});

const playersRotateKey = defineOp({
  name: 'players_rotate_api_key',
  title: '端末の API キーを再発行',
  description:
    '端末の API キーを作り直して新しいキー (平文) を返す。旧キーは即座に無効になり、端末に新キーを入れ直すまでその端末は配信を受け取れなくなる。新キーはこの応答でしか取得できない。',
  scope: 'write',
  destructive: true,
  input: z.object({ playerId: playerIdField }),
  run: async ({ playerId }, user) => {
    await loadPlayerOrThrow(playerId);
    const apiKey = await rotateApiKeyCore(user, playerId);
    return {
      playerId,
      apiKey,
      note: '新しい API キーはこの応答でしか表示できません。旧キーは無効になりました。',
    };
  },
});

const playersDelete = defineOp({
  name: 'players_delete',
  title: '端末を削除',
  description:
    '端末を削除する。コマンド履歴なども消え、元に戻せない。実行前に端末名を示してユーザーに確認すること。',
  scope: 'write',
  destructive: true,
  input: z.object({ playerId: playerIdField }),
  run: async ({ playerId }, user) => {
    const p = await loadPlayerOrThrow(playerId);
    await deletePlayerCore(user, playerId);
    return { deleted: { id: p.id, name: p.name } };
  },
});

// ── 設定 ──

const playersUpdateInfo = defineOp({
  name: 'players_update_info',
  title: '端末の設置情報を変更',
  description: '端末名・設置場所・エリアを変更する。省略した項目は現状のまま。null で設置場所/エリアを未設定に戻す。',
  scope: 'write',
  input: z.object({
    playerId: playerIdField,
    name: z.string().min(1).max(100).optional().describe('端末名'),
    location: z.string().max(200).nullable().optional().describe('設置場所 (例: 「渋谷店 入口」)。null で未設定'),
    area: z
      .string()
      .max(100)
      .nullable()
      .optional()
      .describe('エリア (例: 「東京」)。ダッシュボードの公開先の絞り込みに使う。null で未設定'),
  }),
  run: async (input, user) => {
    const p = await loadPlayerOrThrow(input.playerId);
    const pick = (v: string | null | undefined, cur: string | null) =>
      v === undefined ? (cur ?? '') : (v ?? '');
    await updatePlayerInfoCore(user, input.playerId, {
      name: input.name ?? p.name,
      location: pick(input.location, p.location),
      area: pick(input.area, p.area),
    });
    const after = await loadPlayerOrThrow(input.playerId);
    return { id: after.id, name: after.name, location: after.location, area: after.area };
  },
});

const playersUpdateMode = defineOp({
  name: 'players_update_mode',
  title: '端末のモードを変更',
  description:
    'PLAYLIST = 割当プレイリスト (と時間帯スロット) を順に流す (通常はこれ) / DYNAMIC = ルールセットで動的に選ぶ。',
  scope: 'write',
  input: z.object({
    playerId: playerIdField,
    mode: z.enum(['PLAYLIST', 'DYNAMIC']).describe('モード'),
  }),
  run: async ({ playerId, mode }, user) => {
    await loadPlayerOrThrow(playerId);
    await updatePlayerModeCore(user, playerId, mode);
    return { playerId, mode };
  },
});

const playersUpdateAssignment = defineOp({
  name: 'players_update_assignment',
  title: '端末のプレイリスト割当を変更',
  description:
    '端末に既定で流すプレイリスト (とルールセット) を変える。時間帯スロットにマッチする時間はスロットが優先される。' +
    '端末専用の配信内容リスト (deviceLocal) は他の端末には割り当てられない。変更は端末に即時反映を要求する。',
  scope: 'write',
  input: z.object({
    playerId: playerIdField,
    playlistId: z
      .string()
      .nullable()
      .optional()
      .describe('プレイリスト id (playlists_list の id)。null で割当解除。省略で現状維持'),
    rulesetId: z
      .string()
      .nullable()
      .optional()
      .describe('ルールセット id (DYNAMIC モード用、players_get の assignment.availableRulesets)。null で解除。省略で現状維持'),
  }),
  run: async (input, user) => {
    const p = await loadPlayerOrThrow(input.playerId);
    await updatePlayerAssignmentCore(user, input.playerId, {
      playlistId: input.playlistId === undefined ? p.assignedPlaylistId : input.playlistId,
      rulesetId: input.rulesetId === undefined ? p.assignedRulesetId : input.rulesetId,
    });
    const after = await prisma.player.findUnique({
      where: { id: input.playerId },
      select: {
        assignedPlaylist: { select: { id: true, name: true } },
        assignedRuleset: { select: { id: true, name: true } },
      },
    });
    return { playerId: input.playerId, playlist: after?.assignedPlaylist ?? null, ruleset: after?.assignedRuleset ?? null };
  },
});

const TimeField = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
  .describe('"HH:MM" (24 時間表記、00:00〜23:59)');

const playersUpdateSchedule = defineOp({
  name: 'players_update_schedule',
  title: '端末の営業スケジュールを変更',
  description:
    '端末が映像を流す営業時間 (日本時間) を設定する。営業時間外は端末が黒画面で休止する。' +
    'alwaysOn=true で常時稼働。そうでなければ days に営業する曜日だけを並べる (並べなかった曜日は休業)。' +
    '終了 "00:00" はその日の終わり (24:00)。開始 > 終了 は翌日までの深夜営業。開始 = 終了 はその日休止。' +
    '一部の曜日だけ変えたいときは players_get の schedule で現在値を確認し、全曜日分を渡す (置き換え)。',
  scope: 'write',
  input: z.object({
    playerId: playerIdField,
    alwaysOn: z.boolean().describe('true = 常時稼働 (days は無視)'),
    days: z
      .array(
        z.object({
          dayOfWeek: z.number().int().min(0).max(6).describe('曜日: 0=日 1=月 2=火 3=水 4=木 5=金 6=土'),
          from: TimeField.describe('開始 "HH:MM"'),
          to: TimeField.describe('終了 "HH:MM" ("00:00" = 24:00)'),
        }),
      )
      .optional()
      .describe('営業する曜日ごとの時間帯。alwaysOn=false のとき 1 日以上必須'),
  }),
  run: async (input, user) => {
    await loadPlayerOrThrow(input.playerId);
    if (input.alwaysOn) {
      await updatePlayerScheduleCore(user, input.playerId, { alwaysOn: true });
    } else {
      const seen = new Set<number>();
      for (const d of input.days ?? []) {
        if (seen.has(d.dayOfWeek)) throw new Error(`曜日 ${d.dayOfWeek} が重複しています`);
        seen.add(d.dayOfWeek);
      }
      await updatePlayerScheduleCore(user, input.playerId, {
        alwaysOn: false,
        days: input.days ?? [],
      });
    }
    const after = await loadPlayerOrThrow(input.playerId);
    const s = parseSchedule(after.activeScheduleJson);
    return { playerId: input.playerId, schedule: isEmptySchedule(s) ? '常時稼働' : describeSchedule(s), raw: s };
  },
});

const playersUpdateSlots = defineOp({
  name: 'players_update_playlist_slots',
  title: '端末の時間帯別プレイリストを設定',
  description:
    '時間帯 (日本時間、時単位) ごとに流すプレイリストを設定する。マッチする時間帯はスロットが割当より優先、どれにもマッチしない時間は割当プレイリスト。' +
    '複数マッチしたら先頭優先。全体の置き換えなので、追加・削除時は players_get の playlistSlots を元に全件を渡す。空配列でスロットなし。端末専用リスト (deviceLocal) は指定不可。',
  scope: 'write',
  input: z.object({
    playerId: playerIdField,
    slots: z
      .array(
        z.object({
          fromHour: z.number().int().min(0).max(24).describe('開始時 (0〜23)'),
          toHour: z
            .number()
            .int()
            .min(0)
            .max(24)
            .describe('終了時 (この時刻は含まない、24 = 深夜 0 時)。開始 > 終了 は翌日まで。開始 = 終了 は不可'),
          playlistId: z.string().min(1).describe('プレイリスト id (playlists_list の id)'),
        }),
      )
      .describe('スロットの配列 (置き換え)'),
  }),
  run: async ({ playerId, slots }, user) => {
    await loadPlayerOrThrow(playerId);
    await updatePlayerPlaylistSlotsCore(user, playerId, slots);
    return { playerId, slots: slots.map((s) => ({ ...s, label: describeSlot(s) })) };
  },
});

const playersUpdateWbgt = defineOp({
  name: 'players_update_wbgt',
  title: '端末の WBGT (暑さ指数) 表示を設定',
  description:
    '端末画面に重ねる WBGT (暑さ指数) バッジの設定。省略した項目は現在値のまま (部分更新)。表示を ON にするには都道府県が必要。' +
    'mode: ALWAYS=常時 / BETWEEN_ADS=素材の切替時に betweenAdsSec 秒 / INTERVAL=intervalMinutes 分ごとに intervalShowSec 秒 / ALERT_ONLY=警戒レベル alertThreshold 以上の時だけ常時。' +
    '保存すると端末に即時反映を要求する。',
  scope: 'write',
  input: z.object({
    playerId: playerIdField,
    enabled: z.boolean().optional().describe('表示する/しない'),
    prefecture: z
      .enum(PREFECTURES)
      .optional()
      .describe('都道府県 (例: 「東京都」)。観測点を指定しない場合は県内全観測点の最大値 (安全側) を表示'),
    spotCode: z
      .number()
      .int()
      .nullable()
      .optional()
      .describe('環境省の観測点番号 (5 桁)。その都道府県の観測点であること。null で県内最大値に戻す'),
    spotCodeJwa: z
      .number()
      .int()
      .nullable()
      .optional()
      .describe('東京暑さマップの区市町村コード (6 桁、東京都のみ)。null で解除'),
    position: z.enum(['TOP_RIGHT', 'BOTTOM_RIGHT', 'TOP_LEFT', 'BOTTOM_LEFT']).optional().describe('表示位置'),
    size: z.enum(['S', 'M', 'L', 'XL']).optional().describe('サイズのプリセット'),
    sizeScale: z.number().min(0.5).max(3).optional().describe('サイズの追加倍率 0.5〜3 (1 = プリセット通り)'),
    showSpotName: z.boolean().optional().describe('観測点名を表示'),
    showLevelLabel: z.boolean().optional().describe('警戒レベル名を表示'),
    showCredit: z.boolean().optional().describe('出典を表示 (出典明記推奨)'),
    mode: z.enum(['ALWAYS', 'BETWEEN_ADS', 'INTERVAL', 'ALERT_ONLY']).optional().describe('表示タイミング'),
    betweenAdsSec: z.number().int().min(1).max(60).optional().describe('BETWEEN_ADS の表示秒数 (1〜60)'),
    intervalMinutes: z.number().int().min(1).max(180).optional().describe('INTERVAL の間隔 (分, 1〜180)'),
    intervalShowSec: z.number().int().min(1).max(300).optional().describe('INTERVAL の表示秒数 (1〜300)'),
    alertThreshold: z
      .number()
      .int()
      .min(1)
      .max(5)
      .optional()
      .describe('ALERT_ONLY のしきい値レベル (3=警戒, 4=厳重警戒, 5=危険)'),
  }),
  run: async (input, user) => {
    const p = await loadPlayerOrThrow(input.playerId);
    const cur = parseWbgtConfig(p.wbgtConfigJson);
    const { playerId, ...patch } = input;
    await updatePlayerWbgtConfigCore(user, playerId, {
      enabled: patch.enabled ?? cur.enabled,
      prefecture: patch.prefecture ?? cur.prefecture,
      spotCode: patch.spotCode === undefined ? cur.spotCode : patch.spotCode,
      spotCodeJwa: patch.spotCodeJwa === undefined ? cur.spotCodeJwa : patch.spotCodeJwa,
      position: patch.position ?? cur.position,
      size: patch.size ?? cur.size,
      sizeScale: patch.sizeScale ?? cur.sizeScale,
      showSpotName: patch.showSpotName ?? cur.showSpotName,
      showLevelLabel: patch.showLevelLabel ?? cur.showLevelLabel,
      showCredit: patch.showCredit ?? cur.showCredit,
      mode: patch.mode ?? cur.mode,
      betweenAdsSec: patch.betweenAdsSec ?? cur.betweenAdsSec,
      intervalMinutes: patch.intervalMinutes ?? cur.intervalMinutes,
      intervalShowSec: patch.intervalShowSec ?? cur.intervalShowSec,
      alertThreshold: patch.alertThreshold ?? cur.alertThreshold,
    });
    const after = await loadPlayerOrThrow(playerId);
    return { playerId, wbgt: parseWbgtConfig(after.wbgtConfigJson) };
  },
});

const playersUpdateStoreWbgt = defineOp({
  name: 'players_update_store_wbgt_enabled',
  title: '店舗管理者に WBGT 設定を開放するか',
  description:
    'この端末の担当店舗管理者が、管理画面で WBGT 表示設定を見たり変更したりできるかを切り替える (表示そのものの ON/OFF は players_update_wbgt)。',
  scope: 'write',
  input: z.object({
    playerId: playerIdField,
    enabled: z.boolean().describe('true = 店舗管理者も編集できる'),
  }),
  run: async ({ playerId, enabled }, user) => {
    await loadPlayerOrThrow(playerId);
    await updateStoreWbgtEnabledCore(user, playerId, enabled);
    return { playerId, storeWbgtEnabled: enabled };
  },
});

const playersUpdateAdInsertion = defineOp({
  name: 'players_update_ad_insertion',
  title: '端末ごとの運営広告挿入 (除外・頻度上書き)',
  description:
    'この端末だけ運営広告の挿入から外す (excluded)、またはこの端末だけ挿入頻度を変える (everyN 本ごとに adsPerBreak 本)。省略した項目は現状のまま。' +
    'everyN=null で上書きを消して全体ルール (update_insertion_rules) に戻す。「自社コンテンツのみ」契約のチェーンの端末はここに関係なく出ない。端末に即時反映を要求する。',
  scope: 'write',
  input: z.object({
    playerId: playerIdField,
    excluded: z.boolean().optional().describe('true = この端末には挿入しない'),
    everyN: z
      .number()
      .int()
      .min(1)
      .max(50)
      .nullable()
      .optional()
      .describe('ローカル素材 N 本ごとに挿入 (1〜50)。null = 上書きなし (全体ルールに従う)'),
    adsPerBreak: z
      .number()
      .int()
      .min(1)
      .max(5)
      .optional()
      .describe('1 回の挿入で流す広告の本数 (1〜5)。everyN を指定するときに使う'),
  }),
  run: async (input, user) => {
    const p = await loadPlayerOrThrow(input.playerId);
    const cur = parseInsertionOverride(p.adInsertionOverrideJson);
    const everyN = input.everyN === undefined ? cur.everyN : (input.everyN ?? undefined);
    await updatePlayerAdInsertionCore(user, input.playerId, {
      excluded: input.excluded ?? p.adInsertionExcluded,
      everyN,
      adsPerBreak: everyN === undefined ? undefined : (input.adsPerBreak ?? cur.adsPerBreak),
    });
    const after = await loadPlayerOrThrow(input.playerId);
    return {
      playerId: input.playerId,
      excluded: after.adInsertionExcluded,
      override: parseInsertionOverride(after.adInsertionOverrideJson),
    };
  },
});

const playersUpdateEditors = defineOp({
  name: 'players_update_editors',
  title: '端末の担当店舗管理者を変更',
  description:
    'この端末を担当する店舗管理者 (EDITOR) を変更する。mode=set は全員置き換え (空配列で全員外す)、add は追加、remove は削除。' +
    '店舗管理者の id は team_list_editors、現在の担当は players_get の editors。担当が変わると「自社コンテンツのみ」契約による広告除外も変わりうる。',
  scope: 'write',
  input: z.object({
    playerId: playerIdField,
    mode: z.enum(['set', 'add', 'remove']).default('set').describe('set=置き換え / add=追加 / remove=削除'),
    editorIds: z.array(z.string().min(1)).describe('店舗管理者のユーザー id (team_list_editors の id)'),
  }),
  run: async ({ playerId, mode, editorIds }, user) => {
    await loadPlayerOrThrow(playerId);
    const current = (
      await prisma.editorPlayer.findMany({ where: { playerId }, select: { editorUserId: true } })
    ).map((e) => e.editorUserId);
    let next: string[];
    if (mode === 'add') next = [...new Set([...current, ...editorIds])];
    else if (mode === 'remove') next = current.filter((id) => !editorIds.includes(id));
    else next = [...new Set(editorIds)];
    await updatePlayerEditorsCore(user, playerId, next);
    const after = await prisma.editorPlayer.findMany({
      where: { playerId },
      select: { editor: { select: { id: true, email: true } } },
    });
    return {
      playerId,
      editors: after.map((e) => ({ id: e.editor.id, name: displayLoginName(e.editor.email) })),
    };
  },
});

const playersAssignOwner = defineOp({
  name: 'players_assign_owner',
  title: '端末の担当 (チェーン) を変更',
  description:
    '端末の担当管理者 (= どのチェーンの端末か) を変える。ローカル管理者の id は chains_list の chains[].id、グローバル管理者も指定可。null で未割当 (グローバル管理者だけが見える)。' +
    'ローカル管理者は担当の端末しか管理画面で見られなくなる。広告挿入のチェーン指定・契約除外も変わりうる。',
  scope: 'write',
  input: z.object({
    playerId: playerIdField,
    ownerId: z.string().min(1).nullable().describe('担当にする管理者のユーザー id。null で未割当'),
  }),
  run: async ({ playerId, ownerId }, user) => {
    await loadPlayerOrThrow(playerId);
    await assignPlayerOwnerCore(user, playerId, ownerId);
    const admins = await listAssignableAdmins();
    const owner = ownerId ? admins.find((a) => a.id === ownerId) : null;
    return {
      playerId,
      owner: owner ? { id: owner.id, name: displayLoginName(owner.email), role: owner.role } : null,
    };
  },
});

const playersInitDevicePlaylist = defineOp({
  name: 'players_create_device_playlist',
  title: '端末専用の配信内容リストを作成して割り当て',
  description:
    '端末専用の配信内容リスト (deviceLocal プレイリスト、クイック公開や店舗管理者の編集先) を用意して割り当て、モードを PLAYLIST にする。既にこの端末だけの専用リストが割当済みならそれを使う。' +
    '共有の手動プレイリストが割当中なら、その内容をコピーした専用リストに切り替わる (以後、元のプレイリストを編集してもこの端末には届かない)。所有者は端末の担当 (owner)。',
  scope: 'write',
  input: z.object({ playerId: playerIdField }),
  run: async ({ playerId }, user) => {
    const p = await loadPlayerOrThrow(playerId);
    const playlistId = await initDevicePlaylistCore(p.createdById ?? user.id, {
      id: p.id,
      name: p.name,
    });
    return { playerId, playlistId, forkedFromPlaylistId: p.assignedPlaylistId !== playlistId ? p.assignedPlaylistId : null };
  },
});

// ── リモート操作 ──

const COMMAND_LABEL = {
  RELOAD: '画面を再読み込み',
  FORCE_CONFIG_REFRESH: '設定を今すぐ再取得',
  CLEAR_CACHE: '素材キャッシュを削除して再起動',
  RESET_PLAYBACK: 'プレイリストの先頭から再生し直す',
} as const;

const playersSendCommand = defineOp({
  name: 'players_send_command',
  title: '端末にリモート操作コマンドを送る',
  description:
    '複数の端末にまとめてコマンドを送る。RELOAD=画面を再読み込み / FORCE_CONFIG_REFRESH=設定を今すぐ再取得 / CLEAR_CACHE=素材キャッシュを削除して再起動 (全素材を再ダウンロードするので回線が細い店舗では注意) / RESET_PLAYBACK=プレイリストの先頭から再生。' +
    '「全部リロードして」は players_list の全 id を渡す。端末は次の heartbeat (最大 60 秒) で受け取る。結果は返った commandId を players_get_command_status で確認。RELOAD で直らない端末は players_hard_reset。',
  scope: 'write',
  input: z.object({
    playerIds: z.array(z.string().min(1)).min(1).max(500).describe('端末 id の配列 (players_list の players[].id)'),
    type: SimpleCommandSchema.describe('コマンド種別'),
  }),
  run: async ({ playerIds, type }, user) => {
    const ids = [...new Set(playerIds)];
    const results = [];
    for (const playerId of ids) {
      try {
        const commandId = await issueSimplePlayerCommandCore(user, playerId, type);
        results.push({ playerId, ok: true as const, commandId });
      } catch (e) {
        results.push({ playerId, ok: false as const, error: e instanceof Error ? e.message : String(e) });
      }
    }
    return {
      type,
      label: COMMAND_LABEL[type],
      issued: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok).length,
      results,
    };
  },
});

const playersHardReset = defineOp({
  name: 'players_hard_reset',
  title: '端末を強制リセット',
  description:
    'RELOAD で直らない端末 (古いプログラムのまま動き続けている等) を、キャッシュを回避して作り直す最終手段。端末は数秒後に再起動する。' +
    'mode=reload は素材キャッシュを残す (通常はこちら) / reload_with_media は素材キャッシュも全部消す (全素材を再ダウンロード)。結果は commandId を players_get_command_status で確認。',
  scope: 'write',
  input: z.object({
    playerIds: z.array(z.string().min(1)).min(1).max(100).describe('端末 id の配列 (players_list の players[].id)'),
    mode: HardResetSchema.default('reload').describe('reload / reload_with_media'),
  }),
  run: async ({ playerIds, mode }, user) => {
    const ids = [...new Set(playerIds)];
    const results = [];
    for (const playerId of ids) {
      try {
        const commandId = await issuePlayerHardResetCore(user, playerId, mode);
        results.push({ playerId, ok: true as const, commandId });
      } catch (e) {
        results.push({ playerId, ok: false as const, error: e instanceof Error ? e.message : String(e) });
      }
    }
    return { mode, issued: results.filter((r) => r.ok).length, results };
  },
});

// ── 古い Player の自動読み込み直し (lib/player-auto-reload.ts) ──

const playersGetAutoReload = defineOp({
  name: 'players_get_auto_reload',
  title: '古い Player の自動読み込み直し: 設定と対象端末',
  description:
    '古い Web Player (デプロイ前のバンドルのまま動いている端末) を見つけたら自動で RELOAD を積む設定の状態と、' +
    'いま通信しているのに古いままの端末の一覧 (outdatedOnline)、一度も新しい Player になっていない端末数を返す。',
  scope: 'read',
  input: z.object({}),
  run: async () => getAutoReloadStatus(),
});

const playersSetAutoReload = defineOp({
  name: 'players_set_auto_reload',
  title: '古い Player の自動読み込み直しを有効/無効にする',
  description:
    '有効にすると、古い Web Player から heartbeat が来たときにその端末へ RELOAD を積む (オフラインだった端末も戻った時点で新しくなる)。' +
    '同じ端末へは 30 分に 1 回まで・自動では 24 時間に 3 回まで。onlyWhileSleeping=true なら営業時間外の端末だけ。' +
    '有効にすると稼働中の画面も数秒切り替わるので、1 台で新しい Player を確認してから有効にする。',
  scope: 'write',
  input: z.object({
    enabled: z.boolean().describe('true で有効、false で無効'),
    onlyWhileSleeping: z.boolean().optional().describe('true なら営業時間外 (黒画面中) の端末だけ読み込み直す。省略時は今の値のまま'),
  }),
  run: async (input, user) => {
    if (user.role !== 'ADMIN') throw new Error('権限がありません');
    await setAutoReloadCore(user, input);
    return getAutoReloadStatus();
  },
});

// ── 営業時間内の停止通知 (lib/player-down-alert.ts) ──

const playersGetDownAlert = defineOp({
  name: 'players_get_down_alert',
  title: '営業時間内の停止通知: 設定といま止まっている端末',
  description:
    '営業時間になってもオフライン / 休止 (黒画面・画面消灯) のままの端末を、指定したメールアドレスへ知らせる設定 ' +
    '(enabled, emails, graceMinutes=何分続いたら通知するか, notifyRecovery) と、いま止まっていると検知している端末 (downNow) を返す。',
  scope: 'read',
  input: z.object({}),
  run: async () => getPlayerDownAlertStatus(),
});

const playersSetDownAlert = defineOp({
  name: 'players_set_down_alert',
  title: '営業時間内の停止通知を設定する',
  description:
    '通知の有効/無効・通知先メールアドレス・通知までの猶予分数・復旧通知の有無を変える。省略した項目は今の値のまま。' +
    '有効にするには通知先が 1 件以上必要。sendTest=true なら保存後に通知先へテストメールを送る。',
  scope: 'write',
  input: z.object({
    enabled: z.boolean().optional().describe('true で有効、false で無効'),
    emails: z.array(z.string().email()).max(20).optional().describe('通知先メールアドレス (丸ごと置き換え)'),
    graceMinutes: z.number().int().min(5).max(180).optional().describe('停止がこの分数続いたら通知 (既定 10)'),
    notifyRecovery: z.boolean().optional().describe('通知した端末が復旧したら復旧メールも送る'),
    sendTest: z.boolean().optional().describe('true なら保存後にテストメールを送る'),
  }),
  run: async ({ sendTest, ...input }, user) => {
    if (user.role !== 'ADMIN') throw new Error('権限がありません');
    await setPlayerDownAlertCore(user, input);
    const test = sendTest ? await sendPlayerDownAlertTest() : undefined;
    return { ...(await getPlayerDownAlertStatus()), ...(test ? { test } : {}) };
  },
});

const playersSetDownAlertExcluded = defineOp({
  name: 'players_set_down_alert_excluded',
  title: '端末を停止通知の対象から外す / 戻す',
  description:
    '撤去した端末・長期休止中の端末など、止まっていても通知しなくてよい端末を営業時間内の停止通知から外す (excluded=true)。' +
    'false で対象に戻す。外している端末の一覧は players_get_down_alert の excluded。',
  scope: 'write',
  input: z.object({
    playerIds: z.array(z.string().min(1)).min(1).max(100).describe('端末 id の配列 (players_list の players[].id)'),
    excluded: z.boolean().describe('true = 通知しない / false = 通知の対象に戻す'),
  }),
  run: async ({ playerIds, excluded }, user) => {
    if (user.role !== 'ADMIN') throw new Error('権限がありません');
    const ids = [...new Set(playerIds)];
    for (const id of ids) await loadPlayerOrThrow(id);
    for (const id of ids) await setPlayerDownAlertExcludedCore(id, excluded);
    return { updated: ids.length, setTo: excluded, status: await getPlayerDownAlertStatus() };
  },
});

export const playersOps: AdminOp[] = [
  playersGetDownAlert,
  playersSetDownAlert,
  playersSetDownAlertExcluded,
  playersGetAutoReload,
  playersSetAutoReload,
  playersList,
  playersGet,
  playersCommandStatus,
  playersCreate,
  playersUpdateInfo,
  playersUpdateMode,
  playersUpdateAssignment,
  playersUpdateSchedule,
  playersUpdateSlots,
  playersUpdateWbgt,
  playersUpdateStoreWbgt,
  playersUpdateAdInsertion,
  playersUpdateEditors,
  playersAssignOwner,
  playersInitDevicePlaylist,
  playersSendCommand,
  playersHardReset,
  playersRotateKey,
  playersDelete,
];
