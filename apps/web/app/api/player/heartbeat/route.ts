// POST /api/player/heartbeat
// Player から定期的に呼ばれて生存報告 + 現在の再生状態を更新。
// body は任意: { currentAdId?, lastError? } を受け取って Player レコードを更新する。
// レスポンスに sleep フラグを含めることで、営業時間外は端末側で黒画面オーバーレイを出す。
// (将来 Realtime に置き換える時もここを source of truth に)
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { authenticatePlayer } from '@/lib/player-auth';
import { parseSchedule, isWithinSchedule } from '@/lib/schedule';
import { markSeen } from '@/lib/player-uptime';
import { ClientStateSchema } from '@/lib/player-client-state';
import { isOutdatedHeartbeat, maybeEnqueueAutoReload } from '@/lib/player-auto-reload';
import type { Prisma } from '@prisma/client';

export const dynamic = 'force-dynamic';

const BodySchema = z
  .object({
    currentAdId: z.string().nullable().optional(),
    lastError: z.string().max(500).nullable().optional(),
    // 端末が実際に握っている配信内容の自己申告。古いクライアントは送ってこないので
    // 全て optional。未送信のフィールドは既存値を触らない。
    clientPlaylistId: z.string().max(200).nullable().optional(),
    clientFingerprint: z.string().max(100).nullable().optional(),
    clientItemCount: z.number().int().nonnegative().max(10000).nullable().optional(),
    clientConfigOkAt: z.string().datetime().nullable().optional(),
    // アプリ (ページ) の起動時刻。前回と変わっていたら再起動として履歴に残す
    clientBootedAt: z.string().datetime().nullable().optional(),
    // 画面 ON/OFF・再生位置・キャッシュなどの詳細 (lib/player-client-state.ts)
    clientState: z.unknown().optional(),
    // 動かしている Web Player の版 (lib/build-id.ts)。古い Player は送ってこない
    buildId: z.string().max(100).nullable().optional(),
  })
  .partial();

export async function POST(request: Request) {
  const player = await authenticatePlayer(request);
  if (!player) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  let body: z.infer<typeof BodySchema> = {};
  try {
    const raw = await request.json();
    const parsed = BodySchema.safeParse(raw);
    if (parsed.success) body = parsed.data;
  } catch {
    // body 無しの heartbeat (旧形式) も許容
  }

  const data: {
    lastSeenAt: Date;
    currentAdId?: string | null;
    currentAdStartedAt?: Date | null;
    lastError?: string | null;
    clientPlaylistId?: string | null;
    clientFingerprint?: string | null;
    clientItemCount?: number | null;
    clientConfigOkAt?: Date | null;
    clientStateJson?: Prisma.InputJsonValue;
    clientStateAt?: Date;
    clientBootedAt?: Date;
    clientBuildId?: string | null;
  } = { lastSeenAt: new Date() };

  if (body.currentAdId !== undefined) {
    data.currentAdId = body.currentAdId;
    // 再生中の Ad が変わった場合のみ startedAt を更新
    if (body.currentAdId !== player.currentAdId) {
      data.currentAdStartedAt = body.currentAdId ? new Date() : null;
    }
  }
  if (body.lastError !== undefined) {
    data.lastError = body.lastError;
  }
  if (body.buildId !== undefined) data.clientBuildId = body.buildId;
  if (body.clientPlaylistId !== undefined) data.clientPlaylistId = body.clientPlaylistId;
  if (body.clientFingerprint !== undefined) data.clientFingerprint = body.clientFingerprint;
  if (body.clientItemCount !== undefined) data.clientItemCount = body.clientItemCount;
  if (body.clientConfigOkAt !== undefined) {
    data.clientConfigOkAt = body.clientConfigOkAt ? new Date(body.clientConfigOkAt) : null;
  }

  // 詳細状態は形が合うものだけ保存する (壊れた値で管理画面を落とさない)
  if (body.clientState !== undefined) {
    const st = ClientStateSchema.safeParse(body.clientState);
    if (st.success) {
      data.clientStateJson = st.data as Prisma.InputJsonValue;
      data.clientStateAt = data.lastSeenAt;
    }
  }

  // ── 稼働履歴 ── (オフライン区間は markSeen、アプリの再起動はここで記録)
  await markSeen(player, data.lastSeenAt);
  const events: Prisma.PlayerUptimeEventCreateManyInput[] = [];
  if (body.clientBootedAt) {
    const booted = new Date(body.clientBootedAt);
    const prev = player.clientBootedAt;
    // 端末の時計のズレで毎回「再起動」にならないよう 5 秒の遊びを持たせる
    if (!prev || Math.abs(prev.getTime() - booted.getTime()) > 5000) {
      data.clientBootedAt = booted;
      events.push({ playerId: player.id, type: 'APP_START', startedAt: booted });
    }
  }

  await prisma.player.update({
    where: { id: player.id },
    data,
  });
  if (events.length > 0) {
    await prisma.playerUptimeEvent.createMany({ data: events });
  }

  // 営業時間スケジュール判定 (空 schedule = 常時稼働 = sleep=false)
  const schedule = parseSchedule(player.activeScheduleJson);
  const awake = isWithinSchedule(schedule);

  // 古い Player なら (設定が有効なとき) RELOAD を積む。積んだものはこの下ですぐ配信される。
  // 「古い」= 今のデプロイと版が違う (版を送ってこない旧世代も含む)。
  // デプロイしても表示中の端末は読み込み直すまで前の版のままなので、ここで追いつかせる。
  // 失敗しても heartbeat 本体は返す
  if (isOutdatedHeartbeat(body)) {
    await maybeEnqueueAutoReload(player.id, !awake).catch((e) =>
      console.error('[heartbeat] auto reload failed', player.id, e),
    );
  }

  // PENDING のコマンドを ACKED に遷移させて Player に渡す。
  // 同じ heartbeat 内でアトミックに行うため updateMany → findMany の順。
  // 15 分以上 PENDING のままだった古いコマンドは EXPIRED 扱いで配信しない。
  const now = new Date();
  const cutoff = new Date(now.getTime() - 15 * 60 * 1000);
  await prisma.playerCommand.updateMany({
    where: { playerId: player.id, status: 'PENDING', issuedAt: { lt: cutoff } },
    data: { status: 'EXPIRED' },
  });
  await prisma.playerCommand.updateMany({
    where: { playerId: player.id, status: 'PENDING' },
    data: { status: 'ACKED', ackedAt: now },
  });
  const commands = await prisma.playerCommand.findMany({
    where: { playerId: player.id, status: 'ACKED', completedAt: null },
    orderBy: { issuedAt: 'asc' },
    select: { id: true, type: true, payloadJson: true },
  });

  return NextResponse.json({
    ok: true,
    serverTime: new Date().toISOString(),
    sleep: !awake,
    schedule,
    commands,
  });
}
