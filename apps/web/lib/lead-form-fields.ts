// 広告主募集フォームの項目定義と入力チェック。
//
// 管理画面のエディタ (クライアント) と公開フォーム /f/<slug> (サーバ) の両方で使うので、
// prisma などサーバ専用のものは import しない。

import { z } from 'zod';

export const LEAD_FIELD_TYPES = [
  'text',
  'textarea',
  'email',
  'tel',
  'url',
  'number',
  'date',
  'select',
  'radio',
  'checkboxes',
  'consent',
  'note',
] as const;
export type LeadFieldType = (typeof LEAD_FIELD_TYPES)[number];

export const LEAD_FIELD_TYPE_LABEL: Record<LeadFieldType, string> = {
  text: '1 行テキスト',
  textarea: '複数行テキスト',
  email: 'メールアドレス',
  tel: '電話番号',
  url: 'URL',
  number: '数値',
  date: '日付',
  select: 'プルダウン',
  radio: '単一選択 (ラジオ)',
  checkboxes: '複数選択 (チェック)',
  consent: '同意チェック',
  note: '説明文 (入力なし)',
};

// 選択肢を持つ型
export const OPTION_TYPES: readonly LeadFieldType[] = ['select', 'radio', 'checkboxes'];
// 入力欄を持たない型
export const DISPLAY_ONLY_TYPES: readonly LeadFieldType[] = ['note'];

export const leadFieldSchema = z.object({
  // 送信データのキー。項目名を変えても過去の申し込みと対応が取れるよう、作成時に固定する
  id: z.string().regex(/^[a-z0-9_]{1,40}$/),
  type: z.enum(LEAD_FIELD_TYPES),
  label: z.string().max(200),
  required: z.boolean().default(false),
  placeholder: z.string().max(200).default(''),
  help: z.string().max(1000).default(''),
  options: z.array(z.string().max(200)).max(50).default([]),
});
export type LeadField = z.infer<typeof leadFieldSchema>;

export const leadFieldsSchema = z.array(leadFieldSchema).max(60);

export function parseLeadFields(json: unknown): LeadField[] {
  const r = leadFieldsSchema.safeParse(json);
  return r.success ? r.data : [];
}

export function newFieldId(existing: Iterable<string>): string {
  const used = new Set(existing);
  for (;;) {
    const id = `f_${Math.random().toString(36).slice(2, 8)}`;
    if (!used.has(id)) return id;
  }
}

export function blankField(type: LeadFieldType, existingIds: Iterable<string>): LeadField {
  return {
    id: newFieldId(existingIds),
    type,
    label: type === 'consent' ? '個人情報の取り扱いに同意する' : type === 'note' ? '' : LEAD_FIELD_TYPE_LABEL[type],
    required: type === 'consent',
    placeholder: '',
    help: '',
    options: OPTION_TYPES.includes(type) ? ['選択肢 1', '選択肢 2'] : [],
  };
}

// 新しいフォームの初期項目 (広告主募集の典型)
export function defaultLeadFields(): LeadField[] {
  const f = (id: string, type: LeadFieldType, label: string, extra: Partial<LeadField> = {}): LeadField => ({
    id,
    type,
    label,
    required: false,
    placeholder: '',
    help: '',
    options: [],
    ...extra,
  });
  return [
    f('company', 'text', '店舗名・会社名', { required: true, placeholder: '例: ○○整骨院' }),
    f('name', 'text', 'ご担当者名', { required: true }),
    f('email', 'email', 'メールアドレス', { required: true }),
    f('tel', 'tel', '電話番号'),
    f('plan', 'radio', 'ご希望のプラン', {
      options: ['1 施設から試したい', '全施設配信 (月額 2 万円〜)', 'まずは話を聞きたい'],
    }),
    f('message', 'textarea', 'ご質問・ご要望', { placeholder: '掲載したい内容や時期など、自由にお書きください' }),
  ];
}

export type LeadValue = string | string[];
export type LeadValues = Record<string, LeadValue>;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TEL_RE = /^[0-9０-９+\-‐－() （）]{6,20}$/;
const MAX_TEXT = 5000;

// FormData から項目ごとの値を取り出してチェックする。
export function validateLeadSubmission(
  fields: LeadField[],
  get: (name: string) => string | null,
  getAll: (name: string) => string[],
): { values: LeadValues; errors: Record<string, string> } {
  const values: LeadValues = {};
  const errors: Record<string, string> = {};
  for (const field of fields) {
    if (DISPLAY_ONLY_TYPES.includes(field.type)) continue;
    const key = `field_${field.id}`;
    if (field.type === 'checkboxes') {
      const picked = getAll(key).filter((v) => field.options.includes(v));
      values[field.id] = picked;
      if (field.required && picked.length === 0) errors[field.id] = '1 つ以上選んでください';
      continue;
    }
    if (field.type === 'consent') {
      const on = get(key) === 'on';
      values[field.id] = on ? '同意する' : '';
      if (field.required && !on) errors[field.id] = '同意が必要です';
      continue;
    }
    const v = (get(key) ?? '').trim().slice(0, MAX_TEXT);
    values[field.id] = v;
    if (!v) {
      if (field.required) errors[field.id] = '入力してください';
      continue;
    }
    if (field.type === 'email' && !EMAIL_RE.test(v)) errors[field.id] = 'メールアドレスの形式が正しくありません';
    if (field.type === 'tel' && !TEL_RE.test(v)) errors[field.id] = '電話番号の形式が正しくありません';
    if (field.type === 'url' && !/^https?:\/\/\S+$/i.test(v)) errors[field.id] = 'http(s):// から入力してください';
    if (field.type === 'number' && !Number.isFinite(Number(v))) errors[field.id] = '数値を入力してください';
    if ((field.type === 'select' || field.type === 'radio') && !field.options.includes(v)) {
      errors[field.id] = '選択肢から選んでください';
    }
  }
  return { values, errors };
}

export function formatLeadValue(v: LeadValue | undefined): string {
  if (v === undefined) return '';
  return Array.isArray(v) ? v.join(', ') : v;
}
