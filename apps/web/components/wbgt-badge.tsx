'use client';

// WBGT (暑さ指数) を画面隅に出すバッジ。
// Player runtime と admin プレビューの両方で使う。
//
// - container は absolute / fixed どちらの親にも乗せられるよう position は指定しない。
//   呼び出し側で wrap して位置決めする
// - 警戒レベルに応じて配色 (環境省サイト準拠)
// - 表示要素 (観測点名 / レベルラベル / クレジット) は個別 on/off 可能
// - サイズはプリセット S/M/L/XL + 倍率 sizeScale で決定 (resolveScale でまとめる)

import type { CSSProperties } from 'react';

export type WbgtBadgeProps = {
  prefecture: string;
  spotName?: string | null;
  // null = データが無い (管理画面のプレビューで実測値が無いとき)。数値は出さず「—」にする
  wbgtC: number | null;
  level: 1 | 2 | 3 | 4 | 5;
  levelLabel: string;
  // 表示要素
  showSpotName: boolean;
  showLevelLabel: boolean;
  showCredit: boolean;
  // 出典表記。取得元 (環境省 / 東京暑さマップ) で文言が変わるのでサーバから渡す。
  // 未指定なら環境省 (長らく唯一の取得元だった) にフォールバックする。
  creditText?: string;
  // バッジ全体の倍率 (1 vmin に対する係数)
  scale: number;
  // 親要素のサイズに対する単位。サイネージは vmin、プレビューは em が便利
  unit?: 'vmin' | 'em';
};

export const DEFAULT_WBGT_CREDIT = 'データ提供: 環境省 熱中症予防情報サイト';

const LEVEL_COLORS: Record<number, { bg: string; fg: string }> = {
  1: { bg: '#0091BB', fg: '#FFFFFF' },
  2: { bg: '#00A1E9', fg: '#FFFFFF' },
  3: { bg: '#FFE100', fg: '#222222' },
  4: { bg: '#FF8C00', fg: '#FFFFFF' },
  5: { bg: '#E60012', fg: '#FFFFFF' },
};

export function WbgtBadge({
  prefecture,
  spotName,
  wbgtC,
  level,
  levelLabel,
  showSpotName,
  showLevelLabel,
  showCredit,
  creditText,
  scale,
  unit = 'vmin',
}: WbgtBadgeProps) {
  const colors = wbgtC === null ? { bg: '#9CA3AF', fg: '#FFFFFF' } : (LEVEL_COLORS[level] ?? LEVEL_COLORS[1]!);
  const u = unit;
  const style: CSSProperties = {
    backgroundColor: colors.bg,
    color: colors.fg,
    padding: `${0.8 * scale}${u} ${1.4 * scale}${u}`,
    borderRadius: `${0.8 * scale}${u}`,
    boxShadow: '0 2px 8px rgba(0,0,0,0.3)',
    fontFamily: 'system-ui, -apple-system, "Hiragino Sans", "Yu Gothic", sans-serif',
    lineHeight: 1.15,
    userSelect: 'none',
    display: 'inline-block',
  };
  return (
    <div
      style={style}
      aria-label={wbgtC === null ? '暑さ指数 データなし' : `暑さ指数 ${wbgtC.toFixed(1)}度 ${levelLabel}`}
    >
      <div style={{ fontSize: `${1.0 * scale}${u}`, opacity: 0.85 }}>
        {showSpotName && spotName ? `${prefecture} ${spotName} 暑さ指数` : `${prefecture} 暑さ指数`}
      </div>
      <div
        style={{
          fontSize: `${3.6 * scale}${u}`,
          fontWeight: 700,
          letterSpacing: '0.02em',
        }}
      >
        {wbgtC === null ? '—' : wbgtC.toFixed(1)}
        {/* ℃ は parent 相対 (em) で数値の 35%。拡大時もバランスを保つ */}
        <span
          style={{
            fontSize: '0.35em',
            marginLeft: '0.25em',
            fontWeight: 600,
            verticalAlign: '0.05em',
          }}
        >
          ℃
        </span>
      </div>
      {showLevelLabel && (
        <div style={{ fontSize: `${1.4 * scale}${u}`, fontWeight: 600 }}>{wbgtC === null ? 'データなし' : levelLabel}</div>
      )}
      {showCredit && (
        <div
          style={{
            fontSize: `${0.7 * scale}${u}`,
            opacity: 0.7,
            marginTop: `${0.3 * scale}${u}`,
          }}
        >
          {creditText ?? DEFAULT_WBGT_CREDIT}
        </div>
      )}
    </div>
  );
}

// 4 隅に置くときの style 計算ヘルパー (parent: position: relative/fixed なコンテナ前提)
export function badgePositionStyle(
  position: 'TOP_RIGHT' | 'BOTTOM_RIGHT' | 'TOP_LEFT' | 'BOTTOM_LEFT',
  margin = '1.5vmin',
): CSSProperties {
  switch (position) {
    case 'TOP_LEFT':
      return { top: margin, left: margin };
    case 'TOP_RIGHT':
      return { top: margin, right: margin };
    case 'BOTTOM_LEFT':
      return { bottom: margin, left: margin };
    case 'BOTTOM_RIGHT':
      return { bottom: margin, right: margin };
  }
}
