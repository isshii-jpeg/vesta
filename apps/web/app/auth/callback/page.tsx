// 招待メール / マジックリンクの着地点。2 flow の両方を扱う:
//
// 1. PKCE flow — query string に ?code=xxx
//    サーバ側で exchangeCodeForSession → Invite 行から Prisma profile を確保 → next へ redirect
//
// 2. Implicit flow — URL fragment (#access_token=...&refresh_token=...)
//    Supabase 標準の招待メールはこちら。fragment はサーバに届かないので
//    Client Component で setSession → next へ遷移。
//    profile 作成は /auth/update-password 到着時にサーバ側で行う。
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { ensureProfileFromInvite, safeNextPath } from '@/lib/invite-profile';
import { FragmentHandler } from './fragment-handler';

export default async function CallbackPage({
  searchParams,
}: {
  searchParams: Promise<{ code?: string; next?: string }>;
}) {
  const sp = await searchParams;
  const next = safeNextPath(sp.next, '/advertiser');

  if (sp.code) {
    // PKCE flow
    const supabase = await createClient();
    const { data, error } = await supabase.auth.exchangeCodeForSession(sp.code);
    if (error || !data.user?.email) {
      redirect('/login?error=exchange_failed');
    }
    await ensureProfileFromInvite(data.user.id, data.user.email);
    redirect(next);
  }

  // Implicit flow — client 側で fragment を読み取る
  return <FragmentHandler next={next} />;
}
