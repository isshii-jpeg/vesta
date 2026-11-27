'use client';

// 「今日のレポート」メール受信のオン/オフ切替。チェックした瞬間に保存する。
import { useState, useTransition } from 'react';
import { setDailyReportEnabled } from './settings-actions';

export function DailyReportToggle({
  initialEnabled,
  emailConfigured,
}: {
  initialEnabled: boolean;
  emailConfigured: boolean;
}) {
  const [enabled, setEnabled] = useState(initialEnabled);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function toggle() {
    const next = !enabled;
    setEnabled(next); // 楽観的更新
    setError(null);
    startTransition(async () => {
      try {
        await setDailyReportEnabled(next);
      } catch (e) {
        setEnabled(!next); // ロールバック
        setError(e instanceof Error ? e.message : '保存に失敗しました');
      }
    });
  }

  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-4">
      <label className="flex cursor-pointer items-start gap-3">
        <input
          type="checkbox"
          checked={enabled}
          onChange={toggle}
          disabled={pending}
          className="mt-0.5 h-4 w-4 rounded border-neutral-300"
        />
        <span>
          <span className="block text-sm font-medium">今日のレポートをメールで受け取る</span>
          <span className="mt-0.5 block text-xs text-neutral-500">
            毎晩 20 時 (JST) に、稼働端末・追加アセット・プレイリスト更新・再生状況などの日次サマリを
            あなたのメールアドレス宛に送信します。
          </span>
          {enabled && !emailConfigured && (
            <span className="mt-1 block text-xs text-amber-700">
              ⚠ 送信基盤 (Gmail または Resend) が未設定のため、現在は実際には送信されません。
            </span>
          )}
          {error && <span className="mt-1 block text-xs text-brand-700">{error}</span>}
        </span>
      </label>
    </div>
  );
}
