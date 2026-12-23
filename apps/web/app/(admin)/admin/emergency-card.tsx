'use client';

// 緊急のお知らせカード (本部のダッシュボード)。選んだ端末の画面いっぱいに文字のお知らせを出し、
// 60 分で自動的に消える。出ているお知らせはここから止められる。

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { startEmergencyNotice, stopEmergencyNotice } from './local-actions';

export type ActiveEmergency = { id: string; message: string; endsAtLabel: string; playerCount: number };

export function EmergencyCard({
  devices,
  active,
}: {
  devices: { id: string; name: string; location: string | null }[];
  active: ActiveEmergency[];
}) {
  const [message, setMessage] = useState('');
  const [selected, setSelected] = useState<Set<string>>(() => new Set(devices.map((d) => d.id)));
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();

  function toggle(id: string) {
    setSelected((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  return (
    <section className="rounded-xl border border-red-200 bg-white p-6">
      <h2 className="text-lg font-semibold">緊急のお知らせ</h2>
      <p className="mt-1 text-sm text-neutral-600">
        選んだ端末の画面いっぱいに文字のお知らせを出します。1 分ほどで画面に出て、60 分たつと自動で消えます。
      </p>

      {active.length > 0 && (
        <ul className="mt-4 space-y-2">
          {active.map((a) => (
            <li
              key={a.id}
              className="flex items-center justify-between gap-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-900"
            >
              <span className="min-w-0">
                <span className="font-medium">表示中:</span> {a.message}
                <span className="ml-2 text-xs text-red-700">
                  ({a.playerCount} 台 · {a.endsAtLabel} まで)
                </span>
              </span>
              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    await stopEmergencyNotice(a.id);
                    router.refresh();
                  })
                }
                className="shrink-0 rounded-md bg-white px-3 py-1 text-xs font-medium text-red-700 ring-1 ring-red-300 hover:bg-red-100"
              >
                止める
              </button>
            </li>
          ))}
        </ul>
      )}

      <label className="mt-4 block">
        <span className="text-xs font-medium text-neutral-600">お知らせの文 (120 文字まで)</span>
        <textarea
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          maxLength={120}
          rows={2}
          placeholder="例: 雷のため、屋外コートの使用を中止しています"
          className="mt-1 block w-full rounded border border-neutral-300 px-3 py-2 text-sm"
        />
      </label>
      <div className="mt-3 flex flex-wrap gap-2">
        {devices.map((d) => (
          <label key={d.id} className="flex items-center gap-1.5 rounded border border-neutral-200 px-2 py-1 text-xs">
            <input type="checkbox" checked={selected.has(d.id)} onChange={() => toggle(d.id)} />
            {d.location || d.name}
          </label>
        ))}
      </div>
      {error && <p className="mt-3 text-sm text-red-700">{error}</p>}
      {done && <p className="mt-3 text-sm text-emerald-700">{done}</p>}
      <button
        type="button"
        disabled={pending || message.trim().length === 0 || selected.size === 0}
        onClick={() =>
          start(async () => {
            setError(null);
            setDone(null);
            try {
              const r = await startEmergencyNotice(message.trim(), Array.from(selected));
              setDone(`${r.playerCount} 台に出しました`);
              setMessage('');
              router.refresh();
            } catch (e) {
              setError(e instanceof Error ? e.message : String(e));
            }
          })
        }
        className="mt-4 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-40"
      >
        今すぐ出す ({selected.size} 台)
      </button>
    </section>
  );
}
