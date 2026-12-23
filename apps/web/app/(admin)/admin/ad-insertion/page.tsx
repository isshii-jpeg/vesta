// 運営広告の挿入設定 (グローバル管理者専用)。
//
// ローカル管理者が組んだプレイリストの合間に、運営側の広告を差し込む。
// ここで決めるのは 3 つ:
//   1. 頻度ルール   … 全体スイッチ / 基本頻度 / 時間帯別の頻度
//   2. 挿入プール   … どの広告を、どの重みで、どのティアに出すか
//   3. 契約による除外 … 「自社コンテンツのみ」契約のローカル管理者 / 店舗管理者
// 端末個別の除外と頻度上書きは端末詳細ページ側にある。
// 加えて、端末ごとに「流れる予定の映像」を仮想再生する配信プレビューを持つ。

import { DAYPART_LABEL } from '@/lib/dayparts';
import Link from 'next/link';
import { requireGlobalAdmin } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { readSetting } from '@/lib/app-settings';
import { isAdRunning } from '@/lib/player-config';
import {
  INSERTION_OFF_LABEL,
  INSERTION_SOURCE_LABEL,
  adSharePercent,
  currentBand,
  decideInsertion,
  describeBand,
  describeFrequency,
  describePeriod,
  insertionPeriodState,
  parseInsertionOverride,
  toJstInputValue,
} from '@/lib/ad-insertion';
import { displayLoginName } from '@/lib/store-login';
import { SubmitButton } from '@/components/submit-button';
import {
  saveInsertionRules,
  addInsertionAd,
  updateInsertionAd,
  removeInsertionAd,
  setAdFreeContract,
} from './actions';
import { InsertionPreview } from '@/components/virtual-player';
import { describeWbgtTiming } from '@/lib/player-preview';
import { loadInsertionPreview, previewTime } from './load-preview';

export const dynamic = 'force-dynamic';

const TIERS = ['TIER_A', 'TIER_B', 'TIER_C'] as const;
const INPUT = 'rounded-md border border-neutral-300 px-2 py-1.5 text-sm';

export default async function AdInsertionPage({
  searchParams,
}: {
  searchParams: Promise<{ info?: string; error?: string; preview?: string; hour?: string }>;
}) {
  await requireGlobalAdmin();
  const { info, error, preview: previewId, hour: hourRaw } = await searchParams;
  const now = new Date();
  // 配信プレビュー: 端末と時刻 (日本時間の今日 H 時。未指定は現在) を選んで仮想再生する
  const hourNum = hourRaw !== undefined && hourRaw !== '' ? Number(hourRaw) : NaN;
  const previewHour =
    Number.isInteger(hourNum) && hourNum >= 0 && hourNum <= 23 ? hourNum : null;
  const preview = previewId
    ? await loadInsertionPreview(previewId, previewTime(previewHour, now))
    : null;

  const [rulesRec, pool, candidates, localAdmins, editors, players] = await Promise.all([
    readSetting('adInsertion.rules'),
    prisma.insertionAd.findMany({
      include: { ad: { include: { campaign: true, org: { select: { name: true, type: true } } } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }),
    // プールに入れられる広告: 運営 (グローバル管理者) がアップした素材か、広告主の入稿素材。
    // ローカル管理者・店舗管理者の素材は他スクールに流さないので候補に出さない。
    prisma.ad.findMany({
      where: {
        status: { in: ['APPROVED', 'SCHEDULED', 'LIVE'] },
        insertionAd: null,
        OR: [{ createdBy: { role: 'ADMIN' } }, { org: { type: 'ADVERTISER' } }],
      },
      select: {
        id: true,
        title: true,
        mediaType: true,
        durationSec: true,
        org: { select: { name: true, type: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.user.findMany({
      where: { role: 'LOCAL_ADMIN' },
      select: {
        id: true,
        email: true,
        adFreeContract: true,
        _count: { select: { createdPlayers: true } },
      },
      orderBy: { email: 'asc' },
    }),
    // 店舗管理者 (EDITOR)。実際に端末を担当しているのはこちらのことが多い。
    prisma.user.findMany({
      where: { role: 'EDITOR' },
      select: {
        id: true,
        email: true,
        adFreeContract: true,
        parentAdmin: { select: { email: true } },
        _count: { select: { editorAssignments: true } },
      },
      orderBy: { email: 'asc' },
    }),
    prisma.player.findMany({
      select: {
        id: true,
        name: true,
        location: true,
        tier: true,
        createdById: true,
        adInsertionExcluded: true,
        adInsertionOverrideJson: true,
        editorAssignments: { select: { editor: { select: { adFreeContract: true } } } },
      },
      orderBy: { name: 'asc' },
    }),
  ]);
  const rules = rulesRec.value;
  const activeBand = currentBand(rules.timeBands, now);

  // プール内での出現比率 (有効かつ今配信可能なものだけで按分)
  // 掲載期間外 (予約中 / 終了) のものは按分に入れない。チェーン指定は端末ごとに違うので
  // ここでは考慮しない (比率は「全チェーンに出す広告どうし」の目安)。
  const live = pool.filter(
    (p) => p.enabled && isAdRunning(p.ad, now) && insertionPeriodState(p, now) === 'RUNNING',
  );
  const liveWeight = live.reduce((sum, p) => sum + p.weight, 0);
  const chainOptions = localAdmins.map((u) => ({ id: u.id, name: displayLoginName(u.email) }));

  const contractByOwner = new Map(localAdmins.map((u) => [u.id, u.adFreeContract]));
  const ownerEmail = new Map(localAdmins.map((u) => [u.id, u.email]));
  const playerRows = players.map((p) => ({
    p,
    decision: decideInsertion(
      rules,
      {
        excludedPlayer: p.adInsertionExcluded,
        excludedContract:
          (p.createdById ? contractByOwner.get(p.createdById) === true : false) ||
          p.editorAssignments.some((a) => a.editor.adFreeContract),
        override: parseInsertionOverride(p.adInsertionOverrideJson),
      },
      now,
    ),
  }));
  const targetCount = playerRows.filter((r) => r.decision.active).length;
  const excludedCount = playerRows.filter(
    (r) =>
      !r.decision.active &&
      (r.decision.reason === 'EXCLUDED_PLAYER' || r.decision.reason === 'EXCLUDED_CONTRACT'),
  ).length;

  // 時間帯ルールの入力行: 既存 + 空行 3 つ (上限 12)
  const bandRows = Math.min(12, rules.timeBands.length + 3);

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">広告挿入</h1>
        <p className="mt-1 text-sm text-neutral-600">
          各スクールが設定したコンテンツの合間に、運営側の広告を自動で差し込みます。
          挿入した広告はスクール側のプレイリストには現れず、スクール側で消したり並べ替えたりはできません。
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

      <section className="grid gap-3 sm:grid-cols-4">
        <Stat label="全体スイッチ" value={rules.enabled ? 'ON' : 'OFF'} warn={!rules.enabled} />
        <Stat label="今 挿入対象の端末" value={`${targetCount} 台`} />
        <Stat label="除外中の端末" value={`${excludedCount} 台`} />
        <Stat label="今 出せる広告" value={`${live.length} 種類`} warn={live.length === 0} />
      </section>

      {/* ── 配信プレビュー ── */}
      <section id="preview" className="rounded-lg border border-neutral-200 bg-white p-6">
        <h2 className="text-lg font-semibold">配信プレビュー</h2>
        <p className="mt-1 text-sm text-neutral-600">
          端末を選ぶと、その端末で流れる予定の映像を 1 ループぶん再生します。実機の画面ではなく、
          現在の設定から組み立てた仮想の再生です。全体スイッチが OFF でも、ON にした場合の映像を確認できます。
        </p>
        <form action="/admin/ad-insertion#preview" className="mt-4 flex flex-wrap items-center gap-2 text-sm">
          <select name="preview" required defaultValue={previewId ?? ''} className={`${INPUT} max-w-xs`}>
            <option value="" disabled>
              端末を選択…
            </option>
            {players.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.location ? ` (${p.location})` : ''}
              </option>
            ))}
          </select>
          <select name="hour" defaultValue={previewHour === null ? '' : String(previewHour)} className={INPUT}>
            <option value="">現在の時刻</option>
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={h}>
                今日 {String(h).padStart(2, '0')}:00 時点
              </option>
            ))}
          </select>
          <SubmitButton size="sm" pendingText="読み込み中…">
            プレビュー
          </SubmitButton>
        </form>

        {previewId && !preview && (
          <p className="mt-4 text-sm text-red-700">端末が見つかりません。</p>
        )}
        {preview && (
          <div className="mt-5 space-y-3">
            <div className="text-sm">
              <span className="font-medium">{preview.playerName}</span>
              <span className="ml-2 text-neutral-600">
                {preview.at.toLocaleString('ja-JP', {
                  timeZone: 'Asia/Tokyo',
                  month: 'numeric',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}{' '}
                時点
                {preview.playlistName &&
                  ` · プレイリスト「${preview.playlistName}」${preview.fromSlot ? ' (時間帯スロット)' : ''}`}
              </span>
            </div>
            <ul className="space-y-1 text-xs text-neutral-700">
              {!preview.insertion ? (
                <li>配信内容が割り当てられていません。</li>
              ) : preview.insertion.active ? (
                <li>
                  広告挿入: {describeFrequency(preview.insertion)} (
                  {INSERTION_SOURCE_LABEL[preview.insertion.source]}) — 1 ループにスクールのコンテンツ{' '}
                  {preview.insertion.localCount} 本 + 運営広告 {preview.insertion.insertedCount} 本
                </li>
              ) : (
                <li>
                  広告挿入: この端末には挿入されません ({INSERTION_OFF_LABEL[preview.insertion.reason]})
                </li>
              )}
              {preview.insertion?.active && !rules.enabled && (
                <li className="text-amber-700">
                  全体スイッチが OFF のため、実際にはまだ挿入されていません。ON にした場合の映像です。
                </li>
              )}
              <li>
                WBGT:{' '}
                {preview.wbgt
                  ? `${describeWbgtTiming(preview.wbgt)}${
                      preview.wbgtPlaceholder
                        ? ' — 現在値が取れていないため仮の値で表示 (実機では値が取れるまで出ません)'
                        : ''
                    }`
                  : '表示なし'}
              </li>
              {preview.sleeping && (
                <li className="text-amber-700">
                  この時刻は営業時間外のため、実機の画面は消灯しています。
                </li>
              )}
              {preview.dynamicMode && (
                <li className="text-amber-700">
                  この端末は DYNAMIC モードです。ここに出るのはプレイリストモードの場合の内容です。
                </li>
              )}
              {preview.droppedCount > 0 && (
                <li className="text-red-700">
                  ファイルを取得できない素材が {preview.droppedCount} 件あり、プレビューと実機の両方で飛ばされます。
                </li>
              )}
            </ul>
            <InsertionPreview
              key={`${previewId}-${preview.at.getTime()}`}
              items={preview.items}
              wbgt={preview.wbgt}
              aspect={preview.aspect}
            />
          </div>
        )}
      </section>

      {/* ── 1. 頻度ルール ── */}
      <section className="rounded-lg border border-neutral-200 bg-white p-6">
        <h2 className="text-lg font-semibold">頻度ルール</h2>
        <form action={saveInsertionRules} className="mt-4 space-y-5">
          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              name="enabled"
              key={`enabled-${rules.enabled}`}
              defaultChecked={rules.enabled}
              className="h-4 w-4"
            />
            広告挿入を有効にする
          </label>

          <div>
            <h3 className="text-sm font-semibold">基本の頻度</h3>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
              コンテンツ
              <input
                type="number"
                name="everyN"
                min={1}
                max={50}
                required
                key={`everyN-${rules.everyN}`}
                defaultValue={rules.everyN}
                className={`${INPUT} w-20`}
              />
              本ごとに、広告を
              <input
                type="number"
                name="adsPerBreak"
                min={1}
                max={5}
                required
                key={`ads-${rules.adsPerBreak}`}
                defaultValue={rules.adsPerBreak}
                className={`${INPUT} w-16`}
              />
              本はさむ
            </div>
            <p className="mt-1 text-xs text-neutral-500">
              現在: {describeFrequency(rules)} (再生本数の約 {adSharePercent(rules)}% が広告)
            </p>
          </div>

          <div>
            <h3 className="text-sm font-semibold">時間帯別の頻度</h3>
            <p className="mt-1 text-xs text-neutral-500">
              時間帯 (日本時間) ごとに基本の頻度を置き換えます。重なる場合は上の行が優先。
              開始が空の行は無視されます。開始 &gt; 終了 は日またぎ (例 22 → 6)。
            </p>
            <input type="hidden" name="bandRows" value={bandRows} />
            <div className="mt-2 space-y-2">
              {Array.from({ length: bandRows }, (_, i) => {
                const b = rules.timeBands[i];
                const k = `${i}-${b ? `${b.fromHour}-${b.toHour}-${b.everyN}-${b.adsPerBreak}` : 'x'}`;
                return (
                  <div key={k} className="flex flex-wrap items-center gap-2 text-sm">
                    <select
                      name={`band_from_${i}`}
                      defaultValue={b ? String(b.fromHour) : ''}
                      className={INPUT}
                    >
                      <option value="">—</option>
                      {Array.from({ length: 24 }, (_, h) => (
                        <option key={h} value={h}>
                          {String(h).padStart(2, '0')}:00
                        </option>
                      ))}
                    </select>
                    〜
                    <select
                      name={`band_to_${i}`}
                      defaultValue={b ? String(b.toHour) : '24'}
                      className={INPUT}
                    >
                      {Array.from({ length: 25 }, (_, h) => (
                        <option key={h} value={h}>
                          {String(h).padStart(2, '0')}:00
                        </option>
                      ))}
                    </select>
                    <span className="ml-2">コンテンツ</span>
                    <input
                      type="number"
                      name={`band_every_${i}`}
                      min={1}
                      max={50}
                      defaultValue={b && b.everyN > 0 ? b.everyN : rules.everyN}
                      className={`${INPUT} w-16`}
                    />
                    本ごとに
                    <input
                      type="number"
                      name={`band_ads_${i}`}
                      min={1}
                      max={5}
                      defaultValue={b ? b.adsPerBreak : 1}
                      className={`${INPUT} w-14`}
                    />
                    本
                    <label className="ml-2 flex items-center gap-1 text-xs text-neutral-600">
                      <input
                        type="checkbox"
                        name={`band_off_${i}`}
                        defaultChecked={b?.everyN === 0}
                        className="h-3.5 w-3.5"
                      />
                      この時間帯は挿入しない
                    </label>
                    {b && activeBand === b && (
                      <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] text-emerald-700">
                        適用中
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
            {rules.timeBands.length > 0 && (
              <p className="mt-2 text-xs text-neutral-500">
                現在: {rules.timeBands.map(describeBand).join(' / ')}
              </p>
            )}
          </div>

          <div className="rounded-md border border-neutral-200 p-4">
            <h3 className="text-sm font-semibold">長尺動画の途中に入れる広告 (ミッドロール)</h3>
            <p className="mt-1 text-xs text-neutral-500">
              10 分を超える動画は、目安の間隔ごとに「話の切れ目」(無音・シーン転換・暗転) を探して、
              そこで止めて広告をはさみます。位置は素材ごとに確認・手直しできます (素材ライブラリ → 素材の詳細)。
              上の全体スイッチが OFF・除外端末・「自社コンテンツのみ」契約の端末には入りません。
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-4 text-sm">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  name="midRollEnabled"
                  key={`mr-${rules.midRoll.enabled}`}
                  defaultChecked={rules.midRoll.enabled}
                />
                入れる
              </label>
              <label className="flex items-center gap-2">
                目安
                <input
                  type="number"
                  name="midRollIntervalMin"
                  min={3}
                  max={60}
                  key={`mri-${rules.midRoll.intervalMin}`}
                  defaultValue={rules.midRoll.intervalMin}
                  className="w-20 rounded border border-neutral-300 px-2 py-1"
                />
                分おき
              </label>
              <label className="flex items-center gap-2">
                1 回に
                <input
                  type="number"
                  name="midRollAdsPerBreak"
                  min={1}
                  max={5}
                  key={`mra-${rules.midRoll.adsPerBreak}`}
                  defaultValue={rules.midRoll.adsPerBreak}
                  className="w-16 rounded border border-neutral-300 px-2 py-1"
                />
                本
              </label>
            </div>
          </div>

          <div className="flex items-center gap-3 border-t border-neutral-200 pt-4">
            <SubmitButton pendingText="保存中…">頻度ルールを保存</SubmitButton>
            <span className="text-xs text-neutral-500">
              {rulesRec.updatedAt
                ? `最終変更: ${rulesRec.updatedAt.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })}${
                    rulesRec.updatedByEmail ? ` (${rulesRec.updatedByEmail})` : ''
                  }`
                : '未設定 (既定は OFF)'}
            </span>
          </div>
        </form>
      </section>

      {/* ── 2. 挿入プール ── */}
      <section className="rounded-lg border border-neutral-200 bg-white p-6">
        <h2 className="text-lg font-semibold">挿入する広告</h2>
        <p className="mt-1 text-sm text-neutral-600">
          重みが大きいほど多く出ます (重み 2 は重み 1 の 2 倍)。キャンペーンに属する広告は、
          キャンペーンの期間・配信スケジュール・予算停止がそのまま効きます。
        </p>

        {pool.length === 0 ? (
          <p className="mt-4 rounded-md border border-dashed border-neutral-300 p-6 text-center text-sm text-neutral-500">
            まだ広告がありません。下のフォームから追加してください。
          </p>
        ) : (
          <ul className="mt-4 divide-y divide-neutral-100">
            {pool.map((p) => {
              const period = insertionPeriodState(p, now);
              const running = isAdRunning(p.ad, now);
              const isLive = p.enabled && running && period === 'RUNNING';
              const chainLabel =
                p.targetMode === 'ALL'
                  ? null
                  : `${p.targetMode === 'INCLUDE' ? '対象' : '除外'}: ${p.targetAdminIds
                      .map((id) => displayLoginName(ownerEmail.get(id) ?? id))
                      .join(', ')}`;
              const share = isLive && liveWeight > 0 ? Math.round((p.weight / liveWeight) * 100) : 0;
              return (
                <li key={p.id} className="py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{p.ad.title}</span>
                    <span className="text-xs text-neutral-500">
                      {p.ad.org.type === 'ADVERTISER' ? p.ad.org.name : '運営'} · {p.ad.mediaType} ·{' '}
                      {p.ad.durationSec}秒
                    </span>
                    <span
                      className={
                        'rounded px-1.5 py-0.5 text-[10px] ' +
                        (isLive
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-neutral-100 text-neutral-600')
                      }
                    >
                      {!p.enabled
                        ? '停止中'
                        : period === 'SCHEDULED'
                          ? '開始前 (予約)'
                          : period === 'ENDED'
                            ? '掲載終了'
                            : !running
                              ? 'キャンペーン期間外/停止'
                              : `出現比率 約 ${share}%`}
                    </span>
                  </div>
                  {(p.startAt || p.endAt || chainLabel) && (
                    <p className="mt-1 text-xs text-neutral-600">
                      {(p.startAt || p.endAt) && <>期間: {describePeriod(p)}</>}
                      {(p.startAt || p.endAt) && chainLabel && ' · '}
                      {chainLabel && <>チェーン{chainLabel}</>}
                    </p>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-3">
                    <form
                      action={updateInsertionAd.bind(null, p.id)}
                      key={`${p.id}-${p.updatedAt.getTime()}`}
                      className="flex flex-wrap items-center gap-3 text-sm"
                    >
                      <PoolFields
                        weight={p.weight}
                        enabled={p.enabled}
                        tiers={p.tiers}
                        startAt={p.startAt}
                        endAt={p.endAt}
                        targetMode={p.targetMode}
                        targetAdminIds={p.targetAdminIds}
                        chains={chainOptions}
                        filler={p.filler}
                        dayparts={p.dayparts}
                      />
                      <SubmitButton variant="secondary" size="sm" pendingText="保存中…">
                        保存
                      </SubmitButton>
                    </form>
                    <form action={removeInsertionAd.bind(null, p.id)}>
                      <SubmitButton variant="secondary" size="sm" pendingText="削除中…">
                        プールから外す
                      </SubmitButton>
                    </form>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <form
          action={addInsertionAd}
          className="mt-5 flex flex-wrap items-center gap-3 border-t border-neutral-200 pt-5 text-sm"
        >
          <select name="adId" required defaultValue="" className={`${INPUT} max-w-xs`}>
            <option value="" disabled>
              追加する広告を選択…
            </option>
            {candidates.map((a) => (
              <option key={a.id} value={a.id}>
                {a.title} ({a.org.type === 'ADVERTISER' ? a.org.name : '運営'} · {a.mediaType} ·{' '}
                {a.durationSec}秒)
              </option>
            ))}
          </select>
          <PoolFields
            weight={1}
            enabled
            tiers={[]}
            startAt={null}
            endAt={null}
            targetMode="ALL"
            targetAdminIds={[]}
            chains={chainOptions}
            filler={false}
            dayparts={[]}
          />
          <SubmitButton size="sm" pendingText="追加中…" disabled={candidates.length === 0}>
            追加
          </SubmitButton>
        </form>
        <p className="mt-2 text-xs text-neutral-500">
          候補に出るのは、グローバル管理者が
          <Link href="/admin/assets" className="underline">
            アセット
          </Link>
          にアップした素材と、承認済みの広告主入稿素材です。ローカル管理者・店舗管理者の素材は対象外です。
        </p>
      </section>

      {/* ── 3. 契約による除外 ── */}
      <section className="rounded-lg border border-neutral-200 bg-white p-6">
        <h2 className="text-lg font-semibold">「自社コンテンツのみ」契約</h2>
        <p className="mt-1 text-sm text-neutral-600">
          ON にしたローカル管理者・店舗管理者が担当する端末には、広告を一切挿入しません。
          あとから追加・担当替えされた端末にも自動で適用されます。
          ローカル管理者を ON にすると配下の全端末が、店舗管理者を ON にするとその店舗の担当端末だけが対象外になります。
        </p>
        <ContractTable
          heading="ローカル管理者"
          empty="ローカル管理者がいません。"
          rows={localAdmins.map((u) => ({
            id: u.id,
            name: u.email,
            sub: null,
            playerCount: u._count.createdPlayers,
            adFreeContract: u.adFreeContract,
          }))}
        />
        <ContractTable
          heading="店舗管理者"
          empty="店舗管理者がいません。"
          rows={editors.map((u) => ({
            id: u.id,
            name: displayLoginName(u.email),
            sub: u.parentAdmin ? `${u.parentAdmin.email} 配下` : null,
            playerCount: u._count.editorAssignments,
            adFreeContract: u.adFreeContract,
          }))}
        />
      </section>

      {/* ── 端末ごとの適用状況 ── */}
      <section className="rounded-lg border border-neutral-200 bg-white p-6">
        <h2 className="text-lg font-semibold">端末ごとの適用状況</h2>
        <p className="mt-1 text-sm text-neutral-600">
          今この瞬間のルール適用結果です。端末個別の除外・頻度の上書きは各端末のページで設定します。
        </p>
        <table className="mt-4 w-full text-sm">
          <thead className="text-left text-xs text-neutral-500">
            <tr>
              <th className="py-2 font-medium">端末</th>
              <th className="py-2 font-medium">ティア</th>
              <th className="py-2 font-medium">担当</th>
              <th className="py-2 font-medium">広告挿入</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {playerRows.map(({ p, decision }) => (
              <tr key={p.id}>
                <td className="py-2">
                  <Link href={`/admin/players/${p.id}`} className="font-medium hover:underline">
                    {p.name}
                  </Link>
                  {p.location && <span className="ml-2 text-xs text-neutral-500">{p.location}</span>}
                  <Link
                    href={`/admin/ad-insertion?preview=${p.id}#preview`}
                    className="ml-2 text-xs text-brand-700 underline"
                  >
                    プレビュー
                  </Link>
                </td>
                <td className="py-2 text-neutral-600">{p.tier.replace('TIER_', '')}</td>
                <td className="py-2 text-neutral-600">
                  {p.createdById ? (ownerEmail.get(p.createdById) ?? '運営') : '未割当'}
                </td>
                <td className="py-2">
                  {decision.active ? (
                    <>
                      <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-xs text-emerald-700">
                        挿入する
                      </span>
                      <span className="ml-2 text-xs text-neutral-500">
                        {describeFrequency(decision)} ({INSERTION_SOURCE_LABEL[decision.source]})
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-xs text-neutral-700">
                        挿入しない
                      </span>
                      <span className="ml-2 text-xs text-neutral-500">
                        {INSERTION_OFF_LABEL[decision.reason]}
                      </span>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function ContractTable({
  heading,
  empty,
  rows,
}: {
  heading: string;
  empty: string;
  rows: { id: string; name: string; sub: string | null; playerCount: number; adFreeContract: boolean }[];
}) {
  if (rows.length === 0) return <p className="mt-4 text-sm text-neutral-500">{empty}</p>;
  return (
    <table className="mt-4 w-full text-sm">
      <thead className="text-left text-xs text-neutral-500">
        <tr>
          <th className="py-2 font-medium">{heading}</th>
          <th className="py-2 font-medium">担当端末</th>
          <th className="py-2 font-medium">契約</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-neutral-100">
        {rows.map((u) => (
          <tr key={u.id}>
            <td className="py-2 font-medium">
              {u.name}
              {u.sub && <span className="ml-2 text-xs font-normal text-neutral-500">{u.sub}</span>}
            </td>
            <td className="py-2 text-neutral-600">{u.playerCount} 台</td>
            <td className="py-2">
              <form
                action={setAdFreeContract.bind(null, u.id)}
                key={`${u.id}-${u.adFreeContract}`}
                className="flex items-center gap-3"
              >
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    name="adFreeContract"
                    defaultChecked={u.adFreeContract}
                    className="h-4 w-4"
                  />
                  自社コンテンツのみ (広告を挿入しない)
                </label>
                <SubmitButton variant="secondary" size="sm" pendingText="更新中…">
                  更新
                </SubmitButton>
              </form>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-4">
      <div className="text-xs text-neutral-500">{label}</div>
      <div className={'mt-1 text-xl font-semibold ' + (warn ? 'text-amber-700' : '')}>{value}</div>
    </div>
  );
}

// 重み / 有効 / 対象ティア / 掲載期間 / チェーン指定。tiers が空 = 全ティア。
// 「有効」は手動の ON/OFF、掲載期間は予約 (期間外は有効でも出ない)。MCP も同じ項目を編集する。
function PoolFields({
  weight,
  enabled,
  tiers,
  startAt,
  endAt,
  targetMode,
  targetAdminIds,
  chains,
  filler,
  dayparts,
}: {
  // 代わりの内容 (流せる広告が無いときに流す。テニスニュースなど。制限モードの施設だけ)
  filler: boolean;
  // 流す時間帯 (制限モードの施設だけ。空 = 終日)
  dayparts: string[];
  weight: number;
  enabled: boolean;
  tiers: string[];
  startAt: Date | null;
  endAt: Date | null;
  targetMode: string;
  targetAdminIds: string[];
  chains: { id: string; name: string }[];
}) {
  return (
    <>
      <label className="flex items-center gap-1">
        重み
        <input
          type="number"
          name="weight"
          min={1}
          max={10}
          required
          defaultValue={weight}
          className={`${INPUT} w-16`}
        />
      </label>
      <span className="flex items-center gap-2 text-xs text-neutral-600">
        ティア
        {TIERS.map((t) => (
          <label key={t} className="flex items-center gap-1">
            <input
              type="checkbox"
              name={`tier_${t}`}
              defaultChecked={tiers.length === 0 || tiers.includes(t)}
              className="h-3.5 w-3.5"
            />
            {t.replace('TIER_', '')}
          </label>
        ))}
      </span>
      <label className="flex items-center gap-1 text-xs text-neutral-600">
        <input type="checkbox" name="enabled" defaultChecked={enabled} className="h-3.5 w-3.5" />
        有効
      </label>
      <label className="flex items-center gap-1 text-xs text-neutral-600" title="流せる広告が無いときだけ流す (制限モードの施設)">
        <input type="checkbox" name="filler" defaultChecked={filler} className="h-3.5 w-3.5" />
        代わりの内容
      </label>
      <span className="flex items-center gap-2 text-xs text-neutral-600" title="制限モードの施設で流す時間帯。どれも選ばない = 終日">
        時間帯
        {(['MORNING', 'DAY', 'NIGHT'] as const).map((d) => (
          <label key={d} className="flex items-center gap-1">
            <input type="checkbox" name={`daypart_${d}`} defaultChecked={dayparts.includes(d)} className="h-3.5 w-3.5" />
            {DAYPART_LABEL[d]}
          </label>
        ))}
      </span>
      <span className="flex w-full flex-wrap items-center gap-2 text-xs text-neutral-600">
        掲載期間 (日本時間)
        <input
          type="datetime-local"
          name="startAt"
          defaultValue={toJstInputValue(startAt)}
          className={INPUT}
        />
        〜
        <input
          type="datetime-local"
          name="endAt"
          defaultValue={toJstInputValue(endAt)}
          className={INPUT}
        />
        <span className="text-neutral-400">空欄 = 制限なし</span>
      </span>
      <span className="flex w-full flex-wrap items-center gap-2 text-xs text-neutral-600">
        チェーン
        <select name="targetMode" defaultValue={targetMode} className={INPUT}>
          <option value="ALL">全チェーン</option>
          <option value="INCLUDE">選んだチェーンだけ</option>
          <option value="EXCLUDE">選んだチェーン以外</option>
        </select>
        {chains.map((c) => (
          <label key={c.id} className="flex items-center gap-1">
            <input
              type="checkbox"
              name="targetAdminId"
              value={c.id}
              defaultChecked={targetAdminIds.includes(c.id)}
              className="h-3.5 w-3.5"
            />
            {c.name}
          </label>
        ))}
      </span>
    </>
  );
}
