import Link from 'next/link';
import { createCampaign } from '../actions';

function todayPlus(days: number): string {
  const d = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

export default function NewCampaignPage() {
  return (
    <div className="max-w-xl space-y-6">
      <div>
        <Link href="/advertiser/campaigns" className="text-sm text-neutral-600 hover:underline">
          ← キャンペーン一覧
        </Link>
        <h1 className="mt-2 text-2xl font-bold">キャンペーンを作成</h1>
        <p className="mt-1 text-sm text-neutral-600">
          作成後の詳細画面で配信スケジュール・状態 (配信開始) を設定します。
        </p>
      </div>

      <form
        action={createCampaign}
        className="space-y-4 rounded-lg border border-neutral-200 bg-white p-6"
      >
        <label className="block">
          <span className="text-sm font-medium">キャンペーン名</span>
          <input
            name="name"
            required
            placeholder="例: 春のキャンペーン 2026"
            className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600"
          />
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="text-sm font-medium">開始日</span>
            <input
              type="date"
              name="startDate"
              required
              defaultValue={todayPlus(0)}
              className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2"
            />
          </label>
          <label className="block">
            <span className="text-sm font-medium">終了日</span>
            <input
              type="date"
              name="endDate"
              required
              defaultValue={todayPlus(30)}
              className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2"
            />
          </label>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="text-sm font-medium">日次予算 (税抜 JPY, 任意)</span>
            <input
              type="number"
              name="dailyBudgetJpy"
              min={0}
              placeholder="未設定なら無制限"
              className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2"
            />
          </label>
          <label className="block">
            <span className="text-sm font-medium">累計予算 (税抜 JPY, 任意)</span>
            <input
              type="number"
              name="totalBudgetJpy"
              min={0}
              placeholder="未設定なら無制限"
              className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2"
            />
          </label>
        </div>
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
