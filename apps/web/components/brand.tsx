// MatchUp のブランドマーク (テニスボール + スクリーンのアイコン)。
// public 配下の固定アセットを next/image で配信する。
//
// バリアント:
// - icon: アイコンのみ (ヘッダー / サイドバー等の小さい場所で使用)
// - wordmark: アイコン+テキスト (ログイン画面 / 大きめのヒーローで使用)
import Image from 'next/image';

type Variant = 'icon' | 'wordmark';

export function BrandMark({
  size = 24,
  variant = 'icon',
  alt = 'MatchUp',
}: {
  size?: number;
  variant?: Variant;
  alt?: string;
}) {
  if (variant === 'wordmark') {
    // logo-full は約 1211x271 ≈ 4.47:1
    const width = Math.round(size * 4.47);
    return (
      <Image
        src="/logo-full.png"
        alt={alt}
        width={width}
        height={size}
        priority
        className="select-none"
      />
    );
  }
  // logo-icon は 380x271 だが、padding 込みで size×size 枠に object-contain で収める
  return (
    <Image
      src="/logo-icon.png"
      alt={alt}
      width={size}
      height={size}
      priority
      className="select-none"
      style={{ width: size, height: size, objectFit: 'contain' }}
    />
  );
}
