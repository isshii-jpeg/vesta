'use client';

import { useEffect, useRef, useState } from 'react';
import { issueJsExecCommand, getPlayerCommandStatus } from '../../actions';

type HistoryEntry = {
  id: string;
  payloadJson: unknown;
  issuedAt: Date;
  issuedByEmail: string | null;
  status: string;
  resultJson: unknown;
  completedAt: Date | null;
};

const SNIPPETS: { label: string; code: string }[] = [
  {
    label: '現在の DOM 状態を取得',
    code: `JSON.stringify({
  videos: Array.from(document.querySelectorAll('video')).map(v => ({
    src: v.src.slice(-50),
    currentTime: v.currentTime,
    duration: v.duration,
    paused: v.paused,
    muted: v.muted,
    readyState: v.readyState,
    errorCode: v.error?.code ?? null,
  })),
  images: Array.from(document.querySelectorAll('img')).map(i => ({
    src: i.src.slice(-50),
    naturalWidth: i.naturalWidth,
    complete: i.complete,
  })),
})`,
  },
  {
    label: 'WebView リロード',
    code: `location.reload(); 'reloading'`,
  },
  {
    label: 'localStorage の API キーを確認',
    code: `localStorage.getItem('vesta.player.apiKey')?.slice(0,12) + '...'`,
  },
  {
    label: 'config 再取得結果を表示',
    code: `const r = await fetch('/api/player/config', {
  headers: { Authorization: 'Bearer ' + localStorage.getItem('vesta.player.apiKey') }
});
const d = await r.json();
JSON.stringify({
  items: d.playlist?.items?.length,
  wbgt: !!d.wbgt,
  mode: d.mode,
})`,
  },
];

export function JsConsoleClient({
  playerId,
  initialHistory,
}: {
  playerId: string;
  initialHistory: HistoryEntry[];
}) {
  const [code, setCode] = useState('');
  const [history, setHistory] = useState(initialHistory);
  const [submitting, setSubmitting] = useState(false);
  const [tracking, setTracking] = useState<string | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim() || submitting) return;
    setSubmitting(true);
    try {
      const cmdId = await issueJsExecCommand(playerId, code);
      setTracking(cmdId);
      // 楽観的に履歴に追加
      setHistory((h) => [
        {
          id: cmdId,
          payloadJson: { code },
          issuedAt: new Date(),
          issuedByEmail: 'you',
          status: 'PENDING',
          resultJson: null,
          completedAt: null,
        },
        ...h.slice(0, 19),
      ]);
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    } finally {
      setSubmitting(false);
    }
  };

  // tracking 対象がある間は 2 秒ごとにステータスをポーリング
  useEffect(() => {
    if (!tracking) return;
    const tick = async () => {
      const fresh = await getPlayerCommandStatus(tracking);
      if (!fresh) return;
      setHistory((h) =>
        h.map((e) =>
          e.id === fresh.id
            ? {
                ...e,
                status: fresh.status,
                resultJson: fresh.resultJson,
                completedAt: fresh.completedAt,
              }
            : e,
        ),
      );
      if (fresh.status === 'DONE' || fresh.status === 'FAILED' || fresh.status === 'EXPIRED') {
        setTracking(null);
      }
    };
    void tick();
    pollTimerRef.current = setInterval(tick, 2000);
    return () => {
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    };
  }, [tracking]);

  return (
    <div className="space-y-4">
      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="flex flex-wrap gap-2 text-xs">
          <span className="text-neutral-500">スニペット:</span>
          {SNIPPETS.map((s) => (
            <button
              key={s.label}
              type="button"
              onClick={() => setCode(s.code)}
              className="rounded border border-neutral-300 px-2 py-0.5 hover:bg-neutral-100"
            >
              {s.label}
            </button>
          ))}
        </div>
        <textarea
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="// async コード OK。最後の式の値 (または明示 return) が結果として返ります"
          rows={10}
          spellCheck={false}
          className="w-full rounded-md border border-neutral-300 bg-neutral-950 px-3 py-2 font-mono text-sm text-neutral-100"
        />
        <div className="flex items-center justify-between">
          <p className="text-xs text-neutral-500">
            {tracking
              ? '実行中… 端末の次回 heartbeat 待ち (最大 60 秒)'
              : '実行ボタン → 次回 heartbeat (最大 60 秒) で端末に到達'}
          </p>
          <button
            type="submit"
            disabled={submitting || !code.trim() || !!tracking}
            className="rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-40"
          >
            {submitting ? '送信中…' : '実行'}
          </button>
        </div>
      </form>

      <div className="space-y-2">
        <h2 className="text-sm font-semibold text-neutral-600">実行履歴</h2>
        {history.length === 0 ? (
          <p className="rounded-md border border-dashed border-neutral-300 p-4 text-center text-xs text-neutral-500">
            まだ実行履歴はありません
          </p>
        ) : (
          <ul className="space-y-2">
            {history.map((h) => {
              const code = (h.payloadJson as { code?: string })?.code ?? '';
              const result = h.resultJson as { ok: boolean; result?: string | null; error?: string | null } | null;
              return (
                <li key={h.id} className="rounded-md border border-neutral-200 bg-white p-3">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-neutral-500">
                      {new Date(h.issuedAt).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })} ·{' '}
                      {h.issuedByEmail ?? 'system'}
                    </span>
                    <span
                      className={
                        'rounded px-2 py-0.5 ' +
                        (h.status === 'DONE'
                          ? 'bg-emerald-100 text-emerald-700'
                          : h.status === 'FAILED'
                            ? 'bg-brand-100 text-brand-700'
                            : h.status === 'EXPIRED'
                              ? 'bg-neutral-200 text-neutral-600'
                              : 'bg-amber-100 text-amber-700 animate-pulse')
                      }
                    >
                      {h.status}
                    </span>
                  </div>
                  <pre className="mt-2 max-h-32 overflow-auto rounded bg-neutral-950 p-2 text-[11px] text-neutral-100">
                    {code}
                  </pre>
                  {result && (
                    <pre
                      className={
                        'mt-2 max-h-48 overflow-auto rounded p-2 text-[11px] ' +
                        (result.ok
                          ? 'bg-emerald-50 text-emerald-900'
                          : 'bg-brand-50 text-brand-900')
                      }
                    >
                      {result.ok ? result.result ?? '(undefined)' : result.error ?? '(error)'}
                    </pre>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
