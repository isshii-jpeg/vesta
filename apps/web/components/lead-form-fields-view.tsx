// 申し込みフォームの項目を描画する。公開フォーム /f/<slug> と管理画面のプレビューで共用。
// preview のときは入力できない見た目だけを出す。

import type { LeadField, LeadValues } from '@/lib/lead-form-fields';

const INPUT =
  'mt-1.5 block w-full rounded-lg border border-neutral-300 bg-white px-3 py-2.5 text-base text-neutral-900 placeholder:text-neutral-400 focus:border-[#0c2340] focus:outline-none focus:ring-2 focus:ring-[#0c2340]/20';

export function LeadFormFieldsView({
  fields,
  values = {},
  errors = {},
  preview = false,
}: {
  fields: LeadField[];
  values?: LeadValues;
  errors?: Record<string, string>;
  preview?: boolean;
}) {
  return (
    <div className="space-y-5">
      {fields.map((f) => {
        const name = `field_${f.id}`;
        const err = errors[f.id];
        const v = values[f.id];
        const str = typeof v === 'string' ? v : '';
        const arr = Array.isArray(v) ? v : [];
        const help = f.help ? <p className="mt-1 whitespace-pre-wrap text-xs text-neutral-500">{f.help}</p> : null;
        const errEl = err ? <p className="mt-1 text-sm font-medium text-red-600">{err}</p> : null;
        const label = (
          <span className="text-sm font-semibold text-neutral-800">
            {f.label || <span className="text-neutral-400">(項目名なし)</span>}
            {f.required && (
              <span className="ml-1.5 rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-bold text-white">必須</span>
            )}
          </span>
        );

        if (f.type === 'note') {
          return (
            <div key={f.id} className="rounded-lg bg-neutral-50 px-4 py-3">
              {f.label && <div className="text-sm font-semibold text-neutral-800">{f.label}</div>}
              {f.help && <p className="mt-1 whitespace-pre-wrap text-sm text-neutral-600">{f.help}</p>}
            </div>
          );
        }

        if (f.type === 'consent') {
          return (
            <div key={f.id}>
              <label className="flex items-start gap-2.5">
                <input
                  type="checkbox"
                  name={name}
                  defaultChecked={!!str}
                  disabled={preview}
                  className="mt-0.5 h-5 w-5 shrink-0 rounded border-neutral-300 accent-[#0c2340]"
                />
                {label}
              </label>
              {help}
              {errEl}
            </div>
          );
        }

        if (f.type === 'radio' || f.type === 'checkboxes') {
          return (
            <fieldset key={f.id}>
              <legend>{label}</legend>
              {help}
              <div className="mt-2 space-y-2">
                {f.options.map((o) => (
                  <label
                    key={o}
                    className="flex items-center gap-2.5 rounded-lg border border-neutral-200 bg-white px-3 py-2.5 text-sm has-[:checked]:border-[#0c2340] has-[:checked]:bg-[#0c2340]/5"
                  >
                    <input
                      type={f.type === 'radio' ? 'radio' : 'checkbox'}
                      name={name}
                      value={o}
                      defaultChecked={f.type === 'radio' ? str === o : arr.includes(o)}
                      disabled={preview}
                      className="h-4 w-4 accent-[#0c2340]"
                    />
                    {o}
                  </label>
                ))}
              </div>
              {errEl}
            </fieldset>
          );
        }

        let control: React.ReactNode;
        if (f.type === 'textarea') {
          control = (
            <textarea name={name} rows={4} defaultValue={str} placeholder={f.placeholder} disabled={preview} className={INPUT} />
          );
        } else if (f.type === 'select') {
          control = (
            <select name={name} defaultValue={str} disabled={preview} className={INPUT}>
              <option value="">{f.placeholder || '選択してください'}</option>
              {f.options.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          );
        } else {
          const type =
            f.type === 'email' ? 'email' : f.type === 'tel' ? 'tel' : f.type === 'url' ? 'url' : f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text';
          control = (
            <input
              type={type}
              name={name}
              defaultValue={str}
              placeholder={f.placeholder}
              disabled={preview}
              autoComplete={f.type === 'email' ? 'email' : f.type === 'tel' ? 'tel' : undefined}
              inputMode={f.type === 'tel' ? 'tel' : undefined}
              className={INPUT}
            />
          );
        }
        return (
          <label key={f.id} className="block">
            {label}
            {help}
            {control}
            {errEl}
          </label>
        );
      })}
    </div>
  );
}
