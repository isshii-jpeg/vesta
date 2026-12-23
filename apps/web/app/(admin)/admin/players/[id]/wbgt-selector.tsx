'use client';

import { useMemo, useState } from 'react';
import { WbgtBadge, badgePositionStyle } from '@/components/wbgt-badge';
import { SubmitButton } from '@/components/submit-button';

export type WbgtSourceId = 'MOE' | 'JWA_TOKYO';

export type WbgtSpotOption = {
  wbgtNo: number;
  prefectureName: string;
  subregionName: string;
  spotName: string;
  source: WbgtSourceId;
};

// 東京都だけ取得元を選べる。他県は常に環境省。
const SWITCHABLE_PREFECTURE = '東京都';

function sourceFor(prefecture: string, tokyoSource: WbgtSourceId): WbgtSourceId {
  return prefecture === SWITCHABLE_PREFECTURE ? tokyoSource : 'MOE';
}

type Mode = 'ALWAYS' | 'BETWEEN_ADS' | 'INTERVAL' | 'ALERT_ONLY';
type Position = 'TOP_RIGHT' | 'BOTTOM_RIGHT' | 'TOP_LEFT' | 'BOTTOM_LEFT';
type Size = 'S' | 'M' | 'L' | 'XL';

const SIZE_PRESET_SCALE: Record<Size, number> = { S: 0.75, M: 1, L: 1.5, XL: 2.25 };

type Props = {
  formAction: (formData: FormData) => void;
  prefectures: readonly string[];
  initialEnabled?: boolean;
  initialPrefecture?: string | null;
  // 観測点はコード体系が取得元ごとに違うので、スロットを分けて両方保持する。
  // 表示・編集するのは今アクティブな取得元のほうだけで、もう一方は素通しで保存する。
  initialSpotCode?: number | null;
  initialSpotCodeJwa?: number | null;
  initialPosition?: Position;
  initialSize?: Size;
  initialSizeScale?: number;
  initialShowSpotName?: boolean;
  initialShowLevelLabel?: boolean;
  initialShowCredit?: boolean;
  initialMode?: Mode;
  initialBetweenAdsSec?: number;
  initialIntervalMinutes?: number;
  initialIntervalShowSec?: number;
  initialAlertThreshold?: number;
  // 全観測点 (フィルタはクライアントで実施)。47都道府県 × 平均 18 spot ≒ 865 件、軽量。
  allSpots: WbgtSpotOption[];
  // 東京都の現在の取得元。グローバル管理者が /admin/system/wbgt-source で切り替える。
  tokyoSource: WbgtSourceId;
  // 取得元ごとの表示名 (出典表記の案内に使う)
  sourceLabels: Record<WbgtSourceId, string>;
  // プレビュー用の現在値 (DB から拾った最新)。無ければサンプル値で描画。
  previewWbgtC?: number;
  previewLevel?: 1 | 2 | 3 | 4 | 5;
  previewLevelLabel?: string;
  // 任意でフォーム下部に挿入するブロック (server 側で算出してから渡す)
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
  initialSpotCodeJwa,
  initialPosition = 'TOP_RIGHT',
  initialSize = 'M',
  initialSizeScale = 1,
  initialShowSpotName = true,
  initialShowLevelLabel = true,
  initialShowCredit = true,
  initialMode = 'ALWAYS',
  initialBetweenAdsSec = 5,
  initialIntervalMinutes = 10,
  initialIntervalShowSec = 30,
  initialAlertThreshold = 3,
  allSpots,
  tokyoSource,
  sourceLabels,
  previewWbgtC,
  previewLevel,
  previewLevelLabel,
  previewSlot,
}: Props) {
  const [enabled, setEnabled] = useState<boolean>(initialEnabled);
  const [prefecture, setPrefecture] = useState<string>(initialPrefecture ?? '');
  const [spotCode, setSpotCode] = useState<string>(
    initialSpotCode ? String(initialSpotCode) : '',
  );
  const [spotCodeJwa, setSpotCodeJwa] = useState<string>(
    initialSpotCodeJwa ? String(initialSpotCodeJwa) : '',
  );
  const [position, setPosition] = useState<Position>(initialPosition);
  const [size, setSize] = useState<Size>(initialSize);
  const [sizeScale, setSizeScale] = useState<number>(initialSizeScale);
  const [showSpotName, setShowSpotName] = useState<boolean>(initialShowSpotName);
  const [showLevelLabel, setShowLevelLabel] = useState<boolean>(initialShowLevelLabel);
  const [showCredit, setShowCredit] = useState<boolean>(initialShowCredit);
  const [mode, setMode] = useState<Mode>(initialMode);

  // いま編集対象になっている取得元と、その観測点スロット
  const activeSource = sourceFor(prefecture, tokyoSource);
  const activeSpotCode = activeSource === 'JWA_TOKYO' ? spotCodeJwa : spotCode;
  const setActiveSpotCode = activeSource === 'JWA_TOKYO' ? setSpotCodeJwa : setSpotCode;

  // プレビューの効きを示すための仮の観測点名
  const previewSpotName = useMemo(() => {
    if (!activeSpotCode || !prefecture) return null;
    const spot = allSpots.find(
      (s) => s.source === activeSource && s.wbgtNo === Number(activeSpotCode),
    );
    return spot?.spotName ?? null;
  }, [activeSpotCode, activeSource, prefecture, allSpots]);

  const previewScale = SIZE_PRESET_SCALE[size] * sizeScale;

  const spotsForPref = useMemo(() => {
    if (!prefecture) return [] as WbgtSpotOption[];
    return allSpots
      .filter((s) => s.prefectureName === prefecture && s.source === activeSource)
      .sort((a, b) =>
        a.subregionName === b.subregionName
          ? a.spotName.localeCompare(b.spotName, 'ja')
          : a.subregionName.localeCompare(b.subregionName, 'ja'),
      );
  }, [prefecture, activeSource, allSpots]);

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
            setSpotCodeJwa('');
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
        <span className="text-sm font-medium">
          {activeSource === 'JWA_TOKYO' ? '区市町村 (任意)' : '観測点 (任意)'}
        </span>
        {/* 名前を取得元ごとに変えて、選ばれていない側のスロットは hidden で素通しする。
            こうしておくと取得元を行き来しても相手側の選択が消えない。 */}
        <select
          name={activeSource === 'JWA_TOKYO' ? 'spotCodeJwa' : 'spotCode'}
          value={activeSpotCode}
          onChange={(e) => setActiveSpotCode(e.target.value)}
          disabled={!prefecture}
          className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 text-sm disabled:bg-neutral-50 disabled:text-neutral-400"
        >
          <option value="">
            {activeSource === 'JWA_TOKYO' ? '東京都内で最大値 (推奨)' : '都道府県内で最大値 (推奨)'}
          </option>
          {spotsForPref.map((s) => (
            <option key={s.wbgtNo} value={s.wbgtNo}>
              {s.subregionName !== prefecture.replace(/[県都府]$/, '') &&
              s.subregionName !== prefecture
                ? `[${s.subregionName}] ${s.spotName}`
                : s.spotName}
            </option>
          ))}
        </select>
        <input
          type="hidden"
          name={activeSource === 'JWA_TOKYO' ? 'spotCode' : 'spotCodeJwa'}
          value={activeSource === 'JWA_TOKYO' ? spotCode : spotCodeJwa}
        />
        <span className="mt-1 block text-xs text-neutral-500">
          指定なし: {activeSource === 'JWA_TOKYO' ? '東京都内' : '都道府県内'}の最も高い WBGT
          を表示 (警戒寄り)。指定すると、その地点 1 つの値のみを表示。
        </span>
        <span className="mt-1 block text-xs text-neutral-500">
          データ取得元: {sourceLabels[activeSource]}
          {prefecture === SWITCHABLE_PREFECTURE
            ? ' (東京都はグローバル管理者が取得元を切り替えられます)'
            : ''}
        </span>
      </label>

      <fieldset className="rounded-md border border-neutral-200 bg-neutral-50 p-4">
        <legend className="px-2 text-sm font-medium">見た目</legend>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <span className="text-sm font-medium">表示位置</span>
            <div className="mt-2 grid aspect-video grid-cols-2 grid-rows-2 gap-0 overflow-hidden rounded border border-neutral-300 bg-neutral-900">
              {(['TOP_LEFT', 'TOP_RIGHT', 'BOTTOM_LEFT', 'BOTTOM_RIGHT'] as Position[]).map((pos) => {
                const active = position === pos;
                return (
                  <button
                    key={pos}
                    type="button"
                    onClick={() => setPosition(pos)}
                    className={
                      'flex items-center justify-center text-[10px] transition ' +
                      (active
                        ? 'bg-brand-600/30 text-white ring-1 ring-inset ring-brand-400'
                        : 'text-neutral-500 hover:bg-neutral-800')
                    }
                  >
                    {{ TOP_LEFT: '左上', TOP_RIGHT: '右上', BOTTOM_LEFT: '左下', BOTTOM_RIGHT: '右下' }[pos]}
                  </button>
                );
              })}
            </div>
            <input type="hidden" name="position" value={position} />
          </div>

          <div className="space-y-3">
            <label className="block">
              <span className="text-sm font-medium">サイズプリセット</span>
              <select
                name="size"
                value={size}
                onChange={(e) => setSize(e.target.value as Size)}
                className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
              >
                <option value="S">小</option>
                <option value="M">中</option>
                <option value="L">大</option>
                <option value="XL">特大</option>
              </select>
            </label>
            <label className="block">
              <span className="flex items-center justify-between text-sm font-medium">
                微調整 (倍率)
                <span className="font-mono text-xs text-neutral-500">×{sizeScale.toFixed(2)}</span>
              </span>
              <input
                type="range"
                name="sizeScale"
                min={0.5}
                max={3}
                step={0.1}
                value={sizeScale}
                onChange={(e) => setSizeScale(parseFloat(e.target.value))}
                className="mt-1 w-full"
              />
            </label>
            <div className="space-y-1">
              <span className="text-sm font-medium">表示する項目</span>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name="showSpotName"
                  checked={showSpotName}
                  onChange={(e) => setShowSpotName(e.target.checked)}
                  className="h-4 w-4 rounded border-neutral-300"
                />
                観測点名 (見出し)
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name="showLevelLabel"
                  checked={showLevelLabel}
                  onChange={(e) => setShowLevelLabel(e.target.checked)}
                  className="h-4 w-4 rounded border-neutral-300"
                />
                警戒ラベル (注意/警戒/...)
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name="showCredit"
                  checked={showCredit}
                  onChange={(e) => setShowCredit(e.target.checked)}
                  className="h-4 w-4 rounded border-neutral-300"
                />
                クレジット (データ提供元)
              </label>
              <span className="block text-xs text-neutral-500">
                クレジット非表示は環境省データの出典明記要件をご確認の上で。
              </span>
            </div>
          </div>
        </div>

        {/* ライブプレビュー */}
        <div className="mt-4">
          <span className="text-sm font-medium">プレビュー</span>
          <div
            className="relative mt-2 aspect-video w-full overflow-hidden rounded-md border border-neutral-700"
            style={{
              background:
                'repeating-linear-gradient(45deg,#222,#222 8px,#1a1a1a 8px,#1a1a1a 16px)',
            }}
          >
            <div
              style={{
                position: 'absolute',
                ...badgePositionStyle(position, '8px'),
              }}
            >
              <WbgtBadge
                prefecture={prefecture || '東京都'}
                spotName={previewSpotName ?? '○○観測点'}
                wbgtC={previewWbgtC ?? null}
                level={previewLevel ?? 1}
                levelLabel={previewLevelLabel ?? 'データなし'}
                showSpotName={showSpotName}
                showLevelLabel={showLevelLabel}
                showCredit={showCredit}
                // プレビューは em (親フォントサイズ基準) で実画面とは比率が違うが
                // 相対的な大きさは伝わる。倍率の手応えが分かれば十分。
                scale={previewScale * 0.5}
                unit="em"
              />
            </div>
          </div>
          <p className="mt-1 text-xs text-neutral-500">
            ※ プレビューは比例縮小です。実機 (1920×1080) では vmin 基準で
            実寸が決まります。
          </p>
        </div>
      </fieldset>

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

      <SubmitButton disabled={!canSubmit} pendingText="保存中…">保存</SubmitButton>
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
