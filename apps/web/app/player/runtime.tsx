'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { PlayerConfig, PlayLogEntry } from '@matchup/shared-types';

const KEY_STORAGE = 'vesta.player.apiKey';
const ROTATION_STORAGE = 'matchup.player.rotation';
const CONFIG_REFRESH_MS = 5 * 60 * 1000; // 5 min
const LOG_FLUSH_MS = 30 * 1000; // 30s
const LOG_FLUSH_THRESHOLD = 10;
const ROTATION_VALUES = [0, 90, 180, 270] as const;
type Rotation = (typeof ROTATION_VALUES)[number];

type PlaylistItem = NonNullable<PlayerConfig['playlist']>['items'][number];

type RuntimeStatus = {
  connected: boolean;
  lastConfigAt: Date | null;
  currentItemIndex: number;
  totalItems: number;
  pendingLogs: number;
  sentLogs: number;
  lastError: string | null;
};

export function PlayerRuntime() {
  const [apiKey, setApiKey] = useState<string | null>(null);
  const [booted, setBooted] = useState(false);
  const [isShell, setIsShell] = useState(false);
  const [rotation, setRotation] = useState<Rotation>(0);

  useEffect(() => {
    const stored = localStorage.getItem(KEY_STORAGE);
    if (stored) setApiKey(stored);
    setBooted(true);
    if (typeof navigator !== 'undefined') {
      setIsShell(navigator.userAgent.includes('MatchUpAndroidShell'));
    }
    const r = parseInt(localStorage.getItem(ROTATION_STORAGE) ?? '0', 10);
    if (ROTATION_VALUES.includes(r as Rotation)) setRotation(r as Rotation);
  }, []);

  const cycleRotation = () => {
    const idx = ROTATION_VALUES.indexOf(rotation);
    const next = ROTATION_VALUES[(idx + 1) % ROTATION_VALUES.length]!;
    setRotation(next);
    localStorage.setItem(ROTATION_STORAGE, String(next));
  };

  const content = !booted ? (
    <FullscreenMessage>初期化中...</FullscreenMessage>
  ) : !apiKey ? (
    <KeyPrompt
      onSubmit={(k) => {
        localStorage.setItem(KEY_STORAGE, k);
        setApiKey(k);
      }}
    />
  ) : (
    <PlaybackLoop
      apiKey={apiKey}
      onReset={() => {
        localStorage.removeItem(KEY_STORAGE);
        setApiKey(null);
      }}
    />
  );

  return (
    <>
      <SignageRotationWrap rotation={isShell ? rotation : 0}>
        {content}
      </SignageRotationWrap>
      {isShell && <RotationCycler rotation={rotation} onCycle={cycleRotation} />}
    </>
  );
}

// Android シェル APK が動くサイネージで、物理的な取付向きにより
// コンテンツが回転表示される問題を CSS 回転で補正する。
// rotation 値は LocalStorage で永続化され、画面右下のボタンで現場調整できる。
function SignageRotationWrap({
  children,
  rotation,
}: {
  children: React.ReactNode;
  rotation: Rotation;
}) {
  if (rotation === 0) return <>{children}</>;
  const portraitOrientation = rotation === 90 || rotation === 270;
  return (
    <div
      style={{
        position: 'fixed',
        top: '50%',
        left: '50%',
        width: portraitOrientation ? '100vh' : '100vw',
        height: portraitOrientation ? '100vw' : '100vh',
        transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
        transformOrigin: 'center center',
      }}
    >
      {children}
    </div>
  );
}

// 回転ボタン: シェル APK のときだけ表示。SignageRotationWrap の外側にあるので
// 自身は回転の影響を受けず、フレームバッファ視点で常に右下に出る
function RotationCycler({
  rotation,
  onCycle,
}: {
  rotation: Rotation;
  onCycle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onCycle}
      style={{
        position: 'fixed',
        bottom: 8,
        right: 8,
        zIndex: 99999,
        padding: '6px 10px',
        background: 'rgba(0,0,0,0.6)',
        color: 'white',
        border: '1px solid rgba(255,255,255,0.3)',
        borderRadius: 6,
        fontSize: 12,
        fontFamily: 'monospace',
      }}
    >
      🔄 {rotation}°
    </button>
  );
}

function KeyPrompt({ onSubmit }: { onSubmit: (k: string) => void }) {
  const [value, setValue] = useState('');
  return (
    <main className="fixed inset-0 flex items-center justify-center bg-neutral-950 p-6">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (value.startsWith('vsk_')) onSubmit(value.trim());
        }}
        className="w-full max-w-md space-y-4 rounded-lg border border-neutral-700 bg-neutral-900 p-6"
      >
        <h1 className="text-xl font-bold text-white">MatchUp Player セットアップ</h1>
        <p className="text-sm text-neutral-400">
          管理画面で発行した端末の APIキー (<code>vsk_...</code>) を貼り付けてください。
          ブラウザに保存され、次回以降は自動起動します。
        </p>
        <input
          type="text"
          placeholder="vsk_..."
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="block w-full rounded border border-neutral-700 bg-neutral-950 px-3 py-2 font-mono text-sm text-white focus:border-brand-600 focus:outline-none"
        />
        <button
          type="submit"
          disabled={!value.startsWith('vsk_')}
          className="w-full rounded bg-brand-600 py-2 text-white font-medium hover:bg-brand-700 disabled:opacity-40"
        >
          開始
        </button>
      </form>
    </main>
  );
}

function PlaybackLoop({ apiKey, onReset }: { apiKey: string; onReset: () => void }) {
  const [config, setConfig] = useState<PlayerConfig | null>(null);
  // step は単調増加。currentIndex = step % items.length。
  // これで items.length=1 でも毎回 key が変わって <video> が remount され loop する
  const [step, setStep] = useState(0);
  // ブラウザの autoplay policy で音付き再生は user interaction が必要。
  // 「▶ 開始」を1度クリックしてもらってから unmuted で流す
  const [started, setStarted] = useState(false);
  const [status, setStatus] = useState<RuntimeStatus>({
    connected: false,
    lastConfigAt: null,
    currentItemIndex: 0,
    totalItems: 0,
    pendingLogs: 0,
    sentLogs: 0,
    lastError: null,
  });
  const [showOverlay, setShowOverlay] = useState(true);

  const pendingLogsRef = useRef<PlayLogEntry[]>([]);
  const playStartRef = useRef<{ impressionId: string; adId: string; startedAt: Date } | null>(null);

  // ── config 取得 ──
  const fetchConfig = useCallback(async () => {
    try {
      const res = await fetch('/api/player/config', {
        headers: { Authorization: `Bearer ${apiKey}` },
        cache: 'no-store',
      });
      if (res.status === 401) {
        setStatus((s) => ({ ...s, connected: false, lastError: 'APIキーが無効です' }));
        return;
      }
      if (!res.ok) {
        setStatus((s) => ({ ...s, connected: false, lastError: `config fetch ${res.status}` }));
        return;
      }
      const data = (await res.json()) as PlayerConfig;
      setConfig(data);
      setStatus((s) => ({
        ...s,
        connected: true,
        lastConfigAt: new Date(),
        totalItems: data.playlist?.items.length ?? 0,
        lastError: null,
      }));
    } catch (e) {
      setStatus((s) => ({
        ...s,
        connected: false,
        lastError: e instanceof Error ? e.message : String(e),
      }));
    }
  }, [apiKey]);

  useEffect(() => {
    fetchConfig();
    const t = setInterval(fetchConfig, CONFIG_REFRESH_MS);
    return () => clearInterval(t);
  }, [fetchConfig]);

  // ── log flush ──
  const flushLogs = useCallback(async () => {
    if (!config) return;
    if (pendingLogsRef.current.length === 0) return;
    const batch = pendingLogsRef.current.splice(0, pendingLogsRef.current.length);
    try {
      const res = await fetch('/api/player/logs', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({ playerId: config.playerId, entries: batch }),
      });
      if (!res.ok) {
        // 失敗時は戻して再試行
        pendingLogsRef.current.unshift(...batch);
        setStatus((s) => ({ ...s, lastError: `log POST ${res.status}` }));
        return;
      }
      setStatus((s) => ({
        ...s,
        pendingLogs: pendingLogsRef.current.length,
        sentLogs: s.sentLogs + batch.length,
      }));
    } catch (e) {
      pendingLogsRef.current.unshift(...batch);
      setStatus((s) => ({
        ...s,
        lastError: e instanceof Error ? e.message : String(e),
      }));
    }
  }, [apiKey, config]);

  useEffect(() => {
    const t = setInterval(flushLogs, LOG_FLUSH_MS);
    return () => clearInterval(t);
  }, [flushLogs]);

  // 再生が終わったときに呼ぶ → ログ記録 + 次へ
  const onItemComplete = useCallback(
    (completed: boolean) => {
      const start = playStartRef.current;
      if (start) {
        const durationSec = Math.max(1, Math.round((Date.now() - start.startedAt.getTime()) / 1000));
        pendingLogsRef.current.push({
          adId: start.adId,
          playedAt: start.startedAt.toISOString(),
          durationSec,
          completed,
          impressionId: start.impressionId,
        });
        setStatus((s) => ({ ...s, pendingLogs: pendingLogsRef.current.length }));
        if (pendingLogsRef.current.length >= LOG_FLUSH_THRESHOLD) {
          void flushLogs();
        }
      }
      playStartRef.current = null;
      setStep((s) => s + 1);
    },
    [flushLogs],
  );

  const items = config?.playlist?.items ?? [];
  const currentIndex = items.length === 0 ? 0 : step % items.length;
  const current: PlaylistItem | undefined = items[currentIndex];

  // 再生開始時に impressionId を発行して記録
  useEffect(() => {
    if (!current || !started) {
      playStartRef.current = null;
      return;
    }
    playStartRef.current = {
      impressionId:
        (typeof crypto !== 'undefined' && 'randomUUID' in crypto
          ? crypto.randomUUID()
          : `imp_${Date.now()}_${Math.random().toString(36).slice(2)}`),
      adId: current.adId,
      startedAt: new Date(),
    };
    setStatus((s) => ({ ...s, currentItemIndex: currentIndex }));
  }, [current, currentIndex, started, step]);

  // 画像はタイマーで次へ、動画は ended イベントで次へ
  useEffect(() => {
    if (!current || !started) return;
    if (current.mediaType === 'VIDEO') return; // <video> の onEnded に任せる
    const t = setTimeout(() => onItemComplete(true), current.durationSec * 1000);
    return () => clearTimeout(t);
  }, [current, started, step, onItemComplete]);

  // FADE 遷移用: 各アイテム冒頭で opacity を 0→1 にアニメーション
  const [fadeIn, setFadeIn] = useState(false);
  useEffect(() => {
    if (!current || !started) return;
    if (current.transition !== 'FADE') {
      setFadeIn(true);
      return;
    }
    setFadeIn(false);
    const t = requestAnimationFrame(() => setFadeIn(true));
    return () => cancelAnimationFrame(t);
  }, [current, started, step]);

  // ページを閉じるときに pending log を送る
  useEffect(() => {
    const handler = () => {
      if (pendingLogsRef.current.length > 0 && config) {
        navigator.sendBeacon(
          '/api/player/logs',
          new Blob(
            [
              JSON.stringify({
                playerId: config.playerId,
                entries: pendingLogsRef.current,
              }),
            ],
            { type: 'application/json' },
          ),
        );
        // beacon は header 制御できないので認証を query param に入れる版を将来検討
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [config]);

  // 開始ボタン: ブラウザの autoplay policy 上、音付き再生は user gesture が必要
  if (!started) {
    return (
      <main className="fixed inset-0 flex items-center justify-center bg-black">
        <div className="space-y-4 text-center">
          <button
            type="button"
            onClick={() => setStarted(true)}
            disabled={!status.connected || items.length === 0}
            className="rounded-full bg-brand-600 px-10 py-5 text-xl font-semibold text-white hover:bg-brand-700 disabled:opacity-40"
          >
            ▶ クリックして再生開始
          </button>
          <p className="text-sm text-neutral-400">
            {status.lastError
              ? status.lastError
              : !status.connected
                ? '接続中...'
                : items.length === 0
                  ? '配信内容がありません (プレイリスト割当を確認してください)'
                  : `${items.length} 件のコンテンツを再生します`}
          </p>
          <button
            type="button"
            onClick={onReset}
            className="text-xs text-neutral-500 hover:text-neutral-300 underline"
          >
            APIキーを再設定する
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="fixed inset-0 bg-black">
      {!current ? (
        <div className="flex h-full items-center justify-center text-neutral-500">
          <div className="text-center">
            <div className="mx-auto mb-4 h-10 w-10 animate-spin rounded-full border-4 border-neutral-700 border-t-brand-600" />
            <p className="text-sm">
              {status.lastError
                ? status.lastError
                : config?.mode === 'DYNAMIC'
                  ? 'DYNAMIC モードはこの Web Player では未対応です'
                  : '配信待機中...'}
            </p>
          </div>
        </div>
      ) : (
        (() => {
          const opacity = current.transition === 'FADE' ? (fadeIn ? 1 : 0) : 1;
          const transitionStyle =
            current.transition === 'FADE' ? 'opacity 400ms ease-in-out' : 'none';
          const style = { opacity, transition: transitionStyle };
          return current.mediaType === 'VIDEO' ? (
            <video
              // step を含めることで items.length=1 でも毎回 remount し autoplay が再発火
              key={`${current.adId}-${step}`}
              src={current.mediaUrl}
              autoPlay
              playsInline
              onEnded={() => onItemComplete(true)}
              onError={() => onItemComplete(false)}
              style={style}
              className="h-full w-full object-contain"
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={`${current.adId}-${step}`}
              src={current.mediaUrl}
              alt=""
              style={style}
              className="h-full w-full object-contain"
              onError={() => onItemComplete(false)}
            />
          );
        })()
      )}

      {showOverlay && (
        <StatusOverlay
          status={status}
          onClose={() => setShowOverlay(false)}
          onReset={onReset}
          onRefresh={fetchConfig}
        />
      )}
      {!showOverlay && (
        <button
          type="button"
          onClick={() => setShowOverlay(true)}
          className="fixed bottom-3 right-3 rounded-full bg-neutral-800/70 px-3 py-1 text-xs text-white hover:bg-neutral-700"
        >
          ⚙
        </button>
      )}
    </main>
  );
}

function StatusOverlay({
  status,
  onClose,
  onReset,
  onRefresh,
}: {
  status: RuntimeStatus;
  onClose: () => void;
  onReset: () => void;
  onRefresh: () => void;
}) {
  return (
    <div className="fixed bottom-3 right-3 w-80 space-y-2 rounded-lg border border-neutral-700 bg-neutral-900/90 p-3 text-xs text-white">
      <div className="flex items-center justify-between">
        <span className="font-semibold">Player 状態</span>
        <button onClick={onClose} className="text-neutral-400 hover:text-white">
          ✕
        </button>
      </div>
      <dl className="grid grid-cols-2 gap-x-2 gap-y-1 text-neutral-300">
        <dt>接続</dt>
        <dd>
          <span
            className={status.connected ? 'text-emerald-400' : 'text-brand-400'}
          >
            {status.connected ? 'ONLINE' : 'OFFLINE'}
          </span>
        </dd>
        <dt>再生中</dt>
        <dd>
          {status.totalItems > 0
            ? `${status.currentItemIndex + 1} / ${status.totalItems}`
            : '—'}
        </dd>
        <dt>ログ pending / sent</dt>
        <dd>
          {status.pendingLogs} / {status.sentLogs}
        </dd>
        <dt>最終 config</dt>
        <dd>{status.lastConfigAt?.toLocaleTimeString('ja-JP') ?? '—'}</dd>
      </dl>
      {status.lastError && (
        <p className="rounded bg-brand-900/40 p-1.5 text-brand-300">{status.lastError}</p>
      )}
      <div className="flex gap-2 pt-1">
        <button
          onClick={onRefresh}
          className="flex-1 rounded bg-neutral-700 py-1 hover:bg-neutral-600"
        >
          config 再取得
        </button>
        <button
          onClick={onReset}
          className="flex-1 rounded border border-brand-600 py-1 text-brand-300 hover:bg-brand-900/30"
        >
          キー削除
        </button>
      </div>
    </div>
  );
}

function FullscreenMessage({ children }: { children: React.ReactNode }) {
  return (
    <main className="fixed inset-0 flex items-center justify-center bg-black text-neutral-400">
      {children}
    </main>
  );
}
