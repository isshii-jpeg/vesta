'use client';

// 営業時間内の停止通知 (lib/player-down-alert.ts) の設定。グローバル管理者だけに表示する。
import { useState, useTransition } from 'react';
import type { PlayerDownAlertStatus } from '@/lib/player-down-alert';
import { DOWN_KIND_LABEL } from '@/lib/player-down-alert-shared';
import { savePlayerDownAlert, testPlayerDownAlert } from './actions';

function fmt(iso: string): string {
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function DownAlertForm({ status }: { status: PlayerDownAlertStatus }) {
  const [enabled, setEnabled] = useState(status.enabled);
  const [emails, setEmails] = useState(status.emails.join('\n'));
  const [graceMinutes, setGraceMinutes] = useState(status.graceMinutes);
  const [notifyRecovery, setNotifyRecovery] = useState(status.notifyRecovery);
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, startTransition] = useTransition();

  function save() {
    setMsg(null);
    startTransition(async () => {
      setMsg(await savePlayerDownAlert({ enabled, emails, graceMinutes, notifyRecovery }));
    });
  }

  function test() {
    setMsg(null);
    startTransition(async () => {
      setMsg(await testPlayerDownAlert());
    });
  }

  return (
    <section className="rounded-lg border border-neutral-200 bg-white px-4 py-3 text-sm">
      <div className="flex flex-wrap items-start gap-x-6 gap-y-2">
        <div className="min-w-0 flex-1">
          <p className="font-medium">営業時間内の停止通知 (メール)</p>
          <p className="mt-0.5 text-xs text-neutral-500">
            営業時間になってもオフライン / 休止 (黒画面) のままの端末があれば、下のアドレスへメールで知らせます。5
            分ごとに確認し、同じ停止の通知は 1 回だけ。一度も接続していない端末と、詳細ページで「停止通知を送らない」にした端末は対象外です。
          </p>
          {!status.emailConfigured && (
            <p className="mt-1 text-xs text-amber-700">
              ⚠ 送信基盤 (Gmail または Resend) が未設定のため、現在は実際には送信されません。
            </p>
          )}
        </div>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          有効
        </label>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_auto]">
        <label className="block">
          <span className="text-xs text-neutral-600">通知先メールアドレス (改行・カンマ区切りで複数可、最大 20 件)</span>
          <textarea
            value={emails}
            onChange={(e) => setEmails(e.target.value)}
            rows={2}
            placeholder="ops@example.jp"
            className="mt-1 block w-full rounded-md border border-neutral-300 px-2 py-1.5 font-mono text-xs"
          />
        </label>
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-xs">
            停止が
            <select
              value={graceMinutes}
              onChange={(e) => setGraceMinutes(Number(e.target.value))}
              className="rounded-md border border-neutral-300 px-1.5 py-1"
            >
              {[5, 10, 15, 30, 60].map((m) => (
                <option key={m} value={m}>
                  {m} 分
                </option>
              ))}
            </select>
            続いたら通知
          </label>
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={notifyRecovery} onChange={(e) => setNotifyRecovery(e.target.checked)} />
            復旧したときも通知
          </label>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={save}
          disabled={pending}
          className="rounded-md border border-neutral-300 px-3 py-1.5 text-xs font-medium hover:bg-neutral-50 disabled:opacity-50"
        >
          保存
        </button>
        <button
          type="button"
          onClick={test}
          disabled={pending || status.emails.length === 0}
          title={status.emails.length === 0 ? '先にアドレスを保存してください' : '保存済みのアドレスへテスト送信'}
          className="rounded-md border border-neutral-300 px-3 py-1.5 text-xs hover:bg-neutral-50 disabled:opacity-50"
        >
          テスト送信
        </button>
        {msg && <span className={`text-xs ${msg.ok ? 'text-emerald-700' : 'text-brand-700'}`}>{msg.message}</span>}
      </div>

      {status.excluded.length > 0 && (
        <p className="mt-3 border-t border-neutral-100 pt-2 text-xs text-neutral-500">
          通知の対象外 ({status.excluded.length} 台):{' '}
          {status.excluded.map((e, i) => (
            <span key={e.id}>
              {i > 0 && '、'}
              <a href={`/admin/players/${e.id}`} className="underline">
                {e.name}
              </a>
            </span>
          ))}
          <span className="ml-1">— 端末の詳細ページ「営業スケジュール」欄で切り替えられます</span>
        </p>
      )}

      {status.enabled && status.downNow.length > 0 && (
        <ul className="mt-3 space-y-0.5 border-t border-neutral-100 pt-2 text-xs text-neutral-600">
          {status.downNow.map((d) => (
            <li key={d.id}>
              <span className="font-medium text-neutral-800">{d.name}</span> — {DOWN_KIND_LABEL[d.kind]} ({fmt(d.since)}
              〜) {d.alertSent ? '・通知済み' : '・様子見中'}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
