import { notFound } from 'next/navigation';
import Link from 'next/link';
import { requireAdvertiser } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { describeSchedule, parseSchedule } from '@/lib/schedule';
import { getCampaignSpend, formatYen } from '@/lib/stats';
import {
  updateCampaign,
  setCampaignStatus,
  deleteCampaign,
} from '../actions';
import { ScheduleEditor } from './schedule-editor';

const STATUS_LABEL: Record<string, string> = {
  DRAFT: '下書き',
  ACTIVE: '配信中',
  PAUSED: '一時停止',
  ENDED: '終了',
};

export default async function CampaignDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await requireAdvertiser();
  const campaign = await prisma.campaign.findUnique({
    where: { id },
    include: { ads: true },
  });
  if (!campaign || campaign.orgId !== user.orgId) notFound();

  const spend = await getCampaignSpend(campaign.id);
  const dailyPct = campaign.dailyBudgetJpy
    ? Math.min(100, (spend.today / campaign.dailyBudgetJpy) * 100)
    : 0;
  const totalPct = campaign.totalBudgetJpy
    ? Math.min(100, (spend.lifetime / campaign.totalBudgetJpy) * 100)
    : 0;

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <Link href="/advertiser/campaigns" className="text-sm text-neutral-600 hover:underline">
          ← キャンペーン一覧
        </Link>
        <h1 className="mt-2 text-2xl font-bold">{campaign.name}</h1>
        <p className="mt-1 text-sm text-neutral-600">
          状態: <strong>{STATUS_LABEL[campaign.status]}</strong>
          {campaign.pausedReason && (
            <span className="ml-2 text-brand-700">理由: {campaign.pausedReason}</span>
          )}
        </p>
      </div>

      {/* ── 状態切替 ── */}
      <section className="rounded-lg border border-neutral-200 bg-white p-6">
        <h2 className="text-lg font-semibold">配信制御</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          {campaign.status !== 'ACTIVE' && (
            <form action={setCampaignStatus.bind(null, campaign.id, 'ACTIVE')}>
              <button className="rounded-md bg-emerald-600 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-700">
                ▶ 配信開始
              </button>
            </form>
          )}
          {campaign.status === 'ACTIVE' && (
            <form action={setCampaignStatus.bind(null, campaign.id, 'PAUSED')}>
              <button className="rounded-md bg-amber-600 px-3 py-2 text-sm font-medium text-white hover:bg-amber-700">
                ⏸ 一時停止
              </button>
            </form>
          )}
          {campaign.status !== 'ENDED' && (
            <form action={setCampaignStatus.bind(null, campaign.id, 'ENDED')}>
              <button className="rounded-md border border-neutral-300 px-3 py-2 text-sm hover:bg-neutral-50">
                終了
              </button>
            </form>
          )}
          {campaign.status === 'ENDED' && (
            <form action={setCampaignStatus.bind(null, campaign.id, 'DRAFT')}>
              <button className="rounded-md border border-neutral-300 px-3 py-2 text-sm hover:bg-neutral-50">
                下書きに戻す
              </button>
            </form>
          )}
        </div>
      </section>

      {/* ── 予算消化 ── */}
      <section className="rounded-lg border border-neutral-200 bg-white p-6">
        <h2 className="text-lg font-semibold">予算消化 (税抜)</h2>
        <div className="mt-3 space-y-3">
          <BudgetBar
            label="今日"
            spent={spend.today}
            cap={campaign.dailyBudgetJpy}
            pct={dailyPct}
          />
          <BudgetBar
            label="累計"
            spent={spend.lifetime}
            cap={campaign.totalBudgetJpy}
            pct={totalPct}
          />
        </div>
      </section>

      {/* ── 編集 ── */}
      <section className="rounded-lg border border-neutral-200 bg-white p-6">
        <h2 className="text-lg font-semibold">設定</h2>
        <form
          // updatedAt が変われば form 全体を remount し defaultValue を再適用
          key={campaign.updatedAt.toISOString()}
          action={updateCampaign.bind(null, campaign.id)}
          className="mt-4 space-y-4"
        >
          <label className="block">
            <span className="text-sm font-medium">名前</span>
            <input
              name="name"
              required
              defaultValue={campaign.name}
              className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2"
            />
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="text-sm font-medium">開始日</span>
              <input
                type="date"
                name="startDate"
                required
                defaultValue={campaign.startDate.toISOString().slice(0, 10)}
                className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2"
              />
            </label>
            <label className="block">
              <span className="text-sm font-medium">終了日</span>
              <input
                type="date"
                name="endDate"
                required
                defaultValue={campaign.endDate.toISOString().slice(0, 10)}
                className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2"
              />
            </label>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="text-sm font-medium">日次予算 (税抜 JPY)</span>
              <input
                type="number"
                name="dailyBudgetJpy"
                min={0}
                defaultValue={campaign.dailyBudgetJpy ?? ''}
                placeholder="無制限"
                className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2"
              />
            </label>
            <label className="block">
              <span className="text-sm font-medium">累計予算 (税抜 JPY)</span>
              <input
                type="number"
                name="totalBudgetJpy"
                min={0}
                defaultValue={campaign.totalBudgetJpy ?? ''}
                placeholder="無制限"
                className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2"
              />
            </label>
          </div>
          <div>
            <span className="text-sm font-medium">配信スケジュール</span>
            <p className="mb-2 text-xs text-neutral-500">
              現在: <strong>{describeSchedule(parseSchedule(campaign.scheduleJson))}</strong>
            </p>
            <ScheduleEditor initial={parseSchedule(campaign.scheduleJson)} />
          </div>
          <button className="rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">
            保存
          </button>
        </form>
      </section>

      {/* ── 紐付き広告 ── */}
      <section className="rounded-lg border border-neutral-200 bg-white p-6">
        <h2 className="text-lg font-semibold">所属広告 ({campaign.ads.length})</h2>
        {campaign.ads.length === 0 ? (
          <p className="mt-3 text-sm text-neutral-500">
            広告がまだ紐付いていません。広告入稿時にこのキャンペーンを選んでください。
          </p>
        ) : (
          <ul className="mt-3 space-y-1">
            {campaign.ads.map((ad) => (
              <li key={ad.id} className="text-sm">
                <Link
                  href={`/advertiser/ads`}
                  className="text-neutral-700 hover:text-brand-700"
                >
                  {ad.title}
                </Link>{' '}
                <span className="text-xs text-neutral-500">
                  ({ad.mediaType} · {ad.durationSec}秒 · {ad.status})
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-lg border border-brand-200 bg-brand-50 p-6">
        <h2 className="text-lg font-semibold text-brand-900">削除</h2>
        <p className="mt-1 text-sm text-brand-800">
          所属広告は独立広告に戻ります (素材は削除されません)。
        </p>
        <form action={deleteCampaign.bind(null, campaign.id)} className="mt-3">
          <button className="rounded-md bg-brand-700 px-3 py-2 text-sm font-medium text-white hover:bg-brand-800">
            削除する
          </button>
        </form>
      </section>
    </div>
  );
}

function BudgetBar({
  label,
  spent,
  cap,
  pct,
}: {
  label: string;
  spent: number;
  cap: number | null;
  pct: number;
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between text-sm">
        <span className="font-medium">{label}</span>
        <span>
          {formatYen(spent)}
          {cap !== null ? ` / ${formatYen(cap)}` : ' (無制限)'}
        </span>
      </div>
      {cap !== null && (
        <div className="mt-1 h-2 overflow-hidden rounded bg-neutral-100">
          <div
            className={`h-full ${pct >= 100 ? 'bg-brand-700' : pct >= 80 ? 'bg-amber-500' : 'bg-emerald-500'}`}
            style={{ width: `${pct}%` }}
          />
        </div>
      )}
    </div>
  );
}
