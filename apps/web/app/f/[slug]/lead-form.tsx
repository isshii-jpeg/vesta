'use client';

import { useActionState } from 'react';
import { LeadFormFieldsView } from '@/components/lead-form-fields-view';
import type { LeadField } from '@/lib/lead-form-fields';
import { submitLeadForm, type LeadSubmitState } from './actions';

export function LeadPublicForm({
  slug,
  qrCode,
  fields,
  submitLabel,
  thanksMessage,
}: {
  slug: string;
  qrCode: string | null;
  fields: LeadField[];
  submitLabel: string;
  thanksMessage: string;
}) {
  const [state, action, pending] = useActionState<LeadSubmitState, FormData>(
    submitLeadForm.bind(null, slug, qrCode),
    { attempt: 0 },
  );

  if (state.done) {
    return (
      <div className="rounded-xl bg-[#d4f04a]/30 px-5 py-8 text-center">
        <div className="text-3xl">✓</div>
        <p className="mt-3 whitespace-pre-wrap font-semibold text-neutral-900">{thanksMessage}</p>
      </div>
    );
  }

  return (
    <form action={action} noValidate className="space-y-6">
      {state.error && (
        <div role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
          {state.error}
        </div>
      )}
      {/* 送信後に入力値を戻すため、送信のたびに作り直す */}
      <LeadFormFieldsView key={state.attempt} fields={fields} values={state.values} errors={state.errors} />
      {/* ボット用のおとり欄 */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>
          Website
          <input type="text" name="website" tabIndex={-1} autoComplete="off" defaultValue="" />
        </label>
      </div>
      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-xl bg-[#d4f04a] px-4 py-4 text-base font-bold text-[#0c2340] shadow-sm transition hover:brightness-95 disabled:opacity-60"
      >
        {pending ? '送信中…' : submitLabel}
      </button>
    </form>
  );
}
