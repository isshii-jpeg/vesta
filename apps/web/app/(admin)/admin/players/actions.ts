'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireAdmin, requireGlobalAdmin, requireLocalAdminOrAbove } from '@/lib/auth';
import { ensureCanManagePlayer, ensureCanEditWbgt } from '@/lib/admin-scope';
import { findOrCreateAutoPlaylistFor } from '@/lib/auto-playlist';
import { prisma } from '@/lib/prisma';
import { generateApiKey } from '@/lib/api-key';
import { PlaylistSlotsSchema, parsePlaylistSlots } from '@/lib/playlist-slots';
import { perDayToRules } from '@/lib/schedule';
import { WbgtConfigSchema, PREFECTURES } from '@/lib/wbgt';
import { hardResetCodeFor } from '@/lib/player-hard-reset';
import { enqueueConfigRefreshForPlayers } from '@/lib/player-refresh';
import { audit, auditPlayerSetting } from '@/lib/audit';
import { AdInsertionOverrideSchema, parseInsertionOverride } from '@/lib/ad-insertion';
import type { PlayerCommandType } from '@prisma/client';

const CreateSchema = z.object({
  name: z.string().min(1).max(100),
  location: z.string().max(200).optional(),
  type: z.enum(['ANDROID', 'PC']),
  tier: z.enum(['TIER_A', 'TIER_B', 'TIER_C']),
});

export async function createPlayer(formData: FormData) {
  // 端末の登録は LOCAL_ADMIN 以上 (店舗管理者は不可)
  const user = await requireLocalAdminOrAbove();
  const parsed = CreateSchema.safeParse({
    name: formData.get('name'),
    location: formData.get('location') || undefined,
    type: formData.get('type'),
    tier: formData.get('tier'),
  });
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
  redirect(`/admin/players/${player.id}?apiKey=${encodeURIComponent(plaintext)}`);
}

// 設置情報 (名前 / 設置場所 / エリア) を更新する。
// LOCAL_ADMIN は自分の Player のみ、ADMIN は任意。
const UpdateInfoSchema = z.object({
  name: z.string().min(1).max(100),
  location: z.string().max(200).optional(),
  area: z.string().max(100).optional(),
});

export async function updatePlayerInfo(playerId: string, formData: FormData) {
  const user = await requireAdmin();
  await ensureCanManagePlayer(user, playerId);
  const parsed = UpdateInfoSchema.safeParse({
    name: formData.get('name'),
    location: formData.get('location') ?? undefined,
    area: formData.get('area') ?? undefined,
  });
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

const ModeSchema = z.enum(['PLAYLIST', 'DYNAMIC']);

export async function updatePlayerMode(playerId: string, formData: FormData) {
  const user = await requireAdmin();
  await ensureCanManagePlayer(user, playerId);
  const mode = ModeSchema.parse(formData.get('mode'));
  const before = await prisma.player.findUnique({
    where: { id: playerId },
    select: { mode: true },
  });
  await prisma.player.update({ where: { id: playerId }, data: { mode } });
  await auditPlayerSetting(user, playerId, 'mode', before?.mode ?? null, mode);
  revalidatePath(`/admin/players/${playerId}`);
}

// API キー再発行はグローバル管理者のみ (機密性の高い操作)
export async function rotateApiKey(playerId: string) {
  await requireGlobalAdmin();
  const { plaintext, hash } = generateApiKey();
  await prisma.player.update({ where: { id: playerId }, data: { apiKeyHash: hash } });
  revalidatePath(`/admin/players/${playerId}`);
  redirect(`/admin/players/${playerId}?apiKey=${encodeURIComponent(plaintext)}`);
}

// 端末削除はグローバル管理者のみ (取り返しがつかない操作)
export async function deletePlayer(playerId: string) {
  await requireGlobalAdmin();
  await prisma.player.delete({ where: { id: playerId } });
  revalidatePath('/admin/players');
  redirect('/admin/players');
}

const AssignSchema = z.object({
  playlistId: z.string().nullable(),
  rulesetId: z.string().nullable(),
});

export async function updatePlayerAssignment(playerId: string, formData: FormData) {
  const user = await requireAdmin();
  await ensureCanManagePlayer(user, playerId);
  const playlistId = (formData.get('playlistId') as string) || null;
  const rulesetId = (formData.get('rulesetId') as string) || null;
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

// 営業スケジュール (lib/schedule.ts の rules 形式) を保存。
// 「常時稼働」= 空 schema。それ以外は曜日ごとに営業チェック + 時間帯 (from-to) を指定。
// 時刻は <input type="time"> の "HH:MM" 形式 (分単位)。
const TimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

function parseTimeField(value: FormDataEntryValue | null): { hour: number; minute: number } | null {
  const parsed = TimeSchema.safeParse(value ?? undefined);
  if (!parsed.success) return null;
  const [h, m] = parsed.data.split(':').map(Number);
  return { hour: h!, minute: m! };
}

export async function updatePlayerSchedule(playerId: string, formData: FormData) {
  const user = await requireAdmin();
  await ensureCanManagePlayer(user, playerId);

  // 「常時稼働」チェック時は空 JSON で保存 (= sleep 無し)
  const scheduleBefore = await prisma.player.findUnique({
    where: { id: playerId },
    select: { activeScheduleJson: true },
  });
  if (formData.get('alwaysOn') === 'on') {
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

  // 曜日別フォーム: dayActive (checked な曜日の値配列) + from-<dow> / to-<dow>
  const activeDays = new Set(
    formData
      .getAll('dayActive')
      .map((v) => Number(v))
      .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6),
  );
  if (activeDays.size === 0) {
    throw new Error(
      '営業する曜日を1日以上選択してください (全日休止にしたい場合は「常時稼働」をオフにして全曜日を 0:00〜0:00 に設定)',
    );
  }
  const perDay = Array.from({ length: 7 }, (_, dow) => {
    const from = parseTimeField(formData.get(`from-${dow}`));
    const to = parseTimeField(formData.get(`to-${dow}`));
    if (activeDays.has(dow) && (!from || !to)) {
      throw new Error('スケジュール入力に誤りがあります');
    }
    // 終了 "00:00" は 24:00 (その日の終わり) として扱う。
    // ただし開始 = 終了 (例 0:00〜0:00) はゼロ長 = その日休止のまま維持する。
    // それ以外で 開始 > 終了 なら overnight (翌日まで) として評価される。
    const sameTime = !!from && !!to && from.hour === to.hour && from.minute === to.minute;
    const toIsMidnight = to !== null && to.hour === 0 && to.minute === 0 && !sameTime;
    return {
      active: activeDays.has(dow),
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

// 時間帯別プレイリスト (playlistSlotsJson) を保存。
// クライアント側で配列を編集して JSON 文字列で hidden field "slots" に詰めて送る。
export async function updatePlayerPlaylistSlots(playerId: string, formData: FormData) {
  const user = await requireAdmin();
  await ensureCanManagePlayer(user, playerId);
  const raw = formData.get('slots');
  if (typeof raw !== 'string') throw new Error('slots field missing');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('slots JSON が不正です');
  }
  const slots = PlaylistSlotsSchema.parse(parsed);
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

// WBGT 表示設定。Phase 2 から spotCode を任意で受ける。
// Phase 3 で mode (ALWAYS/BETWEEN_ADS/INTERVAL/ALERT_ONLY) + 各サブ設定を追加。
// Phase 4 で size に XL 追加 + sizeScale + showSpotName/showLevelLabel/showCredit。
const WbgtFormSchema = z.object({
  enabled: z.string().optional(),
  prefecture: z.string().optional(),
  spotCode: z.string().optional(),
  spotCodeJwa: z.string().optional(),
  position: z.enum(['TOP_RIGHT', 'BOTTOM_RIGHT', 'TOP_LEFT', 'BOTTOM_LEFT']).optional(),
  size: z.enum(['S', 'M', 'L', 'XL']).optional(),
  sizeScale: z.coerce.number().min(0.5).max(3).optional(),
  showSpotName: z.string().optional(),
  showLevelLabel: z.string().optional(),
  showCredit: z.string().optional(),
  mode: z.enum(['ALWAYS', 'BETWEEN_ADS', 'INTERVAL', 'ALERT_ONLY']).optional(),
  betweenAdsSec: z.coerce.number().int().min(1).max(60).optional(),
  intervalMinutes: z.coerce.number().int().min(1).max(180).optional(),
  intervalShowSec: z.coerce.number().int().min(1).max(300).optional(),
  alertThreshold: z.coerce.number().int().min(1).max(5).optional(),
});

export async function updatePlayerWbgtConfig(playerId: string, formData: FormData) {
  const user = await requireAdmin();
  // 店舗管理者 (EDITOR) にも「担当端末 かつ storeWbgtEnabled」の条件付きで開放
  await ensureCanEditWbgt(user, playerId);
  const parsed = WbgtFormSchema.safeParse({
    enabled: formData.get('enabled') ?? undefined,
    prefecture: formData.get('prefecture') ?? undefined,
    spotCode: formData.get('spotCode') ?? undefined,
    spotCodeJwa: formData.get('spotCodeJwa') ?? undefined,
    position: formData.get('position') ?? undefined,
    size: formData.get('size') ?? undefined,
    sizeScale: formData.get('sizeScale') ?? undefined,
    showSpotName: formData.get('showSpotName') ?? undefined,
    showLevelLabel: formData.get('showLevelLabel') ?? undefined,
    showCredit: formData.get('showCredit') ?? undefined,
    mode: formData.get('mode') ?? undefined,
    betweenAdsSec: formData.get('betweenAdsSec') ?? undefined,
    intervalMinutes: formData.get('intervalMinutes') ?? undefined,
    intervalShowSec: formData.get('intervalShowSec') ?? undefined,
    alertThreshold: formData.get('alertThreshold') ?? undefined,
  });
  if (!parsed.success) throw new Error('WBGT 設定の入力に誤りがあります');

  const enabled = parsed.data.enabled === 'on';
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
    raw: string | undefined,
    source: 'MOE' | 'JWA_TOKYO',
  ): Promise<number | null> => {
    if (!raw || raw === '') return null;
    const code = parseInt(raw, 10);
    if (!Number.isFinite(code)) throw new Error('観測点コードが不正です');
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
    showSpotName: parsed.data.showSpotName === 'on',
    showLevelLabel: parsed.data.showLevelLabel === 'on',
    showCredit: parsed.data.showCredit === 'on',
    mode: parsed.data.mode ?? 'ALWAYS',
    betweenAdsSec: parsed.data.betweenAdsSec ?? 5,
    intervalMinutes: parsed.data.intervalMinutes ?? 10,
    intervalShowSec: parsed.data.intervalShowSec ?? 30,
    alertThreshold: parsed.data.alertThreshold ?? 3,
  });

  await prisma.player.update({
    where: { id: playerId },
    data: { wbgtConfigJson: config },
  });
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
export async function updateStoreWbgtEnabled(playerId: string, formData: FormData) {
  await requireGlobalAdmin();
  const enabled = formData.get('storeWbgtEnabled') === 'on';
  await prisma.player.update({
    where: { id: playerId },
    data: { storeWbgtEnabled: enabled },
  });
  revalidatePath(`/admin/players/${playerId}`);
}

// 運営広告の挿入について、この端末だけの除外と頻度上書きを保存する。グローバル管理者のみ。
// 頻度の欄が空なら上書きなし (= 全体ルールに従う)。
export async function updatePlayerAdInsertion(playerId: string, formData: FormData) {
  const user = await requireGlobalAdmin();
  const num = (name: string): number | undefined => {
    const raw = formData.get(name);
    return typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : undefined;
  };
  const everyN = num('everyN');
  const parsed = AdInsertionOverrideSchema.safeParse(
    everyN === undefined ? {} : { everyN, adsPerBreak: num('adsPerBreak') },
  );
  if (!parsed.success) {
    throw new Error('頻度は 1〜50 本ごと、1 回あたりの広告は 1〜5 本で指定してください');
  }
  const excluded = formData.get('excluded') === 'on';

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

// この端末を担当する店舗管理者 (EDITOR) の割当をまとめて更新する。
// グローバル管理者専用 (端末詳細ページの「店舗管理者」セクション)。
export async function updatePlayerEditors(playerId: string, formData: FormData) {
  const user = await requireGlobalAdmin();
  const editorIds = formData.getAll('editorIds').map((v) => String(v));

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

// 店舗管理者 (EDITOR) が担当端末のプレイリストを初期化する。
// 端末にまだプレイリストが割り当てられていない (または他人の手動プレイリストが
// 割当されている) 場合に、親 LOCAL_ADMIN 所有の自動プレイリストを作成して割り当てる。
export async function createStorePlaylist(playerId: string) {
  const user = await requireAdmin();
  if (user.role !== 'EDITOR' || !user.parentAdminId) throw new Error('権限がありません');
  const player = await prisma.player.findFirst({
    where: { id: playerId, editorAssignments: { some: { editorUserId: user.id } } },
    select: { id: true, name: true },
  });
  if (!player) throw new Error('権限がありません');

  const playlistId = await findOrCreateAutoPlaylistFor(user.parentAdminId, player.id, player.name);
  await prisma.player.update({
    where: { id: playerId },
    data: { mode: 'PLAYLIST', assignedPlaylistId: playlistId },
  });
  revalidatePath(`/admin/players/${playerId}`);
}

// リモート操作コマンドを Player に発行する。
// type=EVAL_JS のときは JS Console 経由で code を載せる。
const SimpleCommandSchema = z.enum(['RELOAD', 'FORCE_CONFIG_REFRESH', 'CLEAR_CACHE', 'RESET_PLAYBACK']);

export async function issueSimplePlayerCommand(playerId: string, formData: FormData) {
  const user = await requireAdmin();
  await ensureCanManagePlayer(user, playerId);
  const type = SimpleCommandSchema.parse(formData.get('type'));
  const player = await prisma.player.findUnique({ where: { id: playerId } });
  if (!player) throw new Error('端末が見つかりません');

  await prisma.playerCommand.create({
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
}

// 強制リセット。中身が固定された EVAL_JS をボタンから発行する。
// RELOAD が効かない端末 (WebView の HTTP キャッシュから古いバンドルで復帰してしまう
// ケース) 向けの最終手段。詳細は lib/player-hard-reset.ts。
const HardResetSchema = z.enum(['reload', 'reload_with_media']);

export async function issuePlayerHardReset(playerId: string, formData: FormData) {
  const user = await requireAdmin();
  await ensureCanManagePlayer(user, playerId);
  const mode = HardResetSchema.parse(formData.get('mode'));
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
}

// JS Console から任意コード実行。
// 監査ログには code をそのまま残す (脅威モデル: 管理者が悪意 → 後追い可能であること)。
export async function issueJsExecCommand(playerId: string, code: string) {
  const user = await requireAdmin();
  await ensureCanManagePlayer(user, playerId);
  if (!code.trim()) throw new Error('コードが空です');
  if (code.length > 16 * 1024) throw new Error('コードが長すぎます (16KB上限)');
  const player = await prisma.player.findUnique({ where: { id: playerId } });
  if (!player) throw new Error('端末が見つかりません');

  const cmd = await prisma.playerCommand.create({
    data: {
      playerId,
      type: 'EVAL_JS',
      payloadJson: { code },
      issuedById: user.id,
      issuedByEmail: user.email,
    },
  });
  await audit({
    user,
    action: 'PLAYER_JS_EXECUTED',
    targetKind: 'player',
    targetId: playerId,
    meta: { commandId: cmd.id, codeLen: code.length, codePreview: code.slice(0, 200) },
  });
  revalidatePath(`/admin/players/${playerId}/console`);
  return cmd.id;
}

// Console ページがコマンドの結果ステータスをポーリングするための軽量取得
export async function getPlayerCommandStatus(commandId: string) {
  await requireAdmin();
  const cmd = await prisma.playerCommand.findUnique({
    where: { id: commandId },
    select: {
      id: true,
      status: true,
      resultJson: true,
      completedAt: true,
    },
  });
  return cmd;
}

// 端末の担当 (createdById) をグローバル管理者が変更する。
// ownerId=null で「未割当」に戻す。
export async function assignPlayerOwner(playerId: string, formData: FormData) {
  const user = await requireGlobalAdmin();
  const raw = formData.get('ownerId');
  const ownerId = typeof raw === 'string' && raw.trim() !== '' ? raw : null;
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
