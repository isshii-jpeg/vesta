// Supabase セッション cookie をリフレッシュし、未ログインユーザーを保護ページから弾く
import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

type CookieInput = { name: string; value: string; options: CookieOptions };

const PROTECTED_PREFIXES = ['/admin', '/advertiser', '/manual'];

export async function middleware(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet: CookieInput[]) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const path = request.nextUrl.pathname;
  const needsAuth = PROTECTED_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`));

  if (needsAuth && !user) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    url.searchParams.set('next', path);
    return NextResponse.redirect(url);
  }

  return response;
}

export const config = {
  matcher: [
    // _next/static, _next/image, favicon, /api/player (端末APIキー認証で別途処理) を除く。
    // /q/ (QR の計測リダイレクト) と /f/ (広告主募集フォーム) はログイン不要の公開ページ
    '/((?!_next/static|_next/image|favicon.ico|api/player|player|privacy|q/|f/).*)',
  ],
};
