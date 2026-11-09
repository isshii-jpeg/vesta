// 管理 API の「操作」(op) の定義。
//
// 管理画面でできる操作を、トークン認証の API (/api/admin-api/ops/<name>) と MCP から
// 呼べるようにするための共通の形。処理本体は画面のサーバアクションと共有する
// (サーバアクション側は FormData を読んで同じ関数を呼ぶだけにする)。
//
// - name        : snake_case。<分野>_<動詞> (例: players_list, playlists_add_item)。MCP のツール名になる
// - scope       : 'read' = 閲覧のみ (状態を変えない) / 'write' = 変更あり
// - destructive : 消す・元に戻せない操作。MCP では destructiveHint として伝え、実行前に確認させる
// - input       : zod スキーマ (z.object)。.describe() はそのまま MCP の引数説明になる
// - run         : 処理本体。user はトークンの持ち主 (グローバル管理者)

import type { z } from 'zod';
import type { AuthedUser } from '../auth';
import type { OpScope } from '../admin-api-auth';

export type AdminOp<S extends z.ZodTypeAny = z.ZodTypeAny> = {
  name: string;
  title: string;
  description: string;
  scope: OpScope;
  destructive?: boolean;
  input: S;
  run: (input: z.infer<S>, user: AuthedUser) => Promise<unknown>;
};

export function defineOp<S extends z.ZodTypeAny>(op: AdminOp<S>): AdminOp {
  return op as unknown as AdminOp;
}
