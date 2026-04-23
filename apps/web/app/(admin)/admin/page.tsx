export default function AdminDashboardPage() {
  return (
    <main className="mx-auto max-w-5xl px-6 py-12">
      <div className="flex items-baseline gap-3">
        <span className="inline-block h-6 w-6 rounded bg-brand-600" aria-hidden />
        <h1 className="text-2xl font-bold">管理者ダッシュボード</h1>
      </div>
      <p className="mt-2 text-neutral-600">
        Sprint 2 以降で実装: 端末一覧 / 広告レビュー / プレイリスト管理 / モード切替
      </p>
    </main>
  );
}
