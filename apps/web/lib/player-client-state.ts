// 端末が heartbeat で送ってくる詳細状態 (Player.clientStateJson)。
//
// 「電源は入っているか」「画面は点いているか」「いま何をどこまで再生しているか」を
// 管理画面・管理 API (MCP) から答えるためのもの。Web Player が自分で分かる範囲と、
// Android アプリ (MatchUpBridge.getDeviceState) が分かる範囲を合わせて送る。
// 古い端末は送ってこない / 一部だけのこともあるので、全項目 optional で受ける。

import { z } from 'zod';

export const DeviceStateSchema = z
  .object({
    // Android: PowerManager.isInteractive() — 端末 (スティック/ボックス) がスリープしていない
    interactive: z.boolean().optional(),
    // Android: Display.getState() — 'ON' | 'OFF' | 'DOZE' | 'UNKNOWN'
    displayState: z.string().max(20).optional(),
    // アプリが画面の消灯 (営業時間外の黒画面・輝度 0) をしているか
    appScreenSleeping: z.boolean().optional(),
    appVersion: z.string().max(40).optional(),
    androidVersion: z.string().max(40).optional(),
    model: z.string().max(80).optional(),
    // 端末が起動してからの秒数 (SystemClock.elapsedRealtime)。電源が入った時刻が分かる
    uptimeSec: z.number().nonnegative().optional(),
    freeStorageBytes: z.number().nonnegative().optional(),
    totalStorageBytes: z.number().nonnegative().optional(),
  })
  .partial();
export type DeviceState = z.infer<typeof DeviceStateSchema>;

export const ClientStateSchema = z
  .object({
    v: z.literal(1),
    // document.visibilityState: 'visible' 以外なら Player が裏に回っている
    visibility: z.string().max(20).optional(),
    // 営業時間外の黒画面中か (Web Player の判定)
    sleeping: z.boolean().optional(),
    playback: z
      .object({
        adId: z.string().max(100),
        mediaType: z.string().max(10),
        positionSec: z.number().nonnegative().nullable(),
        segmentIndex: z.number().int().nonnegative().nullable(),
        segmentCount: z.number().int().positive().nullable(),
        inserted: z.boolean(),
        streaming: z.boolean(),
      })
      .nullable()
      .optional(),
    cache: z
      .object({
        count: z.number().int().nonnegative(),
        bytes: z.number().nonnegative(),
        // 長尺動画の裏キャッシュ
        downloadingAdId: z.string().max(100).nullable(),
        downloadedBytes: z.number().nonnegative(),
        downloadTotalBytes: z.number().nonnegative().nullable(),
        queued: z.number().int().nonnegative(),
        lastError: z.string().max(300).nullable(),
      })
      .optional(),
    storage: z
      .object({
        usage: z.number().nonnegative(),
        quota: z.number().nonnegative(),
        persisted: z.boolean(),
      })
      .nullable()
      .optional(),
    device: DeviceStateSchema.nullable().optional(),
    screen: z.object({ w: z.number(), h: z.number() }).optional(),
    // 画面の物理ピクセル / CSS ピクセル (screen × dpr が実際の解像度)
    dpr: z.number().positive().max(10).optional(),
    // 画面設定の回転をどう適用したか (runtime.tsx の displayAppliedRef)
    displayApplied: z.enum(['NONE', 'CSS', 'APP', 'APP_UNSUPPORTED']).optional(),
    userAgent: z.string().max(300).optional(),
  })
  .partial()
  .extend({ v: z.literal(1) });
export type ClientState = z.infer<typeof ClientStateSchema>;

export function parseClientState(raw: unknown): ClientState | null {
  const r = ClientStateSchema.safeParse(raw);
  return r.success ? r.data : null;
}

// ── 「電源・画面」の判定 ─────────────────────────────────────────
//
// 分かること / 分からないことをはっきり分けて返す。HDMI スティック型の端末では、
// テレビ本体の電源 (HDMI の先) はアプリから見えない。アプリが見えるのは端末自身の状態だけ。

export type PowerVerdict =
  | 'PLAYING' // 通信あり・画面点灯・再生中
  | 'ON_IDLE' // 通信あり・画面点灯だが再生していない (配信待ち / ダウンロード中 / エラー)
  | 'SCHEDULED_SLEEP' // 営業時間外で意図どおり消灯中
  | 'SCREEN_OFF' // 通信はあるのに画面が消えている (営業時間内なら異常)
  | 'BACKGROUND' // 端末は動いているが Player アプリが前面にいない
  | 'OFFLINE' // 3 分以上通信なし = 電源 OFF かネットワーク断 (区別はできない)
  | 'NEVER_CONNECTED';

export const POWER_LABEL: Record<PowerVerdict, string> = {
  PLAYING: '稼働中 (画面点灯・再生中)',
  ON_IDLE: '電源は入っているが再生していない',
  SCHEDULED_SLEEP: '営業時間外のため消灯中 (正常)',
  SCREEN_OFF: '通信はあるが画面が消えている',
  BACKGROUND: '端末は動いているが Player アプリが表示されていない',
  OFFLINE: '通信なし (電源 OFF またはネットワーク断)',
  NEVER_CONNECTED: '一度も接続していない',
};

export function judgePower(input: {
  online: boolean;
  everConnected: boolean;
  withinHours: boolean;
  state: ClientState | null;
}): PowerVerdict {
  if (!input.everConnected) return 'NEVER_CONNECTED';
  if (!input.online) return 'OFFLINE';
  const st = input.state;
  if (st?.sleeping || st?.device?.appScreenSleeping) return 'SCHEDULED_SLEEP';
  if (!input.withinHours) return 'SCHEDULED_SLEEP';
  if (st?.device?.interactive === false || st?.device?.displayState === 'OFF') return 'SCREEN_OFF';
  if (st?.visibility && st.visibility !== 'visible') return 'BACKGROUND';
  if (st && st.playback === null) return 'ON_IDLE';
  return 'PLAYING';
}
