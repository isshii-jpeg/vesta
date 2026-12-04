// 停止通知に載せる「原因の見立て」。
//
// 端末が止まったとき、それが当社側 (サーバ障害・アプリの不具合) なのか、先方側 (電源・回線・
// テレビの操作) なのかを、手元にあるデータから切り分ける。使う材料:
//   - 止まる直前に端末が送ってきた状態 (Player.clientStateJson: 休止中か / 本体がスリープか / アプリの版)
//   - 同じ時刻に他の端末も止まったか (全体なら当社のサーバ側、同じ施設なら先方の回線・電源)
//   - 過去 7 日の稼働履歴 (毎日同じ時刻に止まる / 短い断が続く)
//   - 復旧時に本体・アプリが起動し直したか (起動し直していれば電源が切れていた)
// どれも状況証拠なので、確度 (高 / 中 / 低) を付けて根拠と一緒に出す。

import type { Player, PlayerUptimeEvent } from '@prisma/client';
import { prisma } from './prisma';
import { parseClientState, type ClientState } from './player-client-state';
import { isWithinSchedule, parseSchedule, type Schedule } from './schedule';
import { formatJst } from './ad-insertion';

export type DiagnosisSide = 'OURS' | 'SITE' | 'UNKNOWN';
export type DiagnosisConfidence = 'HIGH' | 'MEDIUM' | 'LOW';

export type Diagnosis = {
  side: DiagnosisSide;
  confidence: DiagnosisConfidence;
  // 一言の見立て
  headline: string;
  // 根拠 (見たデータ)
  reasons: string[];
  // 現地 / 当社でやること
  actions: string[];
};

export const DIAGNOSIS_SIDE_LABEL: Record<DiagnosisSide, string> = {
  OURS: '当社システム側',
  SITE: '設置先 (先方) 側',
  UNKNOWN: '判断できず',
};
export const DIAGNOSIS_CONFIDENCE_LABEL: Record<DiagnosisConfidence, string> = {
  HIGH: '確度 高',
  MEDIUM: '確度 中',
  LOW: '確度 低',
};

const MIN = 60_000;
const SIMULTANEOUS_MS = 5 * MIN;
const JST_MS = 9 * 60 * MIN;

// Web 側の回避策 (古い Android アプリに終日稼働のスケジュールを渡す、PR #17) が本番に出た時刻。
// これより後に読み込まれた画面なら、古いアプリでも営業時間外に本体を寝かせない。
const SHELL_SLEEP_WORKAROUND_SINCE = new Date('2026-12-04T09:30:00Z');

// 端末の Android アプリの版。0.2.0 以降は device.appVersion、それより前は UA (常に "0.1") から
function shellVersion(st: ClientState | null): string | null {
  if (st?.device?.appVersion) return st.device.appVersion;
  return /MatchUpAndroidShell\/([\d.]+)/.exec(st?.userAgent ?? '')?.[1] ?? null;
}

function versionLessThan(v: string, major: number, minor: number): boolean {
  const [a = 0, b = 0] = v.split('.').map(Number);
  return a < major || (a === major && b < minor);
}

// 0.3.0 より前の Android アプリの営業時間判定 (分を読み落とし、時だけで見ていた)
function oldShellAwakeAt(schedule: Schedule, t: Date): boolean {
  const j = new Date(t.getTime() + JST_MS);
  const dow = j.getUTCDay();
  const h = j.getUTCHours();
  const inHours = (from: number, to: number) => (from <= to ? h >= from && h < to : h >= from || h < to);
  if (schedule.rules && schedule.rules.length > 0) {
    return schedule.rules.some((r) => r.daysOfWeek.includes(dow) && inHours(r.fromHour, r.toHour));
  }
  if (schedule.daysOfWeek?.length && !schedule.daysOfWeek.includes(dow)) return false;
  if (schedule.timeRanges?.length) return schedule.timeRanges.some((tr) => inHours(tr.fromHour, tr.toHour));
  return true;
}

function minuteOfDayJst(d: Date): number {
  const j = new Date(d.getTime() + JST_MS);
  return j.getUTCHours() * 60 + j.getUTCMinutes();
}

function hhmm(d: Date): string {
  const m = minuteOfDayJst(d);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

type Peer = Pick<Player, 'id' | 'name' | 'location' | 'area' | 'createdById' | 'lastSeenAt'>;

export type DiagnoseInput = {
  player: Player;
  // 止まった時刻 (最終通信)
  stoppedAt: Date;
  now: Date;
  // 全端末 (同時停止の判定用)
  peers: Peer[];
  // 他端末の、stoppedAt 前後に始まったオフライン区間
  peerOfflineStarts: { playerId: string; startedAt: Date }[];
  // この端末の過去 7 日の稼働履歴
  history: Pick<PlayerUptimeEvent, 'type' | 'startedAt' | 'endedAt'>[];
  // 復旧時のみ: 復旧後にアプリ/本体が起動し直したか
  recovery?: { restarted: boolean; deviceUptimeSec: number | null };
};

export function diagnose(input: DiagnoseInput): Diagnosis {
  const { player, stoppedAt, now, peers, history } = input;
  const st = parseClientState(player.clientStateJson);
  const schedule = parseSchedule(player.activeScheduleJson);
  const reasons: string[] = [];
  const facts: string[] = [];

  // ── 前提の事実 (どの見立てでも根拠の後ろに付ける) ──
  const shell = shellVersion(st);
  const model = st?.device?.model ?? /;\s*([^;]+?)\s+Build\//.exec(st?.userAgent ?? '')?.[1] ?? null;
  facts.push(
    `端末: ${model ?? '機種不明'} / ${shell ? `Android アプリ ${shell}` : st?.userAgent ? 'ブラウザ版' : 'アプリ不明'}`,
  );
  const lastState = describeLastState(st);
  if (lastState) facts.push(`止まる直前の状態: ${lastState}`);
  if (player.lastError) facts.push(`端末が報告していたエラー: ${player.lastError.slice(0, 120)}`);

  // ── 1. 全体障害 (当社サーバ側) ──
  const onlineBefore = peers.filter(
    (p) => p.id !== player.id && p.lastSeenAt && p.lastSeenAt.getTime() > stoppedAt.getTime() - 60 * MIN,
  );
  const stoppedTogether = new Set<string>();
  for (const p of onlineBefore) {
    if (p.lastSeenAt && Math.abs(p.lastSeenAt.getTime() - stoppedAt.getTime()) <= SIMULTANEOUS_MS && now.getTime() - p.lastSeenAt.getTime() > 3 * MIN) {
      stoppedTogether.add(p.id);
    }
  }
  for (const e of input.peerOfflineStarts) {
    if (e.playerId !== player.id && Math.abs(e.startedAt.getTime() - stoppedAt.getTime()) <= SIMULTANEOUS_MS) stoppedTogether.add(e.playerId);
  }
  const together = peers.filter((p) => stoppedTogether.has(p.id));
  const placeKey = (p: Peer) => (p.location || p.name).trim();
  const otherPlaces = new Set(together.filter((p) => placeKey(p) !== placeKey(player)).map(placeKey));
  if (together.length >= 2 && together.length + 1 >= Math.ceil((onlineBefore.length + 1) * 0.5) && otherPlaces.size >= 2) {
    return {
      side: 'OURS',
      confidence: 'HIGH',
      headline: '別々の施設の端末がほぼ同時に止まっています。当社のサーバ / 配信側の障害の可能性が高いです。',
      reasons: [
        `${formatJst(stoppedAt)} ±5 分に ${together.length + 1} 台が同時に通信を絶っています (${[player, ...together].map((p) => p.name).slice(0, 6).join('、')}${together.length > 5 ? ' ほか' : ''})`,
        ...facts,
      ],
      actions: ['当社: Vercel / データベースの障害やデプロイ直後の不具合を確認する', '現地での対応は不要の可能性が高い (復旧を待つ)'],
    };
  }
  const operating = peers.filter((p) => p.id !== player.id && p.lastSeenAt && now.getTime() - p.lastSeenAt.getTime() < 3 * MIN).length;
  if (operating > 0) reasons.push(`同じ時刻に他の端末は通信を続けている (いま ${operating} 台が通信中) ので、当社サーバ全体の障害ではない`);

  // ── 2. 同じ施設の端末もそろって止まった (先方の回線・電源) ──
  const samePlace = together.filter((p) => !!player.location && placeKey(p) === placeKey(player));
  if (samePlace.length > 0) {
    return {
      side: 'SITE',
      confidence: 'HIGH',
      headline: '同じ施設の端末がそろって止まっています。施設の回線 (ルーター) か電源の問題の可能性が高いです。',
      reasons: [`同じ施設の ${samePlace.map((p) => p.name).join('、')} も ±5 分以内に止まっている`, ...reasons, ...facts],
      actions: ['現地: ルーター / Wi-Fi のランプ、コンセント・電源タップ、ブレーカーを確認する'],
    };
  }

  // ── 3. 古い Android アプリの休止不具合 (当社アプリ) ──
  // 止まった時点で動いていた画面がいつ読み込まれたか (復旧後に読み込み直していれば、その前の起動)
  const bootedAt =
    player.clientBootedAt && player.clientBootedAt <= stoppedAt
      ? player.clientBootedAt
      : (history
          .filter((e) => e.type === 'APP_START' && e.startedAt <= stoppedAt)
          .sort((a, b) => +b.startedAt - +a.startedAt)[0]?.startedAt ?? null);
  const workaroundActive = bootedAt !== null && bootedAt >= SHELL_SLEEP_WORKAROUND_SINCE;
  if (shell && versionLessThan(shell, 0, 3) && !workaroundActive) {
    const appSleptEarly = !oldShellAwakeAt(schedule, stoppedAt) && isWithinSchedule(schedule, stoppedAt);
    const stoppedOutsideHours = !isWithinSchedule(schedule, stoppedAt);
    if (appSleptEarly || st?.sleeping || stoppedOutsideHours) {
      return {
        side: 'OURS',
        confidence: appSleptEarly || st?.sleeping ? 'HIGH' : 'MEDIUM',
        headline: appSleptEarly
          ? '当社アプリの不具合です。営業時間の「分」を読み落として早めに休止に入り、本体 (スティック) がスリープしました。'
          : '当社アプリの仕様が原因の可能性が高いです。営業時間外にアプリが本体のスリープを許し、営業開始時に本体を起こせていません。',
        reasons: [
          appSleptEarly
            ? `${hhmm(stoppedAt)} に止まった。営業時間内だが、古いアプリは分を見ないのでこの時刻を休止と判定する`
            : stoppedOutsideHours
              ? `営業時間外 (${formatJst(stoppedAt)}) に止まり、そのまま営業時間になっても戻っていない`
              : '止まる直前、アプリは休止 (黒画面) 中だった',
          `この端末の画面は ${bootedAt ? formatJst(bootedAt) : '不明な時刻'} に読み込まれたもので、回避策 (本体を寝かせない) がまだ入っていない`,
          ...reasons,
          ...facts,
        ],
        actions: [
          '現地: テレビに「信号がありません」と出ていたら、テレビの入力切替 (または Fire TV のリモコンのボタン) で本体を起こす',
          '当社: 起きたら管理画面から「リロード」を送り、新しい画面 (回避策入り) にする。根本対応は Android アプリ 0.3.0 への入れ替え',
        ],
      };
    }
  }

  const facts2 = [...reasons, ...facts];

  // ── 4. 復旧時: 起動し直したか (電源断の判定) ──
  if (input.recovery) {
    const up = input.recovery.deviceUptimeSec;
    const downMin = (now.getTime() - stoppedAt.getTime()) / MIN;
    if (up !== null && up < downMin * 60) {
      return {
        side: 'SITE',
        confidence: 'HIGH',
        headline: '本体が起動し直していました。停止中は本体の電源が切れていた (コンセント・電源タップ・停電) と考えられます。',
        reasons: [`本体の起動からの時間が ${Math.round(up / 60)} 分で、停止時間 (約 ${Math.round(downMin)} 分) より短い`, ...facts2],
        actions: ['現地: 本体の電源が抜けやすくないか、電源タップのスイッチ・タイマーで切れていないか確認する'],
      };
    }
    if (input.recovery.restarted) {
      return {
        side: 'SITE',
        confidence: 'MEDIUM',
        headline: '復旧時にアプリが起動し直していました。停止中は本体の電源が切れていた可能性が高いです。',
        reasons: ['復旧時にアプリの起動を記録した (電源が入り直した、または本体が再起動した)', ...facts2],
        actions: ['現地: 閉店作業などで本体・テレビの電源ごと切っていないか確認する'],
      };
    }
  }

  // ── 5. 止まる直前に本体がスリープに入っていた (テレビの電源操作) ──
  if (st?.device?.interactive === false || st?.device?.displayState === 'OFF') {
    return {
      side: 'SITE',
      confidence: 'MEDIUM',
      headline: '止まる直前に本体がスリープに入っていました。テレビの電源を切ったことで本体も連動して寝た可能性が高いです。',
      reasons: ['止まる直前の報告で、本体がスリープ / 画面オフになっていた', ...facts2],
      actions: [
        '現地: テレビの電源を切っていないか確認する。切る運用なら、Fire TV の「HDMI CEC機器コントロール」をオフにすると本体は寝なくなる',
      ],
    };
  }

  // ── 6. 毎日同じ時刻に止まる (閉店作業) ──
  const tMin = minuteOfDayJst(stoppedAt);
  const sameTimeDays = new Set(
    history
      .filter((e) => e.type === 'OFFLINE' && e.endedAt && e.endedAt.getTime() - e.startedAt.getTime() > 60 * MIN)
      .filter((e) => Math.abs(minuteOfDayJst(e.startedAt) - tMin) <= 20 && stoppedAt.getTime() - e.startedAt.getTime() > 12 * 60 * MIN)
      .map((e) => new Date(e.startedAt.getTime() + JST_MS).toISOString().slice(0, 10)),
  );
  if (sameTimeDays.size >= 2) {
    return {
      side: 'SITE',
      confidence: 'MEDIUM',
      headline: `過去 7 日のうち ${sameTimeDays.size} 日、同じ時刻 (${hhmm(stoppedAt)} 前後) に止まっています。閉店作業などで電源やテレビを切っている可能性が高いです。`,
      reasons: [`同じ時刻帯に止まった日: ${[...sameTimeDays].sort().map((d) => d.slice(5)).join('、')}`, ...facts2],
      actions: ['現地: その時刻に電源・テレビを切る作業がないか確認する。営業時間の設定と実際の運用が合っているかも確認する'],
    };
  }

  // ── 7. 短い断が続いている (回線が不安定) ──
  const shortDrops = history.filter(
    (e) => e.type === 'OFFLINE' && e.endedAt && e.endedAt.getTime() - e.startedAt.getTime() < 15 * MIN && now.getTime() - e.startedAt.getTime() < 24 * 60 * MIN,
  ).length;
  if (shortDrops >= 3) {
    return {
      side: 'SITE',
      confidence: 'MEDIUM',
      headline: `直近 24 時間に短い通信断が ${shortDrops} 回あります。設置先の回線 (Wi-Fi) が不安定な可能性が高いです。`,
      reasons: [`15 分未満の通信断が 24 時間で ${shortDrops} 回`, ...facts2],
      actions: ['現地: Wi-Fi の電波 (ルーターとの距離・障害物)、ルーターの再起動、可能なら有線化を検討する'],
    };
  }

  // ── 8. 前触れなく途絶 ──
  const wasPlaying = st?.playback != null && !st?.sleeping;
  return {
    side: wasPlaying ? 'SITE' : 'UNKNOWN',
    confidence: 'LOW',
    headline: wasPlaying
      ? '直前まで正常に再生していて、前触れなく通信が途絶えました。電源が切れたか回線が切れたと考えられます (どちらかは区別できません)。当社サーバは正常です。'
      : '原因を絞り込める材料がありません。電源が切れたか回線が切れた可能性があります。',
    reasons: facts2,
    actions: [
      '現地: テレビに何が映っているか (「信号がありません」なら本体のスリープ / 電源、MatchUp の画面が止まっているなら回線) を確認する',
      '復旧したら、復旧メールで「本体が起動し直したか」から電源断かどうかを判定します',
    ],
  };
}

function describeLastState(st: ClientState | null): string | null {
  if (!st) return null;
  const parts: string[] = [];
  if (st.sleeping) parts.push('アプリは休止 (黒画面) 中');
  else if (st.playback) parts.push(`再生中 (${st.playback.mediaType === 'VIDEO' ? '動画' : '画像'})`);
  else if (st.playback === null) parts.push('再生していない');
  if (st.device?.interactive === false) parts.push('本体スリープ');
  if (st.device?.displayState && st.device.displayState !== 'ON') parts.push(`画面 ${st.device.displayState}`);
  if (st.visibility && st.visibility !== 'visible') parts.push('Player が前面にいない');
  if (st.cache?.lastError) parts.push(`キャッシュのエラー: ${st.cache.lastError.slice(0, 60)}`);
  return parts.length ? parts.join('、') : null;
}

// 停止通知 / 復旧通知の対象について、見立てに必要なデータをまとめて読んで判定する
export async function diagnoseMany(
  rows: { player: Player; since: Date }[],
  now: Date,
  allPlayers: Player[],
  opts: { recovery?: boolean } = {},
): Promise<Map<string, Diagnosis>> {
  const out = new Map<string, Diagnosis>();
  if (rows.length === 0) return out;
  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * MIN);
  const events = await prisma.playerUptimeEvent.findMany({
    where: { startedAt: { gte: weekAgo } },
    select: { playerId: true, type: true, startedAt: true, endedAt: true },
  });
  for (const r of rows) {
    // 停止通知では最終通信、復旧通知では止まった時刻 (今回のオフライン区間の始まり) を使う
    const mine = events.filter((e) => e.playerId === r.player.id);
    let stoppedAt = r.player.lastSeenAt ?? r.since;
    let recovery: DiagnoseInput['recovery'];
    if (opts.recovery) {
      const lastOffline = mine
        .filter((e) => e.type === 'OFFLINE' && e.endedAt && e.endedAt >= r.since)
        .sort((a, b) => +a.startedAt - +b.startedAt)[0];
      stoppedAt = lastOffline?.startedAt ?? r.since;
      const st = parseClientState(r.player.clientStateJson);
      recovery = {
        restarted: mine.some((e) => e.type === 'APP_START' && e.startedAt >= stoppedAt),
        deviceUptimeSec: st?.device?.uptimeSec ?? null,
      };
    }
    try {
      out.set(
        r.player.id,
        diagnose({
          player: r.player,
          stoppedAt,
          now,
          peers: allPlayers,
          peerOfflineStarts: events.filter((e) => e.type === 'OFFLINE').map((e) => ({ playerId: e.playerId, startedAt: e.startedAt })),
          history: mine.filter((e) => e.startedAt < stoppedAt),
          recovery,
        }),
      );
    } catch (e) {
      console.error('[player-down-diagnosis] failed', r.player.id, e);
    }
  }
  return out;
}
