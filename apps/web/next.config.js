/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@matchup/shared-types'],
  // ffmpeg-static は native binary を含むので bundler に触らせない。
  // import 時に require('ffmpeg-static') で binary path が解決される。
  serverExternalPackages: ['ffmpeg-static'],
  // /manual はビルド済みのマニュアル (manual/generated) と画像 (manual/img) をファイルから読んで返す
  outputFileTracingIncludes: {
    '/manual/[[...path]]': ['./manual/generated/**/*', './manual/img/**/*'],
  },
  // デプロイの版。Web Player が heartbeat で送り、サーバの版と違えば読み込み直させる
  // (lib/build-id.ts)。同じコミットの再デプロイでは変わらないようコミット SHA を優先する。
  env: {
    NEXT_PUBLIC_PLAYER_BUILD_ID:
      process.env.VERCEL_GIT_COMMIT_SHA || process.env.VERCEL_DEPLOYMENT_ID || '',
  },
};

module.exports = nextConfig;
