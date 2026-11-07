'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireGlobalAdmin, type AuthedUser } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { audit } from '@/lib/audit';
import { getSetting, writeSetting } from '@/lib/app-settings';
import {
  AdInsertionRulesSchema,
  parseJstInputValue,
  type InsertionBand,
} from '@/lib/ad-insertion';
import { enqueueConfigRefreshForPlayers } from '@/lib/player-refresh';
import { displayLoginName } from '@/lib/store-login';
import type { PlayerTier } from '@prisma/client';

const PAGE = '/admin/ad-insertion';

function back(qs: Record<string, string>): never {
  redirect(`${PAGE}?${new URLSearchParams(qs).toString()}`);
}

// 挿入設定はどの端末の配信内容にも効きうるので、変更したら全端末に config 再取得を積む
// (除外されている端末は同じ内容を取り直すだけ)。
async function refreshAllPlayers(user: AuthedUser): Promise<number> {
  const players = await prisma.player.findMany({ select: { id: true } });
  return enqueueConfigRefreshForPlayers(
    players.map((p) => p.id),
    user,
  );
}

function intField(formData: FormData, name: string): number | null {
  const raw = formData.get(name);
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isInteger(n) ? n : NaN;
}

// 全体スイッチ・基本頻度・時間帯ルールをまとめて保存する。
export async function saveInsertionRules(formData: FormData) {
  const user = await requireGlobalAdmin();

  // 時間帯ルールは band_from_<i> が空の行を「未使用」として読み飛ばす
  const rowCount = intField(formData, 'bandRows') ?? 0;
  const timeBands: InsertionBand[] = [];
  for (let i = 0; i < rowCount; i++) {
    const fromHour = intField(formData, `band_from_${i}`);
    if (fromHour === null) continue;
    timeBands.push({
      fromHour,
      toHour: intField(formData, `band_to_${i}`) ?? NaN,
      everyN: formData.get(`band_off_${i}`) === 'on' ? 0 : (intField(formData, `band_every_${i}`) ?? NaN),
      adsPerBreak: intField(formData, `band_ads_${i}`) ?? 1,
    });
  }

  const parsed = AdInsertionRulesSchema.safeParse({
    enabled: formData.get('enabled') === 'on',
    everyN: intField(formData, 'everyN') ?? NaN,
    adsPerBreak: intField(formData, 'adsPerBreak') ?? NaN,
    timeBands,
  });
  if (!parsed.success) {
    back({ error: '入力内容を確認してください (本数は 1〜50、1 回あたりの広告は 1〜5 本)' });
  }
  if (parsed.data.timeBands.some((b) => b.fromHour === b.toHour)) {
    back({ error: '時間帯ルールの開始と終了が同じ行があります' });
  }

  const before = await getSetting('adInsertion.rules');
  await writeSetting('adInsertion.rules', parsed.data, user);
  await audit({
    user,
    action: 'AD_INSERTION_CHANGED',
    targetKind: 'appSetting',
    targetId: 'adInsertion.rules',
    meta: { op: 'rules', before, after: parsed.data },
  });
  const refreshed = await refreshAllPlayers(user);

  revalidatePath(PAGE);
  back({ info: `頻度ルールを保存しました (${refreshed} 台に即時反映を通知)` });
}

const TIERS = ['TIER_A', 'TIER_B', 'TIER_C'] as const;

// 重み / 有効 / ティア / 掲載期間 (日本時間) / チェーン指定。
// MCP (lib/insertion-admin.ts) と同じ項目を画面からも編集できるようにしてある。
function readPoolFields(formData: FormData) {
  const dt = (name: string) => {
    const raw = String(formData.get(name) ?? '').trim();
    return raw === '' ? null : (parseJstInputValue(raw) ?? 'invalid');
  };
  const parsed = z
    .object({
      weight: z.coerce.number().int().min(1).max(10),
      enabled: z.boolean(),
      tiers: z.array(z.enum(TIERS)),
      startAt: z.date().nullable(),
      endAt: z.date().nullable(),
      targetMode: z.enum(['ALL', 'INCLUDE', 'EXCLUDE']),
      targetAdminIds: z.array(z.string().min(1)),
    })
    .safeParse({
      weight: formData.get('weight') || 1,
      enabled: formData.get('enabled') === 'on',
      tiers: TIERS.filter((t) => formData.get(`tier_${t}`) === 'on'),
      startAt: dt('startAt'),
      endAt: dt('endAt'),
      targetMode: formData.get('targetMode') || 'ALL',
      targetAdminIds: formData.getAll('targetAdminId').map(String),
    });
  if (!parsed.success) return parsed;
  const d = parsed.data;
  if (d.startAt && d.endAt && d.startAt >= d.endAt) {
    back({ error: '掲載終了が掲載開始より前になっています' });
  }
  if (d.targetMode !== 'ALL' && d.targetAdminIds.length === 0) {
    back({ error: 'チェーンを「だけ」「以外」で指定するときは、チェーンを 1 つ以上選んでください' });
  }
  return { success: true as const, data: { ...d, targetAdminIds: d.targetMode === 'ALL' ? [] : d.targetAdminIds } };
}

function placementData(f: NonNullable<ReturnType<typeof readPoolFields>['data']>) {
  return {
    startAt: f.startAt,
    endAt: f.endAt,
    targetMode: f.targetMode,
    targetAdminIds: f.targetAdminIds,
  };
}

// 広告を挿入プールに追加する。
// 対象は「運営 (グローバル管理者) がアップした素材」と「広告主が入稿した素材」だけ。
// ローカル管理者・店舗管理者の素材を他スクールの画面に流してしまわないよう、ここでも弾く。
export async function addInsertionAd(formData: FormData) {
  const user = await requireGlobalAdmin();
  const adId = formData.get('adId');
  if (typeof adId !== 'string' || adId === '') back({ error: '広告を選択してください' });
  const fields = readPoolFields(formData);
  if (!fields.success) back({ error: '重み (1〜10) と掲載期間の入力を確認してください' });
  if (fields.data.tiers.length === 0) back({ error: '対象ティアを 1 つ以上選んでください' });

  const ad = await prisma.ad.findUnique({
    where: { id: adId },
    select: {
      title: true,
      status: true,
      org: { select: { type: true } },
      createdBy: { select: { role: true } },
      insertionAd: { select: { id: true } },
    },
  });
  if (!ad) back({ error: '広告が見つかりません' });
  if (ad.insertionAd) back({ error: 'すでに挿入プールに入っています' });
  const fromOps = ad.createdBy?.role === 'ADMIN';
  const fromAdvertiser = ad.org.type === 'ADVERTISER';
  if (!fromOps && !fromAdvertiser) {
    back({ error: 'ローカル管理者・店舗管理者の素材は挿入プールに入れられません' });
  }
  if (!['APPROVED', 'SCHEDULED', 'LIVE'].includes(ad.status)) {
    back({ error: '承認済みの広告だけを追加できます' });
  }

  const tiers: PlayerTier[] = fields.data.tiers.length === TIERS.length ? [] : fields.data.tiers;
  await prisma.insertionAd.create({
    data: {
      adId,
      weight: fields.data.weight,
      enabled: fields.data.enabled,
      tiers,
      ...placementData(fields.data),
    },
  });
  await audit({
    user,
    action: 'AD_INSERTION_CHANGED',
    targetKind: 'ad',
    targetId: adId,
    meta: { op: 'pool_add', title: ad.title, weight: fields.data.weight, tiers, ...placementData(fields.data) },
  });
  await refreshAllPlayers(user);
  revalidatePath(PAGE);
  back({ info: `「${ad.title}」を挿入プールに追加しました` });
}

export async function updateInsertionAd(insertionAdId: string, formData: FormData) {
  const user = await requireGlobalAdmin();
  const fields = readPoolFields(formData);
  if (!fields.success) back({ error: '重み (1〜10) と掲載期間の入力を確認してください' });
  if (fields.data.tiers.length === 0) back({ error: '対象ティアを 1 つ以上選んでください' });

  const before = await prisma.insertionAd.findUnique({
    where: { id: insertionAdId },
    select: {
      adId: true,
      weight: true,
      enabled: true,
      tiers: true,
      startAt: true,
      endAt: true,
      targetMode: true,
      targetAdminIds: true,
    },
  });
  if (!before) back({ error: '対象が見つかりません' });

  const tiers: PlayerTier[] = fields.data.tiers.length === TIERS.length ? [] : fields.data.tiers;
  const after = {
    weight: fields.data.weight,
    enabled: fields.data.enabled,
    tiers,
    ...placementData(fields.data),
  };
  await prisma.insertionAd.update({ where: { id: insertionAdId }, data: after });
  await audit({
    user,
    action: 'AD_INSERTION_CHANGED',
    targetKind: 'ad',
    targetId: before.adId,
    meta: { op: 'pool_update', before, after },
  });
  await refreshAllPlayers(user);
  revalidatePath(PAGE);
  back({ info: '挿入広告の設定を更新しました' });
}

export async function removeInsertionAd(insertionAdId: string) {
  const user = await requireGlobalAdmin();
  const row = await prisma.insertionAd.findUnique({
    where: { id: insertionAdId },
    select: { adId: true, ad: { select: { title: true } } },
  });
  if (!row) back({ error: '対象が見つかりません' });

  await prisma.insertionAd.delete({ where: { id: insertionAdId } });
  await audit({
    user,
    action: 'AD_INSERTION_CHANGED',
    targetKind: 'ad',
    targetId: row.adId,
    meta: { op: 'pool_remove', title: row.ad.title },
  });
  await refreshAllPlayers(user);
  revalidatePath(PAGE);
  back({ info: `「${row.ad.title}」を挿入プールから外しました` });
}

// ローカル管理者 / 店舗管理者の「自社コンテンツのみ」契約フラグを切り替える。
// ON にすると、その人が担当する端末 (今後追加される端末も含む) には広告を挿入しない。
export async function setAdFreeContract(userId: string, formData: FormData) {
  const user = await requireGlobalAdmin();
  const next = formData.get('adFreeContract') === 'on';

  const target = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, role: true, adFreeContract: true },
  });
  if (!target || (target.role !== 'LOCAL_ADMIN' && target.role !== 'EDITOR')) {
    back({ error: '対象の管理者が見つかりません' });
  }
  if (target.adFreeContract === next) back({ info: '変更はありません' });

  await prisma.user.update({ where: { id: userId }, data: { adFreeContract: next } });
  await audit({
    user,
    action: 'AD_INSERTION_CHANGED',
    targetKind: 'user',
    targetId: userId,
    meta: { op: 'contract', email: target.email, before: target.adFreeContract, after: next },
  });

  // ローカル管理者は作成/担当した端末、店舗管理者は割り当てられた端末
  const owned = await prisma.player.findMany({
    where:
      target.role === 'EDITOR'
        ? { editorAssignments: { some: { editorUserId: userId } } }
        : { createdById: userId },
    select: { id: true },
  });
  await enqueueConfigRefreshForPlayers(
    owned.map((p) => p.id),
    user,
  );
  revalidatePath(PAGE);
  back({
    info: next
      ? `${displayLoginName(target.email)} を「自社コンテンツのみ」契約にしました (担当端末 ${owned.length} 台を挿入対象から除外)`
      : `${displayLoginName(target.email)} の「自社コンテンツのみ」契約を解除しました (担当端末 ${owned.length} 台が挿入対象)`,
  });
}
