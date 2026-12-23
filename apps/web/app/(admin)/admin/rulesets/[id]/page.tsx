import { notFound } from 'next/navigation';
import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { requireGlobalAdmin } from '@/lib/auth';
import {
  updateDsl,
  attachAdToRuleset,
  detachAdFromRuleset,
  deleteRuleset,
} from '../actions';

const SAMPLE_DSL = JSON.stringify(
  {
    type: 'and',
    rules: [
      { type: 'time_between', fromHour: 18, toHour: 22 },
      { type: 'gender_is', gender: 'FEMALE' },
    ],
  },
  null,
  2,
);

export default async function RulesetDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireGlobalAdmin();
  const { id } = await params;
  const ruleset = await prisma.ruleset.findUnique({
    where: { id },
    include: {
      rulesetAds: {
        include: { ad: { include: { org: true } } },
        orderBy: { priority: 'desc' },
      },
    },
  });
  if (!ruleset) notFound();

  const usedAdIds = new Set(ruleset.rulesetAds.map((r) => r.adId));
  const availableAds = await prisma.ad.findMany({
    where: { status: 'APPROVED', NOT: { id: { in: [...usedAdIds] } } },
    include: { org: true },
    orderBy: { createdAt: 'desc' },
  });

  const dslText = JSON.stringify(ruleset.dslJson, null, 2);

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <Link href="/admin/rulesets" className="text-sm text-neutral-600 hover:underline">
          ← ルールセット一覧
        </Link>
        <h1 className="mt-2 text-2xl font-bold">{ruleset.name}</h1>
      </div>

      <section className="rounded-lg border border-neutral-200 bg-white p-6">
        <h2 className="text-lg font-semibold">DSL</h2>
        <p className="mt-1 text-sm text-neutral-600">
          サポート type: <code>always</code> / <code>never</code> / <code>and</code> /{' '}
          <code>or</code> / <code>not</code> / <code>time_between</code> /{' '}
          <code>day_of_week</code> / <code>age_in</code> / <code>gender_is</code> /{' '}
          <code>attention_at_least</code>
        </p>
        <details className="mt-2 text-xs">
          <summary className="cursor-pointer text-neutral-600">サンプル</summary>
          <pre className="mt-1 overflow-x-auto rounded bg-neutral-50 p-3 text-xs">{SAMPLE_DSL}</pre>
        </details>
        <form
          key={ruleset.updatedAt.toISOString()}
          action={updateDsl.bind(null, ruleset.id)}
          className="mt-4 space-y-3"
        >
          <textarea
            name="dsl"
            defaultValue={dslText}
            rows={10}
            spellCheck={false}
            className="block w-full rounded-md border border-neutral-300 px-3 py-2 font-mono text-sm focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600"
          />
          <button
            type="submit"
            className="rounded-md bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700"
          >
            保存
          </button>
        </form>
      </section>

      <section className="rounded-lg border border-neutral-200 bg-white p-6">
        <h2 className="text-lg font-semibold">候補広告</h2>
        {ruleset.rulesetAds.length === 0 ? (
          <p className="mt-3 text-sm text-neutral-500">広告候補がありません。</p>
        ) : (
          <ul className="mt-4 space-y-2">
            {ruleset.rulesetAds.map((ra) => (
              <li
                key={ra.adId}
                className="flex items-center gap-3 rounded border border-neutral-200 bg-neutral-50 px-3 py-2"
              >
                <span className="rounded bg-white px-2 py-0.5 text-xs font-medium text-neutral-600">
                  P {ra.priority}
                </span>
                <div className="flex-1">
                  <div className="text-sm font-medium">{ra.ad.title}</div>
                  <div className="text-xs text-neutral-600">
                    {ra.ad.org.name} · {ra.ad.mediaType} · {ra.ad.durationSec}秒
                  </div>
                </div>
                <form action={detachAdFromRuleset.bind(null, ruleset.id, ra.adId)}>
                  <button
                    type="submit"
                    className="rounded border border-brand-300 px-2 py-1 text-xs text-brand-700 hover:bg-brand-50"
                  >
                    外す
                  </button>
                </form>
              </li>
            ))}
          </ul>
        )}

        {availableAds.length > 0 && (
          <form
            action={attachAdToRuleset.bind(null, ruleset.id)}
            className="mt-4 flex flex-wrap items-end gap-3"
          >
            <label className="flex-1 min-w-[260px]">
              <span className="text-xs text-neutral-600">広告</span>
              <select
                name="adId"
                required
                className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
              >
                {availableAds.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.title} ({a.org.name})
                  </option>
                ))}
              </select>
            </label>
            <label className="w-24">
              <span className="text-xs text-neutral-600">優先度</span>
              <input
                name="priority"
                type="number"
                min={0}
                max={1000}
                defaultValue={0}
                className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
              />
            </label>
            <button
              type="submit"
              className="rounded-md bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700"
            >
              追加
            </button>
          </form>
        )}
      </section>

      <section className="rounded-lg border border-brand-200 bg-brand-50 p-6">
        <h2 className="text-lg font-semibold text-brand-900">ルールセットを削除</h2>
        <form action={deleteRuleset.bind(null, ruleset.id)} className="mt-3">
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
