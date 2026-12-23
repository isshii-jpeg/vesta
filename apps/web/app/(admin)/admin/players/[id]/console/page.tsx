import { notFound } from 'next/navigation';
import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { requireAdmin, isEditor } from '@/lib/auth';
import { JsConsoleClient } from './console-client';
import { canViewPlayer } from '@/lib/admin-scope';
import { isPlayerRestricted } from '@/lib/facility-restriction';

export const dynamic = 'force-dynamic';

export default async function PlayerConsolePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requireAdmin();
  // JS 実行コンソールは店舗管理者 (EDITOR) には見せない
  if (isEditor(user)) notFound();
  const { id } = await params;
  // 自分の端末だけ。制限モードの施設では JS コンソールは MatchUp だけが使う
  if (!(await canViewPlayer(user, id))) notFound();
  if (user.role !== 'ADMIN' && (await isPlayerRestricted(id))) notFound();
  const player = await prisma.player.findUnique({ where: { id } });
  if (!player) notFound();

  // 過去 20 件の EVAL_JS 履歴を初期表示
  const history = await prisma.playerCommand.findMany({
    where: { playerId: id, type: 'EVAL_JS' },
    orderBy: { issuedAt: 'desc' },
    take: 20,
    select: {
      id: true,
      payloadJson: true,
      issuedAt: true,
      issuedByEmail: true,
      status: true,
      resultJson: true,
      completedAt: true,
    },
  });

  return (
    <div className="max-w-4xl space-y-4">
      <div>
        <Link href={`/admin/players/${id}`} className="text-sm text-neutral-600 hover:underline">
          ← {player.name}
        </Link>
        <h1 className="mt-2 text-2xl font-bold">JS コンソール</h1>
        <p className="mt-1 text-sm text-neutral-600">
          実行したコードは Player の WebView 内 (window/document フルアクセス) で動きます。{' '}
          <strong className="text-brand-700">任意コード実行と等価</strong> — 監査ログに残ります。
        </p>
      </div>

      <JsConsoleClient playerId={id} initialHistory={history} />
    </div>
  );
}
