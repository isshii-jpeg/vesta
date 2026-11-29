// アセット一覧の各表示 (アイコン / リスト / カラム) に出す「はめ方」への導線と、解像度の注意。
// 端末ごとの正確な判定ははめ方エディタで出す。ここではフル HD に対して小さすぎる素材だけ目印を付ける。

import Link from 'next/link';
import { stagePixels } from '@/lib/display';

export function FramingLink({
  asset,
  className,
}: {
  asset: { id: string; mediaType: string; widthPx: number | null; heightPx: number | null };
  className?: string;
}) {
  if (asset.mediaType === 'HTML') return null;
  let low = false;
  if (asset.widthPx && asset.heightPx) {
    const stage = stagePixels(asset.widthPx >= asset.heightPx ? '16:9' : '9:16');
    low = Math.min(stage.w / asset.widthPx, stage.h / asset.heightPx) > 1.5;
  }
  return (
    <span className={className}>
      {asset.widthPx && asset.heightPx && (
        <span className={low ? 'text-amber-700' : 'text-neutral-500'} title={low ? 'フル HD の画面ではぼやけて見えます' : undefined}>
          {asset.widthPx}×{asset.heightPx}
          {low && ' ⚠低解像度'}
        </span>
      )}
      <Link href={`/admin/assets/${asset.id}/framing`} className="ml-1 text-brand-700 hover:underline">
        はめ方 ›
      </Link>
    </span>
  );
}
