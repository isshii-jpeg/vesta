// 素材の「はめ方」: 端末の画面の形 (比率) ごとに、全体を収めるか・埋めるか・どこを切り取るか。
// 編集できるのはグローバル管理者と、その素材を作った管理者・店舗管理者 (ensureCanManageAd)。

import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireAdmin } from '@/lib/auth';
import { ensureCanManageAd } from '@/lib/admin-scope';
import { prisma } from '@/lib/prisma';
import { signMediaUrl } from '@/lib/media-storage';
import { playerIdsUsingAd } from '@/lib/player-refresh';
import { parseDisplayConfig, parseFraming } from '@/lib/display';
import { FramingEditor } from './framing-editor';

export const dynamic = 'force-dynamic';

export default async function AdFramingPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireAdmin();
  const { id } = await params;
  try {
    await ensureCanManageAd(user, id);
  } catch {
    notFound();
  }
  const ad = await prisma.ad.findUnique({
    where: { id },
    select: {
      id: true,
      title: true,
      mediaType: true,
      mediaUrl: true,
      widthPx: true,
      heightPx: true,
      framingJson: true,
      targetOrientation: true,
    },
  });
  if (!ad || ad.mediaType === 'HTML') notFound();

  const [src, playerIds] = await Promise.all([signMediaUrl(ad.mediaUrl, 60 * 60), playerIdsUsingAd(ad.id)]);
  if (!src) notFound();
  const players = await prisma.player.findMany({
    where: { id: { in: playerIds } },
    select: { name: true, displayJson: true },
  });
  // 配信先の端末が使っている比率 (台数つき)。配信先が無くても横と縦は見比べられるようにする
  const byAspect = new Map<string, string[]>();
  for (const p of players) {
    const a = parseDisplayConfig(p.displayJson).aspect;
    byAspect.set(a, [...(byAspect.get(a) ?? []), p.name]);
  }
  for (const a of ['16:9', '9:16']) if (!byAspect.has(a)) byAspect.set(a, []);
  const targets = [...byAspect.entries()]
    .map(([aspect, names]) => ({ aspect, players: names }))
    .sort((a, b) => b.players.length - a.players.length);

  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin/assets" className="text-sm text-neutral-500 hover:text-brand-700">
          ← 素材ライブラリ
        </Link>
        <h1 className="mt-2 text-2xl font-bold">はめ方: {ad.title}</h1>
        <p className="mt-1 text-sm text-neutral-600">
          端末の画面の形 (比率) ごとに、素材をどう表示するかを決めます。保存すると配信先の端末に次の heartbeat (最大 60 秒) で反映されます。
          {ad.widthPx && ad.heightPx ? ` 元素材: ${ad.widthPx}×${ad.heightPx} px` : ''}
        </p>
      </div>
      <FramingEditor
        adId={ad.id}
        src={src}
        mediaType={ad.mediaType}
        dims={ad.widthPx && ad.heightPx ? { w: ad.widthPx, h: ad.heightPx } : null}
        initialFraming={parseFraming(ad.framingJson)}
        initialTargetOrientation={ad.targetOrientation}
        targets={targets}
      />
    </div>
  );
}
