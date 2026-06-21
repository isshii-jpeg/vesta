import Link from 'next/link';
import { requireGlobalAdmin } from '@/lib/auth';
import { createAdmin } from '../actions';

export default async function NewAdminPage() {
  await requireGlobalAdmin();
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

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">ロール</legend>
          <label className="flex cursor-pointer items-start gap-2 rounded-md border border-neutral-200 p-3 hover:bg-neutral-50 has-[:checked]:border-brand-600 has-[:checked]:bg-brand-50">
            <input
              type="radio"
              name="role"
              value="ADMIN"
              defaultChecked
              className="mt-0.5 h-4 w-4"
            />
            <div>
              <div className="text-sm font-medium">グローバル管理者</div>
              <div className="text-xs text-neutral-500">
                全データへのフルアクセス。他の管理者の追加・削除もできる。
              </div>
            </div>
          </label>
          <label className="flex cursor-pointer items-start gap-2 rounded-md border border-neutral-200 p-3 hover:bg-neutral-50 has-[:checked]:border-brand-600 has-[:checked]:bg-brand-50">
            <input type="radio" name="role" value="LOCAL_ADMIN" className="mt-0.5 h-4 w-4" />
            <div>
              <div className="text-sm font-medium">ローカル管理者</div>
              <div className="text-xs text-neutral-500">
                自分が作成した端末・プレイリスト・アセットのみ閲覧・編集可能。
                他の管理者の操作はできない。
              </div>
            </div>
          </label>
        </fieldset>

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
