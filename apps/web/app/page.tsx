import Link from 'next/link';

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center gap-8 px-6 py-12">
      <header>
        <div className="flex items-baseline gap-3">
          <span className="inline-block h-8 w-8 rounded-md bg-brand-600" aria-hidden />
          <h1 className="text-4xl font-bold tracking-tight">MatchUp</h1>
        </div>
        <p className="mt-3 text-neutral-600">
          デジタルサイネージ広告配信プラットフォーム
        </p>
      </header>

      <section className="grid gap-4 sm:grid-cols-2">
        <Link
          href="/admin"
          className="group rounded-lg border border-neutral-200 bg-white p-6 transition hover:border-brand-600"
        >
          <h2 className="text-lg font-semibold group-hover:text-brand-700">
            管理者
          </h2>
          <p className="mt-1 text-sm text-neutral-600">
            端末・プレイリスト・広告審査を管理
          </p>
        </Link>

        <Link
          href="/advertiser"
          className="group rounded-lg border border-neutral-200 bg-white p-6 transition hover:border-brand-600"
        >
          <h2 className="text-lg font-semibold group-hover:text-brand-700">
            広告主
          </h2>
          <p className="mt-1 text-sm text-neutral-600">
            広告入稿と配信実績の確認
          </p>
        </Link>
      </section>

      <footer className="text-xs text-neutral-500">
        <Link href="/api/health" className="underline">
          /api/health
        </Link>
      </footer>
    </main>
  );
}
