// 営業時間の変更依頼 (MatchUp 専用)。制限モードの施設の本部が出した依頼を確認して、
// 承認 (端末の営業スケジュールにそのまま反映) か差し戻しをする。

import Link from 'next/link';
import { requireGlobalAdmin } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { describeSchedule, parseSchedule, perDayToRules } from '@/lib/schedule';
import type { PlayerScheduleInput } from '@/lib/admin-ops/players-core';
import { SubmitButton } from '@/components/submit-button';
import { decideScheduleRequest } from './actions';

export const dynamic = 'force-dynamic';

const STATUS_LABEL = { PENDING: '確認待ち', APPROVED: '承認', REJECTED: '差し戻し', CANCELLED: '取り下げ' } as const;
const DAY = ['日', '月', '火', '水', '木', '金', '土'];

// 依頼の内容 (フォームの入力そのまま) を読める文にする
function describeRequest(raw: unknown): string {
  const input = raw as PlayerScheduleInput;
  if (!input || input.alwaysOn) return '常時稼働 (休止しない)';
  const days = [...input.days].sort((a, b) => a.dayOfWeek - b.dayOfWeek);
  const active = new Set(days.map((d) => d.dayOfWeek));
  const parts = days.map((d) => `${DAY[d.dayOfWeek]} ${d.from ?? '?'}〜${d.to ?? '?'}`);
  const off = DAY.filter((_, i) => !active.has(i));
  return parts.join(' / ') + (off.length ? ` (休み: ${off.join('・')})` : '');
}

export default async function ScheduleRequestsPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; error?: string }>;
}) {
  await requireGlobalAdmin();
  const { ok, error } = await searchParams;
  const rows = await prisma.scheduleChangeRequest.findMany({
    orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    take: 100,
    include: {
      player: { select: { id: true, name: true, location: true } },
      requestedBy: { select: { email: true } },
    },
  });
  const pending = rows.filter((r) => r.status === 'PENDING');
  const done = rows.filter((r) => r.status !== 'PENDING').slice(0, 30);
  void perDayToRules;

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">営業時間の変更依頼</h1>
        <p className="mt-1 text-sm text-neutral-600">
          制限モードの施設の本部から届いた依頼です。承認すると、その内容が端末の営業スケジュールに
          すぐ反映されます (1 分ほどで端末に届きます)。
        </p>
      </div>
      {ok && <p className="rounded bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{ok}</p>}
      {error && <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">確認待ち ({pending.length})</h2>
        {pending.length === 0 && (
          <p className="rounded-md border border-dashed border-neutral-300 p-6 text-center text-sm text-neutral-500">
            確認待ちの依頼はありません
          </p>
        )}
        {pending.map((r) => (
          <div key={r.id} className="rounded-lg border border-amber-300 bg-white p-5 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <Link href={`/admin/players/${r.player.id}`} className="font-semibold hover:underline">
                {r.player.location || r.player.name}
              </Link>
              <span className="text-xs text-neutral-500">
                {r.createdAt.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })} · {r.requestedBy.email}
              </span>
            </div>
            <dl className="mt-3 grid gap-1 sm:grid-cols-[6rem_1fr]">
              <dt className="text-neutral-500">いま</dt>
              <dd>{describeSchedule(parseSchedule(r.beforeJson))}</dd>
              <dt className="text-neutral-500">依頼</dt>
              <dd className="font-medium">{describeRequest(r.scheduleJson)}</dd>
              {r.note && (
                <>
                  <dt className="text-neutral-500">ひとこと</dt>
                  <dd className="whitespace-pre-wrap">{r.note}</dd>
                </>
              )}
            </dl>
            <form className="mt-4 flex flex-wrap items-end gap-2">
              <label className="min-w-[16rem] flex-1">
                <span className="text-xs text-neutral-600">施設へのひとこと (差し戻すときの理由など・任意)</span>
                <input
                  name="decisionNote"
                  maxLength={500}
                  className="mt-1 block w-full rounded border border-neutral-300 px-2 py-1.5 text-sm"
                />
              </label>
              <SubmitButton formAction={decideScheduleRequest.bind(null, r.id, 'APPROVED')} pendingText="反映中…">
                承認して反映
              </SubmitButton>
              <SubmitButton
                variant="secondary"
                formAction={decideScheduleRequest.bind(null, r.id, 'REJECTED')}
                pendingText="処理中…"
              >
                差し戻す
              </SubmitButton>
            </form>
          </div>
        ))}
      </section>

      {done.length > 0 && (
        <section>
          <h2 className="text-lg font-semibold">これまでの依頼</h2>
          <table className="mt-3 w-full text-left text-sm">
            <thead className="text-xs text-neutral-500">
              <tr>
                <th className="py-1">日時</th>
                <th>端末</th>
                <th>内容</th>
                <th>結果</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {done.map((r) => (
                <tr key={r.id}>
                  <td className="py-2 pr-2 text-xs text-neutral-500">
                    {r.createdAt.toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo' })}
                  </td>
                  <td className="pr-2">{r.player.location || r.player.name}</td>
                  <td className="pr-2 text-xs">{describeRequest(r.scheduleJson)}</td>
                  <td className="text-xs">
                    {STATUS_LABEL[r.status]}
                    {r.decisionNote && <span className="block text-neutral-500">{r.decisionNote}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
