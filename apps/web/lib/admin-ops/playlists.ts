// プレイリストの閲覧・編集。
//
// 書き込み系は管理画面 (app/(admin)/admin/playlists/actions.ts) と同じ処理 (./playlists-core.ts) を呼ぶ。
// 編集すると監査ログが残り、そのプレイリストを使う端末に config 再取得が積まれる (最大 1 分で反映)。

import { z } from 'zod';
import { Transition, type MediaType } from '@prisma/client';
import { prisma } from '../prisma';
import { listAssignableAdmins } from '../admin-scope';
import { defineOp, type AdminOp } from './define';
import {
  addPlaylistItemCore,
  assignPlaylistOwnerCore,
  createPlaylistCore,
  deletePlaylistCore,
  movePlaylistItemCore,
  removePlaylistItemCore,
  reorderPlaylistItemsCore,
  updatePlaylistItemCore,
} from './playlists-core';

// 動画は素材の長さで再生 (durationOverride は無視)。画像は override があればそれ。
function effectiveDurationSec(
  mediaType: MediaType,
  baseSec: number,
  override: number | null,
): number {
  return mediaType === 'VIDEO' ? baseSec : (override ?? baseSec);
}

const playlistIdField = z
  .string()
  .min(1)
  .describe('プレイリスト id (playlists_list の id)');
const itemIdField = z
  .string()
  .min(1)
  .describe('プレイリスト内アイテム id (playlists_get の items[].itemId。素材の adId とは別物)');
const transitionField = z
  .nativeEnum(Transition)
  .describe('前の素材からの切り替え効果。NONE=なし / FADE=フェード');
const durationOverrideField = z
  .number()
  .int()
  .min(1)
  .max(600)
  .describe('表示秒数 (1〜600)。画像のみ有効。動画は素材の長さで再生されるので指定しても無視される');

// ── 閲覧 ─────────────────────────────────────────────────────────

const playlistsList = defineOp({
  name: 'playlists_list',
  title: 'プレイリスト一覧',
  description:
    'プレイリストの一覧。担当者 (owner)、アイテム数、合計再生秒数、割り当てている端末を返す。' +
    'deviceLocal=true はクイック公開が作る端末専用リスト (`自動公開: <端末名>`。管理画面のプレイリスト一覧には出ず、端末詳細で編集するもの)。' +
    '端末の mode が DYNAMIC のときは割当プレイリストは再生されない点に注意。',
  scope: 'read',
  input: z.object({
    includeDeviceLocal: z
      .boolean()
      .optional()
      .describe('端末専用リスト (deviceLocal) も含めるか。既定 true。管理画面の一覧と同じにするなら false'),
    nameContains: z.string().optional().describe('名前の部分一致で絞る'),
    ownerId: z
      .string()
      .optional()
      .describe('担当者のユーザー id で絞る (playlists_owner_candidates の id)'),
  }),
  run: async (input) => {
    const playlists = await prisma.playlist.findMany({
      where: {
        ...(input.includeDeviceLocal === false ? { deviceLocal: false } : {}),
        ...(input.nameContains ? { name: { contains: input.nameContains } } : {}),
        ...(input.ownerId ? { createdById: input.ownerId } : {}),
      },
      include: {
        createdBy: { select: { id: true, email: true, role: true } },
        items: {
          select: {
            durationOverride: true,
            ad: { select: { mediaType: true, durationSec: true } },
          },
        },
        players: { select: { id: true, name: true, mode: true }, orderBy: { name: 'asc' } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return {
      playlists: playlists.map((p) => ({
        id: p.id,
        name: p.name,
        deviceLocal: p.deviceLocal,
        forkedFromPlaylistId: p.forkedFromPlaylistId,
        owner: p.createdBy,
        itemCount: p.items.length,
        totalDurationSec: p.items.reduce(
          (sum, it) =>
            sum + effectiveDurationSec(it.ad.mediaType, it.ad.durationSec, it.durationOverride),
          0,
        ),
        players: p.players,
        createdAt: p.createdAt.toISOString(),
        updatedAt: p.updatedAt.toISOString(),
      })),
    };
  },
});

const playlistsGet = defineOp({
  name: 'playlists_get',
  title: 'プレイリストの中身',
  description:
    'プレイリスト 1 件の詳細。items[] は再生順で、各アイテムの itemId・素材 (adId, タイトル, 種類, 元の秒数)・アイテム設定 (durationOverride, transition)・実際の再生秒数 (effectiveDurationSec) を返す。' +
    'アイテムの並べ替え・削除・設定変更には itemId を使う。',
  scope: 'read',
  input: z.object({ playlistId: playlistIdField }),
  run: async ({ playlistId }) => {
    const [playlist, opsOrg] = await Promise.all([
      prisma.playlist.findUnique({
        where: { id: playlistId },
        include: {
          createdBy: { select: { id: true, email: true, role: true } },
          forkedFrom: { select: { id: true, name: true } },
          players: { select: { id: true, name: true, mode: true }, orderBy: { name: 'asc' } },
          items: {
            orderBy: { orderIndex: 'asc' },
            include: { ad: { include: { org: { select: { name: true } } } } },
          },
        },
      }),
      prisma.organization.findFirst({ where: { type: 'ADMIN' }, select: { id: true } }),
    ]);
    if (!playlist) throw new Error('プレイリストが見つかりません');
    const items = playlist.items.map((it, i) => ({
      position: i + 1,
      itemId: it.id,
      adId: it.adId,
      title: it.ad.title,
      mediaType: it.ad.mediaType,
      adStatus: it.ad.status,
      orgName: it.ad.org.name,
      isHouse: opsOrg !== null && it.ad.orgId === opsOrg.id,
      baseDurationSec: it.ad.durationSec,
      durationOverride: it.durationOverride,
      effectiveDurationSec: effectiveDurationSec(
        it.ad.mediaType,
        it.ad.durationSec,
        it.durationOverride,
      ),
      transition: it.transition,
    }));
    return {
      id: playlist.id,
      name: playlist.name,
      deviceLocal: playlist.deviceLocal,
      forkedFrom: playlist.forkedFrom,
      owner: playlist.createdBy,
      players: playlist.players,
      itemCount: items.length,
      totalDurationSec: items.reduce((s, it) => s + it.effectiveDurationSec, 0),
      items,
      createdAt: playlist.createdAt.toISOString(),
      updatedAt: playlist.updatedAt.toISOString(),
    };
  },
});

const playlistsOwnerCandidates = defineOp({
  name: 'playlists_owner_candidates',
  title: '担当者に指定できる管理者の一覧',
  description:
    'プレイリスト・素材の担当者 (owner) に指定できるユーザー (グローバル管理者 ADMIN / ローカル管理者 LOCAL_ADMIN = チェーン) の一覧。' +
    'playlists_assign_owner / assets_assign_owner の ownerId はここの id を使う。',
  scope: 'read',
  input: z.object({}),
  run: async () => ({ admins: await listAssignableAdmins() }),
});

// ── 変更 ─────────────────────────────────────────────────────────

const playlistsCreate = defineOp({
  name: 'playlists_create',
  title: 'プレイリストを作成',
  description:
    '空のプレイリストを作る。担当者はトークンの持ち主になる (変更は playlists_assign_owner)。' +
    '素材の追加は playlists_add_item、端末への割当は端末側の操作で行う。',
  scope: 'write',
  input: z.object({ name: z.string().min(1).max(100).describe('プレイリスト名 (1〜100 文字)') }),
  run: async (input, user) => createPlaylistCore(user, input),
});

const playlistsDelete = defineOp({
  name: 'playlists_delete',
  title: 'プレイリストを削除',
  description:
    'プレイリストを削除する (元に戻せない)。割り当てていた端末は未割当になり何も再生されなくなるので、先に playlists_get の players を確認すること。素材自体は消えない。',
  scope: 'write',
  destructive: true,
  input: z.object({ playlistId: playlistIdField }),
  run: async ({ playlistId }, user) => {
    await deletePlaylistCore(user, playlistId);
    return { ok: true };
  },
});

const playlistsAssignOwner = defineOp({
  name: 'playlists_assign_owner',
  title: 'プレイリストの担当者を変更',
  description:
    'プレイリストの担当者を変更する。ローカル管理者 (チェーン) を指定すると、その人の管理画面にこのプレイリストが出て編集できるようになる。配信内容は変わらない。',
  scope: 'write',
  input: z.object({
    playlistId: playlistIdField,
    ownerId: z.string().min(1).describe('新しい担当者のユーザー id (playlists_owner_candidates の id)'),
  }),
  run: async ({ playlistId, ownerId }, user) => {
    await assignPlaylistOwnerCore(user, playlistId, ownerId);
    return { ok: true };
  },
});

const playlistsAddItem = defineOp({
  name: 'playlists_add_item',
  title: 'プレイリストに素材を追加',
  description:
    '素材をプレイリストの末尾に追加する。同じ素材を複数回入れることもできる。' +
    'adId は assets_list の id。表示秒数 (画像のみ) と切り替え効果を同時に指定できる。順番を変えるなら続けて playlists_reorder_items。',
  scope: 'write',
  input: z.object({
    playlistId: playlistIdField,
    adId: z.string().min(1).describe('追加する素材 id (assets_list の assets[].id)'),
    durationOverride: durationOverrideField.optional(),
    transition: transitionField.optional().describe('切り替え効果。NONE=なし (既定) / FADE=フェード'),
  }),
  run: async ({ playlistId, ...rest }, user) => addPlaylistItemCore(user, playlistId, rest),
});

const playlistsRemoveItem = defineOp({
  name: 'playlists_remove_item',
  title: 'プレイリストからアイテムを外す',
  description: 'プレイリストからアイテムを 1 つ外す。素材自体は素材ライブラリに残る。',
  scope: 'write',
  input: z.object({ playlistId: playlistIdField, itemId: itemIdField }),
  run: async ({ playlistId, itemId }, user) => {
    await removePlaylistItemCore(user, playlistId, itemId);
    return { ok: true };
  },
});

const playlistsMoveItem = defineOp({
  name: 'playlists_move_item',
  title: 'アイテムを 1 つ上/下へ',
  description:
    'アイテムを 1 つ前 (up) または後ろ (down) と入れ替える。端にある場合は何もせず moved=false。まとめて並べ替えるなら playlists_reorder_items。',
  scope: 'write',
  input: z.object({
    playlistId: playlistIdField,
    itemId: itemIdField,
    direction: z.enum(['up', 'down']).describe('up=前へ / down=後ろへ'),
  }),
  run: async ({ playlistId, itemId, direction }, user) =>
    movePlaylistItemCore(user, playlistId, itemId, direction),
});

const playlistsReorderItems = defineOp({
  name: 'playlists_reorder_items',
  title: 'アイテムを並べ替え',
  description:
    'プレイリストの全アイテムを指定した順に並べ替える。itemIds にはプレイリストの全アイテムの itemId を過不足なく、再生したい順に入れる (playlists_get の items[].itemId)。',
  scope: 'write',
  input: z.object({
    playlistId: playlistIdField,
    itemIds: z
      .array(z.string().min(1))
      .min(1)
      .describe('全アイテムの itemId を新しい再生順で。1 つでも欠け・余りがあるとエラー'),
  }),
  run: async ({ playlistId, itemIds }, user) => {
    await reorderPlaylistItemsCore(user, playlistId, itemIds);
    return { ok: true };
  },
});

const playlistsUpdateItem = defineOp({
  name: 'playlists_update_item',
  title: 'アイテムの設定を変更',
  description:
    'アイテムの切り替え効果 (transition) と表示秒数 (durationOverride) を変更する。指定しなかった項目はそのまま。' +
    'durationOverride=null で素材の元の秒数に戻す。動画アイテムの秒数は変更できない (無視される)。',
  scope: 'write',
  input: z.object({
    playlistId: playlistIdField,
    itemId: itemIdField,
    transition: transitionField.optional(),
    durationOverride: durationOverrideField
      .nullable()
      .optional()
      .describe('表示秒数 (1〜600, 画像のみ)。null で素材の元の秒数に戻す。動画では無視'),
  }),
  run: async ({ playlistId, itemId, transition, durationOverride }, user) => {
    await updatePlaylistItemCore(user, playlistId, itemId, { transition, durationOverride });
    return { ok: true };
  },
});

export const playlistsOps: AdminOp[] = [
  playlistsList,
  playlistsGet,
  playlistsOwnerCandidates,
  playlistsCreate,
  playlistsDelete,
  playlistsAssignOwner,
  playlistsAddItem,
  playlistsRemoveItem,
  playlistsMoveItem,
  playlistsReorderItems,
  playlistsUpdateItem,
];
