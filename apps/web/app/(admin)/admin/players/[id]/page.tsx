import { notFound } from 'next/navigation';
import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { deriveStatus, formatLastSeen } from '@/lib/player-status';
import { parseSchedule, isWithinSchedule, describeSchedule } from '@/lib/schedule';
import { parsePlaylistSlots, currentSlot, describeSlot } from '@/lib/playlist-slots';
import {
  PREFECTURES,
  PREFECTURE_TO_PREF_CDS,
  parseWbgtConfig,
  levelFromC,
  LEVEL_LABEL,
} from '@/lib/wbgt';
import { AutoRefresh } from '@/components/auto-refresh';
import {
  updatePlayerMode,
  rotateApiKey,
  deletePlayer,
  updatePlayerAssignment,
  updatePlayerSchedule,
  updatePlayerWbgtConfig,
} from '../actions';
import { ApiKeyReveal } from './api-key-reveal';
import { PlaylistSlotsEditor } from './playlist-slots-editor';
import { WbgtPrefSpotSelector } from './wbgt-selector';

export default async function PlayerDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ apiKey?: string }>;
}) {
  const { id } = await params;
  const { apiKey } = await searchParams;

  const [player, playlists, rulesets] = await Promise.all([
    prisma.player.findUnique({
      where: { id },
      include: {
        assignedPlaylist: true,
        assignedRuleset: true,
        currentAd: { select: { id: true, title: true } },
      },
    }),
    prisma.playlist.findMany({ orderBy: { name: 'asc' } }),
    prisma.ruleset.findMany({ orderBy: { name: 'asc' } }),
  ]);
  if (!player) notFound();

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

  const wbgtConfig = parseWbgtConfig(player.wbgtConfigJson);
  // 選択候補となる観測点 (全件をクライアントに渡してフィルタする)。
  const wbgtSpots = await prisma.wbgtSpot.findMany({
    select: { wbgtNo: true, prefectureName: true, subregionName: true, spotName: true },
    orderBy: [{ prefectureName: 'asc' }, { subregionName: 'asc' }, { spotName: 'asc' }],
  });
  // 現在の表示プレビュー用 (選択中の都道府県/観測点の最新 WBGT)。
  let wbgtPreview: { wbgtC: number; level: number; measuredAt: Date; label: string } | null = null;
  if (wbgtConfig.prefecture) {
    const cutoff = new Date(Date.now() - 3 * 60 * 60 * 1000);
    if (wbgtConfig.spotCode) {
      const sample = await prisma.wbgtSample.findFirst({
        where: { wbgtNo: wbgtConfig.spotCode, measuredAt: { gte: cutoff } },
        orderBy: { measuredAt: 'desc' },
      });
      const spot = wbgtSpots.find((s) => s.wbgtNo === wbgtConfig.spotCode);
      if (sample) {
        wbgtPreview = {
          wbgtC: Math.round(sample.wbgtC * 10) / 10,
          level: levelFromC(sample.wbgtC),
          measuredAt: sample.measuredAt,
          label: spot ? `${spot.spotName} 観測点` : `観測点 #${wbgtConfig.spotCode}`,
        };
      }
    } else {
      const prefCds = PREFECTURE_TO_PREF_CDS[wbgtConfig.prefecture];
      const samples = await prisma.wbgtSample.findMany({
        where: { prefCd: { in: prefCds }, measuredAt: { gte: cutoff } },
        orderBy: { measuredAt: 'desc' },
        take: 200,
      });
      if (samples.length > 0) {
        const latestAt = samples[0]!.measuredAt;
        const latestBatch = samples.filter((s) => s.measuredAt.getTime() === latestAt.getTime());
        const maxC = Math.max(...latestBatch.map((s) => s.wbgtC));
        wbgtPreview = {
          wbgtC: Math.round(maxC * 10) / 10,
          level: levelFromC(maxC),
          measuredAt: latestAt,
          label: `${wbgtConfig.prefecture} 内最大値`,
        };
      }
    }
  }
  const isAlwaysOn =
    (!schedule.daysOfWeek || schedule.daysOfWeek.length === 0) &&
    (!schedule.timeRanges || schedule.timeRanges.length === 0);
  const currentTimeRange = schedule.timeRanges?.[0];
  const fromHour = currentTimeRange?.fromHour ?? 9;
  const toHour = currentTimeRange?.toHour ?? 22;
  const selectedDows = new Set(schedule.daysOfWeek ?? [0, 1, 2, 3, 4, 5, 6]);
  const dayLabels = ['日', '月', '火', '水', '木', '金', '土'];

  return (
    <div className="max-w-3xl space-y-6">
      <AutoRefresh intervalMs={30_000} />

      <div>
        <Link href="/admin/players" className="text-sm text-neutral-600 hover:underline">
          ← 端末一覧
        </Link>
        <h1 className="mt-2 text-2xl font-bold">{player.name}</h1>
        <p className="mt-1 text-sm text-neutral-600">
          {player.location ?? '設置場所未設定'} · {player.type} · ティア {player.tier.replace('TIER_', '')}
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
          <button
            type="submit"
            className="rounded-md bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700"
          >
            更新
          </button>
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
              {playlists.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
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
          <button
            type="submit"
            className="rounded-md bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700"
          >
            割当を保存
          </button>
        </form>
      </section>

      <section className="rounded-lg border border-neutral-200 bg-white p-6">
        <h2 className="text-lg font-semibold">熱中症指数 (WBGT) オーバーレイ</h2>
        <p className="mt-1 text-sm text-neutral-600">
          環境省「熱中症予防情報サイト」の暑さ指数を画面隅に常時表示します。
          データは 30 分間隔で取り込み。表示時はクレジット (「データ提供: 環境省 熱中症予防情報サイト」) も自動的に下部に表示されます。
        </p>
        <form action={updatePlayerWbgtConfig.bind(null, player.id)} className="mt-4 space-y-4">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              name="enabled"
              key={`wbgt-enabled-${wbgtConfig.enabled}`}
              defaultChecked={wbgtConfig.enabled}
              className="h-4 w-4 rounded border-neutral-300"
            />
            <span className="text-sm font-medium">この端末で表示する</span>
          </label>

          <WbgtPrefSpotSelector
            // 保存後に key を変えて remount → 新しい defaultValue を反映
            key={`wbgt-selector-${wbgtConfig.prefecture ?? 'none'}-${wbgtConfig.spotCode ?? 'pref'}-${wbgtConfig.mode}`}
            prefectures={PREFECTURES}
            initialPrefecture={wbgtConfig.prefecture ?? null}
            initialSpotCode={wbgtConfig.spotCode ?? null}
            initialMode={wbgtConfig.mode}
            initialBetweenAdsSec={wbgtConfig.betweenAdsSec}
            initialIntervalMinutes={wbgtConfig.intervalMinutes}
            initialIntervalShowSec={wbgtConfig.intervalShowSec}
            initialAlertThreshold={wbgtConfig.alertThreshold}
            allSpots={wbgtSpots}
          />

          <div className="grid grid-cols-2 gap-4">
            <label className="block">
              <span className="text-sm font-medium">表示位置</span>
              <select
                name="position"
                key={`wbgt-pos-${wbgtConfig.position}`}
                defaultValue={wbgtConfig.position}
                className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
              >
                <option value="TOP_RIGHT">右上</option>
                <option value="BOTTOM_RIGHT">右下</option>
                <option value="TOP_LEFT">左上</option>
                <option value="BOTTOM_LEFT">左下</option>
              </select>
            </label>
            <label className="block">
              <span className="text-sm font-medium">サイズ</span>
              <select
                name="size"
                key={`wbgt-size-${wbgtConfig.size}`}
                defaultValue={wbgtConfig.size}
                className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
              >
                <option value="S">小</option>
                <option value="M">中</option>
                <option value="L">大</option>
              </select>
            </label>
          </div>

          {wbgtPreview && wbgtConfig.prefecture && (
            <div className="rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm">
              <span className="font-medium">{wbgtPreview.label}</span> の最新値: {' '}
              <span className="font-mono">{wbgtPreview.wbgtC.toFixed(1)}℃</span> · {' '}
              <span>{LEVEL_LABEL[wbgtPreview.level as 1|2|3|4|5]}</span>
              <span className="ml-2 text-xs text-neutral-500">
                ({wbgtPreview.measuredAt.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })})
              </span>
            </div>
          )}

          <button
            type="submit"
            className="rounded-md bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700"
          >
            保存
          </button>
        </form>
      </section>

      <section className="rounded-lg border border-neutral-200 bg-white p-6">
        <h2 className="text-lg font-semibold">営業スケジュール</h2>
        <p className="mt-1 text-sm text-neutral-600">
          稼働させる曜日と時間帯を指定します。範囲外は端末側で黒画面に切替 (= 休止)。
          時間は JST、終了時刻は exclusive (例: 22 = 21:59:59 まで)。
        </p>
        <form action={updatePlayerSchedule.bind(null, player.id)} className="mt-4 space-y-4">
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
          <div className="space-y-3 rounded-md border border-neutral-200 bg-neutral-50 p-4">
            <div>
              <span className="text-sm font-medium">曜日</span>
              <div className="mt-2 flex flex-wrap gap-3">
                {dayLabels.map((label, i) => (
                  <label key={i} className="flex items-center gap-1 text-sm">
                    <input
                      type="checkbox"
                      name="daysOfWeek"
                      value={i}
                      key={`dow-${i}-${selectedDows.has(i)}`}
                      defaultChecked={selectedDows.has(i)}
                      className="h-4 w-4 rounded border-neutral-300"
                    />
                    {label}
                  </label>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-2 text-sm">
              <span className="font-medium">時間帯</span>
              <input
                type="number"
                name="fromHour"
                min={0}
                max={24}
                key={`from-${fromHour}`}
                defaultValue={fromHour}
                className="w-16 rounded border border-neutral-300 px-2 py-1 text-right"
              />
              <span>:00 〜</span>
              <input
                type="number"
                name="toHour"
                min={0}
                max={24}
                key={`to-${toHour}`}
                defaultValue={toHour}
                className="w-16 rounded border border-neutral-300 px-2 py-1 text-right"
              />
              <span>:00</span>
              <span className="ml-2 text-xs text-neutral-500">
                ※ from &gt; to なら overnight (例 22→6 = 22:00-翌6:00)
              </span>
            </div>
          </div>
          <button
            type="submit"
            className="rounded-md bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700"
          >
            スケジュールを保存
          </button>
        </form>
      </section>

      <section className="rounded-lg border border-neutral-200 bg-white p-6">
        <h2 className="text-lg font-semibold">APIキー</h2>
        <p className="mt-1 text-sm text-neutral-600">
          鍵は発行時に1度だけ表示。紛失した場合は再発行してください (旧鍵は失効します)。
        </p>
        <form action={rotateApiKey.bind(null, player.id)} className="mt-4">
          <button
            type="submit"
            className="rounded-md border border-brand-600 px-3 py-2 text-sm font-medium text-brand-700 hover:bg-brand-50"
          >
            APIキーを再発行
          </button>
        </form>
      </section>

      <section className="rounded-lg border border-brand-200 bg-brand-50 p-6">
        <h2 className="text-lg font-semibold text-brand-900">端末を削除</h2>
        <p className="mt-1 text-sm text-brand-800">
          この操作は取り消せません。再生ログは保持されます。
        </p>
        <form action={deletePlayer.bind(null, player.id)} className="mt-4">
          <button
            type="submit"
            className="rounded-md bg-brand-700 px-3 py-2 text-sm font-medium text-white hover:bg-brand-800"
          >
            削除する
          </button>
        </form>
      </section>
    </div>
  );
}
