// 運営広告の挿入プールを操作する処理本体 (管理 API / MCP 用)。
//
// 管理画面 (/admin/ad-insertion) のサーバアクションは FormData + redirect 前提なので、
// API から呼べるようにここへ JSON 入出力の形で切り出した。検証・監査ログ・端末への
// 即時反映通知は画面と同じ決まりで行う。

import { z } from 'zod';
import type { PlayerTier, Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { audit } from './audit';
import type { AuthedUser } from './auth';
import { getSetting, writeSetting } from './app-settings';
import { createMediaUploadUrl } from './media-storage';
import { ALLOWED_MIME, inferMediaType } from './ads';
import { enqueueConfigRefreshForPlayers } from './player-refresh';
import { displayLoginName } from './store-login';
import { AdminApiError } from './admin-api-auth';
import {
  AdInsertionRulesSchema,
  decideInsertion,
  describePeriod,
  formatJst,
  insertionPeriodState,
  matchesInsertionTarget,
  parseInsertionOverride,
  type InsertionTargetMode,
} from './ad-insertion';
import { isAdRunning, loadPlayerChainIds } from './player-config';

const TIERS = ['TIER_A', 'TIER_B', 'TIER_C'] as const;
const DELIVERABLE = ['APPROVED', 'SCHEDULED', 'LIVE'] as const;

function fail(status: number, message: string): never {
  throw new AdminApiError(status, message);
}

async function refreshAllPlayers(user: AuthedUser): Promise<number> {
  const players = await prisma.player.findMany({ select: { id: true } });
  return enqueueConfigRefreshForPlayers(
    players.map((p) => p.id),
    user,
  );
}

async function getOpsOrgId(): Promise<string> {
  const ops = await prisma.organization.findFirst({ where: { type: 'ADMIN' } });
  if (!ops) fail(500, 'MatchUp Operations 組織が見つかりません');
  return ops.id;
}

// ── 状態の読み出し ───────────────────────────────────────────

type PlayerRow = {
  id: string;
  name: string;
  location: string | null;
  area: string | null;
  tier: PlayerTier;
  createdById: string | null;
  adInsertionExcluded: boolean;
  adInsertionOverrideJson: Prisma.JsonValue;
};

// 全端末について「チェーン」と「挿入そのものが効くか (除外・全体スイッチ)」をまとめて引く。
async function loadPlayerContext() {
  const [players, rules, contracted, chainsList] = await Promise.all([
    prisma.player.findMany({
      select: {
        id: true,
        name: true,
        location: true,
        area: true,
        tier: true,
        createdById: true,
        adInsertionExcluded: true,
        adInsertionOverrideJson: true,
        editorAssignments: { select: { editorUserId: true } },
      },
      orderBy: { name: 'asc' },
    }),
    getSetting('adInsertion.rules'),
    prisma.user.findMany({ where: { adFreeContract: true }, select: { id: true } }),
    listChains(),
  ]);
  const chainIds = await loadPlayerChainIds(players.map((p) => p.id));
  const contractedIds = new Set(contracted.map((u) => u.id));
  const chainName = new Map(chainsList.map((c) => [c.id, c.name]));
  const now = new Date();
  const rows = players.map((p) => {
    const excludedContract =
      (p.createdById !== null && contractedIds.has(p.createdById)) ||
      p.editorAssignments.some((e) => contractedIds.has(e.editorUserId));
    const decision = decideInsertion(
      rules,
      {
        excludedPlayer: p.adInsertionExcluded,
        excludedContract,
        override: parseInsertionOverride(p.adInsertionOverrideJson),
      },
      now,
    );
    const chains = [...(chainIds.get(p.id) ?? [])];
    return {
      player: p as PlayerRow,
      chains,
      chainNames: chains.map((id) => chainName.get(id) ?? id),
      // 全体スイッチ OFF は「設定上は対象」として数える (スイッチを入れれば出る)
      blockedReason:
        p.adInsertionExcluded
          ? '端末の除外設定'
          : excludedContract
            ? '「自社コンテンツのみ」契約'
            : null,
      decision,
    };
  });
  return { rows, rules };
}

// チェーン = ローカル管理者。名前はログイン ID (合成メールなら ID 部分) と所属組織名。
export async function listChains() {
  const admins = await prisma.user.findMany({
    where: { role: 'LOCAL_ADMIN' },
    select: {
      id: true,
      email: true,
      adFreeContract: true,
      org: { select: { name: true } },
      _count: { select: { createdPlayers: true, childEditors: true } },
    },
    orderBy: { email: 'asc' },
  });
  return admins.map((a) => ({
    id: a.id,
    name: displayLoginName(a.email),
    email: a.email,
    orgName: a.org.name,
    adFreeContract: a.adFreeContract,
    playersCreated: a._count.createdPlayers,
    storeManagers: a._count.childEditors,
  }));
}

type TargetSpec = { tiers: PlayerTier[]; targetMode: InsertionTargetMode; targetAdminIds: string[] };

function targetMatches(
  spec: TargetSpec,
  row: { player: PlayerRow; chains: string[] },
): boolean {
  return (
    (spec.tiers.length === 0 || spec.tiers.includes(row.player.tier)) &&
    matchesInsertionTarget(spec, new Set(row.chains))
  );
}

export async function getInsertionState() {
  const now = new Date();
  const [{ rows, rules }, chains, pool] = await Promise.all([
    loadPlayerContext(),
    listChains(),
    prisma.insertionAd.findMany({
      include: {
        ad: {
          include: { campaign: true, org: { select: { name: true, type: true } } },
        },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }),
  ]);
  const chainName = new Map(chains.map((c) => [c.id, c.name]));
  return {
    nowJst: formatJst(now),
    nowIso: now.toISOString(),
    rules,
    chains: chains.map((c) => ({
      ...c,
      players: rows.filter((r) => r.chains.includes(c.id)).length,
    })),
    playersWithoutChain: rows.filter((r) => r.chains.length === 0).length,
    pool: pool.map((p) => {
      const matched = rows.filter((r) => targetMatches(p, r));
      const period = insertionPeriodState(p, now);
      return {
        insertionAdId: p.id,
        adId: p.adId,
        title: p.ad.title,
        source: p.ad.org.type === 'ADVERTISER' ? p.ad.org.name : '運営',
        mediaType: p.ad.mediaType,
        durationSec: p.ad.durationSec,
        weight: p.weight,
        enabled: p.enabled,
        tiers: p.tiers.length === 0 ? 'ALL' : p.tiers,
        startAt: p.startAt?.toISOString() ?? null,
        endAt: p.endAt?.toISOString() ?? null,
        periodJst: describePeriod(p),
        periodState: period,
        campaignRunning: isAdRunning(p.ad, now),
        targetMode: p.targetMode,
        targetChains: p.targetAdminIds.map((id) => chainName.get(id) ?? `(不明 ${id})`),
        // 対象条件 (ティア + チェーン) に合い、除外にも掛かっていない端末の台数
        reachPlayers: matched.filter((r) => !r.blockedReason).length,
        live: p.enabled && period === 'RUNNING' && isAdRunning(p.ad, now) && rules.enabled,
      };
    }),
  };
}

// 対象指定を試し当てして、どの端末に出るかを返す (保存はしない)。
export async function previewTargets(input: unknown) {
  const spec = TargetSchema.parse(input);
  await validateChainIds(spec.targetAdminIds);
  const { rows, rules } = await loadPlayerContext();
  const included = rows.filter((r) => targetMatches(spec, r));
  const fmt = (r: (typeof rows)[number]) => ({
    id: r.player.id,
    name: r.player.name,
    location: r.player.location,
    tier: r.player.tier,
    chains: r.chainNames,
    ...(r.blockedReason ? { blockedReason: r.blockedReason } : {}),
  });
  return {
    globalSwitchOn: rules.enabled,
    willShow: included.filter((r) => !r.blockedReason).map(fmt),
    blocked: included.filter((r) => r.blockedReason).map(fmt),
    notTargeted: rows.length - included.length,
  };
}

// ── 入力スキーマ ─────────────────────────────────────────────

const IsoDate = z
  .string()
  .datetime({ offset: true })
  .transform((s) => new Date(s));

const TargetSchema = z.object({
  // 空 or 省略 = 全ティア
  tiers: z.array(z.enum(TIERS)).default([]),
  targetMode: z.enum(['ALL', 'INCLUDE', 'EXCLUDE']).default('ALL'),
  targetAdminIds: z.array(z.string().min(1)).max(100).default([]),
});

const PlacementSchema = z.object({
  weight: z.number().int().min(1).max(10),
  enabled: z.boolean(),
  tiers: z.array(z.enum(TIERS)),
  targetMode: z.enum(['ALL', 'INCLUDE', 'EXCLUDE']),
  targetAdminIds: z.array(z.string().min(1)).max(100),
  startAt: IsoDate.nullable(),
  endAt: IsoDate.nullable(),
});

const CreateSchema = PlacementSchema.partial().extend({
  // どちらか一方: 新規アップロード済みの objectPath / 既存の広告 adId
  objectPath: z.string().min(1).optional(),
  adId: z.string().min(1).optional(),
  title: z.string().min(1).max(200).optional(),
  mimeType: z.string().optional(),
  durationSec: z.number().int().min(1).max(600).optional(),
});

async function validateChainIds(ids: string[]) {
  if (ids.length === 0) return;
  const found = await prisma.user.findMany({
    where: { id: { in: ids }, role: 'LOCAL_ADMIN' },
    select: { id: true },
  });
  const ok = new Set(found.map((u) => u.id));
  const bad = ids.filter((id) => !ok.has(id));
  if (bad.length) fail(400, `チェーン (ローカル管理者) が見つかりません: ${bad.join(', ')}`);
}

function checkPlacement(p: {
  targetMode: InsertionTargetMode;
  targetAdminIds: string[];
  startAt: Date | null;
  endAt: Date | null;
}) {
  if (p.targetMode !== 'ALL' && p.targetAdminIds.length === 0) {
    fail(400, 'targetMode が INCLUDE / EXCLUDE のときは targetAdminIds を 1 つ以上指定してください');
  }
  if (p.startAt && p.endAt && p.startAt >= p.endAt) fail(400, '終了日時が開始日時より前です');
}

function normalizeTiers(tiers: PlayerTier[]): PlayerTier[] {
  // 全ティア指定は空配列で持つ (画面側の保存と同じ表現)
  return tiers.length === TIERS.length ? [] : [...new Set(tiers)];
}

// ── 書き込み ────────────────────────────────────────────────

export async function prepareInsertionUpload(input: unknown) {
  const { fileName, mimeType, sizeBytes } = z
    .object({
      fileName: z.string().min(1).max(255),
      mimeType: z.string(),
      sizeBytes: z.number().int().nonnegative().max(200 * 1024 * 1024),
    })
    .parse(input);
  if (!ALLOWED_MIME.includes(mimeType as (typeof ALLOWED_MIME)[number])) {
    fail(400, '対応していないファイル形式です (mp4/webm/png/jpeg/webp のみ)');
  }
  const opsOrgId = await getOpsOrgId();
  const safeName = fileName.replace(/[^\w.\-]+/g, '_');
  const objectPath = `${opsOrgId}/${Date.now()}_${safeName}`;
  void sizeBytes;
  try {
    const up = await createMediaUploadUrl(objectPath);
    return { objectPath: up.path, signedUrl: up.signedUrl };
  } catch (e) {
    fail(500, e instanceof Error ? e.message : String(e));
  }
}

export async function createInsertion(input: unknown, user: AuthedUser) {
  const d = CreateSchema.parse(input);
  if (!!d.objectPath === !!d.adId) fail(400, 'objectPath と adId のどちらか一方を指定してください');

  const placement = {
    weight: d.weight ?? 1,
    enabled: d.enabled ?? true,
    tiers: normalizeTiers(d.tiers ?? []),
    targetMode: d.targetMode ?? 'ALL',
    targetAdminIds: d.targetMode && d.targetMode !== 'ALL' ? (d.targetAdminIds ?? []) : [],
    startAt: d.startAt ?? null,
    endAt: d.endAt ?? null,
  };
  checkPlacement(placement);
  await validateChainIds(placement.targetAdminIds);

  let adId: string;
  let title: string;
  if (d.objectPath) {
    if (!d.title || !d.mimeType || !d.durationSec) {
      fail(400, '新規アップロードには title / mimeType / durationSec が必要です');
    }
    const opsOrgId = await getOpsOrgId();
    if (!d.objectPath.startsWith(`${opsOrgId}/`)) fail(400, '不正な object path です');
    const ad = await prisma.ad.create({
      data: {
        orgId: opsOrgId,
        title: d.title,
        mediaUrl: d.objectPath,
        mediaType: inferMediaType(d.mimeType),
        durationSec: d.durationSec,
        status: 'APPROVED',
        reviewedById: user.id,
        reviewedAt: new Date(),
        createdById: user.id,
      },
    });
    adId = ad.id;
    title = ad.title;
  } else {
    // 既存素材をプールに入れる。画面と同じく運営 / 広告主の承認済み素材だけ。
    const ad = await prisma.ad.findUnique({
      where: { id: d.adId! },
      select: {
        id: true,
        title: true,
        status: true,
        org: { select: { type: true } },
        createdBy: { select: { role: true } },
        insertionAd: { select: { id: true } },
      },
    });
    if (!ad) fail(404, '広告が見つかりません');
    if (ad.insertionAd) fail(409, `すでに挿入プールに入っています (insertionAdId: ${ad.insertionAd.id})`);
    if (ad.createdBy?.role !== 'ADMIN' && ad.org.type !== 'ADVERTISER') {
      fail(400, 'ローカル管理者・店舗管理者の素材は挿入プールに入れられません');
    }
    if (!(DELIVERABLE as readonly string[]).includes(ad.status)) {
      fail(400, '承認済みの広告だけを追加できます');
    }
    adId = ad.id;
    title = ad.title;
  }

  const row = await prisma.insertionAd.create({ data: { adId, ...placement } });
  await audit({
    user,
    action: 'AD_INSERTION_CHANGED',
    targetKind: 'ad',
    targetId: adId,
    meta: { op: 'pool_add', via: 'admin-api', title, ...placement },
  });
  const refreshed = await refreshAllPlayers(user);
  return { insertionAdId: row.id, adId, title, refreshedPlayers: refreshed };
}

export async function updateInsertion(insertionAdId: string, input: unknown, user: AuthedUser) {
  const d = PlacementSchema.partial().parse(input);
  const before = await prisma.insertionAd.findUnique({
    where: { id: insertionAdId },
    include: { ad: { select: { title: true } } },
  });
  if (!before) fail(404, '挿入広告が見つかりません');

  const nextMode = d.targetMode ?? before.targetMode;
  const after = {
    weight: d.weight ?? before.weight,
    enabled: d.enabled ?? before.enabled,
    tiers: d.tiers ? normalizeTiers(d.tiers) : before.tiers,
    targetMode: nextMode,
    targetAdminIds: nextMode === 'ALL' ? [] : (d.targetAdminIds ?? before.targetAdminIds),
    startAt: d.startAt !== undefined ? d.startAt : before.startAt,
    endAt: d.endAt !== undefined ? d.endAt : before.endAt,
  };
  checkPlacement(after);
  await validateChainIds(after.targetAdminIds);

  await prisma.insertionAd.update({ where: { id: insertionAdId }, data: after });
  await audit({
    user,
    action: 'AD_INSERTION_CHANGED',
    targetKind: 'ad',
    targetId: before.adId,
    meta: {
      op: 'pool_update',
      via: 'admin-api',
      before: {
        weight: before.weight,
        enabled: before.enabled,
        tiers: before.tiers,
        targetMode: before.targetMode,
        targetAdminIds: before.targetAdminIds,
        startAt: before.startAt,
        endAt: before.endAt,
      },
      after,
    },
  });
  const refreshed = await refreshAllPlayers(user);
  return { insertionAdId, title: before.ad.title, ...after, refreshedPlayers: refreshed };
}

export async function removeInsertion(insertionAdId: string, user: AuthedUser) {
  const row = await prisma.insertionAd.findUnique({
    where: { id: insertionAdId },
    select: { adId: true, ad: { select: { title: true } } },
  });
  if (!row) fail(404, '挿入広告が見つかりません');
  await prisma.insertionAd.delete({ where: { id: insertionAdId } });
  await audit({
    user,
    action: 'AD_INSERTION_CHANGED',
    targetKind: 'ad',
    targetId: row.adId,
    meta: { op: 'pool_remove', via: 'admin-api', title: row.ad.title },
  });
  const refreshed = await refreshAllPlayers(user);
  return { removed: insertionAdId, title: row.ad.title, refreshedPlayers: refreshed };
}

export async function updateRules(input: unknown, user: AuthedUser) {
  const before = await getSetting('adInsertion.rules');
  const patch = z.object({}).passthrough().parse(input) as { midRoll?: object };
  const merged = AdInsertionRulesSchema.parse({
    ...before,
    ...patch,
    // midRoll は項目ごとに上書きする (一部だけ指定されても残りを既定値に戻さない)
    midRoll: { ...before.midRoll, ...(patch.midRoll ?? {}) },
  });
  if (merged.timeBands.some((b) => b.fromHour === b.toHour)) {
    fail(400, '時間帯ルールの開始と終了が同じ行があります');
  }
  await writeSetting('adInsertion.rules', merged, user);
  await audit({
    user,
    action: 'AD_INSERTION_CHANGED',
    targetKind: 'appSetting',
    targetId: 'adInsertion.rules',
    meta: { op: 'rules', via: 'admin-api', before, after: merged },
  });
  const refreshed = await refreshAllPlayers(user);
  return { rules: merged, refreshedPlayers: refreshed };
}
