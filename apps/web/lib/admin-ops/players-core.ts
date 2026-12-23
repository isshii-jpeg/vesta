// 端末 (Player) 操作の処理本体。
//
// 管理画面のサーバアクション (app/(admin)/admin/players/actions.ts) と管理 API の op
// (./players.ts) の両方から呼ぶ。ここでは cookie を読む require*() や redirect() は使わない
// (呼び出し側が解決した user を受け取る)。権限のスコープチェック・監査ログ・端末への
// 設定再取得の要求はここで行うので、どちらの経路から呼んでも同じ扱いになる。

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import type { AuthedUser } from '../auth';
import { ensureCanManagePlayer, ensureCanEditWbgt } from '../admin-scope';
import { ensureNotRestrictedForPlayer, isPlayerRestricted } from '../facility-restriction';
import { findOrCreateAutoPlaylistFor } from '../auto-playlist';
import { prisma } from '../prisma';
import { generateApiKey } from '../api-key';
import { PlaylistSlotsSchema, parsePlaylistSlots, type PlaylistSlot } from '../playlist-slots';
import { perDayToRules } from '../schedule';
import { WbgtConfigSchema, PREFECTURES } from '../wbgt';
import { hardResetCodeFor } from '../player-hard-reset';
import { enqueueConfigRefreshForPlayers } from '../player-refresh';
import { audit, auditPlayerSetting } from '../audit';
import { AdInsertionOverrideSchema, parseInsertionOverride } from '../ad-insertion';
import { FITS, normalizeAspect, serializeDisplayConfig } from '../display';
import type { PlayerCommandType } from '@prisma/client';

// グローバル管理者専用の操作の念のための二重チェック
// (UI 側は requireGlobalAdmin() で既に弾いているので、通常ここには来ない)
function assertGlobalAdmin(user: AuthedUser): void {
  if (user.role !== 'ADMIN') throw new Error('権限がありません');
}

// ── 登録 ──

export const PlayerCreateSchema = z.object({
  name: z.string().min(1).max(100),
  location: z.string().max(200).optional(),
  type: z.enum(['ANDROID', 'PC']),
  tier: z.enum(['TIER_A', 'TIER_B', 'TIER_C']),
});
export type PlayerCreateInput = z.infer<typeof PlayerCreateSchema>;

// 戻り値の apiKey は平文。保存しているのはハッシュだけなので、ここでしか取り出せない。
export async function createPlayerCore(
  user: AuthedUser,
  input: PlayerCreateInput,
): Promise<{ id: string; apiKey: string }> {
  const parsed = PlayerCreateSchema.safeParse(input);
  if (!parsed.success) {
    throw new Error('入力内容に誤りがあります');
  }

  const { plaintext, hash } = generateApiKey();
  const player = await prisma.player.create({
    data: {
      name: parsed.data.name,
      location: parsed.data.location,
      type: parsed.data.type,
      tier: parsed.data.tier,
      apiKeyHash: hash,
      createdById: user.id,
    },
  });

  revalidatePath('/admin/players');
  return { id: player.id, apiKey: plaintext };
}

// ── 設置情報 ──

export const PlayerInfoSchema = z.object({
  name: z.string().min(1).max(100),
  location: z.string().max(200).optional(),
  area: z.string().max(100).optional(),
});
export type PlayerInfoInput = z.infer<typeof PlayerInfoSchema>;

// location / area は空文字 (または空白のみ) で未設定に戻る。
export async function updatePlayerInfoCore(
  user: AuthedUser,
  playerId: string,
  input: PlayerInfoInput,
): Promise<void> {
  await ensureCanManagePlayer(user, playerId);
  const parsed = PlayerInfoSchema.safeParse(input);
  if (!parsed.success) throw new Error('入力内容に誤りがあります');
  const trimmed = {
    name: parsed.data.name.trim(),
    location: parsed.data.location?.trim() || null,
    area: parsed.data.area?.trim() || null,
  };
  await prisma.player.update({ where: { id: playerId }, data: trimmed });
  revalidatePath(`/admin/players/${playerId}`);
  revalidatePath('/admin/players');
  revalidatePath('/admin');
}

// ── モード ──

export const PlayerModeSchema = z.enum(['PLAYLIST', 'DYNAMIC']);

export async function updatePlayerModeCore(
  user: AuthedUser,
  playerId: string,
  modeRaw: unknown,
): Promise<void> {
  await ensureCanManagePlayer(user, playerId);
  await ensureNotRestrictedForPlayer(user, playerId);
  const mode = PlayerModeSchema.parse(modeRaw);
  const before = await prisma.player.findUnique({
    where: { id: playerId },
    select: { mode: true },
  });
  await prisma.player.update({ where: { id: playerId }, data: { mode } });
  await auditPlayerSetting(user, playerId, 'mode', before?.mode ?? null, mode);
  revalidatePath(`/admin/players/${playerId}`);
}

// ── 画面の形 (比率・回転・既定のはめ方) ──

export const PlayerDisplaySchema = z.object({
  aspect: z.string().refine((v) => normalizeAspect(v) !== null, '比率は 16:9 のように入力してください'),
  rotation: z.coerce.number().pipe(z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)])),
  rotateBy: z.enum(['APP', 'CSS']),
  defaultFit: z.enum(FITS),
  background: z.union([z.literal('black'), z.literal('blur'), z.string().regex(/^#[0-9a-fA-F]{6}$/)]),
});
export type PlayerDisplayInput = z.infer<typeof PlayerDisplaySchema>;

// reset=true なら未設定 ({}) に戻す (従来どおり画面いっぱい・回転は現地ボタン任せ)
export async function updatePlayerDisplayCore(
  user: AuthedUser,
  playerId: string,
  input: PlayerDisplayInput | { reset: true },
): Promise<void> {
  await ensureCanManagePlayer(user, playerId);
  await ensureNotRestrictedForPlayer(user, playerId);
  const next = 'reset' in input ? {} : serializeDisplayConfig(PlayerDisplaySchema.parse(input));
  const before = await prisma.player.findUnique({
    where: { id: playerId },
    select: { displayJson: true },
  });
  await prisma.player.update({ where: { id: playerId }, data: { displayJson: next } });
  await auditPlayerSetting(user, playerId, 'display', before?.displayJson ?? null, next);
  // 次の config 取得 (最大 5 分後) を待たず、次の heartbeat で反映させる
  await enqueueConfigRefreshForPlayers([playerId], user);
  revalidatePath(`/admin/players/${playerId}`);
  revalidatePath('/admin/players');
}

// ── API キー / 削除 (グローバル管理者のみ) ──

export async function rotateApiKeyCore(user: AuthedUser, playerId: string): Promise<string> {
  assertGlobalAdmin(user);
  const { plaintext, hash } = generateApiKey();
  await prisma.player.update({ where: { id: playerId }, data: { apiKeyHash: hash } });
  revalidatePath(`/admin/players/${playerId}`);
  return plaintext;
}

export async function deletePlayerCore(user: AuthedUser, playerId: string): Promise<void> {
  assertGlobalAdmin(user);
  await prisma.player.delete({ where: { id: playerId } });
  revalidatePath('/admin/players');
}

// ── 割当 ──

const AssignSchema = z.object({
  playlistId: z.string().nullable(),
  rulesetId: z.string().nullable(),
});
export type PlayerAssignmentInput = z.infer<typeof AssignSchema>;

export async function updatePlayerAssignmentCore(
  user: AuthedUser,
  playerId: string,
  input: PlayerAssignmentInput,
): Promise<void> {
  await ensureCanManagePlayer(user, playerId);
  await ensureNotRestrictedForPlayer(user, playerId);
  const playlistId = input.playlistId || null;
  const rulesetId = input.rulesetId || null;
  AssignSchema.parse({ playlistId, rulesetId });

  // 端末専用リスト (deviceLocal) を他の端末に割り当てることは禁止する。
  // 共有すると 1 端末へのクイック公開が他端末に波及してしまうため。
  // (既にこの端末自身に割当済みの deviceLocal をそのまま保存し直すのは OK)
  if (playlistId && playlistId !== '') {
    const [pl, current] = await Promise.all([
      prisma.playlist.findUnique({ where: { id: playlistId }, select: { deviceLocal: true } }),
      prisma.player.findUnique({ where: { id: playerId }, select: { assignedPlaylistId: true } }),
    ]);
    if (!pl) throw new Error('プレイリストが見つかりません');
    if (pl.deviceLocal && current?.assignedPlaylistId !== playlistId) {
      throw new Error('端末専用の配信内容リストは他の端末に割り当てられません');
    }
  }

  const before = await prisma.player.findUnique({
    where: { id: playerId },
    select: { assignedPlaylistId: true, assignedRulesetId: true },
  });
  const after = {
    assignedPlaylistId: playlistId === '' ? null : playlistId,
    assignedRulesetId: rulesetId === '' ? null : rulesetId,
  };
  await prisma.player.update({ where: { id: playerId }, data: after });
  await auditPlayerSetting(user, playerId, 'assignment', before, after);
  // 割当変更は「端末に何が出るか」が変わる操作なので、5分ポーリングを待たせない
  await enqueueConfigRefreshForPlayers([playerId], user);
  revalidatePath(`/admin/players/${playerId}`);
}

// ── 営業スケジュール ──
//
// lib/schedule.ts の rules 形式で保存する。
// 「常時稼働」= 空 schema。それ以外は営業する曜日ごとに時間帯 (from-to, "HH:MM") を指定。
// 終了 "00:00" は 24:00 (その日の終わり)。開始 = 終了 (0:00〜0:00 など) はその日休止。
// 開始 > 終了 なら overnight (翌日まで)。

export const ScheduleTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export type PlayerScheduleInput =
  | { alwaysOn: true }
  | {
      alwaysOn: false;
      // 営業する曜日だけを並べる (0=日 … 6=土)。from/to が不正ならエラー。
      days: { dayOfWeek: number; from: string | null; to: string | null }[];
    };

function parseTime(value: string | null): { hour: number; minute: number } | null {
  const parsed = ScheduleTimeSchema.safeParse(value ?? undefined);
  if (!parsed.success) return null;
  const [h, m] = parsed.data.split(':').map(Number);
  return { hour: h!, minute: m! };
}

export async function updatePlayerScheduleCore(
  user: AuthedUser,
  playerId: string,
  input: PlayerScheduleInput,
): Promise<void> {
  await ensureCanManagePlayer(user, playerId);
  await ensureNotRestrictedForPlayer(user, playerId);

  // 「常時稼働」は空 JSON で保存 (= sleep 無し)
  const scheduleBefore = await prisma.player.findUnique({
    where: { id: playerId },
    select: { activeScheduleJson: true },
  });
  if (input.alwaysOn) {
    await prisma.player.update({
      where: { id: playerId },
      data: { activeScheduleJson: {} },
    });
    await auditPlayerSetting(
      user,
      playerId,
      'schedule',
      scheduleBefore?.activeScheduleJson ?? null,
      {},
    );
    revalidatePath(`/admin/players/${playerId}`);
    return;
  }

  const byDay = new Map<number, { from: string | null; to: string | null }>();
  for (const d of input.days) {
    if (Number.isInteger(d.dayOfWeek) && d.dayOfWeek >= 0 && d.dayOfWeek <= 6) {
      byDay.set(d.dayOfWeek, { from: d.from, to: d.to });
    }
  }
  if (byDay.size === 0) {
    throw new Error(
      '営業する曜日を1日以上選択してください (全日休止にしたい場合は「常時稼働」をオフにして全曜日を 0:00〜0:00 に設定)',
    );
  }
  const perDay = Array.from({ length: 7 }, (_, dow) => {
    const day = byDay.get(dow);
    const from = day ? parseTime(day.from) : null;
    const to = day ? parseTime(day.to) : null;
    if (day && (!from || !to)) {
      throw new Error('スケジュール入力に誤りがあります');
    }
    // 終了 "00:00" は 24:00 (その日の終わり) として扱う。
    // ただし開始 = 終了 (例 0:00〜0:00) はゼロ長 = その日休止のまま維持する。
    // それ以外で 開始 > 終了 なら overnight (翌日まで) として評価される。
    const sameTime = !!from && !!to && from.hour === to.hour && from.minute === to.minute;
    const toIsMidnight = to !== null && to.hour === 0 && to.minute === 0 && !sameTime;
    return {
      active: !!day,
      fromHour: from?.hour ?? 9,
      fromMinute: from?.minute ?? 0,
      toHour: to ? (toIsMidnight ? 24 : to.hour) : 22,
      toMinute: toIsMidnight ? 0 : to?.minute ?? 0,
    };
  });

  const rules = perDayToRules(perDay);
  await prisma.player.update({
    where: { id: playerId },
    data: { activeScheduleJson: { rules } },
  });
  await auditPlayerSetting(
    user,
    playerId,
    'schedule',
    scheduleBefore?.activeScheduleJson ?? null,
    { rules },
  );
  revalidatePath(`/admin/players/${playerId}`);
}

// ── 時間帯別プレイリスト ──

export async function updatePlayerPlaylistSlotsCore(
  user: AuthedUser,
  playerId: string,
  slotsRaw: unknown,
): Promise<void> {
  await ensureCanManagePlayer(user, playerId);
  await ensureNotRestrictedForPlayer(user, playerId);
  const slots: PlaylistSlot[] = PlaylistSlotsSchema.parse(slotsRaw);
  const before = await prisma.player.findUnique({
    where: { id: playerId },
    select: { playlistSlotsJson: true },
  });

  // 参照先 playlist が存在するか念のためチェック (自前 join なので serial で OK、数は少ない)
  for (const s of slots) {
    const exists = await prisma.playlist.findUnique({ where: { id: s.playlistId } });
    if (!exists) throw new Error(`プレイリストが見つかりません: ${s.playlistId}`);
    if (exists.deviceLocal) throw new Error('端末専用の配信内容リストはスロットに指定できません');
    if (s.fromHour === s.toHour) throw new Error('from と to が同じ時刻のスロットは保存できません');
  }

  await prisma.player.update({
    where: { id: playerId },
    data: { playlistSlotsJson: slots },
  });
  // スロットは割当を上書きするので、「誰がいつ入れたか」を必ず追えるようにする
  await auditPlayerSetting(
    user,
    playerId,
    'playlistSlots',
    parsePlaylistSlots(before?.playlistSlotsJson),
    slots,
  );
  await enqueueConfigRefreshForPlayers([playerId], user);
  revalidatePath(`/admin/players/${playerId}`);
}

// ── WBGT 表示設定 ──
//
// 省略した数値・選択肢は既定値になる (フォームの未入力と同じ)。show* は false 扱い
// (フォームのチェックボックス未チェックと同じ)。

export const PlayerWbgtSchema = z.object({
  enabled: z.boolean(),
  prefecture: z.string().optional(),
  // null / 省略 = 都道府県内の最大値 (安全側)
  spotCode: z.number().int().nullable().optional(),
  spotCodeJwa: z.number().int().nullable().optional(),
  position: z.enum(['TOP_RIGHT', 'BOTTOM_RIGHT', 'TOP_LEFT', 'BOTTOM_LEFT']).optional(),
  size: z.enum(['S', 'M', 'L', 'XL']).optional(),
  sizeScale: z.number().min(0.5).max(3).optional(),
  showSpotName: z.boolean(),
  showLevelLabel: z.boolean(),
  showCredit: z.boolean(),
  mode: z.enum(['ALWAYS', 'BETWEEN_ADS', 'INTERVAL', 'ALERT_ONLY']).optional(),
  betweenAdsSec: z.number().int().min(1).max(60).optional(),
  intervalMinutes: z.number().int().min(1).max(180).optional(),
  intervalShowSec: z.number().int().min(1).max(300).optional(),
  alertThreshold: z.number().int().min(1).max(5).optional(),
});
export type PlayerWbgtInput = z.infer<typeof PlayerWbgtSchema>;

export async function updatePlayerWbgtConfigCore(
  user: AuthedUser,
  playerId: string,
  input: PlayerWbgtInput,
): Promise<void> {
  // 店舗管理者 (EDITOR) にも「担当端末 かつ storeWbgtEnabled」の条件付きで開放
  await ensureCanEditWbgt(user, playerId);
  const parsed = PlayerWbgtSchema.safeParse(input);
  if (!parsed.success) throw new Error('WBGT 設定の入力に誤りがあります');

  // 制限モードの施設が変えられるのは表示のオン・オフだけ。地点・位置・大きさ・表示条件は
  // MatchUp が設置時に入れたものをそのまま使う。
  if (user.role !== 'ADMIN' && (await isPlayerRestricted(playerId))) {
    const current = await prisma.player.findUnique({
      where: { id: playerId },
      select: { wbgtConfigJson: true },
    });
    const existing = WbgtConfigSchema.safeParse(current?.wbgtConfigJson ?? {});
    const base = existing.success ? existing.data : WbgtConfigSchema.parse({});
    if (parsed.data.enabled && !base.prefecture) {
      throw new Error('表示する地点がまだ登録されていません。MatchUp サポートにご連絡ください');
    }
    const next = { ...base, enabled: parsed.data.enabled };
    await prisma.player.update({ where: { id: playerId }, data: { wbgtConfigJson: next } });
    await auditPlayerSetting(user, playerId, 'wbgt', current?.wbgtConfigJson ?? null, next);
    await enqueueConfigRefreshForPlayers([playerId], user);
    revalidatePath(`/admin/players/${playerId}`);
    return;
  }

  const enabled = parsed.data.enabled;
  const prefRaw = parsed.data.prefecture;
  const prefecture =
    prefRaw && (PREFECTURES as readonly string[]).includes(prefRaw) ? prefRaw : undefined;

  // 有効なのに都道府県未選択は弾く (config エンドポイントが何も返せなくなるため)
  if (enabled && !prefecture) {
    throw new Error('表示するには都道府県を選択してください');
  }

  // 観測点は取得元ごとにコード体系が違うので、スロットを 2 つ持って両方保存する。
  // 表示に使うのは lib/wbgt-resolve.ts が現在の取得元に応じて選んだほうだけ。
  // 片方だけ上書きすると取得元を戻したときに選択が消えるので、必ず両方通す。
  const resolveSpot = async (
    code: number | null | undefined,
    source: 'MOE' | 'JWA_TOKYO',
  ): Promise<number | null> => {
    if (code === null || code === undefined) return null;
    if (!prefecture) return code;
    const spot = await prisma.wbgtSpot.findFirst({ where: { wbgtNo: code, source } });
    if (!spot || spot.prefectureName !== prefecture) {
      throw new Error('選択された観測点はその都道府県に属していません');
    }
    return code;
  };
  const spotCode = await resolveSpot(parsed.data.spotCode, 'MOE');
  const spotCodeJwa = await resolveSpot(parsed.data.spotCodeJwa, 'JWA_TOKYO');

  const config = WbgtConfigSchema.parse({
    enabled,
    prefecture,
    spotCode,
    spotCodeJwa,
    position: parsed.data.position ?? 'TOP_RIGHT',
    size: parsed.data.size ?? 'M',
    sizeScale: parsed.data.sizeScale ?? 1,
    showSpotName: parsed.data.showSpotName,
    showLevelLabel: parsed.data.showLevelLabel,
    showCredit: parsed.data.showCredit,
    mode: parsed.data.mode ?? 'ALWAYS',
    betweenAdsSec: parsed.data.betweenAdsSec ?? 5,
    intervalMinutes: parsed.data.intervalMinutes ?? 10,
    intervalShowSec: parsed.data.intervalShowSec ?? 30,
    alertThreshold: parsed.data.alertThreshold ?? 3,
  });

  const wbgtBefore = await prisma.player.findUnique({
    where: { id: playerId },
    select: { wbgtConfigJson: true },
  });
  await prisma.player.update({
    where: { id: playerId },
    data: { wbgtConfigJson: config },
  });
  await auditPlayerSetting(user, playerId, 'wbgt', wbgtBefore?.wbgtConfigJson ?? null, config);
  // 保存内容を端末に即反映させる: 次の heartbeat (最大 60s) で fetchConfig が走る。
  await prisma.playerCommand.create({
    data: {
      playerId,
      type: 'FORCE_CONFIG_REFRESH',
      payloadJson: {},
      issuedById: user.id,
      issuedByEmail: user.email,
    },
  });
  revalidatePath(`/admin/players/${playerId}`);
}

// 店舗管理者 (EDITOR) にこの端末の WBGT 設定を見せるかの切替。グローバル管理者のみ。
export async function updateStoreWbgtEnabledCore(
  user: AuthedUser,
  playerId: string,
  enabled: boolean,
): Promise<void> {
  assertGlobalAdmin(user);
  await prisma.player.update({
    where: { id: playerId },
    data: { storeWbgtEnabled: enabled },
  });
  revalidatePath(`/admin/players/${playerId}`);
}

// ── 運営広告の挿入 (端末ごとの除外・頻度上書き)。グローバル管理者のみ ──
// everyN が無ければ上書きなし (= 全体ルールに従う)。その場合 adsPerBreak は無視する。

export type PlayerAdInsertionInput = {
  excluded: boolean;
  everyN?: number;
  adsPerBreak?: number;
};

export async function updatePlayerAdInsertionCore(
  user: AuthedUser,
  playerId: string,
  input: PlayerAdInsertionInput,
): Promise<void> {
  assertGlobalAdmin(user);
  const parsed = AdInsertionOverrideSchema.safeParse(
    input.everyN === undefined ? {} : { everyN: input.everyN, adsPerBreak: input.adsPerBreak },
  );
  if (!parsed.success) {
    throw new Error('頻度は 1〜50 本ごと、1 回あたりの広告は 1〜5 本で指定してください');
  }
  const excluded = input.excluded;

  const before = await prisma.player.findUnique({
    where: { id: playerId },
    select: { adInsertionExcluded: true, adInsertionOverrideJson: true },
  });
  await prisma.player.update({
    where: { id: playerId },
    data: { adInsertionExcluded: excluded, adInsertionOverrideJson: parsed.data },
  });
  await auditPlayerSetting(
    user,
    playerId,
    'adInsertion',
    before
      ? {
          excluded: before.adInsertionExcluded,
          override: parseInsertionOverride(before.adInsertionOverrideJson),
        }
      : null,
    { excluded, override: parsed.data },
  );
  await enqueueConfigRefreshForPlayers([playerId], user);
  revalidatePath(`/admin/players/${playerId}`);
  revalidatePath('/admin/ad-insertion');
}

// ── 担当の店舗管理者 (EDITOR) をまとめて置き換える。グローバル管理者のみ ──

export async function updatePlayerEditorsCore(
  user: AuthedUser,
  playerId: string,
  editorIds: string[],
): Promise<void> {
  assertGlobalAdmin(user);

  const player = await prisma.player.findUnique({ where: { id: playerId }, select: { id: true } });
  if (!player) throw new Error('端末が見つかりません');

  // 指定 id が全て EDITOR であることを検証
  const editors = await prisma.user.findMany({
    where: { id: { in: editorIds }, role: 'EDITOR' },
    select: { id: true },
  });
  if (editors.length !== editorIds.length) throw new Error('店舗管理者以外が含まれています');

  await prisma.$transaction([
    prisma.editorPlayer.deleteMany({ where: { playerId } }),
    prisma.editorPlayer.createMany({
      data: editors.map((e) => ({
        editorUserId: e.id,
        playerId,
        invitedById: user.id,
      })),
    }),
  ]);
  // 担当の店舗管理者が変わると「自社コンテンツのみ」契約による広告挿入の除外も変わりうる
  await enqueueConfigRefreshForPlayers([playerId], user);
  revalidatePath(`/admin/players/${playerId}`);
  revalidatePath('/admin/team');
}

// ── 端末の配信内容リスト (deviceLocal) を用意して割り当てる ──
//
// ownerUserId がリストの所有者になる (店舗管理者からは親 LOCAL_ADMIN)。
// 権限の判定は呼び出し側で行う。割当中が手動プレイリストなら内容をコピーして分岐する。
export async function initDevicePlaylistCore(
  ownerUserId: string,
  player: { id: string; name: string },
): Promise<string> {
  const playlistId = await findOrCreateAutoPlaylistFor(ownerUserId, player.id, player.name);
  await prisma.player.update({
    where: { id: player.id },
    data: { mode: 'PLAYLIST', assignedPlaylistId: playlistId },
  });
  revalidatePath(`/admin/players/${player.id}`);
  return playlistId;
}

// ── リモート操作 ──

export const SimpleCommandSchema = z.enum([
  'RELOAD',
  'FORCE_CONFIG_REFRESH',
  'CLEAR_CACHE',
  'RESET_PLAYBACK',
]);
export type SimpleCommand = z.infer<typeof SimpleCommandSchema>;

export async function issueSimplePlayerCommandCore(
  user: AuthedUser,
  playerId: string,
  typeRaw: unknown,
): Promise<string> {
  await ensureCanManagePlayer(user, playerId);
  const type = SimpleCommandSchema.parse(typeRaw);
  // 制限モードの施設が使えるのは「再読込」だけ
  if (type !== 'RELOAD') await ensureNotRestrictedForPlayer(user, playerId);
  const player = await prisma.player.findUnique({ where: { id: playerId } });
  if (!player) throw new Error('端末が見つかりません');

  const cmd = await prisma.playerCommand.create({
    data: {
      playerId,
      type: type as PlayerCommandType,
      payloadJson: {},
      issuedById: user.id,
      issuedByEmail: user.email,
    },
  });
  await audit({
    user,
    action: 'PLAYER_COMMAND_ISSUED',
    targetKind: 'player',
    targetId: playerId,
    meta: { type },
  });
  revalidatePath(`/admin/players/${playerId}`);
  return cmd.id;
}

// 強制リセット。中身が固定された EVAL_JS を発行する (任意コードは受け取らない)。
// RELOAD が効かない端末 (WebView の HTTP キャッシュから古いバンドルで復帰してしまう
// ケース) 向けの最終手段。詳細は lib/player-hard-reset.ts。
export const HardResetSchema = z.enum(['reload', 'reload_with_media']);

export async function issuePlayerHardResetCore(
  user: AuthedUser,
  playerId: string,
  modeRaw: unknown,
): Promise<string> {
  await ensureCanManagePlayer(user, playerId);
  await ensureNotRestrictedForPlayer(user, playerId);
  const mode = HardResetSchema.parse(modeRaw);
  const player = await prisma.player.findUnique({ where: { id: playerId } });
  if (!player) throw new Error('端末が見つかりません');

  const code = hardResetCodeFor(mode);
  const cmd = await prisma.playerCommand.create({
    data: {
      playerId,
      type: 'EVAL_JS',
      payloadJson: { code },
      issuedById: user.id,
      issuedByEmail: user.email,
    },
  });
  // 実体は任意コード実行なので、監査は JS Console と同じ扱いにする
  await audit({
    user,
    action: 'PLAYER_JS_EXECUTED',
    targetKind: 'player',
    targetId: playerId,
    meta: { commandId: cmd.id, kind: 'hard_reset', mode, codeLen: code.length },
  });
  revalidatePath(`/admin/players/${playerId}`);
  return cmd.id;
}

export async function getPlayerCommandStatusCore(commandId: string) {
  return prisma.playerCommand.findUnique({
    where: { id: commandId },
    select: {
      id: true,
      status: true,
      resultJson: true,
      completedAt: true,
    },
  });
}

// ── 担当 (createdById) の変更。グローバル管理者のみ。null で「未割当」 ──

export async function assignPlayerOwnerCore(
  user: AuthedUser,
  playerId: string,
  ownerId: string | null,
): Promise<void> {
  assertGlobalAdmin(user);
  if (ownerId) {
    const u = await prisma.user.findUnique({
      where: { id: ownerId },
      select: { role: true },
    });
    if (!u || (u.role !== 'ADMIN' && u.role !== 'LOCAL_ADMIN')) {
      throw new Error('指定された管理者ユーザーが見つかりません');
    }
  }
  await prisma.player.update({ where: { id: playerId }, data: { createdById: ownerId } });
  // 担当者が変わると「自社コンテンツのみ」契約による広告挿入の除外も変わりうる
  await enqueueConfigRefreshForPlayers([playerId], user);
  revalidatePath(`/admin/players/${playerId}`);
}
