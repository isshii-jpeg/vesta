import Link from 'next/link';
import { createRuleset } from '../actions';
import { requireGlobalAdmin } from '@/lib/auth';

export default async function NewRulesetPage() {
  await requireGlobalAdmin();
  return (
    <div className="max-w-xl space-y-6">
      <div>
        <Link href="/admin/rulesets" className="text-sm text-neutral-600 hover:underline">
          ← ルールセット一覧
        </Link>
        <h1 className="mt-2 text-2xl font-bold">ルールセットを作成</h1>
        <p className="mt-1 text-sm text-neutral-600">
          作成後、DSL を編集して条件と広告候補を設定します。
        </p>
      </div>

      <form action={createRuleset} className="space-y-4 rounded-lg border border-neutral-200 bg-white p-6">
        <label className="block">
          <span className="text-sm font-medium">ルールセット名</span>
          <input
            name="name"
            required
            placeholder="例: 平日夕方 (女性向け)"
            className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600"
          />
        </label>
        <button
          type="submit"
          className="rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
        >
          作成
        </button>
      </form>
    </div>
  );
}
