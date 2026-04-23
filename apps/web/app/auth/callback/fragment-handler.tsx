'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';

export function FragmentHandler({ next }: { next: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const ranRef = useRef(false);

  useEffect(() => {
    if (ranRef.current) return;
    ranRef.current = true;

    const hash = window.location.hash.startsWith('#')
      ? window.location.hash.slice(1)
      : window.location.hash;
    const params = new URLSearchParams(hash);

    const errorDesc = params.get('error_description') ?? params.get('error');
    if (errorDesc) {
      setError(decodeURIComponent(errorDesc));
      return;
    }

    const access_token = params.get('access_token');
    const refresh_token = params.get('refresh_token');
    if (!access_token || !refresh_token) {
      setError('URL に認証情報が含まれていません');
      return;
    }

    const supabase = createClient();
    (async () => {
      const { error } = await supabase.auth.setSession({ access_token, refresh_token });
      if (error) {
        setError(error.message);
        return;
      }
      // fragment を URL から消して遷移
      router.replace(next);
    })();
  }, [next, router]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-neutral-50 px-4">
      <div className="space-y-3 text-center">
        {error ? (
          <>
            <p className="text-sm font-medium text-brand-700">認証に失敗しました</p>
            <p className="text-xs text-neutral-600">{error}</p>
            <a href="/login" className="inline-block text-sm text-brand-700 underline">
              ログイン画面へ
            </a>
          </>
        ) : (
          <>
            <div className="mx-auto h-8 w-8 animate-spin rounded-full border-4 border-brand-600 border-t-transparent" />
            <p className="text-sm text-neutral-600">認証中...</p>
          </>
        )}
      </div>
    </main>
  );
}
