// 動画ファイルの音量を ffmpeg loudnorm フィルタで -16 LUFS に揃える。
//
// フロー:
//   1. Supabase Storage から元 mp4 を /tmp にダウンロード
//   2. ffmpeg loudnorm pass 1 で I/TP/LRA/threshold を計測 (JSON)
//   3. 計測値を使って pass 2 で正規化 (video stream は -c:v copy で無加工)
//   4. 正規化後ファイルを同じ object path に上書き (バケット 'ads')
//   5. Ad テーブルに audioNormalized=true + measuredLufs を保存
//
// 音声トラックの無い動画は pass 1 が失敗するので、検知して "no_audio"
// として完了扱いにする (再試行ループに入らないように)。
//
// Vercel function 上で動かす想定。bundled binary は ffmpeg-static。

import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import { prisma } from '@/lib/prisma';
import { downloadMedia, uploadMedia } from '@/lib/media-storage';
import { LONG_VIDEO_MIN_BYTES, LONG_VIDEO_MIN_SEC } from '@/lib/media-limits';

const TARGET_I = -16; // LUFS (YouTube/podcast 帯、サイネージにも自然)
const TARGET_TP = -1.5; // True Peak dBTP
const TARGET_LRA = 11; // Loudness Range

// soft lock の TTL。これより古い processingAt は stale 扱いで上書き可能。
export const LOCK_TTL_MS = 10 * 60 * 1000;

// 長尺動画 (lib/media-limits.ts) はここでは扱わない。ファイル全体を /tmp とメモリに載せて
// 書き戻す方式なので数 GB は載らない。長尺は lib/media-analysis.ts がラウドネスだけ測り、
// 再生側で音量を下げる。
const SHORT_VIDEO_ONLY = {
  durationSec: { lte: LONG_VIDEO_MIN_SEC },
  AND: [{ OR: [{ sizeBytes: null }, { sizeBytes: { lte: LONG_VIDEO_MIN_BYTES } }] }],
};

type LoudnessStats = {
  input_i: string;
  input_tp: string;
  input_lra: string;
  input_thresh: string;
  target_offset: string;
};

function runFfmpeg(args: string[]): Promise<{ stdout: string; stderr: string }> {
  const bin = ffmpegPath as string | null;
  if (!bin) return Promise.reject(new Error('ffmpeg binary not available'));
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args);
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (b: Buffer) => (stdout += b.toString()));
    child.stderr?.on('data', (b: Buffer) => (stderr += b.toString()));
    child.on('close', (code: number | null) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`ffmpeg exit ${code ?? '?'}: ${stderr.slice(-2000)}`));
    });
    child.on('error', reject);
  });
}

// stderr から末尾の JSON ブロックを取り出す (loudnorm pass 1 の出力形式)
function extractLoudnormJson(stderr: string): LoudnessStats | null {
  const start = stderr.lastIndexOf('{');
  const end = stderr.lastIndexOf('}');
  if (start < 0 || end < 0 || end < start) return null;
  try {
    return JSON.parse(stderr.slice(start, end + 1)) as LoudnessStats;
  } catch {
    return null;
  }
}

type NormalizeResult =
  | { ok: true; measuredLufs: number | null; skipped?: 'no_audio' }
  | { ok: false; error: string };

export async function normalizeAdAudio(adId: string): Promise<NormalizeResult> {
  const ad = await prisma.ad.findUnique({ where: { id: adId } });
  if (!ad) return { ok: false, error: 'ad not found' };
  if (ad.mediaType !== 'VIDEO') {
    // 画像/HTML は対象外。記録だけ済ませる。
    await prisma.ad.update({
      where: { id: adId },
      data: {
        audioNormalized: true,
        audioNormalizedAt: new Date(),
        audioProcessingStartedAt: null,
      },
    });
    return { ok: true, measuredLufs: null };
  }

  const objectPath = ad.mediaUrl;

  // 1. ダウンロード
  let inputBuf: Buffer;
  try {
    inputBuf = await downloadMedia(objectPath);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }

  // /tmp に書き出す (Vercel function は /tmp が write 可)
  const workDir = await mkdtemp(path.join(tmpdir(), 'matchup-norm-'));
  const inputPath = path.join(workDir, 'in.mp4');
  const outputPath = path.join(workDir, 'out.mp4');
  await writeFile(inputPath, inputBuf);

  try {
    // 2. pass 1: 計測 (json 出力)
    let stats: LoudnessStats | null = null;
    try {
      const { stderr } = await runFfmpeg([
        '-hide_banner',
        '-nostats',
        '-i', inputPath,
        '-vn',
        '-af', `loudnorm=I=${TARGET_I}:TP=${TARGET_TP}:LRA=${TARGET_LRA}:print_format=json`,
        '-f', 'null',
        '-',
      ]);
      stats = extractLoudnormJson(stderr);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/does not contain any stream|Stream map.*matches no/.test(msg)) {
        // 音声トラック無し: 正常完了扱いで終わる
        await prisma.ad.update({
          where: { id: adId },
          data: {
            audioNormalized: true,
            audioNormalizedAt: new Date(),
            audioProcessingStartedAt: null,
            measuredLufs: null,
          },
        });
        return { ok: true, measuredLufs: null, skipped: 'no_audio' };
      }
      throw e;
    }
    if (!stats) throw new Error('failed to parse loudnorm stats');

    // 3. pass 2: 正規化適用
    await runFfmpeg([
      '-hide_banner',
      '-nostats',
      '-y',
      '-i', inputPath,
      '-af',
      `loudnorm=I=${TARGET_I}:TP=${TARGET_TP}:LRA=${TARGET_LRA}` +
        `:measured_I=${stats.input_i}:measured_TP=${stats.input_tp}` +
        `:measured_LRA=${stats.input_lra}:measured_thresh=${stats.input_thresh}` +
        `:offset=${stats.target_offset}:linear=true:print_format=summary`,
      '-c:v', 'copy',
      '-c:a', 'aac',
      '-b:a', '192k',
      '-movflags', '+faststart',
      outputPath,
    ]);

    // 4. アップロード (上書き)
    const outBuf = await readFile(outputPath);
    try {
      await uploadMedia(objectPath, outBuf, 'video/mp4');
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }

    // 5. DB 反映
    const measuredLufs = Number.parseFloat(stats.input_i);
    await prisma.ad.update({
      where: { id: adId },
      data: {
        audioNormalized: true,
        audioNormalizedAt: new Date(),
        audioProcessingStartedAt: null,
        measuredLufs: Number.isFinite(measuredLufs) ? measuredLufs : null,
      },
    });

    return { ok: true, measuredLufs: Number.isFinite(measuredLufs) ? measuredLufs : null };
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

// cron から呼ばれる: 未処理 Ad を 1 件だけ atomically 取得 → 処理。
// 戻り値は処理した adId (なければ null)。
export async function claimAndNormalizeOne(): Promise<{
  adId: string | null;
  result?: NormalizeResult;
}> {
  const staleCutoff = new Date(Date.now() - LOCK_TTL_MS);
  // updateMany で claim する (条件付き UPDATE が原子的なので排他ロック不要)
  const candidate = await prisma.ad.findFirst({
    where: {
      audioNormalized: false,
      mediaType: 'VIDEO',
      ...SHORT_VIDEO_ONLY,
      OR: [
        { audioProcessingStartedAt: null },
        { audioProcessingStartedAt: { lt: staleCutoff } },
      ],
    },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  });
  if (!candidate) return { adId: null };

  const claimed = await prisma.ad.updateMany({
    where: {
      id: candidate.id,
      audioNormalized: false,
      OR: [
        { audioProcessingStartedAt: null },
        { audioProcessingStartedAt: { lt: staleCutoff } },
      ],
    },
    data: { audioProcessingStartedAt: new Date() },
  });
  if (claimed.count === 0) {
    // 他の cron インスタンスに取られた
    return { adId: null };
  }

  const result = await normalizeAdAudio(candidate.id);
  // 失敗時もロックは解除しておく (次の cron で再試行)
  if (!result.ok) {
    await prisma.ad.update({
      where: { id: candidate.id },
      data: { audioProcessingStartedAt: null },
    });
  }
  return { adId: candidate.id, result };
}
