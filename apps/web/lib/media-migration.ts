// Supabase Storage (bucket "ads") → Cloudflare R2 への素材ファイルのコピー。
//
// DB の Ad.mediaUrl が指すファイルを同じパスで R2 に置く (DB は書き換えない)。
// R2 に同じサイズのものが既にあればスキップするので、何度実行してもよい。Supabase 側は消さない。
//
// MEDIA_STORAGE=supabase (アプリはまだ Supabase を使っている) のままでも動く。
// 切り替え前にコピーを済ませておけば、端末が素材を取れない時間が出ない。
//
// 呼び出し元:
//   - 管理 API op storage_migrate_to_r2 (本番の Vercel 上で実行。時間枠ごとに続きから)
//   - scripts/migrate-media-to-r2.ts (手元から本番の環境変数で実行)

import { prisma } from './prisma';
import { createAdminClient } from './supabase/admin';
import { headMedia, putMediaStream, r2Configured } from './media-storage';

export type MigrationReport = {
  apply: boolean;
  total: number;
  checked: number;
  copied: { path: string; sizeBytes: number }[];
  alreadyInR2: number;
  missingInSupabase: string[];
  failed: { path: string; error: string }[];
  // 時間切れで見ていないファイル数。0 になるまで繰り返す
  remaining: number;
  copiedBytes: number;
};

export async function migrateMediaToR2(opts: {
  apply: boolean;
  deadlineMs?: number; // Date.now() 基準の締め切り。これを過ぎたら次のファイルに進まない
  log?: (line: string) => void;
}): Promise<MigrationReport> {
  if (!r2Configured()) throw new Error('R2 が設定されていません (R2_* 環境変数)');
  const log = opts.log ?? (() => {});
  const supabase = createAdminClient();

  const ads = await prisma.ad.findMany({ select: { mediaUrl: true }, orderBy: { createdAt: 'asc' } });
  const paths = Array.from(new Set(ads.map((a) => a.mediaUrl).filter(Boolean)));
  const report: MigrationReport = {
    apply: opts.apply,
    total: paths.length,
    checked: 0,
    copied: [],
    alreadyInR2: 0,
    missingInSupabase: [],
    failed: [],
    remaining: 0,
    copiedBytes: 0,
  };

  for (const [i, path] of paths.entries()) {
    if (opts.deadlineMs && Date.now() > opts.deadlineMs) {
      report.remaining = paths.length - i;
      break;
    }
    report.checked++;
    const tag = `[${i + 1}/${paths.length}] ${path}`;
    try {
      const { data, error } = await supabase.storage.from('ads').createSignedUrl(path, 60 * 60);
      if (error || !data) {
        // R2 にだけある (切り替え後に上がった) ファイルはここに来る
        if (await headMedia(path, { target: 'r2' })) report.alreadyInR2++;
        else report.missingInSupabase.push(path);
        continue;
      }
      const src = await fetch(data.signedUrl);
      if (!src.ok || !src.body) {
        await src.body?.cancel();
        if (await headMedia(path, { target: 'r2' })) report.alreadyInR2++;
        else report.missingInSupabase.push(path);
        log(`${tag}: Supabase から取得できません (${src.status})`);
        continue;
      }
      const size = Number(src.headers.get('content-length') ?? NaN);
      const type = src.headers.get('content-type') ?? 'application/octet-stream';
      const existing = await headMedia(path, { target: 'r2' });
      if (existing && existing.sizeBytes === size) {
        await src.body.cancel();
        report.alreadyInR2++;
        continue;
      }
      if (!Number.isFinite(size)) {
        await src.body.cancel();
        throw new Error('content-length が分かりません');
      }
      if (!opts.apply) {
        await src.body.cancel();
        report.copied.push({ path, sizeBytes: size });
        report.copiedBytes += size;
        log(`${tag}: コピー予定 ${(size / 1024 / 1024).toFixed(1)}MB`);
        continue;
      }
      const t0 = Date.now();
      await putMediaStream(path, src.body, size, type);
      const after = await headMedia(path, { target: 'r2' });
      if (!after || after.sizeBytes !== size) {
        throw new Error(`コピー後のサイズが一致しません (${after?.sizeBytes ?? 'なし'} != ${size})`);
      }
      report.copied.push({ path, sizeBytes: size });
      report.copiedBytes += size;
      log(`${tag}: コピー ${(size / 1024 / 1024).toFixed(1)}MB ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      report.failed.push({ path, error: msg });
      log(`${tag}: 失敗 ${msg}`);
    }
  }
  return report;
}
