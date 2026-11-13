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
| `players_health` | 全端末の稼働状況。営業時間内なのにオフライン / 画面が消えている / 設定取得の失敗 / 配信内容の食い違い / 端末エラー / 空き容量不足を検出。`power` に電源・画面の判定 (再生中 / 営業時間外で消灯 / 通信なし など)、アプリの起動時刻、端末の電源が入った時刻、再生位置 |
| `players_uptime` | 稼働履歴: いつからいつまで落ちていたか、アプリの起動 (電源投入・再起動) の時刻、営業時間中の稼働率 |
| `players_screenshot` | 端末の最新の画面を画像で返す (Android アプリのみ) |
| `assets_get` → `longVideo` / `assets_set_ad_breaks` / `assets_reanalyze` | 長尺動画 (10 分超) の途中に広告が入る位置の確認・手動指定・再解析 |
| `chains_list` | チェーン (ローカル管理者) の一覧 |
| `players_*` / `playlists_*` / `assets_*` / `ads_*` / `rulesets_*` / `advertisers_*` / `team_*` / `wbgt_*` / `stats_*` / `audit_*` | 管理画面の各ページの閲覧と操作 |
| `upload_assets` | ローカルの画像/動画を素材ライブラリへ (プレイリスト末尾への追加も可) |
| `get_insertion_state` ほか `*_insertion_*` | 運営広告の挿入 (期間・チェーン指定・頻度ルール) |

## 電源・画面の状態について

- 端末は 60 秒ごとに heartbeat を送る。3 分届かなければ OFFLINE (電源 OFF と回線断は区別できない)。
- Android アプリ 0.2.0 以降は、端末自身のスリープ状態・画面の状態・起動からの経過時間・空き容量も送る。
  それ以前のアプリやブラウザ版では `power.screen` は「不明」。
- HDMI スティック型の端末では、テレビ本体の電源 (HDMI の先) はアプリから見えない。確かめるときは `players_screenshot`。
- 稼働履歴は heartbeat の到着から作るので、この機能を入れた後の分だけ。

「チェーン」= ローカル管理者アカウント。端末のチェーンは、その端末を作ったローカル管理者と、
担当店舗管理者の親ローカル管理者から決まる。
