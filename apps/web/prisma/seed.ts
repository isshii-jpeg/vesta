// MatchUp - 初期 seed
//
// 1. 管理者組織と初期管理者ユーザー (bsbraveshine777@gmail.com) を作成
//    - Supabase Auth に user を作成し、その uuid を Prisma の User.id として保存
// 2. 端末ティア別の初期 PricingRule を投入 (1秒あたり JPY)
//
// 冪等性: 既に存在するレコードは更新せずスキップ

import { PrismaClient, OrgType, UserRole, PlayerTier } from '@prisma/client';
import { createClient } from '@supabase/supabase-js';

const prisma = new PrismaClient();

const ADMIN_EMAIL = 'bsbraveshine777@gmail.com';
const ADMIN_INITIAL_PASSWORD = 'ChangeMe!2026'; // 初回ログイン後に変更してもらう
const ADMIN_ORG_NAME = 'MatchUp Operations';

// 端末ティア別の 1秒あたり単価 (税抜き JPY)
// 必要に応じて運用で変更
const TIER_PRICING: Record<PlayerTier, number> = {
  TIER_A: 50, // 駅前など高単価
  TIER_B: 25, // 商業施設など中単価
  TIER_C: 10, // その他
};

async function main() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error(
      'NEXT_PUBLIC_SUPABASE_URL と SUPABASE_SERVICE_ROLE_KEY を環境変数で指定してください',
    );
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // ── 管理者組織 ──
  let adminOrg = await prisma.organization.findFirst({
    where: { type: OrgType.ADMIN },
  });
  if (!adminOrg) {
    adminOrg = await prisma.organization.create({
      data: { type: OrgType.ADMIN, name: ADMIN_ORG_NAME },
    });
    console.log(`✔ Created admin org: ${adminOrg.name} (${adminOrg.id})`);
  } else {
    console.log(`• Admin org already exists: ${adminOrg.id}`);
  }

  // ── 管理者ユーザー (Supabase Auth + Prisma profile) ──
  const existingProfile = await prisma.user.findUnique({
    where: { email: ADMIN_EMAIL },
  });

  if (existingProfile) {
    console.log(`• Admin user already exists: ${ADMIN_EMAIL} (${existingProfile.id})`);
  } else {
    // Supabase Auth に user 作成 (email_confirm=true でメール認証スキップ)
    const { data, error } = await supabase.auth.admin.createUser({
      email: ADMIN_EMAIL,
      password: ADMIN_INITIAL_PASSWORD,
      email_confirm: true,
    });
    if (error) {
      // 既に Supabase 側に居る場合は user を取得
      if (error.message.includes('already')) {
        const { data: list } = await supabase.auth.admin.listUsers();
        const found = list?.users.find((u) => u.email === ADMIN_EMAIL);
        if (!found) throw error;
        await prisma.user.create({
          data: {
            id: found.id,
            email: ADMIN_EMAIL,
            orgId: adminOrg.id,
            role: UserRole.ADMIN,
          },
        });
        console.log(`✔ Linked existing Supabase user to Prisma profile: ${found.id}`);
      } else {
        throw error;
      }
    } else if (data.user) {
      await prisma.user.create({
        data: {
          id: data.user.id,
          email: ADMIN_EMAIL,
          orgId: adminOrg.id,
          role: UserRole.ADMIN,
        },
      });
      console.log(`✔ Created admin user: ${ADMIN_EMAIL} (${data.user.id})`);
      console.log(`  Initial password: ${ADMIN_INITIAL_PASSWORD} (要変更)`);
    }
  }

  // ── Storage bucket "ads" ──
  // 広告素材保存用。public=false (アクセスは署名URL経由のみ)
  const { data: buckets } = await supabase.storage.listBuckets();
  const hasAdsBucket = buckets?.some((b) => b.name === 'ads');
  // 上限 4GB: 60 分程度の長尺動画まで (lib/media-limits.ts の MAX_UPLOAD_BYTES と合わせる)。
  // 長尺は音声正規化 (Vercel /tmp に 2 ファイル持つ方式) の対象外にして、解析だけ
  // ストリームで行うので /tmp の 500MB に縛られない。プロジェクト全体の上限
  // (Supabase ダッシュボード → Storage → Settings) もこれ以上にしておくこと。
  const adsBucketOptions = {
    public: false,
    fileSizeLimit: 4 * 1024 * 1024 * 1024,
    allowedMimeTypes: ['image/png', 'image/jpeg', 'image/webp', 'video/mp4', 'video/webm'],
  };
  if (!hasAdsBucket) {
    const { error: bErr } = await supabase.storage.createBucket('ads', adsBucketOptions);
    if (bErr) console.warn(`! createBucket warning: ${bErr.message}`);
    else console.log(`✔ Created Storage bucket: ads`);
  } else {
    // 既存 bucket も上限を揃える (以前は 200MB で作っていた)
    const { error: uErr } = await supabase.storage.updateBucket('ads', adsBucketOptions);
    if (uErr) console.warn(`! updateBucket warning: ${uErr.message}`);
    else console.log(`• Storage bucket "ads" already exists (limits updated)`);
  }

  // ── ティア別 PricingRule ──
  for (const [tier, price] of Object.entries(TIER_PRICING) as [PlayerTier, number][]) {
    const existing = await prisma.pricingRule.findFirst({
      where: { tier, playerId: null, validTo: null },
    });
    if (existing) {
      console.log(`• PricingRule for ${tier} already exists (${existing.pricePerSecJpy} JPY/sec)`);
      continue;
    }
    await prisma.pricingRule.create({
      data: {
        tier,
        pricePerSecJpy: price,
      },
    });
    console.log(`✔ Created PricingRule: ${tier} = ${price} JPY/sec`);
  }

  console.log('\n✅ Seed complete');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
