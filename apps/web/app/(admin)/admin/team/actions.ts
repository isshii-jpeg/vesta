'use server';

// チームメンバー (EDITOR = 店舗管理者) の作成・担当端末更新・パスワード再設定・削除を
// 扱う server actions。
//
// アカウントは「ログインID + パスワード」を管理者が指定して作成する。
// Supabase Auth はメール前提のため、ID から合成メール (lib/store-login.ts) を
// 生成して登録する。この宛先にメールが送られることはない。
//
// 処理本体は lib/admin-ops/team-core.ts (管理 API と共有)。ここは権限確認・FormData の
// 読み取り・画面遷移だけを受け持つ。

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { requireLocalAdminOrAbove } from '@/lib/auth';
import {
  TeamOpError,
  inviteEditorCore,
  resetEditorPasswordCore,
  updateEditorPlayersCore,
  removeEditorCore,
} from '@/lib/admin-ops/team-core';

function redirectWithQs(qs: Record<string, string>): never {
  const params = new URLSearchParams(qs);
  redirect(`/admin/team?${params.toString()}`);
}

// redirect() は例外で制御を返すので、core の呼び出し (try) の外で呼ぶ。
async function runCore<T>(fn: () => Promise<T>): Promise<T> {
  let result: T;
  try {
    result = await fn();
  } catch (e) {
    if (e instanceof TeamOpError) redirectWithQs({ error: e.message });
    throw e;
  }
  return result;
}

export async function inviteEditor(formData: FormData) {
  const me = await requireLocalAdminOrAbove();
  const r = await runCore(() =>
    inviteEditorCore(me, {
      loginId: formData.get('loginId'),
      password: formData.get('password'),
      // 担当端末 id 配列 (FormData.getAll で配列に)
      playerIds: formData.getAll('playerIds').map((v) => String(v)),
    }),
  );
  revalidatePath('/admin/team');
  redirectWithQs({ ok: r.message });
}

// パスワード再設定 (ローカル管理者が自分の管轄下の店舗管理者に対して実行)
export async function resetEditorPassword(editorUserId: string, formData: FormData) {
  const me = await requireLocalAdminOrAbove();
  const r = await runCore(() =>
    resetEditorPasswordCore(me, editorUserId, formData.get('password')),
  );
  revalidatePath('/admin/team');
  redirectWithQs({ ok: r.message });
}

// 担当端末の更新
export async function updateEditorPlayers(editorUserId: string, formData: FormData) {
  const me = await requireLocalAdminOrAbove();
  const targetIds = formData.getAll('playerIds').map((v) => String(v));
  const r = await runCore(() => updateEditorPlayersCore(me, editorUserId, targetIds));
  revalidatePath('/admin/team');
  revalidatePath('/admin/ad-insertion');
  redirectWithQs({ ok: r.message });
}

// 店舗管理者の削除
export async function removeEditor(editorUserId: string) {
  const me = await requireLocalAdminOrAbove();
  const r = await runCore(() => removeEditorCore(me, editorUserId));
  revalidatePath('/admin/team');
  redirectWithQs({ ok: r.message });
}
