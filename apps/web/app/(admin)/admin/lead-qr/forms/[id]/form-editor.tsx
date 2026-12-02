'use client';

// 申し込みフォームのエディタ。左で項目を組み、右に実際の見た目をそのまま出す。

import { useActionState, useEffect, useState } from 'react';
import { SubmitButton } from '@/components/submit-button';
import { LeadFormFieldsView } from '@/components/lead-form-fields-view';
import {
  DISPLAY_ONLY_TYPES,
  LEAD_FIELD_TYPES,
  LEAD_FIELD_TYPE_LABEL,
  OPTION_TYPES,
  blankField,
  newFieldId,
  type LeadField,
  type LeadFieldType,
} from '@/lib/lead-form-fields';
import { saveLeadForm, type ActionState } from '../../actions';

export type FormMeta = {
  name: string;
  slug: string;
  title: string;
  description: string;
  submitLabel: string;
  thanksMessage: string;
  isOpen: boolean;
  notifyEmails: string;
};

// 入力例 (プレースホルダ) を出せる種類。select は「未選択時の表示」として使う
const PLACEHOLDER_TYPES: readonly LeadFieldType[] = ['text', 'textarea', 'email', 'tel', 'url', 'number', 'select'];

const INPUT = 'mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 text-sm';
const SMALL_INPUT = 'mt-0.5 block w-full rounded border border-neutral-300 px-2 py-1.5 text-sm';

export function LeadFormEditor({
  formId,
  origin,
  initialMeta,
  initialFields,
}: {
  formId: string;
  origin: string;
  initialMeta: FormMeta;
  initialFields: LeadField[];
}) {
  const [meta, setMeta] = useState(initialMeta);
  const [fields, setFields] = useState(initialFields);
  const [dirty, setDirty] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [state, action] = useActionState<ActionState, FormData>(saveLeadForm.bind(null, formId), {});

  useEffect(() => {
    if (state.ok) setDirty(false);
  }, [state]);

  // 保存していない変更があるときはページ離脱を確認する
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  const setM = <K extends keyof FormMeta>(k: K, v: FormMeta[K]) => {
    setMeta((m) => ({ ...m, [k]: v }));
    setDirty(true);
  };
  const updateField = (id: string, patch: Partial<LeadField>) => {
    setFields((fs) => fs.map((f) => (f.id === id ? { ...f, ...patch } : f)));
    setDirty(true);
  };
  const move = (i: number, d: -1 | 1) => {
    setFields((fs) => {
      const j = i + d;
      if (j < 0 || j >= fs.length) return fs;
      const next = [...fs];
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });
    setDirty(true);
  };
  const remove = (id: string) => {
    setFields((fs) => fs.filter((f) => f.id !== id));
    setDirty(true);
  };
  const duplicate = (i: number) => {
    setFields((fs) => {
      const copy = { ...fs[i]!, id: newFieldId(fs.map((f) => f.id)), label: `${fs[i]!.label} (コピー)` };
      return [...fs.slice(0, i + 1), copy, ...fs.slice(i + 1)];
    });
    setDirty(true);
  };
  const add = (type: LeadFieldType) => {
    const f = blankField(type, fields.map((x) => x.id));
    setFields((fs) => [...fs, f]);
    setOpenId(f.id);
    setDirty(true);
  };

  return (
    <form action={action} className="grid gap-6 xl:grid-cols-[1fr_420px]">
      <input type="hidden" name="fieldsJson" value={JSON.stringify(fields)} />
      <div className="space-y-6">
        <section className="space-y-3 rounded-lg border border-neutral-200 bg-white p-5 text-sm">
          <h2 className="text-base font-semibold">基本設定</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="font-medium">管理用の名前</span>
              <input name="name" value={meta.name} onChange={(e) => setM('name', e.target.value)} className={INPUT} />
            </label>
            <label className="block">
              <span className="font-medium">公開 URL</span>
              <div className="mt-1 flex items-center rounded-md border border-neutral-300">
                <span className="whitespace-nowrap pl-3 text-xs text-neutral-500">{origin.replace(/^https?:\/\//, '')}/f/</span>
                <input
                  name="slug"
                  value={meta.slug}
                  onChange={(e) => setM('slug', e.target.value.toLowerCase())}
                  className="min-w-0 flex-1 rounded-r-md px-1 py-2 text-sm outline-none"
                />
              </div>
            </label>
          </div>
          <label className="block">
            <span className="font-medium">見出し</span>
            <input name="title" value={meta.title} onChange={(e) => setM('title', e.target.value)} className={INPUT} />
          </label>
          <label className="block">
            <span className="font-medium">説明文</span>
            <textarea name="description" rows={3} value={meta.description} onChange={(e) => setM('description', e.target.value)} className={INPUT} />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="font-medium">送信ボタンの文字</span>
              <input name="submitLabel" value={meta.submitLabel} onChange={(e) => setM('submitLabel', e.target.value)} className={INPUT} />
            </label>
            <label className="block">
              <span className="font-medium">申し込みの通知先メール</span>
              <input
                name="notifyEmails"
                value={meta.notifyEmails}
                onChange={(e) => setM('notifyEmails', e.target.value)}
                placeholder="カンマ区切りで複数可"
                className={INPUT}
              />
            </label>
          </div>
          <label className="block">
            <span className="font-medium">送信後のメッセージ</span>
            <textarea name="thanksMessage" rows={2} value={meta.thanksMessage} onChange={(e) => setM('thanksMessage', e.target.value)} className={INPUT} />
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" name="isOpen" checked={meta.isOpen} onChange={(e) => setM('isOpen', e.target.checked)} className="h-4 w-4" />
            <span>受付中 (オフにするとフォームに「受付終了」と出ます)</span>
          </label>
        </section>

        <section className="rounded-lg border border-neutral-200 bg-white p-5 text-sm">
          <h2 className="text-base font-semibold">項目 ({fields.length})</h2>
          <ul className="mt-3 space-y-2">
            {fields.map((f, i) => {
              const open = openId === f.id;
              return (
                <li key={f.id} className={`rounded-md border ${open ? 'border-neutral-400' : 'border-neutral-200'}`}>
                  <div className="flex items-center gap-2 px-3 py-2">
                    <button type="button" onClick={() => setOpenId(open ? null : f.id)} className="min-w-0 flex-1 text-left">
                      <span className="mr-2 rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] text-neutral-600">
                        {LEAD_FIELD_TYPE_LABEL[f.type]}
                      </span>
                      <span className="font-medium">{f.label || (f.type === 'note' ? f.help.slice(0, 30) || '(説明文)' : '(項目名なし)')}</span>
                      {f.required && <span className="ml-1 text-xs text-brand-600">必須</span>}
                    </button>
                    <IconBtn label="上へ" onClick={() => move(i, -1)} disabled={i === 0}>↑</IconBtn>
                    <IconBtn label="下へ" onClick={() => move(i, 1)} disabled={i === fields.length - 1}>↓</IconBtn>
                    <IconBtn label="複製" onClick={() => duplicate(i)}>⧉</IconBtn>
                    <IconBtn label="削除" onClick={() => remove(f.id)}>✕</IconBtn>
                  </div>
                  {open && (
                    <div className="grid gap-3 border-t border-neutral-100 px-3 py-3 sm:grid-cols-2">
                      <label className="block">
                        <span className="text-xs text-neutral-600">種類</span>
                        <select
                          value={f.type}
                          onChange={(e) => {
                            const type = e.target.value as LeadFieldType;
                            updateField(f.id, {
                              type,
                              options: OPTION_TYPES.includes(type) && f.options.length === 0 ? ['選択肢 1', '選択肢 2'] : f.options,
                            });
                          }}
                          className={SMALL_INPUT}
                        >
                          {LEAD_FIELD_TYPES.map((t) => (
                            <option key={t} value={t}>
                              {LEAD_FIELD_TYPE_LABEL[t]}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="block">
                        <span className="text-xs text-neutral-600">{f.type === 'note' ? '見出し (任意)' : '項目名'}</span>
                        <input value={f.label} onChange={(e) => updateField(f.id, { label: e.target.value })} className={SMALL_INPUT} />
                      </label>
                      {PLACEHOLDER_TYPES.includes(f.type) ? (
                        <label className="block">
                          <span className="text-xs text-neutral-600">{f.type === 'select' ? '未選択時の表示' : '入力例 (プレースホルダ)'}</span>
                          <input value={f.placeholder} onChange={(e) => updateField(f.id, { placeholder: e.target.value })} className={SMALL_INPUT} />
                        </label>
                      ) : null}
                      <label className={`block ${f.type === 'note' ? 'sm:col-span-2' : ''}`}>
                        <span className="text-xs text-neutral-600">{f.type === 'note' ? '本文' : '補足説明 (任意)'}</span>
                        <textarea
                          rows={f.type === 'note' ? 4 : 1}
                          value={f.help}
                          onChange={(e) => updateField(f.id, { help: e.target.value })}
                          className={SMALL_INPUT}
                        />
                      </label>
                      {OPTION_TYPES.includes(f.type) && (
                        <label className="block sm:col-span-2">
                          <span className="text-xs text-neutral-600">選択肢 (1 行に 1 つ)</span>
                          <textarea
                            rows={Math.max(3, f.options.length + 1)}
                            value={f.options.join('\n')}
                            onChange={(e) => updateField(f.id, { options: e.target.value.split('\n') })}
                            className={SMALL_INPUT}
                          />
                        </label>
                      )}
                      {!DISPLAY_ONLY_TYPES.includes(f.type) && (
                        <label className="flex items-center gap-2 sm:col-span-2">
                          <input
                            type="checkbox"
                            checked={f.required}
                            onChange={(e) => updateField(f.id, { required: e.target.checked })}
                            className="h-4 w-4"
                          />
                          <span>必須にする</span>
                        </label>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="mt-4">
            <div className="text-xs text-neutral-500">項目を追加</div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {LEAD_FIELD_TYPES.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => add(t)}
                  className="rounded-full border border-neutral-300 px-2.5 py-1 text-xs text-neutral-700 hover:bg-neutral-50"
                >
                  + {LEAD_FIELD_TYPE_LABEL[t]}
                </button>
              ))}
            </div>
          </div>
        </section>

        <div className="sticky bottom-0 z-10 -mx-1 flex items-center gap-3 border-t border-neutral-200 bg-neutral-50/95 px-1 py-3 backdrop-blur">
          <SubmitButton pendingText="保存中…">保存</SubmitButton>
          {state.error && <span className="text-sm text-red-700">{state.error}</span>}
          {!state.error && dirty && <span className="text-sm text-amber-700">未保存の変更があります</span>}
          {!state.error && !dirty && state.ok && <span className="text-sm text-green-700">保存しました</span>}
          <a
            href={`/f/${initialMeta.slug}`}
            target="_blank"
            rel="noreferrer"
            className="ml-auto text-sm text-brand-700 hover:underline"
          >
            公開ページを開く ↗
          </a>
        </div>
      </div>

      <aside className="xl:sticky xl:top-6 xl:self-start">
        <div className="text-xs font-medium text-neutral-500">プレビュー (スマホでの見え方)</div>
        <div className="mt-2 overflow-hidden rounded-[28px] border-[6px] border-neutral-800 bg-neutral-100 shadow-lg">
          <div className="max-h-[75vh] overflow-y-auto">
            <div className="bg-[#0c2340] px-5 pb-7 pt-5 text-white">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#d4f04a]">
                <span className="inline-block h-2 w-2 rounded-full bg-[#d4f04a]" />
                Match-Up
              </div>
              <div className="mt-3 text-lg font-bold leading-snug">{meta.title || '(見出し)'}</div>
              {meta.description && <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-white/80">{meta.description}</p>}
            </div>
            <div className="-mt-3 px-2 pb-6">
              <div className="rounded-2xl bg-white p-4">
                {!meta.isOpen ? (
                  <p className="text-sm text-neutral-700">このフォームの受付は終了しました。</p>
                ) : (
                  <>
                    <LeadFormFieldsView fields={fields.map((f) => ({ ...f, options: f.options.filter((o) => o.trim()) }))} preview />
                    <div className="mt-5 rounded-xl bg-[#d4f04a] px-4 py-3 text-center text-sm font-bold text-[#0c2340]">
                      {meta.submitLabel || '送信する'}
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </aside>
    </form>
  );
}

function IconBtn({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className="flex h-7 w-7 items-center justify-center rounded text-neutral-500 hover:bg-neutral-100 disabled:opacity-30"
    >
      {children}
    </button>
  );
}
