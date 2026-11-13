// 素材ライブラリ (アセット / フォルダ) とクイック公開。
//
// 書き込み系は管理画面 (app/(admin)/admin/assets/actions.ts, local-actions.ts) と同じ処理
// (./assets-core.ts, ./quick-publish-core.ts) を呼ぶ。
//
// アップロードは 2 段階: assets_prepare_upload で署名 URL を発行 → クライアントがファイル本体を
// その URL へ HTTP PUT → assets_finalize_upload (素材ライブラリに登録) または
// assets_quick_publish (端末へ直接公開) を呼ぶ。

import { z } from 'zod';
import { MediaType } from '@prisma/client';
import { prisma } from '../prisma';
import { MAX_DURATION_SEC, MAX_UPLOAD_BYTES } from '../media-limits';
import { describeLongVideo, reanalyzeCore, setAdBreaksCore } from './media-core';
import { signMediaUrl } from '../media-storage';
import { defineOp, type AdminOp } from './define';
import {
  addAssetToPlaylistCore,
  assignAdOwnerCore,
  createFolderCore,
  deleteAssetCore,
  deleteFolderCore,
  finalizeAssetUploadCore,
  moveAdToFolderCore,
  moveFolderCore,
  prepareAdsUploadCore,
  renameFolderCore,
} from './assets-core';
import { quickPublishCore, unpublishQuickItemCore } from './quick-publish-core';

const PREVIEW_URL_TTL_SEC = 60 * 10;

const adIdField = z.string().min(1).describe('素材 id (assets_list の assets[].id)');
const folderIdField = z.string().min(1).describe('フォルダ id (assets_list の folders[].id)');
const folderNameField = z.string().min(1).max(100).describe('フォルダ名 (1〜100 文字)');

const norm = (s: string) => s.normalize('NFKC').toLowerCase();

// フォルダ id → 「親 / 子 / 孫」表記
function buildFolderPaths(folders: { id: string; name: string; parentId: string | null }[]) {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const cache = new Map<string, string>();
  const pathOf = (id: string, guard = 0): string => {
    const hit = cache.get(id);
    if (hit !== undefined) return hit;
    const f = byId.get(id);
    if (!f) return '';
    const p =
      f.parentId && guard < 50 ? `${pathOf(f.parentId, guard + 1)} / ${f.name}` : f.name;
    cache.set(id, p);
    return p;
  };
  return pathOf;
}

// ── 閲覧 ─────────────────────────────────────────────────────────

const assetsList = defineOp({
  name: 'assets_list',
  title: '素材ライブラリの一覧',
  description:
    '素材ライブラリのフォルダ一覧 (folders[]: id, name, parentId, path, 直下の素材数) と素材一覧 (assets[]) を返す。' +
    '素材は id (=adId。プレイリスト追加などに使う), タイトル, 種類 (VIDEO/IMAGE/HTML), 秒数, フォルダ, 担当者, 出所 (isHouse=true は運営/管理者アップロード、false は広告主入稿), 使われているプレイリストを含む。' +
    'フォルダ・担当者の変更や削除ができるのは isHouse=true の素材だけ。',
  scope: 'read',
  input: z.object({
    folderId: z
      .string()
      .nullable()
      .optional()
      .describe('このフォルダの素材だけ返す。null = フォルダ未分類の素材だけ。省略 = 全フォルダ'),
    includeSubfolders: z
      .boolean()
      .optional()
      .describe('folderId 指定時に子孫フォルダの素材も含めるか (既定 false)'),
    query: z
      .string()
      .optional()
      .describe('タイトル・広告主名・担当者メールの部分一致 (空白区切りで AND、全角半角/大小文字は無視)'),
    source: z
      .enum(['house', 'advertiser'])
      .optional()
      .describe('house = 運営/管理者アップロードのみ、advertiser = 広告主入稿のみ。省略 = 両方'),
    mediaType: z.nativeEnum(MediaType).optional().describe('種類で絞る'),
    ownerId: z.string().optional().describe('担当者のユーザー id で絞る (playlists_owner_candidates の id)'),
    limit: z
      .number()
      .int()
      .min(1)
      .max(1000)
      .optional()
      .describe('素材の最大件数 (新しい順、既定 200)。total に全件数が入る'),
  }),
  run: async (input) => {
    const [opsOrg, folders, ads] = await Promise.all([
      prisma.organization.findFirst({ where: { type: 'ADMIN' }, select: { id: true } }),
      prisma.assetFolder.findMany({
        orderBy: { name: 'asc' },
        select: { id: true, name: true, parentId: true, _count: { select: { ads: true } } },
      }),
      prisma.ad.findMany({
        where: {
          ...(input.mediaType ? { mediaType: input.mediaType } : {}),
          ...(input.ownerId ? { createdById: input.ownerId } : {}),
        },
        include: {
          org: { select: { name: true } },
          createdBy: { select: { id: true, email: true } },
          playlistItems: { select: { playlist: { select: { id: true, name: true } } } },
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    const opsOrgId = opsOrg?.id ?? null;
    const pathOf = buildFolderPaths(folders);

    let folderSet: Set<string> | null = null;
    if (input.folderId) {
      if (!folders.some((f) => f.id === input.folderId)) throw new Error('フォルダが見つかりません');
      folderSet = new Set([input.folderId]);
      if (input.includeSubfolders) {
        let added = true;
        while (added) {
          added = false;
          for (const f of folders) {
            if (f.parentId && folderSet.has(f.parentId) && !folderSet.has(f.id)) {
              folderSet.add(f.id);
              added = true;
            }
          }
        }
      }
    }
    const words = input.query ? norm(input.query).split(/\s+/).filter(Boolean) : [];

    const filtered = ads.filter((a) => {
      const isHouse = opsOrgId !== null && a.orgId === opsOrgId;
      if (input.source === 'house' && !isHouse) return false;
      if (input.source === 'advertiser' && isHouse) return false;
      if (input.folderId === null && a.folderId !== null) return false;
      if (folderSet && (!a.folderId || !folderSet.has(a.folderId))) return false;
      if (words.length > 0) {
        const hay = norm(`${a.title} ${a.org.name} ${a.createdBy?.email ?? ''}`);
        if (!words.every((w) => hay.includes(w))) return false;
      }
      return true;
    });
    const limit = input.limit ?? 200;

    return {
      folders: folders.map((f) => ({
        id: f.id,
        name: f.name,
        parentId: f.parentId,
        path: pathOf(f.id),
        assetCount: f._count.ads,
      })),
      total: filtered.length,
      assets: filtered.slice(0, limit).map((a) => {
        const playlists = new Map<string, string>();
        for (const it of a.playlistItems) playlists.set(it.playlist.id, it.playlist.name);
        return {
          id: a.id,
          title: a.title,
          mediaType: a.mediaType,
          durationSec: a.durationSec,
          status: a.status,
          isHouse: opsOrgId !== null && a.orgId === opsOrgId,
          orgName: a.org.name,
          folderId: a.folderId,
          folderPath: a.folderId ? pathOf(a.folderId) : null,
          owner: a.createdBy,
          usedInPlaylists: [...playlists].map(([id, name]) => ({ id, name })),
          createdAt: a.createdAt.toISOString(),
        };
      }),
    };
  },
});

const assetsGet = defineOp({
  name: 'assets_get',
  title: '素材の詳細',
  description:
    '素材 1 件の詳細。使われているプレイリスト (何回入っているか)、いま再生中の端末、確認用の一時プレビュー URL (10 分有効) を返す。' +
      '動画なら longVideo に、長尺 (10 分超) かどうか・解析状態・実際に広告が入る位置 (breaks、自然な切れ目か目安の位置か)・候補 (topCandidates) が入る。',
  scope: 'read',
  input: z.object({ adId: adIdField }),
  run: async ({ adId }) => {
    const [opsOrg, ad] = await Promise.all([
      prisma.organization.findFirst({ where: { type: 'ADMIN' }, select: { id: true } }),
      prisma.ad.findUnique({
        where: { id: adId },
        include: {
          org: { select: { name: true } },
          folder: { select: { id: true, name: true } },
          createdBy: { select: { id: true, email: true } },
          playlistItems: { select: { playlist: { select: { id: true, name: true, deviceLocal: true } } } },
          currentOnPlayers: { select: { id: true, name: true } },
        },
      }),
    ]);
    if (!ad) throw new Error('素材が見つかりません');
    const usage = new Map<string, { id: string; name: string; deviceLocal: boolean; count: number }>();
    for (const it of ad.playlistItems) {
      const u = usage.get(it.playlist.id);
      if (u) u.count += 1;
      else usage.set(it.playlist.id, { ...it.playlist, count: 1 });
    }
    const previewUrl = await signMediaUrl(ad.mediaUrl, PREVIEW_URL_TTL_SEC);
    return {
      id: ad.id,
      title: ad.title,
      mediaType: ad.mediaType,
      durationSec: ad.durationSec,
      status: ad.status,
      isHouse: opsOrg !== null && ad.orgId === opsOrg.id,
      orgName: ad.org.name,
      folder: ad.folder,
      owner: ad.createdBy,
      audioNormalized: ad.audioNormalized,
      longVideo: ad.mediaType === 'VIDEO' ? await describeLongVideo(ad) : null,
      usedInPlaylists: [...usage.values()],
      nowPlayingOn: ad.currentOnPlayers,
      previewUrl,
      createdAt: ad.createdAt.toISOString(),
      updatedAt: ad.updatedAt.toISOString(),
    };
  },
});

// ── アップロード ─────────────────────────────────────────────────

const assetsPrepareUpload = defineOp({
  name: 'assets_prepare_upload',
  title: '素材アップロード用の署名 URL を発行',
  description:
    'ファイルをアップロードするための署名 URL を発行する。返る signedUrl にファイル本体を HTTP PUT し (Content-Type にファイルの MIME)、' +
    '成功したら objectPath を assets_finalize_upload (素材ライブラリに登録) か assets_quick_publish (端末に直接公開) に渡す。' +
    '対応形式は mp4/webm/png/jpeg/webp、最大 4GB。60 分程度の長尺動画もそのまま上げてよい (端末はストリーミング再生しつつ裏でキャッシュする)。',
  scope: 'write',
  input: z.object({
    fileName: z.string().min(1).max(255).describe('元のファイル名 (保存パスに使う。拡張子込み)'),
    mimeType: z
      .string()
      .describe('MIME タイプ: video/mp4, video/webm, image/png, image/jpeg, image/webp のいずれか'),
    sizeBytes: z
      .number()
      .int()
      .nonnegative()
      .max(MAX_UPLOAD_BYTES)
      .describe('ファイルサイズ (バイト、最大 4GB)'),
  }),
  run: async (input) => {
    const { objectPath, signedUrl } = await prepareAdsUploadCore(input);
    return { objectPath, signedUrl };
  },
});

const assetsFinalizeUpload = defineOp({
  name: 'assets_finalize_upload',
  title: 'アップロードした素材を登録',
  description:
    'assets_prepare_upload → PUT 済みのファイルを素材ライブラリに登録する (運営素材として自動で承認済み、担当者はトークンの持ち主)。' +
    'folderId でフォルダ、addToPlaylistId でプレイリスト末尾への追加も同時にできる。返る adId は playlists_add_item などで使う。',
  scope: 'write',
  input: z.object({
    objectPath: z.string().min(1).describe('assets_prepare_upload が返した objectPath'),
    title: z.string().min(1).max(200).describe('素材のタイトル (1〜200 文字)'),
    durationSec: z
      .number()
      .int()
      .min(1)
      .max(MAX_DURATION_SEC)
      .describe(
        '再生秒数。動画は実尺 (最大 4 時間。10 分を超える長尺動画は登録後にサーバが実尺を測り直し、CM 位置を自動で解析する)、画像は表示したい秒数',
      ),
    mimeType: z.string().describe('アップロードしたファイルの MIME (prepare と同じ値)'),
    sizeBytes: z
      .number()
      .int()
      .nonnegative()
      .optional()
      .describe('ファイルサイズ (バイト)。prepare と同じ値。長尺動画の判定に使う'),
    addToPlaylistId: z
      .string()
      .nullable()
      .optional()
      .describe('同時に末尾へ追加するプレイリスト id (playlists_list)。省略可'),
    folderId: z
      .string()
      .nullable()
      .optional()
      .describe('入れるフォルダ id (assets_list の folders[].id)。省略 = 未分類'),
  }),
  run: async (input, user) => finalizeAssetUploadCore(user, input),
});

const assetsQuickPublish = defineOp({
  name: 'assets_quick_publish',
  title: '端末にクイック公開',
  description:
    'assets_prepare_upload → PUT 済みのファイルを素材として登録し、指定した各端末の「端末専用リスト」(deviceLocal プレイリスト `自動公開: <端末名>`) の末尾に追加して、その端末に割り当てる (mode も PLAYLIST にする)。' +
    '端末に手動プレイリストが割り当てられていた場合は、その内容をコピーした端末専用リストに分岐して差し替える (元のプレイリストは変わらない)。最大 1 分で端末に反映。' +
    'deviceIds は端末 id (players_list など)。既存素材を足すだけなら playlists_add_item を使う。',
  scope: 'write',
  input: z.object({
    objectPath: z.string().min(1).describe('assets_prepare_upload が返した objectPath'),
    title: z.string().min(1).max(200).describe('素材のタイトル (1〜200 文字)'),
    durationSec: z
      .number()
      .int()
      .min(1)
      .max(MAX_DURATION_SEC)
      .describe(
        '再生秒数。動画は実尺 (最大 4 時間。10 分を超える長尺動画は登録後にサーバが実尺を測り直し、CM 位置を自動で解析する)、画像は表示したい秒数',
      ),
    mimeType: z.string().describe('アップロードしたファイルの MIME (prepare と同じ値)'),
    sizeBytes: z
      .number()
      .int()
      .nonnegative()
      .optional()
      .describe('ファイルサイズ (バイト)。prepare と同じ値。長尺動画の判定に使う'),
    deviceIds: z.array(z.string().min(1)).min(1).describe('公開先の端末 id の配列'),
  }),
  run: async (input, user) => quickPublishCore(user, input),
});

const assetsUnpublishQuick = defineOp({
  name: 'assets_unpublish_quick',
  title: 'クイック公開を取り消す',
  description:
    'クイック公開した素材を、入っている全プレイリストから外し、素材本体とファイルも削除する (元に戻せない)。' +
    'トークンの持ち主が作成した素材のみ。他の人の運営素材を消すなら assets_delete。',
  scope: 'write',
  destructive: true,
  input: z.object({ adId: adIdField }),
  run: async ({ adId }, user) => {
    await unpublishQuickItemCore(user, adId);
    return { ok: true };
  },
});

// ── 素材の操作 ───────────────────────────────────────────────────

const assetsAddToPlaylist = defineOp({
  name: 'assets_add_to_playlist',
  title: '素材をプレイリストに追加 (素材ライブラリから)',
  description:
    '素材ライブラリの「プレイリストに追加」と同じ。素材をプレイリスト末尾に追加する (秒数・切り替え効果は既定値)。' +
    '監査ログは残らず端末への即時反映もしない (端末の定期取得 ~5 分で反映)。秒数・効果を指定したい、すぐ反映したい場合は playlists_add_item を使う。',
  scope: 'write',
  input: z.object({
    adId: adIdField,
    playlistId: z.string().min(1).describe('追加先のプレイリスト id (playlists_list)'),
  }),
  run: async (input, user) => addAssetToPlaylistCore(user, input),
});

const assetsDelete = defineOp({
  name: 'assets_delete',
  title: '素材を削除',
  description:
    '運営素材 (isHouse=true) を削除する (元に戻せない)。入っている全プレイリストから外れ、ファイルも消える。広告主入稿の素材は削除できない。' +
    '先に assets_get で使われているプレイリスト・再生中の端末を確認すること。',
  scope: 'write',
  destructive: true,
  input: z.object({ adId: adIdField }),
  run: async ({ adId }, user) => {
    await deleteAssetCore(user, adId);
    return { ok: true };
  },
});

const assetsAssignOwner = defineOp({
  name: 'assets_assign_owner',
  title: '素材の担当者を変更',
  description:
    '運営素材 (isHouse=true) の担当者を変更する。ローカル管理者 (チェーン) を指定すると、その人の素材ライブラリに出て使えるようになる。ownerId=null で未割当。',
  scope: 'write',
  input: z.object({
    adId: adIdField,
    ownerId: z
      .string()
      .min(1)
      .nullable()
      .describe('新しい担当者のユーザー id (playlists_owner_candidates の id)。null で未割当'),
  }),
  run: async ({ adId, ownerId }, user) => {
    await assignAdOwnerCore(user, adId, ownerId);
    return { ok: true };
  },
});

const assetsMoveToFolder = defineOp({
  name: 'assets_move_to_folder',
  title: '素材をフォルダへ移動',
  description: '運営素材 (isHouse=true) を別のフォルダへ移す。folderId=null で未分類に戻す。広告主入稿の素材は移動できない。',
  scope: 'write',
  input: z.object({
    adId: adIdField,
    folderId: z
      .string()
      .min(1)
      .nullable()
      .describe('移動先フォルダ id (assets_list の folders[].id)。null = 未分類'),
  }),
  run: async ({ adId, folderId }, user) => {
    await moveAdToFolderCore(user, adId, folderId);
    return { ok: true };
  },
});

// ── フォルダ操作 (フォルダは全管理者で共有) ─────────────────────

const assetsFolderCreate = defineOp({
  name: 'assets_folder_create',
  title: 'フォルダを作成',
  description: '素材ライブラリにフォルダを作る。フォルダは全管理者で共有。parentId で入れ子にできる。',
  scope: 'write',
  input: z.object({
    name: folderNameField,
    parentId: z
      .string()
      .min(1)
      .nullable()
      .optional()
      .describe('親フォルダ id (assets_list の folders[].id)。省略/null = 最上位'),
  }),
  run: async ({ name, parentId }, user) => createFolderCore(user, { name, parentId: parentId ?? null }),
});

const assetsFolderRename = defineOp({
  name: 'assets_folder_rename',
  title: 'フォルダ名を変更',
  description: 'フォルダの名前を変える。',
  scope: 'write',
  input: z.object({ folderId: folderIdField, name: folderNameField }),
  run: async ({ folderId, name }, user) => {
    await renameFolderCore(user, folderId, name);
    return { ok: true };
  },
});

const assetsFolderDelete = defineOp({
  name: 'assets_folder_delete',
  title: 'フォルダを削除',
  description: '空のフォルダを削除する。中に素材やサブフォルダがあるとエラー (先に移動する)。',
  scope: 'write',
  destructive: true,
  input: z.object({ folderId: folderIdField }),
  run: async ({ folderId }, user) => {
    await deleteFolderCore(user, folderId);
    return { ok: true };
  },
});

const assetsFolderMove = defineOp({
  name: 'assets_folder_move',
  title: 'フォルダを移動',
  description: 'フォルダを別のフォルダの下へ移す (中身ごと)。newParentId=null で最上位へ。自分自身や子孫の下には移せない。',
  scope: 'write',
  input: z.object({
    folderId: folderIdField,
    newParentId: z
      .string()
      .min(1)
      .nullable()
      .describe('新しい親フォルダ id。null = 最上位'),
  }),
  run: async ({ folderId, newParentId }, user) => {
    await moveFolderCore(user, folderId, newParentId);
    return { ok: true };
  },
});

// ── 長尺動画の CM 位置 ───────────────────────────────────────────

const assetsSetAdBreaks = defineOp({
  name: 'assets_set_ad_breaks',
  title: '長尺動画の CM 位置を指定',
  description:
    '長尺動画 (10 分超) のどこで止めて運営広告をはさむかを手で決める。breaksSec は動画の頭からの秒数の配列 (例: 12 分 30 秒 = 750)。' +
    'null で自動 (解析した自然な切れ目から選ぶ) に戻す。[] でこの動画には途中の広告を入れない。' +
    '先に assets_get の longVideo.breaks / topCandidates を見て、候補の位置から選ぶとよい。変更は全端末に即時反映を通知する。',
  scope: 'write',
  input: z.object({
    adId: adIdField,
    breaksSec: z
      .array(z.number().nonnegative())
      .max(50)
      .nullable()
      .describe('CM を入れる位置 (秒)。null = 自動に戻す / [] = 入れない'),
  }),
  run: async (input, user) => setAdBreaksCore(user, input),
});

const assetsReanalyze = defineOp({
  name: 'assets_reanalyze',
  title: '長尺動画を再解析',
  description:
    '長尺動画の実尺・自然な切れ目・音量の解析をやり直す (解析に失敗した / ファイルを差し替えた とき)。5 分以内に始まり、60 分動画で数分かかる。手動の CM 位置はそのまま残る。',
  scope: 'write',
  input: z.object({ adId: adIdField }),
  run: async ({ adId }, user) => reanalyzeCore(user, adId),
});

export const assetsOps: AdminOp[] = [
  assetsSetAdBreaks,
  assetsReanalyze,
  assetsList,
  assetsGet,
  assetsPrepareUpload,
  assetsFinalizeUpload,
  assetsQuickPublish,
  assetsUnpublishQuick,
  assetsAddToPlaylist,
  assetsDelete,
  assetsAssignOwner,
  assetsMoveToFolder,
  assetsFolderCreate,
  assetsFolderRename,
  assetsFolderDelete,
  assetsFolderMove,
];
