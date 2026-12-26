/**
 * Real local FFmpeg / FFprobe Media Executor for Node.js runtime.
 * Uses `execFile` exclusively (zero shell injection) and outputs media files directly
 * into `.nodereel/cas/media/<cacheKey>.<ext>`.
 */

import { execFile } from "node:child_process";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import type {
  ArtifactValue,
  MediaExecutor,
  MediaOperationRequest,
  MediaOperationResult,
} from "../types/graph.js";
import { numParam, strParam } from "../nodes/helpers.js";

const execFileAsync = promisify(execFile);

export interface ProbeSummary {
  width?: number;
  height?: number;
  durationSec?: number;
  fps?: number;
  codec?: string;
  raw: Record<string, unknown>;
}

function parseFrameRate(raw?: string): number | undefined {
  if (!raw) return undefined;
  const parts = raw.split("/");
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      return Number((num / den).toFixed(2));
    }
  }
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

export async function checkFfmpegAvailable(): Promise<boolean> {
  try {
    await execFileAsync("ffmpeg", ["-version"], { timeout: 5_000 });
    return true;
  } catch {
    return false;
  }
}

export async function probeMediaFile(filePath: string): Promise<ProbeSummary> {
  const { stdout } = await execFileAsync(
    "ffprobe",
    ["-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", filePath],
    { timeout: 15_000 }
  );
  const parsed = JSON.parse(stdout) as {
    format?: { duration?: string; bit_rate?: string; format_name?: string };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      avg_frame_rate?: string;
      r_frame_rate?: string;
    }>;
  };
  const vStream = parsed.streams?.find((s) => s.codec_type === "video");
  const aStream = parsed.streams?.find((s) => s.codec_type === "audio");
  const dur = parsed.format?.duration ? Number(Number(parsed.format.duration).toFixed(2)) : undefined;
  return {
    width: vStream?.width,
    height: vStream?.height,
    durationSec: Number.isFinite(dur) ? dur : undefined,
    fps: parseFrameRate(vStream?.avg_frame_rate) ?? parseFrameRate(vStream?.r_frame_rate),
    codec: vStream?.codec_name ?? aStream?.codec_name,
    raw: parsed as unknown as Record<string, unknown>,
  };
}

/** Generates a tiny valid MP4 video (with sine audio tone) via local FFmpeg — ideal for smoke tests. */
export async function generateSampleMediaFile(
  outputPath: string,
  opts: { durationSec?: number; width?: number; height?: number; fps?: number } = {}
): Promise<string> {
  const durationSec = opts.durationSec ?? 2;
  const width = opts.width ?? 320;
  const height = opts.height ?? 180;
  const fps = opts.fps ?? 24;
  mkdirSync(resolve(outputPath, ".."), { recursive: true });
  await execFileAsync(
    "ffmpeg",
    [
      "-y",
      "-f",
      "lavfi",
      "-i",
      `color=c=#14171D:s=${width}x${height}:r=${fps}:d=${durationSec}`,
      "-f",
      "lavfi",
      "-i",
      `sine=frequency=440:duration=${durationSec}`,
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-shortest",
      outputPath,
    ],
    { timeout: 30_000 }
  );
  return outputPath;
}

function getInputFilePath(
  inputs: Record<string, ArtifactValue | ArtifactValue[] | undefined>,
  ...keys: string[]
): string | null {
  for (const key of keys) {
    const val = inputs[key];
    const item = Array.isArray(val) ? val[0] : val;
    if (item?.filePath && existsSync(item.filePath)) {
      return item.filePath;
    }
  }
  return null;
}

function getAllInputFilePaths(
  inputs: Record<string, ArtifactValue | ArtifactValue[] | undefined>,
  keys: string[]
): string[] {
  const paths: string[] = [];
  for (const key of keys) {
    const val = inputs[key];
    const list = Array.isArray(val) ? val : val ? [val] : [];
    for (const item of list) {
      if (item?.filePath && existsSync(item.filePath)) {
        paths.push(item.filePath);
      }
    }
  }
  return paths;
}

export class NodeMediaExecutor implements MediaExecutor {
  private availableCache: boolean | null = null;
  public readonly mediaDir: string;

  constructor(workspaceDir: string) {
    this.mediaDir = join(resolve(workspaceDir), "cas", "media");
  }

  async isAvailable(): Promise<boolean> {
    if (this.availableCache === null) {
      this.availableCache = await checkFfmpegAvailable();
    }
    return this.availableCache;
  }

  async execute(req: MediaOperationRequest): Promise<MediaOperationResult | null> {
    if (!(await this.isAvailable())) return null;
    mkdirSync(this.mediaDir, { recursive: true });

    const keyPrefix = req.cacheKey.slice(0, 20);

    if (req.operation === "video.probe") {
      const src = getInputFilePath(req.inputs, "media", "video", "audio", "image");
      if (!src) return null;
      const probed = await probeMediaFile(src);
      return {
        executedRealFfmpeg: true,
        outputPath: src,
        mimeType: "application/json",
        byteSize: statSync(src).size,
        durationSec: probed.durationSec,
        width: probed.width,
        height: probed.height,
        fps: probed.fps,
        codec: probed.codec,
        probe: {
          width: probed.width,
          height: probed.height,
          durationSec: probed.durationSec,
          fps: probed.fps,
          codec: probed.codec,
          executedRealFfmpeg: true,
        },
      };
    }

    if (req.operation === "video.trim") {
      const src = getInputFilePath(req.inputs, "video");
      if (!src) return null;
      const startSec = numParam(req.params, "startSec", 0);
      const endSec = numParam(req.params, "endSec", 2);
      const outPath = join(this.mediaDir, `${keyPrefix}_trim.mp4`);
      const args = [
        "-y",
        "-ss",
        String(startSec),
        "-to",
        String(endSec),
        "-i",
        src,
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        outPath,
      ];
      await execFileAsync("ffmpeg", args, { timeout: 60_000 });
      const probed = await probeMediaFile(outPath);
      return {
        executedRealFfmpeg: true,
        outputPath: outPath,
        mimeType: "video/mp4",
        byteSize: statSync(outPath).size,
        durationSec: probed.durationSec,
        width: probed.width,
        height: probed.height,
        fps: probed.fps,
        codec: probed.codec,
        ffmpegArgs: args,
      };
    }

    if (req.operation === "video.resize_crop") {
      const src = getInputFilePath(req.inputs, "video");
      if (!src) return null;
      const aspect = strParam(req.params, "aspect", "9:16");
      const fitMode = strParam(req.params, "fitMode", "cover");
      const [w, h] =
        aspect === "9:16"
          ? [360, 640]
          : aspect === "1:1"
            ? [480, 480]
            : aspect === "4:3"
              ? [640, 480]
              : [640, 360];
      const vf =
        fitMode === "contain"
          ? `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2`
          : `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}`;
      const outPath = join(this.mediaDir, `${keyPrefix}_reframe.mp4`);
      const args = ["-y", "-i", src, "-vf", vf, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "copy", outPath];
      await execFileAsync("ffmpeg", args, { timeout: 60_000 });
      const probed = await probeMediaFile(outPath);
      return {
        executedRealFfmpeg: true,
        outputPath: outPath,
        mimeType: "video/mp4",
        byteSize: statSync(outPath).size,
        durationSec: probed.durationSec,
        width: probed.width,
        height: probed.height,
        fps: probed.fps,
        codec: probed.codec,
        ffmpegArgs: args,
      };
    }

    if (req.operation === "video.speed") {
      const src = getInputFilePath(req.inputs, "video");
      if (!src) return null;
      const factor = Math.max(0.5, Math.min(2, numParam(req.params, "factor", 1.25)));
      const pts = Number((1 / factor).toFixed(4));
      const outPath = join(this.mediaDir, `${keyPrefix}_speed.mp4`);
      const args = [
        "-y",
        "-i",
        src,
        "-filter:v",
        `setpts=${pts}*PTS`,
        "-filter:a",
        `atempo=${factor}`,
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        outPath,
      ];
      await execFileAsync("ffmpeg", args, { timeout: 60_000 });
      const probed = await probeMediaFile(outPath);
      return {
        executedRealFfmpeg: true,
        outputPath: outPath,
        mimeType: "video/mp4",
        byteSize: statSync(outPath).size,
        durationSec: probed.durationSec,
        width: probed.width,
        height: probed.height,
        fps: probed.fps,
        codec: probed.codec,
        ffmpegArgs: args,
      };
    }

    if (req.operation === "video.concat") {
      const files = getAllInputFilePaths(req.inputs, ["clips", "videoB"]);
      if (files.length < 2) return null;
      const listPath = join(this.mediaDir, `${keyPrefix}_concat.txt`);
      writeFileSync(
        listPath,
        files.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join("\n"),
        "utf8"
      );
      const outPath = join(this.mediaDir, `${keyPrefix}_concat.mp4`);
      const args = [
        "-y",
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        listPath,
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        outPath,
      ];
      await execFileAsync("ffmpeg", args, { timeout: 60_000 });
      const probed = await probeMediaFile(outPath);
      return {
        executedRealFfmpeg: true,
        outputPath: outPath,
        mimeType: "video/mp4",
        byteSize: statSync(outPath).size,
        durationSec: probed.durationSec,
        width: probed.width,
        height: probed.height,
        fps: probed.fps,
        codec: probed.codec,
        ffmpegArgs: args,
      };
    }

    if (req.operation === "video.extract_audio") {
      const src = getInputFilePath(req.inputs, "video");
      if (!src) return null;
      const format = strParam(req.params, "format", "wav");
      const sampleRate = numParam(req.params, "sampleRate", 48000);
      const ext = format === "mp3" ? "mp3" : format === "aac" ? "m4a" : "wav";
      const outPath = join(this.mediaDir, `${keyPrefix}_audio.${ext}`);
      const args = ["-y", "-i", src, "-vn", "-ar", String(sampleRate), outPath];
      await execFileAsync("ffmpeg", args, { timeout: 60_000 });
      const probed = await probeMediaFile(outPath);
      return {
        executedRealFfmpeg: true,
        outputPath: outPath,
        mimeType: format === "mp3" ? "audio/mpeg" : format === "aac" ? "audio/mp4" : "audio/wav",
        byteSize: statSync(outPath).size,
        durationSec: probed.durationSec,
        codec: probed.codec,
        ffmpegArgs: args,
      };
    }

    if (req.operation === "audio.normalize_lufs") {
      const src = getInputFilePath(req.inputs, "audio");
      if (!src) return null;
      const targetLufs = numParam(req.params, "targetLufs", -14);
      const truePeakDb = numParam(req.params, "truePeakDb", -1.5);
      const outPath = join(this.mediaDir, `${keyPrefix}_lufs.wav`);
      const args = [
        "-y",
        "-i",
        src,
        "-af",
        `loudnorm=I=${targetLufs}:TP=${truePeakDb}:LRA=11`,
        outPath,
      ];
      await execFileAsync("ffmpeg", args, { timeout: 60_000 });
      const probed = await probeMediaFile(outPath);
      return {
        executedRealFfmpeg: true,
        outputPath: outPath,
        mimeType: "audio/wav",
        byteSize: statSync(outPath).size,
        durationSec: probed.durationSec,
        lufs: targetLufs,
        ffmpegArgs: args,
      };
    }

    if (req.operation === "audio.silence_cut") {
      const src = getInputFilePath(req.inputs, "audio");
      if (!src) return null;
      const thresholdDb = numParam(req.params, "thresholdDb", -36);
      const minSilenceSec = numParam(req.params, "minSilenceSec", 0.45);
      const outPath = join(this.mediaDir, `${keyPrefix}_nosil.wav`);
      const args = [
        "-y",
        "-i",
        src,
        "-af",
        `silenceremove=start_periods=1:start_duration=${minSilenceSec}:start_threshold=${thresholdDb}dB`,
        outPath,
      ];
      await execFileAsync("ffmpeg", args, { timeout: 60_000 });
      const probed = await probeMediaFile(outPath);
      return {
        executedRealFfmpeg: true,
        outputPath: outPath,
        mimeType: "audio/wav",
        byteSize: statSync(outPath).size,
        durationSec: probed.durationSec,
        ffmpegArgs: args,
      };
    }

    if (req.operation === "audio.mix_duck") {
      const voice = getInputFilePath(req.inputs, "voice");
      const music = getInputFilePath(req.inputs, "music");
      if (!voice || !music) return null;
      const outPath = join(this.mediaDir, `${keyPrefix}_duck.wav`);
      const args = [
        "-y",
        "-i",
        music,
        "-i",
        voice,
        "-filter_complex",
        "[0:a][1:a]sidechaincompress=threshold=0.05:ratio=6:attack=20:release=250[ducked];[ducked][1:a]amix=inputs=2:duration=shortest",
        outPath,
      ];
      await execFileAsync("ffmpeg", args, { timeout: 60_000 });
      const probed = await probeMediaFile(outPath);
      return {
        executedRealFfmpeg: true,
        outputPath: outPath,
        mimeType: "audio/wav",
        byteSize: statSync(outPath).size,
        durationSec: probed.durationSec,
        ffmpegArgs: args,
      };
    }

    return null;
  }
}
