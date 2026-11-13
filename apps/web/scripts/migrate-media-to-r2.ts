// 既存の素材ファイルを Supabase Storage (bucket "ads") から Cloudflare R2 へコピーする (lib/media-migration.ts)。
//
//   cd apps/web
//   node_modules/.bin/tsx --env-file=<本番の env> scripts/migrate-media-to-r2.ts          # 確認だけ
//   node_modules/.bin/tsx --env-file=<本番の env> scripts/migrate-media-to-r2.ts --apply  # コピー
//
// 必要な環境変数: DATABASE_URL, NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, R2_*
// 本番の秘密情報を手元に置きたくなければ、デプロイ後に管理 API op storage_migrate_to_r2 でも同じことができる。

import { migrateMediaToR2 } from '../lib/media-migration';
import { prisma } from '../lib/prisma';

const apply = process.argv.includes('--apply');

migrateMediaToR2({ apply, log: (l) => console.log(l) })
  .then(async (r) => {
    console.log(
      `${apply ? 'コピー' : 'コピー予定'} ${r.copied.length} 件 (${(r.copiedBytes / 1024 / 1024).toFixed(1)}MB) / ` +
        `R2 に既にある ${r.alreadyInR2} 件 / どこにも無い ${r.missingInSupabase.length} 件 / 失敗 ${r.failed.length} 件`,
    );
    await prisma.$disconnect();
    process.exit(r.failed.length > 0 ? 1 : 0);
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
