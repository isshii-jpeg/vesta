// 東京都の WBGT 取得元を切り替えるグローバル管理者専用ページ。
//
// 環境省は東京都に 13 地点しか無く、23区内は 4 地点 (練馬×2 / 文京区白山 / 江戸川臨海)
// しかない。東京暑さマップに切り替えると 62 区市町村ぶんの粒度になる。
// ただし東京暑さマップは公開 API ではなく許諾前提なので、既定は環境省のまま。

import Link from 'next/link';
import { requireGlobalAdmin } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { WBGT_SOURCE_META, JWA_TOKYO_PREFECTURE, parseWbgtConfig, type WbgtSourceId } from '@/lib/wbgt';
import { getTokyoWbgtSourceState } from '@/lib/wbgt-source';
import { jwaTokyoIngestStatus } from '@/lib/wbgt-ingest';
import { SubmitButton } from '@/components/submit-button';
import { switchTokyoWbgtSource, refetchJwaTokyoNow } from './actions';

export const dynamic = 'force-dynamic';

export default async function WbgtSourcePage({
  searchParams,
}: {
  searchParams: Promise<{ info?: string; error?: string }>;
}) {
  await requireGlobalAdmin();
  const { info, error } = await searchParams;

  const state = await getTokyoWbgtSourceState();
  const active = state.source;
  const other: WbgtSourceId = active === 'MOE' ? 'JWA_TOKYO' : 'MOE';

  const [players, moeSpotCount, jwa] = await Promise.all([
    prisma.player.findMany({
      select: { id: true, name: true, location: true, wbgtConfigJson: true },
      orderBy: { name: 'asc' },
    }),
    prisma.wbgtSpot.count({ where: { source: 'MOE', prefectureName: JWA_TOKYO_PREFECTURE } }),
    jwaTokyoIngestStatus(),
  ]);

  // 切替の影響を受ける端末 = WBGT 表示 ON かつ東京都
  const affected = players
    .map((p) => ({ p, cfg: parseWbgtConfig(p.wbgtConfigJson) }))
    .filter(({ cfg }) => cfg.enabled && cfg.prefecture === JWA_TOKYO_PREFECTURE);

  // 切替先で観測点が未選択になる端末 (= 都道府県内最大値にフォールバックする端末)。
  // 観測点はコード体系が違うので取得元ごとに別スロットで保持している。
  const needsSpotPick = affected.filter(
    ({ cfg }) => (other === 'JWA_TOKYO' ? cfg.spotCodeJwa : cfg.spotCode) == null,
  );

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <Link href="/admin/wbgt" className="text-sm text-neutral-600 hover:underline">
          ← 熱中症指数
        </Link>
        <h1 className="mt-2 text-2xl font-bold">WBGT データ取得元</h1>
        <p className="mt-1 text-sm text-neutral-600">
          東京都に設置した端末が参照する暑さ指数の取得元を切り替えます。東京都以外は常に
          環境省を参照します。
        </p>
      </div>

      {info && (
        <p className="rounded-md border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {info}
        </p>
      )}
      {error && (
        <p className="rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </p>
      )}

      <section className="rounded-lg border border-neutral-200 bg-white p-6">
        <h2 className="text-lg font-semibold">現在の取得元</h2>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <SourceCard id="MOE" active={active === 'MOE'} detail={`東京都内 ${moeSpotCount} 観測点`} />
          <SourceCard
            id="JWA_TOKYO"
            active={active === 'JWA_TOKYO'}
            detail={`取り込み済み ${jwa.spotCount} 区市町村`}
          />
        </div>
        <p className="mt-3 text-xs text-neutral-500">
          {state.updatedAt
            ? `最終変更: ${state.updatedAt.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })}${
                state.updatedByEmail ? ` (${state.updatedByEmail})` : ''
              }`
            : '未変更 (既定の環境省のまま)'}
        </p>

        <form action={switchTokyoWbgtSource} className="mt-5 border-t border-neutral-200 pt-5">
          <input type="hidden" name="source" value={other} />
          <SubmitButton pendingText="切り替え中…">
            {WBGT_SOURCE_META[other].label} に切り替える
          </SubmitButton>
          <p className="mt-2 text-xs text-neutral-500">
            対象端末 {affected.length} 台。切替と同時に各端末へ即時反映を通知します
            (バッジの出典表記も取得元に合わせて差し替わります)。
          </p>
          {other === 'JWA_TOKYO' && (
            <p className="mt-1 text-xs text-neutral-500">
              切り替える前に東京暑さマップから初回取り込みを行い、失敗した場合は切替を中止します。
            </p>
          )}
          {needsSpotPick.length > 0 && (
            <div className="mt-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              <p className="font-medium">
                {needsSpotPick.length} 台は切替後の観測点が未選択のため、東京都内の最大値
                (安全側) を表示します。
              </p>
              <ul className="mt-1 space-y-0.5">
                {needsSpotPick.slice(0, 8).map(({ p }) => (
                  <li key={p.id}>
                    <Link href={`/admin/players/${p.id}`} className="hover:underline">
                      {p.name}
                      {p.location ? ` (${p.location})` : ''}
                    </Link>
                  </li>
                ))}
                {needsSpotPick.length > 8 && <li>ほか {needsSpotPick.length - 8} 台</li>}
              </ul>
            </div>
          )}
        </form>
      </section>

      <section className="rounded-lg border border-neutral-200 bg-white p-6">
        <h2 className="text-lg font-semibold">東京暑さマップの取り込み状況</h2>
        <dl className="mt-4 grid grid-cols-[10rem_1fr] gap-y-2 text-sm">
          <dt className="text-neutral-500">区市町村マスタ</dt>
          <dd>{jwa.spotCount} 件</dd>
          <dt className="text-neutral-500">最新の観測時刻</dt>
          <dd>
            {jwa.latestMeasuredAt
              ? `${jwa.latestMeasuredAt.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })} (${jwa.latestSampleCount} 地点)`
              : '未取得'}
          </dd>
          <dt className="text-neutral-500">最高地点</dt>
          <dd>{jwa.hottest ? `${jwa.hottest.name} ${jwa.hottest.wbgtC.toFixed(1)} ℃` : '—'}</dd>
        </dl>
        <form action={refetchJwaTokyoNow} className="mt-4">
          <SubmitButton variant="secondary" size="sm" pendingText="取得中…">
            今すぐ取得して動作確認
          </SubmitButton>
        </form>
        <p className="mt-2 text-xs text-neutral-500">
          取得元が環境省の間、定期取り込み (cron) は東京暑さマップにアクセスしません。
          このボタンだけが例外で、切り替える前の下見に使えます。
        </p>
      </section>

      <section className="rounded-lg border border-amber-300 bg-amber-50 p-6 text-sm text-amber-900">
        <h2 className="font-semibold">切り替える前に</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>
            東京暑さマップは公開 API ではなく、画面描画用のエンドポイントです。WBGT
            近似値の算出には日本気象協会の独自データ (SOLASAT9-Now の全天日射量、JWA
            統合気象予測) が入っており、気象庁オープンデータではありません。
          </li>
          <li>
            商用のサイネージ配信に使うには日本気象協会 (および発注元の東京都環境局) の
            許諾が必要です。出典表記だけでは足りません。
          </li>
          <li>
            取り込むのは毎時値の先頭 1 件 (実況値) のみで、予測値は使いません。
          </li>
          <li>
            東京暑さマップの凡例は 7 段階ですが、端末に配る警戒レベルは既存の 5 段階に
            丸めます (33「極めて危険」/ 35「災害級の危険」は「危険」に含まれます)。
          </li>
        </ul>
      </section>
    </div>
  );
}

function SourceCard({
  id,
  active,
  detail,
}: {
  id: WbgtSourceId;
  active: boolean;
  detail: string;
}) {
  const meta = WBGT_SOURCE_META[id];
  return (
    <div
      className={
        'rounded-lg border p-4 ' +
        (active ? 'border-brand-500 bg-brand-50' : 'border-neutral-200 bg-white')
      }
    >
      <div className="flex items-center gap-2">
        <span className="text-sm font-semibold">{meta.label}</span>
        {active && (
          <span className="rounded bg-brand-600 px-1.5 py-0.5 text-[10px] font-medium text-white">
            使用中
          </span>
        )}
      </div>
      <p className="mt-1 text-xs text-neutral-600">{meta.coverage}</p>
      <p className="mt-1 text-xs text-neutral-500">{detail}</p>
      <a
        href={meta.siteUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-2 inline-block text-xs text-brand-700 hover:underline"
      >
        提供元サイト ↗
      </a>
    </div>
  );
}
