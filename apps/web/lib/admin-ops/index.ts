// 管理 API で呼べる操作の一覧。分野ごとのファイルで定義して、ここで束ねる。
//
// アカウント系 (グローバル/ローカル管理者の作成・削除、2段階認証のリセット、API トークンの
// 発行・失効) と端末での任意 JS 実行は、トークンが漏れたときの被害が大きいので載せない
// (管理画面からだけ操作できる)。

import { zodToJsonSchema } from 'zod-to-json-schema';
import type { AdminOp } from './define';
import { monitoringOps } from './monitoring';
import { playersOps } from './players';
import { playlistsOps } from './playlists';
import { assetsOps } from './assets';
import { adsOps } from './ads';
import { teamOps } from './team';
import { systemOps } from './system';

const ALL: AdminOp[] = [
  ...monitoringOps,
  ...playersOps,
  ...playlistsOps,
  ...assetsOps,
  ...adsOps,
  ...teamOps,
  ...systemOps,
];

const BY_NAME = new Map<string, AdminOp>();
for (const op of ALL) {
  if (!/^[a-z][a-z0-9_]{2,63}$/.test(op.name)) throw new Error(`admin op 名が不正: ${op.name}`);
  if (BY_NAME.has(op.name)) throw new Error(`admin op 名が重複: ${op.name}`);
  BY_NAME.set(op.name, op);
}

export function findOp(name: string): AdminOp | undefined {
  return BY_NAME.get(name);
}

// MCP がツール一覧を作るためのカタログ。inputSchema は JSON Schema。
export function opCatalog() {
  return ALL.map((op) => ({
    name: op.name,
    title: op.title,
    description: op.description,
    scope: op.scope,
    destructive: op.destructive ?? false,
    inputSchema: zodToJsonSchema(op.input, { target: 'jsonSchema7', $refStrategy: 'none' }),
  }));
}
