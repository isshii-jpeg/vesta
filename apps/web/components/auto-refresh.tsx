'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

// 一定間隔で router.refresh() を叩いて Server Component を再評価させる。
// API 越しの polling と違って Prisma クエリ → render 結果 全部やり直しになる。
export function AutoRefresh({ intervalMs = 30_000 }: { intervalMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => router.refresh(), intervalMs);
    return () => clearInterval(t);
  }, [router, intervalMs]);
  return null;
}
