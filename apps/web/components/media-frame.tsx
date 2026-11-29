'use client';

// 素材を「面」にはめて描くための共通部品。Web Player (app/player/runtime.tsx) と
// 管理画面のプレビューが同じ計算を使う (lib/display.ts の ResolvedFraming を CSS にする)。
//
// 切り取り枠 (crop) はファイルを書き換えず、overflow:hidden の面の中でメディアを拡大・移動して
// 表現する。<img> も <video> も同じやり方で、デコード負荷は変わらない。

import type { CSSProperties, ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { aspectRatio } from '@/lib/display';

export type FramingLike = {
  fit: 'contain' | 'cover' | 'fill' | 'none';
  focal: { x: number; y: number };
  crop: { x: number; y: number; w: number; h: number } | null;
  background: string;
};

// <img> / <video> に付ける style。親は position:relative (または absolute) で overflow:hidden。
// framing が無ければ従来どおり全体を収める。
export function mediaElementStyle(f: FramingLike | null | undefined): CSSProperties {
  if (f?.crop) {
    const c = f.crop;
    return {
      position: 'absolute',
      width: `${100 / c.w}%`,
      height: `${100 / c.h}%`,
      left: `${(-c.x / c.w) * 100}%`,
      top: `${(-c.y / c.h) * 100}%`,
      maxWidth: 'none',
      objectFit: 'fill',
    };
  }
  return {
    position: 'absolute',
    inset: 0,
    width: '100%',
    height: '100%',
    objectFit: f?.fit ?? 'contain',
    objectPosition: f ? `${f.focal.x * 100}% ${f.focal.y * 100}%` : '50% 50%',
  };
}

// 余白の背景。blur は画像だけ (動画を 2 本デコードすると非力な端末の OMX が詰まるので、動画は黒)。
export function FrameBackdrop({
  framing,
  src,
  mediaType,
}: {
  framing: FramingLike | null | undefined;
  src: string | undefined;
  mediaType: string;
}) {
  if (!framing || framing.crop || framing.fit === 'cover' || framing.fit === 'fill') return null;
  if (framing.background === 'blur') {
    if (mediaType !== 'IMAGE' || !src) return null;
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        alt=""
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          filter: 'blur(32px) brightness(0.7)',
          transform: 'scale(1.15)',
        }}
      />
    );
  }
  if (framing.background.startsWith('#')) {
    return <div aria-hidden="true" style={{ position: 'absolute', inset: 0, background: framing.background }} />;
  }
  return null;
}

// 管理画面のプレビュー用: 比率どおりの箱の中に素材をはめて描く (静止表示。動画は先頭フレーム)
export function FramedPreview({
  aspect,
  framing,
  src,
  mediaType,
  className,
  style,
  children,
}: {
  style?: CSSProperties;
  aspect: string;
  framing: FramingLike | null | undefined;
  src: string;
  mediaType: string;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div
      className={className}
      style={{
        position: 'relative',
        overflow: 'hidden',
        background: '#000',
        aspectRatio: String(aspectRatio(aspect)),
        ...style,
      }}
    >
      <FrameBackdrop framing={framing} src={src} mediaType={mediaType} />
      {mediaType === 'VIDEO' ? (
        <video src={src} muted playsInline preload="metadata" style={mediaElementStyle(framing)} />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" style={mediaElementStyle(framing)} />
      )}
      {children}
    </div>
  );
}

export type StageDisplay = {
  aspect: string;
  rotation: 0 | 90 | 180 | 270;
  rotateBy: 'APP' | 'CSS';
};

// 実機の面。display が無い (未設定の端末) ときは従来どおり画面いっぱい・変形なし。
// 設定があるときは:
//   - rotateBy=CSS なら画面ごと回す (Fire TV など OS で回転できない端末向け)
//   - 面の比率の箱を画面中央に最大サイズで置き、余白は黒
// 箱には transform を付けて、中の position:fixed (WBGT バッジ等) が箱の四隅に付くようにする。
export function DisplayStage({ display, children }: { display: StageDisplay | null | undefined; children: ReactNode }) {
  const [vp, setVp] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    if (!display) return;
    const update = () => setVp({ w: window.innerWidth, h: window.innerHeight });
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [display]);

  if (!display || !vp) return <>{children}</>;

  const cssRotate = display.rotateBy === 'CSS' && display.rotation !== 0;
  const sideways = cssRotate && (display.rotation === 90 || display.rotation === 270);
  // 回した後の座標系での利用可能領域
  const availW = sideways ? vp.h : vp.w;
  const availH = sideways ? vp.w : vp.h;
  const r = aspectRatio(display.aspect);
  const boxW = Math.min(availW, availH * r);
  const boxH = boxW / r;

  return (
    <div style={{ position: 'fixed', inset: 0, background: '#000', overflow: 'hidden' }}>
      <div
        style={{
          position: 'absolute',
          left: '50%',
          top: '50%',
          width: availW,
          height: availH,
          transform: `translate(-50%, -50%)${cssRotate ? ` rotate(${display.rotation}deg)` : ''}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <div
          data-display-stage=""
          style={{
            position: 'relative',
            width: boxW,
            height: boxH,
            overflow: 'hidden',
            transform: 'translateZ(0)',
          }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
