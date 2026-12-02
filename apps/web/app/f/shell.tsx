// 公開フォームの外枠。サイネージ広告 (紺 × ライム) と同じ配色にして、読み取った人が
// 「さっきの画面の続き」だと分かるようにする。

import { BrandMark } from '@/components/brand';

export function LeadPublicShell({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-neutral-100">
      <header className="bg-[#0c2340] px-5 pb-8 pt-6 text-white">
        <div className="mx-auto max-w-xl">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#d4f04a]">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#d4f04a]" />
            Match-Up
          </div>
          <h1 className="mt-4 text-2xl font-bold leading-snug">{title}</h1>
          {description && <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-white/80">{description}</p>}
        </div>
      </header>
      <main className="mx-auto -mt-4 max-w-xl px-3 pb-12">
        <div className="relative rounded-2xl bg-white p-5 shadow-sm sm:p-7">{children}</div>
        <footer className="mt-6 flex items-center justify-center gap-2 text-xs text-neutral-400">
          <BrandMark size={16} variant="icon" />
          MatchUp
        </footer>
      </main>
    </div>
  );
}
