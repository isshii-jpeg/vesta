// 変更履歴 (MatchUp 専用)。全端末の設定変更 (誰が・いつ・何を) を新しい順に並べ、
// 前の値が記録されている変更は「元に戻す」で戻せる。プレイリストの中身の変更も下に並べる。

import Link from 'next/link';
import { requireGlobalAdmin } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { loadPlayerSettingChanges } from '@/lib/player-settings-audit';
import { SubmitButton } from '@/components/submit-button';
import { revertSettingChange } from './actions';

export const dynamic = 'force-dynamic';

const OP_JA: Record<string, string> = {
  request: '依頼',
  approve: '承認',
  reject: '差し戻し',
  cancel: '取り下げ',
  start: '出した',
  stop: '止めた',
};

const PLAYLIST_OP: Record<string, string> = {
  add: '追加',
  remove: '削除',
  reorder: '並べ替え',
  update: '設定変更',
};

function fmt(d: Date) {
  return d.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export default async function HistoryPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; error?: string }>;
}) {
  await requireGlobalAdmin();
  const { ok, error } = await searchParams;
  const [changes, playlistRows, otherRows] = await Promise.all([
    loadPlayerSettingChanges(null, 100),
    prisma.auditLog.findMany({
      where: { action: 'PLAYLIST_ITEM_CHANGED' },
      orderBy: { occurredAt: 'desc' },
      take: 50,
      select: { id: true, occurredAt: true, userEmail: true, targetId: true, metaJson: true },
    }),
    prisma.auditLog.findMany({
      where: {
        action: {
          in: ['FACILITY_RESTRICTION_CHANGED', 'SCHEDULE_REQUEST_CHANGED', 'EMERGENCY_NOTICE_CHANGED', 'SETTINGS_REVERTED'],
        },
      },
      orderBy: { occurredAt: 'desc' },
      take: 50,
      select: { id: true, occurredAt: true, userEmail: true, action: true, metaJson: true },
    }),
  ]);
  const playerIds = [...new Set(changes.map((c) => c.playerId))];
  const playlistIds = [...new Set(playlistRows.map((r) => r.targetId).filter((x): x is string => !!x))];
  const [players, playlists] = await Promise.all([
    prisma.player.findMany({ where: { id: { in: playerIds } }, select: { id: true, name: true, location: true } }),
    prisma.playlist.findMany({ where: { id: { in: playlistIds } }, select: { id: true, name: true } }),
  ]);
  const playerName = new Map(players.map((p) => [p.id, p.location || p.name]));
  const playlistName = new Map(playlists.map((p) => [p.id, p.name]));
  const OTHER_LABEL: Record<string, string> = {
    FACILITY_RESTRICTION_CHANGED: '制限モード',
    SCHEDULE_REQUEST_CHANGED: '営業時間の依頼',
    EMERGENCY_NOTICE_CHANGED: '緊急のお知らせ',
    SETTINGS_REVERTED: '元に戻す',
  };
  const cell = 'py-2 pr-3 align-top';

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold">変更履歴</h1>
        <p className="mt-1 text-sm text-neutral-600">
          端末の設定を、誰がいつ変えたかの記録です。「元に戻す」はその変更の前の値に書き戻します
          (戻したこと自体も記録され、さらに戻せます)。
        </p>
      </div>
      {ok && <p className="rounded bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{ok}</p>}
      {error && <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}

      <section className="rounded-lg border border-neutral-200 bg-white p-5">
        <h2 className="text-lg font-semibold">端末の設定</h2>
        <table className="mt-3 w-full text-left text-sm">
          <thead className="text-xs text-neutral-500">
            <tr>
              <th className="py-1">日時</th>
              <th>端末</th>
              <th>項目</th>
              <th>変更</th>
              <th>変えた人</th>
              <th />
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {changes.map((c) => (
              <tr key={c.id}>
                <td className={`${cell} whitespace-nowrap text-xs text-neutral-500`}>{fmt(c.at)}</td>
                <td className={cell}>
                  <Link href={`/admin/players/${c.playerId}`} className="hover:underline">
                    {playerName.get(c.playerId) ?? '(削除済み)'}
                  </Link>
                </td>
                <td className={cell}>{c.field}</td>
                <td className={`${cell} text-xs`}>{c.summary}</td>
                <td className={`${cell} text-xs text-neutral-500`}>{c.by}</td>
                <td className={cell}>
                  {c.revertable && playerName.has(c.playerId) && (
                    <form action={revertSettingChange.bind(null, c.id)}>
                      <SubmitButton variant="secondary" size="sm" pendingText="戻し中…">
                        元に戻す
                      </SubmitButton>
                    </form>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {changes.length === 0 && <p className="mt-3 text-sm text-neutral-500">記録はまだありません</p>}
      </section>

      <section className="rounded-lg border border-neutral-200 bg-white p-5">
        <h2 className="text-lg font-semibold">プレイリストの中身</h2>
        <p className="mt-1 text-xs text-neutral-500">素材の追加・削除・並べ替えなど (戻すときはプレイリスト画面で直します)</p>
        <ul className="mt-3 divide-y divide-neutral-100 text-sm">
          {playlistRows.map((r) => {
            const m = (r.metaJson ?? {}) as Record<string, unknown>;
            return (
              <li key={r.id} className="flex flex-wrap gap-x-3 py-2">
                <span className="text-xs text-neutral-500">{fmt(r.occurredAt)}</span>
                {r.targetId ? (
                  <Link href={`/admin/playlists/${r.targetId}`} className="hover:underline">
                    {playlistName.get(r.targetId) ?? '(削除済み)'}
                  </Link>
                ) : null}
                <span>{PLAYLIST_OP[String(m.op)] ?? String(m.op ?? '')}</span>
                {typeof m.adTitle === 'string' && <span className="text-neutral-600">「{m.adTitle}」</span>}
                <span className="text-xs text-neutral-500">{r.userEmail ?? 'システム'}</span>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="rounded-lg border border-neutral-200 bg-white p-5">
        <h2 className="text-lg font-semibold">施設の操作</h2>
        <ul className="mt-3 divide-y divide-neutral-100 text-sm">
          {otherRows.map((r) => {
            const m = (r.metaJson ?? {}) as Record<string, unknown>;
            const detail =
              typeof m.message === 'string'
                ? `「${m.message}」${typeof m.op === 'string' ? ` を${OP_JA[m.op] ?? m.op}` : ''}`
                : typeof m.op === 'string'
                  ? (OP_JA[m.op] ?? m.op)
                  : typeof m.after === 'boolean'
                    ? `${String(m.email ?? '')} ${m.after ? 'オン' : 'オフ'}`
                    : '';
            return (
              <li key={r.id} className="flex flex-wrap gap-x-3 py-2">
                <span className="text-xs text-neutral-500">{fmt(r.occurredAt)}</span>
                <span className="font-medium">{OTHER_LABEL[r.action] ?? r.action}</span>
                <span className="text-neutral-600">{detail}</span>
                <span className="text-xs text-neutral-500">{r.userEmail ?? 'システム'}</span>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
