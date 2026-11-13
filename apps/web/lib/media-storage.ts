// 素材ファイル (Ad.mediaUrl が指すオブジェクト) の保存先。サーバ専用。
//
// 本番は Cloudflare R2 (S3 互換 API・転送量無料)。R2 の環境変数が無いとき
// (ローカルの supabase start だけで動かすとき) は従来どおり Supabase Storage の bucket "ads"。
//   R2_ACCOUNT_ID / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY / R2_BUCKET
//   MEDIA_STORAGE=supabase で R2 の設定があっても Supabase を使う
//     (ローカル開発で本番バケットを汚さない / 本番の切り替え前に R2 へコピーしておくため)
//
// Ad.mediaUrl はどちらでも同じ「バケット内のパス」({orgId}/{timestamp}_{name})。
// 既存ファイルの移行は scripts/migrate-media-to-r2.ts (パスはそのままコピーする)。
//
// 端末スクリーンショット (lib/screenshot-storage.ts) は小さく転送も少ないので Supabase のまま。

import { AwsClient } from 'aws4fetch';
import { createAdminClient } from '@/lib/supabase/admin';
export { MULTIPART_THRESHOLD_BYTES } from '@/lib/media-limits';

const SUPABASE_BUCKET = 'ads';

// S3 の署名付き URL の有効期限の上限 (7 日)
const MAX_PRESIGN_SEC = 7 * 24 * 60 * 60;

type R2Config = { accountId: string; bucket: string; client: AwsClient };

let r2Cache: R2Config | null | undefined;

// R2 の接続設定 (MEDIA_STORAGE の指定は見ない)。移行スクリプトはこちらを使う
function r2Raw(): R2Config | null {
  if (r2Cache !== undefined) return r2Cache;
  const accountId = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const bucket = process.env.R2_BUCKET;
  r2Cache =
    accountId && accessKeyId && secretAccessKey && bucket
      ? {
          accountId,
          bucket,
          client: new AwsClient({ accessKeyId, secretAccessKey, service: 's3', region: 'auto' }),
        }
      : null;
  return r2Cache;
}

// アプリが実際に使う保存先。MEDIA_STORAGE=supabase なら R2 の設定があっても Supabase
function r2(): R2Config | null {
  return process.env.MEDIA_STORAGE === 'supabase' ? null : r2Raw();
}

export type MediaBackend = 'r2' | 'supabase';

export function mediaBackend(): MediaBackend {
  return r2() ? 'r2' : 'supabase';
}

export function r2Configured(): boolean {
  return r2Raw() !== null;
}

function assertPath(path: string): void {
  if (!path || path.startsWith('/') || path.includes('..') || path.includes('\\')) {
    throw new Error(`不正なオブジェクトパスです: ${path}`);
  }
}

function r2ObjectUrl(cfg: R2Config, path: string, query?: Record<string, string>): URL {
  assertPath(path);
  const key = path.split('/').map(encodeURIComponent).join('/');
  const url = new URL(`https://${cfg.accountId}.r2.cloudflarestorage.com/${cfg.bucket}/${key}`);
  for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, v);
  return url;
}

async function presign(cfg: R2Config, method: 'GET' | 'PUT', url: URL, ttlSec: number): Promise<string> {
  url.searchParams.set('X-Amz-Expires', String(Math.max(1, Math.min(MAX_PRESIGN_SEC, Math.floor(ttlSec)))));
  const signed = await cfg.client.sign(new Request(url, { method }), { aws: { signQuery: true } });
  return signed.url;
}

// サーバから R2 を直接叩く (本文は署名しない: 数百 MB をハッシュしないため)
async function r2Fetch(
  cfg: R2Config,
  method: string,
  url: URL,
  init: { body?: BodyInit; headers?: Record<string, string> } = {},
): Promise<Response> {
  const headers: Record<string, string> = { 'x-amz-content-sha256': 'UNSIGNED-PAYLOAD', ...init.headers };
  const req = await cfg.client.sign(url.toString(), { method, headers, body: init.body });
  return fetch(req, init.body ? ({ duplex: 'half' } as RequestInit) : undefined);
}

async function r2Error(res: Response, what: string): Promise<Error> {
  const text = await res.text().catch(() => '');
  const code = text.match(/<Code>([^<]+)<\/Code>/)?.[1];
  return new Error(`R2 ${what} 失敗 (${res.status}${code ? ` ${code}` : ''})`);
}

// ── 再生・プレビュー用の署名 URL ──────────────────────────────────

export async function signMediaUrl(path: string, ttlSec: number): Promise<string | null> {
  return (await signMediaUrls([path], ttlSec)).get(path) ?? null;
}

// 署名できなかったパスは null。R2 はローカル計算なので失敗しない (存在確認もしない)。
export async function signMediaUrls(paths: string[], ttlSec: number): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  const unique = Array.from(new Set(paths.filter(Boolean)));
  if (unique.length === 0) return out;
  const cfg = r2();
  if (cfg) {
    await Promise.all(
      unique.map(async (p) => {
        try {
          out.set(p, await presign(cfg, 'GET', r2ObjectUrl(cfg, p), ttlSec));
        } catch {
          out.set(p, null);
        }
      }),
    );
    return out;
  }
  const { data, error } = await createAdminClient().storage.from(SUPABASE_BUCKET).createSignedUrls(unique, ttlSec);
  if (error) console.error('[media-storage] createSignedUrls failed', { count: unique.length, error: error.message });
  for (const row of data ?? []) out.set(row.path ?? '', row.error ? null : row.signedUrl);
  return out;
}

// ── アップロード (ブラウザ / API クライアントが直接 PUT する) ─────────

export const UPLOAD_URL_TTL_SEC = 12 * 60 * 60; // 数 GB を遅い回線で送っても切れないように

// 1 回の PUT で送る署名 URL。R2 の単発 PUT は 5GiB 弱まで (MAX_UPLOAD_BYTES 4GB は収まる)。
// Content-Type は署名に含めないので、PUT 側で付けたものがそのまま保存される。
export async function createMediaUploadUrl(path: string): Promise<{ path: string; signedUrl: string }> {
  const cfg = r2();
  if (cfg) {
    return { path, signedUrl: await presign(cfg, 'PUT', r2ObjectUrl(cfg, path), UPLOAD_URL_TTL_SEC) };
  }
  const { data, error } = await createAdminClient().storage.from(SUPABASE_BUCKET).createSignedUploadUrl(path);
  if (error || !data) throw new Error(`署名URL発行失敗: ${error?.message ?? 'unknown'}`);
  return { path: data.path, signedUrl: data.signedUrl };
}

// ── 分割アップロード (R2 のみ) ───────────────────────────────────
//
// 数 GB を 1 本の PUT で送ると、途中で回線が切れたら最初からやり直しになる。
// 分割すれば失敗した部分だけ送り直せる。全パート (最後以外) は同じサイズである必要がある。

const MIN_PART_BYTES = 16 * 1024 * 1024;
const MAX_PARTS = 1000;

export function multipartAvailable(): boolean {
  return r2() !== null;
}

export function partSizeFor(sizeBytes: number): number {
  return Math.max(MIN_PART_BYTES, Math.ceil(sizeBytes / MAX_PARTS / (1024 * 1024)) * 1024 * 1024);
}

export type MultipartUpload = {
  uploadId: string;
  partSize: number;
  // partNumber は 1 始まり。partUrls[i] が partNumber i+1
  partUrls: string[];
};

export async function createMultipartMediaUpload(
  path: string,
  contentType: string,
  sizeBytes: number,
): Promise<MultipartUpload> {
  const cfg = r2();
  if (!cfg) throw new Error('分割アップロードは R2 のときだけ使えます');
  const res = await r2Fetch(cfg, 'POST', r2ObjectUrl(cfg, path, { uploads: '' }), {
    headers: { 'content-type': contentType },
  });
  if (!res.ok) throw await r2Error(res, '分割アップロード開始');
  const uploadId = (await res.text()).match(/<UploadId>([^<]+)<\/UploadId>/)?.[1];
  if (!uploadId) throw new Error('R2 分割アップロード開始: UploadId が返りませんでした');

  const partSize = partSizeFor(sizeBytes);
  const count = Math.max(1, Math.ceil(sizeBytes / partSize));
  const partUrls = await Promise.all(
    Array.from({ length: count }, (_, i) =>
      presign(
        cfg,
        'PUT',
        r2ObjectUrl(cfg, path, { partNumber: String(i + 1), uploadId }),
        UPLOAD_URL_TTL_SEC,
      ),
    ),
  );
  return { uploadId, partSize, partUrls };
}

const xmlEscape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export async function completeMultipartMediaUpload(
  path: string,
  uploadId: string,
  parts: { partNumber: number; etag: string }[],
): Promise<void> {
  const cfg = r2();
  if (!cfg) throw new Error('分割アップロードは R2 のときだけ使えます');
  const sorted = [...parts].sort((a, b) => a.partNumber - b.partNumber);
  const body =
    '<CompleteMultipartUpload>' +
    sorted
      .map((p) => `<Part><PartNumber>${p.partNumber}</PartNumber><ETag>${xmlEscape(p.etag)}</ETag></Part>`)
      .join('') +
    '</CompleteMultipartUpload>';
  const res = await r2Fetch(cfg, 'POST', r2ObjectUrl(cfg, path, { uploadId }), {
    body,
    headers: { 'content-type': 'application/xml' },
  });
  // S3 は 200 で本文に <Error> を返すことがある
  const text = await res.text();
  if (!res.ok || text.includes('<Error>')) {
    const code = text.match(/<Code>([^<]+)<\/Code>/)?.[1];
    throw new Error(`R2 分割アップロード完了 失敗 (${res.status}${code ? ` ${code}` : ''})`);
  }
}

export async function abortMultipartMediaUpload(path: string, uploadId: string): Promise<void> {
  const cfg = r2();
  if (!cfg) return;
  const res = await r2Fetch(cfg, 'DELETE', r2ObjectUrl(cfg, path, { uploadId }));
  if (!res.ok && res.status !== 404) throw await r2Error(res, '分割アップロード中止');
}

// ── サーバ側の読み書き ───────────────────────────────────────────

// 存在すればサイズ (bytes)、無ければ null
export async function headMedia(
  path: string,
  opts: { target?: 'current' | 'r2' } = {},
): Promise<{ sizeBytes: number; contentType: string | null } | null> {
  const cfg = opts.target === 'r2' ? r2Raw() : r2();
  if (opts.target === 'r2' && !cfg) throw new Error('R2 が設定されていません');
  if (cfg) {
    const res = await r2Fetch(cfg, 'HEAD', r2ObjectUrl(cfg, path));
    if (res.status === 404) return null;
    if (!res.ok) throw await r2Error(res, '存在確認');
    return {
      sizeBytes: Number(res.headers.get('content-length') ?? 0),
      contentType: res.headers.get('content-type'),
    };
  }
  const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
  const name = path.slice(path.lastIndexOf('/') + 1);
  const { data, error } = await createAdminClient().storage.from(SUPABASE_BUCKET).list(dir, { search: name });
  if (error) throw new Error(`存在確認失敗: ${error.message}`);
  const hit = data?.find((o) => o.name === name);
  if (!hit) return null;
  const meta = (hit.metadata ?? {}) as { size?: number; mimetype?: string };
  return { sizeBytes: Number(meta.size ?? 0), contentType: meta.mimetype ?? null };
}

export async function downloadMedia(path: string): Promise<Buffer> {
  const cfg = r2();
  if (cfg) {
    const res = await r2Fetch(cfg, 'GET', r2ObjectUrl(cfg, path));
    if (!res.ok) throw await r2Error(res, 'ダウンロード');
    return Buffer.from(await res.arrayBuffer());
  }
  const dl = await createAdminClient().storage.from(SUPABASE_BUCKET).download(path);
  if (dl.error || !dl.data) throw new Error(`download failed: ${dl.error?.message ?? 'unknown'}`);
  return Buffer.from(await dl.data.arrayBuffer());
}

// 上書き保存 (音量正規化の書き戻しなど)
export async function uploadMedia(path: string, body: Buffer, contentType: string): Promise<void> {
  const cfg = r2();
  if (cfg) {
    const res = await r2Fetch(cfg, 'PUT', r2ObjectUrl(cfg, path), {
      body: new Uint8Array(body),
      headers: { 'content-type': contentType, 'content-length': String(body.byteLength) },
    });
    if (!res.ok) throw await r2Error(res, 'アップロード');
    return;
  }
  const up = await createAdminClient()
    .storage.from(SUPABASE_BUCKET)
    .upload(path, body, { contentType, upsert: true });
  if (up.error) throw new Error(`upload failed: ${up.error.message}`);
}

// 大きいファイルをメモリに載せずに R2 へ流し込む (移行スクリプト用)
export async function putMediaStream(
  path: string,
  body: ReadableStream<Uint8Array>,
  sizeBytes: number,
  contentType: string,
): Promise<void> {
  const cfg = r2Raw();
  if (!cfg) throw new Error('R2 が設定されていません');
  const res = await r2Fetch(cfg, 'PUT', r2ObjectUrl(cfg, path), {
    body,
    headers: { 'content-type': contentType, 'content-length': String(sizeBytes) },
  });
  if (!res.ok) throw await r2Error(res, 'アップロード');
}

// 削除。失敗してもログだけ (DB 側の削除を止めない。残骸は孤児になるだけ)
export async function removeMedia(paths: string[]): Promise<void> {
  const unique = Array.from(new Set(paths.filter(Boolean)));
  if (unique.length === 0) return;
  const cfg = r2();
  if (cfg) {
    await Promise.all(
      unique.map(async (p) => {
        try {
          const res = await r2Fetch(cfg, 'DELETE', r2ObjectUrl(cfg, p));
          if (!res.ok && res.status !== 404) console.error('[media-storage] delete failed', p, res.status);
        } catch (e) {
          console.error('[media-storage] delete failed', p, e);
        }
      }),
    );
    return;
  }
  const { error } = await createAdminClient().storage.from(SUPABASE_BUCKET).remove(unique);
  if (error) console.error('[media-storage] remove failed', error.message);
}
