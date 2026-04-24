# MatchUp

デジタルサイネージ広告配信プラットフォーム。Android端末/PCを管理者が一元管理し、広告主は配信実績と費用を自分のダッシュボードで確認できる。

## アーキテクチャ

| レイヤ | 技術 |
|---|---|
| Web + API | Next.js 15 (App Router, Route Handlers) → Vercel |
| DB | Supabase Postgres (本番 / Tokyo) |
| Auth | Supabase Auth (email + password, 招待制) |
| Storage | Supabase Storage (広告素材) |
| Realtime | Supabase Realtime (Player ↔ サーバの設定 push 予定) |
| ORM | Prisma 5 |
| Player端末 | Web Player (`/player`) / Native Android [今後] |

## 構成

```
matchup/
├── apps/
│   ├── web/                Next.js (管理画面 + 広告主 + Player + APIs)
│   └── android-player/     [今後] Kotlin Android アプリ
├── packages/
│   ├── shared-types/       API型定義 (Zod)
│   └── ruleset-dsl/        Dynamic Mode 用ターゲティングDSL
├── supabase/               Supabase CLI 設定
├── docs/                   設計ドキュメント / プライバシー対応
└── .github/workflows/      CI + 予算チェック cron
```

## 必要環境

- Node.js >= 20
- pnpm >= 10
- Docker (Supabase CLI が利用)
- Supabase CLI (`brew install supabase/tap/supabase`)

## セットアップ

```bash
pnpm install
pnpm supabase:start         # ローカル Supabase 起動 (初回はイメージ pull で数分)
cp .env.example .env        # 値を埋める (supabase status -o env を参考に)
cp apps/web/.env.example apps/web/.env
pnpm db:migrate             # Prisma マイグレーション
pnpm db:seed                # 初期管理者 + ティア別 PricingRule + Storage bucket
pnpm dev                    # web 開発サーバ起動 (port 3001)
```

## 動作確認

- Web: http://localhost:3001
- Player (キオスク): http://localhost:3001/player
- Health: http://localhost:3001/api/health
- Supabase Studio: http://127.0.0.1:54323
- Mailpit (招待メール確認): http://127.0.0.1:54324
- Prisma Studio: `pnpm db:studio`

初期管理者: `bsbraveshine777@gmail.com` / 初期パスワードは seed 出力を参照 (要変更)

## 主要スクリプト

| コマンド | 内容 |
|---|---|
| `pnpm dev` | web 開発サーバ起動 |
| `pnpm db:migrate` | Prismaマイグレーション |
| `pnpm db:reset` | DB初期化 (破壊的、ローカルのみ) |
| `pnpm db:seed` | 初期データ投入 |
| `pnpm db:studio` | Prisma Studio起動 |
| `pnpm supabase:start` / `pnpm supabase:stop` | Supabase ローカル制御 |
| `pnpm typecheck` | 全パッケージの型チェック |

## 設計ドキュメント

- 機能要件・アーキテクチャ: 別途設計書参照
- プライバシー対応 (改正個人情報保護法): `docs/privacy/`
