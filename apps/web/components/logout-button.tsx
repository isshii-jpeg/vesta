'use client';

import { logout } from '@/app/login/actions';

export function LogoutButton() {
  return (
    <form action={logout}>
      <button
        type="submit"
        className="rounded px-3 py-1.5 text-sm text-neutral-700 hover:bg-neutral-100"
      >
        ログアウト
      </button>
    </form>
  );
}
