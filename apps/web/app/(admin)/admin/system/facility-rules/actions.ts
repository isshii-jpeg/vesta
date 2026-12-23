'use server';

import { redirect } from 'next/navigation';
import { requireGlobalAdmin } from '@/lib/auth';
import { getSetting, writeSetting } from '@/lib/app-settings';
import { audit } from '@/lib/audit';
import { enqueueConfigRefreshForPlayers } from '@/lib/player-refresh';
import { prisma } from '@/lib/prisma';

// 制限モードの施設の端末に設定の再取得を積む (区切りや秒数の変更をすぐ届ける)
async function refreshRestrictedPlayers(user: Awaited<ReturnType<typeof requireGlobalAdmin>>) {
  const players = await prisma.player.findMany({
    where: { createdBy: { facilityRestricted: true } },
    select: { id: true },
  });
  await enqueueConfigRefreshForPlayers(players.map((p) => p.id), user);
}

function num(formData: FormData, name: string): number {
  return Number(formData.get(name));
}

export async function saveDayparts(formData: FormData) {
  const user = await requireGlobalAdmin();
  const before = await getSetting('dayparts');
  const next = { morningEndHour: num(formData, 'morningEndHour'), nightStartHour: num(formData, 'nightStartHour') };
  let q: string;
  try {
    await writeSetting('dayparts', next, user);
    await audit({
      user,
      action: 'AD_INSERTION_CHANGED',
      targetKind: 'appSetting',
      targetId: 'dayparts',
      meta: { op: 'dayparts', before, after: next },
    });
    await refreshRestrictedPlayers(user);
    q = 'ok=' + encodeURIComponent('時間帯の区切りを保存しました');
  } catch {
    q = 'error=' + encodeURIComponent('朝の終わりは夜の始まりより前の時刻にしてください');
  }
  redirect(`/admin/system/facility-rules?${q}`);
}

export async function saveTimedInsertion(formData: FormData) {
  const user = await requireGlobalAdmin();
  const rules = await getSetting('adInsertion.rules');
  const timed = {
    facilitySec: num(formData, 'facilitySec'),
    matchupSec: num(formData, 'matchupSec'),
    midRollEverySec: num(formData, 'midRollEverySec'),
    midRollSec: num(formData, 'midRollSec'),
  };
  let q: string;
  try {
    await writeSetting('adInsertion.rules', { ...rules, timed }, user);
    await audit({
      user,
      action: 'AD_INSERTION_CHANGED',
      targetKind: 'appSetting',
      targetId: 'adInsertion.rules',
      meta: { op: 'timed', before: rules.timed, after: timed },
    });
    await refreshRestrictedPlayers(user);
    q = 'ok=' + encodeURIComponent('割り込みの秒数を保存しました');
  } catch {
    q = 'error=' + encodeURIComponent('秒数が範囲外です');
  }
  redirect(`/admin/system/facility-rules?${q}`);
}
