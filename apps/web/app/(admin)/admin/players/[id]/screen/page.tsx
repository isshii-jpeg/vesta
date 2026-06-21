import { notFound } from 'next/navigation';
import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import { requireAdmin } from '@/lib/auth';
import { ScreenViewerClient } from './viewer-client';

export const dynamic = 'force-dynamic';

export default async function PlayerScreenPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireAdmin();
  const { id } = await params;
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
          動画再生中はハードウェアアクセラレーション領域が黒く写ることがあります。
        </p>
      </div>

      <ScreenViewerClient
        playerId={player.id}
        initialLastCapturedAt={player.lastScreenshotAt?.toISOString() ?? null}
      />
    </div>
  );
}
