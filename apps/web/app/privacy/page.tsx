// /privacy — 公開ページ。サイネージ設置場所の掲示物 + QRコード遷移先。
// 改正個人情報保護法 / 経産省・総務省「カメラ画像利活用ガイドブック」準拠の文面雛形。
import type { Metadata } from 'next';
import Link from 'next/link';
import { BrandMark } from '@/components/brand';

export const metadata: Metadata = {
  title: 'プライバシーに関するお知らせ — MatchUp',
  robots: 'index, follow',
};

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-3xl space-y-8 px-6 py-12">
      <header className="border-b border-neutral-200 pb-6">
        <Link href="/" className="flex items-center gap-2">
          <BrandMark size={20} />
          <span className="font-bold">MatchUp</span>
        </Link>
        <h1 className="mt-4 text-3xl font-bold">プライバシーに関するお知らせ</h1>
        <p className="mt-2 text-sm text-neutral-600">
          MatchUp デジタルサイネージにおけるカメラ画像取り扱い (改正個人情報保護法 /
          経産省・総務省「カメラ画像利活用ガイドブック ver3.0」準拠)
        </p>
      </header>

      <section className="space-y-3">
        <h2 className="text-lg font-bold">取得するデータ</h2>
        <p>
          一部のサイネージにはカメラが設置されており、画面前の状況を観測しています。
          ただし、取得・送信されるのは以下の<strong>匿名統計値のみ</strong>です:
        </p>
        <ul className="ml-6 list-disc space-y-1 text-sm">
          <li>推定年齢層 (10年単位の幅、例: 25-34歳)</li>
          <li>推定性別 (男性 / 女性 / 不明)</li>
          <li>推定人数</li>
          <li>画面を見ていた合計秒数 (注視秒数)</li>
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-bold">取得しないデータ (重要)</h2>
        <ul className="ml-6 list-disc space-y-1 text-sm">
          <li>
            <strong>顔画像</strong> — 端末上で解析後、即座に破棄。サーバには送信しません。
          </li>
          <li>
            <strong>顔特徴量ベクトル / 顔認識ID</strong> — 個人を特定/再識別する情報は
            一切生成・保存しません。
          </li>
          <li>
            <strong>映像の録画</strong> — 録画機能は実装していません。
          </li>
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-bold">利用目的</h2>
        <ul className="ml-6 list-disc space-y-1 text-sm">
          <li>視聴者層に合わせた広告配信の最適化</li>
          <li>広告主への匿名統計レポート提供 (5名未満のセグメントは k-匿名性によりマスクされます)</li>
          <li>サイネージの効果測定</li>
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-bold">第三者提供</h2>
        <p>
          匿名統計値であっても、第三者 (広告主以外) に提供することはありません。
          広告主に提供される情報も、特定個人を識別できない統計値に限定されます。
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-bold">保存期間</h2>
        <p>視聴イベントの集計値は最長 24ヶ月で削除されます (法令上の請求書保管期間と整合)。</p>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-bold">適用対象外</h2>
        <p>
          画面前を通過するだけで観測対象になる可能性がありますが、観測対象になりたくない場合は
          サイネージから3メートル以上離れてご通行ください (カメラの認識範囲外となります)。
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-bold">お問い合わせ</h2>
        <p>
          本取り扱いに関するご質問は以下にご連絡ください:
        </p>
        <ul className="ml-6 list-disc space-y-1 text-sm">
          <li>運営: MatchUp Operations</li>
          <li>連絡先: bsbraveshine777@gmail.com</li>
        </ul>
      </section>

      <footer className="border-t border-neutral-200 pt-6 text-xs text-neutral-500">
        最終更新: 2026年4月24日
      </footer>
    </main>
  );
}
