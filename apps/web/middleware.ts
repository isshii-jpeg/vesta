// Supabase セッション cookie をリフレッシュする middleware
// すべてのルートで実行され、セッショントークンを最新に保つ
import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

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
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // セッション情報をリフレッシュ (cookie を最新に)
  await supabase.auth.getUser();

  return response;
}

export const config = {
  matcher: [
    // _next/static, _next/image, favicon, api/player (端末APIキー認証は別フロー) を除く
    '/((?!_next/static|_next/image|favicon.ico|api/player).*)',
  ],
};
