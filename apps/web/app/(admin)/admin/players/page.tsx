import { parseDisplayConfig } from '@/lib/display';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import { deriveStatus, formatLastSeen } from '@/lib/player-status';
import { AutoRefresh } from '@/components/auto-refresh';
import { requireAdmin, adminScopeWhere, isEditor, editorPlayerScope } from '@/lib/auth';
import { buildPlayerPreviews, describeWbgtTiming, type PlayerPreview } from '@/lib/player-preview';
import { INSERTION_OFF_LABEL, describeFrequency } from '@/lib/ad-insertion';
import { VirtualPlayerTile } from '@/components/virtual-player';
import { getAutoReloadStatus, MAX_AUTO_RELOADS_PER_DAY } from '@/lib/player-auto-reload';
import { setAutoReload } from './actions';
import { getPlayerDownAlertStatus } from '@/lib/player-down-alert';
import { DownAlertForm } from './down-alert-form';

export const dynamic = 'force-dynamic';

const TIER_LABEL: Record<string, string> = { TIER_A: 'A', TIER_B: 'B', TIER_C: 'C' };
const STATUS_COLOR: Record<string, string> = {
  ONLINE: 'bg-emerald-100 text-emerald-700',
  OFFLINE: 'bg-neutral-100 text-neutral-700',
};

function fmtLoop(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return m > 0 ? `${m}分${s}秒` : `${s}秒`;
}

export default async function PlayersListPage() {
  const user = await requireAdmin();
  const editor = isEditor(user);
  const globalAdmin = user.role === 'ADMIN';
  // EDITOR は editorAssignments 経由でスコープ。他は createdById ベース。
  const playerWhere = editor ? editorPlayerScope(user) : adminScopeWhere(user);
  const players = await prisma.player.findMany({
    where: playerWhere,
    orderBy: { createdAt: 'desc' },
    include: { currentAd: { select: { id: true, title: true } } },
  });

  const autoReload = globalAdmin ? await getAutoReloadStatus() : null;
  const downAlert = globalAdmin ? await getPlayerDownAlertStatus() : null;

  // 店舗管理者で担当端末が 1 台だけなら、一覧を挟まず詳細 (プレイリスト画面) へ直行
  if (editor && players.length === 1) {
    redirect(`/admin/players/${players[0]!.id}`);
  }

  // 各端末で「今流れる予定の映像」。実機の画面ではなく、現在の設定から組み立てた仮想再生。
  const previews = await buildPlayerPreviews(players, new Date());

  return (
    <div className="space-y-6">
      <AutoRefresh intervalMs={30_000} />

      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">端末</h1>
          <p className="mt-1 text-xs text-neutral-500">
            映像は現在の設定から組み立てた仮想プレビューです (実機の画面ではありません)。情報は 30
            秒ごとに自動更新
          </p>
        </div>
        {!editor && (
          <Link
            href="/admin/players/new"
            className="shrink-0 rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
          >
            + 端末を追加
          </Link>
        )}
      </div>

      {autoReload && (
        <form
          action={setAutoReload}
          className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg border border-neutral-200 bg-white px-4 py-3 text-sm"
        >
          <div className="min-w-0 flex-1">
            <p className="font-medium">古い Player の自動読み込み直し</p>
            <p className="mt-0.5 text-xs text-neutral-500">
              デプロイ前の古い画面のまま動いている端末から通信が来たら RELOAD を送り、新しい版に読み込み直させる
              (同じ端末へは 30 分に 1 回、1 日{' '}
              {MAX_AUTO_RELOADS_PER_DAY} 回まで)。いま古いまま通信中: {autoReload.outdatedOnline.length} 台 /
              まだ一度も更新されていない: {autoReload.neverUpdatedCount} 台 / 直近 24 時間の自動送信:{' '}
              {autoReload.autoReloadsLast24h} 回
            </p>
          </div>
          <label className="flex items-center gap-2">
            <input type="checkbox" name="enabled" defaultChecked={autoReload.enabled} />
            有効
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" name="onlyWhileSleeping" defaultChecked={autoReload.onlyWhileSleeping} />
            営業時間外の端末だけ
          </label>
          <button
            type="submit"
            className="rounded-md border border-neutral-300 px-3 py-1.5 text-xs font-medium hover:bg-neutral-50"
          >
            保存
          </button>
        </form>
      )}

      {downAlert && <DownAlertForm status={downAlert} />}

      {players.length === 0 ? (
        <p className="rounded-lg border border-dashed border-neutral-300 bg-white p-10 text-center text-neutral-500">
          端末が登録されていません。
        </p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {players.map((p) => {
            const status = deriveStatus(p.lastSeenAt);
            const preview = previews.get(p.id)!;
            const awake = !preview.sleeping;
            // 端末が申告してきた指紋と、今配るはずの内容の指紋を突き合わせる
            const sync: 'ok' | 'stale' | 'unknown' =
              !p.clientFingerprint || !preview.fingerprint
                ? 'unknown'
                : p.clientFingerprint === preview.fingerprint
                  ? 'ok'
                  : 'stale';
            return (
              <li
                key={p.id}
                className="flex flex-col overflow-hidden rounded-lg border border-neutral-200 bg-white"
              >
                <div className="relative p-2 pb-0">
                  {p.mode === 'DYNAMIC' ? (
                    <Blank>ダイナミックモード (プレビュー対象外)</Blank>
                  ) : !awake ? (
                    <Blank dark>営業時間外 (消灯中)</Blank>
                  ) : preview.items.length === 0 ? (
                    <Blank>{preview.playlistName ? '再生できる素材がありません' : '配信内容が未割当'}</Blank>
                  ) : (
                    <VirtualPlayerTile
                      contentKey={preview.fingerprint ?? ''}
                      items={preview.items}
                      wbgt={preview.wbgt}
                      aspect={preview.aspect}
                    />
                  )}
                </div>

                <div className="flex flex-1 flex-col gap-2 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Link
                        href={`/admin/players/${p.id}`}
                        className="block truncate font-medium hover:text-brand-700"
                      >
                        {p.location ?? p.name}
                      </Link>
                      <div className="truncate text-xs text-neutral-500">
                        {p.location ? `${p.name} · ` : ''}
                        {p.area ? `${p.area} · ` : ''}
                        {p.type} · ティア {TIER_LABEL[p.tier]}
                        {parseDisplayConfig(p.displayJson).configured &&
                          ` · ${parseDisplayConfig(p.displayJson).aspect}`}
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-wrap justify-end gap-1">
                      <span className={`rounded px-2 py-0.5 text-xs ${STATUS_COLOR[status]}`}>
                        {status}
                      </span>
                      {!awake && (
                        <span className="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-700">
                          休止中
                        </span>
                      )}
                    </div>
                  </div>

                  <dl className="grid grid-cols-[5.5rem_1fr] gap-x-2 gap-y-1 text-xs">
                    <Row label="配信内容">
                      {preview.playlistName ? (
                        <>
                          {preview.playlistName}
                          {preview.fromSlot && <Muted> (時間帯スロット)</Muted>}
                          <Muted>
                            {' '}
                            · {preview.items.length} 本 / 1 ループ {fmtLoop(preview.loopSec)}
                          </Muted>
                        </>
                      ) : (
                        <Muted>未割当</Muted>
                      )}
                    </Row>
                    <Row label="運営広告">{insertionText(preview, globalAdmin)}</Row>
                    <Row label="WBGT">
                      {preview.wbgt ? (
                        <>
                          {preview.wbgtPlaceholder
                            ? '現在値なし'
                            : `${preview.wbgt.wbgtC.toFixed(1)}℃ ${preview.wbgt.levelLabel}`}
                          <Muted> · {describeWbgtTiming(preview.wbgt)}</Muted>
                        </>
                      ) : (
                        <Muted>表示なし</Muted>
                      )}
                    </Row>
                    <Row label="実機が再生中">
                      {status === 'ONLINE' && awake && p.currentAd ? (
                        <span className="line-clamp-1" title={p.currentAd.title}>
                          {p.currentAd.title}
                        </span>
                      ) : (
                        <Muted>—</Muted>
                      )}
                    </Row>
                    <Row label="同期">
                      {sync === 'ok' ? (
                        <span className="text-emerald-700">最新の内容を再生中</span>
                      ) : sync === 'stale' ? (
                        <span className="text-amber-700">実機は古い内容のまま (反映待ち)</span>
                      ) : (
                        <Muted>不明</Muted>
                      )}
                    </Row>
                    <Row label="最終接続">{formatLastSeen(p.lastSeenAt)}</Row>
                    {preview.droppedCount > 0 && (
                      <Row label="注意">
                        <span className="text-red-700">
                          取得できない素材が {preview.droppedCount} 件
                        </span>
                      </Row>
                    )}
                  </dl>

                  <div className="mt-auto flex items-center gap-3 pt-1 text-xs">
                    <Link href={`/admin/players/${p.id}`} className="text-brand-700 hover:underline">
                      詳細
                    </Link>
                    {p.lastScreenshotAt && (
                      <Link
                        href={`/admin/players/${p.id}/screen`}
                        className="text-brand-700 hover:underline"
                      >
                        実機の画面
                      </Link>
                    )}
                    {globalAdmin && (
                      <Link
                        href={`/admin/ad-insertion?preview=${p.id}#preview`}
                        className="text-brand-700 hover:underline"
                      >
                        シークして確認
                      </Link>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// 運営広告の入り方。除外理由 (契約など) はグローバル管理者にだけ見せる。
function insertionText(preview: PlayerPreview, globalAdmin: boolean) {
  const ins = preview.insertion;
  if (!ins) return <Muted>—</Muted>;
  if (ins.active) {
    return (
      <>
        {ins.insertedCount} 本を挿入
        <Muted> · {describeFrequency(ins)}</Muted>
      </>
    );
  }
  return (
    <Muted>
      なし{globalAdmin ? ` (${INSERTION_OFF_LABEL[ins.reason]})` : ''}
    </Muted>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-neutral-500">{label}</dt>
      <dd className="min-w-0 text-neutral-800">{children}</dd>
    </>
  );
}

function Muted({ children }: { children: React.ReactNode }) {
  return <span className="text-neutral-500">{children}</span>;
}

// プレビューを出せないときの 16:9 の代替表示
function Blank({ children, dark }: { children: React.ReactNode; dark?: boolean }) {
  return (
    <div
      className={
        'flex aspect-video w-full items-center justify-center rounded text-xs ' +
        (dark ? 'bg-neutral-900 text-neutral-400' : 'bg-neutral-100 text-neutral-500')
      }
    >
      {children}
    </div>
  );
}
