// グローバル管理者の 2段階認証画面。
// パスワードでログインした直後、または 2段階認証済みセッションの期限切れ後にここへ来る。
// 未登録なら方式 (メール / 認証アプリ) を選んで登録し、登録済みならコードを確認する。
import { redirect } from 'next/navigation';
import QRCode from 'qrcode';
import { getAuthState } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isEmailMfaAvailable } from '@/lib/mfa';
import { generateTotpSecret, totpUri } from '@/lib/totp';
import { BrandMark } from '@/components/brand';
import { logout } from '@/app/login/actions';
import { MfaForm } from './form';

export const dynamic = 'force-dynamic';

export default async function MfaPage() {
  const state = await getAuthState();
  if (state.kind === 'none') redirect('/login');
  if (state.kind === 'ok') redirect('/admin');

  const { profile } = state;
  const emailAvailable = isEmailMfaAvailable();

  let mode: 'email' | 'totp' | 'enroll';
  let totp: { secret: string; qrDataUrl: string } | null = null;
  if (profile.mfaMethod === 'EMAIL') mode = 'email';
  else if (profile.mfaMethod === 'TOTP' && profile.mfaTotpSecret) mode = 'totp';
  else {
    mode = 'enroll';
    // 登録途中のシークレットは確定するまで使い回す (再読み込みで QR が変わらないように)
    let secret = profile.mfaTotpPendingSecret;
    if (!secret) {
      secret = generateTotpSecret();
      await prisma.user.update({
        where: { id: profile.id },
        data: { mfaTotpPendingSecret: secret },
      });
    }
    totp = {
      secret,
      qrDataUrl: await QRCode.toDataURL(totpUri(secret, profile.email), { margin: 1, width: 200 }),
    };
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-neutral-50 px-4 py-8">
      <div className="w-full max-w-md space-y-6">
        <header className="flex flex-col items-center space-y-3 text-center">
          <BrandMark size={48} variant="wordmark" />
          <h1 className="text-xl font-bold">
            {mode === 'enroll' ? '2段階認証の設定' : '2段階認証'}
          </h1>
          <p className="text-sm text-neutral-600">
            {mode === 'enroll'
              ? 'グローバル管理者は 2段階認証が必須です。方式を選んで設定してください。'
              : mode === 'email'
                ? 'メールに届く 6 桁の確認コードを入力してください。'
                : '認証アプリに表示されている 6 桁のコードを入力してください。'}
          </p>
        </header>
        <MfaForm mode={mode} email={profile.email} emailAvailable={emailAvailable} totp={totp} />
        <div className="space-y-2 text-center text-xs text-neutral-500">
          {mode === 'totp' && (
            <p>認証アプリを使えなくなった場合は、他のグローバル管理者に 2段階認証のリセットを依頼してください。</p>
          )}
          <form action={logout}>
            <button type="submit" className="underline hover:text-neutral-700">
              ログアウト
            </button>
          </form>
        </div>
      </div>
    </main>
  );
}
