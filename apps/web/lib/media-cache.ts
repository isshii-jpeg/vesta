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
    // Cache Storage に永続化 (容量超過時は put が reject される)
    if (cache) {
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
