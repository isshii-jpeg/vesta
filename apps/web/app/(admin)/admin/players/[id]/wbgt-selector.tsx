'use client';

import { useMemo, useState } from 'react';

export type WbgtSpotOption = {
  wbgtNo: number;
  prefectureName: string;
  subregionName: string;
  spotName: string;
};

type Props = {
  prefectures: readonly string[];
  initialPrefecture?: string | null;
  initialSpotCode?: number | null;
  // 全観測点 (フィルタはクライアントで実施)。47都道府県 × 平均 18 spot ≒ 865 件、軽量。
  allSpots: WbgtSpotOption[];
};

// 都道府県セレクト + 観測点セレクトの 2 段。観測点は「都道府県内で最大値」(= 未指定) が先頭。
export function WbgtPrefSpotSelector({
  prefectures,
  initialPrefecture,
  initialSpotCode,
  allSpots,
}: Props) {
  const [prefecture, setPrefecture] = useState<string>(initialPrefecture ?? '');
  const [spotCode, setSpotCode] = useState<string>(
    initialSpotCode ? String(initialSpotCode) : '',
  );

  const spotsForPref = useMemo(() => {
    if (!prefecture) return [] as WbgtSpotOption[];
    return allSpots
      .filter((s) => s.prefectureName === prefecture)
      .sort((a, b) =>
        a.subregionName === b.subregionName
          ? a.spotName.localeCompare(b.spotName, 'ja')
          : a.subregionName.localeCompare(b.subregionName, 'ja'),
      );
  }, [prefecture, allSpots]);

  return (
    <>
      <label className="block">
        <span className="text-sm font-medium">対象の都道府県</span>
        <select
          name="prefecture"
          value={prefecture}
          onChange={(e) => {
            setPrefecture(e.target.value);
            // 都道府県が変わったら観測点はリセット
            setSpotCode('');
          }}
          className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
        >
          <option value="">— 未選択 —</option>
          {prefectures.map((p) => (
            <option key={p} value={p}>{p}</option>
          ))}
        </select>
      </label>

      <label className="block">
        <span className="text-sm font-medium">観測点 (任意)</span>
        <select
          name="spotCode"
          value={spotCode}
          onChange={(e) => setSpotCode(e.target.value)}
          disabled={!prefecture}
          className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 text-sm disabled:bg-neutral-50 disabled:text-neutral-400"
        >
          <option value="">都道府県内で最大値 (推奨)</option>
          {spotsForPref.map((s) => (
            <option key={s.wbgtNo} value={s.wbgtNo}>
              {s.subregionName !== prefecture.replace(/[県都府]$/, '') &&
              s.subregionName !== prefecture
                ? `[${s.subregionName}] ${s.spotName}`
                : s.spotName}
            </option>
          ))}
        </select>
        <span className="mt-1 block text-xs text-neutral-500">
          指定なし: 都道府県内の最も高い WBGT を表示 (警戒寄り)。
          観測点を指定すると、その地点 1 つの値のみを表示。
        </span>
      </label>
    </>
  );
}
