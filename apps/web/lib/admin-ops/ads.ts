// 広告主入稿の審査 / ルールセット (動的配信) / 広告主アカウント / 「自社コンテンツのみ」契約。
//
// 処理本体は ./ads-core.ts にあり、管理画面のサーバアクションと共有している。
// ここでは API 向けの入力定義と、画面では UI が前提にしていた存在チェック等を足すだけ。

import { z } from 'zod';
import type { AdStatus } from '@prisma/client';
import { prisma } from '../prisma';
import { createAdminClient } from '../supabase/admin';
import { STATUS_LABEL } from '../ads';
import { formatJst } from '../ad-insertion';
import { generateRandomPassword } from '../password-gen';
import { defineOp, type AdminOp } from './define';
import {
  AdminFlowError,
  approveAdCore,
  attachAdToRulesetCore,
  cancelInviteCore,
  createAdvertiserDirectCore,
  createRulesetCore,
  deleteRulesetCore,
  detachAdFromRulesetCore,
  inviteAdvertiserCore,
  rejectAdCore,
  resendInviteCore,
  setAdFreeContractCore,
  updateDslCore,
} from './ads-core';

const AD_STATUSES = Object.keys(STATUS_LABEL) as [AdStatus, ...AdStatus[]];

async function signedMediaUrl(path: string): Promise<string | null> {
  const supabase = createAdminClient();
  const { data, error } = await supabase.storage.from('ads').createSignedUrl(path, 60 * 10);
  if (error) return null;
  return data.signedUrl;
}

async function mustFindAd(adId: string) {
  const ad = await prisma.ad.findUnique({
    where: { id: adId },
    select: { id: true, title: true, status: true, createdById: true },
  });
  if (!ad) throw new Error(`広告が見つかりません: ${adId}`);
  return ad;
}

async function mustFindRuleset(rulesetId: string) {
  const r = await prisma.ruleset.findUnique({ where: { id: rulesetId }, select: { id: true, name: true } });
  if (!r) throw new Error(`ルールセットが見つかりません: ${rulesetId}`);
  return r;
}

// ─────────────────────────────────────────────────────────────
// 広告審査
// ─────────────────────────────────────────────────────────────

const adsListReview = defineOp({
  name: 'ads_list_review',
  title: '広告主入稿の審査一覧',
  description:
    '広告主が入稿した広告を、状態・広告主組織・タイトル・種類・尺・入稿日時・差戻し理由つきで返す (管理画面「広告審査」と同じ)。' +
    '既定は審査待ち (PENDING) だけ。承認/差戻しの前にまずこれで対象 id を確認する。',
  scope: 'read',
  input: z.object({
    statuses: z
      .array(z.enum(AD_STATUSES))
      .optional()
      .describe('絞り込む状態。既定 ["PENDING"] (審査待ち)。審査画面の全件は ["PENDING","APPROVED","REJECTED"]'),
    includeAdminUploads: z
      .boolean()
      .optional()
      .describe('true なら管理者がアップロードした素材も含める (既定 false = 広告主入稿のみ)'),
    withPreviewUrl: z
      .boolean()
      .optional()
      .describe('true なら素材のプレビュー用署名付き URL (10 分有効) を付ける'),
    limit: z.number().int().min(1).max(200).optional().describe('最大件数 (既定 50)'),
  }),
  run: async (input) => {
    const statuses = input.statuses?.length ? input.statuses : (['PENDING'] as AdStatus[]);
    const ads = await prisma.ad.findMany({
      where: {
        status: { in: statuses },
        ...(input.includeAdminUploads ? {} : { createdById: null }),
      },
      include: { org: { select: { id: true, name: true, type: true } } },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      take: input.limit ?? 50,
    });
    const rows = await Promise.all(
      ads.map(async (ad) => ({
        id: ad.id,
        title: ad.title,
        status: ad.status,
        statusLabel: STATUS_LABEL[ad.status],
        advertiser: { orgId: ad.org.id, name: ad.org.name },
        source: ad.createdById ? 'admin_upload' : 'advertiser',
        mediaType: ad.mediaType,
        durationSec: ad.durationSec,
        mediaPath: ad.mediaUrl,
        previewUrl: input.withPreviewUrl ? await signedMediaUrl(ad.mediaUrl) : undefined,
        submittedAt: formatJst(ad.createdAt),
        reviewedAt: ad.reviewedAt ? formatJst(ad.reviewedAt) : null,
        rejectionReason: ad.rejectionReason,
      })),
    );
    return { statuses, count: rows.length, ads: rows, adminUrl: '/admin/ads' };
  },
});

const adsApprove = defineOp({
  name: 'ads_approve',
  title: '広告を承認',
  description:
    '広告主入稿の広告を承認 (APPROVED) にする。差戻し理由は消える。承認するとルールセットに追加できるようになる。',
  scope: 'write',
  input: z.object({ adId: z.string().min(1).describe('広告 id (ads_list_review の ads[].id)') }),
  run: async (input, user) => {
    const before = await mustFindAd(input.adId);
    const ad = await approveAdCore(user, input.adId);
    return { ...ad, previousStatus: before.status };
  },
});

const adsReject = defineOp({
  name: 'ads_reject',
  title: '広告を差戻し',
  description: '広告主入稿の広告を差戻し (REJECTED) にする。理由は広告主の画面に表示される。',
  scope: 'write',
  input: z.object({
    adId: z.string().min(1).describe('広告 id (ads_list_review の ads[].id)'),
    reason: z
      .string()
      .min(1)
      .max(500)
      .describe('差戻し理由 (広告主に表示される。例: 解像度が要件を満たしていません)'),
  }),
  run: async (input, user) => {
    const before = await mustFindAd(input.adId);
    const ad = await rejectAdCore(user, input);
    return { ...ad, previousStatus: before.status };
  },
});

// ─────────────────────────────────────────────────────────────
// ルールセット
// ─────────────────────────────────────────────────────────────

const DSL_HELP =
  'DSL は JSON。最上位は { "type": ... }。type: always / never / and / or / not / time_between / day_of_week / age_in / gender_is / attention_at_least。' +
  '例: {"type":"and","rules":[{"type":"time_between","fromHour":18,"toHour":22},{"type":"gender_is","gender":"FEMALE"}]}';

const rulesetsList = defineOp({
  name: 'rulesets_list',
  title: 'ルールセットの一覧',
  description:
    'ルールセット (DYNAMIC モードの端末がどの広告を選ぶかのルール) の一覧。候補広告数・割り当て端末数つき。',
  scope: 'read',
  input: z.object({}),
  run: async () => {
    const rulesets = await prisma.ruleset.findMany({
      include: { _count: { select: { rulesetAds: true, players: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return {
      rulesets: rulesets.map((r) => ({
        id: r.id,
        name: r.name,
        adCount: r._count.rulesetAds,
        playerCount: r._count.players,
        createdAt: formatJst(r.createdAt),
        updatedAt: formatJst(r.updatedAt),
        adminUrl: `/admin/rulesets/${r.id}`,
      })),
    };
  },
});

const rulesetsGet = defineOp({
  name: 'rulesets_get',
  title: 'ルールセットの詳細',
  description:
    'ルールセットの DSL、候補広告 (優先度順)、割り当て端末、追加できる承認済み広告を返す。' + DSL_HELP,
  scope: 'read',
  input: z.object({ rulesetId: z.string().min(1).describe('ルールセット id (rulesets_list の id)') }),
  run: async (input) => {
    const ruleset = await prisma.ruleset.findUnique({
      where: { id: input.rulesetId },
      include: {
        rulesetAds: {
          include: { ad: { include: { org: { select: { name: true } } } } },
          orderBy: { priority: 'desc' },
        },
        players: { select: { id: true, name: true, mode: true } },
      },
    });
    if (!ruleset) throw new Error(`ルールセットが見つかりません: ${input.rulesetId}`);
    const used = ruleset.rulesetAds.map((r) => r.adId);
    const available = await prisma.ad.findMany({
      where: { status: 'APPROVED', NOT: { id: { in: used } } },
      include: { org: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
    });
    const adRow = (a: (typeof available)[number]) => ({
      adId: a.id,
      title: a.title,
      advertiser: a.org.name,
      mediaType: a.mediaType,
      durationSec: a.durationSec,
      status: a.status,
    });
    return {
      id: ruleset.id,
      name: ruleset.name,
      dsl: ruleset.dslJson,
      updatedAt: formatJst(ruleset.updatedAt),
      ads: ruleset.rulesetAds.map((ra) => ({ priority: ra.priority, ...adRow(ra.ad) })),
      players: ruleset.players,
      attachableAds: available.map(adRow),
      adminUrl: `/admin/rulesets/${ruleset.id}`,
    };
  },
});

const rulesetsCreate = defineOp({
  name: 'rulesets_create',
  title: 'ルールセットを作成',
  description: '空のルールセットを作る (DSL は {"type":"always"})。続けて rulesets_update_dsl / rulesets_attach_ad で中身を入れる。',
  scope: 'write',
  input: z.object({ name: z.string().min(1).max(100).describe('ルールセット名') }),
  run: async (input, user) => {
    const r = await createRulesetCore(user, input);
    return { ...r, adminUrl: `/admin/rulesets/${r.id}` };
  },
});

const rulesetsDelete = defineOp({
  name: 'rulesets_delete',
  title: 'ルールセットを削除',
  description: 'ルールセットを削除する。割り当てていた端末はルールセットなしになる。元に戻せない。',
  scope: 'write',
  destructive: true,
  input: z.object({ rulesetId: z.string().min(1).describe('ルールセット id') }),
  run: async (input, user) => {
    const r = await mustFindRuleset(input.rulesetId);
    const res = await deleteRulesetCore(user, input.rulesetId);
    return { deleted: r.id, name: r.name, ...res };
  },
});

const rulesetsUpdateDsl = defineOp({
  name: 'rulesets_update_dsl',
  title: 'ルールセットの DSL を更新',
  description: 'ルールセットの DSL を丸ごと置き換える。' + DSL_HELP,
  scope: 'write',
  input: z.object({
    rulesetId: z.string().min(1).describe('ルールセット id'),
    dsl: z
      .union([z.string(), z.record(z.unknown())])
      .describe('新しい DSL。JSON オブジェクトか、その JSON 文字列'),
  }),
  run: async (input, user) => {
    await mustFindRuleset(input.rulesetId);
    const text = typeof input.dsl === 'string' ? input.dsl : JSON.stringify(input.dsl);
    const dsl = await updateDslCore(user, input.rulesetId, text);
    return { rulesetId: input.rulesetId, dsl };
  },
});

const rulesetsAttachAd = defineOp({
  name: 'rulesets_attach_ad',
  title: 'ルールセットに広告を追加',
  description:
    'ルールセットの候補に承認済み広告を追加する。追加できる広告は rulesets_get の attachableAds。',
  scope: 'write',
  input: z.object({
    rulesetId: z.string().min(1).describe('ルールセット id'),
    adId: z.string().min(1).describe('承認済み広告の id'),
    priority: z.number().int().min(0).max(1000).optional().describe('優先度 0〜1000 (大きいほど優先、既定 0)'),
  }),
  run: async (input, user) => {
    await mustFindRuleset(input.rulesetId);
    const ad = await mustFindAd(input.adId);
    // 画面では承認済み・未追加の広告しか選べない
    if (ad.status !== 'APPROVED') {
      throw new Error(`承認済みの広告だけ追加できます (現在: ${STATUS_LABEL[ad.status]})`);
    }
    const dup = await prisma.rulesetAd.findUnique({
      where: { rulesetId_adId: { rulesetId: input.rulesetId, adId: input.adId } },
    });
    if (dup) throw new Error('この広告は既にルールセットに入っています');
    const priority = input.priority ?? 0;
    await attachAdToRulesetCore(user, { rulesetId: input.rulesetId, adId: input.adId, priority });
    return { rulesetId: input.rulesetId, adId: input.adId, title: ad.title, priority };
  },
});

const rulesetsDetachAd = defineOp({
  name: 'rulesets_detach_ad',
  title: 'ルールセットから広告を外す',
  description: 'ルールセットの候補から広告を外す (広告自体は消えない)。',
  scope: 'write',
  input: z.object({
    rulesetId: z.string().min(1).describe('ルールセット id'),
    adId: z.string().min(1).describe('外す広告の id'),
  }),
  run: async (input, user) => {
    const row = await prisma.rulesetAd.findUnique({
      where: { rulesetId_adId: { rulesetId: input.rulesetId, adId: input.adId } },
    });
    if (!row) throw new Error('この広告はルールセットに入っていません');
    await detachAdFromRulesetCore(user, input);
    return { rulesetId: input.rulesetId, removedAdId: input.adId };
  },
});

// ─────────────────────────────────────────────────────────────
// 広告主
// ─────────────────────────────────────────────────────────────

const advertisersList = defineOp({
  name: 'advertisers_list',
  title: '広告主の一覧',
  description: '広告主組織 (所属ユーザー・広告数つき) と、未承諾の招待を返す。招待の再送/キャンセルはここの invites[].id を使う。',
  scope: 'read',
  input: z.object({
    includeExpiredInvites: z
      .boolean()
      .optional()
      .describe('true なら期限切れの未承諾招待も含める (既定 false = 画面と同じく有効なものだけ)'),
  }),
  run: async (input) => {
    const now = new Date();
    const [orgs, invites] = await Promise.all([
      prisma.organization.findMany({
        where: { type: 'ADVERTISER' },
        include: {
          users: { select: { id: true, email: true, role: true, createdAt: true } },
          _count: { select: { ads: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.invite.findMany({
        where: {
          acceptedAt: null,
          ...(input.includeExpiredInvites ? {} : { expiresAt: { gt: now } }),
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    const orgName = new Map(orgs.map((o) => [o.id, o.name]));
    return {
      advertisers: orgs.map((o) => ({
        orgId: o.id,
        name: o.name,
        adCount: o._count.ads,
        createdAt: formatJst(o.createdAt),
        users: o.users.map((u) => ({
          id: u.id,
          email: u.email,
          role: u.role,
          createdAt: formatJst(u.createdAt),
        })),
      })),
      invites: invites.map((i) => ({
        id: i.id,
        email: i.email,
        orgId: i.orgId,
        orgName: orgName.get(i.orgId) ?? null,
        role: i.role,
        sentAt: formatJst(i.createdAt),
        expiresAt: formatJst(i.expiresAt),
        expired: i.expiresAt <= now,
      })),
      adminUrl: '/admin/advertisers',
    };
  },
});

const advertisersInvite = defineOp({
  name: 'advertisers_invite',
  title: '広告主を招待',
  description:
    '広告主組織を新規作成し、招待メール (期限 7 日) を送る。相手はメールのリンクからパスワードを設定する。' +
    'Supabase のメール送信レート制限 (無料枠は 2 通/時) に当たることがある。',
  scope: 'write',
  input: z.object({
    email: z.string().email().describe('招待するメールアドレス'),
    orgName: z.string().min(1).max(200).describe('広告主の組織名'),
  }),
  run: async (input, user) => {
    try {
      return await inviteAdvertiserCore(user, input);
    } catch (e) {
      if (e instanceof AdminFlowError) {
        throw new Error(
          `${e.message} (組織と招待レコードは作成済み。advertisers_list の invites から advertisers_resend_invite で再送できる)`,
        );
      }
      throw e;
    }
  },
});

const advertisersCreateDirect = defineOp({
  name: 'advertisers_create_direct',
  title: '広告主アカウントを直接作成',
  description:
    'メール招待を使わず、すぐログインできる広告主アカウントを作る (組織も新規作成)。メールのレート制限を避けたいとき用。' +
    'password を省略すると 16 文字のランダムな初期パスワードを生成して返す (この応答でしか見られない)。',
  scope: 'write',
  input: z.object({
    email: z.string().email().describe('ログイン用メールアドレス'),
    orgName: z.string().min(1).max(200).describe('広告主の組織名'),
    password: z
      .string()
      .min(8)
      .max(100)
      .optional()
      .describe('初期パスワード (8 文字以上)。省略時は自動生成'),
  }),
  run: async (input, user) => {
    const generated = input.password ? null : generateRandomPassword();
    const res = await createAdvertiserDirectCore(user, {
      email: input.email,
      orgName: input.orgName,
      password: input.password ?? generated!,
    });
    if (!generated) return res;
    return {
      ...res,
      initialPassword: generated,
      note: '初期パスワードはこの応答でしか表示されない。広告主に安全な経路で伝え、ログイン後に変更してもらう。',
    };
  },
});

const advertisersResendInvite = defineOp({
  name: 'advertisers_resend_invite',
  title: '広告主への招待を再送',
  description:
    '未承諾の招待メールを再送し、期限を今から 7 日に延ばす。パスワード未設定のまま残った Supabase ユーザーは作り直す。',
  scope: 'write',
  input: z.object({ inviteId: z.string().min(1).describe('招待 id (advertisers_list の invites[].id)') }),
  run: async (input, user) => resendInviteCore(user, input.inviteId),
});

const advertisersCancelInvite = defineOp({
  name: 'advertisers_cancel_invite',
  title: '広告主への招待をキャンセル',
  description:
    '未承諾の招待を取り消す。パスワード未設定の Supabase ユーザーと、メンバーも他の招待もない組織は一緒に削除される。元に戻せない。',
  scope: 'write',
  destructive: true,
  input: z.object({ inviteId: z.string().min(1).describe('招待 id (advertisers_list の invites[].id)') }),
  run: async (input, user) => cancelInviteCore(user, input.inviteId),
});

// ─────────────────────────────────────────────────────────────
// 「自社コンテンツのみ」契約
// ─────────────────────────────────────────────────────────────

const chainsSetAdFreeContract = defineOp({
  name: 'chains_set_ad_free_contract',
  title: '「自社コンテンツのみ」契約の切り替え',
  description:
    'チェーン (ローカル管理者) または店舗管理者を「自社コンテンツのみ」契約にする/解除する。' +
    '契約中はその担当端末に運営広告が挿入されない。変更すると担当端末に設定の再取得を指示する。' +
    '対象 id は chains_list / get_insertion_state の chains[].id。',
  scope: 'write',
  input: z.object({
    adminId: z.string().min(1).describe('ローカル管理者 (または店舗管理者) のユーザー id'),
    adFreeContract: z.boolean().describe('true = 自社コンテンツのみ (挿入しない) / false = 解除 (挿入対象)'),
  }),
  run: async (input, user) =>
    setAdFreeContractCore(
      user,
      { userId: input.adminId, adFreeContract: input.adFreeContract },
      { via: 'admin-api' },
    ),
});

export const adsOps: AdminOp[] = [
  adsListReview,
  adsApprove,
  adsReject,
  rulesetsList,
  rulesetsGet,
  rulesetsCreate,
  rulesetsDelete,
  rulesetsUpdateDsl,
  rulesetsAttachAd,
  rulesetsDetachAd,
  advertisersList,
  advertisersInvite,
  advertisersCreateDirect,
  advertisersResendInvite,
  advertisersCancelInvite,
  chainsSetAdFreeContract,
];
