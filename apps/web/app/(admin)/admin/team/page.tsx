import Link from 'next/link';
import { requireLocalAdminOrAbove } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { InviteEditorForm } from './invite-form';
import { EditorRow } from './editor-row';

export const dynamic = 'force-dynamic';

export default async function TeamPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; ok?: string }>;
}) {
  const me = await requireLocalAdminOrAbove();
  const sp = await searchParams;

  // 自分が管轄する端末 (LOCAL_ADMIN は自分作成のみ、ADMIN は全部)
  const myPlayers = await prisma.player.findMany({
    where: me.role === 'ADMIN' ? {} : { createdById: me.id },
    select: { id: true, name: true, location: true },
    orderBy: { name: 'asc' },
  });

  // 自分の店舗管理者 (EDITOR) 一覧
  const editors = await prisma.user.findMany({
    where:
      me.role === 'ADMIN'
        ? { role: 'EDITOR' }
        : { role: 'EDITOR', parentAdminId: me.id },
    include: {
      editorAssignments: { select: { playerId: true } },
      parentAdmin: { select: { email: true } },
    },
    orderBy: { createdAt: 'asc' },
  });

  // チップ表示用の端末名: 自分のスコープ外の端末 (グローバル管理者が割り当てたもの等) も
  // 名前を解決する。myPlayers だけだと「(削除済み)」扱いになってしまう。
  const assignedIds = Array.from(
    new Set(editors.flatMap((e) => e.editorAssignments.map((a) => a.playerId))),
  );
  const assignedPlayers = await prisma.player.findMany({
    where: { id: { in: assignedIds } },
    select: { id: true, name: true },
  });
  const playerNameById = new Map([
    ...myPlayers.map((p) => [p.id, p.name] as const),
    ...assignedPlayers.map((p) => [p.id, p.name] as const),
  ]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">チーム</h1>
          <p className="mt-1 text-sm text-neutral-600">
            自店舗の端末のプレイリストとアセットを管理できる「店舗管理者」を招待・管理します。
          </p>
        </div>
      </div>

      {sp.error && (
        <div className="rounded-lg border border-brand-300 bg-brand-50 p-4 text-sm text-brand-800">
          <strong className="font-semibold">エラー: </strong>
          {sp.error}
        </div>
      )}
      {sp.ok && (
        <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-4 text-sm text-emerald-800">
          {sp.ok}
        </div>
      )}
      {/* 作成フォーム */}
      {myPlayers.length === 0 ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
          店舗管理者を招待するには、先に端末を1台以上登録してください。
          <Link href="/admin/players/new" className="ml-1 underline">
            端末を追加 →
          </Link>
        </div>
      ) : (
        <section className="rounded-xl border border-neutral-200 bg-white p-6">
          <h2 className="text-lg font-semibold">+ 店舗管理者を作成</h2>
          <p className="mt-1 text-sm text-neutral-600">
            ログインID・パスワード・担当端末 (通常は店舗の 1 台) を指定してアカウントを作成します。
            メールアドレスは不要です。
          </p>
          <div className="mt-4">
            <InviteEditorForm players={myPlayers} />
          </div>
        </section>
      )}

      {/* 既存店舗管理者一覧 */}
      <section className="rounded-xl border border-neutral-200 bg-white p-6">
        <h2 className="text-lg font-semibold">店舗管理者 ({editors.length})</h2>
        {editors.length === 0 ? (
          <p className="mt-4 rounded-md border border-dashed border-neutral-300 p-8 text-center text-sm text-neutral-500">
            店舗管理者はまだいません
          </p>
        ) : (
          <ul className="mt-4 divide-y divide-neutral-100">
            {editors.map((e) => (
              <EditorRow
                key={e.id}
                editor={{
                  id: e.id,
                  email: e.email,
                  createdAt: e.createdAt,
                  assignedPlayerIds: e.editorAssignments.map((a) => a.playerId),
                  parentAdminEmail: e.parentAdmin?.email ?? null,
                }}
                allPlayers={myPlayers}
                playerNameById={playerNameById}
                showParentColumn={me.role === 'ADMIN'}
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
