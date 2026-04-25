// Player の ONLINE/OFFLINE 判定。
//
// DB の Player.status は API ハンドラが「ONLINE」に書き換えるが、
// 切断時に「OFFLINE」へ戻す主体が居ないので信用しない。代わりに
// lastSeenAt から派生計算する。
//
// しきい値: Web Player / Android Player ともに heartbeat 60秒間隔なので、
// 3分 (3回連続miss) を境界とする。短すぎると一時的なネットラグで OFFLINE 誤判定、
// 長すぎると電源OFF後の反映が遅れるため、現状この値が妥当。

export type DerivedPlayerStatus = 'ONLINE' | 'OFFLINE';

export const ONLINE_THRESHOLD_MS = 3 * 60 * 1000;

export function deriveStatus(lastSeenAt: Date | null): DerivedPlayerStatus {
  if (!lastSeenAt) return 'OFFLINE';
  return Date.now() - lastSeenAt.getTime() < ONLINE_THRESHOLD_MS ? 'ONLINE' : 'OFFLINE';
}

export function formatLastSeen(lastSeenAt: Date | null): string {
  if (!lastSeenAt) return '未接続';
  const ageSec = Math.floor((Date.now() - lastSeenAt.getTime()) / 1000);
  if (ageSec < 60) return `${ageSec}秒前`;
  const ageMin = Math.floor(ageSec / 60);
  if (ageMin < 60) return `${ageMin}分前`;
  const ageHr = Math.floor(ageMin / 60);
  if (ageHr < 24) return `${ageHr}時間前`;
  const ageDay = Math.floor(ageHr / 24);
  return `${ageDay}日前`;
}
