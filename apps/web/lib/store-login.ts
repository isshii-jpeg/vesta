// 店舗管理者の「ログインID」方式のヘルパ。
//
// Supabase Auth はメール+パスワード前提なので、管理者が決めたログインID から
// 内部専用の合成メールアドレス (<id>@store.matchup.local) を生成して登録する。
// このドメイン宛にメールが送られることはない (招待時もパスワードは UI 上で受け渡し)。
// クライアント/サーバ両方から import されるため、server-only な依存を置かないこと。

export const STORE_LOGIN_EMAIL_DOMAIN = 'store.matchup.local';

// 英小文字/数字はじまり、英小文字/数字/ハイフン、3〜30 文字
export const LOGIN_ID_PATTERN = /^[a-z0-9][a-z0-9-]{2,29}$/;

export function storeLoginEmail(loginId: string): string {
  return `${loginId}@${STORE_LOGIN_EMAIL_DOMAIN}`;
}

export function isStoreLoginEmail(email: string): boolean {
  return email.toLowerCase().endsWith(`@${STORE_LOGIN_EMAIL_DOMAIN}`);
}

// 表示用: 合成メールならログインID 部分だけ、通常メールはそのまま返す
export function displayLoginName(email: string): string {
  return isStoreLoginEmail(email)
    ? email.slice(0, email.length - STORE_LOGIN_EMAIL_DOMAIN.length - 1)
    : email;
}
