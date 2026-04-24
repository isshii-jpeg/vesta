# MatchUp Player (Android)

ネイティブ Android クライアント。RK3566/RK3588 等の Android サイネージで動かす。
表示・再生・ログ送信のみ (カメラ/AI は次フェーズで追加)。

## 必要環境

- **Android Studio** Koala 以降 (2024.1+)
- **Android SDK 35** (compileSdk=35, targetSdk=35)
- **Java 17**
- 動作対象端末: Android 8.0+ (minSdk=26)
- adb (実機ビルド用)

## 開発フロー (Mac)

```bash
# 1. Android Studio をインストール
brew install --cask android-studio

# 2. 起動して Settings → SDK Manager で Android 14/15 SDK + Platform Tools を入れる

# 3. このディレクトリを Android Studio で開く
#    File → Open → /Users/yukiishibashi/vesta/apps/android-player
#    自動で Gradle sync が走る (初回数分)

# 4. サイネージを USB 接続 + 開発者モード有効化
#    端末側: 設定 → タブレット情報 → ビルド番号を7回タップ → 開発者向けオプション ON
#    端末側: USB デバッグ ON

# 5. Mac 側で接続確認
adb devices

# 6. Android Studio の ▶ ボタン → ビルド + APK 化 + adb install + 起動
```

CLI のみで build したい場合 (Android Studio を開かず):

```bash
cd apps/android-player
./gradlew assembleDebug              # APK 生成: app/build/outputs/apk/debug/app-debug.apk
./gradlew installDebug               # 接続中端末に install
adb logcat | grep -i matchup         # ログ確認
```

※ 初回は `gradle wrapper` の jar が無いので Android Studio の "Sync Project" を1度走らせるか、
   Gradle CLI (`brew install gradle`) を入れて `gradle wrapper` を実行してください。

## アプリの動作

1. 起動 → API キー入力画面
2. 管理画面 (`/admin/players/<id>`) で発行した APIキー (`vsk_...`) を貼り付け → 開始
3. 設定 (Server URL + APIキー) は DataStore に保存され、次回以降は自動起動
4. 起動するとサーバから `/api/player/config` を取得し、playlist を順次再生
5. 各再生ごとに PlayLog を蓄積、30秒 or 10件で `/api/player/logs` バッチ送信
6. 1分ごとに `/api/player/heartbeat`、5分ごとに config 再取得
7. 右下の ⚙ アイコンで状態オーバーレイ表示 / API キー再設定

## 制約 (現バージョン)

- カメラ / AI / Audience event 送信は **未実装** (次フェーズ)
- キオスクモード (Lock Task / boot intent / foreground service) は **未実装**
- DYNAMIC モードは Player config に来ても無視 (PLAYLIST 専用)
- ローカルキャッシュなし (ストリーミング前提、ネット断時は再生停止)

## 更新時 (新バージョン配布)

```bash
./gradlew installDebug              # 上書き install (データ保持)
```

将来は `apps/web` 側に APK 配信エンドポイントを作って自動更新する予定 (Phase 5)。

## トラブルシューティング

- **`./gradlew: command not found`**: Android Studio で開いて Sync 1回回す or `gradle wrapper` 実行
- **adb で端末が見えない**: `adb kill-server && adb start-server`、USB 設定が「ファイル転送 (MTP)」になっているか確認
- **APK install 失敗 (signature mismatch)**: `adb uninstall com.matchup.player` で消してから再 install
- **再生が始まらない**: `adb logcat | grep -i matchup` でエラー確認、APIキーが正しいか、サーバURLが本番か確認
