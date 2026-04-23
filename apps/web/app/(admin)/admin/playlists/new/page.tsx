import Link from 'next/link';
import { createPlaylist } from '../actions';

export default function NewPlaylistPage() {
  return (
    <div className="max-w-xl space-y-6">
      <div>
        <Link href="/admin/playlists" className="text-sm text-neutral-600 hover:underline">
          ← プレイリスト一覧
        </Link>
        <h1 className="mt-2 text-2xl font-bold">プレイリストを作成</h1>
      </div>

      <form action={createPlaylist} className="space-y-4 rounded-lg border border-neutral-200 bg-white p-6">
        <label className="block">
          <span className="text-sm font-medium">プレイリスト名</span>
          <input
            name="name"
            required
            placeholder="例: 渋谷 平日昼ローテ"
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
