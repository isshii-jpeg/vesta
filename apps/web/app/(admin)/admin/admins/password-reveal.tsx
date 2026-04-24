'use client';

import { useState } from 'react';

export function PasswordReveal({ email, password }: { email: string; password: string }) {
  const [copied, setCopied] = useState(false);
  const onCopy = async () => {
    await navigator.clipboard.writeText(password);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <section className="rounded-lg border-2 border-brand-600 bg-brand-50 p-6">
      <h2 className="text-lg font-semibold text-brand-900">⚠️ 新しい管理者の初期パスワード</h2>
      <p className="mt-1 text-sm text-brand-800">
        このパスワードは今だけ表示されます。下のユーザーに伝えてください (本人がログイン後に
        変更してもらうこと推奨)。ページを離れると再表示できません。
      </p>
      <dl className="mt-4 grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 text-sm">
        <dt className="text-brand-700">メール</dt>
        <dd>
          <code className="rounded bg-white px-2 py-0.5 font-mono">{email}</code>
        </dd>
        <dt className="text-brand-700">パスワード</dt>
        <dd className="flex gap-2">
          <code className="flex-1 overflow-x-auto rounded bg-white px-2 py-1 font-mono">
            {password}
          </code>
          <button
            type="button"
            onClick={onCopy}
            className="rounded-md bg-brand-700 px-3 py-1 text-xs font-medium text-white hover:bg-brand-800"
          >
            {copied ? 'コピー済' : 'コピー'}
          </button>
        </dd>
      </dl>
    </section>
  );
}
