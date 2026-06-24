/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@matchup/shared-types'],
  // ffmpeg-static は native binary を含むので bundler に触らせない。
  // import 時に require('ffmpeg-static') で binary path が解決される。
  serverExternalPackages: ['ffmpeg-static'],
};

module.exports = nextConfig;
