import Link from 'next/link';
import { inviteAdvertiser, createAdvertiserDirect } from '../actions';

export default function NewAdvertiserPage() {
  return (
    <div className="max-w-xl space-y-8">
      <div>
        <Link href="/admin/advertisers" className="text-sm text-neutral-600 hover:underline">
          ← 広告主一覧
        </Link>
        <h1 className="mt-2 text-2xl font-bold">広告主を追加</h1>
      </div>

      {/* ── メール招待 ── */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">メール招待</h2>
        <p className="text-sm text-neutral-600">
          招待メールのリンクから広告主が自分でパスワードを設定します。
          <span className="ml-1 text-brand-700">
            (Supabase Free tier は 2通/時 のレート制限あり)
          </span>
        </p>
        <form
          action={inviteAdvertiser}
          className="space-y-4 rounded-lg border border-neutral-200 bg-white p-6"
        >
          <label className="block">
            <span className="text-sm font-medium">組織名</span>
            <input
              name="orgName"
              required
              placeholder="例: 株式会社サンプル"
              className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600"
            />
          </label>
          <label className="block">
            <span className="text-sm font-medium">担当者のメールアドレス</span>
            <input
              name="email"
              type="email"
              required
              className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600"
            />
          </label>
          <button
            type="submit"
            className="rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
          >
            招待メールを送信
          </button>
        </form>
      </section>

      {/* ── 直接作成 ── */}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">直接作成 (メールなし)</h2>
        <p className="text-sm text-neutral-600">
          管理者が初期パスワードを設定して即ログイン可能なアカウントを作ります。
          初期パスワードを Slack 等の別手段で広告主に伝えてください。
        </p>
        <form
          action={createAdvertiserDirect}
          className="space-y-4 rounded-lg border border-neutral-200 bg-white p-6"
        >
          <label className="block">
            <span className="text-sm font-medium">組織名</span>
            <input
              name="orgName"
              required
              className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600"
            />
          </label>
          <label className="block">
            <span className="text-sm font-medium">担当者のメールアドレス</span>
            <input
              name="email"
              type="email"
              required
              className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600"
            />
          </label>
          <label className="block">
            <span className="text-sm font-medium">初期パスワード (8文字以上)</span>
            <input
              name="password"
              type="text"
              required
              minLength={8}
              maxLength={100}
              placeholder="例: WelcomeMatchUp2026"
              className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 font-mono focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600"
            />
            <span className="mt-1 block text-xs text-neutral-500">
              ※ 広告主は後から変更可能 (現時点では / で直接変更UIは未実装、Supabase 側で reset 可能)
            </span>
          </label>
          <button
            type="submit"
            className="rounded-md border border-neutral-900 bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800"
          >
            アカウントを直接作成
          </button>
        </form>
      </section>
    </div>
  );
}
