'use client';

import { useActionState, useState, useTransition } from 'react';
import { sendEmailCode, verifyMfa, type MfaFormState } from './actions';

type Props = {
  mode: 'email' | 'totp' | 'enroll';
  email: string;
  emailAvailable: boolean;
  totp: { secret: string; qrDataUrl: string } | null;
};

const initialState: MfaFormState = {};

const inputClass =
  'mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 text-center font-mono text-lg tracking-[0.3em] focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600';

function CodeInput({ name, label }: { name: string; label: string }) {
  return (
    <label className="block">
      <span className="text-sm font-medium">{label}</span>
      <input
        name={name}
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="\d{6}"
        maxLength={6}
        required
        placeholder="000000"
        className={inputClass}
      />
    </label>
  );
}

function SendEmailCode({ email }: { email: string }) {
  const [msg, setMsg] = useState<MfaFormState>({});
  const [pending, startTransition] = useTransition();
  return (
    <div className="space-y-1">
      <button
        type="button"
        disabled={pending}
        onClick={() => startTransition(async () => setMsg(await sendEmailCode()))}
        className="w-full rounded-md border border-brand-300 py-2 text-sm font-medium text-brand-700 hover:bg-brand-50 disabled:opacity-60"
      >
        {pending ? '送信中...' : `${email} に確認コードを送信`}
      </button>
      {msg.info && <p className="text-xs text-emerald-700">{msg.info}</p>}
      {msg.error && <p className="text-xs text-brand-700">{msg.error}</p>}
    </div>
  );
}

export function MfaForm({ mode, email, emailAvailable, totp }: Props) {
  const [state, formAction, pending] = useActionState(verifyMfa, initialState);
  const [method, setMethod] = useState<'TOTP' | 'EMAIL'>('TOTP');

  return (
    <form
      action={formAction}
      className="space-y-4 rounded-lg border border-neutral-200 bg-white p-6 shadow-sm"
    >
      {mode === 'email' && (
        <>
          <SendEmailCode email={email} />
          <CodeInput name="emailCode" label="確認コード" />
        </>
      )}

      {mode === 'totp' && <CodeInput name="totpCode" label="認証アプリのコード" />}

      {mode === 'enroll' && (
        <>
          <input type="hidden" name="method" value={method} />
          <div className="grid grid-cols-2 gap-2 text-sm">
            {(
              [
                ['TOTP', '認証アプリ'],
                ['EMAIL', 'メール'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                disabled={value === 'EMAIL' && !emailAvailable}
                onClick={() => setMethod(value)}
                className={
                  'rounded-md border py-2 font-medium disabled:cursor-not-allowed disabled:opacity-40 ' +
                  (method === value
                    ? 'border-brand-600 bg-brand-50 text-brand-700'
                    : 'border-neutral-300 text-neutral-700 hover:bg-neutral-50')
                }
              >
                {label}
              </button>
            ))}
          </div>

          {method === 'TOTP' && totp && (
            <div className="space-y-4">
              <ol className="list-decimal space-y-1 pl-5 text-sm text-neutral-700">
                <li>Google Authenticator / 1Password 等の認証アプリで QR コードを読み取る</li>
                <li>アプリに表示された 6 桁のコードを入力する</li>
                {emailAvailable && <li>本人確認のため、メールに届いた確認コードも入力する</li>}
              </ol>
              <div className="flex flex-col items-center gap-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={totp.qrDataUrl} alt="認証アプリ登録用 QR コード" width={200} height={200} />
                <details className="text-xs text-neutral-500">
                  <summary className="cursor-pointer">QR を読み取れない場合 (手入力用キー)</summary>
                  <code className="mt-1 block break-all font-mono text-neutral-700">
                    {totp.secret.match(/.{1,4}/g)?.join(' ')}
                  </code>
                </details>
              </div>
              <CodeInput name="totpCode" label="認証アプリのコード" />
              {emailAvailable && (
                <>
                  <SendEmailCode email={email} />
                  <CodeInput name="emailCode" label="メールの確認コード" />
                </>
              )}
            </div>
          )}

          {method === 'EMAIL' && (
            <div className="space-y-4">
              <p className="text-sm text-neutral-700">
                ログインのたびに {email} へ確認コードを送ります。
              </p>
              <SendEmailCode email={email} />
              <CodeInput name="emailCode" label="確認コード" />
            </div>
          )}

          {!emailAvailable && (
            <p className="text-xs text-neutral-500">
              メール送信 (Gmail または Resend) が未設定のため、メール方式は選べません。
            </p>
          )}
        </>
      )}

      {state.error && <p className="text-sm text-brand-700">{state.error}</p>}
      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-md bg-brand-600 py-2 font-medium text-white hover:bg-brand-700 disabled:opacity-60"
      >
        {pending ? '確認中...' : mode === 'enroll' ? '設定して続ける' : '確認'}
      </button>
    </form>
  );
}
