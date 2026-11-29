// 長尺動画の解析 (ffmpeg)。cron (/api/cron/analyze-media) から 1 本ずつ呼ぶ。
//
// 取るもの:
//   - 実尺            … アップロード時にブラウザが読んだ値より信頼できる
//   - 自然な切れ目    … 無音 / シーン転換 / 暗転 → lib/ad-breaks.ts の候補
//   - ラウドネス      … 短い動画はファイルを -16 LUFS に書き換えている (lib/audio-normalize.ts) が、
//                        長尺は数 GB を書き戻すのが重いので、測った値から再生側で音量を下げる
//
// ファイルはダウンロードしない。ffmpeg に署名 URL をそのまま読ませ (Range 対応)、
// 1 回の読み込みで全部を取る。映像はキーフレームだけをデコードする (-skip_frame nokey) ので、
// 60 分の動画でも CPU はほとんど音声側にしか使わない。Vercel の /tmp (500MB) にも載らない
// サイズを扱うための作り。

import { spawn } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';
import { prisma } from './prisma';
import { signMediaUrl } from './media-storage';
import { buildBreakCandidates, type AnalysisSignals, type BreakCandidate } from './ad-breaks';
import { LONG_VIDEO_MIN_BYTES, LONG_VIDEO_MIN_SEC } from './media-limits';

const TARGET_LUFS = -16; // audio-normalize.ts と同じ目標
// 再生側では下げることしかできない (HTMLMediaElement.volume は 0..1)。下げすぎの上限。
const MIN_GAIN_DB = -20;
export const ANALYSIS_LOCK_TTL_MS = 10 * 60 * 1000;
export const MAX_ANALYSIS_ATTEMPTS = 3;

type RunResult = { code: number | null; stderr: string; timedOut: boolean };

export function runFfmpeg(args: string[], timeoutMs: number): Promise<RunResult> {
  const bin = ffmpegPath as string | null;
  if (!bin) return Promise.reject(new Error('ffmpeg binary not available'));
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args);
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);
    child.stderr?.on('data', (b: Buffer) => {
      stderr += b.toString();
    });
    child.on('close', (code: number | null) => {
      clearTimeout(timer);
      resolve({ code, stderr, timedOut });
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
}

// ── stderr のパース (テストしやすいよう export) ─────────────────

export function parseProbe(stderr: string): { durationSec: number | null; hasAudio: boolean; hasVideo: boolean } {
  const m = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  const durationSec = m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
  return {
    durationSec,
    hasAudio: /Stream #\d+:\d+.*?: Audio:/.test(stderr),
    hasVideo: /Stream #\d+:\d+.*?: Video:/.test(stderr),
  };
}

function pairIntervals(
  lines: string[],
  startRe: RegExp,
  endRe: RegExp,
  durationSec: number,
): [number, number][] {
  const out: [number, number][] = [];
  let open: number | null = null;
  for (const line of lines) {
    const s = line.match(startRe);
    if (s) {
      open = Math.max(0, Number(s[1]));
      continue;
    }
    const e = line.match(endRe);
    if (e && open !== null) {
      out.push([open, Number(e[1])]);
      open = null;
    }
  }
  // 末尾まで無音のまま終わった
  if (open !== null) out.push([open, durationSec]);
  return out;
}

export type ParsedAnalysis = AnalysisSignals & { integratedLufs: number | null };

export function parseAnalysis(stderr: string, durationSec: number): ParsedAnalysis {
  const lines = stderr.split(/\r?\n/);

  // 無音。しきい値は -35dB: 話の切れ目や BGM のフェードで落ちる程度。
  // (ffmpeg のログは filter のインスタンス名ではなくアドレスで出るので、しきい値違いの
  //  silencedetect を並べても区別できない。1 本にしている)
  const silenceLines = lines.filter((l) => l.includes('silencedetect'));
  const silences = pairIntervals(
    silenceLines,
    /silence_start:\s*(-?[\d.]+)/,
    /silence_end:\s*([\d.]+)/,
    durationSec,
  );

  const blacks: [number, number][] = [];
  for (const l of lines) {
    const m = l.match(/black_start:\s*([\d.]+)\s+black_end:\s*([\d.]+)/);
    if (m) blacks.push([Number(m[1]), Number(m[2])]);
  }

  // metadata=print の出力: "frame:N pts:X pts_time:T" の次の行に "lavfi.scene_score=S"
  const sceneCuts: { t: number; score: number }[] = [];
  let lastPts: number | null = null;
  for (const l of lines) {
    const pt = l.match(/pts_time:\s*([\d.]+)/);
    if (pt) {
      lastPts = Number(pt[1]);
      continue;
    }
    const sc = l.match(/lavfi\.scene_score=([\d.]+)/);
    if (sc && lastPts !== null) {
      const score = Number(sc[1]);
      if (score >= 0.3) sceneCuts.push({ t: lastPts, score });
      lastPts = null;
    }
  }

  let integratedLufs: number | null = null;
  const start = stderr.lastIndexOf('{');
  const end = stderr.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      const j = JSON.parse(stderr.slice(start, end + 1)) as { input_i?: string };
      const v = Number.parseFloat(j.input_i ?? '');
      if (Number.isFinite(v)) integratedLufs = v;
    } catch {
      // loudnorm の JSON が無い (音声なし) → null
    }
  }

  return { durationSec, silences, blacks, sceneCuts, integratedLufs };
}

export function gainDbFor(integratedLufs: number | null): number | null {
  if (integratedLufs === null) return null;
  const gain = TARGET_LUFS - integratedLufs;
  if (gain >= 0) return 0; // 小さい音は上げられない (そのまま)
  return Math.max(MIN_GAIN_DB, Math.round(gain * 10) / 10);
}

// ── 1 本を解析 ─────────────────────────────────────────────────

export type AnalyzeResult =
  | {
      ok: true;
      durationSec: number;
      candidates: number;
      naturalCandidates: number;
      gainDb: number | null;
      integratedLufs: number | null;
      elapsedMs: number;
    }
  | { ok: false; error: string };

// input は ffmpeg が読める URL かローカルパス
export async function analyzeMedia(
  input: string,
  opts: { timeoutMs: number; fallbackDurationSec: number },
): Promise<
  | { ok: true; durationSec: number; candidates: BreakCandidate[]; integratedLufs: number | null }
  | { ok: false; error: string }
> {
  const deadline = Date.now() + opts.timeoutMs;

  // 1. 実尺と音声トラックの有無 (出力指定なしの ffmpeg -i はヘッダだけ読んで終わる)
  const probe = await runFfmpeg(['-hide_banner', '-i', input], Math.min(60_000, opts.timeoutMs));
  const info = parseProbe(probe.stderr);
  if (!info.hasVideo) {
    return { ok: false, error: `動画として読めません: ${probe.stderr.split('\n').slice(-3).join(' ').slice(0, 300)}` };
  }
  const durationSec = info.durationSec ?? opts.fallbackDurationSec;

  // 2. 1 回の読み込みで、映像 (キーフレームのみ) のシーン転換・暗転と、音声の無音・ラウドネスを取る
  const video = '[0:v]scale=320:-2,blackdetect=d=0:pix_th=0.10,select=gte(scene\\,0),metadata=print[v]';
  const audio = info.hasAudio
    ? ';[0:a]silencedetect=n=-35dB:d=0.4,' +
      `loudnorm=I=${TARGET_LUFS}:TP=-1.5:LRA=11:print_format=json[a]`
    : '';
  const args = [
    '-hide_banner',
    '-nostats',
    '-skip_frame:v',
    'nokey',
    '-i',
    input,
    '-filter_complex',
    video + audio,
    '-map',
    '[v]',
    ...(info.hasAudio ? ['-map', '[a]'] : []),
    '-f',
    'null',
    '-',
  ];
  const run = await runFfmpeg(args, Math.max(10_000, deadline - Date.now()));
  if (run.timedOut) return { ok: false, error: '解析が時間内に終わりませんでした (ファイルが大きすぎるか回線が遅い)' };
  if (run.code !== 0) return { ok: false, error: `ffmpeg exit ${run.code}: ${run.stderr.slice(-500)}` };

  const parsed = parseAnalysis(run.stderr, durationSec);
  return {
    ok: true,
    durationSec,
    candidates: buildBreakCandidates(parsed),
    integratedLufs: parsed.integratedLufs,
  };
}

export async function analyzeAd(adId: string, timeoutMs: number): Promise<AnalyzeResult> {
  const startedAt = Date.now();
  const ad = await prisma.ad.findUnique({ where: { id: adId } });
  if (!ad) return { ok: false, error: 'ad not found' };
  if (ad.mediaType !== 'VIDEO') return { ok: false, error: '動画ではありません' };

  const signedUrl = await signMediaUrl(ad.mediaUrl, 60 * 60);
  if (!signedUrl) return { ok: false, error: '署名URL発行失敗' };

  const r = await analyzeMedia(signedUrl, { timeoutMs, fallbackDurationSec: ad.durationSec });
  if (!r.ok) return r;

  const gainDb = gainDbFor(r.integratedLufs);
  await prisma.ad.update({
    where: { id: adId },
    data: {
      durationSec: Math.max(1, Math.round(r.durationSec)),
      breakCandidatesJson: r.candidates,
      playbackGainDb: gainDb,
      measuredLufs: r.integratedLufs,
      mediaAnalyzedAt: new Date(),
      mediaAnalysisStartedAt: null,
      mediaAnalysisError: null,
    },
  });
  return {
    ok: true,
    durationSec: r.durationSec,
    candidates: r.candidates.length,
    naturalCandidates: r.candidates.filter((c) => c.score >= 2.5).length,
    gainDb,
    integratedLufs: r.integratedLufs,
    elapsedMs: Date.now() - startedAt,
  };
}

// 解析対象: 長尺の動画で、未解析・試行回数が残っている・ロックが無いか古いもの
function claimWhere(staleCutoff: Date) {
  return {
    mediaType: 'VIDEO' as const,
    mediaAnalyzedAt: null,
    mediaAnalysisAttempts: { lt: MAX_ANALYSIS_ATTEMPTS },
    AND: [
      {
        OR: [
          { durationSec: { gt: LONG_VIDEO_MIN_SEC } },
          { sizeBytes: { gt: LONG_VIDEO_MIN_BYTES } },
        ],
      },
      {
        OR: [
          { mediaAnalysisStartedAt: null },
          { mediaAnalysisStartedAt: { lt: staleCutoff } },
        ],
      },
    ],
  };
}

export async function claimAndAnalyzeOne(timeoutMs: number): Promise<{
  adId: string | null;
  result?: AnalyzeResult;
}> {
  const staleCutoff = new Date(Date.now() - ANALYSIS_LOCK_TTL_MS);
  const candidate = await prisma.ad.findFirst({
    where: claimWhere(staleCutoff),
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  if (!candidate) return { adId: null };
  const claimed = await prisma.ad.updateMany({
    where: { id: candidate.id, ...claimWhere(staleCutoff) },
    data: { mediaAnalysisStartedAt: new Date(), mediaAnalysisAttempts: { increment: 1 } },
  });
  if (claimed.count === 0) return { adId: null };

  let result: AnalyzeResult;
  try {
    result = await analyzeAd(candidate.id, timeoutMs);
  } catch (e) {
    result = { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  if (!result.ok) {
    await prisma.ad.update({
      where: { id: candidate.id },
      data: { mediaAnalysisStartedAt: null, mediaAnalysisError: result.error.slice(0, 1000) },
    });
  }
  return { adId: candidate.id, result };
}

// 再解析の依頼 (管理画面 / API)。次の cron で拾われる。
export async function requestReanalysis(adId: string): Promise<void> {
  await prisma.ad.update({
    where: { id: adId },
    data: {
      mediaAnalyzedAt: null,
      mediaAnalysisStartedAt: null,
      mediaAnalysisAttempts: 0,
      mediaAnalysisError: null,
    },
  });
}
