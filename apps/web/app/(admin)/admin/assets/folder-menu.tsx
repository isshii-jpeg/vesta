'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { createFolder, renameFolder, deleteFolder } from './actions';

export function NewFolderButton({ parentId }: { parentId: string | null }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  function submit() {
    const trimmed = name.trim();
    if (!trimmed) return;
    startTransition(async () => {
      try {
        await createFolder({ parentId, name: trimmed });
        setName('');
        setOpen(false);
        router.refresh();
      } catch (e) {
        alert(e instanceof Error ? e.message : 'フォルダ作成に失敗しました');
      }
    });
  }

  return (
    <div className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-xs font-medium hover:bg-neutral-50"
      >
        + 新規フォルダ
      </button>
      {open && (
        <div className="absolute right-0 z-20 mt-1 w-64 rounded-md border border-neutral-200 bg-white p-3 shadow-lg">
          <input
            type="text"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submit();
              if (e.key === 'Escape') setOpen(false);
            }}
            placeholder="フォルダ名"
            disabled={pending}
            className="block w-full rounded border border-neutral-300 px-2 py-1 text-sm"
          />
          <div className="mt-2 flex justify-end gap-2 text-xs">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-neutral-600 hover:text-neutral-900"
            >
              キャンセル
            </button>
            <button
              type="button"
              onClick={submit}
              disabled={pending || !name.trim()}
              className="rounded bg-brand-600 px-2 py-1 font-medium text-white hover:bg-brand-700 disabled:opacity-50"
            >
              作成
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function FolderActionsMenu({
  folderId,
  currentName,
  canDelete,
}: {
  folderId: string;
  currentName: string;
  canDelete: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(currentName);
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  function doRename() {
    const trimmed = name.trim();
    if (!trimmed || trimmed === currentName) {
      setRenaming(false);
      return;
    }
    startTransition(async () => {
      try {
        await renameFolder(folderId, trimmed);
        setRenaming(false);
        setOpen(false);
        router.refresh();
      } catch (e) {
        alert(e instanceof Error ? e.message : 'リネームに失敗しました');
      }
    });
  }

  function doDelete() {
    if (!confirm(`フォルダ「${currentName}」を削除しますか?`)) return;
    startTransition(async () => {
      try {
        await deleteFolder(folderId);
        router.refresh();
      } catch (e) {
        alert(e instanceof Error ? e.message : '削除に失敗しました');
      }
    });
  }

  if (renaming) {
    return (
      <span className="inline-flex items-center gap-1">
        <input
          type="text"
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') doRename();
            if (e.key === 'Escape') {
              setName(currentName);
              setRenaming(false);
            }
          }}
          onBlur={doRename}
          disabled={pending}
          className="rounded border border-neutral-300 px-2 py-0.5 text-sm"
        />
      </span>
    );
  }

  return (
    <div className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="rounded p-0.5 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
        title="フォルダ操作"
      >
        ⋯
      </button>
      {open && (
        <div className="absolute right-0 z-20 mt-1 w-40 rounded-md border border-neutral-200 bg-white py-1 text-xs shadow-lg">
          <button
            type="button"
            onClick={() => {
              setRenaming(true);
              setOpen(false);
            }}
            className="block w-full px-3 py-1.5 text-left hover:bg-neutral-50"
          >
            リネーム
          </button>
          <button
            type="button"
            onClick={doDelete}
            disabled={!canDelete || pending}
            className="block w-full px-3 py-1.5 text-left text-brand-700 hover:bg-brand-50 disabled:opacity-40 disabled:hover:bg-transparent"
            title={canDelete ? undefined : '中身があるので削除できません'}
          >
            削除
          </button>
        </div>
      )}
    </div>
  );
}
