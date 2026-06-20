'use client';

import { useMemo, useState } from 'react';

export type WbgtSpotOption = {
  wbgtNo: number;
  prefectureName: string;
  subregionName: string;
  spotName: string;
};

type Mode = 'ALWAYS' | 'BETWEEN_ADS' | 'INTERVAL' | 'ALERT_ONLY';

type Props = {
  prefectures: readonly string[];
  initialPrefecture?: string | null;
  initialSpotCode?: number | null;
  initialMode?: Mode;
  initialBetweenAdsSec?: number;
  initialIntervalMinutes?: number;
  initialIntervalShowSec?: number;
  initialAlertThreshold?: number;
  // 全観測点 (フィルタはクライアントで実施)。47都道府県 × 平均 18 spot ≒ 865 件、軽量。
  allSpots: WbgtSpotOption[];
};

// 都道府県セレクト + 観測点セレクト + 表示タイミング (mode) の組合せ。
export function WbgtPrefSpotSelector({
  prefectures,
  initialPrefecture,
  initialSpotCode,
  initialMode = 'ALWAYS',
  initialBetweenAdsSec = 5,
  initialIntervalMinutes = 10,
  initialIntervalShowSec = 30,
  initialAlertThreshold = 3,
  allSpots,
}: Props) {
  const [prefecture, setPrefecture] = useState<string>(initialPrefecture ?? '');
  const [spotCode, setSpotCode] = useState<string>(
    initialSpotCode ? String(initialSpotCode) : '',
  );
  const [mode, setMode] = useState<Mode>(initialMode);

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

      <fieldset className="rounded-md border border-neutral-200 bg-neutral-50 p-4">
        <legend className="px-2 text-sm font-medium">表示タイミング</legend>
        <div className="space-y-2">
          <ModeRadio mode={mode} setMode={setMode} value="ALWAYS" label="常時表示" desc="画面に常に表示し続けます" />
          <ModeRadio mode={mode} setMode={setMode} value="BETWEEN_ADS" label="広告が切り替わるタイミングだけ" desc="広告 (またはプレイリスト項目) が切り替わった直後に N 秒だけ表示" />
          <ModeRadio mode={mode} setMode={setMode} value="INTERVAL" label="一定間隔で表示" desc="M 分ごとに N 秒だけ表示" />
          <ModeRadio mode={mode} setMode={setMode} value="ALERT_ONLY" label="警戒以上のときだけ" desc="指定した警戒レベル以上のときだけ常時表示" />
        </div>

        {/* 追加パラメータは hidden field でも常に送れるよう全部の <input> を残す。
            可視/不可視は mode に応じて切替 */}
        <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
          {mode === 'BETWEEN_ADS' && (
            <label className="col-span-2 flex items-center gap-2">
              <span>切替後の表示秒数:</span>
              <input
                type="number"
                name="betweenAdsSec"
                min={1}
                max={60}
                defaultValue={initialBetweenAdsSec}
                className="w-20 rounded border border-neutral-300 px-2 py-1 text-right"
              />
              <span className="text-neutral-500">秒</span>
            </label>
          )}
          {mode === 'INTERVAL' && (
            <>
              <label className="flex items-center gap-2">
                <span>間隔:</span>
                <input
                  type="number"
                  name="intervalMinutes"
                  min={1}
                  max={180}
                  defaultValue={initialIntervalMinutes}
                  className="w-20 rounded border border-neutral-300 px-2 py-1 text-right"
                />
                <span className="text-neutral-500">分ごと</span>
              </label>
              <label className="flex items-center gap-2">
                <span>1回あたり:</span>
                <input
                  type="number"
                  name="intervalShowSec"
                  min={1}
                  max={300}
                  defaultValue={initialIntervalShowSec}
                  className="w-20 rounded border border-neutral-300 px-2 py-1 text-right"
                />
                <span className="text-neutral-500">秒表示</span>
              </label>
            </>
          )}
          {mode === 'ALERT_ONLY' && (
            <label className="col-span-2 flex items-center gap-2">
              <span>このレベル以上で表示:</span>
              <select
                name="alertThreshold"
                defaultValue={initialAlertThreshold}
                className="rounded border border-neutral-300 px-2 py-1"
              >
                <option value={2}>注意 (21℃)</option>
                <option value={3}>警戒 (25℃)</option>
                <option value={4}>厳重警戒 (28℃)</option>
                <option value={5}>危険 (31℃)</option>
              </select>
            </label>
          )}
        </div>

        {/* mode 以外の hidden 値は常時送出 (mode 変更で値が消えないように) */}
        <input type="hidden" name="mode" value={mode} />
        {mode !== 'BETWEEN_ADS' && (
          <input type="hidden" name="betweenAdsSec" value={initialBetweenAdsSec} />
        )}
        {mode !== 'INTERVAL' && (
          <>
            <input type="hidden" name="intervalMinutes" value={initialIntervalMinutes} />
            <input type="hidden" name="intervalShowSec" value={initialIntervalShowSec} />
          </>
        )}
        {mode !== 'ALERT_ONLY' && (
          <input type="hidden" name="alertThreshold" value={initialAlertThreshold} />
        )}
      </fieldset>
    </>
  );
}

function ModeRadio({
  mode,
  setMode,
  value,
  label,
  desc,
}: {
  mode: Mode;
  setMode: (m: Mode) => void;
  value: Mode;
  label: string;
  desc: string;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2 rounded-md p-2 hover:bg-white">
      <input
        type="radio"
        name="mode-display"
        value={value}
        checked={mode === value}
        onChange={() => setMode(value)}
        className="mt-1 h-4 w-4"
      />
      <div>
        <div className="text-sm font-medium">{label}</div>
        <div className="text-xs text-neutral-500">{desc}</div>
      </div>
    </label>
  );
}
