// 端末の「画面の形」と、素材の「その形へのはめ方 (framing)」。
//
// DB にも React にも触らない純粋関数だけを置く。配信 config の解決 (lib/player-config.ts)、
// Web Player の描画 (components/media-frame.tsx)、管理画面のプレビュー・警告の 3 か所が
// 同じ計算を使うため (別実装で近似すると、プレビューと実機の見え方が食い違う)。
//
// 用語:
//   aspect   … 端末で見えるコンテンツ面の比率。"16:9" / "9:16" / "1080:1920" のような "W:H"
//   rotation … 端末 (HDMI 出力) に対してパネルを何度回して設置したか。0 / 90 / 180 / 270
//   rotateBy … 回転を誰がやるか。APP = Android アプリが OS に向きを依頼 / CSS = Web Player が画面ごと回す
//   fit      … 素材の比率が面と違うときのはめ方 (CSS の object-fit と同じ意味)
//   crop     … 比率ごとの切り取り枠 (元素材に対する 0–1 の矩形)。あればその枠を面いっぱいに出す

import { z } from 'zod';

export const ASPECT_PRESETS = [
  { key: '16:9', label: '16:9 横' },
  { key: '9:16', label: '9:16 縦' },
  { key: '4:3', label: '4:3 横' },
  { key: '3:4', label: '3:4 縦' },
  { key: '1:1', label: '1:1 正方形' },
  { key: '21:9', label: '21:9 超横長' },
] as const;

export const FITS = ['contain', 'cover', 'fill', 'none'] as const;
export type Fit = (typeof FITS)[number];
export const FIT_LABELS: Record<Fit, string> = {
  contain: '全体を収める (余白あり)',
  cover: '画面を埋める (はみ出しを切る)',
  fill: '引き伸ばす (比率を無視)',
  none: '原寸で中央',
};

export const ROTATIONS = [0, 90, 180, 270] as const;
export type Rotation = (typeof ROTATIONS)[number];

export type Orientation = 'LANDSCAPE' | 'PORTRAIT' | 'SQUARE';
export const TARGET_ORIENTATIONS = ['ANY', 'LANDSCAPE', 'PORTRAIT'] as const;
export type TargetOrientation = (typeof TARGET_ORIENTATIONS)[number];
export const TARGET_ORIENTATION_LABELS: Record<TargetOrientation, string> = {
  ANY: 'どちらでも',
  LANDSCAPE: '横向け',
  PORTRAIT: '縦向け',
};

// 背景: 'black' / 'blur' / '#rrggbb'
const BackgroundSchema = z.union([
  z.literal('black'),
  z.literal('blur'),
  z.string().regex(/^#[0-9a-fA-F]{6}$/),
]);
export type Background = z.infer<typeof BackgroundSchema>;

// ── 比率 ──────────────────────────────────────────────

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

// "1920:1080" → "16:9"、"16x9" → "16:9"。読めなければ null。
export function normalizeAspect(input: string): string | null {
  const m = input.trim().match(/^(\d{1,5})\s*[:x×]\s*(\d{1,5})$/);
  if (!m) return null;
  const w = Number(m[1]);
  const h = Number(m[2]);
  if (w <= 0 || h <= 0) return null;
  const g = gcd(w, h);
  return `${w / g}:${h / g}`;
}

export function aspectRatio(key: string): number {
  const [w, h] = key.split(':').map(Number);
  return w && h ? w / h : 16 / 9;
}

export function orientationOfRatio(ratio: number): Orientation {
  if (ratio > 1.05) return 'LANDSCAPE';
  if (ratio < 1 / 1.05) return 'PORTRAIT';
  return 'SQUARE';
}

// 素材の縦横 (幅・高さ) から、アップロード時の targetOrientation の初期値を決める
export function suggestTargetOrientation(w: number | null, h: number | null): TargetOrientation {
  if (!w || !h) return 'ANY';
  const o = orientationOfRatio(w / h);
  return o === 'SQUARE' ? 'ANY' : o;
}

export function matchesTargetOrientation(target: string | null | undefined, aspect: string): boolean {
  if (!target || target === 'ANY') return true;
  const o = orientationOfRatio(aspectRatio(aspect));
  return o === 'SQUARE' || o === target;
}

// 比率 key を、長辺 longSide px の面のピクセル寸法にする (警告の判定用の目安)
export function stagePixels(aspect: string, longSide = 1920): { w: number; h: number } {
  const r = aspectRatio(aspect);
  return r >= 1
    ? { w: longSide, h: Math.round(longSide / r) }
    : { w: Math.round(longSide * r), h: longSide };
}

// ── 端末の画面設定 (Player.displayJson) ─────────────────

const DisplaySchema = z.object({
  aspect: z.string().optional(),
  rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).optional(),
  rotateBy: z.enum(['APP', 'CSS']).optional(),
  defaultFit: z.enum(FITS).optional(),
  background: BackgroundSchema.optional(),
});

export type DisplayConfig = {
  // false = 一度も設定されていない (従来どおり: 画面いっぱい・16:9 扱い・回転は現地ボタン任せ)
  configured: boolean;
  aspect: string;
  rotation: Rotation;
  rotateBy: 'APP' | 'CSS';
  defaultFit: Fit;
  background: Background;
};

export const DEFAULT_DISPLAY: DisplayConfig = {
  configured: false,
  aspect: '16:9',
  rotation: 0,
  rotateBy: 'APP',
  defaultFit: 'contain',
  background: 'black',
};

export function parseDisplayConfig(raw: unknown): DisplayConfig {
  const r = DisplaySchema.safeParse(raw ?? {});
  if (!r.success) return DEFAULT_DISPLAY;
  const d = r.data;
  const configured = Object.keys(d).length > 0;
  return {
    configured,
    aspect: (d.aspect && normalizeAspect(d.aspect)) || DEFAULT_DISPLAY.aspect,
    rotation: d.rotation ?? 0,
    rotateBy: d.rotateBy ?? 'APP',
    defaultFit: d.defaultFit ?? 'contain',
    background: d.background ?? 'black',
  };
}

// DB に保存する形 (configured は保存しない)
export function serializeDisplayConfig(d: Omit<DisplayConfig, 'configured'>) {
  return {
    aspect: normalizeAspect(d.aspect) ?? DEFAULT_DISPLAY.aspect,
    rotation: d.rotation,
    rotateBy: d.rotateBy,
    defaultFit: d.defaultFit,
    background: d.background,
  };
}

// ── 素材のはめ方 (Ad.framingJson / PlaylistItem.framingOverrideJson) ──

const UnitSchema = z.number().min(0).max(1);
const CropRectSchema = z.object({ x: UnitSchema, y: UnitSchema, w: UnitSchema, h: UnitSchema });
export type CropRect = z.infer<typeof CropRectSchema>;

const FramingSchema = z.object({
  fit: z.enum(FITS).optional(),
  focal: z.object({ x: UnitSchema, y: UnitSchema }).optional(),
  // 比率 key ("9:16") → 切り取り枠
  crops: z.record(CropRectSchema).optional(),
  background: BackgroundSchema.optional(),
});
export type Framing = z.infer<typeof FramingSchema>;

export function parseFraming(raw: unknown): Framing {
  const r = FramingSchema.safeParse(raw ?? {});
  if (!r.success) return {};
  // 幅・高さ 0 の枠や、はみ出した枠は捨てる (描画で割り算するので)
  const crops = Object.fromEntries(
    Object.entries(r.data.crops ?? {}).filter(
      ([k, c]) =>
        normalizeAspect(k) === k && c.w > 0.01 && c.h > 0.01 && c.x + c.w <= 1.0001 && c.y + c.h <= 1.0001,
    ),
  );
  return { ...r.data, crops: Object.keys(crops).length > 0 ? crops : undefined };
}

export function isEmptyFraming(f: Framing): boolean {
  return !f.fit && !f.focal && !f.background && !(f.crops && Object.keys(f.crops).length > 0);
}

export type ResolvedFraming = {
  fit: Fit;
  focal: { x: number; y: number };
  crop: CropRect | null;
  background: Background;
};

// 優先順位: プレイリスト行の上書き > 素材の比率別切り取り > 素材の fit/focal > 端末の既定。
// 切り取り枠があればそれを面いっぱいに出す (fit は使わない)。
export function resolveFraming(
  display: Pick<DisplayConfig, 'aspect' | 'defaultFit' | 'background'>,
  ad: Framing,
  override: Framing = {},
): ResolvedFraming {
  const crop = override.crops?.[display.aspect] ?? ad.crops?.[display.aspect] ?? null;
  return {
    fit: override.fit ?? ad.fit ?? display.defaultFit,
    focal: override.focal ?? ad.focal ?? { x: 0.5, y: 0.5 },
    crop,
    background: override.background ?? ad.background ?? display.background,
  };
}

export function isDefaultResolvedFraming(f: ResolvedFraming): boolean {
  return (
    f.fit === 'contain' &&
    f.focal.x === 0.5 &&
    f.focal.y === 0.5 &&
    f.crop === null &&
    f.background === 'black'
  );
}

// 指紋用の短い文字列 (既定のままなら空文字 = 従来の指紋と一致させる)
export function framingKey(f: ResolvedFraming): string {
  if (isDefaultResolvedFraming(f)) return '';
  const r = (n: number) => Math.round(n * 1000);
  const c = f.crop ? `${r(f.crop.x)},${r(f.crop.y)},${r(f.crop.w)},${r(f.crop.h)}` : '';
  return `${f.fit}/${r(f.focal.x)},${r(f.focal.y)}/${c}/${f.background}`;
}

// 面 (aspect) と同じ比率になる、元素材上の最大の中央枠。切り取りエディタの初期値。
export function centeredCrop(srcW: number, srcH: number, aspect: string, focal = { x: 0.5, y: 0.5 }): CropRect {
  const target = aspectRatio(aspect);
  const src = srcW / srcH;
  let w = 1;
  let h = 1;
  if (src > target) w = target / src;
  else h = src / target;
  const clamp = (v: number, size: number) => Math.min(1 - size, Math.max(0, v - size / 2));
  return { x: clamp(focal.x, w), y: clamp(focal.y, h), w, h };
}

// ── 画質・比率の警告 ─────────────────────────────────

export type QualityIssue = {
  // 素材が面に対して何倍に引き伸ばされるか (1 以下なら問題なし)
  upscale: number;
  lowRes: boolean;
  aspectMismatch: boolean;
};

// 2/3 未満の解像度 (= 1.5 倍超の拡大) で「ぼやける」とみなす
const LOW_RES_UPSCALE = 1.5;
// 比率が 2 割以上違えば「比率が合わない」
const ASPECT_TOLERANCE = 1.2;

export function qualityIssue(
  src: { widthPx: number | null; heightPx: number | null },
  aspect: string,
  framing: ResolvedFraming,
): QualityIssue | null {
  if (!src.widthPx || !src.heightPx) return null;
  const stage = stagePixels(aspect);
  // 実際に画面に出る元素材の範囲 (切り取り枠があればその部分だけ)
  const shownW = src.widthPx * (framing.crop?.w ?? 1);
  const shownH = src.heightPx * (framing.crop?.h ?? 1);
  let upscale: number;
  if (framing.crop || framing.fit === 'cover') upscale = Math.max(stage.w / shownW, stage.h / shownH);
  else if (framing.fit === 'none') upscale = 1;
  else upscale = Math.min(stage.w / shownW, stage.h / shownH);
  const ratio = shownW / shownH / aspectRatio(aspect);
  const aspectMismatch =
    !framing.crop && framing.fit === 'contain' && Math.max(ratio, 1 / ratio) > ASPECT_TOLERANCE;
  return { upscale, lowRes: upscale > LOW_RES_UPSCALE, aspectMismatch };
}

// ── 回転 ─────────────────────────────────────────────

// Android の ActivityInfo.SCREEN_ORIENTATION_* に対応する名前 (APK の MatchUpBridge.setOrientation に渡す)
export function androidOrientationOf(rotation: Rotation): 'LANDSCAPE' | 'PORTRAIT' | 'REVERSE_LANDSCAPE' | 'REVERSE_PORTRAIT' {
  switch (rotation) {
    case 90:
      return 'PORTRAIT';
    case 180:
      return 'REVERSE_LANDSCAPE';
    case 270:
      return 'REVERSE_PORTRAIT';
    default:
      return 'LANDSCAPE';
  }
}

// 素材作成時に保存する寸法まわりの列。寸法が分かれば向き (targetOrientation) の初期値も決める。
export function dimensionFields(widthPx: number | undefined, heightPx: number | undefined) {
  if (!widthPx || !heightPx) return {};
  return {
    widthPx,
    heightPx,
    dimensionsCheckedAt: new Date(),
    targetOrientation: suggestTargetOrientation(widthPx, heightPx),
  };
}
