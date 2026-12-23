import { notFound } from 'next/navigation';
import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { requireAdmin, adminScopeWhere, isLocalAdmin, isEditor } from '@/lib/auth';
import { listAssignableAdmins } from '@/lib/admin-scope';
import { isPlayerRestricted } from '@/lib/facility-restriction';
import { deriveStatus, formatLastSeen } from '@/lib/player-status';
import {
  parseSchedule,
  isWithinSchedule,
  describeSchedule,
  isEmptySchedule,
  scheduleToPerDay,
} from '@/lib/schedule';
import { parsePlaylistSlots, currentSlot, describeSlot } from '@/lib/playlist-slots';
import {
  PREFECTURES,
  WBGT_SOURCE_META,
  parseWbgtConfig,
  LEVEL_LABEL,
  resolveScale,
} from '@/lib/wbgt';
import { getTokyoWbgtSource, sourceForPrefecture } from '@/lib/wbgt-source';
import { resolveWbgt } from '@/lib/wbgt-resolve';
import type { WbgtPreviewOverlay } from '../../playlists/[id]/editor';
import { resolvePlayerPlaylist } from '@/lib/player-config';
import { loadPlayerSettingChanges } from '@/lib/player-settings-audit';
import {
  INSERTION_OFF_LABEL,
  INSERTION_SOURCE_LABEL,
  describeFrequency,
  parseInsertionOverride,
} from '@/lib/ad-insertion';
import { AutoRefresh } from '@/components/auto-refresh';
import {
  updatePlayerMode,
  rotateApiKey,
  adoptPlayerKey,
  deletePlayer,
  updatePlayerAssignment,
  updatePlayerSchedule,
  requestPlayerScheduleChange,
  cancelPlayerScheduleRequest,
  updatePlayerWbgtConfig,
  updateStoreWbgtEnabled,
  updatePlayerDownAlertExcluded,
  createStorePlaylist,
  updatePlayerEditors,
  issueSimplePlayerCommand,
  issuePlayerHardReset,
  assignPlayerOwner,
  updatePlayerInfo,
  updatePlayerAdInsertion,
} from '../actions';
import { displayLoginName } from '@/lib/store-login';
import { ApiKeyReveal } from './api-key-reveal';
import { PairingForm, SetupCodeIssuer } from './pairing-form';
import { listRecentUnknownKeys } from '@/lib/unknown-player-key';
import { PlaylistSlotsEditor } from './playlist-slots-editor';
import { WbgtConfigForm } from './wbgt-selector';
import { DisplaySettingsForm, type ReportedScreen } from './display-settings-form';
import { aspectRatio, orientationOfRatio, parseDisplayConfig } from '@/lib/display';
import { parseClientState } from '@/lib/player-client-state';
import { PlaylistEditor } from '../../playlists/[id]/editor';
import { loadPlaylistEditorData } from '../../playlists/load-editor-data';
import { SubmitButton } from '@/components/submit-button';

export default async function PlayerDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ apiKey?: string; ok?: string; error?: string }>;
}) {
  const user = await requireAdmin();
  const { id } = await params;
  const { apiKey, ok: okMsg, error: errorMsg } = await searchParams;

  const [player, playlists, rulesets] = await Promise.all([
    prisma.player.findUnique({
      where: { id },
      include: {
        assignedPlaylist: { include: { forkedFrom: { select: { id: true, name: true } } } },
        assignedRuleset: true,
        currentAd: { select: { id: true, title: true } },
      },
    }),
    // deviceLocal (クイック公開の端末専用リスト) は割当/スロットの選択肢に出さない
    prisma.playlist.findMany({
      where: { ...adminScopeWhere(user), deviceLocal: false },
      orderBy: { name: 'asc' },
    }),
    prisma.ruleset.findMany({ orderBy: { name: 'asc' } }),
  ]);
  if (!player) notFound();
  // ローカル管理者は自分が作成した端末しか触れない
  if (isLocalAdmin(user) && player.createdById !== user.id) notFound();
  // 店舗管理者 (EDITOR) は EditorPlayer に登録されている端末のみ
  const editor = isEditor(user);
  if (editor) {
    const assigned = await prisma.editorPlayer.findUnique({
      where: { editorUserId_playerId: { editorUserId: user.id, playerId: id } },
      select: { editorUserId: true },
    });
    if (!assigned) notFound();
  }

  // 端末の配信内容エディタ用データ:
  // - 店舗管理者 (EDITOR): 割当プレイリストを常に編集できる (追加候補は自分のアセットのみ)
  // - LOCAL_ADMIN / ADMIN: 割当が deviceLocal (クイック公開の端末専用リスト) のとき
  //   のみここで編集する (手動プレイリストはプレイリスト画面から)
  const showDeviceContentEditor =
    !!player.assignedPlaylistId &&
    (editor || player.assignedPlaylist?.deviceLocal === true);
  const storeEditorData =
    showDeviceContentEditor && player.assignedPlaylistId
      ? await loadPlaylistEditorData(
          player.assignedPlaylistId,
          user.role === 'ADMIN' ? {} : { assetsCreatedById: user.id },
        )
      : null;

  // 「今この端末に配信されるはずの内容」を、端末が叩くのと同じロジックで再算出する。
  // 端末が heartbeat で自己申告してきた指紋と突き合わせ、古い内容で回っていないか見る。
  const expected = await resolvePlayerPlaylist(player, new Date());
  const settingChanges = await loadPlayerSettingChanges(player.id);
  const insertionOverride = parseInsertionOverride(player.adInsertionOverrideJson);
  const clientFingerprint = player.clientFingerprint;
  // 指紋未申告 = 旧バンドルのまま動いている端末 (判定不能)
  const clientReporting = clientFingerprint !== null && clientFingerprint !== '';
  const inSync = clientReporting && clientFingerprint === (expected?.fingerprint ?? null);
  // heartbeat は通っているのに config 取得だけ失敗し続けている状態を検出する
  const configLagMs =
    player.lastSeenAt && player.clientConfigOkAt
      ? player.lastSeenAt.getTime() - player.clientConfigOkAt.getTime()
      : null;

  // ── 画面設定と、端末が申告した実際の画面の突き合わせ ──
  const display = parseDisplayConfig(player.displayJson);
  const clientState = parseClientState(player.clientStateJson);
  const reportedScreen: ReportedScreen | null = clientState?.screen
    ? {
        w: Math.round(clientState.screen.w * (clientState.dpr ?? 1)),
        h: Math.round(clientState.screen.h * (clientState.dpr ?? 1)),
        dpr: clientState.dpr ?? null,
        applied: clientState.displayApplied ?? null,
      }
    : null;
  const displayWarnings: string[] = [];
  if (display.configured && reportedScreen) {
    // CSS で 90/270° 回すときは、端末の画面 (横) を回した後の形が面になる
    const sideways = display.rotateBy === 'CSS' && (display.rotation === 90 || display.rotation === 270);
    const expected = orientationOfRatio(sideways ? 1 / aspectRatio(display.aspect) : aspectRatio(display.aspect));
    const actual = orientationOfRatio(reportedScreen.w / reportedScreen.h);
    if (reportedScreen.applied === 'APP_UNSUPPORTED' && display.rotation !== 0) {
      displayWarnings.push(
        '端末のアプリが古く、管理画面から向きを変えられません。APK を更新するか、「プレイヤー画面ごと回す」を選んでください。',
      );
    } else if (expected !== 'SQUARE' && actual !== 'SQUARE' && expected !== actual) {
      displayWarnings.push(
        `設定 (${display.aspect}) と端末の実際の画面 (${reportedScreen.w}×${reportedScreen.h}) の縦横が違います。保存直後なら反映を待ってから確認してください。`,
      );
    }
  }

  const liveStatus = deriveStatus(player.lastSeenAt);
  const playingFor =
    player.currentAdStartedAt && liveStatus === 'ONLINE'
      ? Math.max(0, Math.floor((Date.now() - player.currentAdStartedAt.getTime()) / 1000))
      : null;

  const schedule = parseSchedule(player.activeScheduleJson);
  const awake = isWithinSchedule(schedule);
  const playlistSlots = parsePlaylistSlots(player.playlistSlotsJson);
  const activeSlot = currentSlot(playlistSlots);
  const activeSlotPlaylistName = activeSlot
    ? playlists.find((p) => p.id === activeSlot.playlistId)?.name ?? '(削除済み)'
    : null;

  // 直近のコマンド履歴 (5 件)。リモート操作セクションは店舗管理者には出さないので取得もしない
  const recentCommands = editor
    ? []
    : await prisma.playerCommand.findMany({
        where: { playerId: player.id },
        orderBy: { issuedAt: 'desc' },
        take: 5,
      });

  const wbgtConfig = parseWbgtConfig(player.wbgtConfigJson);
  // WBGT セクションを表示するか (店舗管理者は端末ごとのフラグで出し分け)
  const showWbgt = !editor || player.storeWbgtEnabled;
  // 選択候補となる観測点 (全件をクライアントに渡してフィルタする)。表示時のみ取得。
  const wbgtSpots = showWbgt
    ? await prisma.wbgtSpot.findMany({
        select: {
          wbgtNo: true,
          prefectureName: true,
          subregionName: true,
          spotName: true,
          source: true,
        },
        orderBy: [{ prefectureName: 'asc' }, { subregionName: 'asc' }, { spotName: 'asc' }],
      })
    : [];
  // 東京都の取得元 (環境省 / 東京暑さマップ)。観測点プルダウンとプレビューの出典表記に効く。
  const tokyoWbgtSource = showWbgt ? await getTokyoWbgtSource() : 'MOE';
  // 担当者プルダウン用の候補 (グローバル管理者のみ表示)
  const globalAdmin = user.role === 'ADMIN';
  // 制限モードの施設 (lib/facility-restriction.ts)。端末の設定は MatchUp だけが変えるので、施設側には見せない
  const restricted = !globalAdmin && (await isPlayerRestricted(player.id));
  const pendingScheduleRequest = restricted
    ? await prisma.scheduleChangeRequest.findFirst({
        where: { playerId: player.id, status: 'PENDING' },
        orderBy: { createdAt: 'desc' },
        select: { id: true, createdAt: true },
      })
    : null;
  const assignableAdmins = globalAdmin ? await listAssignableAdmins() : [];
  // 店舗管理者の割当 (グローバル管理者のみ編集可能)
  const allEditors = globalAdmin
    ? await prisma.user.findMany({
        where: { role: 'EDITOR' },
        select: {
          id: true,
          email: true,
          editorAssignments: { where: { playerId: id }, select: { playerId: true } },
        },
        orderBy: { email: 'asc' },
      })
    : [];
  // 現在の表示プレビュー用 (選択中の都道府県/観測点の最新 WBGT)。
  // 端末に実際に配る値と同じ計算を通す (lib/wbgt-resolve.ts)。
  const wbgtPreview =
    showWbgt && wbgtConfig.prefecture
      ? await resolveWbgt(wbgtConfig, tokyoWbgtSource)
      : null;
  // エリア入力の autocomplete 候補 (設置情報セクションは店舗管理者には出さないので取得もしない)
  const existingAreas = editor
    ? []
    : await prisma.player.findMany({
        where: {
          ...(user.role === 'ADMIN' ? {} : { createdById: user.id }),
          area: { not: null },
        },
        select: { area: true },
        distinct: ['area'],
        orderBy: { area: 'asc' },
      });
  const areaOptions = existingAreas
    .map((p) => p.area)
    .filter((a): a is string => a !== null);

  const isAlwaysOn = isEmptySchedule(schedule);
  const perDay = scheduleToPerDay(schedule);
  const dayLabels = ['日', '月', '火', '水', '木', '金', '土'];

  // 配信内容プレビューに重ねる WBGT オーバーレイ (WBGT が ON のときのみ)。
  // 実測値があればそれを、無ければ数値なし (「—」) で位置と見た目だけ表示する。
  const wbgtSpotName = wbgtPreview?.spotName ?? null;
  const wbgtOverlay: WbgtPreviewOverlay | null =
    showWbgt && wbgtConfig.enabled && wbgtConfig.prefecture
      ? {
          prefecture: wbgtConfig.prefecture,
          spotName: wbgtSpotName,
          // 実測値が無いときは数値を出さない (以前は見本の 28.5℃ 厳重警戒を出していた)
          wbgtC: wbgtPreview?.wbgtC ?? null,
          level: (wbgtPreview?.level ?? 1) as 1 | 2 | 3 | 4 | 5,
          levelLabel: wbgtPreview?.levelLabel ?? 'データなし',
          creditText:
            wbgtPreview?.creditText ??
            WBGT_SOURCE_META[sourceForPrefecture(wbgtConfig.prefecture, tokyoWbgtSource)].credit,
          showSpotName: wbgtConfig.showSpotName,
          showLevelLabel: wbgtConfig.showLevelLabel,
          showCredit: wbgtConfig.showCredit,
          position: wbgtConfig.position,
          scale: resolveScale(wbgtConfig),
        }
      : null;

  return (
    <div className="max-w-3xl space-y-6">
      <AutoRefresh intervalMs={30_000} />

      <div>
        <Link href="/admin/players" className="text-sm text-neutral-600 hover:underline">
          ← 端末一覧
        </Link>
        <h1 className="mt-2 text-2xl font-bold">{player.name}</h1>
        <p className="mt-1 text-sm text-neutral-600">
          {player.location ?? '設置場所未設定'}
          {player.area ? ` · ${player.area}` : ''} · {player.type} · ティア{' '}
          {player.tier.replace('TIER_', '')}
        </p>
      </div>

      {apiKey && <ApiKeyReveal apiKey={apiKey} playerId={player.id} />}

      <section className="rounded-lg border border-neutral-200 bg-white p-6">
        <h2 className="text-lg font-semibold">リアルタイム状態</h2>
        <p className="mt-1 text-xs text-neutral-500">30秒ごとに自動更新</p>
        <dl className="mt-4 grid grid-cols-[8rem_1fr] gap-y-2 text-sm">
          <dt className="text-neutral-500">接続</dt>
          <dd>
            <span
              className={`rounded px-2 py-0.5 text-xs ${
                liveStatus === 'ONLINE'
                  ? 'bg-emerald-100 text-emerald-700'
                  : 'bg-neutral-100 text-neutral-700'
              }`}
            >
              {liveStatus}
            </span>
            <span className="ml-2 text-xs text-neutral-500">
              ({formatLastSeen(player.lastSeenAt)})
            </span>
          </dd>
          <dt className="text-neutral-500">営業</dt>
          <dd>
            <span
              className={`rounded px-2 py-0.5 text-xs ${
                awake
                  ? 'bg-emerald-100 text-emerald-700'
                  : 'bg-amber-100 text-amber-700'
              }`}
            >
              {awake ? '稼働中' : '休止中'}
            </span>
            <span className="ml-2 text-xs text-neutral-500">{describeSchedule(schedule)}</span>
          </dd>
          <dt className="text-neutral-500">時間帯スロット</dt>
          <dd>
            {activeSlot ? (
              <>
                <span className="font-medium">{activeSlotPlaylistName}</span>
                <span className="ml-2 text-xs text-neutral-500">
                  ({describeSlot(activeSlot)})
                </span>
              </>
            ) : playlistSlots.length === 0 ? (
              <span className="text-neutral-400">未設定 (デフォルト割当を使用)</span>
            ) : (
              <span className="text-neutral-400">マッチなし (デフォルト割当にフォールバック)</span>
            )}
          </dd>
          <dt className="text-neutral-500">再生中</dt>
          <dd>
            {liveStatus === 'ONLINE' && awake && player.currentAd ? (
              <>
                <span className="font-medium">{player.currentAd.title}</span>
                {playingFor !== null && (
                  <span className="ml-2 text-xs text-neutral-500">({playingFor}秒経過)</span>
                )}
              </>
            ) : (
              <span className="text-neutral-400">—</span>
            )}
          </dd>
          {player.lastError && (
            <>
              <dt className="text-neutral-500">直近エラー</dt>
              <dd className="text-brand-700">{player.lastError}</dd>
            </>
          )}
        </dl>

        {player.lastScreenshotAt && (
          <Link
            href={`/admin/players/${player.id}/screen`}
            className="mt-4 block overflow-hidden rounded-md border border-neutral-200 hover:opacity-80"
            title="クリックで画面表示ページへ"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/api/admin/screenshot/${player.id}?cb=${Date.now()}`}
              alt="Player screen thumbnail"
              className="w-full bg-neutral-950"
            />
          </Link>
        )}
      </section>

      {/* この端末の配信内容:
          - 店舗管理者 (EDITOR): 常にここで編集 (無ければ作成ボタン)
          - LOCAL_ADMIN / ADMIN: 割当が端末専用リスト (クイック公開) のときのみ表示 */}
      {(editor || showDeviceContentEditor) && (
        <section className="rounded-lg border border-neutral-200 bg-white p-6">
          <h2 className="text-lg font-semibold">この端末の配信内容</h2>
          <p className="mt-1 text-sm text-neutral-600">
            この端末で再生する素材の追加・削除・並べ替えができます。
            {editor
              ? '新しい素材は「アセット」画面からアップロードしてください。'
              : 'ダッシュボードのクイック公開で追加した素材もここに入ります。'}
          </p>
          {player.assignedPlaylistId && storeEditorData ? (
            <div className="mt-4">
              <PlaylistEditor
                playlistId={player.assignedPlaylistId}
                initialItems={storeEditorData.initialItems}
                availableAssets={storeEditorData.availableAssets}
                layout="stacked"
                wbgtOverlay={wbgtOverlay}
                restricted={restricted}
              />
            </div>
          ) : (
            <div className="mt-4 rounded-md border border-dashed border-neutral-300 p-8 text-center">
              <p className="text-sm text-neutral-500">
                この端末にはまだ配信内容がありません。
              </p>
              <form action={createStorePlaylist.bind(null, player.id)} className="mt-4">
                <SubmitButton pendingText="作成中…">配信リストを作成</SubmitButton>
              </form>
            </div>
          )}
        </section>
      )}

      {/* 設置情報 (LOCAL_ADMIN+ が編集可。店舗管理者は閲覧専用なので表示しない) */}
      {!editor && (
        <section className="rounded-lg border border-neutral-200 bg-white p-6">
          <h2 className="text-lg font-semibold">設置情報</h2>
          <p className="mt-1 text-sm text-neutral-600">
            端末名・設置場所 (例: 「渋谷店 入口」)・エリア (例: 「東京」) を編集できます。
            エリアはダッシュボードの公開先絞り込みに使われます。
          </p>
          <form
            action={updatePlayerInfo.bind(null, player.id)}
            className="mt-4 grid gap-4 sm:grid-cols-2"
          >
            <label className="block">
              <span className="text-sm font-medium">端末名</span>
              <input
                type="text"
                name="name"
                required
                maxLength={100}
                defaultValue={player.name}
                className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="block">
              <span className="text-sm font-medium">設置場所</span>
              <input
                type="text"
                name="location"
                maxLength={200}
                defaultValue={player.location ?? ''}
                placeholder="例: 渋谷店 入口"
                className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="block sm:col-span-2">
              <span className="text-sm font-medium">エリア</span>
              <input
                type="text"
                name="area"
                maxLength={100}
                defaultValue={player.area ?? ''}
                placeholder="例: 東京"
                list={`area-suggestions-${player.id}`}
                className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
              />
              <datalist id={`area-suggestions-${player.id}`}>
                {areaOptions.map((a) => (
                  <option key={a} value={a} />
                ))}
              </datalist>
              <span className="mt-1 block text-xs text-neutral-500">
                既存エリアから選ぶか、新しい名前を入力してください。
              </span>
            </label>
            <div className="sm:col-span-2">
              <SubmitButton pendingText="保存中…">保存</SubmitButton>
            </div>
          </form>
        </section>
      )}

      {restricted && (
        <section className="rounded-lg border border-neutral-200 bg-neutral-50 p-6">
          <h2 className="text-lg font-semibold">MatchUp が設定する項目</h2>
          <p className="mt-1 text-sm text-neutral-600">
            画面の向き・比率、営業時間、流すプレイリストの割当は MatchUp が設定します。
            変更が必要なときは MatchUp サポートにご連絡ください。
          </p>
        </section>
      )}

      {/* 運用設定 (モード/スロット/割当) は店舗管理者と制限モードの施設には見せない */}
      {!editor && !restricted && (<>
      <section className="rounded-lg border border-neutral-200 bg-white p-6">
        <h2 className="text-lg font-semibold">画面設定</h2>
        <p className="mt-1 text-sm text-neutral-600">
          この端末の画面の形 (比率・縦横) と設置の回転、素材の既定のはめ方を決めます。素材ごとの切り取りはアセットの「はめ方」で設定できます。
        </p>
        <DisplaySettingsForm
          playerId={player.id}
          display={display}
          reported={reportedScreen}
          warnings={displayWarnings}
        />
      </section>

      <section className="rounded-lg border border-neutral-200 bg-white p-6">
        <h2 className="text-lg font-semibold">配信モード</h2>
        <p className="mt-1 text-sm text-neutral-600">
          PLAYLIST = 順次再生 / DYNAMIC = ルールエンジンによる動的選択 (Phase 4 でカメラと連動)
        </p>
        <form action={updatePlayerMode.bind(null, player.id)} className="mt-4 flex items-center gap-3">
          <select
            name="mode"
            // key を server state に紐づけて save 後に <select> を remount。
            // uncontrolled <select> の defaultValue は初回 mount 時のみ反映されるため、
            // これが無いと「DBには保存されてるが UI が反映されない」状態になる。
            key={`mode-${player.mode}`}
            defaultValue={player.mode}
            className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
          >
            <option value="PLAYLIST">PLAYLIST (プレイリスト型)</option>
            <option value="DYNAMIC">DYNAMIC (動的型)</option>
          </select>
          <SubmitButton pendingText="更新中…">更新</SubmitButton>
        </form>
      </section>

      <section className="rounded-lg border border-neutral-200 bg-white p-6">
        <h2 className="text-lg font-semibold">時間帯別プレイリスト</h2>
        <p className="mt-1 text-sm text-neutral-600">
          時間帯ごとに別のプレイリストを再生できます (例: 朝/昼/夜)。
          現在時刻にマッチする行が優先され、どれにもマッチしない時は下の「割当 (デフォルト)」が再生されます。
        </p>
        <div className="mt-4">
          <PlaylistSlotsEditor
            playerId={player.id}
            initialSlots={playlistSlots}
            playlists={playlists.map((p) => ({ id: p.id, name: p.name }))}
          />
        </div>
      </section>

      <section className="rounded-lg border border-neutral-200 bg-white p-6">
        <h2 className="text-lg font-semibold">割当 (デフォルト)</h2>
        <p className="mt-1 text-sm text-neutral-600">
          PLAYLIST モード時はプレイリスト、DYNAMIC モード時はルールセットが使われます
          (両方同時に割り当てておいてもOK)。時間帯スロットでマッチしない時のフォールバックです。
        </p>
        {/* スロットが勝っているときに黙って無視されると、ここを直しても端末が変わらない。
            設定を触る場所にも必ず出す。 */}
        {expected?.fromSlot && (
          <p className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
            現在は<strong>時間帯スロットが優先</strong>されていて、この割当は使われていません。
            端末は「{expected.playlistName}」を再生中です。上の「時間帯別プレイリスト」を確認してください。
          </p>
        )}
        <form action={updatePlayerAssignment.bind(null, player.id)} className="mt-4 space-y-3">
          <label className="block">
            <span className="text-sm font-medium">プレイリスト (PLAYLIST モード用)</span>
            <select
              name="playlistId"
              key={`playlist-${player.assignedPlaylistId ?? 'none'}`}
              defaultValue={player.assignedPlaylistId ?? ''}
              className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
            >
              <option value="">— 未割当 —</option>
              {/* 端末専用リスト割当中はそれを選択肢として残す (他端末のものは選べない) */}
              {player.assignedPlaylist?.deviceLocal && (
                <option value={player.assignedPlaylistId!}>
                  この端末の配信内容 (クイック公開)
                </option>
              )}
              {playlists.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            {player.assignedPlaylist?.deviceLocal && (
              <span className="mt-1 block text-xs text-neutral-500">
                現在はクイック公開の端末専用リストを再生中です。手動プレイリストに切り替えると、クイック公開の内容は再生されなくなります。
              </span>
            )}
          </label>
          <label className="block">
            <span className="text-sm font-medium">ルールセット (DYNAMIC モード用)</span>
            <select
              name="rulesetId"
              key={`ruleset-${player.assignedRulesetId ?? 'none'}`}
              defaultValue={player.assignedRulesetId ?? ''}
              className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
            >
              <option value="">— 未割当 —</option>
              {rulesets.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          <SubmitButton pendingText="保存中…">割当を保存</SubmitButton>
        </form>
      </section>
      </>)}

      {/* WBGT: 店舗管理者には端末ごとのフラグ (storeWbgtEnabled) が ON のときのみ表示 */}
      {showWbgt && (
      <section className="rounded-lg border border-neutral-200 bg-white p-6">
        <h2 className="text-lg font-semibold">熱中症指数 (WBGT) オーバーレイ</h2>
        <p className="mt-1 text-sm text-neutral-600">
          環境省「熱中症予防情報サイト」の暑さ指数を画面隅に常時表示します。
          データは 30 分間隔で取り込み。表示時はクレジット (「データ提供: 環境省 熱中症予防情報サイト」) も自動的に下部に表示されます。
        </p>
        {globalAdmin && (
          <form
            action={updateStoreWbgtEnabled.bind(null, player.id)}
            className="mt-3 flex items-center justify-between gap-3 rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2"
          >
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="storeWbgtEnabled"
                key={`store-wbgt-${player.storeWbgtEnabled}`}
                defaultChecked={player.storeWbgtEnabled}
                className="h-4 w-4 rounded border-neutral-300"
              />
              店舗管理者にこの設定を表示・編集させる
            </label>
            <SubmitButton variant="secondary" pendingText="更新中…">更新</SubmitButton>
          </form>
        )}
        {restricted ? (
          <form action={updatePlayerWbgtConfig.bind(null, player.id)} className="mt-4 space-y-3">
            <p className="text-sm text-neutral-600">
              暑さ指数が「警戒」以上のときだけ、画面の右上に表示します。地点は MatchUp が登録します。
            </p>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="enabled"
                key={`wbgt-enabled-${wbgtConfig.enabled}`}
                defaultChecked={wbgtConfig.enabled}
                className="h-4 w-4 rounded border-neutral-300"
              />
              この端末で表示する
            </label>
            <SubmitButton pendingText="保存中…">保存</SubmitButton>
          </form>
        ) : (
        <div className="mt-4">
          <WbgtConfigForm
            // 保存後に key を変えて remount → 新しい initial 値を反映
            key={`wbgt-form-${wbgtConfig.enabled}-${wbgtConfig.prefecture ?? 'none'}-${wbgtConfig.spotCode ?? 'pref'}-${wbgtConfig.spotCodeJwa ?? 'pref'}-${tokyoWbgtSource}-${wbgtConfig.mode}-${wbgtConfig.position}-${wbgtConfig.size}-${wbgtConfig.sizeScale}-${wbgtConfig.showSpotName}-${wbgtConfig.showLevelLabel}-${wbgtConfig.showCredit}`}
            formAction={updatePlayerWbgtConfig.bind(null, player.id)}
            prefectures={PREFECTURES}
            initialEnabled={wbgtConfig.enabled}
            initialPrefecture={wbgtConfig.prefecture ?? null}
            initialSpotCode={wbgtConfig.spotCode ?? null}
            initialSpotCodeJwa={wbgtConfig.spotCodeJwa ?? null}
            initialPosition={wbgtConfig.position}
            initialSize={wbgtConfig.size}
            initialSizeScale={wbgtConfig.sizeScale}
            initialShowSpotName={wbgtConfig.showSpotName}
            initialShowLevelLabel={wbgtConfig.showLevelLabel}
            initialShowCredit={wbgtConfig.showCredit}
            initialMode={wbgtConfig.mode}
            initialBetweenAdsSec={wbgtConfig.betweenAdsSec}
            initialIntervalMinutes={wbgtConfig.intervalMinutes}
            initialIntervalShowSec={wbgtConfig.intervalShowSec}
            initialAlertThreshold={wbgtConfig.alertThreshold}
            allSpots={wbgtSpots}
            tokyoSource={tokyoWbgtSource}
            sourceLabels={{
              MOE: WBGT_SOURCE_META.MOE.label,
              JWA_TOKYO: WBGT_SOURCE_META.JWA_TOKYO.label,
            }}
            previewWbgtC={wbgtPreview?.wbgtC}
            previewLevel={wbgtPreview ? (wbgtPreview.level as 1 | 2 | 3 | 4 | 5) : undefined}
            previewLevelLabel={wbgtPreview?.levelLabel}
            previewSlot={
              wbgtPreview && wbgtConfig.prefecture ? (
                <div className="rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm">
                  <span className="font-medium">{wbgtPreview.label}</span> の最新値: {' '}
                  <span className="font-mono">{wbgtPreview.wbgtC.toFixed(1)}℃</span> · {' '}
                  <span>{wbgtPreview.levelLabel}</span>
                  <span className="ml-2 text-xs text-neutral-500">
                    ({wbgtPreview.measuredAt.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })})
                  </span>
                </div>
              ) : null
            }
          />
        </div>
        )}
      </section>
      )}

      {!editor && (<>
      <section id="schedule" className="rounded-lg border border-neutral-200 bg-white p-6">
        <h2 className="text-lg font-semibold">営業スケジュール</h2>
        {okMsg && <p className="mt-2 rounded bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{okMsg}</p>}
        {errorMsg && <p className="mt-2 rounded bg-red-50 px-3 py-2 text-sm text-red-800">{errorMsg}</p>}
        {restricted ? (
          <p className="mt-1 text-sm text-neutral-600">
            営業時間は MatchUp が設定します。変えたいときは、下で変更後の時間を入れて依頼してください。
            MatchUp が確認して反映します。営業時間の外は画面が消えます。
          </p>
        ) : (
        <p className="mt-1 text-sm text-neutral-600">
          曜日ごとに稼働する時間帯を分単位で指定します。チェックを外した曜日は終日休止。
          範囲外は端末側で黒画面に切替 (= 休止)。時間は JST、終了時刻は含まれません
          (例: 21:45 = 21:44:59 まで)。終了を 00:00 にすると深夜 0 時 (24:00) までです。
        </p>
        )}
        {restricted && pendingScheduleRequest && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <span>
              {pendingScheduleRequest.createdAt.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })} に出した変更依頼を
              MatchUp が確認中です
            </span>
            <form action={cancelPlayerScheduleRequest.bind(null, player.id, pendingScheduleRequest.id)}>
              <SubmitButton variant="secondary" pendingText="取り下げ中…">依頼を取り下げる</SubmitButton>
            </form>
          </div>
        )}
        <form
          action={(restricted ? requestPlayerScheduleChange : updatePlayerSchedule).bind(null, player.id)}
          className="mt-4 space-y-4"
        >
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              name="alwaysOn"
              key={`alwaysOn-${isAlwaysOn}`}
              defaultChecked={isAlwaysOn}
              className="h-4 w-4 rounded border-neutral-300"
            />
            <span className="text-sm font-medium">常時稼働 (休止しない)</span>
          </label>
          <div className="rounded-md border border-neutral-200 bg-neutral-50 p-4">
            <div className="space-y-2">
              {dayLabels.map((label, i) => {
                const d = perDay[i]!;
                return (
                  <div key={i} className="flex flex-wrap items-center gap-2 text-sm">
                    <label className="flex w-16 items-center gap-2">
                      <input
                        type="checkbox"
                        name="dayActive"
                        value={i}
                        key={`da-${i}-${d.active}`}
                        defaultChecked={d.active}
                        className="h-4 w-4 rounded border-neutral-300"
                      />
                      <span className={`font-medium ${i === 0 ? 'text-brand-700' : i === 6 ? 'text-blue-700' : ''}`}>
                        {label}
                      </span>
                    </label>
                    <input
                      type="time"
                      name={`from-${i}`}
                      key={`from-${i}-${d.fromHour}-${d.fromMinute}`}
                      defaultValue={formatTimeValue(d.fromHour, d.fromMinute)}
                      className="rounded border border-neutral-300 px-2 py-1"
                    />
                    <span>〜</span>
                    <input
                      type="time"
                      name={`to-${i}`}
                      key={`to-${i}-${d.toHour}-${d.toMinute}`}
                      defaultValue={formatTimeValue(d.toHour, d.toMinute)}
                      className="rounded border border-neutral-300 px-2 py-1"
                    />
                  </div>
                );
              })}
            </div>
            <p className="mt-3 text-xs text-neutral-500">
              ※ 開始 &gt; 終了 なら翌日まで稼働 (例 22:00〜06:00 = 翌朝6時まで)。「常時稼働」がオンのときは下の設定より優先されます。
            </p>
          </div>
          {restricted && (
            <label className="block">
              <span className="text-sm font-medium">MatchUp へのひとこと (任意)</span>
              <textarea
                name="note"
                rows={2}
                maxLength={500}
                placeholder="例: 12 月から平日の閉店が 21:00 になります"
                className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
              />
            </label>
          )}
          <SubmitButton pendingText="保存中…">
            {restricted ? 'この内容で変更を依頼する' : 'スケジュールを保存'}
          </SubmitButton>
        </form>
        {globalAdmin && (
          <form
            action={updatePlayerDownAlertExcluded.bind(null, player.id)}
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2"
          >
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="downAlertExcluded"
                key={`down-alert-excluded-${player.downAlertExcluded}`}
                defaultChecked={player.downAlertExcluded}
                className="h-4 w-4 rounded border-neutral-300"
              />
              この端末は停止通知メールを送らない (撤去済み・長期休止中など)
            </label>
            <SubmitButton variant="secondary" pendingText="更新中…">更新</SubmitButton>
          </form>
        )}
      </section>

      {/* 「配信したつもりの内容」と「端末が実際に握っている内容」を並べる。
          これが無かったせいで、端末が古い config のまま回り続けても検知できなかった。 */}
      {/* 同期状態は技術的な内容なので、制限モードの施設には見せない (直すのは MatchUp) */}
      {!restricted && (
      <section className="rounded-lg border border-neutral-200 bg-white p-6">
        <h2 className="text-lg font-semibold">配信の同期状態</h2>
        <p className="mt-1 text-sm text-neutral-600">
          サーバが今この端末に配信する内容と、端末が heartbeat で自己申告してきた内容の突き合わせです。
        </p>

        <div className="mt-4 grid gap-3 md:grid-cols-2">
          <div className="rounded-md border border-neutral-200 bg-neutral-50 p-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
              サーバが配信する内容
            </h3>
            {expected ? (
              <dl className="mt-2 space-y-1 text-sm">
                <div className="flex justify-between gap-2">
                  <dt className="text-neutral-600">リスト</dt>
                  <dd className="text-right font-medium">
                    {expected.deviceLocal ? 'この端末の配信内容' : expected.playlistName}
                    {expected.fromSlot && (
                      <span className="ml-1 text-xs text-amber-700">(時間帯スロット)</span>
                    )}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-neutral-600">素材数</dt>
                  <dd>{expected.items.length} 件</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-neutral-600">運営広告</dt>
                  <dd className="text-right">
                    {expected.insertion.active ? (
                      <>
                        うち {expected.insertion.insertedCount} 件
                        <span className="block text-xs text-neutral-500">
                          {describeFrequency(expected.insertion)}
                        </span>
                      </>
                    ) : (
                      <span className="text-neutral-500">なし</span>
                    )}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-neutral-600">指紋</dt>
                  <dd className="font-mono text-xs">{expected.fingerprint}</dd>
                </div>
              </dl>
            ) : (
              <p className="mt-2 text-sm text-neutral-500">未割当 (配信内容なし)</p>
            )}
          </div>

          <div className="rounded-md border border-neutral-200 bg-neutral-50 p-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
              端末が再生している内容
            </h3>
            {clientReporting ? (
              <dl className="mt-2 space-y-1 text-sm">
                <div className="flex justify-between gap-2">
                  <dt className="text-neutral-600">素材数</dt>
                  <dd>{player.clientItemCount ?? '—'} 件</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-neutral-600">指紋</dt>
                  <dd className="font-mono text-xs">{clientFingerprint}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-neutral-600">最終 config 成功</dt>
                  <dd>
                    {player.clientConfigOkAt
                      ? player.clientConfigOkAt.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })
                      : '—'}
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="mt-2 text-sm text-neutral-500">
                未申告。端末が古いバンドルのまま動いています。「強制リセット」で新しい版に載せ替えてください。
              </p>
            )}
          </div>
        </div>

        {clientReporting && (
          <div
            className={
              'mt-3 rounded-md px-3 py-2 text-sm ' +
              (inSync ? 'bg-emerald-50 text-emerald-800' : 'bg-brand-50 text-brand-800')
            }
          >
            {inSync
              ? '一致 — 端末は最新の配信内容で再生しています。'
              : '不一致 — 端末は古い配信内容のまま再生しています。「強制リセット」で作り直してください。'}
          </div>
        )}

        {configLagMs !== null && configLagMs > 15 * 60 * 1000 && (
          <div className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
            heartbeat は届いているのに、config 取得は {Math.floor(configLagMs / 60000)} 分成功していません。
            端末は再生できていても、配信内容の更新を受け取れていない状態です。
          </div>
        )}

        {expected && expected.dropped.length > 0 && (
          <div className="mt-3 rounded-md border border-brand-200 bg-brand-50 p-3">
            <h3 className="text-sm font-semibold text-brand-900">
              配信できない素材 {expected.dropped.length} 件
            </h3>
            <p className="mt-1 text-xs text-brand-800">
              リストには入っていますが、ストレージに実体が無いため端末に送れていません。
              アップロードし直してください。
            </p>
            <ul className="mt-2 space-y-1">
              {expected.dropped.map((d) => (
                <li key={d.adId} className="text-xs text-brand-900">
                  <span className="font-medium">{d.adTitle}</span>{' '}
                  <span className="font-mono text-brand-700">{d.mediaPath}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {player.assignedPlaylist?.forkedFrom && (
          <p className="mt-3 text-xs text-neutral-500">
            この端末専用リストは「{player.assignedPlaylist.forkedFrom.name}」から分岐して作られました。
            分岐元を編集してもこの端末には反映されません。
          </p>
        )}

        {/* 「誰も設定した覚えがない」を追えるようにする。割当・スロット・モード・
            スケジュールはどれも端末の表示を変える操作なのに記録が無かった。 */}
        <div className="mt-5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
            設定変更履歴
          </h3>
          {settingChanges.length === 0 ? (
            <p className="mt-2 text-xs text-neutral-500">
              記録がありません (記録は 2026-07-30 の更新以降の変更のみ)。
            </p>
          ) : (
            <ul className="mt-2 divide-y divide-neutral-100 rounded-md border border-neutral-200 bg-neutral-50">
              {settingChanges.map((c) => (
                <li key={c.id} className="flex flex-wrap items-baseline gap-x-2 px-3 py-2 text-xs">
                  <span className="font-medium">{c.field}</span>
                  <span className="text-neutral-700">{c.summary}</span>
                  <span className="ml-auto text-neutral-500">
                    {c.by} ·{' '}
                    {new Date(c.at).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
      )}

      <section className="rounded-lg border border-neutral-200 bg-white p-6">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold">リモート操作</h2>
            <p className="mt-1 text-sm text-neutral-600">
              次回 heartbeat (最大 {Math.round(60)} 秒) で端末に到達して実行されます。
              {!restricted && (
                <>
                  詳細なデバッグは
                  <Link href={`/admin/players/${player.id}/console`} className="ml-1 text-brand-700 hover:underline">
                    JS コンソール
                  </Link>
                  、
                </>
              )}
              現在の画面は
              <Link href={`/admin/players/${player.id}/screen`} className="ml-1 text-brand-700 hover:underline">
                画面表示
              </Link>
              から。
            </p>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2 md:grid-cols-4">
          <CommandButton playerId={player.id} type="RELOAD" label="再読込" desc="WebView 全体をリロード" />
          {/* 制限モードの施設が使えるのは再読込だけ。ほかは MatchUp が行う */}
          {!restricted && (
            <>
              <CommandButton playerId={player.id} type="FORCE_CONFIG_REFRESH" label="設定再取得" desc="config を即時更新" />
              <CommandButton playerId={player.id} type="RESET_PLAYBACK" label="再生リセット" desc="プレイリストの先頭から再開" />
              <CommandButton playerId={player.id} type="CLEAR_CACHE" label="キャッシュクリア" desc="素材キャッシュを削除して再起動" />
            </>
          )}
        </div>
        {!restricted && (
        <div className="mt-4 rounded-md border border-amber-300 bg-amber-50 p-3">
          <h3 className="text-sm font-semibold text-amber-900">強制リセット</h3>
          <p className="mt-1 text-xs text-amber-800">
            「再読込」を押しても古いプレイリストが回り続ける端末向け。WebView の
            HTTP キャッシュを迂回して、新しい URL で起動し直します。実行から約 5 秒後に画面が一瞬暗転します。
          </p>
          <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
            <HardResetButton
              playerId={player.id}
              mode="reload"
              label="強制リセット"
              desc="キャッシュを迂回して再起動 (素材は保持)"
            />
            <HardResetButton
              playerId={player.id}
              mode="reload_with_media"
              label="素材ごと再取得"
              desc="全素材を落とし直す。回線が細いと復帰に時間がかかります"
            />
          </div>
        </div>
        )}
        {recentCommands.length > 0 && (
          <div className="mt-5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">直近 5 件</h3>
            <ul className="mt-2 divide-y divide-neutral-100 rounded-md border border-neutral-200 bg-neutral-50">
              {recentCommands.map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                  <span className="font-mono">{c.type}</span>
                  <span className="flex-1 truncate text-neutral-500">
                    {c.issuedByEmail ?? 'system'} ·{' '}
                    {new Date(c.issuedAt).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })}
                  </span>
                  <span
                    className={
                      'rounded px-2 py-0.5 ' +
                      (c.status === 'DONE'
                        ? 'bg-emerald-100 text-emerald-700'
                        : c.status === 'FAILED'
                          ? 'bg-brand-100 text-brand-700'
                          : c.status === 'EXPIRED'
                            ? 'bg-neutral-200 text-neutral-600'
                            : 'bg-amber-100 text-amber-700')
                    }
                  >
                    {c.status}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
      </>)}

      {/* 運営広告の挿入: この端末だけの除外と頻度上書き (グローバル管理者のみ) */}
      {globalAdmin && (
        <section className="rounded-lg border border-neutral-200 bg-white p-6">
          <h2 className="text-lg font-semibold">運営広告の挿入</h2>
          <p className="mt-1 text-sm text-neutral-600">
            配信内容の合間に運営側の広告を差し込みます。全体の頻度と広告の中身は
            <Link href="/admin/ad-insertion" className="underline">
              広告挿入
            </Link>
            で設定します。
          </p>
          <p className="mt-3 rounded-md bg-neutral-50 px-3 py-2 text-sm">
            現在:{' '}
            {!expected ? (
              <span className="text-neutral-500">配信内容が未割当</span>
            ) : expected.insertion.active ? (
              <>
                <span className="font-medium">{describeFrequency(expected.insertion)}</span>
                <span className="ml-1 text-xs text-neutral-500">
                  ({INSERTION_SOURCE_LABEL[expected.insertion.source]} · 広告{' '}
                  {expected.insertion.poolSize} 種類)
                </span>
              </>
            ) : (
              <>
                <span className="font-medium">挿入しない</span>
                <span className="ml-1 text-xs text-neutral-500">
                  ({INSERTION_OFF_LABEL[expected.insertion.reason]})
                </span>
              </>
            )}
          </p>
          <form
            action={updatePlayerAdInsertion.bind(null, player.id)}
            key={`adins-${player.adInsertionExcluded}-${JSON.stringify(insertionOverride)}`}
            className="mt-4 space-y-4"
          >
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="excluded"
                defaultChecked={player.adInsertionExcluded}
                className="h-4 w-4"
              />
              この端末には広告を挿入しない
            </label>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              頻度の個別設定: コンテンツ
              <input
                type="number"
                name="everyN"
                min={1}
                max={50}
                placeholder="—"
                defaultValue={insertionOverride.everyN ?? ''}
                className="w-20 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
              />
              本ごとに、広告を
              <input
                type="number"
                name="adsPerBreak"
                min={1}
                max={5}
                placeholder="—"
                defaultValue={insertionOverride.adsPerBreak ?? ''}
                className="w-16 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
              />
              本
            </div>
            <p className="text-xs text-neutral-500">
              空欄なら全体ルールに従います。個別設定は時間帯ルールより優先されます。
              スクール・店舗単位でまとめて外す場合は「広告挿入」ページの契約設定を使ってください。
            </p>
            <SubmitButton pendingText="更新中…">更新</SubmitButton>
          </form>
        </section>
      )}

      {/* 担当ローカル管理者 (グローバル管理者のみ操作可能) */}
      {globalAdmin && (
        <section className="rounded-lg border border-neutral-200 bg-white p-6">
          <h2 className="text-lg font-semibold">担当者</h2>
          <p className="mt-1 text-sm text-neutral-600">
            ローカル管理者を割り当てると、その人の管理画面でこの端末が表示されるようになります。
          </p>
          <form
            action={assignPlayerOwner.bind(null, player.id)}
            className="mt-4 flex items-center gap-3"
          >
            <select
              name="ownerId"
              key={`owner-${player.createdById ?? 'none'}`}
              defaultValue={player.createdById ?? ''}
              className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
            >
              <option value="">— 未割当 (グローバル管理者のみが見える) —</option>
              {assignableAdmins.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.email} ({a.role === 'ADMIN' ? 'グローバル' : 'ローカル'})
                </option>
              ))}
            </select>
            <SubmitButton pendingText="更新中…">更新</SubmitButton>
          </form>
        </section>
      )}

      {/* この端末を担当する店舗管理者 (グローバル管理者のみ操作可能) */}
      {globalAdmin && (
        <section className="rounded-lg border border-neutral-200 bg-white p-6">
          <h2 className="text-lg font-semibold">店舗管理者</h2>
          <p className="mt-1 text-sm text-neutral-600">
            チェックした店舗管理者が、この端末のプレイリスト編集
            {player.storeWbgtEnabled ? '・熱中症設定' : ''} を行えるようになります。
            アカウントの新規作成は
            <Link href="/admin/team" className="ml-1 text-brand-700 hover:underline">
              チーム画面
            </Link>
            から。
          </p>
          {allEditors.length === 0 ? (
            <p className="mt-4 rounded-md border border-dashed border-neutral-300 p-6 text-center text-sm text-neutral-500">
              店舗管理者のアカウントがまだありません
            </p>
          ) : (
            <form action={updatePlayerEditors.bind(null, player.id)} className="mt-4 space-y-3">
              <ul className="max-h-56 space-y-1 overflow-y-auto rounded-md border border-neutral-200 bg-neutral-50 p-2">
                {allEditors.map((e) => (
                  <li key={e.id}>
                    <label className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-2 text-sm hover:bg-white">
                      <input
                        type="checkbox"
                        name="editorIds"
                        value={e.id}
                        key={`pe-${e.id}-${e.editorAssignments.length > 0}`}
                        defaultChecked={e.editorAssignments.length > 0}
                        className="h-4 w-4 rounded border-neutral-300"
                      />
                      <span className="truncate">{displayLoginName(e.email)}</span>
                    </label>
                  </li>
                ))}
              </ul>
              <SubmitButton pendingText="保存中…">担当を保存</SubmitButton>
            </form>
          )}
        </section>
      )}

      {/* APIキー再発行はグローバル管理者のみ */}
      {globalAdmin && (
        <section className="rounded-lg border border-neutral-200 bg-white p-6">
          <h2 className="text-lg font-semibold">端末のセットアップ (ペアリング)</h2>
          <p className="mt-1 text-sm text-neutral-600">
            端末のセットアップ画面に出ている 6 桁のコードを入れると、その端末がこの設定で動き出します。
            鍵は自動で再発行され、それまでこの端末として動いていた画面は切断されます。
          </p>
          <PairingForm playerId={player.id} />
          <p className="mt-5 text-sm text-neutral-600">
            現地と時間を合わせられないときは、8 桁のセットアップコードを発行して送ってください。
            現地が端末のセットアップ画面に入力した時点で鍵が再発行され、再生が始まります (24 時間有効・1 回限り)。
          </p>
          <SetupCodeIssuer playerId={player.id} />
          <UnknownKeys playerId={player.id} />
          <h2 className="mt-6 text-lg font-semibold">APIキー</h2>
          <p className="mt-1 text-sm text-neutral-600">
            鍵は発行時に1度だけ表示。紛失した場合は再発行してください (旧鍵は失効します)。
          </p>
          <form action={rotateApiKey.bind(null, player.id)} className="mt-4">
            <SubmitButton variant="secondary" pendingText="発行中…">APIキーを再発行</SubmitButton>
          </form>
        </section>
      )}

      {/* 端末削除はグローバル管理者のみ */}
      {globalAdmin && (
        <section className="rounded-lg border border-brand-200 bg-brand-50 p-6">
          <h2 className="text-lg font-semibold text-brand-900">端末を削除</h2>
          <p className="mt-1 text-sm text-brand-800">
            この操作は取り消せません。再生ログは保持されます。
          </p>
          <form action={deletePlayer.bind(null, player.id)} className="mt-4">
            <SubmitButton variant="danger" pendingText="削除中…">削除する</SubmitButton>
          </form>
        </section>
      )}
    </div>
  );
}

// <input type="time"> 用の "HH:MM"。DB 上の 24:00 (終端) は 00:00 として表示する
// (保存時に 00:00 → 24:00 へ戻される)。
function formatTimeValue(hour: number, minute: number): string {
  const h = hour === 24 ? 0 : hour;
  return `${String(h).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function CommandButton({
  playerId,
  type,
  label,
  desc,
}: {
  playerId: string;
  type: 'RELOAD' | 'FORCE_CONFIG_REFRESH' | 'CLEAR_CACHE' | 'RESET_PLAYBACK';
  label: string;
  desc: string;
}) {
  return (
    <form action={issueSimplePlayerCommand.bind(null, playerId)}>
      <input type="hidden" name="type" value={type} />
      <CommandSubmitButton label={label} desc={desc} />
    </form>
  );
}

// 中身固定の EVAL_JS を送る強制リセットボタン。新しい command type を足すと、
// 古い JS のまま動いている端末が unknown command type で FAILED にしてしまうため、
// 既存クライアントが解釈できる EVAL_JS に載せている (lib/player-hard-reset.ts)。
function HardResetButton({
  playerId,
  mode,
  label,
  desc,
}: {
  playerId: string;
  mode: 'reload' | 'reload_with_media';
  label: string;
  desc: string;
}) {
  return (
    <form action={issuePlayerHardReset.bind(null, playerId)}>
      <input type="hidden" name="mode" value={mode} />
      <CommandSubmitButton label={label} desc={desc} />
    </form>
  );
}

// CommandButton 専用の SubmitButton: ボタンの中に label + desc の2行を入れる + pending 表示
function CommandSubmitButton({ label, desc }: { label: string; desc: string }) {
  return (
    <SubmitButton
      variant="secondary"
      className="w-full justify-start text-left"
      title={desc}
      pendingText="送信中…"
    >
      <div className="flex w-full flex-col items-start">
        <span className="font-medium">{label}</span>
        <span className="mt-0.5 text-[10px] text-neutral-500">{desc}</span>
      </div>
    </SubmitButton>
  );
}

// 登録されていないキーで接続してきている端末 (直近 24 時間)。「APIキーが無効です」で止まった
// 端末を、現地の操作なしでこの端末として登録し直すためのもの。
async function UnknownKeys({ playerId }: { playerId: string }) {
  const rows = await listRecentUnknownKeys();
  if (rows.length === 0) return null;
  const fmt = (d: Date) => d.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' });
  return (
    <div className="mt-6 rounded-md border border-amber-300 bg-amber-50 p-4">
      <h3 className="font-semibold text-amber-900">登録されていないキーで接続している端末</h3>
      <p className="mt-1 text-sm text-amber-800">
        「APIキーが無効です」のまま止まっている端末です。この端末のものなら「この端末として登録」を押すと、
        端末が今持っているキーがそのまま有効になり、1 分ほどで再生に戻ります (この端末のそれまでのキーは失効します)。
        接続元の地域と機種で見分けてください。
      </p>
      <ul className="mt-3 space-y-2">
        {rows.map((r) => (
          <li
            key={r.keyHash}
            className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-200 bg-white p-3 text-sm"
          >
            <div className="min-w-0">
              <div>
                <span className="font-medium">{r.city ?? '地域不明'}</span>
                <span className="ml-2 text-neutral-500">{r.ip ?? ''}</span>
              </div>
              <div className="text-xs text-neutral-600">
                最終 {fmt(r.lastSeenAt)} / 初回 {fmt(r.firstSeenAt)} / {r.hits} 回
              </div>
              <div className="truncate text-xs text-neutral-500" title={r.userAgent ?? ''}>
                {r.userAgent ?? ''}
              </div>
              <div className="font-mono text-xs text-neutral-400">キー指紋 {r.keyHash.slice(0, 8)}</div>
            </div>
            <form action={adoptPlayerKey.bind(null, playerId, r.keyHash)}>
              <SubmitButton variant="secondary" pendingText="登録中…">
                この端末として登録
              </SubmitButton>
            </form>
          </li>
        ))}
      </ul>
    </div>
  );
}
