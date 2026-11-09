// 店舗管理者 (EDITOR) の管理。処理本体は ./team-core.ts (管理画面の team/actions.ts と共有)。
//
// 店舗管理者はローカル管理者 (チェーン) の子アカウント。画面ではローカル管理者が自分の子を
// 作るが、API はグローバル管理者のトークンで動くので、作成時は所属先 (parentAdminId) を
// 明示させる。

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { defineOp, type AdminOp } from './define';
import {
  generateStorePassword,
  inviteEditorCore,
  listEditors,
  removeEditorCore,
  resetEditorPasswordCore,
  updateEditorPlayersCore,
} from './team-core';

const SHOWN_ONCE_NOTE =
  'このパスワードはここで一度だけ表示され、保存されません。ユーザーにそのまま伝え、店舗へ共有してもらってください。';

const editorIdField = z.string().min(1).describe('店舗管理者の id (team_list_editors の editors[].id)');

const teamListEditors = defineOp({
  name: 'team_list_editors',
  title: '店舗管理者の一覧',
  description:
    '店舗管理者 (ローカル管理者の下で自店舗の端末だけを操作できるアカウント) を一覧する。' +
    'id・ログインID・所属するローカル管理者 (チェーン)・担当端末を返す。',
  scope: 'read',
  input: z.object({
    parentAdminId: z
      .string()
      .optional()
      .describe('所属ローカル管理者 id (chains_list の id) で絞る'),
  }),
  run: async (input, user) => ({ editors: await listEditors(user, input) }),
});

const teamInviteEditor = defineOp({
  name: 'team_invite_editor',
  title: '店舗管理者を作成',
  description:
    'ログインID とパスワードで店舗管理者アカウントを作成し、担当端末を割り当てる。' +
    'password を省略すると自動生成し、結果に一度だけ返す。所属先のローカル管理者は必ず確認してから指定する。',
  scope: 'write',
  input: z.object({
    parentAdminId: z
      .string()
      .min(1)
      .nullable()
      .describe(
        '所属させるローカル管理者 id (chains_list の id)。通常はチェーンのローカル管理者を指定する。' +
          'null ならトークン所有者 (グローバル管理者) 直属になり、どのローカル管理者の画面にも出ない',
      ),
    loginId: z
      .string()
      .describe('ログインID。英小文字/数字/ハイフン 3〜30 文字 (先頭は英小文字か数字)'),
    password: z.string().optional().describe('8〜72 文字。省略時は自動生成'),
    playerIds: z
      .array(z.string().min(1))
      .min(1)
      .describe('担当端末 id (1 台以上)。通常は所属先ローカル管理者が作成した端末'),
  }),
  run: async (input, user) => {
    const generated = input.password === undefined;
    const password = input.password ?? generateStorePassword();
    const r = await inviteEditorCore(user, {
      loginId: input.loginId,
      password,
      playerIds: input.playerIds,
      parentAdminId: input.parentAdminId,
    });
    revalidatePath('/admin/team');
    return {
      ...r,
      password,
      passwordGenerated: generated,
      note: SHOWN_ONCE_NOTE,
      ...(r.playerIdsOutsideParent.length > 0
        ? {
            warning:
              '所属先ローカル管理者が作成していない端末が含まれています (そのローカル管理者の画面では担当欄に出ません)',
          }
        : {}),
    };
  },
});

const teamResetEditorPassword = defineOp({
  name: 'team_reset_editor_password',
  title: '店舗管理者のパスワード再設定',
  description:
    '店舗管理者のパスワードを再設定する。password を省略すると自動生成する。新しいパスワードは結果に一度だけ返る。',
  scope: 'write',
  input: z.object({
    editorId: editorIdField,
    password: z.string().optional().describe('新しいパスワード (8〜72 文字)。省略時は自動生成'),
  }),
  run: async (input, user) => {
    const generated = input.password === undefined;
    const password = input.password ?? generateStorePassword();
    const r = await resetEditorPasswordCore(user, input.editorId, password);
    revalidatePath('/admin/team');
    return { ...r, password, passwordGenerated: generated, note: SHOWN_ONCE_NOTE };
  },
});

const teamUpdateEditorPlayers = defineOp({
  name: 'team_update_editor_players',
  title: '店舗管理者の担当端末を更新',
  description:
    '店舗管理者の担当端末を playerIds で丸ごと置き換える (追加だけしたいときは現在の担当 + 追加分を渡す)。' +
    '影響する端末には設定の即時再取得を通知する。',
  scope: 'write',
  input: z.object({
    editorId: editorIdField,
    playerIds: z
      .array(z.string().min(1))
      .describe('更新後の担当端末 id の全リスト。空配列なら担当なし'),
  }),
  run: async (input, user) => {
    const r = await updateEditorPlayersCore(user, input.editorId, input.playerIds);
    revalidatePath('/admin/team');
    revalidatePath('/admin/ad-insertion');
    return r;
  },
});

const teamRemoveEditor = defineOp({
  name: 'team_remove_editor',
  title: '店舗管理者を削除',
  description:
    '店舗管理者アカウントを削除する (ログインできなくなり、元に戻せない)。その人が作成した素材が残っていると失敗する。',
  scope: 'write',
  destructive: true,
  input: z.object({ editorId: editorIdField }),
  run: async (input, user) => {
    const r = await removeEditorCore(user, input.editorId);
    revalidatePath('/admin/team');
    return r;
  },
});

export const teamOps: AdminOp[] = [
  teamListEditors,
  teamInviteEditor,
  teamResetEditorPassword,
  teamUpdateEditorPlayers,
  teamRemoveEditor,
];
