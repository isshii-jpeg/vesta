'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { prisma } from '@/lib/prisma';

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export async function login(formData: FormData) {
  const parsed = LoginSchema.safeParse({
    email: formData.get('email'),
    password: formData.get('password'),
  });
  if (!parsed.success) {
    return { error: 'メールアドレスまたはパスワードの形式が正しくありません' };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error || !data.user) {
    return { error: 'メールアドレスまたはパスワードが間違っています' };
  }

  const profile = await prisma.user.findUnique({ where: { id: data.user.id } });
  if (!profile) {
    await supabase.auth.signOut();
    return { error: 'プロファイルが見つかりません。管理者に連絡してください。' };
  }

  revalidatePath('/', 'layout');
  redirect(profile.role === 'ADMIN' ? '/admin' : '/advertiser');
}

export async function logout() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  revalidatePath('/', 'layout');
  redirect('/login');
}
