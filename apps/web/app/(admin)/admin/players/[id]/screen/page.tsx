import { notFound } from 'next/navigation';
import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { requireAdmin } from '@/lib/auth';
import { canViewPlayer } from '@/lib/admin-scope';
import { ScreenViewerClient } from './viewer-client';
import { getScreenPlayback } from '@/lib/screen-playback';

export const dynamic = 'force-dynamic';

export default async function PlayerScreenPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requireAdmin();
  const { id } = await params;
  if (!(await canViewPlayer(user, id))) notFound();
  const player = await prisma.player.findUnique({
    where: { id },
    select: { id: true, name: true, lastScreenshotAt: true },
  });
  if (!player) notFound();

  return (
    <div className="max-w-5xl space-y-4">
      <div>
        <Link href={`/admin/players/${id}`} className="text-sm text-neutral-600 hover:underline">
          ← {player.name}
        </Link>
        <h1 className="mt-2 text-2xl font-bold">画面表示</h1>
        <p className="mt-1 text-sm text-neutral-600">
          Player の WebView を 20 秒間隔でキャプチャし、ここに反映します。
          動画はスクリーンショットに写らない (黒くなる) ため、動画の再生中は代わりに再生中の動画と再生位置を表示します。
        </p>
      </div>

      <ScreenViewerClient
        playerId={player.id}
        initialLastCapturedAt={player.lastScreenshotAt?.toISOString() ?? null}
        initialPlayback={await getScreenPlayback(player.id)}
      />
    </div>
  );
}
