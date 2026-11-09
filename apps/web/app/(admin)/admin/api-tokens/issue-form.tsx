'use client';

import { useActionState } from 'react';
import { SubmitButton } from '@/components/submit-button';
import { issueAdminApiToken, type IssueState } from './actions';

export function IssueTokenForm() {
  const [state, action] = useActionState<IssueState, FormData>(issueAdminApiToken, {});
  return (
    <div className="space-y-3">
      <form action={action} className="flex flex-wrap items-center gap-3 text-sm">
        <input
          name="name"
          required
          maxLength={60}
          placeholder="用途 (例: 自分の Mac の Claude Code)"
          className="w-80 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
        />
        <select
          name="scope"
          defaultValue="READ"
          className="rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
        >
          <option value="READ">閲覧のみ</option>
          <option value="WRITE">閲覧 + 変更</option>
        </select>
        <SubmitButton size="sm" pendingText="発行中…">
          発行
        </SubmitButton>
      </form>
      {state.error && <p className="text-sm text-red-700">{state.error}</p>}
      {state.token && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-4 text-sm">
          <p className="font-medium text-amber-900">
            このトークンは今しか表示されません。MCP の設定 (MATCHUP_ADMIN_TOKEN) に保存してください。
          </p>
          <code className="mt-2 block break-all rounded bg-white px-2 py-1.5 font-mono text-xs">
            {state.token}
          </code>
        </div>
      )}
    </div>
  );
}
