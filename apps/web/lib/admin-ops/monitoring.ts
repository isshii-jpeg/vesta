// 端末の稼働監視 (閲覧のみ)。
//
// 「営業時間内なのにオフライン」「heartbeat は届くのに設定の取得が止まっている」
// 「古い配信内容のまま回っている」などを、管理画面の端末一覧・詳細と同じ判定で洗い出す。

import { z } from 'zod';
import { prisma } from '../prisma';
import { deriveStatus, formatLastSeen, ONLINE_THRESHOLD_MS } from '../player-status';
import { describeSchedule, isEmptySchedule, parseSchedule } from '../schedule';
import { buildPlayerPreviews } from '../player-preview';
import { loadPlayerChainIds } from '../player-config';
import { formatJst } from '../ad-insertion';
import { listChains } from '../insertion-admin';
import { defineOp, type AdminOp } from './define';

// 詳細画面と同じしきい値: heartbeat から 15 分以上 config 取得が遅れていたら異常
const CONFIG_LAG_ALERT_MS = 15 * 60 * 1000;

const ISSUE_LABEL = {
  OFFLINE_DURING_HOURS: '営業時間内なのにオフライン',
  NEVER_CONNECTED: '一度も接続していない',
  CONFIG_FETCH_FAILING: 'heartbeat は届くが設定の取得が失敗し続けている',
  CONTENT_STALE: '端末の配信内容が最新の設定と食い違っている',
  REPORTED_ERROR: '端末がエラーを報告している',
} as const;
type Issue = keyof typeof ISSUE_LABEL;

const HealthInput = z.object({
  onlyIssues: z
    .boolean()
    .optional()
    .describe('true なら問題のある端末だけ返す (既定 false = 全端末)'),
  issues: z
    .array(z.enum(Object.keys(ISSUE_LABEL) as [Issue, ...Issue[]]))
    .optional()
    .describe(
      '指定した種類の問題がある端末だけ返す。例: 「営業時間内なのにオフライン」= ["OFFLINE_DURING_HOURS"]',
    ),
  chainAdminIds: z
    .array(z.string())
    .optional()
    .describe('チェーン (ローカル管理者 id) で絞る。chains_list / get_insertion_state の chains[].id'),
});

const playersHealth = defineOp({
  name: 'players_health',
  title: '端末の稼働状況・異常の一覧',
  description:
    '全端末について、オンライン/オフライン、最終通信、営業時間スケジュールと今が営業時間内か、配信内容が最新か、端末の報告エラーを返す。' +
    'issues[] に問題の種類 (OFFLINE_DURING_HOURS=営業時間内なのにオフライン, NEVER_CONNECTED, CONFIG_FETCH_FAILING, CONTENT_STALE, REPORTED_ERROR) が入る。' +
    '「止まっている端末」「つながっていない端末」を聞かれたらまずこれを呼ぶ。',
  scope: 'read',
  input: HealthInput,
  run: async (input) => {
    const now = new Date();
    const [players, chains] = await Promise.all([
      prisma.player.findMany({
        orderBy: { name: 'asc' },
        include: { currentAd: { select: { title: true } } },
      }),
      listChains(),
    ]);
    const [previews, chainIds] = await Promise.all([
      buildPlayerPreviews(players, now),
      loadPlayerChainIds(players.map((p) => p.id)),
    ]);
    const chainName = new Map(chains.map((c) => [c.id, c.name]));

    const rows = players.map((p) => {
      const status = deriveStatus(p.lastSeenAt);
      const schedule = parseSchedule(p.activeScheduleJson);
      const preview = previews.get(p.id);
      const shouldBeOn = !(preview?.sleeping ?? false);
      const issues: Issue[] = [];
      if (!p.lastSeenAt) issues.push('NEVER_CONNECTED');
      else if (status === 'OFFLINE' && shouldBeOn) issues.push('OFFLINE_DURING_HOURS');
      if (status === 'ONLINE') {
        const lag =
          p.lastSeenAt && p.clientConfigOkAt
            ? p.lastSeenAt.getTime() - p.clientConfigOkAt.getTime()
            : null;
        if (lag !== null && lag > CONFIG_LAG_ALERT_MS) issues.push('CONFIG_FETCH_FAILING');
        if (
          p.mode === 'PLAYLIST' &&
          p.clientFingerprint &&
          preview?.fingerprint &&
          p.clientFingerprint !== preview.fingerprint
        ) {
          issues.push('CONTENT_STALE');
        }
        if (p.lastError) issues.push('REPORTED_ERROR');
      }
      const chainsOf = [...(chainIds.get(p.id) ?? [])];
      return {
        id: p.id,
        name: p.name,
        location: p.location,
        area: p.area,
        tier: p.tier,
        type: p.type,
        chains: chainsOf.map((id) => ({ id, name: chainName.get(id) ?? id })),
        status,
        lastSeen: p.lastSeenAt ? formatJst(p.lastSeenAt) : null,
        lastSeenAgo: formatLastSeen(p.lastSeenAt),
        offlineMinutes:
          status === 'OFFLINE' && p.lastSeenAt
            ? Math.floor((now.getTime() - p.lastSeenAt.getTime()) / 60000)
            : null,
        schedule: isEmptySchedule(schedule) ? '常時稼働' : describeSchedule(schedule),
        withinHoursNow: shouldBeOn,
        playlistNow: preview?.playlistName ?? null,
        playingNow: status === 'ONLINE' ? (p.currentAd?.title ?? null) : null,
        lastError: p.lastError,
        configOkAt: p.clientConfigOkAt ? formatJst(p.clientConfigOkAt) : null,
        issues: issues.map((code) => ({ code, label: ISSUE_LABEL[code] })),
        adminUrl: `/admin/players/${p.id}`,
      };
    });

    let filtered = rows;
    if (input.chainAdminIds?.length) {
      const want = new Set(input.chainAdminIds);
      filtered = filtered.filter((r) => r.chains.some((c) => want.has(c.id)));
    }
    if (input.issues?.length) {
      const want = new Set<string>(input.issues);
      filtered = filtered.filter((r) => r.issues.some((i) => want.has(i.code)));
    } else if (input.onlyIssues) {
      filtered = filtered.filter((r) => r.issues.length > 0);
    }

    const count = (code: Issue) => rows.filter((r) => r.issues.some((i) => i.code === code)).length;
    return {
      nowJst: formatJst(now),
      onlineThresholdMinutes: ONLINE_THRESHOLD_MS / 60000,
      summary: {
        total: rows.length,
        online: rows.filter((r) => r.status === 'ONLINE').length,
        offline: rows.filter((r) => r.status === 'OFFLINE').length,
        withinHoursNow: rows.filter((r) => r.withinHoursNow).length,
        ...Object.fromEntries((Object.keys(ISSUE_LABEL) as Issue[]).map((k) => [k, count(k)])),
      },
      players: filtered,
    };
  },
});

const chainsList = defineOp({
  name: 'chains_list',
  title: 'チェーン (ローカル管理者) の一覧',
  description:
    'チェーン = ローカル管理者アカウント。id・名前・組織名・「自社コンテンツのみ」契約・作成した端末数・店舗管理者数を返す。' +
    'ユーザーがスクール名/チェーン名で端末を指したら、ここで id に解決する。',
  scope: 'read',
  input: z.object({}),
  run: async () => ({ chains: await listChains() }),
});

export const monitoringOps: AdminOp[] = [playersHealth, chainsList];
