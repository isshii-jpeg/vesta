// 制限モードの施設に共通の決まり (MatchUp 専用)。
//   - 流す時間帯の区切り (朝 / 昼〜夕方 / 夜)。施設の素材と MatchUp の枠で同じ区切りを使う
//   - 秒数で数える割り込み (施設の内容 n 秒ごとに MatchUp の枠 m 秒、長い動画は途中で止めて入れる)
// どの施設を制限モードにするかは「管理者」画面で切り替える。

import Link from 'next/link';
import { requireGlobalAdmin } from '@/lib/auth';
import { getSetting } from '@/lib/app-settings';
import { describeDayparts } from '@/lib/dayparts';
import { prisma } from '@/lib/prisma';
import { SubmitButton } from '@/components/submit-button';
import { saveDayparts, saveTimedInsertion } from './actions';

export const dynamic = 'force-dynamic';

const HOURS = Array.from({ length: 23 }, (_, i) => i + 1);

export default async function FacilityRulesPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; error?: string }>;
}) {
  await requireGlobalAdmin();
  const { ok, error } = await searchParams;
  const [dp, rules, restrictedChains] = await Promise.all([
    getSetting('dayparts'),
    getSetting('adInsertion.rules'),
    prisma.user.findMany({
      where: { role: 'LOCAL_ADMIN', facilityRestricted: true },
      select: { id: true, email: true },
      orderBy: { email: 'asc' },
    }),
  ]);
  const ranges = describeDayparts(dp);
  const t = rules.timed;
  const input = 'mt-1 block w-28 rounded border border-neutral-300 px-2 py-1.5 text-sm';

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">施設の決まり</h1>
        <p className="mt-1 text-sm text-neutral-600">
          制限モードの施設に共通の決まりです。制限モードのオン・オフは{' '}
          <Link href="/admin/admins" className="text-brand-700 hover:underline">
            管理者
          </Link>{' '}
          画面で施設ごとに切り替えます。
        </p>
        <p className="mt-2 text-sm text-neutral-600">
          いま制限モードの施設:{' '}
          {restrictedChains.length === 0
            ? 'なし'
            : restrictedChains.map((c) => c.email).join('、')}
        </p>
      </div>
      {ok && <p className="rounded bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{ok}</p>}
      {error && <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}

      <section className="rounded-lg border border-neutral-200 bg-white p-6">
        <h2 className="text-lg font-semibold">流す時間帯の区切り</h2>
        <p className="mt-1 text-sm text-neutral-600">
          朝 {ranges.MORNING} / 昼〜夕方 {ranges.DAY} / 夜 {ranges.NIGHT}。施設が素材ごとに選ぶ時間帯と、
          MatchUp の枠の時間帯の両方に使います。
        </p>
        <form action={saveDayparts} className="mt-4 flex flex-wrap items-end gap-4">
          <label className="text-sm">
            朝の終わり (昼の始まり)
            <select name="morningEndHour" defaultValue={dp.morningEndHour} className={input}>
              {HOURS.map((h) => (
                <option key={h} value={h}>
                  {h}:00
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            夜の始まり
            <select name="nightStartHour" defaultValue={dp.nightStartHour} className={input}>
              {HOURS.map((h) => (
                <option key={h} value={h}>
                  {h}:00
                </option>
              ))}
            </select>
          </label>
          <SubmitButton pendingText="保存中…">保存</SubmitButton>
        </form>
      </section>

      <section className="rounded-lg border border-neutral-200 bg-white p-6">
        <h2 className="text-lg font-semibold">MatchUp の枠の割り込み</h2>
        <p className="mt-1 text-sm text-neutral-600">
          施設の内容が決まった秒数流れるごとに、MatchUp の枠を入れます。素材が 1 つだけでも、くり返した秒数を足して数えます。
          長い動画は途中で止めて枠を入れ、続きから流します。流せる広告が無いときは「代わりの内容」(広告挿入で代わりの内容に
          した素材) を流します。広告挿入の全体スイッチがオフのとき・「自社コンテンツのみ」契約の施設には入りません。
        </p>
        {!rules.enabled && (
          <p className="mt-2 rounded bg-amber-50 px-3 py-2 text-sm text-amber-900">
            いま広告挿入の全体スイッチがオフなので、どの端末にも入りません (
            <Link href="/admin/ad-insertion" className="underline">
              広告挿入
            </Link>
            )。
          </p>
        )}
        <form action={saveTimedInsertion} className="mt-4 grid gap-4 sm:grid-cols-2">
          <label className="text-sm">
            施設の内容 (秒ごと)
            <input type="number" name="facilitySec" min={5} max={600} defaultValue={t.facilitySec} className={input} />
          </label>
          <label className="text-sm">
            MatchUp の枠 (秒)
            <input type="number" name="matchupSec" min={5} max={300} defaultValue={t.matchupSec} className={input} />
          </label>
          <label className="text-sm">
            長い動画を止める間隔 (秒)
            <input
              type="number"
              name="midRollEverySec"
              min={30}
              max={1800}
              defaultValue={t.midRollEverySec}
              className={input}
            />
          </label>
          <label className="text-sm">
            そのとき入れる枠 (秒)
            <input type="number" name="midRollSec" min={5} max={300} defaultValue={t.midRollSec} className={input} />
          </label>
          <div className="sm:col-span-2">
            <SubmitButton pendingText="保存中…">保存</SubmitButton>
          </div>
        </form>
      </section>
    </div>
  );
}
