'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { PlayerConfig, PlayLogEntry } from '@matchup/shared-types';
import { parseSchedule, isWithinSchedule, type Schedule } from '@/lib/schedule';
import { androidOrientationOf } from '@/lib/display';
import { DisplayStage, FrameBackdrop, mediaElementStyle } from '@/components/media-frame';

const KEY_STORAGE = 'vesta.player.apiKey';
// 最後に受信した営業スケジュール。オフライン時のローカル休止判定に使う。
const SCHEDULE_STORAGE = 'vesta.player.schedule';
const CONFIG_REFRESH_MS = 5 * 60 * 1000; // 5 min
const LOG_FLUSH_MS = 30 * 1000; // 30s
const LOG_FLUSH_THRESHOLD = 10;
const HEARTBEAT_MS = 60 * 1000; // 60s — lib/player-status.ts の 3min しきい値とセット
const SCREENSHOT_INTERVAL_MS = 20 * 1000; // 20s。MatchUpBridge.captureScreen が存在する時のみ
// この Web Player が対応している機能。config 取得時に申告し、サーバは対応している端末にだけ
// 長尺動画 (区間再生・ストリーミング) を送る (lib/player-config.ts の PlayerCaps)。
const PLAYER_CAPS = 'segments,streaming';
// アプリ (ページ) の起動時刻。heartbeat で送り、サーバが再起動の履歴を残す。
const BOOTED_AT = new Date();
// 長尺動画を広告ブレイクをはさんで区間ごとに再生するとき、続きの区間がこれ以上来なければ
// 途中までの視聴として再生ログを確定する。
const LONG_SESSION_STALE_MS = 30 * 60 * 1000;

// ── config 取得のデッドマンスイッチ ──
// config 取得が失敗しても、メディアは Cache Storage から再生できてしまい、heartbeat は
// 別リクエストなので通り続ける。結果「管理画面では健全に見えるのに、端末は古い内容を
// 永久に回している」状態が成立していた。時間で必ず気づける/自力で復帰できるようにする。
const CONFIG_STALE_WARN_MS = 15 * 60 * 1000; // 15分: 画面に警告を出す
const CONFIG_STALE_RELOAD_MS = 30 * 60 * 1000; // 30分: キャッシュを迂回して自己再起動
const STALE_CHECK_MS = 60 * 1000;

// 動画ロード/codec init 中に Chromium が描画するデフォルト ▶ オーバーレイを抑える
// ための「空 poster」。1x1 透明 SVG。
const EMPTY_POSTER =
  'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>';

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

// Android アプリ (0.4.0+) は APIキーを WebView の外 (SharedPreferences) にも持つ。
// WebView のサイトデータは空き容量不足などで丸ごと消されることがあり、
// localStorage だけだとそのたびにセットアップ画面に戻ってしまうため。
type KeyBridge = {
  getSavedApiKey?: () => string;
  saveApiKey?: (key: string) => void;
  clearApiKey?: () => void;
};
function keyBridge(): KeyBridge | undefined {
  return (window as unknown as { MatchUpBridge?: KeyBridge }).MatchUpBridge;
}

function persistApiKey(key: string) {
  localStorage.setItem(KEY_STORAGE, key);
  try {
    keyBridge()?.saveApiKey?.(key);
  } catch {
    // 古いアプリ / ブラウザ: localStorage だけ
  }
}

export function PlayerRuntime() {
  const [apiKey, setApiKey] = useState<string | null>(null);
  const [booted, setBooted] = useState(false);

  useEffect(() => {
    let key = localStorage.getItem(KEY_STORAGE);
    let fromApp: string | null = null;
    try {
      fromApp = keyBridge()?.getSavedApiKey?.() || null;
    } catch {
      fromApp = null;
    }
    if (!key && fromApp?.startsWith('vsk_')) {
      // サイトデータが消えていた: アプリ側の控えから戻す
      key = fromApp;
      localStorage.setItem(KEY_STORAGE, key);
    } else if (key && key !== fromApp) {
      // アプリ更新直後など、アプリ側にまだ控えが無い/古い: 写しておく
      persistApiKey(key);
    }
    if (key) setApiKey(key);
    setBooted(true);
  }, []);

  if (!booted) return <FullscreenMessage>初期化中...</FullscreenMessage>;

  if (!apiKey) {
    return (
      <KeyPrompt
        onSubmit={(k) => {
          persistApiKey(k);
          setApiKey(k);
        }}
      />
    );
  }

  return (
    <PlaybackLoop
      apiKey={apiKey}
      onReset={() => {
        localStorage.removeItem(KEY_STORAGE);
        try {
          keyBridge()?.clearApiKey?.();
        } catch {
          // 無視
        }
        setApiKey(null);
      }}
    />
  );
}

// muted で始めた <video> を有音再生に切り替える。autoplay policy で拒否されたら
// muted のまま再開する (画面停止より優先)。何度呼んでもよい。
// Android アプリが 0.3.0 以降か (営業時間外も本体を寝かせず、営業開始時に本体を起こせる版)。
// アプリは UA に "MatchUpAndroidShell/<versionName>" を付ける (0.3.0 より前は常に "/0.1")。
function androidShellWakesAtOpen(): boolean {
  const m = /MatchUpAndroidShell\/(\d+)\.(\d+)/.exec(navigator.userAgent);
  if (!m) return false;
  const major = Number(m[1]);
  const minor = Number(m[2]);
  return major > 0 || minor >= 3;
}

function unmuteVideo(v: HTMLVideoElement) {
  if (!v.muted) return;
  v.muted = false;
  void v.play().catch(() => {
    v.muted = true;
    void v.play().catch(() => {});
  });
}

// 同じ <video>/<img> 要素を保持したまま src を更新して、片方が再生中に裏でもう片方が
// 次のアイテムを preload する dual-slot 構成。アクティブでないスロットは opacity 0 で
// 隠れているが、ブラウザは preload="auto" のおかげで src のフェッチ + decoder の初期化を
// 進めるため、切替時の「Chromium デフォルト ▶ オーバーレイ + 黒画面」がほぼ消える。
function MediaSlot({
  item,
  active,
  sleeping,
  fadeIn,
  onEnded,
  onError,
}: {
  item: PlaylistItem | undefined;
  active: boolean;
  sleeping: boolean;
  fadeIn: boolean;
  onEnded: () => void;
  onError: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  // 長尺動画の区間再生: startSec から始めて endSec で止める (endSec null = 最後まで)
  const startSec = item?.segment?.startSec ?? 0;
  const endSec = item?.segment?.endSec ?? null;
  const identity = item ? `${item.adId}@${startSec}` : '';
  // 再生中は src を固定する。署名 URL は config 取得 (5 分) ごとに変わり、長尺動画は裏で
  // キャッシュが終わると blob URL に切り替わる。再生中の <video> の src が変わると頭から
  // 読み直しになるので、アクティブな間は最初の URL を使い続け、非アクティブ (次の準備) の
  // 間だけ最新の URL を拾う。
  const pinnedRef = useRef<{ id: string; url: string } | null>(null);
  if (item && (!active || !pinnedRef.current || pinnedRef.current.id !== identity)) {
    pinnedRef.current = { id: identity, url: item.mediaUrl };
  }
  const src = pinnedRef.current?.url ?? item?.mediaUrl;
  // 区間の終わりで onEnded を 1 回だけ出すためのフラグ
  const segmentEndedRef = useRef(false);
  // onEnded/onError は親の再レンダーごとに新しい lambda になりがちで、
  // それを useEffect の deps に入れると毎レンダーで currentTime=0 + play() を
  // やり直してしまい、decode エラー時に cascade で次アイテムにスキップする。
  // ref に逃して deps から外す。
  const onEndedRef = useRef(onEnded);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onEndedRef.current = onEnded;
    onErrorRef.current = onError;
  }, [onEnded, onError]);

  // 動画デコーダ (MStar OMX) の状態が再生数サイクル後に劣化して MEDIA_ERR_DECODE を返す問題への対策:
  // エラー時に key を bump して <video> 要素ごと remount すると、MediaCodec インスタンスが
  // 作り直されてリカバリ可能。同じ item で 2 回連続失敗したらギブアップして onError を呼ぶ。
  const [videoMountKey, setVideoMountKey] = useState(0);
  const retryCountRef = useRef(0);
  const lastVideoAdIdRef = useRef<string | null>(null);
  // item (長尺動画なら区間) が変わったら retry カウンタをリセット
  useEffect(() => {
    if (identity !== lastVideoAdIdRef.current) {
      retryCountRef.current = 0;
      lastVideoAdIdRef.current = identity;
    }
  }, [identity]);

  const handleVideoError = () => {
    // 次に使うときは最新の URL を拾い直す (期限切れの署名 URL を握り続けないため)
    pinnedRef.current = null;
    if (retryCountRef.current >= 1) {
      // 既に1回 remount したが回復しなかった → 次アイテムへ
      onErrorRef.current();
      return;
    }
    retryCountRef.current += 1;
    setVideoMountKey((k) => k + 1);
  };

  // active 切替・active 時の item 変化・sleep 切替・remount で再生制御 + watchdog
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (!item || item.mediaType !== 'VIDEO') return;
    if (active && !sleeping) {
      segmentEndedRef.current = false;
      try {
        if (Math.abs(v.currentTime - startSec) > 0.3) v.currentTime = startSec;
      } catch {
        v.load();
      }
      // 長尺動画はファイルを書き換えずに音量だけ下げる (gainDb <= 0)
      v.volume =
        item.gainDb != null && item.gainDb < 0 ? Math.max(0.05, Math.pow(10, item.gainDb / 20)) : 1;
      v.muted = true;
      // 先読み済み (キャッシュ済み) の動画は非アクティブの間に canplay が済んでいて、
      // アクティブになっても canplay が再発火しない → onCanPlay の unmute が走らず
      // 無音のまま再生され続けていた。play() が通った時点でここでも unmute する。
      void v.play().then(() => unmuteVideo(v), () => handleVideoError());

      // 連続 Watchdog: 3 秒ごとに再生状態をチェック。再生可能 (readyState>=3)
      // なのに「paused のまま」または「currentTime が進んでない」が 2 回連続したら
      // 黙ってストールしてると判断して remount でリカバリ。
      // - 単発の引っかかり (buffering 等) は許容
      // - codec init で初回チェック時にまだ動いてないのは lastTime=-1 ガードで除外
      let lastTime = -1;
      let stuckCount = 0;
      const watcher = setInterval(() => {
        const vv = videoRef.current;
        if (!vv || vv.ended || segmentEndedRef.current) return;
        const ready = vv.readyState >= 3;
        const notAdvanced = lastTime >= 0 && vv.currentTime === lastTime;
        const isStuck = ready && (vv.paused || notAdvanced);
        if (isStuck) {
          stuckCount += 1;
          if (stuckCount >= 2) {
            handleVideoError();
            return;
          }
        } else {
          stuckCount = 0;
        }
        lastTime = vv.currentTime;
      }, 3000);
      return () => clearInterval(watcher);
    } else {
      v.pause();
    }
    // 注: handleVideoError は ref に閉じてるので deps 不要
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, sleeping, item?.adId, item?.mediaType, startSec, videoMountKey]);

  if (!item) return null;

  const useFade = active && item.transition === 'FADE';
  const opacity = active ? (useFade ? (fadeIn ? 1 : 0) : 1) : 0;
  const transitionStyle = useFade ? 'opacity 400ms ease-in-out' : 'none';
  const wrapperStyle: React.CSSProperties = {
    position: 'absolute',
    inset: 0,
    // 切り取り (crop) はメディアを面より大きく描くので、はみ出しを隠す
    overflow: 'hidden',
    opacity,
    transition: transitionStyle,
    pointerEvents: active ? 'auto' : 'none',
  };

  if (item.mediaType === 'VIDEO') {
    return (
      <div style={wrapperStyle}>
        <FrameBackdrop framing={item.framing} src={src} mediaType="VIDEO" />
        <video
          // key を bump すると React が <video> を unmount → 新規 mount してくれる。
          // これで Chromium が中の MediaCodec インスタンスを破棄 → 新規作成してくれるので、
          // OMX の状態劣化を回避できる。adId が変わっても自動 remount。
          key={`${identity}-${videoMountKey}`}
          ref={videoRef}
          src={src}
          data-active={active ? '1' : undefined}
          muted
          playsInline
          // 同時に複数 MediaCodec を握ると MStar OMX が詰まるので、preload は metadata まで。
          // 必要なバッファは active 時に play() が走った後で取りに行く。
          preload="metadata"
          poster={EMPTY_POSTER}
          onCanPlay={(e) => {
            if (!active) return;
            unmuteVideo(e.currentTarget);
          }}
          onTimeUpdate={
            active && endSec != null
              ? (e) => {
                  // 区間の終わり (= 広告ブレイクの位置) に来たら止めて次へ
                  if (segmentEndedRef.current) return;
                  if (e.currentTarget.currentTime >= endSec - 0.1) {
                    segmentEndedRef.current = true;
                    e.currentTarget.pause();
                    onEndedRef.current();
                  }
                }
              : undefined
          }
          onEnded={
            active
              ? () => {
                  if (segmentEndedRef.current) return;
                  segmentEndedRef.current = true;
                  onEndedRef.current();
                }
              : undefined
          }
          onError={active ? handleVideoError : undefined}
          style={mediaElementStyle(item.framing)}
        />
      </div>
    );
  }
  return (
    <div style={wrapperStyle}>
      <FrameBackdrop framing={item.framing} src={src} mediaType="IMAGE" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt=""
        style={mediaElementStyle(item.framing)}
        onError={active ? () => onErrorRef.current() : undefined}
      />
    </div>
  );
}

// WBGT (暑さ指数) オーバーレイ。表示要素・サイズは管理画面で制御。
// 出典表記 (creditText) は取得元によって変わるのでサーバから文言ごと降ってくる。
// 実際のバッジ描画は components/wbgt-badge.tsx に寄せて、admin プレビューと共用する。
import { WbgtBadge, badgePositionStyle } from '@/components/wbgt-badge';
import { resolveScale } from '@/lib/wbgt';
import {
  getCachedMediaUrl,
  evictAdsNotIn,
  clearAllCachedMedia,
  getCacheStats,
  getStorageQuota,
  requestPersistentStorage,
  getCachedMediaUrlIfPresent,
  queueBackgroundCache,
  cancelBackgroundCacheNotIn,
  getBackgroundCacheState,
  onBackgroundCached,
  type StorageQuota,
} from '@/lib/media-cache';

type WbgtPayload = NonNullable<PlayerConfig['wbgt']>;

// 表示タイミング判定: mode に応じて現在表示すべきかを返す。
// 引数 step: 広告 step (BETWEEN_ADS で transition 検出に使う)
function useWbgtVisible(payload: WbgtPayload, step: number): boolean {
  const [visible, setVisible] = useState(payload.mode === 'ALWAYS' || payload.mode === 'ALERT_ONLY');

  // BETWEEN_ADS: step (= 広告切替) で表示開始、N 秒後に非表示。
  useEffect(() => {
    if (payload.mode !== 'BETWEEN_ADS') return;
    setVisible(true);
    const t = setTimeout(() => setVisible(false), payload.betweenAdsSec * 1000);
    return () => clearTimeout(t);
  }, [payload.mode, payload.betweenAdsSec, step]);

  // INTERVAL: M 分ごとに N 秒だけ表示。
  useEffect(() => {
    if (payload.mode !== 'INTERVAL') return;
    setVisible(false);
    const showMs = payload.intervalShowSec * 1000;
    const cycleMs = payload.intervalMinutes * 60 * 1000;
    let hideT: ReturnType<typeof setTimeout> | null = null;
    const show = () => {
      setVisible(true);
      hideT = setTimeout(() => setVisible(false), showMs);
    };
    // 初回は即発火 (端末を見ている人にすぐ見せたい)
    show();
    const interval = setInterval(show, cycleMs);
    return () => {
      clearInterval(interval);
      if (hideT) clearTimeout(hideT);
    };
  }, [payload.mode, payload.intervalMinutes, payload.intervalShowSec]);

  // ALWAYS と ALERT_ONLY は再評価
  useEffect(() => {
    if (payload.mode === 'ALWAYS') {
      setVisible(true);
    } else if (payload.mode === 'ALERT_ONLY') {
      setVisible(payload.level >= payload.alertThreshold);
    }
  }, [payload.mode, payload.level, payload.alertThreshold]);

  return visible;
}

// 緊急のお知らせ: 画面いっぱいに大きな文字で重ねる。endsAt を過ぎたら次の設定取得を待たずに消す
function EmergencyOverlay({ notice }: { notice: NonNullable<PlayerConfig['emergency']> }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(t);
  }, []);
  if (now >= Date.parse(notice.endsAt)) return null;
  return (
    <div
      className="fixed inset-0 flex flex-col items-center justify-center bg-neutral-950/95 px-[6vmin] text-center text-white"
      style={{ zIndex: 40 }}
      role="alert"
    >
      <div
        className="rounded bg-red-600 font-bold"
        style={{ fontSize: '4vmin', padding: '1vmin 3vmin', marginBottom: '4vmin' }}
      >
        お知らせ
      </div>
      <div className="whitespace-pre-wrap font-bold leading-snug" style={{ fontSize: '7vmin' }}>
        {notice.message}
      </div>
    </div>
  );
}

function WbgtOverlay({ payload, step }: { payload: WbgtPayload; step: number }) {
  const visible = useWbgtVisible(payload, step);
  if (!visible) return null;
  const scale = resolveScale({ size: payload.size, sizeScale: payload.sizeScale });
  return (
    <div
      style={{
        position: 'fixed',
        zIndex: 40,
        ...badgePositionStyle(payload.position),
      }}
    >
      <WbgtBadge
        prefecture={payload.prefecture}
        spotName={payload.spotName}
        wbgtC={payload.wbgtC}
        level={payload.level as 1 | 2 | 3 | 4 | 5}
        levelLabel={payload.levelLabel}
        showSpotName={payload.showSpotName}
        showLevelLabel={payload.showLevelLabel}
        showCredit={payload.showCredit}
        creditText={payload.creditText}
        scale={scale}
        unit="vmin"
      />
    </div>
  );
}

const PAIR_POLL_MS = 3_000;

// セットアップ画面。6 桁のコードを大きく出し、管理画面の端末ページでそれを入れてもらう
// (lib/player-pairing.ts)。長い APIキーの手入力は「キーを直接入力」から従来どおり可能。
function KeyPrompt({ onSubmit }: { onSubmit: (k: string) => void }) {
  const [value, setValue] = useState('');
  const [manual, setManual] = useState(false);
  const [pairing, setPairing] = useState<{ code: string; pollSecret: string } | null>(null);
  const [pairError, setPairError] = useState<string | null>(null);
  const [paired, setPaired] = useState<string | null>(null);
  const onSubmitRef = useRef(onSubmit);
  onSubmitRef.current = onSubmit;
  // 管理者が事前発行した 8 桁コード (応急用。現地が好きなときに入れる)
  const [setupCode, setSetupCode] = useState('');
  const [setupBusy, setSetupBusy] = useState(false);
  const [setupError, setSetupError] = useState<string | null>(null);
  const setupDigits = setupCode.replace(/[^0-9]/g, '');

  const redeem = async () => {
    if (setupDigits.length !== 8 || setupBusy) return;
    setSetupBusy(true);
    setSetupError(null);
    try {
      const res = await fetch('/api/player/setup-code', {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: setupDigits }),
      });
      const d = (await res.json().catch(() => ({}))) as {
        apiKey?: string;
        playerName?: string;
        error?: string;
      };
      if (!res.ok || !d.apiKey) {
        setSetupError(d.error ?? `エラー (${res.status})`);
        return;
      }
      const key = d.apiKey;
      setPaired(d.playerName ?? '端末');
      setTimeout(() => onSubmitRef.current(key), 1_500);
    } catch (e) {
      setSetupError(
        `サーバに接続できません。ネットワークを確認してください (${
          e instanceof Error ? e.message : String(e)
        })`,
      );
    } finally {
      setSetupBusy(false);
    }
  };

  useEffect(() => {
    if (manual) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let current: { pollSecret: string; expiresAt: number } | null = null;

    const schedule = (ms: number) => {
      if (!stopped) timer = setTimeout(tick, ms);
    };
    async function start() {
      const res = await fetch('/api/player/pair', { method: 'POST', cache: 'no-store' });
      if (!res.ok) throw new Error(`pair ${res.status}`);
      const d = (await res.json()) as { code: string; pollSecret: string; expiresAt: string };
      current = { pollSecret: d.pollSecret, expiresAt: Date.parse(d.expiresAt) };
      setPairing({ code: d.code, pollSecret: d.pollSecret });
      setPairError(null);
    }
    async function tick() {
      try {
        // 期限の少し前に新しいコードへ差し替える
        if (!current || Date.now() > current.expiresAt - 30_000) {
          await start();
        } else {
          const res = await fetch('/api/player/pair/poll', {
            method: 'POST',
            cache: 'no-store',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pollSecret: current.pollSecret }),
          });
          if (!res.ok) throw new Error(`poll ${res.status}`);
          const d = (await res.json()) as
            | { status: 'pending' }
            | { status: 'expired' }
            | { status: 'paired'; apiKey: string; playerName: string };
          if (d.status === 'paired') {
            stopped = true;
            setPaired(d.playerName);
            setTimeout(() => onSubmitRef.current(d.apiKey), 1_500);
            return;
          }
          if (d.status === 'expired') current = null;
        }
        setPairError(null);
        schedule(PAIR_POLL_MS);
      } catch (e) {
        setPairError(
          `サーバに接続できません。ネットワークを確認してください (${
            e instanceof Error ? e.message : String(e)
          })`,
        );
        schedule(10_000);
      }
    }
    void tick();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [manual]);

  const codeText = pairing ? `${pairing.code.slice(0, 3)} ${pairing.code.slice(3)}` : '--- ---';

  return (
    <main className="fixed inset-0 flex items-center justify-center bg-neutral-950 p-6">
      <div className="w-full max-w-lg space-y-5 rounded-lg border border-neutral-700 bg-neutral-900 p-8">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/logo-full.png"
          alt="MatchUp"
          className="mx-auto h-10 w-auto select-none"
          style={{ filter: 'drop-shadow(0 0 8px rgba(255,255,255,0.1))' }}
        />
        <h1 className="text-center text-base font-semibold text-white">Player セットアップ</h1>

        {paired ? (
          <p className="text-center text-lg text-white">
            「{paired}」として登録しました。まもなく再生を始めます…
          </p>
        ) : !manual ? (
          <>
            <p className="text-center text-sm text-neutral-400">
              管理画面の端末ページ →「端末のセットアップ」に、このコードを入力してください
            </p>
            <p className="text-center font-mono text-6xl font-bold tracking-widest text-white">
              {codeText}
            </p>
            {pairError && <p className="text-center text-xs text-brand-300">{pairError}</p>}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void redeem();
              }}
              className="space-y-2 border-t border-neutral-800 pt-4"
            >
              <p className="text-center text-sm text-neutral-400">
                管理者から 8 桁のコードが届いている場合は、ここに入力して「開始」
              </p>
              <div className="flex gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="0000 0000"
                  maxLength={12}
                  value={setupCode}
                  onChange={(e) => setSetupCode(e.target.value)}
                  className="block flex-1 rounded border border-neutral-700 bg-neutral-950 px-3 py-2 text-center font-mono text-2xl tracking-widest text-white focus:border-brand-600 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={setupDigits.length !== 8 || setupBusy}
                  className="rounded bg-brand-600 px-5 text-white font-medium hover:bg-brand-700 disabled:opacity-40"
                >
                  {setupBusy ? '確認中…' : '開始'}
                </button>
              </div>
              {setupError && <p className="text-center text-xs text-brand-300">{setupError}</p>}
            </form>
            <button
              type="button"
              onClick={() => setManual(true)}
              className="mx-auto block text-xs text-neutral-500 underline"
            >
              APIキーを直接入力する
            </button>
          </>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (value.trim().startsWith('vsk_')) onSubmit(value.trim());
            }}
            className="space-y-4"
          >
            <p className="text-sm text-neutral-400">
              管理画面で発行した端末の APIキー (<code>vsk_...</code>) を貼り付けてください。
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
              disabled={!value.trim().startsWith('vsk_')}
              className="w-full rounded bg-brand-600 py-2 text-white font-medium hover:bg-brand-700 disabled:opacity-40"
            >
              開始
            </button>
            <button
              type="button"
              onClick={() => setManual(false)}
              className="mx-auto block text-xs text-neutral-500 underline"
            >
              コードで設定する
            </button>
          </form>
        )}
      </div>
    </main>
  );
}

function PlaybackLoop({ apiKey, onReset }: { apiKey: string; onReset: () => void }) {
  const [config, setConfig] = useState<PlayerConfig | null>(null);
  // 画面設定の回転をどう適用したか (heartbeat で申告し、管理画面でずれを警告する)
  //   NONE … 画面設定なし / CSS … Web Player が回している / APP … Android アプリに依頼した
  //   APP_UNSUPPORTED … APP 指定だが、アプリが古くて向きを変えられない (APK の更新が必要)
  const displayAppliedRef = useRef<'NONE' | 'CSS' | 'APP' | 'APP_UNSUPPORTED'>('NONE');
  // step は単調増加。currentIndex = step % items.length。
  // これで items.length=1 でも毎回 key が変わって <video> が remount され loop する
  const [step, setStep] = useState(0);
  // サイネージ用途では自動起動が必須。MediaSlot 内で muted で始めて
  // canplay 時に unmute する fallback があるので、autoplay policy 違反でも
  // 画面は止まらない (音だけ消える)。手動起動が必要なケースは廃止。
  const [started] = useState(true);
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

  // 起動直後だけ自動表示 → 5 秒後に自動で閉じる。
  // それ以降は ⚙ ボタンで開くまで表示しない。
  useEffect(() => {
    const t = setTimeout(() => setShowOverlay(false), 5_000);
    return () => clearTimeout(t);
  }, []);

  const pendingLogsRef = useRef<PlayLogEntry[]>([]);
  // 再生中のアイテム。長尺動画の区間は、広告ブレイクをはさんでも 1 回の視聴 (1 件の
  // 再生ログ) にまとめる: firstStartedAt = 1 区間目の開始、accumulatedSec = 前の区間までの再生秒数。
  type PlayStart = {
    impressionId: string;
    adId: string;
    startedAt: Date;
    firstStartedAt: Date;
    accumulatedSec: number;
    segment: PlaylistItem['segment'];
    inserted: boolean;
  };
  const playStartRef = useRef<PlayStart | null>(null);
  // 区間の終わりまで見て、続きの区間 (広告ブレイクの後) を待っている長尺動画
  const longSessionRef = useRef<{
    adId: string;
    impressionId: string;
    firstStartedAt: Date;
    accumulatedSec: number;
    nextStartSec: number;
    pausedAt: number;
  } | null>(null);
  // heartbeat 用: status を deps に入れると interval が毎回作り直されるので ref で参照
  const lastErrorRef = useRef<string | null>(null);

  // config 取得が最後に成功した時刻。失敗し続けているかの判定と、heartbeat での
  // 自己申告に使う。null = 起動後まだ一度も成功していない。
  const configOkAtRef = useRef<Date | null>(null);
  // 実際に画面へ適用済みの配信内容 (resolvedItems の元)。config を受け取っただけの
  // 段階とは区別する — メディア解決が詰まると両者が乖離し、それ自体が診断材料になる。
  const appliedRef = useRef<{ playlistId: string; fingerprint: string; itemCount: number } | null>(
    null,
  );
  // heartbeat が最後に成功した時刻。自己再起動の判断に使う (下記 useEffect 参照)。
  const heartbeatOkAtRef = useRef<Date | null>(null);
  const [configStaleMs, setConfigStaleMs] = useState(0);

  // ── config 取得 ──
  const fetchConfig = useCallback(async () => {
    try {
      const res = await fetch('/api/player/config', {
        headers: { Authorization: `Bearer ${apiKey}`, 'X-MatchUp-Player-Caps': PLAYER_CAPS },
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
      configOkAtRef.current = new Date();
      setConfigStaleMs(0);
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

  // デッドマンスイッチ: config 取得が長時間成功していないなら、黙って古い内容を
  // 流し続けずに警告を出し、さらに続くなら自己再起動する。
  // 起動直後に一度も成功していない場合は mount 時刻を起点にする。
  //
  // 自己再起動は「heartbeat は通っているのに config だけ落ちている」ときに限る。
  // 回線ごと死んでいる場合に再起動すると、ドキュメントの取得に失敗してエラー画面に
  // なり、キャッシュから再生できていたはずの内容まで失う。オフライン耐性は
  // メディアキャッシュの存在意義そのものなので、そこは壊さない。
  useEffect(() => {
    const bootedAt = Date.now();
    let reloading = false;
    const t = setInterval(() => {
      const now = Date.now();
      const age = now - (configOkAtRef.current?.getTime() ?? bootedAt);
      setConfigStaleMs(age);
      const heartbeatAlive =
        heartbeatOkAtRef.current !== null && now - heartbeatOkAtRef.current.getTime() < 5 * 60 * 1000;
      if (age >= CONFIG_STALE_RELOAD_MS && heartbeatAlive && !reloading) {
        reloading = true;
        // location.reload() だと WebView の HTTP キャッシュから古いバンドルで
        // 戻ってくることがあるため、クエリを変えて別 URL として読み直す。
        window.location.replace(`/player?v=${Date.now()}`);
      }
    }, STALE_CHECK_MS);
    return () => clearInterval(t);
  }, []);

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

  // ── heartbeat (60s ごとに lastSeenAt + 再生中の adId を送る) ──
  useEffect(() => {
    lastErrorRef.current = status.lastError;
  }, [status.lastError]);

  const [sleeping, setSleeping] = useState(false);

  // ── 休止判定はローカル主導 ──────────────────────────────────
  // heartbeat で受信したスケジュールを保持し、端末の時計で判定する
  // (判定ロジックはサーバと同一の lib/schedule)。これにより WiFi 断や
  // サーバ障害中でも営業時間どおりに黒画面/復帰できる。localStorage にも
  // 永続化し、キャッシュからのオフライン起動時にも直近の設定で判定する。
  const scheduleRef = useRef<Schedule | null>(null);

  useEffect(() => {
    // 起動時: 前回受信したスケジュールを復元して即判定
    try {
      const raw = localStorage.getItem(SCHEDULE_STORAGE);
      if (raw !== null) {
        scheduleRef.current = parseSchedule(JSON.parse(raw));
        setSleeping(!isWithinSchedule(scheduleRef.current));
      }
    } catch {
      // 壊れた JSON は無視 (次の heartbeat で上書きされる)
    }
    // 以後 30 秒ごとにローカル時計で再判定 (通信断でも切替が効く)
    const t = setInterval(() => {
      if (scheduleRef.current !== null) {
        setSleeping(!isWithinSchedule(scheduleRef.current));
      }
    }, 30_000);
    return () => clearInterval(t);
  }, []);

  // fetchConfig は heartbeat 中の FORCE_CONFIG_REFRESH コマンドからも呼びたいので
  // ref に逃がす (循環参照を避けるため useCallback の依存は触らない)
  const fetchConfigRef = useRef<typeof fetchConfig | null>(null);
  useEffect(() => {
    fetchConfigRef.current = fetchConfig;
  }, [fetchConfig]);

  // step setter も EVAL_JS 経由で外から呼ばれる可能性があるので ref で公開しておく
  const setStepRef = useRef(setStep);
  useEffect(() => {
    setStepRef.current = setStep;
  }, []);

  // リモートコマンドを 1 件実行 → 結果を ack で返す
  const executeCommand = useCallback(
    async (cmd: { id: string; type: string; payloadJson: Record<string, unknown> }) => {
      let ok = true;
      let result: string | null = null;
      let error: string | null = null;
      try {
        switch (cmd.type) {
          case 'RELOAD':
            // 結果送ってからリロード (送り損ねないよう順序注意)
            result = 'reloading';
            break;
          case 'FORCE_CONFIG_REFRESH':
            await fetchConfigRef.current?.();
            result = 'config refreshed';
            break;
          case 'CLEAR_CACHE':
            // localStorage を残しつつ、Cache Storage / Service Worker のキャッシュをクリア。
            // media-cache のメモリ index も必ず一緒に捨てる — Cache Storage だけ消しても
            // モジュールレベルの blob URL がヒットし続けて実質何も変わらなかった。
            await clearAllCachedMedia();
            if ('caches' in window) {
              const names = await caches.keys();
              await Promise.all(names.map((n) => caches.delete(n)));
            }
            // 表示中の item は revoke 済みの blob URL を握っているので、
            // そのまま続けると壊れた画像が出る。再起動して作り直す。
            result = 'cache cleared (memory index + cache storage), reloading';
            break;
          case 'RESET_PLAYBACK':
            setStepRef.current(0);
            result = 'playback reset';
            break;
          case 'EVAL_JS': {
            const code = String(cmd.payloadJson.code ?? '');
            if (!code) throw new Error('eval_js: empty code');
            // 非同期コードも書けるよう async wrapper
            // eslint-disable-next-line @typescript-eslint/no-implied-eval, no-new-func
            const fn = new Function(
              `return (async()=>{${code}})()`,
            ) as () => Promise<unknown>;
            const out = await fn();
            try {
              result = JSON.stringify(out, null, 2);
            } catch {
              result = String(out);
            }
            break;
          }
          default:
            ok = false;
            error = `unknown command type: ${cmd.type}`;
        }
      } catch (e) {
        ok = false;
        error = e instanceof Error ? `${e.name}: ${e.message}\n${e.stack ?? ''}` : String(e);
      }
      // ack
      try {
        await fetch('/api/player/command/ack', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({ commandId: cmd.id, ok, result, error }),
        });
      } catch {
        // ack 失敗時はサーバ側で expire ロジックに任せる
      }
      // 再起動系は ack を送り終えてから遷移する (fetch が途中でキャンセルされると
      // completedAt が埋まらず、次の heartbeat で同じコマンドが再配信されてループする)。
      // location.reload() ではなくクエリを変えた replace を使う理由: Android shell は
      // cacheMode = LOAD_DEFAULT なので、reload だとドキュメントと JS チャンクが
      // WebView の HTTP キャッシュから返り、古いバンドルのまま復帰することがある。
      if (ok && (cmd.type === 'RELOAD' || cmd.type === 'CLEAR_CACHE')) {
        window.location.replace(`/player?v=${Date.now()}`);
      }
    },
    [apiKey],
  );

  // 既に処理中のコマンド ID を track (重複実行防止)
  const inflightCommandIdsRef = useRef<Set<string>>(new Set());

  // heartbeat に載せる詳細状態の材料 (render ごとに更新)。interval を作り直さないよう ref で持つ
  const stateRef = useRef<{
    sleeping: boolean;
    current: PlaylistItem | undefined;
    cacheStats: { count: number; bytes: number };
    storageQuota: StorageQuota | null;
  }>({ sleeping: false, current: undefined, cacheStats: { count: 0, bytes: 0 }, storageQuota: null });

  const sendHeartbeat = useCallback(async () => {
    const playing = playStartRef.current;
    const st = stateRef.current;
    const activeVideo = document.querySelector<HTMLVideoElement>('video[data-active="1"]');
    const bgCache = getBackgroundCacheState();
    let device: unknown = null;
    const bridge = (window as unknown as { MatchUpBridge?: { getDeviceState?: () => string } })
      .MatchUpBridge;
    if (bridge?.getDeviceState) {
      try {
        device = JSON.parse(bridge.getDeviceState());
      } catch {
        device = null;
      }
    }
    const clientState = {
      v: 1,
      visibility: document.visibilityState,
      sleeping: st.sleeping,
      playback: st.current
        ? {
            adId: st.current.adId,
            mediaType: st.current.mediaType,
            positionSec:
              st.current.mediaType === 'VIDEO' && activeVideo
                ? Math.round(activeVideo.currentTime)
                : null,
            segmentIndex: st.current.segment?.index ?? null,
            segmentCount: st.current.segment?.count ?? null,
            inserted: st.current.inserted === true,
            streaming: st.current.streaming === true,
          }
        : null,
      cache: {
        count: st.cacheStats.count,
        bytes: st.cacheStats.bytes,
        downloadingAdId: bgCache.activeAdId,
        downloadedBytes: bgCache.activeBytes,
        downloadTotalBytes: bgCache.activeTotalBytes,
        queued: bgCache.queued,
        lastError: bgCache.lastError,
      },
      storage: st.storageQuota,
      device,
      screen: { w: window.innerWidth, h: window.innerHeight },
      dpr: window.devicePixelRatio,
      displayApplied: displayAppliedRef.current,
      userAgent: navigator.userAgent.slice(0, 300),
    };
    try {
      const res = await fetch('/api/player/heartbeat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          currentAdId: playing?.adId ?? null,
          lastError: lastErrorRef.current,
          // 端末が「実際に画面へ適用している」内容を自己申告する。サーバ側が
          // 配信したつもりの指紋と突き合わせれば、古い内容で回っていることが
          // 管理画面から一目で分かる。
          clientPlaylistId: appliedRef.current?.playlistId ?? null,
          clientFingerprint: appliedRef.current?.fingerprint ?? null,
          clientItemCount: appliedRef.current?.itemCount ?? null,
          clientConfigOkAt: configOkAtRef.current?.toISOString() ?? null,
          clientBootedAt: BOOTED_AT.toISOString(),
          clientState,
          // このバンドルの版。サーバの版と違えば RELOAD が返ってくる (lib/player-auto-reload.ts)
          buildId: process.env.NEXT_PUBLIC_PLAYER_BUILD_ID || null,
        }),
      });
      if (res.ok) {
        heartbeatOkAtRef.current = new Date();
        const data = (await res.json()) as {
          sleep?: boolean;
          schedule?: unknown;
          commands?: { id: string; type: string; payloadJson: Record<string, unknown> }[];
        };
        // スケジュールを受信したらローカル保持を更新し、端末時計で判定する
        // (サーバの sleep フラグはスケジュール未受信時のフォールバック)
        if (data.schedule !== undefined) {
          scheduleRef.current = parseSchedule(data.schedule);
          try {
            localStorage.setItem(SCHEDULE_STORAGE, JSON.stringify(data.schedule));
          } catch {
            // storage full 等は無視 (オフライン起動時の復元が効かないだけ)
          }
          setSleeping(!isWithinSchedule(scheduleRef.current));
        } else {
          setSleeping(!!data.sleep);
        }

        // Android shell スケジュール反映
        const bridge = (window as unknown as {
          MatchUpBridge?: { applySchedule?: (json: string) => void };
        }).MatchUpBridge;
        if (bridge?.applySchedule && data.schedule !== undefined) {
          try {
            // 0.3.0 より前の Android アプリは、営業時間外に本体のスリープを許可したうえ、
            // 分を読み落として早く休止に入り (21:30 まで → 21:00)、朝はスリープから起こせない。
            // そのため Fire TV Stick 等が寝たまま「信号がありません」になる。
            // 古いアプリには空のスケジュール (= 終日稼働) を渡して本体を寝かせない。
            // 営業時間外の黒い画面はこの Web Player 側 (sleeping) が出すので見た目は同じ。
            bridge.applySchedule(
              androidShellWakesAtOpen() ? JSON.stringify(data.schedule) : '{}',
            );
          } catch {
            // bridge 呼出失敗時もアプリ側 sleep フラグは別経路で効く
          }
        }

        // リモートコマンド実行 (並列)
        if (data.commands && data.commands.length > 0) {
          for (const cmd of data.commands) {
            if (inflightCommandIdsRef.current.has(cmd.id)) continue;
            inflightCommandIdsRef.current.add(cmd.id);
            void executeCommand(cmd).finally(() => {
              inflightCommandIdsRef.current.delete(cmd.id);
            });
          }
        }
      }
    } catch {
      // 失敗は次の heartbeat に任せる (再試行不要)
    }
  }, [apiKey, executeCommand]);

  useEffect(() => {
    void sendHeartbeat();
    const t = setInterval(sendHeartbeat, HEARTBEAT_MS);
    return () => clearInterval(t);
  }, [sendHeartbeat]);

  // 定期スクリーンショット送信 (Android shell の bridge があるときのみ)
  const captureAndUpload = useCallback(async () => {
    const bridge = (window as unknown as {
      MatchUpBridge?: { captureScreen?: () => string };
    }).MatchUpBridge;
    if (!bridge?.captureScreen) return;
    let base64: string;
    try {
      base64 = bridge.captureScreen();
    } catch {
      return;
    }
    if (!base64) return;
    try {
      await fetch('/api/player/screenshot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ jpegBase64: base64, capturedAt: new Date().toISOString() }),
      });
    } catch {
      // 一時的なネット障害は次回試行に任せる
    }
  }, [apiKey]);

  useEffect(() => {
    // 初回は heartbeat と同時にやらず、5 秒ずらして起動直後の負荷を分散
    const initialDelay = setTimeout(captureAndUpload, 5_000);
    const t = setInterval(captureAndUpload, SCREENSHOT_INTERVAL_MS);
    return () => {
      clearTimeout(initialDelay);
      clearInterval(t);
    };
  }, [captureAndUpload]);

  // 再生が終わったときに呼ぶ → ログ記録 + 次へ
  const pushLog = useCallback(
    (entry: PlayLogEntry) => {
      pendingLogsRef.current.push(entry);
      setStatus((s) => ({ ...s, pendingLogs: pendingLogsRef.current.length }));
      if (pendingLogsRef.current.length >= LOG_FLUSH_THRESHOLD) {
        void flushLogs();
      }
    },
    [flushLogs],
  );

  // 続きの区間が来ないまま終わった長尺動画を「途中まで視聴」として記録する
  const flushLongSession = useCallback(() => {
    const s = longSessionRef.current;
    if (!s) return;
    longSessionRef.current = null;
    pushLog({
      adId: s.adId,
      playedAt: s.firstStartedAt.toISOString(),
      durationSec: Math.max(1, Math.round(s.accumulatedSec)),
      completed: false,
      impressionId: s.impressionId,
    });
  }, [pushLog]);

  const onItemComplete = useCallback(
    (completed: boolean) => {
      const start = playStartRef.current;
      if (start) {
        const segSec = (Date.now() - start.startedAt.getTime()) / 1000;
        const totalSec = start.accumulatedSec + segSec;
        if (completed && start.segment && start.segment.endSec != null) {
          // 長尺動画の途中の区間を見終えた: 広告ブレイクの後の続きを待つ (まだ記録しない)
          longSessionRef.current = {
            adId: start.adId,
            impressionId: start.impressionId,
            firstStartedAt: start.firstStartedAt,
            accumulatedSec: totalSec,
            nextStartSec: start.segment.endSec,
            pausedAt: Date.now(),
          };
        } else {
          pushLog({
            adId: start.adId,
            playedAt: start.firstStartedAt.toISOString(),
            durationSec: Math.max(1, Math.round(totalSec)),
            completed,
            impressionId: start.impressionId,
          });
        }
      }
      playStartRef.current = null;
      setStep((s) => s + 1);
    },
    [pushLog],
  );

  // メディアキャッシュ解決済みの items。
  // config からの items の mediaUrl (signed URL) を adId キャッシュの blob URL に置き換える。
  // 解決中は配信待機画面のままにする。
  const [resolvedItems, setResolvedItems] = useState<PlaylistItem[]>([]);
  const [cachePending, setCachePending] = useState(false);
  const [cacheStats, setCacheStats] = useState<{ count: number; bytes: number }>({
    count: 0,
    bytes: 0,
  });
  const [storageQuota, setStorageQuota] = useState<StorageQuota | null>(null);

  // 起動時に永続ストレージを要求 → quota 取得
  useEffect(() => {
    let cancelled = false;
    (async () => {
      await requestPersistentStorage();
      const q = await getStorageQuota();
      if (!cancelled) setStorageQuota(q);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // 長尺動画の裏キャッシュが終わったら解決し直す (次の再生からキャッシュを使う)。
  // 再生中の <video> は src を固定しているので、ここで URL が変わっても止まらない。
  const [cacheVersion, setCacheVersion] = useState(0);
  useEffect(() => onBackgroundCached(() => setCacheVersion((v) => v + 1)), []);

  useEffect(() => {
    let cancelled = false;
    const raw = config?.playlist?.items ?? [];
    if (raw.length === 0) {
      cancelBackgroundCacheNotIn(new Set());
      setResolvedItems([]);
      appliedRef.current = config?.playlist
        ? {
            playlistId: config.playlist.id,
            fingerprint: config.playlist.fingerprint ?? '',
            itemCount: 0,
          }
        : null;
      void evictAdsNotIn(new Set());
      return;
    }
    const adIds = new Set(raw.map((it) => it.adId));
    cancelBackgroundCacheNotIn(adIds);
    // 長尺動画 (streaming) は待たない。キャッシュ済みならそれ、無ければ署名 URL のまま
    // ストリーミング再生し、裏で 1 本ずつキャッシュする。それ以外は従来どおり落としてから再生。
    const hasBlocking = raw.some((it) => !it.streaming);
    if (hasBlocking) setCachePending(true);
    (async () => {
      const resolved: PlaylistItem[] = [];
      const urlByAd = new Map<string, string | null>();
      for (const it of raw) {
        let url: string | null;
        if (urlByAd.has(it.adId)) {
          url = urlByAd.get(it.adId) ?? null;
        } else if (it.streaming) {
          url = await getCachedMediaUrlIfPresent(it.adId);
          if (!url) queueBackgroundCache(it.adId, it.mediaUrl);
          urlByAd.set(it.adId, url);
        } else {
          url = await getCachedMediaUrl(it.adId, it.mediaUrl);
          urlByAd.set(it.adId, url);
        }
        if (cancelled) return;
        resolved.push(url ? { ...it, mediaUrl: url } : it);
      }
      if (cancelled) return;
      setResolvedItems(resolved);
      // ここで初めて「端末が実際に握っている内容」が更新される。config を受け取った
      // だけの時点とは区別する — メディア解決が詰まると両者が乖離し、その乖離自体が
      // 管理画面から見える診断材料になる。
      if (config?.playlist) {
        appliedRef.current = {
          playlistId: config.playlist.id,
          fingerprint: config.playlist.fingerprint ?? '',
          itemCount: resolved.length,
        };
      }
      setCachePending(false);
      setCacheStats(getCacheStats());
      void getStorageQuota().then((q) => {
        if (!cancelled && q) setStorageQuota(q);
      });
      // playlist から外れた adId はキャッシュからも消す
      void evictAdsNotIn(adIds).then(() => {
        if (!cancelled) setCacheStats(getCacheStats());
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [config, cacheVersion]);

  // 下の effect からは ref 経由で呼ぶ (config が変わるたびに関数が作り直されるので、
  // deps に入れると再生中のアイテムの開始時刻やタイマーがリセットされてしまう)
  const onItemCompleteRef = useRef(onItemComplete);
  const flushLongSessionRef = useRef(flushLongSession);
  useEffect(() => {
    onItemCompleteRef.current = onItemComplete;
    flushLongSessionRef.current = flushLongSession;
  }, [onItemComplete, flushLongSession]);

  const items = resolvedItems;
  const currentIndex = items.length === 0 ? 0 : step % items.length;
  const current: PlaylistItem | undefined = items[currentIndex];
  // アイテムの同一性。config の再取得 (5 分ごと) や裏キャッシュ完了で items は作り直されるが、
  // 同じアイテムを再生中なら再生開始時刻・画像タイマー・フェードをやり直さない
  // (60 分動画が 5 分ごとに「再生開始」扱いになり再生時間が記録できなかった)。
  const currentKey = current ? `${current.adId}@${current.segment?.startSec ?? 0}` : null;
  // dual-slot: slot0 は偶数 step、slot1 は奇数 step を担当。
  // active 側は現在の item、非 active 側は次の item を src に持たせて preload する。
  const activeSlotIdx = step % 2;
  const slot0Item =
    items.length === 0
      ? undefined
      : items[(activeSlotIdx === 0 ? step : step + 1) % items.length];
  const slot1Item =
    items.length === 0
      ? undefined
      : items[(activeSlotIdx === 1 ? step : step + 1) % items.length];

  // 再生開始時に impressionId を発行して記録
  useEffect(() => {
    if (!current || !started) {
      playStartRef.current = null;
      return;
    }
    const now = new Date();
    const pending = longSessionRef.current;
    // 長尺動画の続きの区間なら、前の区間と同じ視聴として数え続ける
    if (
      pending &&
      current.segment &&
      pending.adId === current.adId &&
      Math.abs(pending.nextStartSec - current.segment.startSec) < 0.5 &&
      Date.now() - pending.pausedAt < LONG_SESSION_STALE_MS
    ) {
      longSessionRef.current = null;
      playStartRef.current = {
        impressionId: pending.impressionId,
        adId: current.adId,
        startedAt: now,
        firstStartedAt: pending.firstStartedAt,
        accumulatedSec: pending.accumulatedSec,
        segment: current.segment ?? null,
        inserted: current.inserted === true,
      };
    } else {
      // ブレイク中の広告は待つ。それ以外 (別のコンテンツが始まった) なら途中までとして確定
      if (pending && (!current.inserted || Date.now() - pending.pausedAt >= LONG_SESSION_STALE_MS)) {
        flushLongSessionRef.current();
      }
      playStartRef.current = {
        impressionId:
          (typeof crypto !== 'undefined' && 'randomUUID' in crypto
            ? crypto.randomUUID()
            : `imp_${Date.now()}_${Math.random().toString(36).slice(2)}`),
        adId: current.adId,
        startedAt: now,
        firstStartedAt: now,
        accumulatedSec: 0,
        segment: current.segment ?? null,
        inserted: current.inserted === true,
      };
    }
    setStatus((s) => ({ ...s, currentItemIndex: currentIndex }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentKey, currentIndex, started, step]);

  // 画像はタイマーで次へ、動画は ended イベントで次へ
  useEffect(() => {
    if (!current || !started) return;
    if (current.mediaType === 'VIDEO') return; // <video> の onEnded に任せる
    const t = setTimeout(() => onItemCompleteRef.current(true), current.durationSec * 1000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentKey, started, step]);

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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentKey, started, step]);

  stateRef.current = { sleeping, current, cacheStats, storageQuota };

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

  // 画面設定の回転を Android アプリに伝える。CSS で回すときはアプリ側を横に戻す
  // (アプリと CSS の両方で回すと二重回転になる)。現地の回転ボタンの設定はこれで上書きされる。
  const displayRotation = config?.display?.rotation;
  const displayRotateBy = config?.display?.rotateBy;
  useEffect(() => {
    const bridge = (window as unknown as {
      MatchUpBridge?: { setOrientation?: (o: string) => void; setOrientationLocked?: (v: boolean) => void };
    }).MatchUpBridge;
    if (displayRotation === undefined || !displayRotateBy) {
      displayAppliedRef.current = 'NONE';
      // 画面設定が無い端末は、現地の回転ボタンで向きを変えられる (古いアプリには無い)
      try {
        bridge?.setOrientationLocked?.(false);
      } catch {
        // 何もしない
      }
      return;
    }
    if (displayRotateBy === 'CSS') {
      displayAppliedRef.current = 'CSS';
      try {
        bridge?.setOrientation?.('LANDSCAPE');
      } catch {
        // 古いアプリ: 何もしない
      }
      return;
    }
    if (!bridge?.setOrientation) {
      displayAppliedRef.current = 'APP_UNSUPPORTED';
      return;
    }
    try {
      bridge.setOrientation(androidOrientationOf(displayRotation));
      displayAppliedRef.current = 'APP';
    } catch {
      displayAppliedRef.current = 'APP_UNSUPPORTED';
    }
  }, [displayRotation, displayRotateBy]);

  return (
    <main className="fixed inset-0 bg-black">
      {/* 端末の画面設定 (比率・CSS 回転)。未設定の端末では何もしない (従来どおり画面いっぱい) */}
      <DisplayStage display={config?.display}>
      {!current ? (
        <div className="flex h-full items-center justify-center text-neutral-500">
          <div className="text-center">
            <div className="mx-auto mb-4 h-10 w-10 animate-spin rounded-full border-4 border-neutral-700 border-t-brand-600" />
            <p className="text-sm">
              {status.lastError
                ? status.lastError
                : config?.mode === 'DYNAMIC'
                  ? 'DYNAMIC モードはこの Web Player では未対応です'
                  : cachePending
                    ? 'メディアをダウンロード中...'
                    : '配信待機中...'}
            </p>
          </div>
        </div>
      ) : (
        <>
          <MediaSlot
            item={slot0Item}
            active={activeSlotIdx === 0}
            sleeping={sleeping}
            fadeIn={activeSlotIdx === 0 ? fadeIn : false}
            onEnded={() => onItemComplete(true)}
            onError={() => onItemComplete(false)}
          />
          <MediaSlot
            item={slot1Item}
            active={activeSlotIdx === 1}
            sleeping={sleeping}
            fadeIn={activeSlotIdx === 1 ? fadeIn : false}
            onEnded={() => onItemComplete(true)}
            onError={() => onItemComplete(false)}
          />
        </>
      )}

      {/* config が長時間取得できていないことを画面上で明示する。
          黙って古い内容を流し続けるのが今までの最大の問題だった。
          休止中は黒画面を維持したいので出さない。 */}
      {!sleeping && configStaleMs >= CONFIG_STALE_WARN_MS && (
        <div
          className="fixed left-3 top-3 rounded bg-brand-900/85 px-3 py-1.5 text-xs text-brand-100"
          style={{ zIndex: 45 }}
        >
          設定を {Math.floor(configStaleMs / 60000)} 分取得できていません — 表示内容が古い可能性があります
        </div>
      )}

      {/* WBGT オーバーレイ (sleep より下のレイヤ。sleep 中は黒画面に隠される) */}
      {!sleeping && config?.wbgt && <WbgtOverlay payload={config.wbgt} step={step} />}

      {/* 緊急のお知らせ (施設の本部が出す。60 分で自動的に消える) */}
      {!sleeping && config?.emergency && <EmergencyOverlay notice={config.emergency} />}
      </DisplayStage>

      {sleeping && (
        <div
          className="fixed inset-0 bg-black"
          style={{ zIndex: 50 }}
          aria-hidden="true"
        />
      )}

      {showOverlay && (
        <StatusOverlay
          status={status}
          sleeping={sleeping}
          cacheStats={cacheStats}
          cachePending={cachePending}
          storageQuota={storageQuota}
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
  sleeping,
  cacheStats,
  cachePending,
  storageQuota,
  onClose,
  onReset,
  onRefresh,
}: {
  status: RuntimeStatus;
  sleeping: boolean;
  cacheStats: { count: number; bytes: number };
  cachePending: boolean;
  storageQuota: StorageQuota | null;
  onClose: () => void;
  onReset: () => void;
  onRefresh: () => void;
}) {
  const mb = (cacheStats.bytes / (1024 * 1024)).toFixed(1);
  const quotaLine = storageQuota
    ? `${(storageQuota.usage / (1024 * 1024)).toFixed(0)} / ${(
        storageQuota.quota /
        (1024 * 1024 * 1024)
      ).toFixed(1)} GB`
    : '—';
  return (
    <div
      className="fixed bottom-3 right-3 w-80 space-y-2 rounded-lg border border-neutral-700 bg-neutral-900/90 p-3 text-xs text-white"
      style={{ zIndex: 60 }}
    >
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
        <dt>営業</dt>
        <dd>
          <span className={sleeping ? 'text-amber-400' : 'text-emerald-400'}>
            {sleeping ? '休止中' : '稼働中'}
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
        <dt>メディアキャッシュ</dt>
        <dd>
          {cacheStats.count} 件 / {mb} MB
          {cachePending && <span className="ml-1 text-amber-400">取得中…</span>}
        </dd>
        <dt>ストレージ</dt>
        <dd>
          {quotaLine}
          {storageQuota && (
            <span
              className={
                storageQuota.persisted
                  ? 'ml-1 text-emerald-400'
                  : 'ml-1 text-amber-400'
              }
            >
              {storageQuota.persisted ? '永続' : 'best effort'}
            </span>
          )}
        </dd>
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
