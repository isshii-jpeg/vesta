'use client';

// 管理画面からの素材アップロード (ブラウザ → ストレージの署名 URL へ直接 PUT。Vercel を経由しない)。
//
// 60 分動画 (数 GB) だと何分もかかるので、XMLHttpRequest で PUT して進捗を出す。
// 大きいファイル (MULTIPART_THRESHOLD_BYTES 超) は、R2 なら分割して送る:
// 回線が一瞬切れても、失敗したパートだけ送り直せば済む (1 本の PUT だと最初からやり直し)。

import {
  abortMultipartUpload,
  completeMultipartUpload,
  startMultipartUpload,
} from '@/app/(admin)/admin/media-upload-actions';
import { MULTIPART_THRESHOLD_BYTES } from './media-limits';

export type UploadProgress = { loaded: number; total: number };

type PutResult = { etag: string | null };

function putWithProgress(
  url: string,
  body: Blob,
  contentType: string | null,
  onProgress: (loaded: number) => void,
): Promise<PutResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    if (contentType) xhr.setRequestHeader('content-type', contentType);
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve({ etag: xhr.getResponseHeader('ETag') });
      else reject(new Error(`アップロード失敗 (${xhr.status}): ${xhr.responseText.slice(0, 200)}`));
    };
    xhr.onerror = () => reject(new Error('アップロード中に通信が切れました'));
    xhr.onabort = () => reject(new Error('アップロードを中止しました'));
    xhr.send(body);
  });
}

export function uploadToSignedUrlWithProgress(
  signedUrl: string,
  file: File,
  onProgress: (p: UploadProgress) => void,
): Promise<void> {
  return putWithProgress(signedUrl, file, file.type || 'application/octet-stream', (loaded) =>
    onProgress({ loaded, total: file.size }),
  ).then(() => undefined);
}

const PART_CONCURRENCY = 4;
const PART_RETRIES = 5;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// prepare*Upload の戻り値をそのまま渡す。分割できるときは分割、できなければ 1 本の PUT。
export async function uploadMediaFile(
  prep: { objectPath: string; signedUrl: string; multipart?: boolean },
  file: File,
  onProgress: (p: UploadProgress) => void,
): Promise<void> {
  if (!prep.multipart || file.size <= MULTIPART_THRESHOLD_BYTES) {
    await uploadToSignedUrlWithProgress(prep.signedUrl, file, onProgress);
    return;
  }

  const mime = file.type || 'application/octet-stream';
  const mp = await startMultipartUpload(prep.objectPath, mime, file.size);
  const loadedByPart = new Array<number>(mp.partUrls.length).fill(0);
  const report = () => onProgress({ loaded: loadedByPart.reduce((a, b) => a + b, 0), total: file.size });
  const etags = new Array<string>(mp.partUrls.length);

  let next = 0;
  let failed: Error | null = null;
  async function worker() {
    while (!failed && next < mp.partUrls.length) {
      const i = next++;
      const blob = file.slice(i * mp.partSize, Math.min(file.size, (i + 1) * mp.partSize));
      for (let attempt = 1; ; attempt++) {
        try {
          const r = await putWithProgress(mp.partUrls[i]!, blob, null, (loaded) => {
            loadedByPart[i] = loaded;
            report();
          });
          if (!r.etag) throw new Error('ETag が読めません (R2 の CORS で ETag を公開してください)');
          etags[i] = r.etag;
          loadedByPart[i] = blob.size;
          report();
          break;
        } catch (e) {
          loadedByPart[i] = 0;
          report();
          if (failed) return;
          if (attempt >= PART_RETRIES) {
            failed = e instanceof Error ? e : new Error(String(e));
            return;
          }
          await sleep(Math.min(30_000, 1000 * 2 ** attempt));
        }
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(PART_CONCURRENCY, mp.partUrls.length) }, worker));
  if (failed) {
    await abortMultipartUpload(prep.objectPath, mp.uploadId).catch(() => {});
    throw failed;
  }
  await completeMultipartUpload(
    prep.objectPath,
    mp.uploadId,
    etags.map((etag, i) => ({ partNumber: i + 1, etag })),
  );
}

// 動画ファイルの実尺 (秒, 切り上げ)。読めなければ null。
export function readVideoDurationSec(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.preload = 'metadata';
    const done = (sec: number | null) => {
      URL.revokeObjectURL(url);
      v.removeAttribute('src');
      resolve(sec);
    };
    v.onloadedmetadata = () =>
      done(Number.isFinite(v.duration) && v.duration > 0 ? Math.ceil(v.duration) : null);
    v.onerror = () => done(null);
    setTimeout(() => done(null), 15_000);
    v.src = url;
  });
}

// 画像・動画の幅と高さ (px)。読めなければ null。画面へのはめ方の警告と切り取りに使う。
export function readMediaDimensions(file: File): Promise<{ widthPx: number; heightPx: number } | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    let settled = false;
    const done = (d: { widthPx: number; heightPx: number } | null) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(url);
      resolve(d && d.widthPx > 0 && d.heightPx > 0 ? d : null);
    };
    setTimeout(() => done(null), 15_000);
    if (file.type.startsWith('video/')) {
      const v = document.createElement('video');
      v.preload = 'metadata';
      v.onloadedmetadata = () => done({ widthPx: v.videoWidth, heightPx: v.videoHeight });
      v.onerror = () => done(null);
      v.src = url;
    } else if (file.type.startsWith('image/')) {
      const img = new Image();
      img.onload = () => done({ widthPx: img.naturalWidth, heightPx: img.naturalHeight });
      img.onerror = () => done(null);
      img.src = url;
    } else {
      done(null);
    }
  });
}

export { formatBytes } from './media-limits';
