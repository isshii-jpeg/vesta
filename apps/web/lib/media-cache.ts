// 動画/画像メディアの永続キャッシュ。Player runtime からのみ使う。
//
// ストレージ階層:
//   1. メモリ Map (adId → blobUrl): 同一セッション内で revoke しないように保持
//   2. Cache Storage API: ブラウザ/WebView 再起動後も再利用 (URL の代わりに Response を保存)
//
// adId が同じ = 内容も同じ (新規 Ad は新規 id で作成されるため) を前提に、
// adId をキーにしている。signed URL は時間で変わるので使えない。
//
// API:
//   getCachedMediaUrl(adId, signedUrl): 既にキャッシュにあれば blob URL、無ければ
//     signed URL からダウンロードしてキャッシュに入れた上で blob URL を返す。
//   evictAdsNotIn(currentAdIds): 現在の playlist に含まれない adId をすべて削除。
//     blob URL も revoke してメモリ解放。
//   getCacheStats(): { count, bytes } をデバッグ表示用に返す。

const CACHE_NAME = 'matchup-media-v1';

type CacheEntry = {
  blobUrl: string;
  bytes: number;
};

const memoryIndex = new Map<string, CacheEntry>();

// adId に対する Cache Storage の (擬似)リクエスト URL
function cacheKeyFor(adId: string): string {
  return `/__matchup-cache__/ad/${encodeURIComponent(adId)}`;
}

async function openCache(): Promise<Cache | null> {
  if (typeof caches === 'undefined') return null;
  try {
    return await caches.open(CACHE_NAME);
  } catch {
    return null;
  }
}

// メモリ index に無ければ Cache Storage を覗いて、見つかれば blob URL を作って index に入れる。
async function lookupCacheStorage(adId: string, cache: Cache | null): Promise<CacheEntry | null> {
  if (!cache) return null;
  try {
    const resp = await cache.match(cacheKeyFor(adId));
    if (!resp) return null;
    const blob = await resp.blob();
    const blobUrl = URL.createObjectURL(blob);
    const entry: CacheEntry = { blobUrl, bytes: blob.size };
    memoryIndex.set(adId, entry);
    return entry;
  } catch {
    return null;
  }
}

export async function getCachedMediaUrl(
  adId: string,
  signedUrl: string,
): Promise<string | null> {
  // 1. メモリ hit
  const inMemory = memoryIndex.get(adId);
  if (inMemory) return inMemory.blobUrl;

  // 2. Cache Storage hit
  const cache = await openCache();
  const inCache = await lookupCacheStorage(adId, cache);
  if (inCache) return inCache.blobUrl;

  // 3. ネットワークから取ってきて保存
  try {
    const resp = await fetch(signedUrl, { cache: 'no-store' });
    if (!resp.ok) return null;
    const blob = await resp.blob();
    if (blob.size === 0) return null;
    // Cache Storage に永続化 (容量に余裕が無ければ保存せず、今回のセッションだけ blob で再生)
    const refusal = cache ? await cacheRefusalReason(blob.size) : null;
    if (refusal) console.warn('[media-cache]', adId, refusal);
    if (cache && !refusal) {
      try {
        await cache.put(
          cacheKeyFor(adId),
          new Response(blob, { headers: { 'Content-Type': blob.type } }),
        );
      } catch (e) {
        // 容量超過などは無視 (再生は blob URL で継続できる)
        console.warn('[media-cache] cache.put failed', e);
      }
    }
    const blobUrl = URL.createObjectURL(blob);
    memoryIndex.set(adId, { blobUrl, bytes: blob.size });
    return blobUrl;
  } catch (e) {
    console.warn('[media-cache] fetch failed', adId, e);
    return null;
  }
}

// 現在のプレイリストに居ない adId のキャッシュをすべて削除。
// blob URL も revoke する (メモリ解放)。
export async function evictAdsNotIn(currentAdIds: Set<string>): Promise<void> {
  // メモリ index
  for (const [adId, entry] of memoryIndex.entries()) {
    if (currentAdIds.has(adId)) continue;
    try {
      URL.revokeObjectURL(entry.blobUrl);
    } catch {
      // noop
    }
    memoryIndex.delete(adId);
  }
  // Cache Storage
  const cache = await openCache();
  if (!cache) return;
  try {
    const keys = await cache.keys();
    for (const req of keys) {
      const m = req.url.match(/\/__matchup-cache__\/ad\/(.+)$/);
      if (!m) continue;
      const adId = decodeURIComponent(m[1]!);
      if (!currentAdIds.has(adId)) {
        await cache.delete(req);
      }
    }
  } catch (e) {
    console.warn('[media-cache] eviction failed', e);
  }
}

// メモリ index と Cache Storage の両方を空にする。
// CLEAR_CACHE コマンドが Cache Storage しか消していなかったため、モジュールレベルの
// memoryIndex に残った blob URL がヒットし続けて「クリアしたのに何も変わらない」
// 状態になっていた。両方消して初めてキャッシュを捨てたことになる。
export async function clearAllCachedMedia(): Promise<void> {
  for (const entry of memoryIndex.values()) {
    try {
      URL.revokeObjectURL(entry.blobUrl);
    } catch {
      // noop
    }
  }
  memoryIndex.clear();
  const cache = await openCache();
  if (!cache) return;
  try {
    const keys = await cache.keys();
    for (const req of keys) await cache.delete(req);
  } catch (e) {
    console.warn('[media-cache] clearAll failed', e);
  }
}

export function getCacheStats(): { count: number; bytes: number } {
  let bytes = 0;
  for (const e of memoryIndex.values()) bytes += e.bytes;
  return { count: memoryIndex.size, bytes };
}

// Storage 全体の使用量/上限と persisted フラグ。
// persisted=true なら自動 evict されない (ユーザー手動削除のみ)。
export type StorageQuota = {
  usage: number;
  quota: number;
  persisted: boolean;
};

export async function getStorageQuota(): Promise<StorageQuota | null> {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return null;
  try {
    const est = await navigator.storage.estimate();
    let persisted = false;
    if (navigator.storage.persisted) {
      try {
        persisted = await navigator.storage.persisted();
      } catch {
        persisted = false;
      }
    }
    return {
      usage: est.usage ?? 0,
      quota: est.quota ?? 0,
      persisted,
    };
  } catch {
    return null;
  }
}

// Android アプリ (MatchUpBridge.getDeviceState) が報告する実ディスクの空き。
// ブラウザ / 古いアプリでは null (= quota の確認だけになる)。
function deviceDiskSpace(): { free: number; total: number } | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as unknown as { MatchUpBridge?: { getDeviceState?: () => string } })
    .MatchUpBridge;
  if (!bridge?.getDeviceState) return null;
  try {
    const s = JSON.parse(bridge.getDeviceState()) as {
      freeStorageBytes?: number;
      totalStorageBytes?: number;
    };
    if (typeof s.freeStorageBytes !== 'number' || typeof s.totalStorageBytes !== 'number') {
      return null;
    }
    return { free: s.freeStorageBytes, total: s.totalStorageBytes };
  } catch {
    return null;
  }
}

// キャッシュ後も端末に残しておく空き: 全容量の 15% か 1.5GB の大きい方
function diskReserveBytes(totalBytes: number): number {
  return Math.max(totalBytes * 0.15, 1.5e9);
}

// 実ディスクの空きが分からない端末 (古いアプリ / ブラウザ) で、キャッシュに使ってよい上限。
// quota はディスクの 6 割程度まで出るので、その 3 割 (= ディスクの 2 割弱) に抑える。
const UNKNOWN_DISK_QUOTA_SHARE = 0.3;
// 同じく、1 本でこれを超えるものは保存しない (長尺動画はストリーミング再生のまま)
const UNKNOWN_DISK_MAX_ITEM_BYTES = 1e9;
// quota すら分からないときは、小さいものだけ保存する
const UNKNOWN_QUOTA_MAX_ITEM_BYTES = 100e6;

// bytes を新たにキャッシュしてよいか。だめなら理由 (ログ / 画面表示用)、よければ null。
//
// 端末の空きを使い切ると、OS / WebView がこのサイトのデータを localStorage (APIキー) ごと
// 消してしまう (d-tennis 相模原で長尺動画を入れた直後に起きた)。ブラウザの quota は
// 実ディスクの空きより大きく出るので、quota だけを見て溜めてはいけない。
async function cacheRefusalReason(bytes: number): Promise<string | null> {
  const mb = (n: number) => `${Math.round(n / 1e6)}MB`;
  const q = await getStorageQuota();
  if (q && q.quota > 0 && q.quota - q.usage < bytes * 1.1) {
    return `空き容量不足でキャッシュしません (必要 ${mb(bytes)} / 空き ${mb(q.quota - q.usage)})`;
  }
  const disk = deviceDiskSpace();
  if (disk) {
    // 実ディスクが分かる (Android アプリ): 本体に余裕を残す
    if (disk.free - bytes < diskReserveBytes(disk.total)) {
      return `端末の空き容量に余裕がないためキャッシュしません (必要 ${mb(bytes)} / 端末の空き ${mb(disk.free)})`;
    }
    return null;
  }
  // 実ディスクが分からない: quota の一部だけを使う
  if (!q || q.quota <= 0) {
    return bytes > UNKNOWN_QUOTA_MAX_ITEM_BYTES
      ? `容量が確認できないため大きいメディアはキャッシュしません (${mb(bytes)})`
      : null;
  }
  if (bytes > UNKNOWN_DISK_MAX_ITEM_BYTES) {
    return `端末の空き容量が確認できないため、1GB を超えるメディアはキャッシュしません (${mb(bytes)})`;
  }
  const budget = q.quota * UNKNOWN_DISK_QUOTA_SHARE;
  if (q.usage + bytes > budget) {
    return `キャッシュの上限に達しています (使用 ${mb(q.usage)} + ${mb(bytes)} > 上限 ${mb(budget)})`;
  }
  return null;
}

// Cache Storage を「永続」扱いに昇格させる要求。
// ブラウザ側で自動承諾されるかはエンゲージメント等の判断による。
// 戻り値は実際の永続化状態。
export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) return false;
  try {
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

// ── 長尺動画: ストリーミング再生 + 裏でキャッシュ ─────────────────────
//
// 60 分動画 (1〜3GB) を getCachedMediaUrl のように「全部落としてから再生」にすると、
// 落とし終わるまで配信全体が止まり、さらに resp.blob() でメモリに載せきれず落ちる。
// 長尺は:
//   1. キャッシュ済みならそれ (blob URL) を使う
//   2. 無ければ署名 URL のままストリーミング再生させ、裏で 1 本ずつ Cache Storage へ保存する
//      (cache.put(key, response) はボディをストリームのままディスクへ書くのでメモリを食わない)
//   3. 保存が終わったら onBackgroundCached を呼ぶ → 次の解決からキャッシュを使う
// 容量が足りないときは保存せず、ストリーミング再生のまま続ける。

// キャッシュがあれば blob URL、無ければ null (ネットワークには行かない)
export async function getCachedMediaUrlIfPresent(adId: string): Promise<string | null> {
  const inMemory = memoryIndex.get(adId);
  if (inMemory) return inMemory.blobUrl;
  const entry = await lookupCacheStorage(adId, await openCache());
  return entry?.blobUrl ?? null;
}

export type BackgroundCacheState = {
  activeAdId: string | null;
  activeBytes: number; // 進捗 (分かる範囲)
  activeTotalBytes: number | null;
  queued: number;
  lastError: string | null;
  doneCount: number;
};

const bg: {
  queue: { adId: string; url: string }[];
  active: { adId: string; abort: AbortController; cancelled: boolean } | null;
  state: BackgroundCacheState;
  listeners: Set<(adId: string) => void>;
} = {
  queue: [],
  active: null,
  state: {
    activeAdId: null,
    activeBytes: 0,
    activeTotalBytes: null,
    queued: 0,
    lastError: null,
    doneCount: 0,
  },
  listeners: new Set(),
};

export function getBackgroundCacheState(): BackgroundCacheState {
  return { ...bg.state, queued: bg.queue.length };
}

export function onBackgroundCached(fn: (adId: string) => void): () => void {
  bg.listeners.add(fn);
  return () => bg.listeners.delete(fn);
}

// 長尺動画を裏でキャッシュする予約。同じ adId は二重に積まない。
export function queueBackgroundCache(adId: string, signedUrl: string): void {
  if (memoryIndex.has(adId)) return;
  if (bg.active?.adId === adId) return;
  const queued = bg.queue.find((q) => q.adId === adId);
  if (queued) {
    queued.url = signedUrl; // 新しい署名 URL に差し替え (古い方は期限切れの可能性)
    return;
  }
  bg.queue.push({ adId, url: signedUrl });
  void pumpBackgroundQueue();
}

// プレイリストから外れた長尺の予約・ダウンロードを取り消す
export function cancelBackgroundCacheNotIn(currentAdIds: Set<string>): void {
  bg.queue = bg.queue.filter((q) => currentAdIds.has(q.adId));
  if (bg.active && !currentAdIds.has(bg.active.adId)) {
    bg.active.cancelled = true;
    bg.active.abort.abort();
  }
}

async function pumpBackgroundQueue(): Promise<void> {
  if (bg.active) return;
  const next = bg.queue.shift();
  if (!next) return;
  const abort = new AbortController();
  const active = { adId: next.adId, abort, cancelled: false };
  bg.active = active;
  bg.state.activeAdId = next.adId;
  bg.state.activeBytes = 0;
  bg.state.activeTotalBytes = null;
  try {
    const cache = await openCache();
    if (!cache) throw new Error('Cache Storage が使えません');
    // すでに保存済み (前回起動時に落とし終わっている)
    if (await cache.match(cacheKeyFor(next.adId))) {
      await lookupCacheStorage(next.adId, cache);
    } else {
      const resp = await fetch(next.url, { cache: 'no-store', signal: abort.signal });
      if (!resp.ok || !resp.body) throw new Error(`download ${resp.status}`);
      const total = Number(resp.headers.get('content-length') ?? '') || null;
      bg.state.activeTotalBytes = total;
      // 空き容量の確認 (足りなければ保存しない。再生はストリーミングのまま続く)。
      // サイズが分からないものは、書きながら膨らみ続ける恐れがあるので保存しない。
      const refusal = total ? await cacheRefusalReason(total) : 'サイズ不明のためキャッシュしません';
      if (refusal) {
        abort.abort();
        throw new Error(refusal);
      }
      // 進捗を数えながらそのままディスクへ流す
      const counted = resp.body.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, ctl) {
            bg.state.activeBytes += chunk.byteLength;
            ctl.enqueue(chunk);
          },
        }),
      );
      await cache.put(
        cacheKeyFor(next.adId),
        new Response(counted, {
          headers: {
            'Content-Type': resp.headers.get('content-type') ?? 'video/mp4',
            ...(total ? { 'Content-Length': String(total) } : {}),
          },
        }),
      );
      // 途中で切れていたら壊れたキャッシュになるので捨てる
      if (total && bg.state.activeBytes < total) {
        await cache.delete(cacheKeyFor(next.adId));
        throw new Error('ダウンロードが途中で切れました');
      }
      await lookupCacheStorage(next.adId, cache);
    }
    bg.state.doneCount += 1;
    bg.state.lastError = null;
    for (const fn of bg.listeners) {
      try {
        fn(next.adId);
      } catch {
        // noop
      }
    }
  } catch (e) {
    // プレイリストから外れて取り消した分はエラー扱いしない
    if (!active.cancelled) bg.state.lastError = e instanceof Error ? e.message : String(e);
    console.warn('[media-cache] background cache failed', next.adId, e);
  } finally {
    bg.active = null;
    bg.state.activeAdId = null;
    void pumpBackgroundQueue();
  }
}
