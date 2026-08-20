// WBGT 取得元スイッチ。
//
// 東京都だけは 2 つの取得元を選べる:
//   MOE       … 環境省 熱中症予防情報サイト (既定)。東京都は 13 地点。
//   JWA_TOKYO … 日本気象協会「東京暑さマップ」。62 区市町村。
//
// 切替はグローバル管理者が /admin/system/wbgt-source から行う。設定は AppSetting の
// 'wbgt.tokyoSource' 1 行だけで、ここが唯一の真実。値を読むのは
//   - lib/wbgt-resolve.ts   (端末に配る値と管理画面の表示)
//   - app/api/cron/wbgt     (JWA からの取り込みを走らせるかどうか)
// の 2 か所に集約してある。
//
// ⚠ JWA_TOKYO は許諾前提。lib/wbgt-jwa.ts の冒頭コメントを参照。
//   MOE のままなら JWA のサーバには一切アクセスしない。

import { prisma } from './prisma';
import { readSetting, writeSetting } from './app-settings';
import { JWA_TOKYO_PREFECTURE, parseWbgtConfig, type WbgtSourceId } from './wbgt';
import type { AuthedUser } from './auth';

const KEY = 'wbgt.tokyoSource' as const;

export type TokyoSourceState = {
  source: WbgtSourceId;
  updatedAt: Date | null;
  updatedByEmail: string | null;
};

export async function getTokyoWbgtSourceState(): Promise<TokyoSourceState> {
  const rec = await readSetting(KEY);
  return {
    source: rec.value.source,
    updatedAt: rec.updatedAt,
    updatedByEmail: rec.updatedByEmail,
  };
}

export async function getTokyoWbgtSource(): Promise<WbgtSourceId> {
  return (await getTokyoWbgtSourceState()).source;
}

export async function setTokyoWbgtSource(
  source: WbgtSourceId,
  user: AuthedUser | null,
): Promise<void> {
  await writeSetting(KEY, { source }, user);
}

// 都道府県名からその都道府県で使う取得元を決める。
// 東京都以外は取得元が 1 つしかないので、スイッチの値に関わらず常に MOE。
export function sourceForPrefecture(
  prefecture: string | null | undefined,
  tokyoSource: WbgtSourceId,
): WbgtSourceId {
  return prefecture === JWA_TOKYO_PREFECTURE ? tokyoSource : 'MOE';
}

// 切替の影響を受ける端末 (WBGT 表示 ON かつ東京都) の id を集める。
// wbgtConfigJson は Json 列で、Prisma の Json フィルタは null 扱いで取りこぼす
// ことがあるため、全件引いて JS で判定する (サイネージ規模なら問題にならない)。
export async function playerIdsUsingTokyoWbgt(): Promise<string[]> {
  const players = await prisma.player.findMany({ select: { id: true, wbgtConfigJson: true } });
  return players
    .filter((p) => {
      const cfg = parseWbgtConfig(p.wbgtConfigJson);
      return cfg.enabled && cfg.prefecture === JWA_TOKYO_PREFECTURE;
    })
    .map((p) => p.id);
}
