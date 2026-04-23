import Link from 'next/link';
import { inviteAdvertiser } from '../actions';

export default function InviteAdvertiserPage() {
  return (
    <div className="max-w-xl space-y-6">
      <div>
        <Link href="/admin/advertisers" className="text-sm text-neutral-600 hover:underline">
          ← 広告主一覧
        </Link>
        <h1 className="mt-2 text-2xl font-bold">広告主を招待</h1>
        <p className="mt-1 text-sm text-neutral-600">
          指定したメールアドレスに招待メールを送ります。受信者はリンクから初期パスワードを設定します。
        </p>
      </div>

      <form action={inviteAdvertiser} className="space-y-4 rounded-lg border border-neutral-200 bg-white p-6">
        <label className="block">
          <span className="text-sm font-medium">広告主の組織名</span>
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
    </div>
  );
}
