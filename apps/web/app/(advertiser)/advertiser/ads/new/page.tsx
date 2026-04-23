import Link from 'next/link';
import { uploadAd } from '../actions';

export default function NewAdPage() {
  return (
    <div className="max-w-xl space-y-6">
      <div>
        <Link href="/advertiser/ads" className="text-sm text-neutral-600 hover:underline">
          ← 広告一覧
        </Link>
        <h1 className="mt-2 text-2xl font-bold">広告を入稿</h1>
        <p className="mt-1 text-sm text-neutral-600">
          アップロード後、管理者の審査を経て配信可能になります。
        </p>
      </div>

      <form action={uploadAd} className="space-y-4 rounded-lg border border-neutral-200 bg-white p-6">
        <label className="block">
          <span className="text-sm font-medium">タイトル</span>
          <input
            name="title"
            required
            className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600"
          />
        </label>
        <label className="block">
          <span className="text-sm font-medium">再生秒数</span>
          <input
            name="durationSec"
            type="number"
            required
            min={1}
            max={600}
            defaultValue={15}
            className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600"
          />
        </label>
        <label className="block">
          <span className="text-sm font-medium">素材ファイル (mp4 / webm / png / jpeg / webp / 最大 100MB)</span>
          <input
            name="file"
            type="file"
            required
            accept="video/mp4,video/webm,image/png,image/jpeg,image/webp"
            className="mt-1 block w-full text-sm"
          />
        </label>
        <button
          type="submit"
          className="rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
        >
          アップロードして審査依頼
        </button>
      </form>
    </div>
  );
}
