// 長尺動画の CM 位置 (ミッドロール)。解析状態・実際に広告が入る位置の確認と手直し。
// 運営広告の挿入はグローバル管理者の機能なので、このページもグローバル管理者のみ。

import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireGlobalAdmin } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { signMediaUrl } from '@/lib/media-storage';
import { describeLongVideo } from '@/lib/admin-ops/media-core';
import { formatBytes, formatDuration } from '@/lib/media-limits';
import { SubmitButton } from '@/components/submit-button';
import { BreakTimeline } from './timeline';
import { reanalyze, resetBreaksToAuto, saveManualBreaks } from './actions';

export const dynamic = 'force-dynamic';

export default async function AdBreaksPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ info?: string; error?: string }>;
}) {
  await requireGlobalAdmin();
  const { id } = await params;
  const sp = await searchParams;
  const ad = await prisma.ad.findUnique({ where: { id } });
  if (!ad || ad.mediaType !== 'VIDEO') notFound();

  const info = await describeLongVideo(ad);
  const previewUrl = await signMediaUrl(ad.mediaUrl, 60 * 60);

  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin/assets" className="text-sm text-neutral-500 hover:text-brand-700">
          ← 素材ライブラリ
        </Link>
        <h1 className="mt-2 text-2xl font-bold">{ad.title}</h1>
        <p className="mt-1 text-sm text-neutral-600">
          長さ {formatDuration(ad.durationSec)}
          {info.sizeBytes != null && <> · {formatBytes(info.sizeBytes)}</>}
          {' · '}
          {info.isLongVideo ? '長尺動画 (ストリーミング再生 + 端末で裏キャッシュ)' : '通常の動画'}
        </p>
      </div>

      {sp.error && (
        <p className="rounded-md border border-brand-300 bg-brand-50 px-3 py-2 text-sm text-brand-800">
          {sp.error}
        </p>
      )}
      {sp.info && (
        <p className="rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {sp.info}
        </p>
      )}

      {!info.isLongVideo ? (
        <p className="rounded-lg border border-dashed border-neutral-300 bg-white p-6 text-sm text-neutral-600">
          10 分以下の動画には途中の広告 (ミッドロール) は入りません。運営広告は動画と動画の合間に入ります。
        </p>
      ) : (
        <>
          <section className="rounded-lg border border-neutral-200 bg-white p-6 shadow-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <h2 className="text-lg font-semibold">広告が入る位置</h2>
              <span className="text-xs text-neutral-500">
                {info.breaksMode === 'MANUAL'
                  ? '手動で指定'
                  : `自動: ${info.midRollRules.intervalMin} 分おきを目安に、近くの自然な切れ目を選択`}
                {!info.midRollRules.enabled && ' (現在ミッドロールは全体で OFF)'}
              </span>
            </div>
            <p className="mt-1 text-xs text-neutral-500">
              <span className="font-medium text-brand-700">赤</span> = 自然な切れ目 (無音・シーン転換・暗転)、
              <span className="font-medium text-amber-700">黄</span> = 近くに切れ目が無く目安の位置で切ったもの。
              灰色の線は候補 (高いほど自然)。マーカーを押すと 5 秒前から再生します。
            </p>
            <div className="mt-4">
              <BreakTimeline
                src={previewUrl}
                durationSec={ad.durationSec}
                breaks={info.breaks}
                candidates={info.topCandidates}
              />
            </div>
            {info.breaks.length === 0 && (
              <p className="mt-3 text-sm text-neutral-600">
                {info.analysis.status === 'DONE' || info.breaksMode === 'MANUAL'
                  ? 'この動画には途中の広告は入りません。'
                  : '解析が終わると、ここに位置が出ます。'}
              </p>
            )}
          </section>

          <section className="grid gap-6 md:grid-cols-2">
            <div className="rounded-lg border border-neutral-200 bg-white p-6 shadow-sm">
              <h2 className="text-base font-semibold">位置を手で決める</h2>
              <p className="mt-1 text-xs text-neutral-500">
                動画の頭からの時刻を並べてください (例: <code>12:30, 25:00, 41:05</code>)。空で保存すると
                この動画には途中の広告を入れません。
              </p>
              <form action={saveManualBreaks.bind(null, ad.id)} className="mt-3 space-y-3">
                <textarea
                  name="breaks"
                  rows={3}
                  defaultValue={info.breaks.map((b) => formatDuration(b.atSec)).join(', ')}
                  className="block w-full rounded-md border border-neutral-300 px-3 py-2 font-mono text-sm focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600"
                />
                <SubmitButton pendingText="保存中…">この位置で保存</SubmitButton>
              </form>
              {info.breaksMode === 'MANUAL' && (
                <form action={resetBreaksToAuto.bind(null, ad.id)} className="mt-3">
                  <SubmitButton variant="secondary" size="sm" pendingText="戻しています…">
                    自動に戻す
                  </SubmitButton>
                </form>
              )}
            </div>

            <div className="rounded-lg border border-neutral-200 bg-white p-6 shadow-sm">
              <h2 className="text-base font-semibold">解析</h2>
              <dl className="mt-3 grid grid-cols-[8rem_1fr] gap-y-1 text-sm">
                <dt className="text-neutral-500">状態</dt>
                <dd>{info.analysis.label}</dd>
                <dt className="text-neutral-500">候補</dt>
                <dd>
                  {info.candidateCount} か所 (うち自然な切れ目 {info.naturalCandidateCount})
                </dd>
                <dt className="text-neutral-500">音量</dt>
                <dd>
                  {info.measuredLufs != null
                    ? `${info.measuredLufs.toFixed(1)} LUFS → 再生時 ${info.playbackGainDb ?? 0} dB`
                    : '—'}
                </dd>
                {info.analysis.analyzedAt && (
                  <>
                    <dt className="text-neutral-500">解析日時</dt>
                    <dd>{new Date(info.analysis.analyzedAt).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })}</dd>
                  </>
                )}
              </dl>
              {info.analysis.error && (
                <p className="mt-3 rounded bg-brand-50 p-2 text-xs text-brand-800">{info.analysis.error}</p>
              )}
              <form action={reanalyze.bind(null, ad.id)} className="mt-4">
                <SubmitButton variant="secondary" size="sm" pendingText="予約中…">
                  再解析する
                </SubmitButton>
              </form>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
