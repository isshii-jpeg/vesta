'use server';

// グローバル管理者の個人設定 (自分のユーザーレコードに対する操作)。
import { revalidatePath } from 'next/cache';
import { requireGlobalAdmin } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

// 「今日のレポート」メールの受信オン/オフを切り替える。
export async function setDailyReportEnabled(enabled: boolean): Promise<void> {
  const user = await requireGlobalAdmin();
  await prisma.user.update({
    where: { id: user.id },
    data: { dailyReportEnabled: enabled },
  });
  revalidatePath('/admin');
}
