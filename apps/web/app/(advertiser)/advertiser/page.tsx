export default function AdvertiserDashboardPage() {
  return (
    <main className="mx-auto max-w-5xl px-6 py-12">
      <div className="flex items-baseline gap-3">
        <span className="inline-block h-6 w-6 rounded bg-brand-600" aria-hidden />
        <h1 className="text-2xl font-bold">広告主ダッシュボード</h1>
      </div>
      <p className="mt-2 text-neutral-600">
        Sprint 2 以降で実装: 広告アップロード / 配信実績 / 概算費用 (税込)
      </p>
    </main>
  );
}
