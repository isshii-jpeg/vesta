import Link from 'next/link';
import { requireAdvertiser } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { AdUploadForm } from './upload-form';

export default async function NewAdPage() {
  const user = await requireAdvertiser();
  const campaigns = await prisma.campaign.findMany({
    where: { orgId: user.orgId, status: { not: 'ENDED' } },
    select: { id: true, name: true },
    orderBy: { createdAt: 'desc' },
  });

  return (
    <div className="max-w-xl space-y-6">
      <div>
        <Link href="/advertiser/ads" className="text-sm text-neutral-600 hover:underline">
          ← 広告一覧
        </Link>
        <h1 className="mt-2 text-2xl font-bold">広告を入稿</h1>
        <p className="mt-1 text-sm text-neutral-600">
          アップロード後、管理者の審査を経て配信可能になります。
        </p>
      </div>
      <AdUploadForm campaigns={campaigns} />
    </div>
  );
}
