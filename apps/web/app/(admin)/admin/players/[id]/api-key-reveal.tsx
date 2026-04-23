'use client';

import { useState } from 'react';

export function ApiKeyReveal({ apiKey, playerId }: { apiKey: string; playerId: string }) {
  const [copied, setCopied] = useState(false);

  const onCopy = async () => {
    await navigator.clipboard.writeText(apiKey);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <section className="rounded-lg border-2 border-brand-600 bg-brand-50 p-6">
      <h2 className="text-lg font-semibold text-brand-900">⚠️ 新しい APIキー</h2>
      <p className="mt-1 text-sm text-brand-800">
        この鍵は今だけ表示されます。Player端末に設定した後、このページから離れると再表示できません。
      </p>
      <div className="mt-4 flex gap-2">
        <code className="flex-1 overflow-x-auto rounded bg-white px-3 py-2 font-mono text-sm">
          {apiKey}
        </code>
        <button
          type="button"
          onClick={onCopy}
          className="rounded-md bg-brand-700 px-3 py-2 text-sm font-medium text-white hover:bg-brand-800"
        >
          {copied ? 'コピーしました' : 'コピー'}
        </button>
      </div>
      <p className="mt-3 text-xs text-brand-700">
        端末ID: <code>{playerId}</code>
      </p>
    </section>
  );
}
