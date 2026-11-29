// アップロード直後に出す、素材の寸法と画質の注意。
// フル HD (長辺 1920px) の画面に出したとき 1.5 倍を超えて引き伸ばされる素材は「ぼやける」と伝える。
// 端末ごとの正確な判定 (比率・切り取り込み) は配信先が決まってからプレイリスト・アセット画面で出す。

import { stagePixels } from '@/lib/display';

export function DimensionHint({ dims }: { dims: { widthPx: number; heightPx: number } | null }) {
  if (!dims) return null;
  const landscape = dims.widthPx >= dims.heightPx;
  const stage = stagePixels(landscape ? '16:9' : '9:16');
  const upscale = Math.min(stage.w / dims.widthPx, stage.h / dims.heightPx);
  const low = upscale > 1.5;
  return (
    <p className={'mt-1 text-xs ' + (low ? 'text-amber-700' : 'text-neutral-500')}>
      {dims.widthPx}×{dims.heightPx} px ({landscape ? '横' : '縦'})
      {low &&
        ` — フル HD の画面に出すと約 ${upscale.toFixed(1)} 倍に引き伸ばされ、ぼやけて見えます。長辺 1920px 程度の素材がおすすめです (検索結果のサムネイルではなく元画像を保存してください)。`}
    </p>
  );
}
