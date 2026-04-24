import Link from 'next/link';
import { createAdmin } from '../actions';

export default function NewAdminPage() {
  return (
    <div className="max-w-xl space-y-6">
      <div>
        <Link href="/admin/admins" className="text-sm text-neutral-600 hover:underline">
          ← 管理者一覧
        </Link>
        <h1 className="mt-2 text-2xl font-bold">管理者を追加</h1>
        <p className="mt-1 text-sm text-neutral-600">
          初期パスワードはサーバ側で自動生成され、作成完了画面で1度だけ表示されます。
          メールは送信されないので、表示されたパスワードを本人に直接共有してください。
        </p>
      </div>

      <form
        action={createAdmin}
        className="space-y-4 rounded-lg border border-neutral-200 bg-white p-6"
      >
        <label className="block">
          <span className="text-sm font-medium">メールアドレス</span>
          <input
            name="email"
            type="email"
            required
            placeholder="例: alice@example.com"
            className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600"
          />
        </label>
        <button
          type="submit"
          className="rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
        >
          作成 (パスワード自動生成)
        </button>
      </form>
    </div>
  );
}
