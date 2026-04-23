'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { createAdminClient } from '@/lib/supabase/admin';

const InviteSchema = z.object({
  email: z.string().email(),
  orgName: z.string().min(1).max(200),
});

export async function inviteAdvertiser(formData: FormData) {
  const admin = await requireAdmin();
  const parsed = InviteSchema.safeParse({
    email: formData.get('email'),
    orgName: formData.get('orgName'),
  });
  if (!parsed.success) {
    throw new Error('メールアドレスと組織名を確認してください');
  }

  const existingUser = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  if (existingUser) {
    throw new Error('このメールアドレスは既に登録されています');
  }

  // 1. 広告主組織を作成 (招待単位で1組織を新規作成)
  const org = await prisma.organization.create({
    data: { type: 'ADVERTISER', name: parsed.data.orgName },
  });

  // 2. 招待レコード (期限7日)
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  await prisma.invite.create({
    data: {
      email: parsed.data.email,
      orgId: org.id,
      role: 'ADVERTISER_ADMIN',
      invitedById: admin.id,
      expiresAt,
    },
  });

  // 3. Supabase Auth に招待メール送信
  // metadata に orgId/role を含めておき、callback 時に User profile を作る
  const supabase = createAdminClient();
  const origin = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3001';
  const { error } = await supabase.auth.admin.inviteUserByEmail(parsed.data.email, {
    data: { orgId: org.id, role: 'ADVERTISER_ADMIN' },
    redirectTo: `${origin}/auth/callback?next=/auth/update-password`,
  });
  if (error) {
    // 整合性のため Org/Invite は残しておく (admin が再送できる)
    throw new Error(`招待メール送信失敗: ${error.message}`);
  }

  revalidatePath('/admin/advertisers');
  redirect('/admin/advertisers');
}
