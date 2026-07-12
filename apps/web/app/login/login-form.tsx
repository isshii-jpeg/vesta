'use client';

import { useActionState } from 'react';
import { login } from './actions';

const initialState: { error?: string } = {};

async function loginAction(_prev: typeof initialState, formData: FormData) {
  return (await login(formData)) ?? initialState;
}

export function LoginForm() {
  const [state, formAction, pending] = useActionState(loginAction, initialState);

  return (
    <form action={formAction} className="space-y-4 rounded-lg border border-neutral-200 bg-white p-6 shadow-sm">
      <label className="block">
        <span className="text-sm font-medium">メールアドレス または ログインID</span>
        <input
          name="email"
          type="text"
          required
          autoComplete="username"
          className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600"
        />
      </label>
      <label className="block">
        <span className="text-sm font-medium">パスワード</span>
        <input
          name="password"
          type="password"
          required
          autoComplete="current-password"
          className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600"
        />
      </label>
      {state.error && (
        <p className="text-sm text-brand-700">{state.error}</p>
      )}
      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-md bg-brand-600 py-2 text-white font-medium hover:bg-brand-700 disabled:opacity-60"
      >
        {pending ? 'ログイン中...' : 'ログイン'}
      </button>
    </form>
  );
}
