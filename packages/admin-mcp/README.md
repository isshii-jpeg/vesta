# @matchup/admin-mcp

グローバル管理者用の MCP サーバ (stdio)。Claude Code から広告挿入 (/admin/ad-insertion と同じ設定) を操作する。

```
(画像を貼って) ロイヤルとグリーンテニス以外に明日から出して。古いニュースはもう止めて
```

## セットアップ

1. 本番に DB マイグレーション `20261107000000_insertion_period_target_and_admin_tokens` を適用 (Vercel の build で `prisma migrate deploy` が走る)
2. `/admin/api-tokens` でトークン (`mua_...`) を発行
3. シェルに `export MATCHUP_ADMIN_TOKEN=mua_...` を設定 (リポジトリにはコミットしない)
4. リポジトリ直下で Claude Code を起動すると `.mcp.json` の `matchup-admin` が読み込まれる

ローカルの Web (`pnpm dev`, :3001) に向けるときは `MATCHUP_API_URL=http://localhost:3001`。

## ツール

| ツール | 内容 |
| --- | --- |
| `get_insertion_state` | 現在時刻 (JST)・頻度ルール・チェーン一覧・挿入プール |
| `preview_insertion_targets` | ティア/チェーン指定で実際に出る端末を試し当て (保存しない) |
| `add_insertion_ads` | ローカルの画像/動画をアップして挿入プールに追加 (期間・チェーン・重み指定) |
| `update_insertion_ads` | 重み・有効・ティア・チェーン・期間の変更 |
| `stop_insertion_ads` | 今すぐ停止 (enabled=false = 画面の「有効」を外すのと同じ)、日時指定で終了予約 (endAt)、またはプールから外す |
| `update_insertion_rules` | 全体の挿入頻度 (N 本ごとに M 本、時間帯ルール) |

「チェーン」= ローカル管理者アカウント。端末のチェーンは、その端末を作ったローカル管理者と、
担当店舗管理者の親ローカル管理者から決まる。処理本体・監査ログ・端末への即時反映通知は
`apps/web/lib/insertion-admin.ts` (API: `/api/admin-api/insertion/*`)。
