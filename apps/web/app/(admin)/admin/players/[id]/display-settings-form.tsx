'use client';

// 端末詳細「画面設定」: 比率・回転・回転方式・既定のはめ方・余白の背景。
// 保存すると config 再取得コマンドが積まれ、次の heartbeat (最大 60 秒) で端末に反映される。

import { useState } from 'react';
import { SubmitButton } from '@/components/submit-button';
import {
  ASPECT_PRESETS,
  FIT_LABELS,
  FITS,
  aspectRatio,
  normalizeAspect,
  type DisplayConfig,
} from '@/lib/display';
import { updatePlayerDisplay } from '../actions';

export type ReportedScreen = {
  // 物理ピクセル (CSS px × devicePixelRatio)
  w: number;
  h: number;
  dpr: number | null;
  applied: 'NONE' | 'CSS' | 'APP' | 'APP_UNSUPPORTED' | null;
};

const PRESET_KEYS: string[] = ASPECT_PRESETS.map((p) => p.key);

export function DisplaySettingsForm({
  playerId,
  display,
  reported,
  warnings,
}: {
  playerId: string;
  display: DisplayConfig;
  reported: ReportedScreen | null;
  warnings: string[];
}) {
  const initialPreset = PRESET_KEYS.includes(display.aspect) ? display.aspect : 'custom';
  const [preset, setPreset] = useState(initialPreset);
  const [customW, setCustomW] = useState(initialPreset === 'custom' ? display.aspect.split(':')[0] : '');
  const [customH, setCustomH] = useState(initialPreset === 'custom' ? display.aspect.split(':')[1] : '');
  const [rotation, setRotation] = useState<number>(display.rotation);
  const [bg, setBg] = useState(
    display.background === 'black' || display.background === 'blur' ? display.background : 'color',
  );

  const current =
    preset === 'custom' ? normalizeAspect(`${customW}:${customH}`) ?? '16:9' : preset;

  const useReported = () => {
    if (!reported) return;
    const key = normalizeAspect(`${reported.w}:${reported.h}`);
    if (!key) return;
    // 画面を CSS で回す設定なら、端末の出力 (横) を回した後の形が面になる
    const sideways = rotation === 90 || rotation === 270;
    const [w, h] = key.split(':');
    const swapped = sideways && reported.applied === 'CSS';
    const k = swapped ? `${h}:${w}` : key;
    if (PRESET_KEYS.includes(k)) {
      setPreset(k);
    } else {
      setPreset('custom');
      setCustomW(swapped ? String(reported.h) : String(reported.w));
      setCustomH(swapped ? String(reported.w) : String(reported.h));
    }
  };

  return (
    <div className="mt-4 space-y-5">
      {!display.configured && (
        <p className="rounded-md bg-neutral-50 px-3 py-2 text-sm text-neutral-600">
          未設定です。今は 16:9 の横画面として、素材を画面いっぱいに収めて表示しています。回転は端末の右下ボタン (3 回タップ) で現地設定されたままです。
        </p>
      )}
      {warnings.length > 0 && (
        <ul className="space-y-1 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          {warnings.map((w) => (
            <li key={w}>⚠ {w}</li>
          ))}
        </ul>
      )}

      <form action={updatePlayerDisplay.bind(null, playerId)} className="space-y-5">
        <fieldset>
          <legend className="text-sm font-medium">画面の比率</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {[...ASPECT_PRESETS, { key: 'custom', label: 'カスタム' }].map((p) => {
              const r = p.key === 'custom' ? null : aspectRatio(p.key);
              const selected = preset === p.key;
              return (
                <label
                  key={p.key}
                  className={
                    'flex w-24 cursor-pointer flex-col items-center gap-1.5 rounded-md border px-2 py-2 text-xs ' +
                    (selected ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-neutral-200 hover:border-neutral-400')
                  }
                >
                  <input
                    type="radio"
                    name="aspectPreset"
                    value={p.key}
                    checked={selected}
                    onChange={() => setPreset(p.key)}
                    className="sr-only"
                  />
                  <span className="flex h-10 w-10 items-center justify-center">
                    {r ? (
                      <span
                        className="block rounded-sm border border-neutral-500 bg-neutral-200"
                        style={r >= 1 ? { width: 40, height: 40 / r } : { width: 40 * r, height: 40 }}
                      />
                    ) : (
                      <span className="text-base text-neutral-500">W×H</span>
                    )}
                  </span>
                  {p.label}
                </label>
              );
            })}
          </div>
          {preset === 'custom' && (
            <div className="mt-2 flex items-center gap-2 text-sm">
              <input
                name="customW"
                inputMode="numeric"
                value={customW}
                onChange={(e) => setCustomW(e.target.value)}
                placeholder="1080"
                className="w-24 rounded-md border border-neutral-300 px-2 py-1"
              />
              <span>×</span>
              <input
                name="customH"
                inputMode="numeric"
                value={customH}
                onChange={(e) => setCustomH(e.target.value)}
                placeholder="1920"
                className="w-24 rounded-md border border-neutral-300 px-2 py-1"
              />
              <span className="text-neutral-500">(ピクセル数か比率)</span>
            </div>
          )}
          {reported && (
            <p className="mt-2 text-xs text-neutral-500">
              端末が申告した画面: {reported.w}×{reported.h}
              {reported.dpr ? ` (表示倍率 ${reported.dpr})` : ''}{' '}
              <button type="button" onClick={useReported} className="text-brand-700 underline">
                この値を使う
              </button>
            </p>
          )}
        </fieldset>

        <div className="grid gap-5 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="font-medium">設置の回転</span>
            <select
              name="rotation"
              value={rotation}
              onChange={(e) => setRotation(Number(e.target.value))}
              className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2"
            >
              <option value={0}>0° (そのまま)</option>
              <option value={90}>90° (右に回して縦置き)</option>
              <option value={180}>180° (上下逆)</option>
              <option value={270}>270° (左に回して縦置き)</option>
            </select>
          </label>

          <fieldset className="text-sm">
            <legend className="font-medium">回転のさせ方</legend>
            <label className="mt-1 flex items-start gap-2">
              <input type="radio" name="rotateBy" value="APP" defaultChecked={display.rotateBy === 'APP'} className="mt-1" />
              <span>
                Android アプリで回す (推奨)
                <span className="block text-xs text-neutral-500">端末の OS が画面を回します。動画が滑らかです。</span>
              </span>
            </label>
            <label className="mt-1 flex items-start gap-2">
              <input type="radio" name="rotateBy" value="CSS" defaultChecked={display.rotateBy === 'CSS'} className="mt-1" />
              <span>
                プレイヤー画面ごと回す
                <span className="block text-xs text-neutral-500">
                  Fire TV / Android TV スティックなど、OS で回転できない端末向け。非力な端末では動画がカクつくことがあります。
                </span>
              </span>
            </label>
          </fieldset>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="font-medium">素材の既定のはめ方</span>
            <select
              name="defaultFit"
              defaultValue={display.defaultFit}
              className="mt-1 block w-full rounded-md border border-neutral-300 px-3 py-2"
            >
              {FITS.map((f) => (
                <option key={f} value={f}>
                  {FIT_LABELS[f]}
                </option>
              ))}
            </select>
            <span className="mt-1 block text-xs text-neutral-500">素材側で指定が無いときに使います。</span>
          </label>

          <fieldset className="text-sm">
            <legend className="font-medium">余白の背景</legend>
            <div className="mt-1 flex flex-wrap items-center gap-3">
              {(
                [
                  ['black', '黒'],
                  ['blur', '素材をぼかす (画像のみ)'],
                  ['color', '色を指定'],
                ] as const
              ).map(([v, label]) => (
                <label key={v} className="flex items-center gap-1.5">
                  <input type="radio" name="background" value={v} checked={bg === v} onChange={() => setBg(v)} />
                  {label}
                </label>
              ))}
              {bg === 'color' && (
                <input
                  type="color"
                  name="backgroundColor"
                  defaultValue={display.background.startsWith('#') ? display.background : '#000000'}
                  className="h-8 w-12 rounded border border-neutral-300"
                />
              )}
            </div>
          </fieldset>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div
            className="flex items-center justify-center rounded bg-neutral-900 text-[10px] text-neutral-400"
            style={
              aspectRatio(current) >= 1
                ? { width: 96, height: 96 / aspectRatio(current) }
                : { width: 96 * aspectRatio(current), height: 96 }
            }
          >
            {current}
          </div>
          <SubmitButton pendingText="保存中…">保存</SubmitButton>
          <span className="text-xs text-neutral-500">保存すると次の heartbeat (最大 60 秒) で端末に反映されます。</span>
        </div>
      </form>

      {display.configured && (
        <form action={updatePlayerDisplay.bind(null, playerId)}>
          <input type="hidden" name="reset" value="1" />
          <SubmitButton pendingText="戻しています…" variant="secondary" size="sm">
            未設定に戻す
          </SubmitButton>
        </form>
      )}
    </div>
  );
}
