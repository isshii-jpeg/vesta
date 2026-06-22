'use client';

// フォーム送信中のボタン状態を一元管理するヘルパー群。
// useFormStatus は <form action={...}> の中で使われたボタンに対して
// 親フォームが送信中かどうかを取得できる React の hook。
//
// 使い方:
//   <form action={updateSomething}>
//     ...inputs...
//     <SubmitButton>保存</SubmitButton>
//   </form>
//
// 送信中は自動で:
//   - 押せなくなる (disabled)
//   - 中身が "<spinner> 送信中…" に置き換わる
//
// 送信が完了したら server action の revalidatePath/redirect により親が再描画される。

import { useFormStatus } from 'react-dom';

type Variant = 'primary' | 'secondary' | 'danger';

const VARIANT_CLASS: Record<Variant, string> = {
  primary:
    'bg-brand-600 text-white hover:bg-brand-700 disabled:opacity-60',
  secondary:
    'border border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-50 disabled:opacity-60',
  danger:
    'bg-brand-700 text-white hover:bg-brand-800 disabled:opacity-60',
};

export function SubmitButton({
  children,
  pendingText = '送信中…',
  variant = 'primary',
  className,
  disabled,
  size = 'md',
  ...rest
}: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'type'> & {
  pendingText?: string;
  variant?: Variant;
  size?: 'sm' | 'md';
}) {
  const { pending } = useFormStatus();
  const sizeClass =
    size === 'sm' ? 'rounded px-2.5 py-1 text-xs' : 'rounded-md px-3 py-2 text-sm font-medium';
  return (
    <button
      type="submit"
      disabled={pending || disabled}
      className={[
        sizeClass,
        VARIANT_CLASS[variant],
        'inline-flex items-center justify-center gap-2 transition disabled:cursor-not-allowed',
        className ?? '',
      ].join(' ')}
      aria-busy={pending}
      {...rest}
    >
      {pending && <Spinner />}
      {pending ? pendingText : children}
    </button>
  );
}

export function Spinner({ size = 14 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="animate-spin"
    >
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" opacity="0.25" />
      <path
        d="M22 12a10 10 0 0 1-10 10"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}
