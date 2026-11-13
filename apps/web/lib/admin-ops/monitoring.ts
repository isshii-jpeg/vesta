// 端末の稼働監視 (閲覧のみ)。
//
// 「営業時間内なのにオフライン」「heartbeat は届くのに設定の取得が止まっている」
// 「古い配信内容のまま回っている」などを、管理画面の端末一覧・詳細と同じ判定で洗い出す。

import { z } from 'zod';
import { prisma } from '../prisma';
import { deriveStatus, formatLastSeen, ONLINE_THRESHOLD_MS } from '../player-status';
import { describeSchedule, isEmptySchedule, isWithinSchedule, parseSchedule } from '../schedule';
import { judgePower, parseClientState, POWER_LABEL, type ClientState } from '../player-client-state';
import { loadUptime } from '../player-uptime';
import { signLatestScreenshot } from '../screenshot-storage';
import { formatBytes, formatDuration } from '../media-limits';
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
  SCREEN_OFF_DURING_HOURS: '営業時間内なのに画面が消えている / Player が表示されていない',
  STORAGE_LOW: '端末の空き容量が少ない (長尺動画をキャッシュできない)',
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
    'issues[] に問題の種類 (OFFLINE_DURING_HOURS=営業時間内なのにオフライン, NEVER_CONNECTED, CONFIG_FETCH_FAILING, CONTENT_STALE, REPORTED_ERROR, SCREEN_OFF_DURING_HOURS, STORAGE_LOW) が入る。' +
    'power に「電源・画面」の判定 (PLAYING / ON_IDLE / SCHEDULED_SLEEP / SCREEN_OFF / BACKGROUND / OFFLINE / NEVER_CONNECTED) と、端末アプリの起動時刻・端末の電源が入った時刻 (Android アプリ 0.2.0 以降) が入る。' +
    '「止まっている端末」「つながっていない端末」「電源ついてる?」を聞かれたらまずこれを呼ぶ。' +
    'OFFLINE は電源 OFF とネットワーク断の区別がつかない。HDMI スティック型ではテレビ本体の電源は分からないので、画面を確かめるなら players_screenshot。',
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
      const state = parseClientState(p.clientStateJson);
      const power = judgePower({
        online: status === 'ONLINE',
        everConnected: p.lastSeenAt !== null,
        withinHours: shouldBeOn,
        state,
      });
      if (shouldBeOn && (power === 'SCREEN_OFF' || power === 'BACKGROUND')) {
        issues.push('SCREEN_OFF_DURING_HOURS');
      }
      const dev = state?.device ?? null;
      if (
        status === 'ONLINE' &&
        ((dev?.freeStorageBytes != null && dev.freeStorageBytes < 2 * 1024 ** 3) ||
          /空き容量不足/.test(state?.cache?.lastError ?? ''))
      ) {
        issues.push('STORAGE_LOW');
      }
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
        power: {
          code: power,
          label: POWER_LABEL[power],
          ...describeDevice(state, now),
          appStartedAt: p.clientBootedAt ? formatJst(p.clientBootedAt) : null,
          lastScreenshot: p.lastScreenshotAt ? formatJst(p.lastScreenshotAt) : null,
        },
        playback: status === 'ONLINE' ? describePlayback(state, p.currentAd?.title ?? null) : null,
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
        playing: rows.filter((r) => r.power.code === 'PLAYING').length,
        offline: rows.filter((r) => r.status === 'OFFLINE').length,
        withinHoursNow: rows.filter((r) => r.withinHoursNow).length,
        ...Object.fromEntries((Object.keys(ISSUE_LABEL) as Issue[]).map((k) => [k, count(k)])),
      },
      players: filtered,
    };
  },
});

// 端末自身の電源・画面の状態 (Android アプリが報告する分)
function describeDevice(state: ClientState | null, now: Date) {
  const dev = state?.device ?? null;
  return {
    appStartedAt: null as string | null, // 呼び出し側で上書き
    deviceOnSince:
      dev?.uptimeSec != null ? formatJst(new Date(now.getTime() - dev.uptimeSec * 1000)) : null,
    screen:
      dev?.interactive === undefined && dev?.displayState === undefined
        ? '不明 (Android アプリ 0.2.0 未満 / ブラウザ版)'
        : dev?.interactive === false || dev?.displayState === 'OFF'
          ? 'OFF'
          : 'ON',
    appVisible: state?.visibility ? state.visibility === 'visible' : null,
    freeStorage: dev?.freeStorageBytes != null ? formatBytes(dev.freeStorageBytes) : null,
    model: dev?.model ?? null,
    appVersion: dev?.appVersion ?? null,
  };
}

function describePlayback(state: ClientState | null, title: string | null) {
  const pb = state?.playback ?? null;
  if (!pb) return title ? { title } : null;
  return {
    title,
    adId: pb.adId,
    position: pb.positionSec != null ? formatDuration(pb.positionSec) : null,
    segment: pb.segmentIndex != null && pb.segmentCount ? `${pb.segmentIndex + 1}/${pb.segmentCount}` : null,
    isInsertedAd: pb.inserted,
    streaming: pb.streaming,
    longVideoDownload: state?.cache?.downloadingAdId
      ? `${formatBytes(state.cache.downloadedBytes)}${
          state.cache.downloadTotalBytes ? ` / ${formatBytes(state.cache.downloadTotalBytes)}` : ''
        }`
      : null,
    cacheError: state?.cache?.lastError ?? null,
  };
}

// ── 稼働履歴 ──────────────────────────────────────────────────

const playersUptime = defineOp({
  name: 'players_uptime',
  title: '端末の稼働履歴 (いつ落ちていたか・いつ起動したか)',
  description:
    '直近 days 日の、オフラインだった区間 (電源 OFF / 回線断。3 分以上通信が途切れた区間)、Player アプリの起動 (電源投入・再起動) の時刻、' +
    '営業時間内に落ちていた合計時間と営業時間中の稼働率を返す。「昨日何時に電源が入った?」「今週落ちてた時間は?」に答える。' +
    '履歴はこの機能の導入以降の分だけ。playerIds 省略で全端末 (区間の多い順)。',
  scope: 'read',
  input: z.object({
    playerIds: z.array(z.string()).optional().describe('端末 id (players_list / players_health)。省略で全端末'),
    days: z.number().int().min(1).max(30).optional().describe('何日分 (既定 7)'),
  }),
  run: async ({ playerIds, days }) => {
    const now = new Date();
    const d = days ?? 7;
    const players = await prisma.player.findMany({
      where: playerIds?.length ? { id: { in: playerIds } } : {},
      select: { id: true, name: true, location: true, lastSeenAt: true, activeScheduleJson: true },
      orderBy: { name: 'asc' },
    });
    const periodStart = new Date(now.getTime() - d * 24 * 60 * 60 * 1000);
    const rows = await Promise.all(
      players.map(async (p) => {
        const u = await loadUptime(p, d, now);
        const schedule = parseSchedule(p.activeScheduleJson);
        // 営業時間内に落ちていた分 (1 分刻みで数える。スケジュールは現在の設定で判定)
        const inHours = (from: Date, to: Date) => {
          let n = 0;
          const start = Math.max(from.getTime(), periodStart.getTime());
          for (let t = start; t < to.getTime(); t += 60_000) {
            if (isWithinSchedule(schedule, new Date(t))) n++;
          }
          return n;
        };
        let scheduledMinutes = 0;
        for (let t = periodStart.getTime(); t < now.getTime(); t += 60_000) {
          if (isWithinSchedule(schedule, new Date(t))) scheduledMinutes++;
        }
        const offline = u.offline.map((o) => ({
          from: formatJst(o.from),
          to: o.to ? formatJst(o.to) : '(いまもオフライン)',
          minutes: o.minutes,
          minutesInHours: inHours(o.from, o.to ?? now),
        }));
        const offlineInHours = offline.reduce((s, o) => s + o.minutesInHours, 0);
        return {
          id: p.id,
          name: p.name,
          location: p.location,
          offlineCount: offline.length,
          totalOfflineMinutes: u.totalOfflineMinutes,
          offlineMinutesInHours: offlineInHours,
          availabilityInHoursPercent:
            scheduledMinutes > 0
              ? Math.round(((scheduledMinutes - offlineInHours) / scheduledMinutes) * 1000) / 10
              : null,
          offline,
          appStarts: u.appStarts.map(formatJst),
          adminUrl: `/admin/players/${p.id}`,
        };
      }),
    );
    rows.sort((a, b) => b.offlineMinutesInHours - a.offlineMinutesInHours || b.offlineCount - a.offlineCount);
    return { nowJst: formatJst(now), days: d, players: rows };
  },
});

// ── 画面のスクリーンショット ─────────────────────────────────────

const playersScreenshot = defineOp({
  name: 'players_screenshot',
  title: '端末の画面 (最新のスクリーンショット)',
  description:
    '端末が 20 秒ごとに送っている画面のスクリーンショット (Android アプリのみ) の取得時刻と、2 分有効の画像 URL を返す。' +
    '「本当に映っているか」「何が出ているか」を確かめるときに使う。MCP では画像そのものが返る。',
  scope: 'read',
  input: z.object({ playerId: z.string().min(1).describe('端末 id') }),
  run: async ({ playerId }) => {
    const p = await prisma.player.findUnique({
      where: { id: playerId },
      select: { id: true, name: true, lastScreenshotAt: true },
    });
    if (!p) throw new Error('端末が見つかりません');
    if (!p.lastScreenshotAt) {
      return {
        playerId: p.id,
        name: p.name,
        capturedAt: null,
        imageUrl: null,
        note: 'スクリーンショットがありません (ブラウザ版 Player は送れません。Android アプリのみ)',
      };
    }
    const url = await signLatestScreenshot(p.id, 120);
    return {
      playerId: p.id,
      name: p.name,
      capturedAt: formatJst(p.lastScreenshotAt),
      ageSec: Math.round((Date.now() - p.lastScreenshotAt.getTime()) / 1000),
      imageUrl: url,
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

export const monitoringOps: AdminOp[] = [playersHealth, playersUptime, playersScreenshot, chainsList];
