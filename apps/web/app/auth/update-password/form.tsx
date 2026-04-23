'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import type { UserRole } from '@prisma/client';

export function UpdatePasswordForm({ role }: { role: UserRole }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const onSubmit = async (formData: FormData) => {
    setError(null);
    const password = String(formData.get('password') ?? '');
    const confirm = String(formData.get('confirm') ?? '');
    if (password.length < 8) {
      setError('パスワードは8文字以上にしてください');
      return;
    }
    if (password !== confirm) {
      setError('確認用パスワードが一致しません');
      return;
    }

    const supabase = createClient();
    const { error } = await supabase.auth.updateUser({ password });
    if (error) {
      setError(error.message);
      return;
    }

    startTransition(() => {
      router.replace(role === 'ADMIN' ? '/admin' : '/advertiser');
    });
  };

  return (
    <form action={onSubmit} className="space-y-4 rounded-lg border border-neutral-200 bg-white p-6">
      <label className="block">
        <span className="text-sm font-medium">新しいパスワード (8文字以上)</span>
        <input
          name="password"
          type="password"
          required
          minLength={8}
          className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600"
        />
      </label>
      <label className="block">
        <span className="text-sm font-medium">確認用</span>
        <input
          name="confirm"
          type="password"
          required
          minLength={8}
          className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600"
        />
      </label>
      {error && <p className="text-sm text-brand-700">{error}</p>}
      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-md bg-brand-600 py-2 text-white font-medium hover:bg-brand-700 disabled:opacity-60"
      >
        {pending ? '保存中...' : '保存'}
      </button>
    </form>
  );
}
