import Link from 'next/link';
import { requireLocalAdminOrAbove } from '@/lib/auth';
import { SubmitButton } from '@/components/submit-button';
import { createPlayer } from '../actions';

export default async function NewPlayerPage() {
  // 店舗管理者 (EDITOR) は端末登録不可 → /admin に戻す
  await requireLocalAdminOrAbove();
  return (
    <div className="max-w-xl space-y-6">
      <div>
        <Link href="/admin/players" className="text-sm text-neutral-600 hover:underline">
          ← 端末一覧
        </Link>
        <h1 className="mt-2 text-2xl font-bold">端末を追加</h1>
      </div>

      <form action={createPlayer} className="space-y-4 rounded-lg border border-neutral-200 bg-white p-6">
        <label className="block">
          <span className="text-sm font-medium">名前</span>
          <input
            name="name"
            required
            placeholder="例: 渋谷駅前 #1"
            className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600"
          />
        </label>
        <label className="block">
          <span className="text-sm font-medium">設置場所 (任意)</span>
          <input
            name="location"
            placeholder="例: 渋谷駅 ハチ公口"
            className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600"
          />
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="text-sm font-medium">タイプ</span>
            <select
              name="type"
              required
              defaultValue="ANDROID"
              className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600"
            >
              <option value="ANDROID">Android</option>
              <option value="PC">PC</option>
            </select>
          </label>
          <label className="block">
            <span className="text-sm font-medium">ティア</span>
            <select
              name="tier"
              required
              defaultValue="TIER_C"
              className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600"
            >
              <option value="TIER_A">A (高単価ロケーション)</option>
              <option value="TIER_B">B (中単価ロケーション)</option>
              <option value="TIER_C">C (その他)</option>
            </select>
          </label>
        </div>
        <SubmitButton pendingText="作成中…">作成して APIキーを発行</SubmitButton>
      </form>
    </div>
  );
}
