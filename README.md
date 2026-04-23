# Vesta

デジタルサイネージ広告配信プラットフォーム。Android端末/PCを管理者が一元管理し、広告主は配信実績と費用を自分のダッシュボードで確認できる。

## アーキテクチャ

| レイヤ | 技術 |
|---|---|
| Web + API | Next.js 15 (App Router, Route Handlers) → Vercel |
| DB | Supabase Postgres (本番) |
| Auth | Supabase Auth (email + password, 招待制) |
| Storage | Supabase Storage (広告素材) |
| Realtime | Supabase Realtime (Player ↔ サーバの設定 push) |
| ORM | Prisma 5 |
| Player端末 | Kotlin Android (Sprint 4 以降) |

## 構成

```
vesta/
├── apps/
│   ├── web/              Next.js (管理画面 + 広告主 + Player API + Prisma)
│   │   ├── app/
│   │   │   ├── (admin)/
│   │   │   ├── (advertiser)/
│   │   │   └── api/      Route Handlers
│   │   ├── lib/
│   │   │   ├── prisma.ts
│   │   │   └── supabase/  client/server/admin
│   │   ├── prisma/
│   │   │   ├── schema.prisma
│   │   │   └── seed.ts
│   │   └── middleware.ts  Supabase session refresh
│   └── android-player/   [Sprint 4] Kotlin Android アプリ
├── packages/
│   ├── shared-types/     API型定義 (Zod)
│   └── ruleset-dsl/      Dynamic Mode 用ターゲティングDSL
├── supabase/             Supabase CLI 設定
└── docs/                 設計ドキュメント / プライバシー対応
```

## 必要環境

- Node.js >= 20
- pnpm >= 10
- Docker (Supabase CLI が利用)
- Supabase CLI (`brew install supabase/tap/supabase`)

## セットアップ

```bash
# 1. 依存インストール (postinstall で prisma generate も走る)
pnpm install

# 2. Supabase ローカル起動 (初回はイメージ pull で数分)
pnpm supabase:start

# 3. supabase start 出力の anon/service_role key を .env にコピー
cp .env.example .env
cp apps/web/.env.example apps/web/.env
# .env を編集して NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY を設定

# 4. DBマイグレーション
pnpm db:migrate

# 5. 初期データ投入 (管理者ユーザー + ティア別 PricingRule)
pnpm db:seed

# 6. 開発サーバ起動 (web: 3001)
pnpm dev
```

## 動作確認

- Web: http://localhost:3001
- Web health: http://localhost:3001/api/health
- Supabase Studio: http://127.0.0.1:54323
- Inbucket (招待メール確認): http://127.0.0.1:54324
- Prisma Studio: `pnpm db:studio`

初期管理者ログイン: `bsbraveshine777@gmail.com` / 初期パスワードは seed 出力を参照 (初回ログイン後に変更)

## 主要スクリプト

| コマンド | 内容 |
|---|---|
| `pnpm dev` | web 開発サーバ起動 (port 3001) |
| `pnpm db:migrate` | Prismaマイグレーション |
| `pnpm db:reset` | DB初期化 (破壊的) |
| `pnpm db:seed` | 初期データ投入 |
| `pnpm db:studio` | Prisma Studio起動 |
| `pnpm supabase:start` / `pnpm supabase:stop` | Supabase ローカル制御 |
| `pnpm typecheck` | 全パッケージの型チェック |

## 設計ドキュメント

- 機能要件・アーキテクチャ: 別途設計書参照
- プライバシー対応 (改正個人情報保護法): `docs/privacy/`
