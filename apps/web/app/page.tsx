import Image from 'next/image';
import Link from 'next/link';

const useCases = [
  { emoji: '🏆', label: '大会・イベント告知' },
  { emoji: '🎾', label: '新規レッスン募集・キャンペーン' },
  { emoji: '📅', label: 'コート予約状況の案内' },
  { emoji: '🧑‍🏫', label: 'コーチ紹介・スクール理念' },
  { emoji: '🏅', label: 'ジュニアの成績紹介' },
  { emoji: '🍹', label: '併設カフェ・スクール物販の案内' },
];

const features = [
  {
    title: '熱中症指数 (WBGT) 表示',
    body: '環境省 API 連携で暑さ指数を自動表示。屋外/半屋外コートでの安全配慮を、生徒・保護者に見える形で発信できます。',
  },
  {
    title: 'オフライン再生',
    body: '一度取り込んだ動画は端末側に保存されます。Wi-Fi が一時的に切れても配信は止まりません。',
  },
  {
    title: '営業時間 自動 ON/OFF',
    body: '開校時間に合わせて自動起動・自動停止。閉店後はスタッフ操作ゼロで消灯します。',
  },
  {
    title: '本部・支店ロール分け',
    body: '本部管理者と支店担当者の権限を分離。支店ごとの投稿を本部ダッシュボードで一元把握できます。',
  },
  {
    title: '動画の音量を自動で均等化',
    body: '素材ごとの音量バラつきを自動補正。「急に音が大きくなる」問題を回避します。',
  },
  {
    title: '遠隔で全端末を管理',
    body: 'プレイリストの差し替えは管理画面から即時反映。複数拠点の運用も無理なく回せます。',
  },
];

const steps = [
  {
    n: '1',
    title: 'ヒアリング',
    body: 'ご要望と設置場所を伺い、必要な機材を選定します。',
  },
  {
    n: '2',
    title: '訪問設置',
    body: 'スタッフが現地に伺い、モニター・端末の設置から Wi-Fi 接続、初期設定までまとめて対応します。',
  },
  {
    n: '3',
    title: '配信開始',
    body: '管理画面から動画・画像をアップロード。その日から配信を開始できます。',
  },
];

export default function HomePage() {
  return (
    <div className="min-h-screen bg-white text-neutral-900">
      <SiteHeader />
      <main>
        <Hero />
        <WhyMatchUp />
        <Steps />
        <Handoff />
        <UseCases />
        <Features />
        <FinalCTA />
      </main>
      <SiteFooter />
    </div>
  );
}

function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-neutral-200 bg-white/85 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
        <Link href="/" className="flex items-center gap-2" aria-label="MatchUp">
          <Image
            src="/logo-full.png"
            alt="MatchUp"
            width={140}
            height={32}
            priority
            className="h-7 w-auto"
          />
        </Link>
        <nav className="flex items-center gap-2">
          <Link
            href="/login"
            className="rounded-md border border-neutral-300 bg-white px-4 py-2 text-sm font-medium text-neutral-800 transition hover:border-brand-600 hover:text-brand-700"
          >
            管理者ログイン
          </Link>
        </nav>
      </div>
    </header>
  );
}

function Hero() {
  return (
    <section className="relative overflow-hidden border-b border-neutral-200 bg-gradient-to-b from-neutral-50 to-white">
      <div className="mx-auto max-w-6xl px-6 py-24 lg:py-32">
        <div className="grid gap-12 lg:grid-cols-[1.15fr_1fr] lg:items-center">
          <div>
            <p className="mb-4 text-sm font-semibold uppercase tracking-wider text-brand-700">
              テニススクール専用サイネージ
            </p>
            <h1 className="text-4xl font-bold leading-tight tracking-tight text-neutral-900 sm:text-5xl lg:text-6xl">
              休眠している
              <br className="hidden sm:block" />
              ロビーの TV を、
              <br />
              <span className="text-brand-700">スクールの資産に。</span>
            </h1>
            <div className="mt-8 space-y-4 text-base leading-relaxed text-neutral-700 sm:text-lg">
              <p>
                コート横やロビーの液晶モニター。せっかく来館者の視線が集まる場所なのに、
                ただ時計を映しているだけ、あるいは電源すら入っていない
                — そんなスクールが増えています。
              </p>
              <p>
                MatchUp は、その画面を大会告知・レッスン募集・キャンペーンの
                発信媒体に変える、テニススクール向けのサイネージサービスです。
              </p>
              <p className="font-medium text-neutral-900">
                設置・機材の手配まで、私たちが現地対応します。
                <br />
                ロビーにモニターが無い施設でも、モニター本体からご用意可能です。
              </p>
            </div>
            <div className="mt-10 flex flex-wrap gap-3">
              <a
                href="#contact"
                className="inline-flex items-center rounded-md bg-brand-600 px-6 py-3 text-base font-semibold text-white shadow-sm transition hover:bg-brand-700"
              >
                導入を相談する
              </a>
              <a
                href="#features"
                className="inline-flex items-center rounded-md border border-neutral-300 bg-white px-6 py-3 text-base font-medium text-neutral-800 transition hover:border-neutral-400"
              >
                機能を見る
              </a>
            </div>
          </div>
          <HeroMockup />
        </div>
      </div>
    </section>
  );
}

function HeroMockup() {
  return (
    <div className="relative mx-auto w-full max-w-lg">
      <div className="rounded-xl border-[6px] border-neutral-900 bg-neutral-900 shadow-2xl">
        <div className="aspect-video overflow-hidden rounded-sm bg-neutral-950">
          <div className="relative h-full w-full bg-gradient-to-br from-brand-900 via-neutral-900 to-neutral-950 p-6 text-white">
            <div className="text-xs uppercase tracking-widest text-brand-300/80">
              Summer Camp 2026
            </div>
            <div className="mt-4 text-2xl font-bold leading-tight sm:text-3xl">
              夏休みジュニア
              <br />
              テニスキャンプ
              <br />
              受付中
            </div>
            <div className="mt-4 text-sm text-neutral-300">
              7 月 25 日 – 8 月 20 日 / 全 3 週
            </div>
            <div className="absolute right-4 top-4 rounded-md bg-amber-500 px-3 py-2 text-neutral-900 shadow">
              <div className="text-[10px] font-semibold leading-none">暑さ指数</div>
              <div className="mt-1 text-2xl font-bold leading-none">
                28.4
                <span className="ml-0.5 align-top text-xs">℃</span>
              </div>
              <div className="text-[9px] font-semibold leading-none">警戒</div>
            </div>
          </div>
        </div>
      </div>
      <div className="mx-auto mt-1 h-2 w-24 rounded-b-md bg-neutral-900" />
      <div className="mx-auto mt-1 h-1 w-40 rounded-full bg-neutral-800" />
    </div>
  );
}

function WhyMatchUp() {
  const points = [
    '印刷したチラシを差し替える手間がゼロ',
    'コーチ・スタッフ全員が自分の PC / スマホから直接配信',
    '季節・キャンペーンに合わせた即時発信',
  ];
  return (
    <section className="border-b border-neutral-200 bg-white py-20">
      <div className="mx-auto max-w-4xl px-6">
        <p className="text-sm font-semibold uppercase tracking-wider text-brand-700">
          Why MatchUp
        </p>
        <h2 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">
          「モニターは置いてあるけど、
          <br className="hidden sm:block" />
          活用しきれていない」
        </h2>
        <p className="mt-4 text-lg leading-relaxed text-neutral-600">
          — そんなテニススクールが増えています。 MatchUp
          を導入すると、告知に使っていた次の作業が全て不要になります。
        </p>
        <ul className="mt-8 space-y-3">
          {points.map((p) => (
            <li key={p} className="flex items-start gap-3 text-base text-neutral-800">
              <span
                aria-hidden
                className="mt-1 inline-block h-2 w-2 flex-shrink-0 rounded-full bg-brand-600"
              />
              <span>{p}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Steps() {
  return (
    <section className="border-b border-neutral-200 bg-neutral-50 py-20">
      <div className="mx-auto max-w-6xl px-6">
        <div className="mx-auto max-w-3xl text-center">
          <p className="text-sm font-semibold uppercase tracking-wider text-brand-700">
            How to start
          </p>
          <h2 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">
            導入は最短 3 ステップ
          </h2>
        </div>
        <div className="mt-12 grid gap-6 md:grid-cols-3">
          {steps.map((s) => (
            <div
              key={s.n}
              className="rounded-xl border border-neutral-200 bg-white p-8 shadow-sm"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-600 text-lg font-bold text-white">
                {s.n}
              </div>
              <h3 className="mt-5 text-xl font-semibold">{s.title}</h3>
              <p className="mt-3 text-sm leading-relaxed text-neutral-600">{s.body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function Handoff() {
  return (
    <section className="border-b border-neutral-200 bg-white py-16">
      <div className="mx-auto max-w-4xl px-6 text-center">
        <p className="text-lg leading-relaxed text-neutral-800 sm:text-xl">
          モニターがあってもなくても、まずはご相談ください。
          <br />
          <span className="font-semibold text-neutral-900">
            設置後 3 分で運用開始できる状態でお渡しします。
          </span>
        </p>
      </div>
    </section>
  );
}

function UseCases() {
  return (
    <section className="border-b border-neutral-200 bg-neutral-50 py-20">
      <div className="mx-auto max-w-6xl px-6">
        <div className="mx-auto max-w-3xl text-center">
          <p className="text-sm font-semibold uppercase tracking-wider text-brand-700">
            Use cases
          </p>
          <h2 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">
            こんな配信ができます
          </h2>
        </div>
        <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {useCases.map((c) => (
            <div
              key={c.label}
              className="flex items-center gap-4 rounded-lg border border-neutral-200 bg-white p-5"
            >
              <span aria-hidden className="text-2xl">
                {c.emoji}
              </span>
              <span className="text-sm font-medium text-neutral-800">{c.label}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function Features() {
  return (
    <section id="features" className="border-b border-neutral-200 bg-white py-20">
      <div className="mx-auto max-w-6xl px-6">
        <div className="mx-auto max-w-3xl text-center">
          <p className="text-sm font-semibold uppercase tracking-wider text-brand-700">
            Features
          </p>
          <h2 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">
            テニススクール運営に効く 6 つの機能
          </h2>
        </div>
        <div className="mt-12 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {features.map((f) => (
            <div key={f.title} className="rounded-xl border border-neutral-200 bg-white p-6">
              <h3 className="text-base font-semibold text-neutral-900">{f.title}</h3>
              <p className="mt-3 text-sm leading-relaxed text-neutral-600">{f.body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function FinalCTA() {
  return (
    <section id="contact" className="bg-brand-700 py-20 text-white">
      <div className="mx-auto max-w-3xl px-6 text-center">
        <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
          貴スクールにフィットするか、
          <br className="hidden sm:block" />
          まずはお話を聞かせてください。
        </h2>
        <p className="mt-4 text-base leading-relaxed text-brand-100">
          機材の有無、既存モニターの活用可否、拠点数など、状況に合わせて最適な導入プランをご提案します。
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <a
            href="mailto:contact@matchup.example"
            className="inline-flex items-center rounded-md bg-white px-6 py-3 text-base font-semibold text-brand-700 shadow-sm transition hover:bg-neutral-100"
          >
            導入を相談する
          </a>
          <Link
            href="/login"
            className="inline-flex items-center rounded-md border border-white/40 bg-transparent px-6 py-3 text-base font-medium text-white transition hover:bg-white/10"
          >
            管理者ログイン
          </Link>
        </div>
      </div>
    </section>
  );
}

function SiteFooter() {
  return (
    <footer className="border-t border-neutral-200 bg-neutral-50 py-10">
      <div className="mx-auto flex max-w-6xl flex-col items-center gap-4 px-6 sm:flex-row sm:justify-between">
        <div className="flex items-center gap-3">
          <Image src="/logo-icon.png" alt="" width={20} height={20} className="h-5 w-5" />
          <span className="text-sm text-neutral-600">© MatchUp</span>
        </div>
        <nav className="flex items-center gap-6 text-sm text-neutral-600">
          <Link href="/privacy" className="hover:text-neutral-900">
            プライバシーポリシー
          </Link>
          <a href="mailto:contact@matchup.example" className="hover:text-neutral-900">
            お問い合わせ
          </a>
        </nav>
      </div>
    </footer>
  );
}
