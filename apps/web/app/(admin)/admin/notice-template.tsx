'use client';

// お知らせのテンプレートから 1920×1080 の画像を作る (制限モードの施設のクイック公開)。
// ブラウザの canvas で PNG を描き、そのまま通常のアップロードに渡す (サーバ側の処理は増やさない)。

import { useEffect, useRef, useState } from 'react';

const W = 1920;
const H = 1080;

type Template = {
  key: string;
  label: string;
  tag: string;
  bg: string;
  accent: string;
  fg: string;
  heading: string;
  body: string;
};

const TEMPLATES: Template[] = [
  {
    key: 'notice',
    label: 'お知らせ',
    tag: 'お知らせ',
    bg: '#FFFFFF',
    accent: '#C8102E',
    fg: '#1F2937',
    heading: 'お知らせ',
    body: 'ここに内容を書いてください',
  },
  {
    key: 'closed',
    label: '休館・休業',
    tag: '休業のお知らせ',
    bg: '#F8FAFC',
    accent: '#334155',
    fg: '#0F172A',
    heading: '○月○日(○) は休業します',
    body: 'ご不便をおかけしますが、よろしくお願いいたします',
  },
  {
    key: 'hours',
    label: '営業時間の変更',
    tag: '営業時間の変更',
    bg: '#FFFBEB',
    accent: '#B45309',
    fg: '#1C1917',
    heading: '○月○日は 10:00〜17:00',
    body: '通常と営業時間が異なります',
  },
  {
    key: 'event',
    label: 'イベント・募集',
    tag: 'イベント',
    bg: '#ECFDF5',
    accent: '#047857',
    fg: '#052E16',
    heading: '○月○日 ○○大会 参加者募集',
    body: 'お申し込みはフロントまで',
  },
];

// 1 行に収まるよう、幅を超えたら折り返す (日本語は 1 文字ずつ)
function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const ch of para) {
      if (ctx.measureText(line + ch).width > maxWidth && line) {
        lines.push(line);
        line = ch;
      } else {
        line += ch;
      }
    }
    lines.push(line);
  }
  return lines;
}

function draw(canvas: HTMLCanvasElement, t: Template, heading: string, body: string) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const font = '"Hiragino Sans", "Yu Gothic", "Noto Sans JP", system-ui, sans-serif';
  ctx.fillStyle = t.bg;
  ctx.fillRect(0, 0, W, H);
  // 左の帯とラベル
  ctx.fillStyle = t.accent;
  ctx.fillRect(0, 0, 36, H);
  ctx.font = `700 52px ${font}`;
  const tagW = ctx.measureText(t.tag).width + 72;
  ctx.fillRect(140, 130, tagW, 96);
  ctx.fillStyle = '#FFFFFF';
  ctx.textBaseline = 'middle';
  ctx.fillText(t.tag, 176, 180);
  // 見出し
  ctx.fillStyle = t.fg;
  ctx.font = `800 104px ${font}`;
  ctx.textBaseline = 'alphabetic';
  const hLines = wrap(ctx, heading, W - 280).slice(0, 3);
  let y = 400;
  for (const l of hLines) {
    ctx.fillText(l, 140, y);
    y += 132;
  }
  // 本文
  ctx.font = `500 60px ${font}`;
  ctx.fillStyle = t.fg;
  ctx.globalAlpha = 0.85;
  y += 30;
  for (const l of wrap(ctx, body, W - 280).slice(0, 5)) {
    if (y > H - 80) break;
    ctx.fillText(l, 140, y);
    y += 86;
  }
  ctx.globalAlpha = 1;
}

export function NoticeTemplateMaker({
  onDone,
  onCancel,
}: {
  onDone: (file: File, title: string) => void;
  onCancel: () => void;
}) {
  const [tKey, setTKey] = useState(TEMPLATES[0]!.key);
  const t = TEMPLATES.find((x) => x.key === tKey) ?? TEMPLATES[0]!;
  const [heading, setHeading] = useState(t.heading);
  const [body, setBody] = useState(t.body);
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (ref.current) draw(ref.current, t, heading, body);
  }, [t, heading, body]);

  function choose(key: string) {
    const next = TEMPLATES.find((x) => x.key === key) ?? TEMPLATES[0]!;
    setTKey(next.key);
    setHeading(next.heading);
    setBody(next.body);
  }

  function finish() {
    const c = ref.current;
    if (!c) return;
    c.toBlob((blob) => {
      if (!blob) return;
      const name = heading.trim() || t.tag;
      onDone(new File([blob], `${t.key}-${Date.now()}.png`, { type: 'image/png' }), name.slice(0, 200));
    }, 'image/png');
  }

  return (
    <div className="space-y-3 rounded-lg border border-neutral-200 bg-neutral-50 p-4">
      <div className="flex flex-wrap gap-2">
        {TEMPLATES.map((x) => (
          <button
            key={x.key}
            type="button"
            onClick={() => choose(x.key)}
            className={
              'rounded-md px-3 py-1.5 text-sm ' +
              (x.key === tKey
                ? 'bg-brand-600 text-white'
                : 'bg-white text-neutral-700 ring-1 ring-neutral-300 hover:bg-neutral-100')
            }
          >
            {x.label}
          </button>
        ))}
      </div>
      <label className="block">
        <span className="text-xs font-medium text-neutral-600">見出し</span>
        <input
          type="text"
          value={heading}
          maxLength={60}
          onChange={(e) => setHeading(e.target.value)}
          className="mt-1 block w-full rounded border border-neutral-300 px-3 py-2 text-sm"
        />
      </label>
      <label className="block">
        <span className="text-xs font-medium text-neutral-600">本文</span>
        <textarea
          value={body}
          maxLength={200}
          rows={3}
          onChange={(e) => setBody(e.target.value)}
          className="mt-1 block w-full rounded border border-neutral-300 px-3 py-2 text-sm"
        />
      </label>
      <canvas
        ref={ref}
        width={W}
        height={H}
        className="w-full rounded border border-neutral-300"
        aria-label="できあがりの見本"
      />
      <div className="flex gap-2">
        <button
          type="button"
          onClick={finish}
          className="rounded-md bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"
        >
          この画像を使う
        </button>
        <button type="button" onClick={onCancel} className="rounded-md px-3 py-2 text-sm text-neutral-600 hover:bg-neutral-100">
          やめる
        </button>
      </div>
    </div>
  );
}
