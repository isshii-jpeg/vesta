#!/usr/bin/env -S npx tsx
// MatchUp グローバル管理者用 MCP サーバ (stdio)。
//
// 管理画面でできる操作 (端末・プレイリスト・素材・広告・店舗管理者・WBGT など) を、チャットから
//   「営業時間内なのに止まってる端末を出して」「この画像をロイヤル以外に明日から出して」
// くらいの指示で操作できるようにする。処理本体はすべて vesta-web の /api/admin-api/* にあり
// (検証・監査ログ・端末への即時反映通知もサーバ側)、ここは
//   - サーバの操作カタログ (GET /api/admin-api/ops) をそのまま MCP ツールとして見せる
//   - ローカルの画像/動画ファイルのアップロードが要る操作だけ、ここでツールを持つ
// だけ。サーバに操作が増えれば、この MCP を更新しなくてもツールが増える。
//
// 環境変数:
//   MATCHUP_API_URL     … 例: https://vesta-web-phi.vercel.app (既定)
//   MATCHUP_ADMIN_TOKEN … /admin/api-tokens で発行した mua_... トークン (閲覧のみ / 閲覧 + 変更)

import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { basename, extname } from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';

const API_URL = (process.env.MATCHUP_API_URL ?? 'https://vesta-web-phi.vercel.app').replace(/\/+$/, '');
const TOKEN = process.env.MATCHUP_ADMIN_TOKEN ?? '';

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};
const DEFAULT_IMAGE_SEC = 10;

async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  if (!TOKEN) throw new Error('MATCHUP_ADMIN_TOKEN が未設定です (/admin/api-tokens で発行)');
  const res = await fetch(`${API_URL}/api/admin-api${path}`, {
    method,
    headers: {
      authorization: `Bearer ${TOKEN}`,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`API ${method} ${path} → ${res.status}: ${text.slice(0, 300)}`);
  }
  if (!res.ok) {
    const msg = (json as { error?: string }).error ?? text;
    throw new Error(`API ${method} ${path} → ${res.status}: ${msg}`);
  }
  return json as T;
}

const runOp = <T = unknown>(name: string, input: unknown) =>
  api<T>('POST', `/ops/${encodeURIComponent(name)}`, input ?? {});

const ok = (data: unknown): CallToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
});
const err = (e: unknown): CallToolResult => ({
  isError: true,
  content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }],
});

// ローカルファイルを署名 URL に PUT する (挿入広告・素材ライブラリ共通)
async function uploadLocalFile(
  filePath: string,
  durationSec: number | undefined,
  prepare: (f: { fileName: string; mimeType: string; sizeBytes: number }) => Promise<{
    objectPath: string;
    signedUrl: string;
  }>,
) {
  const mimeType = MIME_BY_EXT[extname(filePath).toLowerCase()];
  if (!mimeType) throw new Error(`${filePath}: 未対応の拡張子 (png/jpg/webp/mp4/webm)`);
  if (mimeType.startsWith('video/') && !durationSec) throw new Error(`${filePath}: 動画は durationSec が必須`);
  const size = (await stat(filePath)).size;
  const fileName = basename(filePath);
  const up = await prepare({ fileName, mimeType, sizeBytes: size });
  // 60 分動画 (数 GB) もあるので、メモリに読み込まずストリームで送る
  const put = await fetch(up.signedUrl, {
    method: 'PUT',
    headers: { 'content-type': mimeType, 'content-length': String(size) },
    body: Readable.toWeb(createReadStream(filePath)) as unknown as BodyInit,
    duplex: 'half',
  } as RequestInit & { duplex: 'half' });
  if (!put.ok) throw new Error(`${filePath}: アップロード失敗 ${put.status} ${await put.text()}`);
  return {
    objectPath: up.objectPath,
    mimeType,
    fileName,
    defaultTitle: fileName.replace(/\.[^.]+$/, ''),
    durationSec: durationSec ?? DEFAULT_IMAGE_SEC,
    sizeBytes: size,
  };
}

// ── ローカル定義のツール (ファイルアップロードを伴うもの + 広告挿入) ─────────

type LocalTool = {
  name: string;
  title: string;
  description: string;
  write: boolean;
  destructive?: boolean;
  input: z.ZodObject<z.ZodRawShape>;
  run: (args: never) => Promise<CallToolResult>;
};

function localTool<S extends z.ZodRawShape>(t: {
  name: string;
  title: string;
  description: string;
  write: boolean;
  destructive?: boolean;
  input: S;
  run: (args: z.infer<z.ZodObject<S>>) => Promise<CallToolResult>;
}): LocalTool {
  return { ...t, input: z.object(t.input) } as unknown as LocalTool;
}

const Tier = z.enum(['TIER_A', 'TIER_B', 'TIER_C']);
const IsoWithOffset = z
  .string()
  .describe(
    'ISO 8601 日時 (タイムゾーン付き)。日本時間なら +09:00 を付ける。例: 「明日から」→ 翌日の 2026-11-08T00:00:00+09:00',
  );

const placementShape = {
  weight: z
    .number()
    .int()
    .min(1)
    .max(10)
    .optional()
    .describe('プール内の相対的な出現頻度 1-10 (既定 1)。2 は 1 の 2 倍出る'),
  enabled: z.boolean().optional().describe('有効/停止 (既定 true)'),
  tiers: z.array(Tier).optional().describe('対象ティア。省略/空 = 全ティア'),
  targetMode: z
    .enum(['ALL', 'INCLUDE', 'EXCLUDE'])
    .optional()
    .describe(
      'チェーン指定。ALL=全チェーン / INCLUDE=targetAdminIds のチェーンだけ / EXCLUDE=targetAdminIds 以外。「〜以外」は EXCLUDE、「〜のチェーン店で」は INCLUDE',
    ),
  targetAdminIds: z
    .array(z.string())
    .optional()
    .describe('チェーン (ローカル管理者) の id。get_insertion_state の chains[].id から選ぶ'),
  startAt: IsoWithOffset.nullable().optional().describe('掲載開始。null/省略 = 即時'),
  endAt: IsoWithOffset.nullable().optional().describe('掲載終了 (この時刻で止まる)。null/省略 = 無期限'),
};

const fileItem = z.object({
  filePath: z.string().describe('アップロードするローカルファイルの絶対パス (png/jpg/webp/mp4/webm)'),
  title: z
    .string()
    .max(200)
    .optional()
    .describe('素材名。省略時はファイル名。画像の見出しから短く付けるとよい'),
  durationSec: z
    .number()
    .int()
    .min(1)
    .max(4 * 60 * 60)
    .optional()
    .describe(
      `表示秒数。画像は省略時 ${DEFAULT_IMAGE_SEC} 秒。動画は必須 (実尺、最大 4 時間)。` +
        '10 分を超える長尺動画は登録後にサーバが実尺を測り直して CM 位置 (自然な切れ目) を解析するので、だいたいの値でよい',
    ),
});

const LOCAL_TOOLS: LocalTool[] = [
  localTool({
    name: 'players_screenshot',
    title: '端末の画面を見る (スクリーンショット)',
    description:
      '端末が 20 秒ごとに送っている最新の画面 (Android アプリのみ) を画像で返す。「ちゃんと映ってる?」「何が出てる?」を確かめるときに使う。' +
      '取得時刻 (capturedAt / ageSec) が古ければ、端末が止まっているか画面を送れていない。電源・通信状態は players_health の power。',
    write: false,
    input: { playerId: z.string().describe('端末 id (players_list / players_health)') },
    run: async ({ playerId }) => {
      const info = await runOp<{ imageUrl: string | null; capturedAt: string | null; ageSec?: number; name: string; note?: string }>(
        'players_screenshot',
        { playerId },
      );
      if (!info.imageUrl) return ok(info);
      const res = await fetch(info.imageUrl);
      if (!res.ok) return ok({ ...info, error: `画像の取得に失敗 (${res.status})` });
      const data = Buffer.from(await res.arrayBuffer()).toString('base64');
      const { imageUrl: _url, ...meta } = info;
      return {
        content: [
          { type: 'text', text: JSON.stringify(meta, null, 2) },
          { type: 'image', data, mimeType: res.headers.get('content-type') ?? 'image/jpeg' },
        ],
      };
    },
  }),

  localTool({
    name: 'upload_assets',
    title: '素材ライブラリにファイルを追加',
    description:
      'ローカルの画像/動画ファイルを素材ライブラリにアップロードする (運営素材として自動で承認済み)。folderId でフォルダ、addToPlaylistId でプレイリストの末尾にも追加できる。' +
      'チャットに貼られた画像はそのファイルパスを filePath に渡す。返る adId は playlists_add_item などで使える。',
    write: true,
    input: {
      items: z.array(fileItem).min(1).max(20),
      folderId: z.string().optional().describe('入れるフォルダの id (assets_list で確認)。省略 = ルート'),
      addToPlaylistId: z.string().optional().describe('同時に末尾へ追加するプレイリストの id (playlists_list)'),
    },
    run: async ({ items, folderId, addToPlaylistId }) => {
      const results: unknown[] = [];
      for (const item of items) {
        try {
          const f = await uploadLocalFile(item.filePath, item.durationSec, (p) =>
            runOp('assets_prepare_upload', p),
          );
          results.push(
            await runOp('assets_finalize_upload', {
              objectPath: f.objectPath,
              title: item.title ?? f.defaultTitle,
              durationSec: f.durationSec,
              mimeType: f.mimeType,
              sizeBytes: f.sizeBytes,
              folderId: folderId ?? null,
              addToPlaylistId: addToPlaylistId ?? null,
            }),
          );
        } catch (e) {
          results.push({ error: e instanceof Error ? e.message : String(e), item });
        }
      }
      const failed = results.filter((r) => (r as { error?: string }).error).length;
      return { ...ok({ added: results.length - failed, failed, results }), isError: failed === results.length };
    },
  }),

  localTool({
    name: 'quick_publish_files',
    title: 'ローカルファイルを端末にすぐ出す (クイック公開)',
    description:
      'ローカルの画像/動画をアップロードして、指定した端末の端末専用リストに追加する (管理画面のクイック公開と同じ)。端末 id は players_list / players_health で確認。' +
      '取り下げは assets_unpublish_quick。',
    write: true,
    input: {
      items: z.array(fileItem).min(1).max(20),
      deviceIds: z.array(z.string()).min(1).describe('出す端末の id'),
    },
    run: async ({ items, deviceIds }) => {
      const results: unknown[] = [];
      for (const item of items) {
        try {
          const f = await uploadLocalFile(item.filePath, item.durationSec, (p) =>
            runOp('assets_prepare_upload', p),
          );
          results.push(
            await runOp('assets_quick_publish', {
              objectPath: f.objectPath,
              title: item.title ?? f.defaultTitle,
              durationSec: f.durationSec,
              mimeType: f.mimeType,
              sizeBytes: f.sizeBytes,
              deviceIds,
            }),
          );
        } catch (e) {
          results.push({ error: e instanceof Error ? e.message : String(e), item });
        }
      }
      const failed = results.filter((r) => (r as { error?: string }).error).length;
      return { ...ok({ published: results.length - failed, failed, results }), isError: failed === results.length };
    },
  }),

  localTool({
    name: 'get_insertion_state',
    title: '広告挿入の現状を取得',
    description:
      '現在時刻 (JST)、全体の頻度ルール、チェーン (ローカル管理者) 一覧と端末台数、挿入プールの各広告 (期間・対象・重み・状態・届く台数) を返す。広告挿入の操作の前にまず呼ぶ。',
    write: false,
    input: {},
    run: async () => ok(await api('GET', '/insertion')),
  }),

  localTool({
    name: 'preview_insertion_targets',
    title: '挿入広告の対象端末の試し当て',
    description:
      'ティアとチェーン指定から、実際に広告が出る端末 (willShow)、対象だが契約/端末設定で除外される端末 (blocked) を返す。保存はしない。登録前の確認に使う。',
    write: false,
    input: {
      tiers: placementShape.tiers,
      targetMode: placementShape.targetMode,
      targetAdminIds: placementShape.targetAdminIds,
    },
    run: async (args) => ok(await api('POST', '/insertion/targets', args)),
  }),

  localTool({
    name: 'add_insertion_ads',
    title: '挿入広告を追加',
    description:
      'ローカルの画像/動画ファイル (png/jpg/webp/mp4/webm) をアップロードして挿入プールに追加する。既存素材を入れる場合は adId を指定。' +
      '全アイテムに同じ配信設定 (weight/tiers/チェーン/期間) を適用する。チャットに貼られた画像はそのファイルパスを filePath に渡す。',
    write: true,
    input: {
      items: z
        .array(
          z.object({
            filePath: fileItem.shape.filePath.optional(),
            adId: z.string().optional().describe('既存素材を使う場合の広告 id (filePath と排他)'),
            title: fileItem.shape.title,
            durationSec: fileItem.shape.durationSec,
          }),
        )
        .min(1)
        .max(20),
      ...placementShape,
    },
    run: async ({ items, ...placement }) => {
      const results: unknown[] = [];
      for (const item of items) {
        try {
          if (!!item.filePath === !!item.adId) throw new Error('filePath と adId のどちらか一方を指定');
          if (item.adId) {
            results.push(await api('POST', '/insertion/pool', { adId: item.adId, ...placement }));
            continue;
          }
          const f = await uploadLocalFile(item.filePath!, item.durationSec, (p) =>
            api('POST', '/insertion/uploads', p),
          );
          results.push(
            await api('POST', '/insertion/pool', {
              objectPath: f.objectPath,
              title: item.title ?? f.defaultTitle,
              mimeType: f.mimeType,
              durationSec: f.durationSec,
              ...placement,
            }),
          );
        } catch (e) {
          results.push({ error: e instanceof Error ? e.message : String(e), item });
        }
      }
      const failed = results.filter((r) => (r as { error?: string }).error).length;
      return { ...ok({ added: results.length - failed, failed, results }), isError: failed === results.length };
    },
  }),

  localTool({
    name: 'update_insertion_ads',
    title: '挿入広告の設定を変更',
    description:
      '指定した挿入広告 (insertionAdId) の weight / enabled / tiers / チェーン指定 / 期間を変更する。指定したフィールドだけ変わる。startAt/endAt に null を渡すと期間制限を外す。',
    write: true,
    input: {
      insertionAdIds: z.array(z.string()).min(1).describe('get_insertion_state の pool[].insertionAdId'),
      ...placementShape,
    },
    run: async ({ insertionAdIds, ...patch }) => {
      const results = [];
      for (const id of insertionAdIds) {
        try {
          results.push(await api('PATCH', `/insertion/pool/${encodeURIComponent(id)}`, patch));
        } catch (e) {
          results.push({ insertionAdId: id, error: e instanceof Error ? e.message : String(e) });
        }
      }
      return ok(results);
    },
  }),

  localTool({
    name: 'stop_insertion_ads',
    title: '挿入広告を止める',
    description:
      '指定した挿入広告を出さないようにする。at 省略 = 今すぐ止める: enabled=false にする (管理画面の「有効」チェックを外すのと同じ。再開は update_insertion_ads で enabled=true)。' +
      'at 指定 = その日時で終わる予約: endAt=at にする。mode=remove はプールから完全に外す (素材自体は消えない)。',
    write: true,
    destructive: true,
    input: {
      insertionAdIds: z.array(z.string()).min(1),
      mode: z.enum(['stop', 'remove']).optional().describe('既定 stop'),
      at: IsoWithOffset.optional().describe('この日時で掲載終了にする (未来の日時)。省略時は今すぐ停止'),
    },
    run: async ({ insertionAdIds, mode = 'stop', at }) => {
      const results = [];
      for (const id of insertionAdIds) {
        const path = `/insertion/pool/${encodeURIComponent(id)}`;
        try {
          results.push(
            mode === 'remove'
              ? await api('DELETE', path)
              : await api('PATCH', path, at ? { endAt: at } : { enabled: false }),
          );
        } catch (e) {
          results.push({ insertionAdId: id, error: e instanceof Error ? e.message : String(e) });
        }
      }
      return ok(results);
    },
  }),

  localTool({
    name: 'update_insertion_rules',
    title: '挿入頻度ルールを変更',
    description:
      '全体の挿入頻度を変更する (全端末に効く)。everyN=コンテンツ何本ごとに広告を挟むか、adsPerBreak=1回に挟む本数、timeBands=時間帯別ルール (JST の時、everyN=0 でその時間帯は挿入しない)、' +
      'midRoll=長尺動画の途中 (自然な切れ目) に入れる広告の間隔と本数。enabled は全体スイッチ: ユーザーが明示したときだけ変える。',
    write: true,
    input: {
      enabled: z.boolean().optional(),
      everyN: z.number().int().min(1).max(50).optional(),
      adsPerBreak: z.number().int().min(1).max(5).optional(),
      timeBands: z
        .array(
          z.object({
            fromHour: z.number().int().min(0).max(24),
            toHour: z.number().int().min(0).max(24),
            everyN: z.number().int().min(0).max(50),
            adsPerBreak: z.number().int().min(1).max(5).optional(),
          }),
        )
        .max(12)
        .optional()
        .describe('指定すると時間帯ルール全体を置き換える'),
      midRoll: z
        .object({
          enabled: z.boolean().optional().describe('長尺動画の途中に広告を入れるか'),
          intervalMin: z
            .number()
            .int()
            .min(3)
            .max(60)
            .optional()
            .describe('何分おきを目安に入れるか。実際の位置は目安の前後で自然な切れ目を探す'),
          adsPerBreak: z.number().int().min(1).max(5).optional().describe('1 回のブレイクで流す広告の本数'),
        })
        .optional()
        .describe(
          '長尺動画 (10 分超) のミッドロール。指定した項目だけ変わる。素材ごとの CM 位置は assets_get / assets_set_ad_breaks',
        ),
    },
    run: async (args) => ok(await api('PATCH', '/insertion/rules', args)),
  }),
];

const LOCAL_BY_NAME = new Map(LOCAL_TOOLS.map((t) => [t.name, t]));

// ── サーバの操作カタログ ────────────────────────────────────

type RemoteOp = {
  name: string;
  title: string;
  description: string;
  scope: 'read' | 'write';
  destructive: boolean;
  inputSchema: Record<string, unknown>;
};

type Catalog = { scope: 'READ' | 'WRITE'; ops: RemoteOp[] };

let catalogCache: { at: number; value: Catalog } | null = null;
const CATALOG_TTL_MS = 5 * 60 * 1000;

async function loadCatalog(): Promise<Catalog> {
  if (catalogCache && Date.now() - catalogCache.at < CATALOG_TTL_MS) return catalogCache.value;
  const value = await api<Catalog>('GET', '/ops');
  catalogCache = { at: Date.now(), value };
  return value;
}

function toObjectSchema(schema: Record<string, unknown>): Tool['inputSchema'] {
  // MCP の inputSchema は type: 'object' 必須。$schema などの余計なキーは落とす
  const { $schema: _drop, ...rest } = schema;
  return { type: 'object', ...rest } as Tool['inputSchema'];
}

function localToolDef(t: LocalTool): Tool {
  return {
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: toObjectSchema(
      zodToJsonSchema(t.input, { target: 'jsonSchema7', $refStrategy: 'none' }) as Record<string, unknown>,
    ),
    annotations: { readOnlyHint: !t.write, destructiveHint: t.destructive ?? false },
  };
}

// ── MCP サーバ ─────────────────────────────────────────────

const INSTRUCTIONS = [
  'MatchUp サイネージの管理操作ツール群 (グローバル管理者用)。管理画面でできることは基本的にここからもできる。',
  'ただし管理者アカウントの作成/削除・2段階認証のリセット・API トークンの発行・端末での任意 JS 実行は管理画面からだけ (ツールが無いと答える)。',
  'トークンが「閲覧のみ」なら変更系のツールは出てこない。変更を頼まれたら「閲覧 + 変更」のトークンが必要と伝える。',
  '',
  '共通の進め方:',
  '- 端末・チェーン・プレイリスト・素材は名前で言われるので、まず一覧系 (players_list / chains_list / playlists_list / assets_list など) で id に解決する。',
  '  表記ゆれ (カタカナ/英字/大文字小文字) は推測してよいが、候補が複数ある・見つからない場合は必ずユーザーに確認する。',
  '- 「止まっている」「つながっていない」「営業時間なのに消えている」「電源ついてる?」を聞かれたら players_health を使う (issues で種類を絞れる、power に電源・画面の判定)。',
  '  OFFLINE は電源 OFF と回線断の区別がつかない。HDMI スティック型はテレビ本体の電源までは分からないので、確かめるなら players_screenshot で画面を見る。',
  '  「いつから落ちてた?」「昨日何時に電源が入った?」「今週の稼働率」は players_uptime。',
  '- 長尺動画 (10 分超) の途中の広告位置は assets_get の longVideo.breaks。変更は assets_set_ad_breaks、間隔の全体ルールは update_insertion_rules の midRoll。',
  '- 相対日時 (「明日から」「今週末まで」) は日本時間で解決し、+09:00 付きの ISO で渡す。日付のみの指定は 00:00 開始、終了日は翌日 00:00 を終わりにする。',
  '- 変更系は、実行前に「何を・どの端末/対象に・どう変えるか (台数も)」を短く要約してユーザーの確認を取ってから実行する。',
  '  destructive なツール (削除・キー再発行・全端末リロードなど) は特に、対象を列挙して明示的な OK をもらう。',
  '- 結果に adminUrl などの管理画面のパスがあれば、ユーザーが確認できるように添える。',
  '',
  '運営広告の「挿入」(各スクールのプレイリストの合間に自動で差し込む広告):',
  '- まず get_insertion_state で現在時刻 (nowJst)・チェーン一覧・現在のプールを確認する。',
  '- 間隔は全体の頻度ルール (update_insertion_rules)、出る割合は各広告の weight、出る端末は tiers とチェーン指定 (targetMode/targetAdminIds)、期間は startAt/endAt。',
  '- 登録・変更の前に preview_insertion_targets で実際に出る端末を確認し、内容 (素材 / 対象チェーン / 期間 / 重み / 出る台数) を要約して確認を取る。',
  '- 「古いのはもう出さない」は stop_insertion_ads (今すぐなら enabled=false、「〜日まで」なら at)。どれが「古い」か曖昧なら一覧を見せて確認する。',
  '- 全体スイッチ (rules.enabled) が OFF だと何を登録しても端末には出ない。OFF のときはそれを伝え、勝手に ON にしない。',
  '- 「自社コンテンツのみ」契約のチェーン (adFreeContract=true) の端末には、指定に関係なく出ない。',
].join('\n');

const server = new Server(
  { name: 'matchup-admin', version: '0.3.0' },
  { capabilities: { tools: { listChanged: false } }, instructions: INSTRUCTIONS },
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  let catalog: Catalog;
  try {
    catalog = await loadCatalog();
  } catch (e) {
    // トークン未設定・無効など。ツールを 1 つだけ出して、呼ばれたら理由を返す
    return {
      tools: [
        {
          name: 'connection_status',
          description: `MatchUp 管理 API に接続できていません: ${e instanceof Error ? e.message : String(e)}`,
          inputSchema: { type: 'object', properties: {} },
        },
      ],
    };
  }
  const writable = catalog.scope === 'WRITE';
  const local = LOCAL_TOOLS.filter((t) => writable || !t.write).map(localToolDef);
  const remote: Tool[] = catalog.ops
    .filter((op) => !LOCAL_BY_NAME.has(op.name))
    .map((op) => ({
      name: op.name,
      title: op.title,
      description: op.description,
      inputSchema: toObjectSchema(op.inputSchema),
      annotations: { readOnlyHint: op.scope === 'read', destructiveHint: op.destructive },
    }));
  return { tools: [...remote, ...local] };
});

server.setRequestHandler(CallToolRequestSchema, async (req): Promise<CallToolResult> => {
  const { name, arguments: args = {} } = req.params;
  try {
    if (name === 'connection_status') {
      catalogCache = null;
      const c = await loadCatalog();
      return ok({ connected: true, apiUrl: API_URL, scope: c.scope, ops: c.ops.length });
    }
    const local = LOCAL_BY_NAME.get(name);
    if (local) {
      const parsed = local.input.parse(args);
      return await local.run(parsed as never);
    }
    return ok(await runOp(name, args));
  } catch (e) {
    if (e instanceof z.ZodError) {
      return err(
        `入力が不正です: ${e.issues.map((i) => `${i.path.join('.') || '(args)'}: ${i.message}`).join('; ')}`,
      );
    }
    return err(e);
  }
});

await server.connect(new StdioServerTransport());
