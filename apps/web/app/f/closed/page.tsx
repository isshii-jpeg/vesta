// QR が無効・見つからないときの行き先
import type { Metadata } from 'next';
import { LeadPublicShell } from '../shell';

export const metadata: Metadata = { title: 'MatchUp', robots: 'noindex, nofollow' };

export default function LeadClosedPage() {
  return (
    <LeadPublicShell title="受付を終了しました">
      <p className="text-neutral-700">
        この QR コードの受付は終了しているか、URL が正しくありません。お手数ですが、掲示物の最新の QR コードからお試しください。
      </p>
    </LeadPublicShell>
  );
}
