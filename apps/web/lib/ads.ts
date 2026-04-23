// 広告関連のユーティリティ
import type { MediaType, AdStatus } from '@prisma/client';

export const STATUS_LABEL: Record<AdStatus, string> = {
  DRAFT: '下書き',
  PENDING: '審査中',
  APPROVED: '承認済',
  REJECTED: '差戻し',
  SCHEDULED: '配信予定',
  LIVE: '配信中',
  ENDED: '終了',
};

export const STATUS_COLOR: Record<AdStatus, string> = {
  DRAFT: 'bg-neutral-100 text-neutral-700',
  PENDING: 'bg-amber-100 text-amber-800',
  APPROVED: 'bg-emerald-100 text-emerald-700',
  REJECTED: 'bg-brand-100 text-brand-700',
  SCHEDULED: 'bg-blue-100 text-blue-700',
  LIVE: 'bg-emerald-100 text-emerald-700',
  ENDED: 'bg-neutral-100 text-neutral-500',
};

export function inferMediaType(mime: string): MediaType {
  if (mime.startsWith('video/')) return 'VIDEO';
  if (mime.startsWith('image/')) return 'IMAGE';
  return 'HTML';
}

export const ALLOWED_MIME = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'video/mp4',
  'video/webm',
] as const;
