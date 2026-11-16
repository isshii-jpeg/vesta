// 営業時間内の停止通知の、クライアントからも読める定義 (lib/player-down-alert.ts は Prisma を使うので画面側から import できない)
export type DownKind = 'OFFLINE' | 'NOT_SHOWING';

export const DOWN_KIND_LABEL: Record<DownKind, string> = {
  OFFLINE: 'オフライン (通信なし)',
  NOT_SHOWING: '休止中 / 画面が映っていない',
};
