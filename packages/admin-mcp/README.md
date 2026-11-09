# @matchup/admin-mcp

グローバル管理者用の MCP サーバ (stdio)。Claude Code から、管理画面でできる操作 (端末・プレイリスト・素材・広告・店舗管理者・WBGT・広告挿入など) をチャットで行う。

```
営業時間内なのにオフラインになってる端末を出して
(画像を貼って) ロイヤルとグリーンテニス以外に明日から出して。古いニュースはもう止めて
```

## セットアップ

1. 本番に DB マイグレーション `20261107000000_insertion_period_target_and_admin_tokens` と `20261109000000_admin_token_scope` を適用 (Vercel の build で `prisma migrate deploy` が走る)
2. `/admin/api-tokens` でトークン (`mua_...`) を発行。権限は「閲覧のみ」か「閲覧 + 変更」
3. シェルに `export MATCHUP_ADMIN_TOKEN=mua_...` を設定 (リポジトリにはコミットしない)
4. リポジトリ直下で Claude Code を起動すると `.mcp.json` の `matchup-admin` が読み込まれる

ローカルの Web (`pnpm dev`, :3001) に向けるときは `MATCHUP_API_URL=http://localhost:3001`。

## しくみ

- ツールの大半はサーバの操作カタログ (`GET /api/admin-api/ops`) から自動で作る。操作の定義は
  `apps/web/lib/admin-ops/*.ts` (`defineOp`)、実行は `POST /api/admin-api/ops/<name>`。処理本体は画面のサーバアクションと共有。
  サーバに操作を足せば、この MCP を更新しなくてもツールが増える (カタログは 5 分キャッシュ / Claude Code の再起動で即反映)。
- ローカルファイルのアップロードが要るものだけ、この MCP 側で定義している: `upload_assets` (素材ライブラリ) と広告挿入の各ツール。
- 「閲覧のみ」のトークンでは、変更系の操作はカタログに出ず、呼んでも 403。
- 載せていないもの (管理画面からだけ): 管理者アカウントの作成/削除、2段階認証のリセット、API トークンの発行/失効、端末での任意 JS 実行。

## 主なツール

| ツール | 内容 |
| --- | --- |
| `players_health` | 全端末の稼働状況。営業時間内なのにオフライン / 設定取得の失敗 / 配信内容の食い違い / 端末エラーを検出 |
| `chains_list` | チェーン (ローカル管理者) の一覧 |
| `players_*` / `playlists_*` / `assets_*` / `ads_*` / `rulesets_*` / `advertisers_*` / `team_*` / `wbgt_*` / `stats_*` / `audit_*` | 管理画面の各ページの閲覧と操作 |
| `upload_assets` | ローカルの画像/動画を素材ライブラリへ (プレイリスト末尾への追加も可) |
| `get_insertion_state` ほか `*_insertion_*` | 運営広告の挿入 (期間・チェーン指定・頻度ルール) |

「チェーン」= ローカル管理者アカウント。端末のチェーンは、その端末を作ったローカル管理者と、
担当店舗管理者の親ローカル管理者から決まる。
