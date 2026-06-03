import { notFound } from 'next/navigation';
import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { deriveStatus, formatLastSeen } from '@/lib/player-status';
import { AutoRefresh } from '@/components/auto-refresh';
import {
  updatePlayerMode,
  rotateApiKey,
  deletePlayer,
  updatePlayerAssignment,
} from '../actions';
import { ApiKeyReveal } from './api-key-reveal';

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
          <dt className="text-neutral-500">再生中</dt>
          <dd>
            {liveStatus === 'ONLINE' && player.currentAd ? (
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
        <h2 className="text-lg font-semibold">割当</h2>
        <p className="mt-1 text-sm text-neutral-600">
          PLAYLIST モード時はプレイリスト、DYNAMIC モード時はルールセットが使われます
          (両方同時に割り当てておいてもOK)。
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
