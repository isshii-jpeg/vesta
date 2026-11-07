#!/usr/bin/env -S npx tsx
// MatchUp グローバル管理者用 MCP サーバ (stdio)。
//
// 広告挿入 (/admin/ad-insertion と同じ設定) を、チャットから
//   「この画像をロイヤルとグリーンテニス以外に明日から出して」
// くらいの指示で操作できるようにする。処理本体は vesta-web の /api/admin-api/* にあり、
// ここはローカルの画像ファイルをアップロードして API を呼ぶだけ (監査ログ・端末への
// 即時反映通知・入力検証はすべてサーバ側)。
//
// 環境変数:
//   MATCHUP_API_URL     … 例: https://vesta-web-phi.vercel.app (既定)
//   MATCHUP_ADMIN_TOKEN … /admin/api-tokens で発行した mua_... トークン

import { readFile, stat } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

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

const ok = (data: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
});
const err = (e: unknown) => ({
  isError: true,
  content: [{ type: 'text' as const, text: e instanceof Error ? e.message : String(e) }],
});

// ── 共通の入力スキーマ ───────────────────────────────────────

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

// ── サーバ ──────────────────────────────────────────────────

const server = new McpServer(
  { name: 'matchup-admin', version: '0.1.0' },
  {
    instructions: [
      'MatchUp サイネージの運営広告「挿入」を操作するツール群 (グローバル管理者用)。',
      '挿入広告は各スクールのプレイリストの合間に自動で差し込まれる。どのくらいの間隔で差し込むかは全体の頻度ルール (update_insertion_rules)、',
      'どの広告がどれだけ出るかは各広告の weight、どの端末に出るかは tiers とチェーン指定 (targetMode/targetAdminIds)、いつ出るかは startAt/endAt で決まる。',
      '',
      '進め方:',
      '1. まず get_insertion_state を呼び、現在時刻 (nowJst)、チェーン一覧、現在のプールを確認する。',
      '2. ユーザーが言うスクール名/チェーン名 (例: 「ロイヤル」「グリーンテニス」「noah」「d-tennis」) を chains[] の name / email / orgName と照らして id に解決する。',
      '   表記ゆれ (カタカナ/英字/大文字小文字) は推測してよいが、候補が複数ある・見つからない場合は必ずユーザーに確認する。',
      '3. 「明日から」「今週末まで」などの相対日時は nowJst を基準に日本時間で解決し、+09:00 付きの ISO で渡す。日付のみの指定は 00:00 開始、終了日は翌日 00:00 を endAt にする。',
      '4. 登録・変更の前に preview_insertion_targets で実際に出る端末を確認し、内容 (素材 / 対象チェーン / 期間 / 重み / 出る台数) をユーザーに要約して確認を取ってから実行する。',
      '5. 「古いのはもう出さない」は stop_insertion_ads (今すぐなら enabled=false、「〜日まで」なら endAt)。どれが「古い」か曖昧なら一覧を見せて確認する。',
      '   enabled は手動の ON/OFF (管理画面の「有効」チェックと同じ)、startAt/endAt は予約。期間外は enabled でも出ない。管理画面からも同じ項目を編集できる。',
      '',
      '注意: 全体スイッチ (rules.enabled) が OFF だと何を登録しても端末には出ない。OFF のときはそれを伝える。勝手に ON にしない。',
      '「自社コンテンツのみ」契約のチェーン (adFreeContract=true) の端末には、指定に関係なく出ない。',
    ].join('\n'),
  },
);

server.registerTool(
  'get_insertion_state',
  {
    title: '広告挿入の現状を取得',
    description:
      '現在時刻 (JST)、全体の頻度ルール、チェーン (ローカル管理者) 一覧と端末台数、挿入プールの各広告 (期間・対象・重み・状態・届く台数) を返す。他の操作の前にまず呼ぶ。',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  async () => {
    try {
      return ok(await api('GET', '/insertion'));
    } catch (e) {
      return err(e);
    }
  },
);

server.registerTool(
  'preview_insertion_targets',
  {
    title: '対象端末の試し当て',
    description:
      'ティアとチェーン指定から、実際に広告が出る端末 (willShow)、対象だが契約/端末設定で除外される端末 (blocked) を返す。保存はしない。登録前の確認に使う。',
    inputSchema: {
      tiers: placementShape.tiers,
      targetMode: placementShape.targetMode,
      targetAdminIds: placementShape.targetAdminIds,
    },
    annotations: { readOnlyHint: true },
  },
  async (args) => {
    try {
      return ok(await api('POST', '/insertion/targets', args));
    } catch (e) {
      return err(e);
    }
  },
);

server.registerTool(
  'add_insertion_ads',
  {
    title: '挿入広告を追加',
    description:
      'ローカルの画像/動画ファイル (png/jpg/webp/mp4/webm) をアップロードして挿入プールに追加する。既存素材を入れる場合は adId を指定。' +
      '全アイテムに同じ配信設定 (weight/tiers/チェーン/期間) を適用する。チャットに貼られた画像はそのファイルパスを filePath に渡す。',
    inputSchema: {
      items: z
        .array(
          z.object({
            filePath: z.string().optional().describe('アップロードするローカルファイルの絶対パス'),
            adId: z.string().optional().describe('既存素材を使う場合の広告 id (filePath と排他)'),
            title: z
              .string()
              .max(200)
              .optional()
              .describe('素材名。省略時はファイル名。画像の見出しから短く付けるとよい (例: 「ズベレフ世界1位」)'),
            durationSec: z
              .number()
              .int()
              .min(1)
              .max(600)
              .optional()
              .describe(`表示秒数。画像は省略時 ${DEFAULT_IMAGE_SEC} 秒。動画は必須 (実尺)`),
          }),
        )
        .min(1)
        .max(20),
      ...placementShape,
    },
  },
  async ({ items, ...placement }) => {
    const results: unknown[] = [];
    for (const item of items) {
      try {
        if (!!item.filePath === !!item.adId) throw new Error('filePath と adId のどちらか一方を指定');
        if (item.adId) {
          results.push(await api('POST', '/insertion/pool', { adId: item.adId, ...placement }));
          continue;
        }
        const filePath = item.filePath!;
        const mimeType = MIME_BY_EXT[extname(filePath).toLowerCase()];
        if (!mimeType) throw new Error(`${filePath}: 未対応の拡張子 (png/jpg/webp/mp4/webm)`);
        const isVideo = mimeType.startsWith('video/');
        if (isVideo && !item.durationSec) throw new Error(`${filePath}: 動画は durationSec が必須`);
        const size = (await stat(filePath)).size;
        const fileName = basename(filePath);

        const up = await api<{ objectPath: string; signedUrl: string }>('POST', '/insertion/uploads', {
          fileName,
          mimeType,
          sizeBytes: size,
        });
        const put = await fetch(up.signedUrl, {
          method: 'PUT',
          headers: { 'content-type': mimeType, 'x-upsert': 'false' },
          body: await readFile(filePath),
        });
        if (!put.ok) throw new Error(`${filePath}: アップロード失敗 ${put.status} ${await put.text()}`);

        results.push(
          await api('POST', '/insertion/pool', {
            objectPath: up.objectPath,
            title: item.title ?? fileName.replace(/\.[^.]+$/, ''),
            mimeType,
            durationSec: item.durationSec ?? DEFAULT_IMAGE_SEC,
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
);

server.registerTool(
  'update_insertion_ads',
  {
    title: '挿入広告の設定を変更',
    description:
      '指定した挿入広告 (insertionAdId) の weight / enabled / tiers / チェーン指定 / 期間を変更する。指定したフィールドだけ変わる。startAt/endAt に null を渡すと期間制限を外す。',
    inputSchema: {
      insertionAdIds: z.array(z.string()).min(1).describe('get_insertion_state の pool[].insertionAdId'),
      ...placementShape,
    },
  },
  async ({ insertionAdIds, ...patch }) => {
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
);

server.registerTool(
  'stop_insertion_ads',
  {
    title: '挿入広告を止める',
    description:
      '指定した挿入広告を出さないようにする。at 省略 = 今すぐ止める: enabled=false にする (管理画面の「有効」チェックを外すのと同じ。再開は update_insertion_ads で enabled=true)。' +
      'at 指定 = その日時で終わる予約: endAt=at にする。mode=remove はプールから完全に外す (素材自体は消えない)。',
    inputSchema: {
      insertionAdIds: z.array(z.string()).min(1),
      mode: z.enum(['stop', 'remove']).optional().describe('既定 stop'),
      at: IsoWithOffset.optional().describe('この日時で掲載終了にする (未来の日時)。省略時は今すぐ停止'),
    },
    annotations: { destructiveHint: true },
  },
  async ({ insertionAdIds, mode = 'stop', at }) => {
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
);

server.registerTool(
  'update_insertion_rules',
  {
    title: '挿入頻度ルールを変更',
    description:
      '全体の挿入頻度を変更する (全端末に効く)。everyN=コンテンツ何本ごとに広告を挟むか、adsPerBreak=1回に挟む本数、timeBands=時間帯別ルール (JST の時、everyN=0 でその時間帯は挿入しない)。enabled は全体スイッチ: ユーザーが明示したときだけ変える。',
    inputSchema: {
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
    },
  },
  async (args) => {
    try {
      return ok(await api('PATCH', '/insertion/rules', args));
    } catch (e) {
      return err(e);
    }
  },
);

await server.connect(new StdioServerTransport());
