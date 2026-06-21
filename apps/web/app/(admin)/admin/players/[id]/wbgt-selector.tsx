'use client';

import { useMemo, useState } from 'react';

export type WbgtSpotOption = {
  wbgtNo: number;
  prefectureName: string;
  subregionName: string;
  spotName: string;
};

type Mode = 'ALWAYS' | 'BETWEEN_ADS' | 'INTERVAL' | 'ALERT_ONLY';
type Position = 'TOP_RIGHT' | 'BOTTOM_RIGHT' | 'TOP_LEFT' | 'BOTTOM_LEFT';
type Size = 'S' | 'M' | 'L';

type Props = {
  formAction: (formData: FormData) => void;
  prefectures: readonly string[];
  initialEnabled?: boolean;
  initialPrefecture?: string | null;
  initialSpotCode?: number | null;
  initialPosition?: Position;
  initialSize?: Size;
  initialMode?: Mode;
  initialBetweenAdsSec?: number;
  initialIntervalMinutes?: number;
  initialIntervalShowSec?: number;
  initialAlertThreshold?: number;
  // 全観測点 (フィルタはクライアントで実施)。47都道府県 × 平均 18 spot ≒ 865 件、軽量。
  allSpots: WbgtSpotOption[];
  // 任意でフォーム下部に挿入するプレビューブロック (server 側で算出してから渡す)
  previewSlot?: React.ReactNode;
};

// WBGT 設定フォーム全体。enabled / 都道府県 / 観測点 / 表示位置 / サイズ / 表示タイミング
// + 保存ボタンを 1 つのクライアントコンポーネントで管理し、不整合な入力 (例: 表示 ON
// なのに都道府県未選択) で保存ボタンを disable する。
export function WbgtConfigForm({
  formAction,
  prefectures,
  initialEnabled = false,
  initialPrefecture,
  initialSpotCode,
  initialPosition = 'TOP_RIGHT',
  initialSize = 'M',
  initialMode = 'ALWAYS',
  initialBetweenAdsSec = 5,
  initialIntervalMinutes = 10,
  initialIntervalShowSec = 30,
  initialAlertThreshold = 3,
  allSpots,
  previewSlot,
}: Props) {
  const [enabled, setEnabled] = useState<boolean>(initialEnabled);
  const [prefecture, setPrefecture] = useState<string>(initialPrefecture ?? '');
  const [spotCode, setSpotCode] = useState<string>(
    initialSpotCode ? String(initialSpotCode) : '',
  );
  const [position, setPosition] = useState<Position>(initialPosition);
  const [size, setSize] = useState<Size>(initialSize);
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

  const missingPrefectureWhenEnabled = enabled && !prefecture;
  const canSubmit = !missingPrefectureWhenEnabled;

  return (
    <form action={formAction} className="space-y-4">
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          name="enabled"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
          className="h-4 w-4 rounded border-neutral-300"
        />
        <span className="text-sm font-medium">この端末で表示する</span>
      </label>

      <label className="block">
        <span className="text-sm font-medium">
          対象の都道府県
          {enabled && <span className="ml-1 text-brand-600">*</span>}
        </span>
        <select
          name="prefecture"
          value={prefecture}
          onChange={(e) => {
            setPrefecture(e.target.value);
            setSpotCode('');
          }}
          className={
            'mt-1 block w-full rounded-md border px-3 py-2 text-sm ' +
            (missingPrefectureWhenEnabled
              ? 'border-brand-400 bg-brand-50'
              : 'border-neutral-300')
          }
        >
          <option value="">— 未選択 —</option>
          {prefectures.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
        {missingPrefectureWhenEnabled && (
          <span className="mt-1 block text-xs text-brand-700">
            表示するには都道府県を選択してください
          </span>
        )}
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

      <div className="grid grid-cols-2 gap-4">
        <label className="block">
          <span className="text-sm font-medium">表示位置</span>
          <select
            name="position"
            value={position}
            onChange={(e) => setPosition(e.target.value as Position)}
            className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
          >
            <option value="TOP_RIGHT">右上</option>
            <option value="BOTTOM_RIGHT">右下</option>
            <option value="TOP_LEFT">左上</option>
            <option value="BOTTOM_LEFT">左下</option>
          </select>
        </label>
        <label className="block">
          <span className="text-sm font-medium">サイズ</span>
          <select
            name="size"
            value={size}
            onChange={(e) => setSize(e.target.value as Size)}
            className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
          >
            <option value="S">小</option>
            <option value="M">中</option>
            <option value="L">大</option>
          </select>
        </label>
      </div>

      <fieldset className="rounded-md border border-neutral-200 bg-neutral-50 p-4">
        <legend className="px-2 text-sm font-medium">表示タイミング</legend>
        <div className="space-y-2">
          <ModeRadio mode={mode} setMode={setMode} value="ALWAYS" label="常時表示" desc="画面に常に表示し続けます" />
          <ModeRadio mode={mode} setMode={setMode} value="BETWEEN_ADS" label="広告が切り替わるタイミングだけ" desc="広告 (またはプレイリスト項目) が切り替わった直後に N 秒だけ表示" />
          <ModeRadio mode={mode} setMode={setMode} value="INTERVAL" label="一定間隔で表示" desc="M 分ごとに N 秒だけ表示" />
          <ModeRadio mode={mode} setMode={setMode} value="ALERT_ONLY" label="警戒以上のときだけ" desc="指定した警戒レベル以上のときだけ常時表示" />
        </div>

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

      {previewSlot}

      <button
        type="submit"
        disabled={!canSubmit}
        className="rounded-md bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
      >
        保存
      </button>
    </form>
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
