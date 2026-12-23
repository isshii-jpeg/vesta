'use server';

import { cancelScheduleRequestCore, createScheduleRequestCore } from '@/lib/admin-ops/schedule-request-core';

// 端末 (Player) のサーバアクション。
// 処理本体は lib/admin-ops/players-core.ts にあり、管理 API (lib/admin-ops/players.ts) と共有する。
// ここでは「ログインユーザーの解決 → FormData の読み取り → core 呼び出し → 画面遷移」だけを行う。

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireAdmin, requireGlobalAdmin, requireLocalAdminOrAbove } from '@/lib/auth';
import { ensureCanManagePlayer, ensureCanEditWbgt } from '@/lib/admin-scope';
import { ensureNotRestrictedForPlayer } from '@/lib/facility-restriction';
import { prisma } from '@/lib/prisma';
import { audit } from '@/lib/audit';
import { setAutoReloadCore } from '@/lib/player-auto-reload';
import { claimPairing, issueSetupCode } from '@/lib/player-pairing';
import { adoptUnknownKey } from '@/lib/unknown-player-key';
import {
  parseEmailList,
  sendPlayerDownAlertTest,
  setPlayerDownAlertCore,
  setPlayerDownAlertExcludedCore,
} from '@/lib/player-down-alert';
import {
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
  updatePlayerDisplayCore,
  updatePlayerEditorsCore,
  updatePlayerInfoCore,
  updatePlayerModeCore,
  updatePlayerPlaylistSlotsCore,
  updatePlayerScheduleCore,
  updatePlayerWbgtConfigCore,
  updateStoreWbgtEnabledCore,
  type PlayerCreateInput,
  type PlayerInfoInput,
  type PlayerScheduleInput,
} from '@/lib/admin-ops/players-core';

export async function createPlayer(formData: FormData) {
  // 端末の登録は LOCAL_ADMIN 以上 (店舗管理者は不可)
  const user = await requireLocalAdminOrAbove();
  const { id, apiKey } = await createPlayerCore(user, {
    name: formData.get('name'),
    location: formData.get('location') || undefined,
    type: formData.get('type'),
    tier: formData.get('tier'),
  } as PlayerCreateInput);
  redirect(`/admin/players/${id}?apiKey=${encodeURIComponent(apiKey)}`);
}

// 設置情報 (名前 / 設置場所 / エリア) を更新する。
// LOCAL_ADMIN は自分の Player のみ、ADMIN は任意。
export async function updatePlayerInfo(playerId: string, formData: FormData) {
  const user = await requireAdmin();
  await updatePlayerInfoCore(user, playerId, {
    name: formData.get('name'),
    location: formData.get('location') ?? undefined,
    area: formData.get('area') ?? undefined,
  } as PlayerInfoInput);
}

export async function updatePlayerMode(playerId: string, formData: FormData) {
  const user = await requireAdmin();
  await updatePlayerModeCore(user, playerId, formData.get('mode'));
}

// API キー再発行はグローバル管理者のみ (機密性の高い操作)
export async function rotateApiKey(playerId: string) {
  const user = await requireGlobalAdmin();
  const plaintext = await rotateApiKeyCore(user, playerId);
  redirect(`/admin/players/${playerId}?apiKey=${encodeURIComponent(plaintext)}`);
}

// 端末のセットアップ画面に出ている 6 桁コードで、この端末に紐付ける (鍵の再発行を伴うのでグローバル管理者のみ)。
// 紐付け後、端末の次の poll (数秒以内) で鍵が再発行されて端末へ渡る。旧鍵はその時点で失効する。
export type PairState = { ok: boolean; message: string } | null;
export async function pairPlayer(
  playerId: string,
  _prev: PairState,
  formData: FormData,
): Promise<PairState> {
  const user = await requireGlobalAdmin();
  const res = await claimPairing(playerId, String(formData.get('code') ?? ''));
  if (!res.ok) return { ok: false, message: res.error };
  await audit({
    user,
    action: 'PLAYER_COMMAND_ISSUED',
    targetKind: 'player',
    targetId: playerId,
    meta: { type: 'PAIRING' },
  });
  return { ok: true, message: '紐付けました。数秒で端末の画面が再生に切り替わります' };
}

// 現地が好きなときに入力できる 8 桁のセットアップコードを発行する (応急用。鍵の再発行を伴うのでグローバル管理者のみ)。
export type SetupCodeState = { code: string; expiresAt: string } | { error: string } | null;
export async function issuePlayerSetupCode(playerId: string): Promise<SetupCodeState> {
  const user = await requireGlobalAdmin();
  try {
    const { code, expiresAt } = await issueSetupCode(playerId);
    await audit({
      user,
      action: 'PLAYER_COMMAND_ISSUED',
      targetKind: 'player',
      targetId: playerId,
      meta: { type: 'SETUP_CODE_ISSUED' },
    });
    return { code, expiresAt: expiresAt.toISOString() };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

// 登録されていないキーで接続してきている端末を、この端末として登録する (グローバル管理者のみ)。
// 端末が今持っているキーがそのまま有効になり、この端末のそれまでのキーは失効する。
export async function adoptPlayerKey(playerId: string, keyHash: string) {
  const user = await requireGlobalAdmin();
  await adoptUnknownKey(playerId, keyHash);
  await audit({
    user,
    action: 'PLAYER_COMMAND_ISSUED',
    targetKind: 'player',
    targetId: playerId,
    meta: { type: 'ADOPT_UNKNOWN_KEY', keyHashPrefix: keyHash.slice(0, 8) },
  });
  revalidatePath(`/admin/players/${playerId}`);
}

// 端末削除はグローバル管理者のみ (取り返しがつかない操作)
export async function deletePlayer(playerId: string) {
  const user = await requireGlobalAdmin();
  await deletePlayerCore(user, playerId);
  redirect('/admin/players');
}

export async function updatePlayerAssignment(playerId: string, formData: FormData) {
  const user = await requireAdmin();
  await updatePlayerAssignmentCore(user, playerId, {
    playlistId: (formData.get('playlistId') as string) || null,
    rulesetId: (formData.get('rulesetId') as string) || null,
  });
}

// 営業スケジュール。「常時稼働」チェック時は空 schema。
// 曜日別フォーム: dayActive (checked な曜日の値配列) + from-<dow> / to-<dow> ("HH:MM")
function parseScheduleForm(formData: FormData): PlayerScheduleInput {
  if (formData.get('alwaysOn') === 'on') return { alwaysOn: true };
  const activeDays = new Set(
    formData
      .getAll('dayActive')
      .map((v) => Number(v))
      .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6),
  );
  const field = (name: string): string | null => {
    const v = formData.get(name);
    return typeof v === 'string' ? v : null;
  };
  return {
    alwaysOn: false,
    days: [...activeDays].map((dow) => ({
      dayOfWeek: dow,
      from: field(`from-${dow}`),
      to: field(`to-${dow}`),
    })),
  };
}

export async function updatePlayerSchedule(playerId: string, formData: FormData) {
  const user = await requireAdmin();
  await updatePlayerScheduleCore(user, playerId, parseScheduleForm(formData));
}

// 制限モードの施設: 営業時間は直接変えず、MatchUp への変更依頼にする
export async function requestPlayerScheduleChange(playerId: string, formData: FormData) {
  const user = await requireAdmin();
  const note = formData.get('note');
  let message: string;
  try {
    await createScheduleRequestCore(user, playerId, parseScheduleForm(formData), typeof note === 'string' ? note : null);
    message = 'ok=' + encodeURIComponent('営業時間の変更を MatchUp に依頼しました。承認されると端末に反映されます');
  } catch (e) {
    message = 'error=' + encodeURIComponent(e instanceof Error ? e.message : String(e));
  }
  redirect(`/admin/players/${playerId}?${message}#schedule`);
}

export async function cancelPlayerScheduleRequest(playerId: string, requestId: string) {
  const user = await requireAdmin();
  await cancelScheduleRequestCore(user, requestId);
  redirect(`/admin/players/${playerId}#schedule`);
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
  await updatePlayerPlaylistSlotsCore(user, playerId, parsed);
}

// WBGT 表示設定のフォーム。チェックボックスは 'on'、数値は文字列で届く。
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

function parseSpotField(raw: string | undefined): number | null {
  if (!raw || raw === '') return null;
  const code = parseInt(raw, 10);
  if (!Number.isFinite(code)) throw new Error('観測点コードが不正です');
  return code;
}

export async function updatePlayerWbgtConfig(playerId: string, formData: FormData) {
  const user = await requireAdmin();
  // 店舗管理者 (EDITOR) にも「担当端末 かつ storeWbgtEnabled」の条件付きで開放
  // (入力エラーより権限エラーを先に返すため、core の前にも判定する)
  await ensureCanEditWbgt(user, playerId);
  const get = (name: string) => formData.get(name) ?? undefined;
  const parsed = WbgtFormSchema.safeParse({
    enabled: get('enabled'),
    prefecture: get('prefecture'),
    spotCode: get('spotCode'),
    spotCodeJwa: get('spotCodeJwa'),
    position: get('position'),
    size: get('size'),
    sizeScale: get('sizeScale'),
    showSpotName: get('showSpotName'),
    showLevelLabel: get('showLevelLabel'),
    showCredit: get('showCredit'),
    mode: get('mode'),
    betweenAdsSec: get('betweenAdsSec'),
    intervalMinutes: get('intervalMinutes'),
    intervalShowSec: get('intervalShowSec'),
    alertThreshold: get('alertThreshold'),
  });
  if (!parsed.success) throw new Error('WBGT 設定の入力に誤りがあります');
  const d = parsed.data;
  await updatePlayerWbgtConfigCore(user, playerId, {
    enabled: d.enabled === 'on',
    prefecture: d.prefecture,
    spotCode: parseSpotField(d.spotCode),
    spotCodeJwa: parseSpotField(d.spotCodeJwa),
    position: d.position,
    size: d.size,
    sizeScale: d.sizeScale,
    showSpotName: d.showSpotName === 'on',
    showLevelLabel: d.showLevelLabel === 'on',
    showCredit: d.showCredit === 'on',
    mode: d.mode,
    betweenAdsSec: d.betweenAdsSec,
    intervalMinutes: d.intervalMinutes,
    intervalShowSec: d.intervalShowSec,
    alertThreshold: d.alertThreshold,
  });
}

// 店舗管理者 (EDITOR) にこの端末の WBGT 設定を見せるかの切替。グローバル管理者のみ。
export async function updateStoreWbgtEnabled(playerId: string, formData: FormData) {
  const user = await requireGlobalAdmin();
  await updateStoreWbgtEnabledCore(user, playerId, formData.get('storeWbgtEnabled') === 'on');
}

// 運営広告の挿入について、この端末だけの除外と頻度上書きを保存する。グローバル管理者のみ。
// 頻度の欄が空なら上書きなし (= 全体ルールに従う)。
export async function updatePlayerAdInsertion(playerId: string, formData: FormData) {
  const user = await requireGlobalAdmin();
  const num = (name: string): number | undefined => {
    const raw = formData.get(name);
    return typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : undefined;
  };
  await updatePlayerAdInsertionCore(user, playerId, {
    excluded: formData.get('excluded') === 'on',
    everyN: num('everyN'),
    adsPerBreak: num('adsPerBreak'),
  });
}

// この端末を担当する店舗管理者 (EDITOR) の割当をまとめて更新する。
// グローバル管理者専用 (端末詳細ページの「店舗管理者」セクション)。
export async function updatePlayerEditors(playerId: string, formData: FormData) {
  const user = await requireGlobalAdmin();
  const editorIds = formData.getAll('editorIds').map((v) => String(v));
  await updatePlayerEditorsCore(user, playerId, editorIds);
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
  await initDevicePlaylistCore(user.parentAdminId, player);
}

// リモート操作コマンドを Player に発行する。
export async function issueSimplePlayerCommand(playerId: string, formData: FormData) {
  const user = await requireAdmin();
  await issueSimplePlayerCommandCore(user, playerId, formData.get('type'));
}

// 強制リセット。中身が固定された EVAL_JS をボタンから発行する。
export async function issuePlayerHardReset(playerId: string, formData: FormData) {
  const user = await requireAdmin();
  await issuePlayerHardResetCore(user, playerId, formData.get('mode'));
}

// JS Console から任意コード実行。
// 監査ログには code をそのまま残す (脅威モデル: 管理者が悪意 → 後追い可能であること)。
// トークン漏洩時の被害が大きいので管理 API には載せない (画面からだけ実行できる)。
export async function issueJsExecCommand(playerId: string, code: string) {
  const user = await requireAdmin();
  await ensureCanManagePlayer(user, playerId);
  await ensureNotRestrictedForPlayer(user, playerId);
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
  return getPlayerCommandStatusCore(commandId);
}

// 端末の担当 (createdById) をグローバル管理者が変更する。
// ownerId=null で「未割当」に戻す。
export async function assignPlayerOwner(playerId: string, formData: FormData) {
  const user = await requireGlobalAdmin();
  const raw = formData.get('ownerId');
  const ownerId = typeof raw === 'string' && raw.trim() !== '' ? raw : null;
  await assignPlayerOwnerCore(user, playerId, ownerId);
}

// 古い Player の自動読み込み直し (lib/player-auto-reload.ts)。グローバル管理者のみ
export async function setAutoReload(formData: FormData) {
  const user = await requireGlobalAdmin();
  await setAutoReloadCore(user, {
    enabled: formData.get('enabled') === 'on',
    onlyWhileSleeping: formData.get('onlyWhileSleeping') === 'on',
  });
  revalidatePath('/admin/players');
}

// 営業時間内の停止通知 (lib/player-down-alert.ts)。グローバル管理者のみ
export async function savePlayerDownAlert(input: {
  enabled: boolean;
  emails: string;
  graceMinutes: number;
  notifyRecovery: boolean;
}): Promise<{ ok: boolean; message: string }> {
  const user = await requireGlobalAdmin();
  try {
    await setPlayerDownAlertCore(user, {
      enabled: input.enabled,
      emails: parseEmailList(input.emails),
      graceMinutes: input.graceMinutes,
      notifyRecovery: input.notifyRecovery,
    });
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : '保存に失敗しました' };
  }
  revalidatePath('/admin/players');
  return { ok: true, message: '保存しました' };
}

export async function testPlayerDownAlert(): Promise<{ ok: boolean; message: string }> {
  await requireGlobalAdmin();
  return sendPlayerDownAlertTest();
}

// この端末を停止通知の対象から外す / 戻す。グローバル管理者のみ
export async function updatePlayerDownAlertExcluded(playerId: string, formData: FormData) {
  await requireGlobalAdmin();
  await setPlayerDownAlertExcludedCore(playerId, formData.get('downAlertExcluded') === 'on');
  revalidatePath(`/admin/players/${playerId}`);
  revalidatePath('/admin/players');
}

// 画面の形 (比率・回転・既定のはめ方)。端末を管理できる管理者 (グローバル / 担当ローカル)。
export async function updatePlayerDisplay(playerId: string, formData: FormData) {
  const user = await requireAdmin();
  if (formData.get('reset') === '1') {
    await updatePlayerDisplayCore(user, playerId, { reset: true });
    return;
  }
  const aspectPreset = String(formData.get('aspectPreset') ?? '');
  const custom = `${formData.get('customW') ?? ''}:${formData.get('customH') ?? ''}`;
  const bg = String(formData.get('background') ?? 'black');
  await updatePlayerDisplayCore(user, playerId, {
    aspect: aspectPreset === 'custom' ? custom : aspectPreset,
    rotation: Number(formData.get('rotation') ?? 0) as 0 | 90 | 180 | 270,
    rotateBy: formData.get('rotateBy') === 'CSS' ? 'CSS' : 'APP',
    defaultFit: (formData.get('defaultFit') as 'contain' | 'cover' | 'fill' | 'none') ?? 'contain',
    background: bg === 'color' ? String(formData.get('backgroundColor') ?? '#000000') : (bg as 'black' | 'blur'),
  });
}
