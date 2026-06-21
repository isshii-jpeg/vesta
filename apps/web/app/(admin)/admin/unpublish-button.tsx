'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { unpublishQuickItem } from './local-actions';

// 直近公開リストの 1 行ごとに付く「× 削除」ボタン。
// 確認ダイアログを出してから unpublishQuickItem を呼ぶ。
export function UnpublishButton({ adId, title }: { adId: string; title: string }) {
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  const onClick = () => {
    if (!confirm(`「${title}」を公開停止して削除しますか?`)) return;
    startTransition(async () => {
      try {
        await unpublishQuickItem(adId);
        router.refresh();
      } catch (e) {
        alert(e instanceof Error ? e.message : '削除に失敗しました');
      }
    });
  };

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={pending}
      className="rounded border border-neutral-300 px-2 py-1 text-xs text-neutral-700 hover:border-brand-500 hover:bg-brand-50 hover:text-brand-700 disabled:opacity-40"
    >
      {pending ? '削除中…' : '× 削除'}
    </button>
  );
}
